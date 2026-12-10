// Reposição para PRODUÇÃO só anda na Tecelagem depois que o PCP libera (servidor inteiro, banco em memória).  Rodar: node scripts/teste-reposicao-trava.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const dir = resolve("node_modules/.teste-trava");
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
const chamar = async (token, metodo, url, corpo) => {
  const r = await app.fetch(new Request("http://t/api" + url, { method: metodo, headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: corpo ? JSON.stringify(corpo) : undefined }), env, { waitUntil() {}, passThroughOnException() {} });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { s: r.status, j };
};
const usuario = (id, { admin = 0, paginas = [], configurado = 1, funcoes = [] } = {}) => {
  db.prepare("INSERT INTO usuarios (id,nome,usuario,senha,admin,paginas,perm_configurado) VALUES (?,?,?,?,?,?,?)").run(id, id, "u_" + id, "x", admin, JSON.stringify(paginas), configurado);
  for (const f of funcoes) db.prepare("INSERT INTO usuario_permissoes (usuario_id,permissao) VALUES (?,?)").run(id, f);
  db.prepare("INSERT INTO sessoes (token,usuario_id,expira_em) VALUES (?,?,datetime('now','+1 day'))").run("t-" + id, id);
  return (m, u, b) => chamar("t-" + id, m, u, b);
};
const chefe = usuario("chefe", { admin: 1 });
const cartoes = (numero) => db.prepare("SELECT p.id AS pedido_id, p.bloqueado AS bp, pr.parte, pr.setor, pr.status, pr.bloqueado FROM pedidos p JOIN producao pr ON pr.pedido_id=p.id WHERE p.numero_erp=?").all(numero);
const quadro = () => chefe("GET", "/producao?setor=tecelagem");
const nova = async (modo, tipo, ref) => {
  const antes = new Set(db.prepare("SELECT id FROM pedidos").all().map((x) => x.id));
  const r = await chefe("POST", "/integracao/reposicao-produzir", { modo, itens: [{ ref, cor: "VERDE", tipo, modelo: "TESTE " + ref, qtd: 10 }] });
  if (!r.j.ok) throw new Error(JSON.stringify(r.j));
  return db.prepare("SELECT id, numero_erp FROM pedidos").all().find((x) => !antes.has(x.id));
};

for (const [tipo, ref] of [["kit", "KC9001-1"], ["avulso", "MC9002-2"]]) {
  console.log(`\n== Reposição de ${tipo} para produzir`);
  const op = await nova("produzir", tipo, ref);
  await quadro();
  const cs = cartoes(op.numero_erp);
  ok(cs.length > 0 && cs.every((x) => x.bloqueado === 1 && x.setor === "tecelagem"), "o cartão nasce retido na Tecelagem", cs);
  const url = `/producao/${op.id}/${cs[0]?.parte}`;
  for (const [corpo, nome, caminho] of [[{ status: "fazendo" }, "iniciar", ""], [{ setor: "passadoria" }, "enviar para o próximo setor", ""], [{ status: "pronto" }, "finalizar", ""], [{ chave: "x", qtd: 1 }, "marcar peça tecida", "/tecidas"], [{ pecas: 1 }, "enviar parcial", "/enviar-parcial"]]) {
    const r = await chefe("POST", url + caminho, corpo);
    ok(r.s === 423, "o servidor recusa " + nome, r);
  }
  ok(cartoes(op.numero_erp).every((x) => x.status === "aguardando" && x.setor === "tecelagem"), "nada andou");
  ok((await chefe("POST", `/pedidos/${op.id}/liberar`, { parte: cs[0]?.parte })).s === 200, "o PCP libera");
  ok(cartoes(op.numero_erp).every((x) => x.bloqueado === 0 && x.bp === 0), "cartão e pedido ficam liberados");
  await quadro();
  ok(cartoes(op.numero_erp).every((x) => x.bloqueado === 0), "reabrir a tela não trava de novo");
  ok((await chefe("POST", url, { status: "fazendo" })).s === 200, "depois de liberado, inicia");
}

console.log("\n== Estoque pronto segue como era");
const pronto = await nova("pronto", "kit", "KC9003-1").catch((e) => ({ erro: e.message }));
if (pronto.erro) ok(false, "lança estoque pronto", pronto.erro);
else {
  await quadro();
  const cs = cartoes(pronto.numero_erp);
  ok(cs.length === 1 && cs[0].setor === "estoque" && cs[0].status === "pronto" && cs[0].bloqueado === 0 && cs[0].bp === 0, "nasce pronto no Estoque, sem cadeado", cs);
}

console.log(falhas ? `\n${falhas} FALHA(S)` : "\nTudo certo.");
process.exit(falhas ? 1 : 0);
