-- DEVOLUÇÃO DE PEDIDO AO REPRESENTANTE (o PCP devolve para acrescentar/trocar peças antes de ir ao Syntech).
-- Uma linha por devolução: fica o registro de quem, quando, por quê e o que mudou. Aberta = encerrada_em NULL.
CREATE TABLE IF NOT EXISTS loja_pedido_devolucao (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pedido_id TEXT NOT NULL,
  motivo TEXT NOT NULL,
  por TEXT,
  em TEXT NOT NULL DEFAULT (datetime('now')),
  total_antes REAL,
  pecas_antes INTEGER,
  encerrada_em TEXT,
  como TEXT,               -- reenviado · desfeita · cancelado
  total_depois REAL,
  pecas_depois INTEGER
);
CREATE INDEX IF NOT EXISTS idx_devolucao_pedido ON loja_pedido_devolucao (pedido_id, encerrada_em);
