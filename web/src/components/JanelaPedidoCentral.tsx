// JANELA DO PEDIDO — Central de Pedidos e Produção. Abre em QUALQUER situação e é SÓ CONSULTA: não aprova, não libera produção, não move
// estoque. Reaproveita o que já existe (cliente, pedido, produção por setor, expedição) via GET /api/integracao/loja-pedidos/:id/completo.
// Abas desta etapa: Resumo · Produtos · Produção · Documentos. (Financeiro, Lembretes e Histórico entram nas próximas etapas.)
import { escrita } from "../../../src/escrita";
import { BotaoReposicaoDefeito } from "./ReposicaoDefeito";
import ClienteNome, { textoCliente } from "./ClienteNome";
import { RefProduto } from "./RefProduto";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, type LojaPedido, type LojaPedidoCompleto, type LembretePedido } from "../api";
import { dialog } from "../ds/dialog";

const brl = (v: unknown) => v == null ? "—" : "R$ " + (Number(v) || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// datetime-local (horário de Brasília) ⇄ UTC do banco ("AAAA-MM-DD HH:MM:SS")
const paraUtc = (local: string) => { const d = new Date(local + ":00-03:00"); return isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 19).replace("T", " "); };
const deUtc = (utc: string) => { const d = new Date(utc.replace(" ", "T") + "Z"); if (isNaN(d.getTime())) return ""; return new Date(d.getTime() - 3 * 3600 * 1000).toISOString().slice(0, 16); };
export type AbaPedido = "resumo" | "produtos" | "producao" | "documentos" | "financeiro" | "lembretes" | "historico";
// grupo: doc = menu Imprimir · op = menu Ações · main = ação principal do rodapé. "aba" = a ação só abre aquela aba da própria janela (acompanhar/consultar; não muda o pedido).
export interface AcaoJanela { id: string; label: string; grupo: "doc" | "op" | "main"; perigo?: boolean; ativo: boolean; motivo?: string; aba?: AbaPedido; onClick: () => void }
const dataHora = (em: unknown) => {
  const s = String(em || "").trim();
  if (!s) return "—";
  const iso = s.includes("T") ? s : s.replace(" ", "T");
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : iso + "Z");
  if (isNaN(d.getTime())) return s.slice(0, 16);
  return d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(",", "");
};
// Medida do produto: o tamanho do cadastro quando tem medida ("70X2.60"); senão tira do nome ("... 70X2.60 CM ...") — nunca mostra só "UN".
const medida = (tam: string | null, nome: string | null) => { const t = String(tam || "").trim(); if (/[0-9] *[xX] *[0-9]/.test(t)) return t.toUpperCase(); const m = String(nome || "").match(/([0-9]+(?:[.,][0-9]+)?) *[xX] *([0-9]+(?:[.,][0-9]+)?)/); return m ? `${m[1]}X${m[2]}`.toUpperCase() : t || "—"; };
const tipoNome = (nome: string | null) => { const m = String(nome || "").toUpperCase().match(/(?:^|[^A-Z])(PESEIRA|MANTA|ALMOFADA|ALM|CAPA)(?![A-Z])/); return m ? (m[1] === "PESEIRA" ? "Peseira" : m[1] === "MANTA" ? "Manta" : m[1] === "CAPA" ? "Capa" : "Almofada") : ""; };
const dataBr = (d: unknown) => { const m = String(d || "").match(/^([0-9]{4})-([0-9]{2})-([0-9]{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : "—"; };
const txt = (v: unknown) => { const s = String(v ?? "").trim(); return s || "—"; };
const dur = (seg: number) => { const m = Math.round((Number(seg) || 0) / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`; };

const FLUXO = [["aprovacao", "Aprovação"], ["tecelagem", "Tecelagem"], ["passadoria", "Passadoria"], ["corte", "Corte"], ["costura", "Costura"], ["revisao", "Revisão"], ["expedicao", "Expedição"], ["fiscal", "Fiscal"], ["transporte", "Transporte"]] as const;
const SETOR_NOME: Record<string, string> = { tecelagem: "Tecelagem", passadoria: "Passadoria", corte: "Corte", costura: "Costura", revisao: "Revisão", separacao: "Separação", estoque: "Estoque", expedicao: "Expedição", fiscal: "Fiscal", transporte: "Transporte" };
const STATUS_NOME: Record<string, string> = { aguardando: "Aguardando", fazendo: "Em andamento", pronto: "Pronto", defeito: "Com defeito" };

function Bloco({ titulo, children }: { titulo: string; children: ReactNode }) { return <div className="ds-pj-bl"><h4>{titulo}</h4>{children}</div>; }
function Lista({ itens }: { itens: [string, ReactNode][] }) { return <dl>{itens.map(([k, v]) => [<dt key={k + "t"}>{k}</dt>, <dd key={k + "d"}>{v}</dd>])}</dl>; }

export function JanelaPedidoCentral({ pedido, codigo, rotulo, syntech, tick, acoes, abaInicial, onPdf, onFechar }: {
  pedido: LojaPedido; codigo: string; rotulo: string; syntech: string; tick: number; acoes: AcaoJanela[]; abaInicial?: "resumo" | "lembretes";
  onPdf: (tipo: "producao" | "cliente") => void; onFechar: () => void;
}) {
  const [aba, setAba] = useState<AbaPedido>(abaInicial || "resumo");
  const [menu, setMenu] = useState<"" | "imp" | "acoes">("");
  const [sujo, setSujo] = useState(false); // formulário de lembrete aberto = alteração não salva
  const fecharRef = useRef<() => void>(() => {});
  const fechar = async () => {
    if (sujo && !(await dialog.confirmar({ titulo: "Fechar sem salvar?", texto: "Há um lembrete sendo editado que ainda não foi salvo. Se fechar agora, ele se perde.", perigo: true, okLabel: "Fechar mesmo assim" }))) return;
    onFechar();
  };
  fecharRef.current = fechar;
  const [recarga, setRecarga] = useState(0);
  const [d, setD] = useState<LojaPedidoCompleto | null>(null);
  const [erro, setErro] = useState("");
  useEffect(() => {
    let vivo = true;
    api.lojaPedidoCompleto(pedido.id).then((x) => { if (vivo) setD(x); }).catch((e) => { if (vivo) setErro((e as Error).message || "Não consegui carregar o pedido."); });
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") fecharRef.current(); };
    window.addEventListener("keydown", esc);
    return () => { vivo = false; window.removeEventListener("keydown", esc); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pedido.id, tick, recarga]);

  const ped = d?.pedido || {};
  const cli = d?.cliente || null;
  const itens = d?.itens || [];
  const pecas = itens.reduce((t, i) => t + (Number(i.qtd) || 0), 0);
  const totalItens = itens.reduce((t, i) => t + (Number(i.qtd) || 0) * (Number(i.valor_unit) || 0), 0);
  const prod = d?.producao;
  const endereco = cli ? [txt(cli.endereco) !== "—" ? String(cli.endereco) + (cli.numero ? ", " + cli.numero : "") : "", cli.complemento, cli.bairro].map((x) => String(x || "").trim()).filter(Boolean).join(" · ") : "";

  // Fluxo: por setor, "feito" se todas as partes já passaram dele, "atual" se alguma parte está nele.
  const idx = (s: string) => FLUXO.findIndex((f) => f[0] === s);
  const partes = prod?.partes || [];
  const min = partes.length ? Math.min(...partes.map((p) => idx(p.setor)).filter((i) => i >= 0), 99) : -1;
  const etapa = (k: string, i: number): { cls: string; sub: string } => {
    if (k === "aprovacao") return { cls: prod && prod.pedidos.length ? "ds-feito" : "", sub: prod && prod.pedidos.length ? "feita" : "" };
    const aqui = partes.filter((p) => p.setor === k);
    if (aqui.length) { const pausa = aqui.some((p) => p.pausado_em && p.status === "fazendo"); return { cls: pausa ? "ds-pausa" : "ds-atual", sub: (pausa ? "pausada · " : "") + aqui.reduce((t, p) => t + (Number(p.pecas) || 0), 0) + " peças" }; }
    if (partes.length && min > i) return { cls: "ds-feito", sub: "concluída" };
    if (k === "fiscal" || k === "transporte" || k === "expedicao") { const ex = (prod?.expedicao || []).find((e) => e.fase === k); if (ex) return { cls: "ds-atual", sub: ex.status }; }
    return { cls: "", sub: "" };
  };

  const itensImp = acoes.filter((a) => a.grupo === "doc" && a.ativo);
  const itensAcoes = acoes.filter((a) => a.grupo === "op" && a.ativo);
  const principal = acoes.find((a) => a.grupo === "main");
  const menuBtn = (k: "imp" | "acoes", nome: string, ico: ReactNode, lista: AcaoJanela[]) => !lista.length ? null : (
    <span className="ds-pj-menu">
      <button type="button" className="ds-btn ds-azul" aria-haspopup="menu" aria-expanded={menu === k} onClick={() => setMenu(menu === k ? "" : k)}>{ico}{nome}<svg width={12} height={12} fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path d="m6 15 6-6 6 6" /></svg></button>
      {menu === k ? <><span className="ds-pj-menu-bg" onMouseDown={() => setMenu("")} /><div className="ds-pj-menu-l" role="menu">{lista.map((a) => (
        <button key={a.id} type="button" role="menuitem" className={a.perigo ? "ds-pj-perigo" : ""} onClick={() => { setMenu(""); a.onClick(); }}>{a.label}</button>))}</div></> : null}
    </span>
  );
  const editar = (id: string, titulo: string) => { const a = acoes.find((x) => x.id === id); return a && a.ativo ? <button type="button" className="ds-eye" title={titulo} onClick={a.onClick}><svg width={13} height={13} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg></button> : null; };

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 70, display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(23,37,63,.20)" }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) fechar(); }}>
      <div className="ds-win ds-pj" role="dialog" aria-label="Pedido" onMouseDown={(e) => e.stopPropagation()}>
        <div className="ds-win-t" style={{ cursor: "default" }}>
          <span className="ds-tt">Pedido {codigo} · {textoCliente(pedido) || "—"}</span>
          <span className="ds-mw"><button className="ds-wc ds-cl" title="Fechar" onClick={fechar}><svg width={15} height={15} fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12" /></svg></button></span>
        </div>
        <div className="ds-pj-head">
          <div><span className="ds-label">Código</span><span className="ds-v">{codigo}</span></div>
          <div><span className="ds-label">Nº Syntech</span><span className="ds-v">{pedido.erp_numero ? String(pedido.erp_numero) : "—"}</span></div>
          <div style={{ gridColumn: "span 2" }}><span className="ds-label">Cliente</span><span className="ds-v"><ClienteNome c={pedido} /></span></div>
          <div><span className="ds-label">Situação</span><span className="ds-v">{rotulo}</span></div>
          <div><span className="ds-label">Setor atual</span><span className="ds-v">{pedido.prod_setor ? String(pedido.prod_setor) : "—"}</span></div>
          <div><span className="ds-label">Recebido em</span><span className="ds-v">{dataHora(pedido.created_at || pedido.data_pedido)}</span></div>
          <div><span className="ds-label">Previsão de entrega</span><span className="ds-v">{dataBr(pedido.data_entrega)}</span></div>
          <div><span className="ds-label">Valor total</span><span className="ds-v">{brl(pedido.valor_total)}</span></div>
          <div><span className="ds-label">Peças</span><span className="ds-v">{pedido.pecas ?? "—"}</span></div>
        </div>
        <div className="ds-win-tabs">
          {([["resumo", "Resumo"], ["produtos", "Produtos"], ["producao", "Produção"], ["documentos", "Documentos"], ["financeiro", "Financeiro"], ["lembretes", "Lembretes"], ["historico", "Histórico"]] as const)
            .filter(([k]) => k !== "financeiro" || !d || d.cap.financeiro).map(([k, n]) => (
            <button key={k} className={"ds-tab" + (aba === k ? " ds-on" : "")} onClick={() => setAba(k)}>{n}{k === "lembretes" && d && d.lembretes.some((l) => l.situacao === "pendente") ? " (" + d.lembretes.filter((l) => l.situacao === "pendente").length + ")" : ""}</button>
          ))}
        </div>
        <div className="ds-win-body">
          {erro ? <div className="ds-muted" style={{ padding: 18, color: "var(--ds-red)" }}>{erro}</div> : !d ? <div className="ds-muted" style={{ padding: 18 }}>Carregando…</div> : aba === "resumo" ? (
            <>
            <div className="ds-pj-g3">
              <Bloco titulo="Dados do cliente"><Lista itens={[
                ["Razão social", txt(cli?.razao_social || pedido.cliente_nome)], ["Nome fantasia", txt(cli?.fantasia || cli?.nome)], ["CNPJ", txt(cli?.cnpj || pedido.cliente_cnpj)],
                ["Inscrição estadual", txt(cli?.inscricao_estadual)], ["Endereço", txt(endereco)], ["Cidade / UF", txt([cli?.cidade, cli?.uf].filter(Boolean).join(" - "))], ["CEP", txt(cli?.cep)],
                ["Entrega (Syntech)", txt(cli?.endereco_entrega)], ["Cobrança (Syntech)", txt(cli?.endereco_cobranca)],
                ["Telefone", txt(cli?.telefone || ped.cliente_fone)], ["WhatsApp", txt(cli?.whatsapp)], ["E-mail", txt(cli?.email)], ["Contato", txt(cli?.contato)],
              ]} /></Bloco>
              <Bloco titulo="Dados comerciais"><Lista itens={[
                ["Representante", <span className="ds-pj-ed">{txt(pedido.vendedor || "Cliente direto")}{editar("rep", "Mudar representante")}</span>],
                ["Recebido em", dataHora(pedido.created_at || pedido.data_pedido)],
                ["Previsão de entrega", <span className="ds-pj-ed">{dataBr(pedido.data_entrega)}{editar("prev", "Alterar previsão de entrega")}</span>],
                ["Condição de pagamento", <span className="ds-pj-ed">{txt(ped.loja_forma_desc || ped.loja_cod_prazo)}{editar("cond", "Informar condição de pagamento")}</span>], ["Código Big Tricot", codigo], ["Nº Syntech", syntech],
                ["Aprovado para produção", dataHora(ped.producao_aprovada_em)],
              ]} /></Bloco>
              <Bloco titulo="Resumo de valores"><Lista itens={[
                ["Itens", String(itens.length)], ["Peças", String(pecas)], ["Valor dos produtos", brl(totalItens)],
                ...(() => { const j = Number(pedido.juros_pct) || 0, d = Number(pedido.desc_pct) || 0, fin = Number(pedido.valor_total) || 0; const cheio = d > 0 ? fin / (1 - d / 100) : fin; const r: [string, React.ReactNode][] = [];
                  if (j > 0) r.push(["Acréscimo do prazo (" + String(j).replace(".", ",") + "%)", brl(cheio - totalItens)]);
                  if (d > 0) r.push(["Desconto do representante (" + String(d).replace(".", ",") + "%)", "- " + brl(cheio - fin)]);
                  return r; })(),
                ["Valor faturado", <span className="ds-muted">aguardando integração com o Syntech</span>],
              ]} />
                <div className="ds-pj-total"><span>Valor total do pedido</span><b>{brl(pedido.valor_total)}</b></div>
              </Bloco>
            </div>
            <div style={{ marginTop: 14 }}><Bloco titulo="Observações do pedido">
              <div className="ds-pj-txt">{txt(ped.observacao)}</div>
              {pedido.devolvido_motivo ? <div className="ds-pj-txt" style={{ borderTop: "1px solid var(--ds-line)" }}>Devolvido ao representante em {dataHora(pedido.devolvido_em)}{pedido.devolvido_por ? " por " + pedido.devolvido_por : ""}: <b>{pedido.devolvido_motivo}</b></div> : null}
              {pedido.erp_sync_status === "erro" && pedido.erp_sync_erro ? <div className="ds-pj-txt" style={{ borderTop: "1px solid var(--ds-line)", color: "var(--ds-red)" }}>Erro ao enviar ao Syntech: {pedido.erp_sync_erro}</div> : null}
            </Bloco></div>
            <div style={{ marginTop: 14 }}><Bloco titulo="Acompanhamento do pedido">
              <div className="ds-pj-fluxo" style={{ margin: 0, border: 0, borderRadius: 0 }}>
                <button type="button" className="ds-pj-et ds-feito" onClick={() => setAba("producao")}><b>Recebido</b>{dataBr(String(pedido.created_at || pedido.data_pedido || "").slice(0, 10))}</button>
                {FLUXO.map(([k, n], i) => { const e = etapa(k, i); return <button type="button" key={k} className={"ds-pj-et " + e.cls} title="Ver na aba Produção" onClick={() => setAba("producao")}><b>{n}</b>{e.sub || "—"}</button>; })}
              </div>
            </Bloco></div>
            </>
          ) : aba === "produtos" ? (
            <div className="ds-pj-bl">
              <table className="ds-itab">
                <thead><tr><th>Referência</th><th>Produto</th><th>Cor</th><th>Tamanho</th><th className="ds-r">Qtd.</th><th className="ds-r">Valor unit.</th><th className="ds-r">Total</th><th>Origem</th></tr></thead>
                <tbody>{itens.map((it, i) => {
                  const ref = String(it.ref || "").toUpperCase();
                  const estoque = Number(it.kit) === 1 || ref.startsWith("KT") || ref.startsWith("ED") || /^PE\d/.test(ref) || /^(KC|KA|MC|MA|QC|QA)\d+-\d/.test(ref); // kit (QC/KC/MC/MA…) é pronta entrega
                  return <tr key={i}><td className="ds-ref"><RefProduto valor={it.ref} /></td><td>{escrita(it.produto) || "—"}</td><td>{escrita(it.cor_grade) || "—"}</td><td>{[tipoNome(it.produto), medida(it.tamanho || it.erp_tamanho, it.produto)].filter(Boolean).join(" ")}</td><td className="ds-r ds-num">{it.qtd}</td><td className="ds-r ds-num">{brl(it.valor_unit)}</td><td className="ds-r ds-num">{brl((Number(it.qtd) || 0) * (Number(it.valor_unit) || 0))}</td><td>{estoque ? "Estoque" : "Produção"}</td></tr>;
                })}</tbody>
              </table>
              <div className="ds-pj-tot"><span>{pecas} peças</span><span>Total dos itens: {brl(totalItens)}</span></div>
            </div>
          ) : aba === "producao" ? (
            <>
              <div className="ds-pj-fluxo">{FLUXO.map(([k, n], i) => { const e = etapa(k, i); return <div key={k} className={"ds-pj-et " + e.cls}><b>{n}</b>{e.sub || "—"}</div>; })}</div>
              {!prod || (!prod.pedidos.length && !partes.length) ? (
                <div className="ds-muted" style={{ padding: "8px 2px" }}>{pedido.producao_numero ? `Pedido ${pedido.producao_numero} aprovado, ainda sem etapas de produção registradas.` : "Este pedido ainda não foi aprovado para a produção."}</div>
              ) : (<>
                {prod.pedidos.map((x) => <div key={String(x.id)} style={{ margin: "0 0 8px" }}><BotaoReposicaoDefeito pedidoId={String(x.id)} />{prod.pedidos.length > 1 ? <span className="ds-muted"> {String(x.codigo_pai || x.numero_erp || "")}</span> : null}</div>)}
                <div className="ds-pj-bl"><table className="ds-itab">
                  <thead><tr><th>Parte</th><th>Setor</th><th>Situação</th><th className="ds-r">Peças</th><th>Responsável</th><th>Máquina</th><th>Início</th><th>Fim</th></tr></thead>
                  <tbody>{partes.map((p, i) => <tr key={i}><td>{p.parte}</td><td>{SETOR_NOME[p.setor] || p.setor}</td><td>{p.pausado_em && p.status === "fazendo" ? "Pausada" : STATUS_NOME[p.status] || p.status}</td><td className="ds-r ds-num">{p.pecas}</td><td>{txt(p.operador)}</td><td>{txt(p.maquina)}</td><td className="ds-num">{dataHora(p.iniciado_em)}</td><td className="ds-num">{dataHora(p.finalizado_em)}</td></tr>)}</tbody>
                </table></div>
                {prod.pecas && prod.pecas.total ? <p className="ds-muted" style={{ margin: "10px 2px 0" }}>Peças bipadas na Expedição: <b>{prod.pecas.bipadas || 0}</b> de {prod.pecas.total}.</p> : null}
                {prod.envios.length ? (<><div className="ds-pj-sub">Envios entre setores</div><div className="ds-pj-bl"><table className="ds-itab">
                  <thead><tr><th>Quando</th><th>Parte</th><th>De</th><th>Para</th><th className="ds-r">Peças</th><th>Tipo</th><th>Quem</th></tr></thead>
                  <tbody>{prod.envios.map((e, i) => <tr key={i}><td className="ds-num">{dataHora(e.em)}</td><td>{e.parte}</td><td>{SETOR_NOME[e.de_setor] || e.de_setor}</td><td>{SETOR_NOME[e.para_setor] || e.para_setor}</td><td className="ds-r ds-num">{e.pecas}</td><td>{Number(e.parcial) ? "Parcial" : "Total"}</td><td>{txt(e.por)}</td></tr>)}</tbody>
                </table></div></>) : null}
                {prod.pausas.length ? (<><div className="ds-pj-sub">Pausas</div><div className="ds-pj-bl"><table className="ds-itab">
                  <thead><tr><th>Setor</th><th>Motivo</th><th>Observação</th><th>Pausou</th><th>Retomou</th><th>Duração</th></tr></thead>
                  <tbody>{prod.pausas.map((x, i) => <tr key={i}><td>{SETOR_NOME[x.setor] || x.setor}</td><td>{x.motivo_nome}</td><td>{txt(x.observacao)}</td><td className="ds-num">{dataHora(x.iniciada_em)}</td><td className="ds-num">{x.retomada_em ? dataHora(x.retomada_em) : "em curso"}</td><td>{x.duracao_seg != null ? dur(x.duracao_seg) : "—"}</td></tr>)}</tbody>
                </table></div></>) : null}
                {prod.expedicao.length ? (<><div className="ds-pj-sub">Expedição, fiscal e transporte</div><div className="ds-pj-bl"><table className="ds-itab">
                  <thead><tr><th>Fase</th><th>Situação</th><th>Nota fiscal</th><th>Transportadora</th><th>Frete</th><th>Desde</th></tr></thead>
                  <tbody>{prod.expedicao.map((x, i) => <tr key={i}><td>{SETOR_NOME[x.fase] || x.fase}</td><td>{x.status}</td><td>{txt(x.nf_numero)}</td><td>{txt(x.transportadora)}</td><td>{txt(x.frete)}</td><td className="ds-num">{dataHora(x.entrou_em)}</td></tr>)}</tbody>
                </table></div></>) : null}
              </>)}
            </>
          ) : aba === "financeiro" ? (
            <div className="ds-pj-g">
              <Bloco titulo="Valores"><Lista itens={[["Valor original do pedido", brl(d.financeiro?.valor_original)], ["Valor atual", brl(d.financeiro?.valor_atual)], ["Condição de pagamento", txt(d.financeiro?.condicao)]]} /></Bloco>
              <Bloco titulo="Syntech e faturamento"><Lista itens={[["Nº Syntech", syntech], ["Situação no Syntech", d.financeiro?.erp_status != null ? ({ 1: "Registrado", 5: "Cancelado", 10: "Aprovado", 20: "Separado", 30: "Faturado" } as Record<number, string>)[d.financeiro.erp_status] || "status " + d.financeiro.erp_status : "—"], ["Faturamento", d.financeiro?.faturado ? "Faturado" + (d.financeiro.faturado_em ? " em " + dataHora(d.financeiro.faturado_em) : "") : "Ainda não faturado"], ["Nota fiscal", txt(d.financeiro?.nf)], ["Frete", txt(d.financeiro?.frete)]]} /></Bloco>
              <Bloco titulo="Ainda não disponível"><div className="ds-pj-txt" style={{ color: "var(--ds-muted)" }}>Valor faturado, diferença entre pedido e nota, descontos e acréscimos, parcelas, vencimentos, recebimentos, juros e saldo: indisponível. O Syntech ainda não entrega esses dados (o pedido só é considerado faturado quando o Syntech confirma o status Faturado).</div></Bloco>
            </div>
          ) : aba === "lembretes" ? (
            <Lembretes pedidoId={pedido.id} lista={d.lembretes} pode={d.cap.lembretes} onMudou={() => setRecarga((x) => x + 1)} onAberto={setSujo} />
          ) : aba === "historico" ? (
            !d.historico ? <div className="ds-muted" style={{ padding: 18 }}>Você não tem permissão para consultar o histórico.</div> : (
              <div className="ds-pj-bl"><table className="ds-itab">
                <thead><tr><th>Data e hora</th><th>Evento</th><th>Usuário</th><th>Alteração</th></tr></thead>
                <tbody>{d.historico.map((e, i) => <tr key={i}><td className="ds-num">{dataHora(e.em)}</td><td>{e.descricao}</td><td>{txt(e.usuario)}</td><td>{e.antes != null || e.depois != null ? `${e.antes ?? "—"} → ${e.depois ?? "—"}` : "—"}</td></tr>)}</tbody>
              </table></div>)
          ) : (
            <div className="ds-pj-g">
              <Bloco titulo="Documentos do pedido">
                <div style={{ padding: "12px", display: "flex", gap: 9, flexWrap: "wrap" }}>
                  {itensImp.length ? itensImp.map((x) => <button key={x.id} className="ds-btn ds-azul" onClick={x.onClick}>{x.label}</button>) : <span className="ds-muted">Você não tem permissão para imprimir documentos.</span>}
                </div>
                <div className="ds-pj-txt" style={{ color: "var(--ds-muted)" }}>Os PDFs são gerados na hora com os dados atuais do pedido. Abrir não altera nada.</div>
              </Bloco>
              <Bloco titulo="Nota fiscal e transporte"><Lista itens={[
                ["Nota fiscal", txt((prod?.expedicao || []).map((x) => x.nf_numero).filter(Boolean).join(", "))],
                ["Transportadora", txt((prod?.expedicao || []).map((x) => x.transportadora).filter(Boolean).join(", "))],
                ["Nº Syntech", syntech],
              ]} /></Bloco>
            </div>
          )}
        </div>
        <div className="ds-win-foot ds-pj-foot">
          <span className="ds-pj-fl"><b>{codigo}</b><span className="ds-muted">{rotulo}</span></span>
          <span className="ds-sp" />
          {menuBtn("imp", "Imprimir", <svg width={15} height={15} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><path d="M6 9V3h12v6M6 18H4a1 1 0 0 1-1-1v-6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6a1 1 0 0 1-1 1h-2M6 14h12v7H6Z" /></svg>, itensImp)}
          {menuBtn("acoes", "Ações", <svg width={15} height={15} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" /></svg>, itensAcoes)}
          {principal ? <button type="button" className="ds-btn ds-pri" disabled={!principal.ativo} title={principal.ativo ? "" : principal.motivo || ""} onClick={() => (principal.aba ? setAba(principal.aba) : principal.onClick())}>{principal.label}</button> : null}
          <button type="button" className="ds-btn ds-navy" onClick={fechar}>Fechar pedido</button>
        </div>
      </div>
    </div>
  );
}

// ───────────── LEMBRETES do pedido (nunca bloqueiam produção, expedição nem nenhuma ação) ─────────────
function Lembretes({ pedidoId, lista, pode, onMudou, onAberto }: { pedidoId: string; lista: LembretePedido[]; pode: boolean; onMudou: () => void; onAberto: (b: boolean) => void }) {
  const [form, setForm] = useState<{ id?: string; titulo: string; descricao: string; quando: string; resp: string; prior: string } | null>(null);
  const [usuarios, setUsuarios] = useState<string[]>([]);
  const [eu, setEu] = useState("");
  const [salvando, setSalvando] = useState(false);
  useEffect(() => { onAberto(!!form); return () => onAberto(false); /* eslint-disable-next-line */ }, [!!form]);
  useEffect(() => { if (pode) api.lojaLembreteUsuarios().then((x) => { setUsuarios(x.usuarios); setEu(x.eu); }).catch(() => {}); }, [pode]);
  const novo = () => setForm({ titulo: "", descricao: "", quando: "", resp: eu, prior: "normal" });
  async function salvar() {
    if (!form) return;
    const utc = paraUtc(form.quando);
    if (form.titulo.trim().length < 2) return dialog.erro("Lembrete", "Escreva o título do lembrete.");
    if (!utc) return dialog.erro("Lembrete", "Informe a data e a hora.");
    setSalvando(true);
    try {
      if (form.id) await api.lojaLembreteAcao(form.id, { titulo: form.titulo, descricao: form.descricao, vence_em: utc, responsavel: form.resp, prioridade: form.prior });
      else await api.lojaLembreteNovo(pedidoId, { titulo: form.titulo, descricao: form.descricao, vence_em: utc, responsavel: form.resp, prioridade: form.prior });
      setForm(null); onMudou();
    } catch (e) { dialog.erro("Lembrete", (e as Error).message || "Não consegui salvar."); }
    finally { setSalvando(false); }
  }
  async function acao(l: LembretePedido, a: string) {
    try { await api.lojaLembreteAcao(l.id, { acao: a }); onMudou(); } catch (e) { dialog.erro("Lembrete", (e as Error).message || "Não consegui concluir."); }
  }
  const sit = (l: LembretePedido) => l.situacao === "concluido" ? "Concluído" : l.situacao === "cancelado" ? "Cancelado" : l.atrasado ? "Atrasado" : "Pendente";
  return (
    <>
      {pode && !form ? <div style={{ marginBottom: 12 }}><button className="ds-btn ds-pri" onClick={novo}>Novo lembrete</button></div> : null}
      {form ? (
        <div className="ds-pj-bl" style={{ marginBottom: 14 }}><h4>{form.id ? "Editar lembrete" : "Novo lembrete"}</h4>
          <div style={{ padding: 12, display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(200px,1fr))", gap: 10 }}>
            <div className="ds-field" style={{ gridColumn: "1 / -1" }}><label>Título</label><input value={form.titulo} maxLength={120} onChange={(e) => setForm({ ...form, titulo: e.target.value })} /></div>
            <div className="ds-field" style={{ gridColumn: "1 / -1" }}><label>Descrição</label><textarea rows={2} maxLength={500} value={form.descricao} onChange={(e) => setForm({ ...form, descricao: e.target.value })} /></div>
            <div className="ds-field"><label>Data e hora</label><input type="datetime-local" value={form.quando} onChange={(e) => setForm({ ...form, quando: e.target.value })} /></div>
            <div className="ds-field"><label>Responsável</label><select value={form.resp} onChange={(e) => setForm({ ...form, resp: e.target.value })}>{[...new Set([eu, ...usuarios].filter(Boolean))].map((u) => <option key={u} value={u}>{u}</option>)}</select></div>
            <div className="ds-field"><label>Prioridade</label><select value={form.prior} onChange={(e) => setForm({ ...form, prior: e.target.value })}><option value="baixa">Baixa</option><option value="normal">Normal</option><option value="alta">Alta</option></select></div>
          </div>
          <div style={{ padding: "0 12px 12px", display: "flex", gap: 8 }}><button className="ds-btn ds-pri" disabled={salvando} onClick={salvar}>Salvar</button><button className="ds-btn ds-sec" onClick={() => setForm(null)}>Cancelar</button></div>
        </div>
      ) : null}
      {!lista.length ? <div className="ds-muted" style={{ padding: "6px 2px" }}>Nenhum lembrete neste pedido.</div> : (
        <div className="ds-pj-bl"><table className="ds-itab">
          <thead><tr><th>Título</th><th>Quando</th><th>Responsável</th><th>Prioridade</th><th>Situação</th><th>Criado por</th><th /></tr></thead>
          <tbody>{lista.map((l) => (
            <tr key={l.id}>
              <td><b>{l.titulo}</b>{l.descricao ? <div className="ds-muted" style={{ fontSize: 12 }}>{l.descricao}</div> : null}</td>
              <td className="ds-num">{dataHora(l.vence_em)}</td><td>{txt(l.responsavel)}</td><td>{l.prioridade === "alta" ? "Alta" : l.prioridade === "baixa" ? "Baixa" : "Normal"}</td>
              <td style={{ color: l.atrasado ? "var(--ds-red)" : undefined, fontWeight: l.atrasado ? 700 : undefined }}>{sit(l)}{l.concluido_em ? " · " + dataHora(l.concluido_em) : ""}</td>
              <td>{txt(l.criado_por)}<div className="ds-muted" style={{ fontSize: 12 }}>{dataHora(l.criado_em)}</div></td>
              <td style={{ whiteSpace: "nowrap", textAlign: "right" }}>{pode ? (l.situacao === "pendente" ? <>
                <button className="ds-btn ds-sec" onClick={() => acao(l, "concluir")}>Concluir</button>{" "}
                <button className="ds-btn ds-sec" onClick={() => setForm({ id: l.id, titulo: l.titulo, descricao: l.descricao || "", quando: deUtc(l.vence_em), resp: l.responsavel || eu, prior: l.prioridade })}>Editar</button>{" "}
                <button className="ds-btn ds-sec" onClick={() => acao(l, "cancelar")}>Cancelar</button></> : <button className="ds-btn ds-sec" onClick={() => acao(l, "reabrir")}>Reabrir</button>) : null}</td>
            </tr>))}</tbody>
        </table></div>
      )}
    </>
  );
}
