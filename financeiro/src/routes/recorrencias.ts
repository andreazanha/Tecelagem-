// CONTAS FIXAS (recorrentes): cadastro + gerador idempotente da conta do mês.
import { Hono } from "hono";
import type { Env } from "../index";
import type { UsuarioAuth } from "../sessao";
import { novoId } from "../sessao";

const app = new Hono<{ Bindings: Env; Variables: { usuario: UsuarioAuth } }>();
const round2 = (x: number) => Math.round((Number(x) || 0) * 100) / 100;

// Gera as contas das recorrências ativas para o mês atual e o próximo. Idempotente:
// não cria de novo se já existe conta com aquele recorrencia_id + competencia.
export async function gerarRecorrencias(env: Env): Promise<{ criadas: number }> {
  const recs = await env.DB.prepare(`SELECT * FROM recorrencias WHERE ativo = 1`).all<any>();
  const now = new Date();
  const meses = [
    { y: now.getUTCFullYear(), m: now.getUTCMonth() },
    { y: now.getUTCFullYear() + (now.getUTCMonth() === 11 ? 1 : 0), m: (now.getUTCMonth() + 1) % 12 },
  ];
  const inserts: D1PreparedStatement[] = [];
  let criadas = 0;
  for (const r of (recs.results || [])) {
    for (const mm of meses) {
      const competencia = `${mm.y}-${String(mm.m + 1).padStart(2, "0")}`;
      const ja = await env.DB.prepare(`SELECT id FROM contas_pagar WHERE recorrencia_id = ? AND competencia = ? LIMIT 1`).bind(r.id, competencia).first();
      if (ja) continue;
      const ultimo = new Date(Date.UTC(mm.y, mm.m + 1, 0)).getUTCDate();
      const dia = Math.min(Math.max(1, r.dia_vencimento || 1), ultimo);
      const venc = `${competencia}-${String(dia).padStart(2, "0")}`;
      inserts.push(env.DB.prepare(
        `INSERT INTO contas_pagar
           (id, descricao, credor_id, credor_nome, categoria_id, categoria_nome, documento,
            valor, valor_pago, vencimento, competencia, status, parcela_num, parcela_total,
            grupo_id, conta_bancaria_id, observacao, recorrencia_id, criado_por)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?, 0, ?, ?, 'aberta', 1, 1, NULL, ?, ?, ?, 'recorrencia')`
      ).bind(novoId(), r.descricao, r.credor_id, r.credor_nome, r.categoria_id, r.categoria_nome,
        round2(r.valor), venc, competencia, r.conta_bancaria_id, r.observacao, r.id));
      criadas++;
    }
  }
  if (inserts.length) await env.DB.batch(inserts);
  return { criadas };
}

// ---- rotas ----
app.get("/", async (c) => {
  const r = await c.env.DB.prepare(`SELECT * FROM recorrencias ORDER BY ativo DESC, descricao ASC`).all();
  return c.json({ recorrencias: r.results || [] });
});

app.post("/", async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const descricao = String(b.descricao || "").trim();
  const valor = round2(b.valor);
  const dia = Math.min(31, Math.max(1, Number(b.dia_vencimento) || 1));
  if (!descricao) return c.json({ error: "faltam_dados", msg: "Descrição é obrigatória." }, 400);
  if (!(valor > 0)) return c.json({ error: "valor_invalido", msg: "Informe um valor maior que zero." }, 400);
  const credorId = b.credor_id ? String(b.credor_id) : null;
  const categoriaId = b.categoria_id ? String(b.categoria_id) : null;
  let credorNome: string | null = null;
  if (credorId) credorNome = (await c.env.DB.prepare(`SELECT nome FROM credores WHERE id=?`).bind(credorId).first<{ nome: string }>())?.nome ?? null;
  let categoriaNome: string | null = null;
  if (categoriaId) categoriaNome = (await c.env.DB.prepare(`SELECT nome FROM categorias WHERE id=?`).bind(categoriaId).first<{ nome: string }>())?.nome ?? null;
  const id = novoId();
  await c.env.DB.prepare(
    `INSERT INTO recorrencias (id, descricao, credor_id, credor_nome, categoria_id, categoria_nome, valor, dia_vencimento, conta_bancaria_id, observacao, ativo)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
  ).bind(id, descricao, credorId, credorNome, categoriaId, categoriaNome, valor, dia,
    b.conta_bancaria_id ? String(b.conta_bancaria_id) : null, b.observacao ? String(b.observacao).trim() : null).run();
  const g = await gerarRecorrencias(c.env); // já cria a conta do mês atual
  return c.json({ ok: true, id, geradas: g.criadas });
});

app.put("/:id", async (c) => {
  const id = c.req.param("id");
  const atual = await c.env.DB.prepare(`SELECT * FROM recorrencias WHERE id=?`).bind(id).first<any>();
  if (!atual) return c.json({ error: "nao_encontrada" }, 404);
  const b = await c.req.json().catch(() => ({}));
  const descricao = b.descricao !== undefined ? String(b.descricao).trim() : atual.descricao;
  const valor = b.valor !== undefined ? round2(b.valor) : atual.valor;
  const dia = b.dia_vencimento !== undefined ? Math.min(31, Math.max(1, Number(b.dia_vencimento) || 1)) : atual.dia_vencimento;
  const ativo = b.ativo !== undefined ? (b.ativo ? 1 : 0) : atual.ativo;
  const credorId = b.credor_id !== undefined ? (b.credor_id ? String(b.credor_id) : null) : atual.credor_id;
  const categoriaId = b.categoria_id !== undefined ? (b.categoria_id ? String(b.categoria_id) : null) : atual.categoria_id;
  const contaId = b.conta_bancaria_id !== undefined ? (b.conta_bancaria_id ? String(b.conta_bancaria_id) : null) : atual.conta_bancaria_id;
  const obs = b.observacao !== undefined ? (b.observacao ? String(b.observacao).trim() : null) : atual.observacao;
  let credorNome = atual.credor_nome;
  if (b.credor_id !== undefined) credorNome = credorId ? ((await c.env.DB.prepare(`SELECT nome FROM credores WHERE id=?`).bind(credorId).first<{ nome: string }>())?.nome ?? null) : null;
  let categoriaNome = atual.categoria_nome;
  if (b.categoria_id !== undefined) categoriaNome = categoriaId ? ((await c.env.DB.prepare(`SELECT nome FROM categorias WHERE id=?`).bind(categoriaId).first<{ nome: string }>())?.nome ?? null) : null;
  await c.env.DB.prepare(
    `UPDATE recorrencias SET descricao=?, valor=?, dia_vencimento=?, ativo=?, credor_id=?, credor_nome=?, categoria_id=?, categoria_nome=?, conta_bancaria_id=?, observacao=? WHERE id=?`
  ).bind(descricao, valor, dia, ativo, credorId, credorNome, categoriaId, categoriaNome, contaId, obs, id).run();
  return c.json({ ok: true });
});

app.post("/gerar", async (c) => {
  const g = await gerarRecorrencias(c.env);
  return c.json({ ok: true, criadas: g.criadas });
});

export default app;
