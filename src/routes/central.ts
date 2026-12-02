import { Hono } from "hono";
import type { Env } from "../index";
import { exigirAlgumaPagina } from "../permissoes";
import { carregarAgrupa, modeloCom, medidaDaDescricao } from "../produto-visibilidade";
import { formatarComposicao } from "../composicao";

// CENTRAL DE PRODUTOS — uma linha por MODELO (número do código no Syntech; mesma regra da Gestão de Catálogos).
// Etapa 1: lista + Dados gerais + Cores e tamanhos. LÊ as tabelas atuais (erp_produtos, produtos, modelo_tamanhos,
// produto_insumos, catalogo_modelo) e só GRAVA em central_modelo (galga, especificação do fio, situação).
// Nada de custo/preço aqui (etapa própria, restrita ao Master).
export const central = new Hono<{ Bindings: Env }>();

const PAGINAS = ["cadastros", "produtos"];
const limpaNome = (n: string) => String(n || "").replace(/^\s*(ALMOFADAS?|CAPAS?|PESEIRAS?|MANTAS?|KITS?)\s+/i, "").replace(/\s+(KING|QUEEN|MANTA)\b.*$/i, "").replace(/\s*\+.*$/, "").trim();
const norm = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
const normTam = (s: unknown) => norm(s).replace(/\s/g, "").replace(/,/g, ".");

type ErpRow = { ref: string; nome: string | null; classe: string | null; grupo: string | null; tamanhos: string | null; cores: string | null; composicao: string | null; fios: string | null; inativo: number | null; preco_atacado: number | null };
type LocalRow = { id: string; ref: string | null; nome: string; tamanho: string | null; cor: string | null; ativo: number; tipo: string | null };

async function carregarBase(env: Env) {
  const erp = (await env.DB.prepare("SELECT ref, nome, classe, grupo, tamanhos, cores, composicao, fios, inativo, preco_atacado FROM erp_produtos").all<ErpRow>()).results || [];
  const locais = (await env.DB.prepare("SELECT id, ref, nome, tamanho, cor, ativo, tipo FROM produtos").all<LocalRow>()).results || [];
  const insumos = (await env.DB.prepare("SELECT produto_id, COUNT(*) AS n FROM produto_insumos GROUP BY produto_id").all<{ produto_id: string; n: number }>().catch(() => ({ results: [] as { produto_id: string; n: number }[] }))).results || [];
  const agr = await carregarAgrupa(env);
  const fotosBase = String((await env.DB.prepare("SELECT valor FROM config WHERE chave='erp_fotos_base'").first<{ valor: string | null }>().catch(() => null))?.valor || "https://bigtricot.syntechsistemas.com").replace(/\/+$/, "");
  return { erp, locais, comInsumo: new Map(insumos.map((i) => [i.produto_id, i.n])), agr, fotosBase };
}

// Monta os modelos. Códigos fora do padrão (com espaço) não entram (ficam como Pendente na Gestão de Catálogos).
function agrupar(b: Awaited<ReturnType<typeof carregarBase>>) {
  const mapa = new Map<string, { modelo: string; erp: ErpRow[]; locais: LocalRow[] }>();
  const pega = (m: string) => { let x = mapa.get(m); if (!x) { x = { modelo: m, erp: [], locais: [] }; mapa.set(m, x); } return x; };
  for (const p of b.erp) { const r = String(p.ref || ""); if (!r || /\s/.test(r)) continue; pega(modeloCom(b.agr, r)).erp.push(p); }
  for (const l of b.locais) { const r = String(l.ref || ""); if (!r || /\s/.test(r)) continue; pega(modeloCom(b.agr, r)).locais.push(l); }
  return mapa;
}

function composDoModelo(erp: ErpRow[]): string {
  const set = new Set<string>();
  for (const p of erp) { const t = formatarComposicao(p.composicao); if (t && !/diversos|a definir/i.test(t)) set.add(t); }
  if (set.size === 0) return "A definir";
  return set.size === 1 ? [...set][0] : "Varia por peça";
}

function nomeDoModelo(x: { erp: ErpRow[]; locais: LocalRow[] }): string {
  const nomes = x.erp.map((p) => limpaNome(String(p.nome || ""))).concat(x.locais.map((l) => limpaNome(l.nome))).filter(Boolean);
  return nomes.sort((a, b) => a.length - b.length)[0] || "";
}

// LISTA (uma linha por modelo).
central.get("/modelos", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  const b = await carregarBase(c.env);
  const extras = new Map(((await c.env.DB.prepare("SELECT modelo, galga, situacao FROM central_modelo").all<{ modelo: string; galga: string | null; situacao: string }>().catch(() => ({ results: [] as { modelo: string; galga: string | null; situacao: string }[] }))).results || []).map((e) => [e.modelo, e]));
  const itens = [...agrupar(b).values()].map((x) => {
    const ativos = x.locais.filter((l) => l.ativo);
    const comFicha = ativos.filter((l) => (b.comInsumo.get(l.id) || 0) > 0).length;
    const ficha = ativos.length === 0 ? "sem" : comFicha === ativos.length ? "completa" : comFicha > 0 ? "parcial" : "sem";
    const primeiro = x.erp.find((p) => !p.inativo) || x.erp[0];
    const ex = extras.get(x.modelo);
    return {
      modelo: x.modelo,
      nome: nomeDoModelo(x),
      referencia: x.modelo,
      composicao: composDoModelo(x.erp),
      galga: ex?.galga || "",
      variacoes: ativos.length || x.erp.filter((p) => !p.inativo).length,
      ficha,
      preco: "pendente",
      situacao: ex?.situacao || (x.erp.length && x.erp.every((p) => p.inativo) ? "inativo" : "ativo"),
      foto: primeiro && primeiro.classe ? `${b.fotosBase}/${encodeURIComponent(primeiro.classe)}/${encodeURIComponent(primeiro.ref)}.jpg` : "",
      grupo: String(primeiro?.grupo || ""),
    };
  }).filter((m) => m.nome || m.variacoes).sort((a, z) => a.nome.localeCompare(z.nome, "pt"));
  return c.json({ itens });
});

// DETALHE de um modelo (Dados gerais + Cores e tamanhos).
central.get("/modelo/:modelo", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  const modelo = decodeURIComponent(c.req.param("modelo"));
  const b = await carregarBase(c.env);
  const x = agrupar(b).get(modelo);
  if (!x) return c.json({ error: "modelo_nao_encontrado" }, 404);
  const ex = await c.env.DB.prepare("SELECT galga, especificacao_fio, situacao, atualizado_em, atualizado_por FROM central_modelo WHERE modelo=?").bind(modelo).first<{ galga: string | null; especificacao_fio: string | null; situacao: string; atualizado_em: string | null; atualizado_por: string | null }>().catch(() => null);
  const cat = await c.env.DB.prepare("SELECT c.nome AS categoria, co.nome AS colecao FROM catalogo_modelo m LEFT JOIN catalogo_categoria c ON c.id=m.categoria_id LEFT JOIN catalogo_colecao co ON co.id=m.colecao_id WHERE m.modelo=?").bind(modelo).first<{ categoria: string | null; colecao: string | null }>().catch(() => null);
  const nome = nomeDoModelo(x);
  // peso/tempo já cadastrados por modelo × tamanho (casa pelo NOME do modelo e pela medida; sem casar = vazio)
  const mt = (await c.env.DB.prepare("SELECT modelo_nome, tamanho, peso, tempo FROM modelo_tamanhos").all<{ modelo_nome: string; tamanho: string; peso: number | null; tempo: number | null }>().catch(() => ({ results: [] as { modelo_nome: string; tamanho: string; peso: number | null; tempo: number | null }[] }))).results || [];
  const pesoDe = (tam: string) => { const r = mt.find((m) => norm(m.modelo_nome) === norm(nome) && normTam(m.tamanho) === normTam(tam)); return r ? { peso: r.peso, tempo: r.tempo } : { peso: null, tempo: null }; };
  const sy = x.erp.map((p) => {
    let tams: string[] = []; let cores: string[] = [];
    try { tams = (JSON.parse(p.tamanhos || "[]") as unknown[]).map((t) => (typeof t === "string" ? t : String((t as { medida?: string; tamanho?: string })?.medida || (t as { tamanho?: string })?.tamanho || ""))).filter(Boolean); } catch { /* sem tamanhos */ }
    if (!tams.length) { const md = medidaDaDescricao(String(p.nome || "")); if (md) tams = [md]; }
    try { cores = (JSON.parse(p.cores || "[]") as { nome?: string }[]).map((k) => String(k?.nome || "")).filter(Boolean); } catch { /* sem cores */ }
    return { ref: String(p.ref).trim(), nome: String(p.nome || "").trim(), classe: String(p.classe || ""), grupo: String(p.grupo || ""), tamanhos: tams, cores, composicao: formatarComposicao(p.composicao) || "A definir", preco_atacado: p.preco_atacado, inativo: !!p.inativo };
  }).sort((a, z) => a.ref.localeCompare(z.ref, "pt", { numeric: true }));
  const variacoes = x.locais.map((l) => ({
    id: l.id, codigo: String(l.ref || "").trim(), cor: l.cor || "", tamanho: l.tamanho || "", ativo: !!l.ativo, tipo: l.tipo || "avulso",
    materiais: b.comInsumo.get(l.id) || 0, ...pesoDe(l.tamanho || ""),
  })).sort((a, z) => a.codigo.localeCompare(z.codigo, "pt", { numeric: true }));
  const primeiro = sy.find((s) => !s.inativo) || sy[0];
  return c.json({
    modelo, nome,
    foto: primeiro && primeiro.classe ? `${b.fotosBase}/${encodeURIComponent(primeiro.classe)}/${encodeURIComponent(primeiro.ref)}.jpg` : "",
    syntech: sy, variacoes,
    categoria: cat?.categoria || "", colecao: cat?.colecao || "",
    galga: ex?.galga || "", especificacao_fio: ex?.especificacao_fio || "", situacao: ex?.situacao || "ativo",
    atualizado_em: ex?.atualizado_em || null, atualizado_por: ex?.atualizado_por || null,
  });
});

// Grava só os dados da Big Tricot (galga, especificação do fio, situação). Não mexe em Syntech nem em outros cadastros.
central.put("/modelo/:modelo", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  const modelo = decodeURIComponent(c.req.param("modelo"));
  const b = await c.req.json<{ galga?: string; especificacao_fio?: string; situacao?: string }>().catch(() => ({} as { galga?: string; especificacao_fio?: string; situacao?: string }));
  const sit = b.situacao === "inativo" ? "inativo" : "ativo";
  await c.env.DB.prepare(
    `INSERT INTO central_modelo (modelo, galga, especificacao_fio, situacao, atualizado_em, atualizado_por) VALUES (?,?,?,?,datetime('now'),?)
     ON CONFLICT(modelo) DO UPDATE SET galga=excluded.galga, especificacao_fio=excluded.especificacao_fio, situacao=excluded.situacao, atualizado_em=excluded.atualizado_em, atualizado_por=excluded.atualizado_por`
  ).bind(modelo, String(b.galga || "").trim().slice(0, 20), String(b.especificacao_fio || "").trim().slice(0, 300), sit, g.u.nome || g.u.id).run();
  return c.json({ ok: true });
});

// ─────────── FICHA DE MATERIAIS por TAMANHO (etapa 2) ───────────
// Usa a MESMA tabela da ficha atual (produto_insumos, 1 ficha por variação/produto) — a baixa automática não muda.
// Na Central a ficha é editada por TAMANHO: ao salvar, vale para todas as variações (cores) daquele tamanho do modelo.
type FichaLinha = { insumo_id: string | null; nome: string; tipo: string; qtd_por_unidade: number; unidade: string; observacao: string };
const sigLinhas = (ls: FichaLinha[]) => JSON.stringify(ls.map((l) => [l.insumo_id || "", norm(l.nome), norm(l.tipo), Number(l.qtd_por_unidade) || 0, norm(l.unidade)]));

async function variacoesDoModelo(env: Env, modelo: string) {
  const b = await carregarBase(env);
  const x = agrupar(b).get(modelo);
  return x ? x.locais.filter((l) => l.ativo) : null;
}

central.get("/modelo/:modelo/ficha", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  const modelo = decodeURIComponent(c.req.param("modelo"));
  const vars = await variacoesDoModelo(c.env, modelo);
  if (!vars) return c.json({ error: "modelo_nao_encontrado" }, 404);
  const ids = vars.map((v) => v.id);
  const linhasDe = new Map<string, FichaLinha[]>();
  if (ids.length) {
    const rows = (await c.env.DB.prepare(`SELECT produto_id, insumo_id, nome, tipo, qtd_por_unidade, unidade, observacao FROM produto_insumos WHERE produto_id IN (${ids.map(() => "?").join(",")}) ORDER BY rowid`).bind(...ids).all<{ produto_id: string; insumo_id: string | null; nome: string; tipo: string | null; qtd_por_unidade: number; unidade: string | null; observacao: string | null }>()).results || [];
    for (const r of rows) { const a = linhasDe.get(r.produto_id) || []; a.push({ insumo_id: r.insumo_id || null, nome: r.nome, tipo: r.tipo || "", qtd_por_unidade: Number(r.qtd_por_unidade) || 0, unidade: r.unidade || "", observacao: r.observacao || "" }); linhasDe.set(r.produto_id, a); }
  }
  const grupos = new Map<string, { tamanho: string; variacoes: { id: string; codigo: string; cor: string }[] }>();
  for (const v of vars) {
    const k = normTam(v.tamanho);
    const gp = grupos.get(k) || { tamanho: v.tamanho || "(sem tamanho)", variacoes: [] };
    gp.variacoes.push({ id: v.id, codigo: String(v.ref || "").trim(), cor: v.cor || "" });
    grupos.set(k, gp);
  }
  const tamanhos = [...grupos.values()].map((gp) => {
    const comFicha = gp.variacoes.filter((v) => (linhasDe.get(v.id) || []).length > 0);
    const base = comFicha.length ? linhasDe.get(comFicha[0].id)! : [];
    const ref = sigLinhas(base);
    const divergentes = gp.variacoes.filter((v) => sigLinhas(linhasDe.get(v.id) || []) !== ref).map((v) => v.codigo + (v.cor ? " · " + v.cor : ""));
    return { tamanho: gp.tamanho, variacoes: gp.variacoes, linhas: base, divergentes };
  }).sort((a, z) => a.tamanho.localeCompare(z.tamanho, "pt", { numeric: true }));
  return c.json({ tamanhos });
});

central.put("/modelo/:modelo/ficha", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  const modelo = decodeURIComponent(c.req.param("modelo"));
  const b = await c.req.json<{ tamanho?: string; itens?: Partial<FichaLinha>[] }>().catch(() => ({} as { tamanho?: string; itens?: Partial<FichaLinha>[] }));
  const vars = await variacoesDoModelo(c.env, modelo);
  if (!vars) return c.json({ error: "modelo_nao_encontrado" }, 404);
  const alvo = vars.filter((v) => normTam(v.tamanho) === normTam(b.tamanho));
  if (!alvo.length) return c.json({ error: "tamanho_invalido" }, 400);
  const itens = (b.itens || []).filter((i) => String(i.nome || "").trim());
  const stmts: D1PreparedStatement[] = [];
  for (const v of alvo) {
    stmts.push(c.env.DB.prepare("DELETE FROM produto_insumos WHERE produto_id = ?").bind(v.id));
    for (const l of itens) {
      stmts.push(c.env.DB.prepare("INSERT INTO produto_insumos (id, produto_id, insumo_id, nome, tipo, qtd_por_unidade, unidade, observacao) VALUES (?,?,?,?,?,?,?,?)")
        .bind(crypto.randomUUID(), v.id, l.insumo_id || null, String(l.nome).trim().slice(0, 120), String(l.tipo || "").trim().slice(0, 40) || null, Math.max(0, Number(l.qtd_por_unidade) || 0), String(l.unidade || "").trim().slice(0, 12) || null, String(l.observacao || "").trim().slice(0, 200) || null));
    }
  }
  stmts.push(c.env.DB.prepare("INSERT INTO produtos_log (id, tipo, descricao, usuario, ref_id) VALUES (?,?,?,?,?)")
    .bind(crypto.randomUUID(), "ficha", `Ficha técnica (Central) modelo ${modelo} · ${b.tamanho}: ${itens.length} material(is) em ${alvo.length} variação(ões)`, g.u.nome || null, alvo[0].id));
  await c.env.DB.batch(stmts);
  return c.json({ ok: true, variacoes: alvo.length, total: itens.length });
});
