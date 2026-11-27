// ============================================================================
// Tecelagem — VISUAL NOVO (experimental, só admin). Arquivo isolado e reversível.
// Reaproveita 100% dos dados e das AÇÕES reais (via props vindas do Quadro:
// onAcao fazer/finalizar/enviar, onPrioridade, onLiberar). NÃO cria regra de
// negócio, NÃO toca no back, no Syntech, no banco nem nas permissões.
//
// • Pausar/Retomar: aparece como ESTADO visual (status "pausado"). Hoje o back
//   ainda não gera esse estado, então em produção a lista de pausados fica
//   vazia; o botão só age quando existir a função no servidor (Fase 2). No modo
//   DEMONSTRAÇÃO, os pausados aparecem só pra avaliar o acabamento.
// • Modo DEMONSTRAÇÃO (demo.ts): quando ligado, a tela usa uma simulação local
//   (dados fictícios) — NUNCA grava no banco nem envia ao Syntech.
// ============================================================================
import { useEffect, useRef, useState, type ReactNode, type Dispatch, type SetStateAction, type CSSProperties } from "react";
import { api, type CardProducao } from "../api";
import { dialog } from "../ds/dialog";
import { isDemo } from "../demo";
import {
  type Acao, type QuadroCfg, podeAcao,
  basePart, galgaDe, ehRep, ehConsolidada, numCompacto, br, ordenarFila, desde,
} from "./Quadro";
import "../tecelagem-nova.css";

/* ── ícones (estilo Lucide; stroke 2, 24×24) ─────────────────────────────── */
const svg = (d: string, o: { fill?: boolean; w?: number } = {}) => (s: number) => (
  <svg width={o.w ?? s} height={o.w ?? s} viewBox="0 0 24 24" fill={o.fill ? "currentColor" : "none"} stroke={o.fill ? "none" : "currentColor"} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    {d.split("|").map((p, i) => <path key={i} d={p} />)}
  </svg>
);
const I = {
  file: svg("M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z|M14 2v6h6|M9 13h6|M9 17h4"),
  play: svg("M7 4.5v15l12-7.5z", { fill: true }),
  pause: svg("M7 4h3v16H7z|M14 4h3v16h-3z", { fill: true }),
  flag: svg("M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z|M4 22V15"),
  layers: svg("M12 2 21 7l-9 5-9-5 9-5z|M3 12l9 5 9-5|M3 17l9 5 9-5"),
  search: svg("M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z|M20 20l-3.2-3.2"),
  lock: svg("M5 11h14v10H5z|M8 11V7a4 4 0 0 1 8 0v4"),
  chevD: svg("M6 9l6 6 6-6"),
  chevR: svg("M9 6l6 6-6 6"),
  starO: svg("M12 3.3l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8L4.4 9.4l5.8-.8z"),
  starF: svg("M12 3.3l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8L4.4 9.4l5.8-.8z", { fill: true }),
  check: svg("M4 12l5 5L20 6"),
  printer: svg("M6 9V2h12v7|M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2|M6 14h12v8H6z"),
  tag: svg("M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4z|M7.5 7.5h.01"),
  list: svg("M8 6h13|M8 12h13|M8 18h13|M3 6h.01|M3 12h.01|M3 18h.01"),
  edit: svg("M12 20h9|M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"),
  x: svg("M18 6 6 18|M6 6l12 12"),
  min: svg("M5 12h14"),
  sq: svg("M5 5h14v14H5z"),
  rest: svg("M8 8V5h11v11h-3|M5 8h11v11H5z"),
  arrow: svg("M5 12h14|M12 5l7 7-7 7"),
  clock: svg("M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z|M12 8v4l3 2"),
  split: svg("M16 3h5v5|M21 3l-7 7|M8 21H3v-5|M3 21l7-7|M3 8V3h5"),
  back: svg("M9 14 4 9l5-5|M4 9h11a5 5 0 0 1 0 10h-1"),
  box: svg("M21 8l-9-5-9 5v8l9 5 9-5z|M3 8l9 5 9-5|M12 13v9"),
  yarn: svg("M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z|M8 5c3 3 3 11 0 14|M16 5c-3 3-3 11 0 14"),
  grid: svg("M4 6h16M4 12h16M4 18h16"),
};
const Icon = ({ i, s = 16 }: { i: (s: number) => ReactNode; s?: number }) => <>{i(s)}</>;

/* ── tipos de demonstração (só no modo demo) ─────────────────────────────── */
type ItemDemo = { ref: string; desc: string; cor: string; hex: string; tam: string; qtd: number };
type DemoCard = CardProducao & { _itens?: ItemDemo[]; _reunidos?: { num: string; cli: string }[] };

/* ── simulação (modo demonstração): cobre todos os estados. NUNCA grava. ──── */
function demoCards(): DemoCard[] {
  const dISO = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
  const minsAgo = (m: number) => new Date(Date.now() - m * 60000).toISOString();
  const alana: ItemDemo[] = [
    { ref: "1012", desc: "Manta Alana", cor: "Terracota", hex: "#b5603a", tam: "1,20 x 1,80", qtd: 10 },
    { ref: "1012", desc: "Manta Alana", cor: "Palha", hex: "#d9c39a", tam: "1,20 x 1,80", qtd: 8 },
    { ref: "2050", desc: "Capa Almofada Alana", cor: "Terracota", hex: "#b5603a", tam: "50 x 50", qtd: 12 },
  ];
  const balls: ItemDemo[] = [
    { ref: "0053", desc: "Manta Balls Queen", cor: "Bege Novo", hex: "#d2a86a", tam: "2,40 x 2,20", qtd: 12 },
    { ref: "0002", desc: "Almofada Balls", cor: "Maré", hex: "#5b8fd6", tam: "50 x 50", qtd: 24 },
    { ref: "0032", desc: "Almofada Balls", cor: "Maré", hex: "#5b8fd6", tam: "55 x 35", qtd: 12 },
  ];
  const c = (o: Partial<DemoCard>): DemoCard => ({ pedido_id: o.numero_erp || Math.random().toString(36).slice(2), parte: "parte-1", status: "aguardando", pecas: 0, cliente_nome: "—", ...o } as DemoCard);
  return [
    // PARTE 1
    c({ numero_erp: "10402", cliente_nome: "Lar Doce Lar Atacado", parte: "parte-1", status: "fazendo", pecas: 120, data_entrega: dISO(3), prioridade: 1, iniciado_em: minsAgo(134), _itens: alana }),
    c({ numero_erp: "10415", cliente_nome: "Atelier do Lar Enxovais", parte: "parte-1", status: "fazendo", pecas: 64, data_entrega: dISO(4), iniciado_em: minsAgo(100), pausado_em: minsAgo(10), pausa_seg: 0, pausa_motivo: "Falta de matéria-prima", _itens: alana }),
    c({ numero_erp: "10407", cliente_nome: "Decor Prime Casa", parte: "parte-1", status: "fazendo", pecas: 30, data_entrega: dISO(5), iniciado_em: minsAgo(48), _itens: alana }),
    c({ numero_erp: "10428", cliente_nome: "Casa & Lar Decorações", parte: "parte-1", status: "aguardando", pecas: 48, data_entrega: dISO(-2), prioridade: 1, _itens: alana }),
    c({ numero_erp: "10402,10419", codigo_pai: "204", cliente_nome: "Explosão · Kit Balls Queen", parte: "parte-1", status: "aguardando", pecas: 48, data_entrega: dISO(2), prioridade: 1, _itens: balls, _reunidos: [{ num: "10402", cli: "Lar Doce Lar Atacado" }, { num: "10419", cli: "Casa Nova Enxovais" }] }),
    c({ numero_erp: "10455", cliente_nome: "Mundo do Enxoval", parte: "parte-1", status: "aguardando", pecas: 24, data_entrega: dISO(1), _itens: alana }),
    c({ numero_erp: "10466", cliente_nome: "Encanto Casa Enxovais", parte: "parte-1", status: "aguardando", pecas: 36, data_entrega: dISO(7), _itens: alana }),
    c({ numero_erp: "10480", cliente_nome: "Têxtil Aurora Ltda", parte: "parte-1", status: "aguardando", pecas: 40, data_entrega: dISO(6), bloqueado: 1 }),
    c({ numero_erp: "10388", cliente_nome: "Bella Casa Atacado", parte: "parte-1", status: "pronto", pecas: 72, data_entrega: dISO(6), iniciado_em: minsAgo(512), finalizado_em: minsAgo(320), _itens: alana }),
    c({ numero_erp: "10391", cliente_nome: "Sonho Têxtil Enxovais", parte: "parte-1", status: "pronto", pecas: 40, data_entrega: dISO(7), iniciado_em: minsAgo(480), finalizado_em: minsAgo(300), _itens: alana }),
    c({ numero_erp: "10372", cliente_nome: "Aurora Lar Decorações", parte: "parte-unica", status: "pronto", pecas: 20, galga: 3, data_entrega: dISO(8), iniciado_em: minsAgo(260), finalizado_em: minsAgo(180), _itens: alana }),
    // PARTE 2
    c({ numero_erp: "10410", cliente_nome: "Villa Têxtil Atacado", parte: "parte-unica", galga: 7, status: "fazendo", pecas: 45, data_entrega: dISO(4), iniciado_em: minsAgo(65), pausado_em: minsAgo(5), pausa_seg: 540, pausa_motivo: "Priorizar outro pedido", _itens: alana }),
    c({ numero_erp: "10471", cliente_nome: "Ninho Decor Lar", parte: "parte-2", status: "aguardando", pecas: 54, data_entrega: dISO(10), _itens: alana }),
    c({ numero_erp: "10360", cliente_nome: "Requinte Lar Decorações", parte: "parte-2", status: "pronto", pecas: 18, data_entrega: dISO(6), iniciado_em: minsAgo(200), finalizado_em: minsAgo(120), _itens: alana }),
    // REPOSIÇÃO
    c({ numero_erp: "KT1066", cliente_nome: "Reposição · Kit Maré", parte: "parte-1", reposicao: 1, status: "fazendo", pecas: 8, iniciado_em: minsAgo(22), _itens: balls }),
    c({ numero_erp: "KT1078", cliente_nome: "Reposição · Kit Balls", parte: "parte-1", reposicao: 1, status: "aguardando", pecas: 11, _itens: balls }),
    c({ numero_erp: "KT1082", cliente_nome: "Reposição · Kit Celine", parte: "parte-1", reposicao: 1, status: "aguardando", pecas: 11, _itens: balls }),
    c({ numero_erp: "KT1054", cliente_nome: "Reposição · Kit Bubbles", parte: "parte-1", reposicao: 1, status: "pronto", pecas: 9, iniciado_em: minsAgo(80), finalizado_em: minsAgo(40), _itens: balls }),
  ];
}

const pad2 = (n: unknown) => { const s = String(Number(n) || 0); return s.length < 2 ? "0" + s : s; };
const parseDt = (s?: string | null) => { if (!s) return null; const d = new Date(s.replace(" ", "T") + (s.includes("Z") ? "" : "Z")); return isNaN(+d) ? null : d; };
const hhmm = (ms: number) => { const m = Math.max(0, Math.floor(ms / 60000)); return pad2(Math.floor(m / 60)) + ":" + pad2(m % 60); };
// Tempo EFETIVO de tecimento (ms), descontando as pausas. Em produção conta até agora
// (ou até o carimbo da pausa, se pausado); no tecido conta até finalizar.
const efetivoMs = (c: CardProducao) => {
  const ini = parseDt(c.iniciado_em); if (!ini) return 0;
  const fim = parseDt(c.finalizado_em);
  const pau = parseDt(c.pausado_em);
  const end = fim ? fim.getTime() : pau ? pau.getTime() : Date.now();
  return Math.max(0, end - ini.getTime() - (Number(c.pausa_seg) || 0) * 1000);
};
const prazoDe = (c: CardProducao) => c.data_tecelagem || c.data_entrega || null;
const brLong = (d?: string | null) => { if (!d) return "—"; const m = d.match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : d; };
function diasRest(d: string | null): { txt: string; cls: string } {
  if (!d) return { txt: "—", cls: "ok" };
  const h = new Date(); h.setHours(0, 0, 0, 0);
  const e = new Date(d.slice(0, 10) + "T00:00:00");
  const n = Math.round((e.getTime() - h.getTime()) / 86400000);
  if (isNaN(n)) return { txt: "—", cls: "ok" };
  if (n < 0) return { txt: `−${-n}d`, cls: "atr" };
  if (n === 0) return { txt: "hoje", cls: "urg" };
  if (n <= 2) return { txt: `${n}d`, cls: "urg" };
  if (n <= 5) return { txt: `${n}d`, cls: "prox" };
  return { txt: `${n}d`, cls: "ok" };
}

/* ========================================================================== */
export function PainelTecelagemNova({ cards: propCards, onAcao, onPrioridade, onVoltar, onPausar, onRetomar, onRecarregar }: {
  cfg: QuadroCfg;
  cards: CardProducao[];
  onAbrir?: (c: CardProducao) => void;
  onAcao: (cards: CardProducao[], acao: Acao) => void;
  onPrioridade: (c: CardProducao) => void;
  onLiberar?: (c: CardProducao) => void;
  onVoltar?: () => void;
  onPausar?: (c: CardProducao) => void;
  onRetomar?: (c: CardProducao) => void;
  onRecarregar?: () => void;
}) {
  const demo = isDemo();
  const cards = demo ? (demoCards() as CardProducao[]) : propCards;
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<null | "lib" | "prod" | "paus" | "urg" | "tec">(null);
  const [fechados, setFechados] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem("tnv_fechados") || "[]")); } catch { return new Set(); } });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const [janela, setJanela] = useState<CardProducao | null>(null);
  const [consulta, setConsulta] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30000); return () => clearInterval(t); }, []);

  const hoje = new Date().toISOString().slice(0, 10);
  const key = (c: CardProducao) => c.pedido_id + c.parte;
  const ehPausado = (c: CardProducao) => !!c.pausado_em;
  const ehUnica = (c: CardProducao) => basePart(c.parte) === "parte-unica";
  const colDe = (c: CardProducao): "p1" | "p2" | "rep" =>
    ehRep(c) ? "rep" : basePart(c.parte) === "parte-2" ? "p2" : basePart(c.parte) === "parte-1" ? "p1" : galgaDe(c) === 7 ? "p2" : "p1";
  const ehAtrasado = (c: CardProducao) => c.status === "aguardando" && !!prazoDe(c) && (prazoDe(c) as string) < hoje;
  const ehUrgente = (c: CardProducao) => c.status === "aguardando" && (!!c.prioridade || ehAtrasado(c));
  const porDataDesc = (a: CardProducao, b: CardProducao) => { const x = prazoDe(a) || "", y = prazoDe(b) || ""; return x < y ? 1 : x > y ? -1 : 0; };

  // busca local (não grava nada)
  const q = busca.trim().toLowerCase();
  const visiveis = q ? cards.filter((c) => (c.numero_erp || "").toLowerCase().includes(q) || (c.codigo_pai || "").toLowerCase().includes(q) || (c.cliente_nome || "").toLowerCase().includes(q)) : cards;
  const operacional = visiveis.filter((c) => !c.bloqueado); // bloqueados do PCP saem da fila
  const bloqueados = visiveis.filter((c) => !!c.bloqueado);

  const kpi = {
    lib: operacional.filter((c) => c.status === "aguardando").length,
    prod: operacional.filter((c) => c.status === "fazendo" && !ehPausado(c)).length,
    paus: operacional.filter((c) => c.status === "fazendo" && ehPausado(c)).length,
    urg: operacional.filter(ehUrgente).length,
    tec: operacional.filter((c) => c.status === "pronto").length,
  };

  const toggle = (set: Dispatch<SetStateAction<Set<string>>>, id: string) => set((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const toggleFechado = (id: string) => setFechados((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); try { localStorage.setItem("tnv_fechados", JSON.stringify([...n])); } catch { /* ignore */ } return n; });

  const SECOES = [
    { key: "p1" as const, nome: "Parte 1", fin: "Finura 3", dot: "#5b8fd6" },
    { key: "p2" as const, nome: "Parte 2", fin: "Finura 7", dot: "#8d6ba3" },
    { key: "rep" as const, nome: "Reposição de estoque", fin: "kits para repor o estoque", dot: "#2f9c8f" },
  ];
  const GRUPOS = [
    { key: "prod" as const, nome: "Produzindo" },
    { key: "paus" as const, nome: "Pausados" },
    { key: "lib" as const, nome: "Liberados para produção" },
    { key: "tec" as const, nome: "Tecidos, aguardando envio" },
  ];
  type GKey = "prod" | "paus" | "lib" | "tec";

  const selCards = operacional.filter((c) => sel.has(key(c)) && c.status === "pronto");
  const selPecas = selCards.reduce((s, c) => s + (Number(c.pecas) || 0), 0);

  // Tempo total de pausa (ms): pausas anteriores + a pausa em curso (até agora).
  const pausaTotalMs = (c: CardProducao) => (Number(c.pausa_seg) || 0) * 1000 + (c.pausado_em ? Math.max(0, Date.now() - (parseDt(c.pausado_em)?.getTime() || Date.now())) : 0);

  function tempoCel(c: CardProducao, grupo: GKey) {
    if (grupo === "paus") {
      // Duas linhas: Produção (tempo efetivo, congelado) e Pausa (total, correndo em laranja).
      return (
        <span className="tnv-tempo pz2">
          <span className="l"><span className="k">Produção:</span> <span className="tnv-num v">{c.iniciado_em ? hhmm(efetivoMs(c)) : "—"}</span></span>
          <span className="l pa"><span className="k">Pausa:</span> <span className="tnv-num v">{hhmm(pausaTotalMs(c))}</span></span>
        </span>
      );
    }
    if (grupo === "prod") {
      return <span className="tnv-tempo run"><Icon i={I.play} s={14} /><span className="tnv-num">{c.iniciado_em ? hhmm(efetivoMs(c)) : "—"}</span></span>;
    }
    if (grupo === "tec") {
      const fim = parseDt(c.finalizado_em);
      const tec = c.iniciado_em && fim ? hhmm(efetivoMs(c)) : null;
      const ag = fim ? desde(c.finalizado_em).replace("há ", "") : "";
      return <span className="tnv-tempo done">{tec ? tec + " de tecimento" : "tecido"}{ag && <span className="s">aguardando {ag}</span>}</span>;
    }
    return <span className="tnv-tempo off">—</span>;
  }

  function linha(c: CardProducao, grupo: GKey, i: number) {
    const k = key(c);
    const dd = diasRest(prazoDe(c));
    const side = grupo === "paus" ? " s-paus" : ehAtrasado(c) ? " s-late" : ehUrgente(c) ? " s-urg" : c.status === "fazendo" ? " s-run" : "";
    const expl = ehConsolidada(c) || !!c.codigo_pai;
    const open = abertos.has(k);
    const situ = grupo === "paus"
      ? <span className="tnv-situp"><span className="st"><Icon i={I.pause} s={12} />PAUSADO</span><span className="mt">{c.pausa_motivo || "—"}</span></span>
      : grupo === "prod" ? <span className="tnv-badge prod">Produzindo</span>
      : grupo === "tec" ? <span className="tnv-badge tec">Tecido</span>
      : <span className="tnv-badge lib">Liberado</span>;
    return (
      <div key={k}>
        <div className={"tnv-row" + side + (grupo === "prod" ? " run" : "") + (i % 2 ? " alt" : "") + (open ? " open" : "")} onClick={() => setJanela(c)} title="clique p/ abrir o pedido">
          <div className="tnv-c0" onClick={(e) => e.stopPropagation()}>
            {grupo === "tec"
              ? <span className={"tnv-ck" + (sel.has(k) ? " on" : "")} onClick={() => toggle(setSel, k)} title="selecionar p/ envio em lote" />
              : <span className="xp" onClick={() => toggle(setAbertos, k)} title="ver detalhe rápido"><Icon i={I.chevR} s={15} /></span>}
          </div>
          <div className="tnv-cnum tnv-num">{expl ? <span className="tnv-expl"><Icon i={I.split} s={11} />{("Explosão " + (c.codigo_pai || "")).trim()}</span> : numCompacto(c)}</div>
          <div className="tnv-cli"><span className="tnv-clinm">{c.cliente_nome || "—"}{ehUnica(c) && !ehRep(c) && <span className="tnv-uni">ÚNICA</span>}</span></div>
          <div className="tnv-pcs tnv-num">{pad2(c.pecas)} <span className="u">pç</span></div>
          <div className="tnv-dt tnv-num">{br(prazoDe(c))}</div>
          <div className={"tnv-dias " + dd.cls}>{dd.txt}</div>
          {tempoCel(c, grupo)}
          <div className="tnv-csit">{situ}</div>
          <div className="tnv-cpri" onClick={(e) => e.stopPropagation()}>
            {grupo !== "tec" && <button className={"tnv-star" + (c.prioridade ? " on" : "")} title="prioridade (passar na frente)" onClick={() => onPrioridade(c)}><Icon i={c.prioridade ? I.starF : I.starO} s={17} /></button>}
          </div>
          <div className="tnv-cact" onClick={(e) => e.stopPropagation()}>
            {grupo === "lib" && podeAcao("fazer") && <button className="tnv-b pri" onClick={() => onAcao([c], "fazer")}><Icon i={I.play} s={13} />Iniciar</button>}
            {grupo === "prod" && podeAcao("fazer") && onPausar && <button className="tnv-b sec" onClick={() => onPausar(c)}><Icon i={I.pause} s={13} />Pausar</button>}
            {grupo === "prod" && podeAcao("finalizar") && <button className="tnv-b pri" onClick={() => onAcao([c], "finalizar")}><Icon i={I.check} s={14} />Finalizar</button>}
            {grupo === "paus" && podeAcao("fazer") && onRetomar && <button className="tnv-b pri" onClick={() => onRetomar(c)}><Icon i={I.play} s={13} />Retomar</button>}
            {grupo === "tec" && podeAcao("enviar") && <button className="tnv-b out" onClick={() => onAcao([c], "enviar")}><Icon i={I.arrow} s={13} />Enviar</button>}
          </div>
        </div>
        {open && (
          <div className="tnv-det">
            {expl ? (<>
              <h5>Pedidos reunidos nesta explosão</h5>
              <div className="pds">{(c.numero_erp || "").split(",").map((s) => s.trim()).filter(Boolean).map((n) => <span key={n} className="pd">{n}</span>)}</div>
            </>) : (<>
              <h5>Resumo do pedido</h5>
              <div className="rz">{c.resumo || `${pad2(c.pecas)} peças · entrega ${brLong(prazoDe(c))} · clique na linha para abrir a janela do pedido.`}</div>
            </>)}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="tnv">
      {/* cabeçalho da tela */}
      <div className="tnv-head">
        <div className="tnv-htitle"><span className="tnv-hic"><Icon i={I.yarn} s={22} /></span><div><h1>Tecelagem</h1><div className="tnv-bc">Produção › Tecelagem · Parte 1 / Parte 2 / Única</div></div></div>
        <div className="tnv-hr">
          <div className="tnv-search"><Icon i={I.search} s={17} /><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar pedido, cliente ou explosão..." /></div>
          <button className={"tnv-pcp" + (consulta ? " on" : "")} onClick={() => setConsulta((v) => !v)} title="pedidos presos no PCP (fora da fila)"><Icon i={I.lock} s={15} />Aguardando PCP<span className="b">{bloqueados.length}</span></button>
          {onVoltar && <button className="tnv-voltar" onClick={onVoltar} title="voltar ao visual atual"><Icon i={I.back} s={15} />Voltar ao visual atual</button>}
          {demo && <span className="tnv-demo">● modo demonstração</span>}
        </div>
      </div>

      {/* indicadores (filtros) */}
      <div className="tnv-kpis">
        <button className={"tnv-kpi" + (filtro === "lib" ? " on" : "")} onClick={() => setFiltro((f) => f === "lib" ? null : "lib")}><span className="ic blue"><Icon i={I.file} s={21} /></span><span className="kv"><span className="kl">Liberados</span><span className="kn">{kpi.lib}</span></span></button>
        <button className={"tnv-kpi" + (filtro === "prod" ? " on" : "")} onClick={() => setFiltro((f) => f === "prod" ? null : "prod")}><span className="ic green"><Icon i={I.play} s={20} /></span><span className="kv"><span className="kl">Produzindo</span><span className="kn green">{kpi.prod}</span></span></button>
        <button className={"tnv-kpi" + (filtro === "paus" ? " on" : "")} onClick={() => setFiltro((f) => f === "paus" ? null : "paus")}><span className="ic orange"><Icon i={I.pause} s={19} /></span><span className="kv"><span className="kl">Pausados</span><span className="kn orange">{kpi.paus}</span></span></button>
        <button className={"tnv-kpi" + (filtro === "urg" ? " on" : "")} onClick={() => setFiltro((f) => f === "urg" ? null : "urg")}><span className="ic red"><Icon i={I.flag} s={19} /></span><span className="kv"><span className="kl">Urgentes</span><span className="kn red">{kpi.urg}</span></span></button>
        <button className={"tnv-kpi" + (filtro === "tec" ? " on" : "")} onClick={() => setFiltro((f) => f === "tec" ? null : "tec")}><span className="ic teal"><Icon i={I.layers} s={20} /></span><span className="kv"><span className="kl">Tecidos, aguardando envio</span><span className="kn teal">{kpi.tec}</span></span></button>
      </div>

      {filtro && (
        <div className="tnv-filtro">
          <span>Filtro ativo:</span>
          <span className="ft">{filtro === "lib" ? "Liberados" : filtro === "prod" ? "Produzindo" : filtro === "paus" ? "Pausados" : filtro === "urg" ? "Urgentes" : "Tecidos"}<span className="x" onClick={() => setFiltro(null)}><Icon i={I.x} s={11} /></span></span>
          <button className="clr" onClick={() => setFiltro(null)}>Limpar filtros</button>
        </div>
      )}

      {SECOES.map((sec) => {
        const base = operacional.filter((c) => colDe(c) === sec.key);
        const porGrupo = {
          prod: base.filter((c) => c.status === "fazendo" && !ehPausado(c)).sort(porDataDesc),
          paus: base.filter((c) => c.status === "fazendo" && ehPausado(c)).sort(porDataDesc),
          lib: base.filter((c) => c.status === "aguardando").sort(ordenarFila),
          tec: base.filter((c) => c.status === "pronto").sort(porDataDesc),
        };
        const secFechada = fechados.has("sec:" + sec.key);
        const total = porGrupo.prod.length + porGrupo.paus.length + porGrupo.lib.length + porGrupo.tec.length;
        if (q && total === 0) return null; // na busca, some seção vazia
        return (
          <div key={sec.key} className={"tnv-sec" + (secFechada ? " closed" : "")}>
            <div className="tnv-sech" onClick={() => toggleFechado("sec:" + sec.key)}>
              <span className="sdot" style={{ background: sec.dot }} />
              <span className="sname">{sec.nome}</span><span className="sbar" /><span className="sfin">{sec.fin}</span>
              <span className="scount">
                <span><b>{porGrupo.prod.length}</b> produzindo</span>
                {porGrupo.paus.length > 0 && <span className="pa"><b>{porGrupo.paus.length}</b> pausados</span>}
                <span><b>{porGrupo.lib.length}</b> liberados</span><span><b>{porGrupo.tec.length}</b> aguard. envio</span>
                <span className="schev"><Icon i={I.chevD} s={18} /></span>
              </span>
            </div>
            <div className="tnv-secbody">
              <div className="tnv-colh"><span /><span>Nº / Explosão</span><span>Cliente</span><span className="r">Peças</span><span>Entrega</span><span className="r">Dias</span><span>Tempo</span><span>Situação / Motivo</span><span className="c">Prior.</span><span className="r">Ações</span></div>
              {GRUPOS.map((g) => {
                if (filtro && filtro !== "urg" && filtro !== g.key) return null;
                let l = porGrupo[g.key];
                if (filtro === "urg") { if (g.key !== "lib") return null; l = l.filter(ehUrgente); }
                const gid = "grp:" + sec.key + ":" + g.key;
                const gFechado = fechados.has(gid);
                return (
                  <div key={g.key} className={"tnv-grp" + (g.key === "paus" ? " gpaus" : "") + (gFechado ? " closed" : "")}>
                    <div className="tnv-grph" onClick={() => toggleFechado(gid)}>
                      <span className="gchev"><Icon i={I.chevD} s={14} /></span>
                      <span className="gt">{g.nome}</span><span className="gc">{l.length}</span>
                    </div>
                    <div className="tnv-rows">
                      {g.key === "tec" && selCards.length > 0 && (
                        <div className="tnv-selbar" onClick={(e) => e.stopPropagation()}>
                          <span className="sn">{selCards.length} pedido{selCards.length > 1 ? "s" : ""} selecionado{selCards.length > 1 ? "s" : ""}</span>
                          <span className="sm">· {selPecas} peças</span><span className="sp" />
                          <button className="tnv-b sec sm" onClick={() => setSel(new Set())}>Limpar</button>
                          <button className="tnv-b pri sm" onClick={() => { onAcao(selCards, "enviar"); setSel(new Set()); }}><Icon i={I.arrow} s={13} />Enviar à Passadoria</button>
                        </div>
                      )}
                      {l.length ? l.map((c, i) => linha(c, g.key, i)) : <div className="tnv-vaz">— sem pedidos</div>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      {/* consulta PCP (popover discreto, não escurece a tela) */}
      {consulta && (
        <div className="tnv-pcpop">
          <div className="tnv-pcpop-h"><Icon i={I.lock} s={14} /> Aguardando PCP <b>({bloqueados.length})</b><button onClick={() => setConsulta(false)}><Icon i={I.x} s={13} /></button></div>
          <div className="tnv-pcpop-b">
            {bloqueados.length ? bloqueados.map((c) => <div key={key(c)} className="tnv-pcpop-row" style={{ cursor: "pointer" }} title="clique p/ abrir o pedido (ver itens, imprimir, desfazer)" onClick={() => { setConsulta(false); setJanela(c); }}><span className="n tnv-num">{numCompacto(c)}</span><span className="cl">{c.cliente_nome}</span><span className="pz tnv-num">{pad2(c.pecas)} pç</span></div>) : <div className="tnv-pcpop-vaz">Nenhum pedido preso no PCP.</div>}
          </div>
        </div>
      )}

      {janela && <JanelaPedido card={janela as DemoCard} demo={demo} onAcao={onAcao} onClose={() => setJanela(null)} onDesfez={() => onRecarregar?.()} />}
    </div>
  );
}

/* ── JANELA INTERNA (MDI): arrastável, redimensionável, não escurece o fundo ─ */
function JanelaPedido({ card, demo, onAcao, onClose, onDesfez }: { card: DemoCard; demo?: boolean; onAcao?: (cards: CardProducao[], acao: Acao) => void; onClose: () => void; onDesfez?: () => void }) {
  const expl = ehConsolidada(card) || !!card.codigo_pai;
  const [ocupado, setOcupado] = useState(false);
  // Concluir é SEMPRE um ato deliberato (botão + confirmação). Fechar a janela ou o app NUNCA
  // conclui o pedido — ele só sai da Tecelagem quando a pessoa clica em "Concluir".
  async function concluir() {
    if (ocupado || !onAcao) return;
    if (card.pausado_em) { dialog.avisar("O pedido está pausado.", "Retome a produção antes de finalizar."); return; }
    if (!(await dialog.confirmar({ titulo: "Concluir este pedido?", texto: "Ele sai da Tecelagem como TECIDO e segue pra Passadoria. Só conclua quando terminar de tecer — fechar a janela não conclui.", okLabel: "Concluir" }))) return;
    onAcao([card], "finalizar");
    onClose();
  }
  async function desfazer() {
    if (demo) { dialog.avisar("No modo demonstração não dá pra desfazer."); return; }
    if (!(await dialog.confirmar({ titulo: "Desfazer esta explosão?", texto: "Os pedidos voltam pra \"A conferir\" em Pedidos Syntech e o estoque é devolvido. Só funciona enquanto ninguém começou a tecer.", okLabel: "Desfazer", perigo: true }))) return;
    setOcupado(true);
    try {
      const r = await api.erpDesfazerExplosao(card.pedido_id);
      if (r.ok) { dialog.sucesso(`Explosão desfeita — ${r.voltaram} pedido(s) voltaram pra "A conferir".`); onClose(); onDesfez?.(); }
      else dialog.erro("Não consegui desfazer.");
    } catch { dialog.erro("Não consegui desfazer.", "Talvez a produção já tenha começado — aí não dá pra desfazer."); }
    finally { setOcupado(false); }
  }
  const abas = expl ? ["Dados Gerais", "Pedidos Reunidos", "Produtos / Itens", "Movimentações", "Cronograma"] : ["Dados Gerais", "Produtos / Itens", "Movimentações", "Cronograma"];
  const [aba, setAba] = useState(0);
  const [max, setMax] = useState(false);
  const [min, setMin] = useState(false);
  const [pos, setPos] = useState({ x: Math.max(40, (typeof window !== "undefined" ? window.innerWidth : 1280) / 2 - 420), y: 150 });
  const [size, setSize] = useState({ w: 840, h: 540 });
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const rez = useRef<{ x: number; y: number; w: number; h: number } | null>(null);

  useEffect(() => {
    const mv = (e: MouseEvent) => {
      if (drag.current) setPos({ x: e.clientX - drag.current.dx, y: Math.max(56, e.clientY - drag.current.dy) });
      if (rez.current) setSize({ w: Math.max(520, rez.current.w + (e.clientX - rez.current.x)), h: Math.max(320, rez.current.h + (e.clientY - rez.current.y)) });
    };
    const up = () => { drag.current = null; rez.current = null; };
    window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up);
    return () => { window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up); };
  }, []);

  // Produtos/itens REAIS: busca a composição do pedido (mesma fonte do modal antigo).
  // Na demonstração (card com _itens) não busca nada — usa os dados fictícios locais.
  const [itensReais, setItensReais] = useState<ItemDemo[] | null>(null);
  const [carregandoItens, setCarregandoItens] = useState(false);
  useEffect(() => {
    if (card._itens) { setItensReais(null); return; }
    let vivo = true; setCarregandoItens(true);
    api.detalheProducao(card.pedido_id, card.parte)
      .then((d) => {
        if (!vivo) return;
        const flat: ItemDemo[] = (d.blocos || []).flatMap((b) =>
          (b.sizes || []).map((s) => ({ ref: b.ref || "—", desc: b.modelo || b.comp || "—", cor: b.cor || "—", hex: "", tam: s.tamanho || "—", qtd: s.qtd })));
        setItensReais(flat);
      })
      .catch(() => { if (vivo) setItensReais([]); })
      .finally(() => { if (vivo) setCarregandoItens(false); });
    return () => { vivo = false; };
  }, [card.pedido_id, card.parte, card._itens]);

  const n = expl ? "Explosão " + (card.codigo_pai || "") : numCompacto(card);
  const situ = card.pausado_em ? { t: "Pausado", c: "paus" } : card.status === "fazendo" ? { t: "Produzindo", c: "prod" } : card.status === "pronto" ? { t: "Tecido", c: "tec" } : card.bloqueado ? { t: "Bloqueado (PCP)", c: "lock" } : { t: "Liberado para produção", c: "lib" };
  const itens: ItemDemo[] = card._itens || itensReais || [];
  const parteLabel = ehRep(card) ? "Reposição · Kit" : basePart(card.parte) === "parte-2" ? "Parte 2 · Finura 7" : basePart(card.parte) === "parte-unica" ? "Única · Galga " + galgaDe(card) : "Parte 1 · Finura 3";

  const style: CSSProperties = max
    ? { left: 12, top: 64, width: "calc(100vw - 24px)", height: "calc(100vh - 80px)" }
    : { left: pos.x, top: pos.y, width: size.w, height: min ? undefined : size.h };

  return (
    <div className="tnv-win" style={style} onMouseDown={(e) => e.stopPropagation()}>
      <div className="tnv-win-t" onMouseDown={(e) => { if (!max) drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y }; }}>
        <span className="ic"><Icon i={expl ? I.split : I.file} s={16} /></span>
        <span className="tt">{expl ? "Explosão de Pedido — " + (card.codigo_pai ? "EXPL-" + card.codigo_pai : n) : "Pedido " + n + " — " + card.cliente_nome}</span>
        <span className="mw">
          <button className="wc" title="minimizar" onClick={() => setMin((v) => !v)}><Icon i={I.min} s={15} /></button>
          <button className="wc" title={max ? "restaurar" : "maximizar"} onClick={() => setMax((v) => !v)}><Icon i={max ? I.rest : I.sq} s={13} /></button>
          <button className="wc cl" title="fechar" onClick={onClose}><Icon i={I.x} s={14} /></button>
        </span>
      </div>
      {!min && (<>
        <div className="tnv-win-tabs">{abas.map((a, i) => <button key={a} className={"mtab" + (i === aba ? " on" : "")} onClick={() => setAba(i)}>{a}</button>)}</div>
        <div className="tnv-win-b">
          {abas[aba] === "Dados Gerais" && (
            <div className="tnv-gf">
              <div className="f"><span className="k">{expl ? "Explosão:" : "Pedido:"}</span>{expl ? <span className="chip-expl">{card.codigo_pai ? "EXPL-" + card.codigo_pai : n}</span> : <span className="v tnv-num">{n}</span>}</div>
              <div className="f"><span className="k">Cliente:</span><span className="v">{card.cliente_nome}</span></div>
              <div className="f"><span className="k">Parte:</span><span className="v">{parteLabel}</span></div>
              <div className="f"><span className="k">Entrega:</span><span className="v tnv-num">{brLong(prazoDe(card))}</span></div>
              <div className="f"><span className="k">Peças:</span><span className="v tnv-num">{pad2(card.pecas)}</span>{expl && card._reunidos && <><span className="k" style={{ width: "auto", marginLeft: 14 }}>Pedidos reunidos:</span><span className="v tnv-num">{card._reunidos.length}</span></>}</div>
              <div className="f"><span className="k">Situação:</span><span className={"tnv-badge " + situ.c}>{situ.t}</span></div>
            </div>
          )}
          {abas[aba] === "Dados Gerais" && itens.length > 0 && (<>
            <div className="tnv-ptbl-h" style={{ marginTop: 16 }}><Icon i={I.grid} s={14} />{expl ? "Produtos da Explosão" : "Produtos do Pedido"}</div>
            <div className="tnv-ptbl">
              <div className="ph"><span>Ref.</span><span>Produto</span><span>Cor</span><span>Tamanho</span><span className="r">Qtde</span></div>
              {itens.map((it, i) => <div key={i} className={"pr" + (i % 2 ? " alt" : "")}><span className="pref tnv-num"><Icon i={I.yarn} s={13} />{it.ref}</span><span>{it.desc}</span><span><span className="sw" style={{ background: it.hex || "#cbd2dc" }} />{it.cor}</span><span className="tnv-num">{it.tam}</span><span className="r tnv-num">{it.qtd}</span></div>)}
            </div>
          </>)}
          {abas[aba] === "Pedidos Reunidos" && (
            <div className="tnv-ptbl">
              <div className="ph" style={{ gridTemplateColumns: "120px 1fr" }}><span>Pedido</span><span>Cliente</span></div>
              {(card._reunidos || []).map((r, i) => <div key={r.num} className={"pr" + (i % 2 ? " alt" : "")} style={{ gridTemplateColumns: "120px 1fr" }}><span className="pref tnv-num">{r.num}</span><span>{r.cli}</span></div>)}
            </div>
          )}
          {abas[aba] === "Produtos / Itens" && (
            itens.length ? (
              <><div className="tnv-ptbl-h"><Icon i={I.grid} s={14} />{expl ? "Produtos da Explosão" : "Produtos do Pedido"}</div>
              <div className="tnv-ptbl">
                <div className="ph"><span>Ref.</span><span>Produto</span><span>Cor</span><span>Tamanho</span><span className="r">Qtde</span></div>
                {itens.map((it, i) => <div key={i} className={"pr" + (i % 2 ? " alt" : "")}><span className="pref tnv-num"><Icon i={I.yarn} s={13} />{it.ref}</span><span>{it.desc}</span><span><span className="sw" style={{ background: it.hex || "#cbd2dc" }} />{it.cor}</span><span className="tnv-num">{it.tam}</span><span className="r tnv-num">{it.qtd}</span></div>)}
              </div></>
            ) : <div className="tnv-win-vaz">{carregandoItens ? "Carregando itens…" : "Sem itens cadastrados para esta parte."}</div>
          )}
          {abas[aba] === "Movimentações" && <div className="tnv-win-vaz">O histórico de movimentações (quem, quando, de/para) aparece aqui — vem do registro real de produção do pedido.</div>}
          {abas[aba] === "Cronograma" && (
            <div className="tnv-crono">
              <div className="cr"><span className="d tnv-num">{brLong(card.data_pedido) !== "—" ? brLong(card.data_pedido) : "—"}</span><span className="t">Pedido</span></div>
              <div className="cr"><span className="d tnv-num">{card.iniciado_em ? brLong(card.iniciado_em.slice(0, 10)) : "—"}</span><span className="t">Início da tecelagem</span></div>
              <div className="cr"><span className="d tnv-num">{card.finalizado_em ? brLong(card.finalizado_em.slice(0, 10)) : "—"}</span><span className="t">Tecido (finalizado)</span></div>
              <div className="cr"><span className="d tnv-num">{brLong(prazoDe(card))}</span><span className="t">Entrega prevista</span></div>
            </div>
          )}
        </div>
        <div className="tnv-win-f">
          <span className="sp" />
          {expl && card.status !== "fazendo" && card.status !== "pronto" && <button className="tnv-b sec" disabled={ocupado} title="Desfazer a explosão — os pedidos voltam pra A conferir (só antes de começar a tecer)" onClick={desfazer} style={{ color: "var(--ds-red)" }}><Icon i={I.back} s={14} />Desfazer</button>}
          {card.status === "fazendo" && onAcao && podeAcao("finalizar") ? (<>
            {card.pausado_em && <span className="tnv-win-ph"><Icon i={I.pause} s={13} />Retome antes de finalizar</span>}
            <button className="tnv-b sec" onClick={onClose}><Icon i={I.x} s={13} />Cancelar</button>
            <button className="tnv-b pri" disabled={ocupado || !!card.pausado_em} title={card.pausado_em ? "Retome a produção antes de finalizar." : "Marca o pedido como TECIDO e envia pra Passadoria. Só conclua quando terminar de tecer."} onClick={concluir}><Icon i={I.check} s={14} />Concluir</button>
          </>) : (
            <button className="tnv-b sec" onClick={onClose}><Icon i={I.x} s={13} />Fechar</button>
          )}
        </div>
        <span className="tnv-win-rez" onMouseDown={(e) => { e.preventDefault(); rez.current = { x: e.clientX, y: e.clientY, w: size.w, h: size.h }; }} />
      </>)}
    </div>
  );
}
