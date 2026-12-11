import { existsSync, readFileSync } from "node:fs";
// Teste do login por equipamento contra o sistema rodando NESTE computador (banco local de teste).
// 1) npm run db:migrate:local   2) npx wrangler dev   3) node scripts/teste-acesso.mjs
const BASE = process.env.BASE || (existsSync(".wrangler/teste/base.txt") ? readFileSync(".wrangler/teste/base.txt", "utf8").trim() : "http://localhost:8787");
let falhas = 0;
const ok = (c, n) => { console.log((c ? "OK   " : "FALHA") + " - " + n); if (!c) falhas++; };

// um "aparelho": guarda os próprios cookies e o token, como um navegador
function aparelho() {
  const a = { cookies: {}, token: "" };
  a.api = async (metodo, url, corpo, cab = {}) => {
    const r = await fetch(BASE + url, { method: metodo, headers: { "content-type": "application/json", ...(a.token ? { authorization: "Bearer " + a.token } : {}), cookie: Object.entries(a.cookies).map(([k, v]) => k + "=" + v).join("; "), ...cab }, body: corpo ? JSON.stringify(corpo) : undefined });
    for (const c of r.headers.getSetCookie()) { const [par] = c.split(";"); const i = par.indexOf("="); const v = par.slice(i + 1); if (v) a.cookies[par.slice(0, i)] = v; else delete a.cookies[par.slice(0, i)]; }
    const j = await r.json().catch(() => ({}));
    return { status: r.status, j };
  };
  a.entrar = async (usuario, senha) => { const r = await a.api("POST", "/api/usuarios/login", { usuario, senha }); if (r.j.token) a.token = r.j.token; return r; };
  return a;
}
const sufixo = Date.now().toString(36).slice(-5);
const U1 = "ana" + sufixo, U2 = "bia" + sufixo;
const SENHA = "SenhaForte#2026", PIN = "482915", PIN2 = "730164";

const master = aparelho();
let r = await master.entrar("admin", "admin");
ok(r.status === 200, "Master entra com a senha de sempre (fora de equipamento) " + r.status);
await master.api("POST", "/api/acesso/chave", { ativo: false });
for (const [u, nome] of [[U1, "Ana " + sufixo], [U2, "Bia " + sufixo]]) await master.api("POST", "/api/usuarios", { nome, usuario: u, senha: SENHA, paginas: ["producao", "corte", "pedidos"] });
const pessoasM = (await master.api("GET", "/api/acesso/painel")).j.usuarios || [];
const id = (u) => pessoasM.find((x) => x.usuario === u)?.id;
ok(id(U1) && id(U2), "usuários de teste criados");

console.log("\n== Senha numérica");
const casa = aparelho(); await casa.entrar(U1, SENHA);
for (const [pin, caso] of [["123456", "sequência"], ["111111", "repetida"], ["121212", "par repetido"], ["987654", "sequência para trás"], ["7", "curta"], ["55", "dois dígitos iguais"], ["abc123", "com letra"]]) {
  r = await casa.api("POST", "/api/acesso/pin", { senha_atual: SENHA, pin });
  ok(r.status === 400, `recusa senha ${caso} (${r.status})`);
}
ok((await casa.api("POST", "/api/acesso/pin", { senha_atual: SENHA, pin: "27" })).status === 200, "aceita senha de 2 dígitos");
r = await casa.api("POST", "/api/acesso/pin", { senha_atual: "errada", pin: PIN });
ok(r.status === 401, "criar a numérica exige a senha atual");
r = await casa.api("POST", "/api/acesso/pin", { senha_atual: SENHA, pin: PIN });
ok(r.status === 200, "senha numérica criada " + (r.j.msg || ""));
ok((await aparelho().entrar(U1, PIN)).status === 401, "de FORA (aparelho não cadastrado) a numérica não entra");
ok((await aparelho().entrar(U1, SENHA)).status === 200, "de fora a senha de sempre continua entrando");
const bia = aparelho(); await bia.entrar(U2, SENHA); await bia.api("POST", "/api/acesso/pin", { senha_atual: SENHA, pin: PIN2 });

console.log("\n== Equipamentos");
const ind = aparelho(), ind2 = aparelho(), comp = aparelho(), term = aparelho();
for (const [a, nome, modo, setor] of [[ind, "PC PCP " + sufixo, "individual", "corte"], [ind2, "PC 2 " + sufixo, "individual", "corte"], [comp, "PC Corte " + sufixo, "compartilhado", "corte"], [term, "Terminal " + sufixo, "terminal", "tecelagem"]]) {
  await a.entrar("admin", "admin");
  r = await a.api("POST", "/api/acesso/equipamentos", { nome, modo, setor, bloqueio_min: 15 });
  ok(r.status === 200 && !!a.cookies.bt_equip, `cadastra ${modo}`);
  a.token = ""; delete a.cookies.bt_sess;
}
const intruso = aparelho(); await intruso.entrar(U1, SENHA);
ok((await intruso.api("POST", "/api/acesso/equipamentos", { nome: "x" })).status === 403, "usuário comum não cadastra equipamento");
ok((await intruso.api("GET", "/api/acesso/painel")).status === 403, "usuário comum não vê o painel");
await master.api("POST", "/api/acesso/chave", { ativo: true });

console.log("\n== Individual");
ok((await ind.entrar(U1, PIN)).status === 200, "entra com a numérica no equipamento cadastrado");
ok((await ind.api("GET", "/api/producao?setor=corte")).status === 200, "consulta normal");
r = await ind.api("PUT", "/api/usuarios/sessao-inativa", {});
ok(r.status === 403, "gravação passa pela permissão de sempre, sem pedir confirmação (" + r.status + ")");
ok((await ind.entrar("admin", PIN)).status !== 200, "Master não entra com senha numérica");
await ind.entrar(U1, PIN);
await ind.api("POST", "/api/acesso/bloquear", {});
ok((await ind.api("GET", "/api/producao?setor=corte")).status === 423, "tela bloqueada: o servidor não responde nada");
ok((await ind.api("POST", "/api/acesso/desbloquear", { senha: PIN2 })).status === 401, "senha de outra pessoa não desbloqueia");
ok((await ind.api("POST", "/api/acesso/desbloquear", { senha: PIN })).status === 200, "a própria senha desbloqueia");
ok((await ind.api("GET", "/api/producao?setor=corte")).status === 200, "e segue na mesma sessão");

console.log("\n== Um equipamento por usuário comum");
await ind2.entrar(U1, PIN);
ok((await ind.api("GET", "/api/producao?setor=corte")).status === 401, "entrar no 2º derruba o 1º");
ok((await casa.api("GET", "/api/producao?setor=corte")).status === 200, "a sessão de fora não é derrubada");
await master.api("POST", "/api/acesso/multi", { usuario_id: id(U1), permitir: true });
await ind.entrar(U1, PIN);
ok((await ind.api("GET", "/api/producao?setor=corte")).status === 200 && (await ind2.api("GET", "/api/producao?setor=corte")).status === 200, "com autorização, usa os dois");
const m2 = aparelho(); m2.cookies.bt_equip = comp.cookies.bt_equip; await m2.entrar("admin", "admin");
const m3 = aparelho(); m3.cookies.bt_equip = ind.cookies.bt_equip; await m3.entrar("admin", "admin");
ok((await m2.api("GET", "/api/acesso/painel")).status === 200 && (await m3.api("GET", "/api/acesso/painel")).status === 200 && (await master.api("GET", "/api/acesso/painel")).status === 200, "Master em vários aparelhos ao mesmo tempo");

console.log("\n== Compartilhado");
await comp.entrar(U1, PIN);
const alvo = "/api/producao/naoexiste/parte-unica";
r = await comp.api("POST", alvo, { status: "fazendo" });
ok(r.status !== 428, "logo após digitar a senha, não pede de novo (" + r.status + ")");
await comp.api("POST", "/api/acesso/bloquear", {}); await comp.api("POST", "/api/acesso/desbloquear", { senha: PIN });
ok((await comp.entrar(U2, PIN2)).status === 200, "troca rápida: outro usuário entra no mesmo aparelho");
ok((await comp.api("GET", "/api/producao?setor=corte")).status === 200, "permissões e sessão agora são do novo");

console.log("\n== Terminal");
r = await term.api("GET", "/api/acesso/equipamento");
ok(r.j.usuario?.usuario === "terminal", "terminal abre sem ninguém conectado");
ok((await term.api("GET", "/api/producao?setor=tecelagem")).status === 200, "consulta o setor sem login");
ok((await term.api("GET", "/api/usuarios")).status === 403, "não vê o cadastro de usuários");
ok((await term.api("GET", "/api/acesso/painel")).status === 403, "não vê o painel do Master");
r = await term.api("POST", alvo, { status: "fazendo" });
ok(r.status === 428, "alterar pede usuário e senha (" + r.status + ")");
const autorizar = (usuario, senha, metodo = "POST", caminho = alvo) => term.api("POST", "/api/acesso/autorizar", { usuario, senha, metodo, caminho });
r = await autorizar(U1, PIN);
const chave = r.j.autoriza;
ok(r.status === 200 && !!chave, "usuário e senha geram a confirmação");
ok((await term.api("PUT", "/api/usuarios/sessao-inativa", {}, { "x-autoriza": chave })).status === 428, "a confirmação não serve para OUTRA operação");
r = await term.api("POST", alvo, { status: "fazendo" }, { "x-autoriza": chave });
ok(r.status !== 428 && r.status !== 401, "a operação confirmada segue (" + r.status + ")");
ok((await term.api("POST", alvo, { status: "fazendo" }, { "x-autoriza": chave })).status === 428, "usar a mesma confirmação de novo não funciona");
ok((await term.api("PUT", "/api/usuarios/sessao-inativa", {})).status === 428, "depois dela o terminal continua sem ninguém");
const bip = "/api/pedidos/naoexiste/conferencia-bipar";
const kb = (await autorizar(U1, PIN, "POST", bip)).j.autoriza;
const a1 = await term.api("POST", bip, { codigo: "x" }, { "x-autoriza": kb }), a2 = await term.api("POST", bip, { codigo: "y" }, { "x-autoriza": kb });
ok(a1.status !== 428 && a2.status !== 428, "bipagem do mesmo pedido: uma senha para várias peças");
// Master no terminal: identifica-se por operação, nada fica aberto
const eqs = (await master.api("GET", "/api/acesso/painel")).j.equipamentos;
const meu = eqs.find((e) => e.nome === "Terminal " + sufixo);
const km = (await autorizar("admin", "admin", "PUT", "/api/acesso/equipamentos/" + meu.id)).j.autoriza;
ok((await term.api("PUT", "/api/acesso/equipamentos/" + meu.id, { bloqueio_min: 30 }, { "x-autoriza": km })).status === 200, "Master altera o terminal confirmando a senha forte");
ok((await term.api("GET", "/api/acesso/painel")).status === 403, "e a autorização dele não fica aberta no terminal");

console.log("\n== Tentativas erradas");
for (let i = 0; i < 5; i++) await autorizar(U2, "000000");
r = await autorizar(U2, PIN2);
ok(r.status === 429, "5 erros travam, mesmo com a senha certa depois (" + r.status + ")");
ok((await autorizar(U1, PIN)).status === 200, "não trava os outros usuários");
await master.api("POST", "/api/acesso/redefinir-pin", { usuario_id: id(U2) });
ok((await autorizar(U2, SENHA)).status === 200, "Master redefine e libera");
ok((await autorizar(U2, PIN2)).status === 401, "a numérica antiga deixou de valer");

console.log("\n== Janela de operador dos setores");
await master.api("POST", "/api/acesso/redefinir-pin", { usuario_id: id(U1) });
await casa.entrar(U1, SENHA);
await casa.api("POST", "/api/acesso/pin", { senha_atual: SENHA, pin: PIN });
const validar = (senha) => term.api("POST", "/api/operadores/validar", { id: "u:" + id(U1), senha });
ok((await validar(PIN)).status === 200, "no equipamento, o operador confirma com a senha numérica");
ok((await validar("999999")).status === 401, "senha errada é recusada");
ok((await aparelho().api("POST", "/api/operadores/validar", { id: "u:" + id(U1), senha: PIN })).status === 401, "de fora, sem login, não confere nada");
r = await term.api("POST", "/api/acesso/autorizar", { usuario_id: id(U1), senha: PIN, metodo: "POST", caminho: alvo });
ok(r.status === 200 && !!r.j.autoriza, "a mesma senha já autoriza a operação (sem pedir duas vezes)");

console.log("\n== Painel, encerrar e desativar");
let p = (await master.api("GET", "/api/acesso/painel")).j;
// O histórico é gravado depois da resposta: espera um instante antes de cobrar.
for (let i = 0; i < 20 && !p.historico.some((h) => h.acao === "operacao" && h.usuario === "Ana " + sufixo && h.equipamento === "Terminal " + sufixo); i++) { await new Promise((f) => setTimeout(f, 500)); p = (await master.api("GET", "/api/acesso/painel")).j; }
ok(p.tentativas.length >= 1, "o painel mostra as senhas erradas (" + p.tentativas.length + ")");
ok(p.historico.some((h) => h.acao === "operacao" && h.usuario === "Ana " + sufixo && h.equipamento === "Terminal " + sufixo), "histórico mostra quem fez, em qual aparelho");
ok(!JSON.stringify(p).includes("pbkdf2"), "o painel não devolve nenhuma senha");
await master.api("POST", "/api/acesso/encerrar", { usuario_id: id(U2) });
ok((await comp.api("GET", "/api/producao?setor=corte")).status === 401, "Master encerra a sessão à distância");
const pc2 = p.equipamentos.find((e) => e.nome === "PC 2 " + sufixo);
await master.api("PUT", "/api/acesso/equipamentos/" + pc2.id, { ativo: false });
ok((await ind2.api("GET", "/api/producao?setor=corte")).status === 403 || (await ind2.api("GET", "/api/producao?setor=corte")).status === 401, "equipamento desativado não opera");

console.log("\n== Chave desligada: tudo como antes");
await master.api("POST", "/api/acesso/chave", { ativo: false });
ok((await term.api("GET", "/api/producao?setor=tecelagem")).status === 401, "terminal deixa de ter acesso sem login");
const antigo = aparelho(); antigo.cookies.bt_equip = ind.cookies.bt_equip;
ok((await antigo.entrar(U1, PIN)).status === 401 && (await antigo.entrar(U1, SENHA)).status === 200, "só a senha de sempre");

console.log(falhas ? `\n${falhas} FALHA(S)` : "\nTODOS OS TESTES PASSARAM");
process.exit(falhas ? 1 : 0);
