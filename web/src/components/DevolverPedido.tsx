// DEVOLVER AO REPRESENTANTE: o PCP devolve um pedido do catálogo (ainda fora do Syntech) para o representante acrescentar
// ou trocar peças. Ele reabre, ajusta e envia de novo (é o mesmo pedido). Nada é alterado no Syntech.
import { useState } from "react";
import ClienteNome from "./ClienteNome";
import { api, type LojaPedido } from "../api";
import { dialog } from "../ds/dialog";

export default function DevolverPedido({ pedido, onFechar, onFeito }: { pedido: LojaPedido; onFechar: () => void; onFeito: () => void }) {
  const [motivo, setMotivo] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");

  async function confirmar() {
    setSalvando(true); setErro("");
    try {
      await api.lojaDevolver(pedido.id, motivo.trim());
      onFeito();
      dialog.sucesso("Pedido devolvido", `${pedido.vendedor || "O representante"} já vê o pedido como “Devolvido para ajuste”.`);
    } catch (e) { setErro((e as Error).message || "Não consegui devolver."); }
    finally { setSalvando(false); }
  }

  return (
    <div className="rj-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="rj" role="dialog" aria-label="Devolver ao representante" style={{ width: "min(520px,96vw)", height: "auto", maxHeight: "92vh" }}>
        <div className="rj-h"><b>Devolver ao representante</b><button type="button" onClick={onFechar}>Fechar</button></div>
        <div className="rj-b">
          <p className="rj-nota" style={{ marginTop: 0 }}>Cliente: <b><ClienteNome c={pedido} /></b><br />Representante: <b>{pedido.vendedor}</b> · {pedido.pecas ?? 0} peças</p>
          <label className="rj-fl" style={{ display: "flex", flexDirection: "column", alignItems: "stretch", gap: 4 }}>
            O que precisa ajustar?
            <textarea autoFocus rows={4} maxLength={400} value={motivo} placeholder="Ex.: Acrescentar 4 mantas na cor cobre"
              onChange={(e) => setMotivo(e.target.value.replace(/^\s*(\p{Ll})/u, (_, l: string) => l.toUpperCase()))}
              style={{ resize: "vertical", border: "1px solid #cfd7e3", borderRadius: 4, padding: 8, font: "inherit", fontSize: 14 }} />
          </label>
          <p className="rj-nota">Enquanto estiver com o representante, o pedido <b>não vai ao Syntech</b>.</p>
          {erro && <p className="rj-nota" style={{ color: "var(--ds-danger,#B91C1C)" }}>{erro}</p>}
        </div>
        <div className="rj-f"><span className="sp" /><button type="button" className="rj-btn" onClick={onFechar}>Cancelar</button><button type="button" className="rj-btn pri" disabled={motivo.trim().length < 3 || salvando} onClick={confirmar}>{salvando ? "Devolvendo…" : "Devolver"}</button></div>
      </div>
    </div>
  );
}
