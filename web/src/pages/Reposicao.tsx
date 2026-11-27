import { useEffect, useMemo, useState, type ReactNode } from "react";
import { api, type ReposicaoProduto, type ReposicaoItemIn, type ReposicaoPedido } from "../api";
import { dialog } from "../ds/dialog";

// ─────────────────────────────────────────────────────────────────────────────
// REPOSIÇÃO DE ESTOQUE — módulo novo no Design System (R1: telas + fluxo interno).
// NÃO toca no Syntech e NÃO movimenta estoque. "Produzir para estoque" e "Estoque
// pronto" reaproveitam o catálogo/criação que já existem; o lançamento (Pedido de
// Compra) e a reposição inteligente (saldo do Syntech) vêm nas etapas R2/R3.
// ─────────────────────────────────────────────────────────────────────────────

type Aba = "inteligente" | "produzir" | "pronto" | "lancamento" | "historico";
type ItemSel = { ref: string; nome: string; sku: string; cor: string; tam: string; label: string; tipo: "kit" | "avulso"; qtd: number };
const keyDe = (ref: string, sku: string, cor: string, tam: string) => `${ref}|${sku}|${cor}|${tam}`;
type Passo = "conferencia" | "aprovacao";

const brData = (s: string | null) => {
  if (!s) return "—";
  const m = s.slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : s;
};

export function Reposicao() {
  const [produtos, setProdutos] = useState<ReposicaoProduto[]>([]);
  const [categorias, setCategorias] = useState<string[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [lista, setLista] = useState<ReposicaoPedido[]>([]);

  const [aba, setAba] = useState<Aba>("produzir");
  const [categoria, setCategoria] = useState("");
  const [busca, setBusca] = useState("");
  const [abertoRef, setAbertoRef] = useState<string | null>(null); // produto expandido
  const [itens, setItens] = useState<Record<string, ItemSel>>({});
  const [observacao, setObservacao] = useState("");

  // janela de etapas (Conferência → Aprovação). modoPronto = lançar estoque pronto.
  const [win, setWin] = useState<null | { modoPronto: boolean; passo: Passo }>(null);
  const [salvando, setSalvando] = useState(false);

  const carregarLista = () => api.reposicaoLista().then((r) => setLista(r.lista || [])).catch(() => {});
  useEffect(() => {
    api.reposicaoCatalogo().then((r) => {
      setProdutos(r.produtos || []); setCategorias(r.categorias || []);
      setCategoria((r.categorias || [])[0] || ""); setCarregando(false);
    }).catch(() => { setErro("Não consegui carregar o catálogo do ERP."); setCarregando(false); });
    carregarLista();
  }, []);

  const filtrados = useMemo(() => {
    const q = busca.trim().toLowerCase();
    const base = categoria ? produtos.filter((p) => p.categoria === categoria) : produtos;
    return q ? base.filter((p) => p.nome.toLowerCase().includes(q) || p.ref.toLowerCase().includes(q)) : base;
  }, [produtos, categoria, busca]);

  const setQtd = (p: ReposicaoProduto, corNome: string, it: { sku: string; codigo: string; label: string; tipo: "kit" | "avulso" }, v: string) => {
    const k = keyDe(p.ref, it.sku, corNome, it.codigo);
    const q = Math.trunc(Number(String(v).replace(/[^\d]/g, "")) || 0);
    setItens((m) => {
      const n = { ...m };
      if (q > 0) n[k] = { ref: p.ref, nome: p.nome, sku: it.sku, cor: corNome, tam: it.codigo, label: it.label, tipo: it.tipo, qtd: q };
      else delete n[k];
      return n;
    });
  };
  const linhas = Object.entries(itens);
  const totalSel = linhas.reduce((s, [, it]) => s + it.qtd, 0);
  const limpar = () => { setItens({}); setObservacao(""); };

  async function aprovar() {
    if (!linhas.length) return;
    setSalvando(true);
    try {
      const body: ReposicaoItemIn[] = linhas.map(([, it]) => ({ tipo: it.tipo, ref: it.sku, cor: it.cor, tamanho: it.tam, qtd: it.qtd }));
      const r = await api.reposicaoCriar(body, observacao.trim() || undefined);
      if (r.erro) { dialog.erro("Não consegui criar a reposição.", r.erro); setSalvando(false); return; }
      dialog.sucesso(win?.modoPronto ? "Lançamento registrado." : "Reposição criada — segue pra produção interna.", r.aviso);
      setWin(null); limpar(); carregarLista();
    } catch (e) { dialog.erro("Não consegui criar a reposição.", e instanceof Error ? e.message : undefined); }
    finally { setSalvando(false); }
  }

  const kpi = useMemo(() => {
    const aguard = lista.filter((p) => p.sync === "pendente" || p.sync === "aguardando").length;
    return { aguard, total: lista.length };
  }, [lista]);

  const emBreve = (texto: string) => (
    <div className="ds-table"><div className="ds-muted" style={{ padding: "28px 16px", textAlign: "center" }}>{texto}</div></div>
  );

  // ---- SELEÇÃO (Produzir para estoque / Estoque pronto) ----
  const painelSelecao = (modoPronto: boolean) => (
    <>
      <div className="ds-toolbar">
        <div className="ds-field ds-grow"><label>Buscar produto ou código</label>
          <div className="ds-search"><IcoSearch /><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Ex.: Celine ou KT1082" /></div>
        </div>
        <div className="ds-field" style={{ width: 200 }}><label>Categoria</label>
          <select value={categoria} onChange={(e) => setCategoria(e.target.value)}>{categorias.map((c) => <option key={c} value={c}>{c}</option>)}</select>
        </div>
        <span className="ds-sp" />
        {modoPronto && <span className="ds-badge ds-tec">Não passa pela tecelagem</span>}
      </div>
      <div className="ds-table">
        <div className="ds-colh ds-dt-row ds-h" style={{ gridTemplateColumns: SEL_COLS }}><span>Código</span><span>Produto</span><span>Cores / tamanhos</span><span className="ds-r">Selecionado</span></div>
        {carregando ? <div className="ds-muted" style={{ padding: 18 }}>Carregando catálogo…</div>
          : erro ? <div className="ds-muted" style={{ padding: 18 }}>{erro}</div>
          : filtrados.length === 0 ? <div className="ds-muted" style={{ padding: 18 }}>Nenhum produto com esses filtros.</div>
          : filtrados.map((p, i) => {
            const nSel = linhas.filter(([, it]) => it.ref === p.ref).reduce((s, [, it]) => s + it.qtd, 0);
            const open = abertoRef === p.ref;
            return (
              <div key={p.ref}>
                <div className={"ds-row ds-dt-row ds-b" + (i % 2 ? " ds-alt" : "")} style={{ gridTemplateColumns: SEL_COLS, cursor: "pointer" }} onClick={() => setAbertoRef(open ? null : p.ref)}>
                  <span className="ds-ref">{p.ref}</span>
                  <span>{p.nome}</span>
                  <span className="ds-muted" style={{ fontSize: 12.5 }}>{p.cores.length} cor(es) · clique pra escolher</span>
                  <span className="ds-r ds-num" style={{ fontWeight: 700, color: nSel ? "var(--ds-teal-ink)" : "var(--ds-muted)" }}>{nSel || "—"}</span>
                </div>
                {open && (
                  <div style={{ padding: "10px 14px 14px", background: "var(--ds-raised)", borderBottom: "1px solid var(--ds-line)" }}>
                    {p.cores.length === 0 ? <div className="ds-muted" style={{ fontSize: 12.5 }}>Sem cores cadastradas no ERP pra este produto.</div> : (
                      <table className="ds-itab"><thead><tr><th>Cor</th><th>Tamanho</th><th className="ds-r">Quantidade</th></tr></thead>
                        <tbody>{p.cores.flatMap((cc) => cc.itens.map((t) => {
                          const k = keyDe(p.ref, t.sku, cc.nome, t.codigo);
                          return (<tr key={k}><td>{cc.nome}</td><td className="ds-num">{t.label || t.codigo}</td>
                            <td className="ds-r"><input className="ds-qi" inputMode="numeric" value={itens[k]?.qtd ?? ""} onChange={(e) => setQtd(p, cc.nome, t, e.target.value)} placeholder="0" style={{ width: 80, textAlign: "right" }} /></td></tr>);
                        }))}</tbody></table>
                    )}
                  </div>
                )}
              </div>
            );
          })}
      </div>
      {totalSel > 0 && (
        <div className="ds-actbar">
          <span className="ds-ai">Selecionado: <b className="ds-num">{totalSel}</b> peças · <b className="ds-num">{linhas.length}</b> linha(s)</span>
          <button className="ds-btn ds-ghost" onClick={limpar}>Limpar</button>
          <span className="ds-sp" />
          <button className="ds-btn ds-pri" onClick={() => setWin({ modoPronto, passo: "conferencia" })}><IcoArrow />{modoPronto ? "Conferir lançamento" : "Avançar"}</button>
        </div>
      )}
    </>
  );

  return (
    <>
      <div className="ds-pagehd">
        <div><div className="ds-crumb">Estoque › Reposição</div><h1 className="ds-title">Reposição de estoque</h1></div>
        <span className="ds-sp" />
        <button className="ds-btn ds-pri" onClick={() => setAba("produzir")}><IcoPlus />Nova reposição</button>
        <button className="ds-btn ds-sec" onClick={() => setAba("pronto")}><IcoBox />Lançar estoque pronto</button>
      </div>

      <div className="ds-kpis" style={{ gridTemplateColumns: "repeat(4,1fr)" }}>
        <Kpi cor="red" label="Abaixo do mínimo" valor="—" dica="depende do saldo do Syntech (R2/R3)" />
        <Kpi cor="teal" label="Em produção" valor="—" dica="reposição em fabricação" />
        <Kpi cor="amber" label="Aguardando lançamento" valor={String(kpi.aguard)} />
        <Kpi cor="blue" label="Aguardando recebimento" valor="—" dica="depois da integração (R3)" />
      </div>

      <div className="ds-syncbar">
        <span className="ds-sdot" style={{ background: "var(--ds-faint)" }} />
        <span><b>Integração Syntech</b> <span className="ds-sk">· desligada (entra na R3, depois de homologar)</span></span>
        <span className="ds-sp" />
        <button className="ds-btn ds-sm ds-sec" onClick={carregarLista}><IcoRefresh />Atualizar</button>
      </div>

      <div className="ds-tabs2">
        {([["inteligente", "Reposição inteligente"], ["produzir", "Produzir para estoque"], ["pronto", "Estoque pronto"], ["lancamento", "Aguardando lançamento"], ["historico", "Histórico"]] as [Aba, string][]).map(([a, l]) => (
          <button key={a} className={"ds-tab2" + (aba === a ? " ds-on" : "")} onClick={() => setAba(a)}>{l}</button>
        ))}
      </div>

      {aba === "produzir" ? painelSelecao(false)
        : aba === "pronto" ? painelSelecao(true)
        : aba === "historico" ? (
          <div className="ds-table">
            <div className="ds-colh ds-dt-row ds-h" style={{ gridTemplateColumns: HIST_COLS }}><span>Lote</span><span>Data</span><span className="ds-r">Peças</span><span>Compra Syntech</span><span>Situação</span></div>
            {lista.length === 0 ? <div className="ds-muted" style={{ padding: 18 }}>Nenhuma reposição ainda.</div>
              : lista.map((p, i) => (
                <div key={p.id} className={"ds-row ds-dt-row ds-b" + (i % 2 ? " ds-alt" : "")} style={{ gridTemplateColumns: HIST_COLS }}>
                  <span className="ds-ref">{p.label || p.id.slice(0, 8)}</span>
                  <span className="ds-num">{brData(p.data)}</span>
                  <span className="ds-r ds-num" style={{ fontWeight: 700 }}>{p.pecas}</span>
                  <span className="ds-ref">{p.erp_numero ? `PC ${p.erp_numero}` : "—"}</span>
                  <span><span className="ds-badge ds-lib">{p.sync || "—"}</span></span>
                </div>
              ))}
          </div>
        )
        : aba === "inteligente" ? emBreve("A reposição inteligente (mínimo / ideal / saldo) lê o saldo do Syntech — entra nas etapas R2/R3.")
        : emBreve("A central de “Aguardando lançamento” (juntar vários numa compra) é o miolo da etapa R2.")}

      {/* JANELA DE ETAPAS — Conferência → Aprovação */}
      {win && (
        <Backdrop onFechar={() => setWin(null)}>
          <div className="ds-win" style={{ position: "relative", width: "min(860px,96vw)", maxHeight: "90vh" }} onMouseDown={(e) => e.stopPropagation()}>
            <div className="ds-win-t"><IcoDoc /><span className="ds-tt">{win.modoPronto ? "Lançar estoque pronto" : "Nova reposição"}</span>
              <span className="ds-mw"><button className="ds-wc ds-cl" onClick={() => setWin(null)}><IcoClose /></button></span></div>
            <div className="ds-steps">
              <div className="ds-step ds-done"><span className="ds-stepn">1</span>Seleção</div>
              <div className={"ds-step" + (win.passo === "conferencia" ? " ds-on" : " ds-done")}><span className="ds-stepn">2</span>Conferência</div>
              <div className={"ds-step" + (win.passo === "aprovacao" ? " ds-on" : "")}><span className="ds-stepn">3</span>Aprovação</div>
            </div>
            <div className="ds-win-body" style={{ minHeight: 300 }}>
              {win.passo === "conferencia" ? (
                <table className="ds-itab"><thead><tr><th>Código</th><th>Produto</th><th>Cor</th><th>Tamanho</th><th className="ds-r">Qtd</th></tr></thead>
                  <tbody>{linhas.map(([k, it]) => (<tr key={k}><td className="ds-ref">{it.sku}</td><td>{it.nome}</td><td>{it.cor}</td><td className="ds-num">{it.label || it.tam}</td><td className="ds-r ds-num" style={{ fontWeight: 700 }}>{it.qtd}</td></tr>))}</tbody>
                </table>
              ) : (
                <>
                  <div className="ds-seclab">Aprovação</div>
                  <div className="ds-fgrid ds-c3" style={{ marginBottom: 14 }}>
                    <div className="ds-field ds-ro"><label>Itens</label><input readOnly value={`${linhas.length} linha(s)`} /></div>
                    <div className="ds-field ds-ro"><label>Total</label><input readOnly value={`${totalSel} peças`} /></div>
                    <div className="ds-field ds-ro"><label>Destino</label><input readOnly value={win.modoPronto ? "Aguardando lançamento" : "Produção interna (PCP)"} /></div>
                  </div>
                  <div className="ds-field"><label>Observação (opcional)</label><input value={observacao} onChange={(e) => setObservacao(e.target.value)} placeholder="Ex.: reposição coleção verão" /></div>
                  <div className="ds-muted" style={{ fontSize: 12.5, marginTop: 10 }}>Só é criado quando você clica em <b>{win.modoPronto ? "Aprovar lançamento" : "Aprovar reposição"}</b>. Fechar ou cancelar não cria nada e não mexe no estoque. (Integração Syntech desligada.)</div>
                </>
              )}
            </div>
            <div className="ds-win-foot">
              <button className="ds-btn ds-sm ds-sec" onClick={() => setWin(null)}>Cancelar</button>
              <span className="ds-sp" />
              {win.passo === "aprovacao" && <button className="ds-btn ds-sm ds-out" disabled={salvando} onClick={() => setWin({ ...win, passo: "conferencia" })}>Voltar</button>}
              {win.passo === "conferencia"
                ? <button className="ds-btn ds-sm ds-pri" onClick={() => setWin({ ...win, passo: "aprovacao" })}><IcoArrow />Avançar</button>
                : <button className="ds-btn ds-sm ds-pri" disabled={salvando} onClick={aprovar}><IcoCheck />{win.modoPronto ? "Aprovar lançamento" : "Aprovar reposição"}</button>}
            </div>
          </div>
        </Backdrop>
      )}
    </>
  );
}

const SEL_COLS = "120px minmax(180px,1.4fr) minmax(220px,2fr) 120px";
const HIST_COLS = "minmax(140px,1fr) 120px 90px 140px 180px";

function Kpi({ cor, label, valor, dica }: { cor: "red" | "teal" | "amber" | "blue"; label: string; valor: string; dica?: string }) {
  const map = { red: ["#fde8e8", "#b91c1c"], teal: ["var(--ds-teal-soft)", "var(--ds-teal-ink)"], amber: ["var(--ds-amber-soft)", "var(--ds-amber)"], blue: ["#e7eefb", "var(--ds-blue)"] } as const;
  const [bg, fg] = map[cor];
  return (
    <div className="ds-kpi" title={dica || ""}>
      <span className="ds-ic" style={{ background: bg, color: fg, width: 42, height: 42, borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center" }}><IcoBox s={20} /></span>
      <span style={{ display: "flex", flexDirection: "column", gap: 4 }}><span className="ds-kl">{label}</span><span className="ds-kn" style={{ color: fg }}>{valor}</span></span>
    </div>
  );
}

function Backdrop({ children, onFechar }: { children: ReactNode; onFechar: () => void }) {
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 80, display: "flex", alignItems: "center", justifyContent: "center", padding: "24px 16px", background: "rgba(23,37,63,.20)" }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>{children}</div>
  );
}

const IcoSearch = () => <svg width={16} height={16} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>;
const IcoPlus = () => <svg width={15} height={15} fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg>;
const IcoBox = (p: { s?: number }) => <svg width={p.s || 15} height={p.s || 15} fill="none" stroke="currentColor" strokeWidth={1.7} viewBox="0 0 24 24"><path d="M21 16V8a2 2 0 0 0-1-1.7l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.7l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><path d="M3.3 7 12 12l8.7-5M12 22V12" /></svg>;
const IcoRefresh = () => <svg width={14} height={14} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-2.6-6.4M21 4v5h-5" /></svg>;
const IcoArrow = () => <svg width={14} height={14} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6" /></svg>;
const IcoCheck = () => <svg width={15} height={15} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5" /></svg>;
const IcoClose = () => <svg width={14} height={14} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18" /></svg>;
const IcoDoc = () => <svg width={16} height={16} fill="none" stroke="#9fb0cc" strokeWidth={1.7} viewBox="0 0 24 24"><path d="M7 3h7l5 5v13H7z" /><path d="M14 3v5h5" /></svg>;
