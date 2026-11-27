// Teste: POST /api/atendimento/config agora exige ADMIN (antes bastava estar logado). É onde
// ficam os segredos Z-API e as senhas do catálogo. Também confere que o GET não devolve o valor
// do segredo e que salvar em branco não apaga o segredo. Roda contra o Worker LOCAL (8795).
import { execFileSync } from "node:child_process";

const BASE = process.env.BASE || "http://127.0.0.1:8795";
const WF = ["d1", "execute", "DB", "--local", "-c", "wrangler.local.jsonc", "--json", "--command"];
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", ...WF, q], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }))[0]?.results || [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function send(method, path, token, body) {
  let last;
  for (let i = 0; i < 5; i++) {
    try {
      const h = { "Content-Type": "application/json" }; if (token) h["Authorization"] = "Bearer " + token;
      const r = await fetch(BASE + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
      let j = null; try { j = await r.json(); } catch { /* */ }
      return { status: r.status, j };
    } catch (e) { last = e; await sleep(500); }
  }
  throw last;
}
const casos = []; const check = (n, ok, d) => { casos.push({ n, ok }); console.log(`${ok ? "✅ PASSOU" : "❌ FALHOU"} — ${n}${d ? "  (" + d + ")" : ""}`); };

async function main() {
  // limpa e semeia: 1 admin, 1 não-admin, com sessões
  sql("DELETE FROM sessoes WHERE token IN ('sess-adm','sess-naoadm')");
  sql("DELETE FROM usuarios WHERE id IN ('uAdm','uNao')");
  sql(`INSERT INTO usuarios (id,nome,usuario,senha,admin,paginas,created_at,perm_configurado,senha_definida) VALUES ('uAdm','ADM CFG','admcfg','x',1,'[]',datetime('now'),1,1)`);
  sql(`INSERT INTO usuarios (id,nome,usuario,senha,admin,paginas,created_at,perm_configurado,senha_definida) VALUES ('uNao','NAO ADM','naoadm','x',0,'[]',datetime('now'),1,1)`);
  sql(`INSERT INTO sessoes (token,usuario_id,criado_em,expira_em) VALUES ('sess-adm','uAdm',datetime('now'),datetime('now','+1 day'))`);
  sql(`INSERT INTO sessoes (token,usuario_id,criado_em,expira_em) VALUES ('sess-naoadm','uNao',datetime('now'),datetime('now','+1 day'))`);
  // segredo Z-API já configurado (valor fictício só pro teste)
  sql("INSERT INTO config (chave,valor) VALUES ('zapi_token','TESTE_SECRETO_ZAPI') ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor");

  console.log(`\nAlvo: ${BASE}\n--- POST /config só admin (segredos Z-API) ---\n`);

  // 1) sem sessão → 401 (middleware global /api/*)
  check("POST /config sem login → 401", (await send("POST", "/api/atendimento/config", null, { atendimento_ativo: true })).status === 401);
  // 2) logado NÃO-admin → 403
  {
    const { status, j } = await send("POST", "/api/atendimento/config", "sess-naoadm", { atendimento_ativo: true });
    check("POST /config logado não-admin → 403 (so_admin)", status === 403 && j && j.error === "so_admin", "status=" + status + " erro=" + (j && j.error));
  }
  // 3) admin → 200
  check("POST /config admin → ok", (await send("POST", "/api/atendimento/config", "sess-adm", { atendimento_ativo: true })).j?.ok === true);

  // 4) admin salvando zapi_token EM BRANCO não apaga o segredo guardado
  {
    await send("POST", "/api/atendimento/config", "sess-adm", { zapi_token: "" });
    const v = (sql("SELECT valor FROM config WHERE chave='zapi_token'")[0] || {}).valor;
    check("salvar zapi_token em branco NÃO apaga o segredo", v === "TESTE_SECRETO_ZAPI", "valor_mudou=" + (v !== "TESTE_SECRETO_ZAPI"));
  }

  // 5) GET /config (admin) não devolve o VALOR do segredo, só "configurado"
  {
    const { j } = await send("GET", "/api/atendimento/config", "sess-adm");
    const temValor = j && Object.values(j).some((x) => x === "TESTE_SECRETO_ZAPI");
    check("GET /config não devolve o valor do segredo (só *_configurado)", j && j.zapi_token_configurado === true && !temValor, "configurado=" + (j && j.zapi_token_configurado) + " vazou_valor=" + !!temValor);
  }
  // 6) GET /config não-admin → 403 (já era assim)
  check("GET /config não-admin → 403", (await send("GET", "/api/atendimento/config", "sess-naoadm")).status === 403);

  const f = casos.filter((c) => !c.ok);
  console.log(`\n=== ${casos.length - f.length}/${casos.length} passaram ===`);
  if (f.length) { console.log("FALHAS:\n" + f.map((c) => " - " + c.n).join("\n")); process.exit(1); }
  console.log("Config só-admin OK. ✅"); process.exit(0);
}
main().catch((e) => { console.error("erro no teste:", e); process.exit(2); });
