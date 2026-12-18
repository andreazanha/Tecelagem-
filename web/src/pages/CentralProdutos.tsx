import { escrita } from "../../../src/escrita";
import { ServicosDeProdutos } from "../components/ServicosCostura";
import { useEffect, useMemo, useState } from "react";
import { Syn } from "../ds/Syn";
import { Link } from "react-router-dom";
import { api, type CentralModeloLinha, type CentralModeloDet, type CentralFichaTamanho, type CentralFichaLinha, type CentralProgTamanho, type Insumo } from "../api";
import { getUser } from "../auth";
import { dialog } from "../ds/dialog";
import "../tecelagem-nova.css";

// CENTRAL DE PRODUTOS — uma linha por MODELO (número do código no Syntech). Etapa 1: lista, Dados gerais e
// Cores e tamanhos. Lê as tabelas atuais; só grava galga / especificação do fio / situação (central_modelo).
// As demais abas apontam para as telas atuais até serem trazidas para cá (ver docs/17-CENTRAL-DE-PRODUTOS-DIAGNOSTICO.md).

function Ic({ d, size = 14 }: { d: string; size?: number }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" style={{ flex: "0 0 auto" }}><path d={d} /></svg>;
}
const IC_BOX = "M21 8 12 3 3 8v8l9 5 9-5ZM3 8l9 5 9-5M12 13v8";
const IC_X = "M18 6 6 18M6 6l12 12";
const norm = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const FL: React.CSSProperties = { display: "flex", flexDirection: "column", alignItems: "stretch", gap: 3, fontSize: 11, fontWeight: 600, color: "#6B7686" };
const num = (n: number | null | undefined, casas = 3) => (n == null ? "—" : Number(n).toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas }));

const SIT_FICHA: Record<string, [string, string]> = { completa: ["ok", "Completa"], parcial: ["pa", "Parcial"], sem: ["no", "Sem ficha"] };
function Sit({ cls, txt }: { cls: string; txt: string }) {
  const cor = cls === "ok" ? "var(--ds-ok, #15803D)" : cls === "pa" ? "#B45309" : "#6B7686";
  const bola = cls === "ok" ? "#15803D" : cls === "pa" ? "#f59e0b" : "#9aa5b5";
  return <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontWeight: 600, fontSize: 12, color: cor }}><i style={{ width: 7, height: 7, borderRadius: "50%", background: bola, display: "inline-block" }} />{txt}</span>;
}
function Foto({ src, nome }: { src: string; nome: string }) {
  const [ok, setOk] = useState(!!src);
  return (
    <span style={{ width: 36, height: 36, border: "1px solid var(--ds-line, #D9DFE7)", borderRadius: 3, background: "#E9EDF2", color: "#6B7686", fontWeight: 700, display: "inline-flex", alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
      {ok ? <img src={src} alt="" loading="lazy" onError={() => setOk(false)} style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : String(nome || "?").slice(0, 1).toUpperCase()}
    </span>
  );
}

export function CentralProdutos() {
  const [lista, setLista] = useState<CentralModeloLinha[] | null>(null);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [fFicha, setFFicha] = useState("");
  const [fSit, setFSit] = useState("ativo");
  const [aberto, setAberto] = useState<string | null>(null);

  function carregar() { setErro(""); api.centralModelos().then((r) => setLista(r.itens)).catch((e) => setErro((e as Error).message)); }
  useEffect(carregar, []);

  const vis = useMemo(() => {
    const q = norm(busca);
    return (lista || []).filter((m) => (!q || norm(m.nome).includes(q) || norm(m.referencia).includes(q)) && (!fFicha || m.ficha === fFicha) && (!fSit || m.situacao === fSit));
  }, [lista, busca, fFicha, fSit]);
  const totVar = vis.reduce((s, m) => s + m.variacoes, 0);

  return (
    <div className="quadro-page tec-nova gcm">
      <div className="tnv tnv-app" style={{ height: "calc(100vh - 150px)", display: "flex", flexDirection: "column" }}>
        <div className="tnv-faixa">
          <span className="tnv-fic"><Ic d={IC_BOX} size={18} /></span>
          <h1>Central de Produtos</h1>
          <span className="tnv-fsp" />
          <span style={{ fontSize: 12, color: "#9fb0cc" }}>Um modelo por linha · dados do Syntech + cadastros internos</span>
        </div>
        <div className="tnv-tools" style={{ flexWrap: "nowrap" }}>
          <input className="rj-sel" placeholder="Buscar referência ou modelo…" value={busca} onChange={(e) => setBusca(e.target.value)} style={{ minWidth: 260 }} />
          <select className="rj-sel" value={fFicha} onChange={(e) => setFFicha(e.target.value)}>
            <option value="">Ficha técnica: todas</option><option value="completa">Completa</option><option value="parcial">Parcial</option><option value="sem">Sem ficha</option>
          </select>
          <select className="rj-sel" value={fSit} onChange={(e) => setFSit(e.target.value)}>
            <option value="ativo">Situação: ativos</option><option value="inativo">Inativos</option><option value="">Todos</option>
          </select>
          <span style={{ flex: 1 }} />
          <button type="button" className="tnv-tbtn" onClick={carregar}>Atualizar</button>
        </div>
        <div className="rp-corpo">
          {erro && <div className="rj-msg er">{erro}</div>}
          {!lista && !erro ? <div className="tnv-vaz2">Carregando…</div> : vis.length === 0 ? <div className="tnv-vaz2">Nenhum modelo encontrado.</div> : (
            <table className="rj-tb">
              <colgroup><col style={{ width: 56 }} /><col style={{ width: 110 }} /><col /><col style={{ width: 230 }} /><col style={{ width: 80 }} /><col style={{ width: 100 }} /><col style={{ width: 140 }} /><col style={{ width: 150 }} /><col style={{ width: 90 }} /></colgroup>
              <thead><tr><th>Foto</th><th>Referência</th><th>Modelo</th><th>Composição</th><th>Galga</th><th className="r">Variações</th><th>Ficha técnica</th><th>Formação de preço</th><th>Ações</th></tr></thead>
              <tbody>
                {vis.map((m) => {
                  const f = SIT_FICHA[m.ficha] || SIT_FICHA.sem;
                  return (
                    <tr key={m.modelo} className="rj-lk" onClick={() => setAberto(m.modelo)}>
                      <td><Foto src={m.foto} nome={m.nome} /></td>
                      <td style={{ fontFamily: "ui-monospace,Consolas,monospace", fontWeight: 600, color: "#4b586b" }}>{m.referencia}</td>
                      <td><b>{escrita(m.nome) || "(sem nome)"}</b></td>
                      <td>{m.composicao}</td>
                      <td>{m.galga || "—"}</td>
                      <td className="r">{m.variacoes}</td>
                      <td><Sit cls={f[0]} txt={f[1]} /></td>
                      <td><Sit cls="no" txt="Pendente" /></td>
                      <td><span style={{ color: "var(--ds-teal-ink, #0F766E)", fontWeight: 600 }}>Abrir</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
        <div className="tnv-foot">
          <span><b>{vis.length}</b> modelos</span><span><b>{totVar}</b> variações</span>
          <span className="sp" />
          <span>Formação de preço: etapa seguinte (precisa da metodologia validada)</span>
        </div>
      </div>
      {aberto && <JanelaModelo modelo={aberto} onFechar={() => setAberto(null)} onSalvo={carregar} />}
    </div>
  );
}

const brl = (n: number | null | undefined) => (n ? "R$ " + Number(n).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—");
// Uma linha por TAMANHO (cada tamanho é um custo). Só leitura.
function TabelaTamanhos({ linhas }: { linhas: NonNullable<CentralModeloDet["tabela_tamanhos"]> }) {
  if (!linhas.length) return <div className="tnv-vaz2">Nenhum tamanho encontrado no Syntech para este modelo.</div>;
  return (
    <table className="rj-tb">
      <thead><tr><th>Código<Syn /></th><th>Tamanho<Syn /></th><th className="r">Atacado<Syn /></th><th className="r">Varejo<Syn /></th><th className="r">Peso (kg)</th><th className="r">Tempo (min)</th><th className="r">Variações aqui</th><th className="r">Materiais na ficha</th></tr></thead>
      <tbody>{linhas.map((l, i) => (
        <tr key={l.ref + "|" + l.medida + i}>
          <td style={{ fontFamily: "ui-monospace,Consolas,monospace", fontWeight: 600 }}>{l.ref}</td><td>{l.medida}</td>
          <td className="r">{brl(l.atacado)}</td><td className="r">{brl(l.varejo)}</td><td className="r">{num(l.peso)}</td><td className="r">{l.tempo == null ? "—" : l.tempo}</td>
          <td className="r">{l.variacoes}</td><td className="r">{l.materiais}</td>
        </tr>))}
      </tbody>
    </table>
  );
}

// CUSTOS (só Master): lista de TODOS os tamanhos do modelo (do Syntech); clicar abre a tela do tamanho. Cada tamanho é um custo.
// Os valores vêm dos cadastros que JÁ existem (materiais: etiquetas/zíper/embalagem · costura/mão de obra externa · tassel).
// O valor da hora da tecelagem é UM só (preenchido uma vez). Só entra valor cadastrado/digitado — nada é estimado.
type LinhaTam = NonNullable<CentralModeloDet["tabela_tamanhos"]>[number];
type Opcoes = Awaited<ReturnType<typeof api.centralCustoOpcoes>>;
const brTxt = (n: number | null | undefined) => (n == null ? "" : String(n).replace(".", ","));
function AbaCustos({ d, modelo, recarregar }: { d: CentralModeloDet; modelo: string; recarregar: () => void }) {
  const linhas = d.tabela_tamanhos || [];
  const [sel, setSel] = useState<LinhaTam | null>(null);
  const [hora, setHora] = useState(d.custo_hora ? brTxt(d.custo_hora) : "");
  const [msg, setMsg] = useState("");
  async function salvarHora() {
    try { await api.centralCustoHora(hora); setMsg("Valor da hora salvo."); recarregar(); setTimeout(() => setMsg(""), 2500); }
    catch (e) { setMsg((e as Error).message || "Não consegui salvar."); }
  }
  return (
    <>
      <p className="rj-nota">Cada tamanho tem o seu custo (não depende da cor). Clique em um tamanho para ver os dados e escolher os itens (etiquetas, zíper, embalagem, costura, tassel) dos cadastros que já existem. Só entra valor cadastrado — nada é estimado. Área restrita ao Master.</p>
      <div className="rj-g" style={{ gridTemplateColumns: "280px auto", alignItems: "end", marginBottom: 10 }}>
        <label className="rj-fl" style={FL}>Valor da hora da tecelagem (R$/h) — preencha uma vez, vale para todos<input value={hora} onChange={(e) => setHora(e.target.value)} onBlur={salvarHora} placeholder="ex.: 45,00" style={{ width: "100%" }} /></label>
        <span className="rj-nota" style={{ margin: 0 }}>{msg}</span>
      </div>
      {linhas.length === 0 ? <div className="tnv-vaz2">Nenhum tamanho encontrado no Syntech para este modelo.</div> : (
        <table className="rj-tb">
          <thead><tr><th>Código<Syn /></th><th>Tamanho<Syn /></th><th className="r">Atacado<Syn /></th><th className="r">Peso (kg)</th><th className="r">Tempo (min)</th><th className="r">Fio</th><th className="r">Tecelagem</th><th className="r">Costura</th><th className="r">Tassel</th><th className="r">Aviamentos</th><th className="r">Custo</th></tr></thead>
          <tbody>{linhas.map((l, i) => (
            <tr key={l.ref + "|" + l.medida + i} onClick={() => setSel(l)} style={{ cursor: "pointer" }} title="Abrir o custo deste tamanho">
              <td style={{ fontFamily: "ui-monospace,Consolas,monospace", fontWeight: 600 }}>{l.ref}</td><td style={{ fontWeight: 600 }}>{l.medida}</td>
              <td className="r">{brl(l.atacado)}</td><td className="r">{num(l.peso)}</td><td className="r">{l.tempo == null ? "—" : l.tempo}</td>
              <td className="r">{brl(l.custo_fio)}</td><td className="r">{brl(l.custo_tecelagem)}</td><td className="r">{brl(l.valor_costura)}</td><td className="r">{brl(l.valor_tassel)}</td><td className="r">{brl(l.custo_aviamentos)}</td>
              <td className="r" style={{ fontWeight: 700 }}>{brl(l.custo_total)}</td>
            </tr>))}
          </tbody>
        </table>
      )}
      {sel && <CustoTamanho d={d} modelo={modelo} l={sel} onFechar={() => setSel(null)} onSalvo={() => { recarregar(); setSel(null); }} />}
    </>
  );
}

type ItemEd = { tipo: "material" | "costura" | "tassel"; ref_id: string; qtd: string };
function CustoTamanho({ d, modelo, l, onFechar, onSalvo }: { d: CentralModeloDet; modelo: string; l: LinhaTam; onFechar: () => void; onSalvo: () => void }) {
  const [horaPropria, setHoraPropria] = useState(brTxt(l.hora_propria));
  const [peso, setPeso] = useState(l.peso == null ? "" : brTxt(l.peso));
  const [tempo, setTempo] = useState(l.tempo == null ? "" : String(l.tempo));
  const [fioPreco, setFioPreco] = useState(d.fio_preco_kg ? brTxt(d.fio_preco_kg) : "");
  const [itens, setItens] = useState<ItemEd[]>((l.itens || []).map((i) => ({ tipo: i.tipo as ItemEd["tipo"], ref_id: i.ref_id, qtd: String(i.qtd).replace(".", ",") })));
  const [op, setOp] = useState<Opcoes | null>(null);
  const [todos, setTodos] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");
  useEffect(() => { api.centralCustoOpcoes().then(setOp).catch(() => setOp({ materiais: [], costura: [], tassel: [] })); }, []);
  const valorDe = (it: ItemEd): number => {
    if (!op) return 0;
    if (it.tipo === "costura") return op.costura.find((c) => c.nome === it.ref_id)?.valor ?? 0;
    if (it.tipo === "tassel") return op.tassel.find((t) => t.tamanho === it.ref_id)?.valor ?? 0;
    return op.materiais.find((m) => m.id === it.ref_id)?.preco ?? 0;
  };
  const qn = (s: string) => { const n = Number(String(s).replace(",", ".")); return Number.isFinite(n) && n > 0 ? n : 0; };
  const totalItens = itens.reduce((s, it) => s + qn(it.qtd) * valorDe(it), 0);
  const add = (tipo: ItemEd["tipo"]) => setItens((x) => [...x, { tipo, ref_id: "", qtd: "1" }]);
  const upd = (k: number, p: Partial<ItemEd>) => setItens((x) => x.map((it, i) => (i === k ? { ...it, ...p } : it)));
  async function salvar() {
    setSalvando(true); setErro("");
    try {
      await api.centralCustoParametros(modelo, { tamanho: l.medida, valor_hora: horaPropria, aplicar_todos: todos, peso, tempo, ...(d.fio_nome ? { fio_preco: fioPreco } : {}), itens: itens.filter((i) => i.ref_id).map((i) => ({ tipo: i.tipo, ref_id: i.ref_id, qtd: i.qtd })) });
      onSalvo();
    } catch (e) { setErro((e as Error).message || "Não consegui salvar."); setSalvando(false); }
  }
  const nomeTipo: Record<ItemEd["tipo"], string> = { material: "Material", costura: "Costura (mão de obra externa)", tassel: "Tassel" };
  return (
    <div className="rj-bg" style={{ zIndex: 95 }} onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="rj" role="dialog" aria-label="Custo do tamanho" style={{ width: "min(1000px,96vw)", height: "min(820px,95vh)" }}>
        <div className="rj-h"><b>Custo · {escrita(d.nome)} · {l.medida}</b><button type="button" onClick={onFechar}>Fechar</button></div>
        <div className="rj-b">
          {erro && <div className="rj-msg er">{erro}</div>}
          <div className="rj-s">Dados do tamanho</div>
          <div className="rj-g" style={{ gridTemplateColumns: "repeat(4,1fr)" }}>
            <Campo l="Código" syn v={l.ref} /><Campo l="Preço atacado" syn v={brl(l.atacado)} />
            <label className="rj-fl" style={FL}>Peso (kg por peça)<input value={peso} onChange={(e) => setPeso(e.target.value)} placeholder="ex.: 1,200" style={{ width: "100%" }} /></label>
            <label className="rj-fl" style={FL}>Tempo (min por peça)<input value={tempo} onChange={(e) => setTempo(e.target.value)} placeholder="ex.: 90" style={{ width: "100%" }} /></label>
            <Campo l="Composição do fio" syn v={d.composicao_syntech || "—"} /><Campo l="Fio do modelo" v={d.fio_nome ? d.fio_nome + (d.fio_automatico ? " (pela composição)" : "") : "escolha em Dados gerais"} />
            <label className="rj-fl" style={FL}>Preço do fio (R$/kg) — vale p/ todos com este fio<input value={fioPreco} onChange={(e) => setFioPreco(e.target.value)} disabled={!d.fio_nome} placeholder={d.fio_nome ? "ex.: 38,00" : "escolha o fio em Dados gerais"} style={{ width: "100%" }} /></label>
            <label className="rj-fl" style={FL}>Valor da hora deste tamanho (opcional)<input value={horaPropria} onChange={(e) => setHoraPropria(e.target.value)} placeholder={d.custo_hora ? "padrão: " + brl(d.custo_hora) + "/h" : "defina o valor da hora na aba"} style={{ width: "100%" }} /></label>
          </div>
          <div className="rj-s">Itens de custo (escolhidos dos cadastros que já existem)</div>
          <table className="rj-tb">
            <thead><tr><th style={{ width: 210 }}>Tipo</th><th>Item (do cadastro)</th><th className="r" style={{ width: 90 }}>Qtd</th><th className="r" style={{ width: 120 }}>Valor</th><th className="r" style={{ width: 120 }}>Subtotal</th><th style={{ width: 40 }} /></tr></thead>
            <tbody>
              {itens.length === 0 && <tr><td colSpan={6} style={{ color: "var(--ds-muted,#6B7686)" }}>Nenhum item. Use os botões abaixo para escolher etiquetas, zíper, embalagem, costura ou tassel.</td></tr>}
              {itens.map((it, k) => (
                <tr key={k}>
                  <td>{nomeTipo[it.tipo]}</td>
                  <td>
                    <select className="rj-sel" style={{ width: "100%" }} value={it.ref_id} onChange={(e) => upd(k, { ref_id: e.target.value })}>
                      <option value="">— escolher —</option>
                      {it.tipo === "material" && (op?.materiais || []).map((m) => <option key={m.id} value={m.id}>{escrita(m.nome)}{m.unidade ? " · " + m.unidade : ""}</option>)}
                      {it.tipo === "costura" && (op?.costura || []).map((c) => <option key={c.nome} value={c.nome}>{escrita(c.nome)}</option>)}
                      {it.tipo === "tassel" && (op?.tassel || []).map((t) => <option key={t.tamanho} value={t.tamanho}>Tassel {t.tamanho}</option>)}
                    </select>
                  </td>
                  <td className="r"><input value={it.qtd} onChange={(e) => upd(k, { qtd: e.target.value })} style={{ width: 70, textAlign: "right" }} /></td>
                  <td className="r">{it.ref_id ? brl(valorDe(it)) : "—"}</td>
                  <td className="r">{it.ref_id ? brl(qn(it.qtd) * valorDe(it)) : "—"}</td>
                  <td><button type="button" className="rj-btn sm" title="Remover" onClick={() => setItens((x) => x.filter((_, i) => i !== k))}>×</button></td>
                </tr>))}
            </tbody>
          </table>
          <div style={{ display: "flex", gap: 8, margin: "10px 0", flexWrap: "wrap" }}>
            <button type="button" className="rj-btn sm" onClick={() => add("material")}>+ Material (etiqueta, zíper, embalagem…)</button>
            <button type="button" className="rj-btn sm" onClick={() => add("costura")}>+ Costura</button>
            <button type="button" className="rj-btn sm" onClick={() => add("tassel")}>+ Tassel</button>
            <span className="sp" /><span style={{ fontSize: 13 }}>Itens: <b>{brl(totalItens)}</b></span>
          </div>
          <label style={{ display: "flex", gap: 7, alignItems: "center", fontSize: 13, margin: "6px 0 12px" }}><input type="checkbox" checked={todos} onChange={(e) => setTodos(e.target.checked)} />Aplicar os itens e o valor da hora a todos os tamanhos do modelo</label>
          <div className="rj-s">Custo deste tamanho (com o que já está preenchido e salvo)</div>
          <table className="rj-tb"><tbody>
            <tr><td>Fio <span style={{ color: "var(--ds-muted,#6B7686)", fontSize: 12 }}>· peso × preço do fio por kg</span></td><td className="r">{brl(l.custo_fio)}</td></tr>
            <tr><td>Tecelagem <span style={{ color: "var(--ds-muted,#6B7686)", fontSize: 12 }}>· tempo ÷ 60 × valor da hora</span></td><td className="r">{brl(l.custo_tecelagem)}</td></tr>
            <tr><td>Costura</td><td className="r">{brl(l.valor_costura)}</td></tr>
            <tr><td>Tassel</td><td className="r">{brl(l.valor_tassel)}</td></tr>
            <tr><td>Aviamentos (etiquetas, zíper, embalagem…)</td><td className="r">{brl(l.custo_aviamentos)}</td></tr>
            <tr><td style={{ fontWeight: 700 }}>Custo total{l.custo_total == null ? <span style={{ fontWeight: 400, color: "var(--ds-muted,#6B7686)", fontSize: 12 }}> · falta {[l.custo_fio == null ? "peso e preço do fio" : "", l.custo_tecelagem == null ? "tempo e valor da hora" : ""].filter(Boolean).join(" e ")}</span> : null}</td><td className="r" style={{ fontWeight: 700 }}>{brl(l.custo_total)}</td></tr>
          </tbody></table>
        </div>
        <div className="rj-f"><span className="sp" /><button type="button" className="rj-btn" onClick={onFechar}>Cancelar</button><button type="button" className="rj-btn pri" disabled={salvando} onClick={salvar}>{salvando ? "Salvando…" : "Salvar"}</button></div>
      </div>
    </div>
  );
}

type AbaM = "dados" | "ficha" | "cores" | "materiais" | "programa" | "servicos" | "custos" | "catalogo";

function JanelaModelo({ modelo, onFechar, onSalvo }: { modelo: string; onFechar: () => void; onSalvo: () => void }) {
  const admin = !!getUser()?.admin;
  const [d, setD] = useState<CentralModeloDet | null>(null);
  const [erro, setErro] = useState("");
  const [aba, setAba] = useState<AbaM>("dados");
  const [galga, setGalga] = useState("");
  const [espec, setEspec] = useState("");
  const [fioId, setFioId] = useState("");
  const [fios, setFios] = useState<{ id: string; nome: string; preco: number | null }[]>([]);
  useEffect(() => { api.listarTiposFio().then((r) => setFios(r.map((f) => ({ id: f.id, nome: f.nome, preco: (f as { preco?: number | null }).preco ?? null })))).catch(() => {}); }, []);
  const [sit, setSit] = useState("ativo");
  const [salvando, setSalvando] = useState(false);
  const [reg, setReg] = useState<Reg | null>(null);

  useEffect(() => {
    api.centralModelo(modelo).then((r) => { setD(r); setGalga(r.galga); setEspec(r.especificacao_fio); setFioId(r.fio_id || ""); setSit(r.situacao); }).catch((e) => setErro((e as Error).message));
  }, [modelo]);

  const sujo = !!d && (galga !== d.galga || espec !== d.especificacao_fio || fioId !== (d.fio_id || "") || sit !== d.situacao);
  async function salvar() {
    setSalvando(true);
    try {
      await api.centralSalvar(modelo, { galga, especificacao_fio: espec, situacao: sit, fio_id: fioId });
      api.centralModelo(modelo).then(setD).catch(() => {});
      onSalvo();
    } catch (e) { dialog.erro("Não foi possível salvar", (e as Error).message); } finally { setSalvando(false); }
  }

  const abas: { id: AbaM; label: string; ok: boolean }[] = [
    { id: "dados", label: "Dados gerais", ok: true }, { id: "ficha", label: "Ficha técnica", ok: true }, { id: "cores", label: "Cores e tamanhos", ok: true },
    { id: "materiais", label: "Ficha de materiais", ok: true }, { id: "programa", label: "Programação e produção", ok: true },
    { id: "servicos", label: "Serviços de produção", ok: true },
    { id: "custos", label: "Custos e preços", ok: admin }, { id: "catalogo", label: "Catálogo", ok: true },
  ];
  const sy = d?.syntech || [];
  const primeiro = sy.find((s) => !s.inativo) || sy[0];
  const tamanhosSy = [...new Set(sy.flatMap((s) => s.tamanhos))];
  const coresSy = [...new Set(sy.flatMap((s) => s.cores))];

  return (
    <div className="rj-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="rj" role="dialog" aria-label="Modelo" style={{ width: "min(1400px,96vw)" }}>
        <div className="rj-h">
          <b>Modelo {escrita(modelo)}{d ? ` · ${escrita(d.nome)}` : ""}</b>
          <button type="button" onClick={onFechar}><Ic d={IC_X} size={15} />Fechar</button>
        </div>
        <div className="gc-tabs">
          {abas.filter((a) => a.ok).map((a) => <button key={a.id} type="button" className={aba === a.id ? "on" : ""} onClick={() => setAba(a.id)}>{a.label}</button>)}
        </div>
        <div className="rj-b">
          {erro && <div className="rj-msg er">{erro}</div>}
          {!d && !erro && <div className="rj-nota">Carregando…</div>}
          {d && aba === "dados" && (
            <>
              <div className="rj-s">Do Syntech (somente leitura)</div>
              <div className="rj-g" style={{ gridTemplateColumns: "repeat(4,1fr)" }}>
                <Campo l="Referência" v={modelo} syn /><Campo l="Nome" syn v={d.nome} /><Campo l="Grupo" syn v={primeiro?.grupo || "—"} />
                <Campo l="Situação no Syntech" syn v={sy.length && sy.every((s) => s.inativo) ? "Inativo" : "Ativo"} />
                <Campo l="Composição do fio" syn v={[...new Set(sy.map((s) => s.composicao).filter((c) => c && c !== "A definir"))].join(" · ") || "A definir"} />
                <Campo l="Classe" syn v={[...new Set(sy.map((s) => s.classe).filter(Boolean))].join(" · ") || "—"} />
                <Campo l="Códigos no Syntech" syn v={sy.map((s) => s.ref).join(", ") || "—"} />
                <Campo l="Categoria / coleção" v={[d.categoria, d.colecao].filter(Boolean).join(" · ") || "— (definida na Gestão de Catálogos)"} />
              </div>
              <div className="rj-s">Da Big Tricot (editável)</div>
              <div className="rj-g" style={{ gridTemplateColumns: "repeat(4,1fr)" }}>
                <label className="rj-fl" style={FL}>Especificação do fio<input value={espec} onChange={(e) => setEspec(e.target.value)} placeholder="ex.: Fio 2/28 Soft" style={{ width: "100%" }} maxLength={300} /></label>
                <label className="rj-fl" style={FL}>Tipo de fio (só se a composição do Syntech não casar)<select className="rj-sel" style={{ width: "100%" }} value={fioId} onChange={(e) => setFioId(e.target.value)}><option value="">{d.fio_automatico ? `Automático: ${d.fio_nome}` : "— escolher —"}</option>{fios.map((f) => <option key={f.id} value={f.id}>{f.nome}{f.preco ? " · R$ " + f.preco.toLocaleString("pt-BR", { minimumFractionDigits: 2 }) + "/kg" : " · sem preço"}</option>)}</select></label>
                <label className="rj-fl" style={FL}>Galga<input value={galga} onChange={(e) => setGalga(e.target.value)} placeholder="ex.: 12" style={{ width: "100%" }} maxLength={20} /></label>
                <label className="rj-fl" style={FL}>Situação interna<select className="rj-sel" style={{ width: "100%" }} value={sit} onChange={(e) => setSit(e.target.value)}><option value="ativo">Ativo</option><option value="inativo">Inativo</option></select></label>
              </div>
              <p className="rj-nota">Composição, grupo e códigos vêm do Syntech e não são digitados de novo. Categoria e coleção ficam na Gestão de Catálogos (sem duplicar cadastro).
                {d.atualizado_em ? ` Última alteração: ${d.atualizado_em.slice(0, 16).replace("T", " ")} por ${d.atualizado_por || "—"}.` : ""}</p>
            </>
          )}
          {d && aba === "cores" && (
            <>
              <div className="rj-s">Tamanhos do modelo (vêm do Syntech)</div>
              <p className="rj-nota">Tamanhos, cores e preços vêm sempre do Syntech (somente leitura) — o ícone de banco de dados marca o que vem de lá. Cada tamanho é uma linha — e é um custo. Peso e tempo, do cadastro de tamanhos atual; “—” = ainda não cadastrado.</p>
              <TabelaTamanhos linhas={d.tabela_tamanhos || []} />
              <div className="rj-s">Cores do modelo (vêm do Syntech)</div>
              <table className="rj-tb"><thead><tr><th style={{ width: 150 }}>Código<Syn /></th><th>Produto<Syn /></th><th>Cores<Syn /></th></tr></thead>
                <tbody>{sy.map((s) => <tr key={s.ref}><td style={{ fontFamily: "ui-monospace,Consolas,monospace", fontWeight: 600 }}>{s.ref}</td><td>{s.nome}</td><td>{s.cores.length ? s.cores.join(", ") : "—"} <span style={{ color: "var(--ds-muted,#6B7686)" }}>({s.cores.length})</span></td></tr>)}</tbody></table>
              <details style={{ marginTop: 14 }}><summary style={{ cursor: "pointer", fontSize: 13, color: "var(--ds-muted,#6B7686)" }}>Cadastro local antigo de variações (referência; não é a fonte de tamanhos, cores nem valores)</summary>
              <p className="rj-nota">Variações cadastradas para este modelo. Os <b>códigos individuais</b> (estoque, produção, Syntech) são preservados — aqui só ficam agrupados. Peso e tempo vêm do cadastro de tamanhos atual (— = ainda não cadastrado).</p>
              {d.variacoes.length === 0 ? <div className="tnv-vaz2">Nenhuma variação cadastrada localmente para este modelo.</div> : (
                <table className="rj-tb">
                  <colgroup><col style={{ width: 150 }} /><col /><col style={{ width: 150 }} /><col style={{ width: 110 }} /><col style={{ width: 110 }} /><col style={{ width: 110 }} /><col style={{ width: 120 }} /></colgroup>
                  <thead><tr><th>Código</th><th>Cor</th><th>Tamanho</th><th className="r">Peso (kg)</th><th className="r">Tempo (min)</th><th className="r">Materiais na ficha</th><th>Situação</th></tr></thead>
                  <tbody>{d.variacoes.map((v) => (
                    <tr key={v.id}>
                      <td style={{ fontFamily: "ui-monospace,Consolas,monospace", fontWeight: 600 }}>{v.codigo}</td><td>{escrita(v.cor) || "—"}</td><td>{v.tamanho || "—"}</td>
                      <td className="r">{num(v.peso)}</td><td className="r">{v.tempo == null ? "—" : v.tempo}</td><td className="r">{v.materiais}</td>
                      <td>{v.ativo ? <Sit cls="ok" txt="Ativo" /> : <Sit cls="no" txt="Inativo" />}</td>
                    </tr>))}
                  </tbody>
                </table>
              )}
              </details>
            </>
          )}
          {d && aba === "materiais" && <AbaFichaMateriais modelo={modelo} registrar={setReg} />}
          {d && aba === "programa" && <AbaProgramacao modelo={modelo} registrar={setReg} />}
          {d && aba === "servicos" && <ServicosDeProdutos refs={sy.map((s) => s.ref)} />}
          {d && aba === "custos" && <AbaCustos d={d} modelo={modelo} recarregar={() => { api.centralModelo(modelo).then(setD).catch(() => {}); }} />}
          {d && aba === "ficha" && <Atalho txt="Peso de fio, tempo de tecelagem, galga, materiais e composição ficam na Ficha Técnica, que tem tela própria (Modelo › Tipo › Tamanho)." to={`/ficha-tecnica?modelo=${encodeURIComponent(d.nome || modelo)}`} label="Abrir a Ficha Técnica deste modelo" />}
          {d && aba === "catalogo" && <Atalho txt="Fotos, descrição comercial, categorias, banners e visibilidade continuam na Gestão de Catálogos (sem duplicar cadastro)." to="/gestao-catalogos" label="Abrir Gestão de Catálogos" />}
        </div>
        <div className="rj-f">
          <span style={{ color: "var(--ds-muted,#6B7686)", fontSize: 12.5 }}>{d ? `${d.variacoes.length} variações · ${tamanhosSy.length} tamanhos no Syntech · ${coresSy.length} cores no Syntech` : ""}</span>
          <span className="sp" />
          <button type="button" className="rj-btn" onClick={onFechar}>Fechar</button>
          {aba === "dados" && <button type="button" className="rj-btn pri" disabled={!sujo || salvando} onClick={salvar}>{salvando ? "Salvando…" : "Salvar"}</button>}
          {(aba === "materiais" || aba === "programa") && <button type="button" className="rj-btn pri" disabled={!reg || !reg.sujo || reg.salvando} onClick={() => reg?.salvar()}>{reg?.salvando ? "Salvando…" : aba === "programa" ? "Salvar programação" : "Salvar ficha"}</button>}
        </div>
      </div>
    </div>
  );
}


// ── ABA FICHA DE MATERIAIS — por tamanho; mesma tabela da baixa automática (produto_insumos) ──
const TIPOS_MAT = ["Fio", "Etiqueta", "Zíper", "Forro", "Enchimento", "Tassel", "Embalagem", "Outros aviamentos"];
type Reg = { sujo: boolean; salvando: boolean; salvar: () => void };
function AbaFichaMateriais({ modelo, registrar }: { modelo: string; registrar: (r: Reg | null) => void }) {
  const [tams, setTams] = useState<CentralFichaTamanho[] | null>(null);
  const [ins, setIns] = useState<Insumo[]>([]);
  const [erro, setErro] = useState("");
  const [sel, setSel] = useState(0);
  const [linhas, setLinhas] = useState<CentralFichaLinha[]>([]);
  const [orig, setOrig] = useState("");
  const [salvando, setSalvando] = useState(false);
  const ass = (l: CentralFichaLinha[]) => JSON.stringify(l);

  function carregar(manter?: string) {
    api.centralFicha(modelo).then((r) => {
      setTams(r.tamanhos);
      const i = Math.max(0, manter ? r.tamanhos.findIndex((t) => t.tamanho === manter) : 0);
      setSel(i); const l = r.tamanhos[i]?.linhas || []; setLinhas(l); setOrig(ass(l));
    }).catch((e) => setErro((e as Error).message));
  }
  useEffect(() => { carregar(); api.listarInsumos({ ativo: "1" }).then(setIns).catch(() => {}); /* eslint-disable-next-line */ }, [modelo]);

  const sujo = ass(linhas) !== orig;
  const atual = tams?.[sel];
  async function salvar() {
    if (!atual) return;
    const n = atual.variacoes.length;
    if (!(await dialog.confirmar({ titulo: "Salvar ficha de materiais", texto: `A ficha do tamanho ${atual.tamanho} será gravada em ${n} variação(ões) (todas as cores). A baixa automática passa a usar esta ficha.`, okLabel: "Salvar" }))) return;
    setSalvando(true);
    try { await api.centralFichaSalvar(modelo, atual.tamanho, linhas.filter((l) => l.nome.trim())); carregar(atual.tamanho); }
    catch (e) { dialog.erro("Não foi possível salvar", (e as Error).message); } finally { setSalvando(false); }
  }
  useEffect(() => { registrar({ sujo, salvando, salvar }); return () => registrar(null); /* eslint-disable-next-line */ }, [sujo, salvando, linhas, sel, tams]);

  async function trocar(i: number) {
    if (i === sel || !tams) return;
    if (sujo && !(await dialog.confirmar({ titulo: "Alterações não salvas", texto: "Descartar as alterações desta ficha e trocar de tamanho?", okLabel: "Descartar", perigo: true }))) return;
    setSel(i); const l = tams[i].linhas; setLinhas(l); setOrig(ass(l));
  }
  function copiarDe(tamanho: string) {
    const o = tams?.find((t) => t.tamanho === tamanho); if (!o) return;
    setLinhas(o.linhas.map((l) => ({ ...l })));
  }
  const set = (i: number, p: Partial<CentralFichaLinha>) => setLinhas((ls) => ls.map((l, k) => (k === i ? { ...l, ...p } : l)));
  function escolher(i: number, id: string) {
    const m = ins.find((x) => x.id === id);
    if (m) set(i, { insumo_id: id, nome: m.nome, unidade: m.unidade || "un", tipo: linhas[i].tipo || m.categoria || "" }); else set(i, { insumo_id: null });
  }
  const fixo: React.CSSProperties = { width: "100%" };

  if (erro) return <div className="rj-msg er">{erro}</div>;
  if (!tams) return <div className="rj-nota">Carregando…</div>;
  if (!tams.length) return <div className="tnv-vaz2">Este modelo ainda não tem variações cadastradas (Cadastro de Produtos), então não há onde gravar a ficha.</div>;
  return (
    <>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
        <span style={{ fontSize: 11, fontWeight: 700, color: "#6B7686", textTransform: "uppercase", marginRight: 4 }}>Tamanho</span>
        {tams.map((t, i) => <button key={t.tamanho} type="button" className={"rj-btn sm" + (i === sel ? " pri" : "")} onClick={() => trocar(i)}>{t.tamanho}</button>)}
        <span style={{ flex: 1 }} />
        {tams.length > 1 && (
          <select className="rj-sel" style={{ minWidth: 280 }} value="" onChange={(e) => { if (e.target.value) copiarDe(e.target.value); }}>
            <option value="">Copiar ficha de outro tamanho…</option>
            {tams.filter((t, i) => i !== sel && t.linhas.length).map((t) => <option key={t.tamanho} value={t.tamanho}>{t.tamanho} ({t.linhas.length} materiais)</option>)}
          </select>
        )}
        <button type="button" className="rj-btn sm pri" onClick={() => setLinhas((ls) => [...ls, { insumo_id: null, nome: "", tipo: "", qtd_por_unidade: 0, unidade: "un", observacao: "" }])}>+ Material</button>
      </div>
      <p className="rj-nota">Consumo <b>por peça</b>. Mesma ficha que alimenta a baixa automática: só baixa o que estiver ligado ao cadastro de materiais. Ao salvar, vale para as {atual?.variacoes.length} variações deste tamanho ({[...new Set(atual?.variacoes.map((v) => v.cor).filter(Boolean))].join(", ") || "—"}).</p>
      {atual && atual.divergentes.length > 0 && <div className="rj-msg er" style={{ background: "#FEF3C7", borderColor: "#f1d68a", color: "#7a5a12" }}>Hoje estas variações têm fichas diferentes entre si ou vazias: {atual.divergentes.join("; ")}. Mostrando a primeira ficha preenchida — ao salvar, todas passam a ter a ficha mostrada aqui.</div>}
      <table className="rj-tb">
        <colgroup><col style={{ width: 150 }} /><col style={{ width: 260 }} /><col /><col style={{ width: 120 }} /><col style={{ width: 80 }} /><col style={{ width: 200 }} /><col style={{ width: 50 }} /></colgroup>
        <thead><tr><th>Tipo</th><th>Material (cadastro)</th><th>Nome na ficha</th><th className="r">Consumo por peça</th><th>Un.</th><th>Observação</th><th></th></tr></thead>
        <tbody>
          {linhas.length === 0 && <tr><td colSpan={7} style={{ textAlign: "center", color: "#6B7686" }}>Sem materiais. Use “+ Material” ou copie de outro tamanho.</td></tr>}
          {linhas.map((l, i) => (
            <tr key={i}>
              <td><select className="rj-sel" style={fixo} value={l.tipo} onChange={(e) => set(i, { tipo: e.target.value })}><option value="">—</option>{[...new Set([...TIPOS_MAT, l.tipo].filter(Boolean))].map((t) => <option key={t}>{t}</option>)}</select></td>
              <td><select className="rj-sel" style={fixo} value={l.insumo_id || ""} onChange={(e) => escolher(i, e.target.value)}><option value="">— livre (sem baixa) —</option>{ins.map((m) => <option key={m.id} value={m.id}>{escrita(m.nome)}</option>)}</select></td>
              <td><input className="rj-sel" style={fixo} value={l.nome} onChange={(e) => set(i, { nome: e.target.value })} placeholder="ex.: Zíper invisível" /></td>
              <td className="r"><input className="rj-sel" style={{ ...fixo, textAlign: "right" }} type="number" min={0} step="any" value={l.qtd_por_unidade} onChange={(e) => set(i, { qtd_por_unidade: Number(e.target.value) })} /></td>
              <td><input className="rj-sel" style={fixo} value={l.unidade} onChange={(e) => set(i, { unidade: e.target.value })} /></td>
              <td><input className="rj-sel" style={fixo} value={l.observacao} onChange={(e) => set(i, { observacao: e.target.value })} /></td>
              <td><button type="button" className="rj-btn sm" title="Remover" onClick={() => setLinhas((ls) => ls.filter((_, k) => k !== i))}>✕</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}


// ── ABA PROGRAMAÇÃO E PRODUÇÃO — por tamanho; só dados técnicos (nenhum valor financeiro) ──
type ProgDados = CentralProgTamanho["dados"];
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));

// Ficha para a MÁQUINA (impressão). Monta só campos técnicos: não existe campo de custo/preço aqui.
function abrirFichaMaquina(nomeModelo: string, modelo: string, tamanho: string, d: ProgDados) {
  const guias = (d.guias || []).filter((g) => g.num || g.fio || g.cabos || g.fio2);
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Ficha da máquina — ${esc(nomeModelo)} ${esc(tamanho)}</title>
<style>body{font:13px/1.4 Arial,sans-serif;color:#1F2A3C;margin:24px}h1{font-size:18px;margin:0 0 2px}.sub{color:#6B7686;margin-bottom:14px}
table{border-collapse:collapse;width:100%;margin-bottom:12px}td,th{border:1px solid #c4ccd8;padding:5px 8px;text-align:left;vertical-align:top}th{background:#E9EDF2;width:30%}
.g th{width:auto}img{max-width:260px;max-height:260px;border:1px solid #c4ccd8}.rod{color:#6B7686;font-size:11px;margin-top:16px}</style></head><body>
<h1>Ficha técnica da máquina</h1><div class="sub">Modelo ${esc(modelo)} · ${esc(nomeModelo)} · Tamanho ${esc(tamanho)}</div>
<table><tr><th>Programa</th><td>${esc(d.programa_nome)} ${d.programa_ref ? "· " + esc(d.programa_ref) : ""}</td></tr>
<tr><th>Máquina</th><td>${esc(d.maquina)}</td></tr><tr><th>Galga</th><td>${esc(d.galga)}</td></tr>
<tr><th>Tempo de tecimento</th><td>${d.tempo_min == null ? "" : esc(d.tempo_min) + " min"}</td></tr>
<tr><th>Peso da peça</th><td>${d.peso_kg == null ? "" : esc(d.peso_kg) + " kg"}</td></tr>
<tr><th>Medidas antes do acabamento</th><td>${esc(d.medida_antes)}</td></tr><tr><th>Medidas depois do acabamento</th><td>${esc(d.medida_depois)}</td></tr>
<tr><th>Regulagens</th><td>${esc(d.regulagens)}</td></tr><tr><th>Observações técnicas</th><td>${esc(d.observacoes)}</td></tr></table>
${guias.length ? `<table class="g"><thead><tr><th>Guia</th><th>Fio</th><th>Cabos</th><th>Fio 2</th></tr></thead><tbody>${guias.map((g) => `<tr><td>${esc(g.num)}</td><td>${esc(g.fio)}</td><td>${esc(g.cabos)}</td><td>${esc(g.fio2)}</td></tr>`).join("")}</tbody></table>` : ""}
${d.foto ? `<img src="${location.origin}/api/central/foto/${esc(d.foto)}" alt="Foto da peça">` : ""}
<div class="rod">Big Tricot · impresso em ${new Date().toLocaleDateString("pt-BR")} · documento técnico, sem valores financeiros</div>
<script>window.onload=function(){setTimeout(function(){window.print()},400)}</script></body></html>`;
  const w = window.open("");
  if (!w) { dialog.avisar("Janela bloqueada", "Permita janelas para gerar a ficha da máquina."); return; }
  w.document.write(html); w.document.close();
}

function AbaProgramacao({ modelo, registrar }: { modelo: string; registrar: (r: Reg | null) => void }) {
  const [info, setInfo] = useState<{ nome: string; tamanhos: CentralProgTamanho[] } | null>(null);
  const [erro, setErro] = useState("");
  const [sel, setSel] = useState(0);
  const [d, setD] = useState<ProgDados | null>(null);
  const [orig, setOrig] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [fichas, setFichas] = useState<{ id: string; numero?: string; descricao?: string; maquina?: string; galga?: string }[]>([]);
  const [maqs, setMaqs] = useState<string[]>([]);
  const [galgas, setGalgas] = useState<string[]>([]);
  const ass = (x: ProgDados | null) => JSON.stringify(x);

  function carregar(manter?: string) {
    api.centralProg(modelo).then((r) => {
      setInfo(r);
      const i = Math.max(0, manter ? r.tamanhos.findIndex((t) => t.tamanho === manter) : 0);
      setSel(i); const x = r.tamanhos[i]?.dados || null; setD(x); setOrig(ass(x));
    }).catch((e) => setErro((e as Error).message));
  }
  useEffect(() => {
    carregar();
    api.fichasListar().then((l) => setFichas(l)).catch(() => {});
    api.fichasMaquinas().then((l) => setMaqs(l.map((m) => m.nome))).catch(() => {});
    api.fichasGalgas().then((l) => setGalgas(l.map((m) => m.nome))).catch(() => {});
    /* eslint-disable-next-line */
  }, [modelo]);

  const sujo = ass(d) !== orig;
  const atual = info?.tamanhos[sel];
  async function salvar() {
    if (!atual || !d) return;
    setSalvando(true);
    try { await api.centralProgSalvar(modelo, atual.tamanho, d); carregar(atual.tamanho); }
    catch (e) { dialog.erro("Não foi possível salvar", (e as Error).message); } finally { setSalvando(false); }
  }
  useEffect(() => { registrar({ sujo, salvando, salvar }); return () => registrar(null); /* eslint-disable-next-line */ }, [sujo, salvando, d, sel, info]);

  async function trocar(i: number) {
    if (i === sel || !info) return;
    if (sujo && !(await dialog.confirmar({ titulo: "Alterações não salvas", texto: "Descartar as alterações e trocar de tamanho?", okLabel: "Descartar", perigo: true }))) return;
    setSel(i); const x = info.tamanhos[i].dados; setD(x); setOrig(ass(x));
  }
  const set = (p: Partial<ProgDados>) => setD((x) => (x ? { ...x, ...p } : x));
  const setG = (i: number, p: Partial<{ num: string; fio: string; cabos: string; fio2: string }>) => setD((x) => (x ? { ...x, guias: x.guias.map((g, k) => (k === i ? { ...g, ...p } : g)) } : x));

  async function importar(id: string) {
    if (!id || !d) return;
    try {
      const f = await api.fichaObter(id);
      const reg = [(f.graduacao || []).filter((g) => g.num || g.local).map((g) => `Graduação ${g.num || ""} ${g.local || ""}`.trim()).join("; "),
        (f.take_down || []).filter((g) => g.tc || g.tr || g.local).map((g) => `Take-down ${g.tc || ""}/${g.tr || ""} ${g.local || ""}`.trim()).join("; "),
        (f.velocidade || []).filter((g) => g.n || g.ms || g.local).map((g) => `Velocidade ${g.n || ""} ${g.ms || ""} ${g.local || ""}`.trim()).join("; ")].filter(Boolean).join(" · ");
      set({
        programa_nome: f.descricao || d.programa_nome, programa_ref: f.numero || d.programa_ref, maquina: f.maquina || d.maquina, galga: f.galga || d.galga,
        peso_kg: f.peso_total ? Number(String(f.peso_total).replace(",", ".")) || d.peso_kg : d.peso_kg,
        regulagens: reg || d.regulagens, ficha_programa_id: id,
        guias: (f.guia_fios || []).map((g) => ({ num: g.num || "", fio: g.fio || "", cabos: g.cabos || "", fio2: g.fio2 || "" })),
      });
      dialog.sucesso("Dados importados", "Conferir e salvar. A Ficha de Programa original não foi alterada.");
    } catch (e) { dialog.erro("Não foi possível importar", (e as Error).message); }
  }
  async function foto(file: File | undefined) {
    if (!file || !atual) return;
    if (sujo && !(await dialog.confirmar({ titulo: "Enviar foto", texto: "A foto é gravada na hora. As outras alterações ainda não salvas continuam na tela.", okLabel: "Enviar foto" }))) return;
    try { const r = await api.centralProgFoto(modelo, atual.tamanho, file); set({ foto: r.foto }); setOrig((o) => { try { const x = JSON.parse(o); x.foto = r.foto; return JSON.stringify(x); } catch { return o; } }); }
    catch (e) { dialog.erro("Não foi possível enviar a foto", (e as Error).message); }
  }

  if (erro) return <div className="rj-msg er">{erro}</div>;
  if (!info || !d) return <div className="rj-nota">Carregando…</div>;
  if (!info.tamanhos.length) return <div className="tnv-vaz2">Este modelo ainda não tem variações cadastradas, então não há tamanho para programar.</div>;
  const w100: React.CSSProperties = { width: "100%" };
  return (
    <>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
        <span style={{ fontSize: 11, fontWeight: 700, color: "#6B7686", textTransform: "uppercase", marginRight: 4 }}>Tamanho</span>
        {info.tamanhos.map((t, i) => <button key={t.tamanho} type="button" className={"rj-btn sm" + (i === sel ? " pri" : "")} onClick={() => trocar(i)}>{t.tamanho}{t.salvo ? "" : " ·"}</button>)}
        <span style={{ flex: 1 }} />
        <select className="rj-sel" style={{ minWidth: 300 }} value="" onChange={(e) => importar(e.target.value)}>
          <option value="">Importar da Ficha de Programa existente…</option>
          {fichas.map((f) => <option key={f.id} value={f.id}>{[f.numero, f.descricao, f.maquina].filter(Boolean).join(" · ") || f.id}</option>)}
        </select>
        <button type="button" className="rj-btn sm" onClick={() => abrirFichaMaquina(info.nome, modelo, atual?.tamanho || "", d)}>Gerar ficha da máquina (sem valores)</button>
      </div>
      <p className="rj-nota">Dados técnicos por tamanho. Peso e tempo vêm sugeridos do cadastro de tamanhos (se existir) e podem ser ajustados aqui — o cadastro original não é alterado. Tamanho com “·” ainda sem programação salva.</p>
      <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 12 }}>
        <div>
          <div className="rj-s">Programa e máquina</div>
          <div className="rj-g">
            <label className="rj-fl" style={FL}>Nome do programa<input style={w100} value={d.programa_nome} onChange={(e) => set({ programa_nome: e.target.value })} /></label>
            <label className="rj-fl" style={FL}>Referência / nº<input style={w100} value={d.programa_ref} onChange={(e) => set({ programa_ref: e.target.value })} /></label>
            <label className="rj-fl" style={FL}>Máquina<input style={w100} list="central-maqs" value={d.maquina} onChange={(e) => set({ maquina: e.target.value })} /></label>
            <label className="rj-fl" style={FL}>Galga<input style={w100} list="central-galgas" value={d.galga} onChange={(e) => set({ galga: e.target.value })} /></label>
            <label className="rj-fl" style={FL}>Tempo de tecimento (min)<input style={w100} type="number" min={0} step="any" value={d.tempo_min ?? ""} onChange={(e) => set({ tempo_min: e.target.value === "" ? null : Number(e.target.value) })} /></label>
            <label className="rj-fl" style={FL}>Peso da peça (kg)<input style={w100} type="number" min={0} step="any" value={d.peso_kg ?? ""} onChange={(e) => set({ peso_kg: e.target.value === "" ? null : Number(e.target.value) })} /></label>
            <label className="rj-fl" style={FL}>Medidas antes do acabamento<input style={w100} value={d.medida_antes} onChange={(e) => set({ medida_antes: e.target.value })} /></label>
            <label className="rj-fl" style={FL}>Medidas depois do acabamento<input style={w100} value={d.medida_depois} onChange={(e) => set({ medida_depois: e.target.value })} /></label>
            <label className="rj-fl s3" style={FL}>Regulagens<input style={w100} value={d.regulagens} onChange={(e) => set({ regulagens: e.target.value })} /></label>
          </div>
          <datalist id="central-maqs">{maqs.map((m) => <option key={m} value={m} />)}</datalist>
          <datalist id="central-galgas">{galgas.map((m) => <option key={m} value={m} />)}</datalist>
          <div className="rj-s">Guias de fio</div>
          <table className="rj-tb">
            <colgroup><col style={{ width: 80 }} /><col /><col style={{ width: 100 }} /><col /><col style={{ width: 50 }} /></colgroup>
            <thead><tr><th>Guia</th><th>Fio</th><th>Cabos</th><th>Fio 2 / cor</th><th></th></tr></thead>
            <tbody>
              {d.guias.length === 0 && <tr><td colSpan={5} style={{ textAlign: "center", color: "#6B7686" }}>Sem guias. Adicione ou importe da Ficha de Programa.</td></tr>}
              {d.guias.map((g, i) => (
                <tr key={i}>
                  <td><input className="rj-sel" style={w100} value={g.num} onChange={(e) => setG(i, { num: e.target.value })} /></td>
                  <td><input className="rj-sel" style={w100} value={g.fio} onChange={(e) => setG(i, { fio: e.target.value })} /></td>
                  <td><input className="rj-sel" style={w100} value={g.cabos} onChange={(e) => setG(i, { cabos: e.target.value })} /></td>
                  <td><input className="rj-sel" style={w100} value={g.fio2} onChange={(e) => setG(i, { fio2: e.target.value })} /></td>
                  <td><button type="button" className="rj-btn sm" title="Remover" onClick={() => setD((x) => (x ? { ...x, guias: x.guias.filter((_, k) => k !== i) } : x))}>✕</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ marginTop: 6 }}><button type="button" className="rj-btn sm" onClick={() => setD((x) => (x ? { ...x, guias: [...x.guias, { num: String(x.guias.length + 1), fio: "", cabos: "", fio2: "" }] } : x))}>+ Guia</button></div>
        </div>
        <div>
          <div className="rj-s">Foto da peça</div>
          <div style={{ height: 200, background: "#E9EDF2", border: "1px dashed #b3bdcc", display: "flex", alignItems: "center", justifyContent: "center", color: "#6B7686", overflow: "hidden" }}>
            {d.foto ? <img src={`/api/central/foto/${d.foto}`} alt="Foto da peça" style={{ maxWidth: "100%", maxHeight: "100%" }} /> : "Sem foto"}
          </div>
          <label className="rj-btn sm" style={{ display: "inline-flex", marginTop: 6, cursor: "pointer" }}>{d.foto ? "Trocar foto" : "Enviar foto"}<input type="file" accept="image/*" hidden onChange={(e) => { foto(e.target.files?.[0]); e.target.value = ""; }} /></label>
          <div className="rj-s">Observações técnicas</div>
          <textarea className="rj-sel" style={{ width: "100%", height: 110, padding: 7 }} value={d.observacoes} onChange={(e) => set({ observacoes: e.target.value })} />
          {d.ficha_programa_id && <p className="rj-nota">Importado da Ficha de Programa vinculada (somente cópia dos dados).</p>}
        </div>
      </div>
    </>
  );
}

function Campo({ l, v, syn }: { l: string; v: string; syn?: boolean }) {
  return <label className="rj-fl" style={FL}><span>{l}{syn ? <Syn /> : null}</span><input value={v} readOnly style={{ background: "#F1F4F8", color: "#4b586b", width: "100%" }} title={v} /></label>;
}
function Atalho({ txt, to, label }: { txt: string; to?: string; label?: string }) {
  return (
    <div className="rj-pn"><div className="rj-pn-b">
      <p>{txt}</p>
      {to && <Link to={to} className="rj-btn pri" style={{ display: "inline-flex", textDecoration: "none" }}>{label}</Link>}
    </div></div>
  );
}
