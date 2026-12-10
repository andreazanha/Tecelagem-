// REGRA ÚNICA DE COR (André, 10/12/2026): o código pai do kit só identifica e agrupa; ele NÃO precisa ter as cores.
// A cor de um kit existe quando TODAS as peças que o compõem têm a cor cadastrada. Peça que também tem composição
// no Syntech (almofada = capa + enchimento) segue a composição até a peça final. Sem composição: vale o cadastro dela.
// Cores se comparam pelo CÓDIGO do Syntech (o nome se repete em códigos diferentes). Só leitura.
import type { Env } from "./index";

export type Cor = { numero?: number; nome?: string; hex?: string };

const chave = (s: unknown) => String(s ?? "").trim().toUpperCase();
const mesma = (a: Cor, b: Cor) => (a.numero != null && b.numero != null ? Number(a.numero) === Number(b.numero) : chave(a.nome) === chave(b.nome));

/** receita: código → códigos das peças; proprias: código → cores do cadastro. Chaves em MAIÚSCULAS. */
export function coresEfetivas(ref: string, receita: Map<string, string[]>, proprias: Map<string, Cor[]>, visto: Set<string> = new Set()): Cor[] {
  const r = chave(ref);
  const minhas = proprias.get(r) || [];
  const pecas = receita.get(r);
  if (!pecas?.length || visto.has(r)) return minhas;
  // composição que aponta para peça inexistente no cadastro não dá para conferir: fica o cadastro do próprio produto
  if (pecas.some((p) => !proprias.has(chave(p)))) return minhas;
  const listas = pecas.map((p) => coresEfetivas(p, receita, proprias, new Set([...visto, r])));
  const comuns = listas[0].filter((c) => listas.every((l) => l.some((d) => mesma(c, d))));
  // na ordem do código pai; as que só as peças têm vêm depois
  const ordem = (c: Cor) => { const i = minhas.findIndex((m) => mesma(m, c)); return i < 0 ? minhas.length : i; };
  return [...comuns].sort((a, b) => ordem(a) - ordem(b));
}

/** Almofada = capa de tricô + enchimento (o enchimento não tem cor). Sem composição no Syntech, a capa é a de
 *  mesma referência (1040A → 1040C, ED1061-A → ED1061-C), conferindo que os nomes são de almofada e de capa. */
export function ligarAlmofadasACapa(receita: Map<string, string[]>, nomes: Map<string, string>): void {
  for (const [ref, nome] of nomes) {
    if (receita.has(ref) || !/^ALMOFADA\b/i.test(nome)) continue;
    const capa = ref.replace(/A(?=\d*$)/, "C");
    if (capa !== ref && /^CAPA\b/i.test(nomes.get(capa) || "")) receita.set(ref, [capa]);
  }
}

export type CoresDoCadastro = {
  /** cores que valem para o código (kit ou peça) */
  de: (ref: string) => Cor[];
  /** código da cor pelo nome, ou null quando a cor não vale para o produto */
  codigo: (ref: string, nome: string) => number | null;
};

export async function carregarCores(env: Env): Promise<CoresDoCadastro> {
  const proprias = new Map<string, Cor[]>();
  const nomes = new Map<string, string>();
  const { results: prods } = await env.DB.prepare("SELECT ref, nome, cores FROM erp_produtos").all<{ ref: string; nome: string | null; cores: string | null }>();
  for (const p of prods || []) {
    let cores: Cor[] = [];
    try { const a = JSON.parse(p.cores || "[]"); if (Array.isArray(a)) cores = a.map((x) => (typeof x === "string" ? { nome: x } : x)); } catch { /* sem cores */ }
    proprias.set(chave(p.ref), cores);
    nomes.set(chave(p.ref), String(p.nome || "").trim());
  }
  const receita = new Map<string, string[]>();
  const { results: rec } = await env.DB.prepare("SELECT kit_ref, componente_ref FROM erp_kit_receita").all<{ kit_ref: string; componente_ref: string }>();
  for (const x of rec || []) (receita.get(chave(x.kit_ref)) || receita.set(chave(x.kit_ref), []).get(chave(x.kit_ref))!).push(chave(x.componente_ref));
  ligarAlmofadasACapa(receita, nomes);
  const memo = new Map<string, Cor[]>();
  const de = (ref: string) => {
    const r = chave(ref);
    let v = memo.get(r);
    if (v) return v;
    v = coresEfetivas(r, receita, proprias);
    // A capa decide QUAIS cores a almofada tem; o CÓDIGO continua o do cadastro da própria almofada quando ela
    // tem a cor com o mesmo nome (há almofadas cujo número difere do da capa, e é o dela que o Syntech conhece).
    if (/^ALMOFADA\b/i.test(nomes.get(r) || "") && receita.get(r)?.length === 1)
      v = v.map((c) => (proprias.get(r) || []).find((m) => chave(m.nome) === chave(c.nome)) || c);
    memo.set(r, v);
    return v;
  };
  const codigo = (ref: string, nome: string) => { const c = de(ref).find((x) => chave(x.nome) === chave(nome)); return c?.numero != null ? Number(c.numero) : null; };
  return { de, codigo };
}
