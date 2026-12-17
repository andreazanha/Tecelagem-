// VISIBILIDADE COMERCIAL do produto nos catálogos EXTERNOS (cliente e representante).
// Tabela LOCAL produto_visibilidade (a sincronização com o Syntech nunca escreve nela). Quem NÃO está na
// tabela é 'publico'. 'exclusivo' / 'private_label' / 'interno' somem do catálogo, dos preços, do estoque
// e NÃO podem ser pedidos nem por chamada direta à API (o filtro mora na geração do catálogo, que alimenta tudo).
import type { Env } from "./index";
import { refsEsgotados } from "./catalogo-regras";

// Código AVULSO (prefixo fora do padrão, ex.: CL1090-C): cada código é um produto; a letra final NÃO junta com outro.
export const codigoAvulso = (ref: string): boolean => !/^(ED|KT|PE|KC|KA|QC|QA|MC|MA)?\d/i.test(String(ref || "").trim());
const baseDe = (ref: string) => codigoAvulso(ref) ? String(ref || "").trim().toLowerCase() : (String(ref || "").toLowerCase().replace(/[a-z]+$/, "") || String(ref || "").toLowerCase());

// REGRA AUTOMÁTICA (vem do Syntech, sem ninguém marcar): produto com Classificação EXCLUSIVO, ou do grupo de cliente
// exclusivo (ARTELASSE), é exclusivo — some dos catálogos externos. Só LÊ erp_produtos (espelho do Syntech).
export const SQL_EXCLUSIVO_AUTO = "UPPER(TRIM(COALESCE(classe,''))) = 'EXCLUSIVO' OR UPPER(TRIM(COALESCE(grupo,''))) = 'ARTELASSE'";
export const MOTIVO_EXCLUSIVO_AUTO = "Automático (Syntech): Classificação EXCLUSIVO ou grupo ARTELASSE";

// PRODUTO NOVO AGUARDANDO CONFIGURAÇÃO: código do Syntech que ainda não foi liberado pelo Master (tabela
// catalogo_liberado_ref; a migração 0249 liberou tudo o que já existia). Só vale com a chave
// catalogo_aguardando_ativo=1 e se a lista de liberados NÃO está vazia (trava: lista vazia nunca esconde tudo).
// MEDIDA DA DESCRIÇÃO: produtos exclusivos / private label (ex.: CL1090-C) não têm tamanho no cadastro do Syntech; a medida está na
// DESCRIÇÃO de cada código ("TRICOT ALM 30X50 CM …", "… 30 CM X 50 CM", "70X2,60 CM", "1,20X1,80"). Devolve "30X50" / "70X2,60" /
// "1,20X1,80", ou "" se não achar com segurança (aí quem chama usa a própria descrição). Só LÊ texto; nada é gravado.
export function medidaDaDescricao(desc: string): string {
  const num = "(\\d{1,3}(?:[.,]\\d{1,2})?)";
  const re = new RegExp(num + "\\s*(?:CM|M)?\\s*[X×]\\s*" + num + "\\s*(?:CM|M)?(?![0-9])");
  const m = String(desc || "").toUpperCase().match(re);
  return m ? m[1] + "X" + m[2] : "";
}
// Tamanho vazio ou genérico ("tam", "tamanho", "-") não identifica o produto. "UNICO"/"UN" são tamanhos válidos (kits).
export const medidaGenerica = (m: unknown): boolean => /^(|tam|tamanho|t|-|n\/?a|\.+)$/i.test(String(m ?? "").trim());
// O que mostrar como tamanho quando o cadastro não tem um válido: a medida da descrição; senão a própria descrição original.
export const rotuloSemTamanho = (desc: string): string => medidaDaDescricao(desc) || String(desc || "").trim();

export const foraPadrao = (ref: string): boolean => /\s/.test(String(ref || ""));

// MODELO = número do modelo no código do Syntech (1092A / ED1092-A / KC1092-1 → "1092"). Mesmo vínculo da Gestão.
export const modeloDe = (ref: string): string => {
  const r = String(ref || "").trim();
  if (/\s/.test(String(ref || ""))) return "fora:" + r.toLowerCase();
  if (codigoAvulso(r)) return r.toLowerCase();
  const m = r.match(/^[A-Za-z]{0,2}(\d{3,6})/);
  return m ? m[1] : r.toLowerCase();
};

// AGRUPAMENTO MANUAL (tabela catalogo_agrupa): código-pai → modelo escolhido pela Master.
export type Agrupa = Map<string, { modelo: string; nome: string }>;
export const baseDoRef = (ref: string): string => codigoAvulso(ref) ? String(ref || "").trim().toLowerCase() : (String(ref || "").trim().toLowerCase().replace(/[a-z]+$/, "") || String(ref || "").trim().toLowerCase());
export async function carregarAgrupa(env: Env): Promise<Agrupa> {
  const rows = (await env.DB.prepare("SELECT base, modelo, nome FROM catalogo_agrupa").all<{ base: string; modelo: string; nome: string | null }>().catch(() => ({ results: [] as { base: string; modelo: string; nome: string | null }[] }))).results || [];
  return new Map(rows.map((r) => [String(r.base).toLowerCase(), { modelo: String(r.modelo), nome: String(r.nome || "") }]));
}
// Modelo de um código considerando o agrupamento manual (senão, o número do modelo no código).
export const modeloCom = (agr: Agrupa, ref: string): string => agr.get(baseDoRef(ref))?.modelo ?? modeloDe(ref);

// CATÁLOGO INTERNO: exclusivo / private label só podem ser vendidos para cliente AUTORIZADO (catalogo_restricao_cliente).
// Uso interno NÃO restringe cliente. Devolve a mensagem de bloqueio (ou "" se tudo certo).
export async function bloqueioExclusivoCliente(env: Env, clienteId: string, refs: string[]): Promise<string> {
  const marcas = (await env.DB.prepare("SELECT ref FROM produto_visibilidade WHERE visibilidade IN ('exclusivo','private_label')").all<{ ref: string }>().catch(() => ({ results: [] as { ref: string }[] }))).results || [];
  const auto = (await env.DB.prepare("SELECT ref FROM erp_produtos WHERE " + SQL_EXCLUSIVO_AUTO).all<{ ref: string }>().catch(() => ({ results: [] as { ref: string }[] }))).results || [];
  const restritos = new Set([...marcas, ...auto].map((r) => String(r.ref || "").trim().toLowerCase()).filter(Boolean));
  if (!restritos.size) return "";
  const nomes = new Map<string, string>();
  const modelos = new Set<string>();
  const agr = await carregarAgrupa(env);
  for (const ref of refs) {
    if (!refOculta(restritos, ref)) continue;
    const m = modeloCom(agr, ref);
    modelos.add(m);
    if (!nomes.has(m)) nomes.set(m, String(ref));
  }
  if (!modelos.size) return "";
  const ok = (await env.DB.prepare("SELECT modelo FROM catalogo_restricao_cliente WHERE cliente_id = ?").bind(clienteId).all<{ modelo: string }>().catch(() => ({ results: [] as { modelo: string }[] }))).results || [];
  const autorizados = new Set(ok.map((r) => String(r.modelo)));
  const faltam = [...modelos].filter((m) => !autorizados.has(m));
  return faltam.length ? "Produto exclusivo: este cliente não está autorizado a comprar " + faltam.map((m) => nomes.get(m) || m).join(", ") + ". Cadastre o cliente autorizado na Gestão de Catálogos." : "";
}

// EDIÇÃO LIMITADA (código ED + número): o Master decide quando entra. ED que não está em catalogo_liberado_ref fica
// escondido SEMPRE (independe da chave de "produto novo aguardando"). Programados entram sozinhos na hora marcada.
export async function promoverEdAgendados(env: Env): Promise<void> {
  try {
    const due = (await env.DB.prepare("SELECT ref, por FROM catalogo_ed WHERE estado='programado' AND entra_em IS NOT NULL AND entra_em <= datetime('now')").all<{ ref: string; por: string | null }>()).results || [];
    if (!due.length) return;
    const stm = [];
    for (const d of due) {
      stm.push(env.DB.prepare("INSERT OR IGNORE INTO catalogo_liberado_ref (ref, liberado_em, liberado_por) VALUES (?, datetime('now'), ?)").bind(d.ref, "agenda: " + (d.por || "master")));
      stm.push(env.DB.prepare("UPDATE catalogo_ed SET estado='publicado', em=datetime('now') WHERE ref=? AND estado='programado'").bind(d.ref));
    }
    for (let i = 0; i < stm.length; i += 90) await env.DB.batch(stm.slice(i, i + 90));
  } catch { /* tabela ainda não criada */ }
}
async function refsEdEscondidas(env: Env): Promise<string[]> {
  try {
    await promoverEdAgendados(env);
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM catalogo_liberado_ref").first<{ n: number }>();
    if (!n || !(Number(n.n) > 0)) return []; // trava: lista vazia nunca esconde tudo
    const rows = (await env.DB.prepare("SELECT ref FROM erp_produtos WHERE UPPER(TRIM(COALESCE(ref,''))) GLOB 'ED[0-9]*' AND ref NOT IN (SELECT ref FROM catalogo_liberado_ref)").all<{ ref: string }>()).results || [];
    return rows.map((r) => String(r.ref || "").trim().toLowerCase()).filter(Boolean);
  } catch { return []; }
}

export async function refsAguardando(env: Env): Promise<string[]> {
  const ed = await refsEdEscondidas(env);
  return [...new Set([...ed, ...(await refsNovosAguardando(env))])];
}

async function refsNovosAguardando(env: Env): Promise<string[]> {
  try {
    const ativo = await env.DB.prepare("SELECT valor FROM config WHERE chave='catalogo_aguardando_ativo'").first<{ valor: string | null }>();
    if (String(ativo?.valor || "") !== "1") return [];
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM catalogo_liberado_ref").first<{ n: number }>();
    if (!n || !(Number(n.n) > 0)) return [];
    const rows = (await env.DB.prepare("SELECT ref FROM erp_produtos WHERE ref IS NOT NULL AND ref <> '' AND ref NOT IN (SELECT ref FROM catalogo_liberado_ref)")
      .all<{ ref: string }>()).results || [];
    return rows.map((r) => String(r.ref || "").trim().toLowerCase()).filter(Boolean);
  } catch { return []; }
}

// CATÁLOGO COMPLETO (Equipe e representante autorizado a ver exclusivos): enxerga os restritos, mas NÃO o que está
// AGUARDANDO liberação (regra do André: aguardando não aparece em catálogo nenhum). Código restrito não conta como
// "aguardando": ele não tem botão de liberar e continua visível para quem pode ver exclusivos.
export async function refsAguardandoNoCompleto(env: Env): Promise<Set<string>> {
  const aguardando = await refsAguardando(env);
  if (!aguardando.length) return new Set();
  const marcas = (await env.DB.prepare("SELECT ref FROM produto_visibilidade WHERE visibilidade <> 'publico'").all<{ ref: string }>().catch(() => ({ results: [] as { ref: string }[] }))).results || [];
  const auto = (await env.DB.prepare("SELECT ref FROM erp_produtos WHERE " + SQL_EXCLUSIVO_AUTO).all<{ ref: string }>().catch(() => ({ results: [] as { ref: string }[] }))).results || [];
  const restritos = new Set([...marcas, ...auto].map((r) => String(r.ref || "").trim().toLowerCase()).filter(Boolean));
  return new Set(aguardando.filter((r) => !refOculta(restritos, r)));
}

export async function refsOcultos(env: Env, excluirPedido = ""): Promise<Set<string>> {
  const rows = (await env.DB.prepare("SELECT ref FROM produto_visibilidade WHERE visibilidade <> 'publico'")
    .all<{ ref: string }>().catch(() => ({ results: [] as { ref: string }[] }))).results || [];
  const auto = (await env.DB.prepare("SELECT ref FROM erp_produtos WHERE " + SQL_EXCLUSIVO_AUTO)
    .all<{ ref: string }>().catch(() => ({ results: [] as { ref: string }[] }))).results || [];
  const aguardando = await refsAguardando(env);
  return new Set([...[...rows, ...auto].map((r) => String(r.ref || "").trim().toLowerCase()).filter(Boolean), ...aguardando, ...(await refsEsgotados(env, excluirPedido))]); // fora de linha só some quando zera o estoque
}
// Oculta se o código completo OU o código-pai (sem a letra final: 8019 de 8019A/8019C) estiver marcado.
export function refOculta(set: Set<string>, ref: string): boolean {
  if (!set.size) return false;
  const r = String(ref || "").trim().toLowerCase();
  return set.has(r) || set.has(baseDe(r));
}
