import { readFileSync } from "node:fs";
const S = JSON.parse(readFileSync("C:/Users/Usuario/Downloads/bigtricot-teste/sessoes.json", "utf8"));
const BASE = "https://rolagem-de-fase-staging.andre-sellmac.workers.dev";
let f = 0;
for (const [n, m, u, c] of [["iniciar produção","POST","/api/producao/homolog-fab/parte-unica",{status:"fazendo"}],["alterar pedido","PUT","/api/pedidos/homolog-fab",{cliente_nome:"x",itens:[]}],["excluir pedido","DELETE","/api/pedidos/homolog-fab"],["voltar etapa","POST","/api/voltar",{}],["conferir devolução","POST","/api/estoque-pedido/pendencias/x/conferir",{resultado:"ok"}],["bipar separação","POST","/api/pedidos/homolog-est2/conferencia-bipar",{codigo:"x"}],["fase da expedição","POST","/api/expedicao/homolog-est2",{fase:"fiscal"}],["perda definitiva","POST","/api/retrabalho/perda-setor",{}],["entrega parcial","POST","/api/expedicao/homolog-fab/parcial",{motivo:"x"}],["ligar/desligar modelo","POST","/api/saldos/chave",{ativo:false}]]) {
  const r = await fetch(BASE + u, { method: m, headers: { authorization: "Bearer " + S["homolog-limitado"], "content-type": "application/json" }, body: c ? JSON.stringify(c) : undefined });
  const okk = r.status === 403; if (!okk) f++; console.log((okk ? "OK   " : "FALHA") + " - " + n + " → " + r.status);
}
console.log(f ? f + " FALHA(S)" : "TUDO OK");
