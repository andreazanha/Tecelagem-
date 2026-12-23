import { Hono } from "hono";
import type { Env } from "../index";
import { usuarioLogado } from "../sessao";
import { registrarHistorico, nomesDeOpcoes } from "../catalogo-historico";
import { gerarDocSite } from "./integracao";
import { midiasDoProduto, validarMidias, publicarMidias, MAX_FOTOS, MAX_VIDEOS, type Midia } from "../loja-midia";
import { catalogoDaVitrine, completar, lerVitrine, salvarVitrine, chaveNomeCategoria, CATEGORIAS_SYNTECH } from "../loja-vitrine";
import { regrasCarteira, salvarRegrasCarteira, type Regras } from "../carteira-historico";
import { SQL_EXCLUSIVO_AUTO, MOTIVO_EXCLUSIVO_AUTO, refsAguardando, carregarAgrupa, baseDoRef, codigoAvulso, medidaDaDescricao, promoverEdAgendados, foraPadrao, modeloDe, refOculta } from "../produto-visibilidade";
import { regraNovaLigada, codigosEscondidos } from "../autorizacao";
import { refsDoCadastro, carregarSituacao, linhaDe, chaveLinha, refsEsgotados, type LinhaComercial } from "../catalogo-regras";
import { temFuncaoPessoal } from "../permissoes";
import { gestaoV3 } from "./gestao-v3";
import { grupoDoCodigo, GRUPOS, chaveGrupo } from "../catalogo-grupos";

// PRODUTOS EXCLUSIVOS / RESTRITOS — cadastro LOCAL (só Master) de quais modelos NÃO aparecem nos catálogos
// externos (cliente e representante), nem nos preços, estoque e pedidos. O Syntech só fornece os produtos; esta
// tabela (produto_visibilidade) é nossa e a sincronização nunca escreve nela. O filtro em si mora em
// produto-visibilidade.ts + gerarCatalogoSite. Chave = código-pai (8019 vale para 8019A/8019C/8019P).
export const visibilidade = new Hono<{ Bindings: Env }>();

const VALIDAS = new Set(["publico", "exclusivo", "private_label", "interno"]);
// MODELO = o número do modelo no CÓDIGO do Syntech (vínculo real, não por nome): tira o prefixo de 1–2 letras
// (ED = edição limitada, KT = insumo de kit, KC/KA/QC/QA/MC/MA = kits prontos) e fica com o número.
// 1092A / 1092C / ED1092-A / KT1092-A / KC1092-1 → modelo "1092". Sem número no começo → o próprio código.
const limpaNome = (n: string) => String(n || "").replace(/^\s*(ALMOFADAS?|CAPAS?|PESEIRAS?|MANTAS?|PESEIRA E MANTA|KITS?)\s+/i, "").replace(/\s+(KING|QUEEN|MANTA)\b.*$/i, "").replace(/\s*\+.*$/, "").trim();
const baseDe = (ref: string) => baseDoRef(ref);

// Leitura e telas: só o Master. Gravação com a regra nova ligada: vale a marca pessoal (nem o Master entra sem ela).
export async function soMaster(c: import("hono").Context<{ Bindings: Env }>, funcao?: "catalogo.alterar" | "catalogo.publicar" | "catalogo.liberar") {
  const u = await usuarioLogado(c.env, c);
  if (!u) return { erro: c.json({ error: "sessao_invalida", relogar: true }, 401) };
  if (funcao && (await regraNovaLigada(c.env))) {
    if (!(await temFuncaoPessoal(c.env, u.id, funcao))) return { erro: c.json({ error: "sem_permissao", chave: funcao, msg: "Você não tem essa permissão do catálogo. Peça para marcar em Acessos." }, 403) };
  } else if (!u.admin) return { erro: c.json({ error: "so_master", msg: "Só o Master mexe nos produtos exclusivos." }, 403) };
  return { u };
}

visibilidade.route("/v3", gestaoV3);

// ── CHAVE DA REGRA NOVA (só administrador). Desligada = tudo como antes. ──
const PESSOAIS = ["catalogo.alterar", "catalogo.publicar", "catalogo.liberar"];
visibilidade.get("/regra-nova", async (c) => {
  const g = await soMaster(c); if ("erro" in g) return g.erro;
  return c.json({ ligada: await regraNovaLigada(c.env) });
});
visibilidade.post("/regra-nova", async (c) => {
  const g = await soMaster(c); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ ligada?: boolean }>().catch(() => ({} as { ligada?: boolean }));
  if (b.ligada) { // trava contra ficar todo mundo de fora: alguém precisa ter cada permissão antes de ligar
    for (const k of PESSOAIS) {
      const tem = await c.env.DB.prepare("SELECT 1 AS x FROM usuario_permissoes p JOIN usuarios u ON u.id=p.usuario_id WHERE p.permissao=? AND COALESCE(u.bloqueado,0)=0 LIMIT 1").bind(k).first();
      if (!tem) return c.json({ error: "falta_permissao", chave: k, msg: "Antes de ligar, marque em Acessos quem pode alterar, publicar e liberar o catálogo." }, 409);
    }
  }
  await c.env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES ('catalogo_regra_nova', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')").bind(b.ligada ? "1" : "0").run();
  await registrarHistorico(c.env, g.u, "config", "regra nova de quem vê", b.ligada ? "Ligou a regra nova" : "Desligou a regra nova", b.ligada ? "desligada" : "ligada", b.ligada ? "ligada" : "desligada");
  return c.json({ ok: true, ligada: !!b.ligada });
});

// ── GALERIA DO PRODUTO (várias fotos e vídeos, gerais ou por cor) ──
type ProdDoc = { id?: string; nome?: string; foto?: string; fotoDescricao?: string; video?: string; cores?: { id_cor?: string }[] };
async function produtoDoCatalogo(env: Env, id: string) {
  const doc = await gerarDocSite(env, true, true) as { produtos?: ProdDoc[]; edicao_limitada?: { produtos?: ProdDoc[] }; banco_cores?: { id?: string; nome?: string; foto?: string; hex?: string }[] };
  const p = [...(doc.produtos || []), ...(doc.edicao_limitada?.produtos || [])].find((x) => String(x.id) === id);
  if (!p) return null;
  const banco = new Map((doc.banco_cores || []).map((x) => [String(x.id), x]));
  const cores = (p.cores || []).map((x) => { const b = banco.get(String(x.id_cor)); return { id: String(x.id_cor || ""), nome: String(b?.nome || x.id_cor || ""), amostra: String((x as { foto?: string }).foto || b?.foto || ""), hex: String(b?.hex || "") }; });
  return { p, cores };
}
visibilidade.get("/midia/:modelo", async (c) => {
  const g = await soMaster(c); if ("erro" in g) return g.erro;
  const id = c.req.param("modelo");
  const achado = await produtoDoCatalogo(c.env, id);
  if (!achado) return c.json({ error: "produto_nao_encontrado", msg: "Este produto não está no catálogo." }, 404);
  let itens: Midia[] = await midiasDoProduto(c.env, id);
  const publicada = itens.length > 0;
  if (!publicada) {
    // Ainda sem galeria: parte das fotos e do vídeo que o produto JÁ mostra (nada precisa ser recadastrado).
    const m = (tipo: "foto" | "video", url?: string): Midia[] => (url ? [{ cor: "", tipo, url, media: "", mini: "", oculta: false }] : []);
    itens = [...m("foto", achado.p.foto), ...(achado.p.fotoDescricao && achado.p.fotoDescricao !== achado.p.foto ? m("foto", achado.p.fotoDescricao) : []), ...m("video", achado.p.video)];
  }
  return c.json({ nome: String(achado.p.nome || id), publicada, itens, cores: achado.cores, max: { fotos: MAX_FOTOS, videos: MAX_VIDEOS } });
});
visibilidade.put("/midia/:modelo", async (c) => {
  const g = await soMaster(c, "catalogo.alterar"); if ("erro" in g) return g.erro;
  const id = c.req.param("modelo");
  const body = await c.req.json<{ itens?: unknown }>().catch(() => ({} as { itens?: unknown }));
  const r = validarMidias(body.itens);
  if ("erro" in r) return c.json({ error: "galeria_invalida", msg: r.erro }, 400);
  if (r.itens.length && !(await produtoDoCatalogo(c.env, id))) return c.json({ error: "produto_nao_encontrado", msg: "Este produto não está no catálogo." }, 404);
  const antesM = await midiasDoProduto(c.env, id).catch(() => [] as Midia[]);
  await registrarHistorico(c.env, g.u, "fotos", id, "Galeria publicada", `${antesM.filter((m) => m.tipo === "foto").length} foto(s), ${antesM.filter((m) => m.tipo === "video").length} vídeo(s)`, `${r.itens.filter((m) => m.tipo === "foto").length} foto(s), ${r.itens.filter((m) => m.tipo === "video").length} vídeo(s)`);
  await publicarMidias(c.env, id, r.itens, String((g.u as { nome?: string; usuario?: string }).nome || (g.u as { usuario?: string }).usuario || ""));
  return c.json({ ok: true, publicada: r.itens.length > 0 });
});

// ── PÁGINA INICIAL E PÁGINAS DE CATEGORIA (catálogo novo) ──
const catalogoPublico = async (env: Env) => catalogoDaVitrine(env, await gerarDocSite(env) as Record<string, unknown>, (id) => modeloDe(id));
visibilidade.get("/vitrine", async (c) => {
  const g = await soMaster(c); if ("erro" in g) return g.erro;
  const cat = await catalogoPublico(c.env);
  return c.json({ vitrine: completar(await lerVitrine(c.env), cat.categorias), ...cat });
});
visibilidade.put("/vitrine", async (c) => {
  const g = await soMaster(c, "catalogo.alterar"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ vitrine?: unknown }>().catch(() => ({} as { vitrine?: unknown }));
  if (!b.vitrine || typeof b.vitrine !== "object") return c.json({ error: "invalido", msg: "Nada para salvar." }, 400);
  const antesV = await lerVitrine(c.env).catch(() => null);
  const novaV = await salvarVitrine(c.env, b.vitrine);
  await registrarHistorico(c.env, g.u, "config", "página inicial e páginas das categorias", "Aparência salva", antesV, novaV);
  return c.json({ ok: true, vitrine: novaV });
});

// Prazos da classificação comercial da carteira dos representantes (só Master).
visibilidade.get("/carteira-regras", async (c) => {
  const g = await soMaster(c); if ("erro" in g) return g.erro;
  return c.json({ regras: await regrasCarteira(c.env) });
});
visibilidade.post("/carteira-regras", async (c) => {
  const g = await soMaster(c); if ("erro" in g) return g.erro;
  const antesR = await regrasCarteira(c.env).catch(() => null);
  const regras = await salvarRegrasCarteira(c.env, await c.req.json<Partial<Regras>>().catch(() => ({})));
  if (regras) await registrarHistorico(c.env, g.u, "comercial", "carteira dos representantes", "Prazos da carteira", antesR, regras);
  if (!regras) return c.json({ error: "invalido", msg: "Preencha números inteiros: dias de 1 a 3650, meses de 1 a 120 e compras de 2 a 100." }, 400);
  return c.json({ ok: true, regras });
});

// Lista os MODELOS (agrupados pelo código-pai) com a visibilidade atual. Inclui marcações sem produto correspondente.
visibilidade.get("/", async (c) => {
  const g = await soMaster(c); if ("erro" in g) return g.erro;
  const prods = (await c.env.DB.prepare("SELECT ref, nome, grupo, classe, tamanhos, CASE WHEN " + SQL_EXCLUSIVO_AUTO + " THEN 1 ELSE 0 END AS auto FROM erp_produtos WHERE COALESCE(inativo,0)=0 ORDER BY nome").all<{ ref: string; nome: string | null; grupo: string | null; classe: string | null; tamanhos: string | null; auto: number }>()).results || [];
  const marcas = (await c.env.DB.prepare("SELECT ref, visibilidade, obs FROM produto_visibilidade").all<{ ref: string; visibilidade: string; obs: string | null }>().catch(() => ({ results: [] as { ref: string; visibilidade: string; obs: string | null }[] }))).results || [];
  const marca = new Map(marcas.map((m) => [String(m.ref).toLowerCase(), m]));
  const mapa = new Map<string, { base: string; nome: string; grupo: string; refs: string[]; auto?: boolean; modelo: string; classes: Set<string>; tamanhos: Set<string>; plain?: string; fora?: boolean; det: { ref: string; nome: string; classe: string; tamanhos: string[] }[] }>();
  const fotosBase = String((await c.env.DB.prepare("SELECT valor FROM config WHERE chave='erp_fotos_base'").first<{ valor: string | null }>().catch(() => null))?.valor || "https://bigtricot.syntechsistemas.com").replace(/\/+$/, "");
  for (const p of prods) {
    const b = baseDe(p.ref);
    const nome = String(p.nome || "").replace(/^\s*(ALMOFADAS?|CAPAS?|PESEIRAS?|MANTAS?|KITS?)\s+/i, "").trim() || String(p.nome || p.ref);
    const x = mapa.get(b) || { base: b, nome, grupo: String(p.grupo || ""), refs: [], modelo: modeloDe(p.ref), classes: new Set<string>(), tamanhos: new Set<string>(), det: [] };
    if (p.classe) x.classes.add(String(p.classe));
    const tamRef: string[] = [];
    try { for (const t of JSON.parse(p.tamanhos || "[]")) { const md = typeof t === "string" ? t : String(t?.medida || t?.tamanho || ""); if (md) { x.tamanhos.add(md); tamRef.push(md); } } } catch { /* sem tamanhos */ }
    if (!tamRef.length) { const md = medidaDaDescricao(String(p.nome || "")); if (md) { tamRef.push(md); x.tamanhos.add(md); } } // sem tamanho no Syntech: medida da descrição
    x.det.push({ ref: String(p.ref).trim(), nome: String(p.nome || "").trim(), classe: String(p.classe || ""), tamanhos: tamRef });
    if (/^\d+[A-Za-z]$/.test(String(p.ref))) x.plain = limpaNome(String(p.nome || ""));
    x.refs.push(String(p.ref));
    if (p.auto) x.auto = true;
    if (foraPadrao(p.ref)) x.fora = true;
    if (nome.length < x.nome.length) x.nome = nome;
    mapa.set(b, x);
  }
  for (const m of marcas) { const b = String(m.ref).toLowerCase(); if (!mapa.has(b)) mapa.set(b, { base: b, nome: "(código sem produto no Syntech)", grupo: "", refs: [], modelo: modeloDe(b), classes: new Set<string>(), tamanhos: new Set<string>(), det: [] }); }
  const aguard = new Set(await refsAguardando(c.env));
  const agrupa = await carregarAgrupa(c.env);
  const itens = [...mapa.values()].map((x) => {
    const ag = agrupa.get(x.base);
    const m = marca.get(x.base);
    const vis = m ? m.visibilidade : (x.auto ? "exclusivo" : "publico");
    return { base: x.base, nome: x.nome, grupo: x.grupo, refs: x.refs.map((r) => r.trim()).sort(), modelo: ag ? ag.modelo : x.modelo, agrupado: !!ag, detalhe: x.det.sort((a, b) => a.ref.localeCompare(b.ref, "pt", { numeric: true })).map((d) => ({ ...d, aguardando: aguard.has(d.ref.toLowerCase()) })), classes: [...x.classes].sort(), tamanhos: [...x.tamanhos].sort(), nome_curto: x.fora ? "Código fora do padrão: " + x.refs[0].trim() : (ag && ag.nome ? ag.nome : (x.plain || limpaNome(x.nome) || x.nome)), fora_padrao: !!x.fora, aguardando: vis === "publico" && x.refs.some((r) => aguard.has(r.trim().toLowerCase())), visibilidade: vis, obs: m?.obs || (!m && x.auto ? MOTIVO_EXCLUSIVO_AUTO : "") };
  }).sort((a, b) => a.nome.localeCompare(b.nome, "pt"));
  // Situação da ficha comercial por MODELO (foto, texto, categoria, coleção) + listas de categorias/coleções.
  const fichas: Record<string, { foto: boolean; texto: boolean; categoria_id: number | null; colecao_id: number | null }> = {};
  const ficha = (m: string) => (fichas[m] ||= { foto: false, texto: false, categoria_id: null, colecao_id: null });
  try {
    const agrMod = new Set([...(await carregarAgrupa(c.env)).values()].map((v) => v.modelo.toLowerCase()));
    const chaveId = (id: string) => (agrMod.has(String(id).trim().toLowerCase()) ? String(id).trim().toLowerCase() : modeloDe(id));
    for (const r of (await c.env.DB.prepare("SELECT DISTINCT modelo FROM loja_imagem UNION SELECT DISTINCT modelo FROM loja_midia WHERE tipo='foto' AND oculta=0").all<{ modelo: string }>()).results || []) ficha(chaveId(r.modelo)).foto = true;
    for (const r of (await c.env.DB.prepare("SELECT ref FROM loja_produto_extra WHERE COALESCE(texto,'') <> ''").all<{ ref: string }>()).results || []) ficha(chaveId(r.ref)).texto = true;
    for (const r of (await c.env.DB.prepare("SELECT modelo, categoria_id, colecao_id FROM catalogo_modelo").all<{ modelo: string; categoria_id: number | null; colecao_id: number | null }>()).results || []) { const f = ficha(String(r.modelo)); f.categoria_id = r.categoria_id; f.colecao_id = r.colecao_id; }
  } catch { /* tabelas novas ainda não existem: sem ficha */ }
  const lista = async (t: string) => ((await c.env.DB.prepare("SELECT id, nome, ordem, ativa" + (t === "catalogo_colecao" ? ", descricao, imagem, estado, publica_em" : "") + " FROM " + t + " ORDER BY ordem, nome").all<{ id: number; nome: string; ordem: number; ativa: number }>().catch(() => ({ results: [] as { id: number; nome: string; ordem: number; ativa: number }[] }))).results || []);
  let ponte: unknown = null;
  try { const r = await c.env.DB.prepare("SELECT valor FROM config WHERE chave='ponte_produtos_conferencia'").first<{ valor: string | null }>(); ponte = r?.valor ? JSON.parse(r.valor) : null; } catch { ponte = null; }
  const grupoCfg = ((await c.env.DB.prepare("SELECT grupo, modelo, categoria_id, colecao_id, tarja FROM catalogo_modelo_grupo").all<{ grupo: string; modelo: string; categoria_id: number | null; colecao_id: number | null; tarja: string | null }>().catch(() => ({ results: [] as { grupo: string; modelo: string; categoria_id: number | null; colecao_id: number | null; tarja: string | null }[] }))).results || []);
  // clientes donos de modelos exclusivos (o grupo CL junta as variantes da mesma família só quando o dono é o mesmo)
  const donos = (await c.env.DB.prepare("SELECT r.modelo, r.cliente_id AS id, COALESCE(cl.nome,'(cliente removido)') AS nome, cl.razao_social AS cliente_razao, cl.fantasia AS cliente_fantasia, cl.codigo_erp AS cliente_cod, cl.cnpj AS cliente_doc FROM catalogo_restricao_cliente r LEFT JOIN clientes cl ON cl.id=r.cliente_id").all<{ modelo: string; id: string; nome: string }>().catch(() => ({ results: [] as { modelo: string; id: string; nome: string }[] }))).results || [];
  const cats = await lista("catalogo_categoria");
  // Categorias do Syntech como OPÇÕES de escolha (sem recriar): se já existe uma criada com o mesmo nome, vem o id dela (é a mesma categoria).
  const categoriasSyntech = CATEGORIAS_SYNTECH.filter(([k]) => k !== "outros").map(([key, nome]) => ({ key, nome, id: (cats as { id: number; nome: string }[]).find((x) => chaveNomeCategoria(x.nome) === chaveNomeCategoria(nome))?.id ?? null }));
  return c.json({ itens, fotos_base: fotosBase, ponte, fichas, grupo_cfg: grupoCfg, donos, categorias: cats, categorias_syntech: categoriasSyntech, colecoes: await lista("catalogo_colecao") });
});

// AGRUPAR / SEPARAR produtos (manual). bases = códigos-pai (ex.: ["6644","6645"]). O modelo resultante usa o menor código
// (ou o grupo que um deles já tenha). Só organização: não altera cadastros do Syntech, fotos, descrições nem visibilidade.
visibilidade.post("/agrupar", async (c) => {
  const g = await soMaster(c, "catalogo.alterar"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ bases?: string[]; nome?: string }>().catch(() => ({} as { bases?: string[]; nome?: string }));
  const bases = [...new Set((Array.isArray(b.bases) ? b.bases : []).map((x) => String(x || "").trim().toLowerCase()).filter(Boolean))];
  const nome = String(b.nome || "").trim().slice(0, 80);
  if (bases.length < 1) return c.json({ error: "poucos", msg: "Escolha pelo menos 1 produto." }, 400);
  if (!nome) return c.json({ error: "nome", msg: "Dê um nome ao modelo agrupado." }, 400);
  if (bases.some((x) => x.startsWith("fora:") || /\s/.test(x))) return c.json({ error: "fora_padrao", msg: "Código fora do padrão não pode ser agrupado." }, 400);
  const atual = await carregarAgrupa(c.env);
  const existente = bases.map((x) => atual.get(x)?.modelo).find(Boolean);
  const alvo = existente || [...bases].sort((x, y) => x.localeCompare(y, "pt", { numeric: true }))[0];
  const quem = String((g.u as { usuario?: string; nome?: string }).usuario || (g.u as { nome?: string }).nome || "master");
  // quem já estava num grupo com o mesmo alvo mantém; os de OUTRO grupo também passam para o alvo
  const juntar = new Set(bases);
  for (const [bs, v] of atual) if (bases.some((x) => atual.get(x)?.modelo === v.modelo)) juntar.add(bs);
  const stmts = [...juntar].map((x) => c.env.DB.prepare("INSERT INTO catalogo_agrupa (base, modelo, nome, criado_em, criado_por) VALUES (?,?,?,datetime('now'),?) ON CONFLICT(base) DO UPDATE SET modelo=excluded.modelo, nome=excluded.nome").bind(x, alvo, nome, quem));
  await c.env.DB.batch(stmts);
  return c.json({ ok: true, modelo: alvo, n: juntar.size });
});
visibilidade.post("/desagrupar", async (c) => {
  const g = await soMaster(c, "catalogo.alterar"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ base?: string }>().catch(() => ({} as { base?: string }));
  const base = String(b.base || "").trim().toLowerCase();
  if (!base) return c.json({ error: "base_invalida" }, 400);
  await c.env.DB.prepare("DELETE FROM catalogo_agrupa WHERE base=?").bind(base).run();
  return c.json({ ok: true });
});

// ─────────── EDIÇÃO LIMITADA: o Master decide quando entra no catálogo ───────────
const ehED = (ref: string) => /^ED\d/i.test(String(ref || "").trim());
async function modelosED(env: Env) {
  const prods = ((await env.DB.prepare("SELECT ref, nome, classe, tamanhos, inativo FROM erp_produtos WHERE UPPER(TRIM(COALESCE(ref,''))) GLOB 'ED[0-9]*'").all<{ ref: string; nome: string | null; classe: string | null; tamanhos: string | null; inativo: number | null }>()).results || []).filter((p) => ehED(p.ref) && !p.inativo);
  const agr = await carregarAgrupa(env);
  const m = new Map<string, { modelo: string; refs: string[]; nome: string; tamanhos: Set<string>; detalhe: { ref: string; nome: string; classe: string; tamanhos: string[] }[] }>();
  for (const p of prods) {
    const k = agr.get(baseDoRef(p.ref))?.modelo ?? modeloDe(p.ref);
    const x = m.get(k) || { modelo: k, refs: [], nome: "", tamanhos: new Set<string>(), detalhe: [] };
    x.refs.push(p.ref);
    const tamsDoCodigo: string[] = [];
    try { for (const t of JSON.parse(p.tamanhos || "[]") as unknown[]) { const md = typeof t === "string" ? t : String((t as { medida?: string })?.medida || ""); if (md) tamsDoCodigo.push(md); } } catch { /* sem tamanhos */ }
    x.detalhe.push({ ref: p.ref.trim(), nome: String(p.nome || "").trim(), classe: String(p.classe || "").trim(), tamanhos: tamsDoCodigo });
    const nm = limpaNome(String(p.nome || "")).trim(); if (nm && (!x.nome || nm.length < x.nome.length)) x.nome = nm;
    try { for (const t of JSON.parse(p.tamanhos || "[]") as unknown[]) { const md = typeof t === "string" ? t : String((t as { medida?: string })?.medida || ""); if (md) x.tamanhos.add(md); } } catch { /* sem tamanhos */ }
    m.set(k, x);
  }
  return m;
}
async function descontosED(env: Env): Promise<Record<string, number>> {
  const v = (await env.DB.prepare("SELECT valor FROM config WHERE chave='desc_el_modelo'").first<{ valor: string | null }>().catch(() => null))?.valor || "{}";
  try { const o = JSON.parse(v); return o && typeof o === "object" ? (o as Record<string, number>) : {}; } catch { return {}; }
}
visibilidade.get("/edicao-limitada", async (c) => {
  const g = await soMaster(c); if ("erro" in g) return g.erro;
  await promoverEdAgendados(c.env);
  const mapa = await modelosED(c.env);
  const descM = await descontosED(c.env);
  const descGeral = Math.max(0, Math.min(90, Math.round(Number((await c.env.DB.prepare("SELECT valor FROM config WHERE chave='desc_el_pct'").first<{ valor: string | null }>().catch(() => null))?.valor) || 0)));
  const lib = new Map(((await c.env.DB.prepare("SELECT ref, liberado_em, liberado_por FROM catalogo_liberado_ref WHERE UPPER(TRIM(ref)) GLOB 'ED[0-9]*'").all<{ ref: string; liberado_em: string | null; liberado_por: string | null }>()).results || []).map((r) => [r.ref, r]));
  const dec = new Map(((await c.env.DB.prepare("SELECT ref, estado, entra_em, por, em FROM catalogo_ed").all<{ ref: string; estado: string; entra_em: string | null; por: string | null; em: string | null }>()).results || []).map((r) => [r.ref, r]));
  const est = (await c.env.DB.prepare("SELECT ref, SUM(saldo) AS s FROM erp_estoque WHERE UPPER(TRIM(ref)) GLOB 'ED[0-9]*' GROUP BY ref").all<{ ref: string; s: number }>().catch(() => ({ results: [] as { ref: string; s: number }[] }))).results || [];
  const res = (await c.env.DB.prepare("SELECT ref, SUM(qtd) AS q FROM erp_reserva WHERE UPPER(TRIM(ref)) GLOB 'ED[0-9]*' GROUP BY ref").all<{ ref: string; q: number }>().catch(() => ({ results: [] as { ref: string; q: number }[] }))).results || [];
  const fotos = ((await c.env.DB.prepare("SELECT DISTINCT UPPER(TRIM(modelo)) AS m FROM loja_imagem WHERE UPPER(TRIM(modelo)) GLOB 'ED[0-9]*'").all<{ m: string }>().catch(() => ({ results: [] as { m: string }[] }))).results || []).map((r) => r.m);
  const soma = (lista: { ref: string; s?: number; q?: number }[], refs: string[], k: "s" | "q") => lista.filter((r) => refs.some((x) => x.trim().toUpperCase() === String(r.ref).trim().toUpperCase())).reduce((a, r) => a + (Number(r[k]) || 0), 0);
  const itens = [...mapa.values()].map((x) => {
    const liberados = x.refs.filter((r) => lib.has(r));
    const ds = x.refs.map((r) => dec.get(r)).filter(Boolean) as { estado: string; entra_em: string | null; por: string | null; em: string | null }[];
    const prog = ds.find((d) => d.estado === "programado");
    const estado = liberados.length === x.refs.length ? "publicado" : prog ? "programado" : ds.some((d) => d.estado === "retirado") ? "retirado" : "aguardando";
    const d = prog || ds[0];
    const quem = estado === "publicado" && !d ? (lib.get(x.refs[0])?.liberado_por || "") : (d?.por || "");
    // estoque: capa e almofada ED são a mesma peça (controle pela CAPA) — soma só a capa quando existir
    const capas = x.refs.filter((r) => /C$/i.test(r.trim()));
    const baseEst = capas.length ? x.refs.filter((r) => !/A$/i.test(r.trim())) : x.refs;
    const dm = x.refs.map((r) => descM[r.trim().toUpperCase()]).find((n) => typeof n === "number");
    return { desconto: typeof dm === "number" ? dm : null, modelo: x.modelo, nome: x.nome, refs: x.refs.map((r) => r.trim()).sort(), detalhe: x.detalhe.sort((a, z) => a.ref.localeCompare(z.ref, "pt", { numeric: true })), tamanhos: x.tamanhos.size, estoque: soma(est, baseEst, "s"), reservado: soma(res, x.refs, "q"),
      foto_propria: x.refs.some((r) => fotos.some((f) => r.trim().toUpperCase().startsWith(f))), estado, parcial: liberados.length > 0 && liberados.length < x.refs.length,
      entra_em: estado === "programado" ? prog?.entra_em || null : null, quem: /^migracao/.test(quem) ? "" : quem };
  }).sort((a, z) => (a.nome || "").localeCompare(z.nome || "", "pt") || a.modelo.localeCompare(z.modelo, "pt", { numeric: true }));
  return c.json({ itens, desconto_geral: descGeral });
});
// DESCONTO POR MODELO da Edição Limitada. pct = número 0–90 (0 = sem desconto) ou null/"" (volta a valer o desconto geral). Só Master.
visibilidade.post("/edicao-limitada/desconto", async (c) => {
  const g = await soMaster(c, "catalogo.publicar"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ modelos?: string[]; pct?: number | string | null }>().catch(() => ({} as { modelos?: string[]; pct?: number | string | null }));
  const vazio = b.pct === null || b.pct === undefined || String(b.pct).trim() === "";
  const pct = vazio ? null : Number(String(b.pct).replace(",", "."));
  if (!vazio && (!Number.isFinite(pct as number) || (pct as number) < 0 || (pct as number) > 90)) return c.json({ error: "pct_invalido", msg: "Informe um desconto de 0 a 90%." }, 400);
  const mapa = await modelosED(c.env);
  const atual = await descontosED(c.env);
  let n = 0;
  for (const mod of (Array.isArray(b.modelos) ? b.modelos : []).slice(0, 500)) {
    const x = mapa.get(String(mod)); if (!x) continue; n++;
    for (const ref of x.refs) { const k = ref.trim().toUpperCase(); if (pct === null) delete atual[k]; else atual[k] = Math.round(pct as number); }
  }
  if (!n) return c.json({ error: "nenhum_modelo" }, 400);
  await registrarHistorico(c.env, g.u, "comercial", (Array.isArray(b.modelos) ? b.modelos : []).slice(0, 8).join(", "), "Desconto da Edição Limitada", "valor anterior no cadastro de descontos", vazio ? "sem desconto" : pct + "%");
  await c.env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES ('desc_el_modelo', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')").bind(JSON.stringify(atual)).run();
  return c.json({ ok: true, n });
});
visibilidade.post("/edicao-limitada/acao", async (c) => {
  const g = await soMaster(c, "catalogo.publicar"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ modelos?: string[]; acao?: string; data?: string; hora?: string }>().catch(() => ({} as { modelos?: string[]; acao?: string; data?: string; hora?: string }));
  const acao = String(b.acao || "");
  if (!["publicar", "programar", "aguardar", "retirar"].includes(acao)) return c.json({ error: "acao_invalida" }, 400);
  let entra: string | null = null;
  if (acao === "programar") {
    const m = String(b.data || "").trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/); const h = String(b.hora || "").trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!m || !h) return c.json({ error: "data_invalida", msg: "Informe a data como DD/MM/AAAA e a hora como HH:MM." }, 400);
    const [d, mes, a, hh, mi] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(h[1]), Number(h[2])];
    const dt = new Date(Date.UTC(a, mes - 1, d, hh + 3, mi)); // horário de Brasília (UTC-3) → UTC
    const volta = new Date(Date.UTC(a, mes - 1, d));
    if (hh > 23 || mi > 59 || volta.getUTCDate() !== d || volta.getUTCMonth() !== mes - 1) return c.json({ error: "data_invalida", msg: "Data ou hora que não existe." }, 400);
    if (dt.getTime() <= Date.now()) return c.json({ error: "data_passada", msg: "Escolha uma data e hora no futuro (ou use Publicar agora)." }, 400);
    entra = dt.toISOString().slice(0, 19).replace("T", " ");
  }
  const mapa = await modelosED(c.env);
  const quem = String((g.u as { nome?: string; usuario?: string }).nome || (g.u as { usuario?: string }).usuario || "Master");
  const estado = acao === "publicar" ? "publicado" : acao === "programar" ? "programado" : acao === "retirar" ? "retirado" : "aguardando";
  const stm = []; let n = 0;
  for (const mod of (Array.isArray(b.modelos) ? b.modelos : []).slice(0, 500)) {
    const x = mapa.get(String(mod)); if (!x) continue; n++;
    for (const ref of x.refs) {
      stm.push(acao === "publicar"
        ? c.env.DB.prepare("INSERT OR IGNORE INTO catalogo_liberado_ref (ref, liberado_em, liberado_por) VALUES (?, datetime('now'), ?)").bind(ref, quem)
        : c.env.DB.prepare("DELETE FROM catalogo_liberado_ref WHERE ref=?").bind(ref));
      stm.push(c.env.DB.prepare("INSERT INTO catalogo_ed (ref, estado, entra_em, por, em) VALUES (?,?,?,?,datetime('now')) ON CONFLICT(ref) DO UPDATE SET estado=excluded.estado, entra_em=excluded.entra_em, por=excluded.por, em=excluded.em").bind(ref, estado, entra, quem));
    }
  }
  if (!n) return c.json({ error: "nenhum_modelo" }, 400);
  for (let i = 0; i < stm.length; i += 90) await c.env.DB.batch(stm.slice(i, i + 90));
  await registrarHistorico(c.env, g.u, "comercial", (Array.isArray(b.modelos) ? b.modelos : []).slice(0, 8).join(", "), "Edição Limitada: " + acao + (entra ? " (entra em " + entra + " UTC)" : ""), "estado anterior", estado);
  return c.json({ ok: true, n });
});

// LIBERAR / VOLTAR A AGUARDAR um MODELO (todos os códigos dele) para os catálogos externos. Só Master.
async function refsDoModelo(c: import("hono").Context<{ Bindings: Env }>, modelo: string): Promise<string[]> {
  const todos = (await c.env.DB.prepare("SELECT ref FROM erp_produtos WHERE ref IS NOT NULL AND ref <> ''").all<{ ref: string }>()).results || [];
  const agr = await carregarAgrupa(c.env);
  return todos.map((r) => String(r.ref)).filter((r) => !ehED(r) && (agr.get(baseDoRef(r))?.modelo ?? modeloDe(r)) === modelo);
}
visibilidade.post("/liberar", async (c) => {
  const g = await soMaster(c, "catalogo.publicar"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ modelo?: string; aguardar?: boolean; sem_kt?: boolean; grupo?: string }>().catch(() => ({} as { modelo?: string; aguardar?: boolean; sem_kt?: boolean; grupo?: string }));
  const modelo = String(b.modelo || "").trim().toLowerCase();
  if (!modelo || modelo.startsWith("fora:")) return c.json({ error: "modelo_invalido", msg: "Esse código está fora do padrão e não pode ser liberado." }, 400);
  let refs = await refsDoModelo(c, modelo);
  // "Só os normais": os códigos de kit (KT) ficam como estão (aguardando).
  if (b.sem_kt) refs = refs.filter((r) => !/^KT/i.test(r.trim()));
  // Com "grupo" (Normal, KT, CL, PE) só os códigos DAQUELE grupo mudam: liberar o KT não libera o Normal do mesmo modelo.
  if (b.grupo && (GRUPOS as readonly string[]).includes(b.grupo)) refs = refs.filter((r) => grupoDoCodigo(r) === b.grupo);
  if (!refs.length) return c.json({ error: "modelo_sem_codigos" }, 404);
  const quem = String((g.u as { usuario?: string; nome?: string }).usuario || (g.u as { nome?: string }).nome || "master");
  const stmts = refs.map((r) => b.aguardar
    ? c.env.DB.prepare("DELETE FROM catalogo_liberado_ref WHERE ref=?").bind(r)
    : c.env.DB.prepare("INSERT OR IGNORE INTO catalogo_liberado_ref (ref, liberado_em, liberado_por) VALUES (?, datetime('now'), ?)").bind(r, quem));
  const jaLib = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM catalogo_liberado_ref WHERE ref IN (" + refs.map(() => "?").join(",") + ")").bind(...refs).first<{ n: number }>().catch(() => null))?.n ?? 0;
  for (let i = 0; i < stmts.length; i += 90) await c.env.DB.batch(stmts.slice(i, i + 90));
  await registrarHistorico(c.env, g.u, "visibilidade", (b.grupo ? b.grupo + " · " : "") + modelo, b.aguardar ? "Voltou a aguardar" : "Liberou nos catálogos", `${jaLib} de ${refs.length} código(s) liberados`, b.aguardar ? "0 liberados" : `${refs.length} de ${refs.length} liberados`);
  return c.json({ ok: true, n: refs.length });
});

// CLIENTES AUTORIZADOS a comprar um modelo exclusivo / private label (catálogo interno). Só Master.
visibilidade.get("/restricao", async (c) => {
  const g = await soMaster(c); if ("erro" in g) return g.erro;
  const modelo = String(c.req.query("modelo") || "").trim().toLowerCase();
  if (!modelo) return c.json({ error: "modelo_obrigatorio" }, 400);
  const { results } = await c.env.DB.prepare("SELECT r.cliente_id AS id, COALESCE(cl.nome, '(cliente removido)') AS nome, COALESCE(cl.cnpj,'') AS cnpj, cl.razao_social AS cliente_razao, cl.fantasia AS cliente_fantasia, cl.codigo_erp AS cliente_cod FROM catalogo_restricao_cliente r LEFT JOIN clientes cl ON cl.id = r.cliente_id WHERE r.modelo = ? ORDER BY nome")
    .bind(modelo).all<{ id: string; nome: string; cnpj: string }>().catch(() => ({ results: [] as { id: string; nome: string; cnpj: string }[] }));
  return c.json({ clientes: results });
});
visibilidade.post("/restricao", async (c) => {
  const g = await soMaster(c, "catalogo.liberar"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ modelo?: string; cliente_id?: string; remover?: boolean }>().catch(() => ({} as { modelo?: string; cliente_id?: string; remover?: boolean }));
  const modelo = String(b.modelo || "").trim().toLowerCase(), cid = String(b.cliente_id || "").trim();
  if (!modelo || !cid) return c.json({ error: "dados_invalidos" }, 400);
  const cliNome = (await c.env.DB.prepare("SELECT nome FROM clientes WHERE id=?").bind(cid).first<{ nome: string }>().catch(() => null))?.nome || cid;
  await registrarHistorico(c.env, g.u, "visibilidade", modelo, b.remover ? "Tirou cliente autorizado (exclusivo)" : "Autorizou cliente (exclusivo)", b.remover ? cliNome + " autorizado" : cliNome + " sem autorização", b.remover ? cliNome + " sem autorização" : cliNome + " autorizado");
  if (b.remover) await c.env.DB.prepare("DELETE FROM catalogo_restricao_cliente WHERE modelo=? AND cliente_id=?").bind(modelo, cid).run();
  else await c.env.DB.prepare("INSERT OR IGNORE INTO catalogo_restricao_cliente (modelo, cliente_id, criado_em) VALUES (?,?,datetime('now'))").bind(modelo, cid).run();
  return c.json({ ok: true });
});
// Busca de clientes (nome/CNPJ) para autorizar.
visibilidade.get("/clientes", async (c) => {
  const g = await soMaster(c); if ("erro" in g) return g.erro;
  const q = String(c.req.query("q") || "").trim().toLowerCase();
  if (q.length < 2) return c.json({ clientes: [] });
  const dig = q.replace(/\D+/g, "");
  const { results } = await c.env.DB.prepare("SELECT id, nome, COALESCE(cnpj,'') AS cnpj, COALESCE(cidade,'') AS cidade, COALESCE(uf,'') AS uf, razao_social AS cliente_razao, fantasia AS cliente_fantasia, codigo_erp AS cliente_cod FROM clientes WHERE LOWER(nome) LIKE ? OR LOWER(COALESCE(fantasia,'')) LIKE ? OR LOWER(COALESCE(razao_social,'')) LIKE ? OR COALESCE(codigo_erp,'') = ? OR (? <> '' AND REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-','') LIKE ?) ORDER BY nome LIMIT 15")
    .bind("%" + q + "%", "%" + q + "%", "%" + q + "%", q, dig, "%" + dig + "%").all<{ id: string; nome: string; cnpj: string; cidade: string; uf: string }>().catch(() => ({ results: [] as { id: string; nome: string; cnpj: string; cidade: string; uf: string }[] }));
  return c.json({ clientes: results });
});

// CATEGORIAS e COLEÇÕES (organização comercial). tipo = 'categoria' | 'colecao'. Só Master.
visibilidade.post("/lista", async (c) => {
  const g = await soMaster(c, "catalogo.alterar"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ tipo?: string; id?: number; nome?: string; ordem?: number; ativa?: boolean; excluir?: boolean; descricao?: string; imagem?: string; estado?: string; publica_em?: string | null; usarDoSyntech?: boolean }>().catch(() => ({} as { tipo?: string; id?: number; nome?: string; ordem?: number; ativa?: boolean; excluir?: boolean; descricao?: string; imagem?: string; estado?: string; publica_em?: string | null }));
  const t = b.tipo === "colecao" ? "catalogo_colecao" : b.tipo === "categoria" ? "catalogo_categoria" : "";
  if (!t) return c.json({ error: "tipo_invalido" }, 400);
  if (b.excluir && b.id) {
    const ex = await c.env.DB.prepare("SELECT nome FROM " + t + " WHERE id=?").bind(b.id).first<{ nome: string }>().catch(() => null);
    await registrarHistorico(c.env, g.u, t === "catalogo_colecao" ? "colecao" : "categoria", ex?.nome || String(b.id), "Excluída", ex?.nome || "", "excluída");
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM " + t + " WHERE id=?").bind(b.id),
      c.env.DB.prepare("UPDATE catalogo_modelo SET " + (t === "catalogo_colecao" ? "colecao_id" : "categoria_id") + "=NULL WHERE " + (t === "catalogo_colecao" ? "colecao_id" : "categoria_id") + "=?").bind(b.id),
      c.env.DB.prepare("UPDATE catalogo_modelo_grupo SET " + (t === "catalogo_colecao" ? "colecao_id" : "categoria_id") + "=NULL WHERE " + (t === "catalogo_colecao" ? "colecao_id" : "categoria_id") + "=?").bind(b.id),
    ]);
    return c.json({ ok: true });
  }
  const nome = String(b.nome || "").trim().slice(0, 80);
  if (!nome) return c.json({ error: "nome_obrigatorio" }, 400);
  const areaL = t === "catalogo_colecao" ? "colecao" : "categoria";
  // SEM CATEGORIA REPETIDA NO MENU: o mesmo nome (sem acento/caixa/"Linha") de outra categoria criada ou de uma do Syntech é recusado.
  // Para usar uma categoria do Syntech na hora de vincular modelos, o botão da tela manda usarDoSyntech (cria a ligação com o mesmo nome).
  if (t === "catalogo_categoria") {
    const ch = chaveNomeCategoria(nome);
    const doSyn = CATEGORIAS_SYNTECH.find(([, n]) => chaveNomeCategoria(n) === ch);
    const outras = (await c.env.DB.prepare("SELECT id, nome FROM catalogo_categoria").all<{ id: number; nome: string }>().catch(() => ({ results: [] as { id: number; nome: string }[] }))).results || [];
    const igual = outras.find((o) => o.id !== (b.id || 0) && chaveNomeCategoria(o.nome) === ch);
    const nomeAtual = b.id ? outras.find((o) => o.id === b.id)?.nome : undefined;
    const mudouNome = !b.id || chaveNomeCategoria(nomeAtual || "") !== ch;
    if (mudouNome && igual && (b as { usarDoSyntech?: boolean }).usarDoSyntech) return c.json({ ok: true, id: igual.id });
    if (mudouNome && igual) return c.json({ error: "categoria_repetida", msg: `Já existe a categoria "${igual.nome}". Use a que já existe.` }, 409);
    if (mudouNome && doSyn && !(b as { usarDoSyntech?: boolean }).usarDoSyntech) return c.json({ error: "categoria_do_syntech", msg: `"${doSyn[1]}" já é uma categoria do Syntech. Use o botão "Usar para vincular modelos" na lista do Syntech, sem criar de novo.` }, 409);
  }
  const antesL = b.id ? await c.env.DB.prepare("SELECT * FROM " + t + " WHERE id=?").bind(b.id).first<Record<string, unknown>>().catch(() => null) : null;
  if (b.id) {
    const campos: Record<string, unknown> = { nome, ordem: b.ordem, ativa: b.ativa == null ? undefined : (b.ativa ? 1 : 0), descricao: b.descricao, imagem: b.imagem, estado: b.estado, publica_em: b.publica_em };
    const mud = Object.entries(campos).filter(([k, v]) => v !== undefined && String(v ?? "") !== String(antesL?.[k] ?? ""));
    if (mud.length) await registrarHistorico(c.env, g.u, areaL, String(antesL?.nome || nome), "Alterou " + mud.map(([k]) => k).join(", "), Object.fromEntries(mud.map(([k]) => [k, antesL?.[k] ?? null])), Object.fromEntries(mud));
    await c.env.DB.prepare("UPDATE " + t + " SET nome=?, ordem=COALESCE(?, ordem), ativa=COALESCE(?, ativa) WHERE id=?").bind(nome, b.ordem ?? null, b.ativa == null ? null : (b.ativa ? 1 : 0), b.id).run();
    if (t === "catalogo_colecao" && (b.descricao !== undefined || b.imagem !== undefined || b.estado !== undefined || b.publica_em !== undefined)) {
      const estado = b.estado === undefined ? null : ["rascunho", "publicada", "futura"].includes(b.estado) ? b.estado : "rascunho";
      const publica = b.publica_em === undefined ? undefined : (/^\d{4}-\d{2}-\d{2}$/.test(String(b.publica_em || "")) ? String(b.publica_em) : null);
      const im = b.imagem === undefined ? null : String(b.imagem || "").trim();
      if (im && !/^https:\/\//i.test(im)) return c.json({ error: "imagem_invalida", msg: "O endereço da imagem precisa começar com https://." }, 400);
      await c.env.DB.prepare("UPDATE catalogo_colecao SET descricao=CASE WHEN ?1 IS NULL THEN descricao ELSE ?1 END, imagem=CASE WHEN ?2 IS NULL THEN imagem ELSE ?2 END, estado=COALESCE(?3, estado), publica_em=CASE WHEN ?4=1 THEN ?5 ELSE publica_em END WHERE id=?6")
        .bind(b.descricao === undefined ? null : String(b.descricao || "").slice(0, 400), b.imagem === undefined ? null : im, estado, publica === undefined ? 0 : 1, publica ?? null, b.id).run();
    }
  }
  else {
    await registrarHistorico(c.env, g.u, areaL, nome, "Criada", "—", nome);
    const ins = await c.env.DB.prepare("INSERT INTO " + t + " (nome, ordem, ativa) VALUES (?, COALESCE(?, (SELECT COALESCE(MAX(ordem),0)+1 FROM " + t + ")), 1)").bind(nome, b.ordem ?? null).run();
    return c.json({ ok: true, id: Number((ins.meta as { last_row_id?: number }).last_row_id) || undefined });
  }
  return c.json({ ok: true });
});
// Categoria/coleção de um MODELO.
visibilidade.post("/modelo-cfg", async (c) => {
  const g = await soMaster(c, "catalogo.alterar"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ modelo?: string; categoria_id?: number | null; colecao_id?: number | null }>().catch(() => ({} as { modelo?: string; categoria_id?: number | null; colecao_id?: number | null }));
  const modelo = String(b.modelo || "").trim().toLowerCase();
  if (!modelo || modelo.length > 40) return c.json({ error: "modelo_invalido" }, 400);
  { const n = await nomesDeOpcoes(c.env); const ant = await c.env.DB.prepare("SELECT categoria_id, colecao_id FROM catalogo_modelo WHERE modelo=?").bind(modelo).first<{ categoria_id: number | null; colecao_id: number | null }>().catch(() => null);
    await registrarHistorico(c.env, g.u, "categoria", modelo, "Categoria/coleção do modelo", `${n.cat.get(Number(ant?.categoria_id)) || "sem categoria"} · ${n.col.get(Number(ant?.colecao_id)) || "sem coleção"}`, `${n.cat.get(Number(b.categoria_id)) || "sem categoria"} · ${n.col.get(Number(b.colecao_id)) || "sem coleção"}`); }
  await c.env.DB.prepare("INSERT INTO catalogo_modelo (modelo, categoria_id, colecao_id, atualizado_em) VALUES (?,?,?,datetime('now')) ON CONFLICT(modelo) DO UPDATE SET categoria_id=excluded.categoria_id, colecao_id=excluded.colecao_id, atualizado_em=datetime('now')")
    .bind(modelo, b.categoria_id ?? null, b.colecao_id ?? null).run();
  return c.json({ ok: true });
});

// HISTÓRICO de alterações (só leitura). Filtros: area, q (texto), limite.
visibilidade.get("/historico", async (c) => {
  const g = await soMaster(c); if ("erro" in g) return g.erro;
  const area = String(c.req.query("area") || ""), q = String(c.req.query("q") || "").trim().toLowerCase();
  const lim = Math.min(500, Math.max(1, Number(c.req.query("limite")) || 100));
  const w: string[] = [], bind: unknown[] = [];
  if (area) { w.push("area=?"); bind.push(area); }
  if (q) { w.push("(lower(COALESCE(alvo,'')||' '||COALESCE(acao,'')||' '||COALESCE(usuario,'')||' '||COALESCE(antes,'')||' '||COALESCE(depois,'')) LIKE ?)"); bind.push("%" + q + "%"); }
  const { results } = await c.env.DB.prepare("SELECT id, datetime(em,'-3 hours') AS em, usuario, area, alvo, acao, antes, depois FROM catalogo_historico" + (w.length ? " WHERE " + w.join(" AND ") : "") + " ORDER BY id DESC LIMIT " + lim)
    .bind(...bind).all().catch(() => ({ results: [] }));
  return c.json({ itens: results });
});

// VISIBILIDADE POR PÚBLICO: o que o Master escondeu só do Interno, só do Representante ou só do Cliente (por grupo+modelo ou código).
// Vale no servidor (catálogo, preços, estoque e fechamento do pedido) quando a regra nova está ligada.
const ALVOS = ["interno", "representante", "cliente"];
visibilidade.get("/alvo", async (c) => {
  const g = await soMaster(c); if ("erro" in g) return g.erro;
  const { results } = await c.env.DB.prepare("SELECT chave, alvo FROM catalogo_visib_alvo").all<{ chave: string; alvo: string }>().catch(() => ({ results: [] as { chave: string; alvo: string }[] }));
  return c.json({ ok: true, regra_nova: await regraNovaLigada(c.env), esconde: results });
});
visibilidade.post("/alvo", async (c) => {
  const g = await soMaster(c, "catalogo.alterar"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ chaves?: string[]; alvo?: string; esconder?: boolean }>().catch(() => ({} as { chaves?: string[]; alvo?: string; esconder?: boolean }));
  const alvo = String(b.alvo || "");
  if (!ALVOS.includes(alvo)) return c.json({ error: "alvo_invalido", msg: "Escolha Interno, Representante ou Cliente." }, 400);
  const chaves = [...new Set((Array.isArray(b.chaves) ? b.chaves : []).map((x) => String(x || "").trim().toLowerCase()).filter((x) => x && x.length <= 40))].slice(0, 500);
  if (!chaves.length) return c.json({ error: "sem_chaves", msg: "Escolha pelo menos um código." }, 400);
  const quem = String((g.u as { nome?: string; usuario?: string }).nome || (g.u as { usuario?: string }).usuario || "");
  const jaEsconde = new Set(((await c.env.DB.prepare("SELECT chave FROM catalogo_visib_alvo WHERE alvo=?").bind(alvo).all<{ chave: string }>().catch(() => ({ results: [] as { chave: string }[] }))).results || []).map((r) => r.chave));
  const stmts: D1PreparedStatement[] = [];
  let mudou = 0;
  for (const k of chaves) {
    if (!!b.esconder === jaEsconde.has(k)) continue;
    mudou++;
    stmts.push(b.esconder ? c.env.DB.prepare("INSERT OR IGNORE INTO catalogo_visib_alvo (chave, alvo, atualizado_em, atualizado_por) VALUES (?,?,datetime('now'),?)").bind(k, alvo, quem) : c.env.DB.prepare("DELETE FROM catalogo_visib_alvo WHERE chave=? AND alvo=?").bind(k, alvo));
    await registrarHistorico(c.env, g.u, "visibilidade", k, "Visibilidade do " + alvo, b.esconder ? "aparece" : "escondido", b.esconder ? "escondido" : "aparece");
  }
  for (let i = 0; i < stmts.length; i += 90) await c.env.DB.batch(stmts.slice(i, i + 90));
  return c.json({ ok: true, n: mudou });
});

// QUEM VÊ de verdade, por código: 1 = aparece, 0 = não aparece, para Interno (equipe sem acesso integral), Representante e Cliente
// (os dois com a visão comum). Só LÊ: usa a mesma regra do catálogo (codigosEscondidos). Não grava nada.
// SITUAÇÃO COMERCIAL (Em linha · Fora de linha · Futuro lançamento) por código, e o que está com/sem estoque entre os fora de linha.
// Só leitura: quem grava é o POST abaixo. A marca é por GRUPO e fica em catalogo_situacao.linha (o mesmo controle de linha de sempre).
visibilidade.get("/situacao-comercial", async (c) => {
  const g = await soMaster(c); if ("erro" in g) return g.erro;
  const sit = await carregarSituacao(c.env), agr = await carregarAgrupa(c.env);
  const refs = await refsDoCadastro(c.env);
  const esgotadas = new Set(await refsEsgotados(c.env));
  const linha: Record<string, LinhaComercial> = {}, semEstoque: string[] = [];
  for (const r of refs) { const l = linhaDe(sit, agr, r); if (l === "em_linha") continue; linha[r.toLowerCase()] = l; if (l === "fora_de_linha" && esgotadas.has(r.toLowerCase())) semEstoque.push(r.toLowerCase()); }
  return c.json({ ok: true, linha, sem_estoque: semEstoque });
});
const NOME_LINHA: Record<string, string> = { em_linha: "Em linha", fora_de_linha: "Fora de linha", futuro: "Futuro lançamento" };
visibilidade.post("/situacao-comercial", async (c) => {
  const g = await soMaster(c, "catalogo.alterar"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ grupo?: string; modelos?: string[]; linha?: string }>().catch(() => ({} as { grupo?: string; modelos?: string[]; linha?: string }));
  const grupo = String(b.grupo || "");
  if (!(GRUPOS as readonly string[]).includes(grupo)) return c.json({ error: "grupo_invalido", msg: "Grupo inválido." }, 400);
  if (!["em_linha", "fora_de_linha", "futuro"].includes(String(b.linha))) return c.json({ error: "linha_invalida", msg: "Escolha a situação." }, 400);
  const modelos = [...new Set((Array.isArray(b.modelos) ? b.modelos : []).map((x) => String(x || "").trim().toLowerCase()).filter(Boolean))].slice(0, 500);
  if (!modelos.length) return c.json({ error: "sem_modelos", msg: "Escolha pelo menos um modelo." }, 400);
  const nova = String(b.linha);
  const quem = String((g.u as { nome?: string; usuario?: string }).nome || (g.u as { usuario?: string }).usuario || "");
  const atuais = new Map(((await c.env.DB.prepare("SELECT chave, linha FROM catalogo_situacao").all<{ chave: string; linha: string | null }>().catch(() => ({ results: [] as { chave: string; linha: string | null }[] }))).results || []).map((r) => [r.chave, r.linha]));
  const stm: D1PreparedStatement[] = [];
  for (const m of modelos) {
    const chave = chaveGrupo(grupo, m);
    const antes = atuais.get(chave) || "em_linha";
    if (antes === nova) continue;
    await registrarHistorico(c.env, g.u, "comercial", grupo.toUpperCase() + " · " + m, "Situação comercial", NOME_LINHA[antes] || antes, NOME_LINHA[nova]);
    // Em linha = sem marca (volta ao padrão). A categoria/coleção da vitrine desse registro não muda.
    stm.push(c.env.DB.prepare("INSERT INTO catalogo_situacao (chave, categoria, linha, por, em) VALUES (?, 'atual', ?, ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET linha=excluded.linha, por=excluded.por, em=excluded.em").bind(chave, nova === "em_linha" ? null : nova, quem));
  }
  if (stm.length) await c.env.DB.batch(stm);
  return c.json({ ok: true, n: stm.length });
});

visibilidade.get("/efetiva", async (c) => {
  const g = await soMaster(c); if ("erro" in g) return g.erro;
  const refs = await refsDoCadastro(c.env);
  const calc = async (forcar: boolean) => { const [interno, rep, cli] = await Promise.all([codigosEscondidos(c.env, { visao: "equipe_comum", alvo: "interno", forcarAlvo: forcar }), codigosEscondidos(c.env, { visao: "publico", alvo: "representante", forcarAlvo: forcar }), codigosEscondidos(c.env, { visao: "publico", alvo: "cliente", forcarAlvo: forcar })]);
    const por: Record<string, string> = {};
    for (const r of refs) por[r.toLowerCase()] = (refOculta(interno, r) ? "0" : "1") + (refOculta(rep, r) ? "0" : "1") + (refOculta(cli, r) ? "0" : "1");
    return por; };
  // SEM ESTOQUE: KT / ED / PE são limitados — sem saldo nenhum o catálogo NÃO mostra (nem para a equipe). O indicador não pode ficar
  // verde nesse caso: um quarto marcador (0) diz "sem estoque", e a tela mostra tudo cinza com esse aviso. Almofada (…A) usa o saldo da capa (…C).
  // Mede só o saldo lido do Syntech (as reservas de pedidos em andamento não entram aqui).
  const saldos = new Map<string, number>();
  for (const r of ((await c.env.DB.prepare("SELECT lower(ref) AS ref, COALESCE(SUM(saldo),0) AS s FROM erp_estoque GROUP BY lower(ref)").all<{ ref: string; s: number }>().catch(() => ({ results: [] as { ref: string; s: number }[] }))).results || [])) saldos.set(r.ref, Number(r.s) || 0);
  const limitado = (r: string) => /^(KT|ED\d|PE\d)/i.test(r);
  const saldoDaPeca = (r: string) => { const k = r.toLowerCase(); const capa = /a$/.test(k) ? saldos.get(k.slice(0, -1) + "c") : undefined; return Math.max(saldos.get(k) ?? 0, capa ?? 0); };
  const baseDe = (r: string) => (/\d{3,5}/.exec(r)?.[0] || r).toLowerCase();
  const limitadasPorBase = new Map<string, string[]>();
  for (const r of refs) if (limitado(r)) { const b = baseDe(r); limitadasPorBase.set(b, [...(limitadasPorBase.get(b) || []), r]); }
  const semEstoqueBase = new Set<string>();
  for (const [b, l] of limitadasPorBase) if (l.every((r) => saldoDaPeca(r) <= 0)) semEstoqueBase.add(b);
  const marca = (por: Record<string, string>) => { for (const r of refs) if (semEstoqueBase.has(baseDe(r))) por[r.toLowerCase()] = "000" + "0"; return por; };
  // por = o que vale HOJE; nova = como ficará com a regra nova ligada (inclui o que foi escondido por público)
  return c.json({ ok: true, por: marca(await calc(false)), nova: marca(await calc(true)), regra_nova: await regraNovaLigada(c.env), sem_estoque: [...semEstoqueBase] });
});

// Categoria comercial de um modelo DENTRO de um grupo (Normal, ED, KT, CL, PE). Cada grupo é independente: antes de mudar
// um, os outros grupos do mesmo modelo recebem uma cópia do valor que já valia, para não mudarem junto. Não toca no
// Syntech nem no código do produto. Vários modelos de uma vez (lote). Só Master / permissão do catálogo.
visibilidade.post("/grupo-cfg", async (c) => {
  const g = await soMaster(c, "catalogo.alterar"); if ("erro" in g) return g.erro;
  type CorpoGrupo = { grupo?: string; modelos?: string[]; categoria_id?: number | null; colecao_id?: number | null };
  const b = await c.req.json<CorpoGrupo>().catch(() => ({} as CorpoGrupo));
  const mudaCat = "categoria_id" in b, mudaCol = "colecao_id" in b; // só grava o que veio: categoria e coleção são independentes
  if (!mudaCat && !mudaCol) return c.json({ error: "nada", msg: "Nada para alterar." }, 400);
  const grupo = String(b.grupo || "");
  if (!(GRUPOS as readonly string[]).includes(grupo)) return c.json({ error: "grupo_invalido", msg: "Grupo inválido." }, 400);
  const modelos = [...new Set((Array.isArray(b.modelos) ? b.modelos : []).map((x) => String(x || "").trim().toLowerCase()).filter(Boolean))].slice(0, 500);
  if (!modelos.length) return c.json({ error: "sem_modelos", msg: "Escolha pelo menos um modelo." }, 400);
  const cat = b.categoria_id == null ? null : Number(b.categoria_id);
  const col = b.colecao_id == null ? null : Number(b.colecao_id);
  if (col !== null && !(await c.env.DB.prepare("SELECT 1 AS x FROM catalogo_colecao WHERE id=?").bind(col).first())) return c.json({ error: "colecao_inexistente", msg: "Essa coleção não existe mais." }, 400);
  if (cat !== null) {
    const ok = await c.env.DB.prepare("SELECT 1 AS x FROM catalogo_categoria WHERE id=?").bind(cat).first();
    if (!ok) return c.json({ error: "categoria_inexistente", msg: "Essa categoria não existe mais." }, 400);
  }
  const quem = String((g.u as { nome?: string; usuario?: string }).nome || (g.u as { usuario?: string }).usuario || "");
  const agr = await carregarAgrupa(c.env);
  const gruposDoModelo = new Map<string, Set<string>>();
  for (const r of (await c.env.DB.prepare("SELECT ref FROM erp_produtos WHERE ref IS NOT NULL AND ref <> ''").all<{ ref: string }>()).results || []) {
    const m = (agr.get(baseDoRef(r.ref))?.modelo ?? modeloDe(r.ref)).toLowerCase();
    (gruposDoModelo.get(m) || gruposDoModelo.set(m, new Set()).get(m)!).add(grupoDoCodigo(r.ref));
  }
  const nomes = await nomesDeOpcoes(c.env);
  const stmts: D1PreparedStatement[] = [];
  for (const m of modelos) {
    const antigo = await c.env.DB.prepare("SELECT categoria_id, colecao_id FROM catalogo_modelo WHERE modelo=?").bind(m).first<{ categoria_id: number | null; colecao_id: number | null }>().catch(() => null);
    for (const outro of gruposDoModelo.get(m) || []) {
      if (outro === grupo || !(GRUPOS as readonly string[]).includes(outro) || !antigo) continue;
      stmts.push(c.env.DB.prepare("INSERT OR IGNORE INTO catalogo_modelo_grupo (grupo, modelo, categoria_id, colecao_id, atualizado_em, atualizado_por) VALUES (?,?,?,?,datetime('now'),?)").bind(outro, m, antigo.categoria_id, antigo.colecao_id, "cópia ao separar os grupos"));
    }
    const noGrupo = await c.env.DB.prepare("SELECT categoria_id, colecao_id FROM catalogo_modelo_grupo WHERE grupo=? AND modelo=?").bind(grupo, m).first<{ categoria_id: number | null; colecao_id: number | null }>().catch(() => null);
    const base = noGrupo || antigo || { categoria_id: null, colecao_id: null };
    const novaCat = mudaCat ? cat : base.categoria_id, novaCol = mudaCol ? col : base.colecao_id;
    await registrarHistorico(c.env, g.u, mudaCat ? "categoria" : "colecao", grupo + " · " + m, mudaCat && mudaCol ? "Categoria e coleção no grupo" : mudaCat ? "Categoria no grupo" : "Coleção no grupo", mudaCat ? (nomes.cat.get(Number(base.categoria_id)) || "sem categoria") : (nomes.col.get(Number(base.colecao_id)) || "sem coleção"), mudaCat ? (nomes.cat.get(Number(novaCat)) || "sem categoria") : (nomes.col.get(Number(novaCol)) || "sem coleção"));
    stmts.push(c.env.DB.prepare("INSERT INTO catalogo_modelo_grupo (grupo, modelo, categoria_id, colecao_id, atualizado_em, atualizado_por) VALUES (?,?,?,?,datetime('now'),?) ON CONFLICT(grupo, modelo) DO UPDATE SET categoria_id=excluded.categoria_id, colecao_id=excluded.colecao_id, atualizado_em=datetime('now'), atualizado_por=excluded.atualizado_por").bind(grupo, m, novaCat, novaCol, quem));
    // o grupo Normal continua refletido no cadastro antigo (outras telas ainda leem de lá)
    if (grupo === "normal") stmts.push(c.env.DB.prepare("INSERT INTO catalogo_modelo (modelo, categoria_id, colecao_id, atualizado_em) VALUES (?,?,?,datetime('now')) ON CONFLICT(modelo) DO UPDATE SET categoria_id=excluded.categoria_id, colecao_id=excluded.colecao_id, atualizado_em=datetime('now')").bind(m, novaCat, novaCol));
  }
  await c.env.DB.batch(stmts);
  return c.json({ ok: true, n: modelos.length });
});

// TARJA PERSONALIZADA: texto livre que aparece sobre a foto do produto no catálogo (igual ao selo "Últimas unidades"). Por modelo e por grupo.
// Vazio/null = sem tarja. Só organiza o catálogo; não altera produto, preço, estoque nem o Syntech.
visibilidade.post("/grupo-tarja", async (c) => {
  const g = await soMaster(c, "catalogo.alterar"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ grupo?: string; modelos?: string[]; tarja?: string | null }>().catch(() => ({} as { grupo?: string; modelos?: string[]; tarja?: string | null }));
  const grupo = String(b.grupo || "");
  if (!(GRUPOS as readonly string[]).includes(grupo)) return c.json({ error: "grupo_invalido", msg: "Grupo inválido." }, 400);
  const modelos = [...new Set((Array.isArray(b.modelos) ? b.modelos : []).map((x) => String(x || "").trim().toLowerCase()).filter(Boolean))].slice(0, 500);
  if (!modelos.length) return c.json({ error: "sem_modelos", msg: "Escolha pelo menos um modelo." }, 400);
  let tarja = b.tarja == null ? "" : String(b.tarja).replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 24);
  if (tarja) tarja = tarja.charAt(0).toUpperCase() + tarja.slice(1);
  const quem = String((g.u as { nome?: string; usuario?: string }).nome || (g.u as { usuario?: string }).usuario || "");
  const stmts: D1PreparedStatement[] = [];
  for (const m of modelos) {
    const antes = await c.env.DB.prepare("SELECT tarja FROM catalogo_modelo_grupo WHERE grupo=? AND modelo=?").bind(grupo, m).first<{ tarja: string | null }>().catch(() => null);
    if ((antes?.tarja || "") === tarja) continue;
    await registrarHistorico(c.env, g.u, "comercial", grupo + " · " + m, "Tarja personalizada", antes?.tarja || "sem tarja", tarja || "sem tarja");
    // linha nova herda categoria/coleção do cadastro antigo (para não apagar o que já valia)
    const legado = await c.env.DB.prepare("SELECT categoria_id, colecao_id FROM catalogo_modelo WHERE modelo=?").bind(m).first<{ categoria_id: number | null; colecao_id: number | null }>().catch(() => null);
    stmts.push(c.env.DB.prepare("INSERT INTO catalogo_modelo_grupo (grupo, modelo, categoria_id, colecao_id, tarja, atualizado_em, atualizado_por) VALUES (?,?,?,?,?,datetime('now'),?) ON CONFLICT(grupo, modelo) DO UPDATE SET tarja=excluded.tarja, atualizado_em=datetime('now'), atualizado_por=excluded.atualizado_por").bind(grupo, m, grupo === "normal" ? legado?.categoria_id ?? null : null, grupo === "normal" ? legado?.colecao_id ?? null : null, tarja || null, quem));
  }
  if (stmts.length) await c.env.DB.batch(stmts);
  return c.json({ ok: true, n: stmts.length });
});

// Define a visibilidade de um modelo. 'publico' = remove a marcação (volta a aparecer).
visibilidade.post("/", async (c) => {
  const g = await soMaster(c, "catalogo.alterar"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ base?: string; visibilidade?: string; obs?: string }>().catch(() => ({} as { base?: string; visibilidade?: string; obs?: string }));
  const base = String(b.base || "").trim().toLowerCase();
  const vis = String(b.visibilidade || "").trim();
  if (!base || base.length > 40) return c.json({ error: "base_invalida" }, 400);
  if (!VALIDAS.has(vis)) return c.json({ error: "visibilidade_invalida", msg: "Opção inválida." }, 400);
  const antesVis = (await c.env.DB.prepare("SELECT visibilidade FROM produto_visibilidade WHERE lower(ref)=?").bind(base).first<{ visibilidade: string }>().catch(() => null))?.visibilidade || "publico";
  if (antesVis !== vis) await registrarHistorico(c.env, g.u, "visibilidade", base, "Regra do código", antesVis, vis);
  if (vis === "publico") {
    await c.env.DB.prepare("DELETE FROM produto_visibilidade WHERE lower(ref)=?").bind(base).run();
  } else {
    await c.env.DB.prepare(
      "INSERT INTO produto_visibilidade (ref, visibilidade, obs, atualizado_em) VALUES (?,?,?,datetime('now')) ON CONFLICT(ref) DO UPDATE SET visibilidade=excluded.visibilidade, obs=excluded.obs, atualizado_em=datetime('now')"
    ).bind(base, vis, String(b.obs || "").trim().slice(0, 200) || null).run();
  }
  return c.json({ ok: true });
});
