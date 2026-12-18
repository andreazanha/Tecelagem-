// ============================================================================
// Separação Pronta Entrega (setor "estoque") — VISUAL OFICIAL (padrão dos demais setores).
// Tabela única, abas (Todas / Entrada no Estoque / Pronta Entrega / Pedidos Mistos), os 5
// indicadores de sempre no formato compacto, janela interna do pedido e a entrada de reposição
// (o que digitar no Syntech) dentro da linha expandida.
//
// SÓ APARÊNCIA: mesmas ações e regras de antes (Separado → Revisão com bipagem, Desfazer, Entrada
// feita, Avisar WhatsApp). Não toca em estoque, reservas, leitura de códigos nem no Syntech.
// ============================================================================
import { escrita } from "../../../src/escrita";
import { useEffect, useRef, useState, Fragment, type ReactNode, type CSSProperties } from "react";
import { api, type CardProducao, type PreparaEntradaOp } from "../api";
import { dialog } from "../ds/dialog";
import { TrocarItem } from "./TrocarItem";
import { getUser, podeTrocarItem } from "../auth";
import {
  type Acao, type QuadroCfg, podeAcao,
  basePart, ehRep, ehConsolidada,
} from "./Quadro";
import { CelulaPecas, ResumoLoc, LocBadge, temLocalizacoes, type Loc } from "./parcial-visao";
import { ConferenciaBipagemModal } from "./ConferenciaExpedicaoModal";
import { JanelaLiberar } from "../ds/JanelaLiberar";
import { BotaoExcluirPedido } from "./BotaoExcluirPedido";
import "../tecelagem-nova.css";
import ClienteNome, { casaCliente, textoCliente, partesCliente } from "./ClienteNome";
import HistoricoPedido from "./HistoricoPedido";

/* ── ícones (estilo Lucide; stroke 2, 24×24) ─────────────────────────────── */
const svg = (d: string, o: { fill?: boolean } = {}) => (s: number) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill={o.fill ? "currentColor" : "none"} stroke={o.fill ? "none" : "currentColor"} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    {d.split("|").map((p, i) => <path key={i} d={p} />)}
  </svg>
);
const I = {
  file: svg("M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z|M14 2v6h6|M9 13h6|M9 17h4"),
  search: svg("M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z|M20 20l-3.2-3.2"),
  chevR: svg("M9 6l6 6-6 6"),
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
  box: svg("M21 8 12 3 3 8v8l9 5 9-5z|M3 8l9 5 9-5|M12 13v8"),
  msg: svg("M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"),
  undo: svg("M9 14 4 9l5-5|M4 9h11a5 5 0 0 1 0 10h-1"),
  clock: svg("M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z|M12 7v5l3 2"),
};
const Icon = ({ i, s = 16 }: { i: (s: number) => ReactNode; s?: number }) => <>{i(s)}</>;

type ItemRow = { ref: string; desc: string; cor: string; tam: string; qtd: number; loc?: string };
type Lanc = { pedido_id: string; lancamento_id: string; pc: string; status: string };
const pad2 = (n: unknown) => { const s = String(Number(n) || 0); return s.length < 2 ? "0" + s : s; };
const prazoDe = (c: CardProducao) => c.data_entrega || null;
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
// Número do card: desmembrado → número original (op); explosão inteira → código pai ou "1º +N".
const numDe = (c: CardProducao) => {
  if (c.op && String(c.op).trim()) return String(c.op).trim();
  const ne = (c.numero_erp || "").trim();
  if (ne.includes(",")) {
    const parts = ne.split(",").map((x) => x.trim()).filter(Boolean);
    return c.codigo_pai || `${parts[0]} +${parts.length - 1}`;
  }
  return ne || c.codigo_pai || c.pedido_id.slice(0, 6);
};
const STATUS_LOTE: Record<string, string> = {
  aguardando_integracao: "aguardando envio ao Syntech",
  aguardando_recebimento: "aguardando recebimento",
  entrada_confirmada: "entrada confirmada",
};

/* ── classificação (mesmas regras do painel anterior) ────────────────────── */
type Cat = "ent" | "pe" | "mix";
const catDe = (c: CardProducao): Cat => (ehRep(c) ? "ent" : c.status === "pronto" && c.tem_producao ? "mix" : "pe");
const CAT_NOME: Record<Cat, string> = { ent: "Reposição", pe: "Pronta entrega", mix: "Pedido misto" };

type ColKey = "_exp" | "numero" | "cliente" | "tipo" | "pecas" | "entrega" | "resp" | "situacao" | "acoes";
const COLS: { key: ColKey; label: string; w: number; align: "" | "r" | "c" }[] = [
  { key: "_exp", label: "", w: 44, align: "" },
  { key: "numero", label: "Pedido / OP", w: 150, align: "" },
  { key: "cliente", label: "Cliente", w: 190, align: "" },
  { key: "tipo", label: "Tipo", w: 130, align: "" },
  { key: "pecas", label: "Peças", w: 84, align: "r" },
  { key: "entrega", label: "Entrega", w: 108, align: "" },
  { key: "resp", label: "Responsável", w: 130, align: "" },
  { key: "situacao", label: "Situação", w: 230, align: "" },
  { key: "acoes", label: "Ações", w: 270, align: "r" },
];
const PESOS: Partial<Record<ColKey, number>> = { cliente: 2.6, situacao: 1.4, resp: 1, tipo: 0.8 };

/* ========================================================================== */
export function PainelSeparacaoNova({ cfg, cards, onAcao, onRecarregar, onWhatsApp }: {
  cfg: QuadroCfg;
  cards: CardProducao[];
  onAbrir?: (c: CardProducao) => void;
  onAcao: (cards: CardProducao[], acao: Acao) => void;
  onRecarregar: () => void;
  onWhatsApp: () => void; // abre a janela do WhatsApp de estoque
}) {
  const [busca, setBusca] = useState("");
  const [tab, setTab] = useState<"todas" | Cat>("todas");
  const [filtro, setFiltro] = useState<null | "aguardando" | "fazendo" | "pronto">(null);
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const [janela, setJanela] = useState<CardProducao | null>(null);
  const [sep, setSep] = useState<CardProducao | null>(null); // Separação por bipagem (celular)
  const [liberarCard, setLiberarCard] = useState<CardProducao | null>(null); // cadeado do PCP: libera o pedido
  const [maxi, setMaxi] = useState(false);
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

  // ENTRADA NO SYNTECH (reposição): a cola do que digitar vem da lista "Preparar Entrada", ligada ao card pelo
  // pedido. Reposição já lançada em lote mostra o nº do Pedido de Compra do Syntech.
  const [entradas, setEntradas] = useState<Map<string, PreparaEntradaOp>>(new Map());
  const [lancados, setLancados] = useState<Map<string, Lanc>>(new Map());
  const [entCarregada, setEntCarregada] = useState(false); // distingue "ainda carregando" de "não tem ordem"
  const [ocupEnt, setOcupEnt] = useState("");
  const [ocupWpp, setOcupWpp] = useState("");
  const carregarEntradas = () => api.prepararEntrada().then((r) => {
    const m = new Map<string, PreparaEntradaOp>();
    for (const o of r.ops || []) if (o.pedido_id) m.set(o.pedido_id, o);
    setEntradas(m);
    const l = new Map<string, Lanc>();
    for (const x of r.lancados || []) if (x.pedido_id && !l.has(x.pedido_id)) l.set(x.pedido_id, x);
    setLancados(l);
  }).catch(() => {}).finally(() => setEntCarregada(true));
  useEffect(() => { carregarEntradas(); /* eslint-disable-next-line */ }, [cards.length]);

  async function entradaFeita(op: PreparaEntradaOp) {
    const ok = await dialog.confirmar({
      titulo: "Confirmar a entrada no Syntech?",
      texto: `Confirme que você JÁ DEU ENTRADA desta ordem no Syntech: ${op.modelo} — ${op.qtd} un. Isso tira o card da lista; o saldo volta do Syntech automaticamente.`,
      okLabel: "Entrada feita",
    });
    if (!ok) return;
    setOcupEnt(op.id);
    try { const r = await api.prepararEntradaFeita(op.id); if (r.error) throw new Error(r.error); carregarEntradas(); onRecarregar(); }
    catch (e) { dialog.erro("Não consegui concluir a entrada.", (e as Error).message); }
    finally { setOcupEnt(""); }
  }
  // Manda no WhatsApp (números de estoque) o aviso pra concluir a entrada no Syntech dessa ordem.
  async function avisarWpp(op: PreparaEntradaOp) {
    setOcupWpp(op.id);
    try {
      const r = await api.avisarEntradaWpp(op.id);
      if (r.error) { dialog.erro(r.msg || r.error); return; }
      if (r.enviados) dialog.sucesso(`Aviso enviado no WhatsApp (${r.enviados} número).`);
      else dialog.avisar("Não consegui enviar.", "Confira o número em WhatsApp de estoque e se o WhatsApp (Z-API) está ligado.");
    } catch (e) { dialog.erro("Não consegui enviar.", (e as Error).message); }
    finally { setOcupWpp(""); }
  }
  async function desfazer(c: CardProducao) {
    if (!(await dialog.confirmar({ titulo: "Desfazer este pedido?", texto: "Ele volta pra “A conferir” em Pedidos Syntech. Só dá antes de alguém começar a separar/tecer de verdade.", okLabel: "Desfazer", perigo: true }))) return;
    try { const r = await api.erpDesfazerExplosao(c.pedido_id); if (r.ok) onRecarregar(); else dialog.erro("Não consegui desfazer."); }
    catch { dialog.erro("Não consegui desfazer.", "Talvez já tenham começado — aí não dá pra desfazer."); }
  }

  const hoje = new Date().toISOString().slice(0, 10);
  const key = (c: CardProducao) => c.pedido_id + c.parte;
  // Fila OPERACIONAL: tira reposição com ENTRADA CONFIRMADA (fica no histórico do lote, não some do banco).
  const confirmada = (c: CardProducao) => lancados.get(c.pedido_id)?.status === "entrada_confirmada";
  const naTela = cards.filter((c) => c.status !== "enviado" && !confirmada(c));
  const daTab = naTela.filter((c) => tab === "todas" || catDe(c) === tab);
  const ehAtrasado = (c: CardProducao) => !!prazoDe(c) && (prazoDe(c) as string) < hoje;

  // Os 5 indicadores de sempre (mesmas contas do cabeçalho anterior).
  // Contam a MESMA lista das abas (fila operacional da aba atual). Reposição não entra nos 3 de situação — ela é
  // contada na aba "Entrada no Estoque" (antes ela inflava "Pronta entrega", pois toda reposição pronta tem status pronto).
  const pedidosTab = daTab.filter((c) => !ehRep(c));
  const noPrazo = daTab.filter((c) => !c.data_entrega || c.data_entrega >= hoje).length;
  const pct = daTab.length ? Math.round((noPrazo / daTab.length) * 100) : 100;
  const kpi = {
    aguardando: pedidosTab.filter((c) => c.status === "aguardando").length,
    fazendo: pedidosTab.filter((c) => c.status === "fazendo").length,
    pronto: pedidosTab.filter((c) => c.status === "pronto").length,
    estoquistas: new Set(daTab.filter((c) => c.status === "fazendo").map((c) => c.operador).filter(Boolean)).size,
  };

  const q = busca.trim().toLowerCase();
  const matchBusca = (c: CardProducao) => !q || (c.numero_erp || "").toLowerCase().includes(q) || (c.codigo_pai || "").toLowerCase().includes(q) || casaCliente(c, q) || (c.codigo_terceiro || "").toLowerCase().includes(q) || (lancados.get(c.pedido_id)?.pc || "") === q;
  let linhas = daTab.filter(matchBusca);
  if (filtro) linhas = linhas.filter((c) => !ehRep(c) && c.status === filtro);
  linhas = linhas.slice().sort((a, b) => (prazoDe(a) || "9999-99-99").localeCompare(prazoDe(b) || "9999-99-99") || numDe(a).localeCompare(numDe(b)));
  const totalPecas = linhas.reduce((s, c) => s + (Number(c.pecas) || 0), 0);

  const vcols = COLS;
  const w: Record<string, number> = {}; let baseSum = 0;
  vcols.forEach((c) => { w[c.key] = c.w; baseSum += w[c.key]; });
  if (avail > baseSum + 1) {
    const ex = avail - baseSum; let totP = 0;
    vcols.forEach((c) => { if (PESOS[c.key]) totP += PESOS[c.key] as number; });
    let dado = 0;
    vcols.forEach((c) => { if (PESOS[c.key]) { const add = Math.floor(ex * (PESOS[c.key] as number) / totP); w[c.key] += add; dado += add; } });
    w.cliente += (ex - dado);
  }
  let totalW = 0; vcols.forEach((c) => totalW += w[c.key]);

  function abrirDetalhe(c: CardProducao) {
    const k = key(c);
    const estava = abertos.has(k);
    setAbertos((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
    if (estava || catDe(c) === "ent" || prodCache[k]) return; // reposição já mostra "o que digitar"
    setProdCache((p) => ({ ...p, [k]: "loading" }));
    api.detalheProducao(c.pedido_id, c.parte).then((d) => {
      const flat: ItemRow[] = (d.blocos || []).flatMap((b) => (b.sizes || []).map((s) => ({ ref: (s.cod || b.rotRef || b.ref || "—") + (s.conferir ? " (conferir)" : ""), desc: b.modelo || b.comp || "—", cor: b.cor || "—", tam: s.tamanho || "—", qtd: s.qtd })));
      setProdCache((p) => ({ ...p, [k]: flat }));
    }).catch(() => setProdCache((p) => ({ ...p, [k]: [] })));
  }

  function numeroCel(c: CardProducao) {
    const l = lancados.get(c.pedido_id);
    const expl = ehConsolidada(c) || !!c.codigo_pai;
    return (
      <span className="tnv-cnum tnv-num">
        {expl && !c.op ? <span className="tnv-expl"><Icon i={I.split} s={11} />{("Explosão " + (c.codigo_pai || "")).trim()}</span> : numDe(c)}
        {catDe(c) === "ent" && l?.pc ? <span className="tnv-pc" title="Pedido de compra no Syntech">PC {l.pc}</span> : null}
      </span>
    );
  }
  function situCel(c: CardProducao) {
    const cat = catDe(c);
    if (cat === "ent") {
      const op = entradas.get(c.pedido_id);
      const l = lancados.get(c.pedido_id);
      if (op) return op.pronta ? <span className="tnv-sit prod"><Icon i={I.check} s={12} />Pronta para dar entrada</span> : op.em_producao ? <span className="tnv-sit wait"><Icon i={I.clock} s={12} />Em produção</span> : <span className="tnv-sit lib"><span className="tnv-dotc" />Aguardando entrada</span>;
      if (l) {
        const nome = STATUS_LOTE[l.status] || "lançada em lote";
        // Verde + check SÓ para entrada confirmada; "aguardando recebimento" é laranja, sem símbolo de confirmação.
        if (l.status === "entrada_confirmada") return <span className="tnv-sit prod"><Icon i={I.check} s={12} />Entrada confirmada{l.pc ? ` · PC ${l.pc}` : ""}</span>;
        return <span className="tnv-sit wait">{l.pc ? `PC ${l.pc} · ` : ""}{nome.charAt(0).toUpperCase() + nome.slice(1)}</span>;
      }
      if (!entCarregada) return <span className="tnv-sit wait">Consultando a ordem…</span>;
      return <span className="tnv-sit wait">Sem ordem de entrada pendente</span>;
    }
    if (c.bloqueado) return <span className="tnv-sit wait" title="O PCP precisa liberar este pedido (cadeado) antes de separar"><Icon i={I.clock} s={12} />Retido no PCP — aguardando liberação</span>;
    if (cat === "mix") return <span className="tnv-sit wait"><Icon i={I.clock} s={12} />Separado — aguarda a produção</span>;
    if (c.status === "fazendo") return <span className="tnv-sit prod"><Icon i={I.box} s={12} />Separando</span>;
    if (c.status === "pronto") return <span className="tnv-sit lib"><span className="tnv-dotc" />Separado — pronto para a Revisão</span>;
    return <span className="tnv-sit lib"><span className="tnv-dotc" />Aguardando separação</span>;
  }
  function acoesCel(c: CardProducao) {
    const cat = catDe(c);
    let left: ReactNode = null, right: ReactNode = null;
    if (cat === "ent") {
      const op = entradas.get(c.pedido_id);
      if (op) {
        left = <button className="tnv-ab sec" disabled={!op.pronta || ocupWpp === op.id} title="Avisar no WhatsApp pra dar entrada no Syntech" onClick={() => avisarWpp(op)}>{ocupWpp === op.id ? "…" : "Avisar WhatsApp"}</button>;
        right = <button className="tnv-ab pri" disabled={!op.pronta || ocupEnt === op.id} title="Você já deu entrada no Syntech" onClick={() => entradaFeita(op)}>{ocupEnt === op.id ? "…" : "Entrada feita"}</button>;
      }
    } else {
      left = <button className="tnv-ab sec" title="Desfazer — o pedido volta pra A conferir (só antes de começar a separar/tecer)" onClick={() => desfazer(c)}>Desfazer</button>;
      if (c.bloqueado) right = <button className="tnv-ab pri" title="Pedido retido no PCP (cadeado): escolha quem libera e confirme com a senha" onClick={() => setLiberarCard(c)}>Liberar pedido</button>;
      else if (podeAcao("enviar")) right = <button className="tnv-ab pri" title="Bipar os itens de estoque (celular) antes de mandar p/ Revisão" onClick={() => setSep(c)}>Separado → Revisão</button>;
    }
    return <div className="tnv-acts">{left || <span className="tnv-slot" />}{right}</div>;
  }

  function linhaCells(c: CardProducao) {
    const dd = diasRest(prazoDe(c));
    const cell: Record<ColKey, ReactNode> = {
      _exp: <td className="tnv-ce"><span className="tnv-xp" onClick={(e) => { e.stopPropagation(); abrirDetalhe(c); }} title="ver itens"><Icon i={I.chevR} s={14} /></span></td>,
      numero: <td>{numeroCel(c)}</td>,
      cliente: <td><span className="tnv-cli-row"><span className="tnv-cli" title={textoCliente(c)}><ClienteNome c={c} /></span></span></td>,
      tipo: <td><span className="tnv-parte">{CAT_NOME[catDe(c)]}</span></td>,
      pecas: <td><CelulaPecas card={c} /></td>,
      entrega: <td><span className={"tnv-dt tnv-num" + (ehAtrasado(c) ? " tnv-late" : "")} title={dd.txt}>{brLong(prazoDe(c))}</span></td>,
      resp: <td><span className="tnv-parte">{(c.operador || "").trim() || "—"}</span></td>,
      situacao: <td>{situCel(c)}</td>,
      acoes: <td onClick={(e) => e.stopPropagation()}>{acoesCel(c)}</td>,
    };
    return vcols.map((col) => <Fragment key={col.key}>{cell[col.key]}</Fragment>);
  }

  const cont = (k: Cat) => naTela.filter((c) => catDe(c) === k).length;
  const abas: ["todas" | Cat, string, number][] = [
    ["todas", "Todas", naTela.length],
    ["ent", "Entrada no Estoque", cont("ent")],
    ["pe", "Pronta Entrega", cont("pe")],
    ["mix", "Pedidos Mistos", cont("mix")],
  ];

  return (
    <div className={"tnv tnv-app" + (maxi ? " tnv-max" : "")}>
      <div className="tnv-faixa">
        <span className="tnv-fic"><Icon i={I.box} s={20} /></span>
        <h1>{cfg.titulo || "Separação Pronta Entrega"}</h1>
        <span className="tnv-fsp" />
      </div>

      <div className="tnv-tools">
        <label className="tnv-search"><Icon i={I.search} s={16} /><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar pedido, OP, cliente ou nº do PC…" /></label>
        <button className="tnv-tbtn ic" onClick={onWhatsApp} title="Número que recebe o aviso de entrada no estoque"><Icon i={I.msg} s={15} />WhatsApp de estoque</button>
        <button className="tnv-tbtn ic" onClick={() => onRecarregar()} title="Atualizar"><Icon i={I.refresh} s={15} />Atualizar</button>
        <button className={"tnv-tbtn ic" + (maxi ? " on" : "")} onClick={() => setMaxi((v) => !v)} title="Maximizar área de trabalho"><Icon i={I.maxic} s={15} />Maximizar</button>
      </div>

      <div className="tnv-dtabs-wrap">
        <div className="tnv-dtabs">
          {abas.map(([k, nm, ct]) => (
            <button key={k} className={"tnv-dtab" + (tab === k ? " on" : "")} onClick={() => { setTab(k); setFiltro(null); }}>
              <span className="main"><span className="nm">{nm}</span></span>
              <span className="ct">{ct}</span>
            </button>
          ))}
        </div>
      </div>

      {/* os 5 indicadores de sempre */}
      <div className="tnv-kstrip">
        <button className={"tnv-ki" + (filtro === "aguardando" ? " on" : "")} onClick={() => setFiltro(filtro === "aguardando" ? null : "aguardando")}><span className="kn blue">{kpi.aguardando}</span><span className="kl">{cfg.statFila || "Entrada"}</span></button>
        <button className={"tnv-ki" + (filtro === "fazendo" ? " on" : "")} onClick={() => setFiltro(filtro === "fazendo" ? null : "fazendo")}><span className="kn green">{kpi.fazendo}</span><span className="kl">{cfg.statFazendo || "Em separação"}</span></button>
        <button className={"tnv-ki" + (filtro === "pronto" ? " on" : "")} onClick={() => setFiltro(filtro === "pronto" ? null : "pronto")}><span className="kn teal">{kpi.pronto}</span><span className="kl">{cfg.statPronto || "Pronta entrega"}</span></button>
        <div className="tnv-ki static"><span className="kn">{pct}%</span><span className="kl">No prazo</span></div>
        <div className="tnv-ki static"><span className="kn">{kpi.estoquistas} / {cfg.recursoTotal}</span><span className="kl">{cfg.statRecursoLabel || "Estoquistas"}</span></div>
      </div>

      <div className="tnv-tblbox">
        <div className="tnv-scroll" ref={scrollRef}>
          <table className="tnv-grid tnv-wide" style={{ width: totalW + "px" }}>
            <colgroup>{vcols.map((c) => <col key={c.key} style={{ width: w[c.key] + "px" }} />)}</colgroup>
            <thead>
              <tr>
                {vcols.map((c) => (
                  <th key={c.key} className={c.align === "r" ? "r" : c.align === "c" ? "c" : ""}>
                    <div className="thin">{c.label}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {linhas.length ? linhas.map((c, i) => {
                const k = key(c); const open = abertos.has(k);
                const cat = catDe(c);
                const op = entradas.get(c.pedido_id);
                const prods = prodCache[k] || [];
                const side = ehAtrasado(c) ? " s-late" : c.status === "fazendo" ? " s-run" : "";
                return (
                  <Fragment key={k}>
                    <tr className={(i % 2 ? "alt" : "") + side + (open ? " open" : "")} onClick={() => setJanela(c)} title="clique p/ abrir o pedido">
                      {linhaCells(c)}
                    </tr>
                    {open && (
                      <tr className="tnv-det"><td colSpan={vcols.length}><div className="tnv-det-in">
                        {cat === "ent" ? (<>
                          <h5>Digite no Syntech</h5>
                          {op ? (
                            <div className="tnv-ptbl2"><div className="ph"><span>Ref.</span><span>Produto</span><span>Cor</span><span>Tamanho (código)</span><span className="r">Qtde</span></div>
                              {op.itens.map((it, j) => <div key={j} className={"pr" + (j % 2 ? " alt" : "")}><span className="ref tnv-num">{it.ref}</span><span>{escrita(it.produto)}</span><span>{escrita(it.cor) || "—"}</span><span className="tnv-num">{it.tamanho || "—"}</span><span className="r tnv-num">{it.qtd}</span></div>)}
                            </div>
                          ) : <div className="tnv-det-vaz">{!entCarregada ? "Consultando a ordem de entrada…" : lancados.get(c.pedido_id) ? "Esta reposição já foi lançada em lote: acompanhe pelo nº do Pedido de Compra." : "Não há ordem de entrada pendente para esta reposição."}</div>}
                        </>) : (<>
                          <h5>Produtos</h5>
                          {prods === "loading" ? <div className="tnv-det-vaz">Carregando itens…</div> : (prods as ItemRow[]).length ? (
                            <div className="tnv-ptbl2"><div className="ph"><span>Ref.</span><span>Produto</span><span>Cor</span><span>Tamanho</span><span className="r">Qtde</span></div>
                              {(prods as ItemRow[]).map((it, j) => <div key={j} className={"pr" + (j % 2 ? " alt" : "")}><span className="ref tnv-num">{it.ref}</span><span>{escrita(it.desc)}</span><span><span className="tnv-sw" style={{ background: "#cbd2dc" }} />{escrita(it.cor)}</span><span className="tnv-num">{it.tam}</span><span className="r tnv-num">{it.qtd}</span></div>)}
                            </div>
                          ) : <div className="tnv-det-vaz">Clique na linha para abrir a janela do pedido e ver os itens.</div>}
                        </>)}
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

      {liberarCard && <JanelaLiberar card={liberarCard} onFechar={() => setLiberarCard(null)} onFeito={() => { setLiberarCard(null); onRecarregar(); }} />}
      {janela && <JanelaPedido card={janela} lanc={lancados.get(janela.pedido_id) || null} onSeparar={(c) => { setJanela(null); setSep(c); }} onClose={() => setJanela(null)} onRecarregar={onRecarregar} />}
      {sep && (
        <ConferenciaBipagemModal
          pedidoId={sep.pedido_id}
          cliente={partesCliente(sep).razao || partesCliente(sep).fantasia}
          fantasia={partesCliente(sep).razao ? partesCliente(sep).fantasia : ""}
          info={{ cnpj: sep.cliente_doc }}
          codigoPedido={numDe(sep)}
          fase="separacao"
          onFechar={() => setSep(null)}
          onConcluir={() => { const c = sep; setSep(null); onAcao([c], "enviar"); }}
        />
      )}
    </div>
  );
}

/* ── JANELA INTERNA: arrastável, redimensionável, não escurece o fundo ─────── */
function JanelaPedido({ card, lanc, onSeparar, onClose, onRecarregar }: { card: CardProducao; lanc: Lanc | null; onSeparar: (c: CardProducao) => void; onClose: () => void; onRecarregar?: () => void }) {
  const expl = ehConsolidada(card) || !!card.codigo_pai;
  const abas = ["Dados Gerais", "Produtos / Itens", "Histórico"];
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
  const [recItens, setRecItens] = useState(0);
  const [locData, setLocData] = useState<{ aqui: string; localizacoes: Loc[]; total: number } | null>(null);
  useEffect(() => {
    let vivo = true; setCarregando(true);
    api.detalheProducao(card.pedido_id, card.parte)
      .then((d) => {
        if (!vivo) return;
        const flat: ItemRow[] = (d.blocos || []).flatMap((b) => (b.sizes || []).map((s) => ({ ref: (s.cod || b.rotRef || b.ref || "—") + (s.conferir ? " (conferir)" : ""), desc: b.modelo || b.comp || "—", cor: b.cor || "—", tam: s.tamanho || "—", qtd: s.qtd, loc: s.localizacao || b.localizacao })));
        setItens(flat);
        setLocData((d.localizacoes && d.localizacoes.length)
          ? { aqui: String(d.aqui || card.setor || "estoque"), localizacoes: d.localizacoes as Loc[], total: Number(d.pecas_total) || flat.reduce((s, x) => s + x.qtd, 0) }
          : null);
      })
      .catch(() => { if (vivo) { setItens([]); setLocData(null); } })
      .finally(() => { if (vivo) setCarregando(false); });
    return () => { vivo = false; };
  }, [card.pedido_id, card.parte, recItens]);

  const cat = catDe(card);
  const n = expl && !card.op ? "Explosão " + (card.codigo_pai || "") : numDe(card);
  const aqui = locData?.aqui || String(card.setor || "estoque");
  const showLoc = temLocalizacoes(locData?.localizacoes);
  const situ = cat === "mix" ? { t: "Separado — aguarda a produção", c: "lib" } : cat === "ent" ? { t: "Reposição de estoque", c: "lib" } : card.status === "fazendo" ? { t: "Separando", c: "prod" } : card.status === "pronto" ? { t: "Separado — pronto para a Revisão", c: "lib" } : { t: "Aguardando separação", c: "lib" };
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
        <span className="ic"><Icon i={expl ? I.split : I.file} s={16} /></span>
        <span className="tt">{expl && !card.op ? "Explosão de Pedido — " + (card.codigo_pai ? "EXPL-" + card.codigo_pai : n) : "Pedido " + n + " — " + textoCliente(card)}</span>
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
              <div className="f"><span className="k">{expl && !card.op ? "Explosão:" : "Pedido:"}</span><span className="v tnv-num">{n}</span>{lanc?.pc ? <span className="tnv-pc" style={{ marginLeft: 10 }}>PC {lanc.pc}</span> : null}</div>
              <div className="f"><span className="k">Cliente:</span><span className="v"><ClienteNome c={card} /></span></div>
              <div className="f"><span className="k">Tipo:</span><span className="v">{CAT_NOME[cat]}{basePart(card.parte) === "pronta-entrega" ? " · Kit" : ""}</span></div>
              <div className="f"><span className="k">Responsável:</span><span className="v">{(card.operador || "").trim() || "—"}</span></div>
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
          {abas[aba] === "Produtos / Itens" && (
            itens.length ? (
              <><ResumoLoc total={locData?.total || 0} localizacoes={locData?.localizacoes} aqui={aqui} />
              <div className="tnv-ptbl-h"><Icon i={I.grid} s={14} />{expl ? "Produtos da Explosão" : "Produtos do Pedido"}</div>
              {tabelaProdutos}</>
            ) : <div className="tnv-win-vaz">{carregando ? "Carregando itens…" : "Sem itens cadastrados para esta parte."}</div>
          )}
          {abas[aba] === "Histórico" && <HistoricoPedido pedidoId={card.pedido_id} />}
          {abas[aba] === "Produtos / Itens" && podeTrocarItem(getUser()) && <TrocarItem pedidoId={card.pedido_id} numero={numDe(card)} onTrocou={() => { setRecItens((v) => v + 1); onRecarregar?.(); }} />}
        </div>
        <div className="tnv-win-f">
          <BotaoExcluirPedido card={card} onFeito={() => { onClose(); onRecarregar?.(); }} />
          <span className="sp" />
          <button className="tnv-b sec" onClick={onClose}><Icon i={I.x} s={13} />Fechar</button>
          {cat !== "ent" && card.bloqueado ? <span className="ds-muted" style={{ fontSize: 12 }}>Retido no PCP (cadeado) — o PCP precisa liberar o pedido na lista.</span> : null}
          {cat !== "ent" && !card.bloqueado && podeAcao("enviar") && <button className="tnv-b pri" title="Bipar os itens de estoque antes de mandar p/ Revisão" onClick={() => onSeparar(card)}>Separado → Revisão</button>}
        </div>
        <span className="tnv-win-rez" onMouseDown={(e) => { e.preventDefault(); rez.current = { x: e.clientX, y: e.clientY, w: size.w, h: size.h }; }} />
      </>)}
    </div>
  );
}
