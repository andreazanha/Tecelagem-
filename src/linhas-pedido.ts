// LINHAS DE UMA PARTE DO PEDIDO — a única regra que transforma itens em linhas do livro de saldos.
// Na EXPLOSÃO a linha leva o pedido de origem na chave ("…¦@1001"): um saldo só, separado por pedido original.
import type { Env } from "./index";
import { chaveLinha, comOrigem } from "./parcial-linha";
import { blocosDaParte } from "./routes/producao";
import type { ItemBase } from "./classificar";
import { ehParteEstoque, linhasEstoque } from "./estoque-livro";

export type ItemOrigem = ItemBase & { origem?: string | null; origem_cliente?: string | null };
export interface PedidoRef { numero_erp?: string | null; codigo_pai?: string | null }
export interface Linha { chave: string; cor: string; origem: string; qtd: number }

// Explosão é o que o PEDIDO diz (não os itens que sobraram: cancelar um pedido de dentro não muda o formato das chaves).
export const ehExplosao = (p: PedidoRef | null | undefined) => !!String(p?.codigo_pai || "").trim() || String(p?.numero_erp || "").includes(",");
// Mesma regra do resto do sistema: item sem origem é do primeiro número.
export const origemDoItem = (it: { origem?: string | null }, p: PedidoRef) =>
  String(it.origem || "").trim() || String(p.numero_erp || "").split(",")[0].trim() || String(p.codigo_pai || "");

export async function linhasDaParte(env: Env, pedido_id: string, parte: string, ped: PedidoRef, itensNovos?: ItemOrigem[]): Promise<Linha[]> {
  if (ehParteEstoque(parte)) return linhasEstoque(env, pedido_id, parte, ped, itensNovos); // peças de estoque: por peça física
  const linhas = new Map<string, Linha>();
  const somar = async (itens: ItemOrigem[] | undefined, origem: string) => {
    for (const bl of await blocosDaParte(env, pedido_id, parte, ped, itens))
      for (const s of bl.sizes) {
        const q = Number(s.qtd) || 0;
        if (q <= 0) continue;
        const chave = comOrigem(chaveLinha(bl.cor, bl.modelo, s.tipo, s.tamanho, s.tassel), origem);
        const l = linhas.get(chave);
        if (l) l.qtd += q; else linhas.set(chave, { chave, cor: bl.cor, origem, qtd: q });
      }
  };
  if (!ehExplosao(ped)) { await somar(itensNovos, ""); return [...linhas.values()]; }

  const itens = itensNovos ?? (await env.DB.prepare("SELECT produto, ref, cor_grade, tamanho, qtd, parte, kit, origem FROM pedido_itens WHERE pedido_id=?").bind(pedido_id).all<ItemOrigem>()).results ?? [];
  // pedido retirado da explosão pelo modo antigo tem card próprio ("parte-1#3966"): sai do card consolidado
  const retiradas = new Set<string>();
  if (!parte.includes("#")) {
    const { results } = await env.DB.prepare("SELECT parte FROM producao WHERE pedido_id=? AND parte LIKE ?").bind(pedido_id, parte + "#%").all<{ parte: string }>();
    for (const r of results || []) retiradas.add(r.parte.slice(parte.length + 1));
  }
  const alvo = parte.includes("#") ? parte.slice(parte.indexOf("#") + 1).trim() : "";
  for (const origem of new Set(itens.map((i) => origemDoItem(i, ped)))) {
    if (retiradas.has(origem) || (alvo && origem !== alvo)) continue;
    await somar(itens.filter((i) => origemDoItem(i, ped) === origem).map((i) => ({ ...i, origem })), origem);
  }
  return [...linhas.values()];
}
