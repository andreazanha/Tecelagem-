// Teste: a identidade vem SÓ da sessão (cookie/token), nunca do CNPJ/rep na URL. O servidor
// ignora o que vier na query e usa a sessão. Roda contra o Worker LOCAL (porta 8795 por padrão).
import { execFileSync } from "node:child_process";

const BASE = process.env.BASE || "http://127.0.0.1:8795";
const WF = ["d1", "execute", "DB", "--local", "-c", "wrangler.local.jsonc", "--json", "--command"];
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", ...WF, q], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }))[0]?.results || [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(path, token) {
  let last;
  for (let i = 0; i < 5; i++) {
    try { const r = await fetch(BASE + path, { headers: token ? { "X-Loja-Sessao": token } : {} }); let j = null; try { j = await r.json(); } catch { /* */ } return { status: r.status, j }; }
    catch (e) { last = e; await sleep(500); }
  }
  throw last;
}
const casos = []; const check = (n, ok, d) => { casos.push({ n, ok }); console.log(`${ok ? "✅ PASSOU" : "❌ FALHOU"} — ${n}${d ? "  (" + d + ")" : ""}`); };

async function main() {
  const CNPJ_A = "33.333.333/0001-33", DIG_A = "33333333000133";
  const CNPJ_B = "77.777.777/0001-77", DIG_B = "77777777000177";

  // limpa
  sql("DELETE FROM clientes WHERE id IN ('sesA','sesB') OR nome IN ('CLI SESS A','CLI SESS B')");
  sql(`DELETE FROM clientes WHERE REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-',''),' ','') IN ('${DIG_A}','${DIG_B}')`);
  sql("DELETE FROM loja_sessoes WHERE token IN ('tok-sesA','tok-sesR')");
  sql("DELETE FROM representantes WHERE id='repSES'");
  sql("DELETE FROM pedidos WHERE id IN ('pedSESA','pedSESB')");

  sql(`INSERT INTO clientes (id,nome,cnpj,codigo_erp,loja_status,loja_regiao) VALUES ('sesA','CLI SESS A','${CNPJ_A}','999','aprovado','sul')`);
  sql(`INSERT INTO clientes (id,nome,cnpj,codigo_erp,loja_status,loja_regiao) VALUES ('sesB','CLI SESS B','${CNPJ_B}','999','aprovado','norte')`);
  sql(`INSERT INTO loja_sessoes (token,tipo,ref,nome,expira_em) VALUES ('tok-sesA','cliente','${DIG_A}','CLI SESS A',datetime('now','+1 day'))`);
  // pedidos: um de cada cliente
  sql(`INSERT INTO pedidos (id,cliente_nome,cliente_cnpj,canal,tipo,status,valor_total,erp_sync_status,created_at) VALUES ('pedSESA','CLI SESS A','${CNPJ_A}','loja_b2b','pedido','aguardando_aprovacao',100,'pendente',datetime('now'))`);
  sql(`INSERT INTO pedidos (id,cliente_nome,cliente_cnpj,canal,tipo,status,valor_total,erp_sync_status,created_at) VALUES ('pedSESB','CLI SESS B','${CNPJ_B}','loja_b2b','pedido','aguardando_aprovacao',200,'pendente',datetime('now'))`);
  // rep
  sql(`INSERT INTO representantes (id,nome,email,ativo) VALUES ('repSES','REP SESS','rep.ses@ex.com',1)`);
  sql(`INSERT INTO loja_sessoes (token,tipo,ref,nome,expira_em) VALUES ('tok-sesR','rep','repSES','REP SESS',datetime('now','+1 day'))`);

  console.log(`\nAlvo: ${BASE}\n--- Identidade só pela sessão ---\n`);

  // 1) /sessao sem CNPJ na URL → identidade e CNPJ vêm da sessão
  {
    const { status, j } = await get("/api/loja/sessao", "tok-sesA");
    check("/sessao (sem ?cnpj) → ok e devolve o CNPJ do cliente", status === 200 && j && j.ok === true && j.cnpj === DIG_A, "ok=" + (j && j.ok) + " cnpj=" + (j && j.cnpj));
  }
  // 2) /sessao sem sessão → ok:false (não vaza)
  check("/sessao sem sessão → não logado", (await get("/api/loja/sessao", null)).j?.ok !== true);

  // 3) IDOR: cliente A passando ?cnpj=<B> em meus-pedidos → só vê os DELE (servidor ignora a query)
  {
    const { j } = await get("/api/loja/meus-pedidos?cnpj=" + DIG_B, "tok-sesA");
    const ids = (j?.pedidos || []).map((p) => p.id);
    check("meus-pedidos ignora ?cnpj= e devolve só os do dono da sessão", ids.includes("pedSESA") && !ids.includes("pedSESB"), "ids=" + JSON.stringify(ids));
  }
  // 4) meus-pedidos sem query → mesmos pedidos do dono
  {
    const { j } = await get("/api/loja/meus-pedidos", "tok-sesA");
    const ids = (j?.pedidos || []).map((p) => p.id);
    check("meus-pedidos (sem query) → pedidos do dono da sessão", ids.includes("pedSESA") && !ids.includes("pedSESB"), "ids=" + JSON.stringify(ids));
  }
  // 5) meus-pedidos sem sessão → 401
  check("meus-pedidos sem sessão → 401", (await get("/api/loja/meus-pedidos", null)).status === 401);

  // 6) rep-carteira sem ?rep= → rep vem da sessão
  {
    const { status, j } = await get("/api/loja/rep-carteira", "tok-sesR");
    check("rep-carteira (sem ?rep) → identifica o rep pela sessão", status === 200 && j && j.ok === true && j.rep && j.rep.id === "repSES", "ok=" + (j && j.ok) + " rep=" + (j && j.rep && j.rep.id));
  }
  // 7) rep-carteira ignora ?rep=<outro> (usa a sessão)
  {
    const { j } = await get("/api/loja/rep-carteira?rep=OUTRO", "tok-sesR");
    check("rep-carteira ignora ?rep=<outro> e usa a sessão", j && j.ok === true && j.rep && j.rep.id === "repSES", "rep=" + (j && j.rep && j.rep.id));
  }
  // 8) rep-carteira com sessão de CLIENTE → não é rep
  check("rep-carteira com sessão de cliente → recusa (não é rep)", (await get("/api/loja/rep-carteira", "tok-sesA")).j?.ok !== true);

  const f = casos.filter((c) => !c.ok);
  console.log(`\n=== ${casos.length - f.length}/${casos.length} passaram ===`);
  if (f.length) { console.log("FALHAS:\n" + f.map((c) => " - " + c.n).join("\n")); process.exit(1); }
  console.log("Identidade só pela sessão OK. ✅"); process.exit(0);
}
main().catch((e) => { console.error("erro no teste:", e); process.exit(2); });
