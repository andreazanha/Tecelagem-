import { useEffect, useMemo, useState } from "react";
import { api, type ReposicaoCatalogo, type ReposicaoItemIn, type ReposicaoPedido } from "../api";

// ─────────────────────────────────────────────────────────────────────────────
// CRIAR REPOSIÇÃO (manual) — a Big monta um pedido pra REPOR o próprio estoque.
//  • KIT    → escolhe o kit + cor + quantos kits (o sistema explode nas peças sozinho).
//  • AVULSO → escolhe produto (almofada/manta) + cor + tamanho + quantidade.
// Enquanto o envio ao Syntech estiver DESLIGADO, a reposição fica só aqui pra conferir.
// ─────────────────────────────────────────────────────────────────────────────

type Linha = ReposicaoItemIn & { nome: string };

const moeda = (n: number) => "R$ " + (Number(n) || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function CriarReposicao() {
  const [cat, setCat] = useState<ReposicaoCatalogo | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erroCarga, setErroCarga] = useState("");
  const [aba, setAba] = useState<"kit" | "avulso">("kit");
  const [carrinho, setCarrinho] = useState<Linha[]>([]);
  const [observacao, setObservacao] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string; detalhe?: string[] } | null>(null);
  const [lista, setLista] = useState<ReposicaoPedido[]>([]);
  const [syntechLigado, setSyntechLigado] = useState(false);

  // Seletores do KIT
  const [kitBusca, setKitBusca] = useState("");
  const [kitRef, setKitRef] = useState("");
  const [kitCor, setKitCor] = useState("");
  const [kitQtd, setKitQtd] = useState("1");

  // Seletores do AVULSO
  const [avBusca, setAvBusca] = useState("");
  const [avRef, setAvRef] = useState("");
  const [avCor, setAvCor] = useState("");
  const [avTam, setAvTam] = useState("");
  const [avQtd, setAvQtd] = useState("1");

  const carregarLista = () => api.reposicaoLista().then((r) => { setLista(r.lista || []); setSyntechLigado(!!r.syntech_ligado); }).catch(() => {});

  useEffect(() => {
    api.reposicaoCatalogo().then((r) => { setCat(r); setCarregando(false); }).catch(() => { setErroCarga("Não consegui carregar o catálogo do ERP."); setCarregando(false); });
    carregarLista();
  }, []);

  const kitsFiltrados = useMemo(() => {
    const q = kitBusca.trim().toLowerCase();
    const l = cat?.kits || [];
    return q ? l.filter((k) => k.nome.toLowerCase().includes(q) || k.ref.toLowerCase().includes(q)) : l;
  }, [cat, kitBusca]);
  const avulsosFiltrados = useMemo(() => {
    const q = avBusca.trim().toLowerCase();
    const l = cat?.avulsos || [];
    return q ? l.filter((p) => p.nome.toLowerCase().includes(q) || p.ref.toLowerCase().includes(q)) : l;
  }, [cat, avBusca]);

  const kitSel = useMemo(() => (cat?.kits || []).find((k) => k.ref === kitRef) || null, [cat, kitRef]);
  const avSel = useMemo(() => (cat?.avulsos || []).find((p) => p.ref === avRef) || null, [cat, avRef]);

  const addKit = () => {
    if (!kitSel || !kitCor) return;
    const qtd = Math.max(1, Math.trunc(Number(kitQtd) || 0));
    setCarrinho((c) => [...c, { tipo: "kit", ref: kitSel.ref, cor: kitCor, qtd, nome: kitSel.nome }]);
    setKitRef(""); setKitCor(""); setKitQtd("1"); setKitBusca("");
  };
  const addAvulso = () => {
    if (!avSel || !avCor || !avTam) return;
    const qtd = Math.max(1, Math.trunc(Number(avQtd) || 0));
    const t = avSel.tamanhos.find((x) => x.codigo === avTam);
    setCarrinho((c) => [...c, { tipo: "avulso", ref: avSel.ref, cor: avCor, tamanho: avTam, qtd, nome: `${avSel.nome}${t ? " · " + (t.medida || t.codigo) : ""}` }]);
    setAvRef(""); setAvCor(""); setAvTam(""); setAvQtd("1"); setAvBusca("");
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

      {/* Aviso do interruptor do Syntech */}
      <div className="card" style={{ marginBottom: 12, background: syntechLigado ? "#ecfdf5" : "#fffbeb", borderColor: syntechLigado ? "#a7f3d0" : "#fde68a" }}>
        {syntechLigado
          ? <span>✅ <b>Envio ao Syntech LIGADO.</b> A reposição criada aqui vai para o Syntech na próxima rodada da ponte (como pedido da própria Big Tricot).</span>
          : <span>🟡 <b>Envio ao Syntech DESLIGADO</b> (modo de teste). A reposição é criada só aqui no sistema pra você conferir. Quando quiser começar a mandar pro Syntech de verdade, me avise.</span>}
      </div>

      {carregando && <div className="card">Carregando o catálogo…</div>}
      {erroCarga && <div className="card" style={{ color: "#b91c1c" }}>{erroCarga}</div>}

      {cat && (
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,420px)", gap: 14, alignItems: "start" }}>
          {/* ESQUERDA: adicionar itens */}
          <div className="card">
            <div className="row-gap" style={{ gap: 6, marginBottom: 12 }}>
              <button className={"btn " + (aba === "kit" ? "btn-primary" : "btn-soft")} onClick={() => setAba("kit")}>🎁 Kit ({cat.total_kits})</button>
              <button className={"btn " + (aba === "avulso" ? "btn-primary" : "btn-soft")} onClick={() => setAba("avulso")}>🧶 Avulso — almofada/manta ({cat.total_avulsos})</button>
            </div>

            {aba === "kit" && (
              <div style={{ display: "grid", gap: 10 }}>
                <label style={{ fontSize: 13, fontWeight: 600 }}>1) Escolha o kit</label>
                <input placeholder="Buscar kit pelo nome…" value={kitBusca} onChange={(e) => setKitBusca(e.target.value)} style={inp} />
                <select value={kitRef} onChange={(e) => { setKitRef(e.target.value); setKitCor(""); }} style={inp}>
                  <option value="">— selecione o kit —</option>
                  {kitsFiltrados.map((k) => <option key={k.ref} value={k.ref}>{k.nome} ({k.ref})</option>)}
                </select>
                {kitSel && (<>
                  <label style={{ fontSize: 13, fontWeight: 600 }}>2) Cor</label>
                  <select value={kitCor} onChange={(e) => setKitCor(e.target.value)} style={inp}>
                    <option value="">— selecione a cor —</option>
                    {kitSel.cores.map((cc) => <option key={cc.nome} value={cc.nome}>{cc.nome}</option>)}
                  </select>
                  {!kitSel.cores.length && <div style={{ fontSize: 12, color: "#b45309" }}>Esse kit não tem cores cadastradas no ERP.</div>}
                  <label style={{ fontSize: 13, fontWeight: 600 }}>3) Quantos kits</label>
                  <input value={kitQtd} inputMode="numeric" onChange={(e) => setKitQtd(e.target.value.replace(/[^\d]/g, ""))} style={{ ...inp, width: 120 }} />
                  <button className="btn btn-primary" disabled={!kitCor} onClick={addKit} style={{ justifySelf: "start" }}>+ Adicionar kit</button>
                </>)}
              </div>
            )}

            {aba === "avulso" && (
              <div style={{ display: "grid", gap: 10 }}>
                <label style={{ fontSize: 13, fontWeight: 600 }}>1) Escolha o produto</label>
                <input placeholder="Buscar almofada/manta pelo nome…" value={avBusca} onChange={(e) => setAvBusca(e.target.value)} style={inp} />
                <select value={avRef} onChange={(e) => { setAvRef(e.target.value); setAvCor(""); setAvTam(""); }} style={inp}>
                  <option value="">— selecione o produto —</option>
                  {avulsosFiltrados.map((p) => <option key={p.ref} value={p.ref}>{p.nome} ({p.ref})</option>)}
                </select>
                {avSel && (<>
                  <label style={{ fontSize: 13, fontWeight: 600 }}>2) Cor</label>
                  <select value={avCor} onChange={(e) => setAvCor(e.target.value)} style={inp}>
                    <option value="">— selecione a cor —</option>
                    {avSel.cores.map((cc) => <option key={cc.nome} value={cc.nome}>{cc.nome}</option>)}
                  </select>
                  <label style={{ fontSize: 13, fontWeight: 600 }}>3) Tamanho</label>
                  <select value={avTam} onChange={(e) => setAvTam(e.target.value)} style={inp}>
                    <option value="">— selecione o tamanho —</option>
                    {avSel.tamanhos.map((t) => <option key={t.codigo} value={t.codigo}>{t.medida || t.codigo}{t.preco > 0 ? " · " + moeda(t.preco) : ""}</option>)}
                  </select>
                  <label style={{ fontSize: 13, fontWeight: 600 }}>4) Quantidade</label>
                  <input value={avQtd} inputMode="numeric" onChange={(e) => setAvQtd(e.target.value.replace(/[^\d]/g, ""))} style={{ ...inp, width: 120 }} />
                  <button className="btn btn-primary" disabled={!avCor || !avTam} onClick={addAvulso} style={{ justifySelf: "start" }}>+ Adicionar item</button>
                </>)}
              </div>
            )}
          </div>

          {/* DIREITA: carrinho da reposição */}
          <div className="card">
            <h2 style={{ marginTop: 0, fontSize: 16 }}>Itens da reposição</h2>
            {!carrinho.length && <div style={{ color: "#64748b", fontSize: 14 }}>Nenhum item ainda. Adicione kits ou avulsos ao lado.</div>}
            {carrinho.map((l, i) => (
              <div key={i} className="row-gap" style={{ justifyContent: "space-between", alignItems: "center", padding: "8px 0", borderBottom: "1px solid var(--line,#e2e8f0)" }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>{l.tipo === "kit" ? "🎁 " : "🧶 "}{l.nome}</div>
                  <div style={{ fontSize: 12, color: "#64748b" }}>{l.cor}{l.tamanho ? " · " + l.tamanho : ""} · {l.ref}</div>
                </div>
                <div className="row-gap" style={{ gap: 8, alignItems: "center" }}>
                  <b style={{ fontSize: 15 }}>{l.qtd}×</b>
                  <button className="btn btn-soft" style={{ padding: "3px 9px" }} onClick={() => removerLinha(i)}>✕</button>
                </div>
              </div>
            ))}
            {carrinho.length > 0 && (
              <div style={{ marginTop: 10, fontSize: 14 }}><b>{carrinho.length}</b> modelo(s) · <b>{totalPecas}</b> peça(s)</div>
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

      {/* HISTÓRICO de reposições pra conferir */}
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
