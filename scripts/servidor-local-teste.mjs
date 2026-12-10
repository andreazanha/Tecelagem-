// Servidor LOCAL de teste: o sistema inteiro rodando no computador sobre uma CÓPIA do banco (sem Cloudflare, sem Syntech).
// Uso:  node scripts/servidor-local-teste.mjs <copia.db> [porta]   (rode antes: cd web && npx vite build)
// A cópia é alterada: liga a chave "parcial_v2", migra os pedidos para o livro e cria a sessão de teste "teste-local".
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, existsSync, mkdtempSync, copyFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, extname } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const origem = process.argv[2];
const porta = Number(process.argv[3] || 8790);
if (!origem) { console.log("Informe a cópia do banco (.db)."); process.exit(1); }
const dir = mkdtempSync(join(tmpdir(), "local-"));
const arq = join(dir, "local.db");
copyFileSync(origem, arq);
const out = join(dir, "app.mjs");
const entrada = join(process.cwd(), "scripts", "_entrada-servidor.ts");
writeFileSync(entrada, 'export { default as worker } from "../src/index";\nexport { planejarMigracao, executarMigracao } from "../src/saldo-migracao";\n');
buildSync({ entryPoints: [entrada], bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", external: ["cloudflare:*"] });
const { worker, planejarMigracao, executarMigracao } = await import(pathToFileURL(out).href);

const db = new DatabaseSync(arq);
for (const m of ["0291_saldo_producao.sql", "0292_costura_lotes.sql", "0293_entrega_parcial.sql", "0294_retrabalho.sql", "0295_livro_central.sql", "0296_explosao.sql", "0297_estoque_livro.sql"]) { try { db.exec(readFileSync("migrations/" + m, "utf8")); } catch (e) { if (!/duplicate column|already exists/.test(e.message)) throw e; } }
const stmt = (sql, args = []) => ({
  bind: (...a) => stmt(sql, a),
  first: async (col) => { const r = db.prepare(sql).get(...args) ?? null; return col && r ? r[col] : r; },
  all: async () => ({ results: db.prepare(sql).all(...args), success: true }),
  run: async () => { const r = db.prepare(sql).run(...args); return { success: true, meta: { changes: r.changes, last_row_id: Number(r.lastInsertRowid) } }; },
  _exec: () => db.prepare(sql).run(...args),
});
const arquivos = new Map();
const tipos = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json" };
const env = {
  DB: { prepare: (s) => stmt(s), batch: async (l) => { db.exec("BEGIN"); try { const r = []; for (const s of l) r.push(s._exec()); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } } },
  BUCKET: {
    put: async (k, v, o) => { arquivos.set(k, { v, o }); },
    get: async (k) => { const a = arquivos.get(k); return a ? { body: new Blob([a.v]).stream(), arrayBuffer: async () => a.v, httpMetadata: a.o?.httpMetadata, writeHttpMetadata: (h) => h.set("content-type", a.o?.httpMetadata?.contentType || "application/octet-stream"), httpEtag: '"x"', size: a.v.length } : null; },
    head: async (k) => (arquivos.has(k) ? {} : null), delete: async () => {}, list: async () => ({ objects: [] }),
  },
  ASSETS: {
    fetch: async (req) => {
      let p = join("web/dist", decodeURIComponent(new URL(req.url).pathname));
      if (!existsSync(p) || statSync(p).isDirectory()) p = "web/dist/index.html";
      return new Response(readFileSync(p), { headers: { "content-type": tipos[extname(p)] || "application/octet-stream" } });
    },
  },
};
db.prepare("INSERT OR REPLACE INTO config (chave, valor) VALUES ('parcial_v2','1')").run();
const plano = await planejarMigracao(env);
const mig = await executarMigracao(env, plano, "teste-local");
db.prepare("INSERT OR REPLACE INTO usuarios (id, nome, usuario, senha, admin, paginas) VALUES ('t-local','Teste Local','teste-local','x',1,'[]')").run();
db.prepare("INSERT OR REPLACE INTO sessoes (token, usuario_id, expira_em) VALUES ('teste-local','t-local', datetime('now','+1 day'))").run();

createServer(async (req, res) => {
  const corpo = [];
  for await (const c of req) corpo.push(c);
  const r = await worker.fetch(new Request(`http://localhost:${porta}${req.url}`, { method: req.method, headers: req.headers, body: corpo.length ? Buffer.concat(corpo) : undefined }), env, { waitUntil: () => {}, passThroughOnException: () => {} })
    .catch((e) => { console.log(req.url, e.message); return new Response("erro", { status: 500 }); });
  const h = Object.fromEntries(r.headers);
  delete h["content-security-policy"]; delete h["strict-transport-security"];
  res.writeHead(r.status, h);
  res.end(Buffer.from(await r.arrayBuffer()));
}).listen(porta, "127.0.0.1", () => console.log(`pronto em http://localhost:${porta} | linhas no livro: ${mig.gravadas} | banco: ${arq}`));
