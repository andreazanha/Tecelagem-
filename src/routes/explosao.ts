// EXPLOSÃO no livro de saldos: acompanhar cada PEDIDO ORIGINAL de dentro dela e cancelar um sem tocar nos outros.
// Não existe saldo da explosão: tudo aqui é lido do mesmo livro, separado pela origem que está na chave da linha.
import { Hono } from "hono";
import type { Env } from "../index";
import { exigirAlgumaFuncao, exigirFuncao } from "../permissoes";
import { origemDaChave } from "../parcial-linha";
import { ehExplosao, origemDoItem } from "../linhas-pedido";
import { atribuirOrigens } from "../expedicao-livro";
import { planejarAlteracao, ajustarCodigos } from "../alterar-livro";
import { unidadesEsperadas, atualizarPecasDosCards } from "./pedidos";
import { consumoDoPedido, baixarPorPedido, estornarPedido } from "../estoque-baixa";

export const explosao = new Hono<{ Bindings: Env }>();

const SETORES = ["tecelagem", "passadoria", "corte", "costura", "revisao", "expedicao"];
export interface PedidoDaExplosao { origem: string; cliente: string; total: number; setores: Record<string, number>; retrabalho: number; saiu: number; codigos: number; bipadas: number; pronto: boolean; cancelado: boolean }

export async function pedidosDaExplosao(env: Env, id: string): Promise<{ ped: { numero_erp: string | null; codigo_pai: string | null; cliente_nome: string }; pedidos: PedidoDaExplosao[] } | null> {
  const ped = await env.DB.prepare("SELECT numero_erp, codigo_pai, cliente_nome FROM pedidos WHERE id=?").bind(id).first<{ numero_erp: string | null; codigo_pai: string | null; cliente_nome: string }>();
  if (!ped || !ehExplosao(ped)) return null;
  await atribuirOrigens(env, id);
  const mapa = new Map<string, PedidoDaExplosao>();
  const de = (origem: string) => {
    let p = mapa.get(origem);
    if (!p) mapa.set(origem, (p = { origem, cliente: "", total: 0, setores: Object.fromEntries(SETORES.map((s) => [s, 0])), retrabalho: 0, saiu: 0, codigos: 0, bipadas: 0, pronto: false, cancelado: false }));
    return p;
  };
  const { results: itens } = await env.DB.prepare("SELECT origem, origem_cliente, qtd FROM pedido_itens WHERE pedido_id=?").bind(id).all<{ origem: string | null; origem_cliente: string | null; qtd: number }>();
  for (const i of itens || []) { const p = de(origemDoItem(i, ped)); if (!p.cliente) p.cliente = i.origem_cliente || ""; }
  const { results: saldos } = await env.DB.prepare("SELECT chave, setor, situacao, SUM(qtd) AS q FROM saldo_producao WHERE pedido_id=? AND situacao<>'cancelado' AND qtd>0 GROUP BY chave, setor, situacao").bind(id).all<{ chave: string; setor: string; situacao: string; q: number }>();
  for (const s of saldos || []) {
    const p = de(origemDaChave(s.chave)); const q = Number(s.q);
    p.total += q;
    if (s.situacao === "retrabalho") p.retrabalho += q;
    else if (s.situacao === "expedido") p.saiu += q;
    else p.setores[s.setor] = (p.setores[s.setor] || 0) + q;
  }
  const { results: cods } = await env.DB.prepare(
    `SELECT p.origem, COUNT(*) AS n, SUM(CASE WHEN p.bipado_em IS NOT NULL THEN 1 ELSE 0 END) AS b FROM peca_codigo p WHERE p.pedido_id=? AND p.nivel='peca'
       AND NOT EXISTS (SELECT 1 FROM entrega_parcial_peca e WHERE e.codigo=p.codigo) GROUP BY p.origem`
  ).bind(id).all<{ origem: string | null; n: number; b: number }>();
  for (const x of cods || []) if (x.origem && mapa.has(x.origem)) { const p = de(x.origem); p.codigos = Number(x.n); p.bipadas = Number(x.b); }
  const { results: guardados } = await env.DB.prepare("SELECT origem, cliente, cancelado_em FROM explosao_origem WHERE explosao_id=?").bind(id).all<{ origem: string; cliente: string | null; cancelado_em: string | null }>();
  for (const g of guardados || []) { const p = de(g.origem); p.cliente = p.cliente || g.cliente || ""; p.cancelado = !!g.cancelado_em; }
  for (const p of mapa.values()) {
    p.cliente = p.cliente || ped.cliente_nome;
    // pronto = tudo o que falta sair deste pedido já está na Expedição (e nada em retrabalho)
    p.pronto = !p.cancelado && p.retrabalho === 0 && p.setores.expedicao > 0 && p.setores.expedicao + p.saiu === p.total;
  }
  return { ped, pedidos: [...mapa.values()].sort((a, b) => a.origem.localeCompare(b.origem, "pt-BR", { numeric: true })) };
}

// Explosões que estão no livro (?setor= só as que têm peça nele), com cada pedido original.
explosao.get("/", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["producao.iniciar", "producao.finalizar", "producao.enviar", "pedidos"]); if ("erro" in g) return g.erro;
  const setor = String(c.req.query("setor") || "");
  const { results } = await c.env.DB.prepare(
    `SELECT DISTINCT p.id, p.numero_erp, p.codigo_pai FROM pedidos p JOIN saldo_producao s ON s.pedido_id=p.id AND s.qtd>0 AND s.situacao NOT IN ('cancelado','expedido')
      WHERE (COALESCE(p.codigo_pai,'')<>'' OR INSTR(COALESCE(p.numero_erp,''),',')>0) AND COALESCE(p.status,'')<>'excluido' AND (?1='' OR s.setor=?1) ORDER BY p.codigo_pai LIMIT 40`
  ).bind(setor).all<{ id: string; numero_erp: string | null; codigo_pai: string | null }>();
  const itens = [];
  for (const e of results || []) {
    const r = await pedidosDaExplosao(c.env, e.id);
    if (r) itens.push({ id: e.id, codigo: e.codigo_pai || e.numero_erp, pedidos: r.pedidos });
  }
  return c.json({ itens, admin: !!g.u.admin });
});

// Cancela UM pedido de dentro da explosão. Os outros não mudam.
explosao.post("/:id/cancelar", async (c) => {
  const g = await exigirFuncao(c, "pedido.excluir"); if ("erro" in g) return g.erro;
  if (!g.u.admin) return c.json({ error: "so_master", msg: "Só o master pode cancelar um pedido." }, 403);
  const env = c.env, id = c.req.param("id"), quem = { id: g.u.id, nome: g.u.nome };
  const b = await c.req.json<{ origem?: string; motivo?: string }>().catch(() => ({}) as { origem?: string; motivo?: string });
  const origem = String(b.origem || "").trim(), motivo = String(b.motivo || "").trim().slice(0, 300);
  if (!motivo) return c.json({ error: "sem_motivo", msg: "Diga por que está cancelando." }, 400);
  const r = await pedidosDaExplosao(env, id);
  if (!r) return c.json({ error: "nao_encontrado", msg: "Explosão não encontrada." }, 404);
  const alvo = r.pedidos.find((p) => p.origem === origem);
  if (!alvo) return c.json({ error: "nao_encontrado", msg: "Esse pedido não está nesta explosão." }, 404);
  if (alvo.cancelado) return c.json({ ok: true, duplicado: true });
  if (alvo.saiu) return c.json({ error: "ja_saiu", msg: `O pedido ${origem} já teve peças enviadas. Cancele a entrega antes.` }, 409);
  if (!r.pedidos.some((p) => p.origem !== origem && !p.cancelado && p.total > p.saiu)) return c.json({ error: "ultimo", msg: "É o único pedido que ainda falta sair desta explosão: não dá para cancelar por aqui. Fale com o PCP." }, 409);
  const itens = (await env.DB.prepare("SELECT * FROM pedido_itens WHERE pedido_id=?").bind(id).all<Record<string, string | number | null>>()).results || [];
  const dele = itens.filter((i) => origemDoItem(i as { origem: string | null }, r.ped) === origem);
  if (dele.some((i) => Number(i.kit))) return c.json({ error: "kit_no_livro", msg: "Este pedido tem KIT (separação de estoque). Fale com o PCP: não dá para cancelar por aqui." }, 409);
  const resto = itens.filter((i) => !dele.includes(i));
  const plano = await planejarAlteracao(env, id, resto as never, quem, `origem|${id}|${origem}`);
  if ("erro" in plano) return c.json({ error: plano.erro, msg: plano.msg }, 409);
  try {
    await env.DB.batch([
      env.DB.prepare("INSERT OR IGNORE INTO livro_liberacao (pedido_id) VALUES (?)").bind(id),
      ...dele.map((i) => env.DB.prepare("DELETE FROM pedido_itens WHERE id=?").bind(i.id)),
      env.DB.prepare(`INSERT INTO explosao_origem (explosao_id,origem,cliente,itens_json,cancelado_em,cancelado_por,motivo) VALUES (?,?,?,?,datetime('now'),?,?)
        ON CONFLICT(explosao_id,origem) DO UPDATE SET cancelado_em=excluded.cancelado_em, cancelado_por=excluded.cancelado_por, motivo=excluded.motivo`).bind(id, origem, alvo.cliente, JSON.stringify(dele), quem.nome, motivo),
      ...plano.stmts,
      env.DB.prepare("DELETE FROM livro_liberacao WHERE pedido_id=?").bind(id),
    ]);
  } catch {
    return c.json({ error: "saldo_mudou", msg: "As peças mudaram de lugar enquanto você cancelava. Nada foi alterado: tente de novo." }, 409);
  }
  const exp = await unidadesEsperadas(env, id);
  if (exp) await ajustarCodigos(env, id, exp.unidades, quem.nome, `canc-${id}-${origem}`);
  try { await estornarPedido(env, id, quem); await baixarPorPedido(env, id, await consumoDoPedido(env, id), quem); } catch { /* ajusta depois */ }
  await atualizarPecasDosCards(env, id);
  return c.json({ ok: true, pecas: plano.sairam });
});
