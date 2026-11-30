// ADMINISTRAÇÃO DO USUÁRIO IA — só o administrador (nunca a própria IA: /api/ia é bloqueado p/ ela).
// Política (livre/aprovação/bloqueado), fila de aprovações, histórico e o token da IA.
import { Hono } from "hono";
import type { Env } from "../index";
import { usuarioLogado } from "../sessao";
import { hashSenha } from "../senha-hash";

export const ia = new Hono<{ Bindings: Env }>();

// Só admin humano (usuário IA não entra, mesmo que vire admin por engano).
ia.use("*", async (c, next) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "nao_autenticado", relogar: true }, 401);
  const ehIA = await c.env.DB.prepare("SELECT COALESCE(ia,0) AS ia FROM usuarios WHERE id=?").bind(u.id).first<{ ia: number }>();
  if (!u.admin || ehIA?.ia) return c.json({ error: "sem_permissao", msg: "Só o administrador." }, 403);
  c.set("adminId" as never, u.id as never);
  await next();
});

const MODOS = ["livre", "aprovacao", "bloqueado"];

ia.get("/politicas", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT id, metodo, padrao, modo, nota FROM ia_politicas ORDER BY padrao, metodo").all();
  return c.json(results || []);
});
// Cria/atualiza uma regra: { metodo, padrao, modo, nota }
ia.put("/politicas", async (c) => {
  const b = await c.req.json<{ metodo?: string; padrao?: string; modo?: string; nota?: string }>().catch(() => ({} as { metodo?: string; padrao?: string; modo?: string; nota?: string }));
  const metodo = String(b.metodo || "*").toUpperCase();
  const padrao = String(b.padrao || "").trim();
  if (!["*", "GET", "POST", "PUT", "PATCH", "DELETE"].includes(metodo)) return c.json({ error: "metodo_invalido" }, 400);
  if (!padrao.startsWith("/api/")) return c.json({ error: "padrao_invalido", msg: "O caminho começa com /api/." }, 400);
  if (!MODOS.includes(String(b.modo))) return c.json({ error: "modo_invalido" }, 400);
  await c.env.DB.prepare(
    "INSERT INTO ia_politicas (metodo,padrao,modo,nota) VALUES (?,?,?,?) ON CONFLICT(metodo,padrao) DO UPDATE SET modo=excluded.modo, nota=excluded.nota"
  ).bind(metodo, padrao, b.modo, (b.nota || "").slice(0, 200) || null).run();
  return c.json({ ok: true });
});
ia.delete("/politicas/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM ia_politicas WHERE id=?").bind(Number(c.req.param("id"))).run();
  return c.json({ ok: true });
});

ia.get("/aprovacoes", async (c) => {
  const st = c.req.query("status") || "pendente";
  const { results } = await c.env.DB.prepare(
    "SELECT id, metodo, caminho, corpo, status, criado_em, decidido_em, usado_em FROM ia_aprovacoes WHERE status=? ORDER BY id DESC LIMIT 100"
  ).bind(st).all();
  return c.json(results || []);
});
ia.post("/aprovacoes/:id/decidir", async (c) => {
  const b = await c.req.json<{ aprovar?: boolean }>().catch(() => ({} as { aprovar?: boolean }));
  const adminId = String(c.get("adminId" as never));
  const r = await c.env.DB.prepare(
    "UPDATE ia_aprovacoes SET status=?, decidido_por=?, decidido_em=datetime('now') WHERE id=? AND status='pendente'"
  ).bind(b.aprovar ? "aprovada" : "recusada", adminId, Number(c.req.param("id"))).run();
  if (!Number(r.meta.changes)) return c.json({ error: "nao_pendente", msg: "Esse pedido já foi decidido." }, 409);
  return c.json({ ok: true });
});

ia.get("/auditoria", async (c) => {
  const lim = Math.min(500, Math.max(1, Number(c.req.query("limit")) || 100));
  const { results } = await c.env.DB.prepare(
    "SELECT id, em, metodo, caminho, modo, status, corpo, aprovacao_id, idem, ms FROM ia_auditoria ORDER BY id DESC LIMIT ?"
  ).bind(lim).all();
  return c.json(results || []);
});

// Conta da IA (uma só). Sem permissão fina nenhuma até o administrador liberar na tela de Acessos.
ia.get("/usuario", async (c) => {
  const u = await c.env.DB.prepare("SELECT id, nome, usuario, COALESCE(bloqueado,0) AS bloqueado FROM usuarios WHERE ia=1 LIMIT 1").first();
  return c.json(u || null);
});
ia.post("/usuario", async (c) => {
  const ja = await c.env.DB.prepare("SELECT id FROM usuarios WHERE ia=1 LIMIT 1").first<{ id: string }>();
  if (ja) return c.json({ ok: true, id: ja.id, ja_existia: true });
  const id = crypto.randomUUID();
  const senha = await hashSenha(crypto.randomUUID() + crypto.randomUUID()); // ninguém conhece: a IA entra só por token
  await c.env.DB.prepare(
    "INSERT INTO usuarios (id, nome, usuario, senha, admin, paginas, ia, perm_configurado) VALUES (?, 'Claude IA', 'claude-ia', ?, 0, '[]', 1, 1)"
  ).bind(id, senha).run();
  return c.json({ ok: true, id });
});
// Gera um token NOVO (o anterior deixa de valer). Mostrado UMA vez — guarde no computador.
ia.post("/token", async (c) => {
  const u = await c.env.DB.prepare("SELECT id FROM usuarios WHERE ia=1 LIMIT 1").first<{ id: string }>();
  if (!u) return c.json({ error: "sem_usuario_ia", msg: "Crie o usuário IA primeiro." }, 409);
  const token = "ia_" + crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
  await c.env.DB.prepare("DELETE FROM sessoes WHERE usuario_id=?").bind(u.id).run();
  await c.env.DB.prepare("INSERT INTO sessoes (token, usuario_id, expira_em) VALUES (?, ?, datetime('now','+180 days'))").bind(token, u.id).run();
  return c.json({ ok: true, token, expira_em_dias: 180 });
});
// Desliga a IA na hora (bloqueia a conta e derruba o token).
ia.post("/desligar", async (c) => {
  const u = await c.env.DB.prepare("SELECT id FROM usuarios WHERE ia=1 LIMIT 1").first<{ id: string }>();
  if (!u) return c.json({ ok: true });
  await c.env.DB.prepare("UPDATE usuarios SET bloqueado=1 WHERE id=?").bind(u.id).run();
  await c.env.DB.prepare("DELETE FROM sessoes WHERE usuario_id=?").bind(u.id).run();
  return c.json({ ok: true });
});
ia.post("/religar", async (c) => {
  await c.env.DB.prepare("UPDATE usuarios SET bloqueado=0 WHERE ia=1").run();
  return c.json({ ok: true });
});
