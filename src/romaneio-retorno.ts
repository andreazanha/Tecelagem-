// COSTURA → REVISÃO → EXPEDIÇÃO por ROMANEIO (docs/24). Cada romaneio de costura devolve e é revisado sozinho, mesmo que
// outra costureira ainda esteja com peças da mesma parte. Não há controle paralelo: os lotes são os de `romaneio_linhas`,
// o retorno e a revisão ficam no próprio `romaneios_costura`, e as peças andam pela mesma ficha/histórico de sempre.
import { romaneioPago, MSG_PAGO } from "./pagamento-costura";
import type { Env } from "./index";
import { localDasCores, ressincronizarMestre, sincronizarFichaAposMover, temEnvios, origensDosLotes } from "./routes/producao";
import { corDoRotulo, localDaLinha } from "./parcial-linha";

const CHAIN = ["tecelagem", "passadoria", "corte", "costura", "revisao", "expedicao", "fiscal", "transporte", "entregue"];
const IREV = CHAIN.indexOf("revisao");
const ehProducao = (parte: string) => /^parte-(1|2|unica)(#|$)/.test(parte);
const opDe = (parte: string) => (parte.includes("#") ? parte.slice(parte.indexOf("#") + 1) : "");

export class ErroRomaneio extends Error {
  constructor(public codigo: string, mensagem: string, public status = 409) { super(mensagem); }
}

export interface Romaneio {
  id: string; numero: string; costureira: string | null; retornou: number; data_retorno: string | null;
  rev_status: string | null; rev_por: string | null; rev_inicio: string | null;
}
export interface Lote { rom_id: string; parte: string; chave: string; qtd: number; setor: string; desde: string | null }
export interface DoPedido { roms: Map<string, Romaneio>; lotes: Lote[] }

export const idDoRomaneio = (pedido_id: string, n: number) => (n === 1 ? pedido_id : `${pedido_id}~${n}`);
export const numeroDoId = (romId: string) => (romId.includes("~") ? Number(romId.split("~")[1]) : 1);
export const pedidoDoId = (romId: string) => romId.split("~")[0];

// Os romaneios do pedido e onde está cada lote deles agora.
export async function lotesDoPedido(env: Env, pedido_id: string): Promise<DoPedido> {
  const { results: rs } = await env.DB.prepare(
    "SELECT pedido_id AS id, numero, costureira, retornou, data_retorno, rev_status, rev_por, rev_inicio FROM romaneios_costura WHERE (pedido_id=?1 OR pedido_id LIKE ?1||'~%') AND COALESCE(excluido,0)=0"
  ).bind(pedido_id).all<Romaneio>();
  const roms = new Map((rs || []).map((r) => [r.id, r]));
  if (!roms.size) return { roms, lotes: [] };
  const { results: linhas } = await env.DB.prepare("SELECT lote, parte, chave, qtd, romaneio_id FROM romaneio_linhas WHERE pedido_id=? ORDER BY lote")
    .bind(pedido_id).all<{ parte: string; chave: string; qtd: number; romaneio_id: string }>();
  // Lote reenviado (voltou ao Corte e saiu de novo): vale o envio mais recente.
  const ultimo = new Map<string, { parte: string; chave: string; qtd: number; romaneio_id: string }>();
  for (const l of linhas || []) ultimo.set(l.parte + "|" + l.chave, l);
  const lotes: Lote[] = [];
  const partes = new Map<string, { mestre: string; loc: Map<string, string>; desde: Map<string, string> }>();
  for (const l of ultimo.values()) {
    if (!roms.has(l.romaneio_id)) continue;
    let p = partes.get(l.parte);
    if (!p) {
      const m = await env.DB.prepare("SELECT COALESCE(setor,'tecelagem') AS setor FROM producao WHERE pedido_id=? AND parte=?").bind(pedido_id, l.parte).first<{ setor: string }>();
      if (!m) continue;
      const loc = (await temEnvios(env, pedido_id, l.parte)) ? await localDasCores(env, pedido_id, l.parte, m.setor) : new Map<string, string>();
      const { results: ev } = await env.DB.prepare("SELECT rotulo, em FROM producao_envios WHERE pedido_id=? AND parte=? AND para_setor='costura' AND rotulo IS NOT NULL ORDER BY em, id")
        .bind(pedido_id, l.parte).all<{ rotulo: string; em: string }>();
      p = { mestre: m.setor, loc, desde: new Map((ev || []).map((x) => [x.rotulo, x.em])) };
      partes.set(l.parte, p);
    }
    lotes.push({
      rom_id: l.romaneio_id, parte: l.parte, chave: l.chave, qtd: Number(l.qtd) || 0,
      setor: localDaLinha(p.loc, corDoRotulo(l.chave), l.chave, p.mestre), desde: p.desde.get(l.chave) || null,
    });
  }
  return { roms, lotes };
}

const STATUS_REVISAO: Record<string, string> = { a_revisar: "aguardando", revisando: "fazendo", revisada: "pronto", defeito: "defeito" };

// Costura e Revisão: uma linha por ROMANEIO. Só quando as peças daquela parte no setor são exatamente as dos romaneios —
// pedido antigo (romaneio sem lotes) continua aparecendo por cartão, como sempre.
export async function linhasPorRomaneio(env: Env, setor: string, cards: Record<string, unknown>[]): Promise<Record<string, unknown>[]> {
  const porPedido = new Map<string, DoPedido>();
  const linhas = new Map<string, Record<string, unknown>>();
  const fica: Record<string, unknown>[] = [];
  for (const c of cards) {
    const pedido_id = String(c.pedido_id);
    const parte = String(c.parte).split("@")[0];
    if (!ehProducao(parte) || c.espera) { fica.push(c); continue; }
    let d = porPedido.get(pedido_id);
    if (!d) { d = await lotesDoPedido(env, pedido_id); porPedido.set(pedido_id, d); }
    const meus = d.lotes.filter((l) => l.parte === parte && l.setor === setor);
    const soma = meus.reduce((t, l) => t + l.qtd, 0);
    if (!soma || soma !== Number(c.pecas)) { fica.push(c); continue; }
    for (const l of meus) {
      const r = d.roms.get(l.rom_id)!;
      const ja = linhas.get(r.id);
      if (ja) {
        ja.pecas = Number(ja.pecas) + l.qtd;
        const ps = ja.rom_partes as string[];
        if (!ps.includes(parte)) ps.push(parte);
        continue;
      }
      const revisao = setor === "revisao";
      const status = revisao ? STATUS_REVISAO[r.rev_status || ""] || String(c.status) : r.rev_status === "defeito" ? "defeito" : "fazendo";
      linhas.set(r.id, {
        ...c, parte: `${parte}@rom${numeroDoId(r.id)}`, fatia: undefined, fatia_aguarda_restante: 0,
        pecas: l.qtd, status, rom_id: r.id, rom_numero: r.numero, rom_partes: [parte], costureira: r.costureira,
        operador: revisao ? r.rev_por || (status === "fazendo" ? c.operador : null) : r.costureira,
        iniciado_em: revisao ? r.rev_inicio || (status === "fazendo" ? c.iniciado_em : null) : l.desde, pausado_em: null, pausa_seg: 0,
      });
    }
  }
  return [...fica, ...linhas.values()];
}

// Situação do cartão na Revisão = a dos romaneios que estão nele (é ela que a trava da Expedição lê).
async function acertarStatusRevisao(env: Env, pedido_id: string): Promise<void> {
  const d = await lotesDoPedido(env, pedido_id);
  for (const parte of new Set(d.lotes.filter((l) => l.setor === "revisao").map((l) => l.parte))) {
    const st = d.lotes.filter((l) => l.parte === parte && l.setor === "revisao").map((l) => d.roms.get(l.rom_id)!.rev_status);
    const status = st.every((s) => s === "revisada") ? "pronto" : st.includes("defeito") ? "defeito" : st.includes("revisando") ? "fazendo" : "aguardando";
    await env.DB.batch([
      env.DB.prepare("UPDATE producao SET status=? WHERE pedido_id=? AND parte=? AND setor='revisao'").bind(status, pedido_id, parte),
      env.DB.prepare("UPDATE producao_pecas SET status=?, atualizado_em=datetime('now') WHERE pedido_id=? AND parte=? AND setor='revisao'").bind(status, pedido_id, parte),
    ]);
  }
}

// Quem ainda está com peças daquela parte na Costura (nome no cartão).
async function acertarCostureiras(env: Env, pedido_id: string, partes: string[]): Promise<void> {
  const d = await lotesDoPedido(env, pedido_id);
  for (const parte of partes) {
    const nomes = [...new Set(d.lotes.filter((l) => l.parte === parte && l.setor === "costura").map((l) => d.roms.get(l.rom_id)!.costureira || "").filter(Boolean))].join(" + ");
    if (!nomes) continue;
    await env.DB.batch([
      env.DB.prepare("UPDATE producao_pecas SET operador=? WHERE pedido_id=? AND parte=? AND setor='costura'").bind(nomes, pedido_id, parte),
      env.DB.prepare("UPDATE producao SET operador=? WHERE pedido_id=? AND parte=? AND setor='costura'").bind(nomes, pedido_id, parte),
    ]);
  }
}

interface Quem { id: string | null; nome: string | null }

async function conferirPcp(env: Env, pedido_id: string, partes: string[]) {
  for (const parte of partes) {
    const m = await env.DB.prepare("SELECT COALESCE(bloqueado,0) AS b FROM producao WHERE pedido_id=? AND parte=?").bind(pedido_id, parte).first<{ b: number }>();
    if (m?.b) throw new ErroRomaneio("pedido_bloqueado", "Este pedido está retido no PCP (cadeado). O PCP precisa liberar antes.", 423);
  }
}

// Move os lotes de um romaneio entre Costura e Revisão (tudo num batch; clicar duas vezes não duplica).
async function mover(env: Env, pedido_id: string, lotes: Lote[], de: "costura" | "revisao", para: "costura" | "revisao", quem: Quem, extra: D1PreparedStatement[]): Promise<string[]> {
  const q = (sql: string, ...a: unknown[]) => env.DB.prepare(sql).bind(...a);
  const partes = [...new Set(lotes.map((l) => l.parte))];
  const info = await env.DB.prepare("SELECT numero_erp, codigo_pai FROM pedidos WHERE id=?").bind(pedido_id).first<{ numero_erp: string | null; codigo_pai: string | null }>();
  const st: D1PreparedStatement[] = [];
  for (const parte of partes) {
    const meus = lotes.filter((l) => l.parte === parte);
    const n = meus.reduce((t, l) => t + l.qtd, 0);
    const origem = await env.DB.prepare("SELECT pecas, pausado_em FROM producao_pecas WHERE pedido_id=? AND parte=? AND setor=?").bind(pedido_id, parte, de).first<{ pecas: number; pausado_em: string | null }>();
    if (!origem || Number(origem.pecas) < n) throw new ErroRomaneio("saldo_divergente", "As peças deste romaneio não estão mais neste setor. Atualize a tela.");
    if (origem.pausado_em) throw new ErroRomaneio("pausado", "O pedido está pausado. Retome antes de enviar.");
    const origens = await origensDosLotes(env, pedido_id, parte, info || {});
    // 1º comando = trava: se o saldo mudou no meio, grava uma linha inválida e o batch inteiro cai.
    st.push(q("INSERT INTO producao_envios (pedido_id,parte,de_setor,para_setor,pecas) SELECT NULL,'','','',0 WHERE COALESCE((SELECT pecas FROM producao_pecas WHERE pedido_id=? AND parte=? AND setor=?),0) < ?", pedido_id, parte, de, n));
    st.push(q("UPDATE producao_pecas SET pecas=pecas-?, atualizado_em=datetime('now') WHERE pedido_id=? AND parte=? AND setor=?", n, pedido_id, parte, de));
    st.push(q("DELETE FROM producao_pecas WHERE pedido_id=? AND parte=? AND setor=? AND pecas<=0", pedido_id, parte, de));
    st.push(q(
      `INSERT INTO producao_pecas (pedido_id,parte,setor,pecas,status) VALUES (?,?,?,?, 'aguardando')
       ON CONFLICT(pedido_id,parte,setor) DO UPDATE SET pecas=pecas+excluded.pecas, status='aguardando', finalizado_em=NULL, atualizado_em=datetime('now')`,
      pedido_id, parte, para, n));
    for (const l of meus)
      st.push(q("INSERT INTO producao_envios (pedido_id,parte,de_setor,para_setor,pecas,parcial,rotulo,por_id,por,origens) VALUES (?,?,?,?,?,1,?,?,?,?)",
        pedido_id, parte, de, para, l.qtd, l.chave, quem.id, quem.nome, origens.get(l.chave) || null));
  }
  try {
    await env.DB.batch([...st, ...extra]);
  } catch (e) {
    if (/constraint/i.test(String((e as Error)?.message))) throw new ErroRomaneio("ja_enviado", "Este romaneio acabou de ser movimentado. Atualize a tela.");
    throw e;
  }
  for (const parte of partes) await ressincronizarMestre(env, pedido_id, parte);
  return partes;
}

const evento = (env: Env, pedido_id: string, parte: string, setor: string, status: string, operador: string | null, agente: string | null) =>
  env.DB.prepare("INSERT INTO producao_eventos (pedido_id, parte, setor, status, operador, duracao_seg, suspeito, agente, agente_setor, fora_setor) VALUES (?, ?, ?, ?, ?, NULL, 0, ?, NULL, 0)")
    .bind(pedido_id, parte, setor, status, operador, agente).run().catch(() => {});

// A costureira devolveu: só os lotes deste romaneio vão para a Revisão. Romaneio antigo (sem lotes) só marca o retorno.
export async function retornarRomaneio(env: Env, romId: string, quem: Quem): Promise<number> {
  const pedido_id = pedidoDoId(romId);
  const d = await lotesDoPedido(env, pedido_id);
  const r = d.roms.get(romId);
  if (!r) throw new ErroRomaneio("nao_encontrado", "Romaneio não encontrado.", 404);
  const lotes = d.lotes.filter((l) => l.rom_id === romId && l.setor === "costura");
  const marca = env.DB.prepare(
    `UPDATE romaneios_costura SET retornou=1, data_retorno_real=COALESCE(data_retorno_real, date('now')), retorno_em=COALESCE(retorno_em, datetime('now')),
            retorno_por=COALESCE(retorno_por, ?), rev_status=?, rev_por=NULL, rev_inicio=NULL, rev_fim=NULL, updated_at=datetime('now') WHERE pedido_id=?`
  ).bind(quem.nome, lotes.length ? "a_revisar" : r.rev_status, romId);
  if (!lotes.length) { await marca.run(); return 0; }
  await conferirPcp(env, pedido_id, [...new Set(lotes.map((l) => l.parte))]);
  const partes = await mover(env, pedido_id, lotes, "costura", "revisao", quem, [marca]);
  await acertarCostureiras(env, pedido_id, partes);
  await acertarStatusRevisao(env, pedido_id);
  for (const parte of partes) {
    await evento(env, pedido_id, parte, "costura", "pronto", r.costureira, quem.nome);
    await evento(env, pedido_id, parte, "revisao", "aguardando", r.costureira, quem.nome);
  }
  return lotes.reduce((t, l) => t + l.qtd, 0);
}

// Retorno marcado por engano: volta para a mesma costureira, se a revisão não começou.
export async function desfazerRetorno(env: Env, romId: string, quem: Quem): Promise<void> {
  const pedido_id = pedidoDoId(romId);
  const d = await lotesDoPedido(env, pedido_id);
  const r = d.roms.get(romId);
  if (!r) throw new ErroRomaneio("nao_encontrado", "Romaneio não encontrado.", 404);
  if (await romaneioPago(env, romId)) throw new ErroRomaneio("romaneio_pago", MSG_PAGO);
  const lotes = d.lotes.filter((l) => l.rom_id === romId && l.setor === "revisao");
  const marca = env.DB.prepare(
    "UPDATE romaneios_costura SET retornou=0, data_retorno_real=NULL, retorno_em=NULL, retorno_por=NULL, rev_status=NULL, rev_por=NULL, rev_inicio=NULL, rev_fim=NULL, updated_at=datetime('now') WHERE pedido_id=?"
  ).bind(romId);
  if (!lotes.length) { await marca.run(); return; } // já saiu da Revisão (ou romaneio antigo): só o registro do retorno
  if (r.rev_status === "revisando" || r.rev_status === "revisada") throw new ErroRomaneio("ja_em_revisao", `A revisão do romaneio ${r.numero} já começou. Não dá para desfazer o retorno.`);
  await conferirPcp(env, pedido_id, [...new Set(lotes.map((l) => l.parte))]);
  const partes = await mover(env, pedido_id, lotes, "revisao", "costura", quem, [marca]);
  await env.DB.batch(partes.flatMap((p) => [
    env.DB.prepare("UPDATE producao_pecas SET status='fazendo', iniciado_em=COALESCE(iniciado_em, datetime('now')) WHERE pedido_id=? AND parte=? AND setor='costura'").bind(pedido_id, p),
    env.DB.prepare("UPDATE producao SET status='fazendo' WHERE pedido_id=? AND parte=? AND setor='costura'").bind(pedido_id, p),
  ]));
  await acertarCostureiras(env, pedido_id, partes);
  await acertarStatusRevisao(env, pedido_id);
}

// Defeito na Revisão: as peças DESTE romaneio voltam para a mesma costureira. O serviço deixa de contar como devolvido
// (sai do pagamento) até ela devolver de novo; é o mesmo registro, então nunca é pago duas vezes.
export async function devolverRomaneioComDefeito(env: Env, romId: string, quem: Quem): Promise<void> {
  const pedido_id = pedidoDoId(romId);
  const d = await lotesDoPedido(env, pedido_id);
  const r = d.roms.get(romId);
  if (!r) throw new ErroRomaneio("nao_encontrado", "Romaneio não encontrado.", 404);
  const lotes = d.lotes.filter((l) => l.rom_id === romId && l.setor === "revisao");
  if (!lotes.length) throw new ErroRomaneio("fora_da_revisao", "As peças deste romaneio não estão na Revisão. Atualize a tela.");
  await conferirPcp(env, pedido_id, [...new Set(lotes.map((l) => l.parte))]);
  const marca = env.DB.prepare(
    "UPDATE romaneios_costura SET retornou=0, data_retorno_real=NULL, retorno_em=NULL, retorno_por=NULL, rev_status='defeito', rev_fim=NULL, updated_at=datetime('now') WHERE pedido_id=?"
  ).bind(romId);
  const partes = await mover(env, pedido_id, lotes, "revisao", "costura", quem, [marca]);
  await env.DB.batch(partes.flatMap((p) => [
    env.DB.prepare("UPDATE producao_pecas SET status='fazendo', iniciado_em=COALESCE(iniciado_em, datetime('now')) WHERE pedido_id=? AND parte=? AND setor='costura'").bind(pedido_id, p),
    env.DB.prepare("UPDATE producao SET status='fazendo' WHERE pedido_id=? AND parte=? AND setor='costura'").bind(pedido_id, p),
  ]));
  await acertarCostureiras(env, pedido_id, partes);
  await acertarStatusRevisao(env, pedido_id);
  for (const parte of partes) await evento(env, pedido_id, parte, "costura", "defeito", r.costureira, quem.nome);
}

// Revisão de UM romaneio: começar, marcar defeito ou voltar para "a revisar". Não mexe nos outros.
export async function marcarRevisao(env: Env, romId: string, novo: "a_revisar" | "revisando" | "defeito" | "revisada", revisora: string | null, agente: string | null): Promise<void> {
  const pedido_id = pedidoDoId(romId);
  const d = await lotesDoPedido(env, pedido_id);
  const r = d.roms.get(romId);
  if (!r) throw new ErroRomaneio("nao_encontrado", "Romaneio não encontrado.", 404);
  const lotes = d.lotes.filter((l) => l.rom_id === romId && l.setor === "revisao");
  if (!lotes.length) throw new ErroRomaneio("fora_da_revisao", "As peças deste romaneio não estão na Revisão. Atualize a tela.");
  await conferirPcp(env, pedido_id, [...new Set(lotes.map((l) => l.parte))]);
  await env.DB.prepare(
    `UPDATE romaneios_costura SET rev_status=?1, rev_por=COALESCE(?2, rev_por),
            rev_inicio=CASE WHEN ?1='revisando' THEN datetime('now') WHEN ?1='a_revisar' THEN NULL ELSE rev_inicio END,
            rev_fim=CASE WHEN ?1='revisada' THEN datetime('now') ELSE NULL END, updated_at=datetime('now') WHERE pedido_id=?3`
  ).bind(novo, revisora, romId).run();
  await acertarStatusRevisao(env, pedido_id);
  for (const parte of new Set(lotes.map((l) => l.parte)))
    await evento(env, pedido_id, parte, "revisao", STATUS_REVISAO[novo], revisora || r.rev_por, agente);
}

// "Enviar" na linha do romaneio: marca como revisado; quando o pedido inteiro estiver revisado, tudo segue para a Expedição.
export async function concluirRevisao(env: Env, romId: string, revisora: string | null, agente: string | null): Promise<{ aguardando?: string; juntou?: string[] }> {
  const pedido_id = pedidoDoId(romId);
  const antes = await lotesDoPedido(env, pedido_id);
  const r = antes.roms.get(romId);
  if (r && r.rev_status !== "revisando" && r.rev_status !== "revisada")
    throw new ErroRomaneio("nao_revisado", `Comece a revisar o romaneio ${r.numero} antes de enviar.`);
  const op = opDe(antes.lotes.find((l) => l.rom_id === romId)?.parte || "");
  if (r?.rev_status !== "revisada") await marcarRevisao(env, romId, "revisada", revisora, agente);
  const falta = await faltaParaExpedir(env, pedido_id, op);
  if (falta.length) return { aguardando: falta.join(", ") };
  const { results: prontas } = await env.DB.prepare("SELECT parte FROM producao WHERE pedido_id=? AND COALESCE(setor,'tecelagem')='revisao'").bind(pedido_id).all<{ parte: string }>();
  const mover = (prontas || []).map((x) => x.parte).filter((p) => ehProducao(p) && opDe(p) === op);
  for (const parte of mover) {
    await env.DB.prepare("UPDATE producao SET setor='expedicao', status='aguardando', maquina=NULL, iniciado_em=NULL, finalizado_em=NULL, pausado_em=NULL, pausa_seg=0, operador=NULL WHERE pedido_id=? AND parte=? AND setor='revisao'").bind(pedido_id, parte).run();
    await sincronizarFichaAposMover(env, pedido_id, parte, "revisao", "expedicao");
    await evento(env, pedido_id, parte, "expedicao", "aguardando", null, agente);
  }
  return { juntou: mover };
}

// O que ainda impede o pedido de ir para a Expedição (vazio = completo e revisado).
export async function faltaParaExpedir(env: Env, pedido_id: string, op: string): Promise<string[]> {
  const { results } = await env.DB.prepare("SELECT parte, COALESCE(setor,'tecelagem') AS setor, COALESCE(status,'aguardando') AS status FROM producao WHERE pedido_id=?")
    .bind(pedido_id).all<{ parte: string; setor: string; status: string }>();
  const d = await lotesDoPedido(env, pedido_id);
  const falta = new Set<string>();
  const nome = (p: string) => (p.startsWith("parte-1") ? "Parte 1" : p.startsWith("parte-2") ? "Parte 2" : "Parte única");
  for (const m of results || []) {
    if (!ehProducao(m.parte) || opDe(m.parte) !== op) continue;
    const lotes = d.lotes.filter((l) => l.parte === m.parte && l.setor === "revisao");
    for (const l of lotes) {
      const r = d.roms.get(l.rom_id)!;
      if (r.rev_status !== "revisada") falta.add(`o romaneio ${r.numero} (${r.costureira || "sem costureira"})`);
    }
    if (CHAIN.indexOf(m.setor) < IREV) {
      // Peças ainda antes da Revisão: diz de quem se espera.
      const naCostura = d.lotes.filter((l) => l.parte === m.parte && l.setor === "costura");
      if (naCostura.length) for (const l of naCostura) { const r = d.roms.get(l.rom_id)!; falta.add(`o romaneio ${r.numero} (${r.costureira || "sem costureira"})`); }
      else falta.add(nome(m.parte));
      const semRomaneio = await env.DB.prepare("SELECT 1 AS x FROM producao_pecas WHERE pedido_id=? AND parte=? AND setor IN ('tecelagem','passadoria','corte') AND pecas>0 LIMIT 1").bind(pedido_id, m.parte).first();
      if (semRomaneio) falta.add(`${nome(m.parte)} (ainda antes da Costura)`);
    } else if (m.setor === "revisao" && !lotes.length && m.status !== "pronto") falta.add(nome(m.parte));
  }
  return [...falta];
}

// Cartão enviado inteiro (tela antiga ou outro caminho) de Costura para Revisão: os romaneios dele ficam como devolvidos.
export async function marcarRetornados(env: Env, pedido_id: string, nome: string | null): Promise<void> {
  const d = await lotesDoPedido(env, pedido_id);
  for (const r of d.roms.values()) {
    const meus = d.lotes.filter((l) => l.rom_id === r.id);
    if (r.retornou || !meus.length || meus.some((l) => l.setor === "costura") || !meus.some((l) => l.setor === "revisao")) continue;
    await env.DB.prepare("UPDATE romaneios_costura SET retornou=1, data_retorno_real=date('now'), retorno_em=datetime('now'), retorno_por=?, rev_status='a_revisar', updated_at=datetime('now') WHERE pedido_id=?").bind(nome, r.id).run();
  }
}
