// VISIBILIDADE COMERCIAL do produto nos catálogos EXTERNOS (cliente e representante).
// Tabela LOCAL produto_visibilidade (a sincronização com o Syntech nunca escreve nela). Quem NÃO está na
// tabela é 'publico'. 'exclusivo' / 'private_label' / 'interno' somem do catálogo, dos preços, do estoque
// e NÃO podem ser pedidos nem por chamada direta à API (o filtro mora na geração do catálogo, que alimenta tudo).
import type { Env } from "./index";

const baseDe = (ref: string) => String(ref || "").toLowerCase().replace(/[a-z]+$/, "") || String(ref || "").toLowerCase();

// REGRA AUTOMÁTICA (vem do Syntech, sem ninguém marcar): produto com Classificação EXCLUSIVO, ou do grupo de cliente
// exclusivo (ARTELASSE), é exclusivo — some dos catálogos externos. Só LÊ erp_produtos (espelho do Syntech).
export const SQL_EXCLUSIVO_AUTO = "UPPER(TRIM(COALESCE(classe,''))) = 'EXCLUSIVO' OR UPPER(TRIM(COALESCE(grupo,''))) = 'ARTELASSE'";
export const MOTIVO_EXCLUSIVO_AUTO = "Automático (Syntech): Classificação EXCLUSIVO ou grupo ARTELASSE";

// PRODUTO NOVO AGUARDANDO CONFIGURAÇÃO: código do Syntech que ainda não foi liberado pelo Master (tabela
// catalogo_liberado_ref; a migração 0249 liberou tudo o que já existia). Só vale com a chave
// catalogo_aguardando_ativo=1 e se a lista de liberados NÃO está vazia (trava: lista vazia nunca esconde tudo).
export async function refsAguardando(env: Env): Promise<string[]> {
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

export async function refsOcultos(env: Env): Promise<Set<string>> {
  const rows = (await env.DB.prepare("SELECT ref FROM produto_visibilidade WHERE visibilidade <> 'publico'")
    .all<{ ref: string }>().catch(() => ({ results: [] as { ref: string }[] }))).results || [];
  const auto = (await env.DB.prepare("SELECT ref FROM erp_produtos WHERE " + SQL_EXCLUSIVO_AUTO)
    .all<{ ref: string }>().catch(() => ({ results: [] as { ref: string }[] }))).results || [];
  const aguardando = await refsAguardando(env);
  return new Set([...[...rows, ...auto].map((r) => String(r.ref || "").trim().toLowerCase()).filter(Boolean), ...aguardando]);
}
// Oculta se o código completo OU o código-pai (sem a letra final: 8019 de 8019A/8019C) estiver marcado.
export function refOculta(set: Set<string>, ref: string): boolean {
  if (!set.size) return false;
  const r = String(ref || "").trim().toLowerCase();
  return set.has(r) || set.has(baseDe(r));
}
