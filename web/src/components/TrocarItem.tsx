// TROCAR ITEM — painel na janela do pedido (Separação › Produtos / Itens). Só aparece para quem tem a função "pedido.trocar_item".
// O servidor faz todas as travas (Syntech, produção em andamento, estoque, duplo clique); aqui é só a tela.
import { escrita } from "../../../src/escrita";
import { RefProduto } from "./RefProduto";
import { useEffect, useRef, useState } from "react";
import { api, type TrocaSituacao, type TrocaHistorico, type TrocaItemLinha, type TrocaOpcao, type TrocaResultado } from "../api";
import { dialog } from "../ds/dialog";

const brl = (n: number | null | undefined) => (Number(n) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dh = (s: string) => { const d = new Date(String(s).replace(" ", "T") + "Z"); return isNaN(d.getTime()) ? s : d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }); };
const semAc = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "");
// destaca o trecho achado (sem acento / sem diferenciar maiúscula); só marca palavras inteiras do termo
function destaque(texto: string, termo: string) {
  const ps = semAc(termo).toLowerCase().split(/\s+/).filter(Boolean);
  if (!ps.length) return texto;
  const base = semAc(texto).toLowerCase(); // NFD sem marcas tem o mesmo tamanho da maioria dos textos; se mudar, não destaca
  if (base.length !== texto.length) return texto;
  const marca = new Array(texto.length).fill(false);
  for (const w of ps) { let i = base.indexOf(w); while (i >= 0) { for (let k = i; k < i + w.length; k++) marca[k] = true; i = base.indexOf(w, i + 1); } }
  const out: React.ReactNode[] = []; let ini = 0;
  for (let k = 1; k <= texto.length; k++) if (k === texto.length || marca[k] !== marca[ini]) { const t = texto.slice(ini, k); out.push(marca[ini] ? <mark key={ini} style={{ background: "#ffe9a8", padding: 0 }}>{t}</mark> : t); ini = k; }
  return <>{out}</>;
}
const novaChave = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));

export function TrocarItem({ pedidoId, numero, onTrocou }: { pedidoId: string; numero: string; onTrocou?: () => void }) {
  // 3 cargas independentes: (1) linhas leves = aparecem na hora com o botão; (2) situação completa (bloqueios) em segundo plano; (3) histórico depois.
  const [leve, setLeve] = useState<TrocaSituacao | null>(null);
  const [sit, setSit] = useState<TrocaSituacao | null>(null);
  const [hist, setHist] = useState<TrocaHistorico[]>([]);
  const [erro, setErro] = useState("");
  const [alvo, setAlvo] = useState<TrocaItemLinha | null>(null);
  const [feito, setFeito] = useState<TrocaResultado | null>(null);
  const [aguardando, setAguardando] = useState("");
  const pend = useRef<Promise<TrocaSituacao> | null>(null);
  const carregar = () => {
    setErro("");
    api.trocarItemSituacao(pedidoId, true).then(setLeve).catch((e) => setErro((e as Error).message || "Não consegui carregar."));
    const p = api.trocarItemSituacao(pedidoId); pend.current = p;
    p.then((s) => { if (pend.current === p) setSit(s); }).catch(() => {});
    api.trocarItemHistorico(pedidoId).then(setHist).catch(() => {});
  };
  useEffect(() => { setLeve(null); setSit(null); setHist([]); carregar(); /* eslint-disable-next-line */ }, [pedidoId]);
  const motivos = (sit || leve)?.motivos || [];
  const abrir = async (id: string) => {
    // validação de novo no clique: espera a situação completa (se ainda não chegou) e respeita o bloqueio
    setAguardando(id);
    try {
      const s = sit || (pend.current ? await pend.current : await api.trocarItemSituacao(pedidoId));
      const it = s.itens.find((x) => x.id === id);
      if (!s.permitido) { await dialog.avisar("Não dá para trocar", s.bloqueio); return; }
      if (!it) { await dialog.avisar("Item não encontrado", "Esse item mudou. Feche e abra o pedido de novo."); return; }
      if (it.bloqueio) { await dialog.avisar("Não dá para trocar", it.bloqueio); return; }
      setFeito(null); setAlvo(it);
    } catch (e) { await dialog.avisar("Não consegui conferir", (e as Error).message || "Tente de novo."); }
    finally { setAguardando(""); }
  };
  if (erro) return <div className="ds-muted" style={{ marginTop: 14, fontSize: 12.5 }}>Trocar item: {erro}</div>;
  const base = sit || leve;
  const linhas = base?.itens || [];
  return (
    <div style={{ marginTop: 16 }}>
      <div className="tnv-ptbl-h">Trocar item do pedido</div>
      <div className="tnv-ptbl" style={{ display: "block", minHeight: 62 }}>
        {base && !base.permitido ? <div style={{ padding: "10px 14px", fontSize: 13 }} className="ds-muted">{base.bloqueio}</div> : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5, tableLayout: "fixed" }}>
            <colgroup><col style={{ width: 96 }} /><col /><col style={{ width: 110 }} /><col style={{ width: 120 }} /><col style={{ width: 50 }} /><col style={{ width: 250 }} /></colgroup>
            <thead><tr style={{ background: "#eef1f6", textAlign: "left" }}><th style={{ padding: "6px 10px" }}>Ref.</th><th>Produto</th><th>Cor</th><th>Tamanho</th><th style={{ textAlign: "right" }}>Qtde</th><th style={{ textAlign: "right", paddingRight: 10 }}>Ação</th></tr></thead>
            <tbody>
              {!base && <tr style={{ borderTop: "1px solid var(--ds-line, #d9dee8)", height: 36 }}><td colSpan={6} className="ds-muted" style={{ padding: "6px 10px" }}>Carregando itens…</td></tr>}
              {linhas.map((it) => {
                const full = sit?.itens.find((x) => x.id === it.id);
                return (
                  <tr key={it.id} style={{ borderTop: "1px solid var(--ds-line, #d9dee8)", height: 36 }}>
                    <td style={{ padding: "6px 10px" }}><RefProduto valor={it.ref} /></td><td style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{escrita(it.produto)}</td><td>{escrita(it.cor)}</td>
                    <td style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={it.tamanho || ""}>{it.tamanho}</td>
                    <td style={{ textAlign: "right" }}>{it.qtd}</td>
                    <td style={{ textAlign: "right", paddingRight: 10 }}>
                      {full?.bloqueio
                        ? <span className="ds-muted" title={full.bloqueio} style={{ fontSize: 11.5, display: "inline-block", maxWidth: 236, lineHeight: 1.25 }}>Bloqueado: {full.bloqueio}</span>
                        : <button className="ds-btn ds-sm ds-sec" disabled={!!aguardando} title={sit ? "" : "Conferindo se este item pode ser trocado…"} style={sit ? undefined : { opacity: 0.75 }} onClick={() => abrir(it.id)}>{aguardando === it.id ? "Conferindo…" : "Trocar"}</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {hist.length > 0 && (<>
        <div className="tnv-ptbl-h" style={{ marginTop: 12 }}>Trocas já feitas neste pedido</div>
        <div className="tnv-ptbl" style={{ display: "block" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
            <tbody>
              {hist.map((h) => (
                <tr key={h.id} style={{ borderTop: "1px solid var(--ds-line, #d9dee8)", verticalAlign: "top" }}>
                  <td style={{ padding: "6px 10px", whiteSpace: "nowrap" }}>{dh(h.criado_em)}<br /><span className="ds-muted">{h.usuario_nome}</span></td>
                  <td>{escrita(h.item_antigo.produto)} {escrita(h.item_antigo.cor)} {h.item_antigo.tamanho} ({h.item_antigo.qtd})<br />por <b>{escrita(h.item_novo.produto)} {escrita(h.item_novo.cor)} {h.item_novo.tamanho} ({h.item_novo.qtd})</b></td>
                  <td>{h.motivo}{h.etiquetas_devolvidas.length ? <><br /><span className="ds-muted">Voltaram ao estoque: {h.etiquetas_devolvidas.join(", ")}</span></> : null}</td>
                  <td style={{ textAlign: "right", paddingRight: 10, whiteSpace: "nowrap" }}>{brl(h.valor_antes)} → {brl(h.valor_depois)}</td>
                  <td style={{ paddingRight: 10, whiteSpace: "nowrap" }}><button className="rj-btn" title="Abre a Impressão de etiquetas só com o item novo" onClick={() => window.open("/impressao-etiquetas?pedido=" + encodeURIComponent(numero) + "&ref=" + encodeURIComponent(String(h.item_novo.ref || "")) + "&cor=" + encodeURIComponent(String(h.item_novo.cor || "")), "_blank")}>Imprimir etiqueta do item novo</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>)}
      {alvo && <JanelaTroca pedidoId={pedidoId} numero={numero} item={alvo} motivos={motivos} feito={feito}
        onFeito={(r) => { setFeito(r); carregar(); onTrocou?.(); }} onFechar={() => { setAlvo(null); setFeito(null); }} />}
    </div>
  );
}

function JanelaTroca({ pedidoId, numero, item, motivos, feito, onFeito, onFechar }: { pedidoId: string; numero: string; item: TrocaItemLinha; motivos: string[]; feito: TrocaResultado | null; onFeito: (r: TrocaResultado) => void; onFechar: () => void }) {
  const chave = useRef(novaChave());
  const [busca, setBusca] = useState("");
  const [opcoes, setOpcoes] = useState<TrocaOpcao[]>([]);
  const [causas, setCausas] = useState<string[]>([]);
  const [navegou, setNavegou] = useState(false);
  const reqId = useRef(0);
  const [buscando, setBuscando] = useState(false);
  const [feitaBusca, setFeitaBusca] = useState("");
  const [sel, setSel] = useState(0);
  const [prod, setProd] = useState<TrocaOpcao | null>(null);
  const [tam, setTam] = useState("");
  const [cor, setCor] = useState("");
  const [qtd, setQtd] = useState(String(item.qtd));
  const [motivo, setMotivo] = useState("");
  const [outro, setOutro] = useState("");
  const [vf, setVf] = useState<TrocaResultado | null>(null);
  const [msg, setMsg] = useState("");
  const [enviando, setEnviando] = useState(false);
  const motivoFinal = motivo === "Outro motivo" ? ("Outro motivo — " + outro).trim() : motivo;
  const corpo = (extra: Record<string, unknown> = {}) => ({ item_id: item.id, esperado: { ref: item.ref, cor: item.cor, qtd: item.qtd }, cod: prod?.cod, tamanho_id: tam, cor_id: cor, qtd: Number(qtd), motivo: motivoFinal, chave: chave.current, ...extra });

  // Consulta o servidor. A resposta mais nova sempre vence (reqId) e uma falha de rede não esvazia a lista. O botão Buscar/Enter força na hora.
  const buscar = (texto: string) => {
    const q = texto.trim();
    if (q.replace(/[^a-zA-Z0-9]/g, "").length < 2) { setOpcoes([]); setCausas(["Digite pelo menos 2 letras ou números para buscar."]); setFeitaBusca(q); setBuscando(false); return; }
    const id = ++reqId.current;
    setBuscando(true);
    api.trocarItemOpcoes(pedidoId, q).then((r) => { if (id !== reqId.current) return; setOpcoes(r.itens); setCausas(r.motivos || []); setFeitaBusca(q); setSel(0); setNavegou(false); })
      .catch(() => { if (id === reqId.current) setCausas(["Não consegui consultar agora. Tente de novo."]); })
      .finally(() => { if (id === reqId.current) setBuscando(false); });
  };
  const limpar = () => { reqId.current++; setBusca(""); setOpcoes([]); setCausas([]); setFeitaBusca(""); setBuscando(false); setProd(null); setTam(""); setCor(""); };
  useEffect(() => {
    // busca automática ao digitar (pequeno atraso); a lista só é limpa quando o campo é apagado
    const q = busca.trim();
    if (q.length < 2) { if (!q) { reqId.current++; setOpcoes([]); setCausas([]); setFeitaBusca(""); setBuscando(false); } return; }
    const t = setTimeout(() => buscar(q), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line
  }, [busca, pedidoId]);
  // confere estoque/preço no servidor assim que o item novo está completo
  useEffect(() => {
    setVf(null); setMsg("");
    if (!prod || !tam || !cor || !(Number(qtd) >= 1)) return;
    let vivo = true;
    api.trocarItemEnviar(pedidoId, corpo({ verificar: true })).then((r) => { if (vivo) setVf(r); }).catch((e) => { if (vivo) setMsg((e as Error).message); });
    return () => { vivo = false; };
    // eslint-disable-next-line
  }, [prod, tam, cor, qtd]);

  // estoque limitado: só combinações com saldo; tamanho e cor dependem um do outro. Sob encomenda: tudo livre.
  const combos = prod?.limitado ? prod.combos || [] : null;
  const coresDoTam = (o: TrocaOpcao, t: string) => (o.limitado && o.combos ? o.cores.filter((c) => o.combos!.some((k) => k.tamanho_id === t && k.cor_id === c.id)) : o.cores);
  const disp = (t: string, c: string) => (combos ? combos.find((k) => k.tamanho_id === t && k.cor_id === c)?.qtd ?? 0 : null);
  const escolherTam = (o: TrocaOpcao, t: string) => { setTam(t); const cs = coresDoTam(o, t); setCor((atual) => (cs.some((c) => c.id === atual) ? atual : cs.length === 1 && o.limitado ? cs[0].id : "")); };
  const escolher = (o?: TrocaOpcao) => { if (!o) return; setProd(o); const t = o.limitado && o.tamanhos.length > 1 ? "" : o.tamanhos[0]?.id || ""; setTam(t); setCor(""); if (t) escolherTam(o, t); };
  const maxQtd = prod?.limitado && tam && cor ? disp(tam, cor) : null;
  useEffect(() => { if (maxQtd != null && maxQtd > 0 && Number(qtd) > maxQtd) setQtd(String(maxQtd)); }, [maxQtd, qtd]);
  const pronto = !!vf?.ok && !!motivo && (motivo !== "Outro motivo" || outro.trim().length >= 3) && !enviando;
  const trocar = async () => {
    if (!pronto || enviando) return;
    const aviso = (item.separadas ? `As ${item.separadas} peça(s) já separada(s) do item atual serão desfeitas e voltam ao estoque. ` : "") + "As etiquetas do item atual ficam anuladas (não valem mais) e as do item novo precisam ser impressas.";
    if (!(await dialog.confirmar({ titulo: "Trocar o item?", texto: `${item.produto} ${item.cor || ""} → ${prod?.nome} ${(prod?.cores.find((c) => c.id === cor)?.nome) || ""}. ${aviso}`, okLabel: "Trocar item", perigo: true }))) return;
    setEnviando(true); setMsg("");
    try { onFeito(await api.trocarItemEnviar(pedidoId, corpo())); }
    catch (e) { setMsg((e as Error).message || "Não consegui trocar."); }
    finally { setEnviando(false); }
  };
  const irEtiquetas = () => { window.open("/impressao-etiquetas?pedido=" + encodeURIComponent(numero) + (prod ? "&ref=" + encodeURIComponent(prod.cod) + "&cor=" + encodeURIComponent(prod.cores.find((c) => c.id === cor)?.nome || "") : ""), "_blank"); };

  return (
    <div className="rj-bg" onMouseDown={(e) => e.stopPropagation()}>
      <div className="rj" style={{ width: "min(720px,96vw)", height: "auto", maxHeight: "92vh" }}>
        <div className="rj-h"><b>Trocar item — pedido {numero}</b><button onClick={onFechar}>Fechar</button></div>
        <div className="rj-b">
          {feito ? (<>
            <div className="rj-k" style={{ borderColor: "var(--ds-teal)" }}><div><b>Item trocado.</b>
              <small>{feito.desbipadas ? `${feito.desbipadas} peça(s) separada(s) foram desfeitas. ` : ""}{feito.etiquetas_devolvidas?.length ? `Voltaram ao estoque: ${feito.etiquetas_devolvidas.join(", ")}. ` : ""}Valor do pedido: {brl(feito.valor_antes)} → {brl(feito.valor_depois)}.</small></div></div>
            <div className="rj-k" style={{ marginTop: 8, borderColor: "#d98a1a", background: "#fff8ec" }}><div><b>Reimprima as etiquetas do item novo.</b>
              <small>As etiquetas do item antigo não valem mais{feito.etiquetas_anuladas?.length ? " (" + feito.etiquetas_anuladas.join(", ") + ")" : ""}. Item novo: {feito.etiquetas_novas?.length ? feito.etiquetas_novas.join(", ") : "as etiquetas são geradas na impressão"}.</small></div></div>
          </>) : (<>
            <div className="rj-s">Item atual</div>
            <div className="rj-k"><div><b>{escrita(item.produto)}</b> · {escrita(item.cor)} · {item.tamanho} · qtd {item.qtd}
              {item.separadas ? <small>{item.separadas} de {item.pecas} peça(s) já separada(s): serão desfeitas (as etiquetas voltam ao estoque).</small> : null}</div></div>
            <div className="rj-s">Item novo</div>
            <div className="rj-g c2">
              <div className="rj-c s2"><span>Buscar produto (nome ou código)</span>
                <div style={{ display: "flex", gap: 6, alignItems: "stretch" }}>
                  <div style={{ position: "relative", flex: 1, display: "flex" }}>
                    <input style={{ flex: 1, paddingRight: 28 }} value={busca} onChange={(e) => { setBusca(e.target.value); setProd(null); setTam(""); setCor(""); }} onKeyDown={(e) => {
                      if (e.key === "Enter") { e.preventDefault(); if (navegou && !prod && opcoes[sel]) escolher(opcoes[sel]); else buscar(busca); return; }
                      if (e.key === "Escape") { if (busca) { e.stopPropagation(); limpar(); } return; }
                      if (prod || !opcoes.length) return;
                      if (e.key === "ArrowDown") { e.preventDefault(); setNavegou(true); setSel((v) => Math.min(opcoes.length - 1, v + 1)); }
                      else if (e.key === "ArrowUp") { e.preventDefault(); setNavegou(true); setSel((v) => Math.max(0, v - 1)); }
                    }} placeholder="Ex.: dalia, 1058, ed1058-p, montana cacau" autoFocus autoComplete="off" />
                    {busca && <button type="button" aria-label="Limpar" title="Limpar" onClick={limpar} style={{ position: "absolute", right: 4, top: "50%", transform: "translateY(-50%)", border: 0, background: "transparent", cursor: "pointer", color: "var(--ds-ink-3, #6b7280)", fontSize: 16, lineHeight: 1, padding: "2px 6px" }}>×</button>}
                  </div>
                  <button type="button" className="rj-btn pri" style={{ minWidth: 92 }} disabled={buscando && false} onClick={() => buscar(busca)}>{buscando ? "Buscando…" : "Buscar"}</button>
                </div>
              </div>
            </div>
            {!prod && opcoes.length > 0 && (
              <div role="listbox" style={{ border: "1px solid var(--ds-line)", borderRadius: 4, maxHeight: 230, overflow: "auto", marginTop: 6, background: "#fff", opacity: buscando ? 0.7 : 1 }}>
                {opcoes.map((o, i) => (
                  <button key={o.cod + o.grupo} role="option" aria-selected={i === sel} onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setSel(i)} onClick={() => escolher(o)}
                    style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", textAlign: "left", padding: "6px 10px", border: 0, borderBottom: "1px solid var(--ds-line)", background: i === sel ? "#eef4f4" : "transparent", cursor: "pointer", font: "inherit", fontSize: 13 }}>
                    <b style={{ minWidth: 86 }}>{destaque(o.cod, feitaBusca)}</b>
                    <span style={{ flex: 1, minWidth: 0 }}>{destaque(o.nome, feitaBusca)} <span className="ds-muted">{o.grupo}</span>
                      {o.limitado && <span className="ds-muted" style={{ display: "block", fontSize: 11.5 }}>{o.saldos && o.saldos.length ? o.saldos.map((x) => `${x.cor} ${x.tamanho}: ${x.qtd}`).join(" · ") : "sem saldo cadastrado"}</span>}</span>
                    <span className="ds-muted" style={{ whiteSpace: "nowrap", fontSize: 12 }}>{o.tipo || (o.limitado ? "Estoque" : "Sob encomenda")}{o.saldo != null ? " · saldo " + o.saldo : ""}</span>
                  </button>
                ))}
              </div>
            )}
            {!prod && !opcoes.length && !buscando && feitaBusca && busca.trim() === feitaBusca && (
              <div style={{ marginTop: 6, fontSize: 12.5 }}>
                <div className="ds-muted">Nenhum produto encontrado para "{feitaBusca}".</div>
                {causas.map((m, i) => <div key={i} style={{ marginTop: 3 }}>{m}</div>)}
              </div>
            )}
            {prod && (<>
              <div className="rj-k" style={{ marginTop: 6 }}><div><b>{prod.cod}</b> · {escrita(prod.nome)}<small>{prod.grupo}{prod.limitado ? " · estoque limitado (KT/ED): confere o saldo" : " · sob encomenda: sem limite de estoque"}</small></div><button className="rj-btn" style={{ marginLeft: "auto" }} onClick={() => { setProd(null); setTam(""); setCor(""); }}>Outro produto</button></div>
              <div className="rj-g" style={{ marginTop: 8 }}>
                <label className="rj-c s2"><span>Tamanho / composição</span><select value={tam} onChange={(e) => escolherTam(prod, e.target.value)}>{prod.limitado && prod.tamanhos.length > 1 && <option value="">Escolha o tamanho</option>}{prod.tamanhos.map((t) => <option key={t.id} value={t.id}>{t.medida}{t.preco ? " — " + brl(t.preco) : ""}{t.disp != null ? (t.disp > 0 ? " — " + t.disp + " em estoque" : " — SEM estoque") : ""}</option>)}</select></label>
                <label className="rj-c"><span>Quantidade</span><input type="number" min={1} max={maxQtd || 999} value={qtd} onChange={(e) => setQtd(e.target.value)} /></label>
                <label className="rj-c s2"><span>Cor</span><select value={cor} onChange={(e) => setCor(e.target.value)}><option value="">Escolha a cor</option>{(tam ? coresDoTam(prod, tam) : prod.limitado ? [] : prod.cores).map((c) => <option key={c.id} value={c.id}>{escrita(c.nome)}{prod.limitado && tam ? " — " + disp(tam, c.id) + " em estoque" : ""}</option>)}</select></label>
              </div>
            </>)}
            <div className="rj-s">Motivo</div>
            <div className="rj-g c2">
              <label className="rj-c"><span>Motivo da troca (obrigatório)</span><select value={motivo} onChange={(e) => setMotivo(e.target.value)}><option value="">Escolha o motivo</option>{motivos.map((m) => <option key={m} value={m}>{m}</option>)}</select></label>
              {motivo === "Outro motivo" && <label className="rj-c"><span>Explique</span><input value={outro} onChange={(e) => setOutro(e.target.value)} maxLength={200} /></label>}
            </div>
            {vf?.ok && <div className="rj-k" style={{ marginTop: 10, borderColor: "var(--ds-teal)" }}><div><b>Disponível.</b><small>{escrita(vf.produto)} {escrita(vf.cor)} {vf.tamanho}: {brl(vf.preco)} cada · valor do pedido {brl(vf.valor_antes)} → {brl(vf.valor_depois)}.</small></div></div>}
            {msg && <div className="rj-er" style={{ marginTop: 10 }}>{msg}</div>}
          </>)}
        </div>
        <div className="rj-f">
          <span className="sp" />
          {feito ? (<><button className="rj-btn" onClick={onFechar}>Fechar</button><button className="rj-btn pri" onClick={irEtiquetas}>Imprimir etiqueta do item novo</button></>)
            : (<><button className="rj-btn" onClick={onFechar}>Cancelar</button><button className="rj-btn pri" disabled={!pronto} onClick={trocar}>{enviando ? "Trocando…" : "Trocar item"}</button></>)}
        </div>
      </div>
    </div>
  );
}
