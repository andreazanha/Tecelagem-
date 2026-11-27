// Teste: limite de tentativas no login da loja (cliente) e do rep. 5 erros → 15 min de bloqueio;
// acerto zera o contador. Roda contra o Worker LOCAL (porta 8793 por padrão).
import { execFileSync, } from "node:child_process";
import { webcrypto as crypto } from "node:crypto";

const BASE = process.env.BASE || "http://127.0.0.1:8793";
const WF = ["d1", "execute", "DB", "--local", "-c", "wrangler.local.jsonc", "--json", "--command"];
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", ...WF, q], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }))[0]?.results || [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function post(path, body) { let last; for (let i = 0; i < 4; i++) { try { const r = await fetch(BASE + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); let j = {}; try { j = await r.json(); } catch { /* */ } return { status: r.status, j }; } catch (e) { last = e; await sleep(400); } } throw last; }

const b64 = (a) => Buffer.from(a).toString("base64");
async function hashSenha(senha) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(senha), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" }, key, 256);
  return "pbkdf2$100000$" + b64(salt) + "$" + b64(bits);
}

const casos = []; const check = (n, ok, d) => { casos.push({ n, ok }); console.log(`${ok ? "✅ PASSOU" : "❌ FALHOU"} — ${n}${d ? "  (" + d + ")" : ""}`); };

async function main() {
  const hashOK = await hashSenha("senhaok88");
  sql("DELETE FROM clientes WHERE id='segLOGIN'");
  sql("DELETE FROM login_tentativas WHERE chave IN ('cli:55555555000155')");
  sql(`INSERT INTO clientes (id,nome,cnpj,senha_hash,codigo_erp,loja_status) VALUES ('segLOGIN','SEG_LOGIN','55.555.555/0001-55','${hashOK}','','aprovado')`);
  // Garante que não há senha padrão ligada que deixe 'errada' passar.
  sql("DELETE FROM config WHERE chave='loja_senha_padrao'");

  console.log(`\nAlvo: ${BASE}\n--- Limite de tentativas de login ---\n`);

  // 5 erros seguidos → todos 401
  let todos401 = true;
  for (let i = 1; i <= 5; i++) { const { status } = await post("/api/loja/entrar", { cnpj: "55.555.555/0001-55", senha: "errada" + i }); if (status !== 401) todos401 = false; }
  check("5 primeiras tentativas erradas devolvem 401", todos401);

  // 6ª tentativa → bloqueada (429), mesmo com a senha CERTA
  { const { status, j } = await post("/api/loja/entrar", { cnpj: "55.555.555/0001-55", senha: "senhaok88" });
    check("6ª tentativa é BLOQUEADA (429), mesmo com senha certa", status === 429 && j.erro === "muitas_tentativas", "status=" + status + " erro=" + (j.erro || "-")); }

  // Simula o fim do bloqueio (passaram os 15 min) e confirma que o acerto ZERA o contador
  sql("DELETE FROM login_tentativas WHERE chave='cli:55555555000155'");
  { const { status, j } = await post("/api/loja/entrar", { cnpj: "55.555.555/0001-55", senha: "senhaok88" });
    const n = (sql("SELECT COUNT(*) AS n FROM login_tentativas WHERE chave='cli:55555555000155'")[0] || {}).n;
    check("login certo entra (200) e zera o contador", status === 200 && j.ok === true && Number(n) === 0, "status=" + status + " tentativas=" + n); }

  // 2 erros, depois acerto → contador zerado (não acumula pro próximo)
  await post("/api/loja/entrar", { cnpj: "55.555.555/0001-55", senha: "x1" });
  await post("/api/loja/entrar", { cnpj: "55.555.555/0001-55", senha: "x2" });
  { const { status } = await post("/api/loja/entrar", { cnpj: "55.555.555/0001-55", senha: "senhaok88" });
    const n = (sql("SELECT COUNT(*) AS n FROM login_tentativas WHERE chave='cli:55555555000155'")[0] || {}).n;
    check("acerto no meio zera o contador (não acumula)", status === 200 && Number(n) === 0, "tentativas=" + n); }

  const f = casos.filter((c) => !c.ok);
  console.log(`\n=== ${casos.length - f.length}/${casos.length} passaram ===`);
  if (f.length) { console.log("FALHAS:\n" + f.map((c) => " - " + c.n).join("\n")); process.exit(1); }
  console.log("Limite de tentativas OK. ✅"); process.exit(0);
}
main().catch((e) => { console.error("erro no teste:", e); process.exit(2); });
