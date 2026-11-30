// OPERADOR IA — camada de proteção NO SERVIDOR para o usuário marcado como IA (usuarios.ia=1).
// Vale ANTES de qualquer rota: política (livre/aprovação/bloqueado) → aprovação de uso único →
// proteção contra duplicidade (Idempotency-Key) → auditoria de tudo. Não confia em quem chama.
// Usuário comum (ia=0) passa direto, sem nenhuma mudança.
import type { Context, Next } from "hono";
import type { Env } from "./index";

export type ModoIA = "livre" | "aprovacao" | "bloqueado";
const TAM_CORPO = 4000;
const TAM_RESP = 200000;

async function sha256(t: string): Promise<string> {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

// Regra mais específica (padrão mais longo) vence; método exato vence '*'. Sem regra: GET livre, resto bloqueado.
export async function modoDaChamada(env: Env, metodo: string, caminho: string): Promise<{ modo: ModoIA; nota: string }> {
  const { results } = await env.DB.prepare("SELECT metodo, padrao, modo, nota FROM ia_politicas").all<{ metodo: string; padrao: string; modo: ModoIA; nota: string | null }>();
  let melhor: { len: number; exato: number; modo: ModoIA; nota: string } | null = null;
  for (const r of results || []) {
    if (!caminho.startsWith(r.padrao)) continue;
    if (r.metodo !== "*" && r.metodo !== metodo) continue;
    const exato = r.metodo === "*" ? 0 : 1;
    if (!melhor || r.padrao.length > melhor.len || (r.padrao.length === melhor.len && exato > melhor.exato))
      melhor = { len: r.padrao.length, exato, modo: r.modo, nota: r.nota || "" };
  }
  let modo: ModoIA = melhor?.modo || (metodo === "GET" ? "livre" : "bloqueado");
  // Exclusão NUNCA é livre para a IA: no mínimo exige aprovação.
  if (metodo === "DELETE" && modo === "livre") modo = "aprovacao";
  return { modo, nota: melhor?.nota || "" };
}

export async function guardaIA(c: Context<{ Bindings: Env }>, usuarioId: string, next: Next): Promise<Response | void> {
  const env = c.env;
  const metodo = c.req.method.toUpperCase();
  const caminho = new URL(c.req.url).pathname;
  const inicio = Date.now();
  const escreve = metodo !== "GET" && metodo !== "HEAD";
  const corpoTxt = escreve ? await c.req.raw.clone().text().catch(() => "") : "";
  const hash = await sha256(metodo + " " + caminho + " " + corpoTxt);
  const idem = (c.req.header("idempotency-key") || "").trim().slice(0, 120);
  const aprovId = Number(c.req.header("x-aprovacao-id") || 0) || null;
  const aud = (modo: string, status: number, aprov?: number | null) =>
    env.DB.prepare("INSERT INTO ia_auditoria (usuario_id,metodo,caminho,modo,status,corpo,aprovacao_id,idem,ms) VALUES (?,?,?,?,?,?,?,?,?)")
      .bind(usuarioId, metodo, caminho, modo, status, corpoTxt.slice(0, TAM_CORPO) || null, aprov ?? null, idem || null, Date.now() - inicio).run().catch(() => {});

  const { modo, nota } = await modoDaChamada(env, metodo, caminho);
  if (modo === "bloqueado") {
    await aud("bloqueado", 403);
    return c.json({ error: "ia_bloqueado", msg: "Esta operação está bloqueada para a IA.", nota }, 403);
  }
  let aprovUsada: number | null = null;
  if (modo === "aprovacao") {
    const ap = aprovId
      ? await env.DB.prepare("SELECT id, status, corpo_hash FROM ia_aprovacoes WHERE id=? AND usuario_id=?").bind(aprovId, usuarioId).first<{ id: number; status: string; corpo_hash: string }>()
      : null;
    const valida = !!ap && ap.status === "aprovada" && ap.corpo_hash === hash;
    if (!valida) {
      // Pede aprovação (reaproveita o pedido idêntico: nada de duplicar a fila).
      let pend = await env.DB.prepare("SELECT id FROM ia_aprovacoes WHERE usuario_id=? AND corpo_hash=? AND status IN ('pendente','aprovada') ORDER BY id DESC LIMIT 1").bind(usuarioId, hash).first<{ id: number }>();
      if (!pend) {
        const r = await env.DB.prepare("INSERT INTO ia_aprovacoes (usuario_id,metodo,caminho,corpo_hash,corpo) VALUES (?,?,?,?,?)").bind(usuarioId, metodo, caminho, hash, corpoTxt.slice(0, TAM_CORPO)).run();
        pend = { id: Number(r.meta.last_row_id) };
      }
      await aud("aprovacao", 202, pend.id);
      return c.json({ error: "aguardando_aprovacao", aprovacao_id: pend.id, msg: "Aguardando o administrador aprovar. Depois repita a MESMA chamada com o cabeçalho X-Aprovacao-Id." }, 202);
    }
    // Uso único: consome a aprovação ANTES de executar (duas chamadas simultâneas não passam as duas).
    const u = await env.DB.prepare("UPDATE ia_aprovacoes SET status='usada', usado_em=datetime('now') WHERE id=? AND status='aprovada'").bind(ap!.id).run();
    if (!Number(u.meta.changes)) return c.json({ error: "aprovacao_ja_usada" }, 409);
    aprovUsada = ap!.id;
  }
  // Duplicidade: mesma Idempotency-Key devolve o resultado guardado.
  if (escreve && idem) {
    const ja = await env.DB.prepare("SELECT status, resposta FROM ia_idempotencia WHERE usuario_id=? AND chave=?").bind(usuarioId, idem).first<{ status: number | null; resposta: string | null }>();
    if (ja) {
      await aud("duplicada", ja.status || 409, aprovUsada);
      if (ja.status === null) return c.json({ error: "em_andamento", msg: "Essa operação ainda está sendo processada." }, 409);
      return new Response(ja.resposta || "", { status: ja.status, headers: { "content-type": "application/json", "Idempotent-Replay": "true" } });
    }
    await env.DB.prepare("INSERT OR IGNORE INTO ia_idempotencia (chave,usuario_id,metodo,caminho) VALUES (?,?,?,?)").bind(idem, usuarioId, metodo, caminho).run();
  }
  await next();
  const status = c.res.status;
  if (escreve && idem) {
    const txt = (await c.res.clone().text().catch(() => "")).slice(0, TAM_RESP);
    if (status >= 500) await env.DB.prepare("DELETE FROM ia_idempotencia WHERE usuario_id=? AND chave=?").bind(usuarioId, idem).run().catch(() => {});
    else await env.DB.prepare("UPDATE ia_idempotencia SET status=?, resposta=? WHERE usuario_id=? AND chave=?").bind(status, txt, usuarioId, idem).run().catch(() => {});
  }
  await aud(modo, status, aprovUsada);
}
