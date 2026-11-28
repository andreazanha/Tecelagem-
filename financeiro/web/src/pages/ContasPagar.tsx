import { useEffect, useMemo, useRef, useState } from "react";
import { api, fmtMoeda, fmtData, hojeISO, parseMoeda, ApiErro, uploadAnexo, anexoUrl } from "../api";
import { Icon, Modal, Campo } from "../ui";

interface Conta {
  id: string; descricao: string; credor_id: string | null; credor_nome: string | null;
  categoria_id: string | null; categoria_nome: string | null; documento: string | null;
  valor: number; valor_pago: number; vencimento: string; competencia: string | null;
  status: string; parcela_num: number; parcela_total: number; grupo_id: string | null;
  conta_bancaria_id: string | null; observacao: string | null; anexos_qtd?: number;
}
interface Resumo { aberto_total: number; vencido_total: number; hoje_total: number; semana_total: number; vencido_qtd: number; hoje_qtd: number; aberto_qtd: number; pago_mes: number; }
interface Cat { id: string; nome: string; ativo: number }
interface Credor { id: string; nome: string; ativo: number }
interface ContaBanco { id: string; nome: string; ativo: number }

const COLS = "38px 110px 1fr 148px 100px 118px 110px 118px 104px";

export default function ContasPagar({ irVencidas, onMudou }: { irVencidas?: number; onMudou?: () => void } = {}) {
  const [contas, setContas] = useState<Conta[]>([]);
  const [resumo, setResumo] = useState<Resumo | null>(null);
  const [cats, setCats] = useState<Cat[]>([]);
  const [credores, setCredores] = useState<Credor[]>([]);
  const [bancos, setBancos] = useState<ContaBanco[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);

  // filtros
  const [status, setStatus] = useState("em_aberto");
  const [q, setQ] = useState("");
  const [categoria, setCategoria] = useState("");
  const [de, setDe] = useState("");
  const [ate, setAte] = useState("");

  // janelas
  const [editar, setEditar] = useState<Conta | "nova" | null>(null);
  const [pagar, setPagar] = useState<Conta | null>(null);
  const [pagarLote, setPagarLote] = useState<Conta[] | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());

  function aviso(tipo: "ok" | "erro", texto: string) { setMsg({ tipo, texto }); setTimeout(() => setMsg(null), 4000); }

  async function carregarListas() {
    try {
      const [rc, rr, rb] = await Promise.all([
        api.get<{ categorias: Cat[] }>("/cadastros/categorias"),
        api.get<{ credores: Credor[] }>("/cadastros/credores"),
        api.get<{ contas: ContaBanco[] }>("/cadastros/contas-bancarias"),
      ]);
      setCats(rc.categorias); setCredores(rr.credores); setBancos(rb.contas);
    } catch {}
  }

  async function carregar() {
    setCarregando(true);
    try {
      const p = new URLSearchParams();
      p.set("status", status);
      if (q.trim()) p.set("q", q.trim());
      if (categoria) p.set("categoria_id", categoria);
      if (de) p.set("de", de);
      if (ate) p.set("ate", ate);
      const [lista, res] = await Promise.all([
        api.get<{ contas: Conta[] }>("/contas-pagar?" + p.toString()),
        api.get<Resumo>("/contas-pagar/resumo"),
      ]);
      setContas(lista.contas); setResumo(res); setSel(new Set()); onMudou?.();
    } catch (e) {
      aviso("erro", e instanceof ApiErro ? e.message : "Erro ao carregar.");
    }
    setCarregando(false);
  }

  useEffect(() => { carregarListas(); }, []);
  useEffect(() => { if (irVencidas) setStatus("vencidas"); /* eslint-disable-next-line */ }, [irVencidas]);
  useEffect(() => { carregar(); /* eslint-disable-next-line */ }, [status, categoria, de, ate]);
  // busca com debounce
  useEffect(() => { const t = setTimeout(carregar, 350); return () => clearTimeout(t); /* eslint-disable-next-line */ }, [q]);

  const hoje = hojeISO();
  function situacao(c: Conta): { cls: string; badge: string; label: string } {
    if (c.status === "cancelada") return { cls: "sit-cancelada", badge: "b-cancelada", label: "Cancelada" };
    if (c.status === "paga") return { cls: "sit-paga", badge: "b-paga", label: "Paga" };
    if (c.vencimento < hoje) return { cls: "sit-vencida", badge: "b-vencida", label: c.status === "parcial" ? "Vencida (parcial)" : "Vencida" };
    if (c.vencimento === hoje) return { cls: "sit-hoje", badge: c.status === "parcial" ? "b-parcial" : "b-aberta", label: c.status === "parcial" ? "Parcial · hoje" : "Vence hoje" };
    return { cls: "", badge: c.status === "parcial" ? "b-parcial" : "b-aberta", label: c.status === "parcial" ? "Parcial" : "Em aberto" };
  }

  const totalLista = useMemo(() => contas.reduce((s, c) => s + (c.status === "cancelada" ? 0 : (c.valor - c.valor_pago)), 0), [contas]);
  const pagaveis = useMemo(() => contas.filter((c) => c.status === "aberta" || c.status === "parcial"), [contas]);
  const selecionadas = useMemo(() => contas.filter((c) => sel.has(c.id)), [contas, sel]);
  const totalSel = useMemo(() => selecionadas.reduce((s, c) => s + (c.valor - c.valor_pago), 0), [selecionadas]);
  const todasMarcadas = pagaveis.length > 0 && pagaveis.every((c) => sel.has(c.id));
  function toggleSel(id: string) { setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; }); }
  function toggleTodas() { setSel(todasMarcadas ? new Set() : new Set(pagaveis.map((c) => c.id))); }

  async function excluir(c: Conta) {
    if (!confirm(`Excluir a conta "${c.descricao}"? Esta ação não pode ser desfeita.`)) return;
    try { await api.del("/contas-pagar/" + c.id); aviso("ok", "Conta excluída."); carregar(); }
    catch (e) { aviso("erro", e instanceof ApiErro ? e.message : "Erro ao excluir."); }
  }
  async function cancelar(c: Conta) {
    if (!confirm(`Cancelar a conta "${c.descricao}"? Ela deixa de contar no total a pagar.`)) return;
    try { await api.post("/contas-pagar/" + c.id + "/cancelar"); aviso("ok", "Conta cancelada."); carregar(); }
    catch (e) { aviso("erro", e instanceof ApiErro ? e.message : "Erro ao cancelar."); }
  }

  const kpis: { chave: string; label: string; valor: string; sub?: string; ic: string; cor: string }[] = resumo ? [
    { chave: "em_aberto", label: "Em aberto", valor: fmtMoeda(resumo.aberto_total), sub: `${resumo.aberto_qtd} conta(s)`, ic: "wallet", cor: "ds-ic-blue" },
    { chave: "vencidas", label: "Vencidas", valor: fmtMoeda(resumo.vencido_total), sub: `${resumo.vencido_qtd} conta(s)`, ic: "alert", cor: "ds-ic-red" },
    { chave: "hoje", label: "Vence hoje", valor: fmtMoeda(resumo.hoje_total), ic: "clock", cor: "ds-ic-amber" },
    { chave: "semana", label: "Próximos 7 dias", valor: fmtMoeda(resumo.semana_total), ic: "calendar", cor: "ds-ic-orange" },
    { chave: "pago", label: "Pago no mês", valor: fmtMoeda(resumo.pago_mes), ic: "check", cor: "ds-ic-green" },
  ] : [];

  return (
    <div>
      <div className="ds-pagehd" style={{ display: "flex", alignItems: "center", marginBottom: 14 }}>
        <div>
          <div className="ds-crumb">Financeiro</div>
          <h1 className="ds-title">Contas a Pagar</h1>
        </div>
        <div style={{ flex: 1 }} />
        <button className="ds-btn ds-pri" onClick={() => setEditar("nova")}><Icon n="plus" />Nova conta</button>
      </div>

      {msg && (
        <div style={{ marginBottom: 12, padding: "9px 13px", borderRadius: 8, fontSize: 13, fontWeight: 600,
          background: msg.tipo === "ok" ? "var(--ds-green-soft)" : "var(--ds-red-soft)",
          color: msg.tipo === "ok" ? "var(--ds-green)" : "var(--ds-red)" }}>{msg.texto}</div>
      )}

      {resumo && (resumo.vencido_qtd > 0 || resumo.hoje_qtd > 0) && status !== "vencidas" && (
        <div className={"btf-alert" + (resumo.vencido_qtd === 0 ? " ds-amber" : "")}>
          <Icon n="alert" size={17} />
          <span>
            {resumo.vencido_qtd > 0 ? <>{resumo.vencido_qtd} conta(s) <b>vencida(s)</b> ({fmtMoeda(resumo.vencido_total)})</> : null}
            {resumo.vencido_qtd > 0 && resumo.hoje_qtd > 0 ? " · " : null}
            {resumo.hoje_qtd > 0 ? <>{resumo.hoje_qtd} <b>vence(m) hoje</b> ({fmtMoeda(resumo.hoje_total)})</> : null}
          </span>
          <span className="ds-sp" />
          {resumo.vencido_qtd > 0 && <button onClick={() => setStatus("vencidas")}>Ver vencidas</button>}
        </div>
      )}

      {/* KPIs */}
      <div className="ds-kpis">
        {kpis.map((k) => (
          <button key={k.chave} className={"ds-kpi" + ((k.chave === "vencidas" && status === "vencidas") || (k.chave === "em_aberto" && status === "em_aberto") ? " ds-on" : "")}
            onClick={() => { if (k.chave === "vencidas") setStatus("vencidas"); else if (k.chave === "em_aberto") setStatus("em_aberto"); }}>
            <span className={"ds-ic " + k.cor}><Icon n={k.ic as any} size={20} /></span>
            <span>
              <span className="ds-kl">{k.label}</span>
              <div className="ds-kn">{k.valor}</div>
              {k.sub && <span className="ds-kl" style={{ fontWeight: 500 }}>{k.sub}</span>}
            </span>
          </button>
        ))}
      </div>

      {/* Toolbar */}
      <div className="ds-toolbar">
        <div className="ds-field ds-grow">
          <label>Buscar</label>
          <div className="ds-search"><Icon n="search" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="descrição, credor ou documento" />
          </div>
        </div>
        <div className="ds-field"><label>Situação</label>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="em_aberto">Em aberto</option>
            <option value="vencidas">Vencidas</option>
            <option value="paga">Pagas</option>
            <option value="cancelada">Canceladas</option>
            <option value="todas">Todas</option>
          </select>
        </div>
        <div className="ds-field"><label>Categoria</label>
          <select value={categoria} onChange={(e) => setCategoria(e.target.value)}>
            <option value="">Todas</option>
            {cats.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </div>
        <div className="ds-field"><label>Vence de</label><input type="date" value={de} onChange={(e) => setDe(e.target.value)} /></div>
        <div className="ds-field"><label>até</label><input type="date" value={ate} onChange={(e) => setAte(e.target.value)} /></div>
        {(q || categoria || de || ate || status !== "em_aberto") && (
          <button className="ds-btn ds-ghost" onClick={() => { setQ(""); setCategoria(""); setDe(""); setAte(""); setStatus("em_aberto"); }}>Limpar</button>
        )}
      </div>

      {/* Tabela */}
      <div className="ds-table">
        <div className="ds-dt-row ds-h" style={{ gridTemplateColumns: COLS }}>
          <span className="ds-c"><button className={"ds-chk" + (todasMarcadas ? " ds-on" : "")} title="Selecionar todas pagáveis" onClick={toggleTodas} disabled={pagaveis.length === 0} /></span>
          <span>Vencimento</span><span>Descrição</span><span>Categoria</span><span>Documento</span>
          <span className="ds-r">Valor</span><span className="ds-r">Em aberto</span><span>Situação</span><span className="ds-c">Ações</span>
        </div>
        {carregando ? (
          <div className="ds-empty">Carregando…</div>
        ) : contas.length === 0 ? (
          <div className="ds-empty">Nenhuma conta encontrada. Clique em <b>Nova conta</b> para lançar a primeira.</div>
        ) : contas.map((c, i) => {
          const s = situacao(c);
          const aberto = c.status === "cancelada" ? 0 : (c.valor - c.valor_pago);
          return (
            <div key={c.id} className={"ds-dt-row ds-b " + (i % 2 ? "ds-alt " : "") + s.cls + (sel.has(c.id) ? " ds-sel" : "")} style={{ gridTemplateColumns: COLS }}>
              <span className="ds-c">{(c.status === "aberta" || c.status === "parcial") ? <button className={"ds-chk" + (sel.has(c.id) ? " ds-on" : "")} onClick={() => toggleSel(c.id)} /> : null}</span>
              <span className="ds-num">{fmtData(c.vencimento)}</span>
              <span className="ds-strut">
                <span className="ds-cn">{c.descricao}{c.parcela_total > 1 ? ` (${c.parcela_num}/${c.parcela_total})` : ""}</span>
                {(c.credor_nome || c.anexos_qtd) ? (
                  <span className="ds-cs">
                    {c.credor_nome || ""}
                    {c.anexos_qtd ? <span className="btf-clip" style={{ marginLeft: c.credor_nome ? 8 : 0 }}><Icon n="paperclip" size={11} />{c.anexos_qtd}</span> : null}
                  </span>
                ) : null}
              </span>
              <span className="ds-muted">{c.categoria_nome || "—"}</span>
              <span className="ds-muted">{c.documento || "—"}</span>
              <span className="ds-r ds-num">{fmtMoeda(c.valor)}</span>
              <span className="ds-r ds-num">{aberto > 0.001 ? fmtMoeda(aberto) : "—"}</span>
              <span><span className={"ds-badge " + s.badge}>{s.label}</span></span>
              <span className="ds-c" style={{ gap: 4 }}>
                {(c.status === "aberta" || c.status === "parcial") && (
                  <button className="ds-btn ds-out ds-sm" style={{ padding: "0 9px" }} title="Dar baixa / pagar" onClick={() => setPagar(c)}><Icon n="check" size={15} /></button>
                )}
                <button className="ds-btn ds-ghost ds-sm" style={{ padding: "0 7px" }} title="Editar" onClick={() => setEditar(c)}><Icon n="edit" size={15} /></button>
                {c.valor_pago < 0.001 && c.status !== "cancelada"
                  ? <button className="ds-btn ds-ghost ds-sm" style={{ padding: "0 7px" }} title="Excluir" onClick={() => excluir(c)}><Icon n="trash" size={15} /></button>
                  : c.status !== "cancelada" && c.status !== "paga"
                    ? <button className="ds-btn ds-ghost ds-sm" style={{ padding: "0 7px" }} title="Cancelar" onClick={() => cancelar(c)}><Icon n="ban" size={15} /></button>
                    : null}
              </span>
            </div>
          );
        })}
      </div>

      {sel.size > 0 && (
        <div className="ds-actbar">
          <span className="ds-ai"><b>{sel.size}</b> conta(s) selecionada(s)</span>
          <span className="ds-ai">Total a pagar: <b>{fmtMoeda(totalSel)}</b></span>
          <div className="ds-sp" />
          <button className="ds-btn ds-ghost" onClick={() => setSel(new Set())}>Limpar</button>
          <button className="ds-btn ds-pri" onClick={() => setPagarLote(selecionadas)}><Icon n="check" />Pagar selecionadas</button>
        </div>
      )}

      {!carregando && contas.length > 0 && (
        <div className="ds-summary" style={{ marginTop: 13 }}>
          <div><div className="ds-sv">{contas.length}</div><div className="ds-sl">contas na lista</div></div>
          <div><div className="ds-sv">{fmtMoeda(totalLista)}</div><div className="ds-sl">total em aberto na lista</div></div>
        </div>
      )}

      {editar && (
        <FormConta conta={editar === "nova" ? null : editar} cats={cats} credores={credores} bancos={bancos}
          onFechar={() => setEditar(null)}
          onSalvo={(texto) => { setEditar(null); aviso("ok", texto); carregar(); }}
          onErro={(t) => aviso("erro", t)} onNovoCredor={carregarListas} />
      )}
      {pagar && (
        <FormPagar conta={pagar} bancos={bancos}
          onFechar={() => setPagar(null)}
          onSalvo={(texto) => { setPagar(null); aviso("ok", texto); carregar(); }} />
      )}
      {pagarLote && (
        <FormPagarLote contas={pagarLote} bancos={bancos}
          onFechar={() => setPagarLote(null)}
          onSalvo={(texto) => { setPagarLote(null); setSel(new Set()); aviso("ok", texto); carregar(); }} />
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Pagar em lote
function FormPagarLote({ contas, bancos, onFechar, onSalvo }: {
  contas: Conta[]; bancos: ContaBanco[]; onFechar: () => void; onSalvo: (t: string) => void;
}) {
  const total = contas.reduce((s, c) => s + (c.valor - c.valor_pago), 0);
  const [data, setData] = useState(hojeISO());
  const [contaBancariaId, setContaBancariaId] = useState("");
  const [forma, setForma] = useState("");
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);

  async function salvar() {
    setErro("");
    setEnviando(true);
    try {
      const r = await api.post<{ pagas: number; total: number }>("/contas-pagar/pagar-lote", {
        ids: contas.map((c) => c.id), data_pagamento: data,
        conta_bancaria_id: contaBancariaId || null, forma: forma.trim() || null,
      });
      onSalvo(`${r.pagas} conta(s) paga(s) — ${fmtMoeda(r.total)}.`);
    } catch (e) { setErro(e instanceof ApiErro ? e.message : "Erro ao pagar em lote."); setEnviando(false); }
  }

  return (
    <Modal sm titulo="Pagar várias de uma vez" onClose={onFechar}
      footer={<>
        {erro && <span className="ds-vmsg" style={{ marginRight: "auto" }}>{erro}</span>}
        <button className="ds-btn ds-sec" onClick={onFechar} disabled={enviando}>Cancelar</button>
        <button className="ds-btn ds-pri" onClick={salvar} disabled={enviando}>{enviando ? "Pagando…" : "Confirmar pagamento"}</button>
      </>}>
      <div className="ds-summary" style={{ marginBottom: 16 }}>
        <div><div className="ds-sv" style={{ fontSize: 16 }}>{contas.length} conta(s)</div><div className="ds-sl">selecionadas</div></div>
        <div style={{ marginLeft: "auto" }}><div className="ds-sv">{fmtMoeda(total)}</div><div className="ds-sl">total a pagar</div></div>
      </div>
      <div className="ds-muted" style={{ fontSize: 12.5, marginBottom: 13 }}>
        Cada conta é paga pelo seu saldo em aberto, na mesma data. (Juros/desconto individuais ficam na baixa de uma conta só.)
      </div>
      <div className="ds-fgrid ds-c2">
        <Campo label="Data do pagamento" obrig><input type="date" value={data} onChange={(e) => setData(e.target.value)} /></Campo>
        <Campo label="Forma"><input value={forma} onChange={(e) => setForma(e.target.value)} placeholder="PIX, boleto…" /></Campo>
      </div>
      <div className="ds-fgrid" style={{ gridTemplateColumns: "1fr", marginTop: 13 }}>
        <Campo label="Pago pela conta">
          <select value={contaBancariaId} onChange={(e) => setContaBancariaId(e.target.value)}>
            <option value="">— não baixar de conta —</option>
            {bancos.filter((b) => b.ativo).map((b) => <option key={b.id} value={b.id}>{b.nome}</option>)}
          </select>
        </Campo>
      </div>
      <div style={{ marginTop: 14, maxHeight: 180, overflow: "auto", border: "1px solid var(--ds-line)", borderRadius: 7 }}>
        {contas.map((c, i) => (
          <div key={c.id} style={{ display: "flex", gap: 10, padding: "7px 11px", fontSize: 13, borderBottom: i < contas.length - 1 ? "1px solid var(--ds-rowline)" : "0", background: i % 2 ? "var(--ds-zebra)" : "#fff" }}>
            <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.descricao}</span>
            <span className="ds-num" style={{ fontWeight: 600 }}>{fmtMoeda(c.valor - c.valor_pago)}</span>
          </div>
        ))}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ Form (nova/editar)
function FormConta({ conta, cats, credores, bancos, onFechar, onSalvo, onErro, onNovoCredor }: {
  conta: Conta | null; cats: Cat[]; credores: Credor[]; bancos: ContaBanco[];
  onFechar: () => void; onSalvo: (t: string) => void; onErro: (t: string) => void; onNovoCredor: () => void;
}) {
  const ed = !!conta;
  const [descricao, setDescricao] = useState(conta?.descricao || "");
  const [valor, setValor] = useState(conta ? String(conta.valor).replace(".", ",") : "");
  const [vencimento, setVencimento] = useState(conta?.vencimento || hojeISO());
  const [credorId, setCredorId] = useState(conta?.credor_id || "");
  const [categoriaId, setCategoriaId] = useState(conta?.categoria_id || "");
  const [documento, setDocumento] = useState(conta?.documento || "");
  const [contaBancariaId, setContaBancariaId] = useState(conta?.conta_bancaria_id || "");
  const [observacao, setObservacao] = useState(conta?.observacao || "");
  const [parcelas, setParcelas] = useState(1);
  const [periodicidade, setPeriodicidade] = useState("mensal");
  const [novoCredor, setNovoCredor] = useState("");
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);

  async function addCredor() {
    const nome = novoCredor.trim();
    if (!nome) return;
    try { const r = await api.post<{ id: string }>("/cadastros/credores", { nome }); setNovoCredor(""); onNovoCredor(); setCredorId(r.id); }
    catch { onErro("Erro ao criar credor."); }
  }

  async function salvar() {
    setErro("");
    const v = parseMoeda(valor);
    if (!descricao.trim()) { setErro("Informe a descrição."); return; }
    if (!(v > 0)) { setErro("Informe um valor maior que zero."); return; }
    if (!vencimento) { setErro("Informe o vencimento."); return; }
    setEnviando(true);
    try {
      const corpo: any = { descricao: descricao.trim(), valor: v, vencimento, credor_id: credorId || null, categoria_id: categoriaId || null, documento: documento.trim() || null, conta_bancaria_id: contaBancariaId || null, observacao: observacao.trim() || null };
      if (ed) { await api.put("/contas-pagar/" + conta!.id, corpo); onSalvo("Conta atualizada."); }
      else { corpo.parcelas = parcelas; corpo.periodicidade = periodicidade; const r = await api.post<{ parcelas: number }>("/contas-pagar", corpo); onSalvo(r.parcelas > 1 ? `${r.parcelas} parcelas lançadas.` : "Conta lançada."); }
    } catch (e) { setErro(e instanceof ApiErro ? e.message : "Erro ao salvar."); setEnviando(false); }
  }

  const valorNum = parseMoeda(valor);
  return (
    <Modal titulo={ed ? "Editar conta a pagar" : "Nova conta a pagar"} onClose={onFechar}
      footer={<>
        {erro && <span className="ds-vmsg" style={{ marginRight: "auto" }}>{erro}</span>}
        <button className="ds-btn ds-sec" onClick={onFechar} disabled={enviando}>Cancelar</button>
        <button className="ds-btn ds-pri" onClick={salvar} disabled={enviando}>{enviando ? "Salvando…" : "Salvar"}</button>
      </>}>
      <div className="ds-fgrid" style={{ gridTemplateColumns: "1fr" }}>
        <Campo label="Descrição" obrig>
          <input value={descricao} onChange={(e) => setDescricao(e.target.value)} placeholder="Ex.: Energia elétrica — CEMIG" autoFocus />
        </Campo>
      </div>
      <div className="ds-fgrid ds-c2" style={{ marginTop: 13 }}>
        <Campo label={ed ? "Valor" : "Valor total"} obrig>
          <input value={valor} onChange={(e) => setValor(e.target.value)} placeholder="0,00" inputMode="decimal" />
        </Campo>
        <Campo label={ed ? "Vencimento" : "1º vencimento"} obrig>
          <input type="date" value={vencimento} onChange={(e) => setVencimento(e.target.value)} />
        </Campo>
      </div>
      <div className="ds-fgrid ds-c2" style={{ marginTop: 13 }}>
        <Campo label="Categoria">
          <select value={categoriaId} onChange={(e) => setCategoriaId(e.target.value)}>
            <option value="">— sem categoria —</option>
            {cats.filter((c) => c.ativo).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </Campo>
        <Campo label="Documento (nota/boleto)">
          <input value={documento} onChange={(e) => setDocumento(e.target.value)} placeholder="opcional" />
        </Campo>
      </div>
      <div className="ds-fgrid" style={{ gridTemplateColumns: "1fr", marginTop: 13 }}>
        <Campo label="Credor / fornecedor">
          <select value={credorId} onChange={(e) => setCredorId(e.target.value)}>
            <option value="">— sem credor —</option>
            {credores.filter((c) => c.ativo).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
          <div style={{ display: "flex", gap: 7, marginTop: 7 }}>
            <input value={novoCredor} onChange={(e) => setNovoCredor(e.target.value)} placeholder="novo credor…"
              style={{ height: 32, flex: 1, border: "1px solid var(--ds-line)", borderRadius: 7, padding: "0 10px", font: "inherit", fontSize: 13 }} />
            <button className="ds-btn ds-sec ds-sm" type="button" onClick={addCredor} disabled={!novoCredor.trim()}><Icon n="plus" size={14} />Adicionar</button>
          </div>
        </Campo>
      </div>
      {!ed && (
        <div className="ds-fgrid ds-c2" style={{ marginTop: 13 }}>
          <Campo label="Parcelas">
            <input type="number" min={1} max={360} value={parcelas} onChange={(e) => setParcelas(Math.max(1, Number(e.target.value) || 1))} />
          </Campo>
          <Campo label="A cada">
            <select value={periodicidade} onChange={(e) => setPeriodicidade(e.target.value)} disabled={parcelas <= 1}>
              <option value="mensal">Mês</option>
              <option value="quinzenal">15 dias</option>
              <option value="semanal">Semana</option>
            </select>
          </Campo>
        </div>
      )}
      {!ed && parcelas > 1 && valorNum > 0 && (
        <div className="ds-muted" style={{ fontSize: 12.5, marginTop: 8 }}>
          {parcelas}× de aprox. <b>{fmtMoeda(valorNum / parcelas)}</b> — a 1ª vence em {fmtData(vencimento)}.
        </div>
      )}
      <div className="ds-fgrid ds-c2" style={{ marginTop: 13 }}>
        <Campo label="Conta para pagar (prevista)">
          <select value={contaBancariaId} onChange={(e) => setContaBancariaId(e.target.value)}>
            <option value="">— não definir —</option>
            {bancos.filter((b) => b.ativo).map((b) => <option key={b.id} value={b.id}>{b.nome}</option>)}
          </select>
        </Campo>
        <div />
      </div>
      <div className="ds-fgrid" style={{ gridTemplateColumns: "1fr", marginTop: 13 }}>
        <Campo label="Observação">
          <textarea value={observacao} onChange={(e) => setObservacao(e.target.value)} rows={2} placeholder="opcional" />
        </Campo>
      </div>
      {ed && <Anexos contaId={conta!.id} onErro={onErro} />}
    </Modal>
  );
}

// ------------------------------------------------------------------ Anexos (boleto/comprovante)
function Anexos({ contaId, onErro }: { contaId: string; onErro: (t: string) => void }) {
  const [itens, setItens] = useState<any[]>([]);
  const [enviando, setEnviando] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  async function carregar() { try { const r = await api.get<{ anexos: any[] }>(`/contas-pagar/${contaId}/anexos`); setItens(r.anexos); } catch {} }
  useEffect(() => { carregar(); /* eslint-disable-next-line */ }, []);
  async function enviar(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; if (!file) return;
    setEnviando(true);
    try { await uploadAnexo(contaId, file); await carregar(); }
    catch (err) { onErro(err instanceof ApiErro ? err.message : "Erro ao enviar o arquivo."); }
    setEnviando(false);
    if (inputRef.current) inputRef.current.value = "";
  }
  async function remover(id: string) {
    if (!confirm("Remover este anexo?")) return;
    try { await api.del(`/contas-pagar/anexo/${id}`); carregar(); } catch { onErro("Erro ao remover."); }
  }
  const kb = (n: number) => n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`;
  return (
    <div style={{ marginTop: 18 }}>
      <div className="ds-seclab">Anexos (boleto / comprovante)</div>
      {itens.map((a) => (
        <div key={a.id} className="btf-anexo">
          <Icon n="paperclip" size={15} />
          <a href={anexoUrl(a.id)} target="_blank" rel="noreferrer">{a.nome}</a>
          <span className="sz">{kb(a.tamanho)}</span>
          <span style={{ flex: 1 }} />
          <button className="ds-btn ds-ghost ds-sm" type="button" title="Remover" onClick={() => remover(a.id)}><Icon n="trash" size={14} /></button>
        </div>
      ))}
      <input ref={inputRef} type="file" accept="application/pdf,image/*" style={{ display: "none" }} onChange={enviar} />
      <button className="ds-btn ds-sec ds-sm" type="button" disabled={enviando} onClick={() => inputRef.current?.click()}>
        <Icon n="paperclip" size={14} />{enviando ? "Enviando…" : "Anexar arquivo"}
      </button>
      <div className="ds-muted" style={{ fontSize: 11.5, marginTop: 6 }}>PDF ou imagem, até 10 MB.</div>
    </div>
  );
}

// ------------------------------------------------------------------ Pagar (baixa)
function FormPagar({ conta, bancos, onFechar, onSalvo }: {
  conta: Conta; bancos: ContaBanco[]; onFechar: () => void; onSalvo: (t: string) => void;
}) {
  const saldo = Math.max(0, conta.valor - conta.valor_pago);
  const [valor, setValor] = useState(String(saldo.toFixed(2)).replace(".", ","));
  const [data, setData] = useState(hojeISO());
  const [juros, setJuros] = useState("");
  const [desconto, setDesconto] = useState("");
  const [contaBancariaId, setContaBancariaId] = useState(conta.conta_bancaria_id || "");
  const [forma, setForma] = useState("");
  const [observacao, setObservacao] = useState("");
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);

  async function salvar() {
    setErro("");
    const v = parseMoeda(valor);
    if (!(v > 0)) { setErro("Informe o valor pago."); return; }
    setEnviando(true);
    try {
      await api.post("/contas-pagar/" + conta.id + "/pagar", {
        valor: v, data_pagamento: data, juros: parseMoeda(juros), desconto: parseMoeda(desconto),
        conta_bancaria_id: contaBancariaId || null, forma: forma.trim() || null, observacao: observacao.trim() || null,
      });
      onSalvo("Pagamento registrado.");
    } catch (e) { setErro(e instanceof ApiErro ? e.message : "Erro ao registrar pagamento."); setEnviando(false); }
  }

  return (
    <Modal sm titulo="Dar baixa (pagar)" onClose={onFechar}
      footer={<>
        {erro && <span className="ds-vmsg" style={{ marginRight: "auto" }}>{erro}</span>}
        <button className="ds-btn ds-sec" onClick={onFechar} disabled={enviando}>Cancelar</button>
        <button className="ds-btn ds-pri" onClick={salvar} disabled={enviando}>{enviando ? "Registrando…" : "Registrar pagamento"}</button>
      </>}>
      <div className="ds-summary" style={{ marginBottom: 16 }}>
        <div><div className="ds-sv" style={{ fontSize: 16 }}>{conta.descricao}</div><div className="ds-sl">{conta.credor_nome || "sem credor"} · vence {fmtData(conta.vencimento)}</div></div>
        <div style={{ marginLeft: "auto" }}><div className="ds-sv">{fmtMoeda(saldo)}</div><div className="ds-sl">em aberto</div></div>
      </div>
      <div className="ds-fgrid ds-c2">
        <Campo label="Valor pago" obrig><input value={valor} onChange={(e) => setValor(e.target.value)} inputMode="decimal" autoFocus /></Campo>
        <Campo label="Data do pagamento" obrig><input type="date" value={data} onChange={(e) => setData(e.target.value)} /></Campo>
      </div>
      <div className="ds-fgrid ds-c2" style={{ marginTop: 13 }}>
        <Campo label="Juros / multa (opcional)"><input value={juros} onChange={(e) => setJuros(e.target.value)} placeholder="0,00" inputMode="decimal" /></Campo>
        <Campo label="Desconto (opcional)"><input value={desconto} onChange={(e) => setDesconto(e.target.value)} placeholder="0,00" inputMode="decimal" /></Campo>
      </div>
      <div className="ds-fgrid ds-c2" style={{ marginTop: 13 }}>
        <Campo label="Pago pela conta">
          <select value={contaBancariaId} onChange={(e) => setContaBancariaId(e.target.value)}>
            <option value="">— não baixar de conta —</option>
            {bancos.filter((b) => b.ativo).map((b) => <option key={b.id} value={b.id}>{b.nome}</option>)}
          </select>
        </Campo>
        <Campo label="Forma"><input value={forma} onChange={(e) => setForma(e.target.value)} placeholder="PIX, boleto, dinheiro…" /></Campo>
      </div>
      <div className="ds-muted" style={{ fontSize: 12, marginTop: 9 }}>
        O valor pago é debitado da conta escolhida. Juros/desconto ajustam quanto do título foi quitado.
      </div>
    </Modal>
  );
}
