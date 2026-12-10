// EXPLOSÃO: onde está cada PEDIDO ORIGINAL de dentro dela (lido do livro de saldos) e cancelar um só.
import { useEffect, useState } from "react";
import { api, type ExplosaoLivro, type PedidoDaExplosao } from "../api";
import { Janela } from "./Retrabalho";
import { dialog } from "../ds/dialog";

const SETORES: [string, string][] = [["tecelagem", "Tecel."], ["passadoria", "Passad."], ["corte", "Corte"], ["costura", "Costura"], ["revisao", "Revisão"], ["expedicao", "Exped."]];

export function TabelaPedidos({ pedidos, acao }: { pedidos: PedidoDaExplosao[]; acao?: (p: PedidoDaExplosao) => React.ReactNode }) {
  return (
    <table className="tnv-ex">
      <thead><tr><th>Pedido</th><th>Cliente</th>{SETORES.map(([k, n]) => <th key={k} className="n">{n}</th>)}<th className="n">Retrab.</th><th className="n">Saiu</th><th className="n">Total</th><th /></tr></thead>
      <tbody>
        {pedidos.map((p) => (
          <tr key={p.origem} className={p.cancelado ? "canc" : p.pronto ? "ok" : ""}>
            <td><b>{p.origem}</b></td>
            <td>{p.cliente}{p.cancelado ? " · CANCELADO" : p.pronto ? " · completo" : ""}</td>
            {SETORES.map(([k]) => <td key={k} className="n">{p.setores[k] || "–"}</td>)}
            <td className="n">{p.retrabalho || "–"}</td>
            <td className="n">{p.saiu || "–"}</td>
            <td className="n"><b>{p.total}</b></td>
            <td className="a">{acao?.(p)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function BotaoExplosao({ setor, onMudou }: { setor: string; onMudou: () => void }) {
  const [d, setD] = useState<{ itens: ExplosaoLivro[]; admin: boolean } | null>(null);
  const [aberto, setAberto] = useState(false);
  const [msg, setMsg] = useState("");
  const carregar = () => api.explosoesLivro(setor).then(setD).catch(() => {});
  useEffect(() => { carregar(); /* eslint-disable-next-line */ }, [setor]);
  if (!d?.itens.length) return null;

  async function cancelar(e: ExplosaoLivro, p: PedidoDaExplosao) {
    const motivo = await dialog.perguntar(`Cancelar só o pedido ${p.origem} (${p.cliente}) da explosão ${e.codigo}? Os outros não mudam. Escreva o motivo:`);
    if (!motivo?.trim()) return;
    setMsg("");
    try {
      await api.cancelarPedidoDaExplosao(e.id, p.origem, motivo.trim());
      setMsg(`Pedido ${p.origem} cancelado.`);
      await carregar();
      onMudou();
    } catch (err) { setMsg((err as Error).message); }
  }

  return (
    <>
      <button className="tnv-tbtn ic" onClick={() => { setMsg(""); setAberto(true); carregar(); }}>Explosões ({d.itens.length})</button>
      {aberto && (
        <Janela titulo="Pedidos dentro de cada explosão" onFechar={() => setAberto(false)}>
          {msg && <div className="tnv-cost-msg">{msg}</div>}
          {d.itens.map((e) => (
            <div key={e.id} className="tnv-ex-bloco">
              <div className="tnv-ex-t">Explosão {e.codigo}</div>
              <TabelaPedidos pedidos={e.pedidos} acao={(p) => d.admin && !p.cancelado && !p.saiu ? <button className="tnv-ab sec" onClick={() => cancelar(e, p)}>Cancelar</button> : null} />
            </div>
          ))}
        </Janela>
      )}
    </>
  );
}
