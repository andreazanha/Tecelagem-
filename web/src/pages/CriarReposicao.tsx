import { useEffect, useMemo, useState } from "react";
import { api, type ReposicaoProduto, type ReposicaoItemIn, type ReposicaoPedido } from "../api";

// ─────────────────────────────────────────────────────────────────────────────
// CRIAR REPOSIÇÃO (manual) — a Big monta um pedido pra REPOR o próprio estoque.
// Só produtos de ESTOQUE (códigos KT e ED). Escolhe o produto pelo NOME e, dentro,
// aparece a gradezinha com TODAS as cores e TODOS os tamanhos pra digitar as
// quantidades de uma vez. KIT = coluna única (por kit). ED = cor × tamanho.
// Enquanto o envio ao Syntech estiver DESLIGADO, a reposição fica só aqui.
// ─────────────────────────────────────────────────────────────────────────────

type Linha = ReposicaoItemIn & { nome: string };

const moeda = (n: number) => "R$ " + (Number(n) || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const chave = (ref: string, cor: string, tam: string) => `${ref}||${cor}||${tam}`;

export function CriarReposicao() {
  const [produtos, setProdutos] = useState<ReposicaoProduto[]>([]);
  const [categorias, setCategorias] = useState<string[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erroCarga, setErroCarga] = useState("");
  const [carrinho, setCarrinho] = useState<Linha[]>([]);
  const [observacao, setObservacao] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string; detalhe?: string[] } | null>(null);
  const [lista, setLista] = useState<ReposicaoPedido[]>([]);
  const [syntechLigado, setSyntechLigado] = useState(false);

  const [categoria, setCategoria] = useState("");
  const [busca, setBusca] = useState("");
  const [ref, setRef] = useState("");
  // Quantidades da grade do produto aberto: chave cor||tam → qtd (texto).
  const [grade, setGrade] = useState<Record<string, string>>({});

  const carregarLista = () => api.reposicaoLista().then((r) => { setLista(r.lista || []); setSyntechLigado(!!r.syntech_ligado); }).catch(() => {});

  useEffect(() => {
    api.reposicaoCatalogo().then((r) => {
      setProdutos(r.produtos || []); setCategorias(r.categorias || []);
      setCategoria((r.categorias || [])[0] || ""); setCarregando(false);
    }).catch(() => { setErroCarga("Não consegui carregar o catálogo do ERP."); setCarregando(false); });
    carregarLista();
  }, []);

  const emoji = (cat: string) => (cat === "Edição Limitada" ? "✨" : cat === "Pronta Entrega" ? "📦" : "🏷️");
  const contaCat = (cat: string) => produtos.filter((p) => p.categoria === cat).length;

  const filtrados = useMemo(() => {
    const q = busca.trim().toLowerCase();
    const base = produtos.filter((p) => p.categoria === categoria);
    return q ? base.filter((p) => p.nome.toLowerCase().includes(q) || p.ref.toLowerCase().includes(q)) : base;
  }, [produtos, categoria, busca]);

  const sel = useMemo(() => produtos.find((p) => p.ref === ref) || null, [produtos, ref]);
  const temTamanhoReal = !!sel && sel.tipo === "avulso" && !(sel.tamanhos.length === 1 && (sel.tamanhos[0].medida === "Único" || sel.tamanhos[0].medida === "Kit"));

  const setCel = (cor: string, tam: string, v: string) =>
    setGrade((g) => ({ ...g, [chave(sel?.ref || "", cor, tam)]: v.replace(/[^\d]/g, "") }));

  const adicionar = () => {
    if (!sel) return;
    const novas: Linha[] = [];
    for (const cc of sel.cores) {
      for (const t of sel.tamanhos) {
        const q = Math.trunc(Number(grade[chave(sel.ref, cc.nome, t.codigo)]) || 0);
        if (q > 0) {
          const nome = sel.tipo === "kit" ? sel.nome : `${sel.nome}${temTamanhoReal ? " · " + (t.medida || t.codigo) : ""}`;
          novas.push({ tipo: sel.tipo, ref: sel.ref, cor: cc.nome, tamanho: sel.tipo === "avulso" ? t.codigo : undefined, qtd: q, nome });
        }
      }
    }
    if (!novas.length) return;
    setCarrinho((c) => {
      // junta com linhas iguais (mesmo ref+cor+tam) somando a quantidade
      const map = new Map<string, Linha>();
      for (const l of [...c, ...novas]) {
        const k = chave(l.ref, l.cor, l.tamanho || "");
        const ex = map.get(k);
        if (ex) ex.qtd += l.qtd; else map.set(k, { ...l });
      }
      return [...map.values()];
    });
    setGrade({}); setRef(""); setBusca("");
  };

  const removerLinha = (i: number) => setCarrinho((c) => c.filter((_, idx) => idx !== i));
  const totalPecas = carrinho.reduce((s, l) => s + l.qtd, 0);

  const criar = async () => {
    if (!carrinho.length || salvando) return;
    setSalvando(true); setMsg(null);
    try {
      const itens: ReposicaoItemIn[] = carrinho.map((l) => ({ tipo: l.tipo, ref: l.ref, cor: l.cor, tamanho: l.tamanho, qtd: l.qtd }));
      const r = await api.reposicaoCriar(itens, observacao.trim() || undefined);
      if (r.ok) {
        setMsg({ tipo: "ok", texto: r.aviso || "Reposição criada." });
        setCarrinho([]); setObservacao("");
        carregarLista();
      } else {
        setMsg({ tipo: "erro", texto: r.msg || r.erro || "Não consegui criar.", detalhe: r.detalhe });
      }
    } catch {
      setMsg({ tipo: "erro", texto: "Erro de conexão ao criar a reposição." });
    } finally { setSalvando(false); }
  };

  const cancelar = async (id: string) => {
    if (!confirm("Cancelar essa reposição? (só dá pra cancelar o que ainda não foi enviado ao Syntech)")) return;
    const r = await api.reposicaoCancelar(id);
    if (r.ok) carregarLista(); else alert(r.msg || r.erro || "Não consegui cancelar.");
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Criar reposição</h1>
          <div className="breadcrumb">Estoque › Repor estoque da fábrica</div>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 12, background: syntechLigado ? "#ecfdf5" : "#fffbeb", borderColor: syntechLigado ? "#a7f3d0" : "#fde68a" }}>
        {syntechLigado
          ? <span>✅ <b>Envio ao Syntech LIGADO.</b> A reposição criada aqui vai para o Syntech na próxima rodada da ponte (como pedido da própria Big Tricot).</span>
          : <span>🟡 <b>Envio ao Syntech DESLIGADO</b> (modo de teste). A reposição é criada só aqui no sistema pra você conferir. Quando quiser começar a mandar pro Syntech de verdade, me avise.</span>}
      </div>

      {carregando && <div className="card">Carregando o catálogo…</div>}
      {erroCarga && <div className="card" style={{ color: "#b91c1c" }}>{erroCarga}</div>}

      {!carregando && !erroCarga && (
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,380px)", gap: 14, alignItems: "start" }}>
          {/* ESQUERDA: categoria → produto → grade */}
          <div className="card">
            <label style={{ fontSize: 13, fontWeight: 600, display: "block", marginBottom: 8 }}>1) Categoria</label>
            <div className="row-gap" style={{ gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
              {categorias.map((cat) => (
                <button key={cat} className={"btn " + (categoria === cat ? "btn-primary" : "btn-soft")}
                  onClick={() => { setCategoria(cat); setRef(""); setGrade({}); setBusca(""); }}>
                  {emoji(cat)} {cat} ({contaCat(cat)})
                </button>
              ))}
            </div>

            <label style={{ fontSize: 13, fontWeight: 600 }}>2) Produto · {filtrados.length} em {categoria || "—"}</label>
            <input placeholder="Buscar pelo nome do produto…" value={busca} onChange={(e) => setBusca(e.target.value)} style={{ ...inp, width: "100%", margin: "8px 0" }} />
            <select value={ref} onChange={(e) => { setRef(e.target.value); setGrade({}); }} style={{ ...inp, width: "100%" }} size={1}>
              <option value="">— selecione o produto —</option>
              {filtrados.map((p) => <option key={p.ref} value={p.ref}>{p.nome} ({p.ref})</option>)}
            </select>

            {sel && (
              <div style={{ marginTop: 14 }}>
                <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 2 }}>{sel.nome}</div>
                <div style={{ fontSize: 12, color: "#64748b", marginBottom: 10 }}>
                  {sel.tipo === "kit" ? "🎁 Kit — escolha quantos kits de cada cor" : "🧶 Almofada/Capa — quantidade por cor e tamanho"}
                </div>
                {!sel.cores.length && <div style={{ color: "#b45309", fontSize: 13 }}>Esse produto não tem cores cadastradas no ERP.</div>}
                {sel.cores.length > 0 && (
                  <div style={{ overflowX: "auto" }}>
                    <table style={{ borderCollapse: "collapse", fontSize: 13 }}>
                      <thead>
                        <tr>
                          <th style={{ ...th, textAlign: "left", position: "sticky", left: 0, background: "var(--card,#fff)" }}>Cor</th>
                          {sel.tamanhos.map((t) => <th key={t.codigo} style={th}>{temTamanhoReal ? (t.medida || t.codigo) : "Qtd"}</th>)}
                        </tr>
                      </thead>
                      <tbody>
                        {sel.cores.map((cc) => (
                          <tr key={cc.nome}>
                            <td style={{ ...td, textAlign: "left", fontWeight: 600, position: "sticky", left: 0, background: "var(--card,#fff)" }}>{cc.nome}</td>
                            {sel.tamanhos.map((t) => (
                              <td key={t.codigo} style={td}>
                                <input value={grade[chave(sel.ref, cc.nome, t.codigo)] || ""} inputMode="numeric"
                                  onChange={(e) => setCel(cc.nome, t.codigo, e.target.value)}
                                  style={{ width: 52, padding: "5px 4px", textAlign: "center", border: "1px solid var(--line,#e2e8f0)", borderRadius: 6, fontSize: 13, background: "var(--card,#fff)", color: "inherit" }} />
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <button className="btn btn-primary" onClick={adicionar} style={{ marginTop: 12 }}>+ Adicionar ao pedido</button>
              </div>
            )}
          </div>

          {/* DIREITA: carrinho da reposição */}
          <div className="card">
            <h2 style={{ marginTop: 0, fontSize: 16 }}>Itens da reposição</h2>
            {!carrinho.length && <div style={{ color: "#64748b", fontSize: 14 }}>Nenhum item ainda. Escolha um produto e preencha as quantidades.</div>}
            {carrinho.map((l, i) => (
              <div key={i} className="row-gap" style={{ justifyContent: "space-between", alignItems: "center", padding: "8px 0", borderBottom: "1px solid var(--line,#e2e8f0)" }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>{l.tipo === "kit" ? "🎁 " : "🧶 "}{l.nome}</div>
                  <div style={{ fontSize: 12, color: "#64748b" }}>{l.cor}{l.tamanho && l.tipo === "avulso" ? " · " + l.tamanho : ""} · {l.ref}</div>
                </div>
                <div className="row-gap" style={{ gap: 8, alignItems: "center" }}>
                  <b style={{ fontSize: 15 }}>{l.qtd}×</b>
                  <button className="btn btn-soft" style={{ padding: "3px 9px" }} onClick={() => removerLinha(i)}>✕</button>
                </div>
              </div>
            ))}
            {carrinho.length > 0 && (
              <div style={{ marginTop: 10, fontSize: 14 }}><b>{carrinho.length}</b> linha(s) · <b>{totalPecas}</b> peça(s)</div>
            )}

            <label style={{ fontSize: 13, fontWeight: 600, display: "block", marginTop: 14 }}>Observação (opcional)</label>
            <textarea value={observacao} onChange={(e) => setObservacao(e.target.value)} rows={2} placeholder="ex.: repor pronta-entrega da feira" style={{ ...inp, width: "100%", resize: "vertical" }} />

            <button className="btn btn-primary" disabled={!carrinho.length || salvando} onClick={criar} style={{ width: "100%", marginTop: 12, padding: "10px 0", fontSize: 15 }}>
              {salvando ? "Criando…" : "✅ Criar reposição"}
            </button>

            {msg && (
              <div style={{ marginTop: 12, padding: "10px 12px", borderRadius: 8, fontSize: 14, background: msg.tipo === "ok" ? "#ecfdf5" : "#fef2f2", color: msg.tipo === "ok" ? "#065f46" : "#b91c1c", border: "1px solid " + (msg.tipo === "ok" ? "#a7f3d0" : "#fecaca") }}>
                {msg.texto}
                {msg.detalhe && msg.detalhe.length > 0 && <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>{msg.detalhe.map((d, i) => <li key={i}>{d}</li>)}</ul>}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="card" style={{ marginTop: 16 }}>
        <h2 style={{ marginTop: 0, fontSize: 16 }}>Reposições criadas</h2>
        {!lista.length && <div style={{ color: "#64748b", fontSize: 14 }}>Nenhuma reposição ainda.</div>}
        {lista.map((p) => (
          <div key={p.id} style={{ padding: "10px 0", borderBottom: "1px solid var(--line,#e2e8f0)" }}>
            <div className="row-gap" style={{ justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <span style={{ fontWeight: 600 }}>{p.pecas} peça(s)</span>
                <span style={{ marginLeft: 10, fontSize: 12, padding: "2px 8px", borderRadius: 999, background: p.sync === "enviado" ? "#dbeafe" : p.sync === "cancelado" ? "#f1f5f9" : p.sync === "erro" ? "#fee2e2" : "#fef9c3", color: "#334155" }}>{p.label}</span>
                {p.observacao && <span style={{ marginLeft: 10, fontSize: 12, color: "#64748b" }}>“{p.observacao}”</span>}
              </div>
              {p.sync !== "enviado" && p.sync !== "cancelado" && (
                <button className="btn btn-soft" style={{ padding: "3px 10px", fontSize: 12 }} onClick={() => cancelar(p.id)}>Cancelar</button>
              )}
            </div>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 4 }}>
              {p.itens.map((it, i) => <span key={i}>{i > 0 ? " · " : ""}{it.qtd}× {it.produto} {it.cor}{it.tamanho ? " " + it.tamanho : ""}</span>)}
            </div>
            {p.erro && <div style={{ fontSize: 12, color: "#b91c1c", marginTop: 4 }}>Erro: {p.erro}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}

const inp: React.CSSProperties = { padding: "8px 10px", border: "1px solid var(--line,#e2e8f0)", borderRadius: 8, fontSize: 14, background: "var(--card,#fff)", color: "inherit" };
const th: React.CSSProperties = { padding: "6px 8px", textAlign: "center", fontSize: 12, color: "#475569", borderBottom: "2px solid var(--line,#e2e8f0)", whiteSpace: "nowrap" };
const td: React.CSSProperties = { padding: "4px 6px", textAlign: "center", borderBottom: "1px solid var(--line,#f1f5f9)" };
