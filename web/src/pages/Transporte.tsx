import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { api, type CardExpedicao } from "../api";
import { dialog } from "../ds/dialog";
import { verPdf } from "../ds/pdfView";
import { brLong, opCodigo, tipoDe, parseVolumes, totalPeso, TRANSPORTADORAS, transpNome, slugTransp } from "../expedicaoUtil";
import "../tecelagem-nova.css";
import ClienteNome, { casaCliente } from "../components/ClienteNome";

// TRANSPORTE — visual padrão dos setores (faixa azul-marinho, abas compactas com contadores, tabela única, rodapé de ações fixo).
// Regras preservadas: pedidos com NF entram em "Aguardando transportadora"; "Enviar" atribui a transportadora (status enviado);
// "Voltar" devolve ao aguardando; o que foi despachado há mais de 15 dias sai das transportadoras e vai para o HISTÓRICO (backend).
// Nada de dados novos: tudo vem da expedição/pedido/cliente que já existem.
type Aba = "aguardando" | "historico" | string; // string = slug da transportadora

const IcoTruck = () => <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h11v10H3z" /><path d="M14 9h4l3 3v4h-7" /><circle cx="7" cy="18" r="2" /><circle cx="17" cy="18" r="2" /></svg>;
const IcoSearch = () => <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z" /><path d="M20 20l-3.2-3.2" /></svg>;
const IcoRefresh = () => <svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 1 1-2.6-6.4" /><path d="M21 3v6h-6" /></svg>;
const IcoMax = () => <svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3" /></svg>;
const IcoSend = () => <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M12 5l7 7-7 7" /></svg>;
const IcoBack = () => <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M9 14 4 9l5-5" /><path d="M4 9h11a5 5 0 0 1 0 10h-1" /></svg>;

// larguras (a coluna Cliente fica com o que sobrar); cabe em notebook sem rolagem lateral
const COLS = "40px 108px auto 124px 92px 66px 80px 78px 140px 168px 108px";
const GRID_MINW = 1220;
const DIAS = 15;

// dias que faltam para o card sair da transportadora e ir ao histórico (a partir de "entrou_em", UTC)
function diasRestantes(entrou: string | null): number | null {
  if (!entrou) return null;
  const t = new Date(entrou.replace(" ", "T") + (/[zZ]|[+-]\d\d:?\d\d$/.test(entrou) ? "" : "Z")).getTime();
  if (!Number.isFinite(t)) return null;
  return Math.max(0, DIAS - Math.floor((Date.now() - t) / 86400000));
}

export function Transporte() {
  const [cards, setCards] = useState<CardExpedicao[]>([]);
  const [hist, setHist] = useState<CardExpedicao[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [busca, setBusca] = useState("");
  const [aba, setAba] = useState<Aba>("aguardando");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<string | null>(null);      // "lote" ou id do pedido (menu Enviar aberto)
  const [ocupado, setOcupado] = useState(false);
  const [maxi, setMaxi] = useState(false);
  const [msg, setMsg] = useState("");

  function recarregar() {
    Promise.all([
      api.listarExpedicao("transporte").then((d) => Array.isArray(d) && setCards(d)).catch(() => {}),
      api.listarTransporteHistorico().then((d) => Array.isArray(d) && setHist(d)).catch(() => {}),
    ]).finally(() => { setCarregando(false); setSel(new Set()); });
  }
  useEffect(() => { setCarregando(true); recarregar(); }, []);
  function aviso(t: string) { setMsg(t); setTimeout(() => setMsg(""), 4000); }

  const q = busca.trim().toLowerCase();
  const passa = (c: CardExpedicao) => !q
    || (c.numero_erp || "").toLowerCase().includes(q) || (c.codigo_pai || "").toLowerCase().includes(q)
    || casaCliente(c, q) || (c.nf_numero || "").toLowerCase().includes(q);
  const filtrados = useMemo(() => cards.filter(passa), [cards, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const histF = useMemo(() => hist.filter(passa), [hist, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const aguardando = filtrados.filter((c) => !c.transportadora);
  const daTransp = (slug: string) => filtrados.filter((c) => slugTransp(c.transportadora) === slug);

  const linhas: CardExpedicao[] = aba === "aguardando" ? aguardando : aba === "historico" ? histF : daTransp(aba);
  const selecionados = linhas.filter((c) => sel.has(c.pedido_id));
  const totPecas = linhas.reduce((s, c) => s + (Number(c.pecas) || 0), 0);
  const totPecasSel = selecionados.reduce((s, c) => s + (Number(c.pecas) || 0), 0);
  // A lista de transportadoras abre para o lado que tem espaço: nas primeiras linhas, para cima ela ficava atrás do cabeçalho.
  const [posMenu, setPosMenu] = useState<CSSProperties>({});
  const abrirMenu = (id: string, botao: HTMLElement) => {
    const r = botao.getBoundingClientRect(), cabeEmBaixo = window.innerHeight - r.bottom > r.top;
    setPosMenu({ position: "fixed", right: window.innerWidth - r.right, ...(cabeEmBaixo ? { top: r.bottom + 4, bottom: "auto" } : { bottom: window.innerHeight - r.top + 4 }), maxHeight: Math.max(r.top, window.innerHeight - r.bottom) - 8, overflowY: "auto" });
    setMenu(menu === id ? null : id);
  };
  const trocarAba = (a: Aba) => { setAba(a); setSel(new Set()); setMenu(null); };
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const todosMarcados = linhas.length > 0 && linhas.every((c) => sel.has(c.pedido_id));

  async function atribuir(lista: CardExpedicao[], slug: string) {
    setMenu(null); setOcupado(true);
    try {
      for (const c of lista) await api.atualizarExpedicao(c.pedido_id, { status: "enviado", transportadora: slug });
      aviso(`${lista.length} pedido(s) enviado(s) para ${transpNome(slug)}.`);
    } catch { dialog.erro("Não foi possível enviar. Tente novamente."); }
    finally { setOcupado(false); recarregar(); }
  }
  async function voltar(lista: CardExpedicao[]) {
    setOcupado(true);
    try {
      for (const c of lista) await api.atualizarExpedicao(c.pedido_id, { status: "aguardando", transportadora: null });
      aviso(`${lista.length} pedido(s) devolvido(s) para Aguardando transportadora.`);
    } catch { dialog.erro("Não foi possível voltar. Tente novamente."); }
    finally { setOcupado(false); recarregar(); }
  }

  const menuTransp = (lista: CardExpedicao[]) => (
    <div className="tnv-menu-up" style={posMenu} onMouseDown={(e) => e.stopPropagation()}>
      {TRANSPORTADORAS.map((tr) => <button key={tr.slug} onClick={() => atribuir(lista, tr.slug)}>{tr.nome}</button>)}
    </div>
  );

  const abas: { k: Aba; nome: string; n: number }[] = [
    { k: "aguardando", nome: "Aguardando transportadora", n: aguardando.length },
    ...TRANSPORTADORAS.map((t) => ({ k: t.slug, nome: t.nome, n: daTransp(t.slug).length })),
    { k: "historico", nome: "Histórico", n: histF.length },
  ];

  return (
    <div className={"tnv tnv-app" + (maxi ? " tnv-max" : "")} onMouseDown={() => setMenu(null)}>
      <div className="tnv-faixa">
        <span className="tnv-fic"><IcoTruck /></span>
        <h1>Transporte</h1>
        <span className="tnv-fsp" />
      </div>

      <div className="tnv-tools">
        <label className="tnv-search"><IcoSearch /><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar pedido, cliente ou nota fiscal…" /></label>
        <button className="tnv-tbtn ic" onClick={recarregar} title="Atualizar"><IcoRefresh />Atualizar</button>
        <button className={"tnv-tbtn ic" + (maxi ? " on" : "")} onClick={() => setMaxi((v) => !v)} title="Maximizar área de trabalho"><IcoMax />Maximizar</button>
        {msg && <span className="tnv-demo" style={{ color: "var(--teal-ink)" }}>{msg}</span>}
      </div>

      <div className="tnv-dtabs-wrap">
        <div className="tnv-dtabs cmp">
          {abas.map((a) => (
            <button key={a.k} className={"tnv-dtab" + (aba === a.k ? " on" : "")} onClick={() => trocarAba(a.k)}>
              <span className="main"><span className="nm">{a.nome}</span></span><span className="ct">{a.n}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="tnv-tblbox">
        <div className="tnv-scroll">
          {carregando ? <div className="tnv-vaz2">Carregando…</div> : (
            <table className="tnv-grid" style={{ minWidth: GRID_MINW, width: "100%" }}>
              <colgroup>{COLS.split(" ").map((w, i) => <col key={i} style={{ width: w === "auto" ? undefined : w }} />)}</colgroup>
              <thead><tr>
                <th><span className={"tnv-ck" + (todosMarcados ? " on" : "")} onClick={() => setSel(todosMarcados ? new Set() : new Set(linhas.map((c) => c.pedido_id)))} title="Selecionar todos" /></th>
                <th>Pedido</th><th>Cliente</th><th>Cidade/UF</th><th>Nota fiscal</th><th className="r">Peças</th><th className="r">Volumes</th><th className="r">Peso</th><th>Transportadora</th><th>Situação</th><th className="c">Ações</th>
              </tr></thead>
              <tbody>
                {linhas.length === 0 ? <tr><td colSpan={11}><div className="tnv-vaz2">— nenhum pedido {aba === "aguardando" ? "aguardando transportadora" : aba === "historico" ? "no histórico" : "nesta transportadora"}{q ? " para esta busca" : ""}</div></td></tr> : linhas.map((c, i) => {
                  const vols = parseVolumes(c.volumes);
                  const peso = totalPeso(vols);
                  const t = tipoDe(c.partes);
                  const marc = sel.has(c.pedido_id);
                  const cidade = [c.cliente_cidade, c.cliente_uf].filter(Boolean).join("/");
                  const resta = diasRestantes(c.entrou_em);
                  return (
                    <tr key={c.pedido_id} className={(i % 2 ? "alt" : "") + (marc ? " open" : "")} onClick={() => toggle(c.pedido_id)} style={{ cursor: "pointer" }}>
                      <td onClick={(e) => e.stopPropagation()}><span className={"tnv-ck" + (marc ? " on" : "")} onClick={() => toggle(c.pedido_id)} /></td>
                      <td><b className="tnv-num">{opCodigo(c)}</b>{t.label !== "—" && <div style={{ fontSize: 11, color: "var(--muted)" }}>{t.label}</div>}</td>
                      <td style={{ whiteSpace: "nowrap", textOverflow: "ellipsis" }} title={c.cliente_nome}><ClienteNome c={c} /></td>
                      <td>{cidade || "—"}</td>
                      <td className="tnv-num">{c.nf_numero || "—"}</td>
                      <td className="r tnv-num" style={{ fontWeight: 700 }}>{c.pecas || 0}</td>
                      <td className="r tnv-num">{vols.length || "—"}</td>
                      <td className="r tnv-num">{peso ? peso.toLocaleString("pt-BR") + " kg" : "—"}</td>
                      <td>{c.transportadora ? transpNome(c.transportadora) : "—"}</td>
                      <td>
                        {!c.transportadora ? <span style={{ color: "var(--orange)", fontWeight: 700 }}>Aguardando</span>
                          : aba === "historico" ? <span style={{ color: "var(--muted)", fontWeight: 600 }}>Despachado {brLong(c.entrou_em)}</span>
                          : <span style={{ color: "var(--teal-ink)", fontWeight: 700 }}>Despachado {brLong(c.entrou_em)}{resta != null && <div style={{ color: "var(--muted)", fontWeight: 500, fontSize: 11 }}>histórico em {resta} dia(s)</div>}</span>}
                      </td>
                      <td className="c" onClick={(e) => e.stopPropagation()}>
                        {!!c.entrega_parcial && <button className="tnv-ab sec sm" style={{ marginRight: 6 }} title="PDF do pedido só com as peças desta entrega e o valor delas" onClick={async () => { try { verPdf(await api.pdfEnvio(c.pedido_id), `Pedido ${opCodigo(c).replace(/^OP /, "").replace(" · ", "-")} - ${c.cliente_nome || ""}`.replace(/[\\/:*?"<>|]/g, " ").trim() + ".pdf"); } catch (e) { dialog.erro("Não consegui gerar o PDF.", (e as Error).message); } }}>Imprimir</button>}
                        {!c.transportadora ? (
                          <span className="tnv-rel" style={{ display: "inline-block" }}>
                            <button className="tnv-ab pri sm" disabled={ocupado} onClick={(e) => abrirMenu(c.pedido_id, e.currentTarget)}><IcoSend />Enviar ▾</button>
                            {menu === c.pedido_id && menuTransp([c])}
                          </span>
                        ) : aba === "historico" ? <span style={{ color: "var(--faint)" }}>—</span>
                          : <button className="tnv-ab sec sm" disabled={ocupado} onClick={() => voltar([c])}><IcoBack />Voltar</button>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* rodapé de ações — sempre visível */}
      <div className="tnv-foot acoes">
        <span>Pedidos exibidos: <b>{linhas.length}</b></span>
        <span>Peças exibidas: <b className="tnv-num">{totPecas}</b></span>
        <span className="selinfo">{selecionados.length} selecionado(s) · {totPecasSel} peça(s)</span>
        <span className="sp" />
        <button className="tnv-ab sec sm" disabled={selecionados.length === 0} onClick={() => setSel(new Set())}>Limpar seleção</button>
        {aba === "aguardando" && (
          <span className="tnv-rel" style={{ display: "inline-block" }} onMouseDown={(e) => e.stopPropagation()}>
            <button className="tnv-ab pri sm" disabled={selecionados.length === 0 || ocupado} onClick={(e) => abrirMenu("lote", e.currentTarget)}><IcoSend />Enviar selecionados para ▾</button>
            {menu === "lote" && menuTransp(selecionados)}
          </span>
        )}
        {aba !== "aguardando" && aba !== "historico" && (
          <button className="tnv-ab pri sm" disabled={selecionados.length === 0 || ocupado} onClick={() => voltar(selecionados)}><IcoBack />Voltar para aguardando</button>
        )}
      </div>
    </div>
  );
}
