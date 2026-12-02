-- Pedidos EXCLUÍDOS na tela Pedidos Syntech (status 'excluido') voltaram sozinhos para a Tecelagem/Aprovação:
-- a rotina que cria os cards de produção não ignorava esse status. Corrigido no código; aqui limpamos SÓ os cards
-- que essa falha criou: intocados (aguardando, sem operador, sem início, sem fim). Nada com trabalho feito é apagado.
DELETE FROM producao
 WHERE pedido_id IN (SELECT id FROM pedidos WHERE status = 'excluido')
   AND status = 'aguardando'
   AND operador IS NULL AND iniciado_em IS NULL AND finalizado_em IS NULL;
