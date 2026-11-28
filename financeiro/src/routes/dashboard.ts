// DASHBOARD — visão geral do financeiro (previsão de pagamentos por dia + saldo bancário).
// Base pra "planejamento de pagamentos" e "previsão diária".
import { Hono } from "hono";
import type { Env } from "../index";
import type { UsuarioAuth } from "../sessao";

const app = new Hono<{ Bindings: Env; Variables: { usuario: UsuarioAuth } }>();
const round2 = (x: number) => Math.round((Number(x) || 0) * 100) / 100;

// Previsão de pagamentos agrupada por dia de vencimento (contas em aberto), próximos N dias.
app.get("/previsao", async (c) => {
  const dias = Math.max(1, Math.min(180, Number(c.req.query("dias")) || 30));
  const hoje = new Date().toISOString().slice(0, 10);
  const fim = new Date(Date.now() + dias * 86400000).toISOString().slice(0, 10);
  const r = await c.env.DB.prepare(
    `SELECT vencimento AS dia,
            COALESCE(SUM(valor - valor_pago),0) AS total,
            COUNT(*) AS qtd
       FROM contas_pagar
      WHERE status IN ('aberta','parcial') AND vencimento >= ? AND vencimento <= ?
      GROUP BY vencimento ORDER BY vencimento ASC`
  ).bind(hoje, fim).all();
  // Vencidas (antes de hoje) somadas à parte.
  const venc = await c.env.DB.prepare(
    `SELECT COALESCE(SUM(valor - valor_pago),0) AS total, COUNT(*) AS qtd
       FROM contas_pagar WHERE status IN ('aberta','parcial') AND vencimento < ?`
  ).bind(hoje).first<{ total: number; qtd: number }>();
  return c.json({
    dias: (r.results || []).map((x: any) => ({ dia: x.dia, total: round2(x.total), qtd: x.qtd })),
    vencidas: { total: round2(venc?.total || 0), qtd: venc?.qtd || 0 },
  });
});

// Saldo bancário total + por conta.
app.get("/bancos", async (c) => {
  const r = await c.env.DB.prepare(`SELECT id, nome, banco, saldo_atual FROM contas_bancarias WHERE ativo=1 ORDER BY ordem ASC, nome ASC`).all();
  const total = (r.results || []).reduce((s: number, x: any) => s + (x.saldo_atual || 0), 0);
  return c.json({ contas: r.results || [], total: round2(total) });
});

export default app;
