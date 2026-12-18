import { Fragment, useEffect, useMemo, useState } from "react";
import { api, type PedidoTimeline } from "../api";
import { brLong, dur, FASE_INFO, FASES_ORDEM, transpNome } from "../expedicaoUtil";
import "../tecelagem-nova.css";
import ClienteNome, { casaCliente, textoCliente } from "../components/ClienteNome";

// TODOS OS PEDIDOS (menu Produção) — rastreio geral no visual padrão dos setores: faixa azul-marinho, abas por fase com
// contadores, tabela única agrupada por mês, rodapé fixo e janela com a linha do tempo. Só leitura (mesmos dados de antes).
const opCod = (o: PedidoTimeline) => (o.codigo_pai ? "Explosão " + o.codigo_pai : "OP " + (o.numero_erp || o.pedido_id.slice(0, 6)));
const SITUACOES: Record<string, { value: string; label: string }[]> = {
  estoque: [{ value: "aguardando", label: "Aguardando" }, { value: "fazendo", label: "Separando" }, { value: "pronto", label: "Pronto" }],
  tecelagem: [{ value: "aguardando", label: "Aguardando" }, { value: "fazendo", label: "Tecendo" }, { value: "pronto", label: "Tecidos" }],
  passadoria: [{ value: "aguardando", label: "Aguardando" }, { value: "fazendo", label: "Passando" }],
  corte: [{ value: "aguardando", label: "Aguardando" }, { value: "fazendo", label: "Cortando" }, { value: "pronto", label: "Cortados" }],
  costura: [{ value: "aguardando", label: "Aguardando" }, { value: "fazendo", label: "Em costura" }, { value: "defeito", label: "Voltou com defeito" }],
  revisao: [{ value: "aguardando", label: "Aguardando" }, { value: "fazendo", label: "Revisando" }],
  expedicao: [{ value: "aguardando", label: "Aguardando" }, { value: "expedindo", label: "Expedindo" }],
  fiscal: [{ value: "aguardando", label: "Aguardando" }, { value: "cotando", label: "Cotando frete" }],
  transporte: [{ value: "aguardando", label: "Aguardando" }, { value: "enviado", label: "Enviado" }],
};
const PARTES_OPC = [{ value: "parte-1", label: "Parte 1" }, { value: "parte-2", label: "Parte 2" }, { value: "parte-unica", label: "Única" }, { value: "pronta-entrega", label: "Kit" }];
const SETOR_PRODUCAO = ["tecelagem", "passadoria", "corte", "costura", "revisao"];
const nomeFase = (f: string) => (f === "estoque" ? "Separação" : FASE_INFO[f]?.nome || f);
const situLabel = (setor: string, st: string) => SITUACOES[setor]?.find((s) => s.value === st)?.label || st;
const NOMES_MES = ["", "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const mesLongo = (m: string) => (m === "sem-data" ? "Sem data" : `${NOMES_MES[Number(m.split("-")[1])] || m} de ${m.split("-")[0]}`);
const mesDe = (o: PedidoTimeline) => (o.data_pedido || o.created_at || "").slice(0, 7) || "sem-data";
// dias até a entrega (negativo = atrasado); pedido já entregue não conta atraso
function diasPara(d: string | null): number | null {
  if (!d) return null;
  const t = new Date(d.slice(0, 10) + "T00:00:00").getTime();
  if (!Number.isFinite(t)) return null;
  const h = new Date(); h.setHours(0, 0, 0, 0);
  return Math.round((t - h.getTime()) / 86400000);
}

const Ico = ({ d, s = 15 }: { d: string; s?: number }) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">{d.split("|").map((p, i) => <path key={i} d={p} />)}</svg>;
const D = { list: "M8 6h13|M8 12h13|M8 18h13|M3 6h.01|M3 12h.01|M3 18h.01", search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z|M20 20l-3.2-3.2", refresh: "M21 12a9 9 0 1 1-2.6-6.4|M21 3v6h-6", max: "M8 3H5a2 2 0 0 0-2 2v3|M16 3h3a2 2 0 0 1 2 2v3|M8 21H5a2 2 0 0 1-2-2v-3|M16 21h3a2 2 0 0 0 2-2v-3" };

function Progresso({ idx }: { idx: number }) {
  return (
    <span style={{ display: "inline-flex", gap: 3 }} aria-label={`Fase ${nomeFase(FASES_ORDEM[idx] || "")}`}>
      {FASES_ORDEM.map((f, i) => <i key={f} title={nomeFase(f)} style={{ width: 12, height: 8, borderRadius: 2, background: i < idx ? "var(--teal)" : i === idx ? "var(--navy)" : "#DDE2EA" }} />)}
    </span>
  );
}

export function TodosPedidos() {
  const [pedidos, setPedidos] = useState<PedidoTimeline[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [mes, setMes] = useState("");
  const [aba, setAba] = useState("");
  const [situacao, setSituacao] = useState("");
  const [parte, setParte] = useState("");
  const [soUrg, setSoUrg] = useState(false);
  const [busca, setBusca] = useState("");
  const [maxi, setMaxi] = useState(false);
  const [aberto, setAberto] = useState<PedidoTimeline | null>(null);

  function recarregar() {
    setCarregando(true); setErro("");
    api.todosPedidos().then((d) => Array.isArray(d) && setPedidos(d)).catch(() => setErro("Não consegui carregar os pedidos.")).finally(() => setCarregando(false));
  }
  useEffect(recarregar, []);
  const trocarAba = (f: string) => { setAba(f); setSituacao(""); setParte(""); setSoUrg(false); };

  const meses = useMemo(() => [...new Set(pedidos.map(mesDe).filter((m) => m !== "sem-data"))].sort().reverse(), [pedidos]);
  const q = busca.trim().toLowerCase();
  const base = useMemo(() => pedidos.filter((o) => (!mes || mesDe(o) === mes) && (!q || (o.numero_erp || "").toLowerCase().includes(q) || (o.codigo_pai || "").toLowerCase().includes(q) || casaCliente(o, q))), [pedidos, mes, q]);
  const linhas = useMemo(() => base.filter((o) => (!aba || o.faseAtual === aba) && (!situacao || (o.situacoes || []).includes(situacao)) && (!parte || (o.partesNoSetor || []).includes(parte)) && (!soUrg || o.prioridade)), [base, aba, situacao, parte, soUrg]);
  const grupos = useMemo(() => {
    const m = new Map<string, PedidoTimeline[]>();
    for (const o of linhas) (m.get(mesDe(o)) || m.set(mesDe(o), []).get(mesDe(o))!).push(o);
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [linhas]);
  const totPecas = linhas.reduce((s, o) => s + (Number(o.pecas) || 0), 0);
  const producao = SETOR_PRODUCAO.includes(aba);
  let n = 0;

  return (
    <div className={"tnv tnv-app" + (maxi ? " tnv-max" : "")}>
      <div className="tnv-faixa">
        <span className="tnv-fic"><Ico d={D.list} s={18} /></span>
        <h1>Todos os Pedidos</h1>
        <span className="tnv-fsp" />
      </div>

      <div className="tnv-tools" style={{ flexWrap: "wrap" }}>
        <label className="tnv-search"><Ico d={D.search} s={16} /><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar pedido, OP, explosão ou cliente…" /></label>
        <select className="tnv-tbtn" value={mes} onChange={(e) => setMes(e.target.value)} aria-label="Mês">
          <option value="">Todos os meses</option>
          {meses.map((m) => <option key={m} value={m}>{mesLongo(m)}</option>)}
        </select>
        {SITUACOES[aba] && (
          <select className="tnv-tbtn" value={situacao} onChange={(e) => setSituacao(e.target.value)} aria-label="Situação">
            <option value="">Todas as situações</option>
            {SITUACOES[aba].map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        )}
        {producao && (
          <select className="tnv-tbtn" value={parte} onChange={(e) => setParte(e.target.value)} aria-label="Parte">
            <option value="">Todas as partes</option>
            {PARTES_OPC.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </select>
        )}
        {producao && <button className={"tnv-tbtn" + (soUrg ? " on" : "")} onClick={() => setSoUrg((v) => !v)}>Só urgentes</button>}
        <button className="tnv-tbtn ic" onClick={recarregar}><Ico d={D.refresh} />Atualizar</button>
        <button className={"tnv-tbtn ic" + (maxi ? " on" : "")} onClick={() => setMaxi((v) => !v)}><Ico d={D.max} />Maximizar</button>
      </div>

      <div className="tnv-dtabs-wrap">
        <div className="tnv-dtabs cmp">
          {[["", "Todos"], ["estoque", "Separação"], ...FASES_ORDEM.map((f) => [f, nomeFase(f)])].map(([k, nm]) => (
            <button key={k || "todos"} className={"tnv-dtab" + (aba === k ? " on" : "")} onClick={() => trocarAba(k)}>
              <span className="main"><span className="nm">{nm}</span></span><span className="ct">{k ? base.filter((o) => o.faseAtual === k).length : base.length}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="tnv-tblbox">
        <div className="tnv-scroll">
          {carregando ? <div className="tnv-vaz2">Carregando…</div> : erro ? <div className="tnv-vaz2">{erro}</div> : (
            <table className="tnv-grid" style={{ width: "100%", minWidth: 1200 }}>
              <colgroup>{["140px", "auto", "88px", "70px", "112px", "150px", "150px", "130px", "104px", "104px", "74px"].map((w, i) => <col key={i} style={{ width: w === "auto" ? undefined : w }} />)}</colgroup>
              <thead><tr><th>Pedido</th><th>Cliente</th><th>Tipo</th><th className="r">Peças</th><th>Fase atual</th><th>Situação</th><th>Andamento</th><th>Transportadora</th><th>Pedido em</th><th>Entrega</th><th className="r">Dias</th></tr></thead>
              <tbody>
                {linhas.length === 0 && <tr><td colSpan={11}><div className="tnv-vaz2">— nenhum pedido neste filtro</div></td></tr>}
                {grupos.map(([m, lista]) => (
                  <Fragment key={m}>
                    <tr style={{ cursor: "default" }}><td colSpan={11} style={{ background: "#EEF1F5", fontWeight: 700, color: "var(--navy)", padding: "6px 12px" }}>{mesLongo(m)} <span style={{ color: "var(--muted)", fontWeight: 600 }}>· {lista.length} pedido(s)</span></td></tr>
                    {lista.map((o) => {
                      const dias = o.faseAtual === "entregue" ? null : diasPara(o.data_entrega);
                      const sit = (o.situacoes || []).map((s) => situLabel(o.faseAtual, s)).join(" · ");
                      return (
                        <tr key={o.pedido_id} className={n++ % 2 ? "alt" : ""} onClick={() => setAberto(o)} title="Ver a linha do tempo">
                          <td style={{ whiteSpace: "nowrap", textOverflow: "ellipsis" }} title={opCod(o)}><b className="tnv-num">{opCod(o)}</b></td>
                          <td style={{ whiteSpace: "nowrap", textOverflow: "ellipsis" }}><ClienteNome c={o} /></td>
                          <td>{o.tipo}</td>
                          <td className="r tnv-num" style={{ fontWeight: 700 }}>{o.pecas}</td>
                          <td style={{ fontWeight: 600 }}>{nomeFase(o.faseAtual)}</td>
                          <td style={{ color: (o.situacoes || []).includes("defeito") ? "var(--red)" : "var(--teal-ink)", fontWeight: 600 }}>{sit || "—"}{o.prioridade && <div style={{ fontSize: 11, color: "var(--red)" }}>Urgente</div>}</td>
                          <td>{o.faseAtual === "estoque" ? "—" : <Progresso idx={o.idx} />}</td>
                          <td>{o.transportadora ? transpNome(o.transportadora) : "—"}</td>
                          <td className="tnv-num">{brLong(o.data_pedido)}</td>
                          <td className="tnv-num">{brLong(o.data_entrega)}</td>
                          <td className="r tnv-num" style={{ color: dias != null && dias < 0 ? "var(--red)" : "var(--muted)", fontWeight: 700 }}>{dias == null ? "—" : dias + "d"}</td>
                        </tr>
                      );
                    })}
                  </Fragment>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="tnv-foot acoes">
        <span>Pedidos exibidos: <b>{linhas.length}</b></span>
        <span>Peças exibidas: <b className="tnv-num">{totPecas}</b></span>
        <span className="sp" />
        <span>Clique em um pedido para ver a linha do tempo</span>
      </div>

      {aberto && <Linha pedido={aberto} onFechar={() => setAberto(null)} />}
    </div>
  );
}

function Linha({ pedido, onFechar }: { pedido: PedidoTimeline; onFechar: () => void }) {
  return (
    <div className="rj-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="rj" role="dialog" aria-label="Linha do tempo" style={{ width: "min(760px,96vw)", height: "min(680px,92vh)" }}>
        <div className="rj-h"><b>{opCod(pedido)} · {textoCliente(pedido)}</b><button type="button" onClick={onFechar}>Fechar</button></div>
        <div className="rj-b">
          <p className="rj-nota">{pedido.pecas} peças · pedido {brLong(pedido.data_pedido)} · entrega {brLong(pedido.data_entrega)}</p>
          <div className="rj-s">Linha do tempo</div>
          <table className="rj-tb">
            <thead><tr><th>Fase</th><th style={{ width: 140 }}>Entrou em</th><th style={{ width: 180 }}>Tempo na fase</th></tr></thead>
            <tbody>
              {pedido.passagens.length === 0 && <tr><td colSpan={3}>Sem registro de passagem.</td></tr>}
              {pedido.passagens.map((p, i) => (
                <tr key={i}><td style={{ fontWeight: 600 }}>{nomeFase(p.fase)}{p.atual && <span style={{ marginLeft: 8, color: "var(--ds-teal,#0F766E)", fontSize: 12 }}>aqui agora</span>}</td><td>{brLong(p.entrouEm)}</td><td>{dur(p.duracaoMin)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="rj-f"><span className="sp" /><button type="button" className="rj-btn" onClick={onFechar}>Fechar</button></div>
      </div>
    </div>
  );
}
