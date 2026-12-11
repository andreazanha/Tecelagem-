// LISTA DE UM GRUPO da Gestão de Catálogos (Normal, ED, KT, CL, PE): uma linha por MODELO, só com os produtos daquele
// grupo. Um clique seleciona, dois cliques abrem a ficha (no toque: tocar de novo no modelo já selecionado).
// A categoria comercial fica na própria linha e vale só para este grupo. Nada aqui altera o código nem o Syntech.
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type LojaImagemProduto, type VisItem } from "../api";
import { dialog } from "../ds/dialog";
import { agruparModelos, type GrupoModelo } from "../components/ModelosAgrupados";
import { DESCRICAO_GRUPO, NOME_GRUPO, grupoDoCodigo, type GrupoOuNenhum } from "../components/grupos";
import type { VisCtx } from "../components/useVisibilidade";

const sel = { height: 28, border: "1px solid #cfd7e3", borderRadius: 4, padding: "0 6px", font: "inherit", fontSize: 13, background: "#fff", maxWidth: "100%" } as const;

// Em que grupo está uma foto de produto do catálogo (a loja guarda o kit à parte).
const grupoDoProd = (p: LojaImagemProduto): GrupoOuNenhum => (p.kit ? "kt" : p.categoria === "Edição Limitada" ? "ed" : grupoDoCodigo(p.id));
const nFotos = (p: LojaImagemProduto) => (p.foto ? 1 : 0) + p.cores.filter((c) => c.foto).length;
const grupoDoItem = (x: VisItem): GrupoOuNenhum => grupoDoCodigo(x.refs[0] || x.base);

// Referência base mostrada na lista: 1012A/1012C → 1012; KT1076-C → KT1076. Código avulso (ex.: CL1090-C, que é um produto
// por código e não se junta ao CL1090-P sozinho) aparece inteiro, para não parecer o mesmo modelo repetido.
const refBase = (g: GrupoModelo): string => {
  const x = g.itens[0], ref = x?.refs[0] || "";
  if (!ref) return g.modelo;
  if (x.base === ref.toLowerCase()) return ref;
  return ref.replace(/[A-Za-z]+$/, "").replace(/-$/, "") || g.modelo;
};

export type EstadoLista ={ busca: string; sel: string[]; rolagem: number };

export default function GestaoGrupo({ grupo, v, prods, abrir, estado, guardar }: {
  grupo: GrupoOuNenhum; v: VisCtx; prods: LojaImagemProduto[] | null;
  abrir: (g: GrupoModelo) => void;
  estado: EstadoLista; guardar: (e: EstadoLista) => void; // a lista volta exatamente onde estava ao fechar a ficha
}) {
  const [busca, setBusca] = useState(estado.busca);
  const [marcados, setMarcados] = useState<Set<string>>(new Set(estado.sel));
  const [loteCat, setLoteCat] = useState("");
  const [gravando, setGravando] = useState(false);
  const rolagem = useRef<HTMLDivElement>(null);
  const toque = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;
  useEffect(() => { if (rolagem.current) rolagem.current.scrollTop = estado.rolagem; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => guardar({ busca, sel: [...marcados], rolagem: rolagem.current?.scrollTop ?? 0 }), [busca, marcados]); // eslint-disable-line react-hooks/exhaustive-deps

  const grupos = useMemo(() => agruparModelos((v.itens || []).filter((x) => grupoDoItem(x) === grupo)), [v.itens, grupo]);
  const cats = (v.categorias || []).filter((c) => c.ativa);
  // Categoria do modelo NESTE grupo: a gravada para o grupo; se nunca foi mexida, vale a que já existia antes dos grupos.
  const cfg = useMemo(() => new Map((v.grupoCfg || []).map((r) => [`${r.grupo}:${r.modelo}`, r.categoria_id])), [v.grupoCfg]);
  const catDe = (modelo: string): number | null => (cfg.has(`${grupo}:${modelo}`) ? cfg.get(`${grupo}:${modelo}`)! : (v.fichas[modelo]?.categoria_id ?? null));
  const fotosDe = (modelo: string) => (prods || []).filter((p) => (p.modelo || "") === modelo && grupoDoProd(p) === grupo).reduce((a, p) => a + nFotos(p), 0);
  const q = busca.trim().toLowerCase();
  const casa = (g: GrupoModelo) => !q || g.modelo.includes(q) || g.nome.toLowerCase().includes(q) || g.itens.some((x) => x.base.includes(q) || x.refs.some((r) => r.toLowerCase().includes(q)) || x.nome.toLowerCase().includes(q));
  const linhas = grupos.filter(casa);
  const nVar = (g: GrupoModelo) => g.itens.reduce((a, x) => a + x.refs.length, 0);

  async function gravar(modelos: string[], catId: number | null) {
    setGravando(true);
    try {
      const r = await api.visibilidadeGrupoCfg(grupo, modelos, catId);
      if (!r.ok) await dialog.erro("Não consegui salvar a categoria.", r.msg || r.error || "");
    } catch (e) { await dialog.erro("Não consegui salvar a categoria.", (e as Error).message); }
    setGravando(false);
    v.carregar();
  }
  const clicar = (g: GrupoModelo, e: React.MouseEvent) => {
    const mais = e.ctrlKey || e.metaKey || e.shiftKey;
    if (toque && marcados.size === 1 && marcados.has(g.modelo)) { abrir(g); return; }
    setMarcados((s) => { const n = new Set(mais ? s : []); if (mais && s.has(g.modelo)) n.delete(g.modelo); else n.add(g.modelo); return n; });
  };
  const todos = linhas.length > 0 && linhas.every((g) => marcados.has(g.modelo));
  const nomeCat = (id: number | null) => cats.find((c) => c.id === id)?.nome || "";

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      <div className="tnv-tools">
        <label className="tnv-search"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nome ou referência…" aria-label="Buscar por nome ou referência" /></label>
        <span className="gc-dica">{DESCRICAO_GRUPO[grupo]}. Um clique seleciona · dois cliques abrem a ficha{toque ? " · no toque, toque de novo no modelo selecionado" : ""}.</span>
      </div>
      {(
        <div className="gc-lote" role="region" aria-label="Alterar a categoria dos selecionados">
          {marcados.size === 0 ? <span className="gc-dica" style={{ margin: 0 }}>Nenhum modelo selecionado. Marque um ou mais para mudar a categoria de uma vez.</span> : <><b>{marcados.size}</b> {marcados.size === 1 ? "modelo selecionado" : "modelos selecionados"}</>}
          <span className="sp" />
          <label>Categoria no catálogo:&nbsp;
            <select style={sel} disabled={marcados.size === 0} value={loteCat} onChange={(e) => setLoteCat(e.target.value)} aria-label="Categoria para aplicar nos selecionados">
              <option value="">— escolher —</option>
              <option value="0">Sem categoria</option>
              {cats.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
          </label>
          <button type="button" className="ds-btn ds-sm ds-pri" disabled={!loteCat || gravando || marcados.size === 0} onClick={async () => {
            const nome = loteCat === "0" ? "sem categoria" : `"${nomeCat(Number(loteCat))}"`;
            if (!(await dialog.confirmar({ titulo: `Colocar ${marcados.size} modelo(s) em ${nome}?`, texto: `Vale só para o grupo ${NOME_GRUPO[grupo]}. Os mesmos nomes nos outros grupos não mudam.`, okLabel: "Aplicar" }))) return;
            await gravar([...marcados], loteCat === "0" ? null : Number(loteCat)); setLoteCat("");
          }}>Aplicar</button>
          <button type="button" className="ds-btn ds-sm ds-sec" disabled={marcados.size === 0} onClick={() => setMarcados(new Set())}>Limpar seleção</button>
        </div>
      )}
      <div className="tnv-tblbox" style={{ flex: 1, minHeight: 0 }}>
        <div className="tnv-scroll" ref={rolagem}>
          {v.erro ? <div className="tnv-vaz2">{v.erro}</div> : !v.itens ? <div className="tnv-vaz2">Carregando…</div> : !linhas.length ? <div className="tnv-vaz2">{q ? "— nada encontrado nesta busca" : `— nenhum produto do grupo ${NOME_GRUPO[grupo]} no Syntech`}</div> : (
            <table className="ds-rt gc-grupo" aria-label={`Modelos do grupo ${NOME_GRUPO[grupo]}`}>
              <thead><tr>
                <th className="ck"><input type="checkbox" aria-label="Selecionar todos" checked={todos} onChange={() => setMarcados(todos ? new Set() : new Set(linhas.map((g) => g.modelo)))} /></th>
                <th style={{ width: 130 }}>Referência base</th><th>Modelo</th><th style={{ width: 90 }} className="n">Variantes</th><th style={{ width: 80 }} className="n">Fotos</th><th style={{ width: 260 }}>Categoria no catálogo</th>
              </tr></thead>
              <tbody>
                {linhas.map((g) => {
                  const on = marcados.has(g.modelo);
                  const cur = catDe(g.modelo);
                  return (
                    <tr key={g.modelo} className={"ds-click" + (on ? " ds-sel" : "")} aria-selected={on} onClick={(e) => clicar(g, e)} onDoubleClick={() => abrir(g)}>
                      <td className="ck" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" aria-label={`Selecionar ${g.nome}`} checked={on} onChange={() => setMarcados((s) => { const n = new Set(s); if (n.has(g.modelo)) n.delete(g.modelo); else n.add(g.modelo); return n; })} />
                      </td>
                      <td className="b">{refBase(g)}</td>
                      <td className="b">{g.nome}</td>
                      <td className="n">{nVar(g)}</td>
                      <td className="n">{prods ? fotosDe(g.modelo) : "…"}</td>
                      <td onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
                        <select style={{ ...sel, width: "100%" }} value={cur ?? 0} disabled={gravando} aria-label={`Categoria de ${g.nome}`} onChange={(e) => gravar([g.modelo], Number(e.target.value) || null)}>
                          <option value={0}>— sem categoria —</option>
                          {cats.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
                          {cur != null && !cats.some((c) => c.id === cur) && <option value={cur}>(categoria desativada)</option>}
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
      <div className="tnv-foot"><span>Grupo <b>{NOME_GRUPO[grupo]}</b>: <b>{linhas.length}</b> modelos · <b>{linhas.reduce((a, g) => a + nVar(g), 0)}</b> variantes</span><span className="sp" /><span className="env">Categoria comercial só organiza o catálogo; não muda o produto no Syntech.</span></div>
    </div>
  );
}
