// VISIBILIDADE COMERCIAL do produto nos catálogos EXTERNOS (cliente e representante).
// Tabela LOCAL produto_visibilidade (a sincronização com o Syntech nunca escreve nela). Quem NÃO está na
// tabela é 'publico'. 'exclusivo' / 'private_label' / 'interno' somem do catálogo, dos preços, do estoque
// e NÃO podem ser pedidos nem por chamada direta à API (o filtro mora na geração do catálogo, que alimenta tudo).
import type { Env } from "./index";

const baseDe = (ref: string) => String(ref || "").toLowerCase().replace(/[a-z]+$/, "") || String(ref || "").toLowerCase();

export async function refsOcultos(env: Env): Promise<Set<string>> {
  const rows = (await env.DB.prepare("SELECT ref FROM produto_visibilidade WHERE visibilidade <> 'publico'")
    .all<{ ref: string }>().catch(() => ({ results: [] as { ref: string }[] }))).results || [];
  return new Set(rows.map((r) => String(r.ref || "").trim().toLowerCase()).filter(Boolean));
}
// Oculta se o código completo OU o código-pai (sem a letra final: 8019 de 8019A/8019C) estiver marcado.
export function refOculta(set: Set<string>, ref: string): boolean {
  if (!set.size) return false;
  const r = String(ref || "").trim().toLowerCase();
  return set.has(r) || set.has(baseDe(r));
}
