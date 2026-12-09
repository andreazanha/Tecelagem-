import { Hono } from "hono";
import type { Env } from "../index";
import { usuarioLogado } from "../sessao";

// Estoque das etiquetas de colar (por produto + tamanho + cor).
export const etiquetas = new Hono<{ Bindings: Env }>();

// Saldos de um produto.
etiquetas.get("/", async (c) => {
  const produto = (c.req.query("produto") || "").trim();
  if (!produto) return c.json([]);
  const { results } = await c.env.DB.prepare(
    "SELECT tamanho, cor, saldo, minimo FROM etiqueta_estoque WHERE produto = ?"
  ).bind(produto).all();
  return c.json(results);
});

// Entrada (recebido da gráfica): soma no saldo, criando a linha se não existir.
etiquetas.post("/entrada", async (c) => {
  const b = (await c.req.json<{ produto?: string; itens?: { tamanho?: string; cor?: string; quantidade?: number }[] }>().catch(() => ({}))) as { produto?: string; itens?: { tamanho?: string; cor?: string; quantidade?: number }[] };
  const produto = (b.produto || "").trim();
  if (!produto) return c.json({ error: "produto é obrigatório" }, 400);
  const stmts = [];
  let n = 0;
  for (const it of b.itens || []) {
    const tam = (it.tamanho || "").trim();
    const cor = (it.cor || "").trim();
    const q = Number(it.quantidade);
    if (!tam || !cor || !q || isNaN(q) || q <= 0) continue;
    stmts.push(c.env.DB.prepare(
      `INSERT INTO etiqueta_estoque (produto, tamanho, cor, saldo) VALUES (?, ?, ?, ?)
       ON CONFLICT(produto, tamanho, cor) DO UPDATE SET saldo = saldo + excluded.saldo`
    ).bind(produto, tam, cor, q));
    n++;
  }
  if (stmts.length) await c.env.DB.batch(stmts);
  return c.json({ ok: true, itens: n });
});

// Ajuste manual: DEFINE o saldo (e o mínimo) de uma combinação.
etiquetas.post("/ajuste", async (c) => {
  const b = (await c.req.json<{ produto?: string; tamanho?: string; cor?: string; saldo?: number; minimo?: number }>().catch(() => ({}))) as { produto?: string; tamanho?: string; cor?: string; saldo?: number; minimo?: number };
  const produto = (b.produto || "").trim(), tam = (b.tamanho || "").trim(), cor = (b.cor || "").trim();
  if (!produto || !tam || !cor) return c.json({ error: "produto, tamanho e cor são obrigatórios" }, 400);
  const saldo = Math.max(0, Number(b.saldo) || 0);
  const minimo = Math.max(0, Number(b.minimo) || 0);
  await c.env.DB.prepare(
    `INSERT INTO etiqueta_estoque (produto, tamanho, cor, saldo, minimo) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(produto, tamanho, cor) DO UPDATE SET saldo = excluded.saldo, minimo = excluded.minimo`
  ).bind(produto, tam, cor, saldo, minimo).run();
  return c.json({ ok: true });
});

// ── Modelos de etiqueta (config da folha) salvos no servidor ─────────────────
// Sincronizam entre computadores. Chave = nome; salvar com o mesmo nome
// sobrescreve. cfg é o JSON da configuração da etiqueta.
etiquetas.get("/presets", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT nome, cfg FROM etiqueta_presets ORDER BY nome").all();
  const out = (results as { nome: string; cfg: string }[]).map((r) => {
    let cfg: unknown = null;
    try { cfg = JSON.parse(r.cfg); } catch { cfg = null; }
    return { nome: r.nome, cfg };
  }).filter((r) => r.cfg != null);
  return c.json(out);
});

etiquetas.post("/presets", async (c) => {
  const b = (await c.req.json<{ nome?: string; cfg?: unknown }>().catch(() => ({}))) as { nome?: string; cfg?: unknown };
  const nome = (b.nome || "").trim();
  if (!nome || b.cfg == null) return c.json({ error: "nome e cfg são obrigatórios" }, 400);
  await c.env.DB.prepare(
    `INSERT INTO etiqueta_presets (nome, cfg, atualizado_em) VALUES (?, ?, ?)
     ON CONFLICT(nome) DO UPDATE SET cfg = excluded.cfg, atualizado_em = excluded.atualizado_em`
  ).bind(nome, JSON.stringify(b.cfg), Date.now()).run();
  return c.json({ ok: true, nome });
});

etiquetas.delete("/presets/:nome", async (c) => {
  await c.env.DB.prepare("DELETE FROM etiqueta_presets WHERE nome = ?").bind(c.req.param("nome")).run();
  return c.json({ ok: true });
});


// ── ETIQUETA DE COMPOSIÇÃO (costurar na peça): marcas/logotipos + modelo de linhas ─────────────────────────
// Big Tricot é fixa (web/public/logo-bigtricot.png); as marcas de clientes (private label) ficam em etiqueta_marca
// com o logo ORIGINAL no R2. Só admin cadastra/troca. O preto-e-branco da térmica é feito no navegador (limiar).
const soDig = (x: unknown) => String(x ?? "").replace(/\D/g, "");
const ehAdmin = async (c: { env: Env; req: unknown }) => { const u = await usuarioLogado(c.env, c as never); return !!u?.admin; };

etiquetas.get("/marcas", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT id, nome, cliente_doc, cliente_nome, logo_key, limiar, fornecedor_razao, fornecedor_cnpj FROM etiqueta_marca ORDER BY nome").all<{ id: string; nome: string; cliente_doc: string | null; cliente_nome: string | null; logo_key: string | null; limiar: number; fornecedor_razao: string | null; fornecedor_cnpj: string | null }>();
  return c.json([
    { id: "bigtricot", nome: "Big Tricot", padrao: true, cliente_doc: null, cliente_nome: null, logo: "/logo-bigtricot.png", limiar: 140, fornecedor_razao: null, fornecedor_cnpj: null },
    ...(results || []).map((m) => ({ id: m.id, nome: m.nome, padrao: false, cliente_doc: m.cliente_doc, cliente_nome: m.cliente_nome, logo: m.logo_key ? "/api/etiquetas/marcas/" + m.id + "/logo" : null, limiar: Number(m.limiar) || 140, fornecedor_razao: m.fornecedor_razao, fornecedor_cnpj: m.fornecedor_cnpj })),
  ]);
});

etiquetas.get("/marcas/:id/logo", async (c) => {
  const r = await c.env.DB.prepare("SELECT logo_key FROM etiqueta_marca WHERE id=?").bind(c.req.param("id")).first<{ logo_key: string | null }>();
  if (!r?.logo_key) return c.notFound();
  const obj = await c.env.BUCKET.get(r.logo_key);
  if (!obj) return c.notFound();
  return new Response(obj.body, { headers: { "Content-Type": obj.httpMetadata?.contentType || "image/png", "Cache-Control": "private, max-age=300" } });
});

// Cadastra ou troca uma marca (multipart: nome, cliente_doc?, cliente_nome?, limiar?, id? para trocar, file? imagem).
etiquetas.post("/marcas", async (c) => {
  if (!(await ehAdmin(c))) return c.json({ error: "so_admin", msg: "Só o administrador cadastra marcas." }, 403);
  const form = await c.req.formData().catch(() => null);
  if (!form) return c.json({ error: "form_invalido" }, 400);
  const nome = String(form.get("nome") || "").trim().slice(0, 60);
  if (!nome) return c.json({ error: "nome_obrigatorio", msg: "Dê um nome à marca." }, 400);
  const idIn = String(form.get("id") || "").trim();
  if (idIn === "bigtricot") return c.json({ error: "fixa", msg: "A marca Big Tricot é fixa." }, 400);
  const doc = soDig(form.get("cliente_doc")).slice(0, 14) || null;
  const cli = String(form.get("cliente_nome") || "").trim().slice(0, 120) || null;
  const frz = String(form.get("fornecedor_razao") || "").trim().slice(0, 120) || null;
  const fcn = soDig(form.get("fornecedor_cnpj")).slice(0, 14) || null;
  const lim = Math.min(250, Math.max(30, Math.round(Number(form.get("limiar")) || 140)));
  const file = form.get("file") as unknown as { size: number; type: string; arrayBuffer: () => Promise<ArrayBuffer> } | null;
  const antes = idIn ? await c.env.DB.prepare("SELECT logo_key FROM etiqueta_marca WHERE id=?").bind(idIn).first<{ logo_key: string | null }>() : null;
  if (idIn && !antes) return c.json({ error: "nao_encontrada" }, 404);
  let key = antes?.logo_key || null;
  if (file && typeof file.arrayBuffer === "function" && file.size > 0) {
    if (file.size > 5 * 1024 * 1024) return c.json({ error: "arquivo_grande", msg: "Logo de até 5 MB." }, 413);
    const ct = file.type || "image/png";
    if (!/^image\/(png|jpe?g|webp)$/i.test(ct)) return c.json({ error: "so_imagem", msg: "Use PNG, JPG ou WebP." }, 400);
    const ext = ct.includes("png") ? "png" : ct.includes("webp") ? "webp" : "jpg";
    key = "etiqueta-marca/" + crypto.randomUUID() + "." + ext;
    await c.env.BUCKET.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: ct } });
    if (antes?.logo_key) await c.env.BUCKET.delete(antes.logo_key).catch(() => null);
  }
  const u = await usuarioLogado(c.env, c as never);
  const id = idIn || crypto.randomUUID();
  await c.env.DB.prepare(
    "INSERT INTO etiqueta_marca (id, nome, cliente_doc, cliente_nome, logo_key, limiar, fornecedor_razao, fornecedor_cnpj, criado_por) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET nome=excluded.nome, cliente_doc=excluded.cliente_doc, cliente_nome=excluded.cliente_nome, logo_key=excluded.logo_key, limiar=excluded.limiar, fornecedor_razao=excluded.fornecedor_razao, fornecedor_cnpj=excluded.fornecedor_cnpj"
  ).bind(id, nome, doc, cli, key, lim, frz, fcn, u?.nome || null).run();
  return c.json({ ok: true, id });
});

etiquetas.delete("/marcas/:id", async (c) => {
  if (!(await ehAdmin(c))) return c.json({ error: "so_admin" }, 403);
  const id = c.req.param("id");
  if (id === "bigtricot") return c.json({ error: "fixa", msg: "A marca Big Tricot é fixa." }, 400);
  const r = await c.env.DB.prepare("SELECT logo_key FROM etiqueta_marca WHERE id=?").bind(id).first<{ logo_key: string | null }>();
  if (r?.logo_key) await c.env.BUCKET.delete(r.logo_key).catch(() => null);
  await c.env.DB.prepare("DELETE FROM etiqueta_marca WHERE id=?").bind(id).run();
  return c.json({ ok: true });
});

// Modelo da etiqueta de composição (costurar na peça, DOBRADA em duas faces): o que imprime, em qual face, símbolos de
// conservação (NM ISO 3758), fornecedor, origem, medida livre em mm, dobra e margem de costura. Só admin grava.
// NADA é inventado: fornecedor, cuidados e medida começam vazios/zerados e o que está vazio simplesmente não imprime.
const BLOCOS = ["logo", "produzido", "razao", "cnpj", "composicao", "tamanho", "simbolos", "origem", "cuidados"] as const;
const SIMBOLOS: Record<string, string[]> = {
  lavagem: ["", "nao", "mao", "m30", "m40", "m60", "d30", "dd30"],
  alvejamento: ["", "nao", "sim", "nao_cloro"],
  secagem: ["", "nao", "nao_tambor", "tambor_baixa", "tambor", "varal", "plano"],
  secagem2: ["", "nao", "nao_tambor", "tambor_baixa", "tambor", "varal", "plano"],
  passadoria: ["", "nao", "baixa", "media", "alta"],
  profissional: ["", "nao", "P", "F"],
};
// Padrão = etiqueta atual da Big (foto). Cada bloco: ligado, face (quando as faces são diferentes), alinhamento, tamanho da letra
// (0 = automático, reduz para caber), negrito, caixa, espaços antes/depois (mm), texto/rótulo, formato do tamanho e largura do logo (%).
const PADRAO_BLOCO: Record<string, Record<string, unknown>> = {
  logo: { on: true, face: "externa", align: "c", fs: 0, neg: false, caixa: "normal", antes: 0, depois: 0, texto: "", fmt: "tamanho", larg: 55 },
  produzido: { on: true, face: "externa", align: "c", fs: 0, neg: true, caixa: "alta", antes: 0, depois: 0, texto: "PRODUZIDO POR:", fmt: "tamanho", larg: 55 },
  razao: { on: true, face: "externa", align: "c", fs: 0, neg: false, caixa: "normal", antes: 0, depois: 0, texto: "", fmt: "tamanho", larg: 55 },
  cnpj: { on: true, face: "externa", align: "c", fs: 0, neg: false, caixa: "normal", antes: 0, depois: 0, texto: "CNPJ:", fmt: "tamanho", larg: 55 },
  composicao: { on: true, face: "externa", align: "c", fs: 0, neg: true, caixa: "alta", antes: 0, depois: 0, texto: "", fmt: "tamanho", larg: 55 },
  tamanho: { on: true, face: "interna", align: "c", fs: 0, neg: true, caixa: "alta", antes: 0, depois: 0, texto: "", fmt: "tamanho", larg: 55 },
  simbolos: { on: true, face: "interna", align: "c", fs: 0, neg: false, caixa: "normal", antes: 0, depois: 0, texto: "", fmt: "tamanho", larg: 55 },
  origem: { on: true, face: "interna", align: "c", fs: 0, neg: false, caixa: "alta", antes: 0, depois: 0, texto: "Feito no Brasil", fmt: "tamanho", larg: 55 },
  cuidados: { on: false, face: "interna", align: "c", fs: 0, neg: false, caixa: "normal", antes: 0, depois: 0, texto: "", fmt: "tamanho", larg: 55 },
};
const LEGADO: Record<string, string> = { logo: "marca", produzido: "fornecedor", razao: "fornecedor", cnpj: "fornecedor", composicao: "composicao", tamanho: "modelo", simbolos: "simbolos", origem: "origem", cuidados: "cuidados" };
const num = (x: unknown, mn: number, mx: number, d: number) => { const n = Number(x); return Number.isFinite(n) ? Math.min(mx, Math.max(mn, n)) : d; };
function modeloLimpo(b: Record<string, unknown>) {
  const f = (b.faces || {}) as Record<string, unknown>, sm = (b.simbolos || {}) as Record<string, unknown>, l = (b.linhas || {}) as Record<string, unknown>;
  const m = (b.medida || {}) as Record<string, unknown>, fo = (b.fornecedor || {}) as Record<string, unknown>, bl = (b.blocos || {}) as Record<string, Record<string, unknown>>;
  const blocos: Record<string, Record<string, unknown>> = {};
  for (const id of BLOCOS) {
    const d = PADRAO_BLOCO[id], x = bl[id] || {}, lg = LEGADO[id];
    const face = x.face === "externa" || x.face === "interna" ? x.face : (f[lg] === "externa" || f[lg] === "interna" ? f[lg] : d.face);
    let texto = x.texto !== undefined ? String(x.texto) : String(d.texto);
    let fmt = x.fmt === "modelo_tamanho" ? "modelo_tamanho" : (x.fmt === "tamanho" ? "tamanho" : "tamanho");
    // Modelo antigo (sem blocos): aproveita os campos soltos.
    if (!bl[id]) {
      if (id === "produzido" && b.produzidoPor !== undefined) texto = String(b.produzidoPor);
      if (id === "origem" && b.origem !== undefined) texto = String(b.origem);
      if (id === "cuidados" && b.cuidados !== undefined) texto = String(b.cuidados);
      if (id === "tamanho" && b.modeloTexto === "modelo_tamanho") fmt = "modelo_tamanho";
    }
    blocos[id] = {
      on: x.on !== undefined ? x.on !== false : (bl[id] ? d.on : (l[lg] !== undefined ? l[lg] !== false && (id !== "cuidados" || String(texto).trim() !== "") : d.on)),
      face,
      align: ["e", "c", "d"].includes(String(x.align)) ? x.align : "c",
      fs: Number(x.fs) > 0 ? Math.round(num(x.fs, 3, 30, 0) * 10) / 10 : 0,
      neg: x.neg !== undefined ? x.neg === true : d.neg,
      caixa: ["alta", "baixa", "normal"].includes(String(x.caixa)) ? x.caixa : d.caixa,
      antes: Math.round(num(x.antes, 0, 15, 0) * 10) / 10, depois: Math.round(num(x.depois, 0, 15, 0) * 10) / 10,
      texto: texto.slice(0, 600), fmt, larg: Math.round(num(x.larg, 10, 100, 55)),
    };
  }
  const ordemIn = Array.isArray(b.ordem) ? (b.ordem as unknown[]).map(String).filter((k) => (BLOCOS as readonly string[]).includes(k)) : [];
  const ordem = [...new Set([...ordemIn, ...BLOCOS])];
  return {
    blocos, ordem,
    fonte: ["condensada", "normal", "serifa"].includes(String(b.fonte)) ? b.fonte : "condensada",
    espelhar: b.espelhar !== false,
    simbolos: Object.fromEntries(Object.keys(SIMBOLOS).map((g) => [g, SIMBOLOS[g].includes(String(sm[g] ?? "")) ? String(sm[g] ?? "") : ""])),
    fornecedor: { razao: String(fo.razao ?? "").slice(0, 120), cnpj: soDig(fo.cnpj).slice(0, 14) },
    medida: { w: num(m.w, 0, 300, 0), l: num(m.l, 0, 600, 0), modo: m.modo === "fita" ? "fita" : "face" },
    colunas: Math.round(num(b.colunas, 1, 3, 1)),
    orientacao: Number(b.orientacao) === 90 ? 90 : 0,
    dobra: num(b.dobra, 20, 80, 50),
    costura: num(b.costura, 0, 20, 3),
    guia: b.guia === true,
    limiar: Math.round(num(b.limiar, 30, 250, 140)),
  };
}
etiquetas.get("/composicao-modelo", async (c) => {
  const r = await c.env.DB.prepare("SELECT valor FROM config WHERE chave='etq_composicao_modelo'").first<{ valor: string | null }>().catch(() => null);
  let j: Record<string, unknown> = {}; try { j = JSON.parse(r?.valor || "{}"); } catch { /* usa o padrão */ }
  return c.json(modeloLimpo(j));
});
etiquetas.put("/composicao-modelo", async (c) => {
  if (!(await ehAdmin(c))) return c.json({ error: "so_admin", msg: "Só o administrador muda o modelo." }, 403);
  const b = (await c.req.json<Record<string, unknown>>().catch(() => ({}))) as Record<string, unknown>;
  const v = modeloLimpo(b);
  await c.env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES ('etq_composicao_modelo', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')").bind(JSON.stringify(v)).run();
  return c.json({ ok: true, ...v });
});

// ── Modelos do editor visual (documento estruturado: elementos em mm). Leitura para quem imprime; criar/editar/excluir só admin. ──
const FONTES = ["condensada", "normal", "serifa"];
const n2 = (x: unknown, mn: number, mx: number, d: number) => { const n = Number(x); return Number.isFinite(n) ? Math.min(mx, Math.max(mn, Math.round(n * 100) / 100)) : d; };
function docLimpo(b: Record<string, unknown>) {
  const w = n2(b.w, 5, 300, 32), l = n2(b.l, 5, 600, 75);
  const fo = (b.fornecedor || {}) as Record<string, unknown>;
  const dob = (b.dobra || {}) as Record<string, unknown>;
  const els: Record<string, unknown>[] = [];
  const vistos = new Set<string>();
  for (const raw of (Array.isArray(b.elementos) ? b.elementos : []).slice(0, 80)) {
    const x = (raw || {}) as Record<string, unknown>;
    const tipo = ["texto", "logo", "simbolos", "linha"].includes(String(x.tipo)) ? String(x.tipo) : null; if (!tipo) continue;
    let id = String(x.id || "").replace(/[^\w-]/g, "").slice(0, 24) || "e" + els.length; while (vistos.has(id)) id += "x"; vistos.add(id);
    const e: Record<string, unknown> = { id, tipo, x: n2(x.x, -300, 900, 0), y: n2(x.y, -300, 900, 0), w: n2(x.w, 0.2, 900, 10), h: n2(x.h, 0.2, 900, 5), rot: n2(x.rot, -360, 360, 0), trava: x.trava === true, oculto: x.oculto === true };
    if (tipo === "texto") Object.assign(e, { texto: String(x.texto ?? "").slice(0, 2000), fonte: FONTES.includes(String(x.fonte)) ? x.fonte : "condensada", tam: n2(x.tam, 2, 60, 7), neg: x.neg === true, ital: x.ital === true, sub: x.sub === true, align: ["e", "c", "d"].includes(String(x.align)) ? x.align : "c", vert: ["t", "m", "b"].includes(String(x.vert)) ? x.vert : "m", esp: n2(x.esp, -2, 10, 0), alt: n2(x.alt, 0.6, 3, 1.1), caixa: ["alta", "baixa", "normal"].includes(String(x.caixa)) ? x.caixa : "normal" });
    if (tipo === "logo") Object.assign(e, { marca: String(x.marca || "auto").slice(0, 64), align: ["e", "c", "d"].includes(String(x.align)) ? x.align : "c" });
    if (tipo === "simbolos") { const sm = (x.simb || {}) as Record<string, unknown>; e.simb = Object.fromEntries(Object.keys(SIMBOLOS).map((g) => [g, SIMBOLOS[g].includes(String(sm[g] ?? "")) ? String(sm[g] ?? "") : ""])); }
    if (tipo === "linha") e.esp = n2(x.esp, 0.05, 5, 0.25);
    els.push(e);
  }
  return {
    v: 2, w, l, orientacao: Number(b.orientacao) === 90 ? 90 : 0,
    dobra: { on: dob.on !== false, pos: n2(dob.pos, 1, l - 1, l / 2) },
    costura: n2(b.costura, 0, 30, 2), margem: n2(b.margem, 0, 30, 1), colunas: Math.round(n2(b.colunas, 1, 3, 1)), dpi: [203, 300, 600].includes(Number(b.dpi)) ? Number(b.dpi) : 300, guia: b.guia === true,
    fornecedor: { razao: String(fo.razao ?? "").slice(0, 120), cnpj: soDig(fo.cnpj).slice(0, 14) },
    elementos: els,
  };
}
const lerModelo = (r: { id: string; nome: string; padrao: number; cliente_doc: string | null; doc: string; atualizado_em: string }) => { let d: Record<string, unknown> = {}; try { d = JSON.parse(r.doc); } catch { /* vazio */ } return { id: r.id, nome: r.nome, padrao: !!r.padrao, cliente_doc: r.cliente_doc, atualizado_em: r.atualizado_em, doc: docLimpo(d) }; };
etiquetas.get("/modelos", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT id, nome, padrao, cliente_doc, doc, atualizado_em FROM etiqueta_modelo ORDER BY padrao DESC, nome").all<{ id: string; nome: string; padrao: number; cliente_doc: string | null; doc: string; atualizado_em: string }>().catch(() => ({ results: [] as never[] }));
  return c.json((results || []).map(lerModelo));
});
etiquetas.post("/modelos", async (c) => {
  if (!(await ehAdmin(c))) return c.json({ error: "so_admin", msg: "Só o administrador cria ou edita modelos de etiqueta." }, 403);
  const b = (await c.req.json<Record<string, unknown>>().catch(() => ({}))) as Record<string, unknown>;
  const nome = String(b.nome || "").trim().slice(0, 80); if (!nome) return c.json({ error: "nome", msg: "Dê um nome ao modelo." }, 400);
  const doc = JSON.stringify(docLimpo((b.doc || {}) as Record<string, unknown>)); const u = await usuarioLogado(c.env, c as never);
  const cli = soDig(b.cliente_doc as string) || null;
  let id = String(b.id || "");
  const existe = id ? await c.env.DB.prepare("SELECT id FROM etiqueta_modelo WHERE id=?").bind(id).first() : null;
  if (existe) await c.env.DB.prepare("UPDATE etiqueta_modelo SET nome=?, doc=?, cliente_doc=?, atualizado_em=datetime('now'), atualizado_por=? WHERE id=?").bind(nome, doc, cli, u?.nome || null, id).run();
  else {
    id = "m" + crypto.randomUUID().slice(0, 8);
    const tem = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM etiqueta_modelo").first<{ n: number }>();
    await c.env.DB.prepare("INSERT INTO etiqueta_modelo (id, nome, padrao, cliente_doc, doc, atualizado_por) VALUES (?,?,?,?,?,?)").bind(id, nome, tem && tem.n > 0 ? 0 : 1, cli, doc, u?.nome || null).run();
  }
  return c.json({ ok: true, id });
});
etiquetas.post("/modelos/:id/padrao", async (c) => {
  if (!(await ehAdmin(c))) return c.json({ error: "so_admin" }, 403);
  await c.env.DB.batch([c.env.DB.prepare("UPDATE etiqueta_modelo SET padrao=0"), c.env.DB.prepare("UPDATE etiqueta_modelo SET padrao=1 WHERE id=?").bind(c.req.param("id"))]);
  return c.json({ ok: true });
});
etiquetas.post("/modelos/:id/duplicar", async (c) => {
  if (!(await ehAdmin(c))) return c.json({ error: "so_admin" }, 403);
  const r = await c.env.DB.prepare("SELECT nome, doc, cliente_doc FROM etiqueta_modelo WHERE id=?").bind(c.req.param("id")).first<{ nome: string; doc: string; cliente_doc: string | null }>();
  if (!r) return c.json({ error: "nao_achei" }, 404);
  const id = "m" + crypto.randomUUID().slice(0, 8);
  await c.env.DB.prepare("INSERT INTO etiqueta_modelo (id, nome, padrao, cliente_doc, doc) VALUES (?,?,0,?,?)").bind(id, (r.nome + " (cópia)").slice(0, 80), r.cliente_doc, r.doc).run();
  return c.json({ ok: true, id });
});
etiquetas.delete("/modelos/:id", async (c) => {
  if (!(await ehAdmin(c))) return c.json({ error: "so_admin" }, 403);
  const r = await c.env.DB.prepare("SELECT padrao FROM etiqueta_modelo WHERE id=?").bind(c.req.param("id")).first<{ padrao: number }>();
  if (r?.padrao) return c.json({ error: "padrao", msg: "Este é o modelo padrão. Defina outro como padrão antes de excluir." }, 400);
  await c.env.DB.prepare("DELETE FROM etiqueta_modelo WHERE id=?").bind(c.req.param("id")).run();
  return c.json({ ok: true });
});
