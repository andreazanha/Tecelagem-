// Falhas críticas de setor que não podem voltar: Revisão, Separação, Transporte, loja e WhatsApp.  Rodar: node scripts/teste-setores-criticos.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const dir = resolve(".wrangler/bundle-setores");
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
const pedido = (id, extra = "") => db.exec(`INSERT INTO pedidos (id, cliente_nome, tipo) VALUES ('${id}','C','auto'); ${extra}`);
const card = (p, parte, setor, status) => db.exec(`INSERT INTO producao (pedido_id, parte, setor, status) VALUES ('${p}','${parte}','${setor}','${status}')`);
const onde = (p, parte) => db.prepare("SELECT setor, status FROM producao WHERE pedido_id=? AND parte=?").get(p, parte);

// Revisão: duas partes
pedido("rv"); card("rv", "parte-1", "revisao", "fazendo"); card("rv", "parte-2", "revisao", "fazendo");
let r = await chefe("POST", "/producao/rv/parte-1", { setor: "expedicao", status: "aguardando" });
ok(r.s === 409 && onde("rv", "parte-1").setor === "revisao" && onde("rv", "parte-1").status === "pronto", "Parte 1 enviada primeiro: fica revisada e avisa", r.j);
r = await chefe("POST", "/producao/rv/parte-2", { setor: "expedicao", status: "aguardando" });
ok(r.s === 200 && onde("rv", "parte-1").setor === "expedicao" && onde("rv", "parte-2").setor === "expedicao", "Parte 2 enviada: as duas vão para a Expedição", { r: r.j, a: onde("rv", "parte-1"), b: onde("rv", "parte-2") });
pedido("rv2"); card("rv2", "parte-1", "revisao", "fazendo"); card("rv2", "parte-2", "costura", "fazendo");
r = await chefe("POST", "/producao/rv2/parte-1", { setor: "expedicao", status: "aguardando" });
ok(r.s === 409 && onde("rv2", "parte-1").setor === "revisao" && onde("rv2", "parte-2").setor === "costura", "com a outra parte ainda na costura, não finaliza pela metade");

// TV: o que foi finalizado e já enviado adiante continua contando
pedido("tv1"); card("tv1", "parte-unica", "tecelagem", "fazendo"); db.exec("UPDATE producao SET pecas=9, iniciado_em=datetime('now','-1 hour') WHERE pedido_id='tv1'");
await chefe("POST", "/producao/tv1/parte-unica", { setor: "passadoria", status: "aguardando" });
r = await chefe("GET", "/dashboard/tecelagem");
ok(onde("tv1", "parte-unica").setor === "passadoria" && r.j?.pecas?.hoje === 9, "TV conta o produzido e enviado direto", r.j?.pecas);
r = await chefe("GET", "/dashboard/revisao");
ok(r.s === 200 && r.j?.pecas !== undefined || r.s === 200, "TV da Revisão responde", r.s);
r = await chefe("GET", "/dashboard/costura");
ok(r.s === 200, "TV da Costura responde", r.s);

// Separação: quem envia a produção bipa na Separação, mas não na Expedição
const sep = usuario("sep", { funcoes: ["producao.enviar"], paginas: ["separacao"] });
pedido("sp");
r = await sep("GET", "/pedidos/sp/conferencia?fase=separacao");
ok(r.s !== 403, "Separação consegue abrir a conferência", r.s);
r = await sep("POST", "/pedidos/sp/conferencia-bipar", { fase: "separacao", codigo: "X1" });
ok(r.s !== 403, "Separação consegue bipar", r.s);
r = await sep("POST", "/pedidos/sp/conferencia-bipar", { fase: "expedicao", codigo: "X1" });
ok(r.s === 403, "sem função da Expedição continua sem bipar lá", r.s);

// Transporte
const tr = usuario("tr", { paginas: ["transporte"] });
pedido("t1", "INSERT INTO expedicao (pedido_id, fase) VALUES ('t1','transporte')");
pedido("t2", "INSERT INTO expedicao (pedido_id, fase) VALUES ('t2','expedicao')");
r = await tr("POST", "/expedicao/t1", { fase: "entregue" });
ok(r.s === 200, "Transporte movimenta o que está no transporte", r);
r = await tr("POST", "/expedicao/t2", { fase: "fiscal" });
ok(r.s === 403, "Transporte não mexe no que está na Expedição", r.s);

// Loja: reenvio não duplica; a mesma compra dias depois entra
db.exec("INSERT INTO clientes (id,nome,cnpj,codigo_erp) VALUES ('cl','Loja X','11222333000181','55')");
db.exec("INSERT INTO loja_sessoes (token,tipo,ref,expira_em) VALUES ('sc','cliente','11222333000181',datetime('now','+1 day'))");
db.exec(`INSERT INTO erp_produtos (ref, tamanhos, cores) VALUES ('1012', '[{"medida":"U","tamanho":"U","atacado":50}]', '[{"numero":4,"nome":"Areia"}]')`);
const comprar = async () => (await app.fetch(new Request("http://t/api/loja/pedido", { method: "POST", headers: { "content-type": "application/json", "x-loja-sessao": "sc" }, body: JSON.stringify({ idem: "mesmo-carrinho", itens: [{ cod: "1012", medida: "U", corNome: "Areia", qtd: 2, preco: 50 }] }) }), env, { waitUntil() {}, passThroughOnException() {} })).json();
const total = () => db.prepare("SELECT COUNT(*) n FROM pedidos WHERE canal='loja_b2b'").get().n;
const [a, b] = await Promise.all([comprar(), comprar()]);
ok(total() === 1, "dois envios simultâneos criam um pedido", { a, b, n: total() });
const c = await comprar(); ok(c.duplicado && total() === 1, "reenvio logo depois não duplica", c);
db.exec("UPDATE pedidos SET created_at=datetime('now','-3 days') WHERE canal='loja_b2b'; UPDATE chaves_operacao SET criado_em=datetime('now','-3 days')");
const d = await comprar(); ok(!d.duplicado && total() === 2, "a mesma compra dias depois é um pedido novo", d);

// Rascunho atrasado não desfaz o envio
db.exec("INSERT INTO representantes (id,nome) VALUES ('rp','Rep')");
db.exec("INSERT INTO loja_sessoes (token,tipo,ref,nome,expira_em) VALUES ('sr','rep','rp','Rep',datetime('now','+1 day'))");
db.exec("UPDATE representantes SET ve_todos=1 WHERE id='rp'");
const rep = async (extra) => (await app.fetch(new Request("http://t/api/loja/pedido", { method: "POST", headers: { "content-type": "application/json", "x-loja-sessao": "sr" }, body: JSON.stringify({ cnpj: "11222333000181", cod_prazo: "1", itens: [{ cod: "1012", medida: "U", corNome: "Areia", qtd: 1, preco: 50 }], ...extra }) }), env, { waitUntil() {}, passThroughOnException() {} })).json();
const rasc = await rep({ acao: "espera" });
const situacao = () => db.prepare("SELECT erp_sync_status s FROM pedidos WHERE id=?").get(rasc.pedido_id)?.s;
const antesDoBatch = env.DB.batch.bind(env.DB);
env.DB.batch = async (st) => { env.DB.batch = antesDoBatch; db.prepare("UPDATE pedidos SET erp_sync_status='pendente' WHERE id=?").run(rasc.pedido_id); return antesDoBatch(st); }; // o envio entra no meio
const atrasado = await rep({ acao: "espera", pedido_id: rasc.pedido_id });
ok(atrasado.erro === "pedido_travado" && situacao() === "pendente", "rascunho atrasado não volta o pedido enviado para rascunho", { rasc, atrasado, s: situacao() });

// Tela "Criar reposição": dois envios simultâneos criam um pedido
db.exec("INSERT INTO clientes (id,nome,codigo_erp) VALUES ('big','BIG TRICOT','1')");
const rep2 = { itens: [{ tipo: "avulso", ref: "1012", cor: "Areia", tamanho: "U", qtd: 7 }] };
const nRep = () => db.prepare("SELECT COUNT(*) n FROM pedidos WHERE canal='reposicao'").get().n;
const [r1, r2] = await Promise.all([chefe("POST", "/reposicao/criar", rep2), chefe("POST", "/reposicao/criar", rep2)]);
ok(nRep() === 1 && [r1.s, r2.s].sort().join() === "200,409", "reposição enviada duas vezes cria um pedido e avisa", { r1, r2, n: nRep() });

// Romaneios: tassel só com a tela; desconto repetido não lança duas vezes
const exp = usuario("exp", { paginas: ["expedicao"] });
r = await exp("POST", "/romaneios/qualquer/tassel", {});
ok(r.s === 403, "tassel recusa quem não tem a tela Romaneios", r.s);
const desc = { pessoa: "Ana", tipo: "costura", valor: 10 };
await Promise.all([chefe("POST", "/romaneios/descontos", desc), chefe("POST", "/romaneios/descontos", desc)]);
ok(db.prepare("SELECT COUNT(*) n FROM descontos WHERE pessoa='Ana'").get().n === 1, "desconto enviado duas vezes lança uma");
pedido("rc"); db.exec("INSERT INTO romaneios_tassel (pedido_id,numero,cliente,retorno_em) VALUES ('rc','1','C',datetime('now'))");
r = await chefe("POST", "/romaneios/rc/tassel", {});
ok(r.s === 409 && r.j.error === "tudo_emitido" && db.prepare("SELECT COUNT(*) n FROM romaneios_tassel WHERE pedido_id LIKE 'rc%'").get().n === 1, "tassel retornado não é regravado nem repetido", r.j);
db.exec("INSERT INTO pedido_itens (id,pedido_id,produto,qtd,parte) VALUES ('irc','rc','Manta',20,'unico')");
db.exec("INSERT INTO romaneios_costura (pedido_id,numero,cliente,total_pecas,excluido) VALUES ('rc','1','C',20,1),('rc~2','1/2','C',20,0)");
r = await chefe("POST", "/romaneios/emitido/costura/rc/excluir", { excluido: false });
ok(r.s === 409, "não restaura romaneio cujas peças já estão em outro", r.j);

// Permissões
const ninguem = usuario("zero");
pedido("pm");
for (const rota of ["gerar-pdfs", "pdf", "romaneio-tassel", "codigo-terceiro"]) {
  r = await ninguem("POST", "/pedidos/pm/" + rota, {});
  ok(r.s === 403, "sem permissão não usa " + rota, r.s);
}
r = await ninguem("POST", "/produtos/cadastrar-do-pedido", { pedido_id: "pm" }); ok(r.s === 403, "sem tela não cadastra produtos", r.s);
r = await ninguem("POST", "/assistente", { pergunta: "oi" }); ok(r.s === 403, "assistente só administrador", r.s);
pedido("fx", "INSERT INTO expedicao (pedido_id, fase) VALUES ('fx','expedicao')");
db.exec("INSERT INTO pedido_itens (id,pedido_id,produto,qtd,parte) VALUES ('ifx','fx','Manta',2,'unico')");
await chefe("POST", "/expedicao/fx", { fase: "revisao" });
r = await chefe("POST", "/expedicao/fx", { fase: "fiscal" });
ok(r.s === 409, "voltar de fase não pula a bipagem", r);
card("fx", "parte-unica", "expedicao", "aguardando");
r = await chefe("POST", "/producao/fx/parte-unica", { setor: "fiscal" }); ok(r.s === 409, "produção não manda para o Fiscal", r.s);
pedido("t3", "INSERT INTO expedicao (pedido_id, fase) VALUES ('t3','transporte')");
r = await tr("POST", "/expedicao/t3", { fase: "expedicao" }); ok(r.s === 403, "tela Transporte não devolve pedido", r.s);
r = await tr("POST", "/expedicao/t3", { nf_numero: "9" }); ok(r.s === 403, "tela Transporte não grava nota", r.s);
const gestor = usuario("ges", { paginas: ["acessos"], funcoes: ["admin.usuarios"] });
r = await gestor("POST", "/usuarios", { id: "ges", nome: "ges", usuario: "u_ges", paginas: ["acessos", "compras", "pedidos"] });
ok(r.s === 403, "quem administra usuários não amplia o próprio acesso", r);
r = await gestor("POST", "/usuarios", { nome: "Novo", usuario: "novo1", senha: "senha-forte-1", paginas: ["acessos"] });
ok(r.s === 201 && db.prepare("SELECT perm_configurado p FROM usuarios WHERE usuario='novo1'").get().p === 1, "conta criada por não administrador nasce sem funções", r);

// Defeito na Revisão volta para a Costura, com quem fez
pedido("df"); card("df", "parte-unica", "revisao", "fazendo");
r = await chefe("POST", "/producao/df/parte-unica", { setor: "costura", status: "defeito", operador: "Maria" });
ok(onde("df", "parte-unica").setor === "costura" && db.prepare("SELECT status s FROM producao WHERE pedido_id='df'").get().s === "defeito", "peça com defeito volta para a Costura", r);

// WhatsApp
const anon = async (url) => (await app.fetch(new Request("http://t/api" + url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ telefone: "5511999999999", texto: "oi" }) }), env, { waitUntil() {}, passThroughOnException() {} })).status;
ok(await anon("/atendimento/entrada") === 401, "entrada de atendimento exige login");
db.exec("INSERT OR REPLACE INTO config (chave,valor) VALUES ('zapi_webhook_segredo','abc')");
ok(await anon("/atendimento/webhook") === 401 && await anon("/atendimento/webhook?s=abc") !== 401, "com segredo configurado, o webhook recusa quem não o tem");

// Pronta entrega: pedido apagado devolve o estoque uma vez
db.exec("INSERT INTO produtos (id,nome,estoque) VALUES ('pp','Kit',3)");
pedido("pe", "INSERT INTO produto_mov (id,produto_id,tipo,origem,qtd,pedido_id) VALUES ('mv','pp','saida','pronta-entrega',2,'pe')");
await chefe("DELETE", "/pedidos/pe");
ok(db.prepare("SELECT estoque e FROM produtos WHERE id='pp'").get().e === 5, "excluir pedido devolve a pronta entrega");

console.log(falhas ? falhas + " FALHA(S)" : "Tudo certo.");
process.exit(falhas ? 1 : 0);
