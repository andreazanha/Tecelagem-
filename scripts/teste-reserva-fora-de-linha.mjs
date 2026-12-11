// Reserva de estoque: última unidade, Syntech (envio, faturamento, cancelamento, leitura do saldo) e kits.
// Banco em memória, rotas reais, sem dado real.   node scripts/teste-reserva-fora-de-linha.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const dir = resolve(".wrangler/bundle-reserva");
mkdirSync(dir, { recursive: true });
const out = join(dir, "app.mjs");
buildSync({
  stdin: {
    contents: `export { loja } from "./src/routes/loja"; export { integracao } from "./src/routes/integracao"; export { producao } from "./src/routes/producao";
      export * as est from "./src/loja-estoque"; export * as regras from "./src/catalogo-regras";`,
    resolveDir: process.cwd(), loader: "ts",
  },
  bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", external: ["cloudflare:*"],
});
const { loja, integracao, producao, est, regras } = await import(pathToFileURL(out).href);

let falhas = 0, feitos = 0;
const ok = (cond, nome, extra) => { feitos++; if (!cond) { falhas++; console.log("FALHA - " + nome + (extra !== undefined ? "  → " + JSON.stringify(extra) : "")); } else console.log("ok - " + nome); };

const db = new DatabaseSync(":memory:");
for (const f of readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(join("migrations", f), "utf8"));
db.exec("PRAGMA foreign_keys=OFF");
const norm = (a) => a.map((x) => (x === undefined ? null : typeof x === "boolean" ? Number(x) : x));
const stmt = (sql, args = []) => ({
  bind: (...a) => stmt(sql, norm(a)),
  first: async () => db.prepare(sql).get(...args) ?? null,
  all: async () => ({ results: db.prepare(sql).all(...args) }),
  run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  _all: () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
});
// como no D1: o lote inteiro é uma transação, executada de uma vez
const env = { INTEGRACAO_TOKEN: "ponte", DB: { prepare: (sql) => stmt(sql), batch: async (l) => {
  db.exec("BEGIN"); try { const r = l.map((s) => s._all()); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; }
} } };
const um = (sql, ...a) => db.prepare(sql).get(...a);

// ── cadastro de teste ──
const prod = db.prepare("INSERT OR REPLACE INTO erp_produtos (ref,nome,classe,grupo,cores,tamanhos,preco_atacado) VALUES (?,?,?,?,?,?,100)");
const p = (ref, nome, grupo = "LINHA SOFT") => prod.run(ref, nome, "", grupo, JSON.stringify([{ nome: "BEGE", numero: 1 }]), JSON.stringify([{ medida: "45X45", tamanho: "1", preco: 100 }]));
p("3003C", "CAPA GAMA"); p("3003A", "ALMOFADA GAMA"); p("1001C", "CAPA ALFA");
p("KT9-C", "CAPA KIT"); p("KT9-A", "ALMOFADA KIT");
p("QC9-1", "KIT BETA QUEEN + 50X50", "PRONTA ENTREGA"); p("QA9-1", "KIT BETA QUEEN + 50X50 C/ ENCHIMENTO", "PRONTA ENTREGA");
const rec = db.prepare("INSERT INTO erp_kit_receita (kit_ref,componente_ref,quantidade,tamanho) VALUES (?,?,?,?)");
rec.run("QC9-1", "KT9-C", 2, "1"); rec.run("QA9-1", "KT9-A", 2, "1");
const saldo = (ref, q) => { db.prepare("DELETE FROM erp_estoque WHERE ref=?").run(ref); db.prepare("INSERT INTO erp_estoque (chave,ref,cor,tamanho,saldo) VALUES (?,?,'BEGE','1',?)").run(ref + "|BEGE|1", ref, q); };
db.prepare("DELETE FROM catalogo_liberado_ref").run();
db.prepare("INSERT INTO catalogo_situacao (chave,linha) VALUES ('3003','fora_de_linha')").run();
db.prepare("INSERT OR REPLACE INTO config (chave,valor) VALUES ('reservas_ativo','1')").run();
const cnpj = (n) => `1111111100010${n}`;
for (const n of [1, 2, 3]) {
  db.prepare("INSERT INTO clientes (id,nome,cnpj,codigo_erp) VALUES (?,?,?,?)").run("c" + n, "Loja " + n, cnpj(n), "9" + n);
  db.prepare("INSERT INTO loja_sessoes (token,tipo,ref,nome,via,expira_em) VALUES (?,'cliente',?,?,'codigo',datetime('now','+1 day'))").run("s" + n, cnpj(n), "Loja " + n);
}
const pedir = async (n, ref, qtd = 1) => {
  const r = await loja.request("/pedido", { method: "POST", headers: { cookie: "bt_loja=s" + n, "content-type": "application/json" },
    body: JSON.stringify({ acao: "enviar", itens: [{ cod: ref, nome: ref, medida: "45X45", corNome: "BEGE", qtd, preco: 100 }] }) }, env);
  return { s: r.status, j: await r.json().catch(() => ({})) };
};
const ponte = async (url, corpo) => { const r = await integracao.request(url, { method: "POST", headers: { "X-Integracao-Token": "ponte", "content-type": "application/json" }, body: JSON.stringify(corpo) }, env); return { s: r.status, j: await r.json().catch(() => ({})) }; };
// sem unidade livre o pedido é recusado (sem estoque, ou o fora de linha esgotado já saiu de venda)
const recusado = (r) => (r.s === 409 && r.j.erro === "sem_estoque") || (r.s === 422 && r.j.erro === "produto_indisponivel");
const livre = async (ref) => Number(um("SELECT saldo FROM erp_estoque WHERE ref=?", ref).saldo) - (await est.reservadoDe(env, ref, "BEGE", "1", ""));
const reservado = (id) => Number(um("SELECT COALESCE(SUM(qtd),0) q FROM erp_reserva WHERE pedido_id=?", id).q);
const lerEstoque = (lista) => ponte("/estoque", { fim: true, lote: "L" + Math.random(), itens: lista.map(([ref, q]) => ({ ref, produto: ref, cor: "BEGE", tamanho: "1", saldo: q })) });
const tudo = () => db.prepare("SELECT ref, saldo FROM erp_estoque").all().map((r) => [r.ref, r.saldo]);
const status = (id, st, canc) => ponte("/loja-pedidos-status", { itens: [{ id, numero_erp: um("SELECT erp_numero n FROM pedidos WHERE id=?", id).n, status: st, canc }] });
const enviarAoSyntech = (id, n) => db.prepare("UPDATE pedidos SET erp_sync_status='enviado', erp_numero=? WHERE id=?").run(n, id);

// 1) dois pedidos simultâneos pela última unidade, em produto sem KT/ED/PE
saldo("3003C", 1); saldo("1001C", 0);
const [a, b] = await Promise.all([pedir(1, "3003C"), pedir(2, "3003C")]);
const venc = [a, b].filter((x) => x.s === 201 && x.j.pedido_id), perd = [a, b].filter((x) => x.s === 409);
ok(venc.length === 1 && perd.length === 1 && perd[0].j.erro === "sem_estoque", "dois pedidos ao mesmo tempo: só um leva a última unidade", [a, b]);
const id1 = venc[0].j.pedido_id;
ok(reservado(id1) === 1 && um("SELECT COUNT(*) n FROM erp_reserva").n === 1, "fora de linha ficou reservado em erp_reserva");
ok(um("SELECT COUNT(*) n FROM pedidos WHERE canal='loja_b2b'").n === 1, "o pedido recusado não deixou resto");

// a trava sozinha (dois lotes montados antes de qualquer gravação, como numa corrida real)
saldo("3003C", 1); db.exec("DELETE FROM erp_reserva; DELETE FROM pedidos; DELETE FROM pedido_itens");
const item = [{ ref: "3003C", cor: "BEGE", tam: "1", qtd: 1, doEstoque: true }];
for (const x of ["r1", "r2"]) db.prepare("INSERT INTO pedidos (id,cliente_nome,canal,erp_sync_status,status,tipo) VALUES (?,?,'loja_b2b','pendente','novo','pedido')").run(x, x);
const l1 = await est.montarReservaAtomica(env, "r1", item), l2 = await est.montarReservaAtomica(env, "r2", item);
await env.DB.batch(l1.stmts); await env.DB.batch(l2.stmts);
ok(reservado("r1") === 1 && reservado("r2") === 0 && (await est.faltasDaReserva(env, "r2", l2.alvo)).length === 1, "trava atômica recusa o segundo mesmo montado antes");

// 2) enviado ao Syntech, aprovado e separado continuam comprometendo
db.exec("DELETE FROM erp_reserva; DELETE FROM pedidos; DELETE FROM pedido_itens");
saldo("3003C", 1);
const x = (await pedir(1, "3003C")).j.pedido_id;
enviarAoSyntech(x, 501);
ok((await livre("3003C")) === 0 && recusado(await pedir(2, "3003C")), "enviado ao Syntech: unidade segue comprometida");
const apr = await ponte("/pedido", { numero: "501", cliente: { nome: "Loja 1" }, itens: [{ codigo: "3003C", produto: "CAPA GAMA", cor: "BEGE", tamanho: "45X45", qtd: 1 }] });
ok(apr.s === 200 && apr.j.loja === true && reservado(x) === 1, "aprovação que volta do Syntech NÃO solta a reserva", apr);
await status(x, 10); await status(x, 20);
ok(reservado(x) === 1 && recusado(await pedir(2, "3003C")), "aprovado/separado e não faturado: continua reservado");
await lerEstoque(tudo());
ok(reservado(x) === 1, "leitura do estoque não solta pedido não faturado");

// 4) faturamento + leitura do saldo, sem desconto em dobro
await status(x, 30);
ok(um("SELECT erp_sync_status s FROM pedidos WHERE id=?", x).s === "faturado" && (await livre("3003C")) === 0, "faturado: segura até o estoque ser lido de novo");
await lerEstoque([...tudo().filter(([r]) => r !== "3003C"), ["3003C", 0]]);
ok(reservado(x) === 1, "leitura logo em seguida ainda segura (pode ter começado antes do faturamento)");
db.prepare("UPDATE erp_reserva SET liberar_apos=datetime('now','-6 minutes') WHERE pedido_id=?").run(x);
await lerEstoque(tudo());
ok(reservado(x) === 0 && (await livre("3003C")) === 0, "depois da leitura a reserva sai e o saldo já é o do Syntech (sem baixa dupla)");
await status(x, 30);
ok(reservado(x) === 0, "faturado repetido pela ponte não recria nada");
saldo("3003C", 2);
ok((await pedir(2, "3003C", 2)).s === 201, "com saldo novo do Syntech vende as duas unidades");

// 3) cancelamento libera na hora (no Syntech e pelo representante)
db.exec("DELETE FROM erp_reserva; DELETE FROM pedidos; DELETE FROM pedido_itens");
saldo("3003C", 1);
const y = (await pedir(1, "3003C")).j.pedido_id; enviarAoSyntech(y, 502);
await status(y, 5);
ok(reservado(y) === 0 && (await livre("3003C")) === 1, "cancelado no Syntech libera a unidade");
const z = (await pedir(2, "3003C")).j.pedido_id; enviarAoSyntech(z, 503);
await status(z, 10, "S");
ok(reservado(z) === 0, "marcado como cancelado (CANC=S) também libera");
// pedido aguardando o representante também segura
const w = (await pedir(3, "3003C")).j.pedido_id;
db.prepare("UPDATE pedidos SET erp_sync_status='conferencia' WHERE id=?").run(w);
ok((await livre("3003C")) === 0 && recusado(await pedir(1, "3003C")), "pedido aguardando o representante segura a unidade");

// 5) kits com e sem enchimento dividem as mesmas capas
db.exec("DELETE FROM erp_reserva; DELETE FROM pedidos; DELETE FROM pedido_itens");
saldo("KT9-C", 2); saldo("KT9-A", 0);
const [k1, k2] = await Promise.all([pedir(1, "QC9-1"), pedir(2, "QA9-1")]);
ok([k1, k2].filter((r) => r.s === 201).length === 1 && [k1, k2].filter((r) => r.s === 409).length === 1, "kit sem e com enchimento disputam as mesmas 2 capas", [k1, k2]);
ok(um("SELECT group_concat(DISTINCT ref) r, SUM(qtd) q FROM erp_reserva").r === "KT9-C" && um("SELECT SUM(qtd) q FROM erp_reserva").q === 2, "reserva sempre na capa física");
// almofada e capa fora de linha avulsas: um estoque só (o da capa), sem reservar duas vezes a mesma
db.exec("DELETE FROM erp_reserva; DELETE FROM pedidos; DELETE FROM pedido_itens");
saldo("3003C", 1);
db.prepare("INSERT INTO pedidos (id,cliente_nome,canal,erp_sync_status,status,tipo) VALUES ('m1','m','loja_b2b','pendente','novo','pedido')").run();
const mix = await est.montarReservaAtomica(env, "m1", [{ ref: "3003C", cor: "BEGE", tam: "1", qtd: 1, doEstoque: true }, { ref: "3003A", cor: "BEGE", tam: "1", qtd: 1, doEstoque: true }]);
await env.DB.batch(mix.stmts);
ok(mix.alvo.length === 1 && mix.alvo[0].qtd === 2 && (await est.faltasDaReserva(env, "m1", mix.alvo)).length === 1, "capa + almofada somam na mesma capa e não passam do saldo", mix.alvo);
ok((await est.explodirAlvo(env, [{ ref: "1001C", cor: "BEGE", tam: "1", qtd: 5 }])).length === 0, "produto de linha continua sob encomenda (não reserva)");
const sem = await est.explodirAlvo(env, [{ ref: "3003C", cor: "BEGE", tam: "1", qtd: 1, doEstoque: true }]);
ok(sem.length === 1, "vendido do estoque reserva mesmo sem prefixo");

// conferência do PCP: fora de linha identificado com o saldo
db.exec("DELETE FROM erp_reserva; DELETE FROM pedidos; DELETE FROM pedido_itens");
saldo("3003C", 3);
db.prepare("INSERT INTO pedidos (id,numero_erp,cliente_nome,erp_integracao,status,tipo) VALUES ('e1','700','Loja',1,'aguardando_aprovacao','pedido')").run();
for (const [i, ref] of [["i1", "3003C"], ["i2", "1001C"]]) db.prepare("INSERT INTO pedido_itens (id,pedido_id,produto,ref,cor_grade,tamanho,erp_tamanho,qtd,parte) VALUES (?,'e1',?,?,'BEGE','45X45','1',4,'unico')").run(i, ref, ref);
const sf = await regras.saldoForaDeLinha(env, [{ ref: "3003C", cor: "BEGE", tam: "1", qtd: 4 }, { ref: "1001C", cor: "BEGE", tam: "1", qtd: 4 }]);
ok(sf[0] === 3 && sf[1] === null, "PCP: fora de linha traz o saldo; produto de linha não é marcado", sf);

// separação: kit com o código real das peças
db.prepare("INSERT INTO pedidos (id,numero_erp,cliente_nome,status,tipo) VALUES ('k1','800','Loja','novo','pedido')").run();
db.prepare("INSERT INTO pedido_itens (id,pedido_id,produto,ref,cor_grade,tamanho,qtd,kit,parte) VALUES ('ik','k1','KIT BETA QUEEN + 50X50','QC9-1','BEGE','45X45',1,1,'pronta-entrega')").run();
db.prepare("INSERT INTO producao (pedido_id,parte,setor,status,pecas) VALUES ('k1','pronta-entrega','estoque','pronto',1)").run();
const det = await (await producao.request("/k1/pronta-entrega", {}, env)).json();
ok(det.blocos?.[0]?.sizes?.[0]?.cod === "KT9-C ×2", "separação mostra os códigos das peças do kit", det.blocos?.[0]?.sizes);

console.log(`\n${feitos - falhas} de ${feitos} verificações passaram.`);
process.exit(falhas ? 1 : 0);
