// GRUPO do produto na Gestão de Catálogos (Normal, ED, KT, CL, PE). Sai só do CÓDIGO real do Syntech, que nunca é alterado.
// Mesma regra no servidor (este arquivo) e na tela (web/src/components/grupos.ts): se mudar uma, mude a outra.
//   ED…            Edição Limitada
//   KT…, KA, KC, QA, QC, MA, MC…   kit comercial e seus componentes (a família do kit)
//   CL…            exclusivo de cliente / private label
//   PE…            pronta entrega
//   só número…     linha regular (Normal)
// Qualquer outro começo de código NÃO é classificado sozinho: fica em "sem_grupo" até alguém confirmar.
export const GRUPOS = ["normal", "ed", "kt", "cl", "pe"] as const;
export type GrupoCat = (typeof GRUPOS)[number];
export type GrupoOuNenhum = GrupoCat | "sem_grupo";

export function grupoDoCodigo(ref: unknown): GrupoOuNenhum {
  const r = String(ref ?? "").trim().toUpperCase();
  if (!r || /\s/.test(r)) return "sem_grupo";
  if (/^ED\d/.test(r)) return "ed";
  if (/^(KT|KA|KC|QA|QC|MA|MC)\d/.test(r)) return "kt";
  if (/^CL\d/.test(r)) return "cl";
  if (/^PE\d/.test(r)) return "pe";
  if (/^\d/.test(r)) return "normal";
  return "sem_grupo";
}

export const chaveGrupo = (grupo: string, modelo: string) => `${grupo}:${String(modelo).trim().toLowerCase()}`;
