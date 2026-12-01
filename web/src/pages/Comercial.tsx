import { Fragment, useEffect, useMemo, useState } from "react";
import { api, type Representante, type ComercialVendas, type ComercialDetalhe, type VendaRep, type DiagnosticoCarteira } from "../api";
import { getUser, pode } from "../auth";
import { dialog } from "../ds/dialog";
import "../tecelagem-nova.css";

type Aba = "visao" | "representantes" | "vendas" | "relatorios" | "automacoes";

const brl = (n: number) =>
  "R$ " + (Number(n) || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nInt = (n: number) => (Number(n) || 0).toLocaleString("pt-BR");
const dataBr = (s?: string | null) => {
  if (!s) return "—";
  const d = s.slice(0, 10).split("-");
  return d.length === 3 ? `${d[2]}/${d[1]}/${d[0]}` : s;
};
const norm = (s?: string | null) => String(s ?? "").trim().toLowerCase();

// Primeiro e último dia do mês corrente (YYYY-MM-DD) — período padrão do dashboard.
function mesCorrente(): { de: string; ate: string } {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  const ano = d.getFullYear();
  const mes = d.getMonth();
  const primeiro = `${ano}-${p(mes + 1)}-01`;
  const ultimo = new Date(ano, mes + 1, 0);
  const ate = `${ultimo.getFullYear()}-${p(ultimo.getMonth() + 1)}-${p(ultimo.getDate())}`;
  return { de: primeiro, ate };
}

// Ícones Lucide (inline) — leves e padronizados.
function Ic({ d, size = 16 }: { d: string; size?: number }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" style={{ flex: "0 0 auto" }}><path d={d} /></svg>;
}
const ICON = {
  visao: "M3 3v18h18M7 14l3-3 3 3 5-6",
  reps: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 7a4 4 0 1 0 0 0zM22 21v-2a4 4 0 0 0-3-3.87",
  vendas: "M3 3v18h18M19 9l-5 5-4-4-4 4",
  relat: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M16 13H8M16 17H8",
  auto: "M13 2 3 14h9l-1 8 10-12h-9z",
  busca: "M11 11m-8 0a8 8 0 1 0 16 0a8 8 0 1 0-16 0M21 21l-4.3-4.3",
  mais: "M12 5v14M5 12h14",
};

export function Comercial() {
  const u = getUser();
  const verDash = pode(u, "vendas-dashboard");
  const verReps = pode(u, "representantes");
  const abas: { id: Aba; label: string; icon: keyof typeof ICON; ok: boolean }[] = [
    { id: "visao", label: "Visão geral", icon: "visao", ok: verDash },
    { id: "representantes", label: "Representantes", icon: "reps", ok: verReps },
    { id: "vendas", label: "Vendas", icon: "vendas", ok: verDash },
    { id: "relatorios", label: "Relatórios", icon: "relat", ok: verReps },
    { id: "automacoes", label: "Automações", icon: "auto", ok: verReps },
  ];
  const disp = abas.filter((a) => a.ok);
  const abaInicial = (): Aba => {
    const salva = localStorage.getItem("comercial-aba") as Aba | null;
    if (salva && disp.some((a) => a.id === salva)) return salva;
    return disp[0]?.id ?? "visao";
  };
  const [aba, setAba] = useState<Aba>(abaInicial);
  function mudar(a: Aba) { setAba(a); localStorage.setItem("comercial-aba", a); }

  // Padrão ERP (mesmo da Gestão de Catálogos e da Tecelagem): faixa azul-marinho compacta + abas retas + área principal.
  return (
    <div className="quadro-page tec-nova gcm">
      <div className="tnv tnv-app" style={{ height: "calc(100vh - 150px)", display: "flex", flexDirection: "column" }}>
        <div className="tnv-faixa">
          <span className="tnv-fic"><Ic d={ICON.reps} size={18} /></span>
          <h1>Central de Representantes</h1>
          <span className="tnv-fsp" />
          <span style={{ fontSize: 12, color: "#9fb0cc" }}>Comercial › {disp.find((a) => a.id === aba)?.label}</span>
        </div>
        <div className="gc-tabs">
          {disp.map((a) => <button key={a.id} type="button" className={aba === a.id ? "on" : ""} onClick={() => mudar(a.id)}>{a.label}</button>)}
        </div>
        {aba === "representantes" ? <AbaRepresentantes /> : (
          <div className="rp-corpo">
            {aba === "visao" && <AbaDashboard />}
            {aba === "vendas" && <AbaVendas />}
            {aba === "relatorios" && <AbaRelatorios />}
            {aba === "automacoes" && <AbaAutomacoes />}
          </div>
        )}
      </div>
    </div>
  );
}

// ── VISÃO GERAL — dashboard de vendas por representante (ranking + drill-down) ────
function AbaDashboard() {
  const inicial = useMemo(mesCorrente, []);
  const [de, setDe] = useState(inicial.de);
  const [ate, setAte] = useState(inicial.ate);
  const [dados, setDados] = useState<ComercialVendas | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState("");

  function carregar() {
    setCarregando(true); setErro("");
    api.vendasComercial({ de, ate }).then(setDados).catch((e) => setErro((e as Error).message)).finally(() => setCarregando(false));
  }
  useEffect(() => { carregar(); /* eslint-disable-next-line */ }, []);

  const lista = dados?.lista || [];
  const totais = dados?.totais || { pedidos: 0, pecas: 0, valor: 0 };
  const maxValor = lista.reduce((m, g) => Math.max(m, g.valor), 0) || 1;
  const semRep = lista.filter((g) => !g.vendedor || norm(g.vendedor) === "sem vendedor" || norm(g.vendedor) === "").reduce((s, g) => s + g.valor, 0);

  const [aberto, setAberto] = useState<string | null>(null);
  const [detalhe, setDetalhe] = useState<ComercialDetalhe | null>(null);
  const [carrDet, setCarrDet] = useState(false);
  function abrirDetalhe(vendedor: string) {
    if (aberto === vendedor) { setAberto(null); setDetalhe(null); return; }
    setAberto(vendedor); setDetalhe(null); setCarrDet(true);
    api.vendasDetalhe(vendedor, { de, ate }).then(setDetalhe).catch((e) => setErro((e as Error).message)).finally(() => setCarrDet(false));
  }

  return (
    <div className="com-card">
      <div className="com-filtros">
        <label className="campo"><span>De</span><input type="date" value={de} onChange={(e) => setDe(e.target.value)} /></label>
        <label className="campo"><span>Até</span><input type="date" value={ate} onChange={(e) => setAte(e.target.value)} /></label>
        <button className="btn btn-primary" onClick={carregar} disabled={carregando}>{carregando ? "Carregando…" : "Aplicar"}</button>
      </div>

      {erro && <div className="aviso-erro">{erro}</div>}

      <div className="com-kpis">
        <div className="com-kpi"><div className="k-lbl">Faturamento no mês</div><div className="k-val">{brl(totais.valor)}</div></div>
        <div className="com-kpi"><div className="k-lbl">Pedidos</div><div className="k-val">{nInt(totais.pedidos)}</div></div>
        <div className="com-kpi"><div className="k-lbl">Representantes com venda</div><div className="k-val">{nInt(lista.length)}</div></div>
        <div className="com-kpi"><div className="k-lbl">Vendas sem representante</div><div className="k-val" style={{ color: semRep > 0 ? "#b45309" : undefined }}>{brl(semRep)}</div></div>
      </div>

      {lista.length === 0 ? <p className="muted" style={{ padding: "8px 2px" }}>Nenhuma venda no período.</p> : (
        <table className="table">
          <thead><tr>
            <th>#</th><th>Representante</th>
            <th style={{ textAlign: "right" }}>Pedidos</th><th style={{ textAlign: "right" }}>Peças</th>
            <th style={{ textAlign: "right" }}>Faturamento</th><th style={{ width: "24%" }}>Participação</th>
          </tr></thead>
          <tbody>
            {lista.map((g, i) => (
              <Fragment key={g.vendedor}>
                <tr style={{ cursor: "pointer" }} onClick={() => abrirDetalhe(g.vendedor)} title="Ver os pedidos deste representante">
                  <td>{i + 1}º</td>
                  <td><span style={{ display: "inline-block", width: 14 }}>{aberto === g.vendedor ? "▾" : "▸"}</span> <strong>{g.vendedor || "— sem representante —"}</strong></td>
                  <td style={{ textAlign: "right" }}>{nInt(g.pedidos)}</td>
                  <td style={{ textAlign: "right" }}>{nInt(g.pecas)}</td>
                  <td style={{ textAlign: "right" }}>{brl(g.valor)}</td>
                  <td>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <div style={{ flex: 1, background: "var(--bg-soft,#eef0f3)", borderRadius: 6, overflow: "hidden", height: 12 }}>
                        <div style={{ width: `${Math.round((g.valor / maxValor) * 100)}%`, height: "100%", background: "#2563eb" }} />
                      </div>
                      <span className="muted" style={{ fontSize: 11.5, minWidth: 34, textAlign: "right" }}>{Math.round((g.valor / (totais.valor || 1)) * 100)}%</span>
                    </div>
                  </td>
                </tr>
                {aberto === g.vendedor && <tr><td colSpan={6} style={{ background: "var(--bg-soft,#fafafa)", padding: 0 }}><DetalheRep detalhe={detalhe} carregando={carrDet} /></td></tr>}
              </Fragment>
            ))}
          </tbody>
          <tfoot><tr>
            <td colSpan={2}><strong>Total</strong></td>
            <td style={{ textAlign: "right" }}><strong>{nInt(totais.pedidos)}</strong></td>
            <td style={{ textAlign: "right" }}><strong>{nInt(totais.pecas)}</strong></td>
            <td style={{ textAlign: "right" }}><strong>{brl(totais.valor)}</strong></td><td></td>
          </tr></tfoot>
        </table>
      )}
    </div>
  );
}

function DetalheRep({ detalhe, carregando }: { detalhe: ComercialDetalhe | null; carregando: boolean }) {
  if (carregando) return <div style={{ padding: 16 }} className="muted">Carregando pedidos…</div>;
  if (!detalhe || detalhe.pedidos.length === 0) return <div style={{ padding: 16 }} className="muted">Sem pedidos no período.</div>;
  return (
    <div style={{ padding: 12 }}>
      <table className="table" style={{ margin: 0 }}>
        <thead><tr>
          <th>Pedido</th><th>Cliente</th><th>Data</th>
          <th style={{ textAlign: "right" }}>Qtd</th><th style={{ textAlign: "right" }}>Valor</th><th style={{ textAlign: "center" }}>Cliente</th>
        </tr></thead>
        <tbody>
          {detalhe.pedidos.map((p) => (
            <tr key={p.id}>
              <td>{p.numero || "—"}</td><td>{p.cliente}</td><td>{dataBr(p.data)}</td>
              <td style={{ textAlign: "right" }}>{nInt(p.pecas)}</td><td style={{ textAlign: "right" }}>{brl(p.valor)}</td>
              <td style={{ textAlign: "center" }}>{p.clienteNovo
                ? <span style={{ background: "#1f9d55", color: "#fff", padding: "2px 8px", borderRadius: 10, fontSize: 12 }}>NOVO</span>
                : <span className="muted" style={{ fontSize: 12 }}>recorrente</span>}</td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr>
          <td colSpan={3}><strong>{detalhe.totais.novos} cliente(s) novo(s)</strong></td>
          <td style={{ textAlign: "right" }}><strong>{nInt(detalhe.totais.pecas)}</strong></td>
          <td style={{ textAlign: "right" }}><strong>{brl(detalhe.totais.valor)}</strong></td><td></td>
        </tr></tfoot>
      </table>
    </div>
  );
}

// ── REPRESENTANTES — listagem profissional + cadastro ────────────────────────────
const VAZIO: Partial<Representante> = { nome: "", whatsapp: "", email: "", observacao: "", ufs: "", cidades: "", comissao: null, meta_pecas: 0, instagram: "", ativo: 1, ve_todos: 0 };

// Telefone legível: (51) 99962-1716. Tira o 55 do país; se não for um número de 10/11 dígitos, mostra como veio.
const foneBr = (s?: string | null) => {
  let d = String(s ?? "").replace(/\D/g, "");
  if (!d) return "";
  if (d.length >= 12 && d.startsWith("55")) d = d.slice(2);
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return String(s);
};
const semAcento = (s?: string | null) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const UF_NORTE = new Set(["AC", "AP", "AM", "PA", "RO", "RR", "TO", "AL", "BA", "CE", "MA", "PB", "PE", "PI", "RN", "SE"]);
// Região comercial (só informação, calculada pelos estados; mesma regra do preço Sul/Norte do catálogo).
const regiaoDosEstados = (ufs?: string | null) => {
  const l = String(ufs ?? "").toUpperCase().split(/[,;\s]+/).filter((u) => /^[A-Z]{2}$/.test(u));
  if (!l.length) return "—";
  const norte = l.some((u) => UF_NORTE.has(u)), sul = l.some((u) => !UF_NORTE.has(u));
  return norte && sul ? "Sul e Norte" : norte ? "Norte" : "Sul";
};
const IC_PEN = "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z";
const IC_POWER = "M12 2v10M18.4 6.6a9 9 0 1 1-12.8 0";
const IC_TRASH = "M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6";
const IC_CHEV = "m9 6 6 6-6 6";
const IC_SYN = "M21 12a9 9 0 1 1-3-6.7M21 3v6h-6";
const IC_MAN = "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0";
const IC_WARN = "M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0ZM12 9v4M12 17h.01";

function AbaRepresentantes() {
  const [lista, setLista] = useState<Representante[]>([]);
  const [vendasMes, setVendasMes] = useState<Record<string, VendaRep>>({});
  const [carregando, setCarregando] = useState(true);
  const [edit, setEdit] = useState<Partial<Representante> | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [fUf, setFUf] = useState("");
  const [fSit, setFSit] = useState<"todos" | "ativo" | "inativo">("ativo");
  const [ordem, setOrdem] = useState<"nome" | "faturamento">("nome");
  const [verId, setVerId] = useState<string | null>(null);
  const [diag, setDiag] = useState(false);

  function carregar() {
    setCarregando(true);
    api.listarRepresentantes().then(setLista).catch((e) => setErro((e as Error).message)).finally(() => setCarregando(false));
    const m = mesCorrente();
    api.vendasComercial({ de: m.de, ate: m.ate }).then((d) => {
      const map: Record<string, VendaRep> = {};
      (d.lista || []).forEach((v) => { map[norm(v.vendedor)] = v; });
      setVendasMes(map);
    }).catch(() => {});
  }
  useEffect(carregar, []);

  async function salvar() {
    if (!edit?.nome?.trim()) { setErro("Informe o nome do representante."); return; }
    setSalvando(true); setErro("");
    try { await api.salvarRepresentante(edit); setEdit(null); carregar(); }
    catch (e) { setErro((e as Error).message); } finally { setSalvando(false); }
  }
  async function alternarAtivo(r: Representante) {
    const ativando = !(r.ativo ?? 1);
    if (!ativando && !(await dialog.confirmar({ titulo: `Desativar "${r.nome}"?`, texto: "Ele deixa de entrar no portal e nas listas de ativos. Dá para reativar depois.", okLabel: "Desativar", perigo: true }))) return;
    await api.ativarRepresentante(r.id, ativando); carregar();
  }
  async function excluir(r: Representante) {
    if (!(await dialog.confirmar({ titulo: `Excluir "${r.nome}"?`, texto: "As vendas dele continuam no histórico. Isso não pode ser desfeito.", okLabel: "Excluir", perigo: true }))) return;
    await api.excluirRepresentante(r.id); carregar();
  }

  // Avisos de conferência (SÓ leitura): sem nome, possível duplicado (mesmo nome/e-mail) e mesmo WhatsApp. Nada é alterado.
  const avisos = useMemo(() => {
    const cont = (f: (r: Representante) => string) => { const m = new Map<string, number>(); lista.forEach((r) => { const k = f(r); if (k) m.set(k, (m.get(k) || 0) + 1); }); return m; };
    const nomes = cont((r) => semAcento(r.nome)), emails = cont((r) => norm(r.email)), zaps = cont((r) => String(r.whatsapp ?? "").replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, ""));
    const out: Record<string, string> = {};
    lista.forEach((r) => {
      const nn = semAcento(r.nome); const z = String(r.whatsapp ?? "").replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
      if (!nn || nn.length < 2) out[r.id] = "Cadastro sem nome (veio do Syntech com nome vazio).";
      else if ((nomes.get(nn) || 0) > 1) out[r.id] = "Possível duplicado: outro cadastro com o mesmo nome.";
      else if (norm(r.email) && (emails.get(norm(r.email)) || 0) > 1) out[r.id] = "Possível duplicado: outro cadastro com o mesmo e-mail.";
      else if (z.length >= 8 && (zaps.get(z) || 0) > 1) out[r.id] = "Mesmo WhatsApp de outro representante.";
    });
    return out;
  }, [lista]);

  // UFs disponíveis pro filtro.
  const ufsDisp = useMemo(() => {
    const s = new Set<string>();
    lista.forEach((r) => (r.ufs || "").split(/[,;\s]+/).forEach((u) => { const x = u.trim().toUpperCase(); if (/^[A-Z]{2}$/.test(x)) s.add(x); }));
    return [...s].sort();
  }, [lista]);

  const fatDe = (r: Representante) => vendasMes[norm(r.nome)]?.valor || 0;
  const filtrada = useMemo(() => {
    const t = busca.trim().toLowerCase();
    return lista
      .filter((r) => fSit === "todos" || (fSit === "ativo" ? (r.ativo ?? 1) : !(r.ativo ?? 1)))
      .filter((r) => !fUf || (r.ufs || "").toUpperCase().split(/[,;\s]+/).includes(fUf))
      .filter((r) => !t || [r.nome, r.whatsapp, r.email, r.cidades, r.ufs, r.codigo_erp].some((x) => String(x ?? "").toLowerCase().includes(t)))
      .sort((a, b) => ordem === "faturamento" ? fatDe(b) - fatDe(a) : String(a.nome).localeCompare(String(b.nome)));
    // eslint-disable-next-line
  }, [lista, busca, fUf, fSit, ordem, vendasMes]);

  const nAtivos = lista.filter((r) => r.ativo ?? 1).length;
  const totFat = filtrada.reduce((s, r) => s + fatDe(r), 0);

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      <div className="tnv-tools" style={{ flexWrap: "nowrap" }}>
        <label className="tnv-search"><Ic d={ICON.busca} size={15} /><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nome, cidade, WhatsApp…" /></label>
        <select className="rp-sel" value={fUf} onChange={(e) => setFUf(e.target.value)}><option value="">Todos os estados</option>{ufsDisp.map((x) => <option key={x} value={x}>{x}</option>)}</select>
        <select className="rp-sel" value={fSit} onChange={(e) => setFSit(e.target.value as "todos" | "ativo" | "inativo")}><option value="ativo">Ativos</option><option value="inativo">Inativos</option><option value="todos">Todos</option></select>
        <select className="rp-sel" value={ordem} onChange={(e) => setOrdem(e.target.value as "nome" | "faturamento")}><option value="nome">Ordenar: Nome</option><option value="faturamento">Ordenar: Faturamento</option></select>
        <span style={{ flex: 1 }} />
        <button type="button" className="tnv-tbtn" onClick={() => setDiag(true)} title="Ver como a carteira está ligada e o que veio do Syntech"><Ic d={ICON.busca} size={15} />Diagnóstico da carteira</button>
        <button type="button" className="tnv-tbtn pri" onClick={() => { setErro(""); setEdit({ ...VAZIO }); }}><Ic d={ICON.mais} size={15} />Novo representante</button>
      </div>
      {erro && !edit && <div className="aviso-erro" style={{ margin: "6px 10px" }}>{erro}</div>}
      <div className="tnv-tblbox" style={{ flex: 1, minHeight: 0 }}>
        <div className="tnv-scroll">
          {carregando ? <div className="tnv-vaz2">Carregando…</div> : filtrada.length === 0 ? <div className="tnv-vaz2">Nenhum representante encontrado.</div> : (
            <table className="tnv-grid rp-grid" style={{ width: "100%" }}>
              <colgroup><col style={{ width: 70 }} /><col /><col style={{ width: 90 }} /><col style={{ width: 100 }} /><col style={{ width: 90 }} /><col style={{ width: 150 }} /><col style={{ width: 170 }} /><col style={{ width: 120 }} /><col style={{ width: 90 }} /><col style={{ width: 110 }} /></colgroup>
              <thead><tr>
                <th className="c"><div className="thin">Código</div></th><th><div className="thin">Representante</div></th><th className="c"><div className="thin">Estados</div></th>
                <th className="r"><div className="thin">Carteira</div></th><th className="r"><div className="thin">Comissão</div></th><th><div className="thin">WhatsApp</div></th>
                <th className="r"><div className="thin">Faturamento mensal</div></th><th className="r"><div className="thin">Meta mensal</div></th>
                <th className="c"><div className="thin">Situação</div></th><th className="c"><div className="thin">Ações</div></th>
              </tr></thead>
              <tbody>
                {filtrada.map((r, i) => {
                  const aberto = verId === r.id;
                  const ativo = !!(r.ativo ?? 1);
                  const interno = !!r.interno;
                  const nomeOk = semAcento(r.nome).length >= 2;
                  const ufsL = (r.ufs || "").split(/[,;\s]+/).filter(Boolean);
                  const meta = r.meta_pecas || 0;
                  const pec = vendasMes[norm(r.nome)]?.pecas || 0;
                  return (
                    <Fragment key={r.id}>
                      <tr className={(i % 2 ? "alt " : "") + (aberto ? "open" : "")} style={{ opacity: ativo ? 1 : 0.6, cursor: "pointer" }} onClick={() => setVerId(aberto ? null : r.id)}>
                        <td className="c tnv-num">{r.codigo_erp || "—"}</td>
                        <td title={r.nome}>
                          <span className={"rp-seta" + (aberto ? " o" : "")}><Ic d={IC_CHEV} size={12} /></span>
                          <span className="rp-or" title={interno ? "Cadastro do sistema (vendedor do Catálogo Interno)" : r.codigo_erp ? `Origem: Syntech (código ${r.codigo_erp})` : "Origem: cadastro manual"}><Ic d={r.codigo_erp && !interno ? IC_SYN : IC_MAN} size={13} /></span>
                          <b className="rp-nm">{nomeOk ? r.nome : "(sem nome)"}</b>
                          {avisos[r.id] && <span className="rp-av" title={avisos[r.id]}><Ic d={IC_WARN} size={14} /></span>}
                        </td>
                        <td className="c" title={ufsL.join(", ")}>{ufsL.length ? ufsL.slice(0, 3).join(", ") + (ufsL.length > 3 ? "…" : "") : "—"}</td>
                        <td className="r tnv-num">{nInt(r.carteira || 0)}</td>
                        <td className="r tnv-num">{r.comissao != null ? `${String(r.comissao).replace(".", ",")}%` : "—"}</td>
                        <td className="tnv-num">{foneBr(r.whatsapp) || "—"}</td>
                        <td className="r tnv-num">{brl(fatDe(r))}</td>
                        <td className="r tnv-num" title={meta > 0 ? `${Math.min(100, Math.round((pec / meta) * 100))}% da meta` : ""}>{meta > 0 ? <><b>{nInt(pec)}</b> / {nInt(meta)} pç</> : "—"}</td>
                        <td className="c"><span className={"rp-sit " + (ativo ? "ok" : "off")}>{ativo ? "Ativo" : "Inativo"}</span></td>
                        <td className="c" onClick={(e) => e.stopPropagation()}>
                          <span className="rp-ac">
                            <button type="button" title="Editar cadastro" onClick={() => { setErro(""); setEdit(r); }}><Ic d={IC_PEN} size={15} /></button>
                            <button type="button" title={interno ? "Cadastro do sistema: não desativa" : ativo ? "Desativar" : "Ativar"} disabled={interno} onClick={() => alternarAtivo(r)}><Ic d={IC_POWER} size={15} /></button>
                            <button type="button" className="dg" title={interno ? "Cadastro do sistema: não exclui" : "Excluir (pede confirmação)"} disabled={interno} onClick={() => excluir(r)}><Ic d={IC_TRASH} size={15} /></button>
                          </span>
                        </td>
                      </tr>
                      {aberto && (
                        <tr className="rp-subr"><td colSpan={10}>
                          <table className="rp-st">
                            <thead><tr><th>E-mail</th><th>Instagram</th><th>Cidades atendidas</th><th>Observações comerciais</th><th>Acesso ao portal</th></tr></thead>
                            <tbody><tr>
                              <td>{r.email || "—"}</td><td>{r.instagram || "—"}</td>
                              <td>{r.cidades || `Estado inteiro${ufsL.length ? " (" + ufsL.join(", ") + ")" : ""}`}</td>
                              <td>{r.observacao || "—"}</td>
                              <td>{[r.ve_todos ? "Vê todos os clientes" : "", r.ve_exclusivos ? "Vê exclusivos e private label" : ""].filter(Boolean).join(" · ") || "Carteira própria"}</td>
                            </tr></tbody>
                          </table>
                        </td></tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
      <div className="tnv-foot">
        <span>Exibindo: <b>{filtrada.length}</b></span><span>Ativos: <b>{nAtivos}</b></span><span>Inativos: <b>{lista.length - nAtivos}</b></span>
        <span>Faturamento do mês exibido: <b className="tnv-num">{brl(totFat)}</b></span>
        <span className="sp" />
        <span className="env"><Ic d={IC_SYN} size={12} /> veio do Syntech · <Ic d={IC_MAN} size={12} /> manual/sistema · <Ic d={IC_WARN} size={12} /> conferir (passe o mouse)</span>
      </div>

      {edit && <ModalRep edit={edit} setEdit={setEdit} salvar={salvar} salvando={salvando} erro={erro} />}
      {diag && <ModalDiagnostico onFechar={() => setDiag(false)} />}
    </div>
  );
}

// Diagnóstico da carteira: cruza representantes cadastrados × carteira real
// (clientes.representante) × vendedores que vêm do Syntech (pedidos.vendedor).
// Só leitura — serve pra ver o que está ligado e o que está "órfão".
function ModalDiagnostico({ onFechar }: { onFechar: () => void }) {
  const [d, setD] = useState<DiagnosticoCarteira | null>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [aba, setAba] = useState<"resumo" | "duplicados" | "reps" | "carteira" | "syntech">("resumo");
  const [juntando, setJuntando] = useState("");   // nome de origem em processamento
  const [msg, setMsg] = useState("");

  function recarregar() {
    setCarregando(true);
    api.diagnosticoCarteira()
      .then(setD)
      .catch((e) => setErro((e as Error).message))
      .finally(() => setCarregando(false));
  }
  useEffect(recarregar, []);

  // Junta o nome antigo "de" na carteira do representante cadastrado "para".
  async function juntar(de: string, para: string, clientes: number) {
    if (!para) return;
    if (!confirm(`Juntar os ${clientes} cliente(s) de "${de}" na carteira de "${para}"?\n\nOs clientes continuam os mesmos — só o representante passa a ser "${para}".`)) return;
    setJuntando(de); setErro(""); setMsg("");
    try {
      const r = await api.juntarCarteira(de, para);
      if (r.error) { setErro(r.error); return; }
      setMsg(`✅ ${r.movidos} cliente(s) movidos de "${r.de}" para "${r.para}".`);
      recarregar();
    } catch (e) { setErro((e as Error).message); }
    finally { setJuntando(""); }
  }

  const sim = (v: boolean) => v
    ? <span className="com-badge ok">sim</span>
    : <span className="com-badge off">não</span>;

  // Junta um representante DUPLICADO "de" em outro cadastrado "para" (move carteira + apaga o repetido).
  async function juntarRepetido(de: string, para: string, clientes: number) {
    if (!para) return;
    if (!confirm(`Juntar a carteira de "${de}" (${clientes} cliente(s)) em "${para}" e EXCLUIR o cadastro duplicado "${de}"?\n\nOs clientes continuam os mesmos — só passam pro "${para}". As vendas no histórico não se perdem.`)) return;
    setJuntando(de); setErro(""); setMsg("");
    try {
      const r = await api.juntarRep(de, para);
      if (r.error) { setErro(r.error); return; }
      setMsg(`✅ ${r.movidos} cliente(s) movidos para "${r.para}" e o cadastro duplicado "${r.de}" foi removido.`);
      recarregar();
    } catch (e) { setErro((e as Error).message); }
    finally { setJuntando(""); }
  }

  // Seletor "Juntar com [rep] [botão]" pra um nome órfão da carteira (ordem alfabética).
  const nomesReps = (d?.representantes || []).map((r) => r.nome).sort((a, b) => a.localeCompare(b, "pt-BR"));
  function Juntar({ de, clientes }: { de: string; clientes: number }) {
    const [para, setPara] = useState("");
    const ocupado = juntando === de;
    return (
      <div style={{ display: "flex", gap: 6, alignItems: "center", justifyContent: "flex-end", flexWrap: "wrap" }}>
        <select className="com-sel" value={para} onChange={(e) => setPara(e.target.value)} disabled={ocupado} style={{ maxWidth: 180 }}>
          <option value="">Juntar com…</option>
          {nomesReps.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <button className="btn btn-soft" disabled={!para || ocupado} onClick={() => juntar(de, para, clientes)}>{ocupado ? "…" : "Juntar"}</button>
      </div>
    );
  }

  // Dentro de um grupo de duplicados: junta ESTE rep em um dos OUTROS do grupo.
  function JuntarNoGrupo({ de, clientes, opcoes }: { de: string; clientes: number; opcoes: string[] }) {
    const [para, setPara] = useState(opcoes.length === 1 ? opcoes[0] : "");
    const ocupado = juntando === de;
    return (
      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
        <select className="com-sel" value={para} onChange={(e) => setPara(e.target.value)} disabled={ocupado} style={{ maxWidth: 220 }}>
          <option value="">Juntar neste…</option>
          {opcoes.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <button className="btn btn-soft" disabled={!para || ocupado} onClick={() => juntarRepetido(de, para, clientes)}>{ocupado ? "…" : "Juntar e apagar"}</button>
      </div>
    );
  }

  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 820, width: "min(96vw, 820px)" }}>
        <div className="modal-hd"><h3>🔍 Diagnóstico da carteira</h3><button className="modal-x" onClick={onFechar}>×</button></div>
        <div className="modal-bd">
          {carregando ? <p className="muted">Carregando…</p> : erro ? <div className="aviso-erro">{erro}</div> : d && (
            <>
              <p className="muted" style={{ marginTop: 0 }}>
                A carteira de cada representante é a lista de clientes cujo campo <b>“representante”</b> bate com o nome
                dele. O <b>Syntech</b> manda o <b>vendedor</b> em cada pedido — por isso cruzamos os três lados pra achar
                nomes duplicados ou que não ligam.
              </p>

              {msg && <div className="aviso-ok" style={{ marginBottom: 10 }}>{msg}</div>}

              <div className="com-filtros" style={{ margin: "0 0 12px" }}>
                <button className={"btn " + (aba === "resumo" ? "btn-primary" : "btn-soft")} onClick={() => setAba("resumo")}>Resumo</button>
                <button className={"btn " + (aba === "duplicados" ? "btn-primary" : "btn-soft")} onClick={() => setAba("duplicados")}>Duplicados{d.repsDuplicados.length ? ` (${d.repsDuplicados.length})` : ""}</button>
                <button className={"btn " + (aba === "reps" ? "btn-primary" : "btn-soft")} onClick={() => setAba("reps")}>Representantes ({d.representantes.length})</button>
                <button className={"btn " + (aba === "carteira" ? "btn-primary" : "btn-soft")} onClick={() => setAba("carteira")}>Carteira ({d.carteira.length})</button>
                <button className={"btn " + (aba === "syntech" ? "btn-primary" : "btn-soft")} onClick={() => setAba("syntech")}>Vendedores Syntech ({d.vendedores.length})</button>
              </div>

              {aba === "resumo" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                  <div className="com-kpis" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10 }}>
                    <div className="com-kpi"><div className="k-lbl">Clientes no total</div><div className="k-val">{nInt(d.resumo.totalClientes)}</div></div>
                    <div className="com-kpi"><div className="k-lbl">Com representante</div><div className="k-val">{nInt(d.resumo.comRep)}</div></div>
                    <div className="com-kpi"><div className="k-lbl">Sem representante</div><div className="k-val">{nInt(d.resumo.semRep)}</div></div>
                    <div className="com-kpi"><div className="k-lbl">Reps cadastrados</div><div className="k-val">{nInt(d.resumo.representantes)} <small className="muted">({nInt(d.resumo.repsAtivos)} ativos)</small></div></div>
                    <div className="com-kpi"><div className="k-lbl">Nomes na carteira</div><div className="k-val">{nInt(d.resumo.nomesNaCarteira)}</div></div>
                    <div className="com-kpi"><div className="k-lbl">Vendedores do Syntech</div><div className="k-val">{nInt(d.resumo.vendedoresSyntech)}</div></div>
                    <div className="com-kpi"><div className="k-lbl">Reps com código do Syntech 🟢</div><div className="k-val">{nInt(d.resumo.comCodigoSyntech || 0)}</div></div>
                  </div>

                  <div>
                    <h4 style={{ margin: "4px 0 6px" }}>⚠️ Carteira sem representante cadastrado ({d.orfaos.carteiraSemRep.length})</h4>
                    <p className="muted" style={{ margin: "0 0 6px" }}>Estes clientes têm um nome de representante que <b>não existe</b> no cadastro. Normalmente é um nome antigo/variação — dá pra juntar com o rep certo.</p>
                    {d.orfaos.carteiraSemRep.length === 0 ? <p className="muted">Nenhum — tudo ligado. 🎉</p> : (
                      <table className="table com-tbl"><thead><tr><th>Nome na carteira</th><th style={{ textAlign: "right" }}>Clientes</th><th style={{ textAlign: "right" }}>Do Syntech</th><th style={{ textAlign: "right" }}>Juntar com o rep certo</th></tr></thead>
                        <tbody>{d.orfaos.carteiraSemRep.map((x) => <tr key={x.nome}><td><strong>{x.nome}</strong></td><td style={{ textAlign: "right" }}>{nInt(x.clientes)}</td><td style={{ textAlign: "right" }}>{nInt(x.doSyntech)}</td><td style={{ textAlign: "right" }}><Juntar de={x.nome} clientes={x.clientes} /></td></tr>)}</tbody>
                      </table>
                    )}
                  </div>

                  <div>
                    <h4 style={{ margin: "4px 0 6px" }}>📭 Representantes sem carteira ({d.orfaos.repsSemCarteira.length})</h4>
                    <p className="muted" style={{ margin: "0 0 6px" }}>Cadastrados, mas sem nenhum cliente ligado. Pode ser duplicata (o nome certo está na lista acima) ou rep novo.</p>
                    {d.orfaos.repsSemCarteira.length === 0 ? <p className="muted">Nenhum.</p> : (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                        {d.orfaos.repsSemCarteira.map((r) => <span key={r.nome} className="com-chip">{r.nome}{!r.ativo && " (inativo)"}</span>)}
                      </div>
                    )}
                  </div>

                  <div>
                    <h4 style={{ margin: "4px 0 6px" }}>🏭 Vendedores do Syntech sem cadastro ({d.orfaos.vendedoresSemRep.length})</h4>
                    <p className="muted" style={{ margin: "0 0 6px" }}>Nomes que aparecem nos pedidos do Syntech mas que <b>não</b> têm representante cadastrado com esse nome.</p>
                    {d.orfaos.vendedoresSemRep.length === 0 ? <p className="muted">Nenhum.</p> : (
                      <table className="table com-tbl"><thead><tr><th>Vendedor (Syntech)</th><th style={{ textAlign: "right" }}>Pedidos</th><th style={{ textAlign: "center" }}>Vira carteira?</th></tr></thead>
                        <tbody>{d.orfaos.vendedoresSemRep.map((v) => <tr key={v.nome}><td><strong>{v.nome}</strong></td><td style={{ textAlign: "right" }}>{nInt(v.pedidos)}</td><td style={{ textAlign: "center" }}>{sim(v.temCarteira)}</td></tr>)}</tbody>
                      </table>
                    )}
                  </div>
                </div>
              )}

              {aba === "duplicados" && (
                <>
                  <p className="muted" style={{ marginTop: 0 }}>
                    Cadastros que têm o <b>mesmo primeiro nome</b> — provável a <b>mesma pessoa cadastrada 2×</b>. A etiqueta
                    {" "}<span className="com-badge ok">Syntech</span> marca o nome que vem do ERP. Para deixar <b>só o do Syntech</b>:
                    na linha do <b>outro</b> cadastro, escolha o nome com Syntech e clique <b>Juntar e apagar</b> — a carteira vai
                    pra ele e o WhatsApp/senha do que some é copiado junto (nada se perde). O seletor agora mostra <b>todos</b> os
                    representantes, não só os deste grupo. <b>Confira antes</b> — se forem pessoas diferentes, é só deixar quieto.
                  </p>
                  {d.repsDuplicados.length === 0 ? <p className="muted">Nenhum grupo de nome repetido. 🎉</p> : (
                    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                      {d.repsDuplicados.map((grupo) => (
                        <div key={grupo.chave} className="com-card" style={{ margin: 0, padding: 12 }}>
                          <div style={{ fontWeight: 700, textTransform: "capitalize", marginBottom: 8 }}>{grupo.chave} <small className="muted" style={{ fontWeight: 400 }}>({grupo.reps.length} cadastros)</small></div>
                          <table className="table com-tbl"><thead><tr><th>Cadastro</th><th style={{ textAlign: "right" }}>Carteira</th><th style={{ textAlign: "center" }}>WhatsApp</th><th style={{ textAlign: "center" }}>No Syntech</th><th>Juntar neste outro e apagar este</th></tr></thead>
                            <tbody>{grupo.reps.map((r) => (
                              <tr key={r.nome} style={{ opacity: r.ativo ? 1 : 0.55 }}>
                                <td><strong>{r.nome}</strong> {r.noSyntech && <span className="com-badge ok">Syntech</span>}</td>
                                <td style={{ textAlign: "right" }}>{nInt(r.carteira)}</td>
                                <td style={{ textAlign: "center" }}>{sim(r.temWhatsapp)}</td>
                                <td style={{ textAlign: "center" }}>{sim(r.noSyntech)}</td>
                                <td><JuntarNoGrupo de={r.nome} clientes={r.carteira} opcoes={nomesReps.filter((n) => n !== r.nome)} /></td>
                              </tr>
                            ))}</tbody>
                          </table>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}

              {aba === "reps" && (
                <>
                  <p className="muted" style={{ marginTop: 0 }}>
                    Todos os representantes. A etiqueta <span className="com-badge ok">Syntech</span> marca quem vem do ERP.
                    Use <b>Juntar neste…</b> pra unir qualquer cadastro duplicado em outro (move a carteira, copia o WhatsApp/senha e apaga o repetido).
                  </p>
                  <table className="table com-tbl"><thead><tr><th>Representante</th><th style={{ textAlign: "right" }}>Carteira</th><th style={{ textAlign: "center" }}>WhatsApp</th><th style={{ textAlign: "center" }}>No Syntech</th><th style={{ textAlign: "center" }}>Situação</th><th>Juntar neste outro e apagar este</th></tr></thead>
                  <tbody>{d.representantes.map((r) => (
                    <tr key={r.nome} style={{ opacity: r.ativo ? 1 : 0.55 }}>
                      <td><strong>{r.nome}</strong> {r.noSyntech && <span className="com-badge ok">Syntech</span>}</td>
                      <td style={{ textAlign: "right" }}>{nInt(r.carteira)}</td>
                      <td style={{ textAlign: "center" }}>{sim(r.temWhatsapp)}</td>
                      <td style={{ textAlign: "center" }}>{sim(r.noSyntech)}</td>
                      <td style={{ textAlign: "center" }}><span className={"com-badge " + (r.ativo ? "ok" : "off")}>{r.ativo ? "Ativo" : "Inativo"}</span></td>
                      <td><JuntarNoGrupo de={r.nome} clientes={r.carteira} opcoes={nomesReps.filter((n) => n !== r.nome)} /></td>
                    </tr>
                  ))}</tbody>
                </table>
                </>
              )}

              {aba === "carteira" && (
                <>
                  <p className="muted" style={{ marginTop: 0 }}>Cada nome distinto que aparece em <b>clientes.representante</b>, com quantos clientes carrega e quantos desses vieram do Syntech (têm código do ERP).</p>
                  <table className="table com-tbl"><thead><tr><th>Nome na carteira</th><th style={{ textAlign: "right" }}>Clientes</th><th style={{ textAlign: "right" }}>Do Syntech</th><th style={{ textAlign: "center" }}>Rep cadastrado?</th></tr></thead>
                    <tbody>{d.carteira.map((x) => (
                      <tr key={x.nome}><td><strong>{x.nome}</strong></td><td style={{ textAlign: "right" }}>{nInt(x.clientes)}</td><td style={{ textAlign: "right" }}>{nInt(x.doSyntech)}</td><td style={{ textAlign: "center" }}>{sim(x.temRep)}</td></tr>
                    ))}</tbody>
                  </table>
                </>
              )}

              {aba === "syntech" && (
                <>
                  <p className="muted" style={{ marginTop: 0 }}>Nomes de vendedor que o Syntech manda nos pedidos (já limpos). “Vira carteira?” indica se esse nome é usado em <b>clientes.representante</b>.</p>
                  <table className="table com-tbl"><thead><tr><th>Vendedor (Syntech)</th><th style={{ textAlign: "right" }}>Pedidos</th><th style={{ textAlign: "center" }}>Rep cadastrado?</th><th style={{ textAlign: "center" }}>Vira carteira?</th></tr></thead>
                    <tbody>{d.vendedores.map((v) => (
                      <tr key={v.nome}><td><strong>{v.nome}</strong></td><td style={{ textAlign: "right" }}>{nInt(v.pedidos)}</td><td style={{ textAlign: "center" }}>{sim(v.temRep)}</td><td style={{ textAlign: "center" }}>{sim(v.temCarteira)}</td></tr>
                    ))}</tbody>
                  </table>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// Janela de cadastro/edição do representante (mesmo layout para novo e edição): padrão ERP, 3 colunas, rodapé fixo.
function ModalRep({ edit, setEdit, salvar, salvando, erro }: { edit: Partial<Representante>; setEdit: (r: Partial<Representante> | null) => void; salvar: () => void; salvando: boolean; erro: string }) {
  const set = (p: Partial<Representante>) => setEdit({ ...edit, ...p });
  const fechar = () => setEdit(null);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") fechar(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }); // eslint-disable-line
  return (
    <div className="rj-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) fechar(); }}>
      <div className="rj" role="dialog" aria-label="Cadastro do representante">
        <div className="rj-h"><b>{edit.id ? "Cadastro do representante" : "Novo representante"}</b><button type="button" onClick={fechar}><Ic d="M18 6 6 18M6 6l12 12" size={15} />Fechar</button></div>
        <div className="rj-b">
          <div className="rj-s">Dados principais</div>
          <div className="rj-g">
            <label className="rj-c"><span>Código do representante (Syntech)</span><input value={edit.codigo_erp || ""} readOnly placeholder={edit.id ? "—" : "definido pelo Syntech"} /></label>
            <label className="rj-c s2"><span>Nome *</span><input value={edit.nome || ""} onChange={(e) => set({ nome: e.target.value })} autoFocus /></label>
            <label className="rj-c"><span>WhatsApp (para relatórios)</span><input value={edit.whatsapp || ""} onChange={(e) => set({ whatsapp: e.target.value })} placeholder="(00) 00000-0000" /></label>
            <label className="rj-c"><span>E-mail</span><input value={edit.email || ""} onChange={(e) => set({ email: e.target.value })} /></label>
            <label className="rj-c"><span>Instagram</span><input value={edit.instagram || ""} onChange={(e) => set({ instagram: e.target.value })} placeholder="@perfil ou link" /></label>
          </div>

          <div className="rj-s">Área de atuação</div>
          <div className="rj-g">
            <label className="rj-c"><span>Estados atendidos (carteira)</span><input value={edit.ufs || ""} onChange={(e) => set({ ufs: e.target.value })} placeholder="ex.: MG, SP, GO" /><small>Usado para rotear o cliente da região ao representante certo.</small></label>
            <label className="rj-c"><span>Região comercial</span><input value={regiaoDosEstados(edit.ufs)} readOnly /><small>Calculada pelos estados; não é um campo editável.</small></label>
            <label className="rj-c"><span>Observações comerciais</span><textarea value={edit.observacao || ""} onChange={(e) => set({ observacao: e.target.value })} rows={2} /></label>
            <label className="rj-c s3"><span>Cidades atendidas</span><textarea value={edit.cidades || ""} onChange={(e) => set({ cidades: e.target.value })} rows={2} placeholder="ex.: Belo Horizonte, Contagem, Uberlândia" /><small>Separe por vírgula. Deixe em branco se atende o estado inteiro.</small></label>
          </div>

          <div className="rj-s">Configurações comerciais</div>
          <div className="rj-g">
            <label className="rj-c"><span>Comissão — percentual padrão (%)</span><input type="number" step="0.1" min="0" value={edit.comissao ?? ""} onChange={(e) => set({ comissao: e.target.value === "" ? null : Number(e.target.value) })} placeholder="ex.: 5" /><small>Por enquanto é uma estimativa (% sobre o valor vendido); a comissão oficial é calculada no Syntech.</small></label>
            <label className="rj-c"><span>Meta mensal (peças)</span><input type="number" step="1" min="0" value={edit.meta_pecas ?? ""} onChange={(e) => set({ meta_pecas: e.target.value === "" ? 0 : Math.max(0, Math.round(Number(e.target.value))) })} placeholder="ex.: 300" /><small>Aparece na lista como realizado / meta. Vazio ou 0 = sem meta.</small></label>
            <label className="rj-c"><span>Situação</span><select value={(edit.ativo ?? 1) ? "1" : "0"} onChange={(e) => set({ ativo: e.target.value === "1" ? 1 : 0 })}><option value="1">Representante ativo</option><option value="0">Inativo</option></select></label>
            <label className="rj-k s2"><input type="checkbox" checked={!!(edit.ve_todos ? 1 : 0)} onChange={(e) => set({ ve_todos: e.target.checked ? 1 : 0 })} /><span>Vendedor interno — vê <b>todos os clientes</b><small>Para alguém da casa: no portal de vendas enxerga a base inteira, em vez de só a carteira.</small></span></label>
            <label className="rj-k"><input type="checkbox" checked={!!(edit.ve_exclusivos ? 1 : 0)} onChange={(e) => set({ ve_exclusivos: e.target.checked ? 1 : 0 })} /><span>Vê produtos <b>exclusivos e private label</b><small>Vender exclusivo continua exigindo cliente autorizado.</small></span></label>
          </div>

          <div className="rj-s">Relatórios e automações</div>
          <div className="rj-g c2">
            <div className="rj-k"><span>Relatório semanal no WhatsApp<small>Enviado toda segunda ao WhatsApp acima. O liga/desliga geral fica na aba Automações.</small></span></div>
            <div className="rj-k"><span>Avisos de pedido recebido<small>Usam o mesmo WhatsApp do cadastro (portal do representante).</small></span></div>
          </div>
        </div>
        <div className="rj-f">
          <button type="button" className="rj-btn" onClick={fechar}>Cancelar</button>
          {erro && <span className="rj-er">{erro}</span>}
          <span className="sp" />
          <button type="button" className="rj-btn pri" onClick={salvar} disabled={salvando}>{salvando ? "Salvando…" : "Salvar"}</button>
        </div>
      </div>
    </div>
  );
}

// ── VENDAS / RELATÓRIOS — em construção (próximas etapas) ─────────────────────────
function EmBreve({ titulo, itens }: { titulo: string; itens: string[] }) {
  return (
    <div className="com-card">
      <h3 style={{ margin: "0 0 6px" }}>{titulo}</h3>
      <p className="muted" style={{ marginTop: 0 }}>Em desenvolvimento — próxima etapa da central de representantes.</p>
      <ul className="com-lista">{itens.map((i, k) => <li key={k}>{i}</li>)}</ul>
    </div>
  );
}
function AbaVendas() {
  return <EmBreve titulo="Vendas" itens={[
    "Importação automática das vendas do Syntech, com o representante identificado pelo código do vendedor (não só pelo nome).",
    "Lançamento de vendas retroativas, com controle de duplicidade e histórico de quem lançou/alterou.",
    "Correção do vínculo de um pedido ao representante certo, sem mexer nos dados do ERP.",
  ]} />;
}
function AbaRelatorios() {
  return <EmBreve titulo="Relatórios" itens={[
    "Relatório semanal (segunda a sábado) em PDF, individual por representante.",
    "Relatório mensal em PDF, com faturamento, pedidos, ticket médio e ranking de clientes.",
    "Relatório consolidado para o gestor, comparando os representantes.",
  ]} />;
}

// ── AUTOMAÇÕES — envio do relatório no WhatsApp ──────────────────────────────────
function AbaAutomacoes() {
  return (
    <>
      <RelatorioSemanalCard />
      <EmBreve titulo="Mais automações (em breve)" itens={[
        "Agendamento do relatório mensal, enviado após o fechamento do mês.",
        "Ativar/desativar o envio por representante.",
        "Histórico dos envios (data, tipo, destinatário, situação) com reenvio.",
      ]} />
    </>
  );
}

function RelatorioSemanalCard() {
  const [cfg, setCfg] = useState<{ ativo: boolean; numero: string } | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [testando, setTestando] = useState(false);
  useEffect(() => { api.relatorioVendasConfig().then(setCfg).catch(() => {}); }, []);
  if (!cfg) return null;
  async function salvar(p: { ativo?: boolean; numero?: string }) {
    setSalvando(true);
    const atual = cfg as { ativo: boolean; numero: string };
    setCfg({ ...atual, ...p });
    try { await api.salvarRelatorioVendasConfig(p); } catch (e) { alert((e as Error).message); } finally { setSalvando(false); }
  }
  async function testar() {
    setTestando(true);
    try { const r = await api.testarRelatorioVendas(); alert(r.ok ? `✅ Resumo da semana (${r.de} a ${r.ate}) enviado pro WhatsApp ${r.numero}.` : `⚠️ Não enviou. Confira o número do gestor e a conexão do WhatsApp.`); }
    catch (e) { alert((e as Error).message); } finally { setTestando(false); }
  }
  return (
    <div className="com-card">
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <strong>📊 Relatório de vendas no WhatsApp</strong>
        <span className="muted" style={{ fontSize: 12.5 }}>Toda segunda de manhã: cada representante recebe o dele e você recebe o resumo geral.</span>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 16, marginTop: 12, flexWrap: "wrap" }}>
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5 }}><input type="checkbox" checked={cfg.ativo} disabled={salvando} onChange={(e) => salvar({ ativo: e.target.checked })} /> Enviar automático toda segunda</label>
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5 }}>WhatsApp do gestor:<input value={cfg.numero} onChange={(e) => setCfg({ ...cfg, numero: e.target.value })} onBlur={(e) => salvar({ numero: e.target.value })} placeholder="só números com DDD" style={{ width: 170 }} /></label>
        <button className="btn btn-soft" disabled={testando} onClick={testar}>{testando ? "Enviando…" : "📲 Testar (manda o resumo pra você)"}</button>
      </div>
    </div>
  );
}
