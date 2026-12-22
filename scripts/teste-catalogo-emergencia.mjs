// O catálogo abre pelo endereço do próprio sistema (emergência, se a hospedagem de pedidos./vendas. cair).
//   node scripts/teste-catalogo-emergencia.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const dir = resolve(".wrangler/bundle-emergencia"); mkdirSync(dir, { recursive: true });
const out = join(dir, "app.mjs");
buildSync({ entryPoints: ["src/index.ts"], bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", external: ["cloudflare:*"] });
const app = (await import(pathToFileURL(out).href)).default;

const db = new DatabaseSync(":memory:");
for (const f of readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(join("migrations", f), "utf8"));
const norm = (a) => a.map((x) => (x === undefined ? null : typeof x === "boolean" ? Number(x) : x));
const stmt = (sql, args = []) => ({ bind: (...a) => stmt(sql, norm(a)), first: async () => db.prepare(sql).get(...args) ?? null, all: async () => ({ results: db.prepare(sql).all(...args) }), run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }) });
const env = { DB: { prepare: (sql) => stmt(sql), batch: async (l) => l.map((s) => s.run()) }, ASSETS: { fetch: async () => new Response("spa", { status: 200 }) } };

let falhas = 0;
const ok = (c, n, x) => { if (!c) falhas++; console.log((c ? "OK    - " : "FALHA - ") + n + (c ? "" : "  → " + JSON.stringify(x))); };
const abrir = async (url) => {
  const r = await app.fetch(new Request(url, { headers: { "Sec-Fetch-Dest": "document", Accept: "text/html" } }), env, { waitUntil() {}, passThroughOnException() {} });
  return { s: r.status, loc: r.headers.get("location"), cache: r.headers.get("cache-control"), t: await r.text() };
};
const W = "https://rolagem-de-fase.exemplo.workers.dev";
let r = await abrir(W + "/catalogo-cliente?r=abc&m=pedido");
ok(r.s === 200 && !r.loc && /<title>[^<]*Cat/i.test(r.t), "catálogo do cliente abre no endereço do sistema (sem desviar para o domínio de fora)", { s: r.s, loc: r.loc });
ok(/no-store/.test(r.cache || ""), "não fica guardado em cache", r.cache);
r = await abrir(W + "/catalogo-representante");
ok(r.s === 200 && !r.loc && /<title>[^<]*Cat/i.test(r.t), "área do representante abre no endereço do sistema", { s: r.s, loc: r.loc });
const cli = (await abrir(W + "/catalogo-cliente")).t, rep = (await abrir(W + "/catalogo-representante")).t;
ok(cli !== rep, "cliente e representante são páginas diferentes");
r = await abrir("https://pedidos.bigtricot.com.br/");
ok(r.s === 200 && r.t === cli, "o endereço de sempre continua igual ao de emergência", r.s);
console.log(falhas ? falhas + " FALHA(S)" : "TUDO CERTO"); process.exit(falhas ? 1 : 0);
