import { escrita } from "../../../src/escrita";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { api, type ReposicaoProduto, type ReposicaoItemIn, type ReposicaoPedido } from "../api";
import { getUser, podeFuncaoRigida } from "../auth";import { dialog } from "../ds/dialog";


// ─────────────────────────────────────────────────────────────────────────────
// REPOSIÇÃO DE ESTOQUE — tela estilo ERP (3 painéis de altura fixa, sem rolagem de
// página). Produtos (esquerda) · Cor/Peça + Repor (centro, tabela com cabeçalho
// fixo) · Reposição ao vivo (direita). A REGRA não muda: kit vai DESMEMBRADO pro
// Syntech; estoque pela capa; modo de teste. Só a interface/usabilidade mudou.
// CSS escopado em .rpx (não vaza pra outras telas).
// ─────────────────────────────────────────────────────────────────────────────

type ItemSel = { prodRef: string; prodNome: string; sku: string; cor: string; tam: string; label: string; tipo: "kit" | "avulso"; qtd: number };
const keyDe = (prodRef: string, sku: string, cor: string, tam: string) => `${prodRef}|${sku}|${cor}|${tam}`;

export function CriarReposicao() {
  const [produtos, setProdutos] = useState<ReposicaoProduto[]>([]);
  const [categorias, setCategorias] = useState<string[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erroCarga, setErroCarga] = useState("");
  const [observacao, setObservacao] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string; detalhe?: string[] } | null>(null);
  const [lista, setLista] = useState<ReposicaoPedido[]>([]);
  const [syntechLigado, setSyntechLigado] = useState(false);
  const admin = podeFuncaoRigida(getUser(), "reposicao.syntech"); // liga/desliga o envio ao Syntech: mesma regra do servidor
  const [togglingSyntech, setTogglingSyntech] = useState(false);

  const [aba, setAba] = useState<"nova" | "hist">("nova");
  const [categoria, setCategoria] = useState("");
  const [busca, setBusca] = useState("");
  const [ref, setRef] = useState("");
  const [itens, setItens] = useState<Record<string, ItemSel>>({});   // quantidades (preservadas entre produtos)
  const tblRef = useRef<HTMLDivElement>(null);

  const carregarLista = () => api.reposicaoLista().then((r) => { setLista(r.lista || []); setSyntechLigado(!!r.syntech_ligado); }).catch(() => {});
  useEffect(() => {
    api.reposicaoCatalogo().then((r) => {
      setProdutos(r.produtos || []); setCategorias(r.categorias || []);
      setCategoria((r.categorias || [])[0] || ""); setCarregando(false);
    }).catch(() => { setErroCarga("Não consegui carregar o catálogo do ERP."); setCarregando(false); });
    carregarLista();
  }, []);

  const filtrados = useMemo(() => {
    const q = busca.trim().toLowerCase();
    const base = produtos.filter((p) => p.categoria === categoria);
    return q ? base.filter((p) => p.nome.toLowerCase().includes(q) || p.ref.toLowerCase().includes(q)) : base;
  }, [produtos, categoria, busca]);
  const sel = useMemo(() => produtos.find((p) => p.ref === ref) || null, [produtos, ref]);

  const setQtd = (p: ReposicaoProduto, cor: { nome: string }, it: { sku: string; codigo: string; titulo: string; medidas: string; tipo: "kit" | "avulso" }, v: string) => {
    const k = keyDe(p.ref, it.sku, cor.nome, it.codigo);
    const q = Math.trunc(Number(String(v).replace(/[^\d]/g, "")) || 0);
    setItens((m) => {
      const n = { ...m };
      if (q > 0) n[k] = { prodRef: p.ref, prodNome: p.nome, sku: it.sku, cor: cor.nome, tam: it.codigo, label: `${it.titulo} ${it.medidas}`.trim(), tipo: it.tipo, qtd: q };
      else delete n[k];
      return n;
    });
  };
  const ajustar = (k: string, delta: number) => setItens((m) => { const n = { ...m }; const it = n[k]; if (!it) return n; const q = Math.max(0, it.qtd + delta); if (q === 0) delete n[k]; else n[k] = { ...it, qtd: q }; return n; });
  const remover = (k: string) => setItens((m) => { const n = { ...m }; delete n[k]; return n; });

  const linhas = Object.entries(itens);
  const totalKits = linhas.reduce((s, [, it]) => s + (it.tipo === "kit" ? it.qtd : 0), 0);
  const totalAvulsos = linhas.reduce((s, [, it]) => s + (it.tipo === "avulso" ? it.qtd : 0), 0);

  // Agrupa o resumo (direita) por produto → cor (com ref/tamanho pra conferência).
  type RItem = { k: string; label: string; tipo: string; qtd: number; sku: string; tam: string };
  const resumo = useMemo(() => {
    const porProd = new Map<string, { nome: string; cores: Map<string, { cor: string; itens: RItem[] }> }>();
    for (const [k, it] of linhas) {
      const p = porProd.get(it.prodRef) || { nome: it.prodNome, cores: new Map<string, { cor: string; itens: RItem[] }>() };
      const c = p.cores.get(it.cor) || { cor: it.cor, itens: [] };
      c.itens.push({ k, label: it.label, tipo: it.tipo, qtd: it.qtd, sku: it.sku, tam: it.tam });
      p.cores.set(it.cor, c); porProd.set(it.prodRef, p);
    }
    return [...porProd.values()];
  }, [itens]); // eslint-disable-line react-hooks/exhaustive-deps

  // Enter = pula pro próximo campo de quantidade (produtividade de digitação).
  const onEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const campos = Array.from(tblRef.current?.querySelectorAll<HTMLInputElement>("input.rpx-qi") || []);
    const i = campos.indexOf(e.currentTarget);
    if (i >= 0 && campos[i + 1]) campos[i + 1].focus();
  };

  const criar = async () => {
    if (!linhas.length || salvando) return;
    setSalvando(true); setMsg(null);
    try {
      const body: ReposicaoItemIn[] = linhas.map(([, it]) => ({ tipo: it.tipo, ref: it.sku, cor: it.cor, tamanho: it.tam, qtd: it.qtd }));
      const r = await api.reposicaoCriar(body, observacao.trim() || undefined);
      if (r.ok) { setMsg({ tipo: "ok", texto: r.aviso || "Reposição criada." }); setItens({}); setObservacao(""); carregarLista(); }
      else setMsg({ tipo: "erro", texto: r.msg || r.erro || "Não consegui criar.", detalhe: r.detalhe });
    } catch (e) { const m = (e as Error)?.message || ""; setMsg({ tipo: "erro", texto: m.startsWith("Nada foi") ? m : "Erro de conexão ao criar a reposição." }); }
    finally { setSalvando(false); }
  };
  const cancelar = async (id: string) => {
    if (!(await dialog.confirmarTexto("Cancelar essa reposição? (só dá pra cancelar o que ainda não foi enviado ao Syntech)"))) return;
    const r = await api.reposicaoCancelar(id);
    if (r.ok) carregarLista(); else dialog.alerta(r.msg || r.erro || "Não consegui cancelar.");
  };
  // Liga/desliga o envio ao Syntech (só admin). Ligar tem confirmação forte: a partir dali a ponte
  // grava as reposições PENDENTES no Syntech na próxima rodada (~2 min).
  const toggleSyntech = async () => {
    if (togglingSyntech || !admin) return;
    const ligar = !syntechLigado;
    if (ligar) {
      if (!(await dialog.confirmarTexto("LIGAR o envio ao Syntech?\n\nA partir de agora, as reposições que estão PENDENTES vão ser gravadas no Syntech pela ponte na próxima rodada (em até ~2 minutos), como pedido de venda da Big Tricot (prazo 9 / forma 5).\n\nTem certeza?"))) return;
    } else {
      if (!(await dialog.confirmarTexto("Desligar o envio ao Syntech?\n\nAs reposições voltam a ficar só aqui pra conferência — nada vai pro Syntech."))) return;
    }
    setTogglingSyntech(true);
    try {
      const r = await api.reposicaoSyntechFlag(ligar);
      if (r.ok) { setSyntechLigado(!!r.ligado); carregarLista(); }
      else dialog.alerta(r.msg || r.erro || "Não consegui mudar o interruptor.");
    } catch { dialog.alerta("Erro de conexão ao mudar o interruptor."); }
    finally { setTogglingSyntech(false); }
  };
  const dataBr = (s: string) => { try { return new Date(s.replace(" ", "T") + (s.includes("Z") ? "" : "Z")).toLocaleString("pt-BR").slice(0, 17); } catch { return s; } };

  return (
    <div className="rpx">
      <style>{CSS}</style>

      <div className="rpx-top">
        <div className="rpx-title">Reposição de estoque</div>
        <div className="rpx-tabs">
          <button className={"rpx-tab" + (aba === "nova" ? " on" : "")} onClick={() => setAba("nova")}>Nova reposição</button>
          <button className={"rpx-tab" + (aba === "hist" ? " on" : "")} onClick={() => setAba("hist")}>Histórico{lista.length ? ` (${lista.length})` : ""}</button>
        </div>
        {admin ? (
          <button
            type="button"
            onClick={toggleSyntech}
            disabled={togglingSyntech}
            title={syntechLigado ? "Clique pra DESLIGAR o envio ao Syntech." : "Clique pra LIGAR o envio ao Syntech (as reposições pendentes vão pro Syntech na próxima rodada da ponte)."}
            style={{
              display: "inline-flex", alignItems: "center", gap: 7,
              border: "1px solid " + (syntechLigado ? "#b45309" : "#cbd5e1"),
              background: syntechLigado ? "#fffbeb" : "#f8fafc",
              color: syntechLigado ? "#b45309" : "#475569",
              borderRadius: 8, padding: "6px 12px", fontSize: 13, fontWeight: 600,
              cursor: togglingSyntech ? "default" : "pointer", whiteSpace: "nowrap",
            }}
          >
            <span style={{ width: 9, height: 9, borderRadius: "50%", background: syntechLigado ? "#f59e0b" : "#94a3b8", display: "inline-block" }} />
            {togglingSyntech ? "Mudando…" : (syntechLigado ? "Envio ao Syntech: LIGADO" : "Envio ao Syntech: desligado — clique pra ligar")}
          </button>
        ) : (
          <span className={"rpx-mode " + (syntechLigado ? "on" : "off")} title={syntechLigado ? "A reposição criada vai para o Syntech na próxima rodada da ponte." : "A reposição fica só aqui pra conferir; nada vai pro Syntech."}>
            {syntechLigado ? "Envio ao Syntech ligado" : "Modo de teste"}
          </span>
        )}
      </div>

      {carregando && <div className="rpx-fill rpx-note">Carregando o catálogo…</div>}
      {erroCarga && <div className="rpx-fill rpx-note erro">{erroCarga}</div>}

      {!carregando && !erroCarga && aba === "nova" && (
        <div className="rpx-work">
          {/* ESQUERDA — produtos */}
          <aside className="rpx-panel rpx-left">
            <div className="rpx-phd">Produtos</div>
            <div className="rpx-seg">
              {categorias.map((cat) => (
                <button key={cat} className={"rpx-segb" + (categoria === cat ? " on" : "")} onClick={() => { setCategoria(cat); setRef(""); }}>{cat}</button>
              ))}
            </div>
            <div className="rpx-search">
              <input className="rpx-inp" placeholder="Buscar produto…" value={busca} onChange={(e) => setBusca(e.target.value)} />
            </div>
            <div className="rpx-plist">
              {filtrados.map((p) => {
                const nv = (p.cores[0]?.itens || []).filter((i) => i.tipo === "kit").length || (p.cores[0]?.itens || []).length;
                return (
                  <button key={p.ref} className={"rpx-prow" + (ref === p.ref ? " on" : "")} onClick={() => setRef(p.ref)}>
                    <span className="rpx-prow-nome">{escrita(p.nome)}</span>
                    {nv > 0 && <span className="rpx-prow-n" title={`${nv} variaç${nv === 1 ? "ão" : "ões"}`}>{nv}</span>}
                  </button>
                );
              })}
              {!filtrados.length && <div className="rpx-plist-empty">Nenhum produto{busca ? ` para “${busca}”` : ""}.</div>}
            </div>
          </aside>

          {/* CENTRO — cor/peça + repor */}
          <section className="rpx-panel rpx-center">
            {!sel && <div className="rpx-center-empty">Selecione um produto à esquerda para repor.</div>}
            {sel && (
              <>
                <div className="rpx-chd">
                  <div className="rpx-chd-nome">{escrita(sel.nome)}</div>
                  <div className="rpx-chd-ref">{sel.ref}</div>
                </div>
                <div className="rpx-tblwrap" ref={tblRef}>
                  <table className="rpx-tbl">
                    <thead>
                      <tr><th className="rpx-th-peca">Cor / Peça</th><th className="rpx-th-sku">SKU</th><th className="rpx-th-disp">Disp.</th><th className="rpx-th-rep">Repor</th></tr>
                    </thead>
                    <tbody>
                      {!sel.cores.length && <tr><td colSpan={4} className="rpx-td-empty">Sem cores cadastradas no ERP.</td></tr>}
                      {sel.cores.map((cc) => (
                        <Fragment key={cc.nome}>
                          <tr className="rpx-corrow"><td colSpan={4}>{escrita(cc.nome)}</td></tr>
                          {cc.itens.map((t) => {
                            const k = keyDe(sel.ref, t.sku, cc.nome, t.codigo);
                            const val = itens[k]?.qtd;
                            return (
                              <tr key={t.sku + "|" + t.codigo} className={val ? "rpx-r on" : "rpx-r"}>
                                <td className="rpx-td-peca">
                                  {t.tipo === "kit" && <span className="rpx-kit">kit</span>}
                                  <span className="rpx-peca-nm">{t.titulo}</span>
                                  <span className="rpx-peca-sub">{t.medidas}</span>
                                </td>
                                <td className="rpx-td-sku">{t.sku}</td>
                                <td className={"rpx-td-disp" + (t.saldo === 0 ? " zero" : "")}>{t.saldo == null ? "—" : t.saldo}</td>
                                <td className="rpx-td-rep">
                                  <input className="rpx-qi" inputMode="numeric" placeholder="0" value={val ? String(val) : ""}
                                    onChange={(e) => setQtd(sel, cc, t, e.target.value)} onKeyDown={onEnter}
                                    onFocus={(e) => e.currentTarget.select()} />
                                </td>
                              </tr>
                            );
                          })}
                        </Fragment>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>

          {/* DIREITA — resumo da reposição (ao vivo) */}
          <aside className="rpx-panel rpx-right">
            <div className="rpx-phd">Reposição</div>
            <div className="rpx-items">
              {!resumo.length && <div className="rpx-items-empty">Nenhum item.<br />Preencha as quantidades ao lado.</div>}
              {resumo.map((p) => (
                <div key={p.nome} className="rpx-rg">
                  <div className="rpx-rg-prod">{escrita(p.nome)}</div>
                  {[...p.cores.values()].map((c) => (
                    <div key={c.cor} className="rpx-rg-cor">
                      <div className="rpx-rg-cornm">{escrita(c.cor)}</div>
                      {c.itens.map((i) => (
                        <div key={i.k} className="rpx-ri">
                          <span className="rpx-ri-info">
                            <span className="rpx-ri-lbl">{i.tipo === "kit" ? <span className="rpx-kit sm">kit</span> : <span className="rpx-av sm">avulsa</span>}{i.label}</span>
                            <span className="rpx-ri-meta">{i.sku}{i.tam ? " · " + i.tam : ""}</span>
                          </span>
                          <span className="rpx-ri-acts">
                            <button className="rpx-stp" onClick={() => ajustar(i.k, -1)} aria-label="menos">−</button>
                            <span className="rpx-ri-q">{i.qtd}</span>
                            <button className="rpx-stp" onClick={() => ajustar(i.k, 1)} aria-label="mais">+</button>
                            <button className="rpx-rm" onClick={() => remover(i.k)} aria-label="remover">✕</button>
                          </span>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              ))}
            </div>
            <div className="rpx-rfoot">
              <div className="rpx-tot">
                <div className="rpx-tot-c"><span className="rpx-tot-l">Kits</span><span className="rpx-tot-v">{totalKits}</span></div>
                <div className="rpx-tot-c"><span className="rpx-tot-l">Capas avulsas</span><span className="rpx-tot-v">{totalAvulsos}</span></div>
              </div>
              <textarea className="rpx-inp rpx-obs" rows={2} placeholder="Observações…" value={observacao} onChange={(e) => setObservacao(e.target.value)} />
              <button className="rpx-criar" disabled={!linhas.length || salvando} onClick={criar}>{salvando ? "Criando…" : "Criar reposição"}</button>
              {msg && (
                <div className={"rpx-msg " + (msg.tipo === "ok" ? "ok" : "erro")}>
                  {msg.texto}
                  {msg.detalhe && msg.detalhe.length > 0 && <ul>{msg.detalhe.map((d, i) => <li key={i}>{d}</li>)}</ul>}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}

      {!carregando && !erroCarga && aba === "hist" && (
        <div className="rpx-histwrap">
          <table className="rpx-htbl">
            <thead><tr><th>Data</th><th>Peças</th><th>Status</th><th>Itens</th><th>Observação</th><th></th></tr></thead>
            <tbody>
              {!lista.length && <tr><td colSpan={6} className="rpx-td-empty">Nenhuma reposição criada ainda.</td></tr>}
              {lista.map((p) => (
                <tr key={p.id}>
                  <td className="rpx-hdt">{dataBr(p.data)}</td>
                  <td className="rpx-hpc">{p.pecas}</td>
                  <td><span className={"rpx-tag " + p.sync}>{p.label}</span></td>
                  <td className="rpx-hit">{p.itens.map((it, i) => <span key={i} className="rpx-hchip">{it.qtd}× {escrita(it.produto)} {escrita(it.cor)}{it.tamanho ? " " + it.tamanho : ""}</span>)}{p.erro && <span className="rpx-herr">Erro: {p.erro}</span>}</td>
                  <td className="rpx-hobs">{p.observacao || "—"}</td>
                  <td>{p.sync !== "enviado" && p.sync !== "cancelado" && <button className="rpx-hcancel" onClick={() => cancelar(p.id)}>Cancelar</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const CSS = `
.content:has(.rpx){ padding:0; overflow:hidden; }
/* Esconde o botão flutuante (assistente) SÓ nesta tela — ele tapava o "Criar reposição". */
body:has(.rpx) .ia-fab{ display:none !important; }
.rpx{ height:100%; min-height:0; display:flex; flex-direction:column; background:#f1f5f9;
  font-family:"Segoe UI",Inter,system-ui,-apple-system,"Helvetica Neue",sans-serif; color:#1e293b; font-size:13px; }
.rpx *{ box-sizing:border-box; }

/* Barra de título + abas + modo */
.rpx-top{ flex:0 0 auto; display:flex; align-items:center; gap:18px; padding:9px 16px; background:#fff; border-bottom:1px solid #dde3ea; }
.rpx-title{ font-size:15px; font-weight:600; color:#0f172a; }
.rpx-tabs{ display:flex; gap:4px; }
.rpx-tab{ border:1px solid transparent; background:transparent; color:#475569; font:inherit; font-size:12.5px; font-weight:600; padding:5px 12px; border-radius:5px; cursor:pointer; }
.rpx-tab:hover{ background:#f1f5f9; }
.rpx-tab.on{ background:#eef2ff; color:#3730a3; border-color:#c7d2fe; }
.rpx-mode{ margin-left:auto; font-size:11.5px; font-weight:600; padding:4px 11px; border-radius:4px; border:1px solid; }
.rpx-mode.off{ background:#fff7ed; color:#9a3412; border-color:#fed7aa; }
.rpx-mode.on{ background:#ecfdf5; color:#065f46; border-color:#a7f3d0; }

.rpx-fill{ flex:1 1 auto; display:flex; align-items:center; justify-content:center; }
.rpx-note{ color:#64748b; font-size:13px; }
.rpx-note.erro{ color:#b91c1c; }

/* Área de trabalho: 3 painéis de altura fixa */
.rpx-work{ flex:1 1 auto; min-height:0; display:grid; grid-template-columns:272px minmax(0,1fr) 352px; }
.rpx-panel{ display:flex; flex-direction:column; min-height:0; min-width:0; background:#fff; overflow:hidden; }
.rpx-left{ border-right:1px solid #dde3ea; }
.rpx-right{ border-left:1px solid #dde3ea; }
.rpx-phd{ flex:0 0 auto; padding:8px 14px; font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:.5px; color:#64748b; background:#f8fafc; border-bottom:1px solid #e2e8f0; }

/* Esquerda */
.rpx-seg{ flex:0 0 auto; display:flex; gap:4px; padding:10px 12px 8px; }
.rpx-segb{ flex:1; border:1px solid #d7dde5; background:#fff; color:#475569; font:inherit; font-size:12px; font-weight:600; padding:6px 8px; border-radius:5px; cursor:pointer; white-space:nowrap; }
.rpx-segb:hover{ background:#f8fafc; }
.rpx-segb.on{ background:#2563eb; color:#fff; border-color:#2563eb; }
.rpx-search{ flex:0 0 auto; padding:0 12px 10px; }
.rpx-inp{ width:100%; border:1px solid #cbd5e1; border-radius:5px; padding:7px 10px; font:inherit; font-size:13px; color:#1e293b; background:#fff; }
.rpx-inp:focus{ outline:none; border-color:#2563eb; box-shadow:0 0 0 2px #2563eb22; }
.rpx-plist{ flex:1 1 auto; min-height:0; overflow-y:auto; border-top:1px solid #eef2f6; }
.rpx-prow{ display:flex; align-items:center; justify-content:space-between; gap:8px; width:100%; text-align:left; border:none; border-bottom:1px solid #f3f5f8; border-left:3px solid transparent; background:#fff; color:#334155; font:inherit; font-size:12.5px; padding:5px 13px; cursor:pointer; }
.rpx-prow:hover{ background:#f8fafc; }
.rpx-prow.on{ background:#eff6ff; border-left-color:#2563eb; color:#1d4ed8; font-weight:600; }
.rpx-prow-nome{ overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.rpx-prow-n{ flex:0 0 auto; font-size:10.5px; font-weight:600; color:#94a3b8; background:#f1f5f9; border-radius:9px; min-width:18px; text-align:center; padding:0 5px; line-height:16px; }
.rpx-prow.on .rpx-prow-n{ background:#dbeafe; color:#1d4ed8; }
.rpx-plist-empty{ padding:14px 13px; color:#94a3b8; font-size:12.5px; }

/* Centro */
.rpx-center-empty{ flex:1 1 auto; display:flex; align-items:center; justify-content:center; color:#94a3b8; font-size:13px; padding:20px; text-align:center; }
.rpx-chd{ flex:0 0 auto; display:flex; align-items:baseline; gap:10px; padding:10px 16px; border-bottom:1px solid #e2e8f0; }
.rpx-chd-nome{ font-size:15px; font-weight:600; color:#0f172a; }
.rpx-chd-ref{ font-size:12px; color:#64748b; font-variant-numeric:tabular-nums; }
.rpx-tblwrap{ flex:1 1 auto; min-height:0; overflow:auto; }
.rpx-tbl{ width:100%; border-collapse:collapse; font-size:13px; }
.rpx-tbl thead th{ position:sticky; top:0; z-index:2; background:#f1f5f9; color:#475569; font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:.4px; text-align:left; padding:8px 14px; border-bottom:1px solid #d7dde5; white-space:nowrap; }
.rpx-th-disp{ text-align:center !important; width:62px; }
.rpx-th-rep{ text-align:center !important; width:84px; }
.rpx-th-sku{ width:96px; }
.rpx-corrow td{ background:#e8edf3; color:#334155; font-size:11px; font-weight:600; text-transform:uppercase; letter-spacing:.5px; padding:5px 14px; border-top:1px solid #dbe2ea; border-bottom:1px solid #dbe2ea; }
.rpx-r td{ padding:0 14px; height:32px; border-bottom:1px solid #f1f5f9; vertical-align:middle; }
.rpx-r:hover td{ background:#f7fafe; }
.rpx-r.on td{ background:#eff6ff; }
.rpx-td-peca{ display:flex; align-items:center; gap:8px; height:32px; }
.rpx-kit{ font-size:9.5px; font-weight:600; text-transform:uppercase; letter-spacing:.3px; color:#3730a3; background:#e0e7ff; padding:1px 5px; border-radius:3px; flex:0 0 auto; }
.rpx-kit.sm{ margin-right:5px; }
.rpx-av{ font-size:9.5px; font-weight:600; text-transform:uppercase; letter-spacing:.3px; color:#92400e; background:#fef3c7; padding:1px 5px; border-radius:3px; flex:0 0 auto; }
.rpx-av.sm{ margin-right:5px; }
.rpx-peca-nm{ font-weight:600; color:#1e293b; }
.rpx-peca-sub{ color:#64748b; font-size:11.5px; }
.rpx-td-sku{ color:#475569; font-size:12px; font-variant-numeric:tabular-nums; white-space:nowrap; }
.rpx-td-disp{ text-align:center; color:#475569; font-weight:600; font-variant-numeric:tabular-nums; }
.rpx-td-disp.zero{ color:#b91c1c; }
.rpx-td-rep{ text-align:center; }
.rpx-qi{ width:62px; height:26px; text-align:center; border:1px solid #cbd5e1; border-radius:4px; font:inherit; font-size:13px; font-weight:600; color:#1e293b; background:#fff; }
.rpx-qi:focus{ outline:none; border-color:#2563eb; box-shadow:0 0 0 2px #2563eb22; }
.rpx-td-empty{ padding:16px 14px; color:#94a3b8; font-size:12.5px; }

/* Direita */
.rpx-items{ flex:1 1 auto; min-height:0; overflow-y:auto; padding:6px 0; }
.rpx-items-empty{ color:#94a3b8; font-size:12.5px; text-align:center; padding:26px 16px; line-height:1.5; }
.rpx-rg{ padding:2px 0 6px; }
.rpx-rg-prod{ font-size:12.5px; font-weight:700; color:#0f172a; padding:7px 14px 3px; }
.rpx-rg-cor{ padding:0 14px; }
.rpx-rg-cornm{ font-size:11px; font-weight:600; text-transform:uppercase; letter-spacing:.3px; color:#94a3b8; padding:3px 0; }
.rpx-ri{ display:flex; align-items:center; justify-content:space-between; gap:8px; padding:5px 0; border-bottom:1px solid #f4f6f9; }
.rpx-ri-info{ min-width:0; display:flex; flex-direction:column; gap:1px; }
.rpx-ri-lbl{ font-size:12.5px; font-weight:600; color:#1e293b; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.rpx-ri-meta{ font-size:11px; color:#94a3b8; font-variant-numeric:tabular-nums; }
.rpx-ri-acts{ display:inline-flex; align-items:center; gap:3px; flex:0 0 auto; }
.rpx-stp{ width:22px; height:22px; border:1px solid #d7dde5; background:#f8fafc; color:#334155; font-size:14px; line-height:1; border-radius:4px; cursor:pointer; }
.rpx-stp:hover{ background:#eef2ff; border-color:#c7d2fe; }
.rpx-ri-q{ min-width:24px; text-align:center; font-size:13px; font-weight:700; color:#1e293b; font-variant-numeric:tabular-nums; }
.rpx-rm{ width:20px; height:22px; border:none; background:transparent; color:#cbd5e1; font-size:12px; cursor:pointer; border-radius:4px; }
.rpx-rm:hover{ background:#fee2e2; color:#b91c1c; }
.rpx-rfoot{ flex:0 0 auto; border-top:1px solid #e2e8f0; padding:10px 14px 12px; background:#fff; }
.rpx-tot{ display:flex; gap:8px; padding:2px 0 9px; }
.rpx-tot-c{ flex:1; display:flex; flex-direction:column; align-items:center; gap:1px; padding:7px 4px; background:#f8fafc; border:1px solid #e7ebf0; border-radius:5px; }
.rpx-tot-l{ font-size:10.5px; font-weight:600; text-transform:uppercase; letter-spacing:.3px; color:#64748b; }
.rpx-tot-v{ font-size:19px; font-weight:700; color:#0f172a; font-variant-numeric:tabular-nums; line-height:1.1; }
.rpx-obs{ width:100%; resize:none; line-height:1.4; }
.rpx-criar{ width:100%; margin-top:9px; border:none; background:#2563eb; color:#fff; font:inherit; font-size:14px; font-weight:600; padding:10px; border-radius:5px; cursor:pointer; }
.rpx-criar:hover:not(:disabled){ background:#1d4ed8; }
.rpx-criar:disabled{ background:#cbd5e1; cursor:default; }
.rpx-msg{ margin-top:10px; padding:9px 11px; border-radius:5px; font-size:12.5px; line-height:1.4; border:1px solid; }
.rpx-msg.ok{ background:#ecfdf5; color:#065f46; border-color:#a7f3d0; }
.rpx-msg.erro{ background:#fef2f2; color:#b91c1c; border-color:#fecaca; }
.rpx-msg ul{ margin:5px 0 0; padding-left:16px; }

/* Histórico */
.rpx-histwrap{ flex:1 1 auto; min-height:0; overflow:auto; padding:12px 16px; }
.rpx-htbl{ width:100%; border-collapse:collapse; font-size:13px; background:#fff; border:1px solid #e2e8f0; border-radius:6px; overflow:hidden; }
.rpx-htbl thead th{ position:sticky; top:0; background:#f1f5f9; color:#475569; font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:.4px; text-align:left; padding:9px 12px; border-bottom:1px solid #d7dde5; white-space:nowrap; }
.rpx-htbl td{ padding:9px 12px; border-bottom:1px solid #f1f5f9; vertical-align:top; }
.rpx-htbl tr:last-child td{ border-bottom:none; }
.rpx-hdt{ color:#64748b; white-space:nowrap; font-variant-numeric:tabular-nums; }
.rpx-hpc{ font-weight:700; font-variant-numeric:tabular-nums; }
.rpx-hit{ display:flex; flex-wrap:wrap; gap:4px; max-width:420px; }
.rpx-hchip{ font-size:11.5px; color:#475569; background:#f1f5f9; border:1px solid #e7ebf0; border-radius:4px; padding:1px 7px; }
.rpx-herr{ font-size:11.5px; color:#b91c1c; }
.rpx-hobs{ color:#64748b; font-size:12.5px; max-width:200px; }
.rpx-tag{ font-size:11px; font-weight:600; padding:2px 9px; border-radius:4px; background:#fef9c3; color:#854d0e; white-space:nowrap; }
.rpx-tag.enviado{ background:#dbeafe; color:#1e40af; }
.rpx-tag.erro{ background:#fee2e2; color:#b91c1c; }
.rpx-tag.cancelado{ background:#f1f5f9; color:#64748b; }
.rpx-hcancel{ border:1px solid #d7dde5; background:#fff; color:#475569; font:inherit; font-size:12px; font-weight:600; padding:4px 11px; border-radius:4px; cursor:pointer; white-space:nowrap; }
.rpx-hcancel:hover{ background:#f8fafc; }

/* Telas pequenas / celular: empilha os painéis e deixa a página rolar. */
@media (max-width:900px){
  .content:has(.rpx){ overflow:auto; }
  .rpx{ height:auto; min-height:100%; }
  .rpx-work{ grid-template-columns:1fr; }
  .rpx-panel{ overflow:visible; }
  .rpx-left{ border-right:none; border-bottom:1px solid #dde3ea; }
  .rpx-right{ border-left:none; border-top:1px solid #dde3ea; }
  .rpx-plist{ max-height:42vh; }
  .rpx-tblwrap{ max-height:60vh; }
  .rpx-items{ max-height:40vh; }
}
`;
