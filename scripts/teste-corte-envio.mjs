// Teste do envio do Corte para a Costura (correção C1014) num banco SQLite em memória, com TODAS as migrações e as
// rotas reais de produção e de romaneios. Não toca em dado real.  Rodar:  node scripts/teste-corte-envio.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const dir = resolve(".wrangler/bundle-corte");
mkdirSync(dir, { recursive: true });
const out = join(dir, "app.mjs");
buildSync({
  stdin: {
    contents: `import { Hono } from "hono"; import { producao } from "./src/routes/producao"; import { romaneios } from "./src/routes/romaneios";
      export const app = new Hono(); app.route("/producao", producao); app.route("/romaneios", romaneios);`,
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

  // serviço só entra se estiver vinculado ao produto (o gatilho cobre itens criados no meio do teste)
  const vinc = (p) => `INSERT OR IGNORE INTO costura_produto (ref,servico) SELECT 'T-'||${p}, CASE WHEN ${p} LIKE 'PES%' OR ${p} LIKE 'MANTA%' THEN 'Etiqueta' ELSE 'Costura Almofadas' END`;
  db.exec(`CREATE TRIGGER t_vinc AFTER INSERT ON pedido_itens WHEN NEW.ref IS NULL OR NEW.ref='' BEGIN
      UPDATE pedido_itens SET ref='T-'||NEW.produto WHERE id=NEW.id; ${vinc("NEW.produto")}; END;
    UPDATE pedido_itens SET ref='T-'||produto WHERE ref IS NULL OR ref='';
    INSERT OR IGNORE INTO costura_produto (ref,servico) SELECT DISTINCT ref, CASE WHEN produto LIKE 'PES%' OR produto LIKE 'MANTA%' THEN 'Etiqueta' ELSE 'Costura Almofadas' END FROM pedido_itens`);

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

console.log("\n1) Parte 1 chega antes da Parte 2");
{
  const c = await cenario({ 1: ["passadoria", "pronto"], 2: ["tecelagem", "fazendo"] });
  await c.chegar(1);
  let v = await c.ver();
  ok(v.corte.disponivel === 30 && v.totalPecas === 30, "só a Parte 1 disponível (30); o que está na Tecelagem não entra", v.corte.disponivel);
  const r = await c.enviar("Nice");
  ok(r.s === 200 && r.j.totalPecas === 30, "enviar leva as 30", r.j);
  ok((await c.lista("corte")).cartoes === 0, "pedido saiu do Corte");
  ok((await c.lista("tecelagem")).pecas === 40, "Parte 2 continua na Tecelagem com 40");
  await c.chamar("POST", "/producao/P/parte-2", { setor: "passadoria", status: "aguardando" });
  await c.chegar(2);
  const l = await c.lista("corte");
  ok(l.pecas === 40, "peças novas chegam: pedido volta ao Corte só com as 40", l.pecas);
  const r2 = await c.enviar("Maria");
  ok(r2.s === 200 && r2.j.totalPecas === 40, "envia as 40", r2.j);
  const roms = c.roms();
  ok(roms.length === 2 && roms[0].costureira === "Nice" && roms[0].total_pecas === 30 && roms[1].costureira === "Maria" && roms[1].numero === "C2000/2", "2 romaneios, o primeiro não foi sobrescrito", roms);
  ok(roms[0].total_valor + roms[1].total_valor === VALOR_TUDO, "valores somam o pedido inteiro (sem pagar duas vezes)", roms.map((x) => x.total_valor));
  ok((await c.lista("corte")).cartoes === 0 && c.onde().costura === 70, "nada preso no Corte; 70 na Costura", c.onde());
}

console.log("\n2) Parte 2 chega antes da Parte 1");
{
  const c = await cenario({ 1: ["tecelagem", "aguardando"], 2: ["passadoria", "pronto"] });
  await c.chegar(2);
  ok((await c.ver()).corte.disponivel === 40, "só a Parte 2 disponível");
  ok((await c.enviar("Nice")).j.totalPecas === 40, "envia 40");
  ok((await c.lista("corte")).cartoes === 0 && c.onde().tecelagem === 30, "sai do Corte; Parte 1 segue na Tecelagem", c.onde());
}

console.log("\n3) Duas partes juntas: envio completo (o problema do Fratelli)");
{
  const c = await cenario();
  ok((await c.ver()).corte.disponivel === 70, "70 disponíveis somando P1 e P2");
  const r = await c.enviar("Nice");
  ok(r.s === 200 && r.j.totalPecas === 70 && r.j.totalValor === VALOR_TUDO, "um romaneio com as 70", r.j);
  ok(c.onde().costura === 70 && !c.onde().corte, "as DUAS partes foram para a Costura", c.onde());
  ok((await c.lista("corte")).cartoes === 0 && (await c.lista("costura")).pecas === 70, "listas: Corte vazio, Costura 70");
  const ops = c.todos("SELECT parte, operador, setor, status FROM producao WHERE pedido_id='P'"); ok(ops.every((x) => x.operador === "Nice" && x.status === "fazendo"), "costureira registrada nas duas partes", ops);
}

console.log("\n4 e 5) Parcial de uma parte, depois parcial com as duas, depois o resto");
{
  const c = await cenario();
  let r = await c.enviar("Nice", await c.itens(["ALFA", "Peseira", 10]));
  ok(r.s === 200 && r.j.totalPecas === 10, "parcial de uma parte: 10", r.j);
  ok(c.onde().corte === 60 && c.onde().costura === 10 && (await c.lista("corte")).pecas === 60, "Corte fica com 60", c.onde());
  r = await c.enviar("Maria", await c.itens(["ALFA", "Almofada", 20], ["BETA", "Peseira", 15]));
  ok(r.s === 200 && r.j.totalPecas === 35, "parcial misturando lotes de P1 e P2: 35", r.j);
  ok((await c.lista("corte")).pecas === 25 && c.onde().costura === 45, "Corte 25, Costura 45", c.onde());
  const v = await c.ver();
  ok(v.corte.disponivel === 25, "disponível desconta o que já foi", v.corte.disponivel);
  r = await c.enviar("Joana");
  ok(r.s === 200 && r.j.totalPecas === 25, "o resto: 25", r.j);
  const roms = c.roms();
  ok(roms.length === 3 && roms.reduce((s, x) => s + x.total_pecas, 0) === 70, "3 romaneios (3 costureiras) somando 70", roms);
  ok(roms.reduce((s, x) => s + x.total_valor, 0) === VALOR_TUDO, "valores somam o pedido inteiro");
  ok((await c.lista("corte")).cartoes === 0 && c.onde().costura === 70, "nada preso no Corte", c.onde());
}

console.log("\n7) Peças novas depois do primeiro envio");
{
  const c = await cenario({ 1: ["corte", "pronto"], 2: ["passadoria", "pronto"] });
  await c.enviar("Nice", await c.itens(["ALFA", "Peseira", 10]));
  await c.chamar("POST", "/producao/P/parte-2", { setor: "corte", status: "aguardando" });
  let v = await c.ver();
  ok(v.corte.disponivel === 20, "a Parte 2 chegou mas ainda não foi cortada: não entra", v.corte.disponivel);
  await c.chamar("POST", "/producao/P/parte-2", { status: "fazendo" });
  await c.chamar("POST", "/producao/P/parte-2", { status: "pronto" });
  v = await c.ver();
  ok(v.corte.disponivel === 60, "cortada: disponível = 20 + 40", v.corte.disponivel);
  ok((await c.enviar("Nice")).j.totalPecas === 60 && c.onde().costura === 70, "envia tudo", c.onde());
}

console.log("\n8) Parte enviada em fatias da Costura para a Revisão, com saldo ainda no Corte");
{
  const c = await cenario();
  await c.enviar("Nice", await c.itens(["ALFA", "Peseira", 10]));
  const costura = await c.lista("costura");
  const fatia = costura.cards.find((x) => x.rom_id); // a linha é a do romaneio
  ok(fatia && costura.pecas === 10, "Costura mostra as 10", costura.cards);
  const r = await c.chamar("POST", `/producao/P/${encodeURIComponent(fatia.parte)}`, { setor: "revisao", status: "aguardando" });
  ok(r.s === 200, "as 10 seguem para a Revisão", r.j);
  ok((await c.lista("revisao")).pecas === 10 && (await c.lista("corte")).pecas === 60, "Revisão 10, Corte 60", c.onde());
  await c.enviar("Maria");
  ok(c.onde().costura === 60 && c.onde().revisao === 10 && !c.onde().corte, "o resto vai à Costura; as 10 não voltam nem contam de novo", c.onde());
}

console.log("\n9) Romaneio duplicado");
{
  const c = await cenario();
  const [a, b] = await Promise.all([c.enviar("Nice"), c.enviar("Maria")]);
  ok([a.s, b.s].sort().join() === "200,409", "dois envios ao mesmo tempo: só um passa", [a, b].map((x) => [x.s, x.j.msg]));
  ok(c.roms().length === 1 && c.onde().costura === 70, "um romaneio, 70 peças (não 140)", c.onde());
  const d = await c.enviar("Nice");
  ok(d.s === 409 && c.roms().length === 1 && c.onde().costura === 70, "repetir depois: recusado", d.j);
}

console.log("\n10) Falha no meio da confirmação");
{
  const c = await cenario();
  c.db.exec("CREATE TRIGGER falha BEFORE INSERT ON producao_eventos WHEN NEW.setor='costura' AND NEW.parte='parte-2' BEGIN SELECT RAISE(ABORT, 'queda simulada'); END");
  const r = await c.enviar("Nice");
  ok(r.s >= 400, "o envio falha", r.s);
  ok(c.roms().length === 0 && c.onde().corte === 70 && !c.onde().costura && c.todos("SELECT * FROM romaneio_linhas").length === 0 && c.todos("SELECT * FROM producao_envios").length === 0, "NADA foi gravado: sem romaneio, 70 no Corte", c.onde());
  c.db.exec("DROP TRIGGER falha");
  ok((await c.enviar("Nice")).s === 200 && c.onde().costura === 70, "tentando de novo, funciona");
}

console.log("\n11) Proteções");
{
  const c = await cenario();
  ok((await c.enviar("")).s === 400, "sem costureira: recusado");
  const pv = await c.enviar("Nice", undefined, { registrar: false });
  ok(pv.s === 200 && c.roms().length === 0 && c.onde().corte === 70, "visualizar/imprimir não grava nem movimenta");
  const x = await c.itens(["ALFA", "Peseira", 11]);
  ok((await c.enviar("Nice", x)).s === 409 && c.onde().corte === 70, "mais do que há na linha: recusado");
  const menos = await c.enviar("Nice", await c.itens(["ALFA", "Peseira", 4]));
  ok(menos.s === 409 && menos.j.error === "lote_inteiro" && c.onde().corte === 70, "MENOS que o lote: recusado", menos.j);
  const rep = await c.itens(["ALFA", "Peseira", 10]);
  ok((await c.enviar("Nice", [...rep, ...rep])).s === 409 && c.onde().corte === 70, "mesmo lote duas vezes no mesmo envio: recusado");
  const ed = await c.enviar("Nice", undefined, { servicos: [{ nome: "Etiqueta", qtd: 1 }] });
  ok(ed.s === 409 && c.roms().length === 0 && c.onde().corte === 70, "quantidade do romaneio digitada à mão: recusada", ed.j);
  c.db.exec("UPDATE producao SET bloqueado=1 WHERE parte='parte-2'");
  ok((await c.enviar("Nice")).s === 423 && c.onde().corte === 70, "parte retida no PCP: nada anda");
}

console.log("\n12) Pedido já preso (romaneio antigo cobre as duas partes, só uma saiu) — situação do C1014");
{
  const c = await cenario();
  c.db.prepare("INSERT INTO romaneios_costura (pedido_id,numero,cliente,total_pecas,total_valor,data_saida,servicos) VALUES ('P','C2000','Cliente Teste',70,?, '2026-12-10','[]')").run(VALOR_TUDO);
  await c.chamar("POST", "/producao/P/parte-1", { setor: "costura", status: "fazendo", operador: "Nice" });
  const v = await c.ver();
  ok(v.corte.disponivel === 40 && v.corte.noRomaneio?.pecas === 40, "avisa que as 40 já constam no romaneio", v.corte.noRomaneio);
  const r = await c.enviar("Nice");
  ok(r.s === 200 && r.j.semNovoRomaneio, "envia sem criar outro romaneio", r.j);
  const roms = c.roms();
  ok(roms.length === 1 && roms[0].total_valor === VALOR_TUDO && roms[0].costureira === "Nice", "mesmo romaneio, mesmo valor, costureira preenchida", roms);
  ok(c.onde().costura === 70 && (await c.lista("corte")).cartoes === 0, "saiu do Corte", c.onde());
}

console.log("\n13) Costureira devolve ao Corte: reenviar não cria pagamento em dobro");
{
  const c = await cenario();
  await c.enviar("Nice");
  for (const n of [1, 2]) await c.chamar("POST", `/producao/P/parte-${n}`, { setor: "corte", status: "pronto" });
  const v = await c.ver();
  ok(v.corte.disponivel === 70 && v.corte.noRomaneio?.pecas === 70, "voltou: 70 no Corte, já constam no romaneio", v.corte);
  ok((await c.enviar("Nice")).s === 200 && c.roms().length === 1 && c.onde().costura === 70, "reenvia sob o mesmo romaneio", c.onde());
}

console.log("\n14) Envio parcial da Tecelagem: só o lote inteiro");
{
  const c = await cenario({ 1: ["tecelagem", "fazendo"], 2: ["tecelagem", "aguardando"] });
  const linhas = (await c.ver()).corte.linhas;
  const pes = linhas.find((l) => l.parte === "parte-1" && l.tipo === "Peseira"), alm = linhas.find((l) => l.parte === "parte-1" && l.tipo !== "Peseira");
  const mandar = (corpo) => c.chamar("POST", "/producao/P/parte-1/enviar-parcial", corpo);
  ok((await mandar({ pecas: 7 })).s === 400, "sem escolher o lote (só um número): recusado");
  ok((await mandar({ rotulo: pes.chave, pecas: 4 })).j.error === "lote_inteiro" && c.onde().tecelagem === 70, "menos que o lote: recusado");
  ok((await mandar({ rotulo: pes.chave, pecas: 11 })).j.error === "lote_inteiro" && c.onde().tecelagem === 70, "mais que o lote: recusado");
  const [a, b] = await Promise.all([mandar({ rotulo: pes.chave, pecas: 10 }), mandar({ rotulo: pes.chave, pecas: 10 })]);
  ok([a.s, b.s].sort().join() === "200,409" && c.onde().passadoria === 10 && c.onde().tecelagem === 60, "dois cliques ao mesmo tempo: o lote sai uma vez só", [a.j, b.j, c.onde()]);
  ok((await mandar({ rotulo: pes.chave })).s === 409 && c.onde().passadoria === 10, "repetir depois: recusado");
  ok((await mandar({ rotulo: alm.chave })).s === 200 && c.onde().passadoria === 30 && c.onde().tecelagem === 40, "o outro lote vai inteiro, mesmo sem o número", c.onde());
}

console.log("\n15) Do Corte para a Costura só pelo romaneio");
{
  const c = await cenario();
  const l = (await c.ver()).corte.linhas.find((x) => x.parte === "parte-1");
  const r = await c.chamar("POST", "/producao/P/parte-1/enviar-parcial", { rotulo: l.chave });
  ok(r.s === 409 && r.j.error === "use_romaneio" && c.onde().corte === 70, "envio por fora do romaneio: recusado", r.j);
}

console.log("\n16) Nenhum setor aceita fração, mesmo chamando o servidor direto");
for (const setor of ["tecelagem", "passadoria", "costura", "revisao"]) {
  const c = await cenario({ 1: [setor, "fazendo"], 2: [setor, "aguardando"] });
  const l = (await c.ver()).corte.linhas.find((x) => x.parte === "parte-1" && x.tipo === "Peseira");
  const a = await c.chamar("POST", "/producao/P/parte-1/enviar-parcial", { pecas: 3 });
  const b = await c.chamar("POST", "/producao/P/parte-1/enviar-parcial", { pecas: 3, rotulo: l.chave });
  const d = await c.chamar("POST", "/producao/P/parte-1/enviar-parcial", { pecas: 3, rotulo: "AREIA" });
  ok(a.s === 400 && b.s === 409 && d.s === 409 && c.onde()[setor] === 70, setor + ": número solto, fração do lote e fração da cor recusados", [a.s, b.s, d.s, c.onde()]);
}

console.log("\n17) Remessa parcial (fatia): dois cliques não duplicam");
{
  const c = await cenario();
  await c.enviar("Nice", await c.itens(["ALFA", "Peseira", 10]));
  const fatia = (await c.lista("costura")).cards.find((x) => x.rom_id);
  const ir = () => c.chamar("POST", `/producao/P/${encodeURIComponent(fatia.parte)}`, { setor: "revisao", status: "aguardando" });
  const [a, b] = await Promise.all([ir(), ir()]);
  ok([a.s, b.s].sort().join() === "200,409" && c.onde().revisao === 10 && c.onde().corte === 60, "só uma passa; Revisão fica com 10 (não 20)", [a.j, b.j, c.onde()]);
}

console.log("\n18) Explosão: o vínculo e as quantidades de cada pedido são preservados");
{
  const c = await cenario();
  c.db.exec("UPDATE pedidos SET numero_erp='1001, 1002' WHERE id='P'");
  c.db.exec("UPDATE pedido_itens SET origem='1001'");
  c.db.exec("INSERT INTO pedido_itens (id,pedido_id,produto,cor_grade,tamanho,qtd,parte,kit,origem) VALUES ('x1','P','PESEIRA ALFA','AREIA','70X220',4,'unico',0,'1002')");
  c.db.exec("UPDATE producao SET pecas=34 WHERE parte='parte-1'; UPDATE producao SET pecas=34 WHERE parte='parte-1'");
  const r = await c.enviar("Nice", await c.itens(["ALFA", "Peseira", 14]));
  ok(r.s === 200 && r.j.totalPecas === 14, "o lote agrupado vai inteiro (10 + 4 = 14)", r.j);
  const orig = (tab) => c.todos(`SELECT origens FROM ${tab} WHERE pedido_id='P' AND origens IS NOT NULL`).map((x) => x.origens);
  ok(orig("romaneio_linhas")[0] === '{"1001":10,"1002":4}' && orig("producao_envios")[0] === '{"1001":10,"1002":4}', "movimentação guarda quanto é de cada pedido", [orig("romaneio_linhas"), orig("producao_envios")]);
  const antes = JSON.stringify(c.onde());
  const dm = await c.chamar("POST", "/producao/P/parte-1/desmembrar");
  const rt = await c.chamar("POST", "/producao/retirar-explosao/P/1002");
  ok(dm.s === 400 && rt.s === 400 && JSON.stringify(c.onde()) === antes, "com peças em dois setores, não separa (senão voltariam de setor)", [dm.j, rt.j, c.onde()]);
  await c.enviar("Nice");
  ok((await c.chamar("POST", "/producao/P/parte-1/desmembrar")).s === 200, "com tudo junto de novo, separa por pedido");
  const cards = c.todos("SELECT parte, pecas, setor FROM producao WHERE pedido_id='P' AND parte LIKE 'parte-1#%' ORDER BY parte");
  ok(JSON.stringify(cards) === '[{"parte":"parte-1#1001","pecas":30,"setor":"costura"},{"parte":"parte-1#1002","pecas":4,"setor":"costura"}]', "cada pedido com a sua quantidade, no setor certo", cards);
}

console.log("\n19) Editar itens: inclui serviço adicional; quantidade dos produtos travada");
{
  const c = await cenario();
  const base = (await c.ver()).servicos.map((s) => ({ nome: s.nome, qtd: s.qtd }));
  const tentar = (servicos) => c.enviar("Nice", undefined, { servicos });
  ok((await tentar(base.map((s, i) => (i ? s : { ...s, qtd: s.qtd - 1 })))).s === 409, "diminuir a quantidade de um produto: recusado");
  ok((await tentar(base.map((s, i) => (i ? s : { ...s, qtd: s.qtd + 1 })))).s === 409, "aumentar: recusado");
  ok((await tentar(base.slice(1))).s === 409, "remover o serviço de um produto: recusado");
  ok((await tentar([...base, { nome: "Inventado", qtd: 1 }])).s === 409 && c.roms().length === 0 && c.onde().corte === 70, "serviço fora do cadastro: recusado, nada gravado");
  const r = await tentar([...base, { nome: base[0].nome, qtd: 3 }]);
  const rom = c.roms()[0];
  const unit = c.todos("SELECT valor FROM costura WHERE nome='" + base[0].nome + "'")[0].valor;
  ok(r.s === 200 && rom.total_pecas === 70 && rom.total_valor === VALOR_TUDO + 3 * unit && c.onde().costura === 70, "serviço adicional entra no valor; peças e saldos iguais", [r.j, rom]);
  ok(r.j.servicos.some((s) => s.nome === base[0].nome + " (adicional)" && s.qtd === 3), "sai como linha própria, marcada como adicional", r.j.servicos);
}

console.log("\n20) Revisão: partes revisadas separadamente; Expedição só com o pedido reunido");
{
  const c = await cenario({ 1: ["revisao", "fazendo"], 2: ["costura", "fazendo"] });
  const manda = (n) => c.chamar("POST", "/producao/P/parte-" + n, { setor: "expedicao", status: "aguardando" });
  const parte = (n) => c.todos("SELECT setor,status FROM producao WHERE parte='parte-" + n + "'")[0];
  let r = await manda(1);
  ok(r.s === 409 && /Parte 2/.test(r.j.aguardando || "") && parte(1).setor === "revisao" && parte(1).status === "pronto", "Parte 1 revisada espera na Revisão", [r.j, parte(1)]);
  r = await manda(1);
  ok(r.s === 409 && parte(1).setor === "revisao", "insistir não manda para a Expedição", r.j);
  await c.chamar("POST", "/producao/P/parte-2", { setor: "revisao", status: "aguardando" });
  r = await manda(2);
  ok(r.s === 409, "parte que chegou mas ainda não foi revisada não sai", r.j);
  await c.chamar("POST", "/producao/P/parte-2", { status: "fazendo" });
  r = await manda(2);
  ok(r.s === 200 && !r.j.aguardando && parte(1).setor === "expedicao" && parte(2).setor === "expedicao", "última revisada: as duas vão juntas", [r.j, parte(1), parte(2)]);
}
{
  const c = await cenario({ 1: ["revisao", "fazendo"], 2: ["revisao", "fazendo"] });
  const manda = (n) => c.chamar("POST", "/producao/P/parte-" + n, { setor: "expedicao", status: "aguardando" });
  const a = await manda(1), b = await manda(2);
  ok(a.s === 409 && b.s === 200 && c.todos("SELECT 1 FROM producao WHERE setor='expedicao'").length === 2, "as duas já na Revisão não travam uma à outra", [a.j, b.j]);
}

console.log("\n21) Várias costureiras: retorno e revisão independentes por romaneio");
{
  const c = await cenario();
  await c.enviar("Ana", await c.itens(["ALFA", "Almofada", 20]));
  await c.enviar("Bia", await c.itens(["ALFA", "Peseira", 10]));
  await c.enviar("Cida", await c.itens(["BETA", "Almofada", 25], ["BETA", "Peseira", 15]));
  const lista = async (setor) => (await c.chamar("GET", "/producao?setor=" + setor)).j.filter((x) => x.pedido_id === "P").sort((a, b) => a.parte.localeCompare(b.parte));
  const acao = (parte, corpo) => c.chamar("POST", "/producao/P/" + encodeURIComponent(parte), corpo);
  const retorno = (rom, v = true) => c.chamar("POST", "/romaneios/emitido/costura/" + rom + "/retorno", { retornou: v, usuario: "Teste" });
  const rom = (id) => c.todos("SELECT retornou,rev_status,rev_por,total_pecas FROM romaneios_costura WHERE pedido_id='" + id + "'")[0];
  const noSetor = () => c.todos("SELECT setor, SUM(pecas) AS p FROM producao_pecas WHERE pedido_id='P' GROUP BY setor").reduce((o, x) => ((o[x.setor] = x.p), o), {});

  let l = await lista("costura");
  ok(l.length === 3 && l.map((x) => x.costureira).join() === "Ana,Bia,Cida" && l.map((x) => x.pecas).join() === "20,10,40", "Costura: uma linha por romaneio, com a costureira", l.map((x) => [x.parte, x.costureira, x.pecas]));
  let r = await acao("parte-1@rom1", { setor: "revisao", status: "aguardando" });
  ok(r.s === 200 && noSetor().revisao === 20 && noSetor().costura === 50 && rom("P").retornou === 1 && rom("P~2").retornou === 0, "Finalizar da Ana leva só as peças dela", [r.j, noSetor()]);
  r = await acao("parte-1@rom1", { setor: "revisao", status: "aguardando" });
  ok(noSetor().revisao === 20 && noSetor().costura === 50, "segundo clique não duplica", [r.j, noSetor()]);
  l = await lista("revisao");
  ok(l.length === 1 && l[0].rom_id === "P" && l[0].pecas === 20 && l[0].status === "aguardando" && l[0].costureira === "Ana", "Revisão recebe sem esperar as outras", l);
  r = await acao("parte-1@rom1", { setor: "expedicao", status: "aguardando" });
  ok(r.s === 409, "não envia sem revisar", r.j);
  await acao("parte-1@rom1", { status: "fazendo", operador: "Rev 1" });
  r = await retorno("P", false);
  ok(r.s === 409 && noSetor().revisao === 20, "retorno não se desfaz com a revisão começada", r.j);
  r = await acao("parte-1@rom1", { setor: "expedicao", status: "aguardando" });
  ok(r.s === 200 && /Bia/.test(r.j.aguardando || "") && /Cida/.test(r.j.aguardando) && !noSetor().expedicao && rom("P").rev_status === "revisada", "revisada espera as outras costureiras", r.j);

  r = await retorno("P~2");
  ok(r.s === 200 && noSetor().revisao === 30 && noSetor().costura === 40, "retorno pelo leitor/Romaneios move só o romaneio dele", [r.j, noSetor()]);
  l = await lista("revisao");
  ok(l.length === 2 && l[0].status === "pronto" && l[1].status === "aguardando", "a revisada continua revisada; a nova entra a revisar", l.map((x) => [x.rom_id, x.status]));
  r = await retorno("P~2", false);
  ok(r.s === 200 && noSetor().revisao === 20 && noSetor().costura === 50 && rom("P~2").retornou === 0, "desfazer o retorno devolve à costureira", [r.j, noSetor()]);
  await retorno("P~2"); await retorno("P~2");
  ok(noSetor().revisao === 30, "retorno repetido não duplica", noSetor());
  const det = (await c.chamar("GET", "/producao/P/parte-1@rom2")).j;
  ok(det.pecas === 10 && det.blocos.flatMap((b) => b.sizes).reduce((t, s) => t + s.qtd, 0) === 10, "detalhe mostra só os lotes do romaneio", det.blocos);
  await acao("parte-1@rom2", { status: "defeito" });
  l = await lista("revisao");
  ok(l[1].status === "defeito" && l[0].status === "pronto" && l[1].costureira === "Bia", "defeito fica no romaneio de quem costurou", l.map((x) => [x.costureira, x.status]));
  await acao("parte-1@rom2", { status: "fazendo", operador: "Rev 2" });
  r = await acao("parte-1@rom2", { setor: "expedicao", status: "aguardando" });
  ok(r.s === 200 && /Cida/.test(r.j.aguardando || "") && !noSetor().expedicao, "Parte 1 completa ainda espera a Parte 2", r.j);
  r = await acao("parte-1", { setor: "expedicao", status: "aguardando" });
  ok(r.s === 409 && !noSetor().expedicao, "o cartão inteiro não passa por cima", r.j);

  await acao("parte-2@rom3", { setor: "revisao", status: "aguardando" });
  l = await lista("revisao");
  ok(l.length === 3 && l.reduce((t, x) => t + x.pecas, 0) === 70, "tudo na Revisão, uma linha por romaneio", l.map((x) => [x.parte, x.pecas, x.status]));
  await acao("parte-2@rom3", { status: "fazendo", operador: "Rev 1" });
  r = await acao("parte-2@rom3", { setor: "expedicao", status: "aguardando" });
  const exp = () => c.todos("SELECT parte,setor,pecas FROM producao WHERE pedido_id='P' ORDER BY parte");
  ok(r.s === 200 && !r.j.aguardando && exp().every((x) => x.setor === "expedicao") && noSetor().expedicao === 70 && Object.keys(noSetor()).length === 1, "pedido completo e revisado segue inteiro", [r.j, exp(), noSetor()]);
  // desfazer o último envio (como a tela faz) e enviar de novo
  await acao("parte-2@rom3", { setor: "revisao", status: "fazendo" });
  for (const parte of r.j.juntou) await acao(parte, { status: "pronto", setor: "revisao" });
  ok(noSetor().revisao === 70, "desfazer traz o pedido de volta à Revisão", noSetor());
  r = await acao("parte-2@rom3", { setor: "expedicao", status: "aguardando" });
  ok(r.s === 200 && noSetor().expedicao === 70, "e envia de novo", [r.j, noSetor()]);
  ok(c.todos("SELECT COUNT(*) AS n FROM romaneios_costura")[0].n === 3 && c.todos("SELECT SUM(qtd) AS q FROM romaneio_linhas")[0].q === 70, "nenhum registro duplicado");
}
{
  const c = await cenario();
  await c.enviar("Ana", await c.itens(["ALFA", "Almofada", 20], ["ALFA", "Peseira", 10]));
  await c.enviar("Bia", await c.itens(["BETA", "Almofada", 25], ["BETA", "Peseira", 15]));
  c.db.exec("UPDATE producao SET bloqueado=1 WHERE pedido_id='P' AND parte='parte-1'");
  let r = await c.chamar("POST", "/romaneios/emitido/costura/P/retorno", { retornou: true });
  ok(r.s === 423, "pedido retido no PCP não anda", r.j);
  c.db.exec("UPDATE producao SET bloqueado=0");
  r = await c.chamar("POST", "/producao/P/parte-1", { setor: "revisao", status: "aguardando" });
  ok(r.s === 200 && c.todos("SELECT retornou FROM romaneios_costura WHERE pedido_id='P'")[0].retornou === 1 && c.todos("SELECT retornou FROM romaneios_costura WHERE pedido_id='P~2'")[0].retornou === 0, "cartão inteiro finalizado marca o retorno só do romaneio dele", r.j);
  c.db.exec("DELETE FROM romaneio_linhas");
  const antes = JSON.stringify(c.todos("SELECT * FROM producao_pecas"));
  r = await c.chamar("POST", "/romaneios/emitido/costura/P~2/retorno", { retornou: true });
  ok(r.s === 200 && JSON.stringify(c.todos("SELECT * FROM producao_pecas")) === antes, "romaneio antigo (sem lotes) só registra o retorno", r.j);
}

console.log("\n22) Defeito na Revisão volta à MESMA costureira, no MESMO romaneio, sem pagar duas vezes");
{
  const c = await cenario();
  await c.enviar("Ana", await c.itens(["ALFA", "Almofada", 20], ["ALFA", "Peseira", 10]));
  await c.enviar("Bia", await c.itens(["BETA", "Almofada", 25], ["BETA", "Peseira", 15]));
  const rom = (id) => c.todos("SELECT costureira,retornou,rev_status FROM romaneios_costura WHERE pedido_id='" + id + "'")[0];
  const acao = (parte, corpo) => c.chamar("POST", "/producao/P/" + encodeURIComponent(parte), corpo);
  const noSetor = () => c.todos("SELECT setor, SUM(pecas) AS p FROM producao_pecas WHERE pedido_id='P' GROUP BY setor").reduce((o, x) => ((o[x.setor] = x.p), o), {});
  const lista = async (s) => (await c.chamar("GET", "/producao?setor=" + s)).j.filter((x) => x.pedido_id === "P");
  const aPagar = async (nome) => (await c.chamar("GET", "/romaneios/pagamento?tipo=costura")).j.grupos.find((g) => g.costureira === nome);
  ok((await aPagar("Ana")).totalPecas === 0, "nada a pagar antes de devolver");
  await acao("parte-1@rom1", { setor: "revisao", status: "aguardando" });
  const pago = await aPagar("Ana");
  ok(pago.totalPecas === 30 && (await aPagar("Bia")).totalPecas === 0, "só o romaneio devolvido entra no pagamento", [pago.totalPecas]);
  await acao("parte-1@rom1", { status: "fazendo", operador: "Rev 1" });
  let r = await acao("parte-1@rom1", { setor: "costura", status: "defeito", operador: "Outra" });
  ok(r.s === 200 && noSetor().costura === 70 && !noSetor().revisao && rom("P").retornou === 0 && rom("P").rev_status === "defeito" && rom("P").costureira === "Ana", "defeito devolve o romaneio à costureira dele", [r.j, noSetor(), rom("P")]);
  const l = await lista("costura");
  ok(l.find((x) => x.rom_id === "P")?.status === "defeito" && l.find((x) => x.rom_id === "P~2")?.status === "fazendo", "só ele aparece como defeito na Costura", l.map((x) => [x.rom_id, x.status]));
  ok((await aPagar("Ana")).totalPecas === 0, "com defeito não conta como devolvido");
  r = await acao("parte-1@rom1", { setor: "expedicao", status: "aguardando" });
  ok(!noSetor().expedicao, "Expedição segue travada", r.j);
  await acao("parte-1@rom1", { setor: "revisao", status: "aguardando" });
  ok(rom("P").retornou === 1 && rom("P").rev_status === "a_revisar" && (await aPagar("Ana")).totalPecas === 30 && c.todos("SELECT COUNT(*) AS n FROM romaneios_costura")[0].n === 2, "devolveu de novo: paga uma vez só");
  ok(c.todos("SELECT COUNT(*) AS n FROM producao_eventos WHERE pedido_id='P' AND status='defeito' AND operador='Ana'")[0].n === 1, "o defeito fica no histórico com a costureira");
  r = await acao("parte-1@rom1", { setor: "fiscal", status: "aguardando" });
  ok(r.s === 409, "linha de romaneio não pula para o Fiscal", r.j);
}

rmSync(dir, { recursive: true, force: true });
console.log(`\n${feitos - falhas} de ${feitos} verificações passaram.`);
process.exit(falhas ? 1 : 0);
