// GRUPO do produto (Normal, ED, KT, CL, PE) a partir do CÓDIGO real do Syntech. Mesma regra do servidor
// (src/catalogo-grupos.ts). Nunca altera o código; o que não está confirmado fica em "sem_grupo".
export const GRUPOS = ["normal", "ed", "kt", "cl", "pe"] as const;
export type GrupoCat = (typeof GRUPOS)[number];
export type GrupoOuNenhum = GrupoCat | "sem_grupo";

export const NOME_GRUPO: Record<GrupoOuNenhum, string> = { normal: "Normal", ed: "ED", kt: "KT", cl: "CL", pe: "PE", sem_grupo: "Sem grupo confirmado" };
export const DESCRICAO_GRUPO: Record<GrupoOuNenhum, string> = {
  normal: "Linha regular, sob encomenda",
  ed: "Edição Limitada (a antiga Outlet)",
  kt: "Kits comerciais e seus componentes",
  cl: "Exclusivos de clientes e private label",
  pe: "Pronta entrega",
  sem_grupo: "Código fora do padrão: ninguém classificou",
};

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

// Em que grupo está um anúncio da loja (a loja guarda o kit à parte; a Edição Limitada vem pela categoria).
export const grupoDoProd = (p: { id: string; kit?: boolean; categoria?: string }): GrupoOuNenhum => (p.kit ? "kt" : p.categoria === "Edição Limitada" ? "ed" : grupoDoCodigo(p.id));
