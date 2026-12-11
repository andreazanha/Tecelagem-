// Teste local de PERMISSÕES de usuários fictícios no servidor (Gestão de Catálogos). Senhas fictícias, só no banco local.
const base = "http://localhost:8794";
const SENHA = "Teste1234!";
async function login(usuario, senha) { const r = await fetch(base + "/api/usuarios/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ usuario, senha }) }); const m = /bt_sess=([^;]+)/.exec(r.headers.get("set-cookie") || ""); return m ? m[1] : null; }
async function post(tok, url, body) { const r = await fetch(base + url, { method: "POST", headers: { cookie: "bt_sess=" + tok, "content-type": "application/json" }, body: JSON.stringify(body) }); return r.status; }
async function get(tok, url) { const r = await fetch(base + url, { headers: { cookie: "bt_sess=" + tok } }); return r.status; }
const adm = await login("admin", "admin");
for (const u of ["tst-sem", "tst-alterar", "tst-total"]) await post(adm, "/api/usuarios", { nome: "TESTE " + u, usuario: u, senha: SENHA, admin: false, paginas: ["gestao-catalogos"] });
const ps = { "Administrador": adm };
for (const u of ["tst-sem", "tst-alterar", "tst-total"]) ps[u] = await login(u, SENHA);
const testes = [
  ["esconder por público (alterar)", (t) => post(t, "/api/visibilidade/alvo", { chaves: ["tst-x"], alvo: "cliente", esconder: false })],
  ["criar categoria (alterar)", (t) => post(t, "/api/visibilidade/lista", { tipo: "categoria", id: 999999, nome: "x" })],
  ["liberar nos catálogos (publicar)", (t) => post(t, "/api/visibilidade/liberar", { modelo: "9999", aguardar: false })],
  ["autorizar cliente exclusivo (liberar)", (t) => post(t, "/api/visibilidade/restricao", { modelo: "tst-x", cliente_id: "cli-teste-a", remover: true })],
  ["ver histórico", (t) => get(t, "/api/visibilidade/historico?limite=1")],
];
console.log("Usuário".padEnd(14), testes.map((t) => t[0].slice(0, 22).padEnd(24)).join(""));
for (const [nome, tok] of Object.entries(ps)) { const l = []; for (const [, f] of testes) l.push(String(tok ? await f(tok) : "sem login").padEnd(24)); console.log(nome.padEnd(14), l.join("")); }
