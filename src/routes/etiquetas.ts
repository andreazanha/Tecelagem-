import { Hono } from "hono";
import { exigirFuncao } from "../permissoes";
import { movimentarUmaVez, jaExecutada } from "../mov-seguro";
import type { Env } from "../index";
import { usuarioLogado } from "../sessao";
import { carregarComposicoes, formatarComposicao } from "../composicao";
import { fantasiaValida } from "../cliente-razao";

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
  const feita = await jaExecutada(c); if (feita) return feita;
  const b = (await c.req.json<{ produto?: string; itens?: { tamanho?: string; cor?: string; quantidade?: number }[] }>().catch(() => ({}))) as { produto?: string; itens?: { tamanho?: string; cor?: string; quantidade?: number }[] };
  const produto = (b.produto || "").trim();
  if (!produto) return c.json({ error: "produto é obrigatório" }, 400);
  const itens = (b.itens || [])
    .map((it) => ({ tam: (it.tamanho || "").trim(), cor: (it.cor || "").trim(), q: Number(it.quantidade) }))
    .filter((it) => it.tam && it.cor && it.q > 0);
  if (!itens.length) return c.json({ ok: true, itens: 0 });
  const stmts = itens.map((it) => c.env.DB.prepare(
    `INSERT INTO etiqueta_estoque (produto, tamanho, cor, saldo) VALUES (?, ?, ?, ?)
     ON CONFLICT(produto, tamanho, cor) DO UPDATE SET saldo = saldo + excluded.saldo`
  ).bind(produto, it.tam, it.cor, it.q));
  return movimentarUmaVez(c, { produto, itens }, stmts, { ok: true, itens: itens.length });
});

// Ajuste manual: DEFINE o saldo (e o mínimo) de uma combinação.
etiquetas.post("/ajuste", async (c) => {
  const g = await exigirFuncao(c, "estoque.ajuste"); if ("erro" in g) return g.erro;
  const b = (await c.req.json<{ produto?: string; tamanho?: string; cor?: string; saldo?: number; minimo?: number }>().catch(() => ({}))) as { produto?: string; tamanho?: string; cor?: string; saldo?: number; minimo?: number; motivo?: string };
  const produto = (b.produto || "").trim(), tam = (b.tamanho || "").trim(), cor = (b.cor || "").trim();
  if (!produto || !tam || !cor) return c.json({ error: "produto, tamanho e cor são obrigatórios" }, 400);
  const saldo = Math.max(0, Number(b.saldo) || 0);
  const minimo = Math.max(0, Number(b.minimo) || 0);
  const motivo = String(b.motivo || "").trim();
  if (!motivo) return c.json({ error: "motivo_obrigatorio", msg: "Escreva o motivo do ajuste." }, 400);
  const antes = await c.env.DB.prepare("SELECT saldo FROM etiqueta_estoque WHERE produto=? AND tamanho=? AND cor=?").bind(produto, tam, cor).first<{ saldo: number }>();
  await c.env.DB.batch([c.env.DB.prepare(
    "INSERT INTO material_mov (id, material_id, tipo, quantidade, motivo, fonte, usuario_id, usuario_nome) VALUES (?, ?, 'ajuste', ?, ?, 'etiqueta', ?, ?)"
  ).bind(crypto.randomUUID(), [produto, tam, cor].join(" · "), saldo - (Number(antes?.saldo) || 0), motivo, g.u.id, g.u.nome), c.env.DB.prepare(
    `INSERT INTO etiqueta_estoque (produto, tamanho, cor, saldo, minimo) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(produto, tamanho, cor) DO UPDATE SET saldo = excluded.saldo, minimo = excluded.minimo`
  ).bind(produto, tam, cor, saldo, minimo)]);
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

const corteLimpo = (x: unknown) => { let j: Record<string, unknown> = {}; try { j = (typeof x === "string" ? JSON.parse(x) : x) as Record<string, unknown> || {}; } catch { /* sem corte */ } const f = (v: unknown) => Math.min(45, Math.max(0, Math.round((Number(v) || 0) * 10) / 10)); const o = { t: f(j.t), r: f(j.r), b: f(j.b), l: f(j.l) }; return o.t || o.r || o.b || o.l ? o : null; };
etiquetas.get("/marcas", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT id, nome, cliente_doc, cliente_nome, logo_key, limiar, fornecedor_razao, fornecedor_cnpj, corte, contraste, logo_nome FROM etiqueta_marca ORDER BY nome").all<{ id: string; nome: string; cliente_doc: string | null; cliente_nome: string | null; logo_key: string | null; limiar: number; fornecedor_razao: string | null; fornecedor_cnpj: string | null; corte: string | null; contraste: number | null; logo_nome: string | null }>();
  return c.json([
    { id: "bigtricot", nome: "Big Tricot", padrao: true, cliente_doc: null, cliente_nome: null, logo: "/logo-bigtricot.png", limiar: 140, fornecedor_razao: null, fornecedor_cnpj: null, corte: null, contraste: 0, logo_nome: null },
    ...(results || []).map((m) => ({ id: m.id, nome: m.nome, padrao: false, cliente_doc: m.cliente_doc, cliente_nome: m.cliente_nome, logo: m.logo_key ? "/api/etiquetas/marcas/" + m.id + "/logo" : null, limiar: Number(m.limiar) || 140, fornecedor_razao: m.fornecedor_razao, fornecedor_cnpj: m.fornecedor_cnpj, corte: corteLimpo(m.corte), contraste: Number(m.contraste) || 0, logo_nome: m.logo_nome })),
  ]);
});

etiquetas.get("/marcas/:id/logo", async (c) => {
  const r = await c.env.DB.prepare("SELECT logo_key FROM etiqueta_marca WHERE id=?").bind(c.req.param("id")).first<{ logo_key: string | null }>();
  if (!r?.logo_key) return c.notFound();
  const obj = await c.env.BUCKET.get(r.logo_key);
  if (!obj) return c.notFound();
  return new Response(obj.body, { headers: { "Content-Type": obj.httpMetadata?.contentType || "image/png", "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox" } });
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
  const cortePost = form.get("corte") ? JSON.stringify(corteLimpo(String(form.get("corte")))) : null;
  const contr = Math.min(100, Math.max(-100, Math.round(Number(form.get("contraste")) || 0)));
  const file = form.get("file") as unknown as { size: number; type: string; arrayBuffer: () => Promise<ArrayBuffer> } | null;
  const antes = idIn ? await c.env.DB.prepare("SELECT logo_key, logo_nome FROM etiqueta_marca WHERE id=?").bind(idIn).first<{ logo_key: string | null; logo_nome: string | null }>() : null;
  if (idIn && !antes) return c.json({ error: "nao_encontrada" }, 404);
  let key = antes?.logo_key || null; let nomeArq = antes?.logo_nome || null;
  if (file && typeof file.arrayBuffer === "function" && file.size > 0) {
    if (file.size > 5 * 1024 * 1024) return c.json({ error: "arquivo_grande", msg: "Logo de até 5 MB." }, 413);
    const ct = file.type || "image/png";
    if (!/^image\/(png|jpe?g|webp|svg\+xml)$/i.test(ct)) return c.json({ error: "so_imagem", msg: "Use PNG, JPG, WebP ou SVG." }, 400);
    const ext = ct.includes("png") ? "png" : ct.includes("webp") ? "webp" : ct.includes("svg") ? "svg" : "jpg";
    nomeArq = String((file as unknown as { name?: string }).name || "").slice(0, 120) || nomeArq;
    key = "etiqueta-marca/" + crypto.randomUUID() + "." + ext;
    await c.env.BUCKET.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: ct } });
    if (antes?.logo_key) await c.env.BUCKET.delete(antes.logo_key).catch(() => null);
  }
  const u = await usuarioLogado(c.env, c as never);
  const id = idIn || crypto.randomUUID();
  await c.env.DB.prepare(
    "INSERT INTO etiqueta_marca (id, nome, cliente_doc, cliente_nome, logo_key, limiar, fornecedor_razao, fornecedor_cnpj, criado_por, corte, contraste, logo_nome) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET corte=excluded.corte, contraste=excluded.contraste, logo_nome=excluded.logo_nome, nome=excluded.nome, cliente_doc=excluded.cliente_doc, cliente_nome=excluded.cliente_nome, logo_key=excluded.logo_key, limiar=excluded.limiar, fornecedor_razao=excluded.fornecedor_razao, fornecedor_cnpj=excluded.fornecedor_cnpj"
  ).bind(id, nome, doc, cli, key, lim, frz, fcn, u?.nome || null, cortePost === null ? null : cortePost, contr, nomeArq).run();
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
    const tipo = ["texto", "logo", "simbolos", "simbolo", "linha", "forma", "barras", "qr"].includes(String(x.tipo)) ? String(x.tipo) : null; if (!tipo) continue;
    let id = String(x.id || "").replace(/[^\w-]/g, "").slice(0, 24) || "e" + els.length; while (vistos.has(id)) id += "x"; vistos.add(id);
    const e: Record<string, unknown> = { id, tipo, x: n2(x.x, -300, 900, 0), y: n2(x.y, -300, 900, 0), w: n2(x.w, 0.2, 900, 10), h: n2(x.h, 0.2, 900, 5), rot: n2(x.rot, -360, 360, 0), trava: x.trava === true, oculto: x.oculto === true, flipH: x.flipH === true, flipV: x.flipV === true };
    const gr = String(x.grupo || "").replace(/[^\w-]/g, "").slice(0, 12); if (gr) e.grupo = gr;
    if (tipo === "texto") Object.assign(e, { texto: String(x.texto ?? "").slice(0, 2000), fonte: FONTES.includes(String(x.fonte)) ? x.fonte : "condensada", tam: n2(x.tam, 2, 60, 7), neg: x.neg === true, ital: x.ital === true, sub: x.sub === true, align: ["e", "c", "d"].includes(String(x.align)) ? x.align : "c", vert: ["t", "m", "b"].includes(String(x.vert)) ? x.vert : "m", esp: n2(x.esp, -2, 10, 0), alt: n2(x.alt, 0.6, 3, 1.1), caixa: ["alta", "baixa", "normal"].includes(String(x.caixa)) ? x.caixa : "normal" });
    if (tipo === "logo") Object.assign(e, { marca: String(x.marca || "auto").slice(0, 64), align: ["e", "c", "d"].includes(String(x.align)) ? x.align : "c" });
    if (tipo === "simbolos") { const sm = (x.simb || {}) as Record<string, unknown>; e.simb = Object.fromEntries(Object.keys(SIMBOLOS).map((g) => [g, SIMBOLOS[g].includes(String(sm[g] ?? "")) ? String(sm[g] ?? "") : ""])); }
    if (tipo === "linha") e.esp = n2(x.esp, 0.05, 5, 0.25);
    if (tipo === "simbolo") { const g = String(x.sgrupo || ""); e.sgrupo = g in SIMBOLOS ? g : "lavagem"; e.sopcao = SIMBOLOS[e.sgrupo as string].includes(String(x.sopcao ?? "")) ? String(x.sopcao) : ""; }
    if (tipo === "forma") Object.assign(e, { forma: x.forma === "elipse" ? "elipse" : "ret", borda: n2(x.borda, 0.05, 5, 0.25), cheio: x.cheio === true });
    if (tipo === "barras" || tipo === "qr") e.dado = String(x.dado ?? "").slice(0, 300);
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
const lerModelo = (r: { id: string; nome: string; padrao: number; cliente_doc: string | null; categoria?: string | null; doc: string; atualizado_em: string }) => { let d: Record<string, unknown> = {}; try { d = JSON.parse(r.doc); } catch { /* vazio */ } return { id: r.id, nome: r.nome, padrao: !!r.padrao, cliente_doc: r.cliente_doc, categoria: r.categoria || null, atualizado_em: r.atualizado_em, doc: docLimpo(d) }; };
etiquetas.get("/modelos", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT id, nome, padrao, cliente_doc, categoria, doc, atualizado_em FROM etiqueta_modelo ORDER BY padrao DESC, nome").all<{ id: string; nome: string; padrao: number; cliente_doc: string | null; categoria: string | null; doc: string; atualizado_em: string }>().catch(() => ({ results: [] as never[] }));
  return c.json((results || []).map(lerModelo));
});
etiquetas.post("/modelos", async (c) => {
  if (!(await ehAdmin(c))) return c.json({ error: "so_admin", msg: "Só o administrador cria ou edita modelos de etiqueta." }, 403);
  const b = (await c.req.json<Record<string, unknown>>().catch(() => ({}))) as Record<string, unknown>;
  const nome = String(b.nome || "").trim().slice(0, 80); if (!nome) return c.json({ error: "nome", msg: "Dê um nome ao modelo." }, 400);
  const doc = JSON.stringify(docLimpo((b.doc || {}) as Record<string, unknown>)); const u = await usuarioLogado(c.env, c as never);
  const cli = soDig(b.cliente_doc as string) || null; const cat = String(b.categoria || "").trim().slice(0, 60) || null;
  let id = String(b.id || "");
  const existe = id ? await c.env.DB.prepare("SELECT id, padrao FROM etiqueta_modelo WHERE id=?").bind(id).first<{ id: string; padrao: number }>() : null;
  if (existe?.padrao && cli) return c.json({ error: "padrao_com_cliente", msg: "O modelo padrão vale para todos os clientes: não dá para vincular a um cliente. Duplique o modelo e vincule a cópia." }, 400);
  if (existe) await c.env.DB.prepare("UPDATE etiqueta_modelo SET nome=?, doc=?, cliente_doc=?, categoria=?, atualizado_em=datetime('now'), atualizado_por=? WHERE id=?").bind(nome, doc, cli, cat, u?.nome || null, id).run();
  else {
    id = "m" + crypto.randomUUID().slice(0, 8);
    const tem = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM etiqueta_modelo").first<{ n: number }>();
    await c.env.DB.prepare("INSERT INTO etiqueta_modelo (id, nome, padrao, cliente_doc, categoria, doc, atualizado_por) VALUES (?,?,?,?,?,?,?)").bind(id, nome, tem && tem.n > 0 ? 0 : 1, cli, cat, doc, u?.nome || null).run();
  }
  // Versão anterior: guarda um retrato a cada gravação (as 25 últimas por modelo)
  await c.env.DB.prepare("INSERT INTO etiqueta_modelo_versao (modelo_id, nome, doc, criado_por) VALUES (?,?,?,?)").bind(id, nome, doc, u?.nome || null).run().catch(() => null);
  await c.env.DB.prepare("DELETE FROM etiqueta_modelo_versao WHERE modelo_id=? AND id NOT IN (SELECT id FROM etiqueta_modelo_versao WHERE modelo_id=? ORDER BY id DESC LIMIT 25)").bind(id, id).run().catch(() => null);
  return c.json({ ok: true, id });
});
etiquetas.post("/modelos/:id/padrao", async (c) => {
  if (!(await ehAdmin(c))) return c.json({ error: "so_admin" }, 403);
  const vinc = await c.env.DB.prepare("SELECT cliente_doc FROM etiqueta_modelo WHERE id=?").bind(c.req.param("id")).first<{ cliente_doc: string | null }>();
  if (vinc?.cliente_doc) return c.json({ error: "modelo_de_cliente", msg: "Um modelo vinculado a cliente não pode ser o padrão." }, 400);
  await c.env.DB.batch([c.env.DB.prepare("UPDATE etiqueta_modelo SET padrao=0"), c.env.DB.prepare("UPDATE etiqueta_modelo SET padrao=1 WHERE id=?").bind(c.req.param("id"))]);
  return c.json({ ok: true });
});
etiquetas.post("/modelos/:id/duplicar", async (c) => {
  if (!(await ehAdmin(c))) return c.json({ error: "so_admin" }, 403);
  const r = await c.env.DB.prepare("SELECT nome, doc, categoria FROM etiqueta_modelo WHERE id=?").bind(c.req.param("id")).first<{ nome: string; doc: string; categoria: string | null }>();
  if (!r) return c.json({ error: "nao_achei" }, 404);
  const id = "m" + crypto.randomUUID().slice(0, 8);
  await c.env.DB.prepare("INSERT INTO etiqueta_modelo (id, nome, padrao, cliente_doc, categoria, doc) VALUES (?,?,0,NULL,?,?)").bind(id, (r.nome + " (cópia)").slice(0, 80), r.categoria, r.doc).run();
  return c.json({ ok: true, id });
});
etiquetas.delete("/modelos/:id", async (c) => {
  if (!(await ehAdmin(c))) return c.json({ error: "so_admin" }, 403);
  const r = await c.env.DB.prepare("SELECT padrao FROM etiqueta_modelo WHERE id=?").bind(c.req.param("id")).first<{ padrao: number }>();
  if (r?.padrao) return c.json({ error: "padrao", msg: "Este é o modelo padrão. Defina outro como padrão antes de excluir." }, 400);
  await c.env.DB.prepare("DELETE FROM etiqueta_modelo WHERE id=?").bind(c.req.param("id")).run();
  return c.json({ ok: true });
});

etiquetas.get("/modelos/:id/versoes", async (c) => {
  if (!(await ehAdmin(c))) return c.json({ error: "so_admin" }, 403);
  const { results } = await c.env.DB.prepare("SELECT id, nome, doc, criado_em, criado_por FROM etiqueta_modelo_versao WHERE modelo_id=? ORDER BY id DESC").bind(c.req.param("id")).all<{ id: number; nome: string | null; doc: string; criado_em: string; criado_por: string | null }>().catch(() => ({ results: [] as never[] }));
  return c.json((results || []).map((r) => { let d: Record<string, unknown> = {}; try { d = JSON.parse(r.doc); } catch { /* vazio */ } return { id: r.id, nome: r.nome, criado_em: r.criado_em, criado_por: r.criado_por, doc: docLimpo(d) }; }));
});
// Medidas do cadastro do Syntech (erp_produtos.tamanhos: código do tamanho → medida, ex.: 8K → 50X50). Só leitura.
async function medidasDoCadastro(env: Env, refs: string[]): Promise<Record<string, Record<string, string>>> {
  const out: Record<string, Record<string, string>> = {};
  const lista = [...new Set(refs.map((x) => x.trim().toUpperCase()).filter(Boolean))].slice(0, 200);
  if (!lista.length) return out;
  const ph = lista.map(() => "?").join(",");
  const { results } = await env.DB.prepare(`SELECT UPPER(TRIM(ref)) AS ref, tamanhos FROM erp_produtos WHERE UPPER(TRIM(ref)) IN (${ph})`).bind(...lista).all<{ ref: string; tamanhos: string | null }>().catch(() => ({ results: [] as never[] }));
  for (const r of results || []) {
    let t: { medida?: string; tamanho?: string }[] = []; try { t = JSON.parse(r.tamanhos || "[]"); } catch { /* sem tamanhos */ }
    const m: Record<string, string> = {};
    for (const x of t) { const cod = String(x.tamanho || "").trim().toUpperCase(), med = String(x.medida || "").trim(); if (cod && med) m[cod] = med; }
    out[r.ref] = m;
  }
  return out;
}
etiquetas.get("/medidas", async (c) => c.json(await medidasDoCadastro(c.env, (c.req.query("refs") || "").split(","))));
// Receita de kits: cada componente físico do kit (referência, quantidade, tamanho, nome e composição do cadastro do Syntech). Só leitura.
etiquetas.get("/kit-receita", async (c) => {
  const refs = [...new Set((c.req.query("refs") || "").split(",").map((x) => x.trim().toUpperCase()).filter(Boolean))].slice(0, 80);
  if (!refs.length) return c.json({});
  const ph = refs.map(() => "?").join(",");
  const { results } = await c.env.DB.prepare(`SELECT UPPER(TRIM(kit_ref)) AS kit, TRIM(componente_ref) AS comp, quantidade, tamanho FROM erp_kit_receita WHERE UPPER(TRIM(kit_ref)) IN (${ph}) ORDER BY kit_ref, componente_ref`).bind(...refs).all<{ kit: string; comp: string; quantidade: number; tamanho: string | null }>().catch(() => ({ results: [] as never[] }));
  const dados = new Map<string, { nome: string | null; composicao: string | null }>();
  for (const r of await carregarComposicoes(c.env)) dados.set(String(r.ref || "").trim().toUpperCase(), { nome: r.nome || null, composicao: r.composicao });
  const med = await medidasDoCadastro(c.env, (results || []).map((r) => r.comp));
  const out: Record<string, { ref: string; nome: string | null; quantidade: number; tamanho: string | null; medida: string | null; composicao: string | null }[]> = {};
  for (const r of results || []) { const d = dados.get(r.comp.toUpperCase()); (out[r.kit] ||= []).push({ ref: r.comp, nome: d?.nome || null, quantidade: Number(r.quantidade) || 1, tamanho: r.tamanho, medida: med[r.comp.trim().toUpperCase()]?.[String(r.tamanho || "").trim().toUpperCase()] || null, composicao: formatarComposicao(d?.composicao) || null }); }
  return c.json(out);
});

// ── ETIQUETAS POR CLIENTE: qual modelo (e qual composição) sai para cada produto de um cliente. ──
// Produtos do cliente = o que ele já comprou (pedidos) + o que já tem escolha gravada. Só leitura aqui.
etiquetas.get("/cliente-produtos", async (c) => {
  const doc = soDig(c.req.query("doc")); if (doc.length < 11) return c.json({ produtos: [] });
  const { results: comprados } = await c.env.DB.prepare(
    `SELECT i.ref AS ref, SUM(i.qtd) AS q FROM pedido_itens i JOIN pedidos p ON p.id=i.pedido_id JOIN clientes cl ON cl.id=p.cliente_id
      WHERE REPLACE(REPLACE(REPLACE(COALESCE(cl.cnpj,''),'.',''),'/',''),'-','')=? AND COALESCE(i.ref,'')<>'' GROUP BY i.ref ORDER BY q DESC LIMIT 200`
  ).bind(doc).all<{ ref: string; q: number }>().catch(() => ({ results: [] as { ref: string; q: number }[] }));
  const { results: salvos } = await c.env.DB.prepare("SELECT ref, modelo_id, composicao FROM etiqueta_cliente_produto WHERE cliente_doc=?").bind(doc).all<{ ref: string; modelo_id: string | null; composicao: string | null }>().catch(() => ({ results: [] as { ref: string; modelo_id: string | null; composicao: string | null }[] }));
  const refs = [...new Set([...(comprados || []).map((r) => String(r.ref).trim()), ...(salvos || []).map((r) => String(r.ref).trim())])].filter(Boolean);
  const info = new Map<string, { nome: string | null; composicao: string | null }>();
  for (let i = 0; i < refs.length; i += 80) {
    const lote = refs.slice(i, i + 80);
    const { results } = await c.env.DB.prepare(`SELECT ref, nome, composicao FROM erp_produtos WHERE ref IN (${lote.map(() => "?").join(",")})`).bind(...lote).all<{ ref: string; nome: string | null; composicao: string | null }>();
    for (const r of results || []) info.set(String(r.ref).trim(), { nome: r.nome, composicao: r.composicao });
  }
  const sv = new Map((salvos || []).map((r) => [String(r.ref).trim(), r]));
  return c.json({ produtos: refs.map((ref) => ({ ref, nome: info.get(ref)?.nome || null, composicao: info.get(ref)?.composicao || null, modelo_id: sv.get(ref)?.modelo_id || null, composicao_cliente: sv.get(ref)?.composicao || null })) });
});
// Todas as escolhas (a impressão usa para sugerir o modelo e a composição do cliente).
etiquetas.get("/cliente-produtos/todas", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT cliente_doc, ref, modelo_id, composicao FROM etiqueta_cliente_produto").all<{ cliente_doc: string; ref: string; modelo_id: string | null; composicao: string | null }>().catch(() => ({ results: [] as { cliente_doc: string; ref: string; modelo_id: string | null; composicao: string | null }[] }));
  return c.json(results || []);
});
// Grava as escolhas de UM cliente (só admin). Linha sem modelo e sem composição própria é apagada.
etiquetas.put("/cliente-produtos", async (c) => {
  if (!(await ehAdmin(c))) return c.json({ error: "so_admin", msg: "Só o administrador configura as etiquetas dos clientes." }, 403);
  const b = (await c.req.json<{ doc?: string; itens?: { ref?: string; modelo_id?: string | null; composicao?: string | null }[] }>().catch(() => ({}))) as { doc?: string; itens?: { ref?: string; modelo_id?: string | null; composicao?: string | null }[] };
  const doc = soDig(b.doc); if (doc.length < 11) return c.json({ error: "cliente", msg: "Escolha o cliente." }, 400);
  const u = await usuarioLogado(c.env, c as never);
  const ids = new Set(((await c.env.DB.prepare("SELECT id FROM etiqueta_modelo").all<{ id: string }>()).results || []).map((r) => r.id));
  let n = 0;
  for (const it of (b.itens || []).slice(0, 500)) {
    const ref = String(it.ref || "").trim().slice(0, 40); if (!ref) continue;
    const modelo = it.modelo_id && ids.has(String(it.modelo_id)) ? String(it.modelo_id) : null;
    const comp = String(it.composicao || "").trim().slice(0, 160) || null;
    if (!modelo && !comp) { await c.env.DB.prepare("DELETE FROM etiqueta_cliente_produto WHERE cliente_doc=? AND ref=?").bind(doc, ref).run(); continue; }
    await c.env.DB.prepare("INSERT INTO etiqueta_cliente_produto (cliente_doc, ref, modelo_id, composicao, atualizado_por) VALUES (?,?,?,?,?) ON CONFLICT(cliente_doc, ref) DO UPDATE SET modelo_id=excluded.modelo_id, composicao=excluded.composicao, atualizado_em=datetime('now'), atualizado_por=excluded.atualizado_por").bind(doc, ref, modelo, comp, u?.nome || null).run();
    n++;
  }
  return c.json({ ok: true, gravados: n });
});

// Busca de clientes para vincular logo/modelo (nome ou CNPJ). Só leitura.
etiquetas.get("/clientes", async (c) => {
  const q = (c.req.query("q") || "").trim().slice(0, 60);
  if (q.length < 2) return c.json([]);
  const dig = soDig(q);
  const { results } = await c.env.DB.prepare("SELECT id, nome, cnpj, razao_social, fantasia, codigo_erp FROM clientes WHERE nome LIKE ?1 OR razao_social LIKE ?1 OR fantasia LIKE ?1 OR codigo_erp = ?4 OR (?2 <> '' AND REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-','') LIKE ?3) ORDER BY nome LIMIT 30").bind("%" + q + "%", dig, "%" + dig + "%", q).all<{ id: string; nome: string; cnpj: string | null; razao_social: string | null; fantasia: string | null; codigo_erp: string | null }>().catch(() => ({ results: [] as never[] }));
  return c.json((results || []).map((r) => ({ id: r.id, nome: r.nome, doc: soDig(r.cnpj), cliente_razao: (r.razao_social || "").trim(), cliente_fantasia: fantasiaValida(r.fantasia), cliente_cod: r.codigo_erp || "" })));
});
