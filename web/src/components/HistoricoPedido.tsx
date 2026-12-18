// Aba "Histórico" das janelas de pedido dos setores: a mesma linha do tempo da Central de Pedidos
// (quem fez o quê e quando), carregada pelo pedido de PRODUÇÃO. Só leitura.
import { useEffect, useState } from "react";
import { api } from "../api";

const dataHora = (v: string) => {
  const m = String(v || "").match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return v || "—";
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])); // gravado em UTC (sem fuso) → horário de Brasília
  return d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

export default function HistoricoPedido({ pedidoId }: { pedidoId: string }) {
  const [d, setD] = useState<Awaited<ReturnType<typeof api.historicoPedidoProducao>> | null>(null);
  const [erro, setErro] = useState("");
  useEffect(() => {
    let vivo = true; setD(null); setErro("");
    api.historicoPedidoProducao(pedidoId).then((x) => { if (vivo) setD(x); }).catch((e) => { if (vivo) setErro((e as Error).message || "Não consegui carregar o histórico."); });
    return () => { vivo = false; };
  }, [pedidoId]);
  if (erro) return <div className="tnv-win-vaz">{erro}</div>;
  if (!d) return <div className="tnv-win-vaz">Carregando o histórico…</div>;
  if (!d.permitido) return <div className="tnv-win-vaz">Você não tem permissão para consultar o histórico.</div>;
  if (!d.eventos.length) return <div className="tnv-win-vaz">Ainda não há registros neste pedido.</div>;
  return (
    <div style={{ overflow: "auto", maxHeight: "100%" }}>
      <table className="ds-itab">
        <thead><tr><th>Data e hora</th><th>O que aconteceu</th><th>Quem</th><th>Alteração</th></tr></thead>
        <tbody>{d.eventos.map((e, i) => (
          <tr key={i}><td className="ds-num">{dataHora(e.em)}</td><td>{e.descricao}</td><td>{e.usuario || "—"}</td><td>{e.antes != null || e.depois != null ? `${e.antes ?? "—"} → ${e.depois ?? "—"}` : "—"}</td></tr>
        ))}</tbody>
      </table>
    </div>
  );
}
