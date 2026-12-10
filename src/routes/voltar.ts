// VOLTAR UMA ETAPA (pedidos no livro de saldos): desfaz um envio feito por engano, devolvendo as peças ao setor anterior.
// Nada é apagado: o livro ganha o movimento contrário (origem 'desfeito', motivo = id do movimento desfeito).
// Só desfaz enquanto as peças continuam no destino. Envio à costureira: o romaneio fica excluído (não apagado).
import { Hono } from "hono";
import type { Env } from "../index";
import { exigirFuncao } from "../permissoes";
import { instrucoesMover, idCurto, parcialV2Ativo, divergenciaAberta } from "../saldo-producao";
import { instrucoesRefletir } from "../entrada-livro";
import { garantirFichaPecas, espelharMestreNaFicha, instrucoesMestre } from "./producao";
import { saidaDaExpedicao } from "./retrabalho";
import { nomeDoRotulo, corDoRotulo, baseDaChave } from "../parcial-linha";

export const voltar = new Hono<{ Bindings: Env }>();

const NOME: Record<string, string> = { tecelagem: "Tecelagem", passadoria: "Passadoria", corte: "Corte", costura: "Costura", revisao: "Revisão", expedicao: "Expedição" };
const ORIGENS = "'envio_total','envio_parcial','envio_costura','retorno_costura','revisao_envio','revisao_parcial'";

interface Mov { id: string; pedido_id: string; parte: string; chave: string; de_setor: string; de_situacao: string; para_setor: string; para_situacao: string; qtd: number; usuario: string | null; usuario_id: string | null; motivo: string | null; origem: string; criado_em: string; numero_erp: string | null; cliente: string | null }

// Cada "envio" = os movimentos gravados juntos (mesmo pedido, mesmo caminho, mesma hora e mesma pessoa).
async function operacoes(env: Env, onde: string, ...binds: string[]): Promise<Mov[][]> {
  const { results } = await env.DB.prepare(
    `SELECT m.*, p.numero_erp, p.cliente_nome AS cliente FROM mov_producao m JOIN pedidos p ON p.id=m.pedido_id
      WHERE m.origem IN (${ORIGENS}) AND m.criado_em >= datetime('now','-30 days')
        AND NOT EXISTS (SELECT 1 FROM mov_producao d WHERE d.pedido_id=m.pedido_id AND d.origem='desfeito' AND d.motivo=m.id)
        AND ${onde} ORDER BY m.criado_em DESC, m.rowid DESC LIMIT 400`
  ).bind(...binds).all<Mov>();
  const g = new Map<string, Mov[]>();
  for (const m of results || []) {
    const k = [m.pedido_id, m.parte, m.origem, m.de_setor, m.de_situacao, m.para_setor, m.criado_em, m.usuario_id, m.motivo].join("|");
    if (!g.has(k)) g.set(k, []);
    g.get(k)!.push(m);
  }
  return [...g.values()];
}
const idDaOp = (op: Mov[]) => op.map((m) => m.id).sort()[0];

voltar.get("/", async (c) => {
  const g = await exigirFuncao(c, "producao.voltar"); if ("erro" in g) return g.erro;
  const setor = String(c.req.query("setor") || "");
  const ops = await operacoes(c.env, "(m.de_setor=?1 OR m.para_setor=?1)", setor);
  const itens = ops.slice(0, 40).map((op) => {
    const m = op[0];
    const qtd = op.reduce((s, x) => s + Number(x.qtd), 0);
    const nome = (ch: string) => { try { return `${corDoRotulo(ch)} · ${nomeDoRotulo(ch)}`; } catch { return ch; } };
    const oque = m.origem === "revisao_parcial" ? "Revisão marcada como feita"
      : m.origem === "retorno_costura" ? "Retorno da costureira"
      : m.origem === "envio_costura" ? "Envio à costureira"
      : `Envio: ${NOME[m.de_setor]} → ${NOME[m.para_setor]}`;
    return { id: idDaOp(op), pedido_id: m.pedido_id, numero: m.numero_erp, cliente: m.cliente, oque, de: NOME[m.de_setor], qtd, linhas: op.map((x) => `${x.qtd} ${nome(x.chave)}`), por: m.usuario, em: m.criado_em };
  });
  return c.json({ itens });
});

voltar.post("/", async (c) => {
  const g = await exigirFuncao(c, "producao.voltar"); if ("erro" in g) return g.erro;
  const u = g.u, env = c.env;
  const b = await c.req.json<{ id?: string; motivo?: string }>().catch(() => ({}) as { id?: string; motivo?: string });
  const id = String(b.id || "").trim();
  const motivo = String(b.motivo || "").trim().slice(0, 300);
  const nao = (error: string, msg: string, status: 400 | 404 | 409 = 409) => c.json({ error, msg }, status);
  if (!motivo) return nao("sem_motivo", "Diga por que está voltando.", 400);
  const alvo = await env.DB.prepare("SELECT pedido_id FROM mov_producao WHERE id=?").bind(id).first<{ pedido_id: string }>();
  if (!alvo) return nao("nao_encontrado", "Esse envio não foi encontrado.", 404);
  if (await env.DB.prepare("SELECT 1 AS x FROM mov_producao WHERE origem='desfeito' AND motivo=?").bind(id).first()) return c.json({ ok: true, duplicado: true });
  const op = (await operacoes(env, "m.pedido_id=?1", alvo.pedido_id)).find((o) => idDaOp(o) === id);
  if (!op) return nao("nao_desfaz", "Esse movimento não pode mais ser desfeito por aqui.");
  const m = op[0];
  const { pedido_id, parte } = m;
  if (!(await parcialV2Ativo(env))) return nao("livro_congelado", "As movimentações estão bloqueadas (modo de emergência). Nada foi movido.");
  const card = await env.DB.prepare("SELECT COALESCE(setor,'tecelagem') AS setor, COALESCE(bloqueado,0) AS b, pausado_em FROM producao WHERE pedido_id=? AND parte=?").bind(pedido_id, parte).first<{ setor: string; b: number; pausado_em: string | null }>();
  if (!card) return nao("nao_encontrado", "Pedido não encontrado na produção.", 404);
  if (card.b) return nao("pedido_bloqueado", "Este pedido está retido no PCP (cadeado).");
  if (card.pausado_em) return nao("pausado", "O pedido está pausado. Retome antes de voltar a etapa.");

  // As peças precisam continuar onde chegaram.
  for (const x of op) {
    if (await divergenciaAberta(env, pedido_id, parte, x.chave)) return nao("divergencia_aberta", "Há peça com divergência de saldo aberta. O PCP precisa conferir antes.");
    const tem = await env.DB.prepare("SELECT qtd FROM saldo_producao WHERE pedido_id=? AND parte=? AND chave=? AND setor=? AND situacao=?").bind(pedido_id, parte, x.chave, x.para_setor, x.para_situacao).first<{ qtd: number }>();
    if (Number(tem?.qtd || 0) < Number(x.qtd)) return nao("ja_andou", `Essas peças já seguiram adiante: não estão mais todas no setor ${NOME[x.para_setor]}. Volte primeiro o envio mais recente.`);
  }

  const extra: D1PreparedStatement[] = [];
  if (m.origem === "envio_costura") {
    const { results: lotes } = await env.DB.prepare("SELECT id, romaneio_id FROM costura_lote WHERE pedido_id=? AND parte=? AND status<>'cancelado'").bind(pedido_id, parte).all<{ id: string; romaneio_id: string }>();
    let lote: { id: string; romaneio_id: string } | undefined;
    for (const l of lotes || []) if ((await idCurto("cos", `${l.id}|${m.chave}`)) === m.id) lote = l;
    if (!lote) return nao("nao_desfaz", "O envio à costureira não foi encontrado.");
    const voltou = await env.DB.prepare("SELECT COALESCE(SUM(qtd_devolvida + qtd_perdida),0) AS q FROM costura_lote_linha WHERE lote_id=?").bind(lote.id).first<{ q: number }>();
    if (Number(voltou?.q)) return nao("ja_voltou", "Parte desse envio já voltou ou foi dada como perdida. Desfaça primeiro o retorno ou a perda.");
    const preso = await env.DB.prepare(`SELECT 1 AS x FROM romaneio_pagamento WHERE romaneio_id=?1 AND desfeito_em IS NULL
      UNION ALL SELECT 1 FROM analise_pagamento WHERE romaneio_id=?1 AND estado<>'cancelada'`).bind(lote.romaneio_id).first();
    if (preso) return nao("pagamento", "Este romaneio já tem pagamento ou análise de pagamento. Resolva isso antes de cancelar o envio.");
    extra.push(env.DB.prepare("UPDATE costura_lote SET status='cancelado' WHERE id=?").bind(lote.id));
    extra.push(env.DB.prepare("UPDATE romaneios_costura SET excluido=1, updated_at=datetime('now') WHERE pedido_id=?").bind(lote.romaneio_id));
  }
  if (m.origem === "retorno_costura") {
    const romId = String(m.motivo || "");
    const lote = await env.DB.prepare("SELECT id FROM costura_lote WHERE romaneio_id=?").bind(romId).first<{ id: string }>();
    if (!lote) return nao("nao_desfaz", "O romaneio desse retorno não foi encontrado.");
    if (await env.DB.prepare("SELECT 1 AS x FROM romaneio_pagamento WHERE romaneio_id=? AND desfeito_em IS NULL").bind(romId).first())
      return nao("pagamento", "Este romaneio já está marcado como pago. Desfaça o pagamento antes de voltar o retorno.");
    for (const x of op) extra.push(env.DB.prepare("UPDATE costura_lote_linha SET qtd_devolvida = qtd_devolvida - ? WHERE lote_id=? AND chave=?").bind(x.qtd, lote.id, x.chave));
    extra.push(env.DB.prepare("UPDATE costura_lote SET status='na_costura' WHERE id=?").bind(lote.id));
    extra.push(env.DB.prepare("UPDATE romaneios_costura SET retornou=0, data_retorno_real=NULL, retorno_em=NULL, retorno_por=NULL, updated_at=datetime('now') WHERE pedido_id=?").bind(romId));
  }
  if (m.para_setor === "expedicao") {
    for (const x of op) {
      const s = await saidaDaExpedicao(env, pedido_id, x.chave, Number(x.qtd), []);
      if ("error" in s) return nao(s.error, s.error === "informe_os_codigos" ? "Há peças desse envio já bipadas na Expedição. Desfaça a bipagem delas antes." : s.msg);
      extra.push(...s.stmts);
    }
  }

  await garantirFichaPecas(env, pedido_id, parte);
  await espelharMestreNaFicha(env, pedido_id, parte);
  const stmts: D1PreparedStatement[] = [];
  for (const x of op) {
    stmts.push(...instrucoesMover(env, { id: "des:" + x.id, pedido_id, parte, chave: x.chave, de: { setor: x.para_setor, situacao: x.para_situacao }, para: { setor: x.de_setor, situacao: x.de_situacao }, qtd: Number(x.qtd), usuario_id: u.id, usuario: u.nome, origem: "desfeito", motivo: x.id }));
    if (x.de_setor !== x.para_setor)
      stmts.push(env.DB.prepare("INSERT INTO producao_envios (pedido_id,parte,de_setor,para_setor,pecas,parcial,rotulo,por_id,por,espera) VALUES (?,?,?,?,?,1,?,?,?,0)").bind(pedido_id, parte, x.para_setor, x.de_setor, x.qtd, baseDaChave(x.chave), u.id, u.nome));
    // saindo do Corte: o que ainda esperava para ser cortado sai da fila de espera
    if (x.para_setor === "corte") {
      stmts.push(env.DB.prepare("UPDATE producao_espera SET pecas = MAX(0, pecas - ?) WHERE pedido_id=? AND parte=? AND setor='corte'").bind(x.qtd, pedido_id, parte));
      stmts.push(env.DB.prepare("UPDATE producao_envios SET espera=0 WHERE pedido_id=? AND parte=? AND para_setor='corte' AND rotulo IN (?,?)").bind(pedido_id, parte, baseDaChave(x.chave), corDoRotulo(x.chave)));
    }
  }
  stmts.push(...extra);
  stmts.push(env.DB.prepare("DELETE FROM producao_espera WHERE pedido_id=? AND parte=? AND pecas<=0").bind(pedido_id, parte));
  stmts.push(...instrucoesRefletir(env, pedido_id, parte));
  if (m.origem === "envio_costura") stmts.push(env.DB.prepare("UPDATE producao_pecas SET status='pronto' WHERE pedido_id=? AND parte=? AND setor='corte' AND status='aguardando'").bind(pedido_id, parte));
  else if (m.origem !== "retorno_costura") stmts.push(env.DB.prepare("UPDATE producao_pecas SET status='aguardando', finalizado_em=NULL WHERE pedido_id=? AND parte=? AND setor=? AND status='pronto'").bind(pedido_id, parte, m.de_setor));
  stmts.push(...instrucoesMestre(env, pedido_id, parte, card.setor));
  stmts.push(env.DB.prepare("UPDATE producao SET status = f.status, finalizado_em = f.finalizado_em FROM producao_pecas f WHERE producao.pedido_id=? AND producao.parte=? AND f.pedido_id=producao.pedido_id AND f.parte=producao.parte AND f.setor=producao.setor").bind(pedido_id, parte));
  stmts.push(env.DB.prepare("INSERT INTO producao_eventos (pedido_id, parte, setor, status, operador) VALUES (?,?,?,'voltou',?)").bind(pedido_id, parte, m.de_setor, `${u.nome}: ${motivo}`));
  try {
    await env.DB.batch(stmts);
  } catch {
    if (await env.DB.prepare("SELECT 1 AS x FROM mov_producao WHERE id=?").bind("des:" + id).first()) return c.json({ ok: true, duplicado: true });
    return nao("saldo_mudou", "As peças mudaram de lugar enquanto você voltava. Nada foi movido: atualize a tela.");
  }
  return c.json({ ok: true, pecas: op.reduce((s, x) => s + Number(x.qtd), 0), para: NOME[m.de_setor] });
});
