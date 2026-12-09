// Medida do produto para o campo {tamanho} da etiqueta de COMPOSIÇÃO. Nunca imprime código de grade (2K, 8K, UN).
// Ordem: (1) o que o PEDIDO traz no item (campo tamanho, texto do kit ou medida escrita no nome do produto);
// (2) o cadastro do Syntech (código do tamanho → medida); (3) nada → null (dado faltando: aviso e bloqueio).
export type CadastroMedidas = Record<string, Record<string, string>>;
const RE_MEDIDA = /^\d[\d.,]*\s*[xX×]\s*\d[\d.,]*$/;
export const ehMedida = (s: string | null | undefined) => RE_MEDIDA.test((s || "").trim());
// "70×2.60" / "90 x 200" → "70X2,60" / "90X200" (mesmo desenho do cadastro do Syntech, vírgula decimal)
export const fmtMed = (s: string) => s.replace(/\s+/g, "").replace(/[x×]/g, "X").replace(/\./g, ",");
/** Medida escrita no nome do produto ("TRICOT PESEIRA 70X2.60 CM …"). Só vale se houver UMA medida distinta (senão é ambíguo). */
export function medidaDoNome(nome: string | null | undefined): string | null {
  const ach = [...String(nome || "").matchAll(/(\d+(?:[.,]\d+)?)\s*[xX×]\s*(\d+(?:[.,]\d+)?)(?![\d])/g)].map((m) => fmtMed(m[1] + "X" + m[2]));
  const u = [...new Set(ach)];
  return u.length === 1 ? u[0] : null;
}
/** Peças descritas no texto do kit do pedido: "1- Peseira 90×200 + 2- Almofadas 50×50 (com enchimento)". */
export function pecasDoTexto(t: string | null | undefined): { grupo: "pes" | "alm"; medida: string }[] {
  const out: { grupo: "pes" | "alm"; medida: string }[] = [];
  const re = /(\d+)\s*-\s*(Peseiras?|Mantas?|Capas?|Almofadas?)\s+(\d[\d.,]*)\s*[xX×]\s*(\d[\d.,]*)/gi; let m: RegExpExecArray | null;
  while ((m = re.exec(t || ""))) out.push({ grupo: /^(pes|man)/i.test(m[2]) ? "pes" : "alm", medida: fmtMed(m[3] + "X" + m[4]) });
  return out;
}
const grupoDe = (txt: string): "pes" | "alm" | null => /peseira|manta/i.test(txt) ? "pes" : /almofada|capa/i.test(txt) ? "alm" : null;
/** Item comum: medida do pedido → nome → cadastro. */
export function medidaItem(it: { tamanho: string | null; modelo: string; ref: string | null }, cad: CadastroMedidas): string | null {
  const t = (it.tamanho || "").trim();
  if (ehMedida(t)) return fmtMed(t);
  const doNome = medidaDoNome(it.modelo); if (doNome) return doNome;
  const c = cad[String(it.ref || "").trim().toUpperCase()]?.[t.toUpperCase()];
  return c && ehMedida(c) ? fmtMed(c) : null; // "UNICO" do cadastro não é medida
}
/** Componente de kit: mesma medida que o pedido mostra para aquele tipo de peça; senão o cadastro do componente. */
export function medidaComponente(pedidoTexto: string | null, comp: { ref: string; nome: string | null; medida: string | null }): string | null {
  const g = grupoDe((comp.nome || "") + " " + (comp.ref.endsWith("-P") ? "peseira" : comp.ref.endsWith("-A") || comp.ref.endsWith("-C") ? "almofada" : ""));
  if (g) { const u = [...new Set(pecasDoTexto(pedidoTexto).filter((p) => p.grupo === g).map((p) => p.medida))]; if (u.length === 1) return u[0]; }
  return comp.medida && ehMedida(comp.medida) ? fmtMed(comp.medida) : null;
}
