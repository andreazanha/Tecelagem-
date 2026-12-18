import { Hono, type Context } from "hono";
import { marcarPecasDosKits } from "../pecas-kit";
import { retidoPeloPcp } from "../trava-pcp";
import { anexarEsperas } from "../producao-linha-unica";
import type { Env } from "../index";
import { classificar, blocosDoPedidoNaParte, criarCatalogo, resolverModelo, ehKit, juntarCapaAlmofadaBlocos, type ItemBase } from "../classificar";
import { carregarComposicoes } from "../composicao";
import { casarProduto } from "./produtos";
import { exigirFuncao, exigirAlgumaFuncao, exigirEditarSetor } from "../permissoes";
import { necessidadeProducao } from "../loja-estoque";
import { chaveLinha, corDoRotulo, ehRotuloDeLinha, localDaLinha, nomeDoRotulo } from "../parcial-linha";
import { enviarWhatsapp } from "./atendimento";
import { usuarioLogado } from "../sessao";
import { capacidades } from "../central-perm";
import { linhaDoTempo, type EventoHist } from "../pedido-historico";
import { motivoValeNoSetor } from "./pausas";

import { ErroRomaneio, concluirRevisao, desfazerRetorno, devolverRomaneioComDefeito, faltaParaExpedir, idDoRomaneio, linhasPorRomaneio, lotesDoPedido, marcarRetornados, marcarRevisao, pedidoDoId, retornarRomaneio } from "../romaneio-retorno";

export const producao = new Hono<{ Bindings: Env }>();
// "parte-unica@rom2" → linha de UM romaneio (Costura/Revisão).
const romDaParte = (p: string): number => Number(/@rom(\d+)$/.exec(p)?.[1] || 0);
const erroRomaneio = (c: Context, e: unknown) => { if (e instanceof ErroRomaneio) return c.json({ error: e.codigo, msg: e.message }, e.status as 409); throw e; };

// ── HISTÓRICO do pedido nas janelas dos setores: a MESMA linha do tempo da Central (quem fez o quê, quando).
// Recebe o id do pedido de PRODUÇÃO; acha o(s) pedido(s) de venda que o originaram (número de produção ou origem da explosão).
// Só lê. Quem não tem a função "central.historico" não vê. Registrada antes das rotas /:pedido_id/:parte.
producao.get("/historico-pedido/:id", async (c) => {
  const k = await capacidades(c);
  if (!k) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!k.cap.historico) return c.json({ permitido: false, eventos: [] });
  const id = c.req.param("id");
  const prod = await c.env.DB.prepare("SELECT id, numero_erp, codigo_pai, created_at, data_pedido FROM pedidos WHERE id=?").bind(id).first<{ id: string; numero_erp: string | null; codigo_pai: string | null; created_at: string | null; data_pedido: string | null }>();
  if (!prod) return c.json({ error: "nao_encontrado" }, 404);
  const { results: org } = await c.env.DB.prepare("SELECT DISTINCT origem FROM pedido_itens WHERE pedido_id=? AND COALESCE(origem,'')<>''").bind(id).all<{ origem: string }>();
  const nums = [...new Set([prod.numero_erp, prod.codigo_pai, ...(org || []).map((o) => o.origem)].map((x) => String(x || "").trim()).filter(Boolean))].slice(0, 90);
  const vendas = nums.length
    ? (await c.env.DB.prepare(`SELECT * FROM pedidos WHERE canal='loja_b2b' AND producao_numero IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(nums)).all<Record<string, unknown>>()).results || []
    : [];
  const base = vendas.length ? vendas : [{ id: prod.id, producao_numero: prod.numero_erp || prod.codigo_pai || "", created_at: prod.created_at, data_pedido: prod.data_pedido }];
  const eventos: EventoHist[] = [];
  for (const v of base) {
    const ev = await linhaDoTempo(c.env, v);
    const rot = base.length > 1 ? " [" + String(v.producao_numero || "") + "]" : "";
    for (const e of ev) eventos.push(rot ? { ...e, descricao: e.descricao + rot } : e);
  }
  eventos.sort((a, b) => a.em.localeCompare(b.em));
  return c.json({ permitido: true, eventos });
});

// ── RELATÓRIO DETALHADO de produção (livro-razão) ──────────────────────────────────
// Cada ação registrada em producao_eventos, com quem fez (agente), tempo da fase e as
// irregularidades: conclusão instantânea (suspeito) e ação fora do setor (fora_setor).
// Registrado ANTES das rotas /:pedido_id/:parte pra "relatorio" não cair no parâmetro.
// Filtros: de/ate (data), setor, operador (agente ou dono), flag (suspeito|fora|irregular).
producao.get("/relatorio/detalhado", async (c) => {
  const g = await exigirFuncao(c, "relatorios"); if ("erro" in g) return g.erro;   // admin sempre passa
  const de = (c.req.query("de") || "").slice(0, 10);
  const ate = (c.req.query("ate") || "").slice(0, 10);
  const setor = (c.req.query("setor") || "").trim();
  const operador = (c.req.query("operador") || "").trim();
  const flag = (c.req.query("flag") || "").trim();
  const cond: string[] = ["1=1"];
  const binds: unknown[] = [];
  if (de) { cond.push("date(pe.em) >= date(?)"); binds.push(de); }
  if (ate) { cond.push("date(pe.em) <= date(?)"); binds.push(ate); }
  if (setor) { cond.push("pe.setor = ?"); binds.push(setor); }
  if (operador) { cond.push("(lower(COALESCE(pe.agente,'')) LIKE '%'||lower(?)||'%' OR lower(COALESCE(pe.operador,'')) LIKE '%'||lower(?)||'%')"); binds.push(operador, operador); }
  if (flag === "suspeito") cond.push("pe.suspeito = 1");
  else if (flag === "fora") cond.push("pe.fora_setor = 1");
  else if (flag === "irregular") cond.push("(pe.suspeito = 1 OR pe.fora_setor = 1)");
  const where = cond.join(" AND ");
  const { results } = await c.env.DB.prepare(
    `SELECT pe.id, pe.em, pe.pedido_id, pe.parte, pe.setor, pe.status, pe.operador, pe.agente, pe.agente_setor,
            pe.duracao_seg, pe.suspeito, pe.fora_setor,
            p.numero_erp, p.codigo_pai, p.cliente_nome
       FROM producao_eventos pe LEFT JOIN pedidos p ON p.id = pe.pedido_id
      WHERE ${where}
      ORDER BY pe.em DESC, pe.id DESC LIMIT 1000`
  ).bind(...binds).all();
  const resumo = await c.env.DB.prepare(
    `SELECT COUNT(*) total, COALESCE(SUM(pe.suspeito),0) suspeitos, COALESCE(SUM(pe.fora_setor),0) fora,
            COUNT(DISTINCT COALESCE(NULLIF(pe.agente,''), pe.operador)) pessoas
       FROM producao_eventos pe LEFT JOIN pedidos p ON p.id = pe.pedido_id WHERE ${where}`
  ).bind(...binds).first();
  return c.json({ resumo, eventos: results });
});

// INTELIGÊNCIA DE ESTOQUE: para os cards de REPOSIÇÃO (produção p/ estocar),
// compara o estoque atual × mínimo do produto e sugere a ORDEM de produção
// (o mais em falta primeiro) — evita fazer tudo misturado.
type CardStock = Record<string, unknown> & { pedido_id: string; parte?: string; reposicao?: number | boolean; galga?: 3 | 7; une_pe?: number; pe_tipo?: string };
// O D1 aceita no máximo 100 valores por consulta: listas de pedidos vão em lotes (senão a tela inteira falha).
async function emLotes<T>(env: Env, ids: string[], sql: (ph: string) => string): Promise<T[]> {
  const tudo: T[] = [];
  for (let i = 0; i < ids.length; i += 90) {
    const lote = ids.slice(i, i + 90);
    const { results } = await env.DB.prepare(sql(lote.map(() => "?").join(","))).bind(...lote).all<T>();
    tudo.push(...results);
  }
  return tudo;
}

async function enriquecerEstoque(env: Env, cards: CardStock[]): Promise<CardStock[]> {
  const rep = cards.filter((c) => Number(c.reposicao) === 1);
  if (!rep.length) return cards;
  const ids = [...new Set(rep.map((c) => c.pedido_id))];
  const itens = await emLotes<{ pedido_id: string; produto: string; ref: string | null; cor_grade: string | null; tamanho: string | null; qtd: number }>(env, ids,
    (ph) => `SELECT pedido_id, produto, ref, cor_grade, tamanho, qtd FROM pedido_itens WHERE pedido_id IN (${ph})`);
  const { results: prods } = await env.DB.prepare(
    "SELECT id, nome, ref, cor, tamanho, estoque, estoque_min FROM produtos WHERE ativo = 1"
  ).all<{ id: string; nome: string; ref: string | null; cor: string | null; tamanho: string | null; estoque: number; estoque_min: number }>();

  // NOVO (estoque do Syntech): OPs criadas pelo módulo "Precisa Produzir" ficam ligadas em
  // producao_op_estoque (ref/cor/tamanho). Pra essas, o estoque atual + mínimo vêm do estoque
  // REAL do Syntech (disponível = montáveis do kit / saldo do avulso) e do estoque_min por
  // modelo+cor — os MESMOS números da tela Precisa Produzir. (O caminho antigo via produtos
  // fica de reserva pras reposições antigas que não têm OP vinculada.)
  const opRows = await emLotes<{ pedido_id: string; ref: string; cor: string; tamanho: string; modelo: string }>(env, ids,
    (ph) => `SELECT pedido_id, ref, COALESCE(cor,'') AS cor, COALESCE(tamanho,'') AS tamanho, COALESCE(modelo, ref) AS modelo
       FROM producao_op_estoque WHERE pedido_id IN (${ph})`);
  const opByPid = new Map(opRows.map((o) => [o.pedido_id, o]));
  const necMap = new Map<string, { disponivel: number; minimo: number }>();
  if (opRows.length) {
    const unidades = await necessidadeProducao(env).catch(() => []);
    for (const u of unidades) necMap.set(`${u.ref.toLowerCase()}|${u.cor.toLowerCase()}`, { disponivel: u.disponivel, minimo: u.minimo });
  }

  // por pedido, acha o produto mais crítico (menor cobertura) entre seus itens
  const info = new Map<string, { estoque: number; min: number; cobertura: number; nome: string }>();
  const cobertura = (est: number, min: number) => (min > 0 ? est / min : est > 0 ? 999 : 0);
  for (const pid of ids) {
    const op = opByPid.get(pid);
    if (op) {
      // Estoque do Syntech: usa os números do Precisa Produzir (kit montável / avulso + mínimo).
      const u = necMap.get(`${op.ref.toLowerCase()}|${op.cor.toLowerCase()}`);
      let est: number, min: number;
      if (u) { est = u.disponivel; min = u.minimo; }
      else {
        // OP de um produto específico (ex.: por tamanho) fora da fila de kit → saldo direto.
        const binds: unknown[] = [op.ref, op.cor];
        let sql = "SELECT COALESCE(SUM(saldo),0) AS s FROM erp_estoque WHERE lower(ref)=lower(?) AND lower(COALESCE(cor,''))=lower(?)";
        if (op.tamanho) { sql += " AND lower(COALESCE(tamanho,''))=lower(?)"; binds.push(op.tamanho); }
        const sal = await env.DB.prepare(sql).bind(...binds).first<{ s: number }>().catch(() => null);
        const mn = await env.DB.prepare("SELECT minimo FROM estoque_min WHERE lower(ref)=lower(?) AND lower(cor)=lower(?)").bind(op.ref, op.cor).first<{ minimo: number }>().catch(() => null);
        est = Number(sal?.s) || 0; min = Number(mn?.minimo) || 0;
      }
      info.set(pid, { estoque: est, min, cobertura: cobertura(est, min), nome: op.modelo });
      continue;
    }
    // Caminho antigo (produtos locais) pras reposições sem OP vinculada.
    let pior: { estoque: number; min: number; cobertura: number; nome: string } | null = null;
    for (const it of itens.filter((x) => x.pedido_id === pid)) {
      const p = casarProduto(it, prods) as (typeof prods)[number] | null;
      if (!p) continue;
      const est = Number(p.estoque) || 0, min = Number(p.estoque_min) || 0;
      const cob = cobertura(est, min);
      if (!pior || cob < pior.cobertura) pior = { estoque: est, min, cobertura: cob, nome: p.nome };
    }
    if (pior) info.set(pid, pior);
  }
  // ranqueia: abaixo do mínimo primeiro, menor cobertura, maior déficit
  const rank = rep.filter((c) => info.has(c.pedido_id)).map((c) => ({ c, ...info.get(c.pedido_id)! }));
  rank.sort((a, b) => {
    const aB = a.min > 0 && a.estoque <= a.min, bB = b.min > 0 && b.estoque <= b.min;
    if (aB !== bB) return aB ? -1 : 1;
    if (a.cobertura !== b.cobertura) return a.cobertura - b.cobertura;
    return b.min - b.estoque - (a.min - a.estoque);
  });
  rank.forEach((r, i) => {
    r.c.est_estoque = r.estoque;
    r.c.est_min = r.min;
    r.c.est_nome = r.nome;
    r.c.est_rank = i + 1;
    r.c.est_urgencia = r.estoque <= 0 ? "critico" : r.min > 0 && r.estoque <= r.min ? "baixo" : r.min > 0 && r.estoque <= r.min * 1.5 ? "atencao" : "ok";
  });
  return cards;
}

// ── AVISO DE URGÊNCIA DO CORTE (WhatsApp) ────────────────────────────────────
// 2x/dia (dias úteis) manda um resumo do que o Corte precisa priorizar: reposições
// críticas (estoque baixo/zerado) + pedidos de cliente perto/passados do prazo.
// Números em config: aviso_corte_wpp (setor do corte) + aviso_gerente_wpp (gerente).
function parseNums(v: string | null | undefined): string[] {
  const raw = (v || "").trim(); if (!raw) return [];
  let arr: unknown[] = [];
  if (raw.startsWith("[")) { try { const j = JSON.parse(raw); if (Array.isArray(j)) arr = j; } catch { arr = []; } }
  else arr = raw.split(/[,\n;]+/);
  const out: string[] = []; const seen = new Set<string>();
  for (const b of arr) { const n = String(b ?? "").replace(/\D/g, ""); if (n.length >= 10 && !seen.has(n)) { seen.add(n); out.push(n); } }
  return out;
}
async function cfgValor(env: Env, k: string): Promise<string> {
  return ((await env.DB.prepare("SELECT valor FROM config WHERE chave=?").bind(k).first<{ valor: string | null }>().catch(() => null))?.valor) || "";
}
export async function avisarCorteUrgencia(env: Env): Promise<{ enviados: number; urgentes: number; msg: string; numeros: number }> {
  const nums = [...new Set([...parseNums(await cfgValor(env, "aviso_corte_wpp")), ...parseNums(await cfgValor(env, "aviso_gerente_wpp"))])];
  const { results } = await env.DB.prepare(
    `SELECT pr.pedido_id, pr.parte, pr.setor, pr.status, pr.pecas, pr.resumo, p.numero_erp,
            COALESCE(NULLIF(pr.cliente,''), p.cliente_nome) AS cliente_nome, p.data_entrega, p.reposicao
       FROM producao pr JOIN pedidos p ON p.id = pr.pedido_id WHERE pr.setor='corte'`
  ).all<CardStock>().catch(() => ({ results: [] as CardStock[] }));
  const cards = await enriquecerEstoque(env, results);
  const hoje = new Date();
  const hojeMs = Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth(), hoje.getUTCDate());
  const limiteMs = hojeMs + 2 * 86400000; // hoje + 2 dias
  const repCrit: string[] = []; const cliUrg: string[] = [];
  for (const c of cards) {
    if (Number(c.reposicao) === 1) {
      if (c.est_urgencia === "critico" || c.est_urgencia === "baixo") {
        const nome = String(c.est_nome || c.resumo || c.numero_erp || "produto");
        repCrit.push(`• ${nome}: estoque ${Number(c.est_estoque) || 0}/${Number(c.est_min) || 0}`);
      }
    } else {
      const m = String(c.data_entrega || "").slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (m) { const ms = Date.UTC(+m[1], +m[2] - 1, +m[3]); if (ms <= limiteMs) {
        cliUrg.push(`• Pedido ${c.numero_erp || "?"}${c.cliente_nome ? " (" + c.cliente_nome + ")" : ""} — entrega ${m[3]}/${m[2]}${ms < hojeMs ? " ⚠️ atrasado" : ""}`);
      } }
    }
  }
  const urgentes = repCrit.length + cliUrg.length;
  let msg = "✂️ *Corte — urgências de hoje*\n";
  if (repCrit.length) msg += `\n🔴 *Reposição crítica* (estoque baixo):\n${repCrit.join("\n")}\n`;
  if (cliUrg.length) msg += `\n📦 *Pedidos de cliente no prazo:*\n${cliUrg.join("\n")}\n`;
  msg += urgentes ? "\nPrioridade: cortar esses primeiro. 💪" : "Nada urgente pra cortar agora. 👍";
  if (!urgentes || !nums.length) return { enviados: 0, urgentes, msg, numeros: nums.length };
  let enviados = 0;
  for (const tel of nums) { try { await enviarWhatsapp(env, tel, { tipo: "texto", texto: msg }); enviados++; } catch { /* segue */ } }
  return { enviados, urgentes, msg, numeros: nums.length };
}

// GALGA de cada card (3 ou 7), decidida PELO PRODUTO (catálogo de modelos):
//  • parte-1 → galga 3  •  parte-2 → galga 7
//  • parte-unica / kit (pronta-entrega) → resolve os modelos: se a maioria das peças
//    é de modelo da galga 3 (parte 1) → 3, senão → 7. Assim a "parte única" cai
//    sozinha na máquina certa, sem categoria à parte.
async function enriquecerGalga(env: Env, cards: CardStock[]): Promise<void> {
  const ids = [...new Set(cards.map((c) => c.pedido_id))];
  if (!ids.length) return;
  const itens = await emLotes<ItemBase & { pedido_id: string }>(env, ids,
    (ph) => `SELECT pedido_id, produto, ref, cor_grade, tamanho, qtd, kit, origem FROM pedido_itens WHERE pedido_id IN (${ph})`);
  const cat = await catalogoDe(env);
  const porPedido = new Map<string, (ItemBase & { pedido_id: string })[]>();
  for (const it of itens) {
    const g = porPedido.get(it.pedido_id) || [];
    g.push(it);
    porPedido.set(it.pedido_id, g);
  }
  const galgaDeItens = (arr: ItemBase[], kit: boolean): 3 | 7 => {
    let p1 = 0,
      p2 = 0;
    for (const it of arr.filter((x) => ehKit(x, cat) === kit)) {
      const parte = resolverModelo(it, cat)?.parte;
      const q = Number(it.qtd) || 1;
      if (parte === 1) p1 += q;
      else p2 += q;
    }
    return p1 > 0 && p1 >= p2 ? 3 : 7;
  };
  for (const c of cards) {
    const base = String(c.parte).split("#")[0];
    if (base === "parte-1") c.galga = 3;
    else if (base === "parte-2") c.galga = 7;
    else {
      const arr = porPedido.get(c.pedido_id) || [];
      c.galga = galgaDeItens(arr, base === "pronta-entrega");
    }
  }
}

// PRONTA-ENTREGA na Revisão:
//  • Marca `une_pe` nos cards cujo pedido tem um kit JUNTO (misto que se une à
//    produção na revisão e segue junto p/ a expedição). SÓ quando o pedido TEM mesmo uma parte de produção
//    (parte-1/2/única): pedido só de estoque (kits + ED avulso) NÃO é misto e segue sozinho p/ a Expedição.
//  • Traz também os kits SEPARADO (pronta-entrega-sep, ainda no Estoque) como
//    itens do menu "Pronta entrega" (produtos que saem do estoque, enviados à parte).
async function enriquecerRevisaoPE(env: Env, cards: CardStock[]): Promise<void> {
  const ids = [...new Set(cards.map((c) => c.pedido_id))];
  if (ids.length) {
    const junto = await emLotes<{ pedido_id: string }>(env, ids, (ph) => `SELECT DISTINCT pe.pedido_id FROM producao pe WHERE pe.parte = 'pronta-entrega' AND pe.pedido_id IN (${ph})
         AND EXISTS (SELECT 1 FROM producao pr WHERE pr.pedido_id = pe.pedido_id AND pr.parte NOT LIKE 'pronta-entrega%' AND pr.parte NOT LIKE 'reposicao%')`);
    const setJunto = new Set(junto.map((r) => r.pedido_id));
    for (const c of cards) if (setJunto.has(c.pedido_id)) c.une_pe = 1;
  }
  // Kits SEPARADO ainda no Estoque → entram no menu "Pronta entrega".
  const { results: sep } = await env.DB.prepare(
    `SELECT pr.pedido_id, pr.parte, pr.op, pr.setor, pr.status, pr.pecas, pr.resumo, pr.maquina, pr.operador,
            pr.prioridade, pr.iniciado_em, pr.finalizado_em,
            p.numero_erp, COALESCE(NULLIF(pr.cliente, ''), p.cliente_nome) AS cliente_nome,
            p.data_pedido, p.data_entrega, p.data_tecelagem, p.codigo_terceiro, p.codigo_pai, p.observacao, p.reposicao
       FROM producao pr JOIN pedidos p ON p.id = pr.pedido_id
      WHERE pr.parte = 'pronta-entrega-sep' AND pr.setor = 'estoque'
      ORDER BY (p.data_entrega IS NULL), p.data_entrega, p.numero_erp`
  ).all<CardStock>();
  for (const r of sep) {
    r.pe_tipo = "separado";
    cards.push(r);
  }
}

async function catalogoDe(env: Env) {
  const m = await env.DB.prepare(
    "SELECT nome, parte, composicao, ref, tassel_peseira, tassel_almofada, pronta_entrega FROM modelos"
  ).all();
  return criarCatalogo(m.results as never[], await carregarComposicoes(env));
}

// Peças de um pedido original numa parte do card (desmembramento e retirada de emergência — mesma contagem).
const pecasDoPedido = (parteBase: string, itens: ItemBase[], cat: ReturnType<typeof criarCatalogo>) =>
  blocosDoPedidoNaParte(itens, parteBase, cat).reduce((s, b) => s + b.total, 0);

// EXPLOSÃO (vários pedidos num card só): quanto de cada LOTE é de cada pedido original. Vai junto no histórico de cada
// movimentação, para o vínculo não depender de recontar depois. Card de um pedido só (ou já separado) → vazio.
export async function origensDosLotes(env: Env, pedido_id: string, parte: string, info: { numero_erp?: string | null; codigo_pai?: string | null }): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (parte.includes("#")) return out;
  const { results } = await env.DB.prepare("SELECT DISTINCT TRIM(COALESCE(origem,'')) AS o FROM pedido_itens WHERE pedido_id=?").bind(pedido_id).all<{ o: string }>();
  const primeiro = String(info.numero_erp || "").split(",")[0].trim() || String(info.codigo_pai || "");
  const origens = [...new Set((results || []).map((x) => x.o || primeiro).filter(Boolean))];
  if (origens.length < 2) return out;
  const soma = new Map<string, Record<string, number>>();
  for (const o of origens) {
    for (const bl of await blocosDaParte(env, pedido_id, `${parte}#${o}`, info)) for (const s of bl.sizes) {
      const k = chaveLinha(bl.cor, bl.modelo, s.tipo, s.tamanho, s.tassel);
      const q = Number(s.qtd) || 0;
      if (q <= 0) continue;
      const m = soma.get(k) || {}; m[o] = (m[o] || 0) + q; soma.set(k, m);
    }
  }
  for (const [k, m] of soma) out.set(k, JSON.stringify(m));
  return out;
}

// Peças deste card estão em mais de um setor (envio parcial) ou esperando no Corte: separar por pedido agora faria as que
// já seguiram voltarem para o setor do card. Só separa quando tudo estiver junto de novo.
async function dividido(env: Env, pedido_id: string, parte: string): Promise<boolean> {
  if (!(await temEnvios(env, pedido_id, parte))) return false;
  const f = await env.DB.prepare("SELECT COUNT(*) AS n FROM producao_pecas WHERE pedido_id=? AND parte=? AND pecas>0").bind(pedido_id, parte).first<{ n: number }>();
  const e = await env.DB.prepare("SELECT 1 AS x FROM producao_espera WHERE pedido_id=? AND parte=? AND pecas>0").bind(pedido_id, parte).first();
  return Number(f?.n) > 1 || !!e;
}
const MSG_DIVIDIDO = "Parte das peças deste card já está em outro setor. Separe por pedido quando todas estiverem juntas.";

// DESMEMBRA uma OP consolidada: separa o card (pedido_id, parte) em um card por
// OP de origem (número do pedido original). Cada card vira "<parte>#<op>" e guarda
// `op`. Segue a produção independente. Idempotente (não redivide o que já tem "#").
type CardRow = {
  pedido_id: string; parte: string; op: string | null; setor: string; status: string;
  pecas: number; operador: string | null; prioridade: number; iniciado_em: string | null; finalizado_em: string | null;
  bloqueado?: number | null;
};
async function desmembrarCard(env: Env, pedidoId: string, parteFull: string): Promise<{ ok: boolean; criados?: number; motivo?: string }> {
  if (parteFull.includes("#")) return { ok: false, motivo: "já desmembrado" };
  const card = await env.DB.prepare("SELECT * FROM producao WHERE pedido_id = ? AND parte = ?").bind(pedidoId, parteFull).first<CardRow>();
  if (!card) return { ok: false, motivo: "card não encontrado" };
  if (await dividido(env, pedidoId, parteFull)) return { ok: false, motivo: MSG_DIVIDIDO };
  const ped = await env.DB.prepare("SELECT numero_erp, codigo_pai, cliente_nome FROM pedidos WHERE id = ?").bind(pedidoId).first<{ numero_erp: string | null; codigo_pai: string | null; cliente_nome: string }>();
  if (!ped) return { ok: false, motivo: "pedido não encontrado" };
  const { results: itens } = await env.DB.prepare(
    "SELECT produto, ref, cor_grade, tamanho, qtd, parte, kit, origem, origem_cliente FROM pedido_itens WHERE pedido_id = ?"
  ).bind(pedidoId).all<ItemBase & { origem_cliente?: string | null }>();
  const primeiro = (ped.numero_erp || "").split(",")[0].trim();
  const origemDe = (it: ItemBase) => (it.origem || "").trim() || primeiro || (ped.codigo_pai || "");
  const origens = [...new Set(itens.map(origemDe).filter(Boolean))];
  if (origens.length <= 1) return { ok: false, motivo: "pedido tem uma única OP" };
  // Cliente de cada OP de origem (guardado no item quando os pedidos foram juntados);
  // se não tiver, usa o cliente do pedido consolidado.
  const clienteDe = (origem: string): string => {
    const it = itens.find((i) => origemDe(i) === origem && (i.origem_cliente || "").trim());
    return (it?.origem_cliente || "").trim() || ped.cliente_nome;
  };

  const cat = await catalogoDe(env);
  // Origens que JÁ têm card individual desta parte (ex.: retiradas de emergência antes):
  // não recriar (evita duplicar peças). O desmembramento só divide o que ainda está junto.
  const { results: jaInd } = await env.DB.prepare(
    "SELECT parte FROM producao WHERE pedido_id = ? AND parte LIKE ?"
  ).bind(pedidoId, `${parteFull}#%`).all<{ parte: string }>();
  const jaSeparadas = new Set(jaInd.map((r) => r.parte.slice(`${parteFull}#`.length)));
  const stmts: D1PreparedStatement[] = [env.DB.prepare("DELETE FROM producao WHERE pedido_id = ? AND parte = ?").bind(pedidoId, parteFull)];
  let criados = 0;
  for (const origem of origens) {
    if (jaSeparadas.has(origem)) continue; // já virou card individual
    const pecas = pecasDoPedido(parteFull, itens.filter((it) => origemDe(it) === origem), cat);
    if (pecas <= 0) continue; // essa OP não tem peça nesta parte
    stmts.push(
      env.DB.prepare(
        `INSERT INTO producao (pedido_id, parte, op, setor, status, pecas, resumo, cliente, operador, prioridade, iniciado_em, finalizado_em, bloqueado)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(pedido_id, parte) DO NOTHING`
      ).bind(pedidoId, `${parteFull}#${origem}`, origem, card.setor, card.status, pecas, `OP ${origem}`, clienteDe(origem), card.operador, card.prioridade, card.iniciado_em, card.finalizado_em, card.bloqueado ? 1 : 0)
    );
    criados++;
  }
  // Sem separação anterior, mantém a regra original: só desmembra se há peças em 2+ OPs.
  // Com separação anterior (retirada de emergência), pode separar o que restou (inclusive 1).
  if (criados <= 1 && jaSeparadas.size === 0) return { ok: false, motivo: "não há peças em mais de uma OP nesta parte" };
  await env.DB.batch(stmts);
  return { ok: true, criados };
}

// RETIRADA DE EMERGÊNCIA (Tecelagem): tira UM pedido INTEIRO de dentro da explosão,
// mantendo os outros agrupados. Cria um card individual (parte#origem) para CADA parte
// do pedido retirado, preservando o setor/status atuais (respeita a produção já feita),
// e recalcula (sem subtrair incremental) as quantidades do card consolidado que sobrou.
// Idempotente: repetir não duplica peças nem reduz de novo (recalcula do zero por origem).
async function retirarPedidoDaExplosao(env: Env, pedidoId: string, origemX: string): Promise<{ ok: boolean; criados?: number; motivo?: string }> {
  const ox = (origemX || "").trim();
  if (!ox) return { ok: false, motivo: "pedido inválido" };
  const ped = await env.DB.prepare("SELECT numero_erp, codigo_pai, cliente_nome FROM pedidos WHERE id = ?").bind(pedidoId).first<{ numero_erp: string | null; codigo_pai: string | null; cliente_nome: string }>();
  if (!ped) return { ok: false, motivo: "pedido não encontrado" };
  const { results: itens } = await env.DB.prepare(
    "SELECT produto, ref, cor_grade, tamanho, qtd, parte, kit, origem, origem_cliente FROM pedido_itens WHERE pedido_id = ?"
  ).bind(pedidoId).all<ItemBase & { origem_cliente?: string | null }>();
  const primeiro = (ped.numero_erp || "").split(",")[0].trim();
  const origemDe = (it: ItemBase) => (it.origem || "").trim() || primeiro || (ped.codigo_pai || "");
  const origens = [...new Set(itens.map(origemDe).filter(Boolean))];
  if (origens.length <= 1) return { ok: false, motivo: "este pedido não é uma explosão" };
  if (!origens.includes(ox)) return { ok: false, motivo: "este pedido não está na explosão" };
  const clienteDe = (o: string): string => {
    const it = itens.find((i) => origemDe(i) === o && (i.origem_cliente || "").trim());
    return (it?.origem_cliente || "").trim() || ped.cliente_nome;
  };
  const cat = await catalogoDe(env);
  // Cards CONSOLIDADOS (sem #) — são os que ainda têm a explosão junta.
  const { results: cards } = await env.DB.prepare(
    "SELECT * FROM producao WHERE pedido_id = ? AND parte NOT LIKE '%#%'"
  ).bind(pedidoId).all<CardRow>();
  if (!cards.length) return { ok: false, motivo: "não há cards consolidados para retirar" };
  for (const card of cards) if (await dividido(env, pedidoId, card.parte)) return { ok: false, motivo: MSG_DIVIDIDO };
  // Origens que já têm card individual por parte base (já retiradas/desmembradas antes).
  const { results: individuais } = await env.DB.prepare(
    "SELECT parte FROM producao WHERE pedido_id = ? AND parte LIKE '%#%'"
  ).bind(pedidoId).all<{ parte: string }>();
  const jaIndividual = (parteBase: string) => new Set(individuais.filter((r) => r.parte.startsWith(parteBase + "#")).map((r) => r.parte.slice((parteBase + "#").length)));

  const stmts: D1PreparedStatement[] = [];
  let criados = 0;
  for (const card of cards) {
    const parteBase = card.parte;
    const pecasX = pecasDoPedido(parteBase, itens.filter((i) => origemDe(i) === ox), cat);
    if (pecasX <= 0) continue; // o pedido X não tem peça nesta parte
    // Card individual do pedido X (preserva setor/status atuais — não marca como pronto).
    stmts.push(
      env.DB.prepare(
        `INSERT INTO producao (pedido_id, parte, op, setor, status, pecas, resumo, cliente, operador, prioridade, iniciado_em, finalizado_em, bloqueado)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(pedido_id, parte) DO NOTHING`
      ).bind(pedidoId, `${parteBase}#${ox}`, ox, card.setor, card.status, pecasX, `OP ${ox}`, clienteDe(ox), card.operador, card.prioridade, card.iniciado_em, card.finalizado_em, card.bloqueado ? 1 : 0)
    );
    // Recalcula o consolidado (resto): origens que ainda NÃO têm card individual, sem X.
    const separadas = jaIndividual(parteBase);
    separadas.add(ox);
    const restantes = origens.filter((o) => !separadas.has(o));
    const pecasResto = pecasDoPedido(parteBase, itens.filter((i) => restantes.includes(origemDe(i))), cat);
    if (pecasResto <= 0) stmts.push(env.DB.prepare("DELETE FROM producao WHERE pedido_id = ? AND parte = ?").bind(pedidoId, parteBase));
    else stmts.push(env.DB.prepare("UPDATE producao SET pecas = ? WHERE pedido_id = ? AND parte = ?").bind(pecasResto, pedidoId, parteBase));
    criados++;
  }
  if (!criados) return { ok: false, motivo: "o pedido não tem peças a retirar (talvez já retirado)" };
  await env.DB.batch(stmts);
  return { ok: true, criados };
}

// Pronta entrega de PEDIDO DE EXPLOSÃO (vários números) cai DESMEMBRADA na Separação: um card por
// pedido de origem, para separar cada um individualmente. Idempotente (não redivide o que tem "#").
async function desmembrarPEestoque(env: Env) {
  const { results } = await env.DB.prepare(
    `SELECT pr.pedido_id FROM producao pr
       WHERE pr.parte = 'pronta-entrega' AND pr.setor = 'estoque'
         AND pr.pedido_id IN (SELECT id FROM pedidos WHERE numero_erp LIKE '%,%')`
  ).all<{ pedido_id: string }>().catch(() => ({ results: [] as { pedido_id: string }[] }));
  for (const r of results) await desmembrarCard(env, r.pedido_id, "pronta-entrega").catch(() => {});
}

// Backfill: todo pedido vira card de Tecelagem (mesmo sem ter gerado PDF).
async function garantirCards(env: Env) {
  const { results: faltantes } = await env.DB.prepare(
    `SELECT p.id, p.reposicao, p.entrega_pe, COALESCE(p.bloqueado,0) AS bloqueado FROM pedidos p
      WHERE NOT EXISTS (SELECT 1 FROM producao pr WHERE pr.pedido_id = p.id)
        AND NOT EXISTS (SELECT 1 FROM producao_op_estoque o WHERE o.pedido_id = p.id AND o.concluida_em IS NOT NULL)
        AND COALESCE(p.status, '') NOT IN ('aguardando_aprovacao', 'aguardando_explosao', 'excluido')`
  ).all<{ id: string; reposicao: number; entrega_pe: string | null; bloqueado: number }>();
  if (!faltantes.length) return;
  const cat = await catalogoDe(env);
  for (const f of faltantes) {
    const { results: itens } = await env.DB.prepare(
      "SELECT produto, ref, cor_grade, tamanho, qtd, parte, kit, origem FROM pedido_itens WHERE pedido_id = ?"
    )
      .bind(f.id)
      .all<ItemBase>();
    const cl = classificar(itens, cat);
    const partes: [string, ReturnType<typeof classificar>["kits"]][] = [];
    if (cl.modo === "unica") partes.push(["parte-unica", cl.parteUnica!]);
    else {
      partes.push(["parte-1", cl.parte1!]);
      partes.push(["parte-2", cl.parte2!]);
    }
    if (cl.temKit) partes.push(["pronta-entrega", cl.kits]);
    const stmts = [];
    for (const [parte, blocos] of partes) {
      if (!blocos.length) continue;
      const pecas = blocos.reduce((s, b) => s + b.total, 0);
      // Onde o card NASCE:
      //  • Reposição (produzir p/ estocar): tudo começa na Tecelagem.
      //  • Pedido de cliente: a pronta-entrega já está no estoque → nasce no Estoque
      //    (Junto = "Pronta entrega com produção"/pronto; Separado = "Separação"/fazendo).
      let setor = "tecelagem";
      let status = "aguardando";
      if (parte === "pronta-entrega" && !f.reposicao) {
        setor = "estoque";
        // Pedido SÓ de pronta entrega (sem nada a produzir) vai sempre pra Separação, pra ser bipado.
        status = f.entrega_pe === "separado" || partes.length === 1 ? "fazendo" : "pronto";
      }
      stmts.push(
        env.DB.prepare(
          `INSERT INTO producao (pedido_id, parte, setor, status, pecas, resumo, bloqueado) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(pedido_id, parte) DO NOTHING`
        ).bind(f.id, parte, setor, status, pecas, `${blocos.length} modelo(s)`, retidoPeloPcp(f.bloqueado, parte, setor) ? 1 : 0) // só a separação no Estoque escapa do cadeado (src/trava-pcp.ts)
      );
    }
    if (stmts.length) await env.DB.batch(stmts);
  }
}

// Pedido sem nenhuma parte a produzir (só pronta entrega).
const SO_PRONTA = "NOT EXISTS (SELECT 1 FROM producao x WHERE x.pedido_id = producao.pedido_id AND x.parte NOT LIKE 'pronta-entrega%')";

// Auto-correção dos kits (pronta-entrega) de PEDIDO DE CLIENTE (não-reposição):
//  1) os que caíram na Tecelagem por engano voltam para o Estoque;
//  2) no Estoque, a COLUNA segue o entrega_pe do pedido (separado → "Separação"/fazendo,
//     junto → "Pronta entrega com produção"/pronto).
// Só mexe em cards intocados (sem operador/início/fim); nunca em reposição.
async function corrigirKitsEstoque(env: Env) {
  // 1) Tecelagem → Estoque
  await env.DB.prepare(
    `UPDATE producao
        SET setor = 'estoque',
            status = CASE WHEN (SELECT entrega_pe FROM pedidos WHERE id = producao.pedido_id) = 'separado' OR ${SO_PRONTA}
                          THEN 'fazendo' ELSE 'pronto' END
      WHERE parte = 'pronta-entrega'
        AND setor = 'tecelagem'
        AND status = 'aguardando'
        AND operador IS NULL AND iniciado_em IS NULL AND finalizado_em IS NULL
        AND pedido_id IN (SELECT id FROM pedidos WHERE COALESCE(reposicao, 0) = 0)`
  ).run();
  // 2) Estoque: a coluna acompanha o entrega_pe do pedido (cards ainda não trabalhados)
  await env.DB.prepare(
    `UPDATE producao
        SET status = CASE WHEN (SELECT entrega_pe FROM pedidos WHERE id = producao.pedido_id) = 'separado' OR ${SO_PRONTA}
                          THEN 'fazendo' ELSE 'pronto' END
      WHERE parte = 'pronta-entrega'
        AND setor = 'estoque'
        AND status IN ('pronto', 'fazendo')
        AND operador IS NULL AND iniciado_em IS NULL AND finalizado_em IS NULL
        AND pedido_id IN (SELECT id FROM pedidos WHERE COALESCE(reposicao, 0) = 0)`
  ).run();
}

// QUADRO de um SETOR (default tecelagem) — partes naquele setor, com dados do pedido.
producao.get("/", async (c) => {
  await garantirCards(c.env);
  await corrigirKitsEstoque(c.env);
  const setor = c.req.query("setor") || "tecelagem";
  // Separação: pronta entrega de explosão cai desmembrada (um card por pedido — junto ou separado).
  if (setor === "estoque") await desmembrarPEestoque(c.env).catch(() => {});
  const { results } = await c.env.DB.prepare(
    `SELECT pr.pedido_id, pr.parte, pr.op, pr.setor, pr.status, pr.pecas, pr.resumo, pr.maquina, pr.operador,
            pr.prioridade, pr.iniciado_em, pr.finalizado_em, pr.pausado_em, COALESCE(pr.pausa_seg, 0) AS pausa_seg,
            p.numero_erp, COALESCE(NULLIF(pr.cliente, ''), p.cliente_nome) AS cliente_nome,
            p.data_pedido, p.data_entrega, p.data_tecelagem, p.codigo_terceiro, p.codigo_pai, p.observacao, p.reposicao,
            COALESCE(pr.bloqueado, 0) AS bloqueado,
            (SELECT pz.motivo_nome FROM producao_pausas pz WHERE pz.pedido_id = pr.pedido_id AND pz.parte = pr.parte AND pz.setor = pr.setor AND pz.retomada_em IS NULL ORDER BY pz.iniciada_em DESC LIMIT 1) AS pausa_motivo,
            (SELECT GROUP_CONCAT(a.texto, char(10)) FROM pedido_avisos a WHERE a.pedido_id = pr.pedido_id AND a.setor = pr.setor) AS aviso
       FROM producao pr
       JOIN pedidos p ON p.id = pr.pedido_id
      WHERE pr.setor = ? AND COALESCE(p.status, '') <> 'excluido'
        -- Reposição com a entrada já confirmada terminou: não volta pra lista da Separação (o registro fica guardado).
        AND NOT (pr.setor = 'estoque' AND COALESCE(p.reposicao, 0) = 1 AND EXISTS (SELECT 1 FROM producao_op_estoque o
                   JOIN reposicao_lancamentos l ON l.id = o.lancamento_id WHERE o.pedido_id = pr.pedido_id AND l.status = 'entrada_confirmada'))
   ORDER BY pr.prioridade DESC, (p.data_entrega IS NULL), p.data_entrega, p.numero_erp`
  )
    .bind(setor)
    .all();
  // Envio parcial por cor: peças DESTE setor nos pedidos que usam o parcial + as cores que
  // chegaram antes (fatias) como linhas próprias. Sem parcial em uso, a lista não muda.
  const comFatias = await anexarFatias(c.env, setor, results as Record<string, unknown>[]);
  const enriquecido = await enriquecerEstoque(c.env, comFatias as CardStock[]);
  // Galga por produto: usada pelo Painel (Tecelagem/Passadoria) e telas que separam por parte.
  if (["tecelagem", "passadoria", "corte", "costura", "revisao"].includes(setor)) {
    await enriquecerGalga(c.env, enriquecido);
  }
  if (setor === "revisao") await enriquecerRevisaoPE(c.env, enriquecido);
  // Separação: "misto" só quando o pedido TEM mesmo uma parte de produção (Parte 1/2/única). Pedido só de estoque (kits + ED/KT) nunca "aguarda produção".
  if (setor === "estoque" && enriquecido.length) {
    const ids = [...new Set(enriquecido.map((x) => x.pedido_id))];
    const prod = await emLotes<{ pedido_id: string }>(c.env, ids as string[], (ph) => `SELECT DISTINCT pedido_id FROM producao WHERE parte NOT LIKE 'pronta-entrega%' AND pedido_id IN (${ph})`);
    const comProd = new Set(prod.map((r) => r.pedido_id));
    for (const x of enriquecido) (x as Record<string, unknown>).tem_producao = comProd.has(x.pedido_id) ? 1 : 0;
  }
  let linhas = enriquecido as unknown as Record<string, unknown>[];
  // Costura e Revisão: cada romaneio é uma linha, com retorno e revisão próprios.
  if (setor === "costura" || setor === "revisao") linhas = await linhasPorRomaneio(c.env, setor, linhas);
  const reordenar = linhas.some((x) => x.fatia || x.rom_id);
  marcarParteDasFatias(linhas);
  return c.json(reordenar ? ordenarQuadro(linhas) : linhas);
});

// Números de WhatsApp do aviso de urgência do Corte (setor do corte + gerente).
producao.get("/avisos-corte", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  return c.json({ corte: parseNums(await cfgValor(c.env, "aviso_corte_wpp")), gerente: parseNums(await cfgValor(c.env, "aviso_gerente_wpp")) });
});
producao.post("/avisos-corte", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ corte?: string[]; gerente?: string[] }>().catch(() => ({} as { corte?: string[]; gerente?: string[] }));
  const corte = parseNums((Array.isArray(b.corte) ? b.corte : []).join(","));
  const gerente = parseNums((Array.isArray(b.gerente) ? b.gerente : []).join(","));
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES ('aviso_corte_wpp', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')").bind(JSON.stringify(corte)),
    c.env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES ('aviso_gerente_wpp', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')").bind(JSON.stringify(gerente)),
  ]);
  return c.json({ ok: true, corte, gerente });
});
// Testar agora: roda o aviso e manda pros números (ou só mostra a prévia se não houver número).
producao.post("/avisos-corte/testar", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const r = await avisarCorteUrgencia(c.env);
  return c.json(r);
});

// Blocos (modelo + cor, com a quebra por peça/tamanho) de uma parte do pedido. Usado pelo detalhe e
// pelo envio parcial (que confere a linha escolhida).
export async function blocosDaParte(env: Env, pedido_id: string, parte: string, cardInfo: { numero_erp?: string | null; codigo_pai?: string | null }) {
  // Card desmembrado: a parte vem como "<base>#<origem>" (ex.: "parte-1#3966"). Precisamos
  // (a) usar a parte BASE p/ escolher os blocos e (b) filtrar SÓ os itens daquele pedido de
  // origem — senão o popup mostra os itens/quantidades da OP inteira (bug de "confundir kit").
  const hashIdx = parte.indexOf("#");
  const baseParte = hashIdx >= 0 ? parte.slice(0, hashIdx) : parte;
  const origem = hashIdx >= 0 ? parte.slice(hashIdx + 1).trim() : "";
  const { results: todos } = await env.DB.prepare(
    "SELECT produto, ref, cor_grade, tamanho, qtd, parte, kit, origem FROM pedido_itens WHERE pedido_id = ?"
  )
    .bind(pedido_id)
    .all<ItemBase & { origem?: string | null }>();
  // Mesma regra do desmembrarCard: item sem origem cai no PRIMEIRO número da OP.
  const primeiro = String(cardInfo.numero_erp || "").split(",")[0].trim();
  const origemDe = (it: ItemBase & { origem?: string | null }) =>
    (it.origem || "").trim() || primeiro || String(cardInfo.codigo_pai || "");
  const itens = origem ? todos.filter((it) => origemDe(it) === origem) : todos;
  const cat = await catalogoDe(env);
  const cl = classificar(itens, cat);
  const blocos = origem ? blocosDoPedidoNaParte(itens, baseParte, cat) :
    baseParte === "parte-1" ? cl.parte1
    : baseParte === "parte-2" ? cl.parte2
    : baseParte === "parte-unica" ? cl.parteUnica
    : baseParte.startsWith("pronta-entrega") ? cl.kits
    : cl.kits;
  // Tecelagem: junta capa + almofada (mesma peça na máquina) no documento de produção.
  return juntarCapaAlmofadaBlocos(blocos || []);
}

// DETALHE de uma parte (para o popup): dados + os blocos (modelo/cor/tamanhos) daquela parte.
producao.get("/:pedido_id/:parte", async (c) => {
  const pedido_id = c.req.param("pedido_id");
  // Remessa parcial ("<parte>@<setor>"): mesmo pedido, mas só as cores que estão naquele setor.
  const { parte, fatia } = separarFatia(decodeURIComponent(c.req.param("parte")));
  const card = await c.env.DB.prepare(
    `SELECT pr.pedido_id, pr.parte, COALESCE(pr.setor,'tecelagem') AS setor, pr.status, pr.pecas, pr.resumo, pr.maquina, pr.operador,
            pr.prioridade, pr.iniciado_em, pr.finalizado_em,
            p.numero_erp, COALESCE(NULLIF(pr.cliente, ''), p.cliente_nome) AS cliente_nome,
            p.vendedor, p.data_pedido, p.data_entrega, p.observacao,
            p.codigo_terceiro, p.codigo_pai
       FROM producao pr JOIN pedidos p ON p.id = pr.pedido_id
      WHERE pr.pedido_id = ? AND pr.parte = ?`
  )
    .bind(pedido_id, parte)
    .first();
  if (!card) return c.json({ error: "não encontrado" }, 404);
  const juntos = await blocosDaParte(c.env, pedido_id, parte, card as { numero_erp?: string | null; codigo_pai?: string | null });
  await marcarPecasDosKits(c.env, juntos); // kit aparece com o código real de cada peça
  // ENVIO PARCIAL POR COR: se o pedido já mandou cores pra frente, cada setor vê só as cores
  // que estão nele (a remessa na Passadoria mostra a cor enviada; a Tecelagem, o que falta).
  const ficha = await lerFicha(c.env, pedido_id, parte);
  const extra: Record<string, unknown> = {};
  const comChaves = juntos.map((bl) => ({ ...bl, sizes: bl.sizes.map((s) => ({ ...s, chave: chaveLinha(bl.cor, bl.modelo, s.tipo, s.tamanho, s.tassel) })) }));
  let blocosResp: unknown[] = comChaves;
  if (ficha.length) {
    const mestreSetor = String((card as { setor?: string }).setor || "tecelagem");
    const aqui = fatia || mestreSetor;
    const loc = await localDasCores(c.env, pedido_id, parte, mestreSetor);
    // LOTE EM ESPERA (Corte): as cores/linhas que chegaram depois e ainda NÃO foram cortadas — o resto do setor já foi cortado.
    const emEspera = new Set<string>();
    const temEsp = await c.env.DB.prepare("SELECT 1 AS x FROM producao_espera WHERE pedido_id=? AND parte=? AND setor=? AND pecas>0").bind(pedido_id, parte, mestreSetor).first();
    if (temEsp) {
      const { results: es } = await c.env.DB.prepare("SELECT rotulo, espera FROM producao_envios WHERE pedido_id=? AND parte=? AND para_setor=? AND rotulo IS NOT NULL").bind(pedido_id, parte, mestreSetor).all<{ rotulo: string; espera: number }>();
      for (const e of es || []) if (Number(e.espera) === 1) emEspera.add(e.rotulo);
      // Sem marca de espera, mas com cores já cortadas registradas: o que não está entre elas é o lote que falta cortar.
      const feitas = new Set((es || []).filter((e) => Number(e.espera) !== 1).map((e) => e.rotulo));
      if (!emEspera.size && feitas.size) for (const bl of comChaves) for (const z of bl.sizes) if (!feitas.has(z.chave) && !feitas.has(bl.cor)) { emEspera.add(z.chave); }
    }
    // VISÃO COMPLETA (docs/15): NÃO filtra mais os produtos pelo setor. Mostra o pedido INTEIRO
    // em todos os setores e anota em qual setor cada COR está agora (localDasCores). O front usa a
    // `localizacao` + o setor desta visão (`aqui`) pra colorir (atrás/aqui/à frente). O total não
    // duplica: cada cor aparece uma vez, com a sua localização.
    // Cada linha (peça + tamanho) tem a sua localização; a do bloco só vale quando todas estão juntas.
    blocosResp = comChaves.map((bl) => {
      const sizes = bl.sizes.map((s) => ({ ...s, localizacao: localDaLinha(loc, bl.cor, s.chave, mestreSetor), em_espera: emEspera.size > 0 && (emEspera.has(s.chave) || emEspera.has(bl.cor)) }));
      const juntas = new Set(sizes.map((s) => s.localizacao));
      return { ...bl, sizes, localizacao: juntas.size === 1 ? sizes[0].localizacao : mestreSetor };
    });
    const linha = ficha.find((x) => x.setor === aqui);
    extra.pecas_total = ficha.reduce((s, x) => s + (Number(x.pecas) || 0), 0);
    extra.parcial = 1;
    extra.aqui = aqui;
    extra.parcial_setores = ficha.filter((x) => x.setor !== aqui && Number(x.pecas) > 0).map((x) => ({ setor: x.setor, pecas: x.pecas }));
    // Resumo por localização (todos os setores com peças, na ordem da linha de produção).
    extra.localizacoes = ficha.filter((x) => Number(x.pecas) > 0)
      .map((x) => ({ setor: x.setor, pecas: Number(x.pecas) }))
      .sort((a, b) => CHAIN_PROD.indexOf(a.setor) - CHAIN_PROD.indexOf(b.setor));
    if (linha) {
      extra.pecas = linha.pecas;
      if (fatia) Object.assign(extra, { status: linha.status, iniciado_em: linha.iniciado_em, finalizado_em: linha.finalizado_em, operador: linha.operador, fatia, parte: parte + "@" + fatia });
    }
  }
  const nRom = romDaParte(decodeURIComponent(c.req.param("parte")));
  if (nRom) {
    const romId = idDoRomaneio(pedido_id, nRom);
    const d = await lotesDoPedido(c.env, pedido_id);
    const meus = d.lotes.filter((l) => l.rom_id === romId && l.parte === parte);
    const chaves = new Set(meus.map((l) => l.chave));
    blocosResp = (blocosResp as { sizes: { chave: string }[] }[]).map((bl) => ({ ...bl, sizes: bl.sizes.filter((s) => chaves.has(s.chave)) })).filter((bl) => bl.sizes.length);
    Object.assign(extra, { pecas: meus.reduce((t, l) => t + l.qtd, 0), parte: parte + "@rom" + nRom, rom_id: romId, rom_numero: d.roms.get(romId)?.numero, parcial: 0, parcial_setores: [], localizacoes: undefined });
  }
  return c.json({ ...card, ...extra, blocos: blocosResp });
});

// Peças já TECIDAS (marcadas item a item no modal "Visualizar pedido").
// GET: lista os itens marcados daquela parte + total de peças tecidas.
producao.get("/:pedido_id/:parte/tecidas", async (c) => {
  const pedido_id = c.req.param("pedido_id");
  const { parte } = separarFatia(decodeURIComponent(c.req.param("parte"))); // remessa parcial → pedido real
  const { results } = await c.env.DB.prepare(
    "SELECT chave, qtd FROM producao_tecidas WHERE pedido_id = ? AND parte = ?"
  ).bind(pedido_id, parte).all<{ chave: string; qtd: number }>().catch(() => ({ results: [] as { chave: string; qtd: number }[] }));
  const total = (results || []).reduce((s, r) => s + (Number(r.qtd) || 0), 0);
  return c.json({ itens: results || [], total });
});

// POST: marca/desmarca um item como tecido. body { chave, qtd, marcado }.
producao.post("/:pedido_id/:parte/tecidas", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["producao.iniciar", "producao.finalizar"]); if ("erro" in g) return g.erro;
  const pedido_id = c.req.param("pedido_id");
  const { parte } = separarFatia(decodeURIComponent(c.req.param("parte"))); // remessa parcial → pedido real
  const b = await c.req.json<{ chave?: string; qtd?: number; marcado?: boolean }>().catch(() => ({} as { chave?: string; qtd?: number; marcado?: boolean }));
  const chave = String(b.chave ?? "").trim();
  if (!chave) return c.json({ error: "chave_obrigatoria" }, 400);
  const m = await c.env.DB.prepare("SELECT COALESCE(setor,'tecelagem') AS setor, COALESCE(bloqueado,0) AS b FROM producao WHERE pedido_id=? AND parte=?").bind(pedido_id, parte).first<{ setor: string; b: number }>();
  if (m && b.marcado !== false && retidoPeloPcp(m.b, parte, m.setor)) return c.json({ error: "pedido_bloqueado", msg: "Este pedido está retido no PCP (cadeado). O PCP precisa liberar antes." }, 423);
  if (b.marcado === false) {
    await c.env.DB.prepare("DELETE FROM producao_tecidas WHERE pedido_id = ? AND parte = ? AND chave = ?").bind(pedido_id, parte, chave).run();
  } else {
    const qtd = Math.max(0, Math.trunc(Number(b.qtd) || 0));
    await c.env.DB.prepare(
      `INSERT INTO producao_tecidas (pedido_id, parte, chave, qtd, operador, em) VALUES (?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(pedido_id, parte, chave) DO UPDATE SET qtd=excluded.qtd, operador=excluded.operador, em=datetime('now')`
    ).bind(pedido_id, parte, chave, qtd, (g.u.nome || "").trim() || null).run();
  }
  const tot = await c.env.DB.prepare("SELECT COALESCE(SUM(qtd),0) AS t FROM producao_tecidas WHERE pedido_id = ? AND parte = ?").bind(pedido_id, parte).first<{ t: number }>();
  return c.json({ ok: true, total: Number(tot?.t) || 0 });
});

const STATUS = ["aguardando", "fazendo", "pronto", "defeito"];
// "Conclusão instantânea" (burla humana): finalizar SEM ter iniciado, ou em menos que este tempo.
// Só REGISTRA (não bloqueia) — vira alerta no relatório "quem está burlando". Ajustável.
const LIMIAR_CONCLUSAO_SUSPEITA_SEG = 60;

// RETIRADA DE EMERGÊNCIA (Tecelagem): tira um PEDIDO INTEIRO de dentro da explosão pra
// seguir individual até o Corte, mantendo os outros agrupados. Rota com segmento fixo
// registrada ANTES de /:pedido_id/:parte pra não cair no parâmetro. Sempre o pedido todo.
producao.post("/retirar-explosao/:pedido_id/:origem", async (c) => {
  const g = await exigirFuncao(c, "producao.desmembrar"); if ("erro" in g) return g.erro;
  const pedido_id = c.req.param("pedido_id");
  const origem = decodeURIComponent(c.req.param("origem"));
  const r = await retirarPedidoDaExplosao(c.env, pedido_id, origem);
  if (!r.ok) return c.json({ error: "nao_retirou", msg: r.motivo || "não foi possível retirar o pedido" }, 400);
  return c.json(r);
});

// Fecha a pausa EM CURSO (retomada_em = NULL) de uma parte, carimbando quem/quando/duração.
// Usada ao RETOMAR, ao FINALIZAR e ao reiniciar/trocar de setor (onde a pausa é abandonada).
// `setor` (opcional): fecha só a pausa daquele setor — com o envio parcial, o mesmo pedido pode
// ter uma pausa na Tecelagem e outra na remessa que chegou antes na Passadoria.
async function fecharPausaAberta(env: Env, pedido_id: string, parte: string, comoFechou: string, porId: string | null, porNome: string | null, setor?: string | null) {
  await env.DB.prepare(
    `UPDATE producao_pausas
        SET retomada_em = datetime('now'), retomada_por_id = ?, retomada_por = ?, retomada_motivo = ?,
            duracao_seg = CAST((julianday('now') - julianday(iniciada_em)) * 86400 AS INTEGER)
      WHERE pedido_id = ? AND parte = ? AND retomada_em IS NULL` + (setor ? " AND setor = ?" : "")
  ).bind(...(setor ? [porId, porNome, comoFechou, pedido_id, parte, setor] : [porId, porNome, comoFechou, pedido_id, parte])).run();
}

// PAUSAR a produção: para o cronômetro SEM mudar o status (o card continua 'fazendo', então a
// tela atual não muda). Exige um MOTIVO (validado no backend) e grava o histórico da pausa.
// Impede pausa duplicada (só pausa quem está tecendo e não está pausado).
producao.post("/:pedido_id/:parte/pausar", async (c) => {
  const g = await exigirFuncao(c, "producao.iniciar"); if ("erro" in g) return g.erro;
  const u = g.u;
  const pedido_id = c.req.param("pedido_id");
  // Remessa parcial ("<parte>@<setor>"): pausa SÓ a linha daquele setor na ficha.
  const { parte, fatia, espera } = separarFatia(decodeURIComponent(c.req.param("parte")));
  if (espera) return c.json({ error: "espera_sem_pausa", msg: "Esta parte está esperando para ser trabalhada. Pause depois de começar." }, 409);
  if (fatia && !SETORES_FATIA_ATIVA.includes(fatia)) return c.json({ error: "parcial_aguarda_restante", msg: MSG_AGUARDA_RESTANTE }, 409);
  const b = await c.req.json<{ motivo_id?: string; observacao?: string }>().catch(() => ({} as { motivo_id?: string; observacao?: string }));
  const motivoId = String(b.motivo_id || "").trim();
  if (!motivoId) return c.json({ error: "motivo_obrigatorio", msg: "Escolha o motivo da pausa." }, 400);
  // Setor da parte (para validar o motivo e carimbar no histórico).
  const linha = await c.env.DB.prepare(
    "SELECT COALESCE(setor,'tecelagem') AS setor FROM producao WHERE pedido_id = ? AND parte = ?"
  ).bind(pedido_id, parte).first<{ setor: string }>();
  const setor = fatia || linha?.setor || "tecelagem";
  // Motivo precisa existir, estar ativo e valer para o setor.
  const motivo = await c.env.DB.prepare("SELECT id, nome, ativo, setores FROM pausa_motivos WHERE id = ?")
    .bind(motivoId).first<{ id: string; nome: string; ativo: number; setores: string }>();
  if (!motivo || !motivo.ativo || !motivoValeNoSetor(motivo.setores, setor))
    return c.json({ error: "motivo_invalido", msg: "Esse motivo não está disponível para este setor." }, 400);
  // Trava: não pausar duas vezes. Só marca pausado_em se estiver tecendo e sem pausa aberta.
  const r = fatia
    ? await c.env.DB.prepare(
        "UPDATE producao_pecas SET pausado_em = datetime('now'), pausa_motivo = ? WHERE pedido_id = ? AND parte = ? AND setor = ? AND status = 'fazendo' AND pausado_em IS NULL"
      ).bind(motivo.nome, pedido_id, parte, fatia).run()
    : await c.env.DB.prepare(
        "UPDATE producao SET pausado_em = datetime('now') WHERE pedido_id = ? AND parte = ? AND status = 'fazendo' AND pausado_em IS NULL"
      ).bind(pedido_id, parte).run();
  if (!r.meta.changes) return c.json({ error: "nao_pausou", msg: "Só dá pra pausar um pedido que está sendo tecido (e que não esteja já pausado)." }, 409);
  if (!fatia) await espelharMestreNaFicha(c.env, pedido_id, parte);
  // Histórico: abre a pausa (retomada_em = NULL). motivo_nome é um retrato — não muda se editarem o cadastro.
  const obs = String(b.observacao || "").trim().slice(0, 500) || null;
  await c.env.DB.prepare(
    `INSERT INTO producao_pausas (id, pedido_id, parte, setor, motivo_id, motivo_nome, observacao, iniciada_em, iniciada_por_id, iniciada_por)
     VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'), ?, ?)`
  ).bind("pz_" + crypto.randomUUID().slice(0, 12), pedido_id, parte, setor, motivo.id, motivo.nome, obs, u.id, u.nome).run();
  return c.json({ ok: true });
});

// RETOMAR: soma o tempo da pausa no acumulado e volta a contar. Status continua 'fazendo'.
// Fecha a pausa aberta no histórico (quem retomou, quando, duração).
producao.post("/:pedido_id/:parte/retomar", async (c) => {
  const g = await exigirFuncao(c, "producao.iniciar"); if ("erro" in g) return g.erro;
  const u = g.u;
  const pedido_id = c.req.param("pedido_id");
  const { parte, fatia, espera } = separarFatia(decodeURIComponent(c.req.param("parte")));
  if (espera) return c.json({ error: "espera_sem_pausa", msg: "Esta parte não está pausada." }, 409);
  const somaPausa = "pausa_seg = COALESCE(pausa_seg,0) + CAST((julianday('now') - julianday(pausado_em)) * 86400 AS INTEGER), pausado_em = NULL";
  const r = fatia
    ? await c.env.DB.prepare(`UPDATE producao_pecas SET ${somaPausa}, pausa_motivo = NULL WHERE pedido_id = ? AND parte = ? AND setor = ? AND pausado_em IS NOT NULL`).bind(pedido_id, parte, fatia).run()
    : await c.env.DB.prepare(`UPDATE producao SET ${somaPausa} WHERE pedido_id = ? AND parte = ? AND pausado_em IS NOT NULL`).bind(pedido_id, parte).run();
  if (!r.meta.changes) return c.json({ error: "nao_retomou", msg: "Este pedido não está pausado." }, 409);
  if (fatia) {
    await fecharPausaAberta(c.env, pedido_id, parte, "retomar", u.id, u.nome, fatia);
  } else {
    const m = await c.env.DB.prepare("SELECT COALESCE(setor,'tecelagem') AS setor FROM producao WHERE pedido_id=? AND parte=?").bind(pedido_id, parte).first<{ setor: string }>();
    await fecharPausaAberta(c.env, pedido_id, parte, "retomar", u.id, u.nome, m?.setor || null);
    await espelharMestreNaFicha(c.env, pedido_id, parte);
  }
  return c.json({ ok: true });
});

// ── ENVIO PARCIAL POR COR ──────────────────────────────────────────────────────
// Ver docs/14-ENVIO-PARCIAL-POR-PECAS.md. Regra do André: o parcial é por COR E TAMANHO (a linha
// inteira: ex. só a almofada de uma cor, ou só a peseira; ver src/parcial-linha.ts), e em
// cada setor o pedido aparece numa LINHA SÓ que vai somando (decisão de 28/11/2026).
//
// Como funciona (aditivo — pedido que nunca usou o parcial NÃO tem ficha e segue igual a hoje):
//  • `producao` (card "mestre") continua com 1 linha por pedido/parte, no setor MAIS ATRÁS que
//    ainda tem peças, com `pecas` = TOTAL do pedido/parte.
//  • `producao_pecas` (a "ficha") diz quantas peças estão em CADA setor agora, com o status e o
//    cronômetro daquele setor. A linha do setor do mestre espelha o mestre.
//  • Uma cor enviada antes vira uma "FATIA" no setor da frente: aparece no quadro daquele setor
//    como uma linha do pedido, com parte = "<parte>@<setor>" (ex.: "parte-unica@passadoria").
//    As ações dessa linha (Passar, Enviar, Pausar...) mexem SÓ na fatia — nunca no mestre.
//  • Quando o restante chega ao setor onde já há fatia, SOMA na mesma linha (uma linha só).
//  • `producao_envios` registra cada envio (quem, quando, quantas, de→para e a COR = rotulo).
const CHAIN_PROD = ["tecelagem", "passadoria", "corte", "costura", "revisao", "expedicao"];
// A remessa parcial (fatia) é TRABALHADA sozinha (iniciar/finalizar/pausar) em cada setor de
// produção até a Revisão. Passo 4 (29/nov/2026): além da Passadoria, agora também no Corte,
// na Costura e na Revisão.
const SETORES_FATIA_ATIVA = ["passadoria", "corte", "costura", "revisao"];
// De onde a remessa parcial SEGUE sozinha para o próximo setor. A REVISÃO fica de fora de
// propósito: ela é o ponto de JUNÇÃO — a parte adiantada é revisada e ESPERA o restante do
// pedido chegar à Revisão, pra irem JUNTAS à Expedição (o pedido nunca sai pela metade).
const SETORES_FATIA_AVANCA = ["passadoria", "corte", "costura"];
function proxSetorProd(s: string): string | null {
  const i = CHAIN_PROD.indexOf(s);
  return i >= 0 && i < CHAIN_PROD.length - 1 ? CHAIN_PROD[i + 1] : null;
}
// "parte-unica@passadoria" → { parte: "parte-unica", fatia: "passadoria" }. Sem "@" → fatia null.
// "parte-unica@corte~e" = LOTE EM ESPERA do Corte (parte nova que chegou com a anterior já cortada).
function separarFatia(p: string): { parte: string; fatia: string | null; espera: boolean } {
  p = p.replace(/@rom\d+$/, ""); // linha de romaneio → a parte real
  const i = p.lastIndexOf("@");
  if (i < 0) return { parte: p, fatia: null, espera: false };
  let s = p.slice(i + 1);
  const espera = s.endsWith("~e");
  if (espera) s = s.slice(0, -2);
  return CHAIN_PROD.includes(s) ? { parte: p.slice(0, i), fatia: s, espera } : { parte: p, fatia: null, espera: false };
}
// Lote em espera (tabela producao_espera): peças que chegaram a um setor cuja remessa já estava
// em andamento/pronta. Não entram na ficha (producao_pecas) até serem trabalhadas.
type EsperaRow = { setor: string; pecas: number; status: string; iniciado_em: string | null; operador: string | null };
async function lerEspera(env: Env, pedido_id: string, parte: string): Promise<EsperaRow[]> {
  const r = await env.DB.prepare("SELECT setor, pecas, status, iniciado_em, operador FROM producao_espera WHERE pedido_id=? AND parte=? AND pecas>0").bind(pedido_id, parte).all<EsperaRow>();
  return r.results || [];
}
async function pecasEmEspera(env: Env, pedido_id: string, parte: string): Promise<number> {
  return (await lerEspera(env, pedido_id, parte)).reduce((s, x) => s + (Number(x.pecas) || 0), 0);
}
// O lote em espera foi cortado: SOMA na remessa do setor (cria a linha, já "pronto", se ela não existe mais).
async function fundirEspera(env: Env, pedido_id: string, parte: string, setor: string): Promise<void> {
  const e = await env.DB.prepare("SELECT pecas, iniciado_em, operador FROM producao_espera WHERE pedido_id=? AND parte=? AND setor=?").bind(pedido_id, parte, setor).first<{ pecas: number; iniciado_em: string | null; operador: string | null }>();
  if (!e) return;
  const ja = await env.DB.prepare("SELECT 1 AS x FROM producao_pecas WHERE pedido_id=? AND parte=? AND setor=?").bind(pedido_id, parte, setor).first();
  if (ja) await env.DB.prepare("UPDATE producao_pecas SET pecas=pecas+?, atualizado_em=datetime('now') WHERE pedido_id=? AND parte=? AND setor=?").bind(Number(e.pecas), pedido_id, parte, setor).run();
  else await env.DB.prepare("INSERT INTO producao_pecas (pedido_id,parte,setor,pecas,status,iniciado_em,finalizado_em,operador) VALUES (?,?,?,?, 'pronto', ?, datetime('now'), ?)").bind(pedido_id, parte, setor, Number(e.pecas), e.iniciado_em, e.operador).run();
  await env.DB.prepare("DELETE FROM producao_espera WHERE pedido_id=? AND parte=? AND setor=?").bind(pedido_id, parte, setor).run();
  await env.DB.prepare("UPDATE producao_envios SET espera=0 WHERE pedido_id=? AND parte=? AND para_setor=? AND espera=1").bind(pedido_id, parte, setor).run();
}
type FichaRow = { setor: string; pecas: number; status: string };
type FichaFull = FichaRow & { iniciado_em: string | null; finalizado_em: string | null; pausado_em: string | null; pausa_seg: number; operador: string | null };
// A ficha só VALE se o pedido teve envio parcial de verdade. (A versão anterior criava a ficha só
// de abrir a janela do pedido — essas linhas "órfãs" são cópias do card e são IGNORADAS aqui.)
export async function temEnvios(env: Env, pedido_id: string, parte: string): Promise<boolean> {
  return !!(await env.DB.prepare("SELECT 1 FROM producao_envios WHERE pedido_id=? AND parte=? LIMIT 1").bind(pedido_id, parte).first());
}
async function lerFicha(env: Env, pedido_id: string, parte: string): Promise<FichaFull[]> {
  if (!(await temEnvios(env, pedido_id, parte))) return [];
  const r = await env.DB.prepare(
    "SELECT setor, pecas, status, iniciado_em, finalizado_em, pausado_em, COALESCE(pausa_seg,0) AS pausa_seg, operador FROM producao_pecas WHERE pedido_id=? AND parte=?"
  ).bind(pedido_id, parte).all<FichaFull>();
  return r.results || [];
}
// Semeia a ficha a partir do card mestre, uma vez (todas as peças no setor atual).
async function garantirFichaPecas(env: Env, pedido_id: string, parte: string): Promise<void> {
  // Ficha órfã (sem nenhum envio): descarta e semeia de novo a partir do card atual.
  if (!(await temEnvios(env, pedido_id, parte))) await env.DB.prepare("DELETE FROM producao_pecas WHERE pedido_id=? AND parte=?").bind(pedido_id, parte).run();
  const tem = await env.DB.prepare("SELECT 1 FROM producao_pecas WHERE pedido_id=? AND parte=? LIMIT 1").bind(pedido_id, parte).first();
  if (tem) return;
  const m = await env.DB.prepare(
    "SELECT COALESCE(setor,'tecelagem') AS setor, COALESCE(pecas,0) AS pecas, COALESCE(status,'aguardando') AS status, iniciado_em, finalizado_em, pausado_em, COALESCE(pausa_seg,0) AS pausa_seg, operador FROM producao WHERE pedido_id=? AND parte=?"
  ).bind(pedido_id, parte).first<FichaFull>();
  if (!m) return;
  await env.DB.prepare(
    `INSERT OR IGNORE INTO producao_pecas (pedido_id,parte,setor,pecas,status,iniciado_em,finalizado_em,pausado_em,pausa_seg,operador)
     VALUES (?,?,?,?,?,?,?,?,?,?)`
  ).bind(pedido_id, parte, m.setor, m.pecas, m.status, m.iniciado_em, m.finalizado_em, m.pausado_em, m.pausa_seg, m.operador).run();
}
// Copia status/cronômetro do MESTRE para a linha da ficha do setor dele (sem mexer em peças).
// Chamada depois de qualquer mudança no mestre. Sem ficha → não faz nada.
async function espelharMestreNaFicha(env: Env, pedido_id: string, parte: string): Promise<void> {
  const m = await env.DB.prepare(
    "SELECT COALESCE(setor,'tecelagem') AS setor, COALESCE(status,'aguardando') AS status, iniciado_em, finalizado_em, pausado_em, COALESCE(pausa_seg,0) AS pausa_seg, operador FROM producao WHERE pedido_id=? AND parte=?"
  ).bind(pedido_id, parte).first<Omit<FichaFull, "pecas">>();
  if (!m) return;
  await env.DB.prepare(
    "UPDATE producao_pecas SET status=?, iniciado_em=?, finalizado_em=?, pausado_em=?, pausa_seg=?, operador=?, atualizado_em=datetime('now') WHERE pedido_id=? AND parte=? AND setor=?"
  ).bind(m.status, m.iniciado_em, m.finalizado_em, m.pausado_em, m.pausa_seg, m.operador, pedido_id, parte, m.setor).run();
}
// Copia status/cronômetro de uma linha da ficha PARA o mestre (quando o mestre passa a morar
// num setor onde a ficha já tinha trabalho em andamento — ex.: a cor que chegou antes já está
// sendo passada e o restante chega: a linha única continua "Passando").
async function copiarFichaParaMestre(env: Env, pedido_id: string, parte: string, f: FichaFull): Promise<void> {
  await env.DB.prepare(
    "UPDATE producao SET status=?, iniciado_em=?, finalizado_em=?, pausado_em=?, pausa_seg=?, operador=? WHERE pedido_id=? AND parte=?"
  ).bind(f.status, f.iniciado_em, f.finalizado_em, f.pausado_em, f.pausa_seg, f.operador, pedido_id, parte).run();
}
// Mantém o mestre coerente com a ficha: mora no setor mais atrás que ainda tem peças, com o
// TOTAL de peças. Se mudou de setor, assume status/cronômetro da linha desse setor.
export async function ressincronizarMestre(env: Env, pedido_id: string, parte: string): Promise<void> {
  const ficha = (await lerFicha(env, pedido_id, parte)).filter((x) => Number(x.pecas) > 0)
    .sort((a, b) => CHAIN_PROD.indexOf(a.setor) - CHAIN_PROD.indexOf(b.setor));
  if (!ficha.length) return;
  const total = ficha.reduce((s, x) => s + (Number(x.pecas) || 0), 0) + (await pecasEmEspera(env, pedido_id, parte));
  const atual = await env.DB.prepare("SELECT COALESCE(setor,'tecelagem') AS setor FROM producao WHERE pedido_id=? AND parte=?").bind(pedido_id, parte).first<{ setor: string }>();
  await env.DB.prepare("UPDATE producao SET setor=?, pecas=? WHERE pedido_id=? AND parte=?").bind(ficha[0].setor, total, pedido_id, parte).run();
  if (atual && atual.setor !== ficha[0].setor) await copiarFichaParaMestre(env, pedido_id, parte, ficha[0]);
}
// O MESTRE mudou de setor pelo envio normal (Enviar/Voltar/Devolver). Leva as peças dele na
// ficha; se no destino já havia uma fatia, SOMA (linha única) e o mestre assume o andamento dela.
export async function sincronizarFichaAposMover(env: Env, pedido_id: string, parte: string, de: string, para: string): Promise<void> {
  const ficha = await lerFicha(env, pedido_id, parte);
  if (!ficha.length) return; // pedido nunca usou o parcial → nada a fazer
  const rDe = ficha.find((x) => x.setor === de);
  const rPara = ficha.find((x) => x.setor === para);
  if (rDe && rPara && para === "corte" && rPara.status !== "aguardando") {
    // Corte já está cortando/cortado (aguardando romaneio): a parte que chegou fica SEPARADA (em espera).
    await env.DB.prepare(
      "INSERT INTO producao_espera (pedido_id,parte,setor,pecas,status) VALUES (?,?,?,?, 'aguardando') ON CONFLICT(pedido_id,parte,setor) DO UPDATE SET pecas=pecas+excluded.pecas, atualizado_em=datetime('now')"
    ).bind(pedido_id, parte, para, Number(rDe.pecas) || 0).run();
    await env.DB.prepare("DELETE FROM producao_pecas WHERE pedido_id=? AND parte=? AND setor=?").bind(pedido_id, parte, de).run();
  } else if (rDe && rPara) {
    await env.DB.prepare("UPDATE producao_pecas SET pecas=pecas+?, atualizado_em=datetime('now') WHERE pedido_id=? AND parte=? AND setor=?").bind(Number(rDe.pecas) || 0, pedido_id, parte, para).run();
    await env.DB.prepare("DELETE FROM producao_pecas WHERE pedido_id=? AND parte=? AND setor=?").bind(pedido_id, parte, de).run();
  } else if (rDe) {
    await env.DB.prepare("UPDATE producao_pecas SET setor=?, atualizado_em=datetime('now') WHERE pedido_id=? AND parte=? AND setor=?").bind(para, pedido_id, parte, de).run();
  }
  if (rPara && rPara.status !== "aguardando") await copiarFichaParaMestre(env, pedido_id, parte, rPara);
  else await espelharMestreNaFicha(env, pedido_id, parte);
  const tot = await env.DB.prepare("SELECT COALESCE(SUM(pecas),0) AS t FROM producao_pecas WHERE pedido_id=? AND parte=?").bind(pedido_id, parte).first<{ t: number }>();
  const totGeral = Number(tot?.t) + (await pecasEmEspera(env, pedido_id, parte));
  if (totGeral > 0) await env.DB.prepare("UPDATE producao SET pecas=? WHERE pedido_id=? AND parte=?").bind(totGeral, pedido_id, parte).run();
}
// Onde está cada COR agora. A cor fica no setor do último envio dela; se o mestre já passou
// desse setor (o restante chegou e foi junto), ela está com o mestre. Cor sem envio = com o mestre.
export async function localDasCores(env: Env, pedido_id: string, parte: string, mestreSetor: string): Promise<Map<string, string>> {
  const r = await env.DB.prepare(
    "SELECT rotulo, para_setor FROM producao_envios WHERE pedido_id=? AND parte=? AND rotulo IS NOT NULL ORDER BY em, id"
  ).bind(pedido_id, parte).all<{ rotulo: string; para_setor: string }>();
  const loc = new Map<string, string>();
  for (const e of r.results || []) loc.set(e.rotulo, e.para_setor);
  const iM = CHAIN_PROD.indexOf(mestreSetor);
  for (const [cor, s] of loc) if (CHAIN_PROD.indexOf(s) <= iM) loc.set(cor, mestreSetor);
  return loc;
}
// O que do pedido NÃO está agora num setor (por linha cor+modelo+peça+tamanho). Base do ROMANEIO PARCIAL (gerado no Corte).
// Linha SEM registro de envio acompanha o card (é assim que as telas mostram), então ela CONTA no setor do card — antes só
// contavam as cores com envio registrado e o romaneio saía com peças a menos. Linha que ainda espera ser cortada fica de fora.
// Pedido que nunca usou o parcial, ou sem nada no setor → null (o romaneio segue inteiro, como sempre).
export async function linhasForaDoSetor(env: Env, pedido_id: string, setor: string): Promise<{ fora: Map<string, number>; dentro: { cor: string; chave: string }[] } | null> {
  const { results: partes } = await env.DB.prepare("SELECT parte, COALESCE(setor,'tecelagem') AS setor FROM producao WHERE pedido_id = ?").bind(pedido_id).all<{ parte: string; setor: string }>();
  let usouParcial = false;
  for (const { parte } of partes || []) if (await temEnvios(env, pedido_id, parte)) { usouParcial = true; break; }
  if (!usouParcial) return null;
  const info = await env.DB.prepare("SELECT numero_erp, codigo_pai FROM pedidos WHERE id=?").bind(pedido_id).first<{ numero_erp: string | null; codigo_pai: string | null }>();
  const fora = new Map<string, number>();
  const dentro: { cor: string; chave: string }[] = [];
  for (const { parte, setor: mestre } of partes || []) {
    const loc = (await temEnvios(env, pedido_id, parte)) ? await localDasCores(env, pedido_id, parte, mestre) : new Map<string, string>();
    let esperando = new Set<string>();
    if (await env.DB.prepare("SELECT 1 AS x FROM producao_espera WHERE pedido_id=? AND parte=? AND setor=? AND pecas>0").bind(pedido_id, parte, setor).first()) {
      const { results: e } = await env.DB.prepare("SELECT rotulo FROM producao_envios WHERE pedido_id=? AND parte=? AND para_setor=? AND espera=1 AND rotulo IS NOT NULL").bind(pedido_id, parte, setor).all<{ rotulo: string }>();
      esperando = new Set((e || []).map((x) => x.rotulo));
    }
    for (const bl of await blocosDaParte(env, pedido_id, parte, info || {})) {
      for (const t of bl.sizes) {
        const chave = chaveLinha(bl.cor, bl.modelo, t.tipo, t.tamanho, t.tassel);
        if (localDaLinha(loc, bl.cor, chave, mestre) === setor && !esperando.has(chave) && !esperando.has(bl.cor)) dentro.push({ cor: bl.cor, chave });
        else fora.set(chave, (fora.get(chave) || 0) + (Number(t.qtd) || 0));
      }
    }
  }
  return dentro.length ? { fora, dentro } : null;
}
// Anexa ao quadro de um setor: (a) nos cards mestre que usam o parcial, as peças DESTE setor
// (e o total); (b) as FATIAS (cores que chegaram antes) como linhas próprias do pedido.
async function anexarFatias(env: Env, setor: string, cards: Record<string, unknown>[]): Promise<Record<string, unknown>[]> {
  if (!CHAIN_PROD.includes(setor)) return cards;
  const COM_ENVIO = "EXISTS (SELECT 1 FROM producao_envios e WHERE e.pedido_id = pp.pedido_id AND e.parte = pp.parte)";
  const todas = await env.DB.prepare(
    `SELECT pp.pedido_id, pp.parte, pp.setor, pp.pecas FROM producao_pecas pp WHERE pp.pecas > 0 AND ${COM_ENVIO}`
  ).all<{ pedido_id: string; parte: string; setor: string; pecas: number }>();
  const porCard = new Map<string, { setor: string; pecas: number }[]>();
  for (const x of todas.results || []) {
    const k = x.pedido_id + "|" + x.parte;
    const l = porCard.get(k) || []; l.push({ setor: x.setor, pecas: Number(x.pecas) || 0 }); porCard.set(k, l);
  }
  const { results: espAll } = await env.DB.prepare("SELECT pedido_id, parte, pecas FROM producao_espera WHERE pecas > 0").all<{ pedido_id: string; parte: string; pecas: number }>();
  const espTot = new Map<string, number>();
  for (const e of espAll || []) espTot.set(e.pedido_id + "|" + e.parte, (espTot.get(e.pedido_id + "|" + e.parte) || 0) + (Number(e.pecas) || 0));
  if (!porCard.size && !espTot.size) return cards;
  const total = (k: string) => (porCard.get(k) || []).reduce((s, x) => s + x.pecas, 0) + (espTot.get(k) || 0);
  for (const c of cards) {
    const k = c.pedido_id + "|" + c.parte;
    const l = porCard.get(k);
    if (!l) continue;
    const aqui = l.find((x) => x.setor === setor);
    if (aqui) c.pecas = aqui.pecas;
    c.pecas_total = total(k);
    c.parcial = 1;
    c.parcial_setores = l.filter((x) => x.setor !== setor);
  }
  const { results: fatias } = await env.DB.prepare(
    `SELECT pr.pedido_id, pr.parte, pr.op, pp.setor, pp.status, pp.pecas, pr.resumo, pr.maquina, pp.operador,
            pr.prioridade, pp.iniciado_em, pp.finalizado_em, pp.pausado_em, COALESCE(pp.pausa_seg, 0) AS pausa_seg,
            p.numero_erp, COALESCE(NULLIF(pr.cliente, ''), p.cliente_nome) AS cliente_nome,
            p.data_pedido, p.data_entrega, p.data_tecelagem, p.codigo_terceiro, p.codigo_pai, p.observacao, p.reposicao,
            COALESCE(pr.bloqueado, 0) AS bloqueado, pr.setor AS mestre_setor,
            (SELECT pz.motivo_nome FROM producao_pausas pz WHERE pz.pedido_id = pr.pedido_id AND pz.parte = pr.parte AND pz.setor = pp.setor AND pz.retomada_em IS NULL ORDER BY pz.iniciada_em DESC LIMIT 1) AS pausa_motivo,
            (SELECT GROUP_CONCAT(a.texto, char(10)) FROM pedido_avisos a WHERE a.pedido_id = pr.pedido_id AND a.setor = pp.setor) AS aviso
       FROM producao_pecas pp
       JOIN producao pr ON pr.pedido_id = pp.pedido_id AND pr.parte = pp.parte
       JOIN pedidos p ON p.id = pr.pedido_id
      WHERE pp.setor = ? AND COALESCE(pr.setor,'tecelagem') <> ? AND pp.pecas > 0 AND ${COM_ENVIO}`
  ).bind(setor, setor).all<Record<string, unknown>>();
  const novas = (fatias || []).map((f) => {
    const k = f.pedido_id + "|" + f.parte;
    return {
      ...f,
      pecas_total: total(k),
      parcial: 1,
      parcial_setores: (porCard.get(k) || []).filter((x) => x.setor !== setor),
      fatia: setor,
      // a fatia só anda sozinha nos setores da etapa atual; nos demais espera o restante
      // anda sozinha (0) nos setores que avançam; na Revisão (1) espera o restante pra ir junto
      fatia_aguarda_restante: SETORES_FATIA_AVANCA.includes(setor) ? 0 : 1,
    };
  });
  // Lotes EM ESPERA deste setor: linha separada, com situação própria (ex.: "A cortar").
  const { results: esperas } = await env.DB.prepare(
    `SELECT pr.pedido_id, pr.parte, pr.op, pe.setor, pe.status, pe.pecas, pr.resumo, pr.maquina, pe.operador,
            pr.prioridade, pe.iniciado_em, NULL AS finalizado_em, NULL AS pausado_em, 0 AS pausa_seg,
            p.numero_erp, COALESCE(NULLIF(pr.cliente, ''), p.cliente_nome) AS cliente_nome,
            p.data_pedido, p.data_entrega, p.data_tecelagem, p.codigo_terceiro, p.codigo_pai, p.observacao, p.reposicao,
            COALESCE(pr.bloqueado, 0) AS bloqueado, pr.setor AS mestre_setor
       FROM producao_espera pe
       JOIN producao pr ON pr.pedido_id = pe.pedido_id AND pr.parte = pe.parte
       JOIN pedidos p ON p.id = pr.pedido_id
      WHERE pe.setor = ? AND pe.pecas > 0`
  ).bind(setor).all<Record<string, unknown>>();
  const deEspera = (esperas || []).map((f) => ({
    ...f,
    pecas_total: total(f.pedido_id + "|" + f.parte),
    parcial: 1,
    parcial_setores: [],
    fatia: setor + "~e",
    espera: 1,
    fatia_aguarda_restante: 0,
  }));
  // LINHA ÚNICA (regra do André, dez/2026): o lote em espera é anexado à linha principal (src/producao-linha-unica.ts).
  const soltas = anexarEsperas([...cards, ...novas] as Record<string, unknown>[], deEspera as Record<string, unknown>[]) as typeof deEspera;
  return [...cards, ...novas, ...soltas];
}
// Depois do enriquecimento (que precisa da parte real), as fatias ganham a parte "@setor".
function marcarParteDasFatias(cards: Record<string, unknown>[]): void {
  for (const c of cards) if (c.fatia && !String(c.parte).includes("@")) c.parte = String(c.parte) + "@" + String(c.fatia);
}
function ordenarQuadro(cards: Record<string, unknown>[]): Record<string, unknown>[] {
  const s = (v: unknown) => (v == null ? "" : String(v));
  return cards.slice().sort((a, b) =>
    (Number(b.prioridade) || 0) - (Number(a.prioridade) || 0)
    || (a.data_entrega ? 0 : 1) - (b.data_entrega ? 0 : 1)
    || s(a.data_entrega).localeCompare(s(b.data_entrega))
    || s(a.numero_erp).localeCompare(s(b.numero_erp)));
}
// Registra uma ação no livro-razão (mesma tabela do fluxo normal).
async function registrarEventoFatia(env: Env, pedido_id: string, parte: string, setor: string, status: string, operador: string | null, duracaoSeg: number | null, suspeito: number): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO producao_eventos (pedido_id, parte, setor, status, operador, duracao_seg, suspeito, agente, agente_setor, fora_setor) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, 0)"
  ).bind(pedido_id, parte, setor, status, operador, duracaoSeg, suspeito).run().catch(() => {});
}
function somaOrigens(lista: string[]): string | null {
  if (!lista.length) return null;
  const t: Record<string, number> = {};
  for (const j of lista) for (const [o, q] of Object.entries(JSON.parse(j) as Record<string, number>)) t[o] = (t[o] || 0) + q;
  return JSON.stringify(t);
}
const MSG_AGUARDA_RESTANTE = "Esta parte do pedido chegou antes. Neste setor ela espera o restante do pedido chegar para seguir junto.";
const MSG_REVISAO_AGUARDA = "Esta parte já foi revisada e está esperando o restante do pedido chegar à Revisão para seguirem juntas à Expedição.";
// AÇÃO numa FATIA (linha de cor que chegou antes): Passar/Finalizar/Enviar/Desfazer. Mexe SÓ na
// linha da ficha daquele setor — o restante do pedido (mestre) não é tocado.
async function acaoNaFatia(
  c: Context<{ Bindings: Env }>, pedido_id: string, parte: string, fatia: string,
  b: { status?: string; setor?: string; operador?: string }
): Promise<Response> {
  const env = c.env;
  const mestre = await env.DB.prepare("SELECT COALESCE(setor,'tecelagem') AS setor, COALESCE(bloqueado,0) AS b FROM producao WHERE pedido_id=? AND parte=?").bind(pedido_id, parte).first<{ setor: string; b: number }>();
  if (!mestre) return c.json({ error: "não encontrado" }, 404);
  if (mestre.b) return c.json({ error: "pedido_bloqueado", msg: "Este pedido está retido no PCP (cadeado). O PCP precisa liberar: na lista, botão Liberar pedido (quem tem a permissão de liberar escolhe o nome e digita a senha)." }, 423);
  const row = (await lerFicha(env, pedido_id, parte)).find((x) => x.setor === fatia);
  if (!row || Number(row.pecas) <= 0) return c.json({ error: "fatia_sumiu", msg: "Esta remessa parcial não está mais neste setor. Atualize a tela." }, 409);
  const mudaSetor = !!b.setor && b.setor.trim() !== fatia; // desfazer manda o próprio setor → não é mudança
  if (!SETORES_FATIA_ATIVA.includes(fatia)) return c.json({ error: "parcial_aguarda_restante", msg: MSG_AGUARDA_RESTANTE }, 409);
  if (mudaSetor && !SETORES_FATIA_AVANCA.includes(fatia))
    return c.json({ error: "parcial_aguarda_restante", msg: MSG_REVISAO_AGUARDA }, 409);
  if (mudaSetor) {
    const g = await exigirFuncao(c, "producao.enviar"); if ("erro" in g) return g.erro;
    const destino = proxSetorProd(fatia);
    if (!destino || b.setor!.trim() !== destino)
      return c.json({ error: "fatia_so_avanca", msg: `A remessa parcial só pode seguir para o próximo setor (${destino || "—"}).` }, 409);
    if (row.pausado_em) return c.json({ error: "pausado", msg: "A remessa está pausada. Retome antes de enviar." }, 409);
    // Cores que estão nesta fatia (para o histórico por cor seguir certo).
    const loc = await localDasCores(env, pedido_id, parte, mestre.setor);
    const ultPorCor = await env.DB.prepare(
      "SELECT rotulo, pecas FROM producao_envios WHERE pedido_id=? AND parte=? AND rotulo IS NOT NULL ORDER BY em, id"
    ).bind(pedido_id, parte).all<{ rotulo: string; pecas: number }>();
    const pecasDaCor = new Map<string, number>();
    for (const e of ultPorCor.results || []) pecasDaCor.set(e.rotulo, Number(e.pecas) || 0);
    const jaTem = (await lerFicha(env, pedido_id, parte)).find((x) => x.setor === destino);
    const info = await env.DB.prepare("SELECT numero_erp, codigo_pai FROM pedidos WHERE id=?").bind(pedido_id).first<{ numero_erp: string | null; codigo_pai: string | null }>();
    const origens = await origensDosLotes(env, pedido_id, parte, info || {});
    const q = (sql: string, ...a: unknown[]) => env.DB.prepare(sql).bind(...a);
    const hist = (rotulo: string | null, pecas: number, o: string | null) =>
      q("INSERT INTO producao_envios (pedido_id,parte,de_setor,para_setor,pecas,parcial,rotulo,por_id,por,origens) VALUES (?,?,?,?,?,1,?,?,?,?)", pedido_id, parte, fatia, destino, pecas, rotulo, g.u.id, g.u.nome, o);
    const cores = [...loc].filter(([, s]) => s === fatia).map(([cor]) => cor);
    try {
      await env.DB.batch([
        // Trava: a remessa precisa continuar exatamente como foi lida; senão o batch inteiro cai.
        q("INSERT INTO producao_envios (pedido_id,parte,de_setor,para_setor,pecas) SELECT NULL,'','','',0 WHERE COALESCE((SELECT pecas FROM producao_pecas WHERE pedido_id=? AND parte=? AND setor=?),0) <> ?", pedido_id, parte, fatia, Number(row.pecas)),
        ...(jaTem
          ? [q("UPDATE producao_pecas SET pecas=pecas+?, atualizado_em=datetime('now') WHERE pedido_id=? AND parte=? AND setor=?", Number(row.pecas), pedido_id, parte, destino),
             q("DELETE FROM producao_pecas WHERE pedido_id=? AND parte=? AND setor=?", pedido_id, parte, fatia)]
          : [q("UPDATE producao_pecas SET setor=?, status='aguardando', iniciado_em=NULL, finalizado_em=NULL, pausado_em=NULL, pausa_seg=0, pausa_motivo=NULL, operador=NULL, atualizado_em=datetime('now') WHERE pedido_id=? AND parte=? AND setor=?", destino, pedido_id, parte, fatia)]),
        ...(cores.length ? cores.map((cor) => hist(cor, pecasDaCor.get(cor) || 0, origens.get(cor) || null)) : [hist(null, Number(row.pecas), null)]),
      ]);
    } catch (e) {
      if (/constraint/i.test(String((e as Error)?.message))) return c.json({ error: "fatia_sumiu", msg: "Esta remessa acabou de ser enviada. Atualize a tela." }, 409);
      throw e;
    }
    await fecharPausaAberta(env, pedido_id, parte, "reinicio", null, null, fatia);
    await ressincronizarMestre(env, pedido_id, parte);
    await registrarEventoFatia(env, pedido_id, parte, destino, "aguardando", null, null, 0);
    return c.json({ ok: true, fatia: true, destino });
  }
  const st = String(b.status || "aguardando");
  if (st === "fazendo") {
    const g = await exigirFuncao(c, "producao.iniciar"); if ("erro" in g) return g.erro;
    await env.DB.prepare(
      "UPDATE producao_pecas SET status='fazendo', iniciado_em=datetime('now'), finalizado_em=NULL, pausado_em=NULL, pausa_seg=0, operador=COALESCE(?, operador), atualizado_em=datetime('now') WHERE pedido_id=? AND parte=? AND setor=?"
    ).bind(b.operador === undefined ? null : ((b.operador || "").trim() || null), pedido_id, parte, fatia).run();
    await fecharPausaAberta(env, pedido_id, parte, "reinicio", null, null, fatia);
    await registrarEventoFatia(env, pedido_id, parte, fatia, "fazendo", row.operador, null, 0);
    return c.json({ ok: true, fatia: true });
  }
  if (st === "pronto") {
    const g = await exigirFuncao(c, "producao.finalizar"); if ("erro" in g) return g.erro;
    if (row.pausado_em) return c.json({ error: "pausado", msg: "A remessa está pausada. Retome antes de finalizar." }, 409);
    await env.DB.prepare("UPDATE producao_pecas SET status='pronto', finalizado_em=datetime('now'), atualizado_em=datetime('now') WHERE pedido_id=? AND parte=? AND setor=?").bind(pedido_id, parte, fatia).run();
    await fecharPausaAberta(env, pedido_id, parte, "finalizar", null, null, fatia);
    const dur = row.iniciado_em ? Math.max(0, Math.round((Date.now() - Date.parse(row.iniciado_em.replace(" ", "T") + "Z")) / 1000)) : null;
    await registrarEventoFatia(env, pedido_id, parte, fatia, "pronto", row.operador, dur, dur === null || dur < LIMIAR_CONCLUSAO_SUSPEITA_SEG ? 1 : 0);
    return c.json({ ok: true, fatia: true });
  }
  if (st === "aguardando") { // desfazer
    const g = await exigirAlgumaFuncao(c, ["producao.iniciar", "producao.finalizar"]); if ("erro" in g) return g.erro;
    await env.DB.prepare("UPDATE producao_pecas SET status='aguardando', iniciado_em=NULL, finalizado_em=NULL, pausado_em=NULL, pausa_seg=0, atualizado_em=datetime('now') WHERE pedido_id=? AND parte=? AND setor=?").bind(pedido_id, parte, fatia).run();
    await fecharPausaAberta(env, pedido_id, parte, "reinicio", null, null, fatia);
    return c.json({ ok: true, fatia: true });
  }
  return c.json({ error: "acao_nao_suportada", msg: "Essa ação ainda não vale para remessa parcial." }, 409);
}
// AÇÃO na linha de UM ROMANEIO: Finalizar costura (retorno), Revisar, Defeito, Enviar e os "desfazer" deles.
// As permissões são as mesmas dos botões do cartão.
async function acaoNoRomaneio(c: Context<{ Bindings: Env }>, romId: string, b: { status?: string; setor?: string; operador?: string; agente?: string }): Promise<Response> {
  const destino = (b.setor || "").trim();
  const status = String(b.status || "aguardando");
  const g = destino
    ? await exigirAlgumaFuncao(c, ["producao.enviar", "producao.voltar", "producao.devolver"])
    : await exigirAlgumaFuncao(c, status === "defeito" ? ["producao.defeito"] : status === "fazendo" ? ["producao.iniciar"] : ["producao.iniciar", "producao.finalizar", "producao.enviar", "producao.voltar", "producao.defeito"]);
  if ("erro" in g) return g.erro;
  if (destino && !["costura", "revisao", "expedicao"].includes(destino)) return c.json({ error: "pela_expedicao", msg: "Do Fiscal em diante o pedido é movido pela Expedição." }, 409);
  const quem = { id: g.u.id, nome: (b.agente || "").trim() || g.u.nome };
  const revisora = (b.operador || "").trim() || null;
  try {
    const d = await lotesDoPedido(c.env, pedidoDoId(romId));
    const onde = new Set(d.lotes.filter((l) => l.rom_id === romId).map((l) => l.setor));
    if (destino === "expedicao") return c.json({ ok: true, ...(await concluirRevisao(c.env, romId, revisora, quem.nome)) });
    if (destino === "revisao" && onde.has("costura")) { await retornarRomaneio(c.env, romId, quem); return c.json({ ok: true }); }
    if (destino === "costura" && status === "defeito") { await devolverRomaneioComDefeito(c.env, romId, quem); return c.json({ ok: true }); }
    if (destino === "costura" && onde.has("revisao")) { await desfazerRetorno(c.env, romId, quem); return c.json({ ok: true }); }
    if (!onde.has("revisao")) {
      // desfazer o envio à Expedição: as peças voltam pelo cartão; aqui só a situação do romaneio
      if (destino === "revisao") { await c.env.DB.prepare("UPDATE romaneios_costura SET rev_status=? WHERE pedido_id=?").bind(status === "fazendo" ? "revisando" : "a_revisar", romId).run(); return c.json({ ok: true }); }
      if (!destino && onde.has("costura")) return c.json({ ok: true }); // na Costura não há o que iniciar: o romaneio já está costurando
    }
    await marcarRevisao(c.env, romId, status === "fazendo" ? "revisando" : status === "defeito" ? "defeito" : status === "pronto" ? "revisada" : "a_revisar", revisora, quem.nome);
    return c.json({ ok: true });
  } catch (e) { return erroRomaneio(c, e); }
}

// AÇÃO no LOTE EM ESPERA (parte nova que chegou ao Corte com a anterior já cortada): Cortar → fazendo;
// Finalizar → SOMA na remessa já cortada e a linha some; desfazer volta p/ "a cortar". Nunca mexe na remessa cortada.
async function acaoNaEspera(
  c: Context<{ Bindings: Env }>, pedido_id: string, parte: string, setor: string,
  b: { status?: string; setor?: string; operador?: string }
): Promise<Response> {
  const env = c.env;
  const mestre = await env.DB.prepare("SELECT COALESCE(bloqueado,0) AS b FROM producao WHERE pedido_id=? AND parte=?").bind(pedido_id, parte).first<{ b: number }>();
  if (!mestre) return c.json({ error: "não encontrado" }, 404);
  if (mestre.b) return c.json({ error: "pedido_bloqueado", msg: "Este pedido está retido no PCP (cadeado). O PCP precisa liberar: na lista, botão Liberar pedido (quem tem a permissão de liberar escolhe o nome e digita a senha)." }, 423);
  const e = await env.DB.prepare("SELECT pecas, status, iniciado_em, operador FROM producao_espera WHERE pedido_id=? AND parte=? AND setor=?").bind(pedido_id, parte, setor).first<{ pecas: number; status: string; iniciado_em: string | null; operador: string | null }>();
  if (!e || Number(e.pecas) <= 0) return c.json({ error: "fatia_sumiu", msg: "Esta parte não está mais neste setor. Atualize a tela." }, 409);
  if (b.setor && b.setor.trim() !== setor) return c.json({ error: "espera_nao_avanca", msg: "Finalize o corte desta parte primeiro: ela soma na remessa já cortada." }, 409);
  const st = String(b.status || "aguardando");
  if (st === "fazendo") {
    const g = await exigirFuncao(c, "producao.iniciar"); if ("erro" in g) return g.erro;
    await env.DB.prepare("UPDATE producao_espera SET status='fazendo', iniciado_em=datetime('now'), operador=COALESCE(?, operador), atualizado_em=datetime('now') WHERE pedido_id=? AND parte=? AND setor=?")
      .bind(b.operador === undefined ? null : ((b.operador || "").trim() || null), pedido_id, parte, setor).run();
    await registrarEventoFatia(env, pedido_id, parte, setor, "fazendo", e.operador, null, 0);
    return c.json({ ok: true, fatia: true, espera: true });
  }
  if (st === "pronto") {
    const g = await exigirFuncao(c, "producao.finalizar"); if ("erro" in g) return g.erro;
    const dur = e.iniciado_em ? Math.max(0, Math.round((Date.now() - Date.parse(e.iniciado_em.replace(" ", "T") + "Z")) / 1000)) : null;
    await fundirEspera(env, pedido_id, parte, setor);
    await ressincronizarMestre(env, pedido_id, parte);
    await registrarEventoFatia(env, pedido_id, parte, setor, "pronto", e.operador, dur, dur === null || dur < LIMIAR_CONCLUSAO_SUSPEITA_SEG ? 1 : 0);
    return c.json({ ok: true, fatia: true, espera: true, somou: true });
  }
  if (st === "aguardando") { // desfazer
    const g = await exigirAlgumaFuncao(c, ["producao.iniciar", "producao.finalizar"]); if ("erro" in g) return g.erro;
    await env.DB.prepare("UPDATE producao_espera SET status='aguardando', iniciado_em=NULL, atualizado_em=datetime('now') WHERE pedido_id=? AND parte=? AND setor=?").bind(pedido_id, parte, setor).run();
    return c.json({ ok: true, fatia: true, espera: true });
  }
  return c.json({ error: "acao_nao_suportada", msg: "Essa ação ainda não vale para esta parte." }, 409);
}
// Lê a ficha de peças por setor + os últimos envios (para a tela mostrar "X enviadas / Y faltam").
// Não cria ficha: pedido sem parcial devolve só o setor do mestre.
producao.get("/:pedido_id/:parte/pecas", async (c) => {
  const pedido_id = c.req.param("pedido_id");
  const { parte } = separarFatia(decodeURIComponent(c.req.param("parte")));
  let setores: FichaRow[] = (await lerFicha(c.env, pedido_id, parte)).filter((x) => Number(x.pecas) > 0).map(({ setor, pecas, status }) => ({ setor, pecas, status }));
  if (!setores.length) {
    const m = await c.env.DB.prepare("SELECT COALESCE(setor,'tecelagem') AS setor, COALESCE(pecas,0) AS pecas, COALESCE(status,'aguardando') AS status FROM producao WHERE pedido_id=? AND parte=?").bind(pedido_id, parte).first<FichaRow>();
    setores = m ? [m] : [];
  }
  setores.sort((a, b) => CHAIN_PROD.indexOf(a.setor) - CHAIN_PROD.indexOf(b.setor));
  const envios = await c.env.DB.prepare("SELECT de_setor, para_setor, pecas, parcial, rotulo, por, em FROM producao_envios WHERE pedido_id=? AND parte=? ORDER BY em DESC, id DESC LIMIT 50").bind(pedido_id, parte).all();
  return c.json({ setores, envios: envios.results || [] });
});
// AÇÃO: envia um LOTE inteiro (linha do pedido: modelo + peça + tamanho + cor; ou a cor inteira) já pronto para o
// próximo setor. REGRA PERMANENTE (docs/24): ninguém digita nem fraciona quantidade — ela vem sempre do pedido.
producao.post("/:pedido_id/:parte/enviar-parcial", async (c) => {
  const g = await exigirFuncao(c, "producao.enviar"); if ("erro" in g) return g.erro;
  const u = g.u;
  const pedido_id = c.req.param("pedido_id");
  if (romDaParte(decodeURIComponent(c.req.param("parte")))) return c.json({ error: "fatia", msg: "Esta linha é um romaneio: ele segue inteiro pelo botão da própria linha." }, 409);
  const sep = separarFatia(decodeURIComponent(c.req.param("parte")));
  if (sep.fatia) return c.json({ error: "fatia", msg: "Esta linha já é uma remessa parcial: envie ela inteira pelo botão Enviar." }, 409);
  const parte = sep.parte;
  const b = await c.req.json<{ pecas?: number; de_setor?: string; rotulo?: string }>().catch(() => ({}) as { pecas?: number; de_setor?: string; rotulo?: string });
  const rotulo = String(b.rotulo || "").trim().slice(0, 200) || null;
  const m = await c.env.DB.prepare("SELECT COALESCE(setor,'tecelagem') AS setor, COALESCE(bloqueado,0) AS b, pausado_em FROM producao WHERE pedido_id=? AND parte=?").bind(pedido_id, parte).first<{ setor: string; b: number; pausado_em: string | null }>();
  if (!m) return c.json({ error: "não encontrado" }, 404);
  if (m.b) return c.json({ error: "pedido_bloqueado", msg: "Este pedido está retido no PCP (cadeado). O PCP precisa liberar: na lista, botão Liberar pedido (quem tem a permissão de liberar escolhe o nome e digita a senha)." }, 423);
  if (!rotulo) return c.json({ error: "sem_lote", msg: "Escolha o lote (produto, tamanho e cor) para enviar. O lote segue inteiro." }, 400);
  if (m.pausado_em) return c.json({ error: "pausado", msg: "O pedido está pausado. Retome antes de enviar." }, 409);
  const de = String(b.de_setor || "").trim() || m.setor;
  if (de !== m.setor) return c.json({ error: "setor_errado", msg: "O envio parcial sai do setor onde o pedido está." }, 409);
  // Do Corte para a Costura o envio nasce junto com o romaneio (POST /romaneios/:id); por aqui sairia sem ele.
  if (de === "corte") return c.json({ error: "use_romaneio", msg: "Do Corte para a Costura o envio é feito gerando o romaneio." }, 409);
  const destino = proxSetorProd(de);
  if (!destino) return c.json({ error: "sem_destino", msg: "Este setor não tem próximo setor para envio." }, 400);
  const ja = await c.env.DB.prepare("SELECT 1 FROM producao_envios WHERE pedido_id=? AND parte=? AND de_setor=? AND rotulo=? LIMIT 1").bind(pedido_id, parte, de, rotulo).first();
  if (ja) return c.json({ error: "cor_ja_enviada", msg: `${nomeDoRotulo(rotulo)} já foi enviada.` }, 409);
  const anteriores = (await c.env.DB.prepare("SELECT rotulo FROM producao_envios WHERE pedido_id=? AND parte=? AND de_setor=? AND rotulo IS NOT NULL").bind(pedido_id, parte, de).all<{ rotulo: string }>()).results || [];
  const ehLinha = ehRotuloDeLinha(rotulo);
  if (ehLinha && anteriores.some((e) => e.rotulo === corDoRotulo(rotulo))) return c.json({ error: "cor_ja_enviada", msg: `A cor ${corDoRotulo(rotulo)} inteira já foi enviada.` }, 409);
  if (!ehLinha && anteriores.some((e) => ehRotuloDeLinha(e.rotulo) && corDoRotulo(e.rotulo) === rotulo)) return c.json({ error: "cor_ja_enviada", msg: `Parte da cor ${rotulo} já foi enviada. Atualize a tela e escolha os tamanhos.` }, 409);
  // A quantidade do lote vem do pedido, nunca da tela.
  const info = await c.env.DB.prepare("SELECT numero_erp, codigo_pai FROM pedidos WHERE id=?").bind(pedido_id).first<{ numero_erp: string | null; codigo_pai: string | null }>();
  const doLote = (await blocosDaParte(c.env, pedido_id, parte, info || {}))
    .flatMap((bl) => bl.sizes.map((s) => ({ cor: bl.cor, chave: chaveLinha(bl.cor, bl.modelo, s.tipo, s.tamanho, s.tassel), qtd: Number(s.qtd) || 0 })))
    .filter((l) => (ehLinha ? l.chave === rotulo : l.cor === rotulo));
  const qtd = doLote.reduce((t, l) => t + l.qtd, 0);
  if (qtd <= 0) return c.json({ error: "linha_nao_existe", msg: "Esta peça não está mais no pedido. Feche e abra de novo." }, 409);
  if (b.pecas !== undefined && b.pecas !== null && Number(b.pecas) !== qtd)
    return c.json({ error: "lote_inteiro", msg: `${nomeDoRotulo(rotulo)}: o lote tem ${qtd} peças e só pode ser enviado inteiro. Atualize a tela.` }, 409);
  await garantirFichaPecas(c.env, pedido_id, parte);
  await espelharMestreNaFicha(c.env, pedido_id, parte);
  const origem = await c.env.DB.prepare("SELECT pecas, status FROM producao_pecas WHERE pedido_id=? AND parte=? AND setor=?").bind(pedido_id, parte, de).first<{ pecas: number; status: string }>();
  if (!origem || Number(origem.pecas) <= 0) return c.json({ error: "sem_pecas", msg: "Não há peças neste setor para enviar." }, 409);
  // Pode enviar a cor já pronta mesmo com o resto ainda em produção (pedido grande).
  // Só não dá pra enviar o que nem começou (aguardando).
  if (origem.status === "aguardando") return c.json({ error: "nao_iniciado", msg: "Comece a produzir antes de enviar as peças prontas." }, 409);
  if (qtd > Number(origem.pecas)) return c.json({ error: "qtd_excede", msg: `Só há ${origem.pecas} peças neste setor.` }, 409);
  const jaTem = await c.env.DB.prepare("SELECT status FROM producao_pecas WHERE pedido_id=? AND parte=? AND setor=?").bind(pedido_id, parte, destino).first<{ status: string }>();
  // Corte já cortando/cortado (aguardando romaneio): a parte nova fica SEPARADA, em espera.
  const emEspera = !!jaTem && destino === "corte" && jaTem.status !== "aguardando";
  const q = (sql: string, ...a: unknown[]) => c.env.DB.prepare(sql).bind(...a);
  const origens = await origensDosLotes(c.env, pedido_id, parte, info || {});
  const doRotulo = ehLinha ? origens.get(rotulo) || null : somaOrigens([...origens].filter(([k]) => corDoRotulo(k) === rotulo).map(([, v]) => v));
  // Tudo em um batch (ou grava tudo, ou nada). O 1º comando é a trava: se o lote já saiu ou o setor não tem mais o
  // lote inteiro, ele tenta gravar uma linha inválida e derruba o batch — dois cliques ao mesmo tempo não duplicam.
  try {
    await c.env.DB.batch([
      q(`INSERT INTO producao_envios (pedido_id,parte,de_setor,para_setor,pecas) SELECT NULL,'','','',0
          WHERE EXISTS (SELECT 1 FROM producao_envios WHERE pedido_id=?1 AND parte=?2 AND de_setor=?3 AND (rotulo=?4 OR rotulo=?5 OR substr(rotulo,1,length(?4)+1)=?4||'¦'))
             OR COALESCE((SELECT pecas FROM producao_pecas WHERE pedido_id=?1 AND parte=?2 AND setor=?3),0) < ?6`,
        pedido_id, parte, de, rotulo, ehLinha ? corDoRotulo(rotulo) : rotulo, qtd),
      q("UPDATE producao_pecas SET pecas=pecas-?, atualizado_em=datetime('now') WHERE pedido_id=? AND parte=? AND setor=?", qtd, pedido_id, parte, de),
      q("DELETE FROM producao_pecas WHERE pedido_id=? AND parte=? AND setor=? AND pecas<=0", pedido_id, parte, de),
      emEspera
        ? q("INSERT INTO producao_espera (pedido_id,parte,setor,pecas,status) VALUES (?,?,?,?, 'aguardando') ON CONFLICT(pedido_id,parte,setor) DO UPDATE SET pecas=pecas+excluded.pecas, atualizado_em=datetime('now')", pedido_id, parte, destino, qtd)
        : q("INSERT INTO producao_pecas (pedido_id,parte,setor,pecas,status) VALUES (?,?,?,?, 'aguardando') ON CONFLICT(pedido_id,parte,setor) DO UPDATE SET pecas=pecas+excluded.pecas, atualizado_em=datetime('now')", pedido_id, parte, destino, qtd),
      q(`INSERT INTO producao_envios (pedido_id,parte,de_setor,para_setor,pecas,parcial,rotulo,por_id,por,espera,origens)
          VALUES (?1,?2,?3,?4,?5, EXISTS(SELECT 1 FROM producao_pecas WHERE pedido_id=?1 AND parte=?2 AND setor=?3), ?6,?7,?8,?9,?10)`,
        pedido_id, parte, de, destino, qtd, rotulo, u.id, u.nome, emEspera ? 1 : 0, doRotulo),
    ]);
  } catch (e) {
    if (/constraint/i.test(String((e as Error)?.message))) return c.json({ error: "ja_enviado", msg: "Este lote acabou de ser enviado. Atualize a tela." }, 409);
    throw e;
  }
  const restante = Number((await c.env.DB.prepare("SELECT pecas FROM producao_pecas WHERE pedido_id=? AND parte=? AND setor=?").bind(pedido_id, parte, de).first<{ pecas: number }>())?.pecas) || 0;
  const parcial = restante > 0;
  await ressincronizarMestre(c.env, pedido_id, parte);
  return c.json({ ok: true, enviadas: qtd, restante, destino, parcial: !!parcial });
});

// CORTE — "Cortar selecionadas": a pessoa escolhe QUAIS LINHAS (peça + cor + tamanho) vai cortar agora; o resto fica
// aguardando, na mesma linha do pedido ("X de Y"). Usa o mesmo modelo do lote em espera: a parte escolhida vira a remessa
// do Corte (cortando) e o que sobrou vira o lote em espera. A quantidade de cada linha vem do pedido, nunca da tela.
producao.post("/:pedido_id/:parte/cortar-linhas", async (c) => {
  const g = await exigirFuncao(c, "producao.iniciar"); if ("erro" in g) return g.erro;
  const u = g.u;
  const pedido_id = c.req.param("pedido_id");
  const sep = separarFatia(decodeURIComponent(c.req.param("parte")));
  const parte = sep.parte;
  const b = await c.req.json<{ linhas?: string[]; operador?: string }>().catch(() => ({}) as { linhas?: string[]; operador?: string });
  const escolhidas = [...new Set((b.linhas || []).map((x) => String(x)))];
  if (!escolhidas.length) return c.json({ error: "sem_linhas", msg: "Marque ao menos uma peça para cortar." }, 400);
  const m = await c.env.DB.prepare("SELECT COALESCE(setor,'tecelagem') AS setor, COALESCE(status,'aguardando') AS status, COALESCE(bloqueado,0) AS b, pausado_em FROM producao WHERE pedido_id=? AND parte=?").bind(pedido_id, parte).first<{ setor: string; status: string; b: number; pausado_em: string | null }>();
  if (!m) return c.json({ error: "não encontrado" }, 404);
  if (m.b) return c.json({ error: "pedido_bloqueado", msg: "Este pedido está retido no PCP (cadeado). O PCP precisa liberar antes." }, 423);
  if (m.pausado_em) return c.json({ error: "pausado", msg: "O pedido está pausado. Retome antes de cortar." }, 409);
  if (m.setor !== "corte") return c.json({ error: "fora_do_corte", msg: "Este pedido não está no Corte. Atualize a tela." }, 409);

  const info = await c.env.DB.prepare("SELECT numero_erp, codigo_pai FROM pedidos WHERE id=?").bind(pedido_id).first<{ numero_erp: string | null; codigo_pai: string | null }>();
  const todas = (await blocosDaParte(c.env, pedido_id, parte, info || {}))
    .flatMap((bl) => bl.sizes.map((s) => ({ chave: chaveLinha(bl.cor, bl.modelo, s.tipo, s.tamanho, s.tassel), cor: bl.cor, qtd: Number(s.qtd) || 0 })));
  const porChave = new Map(todas.map((l) => [l.chave, l]));
  if (escolhidas.some((k) => !porChave.has(k))) return c.json({ error: "linha_nao_existe", msg: "Uma das peças não está mais no pedido. Feche e abra de novo." }, 409);

  // Quais linhas estão AGORA no Corte, e quais delas ainda esperam para ser cortadas.
  const temFicha = await temEnvios(c.env, pedido_id, parte);
  const loc = temFicha ? await localDasCores(c.env, pedido_id, parte, "corte") : new Map<string, string>();
  const noCorte = todas.filter((l) => localDaLinha(loc, l.cor, l.chave, "corte") === "corte");
  const lote = await c.env.DB.prepare("SELECT pecas FROM producao_espera WHERE pedido_id=? AND parte=? AND setor='corte' AND pecas>0").bind(pedido_id, parte).first<{ pecas: number }>();
  const enviosCorte = temFicha
    ? (await c.env.DB.prepare("SELECT id, rotulo, espera FROM producao_envios WHERE pedido_id=? AND parte=? AND para_setor='corte' AND rotulo IS NOT NULL").bind(pedido_id, parte).all<{ id: number; rotulo: string; espera: number }>()).results || []
    : [];
  const rotEspera = new Set(enviosCorte.filter((e) => Number(e.espera) === 1).map((e) => e.rotulo));
  let aguardando: typeof todas;
  if (lote) aguardando = noCorte.filter((l) => rotEspera.has(l.chave) || rotEspera.has(l.cor));
  else if (m.status === "aguardando") aguardando = noCorte;
  else return c.json({ error: "nada_aguardando", msg: "Não há peças aguardando corte neste pedido." }, 409);
  const setAg = new Set(aguardando.map((l) => l.chave));
  if (escolhidas.some((k) => !setAg.has(k))) return c.json({ error: "ja_cortada", msg: "Uma das peças marcadas já foi cortada ou não está no Corte. Atualize a tela." }, 409);
  const qtdEscolhida = escolhidas.reduce((s, k) => s + (porChave.get(k)?.qtd || 0), 0);
  const qtdAguardando = aguardando.reduce((s, l) => s + l.qtd, 0);
  if (qtdEscolhida <= 0) return c.json({ error: "qtd_invalida", msg: "As peças marcadas não têm quantidade." }, 409);
  const restoLinhas = aguardando.filter((l) => !escolhidas.includes(l.chave));
  const restante = qtdAguardando - qtdEscolhida;

  // Cor inteira registrada de uma vez (envio antigo) só pode ser desmontada em linhas se TODAS as linhas dela estão no Corte.
  const coresNoEnvio = new Set(enviosCorte.filter((e) => !ehRotuloDeLinha(e.rotulo)).map((e) => e.rotulo));
  for (const cor of coresNoEnvio) {
    const daCor = todas.filter((l) => l.cor === cor);
    if (daCor.some((l) => !noCorte.includes(l))) return c.json({ error: "cor_dividida", msg: `A cor ${cor} já está dividida entre setores. Peça ajuda ao PCP para separar essa cor.` }, 409);
  }

  await garantirFichaPecas(c.env, pedido_id, parte);
  await espelharMestreNaFicha(c.env, pedido_id, parte);
  const ficha = await c.env.DB.prepare("SELECT pecas, status FROM producao_pecas WHERE pedido_id=? AND parte=? AND setor='corte'").bind(pedido_id, parte).first<{ pecas: number; status: string }>();
  const operador = b.operador === undefined ? null : ((b.operador || "").trim() || null);
  if (lote) {
    // Já existe remessa cortada/cortando: as linhas escolhidas SAEM do lote e entram nela (que volta a "cortando").
    if (qtdEscolhida > Number(lote.pecas)) return c.json({ error: "qtd_excede", msg: "As peças marcadas passam do que está aguardando." }, 409);
    if (restante > 0) await c.env.DB.prepare("UPDATE producao_espera SET pecas=?, atualizado_em=datetime('now') WHERE pedido_id=? AND parte=? AND setor='corte'").bind(restante, pedido_id, parte).run();
    else await c.env.DB.prepare("DELETE FROM producao_espera WHERE pedido_id=? AND parte=? AND setor='corte'").bind(pedido_id, parte).run();
    await c.env.DB.prepare("UPDATE producao_pecas SET pecas=pecas+?, status='fazendo', iniciado_em=COALESCE(iniciado_em, datetime('now')), finalizado_em=NULL, operador=COALESCE(?, operador), atualizado_em=datetime('now') WHERE pedido_id=? AND parte=? AND setor='corte'")
      .bind(qtdEscolhida, operador, pedido_id, parte).run();
  } else {
    // Pedido inteiro aguardando: a parte escolhida vira a remessa (cortando) e o resto vira o lote em espera.
    if (!ficha || qtdEscolhida > Number(ficha.pecas)) return c.json({ error: "qtd_excede", msg: "As peças marcadas passam do que há no Corte." }, 409);
    await c.env.DB.prepare("UPDATE producao_pecas SET pecas=?, status='fazendo', iniciado_em=datetime('now'), finalizado_em=NULL, operador=?, atualizado_em=datetime('now') WHERE pedido_id=? AND parte=? AND setor='corte'")
      .bind(qtdEscolhida, operador, pedido_id, parte).run();
    if (restante > 0) await c.env.DB.prepare("INSERT INTO producao_espera (pedido_id,parte,setor,pecas,status) VALUES (?,?,'corte',?, 'aguardando') ON CONFLICT(pedido_id,parte,setor) DO UPDATE SET pecas=excluded.pecas, status='aguardando', iniciado_em=NULL, atualizado_em=datetime('now')").bind(pedido_id, parte, restante).run();
  }
  // Registro por LINHA (substitui os registros por cor do Corte): escolhidas = cortando; as demais aguardando continuam em espera.
  if (enviosCorte.length) await c.env.DB.prepare(`DELETE FROM producao_envios WHERE id IN (${enviosCorte.filter((e) => rotEspera.has(e.rotulo) || coresNoEnvio.has(e.rotulo) || porChave.has(e.rotulo)).map((e) => Number(e.id)).join(",") || "0"})`).run();
  const jaCortadasSemRegistro = noCorte.filter((l) => !setAg.has(l.chave));
  for (const l of [...escolhidas.map((k) => porChave.get(k)!), ...restoLinhas, ...jaCortadasSemRegistro]) {
    const esperaFlag = restoLinhas.includes(l) ? 1 : 0;
    await c.env.DB.prepare("INSERT INTO producao_envios (pedido_id,parte,de_setor,para_setor,pecas,parcial,rotulo,por_id,por,espera) VALUES (?,?,'passadoria','corte',?,1,?,?,?,?)")
      .bind(pedido_id, parte, l.qtd, l.chave, u.id, u.nome, esperaFlag).run();
  }
  const f2 = await c.env.DB.prepare("SELECT setor, pecas, status, iniciado_em, finalizado_em, pausado_em, COALESCE(pausa_seg,0) AS pausa_seg, operador FROM producao_pecas WHERE pedido_id=? AND parte=? AND setor='corte'").bind(pedido_id, parte).first<FichaFull>();
  if (f2) await copiarFichaParaMestre(c.env, pedido_id, parte, f2);
  await ressincronizarMestre(c.env, pedido_id, parte);
  await registrarEventoFatia(c.env, pedido_id, parte, "corte", "fazendo", operador, null, 0);
  return c.json({ ok: true, cortando: qtdEscolhida, aguardando: restante });
});

// MUDA status/setor de uma parte: Fazer → fazendo, Finalizar → pronto, Enviar → próximo setor.
producao.post("/:pedido_id/:parte", async (c) => {
  const pedido_id = c.req.param("pedido_id");
  const sep = separarFatia(decodeURIComponent(c.req.param("parte")));
  const parte = sep.parte;
  const b = await c.req
    .json<{ status?: string; setor?: string; maquina?: string; operador?: string; agente?: string }>()
    .catch(() => ({}) as { status?: string; setor?: string; maquina?: string; operador?: string; agente?: string });
  const nRom = romDaParte(decodeURIComponent(c.req.param("parte")));
  if (nRom) return acaoNoRomaneio(c, idDoRomaneio(pedido_id, nRom), b);
  // Remessa parcial (cor que chegou antes, "<parte>@<setor>"): a ação mexe SÓ nela.
  if (sep.fatia) return sep.espera ? acaoNaEspera(c, pedido_id, parte, sep.fatia, b) : acaoNaFatia(c, pedido_id, parte, sep.fatia, b);
  // Trava do PCP: cadeado é POR PARTE (card). A parte bloqueada não anda na produção
  // até o PCP liberar ESSA parte — liberar a Parte 1 não solta a Parte 2.
  const trava = await c.env.DB.prepare("SELECT COALESCE(bloqueado,0) AS b, pausado_em, COALESCE(setor,'tecelagem') AS setor, COALESCE(status,'aguardando') AS status, iniciado_em FROM producao WHERE pedido_id = ? AND parte = ?")
    .bind(pedido_id, parte).first<{ b: number; pausado_em: string | null; setor: string; status: string; iniciado_em: string | null }>();
  const setorAntes = trava?.setor || "tecelagem";
  if (retidoPeloPcp(trava?.b, parte, setorAntes)) return c.json({ error: "pedido_bloqueado", msg: "Este pedido está retido no PCP (cadeado). O PCP precisa liberar: na lista, botão Liberar pedido (quem tem a permissão de liberar escolhe o nome e digita a senha)." }, 423);
  // Trava da pausa: não finalizar enquanto estiver pausado — exige retomar antes.
  if (b.status === "pronto" && !b.setor && trava?.pausado_em)
    return c.json({ error: "pausado", msg: "O pedido está pausado. Retome a produção antes de finalizar." }, 409);
  // Fiscal em diante é movimento da Expedição (que confere a bipagem), nunca do quadro de produção
  if (b.setor && ["fiscal", "transporte", "entregue"].includes(b.setor.trim())) return c.json({ error: "pela_expedicao", msg: "Do Fiscal em diante o pedido é movido pela Expedição." }, 409);
  // Permissão conforme a ação pretendida (o mesmo endpoint atende vários botões).
  if (b.status === "fazendo") { const g = await exigirFuncao(c, "producao.iniciar"); if ("erro" in g) return g.erro; }
  else if (b.status === "pronto") { const g = await exigirFuncao(c, "producao.finalizar"); if ("erro" in g) return g.erro; }
  else if (b.status === "defeito") { const g = await exigirFuncao(c, "producao.defeito"); if ("erro" in g) return g.erro; }
  else if (b.setor) { const g = await exigirAlgumaFuncao(c, ["producao.enviar", "producao.voltar", "producao.devolver"]); if ("erro" in g) return g.erro; }
  // Qualquer outra mudança (ex.: devolver o cartão para "aguardando") é de quem opera a produção.
  else { const g = await exigirAlgumaFuncao(c, ["producao.iniciar", "producao.finalizar", "producao.enviar", "producao.voltar", "producao.defeito", "producao.devolver"]); if ("erro" in g) return g.erro; }
  // PASSADORIA É SÓ DE QUEM TRABALHA NELA (regra do André, 15/12/2026): iniciar, finalizar ou enviar um pedido que está
  // na Passadoria exige "editar" desse setor no cadastro de acessos. Quem só tem "ver" (ex.: o PCP) não avança o pedido por ela.
  if (setorAntes === "passadoria") {
    const g = await exigirEditarSetor(c, "passadoria");
    if ("erro" in g) return c.json({ error: "sem_permissao_setor", setor: "passadoria", msg: "A Passadoria só pode ser iniciada, finalizada ou enviada por quem trabalha nela. Peça ao responsável da Passadoria." }, 403);
  }
  let status = STATUS.includes(b.status || "") ? (b.status as string) : "aguardando";
  let aguardando = ""; // partes que faltam revisar: esta fica "revisada" e espera na Revisão
  let juntar: string[] = []; // partes já revisadas que seguem junto para a Expedição

  // ── TRAVA DA REVISÃO ──────────────────────────────────────────────────────────
  // Não FINALIZAR o pedido (enviar pra Expedição) enquanto uma parte de PRODUÇÃO
  // necessária ainda estiver pendente (antes da revisão, ou na revisão sem ter sido
  // revisada). Permite revisar uma parte sem a outra; só impede concluir pela metade.
  // Não exige parte que não existe (pedido de parte única não tem irmã → não trava).
  // A Pronta Entrega (KT/ED) não conta aqui — ela pode seguir separada.
  if (b.setor === "expedicao") {
    const baseX = parte.split("#")[0];
    const ehProducao = (bp: string) => bp === "parte-1" || bp === "parte-2" || bp === "parte-unica";
    if (ehProducao(baseX)) {
      const opX = parte.includes("#") ? parte.slice(parte.indexOf("#") + 1) : "";
      const ORDEM = ["tecelagem", "passadoria", "corte", "costura", "revisao", "expedicao", "fiscal", "transporte", "entregue"];
      const iRev = ORDEM.indexOf("revisao");
      const { results: irmas } = await c.env.DB.prepare(
        "SELECT parte, COALESCE(setor,'tecelagem') AS setor, COALESCE(status,'aguardando') AS status FROM producao WHERE pedido_id = ? AND parte <> ?"
      ).bind(pedido_id, parte).all<{ parte: string; setor: string; status: string }>();
      const rotulo = (p: string) => {
        const base = p.split("#")[0];
        const n = base === "parte-1" ? "Parte 1" : base === "parte-2" ? "Parte 2" : base === "parte-unica" ? "Parte única" : base;
        return p.includes("#") ? `${n} (pedido ${p.slice(p.indexOf("#") + 1)})` : n;
      };
      const pendentes = (irmas || []).filter((s) => {
        if (!ehProducao(s.parte.split("#")[0])) return false; // PE não conta
        const op = s.parte.includes("#") ? s.parte.slice(s.parte.indexOf("#") + 1) : "";
        if (op !== opX) return false; // só irmãs do MESMO pedido/OP
        const idx = ORDEM.indexOf(s.setor);
        return idx < iRev || (s.setor === "revisao" && s.status !== "pronto"); // ainda não revisada
      });
      // Pedido em mais de uma parte: a própria parte também precisa ter sido revisada antes de seguir.
      // Romaneio desta parte ainda sem revisão: o cartão inteiro não passa por cima dele.
      const romPendente = (await faltaParaExpedir(c.env, pedido_id, opX)).filter((x) => x.startsWith("o romaneio"));
      if (setorAntes === "revisao" && b.setor?.trim() === "expedicao" && romPendente.length && trava?.status !== "fazendo")
        return c.json({ error: "parte_pendente", msg: `Não dá pra finalizar o pedido ainda: falta revisar ${romPendente.join(", ")}.` }, 409);
      const temIrma = (irmas || []).some((s) => ehProducao(s.parte.split("#")[0]) && (s.parte.includes("#") ? s.parte.slice(s.parte.indexOf("#") + 1) : "") === opX);
      if (temIrma && setorAntes === "revisao" && trava?.status !== "fazendo" && trava?.status !== "pronto")
        return c.json({ error: "parte_pendente", msg: `Não dá pra finalizar o pedido ainda: falta revisar ${rotulo(parte)}.` }, 409);
      if (pendentes.length) {
        const nomes = [...new Set(pendentes.map((p) => rotulo(p.parte)))].join(", ");
        // "Enviar" numa parte que está SENDO revisada, com outra ainda pendente: ela fica revisada e espera aqui.
        // (Sem isso, duas partes na Revisão travavam uma à outra e nenhuma saía.)
        if (setorAntes !== "revisao" || (trava?.status !== "fazendo" && trava?.status !== "pronto"))
          return c.json({ error: "parte_pendente", msg: `Não dá pra finalizar o pedido ainda: falta revisar ${nomes}.` }, 409);
        aguardando = nomes; status = "pronto"; b.setor = undefined;
      } else if (setorAntes === "revisao") {
        juntar = (irmas || []).filter((s) => {
          const op = s.parte.includes("#") ? s.parte.slice(s.parte.indexOf("#") + 1) : "";
          return ehProducao(s.parte.split("#")[0]) && op === opX && s.setor === "revisao" && s.status === "pronto";
        }).map((s) => s.parte);
      }
    }
  }

  const sets: string[] = ["status = ?"];
  const binds: (string | null)[] = [status];
  if (b.setor) {
    sets.push("setor = ?", "maquina = NULL", "iniciado_em = NULL", "finalizado_em = NULL");
    binds.push(b.setor.trim());
    // Ao mudar de setor zera o operador — exceto se um operador for enviado junto
    // (caso de "desfazer/refazer", que restaura o estado anterior).
    if (b.operador === undefined) sets.push("operador = NULL");
  }
  if (b.maquina !== undefined) {
    sets.push("maquina = ?");
    binds.push((b.maquina || "").trim() || null);
  }
  if (b.operador !== undefined) {
    sets.push("operador = ?");
    binds.push((b.operador || "").trim() || null);
  }
  if (status === "fazendo") sets.push("iniciado_em = datetime('now')");
  if (status === "pronto") sets.push("finalizado_em = datetime('now')");
  // Cronômetro/pausa: (re)início ou troca de setor ZERA a pausa; finalizar FECHA a pausa em
  // curso (soma no total). Em qualquer outro caso, não mexe na pausa.
  if (b.setor || status === "fazendo") sets.push("pausado_em = NULL", "pausa_seg = 0");
  else if (status === "pronto") sets.push(
    "pausa_seg = COALESCE(pausa_seg,0) + CASE WHEN pausado_em IS NOT NULL THEN CAST((julianday('now') - julianday(pausado_em)) * 86400 AS INTEGER) ELSE 0 END",
    "pausado_em = NULL"
  );

  binds.push(pedido_id, parte);
  await c.env.DB.prepare(`UPDATE producao SET ${sets.join(", ")} WHERE pedido_id = ? AND parte = ?`)
    .bind(...binds)
    .run();

  // Fecha no histórico qualquer pausa que ficou aberta: finalizar FECHA a pausa; reiniciar/trocar
  // de setor abandona a pausa (zera o cronômetro). Mantém os registros anteriores intactos.
  // Só a pausa do setor onde o pedido estava (uma remessa parcial em outro setor tem a sua).
  if (b.setor || status === "fazendo") await fecharPausaAberta(c.env, pedido_id, parte, "reinicio", null, null, setorAntes);
  else if (status === "pronto") await fecharPausaAberta(c.env, pedido_id, parte, "finalizar", null, null, setorAntes);

  // ENVIAR direto de PRODUZINDO (regra do André: "eu envio e o que sobra continua tecendo"): quando
  // o pedido ainda estava sendo TECIDO e seguiu pro próximo setor num passo só, registra a CONCLUSÃO
  // do setor de origem com o TEMPO — senão o relatório perderia quanto durou a produção.
  if (b.setor && b.setor.trim() !== setorAntes && trava?.status === "fazendo") {
    const ini = trava.iniciado_em ? Date.parse(trava.iniciado_em.replace(" ", "T") + "Z") : NaN;
    const dur = Number.isFinite(ini) ? Math.max(0, Math.round((Date.now() - ini) / 1000)) : null;
    await c.env.DB.prepare(
      "INSERT INTO producao_eventos (pedido_id, parte, setor, status, operador, duracao_seg, suspeito, agente, agente_setor, fora_setor) VALUES (?, ?, ?, 'pronto', ?, ?, ?, ?, NULL, 0)"
    ).bind(pedido_id, parte, setorAntes, (b.operador || "").trim() || null, dur, dur === null || dur < LIMIAR_CONCLUSAO_SUSPEITA_SEG ? 1 : 0, (b.agente || "").trim() || null).run().catch(() => {});
  }

  // Registra o evento (linha do tempo): estado resultante após a mudança.
  const after = await c.env.DB.prepare(
    "SELECT setor, status, operador, iniciado_em, finalizado_em, CAST((julianday(finalizado_em) - julianday(iniciado_em)) * 86400 AS INTEGER) AS dur FROM producao WHERE pedido_id = ? AND parte = ?"
  )
    .bind(pedido_id, parte)
    .first<{ setor: string; status: string; operador: string | null; iniciado_em: string | null; finalizado_em: string | null; dur: number | null }>();
  let suspeito = 0, foraSetor = 0;
  if (after) {
    // Só na CONCLUSÃO: se finalizou sem ter iniciado (iniciado_em nulo) ou com duração menor que o
    // mínimo, marca a ação como suspeita (iniciou e finalizou "na mesma hora"). NÃO bloqueia —
    // apenas registra pra aparecer no relatório de irregularidades e devolve o alerta pro app.
    let duracaoSeg: number | null = null;
    if (after.status === "pronto") {
      duracaoSeg = after.iniciado_em ? Math.max(0, Number(after.dur) || 0) : null;
      suspeito = (duracaoSeg === null || duracaoSeg < LIMIAR_CONCLUSAO_SUSPEITA_SEG) ? 1 : 0;
    }
    // FORA DO SETOR: "agente" é quem autenticou a ação (PIN). Se ele é cadastrado num setor
    // específico e mexeu em OUTRO, registra (não bloqueia). Operador sem setor (ou "todos") pode
    // trabalhar em qualquer fase. Compara pelo nome (as ações usam o nome do operador).
    let agente = (b.agente || "").trim() || null;
    let agenteSetor: string | null = null;
    if (agente) {
      const op = await c.env.DB.prepare("SELECT setor FROM operadores WHERE lower(nome) = lower(?) LIMIT 1")
        .bind(agente).first<{ setor: string | null }>().catch(() => null);
      agenteSetor = (op?.setor || "").trim() || null;
      if (agenteSetor && after.setor && agenteSetor !== after.setor) foraSetor = 1;
    }
    await c.env.DB.prepare(
      "INSERT INTO producao_eventos (pedido_id, parte, setor, status, operador, duracao_seg, suspeito, agente, agente_setor, fora_setor) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
      .bind(pedido_id, parte, after.setor, after.status, after.operador, duracaoSeg, suspeito, agente, agenteSetor, foraSetor)
      .run();
  }

  // ENVIO PARCIAL POR COR: mantém a ficha de peças por setor coerente com o card. Se o pedido
  // mudou de setor, leva as peças dele (somando com a cor que chegou antes, se houver — linha
  // única); se só mudou o status, espelha. Pedido sem parcial não tem ficha → nada acontece.
  const setorDepois = b.setor ? b.setor.trim() : setorAntes;
  if (setorDepois !== setorAntes) await sincronizarFichaAposMover(c.env, pedido_id, parte, setorAntes, setorDepois);
  else await espelharMestreNaFicha(c.env, pedido_id, parte);

  if (b.setor?.trim() === "revisao" && setorAntes === "costura") await marcarRetornados(c.env, pedido_id, (b.agente || "").trim() || null);

  // As partes que esperavam revisadas vão junto: o pedido chega reunido à Expedição.
  for (const outra of juntar) {
    const r = await c.env.DB.prepare("UPDATE producao SET setor='expedicao', status=?, maquina=NULL, iniciado_em=NULL, finalizado_em=NULL, pausado_em=NULL, pausa_seg=0, operador=NULL WHERE pedido_id=? AND parte=? AND setor='revisao' AND status='pronto'").bind(status, pedido_id, outra).run();
    if (!r.meta.changes) continue;
    await sincronizarFichaAposMover(c.env, pedido_id, outra, "revisao", "expedicao");
    await c.env.DB.prepare("INSERT INTO producao_eventos (pedido_id, parte, setor, status, operador, duracao_seg, suspeito, agente, agente_setor, fora_setor) VALUES (?, ?, 'expedicao', ?, NULL, NULL, 0, ?, NULL, 0)").bind(pedido_id, outra, status, (b.agente || "").trim() || null).run().catch(() => {});
  }

  // AUTOMÁTICO: ao ENTRAR na Revisão, uma OP consolidada ainda inteira se desmembra
  // sozinha em um card por OP (se já foi desmembrada no Corte, os cards têm "#" e nada muda).
  let desmembrou = false;
  if (b.setor === "revisao" && !parte.includes("#")) {
    const r = await desmembrarCard(c.env, pedido_id, parte).catch(() => ({ ok: false }));
    desmembrou = !!r.ok;
  }
  // Revisada, mas o pedido ainda não está completo: a parte fica marcada e o aviso diz o que falta (nada vai à Expedição).
  if (aguardando) return c.json({ error: "parte_pendente", msg: `Parte marcada como revisada. Falta revisar ${aguardando}: quando enviar, o pedido segue junto para a Expedição.`, aguardando }, 409);
  return c.json({ ok: true, desmembrou, conclusaoSuspeita: !!suspeito, foraSetor: !!foraSetor, juntou: juntar.length ? juntar : undefined });
});

// DESMEMBRAR manual (botão no Corte): separa a OP consolidada em um card por OP.
producao.post("/:pedido_id/:parte/desmembrar", async (c) => {
  const g = await exigirFuncao(c, "producao.desmembrar"); if ("erro" in g) return g.erro;
  const pedido_id = c.req.param("pedido_id");
  const { parte, fatia: _fatia } = separarFatia(decodeURIComponent(c.req.param("parte")));
  if (_fatia) return c.json({ error: "fatia", msg: "Esta é uma remessa parcial: ela espera o restante do pedido antes de desmembrar." }, 409);
  const r = await desmembrarCard(c.env, pedido_id, parte);
  if (!r.ok) return c.json({ error: r.motivo || "não foi possível desmembrar" }, 400);
  return c.json(r);
});

// CLIENTE do card: corrige/define o cliente de um card (usado nos cards desmembrados
// de OP consolidada — cada OP é de um cliente diferente). Vazio volta ao cliente do pedido.
producao.post("/:pedido_id/:parte/cliente", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["producao.desmembrar", "producao.enviar"]); if ("erro" in g) return g.erro;
  const pedido_id = c.req.param("pedido_id");
  const { parte, fatia: _fatia } = separarFatia(decodeURIComponent(c.req.param("parte")));
  if (_fatia) return c.json({ error: "fatia", msg: "Esta é uma remessa parcial: altere o cliente na linha principal do pedido." }, 409);
  const b = await c.req.json<{ cliente?: string }>().catch(() => ({}) as { cliente?: string });
  const cliente = (b.cliente || "").trim() || null;
  await c.env.DB.prepare("UPDATE producao SET cliente = ? WHERE pedido_id = ? AND parte = ?").bind(cliente, pedido_id, parte).run();
  // Guarda também no item de origem, para o cliente reaparecer se o card for redesmembrado.
  const card = await c.env.DB.prepare("SELECT op FROM producao WHERE pedido_id = ? AND parte = ?").bind(pedido_id, parte).first<{ op: string | null }>();
  if (card?.op && cliente) {
    await c.env.DB.prepare("UPDATE pedido_itens SET origem_cliente = ? WHERE pedido_id = ? AND origem = ?").bind(cliente, pedido_id, card.op).run();
  }
  return c.json({ ok: true, cliente });
});

// CONCLUIR: remove o card do quadro (ex.: reposição que já deu entrada no estoque).
producao.post("/:pedido_id/:parte/concluir", async (c) => {
  const g = await exigirFuncao(c, "producao.finalizar"); if ("erro" in g) return g.erro; // apaga o cartão
  const pedido_id = c.req.param("pedido_id");
  const { parte, fatia: _fatia } = separarFatia(decodeURIComponent(c.req.param("parte")));
  if (_fatia) return c.json({ error: "fatia", msg: "Esta é uma remessa parcial: ela não pode ser concluída sozinha." }, 409);
  const m = await c.env.DB.prepare("SELECT COALESCE(setor,'tecelagem') AS setor, COALESCE(bloqueado,0) AS b FROM producao WHERE pedido_id=? AND parte=?").bind(pedido_id, parte).first<{ setor: string; b: number }>();
  if (m && retidoPeloPcp(m.b, parte, m.setor)) return c.json({ error: "pedido_bloqueado", msg: "Este pedido está retido no PCP (cadeado). O PCP precisa liberar antes." }, 423);
  await c.env.DB.prepare("DELETE FROM producao WHERE pedido_id = ? AND parte = ?").bind(pedido_id, parte).run();
  return c.json({ ok: true });
});

// "Passar na frente": liga/desliga a prioridade de uma parte.
producao.post("/:pedido_id/:parte/prioridade", async (c) => {
  const g = await exigirFuncao(c, "producao.prioridade"); if ("erro" in g) return g.erro;
  const pedido_id = c.req.param("pedido_id");
  const { parte } = separarFatia(decodeURIComponent(c.req.param("parte"))); // remessa parcial → pedido real
  const b = await c.req.json<{ prioridade?: number | boolean }>().catch(() => ({}) as { prioridade?: number | boolean });
  const v = b.prioridade ? 1 : 0;
  await c.env.DB.prepare("UPDATE producao SET prioridade = ? WHERE pedido_id = ? AND parte = ?")
    .bind(v, pedido_id, parte)
    .run();
  return c.json({ ok: true, prioridade: v });
});

// HISTÓRICO de uma parte: por onde passou, qual operador e o tempo em cada setor.
// QUEM fez e A QUE HORA (linha do tempo da ação): responsável (operador) + quem autenticou (agente), com data e hora.
producao.get("/:pedido_id/:parte/quem", async (c) => {
  const pedido_id = c.req.param("pedido_id");
  const { parte } = separarFatia(decodeURIComponent(c.req.param("parte")));
  const { results } = await c.env.DB.prepare(
    "SELECT setor, status, operador, agente, agente_setor, em FROM producao_eventos WHERE pedido_id = ? AND parte = ? ORDER BY em, id"
  ).bind(pedido_id, parte).all();
  return c.json(results || []);
});

producao.get("/:pedido_id/:parte/historico", async (c) => {
  const pedido_id = c.req.param("pedido_id");
  const { parte } = separarFatia(decodeURIComponent(c.req.param("parte"))); // remessa parcial → pedido real
  const ped = await c.env.DB.prepare("SELECT created_at FROM pedidos WHERE id = ?")
    .bind(pedido_id)
    .first<{ created_at: string }>();
  const row = await c.env.DB.prepare(
    "SELECT setor, status, operador, iniciado_em, finalizado_em, created_at FROM producao WHERE pedido_id = ? AND parte = ?"
  )
    .bind(pedido_id, parte)
    .first<{ setor: string; status: string; operador: string | null; iniciado_em: string | null; finalizado_em: string | null; created_at: string }>();
  if (!row) return c.json({ error: "não encontrado" }, 404);

  const criadoEm = ped?.created_at || row.created_at;
  let { results: ev } = await c.env.DB.prepare(
    "SELECT setor, status, operador, em FROM producao_eventos WHERE pedido_id = ? AND parte = ? ORDER BY em, id"
  )
    .bind(pedido_id, parte)
    .all<{ setor: string; status: string; operador: string | null; em: string }>();

  // Cards antigos (sem eventos): reconstrói o básico a partir da linha atual.
  if (!ev.length) {
    ev = [];
    if (row.iniciado_em) ev.push({ setor: row.setor, status: "fazendo", operador: row.operador, em: row.iniciado_em });
    if (row.finalizado_em) ev.push({ setor: row.setor, status: "pronto", operador: row.operador, em: row.finalizado_em });
    if (!ev.length) ev.push({ setor: row.setor, status: row.status, operador: row.operador, em: criadoEm });
  }

  // Âncora de criação: o pedido entra na primeira etapa no momento da criação.
  const eventos = [{ setor: ev[0].setor, status: "aguardando", operador: null as string | null, em: criadoEm }, ...ev];

  const ms = (s?: string | null) => {
    if (!s) return NaN;
    const iso = s.includes("T") ? s : s.replace(" ", "T");
    const withZ = /[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : iso + "Z";
    return Date.parse(withZ);
  };
  const agora = new Date().toISOString();

  type Passagem = { setor: string; status: string; operador: string | null; entrouEm: string; saiuEm: string | null; duracaoMin: number; atual: boolean };
  const passagens: Passagem[] = [];
  let cur: Passagem | null = null;
  for (const e of eventos) {
    if (!cur || cur.setor !== e.setor) {
      if (cur) cur.saiuEm = e.em;
      cur = { setor: e.setor, status: e.status, operador: e.operador, entrouEm: e.em, saiuEm: null, duracaoMin: 0, atual: false };
      passagens.push(cur);
    } else {
      if (e.operador) cur.operador = e.operador;
      cur.status = e.status;
    }
  }
  for (const p of passagens) {
    const fim = p.saiuEm || agora;
    p.duracaoMin = Math.max(0, Math.round((ms(fim) - ms(p.entrouEm)) / 60000));
    p.atual = !p.saiuEm;
  }
  const totalMin = Math.max(0, Math.round((ms(agora) - ms(criadoEm)) / 60000));

  return c.json({ criadoEm, agora, totalMin, passagens });
});
