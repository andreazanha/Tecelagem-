// TROCAR ITEM — painel na janela do pedido (Separação › Produtos / Itens). Só aparece para quem tem a função "pedido.trocar_item".
// O servidor faz todas as travas (Syntech, produção em andamento, estoque, duplo clique); aqui é só a tela.
import { useEffect, useRef, useState } from "react";
import { api, type TrocaSituacao, type TrocaItemLinha, type TrocaOpcao, type TrocaResultado } from "../api";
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
  const [sit, setSit] = useState<TrocaSituacao | null>(null);
  const [erro, setErro] = useState("");
  const [alvo, setAlvo] = useState<TrocaItemLinha | null>(null);
  const [feito, setFeito] = useState<TrocaResultado | null>(null);
  const carregar = () => { api.trocarItemSituacao(pedidoId).then((s) => { setSit(s); setErro(""); }).catch((e) => setErro((e as Error).message || "Não consegui carregar.")); };
  useEffect(() => { setSit(null); carregar(); /* eslint-disable-next-line */ }, [pedidoId]);
  if (erro) return <div className="ds-muted" style={{ marginTop: 14, fontSize: 12.5 }}>Trocar item: {erro}</div>;
  if (!sit) return null;
  return (
    <div style={{ marginTop: 16 }}>
      <div className="tnv-ptbl-h">Trocar item do pedido</div>
      <div className="tnv-ptbl" style={{ display: "block" }}>
        {!sit.permitido ? <div style={{ padding: "10px 14px", fontSize: 13 }} className="ds-muted">{sit.bloqueio}</div> : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
            <thead><tr style={{ background: "#eef1f6", textAlign: "left" }}><th style={{ padding: "6px 10px" }}>Ref.</th><th>Produto</th><th>Cor</th><th>Tamanho</th><th style={{ textAlign: "right" }}>Qtde</th><th style={{ textAlign: "right", paddingRight: 10 }}>Ação</th></tr></thead>
            <tbody>
              {sit.itens.map((it) => (
                <tr key={it.id} style={{ borderTop: "1px solid var(--ds-line, #d9dee8)" }}>
                  <td style={{ padding: "6px 10px" }}>{it.ref}</td><td>{it.produto}</td><td>{it.cor}</td>
                  <td style={{ maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={it.tamanho || ""}>{it.tamanho}</td>
                  <td style={{ textAlign: "right" }}>{it.qtd}</td>
                  <td style={{ textAlign: "right", paddingRight: 10 }}>
                    {it.bloqueio
                      ? <span className="ds-muted" title={it.bloqueio} style={{ fontSize: 11.5 }}>Bloqueado: {it.bloqueio}</span>
                      : <button className="ds-btn ds-sm ds-sec" onClick={() => { setFeito(null); setAlvo(it); }}>Trocar</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {sit.historico.length > 0 && (<>
        <div className="tnv-ptbl-h" style={{ marginTop: 12 }}>Trocas já feitas neste pedido</div>
        <div className="tnv-ptbl" style={{ display: "block" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
            <tbody>
              {sit.historico.map((h) => (
                <tr key={h.id} style={{ borderTop: "1px solid var(--ds-line, #d9dee8)", verticalAlign: "top" }}>
                  <td style={{ padding: "6px 10px", whiteSpace: "nowrap" }}>{dh(h.criado_em)}<br /><span className="ds-muted">{h.usuario_nome}</span></td>
                  <td>{h.item_antigo.produto} {h.item_antigo.cor} {h.item_antigo.tamanho} ({h.item_antigo.qtd})<br />por <b>{h.item_novo.produto} {h.item_novo.cor} {h.item_novo.tamanho} ({h.item_novo.qtd})</b></td>
                  <td>{h.motivo}{h.etiquetas_devolvidas.length ? <><br /><span className="ds-muted">Voltaram ao estoque: {h.etiquetas_devolvidas.join(", ")}</span></> : null}</td>
                  <td style={{ textAlign: "right", paddingRight: 10, whiteSpace: "nowrap" }}>{brl(h.valor_antes)} → {brl(h.valor_depois)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>)}
      {alvo && <JanelaTroca pedidoId={pedidoId} numero={numero} item={alvo} motivos={sit.motivos} feito={feito}
        onFeito={(r) => { setFeito(r); carregar(); onTrocou?.(); }} onFechar={() => { setAlvo(null); setFeito(null); }} />}
    </div>
  );
}

function JanelaTroca({ pedidoId, numero, item, motivos, feito, onFeito, onFechar }: { pedidoId: string; numero: string; item: TrocaItemLinha; motivos: string[]; feito: TrocaResultado | null; onFeito: (r: TrocaResultado) => void; onFechar: () => void }) {
  const chave = useRef(novaChave());
  const [busca, setBusca] = useState("");
  const [opcoes, setOpcoes] = useState<TrocaOpcao[]>([]);
  const [oculto, setOculto] = useState(false);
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

  useEffect(() => {
    // A lista só é limpa quando o campo é apagado. Resposta velha nunca sobrescreve a nova (vivo) e uma falha de rede não esvazia a lista.
    const q = busca.trim();
    if (q.length < 2) { setOpcoes([]); setOculto(false); setFeitaBusca(""); setBuscando(false); return; }
    let vivo = true;
    setBuscando(true);
    const t = setTimeout(() => {
      api.trocarItemOpcoes(pedidoId, q).then((r) => { if (!vivo) return; setOpcoes(r.itens); setOculto(r.oculto); setFeitaBusca(q); setSel(0); }).catch(() => {}).finally(() => { if (vivo) setBuscando(false); });
    }, 200);
    return () => { vivo = false; clearTimeout(t); };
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

  const escolher = (o?: TrocaOpcao) => { if (!o) return; setProd(o); setTam(o.tamanhos[0]?.id || ""); setCor(""); };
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
  const irEtiquetas = () => { window.open("/impressao-etiquetas?pedido=" + encodeURIComponent(numero), "_blank"); };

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
            <div className="rj-k"><div><b>{item.produto}</b> · {item.cor} · {item.tamanho} · qtd {item.qtd}
              {item.separadas ? <small>{item.separadas} de {item.pecas} peça(s) já separada(s): serão desfeitas (as etiquetas voltam ao estoque).</small> : null}</div></div>
            <div className="rj-s">Item novo</div>
            <div className="rj-g c2">
              <label className="rj-c s2"><span>Buscar produto (nome ou código)</span><input value={busca} onChange={(e) => { setBusca(e.target.value); setProd(null); setTam(""); setCor(""); }} onKeyDown={(e) => {
                if (prod || !opcoes.length) { if (e.key === "Escape" && busca) { e.stopPropagation(); setBusca(""); } return; }
                if (e.key === "ArrowDown") { e.preventDefault(); setSel((v) => Math.min(opcoes.length - 1, v + 1)); }
                else if (e.key === "ArrowUp") { e.preventDefault(); setSel((v) => Math.max(0, v - 1)); }
                else if (e.key === "Enter") { e.preventDefault(); escolher(opcoes[sel]); }
                else if (e.key === "Escape") { e.stopPropagation(); setBusca(""); }
              }} placeholder="Ex.: dalia, 1058, ed1058, montana cacau" autoFocus autoComplete="off" /></label>
            </div>
            {!prod && opcoes.length > 0 && (
              <div role="listbox" style={{ border: "1px solid var(--ds-line)", borderRadius: 4, maxHeight: 230, overflow: "auto", marginTop: 6, background: "#fff", opacity: buscando ? 0.7 : 1 }}>
                {opcoes.map((o, i) => (
                  <button key={o.cod + o.grupo} role="option" aria-selected={i === sel} onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setSel(i)} onClick={() => escolher(o)}
                    style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", textAlign: "left", padding: "6px 10px", border: 0, borderBottom: "1px solid var(--ds-line)", background: i === sel ? "#eef4f4" : "transparent", cursor: "pointer", font: "inherit", fontSize: 13 }}>
                    <b style={{ minWidth: 86 }}>{destaque(o.cod, feitaBusca)}</b>
                    <span style={{ flex: 1 }}>{destaque(o.nome, feitaBusca)} <span className="ds-muted">{o.grupo}</span></span>
                    <span className="ds-muted" style={{ whiteSpace: "nowrap", fontSize: 12 }}>{o.tipo || (o.limitado ? "Estoque" : "Sob encomenda")}{o.saldo != null ? " · saldo " + o.saldo : ""}</span>
                  </button>
                ))}
              </div>
            )}
            {!prod && !opcoes.length && !buscando && feitaBusca && busca.trim() === feitaBusca && (
              <div className="ds-muted" style={{ marginTop: 6, fontSize: 12.5 }}>Nenhum produto encontrado para "{feitaBusca}".{oculto ? " Esse código existe, mas está oculto ou aguardando publicação no catálogo." : ""}</div>
            )}
            {prod && (<>
              <div className="rj-k" style={{ marginTop: 6 }}><div><b>{prod.cod}</b> · {prod.nome}<small>{prod.grupo}{prod.limitado ? " · estoque limitado (KT/ED): confere o saldo" : " · sob encomenda: sem limite de estoque"}</small></div><button className="rj-btn" style={{ marginLeft: "auto" }} onClick={() => { setProd(null); setTam(""); setCor(""); }}>Outro produto</button></div>
              <div className="rj-g" style={{ marginTop: 8 }}>
                <label className="rj-c s2"><span>Tamanho / composição</span><select value={tam} onChange={(e) => setTam(e.target.value)}>{prod.tamanhos.map((t) => <option key={t.id} value={t.id}>{t.medida}{t.preco ? " — " + brl(t.preco) : ""}</option>)}</select></label>
                <label className="rj-c"><span>Quantidade</span><input type="number" min={1} max={999} value={qtd} onChange={(e) => setQtd(e.target.value)} /></label>
                <label className="rj-c s2"><span>Cor</span><select value={cor} onChange={(e) => setCor(e.target.value)}><option value="">Escolha a cor</option>{prod.cores.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>
              </div>
            </>)}
            <div className="rj-s">Motivo</div>
            <div className="rj-g c2">
              <label className="rj-c"><span>Motivo da troca (obrigatório)</span><select value={motivo} onChange={(e) => setMotivo(e.target.value)}><option value="">Escolha o motivo</option>{motivos.map((m) => <option key={m} value={m}>{m}</option>)}</select></label>
              {motivo === "Outro motivo" && <label className="rj-c"><span>Explique</span><input value={outro} onChange={(e) => setOutro(e.target.value)} maxLength={200} /></label>}
            </div>
            {vf?.ok && <div className="rj-k" style={{ marginTop: 10, borderColor: "var(--ds-teal)" }}><div><b>Disponível.</b><small>{vf.produto} {vf.cor} {vf.tamanho}: {brl(vf.preco)} cada · valor do pedido {brl(vf.valor_antes)} → {brl(vf.valor_depois)}.</small></div></div>}
            {msg && <div className="rj-er" style={{ marginTop: 10 }}>{msg}</div>}
          </>)}
        </div>
        <div className="rj-f">
          <span className="sp" />
          {feito ? (<><button className="rj-btn" onClick={onFechar}>Fechar</button><button className="rj-btn pri" onClick={irEtiquetas}>Abrir impressão de etiquetas</button></>)
            : (<><button className="rj-btn" onClick={onFechar}>Cancelar</button><button className="rj-btn pri" disabled={!pronto} onClick={trocar}>{enviando ? "Trocando…" : "Trocar item"}</button></>)}
        </div>
      </div>
    </div>
  );
}
