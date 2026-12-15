// HISTÓRICO DE COMPRAS (espelho das vendas faturadas do Syntech) e CLASSIFICAÇÃO COMERCIAL dos clientes.
// Regra aprovada pelo André (prazos ajustáveis em config):
//   Recorrente: 2+ compras nos últimos 12 meses e a última há até 90 dias.
//   Novo: uma única compra no histórico, há até 90 dias.
//   Ativo: comprou há até 90 dias, mas não se encaixa nos dois acima (ex.: voltou a comprar agora).
//   Inativo: já comprou e está há mais de 90 dias sem comprar.
//   Sem compras: nunca teve pedido faturado.
// O Syntech começou a ser usado agora: quem tem compra ANTIGA anotada no cadastro não vira "sem compras" nem "novo"
// (a data antiga só prova que já era cliente; não entra em contagem, valor nem dias sem comprar).
//   Histórico incompleto: a carga ainda não terminou, ou o cadastro não tem como ser ligado ao Syntech. Nunca chuta.
import type { Env } from "./index";

export type Classe = "recorrente" | "novo" | "ativo" | "inativo" | "sem_compras" | "incompleto";
export type Regras = { diasRecente: number; mesesJanela: number; minRecorrente: number };
export type Venda = { numero: number; data: string; pecas: number; valor: number };
export type Resumo = {
  classe: Classe; pedidos: number; total12m: number; ticket: number; frequenciaDias: number | null;
  primeira: string; ultima: string; diasSem: number | null;
};

const soDig = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const dia = (iso: string) => Math.floor(Date.parse(iso.slice(0, 10) + "T00:00:00Z") / 86400000);

export function classificar(vendas: Venda[], identificado: boolean, cargaCompleta: boolean, r: Regras, hojeIso: string, compraAntiga = false): Resumo {
  const l = [...vendas].filter((v) => v.data).sort((a, b) => a.data.localeCompare(b.data));
  const hoje = dia(hojeIso);
  const corte = new Date(hojeIso.slice(0, 10) + "T00:00:00Z");
  corte.setUTCMonth(corte.getUTCMonth() - r.mesesJanela);
  const na12 = l.filter((v) => v.data.slice(0, 10) >= corte.toISOString().slice(0, 10));
  const primeira = l[0]?.data.slice(0, 10) || "", ultima = l[l.length - 1]?.data.slice(0, 10) || "";
  const diasSem = ultima ? Math.max(0, hoje - dia(ultima)) : null;
  const soma = l.reduce((s, v) => s + (Number(v.valor) || 0), 0);
  const base = {
    pedidos: l.length,
    total12m: Math.round(na12.reduce((s, v) => s + (Number(v.valor) || 0), 0) * 100) / 100,
    ticket: l.length ? Math.round((soma / l.length) * 100) / 100 : 0,
    frequenciaDias: l.length > 1 ? Math.round((dia(ultima) - dia(primeira)) / (l.length - 1)) : null,
    primeira, ultima, diasSem,
  };
  let classe: Classe;
  if (!cargaCompleta || !identificado) classe = "incompleto";
  else if (!l.length) classe = compraAntiga ? "incompleto" : "sem_compras";
  else if ((diasSem as number) > r.diasRecente) classe = "inativo";
  else if (l.length === 1) classe = compraAntiga ? "ativo" : "novo";
  else classe = na12.length >= r.minRecorrente ? "recorrente" : "ativo";
  return { ...base, classe };
}

async function config(env: Env, chave: string): Promise<string> {
  const r = await env.DB.prepare("SELECT valor FROM config WHERE chave=?").bind(chave).first<{ valor: string | null }>().catch(() => null);
  return String(r?.valor ?? "").trim();
}
export async function regrasCarteira(env: Env): Promise<Regras> {
  const n = async (chave: string, padrao: number, max: number) => { const v = Math.trunc(Number(await config(env, chave))); return v >= 1 && v <= max ? v : padrao; };
  return { diasRecente: await n("carteira_dias_recente", 90, 3650), mesesJanela: await n("carteira_meses_janela", 12, 120), minRecorrente: await n("carteira_min_recorrente", 2, 100) };
}

// Resumo de cada cliente a partir do espelho. Liga pelo código do Syntech e/ou pelo CNPJ/CPF completo.
export async function historicoDosClientes(env: Env) {
  const marcado = !!(await config(env, "historico_vendas_completo"));
  const regras = await regrasCarteira(env);
  const { results } = await env.DB.prepare("SELECT numero, COALESCE(cod_cli,'') AS cod_cli, COALESCE(cnpj,'') AS cnpj, COALESCE(NULLIF(data_fat,''), data, '') AS data, pecas, valor FROM erp_venda")
    .all<Venda & { cod_cli: string; cnpj: string }>().catch(() => ({ results: [] as (Venda & { cod_cli: string; cnpj: string })[] }));
  const completo = marcado && results.length > 0; // carga "completa" sem nenhuma venda não vale: ninguém vira "sem compras" por engano
  const porCod = new Map<string, Venda[]>(), porDoc = new Map<string, Venda[]>();
  const poe = (m: Map<string, Venda[]>, k: string, v: Venda) => { if (k) (m.get(k) || m.set(k, []).get(k)!).push(v); };
  for (const v of results) { poe(porCod, v.cod_cli.trim(), v); poe(porDoc, soDig(v.cnpj), v); }
  const hoje = new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10); // horário de Brasília
  const vendasDe = (codigo: unknown, cnpj: unknown): { vendas: Venda[]; identificado: boolean } => {
    const cod = String(codigo ?? "").trim(), d = soDig(cnpj), docOk = d.length === 11 || d.length === 14;
    const m = new Map<number, Venda>();
    if (cod) for (const v of porCod.get(cod) || []) m.set(v.numero, v);
    if (docOk) for (const v of porDoc.get(d) || []) m.set(v.numero, v);
    return { vendas: [...m.values()], identificado: !!cod || docOk };
  };
  return {
    completo, regras, vendasDe,
    resumo: (codigo: unknown, cnpj: unknown, compraAntiga?: unknown): Resumo => { const h = vendasDe(codigo, cnpj); return classificar(h.vendas, h.identificado, completo, regras, hoje, !!String(compraAntiga ?? "").trim()); },
  };
}

// ── Recebimento do espelho (ponte) ────────────────────────────────────────────
export type VendaIn = {
  numero?: number; cod_cli?: string; cnpj?: string; data?: string; data_fat?: string; cod_prazo?: string; status?: number | null; canc?: string;
  itens?: { ref?: string; produto?: string; tamanho?: string; qtd?: number; preco?: number }[];
};
export async function gravarVendas(env: Env, pedidos: VendaIn[], completo: boolean) {
  const t = (v: unknown, n = 120) => String(v ?? "").trim().slice(0, n);
  const data = (v: unknown) => (/^\d{4}-\d{2}-\d{2}/.test(String(v ?? "")) ? String(v).slice(0, 10) : "");
  const stmts: D1PreparedStatement[] = [];
  let gravados = 0, removidos = 0;
  for (const p of pedidos) {
    const numero = Math.trunc(Number(p.numero) || 0);
    if (!numero) continue;
    stmts.push(env.DB.prepare("DELETE FROM erp_venda_item WHERE numero=?").bind(numero));
    // só FATURADO e não cancelado fica no espelho; o resto sai (mudou de situação no Syntech).
    if (Number(p.status) !== 30 || t(p.canc).toUpperCase() === "S") { stmts.push(env.DB.prepare("DELETE FROM erp_venda WHERE numero=?").bind(numero)); removidos++; continue; }
    const itens = (Array.isArray(p.itens) ? p.itens : []).map((i) => ({ ...i, qtd: Math.max(0, Math.round(Number(i.qtd) || 0)), preco: Math.max(0, Number(i.preco) || 0) }));
    const pecas = itens.reduce((s, i) => s + i.qtd, 0);
    const valor = Math.round(itens.reduce((s, i) => s + i.qtd * i.preco, 0) * 100) / 100;
    stmts.push(env.DB.prepare(
      "INSERT INTO erp_venda (numero, cod_cli, cnpj, data, data_fat, pecas, valor, cod_prazo, atualizado_em) VALUES (?,?,?,?,?,?,?,?,datetime('now')) " +
      "ON CONFLICT(numero) DO UPDATE SET cod_cli=excluded.cod_cli, cnpj=excluded.cnpj, data=excluded.data, data_fat=excluded.data_fat, pecas=excluded.pecas, valor=excluded.valor, cod_prazo=excluded.cod_prazo, atualizado_em=datetime('now')"
    ).bind(numero, t(p.cod_cli, 20), soDig(p.cnpj).slice(0, 14), data(p.data), data(p.data_fat), pecas, valor, t(p.cod_prazo, 10)));
    itens.forEach((i, seq) => stmts.push(env.DB.prepare("INSERT INTO erp_venda_item (numero, seq, ref, produto, tamanho, qtd, preco) VALUES (?,?,?,?,?,?,?)")
      .bind(numero, seq, t(i.ref, 40), t(i.produto), t(i.tamanho, 20), i.qtd, i.preco)));
    gravados++;
  }
  const marca = (chave: string) => env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES (?, datetime('now'), datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')").bind(chave);
  stmts.push(marca("historico_vendas_em"));
  if (completo) stmts.push(marca("historico_vendas_completo")); // só marca como completo depois que todos os lotes entraram
  for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80));
  return { gravados, removidos };
}
// Prazos da classificação, ajustados pelo administrador (tabela config).
export async function salvarRegrasCarteira(env: Env, r: Partial<Regras>): Promise<Regras | null> {
  const campos: [string, number, number, number][] = [["carteira_dias_recente", Number(r.diasRecente), 1, 3650], ["carteira_meses_janela", Number(r.mesesJanela), 1, 120], ["carteira_min_recorrente", Number(r.minRecorrente), 2, 100]];
  if (campos.some(([, v, min, max]) => !Number.isInteger(v) || v < min || v > max)) return null;
  await env.DB.batch(campos.map(([chave, v]) => env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES (?,?,datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')").bind(chave, String(v))));
  return regrasCarteira(env);
}

export async function situacaoHistorico(env: Env) {
  const t = await env.DB.prepare("SELECT COUNT(*) AS pedidos, COUNT(DISTINCT cod_cli) AS clientes, MIN(data) AS de, MAX(data) AS ate, ROUND(SUM(valor),2) AS valor, SUM(CASE WHEN COALESCE(data_fat,'')<>'' THEN 1 ELSE 0 END) AS com_data_faturamento FROM erp_venda").first().catch(() => null);
  const vazio = !Number((t as { pedidos?: number } | null)?.pedidos || 0);
  return { completo_em: vazio ? "" : await config(env, "historico_vendas_completo"), atualizado_em: await config(env, "historico_vendas_em"), ...(t || {}) };
}
