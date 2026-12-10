// Quadro do pedido INCOMPLETO na conferência da Expedição (pedido no livro de saldos): quanto chegou, onde está o resto,
// entregas parciais já autorizadas e o botão do administrador.
import { useEffect, useState } from "react";
import { api, type ExpedicaoParcial, type CardExpedicao, type PedidoDaExplosao } from "../api";
import { MedidasModal } from "./MedidasModal";
import { TabelaPedidos } from "./PedidosExplosao";
import { dialog } from "../ds/dialog";

const SETOR: Record<string, string> = { estoque: "Separação", tecelagem: "Tecelagem", passadoria: "Passadoria", corte: "Corte", costura: "Costura", revisao: "Revisão" };

export function EntregaParcialBox({ pedidoId, cliente, codigo, bipados, onIncompleto }: { pedidoId: string; cliente: string; codigo: string; bipados: number; onIncompleto: (v: boolean) => void }) {
  const [medidas, setMedidas] = useState<CardExpedicao | null>(null); // medidas e pesos da entrega recém-autorizada
  const [d, setD] = useState<ExpedicaoParcial | null>(null);
  const [motivo, setMotivo] = useState("");
  const [gravando, setGravando] = useState(false);
  const [aberto, setAberto] = useState(false);
  const [cancelando, setCancelando] = useState<number | null>(null);
  const [motivoC, setMotivoC] = useState("");
  const [msg, setMsg] = useState<{ t: string; erro?: boolean } | null>(null);

  const carregar = () => api.expedicaoParcial(pedidoId).then((r) => { setD(r); onIncompleto(!!r.no_livro && (r.chegou ?? 0) < (r.total ?? 0)); }).catch(() => {});
  useEffect(() => { carregar(); /* eslint-disable-next-line */ }, [pedidoId, bipados]);

  if (!d?.no_livro) return null;
  const total = d.total || 0, chegou = d.chegou || 0, saiu = d.saiu || 0, prontas = d.bipadas_prontas || 0;
  const incompleto = chegou < total;
  if (!incompleto && !(d.entregas || []).length && !d.explosao) return null;

  // explosão: libera UM pedido completo, sem esperar os outros
  async function liberar(p: PedidoDaExplosao) {
    if (gravando) return;
    if (!(await dialog.confirmar({ titulo: `Liberar o pedido ${p.origem}?`, texto: `${p.codigos} peça(s) de ${p.cliente} seguem para o Fiscal. Os outros pedidos continuam em produção.` }))) return;
    setGravando(true); setMsg(null);
    try {
      const r = await api.autorizarParcial(pedidoId, { motivo: "", volumes: "", pecas: p.bipadas, origem: p.origem });
      setMedidas({ pedido_id: r.id, numero_erp: `${codigo} · E${r.seq}`, cliente_nome: p.cliente, volumes: null } as unknown as CardExpedicao);
      setMsg({ t: `Pedido ${p.origem} liberado: ${r.pecas} peça(s). Seguiu para o Fiscal.` });
    } catch (e) {
      setMsg({ t: (e as Error).message, erro: true });
    } finally { setGravando(false); await carregar(); }
  }

  async function cancelar(seq: number) {
    if (!motivoC.trim() || gravando) return;
    setGravando(true); setMsg(null);
    try {
      await api.cancelarParcial(pedidoId, seq, motivoC.trim());
      setMsg({ t: `Entrega ${seq} cancelada: as peças voltaram para a Expedição.` });
      setCancelando(null); setMotivoC("");
    } catch (e) {
      setMsg({ t: (e as Error).message, erro: true });
    } finally { setGravando(false); await carregar(); }
  }

  async function autorizar() {
    if (gravando || !motivo.trim() || !prontas) return;
    if (!(await dialog.confirmar({ titulo: "Autorizar entrega parcial?", texto: `${prontas} peça(s) já bipadas saem agora. O pedido continua na Expedição até completar ${total}.` }))) return;
    setGravando(true); setMsg(null);
    try {
      const r = await api.autorizarParcial(pedidoId, { motivo: motivo.trim(), volumes: "", pecas: prontas });
      setMedidas({ pedido_id: r.id, numero_erp: `${codigo} · E${r.seq}`, cliente_nome: cliente, volumes: null } as unknown as CardExpedicao);
      setMsg({ t: `Entrega parcial ${r.seq} autorizada: ${r.pecas} peça(s). Seguiu para o Fiscal.` });
      setMotivo(""); setAberto(false);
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
      {d.explosao && (
        <TabelaPedidos pedidos={d.explosao} acao={(p) => d.admin && d.ativo && p.pronto && d.explosao!.some((o) => o.origem !== p.origem && !o.cancelado && o.total > o.saiu)
          ? <button className="tnv-ab pri" disabled={gravando || p.bipadas < p.codigos || !p.codigos} onClick={() => liberar(p)}>{p.bipadas < p.codigos ? `Bipadas ${p.bipadas}/${p.codigos}` : "Liberar"}</button>
          : null} />
      )}
      {(d.entregas || []).map((e) => (
        <div key={e.seq} className="tnv-parc-e">
          Entrega {e.seq}: {e.pecas} peça(s) · autorizada por {e.autorizado_por || "—"} · {new Date(e.criado_em.replace(" ", "T") + "Z").toLocaleDateString("pt-BR")} · {e.motivo}
          {e.cancelada_em ? <b> · CANCELADA por {e.cancelada_por || "—"}: {e.cancelada_motivo}</b> : null}
          {d.admin && d.ativo && !!e.pode_cancelar && cancelando !== e.seq && <button className="tnv-ab sec" onClick={() => { setCancelando(e.seq); setMotivoC(""); }}>Cancelar entrega</button>}
          {cancelando === e.seq && (
            <div className="tnv-parc-f">
              <input placeholder="Motivo do cancelamento" value={motivoC} onChange={(ev) => setMotivoC(ev.target.value)} />
              <button className="tnv-ab sec" onClick={() => setCancelando(null)}>Voltar</button>
              <button className="tnv-ab pri" disabled={!motivoC.trim() || gravando} onClick={() => cancelar(e.seq)}>Confirmar cancelamento</button>
            </div>
          )}
        </div>
      ))}
      {incompleto && (d.pendentes || []).length > 0 && (
        <details>
          <summary>Onde estão as peças que faltam</summary>
          {(d.pendentes || []).map((p) => <div key={p.chave + p.setor} className="tnv-parc-e">{p.nome}: {p.qtd} na {SETOR[p.setor] || p.setor}{p.retrabalho ? ` (${p.retrabalho} em retrabalho)` : ""}</div>)}
        </details>
      )}
      {medidas && <MedidasModal card={medidas} onFechar={() => setMedidas(null)} onSalvar={async (vols) => { await api.atualizarExpedicao(medidas.pedido_id, { volumes: vols }); setMedidas(null); }} />}
      {aberto && incompleto && (
        <div className="tnv-parc-f">
          <input placeholder="Motivo da entrega parcial" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
          <button className="tnv-ab pri" disabled={!motivo.trim() || !prontas || gravando} onClick={autorizar}>{gravando ? "Gravando…" : `Autorizar saída de ${prontas} bipada(s)`}</button>
        </div>
      )}
    </div>
  );
}
