-- Reposição: carimbo de quando o Pedido de Compra foi RECEBIDO no Syntech (entrada confirmada).
-- A ponte lê o Syntech (só leitura) e, quando a quantidade entregue bate com a pedida, marca
-- o lote como 'entrada_confirmada' e grava a data aqui.
ALTER TABLE reposicao_lancamentos ADD COLUMN recebido_em TEXT;
