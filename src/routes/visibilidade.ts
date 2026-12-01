import { Hono } from "hono";
import type { Env } from "../index";
import { usuarioLogado } from "../sessao";
import { SQL_EXCLUSIVO_AUTO, MOTIVO_EXCLUSIVO_AUTO } from "../produto-visibilidade";

// PRODUTOS EXCLUSIVOS / RESTRITOS — cadastro LOCAL (só Master) de quais modelos NÃO aparecem nos catálogos
// externos (cliente e representante), nem nos preços, estoque e pedidos. O Syntech só fornece os produtos; esta
// tabela (produto_visibilidade) é nossa e a sincronização nunca escreve nela. O filtro em si mora em
// produto-visibilidade.ts + gerarCatalogoSite. Chave = código-pai (8019 vale para 8019A/8019C/8019P).
export const visibilidade = new Hono<{ Bindings: Env }>();

const VALIDAS = new Set(["publico", "exclusivo", "private_label", "interno"]);
// MODELO = o número do modelo no CÓDIGO do Syntech (vínculo real, não por nome): tira o prefixo de 1–2 letras
// (ED = edição limitada, KT = insumo de kit, KC/KA/QC/QA/MC/MA = kits prontos) e fica com o número.
// 1092A / 1092C / ED1092-A / KT1092-A / KC1092-1 → modelo "1092". Sem número no começo → o próprio código.
const foraPadrao = (ref: string) => /\s/.test(String(ref || ""));
const modeloDe = (ref: string) => { if (foraPadrao(ref)) return "fora:" + String(ref || "").trim().toLowerCase(); const m = String(ref || "").trim().match(/^[A-Za-z]{0,2}(\d{3,6})/); return m ? m[1] : String(ref || "").trim().toLowerCase(); };
const limpaNome = (n: string) => String(n || "").replace(/^\s*(ALMOFADAS?|CAPAS?|PESEIRAS?|MANTAS?|PESEIRA E MANTA|KITS?)\s+/i, "").replace(/\s+(KING|QUEEN|MANTA)\b.*$/i, "").replace(/\s*\+.*$/, "").trim();
const baseDe = (ref: string) => String(ref || "").trim().toLowerCase().replace(/[a-z]+$/, "") || String(ref || "").trim().toLowerCase();

async function soMaster(c: import("hono").Context<{ Bindings: Env }>) {
  const u = await usuarioLogado(c.env, c);
  if (!u) return { erro: c.json({ error: "sessao_invalida", relogar: true }, 401) };
  if (!u.admin) return { erro: c.json({ error: "so_master", msg: "Só o Master mexe nos produtos exclusivos." }, 403) };
  return { u };
}

// Lista os MODELOS (agrupados pelo código-pai) com a visibilidade atual. Inclui marcações sem produto correspondente.
visibilidade.get("/", async (c) => {
  const g = await soMaster(c); if ("erro" in g) return g.erro;
  const prods = (await c.env.DB.prepare("SELECT ref, nome, grupo, classe, tamanhos, CASE WHEN " + SQL_EXCLUSIVO_AUTO + " THEN 1 ELSE 0 END AS auto FROM erp_produtos WHERE COALESCE(inativo,0)=0 ORDER BY nome").all<{ ref: string; nome: string | null; grupo: string | null; classe: string | null; tamanhos: string | null; auto: number }>()).results || [];
  const marcas = (await c.env.DB.prepare("SELECT ref, visibilidade, obs FROM produto_visibilidade").all<{ ref: string; visibilidade: string; obs: string | null }>().catch(() => ({ results: [] as { ref: string; visibilidade: string; obs: string | null }[] }))).results || [];
  const marca = new Map(marcas.map((m) => [String(m.ref).toLowerCase(), m]));
  const mapa = new Map<string, { base: string; nome: string; grupo: string; refs: string[]; auto?: boolean; modelo: string; classes: Set<string>; tamanhos: Set<string>; plain?: string; fora?: boolean }>();
  const fotosBase = String((await c.env.DB.prepare("SELECT valor FROM config WHERE chave='erp_fotos_base'").first<{ valor: string | null }>().catch(() => null))?.valor || "https://bigtricot.syntechsistemas.com").replace(/\/+$/, "");
  for (const p of prods) {
    const b = baseDe(p.ref);
    const nome = String(p.nome || "").replace(/^\s*(ALMOFADAS?|CAPAS?|PESEIRAS?|MANTAS?|KITS?)\s+/i, "").trim() || String(p.nome || p.ref);
    const x = mapa.get(b) || { base: b, nome, grupo: String(p.grupo || ""), refs: [], modelo: modeloDe(p.ref), classes: new Set<string>(), tamanhos: new Set<string>() };
    if (p.classe) x.classes.add(String(p.classe));
    try { for (const t of JSON.parse(p.tamanhos || "[]")) { const md = typeof t === "string" ? t : String(t?.medida || t?.tamanho || ""); if (md) x.tamanhos.add(md); } } catch { /* sem tamanhos */ }
    if (/^\d+[A-Za-z]$/.test(String(p.ref))) x.plain = limpaNome(String(p.nome || ""));
    x.refs.push(String(p.ref));
    if (p.auto) x.auto = true;
    if (foraPadrao(p.ref)) x.fora = true;
    if (nome.length < x.nome.length) x.nome = nome;
    mapa.set(b, x);
  }
  for (const m of marcas) { const b = String(m.ref).toLowerCase(); if (!mapa.has(b)) mapa.set(b, { base: b, nome: "(código sem produto no Syntech)", grupo: "", refs: [], modelo: modeloDe(b), classes: new Set<string>(), tamanhos: new Set<string>() }); }
  const itens = [...mapa.values()].map((x) => {
    const m = marca.get(x.base);
    const vis = m ? m.visibilidade : (x.auto ? "exclusivo" : "publico");
    return { base: x.base, nome: x.nome, grupo: x.grupo, refs: x.refs.map((r) => r.trim()).sort(), modelo: x.modelo, classes: [...x.classes].sort(), tamanhos: [...x.tamanhos].sort(), nome_curto: x.fora ? "Código fora do padrão: " + x.refs[0].trim() : (x.plain || limpaNome(x.nome) || x.nome), fora_padrao: !!x.fora, visibilidade: vis, obs: m?.obs || (!m && x.auto ? MOTIVO_EXCLUSIVO_AUTO : "") };
  }).sort((a, b) => a.nome.localeCompare(b.nome, "pt"));
  return c.json({ itens, fotos_base: fotosBase });
});

// Define a visibilidade de um modelo. 'publico' = remove a marcação (volta a aparecer).
visibilidade.post("/", async (c) => {
  const g = await soMaster(c); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ base?: string; visibilidade?: string; obs?: string }>().catch(() => ({} as { base?: string; visibilidade?: string; obs?: string }));
  const base = String(b.base || "").trim().toLowerCase();
  const vis = String(b.visibilidade || "").trim();
  if (!base || base.length > 40) return c.json({ error: "base_invalida" }, 400);
  if (!VALIDAS.has(vis)) return c.json({ error: "visibilidade_invalida", msg: "Opção inválida." }, 400);
  if (vis === "publico") {
    await c.env.DB.prepare("DELETE FROM produto_visibilidade WHERE lower(ref)=?").bind(base).run();
  } else {
    await c.env.DB.prepare(
      "INSERT INTO produto_visibilidade (ref, visibilidade, obs, atualizado_em) VALUES (?,?,?,datetime('now')) ON CONFLICT(ref) DO UPDATE SET visibilidade=excluded.visibilidade, obs=excluded.obs, atualizado_em=datetime('now')"
    ).bind(base, vis, String(b.obs || "").trim().slice(0, 200) || null).run();
  }
  return c.json({ ok: true });
});
