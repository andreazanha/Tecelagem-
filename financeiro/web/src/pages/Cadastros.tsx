import { useEffect, useState } from "react";
import { api, fmtMoeda, parseMoeda, ApiErro } from "../api";
import { Icon, Modal, Campo } from "../ui";

type Aba = "recorrencias" | "categorias" | "credores" | "bancos";

export default function Cadastros() {
  const [aba, setAba] = useState<Aba>("recorrencias");
  return (
    <div>
      <div className="ds-pagehd" style={{ marginBottom: 14 }}>
        <div className="ds-crumb">Financeiro</div>
        <h1 className="ds-title">Cadastros</h1>
      </div>
      <div style={{ display: "flex", gap: 7, marginBottom: 14, flexWrap: "wrap" }}>
        {([["recorrencias", "Contas fixas"], ["categorias", "Categorias"], ["credores", "Credores / fornecedores"], ["bancos", "Contas bancárias"]] as [Aba, string][]).map(([id, nome]) => (
          <button key={id} className={"ds-btn " + (aba === id ? "ds-pri" : "ds-sec")} onClick={() => setAba(id)}>{nome}</button>
        ))}
      </div>
      {aba === "recorrencias" && <Recorrencias />}
      {aba === "categorias" && <Categorias />}
      {aba === "credores" && <Credores />}
      {aba === "bancos" && <Bancos />}
    </div>
  );
}

// ---------------- CONTAS FIXAS (recorrentes) ----------------
function Recorrencias() {
  const [itens, setItens] = useState<any[]>([]);
  const [cats, setCats] = useState<any[]>([]);
  const [credores, setCredores] = useState<any[]>([]);
  const [bancos, setBancos] = useState<any[]>([]);
  const [form, setForm] = useState<any | null>(null);
  const [msg, setMsg] = useState("");
  async function carregar() {
    try {
      const [r, rc, rr, rb] = await Promise.all([
        api.get<{ recorrencias: any[] }>("/recorrencias"),
        api.get<{ categorias: any[] }>("/cadastros/categorias"),
        api.get<{ credores: any[] }>("/cadastros/credores"),
        api.get<{ contas: any[] }>("/cadastros/contas-bancarias"),
      ]);
      setItens(r.recorrencias); setCats(rc.categorias); setCredores(rr.credores); setBancos(rb.contas);
    } catch {}
  }
  useEffect(() => { carregar(); }, []);
  async function gerarAgora() {
    try { const r = await api.post<{ criadas: number }>("/recorrencias/gerar"); setMsg(r.criadas > 0 ? `${r.criadas} conta(s) gerada(s).` : "Nada novo a gerar — já está em dia."); setTimeout(() => setMsg(""), 4000); }
    catch { setMsg("Erro ao gerar."); }
  }
  return (
    <div className="ds-sec-box">
      <div className="ds-sec-h"><span className="ds-name">Contas fixas (repetem todo mês)</span>
        <span className="ds-count" style={{ gap: 8 }}>
          <button className="ds-btn ds-sec ds-sm" onClick={gerarAgora}><Icon n="repeat" size={14} />Gerar agora</button>
          <button className="ds-btn ds-out ds-sm" onClick={() => setForm({})}><Icon n="plus" size={14} />Nova</button>
        </span>
      </div>
      {msg && <div style={{ padding: "8px 16px", background: "var(--ds-teal-soft)", color: "var(--ds-teal-ink)", fontSize: 13, fontWeight: 600 }}>{msg}</div>}
      {itens.length === 0 ? <div className="ds-empty">Nenhuma conta fixa. Cadastre aluguel, salários, internet… e o sistema lança sozinho todo mês.</div>
        : itens.map((r, i) => (
          <div key={r.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 16px", borderBottom: "1px solid var(--ds-rowline)", background: i % 2 ? "var(--ds-zebra)" : "#fff", opacity: r.ativo ? 1 : 0.5 }}>
            <span style={{ fontWeight: 600, minWidth: 180 }}>{r.descricao}</span>
            <span className="ds-badge b-aberta">dia {r.dia_vencimento}</span>
            {r.categoria_nome && <span className="ds-muted" style={{ fontSize: 12.5 }}>{r.categoria_nome}</span>}
            <span style={{ flex: 1 }} />
            <span className="ds-num" style={{ fontWeight: 700 }}>{fmtMoeda(r.valor)}</span>
            <button className="ds-btn ds-ghost ds-sm" onClick={() => setForm(r)}><Icon n="edit" size={14} /></button>
          </div>
        ))}
      {form && <FormRecorrencia rec={form.id ? form : null} cats={cats} credores={credores} bancos={bancos} onFechar={() => setForm(null)} onSalvo={() => { setForm(null); carregar(); }} />}
    </div>
  );
}

function FormRecorrencia({ rec, cats, credores, bancos, onFechar, onSalvo }: { rec: any | null; cats: any[]; credores: any[]; bancos: any[]; onFechar: () => void; onSalvo: () => void }) {
  const [descricao, setDescricao] = useState(rec?.descricao || "");
  const [valor, setValor] = useState(rec ? String(rec.valor).replace(".", ",") : "");
  const [dia, setDia] = useState(rec?.dia_vencimento || 10);
  const [categoriaId, setCategoriaId] = useState(rec?.categoria_id || "");
  const [credorId, setCredorId] = useState(rec?.credor_id || "");
  const [contaId, setContaId] = useState(rec?.conta_bancaria_id || "");
  const [ativo, setAtivo] = useState(rec ? !!rec.ativo : true);
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  async function salvar() {
    setErro("");
    const v = parseMoeda(valor);
    if (!descricao.trim()) { setErro("Informe a descrição."); return; }
    if (!(v > 0)) { setErro("Informe um valor maior que zero."); return; }
    setEnviando(true);
    try {
      const corpo = { descricao: descricao.trim(), valor: v, dia_vencimento: Number(dia) || 1, categoria_id: categoriaId || null, credor_id: credorId || null, conta_bancaria_id: contaId || null, ativo: ativo ? 1 : 0 };
      if (rec) await api.put("/recorrencias/" + rec.id, corpo);
      else await api.post("/recorrencias", corpo);
      onSalvo();
    } catch (e) { setErro(e instanceof ApiErro ? e.message : "Erro ao salvar."); setEnviando(false); }
  }
  return (
    <Modal sm titulo={rec ? "Editar conta fixa" : "Nova conta fixa"} onClose={onFechar}
      footer={<>{erro && <span className="ds-vmsg" style={{ marginRight: "auto" }}>{erro}</span>}
        <button className="ds-btn ds-sec" onClick={onFechar} disabled={enviando}>Cancelar</button>
        <button className="ds-btn ds-pri" onClick={salvar} disabled={enviando}>Salvar</button></>}>
      <div className="ds-fgrid" style={{ gridTemplateColumns: "1fr" }}>
        <Campo label="Descrição" obrig><input value={descricao} onChange={(e) => setDescricao(e.target.value)} placeholder="Ex.: Aluguel do galpão" autoFocus /></Campo>
      </div>
      <div className="ds-fgrid ds-c2" style={{ marginTop: 13 }}>
        <Campo label="Valor" obrig><input value={valor} onChange={(e) => setValor(e.target.value)} placeholder="0,00" inputMode="decimal" /></Campo>
        <Campo label="Dia do vencimento" obrig><input type="number" min={1} max={31} value={dia} onChange={(e) => setDia(Math.min(31, Math.max(1, Number(e.target.value) || 1)))} /></Campo>
      </div>
      <div className="ds-fgrid ds-c2" style={{ marginTop: 13 }}>
        <Campo label="Categoria">
          <select value={categoriaId} onChange={(e) => setCategoriaId(e.target.value)}>
            <option value="">— sem categoria —</option>
            {cats.filter((c) => c.ativo).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </Campo>
        <Campo label="Credor">
          <select value={credorId} onChange={(e) => setCredorId(e.target.value)}>
            <option value="">— sem credor —</option>
            {credores.filter((c) => c.ativo).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </Campo>
      </div>
      <div className="ds-fgrid ds-c2" style={{ marginTop: 13 }}>
        <Campo label="Conta para pagar">
          <select value={contaId} onChange={(e) => setContaId(e.target.value)}>
            <option value="">— não definir —</option>
            {bancos.filter((b) => b.ativo).map((b) => <option key={b.id} value={b.id}>{b.nome}</option>)}
          </select>
        </Campo>
        <Campo label="Situação">
          <select value={ativo ? "1" : "0"} onChange={(e) => setAtivo(e.target.value === "1")}>
            <option value="1">Ativa (gera todo mês)</option>
            <option value="0">Inativa (não gera)</option>
          </select>
        </Campo>
      </div>
      <div className="ds-muted" style={{ fontSize: 12, marginTop: 10 }}>
        Ao salvar, o sistema já cria a conta deste mês (e a do próximo). Contas que variam de valor (luz, água) é só ajustar o valor na conta do mês.
      </div>
    </Modal>
  );
}

function Categorias() {
  const [itens, setItens] = useState<any[]>([]);
  const [nova, setNova] = useState("");
  async function carregar() { try { const r = await api.get<{ categorias: any[] }>("/cadastros/categorias"); setItens(r.categorias); } catch {} }
  useEffect(() => { carregar(); }, []);
  async function add() { if (!nova.trim()) return; try { await api.post("/cadastros/categorias", { nome: nova.trim() }); setNova(""); carregar(); } catch {} }
  async function toggle(c: any) { try { await api.put("/cadastros/categorias/" + c.id, { ativo: c.ativo ? 0 : 1 }); carregar(); } catch {} }
  return (
    <div className="ds-sec-box">
      <div className="ds-sec-h"><span className="ds-name">Categorias de despesa</span></div>
      <div style={{ padding: 14, display: "flex", gap: 8, borderBottom: "1px solid var(--ds-line)" }}>
        <input value={nova} onChange={(e) => setNova(e.target.value)} placeholder="Nova categoria…" onKeyDown={(e) => e.key === "Enter" && add()}
          style={{ flex: 1, height: 36, border: "1px solid var(--ds-line)", borderRadius: 7, padding: "0 11px", font: "inherit" }} />
        <button className="ds-btn ds-pri" onClick={add}><Icon n="plus" />Adicionar</button>
      </div>
      {itens.map((c, i) => (
        <div key={c.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 16px", borderBottom: "1px solid var(--ds-rowline)", background: i % 2 ? "var(--ds-zebra)" : "#fff", opacity: c.ativo ? 1 : 0.5 }}>
          <span style={{ fontWeight: 500 }}>{c.nome}</span>
          <span style={{ flex: 1 }} />
          <button className="ds-btn ds-ghost ds-sm" onClick={() => toggle(c)}>{c.ativo ? "Desativar" : "Reativar"}</button>
        </div>
      ))}
    </div>
  );
}

function Credores() {
  const [itens, setItens] = useState<any[]>([]);
  const [form, setForm] = useState<any | null>(null);
  async function carregar() { try { const r = await api.get<{ credores: any[] }>("/cadastros/credores"); setItens(r.credores); } catch {} }
  useEffect(() => { carregar(); }, []);
  return (
    <div className="ds-sec-box">
      <div className="ds-sec-h"><span className="ds-name">Credores / fornecedores</span>
        <span className="ds-count"><button className="ds-btn ds-out ds-sm" onClick={() => setForm({})}><Icon n="plus" size={14} />Novo</button></span>
      </div>
      {itens.length === 0 ? <div className="ds-empty">Nenhum credor cadastrado.</div> : itens.map((c, i) => (
        <div key={c.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 16px", borderBottom: "1px solid var(--ds-rowline)", background: i % 2 ? "var(--ds-zebra)" : "#fff", opacity: c.ativo ? 1 : 0.5 }}>
          <span style={{ fontWeight: 600 }}>{c.nome}</span>
          {c.documento && <span className="ds-muted" style={{ fontSize: 12.5 }}>{c.documento}</span>}
          {c.tipo && <span className="ds-badge b-aberta">{c.tipo}</span>}
          <span style={{ flex: 1 }} />
          <button className="ds-btn ds-ghost ds-sm" onClick={() => setForm(c)}><Icon n="edit" size={14} /></button>
        </div>
      ))}
      {form && <FormCredor credor={form.id ? form : null} onFechar={() => setForm(null)} onSalvo={() => { setForm(null); carregar(); }} />}
    </div>
  );
}

function FormCredor({ credor, onFechar, onSalvo }: { credor: any | null; onFechar: () => void; onSalvo: () => void }) {
  const [nome, setNome] = useState(credor?.nome || "");
  const [documento, setDocumento] = useState(credor?.documento || "");
  const [tipo, setTipo] = useState(credor?.tipo || "");
  const [observacao, setObservacao] = useState(credor?.observacao || "");
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  async function salvar() {
    if (!nome.trim()) { setErro("Informe o nome."); return; }
    setEnviando(true);
    try {
      const corpo = { nome: nome.trim(), documento: documento.trim() || null, tipo: tipo.trim() || null, observacao: observacao.trim() || null };
      if (credor) await api.put("/cadastros/credores/" + credor.id, corpo);
      else await api.post("/cadastros/credores", corpo);
      onSalvo();
    } catch (e) { setErro(e instanceof ApiErro ? e.message : "Erro ao salvar."); setEnviando(false); }
  }
  return (
    <Modal sm titulo={credor ? "Editar credor" : "Novo credor"} onClose={onFechar}
      footer={<>{erro && <span className="ds-vmsg" style={{ marginRight: "auto" }}>{erro}</span>}
        <button className="ds-btn ds-sec" onClick={onFechar} disabled={enviando}>Cancelar</button>
        <button className="ds-btn ds-pri" onClick={salvar} disabled={enviando}>Salvar</button></>}>
      <div className="ds-fgrid" style={{ gridTemplateColumns: "1fr" }}>
        <Campo label="Nome" obrig><input value={nome} onChange={(e) => setNome(e.target.value)} autoFocus /></Campo>
      </div>
      <div className="ds-fgrid ds-c2" style={{ marginTop: 13 }}>
        <Campo label="CNPJ / CPF"><input value={documento} onChange={(e) => setDocumento(e.target.value)} placeholder="opcional" /></Campo>
        <Campo label="Tipo"><input value={tipo} onChange={(e) => setTipo(e.target.value)} placeholder="fornecedor, imposto…" /></Campo>
      </div>
      <div className="ds-fgrid" style={{ gridTemplateColumns: "1fr", marginTop: 13 }}>
        <Campo label="Observação"><textarea value={observacao} onChange={(e) => setObservacao(e.target.value)} rows={2} /></Campo>
      </div>
    </Modal>
  );
}

function Bancos() {
  const [itens, setItens] = useState<any[]>([]);
  const [form, setForm] = useState<any | null>(null);
  async function carregar() { try { const r = await api.get<{ contas: any[] }>("/cadastros/contas-bancarias"); setItens(r.contas); } catch {} }
  useEffect(() => { carregar(); }, []);
  return (
    <div className="ds-sec-box">
      <div className="ds-sec-h"><span className="ds-name">Contas bancárias</span>
        <span className="ds-count"><button className="ds-btn ds-out ds-sm" onClick={() => setForm({})}><Icon n="plus" size={14} />Nova</button></span>
      </div>
      {itens.length === 0 ? <div className="ds-empty">Nenhuma conta cadastrada.</div> : itens.map((c, i) => (
        <div key={c.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 16px", borderBottom: "1px solid var(--ds-rowline)", background: i % 2 ? "var(--ds-zebra)" : "#fff", opacity: c.ativo ? 1 : 0.5 }}>
          <span style={{ fontWeight: 600 }}>{c.nome}</span>
          {c.banco && <span className="ds-muted" style={{ fontSize: 12.5 }}>{c.banco}</span>}
          <span style={{ flex: 1 }} />
          <span className="ds-num" style={{ fontWeight: 700 }}>{fmtMoeda(c.saldo_atual)}</span>
          <button className="ds-btn ds-ghost ds-sm" onClick={() => setForm(c)}><Icon n="edit" size={14} /></button>
        </div>
      ))}
      {form && <FormBanco conta={form.id ? form : null} onFechar={() => setForm(null)} onSalvo={() => { setForm(null); carregar(); }} />}
    </div>
  );
}

function FormBanco({ conta, onFechar, onSalvo }: { conta: any | null; onFechar: () => void; onSalvo: () => void }) {
  const [nome, setNome] = useState(conta?.nome || "");
  const [banco, setBanco] = useState(conta?.banco || "");
  const [numero, setNumero] = useState(conta?.numero || "");
  const [saldo, setSaldo] = useState(conta ? String(conta.saldo_atual).replace(".", ",") : "");
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  async function salvar() {
    if (!nome.trim()) { setErro("Informe o nome."); return; }
    setEnviando(true);
    try {
      if (conta) await api.put("/cadastros/contas-bancarias/" + conta.id, { nome: nome.trim(), banco: banco.trim() || null, numero: numero.trim() || null, saldo_atual: parseMoeda(saldo) });
      else await api.post("/cadastros/contas-bancarias", { nome: nome.trim(), banco: banco.trim() || null, numero: numero.trim() || null, saldo_inicial: parseMoeda(saldo) });
      onSalvo();
    } catch (e) { setErro(e instanceof ApiErro ? e.message : "Erro ao salvar."); setEnviando(false); }
  }
  return (
    <Modal sm titulo={conta ? "Editar conta bancária" : "Nova conta bancária"} onClose={onFechar}
      footer={<>{erro && <span className="ds-vmsg" style={{ marginRight: "auto" }}>{erro}</span>}
        <button className="ds-btn ds-sec" onClick={onFechar} disabled={enviando}>Cancelar</button>
        <button className="ds-btn ds-pri" onClick={salvar} disabled={enviando}>Salvar</button></>}>
      <div className="ds-fgrid" style={{ gridTemplateColumns: "1fr" }}>
        <Campo label="Apelido da conta" obrig><input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Sicoob CC" autoFocus /></Campo>
      </div>
      <div className="ds-fgrid ds-c2" style={{ marginTop: 13 }}>
        <Campo label="Banco"><input value={banco} onChange={(e) => setBanco(e.target.value)} placeholder="opcional" /></Campo>
        <Campo label="Conta / número"><input value={numero} onChange={(e) => setNumero(e.target.value)} placeholder="opcional" /></Campo>
      </div>
      <div className="ds-fgrid ds-c2" style={{ marginTop: 13 }}>
        <Campo label={conta ? "Saldo atual" : "Saldo inicial"}><input value={saldo} onChange={(e) => setSaldo(e.target.value)} placeholder="0,00" inputMode="decimal" /></Campo>
        <div />
      </div>
    </Modal>
  );
}
