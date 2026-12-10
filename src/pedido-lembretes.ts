// Aviso dos lembretes do pedido: roda no agendador de 5 em 5 minutos. Cada lembrete avisa UMA vez (avisado_em) e só pelo sistema
// de avisos que já existe (push). Lembrete nunca trava produção, expedição nem nenhuma ação do pedido.
import type { Env } from "./index";
import { enviarPushPara } from "./push-send";

export async function processarLembretes(env: Env): Promise<void> {
  try {
    const { results } = await env.DB.prepare(
      `SELECT l.id, l.titulo, l.responsavel, COALESCE(p.producao_numero, substr(p.id,1,8)) AS codigo
         FROM pedido_lembretes l JOIN pedidos p ON p.id=l.pedido_id
        WHERE l.situacao='pendente' AND l.avisado_em IS NULL AND l.vence_em <= datetime('now') LIMIT 50`
    ).all<{ id: string; titulo: string; responsavel: string | null; codigo: string }>();
    for (const l of results || []) {
      const r = await env.DB.prepare("UPDATE pedido_lembretes SET avisado_em=datetime('now') WHERE id=? AND avisado_em IS NULL").bind(l.id).run();
      if (Number((r as { meta?: { changes?: number } })?.meta?.changes ?? 0) <= 0) continue; // outro disparo já avisou
      if (l.responsavel) await enviarPushPara(env, [l.responsavel], { titulo: "Lembrete do pedido " + l.codigo, corpo: l.titulo, url: "/pedidos-erp", tag: "lemb-" + l.id }).catch(() => {});
    }
  } catch { /* sem aviso, sem problema: o lembrete continua na lista como atrasado */ }
}
