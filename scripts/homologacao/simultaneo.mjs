// Várias pessoas usando ao mesmo tempo (homologação). Uso (dentro de bigtricot-dev): node ../bigtricot-teste/simultaneo.mjs [pessoas]
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const T = "C:/Users/Usuario/Downloads/bigtricot-teste";
const BASE = "https://rolagem-de-fase-staging.andre-sellmac.workers.dev";
const tok = JSON.parse(readFileSync(T + "/sessoes.json", "utf8"))["homolog-robo"];
const PESSOAS = Number(process.argv[2] || 12);
const wr = (c) => { const s = execFileSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "d1", "execute", "DB", "-c", "wrangler.homolog.jsonc", "--remote", "--json", "--command", c], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); return JSON.parse(s.slice(s.indexOf("[")))[0].results; };
const tempos = [], erros = [];
async function api(tipo, metodo, url, corpo, cab = {}) {
  const t0 = Date.now();
  try {
    const r = await fetch(BASE + url, { method: metodo, headers: { authorization: "Bearer " + tok, "content-type": "application/json", ...cab }, body: corpo ? JSON.stringify(corpo) : undefined });
    const t = await r.text();
    tempos.push([tipo, Date.now() - t0]);
    if (r.status >= 500) erros.push(r.status + " " + url + " " + t.slice(0, 160));
    let j = {}; try { j = JSON.parse(t); } catch {}
    return { status: r.status, j };
  } catch (e) { erros.push(url + " " + e.message); return { status: 0, j: {} }; }
}
let falhas = 0;
const ok = (c, n) => { console.log((c ? "OK   " : "FALHA") + " - " + n); if (!c) falhas++; };
const foto = () => wr("SELECT pedido_id p, parte, SUM(qtd) q FROM saldo_producao WHERE situacao<>'cancelado' GROUP BY 1,2");
const antes = foto();

// peças de pedidos diferentes paradas na Tecelagem: cada "pessoa" envia uma cor
const linhas = wr("SELECT pedido_id p, parte, chave, qtd FROM saldo_producao WHERE setor='tecelagem' AND situacao='normal' AND qtd>0 AND NOT EXISTS (SELECT 1 FROM producao pr WHERE pr.pedido_id=saldo_producao.pedido_id AND pr.parte=saldo_producao.parte AND (COALESCE(pr.bloqueado,0)=1 OR pr.pausado_em IS NOT NULL)) ORDER BY pedido_id, parte, chave");
const porCor = new Map();
for (const l of linhas) { const k = l.p + "|" + l.parte + "|" + l.chave.split("¦")[0]; const x = porCor.get(k) || { p: l.p, parte: l.parte, cor: l.chave.split("¦")[0], q: 0 }; x.q += l.qtd; porCor.set(k, x); }
const acoes = [...porCor.values()].slice(0, PESSOAS);
const url = (p, parte) => `/api/producao/${p}/${encodeURIComponent(parte)}`;
const telas = ["/api/producao?setor=tecelagem", "/api/producao?setor=passadoria", "/api/producao?setor=corte", "/api/producao?setor=estoque", "/api/expedicao", "/api/pedidos"];

console.log(`${PESSOAS} pessoas abrindo telas + ${acoes.length} envios ao mesmo tempo`);
const r = await Promise.all([
  ...Array.from({ length: PESSOAS }, async (_, i) => { for (let v = 0; v < 4; v++) await api("abrir tela", "GET", telas[(i + v) % telas.length]); }),
  ...acoes.map(async (a, i) => {
    await api("iniciar", "POST", url(a.p, a.parte), { status: "fazendo", operador: "Pessoa " + i }, { "x-req-id": "sim-i" + i });
    const x = await api("enviar parcial", "POST", url(a.p, a.parte) + "/enviar-parcial", { pecas: a.q, rotulo: a.cor }, { "x-req-id": "sim-e" + i });
    return x.status === 200 ? a : { ...a, falhou: x.status + " " + (x.j.msg || x.j.error) };
  }),
]);
const env = r.slice(PESSOAS);
ok(env.every((a) => !a.falhou), "todos os envios de pessoas diferentes foram aceitos " + env.filter((a) => a.falhou).map((a) => a.falhou).slice(0, 3).join(" | "));
const depois = foto();
ok(JSON.stringify(antes) === JSON.stringify(depois), "o total de cada pedido não mudou (" + antes.length + " partes)");
for (const a of env.filter((x) => !x.falhou).slice(0, 20)) {
  const n = wr(`SELECT COALESCE(SUM(qtd),0) q FROM saldo_producao WHERE pedido_id='${a.p}' AND parte='${a.parte}' AND setor='tecelagem' AND chave LIKE '${a.cor.replace(/'/g, "''")}¦%'`)[0].q;
  if (n) { ok(false, `${a.p} ${a.cor}: sobrou ${n} na Tecelagem`); break; }
}
ok(wr("SELECT COUNT(*) n FROM saldo_producao WHERE qtd<0")[0].n === 0, "nenhum saldo negativo");
ok(!erros.length, "nenhum erro do servidor " + erros.slice(0, 3).join(" | "));
for (const tipo of ["abrir tela", "iniciar", "enviar parcial"]) {
  const l = tempos.filter((t) => t[0] === tipo).map((t) => t[1]).sort((a, b) => a - b);
  if (l.length) console.log(`${tipo.padEnd(16)} ${l.length} chamadas | metade até ${l[Math.floor(l.length / 2)]} ms | 95% até ${l[Math.floor(l.length * 0.95)]} ms | pior ${l.at(-1)} ms`);
}
console.log(falhas ? falhas + " FALHA(S)" : "TUDO OK");
