// Janela pequena para pedir UM valor (data ou texto) antes de uma ação — ex.: nova previsão de entrega, motivo do cancelamento.
import { useState } from "react";

export default function PedirValor({ titulo, rotulo, tipo, obrigatorio, textoOk, perigo, inicial, onOk, onFechar }: {
  titulo: string; rotulo: string; tipo: "date" | "text"; obrigatorio?: boolean; textoOk: string; perigo?: boolean; inicial?: string;
  onOk: (valor: string) => Promise<void> | void; onFechar: () => void;
}) {
  const [v, setV] = useState(inicial || "");
  const [ocupado, setOcupado] = useState(false);
  const vazio = obrigatorio && !v.trim();
  async function ok() { if (vazio || ocupado) return; setOcupado(true); try { await onOk(v.trim()); } finally { setOcupado(false); } }
  return (
    <div className="rj-bg" style={{ zIndex: 100 }} onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="rj" role="dialog" aria-label={titulo} style={{ width: "min(460px,96vw)", height: "auto", maxHeight: "92vh" }}>
        <div className="rj-h"><b>{titulo}</b><button type="button" onClick={onFechar}>Fechar</button></div>
        <div className="rj-b">
          <label className="rj-fl" style={{ display: "flex", flexDirection: "column", alignItems: "stretch", gap: 4 }}>
            {rotulo}
            {tipo === "date" ? <input autoFocus type="date" value={v} onChange={(e) => setV(e.target.value)} /> : <textarea autoFocus rows={3} maxLength={300} value={v} onChange={(e) => setV(e.target.value)} />}
          </label>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 12 }}>
            <button className="ds-btn ds-sec" onClick={onFechar}>Voltar</button>
            <button className={"ds-btn " + (perigo ? "ds-danger" : "ds-pri")} disabled={vazio || ocupado} onClick={ok}>{textoOk}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
