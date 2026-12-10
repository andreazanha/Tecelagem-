// Regressão do CARRINHO e das RESERVAS de estoque (roda sem servidor: node test/carrinho-reservas.mjs).
// Usa o SQLite embutido do Node com o MESMO filtro de reserva ativa que está em src/loja-estoque.ts
// (extraído do arquivo, não copiado) e confere regras que já quebraram em produção:
//  1. reserva do PRÓPRIO carrinho nunca conta contra ele mesmo;
//  2. dois rascunhos do mesmo carrinho se bloqueiam (por isso a loja só pode manter UM);
//  3. rascunho vencido / pedido cancelado não seguram peça; pedido enviado segura;
//  4. cor com acento (ROMÊNIA): lower() do SQLite NÃO baixa o Ê, o JS baixa — chaves precisam usar o mesmo lado;
//  5. a loja salva o carrinho em FILA e retoma o rascunho do cliente (guardas no código da loja).
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
const lerLf = (p) => readFileSync(p, "utf8").split(String.fromCharCode(13)).join("");

const casos = [];
const check = (n, ok, d = "") => { casos.push({ n, ok }); console.log(`${ok ? "✅ PASSOU" : "❌ FALHOU"} — ${n}${d ? " · " + d : ""}`); };

const est = lerLf("src/loja-estoque.ts");
const m = est.match(/export const FILTRO_RESERVA_ATIVA =\s*([\s\S]*?);\n/);
if (!m) { console.log("❌ não achei FILTRO_RESERVA_ATIVA"); process.exit(1); }
const FILTRO = eval(m[1]); // só literais de texto concatenados

const db = new DatabaseSync(":memory:");
db.exec(`
CREATE TABLE pedidos (id TEXT PRIMARY KEY, erp_sync_status TEXT, reserva_expira_em TEXT);
CREATE TABLE erp_reserva (id TEXT PRIMARY KEY, pedido_id TEXT, ref TEXT, cor TEXT, tamanho TEXT, qtd REAL);
CREATE TABLE erp_estoque (ref TEXT, cor TEXT, tamanho TEXT, saldo REAL);
CREATE TABLE loja_pedido_devolucao (id INTEGER PRIMARY KEY, pedido_id TEXT, encerrada_em TEXT);
`);
const mais = (h) => new Date(Date.now() + h * 3600e3).toISOString().replace("T", " ").slice(0, 19);
const ped = (id, st, exp) => db.prepare("INSERT INTO pedidos VALUES (?,?,?)").run(id, st, exp ?? null);
const res = (id, pid, ref, cor, tam, q) => db.prepare("INSERT INTO erp_reserva VALUES (?,?,?,?,?,?)").run(id, pid, ref, cor, tam, q);
db.prepare("INSERT INTO erp_estoque VALUES (?,?,?,?)").run("KT1076-P", "ROMÊNIA", "3K", 1);

// quanto OUTROS pedidos ativos seguram da peça (mesma conta da trava atômica)
const outros = (pid, ref, cor, tam) => db.prepare(
  `SELECT COALESCE(SUM(rv.qtd),0) q FROM erp_reserva rv JOIN pedidos p ON p.id=rv.pedido_id
    WHERE lower(rv.ref)=lower(?) AND lower(COALESCE(rv.cor,''))=lower(?) AND COALESCE(rv.tamanho,'')=? AND rv.pedido_id<>? AND ${FILTRO}`
).get(ref, cor, tam, pid).q;
const livreParaCarrinho = (pid) => 1 - outros(pid, "KT1076-P", "ROMÊNIA", "3K");

// 1) o próprio carrinho não se desconta
ped("A", "rascunho", mais(5)); res("r1", "A", "KT1076-P", "ROMÊNIA", "3K", 1);
check("A última unidade já reservada pelo MEU carrinho continua válida para ele (não se desconta duas vezes)", livreParaCarrinho("A") === 1);
// ...mas para OUTRO carrinho a peça está tomada
ped("B", "rascunho", mais(5));
check("Outro carrinho enxerga a última unidade como indisponível", livreParaCarrinho("B") === 0);

// 2) o bug dos duplicados: dois rascunhos do mesmo carrinho se bloqueiam
check("Dois rascunhos do MESMO carrinho se bloqueiam entre si (por isso só pode existir um)", livreParaCarrinho("B") === 0 && livreParaCarrinho("A") === 1);

// 3) vencido / cancelado / enviado
db.exec("DELETE FROM erp_reserva; DELETE FROM pedidos;");
ped("V", "rascunho", mais(-1)); res("rv", "V", "KT1076-P", "ROMÊNIA", "3K", 1);
check("Rascunho VENCIDO não segura a peça", livreParaCarrinho("X") === 1);
db.exec("DELETE FROM erp_reserva; DELETE FROM pedidos;");
ped("C", "cancelado"); res("rc", "C", "KT1076-P", "ROMÊNIA", "3K", 1);
check("Pedido CANCELADO não segura a peça", livreParaCarrinho("X") === 1);
db.exec("DELETE FROM erp_reserva; DELETE FROM pedidos;");
ped("E", "enviado"); res("re", "E", "KT1076-P", "ROMÊNIA", "3K", 1);
check("Pedido ENVIADO à Big segura a peça até liberação", livreParaCarrinho("X") === 0);

// 4) acento
const baixoSql = db.prepare("SELECT lower('ROMÊNIA') v").get().v;
check("lower() do SQLite NÃO baixa o Ê (por isso o JS precisa comparar do mesmo lado)", baixoSql === "romÊnia" && "ROMÊNIA".toLowerCase() === "romênia");
const trechoFaltas = est.match(/function faltasDaReserva[\s\S]*?return faltas;/)?.[0] || "";
check("faltasDaReserva baixa a cor das reservas no JS (corrige o falso 'sem estoque' da Romênia)", /String\(r\.cor\)\.toLowerCase\(\)/.test(trechoFaltas));
const integ = lerLf("src/routes/integracao.ts");
check("Mapas de reserva da disponibilidade/reposição baixam a cor no JS", (integ.match(/resMap\.set\(`\$\{r\.ref\}\|\$\{String\(r\.cor\)\.toLowerCase\(\)\}/g) || []).length >= 3);

// 4b) a VITRINE e a TRAVA usam o mesmo filtro (antes a vitrine tinha uma cópia que ignorava pedido em produção)
const iniCat = integ.indexOf("Desconta as RESERVAS locais");
const trechoCat = integ.slice(iniCat, iniCat + 1800);
check("Vitrine desconta reservas com o MESMO filtro da trava (inclui pedido em produção)", trechoCat.includes("WHERE ${FILTRO_RESERVA_ATIVA}") && !trechoCat.includes("IN ('pendente','erro','enviado')"));

// 5) guardas na loja
const loja = lerLf("site/loja.html");
check("Salvar o carrinho é feito em FILA (um por vez)", /_rsvFila/.test(loja) && /function reservarCarrinhoAgora/.test(loja));
check("Ao abrir cliente com pedido em espera, retoma o MESMO rascunho", /function retomarRascunhoDoCliente/.test(loja) && /retomarRascunhoDoCliente\(cli\);/.test(loja));
check("Aviso de falta de estoque mostra nome do produto (não só o código)", /f\.nome\?titulo\(f\.nome\)/.test(loja));

const falhas = casos.filter((c) => !c.ok);
console.log(`\n${casos.length - falhas.length}/${casos.length} passaram`);
process.exit(falhas.length ? 1 : 0);
