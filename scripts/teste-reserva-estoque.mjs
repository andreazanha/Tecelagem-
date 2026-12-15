// Reserva de estoque (KT/ED e peças de kit): representante, Syntech, faturamento, cancelamento, troca,
// compras simultâneas, pedidos antigos, kits e validade. Banco em memória, rotas reais, sem dado real.
//   node scripts/teste-reserva-estoque.mjs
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
    contents: `export { loja } from "./src/routes/loja"; export { integracao } from "./src/routes/integracao"; export { trocarItem } from "./src/routes/trocar-item";
      export * as est from "./src/loja-estoque"; export * as conf from "./src/loja-rep-conferencia";`,
    resolveDir: process.cwd(), loader: "ts",
  },
  bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", external: ["cloudflare:*"],
});
const { loja, integracao, trocarItem, est, conf } = await import(pathToFileURL(out).href);

let falhas = 0, feitos = 0;
const ok = (cond, nome, extra) => { feitos++; if (!cond) { falhas++; console.log("FALHA - " + nome + (extra !== undefined ? "  → " + JSON.stringify(extra) : "")); } else console.log("ok - " + nome); };
const titulo = (t) => console.log("\n── " + t);

const db = new DatabaseSync(":memory:");
const migracoes = readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort();
const NOVA = "0309_reserva_liberar_apos.sql";
const aplicar = (f) => db.exec(readFileSync(join("migrations", f), "utf8"));
for (const f of migracoes.filter((f) => f !== NOVA)) aplicar(f);
db.exec("PRAGMA foreign_keys=OFF");
// reservas que já existiam ANTES da migração (como as de produção)
db.exec(`INSERT INTO pedidos (id,cliente_nome,canal,erp_sync_status,status,tipo,producao_numero) VALUES ('antigo','Loja antiga','loja_b2b','producao','aguardando_aprovacao','pedido','C900');
  INSERT INTO erp_reserva (id,pedido_id,ref,cor,tamanho,qtd) VALUES ('ra','antigo','ED5C','BEGE','1',2);`);
aplicar(NOVA);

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
const todas = (sql, ...a) => db.prepare(sql).all(...a);

// ── cadastro de teste ──
const COR = JSON.stringify([{ nome: "BEGE", numero: 1 }]);
const TAM = JSON.stringify([{ medida: "45X45", tamanho: "1", preco: 100, atacado: 100, varejo: 100 }]);
const prod = db.prepare("INSERT OR REPLACE INTO erp_produtos (ref,nome,classe,grupo,cores,tamanhos,preco_atacado) VALUES (?,?,'',?,?,?,100)");
for (const [ref, nome, grupo] of [["ED5C", "CAPA ED", "LINHA SOFT"], ["ED6C", "CAPA ED SEIS", "LINHA SOFT"], ["KT9-C", "CAPA KIT", "LINHA SOFT"], ["KT9-A", "ALMOFADA KIT", "LINHA SOFT"],
  ["QC9-1", "KIT BETA QUEEN + 50X50", "PRONTA ENTREGA"], ["QA9-1", "KIT BETA QUEEN + 50X50 C/ ENCHIMENTO", "PRONTA ENTREGA"], ["1001C", "CAPA SOB ENCOMENDA", "LINHA SOFT"]]) prod.run(ref, nome, grupo, COR, TAM);
const rec = db.prepare("INSERT INTO erp_kit_receita (kit_ref,componente_ref,quantidade,tamanho) VALUES (?,?,?,?)");
rec.run("QC9-1", "KT9-C", 2, "1"); rec.run("QA9-1", "KT9-A", 2, "1");
const saldo = (ref, q) => { db.prepare("DELETE FROM erp_estoque WHERE ref=?").run(ref); db.prepare("INSERT INTO erp_estoque (chave,ref,cor,tamanho,saldo) VALUES (?,?,'BEGE','1',?)").run(ref + "|BEGE|1", ref, q); };
db.prepare("DELETE FROM catalogo_liberado_ref").run();
db.prepare("INSERT OR REPLACE INTO config (chave,valor) VALUES ('reservas_ativo','1')").run();
db.prepare("INSERT INTO representantes (id,nome,codigo_erp,whatsapp) VALUES ('rep1','Rita Rep','R1','47999990000')").run();
const cnpj = (n) => `1111111100010${n}`;
// lojas 1 e 2 sem representante; lojas 3 e 4 passam pela conferência do representante
for (const n of [1, 2, 3, 4]) {
  db.prepare("INSERT INTO clientes (id,nome,cnpj,codigo_erp,rep_codigo,representante) VALUES (?,?,?,?,?,?)").run("c" + n, "Loja " + n, cnpj(n), "9" + n, n > 2 ? "R1" : "", n > 2 ? "Rita Rep" : "");
  db.prepare("INSERT INTO loja_sessoes (token,tipo,ref,nome,via,expira_em) VALUES (?,'cliente',?,?,'codigo',datetime('now','+1 day'))").run("s" + n, cnpj(n), "Loja " + n);
}
db.prepare("INSERT INTO loja_sessoes (token,tipo,ref,nome,via,expira_em) VALUES ('sr','rep','rep1','Rita Rep','codigo',datetime('now','+1 day'))").run();
db.prepare("INSERT INTO usuarios (id,nome,usuario,senha,admin) VALUES ('adm','Admin','adm','x',1)").run();
db.prepare("INSERT INTO sessoes (token,usuario_id,expira_em) VALUES ('t-adm','adm',datetime('now','+1 day'))").run();

const req = async (app, url, init) => { const r = await app.request(url, init, env, { waitUntil() {}, passThroughOnException() {} }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const naLoja = (n, url, corpo) => req(loja, url, { method: "POST", headers: { cookie: "bt_loja=s" + n, "content-type": "application/json" }, body: JSON.stringify(corpo || {}) });
const doRep = (url, corpo) => req(loja, url, { method: "POST", headers: { cookie: "bt_loja_rep=sr", "x-loja-area": "rep", "content-type": "application/json" }, body: JSON.stringify(corpo || {}) });
const item = (ref, qtd) => ({ cod: ref, nome: ref, medida: "45X45", corNome: "BEGE", qtd, preco: 100 });
const pedir = (n, ref, qtd = 1, extra = {}) => naLoja(n, "/pedido", { acao: "enviar", itens: [item(ref, qtd)], ...extra });
const ponte = (url, corpo) => req(integracao, url, { method: corpo ? "POST" : "GET", headers: { "X-Integracao-Token": "ponte", "content-type": "application/json" }, body: corpo ? JSON.stringify(corpo) : undefined });
const reservado = (id) => Number(um("SELECT COALESCE(SUM(qtd),0) q FROM erp_reserva WHERE pedido_id=?", id).q);
const livre = async (ref) => Number(um("SELECT saldo FROM erp_estoque WHERE ref=?", ref)?.saldo || 0) - (await est.reservadoDe(env, ref, "BEGE", "1", ""));
const sit = (id) => um("SELECT erp_sync_status s FROM pedidos WHERE id=?", id)?.s;
const recusado = (r) => (r.s === 409 && r.j.erro === "sem_estoque") || (r.s === 422 && r.j.erro === "produto_indisponivel");
const lerEstoque = () => ponte("/estoque", { fim: true, lote: "L" + Math.random(), itens: todas("SELECT ref, saldo FROM erp_estoque").map((r) => ({ ref: r.ref, produto: r.ref, cor: "BEGE", tamanho: "1", saldo: r.saldo })) });
const status = (id, st, canc) => ponte("/loja-pedidos-status", { itens: [{ id, numero_erp: um("SELECT erp_numero n FROM pedidos WHERE id=?", id).n, status: st, canc }] });
const enviarAoSyntech = (id, n) => db.prepare("UPDATE pedidos SET erp_sync_status='enviado', erp_numero=?, erp_sync_em=datetime('now') WHERE id=?").run(n, id);
const limpar = () => db.exec("DELETE FROM erp_reserva; DELETE FROM pedidos; DELETE FROM pedido_itens; DELETE FROM chaves_operacao;");

// ── 6) pedidos e reservas que já existiam ──
titulo("6) Reservas existentes e pedidos em andamento");
saldo("ED5C", 5);
ok(reservado("antigo") === 2 && um("SELECT liberar_apos l FROM erp_reserva WHERE id='ra'").l === null && (await livre("ED5C")) === 3, "a migração não altera reserva existente, que continua valendo");
db.exec("INSERT INTO pedidos (id,cliente_nome,canal,erp_sync_status,status,tipo,erp_numero,aprovado_erp_em) VALUES ('ja-aprovado','Loja','loja_b2b','enviado','novo','pedido',77,datetime('now'))");
await status("ja-aprovado", 10); await lerEstoque();
ok(reservado("ja-aprovado") === 0 && (await livre("ED5C")) === 3, "pedido já aprovado sem reserva segue como está (nada é recriado)");
await est.expirarCarrinhosVencidos(env); await conf.expirarConferenciasVencidas(env); await est.liberarFaturadosAntigos(env);
ok(reservado("antigo") === 2, "nenhuma rotina de validade mexe em pedido em produção");

// ── 5) simultâneas ──
titulo("5) Compras simultâneas da última unidade");
limpar(); saldo("ED5C", 1);
const dois = await Promise.all([pedir(1, "ED5C"), pedir(2, "ED5C")]);
ok(dois.filter((x) => x.s === 201).length === 1 && dois.filter(recusado).length === 1 && um("SELECT COALESCE(SUM(qtd),0) q FROM erp_reserva").q === 1, "dois pedidos ao mesmo tempo: só um leva", dois);
ok(um("SELECT COUNT(*) n FROM pedidos").n === 1, "o recusado não deixa pedido nem reserva");
limpar();
for (const x of ["r1", "r2"]) db.prepare("INSERT INTO pedidos (id,cliente_nome,canal,erp_sync_status,status,tipo) VALUES (?,?,'loja_b2b','pendente','novo','pedido')").run(x, x);
const alvo = [{ ref: "ED5C", cor: "BEGE", tam: "1", qtd: 1 }];
const l1 = await est.montarReservaAtomica(env, "r1", alvo), l2 = await est.montarReservaAtomica(env, "r2", alvo);
await env.DB.batch(l1.stmts); await env.DB.batch(l2.stmts);
ok(reservado("r1") === 1 && reservado("r2") === 0 && (await est.faltasDaReserva(env, "r2", l2.alvo)).length === 1, "trava no banco recusa o segundo, mesmo preparado antes do primeiro gravar");

// ── 1) conferência do representante ──
titulo("1) Aguardando conferência do representante");
limpar(); saldo("ED5C", 3); saldo("ED6C", 1);
const c3 = await pedir(3, "ED5C", 2); const w = c3.j.pedido_id;
ok(c3.s === 201 && sit(w) === "conferencia" && reservado(w) === 2, "pedido do cliente vai para o representante já reservado", c3);
ok((await livre("ED5C")) === 1 && recusado(await pedir(1, "ED5C", 2)), "enquanto aguarda, as peças não são vendidas a outro");
const itemId = um("SELECT id FROM pedido_itens WHERE pedido_id=?", w).id;
let r = await doRep("/rep-recebido-salvar", { id: w, itens: [{ id: itemId, qtd: 4 }] });
ok(r.s === 409 && reservado(w) === 2 && um("SELECT qtd FROM pedido_itens WHERE id=?", itemId).qtd === 2, "representante não consegue pedir além do saldo (nada muda)", r);
r = await doRep("/rep-recebido-salvar", { id: w, itens: [{ id: itemId, qtd: 1 }] });
ok(r.s === 200 && reservado(w) === 1 && (await livre("ED5C")) === 2, "representante diminui a quantidade: a sobra volta", r);
r = await doRep("/rep-recebido-salvar", { id: w, itens: [{ id: itemId, qtd: 0 }], novos: [item("ED6C", 1)] });
ok(r.s === 200 && (await livre("ED5C")) === 3 && (await livre("ED6C")) === 0, "representante troca o produto: solta o antigo e segura o novo", r);
db.prepare("UPDATE pedidos SET loja_cod_prazo='1' WHERE id=?").run(w);
r = await doRep("/rep-recebido-acao", { id: w, acao: "confirmar" });
ok(r.s === 200 && sit(w) === "pendente" && (await livre("ED6C")) === 0, "confirmado pelo representante: continua reservado", r);
const w2 = (await pedir(3, "ED5C", 3)).j.pedido_id;
r = await doRep("/rep-recebido-acao", { id: w2, acao: "cancelar" });
ok(r.s === 200 && reservado(w2) === 0 && (await livre("ED5C")) === 3, "cancelado pelo representante libera na hora", r);

// ── 8) validade ──
titulo("8) Validade e abandono");
const w3 = (await pedir(4, "ED5C", 3)).j.pedido_id;
ok(um("SELECT reserva_expira_em e FROM pedidos WHERE id=?", w3).e > um("SELECT datetime('now') n").n, "pedido aguardando o representante nasce com validade");
db.prepare("UPDATE pedidos SET reserva_expira_em=datetime('now','-1 minute') WHERE id=?").run(w3);
ok((await livre("ED5C")) === 3, "vencida, deixa de contar mesmo antes de a rotina rodar");
await conf.expirarConferenciasVencidas(env);
ok(reservado(w3) === 0 && sit(w3) === "conferencia", "a rotina apaga a reserva e mantém o pedido para o representante");
const outro = await pedir(1, "ED5C", 3);
db.prepare("UPDATE pedidos SET loja_cod_prazo='1' WHERE id=?").run(w3);
r = await doRep("/rep-recebido-acao", { id: w3, acao: "confirmar" });
ok(outro.s === 201 && r.s === 409 && sit(w3) === "conferencia" && reservado(w3) === 0, "vencida e vendida a outro: a confirmação é recusada", r);
limpar();
const rasc = await naLoja(1, "/pedido", { acao: "espera", itens: [item("ED5C", 3)] });
const rid = rasc.j.pedido_id;
ok(rid && sit(rid) === "rascunho" && (await livre("ED5C")) === 0, "carrinho salvo segura as peças", rasc);
r = await naLoja(1, "/pedido", { acao: "espera", pedido_id: rid, itens: [item("ED5C", 1)] });
ok(reservado(rid) === 1 && (await livre("ED5C")) === 2, "mudar a quantidade do carrinho ajusta a reserva", r);
r = await naLoja(1, "/carrinho-limpar", { pedido_id: rid });
ok(reservado(rid) === 0 && (await livre("ED5C")) === 3, "esvaziar o carrinho libera na hora", r);
const rid2 = (await naLoja(2, "/pedido", { acao: "espera", itens: [item("ED5C", 3)] })).j.pedido_id;
db.prepare("UPDATE pedidos SET reserva_expira_em=datetime('now','-1 minute') WHERE id=?").run(rid2);
ok((await livre("ED5C")) === 3, "carrinho abandonado deixa de contar ao vencer");
await est.expirarCarrinhosVencidos(env);
ok(um("SELECT COUNT(*) n FROM erp_reserva").n === 0 && !um("SELECT 1 x FROM pedidos WHERE id=?", rid2), "e a rotina apaga o carrinho e a reserva");

// ── 2) enviado e aprovado, não faturado ──
titulo("2) Enviado e aprovado no Syntech, não faturado");
limpar(); saldo("ED5C", 1);
const x = (await pedir(1, "ED5C")).j.pedido_id;
ok(recusado(await pedir(2, "ED5C")), "antes de ir ao Syntech (pendente) já segura");
enviarAoSyntech(x, 501);
ok((await livre("ED5C")) === 0 && recusado(await pedir(2, "ED5C")), "enviado: segue comprometido");
const apr = await ponte("/pedido", { numero: "501", cliente: { nome: "Loja 1" }, itens: [{ codigo: "ED5C", produto: "CAPA ED", cor: "BEGE", tamanho: "45X45", qtd: 1 }] });
ok(apr.s === 200 && apr.j.loja === true && reservado(x) === 1, "a aprovação que volta do Syntech NÃO solta a reserva", apr);
await status(x, 10); await status(x, 20); await lerEstoque();
ok(reservado(x) === 1 && recusado(await pedir(2, "ED5C")), "aprovado e separado, mesmo após ler o estoque: continua reservado");

// ── 3) faturamento ──
titulo("3) Faturamento e leitura do saldo");
await status(x, 30);
ok(sit(x) === "faturado" && (await livre("ED5C")) === 0, "faturado: segura até o estoque ser lido de novo");
saldo("ED5C", 0); await lerEstoque();
ok(reservado(x) === 1, "leitura logo em seguida ainda segura (pode ter começado antes do faturamento)");
db.prepare("UPDATE erp_reserva SET liberar_apos=datetime('now','-6 minutes') WHERE pedido_id=?").run(x);
await lerEstoque();
ok(reservado(x) === 0 && (await livre("ED5C")) === 0, "depois da leitura a reserva sai: saldo do Syntech, sem baixa em dobro");
await status(x, 30);
ok(reservado(x) === 0, "faturado repetido não recria nada");
saldo("ED5C", 2);
const y0 = (await pedir(2, "ED5C", 2)).j.pedido_id;
ok(!!y0, "com saldo novo, vende de novo");
enviarAoSyntech(y0, 502); await status(y0, 30);
db.prepare("UPDATE erp_reserva SET liberar_apos=datetime('now','-25 hours') WHERE pedido_id=?").run(y0);
await est.liberarFaturadosAntigos(env);
ok(reservado(y0) === 0, "se o estoque parar de ser lido, a reserva de faturado sai em 24 horas");

// ── 4) cancelamentos e trocas ──
titulo("4) Cancelamentos, quantidades e troca de produto");
limpar(); saldo("ED5C", 1);
const a = (await pedir(1, "ED5C")).j.pedido_id; enviarAoSyntech(a, 503);
await status(a, 5);
ok(reservado(a) === 0 && sit(a) === "cancelado" && (await livre("ED5C")) === 1, "cancelado no Syntech (status 5) libera na hora");
const b = (await pedir(2, "ED5C")).j.pedido_id; enviarAoSyntech(b, 504);
await status(b, 10, "S");
ok(reservado(b) === 0, "marcado como cancelado (CANC=S) também");
const cc = (await pedir(1, "ED5C")).j.pedido_id;
r = await naLoja(1, `/meus-pedidos/${cc}/cancelar`);
ok(r.s === 200 && reservado(cc) === 0 && (await livre("ED5C")) === 1, "cliente cancela pela loja: libera na hora", r);
const dd = (await pedir(1, "ED5C")).j.pedido_id;
r = await req(integracao, `/loja-pedidos/${dd}`, { method: "DELETE", headers: { authorization: "Bearer t-adm", "content-type": "application/json" }, body: JSON.stringify({ motivo: "teste" }) });
ok(r.s === 200 && reservado(dd) === 0, "cancelado pela equipe: libera na hora", r);
// troca de item de um pedido do catálogo que está em produção
limpar(); saldo("ED5C", 2); saldo("ED6C", 1);
db.exec(`INSERT INTO pedidos (id,numero_erp,cliente_nome,status,tipo,erp_integracao) VALUES ('P','C1001','Loja 1','aguardando_aprovacao','pedido',1);
  INSERT INTO pedidos (id,cliente_nome,cliente_id,canal,erp_sync_status,status,tipo,producao_numero,erp_liberado,valor_total) VALUES ('L','Loja 1','c1','loja_b2b','producao','aguardando_aprovacao','pedido','C1001',0,200);`);
for (const [id, ped] of [["ip", "P"], ["il", "L"]]) db.prepare("INSERT INTO pedido_itens (id,pedido_id,produto,ref,cor_grade,cod_cor,tamanho,erp_tamanho,qtd,valor_unit,kit,parte) VALUES (?,?,'CAPA ED','ED5C','BEGE',1,'45X45','1',2,100,0,'unico')").run(id, ped);
await env.DB.batch((await est.montarReservaAtomica(env, "L", [{ ref: "ED5C", cor: "BEGE", tam: "1", qtd: 2 }])).stmts);
const trocar = (qtd, chave) => req(trocarItem, "/P/trocar-item", { method: "POST", headers: { authorization: "Bearer t-adm", "content-type": "application/json" },
  body: JSON.stringify({ item_id: "ip", esperado: { ref: "ED5C", cor: "BEGE", qtd: 2 }, cod: "ED6C", tamanho_id: "m:45X45", cor_id: "m:BEGE", qtd, motivo: "cliente pediu", chave }) });
r = await trocar(2, "k1");
ok(r.s === 409 && reservado("L") === 2 && (await livre("ED6C")) === 1, "troca sem saldo para o item novo: recusada e a reserva antiga fica", r);
r = await trocar(1, "k2");
ok(r.s === 200 && (await livre("ED5C")) === 2 && (await livre("ED6C")) === 0, "troca feita: solta o produto antigo e reserva o novo", r);

// ── 7) kits ──
titulo("7) Kits com e sem enchimento");
limpar(); saldo("KT9-C", 2); saldo("KT9-A", 0);
const kits = await Promise.all([pedir(1, "QC9-1"), pedir(2, "QA9-1")]);
ok(kits.filter((k) => k.s === 201).length === 1 && kits.filter((k) => k.s === 409).length === 1, "kit sem e com enchimento disputam as mesmas 2 capas", kits);
ok(um("SELECT group_concat(DISTINCT ref) r, SUM(qtd) q FROM erp_reserva").r === "KT9-C" && um("SELECT SUM(qtd) q FROM erp_reserva").q === 2, "a reserva é sempre na capa física");
const kid = kits.find((k) => k.s === 201).j.pedido_id; enviarAoSyntech(kid, 600); await status(kid, 10);
ok((await livre("KT9-C")) === 0, "kit aprovado e não faturado segue segurando as capas");
await status(kid, 5);
ok((await livre("KT9-C")) === 2, "cancelado, as duas capas voltam");
ok((await est.explodirAlvo(env, [{ ref: "1001C", cor: "BEGE", tam: "1", qtd: 5 }])).length === 0, "produto sob encomenda continua sem limite");

// ── a ponte confere todos os pedidos que seguram peça ──
titulo("Reserva presa: nenhum pedido enviado fica sem ser conferido");
limpar(); saldo("ED5C", 1);
const velho = (await pedir(1, "ED5C")).j.pedido_id; enviarAoSyntech(velho, 700);
db.prepare("UPDATE pedidos SET erp_sync_em=datetime('now','-90 days') WHERE id=?").run(velho);
for (let i = 0; i < 230; i++) db.prepare("INSERT INTO pedidos (id,cliente_nome,canal,erp_sync_status,status,tipo,erp_numero,erp_sync_em) VALUES (?,'n','loja_b2b','enviado','novo','pedido',?,datetime('now'))").run("n" + i, 800 + i);
let ab = (await ponte("/loja-pedidos-abertos")).j.pedidos;
ok(ab.length === 200 && ab.some((p) => p.id === velho), "pedido antigo com reserva entra na consulta mesmo com mais de 200 enviados");
const vistos = new Set();
for (let volta = 0; volta < 3; volta++) {
  ab = (await ponte("/loja-pedidos-abertos")).j.pedidos;
  ab.forEach((p) => vistos.add(p.id));
  await ponte("/loja-pedidos-status", { itens: ab.map((p) => ({ id: p.id, numero_erp: p.numero_erp, status: 1 })) });
  db.exec(`UPDATE pedidos SET erp_status_em=datetime(erp_status_em,'-1 minute') WHERE erp_status_em IS NOT NULL`);
}
ok(vistos.size === 231, "em rodízio, todos são conferidos", vistos.size);

titulo("kit só até o que foi LANÇADO (não se monta kit com peça que sobrou)");
db.exec("DELETE FROM erp_reserva; DELETE FROM reposicao_lancamentos");
saldo("KT9-C", 10);
const itemKit = (ref, qtd) => [{ ref, cor: "BEGE", tam: "1", qtd }];
const reservar = async (pid, ref, qtd) => { db.prepare("INSERT OR IGNORE INTO pedidos (id,cliente_nome,canal,erp_sync_status,status,tipo,data_pedido) VALUES (?,'x','loja_b2b','pendente','aguardando_aprovacao','pedido','2026-12-15 12:00:00')").run(pid);
  const r = await est.montarReservaAtomica(env, pid, itemKit(ref, qtd)); await env.DB.batch(r.stmts); return est.faltasDaReserva(env, pid, r.alvo); };
ok((await est.kitsLancados(env)).livre("QC9-1", "BEGE") === Infinity, "sem nenhum lançamento o sistema não limita");
db.prepare("INSERT INTO reposicao_lancamentos (id,criado_em,total_pecas,ops,itens_json,status) VALUES ('l1','2026-12-15 10:00:00',2,1,?,'entrada_confirmada')").run(JSON.stringify([{ ref: "QC9-1", cor: "bege", tipo: "kit", qtd: 2 }]));
ok((await est.kitsLancados(env)).livre("QC9-1", "BEGE") === 2, "2 lançados = 2 disponíveis, mesmo com peça para 5");
ok((await est.kitsLancados(env)).livre("QA9-1", "BEGE") === 2, "com enchimento é o mesmo kit");
let f = await reservar("k1", "QC9-1", 3);
ok(f.length === 1 && f[0].tem === 4, "pedir 3 kits recusa e diz que só há peças para 2 kits (4 capas)", f);
ok((await reservar("k2", "QC9-1", 1)).length === 0, "1 kit reserva");
db.prepare("INSERT INTO pedido_itens (id,pedido_id,produto,ref,cor_grade,qtd) VALUES ('pk2','k2','Kit','QC9-1','BEGE',1)").run();
ok((await est.kitsLancados(env)).livre("QC9-1", "BEGE") === 1, "o vendido sai da conta");
ok((await reservar("k3", "QA9-1", 2)).length === 1, "outro pedido não leva 2 quando só resta 1 (com enchimento)");
ok((await reservar("k4", "QA9-1", 1)).length === 0, "o último sai");
db.prepare("INSERT INTO reposicao_lancamentos (id,criado_em,total_pecas,ops,itens_json,status) VALUES ('velho','2026-12-09 10:00:00',50,1,?,'entrada_confirmada')").run(JSON.stringify([{ ref: "QC9-1", cor: "bege", tipo: "kit", qtd: 50 }]));
ok((await est.kitsLancados(env)).livre("QC9-1", "BEGE") === 0, "entrada de antes do zeramento do estoque não conta");

console.log(`\n${feitos - falhas} de ${feitos} verificações passaram.`);
process.exit(falhas ? 1 : 0);
