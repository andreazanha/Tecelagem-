// HISTÓRICO de alterações da Gestão de Catálogos (tabela catalogo_historico): data/hora, usuário, o que mudou, valor anterior
// e valor novo. Registrar NUNCA derruba a alteração (se falhar, só não anota).
import type { Env } from "./index";

export type AreaHistorico = "categoria" | "colecao" | "visibilidade" | "fotos" | "comercial" | "config";
export const nomeDoUsuario = (u: unknown): string => String((u as { nome?: string; usuario?: string })?.nome || (u as { usuario?: string })?.usuario || "");

export async function registrarHistorico(env: Env, u: unknown, area: AreaHistorico, alvo: string, acao: string, antes: unknown, depois: unknown): Promise<void> {
  try {
    const txt = (x: unknown): string => x === undefined || x === null || x === "" ? "—" : typeof x === "string" ? x.slice(0, 600) : typeof x === "object" ? Object.entries(x as Record<string, unknown>).map(([k, v]) => k + ": " + (v === null || v === undefined || v === "" ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v))).join("; ").slice(0, 600) : String(x).slice(0, 600);
    await env.DB.prepare("INSERT INTO catalogo_historico (em, usuario, area, alvo, acao, antes, depois) VALUES (datetime('now'),?,?,?,?,?,?)")
      .bind(nomeDoUsuario(u), area, String(alvo || "").slice(0, 120), String(acao || "").slice(0, 160), txt(antes), txt(depois)).run();
  } catch { /* tabela ainda não criada: não atrapalha */ }
}

// Nomes de categoria/coleção para o histórico ficar legível (id → nome).
export async function nomesDeOpcoes(env: Env): Promise<{ cat: Map<number, string>; col: Map<number, string> }> {
  const ler = async (t: string) => new Map(((await env.DB.prepare("SELECT id, nome FROM " + t).all<{ id: number; nome: string }>().catch(() => ({ results: [] as { id: number; nome: string }[] }))).results || []).map((r) => [Number(r.id), String(r.nome)] as const));
  return { cat: await ler("catalogo_categoria"), col: await ler("catalogo_colecao") };
}
