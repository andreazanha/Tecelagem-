// Rotina que preenche o código individual das peças já existentes (sem banco de verdade).
import { planejar, gerarSql, ensaiar, medida } from "./preencher-codigos-pecas.mjs";

let n = 0, falhas = 0;
const ok = (c, m) => { n++; if (!c) falhas++; console.log((c ? "OK    - " : "FALHA - ") + m); };

const peca = (codigo, seq, tipo, tamanho, extra = {}) => ({ codigo, pedido_id: "p1", seq, produto: "Kit Teste", ref: "KA1-1", cor: "AREIA", tamanho, tipo, nivel: "peca", grupo: 1, bipado_em: null, separado_em: null, ...extra });
const prod = (ref, nome, tamanhos, cores = [{ nome: "AREIA" }]) => ({ ref, nome, cores: JSON.stringify(cores), tamanhos: JSON.stringify(tamanhos), inativo: 0 });
const base = () => ({
  pedidos: [{ id: "p1", numero_erp: "C1", excluido_em: null, cancelado_em: null }], expedicao: [],
  receita: [{ kit: "KA1-1", comp: "KT1-A", quantidade: 2, tamanho: "7K" }, { kit: "KA1-1", comp: "KT1-P", quantidade: 1, tamanho: "2K" }],
  produtos: [prod("KT1-P", "NOME QUALQUER", [{ tamanho: "2K", medida: "70X250" }]), prod("KT1-A", "OUTRO NOME", [{ tamanho: "7K", medida: "55X35" }])],
  pecas: [peca("C1-001", 1, "Peseira", "70×250", { bipado_em: "2026-01-01" }), peca("C1-002", 2, "Almofada", "55×35"), peca("C1-003", 3, "Almofada", "55×35")],
});

ok(medida("90×2,00") === medida("90X200"), "mesma medida escrita de dois jeitos");
let l = planejar(base());
ok(l.map((x) => x.codigo).join() === "KT1-P,KT1-A,KT1-A", "código vem da composição, não do nome");
ok(l.every((x) => x.situacao === "Pode preencher"), "cor e medida conferidas");
const sql = gerarSql(l), e = ensaiar(base().pecas, sql);
ok(sql.quantas === 3 && e.ok, "aplica 3, não mexe no resto e reverte igual");
ok(e.aplicado.preenchidas === 3 && e.revertido.preenchidas === 0, "reversão limpa só o que foi preenchido");

let d = base(); d.produtos[0] = prod("KT1-P", "X", [{ tamanho: "2K", medida: "70X250" }], [{ nome: "PRATA" }]);
ok(planejar(d)[0].conferir.includes("Cor não cadastrada"), "cor fora do cadastro não é preenchida");
d = base(); d.pecas[0].tamanho = "90×200";
ok(planejar(d)[0].conferir.includes("Medida do pedido diferente"), "medida diferente não é preenchida");
ok(gerarSql(planejar(d)).quantas === 2, "linha em dúvida fica fora do aplicar");
d = base(); d.receita = [];
ok(planejar(d).every((x) => !x.codigo && x.situacao === "Conferir"), "sem composição: nunca deduz");
d = base(); d.pecas[0].componente_ref = "KT9-P";
ok(planejar(d).every((x) => x.barras !== "C1-001"), "peça que já tem código não é regravada");
d = base(); d.pedidos[0].cancelado_em = "2026-01-01";
ok(planejar(d).length === 0, "pedido cancelado fica fora");

d = base(); d.pedidos[0].erp_status = 30;
ok(planejar(d).length === 0, "pedido faturado fica fora");
d = base(); d.pedidos.push({ id: "loja", erp_sync_status: "faturado", producao_numero: "C1" });
ok(planejar(d).length === 0, "pedido cujo original da loja foi faturado fica fora");
d = base(); d.expedicao = [{ pedido_id: "p1", fase: "transporte" }];
ok(planejar(d).length === 0, "pedido no Transporte fica fora");

console.log(`\n${n - falhas}/${n} verificações passaram`);
if (falhas) process.exit(1);
