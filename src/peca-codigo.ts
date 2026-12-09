// Código INDIVIDUAL definitivo da peça física: "PC" + 6 dígitos (PC000123), sequência GLOBAL única, nunca reutilizada.
// Guardado em peca_codigo.codigo (mesmo mecanismo de sempre). Códigos antigos (C1010-001, C1010-K1) continuam valendo.
import type { Env } from "./index";

export const codigoPC = (n: number) => "PC" + String(n).padStart(6, "0");

/** Aceita PC123 / pc000123 / PC0000123 → PC000123. Qualquer outro código volta só aparado (códigos antigos). */
export function normalizarCodigoPeca(c: unknown): string {
  const t = String(c ?? "").trim();
  const m = /^PC0*(\d{1,9})$/i.exec(t.replace(/\s+/g, ""));
  return m ? codigoPC(Number(m[1])) : t;
}

/** Reserva `n` números seguidos da sequência global (atômico: UPDATE ... RETURNING). Devolve os números. */
export async function reservarNumerosPC(env: Env, n: number): Promise<number[]> {
  if (n <= 0) return [];
  await env.DB.prepare(
    "INSERT OR IGNORE INTO config (chave, valor) VALUES ('pc_seq', CAST((SELECT COALESCE(MAX(CAST(SUBSTR(codigo,3) AS INTEGER)),0) FROM peca_codigo WHERE codigo GLOB 'PC[0-9]*') AS TEXT))"
  ).run();
  const r = await env.DB.prepare(
    "UPDATE config SET valor = CAST(CAST(valor AS INTEGER) + ? AS TEXT), atualizado_em = datetime('now') WHERE chave = 'pc_seq' RETURNING CAST(valor AS INTEGER) AS v"
  ).bind(n).first<{ v: number }>();
  const fim = Number(r?.v || 0);
  return Array.from({ length: n }, (_, i) => fim - n + 1 + i);
}
