// HISTÓRICO do pedido do catálogo (Central de Pedidos). Só registros REAIS: o que foi gravado em pedido_historico a partir de agora
// + o que o sistema já guardava (devoluções, troca de representante, produção por setor, envios, pausas, lembretes, datas do Syntech).
import type { Env } from "./index";
import { idsDeProducao } from "./loja-pedido-central";

export interface EventoHist { em: string; tipo: string; descricao: string; usuario: string | null; antes?: string | null; depois?: string | null }

// Grava a abertura de um PDF/impressão. A mesma pessoa abrindo o mesmo documento de novo em 2 minutos não duplica a linha.
export async function registrarAbertura(env: Env, pedidoId: string, tipo: string, descricao: string, usuario: string | null): Promise<void> {
  try {
    const rec = await env.DB.prepare("SELECT 1 AS x FROM pedido_historico WHERE pedido_id=? AND tipo=? AND descricao=? AND COALESCE(usuario,'')=? AND em > datetime('now','-2 minutes') LIMIT 1").bind(pedidoId, tipo, descricao, usuario || "").first();
    if (!rec) await registrar(env, pedidoId, tipo, descricao, usuario);
  } catch { /* o histórico nunca bloqueia a operação */ }
}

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

type Adiciona = (em: unknown, tipo: string, descricao: string, usuario?: unknown, antes?: unknown, depois?: unknown) => void;
const dataBr = (d: string) => { const m = String(d).match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[3] + "/" + m[2] + "/" + m[1] : String(d); };
const brl = (v: unknown) => "R$ " + (Math.round(Number(v) * 100) / 100).toFixed(2).replace(".", ",");
const ACAO_REP: Record<string, string> = { solicitada: "solicitada", aprovada: "aprovada", cancelada: "cancelada", enviada: "enviada ao setor", devolvida: "devolvida ao setor", concluida: "concluída" };

// Romaneios (costura e tassel), correções de valor, pagamento da costureira e reposição por defeito de UM pedido de produção.
// Tudo lido do que o sistema já guarda (vale também para pedidos antigos): quem fez e quando.
async function romaneiosNoTempo(env: Env, pid: string, add: Adiciona) {
  const rc = (await env.DB.prepare("SELECT pedido_id, numero, costureira, volumes, data_saida, data_retorno, servicos, total_pecas, created_at, gerado_por, retornou, retorno_em, retorno_por, rev_status, rev_por, rev_inicio, rev_fim, excluido FROM romaneios_costura WHERE pedido_id=? OR pedido_id LIKE ?")
    .bind(pid, pid + "~%").all<{ pedido_id: string; numero: string | null; costureira: string | null; volumes: string | null; data_saida: string | null; data_retorno: string | null; servicos: string | null; total_pecas: number; created_at: string; gerado_por: string | null; retornou: number; retorno_em: string | null; retorno_por: string | null; rev_status: string | null; rev_por: string | null; rev_inicio: string | null; rev_fim: string | null; excluido: number }>()).results || [];
  for (const r of rc) {
    const nome = "Romaneio de costura " + (r.numero || "") + (r.costureira ? " (" + r.costureira + ")" : "");
    const lin = (await env.DB.prepare("SELECT chave, qtd FROM romaneio_linhas WHERE romaneio_id=? ORDER BY chave").bind(r.pedido_id).all<{ chave: string; qtd: number }>()).results || [];
    const pecas = lin.map((l) => { const [cor, mod, tipo, tam] = String(l.chave).split("¦"); return l.qtd + " × " + [tipo, mod, tam, cor].filter(Boolean).join(" "); }).join("; ");
    let srv = ""; try { srv = (JSON.parse(r.servicos || "[]") as { nome: string; qtd: number }[]).map((x) => x.nome + " (" + x.qtd + ")").join(", "); } catch { /* ok */ }
    add(r.created_at, "romaneio", nome + " gerado: " + r.total_pecas + " peça" + (r.total_pecas === 1 ? "" : "s") + (pecas ? " — " + pecas : "") + (r.volumes ? " · " + r.volumes + " volume(s)" : "") + (r.data_saida ? " · saída " + dataBr(r.data_saida) : "") + (r.data_retorno ? " · retorno previsto " + dataBr(r.data_retorno) : "") + (srv ? " · serviços: " + srv : ""), r.gerado_por);
    if (r.retornou && r.retorno_em) add(r.retorno_em, "romaneio", nome + ": peças retornaram da costura", r.retorno_por);
    if (r.rev_inicio) add(r.rev_inicio, "romaneio", nome + ": revisão iniciada", r.rev_por);
    if (r.rev_fim) add(r.rev_fim, "romaneio", nome + ": revisão " + (r.rev_status === "defeito" ? "com defeito" : "concluída"), r.rev_por);
    if (r.excluido) add(r.created_at, "romaneio", nome + ": romaneio excluído");
    const cor = (await env.DB.prepare("SELECT antes_valor, depois_valor, motivo, usuario, financeiro, criado_em FROM romaneio_correcao WHERE romaneio_id=? ORDER BY criado_em").bind(r.pedido_id).all<{ antes_valor: number; depois_valor: number; motivo: string; usuario: string | null; financeiro: string | null; criado_em: string }>()).results || [];
    for (const c of cor) add(c.criado_em, "romaneio", nome + ": serviços e valores corrigidos — " + c.motivo + (c.financeiro ? " (ajuste financeiro: " + c.financeiro + ")" : ""), c.usuario, brl(c.antes_valor), brl(c.depois_valor));
    const pg = (await env.DB.prepare("SELECT p.costureira, p.usuario, p.criado_em, p.estornado_em, p.estornado_por FROM pagamento_itens i JOIN pagamentos_costura p ON p.id=i.pagamento_id WHERE i.ref=?").bind("rom:" + r.pedido_id).first<{ costureira: string; usuario: string | null; criado_em: string; estornado_em: string | null; estornado_por: string | null }>());
    if (pg) { add(pg.criado_em, "pagamento", nome + ": pago a " + pg.costureira, pg.usuario); if (pg.estornado_em) add(pg.estornado_em, "pagamento", nome + ": pagamento estornado", pg.estornado_por); }
  }
  const rt = (await env.DB.prepare("SELECT numero, prestador, volumes, data_saida, data_retorno, linhas, total_tasseis, created_at, gerado_por, retornou, retorno_em, retorno_por FROM romaneios_tassel WHERE (pedido_id=? OR pedido_id LIKE ?) AND COALESCE(excluido,0)=0")
    .bind(pid, pid + "~%").all<{ numero: string | null; prestador: string | null; volumes: string | null; data_saida: string | null; data_retorno: string | null; linhas: string | null; total_tasseis: number; created_at: string; gerado_por: string | null; retornou: number; retorno_em: string | null; retorno_por: string | null }>()).results || [];
  for (const r of rt) {
    const nome = "Romaneio de tassel " + (r.numero || "") + (r.prestador ? " (" + r.prestador + ")" : "");
    let det = ""; try { det = (JSON.parse(r.linhas || "[]") as { cor?: string; tamanho?: string; tasseis?: number }[]).map((x) => (x.tasseis ?? "") + " × tassel " + [x.tamanho, x.cor].filter(Boolean).join(" ")).join("; "); } catch { /* ok */ }
    add(r.created_at, "romaneio", nome + " gerado: " + r.total_tasseis + " tasseis" + (det ? " — " + det : "") + (r.volumes ? " · " + r.volumes + " volume(s)" : "") + (r.data_saida ? " · saída " + dataBr(r.data_saida) : "") + (r.data_retorno ? " · retorno previsto " + dataBr(r.data_retorno) : ""), r.gerado_por);
    if (r.retornou && r.retorno_em) add(r.retorno_em, "romaneio", nome + ": retornou", r.retorno_por);
  }
  const rd = (await env.DB.prepare("SELECT id, numero, tipo, motivo, criado_em, criado_por FROM reposicao_defeito WHERE pedido_id=? ORDER BY seq").bind(pid).all<{ id: string; numero: string; tipo: string; motivo: string; criado_em: string; criado_por: string | null }>()).results || [];
  for (const d of rd) {
    const ev = (await env.DB.prepare("SELECT acao, setor, por, em FROM reposicao_defeito_evento WHERE reposicao_id=? ORDER BY id").bind(d.id).all<{ acao: string; setor: string | null; por: string | null; em: string }>()).results || [];
    if (!ev.length) add(d.criado_em, "reposicao", "Reposição por defeito " + d.numero + " solicitada: " + d.motivo, d.criado_por);
    for (const e of ev) add(e.em, "reposicao", "Reposição por defeito " + d.numero + " " + (ACAO_REP[e.acao] || e.acao) + (e.setor && e.acao !== "solicitada" ? " (" + (SET[e.setor] || e.setor) + ")" : "") + (e.acao === "solicitada" ? ": " + d.motivo : ""), e.por);
  }
}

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
    const ev = (await env.DB.prepare("SELECT parte, setor, status, operador, agente, em FROM producao_eventos WHERE pedido_id=? AND parte!='_envio' ORDER BY id").bind(pid).all<{ parte: string; setor: string; status: string; operador: string | null; agente: string | null; em: string }>()).results || [];
    // sem operador do cartão, vale quem estava logado e fez a ação (agente)
    for (const e of ev) add(e.em, "producao", (SET[e.setor] || e.setor) + ": " + (ST[e.status] || e.status), e.operador || e.agente);
    const en = (await env.DB.prepare("SELECT parte, de_setor, para_setor, pecas, parcial, por, em FROM producao_envios WHERE pedido_id=? ORDER BY id").bind(pid).all<{ parte: string; de_setor: string; para_setor: string; pecas: number; parcial: number; por: string | null; em: string }>()).results || [];
    for (const e of en) add(e.em, "producao", (Number(e.parcial) ? "Envio parcial" : "Envio") + " de " + e.pecas + " peças: " + (SET[e.de_setor] || e.de_setor) + " → " + (SET[e.para_setor] || e.para_setor), e.por);
    const pa = (await env.DB.prepare("SELECT setor, motivo_nome, observacao, iniciada_em, iniciada_por, retomada_em, retomada_por FROM producao_pausas WHERE pedido_id=? ORDER BY iniciada_em").bind(pid).all<{ setor: string; motivo_nome: string; observacao: string | null; iniciada_em: string; iniciada_por: string | null; retomada_em: string | null; retomada_por: string | null }>()).results || [];
    for (const p of pa) { add(p.iniciada_em, "producao", (SET[p.setor] || p.setor) + ": pausado — " + p.motivo_nome + (p.observacao ? " (" + p.observacao + ")" : ""), p.iniciada_por); if (p.retomada_em) add(p.retomada_em, "producao", (SET[p.setor] || p.setor) + ": retomado", p.retomada_por); }
    // registros gravados no pedido de PRODUÇÃO (etiquetas geradas, bipagem recusada, separação sem bipar…)
    for (const r of (await env.DB.prepare("SELECT tipo, descricao, antes, depois, usuario, em FROM pedido_historico WHERE pedido_id=? AND pedido_id!=? ORDER BY id").bind(pid, id).all<EventoHist>()).results || []) add(r.em, r.tipo, r.descricao, r.usuario, r.antes, r.depois);
    // separação no estoque e conferência (bipagem) da Expedição: uma linha por pessoa e minuto, com a quantidade
    const bip = (await env.DB.prepare("SELECT 'sep' AS k, substr(separado_em,1,16) AS m, separado_por AS por, COUNT(*) AS n, MIN(separado_em) AS em FROM peca_codigo WHERE pedido_id=? AND separado_em IS NOT NULL GROUP BY m, por UNION ALL SELECT 'exp', substr(bipado_em,1,16), bipado_por, COUNT(*), MIN(bipado_em) FROM peca_codigo WHERE pedido_id=? AND bipado_em IS NOT NULL GROUP BY 2, 3").bind(pid, pid).all<{ k: string; por: string | null; n: number; em: string }>()).results || [];
    for (const b of bip) add(b.em, b.k === "sep" ? "separacao" : "expedicao", (b.k === "sep" ? "Separação no estoque: " : "Conferência na Expedição: ") + b.n + " peça" + (b.n === 1 ? "" : "s") + " bipada" + (b.n === 1 ? "" : "s"), b.por);
    await romaneiosNoTempo(env, pid, add);
  }
  if (ped.cancelado_em && !reg.some((r) => r.tipo === "cancelado")) add(ped.cancelado_em, "cancelado", "Pedido cancelado" + (ped.cancelado_motivo ? ": " + ped.cancelado_motivo : ""), ped.cancelado_por);
  // data/hora iguais mantêm a ordem de inserção
  return out.map((e, i) => ({ e, i })).sort((a, b) => a.e.em.localeCompare(b.e.em) || a.i - b.i).map((x) => x.e);
}
