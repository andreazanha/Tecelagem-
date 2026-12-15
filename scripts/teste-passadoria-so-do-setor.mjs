// Passadoria só de quem trabalha nela. Rodar: node scripts/teste-passadoria-so-do-setor.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const dir = resolve(".wrangler/bundle-passadoria");
mkdirSync(dir, { recursive: true });
const out = join(dir, "app.mjs");
buildSync({ entryPoints: ["src/index.ts"], bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", external: ["cloudflare:*"] });
const app = (await import(pathToFileURL(out).href)).default;

const db = new DatabaseSync(":memory:");
for (const f of readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(join("migrations", f), "utf8"));
const norm = (a) => a.map((x) => (x === undefined ? null : typeof x === "boolean" ? Number(x) : x));
const le = (sql) => /^\s*(select|with)/i.test(sql) || /\breturning\b/i.test(sql);
const stmt = (sql, args = []) => ({
  bind: (...a) => stmt(sql, norm(a)),
  first: async () => db.prepare(sql).get(...args) ?? null,
  all: async () => ({ results: db.prepare(sql).all(...args) }),
  run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  _all: () => (le(sql) ? { results: db.prepare(sql).all(...args) } : (db.prepare(sql).run(...args), { results: [] })),
});
const env = { DB: { prepare: (sql) => stmt(sql), batch: async (l) => { db.exec("BEGIN"); try { const r = l.map((s) => s._all()); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } } }, BUCKET: { put: async () => {}, get: async () => null } };

let falhas = 0;
const ok = (cond, nome, extra) => { if (!cond) { falhas++; console.log("FALHA - " + nome + (extra !== undefined ? "  → " + JSON.stringify(extra) : "")); } else console.log("OK    - " + nome); };
// Os vínculos abaixo repetem os do cadastro real em 10/12/2026 (setor principal e setores marcados).

db.exec("DELETE FROM sessoes; DELETE FROM usuario_setores; DELETE FROM usuario_permissoes; DELETE FROM usuarios");
const pessoa = (id, nome, { admin = 0, editar = [], ver = [] } = {}) => {
  db.prepare("INSERT INTO usuarios (id,nome,usuario,senha,admin,paginas,perm_configurado,senha_definida) VALUES (?,?,?,?,?,?,1,1)").run(id, nome, id, "x", admin, JSON.stringify(["producao"]));
  for (const s of ver) db.prepare("INSERT INTO usuario_setores (usuario_id,setor_id,ver,editar) VALUES (?,?,1,0)").run(id, s);
  for (const s of editar) db.prepare("INSERT INTO usuario_setores (usuario_id,setor_id,ver,editar) VALUES (?,?,1,1)").run(id, s);
  for (const p of ["producao.iniciar", "producao.finalizar", "producao.enviar"]) db.prepare("INSERT INTO usuario_permissoes (usuario_id, permissao) VALUES (?,?)").run(id, p);
  db.prepare("INSERT INTO sessoes (token,usuario_id,expira_em) VALUES (?,?,datetime('now','+1 day'))").run("t-" + id, id);
};
pessoa("leandro", "Leandro", { editar: ["passadoria"] });
pessoa("natalia", "Natalia", { editar: ["corte"], ver: ["passadoria"] });
pessoa("andre", "andre", { admin: 1 });
db.prepare("INSERT INTO pedidos (id, numero_erp, cliente_nome, tipo, status) VALUES ('P','C9','X','venda','novo')").run();
const naPassadoria = () => db.prepare("INSERT OR REPLACE INTO producao (pedido_id, parte, setor, status) VALUES ('P','parte-unica','passadoria','aguardando')").run();
const chamar = async (token, corpo) => {
  const r = await app.fetch(new Request("http://t/api/producao/P/parte-unica", { method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: JSON.stringify(corpo) }), env, { waitUntil() {}, passThroughOnException() {} });
  return { s: r.status, j: await r.json().catch(() => ({})) };
};
const setorAtual = () => db.prepare("SELECT setor, status FROM producao WHERE pedido_id='P'").get();

naPassadoria();
let r = await chamar("t-natalia", { status: "fazendo", agente: "Natalia" });
ok(r.s === 403 && r.j.error === "sem_permissao_setor" && /Passadoria/.test(r.j.msg), "Natalia (só vê a Passadoria) não inicia", r);
r = await chamar("t-natalia", { status: "pronto", agente: "Natalia" });
ok(r.s === 403, "Natalia não finaliza a Passadoria", r);
r = await chamar("t-natalia", { setor: "corte", agente: "Natalia" });
ok(r.s === 403 && setorAtual().setor === "passadoria", "Natalia não envia a Passadoria para o Corte e o pedido não saiu do lugar", [r, setorAtual()]);
r = await chamar("t-leandro", { status: "fazendo", agente: "Leandro" });
ok(r.s === 200 && setorAtual().status === "fazendo", "Leandro (edita a Passadoria) inicia", r);
r = await chamar("t-leandro", { setor: "corte", agente: "Leandro" });
ok(r.s === 200 && setorAtual().setor === "corte", "Leandro envia ao Corte", [r, setorAtual()]);
r = await chamar("t-natalia", { status: "fazendo", agente: "Natalia" });
ok(r.s === 200, "Natalia continua trabalhando no Corte", r);
naPassadoria();
r = await chamar("t-andre", { status: "fazendo", agente: "andre" });
ok(r.s === 200, "administrador continua podendo", r);

console.log(falhas ? `\n${falhas} falha(s).` : "\nTodas as verificações passaram.");
process.exit(falhas ? 1 : 0);
