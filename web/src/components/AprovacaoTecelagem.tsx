// ============================================================================
// PCP — APROVAÇÃO TECELAGEM (padrão dos demais setores). Mesma cara da Tecelagem (tabela única,
// abas Todas / Parte 1 / Parte 2 / Reposição, indicadores que filtram, janela interna), mas a
// função do PCP é LIBERAR o pedido para a Tecelagem tecer: no lugar de "Iniciar" fica "Liberar"
// (pede a senha do PCP, regra existente) e NÃO há desmembramento nem pausa.
//
// SÓ APARÊNCIA: reaproveita as regras existentes (cadeado do PCP, função pcp.liberar, senha).
// ============================================================================
import { escrita } from "../../../src/escrita";
import { useEffect, useRef, useState, Fragment, type ReactNode, type CSSProperties } from "react";
import { api, type CardProducao } from "../api";
import { getUser, podeFuncao } from "../auth";
import { basePart, galgaDe, ehRep, ehConsolidada, numCompacto } from "./Quadro";
import { CelulaPecas, SeloNumero, ResumoLoc, LocBadge, temLocalizacoes, type Loc } from "./parcial-visao";
import { BotaoExcluirPedido } from "./BotaoExcluirPedido";
import "../tecelagem-nova.css";
import ClienteNome, { casaCliente, textoCliente } from "./ClienteNome";

const svg = (d: string, o: { fill?: boolean } = {}) => (s: number) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill={o.fill ? "currentColor" : "none"} stroke={o.fill ? "none" : "currentColor"} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    {d.split("|").map((p, i) => <path key={i} d={p} />)}
  </svg>
);
const I = {
  file: svg("M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z|M14 2v6h6|M9 13h6|M9 17h4"),
  search: svg("M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z|M20 20l-3.2-3.2"),
  chevR: svg("M9 6l6 6-6 6"),
  starO: svg("M12 3.3l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8L4.4 9.4l5.8-.8z"),
  starF: svg("M12 3.3l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8L4.4 9.4l5.8-.8z", { fill: true }),
  check: svg("M4 12l5 5L20 6"),
  x: svg("M18 6 6 18|M6 6l12 12"),
  min: svg("M5 12h14"),
  sq: svg("M5 5h14v14H5z"),
  rest: svg("M8 8V5h11v11h-3|M5 8h11v11H5z"),
  grid: svg("M4 6h16M4 12h16M4 18h16"),
  yarn: svg("M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z|M8 5c3 3 3 11 0 14|M16 5c-3 3-3 11 0 14"),
  refresh: svg("M21 12a9 9 0 1 1-2.6-6.4|M21 3v6h-6"),
  maxic: svg("M8 3H5a2 2 0 0 0-2 2v3|M16 3h3a2 2 0 0 1 2 2v3|M8 21H5a2 2 0 0 1-2-2v-3|M16 21h3a2 2 0 0 0 2-2v-3"),
  lock: svg("M5 11h14v10H5z|M8 11V7a4 4 0 0 1 8 0v4"),
  unlock: svg("M5 11h14v10H5z|M8 11V7a4 4 0 0 1 7.5-2"),
  play: svg("M7 4.5v15l12-7.5z", { fill: true }),
};
const Icon = ({ i, s = 16 }: { i: (s: number) => ReactNode; s?: number }) => <>{i(s)}</>;

type ItemRow = { ref: string; desc: string; cor: string; tam: string; qtd: number; loc?: string };
const pad2 = (n: unknown) => { const s = String(Number(n) || 0); return s.length < 2 ? "0" + s : s; };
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
const diasN = (d: string | null): number => { if (!d) return 9999; const h = new Date(); h.setHours(0, 0, 0, 0); const e = new Date(d.slice(0, 10) + "T00:00:00"); const n = Math.round((e.getTime() - h.getTime()) / 86400000); return isNaN(n) ? 9999 : n; };

type Div = "p1" | "p2" | "rep";
const colDe = (c: CardProducao): Div =>
  ehRep(c) ? "rep" : basePart(c.parte) === "parte-2" ? "p2" : basePart(c.parte) === "parte-1" ? "p1" : galgaDe(c) === 7 ? "p2" : "p1";
const parteLabel = (c: CardProducao) => ehRep(c) ? "Reposição" : basePart(c.parte) === "parte-2" ? "Parte 2" : basePart(c.parte) === "parte-unica" ? "Única · Galga " + galgaDe(c) : "Parte 1";

type ColKey = "_exp" | "numero" | "cliente" | "parte" | "pecas" | "entrega" | "dias" | "prioridade" | "situacao" | "acoes";
const COLS: { key: ColKey; label: string; w: number; align: "" | "r" | "c"; sort?: boolean }[] = [
  { key: "_exp", label: "", w: 44, align: "" },
  { key: "numero", label: "Nº / Explosão", w: 110, align: "", sort: true },
  { key: "cliente", label: "Cliente", w: 200, align: "", sort: true },
  { key: "parte", label: "Parte", w: 130, align: "", sort: true },
  { key: "pecas", label: "Peças", w: 84, align: "r", sort: true },
  { key: "entrega", label: "Entrega", w: 108, align: "", sort: true },
  { key: "dias", label: "Dias", w: 62, align: "r", sort: true },
  { key: "prioridade", label: "Prior.", w: 56, align: "c", sort: true },
  { key: "situacao", label: "Situação", w: 190, align: "", sort: true },
  { key: "acoes", label: "Ações", w: 150, align: "r" },
];
const PESOS: Partial<Record<ColKey, number>> = { cliente: 2.6, situacao: 1.4, parte: 0.8, entrega: 0.8, numero: 0.6 };

/* ========================================================================== */
export function PainelAprovacaoTecelagem({ cards, onLiberar, onPrioridade, onRecarregar }: {
  cards: CardProducao[];
  onLiberar: (c: CardProducao) => void; // abre a janela de senha do PCP (regra existente)
  onPrioridade: (c: CardProducao) => void;
  onRecarregar?: () => void;
}) {
  const [busca, setBusca] = useState("");
  const [tab, setTab] = useState<"todas" | Div>("todas");
  const [filtro, setFiltro] = useState<null | "ret" | "lib" | "urg">(null);
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const [janela, setJanela] = useState<CardProducao | null>(null);
  const [sort, setSort] = useState<{ col: ColKey; dir: 1 | -1 }>({ col: "situacao", dir: 1 });
  const [maxi, setMaxi] = useState(false);
  const [colW, setColW] = useState<Partial<Record<ColKey, number>>>({});
  const [avail, setAvail] = useState(0);
  const [prodCache, setProdCache] = useState<Record<string, ItemRow[] | "loading">>({});
  const scrollRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = scrollRef.current; if (!el) return;
    const med = () => setAvail(el.clientWidth);
    med();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(med) : null;
    ro?.observe(el);
    window.addEventListener("resize", med);
    return () => { ro?.disconnect(); window.removeEventListener("resize", med); };
  }, [maxi]);

  const podeLiberar = podeFuncao(getUser(), "pcp.liberar");
  const hoje = new Date().toISOString().slice(0, 10);
  const key = (c: CardProducao) => c.pedido_id + c.parte;
  const retido = (c: CardProducao) => !!c.bloqueado;
  const ehAtrasado = (c: CardProducao) => c.status === "aguardando" && !!prazoDe(c) && (prazoDe(c) as string) < hoje;
  const ehUrgente = (c: CardProducao) => c.status === "aguardando" && (!!c.prioridade || ehAtrasado(c));

  // No PCP interessa o que ainda está na Tecelagem (fila ou produzindo); os já finalizados saem da lista.
  const naTela = cards.filter((c) => c.status === "aguardando" || c.status === "fazendo");
  const daTab = naTela.filter((c) => tab === "todas" || colDe(c) === tab);
  const kpi = {
    todos: daTab.length,
    ret: daTab.filter(retido).length,
    lib: daTab.filter((c) => !retido(c)).length,
    urg: daTab.filter(ehUrgente).length,
  };
  const divCount = (k: "todas" | Div) => naTela.filter((c) => k === "todas" || colDe(c) === k).length;

  const q = busca.trim().toLowerCase();
  const matchBusca = (c: CardProducao) => !q || (c.numero_erp || "").toLowerCase().includes(q) || (c.codigo_pai || "").toLowerCase().includes(q) || casaCliente(c, q) || (c.codigo_terceiro || "").toLowerCase().includes(q);
  let linhas = daTab.filter(matchBusca);
  if (filtro === "ret") linhas = linhas.filter(retido);
  else if (filtro === "lib") linhas = linhas.filter((c) => !retido(c));
  else if (filtro === "urg") linhas = linhas.filter(ehUrgente);
  const sortVal = (c: CardProducao): string | number => {
    switch (sort.col) {
      case "numero": return c.codigo_pai || c.numero_erp || "";
      case "cliente": return c.cliente_nome || "";
      case "parte": return colDe(c);
      case "pecas": return Number(c.pecas) || 0;
      case "entrega": return prazoDe(c) || "9999-99-99";
      case "dias": return diasN(prazoDe(c));
      case "prioridade": return c.prioridade ? 1 : 0;
      case "situacao": return retido(c) ? 0 : 1; // retidos (a liberar) primeiro
      default: return "";
    }
  };
  linhas = linhas.slice().sort((a, b) => { const x = sortVal(a), y = sortVal(b); return x < y ? -sort.dir : x > y ? sort.dir : (prazoDe(a) || "9").localeCompare(prazoDe(b) || "9"); });
  const totalPecas = linhas.reduce((s, c) => s + (Number(c.pecas) || 0), 0);

  const vcols = COLS.filter((c) => !(tab !== "todas" && c.key === "parte"));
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
    api.detalheProducao(c.pedido_id, c.parte).then((d) => {
      const flat: ItemRow[] = (d.blocos || []).flatMap((b) => (b.sizes || []).map((s) => ({ ref: (s.cod || b.rotRef || b.ref || "—") + (s.conferir ? " (conferir)" : ""), desc: b.modelo || b.comp || "—", cor: b.cor || "—", tam: s.tamanho || "—", qtd: s.qtd })));
      setProdCache((p) => ({ ...p, [k]: flat }));
    }).catch(() => setProdCache((p) => ({ ...p, [k]: [] })));
  }

  function situCel(c: CardProducao) {
    if (retido(c)) return <span className="tnv-sit wait"><Icon i={I.lock} s={12} />Retido — aguardando liberação</span>;
    if (c.status === "fazendo") return <span className="tnv-sit prod"><Icon i={I.play} s={11} />Tecendo</span>;
    return <span className="tnv-sit tec"><Icon i={I.check} s={12} />Liberado para tecer</span>;
  }
  function acoesCel(c: CardProducao) {
    return <div className="tnv-acts"><span className="tnv-slot" />{retido(c) && podeLiberar ? <button className="tnv-ab pri" title="Liberar o pedido para a Tecelagem (pede a senha)" onClick={() => onLiberar(c)}><Icon i={I.unlock} s={13} />Liberar</button> : <span className="tnv-slot" />}</div>;
  }

  function linhaCells(c: CardProducao) {
    const dd = diasRest(prazoDe(c));
    const expl = ehConsolidada(c) || !!c.codigo_pai;
    const cell: Record<ColKey, ReactNode> = {
      _exp: <td className="tnv-ce"><span className="tnv-xp" onClick={(e) => { e.stopPropagation(); abrirDetalhe(c); }} title="ver produtos"><Icon i={I.chevR} s={14} /></span></td>,
      numero: <td><span className="tnv-cnum tnv-num">{expl ? <span className="tnv-expl">{("Explosão " + (c.codigo_pai || "")).trim()}</span> : numCompacto(c)}<SeloNumero card={c} /></span></td>,
      cliente: <td><span className="tnv-cli-row"><span className="tnv-cli" title={textoCliente(c)}><ClienteNome c={c} />{basePart(c.parte) === "parte-unica" && !ehRep(c) && <span className="tnv-uni">ÚNICA</span>}</span></span></td>,
      parte: <td><span className="tnv-parte">{parteLabel(c)}</span></td>,
      pecas: <td><CelulaPecas card={c} /></td>,
      entrega: <td><span className="tnv-dt tnv-num">{brLong(prazoDe(c))}</span></td>,
      dias: <td><span className={"tnv-dias " + dd.cls}>{dd.txt}</span></td>,
      prioridade: <td><div className="tnv-cpri"><button className={"tnv-star" + (c.prioridade ? " on" : "")} title="prioridade" onClick={(e) => { e.stopPropagation(); onPrioridade(c); }}><Icon i={c.prioridade ? I.starF : I.starO} s={16} /></button></div></td>,
      situacao: <td>{situCel(c)}</td>,
      acoes: <td onClick={(e) => e.stopPropagation()}>{acoesCel(c)}</td>,
    };
    return vcols.map((col) => <Fragment key={col.key}>{cell[col.key]}</Fragment>);
  }

  const abas: ["todas" | Div, string][] = [["todas", "Todas"], ["p1", "Parte 1"], ["p2", "Parte 2"], ["rep", "Reposição"]];

  return (
    <div className={"tnv tnv-app" + (maxi ? " tnv-max" : "")}>
      <div className="tnv-faixa">
        <span className="tnv-fic"><Icon i={I.unlock} s={20} /></span>
        <h1>Aprovação Tecelagem</h1>
        <span className="tnv-fsp" />
      </div>

      <div className="tnv-tools">
        <label className="tnv-search"><Icon i={I.search} s={16} /><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar pedido, código pai, terceiro ou cliente…" /></label>
        <button className="tnv-tbtn ic" onClick={() => onRecarregar?.()} title="Atualizar"><Icon i={I.refresh} s={15} />Atualizar</button>
        <button className={"tnv-tbtn ic" + (maxi ? " on" : "")} onClick={() => setMaxi((v) => !v)} title="Maximizar área de trabalho"><Icon i={I.maxic} s={15} />Maximizar</button>
      </div>

      <div className="tnv-dtabs-wrap">
        <div className="tnv-dtabs">
          {abas.map(([k, nm]) => (
            <button key={k} className={"tnv-dtab" + (tab === k ? " on" : "")} onClick={() => { setTab(k); setFiltro(null); }}>
              <span className="main"><span className="nm">{nm}</span></span>
              <span className="ct">{divCount(k)}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="tnv-kstrip">
        {([["todos", "Todos", kpi.todos, ""], ["ret", "Retidos no PCP", kpi.ret, "orange"], ["lib", "Liberados", kpi.lib, "teal"], ["urg", "Urgentes", kpi.urg, "red"]] as const).map(([k, nm, val, cor]) => {
          const on = (k === "todos" && !filtro) || filtro === k;
          return <button key={k} className={"tnv-ki" + (on ? " on" : "")} onClick={() => setFiltro(k === "todos" ? null : (filtro === k ? null : (k as "ret" | "lib" | "urg")))}><span className={"kn " + cor}>{val}</span><span className="kl">{nm}</span></button>;
        })}
      </div>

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
                const side = retido(c) ? " s-ret" : ehAtrasado(c) ? " s-late" : ehUrgente(c) ? " s-urg" : c.status === "fazendo" ? " s-run" : "";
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
      </div>

      {janela && <JanelaPedido card={janela} podeLiberar={podeLiberar} onLiberar={(c) => { setJanela(null); onLiberar(c); }} onClose={() => setJanela(null)} onRecarregar={onRecarregar} />}
    </div>
  );
}

/* ── JANELA INTERNA: arrastável, redimensionável, não escurece o fundo ─────── */
function JanelaPedido({ card, podeLiberar, onLiberar, onClose, onRecarregar }: { card: CardProducao; podeLiberar: boolean; onLiberar: (c: CardProducao) => void; onClose: () => void; onRecarregar?: () => void }) {
  const expl = ehConsolidada(card) || !!card.codigo_pai;
  const abas = expl ? ["Dados Gerais", "Pedidos Reunidos", "Produtos / Itens"] : ["Dados Gerais", "Produtos / Itens"];
  const [aba, setAba] = useState(0);
  const [max, setMax] = useState(false);
  const [min, setMin] = useState(false);
  const [pos, setPos] = useState({ x: Math.max(40, (typeof window !== "undefined" ? window.innerWidth : 1280) / 2 - 420), y: 150 });
  const [size, setSize] = useState({ w: 840, h: 520 });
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
    api.detalheProducao(card.pedido_id, card.parte)
      .then((d) => {
        if (!vivo) return;
        const flat: ItemRow[] = (d.blocos || []).flatMap((b) => (b.sizes || []).map((s) => ({ ref: (s.cod || b.rotRef || b.ref || "—") + (s.conferir ? " (conferir)" : ""), desc: b.modelo || b.comp || "—", cor: b.cor || "—", tam: s.tamanho || "—", qtd: s.qtd, loc: s.localizacao || b.localizacao })));
        setItens(flat);
        setLocData((d.localizacoes && d.localizacoes.length)
          ? { aqui: String(d.aqui || card.setor || "tecelagem"), localizacoes: d.localizacoes as Loc[], total: Number(d.pecas_total) || flat.reduce((s, x) => s + x.qtd, 0) }
          : null);
      })
      .catch(() => { if (vivo) { setItens([]); setLocData(null); } })
      .finally(() => { if (vivo) setCarregando(false); });
    return () => { vivo = false; };
  }, [card.pedido_id, card.parte]);

  const n = expl ? "Explosão " + (card.codigo_pai || "") : numCompacto(card);
  const ret = !!card.bloqueado;
  const situ = ret ? { t: "Retido — aguardando liberação", c: "lock" } : card.status === "fazendo" ? { t: "Tecendo", c: "prod" } : { t: "Liberado para tecer", c: "tec" };
  const reunidos = (card.numero_erp || "").split(",").map((s) => s.trim()).filter(Boolean);
  const aqui = locData?.aqui || String(card.setor || "tecelagem");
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

  return (
    <div className="tnv-win" style={style} onMouseDown={(e) => e.stopPropagation()}>
      <div className="tnv-win-t" onMouseDown={(e) => { if (!max) drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y }; }}>
        <span className="ic"><Icon i={I.file} s={16} /></span>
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
              <div className="f"><span className="k">Parte:</span><span className="v">{parteLabel(card)}</span></div>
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
        </div>
        <div className="tnv-win-f">
          <BotaoExcluirPedido card={card} onFeito={() => { onClose(); onRecarregar?.(); }} />
          <span className="sp" />
          <button className="tnv-b sec" onClick={onClose}><Icon i={I.x} s={13} />Fechar</button>
          {ret && podeLiberar && <button className="tnv-b pri" title="Liberar o pedido para a Tecelagem (pede a senha)" onClick={() => onLiberar(card)}><Icon i={I.unlock} s={13} />Liberar</button>}
        </div>
        <span className="tnv-win-rez" onMouseDown={(e) => { e.preventDefault(); rez.current = { x: e.clientX, y: e.clientY, w: size.w, h: size.h }; }} />
      </>)}
    </div>
  );
}
