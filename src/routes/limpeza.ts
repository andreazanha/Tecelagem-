// LIMPEZA DE TESTES (só administrador): apaga, de uma vez, os pedidos que a pessoa marcar — para começar a usar pra
// valer. Antes de apagar, guarda uma cópia de cada linha em limpeza_backup. NÃO escreve nada no Syntech.
// Etiquetas de código de barras NÃO são apagadas: sem a ordem, elas voltam a poder dar entrada.
import { temRomaneioPago } from "../pagamento-costura";
import { estornarProntaEntrega } from "./produtos";
import { liberarReposicao } from "../reposicao-seguranca";
import { Hono } from "hono";
import type { Env } from "../index";
import { usuarioLogado } from "../sessao";
import { estornarPedido } from "../estoque-baixa";

export const limpeza = new Hono<{ Bindings: Env }>();

// tabelas que pertencem ao pedido (históricos de estoque/CRM ficam)
const FILHAS = ["pedido_itens", "pedido_historico", "pedido_lembretes", "producao", "producao_eventos", "producao_pausas", "producao_pecas", "producao_envios", "producao_espera", "producao_tecidas",
  "expedicao", "reposicao_defeito", "reposicao_defeito_peca", "reposicao_defeito_evento", "romaneios_costura", "romaneios_tassel", "romaneio_linhas", "erp_reserva", "peca_codigo", "pedido_avisos", "loja_pedido_devolucao", "loja_pedido_rep_troca",
  "reposicao_etiqueta_uso", "estoque_saida", "estoque_saida_etiqueta", "producao_op_estoque"];

limpeza.get("/", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u?.admin) return c.json({ error: "so_admin" }, 403);
  const { results } = await c.env.DB.prepare(
    `SELECT p.id, COALESCE(p.producao_numero, p.erp_numero, p.numero_erp, '') AS numero, COALESCE(p.cliente_nome,'') AS cliente,
            COALESCE(p.observacao,'') AS obs, datetime(p.created_at,'-3 hours') AS criado,
            CASE WHEN p.canal='loja_b2b' THEN COALESCE(p.erp_sync_status,'pendente') ELSE COALESCE(p.status,'') END AS situacao,
            CASE WHEN p.canal='loja_b2b' THEN 'catalogo' WHEN COALESCE(p.canal,'')='reposicao' OR COALESCE(p.reposicao,0)=1 THEN 'reposicao'
                 WHEN COALESCE(p.erp_integracao,0)=1 THEN 'syntech' ELSE 'outros' END AS grupo,
            (SELECT COALESCE(SUM(qtd),0) FROM pedido_itens i WHERE i.pedido_id=p.id) AS pecas,
            (SELECT COALESCE(SUM(qtd),0) FROM erp_reserva r WHERE r.pedido_id=p.id) AS reservado
       FROM pedidos p ORDER BY p.created_at DESC LIMIT 500`
  ).all();
  return c.json({ pedidos: results || [] });
});

limpeza.post("/apagar", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u?.admin) return c.json({ error: "so_admin" }, 403);
  const b = await c.req.json<{ ids?: string[]; confirmo?: string }>().catch(() => ({} as { ids?: string[]; confirmo?: string }));
  if (String(b.confirmo || "").trim().toUpperCase() !== "APAGAR") return c.json({ error: "confirme", msg: "Digite APAGAR para confirmar." }, 400);
  const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(String).filter(Boolean))];
  if (!ids.length) return c.json({ error: "vazio", msg: "Marque ao menos um pedido." }, 400);
  if (ids.length > 25) return c.json({ error: "muitos", msg: "No máximo 25 por vez." }, 400);
  const lote = crypto.randomUUID();
  const autor = { id: u.id, nome: u.nome };
  let apagados = 0;
  const recusados: string[] = [];
  for (const id of ids) {
    const ped = await c.env.DB.prepare("SELECT * FROM pedidos WHERE id=?").bind(id).first<Record<string, unknown>>();
    if (!ped) continue;
    const copias: [string, unknown][] = [["pedidos", ped]];
    const lidas = await c.env.DB.batch<Record<string, unknown>>(FILHAS.map((t) => c.env.DB.prepare(`SELECT * FROM ${t} WHERE pedido_id=?`).bind(id)));
    lidas.forEach((r, i) => (r.results || []).forEach((x) => copias.push([FILHAS[i], x])));
    const lancamentos = [...new Set((lidas[FILHAS.indexOf("producao_op_estoque")].results || []).map((x) => String(x.lancamento_id || "")).filter(Boolean))];
    if (await temRomaneioPago(c.env, id)) { recusados.push(`${ped.numero_erp || id.slice(0, 6)}: tem romaneio já pago à costureira`); continue; }
    if (await c.env.DB.prepare("SELECT 1 AS x FROM romaneios_costura WHERE (pedido_id=?1 OR pedido_id LIKE ?1||'~%') AND retornou=1 AND COALESCE(excluido,0)=0 LIMIT 1").bind(id).first()) { recusados.push(`${ped.numero_erp || id.slice(0, 6)}: tem romaneio devolvido pela costureira`); continue; }
    // reposição com Pedido de Compra ou estoque movimentado não sai em massa
    const trava = await liberarReposicao(c.env, id, u);
    if (!trava.ok) { recusados.push(`${ped.numero_erp || id.slice(0, 6)}: ${trava.body.msg}`); continue; }
    await estornarProntaEntrega(c.env, id);
    // material que o pedido tenha consumido volta para o estoque (mesma regra da exclusão de um pedido)
    await estornarPedido(c.env, id, autor).catch(() => {});
    const guarda = (t: string, x: unknown) => c.env.DB.prepare("INSERT INTO limpeza_backup (lote, por, tabela, dados) VALUES (?,?,?,?)").bind(lote, u.nome, t, JSON.stringify(x));
    const stmts = [
      ...copias.map(([t, x]) => guarda(t, x)),
      ...FILHAS.map((t) => c.env.DB.prepare(`DELETE FROM ${t} WHERE pedido_id=?`).bind(id)),
      c.env.DB.prepare("DELETE FROM romaneios_costura WHERE pedido_id LIKE ?").bind(id + "~%"),
      c.env.DB.prepare("DELETE FROM pedidos WHERE id=?").bind(id),
    ];
    await c.env.DB.batch(stmts);
    // lote de reposição que ficou sem nenhuma ordem sai do histórico
    for (const l of lancamentos) {
      if (await c.env.DB.prepare("SELECT 1 AS x FROM producao_op_estoque WHERE lancamento_id=? LIMIT 1").bind(l).first()) continue;
      const linha = await c.env.DB.prepare("SELECT * FROM reposicao_lancamentos WHERE id=?").bind(l).first();
      if (linha) await c.env.DB.batch([guarda("reposicao_lancamentos", linha), c.env.DB.prepare("DELETE FROM reposicao_lancamentos WHERE id=?").bind(l)]);
    }
    apagados++;
  }
  return c.json({ ok: true, apagados, msg: recusados.length ? "Não excluídos — " + recusados.join(" | ") : undefined });
});
