// Utilitários compartilhados do módulo de Romaneios (formatadores, PDF dentro do app, famílias de peças).
import { verPdf } from "./ds/pdfView";
import { getToken } from "./auth";
import type { EmitidoRomaneio } from "./api";

// Abre o PDF DENTRO do app, com o crachá (token) — window.open não leva o login e é bloqueado no app.
export async function abrirPdf(url: string, nome: string, onImprimir?: () => void) {
  const t = getToken();
  const r = await fetch(url, { headers: t ? { Authorization: `Bearer ${t}` } : {} });
  if (!r.ok) throw new Error("Não consegui abrir o PDF (" + r.status + ").");
  verPdf(await r.blob(), nome, { onImprimir });
}

export const brl = (v: number) => "R$ " + (Number(v) || 0).toFixed(2).replace(".", ",");
export const br = (d?: string | null) => {
  if (!d) return "—";
  const m = d.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : d;
};
// Data + hora (UTC do banco → horário de Brasília, UTC-3): "dd/mm/yyyy HH:MM".
export const dthora = (s?: string | null) => {
  if (!s) return "";
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return br(s);
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - 3 * 3600 * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
};
// Famílias de peças que um serviço de costura pode cobrar.
export const AGRUP: { id: string; label: string }[] = [
  { id: "peseira_manta", label: "Peseiras / Mantas" },
  { id: "almofada_capa", label: "Almofadas / Capas" },
  { id: "todas", label: "Todas as peças" },
];
export const agrupLabel = (id?: string) => AGRUP.find((a) => a.id === id)?.label || "Todas as peças";

export const pdfUrl = (e: EmitidoRomaneio) => `/api/pedidos/${e.pedido_id}/pdf/${e.tipo === "tassel" ? "romaneio-tassel" : "romaneio-costura"}`;
