// O saldo que a ponte manda vem somado com o Pedido de Compra em aberto; o sistema guarda só o que está na prateleira.
// Banco em memória, rota real. Rodar:  node scripts/teste-saldo-compra.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const dir = resolve(".wrangler/bundle-saldo");
mkdirSync(dir, { recursive: true });
const out = join(dir, "app.mjs");
buildSync({ stdin: { contents: `export { integracao } from "./src/routes/integracao";`, resolveDir: process.cwd(), loader: "ts" }, bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", external: ["cloudflare:*"] });
const m = await import(pathToFileURL(out).href);
const db = new DatabaseSync(":memory:");
for (const f of readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(join("migrations", f), "utf8"));
const norm = (a) => a.map((x) => (x === undefined ? null : typeof x === "boolean" ? Number(x) : x));
const stmt = (sql, args = []) => ({
  bind: (...a) => stmt(sql, norm(a)),
  first: async () => db.prepare(sql).get(...args) ?? null,
  all: async () => ({ results: db.prepare(sql).all(...args) }),
  run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  _all: () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
});
const env = { INTEGRACAO_TOKEN: "teste", DB: { prepare: (s) => stmt(s), batch: async (l) => { db.exec("BEGIN"); try { const r = l.map((s) => s._all()); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } } } };
// números reais da Peseira Kora em 14/12: [cor, tamanho, saldo da procedure, em compra, estoque na tela do Syntech]
const casos = [["AREIA", "1K", 6, 7, -1], ["AREIA", "2K", 2, 0, 2], ["BEGE NOVO", "1K", 6, 6, 0], ["VERDE OLIVA", "3K", 20, 20, 0], ["PRATA MESCLA", "2K", 1, 0, 1]];
const r = await m.integracao.request("/estoque", { method: "POST", headers: { "Content-Type": "application/json", "X-Integracao-Token": "teste" }, body: JSON.stringify({ lote: "l1", fim: true, itens: casos.map(([cor, tamanho, saldo, ped_compra]) => ({ ref: "KT1088-P", cor, tamanho, saldo, ped_compra })) }) }, env);
let falhas = r.status === 200 ? 0 : 1;
if (falhas) console.log("FALHA - a rota respondeu", r.status, await r.text());
for (const [cor, tam, , compra, tela] of casos) {
  const x = db.prepare("SELECT saldo, ped_compra FROM erp_estoque WHERE cor=? AND tamanho=?").get(cor, tam);
  const ok = x?.saldo === tela && x?.ped_compra === compra;
  if (!ok) falhas++;
  console.log((ok ? "OK    - " : "FALHA - ") + `${cor} ${tam}: guarda ${x?.saldo}, igual à tela do Syntech (${tela})`);
}
console.log(falhas ? `${falhas} falha(s)` : "TUDO CERTO");
process.exit(falhas ? 1 : 0);
