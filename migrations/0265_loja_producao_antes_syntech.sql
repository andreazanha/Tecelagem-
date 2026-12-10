-- PRODUÇÃO ANTES DO SYNTECH: o pedido do catálogo aprovado vai para a produção com um número próprio (C1001, C1002…) e só é
-- enviado ao Syntech quando a conferência de peças termina na Expedição.
ALTER TABLE pedidos ADD COLUMN producao_numero TEXT;
ALTER TABLE pedidos ADD COLUMN producao_aprovada_em TEXT;
CREATE INDEX IF NOT EXISTS idx_pedidos_producao_numero ON pedidos (producao_numero);
