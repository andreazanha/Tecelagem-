// Teste da ETAPA 10 (peças de estoque no livro de saldos), em CÓPIAS do banco. NÃO toca no banco real.
// Uso:  node scripts/teste-estoque.mjs <copia.db>
import { DatabaseSync } from "node:sqlite";
import { copyFileSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const origem = process.argv[2];
if (!origem) { console.log("Informe o caminho da cópia (.db)."); process.exit(1); }
const dir = mkdtempSync(join(tmpdir(), "estoque-"));
const out = join(dir, "app.mjs");
buildSync({ entryPoints: ["scripts/_entrada-teste.ts"], bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", external: ["cloudflare:*"] });
const M = await import(pathToFileURL(out).href);
const app = new M.Hono();
for (const [u, r] of [["producao", M.producao], ["expedicao", M.expedicao], ["pedidos", M.pedidos], ["retrabalho", M.retrabalho], ["saldos", M.saldos], ["estoque-pedido", M.estoquePedido], ["voltar", M.voltar]]) app.route("/api/" + u, r);

function abrir(nome) {
  const arq = join(dir, nome + ".db");
  copyFileSync(origem, arq);
  const db = new DatabaseSync(arq);
  for (const m of ["0291_saldo_producao", "0292_costura_lotes", "0293_entrega_parcial", "0294_retrabalho", "0295_livro_central", "0296_explosao", "0297_estoque_livro"]) db.exec(readFileSync(`migrations/${m}.sql`, "utf8"));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: r.changes } }; },
    _exec: () => { if (/^s*(select|with)/i.test(sql)) return { results: db.prepare(sql).all(...args), meta: { changes: 0 } }; const r = db.prepare(sql).run(...args); return { results: [], meta: { changes: r.changes } }; },
  });
  const DB = { prepare: (s) => stmt(s), batch: async (l) => { db.exec("BEGIN"); try { const r = l.map((s) => s._exec()); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } } };
  const env = { DB, BUCKET: { put: async () => {}, get: async () => null, list: async () => ({ objects: [] }), delete: async () => {} } };
  db.prepare("INSERT OR REPLACE INTO usuarios (id, nome, usuario, senha, admin, paginas) VALUES ('t-adm','Teste Adm','t-adm','x',1,'[]')").run();
  db.prepare("INSERT OR REPLACE INTO sessoes (token, usuario_id, expira_em) VALUES ('tok','t-adm', datetime('now','+1 day'))").run();
  db.prepare("INSERT OR REPLACE INTO config (chave, valor) VALUES ('parcial_v2','1')").run();
  db.prepare("INSERT OR REPLACE INTO config (chave, valor) VALUES ('separacao_exige_etiqueta','0')").run();
  // catálogo fictício de estoque: kit (1 peseira + 2 capas), edição limitada e o saldo do "Syntech"
  const prod = db.prepare("PRAGMA table_info(erp_kit_receita)").all().map((c) => c.name);
  for (const [comp, n, tam] of [["KT900P", 1, "70X250"], ["KT900C", 2, "50X50"]]) inserir(db, "erp_kit_receita", Object.fromEntries(Object.entries({ kit_ref: "KT900", componente_ref: comp, quantidade: n, tamanho: tam }).filter(([k]) => prod.includes(k))));
  for (const [ref, tam, saldo] of [["KT900P", "70X250", 10], ["KT900C", "50X50", 20], ["ED77C", "5", 3]]) {
    db.prepare("DELETE FROM erp_estoque WHERE ref=?").run(ref);
    const cols = db.prepare("PRAGMA table_info(erp_estoque)").all().map((c) => c.name);
    inserir(db, "erp_estoque", Object.fromEntries(Object.entries({ id: "t" + ref, chave: ref + "|AREIA|" + tam, ref, cor: "AREIA", tamanho: tam, saldo }).filter(([k]) => cols.includes(k))));
  }
  return { db, env };
}
function inserir(db, t, o) { db.prepare(`INSERT INTO ${t} (${Object.keys(o).join(",")}) VALUES (${Object.keys(o).map(() => "?").join(",")})`).run(...Object.values(o)); }
const chamar = (env, metodo, url, corpo, cab = {}) =>
  app.request(url, { method: metodo, headers: { authorization: "Bearer tok", "content-type": "application/json", ...cab }, body: corpo ? JSON.stringify(corpo) : undefined }, env)
    .then(async (r) => ({ status: r.status, json: await r.json().catch(() => ({})) }));
let falhas = 0;
const ok = (c, n) => { console.log((c ? "OK   " : "FALHA") + " - " + n); if (!c) falhas++; };
const q = (db, s, ...a) => db.prepare(s).all(...a);
const por = (db, p, parte = "%") => Object.fromEntries(q(db, "SELECT setor||CASE WHEN situacao='normal' THEN '' ELSE ':'||situacao END AS s, SUM(qtd) q FROM saldo_producao WHERE pedido_id=? AND parte LIKE ? AND qtd>0 GROUP BY 1", p, parte).map((r) => [r.s, r.q]));
const PE = "pronta-entrega%";
const reservado = (db, p) => Object.fromEntries(q(db, "SELECT ref, SUM(qtd) q FROM erp_reserva WHERE pedido_id=? GROUP BY ref ORDER BY ref", p).map((r) => [r.ref, r.q]));

const KIT = (qtd) => ({ produto: "KIT TESTE", ref: "KT900", cor_grade: "AREIA", tamanho: "Kit", erp_tamanho: "U", qtd, kit: 1, parte: "unico" });
const ED = (qtd) => ({ produto: "CAPA EDICAO 50X50", ref: "ED77C", cor_grade: "AREIA", tamanho: "50X50", erp_tamanho: "5", qtd, kit: 1, parte: "unico" });

// itens de fabricação: copiados de um pedido real da cópia
const itensProducao = (db) => { const d = q(db, "SELECT id FROM pedidos WHERE numero_erp='C1001'")[0]; return q(db, "SELECT * FROM pedido_itens WHERE pedido_id=? AND COALESCE(kit,0)=0", d.id); };

async function criar(V, id, numero, { kit = 0, ed = 0, fab = false, reserva = true, origens = null } = {}) {
  const { db, env } = V;
  const base = q(db, "SELECT * FROM pedidos WHERE numero_erp='C1001'")[0];
  inserir(db, "pedidos", { ...base, id, numero_erp: numero, codigo_pai: origens ? "900" : null, reposicao: 0, status: "novo", bloqueado: 0, erp_sync_status: "enviado" });
  const itens = [];
  for (const o of origens || [null]) {
    if (kit) itens.push({ ...KIT(kit), origem: o });
    if (ed) itens.push({ ...ED(ed), origem: o });
  }
  for (const [n, it] of itens.entries()) inserir(db, "pedido_itens", { id: id + "-" + n, pedido_id: id, ...it });
  if (fab) for (const [n, it] of itensProducao(db).entries()) inserir(db, "pedido_itens", { ...it, id: id + "-f" + n, pedido_id: id });
  if (reserva && itens.length) {
    const r = await M.montarReservaAtomica(env, id, q(db, "SELECT ref, cor_grade AS cor, erp_tamanho AS tam, qtd FROM pedido_itens WHERE pedido_id=? AND kit=1", id));
    await env.DB.batch(r.stmts);
  }
  await chamar(env, "GET", "/api/producao?setor=estoque");
  await chamar(env, "GET", "/api/producao?setor=tecelagem");
  await chamar(env, "GET", "/api/producao?setor=estoque");
}
const conf = (V, id, fase = "separacao") => chamar(V.env, "GET", `/api/pedidos/${id}/conferencia?fase=${fase}`).then((r) => r.json);
const bipar = (V, id, codigo, fase = "separacao", origem) => chamar(V.env, "POST", `/api/pedidos/${id}/conferencia-bipar`, { codigo, fase, origem }).then((r) => r.json);
const cards = (db, p) => q(db, "SELECT parte, setor, pecas FROM producao WHERE pedido_id=? ORDER BY parte", p);
const revisar = async (V, id) => {
  for (const parte of q(V.db, "SELECT DISTINCT parte FROM saldo_producao WHERE pedido_id=? AND setor='revisao' AND qtd>0 AND parte LIKE 'pronta%'", id).map((r) => r.parte)) {
    await chamar(V.env, "POST", `/api/producao/${id}/${encodeURIComponent(parte)}`, { status: "fazendo", operador: "Teste" });
    const linhas = q(V.db, "SELECT chave, SUM(qtd) qtd FROM saldo_producao WHERE pedido_id=? AND parte=? AND setor='revisao' AND qtd>0 GROUP BY chave", id, parte);
    const r = await chamar(V.env, "POST", `/api/producao/${id}/${encodeURIComponent(parte)}/revisar`, { linhas, enviar: true }, { "x-req-id": "rev-" + parte + Math.random() });
    if (r.status !== 200) console.log("  revisar:", r.status, JSON.stringify(r.json));
  }
};
const divergencias = async (V) => (await chamar(V.env, "GET", "/api/saldos")).json;

// Saldos × telas × pedido: nada some, nada dobra
const conferirBanco = async (V, nome) => {
  const dif = await M.diferencasDasTelas(V.env);
  ok(!dif.length, nome + ": telas iguais ao livro " + JSON.stringify(dif).slice(0, 200));
  const mov = q(V.db, "SELECT pedido_id, parte, chave, SUM(CASE WHEN de_setor IS NULL THEN qtd ELSE 0 END) entrou FROM mov_producao GROUP BY 1,2,3");
  const ruins = mov.filter((m) => q(V.db, "SELECT COALESCE(SUM(qtd),0) q FROM saldo_producao WHERE pedido_id=? AND parte=? AND chave=?", m.pedido_id, m.parte, m.chave)[0].q !== m.entrou);
  ok(mov.length > 0 && !ruins.length, nome + ": soma dos saldos = tudo o que entrou (" + mov.length + " linhas)");
};

// preparo de uma cópia para olhar nas telas:  node scripts/teste-estoque.mjs <copia.db> <saida.db>
if (process.argv[3]) {
  const V = abrir("tela");
  await criar(V, "S1", "C9001", { kit: 2, ed: 1, fab: true });
  await criar(V, "G1", "C8001, C8002", { ed: 1, origens: ["C8001", "C8002"] });
  V.db.exec("VACUUM INTO '" + process.argv[3] + "'");
  console.log("cópia preparada em " + process.argv[3]);
  process.exit(0);
}

console.log("\n== 1. Pedido SÓ de estoque (kits + edição limitada)");
{
  const V = abrir("so-estoque"), { db } = V;
  await criar(V, "E1", "C9001", { kit: 2, ed: 1 });
  ok(JSON.stringify(por(db, "E1")) === '{"estoque":7}', "entra no livro por peça física (2 kits×3 + 1 avulsa = 7, sem contar o kit pai) " + JSON.stringify(por(db, "E1")));
  ok(cards(db, "E1").length === 1 && cards(db, "E1")[0].setor === "estoque", "um card só, na Separação (nada de fabricação) " + JSON.stringify(cards(db, "E1")));
  ok(JSON.stringify(reservado(db, "E1")) === '{"ED77C":1,"KT900C":4,"KT900P":2}', "reserva pelas peças físicas " + JSON.stringify(reservado(db, "E1")));
  await chamar(V.env, "GET", "/api/producao?setor=estoque"); await chamar(V.env, "GET", "/api/producao?setor=estoque");
  ok(por(db, "E1").estoque === 7, "abrir a tela de novo não duplica");
  const c = await conf(V, "E1");
  const kits = c.pecas.filter((p) => p.nivel === "kit"), solta = c.pecas.find((p) => p.nivel === "peca");
  ok(kits.length === 2 && !!solta, "separação: 2 kits + 1 avulsa para bipar");
  let r = await bipar(V, "E1", kits[0].codigo);
  ok(r.status === "ok" && por(db, "E1").revisao === 3 && por(db, "E1").estoque === 4, "separação parcial: 1 kit leva as 3 peças dele " + JSON.stringify(por(db, "E1")));
  const parte = cards(db, "E1")[0].parte;
  const env1 = await chamar(V.env, "POST", `/api/producao/E1/${parte}`, { setor: "revisao", status: "aguardando" });
  ok(env1.status === 409 && env1.json.error === "falta_separar", "não manda o card inteiro faltando peça (" + env1.json.msg + ")");
  r = await bipar(V, "E1", kits[0].codigo);
  ok(r.status === "ja_bipada" && por(db, "E1").revisao === 3, "código repetido não move de novo");
  r = await bipar(V, "E1", "NAO-EXISTE-999");
  ok(r.status === "desconhecido", "código desconhecido recusado");
  await chamar(V.env, "POST", "/api/pedidos/E1/conferencia-desbipar", { codigo: kits[0].codigo, fase: "separacao" });
  ok(por(db, "E1").estoque === 7 && !por(db, "E1").revisao, "desfazer a separação devolve ao Estoque");
  await Promise.all([bipar(V, "E1", kits[0].codigo), bipar(V, "E1", kits[0].codigo), bipar(V, "E1", kits[1].codigo), bipar(V, "E1", solta.codigo)]);
  await conf(V, "E1");
  ok(por(db, "E1").revisao === 7 && !por(db, "E1").estoque && cards(db, "E1")[0].setor === "revisao", "tudo separado (cliques simultâneos): 7 na conferência, uma vez só " + JSON.stringify(por(db, "E1")));
  const exp = await conf(V, "E1", "expedicao");
  let b = await bipar(V, "E1", exp.pecas[0].codigo, "expedicao");
  ok(b.status !== "ok", "Expedição não bipa antes de a peça chegar: " + (b.dica || b.status));
  await revisar(V, "E1");
  ok(por(db, "E1").expedicao === 7, "conferido: as 7 na Expedição, sem passar por fabricação " + JSON.stringify(por(db, "E1")));
  for (const p of exp.pecas) b = await bipar(V, "E1", p.codigo, "expedicao");
  ok(b.completo, "expedição completa bipada");
  await chamar(V.env, "GET", "/api/expedicao");
  const f = await chamar(V.env, "POST", "/api/expedicao/E1", { fase: "fiscal" });
  ok(f.status === 200 && por(db, "E1")["expedicao:expedido"] === 7, "expedido: 7 saídas " + f.status + " " + JSON.stringify(por(db, "E1")));
  ok(!q(db, "SELECT 1 FROM sqlite_master WHERE name='saldo_divergencia'").length || !q(db, "SELECT 1 FROM saldo_divergencia WHERE resolvido_em IS NULL").length, "sem divergência de saldo");
  const del = await chamar(V.env, "DELETE", "/api/pedidos/E1");
  ok(del.status === 409, "peça já despachada não volta sozinha ao estoque: cancelar recusado (" + del.json.msg + ")");
  await conferirBanco(V, "so-estoque");
}

console.log("\n== 2. Pedido SÓ de fabricação e pedido MISTO");
{
  const V = abrir("misto"), { db } = V;
  await criar(V, "F1", "C9010", { fab: true });
  ok(!por(db, "F1").estoque && por(db, "F1").tecelagem > 0, "só fabricação: nada no Estoque " + JSON.stringify(por(db, "F1")));
  await criar(V, "X1", "C9011", { kit: 1, ed: 1, fab: true });
  const fab = por(db, "X1", "parte%").tecelagem;
  ok(fab > 0 && por(db, "X1", PE).estoque === 4, `misto: ${fab} na Tecelagem e 4 no Estoque, no mesmo pedido`);
  const c = await conf(V, "X1");
  for (const p of c.pecas.filter((x) => x.estoque || x.nivel === "kit" || /^(ED|KT)/.test(x.ref || ""))) await bipar(V, "X1", p.codigo);
  await revisar(V, "X1");
  ok(por(db, "X1", PE).expedicao === 4 && por(db, "X1", "parte%").tecelagem === fab, "estoque anda enquanto a fabricação segue parada na Tecelagem " + JSON.stringify(por(db, "X1")));
  await chamar(V.env, "GET", "/api/expedicao");
  const info = (await chamar(V.env, "GET", "/api/expedicao/X1/parcial")).json;
  ok(info.total === fab + 4 && info.chegou === 4, `Expedição espera TODAS: chegou ${info.chegou} de ${info.total}`);
  const f = await chamar(V.env, "POST", "/api/expedicao/X1", { fase: "fiscal" });
  ok(f.status === 409, "não fecha o pedido faltando as de fabricação (" + (f.json.msg || f.status) + ")");
  const exp = await conf(V, "X1", "expedicao");
  let n = 0;
  for (const p of exp.pecas) if ((await bipar(V, "X1", p.codigo, "expedicao")).status === "ok") n++;
  ok(n === 4, "na Expedição só bipam as 4 que chegaram (" + n + ")");
  const parc = await chamar(V.env, "POST", "/api/expedicao/X1/parcial", { motivo: "Cliente pediu antes", volumes: "1", pecas: 4 });
  ok(parc.status === 200 && por(db, "X1", PE)["expedicao:expedido"] === 4, "entrega parcial autorizada pelo admin: saem as 4 de estoque " + parc.status + " " + (parc.json.msg || "") + JSON.stringify(por(db, "X1")));
  const a = (await chamar(V.env, "GET", "/api/expedicao/X1/parcial")).json;
  ok(a.saiu === 4 && a.total === fab + 4, "saldo restante continua no mesmo pedido");
  await conferirBanco(V, "misto");
}

console.log("\n== 3. Reserva: dois pedidos disputando a última peça");
{
  const V = abrir("disputa"), { db, env } = V;
  const itens = [{ ref: "ED77C", cor: "AREIA", tam: "5", qtd: 2 }];
  const base = q(db, "SELECT * FROM pedidos WHERE numero_erp='C1001'")[0];
  for (const id of ["D1", "D2"]) inserir(db, "pedidos", { ...base, id, numero_erp: id, erp_sync_status: "enviado" });
  const [a, b] = [await M.montarReservaAtomica(env, "D1", itens), await M.montarReservaAtomica(env, "D2", itens)];
  await Promise.all([env.DB.batch(a.stmts), env.DB.batch(b.stmts)]);
  const f1 = await M.faltasDaReserva(env, "D1", a.alvo), f2 = await M.faltasDaReserva(env, "D2", b.alvo);
  const tot = q(db, "SELECT COALESCE(SUM(qtd),0) n FROM erp_reserva WHERE ref='ED77C'")[0].n;
  ok(f1.length + f2.length === 1 && tot === 2, `saldo 3, dois pedem 2: só um reserva (reservado ${tot})`);
}

console.log("\n== 4. Alteração e cancelamento (reserva e devolução)");
{
  const V = abrir("altera"), { db } = V;
  await criar(V, "A1", "C9020", { kit: 2, ed: 2 });
  const c = await conf(V, "A1");
  await bipar(V, "A1", c.pecas.find((p) => p.nivel === "kit").codigo);
  const ped = (await chamar(V.env, "GET", "/api/pedidos/A1")).json;
  const itens = (kit, ed) => [{ ...KIT(kit) }, ...(ed ? [ED(ed)] : [])];
  const put = (its, req) => chamar(V.env, "PUT", "/api/pedidos/A1", { ...(ped.pedido || ped), cliente_nome: (ped.pedido || ped).cliente_nome, itens: its }, { "x-req-id": req });
  let r = await put(itens(2, 4), "alt-sem");
  ok(r.status === 409 && r.json.error === "sem_estoque", "aumentar além do estoque é recusado sem mudar nada (" + r.json.msg + ")");
  ok(por(db, "A1").estoque === 5 && reservado(db, "A1").ED77C === 2, "nada mudou depois da recusa");
  r = await put(itens(2, 3), "alt-mais");
  ok(r.status === 200 && reservado(db, "A1").ED77C === 3 && por(db, "A1").estoque === 6, "aumentar com estoque: reserva e livro sobem " + r.status + " " + JSON.stringify(r.json).slice(0, 150));
  r = await put(itens(1, 1), "alt-menos");
  ok(r.status === 200, "reduzir quantidade " + r.status + " " + (r.json.msg || ""));
  ok(JSON.stringify(reservado(db, "A1")) === '{"ED77C":1,"KT900C":2,"KT900P":1}', "libera na hora só o que não tinha sido separado " + JSON.stringify(reservado(db, "A1")));
  ok(por(db, "A1").revisao === 3 && por(db, "A1").estoque === 1, "fica o kit já separado e 1 avulsa a separar " + JSON.stringify(por(db, "A1")));
  const kitsCod = q(db, "SELECT COUNT(*) n FROM peca_codigo WHERE pedido_id='A1' AND nivel='kit'")[0].n;
  ok(kitsCod === 1 && q(db, "SELECT COUNT(*) n FROM peca_codigo WHERE pedido_id='A1' AND nivel='peca'")[0].n === 4, "etiquetas do pedido acompanham (1 kit + 4 peças)");
  const del = await chamar(V.env, "DELETE", "/api/pedidos/A1");
  ok(del.status === 200 && !por(db, "A1").estoque && !por(db, "A1").revisao, "cancelar: saldo todo baixado como cancelado " + del.status + " " + JSON.stringify(por(db, "A1")));
  ok(JSON.stringify(reservado(db, "A1")) === '{"KT900C":2,"KT900P":1}', "o kit separado CONTINUA reservado até ser conferido " + JSON.stringify(reservado(db, "A1")));
  const pend = (await chamar(V.env, "GET", "/api/estoque-pedido/pendencias")).json.itens.filter((p) => p.pedido_id === "A1");
  ok(pend.length === 1 && pend[0].tipo === "devolucao", "pendência de devolução criada");
  await chamar(V.env, "POST", `/api/estoque-pedido/pendencias/${pend[0].id}/conferir`, { resultado: "ok" });
  await chamar(V.env, "POST", `/api/estoque-pedido/pendencias/${pend[0].id}/conferir`, { resultado: "ok" });
  ok(!Object.keys(reservado(db, "A1")).length, "conferido: volta a ficar disponível (repetir não muda nada)");
  ok(q(db, "SELECT COUNT(*) n FROM mov_producao WHERE pedido_id='A1'")[0].n > 5 && q(db, "SELECT COUNT(*) n FROM peca_codigo_anulado WHERE pedido_id='A1'")[0].n > 0, "histórico preservado");
  await conferirBanco(V, "altera");
}

console.log("\n== 5. Defeito, etiqueta do estoque (BT) e etiqueta de outro pedido");
{
  const V = abrir("defeito"), { db, env } = V;
  const base = q(db, "SELECT * FROM pedidos WHERE numero_erp='C1001'")[0];
  inserir(db, "pedidos", { ...base, id: "REPO", numero_erp: "R9", reposicao: 1, status: "novo" });
  const etq = (n) => { inserir(db, "reposicao_etiquetas", { numero: n, sku: "ED77C", cor: "AREIA", tamanho: "50X50", tipo: "avulso", modelo: "CAPA EDICAO", criada_por: "t" }); inserir(db, "reposicao_etiqueta_uso", { numero: n, pedido_id: "REPO", usada_por: "t" }); };
  for (const n of [900001, 900002, 900003]) etq(n);
  await criar(V, "B1", "C9030", { ed: 1 });
  await criar(V, "B2", "C9031", { ed: 1 });
  await conf(V, "B1"); await conf(V, "B2");
  let r = await bipar(V, "B1", "BT900001");
  ok(r.status === "ok" && por(db, "B1").revisao === 1, "etiqueta do estoque separa e move " + (r.dica || r.status));
  r = await bipar(V, "B2", "BT900001");
  ok(r.status !== "ok" && !por(db, "B2").revisao, "mesma etiqueta em outro pedido é recusada: " + (r.dica || r.status));
  const peca = (await conf(V, "B1", "expedicao")).pecas[0];
  r = await bipar(V, "B2", peca.codigo);
  ok(r.status === "outro_pedido", "código de outro pedido é recusado");
  let d = await chamar(env, "POST", "/api/estoque-pedido/B1/defeito", { codigo: peca.codigo, motivo: "Fio puxado" });
  ok(d.status === 200 && por(db, "B1").estoque === 1 && !por(db, "B1").revisao, "defeito: volta para separar outra " + d.status + " " + (d.json.msg || "") + " " + JSON.stringify(por(db, "B1")));
  ok(reservado(db, "B1").ED77C === 1, "o pedido continua com a reserva dele");
  r = await bipar(V, "B1", "BT900001");
  ok(r.status !== "ok" && /DEFEITO/.test(r.dica || ""), "etiqueta da peça com defeito fica bloqueada: " + r.dica);
  r = await bipar(V, "B1", "BT900002");
  ok(r.status === "ok" && por(db, "B1").revisao === 1, "outra peça é separada no lugar");
  const parte = cards(db, "B1")[0].parte;
  const chave = q(db, "SELECT chave FROM saldo_producao WHERE pedido_id='B1' AND qtd>0")[0].chave;
  const rt = await chamar(env, "POST", "/api/retrabalho", { pedido_id: "B1", parte, chave, qtd: 1, destino: "costura", motivo: "x", origem: "revisao", setor_responsavel: "corte" });
  ok(rt.status === 409 && rt.json.error === "peca_de_estoque", "peça de estoque não volta para a fabricação " + rt.status + " " + (rt.json.error || ""));
  await conferirBanco(V, "defeito");
}

console.log("\n== 6. Explosão: peças IGUAIS de pedidos diferentes");
{
  const V = abrir("explosao"), { db } = V;
  const base = q(db, "SELECT * FROM pedidos WHERE numero_erp='C1001'")[0];
  inserir(db, "pedidos", { ...base, id: "REPO", numero_erp: "R9", reposicao: 1, status: "novo" });
  for (const n of [900011, 900012]) { inserir(db, "reposicao_etiquetas", { numero: n, sku: "ED77C", cor: "AREIA", tamanho: "50X50", tipo: "avulso", modelo: "CAPA EDICAO", criada_por: "t" }); inserir(db, "reposicao_etiqueta_uso", { numero: n, pedido_id: "REPO", usada_por: "t" }); }
  await criar(V, "G1", "C8001, C8002", { ed: 1, origens: ["C8001", "C8002"] });
  ok(por(db, "G1").estoque === 2 && cards(db, "G1").length === 2, "um saldo só, um card de separação por pedido original " + JSON.stringify(cards(db, "G1")));
  const c = await conf(V, "G1");
  const de = (o) => c.pecas.find((p) => p.origem === o);
  let r = await bipar(V, "G1", de("C8001").codigo);
  ok(r.status !== "ok" && /escolha/i.test(r.dica || ""), "sem dizer o pedido não confirma: " + r.dica);
  r = await bipar(V, "G1", de("C8002").codigo, "separacao", "C8001");
  ok(r.status !== "ok" && /C8002/.test(r.dica || "") && !por(db, "G1").revisao, "peça do outro pedido: alerta e não confirma: " + r.dica);
  r = await bipar(V, "G1", "BT900011", "separacao", "C8001");
  ok(r.status === "ok" && por(db, "G1").revisao === 1, "etiqueta separada no pedido escolhido " + (r.dica || ""));
  r = await bipar(V, "G1", "BT900011", "separacao", "C8002");
  ok(r.status !== "ok" && /C8001/.test(r.dica || ""), "a mesma etiqueta no outro pedido: alerta: " + r.dica);
  const linha = q(db, "SELECT chave FROM saldo_producao WHERE pedido_id='G1' AND setor='revisao' AND qtd>0")[0].chave;
  ok(linha.endsWith("@C8001"), "quem andou foi o saldo do C8001 " + linha);
  await revisar(V, "G1");
  const ex = await conf(V, "G1", "expedicao");
  r = await bipar(V, "G1", "BT900011", "expedicao", "C8002");
  ok(r.status !== "ok", "na Expedição, etiqueta do C8001 conferindo o C8002 é recusada: " + (r.dica || r.status));
  r = await bipar(V, "G1", "BT900011", "expedicao", "C8001");
  ok(r.status === "ok", "no pedido certo confirma (separação/expedição parcial continuam) " + (r.dica || "") + " " + ex.total);
  await conferirBanco(V, "explosao");
}

console.log("\n== Correções da auditoria: remessa adiantada segue sozinha");
{
  const V = abrir("adiantada"), { db, env } = V;
  await criar(V, "F1", "C9100", { fab: true });
  const parte = q(db, "SELECT parte FROM saldo_producao WHERE pedido_id='F1' ORDER BY parte LIMIT 1")[0].parte;
  const url = (p) => "/api/producao/F1/" + encodeURIComponent(p);
  const setor = (s) => q(db, "SELECT COALESCE(SUM(qtd),0) n FROM saldo_producao WHERE pedido_id='F1' AND parte=? AND setor=?", parte, s)[0].n;
  const total = () => q(db, "SELECT COALESCE(SUM(qtd),0) n FROM saldo_producao WHERE pedido_id='F1' AND situacao<>'cancelado'")[0].n;
  const entrou = total();
  const linhas = q(db, "SELECT chave, qtd FROM saldo_producao WHERE pedido_id='F1' AND parte=? ORDER BY chave", parte);
  const cor = linhas[0].chave.split("¦")[0];
  const nCor = linhas.filter((l) => l.chave.split("¦")[0] === cor).reduce((a, l) => a + l.qtd, 0);
  await chamar(env, "POST", url(parte), { status: "fazendo", operador: "Teste" });
  let r = await chamar(env, "POST", url(parte) + "/enviar-parcial", { pecas: nCor, rotulo: cor });
  ok(r.status === 200 && setor("passadoria") === nCor && setor("tecelagem") > 0, "uma cor adianta para a Passadoria; o resto fica na Tecelagem " + (r.json.msg || ""));
  r = await chamar(env, "POST", url(parte + "@passadoria"), { setor: "corte" }, { "x-req-id": "fatia-1" });
  ok(r.status === 200 && setor("corte") === nCor && !setor("passadoria"), "a remessa adiantada segue para o Corte " + r.status + " " + (r.json.msg || ""));
  await chamar(env, "POST", url(parte + "@passadoria"), { setor: "corte" }, { "x-req-id": "fatia-1" });
  ok(setor("corte") === nCor && total() === entrou, "repetir o envio não duplica");
  await chamar(env, "POST", url(parte + "@corte"), { status: "fazendo", operador: "Teste" });
  await chamar(env, "POST", url(parte + "@corte"), { status: "pronto" });
  r = await chamar(env, "POST", url(parte + "@corte") + "/enviar-costura", { costureira: "Teste Costura", todas: true }, { "x-req-id": "cost-1" });
  ok(r.status === 200 && setor("costura") === nCor && !setor("corte"), "do Corte adiantado vai para a costureira " + r.status + " " + (r.json.msg || ""));
  r = await chamar(env, "POST", "/api/producao/romaneio-lote/" + encodeURIComponent(r.json.romaneio_id) + "/retorno", { todas: true }, { "x-req-id": "ret-1" });
  ok(r.status === 200 && setor("revisao") === nCor, "e volta para a Revisão com o resto ainda atrás " + (r.json.msg || ""));
  ok(setor("tecelagem") === entrou - nCor - q(db, "SELECT COALESCE(SUM(qtd),0) n FROM saldo_producao WHERE pedido_id='F1' AND parte<>?", parte)[0].n, "o que ficou na Tecelagem continua lá");
  await conferirBanco(V, "adiantada");

  console.log("\n== Correções da auditoria: dois salvando o mesmo pedido");
  const ped = (await chamar(env, "GET", "/api/pedidos/F1")).json;
  const base = ped.pedido || ped;
  const itens = (extra) => (ped.itens || base.itens).map((i, n) => (n ? i : { ...i, qtd: Number(i.qtd) + extra }));
  const put = (its, req) => chamar(env, "PUT", "/api/pedidos/F1", { ...base, itens: its }, req ? { "x-req-id": req } : {});
  const dois = await Promise.all([put(itens(5)), put(itens(5))]);
  const somaItens = () => q(db, "SELECT SUM(qtd) n FROM pedido_itens WHERE pedido_id='F1'")[0].n;
  ok(total() === somaItens() && total() === entrou + 5, "saldo continua igual ao pedido (" + total() + " x " + somaItens() + "), respostas " + dois.map((x) => x.status).join("/"));
  const comPreco = (ped.itens || base.itens).map((i, n) => (n ? { ...i } : { ...i, qtd: Number(i.qtd) + 5, valor_unit: 321 }));
  await put(comPreco);
  ok(q(db, "SELECT COUNT(*) n FROM pedido_itens WHERE pedido_id='F1' AND valor_unit=321")[0].n === 1 && total() === entrou + 5, "mudar só o preço grava o preço e não mexe nas peças");
}

console.log("\n== Correções da auditoria: devolução conferida por dois ao mesmo tempo");
{
  const V = abrir("pend"), { db, env } = V;
  await criar(V, "A2", "C9200", { ed: 2 });
  const c = await conf(V, "A2");
  await bipar(V, "A2", c.pecas.find((p) => p.nivel === "peca").codigo);
  await chamar(env, "DELETE", "/api/pedidos/A2");
  const pend = q(db, "SELECT id FROM estoque_pendencia WHERE pedido_id='A2' AND conferido_em IS NULL");
  ok(pend.length === 1 && reservado(db, "A2").ED77C === 1, "uma peça separada aguardando conferência");
  const u = "/api/estoque-pedido/pendencias/" + pend[0].id + "/conferir";
  const dois = await Promise.all([chamar(env, "POST", u, { resultado: "ok" }), chamar(env, "POST", u, { resultado: "ok" })]);
  ok(dois.every((x) => x.status === 200) && !reservado(db, "A2").ED77C, "liberada uma única vez " + dois.map((x) => x.status).join("/"));
}

console.log(falhas ? `\n${falhas} FALHA(S)` : "\nTODOS OS TESTES PASSARAM");
process.exit(falhas ? 1 : 0);
