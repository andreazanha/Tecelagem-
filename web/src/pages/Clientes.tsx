import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams, Link } from "react-router-dom";
import { api, type ClienteCrm, type ClienteFicha as TFicha } from "../api";
import ClienteNome from "../components/ClienteNome";import { ConversaModal } from "./Atendimento";import { dialog } from "../ds/dialog";


const brl = (n?: number) => "R$ " + (Number(n) || 0).toLocaleString("pt-BR", { maximumFractionDigits: 0 });

// "hoje / ontem / há X dias / há X meses" a partir de uma data YYYY-MM-DD.
function desde(d?: string | null): string {
  if (!d) return "—";
  const m = d.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return d;
  const dt = new Date(+m[1], +m[2] - 1, +m[3]);
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const dias = Math.round((hoje.getTime() - dt.getTime()) / 86400000);
  if (dias <= 0) return "hoje";
  if (dias === 1) return "ontem";
  if (dias < 30) return `há ${dias} dias`;
  const meses = Math.round(dias / 30);
  return meses === 1 ? "há 1 mês" : dias < 365 ? `há ${meses} meses` : `há ${Math.round(dias / 365)} ano(s)`;
}
function dataBr(d?: string | null): string {
  if (!d) return "—";
  const m = d.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : d;
}
// Nº de dias desde a data (para régua de reativação). null se não houver data.
function diasDe(d?: string | null): number | null {
  if (!d) return null;
  const m = d.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const dt = new Date(+m[1], +m[2] - 1, +m[3]);
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  return Math.round((hoje.getTime() - dt.getTime()) / 86400000);
}
// Normaliza uma data da planilha (Date, serial ou texto dd/mm/aaaa) para ISO YYYY-MM-DD.
function toISO(v: unknown): string {
  if (v == null || v === "") return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  if (v instanceof Date && !isNaN(v.getTime())) return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})/);
  if (m) { const a = m[3].length === 2 ? "20" + m[3] : m[3]; return `${a}-${pad(+m[2])}-${pad(+m[1])}`; }
  return "";
}
// Link do WhatsApp (wa.me) — só dígitos, prefixa 55 se vier sem código do país.
function waHref(num?: string | null): string | null {
  const d = (num || "").replace(/\D/g, "");
  if (d.length < 10) return null;
  const full = d.length <= 11 ? "55" + d : d;
  return `https://wa.me/${full}`;
}
function iniciais(nome: string): string {
  return nome.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
}
const SIT: Record<string, { l: string; c: string }> = {
  entregue: { l: "Entregue", c: "st-entregue" },
  producao: { l: "Em produção", c: "st-producao" },
  novo: { l: "Novo", c: "st-novo" },
};

// ── LISTA de clientes ─────────────────────────────────────────────────────────
const DIMS = ["estado", "representante", "vendedor", "letra", "todos"] as const;
export function Clientes() {
  const nav = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [lista, setLista] = useState<ClienteCrm[]>([]);
  const [busca, setBusca] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [novo, setNovo] = useState<ClienteCrm | null>(null);
  const [importar, setImportar] = useState(false);
  // dim/sel ficam guardados na URL (?dim=&sel=) pra que, ao abrir um cliente e clicar "Voltar",
  // a lista volte EXATAMENTE pra camada onde você estava (sem ter que escolher tudo de novo).
  const [dim, setDim] = useState<null | "estado" | "representante" | "vendedor" | "letra" | "todos">(() => DIMS.find((d) => d === searchParams.get("dim")) || null); // menu escolhido
  const [sel, setSel] = useState<string | null>(() => searchParams.get("sel") || null); // grupo selecionado (UF, representante, letra)
  useEffect(() => {
    setSearchParams((prev) => {
      const p = new URLSearchParams(prev);
      if (dim) p.set("dim", dim); else p.delete("dim");
      if (sel) p.set("sel", sel); else p.delete("sel");
      return p;
    }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dim, sel]);
  const [abrindo, setAbrindo] = useState<string | null>(null);
  const [escolha, setEscolha] = useState<ClienteCrm | null>(null); // cliente aguardando "prospecção x só conversar"
  const [conversaAberta, setConversaAberta] = useState<string | null>(null); // conversa aberta como janela por cima da lista
  const [checandoCnpj, setChecandoCnpj] = useState(false);
  const [cnpjMsg, setCnpjMsg] = useState("");
  async function checarCnpjs() {
    if (checandoCnpj) return;
    setChecandoCnpj(true); setCnpjMsg("");
    try {
      const r = await api.enriquecerCnpj(12);
      setCnpjMsg(`✓ ${r.checados} checados${r.inativos ? `, ${r.inativos} com CNPJ inativo/baixado` : ""} · faltam ${r.faltam}. O resto vai sozinho aos poucos.`);
      recarregar();
    } catch { setCnpjMsg("Não consegui checar agora — tente de novo em instantes."); }
    finally { setChecandoCnpj(false); setTimeout(() => setCnpjMsg(""), 9000); }
  }
  async function restaurarReps() {
    if (checandoCnpj) return;
    if (!(await dialog.confirmarTexto("Restaurar os representantes pelos PEDIDOS?\n\nCorrige os clientes que ficaram com o nome comprido do ERP (ex.: 'REPRESENTACAO ... LTDA'), colocando de volta o nome curto do vendedor dos pedidos (Augusto, Anderson…). Não mexe em quem você definiu à mão com nome curto."))) return;
    setChecandoCnpj(true); setCnpjMsg("");
    try {
      const r = await api.restaurarRepresentantes();
      setCnpjMsg(`✓ ${r.corrigidos} cliente(s) tiveram o representante restaurado pelos pedidos.`);
      recarregar();
    } catch { setCnpjMsg("Não consegui restaurar agora — tente de novo em instantes."); }
    finally { setChecandoCnpj(false); setTimeout(() => setCnpjMsg(""), 9000); }
  }
  const [selCli, setSelCli] = useState<Set<string>>(new Set()); // clientes marcados p/ campanha
  const [campanha, setCampanha] = useState(false);
  const toggleSel = (id: string) => setSelCli((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  // ETAPA 6 — vendedores internos (atribuição em lote). vends=null ⇒ sem permissão pra editar carteira.
  const [vends, setVends] = useState<{ id: string; nome: string }[] | null>(null);
  const [atribVend, setAtribVend] = useState(false);
  useEffect(() => { api.vendedoresInternos().then(setVends).catch(() => setVends(null)); }, []);
  async function atribuirLote(usuario_id: string | null) {
    const ids = [...selCli];
    if (!ids.length) return;
    const r = await api.setClienteVendedorLote(ids, usuario_id).catch(() => ({ error: "erro" } as { error: string }));
    if ((r as { error?: string }).error) { dialog.alerta((r as { error?: string }).error === "sem_permissao" ? "Você não tem permissão para alterar carteiras." : "Não consegui atribuir agora."); return; }
    setAtribVend(false); setSelCli(new Set()); recarregar();
  }

  function recarregar() {
    api.listarClientesCrm().then((d) => { if (Array.isArray(d)) setLista(d); }).catch(() => {}).finally(() => setCarregando(false));
  }
  useEffect(() => { recarregar(); }, []);

  // Cria/acha a conversa do cliente e LEVA para o funil (o quadro de colunas), já
  // abrindo o WhatsApp lá. destino "prospeccao" → card em "Novo lead";
  // "atendimento" → card na coluna "Atendimento" (só conversa: fiscal, dúvida…).
  async function atender(c: ClienteCrm, destino: "prospeccao" | "atendimento") {
    setEscolha(null);
    setAbrindo(c.id);
    try {
      const r = await api.abrirConversaDoCard({ telefone: c.whatsapp, nome: c.nome, cliente_id: c.id, destino });
      // Abre a conversa como JANELA por cima da lista (não navega pro funil) — assim, ao fechar, você
      // continua exatamente onde estava, sem ter que voltar e procurar o cliente de novo.
      if (r.id) setConversaAberta(r.id);
      else dialog.alerta(r.error || "Este cliente não tem WhatsApp no cadastro. Adicione o número em Clientes e tente de novo.");
    } catch {
      dialog.alerta("Não consegui abrir a conversa agora. Tente de novo em instantes.");
    } finally { setAbrindo(null); }
  }

  const semAcento = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  // 1ª letra "de índice" do nome (ignora aspas/pontos; nº e símbolos caem em "#").
  const primeiraLetra = (nome: string) => { const ch = semAcento(nome).replace(/^[^a-z0-9]+/, "")[0] || ""; return /[a-z]/.test(ch) ? ch : "#"; };
  const q = semAcento(busca.trim());
  // Chave do grupo conforme o menu escolhido (UF / representante / 1ª letra).
  const chaveGrupo = (c: ClienteCrm, d: "estado" | "representante" | "vendedor" | "letra") =>
    d === "estado" ? ((c.uf || "").trim().toUpperCase() || "—")
      : d === "representante" ? ((c.representante || "").trim() || "—")
        : d === "vendedor" ? ((c.vendedor_interno_nome || "").trim() || "—")
          : primeiraLetra(c.nome).toUpperCase();
  // Busca livre: nome, cidade, representante e WhatsApp/CNPJ por dígitos (sem acento).
  const resultadosBusca = useMemo(() => {
    if (!q) return [] as ClienteCrm[];
    const dig = q.replace(/\D/g, "");
    return lista.filter((c) =>
      semAcento(c.nome).includes(q) || semAcento(c.fantasia || "").includes(q) || semAcento(c.razao_social || "").includes(q) || semAcento(String(c.codigo_erp || "")).includes(q) || semAcento(c.cidade || "").includes(q) || semAcento(c.representante || "").includes(q) ||
      (dig.length >= 3 && ((c.whatsapp || "").replace(/\D/g, "").includes(dig) || (c.cnpj || "").replace(/\D/g, "").includes(dig)))
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lista, q]);
  // Botões de grupo do menu atual (com contagem e total), ordenados; "sem…" por último.
  const gruposLista = useMemo(() => {
    if (!dim || dim === "todos") return [] as { key: string; cls: ClienteCrm[]; total: number }[];
    const m = new Map<string, ClienteCrm[]>();
    for (const c of lista) { const k = chaveGrupo(c, dim); (m.get(k) || m.set(k, []).get(k)!).push(c); }
    return [...m.entries()]
      .sort((a, b) => (a[0] === "—" ? 1 : 0) - (b[0] === "—" ? 1 : 0) || a[0].localeCompare(b[0], "pt-BR"))
      .map(([key, cls]) => ({ key, cls, total: cls.reduce((s, c) => s + (c.total || 0), 0) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lista, dim]);
  // Clientes do grupo selecionado.
  const doGrupo = useMemo(
    () => (dim && dim !== "todos" && sel ? lista.filter((c) => chaveGrupo(c, dim) === sel) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lista, dim, sel]
  );

  const hoje = new Date(); const mesAtual = hoje.toISOString().slice(0, 7);
  const compraram90 = lista.filter((c) => {
    if (!c.ultima) return false;
    const d = new Date(c.ultima); return (hoje.getTime() - d.getTime()) / 86400000 <= 90;
  }).length;
  const novosMes = lista.filter((c) => (c.created_at || "").slice(0, 7) === mesAtual).length;
  const somaTotal = lista.reduce((s, c) => s + (c.total || 0), 0);
  const somaPed = lista.reduce((s, c) => s + (c.pedidos || 0), 0);
  const ticketGeral = somaPed ? somaTotal / somaPed : 0;

  const linha = (c: ClienteCrm) => {
    // Régua de pós-venda/reativação pelo faturamento: 30d = hora do contato, 60d = atrasado.
    const dFat = diasDe(c.ultimo_faturamento);
    const fatCls = dFat != null && dFat >= 60 ? "fat-frio" : dFat != null && dFat >= 30 ? "fat-morno" : "";
    return (
      <tr key={c.id} onClick={() => nav(`/clientes/${c.id}`)}>
        <td style={{ textAlign: "center", width: 34 }} onClick={(e) => e.stopPropagation()}>
          <input type="checkbox" checked={selCli.has(c.id)} onChange={() => toggleSel(c.id)} title="Selecionar (campanha / atribuir vendedor)" />
        </td>
        <td><div className="cli-nm"><ClienteNome c={{ cliente_nome: c.nome, cliente_fantasia: c.fantasia, cliente_razao: c.razao_social }} />{(c.origem === "syntech" || (c.codigo_erp && String(c.codigo_erp).trim())) ? <span title="Está no Syntech (sincronizado pela ponte)" style={{ marginLeft: 6, fontSize: 10.5, fontWeight: 700, color: "#0e7490", background: "#cffafe", borderRadius: 6, padding: "1px 6px", whiteSpace: "nowrap" }}>🔗 Syntech</span> : null}{c.prospectado_em ? <span title={`Prospectado em ${dataBr(c.prospectado_em)}`} style={{ marginLeft: 6, fontSize: 10.5, fontWeight: 700, color: "#7c3aed", background: "#f3e8ff", borderRadius: 6, padding: "1px 6px", whiteSpace: "nowrap" }}>🎯 {dataBr(c.prospectado_em)}</span> : null}</div><div className="muted2">{[c.cidade, c.uf].filter(Boolean).join(" · ") || "—"}</div></td>
        <td>{c.representante ? <span className="rep-cli">🧑‍💼 {c.representante}</span> : <span className="muted2">—</span>}</td>
        <td>{c.vendedor_interno_nome ? <span className="rep-cli" style={{ background: "#eef2ff", color: "#3730a3" }}>👤 {c.vendedor_interno_nome}</span> : <span className="muted2">—</span>}</td>
        <td>{c.whatsapp ? (
          <button className="wa wa-btn" disabled={abrindo === c.id} onClick={(e) => { e.stopPropagation(); setEscolha(c); }} title="Abrir conversa no funil">
            {abrindo === c.id ? "abrindo…" : `🟢 ${c.whatsapp}`}
          </button>
        ) : <span className="muted2">—</span>}</td>
        <td style={{ textAlign: "center" }}>{c.pedidos || 0}</td>
        <td className="money">{brl(c.total)}</td>
        <td>{c.ultima ? <><div>{dataBr(c.ultima)}</div><div className="muted2">{desde(c.ultima)}</div></> : "—"}</td>
        <td>{c.ultimo_faturamento ? (
          <div className={fatCls}>
            <div>🧾 {dataBr(c.ultimo_faturamento)}</div>
            <div className={fatCls ? "fat-flag" : "muted2"}>{desde(c.ultimo_faturamento)}{dFat != null && dFat >= 60 ? " · pós-venda atrasado" : dFat != null && dFat >= 30 ? " · hora do pós-venda" : ""}</div>
          </div>
        ) : "—"}</td>
      </tr>
    );
  };
  const tabela = (items: ClienteCrm[]) => (
    <div className="crm-card cli-lista">
      {!items.length ? <div className="pad muted">Nenhum cliente aqui.</div> : (
        <div className="crm-scroll">
          <table className="crm">
            <thead><tr>
              <th style={{ width: 34, textAlign: "center" }}>
                <input type="checkbox" title="Selecionar todos"
                  checked={items.length > 0 && items.every((c) => selCli.has(c.id))}
                  onChange={(e) => setSelCli((s) => { const n = new Set(s); if (e.target.checked) items.forEach((c) => n.add(c.id)); else items.forEach((c) => n.delete(c.id)); return n; })} />
              </th>
              <th>Cliente</th><th>Representante</th><th>Vendedor interno</th><th>WhatsApp</th><th style={{ textAlign: "center" }}>Pedidos</th><th>Total comprado</th><th>Última compra</th><th>Último faturamento</th></tr></thead>
            <tbody>{items.map((c) => linha(c))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
  const ICONE: Record<string, string> = { estado: "🗺️", representante: "🧑‍💼", vendedor: "👤", letra: "🔤", todos: "☰" };
  const ROTULO: Record<string, string> = { estado: "Por estado", representante: "Por representante", vendedor: "Por vendedor interno", letra: "Por letra", todos: "Todos" };
  const SEM: Record<string, string> = { estado: "Sem estado", representante: "Sem representante", vendedor: "Sem vendedor", letra: "#", todos: "" };

  return (
    <div className="quadro-page">
      <div className="page-head">
        <div><h1>Clientes</h1><div className="breadcrumb">Comercial › Clientes</div></div>
        <div className="row-gap" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <input className="busca-ped" placeholder="🔎 Buscar fantasia, razão social, cidade, WhatsApp, CNPJ, código…" value={busca} onChange={(e) => setBusca(e.target.value)} style={{ flex: "1 1 240px", minWidth: 0 }} />
          <button className="btn btn-soft" onClick={() => setImportar(true)}>📥 Importar planilha</button>
          <button className="btn btn-soft" disabled={checandoCnpj} onClick={checarCnpjs} title="Consulta a Receita: marca CNPJ inativo/baixado e preenche cidade/UF/razão que estiverem em branco. Roda um lote agora; o resto vai sozinho aos poucos.">{checandoCnpj ? "🔎 Checando…" : "🔎 Checar CNPJs"}</button>
          <button className="btn btn-soft" disabled={checandoCnpj} onClick={restaurarReps} title="Corrige os representantes que ficaram com o nome comprido do ERP (importação), voltando pro nome curto do vendedor dos pedidos.">🧑‍💼 Restaurar representantes</button>
          <button className="btn btn-primary" onClick={() => setNovo({ id: "", nome: "" })}>＋ Novo cliente</button>
        </div>
      </div>
      {cnpjMsg && <div style={{ background: "#ecfdf5", color: "#065f46", borderRadius: 8, padding: "8px 12px", fontSize: 13.5, margin: "0 0 10px" }}>{cnpjMsg}</div>}

      <div className="crm-stats">
        <div className="crm-st"><div className="n">{lista.length}</div><div className="l">Clientes</div></div>
        <div className="crm-st"><div className="n">{compraram90}</div><div className="l">Compraram nos últimos 90d</div></div>
        <div className="crm-st"><div className="n">{novosMes}</div><div className="l">Novos no mês</div></div>
        <div className="crm-st"><div className="n">{brl(ticketGeral)}</div><div className="l">Ticket médio</div></div>
      </div>

      {!q && dim && (
        <div className="cli-nav">
          <button className="btn btn-soft" onClick={() => (sel ? setSel(null) : setDim(null))}>← Voltar</button>
          <span className="cli-nav-bc">
            <button className="lnk" onClick={() => { setDim(null); setSel(null); }}>Clientes</button>
            {` › ${ICONE[dim]} ${ROTULO[dim]}`}{sel ? ` › ${sel === "—" ? SEM[dim] : sel}` : ""}
          </span>
        </div>
      )}

      {carregando ? (
        <div className="crm-card"><div className="pad muted">Carregando…</div></div>
      ) : q ? (
        <>
          <div className="cli-res">🔎 <b>{resultadosBusca.length}</b> resultado(s) para “{busca.trim()}”</div>
          {tabela(resultadosBusca)}
        </>
      ) : !dim ? (
        <div className="opt-grid">
          <button className="opt-card est" onClick={() => { setDim("estado"); setSel(null); }}>
            <span className="opt-ic">🗺️</span><span className="opt-tt">Por estado</span><span className="opt-sub">Clientes agrupados por UF</span>
          </button>
          <button className="opt-card rep" onClick={() => { setDim("representante"); setSel(null); }}>
            <span className="opt-ic">🧑‍💼</span><span className="opt-tt">Por representante</span><span className="opt-sub">Clientes de cada representante</span>
          </button>
          <button className="opt-card rep" onClick={() => { setDim("vendedor"); setSel(null); }}>
            <span className="opt-ic">👤</span><span className="opt-tt">Por vendedor interno</span><span className="opt-sub">Carteira de cada vendedor · inclui "Sem vendedor"</span>
          </button>
          <button className="opt-card let" onClick={() => { setDim("letra"); setSel(null); }}>
            <span className="opt-ic">🔤</span><span className="opt-tt">Por letra</span><span className="opt-sub">Índice A a Z pelo nome</span>
          </button>
          <button className="opt-card all" onClick={() => { setDim("todos"); setSel("*"); }}>
            <span className="opt-ic">☰</span><span className="opt-tt">Ver todos</span><span className="opt-sub">Lista completa ({lista.length})</span>
          </button>
        </div>
      ) : dim === "todos" ? (
        tabela(lista)
      ) : !sel ? (
        !gruposLista.length ? <div className="crm-card"><div className="pad muted">Nada para mostrar.</div></div> : (
          <div className="chip-grid">
            {gruposLista.map((g) => (
              <button key={g.key} className="chip-card" onClick={() => setSel(g.key)}>
                <span className="chip-tt">{ICONE[dim]} {g.key === "—" ? SEM[dim] : g.key}</span>
                <span className="chip-n">{g.cls.length} cliente(s)</span>
                {g.total > 0 && <span className="chip-t">{brl(g.total)}</span>}
              </button>
            ))}
          </div>
        )
      ) : (
        tabela(doGrupo)
      )}

      {novo && <ClienteModal cliente={novo} onFechar={() => setNovo(null)} onSalvo={() => { setNovo(null); recarregar(); }} />}
      {importar && <ImportarClientesModal onFechar={() => setImportar(false)} onImportou={() => { setImportar(false); recarregar(); }} />}
      {conversaAberta && <ConversaModal id={conversaAberta} onFechar={() => setConversaAberta(null)} onMudou={recarregar} />}

      {escolha && (
        <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) setEscolha(null); }}>
          <div className="modal-card" style={{ maxWidth: 460, width: "min(460px,96vw)" }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>Falar com {escolha.nome}</h3>
            <p className="muted" style={{ fontSize: 13.5 }}>Abre a conversa aqui mesmo (numa janela). Escolha em qual coluna do funil o card entra:</p>
            <div style={{ display: "grid", gap: 10, marginTop: 8 }}>
              <button className="btn btn-primary" style={{ textAlign: "left", lineHeight: 1.35, height: "auto", padding: "10px 14px" }} onClick={() => atender(escolha, "prospeccao")}>
                🎯 <b>Iniciar prospecção</b><br /><small style={{ opacity: .9 }}>Entra na coluna “Novo lead” do funil e abre a conversa</small>
              </button>
              <button className="btn btn-soft" style={{ textAlign: "left", lineHeight: 1.35, height: "auto", padding: "10px 14px" }} onClick={() => atender(escolha, "atendimento")}>
                💬 <b>Só conversar</b><br /><small className="muted">Ex.: fiscal, financeiro, dúvida — entra na coluna “Atendimento”</small>
              </button>
            </div>
            <div style={{ textAlign: "right", marginTop: 12 }}><button className="btn" onClick={() => setEscolha(null)}>Cancelar</button></div>
          </div>
        </div>
      )}

      {/* Barra flutuante quando há clientes marcados → montar campanha de reativação */}
      {selCli.size > 0 && (
        <div style={{ position: "fixed", left: "50%", transform: "translateX(-50%)", bottom: 20, zIndex: 60, background: "var(--card,#fff)", border: "1px solid var(--line)", borderRadius: 24, boxShadow: "0 10px 28px rgba(0,0,0,.25)", padding: "8px 10px 8px 18px", display: "flex", alignItems: "center", justifyContent: "center", gap: 12, flexWrap: "wrap", maxWidth: "calc(100vw - 24px)" }}>
          <b style={{ fontSize: 13 }}>{selCli.size} cliente(s) selecionado(s)</b>
          <button className="btn btn-soft" onClick={() => setSelCli(new Set())}>Limpar</button>
          <button className="btn btn-primary" onClick={() => setCampanha(true)}>📣 Campanha de reativação</button>
          {vends && <button className="btn btn-soft" onClick={() => setAtribVend(true)}>👤 Atribuir vendedor</button>}
        </div>
      )}
      {atribVend && vends && (
        <div className="modal-back" onClick={() => setAtribVend(false)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.4)", zIndex: 70, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <div className="card pad" onClick={(e) => e.stopPropagation()} style={{ width: 380, maxWidth: "92vw", background: "#fff", borderRadius: 14 }}>
            <h3 style={{ marginTop: 0 }}>👤 Atribuir vendedor interno</h3>
            <div className="muted2" style={{ marginBottom: 10 }}>{selCli.size} cliente(s) selecionado(s) irão para o vendedor escolhido.</div>
            <select className="inp" id="selVendLote" defaultValue="" style={{ width: "100%", padding: "8px 10px" }}>
              <option value="">— sem vendedor (desvincular) —</option>
              {vends.map((v) => <option key={v.id} value={v.id}>{v.nome}</option>)}
            </select>
            <div style={{ display: "flex", gap: 8, marginTop: 14, justifyContent: "flex-end" }}>
              <button className="btn btn-soft" onClick={() => setAtribVend(false)}>Cancelar</button>
              <button className="btn btn-primary" onClick={() => { const el = document.getElementById("selVendLote") as HTMLSelectElement | null; atribuirLote(el?.value ? el.value : null); }}>Aplicar</button>
            </div>
          </div>
        </div>
      )}
      {campanha && <CampanhaReativacaoModal clientes={lista.filter((c) => selCli.has(c.id) && c.whatsapp)} onFechar={() => setCampanha(false)} onCriada={() => { setCampanha(false); setSelCli(new Set()); recarregar(); }} />}
    </div>
  );
}

// ── Montar campanha de reativação a partir dos clientes selecionados ──────────────
function CampanhaReativacaoModal({ clientes, onFechar, onCriada }: { clientes: ClienteCrm[]; onFechar: () => void; onCriada: () => void }) {
  const MODELO = "Oi! 😊 Aqui é da *Big Tricot* 💛\nFaz um tempinho que a gente não conversa! Chegou coisa nova de tricô pra decoração — mantas, capas e almofadas lindas pro seu estoque.\nQuer que eu te mande o catálogo atualizado? 🧶";
  const [mensagem, setMensagem] = useState(MODELO);
  const [nome, setNome] = useState("");
  const [intervalo, setIntervalo] = useState("40");
  const [busy, setBusy] = useState(false);
  const pad = (n: number) => String(n).padStart(2, "0");
  const hojeStr = (() => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; })();
  const [agendar, setAgendar] = useState(false);
  const [agData, setAgData] = useState(() => { const d = new Date(Date.now() + 864e5); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; });
  const [agHora, setAgHora] = useState("09:00");
  const alvos = clientes.filter((c) => (c.whatsapp || "").replace(/\D/g, "").length >= 10);
  async function criar() {
    if (!mensagem.trim()) { dialog.alerta("Escreva a mensagem da campanha."); return; }
    if (!alvos.length) { dialog.alerta("Nenhum dos selecionados tem WhatsApp válido."); return; }
    let iniciar_em: number | undefined;
    if (agendar) {
      const ms = new Date(`${agData}T${agHora}`).getTime();
      if (!ms || isNaN(ms) || ms < Date.now() + 60000) { dialog.alerta("Escolha uma data e hora FUTURAS para agendar o início."); return; }
      iniciar_em = ms;
    }
    const quando = agendar ? `Vai COMEÇAR em ${agData.split("-").reverse().join("/")} às ${agHora}` : "Começa agora";
    if (!(await dialog.confirmarTexto(`Criar campanha de reativação para ${alvos.length} cliente(s)?\n\n${quando}, enviando 1 a cada ${intervalo}s pra não bloquear o número.`))) return;
    setBusy(true);
    try {
      const r = await api.atendCriarCampanha({ nome: nome.trim() || undefined, mensagem: mensagem.trim(), intervalo_seg: Number(intervalo) || 40, iniciar_em, alvos: alvos.map((c) => ({ telefone: c.whatsapp as string, nome: c.nome })) });
      if (r.error) { dialog.alerta(r.error); return; }
      // Marca os selecionados como PROSPECTADOS hoje — fica na lista com a data (não prospectar de novo).
      await api.marcarProspectados(alvos.map((c) => c.id)).catch(() => {});
      dialog.alerta(agendar
        ? `Campanha agendada! ${r.total} cliente(s). A Big começa a enviar em ${agData.split("-").reverse().join("/")} às ${agHora}, aos poucos.`
        : `Campanha criada! ${r.total} cliente(s). A Big começa a enviar aos poucos — cada mensagem aparece na conversa do cliente.`);
      onCriada();
    } catch (e) { dialog.alerta((e as Error).message || "Não consegui criar a campanha."); } finally { setBusy(false); }
  }
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 520, width: "min(520px,96vw)" }} onClick={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>📣 Campanha de reativação</h3>
        <p className="muted" style={{ fontSize: 13 }}>A Big envia a mensagem <b>aos poucos</b> (1 a cada X segundos) pros <b>{alvos.length}</b> cliente(s) selecionado(s) que têm WhatsApp. Cada envio aparece na conversa do cliente (com ✓✓).</p>
        <label className="fld full">Nome da campanha (opcional)<input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Reativação Augusto — agosto" /></label>
        <label className="fld full" style={{ marginTop: 8 }}>Mensagem<textarea value={mensagem} onChange={(e) => setMensagem(e.target.value)} rows={6} style={{ width: "100%", resize: "vertical", fontFamily: "inherit", fontSize: 13 }} /></label>
        <label className="fld" style={{ marginTop: 8, display: "inline-flex", flexDirection: "column" }}>Enviar 1 a cada
          <span><input type="number" min={15} max={600} value={intervalo} onChange={(e) => setIntervalo(e.target.value)} style={{ width: 70 }} /> segundos <span className="muted2">(recomendado ≥ 40s)</span></span>
        </label>
        <label style={{ marginTop: 12, display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontSize: 13.5, fontWeight: 600 }}>
          <input type="checkbox" checked={agendar} onChange={(e) => setAgendar(e.target.checked)} style={{ width: 16, height: 16 }} />
          ⏰ Agendar o início para outro dia (em vez de começar agora)
        </label>
        {agendar && (
          <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap", alignItems: "center" }}>
            <input type="date" value={agData} min={hojeStr} onChange={(e) => setAgData(e.target.value)} style={{ padding: "7px 9px", borderRadius: 8, border: "1px solid var(--line)", fontSize: 13 }} />
            <input type="time" value={agHora} onChange={(e) => setAgHora(e.target.value)} style={{ padding: "7px 9px", borderRadius: 8, border: "1px solid var(--line)", fontSize: 13 }} />
            <span className="muted2" style={{ fontSize: 12 }}>A Big começa nesse dia/horário, aí vai aos poucos.</span>
          </div>
        )}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
          <button className="btn" onClick={onFechar}>Cancelar</button>
          <button className="btn btn-primary" disabled={busy} onClick={criar}>{busy ? "Criando…" : agendar ? `⏰ Agendar campanha (${alvos.length})` : `📣 Criar campanha (${alvos.length})`}</button>
        </div>
      </div>
    </div>
  );
}

// ── FICHA 360 de um cliente ───────────────────────────────────────────────────
export function ClienteFicha() {
  const { id } = useParams();
  const nav = useNavigate();
  const [f, setF] = useState<TFicha | null>(null);
  const [erro, setErro] = useState("");
  const [editar, setEditar] = useState(false);
  const [escolha, setEscolha] = useState(false); // abrir chooser "prospecção x só conversar"
  const [abrindo, setAbrindo] = useState(false);
  const [conversaAberta, setConversaAberta] = useState<string | null>(null); // conversa aberta como janela por cima da ficha
  // ETAPA 6 — vendedor interno (carteira)
  const [vends, setVends] = useState<{ id: string; nome: string }[] | null>(null); // null = ainda não sei / sem permissão
  const [editVend, setEditVend] = useState(false);
  const [salvandoVend, setSalvandoVend] = useState(false);
  const [hist, setHist] = useState<{ de_nome: string; para_nome: string; por_nome: string | null; quando: string }[] | null>(null);
  const [linkCat, setLinkCat] = useState<{ link: string; rep_nome: string } | null>(null);
  const [linkCopiado, setLinkCopiado] = useState(false);

  function recarregar() {
    if (!id) return;
    api.obterCliente(id).then(setF).catch((e) => setErro((e as Error).message || "erro"));
  }
  useEffect(() => { setF(null); setErro(""); setHist(null); setEditVend(false); recarregar(); /* eslint-disable-next-line */ }, [id]);
  // carrega os vendedores elegíveis (se o usuário tiver permissão pra editar carteira; senão fica null)
  useEffect(() => { api.vendedoresInternos().then(setVends).catch(() => setVends(null)); }, []);
  useEffect(() => { if (!id) return; setLinkCat(null); setLinkCopiado(false); api.clienteLinkCatalogo(id).then((r) => setLinkCat(r.ok ? r : null)).catch(() => setLinkCat(null)); }, [id]);
  async function salvarVendedor(usuario_id: string | null) {
    if (!id) return;
    setSalvandoVend(true);
    try { const r = await api.setClienteVendedor(id, usuario_id); if (r.error) dialog.alerta(r.error === "sem_permissao" ? "Você não tem permissão para alterar a carteira." : "Não consegui salvar."); else { setEditVend(false); recarregar(); if (hist) carregarHist(); } }
    finally { setSalvandoVend(false); }
  }
  function carregarHist() { if (!id) return; api.clienteVendedorHist(id).then(setHist).catch(() => setHist([])); }

  // Abre a conversa do cliente LÁ NO FUNIL (e fica por lá). destino "prospeccao"
  // → coluna "Novo lead"; "atendimento" → coluna "Atendimento" (só conversa).
  async function atender(destino: "prospeccao" | "atendimento") {
    if (!f) return;
    setEscolha(false); setAbrindo(true);
    try {
      const r = await api.abrirConversaDoCard({ telefone: f.whatsapp, nome: f.nome, cliente_id: f.id, destino });
      // Abre a conversa como JANELA por cima da ficha (não navega pro funil) — ao fechar, você volta
      // pra ficha do cliente e continua de onde parou.
      if (r.id) setConversaAberta(r.id);
      else dialog.alerta(r.error || "Este cliente não tem WhatsApp no cadastro. Adicione o número e tente de novo.");
    } catch {
      dialog.alerta("Não consegui abrir a conversa agora. Tente de novo em instantes.");
    } finally { setAbrindo(false); }
  }

  if (erro) return <div className="quadro-page"><div className="page-head"><div><h1>Cliente</h1><div className="breadcrumb"><Link to="/clientes">Comercial › Clientes</Link></div></div></div><div className="card pad muted">{erro}</div></div>;
  if (!f) return <div className="quadro-page"><div className="card pad">Carregando…</div></div>;
  const wa = waHref(f.whatsapp);

  return (
    <div className="quadro-page">
      <div className="page-head">
        <div>
          <h1>{f.nome}</h1>
          <div className="breadcrumb"><Link to="/clientes">Comercial › Clientes</Link> › ficha</div>
        </div>
        <div className="row-gap" style={{ display: "flex", gap: 10 }}>
          {/* Volta pra lista NO PONTO onde você estava (a camada/grupo fica na URL). Se abriu
              o cliente direto por link, cai na lista de clientes. */}
          <button className="btn" onClick={() => { if (window.history.length > 1) nav(-1); else nav("/clientes"); }}>← Voltar</button>
          <button className="btn" onClick={() => setEditar(true)}>✏️ Editar</button>
        </div>
      </div>

      <div className="ficha">
        <div className="fbox">
          <div className="fhead">
            <div className="fav-big">{iniciais(f.nome)}</div>
            <div><div style={{ fontWeight: 800, fontSize: 17 }}>{f.nome}</div><div className="muted2">Cliente desde {dataBr(f.created_at)}</div></div>
          </div>
          {wa ? (
            <button className="wa wa-big wa-btn" disabled={abrindo} onClick={() => setEscolha(true)}>{abrindo ? "abrindo…" : "🟢 Abrir conversa"}</button>
          ) : (
            <div className="wa wa-big off">WhatsApp não cadastrado</div>
          )}
          <div className="frow"><span className="k">Contato</span> {f.contato || "—"}</div>
          <div className="frow"><span className="k">WhatsApp</span> {f.whatsapp || "—"}</div>
          <div className="frow"><span className="k">Instagram</span> {f.instagram
            ? <a href={/^https?:\/\//i.test(f.instagram) ? f.instagram : `https://instagram.com/${f.instagram.replace(/^@/, "")}`} target="_blank" rel="noreferrer">📸 {f.instagram}</a>
            : "—"}</div>
          <div className="frow"><span className="k">E-mail</span> {f.email || "—"}</div>
          <div className="frow"><span className="k">Cidade</span> {[f.cidade, f.uf].filter(Boolean).join(" · ") || "—"}</div>
          <div className="frow"><span className="k">CNPJ</span> {f.cnpj || "—"}</div>
          {(f.fantasia || f.razao_social) && <div className="frow"><span className="k">Nome fantasia</span> {f.fantasia || "—"}</div>}{f.razao_social && <div className="frow"><span className="k">Razão social</span> {f.razao_social}</div>}
          {f.cnpj && <div className="frow"><span className="k">Situação CNPJ</span> {f.cnpj_situacao
            ? <span style={{ fontWeight: 700, color: f.cnpj_situacao.toUpperCase().includes("ATIVA") ? "#059669" : "#dc2626" }}>{f.cnpj_situacao.toUpperCase().includes("ATIVA") ? "✅ " : "⚠️ "}{f.cnpj_situacao}</span>
            : <span className="muted2">— (na fila pra checar)</span>}</div>}
          <div className="frow"><span className="k">Representante</span> {f.representante ? <span className="rep-cli">🧑‍💼 {f.representante}</span> : "—"}</div>
          <div className="frow"><span className="k">Catálogo</span> {linkCat ? (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <input readOnly value={linkCat.link} onFocus={(e) => e.currentTarget.select()} style={{ width: 300, maxWidth: "100%", padding: "4px 8px", border: "1px solid #d6d0c4", borderRadius: 6, fontSize: 12.5 }} />
              <button className="btn btn-soft" style={{ padding: "2px 10px", fontSize: 12 }} onClick={() => { try { navigator.clipboard.writeText(linkCat.link).then(() => setLinkCopiado(true)); } catch { /* sem permissão: o link está no campo, é só copiar */ } }}>{linkCopiado ? "Copiado" : "Copiar"}</button>
              {wa && <a className="btn btn-soft" style={{ padding: "2px 10px", fontSize: 12 }} href={wa + "?text=" + encodeURIComponent("Olá! Segue o catálogo da Big Tricot para você consultar e fazer seus pedidos: " + linkCat.link)} target="_blank" rel="noreferrer">Enviar no WhatsApp</a>}
              {linkCat.rep_nome && <span className="muted2">vinculado a {linkCat.rep_nome}</span>}
            </span>
          ) : "—"}</div>
          <div className="frow"><span className="k">Vendedor interno</span>
            {!editVend ? (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                {f.vendedor_interno_nome ? <span className="rep-cli" style={{ background: "#eef2ff", color: "#3730a3" }}>👤 {f.vendedor_interno_nome}</span> : <span className="muted2">— sem vendedor</span>}
                {vends && <button className="btn btn-soft" style={{ padding: "2px 10px", fontSize: 12 }} onClick={() => setEditVend(true)}>Alterar</button>}
                {vends && <button className="btn" style={{ padding: "2px 10px", fontSize: 12, background: "transparent" }} onClick={() => { if (hist) setHist(null); else carregarHist(); }}>{hist ? "ocultar histórico" : "histórico"}</button>}
              </span>
            ) : (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <select className="inp" defaultValue={f.vendedor_interno || ""} id="selVend" disabled={salvandoVend} style={{ padding: "4px 8px" }}>
                  <option value="">— sem vendedor —</option>
                  {(vends || []).map((v) => <option key={v.id} value={v.id}>{v.nome}</option>)}
                </select>
                <button className="btn btn-ok" style={{ padding: "3px 10px", fontSize: 12 }} disabled={salvandoVend} onClick={() => { const el = document.getElementById("selVend") as HTMLSelectElement | null; salvarVendedor(el?.value ? el.value : null); }}>Salvar</button>
                <button className="btn btn-soft" style={{ padding: "3px 10px", fontSize: 12 }} disabled={salvandoVend} onClick={() => setEditVend(false)}>Cancelar</button>
              </span>
            )}
          </div>
          {hist && (
            <div className="frow" style={{ display: "block" }}>
              <div className="muted2" style={{ marginBottom: 4 }}>Histórico da carteira</div>
              {hist.length === 0 ? <div className="muted2">Sem alterações registradas.</div> : (
                <ul style={{ margin: 0, paddingLeft: 16, fontSize: 12.5, color: "#555" }}>
                  {hist.map((h, i) => <li key={i}>{dataBr(h.quando)} — <b>{h.de_nome}</b> → <b>{h.para_nome}</b>{h.por_nome ? <> (por {h.por_nome})</> : null}</li>)}
                </ul>
              )}
            </div>
          )}
          <div className="frow"><span className="k">Último faturamento</span> {f.ultimo_faturamento
            ? <>🧾 {dataBr(f.ultimo_faturamento)} <span className="muted2">({desde(f.ultimo_faturamento)})</span></>
            : "—"}</div>
          {f.observacao && <div className="frow obs"><span className="k">Obs.</span> {f.observacao}</div>}
        </div>

        <div>
          <div className="fkpis">
            <div className="fkpi"><div className="n">{brl(f.kpis.total)}</div><div className="l">Total comprado</div></div>
            <div className="fkpi"><div className="n">{f.kpis.pedidos}</div><div className="l">Pedidos</div></div>
            <div className="fkpi"><div className="n">{brl(f.kpis.ticket)}</div><div className="l">Ticket médio</div></div>
            <div className="fkpi"><div className="n">{desde(f.kpis.ultima)}</div><div className="l">Última compra</div></div>
          </div>
          <div className="crm-card">
            <div className="crm-card-hd">Histórico de compras</div>
            {!f.compras.length ? (
              <div className="pad muted">Nenhuma compra registrada para este cliente ainda.</div>
            ) : (
              <div className="crm-scroll">
                <table className="crm">
                  <thead><tr><th>Pedido</th><th>Data da compra</th><th>Emissão da nota</th><th>Valor</th><th>Forma de pagamento</th><th>Situação</th><th>Setor / fase</th></tr></thead>
                  <tbody>
                    {f.compras.map((p) => (
                      <tr key={p.numero}>
                        <td>{p.numero ? "#" + p.numero : "—"}</td>
                        <td>{dataBr(p.data_compra)}</td>
                        <td>{p.data_nf ? dataBr(p.data_nf) : "—"}</td>
                        <td className="money">{brl(p.valor)}</td>
                        <td>{p.forma || "—"}</td>
                        <td>{p.situacao}</td>
                        <td>{p.etapa || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>

      {escolha && (
        <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) setEscolha(false); }}>
          <div className="modal-card" style={{ maxWidth: 460, width: "min(460px,96vw)" }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>Falar com {f.nome}</h3>
            <p className="muted" style={{ fontSize: 13.5 }}>Abre a conversa aqui mesmo (numa janela). Escolha em qual coluna do funil o card entra:</p>
            <div style={{ display: "grid", gap: 10, marginTop: 8 }}>
              <button className="btn btn-primary" style={{ textAlign: "left", lineHeight: 1.35, height: "auto", padding: "10px 14px" }} onClick={() => atender("prospeccao")}>
                🎯 <b>Iniciar prospecção</b><br /><small style={{ opacity: .9 }}>Entra na coluna “Novo lead” do funil e abre a conversa</small>
              </button>
              <button className="btn btn-soft" style={{ textAlign: "left", lineHeight: 1.35, height: "auto", padding: "10px 14px" }} onClick={() => atender("atendimento")}>
                💬 <b>Só conversar</b><br /><small className="muted">Ex.: fiscal, financeiro, dúvida — entra na coluna “Atendimento”</small>
              </button>
            </div>
            <div style={{ textAlign: "right", marginTop: 12 }}><button className="btn" onClick={() => setEscolha(false)}>Cancelar</button></div>
          </div>
        </div>
      )}
      {editar && <ClienteModal cliente={f} onFechar={() => setEditar(false)} onSalvo={() => { setEditar(false); recarregar(); }} />}
      {conversaAberta && <ConversaModal id={conversaAberta} onFechar={() => setConversaAberta(null)} onMudou={recarregar} />}
    </div>
  );
}

// ── Modal de novo/editar cliente ──────────────────────────────────────────────
function ClienteModal({ cliente, onFechar, onSalvo }: { cliente: Partial<ClienteCrm>; onFechar: () => void; onSalvo: () => void }) {
  const [f, setF] = useState<Partial<ClienteCrm>>({ ...cliente });
  const [salvando, setSalvando] = useState(false);
  const set = (k: keyof ClienteCrm, v: string) => setF((x) => ({ ...x, [k]: v }));
  async function salvar() {
    // Todos os campos são obrigatórios (menos Instagram, Nascimento, Observação, bloqueio e a região, que já tem "Automático").
    const obrig: [keyof ClienteCrm, string][] = [["nome", "Nome / Razão social"], ["contato", "Contato (pessoa)"], ["whatsapp", "WhatsApp"], ["email", "E-mail"], ["representante", "Representante"], ["cidade", "Cidade"], ["uf", "UF"], ["cnpj", "CNPJ"]];
    const faltam = obrig.filter(([k]) => !String(f[k] || "").trim()).map(([, n]) => n);
    if (faltam.length) { dialog.alerta("Preencha os campos obrigatórios: " + faltam.join(", ") + "."); return; }
    setSalvando(true);
    try { await api.salvarCliente(f); onSalvo(); }
    catch (e) { dialog.alerta((e as Error).message); }
    finally { setSalvando(false); }
  }
  const novo = !cliente.id;
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-hd" style={{ background: "linear-gradient(130deg,#4f46e5,#7c3aed)" }}>
          <div className="modal-hd-top"><span className="modal-pills"><span className="modal-pill">{novo ? "Novo cliente" : "Editar cliente"}</span></span><button className="modal-x" onClick={onFechar}>✕</button></div>
        </div>
        <div className="modal-bd">
          <div className="form-grid">
            <label className="fld full">Nome / Razão social *<input value={f.nome || ""} onChange={(e) => set("nome", e.target.value)} autoFocus /></label>
            <label className="fld">Contato (pessoa) *<input value={f.contato || ""} onChange={(e) => set("contato", e.target.value)} /></label>
            <label className="fld">WhatsApp *<input value={f.whatsapp || ""} onChange={(e) => set("whatsapp", e.target.value)} placeholder="(31) 9 9999-9999" /></label>
            <label className="fld">Instagram<input value={f.instagram || ""} onChange={(e) => set("instagram", e.target.value)} placeholder="@perfil ou link" /></label>
            <label className="fld">E-mail *<input value={f.email || ""} onChange={(e) => set("email", e.target.value)} /></label>
            <label className="fld">Representante *<input value={f.representante || ""} onChange={(e) => set("representante", e.target.value)} /></label>
            <label className="fld">Cidade *<input value={f.cidade || ""} onChange={(e) => set("cidade", e.target.value)} /></label>
            <label className="fld uf">UF *<input value={f.uf || ""} onChange={(e) => set("uf", e.target.value)} maxLength={2} /></label>
            <label className="fld">CNPJ *<input value={f.cnpj || ""} onChange={(e) => set("cnpj", e.target.value)} /></label>
            <label className="fld">🏷️ Preço na loja (região)<select value={f.loja_regiao || ""} onChange={(e) => set("loja_regiao", e.target.value)}>
              <option value="">Automático (pela UF)</option>
              <option value="sul">Sul (tabela base)</option>
              <option value="norte">Norte/Nordeste (tabela norte)</option>
            </select></label>
            <label className="fld">🎂 Nascimento<input type="date" value={f.nascimento || ""} onChange={(e) => set("nascimento", e.target.value)} /></label>
            <label className="fld full">Observação<textarea value={f.observacao || ""} onChange={(e) => set("observacao", e.target.value)} rows={3} placeholder="Anotações sobre o cliente (opcional)" /></label>
          </div>
          <div style={{ fontSize: 12, color: "var(--muted, #64748b)", marginTop: 4 }}>* campo obrigatório</div>
          <label className="fld full" style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: 8, marginTop: 6, padding: "10px 12px", borderRadius: 8, border: "1px solid " + (f.bloqueado ? "#fecaca" : "var(--line)"), background: f.bloqueado ? "#fef2f2" : "transparent" }}>
            <input type="checkbox" checked={!!f.bloqueado} onChange={(e) => setF((x) => ({ ...x, bloqueado: e.target.checked }))} style={{ width: 18, height: 18 }} />
            <span><b>🚫 Bloquear mensagens</b> — não enviar <b>nenhuma</b> mensagem no WhatsApp pra este cliente (caloteiro / inadimplente). Vale pro robô e pras automáticas.</span>
          </label>
        </div>
        <div className="modal-ft">
          <button className="btn" onClick={onFechar}>Cancelar</button>
          <button className="kbtn go" disabled={salvando} onClick={salvar}>{salvando ? "Salvando…" : "Salvar"}</button>
        </div>
      </div>
    </div>
  );
}

// ── Importar planilha de clientes (xlsx/csv) ─────────────────────────────────────
function ImportarClientesModal({ onFechar, onImportou }: { onFechar: () => void; onImportou: () => void }) {
  const [linhas, setLinhas] = useState<Record<string, string>[]>([]);
  const [rep, setRep] = useState("");
  const [nomeArq, setNomeArq] = useState("");
  const [erro, setErro] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const norm = (s: unknown) => String(s ?? "").trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]/g, "");
  const dig = (s: unknown) => String(s ?? "").replace(/\D/g, "");

  async function carregar(file: File) {
    setErro(""); setMsg(""); setLinhas([]);
    setNomeArq(file.name);
    setRep((r) => r || file.name.replace(/\.[^.]+$/, "").replace(/^clientes[_\s-]*/i, "").trim());
    try {
      const XLSX = await import("xlsx");
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array", cellDates: true });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, blankrows: false });
      if (!rows.length) { setErro("Planilha vazia."); return; }
      const head = (rows[0] as unknown[]).map(norm);
      const col = (...ns: string[]) => head.findIndex((h) => ns.includes(h));
      const iNome = col("nome", "razaosocial", "cliente"), iFant = col("fantasia", "nomefantasia"), iUf = col("uf", "estado"),
        iCid = col("cidade"), iCel = col("celular", "whatsapp", "whats", "cel"), iDdd = col("ddd"),
        iFone = col("fones", "fone", "telefone", "tel"), iMail = col("email"), iCnpj = col("cnpjcpf", "cnpj", "cpf"),
        iRep = col("representante", "representantenome", "vendedor", "rep");
      // Data da última compra: aceita "Data Ult_Venda", "Ultima Compra" etc.
      let iUlt = col("dataultvenda", "dataultimavenda", "ultimacompra", "dataultimacompra", "ultvenda", "ultimavenda");
      if (iUlt < 0) iUlt = head.findIndex((h) => h.includes("ult") && (h.includes("venda") || h.includes("compra")));
      // Data do último faturamento: "Data faturamento".
      let iFat = col("datafaturamento", "faturamento", "dataultimofaturamento", "dataultfaturamento", "ultimofaturamento");
      if (iFat < 0) iFat = head.findIndex((h) => h.includes("fatur"));
      if (iNome < 0 && iFant < 0) { setErro("Não achei a coluna 'Nome' (nem 'Razão Social'/'Fantasia'). Confira o cabeçalho da planilha."); return; }
      // Se a planilha traz o representante POR LINHA, não força um rep único pra todos (senão marcaria
      // todo mundo com o nome do arquivo). Limpa o código do ERP ("43 - PEDRO HENRIQUE" → "PEDRO HENRIQUE").
      if (iRep >= 0) setRep("");
      const limpaRep = (s: unknown) => String(s ?? "").trim().replace(/^\s*\d+\s*-\s*/, "").trim();
      const out: Record<string, string>[] = [];
      for (const r of rows.slice(1)) {
        const row = r as unknown[];
        const razao = iNome >= 0 ? String(row[iNome] ?? "").trim() : "";
        const fant = iFant >= 0 ? String(row[iFant] ?? "").trim() : "";
        // Nome do cliente = nome FANTASIA (mais reconhecível na lista); cai pra razão social se não tiver.
        const nome = fant || razao;
        if (!nome) continue;
        const ddd = iDdd >= 0 ? dig(row[iDdd]) : "";
        const num = dig(iCel >= 0 ? row[iCel] : "") || dig(iFone >= 0 ? row[iFone] : "");
        const wa = num ? (num.length >= 10 ? num : ddd + num) : "";
        out.push({
          nome, uf: iUf >= 0 ? String(row[iUf] ?? "").trim().toUpperCase().slice(0, 2) : "",
          cidade: iCid >= 0 ? String(row[iCid] ?? "").trim() : "", whatsapp: wa,
          email: iMail >= 0 ? String(row[iMail] ?? "").trim() : "", cnpj: iCnpj >= 0 ? String(row[iCnpj] ?? "").trim() : "",
          representante: iRep >= 0 ? limpaRep(row[iRep]) : "",
          ultima_compra: iUlt >= 0 ? toISO(row[iUlt]) : "",
          ultimo_faturamento: iFat >= 0 ? toISO(row[iFat]) : "",
          // Guarda a razão social (nome legal) na observação quando o nome usado foi o fantasia.
          observacao: razao && razao !== nome ? `Razão social: ${razao}` : "",
        });
      }
      if (!out.length) { setErro("Nenhum cliente com nome encontrado."); return; }
      setLinhas(out);
    } catch { setErro("Não consegui ler o arquivo. Use .xlsx ou .csv."); }
  }

  async function importar() {
    if (!linhas.length) return;
    setBusy(true); setMsg(""); setErro("");
    try {
      // Importa em LOTES (planilhas grandes, tipo 1.200+ linhas, estouram o tempo do servidor se vão
      // de uma vez só). Cada lote é uma chamada; vai somando o resultado e mostrando o progresso.
      const LOTE = 150;
      let criados = 0, atualizados = 0;
      for (let i = 0; i < linhas.length; i += LOTE) {
        const r = await api.importarClientes({ representante: rep.trim(), clientes: linhas.slice(i, i + LOTE) });
        if (r.error) { setErro(r.error); return; }
        criados += r.criados || 0; atualizados += r.atualizados || 0;
        setMsg(`Importando… ${Math.min(i + LOTE, linhas.length)}/${linhas.length}`);
      }
      setMsg(`✓ ${criados} novos, ${atualizados} atualizados${rep.trim() ? ` · vinculados a ${rep.trim()}` : ""}.`);
      setTimeout(onImportou, 1800);
    } catch { setErro("Erro ao importar."); } finally { setBusy(false); }
  }

  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 560, width: "min(560px,96vw)", color: "#1e293b" }} onClick={(e) => e.stopPropagation()}>
        <h2 style={{ marginTop: 0 }}>📥 Importar clientes por planilha</h2>
        <p className="muted" style={{ fontSize: 13 }}>Aceita Excel (.xlsx) ou CSV. Entende: <b>Razão Social, Fantasia, UF, Cidade, DDD, Fones, Celular, email, CNPJ_CPF, Representante, Última Compra</b>. Casa com quem já existe pelo <b>CNPJ</b> (ou nome) e <b>preenche só o que está faltando</b>, sem apagar o que já é bom.</p>

        <input type="file" accept=".xlsx,.xls,.csv" onChange={(e) => e.target.files?.[0] && carregar(e.target.files[0])} style={{ margin: "8px 0" }} />

        {erro && <div style={{ background: "#fef2f2", color: "#991b1b", borderRadius: 8, padding: "8px 12px", fontSize: 13 }}>{erro}</div>}

        {linhas.length > 0 && (
          <>
            <div style={{ background: "#ecfdf5", color: "#065f46", borderRadius: 8, padding: "8px 12px", fontSize: 13.5, margin: "8px 0" }}>
              ✅ <b>{linhas.length}</b> clientes lidos de <b>{nomeArq}</b>. Ex.: {linhas.slice(0, 3).map((l) => l.nome).join(", ")}…
            </div>
            <label className="campo"><span className="campo-label">Representante destes clientes (vincula todos)</span>
              <input value={rep} onChange={(e) => setRep(e.target.value)} placeholder="Ex.: Augusto (é criado se não existir)" /></label>
          </>
        )}

        {msg && <div style={{ background: "#ecfdf5", color: "#065f46", borderRadius: 8, padding: "8px 12px", fontSize: 13.5, marginTop: 8 }}>{msg}</div>}

        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 14 }}>
          <button className="btn btn-soft" onClick={onFechar}>Fechar</button>
          <button className="btn btn-primary" disabled={busy || !linhas.length} onClick={importar}>{busy ? "Importando…" : `Importar ${linhas.length || ""}`}</button>
        </div>
      </div>
    </div>
  );
}
