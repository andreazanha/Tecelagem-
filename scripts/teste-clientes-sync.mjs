// Teste: a sincronização de clientes completa endereço e inscrição estadual sem trocar o que já existe.
// Banco em memória, rota real. Rodar:  node scripts/teste-clientes-sync.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";
const dir = resolve(".wrangler/bundle-cli"); mkdirSync(dir, { recursive: true });
const out = join(dir, "app.mjs");
buildSync({ stdin: { contents: `export { integracao } from "./src/routes/integracao";`, resolveDir: process.cwd(), loader: "ts" }, bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", external: ["cloudflare:*"] });
const { integracao } = await import(pathToFileURL(out).href);
const db = new DatabaseSync(":memory:");
for (const f of readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(join("migrations", f), "utf8"));
const stmt = (sql, a = []) => ({ bind: (...b) => stmt(sql, b.map((x) => x === undefined ? null : x)), first: async () => db.prepare(sql).get(...a) ?? null, all: async () => ({ results: db.prepare(sql).all(...a) }), run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...a).changes) } }) });
const env = { DB: { prepare: (s) => stmt(s), batch: async (l) => Promise.all(l.map((s) => s.run())) }, INTEGRACAO_TOKEN: "tk" };
let falhas = 0; const ok = (c, n, x) => { if (!c) falhas++; console.log((c ? "OK    - " : "FALHA - ") + n + (c ? "" : "  " + JSON.stringify(x))); };
const enviar = async (clientes) => { const r = await integracao.request("/clientes-sync", { method: "POST", headers: { "content-type": "application/json", "X-Integracao-Token": "tk" }, body: JSON.stringify({ clientes }) }, env); return r.json(); };
db.exec("INSERT INTO clientes (id,nome,cnpj,codigo_erp,cidade,endereco) VALUES ('a','FRATELLI','45450784000198','1001101','PATROCINIO','Rua digitada')");
const dados = { ie: "123", endereco: "Rua do Syntech", numero: "10", bairro: "Centro", cep: "38740-000", cidade: "OUTRA", uf: "mg" };
const r = await enviar([{ codigo: "1001101", cnpj: "45450784000198", nome: "FRATELLI", ...dados }, { codigo: "2", cnpj: "11222333000144", nome: "NOVO LTDA", ...dados }]);
const a = db.prepare("SELECT * FROM clientes WHERE id='a'").get(), n = db.prepare("SELECT * FROM clientes WHERE codigo_erp='2'").get();
ok(r.ok && !r.falhas, "sincroniza sem falhas", r);
ok(a.numero === "10" && a.bairro === "Centro" && a.cep === "38740-000" && a.inscricao_estadual === "123" && a.uf === "MG", "completa o que estava vazio", a);
ok(a.endereco === "Rua digitada" && a.cidade === "PATROCINIO", "não troca o que já existia", a);
ok(n && n.endereco === "Rua do Syntech" && n.inscricao_estadual === "123", "cliente novo já entra completo", n);
await enviar([{ codigo: "1001101", cnpj: "45450784000198", nome: "FRATELLI" }]);
ok(db.prepare("SELECT bairro FROM clientes WHERE id='a'").get().bairro === "Centro", "envio sem endereço não apaga nada");
// Telefone e WhatsApp: o Syntech sempre vale, sem trocar celular por fixo nem aceitar número ruim.
const fone = async (aqui, la, campo = "whatsapp") => {
  db.prepare("UPDATE clientes SET " + campo + "=? WHERE id='a'").run(aqui);
  await enviar([{ codigo: "1001101", cnpj: "45450784000198", nome: "FRATELLI", [campo === "whatsapp" ? "celular" : "fone"]: la }]);
  return db.prepare("SELECT " + campo + " AS v FROM clientes WHERE id='a'").get().v;
};
ok(await fone("3134943070", "31999614767") === "31999614767", "fixo daqui vira o celular do Syntech");
ok(await fone("22997887914", "22988887777") === "22988887777", "celular alterado à mão volta a ser o do Syntech");
ok(await fone("35991551926", "3532411592") === "35991551926", "não troca celular por fixo");
ok(await fone("3532411592", "3533334444") === "3533334444", "fixo por fixo: vale o Syntech");
ok(await fone("35991551926", "3591551926") === "35991551926", "mesmo número sem o nono dígito não muda");
ok(await fone("35991551926", "0") === "35991551926", "zero do Syntech não apaga");
ok(await fone("35991551926", "0000000000") === "35991551926", "número de mentira não apaga");
ok(await fone("35991551926", "") === "35991551926", "vazio do Syntech não apaga");
ok(await fone("19996217167", "3532411592", "telefone") === "3532411592", "telefone: vale o Syntech");

console.log(falhas ? falhas + " FALHA(S)" : "TODOS OS TESTES PASSARAM"); process.exit(falhas ? 1 : 0);
