// TRAVA DE REGRESSÃO do cadastro de produtos: medida, nome (tipo + medida) e grade de reposição.
// Roda sozinho (banco em memória, dados inventados) e é executado antes de publicar. Rodar: node scripts/teste-nomes-produto.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const dir = resolve("node_modules/.teste-nomes");
mkdirSync(dir, { recursive: true });
const out = join(dir, "app.mjs");
buildSync({
  stdin: { contents: `import { Hono } from "hono"; import { reposicao } from "./src/routes/reposicao";
    export * from "./src/nomes-produto"; export * from "./src/cores-kit"; export { unidadesEsperadas } from "./src/routes/pedidos";
    export const app = new Hono(); app.route("/reposicao", reposicao);`, resolveDir: process.cwd(), loader: "ts" },
  bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", external: ["cloudflare:*"],
});
const t = await import(pathToFileURL(out).href);

let falhas = 0;
const ok = (c, n, extra) => { console.log((c ? "OK   " : "FALHA") + " - " + n + (!c && extra !== undefined ? "  → " + JSON.stringify(extra) : "")); if (!c) falhas++; };
const igual = (a, b, n) => ok(JSON.stringify(a) === JSON.stringify(b), n, a);

// 1) regra única
const codigos = t.medidasPorCodigo([[{ tamanho: "9EP", medida: "120X180" }], [{ tamanho: "2C", medida: "55X35" }], [{ tamanho: "2C", medida: "70X250" }]]);
igual(t.medidaDe([{ tamanho: "9EP", medida: "9EP" }], "9EP", codigos), "120X180", "código sem medida usa a medida do mesmo código no cadastro");
igual(t.medidaDe([{ tamanho: "2C", medida: "2C" }], "2C", codigos), "2C", "código que muda de medida entre produtos NÃO é adivinhado");
igual(t.medidaDe([{ tamanho: "3K", medida: "90X200" }], "3K", codigos), "90X200", "a medida do próprio produto manda");
igual(t.tituloKit("KIT TESTE KING +50X50", [{ tipo: "Capa", medida: "50X50", qtd: 2 }, { tipo: "Peseira", medida: "70X250", qtd: 1 }]),
  { titulo: "KIT KING", medidas: "70×250 + 2 capas 50×50" }, "kit: tipo no título, peça principal e quantidade de capas");
igual(t.tituloAvulso("Peseira", "90X200"), { titulo: "PESEIRA AVULSA", medidas: "90×200" }, "avulso: tipo + medida (não pela largura)");

igual(t.tituloKitSemReceita("MANTA +50X50"), { titulo: "KIT MANTA", medidas: "+ 50×50" }, "kit sem composição: variação no título");

// 2) grade real da reposição e etiqueta de peça
const db = new DatabaseSync(":memory:");
for (const f of readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(join("migrations", f), "utf8"));
const le = (sql) => /^\s*(select|with)/i.test(sql) || /\breturning\b/i.test(sql);
const stmt = (sql, args = []) => ({ bind: (...a) => stmt(sql, a.map((x) => x ?? null)), first: async () => db.prepare(sql).get(...args) ?? null,
  all: async () => ({ results: db.prepare(sql).all(...args) }), run: async () => (db.prepare(sql).run(...args), {}),
  _all: () => (le(sql) ? { results: db.prepare(sql).all(...args) } : (db.prepare(sql).run(...args), { results: [] })) });
const env = { DB: { prepare: (s) => stmt(s), batch: async (l) => l.map((s) => s._all()) } };
const cores = (...n) => JSON.stringify(n.map(([nome, numero]) => ({ nome, numero })));
const tam = (...n) => JSON.stringify(n.map(([tamanho, medida]) => ({ tamanho, medida, atacado: 10 })));
const prod = (ref, nome, grupo, c, tm) => db.prepare("INSERT OR REPLACE INTO erp_produtos (ref,nome,grupo,inativo,cores,tamanhos) VALUES (?,?,?,0,?,?)").run(ref, nome, grupo, c, tm);
const AZUL = ["AZUL", 1], VERDE = ["VERDE ESCURO", 14];
prod("MC9000-2", "KIT TESTE MANTA +50X50", "PRONTA ENTREGA", cores(AZUL), tam(["UN", "UNICO"]));
prod("MA9000-2", "KIT TESTE MANTA +50X50 C/ ENCHIMENTO", "PRONTA ENTREGA", cores(AZUL, VERDE), tam(["UN", "UNICO"]));
prod("KT9000-P", "TESTE", "INSUMOS KITS", cores(AZUL, VERDE), tam(["3K", "90X200"]));
prod("KT9000-C", "CAPA TESTE", "INSUMOS KITS", cores(AZUL, VERDE), tam(["6K", "50X50"]));
prod("KT9000-A", "ALMOFADA TESTE", "INSUMOS KITS", cores(AZUL), tam(["8K", "50X50"]));
prod("KT9001-P", "MANTA SOLTA", "PRONTA ENTREGA", cores(VERDE), tam(["9EP", "9EP"]));
prod("ED9002-P", "PESEIRA OUTRA", "EDICAO LIMITADA", cores(AZUL), tam(["9EP", "120X180"]));
for (const [k, c, q, tm] of [["MC9000-2", "KT9000-P", 1, "3K"], ["MC9000-2", "KT9000-C", 2, "6K"], ["MA9000-2", "KT9000-P", 1, "3K"], ["MA9000-2", "KT9000-A", 2, "8K"]])
  db.prepare("INSERT INTO erp_kit_receita (kit_ref,componente_ref,quantidade,tamanho) VALUES (?,?,?,?)").run(k, c, q, tm);
db.prepare("INSERT INTO usuarios (id,nome,usuario,senha,admin) VALUES ('adm','Chefe','chefe_t','x',1)").run();
db.prepare("INSERT INTO sessoes (token,usuario_id,expira_em) VALUES ('ta','adm',datetime('now','+1 day'))").run();

const r = await t.app.request("/reposicao/catalogo", { headers: { authorization: "Bearer ta" } }, env);
const j = await r.json();
const modelo = (n) => j.produtos.find((p) => p.nome === n && p.categoria === "Pronta Entrega");
const itens = (n, cor) => (modelo(n)?.cores.find((c) => c.nome === cor)?.itens || []).map((i) => `${i.titulo} | ${i.medidas}`);
const esperado = ["KIT MANTA | 90×200 + 2 capas 50×50", "CAPA AVULSA | 50×50", "PESEIRA AVULSA | 90×200"];
igual(itens("TESTE", "AZUL"), esperado, "grade: kit e avulsos com tipo + medida");
igual(itens("TESTE", "VERDE ESCURO"), esperado, "cor ativa com saldo zero aparece na entrada de estoque");
igual(itens("SOLTA", "VERDE ESCURO"), ["MANTA AVULSA | 120×180"], "manta avulsa mostra a medida, não o código 9EP");

db.prepare("INSERT INTO pedidos (id,cliente_nome,tipo,numero_erp) VALUES ('p1','Cliente teste','pedido','T001')").run();
db.prepare("INSERT INTO pedido_itens (id,pedido_id,produto,ref,cor_grade,tamanho,qtd,kit) VALUES ('i1','p1','MANTA SOLTA','KT9001-P','VERDE ESCURO','9EP',1,1)").run();
const u = await t.unidadesEsperadas(env, "p1");
igual(u.unidades.map((x) => x.tamanho), ["120×180"], "etiqueta de peça avulsa sai com a medida");

// 3) regra única de cor: o código pai só agrupa; vale a cor que todas as peças têm
prod("MC9100-2", "KIT COR MANTA +50X50", "PRONTA ENTREGA", cores(AZUL, ["CINZA", 18]), tam(["UN", "UNICO"]));
prod("KT9100-P", "COR", "INSUMOS KITS", cores(AZUL, VERDE), tam(["3K", "90X200"]));
prod("KT9100-C", "CAPA COR", "INSUMOS KITS", cores(AZUL, VERDE, ["CINZA", 18]), tam(["6K", "50X50"]));
prod("KT9100-A", "ALMOFADA COR", "INSUMOS KITS", cores(AZUL), tam(["8K", "50X50"]));
for (const [k, c, q, tm] of [["MC9100-2", "KT9100-P", 1, "3K"], ["MC9100-2", "KT9100-A", 2, "8K"], ["KT9100-A", "KT9100-C", 1, "6K"]])
  db.prepare("INSERT INTO erp_kit_receita (kit_ref,componente_ref,quantidade,tamanho) VALUES (?,?,?,?)").run(k, c, q, tm);
const cad = await t.carregarCores(env);
igual(cad.de("MC9100-2").map((c) => c.nome), ["AZUL", "VERDE ESCURO"], "kit: entra a cor que só as peças têm e sai a que falta numa peça");
igual(cad.codigo("MC9100-2", "verde escuro"), 14, "código da cor do kit vem das peças");
igual(cad.codigo("MC9100-2", "CINZA"), null, "cor só no código pai não vale");
igual(cad.de("KT9100-A").map((c) => c.numero), [1, 14, 18], "almofada segue a composição (a cor é a da capa)");

prod("KT9200-C", "CAPA NUMERO", "INSUMOS KITS", cores(["BRANCO", 182]), tam(["6K", "50X50"]));
prod("9200A", "ALMOFADA NUMERO", "SOFT", cores(["BRANCO", 24]), tam(["6K", "50X50"]));
db.prepare("INSERT INTO erp_kit_receita (kit_ref,componente_ref,quantidade,tamanho) VALUES (?,?,?,?)").run("9200A", "KT9200-C", 1, "6K");
igual((await t.carregarCores(env)).codigo("9200A", "BRANCO"), 24, "almofada mantém o código de cor dela, mesmo diferente do da capa");

console.log(falhas ? `\n${falhas} FALHA(S)` : "\nTudo certo.");
process.exit(falhas ? 1 : 0);
