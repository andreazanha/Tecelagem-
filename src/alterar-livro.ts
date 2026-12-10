// ALTERAR OU CANCELAR um pedido que já está no livro de saldos.
// Aumentou: as peças novas entram na Tecelagem. Diminuiu/cancelou: as peças saem como 'cancelado' (nada é apagado do livro),
// começando pelas menos trabalhadas. Peça na costureira, em retrabalho ou já despachada NÃO sai por aqui.
import type { Env } from "./index";
import { instrucoesMover, idCurto, parcialV2Ativo } from "./saldo-producao";
import { instrucoesRefletir } from "./entrada-livro";
import { nomeDoRotulo, corDoRotulo } from "./parcial-linha";
import { linhasDaParte } from "./linhas-pedido";
import { instrucoesMestre, garantirFichaPecas, espelharMestreNaFicha } from "./routes/producao";
import { saidaDaExpedicao } from "./routes/retrabalho";
import { atribuirOrigens } from "./expedicao-livro";
import { planejarEstoque, ehParteEstoque } from "./estoque-livro";

export interface ItemNovo { produto?: string | null; ref?: string | null; cor_grade?: string | null; tamanho?: string | null; qtd?: number | string | null; parte?: string | null; kit?: unknown; origem?: string | null }
type Quem = { id: string; nome: string };
type Plano = { erro: string; msg: string } | { stmts: D1PreparedStatement[]; entraram: number; sairam: number };

const NOME: Record<string, string> = { costura: "com a costureira", retrabalho: "em retrabalho", expedido: "já despachada(s)" };
const ORDEM = [["estoque", "normal"], ["tecelagem", "normal"], ["passadoria", "normal"], ["corte", "normal"], ["revisao", "normal"], ["revisao", "revisado"], ["expedicao", "normal"]];
const PRINCIPAIS = ["parte-unica", "parte-1", "parte-2"];

// `itens` = a lista nova do pedido; null = cancelar o pedido inteiro.
export async function planejarAlteracao(env: Env, pedido_id: string, itens: ItemNovo[] | null, u: Quem, reqId: string): Promise<Plano> {
  const nao = (erro: string, msg: string): Plano => ({ erro, msg });
  if (!(await parcialV2Ativo(env))) return nao("livro_congelado", "As movimentações estão bloqueadas (modo de emergência). Nada foi alterado.");
  const ped = await env.DB.prepare("SELECT numero_erp, codigo_pai FROM pedidos WHERE id=?").bind(pedido_id).first<{ numero_erp: string | null; codigo_pai: string | null }>();
  const { results: cards } = await env.DB.prepare("SELECT parte, COALESCE(setor,'tecelagem') AS setor FROM producao WHERE pedido_id=?").bind(pedido_id).all<{ parte: string; setor: string }>();
  // "versão" do pedido no livro, lida ANTES dos saldos: se algo se mover até a gravação, o lote inteiro é desfeito.
  const versao = Number((await env.DB.prepare("SELECT COUNT(*) AS n FROM mov_producao WHERE pedido_id=?").bind(pedido_id).first<{ n: number }>())?.n) || 0;
  const { results: saldos } = await env.DB.prepare("SELECT parte, chave, setor, situacao, qtd FROM saldo_producao WHERE pedido_id=? AND situacao<>'cancelado' AND qtd>0").bind(pedido_id).all<{ parte: string; chave: string; setor: string; situacao: string; qtd: number }>();
  const noLivro = new Set((saldos || []).map((s) => s.parte));
  const normal = (itens || []).filter((i) => String(i.produto || "").trim()).map((i) => ({ produto: String(i.produto).trim(), ref: i.ref || null, cor_grade: i.cor_grade || null, tamanho: i.tamanho || null, qtd: Math.max(0, Math.trunc(Number(i.qtd) || 0)), parte: ["unico", "parte-1", "parte-2"].includes(i.parte || "") ? (i.parte as string) : "unico", kit: i.kit ? 1 : 0, origem: i.origem || null }));

  // o que cada parte passaria a ter, linha a linha
  const alvo = new Map<string, Map<string, number>>();
  // estoque: só as partes que o pedido realmente tem; sem nenhuma, "pronta-entrega" entra na conta para recusar item de estoque novo
  const temEstoque = [...noLivro, ...(cards || []).map((x) => x.parte)].some(ehParteEstoque);
  for (const parte of new Set([...PRINCIPAIS, ...noLivro, ...(temEstoque ? [] : ["pronta-entrega"])])) {
    const m = new Map<string, number>();
    if (itens !== null) {
      for (const l of await linhasDaParte(env, pedido_id, parte, ped || {}, normal)) m.set(l.chave, l.qtd);
    }
    if (m.size && !(cards || []).some((c) => c.parte === parte))
      return nao("parte_nova", "Essa alteração criaria uma parte nova no pedido (outro tipo de peça). Faça um pedido novo só com os itens a mais.");
    alvo.set(parte, m);
  }

  const abertas = new Set(((await env.DB.prepare("SELECT parte, chave FROM saldo_divergencia WHERE pedido_id=? AND resolvido_em IS NULL").bind(pedido_id).all<{ parte: string; chave: string }>()).results || []).map((d) => JSON.stringify([d.parte, d.chave])));
  const stmts: D1PreparedStatement[] = [env.DB.prepare("INSERT INTO saldo_producao (pedido_id,parte,chave,setor,situacao,qtd) SELECT ?1,'guarda','guarda','guarda','guarda',-1 WHERE (SELECT COUNT(*) FROM mov_producao WHERE pedido_id=?1) <> ?2").bind(pedido_id, versao)];
  let entraram = 0, sairam = 0;
  const expedicao = new Map<string, number>();
  for (const parte of noLivro) {
    const novo = alvo.get(parte)!;
    const linhas = (saldos || []).filter((s) => s.parte === parte);
    const chaves = new Set([...linhas.map((l) => l.chave), ...novo.keys()]);
    let mexeu = false;
    for (const chave of chaves) {
      const daLinha = linhas.filter((l) => l.chave === chave);
      const tem = daLinha.reduce((s, l) => s + Number(l.qtd), 0);
      const delta = (novo.get(chave) || 0) - tem;
      if (!delta) continue;
      const nome = `${corDoRotulo(chave)} · ${nomeDoRotulo(chave)}`;
      if (abertas.has(JSON.stringify([parte, chave]))) return nao("divergencia_aberta", `${nome}: há divergência de saldo aberta. O PCP precisa conferir antes.`);
      mexeu = true;
      if (delta > 0) {
        stmts.push(...instrucoesMover(env, { id: await idCurto("alt", `${reqId}|${parte}|${chave}|+`), pedido_id, parte, chave, de: null, para: { setor: ehParteEstoque(parte) ? "estoque" : "tecelagem" }, qtd: delta, usuario_id: u.id, usuario: u.nome, motivo: "Pedido alterado", origem: "pedido_alterado" }));
        entraram += delta;
        continue;
      }
      let falta = -delta;
      for (const [setor, situacao] of ORDEM) {
        if (falta <= 0) break;
        const q = Math.min(falta, daLinha.filter((l) => l.setor === setor && l.situacao === situacao).reduce((s, l) => s + Number(l.qtd), 0));
        if (q <= 0) continue;
        stmts.push(...instrucoesMover(env, { id: await idCurto("alt", `${reqId}|${parte}|${chave}|${setor}|${situacao}`), pedido_id, parte, chave, de: { setor, situacao }, para: { setor, situacao: "cancelado" }, qtd: q, usuario_id: u.id, usuario: u.nome, motivo: itens === null ? "Pedido cancelado" : "Pedido alterado", origem: "pedido_alterado" }));
        if (setor === "corte") stmts.push(env.DB.prepare("UPDATE producao_espera SET pecas = MAX(0, pecas - ?) WHERE pedido_id=? AND parte=? AND setor='corte'").bind(q, pedido_id, parte));
        if (setor === "expedicao") expedicao.set(chave, (expedicao.get(chave) || 0) + q);
        falta -= q; sairam += q;
      }
      if (falta > 0) {
        const presas = daLinha.filter((l) => l.situacao === "retrabalho" || l.situacao === "expedido" || l.setor === "costura");
        const onde = [...new Set(presas.map((l) => NOME[l.situacao] || NOME[l.setor] || l.setor))].join(" e ");
        return nao("peca_presa", `${nome}: faltam ${falta} peça(s) para tirar, mas estão ${onde || "fora do alcance"}. Espere voltar (ou desfaça o envio) e tente de novo.`);
      }
    }
    if (!mexeu) continue;
    const card = (cards || []).find((c) => c.parte === parte);
    if (!card) continue;
    await garantirFichaPecas(env, pedido_id, parte);
    await espelharMestreNaFicha(env, pedido_id, parte);
    stmts.push(env.DB.prepare("DELETE FROM producao_espera WHERE pedido_id=? AND parte=? AND pecas<=0").bind(pedido_id, parte));
    stmts.push(...instrucoesRefletir(env, pedido_id, parte));
    stmts.push(...instrucoesMestre(env, pedido_id, parte, card.setor));
  }

  for (const [chave, q] of expedicao) {
    const s = await saidaDaExpedicao(env, pedido_id, chave, q, []);
    if ("error" in s) return nao(s.error, s.error === "informe_os_codigos" ? "Há peças que sairiam já bipadas na Expedição. Desfaça a bipagem delas antes." : "Este pedido já tem nota fiscal ou despacho: não dá para tirar peças por aqui. Fale com o Fiscal.");
    stmts.push(...s.stmts);
  }
  // reserva e peças já separadas (entram no MESMO lote)
  const est = await planejarEstoque(env, pedido_id, itens === null ? [] : normal, u, reqId);
  if ("erro" in est) return est;
  stmts.push(...est.stmts);
  return { stmts, entraram, sairam };
}

// Acerta as etiquetas/códigos das peças com a lista nova: sobra é anulada (guardada), falta ganha código novo.
// Pedido que ainda não gerou códigos não precisa de nada (eles nascem já certos).
export async function ajustarCodigos(env: Env, pedido_id: string, esperadas: { produto: string | null; ref: string | null; cor: string | null; tamanho: string | null; tipo: string; nivel: string; grupo: number | null; origem?: string | null }[], quem: string, trocaId: string): Promise<void> {
  type Cod = { codigo: string; seq: number; produto: string | null; ref: string | null; cor: string | null; tamanho: string | null; tipo: string; nivel: string; grupo: number | null; origem?: string | null; bipado_em: string | null; separado_em: string | null; etiqueta?: string | null };
  await atribuirOrigens(env, pedido_id); // etiquetas antigas da explosão ganham o pedido antes de comparar
  const { results: atuais } = await env.DB.prepare("SELECT * FROM peca_codigo WHERE pedido_id=? ORDER BY seq").bind(pedido_id).all<Cod>();
  if (!atuais?.length) return;
  const k = (x: { ref: string | null; cor: string | null; tamanho: string | null; tipo: string; origem?: string | null }) => [x.ref || "", x.cor || "", x.tamanho || "", x.tipo || "", x.origem || ""].join("|").toUpperCase();
  const soltas = <T extends { nivel: string; grupo: number | null }>(l: T[]) => l.filter((x) => x.nivel === "peca" && x.grupo == null);
  const resta = new Map<string, number>();
  for (const e of soltas(esperadas)) resta.set(k(e), (resta.get(k(e)) || 0) + 1);
  const stmts: D1PreparedStatement[] = [];
  // conserva primeiro as bipadas/separadas
  for (const c of soltas(atuais).sort((a, b) => Number(!!(b.bipado_em || b.separado_em)) - Number(!!(a.bipado_em || a.separado_em)) || a.seq - b.seq)) {
    const n = resta.get(k(c)) || 0;
    if (n > 0) { resta.set(k(c), n - 1); continue; }
    stmts.push(env.DB.prepare("INSERT OR IGNORE INTO peca_codigo_anulado (codigo, pedido_id, troca_id, produto, ref, cor, tamanho, tipo, etiqueta, separado_em, anulado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?)").bind(c.codigo, pedido_id, trocaId, c.produto, c.ref, c.cor, c.tamanho, c.tipo, c.etiqueta ?? null, c.separado_em, quem));
    stmts.push(env.DB.prepare("DELETE FROM peca_codigo WHERE codigo=? AND pedido_id=?").bind(c.codigo, pedido_id));
  }
  const pref = atuais[0].codigo.replace(/-(K\d+|\d+)$/, "");
  const { results: velhos } = await env.DB.prepare("SELECT codigo FROM peca_codigo_anulado WHERE pedido_id=?").bind(pedido_id).all<{ codigo: string }>();
  let n = Math.max(0, ...[...atuais, ...(velhos || [])].map((x) => Number(/-(\d+)$/.exec(x.codigo)?.[1] || 0)));
  let seq = Math.max(0, ...atuais.map((x) => Number(x.seq) || 0));
  for (const e of soltas(esperadas)) {
    const f = resta.get(k(e)) || 0;
    if (f <= 0) continue;
    resta.set(k(e), f - 1);
    stmts.push(env.DB.prepare("INSERT INTO peca_codigo (codigo, pedido_id, seq, produto, ref, cor, tamanho, tipo, kit, nivel, grupo, origem) VALUES (?,?,?,?,?,?,?,?,0,'peca',NULL,?)").bind(`${pref}-${String(++n).padStart(3, "0")}`, pedido_id, ++seq, e.produto, e.ref, e.cor, e.tamanho, e.tipo, e.origem ?? null));
  }
  // KITS: o conjunto (caixa + peças de dentro) entra e sai junto
  const kk = (x: { ref: string | null; cor: string | null; origem?: string | null }) => [x.ref || "", x.cor || "", x.origem || ""].join("|").toUpperCase();
  const restaKit = new Map<string, number[]>(); // grupos esperados por (ref, cor, pedido original)
  for (const e of esperadas) if (e.nivel === "kit" && e.grupo != null) restaKit.set(kk(e), [...(restaKit.get(kk(e)) || []), e.grupo]);
  for (const c of atuais.filter((x) => x.nivel === "kit").sort((a, b) => Number(!!b.separado_em) - Number(!!a.separado_em) || a.seq - b.seq)) {
    const f = restaKit.get(kk(c));
    if (f?.length) { f.shift(); continue; }
    for (const p of atuais.filter((x) => x.grupo === c.grupo)) {
      stmts.push(env.DB.prepare("INSERT OR IGNORE INTO peca_codigo_anulado (codigo, pedido_id, troca_id, produto, ref, cor, tamanho, tipo, etiqueta, separado_em, anulado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?)").bind(p.codigo, pedido_id, trocaId, p.produto, p.ref, p.cor, p.tamanho, p.tipo, p.etiqueta ?? null, p.separado_em, quem));
      stmts.push(env.DB.prepare("DELETE FROM peca_codigo WHERE codigo=? AND pedido_id=?").bind(p.codigo, pedido_id));
    }
  }
  let grupo = Math.max(0, ...atuais.map((x) => Number(x.grupo) || 0), ...(velhos || []).map((x) => Number(/-K(\d+)$/.exec(x.codigo)?.[1] || 0)));
  for (const lista of restaKit.values()) for (const g of lista) {
    grupo++;
    for (const e of esperadas.filter((x) => x.grupo === g)) {
      const codigo = e.nivel === "kit" ? `${pref}-K${grupo}` : `${pref}-${String(++n).padStart(3, "0")}`;
      stmts.push(env.DB.prepare("INSERT INTO peca_codigo (codigo, pedido_id, seq, produto, ref, cor, tamanho, tipo, kit, nivel, grupo, origem) VALUES (?,?,?,?,?,?,?,?,1,?,?,?)").bind(codigo, pedido_id, ++seq, e.produto, e.ref, e.cor, e.tamanho, e.tipo, e.nivel, grupo, e.origem ?? null));
    }
  }
  if (stmts.length) await env.DB.batch(stmts);
}
