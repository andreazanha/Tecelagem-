// Teste: a ponte aceita DOIS tokens ao mesmo tempo (rotação sem parar). Com INTEGRACAO_TOKEN e
// INTEGRACAO_TOKEN_2 definidos (ver .dev.vars), os dois autenticam; token errado/ausente é
// recusado. Roda contra o Worker LOCAL (8795). Usa o GET /api/integracao/bridge-sync (200 com
// token válido, 401 sem). Os tokens batem com o .dev.vars de teste.
const BASE = process.env.BASE || "http://127.0.0.1:8795";
const PRIM = process.env.PRIM || "ponte_tok_PRIMARIO_teste";
const SEG = process.env.SEG || "ponte_tok_SEGUNDO_teste";
const SEG_ATIVO = (process.env.SEG_ATIVO ?? "1") === "1";  // 0 = INTEGRACAO_TOKEN_2 não está setado no worker
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function status(token) {
  let last;
  for (let i = 0; i < 6; i++) {
    try { const r = await fetch(BASE + "/api/integracao/bridge-sync", { headers: token ? { "X-Integracao-Token": token } : {} }); return r.status; }
    catch (e) { last = e; await sleep(500); }
  }
  throw last;
}
const casos = []; const check = (n, ok, d) => { casos.push({ n, ok }); console.log(`${ok ? "✅ PASSOU" : "❌ FALHOU"} — ${n}${d ? "  (" + d + ")" : ""}`); };

async function main() {
  console.log(`\nAlvo: ${BASE}  (SEG_ATIVO=${SEG_ATIVO ? "sim" : "não"})\n--- Ponte: dois tokens (rotação sem parar) ---\n`);
  check("token ATUAL (INTEGRACAO_TOKEN) autentica → 200", (await status(PRIM)) === 200);
  const s2 = await status(SEG);
  if (SEG_ATIVO) check("token SEGUNDO (INTEGRACAO_TOKEN_2) autentica → 200", s2 === 200, "status=" + s2);
  else check("sem INTEGRACAO_TOKEN_2, o segundo token é RECUSADO → 401", s2 === 401, "status=" + s2);
  check("token ERRADO → 401", (await status("token_errado_qualquer")) === 401);
  check("sem token → 401", (await status(null)) === 401);

  const f = casos.filter((c) => !c.ok);
  console.log(`\n=== ${casos.length - f.length}/${casos.length} passaram ===`);
  if (f.length) { console.log("FALHAS:\n" + f.map((c) => " - " + c.n).join("\n")); process.exit(1); }
  console.log("Ponte dois tokens OK. ✅"); process.exit(0);
}
main().catch((e) => { console.error("erro no teste:", e); process.exit(2); });
