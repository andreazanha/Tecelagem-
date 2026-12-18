// Lista de nomes por setor do equipamento, com o servidor inteiro num banco em memória.  Rodar: node scripts/teste-equipamento-setor.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const dir = resolve(".wrangler/bundle-equipamento");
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

// Os vínculos abaixo repetem os do cadastro real em 10/12/2026 (setor principal e setores marcados).
const hash = async (t) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, "0")).join("");
db.exec("DELETE FROM sessoes; DELETE FROM usuario_setores; DELETE FROM usuario_permissoes; DELETE FROM usuarios");
const pessoa = (id, nome, { principal = "", setores = [], admin = 0 } = {}) => {
  db.prepare("INSERT INTO usuarios (id,nome,usuario,senha,admin,paginas,setor_principal,perm_configurado,senha_definida) VALUES (?,?,?,?,?,?,?,1,1)").run(id, nome, id, "x", admin, "[]", principal);
  for (const s of setores) db.prepare("INSERT INTO usuario_setores (usuario_id,setor_id,ver,editar) VALUES (?,?,1,0)").run(id, s);
};
pessoa("betania", "Betania", { principal: "revisao", setores: ["revisao"] });
pessoa("beatriz", "Beatriz", { setores: ["revisao", "corte", "fiscal"] });
pessoa("gaby", "Gaby", { admin: 1, setores: ["revisao", "corte"] });
pessoa("ray", "Ray", { principal: "expedicao", setores: ["expedicao", "revisao"] });
pessoa("natalia", "Natalia", { principal: "corte", setores: ["corte"] });
pessoa("jenifer", "Jenifer", { principal: "fiscal", setores: ["fiscal"] });
pessoa("andre", "andre", { admin: 1 });
db.prepare("INSERT OR REPLACE INTO config (chave,valor) VALUES (?,?)").run("login_modos", "1");
const aparelho = async (nome, setor, modo) => {
  db.prepare("INSERT INTO equipamentos (id,nome,setor,modo,chave_hash) VALUES (?,?,?,?,?)").run(nome, nome, setor, modo, await hash("k-" + nome));
  return async (url, token) => {
    const r = await app.fetch(new Request("http://t/api" + url, { headers: { cookie: "bt_equip=k-" + nome, ...(token ? { authorization: "Bearer " + token } : {}) } }), env, { waitUntil() {}, passThroughOnException() {} });
    return r.json();
  };
};
const nomes = async (a, token) => (await a("/acesso/pessoas", token)).map((p) => p.nome).sort().join(", ");
const REVISAO = "Beatriz, Betania, Gaby, Ray";
const rev = await aparelho("revisao", "revisao", "compartilhado");
const corte = await aparelho("corte", "corte", "compartilhado");
const adm = await aparelho("administrador", "", "individual");
const igual = async (a, esperado, nome, token) => { const v = await nomes(a, token); ok(v === esperado, nome, v); };

console.log("== Terminal da Revisão");
await igual(rev, REVISAO, "sem ninguém conectado (depois do logout): só os 4 da Revisão");
db.prepare("INSERT INTO sessoes (token,usuario_id,expira_em,equipamento_id) VALUES (?,?,datetime(?,?),?)").run("t1", "ray", "now", "+1 day", "revisao");
await igual(rev, REVISAO, "com alguém conectado (troca de usuário): os mesmos 4", "t1");
db.prepare("DELETE FROM sessoes").run();
await igual(rev, REVISAO, "depois de sair: continua só os 4");
await igual(corte, "Beatriz, Gaby, Natalia", "outro setor mostra só os dele");
await igual(adm, "Beatriz, Betania, Gaby, Jenifer, Natalia, Ray, andre", "aparelho sem setor mostra todos");
db.prepare("DELETE FROM usuario_setores WHERE usuario_id=? AND setor_id=?").run("beatriz", "revisao");
await igual(rev, "Betania, Gaby, Ray", "tirou o vínculo no cadastro: sai da lista na hora");
db.prepare("INSERT INTO usuario_setores (usuario_id,setor_id,ver,editar) VALUES (?,?,1,0)").run("beatriz", "revisao");

console.log("== Individual continua como antes");
const ind = await aparelho("pc-revisao", "revisao", "individual");
const todos = (await ind("/acesso/pessoas")).map((p) => p.nome);
ok(todos.length === 7 && todos[0] === "Betania", "individual com setor mostra todos, setor principal primeiro", todos);

console.log("== Terminal e regra geral");
const term = await aparelho("terminal-fiscal", "fiscal", "terminal");
await igual(term, "Beatriz, Jenifer", "terminal de outro setor segue a mesma regra");
db.prepare("UPDATE usuarios SET bloqueado=1 WHERE id=?").run("beatriz");
await igual(rev, "Betania, Gaby, Ray", "usuário bloqueado não aparece");
db.prepare("UPDATE usuarios SET bloqueado=0 WHERE id=?").run("beatriz");
pessoa("nova", "Nova", { principal: "revisao" });
await igual(rev, "Beatriz, Betania, Gaby, Nova, Ray", "usuário novo do setor entra sozinho");
db.prepare("DELETE FROM usuarios WHERE id=?").run("nova");

console.log("== Digitar outro usuário: exige senha e respeita permissões");
db.prepare("UPDATE usuarios SET senha=? WHERE id=?").run("Teste#2026", "natalia");
const enviar = async (url, corpo, cab = {}) => {
  const r = await app.fetch(new Request("http://t/api" + url, { method: "POST", headers: { cookie: "bt_equip=k-revisao", "content-type": "application/json", ...cab }, body: JSON.stringify(corpo) }), env, { waitUntil() {}, passThroughOnException() {} });
  return { s: r.status, j: await r.json().catch(() => ({})) };
};
ok((await enviar("/usuarios/login", { usuario: "natalia", senha: "errada" })).s === 401, "de fora do setor: senha errada não entra");
const entrou = await enviar("/usuarios/login", { usuario: "natalia", senha: "Teste#2026" });
ok(entrou.s === 200 && !!entrou.j.token, "de fora do setor: com a senha entra", entrou.s);
const alvo = { metodo: "POST", caminho: "/api/usuarios" };
ok((await enviar("/acesso/autorizar", { usuario: "natalia", senha: "errada", ...alvo })).s === 401, "confirmar operação exige a senha");
const aut = await enviar("/acesso/autorizar", { usuario: "natalia", senha: "Teste#2026", ...alvo });
ok(aut.s === 200 && !!aut.j.autoriza, "confirmação com a senha certa gera a chave", aut.s);
const feito = await enviar("/usuarios", { nome: "x", usuario: "x", senha: "12345678" }, { "x-autoriza": aut.j.autoriza });
ok(feito.s === 403, "quem não tem a permissão continua recusado depois de confirmar", feito.s);

console.log("== Formulário do equipamento");
const tela = readFileSync("web/src/pages/Equipamentos.tsx", "utf8");
ok(["este?.setor", "este?.modo", "este?.bloqueio_min", "este?.nome"].every((c) => tela.includes(c)), "o formulário recarrega quando o cadastro salvo muda");

// Setor criado DEPOIS (na tela Setores) tem de aparecer na escolha do setor do computador.
db.prepare("INSERT OR IGNORE INTO setores (id, nome, ordem) VALUES ('atelie','Ateliê',99)").run();
db.prepare("INSERT OR IGNORE INTO setores (id, nome, ordem, ativo) VALUES ('antigo','Setor desligado',98,0)").run();
db.prepare("INSERT INTO sessoes (token,usuario_id,expira_em) VALUES ('tadm','andre',datetime('now','+1 day'))").run();
const painel = await chamar("tadm", "GET", "/acesso/painel");
ok(painel.s === 200 && Array.isArray(painel.j.setores) && painel.j.setores.some((x) => x.id === "atelie" && x.nome === "Ateliê"), "o painel traz o setor criado depois", painel.s);
ok(painel.s === 200 && !painel.j.setores.some((x) => x.id === "antigo"), "setor desligado não é oferecido");
ok(painel.s === 200 && painel.j.setores.some((x) => x.id === "tecelagem"), "os setores de sempre continuam na lista");
ok(tela.includes("p.setores"), "a tela usa a lista de setores do servidor");
db.prepare("INSERT INTO usuario_setores (usuario_id,setor_id,ver,editar) VALUES ('ray','atelie',1,0)").run();
const atelie = await aparelho("atelie", "atelie", "compartilhado");
ok((await nomes(atelie)) === "Ray", "computador de um setor novo lista só quem é daquele setor", await nomes(atelie));
console.log(falhas ? falhas + " FALHA(S)" : "TUDO CERTO");
process.exit(falhas ? 1 : 0);
