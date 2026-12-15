// CENTRAL DE PEDIDOS — o que cada usuário pode fazer na janela do pedido. O servidor confere em cada ação; a tela só usa para
// habilitar/ocultar botões. Regra: o que já existia continua valendo como era (ninguém perde acesso); a função nova só ACRESCENTA
// acesso para quem foi marcado em Acessos, e o que é novo e sensível (Financeiro) exige marcação explícita.
import type { Context } from "hono";
import type { Env } from "./index";
import { usuarioLogado, type UsuarioAuth } from "./sessao";
import { permissoesDoUsuario } from "./permissoes";
import { usuarioQueConfere } from "./loja-devolucao";

export interface Capacidades {
  valores: boolean; financeiro: boolean; historico: boolean; lembretes: boolean; imprimir: boolean;
  cancelar: boolean; reenviar: boolean; alterar_rep: boolean; previsao: boolean; aprovar: boolean; autorizar: boolean;
}

export async function capacidades(c: Context): Promise<{ u: UsuarioAuth; cap: Capacidades } | null> {
  const env = c.env as Env;
  const u = await usuarioLogado(env, c);
  if (!u) return null;
  if (u.admin) return { u, cap: { valores: true, financeiro: true, historico: true, lembretes: true, imprimir: true, cancelar: true, reenviar: true, alterar_rep: true, previsao: true, aprovar: true, autorizar: true } };
  const p = await permissoesDoUsuario(env, u.id);
  const tem = (k: string) => p.configurado && p.funcoes.has(k);
  const aberto = (k: string) => !p.configurado || p.funcoes.has(k); // legado mantém tudo até ser configurado
  const antigo = !p.configurado || u.paginas.includes("relatorios"); // quem já cancelava/reenviava pela tela "relatórios"
  const confere = !!(await usuarioQueConfere(c));
  return { u, cap: {
    valores: aberto("central.valores"), financeiro: tem("central.financeiro"), historico: aberto("central.historico"), lembretes: aberto("central.lembretes"),
    imprimir: aberto("central.imprimir"), cancelar: antigo || tem("central.cancelar"), reenviar: antigo || tem("central.reenviar"),
    alterar_rep: tem("central.alterar_rep"), previsao: confere || tem("central.previsao"), aprovar: confere, autorizar: tem("central.autorizar"),
  } };
}
