import { escrita } from "../../../src/escrita";
import { RefProduto } from "../components/RefProduto";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { api, type ErpPendente, type ErpPendenteDetalhe } from "../api";
import { dialog } from "../ds/dialog";
import { verPdf, nomePdf } from "../ds/pdfView";
import { conferirAntesDeEnviar } from "../ds/conferirAntes";
import { getUser } from "../auth";
import { RomaneioModal } from "./Romaneios";
import ClienteNome, { textoCliente } from "../components/ClienteNome";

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
function classificaItens(itens: { ref: string | null; kit?: number | null }[]): { prod: boolean; pe: boolean; both: boolean } {
  let prod = false, pe = false;
  for (const it of itens) { const r = String(it.ref || "").toUpperCase().trim(); if (Number(it.kit) === 1 || r.startsWith("KT") || r.startsWith("ED") || /^PE\d/.test(r)) pe = true; else prod = true; }
  return { prod, pe, both: prod && pe };
}
// Código de kit do Syntech (MA1076-2, QC…, KC…) = pronta entrega, como o servidor já marca (item.kit=1). KT/ED continua valendo.
function destinoRef(ref: string | null, kit?: number | boolean | null): "pe" | "prod" { const r = String(ref || "").toUpperCase().trim(); return (Number(kit) === 1 || r.startsWith("KT") || r.startsWith("ED") || /^PE\d/.test(r)) ? "pe" : "prod"; }
// Tamanho como aparece no catálogo (ex.: 50x50 cm). Se vier só o código do Syntech (UN, 2, P…), tira a medida do nome do produto.
function tamanhoCatalogo(tam: string | null, produto: string | null): string {
  const t = limparEnch(tam);
  if (/\d\s*[xX]\s*\d/.test(t)) return t;
  const m = String(produto || "").match(/(\d+(?:[.,]\d+)?\s*[xX]\s*\d+(?:[.,]\d+)?(?:\s*cm)?)/i);
  if (m) return m[1].replace(/\s+/g, "").toLowerCase();
  return /^[A-Za-z]{1,2}$|^\d{1,2}$/.test(t) ? "" : t;
}

// JANELA PRODUZIR / EXPLODIR (uma só, usada na Central de Pedidos e Produção): 1 pedido = produzir; 2 ou mais = explodir juntos.
// Escolhe junto/separado (quando tem produção e pronta entrega), mostra as folhas pra imprimir e SÓ no "Finalizar" envia/cria.
export function JanelaProduzirExplodir({ pedidos, onFechar, onMudou }: { pedidos: ErpPendente[]; onFechar: () => void; onMudou: (ids: string[], msg?: string) => void }) {
  const cidadeUf = (p: ErpPendente) => { const c = (p.cidade || "").trim(); const u = (p.uf || "").trim(); return c || u ? `${c}${c && u ? "/" : ""}${u}` : "—"; };
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [explodindo, setExplodindo] = useState(false);
  const [tassel, setTassel] = useState<{ id: string; numero: string; cliente: string; entrega: string | null } | null>(null);
  // config produzir/explodir
  type ConfigTela = { modo: "produzir" | "explodir"; pedidos: ErpPendente[]; temBoth: Record<string, boolean>; escolha: Record<string, "junto" | "separado">; temProd: boolean; temPE: boolean };
  const [config, setConfig] = useState<ConfigTela | null>(null);
  // Depois de explodir/produzir, a janela vira a tela de IMPRIMIR (o PCP imprime tudo ali).
  // comitado=false: a tela de impressão abriu mas o pedido AINDA está em "A conferir" (pedido único).
  // Só "Finalizar" comita (pedido único E explosão). Na explosão, id="previa": as folhas saem de uma PRÉVIA (nada gravado);
  // os pedidos só viram explosão no Finalizar. comitado=true: já foi criada/enviada.
  const [feito, setFeito] = useState<{ id: string; numero: string; expl: boolean; temProd: boolean; temPE: boolean; comitado: boolean; escolha?: "junto" | "separado"; ids?: string[]; pai?: string; entregas?: Record<string, string> } | null>(null);
  const [imprimiu, setImprimiu] = useState(false);
  const fecharConfig = () => onFechar();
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
        if (desfazer) { try { await api.erpDesfazerExplosao(feito.id); } catch { /* best-effort */ } }
      } else {
        if (!(await dialog.confirmar({ titulo: "Fechar sem imprimir?", texto: "O pedido já está no PCP (Aguardando PCP). Dá pra reimprimir lá depois.", okLabel: "Fechar assim mesmo", cancelLabel: "Voltar" }))) return;
      }
    }
    fecharConfig();
  }

  // Abre a config (junto/separado) — NÃO grava nada. Só lê os itens pra saber se tem os 2 tipos.
  useEffect(() => {
    let vivo = true;
    (async () => {
      const peds = pedidos;
      const dets = await Promise.all(peds.map((p) => api.erpPendenteDetalhe(p.id).catch(() => null)));
      const temBoth: Record<string, boolean> = {};
      const escolha: Record<string, "junto" | "separado"> = {};
      let temProd = false, temPE = false;
      peds.forEach((p, i) => { const cl = classificaItens(dets[i]?.itens || []); if (cl.prod) temProd = true; if (cl.pe) temPE = true; if (cl.both) { temBoth[p.id] = true; escolha[p.id] = "junto"; } });
      if (vivo) setConfig({ modo: peds.length === 1 ? "produzir" : "explodir", pedidos: peds, temBoth, escolha, temProd, temPE });
    })().catch(() => { if (vivo) { dialog.erro("Não consegui abrir os pedidos."); onFechar(); } });
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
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
    if (!(await conferirAntesDeEnviar(feito.expl && feito.ids ? feito.ids : [feito.id]))) return;
    setOcupado(feito.id);
    if (feito.expl && feito.ids) {
      try {
        const r = await api.erpAprovarLote(feito.ids, feito.entregas, feito.pai);
        setFeito({ id: r.pedido_id, numero: `Explosão ${r.codigo_pai}`, expl: true, temProd: feito.temProd, temPE: feito.temPE, comitado: true });
        onMudou(feito.ids, `Explosão ${r.codigo_pai} criada.`);
      } catch { dialog.erro("Não consegui criar a explosão. Os pedidos continuam em “A conferir”."); }
      finally { setOcupado(null); }
      return;
    }
    try {
      await api.erpAprovar(feito.id, feito.escolha);
      const msgOk = feito.temProd ? "Pedido enviado para produção." : "Pedido enviado para separação.";
      onMudou([feito.id], msgOk);
      onFechar();
    } catch { dialog.erro(feito.temProd ? "Não consegui enviar pra produção." : "Não consegui enviar pra separação."); }
    finally { setOcupado(null); }
  }

  // Imprime o PDF PADRÃO Big Tricot de UM pedido/explosão — produção, cliente ou romaneio de tassel.
  async function imprimirPedido(id: string, numero: string | number, tipo: Versao, separar?: boolean, cliente?: string) {
    setImprimiu(true);
    const previa = id === "previa" && feito?.ids ? `ids=${feito.ids.map(encodeURIComponent).join(",")}&pai=${encodeURIComponent(feito.pai || "")}` : undefined;
    try {
      const blob = tipo === "pronta" ? await api.pdfProntaEntrega(id, previa)
        : tipo === "producao" ? await api.pdfProducao(id, separar, previa)
        : await api.pdfCliente(id, separar, previa);
      verPdf(blob, nomePdf(tipo, numero, cliente));
    } catch (e) { const titulo = tipo === "pronta" ? "Pronta entrega" : tipo === "producao" ? "Produção" : "Cliente"; dialog.erro(titulo, e instanceof Error ? e.message : "Não consegui gerar o PDF."); }
  }

  if (!config) return <Backdrop onFechar={onFechar}><div className="ds-win" style={{ width: "min(420px,96vw)" }} onMouseDown={(e) => e.stopPropagation()}><div className="ds-win-body"><div className="ds-muted" style={{ padding: 18 }}>Carregando os pedidos…</div></div></div></Backdrop>;
  return (
    <>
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
                    {feito.temProd && <button className="ds-btn ds-sec" style={{ justifyContent: "flex-start" }} onClick={() => imprimirPedido(feito.id, feito.numero, "producao", undefined, feito.expl ? "Pedidos juntos" : config.pedidos[0].cliente_nome)}><IcoPrinter />Produção{feito.expl ? " (junta)" : ""} — folha da tecelagem</button>}
                    {feito.expl && feito.temProd && <button className="ds-btn ds-sec" style={{ justifyContent: "flex-start" }} onClick={() => imprimirPedido(feito.id, feito.numero, "producao", true, "Pedidos juntos")}><IcoPrinter />Separado por pedido — de quem são as peças</button>}
                    {feito.temPE && <button className="ds-btn ds-sec" style={{ justifyContent: "flex-start" }} onClick={() => imprimirPedido(feito.id, feito.numero, "pronta", undefined, feito.expl ? "Pedidos juntos" : config.pedidos[0].cliente_nome)}><IcoPrinter />Pronta entrega — separação no estoque</button>}
                    <button className="ds-btn ds-sec" style={{ justifyContent: "flex-start" }} onClick={() => imprimirPedido(feito.id, feito.numero, "cliente", feito.expl, feito.expl ? "Pedidos juntos" : config.pedidos[0].cliente_nome)}><IcoPrinter />Cliente — com preço</button>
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
                  <div style={{ marginBottom: config.temBoth[p.id] ? 9 : 0 }}><b className="ds-num">{p.numero_erp}</b> <span className="ds-muted" style={{ fontSize: 13 }}>· <ClienteNome c={p} linha />{p.cidade ? ` · ${cidadeUf(p)}` : ""} · {p.pecas} peças</span></div>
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
    </>
  );
}

// JANELA DO ESTOQUE DO SYNTECH (consultar, diagnóstico e zerar o espelho) — antes ficava dentro da Conferência.
export function JanelaEstoqueSyntech({ onFechar }: { onFechar: () => void }) {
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

  return <JanelaEstoque onFechar={onFechar} sync={sync} syncFresco={sync ? haQuanto(sync.estoque.atualizado_em, sync.agora) : null}
    estBusca={estBusca} setEstBusca={setEstBusca} estRows={estRows} estLoad={estLoad} buscarEstoque={buscarEstoque}
    diag={diag} diagLoad={diagLoad} rodarDiag={rodarDiag} onChecar={carregarSync} onZerar={zerarEspelho} />;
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
  const itens = det ? det.itens.map((it) => ({ produto: it.produto, ref: it.ref, cor: it.cor, tamanho: it.tamanho, qtd: Number(it.qtd) || 0, kit: it.kit, fora: !!it.fora_de_linha, livre: it.saldo_livre ?? 0 })) : [];
  // fora de linha que iria para a tecelagem: o PCP precisa ver antes de aprovar
  const foraNaProducao = itens.filter((it) => it.fora && destinoRef(it.ref, it.kit) !== "pe");
  const avisoFora = foraNaProducao.length > 0 && (
    <div className="ds-alerta" role="alert">
      <b>Produto fora de linha indo para a produção:</b> {foraNaProducao.map((it) => `${it.ref} (pedido ${it.qtd}, saldo livre ${it.livre})`).join("; ")}. Confira antes de aprovar; para decidir depois, use <b>Aceitar (segurar)</b>.
    </div>
  );
  const total = itens.reduce((s, it) => s + (Number(it.qtd) || 0), 0);
  const nPe = (det?.itens || []).filter((it) => destinoRef(it.ref, it.kit) === "pe").reduce((s, it) => s + (Number(it.qtd) || 0), 0);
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
      verPdf(blob, nomePdf(tipo, p.numero_erp, p.cliente_nome));
    } catch (e) { dialog.erro(tipo === "cliente" ? "Cópia do cliente" : "Documento", e instanceof Error ? e.message : "Não consegui gerar o PDF."); }
  }
  async function aceitar() { setOcupado(true); try { await api.erpAceitar(p.id); onConcluido(`Pedido ${p.numero_erp} aceito (segurado).`); } catch { dialog.erro("Não consegui aceitar."); setOcupado(false); } }
  async function recusar() {
    if (!(await dialog.confirmar({ titulo: `Recusar o pedido ${p.numero_erp}?`, texto: "Ele NÃO entra na produção e sai da fila.", okLabel: "Recusar", perigo: true }))) return;
    setOcupado(true);
    try { await api.erpRecusar(p.id); onConcluido(`Pedido ${p.numero_erp} recusado.`); } catch { dialog.erro("Não consegui recusar."); setOcupado(false); }
  }
  async function aprovar() {
    if (!(await conferirAntesDeEnviar([p.id]))) return;
    setOcupado(true);
    try { await api.erpAprovar(p.id, temBoth ? escolha : undefined); onConcluido(temProd ? `Pedido ${p.numero_erp} aprovado — foi para a produção.` : `Pedido ${p.numero_erp} aprovado — foi para a separação.`); }
    catch { dialog.erro("Não consegui aprovar o pedido."); setOcupado(false); }
  }
  const destinoTxt = temBoth ? "Misto (produção + separação)" : temProd ? "Produção (tecelagem)" : "Separação (estoque / pronta entrega)";

  return (<>
    {verTassel && <RomaneioModal tipo="tassel" onFechar={() => setVerTassel(false)} pedido={{ pedido_id: p.id, numero: String(p.numero_erp), cliente_nome: p.cliente_nome, data_pedido: p.data_pedido, data_entrega: dataEntrega || null, reposicao: false, peseirasMantas: 0, almofadasCapas: 0, outros: 0, totalPecas: 0 }} />}
    <Backdrop onFechar={onFechar}>
      <div className="ds-win" style={{ position: "relative", width: "min(900px,96vw)", maxHeight: "90vh" }} onMouseDown={(e) => e.stopPropagation()}>
        <div className="ds-win-t"><IcoDoc /><span className="ds-tt">Pedido {p.numero_erp} — {textoCliente(p)}</span>
          <span className="ds-mw"><button className="ds-wc ds-cl" onClick={onFechar} title="Fechar"><IcoClose /></button></span></div>
        <div className="ds-steps">
          {passos.map((s, i) => (<div key={s} className={"ds-step" + (s === passo ? " ds-on" : i < idx ? " ds-done" : "")}><span className="ds-stepn">{i + 1}</span>{ROT_PASSO[s]}</div>))}
        </div>
        <div className="ds-win-body" style={{ minHeight: 320 }}>
          {!pronto ? (
            carregando ? <div className="ds-muted" style={{ display: "flex", alignItems: "center", justifyContent: "center", height: 220 }}>Carregando itens…</div>
              : <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 11, height: 220, color: "var(--ds-muted)" }}><span>Não consegui carregar os itens.</span><button className="ds-btn ds-sm ds-sec" onClick={carregar}><IcoRefresh s={14} />Tentar de novo</button></div>
          ) : passo === "conferencia" ? (<>
            {avisoFora}
            <div className="ds-fgrid ds-c3" style={{ marginBottom: 14 }}>
              <div className="ds-field ds-ro"><label>Cliente</label><div className="ds-ro-cli"><ClienteNome c={p} sinalizar /></div></div>
              <div className="ds-field ds-ro"><label>Representante</label><input readOnly value={p.representante || "—"} /></div>
              <div className="ds-field ds-ro"><label>Cidade / UF</label><input readOnly value={(p.cidade || "").trim() ? `${p.cidade}${p.uf ? "/" + p.uf : ""}` : "—"} /></div>
              <div className="ds-field ds-ro"><label>Emissão</label><input readOnly value={dataBR(p.data_pedido)} /></div>
              <div className="ds-field"><label>Data de entrega</label><input type="date" value={dataEntrega} onChange={(e) => salvarData(e.target.value)} /></div>
              <div className="ds-field ds-ro"><label>Tipo</label><input readOnly value={temBoth ? "Misto" : temProd ? "Produção" : "Pronta entrega"} /></div>
            </div>
            <table className="ds-itab">
              <thead><tr><th>Código</th><th>Produto / tamanho</th><th>Cor</th><th className="ds-r">Qtd</th><th>Destino</th></tr></thead>
              <tbody>{itens.map((it, i) => (
                <tr key={i}><td className="ds-ref"><RefProduto valor={it.ref} /></td><td>{nomeConf(it.produto)}{tamanhoCatalogo(it.tamanho, it.produto) ? ` · ${tamanhoCatalogo(it.tamanho, it.produto)}` : ""}{it.fora && <> <span className="ds-badge ds-fora">Fora de linha · saldo {it.livre}</span></>}</td><td>{escrita(it.cor) || "—"}</td>
                  <td className="ds-r ds-num" style={{ fontWeight: 700 }}>{it.qtd}</td>
                  <td>{destinoRef(it.ref, it.kit) === "pe" ? <span className="ds-badge ds-tec">Pronta entrega</span> : <span className="ds-badge ds-prod">Produção</span>}</td></tr>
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
            {avisoFora}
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
                  <tbody>{estRows.slice(0, 60).map((r, i) => { const n = Number(r.saldo) || 0; return <tr key={i}><td>{escrita(r.produto) || "—"}</td><td className="ds-ref">{r.ref || "—"}</td><td>{escrita(r.cor) || "—"}</td><td className="ds-num">{r.tamanho || "—"}</td><td className={"ds-r ds-num" + (n <= 0 ? " ds-zero" : "")} style={{ fontWeight: 700 }}>{n.toLocaleString("pt-BR")}</td><td className="ds-num ds-muted">{dataBR(r.atualizado_em)}</td></tr>; })}</tbody></table>}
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
                <tbody>{diag.produtos.map((pr, i) => { let nc = 0, nt = 0; try { nc = (JSON.parse(pr.cores || "[]") as unknown[]).length; } catch { /* */ } try { nt = (JSON.parse(pr.tamanhos || "[]") as unknown[]).length; } catch { /* */ } return <tr key={i}><td className="ds-ref">{pr.ref}</td><td>{escrita(pr.nome)}</td><td className="ds-r ds-num">{pr.estoque_geral ?? "—"}</td><td className="ds-r ds-num">{nc}</td><td className="ds-r ds-num">{nt}</td><td>{pr.inativo ? "sim" : "não"}</td></tr>; })}</tbody></table>
              <div className="ds-seclab">Receita do(s) kit(s)</div>
              <table className="ds-itab" style={{ marginBottom: 14 }}><thead><tr><th>Kit</th><th>Componente</th><th className="ds-r">Qtd</th><th>Tam</th></tr></thead>
                <tbody>{diag.receita.length ? diag.receita.map((r, i) => <tr key={i}><td className="ds-ref">{r.kit_ref}</td><td>{r.componente_ref}</td><td className="ds-r ds-num">{r.quantidade}</td><td>{r.tamanho || "—"}</td></tr>) : <tr><td colSpan={4} className="ds-muted">nenhum kit</td></tr>}</tbody></table>
              <div className="ds-seclab">Saldo por cor e tamanho (erp_estoque)</div>
              {Object.keys(diag.estoque_por_peca).length === 0 && <div className="ds-muted" style={{ fontSize: 12.5 }}>nenhuma peça com saldo no espelho</div>}
              {Object.entries(diag.estoque_por_peca).map(([ref, rows]) => (
                <div key={ref} style={{ marginBottom: 10 }}>
                  <div style={{ fontWeight: 700, fontSize: 12.5, marginBottom: 4 }}>{ref} <span className="ds-muted" style={{ fontWeight: 400 }}>({rows.length} linha{rows.length === 1 ? "" : "s"})</span></div>
                  <table className="ds-itab"><thead><tr><th>Tam.</th><th>Cor</th><th className="ds-r">Saldo</th></tr></thead>
                    <tbody>{rows.map((e, i) => <tr key={i}><td className="ds-num">{e.tamanho || "—"}</td><td>{escrita(e.cor) || "—"}</td><td className="ds-r ds-num" style={{ fontWeight: 700 }}>{(Number(e.saldo) || 0).toLocaleString("pt-BR")}</td></tr>)}</tbody></table>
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
