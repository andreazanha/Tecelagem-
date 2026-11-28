// AUTENTICAÇÃO — primeiro acesso (bootstrap), login, logout, trocar senha.
import { Hono } from "hono";
import type { Env } from "../index";
import type { UsuarioAuth } from "../sessao";
import { hashSenha, conferirSenha } from "../senha-hash";
import { usuarioLogado, lerToken, novoId, novoToken, COOKIE_SESSAO } from "../sessao";

const app = new Hono<{ Bindings: Env; Variables: { usuario: UsuarioAuth } }>();

const DIAS = 30;
function cookieSessao(token: string): string {
  const maxAge = DIAS * 24 * 60 * 60;
  return `${COOKIE_SESSAO}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

async function contarUsuarios(env: Env): Promise<number> {
  const r = await env.DB.prepare(`SELECT COUNT(*) AS n FROM usuarios`).first<{ n: number }>();
  return r?.n ?? 0;
}

async function criarSessao(env: Env, usuarioId: string): Promise<string> {
  const token = novoToken();
  await env.DB.prepare(
    `INSERT INTO sessoes (token, usuario_id, expira_em) VALUES (?, ?, datetime('now', '+${DIAS} days'))`
  ).bind(token, usuarioId).run();
  return token;
}

// Estado do sistema: precisa criar o primeiro acesso?
app.get("/estado", async (c) => {
  const n = await contarUsuarios(c.env);
  return c.json({ precisa_bootstrap: n === 0 });
});

// Primeiro acesso: só funciona enquanto NÃO existe nenhum usuário.
app.post("/bootstrap", async (c) => {
  const n = await contarUsuarios(c.env);
  if (n > 0) return c.json({ error: "ja_configurado" }, 409);
  const body = await c.req.json().catch(() => ({}));
  const nome = String(body.nome || "").trim();
  const usuario = String(body.usuario || "").trim().toLowerCase();
  const senha = String(body.senha || "");
  if (!nome || !usuario) return c.json({ error: "faltam_dados" }, 400);
  if (senha.length < 8) return c.json({ error: "senha_curta", msg: "A senha precisa ter pelo menos 8 caracteres." }, 400);
  const id = novoId();
  await c.env.DB.prepare(
    `INSERT INTO usuarios (id, nome, usuario, senha, admin) VALUES (?, ?, ?, ?, 1)`
  ).bind(id, nome, usuario, await hashSenha(senha)).run();
  const token = await criarSessao(c.env, id);
  c.header("Set-Cookie", cookieSessao(token));
  return c.json({ ok: true, token, usuario: { id, nome, usuario, admin: true } });
});

// Login.
app.post("/login", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const usuario = String(body.usuario || "").trim().toLowerCase();
  const senha = String(body.senha || "");
  if (!usuario || !senha) return c.json({ error: "faltam_dados" }, 400);
  const row = await c.env.DB.prepare(
    `SELECT id, nome, usuario, senha, admin FROM usuarios WHERE usuario = ? AND COALESCE(bloqueado,0)=0`
  ).bind(usuario).first<{ id: string; nome: string; usuario: string; senha: string | null; admin: number }>();
  // Mensagem genérica (não revela se o usuário existe).
  const generico = () => c.json({ error: "login_invalido", msg: "Usuário ou senha incorretos." }, 401);
  if (!row || !row.senha) return generico();
  if (!(await conferirSenha(senha, row.senha))) return generico();
  const token = await criarSessao(c.env, row.id);
  c.header("Set-Cookie", cookieSessao(token));
  return c.json({ ok: true, token, usuario: { id: row.id, nome: row.nome, usuario: row.usuario, admin: !!row.admin } });
});

// Quem sou eu (sessão válida).
app.get("/eu", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "nao_autenticado" }, 401);
  return c.json({ usuario: u });
});

// Sair.
app.post("/logout", async (c) => {
  const token = lerToken(c);
  if (token) await c.env.DB.prepare(`DELETE FROM sessoes WHERE token = ?`).bind(token).run();
  c.header("Set-Cookie", `${COOKIE_SESSAO}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
  return c.json({ ok: true });
});

// Trocar a própria senha.
app.post("/trocar-senha", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "nao_autenticado" }, 401);
  const body = await c.req.json().catch(() => ({}));
  const atual = String(body.atual || "");
  const nova = String(body.nova || "");
  if (nova.length < 8) return c.json({ error: "senha_curta", msg: "A nova senha precisa ter pelo menos 8 caracteres." }, 400);
  const row = await c.env.DB.prepare(`SELECT senha FROM usuarios WHERE id = ?`).bind(u.id).first<{ senha: string | null }>();
  if (!row || !(await conferirSenha(atual, row.senha))) return c.json({ error: "senha_atual_errada", msg: "A senha atual está incorreta." }, 400);
  await c.env.DB.prepare(`UPDATE usuarios SET senha = ? WHERE id = ?`).bind(await hashSenha(nova), u.id).run();
  return c.json({ ok: true });
});

export default app;
