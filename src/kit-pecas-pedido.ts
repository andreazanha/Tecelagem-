import type { Env } from "./index";
import { classe } from "./identificacao";

/** Peças dos kits que estão NOS PEDIDOS (mesmo formato do kit_pecas do catálogo).
 *  O catálogo só traz os kits que estão à venda agora; um pedido pode ter um kit que saiu dele,
 *  e a tela mostrava "composição não cadastrada" mesmo com a receita no Syntech. */
export async function kitPecasDosItens(env: Env, refs: unknown[]): Promise<Record<string, { c: string; q: number }[]>> {
  const lista = [...new Set(refs.map((r) => String(r || "").trim().toUpperCase()).filter(Boolean))];
  const out: Record<string, { c: string; q: number }[]> = {};
  for (let i = 0; i < lista.length; i += 90) {
    const parte = lista.slice(i, i + 90);
    const { results } = await env.DB.prepare(
      `SELECT kit_ref, componente_ref, quantidade FROM erp_kit_receita WHERE upper(trim(kit_ref)) IN (${parte.map(() => "?").join(",")}) ORDER BY kit_ref, componente_ref`
    ).bind(...parte).all<{ kit_ref: string; componente_ref: string; quantidade: number }>();
    for (const x of results || []) {
      const k = String(x.kit_ref || "").trim().toUpperCase();
      // só o código PAI do kit é trocado pelas peças; código de peça continua aparecendo como é
      if (classe(k) === "kit_pai") (out[k] = out[k] || []).push({ c: String(x.componente_ref || "").trim().toUpperCase(), q: Number(x.quantidade) || 1 });
    }
  }
  return out;
}
