// Teste: a conversa do Atendimento é ligada ao cadastro certo do cliente pelo CNPJ (src/vinculo-cnpj.ts).
// Banco em memória, casos tirados dos dados reais. Rodar:  node scripts/teste-vinculo-cnpj.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";
const dir = resolve(".wrangler/bundle-vinculo"); mkdirSync(dir, { recursive: true });
const out = join(dir, "app.mjs");
buildSync({ stdin: { contents: `export * from "./src/vinculo-cnpj";`, resolveDir: process.cwd(), loader: "ts" }, bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error" });
const { documentoDe, ligarConversasPeloCnpj } = await import(pathToFileURL(out).href);
const db = new DatabaseSync(":memory:");
for (const f of readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(join("migrations", f), "utf8"));
const stmt = (sql, a = []) => ({ bind: (...b) => stmt(sql, b.map((x) => (x === undefined ? null : x))), first: async () => db.prepare(sql).get(...a) ?? null, all: async () => ({ results: db.prepare(sql).all(...a) }), run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...a).changes) } }) });
const env = { DB: { prepare: (s) => stmt(s) } };
let falhas = 0; const ok = (c, n, x) => { if (!c) falhas++; console.log((c ? "OK    - " : "FALHA - ") + n + (c ? "" : "  " + JSON.stringify(x))); };

ok(documentoDe("3894787000251") === "03894787000251", "CNPJ de 13 dígitos ganha o zero do começo");
ok(documentoDe("03.894.787/0002-51") === "03894787000251", "CNPJ com pontos e barra");
ok(documentoDe("1234567890") === "01234567890", "CPF de 10 dígitos ganha o zero");
ok(documentoDe("12345") === "" && documentoDe("771593000190") === "" && documentoDe(null) === "", "tamanho que não dá para confiar não vale");

const cli = (id, nome, cnpj, codigo) => db.prepare("INSERT INTO clientes (id,nome,cnpj,codigo_erp) VALUES (?,?,?,?)").run(id, nome, cnpj, codigo);
let n = 0;
const conv = (id, cnpj, clienteId, extra = {}) => db.prepare("INSERT INTO atend_conversas (id,telefone,nome,cnpj,cliente_id,estado,origem,atualizado_em) VALUES (?,?,?,?,?,?,?,?)")
  .run(id, "5561" + String(90000000 + ++n), id, cnpj, clienteId, extra.estado || "novo", extra.origem || "", "2026-12-01 10:00:00");
const ler = (id) => db.prepare("SELECT cliente_id, cnpj, atualizado_em FROM atend_conversas WHERE id=?").get(id);

// 1) o caso da Cida: ligada ao cadastro repetido (sem código, CNPJ sem zero); o certo tem código e CNPJ completo
cli("aguiar", "COMERCIAL DE ROUPAS AGUIAR", "03894787000251", "1000174"); cli("bonuch", "BONUCH HOME", "3894787000251", null);
conv("cida", "3894787000251", "bonuch");
// 2) sem cliente ligado, CNPJ certo
cli("home", "HOME MOVEIS", "30588036000107", "1000800"); conv("home", "30588036000107", null);
// 3) cliente certo, só falta o zero no CNPJ da conversa
cli("glandra", "GLANDRA", "02763517000168", null); conv("glandra", "2763517000168", "glandra");
// 4) ligada a cadastro de CNPJ DIFERENTE: não mexe
cli("moretto", "MORETTO CASA", "14360593000101", "1001196"); cli("fibras", "FIBRAS SANTAFE", "49739578000153", "1000497");
conv("fibras", "49739578000153", "moretto");
// 5) dois cadastros com código para o mesmo CNPJ: não escolhe
cli("dup1", "DUP UM", "11222333000144", "1"); cli("dup2", "DUP DOIS", "11222333000144", "2"); conv("dup", "11222333000144", null);
// 6) CNPJ sem cadastro / CNPJ de tamanho estranho / grupo
conv("semcad", "99999999000199", null); conv("estranho", "771593000190", null); cli("grupo", "GRUPO", "55666777000188", "9"); conv("grupo", "55666777000188", null, { estado: "grupo" });

const r = await ligarConversasPeloCnpj(env);
ok(ler("cida").cliente_id === "aguiar" && ler("cida").cnpj === "03894787000251", "a Cida passa para o cadastro com código do Syntech", ler("cida"));
ok(ler("home").cliente_id === "home", "conversa sem cliente é ligada pelo CNPJ", ler("home"));
ok(ler("glandra").cliente_id === "glandra" && ler("glandra").cnpj === "02763517000168", "só corrige o zero quando o cliente já é o certo", ler("glandra"));
ok(ler("fibras").cliente_id === "moretto" && ler("fibras").cnpj === "49739578000153", "ligada a cadastro de CNPJ diferente: não mexe", ler("fibras"));
ok(ler("dup").cliente_id === null, "dois cadastros com código para o mesmo CNPJ: não escolhe", ler("dup"));
ok(ler("semcad").cliente_id === null && ler("estranho").cliente_id === null && ler("estranho").cnpj === "771593000190", "sem cadastro ou tamanho estranho: não mexe");
ok(ler("grupo").cliente_id === null, "conversa de grupo não é tocada");
ok(["cida", "home", "glandra"].every((i) => ler(i).atualizado_em === "2026-12-01 10:00:00"), "não muda a hora de atualização (o cartão não se mexe)");
ok(r.ligadas === 3 && r.revisar === 2, "contagem: 3 ligadas e 2 para revisar (CNPJ diferente e duplicado com código)", r);
const r2 = await ligarConversasPeloCnpj(env);
ok(r2.ligadas === 0, "rodar de novo não muda nada", r2);
// só uma conversa
conv("nova", "30588036000107", null);
const r3 = await ligarConversasPeloCnpj(env, "nova");
ok(r3.ligadas === 1 && ler("nova").cliente_id === "home", "dá para tratar uma conversa só (usado a cada mensagem)", ler("nova"));
// sem nenhum com código: um único cadastro vale
cli("so1", "SO UM", "10101010000110", null); conv("so1", "10101010000110", null);
await ligarConversasPeloCnpj(env, "so1");
ok(ler("so1").cliente_id === "so1", "sem código em nenhum: um único cadastro vale");
console.log(falhas ? `\n${falhas} FALHA(S)` : "\nTUDO CERTO");
process.exit(falhas ? 1 : 0);
