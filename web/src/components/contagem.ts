// Modelos de TODOS os grupos (Normal, ED, KT, CL, PE) com a categoria e a coleção de cada um NAQUELE grupo.
// Usado pelas páginas Categorias e Coleções (só contagem e escolha; quem grava é /api/visibilidade/grupo-cfg).
import { agruparModelos } from "./ModelosAgrupados";
import { GRUPOS, grupoDoCodigo, type GrupoCat } from "./grupos";
import type { VisCtx } from "./useVisibilidade";

export type ModeloDeGrupo = { grupo: GrupoCat; modelo: string; nome: string; ref: string; cat: number | null; col: number | null };

export function modelosDeTodosOsGrupos(v: VisCtx): ModeloDeGrupo[] {
  const itens = v.itens || [];
  const cfg = new Map((v.grupoCfg || []).map((r) => [`${r.grupo}:${r.modelo}`, r]));
  const saida: ModeloDeGrupo[] = [];
  for (const grupo of GRUPOS) {
    for (const g of agruparModelos(itens.filter((x) => grupoDoCodigo(x.refs[0] || x.base) === grupo))) {
      const c = cfg.get(`${grupo}:${g.modelo}`), f = v.fichas[g.modelo];
      saida.push({ grupo, modelo: g.modelo, nome: g.nome, ref: (g.itens[0]?.refs[0] || g.modelo).replace(/[A-Za-z]+$/, "").replace(/-$/, ""), cat: c ? c.categoria_id : (f?.categoria_id ?? null), col: c ? c.colecao_id : (f?.colecao_id ?? null) });
    }
  }
  return saida;
}
export const resumoPorGrupo = (l: ModeloDeGrupo[], nomeGrupo: Record<string, string>) =>
  GRUPOS.map((g) => [g, l.filter((m) => m.grupo === g).length] as const).filter(([, n]) => n > 0).map(([g, n]) => `${nomeGrupo[g]} ${n}`).join(" · ");
