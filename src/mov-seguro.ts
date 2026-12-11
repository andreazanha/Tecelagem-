// Movimentação de estoque sem repetir. A chave entra no MESMO lote (transação) que mexe no saldo,
// então o banco recusa a segunda vez por inteiro. Duas proteções:
//  • X-Operacao: a mesma operação reenviada (clique duplo, internet) responde igual e não mexe de novo;
//  • mesmo conteúdo em 2 minutos (outro aparelho/pessoa): avisa e só repete com X-Confirmar-Repetida.
import type { Context } from "hono";

const MSG = "Uma movimentação igual acabou de ser feita (por você ou por outra pessoa). Confira o estoque. Se for mesmo uma nova, confirme.";

async function resumo(texto: string) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

/** No começo da rota: operação já feita responde igual, mesmo que o saldo tenha mudado desde então. */
export async function jaExecutada(c: Context<any>): Promise<Response | null> {
  const op = String(c.req.header("X-Operacao") || "").slice(0, 80);
  if (!op) return null;
  const r = await (c.env.DB as D1Database).prepare("SELECT resposta FROM chaves_operacao WHERE chave=?").bind("op:" + op).first<{ resposta: string | null }>();
  return r ? c.json({ ...JSON.parse(r.resposta || "{}"), ok: true, repetido: true }) : null;
}

/** Roda `stmts` uma vez só. Devolve a resposta pronta (com `resposta` no sucesso). */
export async function movimentarUmaVez(c: Context<any>, conteudo: unknown, stmts: D1PreparedStatement[], resposta: Record<string, unknown>, depois?: () => Promise<Response | void>): Promise<Response> {
  const db: D1Database = c.env.DB;
  const op = String(c.req.header("X-Operacao") || "").slice(0, 80);
  const confirmada = c.req.header("X-Confirmar-Repetida") === "1";
  const chaveOp = op ? "op:" + op : "";
  const mov = "mov:" + (await resumo(c.req.path + JSON.stringify(conteudo)));
  const jaFeita = async () => (chaveOp ? await db.prepare("SELECT resposta FROM chaves_operacao WHERE chave=?").bind(chaveOp).first<{ resposta: string | null }>() : null);
  const repetir = (r: { resposta: string | null }) => c.json({ ...JSON.parse(r.resposta || "{}"), ok: true, repetido: true });
  const antes = await jaFeita();
  if (antes) return repetir(antes);
  const chaves = [
    db.prepare("DELETE FROM chaves_operacao WHERE (chave=? AND criado_em < datetime('now','-2 minutes')) OR (criado_em < datetime('now','-30 days') AND (chave LIKE 'op:%' OR chave LIKE 'mov:%'))").bind(mov),
    db.prepare(confirmada ? "INSERT OR REPLACE INTO chaves_operacao (chave) VALUES (?)" : "INSERT INTO chaves_operacao (chave) VALUES (?)").bind(mov),
    ...(chaveOp ? [db.prepare("INSERT INTO chaves_operacao (chave, resposta) VALUES (?, ?)").bind(chaveOp, JSON.stringify(resposta))] : []),
  ];
  try { await db.batch([...chaves, ...stmts]); }
  catch (e) {
    if (!String(e).includes("chaves_operacao")) throw e;
    const r = await jaFeita();
    return r ? repetir(r) : c.json({ error: "movimento_repetido", msg: MSG }, 409);
  }
  const outra = depois ? await depois() : undefined;
  // a movimentação foi desfeita (outra resposta): libera as chaves para tentar de novo
  if (outra) { await db.prepare("DELETE FROM chaves_operacao WHERE chave IN (?, ?)").bind(mov, chaveOp).run(); return outra; }
  return c.json(resposta);
}
