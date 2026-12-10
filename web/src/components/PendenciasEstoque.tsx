// Peças de estoque que ainda precisam de conferência física: devolução (pedido alterado/cancelado) e defeito.
import { useEffect, useState } from "react";
import { api, type PendenciaEstoque } from "../api";
import { Janela } from "./Retrabalho";

export function BotaoPendencias({ onMudou }: { onMudou: () => void }) {
  const [itens, setItens] = useState<PendenciaEstoque[]>([]);
  const [aberto, setAberto] = useState(false);
  const [msg, setMsg] = useState("");
  const carregar = () => api.pendenciasEstoque().then((d) => setItens(d.itens)).catch(() => {});
  useEffect(() => { carregar(); }, []);
  if (!itens.length && !aberto) return null;

  async function conferir(p: PendenciaEstoque, resultado: "ok" | "defeito" | "baixado") {
    setMsg("");
    try { await api.conferirPendenciaEstoque(p.id, resultado); await carregar(); onMudou(); }
    catch (e) { setMsg((e as Error).message); }
  }

  return (
    <>
      <button className="tnv-tbtn ic" onClick={() => { setMsg(""); setAberto(true); carregar(); }}>Conferir estoque ({itens.length})</button>
      {aberto && (
        <Janela titulo="Peças de estoque para conferir" onFechar={() => setAberto(false)}>
          {msg && <div className="tnv-cost-msg">{msg}</div>}
          <table className="tnv-ex">
            <thead><tr><th>Pedido</th><th>Peça</th><th>Etiqueta</th><th>Motivo</th><th /></tr></thead>
            <tbody>
              {itens.length ? itens.map((p) => (
                <tr key={p.id}>
                  <td><b>{p.numero_erp || "—"}</b></td>
                  <td>{[p.ref, p.cor, p.tamanho].filter(Boolean).join(" · ")}</td>
                  <td>{p.etiqueta || "—"}</td>
                  <td>{p.tipo === "defeito" ? "Defeito: " : "Devolver: "}{p.motivo}</td>
                  <td className="a">
                    {p.tipo === "devolucao" ? (
                      <>
                        <button className="tnv-ab pri" onClick={() => conferir(p, "ok")}>Voltou ao estoque</button>{" "}
                        <button className="tnv-ab sec" onClick={() => conferir(p, "defeito")}>Com defeito</button>
                      </>
                    ) : <button className="tnv-ab sec" title="O estoque desta peça já foi acertado no Syntech" onClick={() => conferir(p, "baixado")}>Acertado no Syntech</button>}
                  </td>
                </tr>
              )) : <tr><td colSpan={5}>Nada para conferir.</td></tr>}
            </tbody>
          </table>
        </Janela>
      )}
    </>
  );
}
