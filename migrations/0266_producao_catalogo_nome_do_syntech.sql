-- Pedidos do catálogo já aprovados para a produção (C1001…) passam a usar o nome do CÓDIGO no Syntech, como os demais pedidos:
-- o nome do cartão do catálogo ("GRID - Quenia") fazia a ficha da tecelagem sair sem o tipo da peça.
UPDATE pedido_itens
   SET produto = (SELECT e.nome FROM erp_produtos e WHERE e.ref = pedido_itens.ref AND TRIM(COALESCE(e.nome,'')) <> '' LIMIT 1)
 WHERE pedido_id IN (SELECT id FROM pedidos WHERE COALESCE(erp_integracao,0) = 1 AND numero_erp GLOB 'C[0-9]*')
   AND EXISTS (SELECT 1 FROM erp_produtos e WHERE e.ref = pedido_itens.ref AND TRIM(COALESCE(e.nome,'')) <> '');
