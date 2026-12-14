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
import { escrita } from "../../../src/escrita";
import { useEffect, useRef, useState, Fragment, type ReactNode, type Dispatch, type SetStateAction, type CSSProperties } from "react";
import { api, type CardProducao } from "../api";
import { dialog } from "../ds/dialog";
import { isDemo } from "../demo";
import {
  type Acao, type QuadroCfg, podeAcao,
  basePart, galgaDe, ehRep, ehConsolidada, numCompacto, desde,
} from "./Quadro";
import { CelulaPecas, SeloNumero, ResumoLoc, LocBadge, temLocalizacoes, nomeEnvio, type Loc } from "./parcial-visao";
import { BotaoExcluirPedido } from "./BotaoExcluirPedido";
import "../tecelagem-nova.css";
import ClienteNome, { casaCliente, textoCliente } from "./ClienteNome";

/* ── ícones (estilo Lucide; stroke 2, 24×24) ─────────────────────────────── */
const svg = (d: string, o: { fill?: boolean; w?: number } = {}) => (s: number) => (
  <svg width={o.w ?? s} height={o.w ?? s} viewBox="0 0 24 24" fill={o.fill ? "currentColor" : "none"} stroke={o.fill ? "none" : "currentColor"} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    {d.split("|").map((p, i) => <path key={i} d={p} />)}
  </svg>
);
// Nome do setor em português (para a faixa "já enviado pra frente").
const NOMES_SETOR: Record<string, string> = { tecelagem: "Tecelagem", passadoria: "Passadoria", corte: "Corte", costura: "Costura", revisao: "Revisão", expedicao: "Expedição" };
const nomeSetor = (s: string) => NOMES_SETOR[s] || s;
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
  refresh: svg("M21 12a9 9 0 1 1-2.6-6.4|M21 3v6h-6"),
  maxic: svg("M8 3H5a2 2 0 0 0-2 2v3|M16 3h3a2 2 0 0 1 2 2v3|M8 21H5a2 2 0 0 1-2-2v-3|M16 21h3a2 2 0 0 0 2-2v-3"),
  sliders: svg("M3 5h18|M6 12h12|M10 19h4"),
  down: svg("M12 3v12|M8 11l4 4 4-4|M5 21h14"),
};
const Icon = ({ i, s = 16 }: { i: (s: number) => ReactNode; s?: number }) => <>{i(s)}</>;

/* ── tipos de demonstração (só no modo demo) ─────────────────────────────── */
type ItemDemo = { ref: string; desc: string; cor: string; hex: string; tam: string; qtd: number; loc?: string; tipo?: string; chave?: string; tassel?: boolean };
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
  // Demonstração da VISÃO COMPLETA com parcial: a cor Golden já foi pra Passadoria; a Areia
  // continua na Tecelagem. O pedido aparece inteiro (12 pç), com a localização de cada cor.
  const parcialItens: ItemDemo[] = [
    { ref: "1061", desc: "Manta Begônia", cor: "Golden", hex: "#d2a86a", tam: "1,50 x 2,00", qtd: 3, loc: "passadoria" },
    { ref: "1061", desc: "Capa Begônia", cor: "Golden", hex: "#d2a86a", tam: "0,50 x 0,50", qtd: 3, loc: "passadoria" },
    { ref: "1061", desc: "Manta Begônia", cor: "Areia", hex: "#d9c39a", tam: "1,50 x 2,00", qtd: 4, loc: "tecelagem" },
    { ref: "1061", desc: "Capa Begônia", cor: "Areia", hex: "#d9c39a", tam: "0,50 x 0,50", qtd: 2, loc: "tecelagem" },
  ];
  const c = (o: Partial<DemoCard>): DemoCard => ({ pedido_id: o.numero_erp || Math.random().toString(36).slice(2), parte: "parte-1", status: "aguardando", pecas: 0, cliente_nome: "—", ...o } as DemoCard);
  return [
    // ENVIO PARCIAL POR COR (visão completa): 6 peças aqui de 12 — Golden já na Passadoria.
    c({ numero_erp: "10433", cliente_nome: "Casa Bonita Decorações", parte: "parte-unica", galga: 7, status: "fazendo", pecas: 6, pecas_total: 12, parcial: 1, parcial_setores: [{ setor: "passadoria", pecas: 6 }], setor: "tecelagem", data_entrega: dISO(2), prioridade: 1, iniciado_em: minsAgo(80), _itens: parcialItens }),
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

/* ── colunas da tabela única (visual aprovado) ───────────────────────────── */
type ColKey = "_exp" | "numero" | "cliente" | "parteLabel" | "pecas" | "entrega" | "dias" | "prioridade" | "tempo" | "situacao" | "acoes";
type GKey = "prod" | "paus" | "lib" | "tec";
const COLS: { key: ColKey; label: string; w: number; align: "" | "r" | "c"; sort?: boolean }[] = [
  { key: "_exp", label: "", w: 44, align: "" },
  { key: "numero", label: "Nº / Explosão", w: 98, align: "", sort: true },
  { key: "cliente", label: "Cliente / Reposição", w: 160, align: "", sort: true },
  { key: "parteLabel", label: "Parte / Finura", w: 136, align: "", sort: true },
  { key: "pecas", label: "Peças", w: 72, align: "r", sort: true },
  { key: "entrega", label: "Entrega", w: 110, align: "", sort: true },
  { key: "dias", label: "Dias", w: 62, align: "r", sort: true },
  { key: "prioridade", label: "Prior.", w: 56, align: "c", sort: true },
  { key: "tempo", label: "Tempo", w: 138, align: "" },
  { key: "situacao", label: "Situação / Motivo", w: 166, align: "", sort: true },
  { key: "acoes", label: "Ações", w: 228, align: "r" },
];
// Sobra de largura (telas largas) distribuída entre colunas de texto; Ações e numéricas ficam fixas.
const PESOS: Partial<Record<ColKey, number>> = { cliente: 2.6, situacao: 2, tempo: 1.3, entrega: 1, numero: 0.6 };
const diasN = (d: string | null): number => { if (!d) return 9999; const h = new Date(); h.setHours(0, 0, 0, 0); const e = new Date(d.slice(0, 10) + "T00:00:00"); const n = Math.round((e.getTime() - h.getTime()) / 86400000); return isNaN(n) ? 9999 : n; };

/* ========================================================================== */
export function PainelTecelagemNova({ cards: propCards, onAcao, onPrioridade, onLiberar, onVoltar, onPausar, onRetomar, onRecarregar }: {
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
  const [tab, setTab] = useState<"todas" | "p1" | "p2" | "rep">("todas");
  const [filtro, setFiltro] = useState<null | "lib" | "prod" | "paus" | "urg" | "tec">(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const [janela, setJanela] = useState<CardProducao | null>(null);
  const [janelaParcial, setJanelaParcial] = useState(false); // abrir a janela já na escolha de cor
  const [consulta, setConsulta] = useState(false);
  const [maisFiltros, setMaisFiltros] = useState(false);
  const [extra, setExtra] = useState({ atrasados: false, urgentes: false });
  const [sort, setSort] = useState<{ col: ColKey; dir: 1 | -1 }>({ col: "entrega", dir: 1 });
  const [maxi, setMaxi] = useState(false);
  const [colW, setColW] = useState<Partial<Record<ColKey, number>>>({});
  const [avail, setAvail] = useState(0);
  // Celular: abaixo de ~760px a tabela vira CARTÕES empilhados (mesmos dados e ações).
  const [mobile, setMobile] = useState<boolean>(() => typeof window !== "undefined" && window.innerWidth < 760);
  useEffect(() => {
    const onR = () => setMobile(window.innerWidth < 760);
    window.addEventListener("resize", onR); return () => window.removeEventListener("resize", onR);
  }, []);
  const [prodCache, setProdCache] = useState<Record<string, ItemDemo[] | "loading">>({});
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  useEffect(() => {
    const el = scrollRef.current; if (!el) return;
    const med = () => setAvail(el.clientWidth);
    med();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(med) : null;
    ro?.observe(el);
    window.addEventListener("resize", med);
    return () => { ro?.disconnect(); window.removeEventListener("resize", med); };
  }, [maxi]);

  const hoje = new Date().toISOString().slice(0, 10);
  const key = (c: CardProducao) => c.pedido_id + c.parte;
  const ehPausado = (c: CardProducao) => !!c.pausado_em;
  const ehUnica = (c: CardProducao) => basePart(c.parte) === "parte-unica";
  const colDe = (c: CardProducao): "p1" | "p2" | "rep" =>
    ehRep(c) ? "rep" : basePart(c.parte) === "parte-2" ? "p2" : basePart(c.parte) === "parte-1" ? "p1" : galgaDe(c) === 7 ? "p2" : "p1";
  const estado = (c: CardProducao): GKey => c.status === "pronto" ? "tec" : c.status === "fazendo" ? (ehPausado(c) ? "paus" : "prod") : "lib";
  const ehAtrasado = (c: CardProducao) => c.status === "aguardando" && !!prazoDe(c) && (prazoDe(c) as string) < hoje;
  const ehUrgente = (c: CardProducao) => c.status === "aguardando" && (!!c.prioridade || ehAtrasado(c));
  // PCP: retido + ainda NÃO iniciado → some da Tecelagem (e dos contadores). Já iniciado → fica, com sinal.
  const iniciado = (c: CardProducao) => c.status !== "aguardando";
  const retidoOculto = (c: CardProducao) => !!c.bloqueado && !iniciado(c);

  const naTela = cards.filter((c) => c.status !== "defeito" && !retidoOculto(c));
  const ocultosPcp = cards.filter(retidoOculto);
  const daParte = (c: CardProducao) => tab === "todas" || colDe(c) === tab;
  const daTab = naTela.filter(daParte);
  const ocultosPcpTab = ocultosPcp.filter(daParte);

  const kpi = {
    todos: daTab.length,
    prod: daTab.filter((c) => estado(c) === "prod").length,
    paus: daTab.filter((c) => estado(c) === "paus").length,
    lib: daTab.filter((c) => estado(c) === "lib").length,
    urg: daTab.filter(ehUrgente).length,
    tec: daTab.filter((c) => estado(c) === "tec").length,
  };
  const divCount = (k: "todas" | "p1" | "p2" | "rep") => naTela.filter((c) => k === "todas" || colDe(c) === k).length;

  const q = busca.trim().toLowerCase();
  const matchBusca = (c: CardProducao) => !q || (c.numero_erp || "").toLowerCase().includes(q) || (c.codigo_pai || "").toLowerCase().includes(q) || casaCliente(c, q);
  let linhas = daTab.filter(matchBusca);
  if (filtro === "prod" || filtro === "paus" || filtro === "lib" || filtro === "tec") linhas = linhas.filter((c) => estado(c) === filtro);
  else if (filtro === "urg") linhas = linhas.filter(ehUrgente);
  if (extra.atrasados) linhas = linhas.filter(ehAtrasado);
  if (extra.urgentes) linhas = linhas.filter(ehUrgente);
  const sortVal = (c: CardProducao): string | number => {
    switch (sort.col) {
      case "pecas": return Number(c.pecas) || 0;
      case "dias": return diasN(prazoDe(c));
      case "entrega": return prazoDe(c) || "";
      case "prioridade": return c.prioridade ? 1 : 0;
      case "situacao": return { prod: 0, paus: 1, lib: 2, tec: 3 }[estado(c)];
      case "numero": return (c.codigo_pai || c.numero_erp || "");
      case "cliente": return (c.cliente_nome || "");
      case "parteLabel": return colDe(c);
      default: return "";
    }
  };
  linhas = linhas.slice().sort((a, b) => { const x = sortVal(a), y = sortVal(b); return x < y ? -sort.dir : x > y ? sort.dir : 0; });

  const totalPecas = linhas.reduce((s, c) => s + (Number(c.pecas) || 0), 0);
  const selCards = linhas.filter((c) => sel.has(key(c)) && estado(c) === "tec");

  // colunas visíveis (fora de "Todas" oculta Parte/Finura) + larguras distribuídas
  const vcols = COLS.filter((c) => !(tab !== "todas" && c.key === "parteLabel"));
  const w: Record<string, number> = {}; let baseSum = 0;
  vcols.forEach((c) => { w[c.key] = colW[c.key] ?? c.w; baseSum += w[c.key]; });
  if (avail > baseSum + 1) {
    const ex = avail - baseSum; let totP = 0;
    vcols.forEach((c) => { if (PESOS[c.key]) totP += PESOS[c.key] as number; });
    let dado = 0;
    vcols.forEach((c) => { if (PESOS[c.key]) { const add = Math.floor(ex * (PESOS[c.key] as number) / totP); w[c.key] += add; dado += add; } });
    w.cliente += (ex - dado);
  }
  let totalW = 0; vcols.forEach((c) => totalW += w[c.key]);

  const toggle = (set: Dispatch<SetStateAction<Set<string>>>, id: string) => set((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  function ordenar(col: ColKey) { setSort((s) => s.col === col ? { col, dir: (s.dir === 1 ? -1 : 1) } : { col, dir: 1 }); }
  function trocarTab(t: "todas" | "p1" | "p2" | "rep") { setTab(t); setFiltro(null); }

  const drag = useRef<{ key: ColKey; x: number; w: number } | null>(null);
  useEffect(() => {
    const mv = (e: MouseEvent) => { if (!drag.current) return; const nw = Math.max(44, drag.current.w + (e.clientX - drag.current.x)); setColW((p) => ({ ...p, [drag.current!.key]: nw })); };
    const up = () => { if (drag.current) { drag.current = null; document.body.style.cursor = ""; } };
    window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up);
    return () => { window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up); };
  }, []);

  function abrirDetalhe(c: CardProducao) {
    const k = key(c);
    const estavaAberto = abertos.has(k);
    toggle(setAbertos, k);
    const dc = c as DemoCard;
    if (estavaAberto || dc._itens || prodCache[k]) return;
    setProdCache((p) => ({ ...p, [k]: "loading" }));
    api.detalheProducao(c.pedido_id, c.parte).then((d) => {
      const flat: ItemDemo[] = (d.blocos || []).flatMap((b) => (b.sizes || []).map((s) => ({ ref: (s.cod || b.rotRef || b.ref || "—") + (s.conferir ? " (conferir)" : ""), desc: b.modelo || b.comp || "—", cor: b.cor || "—", hex: "", tam: s.tamanho || "—", qtd: s.qtd })));
      setProdCache((p) => ({ ...p, [k]: flat }));
    }).catch(() => setProdCache((p) => ({ ...p, [k]: [] })));
  }

  const pausaTotalMs = (c: CardProducao) => (Number(c.pausa_seg) || 0) * 1000 + (c.pausado_em ? Math.max(0, Date.now() - (parseDt(c.pausado_em)?.getTime() || Date.now())) : 0);

  function tempoCel(c: CardProducao) {
    const st = estado(c);
    if (st === "paus") return (
      <div className="tnv-tempo pz2">
        <span className="l"><span className="k">Produção:</span> <span className="tnv-num v">{c.iniciado_em ? hhmm(efetivoMs(c)) : "—"}</span></span>
        <span className="l pa"><span className="k">Pausa:</span> <span className="tnv-num v">{hhmm(pausaTotalMs(c))}</span></span>
      </div>
    );
    if (st === "prod") return <span className="tnv-tempo run"><Icon i={I.play} s={13} /><span className="tnv-num">{c.iniciado_em ? hhmm(efetivoMs(c)) : "—"}</span></span>;
    if (st === "tec") { const fim = parseDt(c.finalizado_em); const tec = c.iniciado_em && fim ? hhmm(efetivoMs(c)) : null; return <span className="tnv-tempo done">{tec ? tec + " de tecimento" : "tecido"}{fim && <span className="s">aguardando {desde(c.finalizado_em).replace("há ", "")}</span>}</span>; }
    return <span className="tnv-tempo off">—</span>;
  }
  function situBase(c: CardProducao) {
    const st = estado(c);
    if (st === "paus") return <span className="tnv-situp"><span className="st"><Icon i={I.pause} s={12} />PAUSADO</span><span className="mt" title={c.pausa_motivo || ""}>{c.pausa_motivo || "—"}</span></span>;
    if (st === "prod") return <span className="tnv-sit prod"><Icon i={I.play} s={12} />Produzindo</span>;
    if (st === "tec") return <span className="tnv-sit tec"><Icon i={I.check} s={13} />Tecido</span>;
    return <span className="tnv-sit lib"><span className="tnv-dotc" />Liberado</span>;
  }
  function situCel(c: CardProducao) {
    if (c.bloqueado) return <span className="tnv-situ-wrap">{situBase(c)}<span className="tnv-ret"><Icon i={I.lock} s={11} />Retido no PCP</span></span>;
    return situBase(c);
  }
  function acoesCel(c: CardProducao) {
    const st = estado(c); let left: ReactNode = null, right: ReactNode = null;
    if (st === "lib" && podeAcao("fazer")) right = <button className="tnv-ab pri" onClick={() => onAcao([c], "fazer")}><Icon i={I.play} s={13} />Iniciar</button>;
    else if (st === "prod") {
      // Produzindo: Pausar (esq) + Enviar (dir, manda o pedido inteiro pra frente num passo).
      // Pra mandar só uma cor pronta e deixar o resto tecendo, abra o pedido → "Enviar parcial".
      if (podeAcao("fazer") && onPausar) left = <button className="tnv-ab sec" onClick={() => onPausar(c)}><Icon i={I.pause} s={13} />Pausar</button>;
      if (podeAcao("enviar")) right = <button className="tnv-ab pri" title="Terminei de tecer — enviar pra Passadoria. (Pra mandar só uma cor, abra o pedido.)" onClick={() => onAcao([c], "enviar")}><Icon i={I.arrow} s={13} />Enviar</button>;
    } else if (st === "paus") { if (podeAcao("fazer") && onRetomar) right = <button className="tnv-ab pri" onClick={() => onRetomar(c)}><Icon i={I.play} s={13} />Retomar</button>; }
    // Estado "Tecido" (pedidos concluídos antes desta mudança): manter Parcial + Enviar.
    else if (st === "tec" && podeAcao("enviar")) { left = <button className="tnv-ab sec" title="Enviar só o que está pronto (cor ou tamanho)" onClick={() => { setJanelaParcial(true); setJanela(c); }}><Icon i={I.down} s={13} />Parcial</button>; right = <button className="tnv-ab pri" onClick={() => onAcao([c], "enviar")}><Icon i={I.arrow} s={13} />Enviar</button>; }
    return <div className="tnv-acts">{left || <span className="tnv-slot" />}{right}</div>;
  }

  function linhaCells(c: CardProducao) {
    const dd = diasRest(prazoDe(c));
    const st = estado(c);
    const expl = ehConsolidada(c) || !!c.codigo_pai;
    const k = key(c);
    const cell: Record<ColKey, ReactNode> = {
      _exp: <td className="tnv-ce">{st === "tec"
        ? <span className="tnv-c0wrap"><span className={"tnv-ck" + (sel.has(k) ? " on" : "")} onClick={(e) => { e.stopPropagation(); toggle(setSel, k); }} title="selecionar p/ envio em lote" /><span className="tnv-xp" onClick={(e) => { e.stopPropagation(); abrirDetalhe(c); }}><Icon i={I.chevR} s={14} /></span></span>
        : <span className="tnv-xp" onClick={(e) => { e.stopPropagation(); abrirDetalhe(c); }} title="ver produtos"><Icon i={I.chevR} s={14} /></span>}</td>,
      numero: <td><span className="tnv-cnum tnv-num">{expl ? <span className="tnv-expl"><Icon i={I.split} s={11} />{("Explosão " + (c.codigo_pai || "")).trim()}</span> : numCompacto(c)}<SeloNumero card={c} /></span></td>,
      cliente: <td><span className="tnv-cli-row"><span className="tnv-cli" title={textoCliente(c)}><ClienteNome c={c} />{ehUnica(c) && !ehRep(c) && <span className="tnv-uni">ÚNICA</span>}</span></span></td>,
      parteLabel: <td><span className="tnv-parte">{ehRep(c) ? "Reposição · Kit" : basePart(c.parte) === "parte-2" ? "Parte 2 · Finura 7" : basePart(c.parte) === "parte-unica" ? "Única · Galga " + galgaDe(c) : "Parte 1 · Finura 3"}</span></td>,
      pecas: <td><CelulaPecas card={c} /></td>,
      entrega: <td><span className="tnv-dt tnv-num">{brLong(prazoDe(c))}</span></td>,
      dias: <td><span className={"tnv-dias " + dd.cls}>{dd.txt}</span></td>,
      prioridade: <td><div className="tnv-cpri">{st !== "tec" && <button className={"tnv-star" + (c.prioridade ? " on" : "")} title="prioridade" onClick={(e) => { e.stopPropagation(); onPrioridade(c); }}><Icon i={c.prioridade ? I.starF : I.starO} s={16} /></button>}</div></td>,
      tempo: <td>{tempoCel(c)}</td>,
      situacao: <td>{situCel(c)}</td>,
      acoes: <td onClick={(e) => e.stopPropagation()}>{acoesCel(c)}</td>,
    };
    return vcols.map((col) => <Fragment key={col.key}>{cell[col.key]}</Fragment>);
  }

  return (
    <div className={"tnv tnv-app" + (maxi ? " tnv-max" : "")}>
      {/* faixa de seção */}
      <div className="tnv-faixa">
        <span className="tnv-fic"><Icon i={I.yarn} s={20} /></span>
        <h1>Tecelagem</h1>
        {demo && <span className="tnv-exp-badge"><span className="dot" />AMBIENTE EXPERIMENTAL · dados fictícios</span>}
        <span className="tnv-fsp" />
      </div>

      {/* barra de ferramentas */}
      <div className="tnv-tools">
        <label className="tnv-search"><Icon i={I.search} s={16} /><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar pedido, cliente, OP ou explosão…" /></label>
        <div className="tnv-rel">
          <button className={"tnv-tbtn" + (consulta ? " on" : "")} onClick={() => { setConsulta((v) => !v); setMaisFiltros(false); }}><Icon i={I.lock} s={15} />Aguardando PCP<span className="b">{ocultosPcpTab.length}</span></button>
          {consulta && (
            <div className="tnv-pop">
              <div className="tnv-pop-h"><Icon i={I.lock} s={14} />Aguardando PCP ({ocultosPcpTab.length})<button className="x" onClick={() => setConsulta(false)}><Icon i={I.x} s={13} /></button></div>
              <div className="tnv-pop-b">
                {ocultosPcpTab.length ? ocultosPcpTab.map((c) => (
                  <div key={key(c)} className="tnv-pcprow">
                    <span className="n tnv-num">{numCompacto(c)}</span>
                    <span className="cl"><ClienteNome c={c} /></span>
                    <span className="pz tnv-num">{pad2(c.pecas)} pç</span>
                    {onLiberar && podeAcao("fazer") ? <button className="tnv-ab pri sm" onClick={() => { setConsulta(false); onLiberar(c); }}>Liberar</button> : <button className="tnv-ab sec sm" onClick={() => { setConsulta(false); setJanela(c); }}>Abrir</button>}
                  </div>
                )) : <div className="tnv-pop-vaz">Nenhum pedido retido no PCP.</div>}
              </div>
            </div>
          )}
        </div>
        <div className="tnv-rel">
          <button className={"tnv-tbtn" + ((extra.atrasados || extra.urgentes) ? " on" : "")} onClick={() => { setMaisFiltros((v) => !v); setConsulta(false); }}><Icon i={I.sliders} s={15} />Filtros{(extra.atrasados || extra.urgentes) ? <span className="b teal">{(extra.atrasados ? 1 : 0) + (extra.urgentes ? 1 : 0)}</span> : null}</button>
          {maisFiltros && (
            <div className="tnv-pop">
              <div className="tnv-pop-h">Filtros adicionais<button className="x" onClick={() => setMaisFiltros(false)}><Icon i={I.x} s={13} /></button></div>
              <div className="tnv-pop-b">
                <button className="tnv-fopt" onClick={() => setExtra((e) => ({ ...e, atrasados: !e.atrasados }))}><span className={"tnv-ck" + (extra.atrasados ? " on" : "")} />Só atrasados</button>
                <button className="tnv-fopt" onClick={() => setExtra((e) => ({ ...e, urgentes: !e.urgentes }))}><span className={"tnv-ck" + (extra.urgentes ? " on" : "")} />Só urgentes</button>
              </div>
              <div className="tnv-pop-f"><button className="tnv-ab sec sm" onClick={() => { setExtra({ atrasados: false, urgentes: false }); setMaisFiltros(false); }}>Limpar</button></div>
            </div>
          )}
        </div>
        <button className="tnv-tbtn ic" onClick={() => onRecarregar?.()} title="Atualizar"><Icon i={I.refresh} s={15} />Atualizar</button>
        <button className={"tnv-tbtn ic" + (maxi ? " on" : "")} onClick={() => setMaxi((v) => !v)} title="Maximizar área de trabalho"><Icon i={I.maxic} s={15} />Maximizar</button>
        {demo && <span className="tnv-demo">● demonstração</span>}
      </div>

      {/* divisões (botões) */}
      <div className="tnv-dtabs-wrap">
        <div className="tnv-dtabs">
          {([["todas", "Todas", ""], ["p1", "Parte 1", "Finura 3"], ["p2", "Parte 2", "Finura 7"], ["rep", "Reposição de estoque", "Kits de estoque"]] as const).map(([k, nm, fin]) => (
            <button key={k} className={"tnv-dtab" + (tab === k ? " on" : "")} onClick={() => trocarTab(k)}>
              <span className="main"><span className="nm">{nm}</span>{fin ? <span className="fin">{fin}</span> : null}</span>
              <span className="ct">{divCount(k)}</span>
            </button>
          ))}
        </div>
      </div>

      {/* indicadores (filtros) */}
      <div className="tnv-kstrip">
        {([["todos", "Todos", kpi.todos, ""], ["prod", "Produzindo", kpi.prod, "green"], ["paus", "Pausados", kpi.paus, "orange"], ["lib", "Liberados", kpi.lib, "blue"], ["urg", "Urgentes", kpi.urg, "red"], ["tec", "Tecidos aguard. envio", kpi.tec, "teal"]] as const).map(([k, nm, val, cor]) => {
          const on = (k === "todos" && !filtro) || filtro === k;
          return <button key={k} className={"tnv-ki" + (on ? " on" : "")} onClick={() => setFiltro(k === "todos" ? null : (filtro === k ? null : (k as "lib" | "prod" | "paus" | "urg" | "tec")))}><span className={"kn " + cor}>{val}</span><span className="kl">{nm}</span></button>;
        })}
      </div>

      {/* tabela única */}
      <div className="tnv-tblbox">
        {selCards.length > 0 && (
          <div className="tnv-selbar">
            <span className="sn">{selCards.length} selecionado{selCards.length > 1 ? "s" : ""}</span>
            <span className="sm">· {selCards.reduce((s, c) => s + (Number(c.pecas) || 0), 0)} peças</span>
            <span className="sp" />
            <button className="tnv-ab sec sm" onClick={() => setSel(new Set())}>Limpar</button>
            <button className="tnv-ab pri sm" onClick={() => { onAcao(selCards, "enviar"); setSel(new Set()); }}><Icon i={I.arrow} s={13} />Enviar em lote à Passadoria</button>
          </div>
        )}
        {mobile ? (
          <div className="tnv-scroll tnv-mcards" ref={scrollRef}>
            {linhas.length ? linhas.map((c) => {
              const expl = ehConsolidada(c) || !!c.codigo_pai;
              const dd = diasRest(prazoDe(c));
              const side = c.bloqueado ? " s-ret" : estado(c) === "paus" ? " s-paus" : ehAtrasado(c) ? " s-late" : ehUrgente(c) ? " s-urg" : estado(c) === "prod" ? " s-run" : estado(c) === "tec" ? " s-tec" : "";
              return (
                <div key={key(c)} className={"tnv-mcard" + side} onClick={() => setJanela(c)}>
                  <div className="tnv-mc-top">
                    <span className="tnv-mc-num tnv-num">{expl ? <span className="tnv-expl"><Icon i={I.split} s={11} />{("Explosão " + (c.codigo_pai || "")).trim()}</span> : numCompacto(c)}</span>
                    <span className="tnv-mc-pcs tnv-num">{pad2(c.pecas)} pç</span>
                    {estado(c) !== "tec" && <button className={"tnv-star" + (c.prioridade ? " on" : "")} title="prioridade" onClick={(e) => { e.stopPropagation(); onPrioridade(c); }}><Icon i={c.prioridade ? I.starF : I.starO} s={18} /></button>}
                  </div>
                  <div className="tnv-mc-cli"><ClienteNome c={c} />{ehUnica(c) && !ehRep(c) && <span className="tnv-uni">ÚNICA</span>}</div>
                  <div className="tnv-mc-meta">
                    <span>{ehRep(c) ? "Reposição · Kit" : basePart(c.parte) === "parte-2" ? "Parte 2 · Finura 7" : basePart(c.parte) === "parte-unica" ? "Única · Galga " + galgaDe(c) : "Parte 1 · Finura 3"}</span>
                    <span className="sep">·</span><span>Entrega {brLong(prazoDe(c))}</span>
                    <span className={"tnv-dias " + dd.cls}>{dd.txt}</span>
                  </div>
                  <div className="tnv-mc-bot">
                    <span className="tnv-mc-sit">{situCel(c)}{tempoCel(c)}</span>
                    <span className="tnv-mc-acts" onClick={(e) => e.stopPropagation()}>{acoesCel(c)}</span>
                  </div>
                </div>
              );
            }) : <div className="tnv-vaz2">— nenhuma ordem para este filtro</div>}
          </div>
        ) : (
        <div className="tnv-scroll" ref={scrollRef}>
          <table className="tnv-grid" style={{ width: totalW + "px" }}>
            <colgroup>{vcols.map((c) => <col key={c.key} style={{ width: w[c.key] + "px" }} />)}</colgroup>
            <thead>
              <tr>
                {vcols.map((c, i) => {
                  const al = c.align === "r" ? " r" : c.align === "c" ? " c" : "";
                  const sorted = c.sort && sort.col === c.key;
                  return (
                    <th key={c.key} className={al.trim() + (sorted ? " sorted" : "")}>
                      <div className="thin" style={{ cursor: c.sort ? "pointer" : "default" }} onClick={() => c.sort && ordenar(c.key)}>{c.label}{sorted ? <span className="so">{sort.dir > 0 ? "▲" : "▼"}</span> : null}</div>
                      {i < vcols.length - 1 && <span className="grip" onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); drag.current = { key: c.key, x: e.clientX, w: w[c.key] }; document.body.style.cursor = "col-resize"; }} />}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {linhas.length ? linhas.map((c, i) => {
                const k = key(c); const open = abertos.has(k);
                const side = c.bloqueado ? " s-ret" : estado(c) === "paus" ? " s-paus" : ehAtrasado(c) ? " s-late" : ehUrgente(c) ? " s-urg" : estado(c) === "prod" ? " s-run" : estado(c) === "tec" ? " s-tec" : "";
                const expl = ehConsolidada(c) || !!c.codigo_pai;
                const prods = (c as DemoCard)._itens || prodCache[k] || [];
                const reunidos = (c as DemoCard)._reunidos || (c.numero_erp || "").split(",").map((s) => s.trim()).filter(Boolean).map((n) => ({ num: n, cli: "" }));
                return (
                  <Fragment key={k}>
                    <tr className={(i % 2 ? "alt" : "") + side + (open ? " open" : "")} onClick={() => setJanela(c)} title="clique p/ abrir o pedido">
                      {linhaCells(c)}
                    </tr>
                    {open && (
                      <tr className="tnv-det"><td colSpan={vcols.length}><div className="tnv-det-in">
                        {expl ? <><h5>Pedidos reunidos</h5><div className="pds">{reunidos.map((r, j) => <span key={j} className="pd">{r.num}{r.cli ? " · " + r.cli : ""}</span>)}</div></> : null}
                        <h5 style={{ marginTop: expl ? 10 : 0 }}>Produtos</h5>
                        {prods === "loading" ? <div className="tnv-det-vaz">Carregando itens…</div> : (prods as ItemDemo[]).length ? (
                          <div className="tnv-ptbl2"><div className="ph"><span>Ref.</span><span>Produto</span><span>Cor</span><span>Tamanho</span><span className="r">Qtde</span></div>
                            {(prods as ItemDemo[]).map((it, j) => <div key={j} className={"pr" + (j % 2 ? " alt" : "")}><span className="ref tnv-num">{it.ref}</span><span>{escrita(it.desc)}</span><span><span className="tnv-sw" style={{ background: it.hex || "#cbd2dc" }} />{escrita(it.cor)}</span><span className="tnv-num">{it.tam}</span><span className="r tnv-num">{it.qtd}</span></div>)}
                          </div>
                        ) : <div className="tnv-det-vaz">Clique na linha para abrir a janela do pedido e ver os itens.</div>}
                      </div></td></tr>
                    )}
                  </Fragment>
                );
              }) : <tr><td colSpan={vcols.length}><div className="tnv-vaz2">— nenhuma ordem para este filtro</div></td></tr>}
            </tbody>
          </table>
        </div>
        )}
      </div>

      {/* rodapé */}
      <div className="tnv-foot">
        <span>Ordens exibidas: <b>{linhas.length}</b></span>
        <span>Peças exibidas: <b className="tnv-num">{totalPecas}</b></span>
        {sel.size > 0 ? <span className="selinfo">{selCards.length} selecionada(s)</span> : null}
        <span className="sp" />
        {demo ? <span className="env">demonstração — nada é salvo</span> : null}
      </div>

      {janela && <JanelaPedido key={key(janela)} card={janela as DemoCard} demo={demo} mobile={mobile} abrirParcial={janelaParcial} onAcao={onAcao} onClose={() => { setJanela(null); setJanelaParcial(false); }} onDesfez={() => onRecarregar?.()} />}
    </div>
  );
}

/* ── JANELA INTERNA (MDI): arrastável, redimensionável, não escurece o fundo ─ */
function JanelaPedido({ card, demo, mobile, abrirParcial, onAcao, onClose, onDesfez }: { card: DemoCard; demo?: boolean; mobile?: boolean; abrirParcial?: boolean; onAcao?: (cards: CardProducao[], acao: Acao) => void; onClose: () => void; onDesfez?: () => void }) {
  const expl = ehConsolidada(card) || !!card.codigo_pai;
  const [ocupado, setOcupado] = useState(false);
  // Envio parcial POR COR E TAMANHO (docs/14): manda pra frente só o que já terminou.
  const [parcialOn, setParcialOn] = useState(!!abrirParcial);
  // O que JÁ saiu da Tecelagem (rótulo do envio → peças): aparece como "enviada" na lista.
  const [enviados, setEnviados] = useState<Map<string, number>>(new Map());
  // Envios que já seguiram da Tecelagem pra frente (pra mostrar "já enviado" na janela).
  const [enviosFeitos, setEnviosFeitos] = useState<{ cor: string; pecas: number; destino: string }[]>([]);
  const [sel, setSel] = useState<Set<string>>(new Set()); // linhas marcadas p/ enviar
  async function carregarEnviados() {
    if (demo) return;
    try {
      const f = await api.fichaPecasProducao(card.pedido_id, card.parte);
      const m = new Map<string, number>();
      const lista: { cor: string; pecas: number; destino: string }[] = [];
      const vistas = new Set<string>();
      for (const e of f.envios || []) {
        if (!e.rotulo || e.de_setor !== "tecelagem") continue;
        if (!m.has(e.rotulo)) m.set(e.rotulo, Number(e.pecas) || 0);
        if (!vistas.has(e.rotulo)) { vistas.add(e.rotulo); lista.push({ cor: e.rotulo, pecas: Number(e.pecas) || 0, destino: e.para_setor }); }
      }
      setEnviados(m);
      setEnviosFeitos(lista);
    } catch { /* ok */ }
  }
  useEffect(() => { carregarEnviados(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [card.pedido_id, card.parte]);
  // LINHAS do pedido (cor + peça + tamanho): cada uma pode seguir sozinha. Usada na telinha de envio
  // parcial e no "Concluir". Envio antigo, de cor inteira, marca todas as linhas daquela cor.
  type Linha = { chave: string; cor: string; hex: string; modelo: string; peca: string; pecas: number; enviada: boolean };
  function listaDeLinhas(): Linha[] {
    const m = new Map<string, Linha>();
    for (const it of itens) {
      const cor = it.cor || "—";
      const chave = it.chave || [cor, it.desc, it.tipo || "", it.tam].join("|");
      const g = m.get(chave) || { chave, cor, hex: it.hex, modelo: it.desc, peca: [it.tipo, it.tam].filter(Boolean).join(" ") + (it.tassel ? " com tassel" : ""), pecas: 0, enviada: enviados.has(chave) || enviados.has(cor) };
      g.pecas += Number(it.qtd) || 0;
      m.set(chave, g);
    }
    return [...m.values()];
  }
  const marcar = (chaves: string[], ligar: boolean) => setSel((s) => { const n = new Set(s); for (const k of chaves) ligar ? n.add(k) : n.delete(k); return n; });
  // CONCLUIR o envio parcial: manda pra Passadoria o que foi MARCADO, fecha a telinha, e o resto do
  // pedido CONTINUA tecendo (regra do André: "escolhi o que enviar, clico em concluir e a telinha fecha").
  async function concluirParcial() {
    const escolhidas = listaDeLinhas().filter((g) => sel.has(g.chave) && !g.enviada);
    if (ocupado) return;
    if (!escolhidas.length) { dialog.avisar("Escolha o que já terminou.", "Marque a cor inteira ou só os tamanhos prontos."); return; }
    const pecas = escolhidas.reduce((s, g) => s + g.pecas, 0);
    if (demo) {
      setEnviados((s) => { const n = new Map(s); for (const g of escolhidas) n.set(g.chave, g.pecas); return n; });
      dialog.sucesso(`(demonstração) ${pecas} peça(s) enviada(s) pra Passadoria — nada é salvo.`);
      setSel(new Set()); setParcialOn(false); return;
    }
    setOcupado(true);
    let enviou = 0; let msgErro = "";
    for (const g of escolhidas) {
      try { const r = await api.enviarParcialProducao(card.pedido_id, card.parte, g.pecas, g.chave); if (r.ok) enviou += g.pecas; else msgErro = r.msg || ""; }
      catch { msgErro = "falha de conexão"; }
    }
    setOcupado(false); setSel(new Set()); setParcialOn(false);
    if (enviou && msgErro) { await dialog.erro(`Foram ${enviou} de ${pecas} peças.`, msgErro); onDesfez?.(); onClose(); }
    else if (enviou) { dialog.sucesso(`${enviou} peça(s) enviada(s) pra Passadoria — o resto do pedido continua tecendo.`); onDesfez?.(); onClose(); }
    else dialog.erro("Não consegui enviar.", msgErro);
  }
  // Concluir é SEMPRE um ato deliberato (botão + confirmação). Fechar a janela ou o app NUNCA
  // conclui o pedido — ele só sai da Tecelagem quando a pessoa clica em "Concluir".
  const jaEnviado = enviosFeitos.reduce((s, e) => s + e.pecas, 0);
  const temParcial = enviosFeitos.length > 0; // o pedido já mandou cor(es) pra frente
  // ENVIAR tudo que está aqui pra Passadoria, num passo (o André: "eu envio e o que sobra continua
  // tecendo" — pra deixar cor tecendo, usa o Enviar parcial; este manda o que está no setor).
  async function enviarTudo() {
    if (ocupado || !onAcao) return;
    if (card.pausado_em) { dialog.avisar("O pedido está pausado.", "Retome a produção antes de enviar."); return; }
    const texto = temParcial
      ? `Enviar pra Passadoria as ${card.pecas} peças que estão aqui? O que já seguiu (${jaEnviado} peças) se junta a elas lá. Se ainda falta tecer alguma peça, feche e use "Enviar parcial".`
      : `Enviar este pedido (${card.pecas} peças) pra Passadoria? Envie só quando terminar de tecer — pra mandar só o que está pronto, use "Enviar parcial".`;
    if (!(await dialog.confirmar({ titulo: "Enviar pra Passadoria?", texto, okLabel: "Enviar" }))) return;
    onAcao([card], "enviar");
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
  const [locData, setLocData] = useState<{ aqui: string; localizacoes: Loc[]; total: number } | null>(null);
  useEffect(() => {
    if (card._itens) {
      setItensReais(null);
      // Demo: monta o resumo de localização a partir do próprio card parcial.
      setLocData((card.parcial && card.pecas_total)
        ? { aqui: String(card.setor || "tecelagem"), localizacoes: [{ setor: String(card.setor || "tecelagem"), pecas: Number(card.pecas) || 0 }, ...((card.parcial_setores as Loc[]) || [])], total: Number(card.pecas_total) }
        : null);
      return;
    }
    let vivo = true; setCarregandoItens(true);
    api.detalheProducao(card.pedido_id, card.parte)
      .then((d) => {
        if (!vivo) return;
        const flat: ItemDemo[] = (d.blocos || []).flatMap((b) =>
          (b.sizes || []).map((s) => ({ ref: (s.cod || b.rotRef || b.ref || "—") + (s.conferir ? " (conferir)" : ""), desc: b.modelo || b.comp || "—", cor: b.cor || "—", hex: "", tam: s.tamanho || "—", qtd: s.qtd, loc: s.localizacao || b.localizacao, tipo: s.tipo, chave: s.chave, tassel: s.tassel })));
        setItensReais(flat);
        // VISÃO COMPLETA: guarda o resumo por localização (só quando o pedido usa parcial).
        setLocData((d.localizacoes && d.localizacoes.length)
          ? { aqui: String(d.aqui || card.setor || "tecelagem"), localizacoes: d.localizacoes as Loc[], total: Number(d.pecas_total) || flat.reduce((s, x) => s + x.qtd, 0) }
          : null);
      })
      .catch(() => { if (vivo) { setItensReais([]); setLocData(null); } })
      .finally(() => { if (vivo) setCarregandoItens(false); });
    return () => { vivo = false; };
  }, [card.pedido_id, card.parte, card._itens]);

  const n = expl ? "Explosão " + (card.codigo_pai || "") : numCompacto(card);
  const situ = card.pausado_em ? { t: "Pausado", c: "paus" } : card.status === "fazendo" ? { t: "Produzindo", c: "prod" } : card.status === "pronto" ? { t: "Tecido", c: "tec" } : card.bloqueado ? { t: "Bloqueado (PCP)", c: "lock" } : { t: "Liberado para produção", c: "lib" };
  const itens: ItemDemo[] = card._itens || itensReais || [];
  const parteLabel = ehRep(card) ? "Reposição · Kit" : basePart(card.parte) === "parte-2" ? "Parte 2 · Finura 7" : basePart(card.parte) === "parte-unica" ? "Única · Galga " + galgaDe(card) : "Parte 1 · Finura 3";
  // VISÃO COMPLETA: o pedido aparece inteiro; `aqui` é o setor desta visão (pra colorir).
  const aqui = locData?.aqui || String(card.setor || "tecelagem");
  const showLoc = temLocalizacoes(locData?.localizacoes);
  const tabelaProdutos = (
    <div className={"tnv-ptbl" + (showLoc ? " loc" : "")}>
      <div className="ph"><span>Ref.</span><span>Produto</span><span>Cor</span><span>Tamanho</span><span className="r">Qtde</span>{showLoc && <span>Localização</span>}</div>
      {itens.map((it, i) => <div key={i} className={"pr" + (i % 2 ? " alt" : "")}><span className="pref tnv-num"><Icon i={I.yarn} s={13} />{it.ref}</span><span>{escrita(it.desc)}</span><span><span className="tnv-sw" style={{ background: it.hex || "#cbd2dc" }} />{escrita(it.cor)}</span><span className="tnv-num">{it.tam}</span><span className="r tnv-num">{it.qtd}</span>{showLoc && <span><LocBadge setor={it.loc} aqui={aqui} /></span>}</div>)}
    </div>
  );

  // No celular a janela vira uma folha em tela cheia (não arrastável).
  const style: CSSProperties = mobile
    ? { left: 0, top: 0, width: "100vw", height: "100dvh", borderRadius: 0 }
    : max
    ? { left: 12, top: 64, width: "calc(100vw - 24px)", height: "calc(100vh - 80px)" }
    : { left: pos.x, top: pos.y, width: size.w, height: min ? undefined : size.h };

  return (
    <div className={"tnv-win" + (mobile ? " tnv-win-mob" : "")} style={style} onMouseDown={(e) => e.stopPropagation()}>
      <div className="tnv-win-t" onMouseDown={(e) => { if (!max && !mobile) drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y }; }}>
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
              <div className="f"><span className="k">Cliente:</span><span className="v"><ClienteNome c={card} /></span></div>
              <div className="f"><span className="k">Parte:</span><span className="v">{parteLabel}</span></div>
              <div className="f"><span className="k">Entrega:</span><span className="v tnv-num">{brLong(prazoDe(card))}</span></div>
              <div className="f"><span className="k">Peças:</span><span className="v tnv-num">{pad2(card.pecas)}</span>{expl && card._reunidos && <><span className="k" style={{ width: "auto", marginLeft: 14 }}>Pedidos reunidos:</span><span className="v tnv-num">{card._reunidos.length}</span></>}</div>
              <div className="f"><span className="k">Situação:</span><span className={"tnv-badge " + situ.c}>{situ.t}</span></div>
            </div>
          )}
          {abas[aba] === "Dados Gerais" && enviosFeitos.length > 0 && (
            <div className="tnv-enviados">
              <div className="h"><Icon i={I.down} s={13} />Já enviado pra frente · {jaEnviado} de {card.pecas_total || (card.pecas + jaEnviado)} peças</div>
              {enviosFeitos.map((e) => (
                <div key={e.cor} className="ln">
                  <span className="nm">{nomeEnvio(e.cor)}</span>
                  <span className="pc tnv-num">{e.pecas} pç</span>
                  <span className="dest">→ {nomeSetor(e.destino)}</span>
                </div>
              ))}
              <div className="obs">Aqui continuam {card.pecas} peças. O pedido só é dado como completo quando todas as peças chegam à Revisão.</div>
            </div>
          )}
          {abas[aba] === "Dados Gerais" && itens.length > 0 && (<>
            <ResumoLoc total={locData?.total || 0} localizacoes={locData?.localizacoes} aqui={aqui} />
            <div className="tnv-ptbl-h" style={{ marginTop: 16 }}><Icon i={I.grid} s={14} />{expl ? "Produtos da Explosão" : "Produtos do Pedido"}</div>
            {tabelaProdutos}
          </>)}
          {abas[aba] === "Pedidos Reunidos" && (
            <div className="tnv-ptbl">
              <div className="ph" style={{ gridTemplateColumns: "120px 1fr" }}><span>Pedido</span><span>Cliente</span></div>
              {(card._reunidos || []).map((r, i) => <div key={r.num} className={"pr" + (i % 2 ? " alt" : "")} style={{ gridTemplateColumns: "120px 1fr" }}><span className="pref tnv-num">{r.num}</span><span>{r.cli}</span></div>)}
            </div>
          )}
          {abas[aba] === "Produtos / Itens" && (
            itens.length ? (
              <><ResumoLoc total={locData?.total || 0} localizacoes={locData?.localizacoes} aqui={aqui} />
              <div className="tnv-ptbl-h"><Icon i={I.grid} s={14} />{expl ? "Produtos da Explosão" : "Produtos do Pedido"}</div>
              {tabelaProdutos}</>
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
          <BotaoExcluirPedido card={card} onFeito={() => { onClose(); onDesfez?.(); }} />
          {expl && card.status !== "fazendo" && card.status !== "pronto" && <button className="tnv-b sec" disabled={ocupado} title="Desfazer a explosão — os pedidos voltam pra A conferir (só antes de começar a tecer)" onClick={desfazer} style={{ color: "var(--ds-red)" }}><Icon i={I.back} s={14} />Desfazer</button>}
          <span className="sp" />
          {card.status === "fazendo" && onAcao && podeAcao("finalizar") ? (<>
            {card.pausado_em && <span className="tnv-win-ph"><Icon i={I.pause} s={13} />Retome antes de finalizar</span>}
            <button className="tnv-b sec" onClick={onClose}><Icon i={I.x} s={13} />Cancelar</button>
            {!card.pausado_em && podeAcao("enviar") && <button className="tnv-b sec" title="Enviar uma cor ou um tamanho que já terminou (o resto continua tecendo)" onClick={() => setParcialOn(true)}><Icon i={I.down} s={13} />Enviar parcial</button>}
            <button className="tnv-b pri" disabled={ocupado || !!card.pausado_em} title={card.pausado_em ? "Retome a produção antes de enviar." : "Terminei de tecer — envia as peças que estão aqui pra Passadoria."} onClick={enviarTudo}><Icon i={I.arrow} s={14} />Enviar</button>
          </>) : card.status === "pronto" && onAcao && podeAcao("enviar") && !card.pausado_em ? (<>
            <button className="tnv-b sec" onClick={onClose}><Icon i={I.x} s={13} />Fechar</button>
            <button className="tnv-b pri" title="Enviar uma cor ou um tamanho que já terminou (o resto continua aqui)" onClick={() => setParcialOn(true)}><Icon i={I.down} s={13} />Enviar parcial</button>
          </>) : card.status === "aguardando" && onAcao && podeAcao("fazer") && !card.bloqueado ? (<>
            {/* Pedido LIBERADO (ainda não começou): a janela oferece Iniciar, igual à linha da tabela.
                Finalizar e Enviar parcial só aparecem DEPOIS de iniciar (não dá pra enviar/concluir o
                que ainda não foi tecido). */}
            <span className="tnv-win-ph"><Icon i={I.play} s={13} />Comece a tecer para finalizar ou enviar parcial</span>
            <button className="tnv-b sec" onClick={onClose}><Icon i={I.x} s={13} />Fechar</button>
            <button className="tnv-b pri" title="Começar a tecer este pedido." onClick={() => { onAcao([card], "fazer"); onClose(); }}><Icon i={I.play} s={13} />Iniciar</button>
          </>) : (
            <button className="tnv-b sec" onClick={onClose}><Icon i={I.x} s={13} />Fechar</button>
          )}
        </div>
        {parcialOn && (() => {
          const linhas = listaDeLinhas();
          const porCor = new Map<string, Linha[]>();
          for (const l of linhas) porCor.set(l.cor, [...(porCor.get(l.cor) || []), l]);
          const disponiveis = linhas.filter((g) => !g.enviada);
          const nSel = disponiveis.filter((g) => sel.has(g.chave)).length;
          const somaSel = disponiveis.filter((g) => sel.has(g.chave)).reduce((s, g) => s + g.pecas, 0);
          const somaFica = disponiveis.reduce((s, g) => s + g.pecas, 0) - somaSel;
          const variosModelos = new Set(linhas.map((l) => l.modelo)).size > 1;
          const caixa = (on: boolean) => <span className={"tnv-parc-ck" + (on ? " on" : "")}>{on && <Icon i={I.check} s={12} />}</span>;
          return (
            <div className="tnv-parcbg" onClick={() => { if (!ocupado) setParcialOn(false); }}>
              <div className="tnv-parc" onClick={(e) => e.stopPropagation()}>
                <div className="tnv-parc-h"><Icon i={I.down} s={15} />Enviar peças prontas pra Passadoria<button className="x" onClick={() => setParcialOn(false)}><Icon i={I.x} s={14} /></button></div>
                <div className="tnv-parc-b">
                  <p><b>Marque</b> o que já terminou: a cor inteira ou só um tamanho. Cada lote vai <b>inteiro</b>. Ao <b>concluir</b>, vai pra Passadoria e o resto <b>continua tecendo</b>.</p>
                  <div className="tnv-parc-acoes">
                    <button type="button" className="tnv-ab sec sm" disabled={ocupado || nSel === disponiveis.length} onClick={() => setSel(new Set(disponiveis.map((l) => l.chave)))}>Selecionar todos</button>
                    <button type="button" className="tnv-ab sec sm" disabled={ocupado || !nSel} onClick={() => setSel(new Set())}>Limpar seleção</button>
                  </div>
                  {!linhas.length && <div className="tnv-det-vaz">{carregandoItens ? "Carregando itens…" : "Sem itens nesta parte."}</div>}
                  {[...porCor].map(([cor, ls]) => {
                    const disp = ls.filter((l) => !l.enviada);
                    const todas = disp.length > 0 && disp.every((l) => sel.has(l.chave));
                    const total = ls.reduce((s, l) => s + l.pecas, 0);
                    return (
                      <div key={cor} className="tnv-parc-cor">
                        <button type="button" className={"tnv-parc-ch" + (todas ? " on" : "")} disabled={!disp.length} title="Marcar a cor inteira" onClick={() => marcar(disp.map((l) => l.chave), !todas)}>
                          {disp.length ? caixa(todas) : <span className="tnv-parc-ck done"><Icon i={I.check} s={12} /></span>}
                          <span className="tnv-sw" style={{ background: ls[0].hex || "var(--ds-colh)" }} />
                          <span className="nm">{escrita(cor)}</span>
                          <span className="pc tnv-num">{total} peças</span>
                        </button>
                        {ls.map((g) => g.enviada ? (
                          <div key={g.chave} className="tnv-parc-ln done">
                            <span className="tnv-parc-ck done"><Icon i={I.check} s={12} /></span>
                            <span className="tx"><span className="pe">{escrita(g.peca)}</span>{variosModelos && <span className="mo">{escrita(g.modelo)}</span>}</span>
                            <span className="pc tnv-num">{g.pecas}</span>
                            <span className="feito">enviada</span>
                          </div>
                        ) : (
                          <button key={g.chave} type="button" className={"tnv-parc-ln" + (sel.has(g.chave) ? " on" : "")} onClick={() => marcar([g.chave], !sel.has(g.chave))}>
                            {caixa(sel.has(g.chave))}
                            <span className="tx"><span className="pe">{escrita(g.peca)}</span>{variosModelos && <span className="mo">{escrita(g.modelo)}</span>}</span>
                            <span className="pc tnv-num">{g.pecas}</span>
                          </button>
                        ))}
                      </div>
                    );
                  })}
                </div>
                <div className="ds-resumo" aria-live="polite">
                  <span>Selecionados: <b>{nSel}</b> de {disponiveis.length} lotes</span>
                  <span>Vão: <b>{somaSel}</b> peças</span>
                  <span>Ficam: <b>{somaFica}</b> peças</span>
                </div>
                <div className="tnv-parc-f">
                  <button className="tnv-ab sec sm" disabled={ocupado} onClick={() => setParcialOn(false)}>Cancelar</button>
                  <button className="tnv-ab pri sm" disabled={ocupado || !somaSel} onClick={concluirParcial}><Icon i={I.check} s={13} />{ocupado ? "Enviando…" : somaSel ? `Concluir (${somaSel} pç)` : "Concluir"}</button>
                </div>
              </div>
            </div>
          );
        })()}
        <span className="tnv-win-rez" onMouseDown={(e) => { e.preventDefault(); rez.current = { x: e.clientX, y: e.clientY, w: size.w, h: size.h }; }} />
      </>)}
    </div>
  );
}
