-- TROCAR ITEM de pedido do catálogo já impresso/em separação (antes de ir ao Syntech).
-- Uma linha por troca: item antigo, item novo, quem, quando, motivo e o que foi desfeito/reservado.
CREATE TABLE IF NOT EXISTS pedido_troca_item (
  id                  TEXT PRIMARY KEY,
  chave               TEXT UNIQUE,              -- trava de duplo clique / reenvio (mesma chave = mesma troca)
  pedido_id           TEXT NOT NULL,            -- pedido de produção (C…) onde a troca foi feita
  loja_id             TEXT,                     -- pedido original do catálogo (reserva e envio ao Syntech)
  numero              TEXT,
  criado_em           TEXT NOT NULL DEFAULT (datetime('now')),
  usuario_id          TEXT,
  usuario_nome        TEXT,
  motivo              TEXT NOT NULL,
  item_antigo         TEXT,                     -- JSON
  item_novo           TEXT,                     -- JSON
  valor_antes         REAL,
  valor_depois        REAL,
  pecas_anuladas      TEXT,                     -- JSON: códigos de etiqueta anulados (com estado de separação/bipagem)
  pecas_novas         TEXT,                     -- JSON: códigos novos a imprimir
  etiquetas_devolvidas TEXT,                    -- JSON: etiquetas BT que voltaram ao estoque
  reserva             TEXT                      -- JSON: reserva antes/depois
);
CREATE INDEX IF NOT EXISTS idx_troca_item_pedido ON pedido_troca_item(pedido_id);

-- Códigos de peça anulados por uma troca: o número NUNCA é reaproveitado e a etiqueta impressa fica inválida.
CREATE TABLE IF NOT EXISTS peca_codigo_anulado (
  codigo       TEXT PRIMARY KEY,
  pedido_id    TEXT NOT NULL,
  troca_id     TEXT,
  produto      TEXT,
  ref          TEXT,
  cor          TEXT,
  tamanho      TEXT,
  tipo         TEXT,
  etiqueta     INTEGER,
  separado_em  TEXT,
  anulado_em   TEXT NOT NULL DEFAULT (datetime('now')),
  anulado_por  TEXT
);
CREATE INDEX IF NOT EXISTS idx_peca_anulado_pedido ON peca_codigo_anulado(pedido_id);
