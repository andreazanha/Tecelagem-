// Razão social junto do nome fantasia em TODAS as telas e PDFs.
// O cadastro do cliente (clientes.razao_social / clientes.fantasia) já vem do Syntech (cliente-cadastro.ts).
// Aqui ligamos cada pedido ao cadastro SÓ por identificador confiável (id do cliente, código do Syntech ou CNPJ)
// — nunca por semelhança de nome — e devolvemos `cliente_fantasia`, `cliente_razao`, `cliente_cod` e `cliente_doc`
// ao lado de todo `cliente_nome` das respostas da API. Não grava nada no banco.
import type { Env } from "./index";

export type CliRef = { fantasia: string; razao: string; cod: string; doc: string };
const soDig = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const t = (v: unknown) => String(v ?? "").trim();

type Mapas = { em: number; porNome: Map<string, CliRef | null>; porCod: Map<string, CliRef>; porDoc: Map<string, CliRef>; porId: Map<string, CliRef> };
let cache: Mapas | null = null;

type Linha = { id: string; nome: string | null; razao_social: string | null; fantasia: string | null; codigo_erp: string | null; cnpj: string | null };
/** Fantasia do Syntech às vezes vem como "0", "-" ou "." (campo vazio de fato): isso não é nome, não vai pra tela. */
export function fantasiaValida(v: unknown): string {
  const s = String(v ?? "").trim();
  if (s.length < 2 || /^[\s\-\u2013\u2014_.*\/\\0]+$/.test(s) || /^(n\/?a|null|undefined|nao tem|n\u00e3o tem|sem fantasia|nenhum|x+)$/i.test(s)) return "";
  return s;
}
const ref = (c: Linha): CliRef => ({ fantasia: fantasiaValida(c.fantasia), razao: t(c.razao_social), cod: t(c.codigo_erp), doc: soDig(c.cnpj) });

/** Mapas de busca (cache curto de 60 s por instância). */
export async function mapasCliente(env: Env) {
  if (cache && Date.now() - cache.em < 60_000) return cache;
  const { results: cl } = await env.DB.prepare("SELECT id, nome, razao_social, fantasia, codigo_erp, cnpj FROM clientes").all<Linha>();
  const porId = new Map<string, CliRef>(), porCod = new Map<string, CliRef>(), porDocTmp = new Map<string, CliRef | null>(), porNome = new Map<string, CliRef | null>();
  for (const c of cl) {
    const r = ref(c);
    porId.set(c.id, r);
    if (r.cod) porCod.set(r.cod, r);
    const d = r.doc;
    if (d.length >= 11) porDocTmp.set(d, porDocTmp.has(d) ? null : r);     // CNPJ repetido em 2 cadastros = ambíguo, não usa
    if (t(c.nome)) porNome.set(t(c.nome), r);                              // clientes.nome é ÚNICO: é a chave que o pedido da loja copia
  }
  // Cadastro duplicado SEM razão social (ex.: ADOMES com CNPJ sem o zero do começo) herda razão/fantasia/código do cadastro COMPLETO
  // que tem o MESMO CNPJ (13 dígitos = 14 com o zero à esquerda). Só completa o que falta; nunca troca o que já existe.
  const doc14 = (d: string) => (d.length === 13 ? "0" + d : d);
  const completos = new Map<string, CliRef>();
  for (const r of porId.values()) if (r.razao && r.doc.length >= 13) { const k = doc14(r.doc); if (!completos.has(k)) completos.set(k, r); }
  for (const r of porId.values()) {
    if (r.razao || r.doc.length < 13) continue;
    const c = completos.get(doc14(r.doc)); if (!c || c === r) continue;
    r.razao = c.razao; r.doc = c.doc; if (!r.fantasia) r.fantasia = c.fantasia; if (!r.cod) r.cod = c.cod;
  }
  // Pedido → cliente por identificador (id, código do Syntech, CNPJ). Só vale se todos os pedidos de um mesmo nome apontam pro MESMO cadastro.
  const { results: ps } = await env.DB.prepare(
    `SELECT DISTINCT cliente_nome AS nome, cliente_id AS cid, cliente_codigo AS cod, cliente_cnpj AS doc FROM pedidos
      WHERE COALESCE(cliente_nome,'')<>'' AND (COALESCE(cliente_id,'')<>'' OR COALESCE(cliente_codigo,'')<>'' OR COALESCE(cliente_cnpj,'')<>'')`
  ).all<{ nome: string; cid: string | null; cod: string | null; doc: string | null }>().catch(() => ({ results: [] as { nome: string; cid: string | null; cod: string | null; doc: string | null }[] }));
  const achados = new Map<string, Set<CliRef>>();
  for (const p of ps) {
    const d = soDig(p.doc);
    const r = (p.cid && porId.get(p.cid)) || (t(p.cod) && porCod.get(t(p.cod))) || (d.length >= 11 ? porDocTmp.get(d) : null) || null;
    if (!r) continue;
    const k = t(p.nome); if (!achados.has(k)) achados.set(k, new Set()); achados.get(k)!.add(r);
  }
  for (const [nome, set] of achados) if (set.size === 1 && !porNome.has(nome)) porNome.set(nome, [...set][0]);
  const porDoc = new Map<string, CliRef>(); for (const [d, r] of porDocTmp) if (r) porDoc.set(d, r);
  cache = { em: Date.now(), porNome, porCod, porDoc, porId };
  return cache;
}
export function limparCacheCliente() { cache = null; }

type M = Mapas;
/** Acha o cadastro do cliente de um objeto da resposta (identificador primeiro, nome exato do cadastro por último). */
function achar(o: Record<string, unknown>, m: M): CliRef | null {
  const id = t(o.cliente_id); if (id && m.porId.has(id)) return m.porId.get(id)!;
  const cod = t(o.cliente_codigo ?? o.cliente_cod ?? o.cod_cli); if (cod && m.porCod.has(cod)) return m.porCod.get(cod)!;
  const d = soDig(o.cliente_cnpj ?? o.cnpj ?? o.doc); if (d.length >= 11 && m.porDoc.has(d)) return m.porDoc.get(d)!;
  const nome = t(o.cliente_nome); return nome ? (m.porNome.get(nome) ?? null) : null;
}

/** Percorre o JSON e põe fantasia/razão ao lado de cada `cliente_nome`. Só ACRESCENTA campos. */
export function enriquecerCliente(valor: unknown, m: M, prof = 0): void {
  if (prof > 12 || valor === null || typeof valor !== "object") return;
  if (Array.isArray(valor)) { for (const x of valor) enriquecerCliente(x, m, prof + 1); return; }
  const o = valor as Record<string, unknown>;
  if (typeof o.cliente_nome !== "string" && typeof o.cliente === "string" && o.cliente && o.cliente_razao === undefined) {
    // telas que chamam o campo só de "cliente" (TV, dashboard, comercial): mesma ligação por identificador
    const r = achar({ ...o, cliente_nome: o.cliente }, m);
    if (r) { o.cliente_fantasia = r.fantasia || null; o.cliente_razao = r.razao || null; o.cliente_doc = o.cliente_doc || r.doc || null; }
  }
  if (typeof o.cliente_nome === "string" && o.cliente_nome && (!o.cliente_razao || !o.cliente_fantasia)) {
    const r = achar(o, m);
    // só completa o que faltar (a rota pode já ter trazido a razão pelo cadastro); nunca troca o que veio
    if (r) { o.cliente_fantasia = o.cliente_fantasia || r.fantasia || null; o.cliente_razao = o.cliente_razao || r.razao || null; if (o.cliente_cod === undefined) o.cliente_cod = r.cod || null; o.cliente_doc = o.cliente_doc || r.doc || null; }
  }
  for (const k of Object.keys(o)) { const v = o[k]; if (v && typeof v === "object") enriquecerCliente(v, m, prof + 1); }
}

/** Para PDFs/rotas de servidor: devolve fantasia/razão de um pedido pelo identificador. */
export async function refDoPedido(env: Env, p: { cliente_nome?: string | null; cliente_id?: string | null; cliente_codigo?: string | null; cliente_cnpj?: string | null }): Promise<CliRef | null> {
  const m = await mapasCliente(env);
  return achar(p as Record<string, unknown>, m);
}

/** Texto (WhatsApp/avisos) no padrão do sistema: razão social em destaque e a fantasia junto; faltou um ou são iguais, sai um só. */
export function partesClienteTexto(nome: string | null | undefined, r: CliRef | null): { principal: string; fantasia: string } {
  const f = r?.fantasia || t(nome), rz = r?.razao || "";
  if (!rz) return { principal: f, fantasia: "" };
  return { principal: rz, fantasia: f && f.toLowerCase() !== rz.toLowerCase() ? f : "" };
}

/** PDFs: completa fantasia/razão social do cabeçalho a partir do cadastro (só preenche o que faltar; nunca troca o nome do pedido). */
export async function comIdentCliente<T extends { cliente: string; fantasia?: string; razaoSocial?: string }>(env: Env, info: T, ped: { cliente_nome?: string | null; cliente_id?: string | null; cliente_codigo?: string | null; cliente_cnpj?: string | null } | null | undefined): Promise<T> {
  if (!ped || (info.fantasia && info.razaoSocial && (info as { cnpj?: string }).cnpj)) return info;
  const r = await refDoPedido(env, ped).catch(() => null);
  if (!r) return info;
  if (!info.fantasia && r.fantasia) info.fantasia = r.fantasia;
  if (!info.razaoSocial && r.razao) info.razaoSocial = r.razao;
  { const i = info as { cnpj?: string }; if (!i.cnpj && r.doc) i.cnpj = r.doc; }
  return info;
}
