// Qual CÓDIGO ÚNICO vai em cada etiqueta de Expedição. Regra: a etiqueta descreve EXATAMENTE a peça gravada no código
// (o tipo e a medida saem do próprio registro). Nunca se atribui código "pela ordem" nem só pela referência/cor.
export type UnidadeCodigo = { codigo: string; ref: string | null; cor: string | null; tamanho: string; tipo: string; grupo: number | null; codigo_produto?: string; nome_peca?: string; sem_composicao?: boolean };
export type PecaEtiqueta = { codigo: string; tipo: string; tamanho: string; codigo_produto?: string; nome_peca?: string; sem_composicao?: boolean };
export type LinhaEtiqueta = { ref: string | null; cor: string | null; tamanho: string | null; qtd: number };

const igual = (t: string | null | undefined) => String(t || "").trim().toUpperCase();
const medida = (t: string | null | undefined) => String(t || "").toUpperCase().replace(/[×]/g, "X").replace(/,/g, ".").split(" ").join("");

export function casadorDeCodigos(unidades: UnidadeCodigo[]) {
  let livres = [...unidades];
  const mesmo = (u: UnidadeCodigo, l: LinhaEtiqueta) => igual(u.ref) === igual(l.ref) && igual(u.cor) === igual(l.cor);
  return {
    /** Até `qtd` kits desta ref+cor, cada um com as SUAS peças. Vazio quando a linha não é de kit. */
    kits(l: LinhaEtiqueta): PecaEtiqueta[][] {
      const grupos = [...new Set(livres.filter((u) => u.grupo != null && mesmo(u, l)).map((u) => u.grupo))].slice(0, l.qtd);
      const out = grupos.map((g) => livres.filter((u) => u.grupo === g).map((u) => ({ codigo: u.codigo, tipo: u.tipo, tamanho: u.tamanho, codigo_produto: u.codigo_produto, nome_peca: u.nome_peca, sem_composicao: u.sem_composicao })));
      livres = livres.filter((u) => u.grupo == null || !grupos.includes(u.grupo));
      return out;
    },
    /** Código de UMA peça avulsa: mesma ref, cor E medida. Sem correspondência exata = sem código. */
    avulsa(l: LinhaEtiqueta): string | undefined {
      const i = livres.findIndex((u) => u.grupo == null && mesmo(u, l) && medida(u.tamanho) === medida(l.tamanho));
      return i < 0 ? undefined : livres.splice(i, 1)[0].codigo;
    },
  };
}
