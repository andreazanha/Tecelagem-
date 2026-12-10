// ETAPA 10: devolução conferida e defeito de peça de estoque. Montado em /api/estoque-pedido.
import { Hono } from "hono";
import type { Env } from "../index";
import { exigirFuncao, exigirAlgumaFuncao } from "../permissoes";
import { instrucoesLiberarReserva, sincronizarSeparacao } from "../estoque-livro";
import { registrar } from "../pedido-historico";

export const estoquePedido = new Hono<{ Bindings: Env }>();
const FUNCOES = ["producao.enviar", "estoque.criar_reposicao", "expedicao.finalizar", "pedido.editar"];

// Pendências abertas (peças que precisam voltar ao estoque ou foram achadas com defeito).
estoquePedido.get("/pendencias", async (c) => {
  const g = await exigirAlgumaFuncao(c, FUNCOES); if ("erro" in g) return g.erro;
  const { results } = await c.env.DB.prepare(
    `SELECT e.*, p.numero_erp, p.cliente_nome FROM estoque_pendencia e LEFT JOIN pedidos p ON p.id=e.pedido_id
      WHERE e.conferido_em IS NULL ORDER BY e.criado_em LIMIT 200`
  ).all<Record<string, unknown>>();
  return c.json({ itens: (results || []).map((r) => ({ ...r, etiqueta: r.etiqueta ? "BT" + String(r.etiqueta).padStart(6, "0") : null })) });
});

// Conferência física: a peça voltou boa (libera a reserva e a etiqueta) ou voltou com defeito (continua pendente de acerto).
estoquePedido.post("/pendencias/:id/conferir", async (c) => {
  const g = await exigirFuncao(c, "estoque.criar_reposicao"); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const b = await c.req.json<{ resultado?: string; motivo?: string }>().catch(() => ({}) as { resultado?: string; motivo?: string });
  const p = await c.env.DB.prepare("SELECT * FROM estoque_pendencia WHERE id=?").bind(id).first<{ pedido_id: string; tipo: string; consumo: string; conferido_em: string | null; codigo: string | null }>();
  if (!p) return c.json({ error: "nao_encontrado", msg: "Pendência não encontrada." }, 404);
  if (p.conferido_em) return c.json({ ok: true, duplicado: true });
  const resultado = String(b.resultado || "");
  const validos = p.tipo === "devolucao" ? ["ok", "defeito"] : ["baixado", "ok"];
  if (!validos.includes(resultado)) return c.json({ error: "resultado_invalido", msg: "Diga o que a conferência encontrou." }, 400);
  if (resultado === "defeito") {
    await c.env.DB.prepare("UPDATE estoque_pendencia SET tipo='defeito', motivo=? WHERE id=? AND conferido_em IS NULL").bind(String(b.motivo || "Voltou com defeito").slice(0, 300), id).run();
    return c.json({ ok: true, virou_defeito: true });
  }
  const consumo = JSON.parse(p.consumo || "[]") as { ref: string; cor: string; tam: string; qtd: number }[];
  // liberar a reserva e marcar como conferido é UMA operação só; se outra pessoa conferiu antes, nada é feito
  try {
    await c.env.DB.batch([
      c.env.DB.prepare("INSERT INTO saldo_producao (pedido_id,parte,chave,setor,situacao,qtd) SELECT ?1,'guarda','guarda','guarda','guarda',-1 WHERE (SELECT conferido_em FROM estoque_pendencia WHERE id=?2) IS NOT NULL").bind(p.pedido_id, id),
      ...instrucoesLiberarReserva(c.env, p.pedido_id, consumo),
      c.env.DB.prepare("UPDATE estoque_pendencia SET conferido_em=datetime('now'), conferido_por=?, resultado=? WHERE id=?").bind(g.u.nome, resultado, id),
    ]);
  } catch (e) {
    const ja = await c.env.DB.prepare("SELECT conferido_em FROM estoque_pendencia WHERE id=?").bind(id).first<{ conferido_em: string | null }>();
    if (ja?.conferido_em) return c.json({ ok: true, duplicado: true });
    throw e;
  }
  await registrar(c.env, p.pedido_id, "estoque_conferido", `Peça ${p.codigo || ""} conferida (${resultado}) por ${g.u.nome}`, g.u.nome);
  return c.json({ ok: true });
});

// Peça de estoque COM DEFEITO: a separação daquela unidade (ou do kit inteiro) é desfeita, a etiqueta fica bloqueada
// e outra peça precisa ser separada no lugar. A baixa do estoque é feita pela Big no Syntech (o sistema não escreve lá).
estoquePedido.post("/:pedido_id/defeito", async (c) => {
  const g = await exigirAlgumaFuncao(c, FUNCOES); if ("erro" in g) return g.erro;
  const pedido_id = c.req.param("pedido_id");
  const b = await c.req.json<{ codigo?: string; motivo?: string }>().catch(() => ({}) as { codigo?: string; motivo?: string });
  const motivo = String(b.motivo || "").trim().slice(0, 300);
  if (!motivo) return c.json({ error: "sem_motivo", msg: "Diga qual é o defeito." }, 400);
  type U = { codigo: string; ref: string | null; cor: string | null; tamanho: string | null; nivel: string; grupo: number | null; etiqueta: number | null; separado_em: string | null };
  const col = "codigo, ref, cor, tamanho, nivel, grupo, etiqueta, separado_em";
  const peca = await c.env.DB.prepare(`SELECT ${col} FROM peca_codigo WHERE pedido_id=? AND codigo=?`).bind(pedido_id, String(b.codigo || "").trim()).first<U>();
  if (!peca) return c.json({ error: "nao_encontrado", msg: "Essa peça não é deste pedido." }, 404);
  const unidade = peca.grupo != null && peca.nivel === "peca" ? await c.env.DB.prepare(`SELECT ${col} FROM peca_codigo WHERE pedido_id=? AND nivel='kit' AND grupo=?`).bind(pedido_id, peca.grupo).first<U>() : peca;
  if (!unidade?.separado_em) return c.json({ error: "nao_separada", msg: "Essa peça ainda não foi separada." }, 409);
  const noLivro = await c.env.DB.prepare("SELECT 1 AS x FROM saldo_producao WHERE pedido_id=? AND parte LIKE 'pronta-entrega%' LIMIT 1").bind(pedido_id).first();
  if (!noLivro) return c.json({ error: "fora_do_livro", msg: "Este pedido usa a separação antiga: use o Desfazer e avise o estoque do defeito." }, 409);
  const doKit = unidade.nivel === "kit";
  const codigos = doKit ? (await c.env.DB.prepare("SELECT codigo, etiqueta FROM peca_codigo WHERE pedido_id=? AND grupo=?").bind(pedido_id, unidade.grupo).all<{ codigo: string; etiqueta: number | null }>()).results || [] : [unidade];
  const marcas = codigos.map(() => "?").join(",");
  const saiu = await c.env.DB.prepare(`SELECT 1 AS x FROM entrega_parcial_peca WHERE codigo IN (${marcas}) LIMIT 1`).bind(...codigos.map((x) => x.codigo)).first();
  if (saiu) return c.json({ error: "ja_saiu", msg: "Essa peça já saiu para o cliente. Trate como devolução, não por aqui." }, 409);
  const stmts: D1PreparedStatement[] = [c.env.DB.prepare("INSERT INTO saldo_producao (pedido_id,parte,chave,setor,situacao,qtd) SELECT ?1,'guarda','guarda','guarda','guarda',-1 WHERE (SELECT separado_em FROM peca_codigo WHERE pedido_id=?1 AND codigo=?2) IS NULL").bind(pedido_id, unidade.codigo)];
  // a etiqueta bipada na peça com defeito (a da unidade, ou a da peça de dentro do kit) fica bloqueada
  const etiquetas = [...new Set(codigos.map((x) => x.etiqueta).concat(unidade.etiqueta).filter((x): x is number => !!x))];
  for (const [i, et] of (etiquetas.length ? etiquetas : [null]).entries())
    stmts.push(c.env.DB.prepare("INSERT INTO estoque_pendencia (id, pedido_id, tipo, codigo, etiqueta, ref, cor, tamanho, motivo, criado_por) VALUES (?,?,'defeito',?,?,?,?,?,?,?)")
      .bind(crypto.randomUUID(), pedido_id, i ? null : unidade.codigo, et, unidade.ref, unidade.cor, unidade.tamanho, motivo, g.u.nome));
  stmts.push(c.env.DB.prepare(`UPDATE peca_codigo SET separado_em=NULL, separado_por=NULL, bipado_em=NULL, bipado_por=NULL, etiqueta=NULL WHERE pedido_id=? AND codigo IN (${marcas})`).bind(pedido_id, ...codigos.map((x) => x.codigo)));
  try { await c.env.DB.batch(stmts); } catch { return c.json({ error: "nao_separada", msg: "Essa peça já foi tratada. Atualize a tela." }, 409); }
  await sincronizarSeparacao(c.env, pedido_id, { id: g.u.id, nome: g.u.nome });
  await registrar(c.env, pedido_id, "estoque_defeito", `Peça de estoque com defeito ${unidade.codigo}: ${motivo} — por ${g.u.nome}`, g.u.nome);
  return c.json({ ok: true });
});
