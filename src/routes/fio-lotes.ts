// LOTES DE FIO (Fase 7): cada entrada de fio recebe um código interno LF-ano-número (ex.: LF-2026-000123).
// Só rastreabilidade: NÃO mexe em cores.saldo / estoque e ainda não liga ao consumo da produção.
// A composição fica "congelada" no lote na hora do cadastro (fibras do fio naquele dia): mudar o cadastro
// do fio depois não altera lotes já registrados.
import { Hono } from "hono";
import type { Env } from "../index";
import { exigirAlgumaPagina, exigirFuncao } from "../permissoes";

export const fioLotes = new Hono<{ Bindings: Env }>();
const txt = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);
type Linha = { id: string; codigo: string; cor: string; fio_nome: string | null; composicao: string | null; fornecedor: string | null; nota_fiscal: string | null; lote_fornecedor: string | null; quantidade_kg: number | null; data_entrada: string | null; obs: string | null; situacao: string; criado_em: string; criado_por: string | null };

fioLotes.get("/", async (c) => {
  const g = await exigirAlgumaPagina(c, ["cadastros", "produtos", "estoque"]); if ("erro" in g) return g.erro;
  const cor = txt(c.req.query("cor"), 80);
  const q = cor
    ? c.env.DB.prepare("SELECT id, codigo, cor, fio_nome, composicao, fornecedor, nota_fiscal, lote_fornecedor, quantidade_kg, data_entrada, obs, situacao, criado_em, criado_por FROM fio_lote WHERE cor=? ORDER BY ano DESC, seq DESC LIMIT 500").bind(cor)
    : c.env.DB.prepare("SELECT id, codigo, cor, fio_nome, composicao, fornecedor, nota_fiscal, lote_fornecedor, quantidade_kg, data_entrada, obs, situacao, criado_em, criado_por FROM fio_lote ORDER BY ano DESC, seq DESC LIMIT 500");
  const lotes = ((await q.all<Linha>()).results || []);
  const cores = ((await c.env.DB.prepare("SELECT nome FROM cores ORDER BY nome").all<{ nome: string }>()).results || []).map((x) => x.nome);
  return c.json({ lotes, cores, pode_criar: g.u.admin || (await podeCriar(c)) });
});

async function podeCriar(c: Parameters<typeof exigirFuncao>[0]): Promise<boolean> { const r = await exigirFuncao(c, "estoque.entrada"); return !("erro" in r); }

fioLotes.post("/", async (c) => {
  const g = await exigirFuncao(c, "estoque.entrada"); if ("erro" in g) return g.erro;
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>));
  const cor = txt(b.cor, 80);
  const kg = b.quantidade_kg === "" || b.quantidade_kg == null ? null : Number(String(b.quantidade_kg).replace(",", "."));
  if (!cor) return c.json({ error: "cor", msg: "Escolha a cor do fio." }, 400);
  if (kg != null && (!Number.isFinite(kg) || kg <= 0)) return c.json({ error: "qtd", msg: "Quantidade inválida." }, 400);
  const cr = await c.env.DB.prepare("SELECT nome, fio_id FROM cores WHERE nome=?").bind(cor).first<{ nome: string; fio_id: string | null }>();
  if (!cr) return c.json({ error: "cor", msg: "Cor não encontrada." }, 404);
  let fioNome: string | null = null, comp: string | null = null;
  if (cr.fio_id) {
    fioNome = (await c.env.DB.prepare("SELECT nome FROM tipos_fio WHERE id=?").bind(cr.fio_id).first<{ nome: string }>())?.nome || null;
    const fs = ((await c.env.DB.prepare("SELECT fibra, perc FROM fio_fibra WHERE tipo_fio_id=? ORDER BY perc DESC, fibra").bind(cr.fio_id).all<{ fibra: string; perc: number }>().catch(() => ({ results: [] }))).results || []) as { fibra: string; perc: number }[];
    comp = fs.length ? fs.map((f) => String(f.perc).replace(".", ",") + "% " + f.fibra).join(" / ") : null;
  }
  const ano = Number(new Date().toLocaleString("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric" }).slice(0, 4));
  const data = /^\d{4}-\d{2}-\d{2}$/.test(String(b.data_entrada || "")) ? String(b.data_entrada) : null;
  const por = g.u.nome || g.u.usuario || g.u.id;
  // número sequencial do ano; se duas pessoas gravarem juntas, a trava UNIQUE recusa e tentamos o próximo
  for (let t = 0; t < 5; t++) {
    const seq = ((await c.env.DB.prepare("SELECT COALESCE(MAX(seq),0) AS m FROM fio_lote WHERE ano=?").bind(ano).first<{ m: number }>())?.m || 0) + 1;
    const codigo = `LF-${ano}-${String(seq).padStart(6, "0")}`;
    try {
      await c.env.DB.prepare("INSERT INTO fio_lote (id, codigo, ano, seq, cor, tipo_fio_id, fio_nome, composicao, fornecedor, nota_fiscal, lote_fornecedor, quantidade_kg, data_entrada, obs, criado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(crypto.randomUUID(), codigo, ano, seq, cor, cr.fio_id, fioNome, comp, txt(b.fornecedor), txt(b.nota_fiscal, 60), txt(b.lote_fornecedor, 60), kg, data, txt(b.obs, 400) || null, por).run();
      return c.json({ ok: true, codigo, composicao: comp });
    } catch (e) { if (!/UNIQUE/i.test(String((e as Error).message))) throw e; }
  }
  return c.json({ error: "ocupado", msg: "Não consegui gerar o número do lote. Tente de novo." }, 409);
});

// inativar (nunca apaga: o código do lote não se reaproveita)
fioLotes.post("/:id/inativar", async (c) => {
  const g = await exigirFuncao(c, "estoque.ajuste"); if ("erro" in g) return g.erro;
  const r = await c.env.DB.prepare("UPDATE fio_lote SET situacao='inativo' WHERE id=? AND situacao='ativo'").bind(c.req.param("id")).run();
  return c.json({ ok: (r.meta?.changes ?? 0) > 0 });
});
