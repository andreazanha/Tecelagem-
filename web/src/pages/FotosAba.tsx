// ABA FOTOS da Gestão de Catálogos: lista de modelos (com cobertura de fotos por cor) e, ao lado, as fotos do modelo
// escolhido (foto do produto + uma foto por cor). Usa o mesmo armazenamento da tela "Imagens da loja" (loja_imagem).
import { escrita } from "../../../src/escrita";
import { useMemo, useRef, useState } from "react";
import { useFotosLoja } from "../components/ModeloCampos";
import GaleriaModelo from "../components/GaleriaModelo";
import { dialog } from "../ds/dialog";
import { modeloDoProd } from "../components/ModeloCampos";
import "../tecelagem-nova.css";

export default function FotosAba({ agrupados, onSujo }: { agrupados?: Set<string>; onSujo?: (s: boolean) => void }) {
  const { prods, erro, recarregar } = useFotosLoja();
  const [busca, setBusca] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const sujo = useRef(false);
  const escolher = async (m: string) => { if (m === sel) return; if (sujo.current && !(await dialog.confirmar({ titulo: "Descartar o que não foi publicado?", texto: "As mudanças na galeria serão perdidas.", okLabel: "Descartar", perigo: true }))) return; sujo.current = false; setSel(m); };
  const modelos = useMemo(() => {
    const m = new Map<string, NonNullable<typeof prods>>();
    for (const p of prods || []) { const k = modeloDoProd(p, agrupados); (m.get(k) || m.set(k, []).get(k)!).push(p); }
    return [...m.entries()].map(([modelo, todos]) => {
      const l = todos.slice().sort((a, b) => Number(!!a.kit) - Number(!!b.kit));
      const nome = (l.find((p) => /^\d+$/.test(p.id)) || l[0]).nome.replace(/^\s*(ALMOFADAS?|CAPAS?|PESEIRAS?|MANTAS?|KITS?)\s+/i, "");
      const cores = l.flatMap((p) => p.cores); const com = cores.filter((c) => c.foto).length;
      return { modelo, nome, l, com, total: cores.length };
    }).sort((a, b) => a.nome.localeCompare(b.nome, "pt"));
  }, [prods, agrupados]);
  const q = busca.trim().toLowerCase();
  const lista = modelos.filter((m) => !q || m.nome.toLowerCase().includes(q) || m.modelo.includes(q));
  const atual = modelos.find((m) => m.modelo === sel) || null;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "250px minmax(0,1fr)", flex: 1, minHeight: 0 }}>
      <div style={{ borderRight: "1px solid var(--ds-line)", display: "flex", flexDirection: "column", minHeight: 0 }}>
        <div className="gc-bar"><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar modelo" style={{ maxWidth: "none" }} /></div>
        <div style={{ flex: 1, overflow: "auto" }}>
          {erro ? <div className="gc-vazio">{erro}</div> : !prods ? <div className="gc-vazio">Carregando…</div> : lista.map((m) => (
            <div key={m.modelo} onClick={() => escolher(m.modelo)} style={{ display: "flex", alignItems: "center", gap: 10, height: 44, padding: "0 12px", borderBottom: "1px solid #eef1f5", cursor: "pointer", background: sel === m.modelo ? "var(--ds-teal-soft)" : undefined }}>
              <b style={{ flex: 1, fontSize: 14, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{escrita(m.nome)}</b>
              <span style={{ fontSize: 12.5, fontWeight: 700, color: m.total && m.com === m.total ? "#15803d" : "#c2410c" }}>{m.com}/{m.total} amostras</span>
            </div>
          ))}
        </div>
      </div>
      <div style={{ overflow: "auto", padding: "14px 18px" }}>
        {!atual ? <div className="gc-vazio">Escolha um modelo na lista para ver e trocar as fotos.</div> : (<>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}><b style={{ fontSize: 16 }}>{escrita(atual.nome)} · {escrita(atual.modelo)}</b><span style={{ color: "var(--ds-muted)", fontSize: 13 }}>{atual.com} de {atual.total} cores com amostra (bolinha)</span></div>
          <GaleriaModelo key={atual.modelo} prods={atual.l} recarregar={recarregar} onSujo={(s) => { sujo.current = s; onSujo?.(s); }} />
        </>)}
      </div>
    </div>
  );
}
