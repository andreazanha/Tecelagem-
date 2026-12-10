// Regras dos modos de equipamento, aplicadas a TODA rota /api (chamado pela barreira em index.ts).
import type { Context } from "hono";
import type { Env } from "./index";
import { equipamentoDe, modosAtivos, resumo, registrar, IDENTIFICACAO_VALE_MIN, type Equipamento } from "./acesso";
import { tokenDe, type UsuarioAuth } from "./sessao";

// Gravações que não são "operação de usuário" (preferências, avisos, chat, o próprio acesso).
const LIVRES = ["/api/acesso/bloquear", "/api/acesso/desbloquear", "/api/acesso/autorizar", "/api/usuarios/login", "/api/usuarios/logout", "/api/usuarios/definir-senha", "/api/usuarios/atalhos", "/api/operadores/validar", "/api/push/", "/api/chat/"];
// No compartilhado, estas são as movimentações que exigem a identificação recente de quem está na tela.
const MOVIMENTOS = ["/api/producao", "/api/pedidos", "/api/expedicao", "/api/romaneios", "/api/costura", "/api/reposicao", "/api/etiquetas", "/api/reservas"];
const casa = (caminho: string, lista: string[]) => lista.some((p) => caminho === p || caminho.startsWith(p.endsWith("/") ? p : p + "/"));
const ehBipagem = (caminho: string) => caminho.endsWith("/conferencia-bipar");

const identificar = (c: Context, motivo: string) => c.json({ error: "identificar", msg: motivo }, 428);

// Devolve uma resposta quando o pedido deve parar aqui; null quando pode seguir.
export async function guardaDeAcesso(c: Context): Promise<Response | null> {
  const env = c.env as Env;
  const metodo = c.req.method, caminho = new URL(c.req.url).pathname;
  const escrita = metodo !== "GET" && metodo !== "HEAD" && metodo !== "OPTIONS";
  const token = tokenDe(c);

  const eq = await equipamentoDe(env, c);
  // Aparelho não cadastrado (ou modos desligados): como sempre foi, sem nenhuma consulta a mais.
  if (!eq || !(await modosAtivos(env))) return null;

  // Tela bloqueada: a sessão existe, mas nada anda até a senha ser digitada.
  if (token && !casa(caminho, ["/api/acesso/desbloquear", "/api/acesso/equipamento", "/api/acesso/autorizar", "/api/usuarios/logout"])) {
    const s = await env.DB.prepare("SELECT bloqueada_em FROM sessoes WHERE token=?").bind(token).first<{ bloqueada_em: string | null }>().catch(() => null);
    if (s?.bloqueada_em) return c.json({ error: "bloqueada", msg: "Tela bloqueada." }, 423);
  }
  if (!eq.ativo) return c.json({ error: "equipamento_bloqueado", msg: "Este equipamento está desativado. Fale com o Master." }, 403);
  if (!escrita || casa(caminho, LIVRES)) return null;

  const chave = (c.req.header("x-autoriza") || "").trim();
  if (chave) {
    const u = await consumir(env, eq, chave, metodo, caminho);
    if (!u) return identificar(c, "A confirmação venceu. Digite a senha de novo.");
    (c as any).set("autorizado", u);
    return null;
  }
  if (eq.modo === "terminal") return identificar(c, "Quem está fazendo esta operação?");
  if (eq.modo === "compartilhado" && casa(caminho, MOVIMENTOS)) {
    const recente = token && await env.DB.prepare("SELECT 1 AS x FROM sessoes WHERE token=? AND identificado_em > datetime('now', ?)").bind(token, `-${IDENTIFICACAO_VALE_MIN} minutes`).first().catch(() => null);
    if (!recente) return identificar(c, "Confirme quem está fazendo esta operação.");
  }
  return null;
}

// Gasta a autorização (uma vez só; na bipagem do mesmo pedido, vale enquanto não parar por 2 minutos).
async function consumir(env: Env, eq: Equipamento, chave: string, metodo: string, caminho: string): Promise<UsuarioAuth | null> {
  const h = await resumo(chave);
  const r = await env.DB.prepare(
    `UPDATE autorizacoes SET usada_em=datetime('now'), expira_em = CASE WHEN reutilizavel=1 THEN datetime('now','+2 minutes') ELSE expira_em END
      WHERE chave_hash=? AND equipamento_id=? AND metodo=? AND caminho=? AND expira_em > datetime('now') AND (reutilizavel=1 OR usada_em IS NULL)
      RETURNING usuario_id`
  ).bind(h, eq.id, metodo, caminho).first<{ usuario_id: string }>();
  if (!r) return null;
  const u = await env.DB.prepare("SELECT id, nome, usuario, admin, paginas, COALESCE(ia,0) AS ia FROM usuarios WHERE id=? AND COALESCE(bloqueado,0)=0").bind(r.usuario_id).first<{ id: string; nome: string; usuario: string; admin: number; paginas: string; ia: number }>();
  if (!u) return null;
  let paginas: string[] = [];
  try { paginas = JSON.parse(u.paginas || "[]"); } catch { paginas = []; }
  return { id: u.id, nome: u.nome, usuario: u.usuario, admin: !!u.admin, paginas, ia: !!u.ia };
}
export const podeReutilizar = ehBipagem;

// Depois da operação: fica no histórico quem fez, onde e o resultado.
export async function anotarOperacao(c: Context, u: UsuarioAuth) {
  const metodo = c.req.method, caminho = new URL(c.req.url).pathname;
  if (metodo === "GET" || metodo === "HEAD" || metodo === "OPTIONS" || casa(caminho, LIVRES)) return;
  const env = c.env as Env, status = c.res.status;
  // O histórico é gravado depois da resposta: não atrasa quem está trabalhando.
  const gravar = (async () => registrar(env, { usuario_id: u.id, usuario: u.nome, eq: await equipamentoDe(env, c), acao: "operacao", detalhe: `${metodo} ${caminho}`.slice(0, 200), status }))();
  try { c.executionCtx.waitUntil(gravar); } catch { await gravar; }
}
