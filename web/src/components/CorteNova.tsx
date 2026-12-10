// ============================================================================
// Passadoria — VISUAL NOVO (experimental, só admin). Arquivo isolado e reversível.
// Mesma aparência aprovada da Tecelagem (tabela única, abas de divisão, indicadores
// que filtram, situação em texto colorido, janela interna, pausa com motivo), mas
// com os DADOS e o FLUXO REAIS da Passadoria:
//
//   Aguardando → (Passar) → Passando → (Enviar p/ corte) → Corte
//
// Reaproveita 100% das AÇÕES reais (via props do Quadro: onAcao fazer/enviar,
// onPrioridade, onLiberar, onPausar, onRetomar). NÃO cria regra de negócio, NÃO
// toca no back, no Syntech, no banco nem nas permissões. O sistema hoje trabalha por
// PARTE INTEIRA (não conta peça a peça recebida/passada), então a tela usa as colunas
// que existem de verdade — nunca número inventado.
//
// • Modo DEMONSTRAÇÃO (demo.ts): quando ligado, usa simulação local (dados fictícios)
//   — NUNCA grava no banco nem envia ao Syntech.
// ============================================================================
import { BotaoRetrabalho } from "./Retrabalho";
import { BotaoVoltar } from "./VoltarEtapa";
import { BotaoExplosao } from "./PedidosExplosao";
import { useEffect, useRef, useState, Fragment, type ReactNode, type Dispatch, type SetStateAction, type CSSProperties } from "react";
import { api, type CardProducao, type LinhaCorte } from "../api";
import { dialog } from "../ds/dialog";
import { isDemo } from "../demo";
import {
  type Acao, type QuadroCfg, podeAcao,
  basePart, galgaDe, ehRep, ehConsolidada, numCompacto,
} from "./Quadro";
import { CelulaPecas, SeloNumero, ResumoLoc, LocBadge, temLocalizacoes, juntarPartes, efetivoJunto, temDuasPartes, type CardJunto, type Loc } from "./parcial-visao";
import { BotaoExcluirPedido } from "./BotaoExcluirPedido";
import { CostureirasAba } from "./CostureirasAba";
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
  search: svg("M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z|M20 20l-3.2-3.2"),
  lock: svg("M5 11h14v10H5z|M8 11V7a4 4 0 0 1 8 0v4"),
  chevR: svg("M9 6l6 6-6 6"),
  starO: svg("M12 3.3l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8L4.4 9.4l5.8-.8z"),
  starF: svg("M12 3.3l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8L4.4 9.4l5.8-.8z", { fill: true }),
  check: svg("M4 12l5 5L20 6"),
  x: svg("M18 6 6 18|M6 6l12 12"),
  min: svg("M5 12h14"),
  sq: svg("M5 5h14v14H5z"),
  rest: svg("M8 8V5h11v11h-3|M5 8h11v11H5z"),
  arrow: svg("M5 12h14|M12 5l7 7-7 7"),
  split: svg("M16 3h5v5|M21 3l-7 7|M8 21H3v-5|M3 21l7-7|M3 8V3h5"),
  back: svg("M9 14 4 9l5-5|M4 9h11a5 5 0 0 1 0 10h-1"),
  grid: svg("M4 6h16M4 12h16M4 18h16"),
  yarn: svg("M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z|M8 5c3 3 3 11 0 14|M16 5c-3 3-3 11 0 14"),
  refresh: svg("M21 12a9 9 0 1 1-2.6-6.4|M21 3v6h-6"),
  maxic: svg("M8 3H5a2 2 0 0 0-2 2v3|M16 3h3a2 2 0 0 1 2 2v3|M8 21H5a2 2 0 0 1-2-2v-3|M16 21h3a2 2 0 0 0 2-2v-3"),
  sliders: svg("M3 5h18|M6 12h12|M10 19h4"),
  down: svg("M12 3v12|M8 11l4 4 4-4|M5 21h14"),
  scissors: svg("M6 3a3 3 0 1 0 0 6 3 3 0 1 0 0-6z|M6 15a3 3 0 1 0 0 6 3 3 0 1 0 0-6z|M20 4 8.12 15.88|M14.47 14.48 20 20|M8.12 8.12 12 12"),
};
const Icon = ({ i, s = 16 }: { i: (s: number) => ReactNode; s?: number }) => <>{i(s)}</>;

/* ── tipos de demonstração (só no modo demo) ─────────────────────────────── */
type ItemDemo = { ref: string; desc: string; cor: string; hex: string; tam: string; qtd: number; loc?: string; espera?: boolean; chave?: string };
type DemoCard = CardProducao & { _itens?: ItemDemo[]; _reunidos?: { num: string; cli: string }[] };

/* ── simulação (modo demonstração): cobre os estados reais. NUNCA grava. ──── */
function demoCards(): DemoCard[] {
  const dISO = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
  const minsAgo = (m: number) => new Date(Date.now() - m * 60000).toISOString();
  const alana: ItemDemo[] = [
    { ref: "1012", desc: "Manta Alana", cor: "Terracota", hex: "#b5603a", tam: "1,20 x 1,80", qtd: 10 },
    { ref: "2050", desc: "Capa Almofada Alana", cor: "Palha", hex: "#d9c39a", tam: "50 x 50", qtd: 12 },
  ];
  const balls: ItemDemo[] = [
    { ref: "0053", desc: "Manta Balls Queen", cor: "Bege Novo", hex: "#d2a86a", tam: "2,40 x 2,20", qtd: 12 },
    { ref: "0002", desc: "Almofada Balls", cor: "Maré", hex: "#5b8fd6", tam: "50 x 50", qtd: 24 },
  ];
  const c = (o: Partial<DemoCard>): DemoCard => ({ pedido_id: o.numero_erp || Math.random().toString(36).slice(2), parte: "parte-1", status: "aguardando", pecas: 0, cliente_nome: "—", ...o } as DemoCard);
  // Parcial p/ demonstrar a VISÃO COMPLETA: pedido de 12 espalhado — 4 no Corte, 4 ainda na
  // Passadoria (atrás) e 4 já na Costura (à frente).
  const parcialItens: ItemDemo[] = [
    { ref: "1061", desc: "Manta Begônia", cor: "Golden", hex: "#d2a86a", tam: "1,50 x 2,00", qtd: 4, loc: "costura" },
    { ref: "1061", desc: "Capa Begônia", cor: "Areia", hex: "#d9c39a", tam: "0,50 x 0,50", qtd: 4, loc: "corte" },
    { ref: "1061", desc: "Manta Begônia", cor: "Marinho", hex: "#2b3f66", tam: "1,50 x 2,00", qtd: 4, loc: "passadoria" },
  ];
  return [
    c({ numero_erp: "10433", cliente_nome: "Casa Bonita Decorações", parte: "parte-unica", status: "fazendo", pecas: 4, pecas_total: 12, parcial: 1, parcial_setores: [{ setor: "passadoria", pecas: 4 }, { setor: "costura", pecas: 4 }], setor: "corte", data_entrega: dISO(2), prioridade: 1, iniciado_em: minsAgo(50), _itens: parcialItens }),
    // A CORTAR
    c({ numero_erp: "10428", cliente_nome: "Casa & Lar Decorações", parte: "parte-1", status: "aguardando", pecas: 48, data_entrega: dISO(-2), prioridade: 1, _itens: alana }),
    c({ numero_erp: "10402,10419", codigo_pai: "204", cliente_nome: "Explosão · Balls Queen", parte: "parte-1", status: "aguardando", pecas: 48, data_entrega: dISO(2), _itens: balls, _reunidos: [{ num: "10402", cli: "Lar Doce Lar Atacado" }, { num: "10419", cli: "Casa Nova Enxovais" }] }),
    c({ numero_erp: "10455", cliente_nome: "Mundo do Enxoval", parte: "parte-1", status: "aguardando", pecas: 24, data_entrega: dISO(1), _itens: alana }),
    // CORTANDO
    c({ numero_erp: "10402", cliente_nome: "Lar Doce Lar Atacado", parte: "parte-1", status: "fazendo", pecas: 120, data_entrega: dISO(3), iniciado_em: minsAgo(72), _itens: alana }),
    c({ numero_erp: "10410", cliente_nome: "Villa Têxtil Atacado", parte: "parte-2", status: "fazendo", pecas: 45, data_entrega: dISO(4), iniciado_em: minsAgo(40), _itens: alana }),
    // CORTADOS (prontos p/ gerar romaneio)
    c({ numero_erp: "10415", cliente_nome: "Atelier do Lar Enxovais", parte: "parte-1", status: "pronto", pecas: 64, data_entrega: dISO(4), iniciado_em: minsAgo(140), finalizado_em: minsAgo(20), _itens: alana }),
    c({ numero_erp: "10360", cliente_nome: "Requinte Lar Decorações", parte: "parte-2", status: "pronto", pecas: 18, data_entrega: dISO(6), iniciado_em: minsAgo(200), finalizado_em: minsAgo(60), _itens: alana }),
    // KITS (pronta entrega)
    c({ numero_erp: "KT1066", cliente_nome: "Decor Prime Casa", parte: "pronta-entrega", status: "aguardando", pecas: 6, data_entrega: dISO(3), _itens: balls }),
    c({ numero_erp: "KT1078", cliente_nome: "Bella Casa Atacado", parte: "pronta-entrega", status: "pronto", pecas: 8, data_entrega: dISO(5), iniciado_em: minsAgo(80), finalizado_em: minsAgo(10), _itens: balls }),
    // REPOSIÇÃO
    c({ numero_erp: "10388", cliente_nome: "Reposição · Kit Maré", parte: "parte-1", reposicao: 1, status: "aguardando", pecas: 11, _itens: balls }),
  ];
}

const pad2 = (n: unknown) => { const s = String(Number(n) || 0); return s.length < 2 ? "0" + s : s; };
const parseDt = (s?: string | null) => { if (!s) return null; const d = new Date(s.replace(" ", "T") + (s.includes("Z") ? "" : "Z")); return isNaN(+d) ? null : d; };
const hhmm = (ms: number) => { const m = Math.max(0, Math.floor(ms / 60000)); return pad2(Math.floor(m / 60)) + ":" + pad2(m % 60); };
// Tempo EFETIVO de passadoria (ms), descontando as pausas. Conta até agora (ou até o
// carimbo da pausa, se pausado; ou até finalizar, se já enviado).
const efetivoMs = (c: CardProducao) => {
  const ini = parseDt(c.iniciado_em); if (!ini) return 0;
  const fim = parseDt(c.finalizado_em);
  const pau = parseDt(c.pausado_em);
  const end = fim ? fim.getTime() : pau ? pau.getTime() : Date.now();
  return Math.max(0, end - ini.getTime() - (Number(c.pausa_seg) || 0) * 1000);
};
const prazoDe = (c: CardProducao) => c.data_entrega || c.data_tecelagem || null;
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

/* ── colunas da tabela única (visual aprovado; sem Finura — isso é da Tecelagem) ─ */
type ColKey = "_exp" | "numero" | "cliente" | "parteLabel" | "pecas" | "entrega" | "dias" | "prioridade" | "tempo" | "situacao" | "acoes";
type GKey = "prod" | "pronto" | "lib";
const COLS: { key: ColKey; label: string; w: number; align: "" | "r" | "c"; sort?: boolean }[] = [
  { key: "_exp", label: "", w: 44, align: "" },
  { key: "numero", label: "Nº / Explosão", w: 100, align: "", sort: true },
  { key: "cliente", label: "Cliente / Reposição", w: 170, align: "", sort: true },
  { key: "parteLabel", label: "Parte", w: 128, align: "", sort: true },
  { key: "pecas", label: "Peças", w: 74, align: "r", sort: true },
  { key: "entrega", label: "Entrega", w: 110, align: "", sort: true },
  { key: "dias", label: "Dias", w: 62, align: "r", sort: true },
  { key: "prioridade", label: "Prior.", w: 56, align: "c", sort: true },
  { key: "tempo", label: "Tempo", w: 140, align: "" },
  { key: "situacao", label: "Situação / Motivo", w: 170, align: "", sort: true },
  { key: "acoes", label: "Ações", w: 300, align: "r" },
];
// Sobra de largura (telas largas) distribuída entre colunas de texto; Ações e numéricas fixas.
const PESOS: Partial<Record<ColKey, number>> = { cliente: 2.6, situacao: 2, tempo: 1.3, entrega: 1, numero: 0.6 };
const diasN = (d: string | null): number => { if (!d) return 9999; const h = new Date(); h.setHours(0, 0, 0, 0); const e = new Date(d.slice(0, 10) + "T00:00:00"); const n = Math.round((e.getTime() - h.getTime()) / 86400000); return isNaN(n) ? 9999 : n; };

/* ========================================================================== */
export function PainelCorteNova({ cards: propCards, onAcao, onRomaneio, onPrioridade, onLiberar, onVoltar, onRecarregar }: {
  cfg: QuadroCfg;
  cards: CardProducao[];
  onAbrir?: (c: CardProducao) => void;
  onAcao: (cards: CardProducao[], acao: Acao) => void;
  onRomaneio: (c: CardProducao, parcial?: boolean) => void; // Corte: envia p/ a costureira (romaneio + movimentação numa operação)
  onPrioridade: (c: CardProducao) => void;
  onLiberar?: (c: CardProducao) => void;
  onVoltar?: () => void;
  onRecarregar?: () => void;
}) {
  const demo = isDemo();
  const cards = juntarPartes(demo ? (demoCards() as CardProducao[]) : propCards) as CardProducao[]; // Parte 1 + Parte 2 do mesmo pedido = UMA linha
  const [busca, setBusca] = useState("");
  const [tab, setTab] = useState<"todas" | "p1" | "p2" | "kit">("todas");
  const [filtro, setFiltro] = useState<null | "lib" | "prod" | "pronto" | "urg">(null);
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const [janela, setJanela] = useState<CardProducao | null>(null);
  // Pedido no livro de saldos: o romaneio nasce do envio por costureira (aba na janela); os demais seguem como sempre.
  const abrirRomaneio = (card: CardProducao, parcial?: boolean) => {
    api.costuraDoPedido(card.pedido_id, card.parte)
      .then((d) => { if (d.no_livro) setJanela({ ...card, _abaCost: true } as CardProducao); else onRomaneio?.(card, parcial); })
      .catch(() => onRomaneio?.(card, parcial));
  };
  const [consulta, setConsulta] = useState(false);
  const [maisFiltros, setMaisFiltros] = useState(false);
  const [extra, setExtra] = useState({ atrasados: false, urgentes: false });
  const [sort, setSort] = useState<{ col: ColKey; dir: 1 | -1 }>({ col: "entrega", dir: 1 });
  const [maxi, setMaxi] = useState(false);
  const [colW, setColW] = useState<Partial<Record<ColKey, number>>>({});
  const [avail, setAvail] = useState(0);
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
  const ehUnica = (c: CardProducao) => basePart(c.parte) === "parte-unica";
  // Divisão do Corte: Parte 1 / Parte 2 / Kits (pronta entrega). Única cai na galga.
  const colDe = (c: CardProducao): "p1" | "p2" | "kit" =>
    basePart(c.parte) === "pronta-entrega" ? "kit"
      : basePart(c.parte) === "parte-2" ? "p2"
      : basePart(c.parte) === "parte-1" ? "p1"
      : galgaDe(c) === 7 ? "p2" : "p1";
  // Fluxo real do CORTE: aguardando (A cortar) → fazendo (Cortando) → pronto (Cortado → gera romaneio p/ costura).
  // LINHA ÚNICA: se já há peças cortadas (linha "pronto") e chegou mais peça (espera_*), a linha continua UMA só.
  // Quem manda na situação/ação é o lote que falta cortar; o romaneio das já cortadas fica como ação secundária.
  const ef = (c: CardProducao): CardProducao => efetivoJunto(c as CardJunto)?.card ?? ef1(c);
  const ef1 = (c: CardProducao): CardProducao => c.espera_pecas && c.status === "pronto"
    ? ({ ...c, parte: String(c.parte).split("@")[0] + "@corte~e", fatia: "corte~e", status: c.espera_status || "aguardando", pecas: c.espera_pecas, iniciado_em: c.espera_iniciado_em ?? null, operador: c.espera_operador ?? null } as unknown as CardProducao)
    : c;
  const estado = (c: CardProducao): GKey => { const s = ef(c).status; return s === "pronto" ? "pronto" : s === "fazendo" ? "prod" : "lib"; };
  const ehAtrasado = (c: CardProducao) => ef(c).status === "aguardando" && !!prazoDe(c) && (prazoDe(c) as string) < hoje;
  const ehUrgente = (c: CardProducao) => ef(c).status === "aguardando" && (!!c.prioridade || ehAtrasado(c));
  // PCP: retido + ainda NÃO iniciado → some da lista (e dos contadores). Já iniciado → fica, com sinal.
  const iniciado = (c: CardProducao) => c.status !== "aguardando";
  const retidoOculto = (c: CardProducao) => !!c.bloqueado && !iniciado(c);

  // Corte MOSTRA os "pronto" (Cortados) — é deles que se gera o romaneio de costura.
  const naTela = cards.filter((c) => c.status !== "defeito" && !retidoOculto(c));
  const ocultosPcp = cards.filter(retidoOculto);
  const daDiv = (c: CardProducao) => tab === "todas" || colDe(c) === tab;
  const daTab = naTela.filter(daDiv);
  const ocultosPcpTab = ocultosPcp.filter(daDiv);

  const kpi = {
    todos: daTab.length,
    lib: daTab.filter((c) => estado(c) === "lib").length,
    prod: daTab.filter((c) => estado(c) === "prod").length,
    pronto: daTab.filter((c) => estado(c) === "pronto").length,
    urg: daTab.filter(ehUrgente).length,
  };
  const divCount = (k: "todas" | "p1" | "p2" | "kit") => naTela.filter((c) => k === "todas" || colDe(c) === k).length;

  const q = busca.trim().toLowerCase();
  const matchBusca = (c: CardProducao) => !q || (c.numero_erp || "").toLowerCase().includes(q) || (c.codigo_pai || "").toLowerCase().includes(q) || (c.cliente_nome || "").toLowerCase().includes(q);
  let linhas = daTab.filter(matchBusca);
  if (filtro === "prod" || filtro === "pronto" || filtro === "lib") linhas = linhas.filter((c) => estado(c) === filtro);
  else if (filtro === "urg") linhas = linhas.filter(ehUrgente);
  if (extra.atrasados) linhas = linhas.filter(ehAtrasado);
  if (extra.urgentes) linhas = linhas.filter(ehUrgente);
  const sortVal = (c: CardProducao): string | number => {
    switch (sort.col) {
      case "pecas": return Number(c.pecas) || 0;
      case "dias": return diasN(prazoDe(c));
      case "entrega": return prazoDe(c) || "";
      case "prioridade": return c.prioridade ? 1 : 0;
      case "situacao": return { prod: 0, pronto: 1, lib: 2 }[estado(c)];
      case "numero": return (c.codigo_pai || c.numero_erp || "");
      case "cliente": return (c.cliente_nome || "");
      case "parteLabel": return colDe(c);
      default: return "";
    }
  };
  linhas = linhas.slice().sort((a, b) => { const x = sortVal(a), y = sortVal(b); return x < y ? -sort.dir : x > y ? sort.dir : 0; });

  const totalPecas = linhas.reduce((s, c) => s + (Number(c.pecas) || 0), 0);

  // colunas visíveis (fora de "Todas" oculta Parte) + larguras distribuídas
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
  function trocarTab(t: "todas" | "p1" | "p2" | "kit") { setTab(t); setFiltro(null); }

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
    Promise.all(((c as CardJunto).juntas || [c]).map((x) => api.detalheProducao(x.pedido_id, x.parte))).then((ds) => {
      const flat: ItemDemo[] = ds.flatMap((d) => d.blocos || []).flatMap((b) => (b.sizes || []).map((s) => ({ ref: b.ref || "—", desc: b.modelo || b.comp || "—", cor: b.cor || "—", hex: "", tam: s.tamanho || "—", qtd: s.qtd })));
      setProdCache((p) => ({ ...p, [k]: flat }));
    }).catch(() => setProdCache((p) => ({ ...p, [k]: [] })));
  }

  function tempoCel(c: CardProducao) {
    const st = estado(c);
    if (st === "prod") return <span className="tnv-tempo run"><Icon i={I.play} s={13} /><span className="tnv-num">{ef(c).iniciado_em ? hhmm(efetivoMs(ef(c))) : "—"}</span></span>;
    if (st === "pronto") return <span className="tnv-tempo off"><span className="tnv-num">{ef(c).iniciado_em ? hhmm(efetivoMs(ef(c))) : "—"}</span></span>;
    return <span className="tnv-tempo off">—</span>;
  }
  function situBase(c: CardProducao) {
    const st = estado(c);
    if (st === "pronto") return <span className="tnv-sit tec"><Icon i={I.check} s={12} />Cortado</span>;
    if (st === "prod") return <span className="tnv-sit prod"><Icon i={I.scissors} s={12} />Cortando</span>;
    return <span className="tnv-sit lib"><span className="tnv-dotc" />Aguardando corte</span>;
  }
  function situCel(c: CardProducao) {
    if (c.bloqueado) return <span className="tnv-situ-wrap">{situBase(c)}<span className="tnv-ret"><Icon i={I.lock} s={11} />Retido no PCP</span></span>;
    return situBase(c);
  }
  function acoesCel(c: CardProducao) {
    const st = estado(c); let right: ReactNode = null;
    const a = ef(c); // linha única: a ação principal vale para o lote que falta cortar
    const jj = efetivoJunto(c as CardJunto); // Parte 1 + Parte 2: age só nas partes que estão naquela situação
    if (st === "lib" && podeAcao("fazer")) right = <button className="tnv-ab pri" onClick={() => onAcao(jj ? jj.ativas.filter((x) => x.status === "aguardando") : [a], "fazer")}><Icon i={I.play} s={13} />Cortar</button>;
    else if (st === "prod" && podeAcao("finalizar")) right = <button className="tnv-ab pri" title="Marcar esta parte como cortada" onClick={() => onAcao(jj ? jj.ativas.filter((x) => x.status === "fazendo") : [a], "finalizar")}><Icon i={I.check} s={13} />Finalizar</button>;
    // Enviar / Enviar parcial: sempre que há peça cortada no Corte (de qualquer parte), mesmo com outra ainda por cortar.
    const cortadas = jj ? jj.prontas.reduce((t, x) => t + (Number(x.pecas) || 0), 0) : st === "pronto" || a !== c ? Number(c.pecas) || 0 : 0;
    const base = jj ? jj.prontas[0] : c;
    const envio = cortadas > 0 && podeAcao("enviar") ? (<>
      <button className="tnv-ab" title="Escolher produtos e quantidades para enviar" onClick={() => abrirRomaneio(base, true)}>Enviar parcial</button>
      <button className={"tnv-ab" + (right ? "" : " pri")} title="Gerar o romaneio e enviar tudo o que está cortado" onClick={() => abrirRomaneio(base)}>Enviar ({cortadas})</button>
    </>) : <span className="tnv-slot" />;
    return <div className="tnv-acts">{envio}{right}</div>;
  }

  function linhaCells(c: CardProducao) {
    const dd = diasRest(prazoDe(c));
    const expl = ehConsolidada(c) || !!c.codigo_pai;
    const parteLabel = temDuasPartes((c as CardJunto).juntas) ? "Parte 1 + Parte 2" : ehRep(c) ? "Reposição" : basePart(c.parte) === "pronta-entrega" ? "Kit · Pronta entrega" : basePart(c.parte) === "parte-2" ? "Parte 2" : basePart(c.parte) === "parte-unica" ? "Única · Galga " + galgaDe(c) : "Parte 1";
    const cell: Record<ColKey, ReactNode> = {
      _exp: <td className="tnv-ce"><span className="tnv-xp" onClick={(e) => { e.stopPropagation(); abrirDetalhe(c); }} title="ver produtos"><Icon i={I.chevR} s={14} /></span></td>,
      numero: <td><span className="tnv-cnum tnv-num">{expl ? <span className="tnv-expl"><Icon i={I.split} s={11} />{("Explosão " + (c.codigo_pai || "")).trim()}</span> : numCompacto(c)}<SeloNumero card={c} /></span></td>,
      cliente: <td><span className="tnv-cli-row"><span className="tnv-cli" title={c.cliente_nome || ""}>{c.cliente_nome || "—"}{ehUnica(c) && !ehRep(c) && <span className="tnv-uni">ÚNICA</span>}</span></span></td>,
      parteLabel: <td><span className="tnv-parte">{parteLabel}</span></td>,
      pecas: <td><CelulaPecas card={c} /></td>,
      entrega: <td><span className="tnv-dt tnv-num">{brLong(prazoDe(c))}</span></td>,
      dias: <td><span className={"tnv-dias " + dd.cls}>{dd.txt}</span></td>,
      prioridade: <td><div className="tnv-cpri"><button className={"tnv-star" + (c.prioridade ? " on" : "")} title="prioridade" onClick={(e) => { e.stopPropagation(); onPrioridade(c); }}><Icon i={c.prioridade ? I.starF : I.starO} s={16} /></button></div></td>,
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
        <span className="tnv-fic"><Icon i={I.scissors} s={20} /></span>
        <h1>Corte</h1>
        {demo && <span className="tnv-exp-badge"><span className="dot" />AMBIENTE EXPERIMENTAL · dados fictícios</span>}
        <span className="tnv-fsp" />
      </div>

      {/* barra de ferramentas */}
      <div className="tnv-tools">
        <label className="tnv-search"><Icon i={I.search} s={16} /><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar pedido, cliente, OP ou explosão…" /></label>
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
        <BotaoRetrabalho setor="corte" onMudou={onRecarregar} />
        <BotaoVoltar setor="corte" onMudou={onRecarregar} />
        <BotaoExplosao setor="corte" onMudou={() => onRecarregar?.()} />
        <button className={"tnv-tbtn ic" + (maxi ? " on" : "")} onClick={() => setMaxi((v) => !v)} title="Maximizar área de trabalho"><Icon i={I.maxic} s={15} />Maximizar</button>
        {demo && <span className="tnv-demo">● demonstração</span>}
      </div>

      {/* divisões (botões) */}
      <div className="tnv-dtabs-wrap">
        <div className="tnv-dtabs">
          {([["todas", "Todas"], ["p1", "Parte 1"], ["p2", "Parte 2"], ["kit", "Kits"]] as const).map(([k, nm]) => (
            <button key={k} className={"tnv-dtab" + (tab === k ? " on" : "")} onClick={() => trocarTab(k)}>
              <span className="main"><span className="nm">{nm}</span></span>
              <span className="ct">{divCount(k)}</span>
            </button>
          ))}
        </div>
      </div>

      {/* indicadores (filtros) */}
      <div className="tnv-kstrip">
        {([["todos", "Todos", kpi.todos, ""], ["lib", "A cortar", kpi.lib, "blue"], ["prod", "Cortando", kpi.prod, "green"], ["pronto", "Cortados", kpi.pronto, "teal"], ["urg", "Urgentes", kpi.urg, "red"]] as const).map(([k, nm, val, cor]) => {
          const on = (k === "todos" && !filtro) || filtro === k;
          return <button key={k} className={"tnv-ki" + (on ? " on" : "")} onClick={() => setFiltro(k === "todos" ? null : (filtro === k ? null : (k as "lib" | "prod" | "pronto" | "urg")))}><span className={"kn " + cor}>{val}</span><span className="kl">{nm}</span></button>;
        })}
      </div>

      {/* tabela única */}
      <div className="tnv-tblbox">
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
                const side = c.bloqueado ? " s-ret" : ehAtrasado(c) ? " s-late" : ehUrgente(c) ? " s-urg" : estado(c) === "prod" ? " s-run" : "";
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
                            {(prods as ItemDemo[]).map((it, j) => <div key={j} className={"pr" + (j % 2 ? " alt" : "")}><span className="ref tnv-num">{it.ref}</span><span>{it.desc}</span><span><span className="tnv-sw" style={{ background: it.hex || "#cbd2dc" }} />{it.cor}</span><span className="tnv-num">{it.tam}</span><span className="r tnv-num">{it.qtd}</span></div>)}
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
      </div>

      {/* rodapé */}
      <div className="tnv-foot">
        <span>Ordens exibidas: <b>{linhas.length}</b></span>
        <span>Peças exibidas: <b className="tnv-num">{totalPecas}</b></span>
        <span className="sp" />
        {demo ? <span className="env">demonstração — nada é salvo</span> : null}
      </div>

      {janela && <JanelaPedido key={janela.pedido_id + janela.parte + ((janela as { _abaCost?: boolean })._abaCost ? "c" : "")} card={janela as DemoCard} onAcao={onAcao} onRomaneio={onRomaneio} onClose={() => setJanela(null)} onRecarregar={onRecarregar} />}
    </div>
  );
}

const COLS_TODO = "minmax(0,1.6fr) minmax(0,1fr) 90px 56px 90px 110px";

/* ── JANELA INTERNA (MDI): arrastável, redimensionável, não escurece o fundo ─ */
function JanelaPedido({ card, onAcao, onRomaneio, onClose, onRecarregar }: { card: DemoCard; onAcao?: (cards: CardProducao[], acao: Acao) => void; onRomaneio?: (c: CardProducao, parcial?: boolean) => void; onClose: () => void; onRecarregar?: () => void }) {
  const expl = ehConsolidada(card) || !!card.codigo_pai;
  // Parte 1 + Parte 2 do mesmo pedido: a janela mostra as duas juntas e as ações valem só para as partes naquela situação.
  const juntas = (card as CardJunto).juntas;
  const jj = efetivoJunto(card as CardJunto);
  const stJ = jj ? jj.card.status : card.status;
  function cortar() {
    if (!onAcao) return;
    onAcao(jj ? jj.ativas.filter((x) => x.status === "aguardando") : [card], "fazer");
    onClose();
  }
  function finalizar() {
    if (!onAcao) return;
    onAcao(jj ? jj.ativas.filter((x) => x.status === "fazendo") : [card], "finalizar");
    onClose();
  }
  function enviar(parcial: boolean) {
    if (!onRomaneio) return;
    onRomaneio(jj ? jj.prontas[0] : card, parcial);
    onClose();
  }
  // Pedido no livro de saldos (produção parcial): ganha a aba "Costureiras" e o envio sai por ela (um romaneio por envio).
  const partesCost = juntas && juntas.length > 1 ? juntas : [card as CardProducao];
  const [noLivro, setNoLivro] = useState<string[]>([]);
  useEffect(() => {
    if (card._itens) return;
    let vivo = true;
    Promise.all(partesCost.map((x) => api.costuraDoPedido(x.pedido_id, x.parte).then((d) => (d.no_livro ? x.parte : "")).catch(() => "")))
      .then((ps) => { if (vivo) setNoLivro(ps.filter(Boolean)); });
    return () => { vivo = false; };
  }, [card.pedido_id, card.parte, card._itens, juntas]);
  // Pedido inteiro (todas as partes): onde está cada produto, mesmo o que não está no Corte.
  const [pedidoTodo, setPedidoTodo] = useState<LinhaCorte[]>([]);
  useEffect(() => {
    if (card._itens || !/^parte-[12]/.test(card.parte)) return;
    let vivo = true;
    api.obterRomaneio(card.pedido_id).then((r) => { if (vivo) setPedidoTodo(r.corte?.linhas || []); }).catch(() => {});
    return () => { vivo = false; };
  }, [card.pedido_id, card.parte, card._itens]);
  const abasBase = expl ? ["Dados Gerais", "Pedidos Reunidos", "Produtos / Itens", "Movimentações", "Cronograma"] : ["Dados Gerais", "Produtos / Itens", "Movimentações", "Cronograma"];
  const abas = noLivro.length ? [...abasBase, "Costureiras"] : abasBase;
  const [aba, setAba] = useState(0);
  const abrirCost = useRef(!!(card as { _abaCost?: boolean })._abaCost); // aberta pelo botão Romaneio de pedido no livro
  useEffect(() => { if (abrirCost.current && noLivro.length) { abrirCost.current = false; setAba(abas.indexOf("Costureiras")); } }, [noLivro]);
  const [sel, setSel] = useState<Set<string>>(new Set()); // linhas marcadas para "Cortar selecionadas"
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
  const [itensReais, setItensReais] = useState<ItemDemo[] | null>(null);
  const [carregandoItens, setCarregandoItens] = useState(false);
  const [locData, setLocData] = useState<{ aqui: string; localizacoes: Loc[]; total: number } | null>(null);
  useEffect(() => {
    if (card._itens) {
      setItensReais(null);
      setLocData((card.parcial && card.pecas_total)
        ? { aqui: String(card.setor || "corte"), localizacoes: [{ setor: String(card.setor || "corte"), pecas: Number(card.pecas) || 0 }, ...((card.parcial_setores as Loc[]) || [])], total: Number(card.pecas_total) }
        : null);
      return;
    }
    let vivo = true; setCarregandoItens(true);
    const partes = juntas && juntas.length > 1 ? juntas : [card as CardProducao];
    const mista = partes.length > 1 && partes.some((x) => x.status === "pronto") && partes.some((x) => x.status !== "pronto");
    Promise.all(partes.map((x) => api.detalheProducao(x.pedido_id, x.parte)))
      .then((ds) => {
        if (!vivo) return;
        const flat: ItemDemo[] = ds.flatMap((d, i) => (d.blocos || []).flatMap((b) =>
          (b.sizes || []).map((s) => ({ ref: b.ref || "—", desc: b.modelo || b.comp || "—", cor: b.cor || "—", hex: "", tam: s.tamanho || "—", qtd: s.qtd, loc: s.localizacao || b.localizacao, espera: !!s.em_espera || (mista && partes[i].status !== "pronto"), chave: s.chave }))));
        const d = ds[0];
        setItensReais(flat);
        setLocData(ds.length === 1 && (d.localizacoes && d.localizacoes.length)
          ? { aqui: String(d.aqui || card.setor || "corte"), localizacoes: d.localizacoes as Loc[], total: Number(d.pecas_total) || flat.reduce((s, x) => s + x.qtd, 0) }
          : null);
      })
      .catch(() => { if (vivo) { setItensReais([]); setLocData(null); } })
      .finally(() => { if (vivo) setCarregandoItens(false); });
    return () => { vivo = false; };
  }, [card.pedido_id, card.parte, card._itens, juntas]);

  const n = expl ? "Explosão " + (card.codigo_pai || "") : numCompacto(card);
  const situ = stJ === "pronto" ? { t: "Cortado", c: "tec" } : stJ === "fazendo" ? { t: "Cortando", c: "prod" } : card.bloqueado ? { t: "Retido (PCP)", c: "lock" } : { t: "Aguardando corte", c: "lib" };
  const itens: ItemDemo[] = card._itens || itensReais || [];
  const parteLabel = temDuasPartes(juntas) ? "Parte 1 + Parte 2" : ehRep(card) ? "Reposição" : basePart(card.parte) === "pronta-entrega" ? "Kit · Pronta entrega" : basePart(card.parte) === "parte-2" ? "Parte 2" : basePart(card.parte) === "parte-unica" ? "Única · Galga " + galgaDe(card) : "Parte 1";
  const aqui = locData?.aqui || String(card.setor || "corte");
  const showLoc = temLocalizacoes(locData?.localizacoes);
  // Pedido com parte já cortada e parte ainda por cortar (lote em espera): a coluna "Situação" mostra qual é qual.
  const showSit = !showLoc && itens.some((x) => x.espera);
  // Escolher o que cortar: só quando o Corte ainda tem peças aguardando (pedido inteiro aguardando, ou lote que chegou depois).
  const podeEscolher = !juntas && !card.fatia && !expl && !card.bloqueado && !!onAcao && podeAcao("fazer");
  const selecionavel = (it: ItemDemo) => podeEscolher && !!it.chave && (showSit ? !!it.espera : stJ === "aguardando");
  const nSel = itens.filter((it) => selecionavel(it) && sel.has(it.chave as string)).length;
  const comSel = podeEscolher && itens.some(selecionavel);
  function alternarLinha(k: string) { setSel((p) => { const n = new Set(p); n.has(k) ? n.delete(k) : n.add(k); return n; }); }
  function alternarTodas() { const ks = itens.filter(selecionavel).map((it) => it.chave as string); setSel((p) => (ks.every((k) => p.has(k)) ? new Set() : new Set(ks))); }
  function cortarSelecionadas() {
    if (!onAcao || !nSel) return;
    onAcao([{ ...card, _linhas: [...sel].filter((k) => itens.some((it) => it.chave === k && selecionavel(it))) } as unknown as CardProducao], "fazer");
    onClose();
  }
  const tabelaProdutos = (
    <div className={"tnv-ptbl" + (showLoc ? " loc" : showSit ? " sit" : "") + (comSel ? " sel" : "")}>
      <div className="ph">{comSel && <span><input type="checkbox" title="Marcar todas" checked={nSel > 0 && nSel === itens.filter(selecionavel).length} onChange={alternarTodas} /></span>}<span>Ref.</span><span>Produto</span><span>Cor</span><span>Tamanho</span><span className="r">Qtde</span>{showLoc && <span>Localização</span>}{showSit && <span>Situação</span>}</div>
      {itens.map((it, i) => <div key={i} className={"pr" + (i % 2 ? " alt" : "")}>{comSel && <span>{selecionavel(it) ? <input type="checkbox" checked={sel.has(it.chave as string)} onChange={() => alternarLinha(it.chave as string)} /> : null}</span>}<span className="pref tnv-num"><Icon i={I.yarn} s={13} />{it.ref}</span><span>{it.desc}</span><span><span className="tnv-sw" style={{ background: it.hex || "#cbd2dc" }} />{it.cor}</span><span className="tnv-num">{it.tam}</span><span className="r tnv-num">{it.qtd}</span>{showLoc && <span><LocBadge setor={it.loc} aqui={aqui} /></span>}{showSit && <span><span className={"tnv-loc " + (it.espera ? "atras" : "aqui")}>{it.espera ? "Aguardando corte" : "Cortada"}</span></span>}</div>)}
    </div>
  );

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
            <ResumoLoc total={locData?.total || 0} localizacoes={locData?.localizacoes} aqui={aqui} />
            <div className="tnv-ptbl-h" style={{ marginTop: 16 }}><Icon i={I.grid} s={14} />{expl ? "Produtos da Explosão" : "Produtos do Pedido"}</div>
            {tabelaProdutos}
          </>)}
          {(abas[aba] === "Dados Gerais" || abas[aba] === "Produtos / Itens") && !noLivro.length && pedidoTodo.length > 0 && (<>
            <div className="tnv-ptbl-h" style={{ marginTop: 16 }}><Icon i={I.grid} s={14} />Pedido inteiro — onde está cada produto</div>
            <div className="tnv-ptbl">
              <div className="ph" style={{ gridTemplateColumns: COLS_TODO }}><span>Produto</span><span>Cor</span><span>Tamanho</span><span className="r">Qtde</span><span className="r">Dá p/ enviar</span><span>Onde está</span></div>
              {pedidoTodo.map((l, i) => (
                <div key={l.parte + l.chave} className={"pr" + (i % 2 ? " alt" : "")} style={{ gridTemplateColumns: COLS_TODO }}>
                  <span>{l.tipo} {l.modelo}</span><span>{l.cor}</span><span className="tnv-num">{l.tamanho}</span><span className="r tnv-num">{l.qtd}</span><span className="r tnv-num">{l.disponivel}</span><span><LocBadge setor={l.onde} aqui="corte" /></span>
                </div>
              ))}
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
              <><ResumoLoc total={locData?.total || 0} localizacoes={locData?.localizacoes} aqui={aqui} />
              <div className="tnv-ptbl-h"><Icon i={I.grid} s={14} />{expl ? "Produtos da Explosão" : "Produtos do Pedido"}</div>
              {tabelaProdutos}</>
            ) : <div className="tnv-win-vaz">{carregandoItens ? "Carregando itens…" : "Sem itens cadastrados para esta parte."}</div>
          )}
          {abas[aba] === "Movimentações" && <div className="tnv-win-vaz">O histórico de movimentações (quem, quando, de/para) aparece aqui — vem do registro real de produção do pedido.</div>}
          {abas[aba] === "Costureiras" && noLivro.map((p) => (
            <CostureirasAba key={p} pedidoId={card.pedido_id} parte={p} titulo={noLivro.length > 1 ? (basePart(p) === "parte-2" ? "Parte 2" : "Parte 1") : undefined} podeEnviar={podeAcao("enviar")} onEnviado={onRecarregar} />
          ))}
          {abas[aba] === "Cronograma" && (
            <div className="tnv-crono">
              <div className="cr"><span className="d tnv-num">{brLong(card.data_pedido) !== "—" ? brLong(card.data_pedido) : "—"}</span><span className="t">Pedido</span></div>
              <div className="cr"><span className="d tnv-num">{card.iniciado_em ? brLong(card.iniciado_em.slice(0, 10)) : "—"}</span><span className="t">Início do corte</span></div>
              <div className="cr"><span className="d tnv-num">{card.finalizado_em ? brLong(card.finalizado_em.slice(0, 10)) : "—"}</span><span className="t">Cortado (enviado à costura)</span></div>
              <div className="cr"><span className="d tnv-num">{brLong(prazoDe(card))}</span><span className="t">Entrega prevista</span></div>
            </div>
          )}
        </div>
        <div className="tnv-win-f">
          <BotaoExcluirPedido card={card} onFeito={() => { onClose(); onRecarregar?.(); }} />
          <span className="sp" />
          {nSel > 0 ? (<>
            <button className="tnv-b sec" onClick={onClose}><Icon i={I.x} s={13} />Fechar</button>
            <button className="tnv-b pri" title="Corta só as peças marcadas; o resto continua aguardando." onClick={cortarSelecionadas}><Icon i={I.play} s={13} />Cortar selecionadas ({nSel})</button>
          </>) : stJ === "aguardando" && onAcao && podeAcao("fazer") && !card.bloqueado ? (<>
            <button className="tnv-b sec" onClick={onClose}><Icon i={I.x} s={13} />Fechar</button>
            <button className="tnv-b pri" title="Começa a cortar esta parte." onClick={cortar}><Icon i={I.play} s={13} />Cortar</button>
          </>) : stJ === "fazendo" && onAcao && podeAcao("finalizar") ? (<>
            <button className="tnv-b sec" onClick={onClose}><Icon i={I.x} s={13} />Cancelar</button>
            <button className="tnv-b pri" title="Marca esta parte como cortada." onClick={finalizar}><Icon i={I.check} s={14} />Finalizar</button>
          </>) : stJ === "pronto" && noLivro.length && podeAcao("enviar") ? (<>
            <button className="tnv-b sec" onClick={onClose}><Icon i={I.x} s={13} />Fechar</button>
            {abas[aba] !== "Costureiras" && <button className="tnv-b pri" title="Escolher a costureira e as peças; o romaneio é criado no envio." onClick={() => setAba(abas.indexOf("Costureiras"))}>Enviar à costureira</button>}
          </>) : stJ === "pronto" && onRomaneio && podeAcao("enviar") ? (<>
            <button className="tnv-b sec" onClick={onClose}><Icon i={I.x} s={13} />Fechar</button>
            <button className="tnv-b sec" title="Escolher produtos e quantidades para enviar." onClick={() => enviar(true)}>Enviar parcial</button>
            <button className="tnv-b pri" title="Gera o romaneio e envia tudo o que está cortado." onClick={() => enviar(false)}>Enviar</button>
          </>) : (
            <button className="tnv-b sec" onClick={onClose}><Icon i={I.x} s={13} />Fechar</button>
          )}
        </div>
        <span className="tnv-win-rez" onMouseDown={(e) => { e.preventDefault(); rez.current = { x: e.clientX, y: e.clientY, w: size.w, h: size.h }; }} />
      </>)}
    </div>
  );
}
