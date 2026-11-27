// Teste do Bloco A de segurança: /diag-auditoria trancado, senha mínima 8, carimbo
// senha_atualizada_em em toda troca, e cabeçalhos de segurança. Roda contra o Worker LOCAL.
//   1) npx wrangler dev --local -c wrangler.local.jsonc --port 8791
//   2) node test/seguranca-bloco-a.mjs
import { execFileSync } from "node:child_process";

const BASE = process.env.BASE || "http://127.0.0.1:8791";
const WF = ["d1", "execute", "DB", "--local", "-c", "wrangler.local.jsonc", "--json", "--command"];
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", ...WF, q], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }))[0]?.results || [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function post(path, body, headers = {}) {
  let last; for (let i = 0; i < 4; i++) { try { const r = await fetch(BASE + path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) }); let j = {}; try { j = await r.json(); } catch { /* */ } return { status: r.status, j }; } catch (e) { last = e; await sleep(400); } } throw last;
}
async function get(path, headers = {}) { let last; for (let i = 0; i < 4; i++) { try { return await fetch(BASE + path, { headers }); } catch (e) { last = e; await sleep(400); } } throw last; }

const casos = []; const check = (n, ok, d) => { casos.push({ n, ok }); console.log(`${ok ? "✅ PASSOU" : "❌ FALHOU"} — ${n}${d ? "  (" + d + ")" : ""}`); };

function semear() {
  sql("DELETE FROM clientes WHERE id='segBA'");
  sql("DELETE FROM loja_sessoes WHERE token='SESSBA_token'");
  sql("INSERT INTO clientes (id,nome,cnpj,senha_hash,codigo_erp,loja_status,senha_atualizada_em) VALUES ('segBA','SEG_BLOCO_A','44.444.444/0001-44',NULL,'','aprovado',NULL)");
  sql("INSERT INTO loja_sessoes (token,tipo,ref,nome,expira_em) VALUES ('SESSBA_token','cliente','44444444000144','teste',datetime('now','+1 day'))");
}

async function main() {
  semear();
  console.log(`\nAlvo: ${BASE}\n--- BLOCO A: segurança ---\n`);

  // 1) /diag-auditoria sem login NÃO pode responder 200
  { const r = await get("/api/integracao/diag-auditoria"); check("/diag-auditoria sem login NÃO responde 200", r.status >= 400, "status=" + r.status); }

  // 2) senha mínima 8 — 7 caracteres é recusada e não grava (a checagem é a 1ª da rota)
  { const { status, j } = await post("/api/loja/definir-senha", { cnpj: "44.444.444/0001-44", nova: "1234567" }, { "X-Loja-Sessao": "SESSBA_token" });
    const h = (sql("SELECT senha_hash FROM clientes WHERE id='segBA'")[0] || {}).senha_hash;
    check("senha com 7 caracteres é recusada e NÃO grava", j.erro === "senha_curta" && status >= 400 && h == null, "status=" + status + " erro=" + (j.erro || "-")); }

  // 3) senha com 8 grava E carimba senha_atualizada_em (cliente LOGADO)
  { const { status, j } = await post("/api/loja/definir-senha", { cnpj: "44.444.444/0001-44", nova: "12345678" }, { "X-Loja-Sessao": "SESSBA_token" });
    const row = sql("SELECT senha_hash, senha_atualizada_em FROM clientes WHERE id='segBA'")[0] || {};
    check("senha com 8 caracteres grava", j.ok === true && status < 400 && !!row.senha_hash, "status=" + status + " ok=" + j.ok);
    check("senha_atualizada_em é carimbada na troca", !!row.senha_atualizada_em, "val=" + (row.senha_atualizada_em || "NULL")); }

  // 4) cabeçalhos de segurança em TODA resposta
  { const r = await get("/"); const H = (k) => (r.headers.get(k) || "");
    check("X-Content-Type-Options: nosniff", H("x-content-type-options").toLowerCase() === "nosniff", H("x-content-type-options") || "ausente");
    check("Referrer-Policy: no-referrer", H("referrer-policy").toLowerCase() === "no-referrer", H("referrer-policy") || "ausente");
    check("Strict-Transport-Security presente", /max-age=\d+/.test(H("strict-transport-security")), H("strict-transport-security") || "ausente");
    const csp = H("content-security-policy");
    check("CSP frame-ancestors (vendas + sistema)", /frame-ancestors/.test(csp) && csp.includes("vendas.bigtricot.com.br") && csp.includes("sistema.bigtricot.com.br"), csp || "ausente"); }

  const f = casos.filter((c) => !c.ok);
  console.log(`\n=== ${casos.length - f.length}/${casos.length} passaram ===`);
  if (f.length) { console.log("FALHAS:\n" + f.map((c) => " - " + c.n).join("\n")); process.exit(1); }
  console.log("Bloco A seguro. ✅"); process.exit(0);
}
main().catch((e) => { console.error("erro no teste:", e); process.exit(2); });
