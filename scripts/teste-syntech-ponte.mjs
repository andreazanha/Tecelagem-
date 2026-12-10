// Testa a ponte SEM Syntech: executa as funções reais de bridge/sync.js com um banco de mentira.
//   node scripts/teste-syntech-ponte.mjs
import fs from "node:fs";
const src = fs.readFileSync(new URL("../bridge/sync.js", import.meta.url), "utf8").split("\r\n").join("\n");
const pega = (ini) => { const i = src.indexOf(ini); if (i < 0) throw new Error("não achei " + ini); return src.slice(i, src.indexOf("\n}\n", i) + 3); };
const linha = (ini) => { const i = src.indexOf(ini); return src.slice(i, src.indexOf("\n", i) + 1); };
const codigo = [pega("function observacaoDoPedido"), linha("function marcaDoPedido"), linha("const soLetras"), pega("function compararPedido"), pega("async function gravarUmPedido"), linha("function dataUSA")].join("\n");

let gravado = null;
const PRAZOS = { 1: "À VISTA", 8: "30-60-90", 19: "30-60-90-120" };
const query = async (_db, sql, p = []) => {
  if (sql.includes("APP_CLIENTES_SEARCH")) return [{ CODIGO: 77, COD_PRAZO: 3 }];
  if (sql.includes("FROM PRAZO")) return PRAZOS[p[0]] ? [{ CODIGO: Number(p[0]) }] : [];
  return [];
};
const transacao = async () => ({});
const trQuery = async (_t, sql, p) => { if (sql.includes("app_pedido_insert_v2")) { gravado = p; return [{ NUMERO: 500 }]; } return []; };
const nada = async () => {};
const api = new Function("query", "transacao", "trQuery", "trCommit", "trRollback", "formatarDoc", codigo + "\nreturn { gravarUmPedido, compararPedido };")(query, transacao, trQuery, nada, nada, (d) => d);

let falhas = 0;
const confere = (nome, ok, extra = "") => { if (!ok) falhas++; console.log((ok ? "ok   " : "ERRO ") + nome + (extra ? " — " + extra : "")); };
const base = { id: "x", cnpj: "123", cod_guia: "5", itens: [{ ref: "1012", erp_tamanho: "U", qtd: 2, valor_unit: 50, cod_cor: 4 }] };
const envia = async (extra) => { gravado = null; try { await api.gravarUmPedido({}, { ...base, ...extra }); return { p: gravado }; } catch (e) { return { erro: e.message, p: gravado }; } };

let r = await envia({ cod_prazo: "8", forma_desc: "30-60-90" });
confere("condição escolhida vence a do cadastro do cliente (3)", r.p?.[5] === "8", "enviado " + r.p?.[5]);
r = await envia({ cod_prazo: "1", forma_desc: "À VISTA" });
confere("à vista escolhida chega como à vista", r.p?.[5] === "1");
r = await envia({ cod_prazo: "99", forma_desc: "Cartão 3x" });
confere("código inexistente no Syntech NÃO envia", !!r.erro && !r.p, r.erro);
r = await envia({ forma_desc: "Cartão de crédito 3x" });
confere("condição só escrita, sem código, NÃO envia", !!r.erro && !r.p, r.erro);
r = await envia({});
confere("sem escolha: mantém a do cadastro do cliente, como antes", r.p?.[5] === "3");
r = await envia({ reposicao: 1 });
confere("reposição continua prazo 9 e forma 5", r.p?.[5] === "9" && r.p?.[12] === "5");
r = await envia({ cod_prazo: "1", data_entrega: "2027-01-15", observacao: "Entregar à tarde 📦" });
confere("data de entrega escolhida", r.p?.[2] === "01/15/2027", r.p?.[2]);
confere("observação vai junto (sem emoji)", r.p?.[4] === "Pedido Loja B2B (site) - Entregar à tarde #x", r.p?.[4]);
confere("representante, valor e frete inalterados", r.p?.[7] === "5" && r.p?.[1] === "100.00" && r.p?.[8] === "1");
r = await envia({ cod_prazo: "1", observacao: "a".repeat(900) });
confere("observação respeita o limite de 500", r.p?.[4].length === 500);

const cat = { cod_prazo: "8", forma_desc: "30-60-90", data_entrega: "2027-01-15", observacao: "Entregar à tarde", pecas: 2, valor: 100, cod_cli: "77" };
const erp = { cod_prazo: 8, data_entrega: "2027-01-15", obs: "Pedido Loja B2B (site) - Entregar a tarde", pecas: 2, valor: 100, cod_cli: 77 };
confere("conferência: pedido igual não acusa nada", api.compararPedido(cat, erp).length === 0);
const d = api.compararPedido(cat, { ...erp, cod_prazo: 3, prazo_desc: "30", obs: "Pedido Loja B2B (site)", data_entrega: "2026-12-09" });
confere("conferência: acusa condição, data e observação", d.length === 3, d.map((x) => x.campo).join(", "));
console.log(falhas ? falhas + " FALHA(S)" : "TUDO CERTO"); process.exit(falhas ? 1 : 0);
