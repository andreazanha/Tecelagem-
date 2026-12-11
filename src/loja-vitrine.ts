// VITRINE DO CATÁLOGO NOVO: o que a página inicial mostra e como é cada página de categoria. Guardado em
// config.loja_vitrine (um texto só). As categorias automáticas continuam vindo do Syntech (mesma divisão que a loja
// usa em SECOES); as extras são as de catalogo_categoria. A loja atual não lê isto: vale para a loja nova.
// Nada aqui toca em produto, preço, estoque ou visibilidade.
import type { Env } from "./index";
import { grupoDoCodigo, chaveGrupo } from "./catalogo-grupos";

export const SECOES_INICIO = ["banner", "categorias", "lancamentos", "pronta", "destaques", "colecoes"] as const;
export const CATEGORIAS_SYNTECH: [string, string][] = [["pe", "Pronta Entrega"], ["polisoft", "Linha Polisoft"], ["soft", "Linha Soft"], ["natal", "Natal"], ["el", "Edição Limitada"], ["outros", "Outros"]];

export type SecaoInicio = { key: string; ligada: boolean; produtos: string[] };
export type Destino = { tipo: "nenhum" | "produto" | "categoria" | "link"; valor: string };
export type PaginaCategoria = {
  key: string; visivel: boolean; banner: string; bannerMobile: string; titulo: string; descricao: string;
  botao: string; destino: Destino; manual: boolean; ordem: string[]; incluir: string[];
};
export type Vitrine = { inicio: SecaoInicio[]; categorias: PaginaCategoria[] };
export type ProdutoVitrine = { id: string; nome: string; foto: string; categorias: string[] };
export type CategoriaInfo = { key: string; nome: string; extra: boolean };

type ProdDoc = { id?: string; nome?: string; foto?: string; linha?: string; pronta_entrega?: boolean; _edicao_limitada?: boolean };

export const paginaPadrao = (key: string): PaginaCategoria =>
  ({ key, visivel: true, banner: "", bannerMobile: "", titulo: "", descricao: "", botao: "", destino: { tipo: "nenhum", valor: "" }, manual: false, ordem: [], incluir: [] });

function categoriaSyntech(p: ProdDoc): string {
  if (p._edicao_limitada) return "el";
  if (p.pronta_entrega) return "pe";
  return p.linha === "polisoft" || p.linha === "soft" || p.linha === "natal" ? p.linha : "outros";
}

// Categorias que existem hoje e os produtos PÚBLICOS (doc gerado sem exclusivos nem produtos aguardando).
export async function catalogoDaVitrine(env: Env, doc: Record<string, unknown>, modeloDe: (id: string) => string): Promise<{ categorias: CategoriaInfo[]; produtos: ProdutoVitrine[] }> {
  const el = doc.edicao_limitada as { produtos?: ProdDoc[] } | undefined;
  const lista = [...((doc.produtos as ProdDoc[]) || []), ...((el?.produtos || []).map((p) => ({ ...p, _edicao_limitada: true })))];
  const extras = (await env.DB.prepare("SELECT id, nome FROM catalogo_categoria WHERE ativa=1 ORDER BY ordem, nome").all<{ id: number; nome: string }>()).results || [];
  const doModelo = new Map<string, number>();
  for (const r of (await env.DB.prepare("SELECT modelo, categoria_id FROM catalogo_modelo WHERE categoria_id IS NOT NULL").all<{ modelo: string; categoria_id: number }>()).results || []) doModelo.set(String(r.modelo), r.categoria_id);
  const porGrupo = new Map<string, number | null>();
  for (const r of (await env.DB.prepare("SELECT grupo, modelo, categoria_id FROM catalogo_modelo_grupo").all<{ grupo: string; modelo: string; categoria_id: number | null }>().catch(() => ({ results: [] as { grupo: string; modelo: string; categoria_id: number | null }[] }))).results || []) porGrupo.set(chaveGrupo(r.grupo, r.modelo), r.categoria_id);
  const vistos = new Set<string>();
  const produtos: ProdutoVitrine[] = [];
  for (const p of lista) {
    const id = String(p.id || "");
    if (!id || vistos.has(id)) continue;
    vistos.add(id);
    const cats = [categoriaSyntech(p)];
    const modelo = modeloDe(id);
    const doGrupo = porGrupo.get(chaveGrupo(p._edicao_limitada ? "ed" : grupoDoCodigo(id), modelo));
    const extra = doGrupo !== undefined ? doGrupo ?? undefined : doModelo.get(modelo);
    if (extra) cats.push("c" + extra);
    produtos.push({ id, nome: String(p.nome || id), foto: String(p.foto || ""), categorias: cats });
  }
  produtos.sort((a, b) => a.nome.localeCompare(b.nome, "pt"));
  return {
    categorias: [...CATEGORIAS_SYNTECH.map(([key, nome]) => ({ key, nome, extra: false })), ...extras.map((c) => ({ key: "c" + c.id, nome: c.nome, extra: true }))],
    produtos,
  };
}

const texto = (v: unknown, max: number) => String(v ?? "").replace(/[<>]/g, "").trim().slice(0, max);
const ids = (v: unknown, max: number) => [...new Set((Array.isArray(v) ? v : []).map((x) => texto(x, 80)).filter(Boolean))].slice(0, max);
const endereco = (v: unknown) => { const u = String(v ?? "").trim(); return u.length <= 600 && /^https?:\/\/[^\s"'<>\\]+$/i.test(u) ? u : ""; };

// Normaliza qualquer entrada (salva ou vinda da tela): completa o que falta e descarta o que é inválido.
export function normalizar(bruto: unknown): Vitrine {
  const b = (bruto && typeof bruto === "object" ? bruto : {}) as { inicio?: unknown; categorias?: unknown };
  const inicio: SecaoInicio[] = [];
  for (const x of (Array.isArray(b.inicio) ? b.inicio : []) as Record<string, unknown>[]) {
    const key = String(x?.key || "");
    if ((SECOES_INICIO as readonly string[]).includes(key) && !inicio.some((s) => s.key === key)) inicio.push({ key, ligada: !!x.ligada, produtos: ids(x.produtos, 60) });
  }
  for (const key of SECOES_INICIO) if (!inicio.some((s) => s.key === key)) inicio.push({ key, ligada: key !== "colecoes", produtos: [] });
  const categorias: PaginaCategoria[] = [];
  for (const x of ((Array.isArray(b.categorias) ? b.categorias : []) as Record<string, unknown>[]).slice(0, 80)) {
    const key = String(x?.key || "");
    if (!/^(pe|polisoft|soft|natal|el|outros|c\d{1,9})$/.test(key) || categorias.some((c) => c.key === key)) continue;
    const d = (x.destino || {}) as { tipo?: unknown; valor?: unknown };
    const tipo = d.tipo === "produto" || d.tipo === "categoria" || d.tipo === "link" ? d.tipo : "nenhum";
    const valor = tipo === "link" ? endereco(d.valor) : tipo === "nenhum" ? "" : texto(d.valor, 80);
    categorias.push({
      key, visivel: x.visivel !== false, banner: endereco(x.banner), bannerMobile: endereco(x.bannerMobile),
      titulo: texto(x.titulo, 120), descricao: texto(x.descricao, 600), botao: texto(x.botao, 40),
      destino: { tipo: valor ? tipo : "nenhum", valor }, manual: !!x.manual, ordem: ids(x.ordem, 300), incluir: ids(x.incluir, 300),
    });
  }
  return { inicio, categorias };
}

// Junta o salvo com as categorias que existem hoje: mantém a ordem salva, acrescenta as novas no fim.
export function completar(v: Vitrine, cats: CategoriaInfo[]): Vitrine {
  const existe = new Set(cats.map((c) => c.key));
  const categorias = v.categorias.filter((c) => existe.has(c.key));
  for (const c of cats) if (!categorias.some((x) => x.key === c.key)) categorias.push(paginaPadrao(c.key));
  return { inicio: v.inicio, categorias };
}

export async function lerVitrine(env: Env): Promise<Vitrine> {
  const r = await env.DB.prepare("SELECT valor FROM config WHERE chave='loja_vitrine'").first<{ valor: string | null }>();
  let j: unknown = null;
  try { j = r?.valor ? JSON.parse(r.valor) : null; } catch { j = null; }
  return normalizar(j);
}
export async function salvarVitrine(env: Env, bruto: unknown): Promise<Vitrine> {
  const v = normalizar(bruto);
  await env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES ('loja_vitrine', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')").bind(JSON.stringify(v)).run();
  return v;
}

// O que a loja nova recebe junto com os produtos: seções da página inicial, páginas de categoria e as categorias criadas no painel.
// COLEÇÕES do catálogo (página Coleções da Gestão): só aparecem as ATIVAS e PUBLICADAS. Rascunho e "futura" nunca aparecem, mesmo
// com a data marcada: a data é só lembrete, quem publica é o Master mudando o estado para Publicada. Cada grupo (Normal, ED, KT,
// CL, PE) tem a sua coleção por modelo; um produto que o público não pode ver nunca entra (a lista parte do doc já filtrado).
export async function colecoesDaLoja(env: Env, doc: Record<string, unknown>, modeloDe: (id: string) => string): Promise<{ colecoes: { key: string; nome: string; descricao: string; imagem: string }[]; de: Record<string, string> }> {
  const cols = (await env.DB.prepare("SELECT id, nome, descricao, imagem FROM catalogo_colecao WHERE ativa=1 AND estado='publicada' ORDER BY ordem, nome").all<{ id: number; nome: string; descricao: string | null; imagem: string | null }>().catch(() => ({ results: [] as { id: number; nome: string; descricao: string | null; imagem: string | null }[] }))).results || [];
  if (!cols.length) return { colecoes: [], de: {} };
  const legado = new Map<string, number>();
  for (const r of (await env.DB.prepare("SELECT modelo, colecao_id FROM catalogo_modelo WHERE colecao_id IS NOT NULL").all<{ modelo: string; colecao_id: number }>().catch(() => ({ results: [] as { modelo: string; colecao_id: number }[] }))).results || []) legado.set(String(r.modelo), r.colecao_id);
  const porGrupo = new Map<string, number | null>();
  for (const r of (await env.DB.prepare("SELECT grupo, modelo, colecao_id FROM catalogo_modelo_grupo").all<{ grupo: string; modelo: string; colecao_id: number | null }>().catch(() => ({ results: [] as { grupo: string; modelo: string; colecao_id: number | null }[] }))).results || []) porGrupo.set(chaveGrupo(r.grupo, r.modelo), r.colecao_id);
  const el = doc.edicao_limitada as { produtos?: ProdDoc[] } | undefined;
  const lista = [...((doc.produtos as ProdDoc[]) || []).map((p) => ({ p, ed: false })), ...((el?.produtos || []).map((p) => ({ p, ed: true })))];
  const ativas = new Set(cols.map((c) => c.id));
  const de: Record<string, string> = {};
  for (const { p, ed } of lista) {
    const id = String(p.id || ""); if (!id || de[id]) continue;
    const modelo = modeloDe(id);
    const doGrupo = porGrupo.get(chaveGrupo(ed ? "ed" : grupoDoCodigo(id), modelo));
    const col = doGrupo !== undefined ? doGrupo : legado.get(modelo);
    if (col && ativas.has(col)) de[id] = "k" + col;
  }
  const usadas = new Set(Object.values(de));
  return { colecoes: cols.filter((c) => usadas.has("k" + c.id)).map((c) => ({ key: "k" + c.id, nome: c.nome, descricao: c.descricao || "", imagem: c.imagem || "" })), de };
}

export async function vitrineDaLoja(env: Env, doc: Record<string, unknown>, modeloDe: (id: string) => string) {
  const { categorias: nomes, produtos } = await catalogoDaVitrine(env, doc, modeloDe);
  const col = await colecoesDaLoja(env, doc, modeloDe);
  const v = completar(await lerVitrine(env), nomes);
  const de: Record<string, string[]> = {};
  for (const p of produtos) { const extras = p.categorias.filter((k) => /^c\d+$/.test(k)); if (col.de[p.id]) extras.push(col.de[p.id]); if (extras.length) de[p.id] = extras; }
  return { inicio: v.inicio, categorias: v.categorias, nomes, de, colecoes: col.colecoes };
}
