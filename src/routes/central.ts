import { carregarCores } from "../cores-kit";
import { Hono } from "hono";
import type { Env } from "../index";
import { exigirAlgumaPagina } from "../permissoes";
import { carregarAgrupa, modeloCom, medidaDaDescricao } from "../produto-visibilidade";
import { formatarComposicao } from "../composicao";
import { grupoDoCodigo } from "../catalogo-grupos";
import { tipoDe } from "../classificar";

// CENTRAL DE PRODUTOS — uma linha por MODELO (número do código no Syntech; mesma regra da Gestão de Catálogos).
// Etapa 1: lista + Dados gerais + Cores e tamanhos. LÊ as tabelas atuais (erp_produtos, produtos, modelo_tamanhos,
// produto_insumos, catalogo_modelo) e só GRAVA em central_modelo (galga, especificação do fio, situação).
// Nada de custo/preço aqui (etapa própria, restrita ao Master).
export const central = new Hono<{ Bindings: Env }>();

const PAGINAS = ["cadastros", "produtos"];
const limpaNome = (n: string) => String(n || "").replace(/^\s*(ALMOFADAS?|CAPAS?|PESEIRAS?|MANTAS?|KITS?)\s+/i, "").replace(/\s+(KING|QUEEN|MANTA)\b.*$/i, "").replace(/\s*\+.*$/, "").trim();
export const norm = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
export const normTam = (s: unknown) => norm(s).replace(/\s/g, "").replace(/,/g, ".");

type ErpRow = { ref: string; nome: string | null; classe: string | null; grupo: string | null; tamanhos: string | null; cores: string | null; composicao: string | null; fios: string | null; inativo: number | null; preco_atacado: number | null };
type LocalRow = { id: string; ref: string | null; nome: string; tamanho: string | null; cor: string | null; ativo: number; tipo: string | null };

export async function carregarBase(env: Env) {
  const erp = (await env.DB.prepare("SELECT ref, nome, classe, grupo, tamanhos, cores, composicao, fios, inativo, preco_atacado FROM erp_produtos").all<ErpRow>()).results || [];
  const locais = (await env.DB.prepare("SELECT id, ref, nome, tamanho, cor, ativo, tipo FROM produtos").all<LocalRow>()).results || [];
  const insumos = (await env.DB.prepare("SELECT produto_id, COUNT(*) AS n FROM produto_insumos GROUP BY produto_id").all<{ produto_id: string; n: number }>().catch(() => ({ results: [] as { produto_id: string; n: number }[] }))).results || [];
  const agr = await carregarAgrupa(env);
  const fotosBase = String((await env.DB.prepare("SELECT valor FROM config WHERE chave='erp_fotos_base'").first<{ valor: string | null }>().catch(() => null))?.valor || "https://bigtricot.syntechsistemas.com").replace(/\/+$/, "");
  return { erp, locais, comInsumo: new Map(insumos.map((i) => [i.produto_id, i.n])), agr, fotosBase };
}

// Monta os modelos. Códigos fora do padrão (com espaço) não entram (ficam como Pendente na Gestão de Catálogos).
export function agrupar(b: Awaited<ReturnType<typeof carregarBase>>) {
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

export function nomeDoModelo(x: { erp: ErpRow[]; locais: LocalRow[] }): string {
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

// ── FICHA TÉCNICA — LISTAGEM (Fase 2, SÓ LEITURA): uma linha por referência × tamanho, para a tela agrupar Modelo › Tipo › Tamanho.
// Reaproveita o agrupamento da Central (modeloCom), a categoria do catálogo (grupoDoCodigo) e os cadastros atuais (peso/tempo, galga, materiais).
// Não grava nada e não calcula custo (o custo entra com a ficha nova, Fase 3). Produtos inativos e kits fechados (KITS) ficam de fora.
export async function linhasFichaLista(env: Env, so?: { modelo?: string }) {
  const b = await carregarBase(env);
  const mt = (await env.DB.prepare("SELECT modelo_nome, tamanho, peso, tempo FROM modelo_tamanhos").all<{ modelo_nome: string; tamanho: string; peso: number | null; tempo: number | null }>().catch(() => ({ results: [] as { modelo_nome: string; tamanho: string; peso: number | null; tempo: number | null }[] }))).results || [];
  const pesoMap = new Map(mt.map((m) => [norm(m.modelo_nome) + "|" + normTam(m.tamanho), m]));
  const cm = (await env.DB.prepare("SELECT modelo, galga FROM central_modelo").all<{ modelo: string; galga: string | null }>().catch(() => ({ results: [] as { modelo: string; galga: string | null }[] }))).results || [];
  const galgaModelo = new Map(cm.map((m) => [m.modelo, m.galga || ""]));
  const cp = (await env.DB.prepare("SELECT modelo, tamanho_chave, galga, programa_nome, tempo_min, peso_kg FROM central_programa").all<{ modelo: string; tamanho_chave: string; galga: string | null; programa_nome: string | null; tempo_min: number | null; peso_kg: number | null }>().catch(() => ({ results: [] as { modelo: string; tamanho_chave: string; galga: string | null; programa_nome: string | null; tempo_min: number | null; peso_kg: number | null }[] }))).results || [];
  const progMap = new Map(cp.map((p) => [p.modelo + "|" + normTam(p.tamanho_chave), p]));
  // ficha NOVA (Fase 3): quando existe, ela manda em peso/tempo/galga e na situação; sem ficha, mostra os cadastros atuais só como referência
  const fr = (await env.DB.prepare("SELECT r.ref, r.tamanho_chave, f.id, f.situacao, f.versao_atual, f.dados FROM ficha_ref r JOIN ficha_tecnica f ON f.id=r.ficha_id").all<{ ref: string; tamanho_chave: string; id: string; situacao: string; versao_atual: number; dados: string }>().catch(() => ({ results: [] as { ref: string; tamanho_chave: string; id: string; situacao: string; versao_atual: number; dados: string }[] }))).results || [];
  const fichaMap = new Map(fr.map((r) => [String(r.ref).trim() + "|" + r.tamanho_chave, r]));
  const linhas: Record<string, unknown>[] = [];
  for (const x of agrupar(b).values()) {
    if (so?.modelo && x.modelo !== so.modelo) continue;
    const nome = nomeDoModelo(x);
    for (const p of x.erp) {
      if (p.inativo) continue;
      const cl = norm(p.classe);
      if (cl === "KITS" || /^KIT\b/.test(norm(p.nome))) continue;
      let lista: string[] = [];
      try { lista = (JSON.parse(p.tamanhos || "[]") as unknown[]).map((t) => (typeof t === "string" ? t : String((t as { medida?: string })?.medida || ""))).filter(Boolean); } catch { /* sem tamanhos */ }
      if (!lista.length) { const md = medidaDaDescricao(String(p.nome || "")); if (md) lista = [md]; }
      const comp = formatarComposicao(p.composicao);
      const compOk = !!comp && !/diversos|a definir/i.test(comp);
      for (const medida of lista) {
        const tk = normTam(medida);
        let tipo = tipoDe(String(p.nome || ""), medida);
        if (!tipo) tipo = cl.startsWith("CAPA") ? "Capa" : cl.startsWith("ALMOFADA") ? "Almofada" : cl.startsWith("PESEIRA") ? "Peseira" : "Outros";
        if (tipo === "Kit") continue;
        const loc = x.locais.filter((l) => l.ativo && String(l.ref || "").trim() === String(p.ref).trim() && normTam(l.tamanho || "") === tk);
        const mats = loc.reduce((s, l) => s + (b.comInsumo.get(l.id) || 0), 0);
        const pr = progMap.get(x.modelo + "|" + tk);
        const pt = pesoMap.get(norm(nome) + "|" + tk);
        const fi = fichaMap.get(String(p.ref).trim() + "|" + tk);
        let fd: { producao?: { galga?: string; peso_total?: number | string | null; tempo_tecelagem?: number | string | null }; materiais?: unknown[] } = {};
        if (fi) { try { fd = JSON.parse(fi.dados || "{}"); } catch { fd = {}; } }
        const n = (v: unknown): number | null => { const x = Number(String(v ?? "").replace(",", ".")); return Number.isFinite(x) && x > 0 ? x : null; };
        // com ficha nova: ela manda; sem ficha: os cadastros atuais aparecem só como referência
        const peso = fi ? n(fd.producao?.peso_total) : (pr?.peso_kg ?? pt?.peso ?? null);
        const tempo = fi ? n(fd.producao?.tempo_tecelagem) : (pr?.tempo_min ?? pt?.tempo ?? null);
        const galga = fi ? String(fd.producao?.galga || "") : (pr?.galga || galgaModelo.get(x.modelo) || "");
        linhas.push({
          modelo: x.modelo, nome_modelo: nome, tipo, tamanho: medida.toUpperCase(), ref: String(p.ref).trim(), grupo: grupoDoCodigo(p.ref),
          galga, peso, tempo, composicao: compOk ? comp : "", materiais: fi ? (fd.materiais || []).length : mats, local_id: loc[0]?.id || "",
          foto: p.classe ? `${b.fotosBase}/${encodeURIComponent(p.classe)}/${encodeURIComponent(String(p.ref).trim())}.jpg` : "",
          ficha_id: fi?.id || "", versao: fi?.versao_atual || 0, tamanho_chave: tk,
          situacao: !fi ? "sem" : fi.situacao === "aprovada" ? "completa" : "incompleta",
        });
      }
    }
  }
  linhas.sort((a, z) => String(a.nome_modelo).localeCompare(String(z.nome_modelo), "pt") || String(a.tipo).localeCompare(String(z.tipo), "pt") || String(a.tamanho).localeCompare(String(z.tamanho), "pt", { numeric: true }) || String(a.ref).localeCompare(String(z.ref), "pt", { numeric: true }));
  return linhas;
}
central.get("/ficha-lista", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  return c.json({ linhas: await linhasFichaLista(c.env) });
});

// ── Itens de custo: os valores vêm dos CADASTROS que já existem (nada é digitado de novo) ──
type ItemCusto = { id: string; tipo: string; ref_id: string; nome: string; unidade: string; qtd: number; valor_unit: number; subtotal: number };
type CatCusto = { materiais: Map<string, { nome: string; categoria: string; unidade: string; preco: number }>; costura: Map<string, number>; tassel: Map<string, number> };
async function catalogosCusto(env: Env): Promise<CatCusto> {
  const mats = (await env.DB.prepare("SELECT id, nome, categoria, unidade, preco FROM materiais WHERE COALESCE(status,'ativo') <> 'inativo' ORDER BY nome").all<{ id: string; nome: string; categoria: string | null; unidade: string | null; preco: number | null }>().catch(() => ({ results: [] as { id: string; nome: string; categoria: string | null; unidade: string | null; preco: number | null }[] }))).results || [];
  const cos = (await env.DB.prepare("SELECT nome, valor FROM costura ORDER BY nome").all<{ nome: string; valor: number }>().catch(() => ({ results: [] as { nome: string; valor: number }[] }))).results || [];
  const tas = (await env.DB.prepare("SELECT tamanho, valor FROM tasseis").all<{ tamanho: string; valor: number }>().catch(() => ({ results: [] as { tamanho: string; valor: number }[] }))).results || [];
  // tassel: a cor não importa — vale o valor mais comum daquele tamanho (G/P…)
  const porTam = new Map<string, Map<number, number>>();
  for (const r of tas) { const m = porTam.get(r.tamanho) || new Map<number, number>(); m.set(Number(r.valor) || 0, (m.get(Number(r.valor) || 0) || 0) + 1); porTam.set(r.tamanho, m); }
  const tassel = new Map<string, number>();
  for (const [tam, m] of porTam) tassel.set(tam, [...m.entries()].sort((a, z) => z[1] - a[1] || z[0] - a[0])[0][0]);
  return { materiais: new Map(mats.map((m) => [m.id, { nome: m.nome, categoria: m.categoria || "", unidade: m.unidade || "", preco: Number(m.preco) || 0 }])), costura: new Map(cos.map((r) => [r.nome, Number(r.valor) || 0])), tassel };
}
function resolverItem(cat: CatCusto, tipo: string, ref: string): { nome: string; unidade: string; valor: number } {
  if (tipo === "costura") return { nome: ref, unidade: "serviço", valor: cat.costura.get(ref) ?? 0 };
  if (tipo === "tassel") return { nome: "Tassel " + ref, unidade: "un", valor: cat.tassel.get(ref) ?? 0 };
  const m = cat.materiais.get(ref); return { nome: m?.nome || "(material removido)", unidade: m?.unidade || "", valor: m?.preco ?? 0 };
}

// Opções para o Master escolher (só admin): vêm dos cadastros existentes.
central.get("/custo-opcoes", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  if (!g.u.admin) return c.json({ error: "somente_admin" }, 403);
  const cat = await catalogosCusto(c.env);
  return c.json({
    materiais: [...cat.materiais.entries()].map(([id, m]) => ({ id, ...m })),
    costura: [...cat.costura.entries()].map(([nome, valor]) => ({ nome, valor })),
    tassel: [...cat.tassel.entries()].map(([tamanho, valor]) => ({ tamanho, valor })),
  });
});

// Valor da HORA da tecelagem (R$/h): UM valor só, digitado uma vez. SÓ ADMIN.
central.put("/custo-hora", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  if (!g.u.admin) return c.json({ error: "somente_admin" }, 403);
  const b = await c.req.json<{ valor?: number | string | null }>().catch(() => ({} as { valor?: number | string | null }));
  const v = Number(String(b.valor ?? "").replace(",", "."));
  const val = Number.isFinite(v) && v > 0 ? String(v) : "";
  await c.env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES ('custo_hora_tecelagem', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=excluded.atualizado_em").bind(val).run();
  return c.json({ ok: true, valor: val ? Number(val) : null });
});

// DETALHE de um modelo (Dados gerais + Cores e tamanhos).
central.get("/modelo/:modelo", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  const modelo = decodeURIComponent(c.req.param("modelo"));
  const b = await carregarBase(c.env);
  const x = agrupar(b).get(modelo);
  if (!x) return c.json({ error: "modelo_nao_encontrado" }, 404);
  const ex = await c.env.DB.prepare("SELECT galga, especificacao_fio, situacao, atualizado_em, atualizado_por, fio_id FROM central_modelo WHERE modelo=?").bind(modelo).first<{ fio_id: string | null; galga: string | null; especificacao_fio: string | null; situacao: string; atualizado_em: string | null; atualizado_por: string | null }>().catch(() => null);
  const cat = await c.env.DB.prepare("SELECT c.nome AS categoria, co.nome AS colecao FROM catalogo_modelo m LEFT JOIN catalogo_categoria c ON c.id=m.categoria_id LEFT JOIN catalogo_colecao co ON co.id=m.colecao_id WHERE m.modelo=?").bind(modelo).first<{ categoria: string | null; colecao: string | null }>().catch(() => null);
  const nome = nomeDoModelo(x);
  // UM tipo de fio por modelo (cadastro atual tipos_fio; o preço por kg já existe lá). Sem preço cadastrado = sem custo do fio (nunca estimado).
  // A COMPOSIÇÃO vem do Syntech; o fio é o tipo do cadastro cujo nome bate com ela (ex.: "100% Acrílico"). Se não bater, o Master escolhe um (fio_id).
  const compSyntech = [...new Set(x.erp.map((p) => formatarComposicao(p.composicao)).filter((t) => t && !/diversos|a definir/i.test(t)))][0] || "";
  const tiposFio = (await c.env.DB.prepare("SELECT id, nome, preco FROM tipos_fio").all<{ id: string; nome: string; preco: number | null }>().catch(() => ({ results: [] as { id: string; nome: string; preco: number | null }[] }))).results || [];
  const fioEscolhido = ex?.fio_id ? tiposFio.find((f) => f.id === ex.fio_id) || null : null;
  const fioAuto = !fioEscolhido && compSyntech ? tiposFio.find((f) => norm(f.nome) === norm(compSyntech)) || null : null;
  const fio = fioEscolhido || fioAuto;
  // Parâmetros de custo digitados pelo Master POR TAMANHO (hora da tecelagem, costura, tassel). Só admin enxerga/edita.
  // Valor da HORA da tecelagem: UM valor só (config), preenchido uma vez; o tamanho pode ter um valor próprio (opcional).
  const horaRow = g.u.admin ? await c.env.DB.prepare("SELECT valor FROM config WHERE chave='custo_hora_tecelagem'").first<{ valor: string | null }>().catch(() => null) : null;
  const custoHora = horaRow?.valor && Number(horaRow.valor) > 0 ? Number(horaRow.valor) : null;
  // Itens de custo escolhidos por tamanho; o valor vem SEMPRE dos cadastros existentes (materiais, costura, tasseis).
  const catC = g.u.admin ? await catalogosCusto(c.env) : null;
  const itensDb = g.u.admin ? ((await c.env.DB.prepare("SELECT id, tam, tipo, ref_id, qtd FROM central_custo_item WHERE modelo=? ORDER BY ordem, rowid").bind(modelo).all<{ id: string; tam: string; tipo: string; ref_id: string; qtd: number }>().catch(() => ({ results: [] as { id: string; tam: string; tipo: string; ref_id: string; qtd: number }[] }))).results || []) : [];
  const params = g.u.admin ? ((await c.env.DB.prepare("SELECT tam, valor_hora, valor_costura, valor_tassel FROM central_custo WHERE modelo=?").bind(modelo).all<{ tam: string; valor_hora: number | null; valor_costura: number | null; valor_tassel: number | null }>().catch(() => ({ results: [] as { tam: string; valor_hora: number | null; valor_costura: number | null; valor_tassel: number | null }[] }))).results || []) : [];
  // peso/tempo já cadastrados por modelo × tamanho (casa pelo NOME do modelo e pela medida; sem casar = vazio)
  const mt = (await c.env.DB.prepare("SELECT modelo_nome, tamanho, peso, tempo FROM modelo_tamanhos").all<{ modelo_nome: string; tamanho: string; peso: number | null; tempo: number | null }>().catch(() => ({ results: [] as { modelo_nome: string; tamanho: string; peso: number | null; tempo: number | null }[] }))).results || [];
  const pesoDe = (tam: string) => { const r = mt.find((m) => norm(m.modelo_nome) === norm(nome) && normTam(m.tamanho) === normTam(tam)); return r ? { peso: r.peso, tempo: r.tempo } : { peso: null, tempo: null }; };
  const cad = await carregarCores(c.env); // regra única de cor (src/cores-kit)
  const sy = x.erp.map((p) => {
    let tams: string[] = []; let cores: string[] = [];
    try { tams = (JSON.parse(p.tamanhos || "[]") as unknown[]).map((t) => (typeof t === "string" ? t : String((t as { medida?: string; tamanho?: string })?.medida || (t as { tamanho?: string })?.tamanho || ""))).filter(Boolean); } catch { /* sem tamanhos */ }
    if (!tams.length) { const md = medidaDaDescricao(String(p.nome || "")); if (md) tams = [md]; }
    cores = cad.de(String(p.ref)).map((k) => String(k.nome || "")).filter(Boolean);
    return { ref: String(p.ref).trim(), nome: String(p.nome || "").trim(), classe: String(p.classe || ""), grupo: String(p.grupo || ""), tamanhos: tams, cores, composicao: formatarComposicao(p.composicao) || "A definir", preco_atacado: p.preco_atacado, inativo: !!p.inativo };
  }).sort((a, z) => a.ref.localeCompare(z.ref, "pt", { numeric: true }));
  const variacoes = x.locais.map((l) => ({
    id: l.id, codigo: String(l.ref || "").trim(), cor: l.cor || "", tamanho: l.tamanho || "", ativo: !!l.ativo, tipo: l.tipo || "avulso",
    materiais: b.comInsumo.get(l.id) || 0, ...pesoDe(l.tamanho || ""),
  })).sort((a, z) => a.codigo.localeCompare(z.codigo, "pt", { numeric: true }));
  // UMA LINHA POR TAMANHO do Syntech (cada tamanho é um custo): preço atacado/varejo por tamanho vêm do espelho (TAMANHO_PROD);
  // peso/tempo do cadastro de tamanhos atual (só leitura); variações locais e materiais na ficha só contam quando já existem aqui.
  const tabela: { ref: string; medida: string; atacado: number | null; varejo: number | null; peso: number | null; tempo: number | null; variacoes: number; materiais: number; custo_fio: number | null; custo_tecelagem: number | null; valor_hora: number | null; valor_costura: number | null; valor_tassel: number | null; custo_aviamentos: number | null; custo_total: number | null; hora_propria: number | null; itens: ItemCusto[] }[] = [];
  for (const p of x.erp) {
    let lista: { medida?: string; tamanho?: string; atacado?: number; varejo?: number }[] = [];
    try { const j = JSON.parse(p.tamanhos || "[]") as unknown[]; lista = j.map((t) => (typeof t === "string" ? { medida: t } : (t as { medida?: string }))); } catch { /* sem tamanhos */ }
    if (!lista.length) { const md = medidaDaDescricao(String(p.nome || "")); if (md) lista = [{ medida: md }]; }
    for (const t of lista) {
      const medida = String(t.medida || t.tamanho || "").trim(); if (!medida) continue;
      const locais = x.locais.filter((l) => normTam(l.tamanho || "") === normTam(medida));
      tabela.push({ ref: String(p.ref).trim(), medida, atacado: t.atacado ? Number(t.atacado) : null, varejo: t.varejo ? Number(t.varejo) : null,
        ...pesoDe(medida), custo_fio: null as number | null, custo_tecelagem: null as number | null, valor_hora: null as number | null, valor_costura: null as number | null, valor_tassel: null as number | null, custo_aviamentos: null as number | null, custo_total: null as number | null, hora_propria: null as number | null, itens: [] as ItemCusto[], variacoes: locais.length, materiais: locais.reduce((s, l) => s + (b.comInsumo.get(l.id) || 0), 0) });
    }
  }
  // peso (kg) × preço do fio por kg  |  tempo (min) ÷ 60 × custo da hora da tecelagem — só quando os dois dados existem
  const r2 = (n: number) => Math.round(n * 100) / 100;
  for (const l of tabela) {
    const tam = normTam(l.medida);
    const pr = params.find((q) => q.tam === tam);
    l.hora_propria = pr?.valor_hora ?? null;
    l.valor_hora = l.hora_propria ?? custoHora;
    if (fio?.preco && l.peso) l.custo_fio = r2(l.peso * fio.preco);
    if (l.valor_hora && l.tempo) l.custo_tecelagem = r2((l.tempo / 60) * l.valor_hora);
    if (g.u.admin && catC) {
      let cos = 0, tas = 0, avi = 0, temC = false, temT = false, temA = false;
      for (const it of itensDb.filter((q) => q.tam === tam)) {
        const r = resolverItem(catC, it.tipo, it.ref_id);
        const sub = r2((Number(it.qtd) || 0) * r.valor);
        l.itens.push({ id: it.id, tipo: it.tipo, ref_id: it.ref_id, nome: r.nome, unidade: r.unidade, qtd: Number(it.qtd) || 0, valor_unit: r.valor, subtotal: sub });
        if (it.tipo === "costura") { cos += sub; temC = true; } else if (it.tipo === "tassel") { tas += sub; temT = true; } else { avi += sub; temA = true; }
      }
      l.valor_costura = temC ? r2(cos) : null; l.valor_tassel = temT ? r2(tas) : null; l.custo_aviamentos = temA ? r2(avi) : null;
    }
    const partes = [l.custo_fio, l.custo_tecelagem, l.valor_costura, l.valor_tassel, l.custo_aviamentos].filter((v): v is number => typeof v === "number");
    // o total só aparece com o essencial calculado (fio e tecelagem); senão ficaria um valor parcial que engana
    l.custo_total = l.custo_fio !== null && l.custo_tecelagem !== null ? r2(partes.reduce((s, v) => s + v, 0)) : null;
  }
  if (!g.u.admin) for (const l of tabela) { l.valor_hora = l.valor_costura = l.valor_tassel = l.custo_fio = l.custo_tecelagem = l.custo_aviamentos = l.custo_total = l.hora_propria = null; l.itens = []; } // custo é só do Master
  tabela.sort((a, z) => a.ref.localeCompare(z.ref, "pt", { numeric: true }) || a.medida.localeCompare(z.medida, "pt", { numeric: true }));
  const primeiro = sy.find((s) => !s.inativo) || sy[0];
  return c.json({
    modelo, nome, tabela_tamanhos: tabela, fio_id: fioEscolhido?.id || "", fio_nome: fio?.nome || "", fio_automatico: !!fioAuto, composicao_syntech: compSyntech, fio_preco_kg: g.u.admin ? (fio?.preco ?? null) : null, custo_hora: custoHora,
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
  const b = await c.req.json<{ galga?: string; especificacao_fio?: string; situacao?: string; fio_id?: string }>().catch(() => ({} as { galga?: string; especificacao_fio?: string; situacao?: string; fio_id?: string }));
  const sit = b.situacao === "inativo" ? "inativo" : "ativo";
  await c.env.DB.prepare(
    `INSERT INTO central_modelo (modelo, galga, especificacao_fio, situacao, atualizado_em, atualizado_por, fio_id) VALUES (?,?,?,?,datetime('now'),?,?)
     ON CONFLICT(modelo) DO UPDATE SET galga=excluded.galga, especificacao_fio=excluded.especificacao_fio, situacao=excluded.situacao, atualizado_em=excluded.atualizado_em, atualizado_por=excluded.atualizado_por, fio_id=excluded.fio_id`
  ).bind(modelo, String(b.galga || "").trim().slice(0, 20), String(b.especificacao_fio || "").trim().slice(0, 300), sit, g.u.nome || g.u.id, String(b.fio_id || "").trim() || null).run();
  return c.json({ ok: true });
});

// PARÂMETROS DE CUSTO POR TAMANHO (SÓ ADMIN): valor da hora da tecelagem, da costura (mão de obra externa) e do tassel.
// "aplicar_todos" copia os 3 valores para todos os tamanhos do Syntech do modelo. Nada é estimado: campo vazio = não entra.
type CustoBody = { tamanho?: string; valor_hora?: number | string | null; valor_costura?: number | string | null; valor_tassel?: number | string | null; aplicar_todos?: boolean; itens?: { tipo: string; ref_id: string; qtd: number | string }[]; peso?: number | string | null; tempo?: number | string | null; fio_preco?: number | string | null };
central.put("/modelo/:modelo/custo-parametros", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  if (!g.u.admin) return c.json({ error: "somente_admin" }, 403);
  const modelo = decodeURIComponent(c.req.param("modelo"));
  const b = await c.req.json<CustoBody>().catch(() => ({} as CustoBody));
  const num = (v: unknown) => { const n = Number(String(v ?? "").replace(",", ".")); return String(v ?? "").trim() !== "" && Number.isFinite(n) && n >= 0 ? n : null; };
  const vh = num(b.valor_hora), vc = num(b.valor_costura), vt = num(b.valor_tassel);
  const tam = normTam(b.tamanho || "");
  if (!tam) return c.json({ error: "tamanho_obrigatorio" }, 400);
  // PESO e TEMPO do tamanho: gravados no cadastro de tamanhos atual (modelo_tamanhos) — o mesmo que a tela Cadastros › Tamanhos usa.
  if (b.peso !== undefined || b.tempo !== undefined) {
    const base = await carregarBase(c.env); const x = agrupar(base).get(modelo);
    const nomeM = x ? nomeDoModelo(x) : modelo;
    const todos = (await c.env.DB.prepare("SELECT modelo_nome, tamanho FROM modelo_tamanhos").all<{ modelo_nome: string; tamanho: string }>().catch(() => ({ results: [] as { modelo_nome: string; tamanho: string }[] }))).results || [];
    const ex = todos.find((m) => norm(m.modelo_nome) === norm(nomeM) && normTam(m.tamanho) === tam);
    const pv = num(b.peso); const tv = num(b.tempo); const ti = tv == null ? null : Math.round(tv);
    if (ex) await c.env.DB.prepare("UPDATE modelo_tamanhos SET peso=?, tempo=? WHERE modelo_nome=? AND tamanho=?").bind(pv, ti, ex.modelo_nome, ex.tamanho).run();
    else await c.env.DB.prepare("INSERT INTO modelo_tamanhos (modelo_nome, tamanho, peso, tempo) VALUES (?,?,?,?)").bind(nomeM, String(b.tamanho || "").trim(), pv, ti).run();
  }
  // PREÇO DO FIO (R$/kg): grava no cadastro Tipos de fio (tipos_fio.preco) do fio deste modelo — vale para todos os modelos com esse fio.
  if (b.fio_preco !== undefined) {
    const base = await carregarBase(c.env); const x = agrupar(base).get(modelo);
    const cm = await c.env.DB.prepare("SELECT fio_id FROM central_modelo WHERE modelo=?").bind(modelo).first<{ fio_id: string | null }>().catch(() => null);
    const tipos = (await c.env.DB.prepare("SELECT id, nome FROM tipos_fio").all<{ id: string; nome: string }>().catch(() => ({ results: [] as { id: string; nome: string }[] }))).results || [];
    const comp = x ? [...new Set(x.erp.map((p) => formatarComposicao(p.composicao)).filter((t) => t && !/diversos|a definir/i.test(t)))][0] || "" : "";
    const fio = (cm?.fio_id && tipos.find((f) => f.id === cm.fio_id)) || (comp ? tipos.find((f) => norm(f.nome) === norm(comp)) : null);
    if (!fio) return c.json({ error: "fio_nao_definido", msg: "Escolha o tipo de fio do modelo em Dados gerais antes de informar o preço." }, 400);
    await c.env.DB.prepare("UPDATE tipos_fio SET preco=? WHERE id=?").bind(num(b.fio_preco), fio.id).run();
  }
  let alvos = [tam];
  if (b.aplicar_todos) {
    const base = await carregarBase(c.env); const x = agrupar(base).get(modelo);
    if (x) { const s = new Set<string>([tam]); for (const p of x.erp) { try { for (const t of JSON.parse(p.tamanhos || "[]") as unknown[]) { const m = typeof t === "string" ? t : String((t as { medida?: string })?.medida || ""); if (m) s.add(normTam(m)); } } catch { /* sem tamanhos */ } } alvos = [...s]; }
  }
  const quem = g.u.nome || g.u.id;
  // Itens de custo (escolhidos dos cadastros): substitui a lista do tamanho (e, com "aplicar a todos", a de todos os tamanhos)
  if (Array.isArray(b.itens)) {
    const itens = b.itens.filter((i) => i && ["material", "costura", "tassel"].includes(String(i.tipo)) && String(i.ref_id || "").trim()).slice(0, 60);
    const stm = [];
    for (const t of alvos) {
      stm.push(c.env.DB.prepare("DELETE FROM central_custo_item WHERE modelo=? AND tam=?").bind(modelo, t));
      itens.forEach((i, k) => { const q = Number(String(i.qtd ?? "").replace(",", ".")); stm.push(c.env.DB.prepare("INSERT INTO central_custo_item (id, modelo, tam, tipo, ref_id, qtd, ordem) VALUES (?,?,?,?,?,?,?)").bind(crypto.randomUUID(), modelo, t, String(i.tipo), String(i.ref_id).trim(), Number.isFinite(q) && q > 0 ? q : 1, k)); });
    }
    await c.env.DB.batch(stm);
  }
  await c.env.DB.batch(alvos.map((t) => c.env.DB.prepare(
    "INSERT INTO central_custo (modelo, tam, valor_hora, valor_costura, valor_tassel, atualizado_em, atualizado_por) VALUES (?,?,?,?,?,datetime('now'),?) ON CONFLICT(modelo, tam) DO UPDATE SET valor_hora=excluded.valor_hora, valor_costura=excluded.valor_costura, valor_tassel=excluded.valor_tassel, atualizado_em=excluded.atualizado_em, atualizado_por=excluded.atualizado_por"
  ).bind(modelo, t, vh, vc, vt, quem)));
  return c.json({ ok: true, tamanhos: alvos.length });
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

// ─────────── PROGRAMAÇÃO E PRODUÇÃO por TAMANHO (etapa 3) ───────────
// Só dados técnicos de máquina — nenhum valor financeiro. Peso/tempo do cadastro de tamanhos entram só como SUGESTÃO.
type ProgRow = { tamanho: string | null; programa_nome: string | null; programa_ref: string | null; maquina: string | null; galga: string | null; tempo_min: number | null; peso_kg: number | null; medida_antes: string | null; medida_depois: string | null; regulagens: string | null; guias: string | null; observacoes: string | null; ficha_programa_id: string | null; foto_key: string | null };
const txt = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);
const numOuNull = (v: unknown) => { if (v === "" || v == null) return null; const n = Number(String(v).replace(",", ".")); return Number.isFinite(n) && n >= 0 ? n : null; };

central.get("/modelo/:modelo/programacao", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  const modelo = decodeURIComponent(c.req.param("modelo"));
  const b = await carregarBase(c.env);
  const x = agrupar(b).get(modelo);
  if (!x) return c.json({ error: "modelo_nao_encontrado" }, 404);
  const nome = nomeDoModelo(x);
  const salvos = (await c.env.DB.prepare("SELECT tamanho_chave, tamanho, programa_nome, programa_ref, maquina, galga, tempo_min, peso_kg, medida_antes, medida_depois, regulagens, guias, observacoes, ficha_programa_id, foto_key FROM central_programa WHERE modelo=?").bind(modelo).all<ProgRow & { tamanho_chave: string }>().catch(() => ({ results: [] as (ProgRow & { tamanho_chave: string })[] }))).results || [];
  const mt = (await c.env.DB.prepare("SELECT modelo_nome, tamanho, peso, tempo FROM modelo_tamanhos").all<{ modelo_nome: string; tamanho: string; peso: number | null; tempo: number | null }>().catch(() => ({ results: [] as { modelo_nome: string; tamanho: string; peso: number | null; tempo: number | null }[] }))).results || [];
  const galgaModelo = (await c.env.DB.prepare("SELECT galga FROM central_modelo WHERE modelo=?").bind(modelo).first<{ galga: string | null }>().catch(() => null))?.galga || "";
  const tams = new Map<string, string>();
  for (const l of x.locais.filter((l) => l.ativo)) { const k = normTam(l.tamanho); if (k && !tams.has(k)) tams.set(k, l.tamanho || ""); }
  const tamanhos = [...tams.entries()].map(([k, tam]) => {
    const s = salvos.find((r) => r.tamanho_chave === k);
    const sug = mt.find((m) => norm(m.modelo_nome) === norm(nome) && normTam(m.tamanho) === k);
    let guias: unknown[] = []; try { guias = JSON.parse(s?.guias || "[]"); } catch { guias = []; }
    return {
      tamanho: tam, salvo: !!s,
      dados: { programa_nome: s?.programa_nome || "", programa_ref: s?.programa_ref || "", maquina: s?.maquina || "", galga: s?.galga || galgaModelo, tempo_min: s?.tempo_min ?? sug?.tempo ?? null, peso_kg: s?.peso_kg ?? sug?.peso ?? null, medida_antes: s?.medida_antes || "", medida_depois: s?.medida_depois || "", regulagens: s?.regulagens || "", guias, observacoes: s?.observacoes || "", ficha_programa_id: s?.ficha_programa_id || "", foto: s?.foto_key ? s.foto_key.replace(/^central\//, "").replace(/\.[a-z]+$/, "") : "" },
    };
  }).sort((a, z) => a.tamanho.localeCompare(z.tamanho, "pt", { numeric: true }));
  return c.json({ nome, tamanhos });
});

central.put("/modelo/:modelo/programacao", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  const modelo = decodeURIComponent(c.req.param("modelo"));
  const b = await c.req.json<{ tamanho?: string; dados?: Record<string, unknown> }>().catch(() => ({} as { tamanho?: string; dados?: Record<string, unknown> }));
  const vars = await variacoesDoModelo(c.env, modelo);
  if (!vars) return c.json({ error: "modelo_nao_encontrado" }, 404);
  const k = normTam(b.tamanho);
  if (!vars.some((v) => normTam(v.tamanho) === k)) return c.json({ error: "tamanho_invalido" }, 400);
  const d = b.dados || {};
  const guias = (Array.isArray(d.guias) ? d.guias : []).slice(0, 40).map((x) => { const o = (x || {}) as Record<string, unknown>; return { num: txt(o.num, 10), fio: txt(o.fio, 80), cabos: txt(o.cabos, 10), fio2: txt(o.fio2, 80) }; });
  await c.env.DB.prepare(
    `INSERT INTO central_programa (modelo, tamanho_chave, tamanho, programa_nome, programa_ref, maquina, galga, tempo_min, peso_kg, medida_antes, medida_depois, regulagens, guias, observacoes, ficha_programa_id, atualizado_em, atualizado_por)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,datetime('now'),?)
     ON CONFLICT(modelo, tamanho_chave) DO UPDATE SET tamanho=excluded.tamanho, programa_nome=excluded.programa_nome, programa_ref=excluded.programa_ref, maquina=excluded.maquina, galga=excluded.galga, tempo_min=excluded.tempo_min, peso_kg=excluded.peso_kg, medida_antes=excluded.medida_antes, medida_depois=excluded.medida_depois, regulagens=excluded.regulagens, guias=excluded.guias, observacoes=excluded.observacoes, ficha_programa_id=excluded.ficha_programa_id, atualizado_em=excluded.atualizado_em, atualizado_por=excluded.atualizado_por`
  ).bind(modelo, k, txt(b.tamanho, 40), txt(d.programa_nome, 120), txt(d.programa_ref, 60), txt(d.maquina, 80), txt(d.galga, 20), numOuNull(d.tempo_min), numOuNull(d.peso_kg), txt(d.medida_antes, 60), txt(d.medida_depois, 60), txt(d.regulagens, 600), JSON.stringify(guias), txt(d.observacoes, 1000), txt(d.ficha_programa_id, 60) || null, g.u.nome || g.u.id).run();
  return c.json({ ok: true });
});

// Foto da peça (R2). O arquivo é servido por um código aleatório (não adivinhável), como a imagem da ficha de programa.
central.post("/modelo/:modelo/programacao/foto", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  const modelo = decodeURIComponent(c.req.param("modelo"));
  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file") as unknown as File | null;
  const tam = String(form?.get("tamanho") || "");
  if (!file || typeof file.arrayBuffer !== "function") return c.json({ error: "sem_arquivo" }, 400);
  const vars = await variacoesDoModelo(c.env, modelo);
  const k = normTam(tam);
  if (!vars || !vars.some((v) => normTam(v.tamanho) === k)) return c.json({ error: "tamanho_invalido" }, 400);
  if (file.size > 8 * 1024 * 1024) return c.json({ error: "arquivo_grande" }, 413);
  const ct = file.type || "image/jpeg";
  if (!/^image\//.test(ct)) return c.json({ error: "so_imagem" }, 400);
  const ext = ct.includes("png") ? "png" : ct.includes("webp") ? "webp" : "jpg";
  const id = crypto.randomUUID();
  const key = `central/${id}.${ext}`;
  await c.env.BUCKET.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: ct } });
  await c.env.DB.prepare(
    `INSERT INTO central_programa (modelo, tamanho_chave, tamanho, foto_key, atualizado_em, atualizado_por) VALUES (?,?,?,?,datetime('now'),?)
     ON CONFLICT(modelo, tamanho_chave) DO UPDATE SET foto_key=excluded.foto_key, atualizado_em=excluded.atualizado_em, atualizado_por=excluded.atualizado_por`
  ).bind(modelo, k, tam.slice(0, 40), key, g.u.nome || g.u.id).run();
  return c.json({ ok: true, foto: id });
});

central.get("/foto/:id", async (c) => {
  const id = c.req.param("id");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return c.notFound();
  const r = await c.env.DB.prepare("SELECT foto_key FROM central_programa WHERE foto_key LIKE ? LIMIT 1").bind(`central/${id}.%`).first<{ foto_key: string }>();
  if (!r?.foto_key) return c.notFound();
  const obj = await c.env.BUCKET.get(r.foto_key);
  if (!obj) return c.notFound();
  return new Response(obj.body, { headers: { "Content-Type": obj.httpMetadata?.contentType || "image/jpeg", "Cache-Control": "private, max-age=300" } });
});
