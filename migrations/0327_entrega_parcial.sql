-- Entrega parcial na Expedição (pedido do André, 16/12/2026). Mesmo desenho da etapa 7 da produção parcial (PR 478):
-- só tabelas novas; nada existente muda. Cada entrega segue sozinha Fiscal → Transporte; o pedido continua com o restante.
CREATE TABLE IF NOT EXISTS entrega_parcial (
  id              TEXT PRIMARY KEY,
  pedido_id       TEXT NOT NULL,
  seq             INTEGER NOT NULL,
  pecas           INTEGER NOT NULL,
  volumes         TEXT,
  motivo          TEXT,
  autorizado_id   TEXT,
  autorizado_por  TEXT,
  fase            TEXT NOT NULL DEFAULT 'fiscal',
  status          TEXT NOT NULL DEFAULT 'aguardando',
  nf_numero       TEXT,
  frete           TEXT,
  transportadora  TEXT,
  entrou_em       TEXT NOT NULL DEFAULT (datetime('now')),
  cancelada_em    TEXT,
  criado_em       TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (pedido_id, seq)
);
-- código único da peça é a chave: uma peça NUNCA sai em duas entregas
CREATE TABLE IF NOT EXISTS entrega_parcial_peca (
  codigo      TEXT PRIMARY KEY,
  entrega_id  TEXT NOT NULL,
  pedido_id   TEXT NOT NULL,
  chave       TEXT
);
CREATE INDEX IF NOT EXISTS idx_entrega_parcial_peca_pedido ON entrega_parcial_peca(pedido_id);
