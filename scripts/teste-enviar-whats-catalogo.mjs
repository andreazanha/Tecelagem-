// Enviar o catálogo/acesso pelo WhatsApp DA BIG TRICOT (e não abrir o WhatsApp do computador). Banco em memória, rota real.
//   node scripts/teste-enviar-whats-catalogo.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const dir = resolve(".wrangler/bundle-enviar-whats"); mkdirSync(dir, { recursive: true });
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
const req = async (body, cookie = "bt_loja_rep=sr") => { const r = await loja.request("/rep-enviar-whats", { method: "POST", headers: { cookie, "content-type": "application/json", "x-loja-area": "rep" }, body: JSON.stringify(body) }, env, { waitUntil() {}, passThroughOnException() {} }); return { s: r.status, j: await r.json().catch(() => ({})) }; };

// Z-API de mentira: guarda o que seria enviado
const enviados = []; let zapiOk = true;
globalThis.fetch = async (url, init) => { enviados.push({ url: String(url), corpo: JSON.parse(init?.body || "{}") }); return new Response(JSON.stringify(zapiOk ? { messageId: "M1" } : { error: "falhou" }), { status: zapiOk ? 200 : 500 }); };
for (const [k, v] of [["zapi_ativo", "1"], ["zapi_instance", "I1"], ["zapi_token", "T1"]]) db.prepare("INSERT OR REPLACE INTO config (chave, valor) VALUES (?,?)").run(k, v);

db.prepare("INSERT INTO representantes (id,nome,codigo_erp,interno) VALUES ('r1','Rita','R1',0),('r2','Outra','R2',0)").run();
db.prepare("INSERT INTO loja_sessoes (token,tipo,ref,nome,via,expira_em) VALUES ('sr','rep','r1','Rita','codigo',datetime('now','+1 day'))").run();
db.prepare("INSERT INTO clientes (id,nome,cnpj,whatsapp,rep_codigo) VALUES ('c1','Loja Um','11111111000101','(41) 98847-6688','R1')").run();
db.prepare("INSERT INTO clientes (id,nome,cnpj,whatsapp,rep_codigo) VALUES ('c2','Loja Dois','22222222000102','41988887777','R2')").run();
db.prepare("INSERT INTO clientes (id,nome,cnpj,whatsapp,rep_codigo) VALUES ('c3','Loja Tres','33333333000103','','R1')").run();
db.prepare("INSERT INTO clientes (id,nome,cnpj,whatsapp,rep_codigo,bloqueado) VALUES ('c4','Loja Quatro','44444444000104','41977776666','R1',1)").run();

let r = await req({ cliente_id: "c1", texto: "Olá! Seu acesso está liberado." });
ok(r.s === 200 && r.j.ok === true, "cliente da carteira: envia", r);
ok(enviados.length === 1 && enviados[0].url.includes("/send-text") && enviados[0].corpo.message.includes("acesso está liberado"), "sai pela Z-API da Big Tricot com o texto escrito", enviados);
ok(String(enviados[0]?.corpo.phone).replace(/\D/g, "").startsWith("5541"), "o número vem do cadastro do cliente, com 55", enviados[0]?.corpo.phone);
enviados.length = 0;
r = await req({ cliente_id: "c2", texto: "oi" });
ok(r.s === 403 && enviados.length === 0, "cliente de outro representante: não envia", r);
r = await req({ cliente_id: "c3", texto: "oi" });
ok(r.s === 400 && r.j.erro === "sem_whatsapp" && enviados.length === 0, "cliente sem WhatsApp: avisa e não envia", r);
r = await req({ cliente_id: "c4", texto: "oi" });
ok(r.s === 403 && enviados.length === 0, "cliente bloqueado: não envia", r);
r = await req({ cliente_id: "c1", texto: "   " });
ok(r.s === 400 && enviados.length === 0, "mensagem vazia: não envia", r);
r = await req({ cliente_id: "c1", texto: "x".repeat(2100) });
ok(r.s === 400 && enviados.length === 0, "mensagem enorme: não envia", r.s);
r = await req({ cliente_id: "c1", texto: "oi" }, "");
ok(r.s === 403 && enviados.length === 0, "sem login: não envia", r.s);
zapiOk = false;
r = await req({ cliente_id: "c1", texto: "oi" });
ok(r.s === 502 && r.j.msg, "WhatsApp fora do ar: avisa o erro (não diz que enviou)", r);
console.log(`\n${feitos - falhas} de ${feitos} verificações passaram.`);
process.exit(falhas ? 1 : 0);
