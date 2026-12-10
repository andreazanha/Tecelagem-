// Pedidos de ponta a ponta (rotas reais, banco em memória com todas as migrações, dados inventados).  Rodar: node scripts/teste-pedidos.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const dir = resolve("node_modules/.teste-pedidos");
mkdirSync(dir, { recursive: true });
const out = join(dir, "app.mjs");
buildSync({
  stdin: {
    contents: `import { Hono } from "hono"; import { integracao } from "./src/routes/integracao"; import { pedidos } from "./src/routes/pedidos";
      import { comercial } from "./src/routes/comercial"; import { relatorios } from "./src/routes/relatorios"; import { clientes } from "./src/routes/clientes";
      export const app = new Hono(); app.route("/integracao", integracao); app.route("/pedidos", pedidos); app.route("/comercial", comercial); app.route("/relatorios", relatorios); app.route("/clientes", clientes);`,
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
  _all: () => (le(sql) ? { results: db.prepare(sql).all(...args) } : (db.prepare(sql).run(...args), { results: [] })),
});
const env = { DB: { prepare: (sql) => stmt(sql), batch: async (l) => { db.exec("BEGIN"); try { const r = l.map((s) => s._all()); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } } } };

db.prepare("INSERT INTO usuarios (id,nome,usuario,senha,admin,paginas,perm_configurado) VALUES ('fun','Funcionário','func_p','x',0,'[\"pedidos\"]',1)").run();
db.prepare("INSERT INTO usuarios (id,nome,usuario,senha,admin) VALUES ('adm','Chefe','chefe_p','x',1)").run();
for (const [t, u] of [["ta", "adm"], ["tf", "fun"]]) db.prepare("INSERT INTO sessoes (token,usuario_id,expira_em) VALUES (?,?,datetime('now','+1 day'))").run(t, u);

let falhas = 0;
const ok = (cond, nome, extra) => { if (!cond) { falhas++; console.log("FALHA - " + nome + (extra !== undefined ? "  → " + JSON.stringify(extra) : "")); } else console.log("OK    - " + nome); };
const chamar = async (token, metodo, url, corpo) => {
  const r = await app.request(url, { method: metodo, headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: corpo ? JSON.stringify(corpo) : undefined }, env, { waitUntil() {}, passThroughOnException() {} });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { s: r.status, j };
};
const adm = (m, u, b) => chamar("ta", m, u, b), fun = (m, u, b) => chamar("tf", m, u, b);

db.exec("DELETE FROM pedido_itens; DELETE FROM pedidos"); // tira os pedidos de exemplo que vêm nas migrações
// Um pedido do catálogo (1000), a cópia dele na conferência, um carrinho, um cancelado e um pedido digitado no Syntech (50).
const ped = (id, extra) => { const o = { id, cliente_nome: "Loja X", vendedor: "Ana", status: "novo", data_pedido: "2026-12-05", tipo: "pedido", ...extra }; const k = Object.keys(o); db.prepare(`INSERT INTO pedidos (${k}) VALUES (${k.map(() => "?")})`).run(...norm(Object.values(o))); };
const item = (pid, qtd, valor, extra = {}) => { const o = { id: crypto.randomUUID(), pedido_id: pid, produto: "MANTA A", cor_grade: "Areia", tamanho: "UN", qtd, valor_unit: valor, parte: "unico", ...extra }; const k = Object.keys(o); db.prepare(`INSERT INTO pedido_itens (${k}) VALUES (${k.map(() => "?")})`).run(...norm(Object.values(o))); };
ped("loja", { canal: "loja_b2b", erp_sync_status: "producao", producao_numero: "L1", status: "aguardando_aprovacao" }); item("loja", 10, 100);
ped("copia", { numero_erp: "L1", erp_integracao: 1, status: "aguardando_aprovacao" }); item("copia", 10, 100);
ped("carrinho", { canal: "loja_b2b", erp_sync_status: "rascunho" }); item("carrinho", 10, 100);
ped("cancel", { canal: "loja_b2b", erp_sync_status: "cancelado" }); item("cancel", 10, 100);
ped("direto", { numero_erp: "777", erp_integracao: 1, status: "aguardando_aprovacao" }); item("direto", 1, 50, { cod_cor: 7, erp_tamanho: "UN" });

console.log("\n== Pedido digitado direto no Syntech aparece, e só ele é marcado como tal");
const pend = (await fun("GET", "/integracao/pendentes")).j;
ok(pend.find?.((x) => x.id === "direto")?.sem_catalogo === 1, "o digitado no Syntech vem marcado", pend);
ok(pend.find?.((x) => x.id === "copia")?.sem_catalogo === 0, "a cópia do catálogo não vem marcada");

console.log("\n== Quem tem a tela Pedidos vê a Central (mas não libera envio)");
const l = await fun("GET", "/integracao/loja-pedidos");
ok(l.s === 200 && l.j.pedidos.some((p) => p.id === "loja"), "lista aparece", l);
ok((await fun("GET", "/integracao/loja-pedidos/loja")).s === 200, "abre os itens");
ok((await fun("POST", "/integracao/loja-pedidos/loja/liberar")).s === 403, "liberar envio continua recusado");

console.log("\n== Relatórios contam cada venda uma vez só (1000 do catálogo + 50 do Syntech)");
const v = (await adm("GET", "/comercial/vendas")).j.totais;
ok(v?.valor === 1050 && v?.pedidos === 2, "Comercial: R$ 1.050 em 2 pedidos", v);
const rv = (await adm("GET", "/relatorios/vendas")).j.resumo;
ok(rv?.valor === 1050 && rv?.pedidos === 2, "Relatório de vendas: R$ 1.050 em 2 pedidos", rv);
const det = (await adm("GET", "/comercial/vendas/detalhe?vendedor=Ana")).j;
ok(det.pedidos?.length === 2, "detalhe do representante: 2 pedidos", det);

console.log("\n== Editar o pedido não apaga os códigos do Syntech");
const e = await adm("PUT", "/pedidos/direto", { cliente_nome: "Loja X", data_pedido: "2026-12-05", itens: [{ produto: "MANTA A", cor_grade: "Areia", tamanho: "UN", qtd: 3, valor_unit: 50 }] });
ok(e.s === 200, "salva", e);
const it = db.prepare("SELECT cod_cor, erp_tamanho, qtd FROM pedido_itens WHERE pedido_id='direto'").get();
ok(it.qtd === 3 && it.cod_cor === 7 && it.erp_tamanho === "UN", "quantidade muda, códigos ficam", it);
await adm("PUT", "/pedidos/direto", { cliente_nome: "Loja X", itens: [{ produto: "MANTA A", cor_grade: "Marrom", tamanho: "UN", qtd: 1 }] });
ok(db.prepare("SELECT cod_cor FROM pedido_itens WHERE pedido_id='direto'").get().cod_cor === null, "trocou a cor: não leva o código da cor antiga");

console.log("\n== Aprovar cliente da loja só para quem for marcado");
ok((await fun("GET", "/clientes/pendentes-loja")).s === 403, "sem a permissão, recusa");
db.prepare("INSERT INTO usuario_permissoes (usuario_id,permissao) VALUES ('fun','clientes.aprovar')").run();
ok((await fun("GET", "/clientes/pendentes-loja")).s !== 403, "com a permissão, entra");

console.log(falhas ? `\n${falhas} FALHA(S)` : "\nTudo certo.");
process.exit(falhas ? 1 : 0);
