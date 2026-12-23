// LOGIN POR EQUIPAMENTO: aparelho cadastrado, senha numérica, trava de tentativas e histórico.
// Tudo é conferido aqui no servidor. O aparelho é reconhecido por um cookie HttpOnly (nunca por localStorage).
import type { Context } from "hono";
import type { Env } from "./index";
import { conferirSenha, ehHash } from "./senha-hash";

export const COOKIE_EQUIP = "bt_equip";
export const MODOS = ["individual", "compartilhado", "terminal"] as const;
export const TENTATIVAS = 5;
export const BLOQUEIO_TENTATIVAS_MIN = 15;
// "De quando liga até desligar": a sessão se renova enquanto o sistema está aberto e vence após 3 h sem sinal.
export const SESSAO_SEM_SINAL_HORAS = 3;
export const IDENTIFICACAO_VALE_MIN = 5;    // computador compartilhado: pede a senha de novo depois disso

export interface Equipamento { id: string; nome: string; setor: string; modo: string; ativo: number; bloqueio_min: number }

// setor do equipamento → tela liberada para consulta no terminal
export const TELA_DO_SETOR: Record<string, string> = { tecelagem: "producao", passadoria: "passadoria", corte: "corte", costura: "costura", revisao: "revisao", estoque: "estoque", expedicao: "expedicao", fiscal: "fiscal", transporte: "transporte" };

// QUEM É DE UM SETOR (regra única das listas de nomes): setor principal OU vínculo marcado em
// Gestão › Usuários e acessos. Usar numa consulta "FROM usuarios"; ?1 = setor.
export const SQL_DO_SETOR = "(LOWER(COALESCE(usuarios.setor_principal,'')) = ?1 OR EXISTS (SELECT 1 FROM usuario_setores us WHERE us.usuario_id = usuarios.id AND us.setor_id = ?1 AND (us.ver = 1 OR us.editar = 1)))";

export async function resumo(texto: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export const segredo = () => crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");

// O sistema é aberto dentro da página sistema.bigtricot.com.br (outro endereço): o cookie precisa ser particionado.
export const cookieEquip = (v: string, maxAge = 31536000) => `${COOKIE_EQUIP}=${v}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=None; Partitioned`;

function lerCookieDe(c: Context, nome: string): string {
  for (const p of String(c.req.header("cookie") || "").split(";")) {
    const i = p.indexOf("=");
    if (i > 0 && p.slice(0, i).trim() === nome) return p.slice(i + 1).trim();
  }
  return "";
}

export async function modosAtivos(env: Env): Promise<boolean> {
  const r = await env.DB.prepare("SELECT valor FROM config WHERE chave='login_modos'").first<{ valor: string | null }>().catch(() => null);
  return r?.valor === "1";
}

// TRAVA "SÓ NA FÁBRICA": ligada, quem não é administrador só entra (e só continua) em equipamento cadastrado e ativo.
// Desligada por padrão: sem ela nada muda. Administrador e usuário IA nunca são barrados por aqui.
export async function soEquipamentoAtivo(env: Env): Promise<boolean> {
  const r = await env.DB.prepare("SELECT valor FROM config WHERE chave='login_so_equipamento'").first<{ valor: string | null }>().catch(() => null);
  return r?.valor === "1";
}
export const MSG_FORA_DA_FABRICA = "Este computador não está autorizado. Use um computador da fábrica ou peça ao administrador para autorizar este.";

// O equipamento deste pedido (ou null). Guardado no contexto para não repetir a consulta.
export async function equipamentoDe(env: Env, c: Context): Promise<Equipamento | null> {
  const guardado = (c as any).get?.("equipamento") as Equipamento | null | undefined;
  if (guardado !== undefined) return guardado;
  // O aparelho se identifica pelo cookie e, se o cookie não chegar (programa/navegador que não guarda cookie de página embutida), pela mesma chave guardada no próprio aparelho.
  const achar = async (k: string) => k ? await env.DB.prepare("SELECT id, nome, setor, modo, ativo, bloqueio_min FROM equipamentos WHERE chave_hash=?").bind(await resumo(k)).first<Equipamento>().catch(() => null) : null;
  const eq = (await achar(lerCookieDe(c, COOKIE_EQUIP))) || (await achar((c.req.header("x-equip-chave") || "").trim().slice(0, 128)));
  (c as any).set?.("equipamento", eq);
  return eq;
}

// Senha numérica: 2 a 12 dígitos (escolha do André). Recusa o óbvio: todos iguais e, com 3 ou mais, sequência ou padrão repetido.
export function problemaDoPin(pin: string): string | null {
  if (!/^[0-9]{2,12}$/.test(pin)) return "A senha numérica precisa ter de 2 a 12 números.";
  const d = [...pin].map(Number);
  const passo = (n: number) => d.every((x, i) => i === 0 || (x - d[i - 1] + 10) % 10 === n);
  const bloco = [1, 2, 3].some((t) => t < pin.length && pin.length % t === 0 && pin === pin.slice(0, t).repeat(pin.length / t));
  if (bloco || (pin.length > 2 && (passo(1) || passo(9)))) return "Essa senha é fácil demais (sequência ou repetição). Escolha outra.";
  return null;
}

export const origemDe = (c: Context, eq: Equipamento | null) => (eq ? "eq:" + eq.id : "ip:" + (c.req.header("cf-connecting-ip") || "local"));

// 5 erros seguidos do mesmo usuário no mesmo lugar (ou 20 em qualquer lugar) travam por 15 minutos.
export async function travado(env: Env, usuario: string, origem: string): Promise<boolean> {
  const r = await env.DB.prepare(
    `SELECT SUM(CASE WHEN origem=?2 AND id > COALESCE((SELECT MAX(id) FROM acesso_tentativas WHERE usuario=?1 AND origem=?2 AND ok=1),0) THEN 1 ELSE 0 END) AS aqui,
            SUM(CASE WHEN id > COALESCE((SELECT MAX(id) FROM acesso_tentativas WHERE usuario=?1 AND ok=1),0) THEN 1 ELSE 0 END) AS todos
       FROM acesso_tentativas WHERE usuario=?1 AND ok=0 AND quando > datetime('now', ?3)`
  ).bind(usuario, origem, `-${BLOQUEIO_TENTATIVAS_MIN} minutes`).first<{ aqui: number | null; todos: number | null }>();
  return Number(r?.aqui || 0) >= TENTATIVAS || Number(r?.todos || 0) >= TENTATIVAS * 4;
}
export async function anotarTentativa(env: Env, usuario: string, origem: string, ok: boolean, tipo: string) {
  await env.DB.prepare("INSERT INTO acesso_tentativas (usuario, origem, ok, tipo) VALUES (?,?,?,?)").bind(usuario, origem, ok ? 1 : 0, tipo).run().catch(() => {});
}
export const MSG_TRAVADO = `Muitas tentativas erradas. Espere ${BLOQUEIO_TENTATIVAS_MIN} minutos ou peça ao Master para redefinir a senha.`;

export interface Conta { id: string; nome: string; usuario: string; senha: string; pin_hash: string | null; admin: number; paginas: string; bloqueado: number; multi_sessao: number; senha_definida: number }
export const lerConta = (env: Env, usuario: string) =>
  env.DB.prepare("SELECT id, nome, usuario, senha, pin_hash, admin, paginas, COALESCE(bloqueado,0) AS bloqueado, COALESCE(multi_sessao,0) AS multi_sessao, COALESCE(senha_definida,1) AS senha_definida FROM usuarios WHERE usuario=?").bind(usuario.trim().toLowerCase()).first<Conta>();

// Senha numérica de um usuário, para as confirmações dentro dos setores (só em equipamento cadastrado).
export async function confereNumerica(env: Env, c: Context, usuarioId: string, informada: string): Promise<boolean> {
  const eq = await equipamentoDe(env, c);
  if (!eq || !eq.ativo || !informada || !(await modosAtivos(env))) return false;
  const u = await env.DB.prepare("SELECT pin_hash FROM usuarios WHERE id=? AND admin=0").bind(usuarioId).first<{ pin_hash: string | null }>().catch(() => null);
  return !!u?.pin_hash && conferirSenha(informada, u.pin_hash);
}

// Confere a senha. A numérica só vale em equipamento cadastrado e NUNCA para o Master (autenticação forte).
export async function confereCredencial(c: Conta, informada: string, eq: Equipamento | null): Promise<boolean> {
  if (!informada) return false;
  if (c.senha) {
    if (ehHash(c.senha) ? await conferirSenha(informada, c.senha) : c.senha === informada) return true;
  }
  if (eq && eq.ativo && !c.admin && c.pin_hash) return conferirSenha(informada, c.pin_hash);
  return false;
}

export async function registrar(env: Env, r: { usuario_id?: string | null; usuario?: string | null; eq?: Equipamento | null; acao: string; detalhe?: string; status?: number }) {
  await env.DB.prepare("INSERT INTO acesso_historico (usuario_id, usuario, equipamento_id, equipamento, setor, acao, detalhe, status) VALUES (?,?,?,?,?,?,?,?)")
    .bind(r.usuario_id ?? null, r.usuario ?? null, r.eq?.id ?? null, r.eq?.nome ?? null, r.eq?.setor ?? null, r.acao, r.detalhe ?? null, r.status ?? null).run().catch(() => {});
}
