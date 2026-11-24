import { useEffect, useMemo, useState } from "react";
import { api, type ReposicaoProduto, type ReposicaoItemIn, type ReposicaoPedido } from "../api";

// ─────────────────────────────────────────────────────────────────────────────
// CRIAR REPOSIÇÃO (manual) — a Big monta um pedido pra REPOR o próprio estoque.
// Só produtos de ESTOQUE (KT/ED). Categoria → produto → grade cor × tamanho.
//   • Edição Limitada = códigos ED (por cor × tamanho).
//   • Pronta Entrega  = kits KT (por kit, coluna única).
// Esta tela é SÓ visual; a lógica/validações/Syntech continuam idênticas.
// ─────────────────────────────────────────────────────────────────────────────

type Linha = ReposicaoItemIn & { nome: string; kitOrigem?: boolean };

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
  const [grade, setGrade] = useState<Record<string, string>>({});
  const [corAberta, setCorAberta] = useState("");   // sanfona: uma cor aberta por vez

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

  const setCel = (sku: string, cor: string, tam: string, v: string) =>
    setGrade((g) => ({ ...g, [chave(sku, cor, tam)]: v.replace(/[^\d]/g, "") }));

  const adicionar = () => {
    if (!sel) return;
    const novas: Linha[] = [];
    for (const cc of sel.cores) {
      for (const t of cc.itens) {
        const q = Math.trunc(Number(grade[chave(t.sku, cc.nome, t.codigo)]) || 0);
        if (q > 0) {
          const nome = `${sel.nome}${t.label && t.label !== "Único" ? " · " + t.label : ""}`;
          novas.push({ tipo: t.tipo, ref: t.sku, cor: cc.nome, tamanho: t.codigo, qtd: q, nome, kitOrigem: t.tipo === "kit" });
        }
      }
    }
    if (!novas.length) return;
    setCarrinho((c) => {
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
  const mudarQtd = (i: number, delta: number) => setCarrinho((c) => c.map((l, idx) => idx === i ? { ...l, qtd: Math.max(1, l.qtd + delta) } : l));
  const setQtd = (i: number, v: string) => setCarrinho((c) => c.map((l, idx) => idx === i ? { ...l, qtd: Math.max(1, Math.trunc(Number(v.replace(/[^\d]/g, "")) || 1)) } : l));
  const totalPecas = carrinho.reduce((s, l) => s + l.qtd, 0);
  const totalRefs = new Set(carrinho.map((l) => l.ref)).size;
  const preenchidos = sel ? sel.cores.reduce((s, cc) => s + cc.itens.reduce((ss, t) => ss + (Number(grade[chave(t.sku, cc.nome, t.codigo)]) > 0 ? 1 : 0), 0), 0) : 0;

  const criar = async () => {
    if (!carrinho.length || salvando) return;
    setSalvando(true); setMsg(null);
    try {
      const itens: ReposicaoItemIn[] = carrinho.map((l) => ({ tipo: l.tipo, ref: l.ref, cor: l.cor, tamanho: l.tamanho, qtd: l.qtd }));
      const r = await api.reposicaoCriar(itens, observacao.trim() || undefined);
      if (r.ok) { setMsg({ tipo: "ok", texto: r.aviso || "Reposição criada." }); setCarrinho([]); setObservacao(""); carregarLista(); }
      else setMsg({ tipo: "erro", texto: r.msg || r.erro || "Não consegui criar.", detalhe: r.detalhe });
    } catch { setMsg({ tipo: "erro", texto: "Erro de conexão ao criar a reposição." }); }
    finally { setSalvando(false); }
  };

  const cancelar = async (id: string) => {
    if (!confirm("Cancelar essa reposição? (só dá pra cancelar o que ainda não foi enviado ao Syntech)")) return;
    const r = await api.reposicaoCancelar(id);
    if (r.ok) carregarLista(); else alert(r.msg || r.erro || "Não consegui cancelar.");
  };

  const dataBr = (s: string) => { try { return new Date(s.replace(" ", "T") + (s.includes("Z") ? "" : "Z")).toLocaleString("pt-BR").slice(0, 17); } catch { return s; } };

  return (
    <div className="rp">
      <style>{CSS}</style>

      <div className="page-head"><div>
        <h1>Criar reposição</h1>
        <div className="breadcrumb">Estoque › Repor estoque da fábrica</div>
      </div></div>

      <div className={"rp-alert " + (syntechLigado ? "rp-alert--on" : "rp-alert--off")}>
        <span className="rp-alert-ic">{syntechLigado ? "✅" : "🟡"}</span>
        {syntechLigado
          ? <span><b>Envio ao Syntech ligado.</b> A reposição criada aqui vai para o Syntech na próxima rodada da ponte.</span>
          : <span><b>Envio ao Syntech desligado</b> (modo de teste). A reposição fica só aqui pra você conferir — quando quiser ligar, me avise.</span>}
      </div>

      {carregando && <div className="rp-card rp-pad rp-muted">Carregando o catálogo…</div>}
      {erroCarga && <div className="rp-card rp-pad" style={{ color: "#b91c1c" }}>{erroCarga}</div>}

      {!carregando && !erroCarga && (
        <div className="rp-main">
          {/* ESQUERDA */}
          <section className="rp-card rp-pad">
            <div className="rp-sec">
              <div className="rp-step">1 · Categoria</div>
              <div className="rp-cats">
                {categorias.map((cat) => (
                  <button key={cat} className={"rp-cat" + (categoria === cat ? " on" : "")}
                    onClick={() => { setCategoria(cat); setRef(""); setGrade({}); setBusca(""); }}>
                    <span className="rp-cat-emoji">{emoji(cat)}</span>
                    <span className="rp-cat-txt"><span className="rp-cat-nome">{cat}</span><span className="rp-cat-cont">{contaCat(cat)} produtos</span></span>
                  </button>
                ))}
              </div>
            </div>

            <div className="rp-sec">
              <div className="rp-step">2 · Produto <span className="rp-step-dim">· {filtrados.length} em {categoria || "—"}</span></div>
              <div className="rp-field">
                <input className="rp-input" placeholder="🔎 Buscar pelo nome do produto…" value={busca} onChange={(e) => setBusca(e.target.value)} />
                <div className="rp-prodlist">
                  {filtrados.map((p) => (
                    <button key={p.ref} className={"rp-prodrow" + (ref === p.ref ? " on" : "")}
                      onClick={() => { const novo = ref === p.ref ? "" : p.ref; setRef(novo); setGrade({}); const prod = produtos.find((x) => x.ref === novo); setCorAberta(prod?.cores[0]?.nome || ""); }}>
                      <span className="rp-prodrow-nome">{p.nome}</span>
                      <span className="rp-prodrow-ref">{p.ref}</span>
                    </button>
                  ))}
                  {!filtrados.length && <div className="rp-prodlist-empty">Nenhum produto encontrado{busca ? ` para “${busca}”` : ""}.</div>}
                </div>
              </div>
            </div>

            {sel && (
              <div className="rp-sec">
                <div className="rp-prod-hd">
                  <div className="rp-step" style={{ margin: 0 }}>3 · Escolha a cor e o que repor</div>
                  <span className="rp-badge">{sel.tipo === "kit" ? "🎁 Kit inteiro (vai desmembrado) ou capa avulsa" : "🧶 Peça avulsa"}</span>
                </div>
                <div className="rp-prod-nome">{sel.nome} <span className="rp-prod-ref">{sel.ref}</span></div>
                {!sel.cores.length && <div className="rp-aviso">Esse produto não tem cores cadastradas no ERP.</div>}

                <div className="rp-acc">
                  {sel.cores.map((cc) => {
                    const aberta = corAberta === cc.nome;
                    const naCor = cc.itens.reduce((s, t) => s + (Number(grade[chave(t.sku, cc.nome, t.codigo)]) > 0 ? 1 : 0), 0);
                    return (
                      <div key={cc.nome} className={"rp-acc-item" + (aberta ? " on" : "")}>
                        <button className="rp-acc-hd" onClick={() => setCorAberta(aberta ? "" : cc.nome)}>
                          <span className="rp-acc-caret">{aberta ? "▾" : "▸"}</span>
                          <span className="rp-acc-cor">{cc.nome}</span>
                          <span className="rp-acc-meta">{cc.itens.length} opç{cc.itens.length === 1 ? "ão" : "ões"}</span>
                          {naCor > 0 && <span className="rp-acc-badge">{naCor} marcada{naCor === 1 ? "" : "s"}</span>}
                        </button>
                        {aberta && (
                          <div className="rp-acc-body">
                            {cc.itens.map((t) => (
                              <div key={t.sku + "|" + t.codigo} className="rp-opt">
                                <span className="rp-opt-ic">{t.tipo === "kit" ? "🎁" : "🧶"}</span>
                                <div className="rp-opt-info">
                                  <div className="rp-opt-nome">{t.label}{t.tipo === "kit" && <span className="rp-opt-tag">kit</span>}</div>
                                  {t.sub && <div className="rp-opt-sub">{t.sub}</div>}
                                </div>
                                <span className="rp-opt-sku">{t.sku}</span>
                                <span className={"rp-opt-disp" + (t.saldo === 0 ? " zero" : "")}><b>{t.saldo == null ? "—" : t.saldo}</b><small>disp.</small></span>
                                <input className="rp-qty" inputMode="numeric" placeholder="0"
                                  value={grade[chave(t.sku, cc.nome, t.codigo)] || ""}
                                  onChange={(e) => setCel(t.sku, cc.nome, t.codigo, e.target.value)} />
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                <button className="btn btn-primary rp-add" disabled={!preenchidos} onClick={adicionar}>
                  + Adicionar ao pedido{preenchidos ? ` (${preenchidos})` : ""}
                </button>
              </div>
            )}
          </section>

          {/* DIREITA — painel fixo (sticky): cabeçalho + lista rolável + rodapé fixo */}
          <aside className="rp-right">
            <div className="rp-right-card rp-card">
              <div className="rp-right-hd">
                <span className="rp-right-ttl">Itens da reposição</span>
                {carrinho.length > 0 && <span className="rp-pill">{totalPecas} peça(s)</span>}
              </div>

              <div className="rp-right-scroll">
                {!carrinho.length && <div className="rp-empty">Nenhum item ainda.<br />Escolha um produto e preencha as quantidades.</div>}
                {carrinho.map((l, i) => (
                  <div key={i} className="rp-item">
                    <div className="rp-item-info">
                      <div className="rp-item-nome">{l.kitOrigem ? "🎁 " : "🧶 "}{l.nome}</div>
                      <div className="rp-item-sub">{l.cor} · {l.ref}</div>
                    </div>
                    <div className="rp-item-acts">
                      <div className="rp-stepper">
                        <button onClick={() => mudarQtd(i, -1)} aria-label="menos">−</button>
                        <input value={l.qtd} inputMode="numeric" onChange={(e) => setQtd(i, e.target.value)} />
                        <button onClick={() => mudarQtd(i, 1)} aria-label="mais">+</button>
                      </div>
                      <button className="rp-x" onClick={() => removerLinha(i)} aria-label="remover">✕</button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="rp-right-foot">
                <div className="rp-field">
                  <div className="rp-step" style={{ margin: 0 }}>Observação <span className="rp-step-dim">(opcional)</span></div>
                  <textarea className="rp-input rp-area" value={observacao} onChange={(e) => setObservacao(e.target.value)} rows={2} placeholder="ex.: repor pronta-entrega da feira" />
                </div>
                <div className="rp-total">
                  <span>{totalRefs} referência(s)</span>
                  <span>{totalPecas} peça(s)</span>
                </div>
                <button className="btn btn-primary rp-criar" disabled={!carrinho.length || salvando} onClick={criar}>
                  {salvando ? "Criando…" : "✅ Criar reposição"}
                </button>
                {msg && (
                  <div className={"rp-msg " + (msg.tipo === "ok" ? "rp-msg--ok" : "rp-msg--erro")}>
                    {msg.texto}
                    {msg.detalhe && msg.detalhe.length > 0 && <ul>{msg.detalhe.map((d, i) => <li key={i}>{d}</li>)}</ul>}
                  </div>
                )}
              </div>
            </div>
          </aside>
        </div>
      )}

      <section className="rp-card rp-pad rp-hist">
        <div className="rp-right-hd"><span className="rp-right-ttl">Reposições criadas</span></div>
        {!lista.length && <div className="rp-empty rp-empty--sm">Nenhuma reposição criada ainda.</div>}
        {lista.map((p) => (
          <div key={p.id} className="rp-hrow">
            <div className="rp-hrow-top">
              <span className="rp-hrow-pecas">{p.pecas} peça(s)</span>
              <span className={"rp-tag rp-tag--" + p.sync}>{p.label}</span>
              {p.observacao && <span className="rp-hrow-obs">“{p.observacao}”</span>}
              <span className="rp-hrow-data">{dataBr(p.data)}</span>
              <span className="rp-hrow-sp" />
              {p.sync !== "enviado" && p.sync !== "cancelado" && (
                <button className="rp-hrow-cancel" onClick={() => cancelar(p.id)}>Cancelar</button>
              )}
            </div>
            <div className="rp-hrow-itens">
              {p.itens.map((it, i) => <span key={i} className="rp-hrow-item">{it.qtd}× {it.produto} {it.cor}{it.tamanho ? " " + it.tamanho : ""}</span>)}
            </div>
            {p.erro && <div className="rp-hrow-erro">Erro: {p.erro}</div>}
          </div>
        ))}
      </section>
    </div>
  );
}

const CSS = `
.rp{ --b1:#4f46e5; --b2:#7c3aed; }
.rp-card{ background:#fff; border:1px solid var(--line); border-radius:16px; box-shadow:0 2px 6px #0f172a10; }
.rp-pad{ padding:18px 20px; }
.rp-muted{ color:var(--muted); font-size:14px; }

.rp-alert{ display:flex; gap:10px; align-items:flex-start; padding:11px 15px; border-radius:12px; font-size:13.5px; line-height:1.45; margin-bottom:16px; border:1px solid transparent; }
.rp-alert-ic{ flex:0 0 auto; font-size:15px; line-height:1.3; }
.rp-alert b{ font-weight:800; }
.rp-alert--off{ background:#fffbeb; border-color:#fde68a; color:#854d0e; }
.rp-alert--on{ background:#ecfdf5; border-color:#a7f3d0; color:#065f46; }

.rp-main{ display:grid; grid-template-columns:minmax(0,1.9fr) minmax(0,1fr); gap:18px; align-items:start; }
@media (max-width:980px){ .rp-main{ grid-template-columns:1fr; } }

.rp-sec + .rp-sec{ margin-top:18px; padding-top:18px; border-top:1px solid var(--line); }
.rp-step{ font-size:12px; font-weight:800; letter-spacing:.35px; color:#475569; text-transform:uppercase; margin:0 0 10px; }
.rp-step-dim{ color:var(--muted); font-weight:700; text-transform:none; letter-spacing:0; }

.rp-cats{ display:flex; gap:10px; flex-wrap:wrap; }
.rp-cat{ flex:1 1 170px; min-width:150px; display:flex; align-items:center; gap:11px; padding:12px 14px; border-radius:12px; border:1.5px solid var(--line); background:#fff; cursor:pointer; text-align:left; transition:.12s ease; color:inherit; }
.rp-cat:hover{ border-color:#c7d2fe; background:#fafaff; }
.rp-cat.on{ border-color:transparent; background:linear-gradient(100deg,var(--b1),var(--b2)); color:#fff; box-shadow:0 7px 18px #4f46e538; }
.rp-cat-emoji{ font-size:21px; flex:0 0 auto; }
.rp-cat-txt{ display:flex; flex-direction:column; min-width:0; }
.rp-cat-nome{ font-weight:800; font-size:14px; line-height:1.2; }
.rp-cat-cont{ font-size:11.5px; opacity:.82; }

.rp-field{ display:flex; flex-direction:column; gap:8px; }
.rp-input,.rp-select{ width:100%; padding:10px 12px; border:1px solid #d7dbe4; border-radius:10px; font-size:14px; background:#fff; color:var(--ink); font-family:inherit; }
.rp-input:focus,.rp-select:focus{ outline:none; border-color:var(--b1); box-shadow:0 0 0 3px #6366f126; }
.rp-area{ resize:vertical; min-height:42px; line-height:1.4; }

/* Lista de produtos (sem dropdown nativo gigante): rola internamente, clica pra escolher. */
.rp-prodlist{ max-height:300px; overflow-y:auto; border:1px solid var(--line); border-radius:12px; background:#fff; }
.rp-prodrow{ display:flex; align-items:center; justify-content:space-between; gap:10px; width:100%; text-align:left; padding:10px 13px; border:none; border-bottom:1px solid #f4f5f8; background:#fff; color:var(--ink); cursor:pointer; font-family:inherit; }
.rp-prodrow:last-child{ border-bottom:none; }
.rp-prodrow:hover{ background:#f8fafc; }
.rp-prodrow.on{ background:linear-gradient(100deg,var(--b1),var(--b2)); color:#fff; }
.rp-prodrow-nome{ font-weight:700; font-size:14px; }
.rp-prodrow-ref{ font-size:12px; font-weight:700; color:var(--muted); background:#f1f5f9; padding:2px 8px; border-radius:6px; white-space:nowrap; }
.rp-prodrow.on .rp-prodrow-ref{ background:rgba(255,255,255,.22); color:#fff; }
.rp-prodlist-empty{ padding:16px 13px; color:var(--muted); font-size:13.5px; }

.rp-prod-hd{ display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; }
.rp-prod-nome{ font-weight:800; font-size:17px; margin:2px 0 12px; color:var(--ink); display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.rp-prod-ref{ font-size:12px; font-weight:700; color:var(--muted); background:#f1f5f9; padding:2px 9px; border-radius:7px; }
.rp-badge{ font-size:11.5px; font-weight:800; padding:4px 10px; border-radius:999px; background:#eef2ff; color:#4338ca; white-space:nowrap; }
.rp-aviso{ color:#92400e; background:#fffbeb; border:1px solid #fde68a; border-radius:10px; padding:9px 12px; font-size:13px; }

/* Sanfona por cor: clica numa cor → abre as opções (kits + capa). Uma cor aberta por vez. */
.rp-acc{ display:flex; flex-direction:column; gap:8px; }
.rp-acc-item{ border:1px solid var(--line); border-radius:12px; background:#fff; overflow:hidden; transition:.12s ease; }
.rp-acc-item.on{ border-color:#c7d2fe; box-shadow:0 5px 16px #4f46e514; }
.rp-acc-hd{ display:flex; align-items:center; gap:11px; width:100%; padding:12px 15px; border:none; background:#fff; cursor:pointer; text-align:left; font-family:inherit; color:var(--ink); }
.rp-acc-hd:hover{ background:#fafaff; }
.rp-acc-item.on .rp-acc-hd{ background:#f5f3ff; }
.rp-acc-caret{ font-size:11px; color:#6366f1; width:12px; flex:0 0 auto; }
.rp-acc-cor{ font-weight:800; font-size:14.5px; }
.rp-acc-meta{ font-size:12px; color:var(--muted); }
.rp-acc-badge{ margin-left:auto; font-size:11px; font-weight:800; padding:3px 10px; border-radius:999px; background:linear-gradient(100deg,var(--b1),var(--b2)); color:#fff; }
.rp-acc-body{ padding:6px 11px 11px; border-top:1px solid #eef0f4; display:flex; flex-direction:column; gap:7px; }
.rp-opt{ display:flex; align-items:center; gap:11px; padding:9px 11px; border-radius:10px; background:#f8fafc; border:1px solid #eef0f4; }
.rp-opt:hover{ background:#f1f5ff; border-color:#e0e7ff; }
.rp-opt-ic{ font-size:18px; flex:0 0 auto; }
.rp-opt-info{ flex:1 1 auto; min-width:0; }
.rp-opt-nome{ font-weight:700; font-size:14px; color:var(--ink); display:flex; align-items:center; gap:7px; flex-wrap:wrap; }
.rp-opt-tag{ font-size:10px; font-weight:800; text-transform:uppercase; letter-spacing:.4px; color:#4338ca; background:#e0e7ff; padding:1px 6px; border-radius:5px; }
.rp-opt-sub{ font-size:12px; color:var(--muted); margin-top:1px; }
.rp-opt-sku{ font-size:11.5px; font-weight:700; color:var(--muted); background:#eef2f7; padding:2px 8px; border-radius:6px; white-space:nowrap; flex:0 0 auto; }
.rp-opt-disp{ display:flex; flex-direction:column; align-items:center; line-height:1.1; flex:0 0 auto; min-width:42px; color:#334155; }
.rp-opt-disp b{ font-size:14px; font-variant-numeric:tabular-nums; }
.rp-opt-disp small{ font-size:9px; text-transform:uppercase; letter-spacing:.3px; color:#94a3b8; }
.rp-opt-disp.zero b{ color:#b91c1c; }
@media (max-width:560px){ .rp-opt-sku{ display:none; } }
.rp-qty{ width:60px; padding:7px 4px; text-align:center; border:1px solid #d7dbe4; border-radius:8px; font-size:14px; font-weight:600; background:#fff; color:var(--ink); font-family:inherit; }
.rp-qty:focus{ outline:none; border-color:var(--b1); box-shadow:0 0 0 3px #6366f126; }
.rp-add{ margin-top:14px; width:100%; padding:11px 0; font-size:14.5px; }

/* Painel fixo: acompanha a rolagem; só a lista interna rola, totais/botão sempre à vista. */
.rp-right{ position:sticky; top:14px; align-self:start; }
.rp-right-card{ display:flex; flex-direction:column; max-height:calc(100vh - 28px); overflow:hidden; }
.rp-right-hd{ display:flex; align-items:center; justify-content:space-between; gap:10px; padding:15px 18px 11px; border-bottom:1px solid var(--line); flex:0 0 auto; }
.rp-right-ttl{ font-size:15px; font-weight:800; color:var(--ink); }
.rp-pill{ font-size:12px; font-weight:800; padding:3px 11px; border-radius:999px; background:linear-gradient(100deg,var(--b1),var(--b2)); color:#fff; }
.rp-right-scroll{ flex:1 1 auto; min-height:64px; overflow-y:auto; padding:2px 18px; }
.rp-right-foot{ flex:0 0 auto; padding:12px 18px 16px; border-top:1px solid var(--line); background:#fff; }
@media (max-width:980px){
  .rp-right{ position:static; top:auto; }
  .rp-right-card{ max-height:none; overflow:visible; }
  .rp-right-scroll{ overflow-y:visible; }
}
.rp-empty{ color:var(--muted); font-size:13.5px; line-height:1.5; padding:22px 0; text-align:center; }
.rp-empty--sm{ padding:10px 0; text-align:left; }

.rp-item{ display:flex; align-items:center; justify-content:space-between; gap:10px; padding:10px 0; border-bottom:1px solid var(--line); }
.rp-item:last-child{ border-bottom:none; }
.rp-item-info{ min-width:0; }
.rp-item-nome{ font-weight:700; font-size:13.5px; color:var(--ink); overflow-wrap:anywhere; }
.rp-item-sub{ font-size:12px; color:var(--muted); margin-top:2px; }
.rp-item-acts{ display:flex; align-items:center; gap:8px; flex:0 0 auto; }
.rp-stepper{ display:inline-flex; align-items:center; border:1px solid #d7dbe4; border-radius:9px; overflow:hidden; background:#fff; }
.rp-stepper button{ width:28px; height:30px; border:none; background:#f8fafc; color:#4338ca; font-size:16px; font-weight:800; cursor:pointer; line-height:1; }
.rp-stepper button:hover{ background:#eef2ff; }
.rp-stepper input{ width:38px; height:30px; border:none; border-left:1px solid #eef0f4; border-right:1px solid #eef0f4; text-align:center; font-size:13.5px; font-weight:700; color:var(--ink); background:#fff; font-family:inherit; }
.rp-stepper input:focus{ outline:none; }
.rp-x{ border:none; background:transparent; color:#94a3b8; font-size:14px; cursor:pointer; padding:4px 6px; border-radius:7px; }
.rp-x:hover{ background:#fee2e2; color:#b91c1c; }

.rp-total{ display:flex; align-items:center; justify-content:space-between; font-weight:800; font-size:13.5px; color:var(--ink); padding:11px 2px 3px; }
.rp-criar{ width:100%; margin-top:8px; padding:12px 0; font-size:15px; }
.rp-msg{ margin-top:12px; padding:11px 13px; border-radius:10px; font-size:13.5px; line-height:1.45; border:1px solid transparent; }
.rp-msg--ok{ background:#ecfdf5; color:#065f46; border-color:#a7f3d0; }
.rp-msg--erro{ background:#fef2f2; color:#b91c1c; border-color:#fecaca; }
.rp-msg ul{ margin:6px 0 0; padding-left:18px; }

.rp-hist{ margin-top:18px; }
.rp-hrow{ padding:11px 0; border-bottom:1px solid var(--line); }
.rp-hrow:last-child{ border-bottom:none; }
.rp-hrow-top{ display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
.rp-hrow-pecas{ font-weight:800; font-size:14px; color:var(--ink); }
.rp-hrow-sp{ flex:1 1 auto; }
.rp-hrow-obs{ font-size:12.5px; color:var(--muted); font-style:italic; }
.rp-hrow-data{ font-size:12px; color:#94a3b8; }
.rp-tag{ font-size:11.5px; font-weight:700; padding:3px 10px; border-radius:999px; background:#fef9c3; color:#854d0e; white-space:nowrap; }
.rp-tag--enviado{ background:#dbeafe; color:#1e40af; }
.rp-tag--erro{ background:#fee2e2; color:#b91c1c; }
.rp-tag--cancelado{ background:#f1f5f9; color:#64748b; }
.rp-hrow-cancel{ border:1px solid #e2e8f0; background:#fff; color:#475569; font-size:12px; font-weight:700; padding:4px 12px; border-radius:8px; cursor:pointer; }
.rp-hrow-cancel:hover{ background:#f8fafc; border-color:#cbd5e1; }
.rp-hrow-itens{ margin-top:5px; display:flex; flex-wrap:wrap; gap:5px 7px; }
.rp-hrow-item{ font-size:12px; color:#475569; background:#f8fafc; border:1px solid #eef0f4; border-radius:7px; padding:2px 8px; }
.rp-hrow-erro{ font-size:12px; color:#b91c1c; margin-top:4px; }
`;
