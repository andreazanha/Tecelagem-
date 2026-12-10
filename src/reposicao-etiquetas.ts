// ETIQUETA ÚNICA da reposição: cada etiqueta impressa recebe um número (BT000123). A mesma etiqueta não dá
// entrada duas vezes. Se a ordem de estoque for cancelada/excluída, as etiquetas dela voltam a valer.
import type { Env } from "./index";

export const codigoEtiqueta = (n: number) => "BT" + String(n).padStart(6, "0");
export function numeroEtiqueta(codigo: unknown): number | null {
  const m = String(codigo ?? "").trim().toUpperCase().match(/^BT0*(\d{1,12})$/);
  return m ? Number(m[1]) : null;
}

export type Etiqueta = { numero: number; sku: string; cor: string; tamanho: string; usada_em: string | null; usada_por: string | null };

/** Etiquetas pelos números, já dizendo se deram entrada numa ordem que ainda existe. */
/** A etiqueta continua usada se a ordem dela está num lançamento que não foi cancelado, mesmo com o pedido apagado. */
export const AINDA_LANCADA = (pedido: string) => `EXISTS (SELECT 1 FROM producao_op_estoque o JOIN reposicao_lancamentos l ON l.id=o.lancamento_id WHERE o.pedido_id=${pedido} AND l.status<>'cancelado')`;

export async function lerEtiquetas(env: Env, numeros: number[]): Promise<Map<number, Etiqueta>> {
  const m = new Map<number, Etiqueta>();
  for (let i = 0; i < numeros.length; i += 90) {
    const lote = numeros.slice(i, i + 90);
    const { results } = await env.DB.prepare(
      `SELECT e.numero, e.sku, e.cor, e.tamanho,
              CASE WHEN p.id IS NULL AND NOT ${AINDA_LANCADA("u.pedido_id")} THEN NULL ELSE datetime(u.usada_em, '-3 hours') END AS usada_em,
              CASE WHEN p.id IS NULL AND NOT ${AINDA_LANCADA("u.pedido_id")} THEN NULL ELSE COALESCE(us.nome, '') END AS usada_por
         FROM reposicao_etiquetas e
         LEFT JOIN reposicao_etiqueta_uso u ON u.numero = e.numero
         LEFT JOIN pedidos p ON p.id = u.pedido_id AND COALESCE(p.status,'') <> 'excluido'
         LEFT JOIN usuarios us ON us.id = u.usada_por
        WHERE e.numero IN (${lote.map(() => "?").join(",")})`
    ).bind(...lote).all<Etiqueta>();
    for (const r of results || []) m.set(Number(r.numero), r);
  }
  return m;
}
