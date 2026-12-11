// JANELA DE PAUSA — componente COMPARTILHADO do Design System (serve a todos os setores da
// produção; começa na Tecelagem). Abre ao clicar em "Pausar": escolhe o MOTIVO (obrigatório) e
// uma observação opcional. O cronômetro só para DEPOIS de confirmar — cancelar/fechar não pausa.
// Não cria regra de negócio: só chama api.pausarProducao (que valida no backend e grava o histórico).
import { useEffect, useRef, useState } from "react";
import ClienteNome from "../components/ClienteNome";
import { api, type CardProducao } from "../api";

const IcPause = ({ s = 16 }: { s?: number }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="currentColor"><path d="M7 4h3v16H7zM14 4h3v16h-3z" /></svg>
);
const IcX = ({ s = 14 }: { s?: number }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
);

const numCompacto = (c: CardProducao) => {
  const n = (c.codigo_pai ? "" : c.numero_erp) || "";
  return n.includes(",") ? n.split(",")[0].trim() + "…" : n || "—";
};
const parteLabel = (p?: string) => {
  const base = (p || "").split("@")[0].split("#")[0]; // "@setor" = remessa parcial; "#op" = desmembrado
  return base === "parte-2" ? "Parte 2" : base === "parte-unica" ? "Parte única" : base === "pronta-entrega" ? "Pronta entrega" : "Parte 1";
};

export function JanelaPausa({ card, setor, onFechar, onConfirmado }: {
  card: CardProducao;
  setor: string;
  onFechar: () => void;
  onConfirmado: () => void;
}) {
  const [motivos, setMotivos] = useState<{ id: string; nome: string }[] | null>(null);
  const [motivoId, setMotivoId] = useState("");
  const [obs, setObs] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");
  const fechado = useRef(false);

  useEffect(() => {
    let vivo = true;
    api.pausaMotivos(setor).then((l) => { if (vivo) setMotivos(Array.isArray(l) ? l : []); }).catch(() => { if (vivo) setMotivos([]); });
    return () => { vivo = false; };
  }, [setor]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !salvando) onFechar(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [salvando, onFechar]);

  async function confirmar() {
    if (!motivoId) { setErro("Escolha o motivo da pausa."); return; }
    if (salvando || fechado.current) return;
    setSalvando(true); setErro("");
    try {
      const r = await api.pausarProducao(card.pedido_id, card.parte, motivoId, obs.trim());
      if (r.error) { setErro(r.msg || "Não consegui pausar."); setSalvando(false); return; }
      fechado.current = true;
      onConfirmado();
    } catch {
      setErro("Não consegui pausar. Tente de novo.");
      setSalvando(false);
    }
  }

  const tempo = card.pecas ? `${card.pecas} peças` : "";

  return (
    <div className="ds-dlg-bg" onMouseDown={(e) => { if (e.target === e.currentTarget && !salvando) onFechar(); }}>
      <div className="ds-pw" role="dialog" aria-modal="true">
        <div className="ds-pw-t">
          <span className="ds-pw-ic"><IcPause s={17} /></span>
          <span className="ds-pw-tt">Pausar produção</span>
          <button className="ds-pw-x" title="fechar" disabled={salvando} onClick={onFechar}><IcX /></button>
        </div>
        <div className="ds-pw-sub">
          Pedido <b>{numCompacto(card)}</b> · <ClienteNome c={card} /> · {parteLabel(card.parte)}{tempo ? <> · <b>{tempo}</b></> : null}
        </div>
        <div className="ds-pw-b">
          <p className="ds-pw-lbl">Motivo da pausa <span className="req">*</span></p>
          <div className="ds-pw-mot">
            {motivos === null ? (
              <div className="ds-pw-load">Carregando motivos…</div>
            ) : motivos.length === 0 ? (
              <div className="ds-pw-load">Nenhum motivo cadastrado para este setor. Peça ao Master para cadastrar em Configurações › Motivos de pausa.</div>
            ) : motivos.map((m) => (
              <button key={m.id} type="button" className={"ds-pw-op" + (motivoId === m.id ? " on" : "")} onClick={() => { setMotivoId(m.id); setErro(""); }}>
                <span className="rad" />{m.nome}
              </button>
            ))}
          </div>
          <p className="ds-pw-lbl">Observação <span className="opt">(opcional)</span></p>
          <textarea className="ds-pw-obs" value={obs} maxLength={500} onChange={(e) => setObs(e.target.value)} placeholder="Ex.: aguardando chegada do fio do fornecedor." />
          {erro ? <div className="ds-pw-erro">{erro}</div> : <div className="ds-pw-hint"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><path d="M12 8v4M12 16h.01M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z" /></svg>O tempo de produção fica congelado enquanto estiver em pausa.</div>}
        </div>
        <div className="ds-df">
          <button className="ds-btn ds-sec" disabled={salvando} onClick={onFechar}>Cancelar</button>
          <button className="ds-btn ds-pausa" disabled={salvando || !motivoId} onClick={confirmar}>
            <IcPause s={14} />{salvando ? "Pausando…" : "Confirmar pausa"}
          </button>
        </div>
      </div>
    </div>
  );
}
