// Teste da conferência da Expedição por código de barras (correção "bipo peseira, conta almofada", C1013).
// Banco SQLite em memória, com TODAS as migrações, a rota real de conferência e a rotina real que coloca o código na
// etiqueta. Não toca em dado real.  Rodar:  node scripts/teste-expedicao-bip.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const dir = resolve("node_modules/.teste-bip");
mkdirSync(dir, { recursive: true });
const out = join(dir, "app.mjs");
buildSync({
  stdin: {
    contents: `import { Hono } from "hono"; import { pedidos } from "./src/routes/pedidos"; import { expedicao } from "./src/routes/expedicao"; import { integracao } from "./src/routes/integracao"; export const app = new Hono(); app.route("/pedidos", pedidos); app.route("/expedicao", expedicao); app.route("/integracao", integracao);
      export { casadorDeCodigos } from "./web/src/etiquetaCodigos";`,
    resolveDir: process.cwd(), loader: "ts",
  },
  bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", external: ["cloudflare:*"],
});
const { app, casadorDeCodigos } = await import(pathToFileURL(out).href);

const arquivosSql = readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort();
const ler = (f) => readFileSync(join("migrations", f), "utf8");
const CORRECAO = "0301_c1013_codigos_etiqueta.sql";

function novoBanco() {
  const db = new DatabaseSync(":memory:");
  for (const f of arquivosSql) db.exec(ler(f));
  const norm = (a) => a.map((x) => (x === undefined ? null : typeof x === "boolean" ? Number(x) : x));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, norm(a)),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
    _all: () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  const DB = {
    prepare: (sql) => stmt(sql),
    batch: async (l) => { db.exec("BEGIN"); try { const r = l.map((s) => s._all()); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } },
  };
  db.prepare("INSERT INTO usuarios (id,nome,usuario,senha,admin) VALUES ('u1','Teste','teste_bip','x',1)").run();
  db.prepare("INSERT INTO sessoes (token,usuario_id,expira_em) VALUES ('tk','u1',datetime('now','+1 day'))").run();
  // receitas: kit com enchimento (KA), kit de capas (KC)
  const prod = db.prepare("INSERT OR REPLACE INTO erp_produtos (ref,nome,tamanhos) VALUES (?,?,?)");
  prod.run("KT1-P", "KORA", JSON.stringify([{ tamanho: "2K", medida: "70X250" }]));
  prod.run("KT1-A", "ALMOFADA KORA", JSON.stringify([{ tamanho: "7K", medida: "55X35" }]));
  prod.run("KT1-C", "CAPA KORA", JSON.stringify([{ tamanho: "5K", medida: "50X50" }]));
  const rec = db.prepare("INSERT OR REPLACE INTO erp_kit_receita (kit_ref,componente_ref,quantidade,tamanho) VALUES (?,?,?,?)");
  rec.run("KA1", "KT1-P", 1, "2K"); rec.run("KA1", "KT1-A", 2, "7K");
  rec.run("KC1", "KT1-P", 1, "2K"); rec.run("KC1", "KT1-C", 2, "5K");
  return { db, env: { DB } };
}

let falhas = 0, feitos = 0;
const ok = (cond, nome, extra) => { feitos++; if (!cond) { falhas++; console.log("FALHA - " + nome + (extra !== undefined ? "  → " + JSON.stringify(extra) : "")); } else console.log("OK    - " + nome); };

function cenario(b) {
  const { db, env } = b;
  const chamar = async (metodo, url, corpo) => {
    const r = await app.request(url, { method: metodo, headers: { authorization: "Bearer tk", "content-type": "application/json" }, body: corpo ? JSON.stringify(corpo) : undefined }, env, { waitUntil() {}, passThroughOnException() {} });
    const t = await r.text(); try { return JSON.parse(t); } catch { return { erro: t, s: r.status }; }
  };
  const pedido = (id, numero, itens, { liberado = true, cliente = "Cliente Teste" } = {}) => {
    db.prepare("INSERT INTO pedidos (id,numero_erp,cliente_nome,status,tipo) VALUES (?,?,?,'novo','venda')").run(id, numero, cliente);
    for (const [produto, ref, cor, tamanho, qtd, kit] of itens)
      db.prepare("INSERT INTO pedido_itens (id,pedido_id,produto,ref,cor_grade,tamanho,qtd,parte,kit) VALUES (?,?,?,?,?,?,?,'unico',?)").run(crypto.randomUUID(), id, produto, ref, cor, tamanho, qtd, kit);
    if (liberado) db.prepare("INSERT INTO expedicao (pedido_id,fase,status) VALUES (?,'expedicao','aguardando')").run(id);
  };
  const conf = (id) => chamar("GET", `/pedidos/${id}/conferencia?fase=expedicao`);
  const bipar = (id, codigo) => chamar("POST", `/pedidos/${id}/conferencia-bipar`, { codigo, fase: "expedicao" });
  const marcadas = (id) => db.prepare("SELECT codigo,tipo,tamanho,cor,ref,grupo FROM peca_codigo WHERE pedido_id=? AND bipado_em IS NOT NULL ORDER BY codigo").all(id);
  // As etiquetas como a tela de impressão monta: pela rotina real, uma linha do pedido por vez.
  const etiquetas = async (id) => {
    const c = await conf(id);
    const casador = casadorDeCodigos(c.pecas.filter((p) => p.nivel === "peca").map((p) => ({ codigo: p.codigo, ref: p.ref, cor: p.cor, tamanho: p.tamanho, tipo: p.tipo, grupo: p.grupo })));
    const linhas = db.prepare("SELECT ref,cor_grade AS cor,tamanho,qtd FROM pedido_itens WHERE pedido_id=? ORDER BY kit,produto,tamanho,cor_grade").all(id);
    const out = [];
    for (const l of linhas) {
      const kits = casador.kits(l);
      for (const k of kits) for (const p of k) out.push({ codigo: p.codigo, tipo: p.tipo, tamanho: p.tamanho, cor: l.cor, ref: l.ref });
      for (let n = kits.length; n < l.qtd; n++) out.push({ codigo: casador.avulsa({ ...l, qtd: 1 }), tipo: null, tamanho: l.tamanho.replace("X", "×"), cor: l.cor, ref: l.ref });
    }
    return out;
  };
  return { ...b, chamar, pedido, conf, bipar, marcadas, etiquetas };
}

const KORA = (cor, qtd = 1) => ["KIT KORA KING + 55X35", "KA1", cor, "1- Peseira 70×250 + 2- Almofadas 55×35 ( com enchimento )", qtd, 1];
const RICE = (cor) => ["KIT RICE KING +50X50", "KC1", cor, "1- Peseira 70×250 + 2- Capas 50×50 ( sem enchimento )", 1, 1];
const confere = (etq, peca) => peca && etq.codigo === peca.codigo && etq.cor === peca.cor && etq.ref === peca.ref && etq.tamanho === peca.tamanho && (!etq.tipo || etq.tipo === peca.tipo);

// ── 1) REPRODUÇÃO do defeito: códigos gerados com as almofadas primeiro (como o C1013) e etiqueta com a peseira primeiro ──
{
  const t = cenario(novoBanco());
  t.pedido("P", "C1013", [KORA("AREIA")], { cliente: "SELECCIO TESTE" });
  await t.conf("P");
  // estado do banco do C1013: 001 almofada, 002 almofada, 003 peseira
  t.db.exec("UPDATE peca_codigo SET tipo='Almofada',tamanho='55×35' WHERE codigo IN ('C1013-001','C1013-002'); UPDATE peca_codigo SET tipo='Peseira',tamanho='70×250' WHERE codigo='C1013-003'");
  // rotina ANTIGA de impressão (a expressão sem as barras nunca lia a medida → casava só por ref + cor, na ordem)
  const dims = (x) => (String(x).match(/(d+[.,]?d*)s*[xX×]s*(d+[.,]?d*)/) || [""])[0];
  ok(dims("Peseira 70×250") === "", "reprodução: a rotina antiga não lia a medida da etiqueta");
  const pool = (await t.conf("P")).pecas.map((p) => p.codigo);
  const impressa = ["Peseira", "Almofada", "Almofada"].map((tipo) => ({ tipo, codigo: pool.shift() }));
  const r = await t.bipar("P", impressa[0].codigo);
  ok(impressa[0].tipo === "Peseira" && r.peca.tipo === "Almofada", "reprodução: BIPO A PESEIRA e o sistema CONTA UMA ALMOFADA", r.peca);

  // ── correção dos dados (migração 0301), com uma peça já conferida ──
  t.db.exec(ler(CORRECAO));
  const m = t.marcadas("P");
  ok(m.length === 1 && m[0].tipo === "Peseira" && m[0].tamanho === "70×250", "migração: a conferência já feita passa a contar na peseira (etiqueta que foi bipada)", m);
  const h = t.db.prepare("SELECT antes,depois,descricao FROM pedido_historico WHERE tipo='codigo_corrigido' ORDER BY id").all();
  ok(h.length === 2 && h[0].antes === "Almofada 55×35" && h[0].depois === "Peseira 70×250" && /já conferido por Teste/.test(h[0].descricao), "migração: antes/depois guardado no histórico", h);
  ok((await t.etiquetas("P")).every((e, i) => e.codigo === impressa[i].codigo && e.tipo === impressa[i].tipo), "migração: reimpressão sai IGUAL às etiquetas já coladas (não precisa reimprimir)");
  t.db.exec(ler(CORRECAO));
  ok(t.db.prepare("SELECT COUNT(*) n FROM pedido_historico WHERE tipo='codigo_corrigido'").get().n === 2, "migração: rodar de novo não muda nada");
}

// ── 2) Rotina CORRIGIDA: mesmo que os códigos estejam em qualquer ordem, a etiqueta descreve a peça do código ──
{
  const t = cenario(novoBanco());
  t.pedido("P", "C3000", [KORA("AREIA")]);
  await t.conf("P");
  t.db.exec("UPDATE peca_codigo SET tipo='Almofada',tamanho='55×35' WHERE codigo IN ('C3000-001','C3000-002'); UPDATE peca_codigo SET tipo='Peseira',tamanho='70×250' WHERE codigo='C3000-003'");
  const e = await t.etiquetas("P");
  ok(new Set(e.map((x) => x.codigo)).size === 3, "kit: três peças, três códigos diferentes", e);
  const pes = e.find((x) => x.tipo === "Peseira");
  const r = await t.bipar("P", pes.codigo);
  const m = t.marcadas("P");
  ok(r.status === "ok" && confere(pes, r.peca) && m.length === 1 && m[0].tipo === "Peseira", "uma peseira do kit: só a linha da peseira conta", m);
  const alm = e.filter((x) => x.tipo === "Almofada");
  await t.bipar("P", alm[0].codigo);
  ok(t.marcadas("P").length === 2, "duas almofadas iguais: a primeira conta uma só");
  const r2 = await t.bipar("P", alm[1].codigo);
  ok(r2.status === "ok" && r2.bipados === 3 && r2.completo, "duas almofadas iguais: a segunda também, e o kit fecha", r2);
  const rep = await t.bipar("P", alm[0].codigo);
  ok(rep.status === "ja_bipada" && rep.bipados === 3, "código já conferido não conta de novo", rep);
  ok((await t.bipar("P", "XPTO-999")).status === "desconhecido", "código desconhecido");
  const rr = await t.bipar("P", "KA1");
  ok(rr.status === "sem_codigo_unico" && rr.bipados === 3, "referência comercial / código pai não conta nada", rr);
  ok(JSON.stringify(await t.etiquetas("P")) === JSON.stringify(e), "reimprimir gera exatamente os mesmos códigos");
}

// ── 3) Cores diferentes, pedidos diferentes, tamanhos diferentes, capas × almofadas, sequência rápida ──
{
  const t = cenario(novoBanco());
  const itens = [KORA("AREIA", 2), KORA("VERDE"), RICE("GRAFITE"), ["MANTA LUMI", "MA9", "BEGE", "120X180", 2, 0], ["MANTA LUMI", "MA9", "BEGE", "180X220", 2, 0]];
  t.pedido("P", "C3001", itens);
  t.pedido("Q", "C3002", itens);
  const e = await t.etiquetas("P");
  const eq = await t.etiquetas("Q");
  ok(e.length === 16 && e.every((x) => x.codigo) && new Set([...e, ...eq].map((x) => x.codigo)).size === 32, "cada peça física tem código próprio, nos dois pedidos", e.length);
  const verde = e.find((x) => x.cor === "VERDE" && x.tipo === "Peseira");
  const r = await t.bipar("P", verde.codigo);
  ok(confere(verde, r.peca) && t.marcadas("P").every((m) => m.cor === "VERDE"), "kits iguais de cores diferentes: só a cor bipada conta", r.peca);
  const o = await t.bipar("P", eq[0].codigo);
  ok(o.status === "outro_pedido" && o.bipados === 1 && t.marcadas("Q").length === 0, "peça igual de outro pedido: recusada, nada conta nos dois", o);
  const grande = e.find((x) => x.ref === "MA9" && x.tamanho === "180×220");
  const r3 = await t.bipar("P", grande.codigo);
  ok(r3.peca.tamanho === "180×220", "mesma referência, tamanhos diferentes: conta o tamanho certo", r3.peca);
  const capa = e.find((x) => x.tipo === "Capa");
  ok((await t.bipar("P", capa.codigo)).peca.tipo === "Capa", "capa conta como capa (kit sem enchimento)");
  // sequência rápida: todas as que faltam de uma vez, com repetidas no meio
  const falta = e.filter((x) => !t.marcadas("P").some((m) => m.codigo === x.codigo));
  const rs = await Promise.all([...falta, ...falta.slice(0, 5)].map((x) => t.bipar("P", x.codigo).then((res) => ({ x, res }))));
  ok(rs.every(({ x, res }) => confere(x, res.peca)), "sequência rápida: cada leitura responde a própria peça");
  ok(rs.filter((y) => y.res.status === "ok").length === falta.length && rs.filter((y) => y.res.status === "ja_bipada").length === 5, "sequência rápida: repetidas não contam");
  ok(t.marcadas("P").length === 16 && t.marcadas("Q").length === 0, "pedido fecha com 16 de 16, o outro segue zerado");
}

// ── 4) Não liberado para a Expedição ──
{
  const t = cenario(novoBanco());
  t.pedido("P", "C3003", [KORA("AREIA")], { liberado: false });
  const e = await t.etiquetas("P");
  const r = await t.bipar("P", e[0].codigo);
  ok(r.status === "nao_liberado" && t.marcadas("P").length === 0, "pedido fora da Expedição: nada conta", r);
}

// ── 5) Conferência obrigatória: sem bipar tudo (ou sem conseguir gerar os códigos) não sai da Expedição ──
{
  const t = cenario(novoBanco());
  const fase = (id) => t.db.prepare("SELECT fase FROM expedicao WHERE pedido_id=?").get(id).fase;
  const expedir = (id) => t.chamar("POST", `/expedicao/${id}`, { fase: "fiscal" });
  t.pedido("P", "C3004", [KORA("AREIA")]);
  t.db.exec("CREATE TRIGGER falha_codigos BEFORE INSERT ON peca_codigo BEGIN SELECT RAISE(ABORT, 'falha simulada'); END");
  let r = await expedir("P");
  ok(r.error === "conferencia_indisponivel" && fase("P") === "expedicao", "falha ao gerar os códigos: NÃO libera", r);
  t.db.exec("DROP TRIGGER falha_codigos; CREATE TRIGGER some_codigos BEFORE INSERT ON peca_codigo BEGIN SELECT RAISE(IGNORE); END");
  r = await expedir("P");
  ok(r.error === "conferencia_indisponivel" && fase("P") === "expedicao", "pedido com itens e nenhum código gravado: NÃO libera", r);
  t.db.exec("DROP TRIGGER some_codigos");
  r = await expedir("P");
  ok(r.error === "pecas_pendentes" && r.pendentes === 3 && fase("P") === "expedicao", "peças sem bipar: NÃO libera", r);
  for (const e of await t.etiquetas("P")) await t.bipar("P", e.codigo);
  r = await expedir("P");
  ok(r.ok === true && fase("P") === "fiscal", "tudo bipado: libera", r);
  t.pedido("V", "C3005", []);
  r = await expedir("V");
  ok(r.ok === true && fase("V") === "fiscal", "pedido sem itens: nada a conferir, libera", r);
}

// ── 6) Syntech SÓ com 100% bipado (nem separação, nem administrador) ──
{
  const t = cenario(novoBanco());
  const loja = () => t.db.prepare("SELECT erp_sync_status AS s, COALESCE(erp_liberado,0) AS l FROM pedidos WHERE id='L'").get();
  t.pedido("S", "C3010", [KORA("AREIA")]);
  t.db.exec("UPDATE pedidos SET erp_integracao=1 WHERE id='S'");
  t.db.prepare("INSERT INTO pedidos (id,numero_erp,cliente_nome,status,tipo,canal,producao_numero,erp_sync_status,erp_liberado) VALUES ('L',NULL,'Cliente','aguardando_aprovacao','venda','loja_b2b','C3010','producao',0)").run();
  t.db.prepare("INSERT INTO pedido_itens (id,pedido_id,produto,ref,cor_grade,tamanho,qtd,parte,kit) VALUES ('li','L','KIT','KA1','AREIA','x',1,'unico',1)").run();
  const et = await t.etiquetas("S");
  t.db.exec("UPDATE peca_codigo SET separado_em=datetime('now') WHERE pedido_id='S'");
  for (const e of et.slice(0, -1)) await t.bipar("S", e.codigo);
  ok(loja().s === "producao", "tudo separado e falta 1 peça: não envia", loja());
  let r = await t.chamar("POST", "/integracao/loja-pedidos/L/liberar", {});
  ok(r.error === "falta_bipar" && loja().s === "producao" && !loja().l, "administrador não força o envio", r);
  r = await t.chamar("POST", "/integracao/loja-pedidos/L/reenviar", { forcar: true });
  ok(r.error === "falta_bipar" && !loja().l, "reenviar não fura a regra", r);
  await t.bipar("S", et.at(-1).codigo);
  ok(loja().s === "pendente" && loja().l === 1, "100% bipado: vai para a fila do Syntech", loja());
  t.db.prepare("INSERT INTO pedidos (id,numero_erp,cliente_nome,status,tipo,canal,erp_sync_status,erp_liberado) VALUES ('N',NULL,'Cliente','aguardando_aprovacao','venda','loja_b2b','pendente',0)").run();
  r = await t.chamar("POST", "/integracao/loja-pedidos/N/liberar", {});
  ok(r.error === "falta_bipar", "venda fora da produção não é liberada à mão", r);
}

// ── 7) Aviso "aprovar no Syntech": só para o Fiscal e só depois de finalizado ──
{
  const t = cenario(novoBanco());
  const como = async (tok) => (await (await app.request("/integracao/pcp-notificacoes", { headers: { authorization: "Bearer " + tok } }, t.env, { waitUntil() {}, passThroughOnException() {} })).json()).notificacoes;
  t.db.exec("INSERT INTO usuarios (id,nome,usuario,senha,admin,setor_principal) VALUES ('f1','Fiscal','fiscal_t','x',0,'fiscal'); INSERT INTO sessoes (token,usuario_id,expira_em) VALUES ('tf','f1',datetime('now','+1 day'))");
  t.db.exec("INSERT OR REPLACE INTO config (chave,valor) VALUES ('pcp_popup_ativo','1'),('pcp_popup_usuarios','')");
  t.pedido("S", "C3020", [KORA("AREIA")]);
  t.db.exec("UPDATE pedidos SET erp_integracao=1 WHERE id='S'");
  t.db.exec("INSERT INTO pedidos (id,cliente_nome,status,tipo,canal,producao_numero,erp_sync_status,erp_numero) VALUES ('L','Cliente','aguardando_aprovacao','venda','loja_b2b','C3020','enviado',38)");
  t.db.exec("INSERT INTO pcp_notificacoes (id,numero_erp,cliente_nome,pecas) VALUES ('n1','38.0','Cliente',3)");
  ok((await como("tf")).length === 0, "antes de finalizar: o Fiscal ainda não é avisado");
  t.db.exec("UPDATE expedicao SET fase='fiscal' WHERE pedido_id='S'");
  ok((await como("tf")).length === 1, "finalizado: o Fiscal é avisado");
  ok((await como("tk")).length === 0, "o administrador não recebe o aviso");
}

console.log(`\n${feitos - falhas}/${feitos} verificações passaram.`);
process.exit(falhas ? 1 : 0);
