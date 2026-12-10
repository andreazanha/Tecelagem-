// SESSÃO / IDENTIDADE (barreira de acesso REAL no servidor).
// Lê o token de sessão (crachá) do cabeçalho, confere no banco e devolve o usuário REAL — sem
// confiar em nada que o navegador mande. As permissões vêm frescas do cadastro (join usuarios),
// então revogar cargo/bloquear vale já no próximo request.
//
// Mora aqui (e não em routes/atendimento) para que o módulo de permissões e as demais rotas possam
// importar sem criar import circular com atendimento.
import type { Context } from "hono";
import type { Env } from "./index";
import { equipamentoDe, modosAtivos, TELA_DO_SETOR } from "./acesso";

export interface UsuarioAuth { id: string; nome: string; usuario: string; admin: boolean; paginas: string[]; ia?: boolean }

// Lê um cookie pelo nome do cabeçalho Cookie (sem dependência externa).
export function lerCookie(cookieHeader: string | null | undefined, nome: string): string {
  for (const p of String(cookieHeader || "").split(";")) {
    const i = p.indexOf("=");
    if (i < 0) continue;
    if (p.slice(0, i).trim() === nome) return decodeURIComponent(p.slice(i + 1).trim());
  }
  return "";
}

// Nome do cookie de sessão da equipe (HttpOnly). Serve só pra <img>/download carregarem
// autenticados (não dá pra mandar header Authorization num <img src>). As chamadas normais
// (fetch/XHR) continuam usando o token Bearer do localStorage.
export const COOKIE_SESSAO = "bt_sess";

export function tokenDe(c: Context): string {
  const auth = c.req.header("authorization") || "";
  return (auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : (c.req.header("x-auth-token") || "").trim())
    || lerCookie(c.req.header("cookie"), COOKIE_SESSAO)   // fallback: cookie (pra imagens/downloads)
    || (c.req.query("auth") || "").trim();                 // fallback: ?auth= (imagem/áudio/vídeo/PDF em <img>/<a>, que não mandam header)
}

export async function usuarioLogado(env: Env, c: Context): Promise<UsuarioAuth | null> {
  // Operação confirmada com usuário + senha neste pedido (ver acesso-guard).
  const confirmado = (c as any).get?.("autorizado") as UsuarioAuth | undefined;
  if (confirmado) return confirmado;
  // Terminal coletivo: ninguém fica conectado em nome próprio; a identidade é a do aparelho, só para consultar.
  const eq = await equipamentoDe(env, c);
  if (eq && eq.ativo && eq.modo === "terminal" && (await modosAtivos(env))) {
    const tela = TELA_DO_SETOR[eq.setor];
    return { id: "term:" + eq.id, nome: eq.nome, usuario: "terminal", admin: false, paginas: [...(tela ? [tela] : []), "todos-pedidos"] };
  }
  const token = tokenDe(c);
  if (!token) return null;
  // Consulta o "crachá" no banco. Se o banco der um soluço (erro transitório), tentamos de novo
  // antes de dizer "sessão inválida" — assim um piscar do D1 não desloga a pessoa no meio do uso.
  const q = () => env.DB.prepare(
    `SELECT u.id, u.nome, u.usuario, u.admin, u.paginas, COALESCE(u.ia,0) AS ia
       FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id
      WHERE s.token = ? AND s.expira_em > datetime('now') AND COALESCE(u.bloqueado,0)=0`
  ).bind(token).first<{ id: string; nome: string; usuario: string; admin: number; paginas: string; ia: number }>();
  let row: { id: string; nome: string; usuario: string; admin: number; paginas: string; ia: number } | null = null;
  try {
    row = await q();
  } catch {
    try { await new Promise((r) => setTimeout(r, 150)); row = await q(); } catch { row = null; }
  }
  if (!row) return null;
  let paginas: string[] = [];
  try { paginas = JSON.parse(row.paginas || "[]"); } catch { paginas = []; }
  return { id: row.id, nome: row.nome, usuario: row.usuario, admin: !!row.admin, paginas, ia: !!row.ia };
}
