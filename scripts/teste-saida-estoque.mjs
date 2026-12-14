// Teste da SAÍDA DE ESTOQUE pela etiqueta (mesma janela da entrada). Banco SQLite em memória com TODAS as migrações,
// rotas reais. Não toca em dado real.  Rodar:  node scripts/teste-saida-estoque.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const dir = resolve(".wrangler/bundle-saida");
mkdirSync(dir, { recursive: true });
const out = join(dir, "app.mjs");
buildSync({
  stdin: {
    contents: `export { estoqueSaida } from "./src/routes/estoque-saida"; export { biparEtiqueta } from "./src/estoque-etiqueta"; export { limparReservasRefletidas } from "./src/loja-estoque";`,
    resolveDir: process.cwd(), loader: "ts",
  },
  bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", external: ["cloudflare:*"],
});
const m = await import(pathToFileURL(out).href);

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
const env = { DB: { prepare: (s) => stmt(s), batch: async (l) => { db.exec("BEGIN"); try { const r = l.map((s) => s._all()); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } } } };

db.prepare("INSERT INTO usuarios (id,nome,usuario,senha,admin) VALUES ('u1','Master','master_t','x',1)").run();
db.prepare("INSERT INTO usuarios (id,nome,usuario,senha,admin) VALUES ('u2','Joana','joana_t','x',0)").run();
for (const [t, u] of [["adm", "u1"], ["com", "u2"]]) db.prepare("INSERT INTO sessoes (token,usuario_id,expira_em) VALUES (?,?,datetime('now','+1 day'))").run(t, u);
db.prepare("INSERT OR REPLACE INTO config (chave,valor) VALUES ('baixa_cliente_doc','00000000000191')").run();
const prod = db.prepare("INSERT OR REPLACE INTO erp_produtos (ref,nome) VALUES (?,?)");
prod.run("KT1-P", "PESEIRA KORA"); prod.run("KT1-C", "CAPA KORA"); prod.run("KC1", "KIT KORA 70X250 + 50X50");
db.prepare("INSERT INTO erp_kit_receita (kit_ref,componente_ref,quantidade,tamanho) VALUES ('KC1','KT1-P',1,'2K'),('KC1','KT1-C',2,'5K')").run();
const est = db.prepare("INSERT INTO erp_estoque (chave,produto,ref,cor,tamanho,saldo) VALUES (?,?,?,?,?,?)");
est.run("a", "PESEIRA KORA", "KT1-P", "AREIA", "2K", 3); est.run("b", "CAPA KORA", "KT1-C", "AREIA", "5K", 6);
for (const n of [1, 2, 3, 4]) db.prepare("INSERT INTO reposicao_etiquetas (numero,sku,cor,tamanho,tipo,modelo,criada_por) VALUES (?, 'KC1','areia','','kit','KORA','u1')").run(n);
db.prepare("INSERT INTO pedidos (id,numero_erp,cliente_nome,tipo,status) VALUES ('op','OP-1','PRODUÇÃO ESTOQUE','auto','novo')").run();
for (const n of [1, 2, 4]) db.prepare("INSERT INTO reposicao_etiqueta_uso (numero,pedido_id,usada_por) VALUES (?,'op','u1')").run(n); // a 3 nunca deu entrada

let falhas = 0, feitos = 0;
const ok = (cond, nome, extra) => { feitos++; if (!cond) { falhas++; console.log("FALHA - " + nome + (extra !== undefined ? "  → " + JSON.stringify(extra) : "")); } else console.log("OK    - " + nome); };
const chamar = async (token, url, corpo, cab = {}) => {
  const r = await m.estoqueSaida.request(url, { method: corpo ? "POST" : "GET", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", ...cab }, body: corpo ? JSON.stringify(corpo) : undefined }, env);
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch { j = { texto: t }; }
  return { s: r.status, j };
};
const um = (sql, ...a) => db.prepare(sql).get(...a);
const reservado = (ref) => um("SELECT COALESCE(SUM(qtd),0) AS q FROM erp_reserva WHERE ref=?", ref).q;

let r = await chamar("com", "/etiqueta?codigo=BT000001");
ok(r.s === 200 && r.j.ok && r.j.pecas === 2, "quem não é administrador confere a etiqueta do kit (capa + peseira)", r);
r = await chamar("com", "/etiqueta?codigo=BT000003");
ok(!r.j.ok && /ainda não deu entrada/.test(r.j.msg), "etiqueta sem entrada é recusada", r.j);
r = await chamar("com", "/etiqueta?codigo=BT000999");
ok(!r.j.ok && /não encontrada/.test(r.j.msg), "etiqueta que não existe é recusada", r.j);
r = await chamar("com", "/", { etiquetas: ["BT000001"], motivo: "" });
ok(r.s === 400, "sem motivo não sai", r);
r = await chamar("com", "/", { etiquetas: [], manual: [{ ref: "KT1-C", cor: "AREIA", tamanho: "5K", qtd: 1 }], motivo: "Perda" });
ok(r.s === 403, "quem não é administrador não dá saída digitando", r);

r = await chamar("com", "/", { etiquetas: ["BT000001", "BT000002"], motivo: "Brinde" }, { "X-Operacao": "op-1" });
ok(r.s === 200 && r.j.ok && r.j.pecas === 6, "saída bipando dois kits", r);
ok(reservado("KT1-P") === 2 && reservado("KT1-C") === 4, "segura as peças do kit: 2 peseiras e 4 capas", [reservado("KT1-P"), reservado("KT1-C")]);
const ped = um("SELECT id, canal, reposicao, erp_sync_status, erp_liberado, cliente_cnpj FROM pedidos WHERE canal='baixa'");
ok(ped && ped.erp_sync_status === "pendente" && ped.erp_liberado === 1 && ped.cliente_cnpj, "cria o pedido de ajuste que a ponte leva ao Syntech", ped);
ok(um("SELECT saldo FROM erp_estoque WHERE ref='KT1-P'").saldo === 3, "o estoque do Syntech não é alterado por aqui");
r = await chamar("com", "/", { etiquetas: ["BT000001"], motivo: "Brinde" });
ok(r.s === 409 && /já saiu/.test(r.j.msg), "a mesma etiqueta não sai duas vezes", r);
const sep = await m.biparEtiqueta(env, "qualquer", 1, "separacao", "u1");
ok(sep.status === "erro" && /já saiu do estoque/.test(sep.dica), "a Separação também recusa a etiqueta que saiu", sep);

r = await chamar("adm", "/", { etiquetas: [], manual: [{ ref: "KT1-C", cor: "AREIA", tamanho: "5K", qtd: 5, nome: "CAPA KORA" }], motivo: "Perda" });
ok(r.s === 409 && /Só dá para sair 2/.test(r.j.msg), "não deixa sair mais do que está livre", r);
r = await chamar("adm", "/", { etiquetas: [], manual: [{ ref: "KT1-C", cor: "AREIA", tamanho: "5K", qtd: 1, nome: "CAPA KORA" }], motivo: "Perda" });
ok(r.s === 200 && r.j.pecas === 1 && reservado("KT1-C") === 5, "administrador dá saída digitando", r);

est.run("c", "PESEIRA KORA", "KT1-P", "ROMÊNIA", "2K", 2); est.run("d", "CAPA KORA", "KT1-C", "ROMÊNIA", "5K", 4);
db.prepare("INSERT INTO reposicao_etiquetas (numero,sku,cor,tamanho,tipo,modelo,criada_por) VALUES (5,'KC1','romênia','','kit','KORA','u1')").run();
db.prepare("INSERT INTO reposicao_etiqueta_uso (numero,pedido_id,usada_por) VALUES (5,'op','u1')").run();
r = await chamar("com", "/", { etiquetas: ["BT000005"], motivo: "Brinde" });
ok(r.s === 200 && r.j.pecas === 3, "cor com acento (romênia na etiqueta, ROMÊNIA no Syntech) sai normalmente", r);
await chamar("adm", "/desfazer", { codigo: "BT000005" });
db.prepare("DELETE FROM estoque_saida WHERE numero=5").run();

r = await chamar("com", "/disponivel", { casas: [] });
ok(r.s === 403, "a grade de digitar é só do administrador", r);
r = await chamar("adm", "/disponivel", { casas: [{ ref: "KC1", cor: "ROMÊNIA", tamanho: "" }, { ref: "KT1-C", cor: "Romênia", tamanho: "5K" }] });
ok(r.j.livres?.[0] === 2 && r.j.livres?.[1] === 4, "a grade diz quantos kits e quantas capas dá para tirar", r.j);
r = await chamar("adm", "/", { etiquetas: [], manual: [{ ref: "KC1", cor: "ROMÊNIA", tamanho: "", qtd: 1, nome: "KORA kit" }], motivo: "Perda" });
ok(r.s === 200 && r.j.pecas === 3, "kit digitado na grade vira as peças dele", r);
const bx = um("SELECT pedido_id FROM estoque_saida WHERE numero IS NULL ORDER BY rowid DESC LIMIT 1").pedido_id;
for (const t of ["erp_reserva", "pedido_itens", "estoque_saida"]) db.prepare(`DELETE FROM ${t} WHERE pedido_id=?`).run(bx);
db.prepare("DELETE FROM pedidos WHERE id=?").run(bx);

r = await chamar("com", "/recentes");
ok(r.s === 200 && r.j.itens.length === 3 && r.j.admin === false, "a lista mostra 2 etiquetas e 1 digitada", r.j.itens?.length);
const da2 = r.j.itens.find((i) => i.codigo === "BT000002");
r = await chamar("com", "/desfazer", { id: da2.id });
ok(r.s === 403, "só o administrador desfaz", r);
r = await chamar("adm", "/desfazer", { id: da2.id });
ok(r.s === 200 && reservado("KT1-P") === 1 && reservado("KT1-C") === 3, "desfazer uma etiqueta devolve só as peças dela", [r, reservado("KT1-P"), reservado("KT1-C")]);
ok(um("SELECT SUM(qtd) AS q FROM pedido_itens WHERE pedido_id=?", ped.id).q === 3, "o pedido de ajuste que ainda não foi ao Syntech diminui junto");
r = await chamar("com", "/etiqueta?codigo=BT000002");
ok(r.j.ok, "a etiqueta desfeita volta a valer", r.j);

db.prepare("UPDATE pedidos SET erp_sync_status='enviado', erp_numero=555 WHERE id=?").run(ped.id);
r = await chamar("adm", "/desfazer", { codigo: "BT000001" });
ok(r.s === 409 && r.j.error === "confirmar" && /555/.test(r.j.msg), "já no Syntech: pede confirmação e diz o número", r);
r = await chamar("adm", "/desfazer", { codigo: "BT000001", confirmar: true });
ok(r.s === 200 && um("SELECT erp_sync_status AS s FROM pedidos WHERE id=?", ped.id).s === "cancelado" && reservado("KT1-P") === 0, "confirmado: solta as peças e encerra o ajuste", r);
r = await chamar("adm", "/recentes");
ok(r.j.itens.filter((i) => i.desfeita).length === 2, "o histórico guarda as saídas desfeitas", r.j.itens);

// Syntech fatura o ajuste digitado: o saldo cai e a reserva é solta
const outro = um("SELECT id FROM pedidos WHERE canal='baixa' AND erp_sync_status='pendente'");
db.prepare("UPDATE pedidos SET erp_sync_status='enviado' WHERE id=?").run(outro.id);
db.prepare("UPDATE erp_estoque SET saldo=5 WHERE ref='KT1-C'").run();
await m.limparReservasRefletidas(env);
ok(reservado("KT1-C") === 0, "quando o saldo do Syntech cai, a peça deixa de ficar segurada", reservado("KT1-C"));

console.log(`\n${feitos - falhas}/${feitos} passaram`);
process.exit(falhas ? 1 : 0);
