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

export async function refsOcultos(env: Env): Promise<Set<string>> {
  const rows = (await env.DB.prepare("SELECT ref FROM produto_visibilidade WHERE visibilidade <> 'publico'")
    .all<{ ref: string }>().catch(() => ({ results: [] as { ref: string }[] }))).results || [];
  const auto = (await env.DB.prepare("SELECT ref FROM erp_produtos WHERE " + SQL_EXCLUSIVO_AUTO)
    .all<{ ref: string }>().catch(() => ({ results: [] as { ref: string }[] }))).results || [];
  return new Set([...rows, ...auto].map((r) => String(r.ref || "").trim().toLowerCase()).filter(Boolean));
}
// Oculta se o código completo OU o código-pai (sem a letra final: 8019 de 8019A/8019C) estiver marcado.
export function refOculta(set: Set<string>, ref: string): boolean {
  if (!set.size) return false;
  const r = String(ref || "").trim().toLowerCase();
  return set.has(r) || set.has(baseDe(r));
}
