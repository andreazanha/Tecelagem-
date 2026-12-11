-- Código do cliente no Syntech (COD_CLI) guardado no pedido: é o elo confiável pra achar a razão social
-- do cadastro do cliente (nunca por semelhança de nome). Só ADICIONA a coluna; não altera valor, item, data nem etapa.
ALTER TABLE pedidos ADD COLUMN cliente_codigo TEXT;
-- Pedidos que já têm vínculo seguro (id do cliente) herdam o código do cadastro.
UPDATE pedidos SET cliente_codigo = (SELECT c.codigo_erp FROM clientes c WHERE c.id = pedidos.cliente_id AND COALESCE(c.codigo_erp,'') <> '')
 WHERE COALESCE(cliente_codigo,'') = '' AND COALESCE(cliente_id,'') <> '';
CREATE INDEX IF NOT EXISTS idx_pedidos_cliente_codigo ON pedidos(cliente_codigo);
CREATE INDEX IF NOT EXISTS idx_clientes_codigo_erp ON clientes(codigo_erp);
