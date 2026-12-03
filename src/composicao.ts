// COMPOSIÇÃO DOS FIOS — fonte ÚNICA: o cadastro do produto no Syntech (a ponte importa PRODUTOS.COMPOSICAO, só leitura).
// Nada é digitado aqui. Este arquivo só (1) corrige a GRAFIA para exibição e (2) decide o que é "a definir".
// O texto do Syntech NUNCA é alterado; a correção vale só na exibição do nosso sistema.

export const COMPOSICAO_A_DEFINIR = "A definir";

// Correções de grafia conhecidas (o que está errado no Syntech) → exibição correta.
const GRAFIA: [RegExp, string][] = [
  [/ACRIL[IÍ]CO/gi, "ACRÍLICO"],
  [/POLIESTER/gi, "POLIÉSTER"],
  [/ALGODAO/gi, "ALGODÃO"],
];

// "100% POLIÉSTER" → "100% Poliéster". Devolve "" quando não há composição real (vazio ou "DIVERSOS").
export function formatarComposicao(raw?: string | null): string {
  let s = String(raw == null ? "" : raw).replace(/\s+/g, " ").trim();
  if (!s) return "";
  for (const [re, ok] of GRAFIA) s = s.replace(re, ok);
  if (/\bdiversos\b/i.test(s)) return ""; // "100% DIVERSOS" não é uma composição: fica "a definir" (nunca suposição)
  return s.toLowerCase().replace(/(^|[\s/])([a-zà-ú])/g, (_m, a: string, b: string) => a + b.toUpperCase());
}

// Texto para PDF/catálogo: a composição formatada ou "A definir".
export function composicaoOuADefinir(raw?: string | null): string {
  return formatarComposicao(raw) || COMPOSICAO_A_DEFINIR;
}

export interface ComposRow { nome?: string | null; ref: string; composicao: string | null }

// Lê a composição por CÓDIGO (ref) do espelho do Syntech. Mapa: ref em maiúsculas sem espaços → texto bruto do Syntech.
export async function carregarComposicoes(env: { DB: D1Database }): Promise<ComposRow[]> {
  try {
    const { results } = await env.DB.prepare("SELECT ref, composicao, nome FROM erp_produtos WHERE (composicao IS NOT NULL AND TRIM(composicao) <> '') OR UPPER(COALESCE(nome,'')) LIKE '%TASSEL%'").all<ComposRow>();
    return results || [];
  } catch { return []; }
}
