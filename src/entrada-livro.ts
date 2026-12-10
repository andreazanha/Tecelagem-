// PRODUÇÃO PARCIAL — o LIVRO DE SALDOS como controle central.
// 1) ENTRADA: pedido novo liberado pelo PCP entra no livro UMA única vez (ids fixos; repetir não duplica).
// 2) REFLEXO: o que as telas dos setores mostram (ficha por setor / card) é sempre refeito a partir do livro.
// Explosões entram com o saldo separado por pedido original (ver linhas-pedido.ts).
// As peças de estoque (pronta entrega/KIT) entram no setor "estoque" (ver estoque-livro.ts). Fica FORA a reposição.
import type { Env } from "./index";
import { linhasDaParte } from "./linhas-pedido";
import { entrarEstoqueNoLivro } from "./estoque-livro";
import { instrucoesMestre } from "./routes/producao";
import { parcialV2Ativo, instrucoesMover, idCurto } from "./saldo-producao";

// Condição (sobre producao pr JOIN pedidos p) de quem o livro controla.
export const SQL_PODE_ENTRAR = `(pr.parte IN ('parte-unica','parte-1','parte-2') OR pr.parte LIKE 'parte-%#%') AND COALESCE(p.reposicao,0)=0`;
// Card NOVO: liberado, ainda sem ninguém ter trabalhado nele e sem nenhum registro no livro.
const SQL_NOVO = `${SQL_PODE_ENTRAR} AND COALESCE(pr.bloqueado,0)=0 AND COALESCE(pr.setor,'tecelagem')='tecelagem'
  AND COALESCE(pr.status,'aguardando')='aguardando' AND pr.iniciado_em IS NULL AND pr.finalizado_em IS NULL
  AND COALESCE(p.status,'') NOT IN ('aguardando_aprovacao','aguardando_explosao','excluido')
  AND NOT EXISTS (SELECT 1 FROM mov_producao m WHERE m.pedido_id=pr.pedido_id AND m.parte=pr.parte)
  AND NOT EXISTS (SELECT 1 FROM producao_envios e WHERE e.pedido_id=pr.pedido_id AND e.parte=pr.parte)
  AND NOT EXISTS (SELECT 1 FROM producao o WHERE o.pedido_id=pr.pedido_id AND o.parte<>pr.parte AND o.parte NOT LIKE 'pronta-entrega%' AND o.parte<>'unico'
        AND NOT EXISTS (SELECT 1 FROM mov_producao m2 WHERE m2.pedido_id=o.pedido_id AND m2.parte=o.parte)
        AND (COALESCE(o.setor,'tecelagem')<>'tecelagem' OR COALESCE(o.status,'aguardando')<>'aguardando' OR o.iniciado_em IS NOT NULL OR o.finalizado_em IS NOT NULL
             OR EXISTS (SELECT 1 FROM producao_envios e2 WHERE e2.pedido_id=o.pedido_id AND e2.parte=o.parte)))`;

type Card = { pedido_id: string; parte: string; numero_erp: string | null; codigo_pai: string | null };

async function darEntrada(env: Env, c: Card): Promise<boolean> {
  const somadas = new Map((await linhasDaParte(env, c.pedido_id, c.parte, c)).map((l) => [l.chave, l.qtd]));
  if (!somadas.size) return false;
  const stmts = [];
  for (const [chave, qtd] of somadas)
    stmts.push(...instrucoesMover(env, { id: await idCurto("ent", `${c.pedido_id}|${c.parte}|${chave}`), pedido_id: c.pedido_id, parte: c.parte, chave, de: null, para: { setor: "tecelagem" }, qtd, usuario: "Sistema", motivo: "Entrada do pedido liberado pelo PCP", origem: "entrada" }));
  // tudo ou nada: se outra requisição entrou primeiro, os ids repetidos desfazem o lote inteiro
  try { await env.DB.batch(stmts); return true; } catch { return false; }
}

// Dá entrada nos cards novos (de um pedido, ou de todos). Só com a chave ligada.
export async function entrarNoLivro(env: Env, pedido_id?: string): Promise<number> {
  if (!(await parcialV2Ativo(env))) return 0;
  const { results } = await env.DB.prepare(
    `SELECT pr.pedido_id, pr.parte, p.numero_erp, p.codigo_pai FROM producao pr JOIN pedidos p ON p.id=pr.pedido_id
      WHERE ${SQL_NOVO} AND (?1='' OR pr.pedido_id=?1) ORDER BY p.created_at DESC LIMIT 100`
  ).bind(pedido_id || "").all<Card>();
  let n = 0;
  for (const c of results || []) if (await darEntrada(env, c)) n++;
  return n + (await entrarEstoqueNoLivro(env, pedido_id));
}

// Refaz a ficha por setor e o card A PARTIR DO LIVRO (livro − lote em espera no Corte). A fonte é sempre o livro.
export function instrucoesRefletir(env: Env, pedido_id: string, parte: string) {
  const doLivro = `SELECT s.setor, SUM(s.qtd) - COALESCE((SELECT e.pecas FROM producao_espera e WHERE e.pedido_id=?1 AND e.parte=?2 AND e.setor=s.setor AND e.pecas>0),0) AS q
    FROM saldo_producao s WHERE s.pedido_id=?1 AND s.parte=?2 AND s.situacao IN ('normal','revisado','expedido') AND s.setor IN ('estoque','tecelagem','passadoria','corte','costura','revisao','expedicao') GROUP BY s.setor`;
  return [
    env.DB.prepare(`INSERT INTO producao_pecas (pedido_id,parte,setor,pecas,status) SELECT ?1,?2,l.setor,l.q,'aguardando' FROM (${doLivro}) l WHERE l.q > 0
      ON CONFLICT(pedido_id,parte,setor) DO UPDATE SET pecas = excluded.pecas`).bind(pedido_id, parte),
    env.DB.prepare(`DELETE FROM producao_pecas WHERE pedido_id=?1 AND parte=?2 AND setor NOT IN (SELECT l.setor FROM (${doLivro}) l WHERE l.q > 0)`).bind(pedido_id, parte),
  ];
}

export interface Diferenca { pedido_id: string; parte: string; livro: string; telas: string }

// Compara o que as telas mostram com o livro. Só os cards que ainda estão na produção.
export async function diferencasDasTelas(env: Env, pedido_id?: string): Promise<Diferenca[]> {
  const na = "s.setor IN ('estoque','tecelagem','passadoria','corte','costura','revisao','expedicao')";
  const { results } = await env.DB.prepare(
    `WITH alvo AS (SELECT pr.pedido_id, pr.parte, pr.setor, pr.pecas FROM producao pr
        WHERE pr.setor IN ('estoque','tecelagem','passadoria','corte','costura','revisao','expedicao') AND (?1='' OR pr.pedido_id=?1)
          AND EXISTS (SELECT 1 FROM saldo_producao s WHERE s.pedido_id=pr.pedido_id AND s.parte=pr.parte AND s.situacao<>'expedido')),
      livro AS (SELECT s.pedido_id, s.parte, s.setor, SUM(s.qtd) AS q FROM saldo_producao s JOIN alvo a ON a.pedido_id=s.pedido_id AND a.parte=s.parte
        WHERE s.situacao IN ('normal','revisado','expedido') AND ${na} GROUP BY 1,2,3 HAVING SUM(s.qtd)>0),
      temficha AS (SELECT DISTINCT pedido_id, parte FROM producao_pecas),
      telas AS (SELECT x.pedido_id, x.parte, x.setor, SUM(x.q) AS q FROM (
          SELECT f.pedido_id, f.parte, f.setor, f.pecas AS q FROM producao_pecas f JOIN alvo a ON a.pedido_id=f.pedido_id AND a.parte=f.parte
          UNION ALL SELECT e.pedido_id, e.parte, e.setor, e.pecas FROM producao_espera e JOIN alvo a ON a.pedido_id=e.pedido_id AND a.parte=e.parte WHERE e.pecas>0
          UNION ALL SELECT a.pedido_id, a.parte, a.setor, a.pecas - COALESCE((SELECT SUM(r.qtd) FROM saldo_producao r WHERE r.pedido_id=a.pedido_id AND r.parte=a.parte AND r.situacao='retrabalho'),0) FROM alvo a WHERE NOT EXISTS (SELECT 1 FROM temficha t WHERE t.pedido_id=a.pedido_id AND t.parte=a.parte)
        ) x GROUP BY 1,2,3 HAVING SUM(x.q)>0),
      todos AS (SELECT pedido_id, parte, setor, q AS ql, 0 AS qt FROM livro UNION ALL SELECT pedido_id, parte, setor, 0, q FROM telas),
      dif AS (SELECT pedido_id, parte, setor, SUM(ql) AS ql, SUM(qt) AS qt FROM todos GROUP BY 1,2,3 HAVING SUM(ql)<>SUM(qt))
     SELECT pedido_id, parte, group_concat(setor || '=' || ql, ' ') AS livro, group_concat(setor || '=' || qt, ' ') AS telas FROM dif GROUP BY pedido_id, parte LIMIT 100`
  ).bind(pedido_id || "").all<Diferenca>();
  return results || [];
}

// Se alguma tela divergiu do livro, refaz pelo livro e deixa registrado o que foi ajustado. O livro nunca é alterado aqui.
export async function refletirLivro(env: Env): Promise<number> {
  const dif = await diferencasDasTelas(env);
  for (const d of dif) {
    const m = await env.DB.prepare("SELECT COALESCE(setor,'tecelagem') AS setor FROM producao WHERE pedido_id=? AND parte=?").bind(d.pedido_id, d.parte).first<{ setor: string }>();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO livro_ajuste (pedido_id, parte, livro, telas) VALUES (?,?,?,?)").bind(d.pedido_id, d.parte, d.livro, d.telas),
      ...instrucoesRefletir(env, d.pedido_id, d.parte),
      ...instrucoesMestre(env, d.pedido_id, d.parte, m?.setor || "tecelagem"),
    ]);
  }
  return dif.length;
}
