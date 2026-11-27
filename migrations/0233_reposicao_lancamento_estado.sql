-- R2b — estados do lote de lançamento (corrige o encerramento antecipado).
-- aguardando_integracao: lote criado aqui, ainda NÃO foi pro Syntech (não incorporou estoque).
-- aguardando_recebimento: Pedido de Compra já criado no Syntech (R3), esperando a entrada.
-- entrada_confirmada: entrada efetiva confirmada no estoque do Syntech.
-- erro: falha na integração.
ALTER TABLE reposicao_lancamentos ADD COLUMN status TEXT NOT NULL DEFAULT 'aguardando_integracao';
ALTER TABLE reposicao_lancamentos ADD COLUMN erro TEXT;
