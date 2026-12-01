// ABA VISIBILIDADE da Gestão de Catálogos: configuração detalhada por modelo/variação (Interno · Representante ·
// Cliente), alterar todas as variações com confirmação, observação e exclusivos/private label. Mesma regra de sempre.
import { useMemo, useState } from "react";
import type { VisItem } from "../api";
import ModelosAgrupados, { agruparModelos, situacaoGrupo, type GrupoModelo, type Vis } from "../components/ModelosAgrupados";
import "../tecelagem-nova.css";

export default function VisibilidadeAba({ itens, erro, busy, carregar, mudar, mudarLote }: {
  itens: VisItem[] | null; erro: string; busy: string; carregar: () => void;
  mudar: (x: VisItem, vis: Vis, obs: string) => void; mudarLote: (g: GrupoModelo, vis: Vis) => void;
}) {
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<"todos" | "restritos" | "publicos">("restritos");
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const q = busca.trim().toLowerCase();
  const grupos = useMemo(() => agruparModelos(itens || []), [itens]);
  const casaVar = (x: VisItem) => x.base.includes(q) || x.refs.some((r) => r.toLowerCase().includes(q)) || x.nome.toLowerCase().includes(q) || x.grupo.toLowerCase().includes(q);
  const casaGrupo = (g: GrupoModelo) => g.modelo.includes(q) || g.nome.toLowerCase().includes(q) || g.itens.some(casaVar);
  const porFiltro = (g: GrupoModelo) => { const s = situacaoGrupo(g); return filtro === "todos" || (filtro === "restritos" ? s !== "publico" : s === "publico"); };
  const linhas = useMemo(() => grupos.filter((g) => porFiltro(g) && (!q || casaGrupo(g))), [grupos, filtro, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const abertosEf = useMemo(() => {
    const s = new Set(abertos);
    if (q) for (const g of linhas) if (g.itens.some(casaVar) && !g.modelo.includes(q) && !g.nome.toLowerCase().includes(q)) s.add(g.modelo);
    return s;
  }, [abertos, linhas, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const nR = grupos.filter((g) => situacaoGrupo(g) !== "publico").length;
  const alternar = (m: string) => setAbertos((s) => { const n = new Set(s); if (n.has(m)) n.delete(m); else n.add(m); return n; });
  const tudo = linhas.length > 0 && linhas.every((g) => abertos.has(g.modelo));

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      <div className="tnv-tools">
        <label className="tnv-search"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por modelo, nome ou código (inclui as variações)" /></label>
        <span className="gc-seg">
          {([["restritos", "Restritos", nR, "r"], ["publicos", "Públicos", grupos.length - nR, ""], ["todos", "Todos", grupos.length, ""]] as const).map(([k, nm, n, c]) => (
            <button key={k} type="button" className={c + (filtro === k ? " on" : "")} onClick={() => setFiltro(k)}>{nm}<b>{itens ? n : "…"}</b></button>
          ))}
        </span>
        <button type="button" className="tnv-tbtn" onClick={() => setAbertos(tudo ? new Set() : new Set(linhas.map((g) => g.modelo)))}>{tudo ? "Recolher todos" : "Expandir todos"}</button>
        <button type="button" className="tnv-tbtn" onClick={carregar}>Atualizar</button>
      </div>
      <div className="tnv-tblbox" style={{ flex: 1, minHeight: 0 }}>
        <div className="tnv-scroll">
          {erro ? <div className="tnv-vaz2">{erro}</div> : !itens ? <div className="tnv-vaz2">Carregando…</div>
            : <ModelosAgrupados grupos={linhas} abertos={abertosEf} alternar={alternar} busy={busy} onMudar={mudar} onMudarLote={mudarLote} tresColunas
                vazio={filtro === "restritos" && !q ? "— nenhum modelo restrito: todos aparecem nos catálogos" : "— nada neste filtro"} />}
        </div>
      </div>
    </div>
  );
}
