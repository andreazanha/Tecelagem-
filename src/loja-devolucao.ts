// DEVOLUÇÃO AO REPRESENTANTE: o PCP devolve um pedido do catálogo (ainda fora do Syntech) para o representante acrescentar
// ou trocar peças. Enquanto está devolvido o pedido é um rascunho DELE (a ponte nunca puxa rascunho), mas nunca vence
// sozinho, não pode ser apagado pelo carrinho e continua visível ao PCP. Nada é alterado no Syntech.
import type { Context } from "hono";
import type { Env } from "./index";
import { usuarioLogado } from "./sessao";
import { permissoesDoUsuario } from "./permissoes";

export const FUNCAO_CONFERIR = "loja.conferir";

// Trecho SQL: este pedido tem devolução em aberto? (idCol = coluna com o id do pedido)
export const sqlDevolvido = (idCol: string) => `EXISTS (SELECT 1 FROM loja_pedido_devolucao dv WHERE dv.pedido_id=${idCol} AND dv.encerrada_em IS NULL)`;

export type Devolucao = { id: number; motivo: string; por: string | null; em: string };
export async function devolucaoAberta(env: Env, pedidoId: string): Promise<Devolucao | null> {
  return await env.DB.prepare("SELECT id, motivo, por, em FROM loja_pedido_devolucao WHERE pedido_id=? AND encerrada_em IS NULL ORDER BY id DESC LIMIT 1")
    .bind(pedidoId).first<Devolucao>().catch(() => null);
}
export function encerrarDevolucao(env: Env, pedidoId: string, como: "reenviado" | "desfeita" | "cancelado") {
  return env.DB.prepare(
    "UPDATE loja_pedido_devolucao SET encerrada_em=datetime('now'), como=?, total_depois=(SELECT valor_total FROM pedidos WHERE id=?), " +
    "pecas_depois=(SELECT COALESCE(SUM(qtd),0) FROM pedido_itens WHERE pedido_id=?) WHERE pedido_id=? AND encerrada_em IS NULL"
  ).bind(como, pedidoId, pedidoId, pedidoId);
}

// Quem pode conferir/devolver: administrador, ou quem tem a função MARCADA no Acessos. De propósito NÃO vale a regra de
// usuário antigo sem permissões configuradas (função nova não pode ampliar acesso de ninguém sem o administrador marcar).
export async function usuarioQueConfere(c: Context): Promise<{ id: string; nome: string; admin: boolean } | null> {
  const env = c.env as Env;
  const u = await usuarioLogado(env, c);
  if (!u) return null;
  const quem = { id: u.id, nome: String((u as { nome?: string; usuario?: string }).nome || (u as { usuario?: string }).usuario || ""), admin: !!u.admin };
  if (u.admin) return quem;
  const p = await permissoesDoUsuario(env, u.id);
  return p.funcoes.has(FUNCAO_CONFERIR) ? quem : null;
}
