// Teste local de ESTOQUE FICTÍCIO: disponibilidade, reserva, venda acima do saldo, cancelamento e devolução do saldo.
const base = "http://localhost:8794";
const cli = { A: ["tst-cliA", "11222333000181"], B: ["tst-cliB", "44555666000199"] };
const H = (t) => ({ "content-type": "application/json", "x-loja-sessao": t });
const saldo = async (t, ref = "PE1088-C", tam = "UN", cor = "areia") => { const j = await (await fetch(base + "/api/loja/disponibilidade", { headers: H(t) })).json(); return j.itens?.[ref]?.[tam]?.[cor]; };
async function pedir(quem, qtd, acao = "enviar", cod = "PE1088-C", medida = "50x50", corNome = "AREIA", preco = 58) {
  const r = await fetch(base + "/api/loja/pedido", { method: "POST", headers: H(cli[quem][0]), body: JSON.stringify({ acao, itens: [{ cod, medida, corNome, qtd, preco, nome: cod }] }) });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, id: j.pedido_id, msg: j.erro || j.msg || "" };
}
const p = (...a) => console.log(...a);
p("Saldo inicial (PE1088-C 50x50 AREIA):", await saldo(cli.A[0]));
const a1 = await pedir("A", 3); p("1. Alfa pede 3 (enviar):", a1.status, a1.msg.slice(0, 60)); p("   saldo visível agora:", await saldo(cli.B[0]));
const b1 = await pedir("B", 3); p("2. Beta pede 3 (só restam 2):", b1.status, b1.msg.slice(0, 90)); p("   saldo:", await saldo(cli.B[0]));
const b2 = await pedir("B", 2); p("3. Beta pede 2:", b2.status, b2.msg.slice(0, 60)); p("   saldo:", await saldo(cli.A[0]));
const a2 = await pedir("A", 1, "espera"); p("4. Alfa pede mais 1 em ESPERA (sem saldo):", a2.status, a2.msg.slice(0, 90));
const c1 = await fetch(base + `/api/loja/meus-pedidos/${a1.id}/cancelar`, { method: "POST", headers: H(cli.A[0]) }); p("5. Alfa cancela o pedido de 3:", c1.status); p("   saldo devolvido:", await saldo(cli.A[0]));
const a3 = await pedir("A", 3, "espera"); p("6. Alfa pede 3 em espera (carrinho reserva):", a3.status, a3.msg.slice(0, 60)); p("   saldo:", await saldo(cli.B[0]));
const c2 = await fetch(base + `/api/loja/meus-pedidos/${a3.id}/cancelar`, { method: "POST", headers: H(cli.A[0]) }); p("7. Alfa cancela a espera:", c2.status); p("   saldo:", await saldo(cli.A[0]));
const c3 = await fetch(base + `/api/loja/meus-pedidos/${b2.id}/cancelar`, { method: "POST", headers: H(cli.B[0]) }); p("8. Beta cancela o dele:", c3.status); p("   saldo final (esperado 5):", await saldo(cli.A[0]));
const k = await pedir("A", 5, "enviar", "KT1076-C", "50x50", "BROW", 60); p("9. KT1076-C pede 5 (saldo 4):", k.status, k.msg.slice(0, 80));
const sob = await pedir("A", 40, "enviar", "1012C", "50x50", "BROW", 60); p("10. Item SOB ENCOMENDA (1012C) qtd 40, sem estoque cadastrado:", sob.status, sob.msg.slice(0, 60));
