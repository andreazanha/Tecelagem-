// REGRA ÚNICA de medida e de nome de produto/kit (padrão: tipo + medida; kit = peça principal + capas/almofadas).
// Tudo sai do cadastro do Syntech (erp_produtos / erp_kit_receita). Nenhuma tela deve inventar a sua versão.
// Só funções puras (sem banco), para valer igual no servidor e nos testes.

export type TamanhoErp = { medida?: string; tamanho?: string };

const norm = (s: unknown) => String(s ?? "").trim().toUpperCase();
/** O texto é uma medida de verdade (120X180)? Código do Syntech (9EP, 2C, UN) não é. */
export const ehMedida = (s: unknown) => /\d\s*[X×]\s*\d/i.test(String(s ?? ""));

/** Medida real de cada CÓDIGO de tamanho, olhando o cadastro inteiro. Só vale quando TODOS os cadastros
 *  que informam a medida desse código concordam (o código é por produto: 2C costuma ser 55X35, mas não sempre). */
export function medidasPorCodigo(cadastros: Iterable<TamanhoErp[]>): Map<string, string> {
  const vistas = new Map<string, Set<string>>();
  for (const lista of cadastros) for (const t of lista) {
    const cod = norm(t.tamanho), med = norm(t.medida).replace(/\s+/g, "");
    if (!cod || !ehMedida(med)) continue;
    (vistas.get(cod) || vistas.set(cod, new Set()).get(cod)!).add(med);
  }
  const mapa = new Map<string, string>();
  for (const [cod, s] of vistas) if (s.size === 1) mapa.set(cod, [...s][0]);
  return mapa;
}

/** Medida de um tamanho do produto: a do próprio cadastro; se lá só tem o código, a do código no cadastro inteiro. */
export function medidaDe(tamanhosDoProduto: TamanhoErp[], codigoOuMedida: string, porCodigo?: Map<string, string>): string {
  const alvo = norm(codigoOuMedida);
  const proprio = tamanhosDoProduto.find((t) => norm(t.tamanho) === alvo || norm(t.medida) === alvo);
  const med = String(proprio?.medida ?? "").trim();
  if (ehMedida(med)) return med;
  return porCodigo?.get(alvo) || med || String(codigoOuMedida ?? "").trim();
}

/** Medida como se mostra: 70×250. */
export const mostrarMedida = (m: string) => String(m ?? "").trim().replace(/(\d)\s*[xX×]\s*(?=\d)/g, "$1×");

export type PecaDoKit = { tipo: string; medida: string; qtd: number };
export type Titulo = { titulo: string; medidas: string };

/** KIT KING / 70×250 + 2 capas 50×50. A variação (Queen, King, Manta) vem do nome do kit no Syntech. */
export function tituloKit(nomeDoKit: string, pecas: PecaDoKit[]): Titulo {
  const v = norm(nomeDoKit).match(/\b(QUEEN|KING|CASAL|MANTA)S?\b/)?.[1] || "";
  const acessorio = (p: PecaDoKit) => /^(capa|almofada)$/i.test(p.tipo);
  const medidas = [...pecas].sort((a, b) => Number(acessorio(a)) - Number(acessorio(b))).map((p) => {
    if (!acessorio(p)) return (p.qtd > 1 ? p.qtd + " × " : "") + mostrarMedida(p.medida);
    return `${p.qtd} ${p.tipo.toLowerCase()}${p.qtd > 1 ? "s" : ""} ${mostrarMedida(p.medida)}`;
  }).join(" + ");
  return { titulo: ("KIT " + v).trim(), medidas };
}

/** Letra final do código da peça: C=Capa, P=Peseira, M=Manta (almofada, A, não entra na reposição). Usada quando o nome no Syntech não diz o tipo. */
export const tipoPeloCodigo = (ref: string): string => ({ C: "Capa", P: "Peseira", M: "Manta" } as Record<string, string>)[norm(ref).match(/\d-?([PM])ST$/)?.[1] || norm(ref).match(/([A-Z])$/)?.[1] || ""] || ""; // -PST / -MST = peseira / manta SEM TASSEL

/** Kit sem composição no Syntech (Edição Limitada): "MANTA +50X50" → KIT MANTA / + 50×50. */
export function tituloKitSemReceita(resto: string): Titulo {
  const v = norm(resto).match(/\b(QUEEN|KING|CASAL|MANTA)S?\b/)?.[1] || "";
  return { titulo: ("KIT " + v).trim(), medidas: mostrarMedida(norm(resto).replace(/\b(QUEEN|KING|CASAL|MANTAS?)\b/, "").replace(/\+\s*/g, "+ ").trim()) };
}

/** CAPA AVULSA / 50×50 · PESEIRA AVULSA / 70×220 · MANTA AVULSA / 120×180. */
export function tituloAvulso(tipo: string, medida: string): Titulo {
  return { titulo: (norm(tipo) ? norm(tipo) + " " : "") + "AVULSA", medidas: mostrarMedida(medida) };
}
