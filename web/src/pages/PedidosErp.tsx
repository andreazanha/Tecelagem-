import { useEffect, useMemo, useState, type ReactNode } from "react";
import { api, type ErpPendente, type ErpPendenteDetalhe } from "../api";
import { dialog } from "../ds/dialog";
import { verPdf } from "../ds/pdfView";
import { getUser } from "../auth";
import { RomaneioModal } from "./Romaneios";

type Versao = "producao" | "cliente" | "pronta";

const dataBR = (s: string | null) => {
  if (!s) return "—";
  const temHora = s.includes("T") || s.includes(" ");
  if (!temHora) { const m = s.slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? `${m[3]}/${m[2]}/${m[1]}` : s; }
  // datetime guardado em UTC (datetime('now') do banco) -> converte pro horário de Brasília e
  // formata DD/MM/AAAA HH:MM. Acaba o "2026-11-26 21:15" (ISO + UTC adiantado).
  const iso = s.replace(" ", "T") + (/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? "" : "Z");
  const d = new Date(iso);
  if (isNaN(d.getTime())) return s.replace("T", " ").slice(0, 16);
  return d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).replace(",", "");
};

// Há quanto tempo foi a última sincronização (verde = fresco, laranja = atrasando, vermelho = parado).
function haQuanto(ult: string | null, agoraIso: string): { txt: string; cor: string } {
  if (!ult) return { txt: "nunca sincronizou", cor: "var(--ds-red)" };
  const t = new Date(ult.replace(" ", "T") + (ult.includes("Z") ? "" : "Z")).getTime();
  const now = new Date(agoraIso).getTime();
  const min = Math.max(0, Math.round((now - t) / 60000));
  const txt = min < 1 ? "agora mesmo" : min < 60 ? `há ${min} min` : min < 1440 ? `há ${Math.round(min / 60)} h` : `há ${Math.round(min / 1440)} dia(s)`;
  const cor = min <= 5 ? "var(--ds-green)" : min <= 30 ? "var(--ds-orange)" : "var(--ds-red)";
  return { txt, cor };
}

// ─────────────────────── ícones (SVG estilo Lucide, sem emoji) ───────────────────────
const IcoRefresh = (p: { s?: number }) => <svg width={p.s || 15} height={p.s || 15} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-2.6-6.4M21 4v5h-5" /></svg>;
const IcoBox = (p: { s?: number }) => <svg width={p.s || 15} height={p.s || 15} fill="none" stroke="currentColor" strokeWidth={1.7} viewBox="0 0 24 24"><path d="M21 16V8a2 2 0 0 0-1-1.7l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.7l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><path d="M3.3 7 12 12l8.7-5M12 22V12" /></svg>;
const IcoSearch = (p: { s?: number }) => <svg width={p.s || 16} height={p.s || 16} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>;
const IcoEye = () => <svg width={15} height={15} fill="none" stroke="currentColor" strokeWidth={1.7} viewBox="0 0 24 24"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" /><circle cx="12" cy="12" r="3" /></svg>;
const IcoCheck = () => <svg width={15} height={15} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5" /></svg>;
const IcoX = () => <svg width={15} height={15} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12" /></svg>;
const IcoYarn = (p: { s?: number }) => <svg width={p.s || 15} height={p.s || 15} fill="none" stroke="currentColor" strokeWidth={1.7} viewBox="0 0 24 24"><path d="M3 8c3 1.5 6 1.5 9 0s6-1.5 9 0M3 14c3 1.5 6 1.5 9 0s6-1.5 9 0" /></svg>;
const IcoExpl = (p: { s?: number }) => <svg width={p.s || 15} height={p.s || 15} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><path d="M12 2v6m0 8v6M4.9 4.9l4.2 4.2m5.8 5.8 4.2 4.2M2 12h6m8 0h6" /></svg>;
const IcoPrinter = () => <svg width={14} height={14} fill="none" stroke="currentColor" strokeWidth={1.7} viewBox="0 0 24 24"><path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5h20v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z" /></svg>;
const IcoTrash = () => <svg width={14} height={14} fill="none" stroke="currentColor" strokeWidth={1.7} viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" /></svg>;
const IcoClose = () => <svg width={14} height={14} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18" /></svg>;
const IcoDoc = () => <svg width={16} height={16} fill="none" stroke="#9fb0cc" strokeWidth={1.7} viewBox="0 0 24 24"><path d="M7 3h7l5 5v13H7z" /><path d="M14 3v5h5" /></svg>;

// backdrop leve de janela interna (não escurece a tela toda)
function Backdrop({ children, onFechar }: { children: ReactNode; onFechar: () => void }) {
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 80, display: "flex", alignItems: "center", justifyContent: "center", padding: "24px 16px", background: "rgba(23,37,63,.20)" }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      {children}
    </div>
  );
}

const GRID_COLS = "44px 92px minmax(190px,1.3fr) 128px 150px 168px 106px 106px 80px 184px 100px";
const GRID_MINW = 1348; // soma mínima das colunas — abaixo disso a tabela rola na horizontal (só ela)

// visão de produção: capa+almofada do mesmo código base somam (não muda o pedido)
type ItemIn = { produto: string; ref: string | null; cor: string | null; tamanho: string | null; qtd: number; valor_unit?: number };
type ItemProd = { produto: string; ref: string | null; cor: string | null; tamanho: string | null; qtd: number; valor_unit: number; _junta?: boolean };
function codigoBase(ref: string | null): string { const r = String(ref || "").trim(); const m = r.match(/^(\d+)[A-Za-z]*$/); return m ? m[1] : r; }
// Na conferência, o item de pronta entrega (kit) mostra "Almofada" no lugar de "Kit" (confunde
// menos — o pessoal entende almofada, não kit) e sem o "(com/sem enchimento)".
const nomeConf = (s: string | null) => String(s || "").replace(/^\s*kit\b\s*/i, "Almofada ").replace(/\s+/g, " ").trim();
const limparEnch = (s: string | null) => String(s || "").replace(/\s*\(\s*(com|sem)\s+enchimento\s*\)\s*/gi, " ").replace(/\s+/g, " ").trim();
function juntarCapaAlmofada(itens: ItemIn[]): ItemProd[] {
  const map = new Map<string, ItemProd & { _n: number }>();
  const out: (ItemProd & { _n: number })[] = [];
  for (const it of itens) {
    const base = codigoBase(it.ref);
    const modelo = String(it.produto || "").replace(/^\s*(CAPAS?|ALMOFADAS?)\s+/i, "").trim() || String(it.produto || "");
    const q = Number(it.qtd) || 0;
    const key = `${base}|${String(it.cor || "").toUpperCase()}|${String(it.tamanho || "").toUpperCase()}`;
    let g = map.get(key);
    if (!g) { g = { produto: modelo, ref: base, cor: it.cor, tamanho: it.tamanho, qtd: 0, valor_unit: 0, _n: 0 }; map.set(key, g); out.push(g); }
    g.qtd += q; g._n += 1;
  }
  return out.map(({ _n, ...r }) => ({ ...r, _junta: _n > 1 }));
}
// KT/ED = pronta entrega (separação); demais = produção (tecelagem). Regra do CLAUDE.md §3.2.
function classificaItens(itens: { ref: string | null }[]): { prod: boolean; pe: boolean; both: boolean } {
  let prod = false, pe = false;
  for (const it of itens) { const r = String(it.ref || "").toUpperCase().trim(); if (r.startsWith("KT") || r.startsWith("ED")) pe = true; else prod = true; }
  return { prod, pe, both: prod && pe };
}
function destinoRef(ref: string | null): "pe" | "prod" { const r = String(ref || "").toUpperCase().trim(); return (r.startsWith("KT") || r.startsWith("ED")) ? "pe" : "prod"; }

export function PedidosErp({ embutida }: { embutida?: boolean } = {}) {
  const [lista, setLista] = useState<ErpPendente[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [explodindo, setExplodindo] = useState(false);
  const [preparando, setPreparando] = useState(false);
  // filtros
  const [busca, setBusca] = useState("");
  const [fSit, setFSit] = useState<"todas" | "aguardando_aprovacao" | "aguardando_explosao">("todas");
  const [fRep, setFRep] = useState("todos");
  const [fPer, setFPer] = useState<"todos" | "30" | "mes">("todos");
  // janelas
  const [confWin, setConfWin] = useState<ErpPendente | null>(null);
  const [estWin, setEstWin] = useState(false);
  const [tassel, setTassel] = useState<{ id: string; numero: string; cliente: string; entrega: string | null } | null>(null);
  const [prodView, setProdView] = useState(true);
  // config produzir/explodir
  type ConfigTela = { modo: "produzir" | "explodir"; pedidos: ErpPendente[]; temBoth: Record<string, boolean>; escolha: Record<string, "junto" | "separado">; temProd: boolean; temPE: boolean };
  const [config, setConfig] = useState<ConfigTela | null>(null);
  // Depois de explodir/produzir, a janela vira a tela de IMPRIMIR (o PCP imprime tudo ali).
  // comitado=false: a tela de impressão abriu mas o pedido AINDA está em "A conferir" (pedido único).
  // Só "Finalizar" comita (pedido único E explosão). Na explosão, id="previa": as folhas saem de uma PRÉVIA (nada gravado);
  // os pedidos só viram explosão no Finalizar. comitado=true: já foi criada/enviada.
  const [feito, setFeito] = useState<{ id: string; numero: string; expl: boolean; temProd: boolean; temPE: boolean; comitado: boolean; escolha?: "junto" | "separado"; ids?: string[]; pai?: string; entregas?: Record<string, string> } | null>(null);
  const [imprimiu, setImprimiu] = useState(false);
  const fecharConfig = () => { setConfig(null); setFeito(null); setImprimiu(false); };
  // Fechar com confirmação: se explodiu/produziu e NÃO imprimiu nada, pergunta antes (na explosão,
  // oferece desfazer pra voltar pra "A conferir"). Evita ir pro PCP sem imprimir sem querer.
  async function tentarFechar() {
    if (feito && !feito.comitado) {
      // Pedido único: NADA foi comitado — continua em "A conferir". Se imprimiu mas não finalizou,
      // avisa (pra não achar que já enviou). Se nem imprimiu, fecha direto (não aconteceu nada).
      if (imprimiu && !(await dialog.confirmar({ titulo: "Fechar sem finalizar?", texto: "O pedido continua em “A conferir”. Ele só vai pra produção/separação quando você clicar em Finalizar.", okLabel: "Fechar assim mesmo", cancelLabel: "Voltar" }))) return;
    } else if (feito && !imprimiu) {
      // Explosão já criada, sem imprimir nada.
      if (feito.expl) {
        const desfazer = await dialog.confirmar({ titulo: "Você não imprimiu nenhuma folha", texto: "Quer DESFAZER a explosão? Os pedidos voltam pra “A conferir”. Se preferir deixar no PCP mesmo assim (dá pra reimprimir lá depois), clique em “Deixar no PCP”.", okLabel: "Desfazer", cancelLabel: "Deixar no PCP", perigo: true });
        if (desfazer) { try { await api.erpDesfazerExplosao(feito.id); } catch { /* best-effort */ } carregar(); }
      } else {
        if (!(await dialog.confirmar({ titulo: "Fechar sem imprimir?", texto: "O pedido já está no PCP (Aguardando PCP). Dá pra reimprimir lá depois.", okLabel: "Fechar assim mesmo", cancelLabel: "Voltar" }))) return;
      }
    }
    fecharConfig();
  }

  function carregar() { setCarregando(true); api.erpPendentes().then(setLista).catch(() => setLista([])).finally(() => { setCarregando(false); setSel(new Set()); }); }
  useEffect(carregar, []);
  function toast(t: string) { setMsg(t); setTimeout(() => setMsg(""), 4000); }

  // sincronização do espelho de estoque do Syntech
  const [sync, setSync] = useState<{ estoque: { itens: number; atualizado_em: string | null }; diag?: { proc?: string; com_cor?: number; sem_detalhe?: number; itens?: number; produtos?: number; erro?: string; em?: string } | null; agora: string } | null>(null);
  const carregarSync = () => api.erpSyncStatus().then(setSync).catch(() => setSync(null));
  useEffect(() => { carregarSync(); }, []);

  // busca / diagnóstico de estoque
  const [estBusca, setEstBusca] = useState("");
  const [estRows, setEstRows] = useState<{ produto: string | null; ref: string | null; cor: string | null; tamanho: string | null; saldo: number; atualizado_em: string }[] | null>(null);
  const [estLoad, setEstLoad] = useState(false);
  function buscarEstoque() { const b = estBusca.trim(); if (!b) { setEstRows(null); return; } setEstLoad(true); api.erpEstoque({ busca: b }).then(setEstRows).catch(() => setEstRows([])).finally(() => setEstLoad(false)); }
  const [diag, setDiag] = useState<Awaited<ReturnType<typeof api.erpDiagProduto>> | null>(null);
  const [diagLoad, setDiagLoad] = useState(false);
  function rodarDiag() { const b = estBusca.trim() || "balls"; setDiagLoad(true); api.erpDiagProduto(b).then(setDiag).catch(() => setDiag(null)).finally(() => setDiagLoad(false)); }
  async function zerarEspelho() {
    if (!(await dialog.confirmar({ titulo: "Zerar o espelho de estoque?", texto: "O espelho de estoque do Syntech será apagado. Em ~2 minutos a ponte repõe tudo automaticamente, já com a correção de cor. Durante esse tempo o catálogo pode mostrar produtos como indisponíveis.", okLabel: "Zerar espelho", perigo: true }))) return;
    try { await api.erpEstoqueReset(); setTimeout(carregarSync, 500); dialog.sucesso("Estoque zerado.", "Em ~2 min a ponte repõe tudo."); }
    catch { dialog.erro("Não consegui zerar o espelho."); }
  }

  const toggleSel = (id: string) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const removeSel = (id: string) => setSel((s) => { if (!s.has(id)) return s; const n = new Set(s); n.delete(id); return n; });

  // ── derivados ──
  const pendentes = lista.filter((p) => p.status === "aguardando_aprovacao");
  const aceitos = lista.filter((p) => p.status === "aguardando_explosao");
  const totPecasFila = lista.reduce((s, p) => s + (Number(p.pecas) || 0), 0);
  const representantes = useMemo(() => Array.from(new Set(lista.map((p) => (p.representante || "").trim()).filter(Boolean))).sort(), [lista]);
  const temFiltro = busca.trim() !== "" || fSit !== "todas" || fRep !== "todos" || fPer !== "todos";
  const filtrados = useMemo(() => {
    const q = busca.trim().toLowerCase();
    const agora = Date.now();
    return lista.filter((p) => {
      if (fSit !== "todas" && p.status !== fSit) return false;
      if (fRep !== "todos" && (p.representante || "") !== fRep) return false;
      if (q && !(`${p.numero_erp}`.toLowerCase().includes(q) || (p.cliente_nome || "").toLowerCase().includes(q))) return false;
      if (fPer !== "todos") {
        const d = p.data_pedido ? new Date(p.data_pedido.replace(" ", "T")).getTime() : NaN;
        if (!Number.isFinite(d)) return false;
        if (fPer === "30" && agora - d > 30 * 86400000) return false;
        if (fPer === "mes") { const dt = new Date(d), n = new Date(); if (dt.getMonth() !== n.getMonth() || dt.getFullYear() !== n.getFullYear()) return false; }
      }
      return true;
    });
  }, [lista, busca, fSit, fRep, fPer]);

  const selecionados = lista.filter((p) => sel.has(p.id));
  const totPecasSel = selecionados.reduce((s, p) => s + (Number(p.pecas) || 0), 0);
  const podeAceitar = selecionados.some((p) => p.status === "aguardando_aprovacao");
  const limparFiltros = () => { setBusca(""); setFSit("todas"); setFRep("todos"); setFPer("todos"); };

  function toggleSitKpi(v: "aguardando_aprovacao" | "aguardando_explosao") { setFSit((cur) => (cur === v ? "todas" : v)); }

  // ── ações (regras preservadas) ──
  async function aceitarUm(p: ErpPendente) { await api.erpAceitar(p.id); setLista((xs) => xs.map((x) => x.id === p.id ? { ...x, status: "aguardando_explosao" } : x)); }
  async function aceitarSel() {
    const alvo = selecionados.filter((p) => p.status === "aguardando_aprovacao");
    if (!alvo.length) return;
    setOcupado("__sel__");
    try { for (const p of alvo) await aceitarUm(p); toast(`${alvo.length} pedido(s) aceito(s) — guardado(s) pra explodir depois.`); }
    catch { dialog.erro("Não consegui aceitar."); }
    finally { setOcupado(null); }
  }
  const ehAdmin = !!getUser()?.admin;
  // EXCLUIR (só admin): exclusão local — o pedido some e NÃO volta na sincronização (a regra fica no servidor). Nada muda no Syntech.
  async function excluirSel() {
    if (!ehAdmin || !selecionados.length) return;
    const nums = selecionados.map((p) => p.numero_erp).join(", ");
    const n = selecionados.length;
    if (!(await dialog.confirmar({ titulo: n === 1 ? `Excluir o pedido ${nums}?` : `Excluir ${n} pedidos?`, texto: `${n === 1 ? "Ele será removido" : "Eles serão removidos"} do sistema e não voltam na próxima sincronização. Nada é alterado no Syntech. Pedidos que já têm produção, estoque ou faturamento não são excluídos. (${nums})`, okLabel: "Excluir", perigo: true }))) return;
    setOcupado("__sel__");
    try {
      const r = await api.erpExcluir(selecionados.map((p) => p.id));
      const ok = new Set(r.excluidos);
      setLista((xs) => xs.filter((x) => !ok.has(x.id)));
      setSel((s) => { const m = new Set(s); ok.forEach((id) => m.delete(id)); return m; });
      if (r.bloqueados.length) dialog.avisar(`${r.excluidos.length} excluído(s) · ${r.bloqueados.length} não pôde(ram) ser excluído(s)`, r.bloqueados.map((b) => `Pedido ${b.numero ?? b.id}: ${b.motivo}`).join(" · "));
      else toast(`${r.excluidos.length} pedido(s) excluído(s).`);
    } catch { dialog.erro("Não consegui excluir (só o administrador pode)."); }
    finally { setOcupado(null); }
  }
  async function recusarSel() {
    if (!selecionados.length) return;
    const nums = selecionados.map((p) => p.numero_erp).join(", ");
    if (!(await dialog.confirmar({ titulo: selecionados.length === 1 ? `Recusar o pedido ${nums}?` : `Recusar ${selecionados.length} pedidos?`, texto: `${selecionados.length === 1 ? "Ele" : "Eles"} NÃO ${selecionados.length === 1 ? "entra" : "entram"} na produção e ${selecionados.length === 1 ? "será removido" : "serão removidos"} da fila. (${nums})`, okLabel: "Recusar", perigo: true }))) return;
    setOcupado("__sel__");
    try { for (const p of selecionados) { await api.erpRecusar(p.id); } const ids = new Set(selecionados.map((p) => p.id)); setLista((xs) => xs.filter((x) => !ids.has(x.id))); setSel(new Set()); toast(`${selecionados.length} pedido(s) recusado(s).`); }
    catch { dialog.erro("Não consegui recusar."); }
    finally { setOcupado(null); }
  }

  // Abre a config (junto/separado) — NÃO grava nada. Só lê os itens pra saber se tem os 2 tipos.
  async function abrirProduzir(peds: ErpPendente[]) {
    if (!peds.length) return;
    setPreparando(true);
    try {
      const dets = await Promise.all(peds.map((p) => api.erpPendenteDetalhe(p.id).catch(() => null)));
      const temBoth: Record<string, boolean> = {};
      const escolha: Record<string, "junto" | "separado"> = {};
      let temProd = false, temPE = false;
      peds.forEach((p, i) => { const cl = classificaItens(dets[i]?.itens || []); if (cl.prod) temProd = true; if (cl.pe) temPE = true; if (cl.both) { temBoth[p.id] = true; escolha[p.id] = "junto"; } });
      setConfig({ modo: peds.length === 1 ? "produzir" : "explodir", pedidos: peds, temBoth, escolha, temProd, temPE });
    } finally { setPreparando(false); }
  }
  const setEscolha = (id: string, v: "junto" | "separado") => setConfig((c) => c && { ...c, escolha: { ...c.escolha, [id]: v } });
  const totConfig = config ? config.pedidos.reduce((s, p) => s + (Number(p.pecas) || 0), 0) : 0;
  async function confirmarConfig() {
    if (!config) return;
    const cfg = config;
    if (cfg.modo === "produzir") {
      // NÃO comita ainda. Abre a tela de impressão com o pedido AINDA em "A conferir". Só o
      // "Finalizar" (finalizarProduzir) é que envia pra produção/separação. Fechar a janela ou o
      // app sem querer NÃO tira o pedido da lista.
      const p = cfg.pedidos[0];
      setFeito({ id: p.id, numero: String(p.numero_erp), expl: false, temProd: cfg.temProd, temPE: cfg.temPE, comitado: false, escolha: cfg.escolha[p.id] });
    } else {
      const ids = cfg.pedidos.map((p) => p.id);
      const entregas: Record<string, string> = {};
      for (const p of cfg.pedidos) if (cfg.temBoth[p.id]) entregas[p.id] = cfg.escolha[p.id];
      // NÃO cria a explosão ainda: só reserva o código-pai pras folhas e abre a tela de impressão. Os pedidos continuam em
      // "A conferir"; a explosão só nasce no "Finalizar".
      setExplodindo(true);
      try { const r = await api.erpPreverExplosao(ids); setFeito({ id: "previa", numero: `Explosão ${r.codigo_pai}`, expl: true, temProd: cfg.temProd, temPE: cfg.temPE, comitado: false, ids, pai: r.codigo_pai, entregas }); }
      catch { dialog.erro("Não consegui preparar a explosão. Confira se os pedidos ainda estão em “A conferir”."); }
      finally { setExplodindo(false); }
    }
  }

  // Só agora envia o pedido único pra produção/separação (comita). Chamado pelo botão "Finalizar"
  // da tela de impressão. Antes disso o pedido fica em "A conferir" na lista.
  async function finalizarProduzir() {
    if (!feito || feito.comitado) return;
    setOcupado(feito.id);
    if (feito.expl && feito.ids) {
      try {
        const r = await api.erpAprovarLote(feito.ids, feito.entregas, feito.pai);
        const s = new Set(feito.ids); setLista((xs) => xs.filter((x) => !s.has(x.id))); setSel(new Set());
        setFeito({ id: r.pedido_id, numero: `Explosão ${r.codigo_pai}`, expl: true, temProd: feito.temProd, temPE: feito.temPE, comitado: true });
        toast(`Explosão ${r.codigo_pai} criada.`);
      } catch { dialog.erro("Não consegui criar a explosão. Os pedidos continuam em “A conferir”."); }
      finally { setOcupado(null); }
      return;
    }
    try {
      await api.erpAprovar(feito.id, feito.escolha);
      setLista((xs) => xs.filter((x) => x.id !== feito.id));
      removeSel(feito.id);
      const msgOk = feito.temProd ? "Pedido enviado para produção." : "Pedido enviado para separação.";
      fecharConfig();
      toast(msgOk);
    } catch { dialog.erro(feito.temProd ? "Não consegui enviar pra produção." : "Não consegui enviar pra separação."); }
    finally { setOcupado(null); }
  }

  // Imprime o PDF PADRÃO Big Tricot de UM pedido/explosão — produção, cliente ou romaneio de tassel.
  async function imprimirPedido(id: string, numero: string | number, tipo: Versao, separar?: boolean) {
    setImprimiu(true);
    const previa = id === "previa" && feito?.ids ? `ids=${feito.ids.map(encodeURIComponent).join(",")}&pai=${encodeURIComponent(feito.pai || "")}` : undefined;
    try {
      const blob = tipo === "pronta" ? await api.pdfProntaEntrega(id, previa)
        : tipo === "producao" ? await api.pdfProducao(id, separar, previa)
        : await api.pdfCliente(id, separar, previa);
      verPdf(blob, `${tipo}-${numero}.pdf`);
    } catch (e) { const titulo = tipo === "pronta" ? "Pronta entrega" : tipo === "producao" ? "Produção" : "Cliente"; dialog.erro(titulo, e instanceof Error ? e.message : "Não consegui gerar o PDF."); }
  }

  const situacaoBadge = (status: string) => status === "aguardando_explosao"
    ? <span className="ds-chip-expl"><IcoExpl s={11} />Aceito</span>
    : <span className="ds-badge ds-tec">A conferir</span>;
  const cidadeUf = (p: ErpPendente) => { const c = (p.cidade || "").trim(); const u = (p.uf || "").trim(); return c || u ? `${c}${c && u ? "/" : ""}${u}` : "—"; };
  // Tipo do pedido (identificado pelos itens): Pronta entrega (só KT/ED) · Produção (sem KT/ED) · Misto.
  const tipoPedido = (p: ErpPendente): "Pronta entrega" | "Produção" | "Misto" => {
    const pe = p.tem_pe ?? (p.so_pe ? 1 : 0);
    const prod = p.tem_prod ?? (p.so_pe ? 0 : 1);
    return pe && prod ? "Misto" : pe ? "Pronta entrega" : "Produção";
  };
  const tipoBadge = (p: ErpPendente) => {
    const t = tipoPedido(p);
    const cls = t === "Misto" ? "ds-badge ds-paus" : t === "Produção" ? "ds-badge ds-prod" : "ds-badge ds-tec";
    return <span className={cls}>{t}</span>;
  };

  const cabecalho = (
    <div className="ds-colh ds-dt-row ds-h" style={{ gridTemplateColumns: GRID_COLS }}>
      <span className="ds-c"><button type="button" title="Selecionar todos" style={{ width: 20, height: 20 }}
        className={"ds-chk" + (filtrados.length > 0 && filtrados.every((p) => sel.has(p.id)) ? " ds-on" : "")}
        onClick={() => { const all = filtrados.length > 0 && filtrados.every((p) => sel.has(p.id)); setSel(all ? new Set() : new Set(filtrados.map((p) => p.id))); }} /></span>
      <span>Nº</span><span>Cliente</span><span>Tipo</span><span>Cidade/UF</span><span>Representante</span><span>Emissão</span><span>Entrega</span><span className="ds-r">Peças</span><span>Situação</span><span className="ds-c">Ações</span>
    </div>
  );

  return (
    <div className="ds-fx">
      {!embutida && <div className="ds-pagehd">
        <div><div className="ds-crumb">PCP › Pedidos Syntech</div><h1 className="ds-title">Pedidos Syntech</h1></div>
        <span className="ds-sp" />
      </div>}

      {/* indicadores (A conferir / Aceitos funcionam como filtro) */}
      <div className="ds-kpis" style={{ gridTemplateColumns: "repeat(4,1fr)" }}>
        <button className={"ds-kpi" + (fSit === "aguardando_aprovacao" ? " ds-on" : "")} onClick={() => toggleSitKpi("aguardando_aprovacao")}>
          <span className="ds-ic ds-ic-blue"><svg width={22} height={22} fill="none" stroke="currentColor" strokeWidth={1.7} viewBox="0 0 24 24"><path d="M9 11l3 3 8-8" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></svg></span>
          <span style={{ display: "flex", flexDirection: "column", gap: 5 }}><span className="ds-kl">A conferir</span><span className="ds-kn" style={{ color: "var(--ds-blue)" }}>{pendentes.length}</span></span>
        </button>
        <button className={"ds-kpi" + (fSit === "aguardando_explosao" ? " ds-on" : "")} onClick={() => toggleSitKpi("aguardando_explosao")}>
          <span className="ds-ic" style={{ background: "var(--ds-amber-soft)", color: "var(--ds-amber)" }}><svg width={22} height={22} fill="none" stroke="currentColor" strokeWidth={1.7} viewBox="0 0 24 24"><path d="M10 9v6M14 9v6" /><rect x="3" y="4" width="18" height="16" rx="2" /></svg></span>
          <span style={{ display: "flex", flexDirection: "column", gap: 5 }}><span className="ds-kl">Aceitos</span><span className="ds-kn" style={{ color: "var(--ds-amber)" }}>{aceitos.length}</span></span>
        </button>
        <div className="ds-kpi" style={{ cursor: "default" }}>
          <span className="ds-ic ds-ic-teal"><svg width={22} height={22} fill="none" stroke="currentColor" strokeWidth={1.7} viewBox="0 0 24 24"><path d="M3 6h18M3 12h18M3 18h18" /><path d="M8 6v12" /></svg></span>
          <span style={{ display: "flex", flexDirection: "column", gap: 5 }}><span className="ds-kl">Selecionados</span><span className="ds-kn" style={{ color: "var(--ds-teal)" }}>{sel.size}</span></span>
        </div>
        <div className="ds-kpi" style={{ cursor: "default" }}>
          <span className="ds-ic ds-ic-green"><IcoYarn s={22} /></span>
          <span style={{ display: "flex", flexDirection: "column", gap: 5 }}><span className="ds-kl">Peças na fila</span><span className="ds-kn" style={{ color: "var(--ds-green)" }}>{totPecasFila}</span></span>
        </div>
      </div>

      {/* barra compacta de integração */}
      {(() => { const s = sync ? haQuanto(sync.estoque.atualizado_em, sync.agora) : null; return (
        <div className="ds-syncbar">
          <span className="ds-sdot" style={{ background: s?.cor || "var(--ds-faint)", boxShadow: "0 0 0 3px rgba(23,37,63,.06)" }} />
          <span><b>Integração Syntech</b> {sync ? <span className="ds-sk">· última sincronização {s?.txt}</span> : <span className="ds-sk">· carregando…</span>}</span>
          {sync ? <span className="ds-sk">· espelho de estoque: <b className="ds-num">{sync.estoque.itens.toLocaleString("pt-BR")}</b> itens{sync.estoque.atualizado_em ? <> · {dataBR(sync.estoque.atualizado_em)}</> : null}</span> : null}
          <span className="ds-sp" />
          <button className="ds-btn ds-sm ds-sec" onClick={carregarSync}><IcoRefresh s={14} />Checar agora</button>
          <button className="ds-btn ds-sm ds-sec" onClick={() => setEstWin(true)}><IcoBox s={14} />Consultar estoque</button>
        </div>
      ); })()}

      {/* toolbar de filtros */}
      <div className="ds-toolbar">
        <div className="ds-field ds-grow"><label>Pesquisar por número ou cliente</label>
          <div className="ds-search"><IcoSearch /><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Ex.: 10482 ou Casa Bella" /></div>
        </div>
        <div className="ds-field" style={{ width: 160 }}><label>Situação</label>
          <select value={fSit} onChange={(e) => setFSit(e.target.value as typeof fSit)}><option value="todas">Todas</option><option value="aguardando_aprovacao">A conferir</option><option value="aguardando_explosao">Aceito</option></select>
        </div>
        <div className="ds-field" style={{ width: 180 }}><label>Representante</label>
          <select value={fRep} onChange={(e) => setFRep(e.target.value)}><option value="todos">Todos</option>{representantes.map((r) => <option key={r} value={r}>{r}</option>)}</select>
        </div>
        <div className="ds-field" style={{ width: 160 }}><label>Período (emissão)</label>
          <select value={fPer} onChange={(e) => setFPer(e.target.value as typeof fPer)}><option value="todos">Todos</option><option value="30">Últimos 30 dias</option><option value="mes">Este mês</option></select>
        </div>
        <span className="ds-sp" />
        <button className="ds-btn ds-sec" onClick={carregar}><IcoRefresh />Atualizar</button>
        <button className="ds-btn ds-ghost" onClick={limparFiltros} disabled={!temFiltro}>Limpar filtros</button>
      </div>

      {msg && <div className="ds-badge ds-prod" style={{ marginBottom: 12 }}><IcoCheck />{msg}</div>}

      {/* tabela */}
      {carregando ? <div className="ds-table"><div className="ds-muted" style={{ padding: 18 }}>Carregando…</div></div> : (
        <div className="ds-table ds-fx-tab">
          <div className="ds-fx-scroll">
          <div style={{ minWidth: GRID_MINW }}>
          {cabecalho}
          {filtrados.length === 0 ? (
            <div className="ds-muted" style={{ padding: "22px 16px" }}>{lista.length === 0 ? "Nenhum pedido do Syntech na fila. 👍" : "Nenhum pedido com esses filtros."}</div>
          ) : filtrados.map((p, i) => {
            const marc = sel.has(p.id);
            const held = p.status === "aguardando_explosao";
            return (
              <div key={p.id} className={"ds-row ds-dt-row ds-b" + (i % 2 ? " ds-alt" : "") + (marc ? " ds-sel" : "") + (held ? " ds-urg" : " ds-run")}
                style={{ gridTemplateColumns: GRID_COLS }} onDoubleClick={() => setConfWin(p)}>
                <span className="ds-c"><button type="button" className={"ds-chk" + (marc ? " ds-on" : "")} onClick={() => toggleSel(p.id)} title="Selecionar" style={{ width: 20, height: 20 }} /></span>
                <span className="ds-num" style={{ fontWeight: 700, color: "var(--ds-ink)" }}>{p.numero_erp}</span>
                <span className="ds-dt-cli"><span className="ds-cn">{p.cliente_nome}</span><span className="ds-cs">{p.linhas} linha(s) · {p.pecas} peças</span></span>
                <span>{tipoBadge(p)}</span>
                <span>{cidadeUf(p)}</span>
                <span>{p.representante || "—"}</span>
                <span className="ds-num">{dataBR(p.data_pedido)}</span>
                <span className="ds-num">{dataBR(p.data_entrega)}</span>
                <span className="ds-r ds-num" style={{ fontWeight: 700 }}>{p.pecas}</span>
                <span>{situacaoBadge(p.status)}</span>
                <span className="ds-c"><button className="ds-btn ds-sm ds-sec" onClick={() => setConfWin(p)}>Abrir</button></span>
              </div>
            );
          })}
          </div>
          </div>
          {/* barra de ações: SEMPRE visível (botões ficam desativados sem seleção) */}
          <div className="ds-actbar">
            <span className="ds-ai"><b>{sel.size}</b> pedido{sel.size === 1 ? "" : "s"} selecionado{sel.size === 1 ? "" : "s"} · <b className="ds-num">{totPecasSel}</b> peça{totPecasSel === 1 ? "" : "s"}</span>
            <button className="ds-btn ds-ghost" onClick={() => setSel(new Set())} disabled={sel.size === 0}>Limpar seleção</button>
            <span className="ds-sp" />
            <button className="ds-btn ds-sec" disabled={sel.size !== 1} onClick={() => setConfWin(selecionados[0])}><IcoEye />Visualizar</button>
            <button className="ds-btn ds-out" disabled={!podeAceitar || ocupado === "__sel__"} onClick={aceitarSel}><IcoCheck />Aceitar</button>
            <button className="ds-btn ds-danger" disabled={sel.size === 0 || ocupado === "__sel__"} onClick={recusarSel}><IcoX />Recusar</button>
            {ehAdmin && <button className="ds-btn ds-danger-solid" disabled={sel.size === 0 || ocupado === "__sel__"} onClick={excluirSel} title="Excluir (só administrador)"><IcoTrash />Excluir</button>}
            {sel.size >= 2
              ? <button className="ds-btn ds-pri" disabled={explodindo || preparando} onClick={() => abrirProduzir(selecionados)}><IcoExpl />Explodir ({sel.size} pedidos)</button>
              : <button className="ds-btn ds-pri" disabled={sel.size !== 1 || !!ocupado} onClick={() => setConfWin(selecionados[0])}><IcoYarn />{selecionados[0]?.so_pe ? "Separação" : "Produzir"}</button>}
          </div>
        </div>
      )}

      {/* ── JANELA: Conferência ── */}
      {confWin && <JanelaPedido p={confWin}
        onFechar={() => setConfWin(null)}
        onConcluido={(msg) => { const id = confWin.id; setConfWin(null); removeSel(id); carregar(); if (msg) toast(msg); }}
        toast={toast} />}

      {/* ── JANELA: Produzir / Explodir ── */}
      {config && (
        <Backdrop onFechar={tentarFechar}>
          <div className="ds-win" style={{ position: "relative", width: config.modo === "produzir" ? "min(620px,96vw)" : "min(720px,96vw)", maxHeight: "88vh" }} onMouseDown={(e) => e.stopPropagation()}>
            <div className="ds-win-t">{feito ? <IcoCheck /> : config.modo === "produzir" ? <IcoYarn /> : <IcoExpl />}<span className="ds-tt">{feito ? (feito.comitado ? (feito.expl ? "Explodido — imprima as folhas" : feito.temProd ? "Enviado para produção — imprima as folhas" : "Enviado para separação — imprima as folhas") : "Imprima as folhas e finalize") : config.modo === "produzir" ? `${config.temProd ? "Enviar para produção" : "Enviar para separação"} · Pedido ${config.pedidos[0].numero_erp}` : `Explodir ${config.pedidos.length} pedidos juntos`}</span>
              <span className="ds-mw"><button className="ds-wc ds-cl" onClick={tentarFechar}><IcoClose /></button></span></div>
            <div className="ds-win-body">
              {feito ? (
                <>
                  <div className="ds-seclab">{feito.comitado ? "Pronto! O que você quer imprimir?" : "Imprima as folhas"}</div>
                  <div className="ds-muted" style={{ fontSize: 12.5, margin: "0 0 14px" }}>{feito.comitado ? (feito.expl ? "A explosão está em “Aguardando PCP” na Tecelagem. Imprima aqui as folhas desta explosão." : feito.temProd ? "O pedido foi para a Tecelagem (Aguardando PCP). Imprima aqui as folhas." : "O pedido é pronta entrega — foi para a Separação. Imprima a folha pro pessoal do estoque separar.") : feito.expl ? "Imprima as folhas desta explosão. Os pedidos continuam em “A conferir” — a explosão só é criada quando você clicar em Finalizar." : (feito.temProd ? "Imprima as folhas da tecelagem. O pedido continua em “A conferir” — só vai pra produção quando você clicar em Finalizar." : "Imprima a folha pro pessoal do estoque separar. O pedido continua em “A conferir” — só vai pra separação quando você clicar em Finalizar.")}</div>
                  <div style={{ display: "grid", gap: 10 }}>
                    {feito.temProd && <button className="ds-btn ds-sec" style={{ justifyContent: "flex-start" }} onClick={() => imprimirPedido(feito.id, feito.numero, "producao")}><IcoPrinter />Produção{feito.expl ? " (junta)" : ""} — folha da tecelagem</button>}
                    {feito.expl && feito.temProd && <button className="ds-btn ds-sec" style={{ justifyContent: "flex-start" }} onClick={() => imprimirPedido(feito.id, feito.numero, "producao", true)}><IcoPrinter />Separado por pedido — de quem são as peças</button>}
                    {feito.temPE && <button className="ds-btn ds-sec" style={{ justifyContent: "flex-start" }} onClick={() => imprimirPedido(feito.id, feito.numero, "pronta")}><IcoPrinter />Pronta entrega — separação no estoque</button>}
                    <button className="ds-btn ds-sec" style={{ justifyContent: "flex-start" }} onClick={() => imprimirPedido(feito.id, feito.numero, "cliente", feito.expl)}><IcoPrinter />Cliente — com preço</button>
                    <button className="ds-btn ds-sec" style={{ justifyContent: "flex-start" }} onClick={() => { if (feito.id === "previa") { dialog.avisar("Romaneio de tassel", "Clique em Finalizar para criar a explosão; o romaneio de tassel sai na tela seguinte."); return; } setImprimiu(true); setTassel({ id: feito.id, numero: String(feito.numero), cliente: feito.expl ? "Pedidos juntos" : config.pedidos[0].cliente_nome, entrega: null }); }}><IcoPrinter />Romaneio de tassel</button>
                  </div>
                </>
              ) : (<>
              <div className="ds-summary">
                <div><div className="ds-sv ds-num">{config.pedidos.length}</div><div className="ds-sl">{config.modo === "produzir" ? "Pedido" : "Pedidos"}</div></div>
                <div><div className="ds-sv ds-num">{totConfig}</div><div className="ds-sl">Peças</div></div>
                {config.modo === "explodir" && <div><div className="ds-sv ds-num">1</div><div className="ds-sl">Pedido consolidado</div></div>}
              </div>
              {config.modo === "explodir" && <div className="ds-muted" style={{ fontSize: 12.5, margin: "-4px 0 14px" }}>Viram 1 pedido consolidado (código-pai) para render mais na tecelagem. Cada item guarda sua origem (pedido/cliente) para desmembrar na entrega. Os pedidos individuais somem da fila.</div>}
              <div className="ds-seclab">{config.modo === "produzir" ? "Pedido" : "Pedidos nesta explosão"}</div>
              {config.pedidos.map((p) => (
                <div key={p.id} style={{ border: "1px solid var(--ds-line)", borderRadius: "var(--ds-radius-sm)", padding: "12px 13px", marginBottom: 11 }}>
                  <div style={{ marginBottom: config.temBoth[p.id] ? 9 : 0 }}><b className="ds-num">{p.numero_erp}</b> <span className="ds-muted" style={{ fontSize: 13 }}>· {p.cliente_nome}{p.cidade ? ` · ${cidadeUf(p)}` : ""} · {p.pecas} peças</span></div>
                  {config.temBoth[p.id] ? (
                    <>
                      <div className="ds-muted" style={{ fontSize: 12.5, marginBottom: 8 }}>Tem produção <b style={{ color: "var(--ds-ink)" }}>e</b> pronta entrega — como enviar a pronta entrega?</div>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                        <label className={"ds-radiocard" + (config.escolha[p.id] === "junto" ? " ds-on" : "")} onClick={() => setEscolha(p.id, "junto")}><span className="ds-rdot" /><span className="ds-rtx"><span className="ds-rt">Enviar tudo junto</span></span></label>
                        <label className={"ds-radiocard" + (config.escolha[p.id] === "separado" ? " ds-on" : "")} onClick={() => setEscolha(p.id, "separado")}><span className="ds-rdot" /><span className="ds-rtx"><span className="ds-rt">Enviar separado (antecipado)</span></span></label>
                      </div>
                    </>
                  ) : <div className="ds-muted" style={{ fontSize: 12.5 }}>Só um tipo de produto — sem opção de envio.</div>}
                </div>
              ))}
              </>)}
            </div>
            <div className="ds-win-foot">
              {feito ? (feito.comitado ? (<>
                <span className="ds-muted" style={{ fontSize: 12.5 }}>Imprima quantas folhas quiser. Feche quando terminar.</span>
                <span className="ds-sp" />
                <button className="ds-btn ds-sm ds-pri" onClick={tentarFechar}>Fechar</button>
              </>) : (<>
                <span className="ds-muted" style={{ fontSize: 12.5 }}>Imprima as folhas e clique em <b>Finalizar</b> {feito.expl ? "pra criar a explosão." : <>pra enviar{feito.temProd ? " pra produção" : " pra separação"}.</>}</span>
                <span className="ds-sp" />
                <button className="ds-btn ds-sm ds-sec" onClick={tentarFechar}>Cancelar</button>
                <button className="ds-btn ds-sm ds-pri" disabled={!!ocupado} onClick={finalizarProduzir}><IcoCheck />Finalizar</button>
              </>)) : (<>
                <span className="ds-muted" style={{ fontSize: 12.5 }}>{config.modo === "explodir" ? (config.temProd ? "Nasce bloqueado — o PCP libera para a tecelagem depois." : "Vai para a Separação (estoque) — o pessoal separa as peças. Não passa pela tecelagem.") : "Primeiro você imprime as folhas. O pedido só sai da lista quando você clicar em Finalizar."}</span>
                <span className="ds-sp" />
                <button className="ds-btn ds-sm ds-sec" onClick={fecharConfig}>Cancelar</button>
                <button className="ds-btn ds-sm ds-pri" disabled={explodindo || !!ocupado} onClick={confirmarConfig}>{config.modo === "produzir" ? <><IcoPrinter />Imprimir folhas</> : <><IcoExpl />Explodir ({config.pedidos.length} pedidos)</>}</button>
              </>)}
            </div>
          </div>
        </Backdrop>
      )}

      {tassel && <RomaneioModal tipo="tassel" onFechar={() => setTassel(null)} pedido={{ pedido_id: tassel.id, numero: tassel.numero, cliente_nome: tassel.cliente, data_pedido: null, data_entrega: tassel.entrega, reposicao: false, peseirasMantas: 0, almofadasCapas: 0, outros: 0, totalPecas: 0 }} />}

      {/* ── JANELA: Estoque Syntech ── */}
      {estWin && <JanelaEstoque onFechar={() => setEstWin(false)} sync={sync} syncFresco={sync ? haQuanto(sync.estoque.atualizado_em, sync.agora) : null}
        estBusca={estBusca} setEstBusca={setEstBusca} estRows={estRows} estLoad={estLoad} buscarEstoque={buscarEstoque}
        diag={diag} diagLoad={diagLoad} rodarDiag={rodarDiag} onChecar={carregarSync} onZerar={zerarEspelho} />}
    </div>
  );
}

// ───────────── JANELA ÚNICA DO PEDIDO (etapas) ─────────────
// Conferência → [Configuração, só quando misto] → Documentos → Aprovação.
// NADA move o pedido antes da APROVAÇÃO. Cancelar, fechar a janela ou o app não encaminham nada.
type PassoPedido = "conferencia" | "configuracao" | "documentos" | "aprovacao";
const ROT_PASSO: Record<PassoPedido, string> = { conferencia: "Conferência", configuracao: "Configuração", documentos: "Documentos", aprovacao: "Aprovação" };
function DocLinha({ titulo, onAbrir }: { titulo: string; onAbrir: () => void }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, border: "1px solid var(--ds-line)", borderRadius: "var(--ds-radius-sm)", padding: "11px 13px" }}>
      <span style={{ fontWeight: 600, fontSize: 14 }}>{titulo}</span>
      <button className="ds-btn ds-sm ds-sec" onClick={onAbrir}><IcoPrinter />Visualizar / Imprimir</button>
    </div>
  );
}
export function JanelaPedido({ p, onFechar, onConcluido, toast }: {
  p: ErpPendente; onFechar: () => void; onConcluido: (msg: string) => void; toast: (t: string) => void;
}) {
  const [det, setDet] = useState<ErpPendenteDetalhe | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState(false);
  const [passo, setPasso] = useState<PassoPedido>("conferencia");
  const [verTassel, setVerTassel] = useState(false);
  const [escolha, setEscolha] = useState<"junto" | "separado">("junto");
  const [dataEntrega, setDataEntrega] = useState<string>((p.data_entrega || "").slice(0, 10));
  const [ocupado, setOcupado] = useState(false);
  function carregar() { setCarregando(true); setErro(false); api.erpPendenteDetalhe(p.id).then((d) => { setDet(d); setCarregando(false); }).catch(() => { setDet(null); setErro(true); setCarregando(false); }); }
  useEffect(carregar, [p.id]);

  const held = p.status === "aguardando_explosao";
  const itens = det ? det.itens.map((it) => ({ produto: it.produto, ref: it.ref, cor: it.cor, tamanho: it.tamanho, qtd: Number(it.qtd) || 0 })) : [];
  const total = itens.reduce((s, it) => s + (Number(it.qtd) || 0), 0);
  const nPe = (det?.itens || []).filter((it) => destinoRef(it.ref) === "pe").reduce((s, it) => s + (Number(it.qtd) || 0), 0);
  const nProd = total - nPe;
  const temProd = nProd > 0, temPE = nPe > 0, temBoth = temProd && temPE;
  const pronto = !!det && !carregando && !erro;

  // Configuração só existe quando há decisão real (misto: junto/separado).
  const passos: PassoPedido[] = temBoth ? ["conferencia", "configuracao", "documentos", "aprovacao"] : ["conferencia", "documentos", "aprovacao"];
  const idx = Math.max(0, passos.indexOf(passo));
  const avancar = () => setPasso(passos[Math.min(idx + 1, passos.length - 1)]);
  const voltar = () => setPasso(passos[Math.max(idx - 1, 0)]);

  async function salvarData(iso: string) { setDataEntrega(iso); try { await api.erpSetDataEntrega(p.id, iso || null); } catch { /* best-effort, não bloqueia */ } }
  async function imprimir(tipo: Versao) {
    try {
      const blob = tipo === "pronta" ? await api.pdfProntaEntrega(p.id)
        : tipo === "producao" ? await api.pdfProducao(p.id)
        : await api.pdfCliente(p.id);
      verPdf(blob, `${tipo}-${p.numero_erp}.pdf`);
    } catch (e) { dialog.erro(tipo === "cliente" ? "Cópia do cliente" : "Documento", e instanceof Error ? e.message : "Não consegui gerar o PDF."); }
  }
  async function aceitar() { setOcupado(true); try { await api.erpAceitar(p.id); onConcluido(`Pedido ${p.numero_erp} aceito (segurado).`); } catch { dialog.erro("Não consegui aceitar."); setOcupado(false); } }
  async function recusar() {
    if (!(await dialog.confirmar({ titulo: `Recusar o pedido ${p.numero_erp}?`, texto: "Ele NÃO entra na produção e sai da fila.", okLabel: "Recusar", perigo: true }))) return;
    setOcupado(true);
    try { await api.erpRecusar(p.id); onConcluido(`Pedido ${p.numero_erp} recusado.`); } catch { dialog.erro("Não consegui recusar."); setOcupado(false); }
  }
  async function aprovar() {
    setOcupado(true);
    try { await api.erpAprovar(p.id, temBoth ? escolha : undefined); onConcluido(temProd ? `Pedido ${p.numero_erp} aprovado — foi para a produção.` : `Pedido ${p.numero_erp} aprovado — foi para a separação.`); }
    catch { dialog.erro("Não consegui aprovar o pedido."); setOcupado(false); }
  }
  const destinoTxt = temBoth ? "Misto (produção + separação)" : temProd ? "Produção (tecelagem)" : "Separação (estoque / pronta entrega)";

  return (<>
    {verTassel && <RomaneioModal tipo="tassel" onFechar={() => setVerTassel(false)} pedido={{ pedido_id: p.id, numero: String(p.numero_erp), cliente_nome: p.cliente_nome, data_pedido: p.data_pedido, data_entrega: dataEntrega || null, reposicao: false, peseirasMantas: 0, almofadasCapas: 0, outros: 0, totalPecas: 0 }} />}
    <Backdrop onFechar={onFechar}>
      <div className="ds-win" style={{ position: "relative", width: "min(900px,96vw)", maxHeight: "90vh" }} onMouseDown={(e) => e.stopPropagation()}>
        <div className="ds-win-t"><IcoDoc /><span className="ds-tt">Pedido {p.numero_erp} — {p.cliente_nome}</span>
          <span className="ds-mw"><button className="ds-wc ds-cl" onClick={onFechar} title="Fechar"><IcoClose /></button></span></div>
        <div className="ds-steps">
          {passos.map((s, i) => (<div key={s} className={"ds-step" + (s === passo ? " ds-on" : i < idx ? " ds-done" : "")}><span className="ds-stepn">{i + 1}</span>{ROT_PASSO[s]}</div>))}
        </div>
        <div className="ds-win-body" style={{ minHeight: 320 }}>
          {!pronto ? (
            carregando ? <div className="ds-muted" style={{ display: "flex", alignItems: "center", justifyContent: "center", height: 220 }}>Carregando itens…</div>
              : <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 11, height: 220, color: "var(--ds-muted)" }}><span>Não consegui carregar os itens.</span><button className="ds-btn ds-sm ds-sec" onClick={carregar}><IcoRefresh s={14} />Tentar de novo</button></div>
          ) : passo === "conferencia" ? (<>
            <div className="ds-fgrid ds-c3" style={{ marginBottom: 14 }}>
              <div className="ds-field ds-ro"><label>Cliente</label><input readOnly value={p.cliente_nome} /></div>
              <div className="ds-field ds-ro"><label>Representante</label><input readOnly value={p.representante || "—"} /></div>
              <div className="ds-field ds-ro"><label>Cidade / UF</label><input readOnly value={(p.cidade || "").trim() ? `${p.cidade}${p.uf ? "/" + p.uf : ""}` : "—"} /></div>
              <div className="ds-field ds-ro"><label>Emissão</label><input readOnly value={dataBR(p.data_pedido)} /></div>
              <div className="ds-field"><label>Data de entrega</label><input type="date" value={dataEntrega} onChange={(e) => salvarData(e.target.value)} /></div>
              <div className="ds-field ds-ro"><label>Tipo</label><input readOnly value={temBoth ? "Misto" : temProd ? "Produção" : "Pronta entrega"} /></div>
            </div>
            <table className="ds-itab">
              <thead><tr><th>Código</th><th>Produto / tamanho</th><th>Cor</th><th className="ds-r">Qtd</th><th>Destino</th></tr></thead>
              <tbody>{itens.map((it, i) => (
                <tr key={i}><td className="ds-ref">{it.ref || "—"}</td><td>{nomeConf(it.produto)}{it.tamanho ? ` · ${limparEnch(it.tamanho)}` : ""}</td><td>{it.cor || "—"}</td>
                  <td className="ds-r ds-num" style={{ fontWeight: 700 }}>{it.qtd}</td>
                  <td>{destinoRef(it.ref) === "pe" ? <span className="ds-badge ds-tec">Pronta entrega</span> : <span className="ds-badge ds-prod">Produção</span>}</td></tr>
              ))}</tbody>
            </table>
          </>) : passo === "configuracao" ? (<>
            <div className="ds-seclab">Como enviar a pronta entrega?</div>
            <div className="ds-muted" style={{ fontSize: 12.5, marginBottom: 12 }}>Este pedido tem <b>{nProd} de produção</b> e <b>{nPe} de pronta entrega</b>. A produção vai pra tecelagem; a pronta entrega você escolhe:</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, maxWidth: 520 }}>
              <label className={"ds-radiocard" + (escolha === "junto" ? " ds-on" : "")} onClick={() => setEscolha("junto")}><span className="ds-rdot" /><span className="ds-rtx"><span className="ds-rt">Enviar junto com a produção</span></span></label>
              <label className={"ds-radiocard" + (escolha === "separado" ? " ds-on" : "")} onClick={() => setEscolha("separado")}><span className="ds-rdot" /><span className="ds-rtx"><span className="ds-rt">Enviar separado (antecipado)</span></span></label>
            </div>
          </>) : passo === "documentos" ? (<>
            <div className="ds-seclab">Documentos do pedido</div>
            <div className="ds-muted" style={{ fontSize: 12.5, marginBottom: 12 }}>Provisórios — o pedido ainda <b>não</b> foi aprovado. Imprima o que precisar; fechar o PDF volta pra cá.</div>
            <div style={{ display: "grid", gap: 10, maxWidth: 560 }}>
              {temProd && <DocLinha titulo="Ordem de Produção (tecelagem)" onAbrir={() => imprimir("producao")} />}
              {temPE && <DocLinha titulo="Romaneio de Separação (pronta entrega)" onAbrir={() => imprimir("pronta")} />}
              <DocLinha titulo="Cópia do cliente (com valores)" onAbrir={() => imprimir("cliente")} />
              <DocLinha titulo="Romaneio de tassel" onAbrir={() => setVerTassel(true)} />
            </div>
          </>) : (<>
            <div className="ds-seclab">Aprovação do pedido</div>
            <div className="ds-fgrid ds-c3" style={{ marginBottom: 14 }}>
              <div className="ds-field ds-ro"><label>Pedido</label><input readOnly value={p.numero_erp} /></div>
              <div className="ds-field ds-ro"><label>Destino</label><input readOnly value={destinoTxt} /></div>
              <div className="ds-field ds-ro"><label>Entrega</label><input readOnly value={dataEntrega ? dataBR(dataEntrega) : "—"} /></div>
              <div className="ds-field ds-ro"><label>Produção</label><input readOnly value={`${nProd} peças`} /></div>
              <div className="ds-field ds-ro"><label>Pronta entrega</label><input readOnly value={`${nPe} peças`} /></div>
              {temBoth && <div className="ds-field ds-ro"><label>Pronta entrega vai</label><input readOnly value={escolha === "junto" ? "junto com a produção" : "separada (antecipada)"} /></div>}
            </div>
            <div className="ds-muted" style={{ fontSize: 12.5 }}>O pedido só é encaminhado quando você clica em <b>Aprovar pedido</b>. Fechar ou cancelar não move nada.</div>
          </>)}
        </div>
        <div className="ds-win-foot">
          {passo === "conferencia" ? (<>
            <button className="ds-btn ds-sm ds-danger" disabled={ocupado} onClick={recusar}>Recusar</button>
            {!held && <button className="ds-btn ds-sm ds-out" disabled={ocupado} onClick={aceitar}>Aceitar (segurar)</button>}
            <span className="ds-sp" />
            <button className="ds-btn ds-sm ds-sec" onClick={onFechar}>Cancelar</button>
            <button className="ds-btn ds-sm ds-pri" disabled={!pronto} onClick={avancar}>Avançar</button>
          </>) : passo === "aprovacao" ? (<>
            <button className="ds-btn ds-sm ds-sec" onClick={onFechar}>Cancelar</button>
            <span className="ds-sp" />
            <button className="ds-btn ds-sm ds-out" disabled={ocupado} onClick={voltar}>Voltar</button>
            <button className="ds-btn ds-sm ds-pri" disabled={ocupado} onClick={aprovar}><IcoCheck />Aprovar pedido</button>
          </>) : (<>
            <button className="ds-btn ds-sm ds-sec" onClick={onFechar}>Cancelar</button>
            <span className="ds-sp" />
            <button className="ds-btn ds-sm ds-out" onClick={voltar}>Voltar</button>
            <button className="ds-btn ds-sm ds-pri" onClick={avancar}>Avançar</button>
          </>)}
        </div>
      </div>
    </Backdrop>
  </>);
}

// ───────────────────────────── JANELA DE ESTOQUE SYNTECH ─────────────────────────────
function JanelaEstoque({ onFechar, sync, syncFresco, estBusca, setEstBusca, estRows, estLoad, buscarEstoque, diag, diagLoad, rodarDiag, onChecar, onZerar }: {
  onFechar: () => void;
  sync: { estoque: { itens: number; atualizado_em: string | null }; diag?: { com_cor?: number; sem_detalhe?: number; itens?: number; produtos?: number; erro?: string } | null; agora: string } | null;
  syncFresco: { txt: string; cor: string } | null;
  estBusca: string; setEstBusca: (v: string) => void; estRows: { produto: string | null; ref: string | null; cor: string | null; tamanho: string | null; saldo: number; atualizado_em: string }[] | null; estLoad: boolean; buscarEstoque: () => void;
  diag: Awaited<ReturnType<typeof api.erpDiagProduto>> | null; diagLoad: boolean; rodarDiag: () => void;
  onChecar: () => void; onZerar: () => void;
}) {
  const [aba, setAba] = useState<"buscar" | "diag" | "espelho">("buscar");
  return (
    <Backdrop onFechar={onFechar}>
      <div className="ds-win" style={{ position: "relative", width: "min(980px,96vw)", maxHeight: "90vh" }} onMouseDown={(e) => e.stopPropagation()}>
        <div className="ds-win-t"><IcoBox s={16} /><span className="ds-tt">Estoque Syntech (espelho)</span>
          <span className="ds-mw"><button className="ds-wc ds-cl" onClick={onFechar}><IcoClose /></button></span></div>
        <div className="ds-win-tabs">
          <button className={"ds-tab" + (aba === "buscar" ? " ds-on" : "")} onClick={() => setAba("buscar")}>Buscar estoque</button>
          <button className={"ds-tab" + (aba === "diag" ? " ds-on" : "")} onClick={() => setAba("diag")}>Diagnóstico de kit</button>
          <button className={"ds-tab" + (aba === "espelho" ? " ds-on" : "")} onClick={() => setAba("espelho")}>Espelho</button>
        </div>
        <div className="ds-win-body">
          {aba === "buscar" && (<>
            <div style={{ display: "flex", gap: 10, alignItems: "flex-end", marginBottom: 13 }}>
              <div className="ds-field" style={{ flex: 1 }}><label>Buscar por nome, código ou cor</label>
                <div className="ds-search"><IcoSearch /><input value={estBusca} onChange={(e) => setEstBusca(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") buscarEstoque(); }} placeholder="Ex.: begonia ou 1065C" /></div>
              </div>
              <button className="ds-btn ds-pri" disabled={estLoad} onClick={buscarEstoque}>{estLoad ? "Buscando…" : "Buscar"}</button>
            </div>
            {estRows == null ? <div className="ds-muted" style={{ padding: "6px 2px" }}>Digite um nome, código ou cor e clique em Buscar.</div>
              : estRows.length === 0 ? <div className="ds-muted" style={{ padding: "6px 2px" }}>Nada no espelho para "{estBusca}". Se o produto existe no Syntech com estoque, a ponte ainda não trouxe o saldo por cor dele.</div>
                : <table className="ds-itab"><thead><tr><th>Produto</th><th>Cód.</th><th>Cor</th><th>Tam.</th><th className="ds-r">Saldo</th><th>Atualizado</th></tr></thead>
                  <tbody>{estRows.slice(0, 60).map((r, i) => { const n = Number(r.saldo) || 0; return <tr key={i}><td>{r.produto || "—"}</td><td className="ds-ref">{r.ref || "—"}</td><td>{r.cor || "—"}</td><td className="ds-num">{r.tamanho || "—"}</td><td className={"ds-r ds-num" + (n <= 0 ? " ds-zero" : "")} style={{ fontWeight: 700 }}>{n.toLocaleString("pt-BR")}</td><td className="ds-num ds-muted">{dataBR(r.atualizado_em)}</td></tr>; })}</tbody></table>}
            <div className="ds-muted" style={{ fontSize: 12.5, marginTop: 10 }}>Só KT/ED têm estoque limitado (consultam saldo e reserva). Demais produtos são sob encomenda — ilimitados.</div>
          </>)}

          {aba === "diag" && (<>
            <div style={{ display: "flex", gap: 10, alignItems: "flex-end", marginBottom: 13 }}>
              <div className="ds-field" style={{ flex: 1 }}><label>Diagnóstico de kit (nome ou código)</label>
                <div className="ds-search"><IcoSearch /><input value={estBusca} onChange={(e) => setEstBusca(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") rodarDiag(); }} placeholder="Ex.: KT1012" /></div>
              </div>
              <button className="ds-btn ds-pri" disabled={diagLoad} onClick={rodarDiag}>{diagLoad ? "Analisando…" : "Diagnosticar"}</button>
            </div>
            {diag == null ? <div className="ds-muted" style={{ padding: "6px 2px" }}>Mostra a receita do kit e o saldo por cor/tamanho de cada peça.</div> : (<>
              <div className="ds-seclab">Produtos (erp_produtos)</div>
              <table className="ds-itab" style={{ marginBottom: 14 }}><thead><tr><th>Ref</th><th>Nome</th><th className="ds-r">Est. geral</th><th className="ds-r">#cores</th><th className="ds-r">#tam</th><th>Inativo</th></tr></thead>
                <tbody>{diag.produtos.map((pr, i) => { let nc = 0, nt = 0; try { nc = (JSON.parse(pr.cores || "[]") as unknown[]).length; } catch { /* */ } try { nt = (JSON.parse(pr.tamanhos || "[]") as unknown[]).length; } catch { /* */ } return <tr key={i}><td className="ds-ref">{pr.ref}</td><td>{pr.nome}</td><td className="ds-r ds-num">{pr.estoque_geral ?? "—"}</td><td className="ds-r ds-num">{nc}</td><td className="ds-r ds-num">{nt}</td><td>{pr.inativo ? "sim" : "não"}</td></tr>; })}</tbody></table>
              <div className="ds-seclab">Receita do(s) kit(s)</div>
              <table className="ds-itab" style={{ marginBottom: 14 }}><thead><tr><th>Kit</th><th>Componente</th><th className="ds-r">Qtd</th><th>Tam</th></tr></thead>
                <tbody>{diag.receita.length ? diag.receita.map((r, i) => <tr key={i}><td className="ds-ref">{r.kit_ref}</td><td>{r.componente_ref}</td><td className="ds-r ds-num">{r.quantidade}</td><td>{r.tamanho || "—"}</td></tr>) : <tr><td colSpan={4} className="ds-muted">nenhum kit</td></tr>}</tbody></table>
              <div className="ds-seclab">Saldo por cor e tamanho (erp_estoque)</div>
              {Object.keys(diag.estoque_por_peca).length === 0 && <div className="ds-muted" style={{ fontSize: 12.5 }}>nenhuma peça com saldo no espelho</div>}
              {Object.entries(diag.estoque_por_peca).map(([ref, rows]) => (
                <div key={ref} style={{ marginBottom: 10 }}>
                  <div style={{ fontWeight: 700, fontSize: 12.5, marginBottom: 4 }}>{ref} <span className="ds-muted" style={{ fontWeight: 400 }}>({rows.length} linha{rows.length === 1 ? "" : "s"})</span></div>
                  <table className="ds-itab"><thead><tr><th>Tam.</th><th>Cor</th><th className="ds-r">Saldo</th></tr></thead>
                    <tbody>{rows.map((e, i) => <tr key={i}><td className="ds-num">{e.tamanho || "—"}</td><td>{e.cor || "—"}</td><td className="ds-r ds-num" style={{ fontWeight: 700 }}>{(Number(e.saldo) || 0).toLocaleString("pt-BR")}</td></tr>)}</tbody></table>
                </div>
              ))}
              {diag.pecas_sem_espelho.length > 0 && <div style={{ fontSize: 12.5, color: "var(--ds-red)", marginTop: 6 }}>Peças SEM saldo no espelho (não espelhadas por cor): {diag.pecas_sem_espelho.join(", ")}</div>}
            </>)}
          </>)}

          {aba === "espelho" && (
            <div className="ds-fgrid ds-c2" style={{ maxWidth: 560 }}>
              <div className="ds-field ds-ro"><label>Itens no espelho</label><input readOnly value={sync ? sync.estoque.itens.toLocaleString("pt-BR") : "—"} /></div>
              <div className="ds-field ds-ro"><label>Última atualização</label><input readOnly value={sync?.estoque.atualizado_em ? dataBR(sync.estoque.atualizado_em) : "—"} /></div>
              <div className="ds-field ds-ro"><label>Produtos com estoque por cor</label><input readOnly value={sync?.diag ? String(sync.diag.com_cor ?? 0) : "—"} /></div>
              <div className="ds-field ds-ro"><label>Sem detalhe por cor</label><input readOnly value={sync?.diag ? String(sync.diag.sem_detalhe ?? 0) : "—"} /></div>
              <div style={{ gridColumn: "1 / -1" }} className="ds-muted" >
                {syncFresco ? <>Situação: <b style={{ color: syncFresco.cor }}>{syncFresco.txt}</b>. </> : null}
                {sync?.diag?.erro ? <span style={{ color: "var(--ds-red)" }}>Último erro: {sync.diag.erro}</span> : "A ponte sincroniza o espelho a cada 2 minutos."}
              </div>
            </div>
          )}
        </div>
        <div className="ds-win-foot">
          <span className="ds-muted" style={{ fontSize: 12.5 }}>{sync ? <>Espelho: <b className="ds-num">{sync.estoque.itens.toLocaleString("pt-BR")}</b> itens{sync.diag ? <> · com cor <b className="ds-num">{sync.diag.com_cor ?? 0}</b> · sem detalhe <b className="ds-num">{sync.diag.sem_detalhe ?? 0}</b></> : null}</> : "—"}</span>
          <span className="ds-sp" />
          <button className="ds-btn ds-sm ds-sec" onClick={onChecar}><IcoRefresh s={14} />Checar estoque</button>
          <button className="ds-btn ds-sm ds-danger" onClick={onZerar}><IcoTrash />Zerar espelho</button>
        </div>
      </div>
    </Backdrop>
  );
}
