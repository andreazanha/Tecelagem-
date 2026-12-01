// GESTÃO DE CATÁLOGOS — central administrativa (só Master). Etapa 1: tela principal (3 catálogos, abas), aba
// Produtos (modelos agrupados, ficha do modelo) e aba Visibilidade (configuração detalhada). Fotos, Categorias e
// coleções, Banners e Configurações entram nas próximas etapas. Planejamento: docs/16-GESTAO-DE-CATALOGOS.md.
import { useMemo, useState } from "react";
import { dialog } from "../ds/dialog";
import ModeloLista, { ehAguardando, ehPendente } from "../components/ModeloLista";
import FotosAba from "./FotosAba";
import CategoriasAba from "./CategoriasAba";
import BannersAba from "./BannersAba";
import CatalogoConfig from "../components/CatalogoConfig";
import AgruparJanela from "../components/AgruparJanela";
import { abrirCatalogoInterno } from "../components/abrirCatalogoInterno";
import FichaModelo from "../components/FichaModelo";
import VisibilidadeAba from "./VisibilidadeAba";
import { useVisibilidade } from "../components/useVisibilidade";
import { agruparModelos, situacaoGrupo, type GrupoModelo } from "../components/ModelosAgrupados";
import "../tecelagem-nova.css";

type Aba = "produtos" | "fotos" | "categorias" | "banners" | "visibilidade" | "config";
const ABAS: [Aba, string][] = [["produtos", "Produtos"], ["fotos", "Fotos"], ["categorias", "Categorias e coleções"], ["banners", "Banners"], ["visibilidade", "Visibilidade"], ["config", "Configurações"]];
const ICO = {
  interno: <path d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-6h6v6" />,
  rep: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8" /></>,
  cli: <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />,
};
const CATALOGOS = [
  { nome: "Catálogo Interno", ico: ICO.interno, url: "" },
  { nome: "Catálogo do Representante", ico: ICO.rep, url: "https://vendas.bigtricot.com.br" },
  { nome: "Catálogo do Cliente", ico: ICO.cli, url: "https://pedidos.bigtricot.com.br" },
];

export default function GestaoCatalogos() {
  const v = useVisibilidade();
  const [aba, setAba] = useState<Aba>("produtos");
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<"todos" | "publicos" | "restritos" | "pendentes">("todos");
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const [ficha, setFicha] = useState<string | null>(null);
  const [agrupando, setAgrupando] = useState(false);
  const [cfgCat, setCfgCat] = useState<"Interno" | "Representante" | "Cliente" | null>(null);

  const q = busca.trim().toLowerCase();
  const grupos = useMemo(() => agruparModelos(v.itens || []), [v.itens]);
  const fichaG = ficha ? grupos.find((g) => g.modelo === ficha) || null : null;
  const casaVar = (x: GrupoModelo["itens"][number]) => x.base.includes(q) || x.refs.some((r) => r.toLowerCase().includes(q)) || x.nome.toLowerCase().includes(q) || x.grupo.toLowerCase().includes(q);
  const casa = (g: GrupoModelo) => !q || g.modelo.includes(q) || g.nome.toLowerCase().includes(q) || g.itens.some(casaVar);
  const noFiltro = (g: GrupoModelo) => {
    const s = situacaoGrupo(g);
    return filtro === "todos" || (filtro === "publicos" ? s === "publico" && !ehPendente(g) && !ehAguardando(g) : filtro === "restritos" ? s !== "publico" : ehPendente(g) || ehAguardando(g));
  };
  const linhas = useMemo(() => grupos.filter((g) => noFiltro(g) && casa(g)), [grupos, filtro, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const abertosEf = useMemo(() => {
    const s = new Set(abertos);
    if (q) for (const g of linhas) if (g.itens.some(casaVar) && !g.modelo.includes(q) && !g.nome.toLowerCase().includes(q)) s.add(g.modelo);
    return s;
  }, [abertos, linhas, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const nPub = grupos.filter((g) => situacaoGrupo(g) === "publico" && !ehPendente(g) && !ehAguardando(g)).length;
  const nRes = grupos.filter((g) => situacaoGrupo(g) !== "publico").length;
  const nPen = grupos.filter((g) => ehPendente(g) || ehAguardando(g)).length;
  const nVar = linhas.reduce((a, g) => a + g.itens.length, 0);
  const tudo = linhas.length > 0 && linhas.every((g) => abertos.has(g.modelo));
  const alternar = (m: string) => setAbertos((s) => { const n = new Set(s); if (n.has(m)) n.delete(m); else n.add(m); return n; });

  return (
    <div className="quadro-page tec-nova">
      <div className="tnv tnv-app" style={{ height: "calc(100vh - 150px)", display: "flex", flexDirection: "column" }}>
        <div className="tnv-faixa"><h1>Gestão de Catálogos</h1><span className="tnv-fsp" /><span style={{ fontSize: 12, color: "#9fb0cc" }}>Só o Master · não é alterado pelo Syntech</span></div>
        <div className="gc-cats">
          {CATALOGOS.map((c, ci) => (
            <div key={c.nome} className="gc-cat">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{c.ico}</svg>
              <b>{c.nome}</b>
              <button type="button" className="ds-btn ds-sm ds-sec" onClick={() => setCfgCat(((["Interno", "Representante", "Cliente"] as const)[ci]))}>Configurar</button>
              <button type="button" className="ds-btn ds-sm ds-sec" onClick={async () => { if (c.url) { window.open(c.url, "_blank"); return; } const e = await abrirCatalogoInterno(); if (e) dialog.erro("Catálogo Interno", e); }}>{c.url ? "Visualizar" : "Abrir"}</button>
            </div>
          ))}
        </div>
        <div className="gc-tabs">{ABAS.map(([k, nm]) => <button key={k} type="button" className={aba === k ? "on" : ""} onClick={() => setAba(k)}>{nm}</button>)}</div>

        {aba === "produtos" && (
          <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
            <div className="gc-bar">
              <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar modelo, referência ou código (inclui variações)" />
              {([["todos", "Todos", grupos.length, ""], ["publicos", "Públicos", nPub, ""], ["restritos", "Restritos", nRes, "r"], ["pendentes", "Pendentes", nPen, ""]] as const).map(([k, nm, n, c]) => (
                <button key={k} type="button" className={"gc-chip " + c + (filtro === k ? " on" : "")} onClick={() => setFiltro(k)}>{nm} <b>{v.itens ? n : "…"}</b></button>
              ))}
              <button type="button" className="gc-chip" style={{ minWidth: 132, justifyContent: "center" }} onClick={() => setAbertos(tudo ? new Set() : new Set(linhas.map((g) => g.modelo)))}>{tudo ? "Recolher todos" : "Expandir todos"}</button>
              <button type="button" className="gc-chip" title="Juntar produtos que são o mesmo modelo" onClick={() => setAgrupando(true)}>Agrupar produtos</button>
              <span className="gc-leg">
                <span><i className="gc-vi ok" style={{ width: 20, height: 20, fontStyle: "normal" }}>✓</i> Publicado</span>
                <span><i className="gc-vi no" style={{ width: 20, height: 20, fontStyle: "normal" }}>—</i> Oculto</span>
                <span><i className="gc-vi par" style={{ width: 20, height: 20, fontStyle: "normal" }}>◐</i> Parcial</span>
              </span>
            </div>
            <div className="tnv-tblbox" style={{ flex: 1, minHeight: 0 }}>
              <div className="tnv-scroll">
                {v.erro ? <div className="tnv-vaz2">{v.erro}</div> : !v.itens ? <div className="tnv-vaz2">Carregando…</div>
                  : <ModeloLista grupos={linhas} abertos={abertosEf} alternar={alternar} fotosBase={v.fotosBase} onEditar={(g) => setFicha(g.modelo)} vazio="— nada neste filtro" />}
              </div>
            </div>
            <div className="tnv-foot"><span>Exibindo: <b>{linhas.length}</b> modelos · <b>{nVar}</b> variações</span><span className="sp" /><span className="env" title="A ponte compara todos os códigos do Syntech com os nossos a cada rodada (2 min).">{!v.ponte ? "Ponte de produtos: sem conferência ainda" : (() => { const min = Math.max(0, Math.round((Date.now() - new Date(v.ponte.quando).getTime()) / 60000)); return `Ponte de produtos: conferido há ${min} min · Syntech ${v.ponte.total_syntech} · aqui ${v.ponte.total_nosso}` + (v.ponte.n_faltando ? ` · faltando ${v.ponte.n_faltando}` : " · nada faltando") + (v.ponte.n_fantasmas ? ` · ${v.ponte.n_fantasmas} só aqui` : ""); })()}</span></div>
          </div>
        )}
        {aba === "visibilidade" && <VisibilidadeAba itens={v.itens} erro={v.erro} busy={v.busy} carregar={v.carregar} mudar={v.mudar} mudarLote={v.mudarLote} />}
        {aba === "fotos" && <FotosAba agrupados={v.agrupados} />}
        {aba === "categorias" && <CategoriasAba v={v} />}
        {aba === "banners" && <BannersAba />}
        {aba === "config" && (
          <div className="gc-vazio" style={{ flex: 1 }}>As configurações de cada catálogo ficam no botão <b>Configurar</b> do cartão do catálogo (Interno, Representante ou Cliente).</div>
        )}
      </div>
      {fichaG && <FichaModelo g={fichaG} v={v} onFechar={() => setFicha(null)} />}
      {agrupando && <AgruparJanela grupos={grupos} onFechar={() => setAgrupando(false)} onFeito={v.carregar} />}
      {cfgCat && <CatalogoConfig inicial={cfgCat} onFechar={() => setCfgCat(null)} irAba={setAba} />}
    </div>
  );
}
