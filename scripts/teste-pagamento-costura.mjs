// Pagamento das costureiras (banco SQLite em memória, todas as migrações, rotas reais). Não toca em dado real.
// Rodar:  node scripts/teste-pagamento-costura.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const dir = resolve(".wrangler/bundle-pagamento");
mkdirSync(dir, { recursive: true });
const out = join(dir, "app.mjs");
buildSync({
  stdin: {
    contents: `import { Hono } from "hono"; import { producao } from "./src/routes/producao"; import { romaneios } from "./src/routes/romaneios"; import { pedidos } from "./src/routes/pedidos"; import tudo from "./src/index"; export { tudo };
      export const app = new Hono(); app.route("/producao", producao); app.route("/romaneios", romaneios); app.route("/pedidos", pedidos);`,
    resolveDir: process.cwd(), loader: "ts",
  },
  bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", external: ["cloudflare:*"],
});
const { app, tudo } = await import(pathToFileURL(out).href);

const migracoes = readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort().map((f) => readFileSync(join("migrations", f), "utf8"));

// Mini-D1 sobre node:sqlite, com batch ATÔMICO.
function novoBanco() {
  const db = new DatabaseSync(":memory:");
  for (const sql of migracoes) db.exec(sql);
  const norm = (a) => a.map((x) => (x === undefined ? null : typeof x === "boolean" ? Number(x) : x));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, norm(a)),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
    _all: () => (/^\s*select/i.test(sql) ? { results: db.prepare(sql).all(...args) } : (db.prepare(sql).run(...args), { results: [] })),
  });
  const DB = {
    prepare: (sql) => stmt(sql),
    batch: async (lista) => {
      db.exec("BEGIN");
      try { const r = lista.map((s) => s._all()); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; }
    },
  };
  const arquivos = new Map();
  const env = { DB, BUCKET: { put: async (k, v) => arquivos.set(k, v), get: async (k) => (arquivos.has(k) ? { body: arquivos.get(k) } : null) } };
  return { db, env, arquivos };
}

let falhas = 0, feitos = 0;
const ok = (cond, nome, extra) => { feitos++; if (!cond) { falhas++; console.log("FALHA - " + nome + (extra !== undefined ? "  → " + JSON.stringify(extra) : "")); } else console.log("OK    - " + nome); };

const P1 = [["PESEIRA ALFA", "AREIA", "70X220", 10], ["ALMOFADA ALFA", "AREIA", "45X45", 20]];
const P2 = [["PESEIRA BETA", "BROW", "70X220", 15], ["ALMOFADA BETA", "BROW", "45X45", 25]];

// Pedido com Parte 1 (30 peças) e Parte 2 (40). `onde` = setor/situação inicial de cada parte.
async function cenario(onde = { 1: ["corte", "pronto"], 2: ["corte", "pronto"] }) {
  const b = novoBanco();
  const { db } = b;
  db.prepare("INSERT INTO usuarios (id,nome,usuario,senha,admin) VALUES ('u1','Teste','teste_corte','x',1)").run();
  db.prepare("INSERT INTO sessoes (token,usuario_id,expira_em) VALUES ('tk','u1',datetime('now','+1 day'))").run();
  db.exec("DELETE FROM modelos; DELETE FROM costura;");
  db.exec("INSERT INTO modelos (nome,parte) VALUES ('Alfa',1),('Beta',2)");
  db.exec("INSERT INTO costura (nome,valor,agrupamento) VALUES ('Costura Almofadas',5,'almofada_capa'),('Etiqueta',0.5,'peseira_manta')");
  db.prepare("INSERT INTO pedidos (id,numero_erp,cliente_nome,status,tipo) VALUES ('P','C2000','Cliente Teste','novo','venda')").run();
  for (const itens of [P1, P2]) for (const [produto, cor, tam, qtd] of itens)
    db.prepare("INSERT INTO pedido_itens (id,pedido_id,produto,cor_grade,tamanho,qtd,parte,kit) VALUES (?, 'P', ?, ?, ?, ?, 'unico', 0)").run(crypto.randomUUID(), produto, cor, tam, qtd);
  for (const n of [1, 2]) db.prepare("INSERT INTO producao (pedido_id,parte,setor,status,pecas) VALUES ('P',?,?,?,?)").run("parte-" + n, onde[n][0], onde[n][1], n === 1 ? 30 : 40);

  // serviço só entra se estiver vinculado ao produto
  db.exec(`UPDATE pedido_itens SET ref = (CASE WHEN produto LIKE 'PES%' THEN 'PES-' ELSE 'ALM-' END) || upper(substr(produto, instr(produto,' ')+1)) WHERE ref IS NULL OR ref='';
    INSERT OR IGNORE INTO costura_produto (ref,servico) SELECT DISTINCT ref, CASE WHEN produto LIKE 'PES%' THEN 'Etiqueta' ELSE 'Costura Almofadas' END FROM pedido_itens`);

  const chamar = async (metodo, url, corpo, extra = {}) => {
    const r = await app.request(url, { method: metodo, headers: { authorization: "Bearer tk", "content-type": "application/json", ...extra }, body: corpo ? JSON.stringify(corpo) : undefined }, b.env, { waitUntil() {}, passThroughOnException() {} });
    const t = await r.text();
    let j; try { j = JSON.parse(t); } catch { j = t; }
    return { s: r.status, j };
  };
  const todos = (sql) => db.prepare(sql).all();
  return {
    ...b, chamar, todos,
    ver: async () => (await chamar("GET", "/romaneios/P")).j,
    enviar: (prestador, itens, extra = {}) => chamar("POST", "/romaneios/P", { prestador, itens, ...extra }),
    // peças que a lista do setor mostra (soma dos cartões do pedido)
    lista: async (setor) => { const r = (await chamar("GET", "/producao?setor=" + setor)).j; const meus = r.filter((x) => x.pedido_id === "P"); return { cartoes: meus.length, pecas: meus.reduce((s, x) => s + Number(x.pecas || 0), 0), cards: meus }; },
    // leva uma parte da passadoria até "cortada"
    chegar: async (n) => {
      await chamar("POST", `/producao/P/parte-${n}`, { setor: "corte", status: "aguardando" });
      await chamar("POST", `/producao/P/parte-${n}`, { status: "fazendo" });
      return chamar("POST", `/producao/P/parte-${n}`, { status: "pronto" });
    },
    itens: async (...escolhas) => { const l = (await chamar("GET", "/romaneios/P")).j.corte.linhas; return escolhas.map(([modelo, tipo, qtd]) => { const x = l.find((y) => y.modelo.toUpperCase().includes(modelo) && (tipo === "Peseira" ? y.tipo === "Peseira" : y.tipo !== "Peseira")); if (!x) throw new Error("linha não achada " + modelo + " " + tipo + " " + JSON.stringify(l)); return { parte: x.parte, chave: x.chave, qtd }; }); },
    roms: () => todos("SELECT pedido_id,numero,costureira,total_pecas,total_valor FROM romaneios_costura ORDER BY numero"),
    // total de peças em cada setor (ficha quando existe, senão o card)
    onde: () => {
      const t = {};
      for (const m of todos("SELECT parte,setor,pecas FROM producao WHERE pedido_id='P'")) {
        const temEnvio = db.prepare("SELECT 1 FROM producao_envios WHERE pedido_id='P' AND parte=?").get(m.parte);
        const linhas = temEnvio ? db.prepare("SELECT setor,pecas FROM producao_pecas WHERE pedido_id='P' AND parte=?").all(m.parte) : [m];
        for (const l of linhas) t[l.setor] = (t[l.setor] || 0) + l.pecas;
      }
      return t;
    },
  };
}
const VALOR_TUDO = 45 * 5 + 25 * 0.5; // 45 almofadas a 5 + 25 peseiras a 0,50


const c = await cenario();
await c.enviar("Ana", await c.itens(["ALFA", "Almofada", 20]));   // 20 x 5,00 = 100,00
await c.enviar("Ana", await c.itens(["ALFA", "Peseira", 10]));    // 10 x 0,50 =   5,00
await c.enviar("Bia", await c.itens(["BETA", "Almofada", 25]));
const tela = async () => (await c.chamar("GET", "/romaneios/pagamentos")).j;
const de = async (n) => (await tela()).costureiras.find((x) => x.nome === n) || { aguardando: [], aPagar: [], descontos: [] };
const retorno = (rom, v = true) => c.chamar("POST", "/romaneios/emitido/costura/" + rom + "/retorno", { retornou: v, usuario: "Teste" });
const pagar = (costureira, romaneios, descontos = [], extra = {}, mais = {}) => c.chamar("POST", "/romaneios/pagamentos", { costureira, romaneios, descontos, ...mais }, extra);
const qtdPag = () => c.todos("SELECT COUNT(*) AS n FROM pagamentos_costura WHERE estornado_em IS NULL")[0].n;

console.log("1) Separação por situação");
let ana = await de("Ana");
ok(ana.aguardando.length === 2 && ana.aPagar.length === 0, "sem retorno fica em Aguardando", ana);
let r = await pagar("Ana", ["P"]);
ok(r.s === 409 && qtdPag() === 0, "não paga o que não voltou", r.j);
await retorno("P"); await retorno("P~2");
ana = await de("Ana");
ok(ana.aPagar.length === 2 && ana.aguardando.length === 0 && (await de("Bia")).aguardando.length === 1, "devolvido vai para A pagar", ana);

console.log("2) Descontos e valores");
await c.chamar("POST", "/romaneios/descontos", { pessoa: "Ana", tipo: "costura", descricao: "Almofada refeita", valor: 10 });
await c.chamar("POST", "/romaneios/descontos", { pessoa: "Ana", tipo: "costura", descricao: "Grande", valor: 500 });
const [d1, d2] = (await de("Ana")).descontos.sort((a, b) => a.valor - b.valor).map((x) => x.id);
r = await pagar("Ana", ["P", "P~2"], [d1, d2]);
ok(r.s === 400 && r.j.error === "desconto_maior" && qtdPag() === 0, "desconto maior que o valor não registra", r.j);
r = await pagar("Ana", ["P", "P~2"], [d1], {}, { liquido: 1 });
ok(r.s === 409 && qtdPag() === 0, "valor diferente do visto na tela não registra", r.j);
r = await pagar("Bia", ["P"]);
ok(r.s === 409, "romaneio de outra costureira não entra", r.j);
r = await c.chamar("GET", "/romaneios/recibo/pdf?tipo=costura&costureira=Ana&ids=P&descontos=" + d1);
ok(r.s === 200 && String(r.j).startsWith("%PDF"), "recibo Pix dos marcados (sem chave cadastrada)", r.s);

console.log("3) Pagamento sem repetir");
const op = { "X-Operacao": "clique-1" };
r = await pagar("Ana", ["P", "P~2"], [d1], op, { liquido: 95 });
const id = r.j.id;
ok(r.s === 200 && r.j.bruto === 105 && r.j.descontos === 10 && r.j.liquido === 95, "bruto 105, desconto 10, líquido 95", r.j);
r = await pagar("Ana", ["P", "P~2"], [d1], op, { liquido: 95 });
ok(r.s === 200 && r.j.id === id && qtdPag() === 1, "clique duplo / reenvio não paga de novo", r.j);
r = await pagar("Ana", ["P"], [], { "X-Operacao": "outro-aparelho" });
ok(r.s === 409 && qtdPag() === 1, "outro aparelho não paga o mesmo romaneio", r.j);
let t = await tela();
ok(t.pagos.length === 1 && t.pagos[0].usuario === "Teste" && t.pagos[0].data && t.pagos[0].itens.romaneios.length === 2 && t.pagos[0].itens.descontos.length === 1, "registra data, romaneios, descontos e usuário", t.pagos[0]);
ok((await de("Ana")).aPagar.length === 0 && (await de("Ana")).descontos.length === 1, "pagos saem da lista; desconto não marcado continua pendente");
r = await c.chamar("GET", "/romaneios/pagamento?tipo=costura&costureira=Ana");
ok((r.j.grupos[0]?.totalValor || 0) === 0, "relatório antigo não soma o que já foi pago", r.j);
{
  const dois = await cenario();
  await dois.enviar("Ana", await dois.itens(["ALFA", "Almofada", 20]));
  await dois.chamar("POST", "/romaneios/emitido/costura/P/retorno", { retornou: true });
  const p = (k) => dois.chamar("POST", "/romaneios/pagamentos", { costureira: "Ana", romaneios: ["P"], descontos: [] }, { "X-Operacao": k });
  const [a, b] = await Promise.all([p("a"), p("b")]);
  ok([a.s, b.s].sort().join() === "200,409" && dois.todos("SELECT COUNT(*) AS n FROM pagamentos_costura")[0].n === 1, "dois ao mesmo tempo: só um registra", [a.j, b.j]);
}

console.log("4) Romaneio pago fica travado");
r = await c.chamar("POST", "/romaneios/emitido/costura/P/excluir", { excluido: true });
ok(r.s === 409 && r.j.error === "romaneio_pago", "não exclui", r.j);
r = await c.chamar("PUT", "/romaneios/emitido/costura/P", { prestador: "Bia" });
ok(r.s === 409, "não troca a costureira", r.j);
r = await retorno("P", false);
ok(r.s === 409, "não desfaz o retorno", r.j);
r = await c.chamar("POST", "/romaneios/descontos/" + d1 + "/excluir", { excluido: true });
ok(r.s === 409, "não exclui desconto já usado", r.j);
r = await c.chamar("DELETE", "/pedidos/P", {});
ok(r.s === 409 && c.todos("SELECT COUNT(*) AS n FROM romaneios_costura")[0].n === 3, "não exclui o pedido", r.j);

console.log("5) Defeito em romaneio já pago não cobra de novo");
const linha = (await c.chamar("GET", "/producao?setor=revisao")).j.find((x) => x.rom_id === "P");
await c.chamar("POST", "/producao/P/" + encodeURIComponent(linha.parte), { status: "fazendo" });
r = await c.chamar("POST", "/producao/P/" + encodeURIComponent(linha.parte), { setor: "costura", status: "defeito" });
ok(c.todos("SELECT retornou,pagamento_id FROM romaneios_costura WHERE pedido_id='P'")[0].retornou === 0, "voltou para a costureira", r.j);
ok(!(await de("Ana")).aguardando.length && !(await de("Ana")).aPagar.length, "continua só em Pagos");
await retorno("P");
ok(!(await de("Ana")).aPagar.length && c.todos("SELECT pagamento_id FROM romaneios_costura WHERE pedido_id='P'")[0].pagamento_id === id, "devolveu de novo: não volta para A pagar");

console.log("6) Preço novo não muda o histórico");
c.db.exec("UPDATE costura SET valor=999");
t = await tela();
ok(t.pagos[0].bruto === 105 && c.todos("SELECT total_valor FROM romaneios_costura WHERE pedido_id='P'")[0].total_valor === 100, "valores originais mantidos");
r = await c.chamar("GET", "/romaneios/pagamentos/" + id + "/comprovante.pdf");
ok(r.s === 200 && String(r.j).startsWith("%PDF"), "comprovante em PDF", r.s);

console.log("7) Estorno só do administrador, com motivo e histórico");
c.db.exec("UPDATE usuarios SET admin=0, perm_configurado=1, paginas='[\"costura\"]' WHERE id='u1'");
r = await c.chamar("GET", "/romaneios/pagamentos");
ok(r.s === 403, "sem a tela de Romaneios não vê valores", r.j);
for (const u of ["/romaneios/pagamento?tipo=costura", "/romaneios/descontos?tipo=costura", "/romaneios/recibo/pdf?tipo=costura&costureira=Ana"]) ok((await c.chamar("GET", u)).s === 403, "sem a tela de Romaneios não abre " + u.split("?")[0]);
c.db.exec("UPDATE usuarios SET paginas='[\"romaneios\"]' WHERE id='u1'");
r = await c.chamar("POST", "/romaneios/pagamentos/" + id + "/estornar", { motivo: "x" });
ok(r.s === 403, "quem não é administrador não estorna", r.j);
c.db.exec("UPDATE usuarios SET admin=1 WHERE id='u1'");
r = await c.chamar("POST", "/romaneios/pagamentos/" + id + "/estornar", { motivo: "  " });
ok(r.s === 400, "sem motivo não estorna", r.j);
r = await c.chamar("POST", "/romaneios/pagamentos/" + id + "/estornar", { motivo: "Valor errado" });
ok(r.s === 200 && (await de("Ana")).aPagar.length === 2 && (await de("Ana")).descontos.length === 2, "volta para A pagar com o desconto", r.j);
t = await tela();
ok(t.pagos.length === 1 && t.pagos[0].estorno_motivo === "Valor errado" && t.pagos[0].estornado_por === "Teste" && t.pagos[0].bruto === 105, "histórico preservado", t.pagos[0]);
r = await c.chamar("POST", "/romaneios/pagamentos/" + id + "/estornar", { motivo: "de novo" });
ok(r.s === 409, "não estorna duas vezes", r.j);
r = await pagar("Ana", ["P", "P~2"], [d1], { "X-Operacao": "depois-do-estorno" }, { liquido: 95 });
ok(r.s === 200 && qtdPag() === 1, "paga de novo sem aviso de duplicidade", r.j);

console.log("8) Romaneio devolvido não é apagado nem alterado por engano");
{
  const d = await cenario();
  await d.enviar("Ana", await d.itens(["ALFA", "Almofada", 20]));
  await d.chamar("POST", "/romaneios/emitido/costura/P/retorno", { retornou: true });
  r = await d.chamar("POST", "/romaneios/emitido/costura/P/excluir", { excluido: true });
  ok(r.s === 409 && r.j.error === "romaneio_retornado", "não exclui", r.j);
  r = await d.chamar("PUT", "/romaneios/emitido/costura/P", { prestador: "Bia" });
  ok(r.s === 409 && d.todos("SELECT costureira FROM romaneios_costura")[0].costureira === "Ana", "não troca a costureira", r.j);
  r = await d.chamar("DELETE", "/pedidos/P");
  ok(r.s === 409 && d.todos("SELECT 1 FROM romaneios_costura").length === 1, "excluir o pedido não apaga o que falta pagar", r.j);
  // estas passam pelo sistema inteiro (com a porta de entrada que exige login)
  const geral = async (url, corpo, token) => (await tudo.fetch(new Request("http://t/api" + url, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) }, body: JSON.stringify(corpo) }), d.env, { waitUntil() {}, passThroughOnException() {} })).status;
  const aparelho = { endpoint: "https://x", keys: { p256dh: "a", auth: "b" } };
  ok((await geral("/push/subscribe", aparelho, "tk")) === 200, "aparelho de quem está logado ativa o aviso");
  ok((await geral("/push/subscribe", aparelho)) === 401, "aparelho sem login não se inscreve");
  ok((await geral("/integracao/pcp-notificacoes/visto", { numero: "1" }, "tk")) === 403, "quem não recebe o aviso do PCP não o dispensa");
}

rmSync(dir, { recursive: true, force: true });
console.log("\n" + (feitos - falhas) + " de " + feitos + " verificações passaram.");
process.exit(falhas ? 1 : 0);
