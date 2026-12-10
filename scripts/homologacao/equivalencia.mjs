// Compara a versão ANTERIOR com a otimizada: mesmo banco, mesmas respostas.  node ../bigtricot-teste/equivalencia.mjs <copia.db>  (dentro de bigtricot-dev)
import { DatabaseSync } from "node:sqlite";
import { copyFileSync, mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { execSync } from "node:child_process";
import { tmpdir } from "node:os"; import { join } from "node:path"; import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
const { buildSync } = createRequire(join(process.cwd(), "x.js"))("esbuild");
const dir = mkdtempSync(join(tmpdir(), "eq-"));
mkdirSync(".tmp-antes", { recursive: true });
execSync("git archive homolog-v1-antes-desempenho src | tar -x -C .tmp-antes");
const monta = (raiz, nome) => { writeFileSync(`${raiz}/eq.ts`, `export { consumoDoPedido } from "./src/estoque-baixa"; export { planejarAlteracao } from "./src/alterar-livro";`); const o = join(dir, nome + ".mjs"); buildSync({ entryPoints: [`${raiz}/eq.ts`], bundle: true, format: "esm", platform: "node", outfile: o, logLevel: "error", external: ["cloudflare:*"] }); rmSync(`${raiz}/eq.ts`); return import(pathToFileURL(o).href); };
const antes = await monta(".tmp-antes", "antes"), depois = await monta(".", "depois");
rmSync(".tmp-antes", { recursive: true, force: true });
const arq = join(dir, "a.db"); copyFileSync(process.argv[2], arq); const db = new DatabaseSync(arq);
let idas = 0;
const stmt = (sql, a = []) => ({ bind: (...x) => stmt(sql, x), first: async () => { idas++; return db.prepare(sql).get(...a) ?? null; }, all: async () => { idas++; return { results: db.prepare(sql).all(...a) }; }, run: async () => { idas++; db.prepare(sql).run(...a); }, _all: () => ({ results: db.prepare(sql).all(...a) }) });
const env = { DB: { prepare: (s) => stmt(s), batch: async (l) => { idas++; return l.map((s) => s._all()); } } };
// ficha fictícia para exercitar insumo, fio e etiqueta (a cópia pode não ter)
const ins = (t, o) => { const cols = db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name); const e = Object.entries(o).filter(([k]) => cols.includes(k)); db.prepare(`INSERT OR REPLACE INTO ${t} (${e.map((x) => x[0])}) VALUES (${e.map(() => "?")})`).run(...e.map((x) => x[1])); };
const amostra = db.prepare("SELECT DISTINCT TRIM(produto) p, UPPER(TRIM(tamanho)) t, TRIM(cor_grade) c FROM pedido_itens WHERE tamanho<>'' AND cor_grade<>''").all();
amostra.forEach((x, i) => {
  if (i % 2 === 0) ins("modelo_materiais", { id: "eq" + i, modelo_nome: x.p, tamanho: x.t, material_id: "m" + (i % 5), quantidade: i % 3 ? 2 : null, fonte: "material", status: "ativo" });
  if (i % 3 === 0) ins("modelo_tamanhos", { id: "eqt" + i, modelo_nome: x.p, tamanho: x.t, peso: 0.5 });
  if (i % 4 === 0) ins("etiqueta_estoque", { id: "eqe" + i, produto: x.p, tamanho: x.t, cor: x.c, saldo: 5 });
});
const peds = db.prepare("SELECT DISTINCT pedido_id id FROM pedido_itens").all();
let dif = 0, linhas = 0, ia = 0, id = 0;
for (const { id: p } of peds) {
  idas = 0; const a = await antes.consumoDoPedido(env, p); ia += idas; idas = 0; const b = await depois.consumoDoPedido(env, p); id += idas;
  linhas += a.length; if (JSON.stringify(a) !== JSON.stringify(b)) dif++;
}
console.log(`insumos: ${peds.length} pedidos, ${linhas} lançamentos, ${dif} diferenças | idas ao banco ${ia} → ${id}`);
process.exit(dif ? 1 : 0);
