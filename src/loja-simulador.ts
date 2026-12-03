// SIMULADOR (celular/tablet) — o administrador abre o catálogo ou a área do representante dentro do sistema para ver e
// testar. Regras de segurança, todas no SERVIDOR:
//   • a página do simulador manda o cabeçalho X-Loja-Sim: o login vale só por ele (nunca grava nem apaga cookie do aparelho);
//   • pedido feito ali é marcado como TESTE (idem "sim:…"): a ponte nunca envia ao Syntech, não reserva estoque, não avisa
//     ninguém por WhatsApp e fica fora do placar;
//   • ações que criariam coisas reais (cadastro, senha, acesso) ficam desligadas, e não dá para mexer em pedido de verdade.
import type { Context, Next } from "hono";
import type { Env } from "./index";

export const ehSimulador = (c: { req: { header: (n: string) => string | undefined } }) => c.req.header("x-loja-sim") !== undefined;
export const SQL_NAO_TESTE = (coluna = "idem") => `COALESCE(${coluna},'') NOT LIKE 'sim:%'`;

const LIVRES = /\/(entrar|rep-entrar|sair|pedido)$/;
const SOBRE_PEDIDO = /\/(rep-pedido-acao|rep-recebido-acao|rep-recebido-salvar|carrinho-limpar|meus-pedidos\/[^/]+\/(aprovar|cancelar)|pedido-pdf\/[^/]+\/link)$/;

export async function travaSimulador(c: Context, next: Next) {
  if (!ehSimulador(c)) return next();
  const env = c.env as Env;
  const nao = (msg: string) => c.json({ ok: false, erro: "simulador", msg }, 403);
  if (c.req.method !== "GET") {
    const caminho = new URL(c.req.url).pathname;
    const sobre = SOBRE_PEDIDO.test(caminho);
    if (!sobre && !LIVRES.test(caminho)) return nao("No simulador esta ação fica desligada, para não criar nem mudar nada de verdade.");
    const corpo = await c.req.raw.clone().json().catch(() => ({})) as { pedido_id?: string; id?: string };
    const daUrl = caminho.match(/\/(?:meus-pedidos|pedido-pdf)\/([^/]+)\//)?.[1];
    const pid = String(daUrl || corpo.pedido_id || (sobre ? corpo.id : "") || "").trim();
    // PDF é só leitura: pode abrir o de qualquer pedido visível; o resto só em pedido de teste
    if (pid && !caminho.includes("/pedido-pdf/")) {
      const p = await env.DB.prepare("SELECT idem FROM pedidos WHERE id=?").bind(pid).first<{ idem: string | null }>().catch(() => null);
      if (p && !String(p.idem || "").startsWith("sim:")) return nao("Esse é um pedido de verdade. No simulador só dá para mexer nos pedidos de teste.");
    }
  }
  await next();
  c.res.headers.delete("set-cookie"); // o simulador nunca mexe no login deste aparelho
}
