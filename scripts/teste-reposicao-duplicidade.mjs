// Reposição sem duplicar e exclusão segura: ponte REAL (bridge/sync.js) contra um Syntech de mentira.  Rodar: node scripts/teste-reposicao-duplicidade.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const dir = resolve("node_modules/.teste-duplicidade");
mkdirSync(dir, { recursive: true });
const out = join(dir, "app.mjs");
buildSync({ entryPoints: ["src/index.ts"], bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", external: ["cloudflare:*"] });
const app = (await import(pathToFileURL(out).href)).default;

const db = new DatabaseSync(":memory:");
for (const f of readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(join("migrations", f), "utf8"));
const norm = (a) => a.map((x) => (x === undefined ? null : typeof x === "boolean" ? Number(x) : x));
const le = (sql) => /^\s*(select|with)/i.test(sql) || /\breturning\b/i.test(sql);
const stmt = (sql, args = []) => ({
  bind: (...a) => stmt(sql, norm(a)),
  first: async () => db.prepare(sql).get(...args) ?? null,
  all: async () => ({ results: db.prepare(sql).all(...args) }),
  run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  _all: () => (le(sql) ? { results: db.prepare(sql).all(...args) } : ({ results: [], meta: { changes: Number(db.prepare(sql).run(...args).changes) } })),
});
const env = { DB: { prepare: (sql) => stmt(sql), batch: async (l) => { db.exec("BEGIN"); try { const r = l.map((s) => s._all()); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } } }, BUCKET: { put: async () => {}, get: async () => null } };

let falhas = 0;
const ok = (cond, nome, extra) => { if (!cond) { falhas++; console.log("FALHA - " + nome + (extra !== undefined ? "  → " + JSON.stringify(extra) : "")); } else console.log("OK    - " + nome); };
const chamar = async (token, metodo, url, corpo) => {
  const r = await app.fetch(new Request("http://t/api" + url, { method: metodo, headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: corpo ? JSON.stringify(corpo) : undefined }), env, { waitUntil() {}, passThroughOnException() {} });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { s: r.status, j };
};
const usuario = (id, { admin = 0, paginas = [], configurado = 1, funcoes = [] } = {}) => {
  db.prepare("INSERT INTO usuarios (id,nome,usuario,senha,admin,paginas,perm_configurado) VALUES (?,?,?,?,?,?,?)").run(id, id, "u_" + id, "x", admin, JSON.stringify(paginas), configurado);
  for (const f of funcoes) db.prepare("INSERT INTO usuario_permissoes (usuario_id,permissao) VALUES (?,?)").run(id, f);
  db.prepare("INSERT INTO sessoes (token,usuario_id,expira_em) VALUES (?,?,datetime('now','+1 day'))").run("t-" + id, id);
  return (m, u, b) => chamar("t-" + id, m, u, b);
};
const chefe = usuario("chefe", { admin: 1 });
env.INTEGRACAO_TOKEN = "segredo";
db.exec("INSERT OR REPLACE INTO config (chave,valor) VALUES ('reposicao_compra_ativo','1')");
db.exec(`INSERT INTO erp_produtos (ref, tamanhos, cores) VALUES ('AV1-1', '[{"tamanho":"U","atacado":10}]', '[{"numero":4,"nome":"VERDE"}]')`);

// ── Syntech de mentira + as funções reais da ponte ──
const src = readFileSync("bridge/sync.js", "utf8").split("\r\n").join("\n");
const pega = (ini) => { const i = src.indexOf(ini); if (i < 0) throw new Error("não achei " + ini); return src.slice(i, src.indexOf("\n}\n", i) + 3); };
const linha = (ini) => { const i = src.indexOf(ini); return src.slice(i, src.indexOf("\n", i) + 1); };
const codigo = [pega("async function avisarLoteIntegrado"), pega("async function pcDoLote"), pega("async function rodadaReposicaoCompra"), linha("function marcaDoPedido"), pega("function observacaoDoPedido"), pega("async function gravarUmPedido"), linha("function dataUSA")].join("\n");
const syn = { compras: [], vendas: [] };
const rede = { semAviso: false, consultaFora: false, commitIncerto: false, antesDeGravar: null };
const query = async (_d, sql, p = []) => {
  if (rede.consultaFora && /FROM PED(IDO|_COMPRA) WHERE/.test(sql)) throw new Error("conexão perdida");
  if (sql.includes("FROM PED_COMPRA")) return syn.compras.filter((x) => x.obs.includes(p[0]));
  if (sql.includes("FROM PEDIDO WHERE")) return syn.vendas.filter((x) => String(x.cli) === String(p[0]) && x.obs.includes(p[1]));
  if (sql.includes("APP_CLIENTES_SEARCH")) return [{ CODIGO: 77, COD_PRAZO: 3 }];
  return [];
};
const transacao = async () => ({ novo: [] });
const trQuery = async (tr, sql, p) => {
  if (sql.includes("INSERT INTO PED_COMPRA")) { if (rede.antesDeGravar) await rede.antesDeGravar(); const NUMERO = 100 + syn.compras.length; tr.novo.push([syn.compras, { NUMERO, obs: p[6] }]); return { NUMERO }; }
  if (sql.includes("app_pedido_insert_v2")) { const NUMERO = 500 + syn.vendas.length; tr.novo.push([syn.vendas, { NUMERO, cli: p[3], obs: p[4] }]); return [{ NUMERO }]; }
  return [];
};
const trCommit = async (tr) => { for (const [t, x] of tr.novo) t.push(x); if (rede.commitIncerto) { rede.commitIncerto = false; throw new Error("conexão caiu no commit"); } };
const trRollback = async () => {};
const fetchPonte = async (url, o = {}) => {
  if (rede.semAviso && /lote-integrado|pedido-erp-/.test(url)) throw new Error("sem internet");
  return app.fetch(new Request(url, o), env, { waitUntil() {}, passThroughOnException() {} });
};
const ponte = new Function("query", "transacao", "trQuery", "trCommit", "trRollback", "formatarDoc", "fetch", "CONFIG", "log", "PONTE_VERSAO", codigo + "\nreturn { rodadaReposicaoCompra, gravarUmPedido };")(
  query, transacao, trQuery, trCommit, trRollback, (x) => x, fetchPonte, { api: { base: "http://t", token: "segredo" } }, () => {}, "teste");
const rodar = () => ponte.rodadaReposicaoCompra({});
const expirar = () => db.exec("UPDATE reposicao_lancamentos SET enviado_ponte_em=datetime('now','-11 minutes') WHERE status='integrando'");

const limpa = () => { db.exec("DELETE FROM producao_op_estoque; DELETE FROM reposicao_lancamentos; DELETE FROM reposicao_chaves; DELETE FROM producao; DELETE FROM pedido_itens; DELETE FROM pedidos; DELETE FROM limpeza_backup"); syn.compras.length = 0; };
const criar = (qtd = 10, extra = {}) => chefe("POST", "/integracao/reposicao-produzir", { modo: "pronto", itens: [{ ref: "AV1-1", cor: "VERDE", tipo: "avulso", modelo: "T", qtd }], ...extra });
const ops = () => db.prepare("SELECT * FROM producao_op_estoque ORDER BY rowid").all();
const lotes = () => db.prepare("SELECT * FROM reposicao_lancamentos ORDER BY rowid").all();
const lancar = (ids) => chefe("POST", "/integracao/reposicao-lancar", { op_ids: ids });
const preparar = async (qtd) => { limpa(); await criar(qtd); const o = ops()[0]; await lancar([o.id]); return o; };
const excluir = (o, corpo) => chefe("DELETE", "/pedidos/" + o.pedido_id, corpo);

// 1. confirmação perdida
await preparar(); rede.semAviso = true; await rodar(); rede.semAviso = false;
ok(syn.compras.length === 1 && lotes()[0].status === "integrando", "sem internet na confirmação: PC gravado e lote reservado");
await rodar(); ok(syn.compras.length === 1, "rodada seguinte não pega o lote reservado");
expirar(); await rodar();
ok(syn.compras.length === 1 && lotes()[0].status === "aguardando_recebimento" && lotes()[0].syntech_pc_numero === "100", "depois acha o PC existente e não cria outro", lotes()[0]);
// 2. conexão cai no commit
await preparar(); rede.commitIncerto = true; await rodar();
ok(syn.compras.length === 1 && lotes()[0].status === "aguardando_recebimento", "queda no commit: reconhece o PC gravado", lotes()[0]);
// 3. não dá para consultar o Syntech
await preparar(); rede.consultaFora = true; await rodar(); rede.consultaFora = false;
ok(syn.compras.length === 0, "sem conseguir conferir, não grava");
expirar(); await rodar(); ok(syn.compras.length === 1, "volta a gravar quando a conexão volta");
// 4. duas pontes ao mesmo tempo
await preparar(); await Promise.all([rodar(), rodar()]);
ok(syn.compras.length === 1, "duas rodadas ao mesmo tempo geram um PC só", syn.compras.length);

// 5. excluir na fila
let o = await preparar(); let r = await excluir(o); await rodar();
ok(r.s === 200 && !syn.compras.length && !ops().length && lotes()[0].status === "cancelado", "excluída na fila: nunca vira PC", { s: r.s, l: lotes() });
ok(db.prepare("SELECT COUNT(*) n FROM limpeza_backup WHERE tabela='reposicao_exclusao'").get().n === 1, "exclusão fica no histórico");
o = await preparar(); r = await chefe("POST", "/integracao/producao-op-excluir", { id: o.id }); await rodar();
ok(r.s === 200 && !syn.compras.length && lotes()[0].status === "cancelado", "excluir pela tela de produção também tira da fila", r.j);
// 6. excluir durante a integração
o = await preparar(); let durante; rede.antesDeGravar = async () => { durante = await excluir(o); rede.antesDeGravar = null; }; await rodar();
ok(durante.s === 409 && durante.j.error === "reposicao_enviando" && ops().length === 1 && syn.compras.length === 1, "durante o envio não deixa excluir", durante);
// 7. excluir com PC já criado
r = await excluir(o);
ok(r.s === 409 && r.j.confirmar === "100" && /100/.test(r.j.msg) && /aguardando recebimento/.test(r.j.msg) && ops().length === 1, "com PC: informa número e situação e não apaga", r.j);
r = await excluir(o, { confirmar: "100" }); ok(r.s === 409, "sem motivo não apaga");
r = await excluir(o, { confirmar: "100", motivo: "engano" });
ok(r.s === 200 && !ops().length && lotes()[0].status === "cancelado" && lotes()[0].syntech_pc_numero === "100", "master confirma: apaga e guarda o PC no histórico", { r: r.j, l: lotes() });
// 8. estoque já movimentado
o = await preparar(); await rodar(); db.exec("UPDATE reposicao_lancamentos SET status='entrada_confirmada'");
r = await excluir(o); ok(r.s === 409 && /estorno/.test(r.j.msg) && ops().length === 1, "com entrada no estoque não há exclusão simples", r.j);
const comum = usuario("comum", { funcoes: ["reposicao.nova"], paginas: ["reposicao"] });
r = await comum("POST", "/integracao/producao-op-excluir", { id: o.id, confirmar: "100", motivo: "x" });
ok(r.s === 403 && ops().length === 1, "estorno só com o master", r);

// 9. clique duplo / reenvio / tentativas simultâneas
limpa(); await Promise.all([criar(10, { chave: "k1" }), criar(10, { chave: "k1" })]);
ok(ops().length === 1, "mesma aprovação enviada duas vezes cria uma ordem", ops().length);
r = await criar(10, { chave: "k1" }); ok(r.j.repetido && ops().length === 1, "reenvio depois de queda de internet não repete", r.j);
r = await criar(10, { chave: "k2" }); ok(r.s === 409 && r.j.error === "possivel_duplicada" && ops().length === 1, "reposição igual: avisa", r.j);
r = await criar(10, { chave: "k2", confirmar_duplicada: true }); ok(r.j.ok && ops().length === 2, "confirmada, cria");
r = await criar(7, { chave: "k3" }); ok(r.j.ok && ops().length === 3, "quantidade diferente não avisa");
const ids = [ops()[0].id]; const dois = await Promise.all([lancar(ids), lancar(ids)]);
ok(lotes().length === 1 && dois.filter((x) => x.j.ok).length === 1, "aprovar o lançamento duas vezes cria um lote", lotes().length);
limpa(); const op = { ref: "AV1-1", cor: "VERDE", tipo: "avulso", modelo: "T", qtd: 5 };
await Promise.all([chefe("POST", "/integracao/producao-op", op), chefe("POST", "/integracao/producao-op", op)]);
ok(ops().length === 1, "duas ordens avulsas simultâneas viram uma", ops().length);

// etiqueta de reposição já lançada não volta a valer se o pedido sumir
limpa();
db.exec("INSERT INTO reposicao_etiquetas (numero, sku, cor, tamanho) VALUES (1,'AV1-1','verde','')");
await criar(1, { chave: "e1" }); o = ops()[0]; await lancar([o.id]);
db.prepare("INSERT INTO reposicao_etiqueta_uso (numero, pedido_id) VALUES (1,?)").run(o.pedido_id);
db.prepare("DELETE FROM pedidos WHERE id=?").run(o.pedido_id);
r = await chefe("POST", "/integracao/reposicao-produzir", { modo: "pronto", chave: "e2", confirmar_duplicada: true, itens: [{ ref: "AV1-1", cor: "verde", tipo: "avulso", modelo: "T", qtd: 1, etiquetas: ["BT1"] }] });
ok(r.j.error === "etiqueta_usada", "etiqueta de peça já lançada não entra de novo", r.j);

// 10. pedido de venda: mesma proteção
const venda = { id: "abc123def456789", cnpj: "1", itens: [{ ref: "1012", erp_tamanho: "U", qtd: 2, valor_unit: 50, cod_cor: 4 }] };
const a = await ponte.gravarUmPedido({}, venda), b = await ponte.gravarUmPedido({}, venda);
ok(syn.vendas.length === 1 && a.numero === b.numero, "pedido de venda sem confirmação não é gravado duas vezes", syn.vendas.length);
rede.consultaFora = true; const e = await ponte.gravarUmPedido({}, { ...venda, id: "outro" }).catch((x) => x); rede.consultaFora = false;
ok(e.semEnvio === true && syn.vendas.length === 1, "sem conseguir conferir, o pedido fica pendente");

console.log(falhas ? falhas + " FALHA(S)" : "Tudo certo.");
process.exit(falhas ? 1 : 0);
