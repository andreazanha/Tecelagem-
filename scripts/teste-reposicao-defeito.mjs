// Reposição por defeito: pedidos fictícios num banco em memória.
// Rotas reais. Não toca em dado real.  Rodar:  node scripts/teste-reposicao-defeito.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const dir = resolve(".wrangler/bundle-repdef");
mkdirSync(dir, { recursive: true });
const out = join(dir, "app.mjs");
buildSync({
  stdin: {
    contents: `import { Hono } from "hono"; import { producao } from "./src/routes/producao"; import { romaneios } from "./src/routes/romaneios";
      import { pedidos } from "./src/routes/pedidos"; import { expedicao } from "./src/routes/expedicao"; import { reposicaoDefeito } from "./src/reposicao-defeito";
      export const app = new Hono(); app.route("/producao", producao); app.route("/romaneios", romaneios); app.route("/pedidos", pedidos); app.route("/expedicao", expedicao); app.route("/reposicao-defeito", reposicaoDefeito);`,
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

  // serviço só entra se estiver vinculado ao produto
  db.exec(`UPDATE pedido_itens SET ref = (CASE WHEN produto LIKE 'PES%' THEN 'PES-' ELSE 'ALM-' END) || upper(substr(produto, instr(produto,' ')+1)) WHERE ref IS NULL OR ref='';
    INSERT OR IGNORE INTO costura_produto (ref,servico) SELECT DISTINCT ref, CASE WHEN produto LIKE 'PES%' OR produto LIKE 'MANTA%' THEN 'Etiqueta' ELSE 'Costura Almofadas' END FROM pedido_itens WHERE ref IS NOT NULL`);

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
const base = async () => {
  const c = await cenario();
  await c.enviar("Ana", await c.itens(["ALFA", "Almofada", 20], ["ALFA", "Peseira", 10]));
  await c.enviar("Bia", await c.itens(["BETA", "Almofada", 25], ["BETA", "Peseira", 15]));
  usuario(c, "u2", "tk2", "Costura", ["producao.defeito", "producao.iniciar", "producao.enviar", "producao.voltar", "producao.finalizar"]);
  usuario(c, "u3", "tk3", "Qualquer", []);
  const resp = await como(c, "tk", "GET", "/reposicao-defeito/pedido/P");
  const dados = resp.j; if (!dados.produtos) console.log("RESPOSTA", resp.s, JSON.stringify(resp.j).slice(0, 600));
  const alfa = dados.produtos.find((p) => /ALFA/i.test(p.produto) && /45/.test(p.tamanho));
  const beta = dados.produtos.find((p) => /BETA/i.test(p.produto) && /70/.test(p.tamanho));
  return { c, dados, alfa, beta, codigos: () => c.todos("SELECT codigo, bipado_em FROM peca_codigo WHERE pedido_id='P' AND nivel='peca' ORDER BY codigo") };
};
const pedir = (c, tk, codigos, extra = {}, op) => como(c, tk, "POST", "/reposicao-defeito", { pedido_id: "P", codigos, tipo: "descarte", motivo: "Ponto falhado", setor_identificado: "costura", setor_inicio: "tecelagem", ...extra }, op);
const mover = (c, id, acao, de, extra = {}, op) => como(c, "tk", "POST", `/reposicao-defeito/${id}/mover`, { acao, de, ...extra }, op);
const ateConcluir = async (c, id, de) => {
  const s = ["tecelagem", "passadoria", "corte", "costura", "revisao"];
  for (let i = s.indexOf(de); i < 4; i++) await mover(c, id, "enviar", s[i]);
  return mover(c, id, "concluir", "revisao");
};
const retrato = (c) => JSON.stringify([c.todos("SELECT * FROM pedido_itens ORDER BY id"), c.todos("SELECT pedido_id,parte,setor,status,pecas FROM producao ORDER BY parte"), c.todos("SELECT pedido_id,total_pecas,total_valor,costureira FROM romaneios_costura WHERE pedido_id NOT LIKE 'avulso%' ORDER BY pedido_id"), c.todos("SELECT * FROM pedidos")]);

console.log("\n1) Solicitar, aprovar e nada do pedido mudar");
{
  const { c, dados, alfa, beta, codigos } = await base();
  ok(dados.elegivel && alfa.original === 20 && beta.original === 15 && alfa.repostas === 0, "a janela traz produtos e quantidades", dados.produtos);
  const antes = retrato(c), total = codigos().length;
  const sel = [alfa.pecas[0].codigo, alfa.pecas[1].codigo, beta.pecas[0].codigo];
  let r = await pedir(c, "tk3", sel);
  ok(r.s === 403, "sem permissão não solicita", r.j);
  r = await pedir(c, "tk2", sel, { aprovar: true });
  ok(r.s === 403, "quem não libera no PCP não aprova direto", r.j);
  r = await pedir(c, "tk2", sel, { romaneio_origem: "P" }, "op-a");
  const id = r.j.id;
  ok(r.s === 200 && r.j.status === "solicitada" && r.j.numero === "C2000-D1", "solicita (dois produtos juntos)", r.j);
  ok(codigos().length === total && codigos().some((k) => k.codigo === sel[0]), "solicitada: etiquetas ainda não mudam");
  r = await pedir(c, "tk2", sel, { romaneio_origem: "P" }, "op-a");
  ok(r.j.repetido && c.todos("SELECT * FROM reposicao_defeito").length === 1, "clique duplo não cria duas", r.j);
  r = await pedir(c, "tk", [sel[0]], {}, "op-b");
  ok(r.s === 409 && c.todos("SELECT * FROM reposicao_defeito").length === 1, "outra pessoa não repõe a mesma peça", r.j);
  r = await como(c, "tk2", "POST", `/reposicao-defeito/${id}/aprovar`);
  ok(r.s === 403, "costura não aprova", r.j);
  const [a, b] = await Promise.all([como(c, "tk", "POST", `/reposicao-defeito/${id}/aprovar`), como(c, "tk", "POST", `/reposicao-defeito/${id}/aprovar`)]);
  const cods = codigos().map((k) => k.codigo);
  ok(a.s === 200 && b.s === 200 && cods.length === total && sel.every((x) => !cods.includes(x) && cods.includes(x + "-R1")), "aprovação (duas ao mesmo tempo): troca só as 3 etiquetas, uma vez", [a.j, b.j]);
  ok(c.todos("SELECT * FROM peca_codigo_anulado").length === 3, "antigas ficam anuladas");
  ok(retrato(c) === antes, "pedido, quantidades, valores, cards e romaneios intactos");
  const d2 = (await como(c, "tk", "GET", "/reposicao-defeito/pedido/P")).j;
  ok(d2.produtos.find((p) => p.chave === alfa.chave).repostas === 2 && d2.produtos.find((p) => p.chave === alfa.chave).original === 20, "continua 20 pedidas, 2 repostas");

  console.log("\n2) Percurso pelos setores");
  const quadro = (await como(c, "tk", "GET", "/reposicao-defeito?setor=tecelagem")).j.reposicoes;
  ok(quadro.length === 1 && quadro[0].qtd === 3, "aparece na Tecelagem com 3 peças", quadro);
  await mover(c, id, "iniciar", "tecelagem");
  const [m1, m2] = await Promise.all([mover(c, id, "enviar", "tecelagem", {}, "m1"), mover(c, id, "enviar", "tecelagem", {}, "m2")]);
  ok([m1, m2].filter((x) => x.s === 200 && !x.j.repetido).length === 1 && c.todos("SELECT setor_atual s FROM reposicao_defeito")[0].s === "passadoria", "dois envios ao mesmo tempo andam um passo só", [m1.j, m2.j]);
  await mover(c, id, "enviar", "passadoria"); await mover(c, id, "enviar", "corte");
  ok((await mover(c, id, "concluir", "costura")).s === 409, "não conclui antes da Revisão");

  console.log("\n3) Romaneio novo e pagamento só com autorização");
  {
    c.db.exec("CREATE TABLE _vinc AS SELECT * FROM costura_produto; DELETE FROM costura_produto");
    const b = await como(c, "tk", "POST", `/reposicao-defeito/${id}/romaneio`, { costureira: "Cida" });
    ok(b.s === 409 && b.j.error === "servicos_pendentes", "reposição sem serviço configurado: romaneio bloqueado", b.j);
    c.db.exec("INSERT INTO costura_produto SELECT * FROM _vinc; DROP TABLE _vinc");
  }
  r = await como(c, "tk", "POST", `/reposicao-defeito/${id}/romaneio`, { costureira: "Cida" });
  await como(c, "tk", "POST", `/reposicao-defeito/${id}/romaneio`, { costureira: "Cida" });
  const romNovo = r.j.romaneio;
  const rom = () => c.todos(`SELECT * FROM romaneios_costura WHERE pedido_id='${romNovo}'`);
  ok(r.s === 200 && rom().length === 1 && rom()[0].total_valor === 0 && rom()[0].total_pecas === 3, "um romaneio novo, sem valor", [r.j, rom()]);
  await mover(c, id, "enviar", "costura");
  let tela = (await como(c, "tk", "GET", "/romaneios/pagamentos")).j;
  const tudo = () => JSON.stringify(tela.costureiras);
  ok(rom()[0].retornou === 1 && !tudo().includes(romNovo), "sem autorização não entra no pagamento");
  r = await como(c, "tk2", "POST", `/reposicao-defeito/${id}/autorizar-pagamento`);
  ok(r.s === 403, "costura não autoriza pagamento", r.j);
  r = await como(c, "tk", "POST", `/reposicao-defeito/${id}/autorizar-pagamento`);
  await como(c, "tk", "POST", `/reposicao-defeito/${id}/autorizar-pagamento`);
  tela = (await como(c, "tk", "GET", "/romaneios/pagamentos")).j;
  ok(r.s === 200 && rom()[0].total_valor > 0 && tudo().includes(romNovo), "autorizado: entra em A pagar com o valor da tabela", [r.j, rom()[0].total_valor]);

  console.log("\n4) Expedição e bipagem");
  c.db.prepare("INSERT INTO expedicao (pedido_id, fase, status) VALUES ('P','expedicao','aguardando')").run();
  const bipar = (cod) => como(c, "tk", "POST", "/pedidos/P/conferencia-bipar", { codigo: cod, fase: "expedicao" });
  for (const k of codigos().filter((k) => !/-R1$/.test(k.codigo))) await bipar(k.codigo);
  r = await bipar(sel[0]);
  ok(r.j.status === "etiqueta_errada" && /DESCARTADA/.test(r.j.dica), "etiqueta descartada é recusada", r.j);
  r = await bipar(sel[0] + "-R1");
  ok(r.j.status === "etiqueta_errada" && /ainda em revisao/.test(r.j.dica), "peça nova não conta antes da revisão", r.j);
  r = await como(c, "tk", "POST", "/expedicao/P", { fase: "fiscal" });
  ok(r.s === 409 && r.j.error === "reposicao_aberta", "Expedição bloqueada com reposição aberta", r.j);
  await mover(c, id, "concluir", "revisao");
  r = await como(c, "tk", "POST", "/expedicao/P", { fase: "fiscal" });
  ok(r.s === 409 && r.j.pendentes === 3, "concluída: ainda faltam bipar as 3 novas", r.j);
  for (const x of sel) await bipar(x + "-R1");
  const p = (await como(c, "tk", "GET", "/pedidos/P/conferencia?fase=expedicao")).j;
  ok(p.total === total && p.bipados === total, "bipadas exatamente as " + total + " peças do pedido", [p.total, p.bipados, total]);
  r = await como(c, "tk", "POST", "/expedicao/P", { fase: "fiscal" });
  ok(r.s === 200, "com tudo bipado, sai", r.j);
  r = await pedir(c, "tk", [sel[0] + "-R1"], {}, "op-tarde");
  ok(r.s === 409, "pedido que já saiu da Expedição não aceita reposição", r.j);
}

console.log("\n5) Retrabalho mantém a etiqueta");
{
  const { c, alfa, codigos } = await base();
  const cod = alfa.pecas[0].codigo;
  c.db.prepare("UPDATE peca_codigo SET bipado_em=datetime('now') WHERE codigo=?").run(cod);
  const r = await pedir(c, "tk", [cod], { tipo: "retrabalho", setor_inicio: "costura", aprovar: true });
  const k = codigos().find((x) => x.codigo === cod);
  ok(r.j.status === "aprovada" && k && !k.bipado_em && !c.todos("SELECT * FROM peca_codigo_anulado").length, "mesma etiqueta, volta a precisar de bipagem", [r.j, k]);
  ok((await ateConcluir(c, r.j.id, "costura")).s === 200, "costura → revisão → concluída");
}

console.log("\n6) Defeito de novo na reposição");
{
  const { c, alfa, codigos } = await base();
  const cod = alfa.pecas[0].codigo;
  const r1 = await pedir(c, "tk", [cod], { aprovar: true });
  const r2 = await pedir(c, "tk", [cod + "-R1"], { aprovar: true, motivo: "Saiu errada de novo" });
  const st = () => c.todos("SELECT status FROM reposicao_defeito ORDER BY seq").map((x) => x.status).join();
  const cods = codigos().map((k) => k.codigo);
  ok(r2.s === 200 && st() === "substituida,aprovada" && cods.includes(cod + "-R2") && !cods.includes(cod + "-R1"), "nova reposição substitui a anterior (-R2)", [r2.j, st()]);
  let r = await como(c, "tk", "POST", `/reposicao-defeito/${r2.j.id}/cancelar`, { motivo: "engano" });
  ok(r.s === 200 && st() === "aprovada,cancelada" && codigos().some((k) => k.codigo === cod + "-R1"), "cancelar a segunda devolve a primeira", [r.j, st()]);
  await ateConcluir(c, r1.j.id, "tecelagem");
  const r3 = await pedir(c, "tk", [cod + "-R1"], { aprovar: true });
  ok(r3.s === 200 && codigos().some((k) => k.codigo === cod + "-R3"), "depois de concluída também aceita; número nunca se repete", r3.j);
}

console.log("\n7) Cancelamento");
{
  const { c, alfa, codigos } = await base();
  const antes = JSON.stringify(codigos());
  const sel = [alfa.pecas[0].codigo];
  const r1 = await pedir(c, "tk2", sel);
  let r = await como(c, "tk2", "POST", `/reposicao-defeito/${r1.j.id}/cancelar`, { motivo: "" });
  ok(r.s === 400, "cancelar exige motivo");
  r = await como(c, "tk2", "POST", `/reposicao-defeito/${r1.j.id}/cancelar`, { motivo: "lancei errado" });
  ok(r.s === 200 && JSON.stringify(codigos()) === antes, "solicitada cancelada sem mexer em nada");
  const r2 = await pedir(c, "tk", sel, { aprovar: true });
  r = await como(c, "tk2", "POST", `/reposicao-defeito/${r2.j.id}/cancelar`, { motivo: "engano" });
  ok(r.s === 403, "aprovada: costura não cancela", r.j);
  r = await como(c, "tk", "POST", `/reposicao-defeito/${r2.j.id}/cancelar`, { motivo: "engano" });
  await como(c, "tk", "POST", `/reposicao-defeito/${r2.j.id}/cancelar`, { motivo: "engano" });
  ok(r.s === 200 && JSON.stringify(codigos()) === antes, "aprovada cancelada devolve a etiqueta original", codigos().slice(0, 3));
  const r3 = await pedir(c, "tk", sel, { aprovar: true });
  ok(r3.s === 200 && codigos().some((k) => k.codigo === sel[0] + "-R2"), "o número cancelado não volta a ser usado", r3.j);
  usuario(c, "u4", "tk4", "PCP", ["pcp.liberar"]);
  await mover(c, r3.j.id, "iniciar", "tecelagem");
  r = await como(c, "tk4", "POST", `/reposicao-defeito/${r3.j.id}/cancelar`, { motivo: "engano" });
  ok(r.s === 403, "já em produção: só o administrador cancela", r.j);
}

console.log("\n8) Excluir o pedido leva a reposição junto");
{
  const { c, alfa } = await base();
  await pedir(c, "tk", [alfa.pecas[0].codigo], { aprovar: true });
  const r = await como(c, "tk", "DELETE", "/pedidos/P");
  ok(r.s !== 200 || !c.todos("SELECT * FROM reposicao_defeito").length, "sem sobra de reposição", r.j);
  console.log("      (exclusão do pedido respondeu " + r.s + ")");
}

console.log("\n9) Kit com peças de referências diferentes: troca só a peça defeituosa");
{
  const { c } = await base();
  c.db.exec(`DELETE FROM peca_codigo;
    INSERT INTO erp_produtos (ref, nome, tamanhos) VALUES ('GAMA-P','PESEIRA GAMA','[]'), ('GAMA-C','ALMOFADA GAMA','[]');
    INSERT INTO erp_kit_receita (kit_ref, componente_ref, quantidade, tamanho) VALUES ('KT9001','GAMA-P',1,'70x220'), ('KT9001','GAMA-C',2,'50x50');
    INSERT INTO pedido_itens (id,pedido_id,produto,cor_grade,tamanho,qtd,parte,kit,ref) VALUES ('k1','P','KIT GAMA','AREIA','UN',2,'unico',1,'KT9001')`);
  const todos = () => c.todos("SELECT codigo,nivel,grupo,ref,tipo,tamanho FROM peca_codigo ORDER BY codigo");
  const d = (await como(c, "tk", "GET", "/reposicao-defeito/pedido/P")).j;
  const antes = todos(), doKit = antes.filter((k) => k.ref === "KT9001" && k.nivel === "peca");
  const alvo = doKit.find((k) => /Almofada/i.test(k.tipo));
  ok(doKit.length === 6 && alvo, "o kit aparece peça a peça", antes.filter((k) => k.ref === "KT9001"));
  ok(d.produtos.filter((p) => p.ref === "KT9001").length === 2, "peseira e almofada do kit em linhas separadas", d.produtos.filter((p) => p.ref === "KT9001"));
  const r = await pedir(c, "tk", [alvo.codigo], { aprovar: true, setor_inicio: "costura" });
  const depois = todos(), novo = depois.find((k) => k.codigo === alvo.codigo + "-R1");
  ok(r.s === 200 && novo && novo.grupo === alvo.grupo && depois.length === antes.length && depois.filter((k) => !antes.some((y) => y.codigo === k.codigo)).length === 1, "só a almofada ganha etiqueta nova, no mesmo kit", [r.j, novo]);
  const rm = await como(c, "tk", "POST", `/reposicao-defeito/${r.j.id}/romaneio`, { costureira: "Cida" });
  const rom = c.todos(`SELECT total_pecas, servicos FROM romaneios_costura WHERE pedido_id='${rm.j.romaneio}'`)[0];
  ok(rom && rom.total_pecas === 1 && JSON.parse(rom.servicos).reduce((n, l) => n + l.qtd, 0) <= 1, "romaneio só da peça, não do kit inteiro", rom);
}

rmSync(dir, { recursive: true, force: true });
console.log(`\n${feitos - falhas} de ${feitos} verificações passaram.`);
process.exit(falhas ? 1 : 0);
