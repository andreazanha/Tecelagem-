// PRODUÇÃO PARCIAL — ETAPA 7: Expedição de pedido que usa o livro de saldos.
// Regra do André: um pedido de 200 peças só fecha com as 200. Entrega parcial só com autorização do administrador.
import type { Env } from "./index";
import { romaneioCostura, romaneioTassel, criarCatalogo, tabelaDeTasseis, valorDoTassel, type ItemBase, type RomaneioCostura } from "./classificar";
import { carregarComposicoes } from "./composicao";
import { chaveDoItem, nomeDoRotulo } from "./parcial-linha";

async function catalogoDe(env: Env) {
  const m = await env.DB.prepare("SELECT nome, parte, composicao, ref, tassel_peseira, tassel_almofada, pronta_entrega FROM modelos").all();
  return criarCatalogo(m.results as never[], await carregarComposicoes(env));
}

const medida = (s: unknown) => String(s ?? "").replace(/[xX]/g, "×").replace(/\./g, ",").trim().toUpperCase();
const txt = (s: unknown) => String(s ?? "").trim().toUpperCase();

export interface PecaCod { codigo: string; produto: string | null; ref: string | null; cor: string | null; tamanho: string | null }

// De qual LINHA do livro é cada peça física (código). Peça que não é controlada pelo livro (ex.: kit do estoque) fica sem chave.
export async function mapaDeChaves(env: Env, pedido_id: string): Promise<(p: PecaCod) => string> {
  const { results: itens } = await env.DB.prepare("SELECT produto, ref, cor_grade, tamanho, qtd, parte, kit FROM pedido_itens WHERE pedido_id = ?").bind(pedido_id).all<ItemBase>();
  const cat = await catalogoDe(env);
  const exato = new Map<string, string>(), solto = new Map<string, string>();
  for (const it of itens || []) {
    const ch = chaveDoItem(it, cat);
    if (!ch) continue;
    exato.set([txt(it.produto), txt(it.ref), txt(it.cor_grade), medida(it.tamanho)].join("|"), ch);
    solto.set([txt(it.ref), txt(it.cor_grade), medida(it.tamanho)].join("|"), ch);
  }
  return (p) => exato.get([txt(p.produto), txt(p.ref), txt(p.cor), medida(p.tamanho)].join("|")) || solto.get([txt(p.ref), txt(p.cor), medida(p.tamanho)].join("|")) || "";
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
  const { results } = await env.DB.prepare("SELECT codigo, produto, ref, cor, tamanho FROM peca_codigo WHERE pedido_id=? AND nivel='peca' AND bipado_em IS NOT NULL").bind(pedido_id).all<PecaCod>();
  const ja = (results || []).filter((p) => chaveDe(p) === chave).length;
  return ja < linha.chegou ? "" : `Ainda não chegou à Expedição: ${nomeDoRotulo(chave)} tem ${linha.chegou} de ${linha.total} aqui.`;
}

// Valor das peças (pelo preço de cada item do pedido). entregues=false: o que AINDA NÃO saiu em entrega parcial.
// Se alguma peça não tiver preço identificado, devolve null: não se inventa valor.
export async function valorDasPecas(env: Env, pedido_id: string, entregaId: string | null): Promise<{ pecas: number; valor: number | null }> {
  const { results: pecas } = await env.DB.prepare(
    entregaId
      ? "SELECT p.ref, p.cor, p.tamanho FROM entrega_parcial_peca e JOIN peca_codigo p ON p.codigo=e.codigo WHERE e.pedido_id=? AND e.entrega_id=?"
      : "SELECT p.ref, p.cor, p.tamanho FROM peca_codigo p WHERE p.pedido_id=? AND p.nivel='peca' AND NOT EXISTS (SELECT 1 FROM entrega_parcial_peca e WHERE e.codigo=p.codigo)"
  ).bind(...(entregaId ? [pedido_id, entregaId] : [pedido_id])).all<{ ref: string | null; cor: string | null; tamanho: string | null }>();
  const { results: itens } = await env.DB.prepare("SELECT ref, cor_grade, tamanho, valor_unit FROM pedido_itens WHERE pedido_id=?").bind(pedido_id).all<{ ref: string | null; cor_grade: string | null; tamanho: string | null; valor_unit: number | null }>();
  const preco = new Map<string, number>();
  for (const i of itens || []) if (Number(i.valor_unit) > 0) preco.set([txt(i.ref), txt(i.cor_grade), medida(i.tamanho)].join("|"), Number(i.valor_unit));
  let valor: number | null = 0;
  for (const p of pecas || []) {
    const v = preco.get([txt(p.ref), txt(p.cor), medida(p.tamanho)].join("|"));
    if (v === undefined) { valor = null; break; }
    valor += v;
  }
  return { pecas: (pecas || []).length, valor: valor === null ? null : Math.round(valor * 100) / 100 };
}
