// O QUE CONTA COMO VENDA — regra única de todos os relatórios (Comercial, Relatório de vendas, relatório do representante).
// Fora: excluído, reposição, carrinho/rascunho, cancelado (aqui ou no Syntech), teste do simulador e a CÓPIA que vai para a
// conferência/produção de um pedido do catálogo (a venda é contada uma vez só, no pedido original).
const copiaDoCatalogo = (num: string) => `EXISTS (SELECT 1 FROM pedidos lj WHERE lj.canal='loja_b2b' AND lj.producao_numero = ${num})`;

/** Condição sobre o pedido (alias padrão "p"). */
export const pedidoEhVenda = (p = "p") =>
  `COALESCE(${p}.status,'') <> 'excluido' AND COALESCE(${p}.reposicao,0) = 0` +
  ` AND COALESCE(${p}.erp_sync_status,'') NOT IN ('rascunho','cancelado')` +
  ` AND COALESCE(${p}.erp_canc,'') <> 'S' AND COALESCE(${p}.erp_status,0) <> 5` +
  ` AND COALESCE(${p}.idem,'') NOT LIKE 'sim:%'` +
  ` AND NOT (COALESCE(${p}.erp_integracao,0) = 1 AND ${copiaDoCatalogo(`${p}.numero_erp`)})`;

/** Condição sobre o item: numa produção consolidada, a linha que veio de um pedido do catálogo já foi contada no original. */
export const itemEhVenda = (p = "p", i = "i") =>
  `NOT (COALESCE(${p}.erp_integracao,0) = 1 AND ${i}.origem IS NOT NULL AND ${copiaDoCatalogo(`${i}.origem`)})`;
