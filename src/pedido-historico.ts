// HISTÓRICO do pedido do catálogo (Central de Pedidos). Só registros REAIS: o que foi gravado em pedido_historico a partir de agora
// + o que o sistema já guardava (devoluções, troca de representante, produção por setor, envios, pausas, lembretes, datas do Syntech).
import type { Env } from "./index";
import { idsDeProducao } from "./loja-pedido-central";

export interface EventoHist { em: string; tipo: string; descricao: string; usuario: string | null; antes?: string | null; depois?: string | null }

// Grava uma linha de histórico. Nunca derruba a ação principal.
export async function registrar(env: Env, pedidoId: string, tipo: string, descricao: string, usuario: string | null, antes?: string | null, depois?: string | null): Promise<void> {
  try {
    await env.DB.prepare("INSERT INTO pedido_historico (pedido_id, tipo, descricao, antes, depois, usuario) VALUES (?,?,?,?,?,?)")
      .bind(pedidoId, tipo, descricao, antes ?? null, depois ?? null, usuario).run();
  } catch { /* o histórico nunca bloqueia a operação */ }
}

const SET: Record<string, string> = { tecelagem: "Tecelagem", passadoria: "Passadoria", corte: "Corte", costura: "Costura", revisao: "Revisão", separacao: "Separação", estoque: "Estoque", expedicao: "Expedição", fiscal: "Fiscal", transporte: "Transporte" };
const ST: Record<string, string> = { aguardando: "aguardando", fazendo: "iniciado", pronto: "finalizado", defeito: "marcado com defeito" };
const NOMES_SYN: Record<number, string> = { 1: "Registrado", 5: "Cancelado", 10: "Aprovado", 20: "Separado", 30: "Faturado" };

export async function linhaDoTempo(env: Env, ped: Record<string, unknown>): Promise<EventoHist[]> {
  const id = String(ped.id);
  const out: EventoHist[] = [];
  const add = (em: unknown, tipo: string, descricao: string, usuario?: unknown, antes?: unknown, depois?: unknown) => {
    const e = String(em || "").trim(); if (!e) return;
    out.push({ em: e, tipo, descricao, usuario: usuario ? String(usuario) : null, antes: antes == null ? null : String(antes), depois: depois == null ? null : String(depois) });
  };
  add(ped.created_at || ped.data_pedido, "recebido", "Pedido recebido do catálogo", ped.vendedor || "Cliente");
  const reg = (await env.DB.prepare("SELECT tipo, descricao, antes, depois, usuario, em FROM pedido_historico WHERE pedido_id=? ORDER BY id").bind(id).all<EventoHist>()).results || [];
  for (const r of reg) add(r.em, r.tipo, r.descricao, r.usuario, r.antes, r.depois);
  // aprovação: só deriva da data se não houver registro (pedidos anteriores ao histórico)
  if (ped.producao_aprovada_em && !reg.some((r) => r.tipo === "aprovado_producao")) add(ped.producao_aprovada_em, "aprovado_producao", "Aprovado para produção" + (ped.producao_numero ? " (" + ped.producao_numero + ")" : ""));
  if (ped.erp_status_em && ped.erp_status != null) add(ped.erp_status_em, "syntech", "Status no Syntech: " + (NOMES_SYN[Number(ped.erp_status)] || "status " + ped.erp_status) + (ped.erp_numero ? " (nº " + ped.erp_numero + ")" : ""));
  const dev = (await env.DB.prepare("SELECT motivo, por, em, encerrada_em, como FROM loja_pedido_devolucao WHERE pedido_id=? ORDER BY id").bind(id).all<{ motivo: string; por: string | null; em: string; encerrada_em: string | null; como: string | null }>()).results || [];
  for (const d of dev) {
    if (!reg.some((r) => r.tipo === "devolvido" && r.em === d.em)) add(d.em, "devolvido", "Devolvido ao representante: " + d.motivo, d.por);
    if (d.encerrada_em) add(d.encerrada_em, "devolucao_fim", d.como === "reenviado" ? "Representante ajustou e reenviou o pedido" : d.como === "desfeita" ? "Devolução desfeita pelo PCP" : "Devolução encerrada");
  }
  const rep = (await env.DB.prepare("SELECT de, para, usuario, quando FROM loja_pedido_rep_troca WHERE pedido_id=? ORDER BY id").bind(id).all<{ de: string | null; para: string; usuario: string | null; quando: string }>()).results || [];
  for (const r of rep) if (!reg.some((x) => x.tipo === "representante" && x.em === r.quando)) add(r.quando, "representante", "Representante alterado", null, r.de || "—", r.para);
  const lem = (await env.DB.prepare("SELECT titulo, criado_por, criado_em, situacao, concluido_em, concluido_por FROM pedido_lembretes WHERE pedido_id=?").bind(id).all<{ titulo: string; criado_por: string | null; criado_em: string; situacao: string; concluido_em: string | null; concluido_por: string | null }>()).results || [];
  for (const l of lem) { add(l.criado_em, "lembrete", "Lembrete criado: " + l.titulo, l.criado_por); if (l.concluido_em) add(l.concluido_em, "lembrete", (l.situacao === "cancelado" ? "Lembrete cancelado: " : "Lembrete concluído: ") + l.titulo, l.concluido_por); }
  // produção (setores, envios parciais, pausas)
  const num = String(ped.producao_numero || "");
  const ids = num ? (await idsDeProducao(env, [num])).get(num) || [] : [];
  for (const pid of ids) {
    const ev = (await env.DB.prepare("SELECT parte, setor, status, operador, em FROM producao_eventos WHERE pedido_id=? AND parte!='_envio' ORDER BY id").bind(pid).all<{ parte: string; setor: string; status: string; operador: string | null; em: string }>()).results || [];
    for (const e of ev) add(e.em, "producao", (SET[e.setor] || e.setor) + ": " + (ST[e.status] || e.status), e.operador);
    const en = (await env.DB.prepare("SELECT parte, de_setor, para_setor, pecas, parcial, por, em FROM producao_envios WHERE pedido_id=? ORDER BY id").bind(pid).all<{ parte: string; de_setor: string; para_setor: string; pecas: number; parcial: number; por: string | null; em: string }>()).results || [];
    for (const e of en) add(e.em, "producao", (Number(e.parcial) ? "Envio parcial" : "Envio") + " de " + e.pecas + " peças: " + (SET[e.de_setor] || e.de_setor) + " → " + (SET[e.para_setor] || e.para_setor), e.por);
    const pa = (await env.DB.prepare("SELECT setor, motivo_nome, observacao, iniciada_em, iniciada_por, retomada_em, retomada_por FROM producao_pausas WHERE pedido_id=? ORDER BY iniciada_em").bind(pid).all<{ setor: string; motivo_nome: string; observacao: string | null; iniciada_em: string; iniciada_por: string | null; retomada_em: string | null; retomada_por: string | null }>()).results || [];
    for (const p of pa) { add(p.iniciada_em, "producao", (SET[p.setor] || p.setor) + ": pausado — " + p.motivo_nome + (p.observacao ? " (" + p.observacao + ")" : ""), p.iniciada_por); if (p.retomada_em) add(p.retomada_em, "producao", (SET[p.setor] || p.setor) + ": retomado", p.retomada_por); }
  }
  if (ped.cancelado_em && !reg.some((r) => r.tipo === "cancelado")) add(ped.cancelado_em, "cancelado", "Pedido cancelado" + (ped.cancelado_motivo ? ": " + ped.cancelado_motivo : ""), ped.cancelado_por);
  // data/hora iguais mantêm a ordem de inserção
  return out.map((e, i) => ({ e, i })).sort((a, b) => a.e.em.localeCompare(b.e.em) || a.i - b.i).map((x) => x.e);
}
