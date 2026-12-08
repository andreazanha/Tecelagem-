// JANELA DO PEDIDO — Central de Pedidos e Produção. Abre em QUALQUER situação e é SÓ CONSULTA: não aprova, não libera produção, não move
// estoque. Reaproveita o que já existe (cliente, pedido, produção por setor, expedição) via GET /api/integracao/loja-pedidos/:id/completo.
// Abas desta etapa: Resumo · Produtos · Produção · Documentos. (Financeiro, Lembretes e Histórico entram nas próximas etapas.)
import { useEffect, useState, type ReactNode } from "react";
import { api, type LojaPedido, type LojaPedidoCompleto } from "../api";

const brl = (v: unknown) => "R$ " + (Number(v) || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dataHora = (em: unknown) => {
  const s = String(em || "").trim();
  if (!s) return "—";
  const iso = s.includes("T") ? s : s.replace(" ", "T");
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : iso + "Z");
  if (isNaN(d.getTime())) return s.slice(0, 16);
  return d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(",", "");
};
const dataBr = (d: unknown) => { const m = String(d || "").match(/^([0-9]{4})-([0-9]{2})-([0-9]{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : "—"; };
const txt = (v: unknown) => { const s = String(v ?? "").trim(); return s || "—"; };
const dur = (seg: number) => { const m = Math.round((Number(seg) || 0) / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`; };

const FLUXO = [["aprovacao", "Aprovação"], ["tecelagem", "Tecelagem"], ["passadoria", "Passadoria"], ["corte", "Corte"], ["costura", "Costura"], ["revisao", "Revisão"], ["expedicao", "Expedição"], ["fiscal", "Fiscal"], ["transporte", "Transporte"]] as const;
const SETOR_NOME: Record<string, string> = { tecelagem: "Tecelagem", passadoria: "Passadoria", corte: "Corte", costura: "Costura", revisao: "Revisão", separacao: "Separação", estoque: "Estoque", expedicao: "Expedição", fiscal: "Fiscal", transporte: "Transporte" };
const STATUS_NOME: Record<string, string> = { aguardando: "Aguardando", fazendo: "Em andamento", pronto: "Pronto", defeito: "Com defeito" };

function Bloco({ titulo, children }: { titulo: string; children: ReactNode }) { return <div className="ds-pj-bl"><h4>{titulo}</h4>{children}</div>; }
function Lista({ itens }: { itens: [string, ReactNode][] }) { return <dl>{itens.map(([k, v]) => [<dt key={k + "t"}>{k}</dt>, <dd key={k + "d"}>{v}</dd>])}</dl>; }

export function JanelaPedidoCentral({ pedido, codigo, rotulo, syntech, onPdf, onFechar }: {
  pedido: LojaPedido; codigo: string; rotulo: string; syntech: string;
  onPdf: (tipo: "producao" | "cliente") => void; onFechar: () => void;
}) {
  const [aba, setAba] = useState<"resumo" | "produtos" | "producao" | "documentos">("resumo");
  const [d, setD] = useState<LojaPedidoCompleto | null>(null);
  const [erro, setErro] = useState("");
  useEffect(() => {
    let vivo = true;
    api.lojaPedidoCompleto(pedido.id).then((x) => { if (vivo) setD(x); }).catch((e) => { if (vivo) setErro((e as Error).message || "Não consegui carregar o pedido."); });
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onFechar(); };
    window.addEventListener("keydown", esc);
    return () => { vivo = false; window.removeEventListener("keydown", esc); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pedido.id]);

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

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 85, display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(23,37,63,.20)" }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="ds-win ds-pj" role="dialog" aria-label="Pedido" onMouseDown={(e) => e.stopPropagation()}>
        <div className="ds-win-t" style={{ cursor: "default" }}>
          <span className="ds-tt">Pedido {codigo} · {pedido.cliente_nome || "—"}</span>
          <span className="ds-mw"><button className="ds-wc ds-cl" title="Fechar" onClick={onFechar}><svg width={15} height={15} fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12" /></svg></button></span>
        </div>
        <div className="ds-pj-head">
          <div><span className="ds-label">Código</span><span className="ds-v">{codigo}</span></div>
          <div><span className="ds-label">Nº Syntech</span><span className="ds-v">{pedido.erp_numero ? String(pedido.erp_numero) : "—"}</span></div>
          <div style={{ gridColumn: "span 2" }}><span className="ds-label">Cliente</span><span className="ds-v">{pedido.cliente_nome || "—"}</span></div>
          <div><span className="ds-label">Situação</span><span className="ds-v">{rotulo}</span></div>
          <div><span className="ds-label">Recebido em</span><span className="ds-v">{dataHora(pedido.created_at || pedido.data_pedido)}</span></div>
          <div><span className="ds-label">Previsão de entrega</span><span className="ds-v">{dataBr(pedido.data_entrega)}</span></div>
          <div><span className="ds-label">Valor total</span><span className="ds-v">{brl(pedido.valor_total)}</span></div>
          <div><span className="ds-label">Peças</span><span className="ds-v">{pedido.pecas ?? "—"}</span></div>
        </div>
        <div className="ds-win-tabs">
          {([["resumo", "Resumo"], ["produtos", "Produtos"], ["producao", "Produção"], ["documentos", "Documentos"]] as const).map(([k, n]) => (
            <button key={k} className={"ds-tab" + (aba === k ? " ds-on" : "")} onClick={() => setAba(k)}>{n}</button>
          ))}
        </div>
        <div className="ds-win-body">
          {erro ? <div className="ds-muted" style={{ padding: 18, color: "var(--ds-red)" }}>{erro}</div> : !d ? <div className="ds-muted" style={{ padding: 18 }}>Carregando…</div> : aba === "resumo" ? (
            <div className="ds-pj-g">
              <Bloco titulo="Dados do cliente"><Lista itens={[
                ["Razão social", txt(cli?.razao_social || pedido.cliente_nome)], ["Nome fantasia", txt(cli?.fantasia || cli?.nome)], ["CNPJ", txt(cli?.cnpj || pedido.cliente_cnpj)],
                ["Inscrição estadual", txt(cli?.inscricao_estadual)], ["Endereço", txt(endereco)], ["Cidade / UF", txt([cli?.cidade, cli?.uf].filter(Boolean).join(" - "))], ["CEP", txt(cli?.cep)],
                ["Telefone", txt(cli?.telefone || ped.cliente_fone)], ["WhatsApp", txt(cli?.whatsapp)], ["E-mail", txt(cli?.email)], ["Contato", txt(cli?.contato)],
              ]} /></Bloco>
              <Bloco titulo="Dados comerciais"><Lista itens={[
                ["Representante", txt(pedido.vendedor || "Cliente direto")], ["Recebido em", dataHora(pedido.created_at || pedido.data_pedido)], ["Previsão de entrega", dataBr(pedido.data_entrega)],
                ["Condição de pagamento", txt(ped.loja_forma_desc || ped.loja_cod_prazo)], ["Código Big Tricot", codigo], ["Nº Syntech", syntech],
                ["Aprovado para produção", dataHora(ped.producao_aprovada_em)],
              ]} /></Bloco>
              <Bloco titulo="Resumo de valores"><Lista itens={[
                ["Itens", String(itens.length)], ["Peças", String(pecas)], ["Soma dos itens", brl(totalItens)], ["Valor total do pedido", brl(pedido.valor_total)],
              ]} /></Bloco>
              <Bloco titulo="Observações">
                <div className="ds-pj-txt">{txt(ped.observacao)}</div>
                {pedido.devolvido_motivo ? <div className="ds-pj-txt" style={{ borderTop: "1px solid var(--ds-line)" }}>Devolvido ao representante em {dataHora(pedido.devolvido_em)}{pedido.devolvido_por ? " por " + pedido.devolvido_por : ""}: <b>{pedido.devolvido_motivo}</b></div> : null}
                {pedido.erp_sync_status === "erro" && pedido.erp_sync_erro ? <div className="ds-pj-txt" style={{ borderTop: "1px solid var(--ds-line)", color: "var(--ds-red)" }}>Erro ao enviar ao Syntech: {pedido.erp_sync_erro}</div> : null}
              </Bloco>
            </div>
          ) : aba === "produtos" ? (
            <div className="ds-pj-bl">
              <table className="ds-itab">
                <thead><tr><th>Referência</th><th>Produto</th><th>Cor</th><th>Tamanho</th><th className="ds-r">Qtd.</th><th className="ds-r">Valor unit.</th><th className="ds-r">Total</th><th>Origem</th></tr></thead>
                <tbody>{itens.map((it, i) => {
                  const ref = String(it.ref || "").toUpperCase();
                  const estoque = Number(it.kit) === 1 || ref.startsWith("KT") || ref.startsWith("ED");
                  return <tr key={i}><td className="ds-ref">{it.ref || "—"}</td><td>{it.produto || "—"}</td><td>{it.cor_grade || "—"}</td><td>{it.tamanho || it.erp_tamanho || "—"}</td><td className="ds-r ds-num">{it.qtd}</td><td className="ds-r ds-num">{brl(it.valor_unit)}</td><td className="ds-r ds-num">{brl((Number(it.qtd) || 0) * (Number(it.valor_unit) || 0))}</td><td>{estoque ? "Estoque" : "Produção"}</td></tr>;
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
          ) : (
            <div className="ds-pj-g">
              <Bloco titulo="Documentos do pedido">
                <div style={{ padding: "12px", display: "flex", gap: 9, flexWrap: "wrap" }}>
                  <button className="ds-btn ds-sec" onClick={() => onPdf("producao")}>PDF produção</button>
                  <button className="ds-btn ds-sec" onClick={() => onPdf("cliente")}>PDF cliente</button>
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
        <div className="ds-win-foot">
          <button className="ds-btn ds-sec" onClick={() => onPdf("producao")}>PDF produção</button>
          <button className="ds-btn ds-sec" onClick={() => onPdf("cliente")}>PDF cliente</button>
          <span className="ds-sp" />
          <button className="ds-btn ds-sec" onClick={onFechar}>Fechar</button>
        </div>
      </div>
    </div>
  );
}
