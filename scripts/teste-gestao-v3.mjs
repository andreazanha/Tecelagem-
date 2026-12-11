// Gestão de Catálogos V3: coleção, fora de linha, liberações especiais e PE. Banco em memória, sem dado real.
//   node scripts/teste-gestao-v3.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const dir = resolve(".wrangler/bundle-v3");
mkdirSync(dir, { recursive: true });
const out = join(dir, "app.mjs");
buildSync({
  stdin: {
    contents: `import { Hono } from "hono"; import { visibilidade } from "./src/routes/visibilidade"; export const app = new Hono().route("/v", visibilidade);
      export * as auto from "./src/autorizacao"; export { refOculta } from "./src/produto-visibilidade"; export { gerarCatalogoSite } from "./src/routes/integracao"; export { explodirAlvo } from "./src/loja-estoque";
      export * as regras from "./src/catalogo-regras"; export { stmtsProducaoDaLoja } from "./src/loja-producao"; export { travaForaDeLinha } from "./src/producao-especial";
      import { integracao } from "./src/routes/integracao"; import { produtos } from "./src/routes/produtos";
      app.route("/i", integracao).route("/p", produtos);`,
    resolveDir: process.cwd(), loader: "ts",
  },
  bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", external: ["cloudflare:*"],
});
const { app, integracao, produtos, auto, refOculta, gerarCatalogoSite, explodirAlvo, regras, stmtsProducaoDaLoja, travaForaDeLinha } = await import(pathToFileURL(out).href);

let falhas = 0, feitos = 0;
const ok = (cond, nome, extra) => { feitos++; if (!cond) { falhas++; console.log("FALHA - " + nome + (extra !== undefined ? "  → " + JSON.stringify(extra) : "")); } else console.log("OK    - " + nome); };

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
const env = { DB: { prepare: (sql) => stmt(sql), batch: async (l) => l.map((s) => s._all()) } };

const prod = db.prepare("INSERT OR REPLACE INTO erp_produtos (ref,nome,classe,grupo,cores,tamanhos,preco_atacado) VALUES (?,?,?,?,?,?,100)");
const p = (ref, nome, grupo = "LINHA SOFT", classe = "") => prod.run(ref, nome, classe, grupo, JSON.stringify([{ nome: "BEGE" }]), JSON.stringify([{ medida: "45X45", tamanho: "1" }]));
p("1001C", "CAPA ALFA"); p("1001P", "PESEIRA ALFA"); p("2002C", "CAPA BETA"); p("3003C", "CAPA GAMA"); p("ED1001-C", "CAPA ALFA LIMITADA", "EDICAO LIMITADA");
p("PE4004-C", "CAPA PRONTA DELTA", "LINHA SOFT"); p("CL900-C", "CAPA DO DONO", "LINHA SOFT", "EXCLUSIVO");
db.prepare("INSERT INTO representantes (id,nome,ativo) VALUES ('r1','Rep Um',1),('r2','Rep Dois',1)").run();
db.prepare("INSERT INTO clientes (id,nome) VALUES ('c1','Loja Um'),('c2','Loja Dois')").run();
db.prepare("INSERT INTO catalogo_restricao_cliente (modelo,cliente_id) VALUES ('cl900-c','c1')").run();
db.prepare("INSERT INTO usuarios (id,nome,usuario,senha,admin) VALUES ('adm','Master','m','x',1)").run();
db.prepare("INSERT INTO sessoes (token,usuario_id,expira_em) VALUES ('tm','adm',datetime('now','+1 day'))").run();
const req = async (url, corpo) => { const r = await app.request("/v/v3" + url, { method: corpo ? "POST" : "GET", headers: { authorization: "Bearer tm", "content-type": "application/json" }, ...(corpo ? { body: JSON.stringify(corpo) } : {}) }, env, { waitUntil() {}, passThroughOnException() {} }); return { s: r.status, j: await r.json().catch(() => ({})) }; };

const REFS = ["1001C", "1001P", "2002C", "3003C", "ED1001-C", "PE4004-C", "CL900-C"];
db.prepare("DELETE FROM catalogo_liberado_ref").run(); // sem trava de "aguardando" neste teste
const ve = async (quem, para) => { const s = await auto.codigosEscondidos(env, quem, para); return REFS.filter((r) => !refOculta(s, r)); };
const tem = async (quem, ref, para) => (await ve(quem, para)).includes(ref);
const compra = async (quem, cli, ref) => (await auto.bloqueioDeCompra(env, quem, cli, [ref]))?.status || 0;
const pub = { visao: "publico" }, rep1 = { visao: "publico", repId: "r1" }, rep2 = { visao: "publico", repId: "r2" }, cli1 = { visao: "publico", clienteId: "c1" }, cli2 = { visao: "publico", clienteId: "c2" };
const cat = async (quem = false) => (await gerarCatalogoSite(env, quem)).produtos;
const prodDe = (l, cod) => l.find((x) => (x.grupos || []).some((g) => g.linhas.some((y) => y.cod === cod)));

// ── antes de configurar: nada muda
ok((await ve(pub)).length === 6 && !(await tem(pub, "CL900-C")), "sem configuração, o público vê tudo menos o exclusivo", await ve(pub));
ok((await cat()).every((x) => !x.colecao), "sem configuração, tudo é coleção atual");

// ── PE: pronta entrega de estoque limitado
const pe = prodDe(await cat(), "PE4004-C");
ok(pe && pe.pronta_entrega === true && pe._estoque_limitado === true, "código PE entra como pronta entrega com estoque limitado, mesmo com grupo comum", pe && [pe.pronta_entrega, pe._estoque_limitado]);
ok((await explodirAlvo(env, [{ ref: "PE4004-C", cor: "BEGE", tam: "1", qtd: 1 }])).length === 1, "PE sem saldo informado também é travado no estoque");
ok((await explodirAlvo(env, [{ ref: "1001C", cor: "BEGE", tam: "1", qtd: 1 }])).length === 0, "sob encomenda continua sem trava de estoque");

// ── coleção, rascunho e publicação
let r = await req("/situacao", { chaves: ["2002"], categoria: "classico", rascunho: true });
ok(r.s === 200 && (await cat()).every((x) => !x.colecao), "rascunho não muda o catálogo", r.j);
r = await req("/publicar", {});
ok(r.s === 200 && prodDe(await cat(), "2002C").colecao === "classico" && prodDe(await cat(), "2002C").colecao_nome === "Clássicos", "publicar leva o modelo para Clássicos", r.j);
await req("/situacao", { chaves: ["ed1001"], categoria: "outlet" });
ok(prodDe(await cat(), "ED1001-C").colecao === "outlet" && !prodDe(await cat(), "1001C").colecao, "ED1001 e 1001 são marcados separados");
r = await req("/desfazer", {});
ok(r.s === 200 && !prodDe(await cat(), "2002C").colecao, "desfazer volta a publicação anterior", r.j);
ok(await tem(pub, "2002C"), "coleção não mexe em quem pode ver");
ok((await req("/nomes", { outlet: "liquidação" })).j.nomes?.outlet === "Liquidação", "nome da coleção é editável");

// ── fora de linha (modelo inteiro e um código só)
await req("/situacao", { chaves: ["3003"], linha: "fora_de_linha" });
await req("/situacao", { chaves: ["1001p"], linha: "fora_de_linha" });
ok(!(await tem(pub, "3003C")) && !(await tem(pub, "1001P")) && (await tem(pub, "1001C")), "fora de linha some do catálogo (modelo ou código)", await ve(pub));
ok(!prodDe(await cat(), "3003C"), "fora de linha não sai na vitrine");
ok(await tem({ visao: "equipe" }, "3003C"), "acesso integral continua vendo o fora de linha");
ok(await compra({ visao: "equipe" }, "c1", "3003C") === 422, "mas não vende sem liberação");
ok(await compra(pub, "c1", "3003C") === 422, "cliente não pede fora de linha nem chamando direto");

// ── liberações especiais
r = await req("/liberacao", { chaves: ["3003"], para: "rep_cliente", rep_id: "r1", cliente_id: "c1", modo: "comprar" });
ok(r.s === 200, "libera para representante + cliente", r.j);
ok((await tem(rep1, "3003C")) && !(await tem(rep2, "3003C")) && !(await tem(cli1, "3003C")) && !(await tem(pub, "3003C")), "só o representante liberado vê (cliente não vê no catálogo dele)");
ok(prodDe(await cat(rep1), "3003C"), "o produto liberado entra no catálogo daquele representante");
ok(await compra(rep1, "c1", "3003C") === 0, "vende para o cliente liberado");
ok(await compra(rep1, "c2", "3003C") === 422, "não vende para outro cliente");
ok(await compra(rep2, "c1", "3003C") === 422, "outro representante não vende");
ok(await compra({ visao: "equipe" }, "c1", "3003C") === 0, "a equipe consegue lançar para o cliente liberado");
const lib = db.prepare("SELECT id FROM catalogo_liberacao").get().id;
await req("/liberacao/revogar", { id: lib });
ok(!(await tem(rep1, "3003C")) && await compra(rep1, "c1", "3003C") === 422, "revogada, deixa de valer");
ok(db.prepare("SELECT COUNT(*) n FROM catalogo_liberacao WHERE revogado_em IS NOT NULL").get().n === 1, "o histórico fica guardado");
await req("/liberacao", { chaves: ["3003"], para: "cliente", cliente_id: "c2", modo: "ver" });
ok((await tem(cli2, "3003C")) && await compra(cli2, "c2", "3003C") === 422, "só ver: aparece, mas não compra");
await req("/liberacao", { chaves: ["3003"], para: "representante", rep_id: "r2", modo: "comprar", validade: "2020-01-01" });
ok(!(await tem(rep2, "3003C")), "liberação vencida não vale");
await req("/liberacao", { alvo: "codigo", chaves: ["1001p"], para: "representante", rep_id: "r2", modo: "comprar" });
ok((await tem(rep2, "1001P")) && await compra(rep2, "c2", "1001P") === 0 && !(await tem(rep1, "1001P")), "liberação de um código só, para a carteira do representante");
r = await req("/liberacao", { chaves: ["cl900-c"], para: "cliente", cliente_id: "c2", modo: "comprar" });
ok(r.s === 409, "liberação não passa por cima de exclusivo de outro cliente", r.j);

// ── exclusivo: o dono vê o próprio (só com a regra nova ligada)
ok(!(await tem(cli1, "CL900-C")), "chave desligada: dono não vê pelo catálogo, como antes");
db.prepare("INSERT OR REPLACE INTO config (chave,valor) VALUES ('catalogo_regra_nova','1')").run();
ok((await tem(cli1, "CL900-C")) && !(await tem(cli2, "CL900-C")) && !(await tem(pub, "CL900-C")), "chave ligada: só o cliente dono vê o exclusivo");
ok(await compra(cli1, "c1", "CL900-C") === 0 && await compra(cli2, "c2", "CL900-C") === 422, "só o dono compra");
db.prepare("INSERT OR REPLACE INTO config (chave,valor) VALUES ('catalogo_regra_nova','0')").run();

r = await req("/ver-como?tipo=cliente&id=c2");
ok(r.s === 200 && r.j.aMais.some((x) => x.cod === "3003C" && x.compra === false), "ver como: mostra o que a pessoa vê a mais e se pode comprar", r.j);
r = await req("/comparativo");
ok(r.s === 200 && r.j.linhas.length === 4 && r.j.foraDeLinha.includes("3003"), "comparativo antes e depois responde", r.j);
r = await req("");
ok(r.s === 200 && r.j.liberacoes.length === 4 && r.j.representantes.length >= 2, "tela recebe liberações e representantes", r.j.liberacoes?.length);

// ── fora de linha COM estoque: continua à venda até zerar
p("5005C", "CAPA EPSILON"); p("5005A", "ALMOFADA EPSILON");
const saldo = (ref, q) => { db.prepare("DELETE FROM erp_estoque WHERE ref=?").run(ref); db.prepare("INSERT INTO erp_estoque (ref,cor,tamanho,saldo) VALUES (?,'BEGE','1',?)").run(ref, q); };
saldo("5005C", 3);
await req("/situacao", { chaves: ["5005"], linha: "fora_de_linha" });
const vis = async (quem, ref) => !refOculta(await auto.codigosEscondidos(env, quem), ref);
ok(await vis(pub, "5005C") && await vis(rep1, "5005C"), "fora de linha com estoque continua no catálogo");
ok(await vis(pub, "5005A"), "a almofada usa o saldo da capa");
ok(await compra(pub, "c1", "5005C") === 0, "e pode ser comprado");
let linha = prodDe(await cat(), "5005C");
ok(linha && linha._estoque_limitado === true && linha.grupos.flatMap((g) => g.linhas).every((l) => l.so_estoque === 1), "a loja recebe a marca de que só vende o saldo", linha && linha.grupos);
ok(!prodDe(await cat(), "1001C").grupos.flatMap((g) => g.linhas).some((l) => l.so_estoque), "produto em linha não ganha a marca");
const so = await regras.refsSoEstoque(env, pub, "c1");
const falta = async (ref, qtd, excluir) => (await regras.faltasForaDeLinha(env, [{ ref, cor: "BEGE", tam: "1", qtd }], so, excluir)).length;
ok(await falta("5005C", 3) === 0 && await falta("5005C", 4) === 1, "vende até o saldo, nem uma a mais");
ok((await regras.faltasForaDeLinha(env, [{ ref: "5005C", cor: "BEGE", tam: "1", qtd: 2 }, { ref: "5005A", cor: "BEGE", tam: "1", qtd: 2 }], so)).length === 1, "capa e almofada dividem o mesmo saldo");

// pedido fechado e ainda não enviado ao Syntech segura o saldo (mesmo com as reservas desligadas)
db.prepare("INSERT INTO pedidos (id,cliente_nome,canal,erp_sync_status,tipo,status) VALUES ('L1','Loja Um','loja_b2b','pendente','pedido','aguardando_aprovacao')").run();
db.prepare("INSERT INTO pedido_itens (id,pedido_id,produto,ref,cor_grade,tamanho,erp_tamanho,qtd,parte) VALUES ('i1','L1','CAPA EPSILON','5005C','BEGE','45X45','1',2,'unico')").run();
await env.DB.batch(regras.marcarDeEstoque(env, "L1", ["5005C"]));
ok(await falta("5005C", 1) === 0 && await falta("5005C", 2) === 1 && await falta("5005C", 3, "L1") === 0, "o que já foi pedido sai da conta");
await env.DB.batch(await stmtsProducaoDaLoja(env, "L1", "C9001"));
ok(db.prepare("SELECT i.kit FROM pedido_itens i JOIN pedidos p ON p.id=i.pedido_id WHERE p.numero_erp='C9001'").get().kit === 1, "pedido de fora de linha vai para a separação, nunca para a tecelagem");

// zerou o estoque: some sozinho dos catálogos comerciais, sem apagar nada
saldo("5005C", 0);
ok(!(await vis(pub, "5005C")) && !(await vis(rep1, "5005C")) && !prodDe(await cat(), "5005C"), "estoque zerado: some do catálogo");
ok(await compra(pub, "c1", "5005C") === 422, "e não aceita pedido");
ok(await vis({ visao: "equipe" }, "5005C"), "o acesso integral continua enxergando");
ok(db.prepare("SELECT COUNT(*) n FROM erp_produtos WHERE ref LIKE '5005%'").get().n === 2 && db.prepare("SELECT COUNT(*) n FROM pedido_itens WHERE ref='5005C'").get().n === 2, "cadastro e histórico preservados");
ok(db.prepare("SELECT COUNT(*) n FROM catalogo_situacao WHERE chave LIKE 'ed%' AND linha='fora_de_linha'").get().n === 0, "fora de linha não vira Edição Limitada");

// kit fora de linha: depende de todas as peças
p("KT5005-C", "CAPA EPSILON KIT"); p("KC5005-1", "KIT EPSILON");
db.prepare("INSERT INTO erp_kit_receita (kit_ref,componente_ref,quantidade,tamanho) VALUES ('KC5005-1','KT5005-C',2,'1')").run();
await req("/situacao", { chaves: ["kc5005-1"], linha: "fora_de_linha" });
saldo("KT5005-C", 2);
ok(!(await regras.refsEsgotados(env)).includes("kc5005-1"), "kit com as peças em estoque continua");
saldo("KT5005-C", 1);
ok((await regras.refsEsgotados(env)).includes("kc5005-1"), "faltando peça, o kit sai");

// produção especial: só com autorização
await req("/liberacao", { chaves: ["5005"], para: "cliente", cliente_id: "c1", modo: "comprar" });
ok(await compra(cli1, "c1", "5005C") === 0 && (await regras.refsSoEstoque(env, cli1, "c1")).has("5005c") === false && await compra(cli2, "c2", "5005C") === 422, "liberação 'ver e comprar' autoriza produção especial só para aquele cliente");
let t1 = await travaForaDeLinha(env, { id: "adm", nome: "Master" }, ["5005C", "1001C"], true);
ok(t1.recusa && t1.recusa.pode_autorizar === false, "reposição de fora de linha é recusada sem a permissão");
db.prepare("INSERT INTO usuario_permissoes (usuario_id,permissao) VALUES ('adm','catalogo.liberar')").run();
t1 = await travaForaDeLinha(env, { id: "adm", nome: "Master" }, ["5005C"], false);
ok(t1.recusa && t1.recusa.pode_autorizar === true, "quem tem a permissão ainda precisa confirmar");
t1 = await travaForaDeLinha(env, { id: "adm", nome: "Master" }, ["5005C"], true);
ok(/autorizada por Master/.test(t1.nota || ""), "autorizada, fica anotado quem autorizou", t1);
ok((await travaForaDeLinha(env, { id: "adm" }, ["1001C"], false)).nota === "", "produto em linha não é afetado");

// os outros caminhos que criam produção de reposição também param no fora de linha
const post = async (url, corpo) => { const x = await app.request(url, { method: "POST", headers: { authorization: "Bearer tm", "content-type": "application/json" }, body: JSON.stringify(corpo) }, env, { waitUntil() {}, passThroughOnException() {} }); const s = await x.text(); try { return { s: x.status, j: JSON.parse(s) }; } catch { return { s: x.status, j: s }; } };
const nOps = () => db.prepare("SELECT COUNT(*) n FROM producao_op_estoque").get().n;
db.prepare("INSERT OR REPLACE INTO config (chave,valor) VALUES ('estoque_sync_em',datetime('now'))").run();
const item = { ref: "5005C", cor: "BEGE", tamanho: "1", tipo: "avulso", modelo: "EPSILON", qtd: 2 };
const caminhos = [["/i/producao-op", item], ["/i/reposicao-aprovar", { itens: [item] }], ["/i/reposicao-produzir", { itens: [item], modo: "produzir" }]];
for (const [url, corpo] of caminhos) {
  const antes = nOps();
  const rec = await post(url, corpo);
  ok(rec.s === 409 && rec.j.error === "fora_de_linha" && nOps() === antes, url + " recusa fora de linha sem autorização", rec);
  const aut = await post(url, { ...corpo, autorizar_producao_especial: true });
  const obs = db.prepare("SELECT observacao FROM pedidos WHERE reposicao=1 ORDER BY rowid DESC LIMIT 1").get()?.observacao || "";
  ok(aut.s === 200 && nOps() === antes + 1 && /autorizada por Master/.test(obs), url + " com autorização cria e anota quem autorizou", [aut, obs]);
  db.exec("DELETE FROM producao_op_estoque; DELETE FROM chaves_operacao"); // solta a trava do item para o próximo caminho
}
const nec = await app.request("/i/producao-necessidade?todos=1", { headers: { authorization: "Bearer tm" } }, env);
ok(nec.status === 200 && !(await nec.json()).unidades.some((u) => u.ref.toLowerCase().startsWith("5005")), "'Precisa produzir' não sugere fora de linha");

// fora de linha na vitrine: só aparecem as cores e os tamanhos que têm peça (o visitante não recebe saldo)
prod.run("6006C", "CAPA ZETA", "", "LINHA SOFT", JSON.stringify([{ nome: "BEGE" }, { nome: "AZUL" }]), JSON.stringify([{ medida: "45X45", tamanho: "1" }, { medida: "55X35", tamanho: "2" }]));
db.prepare("INSERT INTO erp_estoque (chave,ref,cor,tamanho,saldo) VALUES ('6006C|BEGE|1','6006C','BEGE','1',3)").run();
await req("/situacao", { chaves: ["6006"], linha: "fora_de_linha" });
const doc = await gerarCatalogoSite(env, false);
const z = prodDe(doc.produtos, "6006C");
const visiveis = (z?.cores || []).filter((c) => !c.oculta).map((c) => c.id_cor);
const linhasZ = (z?.grupos || []).flatMap((g) => g.linhas);
ok(visiveis.length === 1 && visiveis[0] === "bege" && linhasZ.length === 1, "fora de linha mostra só a cor e o tamanho com estoque", [visiveis, linhasZ]);

console.log(`\n${feitos - falhas}/${feitos} verificações passaram`);
if (falhas) process.exit(1);
console.log("TUDO CERTO");
