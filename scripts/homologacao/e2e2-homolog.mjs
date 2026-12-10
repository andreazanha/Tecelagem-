// Segunda rodada na HOMOLOGAÇÃO: estoque até o Transporte com entrega parcial, P1/P2 ao mesmo tempo, voltar etapa e permissões.
// Uso (dentro de bigtricot-dev):  node ../bigtricot-teste/e2e2-homolog.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const T = "C:/Users/Usuario/Downloads/bigtricot-teste";
const BASE = "https://rolagem-de-fase-staging.andre-sellmac.workers.dev";
const sessoes = JSON.parse(readFileSync(T + "/sessoes.json", "utf8"));
let falhas = 0;
const ok = (c, n) => { console.log((c ? "OK   " : "FALHA") + " - " + n); if (!c) falhas++; };
async function api(metodo, url, corpo, cab = {}, quem = "homolog-robo") {
  const r = await fetch(BASE + url, { method: metodo, headers: { authorization: "Bearer " + sessoes[quem], "content-type": "application/json", ...cab }, body: corpo ? JSON.stringify(corpo) : undefined });
  const t = await r.text();
  let j = {}; try { j = JSON.parse(t); } catch { j = { texto: t.slice(0, 200) }; }
  if (r.status >= 500) console.log("   !! erro " + r.status + " em " + metodo + " " + url + " " + t.slice(0, 200));
  return { status: r.status, j };
}
const wr = (args) => execFileSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "d1", "execute", "DB", "-c", "wrangler.homolog.jsonc", "--remote", "--json", "--yes", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const sql = (c) => { const s = wr(["--command", c]); return JSON.parse(s.slice(s.indexOf("[")))[0].results; };
const soma = (p, onde = "1=1") => sql(`SELECT COALESCE(SUM(qtd),0) q FROM saldo_producao WHERE pedido_id='${p}' AND ${onde}`)[0].q;
const url = (p, parte) => `/api/producao/${p}/${encodeURIComponent(parte)}`;

// um pedido novo só de estoque (2 kits + 2 avulsas), copiando o seed
const P = "homolog-est2";
if (!sql(`SELECT id FROM pedidos WHERE id='${P}'`).length) {
  const seed = readFileSync(T + "/seed.sql", "utf8").split("\n").filter((l) => /^INSERT OR REPLACE INTO (pedidos|pedido_itens|erp_reserva) /.test(l) && l.includes("'homolog-est"))
    .map((l) => l.replaceAll("homolog-est", P).replaceAll("'H9002'", "'H9007'").replace("só estoque", "estoque até o fim"));
  writeFileSync(T + "/seed2.sql", seed.join("\n"));
  wr(["--file", T + "/seed2.sql"]);
}
await api("GET", "/api/producao?setor=estoque"); await api("GET", "/api/producao?setor=estoque");
ok(soma(P) === 7, "H9007 entrou com 7 peças na Separação");

console.log("== Estoque: separação, revisão, entrega parcial, Fiscal e Transporte");
const conf = async (fase) => (await api("GET", `/api/pedidos/${P}/conferencia?fase=${fase}`)).j.pecas || [];
const bipar = (codigo, fase = "separacao") => api("POST", `/api/pedidos/${P}/conferencia-bipar`, { codigo, fase }).then((x) => x.j);
const sep = await conf("separacao");
const kit = sep.find((x) => x.nivel === "kit");
const b1 = await Promise.all([bipar(kit.codigo), bipar(kit.codigo)]);
ok(soma(P, "setor='revisao'") === 3, "o mesmo kit bipado duas vezes juntas anda uma vez (" + b1.map((x) => x.status).join(",") + ")");
for (const u of sep.filter((x) => x.nivel === "kit" || x.grupo == null)) await bipar(u.codigo);
ok(soma(P, "setor='revisao'") === 7, "separados os 7");
for (const parte of sql(`SELECT DISTINCT parte FROM saldo_producao WHERE pedido_id='${P}' AND setor='revisao' AND qtd>0`).map((x) => x.parte)) {
  await api("POST", url(P, parte), { status: "fazendo", operador: "Robô" });
  const linhas = sql(`SELECT chave, SUM(qtd) qtd FROM saldo_producao WHERE pedido_id='${P}' AND parte='${parte}' AND setor='revisao' AND qtd>0 GROUP BY chave`);
  const r = await api("POST", url(P, parte) + "/revisar", { linhas, enviar: true }, { "x-req-id": "h2-rev" });
  ok(r.status === 200, "revisado e enviado à Expedição " + (r.j.msg || ""));
}
await api("GET", "/api/expedicao");
const exp = (await conf("expedicao")).filter((x) => x.nivel === "peca");
ok(exp.length === 7, "7 peças para bipar na Expedição (" + exp.length + ")");
let r = await api("POST", "/api/expedicao/" + P, { fase: "fiscal" });
ok(r.status >= 400, "sem bipar não vai ao Fiscal (" + r.status + ")");
for (const u of exp.slice(0, 3)) await bipar(u.codigo, "expedicao");
r = await api("POST", `/api/expedicao/${P}/parcial`, { motivo: "Teste de entrega parcial", volumes: "1", pecas: 3 });
ok(r.status === 200 && soma(P, "situacao='expedido'") === 3, "entrega parcial de 3 peças autorizada " + (r.j.msg || ""));
const rep = await api("POST", `/api/expedicao/${P}/parcial`, { motivo: "Teste de entrega parcial", volumes: "1", pecas: 3 });
ok(rep.status >= 400 && soma(P, "situacao='expedido'") === 3, "repetir a entrega parcial não envia de novo (" + rep.status + ")");
for (const u of exp.slice(3)) await bipar(u.codigo, "expedicao");
r = await api("POST", "/api/expedicao/" + P, { fase: "fiscal" });
ok(r.status === 200, "restante completo vai ao Fiscal " + (r.j.msg || ""));
r = await api("POST", "/api/expedicao/" + P, { nf_numero: "000124", volumes: [{ peso: 1 }] });
const r2 = await api("POST", "/api/expedicao/" + P, { fase: "transporte", transportadora: "Teste Transportes" });
ok(r.status === 200 && r2.status === 200, "nota, volumes e Transporte " + (r2.j.msg || ""));
ok(soma(P, "situacao<>'cancelado'") === 7, "as 7 peças continuam contadas, nem mais nem menos");

console.log("\n== P1 e P2 andando ao mesmo tempo");
const Q = "homolog-p12";
await api("GET", "/api/producao?setor=tecelagem");
const antes = soma(Q);
const partes = ["parte-1", "parte-2"];
await Promise.all(partes.map((p) => api("POST", url(Q, p), { status: "fazendo", operador: "Robô " + p })));
const envios = await Promise.all(partes.map((p) => {
  const l = sql(`SELECT chave, qtd FROM saldo_producao WHERE pedido_id='${Q}' AND parte='${p}' AND setor='tecelagem' ORDER BY chave`);
  const cor = l[0].chave.split("¦")[0];
  return api("POST", url(Q, p) + "/enviar-parcial", { pecas: l.filter((x) => x.chave.split("¦")[0] === cor).reduce((a, x) => a + x.qtd, 0), rotulo: cor }, { "x-req-id": "p12-" + p });
}));
ok(envios.every((x) => x.status === 200), "as duas partes enviam juntas " + envios.map((x) => x.status + " " + (x.j.msg || "")).join(" | "));
ok(soma(Q) === antes && partes.every((p) => soma(Q, `parte='${p}' AND setor='passadoria'`) > 0), "cada parte anda o seu, total igual (" + antes + ")");

console.log("\n== Voltar etapa");
const v = (await api("GET", "/api/voltar?setor=passadoria")).j.itens || [];
const alvo = v.find((x) => x.pedido_id === Q && x.parte === "parte-1") || v.find((x) => x.pedido_id === Q);
if (!alvo) ok(false, "o envio do P1/P2 aparece em Voltar etapa " + JSON.stringify(v).slice(0, 200));
else {
  const n = soma(Q, "setor='passadoria'");
  const par = await Promise.all([1, 2].map(() => api("POST", "/api/voltar", { id: alvo.id, motivo: "Teste" })));
  ok(soma(Q, "setor='passadoria'") < n && soma(Q) === antes, "volta uma vez só, mesmo pedido por dois (" + par.map((x) => x.status).join(",") + ")");
}

console.log("\n== Usuário sem função (configurado)");
for (const [n, m, u, c] of [
  ["iniciar produção", "POST", url("homolog-fab", "parte-unica"), { status: "fazendo" }],
  ["alterar pedido", "PUT", "/api/pedidos/homolog-fab", { cliente_nome: "x", itens: [] }],
  ["voltar etapa", "POST", "/api/voltar", {}],
  ["conferir devolução", "POST", "/api/estoque-pedido/pendencias/x/conferir", { resultado: "ok" }],
  ["bipar separação", "POST", `/api/pedidos/${P}/conferencia-bipar`, { codigo: "x" }],
  ["fase da expedição", "POST", "/api/expedicao/" + P, { fase: "fiscal" }],
]) { const x = await api(m, u, c, {}, "homolog-limitado"); ok(x.status === 403, n + " → " + x.status); }

console.log("\n== Conferência final");
ok(sql("SELECT COUNT(*) n FROM saldo_producao WHERE qtd<0")[0].n === 0, "nenhum saldo negativo");
const dif = sql("SELECT s.pedido_id p, s.parte, s.chave, SUM(s.qtd) q, (SELECT COALESCE(SUM(m.qtd),0) FROM mov_producao m WHERE m.pedido_id=s.pedido_id AND m.parte=s.parte AND m.chave=s.chave AND m.de_setor IS NULL) e FROM saldo_producao s GROUP BY 1,2,3 HAVING q<>e");
ok(!dif.length, "soma dos saldos = tudo o que entrou " + JSON.stringify(dif).slice(0, 200));
console.log(falhas ? `\n${falhas} FALHA(S)` : "\nTUDO OK NA HOMOLOGAÇÃO");
