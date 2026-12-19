// Ordem FIXA das colunas de kit na grade de reposição/etiquetas (a mesma do catálogo):
// capa 55×35 (Queen, King) → Manta → capa 50×50 (Queen, King) → peças avulsas.
// Sem ordem fixa cada modelo mostrava as colunas numa sequência e era fácil digitar no tamanho errado.
type Coluna = { titulo: string; medidas: string; tipo: "kit" | "avulso" };

/** Medida da capa do kit ("55×35"); vazio quando a coluna não é um kit com capa. */
export const capaDaColuna = (c: Coluna) => (c.tipo === "kit" ? c.medidas.match(/capas?\s+(\d+\s*[×x]\s*\d+)/i)?.[1] || "" : "");

export function ordemDaColuna(c: Coluna): number {
  if (c.tipo !== "kit") return 90;
  const variacao = /MANTA/i.test(c.titulo) ? "MANTA" : /KING/i.test(c.titulo) ? "KING" : "QUEEN";
  const st = /SEM TASSEL/i.test(c.titulo) ? 0.5 : 0; // o kit sem tassel fica ao lado do com tassel
  if (variacao === "MANTA") return 20 + st;
  const capa = capaDaColuna(c).replace(/\s/g, "");
  const grupo = capa.startsWith("55") ? 10 : capa.startsWith("50") ? 30 : 40;
  return grupo + (variacao === "KING" ? 1 : 0) + st;
}
