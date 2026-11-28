// CADASTROS — categorias, credores e contas bancárias (listar/criar/editar).
import { Hono } from "hono";
import type { Env } from "../index";
import type { UsuarioAuth } from "../sessao";
import { novoId } from "../sessao";

const app = new Hono<{ Bindings: Env; Variables: { usuario: UsuarioAuth } }>();
const round2 = (x: number) => Math.round((Number(x) || 0) * 100) / 100;

// ---------------- CATEGORIAS ----------------
app.get("/categorias", async (c) => {
  const r = await c.env.DB.prepare(`SELECT * FROM categorias ORDER BY ativo DESC, ordem ASC, nome ASC`).all();
  return c.json({ categorias: r.results || [] });
});
app.post("/categorias", async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const nome = String(b.nome || "").trim();
  if (!nome) return c.json({ error: "faltam_dados" }, 400);
  const id = novoId();
  await c.env.DB.prepare(`INSERT INTO categorias (id, nome, ordem) VALUES (?, ?, 50)`).bind(id, nome).run();
  return c.json({ ok: true, id });
});
app.put("/categorias/:id", async (c) => {
  const id = c.req.param("id");
  const b = await c.req.json().catch(() => ({}));
  const nome = b.nome !== undefined ? String(b.nome).trim() : null;
  const ativo = b.ativo !== undefined ? (b.ativo ? 1 : 0) : null;
  if (nome !== null) await c.env.DB.prepare(`UPDATE categorias SET nome=? WHERE id=?`).bind(nome, id).run();
  if (ativo !== null) await c.env.DB.prepare(`UPDATE categorias SET ativo=? WHERE id=?`).bind(ativo, id).run();
  return c.json({ ok: true });
});

// ---------------- CREDORES ----------------
app.get("/credores", async (c) => {
  const r = await c.env.DB.prepare(`SELECT * FROM credores ORDER BY ativo DESC, nome ASC`).all();
  return c.json({ credores: r.results || [] });
});
app.post("/credores", async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const nome = String(b.nome || "").trim();
  if (!nome) return c.json({ error: "faltam_dados" }, 400);
  const id = novoId();
  await c.env.DB.prepare(
    `INSERT INTO credores (id, nome, documento, tipo, observacao) VALUES (?, ?, ?, ?, ?)`
  ).bind(id, nome, b.documento ? String(b.documento).trim() : null, b.tipo ? String(b.tipo).trim() : null, b.observacao ? String(b.observacao).trim() : null).run();
  return c.json({ ok: true, id });
});
app.put("/credores/:id", async (c) => {
  const id = c.req.param("id");
  const b = await c.req.json().catch(() => ({}));
  const atual = await c.env.DB.prepare(`SELECT * FROM credores WHERE id=?`).bind(id).first<any>();
  if (!atual) return c.json({ error: "nao_encontrado" }, 404);
  const nome = b.nome !== undefined ? String(b.nome).trim() : atual.nome;
  const documento = b.documento !== undefined ? (b.documento ? String(b.documento).trim() : null) : atual.documento;
  const tipo = b.tipo !== undefined ? (b.tipo ? String(b.tipo).trim() : null) : atual.tipo;
  const observacao = b.observacao !== undefined ? (b.observacao ? String(b.observacao).trim() : null) : atual.observacao;
  const ativo = b.ativo !== undefined ? (b.ativo ? 1 : 0) : atual.ativo;
  await c.env.DB.prepare(`UPDATE credores SET nome=?, documento=?, tipo=?, observacao=?, ativo=? WHERE id=?`)
    .bind(nome, documento, tipo, observacao, ativo, id).run();
  return c.json({ ok: true });
});

// ---------------- CONTAS BANCÁRIAS ----------------
app.get("/contas-bancarias", async (c) => {
  const r = await c.env.DB.prepare(`SELECT * FROM contas_bancarias ORDER BY ativo DESC, ordem ASC, nome ASC`).all();
  return c.json({ contas: r.results || [] });
});
app.post("/contas-bancarias", async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const nome = String(b.nome || "").trim();
  if (!nome) return c.json({ error: "faltam_dados" }, 400);
  const saldo = round2(b.saldo_inicial || 0);
  const id = novoId();
  await c.env.DB.prepare(
    `INSERT INTO contas_bancarias (id, nome, banco, agencia, numero, saldo_inicial, saldo_atual) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, nome, b.banco ? String(b.banco).trim() : null, b.agencia ? String(b.agencia).trim() : null, b.numero ? String(b.numero).trim() : null, saldo, saldo).run();
  return c.json({ ok: true, id });
});
app.put("/contas-bancarias/:id", async (c) => {
  const id = c.req.param("id");
  const b = await c.req.json().catch(() => ({}));
  const atual = await c.env.DB.prepare(`SELECT * FROM contas_bancarias WHERE id=?`).bind(id).first<any>();
  if (!atual) return c.json({ error: "nao_encontrada" }, 404);
  const nome = b.nome !== undefined ? String(b.nome).trim() : atual.nome;
  const banco = b.banco !== undefined ? (b.banco ? String(b.banco).trim() : null) : atual.banco;
  const agencia = b.agencia !== undefined ? (b.agencia ? String(b.agencia).trim() : null) : atual.agencia;
  const numero = b.numero !== undefined ? (b.numero ? String(b.numero).trim() : null) : atual.numero;
  const ativo = b.ativo !== undefined ? (b.ativo ? 1 : 0) : atual.ativo;
  // Ajuste manual de saldo (opcional): se vier saldo_atual, respeita.
  const saldoAtual = b.saldo_atual !== undefined ? round2(b.saldo_atual) : atual.saldo_atual;
  await c.env.DB.prepare(`UPDATE contas_bancarias SET nome=?, banco=?, agencia=?, numero=?, saldo_atual=?, ativo=? WHERE id=?`)
    .bind(nome, banco, agencia, numero, saldoAtual, ativo, id).run();
  return c.json({ ok: true });
});

export default app;
