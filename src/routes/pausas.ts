import { Hono } from "hono";
import type { Context } from "hono";
import type { Env } from "../index";
import { usuarioLogado, type UsuarioAuth } from "../sessao";
import { exigirFuncao } from "../permissoes";

// MOTIVOS DE PAUSA — catálogo (cadastro do Master) + consulta pela janela de pausa.
// O registro de cada pausa (histórico) é gravado em producao.ts (pausar/retomar), que é
// onde o cronômetro mora. Aqui ficam só os motivos e a leitura do histórico.
export const pausas = new Hono<{ Bindings: Env }>();

const SETORES_VALIDOS = new Set(["tecelagem", "passadoria", "corte", "costura", "revisao", "expedicao"]);

// Motivo vale para o setor quando a lista de setores está vazia (todos) OU contém o setor.
export function motivoValeNoSetor(setoresCsv: string, setor: string): boolean {
  const s = String(setoresCsv || "").trim();
  if (!s) return true;
  return s.split(",").map((x) => x.trim()).filter(Boolean).includes(setor);
}

// Só o Master (admin) mexe no catálogo. Devolve o usuário ou a resposta de erro.
async function exigirMaster(c: Context<{ Bindings: Env }>): Promise<{ u: UsuarioAuth } | { erro: Response }> {
  const u = await usuarioLogado(c.env, c);
  if (!u) return { erro: c.json({ error: "sessao_invalida", relogar: true }, 401) };
  if (!u.admin) return { erro: c.json({ error: "so_master", msg: "Só o Master pode mexer nos motivos de pausa." }, 403) };
  return { u };
}

function limparSetores(setores: unknown): string {
  if (!Array.isArray(setores)) return "";
  const lista = setores.map((s) => String(s || "").trim().toLowerCase()).filter((s) => SETORES_VALIDOS.has(s));
  // Sem setor marcado OU todos marcados = "todos" (guardamos vazio).
  if (lista.length === 0 || lista.length >= SETORES_VALIDOS.size) return "";
  return [...new Set(lista)].join(",");
}

// LISTA os motivos ATIVOS disponíveis para um setor (usado pela janela de pausa).
pausas.get("/motivos", async (c) => {
  const g = await exigirFuncao(c, "producao.iniciar"); if ("erro" in g) return g.erro;
  const setor = (c.req.query("setor") || "tecelagem").trim().toLowerCase();
  const { results } = await c.env.DB.prepare(
    "SELECT id, nome, setores FROM pausa_motivos WHERE ativo = 1 ORDER BY ordem, nome"
  ).all<{ id: string; nome: string; setores: string }>();
  const lista = (results || []).filter((m) => motivoValeNoSetor(m.setores, setor)).map((m) => ({ id: m.id, nome: m.nome }));
  return c.json(lista);
});

// LISTA TODOS os motivos (para o cadastro do Master) — com ativo e setores.
pausas.get("/motivos/todos", async (c) => {
  const g = await exigirMaster(c); if ("erro" in g) return g.erro;
  const { results } = await c.env.DB.prepare(
    "SELECT id, nome, ativo, setores, ordem FROM pausa_motivos ORDER BY ordem, nome"
  ).all<{ id: string; nome: string; ativo: number; setores: string; ordem: number }>();
  const lista = (results || []).map((m) => ({
    id: m.id, nome: m.nome, ativo: !!m.ativo,
    setores: m.setores ? m.setores.split(",").map((x) => x.trim()).filter(Boolean) : [],
  }));
  return c.json(lista);
});

// CRIA um motivo (Master).
pausas.post("/motivos", async (c) => {
  const g = await exigirMaster(c); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ nome?: string; setores?: string[]; ativo?: boolean }>().catch(() => ({} as { nome?: string; setores?: string[]; ativo?: boolean }));
  const nome = String(b.nome || "").trim();
  if (!nome) return c.json({ error: "nome_obrigatorio", msg: "Dê um nome ao motivo." }, 400);
  const id = "mot_" + crypto.randomUUID().slice(0, 12);
  const ordem = (await c.env.DB.prepare("SELECT COALESCE(MAX(ordem),0)+1 AS n FROM pausa_motivos").first<{ n: number }>())?.n ?? 1;
  await c.env.DB.prepare(
    "INSERT INTO pausa_motivos (id, nome, ativo, setores, ordem) VALUES (?, ?, ?, ?, ?)"
  ).bind(id, nome, b.ativo === false ? 0 : 1, limparSetores(b.setores), ordem).run();
  return c.json({ ok: true, id });
});

// EDITA um motivo (nome, setores, ativar/desativar) — Master. Não altera o histórico.
pausas.patch("/motivos/:id", async (c) => {
  const g = await exigirMaster(c); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const existe = await c.env.DB.prepare("SELECT id FROM pausa_motivos WHERE id = ?").bind(id).first();
  if (!existe) return c.json({ error: "nao_encontrado" }, 404);
  const b = await c.req.json<{ nome?: string; setores?: string[]; ativo?: boolean }>().catch(() => ({} as { nome?: string; setores?: string[]; ativo?: boolean }));
  const sets: string[] = [];
  const binds: unknown[] = [];
  if (typeof b.nome === "string") {
    const nome = b.nome.trim();
    if (!nome) return c.json({ error: "nome_obrigatorio", msg: "O nome não pode ficar em branco." }, 400);
    sets.push("nome = ?"); binds.push(nome);
  }
  if (Array.isArray(b.setores)) { sets.push("setores = ?"); binds.push(limparSetores(b.setores)); }
  if (typeof b.ativo === "boolean") { sets.push("ativo = ?"); binds.push(b.ativo ? 1 : 0); }
  if (!sets.length) return c.json({ ok: true });
  sets.push("atualizado_em = datetime('now')");
  binds.push(id);
  await c.env.DB.prepare(`UPDATE pausa_motivos SET ${sets.join(", ")} WHERE id = ?`).bind(...binds).run();
  return c.json({ ok: true });
});

// HISTÓRICO de pausas (base dos relatórios futuros). Filtra por pedido/parte ou por setor/período.
pausas.get("/historico", async (c) => {
  const g = await exigirFuncao(c, "producao.iniciar"); if ("erro" in g) return g.erro;
  const pedido_id = (c.req.query("pedido_id") || "").trim();
  const parte = (c.req.query("parte") || "").trim();
  const setor = (c.req.query("setor") || "").trim();
  const cond: string[] = ["1=1"]; const binds: unknown[] = [];
  if (pedido_id) { cond.push("pz.pedido_id = ?"); binds.push(pedido_id); }
  if (parte) { cond.push("pz.parte = ?"); binds.push(parte); }
  if (setor) { cond.push("pz.setor = ?"); binds.push(setor); }
  const { results } = await c.env.DB.prepare(
    `SELECT pz.id, pz.pedido_id, pz.parte, pz.setor, pz.motivo_id, pz.motivo_nome, pz.observacao,
            pz.iniciada_em, pz.iniciada_por, pz.retomada_em, pz.retomada_por, pz.retomada_motivo, pz.duracao_seg,
            p.numero_erp, p.cliente_nome
       FROM producao_pausas pz LEFT JOIN pedidos p ON p.id = pz.pedido_id
      WHERE ${cond.join(" AND ")}
      ORDER BY pz.iniciada_em DESC, pz.id DESC LIMIT 500`
  ).bind(...binds).all();
  return c.json(results || []);
});
