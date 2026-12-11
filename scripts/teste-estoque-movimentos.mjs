// Estoque nunca movimenta duas vezes: clique duplo, reenvio, duas pessoas, e o próprio banco.  Rodar: node scripts/teste-estoque-movimentos.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const dir = resolve(".wrangler/bundle-estoque");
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
  _all: () => (le(sql) ? { results: db.prepare(sql).all(...args) } : ({ results: [], meta: { changes: Number(db.prepare(sql).run(...args).changes) } })),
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
// compila também as funções internas de baixa por pedido
buildSync({ entryPoints: ["src/estoque-baixa.ts"], bundle: true, format: "esm", platform: "node", outfile: join(dir, "baixa.mjs"), logLevel: "error" });
const { baixarPorPedido, estornarPedido } = await import(pathToFileURL(join(dir, "baixa.mjs")).href);
const outro = usuario("outro", { admin: 1 });
const val = (sql) => Object.values(db.prepare(sql).get())[0];
// "X-Operacao" é a chave que a tela manda
const mov = async (url, corpo, { op, confirmar, quem = "chefe" } = {}) => {
  const r = await app.fetch(new Request("http://t/api" + url, { method: "POST", headers: { authorization: "Bearer t-" + quem, "content-type": "application/json", ...(op ? { "X-Operacao": op } : {}), ...(confirmar ? { "X-Confirmar-Repetida": "1" } : {}) }, body: JSON.stringify(corpo) }), env, { waitUntil() {}, passThroughOnException() {} });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { s: r.status, j };
};
db.exec(`INSERT INTO materiais (id,categoria,nome,saldo) VALUES ('m1','x','Fita',100);
  INSERT INTO cores (nome,saldo) VALUES ('Areia',50);
  INSERT INTO insumos (id,nome,estoque) VALUES ('i1','Zíper',100);
  INSERT INTO produtos (id,nome,estoque) VALUES ('p1','Manta',10);
  INSERT INTO produto_insumos (id,produto_id,insumo_id,nome,qtd_por_unidade) VALUES ('f1','p1','i1','Zíper',2);
  INSERT INTO ordens_compra (id,numero,criado_em,status) VALUES ('o1','OC-1',datetime('now'),'aprovada');
  INSERT INTO ordem_compra_itens (id,ordem_id,material_id,nome,qtd) VALUES ('oi1','o1','m1','Fita',10);`);

async function cenario(nome, url, corpo, outroCorpo, saldo, passo) {
  const ini = val(saldo);
  const [a, b] = await Promise.all([mov(url, corpo, { op: nome }), mov(url, corpo, { op: nome })]);
  ok(val(saldo) === ini + passo && a.s === 200 && b.s === 200, nome + ": clique duplo movimenta uma vez", { a, b, saldo: val(saldo), ini });
  let r = await mov(url, corpo, { op: nome });
  ok(r.j.repetido && val(saldo) === ini + passo, nome + ": reenvio depois de perder a conexão não repete", r);
  r = await mov(url, corpo, { op: nome + "-2", quem: "outro" });
  ok(r.s === 409 && r.j.error === "movimento_repetido" && val(saldo) === ini + passo, nome + ": outra pessoa fazendo o mesmo é avisada", r);
  r = await mov(url, corpo, { op: nome + "-2", quem: "outro", confirmar: true });
  ok(r.s === 200 && val(saldo) === ini + 2 * passo, nome + ": confirmada, movimenta", r);
  r = await mov(url, outroCorpo, { op: nome + "-3" });
  ok(r.s === 200 && val(saldo) !== ini + 2 * passo, nome + ": movimentação diferente do mesmo item segue normal", r);
}
await cenario("etiquetas", "/etiquetas/entrada", { produto: "Manta", itens: [{ tamanho: "U", cor: "Areia", quantidade: 5 }] }, { produto: "Manta", itens: [{ tamanho: "U", cor: "Areia", quantidade: 3 }] }, "SELECT COALESCE(SUM(saldo),0) FROM etiqueta_estoque", 5);
await cenario("produto", "/produtos/p1/mov", { tipo: "entrada", qtd: 4 }, { tipo: "saida", qtd: 1 }, "SELECT estoque FROM produtos WHERE id='p1'", 4);
await cenario("entrada-pedido", "/produtos/entrada-pedido", { pedido_id: "x1", itens: [{ produto_id: "p1", qtd: 2 }] }, { pedido_id: "x2", itens: [{ produto_id: "p1", qtd: 2 }] }, "SELECT estoque FROM produtos WHERE id='p1'", 2);
await cenario("insumo", "/insumos/i1/mov", { tipo: "saida", qtd: 3 }, { tipo: "saida", qtd: 1 }, "SELECT estoque FROM insumos WHERE id='i1'", -3);
await cenario("material", "/materiais/m1/mov", { tipo: "baixa", quantidade: 7 }, { tipo: "entrada", quantidade: 2 }, "SELECT saldo FROM materiais WHERE id='m1'", -7);
await cenario("fio", "/cores/Areia/mov", { tipo: "entrada", quantidade: 6 }, { tipo: "baixa", quantidade: 1 }, "SELECT saldo FROM cores WHERE nome='Areia'", 6);

// duas movimentações DIFERENTES ao mesmo tempo: nenhuma se perde
let ini = val("SELECT saldo FROM materiais WHERE id='m1'");
await Promise.all([mov("/materiais/m1/mov", { tipo: "entrada", quantidade: 11 }, { op: "s1" }), mov("/materiais/m1/mov", { tipo: "entrada", quantidade: 13 }, { op: "s2", quem: "outro" })]);
ok(val("SELECT saldo FROM materiais WHERE id='m1'") === ini + 24, "duas entradas diferentes ao mesmo tempo somam as duas", val("SELECT saldo FROM materiais WHERE id='m1'") - ini);

// receber ordem de compra
ini = val("SELECT saldo FROM materiais WHERE id='m1'");
await Promise.all([mov("/compras/ordens/o1/receber", { itens: [{ id: "oi1", qtd: 4 }] }, { op: "oc-a" }), mov("/compras/ordens/o1/receber", { itens: [{ id: "oi1", qtd: 4 }] }, { op: "oc-b", quem: "outro", confirmar: true })]);
ok(val("SELECT saldo FROM materiais WHERE id='m1'") === ini + 4 && val("SELECT recebido FROM ordem_compra_itens WHERE id='oi1'") === 4, "duas pessoas recebendo a mesma ordem: entra uma vez", val("SELECT saldo FROM materiais WHERE id='m1'") - ini);
let r = await mov("/compras/ordens/o1/receber", { itens: [{ id: "oi1", qtd: 6 }] }, { op: "oc-c" });
ok(r.s === 200 && val("SELECT saldo FROM materiais WHERE id='m1'") === ini + 10 && r.j.ordem, "recebimento parcial seguinte funciona", r.s);

// baixar insumos de uma entrada
const movId = val("SELECT id FROM produto_mov WHERE tipo='entrada' LIMIT 1");
ini = val("SELECT estoque FROM insumos WHERE id='i1'");
const q = val("SELECT qtd FROM produto_mov WHERE tipo='entrada' LIMIT 1");
await Promise.all([mov(`/produtos/mov/${movId}/baixar-insumos`, {}, { op: "bi-a" }), mov(`/produtos/mov/${movId}/baixar-insumos`, {}, { op: "bi-b", quem: "outro" })]);
ok(val("SELECT estoque FROM insumos WHERE id='i1'") === ini - 2 * q, "insumos da entrada saem uma vez só", ini - val("SELECT estoque FROM insumos WHERE id='i1'"));

// baixa de estoque manual (vira pedido no Syntech)
db.exec("INSERT INTO erp_estoque (chave,ref,cor,tamanho,saldo) VALUES ('k','R1','areia','U',10)");
const bx = { ref: "R1", cor: "areia", tamanho: "U", qtd: 6, motivo: "perda" };
await Promise.all([mov("/integracao/estoque-baixa", bx, { op: "bx" }), mov("/integracao/estoque-baixa", bx, { op: "bx" })]);
ok(val("SELECT COUNT(*) FROM pedidos WHERE canal='baixa'") === 1, "baixa de estoque: clique duplo cria uma", val("SELECT COUNT(*) FROM pedidos WHERE canal='baixa'"));
r = await mov("/integracao/estoque-baixa", bx, { op: "bx" });
ok(r.j.repetido, "reenvio de baixa que já esgotou o saldo responde que já foi feita", r);

// pelo próprio banco: baixa e estorno por pedido
ini = val("SELECT saldo FROM materiais WHERE id='m1'");
const consumo = [{ fonte: "material", material_id: "m1", quantidade: 5 }];
await Promise.all([baixarPorPedido(env, "ped1", consumo), baixarPorPedido(env, "ped1", consumo)]);
ok(val("SELECT saldo FROM materiais WHERE id='m1'") === ini - 5, "duas aprovações ao mesmo tempo baixam uma vez", ini - val("SELECT saldo FROM materiais WHERE id='m1'"));
await Promise.all([estornarPedido(env, "ped1"), estornarPedido(env, "ped1")]);
ok(val("SELECT saldo FROM materiais WHERE id='m1'") === ini, "dois estornos ao mesmo tempo devolvem uma vez", val("SELECT saldo FROM materiais WHERE id='m1'") - ini);
await baixarPorPedido(env, "ped1", consumo);
ok(val("SELECT saldo FROM materiais WHERE id='m1'") === ini - 5, "depois do estorno a baixa pode ser refeita");

// ajuste manual: só com a permissão, sempre com motivo, e fica no histórico
const comum = usuario("comum", { paginas: ["estoque", "produtos", "cadastros"] });
db.exec("INSERT INTO etiqueta_estoque (produto,tamanho,cor,saldo) VALUES ('Capa','U','Areia',5)");
const ajustes = [
  ["material", "/materiais/m1/mov", { tipo: "ajuste", quantidade: 40 }, "motivo"],
  ["fio", "/cores/Areia/mov", { tipo: "ajuste", quantidade: 40 }, "motivo"],
  ["produto", "/produtos/p1/mov", { tipo: "entrada", origem: "ajuste", qtd: 1 }, "observacao"],
  ["insumo", "/insumos/i1/mov", { tipo: "entrada", origem: "ajuste", qtd: 1 }, "observacao"],
  ["etiquetas", "/etiquetas/ajuste", { produto: "Capa", tamanho: "U", cor: "Areia", saldo: 9 }, "motivo"],
];
for (const [nome, url, corpo, campo] of ajustes) {
  let a = await mov(url, corpo, { op: "aj-" + nome });
  ok(a.s === 400 && a.j.error === "motivo_obrigatorio", nome + ": ajuste sem motivo é recusado", a);
  a = await comum("POST", url, { ...corpo, [campo]: "Contagem" });
  ok(a.s === 403, nome + ": ajuste sem a permissão é recusado", a);
  a = await mov(url, { ...corpo, [campo]: "Contagem" }, { op: "aj2-" + nome });
  ok(a.s === 200, nome + ": ajuste com motivo funciona", a);
}
ok(val("SELECT quantidade FROM material_mov WHERE fonte='etiqueta'") === 4, "ajuste de etiquetas fica no histórico");

console.log(falhas ? falhas + " FALHA(S)" : "Tudo certo.");
process.exit(falhas ? 1 : 0);
