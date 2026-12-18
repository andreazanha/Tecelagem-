// FICHA TÉCNICA (Fase 3) — uma ficha por modelo + tipo + tamanho, com rascunho, versões aprovadas imutáveis e histórico.
// SÓ tabelas novas (migrations/0330). Não altera Syntech, estoque, baixa, etiquetas, romaneios nem pagamentos.
// Custo: só administrador vê e grava. Aprovar: administrador ou a função "fichas.aprovar".
import { Hono } from "hono";
import type { Env } from "../index";
import { exigirAlgumaPagina, permissoesDoUsuario } from "../permissoes";
import { linhasFichaLista } from "./central";

export const fichaTecnica = new Hono<{ Bindings: Env }>();
const PAGINAS = ["cadastros", "produtos"];
const ABAS = ["geral", "producao", "materiais", "acabamentos", "composicao"] as const;
type Aba = (typeof ABAS)[number];

type Mat = { fonte: "material" | "fio"; ref_id: string; tipo: string; qtd: number | null; perda_pct: number | null; obs: string };
type Acab = { tipo: string; qtd: number | null; medida: string; posicao: string; material_id: string; servico: string; obs: string };
export type FichaDados = {
  geral: { colecao: string; categoria: string; descricao_tecnica: string; setor_tecelagem: string; programa_maquina: string; obs_fabricacao: string };
  producao: { maquina: string; galga: string; parte: string; programa: string; tempo_tecelagem: number | null; qtd_partes: number | null; peso_parte: number | null; peso_total: number | null; tempo_passadoria: number | null; tempo_corte: number | null; tempo_revisao: number | null; obs_tecnicas: string; instrucoes: string };
  materiais: Mat[];
  acabamentos: Acab[];
  composicao: { excecoes: { cor: string; motivo: string; fibras: { fibra: string; perc: number }[] }[] };
  custos: { passadoria: number | null; corte: number | null; costura: number | null; embalagem: number | null; acabamento: number | null; outros: number | null };
};

const txt = (v: unknown, max = 400) => String(v ?? "").trim().slice(0, max);
const num = (v: unknown): number | null => { if (v === null || v === undefined || v === "") return null; const x = Number(String(v).replace(",", ".")); return Number.isFinite(x) && x >= 0 ? x : null; };
const norm = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
const normTam = (s: unknown) => norm(s).replace(/\s/g, "").replace(/,/g, ".");

export function dadosVazios(): FichaDados {
  return {
    geral: { colecao: "", categoria: "", descricao_tecnica: "", setor_tecelagem: "", programa_maquina: "", obs_fabricacao: "" },
    producao: { maquina: "", galga: "", parte: "", programa: "", tempo_tecelagem: null, qtd_partes: null, peso_parte: null, peso_total: null, tempo_passadoria: null, tempo_corte: null, tempo_revisao: null, obs_tecnicas: "", instrucoes: "" },
    materiais: [], acabamentos: [], composicao: { excecoes: [] },
    custos: { passadoria: null, corte: null, costura: null, embalagem: null, acabamento: null, outros: null },
  };
}

// Aceita só os campos conhecidos (nada de JSON solto vindo da tela).
export function limpar(x: unknown): FichaDados {
  const v = (x && typeof x === "object" ? x : {}) as Record<string, Record<string, unknown> | unknown[]>;
  const b = dadosVazios();
  const g = (v.geral || {}) as Record<string, unknown>, p = (v.producao || {}) as Record<string, unknown>, c = (v.custos || {}) as Record<string, unknown>;
  for (const k of Object.keys(b.geral) as (keyof FichaDados["geral"])[]) b.geral[k] = txt(g[k], k.includes("descricao") || k.includes("obs") ? 2000 : 200);
  for (const k of ["maquina", "galga", "parte", "programa"] as const) b.producao[k] = txt(p[k], 120);
  for (const k of ["obs_tecnicas", "instrucoes"] as const) b.producao[k] = txt(p[k], 4000);
  for (const k of ["tempo_tecelagem", "qtd_partes", "peso_parte", "peso_total", "tempo_passadoria", "tempo_corte", "tempo_revisao"] as const) b.producao[k] = num(p[k]);
  for (const k of Object.keys(b.custos) as (keyof FichaDados["custos"])[]) b.custos[k] = num(c[k]);
  b.materiais = (Array.isArray(v.materiais) ? v.materiais : []).slice(0, 80).map((m) => {
    const r = m as Record<string, unknown>;
    const perda = num(r.perda_pct);
    return { fonte: r.fonte === "fio" ? "fio" : "material", ref_id: txt(r.ref_id, 80), tipo: txt(r.tipo, 60), qtd: num(r.qtd), perda_pct: perda != null && perda < 100 ? perda : null, obs: txt(r.obs, 200) } as Mat;
  }).filter((m) => m.ref_id);
  b.acabamentos = (Array.isArray(v.acabamentos) ? v.acabamentos : []).slice(0, 60).map((a) => {
    const r = a as Record<string, unknown>;
    return { tipo: txt(r.tipo, 60), qtd: num(r.qtd), medida: txt(r.medida, 60), posicao: txt(r.posicao, 80), material_id: txt(r.material_id, 80), servico: txt(r.servico, 120), obs: txt(r.obs, 200) } as Acab;
  }).filter((a) => a.tipo);
  const ex = ((v.composicao || {}) as Record<string, unknown>).excecoes;
  b.composicao.excecoes = (Array.isArray(ex) ? ex : []).slice(0, 80).map((e) => {
    const r = e as Record<string, unknown>;
    const fibras = (Array.isArray(r.fibras) ? r.fibras : []).slice(0, 8).map((f) => ({ fibra: txt((f as Record<string, unknown>).fibra, 60), perc: num((f as Record<string, unknown>).perc) })).filter((f) => f.fibra && f.perc != null && f.perc > 0) as { fibra: string; perc: number }[];
    return { cor: txt(r.cor, 80), motivo: txt(r.motivo, 200), fibras };
  }).filter((e) => e.cor);
  return b;
}

function parse(s: string | null | undefined): FichaDados { try { return limpar(JSON.parse(s || "{}")); } catch { return dadosVazios(); } }
const resumo = (d: FichaDados) => JSON.stringify({ geral: d.geral, producao: d.producao, materiais: d.materiais, acabamentos: d.acabamentos });

async function quem(c: { env: unknown; req: { raw: Request } }, g: { u: { id: string; nome: string; usuario: string; admin: boolean } }) { return g.u.nome || g.u.usuario || g.u.id; }

async function podeAprovar(env: Env, u: { id: string; admin: boolean }): Promise<boolean> {
  if (u.admin) return true;
  const p = await permissoesDoUsuario(env, u.id);
  return p.configurado && p.funcoes.has("fichas.aprovar"); // estrito: nunca vale por "usuário ainda não configurado"
}

// ── catálogos para os seletores (preços só para administrador) ──
fichaTecnica.get("/opcoes", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  const mats = (await c.env.DB.prepare("SELECT id, nome, categoria, unidade, COALESCE(codigo_interno, codigo, '') AS codigo, preco FROM materiais WHERE COALESCE(status,'ativo') <> 'inativo' ORDER BY categoria, nome").all<{ id: string; nome: string; categoria: string | null; unidade: string | null; codigo: string; preco: number | null }>()).results || [];
  const fios = (await c.env.DB.prepare("SELECT id, nome, preco FROM tipos_fio ORDER BY nome").all<{ id: string; nome: string; preco: number | null }>().catch(() => ({ results: [] as { id: string; nome: string; preco: number | null }[] }))).results || [];
  const maq = (await c.env.DB.prepare("SELECT nome FROM ficha_maquina ORDER BY ordem, nome").all<{ nome: string }>().catch(() => ({ results: [] as { nome: string }[] }))).results || [];
  const gal = (await c.env.DB.prepare("SELECT nome FROM ficha_galga ORDER BY ordem, nome").all<{ nome: string }>().catch(() => ({ results: [] as { nome: string }[] }))).results || [];
  const adm = g.u.admin;
  return c.json({
    materiais: mats.map((m) => ({ id: m.id, nome: m.nome, categoria: m.categoria || "", unidade: m.unidade || "un", codigo: m.codigo, preco: adm ? m.preco : null })),
    fios: fios.map((f) => ({ id: f.id, nome: f.nome, preco: adm ? f.preco : null })),
    maquinas: maq.map((m) => m.nome), galgas: gal.map((m) => m.nome),
  });
});

type Cat = { mats: Map<string, { nome: string; unidade: string; codigo: string; preco: number | null }>; fios: Map<string, { nome: string; preco: number | null }>; hora: number | null };
async function catalogos(env: Env): Promise<Cat> {
  const mats = (await env.DB.prepare("SELECT id, nome, unidade, COALESCE(codigo_interno, codigo, '') AS codigo, preco FROM materiais").all<{ id: string; nome: string; unidade: string | null; codigo: string; preco: number | null }>()).results || [];
  const fios = (await env.DB.prepare("SELECT id, nome, preco FROM tipos_fio").all<{ id: string; nome: string; preco: number | null }>().catch(() => ({ results: [] as { id: string; nome: string; preco: number | null }[] }))).results || [];
  const h = await env.DB.prepare("SELECT valor FROM config WHERE chave='custo_hora_tecelagem'").first<{ valor: string | null }>().catch(() => null);
  const hora = h?.valor && Number(h.valor) > 0 ? Number(h.valor) : null;
  return { mats: new Map(mats.map((m) => [m.id, { nome: m.nome, unidade: m.unidade || "un", codigo: m.codigo, preco: m.preco }])), fios: new Map(fios.map((f) => [f.id, { nome: f.nome, preco: f.preco }])), hora };
}
const r2 = (n: number) => Math.round(n * 100) / 100;
const r4 = (n: number) => Math.round(n * 10000) / 10000;

// Linhas de materiais já resolvidas (código, descrição, unidade, bruto) — preço só no cálculo de custo.
function resolver(d: FichaDados, cat: Cat, adm: boolean) {
  return d.materiais.map((m) => {
    const cad = m.fonte === "fio" ? cat.fios.get(m.ref_id) : cat.mats.get(m.ref_id);
    const un = m.fonte === "fio" ? "kg" : (cat.mats.get(m.ref_id)?.unidade || "un");
    const bruto = m.qtd != null ? r4(m.qtd / (1 - (m.perda_pct || 0) / 100)) : null;
    const preco = cad ? cad.preco : null;
    return {
      ...m, descricao: cad?.nome || "(cadastro removido)", codigo: m.fonte === "fio" ? "" : (cat.mats.get(m.ref_id)?.codigo || ""), unidade: un, qtd_bruta: bruto,
      custo_unit: adm ? preco : null, custo_total: adm && preco != null && bruto != null ? r2(bruto * preco) : null,
    };
  });
}

function custo(d: FichaDados, cat: Cat) {
  const faltando: string[] = [];
  let fios = 0, mats = 0, acabMat = 0, fiosOk = false, matsOk = false;
  for (const m of d.materiais) {
    const cad = m.fonte === "fio" ? cat.fios.get(m.ref_id) : cat.mats.get(m.ref_id);
    if (!cad) { faltando.push("Material removido do cadastro"); continue; }
    if (m.qtd == null) { faltando.push(`${cad.nome}: sem quantidade`); continue; }
    if (cad.preco == null) { faltando.push(`${cad.nome}: sem preço cadastrado`); continue; }
    const v = (m.qtd / (1 - (m.perda_pct || 0) / 100)) * cad.preco;
    if (m.fonte === "fio") { fios += v; fiosOk = true; } else { mats += v; matsOk = true; }
  }
  for (const a of d.acabamentos) {
    if (!a.material_id) continue;
    const cad = cat.mats.get(a.material_id);
    if (!cad || cad.preco == null || a.qtd == null) { faltando.push(`Acabamento ${a.tipo}: material sem preço ou sem quantidade`); continue; }
    acabMat += a.qtd * cad.preco;
  }
  let tec: number | null = null;
  if (d.producao.tempo_tecelagem && cat.hora) tec = (d.producao.tempo_tecelagem / 60) * cat.hora;
  else faltando.push(!cat.hora ? "Valor da hora da tecelagem não cadastrado" : "Tempo de tecelagem não informado");
  const c = d.custos;
  const lista: [string, number | null][] = [
    ["Fios", fiosOk ? fios : null], ["Forro, zíper, enchimento e demais materiais", matsOk ? mats : null],
    ["Materiais dos acabamentos", d.acabamentos.some((a) => a.material_id) ? acabMat : null], ["Tecelagem", tec],
    ["Passadoria", c.passadoria], ["Corte", c.corte], ["Costura", c.costura], ["Embalagem", c.embalagem], ["Acabamento (serviço)", c.acabamento], ["Outros", c.outros],
  ];
  for (const [n, v] of lista.slice(4, 9)) if (v == null) faltando.push(`${n}: valor não informado`);
  const total = r2(lista.reduce((s, [, v]) => s + (v || 0), 0));
  return { tipo: "padrão", linhas: lista.map(([rotulo, valor]) => ({ rotulo, valor: valor == null ? null : r2(valor) })), total, parcial: faltando.length > 0, faltando };
}

// pré-visualização do custo com o que está na tela (não grava). Só administrador.
fichaTecnica.post("/custo", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  if (!g.u.admin) return c.json({ error: "somente_admin" }, 403);
  const b = await c.req.json<{ dados?: unknown }>().catch(() => ({} as { dados?: unknown }));
  return c.json({ custo: custo(limpar(b.dados), await catalogos(c.env)) });
});

function coresDe(raw?: string | null): string[] { try { return (JSON.parse(raw || "[]") as { nome?: string }[]).map((c) => String(c.nome || "").trim()).filter(Boolean).sort(); } catch { return []; } }

// ── composição calculada pelos fios da ficha (Fase 4): peso de cada fibra / peso total de fio ──
type Fibra = { fibra: string; perc: number };
async function fibrasDosFios(env: Env): Promise<Map<string, Fibra[]>> {
  const rows = (await env.DB.prepare("SELECT tipo_fio_id, fibra, perc FROM fio_fibra ORDER BY perc DESC, fibra").all<{ tipo_fio_id: string; fibra: string; perc: number }>().catch(() => ({ results: [] as { tipo_fio_id: string; fibra: string; perc: number }[] }))).results || [];
  const m = new Map<string, Fibra[]>();
  for (const r of rows) m.set(r.tipo_fio_id, [...(m.get(r.tipo_fio_id) || []), { fibra: r.fibra, perc: r.perc }]);
  return m;
}
function compor(d: FichaDados, cat: Cat, fib: Map<string, Fibra[]>) {
  const avisos: string[] = [];
  const peso = new Map<string, number>();
  let total = 0;
  for (const m of d.materiais) {
    if (m.fonte !== "fio") continue;
    const nome = cat.fios.get(m.ref_id)?.nome || "Fio removido do cadastro";
    if (m.qtd == null || m.qtd <= 0) { avisos.push(nome + ": sem quantidade"); continue; }
    const fs = fib.get(m.ref_id);
    const soma = (fs || []).reduce((s, f) => s + f.perc, 0);
    if (!fs || !fs.length) { avisos.push(nome + ": fibras do fio não cadastradas"); continue; }
    if (Math.abs(soma - 100) > 0.01) { avisos.push(nome + ": as fibras somam " + soma + "% (devem somar 100%)"); continue; }
    total += m.qtd;
    for (const f of fs) peso.set(f.fibra, (peso.get(f.fibra) || 0) + m.qtd * f.perc / 100);
  }
  const fibras = total > 0 ? [...peso.entries()].map(([fibra, p]) => ({ fibra, perc: Math.round((p / total) * 1000) / 10 })).sort((a, b) => b.perc - a.perc) : [];
  const texto = fibras.map((f) => String(f.perc).replace(".", ",") + "% " + f.fibra).join(" / ");
  return { fibras, texto, completa: avisos.length === 0 && fibras.length > 0, avisos };
}

// fibras de cada fio: quem pode aprovar fichas também cadastra (a composição das etiquetas depende disso)
fichaTecnica.get("/fios-fibras", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  const cat = await catalogos(c.env), fib = await fibrasDosFios(c.env);
  return c.json({ fios: [...cat.fios.entries()].map(([id, f]) => ({ id, nome: f.nome, fibras: fib.get(id) || [] })).sort((a, b) => a.nome.localeCompare(b.nome)), pode_editar: await podeAprovar(c.env, g.u) });
});
fichaTecnica.put("/fios-fibras/:id", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  if (!(await podeAprovar(c.env, g.u))) return c.json({ error: "sem_permissao", msg: "Você não tem permissão para alterar as fibras dos fios." }, 403);
  const id = c.req.param("id");
  const b = await c.req.json<{ fibras?: { fibra?: string; perc?: unknown }[] }>().catch(() => ({} as { fibras?: { fibra?: string; perc?: unknown }[] }));
  const lista = (b.fibras || []).map((f) => ({ fibra: txt(f.fibra, 60), perc: num(f.perc) })).filter((f) => f.fibra && f.perc != null && f.perc > 0) as Fibra[];
  const soma = lista.reduce((s, f) => s + f.perc, 0);
  if (lista.length && Math.abs(soma - 100) > 0.01) return c.json({ error: "soma", msg: "As fibras precisam somar 100% (agora somam " + soma + "%)." }, 400);
  if (new Set(lista.map((f) => norm(f.fibra))).size !== lista.length) return c.json({ error: "repetida", msg: "Fibra repetida." }, 400);
  if (!(await c.env.DB.prepare("SELECT id FROM tipos_fio WHERE id=?").bind(id).first())) return c.json({ error: "fio_nao_encontrado" }, 404);
  const por = await quem(c, g);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM fio_fibra WHERE tipo_fio_id=?").bind(id),
    ...lista.map((f) => c.env.DB.prepare("INSERT INTO fio_fibra (tipo_fio_id, fibra, perc, atualizado_por) VALUES (?,?,?,?)").bind(id, f.fibra, f.perc, por)),
  ]);
  return c.json({ ok: true });
});

// ── Fase 6: composição da etiqueta vinda da FICHA APROVADA (chave DESLIGADA por padrão) ──
// Desligada: devolve vazio e a etiqueta sai exatamente como hoje (composição do Syntech). Ligada: só entram referências com
// vínculo confirmado, ficha aprovada e composição COMPLETA (fios com fibras e quantidade). Usa a ÚLTIMA VERSÃO APROVADA (foto imutável).
const CHAVE_COMP = "etq_composicao_ficha";
async function compFichaAtiva(env: Env): Promise<boolean> {
  const r = await env.DB.prepare("SELECT valor FROM config WHERE chave=?").bind(CHAVE_COMP).first<{ valor: string | null }>().catch(() => null);
  return r?.valor === "1";
}
const textoFibras = (fs: { fibra: string; perc: number }[]) => fs.map((f) => String(f.perc).replace(".", ",") + "% " + f.fibra).join(" / ");
const mesmoTexto = (a: string, b: string) => norm(a).replace(/[^A-Z0-9%]/g, "") === norm(b).replace(/[^A-Z0-9%]/g, "");

fichaTecnica.get("/composicao-etiqueta/config", async (c) => c.json({ ativo: await compFichaAtiva(c.env) }));
fichaTecnica.put("/composicao-etiqueta/config", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  if (!g.u.admin) return c.json({ error: "somente_admin", msg: "Só o administrador liga ou desliga a composição pela ficha." }, 403);
  const b = await c.req.json<{ ativo?: unknown }>().catch(() => ({} as { ativo?: unknown }));
  if (typeof b.ativo !== "boolean") return c.json({ error: "ativo_invalido" }, 400);
  await c.env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES (?, ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')").bind(CHAVE_COMP, b.ativo ? "1" : "0").run();
  return c.json({ ok: true, ativo: b.ativo });
});
fichaTecnica.get("/composicao-etiqueta", async (c) => {
  if (!(await compFichaAtiva(c.env))) return c.json({ ativo: false, itens: {}, incompletas: [] });
  const rows = (await c.env.DB.prepare(
    "SELECT r.ref AS ref, r.tamanho_chave AS tk, f.id AS ficha_id, f.versao_atual AS versao, v.dados AS dados, p.composicao AS syn FROM ficha_ref r JOIN ficha_tecnica f ON f.id=r.ficha_id JOIN ficha_versao v ON v.ficha_id=f.id AND v.versao=f.versao_atual LEFT JOIN erp_produtos p ON p.ref=r.ref WHERE f.versao_atual>0"
  ).all<{ ref: string; tk: string; ficha_id: string; versao: number; dados: string; syn: string | null }>().catch(() => ({ results: [] as { ref: string; tk: string; ficha_id: string; versao: number; dados: string; syn: string | null }[] }))).results || [];
  const cat = await catalogos(c.env), fib = await fibrasDosFios(c.env);
  const itens: Record<string, { texto: string; versao: number; ficha_id: string; syntech: string; difere: boolean; excecoes: Record<string, string> }> = {};
  const incompletas: { ref: string; tamanho: string; avisos: string[] }[] = [];
  for (const r of rows) {
    const d = parse(r.dados), calc = compor(d, cat, fib);
    if (!calc.completa) { incompletas.push({ ref: r.ref, tamanho: r.tk, avisos: calc.avisos.length ? calc.avisos : ["Ficha sem fios com quantidade"] }); continue; }
    const syn = String(r.syn || "").trim();
    const excecoes: Record<string, string> = {};
    for (const e of d.composicao.excecoes) if (e.fibras.length) excecoes[norm(e.cor)] = textoFibras(e.fibras);
    itens[norm(r.ref) + "|" + r.tk] = { texto: calc.texto, versao: r.versao, ficha_id: r.ficha_id, syntech: syn, difere: !syn || !mesmoTexto(calc.texto, syn), excecoes };
  }
  return c.json({ ativo: true, itens, incompletas });
});

// ── ler a ficha de uma referência + tamanho (ou o rascunho de sugestões, se ainda não existe) ──
fichaTecnica.get("/item", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  const ref = txt(c.req.query("ref"), 60), tk = normTam(c.req.query("tamanho"));
  const todas = (await linhasFichaLista(c.env)) as unknown as Linha[];
  const linha = todas.find((l) => l.ref === ref && l.tamanho_chave === tk);
  if (!linha) return c.json({ error: "produto_nao_encontrado" }, 404);
  const cat = await catalogos(c.env);
  const adm = g.u.admin;
  const f = linha.ficha_id ? await c.env.DB.prepare("SELECT * FROM ficha_tecnica WHERE id=?").bind(linha.ficha_id).first<FichaRow>() : null;
  let dados = f ? parse(f.dados) : dadosVazios();
  let sugestao = false;
  if (!f) { // sugestões vindas dos cadastros atuais — só aparecem na tela; nada é gravado até a pessoa salvar
    const pr = await c.env.DB.prepare("SELECT maquina, galga, programa_nome, tempo_min, peso_kg FROM central_programa WHERE modelo=? AND tamanho_chave=?").bind(linha.modelo, tk).first<{ maquina: string | null; galga: string | null; programa_nome: string | null; tempo_min: number | null; peso_kg: number | null }>().catch(() => null);
    dados.producao.galga = linha.galga || pr?.galga || ""; dados.producao.maquina = pr?.maquina || ""; dados.producao.programa = pr?.programa_nome || "";
    dados.producao.tempo_tecelagem = linha.tempo ?? pr?.tempo_min ?? null; dados.producao.peso_total = linha.peso ?? pr?.peso_kg ?? null;
    sugestao = !!(dados.producao.galga || dados.producao.tempo_tecelagem || dados.producao.peso_total);
  }
  if (!adm) dados.custos = dadosVazios().custos;
  const refs = f ? ((await c.env.DB.prepare("SELECT ref, tamanho_chave FROM ficha_ref WHERE ficha_id=? ORDER BY ref").bind(f.id).all<{ ref: string; tamanho_chave: string }>()).results || []) : [];
  const irmaos = todas.filter((l) => l.modelo === linha.modelo && l.tipo === linha.tipo && l.ref === linha.ref).map((l) => ({ ref: l.ref, tamanho: l.tamanho, situacao: l.situacao }));
  const fios = await c.env.DB.prepare("SELECT fios, composicao, cores FROM erp_produtos WHERE ref=?").bind(ref).first<{ fios: string | null; composicao: string | null; cores: string | null }>().catch(() => null);
  return c.json({
    linha, ficha: f ? { id: f.id, situacao: f.situacao, versao_atual: f.versao_atual, atualizado_em: f.atualizado_em, atualizado_por: f.atualizado_por, criado_em: f.criado_em } : null,
    refs, dados, materiais_resolvidos: resolver(dados, cat, adm), sugestao, irmaos, fios_syntech: fios?.fios || "", composicao_syntech: linha.composicao, composicao_calc: compor(dados, cat, await fibrasDosFios(c.env)), cores_syntech: coresDe(fios?.cores),
    custo: adm ? custo(dados, cat) : null, pode_aprovar: await podeAprovar(c.env, g.u), admin: adm,
  });
});

type Linha = { modelo: string; nome_modelo: string; tipo: string; tamanho: string; tamanho_chave: string; ref: string; galga: string; peso: number | null; tempo: number | null; composicao: string; ficha_id: string; situacao: string; versao: number; foto?: string };
type FichaRow = { id: string; modelo: string; nome_modelo: string | null; tipo: string; tamanho_chave: string; tamanho: string | null; ref_principal: string | null; situacao: string; versao_atual: number; dados: string; criado_em: string; criado_por: string | null; atualizado_em: string | null; atualizado_por: string | null };

async function evento(env: Env, ficha_id: string, usuario: string, acao: string, descricao: string, antes?: string | null, depois?: string | null, motivo?: string | null) {
  await env.DB.prepare("INSERT INTO ficha_evento (ficha_id, usuario, acao, descricao, antes, depois, motivo) VALUES (?,?,?,?,?,?,?)").bind(ficha_id, usuario, acao, descricao, antes ?? null, depois ?? null, motivo ?? null).run();
}

// cria a ficha (rascunho) de uma referência+tamanho, ligando a própria referência a ela
async function criar(env: Env, linha: Linha, dados: FichaDados, por: string): Promise<string> {
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO ficha_tecnica (id, modelo, nome_modelo, tipo, tamanho_chave, tamanho, ref_principal, situacao, versao_atual, dados, criado_por, atualizado_em, atualizado_por) VALUES (?,?,?,?,?,?,?, 'rascunho', 0, ?, ?, datetime('now'), ?)")
      .bind(id, linha.modelo, linha.nome_modelo, linha.tipo, linha.tamanho_chave, linha.tamanho, linha.ref, JSON.stringify(dados), por, por),
    env.DB.prepare("INSERT INTO ficha_ref (ref, tamanho_chave, ficha_id, vinculado_por) VALUES (?,?,?,?)").bind(linha.ref, linha.tamanho_chave, id, por),
  ]);
  await evento(env, id, por, "criada", `Ficha criada para ${linha.nome_modelo} ${linha.tipo} ${linha.tamanho} (${linha.ref})`);
  return id;
}

// ── salvar (cria na primeira vez). Editar uma ficha aprovada volta a ficha para "rascunho": exige nova conferência. ──
fichaTecnica.post("/salvar", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ ref?: string; tamanho?: string; dados?: unknown; atualizado_em?: string | null; motivo?: string }>().catch(() => ({} as { ref?: string; tamanho?: string; dados?: unknown; atualizado_em?: string | null; motivo?: string }));
  const ref = txt(b.ref, 60), tk = normTam(b.tamanho);
  const todas = (await linhasFichaLista(c.env)) as unknown as Linha[];
  const linha = todas.find((l) => l.ref === ref && l.tamanho_chave === tk);
  if (!linha) return c.json({ error: "produto_nao_encontrado" }, 404);
  const por = await quem(c, g);
  let novo = limpar(b.dados);
  for (const e of novo.composicao.excecoes) {
    const soma = e.fibras.reduce((t, f) => t + f.perc, 0);
    if (!e.fibras.length || Math.abs(soma - 100) > 0.01) return c.json({ error: "excecao_soma", msg: `Exceção da cor ${e.cor}: as fibras precisam somar 100% (agora somam ${soma}%).` }, 400);
  }
  if (new Set(novo.composicao.excecoes.map((e) => norm(e.cor))).size !== novo.composicao.excecoes.length) return c.json({ error: "excecao_repetida", msg: "Há cor repetida nas exceções." }, 400);
  if (linha.ficha_id) {
    const f = await c.env.DB.prepare("SELECT * FROM ficha_tecnica WHERE id=?").bind(linha.ficha_id).first<FichaRow>();
    if (!f) return c.json({ error: "ficha_nao_encontrada" }, 404);
    if ((b.atualizado_em ?? null) !== (f.atualizado_em ?? null)) return c.json({ error: "alterada_por_outra_pessoa", msg: "Esta ficha foi alterada por outra pessoa. Recarregue antes de salvar." }, 409);
    const antigo = parse(f.dados);
    if (!g.u.admin) novo = { ...novo, custos: antigo.custos }; // custo só o administrador grava
    const mudou: string[] = ABAS.filter((a) => JSON.stringify(antigo[a]) !== JSON.stringify(novo[a]));
    const mudouCusto = JSON.stringify(antigo.custos) !== JSON.stringify(novo.custos);
    if (!mudou.length && !mudouCusto) return c.json({ ok: true, sem_mudanca: true, atualizado_em: f.atualizado_em });
    const agora = new Date().toISOString().slice(0, 19).replace("T", " ");
    const up = await c.env.DB.prepare("UPDATE ficha_tecnica SET dados=?, situacao='rascunho', atualizado_em=?, atualizado_por=? WHERE id=? AND COALESCE(atualizado_em,'')=COALESCE(?, '')").bind(JSON.stringify(novo), agora, por, f.id, f.atualizado_em).run();
    if ((up.meta?.changes ?? 1) === 0) return c.json({ error: "alterada_por_outra_pessoa", msg: "Esta ficha foi alterada por outra pessoa. Recarregue antes de salvar." }, 409);
    // custos não entram no antes/depois (valores só do administrador); só consta que mudaram
    await evento(c.env, f.id, por, "salva", "Alterado: " + mudou.concat(mudouCusto ? ["custos"] : []).join(", "), JSON.stringify(Object.fromEntries(mudou.map((a) => [a, (antigo as Record<string, unknown>)[a]]))).slice(0, 8000), JSON.stringify(Object.fromEntries(mudou.map((a) => [a, (novo as Record<string, unknown>)[a]]))).slice(0, 8000), txt(b.motivo, 300) || null);
    return c.json({ ok: true, id: f.id, atualizado_em: agora, voltou_para_rascunho: f.situacao === "aprovada" });
  }
  if (!g.u.admin) novo.custos = dadosVazios().custos;
  const id = await criar(c.env, linha, novo, por);
  const row = await c.env.DB.prepare("SELECT atualizado_em FROM ficha_tecnica WHERE id=?").bind(id).first<{ atualizado_em: string }>();
  return c.json({ ok: true, id, atualizado_em: row?.atualizado_em || null, criada: true });
});

// ── aprovar: grava uma versão imutável. Só administrador ou quem tem a função "fichas.aprovar". ──
fichaTecnica.post("/:id/aprovar", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  if (!(await podeAprovar(c.env, g.u))) return c.json({ error: "sem_permissao", msg: "Você não tem permissão para aprovar fichas técnicas." }, 403);
  const id = c.req.param("id");
  const b = await c.req.json<{ motivo?: string }>().catch(() => ({} as { motivo?: string }));
  const f = await c.env.DB.prepare("SELECT * FROM ficha_tecnica WHERE id=?").bind(id).first<FichaRow>();
  if (!f) return c.json({ error: "ficha_nao_encontrada" }, 404);
  if (f.situacao === "aprovada") return c.json({ error: "ja_aprovada", msg: "Esta ficha já está aprovada, sem alterações novas." }, 409);
  const por = await quem(c, g);
  const v = f.versao_atual + 1;
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO ficha_versao (ficha_id, versao, dados, motivo, aprovado_por) VALUES (?,?,?,?,?)").bind(id, v, f.dados, txt(b.motivo, 300) || null, por),
    c.env.DB.prepare("UPDATE ficha_tecnica SET situacao='aprovada', versao_atual=?, atualizado_em=datetime('now') WHERE id=? AND situacao='rascunho'").bind(v, id),
  ]);
  await evento(c.env, id, por, "aprovada", `Versão ${v} aprovada`, null, null, txt(b.motivo, 300) || null);
  const row = await c.env.DB.prepare("SELECT atualizado_em FROM ficha_tecnica WHERE id=?").bind(id).first<{ atualizado_em: string }>();
  return c.json({ ok: true, versao: v, atualizado_em: row?.atualizado_em || null });
});

// ── REPLICAR: copia abas escolhidas desta ficha para outros tamanhos ou outros produtos (cópias independentes, nada fica compartilhado). ──
fichaTecnica.post("/:id/replicar", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ abas?: string[]; destinos?: { ref: string; tamanho: string }[]; confirmar_sobrescrever?: boolean }>().catch(() => ({} as { abas?: string[]; destinos?: { ref: string; tamanho: string }[]; confirmar_sobrescrever?: boolean }));
  const abas = (b.abas || []).filter((a): a is Aba => (ABAS as readonly string[]).includes(a));
  if (!abas.length) return c.json({ error: "sem_abas", msg: "Escolha pelo menos uma aba para copiar." }, 400);
  const dest = (b.destinos || []).slice(0, 60);
  if (!dest.length) return c.json({ error: "sem_destinos", msg: "Escolha para onde copiar." }, 400);
  const o = await c.env.DB.prepare("SELECT * FROM ficha_tecnica WHERE id=?").bind(c.req.param("id")).first<FichaRow>();
  if (!o) return c.json({ error: "ficha_nao_encontrada" }, 404);
  const fonte = parse(o.dados);
  const todas = (await linhasFichaLista(c.env)) as unknown as Linha[];
  const por = await quem(c, g);
  const alvos = dest.map((d) => ({ d, linha: todas.find((l) => l.ref === txt(d.ref, 60) && l.tamanho_chave === normTam(d.tamanho)) })).filter((x) => x.linha && x.linha.ficha_id !== o.id) as { d: { ref: string; tamanho: string }; linha: Linha }[];
  const comFicha = alvos.filter((a) => a.linha.ficha_id);
  if (comFicha.length && !b.confirmar_sobrescrever) return c.json({ error: "precisa_confirmar", msg: "Alguns destinos já têm ficha: as abas escolhidas serão substituídas.", ja_tem_ficha: comFicha.map((a) => ({ ref: a.linha.ref, tamanho: a.linha.tamanho })) }, 409);
  const feitos: { ref: string; tamanho: string; id: string }[] = [];
  for (const { linha } of alvos) {
    let id = linha.ficha_id, base = dadosVazios();
    if (id) { const f = await c.env.DB.prepare("SELECT dados FROM ficha_tecnica WHERE id=?").bind(id).first<{ dados: string }>(); base = parse(f?.dados); }
    for (const a of abas) (base as Record<string, unknown>)[a] = JSON.parse(JSON.stringify(fonte[a]));
    if (!id) id = await criar(c.env, linha, base, por);
    else await c.env.DB.prepare("UPDATE ficha_tecnica SET dados=?, situacao='rascunho', atualizado_em=datetime('now'), atualizado_por=? WHERE id=?").bind(JSON.stringify(base), por, id).run();
    await evento(c.env, id, por, "copiada", `Replicado de ${o.nome_modelo || o.modelo} ${o.tipo} ${o.tamanho} (${o.ref_principal}): ${abas.join(", ")} — precisa de nova conferência`);
    feitos.push({ ref: linha.ref, tamanho: linha.tamanho, id });
  }
  await evento(c.env, o.id, por, "replicada", `Ficha replicada para ${feitos.length} destino(s): ${abas.join(", ")}`);
  return c.json({ ok: true, feitos });
});

// ── vincular outra referência à MESMA ficha (compartilhar). Sempre explícito; nunca por nome parecido. ──
fichaTecnica.post("/:id/refs", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ ref?: string; tamanho?: string; confirmar?: boolean }>().catch(() => ({} as { ref?: string; tamanho?: string; confirmar?: boolean }));
  if (!b.confirmar) return c.json({ error: "precisa_confirmar", msg: "Confirme o vínculo." }, 400);
  const id = c.req.param("id");
  const f = await c.env.DB.prepare("SELECT * FROM ficha_tecnica WHERE id=?").bind(id).first<FichaRow>();
  if (!f) return c.json({ error: "ficha_nao_encontrada" }, 404);
  const todas = (await linhasFichaLista(c.env)) as unknown as Linha[];
  const alvo = todas.find((l) => l.ref === txt(b.ref, 60) && l.tamanho_chave === normTam(b.tamanho));
  if (!alvo) return c.json({ error: "produto_nao_encontrado" }, 404);
  if (alvo.modelo !== f.modelo || alvo.tipo !== f.tipo || alvo.tamanho_chave !== f.tamanho_chave) return c.json({ error: "diferente", msg: "Só dá para vincular o mesmo modelo, tipo e tamanho." }, 400);
  if (alvo.ficha_id) return c.json({ error: "ja_tem_ficha", msg: "Essa referência já tem outra ficha. Desvincule antes." }, 409);
  const por = await quem(c, g);
  await c.env.DB.prepare("INSERT INTO ficha_ref (ref, tamanho_chave, ficha_id, vinculado_por) VALUES (?,?,?,?)").bind(alvo.ref, alvo.tamanho_chave, id, por).run();
  await evento(c.env, id, por, "vinculada", `Referência ${alvo.ref} passou a usar esta ficha`);
  return c.json({ ok: true });
});

fichaTecnica.delete("/:id/refs", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  const id = c.req.param("id"), ref = txt(c.req.query("ref"), 60), tk = normTam(c.req.query("tamanho"));
  const n = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM ficha_ref WHERE ficha_id=?").bind(id).first<{ n: number }>())?.n || 0;
  if (n <= 1) return c.json({ error: "ultima_ref", msg: "Esta é a única referência da ficha; não dá para desvincular." }, 409);
  await c.env.DB.prepare("DELETE FROM ficha_ref WHERE ficha_id=? AND ref=? AND tamanho_chave=?").bind(id, ref, tk).run();
  const por = await quem(c, g);
  const rest = await c.env.DB.prepare("SELECT ref FROM ficha_ref WHERE ficha_id=? ORDER BY ref LIMIT 1").bind(id).first<{ ref: string }>();
  await c.env.DB.prepare("UPDATE ficha_tecnica SET ref_principal=? WHERE id=? AND ref_principal=?").bind(rest?.ref || null, id, ref).run();
  await evento(c.env, id, por, "desvinculada", `Referência ${ref} deixou de usar esta ficha`);
  return c.json({ ok: true });
});

// ── histórico: eventos e versões ──
fichaTecnica.get("/:id/historico", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const ev = (await c.env.DB.prepare("SELECT em, usuario, acao, descricao, antes, depois, motivo FROM ficha_evento WHERE ficha_id=? ORDER BY id DESC LIMIT 200").bind(id).all()).results || [];
  const vs = (await c.env.DB.prepare("SELECT versao, motivo, aprovado_por, aprovado_em FROM ficha_versao WHERE ficha_id=? ORDER BY versao DESC").bind(id).all()).results || [];
  return c.json({ eventos: ev, versoes: vs });
});
