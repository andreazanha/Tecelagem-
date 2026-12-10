-- Exclusão LOCAL de pedido vindo do Syntech (tela Pedidos Syntech). O registro NÃO é apagado: fica como
-- "excluido" (marca) para a porta de entrada (/pedido, idempotente por numero_erp) nunca recriá-lo
-- quando a ponte reenviar. Nada é alterado dentro do Syntech.
ALTER TABLE pedidos ADD COLUMN excluido_em TEXT;
ALTER TABLE pedidos ADD COLUMN excluido_por TEXT;
