// MUDAR O REPRESENTANTE de um pedido do catálogo (só administrador): ele passa a aparecer na área do representante escolhido.
// Já no Syntech: nada muda lá. Ainda não enviado: vai ao Syntech já com o novo representante (comissão).
import { useEffect, useState } from "react";
import ClienteNome from "./ClienteNome";
import { api, type LojaPedido } from "../api";
import { dialog } from "../ds/dialog";

export default function MudarRepresentante({ pedido, onFechar, onFeito }: { pedido: LojaPedido; onFechar: () => void; onFeito: () => void }) {
  const [reps, setReps] = useState<{ id: string; nome: string }[] | null>(null);
  const [rep, setRep] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");
  const atual = String(pedido.vendedor || "").trim();
  const noSyntech = ["enviado", "faturado"].includes(pedido.erp_sync_status);
  useEffect(() => { api.lojaRepresentantes().then((r) => setReps(r.representantes)).catch((e) => setErro((e as Error).message || "Não consegui carregar os representantes.")); }, []);

  async function confirmar() {
    setSalvando(true); setErro("");
    try {
      const r = await api.lojaMudarRepresentante(pedido.id, rep);
      onFeito();
      dialog.sucesso("Representante alterado", `O pedido agora está com ${r.vendedor}.${noSyntech ? " Nada mudou no Syntech." : ""}`);
    } catch (e) { setErro((e as Error).message || "Não consegui salvar."); }
    finally { setSalvando(false); }
  }

  return (
    <div className="rj-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="rj" role="dialog" aria-label="Mudar representante" style={{ width: "min(520px,96vw)", height: "auto", maxHeight: "92vh" }}>
        <div className="rj-h"><b>Mudar representante{pedido.erp_numero ? " · pedido nº " + pedido.erp_numero : ""}</b><button type="button" onClick={onFechar}>Fechar</button></div>
        <div className="rj-b">
          <p className="rj-nota" style={{ marginTop: 0 }}>Cliente: <b><ClienteNome c={pedido} /></b><br />Hoje está com: <b>{atual || "Cliente direto (sem representante)"}</b></p>
          <label className="rj-fl" style={{ display: "flex", flexDirection: "column", alignItems: "stretch", gap: 4 }}>
            Passar para
            <select value={rep} onChange={(e) => setRep(e.target.value)} disabled={!reps} style={{ height: 34 }}>
              <option value="">{reps ? "Escolha o representante" : "Carregando…"}</option>
              {(reps || []).filter((r) => r.nome.trim().toLowerCase() !== atual.toLowerCase()).map((r) => <option key={r.id} value={r.id}>{r.nome}</option>)}
            </select>
          </label>
          {noSyntech
            ? <p className="rj-nota">O pedido passa para a área desse representante. <b>Nada muda no Syntech</b> (número, itens, valores e comissão).</p>
            : <p className="rj-nota">O pedido passa para a área desse representante. Como <b>ainda não foi ao Syntech</b>, ele será enviado já com esse representante, e a <b>comissão</b> vai para ele.</p>}
          {erro && <p className="rj-nota" style={{ color: "var(--ds-danger,#B91C1C)" }}>{erro}</p>}
        </div>
        <div className="rj-f"><span className="sp" /><button type="button" className="rj-btn" onClick={onFechar}>Cancelar</button><button type="button" className="rj-btn pri" disabled={!rep || salvando} onClick={confirmar}>{salvando ? "Salvando…" : "Confirmar"}</button></div>
      </div>
    </div>
  );
}
