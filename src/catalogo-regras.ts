// COLEÇÃO, FORA DE LINHA e LIBERAÇÕES ESPECIAIS (Gestão de Catálogos V3). Quatro assuntos separados:
// coleção (onde aparece), linha (se ainda é vendido), visibilidade (quem pode ver) e autorização (quem pode comprar).
// Só leitura aqui; quem grava são as rotas da gestão.
import type { Env } from "./index";
import { carregarAgrupa, modeloCom, type Agrupa } from "./produto-visibilidade";
import { consumoDosKits, explodirPedido, FILTRO_RESERVA_ATIVA } from "./loja-estoque";
import { grupoDoCodigo, chaveGrupo } from "./catalogo-grupos";

export type Categoria = "atual" | "classico" | "outlet";
export const CATEGORIAS: Categoria[] = ["atual", "classico", "outlet"];
export const NOMES_PADRAO: Record<Categoria, string> = { atual: "Coleção atual", classico: "Clássicos", outlet: "Edição Limitada" };

const low = (s: unknown) => String(s ?? "").trim().toLowerCase();
// Edição Limitada nunca se mistura com o modelo comum de mesmo número (ED1012 ≠ 1012).
export const chaveModelo = (agr: Agrupa, ref: string): string => (/^ED\d/i.test(String(ref).trim()) ? "ed" : "") + low(modeloCom(agr, ref));

export type Situacao = { categoria: Categoria; linha: string | null };
export async function carregarSituacao(env: Env): Promise<Map<string, Situacao>> {
  const rows = (await env.DB.prepare("SELECT chave, categoria, linha FROM catalogo_situacao").all<{ chave: string; categoria: Categoria; linha: string | null }>().catch(() => ({ results: [] as { chave: string; categoria: Categoria; linha: string | null }[] }))).results || [];
  return new Map(rows.map((r) => [low(r.chave), { categoria: r.categoria, linha: r.linha }]));
}

export async function nomesCategorias(env: Env): Promise<Record<Categoria, string>> {
  const v = (await env.DB.prepare("SELECT valor FROM config WHERE chave='catalogo_nomes'").first<{ valor: string | null }>().catch(() => null))?.valor;
  try { return { ...NOMES_PADRAO, ...(v ? JSON.parse(v) : {}) }; } catch { return { ...NOMES_PADRAO }; }
}

// SITUAÇÃO COMERCIAL (aproveita catalogo_situacao.linha): em linha (padrão) · fora de linha · futuro lançamento.
// Independente de categoria, coleção e grupo. A marca é POR GRUPO (kt:1076 ≠ normal:1076): mudar o KT não muda o Normal.
// A marca do próprio código vale mais que a do modelo.
export type LinhaComercial = "em_linha" | "fora_de_linha" | "futuro";
export const chaveLinha = (agr: Agrupa, ref: string): string => chaveGrupo(grupoDoCodigo(ref), modeloCom(agr, ref));
export const linhaDe = (sit: Map<string, Situacao>, agr: Agrupa, ref: string): LinhaComercial => {
  /* marcas feitas pela tela antiga (chave só com o modelo, ex.: "8019") continuam valendo, mas só para o grupo Normal */
  const l = sit.get(low(ref))?.linha ?? sit.get(chaveLinha(agr, ref))?.linha ?? (grupoDoCodigo(ref) === "normal" ? sit.get(low(modeloCom(agr, ref)))?.linha : undefined);
  return l === "fora_de_linha" || l === "futuro" ? l : "em_linha";
};
export const foraDeLinha = (sit: Map<string, Situacao>, agr: Agrupa, ref: string): boolean => linhaDe(sit, agr, ref) === "fora_de_linha";

async function refsDoCadastro(env: Env): Promise<string[]> {
  const rows = (await env.DB.prepare("SELECT ref FROM erp_produtos WHERE ref IS NOT NULL AND ref <> ''").all<{ ref: string }>()).results || [];
  return rows.map((r) => String(r.ref).trim());
}

export async function refsForaDeLinha(env: Env): Promise<string[]> {
  const sit = await carregarSituacao(env);
  if (![...sit.values()].some((s) => s.linha === "fora_de_linha")) return [];
  const agr = await carregarAgrupa(env);
  return (await refsDoCadastro(env)).filter((r) => foraDeLinha(sit, agr, r)).map(low);
}

// FUTURO LANÇAMENTO: não aparece em nenhum catálogo comercial (busca, categoria, banner, link direto, preço, pedido) até o Master
// mudar a situação para "Em linha". Fica visível só na Gestão.
export async function refsFuturos(env: Env): Promise<string[]> {
  const sit = await carregarSituacao(env);
  if (![...sit.values()].some((s) => s.linha === "futuro")) return [];
  const agr = await carregarAgrupa(env);
  return (await refsDoCadastro(env)).filter((r) => linhaDe(sit, agr, r) === "futuro").map(low);
}
// ÚLTIMAS UNIDADES: fora de linha COM saldo livre (a que ainda aparece no catálogo). Automático, sem categoria manual, sem desconto.
export async function refsUltimasUnidades(env: Env): Promise<string[]> {
  const fora = await refsForaDeLinha(env);
  if (!fora.length) return [];
  const esgotados = new Set(await refsEsgotados(env));
  return fora.filter((r) => !esgotados.has(r));
}

export type Quem = { repId?: string; clienteId?: string };
export type Liberacao = { id: string; alvo: "modelo" | "codigo"; chave: string; para: "representante" | "rep_cliente" | "cliente"; rep_id: string | null; cliente_id: string | null; modo: "ver" | "comprar"; validade: string | null };

export async function liberacoesValidas(env: Env): Promise<Liberacao[]> {
  return (await env.DB.prepare("SELECT id, alvo, chave, para, rep_id, cliente_id, modo, validade FROM catalogo_liberacao WHERE revogado_em IS NULL AND (validade IS NULL OR validade >= date('now','-3 hours'))")
    .all<Liberacao>().catch(() => ({ results: [] as Liberacao[] }))).results || [];
}

// Quais liberações valem para esta pessoa? Para VER: as dela. Para COMPRAR: só modo "comprar" e para este cliente.
export function liberacoesDe(todas: Liberacao[], quem: Quem, comprarPara?: string): Liberacao[] {
  return todas.filter((l) => {
    if (comprarPara === undefined) {
      if (quem.repId) return l.para !== "cliente" && l.rep_id === quem.repId;
      if (quem.clienteId) return l.para === "cliente" && l.cliente_id === quem.clienteId;
      return false;
    }
    if (l.modo !== "comprar") return false;
    if (l.para === "cliente") return l.cliente_id === comprarPara;
    if (l.para === "rep_cliente") return (!quem.repId || l.rep_id === quem.repId) && !quem.clienteId && l.cliente_id === comprarPara;
    return !!quem.repId && l.rep_id === quem.repId; // representante: vendas da própria carteira
  });
}

export const cobre = (libs: Liberacao[], agr: Agrupa, ref: string): boolean =>
  libs.some((l) => (l.alvo === "codigo" ? low(l.chave) === low(ref) : low(l.chave) === chaveModelo(agr, ref)));

export { refsDoCadastro };

// ── FORA DE LINHA × ESTOQUE (regra do André) ─────────────────────────────────
// Fora de linha continua à venda enquanto houver estoque; zerou, sai dos catálogos comerciais.
// Não se produz nem se repõe sem autorização (liberação "ver e comprar" = produção especial).

export type ItemVenda = { ref: string; cor: string; tam: string; qtd: number };

// Saldo livre por peça física: saldo do Syntech menos o que está prometido em pedidos nossos que ele ainda não viu.
async function saldoLivre(env: Env, excluirPedido = ""): Promise<{ por: Map<string, number>; comSaldo: Set<string> }> {
  const por = new Map<string, number>(), comSaldo = new Set<string>();
  const k = (ref: unknown, cor: unknown, tam: unknown) => low(ref) + "|" + low(cor) + "|" + low(tam);
  const est = (await env.DB.prepare("SELECT ref, cor, tamanho, saldo FROM erp_estoque").all<{ ref: string; cor: string | null; tamanho: string | null; saldo: number }>()).results || [];
  for (const e of est) { comSaldo.add(low(e.ref)); por.set(k(e.ref, e.cor, e.tamanho), (por.get(k(e.ref, e.cor, e.tamanho)) || 0) + (Number(e.saldo) || 0)); }
  const reservas = (await env.DB.prepare(`SELECT rv.ref, rv.cor, rv.tamanho, SUM(rv.qtd) AS q FROM erp_reserva rv JOIN pedidos p ON p.id = rv.pedido_id WHERE rv.pedido_id <> ? AND ${FILTRO_RESERVA_ATIVA} GROUP BY rv.ref, rv.cor, rv.tamanho`)
    .bind(excluirPedido).all<{ ref: string; cor: string | null; tamanho: string | null; q: number }>()).results || [];
  // Pedidos fechados do estoque e ainda não enviados ao Syntech (vale mesmo com as reservas desligadas).
  const itens = (await env.DB.prepare("SELECT i.ref, i.cor_grade AS cor, i.erp_tamanho AS tam, i.qtd FROM pedido_itens i JOIN pedidos p ON p.id = i.pedido_id WHERE i.de_estoque = 1 AND p.canal = 'loja_b2b' AND p.erp_sync_status IN ('pendente','erro','producao','enviado','conferencia') AND p.id <> ?")
    .bind(excluirPedido).all<ItemVenda>().catch(() => ({ results: [] as ItemVenda[] }))).results || [];
  const prometido = new Map<string, number>();
  for (const c of (await explodirPedido(env, itens.map((i) => ({ ref: i.ref, cor: i.cor || "", tam: i.tam || "", qtd: Number(i.qtd) || 0 })))).values()) {
    const ref = pecaFisica(comSaldo, c.ref);
    prometido.set(k(ref, c.cor, c.tam), (prometido.get(k(ref, c.cor, c.tam)) || 0) + c.qtd);
  }
  for (const x of reservas) { const chave = k(x.ref, x.cor, x.tamanho); prometido.set(chave, Math.max(prometido.get(chave) || 0, Number(x.q) || 0)); }
  for (const [chave, q] of prometido) por.set(chave, (por.get(chave) || 0) - q);
  return { por, comSaldo };
}

// Almofada sem saldo próprio usa o da capa (o estoque é controlado pela capa).
function pecaFisica(comSaldo: Set<string>, ref: string): string {
  const r = low(ref);
  if (comSaldo.has(r) || !/\d-?a$/.test(r)) return r;
  const capa = r.slice(0, -1) + "c";
  return comSaldo.has(capa) ? capa : r;
}

// Códigos fora de linha sem nenhuma unidade livre: saem dos catálogos comerciais.
// excluirPedido: o próprio carrinho/pedido não conta contra ele mesmo (senão quem pegou a ÚLTIMA unidade não consegue salvar nem enviar).
export async function refsEsgotados(env: Env, excluirPedido = ""): Promise<string[]> {
  const fora = await refsForaDeLinha(env);
  if (!fora.length) return [];
  const { por, comSaldo } = await saldoLivre(env, excluirPedido);
  const total = new Map<string, number>();
  for (const [chave, q] of por) { const ref = chave.slice(0, chave.indexOf("|")); total.set(ref, (total.get(ref) || 0) + Math.max(0, q)); }
  const kits = new Map([...(await consumoDosKits(env))].map(([ref, pecas]) => [low(ref), pecas]));
  return fora.filter((ref) => {
    const pecas = kits.get(ref);
    if (pecas?.length) return pecas.some((p) => (total.get(pecaFisica(comSaldo, p.ref)) || 0) < p.qtd);
    return !((total.get(pecaFisica(comSaldo, ref)) || 0) > 0);
  });
}

// Fora de linha que esta pessoa só pode vender do estoque (sem autorização de produção especial).
export async function refsSoEstoque(env: Env, quem: Quem, comprarPara?: string): Promise<Set<string>> {
  const fora = await refsForaDeLinha(env);
  if (!fora.length) return new Set();
  const libs = liberacoesDe(await liberacoesValidas(env), quem, comprarPara).filter((l) => l.modo === "comprar");
  if (!libs.length) return new Set(fora);
  const agr = await carregarAgrupa(env);
  return new Set(fora.filter((r) => !cobre(libs, agr, r)));
}

// O que falta no estoque para vender estes itens (só os que não podem ser produzidos).
export async function faltasForaDeLinha(env: Env, itens: ItemVenda[], soEstoque: Set<string>, excluirPedido = ""): Promise<(ItemVenda & { disponivel: number })[]> {
  const alvo = itens.filter((i) => soEstoque.has(low(i.ref)));
  if (!alvo.length) return [];
  const { por, comSaldo } = await saldoLivre(env, excluirPedido);
  const pedido = new Map<string, ItemVenda>();
  for (const c of (await explodirPedido(env, alvo)).values()) {
    const ref = pecaFisica(comSaldo, c.ref), chave = low(ref) + "|" + low(c.cor) + "|" + low(c.tam);
    const e = pedido.get(chave) || { ...c, qtd: 0 };
    e.qtd += c.qtd; pedido.set(chave, e);
  }
  return [...pedido].filter(([chave, c]) => c.qtd > (por.get(chave) || 0)).map(([chave, c]) => ({ ...c, disponivel: Math.max(0, por.get(chave) || 0) }));
}

// Para a conferência do PCP: por item, o saldo livre (em unidades do item) quando ele é fora de linha; null se não é.
export async function saldoForaDeLinha(env: Env, itens: ItemVenda[]): Promise<(number | null)[]> {
  const fora = new Set(await refsForaDeLinha(env));
  if (!itens.some((i) => fora.has(low(i.ref)))) return itens.map(() => null);
  const { por, comSaldo } = await saldoLivre(env);
  const saida: (number | null)[] = [];
  for (const i of itens) {
    if (!fora.has(low(i.ref))) { saida.push(null); continue; }
    const pecas = [...(await explodirPedido(env, [{ ...i, qtd: 1 }])).values()];
    saida.push(Math.max(0, Math.min(...pecas.map((p) => Math.floor((por.get(low(pecaFisica(comSaldo, p.ref)) + "|" + low(p.cor) + "|" + low(p.tam)) || 0) / p.qtd)))));
  }
  return saida;
}

// Marca no pedido o que sai do estoque, para nunca virar produção depois.
export const marcarDeEstoque = (env: Env, pedidoId: string, refs: Iterable<string>): D1PreparedStatement[] =>
  [...new Set([...refs].map(low))].map((ref) => env.DB.prepare("UPDATE pedido_itens SET de_estoque = 1 WHERE pedido_id = ? AND lower(ref) = ?").bind(pedidoId, ref));
