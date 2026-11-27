// Teste: preço e estoque NÃO vão no HTML público da loja; só com sessão (via /api/loja/precos e
// /api/loja/disponibilidade) e só o que é do cliente. Também tranca /prazos. Roda contra o Worker
// LOCAL (porta 8795 por padrão).
import { execFileSync } from "node:child_process";

const BASE = process.env.BASE || "http://127.0.0.1:8795";
const WF = ["d1", "execute", "DB", "--local", "-c", "wrangler.local.jsonc", "--json", "--command"];
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", ...WF, q], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }))[0]?.results || [];
const esc = (s) => String(s).replace(/'/g, "''");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(path, token) {
  let last;
  for (let i = 0; i < 5; i++) {
    try {
      const r = await fetch(BASE + path, { headers: token ? { "X-Loja-Sessao": token } : {} });
      const txt = await r.text();
      let j = null; try { j = JSON.parse(txt); } catch { /* html */ }
      return { status: r.status, j, txt };
    } catch (e) { last = e; await sleep(500); }
  }
  throw last;
}

const casos = []; const check = (n, ok, d) => { casos.push({ n, ok }); console.log(`${ok ? "✅ PASSOU" : "❌ FALHOU"} — ${n}${d ? "  (" + d + ")" : ""}`); };

async function main() {
  const CNPJ_SUL = "33.333.333/0001-33", DIG_SUL = "33333333000133";
  const CNPJ_ANALISE = "55.555.555/0001-55", DIG_ANALISE = "55555555000155";

  // limpa
  sql("DELETE FROM erp_produtos WHERE ref='8019C'");
  sql("DELETE FROM clientes WHERE id IN ('segPS','segAN') OR nome IN ('SEG PRECO SUL','SEG ANALISE')");
  sql(`DELETE FROM clientes WHERE REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-',''),' ','') IN ('${DIG_SUL}','${DIG_ANALISE}')`);
  sql("DELETE FROM loja_sessoes WHERE token IN ('tok-sul-dados','tok-analise-dados')");
  for (const [k, v] of [["catalogo_markup_norte_pct", "10"], ["catalogo_preco", "atacado"], ["desc_el_pct", "0"]]) sql(`INSERT INTO config (chave, valor) VALUES ('${k}','${v}') ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor`);

  const cores = esc(JSON.stringify([{ nome: "AZUL", numero: 101, hex: "#0000ff" }]));
  const tams = esc(JSON.stringify([{ medida: "55X35", tamanho: "55X35", atacado: 120, varejo: 180 }]));
  sql(`INSERT INTO erp_produtos (ref,nome,unidade,classe,grupo,preco_atacado,preco_varejo,estoque_geral,inativo,cores,tamanhos) VALUES ('8019C','CAPA ALANA','PC','capa','Soft',0,0,7,0,'${cores}','${tams}')`);
  // saldo de estoque (pra checar que NÃO vaza no HTML público)
  sql("DELETE FROM erp_estoque WHERE ref='8019C'");
  sql(`INSERT INTO erp_estoque (ref,cor,tamanho,saldo) VALUES ('8019C','AZUL','55X35',7)`);

  sql(`INSERT INTO clientes (id,nome,cnpj,codigo_erp,loja_status,loja_regiao) VALUES ('segPS','SEG PRECO SUL','${CNPJ_SUL}','999','aprovado','sul')`);
  // cliente em análise (sem código, sem rep, status pendente) → NÃO vê preço
  sql(`INSERT INTO clientes (id,nome,cnpj,codigo_erp,loja_status,loja_regiao) VALUES ('segAN','SEG ANALISE','${CNPJ_ANALISE}','','pendente','sul')`);
  sql(`INSERT INTO loja_sessoes (token,tipo,ref,nome,expira_em) VALUES ('tok-sul-dados','cliente','${DIG_SUL}','SEG PRECO SUL',datetime('now','+1 day'))`);
  sql(`INSERT INTO loja_sessoes (token,tipo,ref,nome,expira_em) VALUES ('tok-analise-dados','cliente','${DIG_ANALISE}','SEG ANALISE',datetime('now','+1 day'))`);

  console.log(`\nAlvo: ${BASE}\n--- Preço/estoque fora do HTML público ---\n`);

  // 1) HTML público (sem login): __DADOS__ existe mas SEM preço e SEM estoque
  const html = await get("/api/integracao/loja", null);
  let D = null;
  try { const m = html.txt.match(/window\.__DADOS__=(\{[\s\S]*?\});<\/script>/); if (m) D = JSON.parse(m[1].replace(/\\u003c/g, "<")); } catch { /* */ }
  check("HTML público tem window.__DADOS__", !!D, D ? "produtos=" + (D.produtos || []).length : "não achei __DADOS__");

  // acha a linha do 8019C pra pegar a chave (cod|id_tamanho) e conferir que não tem preço
  let linha8019 = null;
  for (const p of (D?.produtos || [])) for (const g of (p.grupos || [])) for (const l of (g.linhas || [])) if (l.cod === "8019C") linha8019 = l;
  check("linha 8019C existe no HTML (estrutura preservada)", !!linha8019, linha8019 ? JSON.stringify(Object.keys(linha8019)) : "-");
  const semPreco = !!linha8019 && linha8019.sul === undefined && linha8019.norte === undefined && linha8019.sul0 === undefined && linha8019.norte0 === undefined;
  check("linha NÃO tem preço (sul/norte/sul0/norte0 ausentes)", semPreco, linha8019 ? "sul=" + linha8019.sul + " norte=" + linha8019.norte : "-");
  const prod8019 = (D?.produtos || []).find((p) => (p.grupos || []).some((g) => (g.linhas || []).some((l) => l.cod === "8019C")));
  check("produto NÃO tem estoque_geral no HTML", !!prod8019 && prod8019.estoque_geral === undefined, prod8019 ? "estoque_geral=" + prod8019.estoque_geral : "-");
  const estVazio = !!D && D.estoque && D.estoque.itens && Object.keys(D.estoque.itens).length === 0;
  check("D.estoque.itens vazio no HTML (saldo não vaza)", estVazio, D && D.estoque ? "chaves=" + Object.keys(D.estoque.itens || {}).length : "-");
  const htmlTemPreco = /"sul":\s*120|"norte":\s*132|"saldo":\s*7/.test(html.txt);
  check("HTML não contém o preço/saldo em lugar nenhum (120/132/7)", !htmlTemPreco);

  const keyIdTam = linha8019 ? ("8019C|" + (linha8019.id_tamanho || "")) : "8019C|";

  // 2) /precos exige sessão
  check("/precos sem sessão → 401", (await get("/api/loja/precos", null)).status === 401);
  // cliente SUL liberado → preço 120 na chave da linha
  {
    const { status, j } = await get("/api/loja/precos", "tok-sul-dados");
    const p = j && j.precos && j.precos[keyIdTam];
    check("/precos cliente SUL → preço 120 na linha", status === 200 && p && Math.abs(Number(p.p) - 120) < 0.001, "regiao=" + (j && j.regiao) + " p=" + (p && p.p) + " key=" + keyIdTam);
    const soRegiao = p && p.pn === undefined;
    check("/precos do cliente traz SÓ a região dele (sem 'pn' de norte)", !!soRegiao);
  }
  // cliente em análise → mapa vazio (não vê preço)
  {
    const { status, j } = await get("/api/loja/precos", "tok-analise-dados");
    check("/precos cliente em análise → vazio (não vê preço)", status === 200 && j && j.precos && Object.keys(j.precos).length === 0, "n=" + (j && j.precos ? Object.keys(j.precos).length : "-"));
  }

  // 3) /disponibilidade e /prazos exigem sessão
  check("/disponibilidade sem sessão → 401", (await get("/api/loja/disponibilidade", null)).status === 401);
  check("/disponibilidade com sessão → 200", (await get("/api/loja/disponibilidade", "tok-sul-dados")).status === 200);
  check("/prazos sem sessão → 401", (await get("/api/loja/prazos", null)).status === 401);

  const f = casos.filter((c) => !c.ok);
  console.log(`\n=== ${casos.length - f.length}/${casos.length} passaram ===`);
  if (f.length) { console.log("FALHAS:\n" + f.map((c) => " - " + c.n).join("\n")); process.exit(1); }
  console.log("Loja: preço/estoque protegidos. ✅"); process.exit(0);
}
main().catch((e) => { console.error("erro no teste:", e); process.exit(2); });
