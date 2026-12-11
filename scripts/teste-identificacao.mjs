// Regra única de identificação (src/identificacao.ts) e o código real gravado em cada peça de kit.
// Banco SQLite em memória, com TODAS as migrações e a rota real de conferência. Não toca em dado real.
//   node scripts/teste-identificacao.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const dir = resolve(".wrangler/bundle-ident");
mkdirSync(dir, { recursive: true });
const out = join(dir, "app.mjs");
buildSync({
  stdin: {
    contents: `import { Hono } from "hono"; import { pedidos } from "./src/routes/pedidos"; export const app = new Hono().route("/pedidos", pedidos);
      export * as ident from "./src/identificacao"; export { casadorDeCodigos } from "./web/src/etiquetaCodigos"; export { juntarCapaAlmofadaBlocos } from "./src/classificar"; export { marcarPecasDosKits } from "./src/pecas-kit";`,
    resolveDir: process.cwd(), loader: "ts",
  },
  bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", external: ["cloudflare:*"],
});
const { app, ident, casadorDeCodigos, juntarCapaAlmofadaBlocos, marcarPecasDosKits } = await import(pathToFileURL(out).href);

let falhas = 0, feitos = 0;
const ok = (cond, nome, extra) => { feitos++; if (!cond) { falhas++; console.log("FALHA - " + nome + (extra !== undefined ? "  → " + JSON.stringify(extra) : "")); } else console.log("OK    - " + nome); };

// ── a regra
for (const [ref, esperado] of [["KT1088-P", "kit"], ["PE1001A", "pe"], ["ED1064-P", "ed"], ["CL1090-C", "cl"], ["1088P", "encomenda"], ["1012A", "encomenda"],
  ["KC1088-2", "kit_pai"], ["KA1088-1", "kit_pai"], ["QC1088-2", "kit_pai"], ["MA1076-2", "kit_pai"], ["ED1092-KC01", "kit_pai"], ["OT1012", "legado"], ["1012", "legado"], ["XYZ 1", "desconhecido"]])
  ok(ident.classe(ref) === esperado, `classe de ${ref} = ${esperado}`, ident.classe(ref));
ok(ident.codigoVisivel("KC1088-2") === "" && ident.codigoVisivel("kt1088-p") === "KT1088-P", "o código pai do kit nunca sai como texto");
ok(ident.codigoDaPeca({ ref: "KA1", grupo: 1, componente_ref: "KT1-P" }) === "KT1-P", "peça de kit usa o código dela");
ok(ident.codigoDaPeca({ ref: "KT1078", grupo: 1 }) === "", "peça de kit sem componente não usa o código do kit");
ok(ident.codigoDaPeca({ ref: "1012C", grupo: null }) === "1012C", "avulsa usa o próprio código");
ok(ident.nomeDaPeca("KORA", "Peseira", "KT1-P") === "PESEIRA KORA" && ident.nomeDaPeca("ALMOFADA KORA", "Almofada") === "ALMOFADA KORA", "nome da peça vem do cadastro dela");
ok(ident.linhaDaPeca({ codigo: "KT1088-P", nome: "Peseira Kora", medida: "70X250" }) === "KT1088-P | PESEIRA KORA | 70×250", "linha: código | nome | medida");

// ── tipo pela letra do código, nunca pela largura
for (const [ref, tipo] of [["KT1-P", "Peseira"], ["1090M", "Manta"], ["KT1-C", "Capa"], ["1078A", "Almofada"], ["OT1012", ""], ["KC1-1", ""]])
  ok(ident.tipoDoCodigo(ref) === tipo, `tipo do código ${ref} = ${tipo || "(sem)"}`, ident.tipoDoCodigo(ref));
ok(ident.tipoDaPeca("KT1093-P", "CELINE").tipo === "Peseira" && !ident.tipoDaPeca("KT1093-P", "CELINE").aviso, "código P é peseira em qualquer medida");
ok(ident.tipoDaPeca("ED1107-P", "MANTA LUMI").tipo === "Peseira" && /cadastro diz Manta/.test(ident.tipoDaPeca("ED1107-P", "MANTA LUMI").aviso), "código P com nome Manta: sinaliza");
ok(!ident.tipoDaPeca("KT1093-P", "BALLS", "KIT BALLS MANTA + 50X50").aviso, "kit Manta com peça P: é peseira, sem aviso (vale o código)");
ok(ident.tipoDaPeca("OT1012", "BALLS").tipo === "" && /não identificado/.test(ident.tipoDaPeca("OT1012", "BALLS").aviso), "sem letra nem nome: não inventa");

const [jb] = juntarCapaAlmofadaBlocos([{ sizes: [{ tipo: "Almofada", tamanho: "55X35", qtd: 4, valorUnit: 10, cod: "1078A" }, { tipo: "Capa", tamanho: "55X35", qtd: 2, valorUnit: 7, cod: "1078C" }] }]);
ok(jb.sizes[0].qtd === 6 && jb.sizes[0].valorUnit === 9 && jb.sizes[0].cod === "1078A ×4 · 1078C ×2", "capa e almofada juntas: quantidade por código e valor médio correto", jb.sizes[0]);

// ── no banco
const db = new DatabaseSync(":memory:");
for (const f of readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(join("migrations", f), "utf8"));
const norm = (a) => a.map((x) => (x === undefined ? null : typeof x === "boolean" ? Number(x) : x));
const stmt = (sql, args = []) => ({
  bind: (...a) => stmt(sql, norm(a)),
  first: async () => db.prepare(sql).get(...args) ?? null,
  all: async () => ({ results: db.prepare(sql).all(...args) }),
  run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  _all: () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
});
const env = { DB: { prepare: (sql) => stmt(sql), batch: async (l) => { db.exec("BEGIN"); try { const r = l.map((s) => s._all()); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } } } };
db.prepare("INSERT INTO usuarios (id,nome,usuario,senha,admin) VALUES ('u1','Teste','teste_id','x',1)").run();
db.prepare("INSERT INTO sessoes (token,usuario_id,expira_em) VALUES ('tk','u1',datetime('now','+1 day'))").run();
const prod = db.prepare("INSERT OR REPLACE INTO erp_produtos (ref,nome,tamanhos) VALUES (?,?,?)");
prod.run("KT1-P", "KORA", JSON.stringify([{ tamanho: "2K", medida: "70X250" }]));
prod.run("KT1-A", "ALMOFADA KORA", JSON.stringify([{ tamanho: "7K", medida: "55X35" }]));
const rec = db.prepare("INSERT OR REPLACE INTO erp_kit_receita (kit_ref,componente_ref,quantidade,tamanho) VALUES (?,?,?,?)");
rec.run("KA1", "KT1-P", 1, "2K"); rec.run("KA1", "KT1-A", 2, "7K");
db.prepare("INSERT INTO pedidos (id,numero_erp,cliente_nome,status,tipo) VALUES ('p1','T001','Cliente Teste','novo','venda')").run();
const item = db.prepare("INSERT INTO pedido_itens (id,pedido_id,produto,ref,cor_grade,tamanho,qtd,parte,kit) VALUES (?,'p1',?,?,?,?,?,'unico',?)");
item.run("i1", "KIT KORA KING + 55X35", "KA1", "AREIA", "70X250", 1, 1);
item.run("i2", "CAPA ALANA", "1012C", "BROW", "45X45", 1, 0);
item.run("i3", "KIT PIPOCA +50X50", "KC1077-2", "PRATA", "70X220", 1, 1); // kit sem composição
db.prepare("INSERT INTO expedicao (pedido_id,fase,status) VALUES ('p1','expedicao','aguardando')").run();
const chamar = async (metodo, url, corpo) => (await app.request(url, { method: metodo, headers: { authorization: "Bearer tk", "content-type": "application/json" }, body: corpo ? JSON.stringify(corpo) : undefined }, env, { waitUntil() {}, passThroughOnException() {} })).json();

prod.run("KA1", "KIT KORA MANTA +50X50", "[]");
const docs = [{ ref: "KA1", sizes: [{ tipo: "", tamanho: "70X250" }] }, { ref: "KC1077-2", sizes: [{ tipo: "", tamanho: "70X220" }] }, { ref: "1012C", sizes: [{ tipo: "Capa", tamanho: "45X45", cod: "1012C" }] }];
await marcarPecasDosKits(env, docs);
ok(docs[0].sizes[0].cod === "KT1-A ×2 · KT1-P", "documento do pedido: kit mostra o código de cada peça", docs[0].sizes[0].cod);
ok(!docs[1].sizes[0].cod && docs[2].sizes[0].cod === "1012C", "kit sem composição não inventa código; avulso fica como está", docs.map((d) => d.sizes[0].cod));
const c = await chamar("GET", "/pedidos/p1/conferencia?fase=expedicao");
ok(!(c.pecas.find((p) => p.componente_ref === "KT1-P")?.conferir), "conferência não sinaliza peça P em kit chamado Manta");
const doKit = c.pecas.filter((p) => p.ref === "KA1");
ok(doKit.map((p) => p.codigo_produto).sort().join() === "KT1-A,KT1-A,KT1-P", "cada peça do kit leva o código dela", doKit.map((p) => p.codigo_produto));
ok(doKit.find((p) => p.codigo_produto === "KT1-P")?.nome_peca === "PESEIRA KORA", "nome da peça principal com o tipo");
ok(db.prepare("SELECT COUNT(*) n FROM peca_codigo WHERE componente_ref IS NOT NULL").get().n === 3, "código do componente fotografado na peça");
ok(c.pecas.find((p) => p.ref === "1012C")?.codigo_produto === "1012C", "avulsa mantém o código");
const semComp = c.pecas.filter((p) => p.ref === "KC1077-2");
ok(semComp.length === 1 && semComp[0].tipo === "Kit sem composição", "kit sem composição: um item por kit, nenhuma peça deduzida pelo nome", semComp.map((p) => [p.tipo, p.tamanho]));
ok(semComp.length > 0 && semComp.every((p) => p.sem_composicao && !p.codigo_produto), "kit sem composição: sinalizado e sem código de peça", semComp.map((p) => [p.sem_composicao, p.codigo_produto]));
ok(!c.pecas.some((p) => /^(KA|KC)/.test(p.codigo_produto || "")), "nenhum código pai como código de peça");

const um = doKit.find((p) => p.codigo_produto === "KT1-P");
let r = await chamar("POST", "/pedidos/p1/conferencia-bipar", { codigo: "KT1-P", fase: "expedicao" });
ok(r.status === "sem_codigo_unico", "o código do produto sozinho não conta (a mesma etiqueta serviria várias vezes)", r.status);
r = await chamar("POST", "/pedidos/p1/conferencia-bipar", { codigo: um.codigo, fase: "expedicao" });
ok(r.status === "ok" && r.peca.codigo_produto === "KT1-P" && r.peca.nome_peca === "PESEIRA KORA", "bipagem devolve a identificação real", r.peca);

// a receita some do Syntech: a peça já criada continua identificada
db.prepare("DELETE FROM erp_kit_receita").run();
const d = await chamar("GET", "/pedidos/p1/conferencia?fase=expedicao");
ok(d.pecas.find((p) => p.codigo === um.codigo)?.codigo_produto === "KT1-P", "código preservado mesmo se a composição mudar depois");

// peças antigas (sem o componente gravado) não são alteradas e não mostram o código do kit
db.prepare("UPDATE peca_codigo SET componente_ref=NULL, componente_nome=NULL").run();
const e = await chamar("GET", "/pedidos/p1/conferencia?fase=expedicao");
ok(e.pecas.map((p) => p.codigo).join() === c.pecas.map((p) => p.codigo).join(), "códigos de bipagem antigos continuam os mesmos");
ok(e.pecas.filter((p) => p.grupo != null).every((p) => !p.codigo_produto), "peça antiga de kit não ganha o código do kit no lugar");

// etiquetas: o casador leva a identificação junto
const k = casadorDeCodigos(c.pecas).kits({ ref: "KA1", cor: "AREIA", tamanho: "70X250", qtd: 1 });
ok(k.length === 1 && k[0].every((p) => p.codigo_produto?.startsWith("KT1-")), "etiqueta recebe o código real de cada peça", k);

console.log(`\n${feitos - falhas}/${feitos} verificações passaram`);
if (falhas) process.exit(1);
console.log("TUDO CERTO");
