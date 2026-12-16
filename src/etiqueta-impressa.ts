// ETIQUETA IMPRESSA UMA VEZ SÓ (código de barras e costura). Cada etiqueta é identificada pelo código da peça.
// Repetir só com a senha de um usuário master (administrador). Tudo fica no Histórico do pedido.
import type { Env } from "./index";
import { registrar } from "./pedido-historico";
import { conferirSenha } from "./senha-hash";

export type TipoEtiqueta = "barras" | "costura";
export type ItemImpressao = { pedido_id: string; uid: string };
const NOME = { barras: "código de barras", costura: "costura" };
const lotes = <T>(l: T[], n: number) => Array.from({ length: Math.ceil(l.length / n) }, (_, i) => l.slice(i * n, (i + 1) * n));

export async function impressas(env: Env, pedidos: string[]) {
  const out: { uid: string; tipo: TipoEtiqueta }[] = [];
  for (const g of lotes(pedidos, 90)) {
    const r = await env.DB.prepare(`SELECT uid, tipo FROM etiqueta_impressa WHERE pedido_id IN (${g.map(() => "?").join(",")})`).bind(...g).all<{ uid: string; tipo: TipoEtiqueta }>();
    out.push(...(r.results || []));
  }
  return out;
}

/** Nome do master dono da senha, ou null. */
export async function masterDaSenha(env: Env, senha: string): Promise<string | null> {
  const r = await env.DB.prepare("SELECT nome, senha FROM usuarios WHERE admin=1").all<{ nome: string; senha: string }>();
  for (const u of r.results || []) if (await conferirSenha(senha, u.senha)) return u.nome;
  return null;
}

/** Registra a impressão. Sem master: se UMA etiqueta já saiu, nada é registrado (devolve quantas já saíram). */
export async function registrarImpressao(env: Env, tipo: TipoEtiqueta, itens: ItemImpressao[], quem: string | null, master: string | null): Promise<{ ok: true } | { ok: false; jaImpressas: number }> {
  const unicos = [...new Map(itens.map((i) => [i.uid, i])).values()];
  const reais = unicos.filter((i) => !i.pedido_id.startsWith("pdf:"));
  const ja = new Set((await impressas(env, [...new Set(reais.map((i) => i.pedido_id))])).filter((x) => x.tipo === tipo).map((x) => x.uid));
  // etiqueta de PDF avulso não dá para controlar: conta sempre como repetição
  const repetidas = unicos.filter((i) => i.pedido_id.startsWith("pdf:") || ja.has(i.uid)).length;
  if (repetidas && !master) return { ok: false, jaImpressas: repetidas };
  if (reais.length) {
    // sem master é INSERT simples: se outro computador imprimiu no mesmo instante, o lote inteiro é recusado
    const sql = `INSERT ${master ? "OR REPLACE " : ""}INTO etiqueta_impressa (uid, tipo, pedido_id, por) VALUES (?,?,?,?)`;
    try { await env.DB.batch(reais.map((i) => env.DB.prepare(sql).bind(i.uid, tipo, i.pedido_id, quem))); }
    catch (e) { if (/unique|constraint/i.test(String(e))) return { ok: false, jaImpressas: 1 }; throw e; }
  }
  for (const pid of new Set(reais.map((i) => i.pedido_id))) {
    const l = reais.filter((i) => i.pedido_id === pid);
    const rep = l.filter((i) => ja.has(i.uid)).length;
    const codigos = l.slice(0, 15).map((i) => i.uid.split("|")[0]).join(", ") + (l.length > 15 ? ` e mais ${l.length - 15}` : "");
    await registrar(env, pid, "etiquetas", `${rep ? `REIMPRESSÃO autorizada com a senha de ${master}: ` : ""}Etiquetas de ${NOME[tipo]} impressas (${l.length}): ${codigos}`, quem);
  }
  return { ok: true };
}
