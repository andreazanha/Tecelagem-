// Quadro do pedido INCOMPLETO na conferência da Expedição (pedido no livro de saldos): quanto chegou, onde está o resto,
// entregas parciais já autorizadas e o botão do administrador.
import { useEffect, useState } from "react";
import { api, type ExpedicaoParcial } from "../api";
import { dialog } from "../ds/dialog";

const SETOR: Record<string, string> = { tecelagem: "Tecelagem", passadoria: "Passadoria", corte: "Corte", costura: "Costura", revisao: "Revisão" };

export function EntregaParcialBox({ pedidoId, bipados, onIncompleto }: { pedidoId: string; bipados: number; onIncompleto: (v: boolean) => void }) {
  const [d, setD] = useState<ExpedicaoParcial | null>(null);
  const [motivo, setMotivo] = useState("");
  const [volumes, setVolumes] = useState("");
  const [gravando, setGravando] = useState(false);
  const [aberto, setAberto] = useState(false);
  const [msg, setMsg] = useState<{ t: string; erro?: boolean } | null>(null);

  const carregar = () => api.expedicaoParcial(pedidoId).then((r) => { setD(r); onIncompleto(!!r.no_livro && (r.chegou ?? 0) < (r.total ?? 0)); }).catch(() => {});
  useEffect(() => { carregar(); /* eslint-disable-next-line */ }, [pedidoId, bipados]);

  if (!d?.no_livro) return null;
  const total = d.total || 0, chegou = d.chegou || 0, saiu = d.saiu || 0, prontas = d.bipadas_prontas || 0;
  const incompleto = chegou < total;
  if (!incompleto && !(d.entregas || []).length) return null;

  async function autorizar() {
    if (gravando || !motivo.trim() || !prontas) return;
    if (!(await dialog.confirmar({ titulo: "Autorizar entrega parcial?", texto: `${prontas} peça(s) já bipadas saem agora. O pedido continua na Expedição até completar ${total}.` }))) return;
    setGravando(true); setMsg(null);
    try {
      const r = await api.autorizarParcial(pedidoId, { motivo: motivo.trim(), volumes: volumes.trim(), pecas: prontas });
      setMsg({ t: `Entrega parcial ${r.seq} autorizada: ${r.pecas} peça(s).` });
      setMotivo(""); setVolumes(""); setAberto(false);
    } catch (e) {
      setMsg({ t: (e as Error).message, erro: true });
    } finally { setGravando(false); await carregar(); }
  }

  return (
    <div className="tnv-parc">
      {msg && <div className={"tnv-cost-msg" + (msg.erro ? " er" : "")}>{msg.t}</div>}
      <div className="tnv-parc-t">
        <b>{incompleto ? "Pedido incompleto" : "Pedido completo"}</b>
        <span>{total} no pedido · {chegou} na Expedição · {saiu} já enviadas · {total - chegou} faltando chegar</span>
        {incompleto && d.admin && d.ativo && <button className="tnv-ab" onClick={() => setAberto((v) => !v)}>{aberto ? "Fechar" : "Entrega parcial"}</button>}
      </div>
      {(d.entregas || []).map((e) => (
        <div key={e.seq} className="tnv-parc-e">Entrega {e.seq}: {e.pecas} peça(s) · autorizada por {e.autorizado_por || "—"} · {new Date(e.criado_em.replace(" ", "T") + "Z").toLocaleDateString("pt-BR")}{e.volumes ? ` · ${e.volumes} volume(s)` : ""} · {e.motivo}</div>
      ))}
      {incompleto && (d.pendentes || []).length > 0 && (
        <details>
          <summary>Onde estão as peças que faltam</summary>
          {(d.pendentes || []).map((p) => <div key={p.chave + p.setor} className="tnv-parc-e">{p.nome}: {p.qtd} na {SETOR[p.setor] || p.setor}</div>)}
        </details>
      )}
      {aberto && incompleto && (
        <div className="tnv-parc-f">
          <input placeholder="Motivo da entrega parcial" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
          <input placeholder="Volumes" inputMode="numeric" value={volumes} onChange={(e) => setVolumes(e.target.value)} />
          <button className="tnv-ab pri" disabled={!motivo.trim() || !prontas || gravando} onClick={autorizar}>{gravando ? "Gravando…" : `Autorizar saída de ${prontas} bipada(s)`}</button>
        </div>
      )}
    </div>
  );
}
