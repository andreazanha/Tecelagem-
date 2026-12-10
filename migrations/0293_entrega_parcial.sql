-- Produção parcial (etapa 7): entregas parciais autorizadas na Expedição. Só tabelas novas; nada existente muda.
CREATE TABLE IF NOT EXISTS entrega_parcial (
  id              TEXT PRIMARY KEY,
  pedido_id       TEXT NOT NULL,
  seq             INTEGER NOT NULL,
  pecas           INTEGER NOT NULL,
  volumes         TEXT,
  motivo          TEXT,
  autorizado_id   TEXT,
  autorizado_por  TEXT,
  -- cada entrega segue sozinha: Fiscal (NF própria) → Transporte
  fase            TEXT NOT NULL DEFAULT 'fiscal',
  status          TEXT NOT NULL DEFAULT 'aguardando',
  nf_numero       TEXT,
  frete           TEXT,
  transportadora  TEXT,
  entrou_em       TEXT NOT NULL DEFAULT (datetime('now')),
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
