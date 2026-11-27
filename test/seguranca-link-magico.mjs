// Teste: link mágico (acesso/redefinir senha) seguro — via POST (token no corpo), com validade
// de 30 min (ajustável por config), e link sem carimbo (antigo) tratado como vencido. Roda contra
// o Worker LOCAL (porta 8795 por padrão).
import { execFileSync } from "node:child_process";

const BASE = process.env.BASE || "http://127.0.0.1:8795";
const WF = ["d1", "execute", "DB", "--local", "-c", "wrangler.local.jsonc", "--json", "--command"];
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", ...WF, q], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }))[0]?.results || [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function req(method, path, body) {
  let last;
  for (let i = 0; i < 5; i++) {
    try { const r = await fetch(BASE + path, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json(); } catch { /* */ } return { status: r.status, j }; }
    catch (e) { last = e; await sleep(500); }
  }
  throw last;
}
const casos = []; const check = (n, ok, d) => { casos.push({ n, ok }); console.log(`${ok ? "✅ PASSOU" : "❌ FALHOU"} — ${n}${d ? "  (" + d + ")" : ""}`); };

async function main() {
  // limpa
  sql("DELETE FROM clientes WHERE id IN ('lnkF','lnkE','lnkN') OR nome IN ('LNK FRESH','LNK EXP','LNK NONE')");
  sql("DELETE FROM representantes WHERE id IN ('lnkRF','lnkRE')");
  sql("DELETE FROM config WHERE chave='loja_link_validade_min'");  // usa o padrão 30

  // clientes: token fresco / expirado (40 min) / sem carimbo
  sql(`INSERT INTO clientes (id,nome,cnpj,acesso_token,acesso_token_em,loja_status) VALUES ('lnkF','LNK FRESH','90.000.000/0001-01','TOKCLIFRESH01',datetime('now'),'pendente')`);
  sql(`INSERT INTO clientes (id,nome,cnpj,acesso_token,acesso_token_em,loja_status) VALUES ('lnkE','LNK EXP','91.000.000/0001-02','TOKCLIEXP0002',datetime('now','-40 minutes'),'pendente')`);
  sql(`INSERT INTO clientes (id,nome,cnpj,acesso_token,acesso_token_em,loja_status) VALUES ('lnkN','LNK NONE','92.000.000/0001-03','TOKCLINONE03',NULL,'pendente')`);
  // reps: token fresco / expirado
  sql(`INSERT INTO representantes (id,nome,email,acesso_token,acesso_token_em,ativo) VALUES ('lnkRF','LNK REP F','lnkrf@ex.com','TOKREPFRESH01',datetime('now'),1)`);
  sql(`INSERT INTO representantes (id,nome,email,acesso_token,acesso_token_em,ativo) VALUES ('lnkRE','LNK REP E','lnkre@ex.com','TOKREPEXP0002',datetime('now','-40 minutes'),1)`);

  console.log(`\nAlvo: ${BASE}\n--- Link mágico (POST + validade 30 min) ---\n`);

  // 1) /acesso agora é POST (token no corpo) — o GET não valida mais o token (cai no HTML do SPA)
  {
    const g = await req("GET", "/api/loja/acesso?token=TOKCLIFRESH01");
    check("GET /acesso não valida token (não devolve o JSON de acesso)", g.j == null || g.j.ok !== true, "j=" + JSON.stringify(g.j));
  }
  // 2) POST /acesso com token fresco → ok
  {
    const { status, j } = await req("POST", "/api/loja/acesso", { token: "TOKCLIFRESH01" });
    check("POST /acesso token fresco → ok", status === 200 && j && j.ok === true, "status=" + status + " ok=" + (j && j.ok));
  }
  // 3) POST /acesso com token expirado (40 min) → 403 link_expirado
  {
    const { status, j } = await req("POST", "/api/loja/acesso", { token: "TOKCLIEXP0002" });
    check("POST /acesso token expirado → 403 link_expirado", status === 403 && j && j.erro === "link_expirado", "status=" + status + " erro=" + (j && j.erro));
  }
  // 4) POST /acesso com token SEM carimbo (antigo) → tratado como vencido
  {
    const { status, j } = await req("POST", "/api/loja/acesso", { token: "TOKCLINONE03" });
    check("POST /acesso token sem carimbo → vencido (403)", status === 403 && j && j.erro === "link_expirado", "status=" + status + " erro=" + (j && j.erro));
  }
  // 5) /rep-acesso POST token fresco → ok; expirado → 403
  check("POST /rep-acesso token fresco → ok", (await req("POST", "/api/loja/rep-acesso", { token: "TOKREPFRESH01" })).j?.ok === true);
  {
    const { status, j } = await req("POST", "/api/loja/rep-acesso", { token: "TOKREPEXP0002" });
    check("POST /rep-acesso token expirado → 403 link_expirado", status === 403 && j && j.erro === "link_expirado", "status=" + status + " erro=" + (j && j.erro));
  }

  // 6) /definir-senha com token expirado NÃO troca a senha (403) e não grava hash
  {
    const { status, j } = await req("POST", "/api/loja/definir-senha", { token: "TOKCLIEXP0002", nova: "12345678" });
    const h = (sql("SELECT senha_hash FROM clientes WHERE id='lnkE'")[0] || {}).senha_hash;
    check("/definir-senha token expirado → 403 e NÃO grava senha", status === 403 && j && j.erro === "link_expirado" && h == null, "status=" + status + " erro=" + (j && j.erro) + " hash=" + (h ? "SET" : "null"));
  }
  // 7) /definir-senha com token fresco GRAVA a senha, vira USO ÚNICO e JÁ DEVOLVE a sessão (token).
  //    O token de sessão tem que autenticar SEM cookie (caso do iframe no iPhone).
  {
    const { status, j } = await req("POST", "/api/loja/definir-senha", { token: "TOKCLIFRESH01", nova: "12345678" });
    const row = sql("SELECT senha_hash, acesso_token FROM clientes WHERE id='lnkF'")[0] || {};
    check("/definir-senha token fresco grava senha e zera o token (uso único)", status < 400 && j && j.ok === true && !!row.senha_hash && row.acesso_token == null, "status=" + status + " hash=" + (row.senha_hash ? "SET" : "null") + " token=" + (row.acesso_token || "null"));
    check("/definir-senha já devolve a sessão (token) — essencial no iframe", !!(j && j.sessao), "sessao=" + (j && j.sessao ? "SET" : "falta"));
    // o token de sessão autentica /sessao SÓ pelo cabeçalho (sem cookie)
    const sessTok = j && j.sessao;
    const r = sessTok ? await fetch(BASE + "/api/loja/sessao", { headers: { "X-Loja-Sessao": sessTok } }).then((x) => x.json()).catch(() => null) : null;
    check("sessão do /definir-senha autentica sem cookie (só cabeçalho)", !!(r && r.ok === true), "ok=" + (r && r.ok));
  }
  // 7b) /rep-definir-senha com token fresco também devolve sessão que autentica sem cookie
  {
    const { j } = await req("POST", "/api/loja/rep-definir-senha", { token: "TOKREPFRESH01", nova: "12345678" });
    const sessTok = j && j.sessao;
    check("/rep-definir-senha devolve sessão (token)", !!sessTok, "sessao=" + (sessTok ? "SET" : "falta"));
    const r = sessTok ? await fetch(BASE + "/api/loja/rep-carteira", { headers: { "X-Loja-Sessao": sessTok } }).then((x) => x.json()).catch(() => null) : null;
    check("sessão do rep autentica rep-carteira sem cookie", !!(r && r.ok === true && r.rep && r.rep.id === "lnkRF"), "ok=" + (r && r.ok) + " rep=" + (r && r.rep && r.rep.id));
  }

  // 8) config loja_link_validade_min ajusta a janela (1 min → token de 2 min vira expirado)
  {
    sql("INSERT INTO config (chave,valor) VALUES ('loja_link_validade_min','1') ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor");
    sql(`UPDATE clientes SET acesso_token='TOKCLICFG001', acesso_token_em=datetime('now','-2 minutes') WHERE id='lnkN'`);
    const { status, j } = await req("POST", "/api/loja/acesso", { token: "TOKCLICFG001" });
    check("config validade=1min → token de 2min expira", status === 403 && j && j.erro === "link_expirado", "status=" + status + " erro=" + (j && j.erro));
    sql("DELETE FROM config WHERE chave='loja_link_validade_min'");
  }

  const f = casos.filter((c) => !c.ok);
  console.log(`\n=== ${casos.length - f.length}/${casos.length} passaram ===`);
  if (f.length) { console.log("FALHAS:\n" + f.map((c) => " - " + c.n).join("\n")); process.exit(1); }
  console.log("Link mágico seguro. ✅"); process.exit(0);
}
main().catch((e) => { console.error("erro no teste:", e); process.exit(2); });
