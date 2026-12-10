// PRODUÇÃO PARCIAL — ETAPA 7: Expedição de pedido que usa o livro de saldos.
// Regra do André: um pedido de 200 peças só fecha com as 200. Entrega parcial só com autorização do administrador.
import type { Env } from "./index";
import { comOrigem } from "./parcial-linha";
import { ehExplosao, origemDoItem } from "./linhas-pedido";
import { romaneioCostura, romaneioTassel, criarCatalogo, tabelaDeTasseis, valorDoTassel, type ItemBase, type RomaneioCostura } from "./classificar";
import { carregarComposicoes } from "./composicao";
import { chaveDoItem, nomeDoRotulo } from "./parcial-linha";
import { chaveDaPeca } from "./estoque-livro";

async function catalogoDe(env: Env) {
  const m = await env.DB.prepare("SELECT nome, parte, composicao, ref, tassel_peseira, tassel_almofada, pronta_entrega FROM modelos").all();
  return criarCatalogo(m.results as never[], await carregarComposicoes(env));
}

const medida = (s: unknown) => String(s ?? "").replace(/[xX]/g, "×").replace(/\./g, ",").trim().toUpperCase();
const txt = (s: unknown) => String(s ?? "").trim().toUpperCase();

export interface PecaCod { codigo: string; produto: string | null; ref: string | null; cor: string | null; tamanho: string | null; tipo?: string | null; origem?: string | null }

// De qual LINHA do livro é cada peça física (código). Peça que não é controlada pelo livro (ex.: kit do estoque) fica sem chave.
// EXPLOSÃO: etiqueta gerada antes de saber o pedido original recebe a origem aqui (peças iguais são intercambiáveis:
// o que importa é cada pedido ficar com a quantidade dele).
export async function atribuirOrigens(env: Env, pedido_id: string): Promise<void> {
  const ped = await env.DB.prepare("SELECT numero_erp, codigo_pai FROM pedidos WHERE id=?").bind(pedido_id).first<{ numero_erp: string | null; codigo_pai: string | null }>();
  if (!ped || !ehExplosao(ped)) return;
  const sem = (await env.DB.prepare("SELECT codigo, ref, cor, tamanho, nivel FROM peca_codigo WHERE pedido_id=? AND origem IS NULL ORDER BY seq").bind(pedido_id).all<{ codigo: string; ref: string | null; cor: string | null; tamanho: string | null; nivel: string }>()).results || [];
  if (!sem.length) return;
  const { results: itens } = await env.DB.prepare("SELECT ref, cor_grade, tamanho, qtd, origem FROM pedido_itens WHERE pedido_id=? ORDER BY origem, rowid").bind(pedido_id).all<{ ref: string | null; cor_grade: string | null; tamanho: string | null; qtd: number; origem: string | null }>();
  const { results: ja } = await env.DB.prepare("SELECT ref, cor, tamanho, nivel, origem FROM peca_codigo WHERE pedido_id=? AND origem IS NOT NULL").bind(pedido_id).all<{ ref: string | null; cor: string | null; tamanho: string | null; nivel: string; origem: string }>();
  const k = (ref: unknown, cor: unknown, tam: unknown) => [txt(ref), txt(cor), medida(tam)].join("|");
  const cota = new Map<string, { origem: string; resta: number }[]>();
  for (const i of itens || []) {
    const ch = k(i.ref, i.cor_grade, i.tamanho);
    if (!cota.has(ch)) cota.set(ch, []);
    cota.get(ch)!.push({ origem: origemDoItem(i, ped), resta: Number(i.qtd) || 0 });
  }
  for (const c of ja || []) if (c.nivel !== "kit") { const f = cota.get(k(c.ref, c.cor, c.tamanho))?.find((x) => x.origem === c.origem); if (f) f.resta--; }
  const stmts: D1PreparedStatement[] = [];
  for (const c of sem) {
    // peça de dentro de kit tem medida própria: vale o mesmo produto e cor
    const mesmaRefCor = () => [...cota].filter(([ch]) => ch.startsWith(txt(c.ref) + "|" + txt(c.cor) + "|")).flatMap(([, l]) => l);
    const f = (cota.get(k(c.ref, c.cor, c.tamanho)) || mesmaRefCor()).find((x) => x.resta > 0);
    if (!f) continue;
    f.resta--;
    stmts.push(env.DB.prepare("UPDATE peca_codigo SET origem=? WHERE codigo=? AND pedido_id=?").bind(f.origem, c.codigo, pedido_id));
  }
  for (let i = 0; i < stmts.length; i += 90) await env.DB.batch(stmts.slice(i, i + 90));
}

export async function mapaDeChaves(env: Env, pedido_id: string): Promise<(p: PecaCod) => string> {
  const ped = await env.DB.prepare("SELECT numero_erp, codigo_pai FROM pedidos WHERE id=?").bind(pedido_id).first<{ numero_erp: string | null; codigo_pai: string | null }>();
  const explosao = ehExplosao(ped);
  if (explosao) await atribuirOrigens(env, pedido_id);
  const { results: itens } = await env.DB.prepare("SELECT produto, ref, cor_grade, tamanho, qtd, parte, kit FROM pedido_itens WHERE pedido_id = ?").bind(pedido_id).all<ItemBase>();
  const cat = await catalogoDe(env);
  const exato = new Map<string, string>(), solto = new Map<string, string>();
  for (const it of itens || []) {
    const ch = chaveDoItem(it, cat);
    if (!ch) continue;
    exato.set([txt(it.produto), txt(it.ref), txt(it.cor_grade), medida(it.tamanho)].join("|"), ch);
    solto.set([txt(it.ref), txt(it.cor_grade), medida(it.tamanho)].join("|"), ch);
  }
  const origemGravada = new Map<string, string>();
  if (explosao) for (const x of (await env.DB.prepare("SELECT codigo, origem FROM peca_codigo WHERE pedido_id=? AND origem IS NOT NULL").bind(pedido_id).all<{ codigo: string; origem: string }>()).results || []) origemGravada.set(x.codigo, x.origem);
  const base = (p: PecaCod) => exato.get([txt(p.produto), txt(p.ref), txt(p.cor), medida(p.tamanho)].join("|")) || solto.get([txt(p.ref), txt(p.cor), medida(p.tamanho)].join("|")) || "";
  // peça de ESTOQUE (kit/pronta entrega): a linha sai direto da etiqueta da peça física
  const doEstoque = new Set(((await env.DB.prepare("SELECT DISTINCT chave FROM saldo_producao WHERE pedido_id=? AND parte LIKE 'pronta-entrega%'").bind(pedido_id).all<{ chave: string }>()).results || []).map((x) => x.chave));
  // o tipo da peça vem da própria etiqueta (quem chama nem sempre o traz)
  const tipos = new Map<string, string>();
  if (doEstoque.size) for (const x of (await env.DB.prepare("SELECT codigo, tipo FROM peca_codigo WHERE pedido_id=?").bind(pedido_id).all<{ codigo: string; tipo: string | null }>()).results || []) tipos.set(x.codigo, String(x.tipo || ""));
  return (p) => {
    if (doEstoque.size) { const e = chaveDaPeca({ ...p, tipo: p.tipo || tipos.get(p.codigo) || "" }, explosao ? p.origem || origemGravada.get(p.codigo) || "" : ""); if (doEstoque.has(e)) return e; }
    const ch = base(p); if (!ch || !explosao) return ch; return comOrigem(ch, p.origem || origemGravada.get(p.codigo) || ""); };
}

export interface ResumoExpedicao {
  total: number;      // peças do pedido no livro
  chegou: number;     // já na Expedição (inclui as que já saíram)
  saiu: number;       // já enviadas em entrega parcial
  porChave: Map<string, { total: number; chegou: number }>;
  pendentes: { chave: string; nome: string; setor: string; qtd: number; retrabalho: number }[];
}

export async function resumoExpedicao(env: Env, pedido_id: string): Promise<ResumoExpedicao | null> {
  const { results } = await env.DB.prepare("SELECT chave, setor, situacao, SUM(qtd) AS q FROM saldo_producao WHERE pedido_id=? AND situacao<>'cancelado' GROUP BY chave, setor, situacao").bind(pedido_id).all<{ chave: string; setor: string; situacao: string; q: number }>();
  if (!results?.length) return null;
  const r: ResumoExpedicao = { total: 0, chegou: 0, saiu: 0, porChave: new Map(), pendentes: [] };
  const pend = new Map<string, { chave: string; nome: string; setor: string; qtd: number; retrabalho: number }>();
  for (const l of results) {
    const q = Number(l.q) || 0;
    if (!q) continue;
    const c = r.porChave.get(l.chave) || { total: 0, chegou: 0 };
    c.total += q; r.total += q;
    if (l.setor === "expedicao") { c.chegou += q; r.chegou += q; if (l.situacao === "expedido") r.saiu += q; }
    else {
      const k = l.chave + "|" + l.setor;
      const p = pend.get(k) || { chave: l.chave, nome: nomeDoRotulo(l.chave), setor: l.setor, qtd: 0, retrabalho: 0 };
      if (l.situacao === "retrabalho") p.retrabalho += q;
      p.qtd += q; pend.set(k, p);
    }
    r.porChave.set(l.chave, c);
  }
  r.pendentes = [...pend.values()].sort((a, b) => a.nome.localeCompare(b.nome));
  return r;
}

// Pode bipar esta peça? Só até a quantidade daquela linha que JÁ CHEGOU à Expedição. Devolve o aviso, ou "" se pode.
// (a peça em retrabalho está fisicamente em outro setor)
const emRetrabalho = async (env: Env, codigo: string) => !!(await env.DB.prepare("SELECT 1 AS x FROM defeito_peca WHERE codigo=? AND aberto=1").bind(codigo).first().catch(() => null));

export async function barraBipagem(env: Env, pedido_id: string, peca: PecaCod): Promise<string> {
  const res = await resumoExpedicao(env, pedido_id);
  if (!res) return "";
  if (await emRetrabalho(env, peca.codigo)) return "Esta peça está em retrabalho (defeito). Ela precisa voltar e passar pela Revisão antes.";
  const chaveDe = await mapaDeChaves(env, pedido_id);
  const chave = chaveDe(peca);
  const linha = chave ? res.porChave.get(chave) : undefined;
  if (!linha) return "";
  const { results } = await env.DB.prepare("SELECT codigo, produto, ref, cor, tamanho, tipo, origem FROM peca_codigo WHERE pedido_id=? AND nivel='peca' AND bipado_em IS NOT NULL").bind(pedido_id).all<PecaCod>();
  const ja = (results || []).filter((p) => chaveDe(p) === chave).length;
  return ja < linha.chegou ? "" : `Ainda não chegou à Expedição: ${nomeDoRotulo(chave)} tem ${linha.chegou} de ${linha.total} aqui.`;
}

// Valor das peças (pelo preço de cada item do pedido). entregues=false: o que AINDA NÃO saiu em entrega parcial.
// Se alguma peça não tiver preço identificado, devolve null: não se inventa valor.
export async function valorDasPecas(env: Env, pedido_id: string, entregaId: string | null): Promise<{ pecas: number; valor: number | null }> {
  const { results: pecas } = await env.DB.prepare(
    entregaId
      ? "SELECT p.ref, p.cor, p.tamanho, p.origem FROM entrega_parcial_peca e JOIN peca_codigo p ON p.codigo=e.codigo WHERE e.pedido_id=? AND e.entrega_id=?"
      : "SELECT p.ref, p.cor, p.tamanho, p.origem FROM peca_codigo p WHERE p.pedido_id=? AND p.nivel='peca' AND NOT EXISTS (SELECT 1 FROM entrega_parcial_peca e WHERE e.codigo=p.codigo)"
  ).bind(...(entregaId ? [pedido_id, entregaId] : [pedido_id])).all<{ ref: string | null; cor: string | null; tamanho: string | null; origem: string | null }>();
  const { results: itens } = await env.DB.prepare("SELECT ref, cor_grade, tamanho, valor_unit, origem FROM pedido_itens WHERE pedido_id=?").bind(pedido_id).all<{ ref: string | null; cor_grade: string | null; tamanho: string | null; valor_unit: number | null }>();
  const preco = new Map<string, number>();
  for (const i of itens || []) if (Number(i.valor_unit) > 0) { const base = [txt(i.ref), txt(i.cor_grade), medida(i.tamanho)].join("|"); preco.set(base, Number(i.valor_unit)); const o = (i as { origem?: string | null }).origem; if (o) preco.set(base + "|" + o, Number(i.valor_unit)); }
  let valor: number | null = 0;
  for (const p of pecas || []) {
    const base = [txt(p.ref), txt(p.cor), medida(p.tamanho)].join("|");
    const v = (p.origem ? preco.get(base + "|" + p.origem) : undefined) ?? preco.get(base);
    if (v === undefined) { valor = null; break; }
    valor += v;
  }
  return { pecas: (pecas || []).length, valor: valor === null ? null : Math.round(valor * 100) / 100 };
}
