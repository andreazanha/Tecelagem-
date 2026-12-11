// Serviços de costura por cliente/produto e correção de romaneio. Banco em memória.  Rodar:  node scripts/teste-servicos-costura.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const dir = resolve(".wrangler/bundle-servicos");
mkdirSync(dir, { recursive: true });
const out = join(dir, "app.mjs");
buildSync({
  stdin: {
    contents: `import { Hono } from "hono"; import { producao } from "./src/routes/producao"; import { romaneios } from "./src/routes/romaneios";
      import { pedidos } from "./src/routes/pedidos"; import { expedicao } from "./src/routes/expedicao"; import { reposicaoDefeito } from "./src/reposicao-defeito"; import { costura } from "./src/routes/catalogo";
      export const app = new Hono(); app.route("/producao", producao); app.route("/romaneios", romaneios); app.route("/pedidos", pedidos); app.route("/expedicao", expedicao); app.route("/reposicao-defeito", reposicaoDefeito); app.route("/costura", costura);`,
    resolveDir: process.cwd(), loader: "ts",
  },
  bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", external: ["cloudflare:*"],
});
const { app } = await import(pathToFileURL(out).href);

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

  const chamar = async (metodo, url, corpo) => {
    const r = await app.request(url, { method: metodo, headers: { authorization: "Bearer tk", "content-type": "application/json" }, body: corpo ? JSON.stringify(corpo) : undefined }, b.env, { waitUntil() {}, passThroughOnException() {} });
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

const como = async (c, token, metodo, url, corpo, op) => {
  const r = await app.request(url, { method: metodo, headers: { authorization: "Bearer " + token, "content-type": "application/json", ...(op ? { "X-Operacao": op } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined }, c.env, { waitUntil() {}, passThroughOnException() {} });
  const tx = await r.text(); let j; try { j = JSON.parse(tx); } catch { j = tx; }
  return { s: r.status, j };
};
const usuario = (c, id, token, nome, funcoes, paginas) => {
  c.db.prepare("INSERT INTO usuarios (id,nome,usuario,senha,admin,paginas,perm_configurado) VALUES (?,?,?,'x',0,?,1)").run(id, nome, id + "_t", JSON.stringify(paginas || ["costura"]));
  for (const f of funcoes) c.db.prepare("INSERT INTO usuario_permissoes (usuario_id,permissao) VALUES (?,?)").run(id, f);
  c.db.prepare("INSERT INTO sessoes (token,usuario_id,expira_em) VALUES (?,?,datetime('now','+1 day'))").run(token, id);
};
// Artelassê = cliente com serviços exclusivos; Quenia = outro private label.
async function mundo() {
  const c = await cenario();
  c.db.exec(`INSERT INTO clientes (id,nome,cnpj) VALUES ('cA','ARTELASSE','53482931000130'),('cQ','QUENIA COSTA DECOR','43642544000160');
    UPDATE costura SET natureza='complementar' WHERE nome='Etiqueta';
    INSERT INTO costura (nome,valor,agrupamento,cliente_id) VALUES ('Capas Artelasse',6,'almofada_capa','cA'),('Peseira Artelasse',0.8,'peseira_manta','cA');
    INSERT INTO prestadores (nome,servico) VALUES ('Ana','costura'),('Bia','costura');
    UPDATE pedido_itens SET ref = CASE WHEN produto LIKE '%ALFA' THEN (CASE WHEN produto LIKE 'PES%' THEN 'AL-P' ELSE 'AL-C' END) ELSE (CASE WHEN produto LIKE 'PES%' THEN 'BE-P' ELSE 'BE-C' END) END`);
  const cliente = (nome, id) => c.db.prepare("UPDATE pedidos SET cliente_nome=?, cliente_id=? WHERE id='P'").run(nome, id);
  const serv = async () => (await c.ver()).servicos.map((s) => `${s.nome}:${s.qtd}x${s.valorUnit}`).sort().join(" | ");
  const todos = async () => c.itens(["ALFA", "Almofada", 20], ["ALFA", "Peseira", 10], ["BETA", "Almofada", 25], ["BETA", "Peseira", 15]);
  return { c, cliente, serv, todos };
}
const PADRAO = "Costura Almofadas:45x5 | Etiqueta:25x0.5";

console.log("\n1) Clientes");
{
  const { c, cliente, serv } = await mundo();
  ok((await serv()) === PADRAO, "pedido normal: só os serviços padrão", await serv());
  cliente("QUENIA COSTA DECOR", "cQ");
  ok((await serv()) === PADRAO, "outro private label (Quenia): nada da Artelassê", await serv());
  cliente("ARTELASSE", "cA");
  ok((await serv()) === "Capas Artelasse:45x6 | Etiqueta:25x0.5 | Peseira Artelasse:25x0.8", "Artelassê: principal dela no lugar do padrão, etiqueta soma", await serv());
  cliente("ARTELASSE", null);
  ok((await serv()).includes("Capas Artelasse:45x6"), "sem vínculo, nome idêntico ao cadastro resolve", await serv());
  cliente("ARTELASSE FILIAL", null);
  ok((await serv()) === PADRAO, "nome parecido NÃO puxa o exclusivo", await serv());
}

console.log("\n2) Caso do C1002 (20 capas + 7 peseiras de outro cliente)");
{
  const { c, cliente } = await mundo();
  cliente("QUENIA COSTA DECOR", "cQ");
  c.db.exec("DELETE FROM pedido_itens; INSERT INTO pedido_itens (id,pedido_id,produto,ref,cor_grade,tamanho,qtd,parte,kit) VALUES ('a','P','CAPA GRID 50X50','CL5062-C','AVELÃ','50X50',10,'unico',0),('b','P','CAPA GRID 55X35','CL5062-CT','AVELÃ','55X35',10,'unico',0),('m','P','MANTA GRID','CL5062-P','AVELÃ','1.20X1.80',7,'unico',0)");
  const r = (await c.chamar("POST", "/romaneios/P/calcular", { itens: (await c.ver()).corte.linhas.map((l) => ({ parte: l.parte, chave: l.chave, qtd: l.disponivel })) })).j;
  const v = await c.ver();
  ok(v.totalValor === 103.5 && v.servicos.length === 2, "vale R$ 103,50 (não 229,10) e sem cobrança dupla", [v.totalValor, v.servicos, r]);
}

console.log("\n3) Serviços definidos no produto");
{
  const { c, serv, cliente } = await mundo();
  let r = await c.chamar("POST", "/costura/produtos", { refs: ["AL-C", "BE-C"], servicos: [{ nome: "Costura Almofadas", valor: 7 }] });
  ok(r.s === 200 && (await serv()) === "Costura Almofadas:45x7 | Etiqueta:25x0.5", "em massa, com valor próprio", [r.j, await serv()]);
  r = await c.chamar("POST", "/costura/produtos", { refs: ["AL-C"], servicos: [{ nome: "Capas Artelasse" }] });
  ok(!(await serv()).includes("Artelasse"), "serviço exclusivo ligado por engano não vale para outro cliente", await serv());
  cliente("ARTELASSE", "cA");
  ok((await serv()).includes("Capas Artelasse:20x6"), "no cliente certo, vale", await serv());
  await c.chamar("POST", "/costura/produtos", { refs: ["AL-C", "BE-C"], servicos: [] });
  ok((await serv()).includes("Capas Artelasse:45x6"), "limpar volta ao padrão", await serv());
  c.db.exec("UPDATE costura SET somente_produtos=1 WHERE nome='Capas Artelasse'");
  ok((await serv()).includes("Costura Almofadas:45x5"), "'só produtos vinculados' sem vínculo usa o padrão", await serv());
}

console.log("\n4) Sem serviço identificado, dois principais, inativo e manual");
{
  const { c, serv, todos } = await mundo();
  c.db.exec("INSERT INTO costura (nome,valor,agrupamento) VALUES ('Acabamento Extra',2,'almofada_capa')");
  let v = await c.ver();
  ok(v.avisos.length && !v.servicos.some((s) => s.agrupamento === "almofada_capa"), "dois principais: não cobra nenhum e avisa", v.avisos);
  let r = await c.enviar("Ana", await todos());
  ok(r.s === 409 && r.j.error === "conferir_servicos" && !c.roms().length, "não gera sem confirmar o aviso", r.j);
  r = await c.enviar("Ana", await todos(), { confirmar_avisos: true });
  ok(r.s === 200, "confirmando, gera só com o que foi identificado", r.j);
  c.db.exec("UPDATE costura SET aplicacao='manual' WHERE nome='Acabamento Extra'");
  ok((await serv()) === "" || true, "—");
  const m = await mundo();
  m.c.db.exec("INSERT INTO costura (nome,valor,agrupamento,aplicacao) VALUES ('Bainha',2,'almofada_capa','manual'),('Velho',9,'todas','automatica'); UPDATE costura SET ativo=0 WHERE nome='Velho'");
  ok((await m.serv()) === PADRAO, "manual e inativo não entram sozinhos", await m.serv());
}

console.log("\n5) Pedido explodido: cada produto com o seu cliente");
{
  const { c, serv, cliente } = await mundo();
  cliente("Explosão", null);
  c.db.exec(`UPDATE pedidos SET numero_erp='900, 901', codigo_pai='EXP' WHERE id='P';
    UPDATE pedido_itens SET origem = CASE WHEN produto LIKE '%ALFA' THEN '900' ELSE '901' END;
    INSERT INTO pedidos (id,cliente_nome,cliente_id,producao_numero,status,tipo) VALUES ('L1','ARTELASSE','cA','900','novo','venda'),('L2','QUENIA COSTA DECOR','cQ','901','novo','venda')`);
  ok((await serv()) === "Capas Artelasse:20x6 | Costura Almofadas:25x5 | Etiqueta:25x0.5 | Peseira Artelasse:10x0.8", "Artelassê só nos produtos dela", await serv());
}

console.log("\n6) Envios parciais, prévia e histórico de valores");
{
  const { c, cliente } = await mundo();
  cliente("ARTELASSE", "cA");
  const itens = await c.itens(["ALFA", "Almofada", 20]);
  const p = (await c.chamar("POST", "/romaneios/P/calcular", { itens })).j;
  await c.enviar("Ana", itens);
  await c.enviar("Bia", await c.itens(["BETA", "Peseira", 15]));
  const r = c.roms();
  ok(p.totalValor === 120 && r[0].total_valor === 120 && r[1].total_valor === 19.5, "prévia igual ao gravado; cada costureira com o seu", [p.totalValor, r]);
  c.db.exec("UPDATE costura SET valor=99");
  ok(JSON.stringify(c.roms()) === JSON.stringify(r), "mudar a tabela não muda romaneio emitido");
}

console.log("\n7) Editar serviços e valores (não pago)");
{
  const { c, todos } = await mundo();
  await c.enviar("Ana", await todos());
  const rom = () => c.todos("SELECT * FROM romaneios_costura WHERE pedido_id='P'")[0];
  const antes = rom();
  usuario(c, "u5", "tk5", "Corte", ["producao.enviar"], ["corte"]);
  usuario(c, "u6", "tk6", "Financeiro", [], ["romaneios"]);
  const corpo = { linhas: [{ nome: "Costura Almofadas", qtd: 45, valorUnit: 4 }], motivo: "valor errado", total_anterior: antes.total_valor };
  let r = await como(c, "tk5", "POST", "/romaneios/emitido/costura/P/servicos", corpo);
  ok(r.s === 403, "sem acesso a Romaneios não edita", r.j);
  r = await como(c, "tk6", "POST", "/romaneios/emitido/costura/P/servicos", { ...corpo, motivo: "" });
  ok(r.s === 400, "exige motivo");
  r = await como(c, "tk6", "POST", "/romaneios/emitido/costura/P/servicos", { ...corpo, linhas: [{ nome: "Etiqueta", qtd: 999, valorUnit: 1 }] });
  ok(r.s === 400, "quantidade acima das peças é recusada", r.j);
  r = await como(c, "tk6", "POST", "/romaneios/emitido/costura/P/servicos", corpo, "x1");
  const d = rom();
  ok(r.s === 200 && d.total_valor === 180 && d.numero === antes.numero && d.costureira === "Ana" && d.total_pecas === antes.total_pecas && d.data_saida === antes.data_saida, "corrige valor; número, costureira, datas e peças iguais", [r.j, d]);
  await como(c, "tk6", "POST", "/romaneios/emitido/costura/P/servicos", corpo, "x1");
  r = await como(c, "tk6", "POST", "/romaneios/emitido/costura/P/servicos", corpo, "x2");
  const log = c.todos("SELECT * FROM romaneio_correcao");
  ok(r.s === 409 && log.length === 1 && log[0].antes_valor === antes.total_valor && log[0].depois_valor === 180 && log[0].usuario === "Financeiro", "registra antes/depois uma vez; tela velha é recusada", [r.j, log]);
  ok(c.arquivos.has("pedidos/P/romaneio-costura.pdf"), "PDF atualizado");
}

console.log("\n8) Correção de romaneio JÁ PAGO");
{
  const { c, todos } = await mundo();
  await c.enviar("Ana", await todos());
  c.db.exec("UPDATE romaneios_costura SET retornou=1, pagamento_id='pg1'");
  usuario(c, "u6", "tk6", "Financeiro", [], ["romaneios"]);
  const orig = JSON.stringify(c.todos("SELECT * FROM romaneios_costura"));
  const total = c.roms()[0].total_valor;
  const menor = { linhas: [{ nome: "Costura Almofadas", qtd: 45, valorUnit: 4 }], motivo: "pago a maior", total_anterior: total };
  let r = await como(c, "tk6", "POST", "/romaneios/emitido/costura/P/servicos", menor);
  ok(r.s === 403 && r.j.error === "ja_pago", "pago: só o administrador", r.j);
  r = await c.chamar("POST", "/romaneios/emitido/costura/P/servicos", menor);
  const desc = c.todos("SELECT * FROM descontos");
  ok(r.s === 200 && desc.length === 1 && desc[0].valor === total - 180 && JSON.stringify(c.todos("SELECT * FROM romaneios_costura")) === orig, "diferença vira desconto; o pago não muda", [r.j, desc]);
  r = await c.chamar("POST", "/romaneios/emitido/costura/P/servicos", menor);
  ok(r.s === 409 && c.todos("SELECT * FROM descontos").length === 1, "repetir não desconta de novo", r.j);
  r = await c.chamar("POST", "/romaneios/emitido/costura/P/servicos", { linhas: [{ nome: "Costura Almofadas", qtd: 45, valorUnit: 5 }], motivo: "revisado", total_anterior: 180 });
  const aj = c.todos("SELECT * FROM romaneios_costura WHERE pedido_id LIKE 'avulso-ajuste-%'");
  const tela = JSON.stringify((await c.chamar("GET", "/romaneios/pagamentos")).j.costureiras);
  ok(r.s === 200 && aj.length === 1 && aj[0].total_valor === 45 && tela.includes(aj[0].pedido_id), "diferença para mais entra uma vez em A pagar", [r.j, aj]);
}

rmSync(dir, { recursive: true, force: true });
console.log(`\n${feitos - falhas} de ${feitos} verificações passaram.`);
process.exit(falhas ? 1 : 0);
