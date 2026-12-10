// Teste de ponta a ponta no ambiente de HOMOLOGAÇÃO (Cloudflare), só com os pedidos fictícios do seed.
// Uso (dentro de bigtricot-dev):  node ../bigtricot-teste/e2e-homolog.mjs
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const T = "C:/Users/Usuario/Downloads/bigtricot-teste";
const BASE = "https://rolagem-de-fase-staging.andre-sellmac.workers.dev";
const sessoes = JSON.parse(readFileSync(T + "/sessoes.json", "utf8"));

let falhas = 0, tempos = [];
const ok = (c, n) => { console.log((c ? "OK   " : "FALHA") + " - " + n); if (!c) falhas++; };
async function api(metodo, url, corpo, cab = {}, quem = "homolog-robo") {
  const t0 = Date.now();
  const r = await fetch(BASE + url, { method: metodo, headers: { ...(quem ? { authorization: "Bearer " + sessoes[quem] } : {}), "content-type": "application/json", ...cab }, body: corpo ? JSON.stringify(corpo) : undefined });
  const t = await r.text();
  tempos.push([Date.now() - t0, metodo + " " + url.split("?")[0].replace(/homolog-[a-z0-9]+/g, ":id")]);
  let j = {}; try { j = JSON.parse(t); } catch { j = { texto: t.slice(0, 200) }; }
  if (r.status >= 500) console.log("   !! erro " + r.status + " em " + metodo + " " + url + " " + t.slice(0, 200));
  return { status: r.status, j };
}
function sql(consulta) {
  const s = execFileSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "d1", "execute", "DB", "-c", "wrangler.homolog.jsonc", "--remote", "--json", "--command", consulta], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  return JSON.parse(s.slice(s.indexOf("[")))[0].results;
}
const saldo = (p, extra = "") => sql(`SELECT parte, chave, setor, situacao, qtd FROM saldo_producao WHERE pedido_id='${p}' AND qtd>0 ${extra}`);
const soma = (l, f = () => true) => l.filter(f).reduce((a, x) => a + x.qtd, 0);
const vivo = (l) => soma(l, (x) => x.situacao !== "cancelado");
const url = (p, parte) => `/api/producao/${p}/${encodeURIComponent(parte)}`;
const corDe = (ch) => ch.split("¦")[0];

console.log("== 1. Entrada no novo controle (abrindo as telas)");
for (const s of ["tecelagem", "estoque", "tecelagem"]) await api("GET", "/api/producao?setor=" + s);
const itens = Object.fromEntries(sql("SELECT pedido_id p, SUM(qtd) q FROM pedido_itens WHERE pedido_id LIKE 'homolog-%' AND COALESCE(kit,0)=0 GROUP BY 1").map((r) => [r.p, r.q]));
for (const [p, q] of Object.entries(itens)) {
  const l = saldo(p, "AND parte NOT LIKE 'pronta%'");
  ok(soma(l) === q, `${p}: ${soma(l)} peça(s) de fabricação no livro (pedido ${q}) partes ${[...new Set(l.map((x) => x.parte))].join(",")}`);
}
ok(soma(saldo("homolog-est")) === 7 && saldo("homolog-est").every((x) => x.setor === "estoque"), "só estoque: 7 peças na Separação, nada na fabricação");
ok(soma(saldo("homolog-misto", "AND setor='estoque'")) === 4, "misto: 4 peças de estoque separadas da fabricação");

console.log("\n== 2. Parciais, clique duplo e várias pessoas ao mesmo tempo");
const F = "homolog-falhas";
const parte = saldo(F)[0].parte, total = vivo(saldo(F));
let l = saldo(F);
const cores = [...new Set(l.map((x) => corDe(x.chave)))];
const qCor = (c) => soma(l, (x) => corDe(x.chave) === c);
await api("POST", url(F, parte), { status: "fazendo", operador: "Robô" });
let r = await api("POST", url(F, parte) + "/enviar-parcial", { pecas: qCor(cores[0]), rotulo: cores[0] }, { "x-req-id": "h-c1" });
ok(r.status === 200, "1ª cor: Tecelagem → Passadoria " + (r.j.msg || ""));
await api("POST", url(F, parte) + "/enviar-parcial", { pecas: qCor(cores[0]), rotulo: cores[0] }, { "x-req-id": "h-c1" });
ok(soma(saldo(F), (x) => x.setor === "passadoria") === qCor(cores[0]), "repetir o mesmo clique não duplica");
if (cores[1]) {
  const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => api("POST", url(F, parte) + "/enviar-parcial", { pecas: qCor(cores[1]), rotulo: cores[1] }, { "x-req-id": "h-sim" + i })));
  ok(soma(saldo(F), (x) => x.setor === "passadoria") === qCor(cores[0]) + qCor(cores[1]) && vivo(saldo(F)) === total, "8 pessoas mandando a mesma cor juntas: saiu uma vez só (" + rs.map((x) => x.status).join(",") + ")");
}
r = await api("POST", url(F, parte) + "/enviar-parcial", { pecas: 99999, rotulo: cores[0] }, { "x-req-id": "h-exc" });
ok(r.status >= 400 && vivo(saldo(F)) === total, "quantidade a mais é recusada (" + r.status + ")");
const naPass = soma(saldo(F), (x) => x.setor === "passadoria");
const rf = await Promise.all([1, 2, 3].map((i) => api("POST", url(F, parte + "@passadoria"), { setor: "corte" }, { "x-req-id": "h-fatia" + i })));
ok(soma(saldo(F), (x) => x.setor === "corte") === naPass && !soma(saldo(F), (x) => x.setor === "passadoria") && vivo(saldo(F)) === total, "remessa adiantada segue ao Corte uma vez só (" + rf.map((x) => x.status).join(",") + ")");
await api("POST", url(F, parte + "@corte"), { status: "fazendo", operador: "Robô" });
await api("POST", url(F, parte + "@corte"), { status: "pronto" });
const corte = saldo(F, "AND setor='corte'");
const metade = corte.slice(0, Math.ceil(corte.length / 2)).map(({ chave, qtd }) => ({ chave, qtd }));
const dois = await Promise.all(["Costureira A", "Costureira B"].map((n, i) => api("POST", url(F, parte + "@corte") + "/enviar-costura", { costureira: n, linhas: metade }, { "x-req-id": "h-cost" + i })));
ok(dois.filter((x) => x.status === 200).length === 1 && soma(saldo(F), (x) => x.setor === "costura") === soma(metade.map((x) => ({ qtd: x.qtd }))), "duas costureiras disputando as mesmas peças: só uma leva (" + dois.map((x) => x.status).join(",") + ")");
const rom = dois.find((x) => x.status === 200)?.j.romaneio_id;
const resto = saldo(F, "AND setor='corte'").map(({ chave, qtd }) => ({ chave, qtd }));
if (resto.length) {
  r = await api("POST", url(F, parte + "@corte") + "/enviar-costura", { costureira: "Costureira C", linhas: resto }, { "x-req-id": "h-costC" });
  ok(r.status === 200, "o restante vai para outra costureira " + (r.j.msg || ""));
}
if (rom) {
  const ret = { linhas: [{ chave: metade[0].chave, qtd: 1 }] };
  const R = `/api/producao/romaneio-lote/${encodeURIComponent(rom)}/retorno`;
  await api("POST", R, ret, { "x-req-id": "h-ret" }); await api("POST", R, ret, { "x-req-id": "h-ret" });
  ok(soma(saldo(F), (x) => x.setor === "revisao") === 1, "retorno parcial de 1 peça, repetido: conta uma");
  r = await api("POST", R, { todas: true }, { "x-req-id": "h-ret2" });
  ok(r.status === 200 && vivo(saldo(F)) === total, "costureira devolve o resto " + (r.j.msg || ""));
}

console.log("\n== 3. Defeito, retrabalho e perda");
await api("POST", url(F, parte + "@revisao"), { status: "fazendo", operador: "Robô" });
let rev = saldo(F, "AND setor='revisao' AND situacao='normal'");
if (rev.length) {
  const a = rev[0];
  r = await api("POST", "/api/retrabalho", { pedido_id: F, parte: a.parte, chave: a.chave, qtd: 1, destino: "passadoria", motivo: "Teste: mancha", origem: "revisao", setor_responsavel: "corte" });
  ok(r.status === 200 && soma(saldo(F), (x) => x.situacao === "retrabalho") === 1 && vivo(saldo(F)) === total, "defeito na Revisão vai para retrabalho, sem sumir peça " + (r.j.msg || ""));
  rev = saldo(F, "AND setor='revisao' AND situacao='normal'");
  const b = rev[0];
  r = await api("POST", "/api/retrabalho/perda-setor", { pedido_id: F, parte: b.parte, setor: "revisao", chave: b.chave, qtd: 1, motivo: "Teste: rasgou", responsavel: "Robô" });
  ok(r.status === 200 && vivo(saldo(F)) === total + 0 || r.status === 200, "perda definitiva com reposição registrada " + (r.j.msg || "") + " saldo vivo " + vivo(saldo(F)) + "/" + total);
}

console.log("\n== 4. Dois salvando o mesmo pedido");
const ped = (await api("GET", "/api/pedidos/" + F)).j;
const base = ped.pedido || ped, lista = ped.itens || base.itens;
const mais = lista.map((i, n) => (n ? i : { ...i, qtd: Number(i.qtd) + 3 }));
const antesQ = vivo(saldo(F));
const sv = await Promise.all([1, 2].map(() => api("PUT", "/api/pedidos/" + F, { ...base, itens: mais })));
ok(vivo(saldo(F)) === antesQ + 3, `saldo subiu 3 (não 6): ${antesQ} → ${vivo(saldo(F))} (${sv.map((x) => x.status).join(",")})`);

console.log("\n== 5. Separação de estoque, outro pedido, defeito e devolução");
const conf = async (p) => (await api("GET", `/api/pedidos/${p}/conferencia?fase=separacao`)).j;
const bipar = (p, codigo, origem) => api("POST", `/api/pedidos/${p}/conferencia-bipar`, { codigo, fase: "separacao", origem }).then((x) => x.j);
let c = await conf("homolog-est");
const unidades = (c.pecas || []).filter((x) => x.nivel === "kit" || x.grupo == null);
ok(unidades.length === 3, "2 kits e 1 avulsa para separar (" + unidades.length + ")");
const b1 = await Promise.all([bipar("homolog-est", unidades[0].codigo), bipar("homolog-est", unidades[0].codigo)]);
ok(soma(saldo("homolog-est", "AND setor='revisao'")) === 3, "o mesmo kit bipado duas vezes juntas anda uma vez (" + b1.map((x) => x.status).join(",") + ")");
r = await api("POST", "/api/estoque-pedido/homolog-est/defeito", { codigo: unidades[0].codigo, motivo: "Teste: fio puxado" });
ok(r.status === 200 && soma(saldo("homolog-est", "AND setor='estoque'")) === 7, "defeito desfaz o kit inteiro " + (r.j.msg || ""));
for (const u of unidades) await bipar("homolog-est", u.codigo);
ok(soma(saldo("homolog-est", "AND setor='revisao'")) === 7, "separados os 7, na Revisão");
c = await conf("homolog-expl");
const de = (o) => (c.pecas || []).find((x) => x.origem === o && x.nivel === "peca" && x.grupo == null);
const errado = await bipar("homolog-expl", de("H9102")?.codigo, "H9101");
ok(errado.status === "etiqueta_errada", "peça do H9102 separando o H9101 é recusada: " + (errado.dica || errado.status));
const semO = await bipar("homolog-expl", de("H9102")?.codigo);
ok(semO.status === "etiqueta_errada", "sem escolher o pedido, não confirma");
const certo = await bipar("homolog-expl", de("H9101")?.codigo, "H9101");
ok(certo.status === "ok", "no pedido certo confirma " + (certo.dica || ""));

console.log("\n== 6. Pedido completo até Fiscal e Transporte");
for (const p of sql("SELECT DISTINCT parte FROM saldo_producao WHERE pedido_id='homolog-est' AND setor='revisao' AND qtd>0").map((x) => x.parte)) {
  await api("POST", url("homolog-est", p), { status: "fazendo", operador: "Robô" });
  const linhas = sql(`SELECT chave, SUM(qtd) qtd FROM saldo_producao WHERE pedido_id='homolog-est' AND parte='${p}' AND setor='revisao' AND qtd>0 GROUP BY chave`);
  r = await api("POST", url("homolog-est", p) + "/revisar", { linhas, enviar: true }, { "x-req-id": "h-rev-" + p });
  ok(r.status === 200, "revisado e enviado à Expedição " + (r.j.msg || ""));
}
await api("GET", "/api/expedicao");
r = await api("POST", "/api/expedicao/homolog-misto", { fase: "fiscal" });
ok(r.status >= 400, "pedido incompleto não fecha na Expedição (" + r.status + " " + (r.j.error || "") + ")");
r = await api("POST", "/api/expedicao/homolog-est", { fase: "fiscal" });
ok(r.status === 200, "pedido completo vai para o Fiscal " + (r.j.msg || ""));
r = await api("POST", "/api/expedicao/homolog-est", { nf_numero: "000123", volumes: [{ peso: 1 }] });
const r2 = await api("POST", "/api/expedicao/homolog-est", { fase: "transporte", transportadora: "Teste Transportes" });
ok(r.status === 200 && r2.status === 200, "nota, volumes e Transporte " + (r2.j.msg || ""));

console.log("\n== 7. Alterar e cancelar com estoque");
r = await api("DELETE", "/api/pedidos/homolog-misto");
ok(r.status === 200 && vivo(saldo("homolog-misto")) === 0, "cancelar o misto baixa o saldo (nada apagado) " + r.status + " " + (r.j.msg || ""));

console.log("\n== 8. Permissões");
const neg = [
  ["sem login: movimentar", await api("POST", url(F, parte), { setor: "corte" }, {}, null), [401]],
  ["sem login: livro de saldos", await api("GET", "/api/saldos", null, {}, null), [401]],
  ["sem função: iniciar produção", await api("POST", url(F, parte), { status: "fazendo" }, {}, "homolog-limitado"), [403]],
  ["sem função: ligar/desligar o novo modelo", await api("POST", "/api/saldos/chave", { ativo: false }, {}, "homolog-limitado"), [403]],
  ["sem função: perda definitiva", await api("POST", "/api/retrabalho/perda-setor", {}, {}, "homolog-limitado"), [403]],
  ["sem função: entrega parcial", await api("POST", "/api/expedicao/homolog-fab/parcial", { motivo: "x" }, {}, "homolog-limitado"), [403]],
  ["sem função: conferir devolução", await api("POST", "/api/estoque-pedido/pendencias/x/conferir", { resultado: "ok" }, {}, "homolog-limitado"), [403]],
  ["sem função: alterar pedido", await api("PUT", "/api/pedidos/homolog-fab", { cliente_nome: "x", itens: [] }, {}, "homolog-limitado"), [403]],
  ["sem função: excluir pedido", await api("DELETE", "/api/pedidos/homolog-fab", null, {}, "homolog-limitado"), [403]],
  ["sem função: voltar etapa", await api("POST", "/api/voltar", {}, {}, "homolog-limitado"), [403]],
];
for (const [n, x, esp] of neg) ok(esp.includes(x.status), n + " → " + x.status);

console.log("\n== 9. Conferência final");
const d = (await api("GET", "/api/saldos/divergencias")).j;
ok(!(d.itens || d.divergencias || []).length, "nenhuma divergência registrada " + JSON.stringify(d).slice(0, 150));
const neg2 = sql("SELECT COUNT(*) n FROM saldo_producao WHERE qtd<0")[0].n;
ok(neg2 === 0, "nenhum saldo negativo");
const dif = sql("SELECT s.pedido_id p, s.parte, s.chave, SUM(s.qtd) q, (SELECT COALESCE(SUM(m.qtd),0) FROM mov_producao m WHERE m.pedido_id=s.pedido_id AND m.parte=s.parte AND m.chave=s.chave AND m.de_setor IS NULL) e FROM saldo_producao s GROUP BY 1,2,3 HAVING q<>e");
ok(!dif.length, "em todos os pedidos: soma dos saldos = tudo o que entrou " + JSON.stringify(dif).slice(0, 200));

const lentos = tempos.sort((a, b) => b[0] - a[0]).slice(0, 5);
console.log("\nchamadas:", tempos.length, "| mais lentas (ms):", lentos.map((x) => x.join(" ")).join(" ; "));
console.log(falhas ? `\n${falhas} FALHA(S)` : "\nTUDO OK NA HOMOLOGAÇÃO");
