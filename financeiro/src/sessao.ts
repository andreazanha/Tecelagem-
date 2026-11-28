// SESSÃO / IDENTIDADE — barreira de acesso real no servidor.
// Lê o token do cabeçalho (Bearer / X-Auth-Token / cookie / ?auth=), confere no banco
// e devolve o usuário real. Permissões vêm frescas do cadastro a cada request.
import type { Context } from "hono";
import type { Env } from "./index";

export interface UsuarioAuth { id: string; nome: string; usuario: string; admin: boolean }

export const COOKIE_SESSAO = "btf_sess"; // "btf" = Big Tricot Financeiro

export function lerCookie(cookieHeader: string | null | undefined, nome: string): string {
  for (const p of String(cookieHeader || "").split(";")) {
    const i = p.indexOf("=");
    if (i < 0) continue;
    if (p.slice(0, i).trim() === nome) return decodeURIComponent(p.slice(i + 1).trim());
  }
  return "";
}

export function lerToken(c: Context): string {
  const auth = c.req.header("authorization") || "";
  return (auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : (c.req.header("x-auth-token") || "").trim())
    || lerCookie(c.req.header("cookie"), COOKIE_SESSAO)
    || (c.req.query("auth") || "").trim();
}

export async function usuarioLogado(env: Env, c: Context): Promise<UsuarioAuth | null> {
  const token = lerToken(c);
  if (!token) return null;
  const q = () => env.DB.prepare(
    `SELECT u.id, u.nome, u.usuario, u.admin
       FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id
      WHERE s.token = ? AND s.expira_em > datetime('now') AND COALESCE(u.bloqueado,0)=0`
  ).bind(token).first<{ id: string; nome: string; usuario: string; admin: number }>();
  let row: { id: string; nome: string; usuario: string; admin: number } | null = null;
  try { row = await q(); }
  catch { try { await new Promise((r) => setTimeout(r, 150)); row = await q(); } catch { row = null; } }
  if (!row) return null;
  return { id: row.id, nome: row.nome, usuario: row.usuario, admin: !!row.admin };
}

// Gera um id/token aleatório (sem dependência externa).
export function novoId(): string {
  return crypto.randomUUID().replace(/-/g, "");
}
export function novoToken(): string {
  return crypto.randomUUID() + crypto.randomUUID().replace(/-/g, "");
}
