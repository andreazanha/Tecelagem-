// GESTÃO DE CATÁLOGOS V3: coleção, fora de linha, rascunho da próxima coleção, liberações especiais e a chave da regra.
// Montada em /api/visibilidade/v3. Quem entra e quem grava é decidido por soMaster (mesma regra do resto da gestão).
import { Hono, type Context } from "hono";
import type { Env } from "../index";
import { soMaster } from "./visibilidade";
import { gerarCatalogoSite } from "./integracao";
import { registrarHistorico } from "../catalogo-historico";
import { codigosEscondidos, regraNovaLigada, type Pessoa } from "../autorizacao";
import { CATEGORIAS, nomesCategorias, carregarSituacao, chaveModelo, liberacoesValidas, liberacoesDe, cobre, refsDoCadastro, type Categoria } from "../catalogo-regras";
import { carregarAgrupa, refOculta, SQL_EXCLUSIVO_AUTO } from "../produto-visibilidade";

export const gestaoV3 = new Hono<{ Bindings: Env }>();
type Ctx = Context<{ Bindings: Env }>;
const quemE = (u: unknown) => String((u as { nome?: string; usuario?: string }).nome || (u as { usuario?: string }).usuario || "Master");
const corpo = async <T>(c: Ctx) => c.req.json<T>().catch(() => ({} as T));
const lerChaves = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).map((x) => String(x || "").trim().toLowerCase()).filter((x) => x && x.length <= 40))].slice(0, 2000);
const todos = async <T>(env: Env, sql: string, ...b: unknown[]) => (await env.DB.prepare(sql).bind(...b).all<T>().catch(() => ({ results: [] as T[] }))).results || [];
async function lotes(env: Env, stm: D1PreparedStatement[]) { if (stm.length) await env.DB.batch(stm); } // um lote só: vale inteiro ou não vale

gestaoV3.get("/", async (c) => {
  const g = await soMaster(c); if ("erro" in g) return g.erro;
  const env = c.env;
  return c.json({
    ligada: await regraNovaLigada(env),
    nomes: await nomesCategorias(env),
    situacao: await todos(env, "SELECT chave, categoria, linha, por, em FROM catalogo_situacao"),
    rascunho: await todos(env, "SELECT chave, categoria, linha, por, em FROM catalogo_rascunho"),
    publicacoes: await todos(env, "SELECT id, datetime(em,'-3 hours') AS em, por, n, desfeita_em FROM catalogo_publicacao ORDER BY id DESC LIMIT 8"),
    liberacoes: await todos(env, `SELECT l.id, l.alvo, l.chave, l.para, l.modo, l.validade, l.motivo, datetime(l.criado_em,'-3 hours') AS criado_em, l.criado_por, datetime(l.revogado_em,'-3 hours') AS revogado_em, l.revogado_por, r.nome AS rep_nome, cl.nome AS cliente_nome,
        CASE WHEN l.revogado_em IS NOT NULL THEN 'revogada' WHEN l.validade IS NOT NULL AND l.validade < date('now','-3 hours') THEN 'vencida' ELSE 'valendo' END AS situacao
      FROM catalogo_liberacao l LEFT JOIN representantes r ON r.id=l.rep_id LEFT JOIN clientes cl ON cl.id=l.cliente_id ORDER BY l.criado_em DESC LIMIT 500`),
    representantes: await todos(env, "SELECT id, nome FROM representantes WHERE COALESCE(ativo,1)=1 AND COALESCE(interno,0)=0 ORDER BY nome"),
  });
});

// Grava coleção e/ou "fora de linha" de um ou vários itens. rascunho=true prepara sem mudar o catálogo.
gestaoV3.post("/situacao", async (c) => {
  const b = await corpo<{ chaves?: string[]; categoria?: string; linha?: string; rascunho?: boolean }>(c);
  const g = await soMaster(c, "catalogo.alterar"); if ("erro" in g) return g.erro;
  const chaves = lerChaves(b.chaves);
  const categoria = b.categoria && CATEGORIAS.includes(b.categoria as Categoria) ? b.categoria : null;
  const linha = b.linha === "em_linha" || b.linha === "fora_de_linha" || b.linha === "futuro" || b.linha === "segue" ? b.linha : null;
  if (!chaves.length || (!categoria && !linha)) return c.json({ error: "nada", msg: "Escolha os produtos e o que mudar." }, 400);
  const t = b.rascunho ? "catalogo_rascunho" : "catalogo_situacao";
  const quem = quemE(g.u);
  const base = new Map((await todos<{ chave: string; categoria: string | null; linha: string | null }>(c.env, "SELECT chave, categoria, linha FROM catalogo_situacao")).map((r) => [r.chave, r]));
  const atual = new Map((await todos<{ chave: string; categoria: string | null; linha: string | null }>(c.env, "SELECT chave, categoria, linha FROM " + t)).map((r) => [r.chave, r]));
  for (const k of chaves) {
    const a0 = atual.get(k) || (b.rascunho ? base.get(k) : undefined);
    await registrarHistorico(c.env, g.u, "colecao", k, (b.rascunho ? "Rascunho: " : "") + "Vitrine/linha do modelo", `${a0?.categoria || "atual"} · ${a0?.linha || "em_linha"}`, `${categoria ?? a0?.categoria ?? "atual"} · ${linha === "segue" ? "em_linha" : linha ?? a0?.linha ?? "em_linha"}`);
  }
  await lotes(c.env, chaves.map((k) => {
    const a = atual.get(k) || (b.rascunho ? base.get(k) : undefined);
    const cat = categoria ?? a?.categoria ?? "atual";
    const lin = linha === "segue" ? null : linha ?? a?.linha ?? null;
    return c.env.DB.prepare(`INSERT INTO ${t} (chave, categoria, linha, por, em) VALUES (?,?,?,?,datetime('now')) ON CONFLICT(chave) DO UPDATE SET categoria=excluded.categoria, linha=excluded.linha, por=excluded.por, em=excluded.em`).bind(k, cat, lin, quem);
  }));
  return c.json({ ok: true, n: chaves.length });
});

gestaoV3.post("/rascunho/descartar", async (c) => {
  const g = await soMaster(c, "catalogo.alterar"); if ("erro" in g) return g.erro;
  await c.env.DB.prepare("DELETE FROM catalogo_rascunho").run();
  return c.json({ ok: true });
});

// Publica o rascunho inteiro de uma vez e guarda como estava (para desfazer).
gestaoV3.post("/publicar", async (c) => {
  const g = await soMaster(c, "catalogo.publicar"); if ("erro" in g) return g.erro;
  const n = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM catalogo_rascunho").first<{ n: number }>();
  if (!Number(n?.n)) return c.json({ error: "vazio", msg: "Não há nada em rascunho para publicar." }, 400);
  const antes = await todos(c.env, "SELECT chave, categoria, linha, por, em FROM catalogo_situacao");
  const quem = quemE(g.u);
  await lotes(c.env, [
    c.env.DB.prepare("INSERT INTO catalogo_publicacao (em, por, n, antes) VALUES (datetime('now'), ?, ?, ?)").bind(quem, Number(n?.n), JSON.stringify(antes)),
    c.env.DB.prepare("INSERT INTO catalogo_situacao (chave, categoria, linha, por, em) SELECT chave, COALESCE(categoria,'atual'), linha, ?, datetime('now') FROM catalogo_rascunho WHERE 1 ON CONFLICT(chave) DO UPDATE SET categoria=excluded.categoria, linha=excluded.linha, por=excluded.por, em=excluded.em").bind(quem),
    c.env.DB.prepare("DELETE FROM catalogo_rascunho"),
  ]);
  await registrarHistorico(c.env, g.u, "colecao", "rascunho inteiro", "Publicou o rascunho", `${antes.length} situação(ões) anteriores guardadas`, `${Number(n?.n)} mudança(s) publicadas`);
  return c.json({ ok: true, n: Number(n?.n) });
});

// Desfaz a ÚLTIMA publicação (volta a coleção e a linha como estavam antes dela).
gestaoV3.post("/desfazer", async (c) => {
  const g = await soMaster(c, "catalogo.publicar"); if ("erro" in g) return g.erro;
  const p = await c.env.DB.prepare("SELECT id, antes FROM catalogo_publicacao WHERE desfeita_em IS NULL ORDER BY id DESC LIMIT 1").first<{ id: number; antes: string }>();
  if (!p) return c.json({ error: "vazio", msg: "Não há publicação para desfazer." }, 400);
  const antes = JSON.parse(p.antes || "[]") as { chave: string; categoria: string; linha: string | null; por: string | null; em: string | null }[];
  await lotes(c.env, [
    c.env.DB.prepare("DELETE FROM catalogo_situacao"),
    ...antes.map((r) => c.env.DB.prepare("INSERT INTO catalogo_situacao (chave, categoria, linha, por, em) VALUES (?,?,?,?,?)").bind(r.chave, r.categoria, r.linha, r.por, r.em)),
    c.env.DB.prepare("UPDATE catalogo_publicacao SET desfeita_em=datetime('now') WHERE id=?").bind(p.id),
  ]);
  return c.json({ ok: true });
});

gestaoV3.post("/nomes", async (c) => {
  const g = await soMaster(c, "catalogo.alterar"); if ("erro" in g) return g.erro;
  const b = await corpo<Partial<Record<Categoria, string>>>(c);
  const nomes = await nomesCategorias(c.env);
  for (const k of CATEGORIAS) { const v = String(b[k] || "").trim().slice(0, 40); if (v) nomes[k] = v.charAt(0).toUpperCase() + v.slice(1); }
  await c.env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES ('catalogo_nomes', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')").bind(JSON.stringify(nomes)).run();
  return c.json({ ok: true, nomes });
});

// ── LIBERAÇÕES ESPECIAIS ──
gestaoV3.post("/liberacao", async (c) => {
  const g = await soMaster(c, "catalogo.liberar"); if ("erro" in g) return g.erro;
  const b = await corpo<{ alvo?: string; chaves?: string[]; para?: string; rep_id?: string; cliente_id?: string; modo?: string; validade?: string; motivo?: string }>(c);
  const alvo = b.alvo === "codigo" ? "codigo" : "modelo";
  const chaves = lerChaves(b.chaves);
  const para = String(b.para || ""), modo = b.modo === "ver" ? "ver" : b.modo === "comprar" ? "comprar" : "";
  const rep = para === "representante" || para === "rep_cliente" ? String(b.rep_id || "") : "";
  const cli = para === "cliente" || para === "rep_cliente" ? String(b.cliente_id || "") : "";
  if (!chaves.length) return c.json({ error: "produto", msg: "Escolha pelo menos um produto." }, 400);
  if (!["representante", "rep_cliente", "cliente"].includes(para) || !modo) return c.json({ error: "dados", msg: "Diga para quem é e se é só para ver ou também comprar." }, 400);
  if (para !== "cliente" && !(await c.env.DB.prepare("SELECT 1 AS x FROM representantes WHERE id=? AND COALESCE(interno,0)=0").bind(rep).first())) return c.json({ error: "rep", msg: "Escolha o representante." }, 400);
  if (para !== "representante" && !(await c.env.DB.prepare("SELECT 1 AS x FROM clientes WHERE id=?").bind(cli).first())) return c.json({ error: "cliente", msg: "Escolha o cliente." }, 400);
  const validade = String(b.validade || "").trim() || null;
  if (validade && (!/^\d{4}-\d{2}-\d{2}$/.test(validade) || Number.isNaN(Date.parse(validade)))) return c.json({ error: "validade", msg: "Data de validade inválida." }, 400);
  const motivo = String(b.motivo || "").trim().slice(0, 200);
  // exclusivo / private label tem dono: não entra em liberação (usa "clientes autorizados" do produto)
  const dono = new Set([
    ...(await todos<{ ref: string }>(c.env, "SELECT ref FROM produto_visibilidade WHERE visibilidade IN ('exclusivo','private_label')")),
    ...(await todos<{ ref: string }>(c.env, "SELECT ref FROM erp_produtos WHERE " + SQL_EXCLUSIVO_AUTO)),
  ].map((r) => String(r.ref).trim().toLowerCase()));
  const agr = await carregarAgrupa(c.env);
  const refs = await refsDoCadastro(c.env);
  for (const k of chaves) {
    const doItem = alvo === "codigo" ? refs.filter((r) => r.toLowerCase() === k) : refs.filter((r) => chaveModelo(agr, r) === k);
    if (!doItem.length) return c.json({ error: "produto", msg: "Não achei o produto " + k.toUpperCase() + " no cadastro." }, 404);
    if (doItem.some((r) => refOculta(dono, r))) return c.json({ error: "tem_dono", msg: "O produto " + k.toUpperCase() + " é exclusivo / private label: use “Clientes autorizados” na ficha do produto." }, 409);
  }
  const quem = quemE(g.u);
  await lotes(c.env, chaves.map((k) => c.env.DB.prepare("INSERT INTO catalogo_liberacao (id, alvo, chave, para, rep_id, cliente_id, modo, validade, motivo, criado_em, criado_por) VALUES (?,?,?,?,?,?,?,?,?,datetime('now'),?)")
    .bind(crypto.randomUUID(), alvo, k, para, rep || null, cli || null, modo, validade, motivo || null, quem)));
  await registrarHistorico(c.env, g.u, "visibilidade", chaves.slice(0, 8).join(", "), "Liberação especial (" + alvo + ")", "sem liberação", `para ${para} ${rep || cli} · ${modo}${validade ? " até " + validade : ""}`);
  return c.json({ ok: true, n: chaves.length });
});

gestaoV3.post("/liberacao/revogar", async (c) => {
  const g = await soMaster(c, "catalogo.liberar"); if ("erro" in g) return g.erro;
  const b = await corpo<{ id?: string }>(c);
  const r = await c.env.DB.prepare("UPDATE catalogo_liberacao SET revogado_em=datetime('now'), revogado_por=? WHERE id=? AND revogado_em IS NULL").bind(quemE(g.u), String(b.id || "")).run();
  if (r.meta.changes) await registrarHistorico(c.env, g.u, "visibilidade", String(b.id || ""), "Revogou liberação especial", "valendo", "revogada");
  return r.meta.changes ? c.json({ ok: true }) : c.json({ error: "nao_achei", msg: "Essa liberação já tinha sido revogada." }, 404);
});

// ── VER COMO: o que um representante ou cliente enxerga A MAIS e A MENOS que o público ──
type ProdV = { id?: string; nome?: string; colecao?: string; grupos?: { linhas?: { cod?: string }[] }[] };
const codigosDe = (cat: { produtos: unknown[] }) => new Map((cat.produtos as ProdV[]).flatMap((p) => (p.grupos || []).flatMap((g) => (g.linhas || []).map((l) => [String(l.cod), String(p.nome || p.id)] as [string, string]))));
gestaoV3.get("/ver-como", async (c) => {
  const g = await soMaster(c); if ("erro" in g) return g.erro;
  const tipo = c.req.query("tipo"), id = String(c.req.query("id") || ""), cliente = String(c.req.query("cliente") || "");
  let pessoa: Pessoa;
  if (tipo === "rep") {
    const r = await c.env.DB.prepare("SELECT COALESCE(ve_exclusivos,0) AS v FROM representantes WHERE id=?").bind(id).first<{ v: number }>();
    if (!r) return c.json({ error: "rep", msg: "Escolha o representante." }, 404);
    pessoa = { visao: Number(r.v) === 1 ? "rep_autorizado" : "publico", repId: id };
  } else if (tipo === "cliente") pessoa = { visao: "publico", clienteId: id };
  else return c.json({ error: "tipo" }, 400);
  const publico = codigosDe(await gerarCatalogoSite(c.env, false));
  const dele = codigosDe(await gerarCatalogoSite(c.env, pessoa));
  const compraPara = tipo === "cliente" ? id : cliente;
  const naoCompra = compraPara ? await codigosEscondidos(c.env, pessoa, compraPara) : null;
  const libs = liberacoesDe(await liberacoesValidas(c.env), pessoa);
  const agr = await carregarAgrupa(c.env);
  const aMais = [...dele].filter(([cod]) => !publico.has(cod)).map(([cod, nome]) => ({ cod, nome, compra: naoCompra ? !refOculta(naoCompra, cod) : cobre(libs.filter((l) => l.modo === "comprar"), agr, cod) || !cobre(libs, agr, cod) }));
  const aMenos = [...publico].filter(([cod]) => !dele.has(cod)).map(([cod, nome]) => ({ cod, nome }));
  return c.json({ total: dele.size, publico: publico.size, aMais, aMenos });
});

// ── COMPARATIVO: o que muda para cada tipo de pessoa quando a regra nova é ligada ──
gestaoV3.get("/comparativo", async (c) => {
  const g = await soMaster(c); if ("erro" in g) return g.erro;
  const agoraLigada = await regraNovaLigada(c.env);
  const sit = await carregarSituacao(c.env);
  const reps = await todos<{ nome: string }>(c.env, "SELECT nome FROM representantes WHERE COALESCE(ve_exclusivos,0)=1 AND COALESCE(ativo,1)=1 AND COALESCE(interno,0)=0 ORDER BY nome");
  const donos = await todos<{ modelo: string; nome: string }>(c.env, "SELECT r.modelo, COALESCE(cl.nome,'') AS nome FROM catalogo_restricao_cliente r LEFT JOIN clientes cl ON cl.id=r.cliente_id ORDER BY nome, r.modelo");
  const interno = await todos<{ ref: string }>(c.env, "SELECT ref FROM produto_visibilidade WHERE visibilidade='interno' ORDER BY ref");
  const exclus = await todos<{ ref: string }>(c.env, "SELECT ref FROM produto_visibilidade WHERE visibilidade IN ('exclusivo','private_label') UNION SELECT ref FROM erp_produtos WHERE " + SQL_EXCLUSIVO_AUTO);
  const semDono = (await todos<{ nome: string }>(c.env, "SELECT u.nome FROM usuarios u WHERE COALESCE(u.bloqueado,0)=0 AND EXISTS(SELECT 1 FROM usuario_permissoes p WHERE p.usuario_id=u.id AND p.permissao='catalogo.acesso_integral') ORDER BY u.nome"));
  return c.json({
    ligada: agoraLigada,
    foraDeLinha: [...sit].filter(([, s]) => s.linha === "fora_de_linha").map(([k]) => k),
    linhas: [
      { quem: "Representantes que veem exclusivos", pessoas: reps.map((r) => r.nome), muda: "deixam de ver os produtos de uso interno", itens: interno.map((r) => r.ref) },
      { quem: "Clientes autorizados em exclusivos", pessoas: [...new Set(donos.map((d) => d.nome))], muda: "passam a ver o próprio produto no catálogo", itens: donos.map((d) => d.modelo) },
      { quem: "Equipe sem acesso integral", pessoas: [], muda: "deixa de ver exclusivos e private label no Catálogo Interno", itens: exclus.map((r) => r.ref) },
      { quem: "Equipe com acesso integral", pessoas: semDono.map((r) => r.nome), muda: "continua vendo tudo", itens: [] },
    ],
  });
});
