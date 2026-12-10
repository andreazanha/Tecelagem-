// Mede as operações na homologação, sempre na mesma ordem e com os mesmos pedidos.
// Uso (dentro de bigtricot-dev):  node ../bigtricot-teste/perf.mjs rotulo
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const T = "C:/Users/Usuario/Downloads/bigtricot-teste";
const BASE = "https://rolagem-de-fase-staging.andre-sellmac.workers.dev";
const tok = JSON.parse(readFileSync(T + "/sessoes.json", "utf8"))["homolog-robo"];
const rotulo = process.argv[2] || "medida";
const res = [];
const wr = (c) => { const s = execFileSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "d1", "execute", "DB", "-c", "wrangler.homolog.jsonc", "--remote", "--json", "--command", c], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); return JSON.parse(s.slice(s.indexOf("[")))[0].results; };
async function api(metodo, url, corpo, cab = {}) {
  const t0 = Date.now();
  const r = await fetch(BASE + url, { method: metodo, headers: { authorization: "Bearer " + tok, "content-type": "application/json", "x-perfil": "1", ...cab }, body: corpo ? JSON.stringify(corpo) : undefined });
  const t = await r.text();
  const ms = Date.now() - t0;
  let j = {}; try { j = JSON.parse(t); } catch { j = {}; }
  const p = r.headers.get("x-perfil-r");
  return { status: r.status, j, ms, perfil: p ? JSON.parse(decodeURIComponent(p)) : null, onde: (r.headers.get("cf-placement") || "") };
}
async function medir(nome, metodo, url, corpo, vezes = 1) {
  const l = [];
  for (let i = 0; i < vezes; i++) l.push(await api(metodo, url, corpo, { "x-req-id": `perf-${nome}-${i}` }));
  const x = l.sort((a, b) => a.ms - b.ms)[Math.floor(l.length / 2)];
  res.push({ nome, status: x.status, ms: x.ms, onde: x.onde, ...x.perfil, msg: x.status >= 400 ? x.j.msg || x.j.error : undefined });
  console.log(`${nome.padEnd(34)} ${String(x.status).padStart(3)} ${String(x.ms).padStart(6)} ms  idas=${x.perfil?.idas ?? "-"} banco=${x.perfil?.banco ?? "-"}ms ${x.status >= 400 ? x.j.msg || x.j.error || "" : ""}`);
  writeFileSync(`${T}/perf-${rotulo}.json`, JSON.stringify(res, null, 1));
  return x;
}
const url = (p, parte) => `/api/producao/${p}/${encodeURIComponent(parte)}`;

const G = "99106b74-da53-47ff-8f44-8000e5553e68"; // C1001: 151 peças, 18 linhas, 151 etiquetas
const F = "homolog-fab", K = "homolog-seu";

await api("GET", "/api/producao?setor=estoque");
for (const s of ["tecelagem", "passadoria", "corte", "costura", "revisao", "estoque"]) await medir("abrir " + s, "GET", "/api/producao?setor=" + s, null, 3);
await medir("abrir expedição", "GET", "/api/expedicao", null, 3);
await medir("lista de pedidos", "GET", "/api/pedidos", null, 3);
const d = (await medir("abrir pedido grande", "GET", "/api/pedidos/" + G, null, 3)).j;
const base = d.pedido || d, itens = d.itens || base.itens;
await medir("salvar grande sem mudança", "PUT", "/api/pedidos/" + G, { ...base, itens });
const preco = itens.map((i, n) => (n ? i : { ...i, valor_unit: Number(i.valor_unit || 0) + 1 }));
await medir("salvar grande mudando preço", "PUT", "/api/pedidos/" + G, { ...base, itens: preco });
const mais = preco.map((i, n) => (n ? i : { ...i, qtd: Number(i.qtd) + 2 }));
await medir("salvar grande mudando quantidade", "PUT", "/api/pedidos/" + G, { ...base, itens: mais });
const novo = await medir("criar pedido grande", "POST", "/api/pedidos", { ...base, id: undefined, numero_erp: "PERF-1", itens: mais });

const saldos = (p, setor) => wr(`SELECT parte, chave, SUM(qtd) qtd FROM saldo_producao WHERE pedido_id='${p}' AND setor='${setor}' AND situacao='normal' AND qtd>0 GROUP BY parte, chave ORDER BY chave`);
let l = saldos(F, "tecelagem"); const parte = l[0].parte;
const cor = l[0].chave.split("¦")[0];
await medir("iniciar tecelagem", "POST", url(F, parte), { status: "fazendo", operador: "Robô" });
await medir("envio parcial de uma cor", "POST", url(F, parte) + "/enviar-parcial", { pecas: l.filter((x) => x.chave.split("¦")[0] === cor).reduce((a, x) => a + x.qtd, 0), rotulo: cor });
await medir("remessa para o corte", "POST", url(F, parte + "@passadoria"), { setor: "corte" });
await medir("iniciar corte", "POST", url(F, parte + "@corte"), { status: "fazendo", operador: "Robô" });
await medir("finalizar corte", "POST", url(F, parte + "@corte"), { status: "pronto" });
const c = saldos(F, "corte").map(({ chave, qtd }) => ({ chave, qtd }));
const env = await medir("enviar à costureira", "POST", url(F, parte + "@corte") + "/enviar-costura", { costureira: "Costureira A", linhas: c });
const R = `/api/producao/romaneio-lote/${encodeURIComponent(env.j.romaneio_id || "x")}/retorno`;
await medir("retorno parcial da costura", "POST", R, { linhas: [{ chave: c[0].chave, qtd: 1 }] });
await medir("retorno total da costura", "POST", R, { todas: true });
await medir("iniciar revisão", "POST", url(F, parte + "@revisao"), { status: "fazendo", operador: "Robô" });
const rv = saldos(F, "revisao");
if (rv.length) await medir("revisar e enviar", "POST", url(F, rv[0].parte) + "/revisar", { linhas: rv.map(({ chave, qtd }) => ({ chave, qtd })), enviar: true });

const conf = await medir("abrir separação (kits)", "GET", `/api/pedidos/${K}/conferencia?fase=separacao`);
const us = (conf.j.pecas || []).filter((x) => x.nivel === "kit" || x.grupo == null);
if (us[0]) await medir("bipar um kit", "POST", `/api/pedidos/${K}/conferencia-bipar`, { codigo: us[0].codigo, fase: "separacao" });
if (us[1]) await medir("bipar outra unidade", "POST", `/api/pedidos/${K}/conferencia-bipar`, { codigo: us[1].codigo, fase: "separacao" });
if (novo.j.id) await medir("cancelar pedido grande", "DELETE", "/api/pedidos/" + novo.j.id);
await medir("cancelar pedido no livro", "DELETE", "/api/pedidos/dcf67770-c724-4088-b088-f22464931c7a");

writeFileSync(`${T}/perf-${rotulo}.json`, JSON.stringify(res, null, 1));
