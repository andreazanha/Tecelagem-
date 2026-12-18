// REPOSIÇÃO POR DEFEITO — janela de solicitação, acompanhamento (PCP) e faixa dos setores. Só usa o Design System.
import { escrita } from "../../../src/escrita";
import { textoCliente } from "./ClienteNome";
import { useEffect, useState } from "react";
import { api, type DefReposicao, type DefPedido, type DefDados } from "../api";
import { dialog } from "../ds/dialog";
import { etiquetaPecaHtml } from "../etiquetaPeca";
import { dthora } from "../romaneiosUtil";

const SETORES: [string, string][] = [["tecelagem", "Tecelagem"], ["passadoria", "Passadoria"], ["corte", "Corte"], ["costura", "Costura"], ["revisao", "Revisão"]];
const nomeSetor = (s: string) => (s === "expedicao" ? "Expedição" : SETORES.find((x) => x[0] === s)?.[1] || s);
const SITUACAO: Record<string, string> = { solicitada: "Aguardando PCP", aprovada: "Em produção", concluida: "Concluída", cancelada: "Cancelada", substituida: "Refeita em outra" };
const falhou = (e: unknown) => dialog.erro("Não foi possível concluir", (e as Error).message);

const Fechar = ({ onClick }: { onClick: () => void }) => (
  <button type="button" className="ds-pw-x" title="fechar" onClick={onClick}>
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><path d="M18 6 6 18M6 6l12 12" /></svg>
  </button>
);

/** Peças agrupadas por produto/ref/cor/medida, para mostrar "2 × Almofada · Jeans · 55×35". */
function resumo(r: DefReposicao) {
  const m = new Map<string, { qtd: number; texto: string; ref: string }>();
  for (const p of r.pecas) {
    const k = [p.ref, p.produto, p.cor, p.tamanho, p.tipo].join("|");
    const x = m.get(k) || { qtd: 0, ref: p.ref || "—", texto: [p.tipo && !(p.produto || "").toUpperCase().startsWith(p.tipo.toUpperCase()) ? p.tipo : "", p.produto, p.cor, p.tamanho].filter(Boolean).join(" · ") };
    x.qtd++;
    m.set(k, x);
  }
  return [...m.values()];
}

function imprimirEtiquetas(r: DefReposicao) {
  const W = 50, H = 30;
  const corpo = r.pecas.map((p) => `<div class="pg">${etiquetaPecaHtml({ pedido: r.numero, nome: escrita(p.produto) || "Peça", tipoTam: [p.tipo, p.tamanho].filter(Boolean).join(" "), cor: escrita(p.cor) || "—", cliente: r.cliente_nome || "", codigo: p.codigo_atual }, W, H)}</div>`).join("");
  const w = window.open("", "_blank");
  if (!w) return void dialog.alerta("Permita a janela de impressão no navegador.");
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Etiquetas ${r.numero}</title><style>@page{size:${W}mm ${H}mm;margin:0}*{box-sizing:border-box}body{margin:0}.pg{width:${W}mm;height:${H}mm;padding:1.4mm 2.2mm;overflow:hidden;page-break-after:always}</style></head><body>${corpo}<script>window.onload=function(){window.print()}</script></body></html>`);
  w.document.close();
}

/* ── acompanhamento ─────────────────────────────────────────────────────────── */
export function ListaReposicoes({ reps, podeAprovar, onMudou, semPedido }: { reps: DefReposicao[]; podeAprovar: boolean; onMudou: () => void; semPedido?: boolean }) {
  const [ocupado, setOcupado] = useState("");
  const [aberta, setAberta] = useState("");
  const [costureiras, setCostureiras] = useState<string[]>([]);
  useEffect(() => {
    api.listarPrestadores().then((l) => setCostureiras(l.filter((x) => (x.servico || "") === "costura" && Number(x.ativo ?? 1) !== 0).map((x) => x.nome))).catch(() => {});
  }, []);

  async function fazer(r: DefReposicao, f: () => Promise<unknown>) {
    setOcupado(r.id);
    try { await f(); } catch (e) { await falhou(e); } finally { setOcupado(""); onMudou(); }
  }
  async function cancelar(r: DefReposicao) {
    const motivo = await dialog.perguntar(`Cancelar a reposição ${r.numero}? Escreva o motivo`);
    if (motivo) fazer(r, () => api.defeitoCancelar(r.id, motivo));
  }
  async function romaneio(r: DefReposicao) {
    const nome = costureiras.length
      ? await dialog.escolher("Romaneio da reposição " + r.numero, "Qual costureira vai refazer?", costureiras.map((c) => ({ valor: c, label: c })))
      : await dialog.perguntar("Nome da costureira");
    if (nome) fazer(r, () => api.defeitoRomaneio(r.id, nome));
  }
  async function pagar(r: DefReposicao) {
    const sim = await dialog.confirmar({ titulo: "Autorizar pagamento", texto: `O serviço refeito de ${r.numero} entra em "A pagar" pelo valor da tabela. Confirma?`, okLabel: "Autorizar" });
    if (sim) fazer(r, () => api.defeitoPagamento(r.id));
  }

  if (!reps.length) return <div className="tnv-vaz2">Nenhuma reposição por defeito.</div>;
  return (
    <div className="defr-lista">
      {reps.map((r) => {
        const i = SETORES.findIndex((s) => s[0] === r.setor_atual);
        const viva = r.status === "aprovada";
        const trava = ocupado === r.id;
        return (
          <div key={r.id} className={"defr-item defr-" + r.status}>
            <div className="defr-topo">
              <b>{r.numero}</b>
              <span className="defr-selo">Reposição por defeito · {r.tipo === "descarte" ? "peça descartada" : "retrabalho"}</span>
              {!semPedido && <span className="ds-muted">Pedido {r.pedido_numero || "—"} · {textoCliente(r) || "—"}</span>}
              <span className="defr-sit">{SITUACAO[r.status] || r.status}{viva ? ` · ${nomeSetor(r.setor_atual)}${r.andamento === "fazendo" ? " (fazendo)" : " (aguardando)"}` : ""}</span>
            </div>
            {resumo(r).map((x, n) => (
              <div key={n} className="defr-peca"><b>{x.qtd}×</b> <span className="ds-cod">{x.ref}</span> {x.texto}</div>
            ))}
            <div className="defr-info">
              Motivo: <b>{r.motivo}</b>{r.observacao ? ` — ${r.observacao}` : ""} · Defeito na {nomeSetor(r.setor_identificado)} · {dthora(r.criado_em)} por {r.criado_por || "—"} · Concluídas {r.qtd_concluida}/{r.qtd}
              {r.cancelamento_motivo ? ` · Cancelada: ${r.cancelamento_motivo}` : ""}
            </div>
            <div className="defr-acoes">
              {r.status === "solicitada" && podeAprovar && <button className="ds-btn ds-pri" disabled={trava} onClick={() => fazer(r, () => api.defeitoAprovar(r.id))}>Aprovar</button>}
              {viva && r.andamento !== "fazendo" && <button className="ds-btn ds-sec" disabled={trava} onClick={() => fazer(r, () => api.defeitoMover(r.id, { acao: "iniciar", de: r.setor_atual }))}>Iniciar</button>}
              {viva && r.setor_atual !== "revisao" && <button className="ds-btn ds-pri" disabled={trava} onClick={() => fazer(r, () => api.defeitoMover(r.id, { acao: "enviar", de: r.setor_atual }))}>Enviar para {SETORES[i + 1][1]}</button>}
              {viva && r.setor_atual === "revisao" && <button className="ds-btn ds-pri" disabled={trava} onClick={() => fazer(r, () => api.defeitoMover(r.id, { acao: "concluir", de: "revisao" }))}>Aprovar na revisão</button>}
              {viva && i > 0 && <button className="ds-btn ds-sec" disabled={trava} onClick={() => fazer(r, () => api.defeitoMover(r.id, { acao: "voltar", de: r.setor_atual }))}>Voltar para {SETORES[i - 1][1]}</button>}
              {viva && r.setor_atual === "costura" && !r.romaneio_novo && <button className="ds-btn ds-azul" disabled={trava} onClick={() => romaneio(r)}>Gerar romaneio</button>}
              {r.romaneio_novo && r.status !== "cancelada" && !r.pagamento_autorizado && <button className="ds-btn ds-sec" disabled={trava} onClick={() => pagar(r)}>Autorizar pagamento</button>}
              {r.pagamento_autorizado && <span className="ds-muted">Pagamento autorizado por {r.pagamento_autorizado}</span>}
              {(viva || r.status === "concluida") && <button className="ds-btn ds-sec" onClick={() => imprimirEtiquetas(r)}>Etiquetas</button>}
              <button className="ds-btn ds-sec" onClick={() => setAberta(aberta === r.id ? "" : r.id)}>Histórico</button>
              {(r.status === "solicitada" || (viva && podeAprovar)) && <button className="ds-btn ds-sec" disabled={trava} onClick={() => cancelar(r)}>Cancelar reposição</button>}
            </div>
            {aberta === r.id && (
              <div className="defr-hist">
                {r.eventos.map((e, n) => <div key={n}>{dthora(e.em)} · {e.acao}{e.setor ? " · " + nomeSetor(e.setor) : ""} · {e.por || "—"}</div>)}
                {r.pecas.map((p) => <div key={p.id}>Etiqueta {p.codigo_original}{p.codigo_atual !== p.codigo_original ? ` anulada → ${p.codigo_atual}` : " (mantida)"}</div>)}
                {r.romaneio_origem && <div>Romaneio de origem preservado no histórico do pedido.</div>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ── janela de solicitação ──────────────────────────────────────────────────── */
export function JanelaReposicaoDefeito({ pedidoId, setorInicial, onFechar, onMudou }: { pedidoId?: string; setorInicial?: string; onFechar: () => void; onMudou?: () => void }) {
  const [id, setId] = useState(pedidoId || "");
  const [busca, setBusca] = useState("");
  const [pedidos, setPedidos] = useState<DefPedido[]>([]);
  const [dados, setDados] = useState<DefDados | null>(null);
  const [perm, setPerm] = useState({ pedir: false, aprovar: false });
  const [sel, setSel] = useState<Record<string, string[]>>({});
  const [vendo, setVendo] = useState("");
  const [tipo, setTipo] = useState<"descarte" | "retrabalho">("descarte");
  const [achado, setAchado] = useState(setorInicial || "costura");
  const [inicio, setInicio] = useState("tecelagem");
  const [motivo, setMotivo] = useState("");
  const [obs, setObs] = useState("");
  const [rom, setRom] = useState("");
  const [salvando, setSalvando] = useState(false);

  useEffect(() => { api.defeitoLista().then((x) => setPerm({ pedir: x.podePedir, aprovar: x.podeAprovar })).catch(() => {}); }, []);
  useEffect(() => {
    if (id) return;
    const t = setTimeout(() => api.defeitoPedidos(busca).then(setPedidos).catch(falhou), 250);
    return () => clearTimeout(t);
  }, [id, busca]);
  const carregar = () => (id ? api.defeitoPedido(id).then(setDados).catch(falhou) : Promise.resolve());
  useEffect(() => { setDados(null); setSel({}); carregar(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const codigos = Object.values(sel).flat();
  const livres = (p: DefDados["produtos"][number]) => p.pecas.filter((x) => !x.solicitada);
  function definirQtd(p: DefDados["produtos"][number], n: number) {
    // primeiro as peças que ainda não estão em reposição; só depois as que já estão (defeito de novo)
    const ordem = [...livres(p)].sort((a, b) => Number(!!a.reposicao) - Number(!!b.reposicao));
    setSel((s) => ({ ...s, [p.chave]: ordem.slice(0, Math.max(0, Math.min(n || 0, ordem.length))).map((x) => x.codigo) }));
  }
  const marcar = (chave: string, cod: string) => setSel((s) => {
    const l = s[chave] || [];
    return { ...s, [chave]: l.includes(cod) ? l.filter((x) => x !== cod) : [...l, cod] };
  });

  async function enviar(aprovar: boolean) {
    if (!codigos.length) return void dialog.alerta("Informe quantas peças estão com defeito.");
    if (motivo.trim().length < 3) return void dialog.alerta("Escreva o motivo do defeito.");
    setSalvando(true);
    try {
      const r = await api.defeitoSolicitar({ pedido_id: id, codigos, tipo, motivo, observacao: obs, setor_identificado: achado, setor_inicio: inicio, romaneio_origem: rom || undefined, aprovar });
      setSel({}); setMotivo(""); setObs("");
      await carregar();
      onMudou?.();
      dialog.sucesso(r.numero, r.status === "aprovada" ? `Reposição aprovada e enviada para ${nomeSetor(inicio)}.` : "Reposição solicitada. Aguardando o PCP.");
    } catch (e) { await falhou(e); carregar(); } finally { setSalvando(false); }
  }

  const ped = dados?.pedido;
  return (
    <div className="ds-dlg-bg" onMouseDown={(e) => { if (e.target === e.currentTarget && !salvando) onFechar(); }}>
      <div className="ds-pw defr-janela" role="dialog" aria-modal="true" aria-label="Reposição por defeito">
        <div className="ds-pw-t"><span className="ds-pw-tt">Reposição por defeito</span><Fechar onClick={onFechar} /></div>
        {ped ? <div className="ds-pw-sub">Pedido <b>{ped.numero || "—"}</b> · <b>{textoCliente(ped) || "—"}</b></div> : null}
        <div className="ds-pw-b">
          {!id ? (
            <>
              <div className="ds-field"><label>Pedido em andamento</label><input autoFocus value={busca} placeholder="Número ou cliente" onChange={(e) => setBusca(e.target.value)} /></div>
              <div className="defr-pedidos">
                {pedidos.map((p) => <button key={p.id} type="button" onClick={() => setId(p.id)}><b>{p.numero || "—"}</b> {textoCliente(p) || "—"}</button>)}
                {!pedidos.length && <div className="tnv-vaz2">Nenhum pedido em produção encontrado.</div>}
              </div>
            </>
          ) : !dados ? <div className="tnv-vaz2">Carregando…</div> : (
            <>
              {!dados.elegivel && <div className="tnv-vaz2">{dados.msg}</div>}
              {dados.elegivel && perm.pedir && (
                <>
                  <table className="ds-table defr-tab">
                    <thead><tr><th>Referência</th><th>Produto · cor · medida</th><th>Pedido</th><th>Já repostas</th><th>Com defeito</th></tr></thead>
                    <tbody>
                      {dados.produtos.map((p) => [
                        <tr key={p.chave}>
                          <td className="ds-cod">{p.ref || "—"}</td>
                          <td><b>{[p.tipo && !p.produto.toUpperCase().startsWith(p.tipo.toUpperCase()) ? p.tipo : "", p.produto].filter(Boolean).join(" · ")}</b> · {escrita(p.cor) || "—"} · {p.tamanho || "—"}</td>
                          <td>{p.original}</td>
                          <td>{p.repostas}</td>
                          <td>
                            <input type="number" min={0} max={livres(p).length} value={(sel[p.chave] || []).length || ""} placeholder="0" aria-label={`Peças com defeito de ${p.produto} ${p.cor} ${p.tamanho}`} onChange={(e) => definirQtd(p, Number(e.target.value))} />
                            <button type="button" className="defr-link" onClick={() => setVendo(vendo === p.chave ? "" : p.chave)}>etiquetas</button>
                          </td>
                        </tr>,
                        vendo === p.chave ? (
                          <tr key={p.chave + "e"}><td colSpan={5}><div className="defr-cods">
                            {p.pecas.map((x) => (
                              <label key={x.codigo} title={x.reposicao ? "Em " + x.reposicao : ""}>
                                <input type="checkbox" disabled={x.solicitada} checked={(sel[p.chave] || []).includes(x.codigo)} onChange={() => marcar(p.chave, x.codigo)} />
                                {x.codigo}{x.reposicao ? ` (${x.reposicao})` : ""}
                              </label>
                            ))}
                          </div></td></tr>
                        ) : null,
                      ])}
                    </tbody>
                  </table>
                  <div className="defr-form">
                    <div className="ds-field"><label>O que fazer com a peça</label>
                      <select value={tipo} onChange={(e) => setTipo(e.target.value as "descarte")}>
                        <option value="descarte">Descartar e produzir outra (etiqueta nova)</option>
                        <option value="retrabalho">Retrabalhar a mesma peça (mesma etiqueta)</option>
                      </select></div>
                    <div className="ds-field"><label>Setor onde o defeito apareceu</label>
                      <select value={achado} onChange={(e) => setAchado(e.target.value)}>{[...SETORES, ["expedicao", "Expedição"]].map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></div>
                    <div className="ds-field"><label>Começar a reposição em</label>
                      <select value={inicio} onChange={(e) => setInicio(e.target.value)}>{SETORES.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></div>
                    {dados.romaneios.length > 0 && (
                      <div className="ds-field"><label>Romaneio da peça (opcional)</label>
                        <select value={rom} onChange={(e) => setRom(e.target.value)}>
                          <option value="">—</option>
                          {dados.romaneios.map((x) => <option key={x.id} value={x.id}>{x.numero || "—"} · {x.costureira || "—"}</option>)}
                        </select></div>
                    )}
                    <div className="ds-field defr-larga"><label>Motivo do defeito</label><input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: Ponto falhado" /></div>
                    <div className="ds-field defr-larga"><label>Observação</label><input value={obs} onChange={(e) => setObs(e.target.value)} /></div>
                  </div>
                </>
              )}
              <div className="ds-pw-lbl">Histórico de reposições deste pedido</div>
              <ListaReposicoes reps={dados.reposicoes} podeAprovar={perm.aprovar} semPedido onMudou={() => { carregar(); onMudou?.(); }} />
            </>
          )}
        </div>
        <div className="ds-df">
          {id && !pedidoId && <button className="ds-btn ds-sec" disabled={salvando} onClick={() => setId("")}>Outro pedido</button>}
          <button className="ds-btn ds-sec" disabled={salvando} onClick={onFechar}>Fechar</button>
          {dados?.elegivel && perm.pedir && <button className={"ds-btn " + (perm.aprovar ? "ds-sec" : "ds-pri")} disabled={salvando || !codigos.length} onClick={() => enviar(false)}>Solicitar ao PCP</button>}
          {dados?.elegivel && perm.aprovar && <button className="ds-btn ds-pri" disabled={salvando || !codigos.length} onClick={() => enviar(true)}>{salvando ? "Salvando…" : `Gerar e aprovar (${codigos.length})`}</button>}
        </div>
      </div>
    </div>
  );
}

/* ── botão (dentro do pedido) ───────────────────────────────────────────────── */
export function BotaoReposicaoDefeito({ pedidoId }: { pedidoId: string }) {
  const [aberta, setAberta] = useState(false);
  return (
    <>
      <button type="button" className="ds-btn ds-sec" onClick={() => setAberta(true)}>Reposição por defeito</button>
      {aberta && <JanelaReposicaoDefeito pedidoId={pedidoId} onFechar={() => setAberta(false)} />}
    </>
  );
}

/* ── faixa no topo dos setores e do PCP ─────────────────────────────────────── */
export function FaixaReposicoes({ setor, pcp }: { setor: string; pcp?: boolean }) {
  const [dados, setDados] = useState<{ reposicoes: DefReposicao[]; podePedir: boolean; podeAprovar: boolean } | null>(null);
  const [janela, setJanela] = useState(false);
  const [recolhida, setRecolhida] = useState(false);
  const [todas, setTodas] = useState(false);
  const carregar = () => api.defeitoLista(pcp ? { abertas: !todas } : { setor }).then(setDados).catch(() => {});
  useEffect(() => {
    carregar();
    const t = setInterval(carregar, 15000);
    return () => clearInterval(t);
  }, [setor, pcp, todas]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!dados) return null;
  const n = dados.reposicoes.length;
  return (
    <section className={"defr-faixa" + (n ? " defr-tem" : "")}>
      <div className="defr-cab">
        <b>Reposição por defeito</b>
        <span>{n ? `${n} ${pcp ? (todas ? "no total" : "em aberto") : "neste setor · prioridade"}` : "nenhuma agora"}</span>
        {pcp && <button type="button" className="defr-link" onClick={() => setTodas((v) => !v)}>{todas ? "só em aberto" : "ver concluídas e canceladas"}</button>}
        {n > 0 && <button type="button" className="defr-link" onClick={() => setRecolhida((v) => !v)}>{recolhida ? "mostrar" : "recolher"}</button>}
        {dados.podePedir && <button type="button" className="ds-btn ds-sec" onClick={() => setJanela(true)}>Informar defeito</button>}
      </div>
      {n > 0 && !recolhida && <ListaReposicoes reps={dados.reposicoes} podeAprovar={dados.podeAprovar} onMudou={carregar} />}
      {janela && <JanelaReposicaoDefeito setorInicial={pcp ? undefined : setor} onFechar={() => setJanela(false)} onMudou={carregar} />}
    </section>
  );
}
