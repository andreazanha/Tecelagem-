import { Fragment, useEffect, useMemo, useState } from "react";
import { api, type Cor } from "../api";
import { EstoqueScanner } from "../components/EstoqueScanner";
import { imprimirEtiquetasQR } from "../qrPrint";
import { getUser, podeFuncao } from "../auth";
import { dialog } from "../ds/dialog";
import "../tecelagem-nova.css";

// ESTOQUE DE FIOS (kg por cor) — visual padrão dos setores: indicadores compactos, barra de ferramentas, tabela única agrupada
// por tipo de fio (composição) e rodapé. Fica dentro de Estoque › Matéria-prima, que desenha o cabeçalho e as abas.
// Regras inalteradas: só cores com tipo de fio; entrada/ajuste manual; baixa por pedido automática; QR por cor.

// Formata kg com até 3 casas (ex.: 12,5 kg · 0,75 kg).
const kg = (n: number | undefined) => (Number(n) || 0).toLocaleString("pt-BR", { maximumFractionDigits: 3 });
const saldoDe = (c: Cor) => Number(c.saldo) || 0;
// o banco grava em UTC; mostra DD/MM/AAAA HH:MM no horário do computador
function quando(s: string) {
  const d = new Date((s || "").replace(" ", "T") + (/[zZ]|[+-]\d\d:?\d\d$/.test(s || "") ? "" : "Z"));
  return Number.isNaN(d.getTime()) ? s : d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(",", "");
}

const IcoSearch = () => <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z" /><path d="M20 20l-3.2-3.2" /></svg>;
const IcoScan = () => <svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M7 12h10" /></svg>;
const IcoQR = () => <svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h-3zM20 14v.01M14 20v.01M17 21h4v-4" /></svg>;

type Mov = { tipo: string; quantidade: number; motivo: string | null; pedido_id: string | null; criado_em: string };
type Sit = "todas" | "com" | "sem";

export function FioPorCor() {
  const [cores, setCores] = useState<Cor[]>([]);
  const [busca, setBusca] = useState("");
  const [carregando, setCarregando] = useState(true);
  // Modal de movimento (entrada/ajuste) e de extrato.
  const [movCor, setMovCor] = useState<Cor | null>(null);
  const [movTipo, setMovTipo] = useState<"entrada" | "ajuste">("entrada");
  const [movQtd, setMovQtd] = useState("");
  const [movMotivo, setMovMotivo] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [extratoCor, setExtratoCor] = useState<string | null>(null);
  const [extrato, setExtrato] = useState<Mov[]>([]);
  const [scan, setScan] = useState(false);
  const [fioSel, setFioSel] = useState("");
  const [sit, setSit] = useState<Sit>("todas");

  function recarregar() { setCarregando(true); api.listarCores().then(setCores).catch(() => {}).finally(() => setCarregando(false)); }
  useEffect(recarregar, []);

  // Só cores com tipo de fio definido (é o estoque de fio). Os indicadores acompanham o filtro de tipo de fio.
  const comFio = useMemo(() => cores.filter((c) => c.fio_nome), [cores]);
  const fios = useMemo(() => [...new Set(comFio.map((c) => c.fio_nome as string))].sort((a, b) => a.localeCompare(b)), [comFio]);
  const base = useMemo(() => comFio.filter((c) => !fioSel || c.fio_nome === fioSel), [comFio, fioSel]);
  const totalKg = base.reduce((s, c) => s + saldoDe(c), 0);
  const nCom = base.filter((c) => saldoDe(c) > 0).length;
  const nSem = base.length - nCom;

  // Agrupa por tipo de fio (composição).
  const { grupos, lista } = useMemo(() => {
    const f = busca.trim().toLowerCase();
    const lista = base.filter((c) => `${c.nome} ${c.codigo || ""}`.toLowerCase().includes(f) && (sit === "todas" || (sit === "com" ? saldoDe(c) > 0 : saldoDe(c) <= 0)));
    const map = new Map<string, Cor[]>();
    for (const c of lista) { const k = c.fio_nome || "—"; if (!map.has(k)) map.set(k, []); map.get(k)!.push(c); }
    return { grupos: [...map.entries()].sort((a, b) => a[0].localeCompare(b[0])), lista };
  }, [base, busca, sit]);
  const filtrando = !!(busca.trim() || fioSel || sit !== "todas");
  const podeEntrada = podeFuncao(getUser(), "estoque.entrada");
  const podeAjuste = podeFuncao(getUser(), "estoque.ajuste");

  function abrirMov(cor: Cor, tipo: "entrada" | "ajuste") {
    setMovCor(cor); setMovTipo(tipo);
    setMovQtd(tipo === "ajuste" ? String(cor.saldo ?? 0) : "");
    setMovMotivo("");
  }
  async function salvarMov() {
    if (!movCor) return;
    const q = Number((movQtd || "").replace(",", "."));
    if (isNaN(q) || (movTipo === "entrada" && q <= 0)) { dialog.erro("Informe os kg."); return; }
    if (movTipo === "ajuste" && !movMotivo.trim()) { dialog.erro("Escreva o motivo do ajuste."); return; }
    setSalvando(true);
    try {
      const r = await api.movFio(movCor.nome, { tipo: movTipo, quantidade: q, motivo: movMotivo.trim() || undefined });
      setCores((cs) => cs.map((c) => (c.nome === movCor.nome ? { ...c, saldo: r.saldo } : c)));
      setMovCor(null);
    } catch (e) { const m = (e as Error)?.message || ""; dialog.erro(m.startsWith("Nada foi") ? m : "Não consegui salvar o movimento."); }
    finally { setSalvando(false); }
  }
  async function abrirExtrato(nome: string) {
    setExtratoCor(nome); setExtrato([]);
    try { setExtrato(await api.movimentosFio(nome)); } catch { /* ignore */ }
  }

  const rotuloMov = (m: Mov) =>
    m.pedido_id ? (m.quantidade < 0 ? `Baixa · pedido ${m.pedido_id}` : `Estorno · pedido ${m.pedido_id}`)
      : m.tipo === "entrada" ? "Entrada" : m.tipo === "baixa" ? "Baixa manual" : "Ajuste";

  const ind = (k: Sit, n: number, rotulo: string, cor = "") => (
    <button type="button" className={"tnv-ki" + (sit === k ? " on" : "")} onClick={() => setSit(k)}><span className={"kn " + cor}>{n}</span><span className="kl">{rotulo}</span></button>
  );

  return (
    <>
      <div className="tnv-kstrip tnv-k4">
        {ind("todas", base.length, "Cores cadastradas")}
        <div className="tnv-ki tnv-ki-fixo"><span className="kn teal">{kg(totalKg)}</span><span className="kl">Total em estoque (kg)</span></div>
        {ind("com", nCom, "Cores com estoque", "green")}
        {ind("sem", nSem, "Cores sem estoque", "red")}
      </div>

      <div className="tnv-tools">
        <label className="tnv-search"><IcoSearch /><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nome ou código da cor…" /></label>
        <select className="tnv-sel" value={fioSel} onChange={(e) => setFioSel(e.target.value)} aria-label="Tipo de fio">
          <option value="">Todos os tipos de fio</option>
          {fios.map((f) => <option key={f} value={f}>{f}</option>)}
        </select>
        <select className="tnv-sel" value={sit} onChange={(e) => setSit(e.target.value as Sit)} aria-label="Situação do estoque">
          <option value="todas">Todas as situações</option>
          <option value="com">Com estoque</option>
          <option value="sem">Sem estoque</option>
        </select>
        <span className="tnv-fsp" />
        <button className="tnv-tbtn" onClick={() => setScan(true)}><IcoScan />Escanear</button>
        <button className="tnv-tbtn" disabled={comFio.length === 0} title="Imprime o QR de todas as cores com tipo de fio" onClick={() => imprimirEtiquetasQR(comFio.map((c) => ({ url: `${location.origin}/estoque-scan?f=fio&cor=${encodeURIComponent(c.nome)}`, titulo: c.nome, sub: c.fio_nome || "" })))}><IcoQR />Imprimir QR</button>
      </div>

      <div className="tnv-tblbox">
        <div className="tnv-scroll">
          {carregando ? <div className="tnv-vaz2">Carregando…</div> : grupos.length === 0 ? (
            <div className="tnv-vaz2">{filtrando ? "Nenhuma cor para esse filtro." : "Nenhuma cor com tipo de fio definido. (Defina o tipo de fio das cores no cadastro de Cores.)"}</div>
          ) : (
            <table className="tnv-grid tnv-fios">
              <colgroup><col /><col className="c-cod" /><col className="c-saldo" /><col className="c-ac" /></colgroup>
              <thead><tr><th>Cor</th><th>Código</th><th className="r">Saldo (kg)</th><th className="c">Ações</th></tr></thead>
              <tbody>
                {grupos.map(([fio, cs]) => (
                  <Fragment key={fio}>
                    <tr className="tnv-grupo"><td colSpan={4}><b>{fio}</b><span>{cs.length} {cs.length === 1 ? "cor" : "cores"} · {kg(cs.reduce((s, c) => s + saldoDe(c), 0))} kg</span></td></tr>
                    {cs.map((c, i) => (
                      <tr key={c.nome} className={i % 2 ? "alt" : ""}>
                        <td title={c.nome}><span className={"tnv-amostra" + (c.hex || c.foto_key ? "" : " vazia")} style={c.foto_key ? { backgroundImage: `url("/api/cores/${encodeURIComponent(c.nome)}/foto")` } : c.hex ? { background: c.hex } : undefined} /><b>{c.nome}</b></td>
                        <td className="tnv-num">{c.codigo || "—"}</td>
                        <td className={"r tnv-num tnv-saldo " + (saldoDe(c) > 0 ? "pos" : "zero")}>{kg(c.saldo)}</td>
                        <td>
                          <div className="tnv-acts3">
                            {podeEntrada ? <button className="tnv-ab pri" onClick={() => abrirMov(c, "entrada")}>Entrada</button> : <span />}
                            {podeAjuste ? <button className="tnv-ab sec" onClick={() => abrirMov(c, "ajuste")}>Ajustar</button> : <span />}
                            <button className="tnv-ab sec" onClick={() => abrirExtrato(c.nome)}>Extrato</button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="tnv-foot acoes">
        <span>Cores exibidas: <b>{lista.length}</b></span>
        <span>Saldo exibido: <b className="tnv-num">{kg(lista.reduce((s, c) => s + saldoDe(c), 0))} kg</b></span>
        <span className="sp" />
        <span>A baixa por pedido é automática. Escaneie o QR para dar entrada ou saída no celular.</span>
      </div>

      {scan && <EstoqueScanner onFechar={() => setScan(false)} />}

      {/* Janela entrada/ajuste */}
      {movCor && (
        <div className="rj-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) setMovCor(null); }}>
          <div className="rj tnv-rj-peq">
            <div className="rj-h"><b>{movTipo === "entrada" ? "Entrada de fio" : "Ajustar saldo"} · {movCor.nome}</b><button type="button" onClick={() => setMovCor(null)}>Fechar</button></div>
            <div className="rj-b">
              <p className="tnv-rj-nota">{movCor.fio_nome} · saldo atual <b>{kg(movCor.saldo)} kg</b></p>
              <div className="rj-g c2">
                <label className="rj-c s2"><span>{movTipo === "entrada" ? "Quilos que chegaram (kg)" : "Novo saldo (kg)"}</span>
                  <input type="number" min={0} step="any" autoFocus value={movQtd} placeholder="Ex.: 12,5" onChange={(e) => setMovQtd(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") salvarMov(); }} />
                </label>
                <label className="rj-c s2"><span>{movTipo === "ajuste" ? "Motivo do ajuste (obrigatório)" : "Observação (opcional)"}</span>
                  <input value={movMotivo} placeholder="Ex.: Nota 1234 / fornecedor" onChange={(e) => setMovMotivo(e.target.value.charAt(0).toUpperCase() + e.target.value.slice(1))} />
                </label>
              </div>
            </div>
            <div className="rj-f"><span className="sp" /><button type="button" className="rj-btn" onClick={() => setMovCor(null)}>Cancelar</button><button type="button" className="rj-btn pri" disabled={salvando} onClick={salvarMov}>{salvando ? "Salvando…" : "Salvar"}</button></div>
          </div>
        </div>
      )}

      {/* Janela extrato */}
      {extratoCor && (
        <div className="rj-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) setExtratoCor(null); }}>
          <div className="rj tnv-rj-med">
            <div className="rj-h"><b>Extrato · {extratoCor}</b><button type="button" onClick={() => setExtratoCor(null)}>Fechar</button></div>
            <div className="rj-b">
              {extrato.length === 0 ? <p className="tnv-rj-nota">Sem movimentos ainda.</p> : (
                <table className="rj-tb">
                  <thead><tr><th>Quando</th><th>Movimento</th><th className="r">kg</th></tr></thead>
                  <tbody>
                    {extrato.map((m, i) => (
                      <tr key={i}>
                        <td style={{ whiteSpace: "nowrap" }}>{quando(m.criado_em)}</td>
                        <td>{rotuloMov(m)}{m.motivo ? ` · ${m.motivo}` : ""}</td>
                        <td className={"r tnv-saldo " + (m.quantidade < 0 ? "zero" : "pos")}>{m.quantidade > 0 ? "+" : ""}{kg(m.quantidade)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <div className="rj-f"><span className="sp" /><button type="button" className="rj-btn" onClick={() => setExtratoCor(null)}>Fechar</button></div>
          </div>
        </div>
      )}
    </>
  );
}
