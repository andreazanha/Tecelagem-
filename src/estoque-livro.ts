// PRODUÇÃO PARCIAL — ETAPA 10: peças de ESTOQUE (pronta entrega, kits, Edição Limitada) dentro do livro de saldos.
// Caminho: estoque (a separar) → revisão (conferência) → expedição. Nunca passa por setor de fabricação.
// Não existe um segundo estoque: o saldo é o do Syntech (erp_estoque), a reserva é a erp_reserva e a separação é a
// bipagem de sempre (peca_codigo + etiqueta BT). O livro só diz ONDE está cada quantidade do pedido.
// Nada aqui escreve no Syntech.
import type { Env } from "./index";
import { instrucoesMover, idCurto, parcialV2Ativo } from "./saldo-producao";
import { chaveLinha, comOrigem, corDoRotulo, nomeDoRotulo } from "./parcial-linha";
import { ehKit, criarCatalogo, type ItemBase } from "./classificar";
import { carregarComposicoes } from "./composicao";
import { ehExplosao, origemDoItem, type ItemOrigem, type Linha, type PedidoRef } from "./linhas-pedido";
import { explodirPedido, explodirAlvo, reservadoDe, saldoDe, FILTRO_RESERVA_ATIVA, ehRefReservavel, type ItemConsumo } from "./loja-estoque";
import { unidadesEsperadas } from "./routes/pedidos";
import { instrucoesRefletir } from "./entrada-livro";
import { instrucoesMestre, desmembrarPEestoque } from "./routes/producao";

export const ehParteEstoque = (parte: string) => /^pronta-entrega(-sep)?(#.*)?$/.test(parte);
export const SQL_PARTE_ESTOQUE = "(pr.parte IN ('pronta-entrega','pronta-entrega-sep') OR pr.parte LIKE 'pronta-entrega%#%')";

type Item = ItemOrigem & { erp_tamanho?: string | null };
type Quem = { id: string; nome: string };

async function catalogo(env: Env) {
  const m = await env.DB.prepare("SELECT nome, parte, composicao, ref, tassel_peseira, tassel_almofada, pronta_entrega FROM modelos").all();
  return criarCatalogo(m.results as never[], await carregarComposicoes(env));
}
const itensDoPedido = async (env: Env, pedido_id: string) =>
  (await env.DB.prepare("SELECT produto, ref, cor_grade, tamanho, erp_tamanho, qtd, parte, kit, origem FROM pedido_itens WHERE pedido_id=?").bind(pedido_id).all<Item>()).results || [];

// Linhas do livro de uma parte de ESTOQUE: uma por PEÇA FÍSICA (o kit pai não conta como peça).
export async function linhasEstoque(env: Env, pedido_id: string, parte: string, ped: PedidoRef, itensNovos?: ItemOrigem[]): Promise<Linha[]> {
  const cat = await catalogo(env);
  const itens = ((itensNovos ?? (await itensDoPedido(env, pedido_id))) as ItemBase[]).filter((i) => ehKit(i, cat)) as Item[];
  if (!itens.length) return [];
  const exp = await unidadesEsperadas(env, pedido_id, itens.map((i) => ({
    produto: String(i.produto || ""), ref: i.ref || null, cor: (i as { cor_grade?: string | null }).cor_grade || null,
    tamanho: i.tamanho || null, qtd: Number(i.qtd) || 0, kit: i.kit ? 1 : 0, origem: i.origem || null,
  })));
  const explosao = ehExplosao(ped);
  const alvo = parte.includes("#") ? parte.slice(parte.indexOf("#") + 1).trim() : "";
  const retiradas = new Set<string>();
  if (explosao && !alvo) {
    const { results } = await env.DB.prepare("SELECT parte FROM producao WHERE pedido_id=? AND parte LIKE ?").bind(pedido_id, parte + "#%").all<{ parte: string }>();
    for (const r of results || []) retiradas.add(r.parte.slice(parte.length + 1));
  }
  const linhas = new Map<string, Linha>();
  for (const u of exp?.unidades || []) {
    if (u.nivel !== "peca") continue;
    const origem = explosao ? String(u.origem || "") : "";
    if (retiradas.has(origem) || (alvo && origem !== alvo)) continue;
    const chave = chaveDaPeca(u, origem);
    const l = linhas.get(chave);
    if (l) l.qtd++; else linhas.set(chave, { chave, cor: String(u.cor || ""), origem, qtd: 1 });
  }
  return [...linhas.values()];
}

export const chaveDaPeca = (p: { produto?: string | null; cor?: string | null; tamanho?: string | null; tipo?: string | null }, origem: string) =>
  comOrigem(chaveLinha(String(p.cor || ""), String(p.produto || ""), String(p.tipo || ""), String(p.tamanho || "")), origem);

// ENTRADA das partes de estoque no livro (chamada depois das partes de produção). Só card que ainda está no Estoque,
// e só quando as partes de produção do mesmo pedido já estão no livro ou ainda vão entrar (nunca misturar com a rotina antiga).
export async function entrarEstoqueNoLivro(env: Env, pedido_id?: string): Promise<number> {
  if (!(await parcialV2Ativo(env))) return 0;
  await desmembrarPEestoque(env).catch(() => {}); // explosão: primeiro um card por pedido original
  const { results } = await env.DB.prepare(
    `SELECT pr.pedido_id, pr.parte, p.numero_erp, p.codigo_pai FROM producao pr JOIN pedidos p ON p.id=pr.pedido_id
      WHERE ${SQL_PARTE_ESTOQUE} AND COALESCE(p.reposicao,0)=0 AND pr.setor='estoque' AND pr.finalizado_em IS NULL
        AND COALESCE(p.status,'') NOT IN ('aguardando_aprovacao','aguardando_explosao','excluido')
        AND (?1='' OR pr.pedido_id=?1)
        AND NOT EXISTS (SELECT 1 FROM mov_producao m WHERE m.pedido_id=pr.pedido_id AND m.parte=pr.parte)
        AND NOT EXISTS (SELECT 1 FROM producao_envios e WHERE e.pedido_id=pr.pedido_id AND e.parte=pr.parte)
        AND NOT EXISTS (SELECT 1 FROM entrega_parcial ep WHERE ep.pedido_id=pr.pedido_id)
        AND NOT EXISTS (SELECT 1 FROM producao o WHERE o.pedido_id=pr.pedido_id AND o.parte NOT LIKE 'pronta-entrega%'
              AND NOT EXISTS (SELECT 1 FROM saldo_producao s WHERE s.pedido_id=o.pedido_id AND s.parte=o.parte)
              AND NOT (COALESCE(o.setor,'tecelagem')='tecelagem' AND COALESCE(o.status,'aguardando')='aguardando' AND o.iniciado_em IS NULL))
      LIMIT 100`
  ).bind(pedido_id || "").all<{ pedido_id: string; parte: string; numero_erp: string | null; codigo_pai: string | null }>();
  let n = 0;
  for (const c of results || []) {
    // explosão com "junto" e "separado" ao mesmo tempo: não dá para saber com segurança o que é de cada card → rotina antiga
    const duas = await env.DB.prepare("SELECT COUNT(DISTINCT CASE WHEN parte LIKE 'pronta-entrega-sep%' THEN 2 ELSE 1 END) AS n FROM producao WHERE pedido_id=? AND parte LIKE 'pronta-entrega%'").bind(c.pedido_id).first<{ n: number }>();
    if (Number(duas?.n || 0) > 1) continue;
    const linhas = await linhasEstoque(env, c.pedido_id, c.parte, c);
    if (!linhas.length) continue;
    const stmts: D1PreparedStatement[] = [];
    for (const l of linhas)
      stmts.push(...instrucoesMover(env, { id: await idCurto("ent", `${c.pedido_id}|${c.parte}|${l.chave}`), pedido_id: c.pedido_id, parte: c.parte, chave: l.chave, de: null, para: { setor: "estoque" }, qtd: l.qtd, usuario: "Sistema", motivo: "Peças de estoque do pedido (a separar)", origem: "entrada" }));
    stmts.push(env.DB.prepare("UPDATE producao SET pecas=?, bloqueado=0 WHERE pedido_id=? AND parte=?").bind(linhas.reduce((s, l) => s + l.qtd, 0), c.pedido_id, c.parte));
    stmts.push(...instrucoesRefletir(env, c.pedido_id, c.parte));
    try { await env.DB.batch(stmts); n++; } catch { /* outra requisição entrou primeiro: o lote inteiro desfaz */ }
  }
  // peça separada antes de o pedido entrar no livro é acompanhada agora
  for (const id of new Set((results || []).map((r) => r.pedido_id))) await sincronizarSeparacao(env, id, null);
  return n;
}

type Cod = { codigo: string; produto: string | null; ref: string | null; cor: string | null; tamanho: string | null; tipo: string | null; nivel: string; grupo: number | null; origem: string | null; separado_em: string | null };

// A SEPARAÇÃO (bipagem) manda no livro: cada peça separada passa do Estoque para a Revisão; desfeita, volta.
// Um movimento por peça, com id fixo (repetir ou duas telas ao mesmo tempo não duplicam).
export async function sincronizarSeparacao(env: Env, pedido_id: string, u: Quem | null): Promise<number> {
  if (!(await parcialV2Ativo(env))) return 0;
  const { results: saldos } = await env.DB.prepare("SELECT parte, chave, setor, situacao, qtd FROM saldo_producao WHERE pedido_id=? AND parte LIKE 'pronta-entrega%' AND situacao<>'cancelado' AND qtd>0")
    .bind(pedido_id).all<{ parte: string; chave: string; setor: string; situacao: string; qtd: number }>();
  if (!saldos?.length) return 0;
  const ped = await env.DB.prepare("SELECT numero_erp, codigo_pai FROM pedidos WHERE id=?").bind(pedido_id).first<PedidoRef>();
  const explosao = ehExplosao(ped);
  const { results: cods } = await env.DB.prepare("SELECT codigo, produto, ref, cor, tamanho, tipo, nivel, grupo, origem, separado_em FROM peca_codigo WHERE pedido_id=? ORDER BY seq").bind(pedido_id).all<Cod>();
  const kitSeparado = new Set((cods || []).filter((c) => c.nivel === "kit" && c.separado_em).map((c) => c.grupo));
  const { results: movs } = await env.DB.prepare("SELECT motivo AS codigo, parte, chave, origem FROM mov_producao WHERE pedido_id=? AND origem IN ('separacao','separacao_desfeita') ORDER BY rowid").bind(pedido_id)
    .all<{ codigo: string; parte: string; chave: string; origem: string }>();
  const ultimo = new Map<string, { parte: string; chave: string; origem: string; n: number }>();
  for (const m of movs || []) ultimo.set(m.codigo, { parte: m.parte, chave: m.chave, origem: m.origem, n: (ultimo.get(m.codigo)?.n || 0) + 1 });

  const livre = new Map<string, number>(); // saldo ainda não usado por esta sincronização
  for (const s of saldos) livre.set([s.parte, s.chave, s.setor, s.situacao].join("|"), Number(s.qtd));
  const partes = [...new Set(saldos.map((s) => s.parte))];
  const stmts: D1PreparedStatement[] = [];
  const mexidas = new Set<string>();
  let movidas = 0;
  for (const c of cods || []) {
    if (c.nivel !== "peca") continue;
    const separada = c.grupo != null ? kitSeparado.has(c.grupo) : !!c.separado_em;
    const antes = ultimo.get(c.codigo);
    const foi = antes?.origem === "separacao";
    if (separada === foi) continue;
    const chave = antes?.chave || chaveDaPeca(c, explosao ? String(c.origem || "") : "");
    const onde = separada ? [["estoque", "normal"]] : [["revisao", "normal"], ["revisao", "revisado"], ["expedicao", "normal"]];
    let achou: { parte: string; setor: string; situacao: string } | null = null;
    for (const parte of antes ? [antes.parte] : partes) {
      for (const [setor, situacao] of onde) {
        const k = [parte, chave, setor, situacao].join("|");
        if ((livre.get(k) || 0) > 0) { achou = { parte, setor, situacao }; livre.set(k, livre.get(k)! - 1); break; }
      }
      if (achou) break;
    }
    if (!achou) continue; // peça de produção (sem linha no estoque) ou já despachada/cancelada
    stmts.push(...instrucoesMover(env, {
      id: await idCurto("sep", `${pedido_id}|${c.codigo}|${antes?.n || 0}`), pedido_id, parte: achou.parte, chave,
      de: { setor: achou.setor, situacao: achou.situacao }, para: { setor: separada ? "revisao" : "estoque" }, qtd: 1,
      usuario_id: u?.id || null, usuario: u?.nome || "Sistema", motivo: c.codigo, origem: separada ? "separacao" : "separacao_desfeita",
    }));
    mexidas.add(achou.parte);
    movidas++;
  }
  if (!stmts.length) return 0;
  for (const parte of mexidas) {
    const card = await env.DB.prepare("SELECT COALESCE(setor,'estoque') AS setor FROM producao WHERE pedido_id=? AND parte=?").bind(pedido_id, parte).first<{ setor: string }>();
    if (card) stmts.push(...instrucoesRefletir(env, pedido_id, parte), ...instrucoesMestre(env, pedido_id, parte, card.setor));
  }
  try { await env.DB.batch(stmts); } catch { return 0; } // outra bipagem moveu junto: a próxima sincronização completa
  return movidas;
}

// Quantas peças de estoque ainda faltam separar numa parte.
export async function faltaSeparar(env: Env, pedido_id: string, parte: string): Promise<{ n: number; linhas: string[] }> {
  const { results } = await env.DB.prepare("SELECT chave, qtd FROM saldo_producao WHERE pedido_id=? AND parte=? AND setor='estoque' AND situacao='normal' AND qtd>0").bind(pedido_id, parte).all<{ chave: string; qtd: number }>();
  return { n: (results || []).reduce((s, r) => s + Number(r.qtd), 0), linhas: (results || []).map((r) => `${r.qtd} ${corDoRotulo(r.chave)} · ${nomeDoRotulo(r.chave)}`) };
}

// ───────── ALTERAÇÃO / CANCELAMENTO: reserva e devolução ao estoque ─────────
const up = (s: unknown) => String(s ?? "").trim().toUpperCase();
const consumoJson = (c: Map<string, ItemConsumo>) => [...c.values()].filter((x) => ehRefReservavel(x.ref));

// Tira da reserva do pedido as quantidades liberadas (nunca fica negativa; linha zerada é apagada).
export function instrucoesLiberarReserva(env: Env, pedido_id: string, itens: { ref: string; cor: string; tam: string; qtd: number }[]): D1PreparedStatement[] {
  const stmts: D1PreparedStatement[] = [];
  const onde = "pedido_id=? AND lower(ref)=lower(?) AND lower(COALESCE(cor,''))=lower(?) AND COALESCE(tamanho,'')=?";
  for (const c of itens) {
    // soma o que sobra numa única linha (a primeira) e apaga as demais
    stmts.push(env.DB.prepare(`UPDATE erp_reserva SET qtd = MAX(0, (SELECT COALESCE(SUM(qtd),0) FROM erp_reserva WHERE ${onde}) - ?)
        WHERE id = (SELECT id FROM erp_reserva WHERE ${onde} ORDER BY id LIMIT 1)`).bind(pedido_id, c.ref, c.cor, c.tam, c.qtd, pedido_id, c.ref, c.cor, c.tam));
    stmts.push(env.DB.prepare(`DELETE FROM erp_reserva WHERE ${onde} AND (qtd<=0 OR id <> (SELECT id FROM erp_reserva WHERE ${onde} ORDER BY id LIMIT 1))`).bind(pedido_id, c.ref, c.cor, c.tam, pedido_id, c.ref, c.cor, c.tam));
  }
  return stmts;
}

// `novos` = itens depois da alteração ([] = pedido cancelado). Devolve os comandos (para entrar no MESMO lote da alteração).
export async function planejarEstoque(env: Env, pedido_id: string, novos: ItemOrigem[], u: Quem, reqId: string): Promise<{ erro: string; msg: string } | { stmts: D1PreparedStatement[]; aDevolver: number }> {
  const ped = (await env.DB.prepare("SELECT numero_erp, codigo_pai FROM pedidos WHERE id=?").bind(pedido_id).first<PedidoRef>()) || {};
  const explosao = ehExplosao(ped);
  const cat = await catalogo(env);
  const atuais = await itensDoPedido(env, pedido_id);
  const grupo = (i: Item) => [up(i.ref), up((i as { cor_grade?: string }).cor_grade), up(i.tamanho), explosao ? origemDoItem(i, ped) : ""].join("|");
  type G = { ref: string; cor: string; tamanho: string; tam: string; origem: string; kit: boolean; antes: number; depois: number };
  const g = new Map<string, G>();
  const somar = (lista: Item[], campo: "antes" | "depois") => {
    for (const i of lista) {
      if (!ehKit(i as ItemBase, cat) && !ehRefReservavel(String(i.ref || ""))) continue;
      const k = grupo(i);
      const x = g.get(k) || { ref: String(i.ref || ""), cor: String((i as { cor_grade?: string }).cor_grade || ""), tamanho: String(i.tamanho || ""), tam: "", origem: explosao ? origemDoItem(i, ped) : "", kit: false, antes: 0, depois: 0 };
      if (i.erp_tamanho) x.tam = String(i.erp_tamanho);
      if (i.kit) x.kit = true;
      x[campo] += Math.max(0, Math.trunc(Number(i.qtd) || 0));
      g.set(k, x);
    }
  };
  somar(atuais, "antes");
  somar(novos as Item[], "depois");

  const { results: cods } = await env.DB.prepare("SELECT codigo, ref, cor, tamanho, nivel, grupo, origem, etiqueta, separado_em FROM peca_codigo WHERE pedido_id=? ORDER BY seq").bind(pedido_id)
    .all<{ codigo: string; ref: string | null; cor: string | null; tamanho: string | null; nivel: string; grupo: number | null; origem: string | null; etiqueta: number | null; separado_em: string | null }>();
  const medida = (s: unknown) => up(s).replace(/X/g, "×").replace(/\./g, ",").replace(/\s/g, "");
  const reservas = (await env.DB.prepare("SELECT COUNT(*) AS n FROM erp_reserva WHERE pedido_id=?").bind(pedido_id).first<{ n: number }>())?.n || 0;

  const stmts: D1PreparedStatement[] = [];
  const liberar: { ref: string; cor: string; tam: string; qtd: number }[] = [];
  const aumentar: { ref: string; cor: string; tam: string; qtd: number }[] = [];
  let aDevolver = 0;
  for (const x of g.values()) {
    const delta = x.depois - x.antes;
    if (delta > 0) { aumentar.push({ ref: x.ref, cor: x.cor, tam: x.tam, qtd: delta }); continue; }
    if (!delta) continue;
    // unidades já SEPARADAS (kit inteiro ou peça avulsa) que passam do novo total precisam voltar fisicamente ao estoque
    const doItem = (cods || []).filter((c) => (c.nivel === "kit" || c.grupo == null) && up(c.ref) === up(x.ref) && up(c.cor) === up(x.cor) && (!explosao || String(c.origem || "") === x.origem) && (c.nivel === "kit" || medida(c.tamanho) === medida(x.tamanho)));
    const separadas = doItem.filter((c) => c.separado_em);
    const voltam = Math.min(-delta, Math.max(0, separadas.length - x.depois));
    const semSeparar = -delta - voltam;
    if (semSeparar) liberar.push({ ref: x.ref, cor: x.cor, tam: x.tam, qtd: semSeparar });
    for (const c of separadas.slice(separadas.length - voltam)) {
      const consumo = consumoJson(await explodirPedido(env, [{ ref: x.ref, cor: x.cor, tam: x.tam, qtd: 1 }]));
      stmts.push(env.DB.prepare("INSERT OR IGNORE INTO estoque_pendencia (id, pedido_id, tipo, codigo, etiqueta, ref, cor, tamanho, consumo, motivo, criado_por) VALUES (?,?,'devolucao',?,?,?,?,?,?,?,?)")
        .bind(await idCurto("dev", `${reqId}|${c.codigo}`), pedido_id, c.codigo, c.etiqueta, x.ref, x.cor, x.tamanho, reservas ? JSON.stringify(consumo) : "[]", x.depois ? "Pedido alterado" : "Pedido cancelado ou item retirado", u.nome));
      aDevolver++;
    }
  }

  // reserva: só mexe em pedido que já reserva (carrinho da loja). A peça separada continua reservada até voltar.
  if (reservas && liberar.length) stmts.push(...instrucoesLiberarReserva(env, pedido_id, consumoJson(await explodirPedido(env, liberar))));
  if (reservas && aumentar.length) {
    for (const c of await explodirAlvo(env, aumentar)) {
      const propria = (await env.DB.prepare("SELECT COALESCE(SUM(qtd),0) AS q FROM erp_reserva WHERE pedido_id=? AND lower(ref)=lower(?) AND lower(COALESCE(cor,''))=lower(?) AND COALESCE(tamanho,'')=?").bind(pedido_id, c.ref, c.cor, c.tam).first<{ q: number }>())?.q || 0;
      const livre = (await saldoDe(env, c.ref, c.cor, c.tam)) - (await reservadoDe(env, c.ref, c.cor, c.tam, pedido_id)) - propria;
      if (c.qtd > livre) return { erro: "sem_estoque", msg: `Não há estoque para aumentar ${c.ref} ${c.cor}: pede mais ${c.qtd}, disponível ${Math.max(0, livre)}.` };
      // reconferido na hora de gravar: se outra pessoa levou a peça, a linha inválida (-1) desfaz o lote inteiro
      stmts.push(env.DB.prepare(`INSERT INTO saldo_producao (pedido_id,parte,chave,setor,situacao,qtd) SELECT ?1,'guarda','guarda','guarda','guarda',-1
          WHERE ?2 > (SELECT COALESCE(SUM(saldo),0) FROM erp_estoque WHERE lower(ref)=lower(?3) AND lower(COALESCE(cor,''))=lower(?4) AND COALESCE(tamanho,'')=?5)
            - (SELECT COALESCE(SUM(rv.qtd),0) FROM erp_reserva rv JOIN pedidos p ON p.id=rv.pedido_id
                WHERE lower(rv.ref)=lower(?3) AND lower(COALESCE(rv.cor,''))=lower(?4) AND COALESCE(rv.tamanho,'')=?5 AND (rv.pedido_id=?1 OR ${FILTRO_RESERVA_ATIVA}))`)
        .bind(pedido_id, c.qtd, c.ref, c.cor, c.tam));
      stmts.push(env.DB.prepare("INSERT INTO erp_reserva (id, pedido_id, ref, cor, tamanho, qtd) VALUES (?,?,?,?,?,?)").bind(await idCurto("rsv", `${reqId}|${c.ref}|${c.cor}|${c.tam}`), pedido_id, c.ref, c.cor || null, c.tam || null, c.qtd));
    }
  }
  return { stmts, aDevolver };
}
