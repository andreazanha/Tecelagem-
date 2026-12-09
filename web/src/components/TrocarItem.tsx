// TROCAR ITEM — painel na janela do pedido (Separação › Produtos / Itens). Só aparece para quem tem a função "pedido.trocar_item".
// O servidor faz todas as travas (Syntech, produção em andamento, estoque, duplo clique); aqui é só a tela.
import { useEffect, useRef, useState } from "react";
import { api, type TrocaSituacao, type TrocaItemLinha, type TrocaOpcao, type TrocaResultado } from "../api";
import { dialog } from "../ds/dialog";

const brl = (n: number | null | undefined) => (Number(n) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dh = (s: string) => { const d = new Date(String(s).replace(" ", "T") + "Z"); return isNaN(d.getTime()) ? s : d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }); };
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
    if (busca.trim().length < 2) { setOpcoes([]); return; }
    const t = setTimeout(() => { api.trocarItemOpcoes(pedidoId, busca.trim()).then(setOpcoes).catch(() => setOpcoes([])); }, 300);
    return () => clearTimeout(t);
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
              <label className="rj-c s2"><span>Buscar produto (nome ou código)</span><input value={busca} onChange={(e) => { setBusca(e.target.value); setProd(null); setTam(""); setCor(""); }} placeholder="Ex.: Balls, KT1078, Montana" autoFocus /></label>
            </div>
            {!prod && opcoes.length > 0 && (
              <div style={{ border: "1px solid var(--ds-line)", borderRadius: 4, maxHeight: 190, overflow: "auto", marginTop: 6, background: "#fff" }}>
                {opcoes.map((o) => (
                  <button key={o.cod + o.grupo} onClick={() => { setProd(o); setTam(o.tamanhos[0]?.id || ""); setCor(""); }} style={{ display: "block", width: "100%", textAlign: "left", padding: "6px 10px", border: 0, borderBottom: "1px solid var(--ds-line)", background: "transparent", cursor: "pointer", font: "inherit", fontSize: 13 }}>
                    <b>{o.cod}</b> · {o.nome} <span className="ds-muted">{o.grupo}</span>{o.limitado ? <span className="ds-muted"> · estoque limitado</span> : null}
                  </button>
                ))}
              </div>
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
