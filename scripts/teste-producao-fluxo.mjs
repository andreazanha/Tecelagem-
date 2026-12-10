// Falhas da auditoria por setor que não podem voltar (rotas reais, banco SQLite em memória, dados inventados):
// Parte 1 + Parte 2 saem juntas da Revisão; defeito volta à costureira; quem separa consegue bipar.
//   node scripts/teste-producao-fluxo.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const dir = resolve("node_modules/.teste-producao");
mkdirSync(dir, { recursive: true });
const out = join(dir, "app.mjs");
buildSync({
  stdin: { contents: `import { Hono } from "hono"; import { producao } from "./src/routes/producao"; import { pedidos } from "./src/routes/pedidos"; import { expedicao } from "./src/routes/expedicao";
    export const app = new Hono(); app.route("/producao", producao); app.route("/pedidos", pedidos); app.route("/expedicao", expedicao);`, resolveDir: process.cwd(), loader: "ts" },
  bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", external: ["cloudflare:*"],
});
const { app } = await import(pathToFileURL(out).href);
const db = new DatabaseSync(":memory:");
for (const f of readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(join("migrations", f), "utf8"));
const norm = (a) => a.map((x) => (x === undefined ? null : typeof x === "boolean" ? Number(x) : x));
const stmt = (sql, args = []) => {
  const exec = () => (/^\s*(select|with)/i.test(sql) || /\breturning\b/i.test(sql) ? { results: db.prepare(sql).all(...args), meta: { changes: 0 } } : { results: [], meta: { changes: Number(db.prepare(sql).run(...args).changes) } });
  return { bind: (...a) => stmt(sql, norm(a)), first: async () => db.prepare(sql).get(...args) ?? null, all: async () => ({ results: db.prepare(sql).all(...args) }), run: async () => exec(), _exec: exec };
};
const env = { DB: { prepare: (s) => stmt(s), batch: async (l) => { db.exec("BEGIN"); try { const r = l.map((s) => s._exec()); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } } } };

const usuario = (id, admin, paginas) => {
  db.prepare("INSERT INTO usuarios (id,nome,usuario,senha,admin,paginas,perm_configurado) VALUES (?,?,?,'x',?,?,1)").run(id, id, id, admin, JSON.stringify(paginas));
  db.prepare("INSERT INTO sessoes (token,usuario_id,expira_em) VALUES (?,?,datetime('now','+1 day'))").run("t_" + id, id);
};
usuario("chefe", 1, []);
usuario("separador", 0, ["estoque"]);
usuario("costureira", 0, ["costura"]);
usuario("transportador", 0, ["transporte"]);
const chamar = async (quem, metodo, url, corpo) => {
  const r = await app.request(url, { method: metodo, headers: { authorization: "Bearer t_" + quem, "content-type": "application/json" }, body: corpo ? JSON.stringify(corpo) : undefined }, env, { waitUntil() {}, passThroughOnException() {} });
  const t = await r.text(); try { return { s: r.status, j: JSON.parse(t) }; } catch { return { s: r.status, j: t }; }
};
let falhas = 0;
const ok = (c, nome, extra) => { if (!c) { falhas++; console.log("FALHA - " + nome + (extra ? "  → " + JSON.stringify(extra) : "")); } else console.log("OK    - " + nome); };

db.prepare("INSERT INTO pedidos (id,tipo,numero_erp,cliente_nome,status) VALUES ('p1','pedido','T1','Cliente Teste','novo')").run();
for (const parte of ["parte-1", "parte-2"]) db.prepare("INSERT INTO producao (pedido_id,parte,setor,status,pecas,operador) VALUES ('p1',?,'revisao','fazendo',2,'Rev')").run(parte);
const mover = (parte, corpo) => chamar("chefe", "POST", "/producao/p1/" + parte, corpo);
const cartao = (parte) => db.prepare("SELECT setor,status,operador FROM producao WHERE pedido_id='p1' AND parte=?").get(parte);

ok((await mover("parte-1", { setor: "expedicao", status: "aguardando" })).s === 409, "uma parte sozinha não conclui o pedido");
for (const p of ["parte-1", "parte-2"]) ok((await mover(p, { status: "pronto" })).s === 200, "marca como revisada: " + p);
for (const p of ["parte-1", "parte-2"]) ok((await mover(p, { setor: "expedicao", status: "aguardando" })).s === 200, "com as duas revisadas, segue: " + p);

db.prepare("UPDATE producao SET setor='revisao', status='fazendo' WHERE pedido_id='p1'").run();
ok((await mover("parte-1", { setor: "costura", status: "defeito", operador: "Nice" })).s === 200, "defeito devolve à costura");
ok(cartao("parte-1").setor === "costura" && cartao("parte-1").operador === "Nice", "fica com a costureira que fez", cartao("parte-1"));

const fonte = (a) => readFileSync("web/src/components/" + a, "utf8");
ok(!/onAcao\(\[c\], "defeito"\)|agir\("defeito"\)/.test(fonte("RevisaoNova.tsx")), "o botão Defeito da Revisão devolve a peça (não só marca)");
ok(fonte("CosturaNova.tsx").includes('c.status === "defeito"'), "a Costura mostra o que voltou com defeito");
ok(fonte("RevisaoNova.tsx").includes('c.status === "pronto"'), "a parte já revisada continua visível na Revisão");

db.prepare("INSERT INTO pedido_itens (id,pedido_id,produto,ref,cor_grade,tamanho,qtd) VALUES ('i1','p1','CAPA TESTE','ED9999-C','AREIA','45X45',1)").run();
const conf = await chamar("separador", "GET", "/pedidos/p1/conferencia?fase=separacao");
ok(conf.s === 200 && conf.j.pecas.length === 1, "quem tem a Separação abre a conferência", conf);
const bip = await chamar("separador", "POST", "/pedidos/p1/conferencia-bipar", { codigo: conf.j.pecas?.[0]?.codigo, fase: "separacao" });
ok(bip.s === 200 && bip.j.status === "ok", "e consegue bipar", bip);
const dois = await chamar("separador", "POST", "/pedidos/p1/conferencia-bipar", { codigo: conf.j.pecas?.[0]?.codigo, fase: "separacao" });
ok(dois.j.status === "ja_bipada", "a mesma peça não conta duas vezes", dois);
ok((await chamar("separador", "GET", "/pedidos/p1/conferencia?fase=expedicao")).s === 403, "a Separação não ganha a Expedição");
ok((await chamar("costureira", "GET", "/pedidos/p1/conferencia?fase=separacao")).s === 403, "quem não tem a Separação continua recusado");

db.prepare("INSERT INTO pedidos (id,tipo,numero_erp,cliente_nome,status) VALUES ('p2','pedido','C2','Cliente Teste','novo')").run();
db.prepare("INSERT INTO pedido_itens (id,pedido_id,produto,ref,cor_grade,tamanho,qtd) VALUES ('i2','p2','CAPA TESTE','ED9999-C','AREIA','45X45',1)").run();
db.prepare("INSERT OR REPLACE INTO config (chave,valor) VALUES ('separacao_exige_etiqueta','1'),('separacao_exige_bipagem','0')").run();
const atalho = await chamar("chefe", "POST", "/pedidos/p2/conferencia-liberar-sem-bipar", {});
ok(atalho.s === 409, "com etiqueta exigida, não existe separar sem bipar", atalho);
ok(db.prepare("SELECT COUNT(*) n FROM peca_codigo WHERE pedido_id='p2' AND separado_em IS NOT NULL").get().n === 0, "nada foi marcado como separado");

db.prepare("INSERT OR REPLACE INTO expedicao (pedido_id,fase,status) VALUES ('p1','transporte','aguardando')").run();
const envia = await chamar("transportador", "POST", "/expedicao/p1", { status: "enviado", transportadora: "teste" });
ok(envia.s === 200, "quem tem só o Transporte escolhe a transportadora", envia);
ok((await chamar("transportador", "POST", "/expedicao/p1", { status: "aguardando", transportadora: null })).s === 200, "e devolve para aguardando");
ok((await chamar("transportador", "POST", "/expedicao/p1", { fase: "fiscal" })).s === 403, "mas não muda a fase do pedido");
db.prepare("UPDATE expedicao SET fase='expedicao' WHERE pedido_id='p1'").run();
ok((await chamar("transportador", "POST", "/expedicao/p1", { status: "enviado" })).s === 403, "nem mexe no que ainda está na Expedição");

console.log(falhas ? `\n${falhas} FALHA(S)` : "\nTudo certo.");
process.exit(falhas ? 1 : 0);
