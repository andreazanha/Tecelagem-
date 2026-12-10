-- Quais peças cada romaneio de costura levou para fora do Corte (correção C1014, dez/2026).
-- "lote" é o número do envio dentro do pedido: a chave primária impede que dois envios simultâneos
-- (clique duplo, duas pessoas) movimentem as mesmas peças.
CREATE TABLE IF NOT EXISTS romaneio_linhas (
  pedido_id TEXT NOT NULL,
  lote INTEGER NOT NULL,
  parte TEXT NOT NULL,
  chave TEXT NOT NULL,
  qtd INTEGER NOT NULL,
  romaneio_id TEXT NOT NULL,
  por TEXT,
  legado INTEGER NOT NULL DEFAULT 0, -- 1 = enviada sob um romaneio emitido antes desta tabela existir
  em TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (pedido_id, lote, parte, chave)
);
