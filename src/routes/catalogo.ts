import { Hono } from "hono";
import { movimentarUmaVez, jaExecutada } from "../mov-seguro";
import type { Context } from "hono";
import type { Env } from "../index";
import { tipoDe, DEFAULT_PARTE1, norm } from "../classificar";
import { colsBulk } from "./materiais";
import { permissoesDoUsuario, exigirFuncao, exigirFuncaoRigida, exigirAlgumaPagina } from "../permissoes";
import { COOKIE_SESSAO, lerCookie, usuarioLogado } from "../sessao";
import { setCookieSessao, apagarCookieSessao } from "../sessao-cookie";
import { soEquipamentoAtivo, MSG_FORA_DA_FABRICA, equipamentoDe, modosAtivos, origemDe, travado, anotarTentativa, confereCredencial, lerConta, registrar, problemaDoPin, confereNumerica, MSG_TRAVADO, SESSAO_SEM_SINAL_HORAS, type Equipamento } from "../acesso";
import { hashSenha, conferirSenha, ehHash } from "../senha-hash";
import { normTam } from "../servicos-costura";

// Cabeçalhos pra gravar/apagar o cookie de sessão da equipe (HttpOnly; só pra <img>/download).

const BASE_P1 = new Set(DEFAULT_PARTE1.map((n) => norm(n)));

// ── Modelos (definem Parte 1 / Parte 2) ──────────────────────────────────────
export const modelos = new Hono<{ Bindings: Env }>();

modelos.get("/", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT nome, parte, ref, composicao, tassel_peseira, tassel_almofada, etiqueta_colar, pronta_entrega FROM modelos ORDER BY nome"
  ).all();
  return c.json(results);
});

modelos.post("/", async (c) => {
  const b = await c.req.json<{
    nome?: string;
    de?: string; // nome anterior (quando renomeia um modelo já cadastrado)
    parte?: number;
    ref?: string;
    composicao?: string;
    tassel_peseira?: number;
    tassel_almofada?: number;
    etiqueta_colar?: number | boolean; // usa etiqueta de colar (nome·tamanho·cor)
    pronta_entrega?: number | boolean; // modelo é PRONTA ENTREGA (ex.: Manta Lumi), além dos "KIT"
    cores?: string[]; // cores do produto (nomes)
    tamanhos?: { tamanho?: string; peso?: number; tempo?: number }[]; // tamanhos + fio(kg)/peça + tempo
    materiais?: { tamanho?: string; material_id?: string; quantidade?: number; unidade?: string; obs?: string; status?: string; fonte?: string; cor_produto?: string }[]; // ficha de consumo por tamanho
    combinacoes?: { nome?: string; guias?: { guia?: string; cor?: string }[] }[]; // combinações de cores (nome = cor do pedido) + guias
  }>();
  const nome = (b.nome || "").trim();
  if (!nome) return c.json({ error: "nome é obrigatório" }, 400);
  const de = (b.de || "").trim();
  const parte = b.parte === 1 ? 1 : 2;
  const tp = Math.max(0, Math.trunc(Number(b.tassel_peseira) || 0));
  const ta = Math.max(0, Math.trunc(Number(b.tassel_almofada) || 0));
  const ec = b.etiqueta_colar ? 1 : 0; // usa etiqueta de colar
  const pe = b.pronta_entrega ? 1 : 0; // modelo é pronta entrega

  // renomeação: o nome é a chave primária; se mudou, não pode colidir com outro
  if (de && de !== nome) {
    const existe = await c.env.DB.prepare("SELECT nome FROM modelos WHERE nome = ?")
      .bind(nome)
      .first();
    if (existe) return c.json({ error: `Já existe um modelo chamado "${nome}".` }, 409);
  }

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO modelos (nome, parte, ref, composicao, tassel_peseira, tassel_almofada, etiqueta_colar, pronta_entrega)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(nome) DO UPDATE SET
         parte = excluded.parte, ref = excluded.ref, composicao = excluded.composicao,
         tassel_peseira = excluded.tassel_peseira, tassel_almofada = excluded.tassel_almofada,
         etiqueta_colar = excluded.etiqueta_colar, pronta_entrega = excluded.pronta_entrega`
    ).bind(nome, parte, b.ref || null, b.composicao || null, tp, ta, ec, pe),
  ];
  if (de && de !== nome) {
    stmts.push(c.env.DB.prepare("DELETE FROM modelos WHERE nome = ?").bind(de));
    // move as cores/tamanhos do nome antigo para o novo (não perde ao renomear)
    stmts.push(c.env.DB.prepare("UPDATE modelo_cores SET modelo_nome = ? WHERE modelo_nome = ?").bind(nome, de));
    stmts.push(c.env.DB.prepare("UPDATE modelo_tamanhos SET modelo_nome = ? WHERE modelo_nome = ?").bind(nome, de));
    stmts.push(c.env.DB.prepare("UPDATE modelo_materiais SET modelo_nome = ? WHERE modelo_nome = ?").bind(nome, de));
    stmts.push(c.env.DB.prepare("UPDATE modelo_combinacoes SET modelo_nome = ? WHERE modelo_nome = ?").bind(nome, de));
  }
  // Cores do produto (substitui o conjunto quando enviado).
  const coresProd = Array.isArray(b.cores) ? [...new Set(b.cores.map((x) => (x || "").trim()).filter(Boolean))] : [];
  if (Array.isArray(b.cores)) {
    stmts.push(c.env.DB.prepare("DELETE FROM modelo_cores WHERE modelo_nome = ?").bind(nome));
    for (const cor of coresProd)
      stmts.push(c.env.DB.prepare("INSERT INTO modelo_cores (modelo_nome, cor_nome) VALUES (?, ?)").bind(nome, cor));
  }
  // Tassel: se o produto usa tassel (qtd por peça > 0), garante o valor de mão de obra
  // por cor na tabela `tasseis` — R$1,00 por tassel, tamanhos G (peseira) e P (almofada).
  // INSERT OR IGNORE: preenche só o que falta, sem sobrescrever valores já ajustados à mão.
  if ((tp > 0 || ta > 0) && coresProd.length) {
    for (const cor of coresProd)
      for (const tam of ["G", "P"])
        stmts.push(c.env.DB.prepare("INSERT OR IGNORE INTO tasseis (cor, tamanho, valor) VALUES (?, ?, 1)").bind(cor, tam));
  }
  // Tamanhos do produto + fio(kg)/peça + tempo (substitui o conjunto quando enviado).
  if (Array.isArray(b.tamanhos)) {
    stmts.push(c.env.DB.prepare("DELETE FROM modelo_tamanhos WHERE modelo_nome = ?").bind(nome));
    const vistos = new Set<string>();
    for (const t of b.tamanhos) {
      const tam = (t.tamanho || "").trim().toUpperCase();
      if (!tam || vistos.has(tam)) continue;
      vistos.add(tam);
      const peso = t.peso == null || isNaN(Number(t.peso)) ? null : Number(t.peso);
      const tempo = t.tempo == null || isNaN(Number(t.tempo)) ? null : Math.trunc(Number(t.tempo));
      stmts.push(c.env.DB.prepare("INSERT INTO modelo_tamanhos (modelo_nome, tamanho, peso, tempo) VALUES (?, ?, ?, ?)").bind(nome, tam, peso, tempo));
    }
  }
  // Materiais da ficha técnica POR TAMANHO (substitui o conjunto quando enviado).
  if (Array.isArray(b.materiais)) {
    stmts.push(c.env.DB.prepare("DELETE FROM modelo_materiais WHERE modelo_nome = ?").bind(nome));
    const vistos = new Set<string>();
    for (const mt of b.materiais) {
      const tam = (mt.tamanho || "").trim().toUpperCase();
      const mid = (mt.material_id || "").trim();
      if (!tam || !mid) continue;
      const chave = `${tam}::${mid}`;
      if (vistos.has(chave)) continue;
      vistos.add(chave);
      const q = mt.quantidade == null || isNaN(Number(mt.quantidade)) ? null : Number(mt.quantidade);
      const un = (mt.unidade || "").trim() || null;
      const obs = (mt.obs || "").trim() || null;
      const status = String(mt.status || "ativo").trim() === "inativo" ? "inativo" : "ativo";
      const fonte = String(mt.fonte || "material").trim() === "fio" ? "fio" : "material";
      const corProd = (mt.cor_produto || "").trim() || null; // cor do tricô ligada (zíper); null = todas
      stmts.push(c.env.DB.prepare(
        "INSERT INTO modelo_materiais (modelo_nome, tamanho, material_id, quantidade, unidade, obs, status, fonte, cor_produto) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(nome, tam, mid, q, un, obs, status, fonte, corProd));
    }
  }
  // Combinações de cores (substitui o conjunto quando enviado). Cada combinação tem um NOME
  // (= a cor do pedido) e uma lista de guias GFx → cor. Apaga guias e combinações antigas e
  // reinsere; só grava combinação com nome e pelo menos uma guia preenchida.
  if (Array.isArray(b.combinacoes)) {
    stmts.push(c.env.DB.prepare("DELETE FROM modelo_combinacao_guias WHERE combinacao_id IN (SELECT id FROM modelo_combinacoes WHERE modelo_nome = ?)").bind(nome));
    stmts.push(c.env.DB.prepare("DELETE FROM modelo_combinacoes WHERE modelo_nome = ?").bind(nome));
    const vistas = new Set<string>();
    for (const combo of b.combinacoes) {
      const cnome = (combo?.nome || "").trim();
      if (!cnome) continue;
      const guias = (Array.isArray(combo?.guias) ? combo!.guias : [])
        .map((g) => ({ guia: (g?.guia || "").trim(), cor: (g?.cor || "").trim() }))
        .filter((g) => g.guia && g.cor);
      if (!guias.length) continue;
      const chave = cnome.toLowerCase();
      if (vistas.has(chave)) continue; // não duplica combinação com mesmo nome
      vistas.add(chave);
      const cid = crypto.randomUUID();
      stmts.push(c.env.DB.prepare("INSERT INTO modelo_combinacoes (id, modelo_nome, nome) VALUES (?, ?, ?)").bind(cid, nome, cnome));
      guias.forEach((g, i) =>
        stmts.push(c.env.DB.prepare("INSERT INTO modelo_combinacao_guias (combinacao_id, ordem, guia, cor_nome) VALUES (?, ?, ?, ?)").bind(cid, i, g.guia, g.cor))
      );
    }
  }
  await c.env.DB.batch(stmts);

  return c.json(
    { nome, parte, ref: b.ref || null, composicao: b.composicao || null, tassel_peseira: tp, tassel_almofada: ta },
    201
  );
});

// DETALHE do produto (modelo) com suas cores e seus tamanhos (fio/peça + tempo).
modelos.get("/:nome", async (c) => {
  const nome = decodeURIComponent(c.req.param("nome"));
  const m = await c.env.DB.prepare(
    "SELECT nome, parte, ref, composicao, tassel_peseira, tassel_almofada, etiqueta_colar, pronta_entrega FROM modelos WHERE nome = ?"
  ).bind(nome).first();
  if (!m) return c.json({ error: "produto não encontrado" }, 404);
  const { results: cores } = await c.env.DB.prepare("SELECT cor_nome FROM modelo_cores WHERE modelo_nome = ?").bind(nome).all<{ cor_nome: string }>();
  const { results: tamanhos } = await c.env.DB.prepare("SELECT tamanho, peso, tempo FROM modelo_tamanhos WHERE modelo_nome = ?").bind(nome).all();
  const { results: materiais } = await c.env.DB.prepare(
    `SELECT mm.tamanho, mm.material_id, mm.quantidade, mm.obs, mm.status, mm.fonte, mm.cor_produto,
            COALESCE(mm.unidade, m.unidade, CASE WHEN mm.fonte='fio' THEN 'kg' END) AS unidade,
            COALESCE(m.categoria, CASE WHEN mm.fonte='fio' THEN 'fio' END) AS categoria,
            COALESCE(m.nome, tf.nome) AS nome,
            m.cor, m.codigo, m.tamanho AS variacao, m.extra,
            COALESCE(m.preco, tf.preco) AS preco
       FROM modelo_materiais mm
       LEFT JOIN materiais  m  ON m.id  = mm.material_id AND mm.fonte <> 'fio'
       LEFT JOIN tipos_fio  tf ON tf.id = mm.material_id AND mm.fonte  = 'fio'
      WHERE mm.modelo_nome = ? ORDER BY categoria, mm.tamanho, nome`
  ).bind(nome).all();
  // Combinações de cores + guias (uma linha por guia, ordenadas).
  const { results: combRows } = await c.env.DB.prepare(
    `SELECT mc.id, mc.nome, g.guia, g.cor_nome, g.ordem
       FROM modelo_combinacoes mc
       LEFT JOIN modelo_combinacao_guias g ON g.combinacao_id = mc.id
      WHERE mc.modelo_nome = ? ORDER BY mc.nome, g.ordem`
  ).bind(nome).all<{ id: string; nome: string; guia: string | null; cor_nome: string | null; ordem: number | null }>();
  const combMap = new Map<string, { nome: string; guias: { guia: string; cor: string }[] }>();
  for (const r of combRows) {
    if (!combMap.has(r.id)) combMap.set(r.id, { nome: r.nome, guias: [] });
    if (r.guia && r.cor_nome) combMap.get(r.id)!.guias.push({ guia: r.guia, cor: r.cor_nome });
  }
  const combinacoes = [...combMap.values()];
  return c.json({ ...m, cores: cores.map((x) => x.cor_nome), tamanhos, materiais, combinacoes });
});

// IMPORTAÇÃO em lote (nome + código). Cria os modelos que faltam e atualiza o código dos
// existentes SEM mexer em parte/composição já cadastradas. Modelos novos que estejam na lista
// base da Parte 1 nascem como Parte 1; os demais como Parte 2.
modelos.post("/bulk", async (c) => {
  const b = await c.req
    .json<{ itens?: { nome?: string; ref?: string }[] }>()
    .catch(() => ({}) as { itens?: { nome?: string; ref?: string }[] });
  const itens = (b.itens || [])
    .map((i) => ({ nome: (i.nome || "").trim(), ref: (i.ref || "").trim() }))
    .filter((i) => i.nome);
  if (itens.length === 0) return c.json({ error: "nenhum modelo válido na lista" }, 400);

  const stmts = itens.map((i) =>
    c.env.DB.prepare(
      `INSERT INTO modelos (nome, parte, ref)
       VALUES (?, ?, ?)
       ON CONFLICT(nome) DO UPDATE SET ref = excluded.ref`
    ).bind(i.nome, BASE_P1.has(norm(i.nome)) ? 1 : 2, i.ref || null)
  );
  await c.env.DB.batch(stmts);
  return c.json({ ok: true, total: itens.length }, 201);
});

modelos.delete("/:nome", async (c) => {
  const nome = decodeURIComponent(c.req.param("nome"));
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM modelos WHERE nome = ?").bind(nome),
    c.env.DB.prepare("DELETE FROM modelo_cores WHERE modelo_nome = ?").bind(nome),
    c.env.DB.prepare("DELETE FROM modelo_tamanhos WHERE modelo_nome = ?").bind(nome),
    c.env.DB.prepare("DELETE FROM modelo_materiais WHERE modelo_nome = ?").bind(nome),
  ]);
  return c.json({ ok: true });
});

// ── Cores (definem 100% Poliéster) ───────────────────────────────────────────
export const cores = new Hono<{ Bindings: Env }>();

cores.get("/", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT c.nome, c.hex, c.foto_key, c.codigo, c.fio_id, c.saldo,
            f.nome AS fio_nome, f.fornecedor_id, fo.nome AS fornecedor_nome
       FROM cores c
       LEFT JOIN tipos_fio f ON f.id = c.fio_id
       LEFT JOIN fornecedores fo ON fo.id = f.fornecedor_id
      ORDER BY c.nome`
  ).all();
  return c.json(results);
});

cores.post("/", async (c) => {
  const b = await c.req.json<{ nome?: string; de?: string; hex?: string; codigo?: string; fio_id?: string }>();
  const nome = (b.nome || "").trim();
  if (!nome) return c.json({ error: "nome é obrigatório" }, 400);
  const de = (b.de || "").trim();
  // valida hex (#RGB ou #RRGGBB); vazio = mantém o que já tinha
  const hexRaw = (b.hex || "").trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(hexRaw) ? hexRaw : null;
  const codigo = (b.codigo || "").trim() || null;
  const fioId = (b.fio_id || "").trim() || null;
  await c.env.DB.prepare(
    `INSERT INTO cores (nome, hex, codigo, fio_id) VALUES (?, ?, ?, ?)
     ON CONFLICT(nome) DO UPDATE SET
       hex = COALESCE(excluded.hex, cores.hex), codigo = excluded.codigo, fio_id = excluded.fio_id`
  )
    .bind(nome, hex, codigo, fioId)
    .run();
  if (de && de !== nome) await c.env.DB.prepare("DELETE FROM cores WHERE nome = ?").bind(de).run();
  return c.json({ nome, hex, codigo, fio_id: fioId }, 201);
});

// ATRIBUIR várias cores a um tipo de fio de uma vez (fio_id vazio = tira do fio).
cores.post("/atribuir-fio", async (c) => {
  const b = await c.req.json<{ fio_id?: string; cores?: string[] }>().catch(() => ({}) as Record<string, unknown>);
  const fioId = String(b.fio_id ?? "").trim() || null;
  const nomes = (Array.isArray(b.cores) ? b.cores : []).map((x) => String(x || "").trim()).filter(Boolean);
  if (!nomes.length) return c.json({ error: "selecione ao menos uma cor" }, 400);
  const ph = nomes.map(() => "?").join(",");
  await c.env.DB.prepare(`UPDATE cores SET fio_id = ? WHERE nome IN (${ph})`).bind(fioId, ...nomes).run();
  return c.json({ ok: true, atualizadas: nomes.length });
});

// COLAR/DIGITAR VÁRIAS cores de uma vez. Cada linha vira uma cor; se tiver
// separador (tab da planilha, ; ou ,) a 2ª parte é o código. Todas entram no
// tipo de fio informado (fio_id). Nome que já existe só atualiza código/fio.
cores.post("/bulk", async (c) => {
  const b = await c.req.json<{ texto?: string; fio_id?: string }>().catch(() => ({}) as Record<string, unknown>);
  const fioId = String(b.fio_id ?? "").trim() || null;
  const linhas = String(b.texto || "").split(/[\r\n]+/).map((s) => s.trim()).filter(Boolean);
  const parsed: { nome: string; codigo: string | null }[] = [];
  const vistos = new Set<string>();
  for (const linha of linhas) {
    const partes = linha.split(/[\t;,]/).map((s) => s.trim()).filter(Boolean);
    const nome = partes[0] || "";
    if (!nome) continue;
    const chave = nome.toLowerCase();
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    parsed.push({ nome, codigo: partes[1] || null });
  }
  if (!parsed.length) return c.json({ error: "nenhuma cor reconhecida", exemplo: "ROMENIA 1075 / uma por linha" }, 400);

  const nomes = parsed.map((p) => p.nome);
  const ph = nomes.map(() => "?").join(",");
  const { results: exist } = await c.env.DB.prepare(`SELECT nome FROM cores WHERE nome IN (${ph})`).bind(...nomes).all<{ nome: string }>();
  const jaTinha = new Set(exist.map((x) => x.nome));

  const stmts = parsed.map((p) =>
    c.env.DB.prepare(
      `INSERT INTO cores (nome, codigo, fio_id) VALUES (?, ?, ?)
       ON CONFLICT(nome) DO UPDATE SET codigo = COALESCE(excluded.codigo, cores.codigo), fio_id = excluded.fio_id`
    ).bind(p.nome, p.codigo, fioId)
  );
  await c.env.DB.batch(stmts);
  const criados = parsed.filter((p) => !jaTinha.has(p.nome)).length;
  return c.json({ total: parsed.length, criados, ignorados: parsed.length - criados, cores: nomes }, 201);
});

// ── Tipos de fio (nome + fornecedor, para ordem de compras) ───────────────────
export const tiposFio = new Hono<{ Bindings: Env }>();

tiposFio.get("/", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT t.id, t.nome, t.cor, t.preco, t.fornecedor_id, f.nome AS fornecedor_nome
       FROM tipos_fio t LEFT JOIN fornecedores f ON f.id = t.fornecedor_id
      ORDER BY t.nome`
  ).all();
  return c.json(results);
});

tiposFio.post("/", async (c) => {
  const b = await c.req.json<{ id?: string; nome?: string; fornecedor_id?: string; cor?: string; preco?: number }>().catch(() => ({}) as Record<string, string>);
  const nome = String(b.nome ?? "").trim();
  if (!nome) return c.json({ error: "nome é obrigatório" }, 400);
  const id = b.id || crypto.randomUUID();
  const forn = String(b.fornecedor_id ?? "").trim() || null;
  const corRaw = String(b.cor ?? "").trim();
  const cor = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(corRaw) ? corRaw : null;
  const preco = b.preco == null || isNaN(Number(b.preco)) ? null : Number(b.preco);
  await c.env.DB.prepare(
    `INSERT INTO tipos_fio (id, nome, fornecedor_id, cor, preco) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET nome = excluded.nome, fornecedor_id = excluded.fornecedor_id,
       cor = COALESCE(excluded.cor, tipos_fio.cor), preco = excluded.preco`
  ).bind(id, nome, forn, cor, preco).run();
  return c.json({ id, nome, fornecedor_id: forn, cor, preco });
});

tiposFio.delete("/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM tipos_fio WHERE id = ?").bind(c.req.param("id")).run();
  return c.json({ ok: true });
});

// COLAR EM MASSA: uma linha = um tipo de fio. Colunas por Tab/;/, na ordem
// nome · cor (hex) · preço. Só o nome é obrigatório. Nome repetido é ignorado.
tiposFio.post("/bulk", async (c) => {
  const b = await c.req.json<{ texto?: string }>().catch(() => ({}) as Record<string, unknown>);
  const linhas = String(b.texto || "").split(/[\r\n]+/).map((s) => s.trim()).filter(Boolean);
  const parsed: { nome: string; cor: string | null; preco: number | null }[] = [];
  const vistos = new Set<string>();
  let total = 0;
  for (const linha of linhas) {
    const p = colsBulk(linha);
    const nome = p[0] || "";
    if (!nome) continue;
    total++;
    if (vistos.has(nome.toLowerCase())) continue;
    vistos.add(nome.toLowerCase());
    const corRaw = p[1] || "";
    const cor = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(corRaw) ? corRaw : null;
    const precoN = Number((p[2] || "").replace(",", "."));
    parsed.push({ nome, cor, preco: isNaN(precoN) || !p[2] ? null : precoN });
  }
  if (!total) return c.json({ error: "nenhum tipo de fio reconhecido", exemplo: "Polisoft;#7c3aed;28,50" }, 400);

  const { results: exist } = await c.env.DB.prepare("SELECT nome FROM tipos_fio").all<{ nome: string }>();
  const jaTinha = new Set(exist.map((x) => x.nome.toLowerCase()));
  const novos = parsed.filter((p) => !jaTinha.has(p.nome.toLowerCase())).map((p) => ({ ...p, id: crypto.randomUUID() }));
  const stmts = novos.map((p) =>
    c.env.DB.prepare("INSERT INTO tipos_fio (id, nome, cor, preco) VALUES (?, ?, ?, ?)").bind(p.id, p.nome, p.cor, p.preco)
  );
  if (stmts.length) await c.env.DB.batch(stmts);
  return c.json({ total, criados: novos.length, ignorados: total - novos.length, ids: novos.map((p) => p.id) }, 201);
});

// ── Tamanhos (cada modelo tem vários) ─────────────────────────────────────────
export const tamanhos = new Hono<{ Bindings: Env }>();

tamanhos.get("/", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT id, nome, ordem FROM tamanhos ORDER BY ordem, nome").all();
  return c.json(results);
});

tamanhos.post("/", async (c) => {
  const b = await c.req.json<{ id?: string; nome?: string; ordem?: number }>().catch(() => ({}) as Record<string, unknown>);
  const nome = String(b.nome || "").trim().toUpperCase();
  if (!nome) return c.json({ error: "nome é obrigatório" }, 400);
  const id = (b.id as string) || crypto.randomUUID();
  const ordem = Math.trunc(Number(b.ordem) || 0);
  await c.env.DB.prepare(
    `INSERT INTO tamanhos (id, nome, ordem) VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET nome = excluded.nome, ordem = excluded.ordem`
  ).bind(id, nome, ordem).run();
  return c.json({ id, nome, ordem });
});

tamanhos.delete("/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM tamanhos WHERE id = ?").bind(c.req.param("id")).run();
  return c.json({ ok: true });
});

// Normaliza um tamanho "AxB" (aceita x/X/*, vírgula ou ponto, espaços) → "50X50".
export function normalizarTamanho(raw: string): string | null {
  const m = String(raw || "").match(/(\d+(?:[.,]\d+)?)\s*[x×*]\s*(\d+(?:[.,]\d+)?)/i);
  if (!m) return null;
  const fmt = (s: string) => s.replace(",", "."); // mantém a notação (1.20, 0.90)
  return `${fmt(m[1])}X${fmt(m[2])}`.toUpperCase();
}
// Área em cm² (detecta metro: valor < 10 → ×100) para ordenar do menor pro maior.
export function areaTamanho(nome: string): number {
  const m = String(nome || "").match(/([\d.]+)\s*X\s*([\d.]+)/i);
  if (!m) return Number.MAX_SAFE_INTEGER;
  const cm = (v: string) => { const n = parseFloat(v); return isNaN(n) ? 0 : n < 10 ? n * 100 : n; };
  return cm(m[1]) * cm(m[2]);
}

// COLAR/DIGITAR VÁRIOS: extrai os tamanhos de um texto solto, normaliza, junta
// com os já cadastrados, ordena por tamanho real e reatribui a ordem.
tamanhos.post("/bulk", async (c) => {
  const b = await c.req.json<{ texto?: string; nomes?: string[] }>().catch(() => ({}) as Record<string, unknown>);
  const brutos = Array.isArray(b.nomes) ? b.nomes : (String(b.texto || "").match(/\d+(?:[.,]\d+)?\s*[x×*]\s*\d+(?:[.,]\d+)?/gi) || []);
  const novos = [...new Set(brutos.map((x) => normalizarTamanho(String(x))).filter((x): x is string => !!x))];
  if (!novos.length) return c.json({ error: "nenhum tamanho reconhecido", exemplo: "50x50, 90x200, 1.20x1.80" }, 400);

  const { results: exist } = await c.env.DB.prepare("SELECT id, nome FROM tamanhos").all<{ id: string; nome: string }>();
  const idPorNome = new Map(exist.map((t) => [t.nome, t.id]));
  const todos = [...new Set([...exist.map((t) => t.nome), ...novos])].sort((a, b2) => areaTamanho(a) - areaTamanho(b2));
  const stmts = todos.map((nome, i) =>
    c.env.DB.prepare(
      "INSERT INTO tamanhos (id, nome, ordem) VALUES (?, ?, ?) ON CONFLICT(nome) DO UPDATE SET ordem = excluded.ordem"
    ).bind(idPorNome.get(nome) || crypto.randomUUID(), nome, i + 1)
  );
  await c.env.DB.batch(stmts);
  const criados = novos.filter((n) => !idPorNome.has(n)).length;
  return c.json({ total: todos.length, criados, ignorados: novos.length - criados, ordenados: todos });
});

cores.delete("/:nome", async (c) => {
  await c.env.DB.prepare("DELETE FROM cores WHERE nome = ?")
    .bind(decodeURIComponent(c.req.param("nome")))
    .run();
  return c.json({ ok: true });
});

// ── Estoque de fio POR COR (cores.saldo, em kg) ─────────────────────────────
// Entrada/baixa/ajuste manual do saldo de fio de uma cor, com registro no
// ledger (material_mov, fonte 'fio'). A baixa por pedido é automática.
cores.post("/:nome/mov", async (c) => {
  const feita = await jaExecutada(c); if (feita) return feita;
  const nome = decodeURIComponent(c.req.param("nome")).trim();
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
  const tipo = String(b.tipo ?? "entrada").trim();
  if (!["entrada", "baixa", "ajuste"].includes(tipo)) return c.json({ error: "tipo inválido" }, 400);
  const gEst = await exigirFuncao(c, tipo === "entrada" ? "estoque.entrada" : tipo === "baixa" ? "estoque.saida" : "estoque.ajuste"); if ("erro" in gEst) return gEst.erro;
  const qtd = Number(b.quantidade);
  if (isNaN(qtd) || (tipo !== "ajuste" && !qtd)) return c.json({ error: "quantidade inválida" }, 400);
  const cor = await c.env.DB.prepare("SELECT saldo FROM cores WHERE nome = ?").bind(nome).first<{ saldo: number }>();
  if (!cor) return c.json({ error: "cor não encontrada" }, 404);
  const atual = cor.saldo || 0;
  // entrada soma; baixa subtrai; ajuste DEFINE (delta = novo − atual).
  const delta = tipo === "entrada" ? Math.abs(qtd) : tipo === "baixa" ? -Math.abs(qtd) : qtd - atual;
  const novo = Math.max(0, atual + delta);
  const motivo = String(b.motivo ?? "").trim() || null;
  if (tipo === "ajuste" && !motivo) return c.json({ error: "motivo_obrigatorio", msg: "Escreva o motivo do ajuste." }, 400);
  return movimentarUmaVez(c, { tipo, qtd, motivo }, [
    tipo === "ajuste"
      ? c.env.DB.prepare("UPDATE cores SET saldo = ? WHERE nome = ?").bind(novo, nome)
      : c.env.DB.prepare("UPDATE cores SET saldo = MAX(0, COALESCE(saldo,0) + ?) WHERE nome = ?").bind(delta, nome),
    c.env.DB.prepare("INSERT INTO material_mov (id, material_id, tipo, quantidade, motivo, fonte, usuario_id, usuario_nome) VALUES (?, ?, ?, ?, ?, 'fio', ?, ?)")
      .bind(crypto.randomUUID(), nome, tipo, delta, motivo, gEst.u.id, gEst.u.nome),
  ], { nome, saldo: novo });
});

// Extrato de fio de uma cor (entradas manuais + baixas/estornos por pedido).
cores.get("/:nome/movimentos", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT tipo, quantidade, motivo, pedido_id, criado_em FROM material_mov WHERE material_id = ? AND fonte = 'fio' ORDER BY criado_em DESC, rowid DESC LIMIT 200"
  ).bind(decodeURIComponent(c.req.param("nome")).trim()).all();
  return c.json(results);
});

// FOTO da cor (amostra real) — sobe no R2 e cria a cor se ainda não existir.
cores.post("/:nome/foto", async (c) => {
  const nome = decodeURIComponent(c.req.param("nome")).trim();
  if (!nome) return c.json({ error: "nome é obrigatório" }, 400);
  const body = await c.req.parseBody();
  const file = body["file"];
  if (!(file instanceof File)) return c.json({ error: "arquivo ausente" }, 400);
  const key = `cores/${nome}`;
  await c.env.BUCKET.put(key, await file.arrayBuffer(), {
    httpMetadata: { contentType: file.type || "image/png" },
  });
  await c.env.DB.prepare(
    `INSERT INTO cores (nome, foto_key) VALUES (?, ?)
     ON CONFLICT(nome) DO UPDATE SET foto_key = excluded.foto_key`
  )
    .bind(nome, key)
    .run();
  return c.json({ ok: true, foto_key: key });
});

cores.get("/:nome/foto", async (c) => {
  const nome = decodeURIComponent(c.req.param("nome")).trim();
  const obj = await c.env.BUCKET.get(`cores/${nome}`);
  if (!obj) return c.json({ error: "sem foto" }, 404);
  return new Response(obj.body, {
    headers: {
      "Content-Type": obj.httpMetadata?.contentType || "image/png",
      "Cache-Control": "no-cache",
    },
  });
});

cores.delete("/:nome/foto", async (c) => {
  const nome = decodeURIComponent(c.req.param("nome")).trim();
  await c.env.BUCKET.delete(`cores/${nome}`);
  await c.env.DB.prepare("UPDATE cores SET foto_key = NULL WHERE nome = ?").bind(nome).run();
  return c.json({ ok: true });
});

// ── Tasseis (cor + tamanho + valor da mão de obra) ───────────────────────────
export const tasseis = new Hono<{ Bindings: Env }>();

tasseis.get("/", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT cor, tamanho, valor FROM tasseis ORDER BY cor, tamanho"
  ).all();
  return c.json(results);
});

tasseis.post("/", async (c) => {
  const b = await c.req.json<{ cor?: string; tamanho?: string; valor?: number | string }>();
  const cor = (b.cor || "").trim();
  const tamanho = (b.tamanho || "").trim().toUpperCase();
  if (!cor || !tamanho) return c.json({ error: "cor e tamanho são obrigatórios" }, 400);
  const valor = Math.max(0, Number(b.valor) || 0);
  await c.env.DB.prepare(
    `INSERT INTO tasseis (cor, tamanho, valor) VALUES (?, ?, ?)
     ON CONFLICT(cor, tamanho) DO UPDATE SET valor = excluded.valor`
  )
    .bind(cor, tamanho, valor)
    .run();
  return c.json({ cor, tamanho, valor }, 201);
});

tasseis.delete("/:cor/:tamanho", async (c) => {
  await c.env.DB.prepare("DELETE FROM tasseis WHERE cor = ? AND tamanho = ?")
    .bind(decodeURIComponent(c.req.param("cor")), decodeURIComponent(c.req.param("tamanho")).toUpperCase())
    .run();
  return c.json({ ok: true });
});

// ── Prestadores de serviço ───────────────────────────────────────────────────
export const prestadores = new Hono<{ Bindings: Env }>();

prestadores.get("/", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, nome, telefone, servico, obs, pix, cidade, tipo, setor, email, COALESCE(ativo,1) AS ativo FROM prestadores ORDER BY nome"
  ).all<Record<string, unknown>>();
  // a chave Pix só vai para quem cuida do pagamento; os outros setores usam só os nomes
  const vePix = !("erro" in await exigirAlgumaPagina(c, ["romaneios", "cadastros", "acessos"]));
  return c.json(results.map((r) => ({ ...r, pix: vePix ? r.pix : null, ativo: !!(r.ativo as number) })));
});

// TIPO (gestão) → serviço (motor de romaneio/pagamento): mantém costura/tassel funcionando.
function servicoDoTipo(tipo?: string, servicoAtual?: string | null): string | null {
  const t = (tipo || "").toLowerCase();
  if (t === "costureira") return "costura";
  if (t === "tassel") return "tassel";
  if (t) return "outro";
  return servicoAtual ?? null; // sem tipo: preserva o serviço que já estava
}

prestadores.post("/", async (c) => {
  const b = await c.req.json<{ id?: string; nome?: string; telefone?: string; servico?: string; obs?: string; pix?: string; cidade?: string; tipo?: string; setor?: string; email?: string; ativo?: boolean }>();
  const nome = (b.nome || "").trim();
  if (!nome) return c.json({ error: "nome é obrigatório" }, 400);
  const id = b.id || crypto.randomUUID();
  const servico = servicoDoTipo(b.tipo, b.servico ?? null);
  const ativo = b.ativo === false ? 0 : 1;
  await c.env.DB.prepare(
    `INSERT INTO prestadores (id, nome, telefone, servico, obs, pix, cidade, tipo, setor, email, ativo)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(nome) DO UPDATE SET telefone = excluded.telefone, servico = excluded.servico, obs = excluded.obs,
       pix = excluded.pix, cidade = excluded.cidade, tipo = excluded.tipo, setor = excluded.setor,
       email = excluded.email, ativo = excluded.ativo`
  )
    .bind(id, nome, b.telefone || null, servico, b.obs || null, (b.pix || "").trim() || null, (b.cidade || "").trim() || null,
      (b.tipo || "").trim() || null, (b.setor || "").trim() || null, (b.email || "").trim() || null, ativo)
    .run();
  return c.json({ id, nome, telefone: b.telefone || null, servico, obs: b.obs || null, pix: b.pix || null, cidade: b.cidade || null, tipo: b.tipo || null, setor: b.setor || null, email: b.email || null, ativo: !!ativo }, 201);
});

// ATIVAR / DESATIVAR (preserva histórico — nunca apaga quem já trabalhou).
prestadores.post("/:id/ativar", async (c) => {
  const b = await c.req.json<{ ativo?: boolean }>().catch(() => ({} as { ativo?: boolean }));
  const ativo = b.ativo === false ? 0 : 1;
  await c.env.DB.prepare("UPDATE prestadores SET ativo = ? WHERE id = ?").bind(ativo, c.req.param("id")).run();
  return c.json({ ok: true, ativo: !!ativo });
});

prestadores.delete("/:nome", async (c) => {
  await c.env.DB.prepare("DELETE FROM prestadores WHERE nome = ?")
    .bind(decodeURIComponent(c.req.param("nome")))
    .run();
  return c.json({ ok: true });
});

// ── Cadastro de Costura (serviço + valor) ────────────────────────────────────
export const costura = new Hono<{ Bindings: Env }>();

const CAMPOS_SERVICO = "s.nome, s.valor, s.agrupamento, s.cliente_id, c.nome AS cliente_nome, s.natureza, s.aplicacao, s.ativo, s.substitui, (SELECT COUNT(*) FROM costura_produto p WHERE p.servico = s.nome) AS produtos";
costura.get("/", async (c) => {
  const { results } = await c.env.DB.prepare(`SELECT ${CAMPOS_SERVICO} FROM costura s LEFT JOIN clientes c ON c.id = s.cliente_id ORDER BY s.nome`).all();
  return c.json(results);
});

costura.get("/clientes", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT id, nome, cnpj FROM clientes ORDER BY nome").all();
  return c.json(results);
});

// Produtos (referências do Syntech) com os serviços já definidos em cada um.
costura.get("/produtos", async (c) => {
  const busca = "%" + (c.req.query("busca") || "").trim() + "%";
  const filtro = c.req.query("filtro") || "todos"; // todos | com | sem (não configurado) | isento (sem serviço remunerado)
  const soProducao = c.req.query("producao") === "1";
  const ref = (c.req.query("ref") || "").trim().toUpperCase();
  // produtos do Syntech + referências que estão em pedidos de produção (antes de sair da costura)
  const { results } = await c.env.DB.prepare(
    `WITH prod AS (
       SELECT UPPER(TRIM(i.ref)) AS ref, MAX(i.produto) AS item, MAX(i.tamanho) AS tamanho, GROUP_CONCAT(DISTINCT pe.cliente_nome) AS clientes, GROUP_CONCAT(DISTINCT pe.numero_erp) AS pedidos
         FROM pedido_itens i JOIN pedidos pe ON pe.id = i.pedido_id JOIN producao p ON p.pedido_id = i.pedido_id
        WHERE TRIM(COALESCE(i.ref,'')) <> '' AND p.setor IN ('tecelagem','passadoria','corte','costura') GROUP BY 1),
     base AS (SELECT ref, MAX(nome) AS nome FROM (
       SELECT UPPER(TRIM(ref)) AS ref, nome FROM erp_produtos
       UNION ALL SELECT ref, NULL FROM prod) GROUP BY ref)
     SELECT b.ref, COALESCE(b.nome, prod.item) AS nome, prod.item, prod.tamanho, prod.clientes, prod.pedidos
       FROM base b LEFT JOIN prod ON prod.ref = b.ref
      WHERE b.ref NOT LIKE 'KT%' AND (?2 = '' OR b.ref = ?2)
        AND (b.ref LIKE ?1 OR COALESCE(b.nome,'') LIKE ?1 OR COALESCE(prod.item,'') LIKE ?1)
        ${soProducao ? "AND prod.ref IS NOT NULL" : ""}
        ${filtro === "com" ? "AND (b.ref IN (SELECT ref FROM costura_produto) OR b.ref IN (SELECT ref FROM costura_produto_tamanho))" : filtro === "sem" ? "AND b.ref NOT IN (SELECT ref FROM costura_produto) AND b.ref NOT IN (SELECT ref FROM costura_produto_tamanho) AND b.ref NOT IN (SELECT ref FROM costura_isento)" : filtro === "isento" ? "AND b.ref IN (SELECT ref FROM costura_isento)" : ""}
      ORDER BY prod.ref IS NULL, b.ref LIMIT 300`
  ).bind(busca, ref).all<{ ref: string; nome: string | null; item: string | null; tamanho: string | null; clientes: string | null; pedidos: string | null }>();
  const refs = (results || []).map((p) => p.ref);
  const { results: v } = await c.env.DB.prepare("SELECT ref, servico, valor FROM costura_produto WHERE ref IN (SELECT value FROM json_each(?))").bind(JSON.stringify(refs)).all<{ ref: string; servico: string; valor: number | null }>();
  const { results: is } = await c.env.DB.prepare("SELECT ref FROM costura_isento WHERE ref IN (SELECT value FROM json_each(?))").bind(JSON.stringify(refs)).all<{ ref: string }>();
  const isentos = new Set((is || []).map((x) => x.ref));
  const { results: vt } = await c.env.DB.prepare("SELECT ref, tamanho, servico, valor FROM costura_produto_tamanho WHERE ref IN (SELECT value FROM json_each(?)) ORDER BY tamanho, servico").bind(JSON.stringify(refs)).all<{ ref: string; tamanho: string; servico: string; valor: number | null }>();
  const { results: et } = await c.env.DB.prepare("SELECT UPPER(TRIM(ref)) AS ref, tamanhos FROM erp_produtos WHERE UPPER(TRIM(ref)) IN (SELECT value FROM json_each(?))").bind(JSON.stringify(refs)).all<{ ref: string; tamanhos: string | null }>();
  const { results: ip } = await c.env.DB.prepare("SELECT DISTINCT UPPER(TRIM(ref)) AS ref, tamanho FROM pedido_itens WHERE TRIM(COALESCE(tamanho,''))<>'' AND UPPER(TRIM(ref)) IN (SELECT value FROM json_each(?))").bind(JSON.stringify(refs)).all<{ ref: string; tamanho: string }>();
  const medidas = (ref: string) => {
    const out = new Set<string>();
    for (const x of (ip || []).filter((x) => x.ref === ref)) out.add(normTam(x.tamanho));
    for (const e of (et || []).filter((x) => x.ref === ref)) { try { for (const t of JSON.parse(e.tamanhos || "[]")) if (t?.medida) out.add(normTam(t.medida)); } catch { /* ignora */ } }
    for (const x of (vt || []).filter((x) => x.ref === ref)) out.add(x.tamanho);
    return [...out];
  };
  return c.json((results || []).map((p) => ({
    isento: isentos.has(p.ref),
    tamanhos: medidas(p.ref),
    porTamanho: (vt || []).filter((x) => x.ref === p.ref).map((x) => ({ tamanho: x.tamanho, nome: x.servico, valor: x.valor })),
    ref: p.ref, nome: p.nome, tipo: tipoDe(p.item || p.nome || "", p.tamanho) || null, clientes: p.clientes, pedidos: p.pedidos,
    servicos: (v || []).filter((x) => x.ref === p.ref).map((x) => ({ nome: x.servico, valor: x.valor })),
  })));
});

// Vínculos de UMA ou VÁRIAS referências. modo: substituir (padrão) | acrescentar (também altera o valor) | remover | isentar (sem serviço remunerado).
costura.post("/produtos", async (c) => {
  const g = await exigirAlgumaPagina(c, ["romaneios", "cadastros", "produtos"]); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ refs?: string[]; modo?: string; tamanho?: string; servicos?: { nome?: string; valor?: number | string | null }[] }>().catch(() => ({}) as Record<string, never>);
  const refs = [...new Set((b.refs || []).map((r) => String(r).trim().toUpperCase()).filter(Boolean))];
  if (!refs.length) return c.json({ error: "sem_produto", msg: "Escolha pelo menos um produto." }, 400);
  const servicos = (b.servicos || []).filter((s) => String(s.nome || "").trim());
  const modo = b.modo === "acrescentar" || b.modo === "remover" || b.modo === "isentar" ? b.modo : "substituir";
  const nomes = JSON.stringify(servicos.map((s) => String(s.nome).trim()));
  const tam = normTam(b.tamanho);
  if (tam) {
    // vínculo só deste tamanho: vale no lugar do geral da referência, só para esse tamanho
    if (modo === "isentar") return c.json({ error: "tamanho_isento", msg: "\"Sem serviço remunerado\" vale para a referência toda, não para um tamanho." }, 400);
    const st = [modo === "substituir" || (modo === "remover" && !servicos.length)
      ? c.env.DB.prepare("DELETE FROM costura_produto_tamanho WHERE tamanho=? AND ref IN (SELECT value FROM json_each(?))").bind(tam, JSON.stringify(refs))
      : c.env.DB.prepare("DELETE FROM costura_produto_tamanho WHERE tamanho=? AND ref IN (SELECT value FROM json_each(?)) AND servico IN (SELECT value FROM json_each(?))").bind(tam, JSON.stringify(refs), nomes)];
    if (modo === "substituir" || modo === "acrescentar") for (const ref of refs) for (const s of servicos) {
      const valor = s.valor === null || s.valor === undefined || s.valor === "" ? null : Math.max(0, Number(s.valor) || 0);
      st.push(c.env.DB.prepare("INSERT INTO costura_produto_tamanho (ref, tamanho, servico, valor, atualizado_por) SELECT ?, ?, nome, ?, ? FROM costura WHERE nome = ?").bind(ref, tam, valor, g.u.nome, String(s.nome).trim()));
    }
    await c.env.DB.batch(st);
    return c.json({ ok: true, produtos: refs.length, tamanho: tam });
  }
  // remover sem serviço escolhido = tira todos
  const stmts = [modo === "substituir" || modo === "isentar" || (modo === "remover" && !servicos.length)
    ? c.env.DB.prepare("DELETE FROM costura_produto WHERE ref IN (SELECT value FROM json_each(?))").bind(JSON.stringify(refs))
    : c.env.DB.prepare("DELETE FROM costura_produto WHERE ref IN (SELECT value FROM json_each(?)) AND servico IN (SELECT value FROM json_each(?))").bind(JSON.stringify(refs), nomes)];
  // "sem serviço remunerado" e vínculo não convivem; remover tudo volta a "não configurado"
  if (modo !== "remover" || !servicos.length) stmts.push(c.env.DB.prepare("DELETE FROM costura_isento WHERE ref IN (SELECT value FROM json_each(?))").bind(JSON.stringify(refs)));
  if (modo === "isentar") for (const ref of refs) stmts.push(c.env.DB.prepare("INSERT INTO costura_isento (ref, marcado_por) VALUES (?, ?)").bind(ref, g.u.nome));
  if (modo === "substituir" || modo === "acrescentar") for (const ref of refs) for (const s of servicos) {
    const valor = s.valor === null || s.valor === undefined || s.valor === "" ? null : Math.max(0, Number(s.valor) || 0);
    stmts.push(c.env.DB.prepare("INSERT INTO costura_produto (ref, servico, valor, atualizado_por) SELECT ?, nome, ?, ? FROM costura WHERE nome = ?").bind(ref, valor, g.u.nome, String(s.nome).trim()));
  }
  await c.env.DB.batch(stmts);
  return c.json({ ok: true, produtos: refs.length });
});

costura.post("/", async (c) => {
  const b = await c.req.json<{ nome?: string; valor?: number | string; agrupamento?: string; cliente_id?: string | null; natureza?: string; aplicacao?: string; ativo?: number | boolean; substitui?: string | null }>();
  const nome = (b.nome || "").trim();
  if (!nome) return c.json({ error: "nome é obrigatório" }, 400);
  const antes = await c.env.DB.prepare("SELECT cliente_id, natureza, aplicacao, ativo, substitui FROM costura WHERE nome=?").bind(nome)
    .first<{ cliente_id: string | null; natureza: string; aplicacao: string; ativo: number; substitui: string | null }>();
  const valor = Math.max(0, Number(b.valor) || 0);
  const ag = ["peseira_manta", "almofada_capa", "todas"].includes(b.agrupamento || "") ? b.agrupamento! : "todas";
  // campo não enviado = mantém o que estava
  const cliente = b.cliente_id === undefined ? antes?.cliente_id ?? null : b.cliente_id || null;
  const natureza = b.natureza === undefined ? antes?.natureza || "principal" : b.natureza === "complementar" ? "complementar" : "principal";
  const aplicacao = b.aplicacao === undefined ? antes?.aplicacao || "automatica" : b.aplicacao === "manual" ? "manual" : "automatica";
  const ativo = b.ativo === undefined ? Number(antes?.ativo ?? 1) : b.ativo ? 1 : 0;
  const substitui = b.substitui === undefined ? antes?.substitui ?? null : (b.substitui && b.substitui !== nome ? b.substitui : null);
  await c.env.DB.prepare(
    `INSERT INTO costura (nome, valor, agrupamento, cliente_id, natureza, aplicacao, ativo, substitui) VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT(nome) DO UPDATE SET valor=excluded.valor, agrupamento=excluded.agrupamento, cliente_id=excluded.cliente_id,
       natureza=excluded.natureza, aplicacao=excluded.aplicacao, ativo=excluded.ativo, substitui=excluded.substitui`
  ).bind(nome, valor, ag, cliente, natureza, aplicacao, ativo, substitui).run();
  return c.json({ nome, valor, agrupamento: ag, cliente_id: cliente, natureza, aplicacao, ativo }, 201);
});

costura.delete("/:nome", async (c) => {
  const nome = decodeURIComponent(c.req.param("nome"));
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM costura_produto WHERE servico = ?").bind(nome),
    c.env.DB.prepare("DELETE FROM costura_produto_tamanho WHERE servico = ?").bind(nome),
    c.env.DB.prepare("DELETE FROM costura WHERE nome = ?").bind(nome),
  ]);
  return c.json({ ok: true });
});

// ── Operadores (lista pré-salva + senha) ──────────────────────────────────────
export const operadores = new Hono<{ Bindings: Env }>();

operadores.get("/", async (c) => {
  const setor = c.req.query("setor");
  // Nunca expõe a senha na listagem.
  let sql = "SELECT id, nome, setor FROM operadores";
  const binds: string[] = [];
  if (setor) {
    sql += " WHERE setor IS NULL OR setor = ?";
    binds.push(setor);
  }
  sql += " ORDER BY nome";
  const { results: ops } = await c.env.DB.prepare(sql).bind(...binds).all<{ id: string; nome: string; setor: string | null }>();
  const results = [...(ops || [])];
  // Quem já foi criado em Acessos (usuário ativo do setor) também pode operar, com a PRÓPRIA senha de login —
  // sem precisar ser cadastrado de novo em Operadores. O id vem como "u:<id>"; /validar confere a senha do login.
  if (setor) {
    const us = await c.env.DB.prepare(
      `SELECT u.id, u.nome FROM usuarios u WHERE COALESCE(u.bloqueado,0)=0 AND COALESCE(u.ia,0)=0 AND u.usuario <> 'setup'
       AND (LOWER(COALESCE(u.setor_principal,''))=LOWER(?) OR EXISTS (SELECT 1 FROM usuario_setores s WHERE s.usuario_id=u.id AND s.setor_id=? AND s.editar=1))`
    ).bind(setor, setor).all<{ id: string; nome: string }>().catch(() => ({ results: [] as { id: string; nome: string }[] }));
    // UMA entrada por pessoa (sem acento/maiúscula): se há usuário (login) e operador antigo homônimos, vale o USUÁRIO.
    const sa = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
    const nomesUsuarios = new Set((us.results || []).map((u) => sa(u.nome || "")));
    for (let i = results.length - 1; i >= 0; i--) if (nomesUsuarios.has(sa(results[i].nome))) results.splice(i, 1);
    for (const u of us.results || []) results.push({ id: "u:" + u.id, nome: u.nome, setor });
    results.sort((x, y) => x.nome.localeCompare(y.nome));
  }
  // equipe=1: quem é DO setor só aparece se estiver cadastrado e ativo em Usuários (Acessos). Sobra de cadastro
  // antigo (sem usuário, ou usuário bloqueado) não aparece em lugar nenhum. Operador de "todos os setores" passa.
  if (setor && c.req.query("equipe") === "1") {
    const norm = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
    const us = await c.env.DB.prepare("SELECT nome, usuario FROM usuarios WHERE COALESCE(bloqueado,0)=0").all<{ nome: string; usuario: string }>();
    const ok = new Set<string>();
    for (const u of us.results || []) { ok.add(norm(u.nome || "")); ok.add(norm(u.usuario || "")); }
    return c.json((results || []).filter((o) => !o.setor || ok.has(norm(o.nome))));
  }
  return c.json(results);
});

operadores.post("/", async (c) => {
  const b = await c.req.json<{ id?: string; nome?: string; senha?: string; setor?: string }>();
  const nome = (b.nome || "").trim();
  const senha = (b.senha || "").trim();
  if (!nome) return c.json({ error: "nome é obrigatório" }, 400);
  if (!senha) return c.json({ error: "senha é obrigatória" }, 400);
  const id = b.id || crypto.randomUUID();
  await c.env.DB.prepare(
    `INSERT INTO operadores (id, nome, senha, setor) VALUES (?, ?, ?, ?)
     ON CONFLICT(nome) DO UPDATE SET senha = excluded.senha, setor = excluded.setor`
  )
    .bind(id, nome, senha, b.setor || null)
    .run();
  return c.json({ id, nome, setor: b.setor || null }, 201);
});

operadores.delete("/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM operadores WHERE id = ?").bind(c.req.param("id")).run();
  return c.json({ ok: true });
});

// COLAR EM MASSA: uma linha = um operador. Colunas por Tab/;/, na ordem
// nome · senha · setor. Nome e senha são obrigatórios (linhas sem os dois são
// ignoradas). Nome repetido faz upsert da senha/setor.
operadores.post("/bulk", async (c) => {
  const b = await c.req.json<{ texto?: string }>().catch(() => ({}) as Record<string, unknown>);
  const linhas = String(b.texto || "").split(/[\r\n]+/).map((s) => s.trim()).filter(Boolean);
  const parsed: { nome: string; senha: string; setor: string | null }[] = [];
  const vistos = new Set<string>();
  let semSenha = 0, total = 0;
  for (const linha of linhas) {
    const p = colsBulk(linha);
    const nome = p[0] || "", senha = p[1] || "";
    if (!nome) continue;
    total++;
    if (!senha) { semSenha++; continue; }
    if (vistos.has(nome.toLowerCase())) continue;
    vistos.add(nome.toLowerCase());
    parsed.push({ nome, senha, setor: p[2] || null });
  }
  if (!parsed.length) return c.json({ error: "nenhum operador válido (nome e senha por linha)", exemplo: "Maria;1234;costura" }, 400);

  const { results: exist } = await c.env.DB.prepare("SELECT nome FROM operadores").all<{ nome: string }>();
  const jaTinha = new Set(exist.map((x) => x.nome.toLowerCase()));
  // Novos = INSERT (podem ser desfeitos); existentes = UPDATE (edição, sem undo).
  const novos = parsed.filter((p) => !jaTinha.has(p.nome.toLowerCase())).map((p) => ({ ...p, id: crypto.randomUUID() }));
  const editar = parsed.filter((p) => jaTinha.has(p.nome.toLowerCase()));
  const stmts = [
    ...novos.map((p) => c.env.DB.prepare("INSERT INTO operadores (id, nome, senha, setor) VALUES (?, ?, ?, ?)").bind(p.id, p.nome, p.senha, p.setor)),
    ...editar.map((p) => c.env.DB.prepare("UPDATE operadores SET senha = ?, setor = ? WHERE nome = ?").bind(p.senha, p.setor, p.nome)),
  ];
  await c.env.DB.batch(stmts);
  return c.json({ total, criados: novos.length, ignorados: total - novos.length, sem_senha: semSenha, ids: novos.map((p) => p.id) }, 201);
});

// ── Usuários (login + permissões de telas) ────────────────────────────────────
export const usuarios = new Hono<{ Bindings: Env }>();

usuarios.get("/", async (c) => {
  // SEGURANÇA: só admin lista usuários, e a resposta NUNCA inclui a senha (nem hash).
  const g = await exigirFuncao(c, "admin.usuarios"); if ("erro" in g) return g.erro;
  const { results } = await c.env.DB.prepare(
    `SELECT u.id, u.nome, u.usuario, u.admin, u.paginas, COALESCE(u.bloqueado,0) AS bloqueado,
            u.setor_principal, COALESCE(u.perm_configurado,0) AS perm_configurado, u.email,
            COALESCE(u.senha_definida,1) AS senha_definida,
            (SELECT MAX(s.criado_em) FROM sessoes s WHERE s.usuario_id = u.id) AS ultimo_acesso
       FROM usuarios u ORDER BY u.nome`
  ).all<{ id: string; nome: string; usuario: string; admin: number; paginas: string; bloqueado: number; setor_principal: string | null; perm_configurado: number; email: string | null; senha_definida: number; ultimo_acesso: string | null }>();
  return c.json(
    // Em vez da senha, devolve só se a senha JÁ foi definida (pro gestor saber quem ainda precisa criar).
    results.map((u) => ({ id: u.id, nome: u.nome, usuario: u.usuario, admin: !!u.admin, paginas: JSON.parse(u.paginas || "[]"), bloqueado: !!u.bloqueado, setor_principal: u.setor_principal || null, perm_configurado: !!u.perm_configurado, email: u.email || null, senha_definida: !!u.senha_definida, ultimo_acesso: u.ultimo_acesso || null }))
  );
});

usuarios.post("/", async (c) => {
  const gU = await exigirFuncaoRigida(c, "admin.usuarios"); if ("erro" in gU) return gU.erro;
  const b = await c.req.json<{ id?: string; nome?: string; usuario?: string; senha?: string; admin?: boolean; paginas?: string[]; email?: string }>();
  const nome = (b.nome || "").trim();
  const usuario = (b.usuario || "").trim().toLowerCase();
  if (!nome || !usuario) return c.json({ error: "nome e usuário são obrigatórios" }, 400);
  const ex = await c.env.DB.prepare("SELECT id, senha FROM usuarios WHERE usuario = ?")
    .bind(usuario)
    .first<{ id: string; senha: string }>();
  // Quem cria a senha é o ADMINISTRADOR (a pessoa não cria a própria fora de um equipamento da fábrica).
  // Editar sem digitar senha mantém a atual (não pede senha à toa). Quando o admin DIGITA uma
  // senha, ela é guardada em HASH (nunca em texto puro).
  if (!b.id && ex) return c.json({ error: "login_em_uso", msg: "Esse login já é de outra pessoa. Escolha outro." }, 409); // novo usuário nunca sobrescreve outro
  if (b.senha && b.senha.trim() && b.senha.trim().length < 8) return c.json({ error: "senha_curta", msg: "A senha precisa ter pelo menos 8 caracteres." }, 400);
  if (!b.id && !ex && !(b.senha || "").trim()) return c.json({ error: "senha_obrigatoria", msg: "Crie a senha do novo usuário." }, 400);
  const senha = b.senha && b.senha.trim() ? await hashSenha(b.senha.trim()) : (ex?.senha || "");
  const id = ex?.id || b.id || crypto.randomUUID();
  // Quem não pode mexer em permissões não mexe nas telas: salvar nome/senha por ele apagava todas as telas da pessoa
  // (a tela manda a lista vazia e grava as permissões num segundo passo, que era recusado).
  const podeTelas = !!gU.u.admin || (await permissoesDoUsuario(c.env, gU.u.id)).funcoes.has("admin.permissoes");
  const atuais = podeTelas ? null : await c.env.DB.prepare("SELECT paginas FROM usuarios WHERE id = ?").bind(id).first<{ paginas: string | null }>();
  const paginas = podeTelas ? JSON.stringify(Array.isArray(b.paginas) ? b.paginas : []) : (atuais?.paginas || "[]");
  const admin = b.admin ? 1 : 0;
  // Só administrador concede admin ou mexe em conta de administrador (quem só tem a função não vira nem rebaixa admin).
  if (!gU.u.admin) {
    const alvo = await c.env.DB.prepare("SELECT admin FROM usuarios WHERE usuario = ? OR id = ?").bind(usuario, b.id || "").first<{ admin: number }>();
    if (admin || alvo?.admin) return c.json({ error: "so_admin_mexe_em_admin" }, 403);
    // ninguém aumenta o próprio acesso, nem dá a outra pessoa uma tela que não tem
    const eu = await c.env.DB.prepare("SELECT paginas FROM usuarios WHERE id=?").bind(gU.u.id).first<{ paginas: string | null }>();
    const antes = await c.env.DB.prepare("SELECT paginas FROM usuarios WHERE usuario = ? OR id = ?").bind(usuario, b.id || "").first<{ paginas: string | null }>();
    const lista = (s?: string | null) => { try { const a = JSON.parse(s || "[]"); return Array.isArray(a) ? (a as string[]) : []; } catch { return []; } };
    const novas = (Array.isArray(b.paginas) ? (b.paginas as string[]) : []).filter((p) => !lista(antes?.paginas).includes(p));
    const minhas = lista(eu?.paginas);
    if (novas.length && (ex?.id === gU.u.id || b.id === gU.u.id || novas.some((p) => !minhas.includes(p))))
      return c.json({ error: "so_admin_amplia_acesso", msg: "Só o administrador pode liberar essas telas." }, 403);
  }
  const email = (b.email || "").trim() || null;
  // Se o admin digitou uma senha aqui, ela já vale (senha_definida=1). Se deixou em branco num
  // usuário novo, senha_definida=0 → a própria pessoa cria a senha no 1º acesso. Em usuário que já
  // existe, deixar em branco NÃO reseta o que já estava.
  const definiuSenha = !!(b.senha && b.senha.trim());
  const senhaDef = definiuSenha ? 1 : 0;
  // Editando alguém que já existe (veio o id) e o LOGIN mudou: atualiza a MESMA conta pelo id.
  // (Antes tentava criar outra linha com o mesmo id e dava Erro 500.)
  const porId = b.id ? await c.env.DB.prepare("SELECT id, usuario, senha FROM usuarios WHERE id = ?").bind(b.id).first<{ id: string; usuario: string; senha: string }>() : null;
  if (porId && porId.usuario !== usuario) {
    if (ex && ex.id !== porId.id) return c.json({ error: "Esse login já é de outra pessoa. Escolha outro." }, 409);
    const senhaN = definiuSenha ? senha : porId.senha;
    await c.env.DB.prepare(
      `UPDATE usuarios SET nome=?, usuario=?, senha=?, admin=?, paginas=?, email=?, senha_definida = CASE WHEN ?=1 THEN 1 ELSE senha_definida END WHERE id=?`
    ).bind(nome, usuario, senhaN, admin, paginas, email, senhaDef, porId.id).run();
    return c.json({ id: porId.id, nome, usuario, admin: !!admin, paginas: JSON.parse(paginas), email }, 201);
  }
  await c.env.DB.prepare(
    `INSERT INTO usuarios (id, nome, usuario, senha, admin, paginas, email, senha_definida) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(usuario) DO UPDATE SET nome = excluded.nome, senha = excluded.senha, admin = excluded.admin,
       paginas = excluded.paginas, email = excluded.email,
       senha_definida = CASE WHEN excluded.senha_definida = 1 THEN 1 ELSE senha_definida END`
  )
    .bind(id, nome, usuario, senha, admin, paginas, email, senhaDef)
    .run();
  // conta nova criada por quem não é administrador nasce sem funções (não herda o acesso "antigo", que pode tudo)
  if (!gU.u.admin && !ex) await c.env.DB.prepare("UPDATE usuarios SET perm_configurado=1 WHERE id=?").bind(id).run();
  return c.json({ id, nome, usuario, admin: !!admin, paginas: JSON.parse(paginas), email }, 201);
});

usuarios.delete("/:id", async (c) => {
  const gD = await exigirFuncaoRigida(c, "admin.usuarios"); if ("erro" in gD) return gD.erro;
  const alvoD = await c.env.DB.prepare("SELECT admin FROM usuarios WHERE id=?").bind(c.req.param("id")).first<{ admin: number }>();
  if (alvoD?.admin && !gD.u.admin) return c.json({ error: "so_admin_mexe_em_admin" }, 403);
  await c.env.DB.prepare("DELETE FROM usuarios WHERE id = ? AND usuario <> 'admin'").bind(c.req.param("id")).run();
  return c.json({ ok: true });
});

// Bloquear / desbloquear acesso (ex-funcionário). Bloquear também APAGA as sessões dele — assim ele
// é deslogado NA HORA, não só no próximo login. O usuário 'admin' nunca pode ser bloqueado.
usuarios.post("/:id/bloquear", async (c) => {
  const gB = await exigirFuncaoRigida(c, "admin.usuarios"); if ("erro" in gB) return gB.erro;
  const alvoB = await c.env.DB.prepare("SELECT admin FROM usuarios WHERE id=?").bind(c.req.param("id")).first<{ admin: number }>();
  if (alvoB?.admin && !gB.u.admin) return c.json({ error: "so_admin_mexe_em_admin" }, 403);
  const id = c.req.param("id");
  const b = await c.req.json<{ bloqueado?: boolean }>().catch(() => ({}) as { bloqueado?: boolean });
  const bloq = b.bloqueado ? 1 : 0;
  await c.env.DB.prepare("UPDATE usuarios SET bloqueado=? WHERE id=? AND usuario <> 'admin'").bind(bloq, id).run();
  if (bloq) await c.env.DB.prepare("DELETE FROM sessoes WHERE usuario_id=?").bind(id).run().catch(() => {}); // derruba a sessão ativa
  return c.json({ ok: true, bloqueado: !!bloq });
});

// NOVA SENHA (admin): a pessoa esqueceu ou nunca teve → o administrador digita a senha nova. Derruba as sessões.
// O usuário 'admin' fixo fica de fora (ele troca a própria senha).
usuarios.post("/:id/resetar-senha", async (c) => {
  const g = await exigirFuncaoRigida(c, "admin.usuarios"); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const alvoR = await c.env.DB.prepare("SELECT admin FROM usuarios WHERE id=?").bind(id).first<{ admin: number }>();
  if (alvoR?.admin && !g.u.admin) return c.json({ error: "so_admin_mexe_em_admin" }, 403);
  const b = await c.req.json<{ senha?: string }>().catch(() => ({}) as { senha?: string });
  const nova = String(b.senha || "").trim();
  if (nova.length < 8) return c.json({ error: "senha_curta", msg: "A senha precisa ter pelo menos 8 caracteres." }, 400);
  const r = await c.env.DB.prepare("UPDATE usuarios SET senha=?, pin_hash=NULL, senha_definida=1, senha_atualizada_em=datetime('now') WHERE id=? AND usuario <> 'admin'").bind(await hashSenha(nova), id).run();
  await c.env.DB.prepare("DELETE FROM sessoes WHERE usuario_id=?").bind(id).run().catch(() => {});
  return c.json({ ok: !!(r as { meta?: { changes?: number } }).meta?.changes || true });
});

// Monta a resposta de login: cria a SESSÃO (crachá) e devolve o usuário + permissões finas.
async function respostaLogin(c: Context<{ Bindings: Env }>, row: { id: string; nome: string; usuario: string; admin: number; paginas: string }) {
  const token = crypto.randomUUID() + crypto.randomUUID().replace(/-/g, "");
  const eq = await equipamentoDe(c.env, c);
  const noEquipamento = !!eq && !!eq.ativo && (await modosAtivos(c.env));
  if (noEquipamento && !row.admin) {
    // Em equipamento cadastrado a sessão dura um expediente. Sem autorização para vários aparelhos, a do outro cai.
    const multi = await c.env.DB.prepare("SELECT COALESCE(multi_sessao,0) AS m FROM usuarios WHERE id=?").bind(row.id).first<{ m: number }>();
    if (!multi?.m) await c.env.DB.prepare("DELETE FROM sessoes WHERE usuario_id=? AND equipamento_id IS NOT NULL AND equipamento_id<>?").bind(row.id, eq!.id).run();
  }
  await c.env.DB.prepare("INSERT INTO sessoes (token, usuario_id, expira_em, equipamento_id, identificado_em) VALUES (?, ?, datetime('now', ?), ?, datetime('now'))")
    .bind(token, row.id, noEquipamento ? `+${SESSAO_SEM_SINAL_HORAS} hours` : "+30 days", noEquipamento ? eq!.id : null).run();
  await registrar(c.env, { usuario_id: row.id, usuario: row.nome, eq, acao: "entrou" });
  await c.env.DB.prepare("DELETE FROM sessoes WHERE expira_em < datetime('now')").run().catch(() => {});
  c.header("Set-Cookie", setCookieSessao(token), { append: true });   // cookie HttpOnly pras imagens/downloads
  const p = await permissoesDoUsuario(c.env, row.id).catch(() => null);
  return c.json({
    ok: true,
    token,
    user: {
      id: row.id, nome: row.nome, usuario: row.usuario, admin: !!row.admin,
      paginas: JSON.parse(row.paginas || "[]"),
      setor_principal: p?.setorPrincipal ?? null,
      perm_configurado: p?.configurado ?? false,
      funcoes: p ? [...p.funcoes] : [],
      setores: p ? [...p.setores.entries()].map(([setor_id, v]) => ({ setor_id, ver: v.ver, editar: v.editar })) : [],
    },
  });
}

// PÚBLICO (tela de login): nomes das pessoas de um setor, pra aparecerem como
// botões no login do computador daquele setor. Só devolve nome + usuário (nada
// sensível) de quem está ativo e tem aquele setor como PRINCIPAL (definido em Acessos).
usuarios.get("/por-setor", async (c) => {
  const setor = (c.req.query("setor") || "").trim().toLowerCase();
  if (!setor) return c.json([]);
  const { results } = await c.env.DB.prepare(
    "SELECT nome, usuario FROM usuarios WHERE LOWER(COALESCE(setor_principal,'')) = ? AND COALESCE(bloqueado,0)=0 AND usuario <> 'setup' ORDER BY nome"
  ).bind(setor).all<{ nome: string; usuario: string }>();
  return c.json(results);
});

usuarios.post("/login", async (c) => {
  const b = await c.req.json<{ usuario?: string; senha?: string }>().catch(() => ({}) as { usuario?: string; senha?: string });
  const usuario = (b.usuario || "").trim().toLowerCase();
  const row = await c.env.DB.prepare("SELECT id, nome, usuario, senha, admin, paginas, COALESCE(bloqueado,0) AS bloqueado, COALESCE(senha_definida,1) AS senha_definida, pin_hash FROM usuarios WHERE usuario = ?")
    .bind(usuario)
    .first<{ pin_hash: string | null; id: string; nome: string; usuario: string; senha: string; admin: number; paginas: string; bloqueado: number; senha_definida: number }>();
  if (!row) return c.json({ ok: false }, 401);
  if (row.bloqueado) return c.json({ ok: false, bloqueado: true, erro: "Acesso bloqueado. Fale com o administrador." }, 403);
  const senhaInformada = (b.senha || "").trim();
  // PRIMEIRO ACESSO: usuário sem senha definida OU com senha salva VAZIA → precisa CRIAR uma senha
  // agora (não dá pra entrar com senha vazia). Fecha o buraco do "login com senha vazia".
  if (!row.senha_definida || (!String(row.senha || "").trim() && !row.pin_hash)) {
    // Só em equipamento cadastrado da fábrica a própria pessoa ainda cria a senha; pela internet, não.
    if (!(await emEquipamento(c))) return c.json({ ok: false, bloqueado: true, erro: "Seu acesso ainda não tem senha. Peça ao administrador." }, 403);
    return c.json({ ok: false, primeiro_acesso: true, nome: row.nome, usuario: row.usuario });
  }
  // Senha em branco nunca loga (mesma mensagem genérica de senha errada).
  if (!senhaInformada) return c.json({ ok: false }, 401);
  const eq: Equipamento | null = await equipamentoDe(c.env, c);
  const origem = origemDe(c, eq);
  if (await travado(c.env, usuario, origem)) return c.json({ ok: false, bloqueado: true, erro: MSG_TRAVADO }, 429);
  // A senha de sempre vale em qualquer lugar; a numérica, só em equipamento cadastrado (e nunca para o Master).
  const conta = await lerConta(c.env, usuario);
  const ok = !!conta && (await confereCredencial(conta, senhaInformada, (await modosAtivos(c.env)) ? eq : null));
  await anotarTentativa(c.env, usuario, origem, ok, "login");
  if (!ok) return c.json({ ok: false }, 401);
  // Trava "só na fábrica" (desligada por padrão): depois de conferir a senha, quem não é administrador precisa estar em equipamento cadastrado.
  if (!row.admin && (await soEquipamentoAtivo(c.env)) && !(await emEquipamento(c))) return c.json({ ok: false, bloqueado: true, fora_da_fabrica: true, erro: MSG_FORA_DA_FABRICA }, 403);
  const guardada = String(row.senha || "");
  if (guardada && !ehHash(guardada) && guardada === senhaInformada) {
    try { await c.env.DB.prepare("UPDATE usuarios SET senha=? WHERE id=?").bind(await hashSenha(senhaInformada), row.id).run(); } catch { /* migra na próxima */ }
  }
  return respostaLogin(c, row);
});

// SAIR: encerra a sessão DE VERDADE — apaga o "crachá" do banco (vale pra Bearer E cookie) e
// limpa o cookie. Importante em PC compartilhado: depois do "Sair", ninguém entra na sessão antiga.
usuarios.post("/logout", async (c) => {
  const auth = c.req.header("authorization") || "";
  const token = (auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : (c.req.header("x-auth-token") || "").trim())
    || lerCookie(c.req.header("cookie"), COOKIE_SESSAO);
  if (token) await c.env.DB.prepare("DELETE FROM sessoes WHERE token = ?").bind(token).run().catch(() => {});
  c.header("Set-Cookie", apagarCookieSessao(), { append: true });
  return c.json({ ok: true });
});

// SAIR POR INATIVIDADE (PC compartilhado): minutos sem uso até sair sozinho. Padrão 3; 0 = desligado.
// Lido pelo navegador ao iniciar a sessão. Só o administrador muda (Ferramentas no cabeçalho).
const SESSAO_INATIVA_PADRAO = 3;
usuarios.get("/sessao-inativa", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "nao_autenticado", relogar: true }, 401);
  const r = await c.env.DB.prepare("SELECT valor FROM config WHERE chave='sessao_inativa_min'").first<{ valor: string | null }>().catch(() => null);
  const n = r?.valor == null || r.valor === "" ? SESSAO_INATIVA_PADRAO : Number(r.valor);
  return c.json({ min: Number.isFinite(n) && n >= 0 ? Math.min(Math.floor(n), 240) : SESSAO_INATIVA_PADRAO });
});
usuarios.put("/sessao-inativa", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "nao_autenticado", relogar: true }, 401);
  if (!u.admin) return c.json({ error: "Só o administrador muda isto." }, 403);
  const b = await c.req.json<{ min?: number }>().catch(() => ({}) as { min?: number });
  const n = Math.max(0, Math.min(240, Math.floor(Number(b.min)) || 0));
  await c.env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES ('sessao_inativa_min', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=excluded.atualizado_em").bind(String(n)).run();
  return c.json({ ok: true, min: n });
});

// PRIMEIRO ACESSO: a pessoa define a própria senha. Só funciona enquanto senha_definida=0 (o admin
// criou o usuário e ainda ninguém entrou). Depois disso, só troca de senha pelo admin.
/** A chamada veio de um equipamento cadastrado e ativo da fábrica? */
async function emEquipamento(c: Context<{ Bindings: Env }>): Promise<boolean> {
  const eq = await equipamentoDe(c.env, c);
  return !!eq && !!eq.ativo && (await modosAtivos(c.env));
}

usuarios.post("/definir-senha", async (c) => {
  const b = await c.req.json<{ usuario?: string; senha?: string }>().catch(() => ({}) as { usuario?: string; senha?: string });
  const usuario = (b.usuario || "").trim().toLowerCase();
  const senha = (b.senha || "").trim();
  // Em equipamento cadastrado da fábrica, o primeiro acesso já pode criar a senha NUMÉRICA.
  const eq = await equipamentoDe(c.env, c);
  if (!(await emEquipamento(c))) return c.json({ ok: false, erro: "Peça a senha ao administrador." }, 403);
  const numerica = !!eq && /^[0-9]+$/.test(senha);
  if (!numerica && senha.length < 8) return c.json({ ok: false, erro: "A senha precisa ter pelo menos 8 caracteres." }, 400);
  if (numerica && problemaDoPin(senha)) return c.json({ ok: false, erro: problemaDoPin(senha) }, 400);
  const row = await c.env.DB.prepare("SELECT id, nome, usuario, admin, paginas, COALESCE(bloqueado,0) AS bloqueado, COALESCE(senha_definida,1) AS senha_definida FROM usuarios WHERE usuario = ?")
    .bind(usuario)
    .first<{ id: string; nome: string; usuario: string; admin: number; paginas: string; bloqueado: number; senha_definida: number }>();
  if (!row) return c.json({ ok: false }, 401);
  if (row.bloqueado) return c.json({ ok: false, bloqueado: true, erro: "Acesso bloqueado. Fale com o administrador." }, 403);
  if (row.senha_definida) return c.json({ ok: false, ja_definida: true, erro: "Este usuário já tem senha. Faça login normalmente." }, 400);
  if (numerica && row.admin) return c.json({ ok: false, erro: "O Master precisa de senha forte (8 caracteres ou mais)." }, 400);
  const coluna = numerica ? "pin_hash" : "senha";
  await c.env.DB.prepare(`UPDATE usuarios SET ${coluna} = ?, senha_definida = 1, senha_atualizada_em = datetime('now') WHERE id = ?`).bind(await hashSenha(senha), row.id).run();
  return respostaLogin(c, row);
});

// TROCA DE SENHA (self-service): o próprio funcionário LOGADO troca a senha, informando a atual.
// Diferente de /definir-senha (que é só o 1º acesso, sem senha anterior). Carimba senha_atualizada_em.
usuarios.post("/trocar-senha", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ ok: false, erro: "nao_autenticado" }, 401);
  const b = await c.req.json<{ senha_atual?: string; nova?: string }>().catch(() => ({} as { senha_atual?: string; nova?: string }));
  const atual = String(b.senha_atual || "");
  const nova = String(b.nova || "").trim();
  if (nova.length < 8) return c.json({ ok: false, erro: "A nova senha precisa ter pelo menos 8 caracteres." }, 400);
  const row = await c.env.DB.prepare("SELECT id, COALESCE(senha,'') AS senha FROM usuarios WHERE id = ?").bind(u.id).first<{ id: string; senha: string }>();
  if (!row) return c.json({ ok: false }, 401);
  const guardada = row.senha || "";
  // Se já tem senha, confere a ATUAL (hash novo ou texto antigo). Sem senha definida ainda: aceita criar.
  if (guardada) {
    const okAtual = ehHash(guardada) ? await conferirSenha(atual, guardada) : (guardada === atual);
    if (!okAtual) return c.json({ ok: false, erro: "Senha atual incorreta." }, 401);
  }
  if (nova === atual) return c.json({ ok: false, erro: "A nova senha precisa ser diferente da atual." }, 400);
  await c.env.DB.prepare("UPDATE usuarios SET senha = ?, senha_definida = 1, senha_atualizada_em = datetime('now') WHERE id = ?").bind(await hashSenha(nova), row.id).run();
  return c.json({ ok: true });
});

// ── ATALHOS personalizados do cabeçalho (Etapa 2) — guardados no BANCO, por usuário ──────────
// Só armazena a lista ORDENADA de chaves (rotas); o front resolve rótulo/ícone e filtra por permissão.
const lerLista = (s: unknown): string[] => { try { const a = JSON.parse(String(s || "[]")); return Array.isArray(a) ? a.filter((x) => typeof x === "string").slice(0, 40) : []; } catch { return []; } };

// Atalhos do usuário LOGADO: a personalização dele; se não tiver, o padrão do setor; senão vazio.
usuarios.get("/atalhos", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ erro: "nao_autenticado" }, 401);
  const row = await c.env.DB.prepare("SELECT atalhos, oculto FROM usuario_atalhos WHERE usuario_id=?").bind(u.id).first<{ atalhos: string; oculto: number }>().catch(() => null);
  if (row) return c.json({ atalhos: lerLista(row.atalhos), oculto: !!row.oculto, origem: "pessoal" });
  const ur = await c.env.DB.prepare("SELECT COALESCE(setor_principal,'') AS setor FROM usuarios WHERE id=?").bind(u.id).first<{ setor: string }>().catch(() => null);
  const setor = String(ur?.setor || "").trim();
  if (setor) {
    const sr = await c.env.DB.prepare("SELECT atalhos FROM setor_atalhos WHERE setor=?").bind(setor).first<{ atalhos: string }>().catch(() => null);
    if (sr) return c.json({ atalhos: lerLista(sr.atalhos), oculto: false, origem: "setor" });
  }
  return c.json({ atalhos: [], oculto: false, origem: "vazio" });
});

// Salva a personalização do usuário LOGADO (vira "pessoal" — não é mais mexido pelo padrão do setor).
usuarios.post("/atalhos", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ erro: "nao_autenticado" }, 401);
  const b = await c.req.json<{ atalhos?: unknown; oculto?: unknown }>().catch(() => ({} as { atalhos?: unknown; oculto?: unknown }));
  const atalhos = lerLista(JSON.stringify(Array.isArray(b.atalhos) ? b.atalhos : []));
  const oculto = b.oculto ? 1 : 0;
  await c.env.DB.prepare("INSERT INTO usuario_atalhos (usuario_id, atalhos, oculto, atualizado_em) VALUES (?,?,?,datetime('now')) ON CONFLICT(usuario_id) DO UPDATE SET atalhos=excluded.atalhos, oculto=excluded.oculto, atualizado_em=datetime('now')").bind(u.id, JSON.stringify(atalhos), oculto).run();
  return c.json({ ok: true });
});

// Restaura o padrão (apaga a personalização → volta a seguir o padrão do setor).
usuarios.post("/atalhos/restaurar", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ erro: "nao_autenticado" }, 401);
  await c.env.DB.prepare("DELETE FROM usuario_atalhos WHERE usuario_id=?").bind(u.id).run();
  return c.json({ ok: true });
});

// Padrão por SETOR (só Master/admin): ler e salvar.
usuarios.get("/atalhos-setor/:setor", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u?.admin) return c.json({ erro: "so_admin" }, 403);
  const setor = c.req.param("setor");
  const sr = await c.env.DB.prepare("SELECT atalhos FROM setor_atalhos WHERE setor=?").bind(setor).first<{ atalhos: string }>().catch(() => null);
  return c.json({ setor, atalhos: lerLista(sr?.atalhos) });
});
usuarios.post("/atalhos-setor", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u?.admin) return c.json({ erro: "so_admin" }, 403);
  const b = await c.req.json<{ setor?: unknown; atalhos?: unknown }>().catch(() => ({} as { setor?: unknown; atalhos?: unknown }));
  const setor = String(b.setor || "").trim().slice(0, 60);
  if (!setor) return c.json({ erro: "setor_invalido" }, 400);
  const atalhos = lerLista(JSON.stringify(Array.isArray(b.atalhos) ? b.atalhos : []));
  await c.env.DB.prepare("INSERT INTO setor_atalhos (setor, atalhos, atualizado_em) VALUES (?,?,datetime('now')) ON CONFLICT(setor) DO UPDATE SET atalhos=excluded.atalhos, atualizado_em=datetime('now')").bind(setor, JSON.stringify(atalhos)).run();
  return c.json({ ok: true });
});

// Valida a senha do operador selecionado (usado ao iniciar produção).
operadores.post("/validar", async (c) => {
  const b = await c.req.json<{ id?: string; senha?: string }>();
  if ((b.id || "").startsWith("u:")) {   // usuário do Acessos: vale a senha do login (mesmo hash do /login)
    const ur = await c.env.DB.prepare("SELECT nome, senha FROM usuarios WHERE id = ? AND COALESCE(bloqueado,0)=0").bind((b.id || "").slice(2)).first<{ nome: string; senha: string }>();
    const g = String(ur?.senha || ""), inf = String(b.senha || "").trim(), uid = (b.id || "").slice(2);
    // Mesma trava de tentativas do login; a senha numérica vale nos equipamentos cadastrados.
    const origem = origemDe(c, await equipamentoDe(c.env, c)), chave = "op:" + uid;
    if (await travado(c.env, chave, origem)) return c.json({ ok: false }, 429);
    const certa = !!ur && !!inf && ((!!g && (ehHash(g) ? await conferirSenha(inf, g) : g === inf)) || (await confereNumerica(c.env, c, uid, inf)));
    await anotarTentativa(c.env, chave, origem, certa, "operador");
    if (!certa) return c.json({ ok: false }, 401);
    return c.json({ ok: true, nome: ur!.nome });
  }
  const row = await c.env.DB.prepare("SELECT nome, senha FROM operadores WHERE id = ?")
    .bind(b.id || "")
    .first<{ nome: string; senha: string }>();
  if (!row || row.senha !== (b.senha || "")) return c.json({ ok: false }, 401);
  return c.json({ ok: true, nome: row.nome });
});
