// Teste de segurança: redefinição de senha da loja SEM token.
// Prova que /api/loja/definir-senha e /rep-definir-senha, com { esqueci:true } e SEM token,
// NÃO trocam a senha (nem pra quem ainda não tem senha). Roda contra o Worker LOCAL com D1 local.
//
// Pré-requisitos:
//   1) npx wrangler dev --local -c wrangler.local.jsonc --port 8791   (noutro terminal)
//   2) node test/seguranca-reset-senha.mjs
// BASE pode ser trocada por env: BASE=http://127.0.0.1:8791 node test/seguranca-reset-senha.mjs
import { execFileSync } from "node:child_process";

const BASE = process.env.BASE || "http://127.0.0.1:8791";
const WFLAGS = ["d1", "execute", "DB", "--local", "-c", "wrangler.local.jsonc", "--json", "--command"];
const sql = (q) => {
  const out = execFileSync("npx", ["wrangler", ...WFLAGS, q], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const js = JSON.parse(out);
  return js[0]?.results || [];
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = async (path, body, headers = {}) => {
  let ultimo;
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(BASE + path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
      let j = {}; try { j = await r.json(); } catch { /* */ }
      return { status: r.status, j };
    } catch (e) { ultimo = e; await sleep(400); }
  }
  throw ultimo;
};
const criarSessao = (tipo, ref) => {
  const tok = "SESSTESTE_" + tipo + "_" + Math.random().toString(36).slice(2, 10);
  sql(`DELETE FROM loja_sessoes WHERE token='${tok}'`);
  sql(`INSERT INTO loja_sessoes (token,tipo,ref,nome,expira_em) VALUES ('${tok}','${tipo}','${ref}','teste',datetime('now','+1 day'))`);
  return tok;
};
const hashDe = (tabela, id) => (sql(`SELECT senha_hash FROM ${tabela} WHERE id='${id}'`)[0] || {}).senha_hash ?? null;
const tokenDe = (tabela, id) => (sql(`SELECT acesso_token FROM ${tabela} WHERE id='${id}'`)[0] || {}).acesso_token ?? null;

function semear() {
  sql("DELETE FROM clientes WHERE id IN ('segA','segB','segC')");
  sql("DELETE FROM representantes WHERE id IN ('segRepA')");
  sql(`INSERT INTO clientes (id,nome,cnpj,senha_hash,acesso_token,acesso_token_em,codigo_erp,loja_status) VALUES
    ('segA','SEG_CLI_A_SEM_SENHA','11.111.111/0001-11',NULL,NULL,NULL,'','aprovado'),
    ('segB','SEG_CLI_B_COM_SENHA','22.222.222/0001-22','pbkdf2$100000$AAAA$AAAA',NULL,NULL,'','aprovado'),
    ('segC','SEG_CLI_C_COM_TOKEN','33.333.333/0001-33',NULL,'SEGTOKENabc123',datetime('now'),'','aprovado')`);
  sql(`INSERT INTO representantes (id,nome,email,senha_hash,ativo,acesso_token) VALUES
    ('segRepA','SEG_REP_A_SEM_SENHA','segrepa@test.com',NULL,1,NULL)`);
}

const casos = [];
const check = (nome, ok, detalhe) => { casos.push({ nome, ok, detalhe }); console.log(`${ok ? "✅ PASSOU" : "❌ FALHOU"} — ${nome}${detalhe ? "  (" + detalhe + ")" : ""}`); };

async function main() {
  semear();
  console.log(`\nAlvo: ${BASE}\n--- SEGURANÇA: redefinir senha SEM token ---\n`);

  // 1) Cliente SEM senha, sem token, esqueci:true → NÃO pode trocar
  {
    const antes = hashDe("clientes", "segA");
    const { status, j } = await post("/api/loja/definir-senha", { cnpj: "11.111.111/0001-11", nova: "INVASOR123", esqueci: true });
    const depois = hashDe("clientes", "segA");
    const bloqueou = !!j.erro && status >= 400;
    const naoMudou = antes === null && depois === null;
    check("cliente SEM senha: CNPJ+esqueci sem token é recusado e NÃO cria senha", bloqueou && naoMudou, `status=${status} erro=${j.erro || "-"} hash_depois=${depois === null ? "NULL" : "DEFINIDO!"}`);
  }
  // 2) Cliente COM senha, sem token, sem senha_atual → recusado, não muda
  {
    const antes = hashDe("clientes", "segB");
    const { status, j } = await post("/api/loja/definir-senha", { cnpj: "22.222.222/0001-22", nova: "INVASOR123", esqueci: true });
    const depois = hashDe("clientes", "segB");
    check("cliente COM senha: CNPJ+esqueci sem senha_atual é recusado e NÃO muda", !!j.erro && status >= 400 && antes === depois, `status=${status} erro=${j.erro || "-"} mudou=${antes !== depois}`);
  }
  // 3) Representante SEM senha, sem token, esqueci:true → NÃO pode trocar
  {
    const antes = hashDe("representantes", "segRepA");
    const { status, j } = await post("/api/loja/rep-definir-senha", { email: "segrepa@test.com", nova: "INVASOR123", esqueci: true });
    const depois = hashDe("representantes", "segRepA");
    check("rep SEM senha: e-mail+esqueci sem token é recusado e NÃO cria senha", !!j.erro && status >= 400 && antes === null && depois === null, `status=${status} erro=${j.erro || "-"} hash_depois=${depois === null ? "NULL" : "DEFINIDO!"}`);
  }
  // 4) REGRESSÃO: token válido do link AINDA funciona (e o token vira de uso único)
  {
    const { status, j } = await post("/api/loja/definir-senha", { token: "SEGTOKENabc123", nova: "LEGIT123" });
    const depois = hashDe("clientes", "segC");
    const tokenDepois = tokenDe("clientes", "segC");
    check("LINK válido (token) ainda define a senha", j.ok === true && status < 400 && depois !== null, `status=${status} ok=${j.ok} hash=${depois ? "DEFINIDO" : "NULL"}`);
    check("token do link vira de USO ÚNICO (some após usar)", tokenDepois === null, `token_depois=${tokenDepois === null ? "NULL" : tokenDepois}`);
  }

  // 5) Sessão de OUTRO cliente NÃO cria a senha deste (CNPJ alheio) — segA ainda sem senha
  {
    const tok = criarSessao("cliente", "99999999000199"); // logado como outro CNPJ
    const antes = hashDe("clientes", "segA");
    const { status, j } = await post("/api/loja/definir-senha", { cnpj: "11.111.111/0001-11", nova: "INVASOR123" }, { "X-Loja-Sessao": tok });
    const depois = hashDe("clientes", "segA");
    check("sessão de OUTRO cliente NÃO cria a senha deste (CNPJ alheio)", !!j.erro && status >= 400 && antes === null && depois === null, `status=${status} erro=${j.erro || "-"} hash_depois=${depois === null ? "NULL" : "DEFINIDO!"}`);
  }
  // 6) REGRESSÃO: cliente LOGADO cria/troca a PRÓPRIA senha (fluxo legítimo não pode quebrar)
  {
    const tok = criarSessao("cliente", "11111111000111"); // logado como o próprio segA
    const { status, j } = await post("/api/loja/definir-senha", { cnpj: "11.111.111/0001-11", nova: "MINHA_SENHA_OK" }, { "X-Loja-Sessao": tok });
    const depois = hashDe("clientes", "segA");
    check("cliente LOGADO cria/troca a PRÓPRIA senha (fluxo legítimo)", j.ok === true && status < 400 && depois !== null, `status=${status} ok=${j.ok} hash=${depois ? "DEFINIDO" : "NULL"}`);
  }

  const falhou = casos.filter((c) => !c.ok);
  console.log(`\n=== ${casos.length - falhou.length}/${casos.length} passaram ===`);
  if (falhou.length) { console.log("FALHAS (brecha aberta):\n" + falhou.map((c) => " - " + c.nome).join("\n")); process.exit(1); }
  console.log("Tudo seguro. ✅"); process.exit(0);
}
main().catch((e) => { console.error("erro no teste:", e); process.exit(2); });
