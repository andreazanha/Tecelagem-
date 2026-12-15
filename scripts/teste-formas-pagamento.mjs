// Formas de pagamento por cliente / por representante no catálogo. Banco em memória, rotas reais.
//   node scripts/teste-formas-pagamento.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const dir = resolve(".wrangler/bundle-prazos"); mkdirSync(dir, { recursive: true });
const out = join(dir, "app.mjs");
buildSync({ stdin: { contents: `export { loja } from "./src/routes/loja";`, resolveDir: process.cwd(), loader: "ts" }, bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", external: ["cloudflare:*"] });
const { loja } = await import(pathToFileURL(out).href);

let falhas = 0, feitos = 0;
const ok = (cond, nome, extra) => { feitos++; if (!cond) { falhas++; console.log("FALHA - " + nome + (extra !== undefined ? "  → " + JSON.stringify(extra) : "")); } else console.log("ok - " + nome); };

const db = new DatabaseSync(":memory:");
for (const f of readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(join("migrations", f), "utf8"));
db.exec("PRAGMA foreign_keys=OFF");
const norm = (a) => a.map((x) => (x === undefined ? null : typeof x === "boolean" ? Number(x) : x));
const stmt = (sql, args = []) => ({ bind: (...a) => stmt(sql, norm(a)), first: async () => db.prepare(sql).get(...args) ?? null, all: async () => ({ results: db.prepare(sql).all(...args) }), run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }) });
const env = { DB: { prepare: (sql) => stmt(sql), batch: async (l) => l.map((s) => s.run()) } };
const req = async (url, init) => { const r = await loja.request(url, init, env, { waitUntil() {}, passThroughOnException() {} }); return { s: r.status, j: await r.json().catch(() => ({})) }; };

for (const [c, d] of [["1", "À VISTA"], ["3", "30"], ["7", "30-60"], ["8", "30-60-90"], ["9", "NÃO GERA TITULOS"]]) db.prepare("INSERT INTO erp_prazos (codigo, descricao) VALUES (?,?)").run(c, d);
db.prepare("INSERT INTO representantes (id,nome,codigo_erp,interno) VALUES ('r1','Rita','R1',0),('r2','Time Big','R2',1)").run();
const cli = (n, rep, proprias, unica) => {
  const cnpj = `1111111100010${n}`;
  db.prepare("INSERT INTO clientes (id,nome,cnpj,codigo_erp,rep_codigo,loja_prazos,loja_cod_prazo) VALUES (?,?,?,?,?,?,?)").run("c" + n, "Loja " + n, cnpj, "9" + n, rep, proprias, unica);
  db.prepare("INSERT INTO loja_sessoes (token,tipo,ref,nome,via,expira_em) VALUES (?,'cliente',?,?,'codigo',datetime('now','+1 day'))").run("s" + n, cnpj, "Loja " + n);
};
cli(1, "", null, null);   // ninguém marcou nada
cli(2, "", "1,8", null);  // marcado pra ele
cli(3, "R1", null, null); // carteira da Rita
cli(4, "R1", "9", null);  // da Rita, mas com a dele
cli(5, "R2", null, null); // do time interno: sem regra geral
cli(6, "", null, "3");    // só a forma única do cadastro
db.prepare("INSERT INTO loja_sessoes (token,tipo,ref,nome,via,expira_em) VALUES ('sr','rep','r1','Rita','codigo',datetime('now','+1 day'))").run();
db.prepare("UPDATE representantes SET loja_prazos='3,7' WHERE id='r1'").run();
db.prepare("UPDATE representantes SET loja_prazos='1,3,7,8' WHERE id='r2'").run(); // existe mas não vale pra interno

const prazosDe = async (n) => (await req("/prazos", { headers: { cookie: "bt_loja=s" + n } })).j.map((p) => p.codigo).join(",");
ok((await prazosDe(1)) === "", "sem marcação nenhuma: cliente não vê forma de pagamento");
ok((await prazosDe(2)) === "1,8", "cliente vê só as marcadas pra ele");
ok((await prazosDe(3)) === "3,7", "cliente da carteira do representante herda as formas dele");
ok((await prazosDe(4)) === "9", "as formas próprias do cliente valem mais que as do representante");
ok((await prazosDe(5)) === "", "representante interno: sem regra geral (é por cliente)");
ok((await prazosDe(6)) === "3", "sem lista, vale a forma única do cadastro");
const rep = await req("/prazos", { headers: { cookie: "bt_loja_rep=sr", "x-loja-area": "rep" } });
ok(rep.j.length === 5, "representante continua vendo todas as formas", rep.j.length);
const sem = await req("/prazos"); ok(sem.s === 401, "sem login não vê nada");
const envia = (n, forma) => req("/pedido", { method: "POST", headers: { cookie: "bt_loja=s" + n, "content-type": "application/json" }, body: JSON.stringify({ itens: [{ id: "x", qtd: 1 }], cod_prazo: forma }) });
const r1 = await envia(2, "3"); ok(r1.s === 400 && r1.j.erro === "forma_nao_liberada", "pedido com forma não liberada é recusado", r1);
const r2 = await envia(2, "8"); ok(r2.j.erro !== "forma_nao_liberada", "pedido com forma liberada passa dessa trava", r2);
console.log(`\n${feitos - falhas} de ${feitos} verificações passaram.`);
process.exit(falhas ? 1 : 0);
