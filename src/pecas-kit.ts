// Nos documentos de pedido, a linha de um kit mostra o código de cada peça (receita do Syntech), nunca o código pai.
import type { Env } from "./index";
import type { Bloco } from "./classificar";
import { classe } from "./identificacao";

export async function marcarPecasDosKits(env: Env, blocos: Bloco[]): Promise<void> {
  const kits = blocos.filter((b) => classe(b.ref) === "kit_pai");
  if (!kits.length) return;
  for (const b of kits) {
    const rec = (await env.DB.prepare("SELECT componente_ref, quantidade FROM erp_kit_receita WHERE upper(kit_ref)=? ORDER BY componente_ref")
      .bind(String(b.ref || "").trim().toUpperCase()).all<{ componente_ref: string; quantidade: number }>().catch(() => ({ results: [] as { componente_ref: string; quantidade: number }[] }))).results || [];
    const cod = rec.map((r) => String(r.componente_ref).trim().toUpperCase() + (Number(r.quantidade) > 1 ? " ×" + Number(r.quantidade) : "")).join(" · ");
    for (const s of b.sizes) s.cod = cod || undefined; // sem composição cadastrada: não inventa código
  }
}
