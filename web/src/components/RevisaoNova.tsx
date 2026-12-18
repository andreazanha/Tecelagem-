// ============================================================================
// Revisão — VISUAL OFICIAL (mesmo padrão da Tecelagem, Passadoria, Corte e Costura).
// Tabela única, abas (Todos / Produção / Pronta Entrega / Aguardando Produção / Reposição),
// filtro das revisoras em UMA linha (só as ATIVAS do cadastro), indicadores que filtram
// (Todos, A revisar, Revisando, Aguardando, Urgentes) e janela interna com a localização
// das peças nos demais setores (inclusive nos envios parciais).
//
// SÓ APARÊNCIA: reaproveita os dados e as AÇÕES reais do Quadro (Revisar, Enviar, Defeito) —
// o desmembramento de consolidados e a união pronta entrega × produção continuam nas regras
// existentes. A lista de revisoras vem do cadastro (cfg.pessoas); nenhum nome fixo no código.
// Cards de revisoras antigas continuam visíveis (histórico preservado), só não viram filtro.
// ============================================================================
import { escrita } from "../../../src/escrita";
import { dialog } from "../ds/dialog";
import { useEffect, useRef, useState, Fragment, type ReactNode, type CSSProperties } from "react";
import { api, type CardProducao } from "../api";
import {
  type Acao, type QuadroCfg, podeAcao,
  basePart, galgaDe, ehRep, ehConsolidada, numCompacto,
} from "./Quadro";
import { CelulaPecas, SeloNumero, ResumoLoc, LocBadge, temLocalizacoes, type Loc } from "./parcial-visao";
import { BotaoExcluirPedido } from "./BotaoExcluirPedido";
import "../tecelagem-nova.css";
import ClienteNome, { casaCliente, textoCliente } from "./ClienteNome";
import HistoricoPedido from "./HistoricoPedido";

/* ── ícones (estilo Lucide; stroke 2, 24×24) ─────────────────────────────── */
const svg = (d: string, o: { fill?: boolean } = {}) => (s: number) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill={o.fill ? "currentColor" : "none"} stroke={o.fill ? "none" : "currentColor"} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    {d.split("|").map((p, i) => <path key={i} d={p} />)}
  </svg>
);
const I = {
  file: svg("M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z|M14 2v6h6|M9 13h6|M9 17h4"),
  play: svg("M7 4.5v15l12-7.5z", { fill: true }),
  search: svg("M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z|M20 20l-3.2-3.2"),
  chevR: svg("M9 6l6 6-6 6"),
  starO: svg("M12 3.3l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8L4.4 9.4l5.8-.8z"),
  starF: svg("M12 3.3l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8L4.4 9.4l5.8-.8z", { fill: true }),
  check: svg("M4 12l5 5L20 6"),
  x: svg("M18 6 6 18|M6 6l12 12"),
  min: svg("M5 12h14"),
  sq: svg("M5 5h14v14H5z"),
  rest: svg("M8 8V5h11v11h-3|M5 8h11v11H5z"),
  split: svg("M16 3h5v5|M21 3l-7 7|M8 21H3v-5|M3 21l7-7|M3 8V3h5"),
  grid: svg("M4 6h16M4 12h16M4 18h16"),
  yarn: svg("M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z|M8 5c3 3 3 11 0 14|M16 5c-3 3-3 11 0 14"),
  refresh: svg("M21 12a9 9 0 1 1-2.6-6.4|M21 3v6h-6"),
  maxic: svg("M8 3H5a2 2 0 0 0-2 2v3|M16 3h3a2 2 0 0 1 2 2v3|M8 21H5a2 2 0 0 1-2-2v-3|M16 21h3a2 2 0 0 0 2-2v-3"),
  eye: svg("M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z|M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"),
  alert: svg("M12 9v4|M12 17h.01|M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"),
  clock: svg("M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z|M12 7v5l3 2"),
};
const Icon = ({ i, s = 16 }: { i: (s: number) => ReactNode; s?: number }) => <>{i(s)}</>;

type ItemRow = { ref: string; desc: string; cor: string; tam: string; qtd: number; loc?: string };
const pad2 = (n: unknown) => { const s = String(Number(n) || 0); return s.length < 2 ? "0" + s : s; };
const parseDt = (s?: string | null) => { if (!s) return null; const d = new Date(s.replace(" ", "T") + (s.includes("Z") ? "" : "Z")); return isNaN(+d) ? null : d; };
const hhmm = (ms: number) => { const m = Math.max(0, Math.floor(ms / 60000)); return pad2(Math.floor(m / 60)) + ":" + pad2(m % 60); };
const efetivoMs = (c: CardProducao) => {
  const ini = parseDt(c.iniciado_em); if (!ini) return 0;
  const fim = parseDt(c.finalizado_em);
  return Math.max(0, (fim ? fim.getTime() : Date.now()) - ini.getTime() - (Number(c.pausa_seg) || 0) * 1000);
};
const prazoDe = (c: CardProducao) => c.data_entrega || null;
const ROT_EV: Record<string, string> = { fazendo: "Iniciou", pronto: "Finalizou", defeito: "Defeito" };
const horaLocal = (em: string) => { const d = new Date(/[zZ]|[+-]dd:?dd$/.test(em) ? em : em.replace(" ", "T") + "Z"); return isNaN(d.getTime()) ? em : d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }); };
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
const diasN = (d: string | null): number => { if (!d) return 9999; const h = new Date(); h.setHours(0, 0, 0, 0); const e = new Date(d.slice(0, 10) + "T00:00:00"); const n = Math.round((e.getTime() - h.getTime()) / 86400000); return isNaN(n) ? 9999 : n; };

/* ── classificação (mesmas regras do painel anterior) ────────────────────── */
type Cat = "ped" | "pe" | "agu" | "rep";
const ehPE = (c: CardProducao) => c.pe_tipo === "separado" || basePart(c.parte) === "pronta-entrega";
const catDe = (c: CardProducao): Cat => (c.une_pe && c.status !== "fazendo" ? "agu" : ehPE(c) ? "pe" : ehRep(c) ? "rep" : "ped");
const CAT_NOME: Record<Cat, string> = { ped: "Produção", pe: "Pronta entrega", agu: "Aguardando produção", rep: "Reposição" };
type Sit = "ar" | "rev" | "agu" | "def" | "ok"; // ok = revisada, esperando as outras partes
// Quem JÁ começou a revisar aparece "Revisando" mesmo se o pedido for misto (antes o "Aguardando P1+P2" escondia o início).
const sitDe = (c: CardProducao): Sit => (c.status === "defeito" ? "def" : c.status === "fazendo" ? "rev" : c.status === "pronto" ? "ok" : c.une_pe ? "agu" : "ar");

// UMA LINHA POR PEDIDO (regra do André): Produção (Parte 1 / 2 / Única) e Pronta entrega do mesmo pedido aparecem juntas na
// Revisão. No banco continuam partes separadas: cada ação vai para as partes que estão naquela situação. Reposição fica à parte.
type CardRev = CardProducao & { juntas?: CardProducao[] };
const nomeDaParte = (c: CardProducao) => { const b = basePart(c.parte); return ehPE(c) ? "Pronta entrega" : b === "parte-2" ? "Parte 2" : b === "parte-unica" ? "Única" : "Parte 1"; };
const partesDe = (js: CardProducao[]) => { const n = [...new Set(js.map(nomeDaParte))]; const p12 = n.includes("Parte 1") && n.includes("Parte 2"); return [p12 ? "Parte 1 e 2" : "", ...n.filter((x) => !(p12 && (x === "Parte 1" || x === "Parte 2")))].filter(Boolean).join(" + "); };
function juntarRevisao(cards: CardProducao[]): CardRev[] {
  const por = new Map<string, CardProducao[]>();
  for (const c of cards) if (!ehRep(c)) { const l = por.get(c.pedido_id) || []; l.push(c); por.set(c.pedido_id, l); }
  const feitos = new Set<string>(), out: CardRev[] = [];
  for (const c of cards) {
    const g = ehRep(c) ? undefined : por.get(c.pedido_id);
    if (!g || g.length < 2) { out.push(c); continue; }
    if (feitos.has(c.pedido_id)) continue;
    feitos.add(c.pedido_id);
    // produção primeiro, pronta entrega por último (é também a ordem em que as ações são enviadas)
    const js = [...g].sort((a, b) => Number(ehPE(a)) - Number(ehPE(b)) || String(a.parte).localeCompare(String(b.parte)));
    const status = (js.some((x) => x.status === "defeito") ? "defeito" : js.some((x) => x.status === "fazendo") ? "fazendo" : js.every((x) => x.status === "pronto") ? "pronto" : "aguardando") as CardProducao["status"];
    const ref = js.find((x) => x.status === status) || js[0];
    const total = [...new Map(js.map((x) => [x.parte, Number(x.pecas_total) || Number(x.pecas) || 0])).values()].reduce((s, n) => s + n, 0);
    const pecas = js.reduce((s, x) => s + (Number(x.pecas) || 0), 0);
    out.push({ ...js[0], status, operador: ref.operador, iniciado_em: ref.iniciado_em, une_pe: js.every((x) => x.une_pe) ? js[0].une_pe : undefined, prioridade: (js.find((x) => x.prioridade) || js[0]).prioridade, pecas, pecas_total: total > pecas ? total : pecas, juntas: js });
  }
  return out;
}

/* ── colunas da tabela ───────────────────────────────────────────────────── */
type ColKey = "_exp" | "numero" | "cliente" | "tipo" | "revisora" | "pecas" | "entrega" | "dias" | "prioridade" | "situacao" | "acoes";
const COLS: { key: ColKey; label: string; w: number; align: "" | "r" | "c"; sort?: boolean }[] = [
  { key: "_exp", label: "", w: 44, align: "" },
  { key: "numero", label: "Nº / Explosão", w: 110, align: "", sort: true },
  { key: "cliente", label: "Cliente", w: 190, align: "", sort: true },
  { key: "tipo", label: "Tipo / Parte", w: 150, align: "", sort: true },
  { key: "revisora", label: "Revisora", w: 140, align: "", sort: true },
  { key: "pecas", label: "Peças", w: 84, align: "r", sort: true },
  { key: "entrega", label: "Entrega", w: 108, align: "", sort: true },
  { key: "dias", label: "Dias", w: 62, align: "r", sort: true },
  { key: "prioridade", label: "Prior.", w: 56, align: "c", sort: true },
  { key: "situacao", label: "Situação", w: 190, align: "", sort: true },
  { key: "acoes", label: "Ações", w: 210, align: "r" },
];
const PESOS: Partial<Record<ColKey, number>> = { cliente: 2.6, situacao: 1.6, revisora: 1.2, tipo: 1, entrega: 0.8, numero: 0.6 };

/* ========================================================================== */
export function PainelRevisaoNova({ cfg, cards, onAcao, onPrioridade, onRecarregar }: {
  cfg: QuadroCfg;
  cards: CardProducao[];
  onAbrir?: (c: CardProducao) => void;
  onAcao: (cards: CardProducao[], acao: Acao) => void;
  onPrioridade: (c: CardProducao) => void;
  onRecarregar?: () => void;
}) {
  const [busca, setBusca] = useState("");
  const [tab, setTab] = useState<"todos" | Cat>("todos");
  const [sel, setSel] = useState<string | null>(null); // revisora filtrada
  const [filtro, setFiltro] = useState<null | "ar" | "rev" | "agu" | "urg">(null);
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const [janela, setJanela] = useState<CardProducao | null>(null);
  const [sort, setSort] = useState<{ col: ColKey; dir: 1 | -1 }>({ col: "entrega", dir: 1 });
  const [maxi, setMaxi] = useState(false);
  const [colW, setColW] = useState<Partial<Record<ColKey, number>>>({});
  const [avail, setAvail] = useState(0);
  const [prodCache, setProdCache] = useState<Record<string, ItemRow[] | "loading">>({});
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30000); return () => clearInterval(t); }, []);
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
  const ehUrgente = (c: CardProducao) => c.status === "aguardando" && !c.une_pe && (!!c.prioridade || (!!prazoDe(c) && (prazoDe(c) as string) < hoje));
  const ehAtrasado = (c: CardProducao) => !!prazoDe(c) && (prazoDe(c) as string) < hoje && c.status !== "fazendo";
  const nomeRev = (c: CardProducao) => (c.operador || "").trim();

  // Tudo que está na Revisão: a revisar, revisando, aguardando produção (união) e voltou com defeito.
  const naTela = juntarRevisao(cards.filter((c) => c.status === "aguardando" || c.status === "fazendo" || c.status === "defeito" || c.status === "pronto"));
  const naAba = (c: CardRev, a: Cat) => catDe(c) === a || (a === "pe" && !!c.juntas?.some(ehPE));
  const daTab = naTela.filter((c) => tab === "todos" || naAba(c, tab));

  // Revisoras ATIVAS = cadastro atual (cfg.pessoas). Nada de nomes fixos nem de nomes antigos vindos dos cards.
  const ativas = [...new Set((cfg.pessoas || []).map((p) => p.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const contagem = new Map<string, number>();
  for (const c of daTab) if (c.status === "fazendo" && nomeRev(c)) contagem.set(nomeRev(c), (contagem.get(nomeRev(c)) || 0) + 1);

  const daRev = sel ? daTab.filter((c) => nomeRev(c) === sel) : daTab;
  const kpi = {
    todos: daRev.length,
    ar: daRev.filter((c) => { const s = sitDe(c); return s === "ar" || s === "def"; }).length,
    rev: daRev.filter((c) => sitDe(c) === "rev").length,
    agu: daRev.filter((c) => sitDe(c) === "agu").length,
    urg: daRev.filter(ehUrgente).length,
  };
  const q = busca.trim().toLowerCase();
  const matchBusca = (c: CardProducao) => !q || (c.numero_erp || "").toLowerCase().includes(q) || (c.codigo_pai || "").toLowerCase().includes(q) || casaCliente(c, q);
  let linhas = daRev.filter(matchBusca);
  if (filtro === "ar") linhas = linhas.filter((c) => { const s = sitDe(c); return s === "ar" || s === "def"; });
  else if (filtro === "rev" || filtro === "agu") linhas = linhas.filter((c) => sitDe(c) === filtro);
  else if (filtro === "urg") linhas = linhas.filter(ehUrgente);
  const sortVal = (c: CardProducao): string | number => {
    switch (sort.col) {
      case "numero": return c.codigo_pai || c.numero_erp || "";
      case "cliente": return c.cliente_nome || "";
      case "tipo": return catDe(c);
      case "revisora": return nomeRev(c);
      case "pecas": return Number(c.pecas) || 0;
      case "entrega": return prazoDe(c) || "9999-99-99";
      case "dias": return diasN(prazoDe(c));
      case "prioridade": return c.prioridade ? 1 : 0;
      case "situacao": return { def: 0, rev: 1, ar: 2, agu: 3, ok: 4 }[sitDe(c)];
      default: return "";
    }
  };
  linhas = linhas.slice().sort((a, b) => { const x = sortVal(a), y = sortVal(b); return x < y ? -sort.dir : x > y ? sort.dir : 0; });
  const totalPecas = linhas.reduce((s, c) => s + (Number(c.pecas) || 0), 0);

  const vcols = COLS;
  const w: Record<string, number> = {}; let baseSum = 0;
  vcols.forEach((c) => { w[c.key] = colW[c.key] ?? c.w; baseSum += w[c.key]; });
  if (avail > baseSum + 1) {
    const ex = avail - baseSum; let totP = 0;
    vcols.forEach((c) => { if (PESOS[c.key]) totP += PESOS[c.key] as number; });
    let dado = 0;
    vcols.forEach((c) => { if (PESOS[c.key]) { const add = Math.floor(ex * (PESOS[c.key] as number) / totP); w[c.key] += add; dado += add; } });
    w.cliente += (ex - dado);
  }
  // Tela menor que a soma (ex.: 1366px): aperta as colunas de texto para as Ações não ficarem cortadas.
  let falta = baseSum - avail;
  if (avail > 0 && falta > 0) {
    for (const [k, min] of [["cliente", 140], ["situacao", 150], ["revisora", 110], ["tipo", 130]] as [ColKey, number][]) {
      if (colW[k] != null) continue; // largura escolhida pela pessoa fica como está
      const tira = Math.max(0, Math.min(falta, w[k] - min)); w[k] -= tira; falta -= tira;
    }
  }
  let totalW = 0; vcols.forEach((c) => totalW += w[c.key]);

  const ordenar = (col: ColKey) => setSort((s) => s.col === col ? { col, dir: (s.dir === 1 ? -1 : 1) } : { col, dir: 1 });
  const drag = useRef<{ key: ColKey; x: number; w: number } | null>(null);
  useEffect(() => {
    const mv = (e: MouseEvent) => { if (!drag.current) return; const nw = Math.max(44, drag.current.w + (e.clientX - drag.current.x)); setColW((p) => ({ ...p, [drag.current!.key]: nw })); };
    const up = () => { if (drag.current) { drag.current = null; document.body.style.cursor = ""; } };
    window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up);
    return () => { window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up); };
  }, []);

  function abrirDetalhe(c: CardProducao) {
    const k = key(c);
    const estava = abertos.has(k);
    setAbertos((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
    if (estava || prodCache[k]) return;
    setProdCache((p) => ({ ...p, [k]: "loading" }));
    api.detalheProducao(c.pedido_id, c.parte).then((d) => {
      const flat: ItemRow[] = (d.blocos || []).flatMap((b) => (b.sizes || []).map((s) => ({ ref: (s.cod || b.rotRef || b.ref || "—") + (s.conferir ? " (conferir)" : ""), desc: b.modelo || b.comp || "—", cor: b.cor || "—", tam: s.tamanho || "—", qtd: s.qtd })));
      setProdCache((p) => ({ ...p, [k]: flat }));
    }).catch(() => setProdCache((p) => ({ ...p, [k]: [] })));
  }

  function situCel(c: CardProducao) {
    const s = sitDe(c);
    if (s === "def") return <span className="tnv-sit def"><Icon i={I.alert} s={12} />Voltou com defeito</span>;
    if (s === "rev") return <span className="tnv-sit prod"><Icon i={I.eye} s={12} />Revisando{c.iniciado_em ? <span className="tnv-num" style={{ fontWeight: 600, marginLeft: 4 }}>{hhmm(efetivoMs(c))}</span> : null}</span>;
    if (s === "ok") return <span className="tnv-sit tec"><Icon i={I.check} s={13} />Revisada · aguarda o resto</span>;
    if (s === "agu") return <span className="tnv-sit wait"><Icon i={I.clock} s={12} />Aguardando P1 + P2</span>;
    return <span className="tnv-sit lib"><span className="tnv-dotc" />A revisar</span>;
  }
  // Aplica a ação às partes do pedido que estão naquela situação.
  async function agirLinha(c: CardRev, acao: Acao) {
    const js = c.juntas || [c];
    if (js.length < 2) { onAcao([c], acao); return; }
    if (acao === "devolverDefeito") {
      const qual = await dialog.escolher("Defeito em qual parte?", "Este pedido tem mais de uma parte nesta linha.", js.map((x) => ({ valor: x.parte, label: nomeDaParte(x) + " · " + x.pecas + " peça(s)" })));
      const x = js.find((y) => y.parte === qual);
      if (x) onAcao([x], acao);
      return;
    }
    let alvo = js.filter((x) => (acao === "fazer" ? x.status === "aguardando" || x.status === "defeito" : x.status === "fazendo" || x.status === "pronto"));
    // enquanto houver parte da produção sem começar, a pronta entrega não segue sozinha
    if (acao === "enviar" && js.some((x) => !ehPE(x) && (x.status === "aguardando" || x.status === "defeito"))) alvo = alvo.filter((x) => !ehPE(x));
    if (alvo.length) onAcao(alvo, acao);
  }
  function acoesCel(c: CardProducao) {
    const s = sitDe(c);
    let left: ReactNode = null, right: ReactNode = null;
    if (s === "rev" || s === "ok") {
      if (podeAcao("defeito")) left = <button className="tnv-ab sec" title="Marcar defeito (volta à costureira que fez)" onClick={() => agirLinha(c, "devolverDefeito")}>Defeito</button>;
      if (podeAcao("enviar")) right = <button className="tnv-ab pri" title={s === "ok" ? "Já revisada. Segue quando as outras partes também estiverem revisadas." : "Revisão concluída: envia adiante"} onClick={() => agirLinha(c, "enviar")}><Icon i={I.check} s={13} />Enviar</button>;
    } else if (podeAcao("fazer")) {
      right = <button className="tnv-ab pri" title={s === "agu" ? "Revisar mesmo sem as partes da produção" : "Começar a revisar"} onClick={() => agirLinha(c, "fazer")}><Icon i={I.play} s={13} />Revisar</button>;
    }
    return <div className="tnv-acts">{left || <span className="tnv-slot" />}{right}</div>;
  }

  function linhaCells(c: CardProducao) {
    const dd = diasRest(prazoDe(c));
    const expl = ehConsolidada(c) || !!c.codigo_pai;
    const cat = catDe(c);
    const parte = ehRep(c) ? "Reposição" : basePart(c.parte) === "pronta-entrega" ? "Kit" : basePart(c.parte) === "parte-2" ? "Parte 2" : basePart(c.parte) === "parte-unica" ? "Única" : "Parte 1";
    const rev = nomeRev(c);
    const cell: Record<ColKey, ReactNode> = {
      _exp: <td className="tnv-ce"><span className="tnv-xp" onClick={(e) => { e.stopPropagation(); abrirDetalhe(c); }} title="ver produtos"><Icon i={I.chevR} s={14} /></span></td>,
      numero: <td><span className="tnv-cnum tnv-num">{expl ? <span className="tnv-expl"><Icon i={I.split} s={11} />{("Explosão " + (c.codigo_pai || "")).trim()}</span> : numCompacto(c)}<SeloNumero card={c} /></span></td>,
      cliente: <td><span className="tnv-cli-row"><span className="tnv-cli" title={textoCliente(c)}><ClienteNome c={c} /></span></span></td>,
      tipo: <td><span className="tnv-parte" title={c.rom_id ? `Romaneio ${c.rom_numero} · costureira ${c.costureira || "—"}` : undefined}>{CAT_NOME[cat]}{(c as CardRev).juntas ? " · " + partesDe((c as CardRev).juntas!) : cat === "ped" ? " · " + (c.rom_partes && c.rom_partes.length > 1 ? "Parte 1 e 2" : parte) : ""}{c.rom_id ? <span style={{ display: "block", fontSize: 11, color: "var(--ds-muted)" }}>{c.costureira || "sem costureira"} · {c.rom_numero}</span> : null}</span></td>,
      revisora: <td><span className="tnv-parte">{sitDe(c) === "agu" ? "—" : rev || "A distribuir"}</span></td>,
      pecas: <td><CelulaPecas card={c} /></td>,
      entrega: <td><span className="tnv-dt tnv-num">{brLong(prazoDe(c))}</span></td>,
      dias: <td><span className={"tnv-dias " + dd.cls}>{dd.txt}</span></td>,
      prioridade: <td><div className="tnv-cpri"><button className={"tnv-star" + (c.prioridade ? " on" : "")} title="prioridade" onClick={(e) => { e.stopPropagation(); onPrioridade(c); }}><Icon i={c.prioridade ? I.starF : I.starO} s={16} /></button></div></td>,
      situacao: <td>{situCel(c)}</td>,
      acoes: <td onClick={(e) => e.stopPropagation()}>{acoesCel(c)}</td>,
    };
    return vcols.map((col) => <Fragment key={col.key}>{cell[col.key]}</Fragment>);
  }

  const cont = (f: (c: CardProducao) => boolean) => naTela.filter(f).length;
  const abasDiv: ["todos" | Cat, string, number][] = [
    ["todos", "Todos", naTela.length],
    ["ped", "Produção", cont((c) => catDe(c) === "ped")],
    ["pe", "Pronta Entrega", cont((c) => naAba(c, "pe"))],
    ["agu", "Aguardando Produção", cont((c) => catDe(c) === "agu")],
    ["rep", "Reposição", cont((c) => catDe(c) === "rep")],
  ];

  return (
    <div className={"tnv tnv-app" + (maxi ? " tnv-max" : "")}>
      <div className="tnv-faixa">
        <span className="tnv-fic"><Icon i={I.eye} s={20} /></span>
        <h1>Revisão</h1>
        <span className="tnv-fsp" />
      </div>

      <div className="tnv-tools">
        <label className="tnv-search"><Icon i={I.search} s={16} /><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar pedido, cliente, OP ou explosão…" /></label>
        <button className="tnv-tbtn ic" onClick={() => onRecarregar?.()} title="Atualizar"><Icon i={I.refresh} s={15} />Atualizar</button>
        <button className={"tnv-tbtn ic" + (maxi ? " on" : "")} onClick={() => setMaxi((v) => !v)} title="Maximizar área de trabalho"><Icon i={I.maxic} s={15} />Maximizar</button>
      </div>

      {/* abas */}
      <div className="tnv-dtabs-wrap">
        <div className="tnv-dtabs">
          {abasDiv.map(([k, nm, ct]) => (
            <button key={k} className={"tnv-dtab" + (tab === k ? " on" : "")} onClick={() => { setTab(k); setFiltro(null); }}>
              <span className="main"><span className="nm">{nm}</span></span>
              <span className="ct">{ct}</span>
            </button>
          ))}
        </div>
      </div>

      {/* revisoras ativas: sempre numa linha, rolagem horizontal se faltar espaço */}
      <div className="tnv-cfil-wrap">
        <div className="tnv-cfil" role="tablist" aria-label="Revisoras">
          <button className={"tnv-cchip" + (sel === null ? " on" : "")} onClick={() => setSel(null)}>
            <span className="nm">Todas</span><span className="ct">{daTab.length}</span>
          </button>
          {ativas.map((nome) => (
            <button key={nome} className={"tnv-cchip" + (sel === nome ? " on" : "")} onClick={() => setSel((s) => s === nome ? null : nome)} title={nome}>
              <span className="nm">{nome}</span><span className="ct">{contagem.get(nome) || 0}</span>
            </button>
          ))}
        </div>
      </div>

      {/* indicadores (filtros) */}
      <div className="tnv-kstrip">
        {([["todos", "Todos", kpi.todos, ""], ["ar", "A revisar", kpi.ar, "blue"], ["rev", "Revisando", kpi.rev, "green"], ["agu", "Aguardando", kpi.agu, "orange"], ["urg", "Urgentes", kpi.urg, "red"]] as const).map(([k, nm, val, cor]) => {
          const on = (k === "todos" && !filtro) || filtro === k;
          return <button key={k} className={"tnv-ki" + (on ? " on" : "")} onClick={() => setFiltro(k === "todos" ? null : (filtro === k ? null : (k as "ar" | "rev" | "agu" | "urg")))}><span className={"kn " + cor}>{val}</span><span className="kl">{nm}</span></button>;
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
                const side = sitDe(c) === "def" ? " s-late" : ehAtrasado(c) ? " s-late" : ehUrgente(c) ? " s-urg" : sitDe(c) === "rev" ? " s-run" : "";
                const prods = prodCache[k] || [];
                return (
                  <Fragment key={k}>
                    <tr className={(i % 2 ? "alt" : "") + side + (open ? " open" : "")} onClick={() => setJanela(c)} title="clique p/ abrir o pedido">
                      {linhaCells(c)}
                    </tr>
                    {open && (
                      <tr className="tnv-det"><td colSpan={vcols.length}><div className="tnv-det-in">
                        <h5>Produtos</h5>
                        {prods === "loading" ? <div className="tnv-det-vaz">Carregando itens…</div> : (prods as ItemRow[]).length ? (
                          <div className="tnv-ptbl2"><div className="ph"><span>Ref.</span><span>Produto</span><span>Cor</span><span>Tamanho</span><span className="r">Qtde</span></div>
                            {(prods as ItemRow[]).map((it, j) => <div key={j} className={"pr" + (j % 2 ? " alt" : "")}><span className="ref tnv-num">{it.ref}</span><span>{escrita(it.desc)}</span><span><span className="tnv-sw" style={{ background: "#cbd2dc" }} />{escrita(it.cor)}</span><span className="tnv-num">{it.tam}</span><span className="r tnv-num">{it.qtd}</span></div>)}
                          </div>
                        ) : <div className="tnv-det-vaz">Clique na linha para abrir a janela do pedido e ver os itens.</div>}
                      </div></td></tr>
                    )}
                  </Fragment>
                );
              }) : <tr><td colSpan={vcols.length}><div className="tnv-vaz2">— nenhum pedido para este filtro</div></td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <div className="tnv-foot">
        <span>Pedidos exibidos: <b>{linhas.length}</b></span>
        <span>Peças exibidas: <b className="tnv-num">{totalPecas}</b></span>
        <span className="sp" />
        {kpi.agu > 0 && tab !== "agu" ? <span className="env">Aguardando produção: quando a Parte 1 e a Parte 2 chegam, elas se unem ao pedido.</span> : null}
      </div>

      {janela && <JanelaPedido card={janela} onAcao={(cs, a) => agirLinha(cs[0] as CardRev, a)} onClose={() => setJanela(null)} onRecarregar={onRecarregar} />}
    </div>
  );
}

/* ── JANELA INTERNA: arrastável, redimensionável, não escurece o fundo ─────── */
function JanelaPedido({ card, onAcao, onClose, onRecarregar }: { card: CardProducao; onAcao?: (cards: CardProducao[], acao: Acao) => void; onClose: () => void; onRecarregar?: () => void }) {
  const expl = ehConsolidada(card) || !!card.codigo_pai;
  const abas = expl ? ["Dados Gerais", "Pedidos Reunidos", "Produtos / Itens", "Histórico", "Cronograma"] : ["Dados Gerais", "Produtos / Itens", "Histórico", "Cronograma"];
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

  const [itens, setItens] = useState<ItemRow[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [quem, setQuem] = useState<{ setor: string; status: string; operador: string | null; agente: string | null; em: string }[]>([]);
  useEffect(() => { api.quemFezProducao(card.pedido_id, card.parte).then((l) => setQuem(l.filter((e) => e.status !== "aguardando"))).catch(() => {}); }, [card.pedido_id, card.parte]);
  const [locData, setLocData] = useState<{ aqui: string; localizacoes: Loc[]; total: number } | null>(null);
  useEffect(() => {
    let vivo = true; setCarregando(true);
    // pedido com mais de uma parte na mesma linha: a janela mostra os itens de todas
    Promise.all(((card as CardRev).juntas || [card]).map((x) => api.detalheProducao(x.pedido_id, x.parte)))
      .then((ds) => {
        if (!vivo) return;
        const d = { ...ds[0], blocos: ds.flatMap((x) => x.blocos || []) };
        const flat: ItemRow[] = (d.blocos || []).flatMap((b) => (b.sizes || []).map((s) => ({ ref: (s.cod || b.rotRef || b.ref || "—") + (s.conferir ? " (conferir)" : ""), desc: b.modelo || b.comp || "—", cor: b.cor || "—", tam: s.tamanho || "—", qtd: s.qtd, loc: s.localizacao || b.localizacao })));
        setItens(flat);
        setLocData((d.localizacoes && d.localizacoes.length)
          ? { aqui: String(d.aqui || card.setor || "revisao"), localizacoes: d.localizacoes as Loc[], total: Number(d.pecas_total) || flat.reduce((s, x) => s + x.qtd, 0) }
          : null);
      })
      .catch(() => { if (vivo) { setItens([]); setLocData(null); } })
      .finally(() => { if (vivo) setCarregando(false); });
    return () => { vivo = false; };
  }, [card.pedido_id, card.parte]);

  const n = expl ? "Explosão " + (card.codigo_pai || "") : numCompacto(card);
  const sit = sitDe(card);
  const situ = sit === "ok" ? { t: "Revisada · aguarda o resto", c: "prod" } : sit === "def" ? { t: "Voltou com defeito", c: "lock" } : sit === "rev" ? { t: "Revisando", c: "prod" } : sit === "agu" ? { t: "Aguardando P1 + P2", c: "lib" } : { t: "A revisar", c: "lib" };
  const reunidos = (card.numero_erp || "").split(",").map((s) => s.trim()).filter(Boolean);
  const aqui = locData?.aqui || String(card.setor || "revisao");
  const showLoc = temLocalizacoes(locData?.localizacoes);
  const tabelaProdutos = (
    <div className={"tnv-ptbl" + (showLoc ? " loc" : "")}>
      <div className="ph"><span>Ref.</span><span>Produto</span><span>Cor</span><span>Tamanho</span><span className="r">Qtde</span>{showLoc && <span>Localização</span>}</div>
      {itens.map((it, i) => <div key={i} className={"pr" + (i % 2 ? " alt" : "")}><span className="pref tnv-num"><Icon i={I.yarn} s={13} />{it.ref}</span><span>{escrita(it.desc)}</span><span><span className="tnv-sw" style={{ background: "#cbd2dc" }} />{escrita(it.cor)}</span><span className="tnv-num">{it.tam}</span><span className="r tnv-num">{it.qtd}</span>{showLoc && <span><LocBadge setor={it.loc} aqui={aqui} /></span>}</div>)}
    </div>
  );
  const style: CSSProperties = max
    ? { left: 12, top: 64, width: "calc(100vw - 24px)", height: "calc(100vh - 80px)" }
    : { left: pos.x, top: pos.y, width: size.w, height: min ? undefined : size.h };
  const rev = (card.operador || "").trim();
  const agir = (a: Acao) => { onAcao?.([card], a); onClose(); };

  return (
    <div className="tnv-win" style={style} onMouseDown={(e) => e.stopPropagation()}>
      <div className="tnv-win-t" onMouseDown={(e) => { if (!max) drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y }; }}>
        <span className="ic"><Icon i={expl ? I.split : I.file} s={16} /></span>
        <span className="tt">{expl ? "Explosão de Pedido — " + (card.codigo_pai ? "EXPL-" + card.codigo_pai : n) : "Pedido " + n + " — " + textoCliente(card)}</span>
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
              <div className="f"><span className="k">{expl ? "Explosão:" : "Pedido:"}</span><span className="v tnv-num">{n}</span></div>
              <div className="f"><span className="k">Cliente:</span><span className="v"><ClienteNome c={card} /></span></div>
              <div className="f"><span className="k">Tipo:</span><span className="v">{CAT_NOME[catDe(card)]}{(card as CardRev).juntas ? " · " + partesDe((card as CardRev).juntas!) : null}{(card as CardRev).juntas ? null : basePart(card.parte) === "parte-unica" ? " · Única · Galga " + galgaDe(card) : basePart(card.parte) === "parte-2" ? " · Parte 2" : basePart(card.parte) === "parte-1" ? " · Parte 1" : ""}</span></div>
              {card.rom_id && <div className="f"><span className="k">Romaneio:</span><span className="v tnv-num">{card.rom_numero} · costureira {card.costureira || "—"}</span></div>}
              <div className="f"><span className="k">Revisora:</span><span className="v">{rev || "A distribuir"}</span></div>
              <div className="f"><span className="k">Entrega:</span><span className="v tnv-num">{brLong(prazoDe(card))}</span></div>
              <div className="f"><span className="k">Peças:</span><span className="v tnv-num">{pad2(card.pecas)}</span></div>
              <div className="f"><span className="k">Situação:</span><span className={"tnv-badge " + situ.c}>{situ.t}</span></div>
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
              {reunidos.map((r, i) => <div key={r} className={"pr" + (i % 2 ? " alt" : "")} style={{ gridTemplateColumns: "120px 1fr" }}><span className="pref tnv-num">{r}</span><span><ClienteNome c={card} linha /></span></div>)}
            </div>
          )}
          {abas[aba] === "Produtos / Itens" && (
            itens.length ? (
              <><ResumoLoc total={locData?.total || 0} localizacoes={locData?.localizacoes} aqui={aqui} />
              <div className="tnv-ptbl-h"><Icon i={I.grid} s={14} />{expl ? "Produtos da Explosão" : "Produtos do Pedido"}</div>
              {tabelaProdutos}</>
            ) : <div className="tnv-win-vaz">{carregando ? "Carregando itens…" : "Sem itens cadastrados para esta parte."}</div>
          )}
          {abas[aba] === "Histórico" && <HistoricoPedido pedidoId={card.pedido_id} />}
          {abas[aba] === "Cronograma" && (
            <div className="tnv-crono">
              <div className="cr"><span className="d tnv-num">{brLong(card.data_pedido)}</span><span className="t">Pedido</span></div>
              <div className="cr"><span className="d tnv-num">{card.iniciado_em ? brLong(card.iniciado_em.slice(0, 10)) : "—"}</span><span className="t">Início da revisão</span></div>
              {quem.map((e, i) => <div className="cr" key={i}><span className="d tnv-num">{horaLocal(e.em)}</span><span className="t">{ROT_EV[e.status] || e.status} — {e.setor}{e.operador ? " · por " + e.operador : ""}{e.agente && e.agente !== e.operador ? " (autenticado por " + e.agente + ")" : ""}</span></div>)}
              <div className="cr"><span className="d tnv-num">{brLong(prazoDe(card))}</span><span className="t">Entrega prevista</span></div>
            </div>
          )}
        </div>
        <div className="tnv-win-f">
          <BotaoExcluirPedido card={card} onFeito={() => { onClose(); onRecarregar?.(); }} />
          <span className="sp" />
          <button className="tnv-b sec" onClick={onClose}><Icon i={I.x} s={13} />Fechar</button>
          {onAcao && (sit === "rev" || sit === "ok") && podeAcao("defeito") && <button className="tnv-b sec" title="Marcar defeito (volta à costureira que fez)" onClick={() => agir("devolverDefeito")}>Defeito</button>}
          {onAcao && (sit === "rev" || sit === "ok") && podeAcao("enviar") && <button className="tnv-b pri" title="Revisão concluída: envia adiante." onClick={() => agir("enviar")}><Icon i={I.check} s={14} />Enviar</button>}
          {onAcao && sit !== "rev" && sit !== "ok" && podeAcao("fazer") && <button className="tnv-b pri" title="Começar a revisar." onClick={() => agir("fazer")}><Icon i={I.play} s={13} />Revisar</button>}
        </div>
        <span className="tnv-win-rez" onMouseDown={(e) => { e.preventDefault(); rez.current = { x: e.clientX, y: e.clientY, w: size.w, h: size.h }; }} />
      </>)}
    </div>
  );
}
