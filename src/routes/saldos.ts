// PRODUÇÃO PARCIAL — ETAPA 1: consulta e conferência do livro de saldos (só administrador). LEITURA: nenhuma rota daqui
// move peça, e a conferência só REGISTRA divergência (nunca corrige). A chave "parcial_v2" começa DESLIGADA.
import { Hono } from "hono";
import type { Env } from "../index";
import { usuarioLogado } from "../sessao";
import { chaveLinha } from "../parcial-linha";
import { conferirSaldos, parcialV2Ativo, type LinhaOriginal } from "../saldo-producao";
import { blocosDaParte } from "./producao";

export const saldos = new Hono<{ Bindings: Env }>();

saldos.use("*", async (c, next) => {
  const u = await usuarioLogado(c.env, c);
  if (!u?.admin) return c.json({ error: "so_admin" }, 403);
  await next();
});

// Chave de ativação (padrão: desligada). Ligar/desligar é decisão do administrador.
saldos.get("/chave", async (c) => c.json({ parcial_v2: await parcialV2Ativo(c.env) }));
saldos.post("/chave", async (c) => {
  const b = await c.req.json<{ ativo?: boolean }>().catch(() => ({}) as { ativo?: boolean });
  await c.env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES ('parcial_v2', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, atualizado_em = datetime('now')")
    .bind(b.ativo ? "1" : "0").run();
  return c.json({ ok: true, parcial_v2: !!b.ativo });
});

// Divergências abertas no sistema todo.
saldos.get("/divergencias", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT * FROM saldo_divergencia WHERE resolvido_em IS NULL ORDER BY detectado_em DESC LIMIT 500").all();
  return c.json(results || []);
});

// Saldos e histórico de um pedido.
saldos.get("/:pedido_id", async (c) => {
  const id = c.req.param("pedido_id");
  const [s, m] = await Promise.all([
    c.env.DB.prepare("SELECT parte, chave, setor, situacao, qtd FROM saldo_producao WHERE pedido_id=? ORDER BY parte, chave, setor").bind(id).all(),
    c.env.DB.prepare("SELECT * FROM mov_producao WHERE pedido_id=? ORDER BY criado_em, rowid LIMIT 1000").bind(id).all(),
  ]);
  return c.json({ saldos: s.results || [], movimentacoes: m.results || [] });
});

// Conferência: soma dos saldos × quantidade do pedido, LINHA A LINHA. `?registrar=1` grava as divergências achadas.
saldos.get("/:pedido_id/conferencia", async (c) => {
  const id = c.req.param("pedido_id");
  const info = await c.env.DB.prepare("SELECT numero_erp, codigo_pai FROM pedidos WHERE id=?").bind(id).first<{ numero_erp: string | null; codigo_pai: string | null }>();
  if (!info) return c.json({ error: "pedido_nao_encontrado" }, 404);
  const { results: partes } = await c.env.DB.prepare("SELECT DISTINCT parte FROM producao WHERE pedido_id=?").bind(id).all<{ parte: string }>();
  const originais: LinhaOriginal[] = [];
  for (const { parte } of partes || []) {
    const blocos = await blocosDaParte(c.env, id, parte, info);
    for (const bl of blocos) for (const s of bl.sizes) originais.push({ parte, chave: chaveLinha(bl.cor, bl.modelo, s.tipo, s.tamanho, s.tassel), qtd: Number(s.qtd) || 0 });
  }
  return c.json(await conferirSaldos(c.env, id, originais, c.req.query("registrar") === "1"));
});
