// Operações da Reposição de ponta a ponta (rotas reais, banco SQLite em memória com TODAS as migrações, dados inventados).
// Cada permissão liberada pela tela de acessos faz a sua operação; sem ela, o servidor recusa.  Rodar: node scripts/teste-reposicao-operacoes.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const dir = resolve("node_modules/.teste-reposicao");
mkdirSync(dir, { recursive: true });
const out = join(dir, "app.mjs");
buildSync({
  stdin: {
    contents: `import { Hono } from "hono"; import { acesso } from "./src/routes/acesso"; import { setores } from "./src/routes/setores";
      import { reposicao } from "./src/routes/reposicao"; import { integracao } from "./src/routes/integracao";
      export const app = new Hono(); app.route("/acesso", acesso); app.route("/setores", setores); app.route("/reposicao", reposicao); app.route("/integracao", integracao);`,
    resolveDir: process.cwd(), loader: "ts",
  },
  bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", external: ["cloudflare:*"],
});
const { app } = await import(pathToFileURL(out).href);

const db = new DatabaseSync(":memory:");
for (const f of readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(join("migrations", f), "utf8"));
const norm = (a) => a.map((x) => (x === undefined ? null : typeof x === "boolean" ? Number(x) : x));
const le = (sql) => /^\s*(select|with)/i.test(sql) || /\breturning\b/i.test(sql);
const stmt = (sql, args = []) => ({
  bind: (...a) => stmt(sql, norm(a)),
  first: async () => db.prepare(sql).get(...args) ?? null,
  all: async () => ({ results: db.prepare(sql).all(...args) }),
  run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  _all: () => (le(sql) ? { results: db.prepare(sql).all(...args) } : ({ results: [], meta: { changes: Number(db.prepare(sql).run(...args).changes) } })),
});
const env = { DB: { prepare: (sql) => stmt(sql), batch: async (l) => { db.exec("BEGIN"); try { const r = l.map((s) => s._all()); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } } } };

db.prepare("INSERT INTO usuarios (id,nome,usuario,senha,admin) VALUES ('adm','Chefe','chefe_t','x',1)").run();
db.prepare("INSERT INTO usuarios (id,nome,usuario,senha,admin) VALUES ('fun','Funcionário','func_t','x',0)").run();
for (const [t, u] of [["ta", "adm"], ["tf", "fun"]]) db.prepare("INSERT INTO sessoes (token,usuario_id,expira_em) VALUES (?,?,datetime('now','+1 day'))").run(t, u);
db.prepare("INSERT OR REPLACE INTO erp_produtos (ref,nome,grupo,inativo,cores,tamanhos) VALUES ('ED9999-C','CAPA TESTE','EDICAO LIMITADA',0,?,?)")
  .run('[{"nome":"AREIA","numero":1}]', '[{"tamanho":"45","medida":"45X45","atacado":10}]');

let falhas = 0;
const ok = (cond, nome, extra) => { if (!cond) { falhas++; console.log("FALHA - " + nome + (extra !== undefined ? "  → " + JSON.stringify(extra) : "")); } else console.log("OK    - " + nome); };
const chamar = async (token, metodo, url, corpo) => {
  const r = await app.request(url, { method: metodo, headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: corpo ? JSON.stringify(corpo) : undefined }, env, { waitUntil() {}, passThroughOnException() {} });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { s: r.status, j };
};
const adm = (m, u, b) => chamar("ta", m, u, b), fun = (m, u, b) => chamar("tf", m, u, b);
const liberar = async (funcoes) => { const r = await adm("POST", "/setores/acesso/fun", { funcoes, setores: [] }); ok(r.s === 200, "administrador grava as permissões [" + funcoes.join(", ") + "]", r.j); };
const conta = (sql) => Number(db.prepare(sql).get().n);

const itens = [{ ref: "ED9999-C", cor: "AREIA", tamanho: "45", tipo: "avulso", modelo: "TESTE", qtd: 3 }];
// Cada operação: a permissão que a libera, a chamada e o status que significa "passou pela trava".
const operacoes = {
  "reposicao.lancar_pronto": ["dar entrada no estoque", () => fun("POST", "/integracao/reposicao-produzir", { modo: "pronto", itens })],
  "reposicao.etiquetas": ["imprimir etiquetas", () => fun("POST", "/reposicao/etiquetas", { itens: [{ sku: "ED9999-C", cor: "areia", tamanho: "45", tipo: "avulso", modelo: "TESTE", qtd: 1 }] })],
  "reposicao.historico": ["consultar o histórico", () => fun("GET", "/integracao/reposicao-lancamentos")],
  "reposicao.acompanhar": ["acompanhar reposições", () => fun("GET", "/reposicao/lista")],
  "reposicao.consultar": ["consultar o estoque", () => fun("GET", "/integracao/reposicao-aviso")],
  "estoque.criar_reposicao": ["criar reposição (pedido de compra)", async () => { const r = await fun("POST", "/reposicao/criar", { itens: [] }); return r.s === 400 ? { s: 200, j: r.j } : r; }], // 400 = passou pela permissão e parou na lista vazia
  "reposicao.syntech": ["ligar a integração", () => fun("POST", "/reposicao/compra-flag", { ligar: false })],
};

console.log("\n== Sem nenhuma permissão de reposição, tudo é recusado");
await liberar(["tec.iniciar"]);
for (const [, [nome, op]] of Object.entries(operacoes)) { const r = await op(); ok(r.s === 403, "recusa " + nome, r); }
ok((await fun("GET", "/reposicao/compra-flag")).s === 403, "recusa até ver a situação da integração");
ok((await fun("GET", "/reposicao/catalogo")).s === 403, "recusa o catálogo da reposição");
ok(conta("SELECT COUNT(*) n FROM producao_op_estoque") === 0, "nada foi gravado");

console.log("\n== Cada permissão sozinha libera a sua operação e só ela, sem sair do sistema");
for (const [chave, [nome, op]] of Object.entries(operacoes)) {
  await liberar([chave]);
  const eu = (await fun("GET", "/acesso/eu")).j.user;
  ok(eu && eu.funcoes.includes(chave), "o sistema aberto já recebe " + chave, eu);
  const r = await op(); ok(r.s === 200, "com " + chave + " consegue " + nome, r);
  const outra = chave === "reposicao.syntech" ? "reposicao.lancar_pronto" : "reposicao.syntech";
  ok((await operacoes[outra][1]()).s === 403, "com " + chave + " não consegue " + operacoes[outra][0]);
}

console.log("\n== Entrada completa: o funcionário lança, aprova e aparece no histórico");
db.exec("DELETE FROM producao_op_estoque; DELETE FROM reposicao_lancamentos");
await liberar(["reposicao.lancar_pronto", "reposicao.acompanhar", "reposicao.historico"]);
ok((await fun("GET", "/reposicao/catalogo")).j.produtos?.some((p) => p.nome === "TESTE"), "o produto aparece para escolher");
ok((await operacoes["reposicao.lancar_pronto"][1]()).s === 200, "lança 3 peças prontas");
const fila = (await fun("GET", "/integracao/preparar-entrada")).j; // fila "Aguardando lançamento" da tela
ok(JSON.stringify(fila).includes("TESTE"), "aparece na fila", fila);
const op = db.prepare("SELECT id FROM producao_op_estoque").get();
const ap = await fun("POST", "/integracao/reposicao-lancar", { op_ids: [op.id] });
ok(ap.s === 200 && ap.j.pecas === 3, "aprova o lançamento", ap);
const hist = (await fun("GET", "/integracao/reposicao-lancamentos")).j;
ok(JSON.stringify(hist).includes(ap.j.lote_id), "o lote está no histórico", hist);
ok((await fun("POST", "/integracao/reposicao-lancar", { op_ids: [op.id] })).s === 400, "o mesmo lote não é lançado duas vezes");
ok(conta("SELECT COUNT(*) n FROM config WHERE chave IN ('reposicao_syntech_ativo','reposicao_compra_ativo') AND valor='1'") === 0, "a entrada não ligou a integração");

await liberar(["reposicao.acompanhar"]);
{ const r = await fun("GET", "/integracao/preparar-entrada"); ok(r.s === 200, "quem só acompanha também vê a fila de Aguardando lançamento", r); }

console.log("\n== Conta antiga (nunca configurada) não ganha o poder de mexer na integração");
db.exec("UPDATE usuarios SET perm_configurado=0 WHERE id='fun'");
ok((await operacoes["reposicao.syntech"][1]()).s === 403, "recusa ligar/desligar");
ok((await adm("POST", "/reposicao/syntech-flag", { ligar: false })).s === 200, "o administrador continua podendo");

console.log("\n== Nenhuma trava de permissão pode ter ficado dentro de um comentário");
for (const arq of readdirSync("src", { recursive: true }).filter((a) => String(a).endsWith(".ts"))) {
  readFileSync(join("src", String(arq)), "utf8").split("\n").forEach((linha, i) => {
    const com = linha.indexOf("// ");
    if (com >= 0 && /await exigir[A-Za-z]*\(/.test(linha.slice(0, com)) && linha.slice(com).includes("in g) return")) ok(false, `trava comentada em src/${arq}:${i + 1}`);
  });
}

console.log(falhas ? `\n${falhas} FALHA(S)` : "\nTudo certo.");
process.exit(falhas ? 1 : 0);
