// Quem vê e quem compra no catálogo (src/autorizacao.ts), a chave da regra nova e as permissões pessoais.
// Banco SQLite em memória, com TODAS as migrações. Não toca em dado real.
//   node scripts/teste-catalogo-acesso.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const dir = resolve(".wrangler/bundle-acesso");
mkdirSync(dir, { recursive: true });
const out = join(dir, "app.mjs");
buildSync({
  stdin: {
    contents: `import { Hono } from "hono"; import { visibilidade } from "./src/routes/visibilidade"; export const app = new Hono().route("/v", visibilidade);
      export * as auto from "./src/autorizacao"; export { refOculta } from "./src/produto-visibilidade";`,
    resolveDir: process.cwd(), loader: "ts",
  },
  bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", external: ["cloudflare:*"],
});
const { app, auto, refOculta } = await import(pathToFileURL(out).href);

let falhas = 0, feitos = 0;
const ok = (cond, nome, extra) => { feitos++; if (!cond) { falhas++; console.log("FALHA - " + nome + (extra !== undefined ? "  → " + JSON.stringify(extra) : "")); } else console.log("OK    - " + nome); };

const db = new DatabaseSync(":memory:");
for (const f of readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(join("migrations", f), "utf8"));
db.exec("PRAGMA foreign_keys=OFF");
const norm = (a) => a.map((x) => (x === undefined ? null : typeof x === "boolean" ? Number(x) : x));
const stmt = (sql, args = []) => ({
  bind: (...a) => stmt(sql, norm(a)),
  first: async () => db.prepare(sql).get(...args) ?? null,
  all: async () => ({ results: db.prepare(sql).all(...args) }),
  run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  _all: () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
});
const env = { DB: { prepare: (sql) => stmt(sql), batch: async (l) => l.map((s) => s._all()) } };

const prod = db.prepare("INSERT OR REPLACE INTO erp_produtos (ref,nome,classe) VALUES (?,?,?)");
prod.run("1001A", "PUBLICO", ""); prod.run("CL900-C", "EXCLUSIVO DE CLIENTE", "EXCLUSIVO"); prod.run("2002A", "SO USO INTERNO", "");
const vis = db.prepare("INSERT OR REPLACE INTO produto_visibilidade (ref,visibilidade) VALUES (?,?)");
vis.run("2002", "interno");
db.prepare("INSERT INTO catalogo_restricao_cliente (modelo,cliente_id) VALUES ('cl900-c','dono')").run();

const REFS = ["1001A", "CL900-C", "2002A"];
const ve = async (visao) => { const s = await auto.codigosEscondidos(env, visao); return REFS.filter((r) => !refOculta(s, r)).join(","); };
const compra = async (visao, cli, ref) => (await auto.bloqueioDeCompra(env, visao, cli, [ref]))?.status || 0;
const chave = (v) => db.prepare("INSERT OR REPLACE INTO config (chave,valor) VALUES ('catalogo_regra_nova',?)").run(v);

// ── chave desligada: como sempre foi
ok(await ve("publico") === "1001A", "desligada: público vê só o público", await ve("publico"));
for (const v of ["equipe", "rep_autorizado", "equipe_comum"]) ok(await ve(v) === REFS.join(","), `desligada: ${v} vê tudo, como antes`, await ve(v));
ok(await compra("rep_autorizado", "outro", "2002A") === 0, "desligada: representante autorizado ainda pede uso interno");

// ── chave ligada
chave("1");
ok(await ve("publico") === "1001A", "ligada: público não muda");
ok(await ve("rep_autorizado") === "1001A,CL900-C", "ligada: representante autorizado deixa de ver uso interno", await ve("rep_autorizado"));
ok(await ve("equipe_comum") === "1001A,2002A", "ligada: equipe sem acesso integral vê uso interno, não vê exclusivo", await ve("equipe_comum"));
ok(await ve("equipe") === REFS.join(","), "ligada: acesso integral vê tudo");
ok(await compra("rep_autorizado", "outro", "2002A") === 422, "ligada: representante não pede uso interno nem chamando direto");
ok(await compra("rep_autorizado", "outro", "CL900-C") === 403, "exclusivo não vende para cliente sem autorização");
ok(await compra("equipe", "outro", "CL900-C") === 403, "acesso integral vê, mas não compra por isso");
ok(await compra("equipe", "dono", "CL900-C") === 0, "o dono do exclusivo compra");
ok(await compra("publico", "dono", "CL900-C") === 422, "catálogo público nunca vende exclusivo");

// ── permissões pessoais e a chave
chave("0");
const usu = db.prepare("INSERT INTO usuarios (id,nome,usuario,senha,admin) VALUES (?,?,?,'x',?)");
usu.run("adm", "Master", "m", 1); usu.run("fun", "Funcionario", "f", 0);
for (const [t, u] of [["tm", "adm"], ["tf", "fun"]]) db.prepare("INSERT INTO sessoes (token,usuario_id,expira_em) VALUES (?,?,datetime('now','+1 day'))").run(t, u);
const post = async (tk, url, corpo) => (await app.request("/v" + (url === "/" ? "" : url), { method: "POST", headers: { authorization: "Bearer " + tk, "content-type": "application/json" }, body: JSON.stringify(corpo || {}) }, env, { waitUntil() {}, passThroughOnException() {} })).status;
const marca = (u, k) => db.prepare("INSERT OR IGNORE INTO usuario_permissoes (usuario_id,permissao) VALUES (?,?)").run(u, k);

ok(await post("tm", "/", { base: "1001", visibilidade: "publico" }) < 400, "desligada: Master altera como antes");
ok(await post("tf", "/", { base: "1001", visibilidade: "publico" }) === 403, "desligada: funcionário não altera");
ok(await post("tm", "/regra-nova", { ligada: true }) === 409, "não liga sem alguém marcado para alterar, publicar e liberar");
marca("fun", "catalogo.alterar"); marca("fun", "catalogo.publicar"); marca("fun", "catalogo.liberar");
ok(await post("tf", "/regra-nova", { ligada: true }) === 403, "só administrador liga a chave");
ok(await post("tm", "/regra-nova", { ligada: true }) === 200, "Master liga a chave");
ok(await post("tm", "/", { base: "1001", visibilidade: "publico" }) === 403, "ligada: nem o Master altera sem a marca");
ok(await post("tm", "/liberar", { refs: ["1001A"] }) === 403, "ligada: publicar também pede a marca");
ok(await post("tf", "/", { base: "1001", visibilidade: "publico" }) < 400, "ligada: quem está marcado altera");
marca("adm", "catalogo.alterar");
ok(await post("tm", "/", { base: "1001", visibilidade: "publico" }) < 400, "ligada: Master marcado altera");
ok(await post("tm", "/regra-nova", { ligada: false }) === 200, "dá para desligar");

console.log(`\n${feitos - falhas}/${feitos} verificações passaram`);
if (falhas) process.exit(1);
console.log("TUDO CERTO");
