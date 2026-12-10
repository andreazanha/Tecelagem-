// ============================================================================
// Costura — VISUAL OFICIAL (mesmo padrão da Tecelagem, Passadoria e Corte).
// Tabela única, abas (Todos / Pedidos / Reposição de Estoque), filtro das costureiras em UMA
// linha (rolagem horizontal), indicadores que filtram (Romaneios, Peças externas, Atrasados,
// Retorno hoje) e janela interna do pedido com a localização das peças nos demais setores.
//
// SÓ APARÊNCIA: reaproveita os dados e as AÇÕES reais do Quadro (Finalizar = enviar p/ Revisão).
// NÃO muda regra de movimentação, recebimento, romaneio, banco, permissões nem Syntech.
// Os dados do romaneio (nº, retorno) vêm da lista real de romaneios emitidos de costura.
// ============================================================================
import { BotaoRetrabalho } from "./Retrabalho";
import { BotaoVoltar } from "./VoltarEtapa";
import { BotaoExplosao } from "./PedidosExplosao";
import { useEffect, useRef, useState, Fragment, type ReactNode, type CSSProperties } from "react";
import { api, type CardProducao, type EmitidoRomaneio } from "../api";
import { CostureirasAba } from "./CostureirasAba";
import {
  type Acao, type QuadroCfg, podeAcao,
  basePart, galgaDe, ehRep, ehConsolidada, numCompacto,
} from "./Quadro";
import { CelulaPecas, SeloNumero, ResumoLoc, LocBadge, temLocalizacoes, juntarPartes, temDuasPartes, type CardJunto, type Loc } from "./parcial-visao";
import { BotaoExcluirPedido } from "./BotaoExcluirPedido";
import "../tecelagem-nova.css";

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
  sliders: svg("M3 5h18|M6 12h12|M10 19h4"),
  needle: svg("M20 4 8 16|M9.5 14.5 6 18l-2 .5.5-2 3.5-3.5|M17 7l-2-2"),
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
const prazoDe = (c: CardProducao) => c.data_entrega || c.data_tecelagem || null;
const brLong = (d?: string | null) => { if (!d) return "—"; const m = d.match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : d; };
const ehRepOuKit = (c: CardProducao) => ehRep(c) || basePart(c.parte) === "pronta-entrega";

/* Parte 1 e Parte 2 do mesmo pedido com a MESMA costureira = uma linha só (as ações valem para as duas). */
const doLivro = (id?: string | null) => /~[RT]/.test(id || "");
const partesDe = (c: CardProducao): CardProducao[] => (c as CardJunto).juntas || [c];
function umaLinhaPorPedido(cards: CardProducao[]): CardProducao[] {
  const porDona = new Map<string, CardProducao[]>();
  for (const c of cards) { const k = (c.operador || "").trim() + "|" + c.status; porDona.set(k, [...(porDona.get(k) || []), c]); }
  return [...porDona.values()].flatMap((g) => juntarPartes(g)).map((c) => {
    const inicios = partesDe(c).map((x) => x.iniciado_em).filter(Boolean).sort() as string[];
    return inicios.length ? { ...c, iniciado_em: inicios[0] } : c; // o relógio conta desde a primeira parte
  });
}

/* ── colunas da tabela ───────────────────────────────────────────────────── */
type ColKey = "_exp" | "romaneio" | "pedido" | "cliente" | "costureira" | "pecas" | "retorno" | "situacao" | "acoes";
const COLS: { key: ColKey; label: string; w: number; align: "" | "r" | "c"; sort?: boolean }[] = [
  { key: "_exp", label: "", w: 44, align: "" },
  { key: "romaneio", label: "Nº Romaneio", w: 120, align: "", sort: true },
  { key: "pedido", label: "Pedido", w: 170, align: "", sort: true },
  { key: "cliente", label: "Cliente", w: 190, align: "", sort: true },
  { key: "costureira", label: "Costureira", w: 150, align: "", sort: true },
  { key: "pecas", label: "Peças", w: 84, align: "r", sort: true },
  { key: "retorno", label: "Data de retorno", w: 130, align: "", sort: true },
  { key: "situacao", label: "Situação", w: 170, align: "", sort: true },
  { key: "acoes", label: "Ações", w: 150, align: "r" },
];
const PESOS: Partial<Record<ColKey, number>> = { cliente: 2.6, costureira: 1.4, situacao: 1.6, retorno: 0.8, pedido: 0.6 };

/* ========================================================================== */
export function PainelCosturaNova({ cfg, cards, onAcao, onPrioridade, onRecarregar }: {
  cfg: QuadroCfg;
  cards: CardProducao[];
  onAbrir?: (c: CardProducao) => void;
  onAcao: (cards: CardProducao[], acao: Acao) => void;
  onPrioridade: (c: CardProducao) => void;
  onRecarregar?: () => void;
}) {
  const [busca, setBusca] = useState("");
  const [tab, setTab] = useState<"todos" | "ped" | "rep">("todos");
  const [sel, setSel] = useState<string | null>(null); // costureira filtrada
  const [filtro, setFiltro] = useState<null | "atr" | "hoje">(null);
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const [janela, setJanela] = useState<CardProducao | null>(null);
  const [sort, setSort] = useState<{ col: ColKey; dir: 1 | -1 }>({ col: "retorno", dir: 1 });
  const [maxi, setMaxi] = useState(false);
  const [colW, setColW] = useState<Partial<Record<ColKey, number>>>({});
  const [avail, setAvail] = useState(0);
  const [prodCache, setProdCache] = useState<Record<string, ItemRow[] | "loading">>({});
  const [roms, setRoms] = useState<Map<string, EmitidoRomaneio>>(new Map());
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

  // Romaneios de costura em aberto (número, data de retorno) — ligados ao pedido.
  const assinatura = cards.map((c) => c.pedido_id + c.status + (c.operador || "")).join("|");
  useEffect(() => {
    let vivo = true;
    api.listarEmitidos({ tipo: "costura", status: "pendente" })
      .then((l) => { if (!vivo) return; const m = new Map<string, EmitidoRomaneio>();
        for (const e of Array.isArray(l) ? l : []) {
          // Um pedido pode ter vários romaneios: "pedido~R…/~T…" = envio por costureira (livro de saldos); "pedido~2" = 2º envio do Corte.
          const ped = e.pedido_id.split("~")[0], a = m.get(ped);
          const envio = doLivro(e.pedido_id);
          if (!a || (envio && !doLivro(a.pedido_id))) { m.set(ped, e); continue; }
          if (!envio && doLivro(a.pedido_id)) continue;
          const nomes = new Set([...(a.pessoa || "").split(" + "), e.pessoa || ""].filter(Boolean));
          const numeros = [...new Set([...String(a.numero).split(" · "), String(e.numero)])].sort().join(" · ");
          const datas = [a.data_retorno, e.data_retorno].filter(Boolean).sort();
          m.set(ped, { ...a, numero: envio ? a.numero : numeros, pessoa: [...nomes].join(" + "), data_retorno: datas[0] || null });
        }
        setRoms(m); })
      .catch(() => {});
    return () => { vivo = false; };
  }, [assinatura]);

  const hoje = new Date().toISOString().slice(0, 10);
  const key = (c: CardProducao) => c.pedido_id + c.parte;
  const romDe = (c: CardProducao) => roms.get(c.pedido_id) || null;
  const retornoDe = (c: CardProducao) => (romDe(c)?.data_retorno || "").slice(0, 10) || null;
  const ehAtrasado = (c: CardProducao) => { const r = retornoDe(c); return !!r && r < hoje; };
  const ehHoje = (c: CardProducao) => retornoDe(c) === hoje;
  const envioDe = (c: CardProducao) => doLivro(romDe(c)?.pedido_id); // saiu por envio(s) por costureira
  const nomeCost = (c: CardProducao) => (c.operador || "").trim() || (envioDe(c) ? romDe(c)?.pessoa || "—" : "—");
  const nomesDe = (c: CardProducao) => nomeCost(c).split(" + ");

  // Só o que está EM COSTURA (aguardando/fazendo). Defeito fica na Revisão.
  const naTela = umaLinhaPorPedido(cards.filter((c) => c.status === "aguardando" || c.status === "fazendo"));
  const daTab = naTela.filter((c) => tab === "todos" || (tab === "rep" ? ehRepOuKit(c) : !ehRepOuKit(c)));

  // Filtro das costureiras: cadastro (cfg.pessoas) + nomes que aparecem nos cards + "Sem costureira".
  const contagem = new Map<string, number>();
  for (const c of daTab) for (const n of nomesDe(c)) contagem.set(n, (contagem.get(n) || 0) + 1);
  const nomes = new Set<string>((cfg.pessoas || []).map((p) => p.trim()).filter(Boolean));
  for (const k of contagem.keys()) if (k !== "—") nomes.add(k);
  const costureiras: [string, number][] = [...nomes].sort((a, b) => a.localeCompare(b)).map((n) => [n, contagem.get(n) || 0]);
  if (contagem.has("—")) costureiras.push(["—", contagem.get("—") || 0]);

  const daCost = sel ? daTab.filter((c) => nomesDe(c).includes(sel)) : daTab;
  const kpi = {
    rom: daCost.filter((c) => !!romDe(c)).length,
    pecas: daCost.reduce((s, c) => s + (Number(c.pecas) || 0), 0),
    atr: daCost.filter(ehAtrasado).length,
    hoje: daCost.filter(ehHoje).length,
  };
  const q = busca.trim().toLowerCase();
  const matchBusca = (c: CardProducao) => !q || (c.numero_erp || "").toLowerCase().includes(q) || (c.codigo_pai || "").toLowerCase().includes(q) || (c.cliente_nome || "").toLowerCase().includes(q) || (romDe(c)?.numero || "").toLowerCase().includes(q);
  let linhas = daCost.filter(matchBusca);
  if (filtro === "atr") linhas = linhas.filter(ehAtrasado);
  else if (filtro === "hoje") linhas = linhas.filter(ehHoje);
  const sortVal = (c: CardProducao): string | number => {
    switch (sort.col) {
      case "romaneio": return romDe(c)?.numero || "";
      case "pedido": return c.codigo_pai || c.numero_erp || "";
      case "cliente": return c.cliente_nome || "";
      case "costureira": return nomeCost(c);
      case "pecas": return Number(c.pecas) || 0;
      case "retorno": return retornoDe(c) || "9999-99-99";
      case "situacao": return c.status === "fazendo" ? 0 : 1;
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
    Promise.all(partesDe(c).map((x) => api.detalheProducao(x.pedido_id, x.parte))).then((ds) => {
      const flat: ItemRow[] = ds.flatMap((d) => d.blocos || []).flatMap((b) => (b.sizes || []).map((s) => ({ ref: b.ref || "—", desc: b.modelo || b.comp || "—", cor: b.cor || "—", tam: s.tamanho || "—", qtd: s.qtd })));
      setProdCache((p) => ({ ...p, [k]: flat }));
    }).catch(() => setProdCache((p) => ({ ...p, [k]: [] })));
  }

  function situCel(c: CardProducao) {
    if (c.status === "fazendo") return <span className="tnv-sit prod"><Icon i={I.needle} s={12} />Costurando{c.iniciado_em ? <span className="tnv-num" style={{ fontWeight: 600, marginLeft: 4 }}>{hhmm(efetivoMs(c))}</span> : null}</span>;
    return <span className="tnv-sit lib"><span className="tnv-dotc" />Aguardando costura</span>;
  }
  function acoesCel(c: CardProducao) {
    const ok = podeAcao("enviar");
    if (envioDe(c)) return <div className="tnv-acts"><span className="tnv-slot" /><button className="tnv-ab pri" title="Registrar o que voltou da costureira" onClick={(e) => { e.stopPropagation(); setJanela({ ...c, _abaCost: true } as CardProducao); }}>Retorno</button></div>;
    return <div className="tnv-acts"><span className="tnv-slot" />{ok ? <button className="tnv-ab pri" title="Costura concluída: envia para a Revisão" onClick={() => onAcao(partesDe(c), "enviar")}><Icon i={I.check} s={13} />Finalizar</button> : null}</div>;
  }

  function linhaCells(c: CardProducao) {
    const rom = romDe(c);
    const atr = ehAtrasado(c);
    const expl = ehConsolidada(c) || !!c.codigo_pai;
    const cell: Record<ColKey, ReactNode> = {
      _exp: <td className="tnv-ce"><span className="tnv-xp" onClick={(e) => { e.stopPropagation(); abrirDetalhe(c); }} title="ver produtos"><Icon i={I.chevR} s={14} /></span></td>,
      romaneio: <td><span className="tnv-cnum tnv-num">{rom?.numero || "—"}</span></td>,
      pedido: <td><span className="tnv-cnum tnv-num">{expl ? <span className="tnv-expl"><Icon i={I.split} s={11} />{("Explosão " + (c.codigo_pai || "")).trim()}</span> : numCompacto(c)}<SeloNumero card={c} /></span></td>,
      cliente: <td><span className="tnv-cli-row"><span className="tnv-cli" title={c.cliente_nome || ""}>{c.cliente_nome || "—"}{basePart(c.parte) === "parte-unica" && !ehRep(c) && <span className="tnv-uni">ÚNICA</span>}</span></span></td>,
      costureira: <td><span className="tnv-parte">{nomeCost(c) === "—" ? "Sem costureira" : nomeCost(c)}{basePart(c.parte) === "pronta-entrega" ? " · estoque" : ""}</span></td>,
      pecas: <td><CelulaPecas card={c} /></td>,
      retorno: <td><span className={"tnv-dt tnv-num" + (atr ? " tnv-late" : "")}>{brLong(retornoDe(c))}{atr ? " · atrasado" : ""}</span></td>,
      situacao: <td>{situCel(c)}</td>,
      acoes: <td onClick={(e) => e.stopPropagation()}>{acoesCel(c)}</td>,
    };
    return vcols.map((col) => <Fragment key={col.key}>{cell[col.key]}</Fragment>);
  }

  const abasDiv: ["todos" | "ped" | "rep", string, number][] = [
    ["todos", "Todos", naTela.length],
    ["ped", "Pedidos", naTela.filter((c) => !ehRepOuKit(c)).length],
    ["rep", "Reposição de Estoque", naTela.filter(ehRepOuKit).length],
  ];

  return (
    <div className={"tnv tnv-app" + (maxi ? " tnv-max" : "")}>
      <div className="tnv-faixa">
        <span className="tnv-fic"><Icon i={I.needle} s={20} /></span>
        <h1>Costura</h1>
        <span className="tnv-fsp" />
      </div>

      <div className="tnv-tools">
        <label className="tnv-search"><Icon i={I.search} s={16} /><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar romaneio, pedido, cliente…" /></label>
        <button className="tnv-tbtn ic" onClick={() => onRecarregar?.()} title="Atualizar"><Icon i={I.refresh} s={15} />Atualizar</button>
        <BotaoRetrabalho setor="costura" onMudou={onRecarregar} />
        <BotaoVoltar setor="costura" onMudou={onRecarregar} />
        <BotaoExplosao setor="costura" onMudou={() => onRecarregar?.()} />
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

      {/* costureiras: sempre numa linha, rolagem horizontal se faltar espaço */}
      <div className="tnv-cfil-wrap">
        <div className="tnv-cfil" role="tablist" aria-label="Costureiras">
          <button className={"tnv-cchip" + (sel === null ? " on" : "")} onClick={() => setSel(null)}>
            <span className="nm">Todas</span><span className="ct">{daTab.length}</span>
          </button>
          {costureiras.map(([nome, qt]) => (
            <button key={nome} className={"tnv-cchip" + (sel === nome ? " on" : "")} onClick={() => setSel((s) => s === nome ? null : nome)} title={nome === "—" ? "Sem costureira" : nome}>
              <span className="nm">{nome === "—" ? "Sem costureira" : nome}</span><span className="ct">{qt}</span>
            </button>
          ))}
        </div>
      </div>

      {/* indicadores */}
      <div className="tnv-kstrip">
        <button className={"tnv-ki" + (!filtro ? " on" : "")} onClick={() => setFiltro(null)}><span className="kn">{kpi.rom}</span><span className="kl">Romaneios</span></button>
        <div className="tnv-ki static"><span className="kn blue">{kpi.pecas}</span><span className="kl">Peças externas</span></div>
        <button className={"tnv-ki" + (filtro === "atr" ? " on" : "")} onClick={() => setFiltro(filtro === "atr" ? null : "atr")}><span className="kn red">{kpi.atr}</span><span className="kl">Atrasados</span></button>
        <button className={"tnv-ki" + (filtro === "hoje" ? " on" : "")} onClick={() => setFiltro(filtro === "hoje" ? null : "hoje")}><span className="kn teal">{kpi.hoje}</span><span className="kl">Retorno hoje</span></button>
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
                const side = ehAtrasado(c) ? " s-late" : c.status === "fazendo" ? " s-run" : "";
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
                            {(prods as ItemRow[]).map((it, j) => <div key={j} className={"pr" + (j % 2 ? " alt" : "")}><span className="ref tnv-num">{it.ref}</span><span>{it.desc}</span><span><span className="tnv-sw" style={{ background: "#cbd2dc" }} />{it.cor}</span><span className="tnv-num">{it.tam}</span><span className="r tnv-num">{it.qtd}</span></div>)}
                          </div>
                        ) : <div className="tnv-det-vaz">Clique na linha para abrir a janela do pedido e ver os itens.</div>}
                      </div></td></tr>
                    )}
                  </Fragment>
                );
              }) : <tr><td colSpan={vcols.length}><div className="tnv-vaz2">— nenhum romaneio para este filtro</div></td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <div className="tnv-foot">
        <span>Romaneios exibidos: <b>{linhas.length}</b></span>
        <span>Peças exibidas: <b className="tnv-num">{totalPecas}</b></span>
        <span className="sp" />
      </div>

      {janela && <JanelaPedido key={janela.pedido_id + janela.parte} card={janela} rom={romDe(janela)} onAcao={onAcao} onClose={() => setJanela(null)} onRecarregar={onRecarregar} />}
    </div>
  );
}

/* ── JANELA INTERNA: arrastável, redimensionável, não escurece o fundo ─────── */
function JanelaPedido({ card, rom, onAcao, onClose, onRecarregar }: { card: CardProducao; rom: EmitidoRomaneio | null; onAcao?: (cards: CardProducao[], acao: Acao) => void; onClose: () => void; onRecarregar?: () => void }) {
  const expl = ehConsolidada(card) || !!card.codigo_pai;
  // Pedido no livro de saldos: aba "Costureiras" para registrar o que voltou de cada romaneio.
  // Parte 1 + Parte 2 numa linha só: cada parte no livro mostra os seus romaneios.
  const [livroPartes, setLivroPartes] = useState<string[]>([]);
  const chavePartes = partesDe(card).map((x) => x.parte).join("|");
  useEffect(() => {
    let vivo = true;
    Promise.all(partesDe(card).map((x) => api.costuraDoPedido(x.pedido_id, x.parte).then((d) => (d.no_livro ? x.parte : "")).catch(() => "")))
      .then((ps) => { if (vivo) setLivroPartes(ps.filter(Boolean)); });
    return () => { vivo = false; };
  }, [card.pedido_id, chavePartes]);
  const noLivro = livroPartes.length > 0;
  const abas = noLivro ? ["Dados Gerais", "Produtos / Itens", "Cronograma", "Costureiras"] : ["Dados Gerais", "Produtos / Itens", "Cronograma"];
  const [aba, setAba] = useState(0);
  const abrirCost = useRef(!!(card as { _abaCost?: boolean })._abaCost); // aberta pelo botão Retorno
  useEffect(() => { if (abrirCost.current && noLivro) { abrirCost.current = false; setAba(3); } }, [noLivro]);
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
  const [locData, setLocData] = useState<{ aqui: string; localizacoes: Loc[]; total: number } | null>(null);
  useEffect(() => {
    let vivo = true; setCarregando(true);
    Promise.all(partesDe(card).map((x) => api.detalheProducao(x.pedido_id, x.parte)))
      .then((ds) => {
        if (!vivo) return;
        const d = ds[0];
        const flat: ItemRow[] = ds.flatMap((x) => x.blocos || []).flatMap((b) => (b.sizes || []).map((s) => ({ ref: b.ref || "—", desc: b.modelo || b.comp || "—", cor: b.cor || "—", tam: s.tamanho || "—", qtd: s.qtd, loc: s.localizacao || b.localizacao })));
        setItens(flat);
        const porSetor = new Map<string, number>();
        for (const x of ds) for (const l of (x.localizacoes || []) as Loc[]) porSetor.set(l.setor, (porSetor.get(l.setor) || 0) + (Number(l.pecas) || 0));
        setLocData(porSetor.size
          ? { aqui: String(d.aqui || card.setor || "costura"), localizacoes: [...porSetor].map(([setor, pecas]) => ({ setor, pecas }) as Loc), total: ds.reduce((s, x) => s + (Number(x.pecas_total) || 0), 0) || flat.reduce((s, x) => s + x.qtd, 0) }
          : null);
      })
      .catch(() => { if (vivo) { setItens([]); setLocData(null); } })
      .finally(() => { if (vivo) setCarregando(false); });
    return () => { vivo = false; };
  }, [card.pedido_id, card.parte]);

  const n = expl ? "Explosão " + (card.codigo_pai || "") : numCompacto(card);
  const situ = card.status === "fazendo" ? { t: "Costurando", c: "prod" } : { t: "Aguardando costura", c: "lib" };
  const parteLabel = temDuasPartes((card as CardJunto).juntas) ? "Parte 1 + Parte 2" : ehRep(card) ? "Reposição" : basePart(card.parte) === "pronta-entrega" ? "Kit · Pronta entrega" : basePart(card.parte) === "parte-2" ? "Parte 2" : basePart(card.parte) === "parte-unica" ? "Única · Galga " + galgaDe(card) : "Parte 1";
  const aqui = locData?.aqui || String(card.setor || "costura");
  const showLoc = temLocalizacoes(locData?.localizacoes);
  const retorno = (rom?.data_retorno || "").slice(0, 10) || null;
  const tabelaProdutos = (
    <div className={"tnv-ptbl" + (showLoc ? " loc" : "")}>
      <div className="ph"><span>Ref.</span><span>Produto</span><span>Cor</span><span>Tamanho</span><span className="r">Qtde</span>{showLoc && <span>Localização</span>}</div>
      {itens.map((it, i) => <div key={i} className={"pr" + (i % 2 ? " alt" : "")}><span className="pref tnv-num"><Icon i={I.yarn} s={13} />{it.ref}</span><span>{it.desc}</span><span><span className="tnv-sw" style={{ background: "#cbd2dc" }} />{it.cor}</span><span className="tnv-num">{it.tam}</span><span className="r tnv-num">{it.qtd}</span>{showLoc && <span><LocBadge setor={it.loc} aqui={aqui} /></span>}</div>)}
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
              <div className="f"><span className="k">Romaneio:</span><span className="v tnv-num">{rom?.numero || "—"}</span></div>
              <div className="f"><span className="k">{expl ? "Explosão:" : "Pedido:"}</span><span className="v tnv-num">{n}</span></div>
              <div className="f"><span className="k">Cliente:</span><span className="v">{card.cliente_nome}</span></div>
              <div className="f"><span className="k">Costureira:</span><span className="v">{(card.operador || "").trim() || "—"}</span></div>
              <div className="f"><span className="k">Parte:</span><span className="v">{parteLabel}</span></div>
              <div className="f"><span className="k">Retorno:</span><span className="v tnv-num">{brLong(retorno)}</span><span className="k" style={{ width: "auto", marginLeft: 14 }}>Entrega:</span><span className="v tnv-num">{brLong(prazoDe(card))}</span></div>
              <div className="f"><span className="k">Peças:</span><span className="v tnv-num">{pad2(card.pecas)}</span></div>
              <div className="f"><span className="k">Situação:</span><span className={"tnv-badge " + situ.c}>{situ.t}</span></div>
            </div>
          )}
          {abas[aba] === "Dados Gerais" && itens.length > 0 && (<>
            <ResumoLoc total={locData?.total || 0} localizacoes={locData?.localizacoes} aqui={aqui} />
            <div className="tnv-ptbl-h" style={{ marginTop: 16 }}><Icon i={I.grid} s={14} />{expl ? "Produtos da Explosão" : "Produtos do Pedido"}</div>
            {tabelaProdutos}
          </>)}
          {abas[aba] === "Produtos / Itens" && (
            itens.length ? (
              <><ResumoLoc total={locData?.total || 0} localizacoes={locData?.localizacoes} aqui={aqui} />
              <div className="tnv-ptbl-h"><Icon i={I.grid} s={14} />{expl ? "Produtos da Explosão" : "Produtos do Pedido"}</div>
              {tabelaProdutos}</>
            ) : <div className="tnv-win-vaz">{carregando ? "Carregando itens…" : "Sem itens cadastrados para esta parte."}</div>
          )}
          {abas[aba] === "Costureiras" && livroPartes.map((p) => <CostureirasAba key={p} soRetorno pedidoId={card.pedido_id} parte={p} titulo={livroPartes.length > 1 ? (basePart(p) === "parte-2" ? "Parte 2" : "Parte 1") : undefined} podeEnviar={podeAcao("enviar") || podeAcao("finalizar")} onEnviado={onRecarregar} />)}
          {abas[aba] === "Cronograma" && (
            <div className="tnv-crono">
              <div className="cr"><span className="d tnv-num">{brLong(card.data_pedido)}</span><span className="t">Pedido</span></div>
              <div className="cr"><span className="d tnv-num">{brLong(rom?.data_saida)}</span><span className="t">Saída para a costureira</span></div>
              <div className="cr"><span className="d tnv-num">{card.iniciado_em ? brLong(card.iniciado_em.slice(0, 10)) : "—"}</span><span className="t">Início da costura</span></div>
              <div className="cr"><span className="d tnv-num">{brLong(retorno)}</span><span className="t">Retorno previsto</span></div>
              <div className="cr"><span className="d tnv-num">{brLong(prazoDe(card))}</span><span className="t">Entrega prevista</span></div>
            </div>
          )}
        </div>
        <div className="tnv-win-f">
          <BotaoExcluirPedido card={card} onFeito={() => { onClose(); onRecarregar?.(); }} />
          <span className="sp" />
          {noLivro && doLivro(rom?.pedido_id) ? (<>
            <button className="tnv-b sec" onClick={onClose}><Icon i={I.x} s={13} />Fechar</button>
            {aba !== 3 && <button className="tnv-b pri" onClick={() => setAba(3)}>Registrar retorno</button>}
          </>) : onAcao && podeAcao("enviar") ? (<>
            <button className="tnv-b sec" onClick={onClose}><Icon i={I.x} s={13} />Fechar</button>
            <button className="tnv-b pri" title="Costura concluída: envia para a Revisão." onClick={() => { onAcao(partesDe(card), "enviar"); onClose(); }}><Icon i={I.check} s={14} />Finalizar</button>
          </>) : (
            <button className="tnv-b sec" onClick={onClose}><Icon i={I.x} s={13} />Fechar</button>
          )}
        </div>
        <span className="tnv-win-rez" onMouseDown={(e) => { e.preventDefault(); rez.current = { x: e.clientX, y: e.clientY, w: size.w, h: size.h }; }} />
      </>)}
    </div>
  );
}
