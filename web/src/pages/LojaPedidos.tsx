// PEDIDOS DO CATÁLOGO — aba "Catálogo" da Central de Pedidos e Produção. Mesmas ações de antes (liberar, devolver, mudar
// representante, confirmar, reenviar, cancelar), no padrão do Design System. O controle do envio automático e o "excluir
// todos" ficam em Gestão de Catálogos › Configurações (só administrador).
import { useEffect, useMemo, useState } from "react";
import { api, type LojaPedido, type LojaPedidoItem, type ErpPendente } from "../api";
import { JanelaPedido, JanelaProduzirExplodir, JanelaEstoqueSyntech } from "./PedidosErp";
import MudarRepresentante from "../components/MudarRepresentante";
import DevolverPedido from "../components/DevolverPedido";
import { getUser, pode } from "../auth";
import { dialog } from "../ds/dialog";
import { verPdf } from "../ds/pdfView";

const brl = (v: number | null | undefined) => "R$ " + (Number(v) || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// O banco guarda os horários em UTC ("YYYY-MM-DD HH:MM:SS"). Aqui vira horário de Brasília.
const dataHora = (em: string | null | undefined) => {
  const s = String(em || "").trim();
  if (!s) return "—";
  const iso = s.includes("T") ? s : s.replace(" ", "T");
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : iso + "Z");
  if (isNaN(d.getTime())) return s.replace("T", " ").slice(0, 16);
  return d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(",", "");
};

type Grupo = "aguardando" | "devolvido" | "producao" | "enviando" | "syntech" | "erro" | "cancelado";
const ROTULO: Record<Grupo, string> = { aguardando: "Aguardando aprovação", devolvido: "Com o representante", producao: "Em produção", enviando: "Enviando ao Syntech", syntech: "No Syntech", erro: "Erro ao enviar", cancelado: "Cancelado" };
const BADGE: Record<Grupo, string> = { aguardando: "ds-lib", devolvido: "ds-paus", producao: "ds-tec", enviando: "ds-tec", syntech: "ds-prod", erro: "ds-paus", cancelado: "ds-lock" };
function grupoDe(p: LojaPedido): Grupo {
  if (p.devolvido_motivo) return "devolvido";
  if (p.erp_sync_status === "cancelado" || String(p.erp_canc || "").toUpperCase() === "S" || Number(p.erp_status) === 5) return "cancelado";
  if (p.erp_sync_status === "enviado" || p.erp_sync_status === "faturado") return "syntech";
  if (p.erp_sync_status === "erro") return "erro";
  if (p.erp_sync_status === "producao") return "producao";
  return Number(p.erp_liberado) === 1 ? "enviando" : "aguardando";
}
// STATUS lido no Syntech (códigos oficiais): 1=Registrado · 5=Cancelado · 10=Aprovado · 20=Separado · 30=Faturado.
const NOMES: Record<number, string> = { 1: "Registrado", 5: "Cancelado", 10: "Aprovado", 20: "Separado", 30: "Faturado" };
function noSyntech(p: LojaPedido): string {
  if (!p.erp_numero) return p.producao_numero ? "vai na Expedição" : "—";
  const n = String(p.erp_canc || "").toUpperCase() === "S" ? 5 : Number(p.erp_status);
  return "nº " + p.erp_numero + (p.erp_status == null && n !== 5 ? "" : " · " + (NOMES[n] || "status " + n));
}
const COLS = "40px 142px minmax(170px,1.4fr) minmax(130px,1fr) 70px 120px 104px minmax(190px,1.5fr) 150px";
// Data de entrega pedida (AAAA-MM-DD) → DD/MM/AAAA; sem data fica "—".
const dataBr = (d?: string | null) => { const m = String(d || "").match(/^([0-9]{4})-([0-9]{2})-([0-9]{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : "—"; };

export function LojaPedidos() {
  const [pedidos, setPedidos] = useState<LojaPedido[] | null>(null);
  const [marcados, setMarcados] = useState<string[]>([]); // pode marcar vários (explodir); com 1 marcado valem as ações de um pedido
  const sel = marcados.length === 1 ? marcados[0] : "";
  const setSel = (id: string) => setMarcados(id ? [id] : []);
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<"" | Grupo>("");
  const [rep, setRep] = useState("");
  const [agindo, setAgindo] = useState(false);
  const [ver, setVer] = useState<LojaPedido | null>(null);
  const [itens, setItens] = useState<LojaPedidoItem[] | null>(null);
  const [trocando, setTrocando] = useState<LojaPedido | null>(null);
  const [devolvendo, setDevolvendo] = useState<LojaPedido | null>(null);
  const [ponte, setPonte] = useState<{ status: string; ha_segundos: number | null } | null>(null);
  const admin = !!getUser()?.admin; // quem só confere (PCP) vê: itens, devolver, trazer de volta e aprovar
  const produz = pode(getUser(), "pedidos"); // enviar para a produção usa a mesma permissão da conferência
  const [produzir, setProduzir] = useState<ErpPendente | null>(null);
  const [explodir, setExplodir] = useState<ErpPendente[] | null>(null);
  const [estoqueWin, setEstoqueWin] = useState(false);
  async function abrirProducao(idProducao: string) {
    setAgindo(true);
    try { const x = (await api.erpPendentes()).find((y) => y.id === idProducao); if (x) setProduzir(x); else { dialog.erro("Pedidos do catálogo", "Esse pedido já saiu da fila de conferência."); carregar(); } }
    catch (e) { dialog.erro("Pedidos do catálogo", (e as Error).message || "Não consegui abrir."); }
    finally { setAgindo(false); }
  }

  async function abrirExplosao() {
    setAgindo(true);
    try {
      const fila = await api.erpPendentes();
      const alvo = marcadosPed.map((x) => fila.find((y) => y.id === x.producao_id));
      if (alvo.some((y) => !y)) { dialog.erro("Pedidos do catálogo", "Algum desses pedidos já saiu da fila de conferência. A lista foi atualizada."); carregar(); return; }
      setExplodir(alvo as ErpPendente[]);
    } catch (e) { dialog.erro("Pedidos do catálogo", (e as Error).message || "Não consegui abrir."); }
    finally { setAgindo(false); }
  }

  const carregar = () => {
    api.lojaPedidos().then((d) => setPedidos(d.pedidos || [])).catch(() => setPedidos((x) => x || []));
    fetch("/api/integracao/ponte-status", { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : null)).then((j) => { if (j) setPonte(j); }).catch(() => { /* mantém */ });
  };
  useEffect(() => { carregar(); const t = setInterval(carregar, 15000); return () => clearInterval(t); /* eslint-disable-next-line */ }, []);

  const todos = pedidos || [];
  const reps = useMemo(() => [...new Set(todos.map((p) => String(p.vendedor || "").trim()).filter(Boolean))].sort(), [todos]);
  const q = busca.trim().toLowerCase();
  const linhas = todos.filter((p) => (!filtro || grupoDe(p) === filtro) && (!rep || p.vendedor === rep) && (!q || String(p.cliente_nome || "").toLowerCase().includes(q) || String(p.cliente_cnpj || "").includes(q) || String(p.erp_numero || "").includes(q)));
  const p = linhas.find((x) => x.id === sel) || null;
  const marcadosPed = linhas.filter((x) => marcados.includes(x.id));
  const podeExplodir = produz && marcadosPed.length >= 2 && marcadosPed.every((x) => x.producao_id);
  const conta = (g: Grupo) => todos.filter((x) => grupoDe(x) === g).length;

  function abrirItens(x: LojaPedido) { setVer(x); setItens(null); api.lojaPedidoDetalhe(x.id).then((d) => setItens(d.itens || [])).catch(() => setItens([])); }
  async function agir(fn: () => Promise<unknown>) {
    setAgindo(true);
    try { await fn(); carregar(); } catch (e) { dialog.erro("Pedidos do catálogo", (e as Error).message || "Não consegui concluir."); }
    finally { setAgindo(false); }
  }
  // Reabre o PDF do pedido (a qualquer momento) para imprimir ou salvar: ficha de produção ou cópia do cliente.
  const abrirPdf = async (x: LojaPedido, tipo: "producao" | "cliente") => {
    try { verPdf(tipo === "producao" ? await api.pdfProducao(x.id) : await api.pdfCliente(x.id), `${tipo}-${x.producao_numero || x.erp_numero || x.id.slice(0, 8)}.pdf`); }
    catch (e) { dialog.erro(tipo === "producao" ? "Ficha de produção" : "Cópia do cliente", (e as Error).message || "Não consegui gerar o PDF."); }
  };
  const confirmar = async (titulo: string, texto: string, okLabel: string, fn: () => Promise<unknown>, perigo = false) => { if (await dialog.confirmar({ titulo, texto, okLabel, perigo })) await agir(fn); };

  const g = p ? grupoDe(p) : null;
  // aprovar manda para a produção: pedido esperando, ou já registrado no Syntech mas ainda sem produção
  const podeAprovar = !!p && !p.teste && !Number(p.reposicao) && !p.producao_numero && !p.devolvido_motivo && (g === "aguardando" || g === "erro" || (g === "syntech" && p.erp_sync_status === "enviado" && !(Number(p.erp_status) >= 10)));
  const podeDevolver = !!p && !p.devolvido_motivo && !!String(p.vendedor || "").trim() && !p.erp_numero && (p.erp_sync_status === "erro" || (p.erp_sync_status === "pendente" && Number(p.erp_liberado) !== 1));
  const stSyn = p && p.erp_status != null ? Number(p.erp_status) : null;
  const vivoNoSyntech = !!p && ((stSyn != null && stSyn >= 10) || p.erp_sync_status === "faturado");

  return (
    <div className="ds-fx">
      <div className="ds-kpis" style={{ gridTemplateColumns: "repeat(5,1fr)" }}>
        {(["aguardando", "devolvido", "producao", "syntech", "erro"] as Grupo[]).map((k) => (
          <button key={k} type="button" className={"ds-kpi" + (filtro === k ? " ds-on" : "")} onClick={() => { setFiltro(filtro === k ? "" : k); setMarcados([]); }}>
            <span style={{ display: "flex", flexDirection: "column", gap: 5 }}><span className="ds-kl">{ROTULO[k]}</span><span className="ds-kn" style={{ color: k === "erro" && conta(k) ? "var(--ds-red)" : "var(--ds-ink)" }}>{pedidos ? conta(k) : "…"}</span></span>
          </button>
        ))}
      </div>

      {ponte && ponte.status !== "ativa" && (
        <div className="ds-syncbar"><span className="ds-sdot" style={{ background: ponte.status === "atrasada" ? "var(--ds-orange)" : "var(--ds-red)" }} />
          <span><b>{ponte.status === "atrasada" ? "A ponte está atrasada" : "A ponte está parada: nenhum pedido está indo para o Syntech"}</b>
            <span className="ds-sk">{ponte.ha_segundos != null ? ` · último contato há ${Math.round(ponte.ha_segundos / 60)} min` : ""}</span></span></div>
      )}

      <div className="ds-toolbar">
        <div className="ds-field ds-grow"><label>Pesquisar por cliente, CNPJ ou número</label>
          <div className="ds-search"><svg width={16} height={16} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Ex.: Casa Bella" /></div>
        </div>
        <div className="ds-field" style={{ width: 200 }}><label>Situação</label>
          <select value={filtro} onChange={(e) => setFiltro(e.target.value as "" | Grupo)}><option value="">Todas</option>{(Object.keys(ROTULO) as Grupo[]).map((k) => <option key={k} value={k}>{ROTULO[k]}</option>)}</select>
        </div>
        <div className="ds-field" style={{ width: 200 }}><label>Representante</label>
          <select value={rep} onChange={(e) => setRep(e.target.value)}><option value="">Todos</option>{reps.map((r) => <option key={r} value={r}>{r}</option>)}</select>
        </div>
        <span className="ds-sp" />
        {(produz || admin) && <button className="ds-btn ds-sec" onClick={() => setEstoqueWin(true)}>Estoque Syntech</button>}
        <button className="ds-btn ds-sec" onClick={carregar}>Atualizar</button>
      </div>

      <div className="ds-table ds-fx-tab">
        <div className="ds-fx-scroll">
          <div style={{ minWidth: 1190 }}>
            <div className="ds-colh ds-dt-row ds-h" style={{ gridTemplateColumns: COLS }}>
              <span /><span>Recebido</span><span>Cliente</span><span>Representante</span><span className="ds-r">Peças</span><span className="ds-r">Total</span><span>Entrega</span><span>Situação</span><span>Syntech</span>
            </div>
            {!pedidos ? <div className="ds-muted" style={{ padding: 18 }}>Carregando…</div> : !linhas.length ? <div className="ds-muted" style={{ padding: "22px 16px" }}>{todos.length ? "Nenhum pedido com esses filtros." : "Nenhum pedido do catálogo."}</div> : linhas.map((x, i) => {
              const gx = grupoDe(x), on = marcados.includes(x.id);
              const nota = x.devolvido_motivo ? "Ajustar: " + x.devolvido_motivo : x.erp_sync_status === "erro" ? x.erp_sync_erro || "" : x.ajuste_motivo ? `Ajustado pelo representante (antes: ${x.ajuste_pecas_antes ?? 0} peças, ${brl(x.ajuste_total_antes)})` : "";
              return (
                <div key={x.id} data-id={x.id} className={"ds-row ds-dt-row ds-b" + (i % 2 ? " ds-alt" : "") + (on ? " ds-sel" : "") + (gx === "erro" ? " ds-late" : gx === "devolvido" ? " ds-paus" : gx === "aguardando" ? " ds-urg" : " ds-run")}
                  style={{ gridTemplateColumns: COLS, cursor: "pointer" }} onClick={() => setMarcados((m) => (m.includes(x.id) ? m.filter((y) => y !== x.id) : [...m, x.id]))} onDoubleClick={() => abrirItens(x)}>
                  <span className="ds-c"><button type="button" className={"ds-chk" + (on ? " ds-on" : "")} title="Selecionar" style={{ width: 20, height: 20 }} /></span>
                  <span className="ds-num">{dataHora(x.created_at || x.data_pedido)}</span>
                  <span className="ds-dt-cli"><span className="ds-cn">{x.teste ? "[TESTE] " : ""}{x.cliente_nome || "—"}</span><span className="ds-cs">{x.cliente_cnpj || "sem CNPJ"}</span></span>
                  <span>{x.vendedor || "Cliente direto"}</span>
                  <span className="ds-r ds-num" style={{ fontWeight: 700 }}>{x.pecas ?? "—"}</span>
                  <span className="ds-r ds-num">{brl(x.valor_total)}</span>
                  <span className="ds-num">{dataBr(x.data_entrega)}</span>
                  <span className="ds-dt-cli"><span className={"ds-badge " + (x.producao_id ? "ds-paus" : BADGE[gx])}>{x.producao_id ? "Aprovado · falta enviar" : ROTULO[gx]}{x.producao_numero ? " · " + x.producao_numero : ""}</span>{nota ? <span className="ds-cs" title={nota} style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "100%" }}>{nota}</span> : null}</span>
                  <span className="ds-num">{noSyntech(x)}</span>
                </div>
              );
            })}
          </div>
        </div>
        <div className="ds-actbar">
          <span className="ds-ai">{p ? <><b>{p.cliente_nome}</b> · <span className="ds-num">{p.pecas} peças</span></> : marcadosPed.length > 1 ? <><b>{marcadosPed.length} pedidos</b> · <span className="ds-num">{marcadosPed.reduce((t, x) => t + (Number(x.pecas) || 0), 0)} peças</span></> : "Selecione um pedido"}</span>
          <span className="ds-sp" />
          <button className="ds-btn ds-sec" disabled={!p} onClick={() => p && abrirItens(p)}>Ver itens</button>
          <button className="ds-btn ds-sec" disabled={!p} title="Abre o PDF da ficha de produção para imprimir ou salvar" onClick={() => p && abrirPdf(p, "producao")}>PDF produção</button>
          <button className="ds-btn ds-sec" disabled={!p} title="Abre o PDF da cópia do cliente para imprimir ou salvar" onClick={() => p && abrirPdf(p, "cliente")}>PDF cliente</button>
          {p?.devolvido_motivo
            ? <button className="ds-btn ds-sec" disabled={agindo} onClick={() => confirmar("Trazer o pedido de volta?", `Ele volta como estava e ${p.vendedor || "o representante"} não ajusta mais.`, "Trazer de volta", () => api.lojaDesfazerDevolucao(p.id))}>Trazer de volta</button>
            : <button className="ds-btn ds-out" disabled={!podeDevolver || agindo} onClick={() => p && setDevolvendo(p)}>Devolver ao representante</button>}
          {admin && <button className="ds-btn ds-sec" disabled={!p || !["pendente", "erro", "producao", "enviado", "faturado"].includes(p.erp_sync_status)} onClick={() => p && setTrocando(p)}>Mudar representante</button>}
          {admin && p?.erp_sync_status === "erro" && !p.producao_numero && <button className="ds-btn ds-sec" disabled={agindo} onClick={() => agir(() => api.lojaReenviar(p.id))}>Tentar de novo</button>}
          {admin && p?.erp_sync_status === "enviado" && <button className="ds-btn ds-sec" disabled={agindo} onClick={() => confirmar("Reenviar ao Syntech?", "Use só se você conferiu que o pedido NÃO está no Syntech. Ele entra de novo com outro número; se já estiver lá, vai duplicar.", "Reenviar", () => api.lojaReenviar(p.id, true), true)}>Reenviar</button>}
          {admin && <button className="ds-btn ds-danger" disabled={!p || vivoNoSyntech || agindo} onClick={() => p && confirmar("Cancelar este pedido?", "Apaga do nosso sistema e devolve o estoque reservado. Não mexe no Syntech.", "Cancelar pedido", () => api.lojaExcluir(p.id), true)}>Cancelar pedido</button>}
          {admin && p?.producao_numero && (p.erp_sync_status === "producao" || p.erp_sync_status === "erro") && <button className="ds-btn ds-sec" disabled={agindo} onClick={() => confirmar("Enviar ao Syntech agora?", "O normal é ir sozinho quando todas as peças forem bipadas na Expedição. Envie agora só se tiver certeza das quantidades.", "Enviar agora", () => api.lojaLiberar(p.id))}>Enviar ao Syntech agora</button>}
          {marcadosPed.length > 1 ? (
            <button className="ds-btn ds-pri" disabled={!podeExplodir || agindo} title={podeExplodir ? "" : "Só dá para explodir pedidos já aprovados (com “Aprovado · falta enviar”)"} onClick={abrirExplosao}>Explodir ({marcadosPed.length} pedidos)</button>
          ) : p && Number(p.reposicao) === 1
            ? <button className="ds-btn ds-pri" disabled={g !== "aguardando" || agindo} onClick={() => confirmar("Liberar a baixa de estoque?", "Vai ao Syntech sem título.", "Liberar envio", () => api.lojaLiberar(p.id))}>Liberar envio</button>
            : p?.producao_id && produz
            ? <button className="ds-btn ds-pri" disabled={agindo} onClick={() => abrirProducao(p.producao_id!)}>Enviar para produção</button>
            : <button className="ds-btn ds-pri" disabled={!podeAprovar || agindo} onClick={() => p && confirmar("Aprovar e mandar para a produção?", `${p.cliente_nome} · ${p.pecas} peças · ${brl(p.valor_total)}. Fica aqui como “Aprovado · falta enviar” até você enviar para a produção (1 pedido) ou explodir (vários). ${p.erp_numero ? "Já está no Syntech (nº " + p.erp_numero + ") e não será enviado de novo." : "Vai ao Syntech só quando todas as peças forem bipadas na Expedição."}`, "Aprovar", async () => { const r = await api.lojaAprovarProducao(p.id); dialog.sucesso("Pedido aprovado", `Número ${r.numero}. ${produz ? "Agora clique em “Enviar para produção” (ou marque vários e use Explodir)." : "Falta enviar para a produção (precisa da permissão de pedidos)."}`); })}>Aprovar para produção</button>}
        </div>
      </div>

      {ver && (
        <div className="rj-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) setVer(null); }}>
          <div className="rj" role="dialog" aria-label="Itens do pedido" style={{ width: "min(900px,96vw)", height: "auto", maxHeight: "90vh" }}>
            <div className="rj-h"><b>{ver.cliente_nome} · {ver.pecas} peças · {brl(ver.valor_total)}</b><button type="button" onClick={() => setVer(null)}>Fechar</button></div>
            <div className="rj-b" style={{ overflow: "auto" }}>
              {(ver.devolvido_motivo || ver.ajuste_motivo) && <p className="rj-nota" style={{ marginTop: 0 }}>{ver.devolvido_motivo ? <>Devolvido em {dataHora(ver.devolvido_em)}{ver.devolvido_por ? " por " + ver.devolvido_por : ""}: <b>{ver.devolvido_motivo}</b></> : <>Ajustado pelo representante. Pedido de ajuste: <b>{ver.ajuste_motivo}</b></>}</p>}
              {!itens ? <p className="rj-nota">Carregando itens…</p> : (
                <table className="rj-tb">
                  <thead><tr><th>Produto</th><th>Ref.</th><th>Cor</th><th>Tamanho</th><th className="r">Qtd.</th><th className="r">Preço</th></tr></thead>
                  <tbody>{itens.map((it, i) => <tr key={i}><td>{it.produto || "—"}</td><td>{it.ref || "—"}</td><td>{it.cor_grade || "—"}</td><td>{it.tamanho || it.erp_tamanho || "—"}</td><td className="r">{it.qtd}</td><td className="r">{brl(it.valor_unit)}</td></tr>)}</tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
      {produzir ? <JanelaPedido p={produzir} onFechar={() => { setProduzir(null); carregar(); }} onConcluido={(msg) => { setProduzir(null); carregar(); if (msg) dialog.sucesso("Produção", msg); }} toast={(m) => dialog.avisar("Produção", m)} /> : null}
      {explodir ? <JanelaProduzirExplodir pedidos={explodir} onFechar={() => { setExplodir(null); setMarcados([]); carregar(); }} onMudou={(_ids, msg) => { carregar(); if (msg) dialog.sucesso("Explosão", msg); }} /> : null}
      {estoqueWin ? <JanelaEstoqueSyntech onFechar={() => setEstoqueWin(false)} /> : null}
      {devolvendo ? <DevolverPedido pedido={devolvendo} onFechar={() => setDevolvendo(null)} onFeito={() => { setDevolvendo(null); carregar(); }} /> : null}
      {trocando ? <MudarRepresentante pedido={trocando} onFechar={() => setTrocando(null)} onFeito={() => { setTrocando(null); carregar(); }} /> : null}
    </div>
  );
}
