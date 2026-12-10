// Segurança de acessos, com o servidor inteiro (src/index.ts) num banco em memória.  Rodar: node scripts/teste-seguranca-acessos.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const dir = resolve("node_modules/.teste-seguranca");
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
  _all: () => (le(sql) ? { results: db.prepare(sql).all(...args) } : (db.prepare(sql).run(...args), { results: [] })),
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
const antigo = usuario("antigo", { configurado: 0, paginas: ["corte"] });
const nada = usuario("nada");
const gestor = usuario("gestor", { funcoes: ["admin.usuarios", "admin.permissoes", "producao.iniciar"] });
usuario("alvo", { funcoes: ["expedicao.fase"] });
usuario("outrochefe", { admin: 1 });

console.log("\n== Ninguém sem direito toma conta de um administrador");
ok((await antigo("POST", "/setores/acesso/antigo", { funcoes: ["admin.usuarios"], setores: [] })).s === 403, "conta nunca configurada não dá permissão a si mesma");
ok((await antigo("GET", "/setores/acesso/chefe")).s === 403, "nem consulta o acesso dos outros");
ok((await antigo("POST", "/usuarios/outrochefe/resetar-senha")).s === 403, "nem zera senha");
ok((await antigo("POST", "/setores", { nome: "X" })).s === 403, "nem cria setor");
ok((await gestor("POST", "/usuarios/outrochefe/resetar-senha")).s === 403, "quem administra usuários não zera senha de administrador");
ok((await gestor("POST", "/setores/acesso/outrochefe", { funcoes: [], setores: [] })).s === 403, "nem mexe no acesso de administrador");
ok((await gestor("POST", "/setores/acesso/gestor", { funcoes: ["admin.usuarios", "pcp.liberar"], setores: [] })).s === 403, "não muda o próprio acesso");
ok((await gestor("POST", "/setores/acesso/alvo", { funcoes: ["pcp.liberar"], setores: [] })).s === 403, "não dá o que não tem");
ok((await gestor("POST", "/setores/acesso/alvo", { funcoes: ["expedicao.fase", "producao.iniciar"], setores: [] })).s === 200, "dá o que tem e mantém o que a pessoa já tinha");
ok((await chefe("POST", "/setores/acesso/gestor", { funcoes: ["admin.usuarios"], setores: [] })).s === 200, "o administrador continua podendo tudo");
db.prepare("UPDATE usuarios SET paginas=? WHERE id=?").run(JSON.stringify(["corte","pedidos"]), "alvo");
ok((await gestor("POST", "/usuarios", { id: "alvo", nome: "Alvo", usuario: db.prepare("SELECT usuario u FROM usuarios WHERE id=?").get("alvo").u, paginas: [] })).s === 201, "quem só administra usuários salva o cadastro");
ok(db.prepare("SELECT paginas p FROM usuarios WHERE id=?").get("alvo").p === JSON.stringify(["corte","pedidos"]), "e as telas da pessoa continuam como estavam");

console.log("\n== Usuário sem permissão não apaga nem altera dados");
db.exec("INSERT INTO representantes (id,nome) VALUES ('rep1','Rep Teste')");
const mats = () => Number(db.prepare("SELECT COUNT(*) n FROM materiais").get().n);
const antes = mats();
for (const [m, u, b, nome] of [
  ["POST", "/materiais/excluir-todos", { categoria: "encarte" }, "apagar a matéria-prima"],
  ["DELETE", "/materiais/qualquer", null, "apagar um material"],
  ["DELETE", "/representantes/rep1", null, "apagar representante"],
  ["POST", "/operadores", { nome: "Z", senha: "1" }, "trocar senha de operador"],
  ["POST", "/produtos", { nome: "P" }, "criar produto"],
  ["DELETE", "/produtos/x", null, "apagar produto"],
  ["POST", "/insumos/x/mov", { qtd: 1 }, "mexer em insumo"],
  ["POST", "/modelos", { nome: "M" }, "criar modelo"],
  ["DELETE", "/prestadores/x", null, "apagar prestador"],
  ["POST", "/romaneios/descontos", { valor: 1 }, "lançar desconto"],
  ["POST", "/producao/p1/parte-1/concluir", null, "apagar cartão de produção"],
  ["POST", "/producao/p1/parte-1", {}, "voltar cartão para aguardando"],
  ["POST", "/producao/p1/parte-1/cliente", { cliente: "Y" }, "trocar o cliente do cartão"],
]) { const r = await nada(m, u, b); ok(r.s === 403, "recusa " + nome, r); }
ok(mats() === antes && db.prepare("SELECT 1 x FROM representantes WHERE id='rep1'").get(), "nada foi apagado");

console.log("\n== Quem trabalha na tela continua trabalhando");
const cad = usuario("cad", { paginas: ["cadastros"] });
const com = usuario("com", { paginas: ["comercial"] });
const prod = usuario("prod", { paginas: ["corte"], funcoes: ["producao.finalizar", "producao.iniciar"] });
ok((await cad("POST", "/modelos", { nome: "Modelo Teste", parte: 1 })).s < 300, "Cadastros cria modelo");
ok((await com("DELETE", "/representantes/rep1")).s === 200, "Comercial gerencia representante");
ok((await prod("POST", "/producao/p1/parte-1/concluir")).s === 200, "produção conclui cartão");
ok((await prod("POST", "/operadores/validar", { id: "x", senha: "1" })).s !== 403, "confirmação do operador segue aberta");
ok((await prod("POST", "/produtos/cadastrar-do-pedido", { pedido_id: "x" })).s !== 403, "cadastrar produtos do pedido segue aberto");
ok((await antigo("POST", "/modelos", { nome: "Outro", parte: 1 })).s < 300, "conta nunca configurada trabalha como antes");

console.log("\n== A senha é criada pelo administrador");
db.exec("INSERT INTO usuarios (id,nome,usuario,senha,admin,paginas,senha_definida) VALUES ('sem','Sem','sem.senha','',0,'[]',0)");
const fora = (u, b) => chamar("", "POST", u, b);
ok((await fora("/usuarios/definir-senha", { usuario: "sem.senha", senha: "invasor123" })).s === 403, "de fora ninguém cria a senha de quem não tem");
const lg = await fora("/usuarios/login", { usuario: "sem.senha" });
ok(lg.s === 403 && !lg.j.primeiro_acesso, "o login manda pedir ao administrador", lg.j);
ok((await chefe("POST", "/usuarios", { nome: "Novo", usuario: "novo.func", paginas: [] })).s === 400, "usuário novo precisa de senha");
ok((await chefe("POST", "/usuarios", { nome: "Novo", usuario: "novo.func", senha: "curta", paginas: [] })).s === 400, "senha curta é recusada");
ok((await chefe("POST", "/usuarios", { nome: "Outro", usuario: "sem.senha", senha: "senhaboa123", paginas: [] })).s === 409, "usuário novo não sobrescreve um login que já existe");
ok((await chefe("POST", "/usuarios/sem/resetar-senha", {})).s === 400, "redefinir exige a senha nova");
ok((await chefe("POST", "/usuarios/sem/resetar-senha", { senha: "senhaboa123" })).s === 200, "o administrador cria a senha");
ok((await fora("/usuarios/login", { usuario: "sem.senha", senha: "senhaboa123" })).j.ok === true, "a pessoa entra com a senha dada");

db.prepare("INSERT INTO usuarios (id,nome,usuario,senha,admin,paginas,perm_configurado) VALUES ('etq','Etiquetas','etq_t','x',0,'[]',1)").run();
db.prepare("INSERT INTO usuario_permissoes (usuario_id,permissao) VALUES ('etq','expedicao.etiquetas')").run();
db.prepare("INSERT INTO sessoes (token,usuario_id,expira_em) VALUES ('tok_etq','etq',datetime('now','+1 day'))").run();
ok((await chamar("tok_etq", "GET", "/etiquetas/modelos")).s === 200, "só a função de etiquetas já abre os modelos de etiqueta");
ok((await chamar("tok_etq", "GET", "/relatorios/vendas")).s === 403, "e não abre o resto");

console.log(falhas ? `\n${falhas} FALHA(S)` : "\nTudo certo.");
process.exit(falhas ? 1 : 0);
