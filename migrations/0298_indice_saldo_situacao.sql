-- Índice para as consultas por situação (retrabalho). Só acrescenta.
CREATE INDEX IF NOT EXISTS idx_saldo_situacao ON saldo_producao (situacao, pedido_id, parte);
