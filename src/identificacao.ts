// REGRA ÚNICA de identificação de produto e peça (proposta V3). Toda tela, PDF e etiqueta usa ESTA resposta.
// Funções puras (sem banco): valem igual no servidor, na tela e nos testes. Nenhum código é renomeado ou criado.
import { mostrarMedida } from "./nomes-produto";

export type Classe = "kit" | "pe" | "ed" | "cl" | "encomenda" | "kit_pai" | "legado" | "desconhecido";

const norm = (s: unknown) => String(s ?? "").trim().toUpperCase();

/** Peça de estoque pronto (limitada ao saldo): kit (KT), pronta entrega (PE) e Edição Limitada (ED). O resto é sob encomenda. */
export const ehEstoque = (ref: unknown): boolean => /^(KT|PE|ED)\d/.test(norm(ref));

/** Classe operacional, só pelo código. */
export function classe(ref: unknown): Classe {
  const r = norm(ref);
  // código pai de kit (inclui os de Edição Limitada, ED1092-KC01): só controle interno
  if (/^(KC|KA|QC|QA|MC|MA)\d/.test(r) || /^ED\d+-(KC|KA|QC|QA|MC|MA)\d*$/.test(r)) return "kit_pai";
  if (/^KT\d/.test(r)) return "kit";
  if (/^PE\d/.test(r)) return "pe";
  if (/^ED\d/.test(r)) return "ed";
  if (/^CL\d/.test(r)) return "cl";
  if (/^(OC|OT|OM|OP)\d/.test(r) || /^\d+$/.test(r)) return "legado";
  if (/^\d+[A-Z]$/.test(r)) return "encomenda";
  return "desconhecido";
}

/** Código que pode aparecer em tela, etiqueta e documento. O código pai de kit nunca sai daqui. */
export const codigoVisivel = (ref: unknown): string => (classe(ref) === "kit_pai" ? "" : norm(ref));

/** Código REAL de uma peça: o do componente (peça de kit) ou o do próprio item (avulsa).
 *  Peça de kit sem o componente gravado não tem código: nunca se usa o do kit no lugar. */
export function codigoDaPeca(u: { ref?: string | null; grupo?: number | null; componente_ref?: string | null }): string {
  if (u.componente_ref) return codigoVisivel(u.componente_ref);
  return u.grupo == null ? codigoVisivel(u.ref) : "";
}

/** Tipo pela letra final do código do Syntech: P=Peseira, M=Manta, C=Capa, A=Almofada (com enchimento). */
export function tipoDoCodigo(ref: unknown): string {
  if (classe(ref) === "kit_pai") return "";
  const l = norm(ref).match(/\d-?(PST|MST|[PMCA])$/)?.[1];
  return l ? { P: "Peseira", PST: "Peseira", MST: "Manta", M: "Manta", C: "Capa", A: "Almofada" }[l as "P" | "PST" | "MST" | "M" | "C" | "A"] : "";
}

/** Tipo escrito no nome do cadastro (palavra inteira). Nunca se usa o nome do KIT para isso. */
export function tipoDoNome(nome: unknown): string {
  const m = norm(nome).match(/(?:^|[^A-ZÀ-Ú])(PESEIRA|MANTA|ALMOFADA|ALM|CAPA)(?![A-ZÀ-Ú])/);
  return !m ? "" : m[1] === "PESEIRA" ? "Peseira" : m[1] === "MANTA" ? "Manta" : m[1] === "CAPA" ? "Capa" : "Almofada";
}

/** Tipo da peça: vale o código (P é peseira e M é manta, mesmo que o kit se chame "Manta"); sem letra no código, o nome do cadastro. NUNCA a largura ou a medida.
 *  Divergência (código × nome × kit) vira aviso de conferência; sem informação, o tipo fica vazio. */
export function tipoDaPeca(ref: unknown, nome?: unknown, nomeKit?: unknown): { tipo: string; aviso: string | null } {
  const c = tipoDoCodigo(ref), n = tipoDoNome(nome), tipo = c || n;
  let aviso: string | null = null;
  if (c && n && c !== n) aviso = `Conferir: o código diz ${c} e o cadastro diz ${n}`;
  else if (!tipo) aviso = "Conferir: tipo não identificado no código nem no cadastro";
  return { tipo, aviso };
}

/** Nome da peça pelo cadastro dela. No Syntech a peça principal costuma ter só o modelo ("BALLS"): aí entra o tipo. */
export function nomeDaPeca(nomeNoCadastro: string | null | undefined, tipo?: string | null, ref?: string | null): string {
  const n = norm(nomeNoCadastro);
  if (!n) return "";
  if (/^(PESEIRA|MANTA|ALMOFADA|CAPA)\b/.test(n)) return n;
  const t = norm(tipo) || norm(tipoDoCodigo(ref));
  return t && t !== "KIT" && t !== "PEÇA" ? `${t} ${n}` : n;
}

/** KT1088-P | PESEIRA KORA | 70×250 (as partes que faltam ficam de fora). */
export function linhaDaPeca(p: { codigo?: string | null; nome?: string | null; medida?: string | null }): string {
  return [p.codigo, norm(p.nome), mostrarMedida(String(p.medida || ""))].filter(Boolean).join(" | ");
}

export const AVISO_SEM_COMPOSICAO = "Composição não cadastrada";
