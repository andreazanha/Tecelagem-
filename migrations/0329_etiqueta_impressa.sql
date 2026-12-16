-- Etiqueta de código de barras e de costura: uma impressão só por peça (repetir só com senha do master).
CREATE TABLE IF NOT EXISTS etiqueta_impressa (
  uid TEXT NOT NULL,
  tipo TEXT NOT NULL,
  pedido_id TEXT NOT NULL,
  por TEXT,
  em TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (uid, tipo)
);
CREATE INDEX IF NOT EXISTS idx_etiqueta_impressa_pedido ON etiqueta_impressa (pedido_id);
-- O que já tinha sido impresso antes deste controle (pedidos com etiquetas no Histórico) também fica bloqueado.
INSERT OR IGNORE INTO etiqueta_impressa (uid, tipo, pedido_id, por)
SELECT c.codigo, t.tipo, c.pedido_id, 'antes do controle'
  FROM peca_codigo c JOIN (SELECT 'barras' AS tipo UNION ALL SELECT 'costura') t
 WHERE c.pedido_id IN (SELECT pedido_id FROM pedido_historico WHERE tipo='etiquetas');
-- Peça já bipada com certeza teve a etiqueta de código de barras impressa.
INSERT OR IGNORE INTO etiqueta_impressa (uid, tipo, pedido_id, por)
SELECT codigo, 'barras', pedido_id, 'antes do controle' FROM peca_codigo WHERE bipado_em IS NOT NULL;
