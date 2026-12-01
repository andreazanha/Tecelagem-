// AGRUPAR PRODUTOS (Gestão de Catálogos): junta códigos que não se ligam sozinhos pelo número do modelo
// (ex.: 6644 capa de almofada + 6645 peseira da Paola) em UM modelo — na Gestão e no catálogo (um cartão só).
// Só organização: não altera cadastros do Syntech, fotos, descrições nem visibilidade.
import { useMemo, useState } from "react";
import { api } from "../api";
import { dialog } from "../ds/dialog";
import type { GrupoModelo } from "./ModelosAgrupados";

export default function AgruparJanela({ grupos, onFechar, onFeito }: { grupos: GrupoModelo[]; onFechar: () => void; onFeito: () => void }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [nome, setNome] = useState("");
  const [busy, setBusy] = useState(false);
  // Cada linha é um CÓDIGO-PAI (ex.: 6644, CL1090-C/P), não o modelo inteiro: assim dá para juntar só os códigos certos.
  const lista = useMemo(() => {
    const t = q.trim().toLowerCase();
    return grupos.flatMap((g) => g.itens).filter((i) => !i.fora_padrao && (!t || i.nome.toLowerCase().includes(t) || i.base.includes(t) || i.refs.some((r) => r.toLowerCase().includes(t))));
  }, [grupos, q]);
  const alterna = (m: string) => setSel((s) => { const n = new Set(s); if (n.has(m)) n.delete(m); else n.add(m); return n; });
  async function agrupar() {
    const bases = [...sel];
    if (bases.length < 1) { dialog.avisar("Escolha um produto", "Marque pelo menos 1 código."); return; }
    if (!(await dialog.confirmar({ titulo: `Agrupar ${sel.size} códigos em "${nome.trim()}"?`, texto: "Eles passam a aparecer como UM modelo na Gestão e num cartão só no catálogo. Não muda nada no Syntech, nas fotos nem na visibilidade. Dá para separar depois.", okLabel: "Agrupar" }))) return;
    setBusy(true);
    try {
      const r = await api.visAgrupar(bases, nome.trim());
      if (!r.ok) { dialog.erro("Não consegui agrupar.", r.msg || r.error || ""); return; }
      onFeito(); onFechar();
    } catch (e) { dialog.erro("Não consegui agrupar.", (e as Error).message); }
    finally { setBusy(false); }
  }
  return (
    <div className="ds-dlg-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="gc-win" style={{ width: "min(760px,96vw)", height: "min(640px,92vh)" }} role="dialog" aria-label="Agrupar produtos">
        <div className="gc-wh"><b>Agrupar produtos</b><span style={{ flex: 1 }} /><button type="button" className="ds-btn ds-sm ds-sec" onClick={onFechar} style={{ background: "transparent", color: "#fff", borderColor: "#ffffff59" }}>Fechar</button></div>
        <div style={{ padding: "12px 16px", flex: "none" }}>
          <div style={{ fontSize: 13.5, color: "var(--ds-muted)", marginBottom: 8 }}>Marque os códigos que são o mesmo modelo e dê um nome. Pode ser um código só (por exemplo, só o CL1090-C + CL1090-P vira o modelo "Paola", separado do 1090). Códigos que só mudam a letra do final (CL1090-C e CL1090-P) andam juntos: aparecem numa linha só e são agrupados juntos. Para juntar ao grupo da Paola, marque também o 6644 (ou o 6645) e use o mesmo nome.</div>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar produto por nome ou código…" style={{ height: 32, width: "100%", border: "1px solid #cfd7e3", borderRadius: 5, padding: "0 10px", font: "inherit", fontSize: 14, boxSizing: "border-box" }} />
        </div>
        <div style={{ flex: 1, minHeight: 0, overflow: "auto", borderTop: "1px solid var(--ds-line)" }}>
          {lista.map((i) => (
            <label key={i.base} style={{ display: "flex", alignItems: "center", gap: 10, height: 40, padding: "0 16px", borderBottom: "1px solid #eef1f5", cursor: "pointer", background: sel.has(i.base) ? "var(--ds-teal-soft)" : undefined }}>
              <input type="checkbox" checked={sel.has(i.base)} onChange={() => alterna(i.base)} />
              <b style={{ width: 200, fontSize: 13.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={i.refs.join(", ")}>{i.refs.slice(0, 3).join(" + ")}{i.refs.length > 3 ? "…" : ""}</b>
              <span style={{ flex: 1, fontSize: 14, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={(i.detalhe && i.detalhe.length ? i.detalhe.map((d) => d.nome).join(" | ") : i.nome)}>{i.detalhe && i.detalhe.length > 1 ? i.detalhe.map((d) => d.nome).join("  |  ") : i.nome}</span>
              <span style={{ color: "var(--ds-muted)", fontSize: 12.5 }}>{i.agrupado ? "já agrupado" : i.grupo}</span>
            </label>
          ))}
          {lista.length === 0 && <div className="gc-vazio">Nada encontrado.</div>}
        </div>
        <div className="gc-wf">
          <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Nome do modelo agrupado (ex.: PAOLA)" style={{ height: 32, width: 300, border: "1px solid #cfd7e3", borderRadius: 5, padding: "0 10px", font: "inherit", fontSize: 14 }} />
          <span style={{ fontSize: 13 }}>{sel.size} selecionados</span><span className="sp" />
          <button type="button" className="ds-btn ds-sec" onClick={onFechar}>Cancelar</button>
          <button type="button" className="ds-btn ds-pri" disabled={busy || sel.size < 1 || !nome.trim()} onClick={agrupar}>Agrupar</button>
        </div>
      </div>
    </div>
  );
}
