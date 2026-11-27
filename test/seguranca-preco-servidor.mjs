// Teste: o SERVIDOR recalcula o preço do pedido pela região do cliente e NUNCA confia no
// preço que veio do navegador (anti-fraude). Um pedido com preço adulterado (it.preco=1) tem
// que ser gravado com o preço REAL do catálogo. Item fora do catálogo (kit) mantém o preço do
// cliente (fallback, não quebra o checkout). Roda contra o Worker LOCAL (porta 8795 por padrão).
import { execFileSync } from "node:child_process";

const BASE = process.env.BASE || "http://127.0.0.1:8795";
const WF = ["d1", "execute", "DB", "--local", "-c", "wrangler.local.jsonc", "--json", "--command"];
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", ...WF, q], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }))[0]?.results || [];
const esc = (s) => String(s).replace(/'/g, "''");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function post(path, body, token) {
  let last;
  for (let i = 0; i < 5; i++) {
    try {
      const r = await fetch(BASE + path, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { "X-Loja-Sessao": token } : {}) }, body: JSON.stringify(body) });
      let j = {}; try { j = await r.json(); } catch { /* */ }
      return { status: r.status, j };
    } catch (e) { last = e; await sleep(500); }
  }
  throw last;
}

const casos = []; const check = (n, ok, d) => { casos.push({ n, ok }); console.log(`${ok ? "✅ PASSOU" : "❌ FALHOU"} — ${n}${d ? "  (" + d + ")" : ""}`); };

// Preços esperados: atacado por tamanho = 120 (55X35). Markup norte = 10% → norte = 132.
const PRECO_SUL = 120, PRECO_NORTE = 132;

async function main() {
  // CNPJs exclusivos deste teste (dígitos) — evita colidir com clientes de OUTROS testes, que
  // o /pedido acharia primeiro (ele pega o 1º match por CNPJ).
  const CNPJ_SUL = "33.333.333/0001-33", DIG_SUL = "33333333000133";
  const CNPJ_NORTE = "44.444.444/0001-44", DIG_NORTE = "44444444000144";

  // --- limpa resíduos de execuções anteriores ---
  for (const r of ["8019C", "KT9999"]) sql(`DELETE FROM erp_produtos WHERE ref='${r}'`);
  // apaga por id, por CNPJ (dígitos) e por nome — clientes tem UNIQUE em nome E casa por CNPJ
  sql("DELETE FROM clientes WHERE id IN ('segPS','segPN') OR nome IN ('SEG PRECO SUL','SEG PRECO NORTE')");
  sql(`DELETE FROM clientes WHERE REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-',''),' ','') IN ('${DIG_SUL}','${DIG_NORTE}')`);
  sql("DELETE FROM loja_sessoes WHERE token IN ('tok-sul-preco','tok-norte-preco')");
  sql("DELETE FROM pedido_itens WHERE pedido_id IN (SELECT id FROM pedidos WHERE idem LIKE 'tPRECO%')");
  sql("DELETE FROM pedidos WHERE idem LIKE 'tPRECO%'");

  // --- config determinística do catálogo ---
  for (const [k, v] of [["catalogo_markup_norte_pct", "10"], ["catalogo_preco", "atacado"], ["desc_el_pct", "0"]]) {
    sql(`INSERT INTO config (chave, valor) VALUES ('${k}','${v}') ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor`);
  }

  // --- produto NORMAL (entra no catálogo): capa 8019C, tamanho 55X35, atacado 120 ---
  const cores = esc(JSON.stringify([{ nome: "AZUL", numero: 101, hex: "#0000ff" }]));
  const tamsN = esc(JSON.stringify([{ medida: "55X35", tamanho: "55X35", atacado: 120, varejo: 180 }]));
  sql(`INSERT INTO erp_produtos (ref,nome,unidade,classe,grupo,preco_atacado,preco_varejo,estoque_geral,inativo,cores,tamanhos) VALUES ('8019C','CAPA ALANA','PC','capa','Soft',0,0,0,0,'${cores}','${tamsN}')`);

  // --- KIT (NÃO entra no catálogo; prova o fallback mantendo o preço do cliente) ---
  const tamsK = esc(JSON.stringify([{ medida: "UN", tamanho: "UN", atacado: 0, varejo: 0 }]));
  sql(`INSERT INTO erp_produtos (ref,nome,unidade,classe,grupo,preco_atacado,preco_varejo,estoque_geral,inativo,cores,tamanhos) VALUES ('KT9999','KIT TESTE','UN','kit','Soft',0,0,0,0,'${cores}','${tamsK}')`);

  // --- clientes liberados (codigo_erp) com região fixa no cadastro ---
  sql(`INSERT INTO clientes (id,nome,cnpj,codigo_erp,loja_status,loja_regiao) VALUES ('segPS','SEG PRECO SUL','${CNPJ_SUL}','999','aprovado','sul')`);
  sql(`INSERT INTO clientes (id,nome,cnpj,codigo_erp,loja_status,loja_regiao) VALUES ('segPN','SEG PRECO NORTE','${CNPJ_NORTE}','999','aprovado','norte')`);

  // --- sessões da loja (tipo cliente; ref = dígitos do CNPJ) ---
  sql(`INSERT INTO loja_sessoes (token,tipo,ref,nome,expira_em) VALUES ('tok-sul-preco','cliente','${DIG_SUL}','SEG PRECO SUL',datetime('now','+1 day'))`);
  sql(`INSERT INTO loja_sessoes (token,tipo,ref,nome,expira_em) VALUES ('tok-norte-preco','cliente','${DIG_NORTE}','SEG PRECO NORTE',datetime('now','+1 day'))`);

  console.log(`\nAlvo: ${BASE}\n--- Recálculo de preço no servidor (anti-fraude) ---\n`);

  // 1) SUL: preço adulterado (1) → servidor repõe 120; total = 2×120 = 240
  {
    const { status, j } = await post("/api/loja/pedido", { itens: [{ cod: "8019C", medida: "55X35", corNome: "AZUL", qtd: 2, preco: 1 }], idem: "tPRECO-sul" }, "tok-sul-preco");
    const okResp = status === 201 && j.ok === true && Math.abs(Number(j.total) - 2 * PRECO_SUL) < 0.001;
    check("SUL: preço adulterado é IGNORADO; total usa o preço do servidor (240)", okResp, "status=" + status + " total=" + j.total + " erro=" + (j.erro || "-"));
    const vu = (sql(`SELECT valor_unit FROM pedido_itens WHERE pedido_id=(SELECT id FROM pedidos WHERE idem='tPRECO-sul') LIMIT 1`)[0] || {}).valor_unit;
    check("SUL: valor_unit gravado = 120 (não o 1 do cliente)", Math.abs(Number(vu) - PRECO_SUL) < 0.001, "valor_unit=" + vu);
  }

  // 2) NORTE: mesmo produto, preço adulterado → servidor repõe 132 (markup 10%); total 1×132
  {
    const { status, j } = await post("/api/loja/pedido", { itens: [{ cod: "8019C", medida: "55 × 35", corNome: "AZUL", qtd: 1, preco: 1 }], idem: "tPRECO-norte" }, "tok-norte-preco");
    const okResp = status === 201 && j.ok === true && Math.abs(Number(j.total) - PRECO_NORTE) < 0.001;
    check("NORTE: total usa o preço do servidor com markup (132) e tolera medida '55 × 35'", okResp, "status=" + status + " total=" + j.total + " erro=" + (j.erro || "-"));
  }

  // 3) FALLBACK: kit (fora do catálogo) mantém o preço do cliente, sem quebrar o checkout
  {
    const { status, j } = await post("/api/loja/pedido", { itens: [{ cod: "KT9999", medida: "UN", corNome: "AZUL", qtd: 1, preco: 50 }], idem: "tPRECO-kit" }, "tok-sul-preco");
    const okResp = status === 201 && j.ok === true && Math.abs(Number(j.total) - 50) < 0.001;
    check("FALLBACK: item fora do catálogo (kit) mantém o preço do cliente (50)", okResp, "status=" + status + " total=" + j.total + " erro=" + (j.erro || "-"));
  }

  // 4) Sem sessão → 401 (o /pedido já exige sessão; garante que o teste não é falso-positivo)
  {
    const { status } = await post("/api/loja/pedido", { itens: [{ cod: "8019C", medida: "55X35", corNome: "AZUL", qtd: 1, preco: 1 }], idem: "tPRECO-nosess" }, null);
    check("Sem sessão: /pedido recusa (401)", status === 401, "status=" + status);
  }

  const f = casos.filter((c) => !c.ok);
  console.log(`\n=== ${casos.length - f.length}/${casos.length} passaram ===`);
  if (f.length) { console.log("FALHAS:\n" + f.map((c) => " - " + c.n).join("\n")); process.exit(1); }
  console.log("Recálculo de preço no servidor OK. ✅"); process.exit(0);
}
main().catch((e) => { console.error("erro no teste:", e); process.exit(2); });
