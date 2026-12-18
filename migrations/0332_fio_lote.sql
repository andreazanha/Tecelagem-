-- Lotes de fio (Fase 7 da ficha técnica): registro de cada entrada, com código interno LF-ano-número.
-- É só RASTREABILIDADE: não altera cores.saldo nem o estoque, e não liga ainda ao consumo da produção.
CREATE TABLE IF NOT EXISTS fio_lote (
  id TEXT PRIMARY KEY,
  codigo TEXT NOT NULL UNIQUE,
  ano INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  cor TEXT NOT NULL,
  tipo_fio_id TEXT,
  fio_nome TEXT,
  composicao TEXT,
  fornecedor TEXT,
  nota_fiscal TEXT,
  lote_fornecedor TEXT,
  quantidade_kg REAL,
  data_entrada TEXT,
  obs TEXT,
  situacao TEXT NOT NULL DEFAULT 'ativo',
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  criado_por TEXT,
  UNIQUE (ano, seq)
);
CREATE INDEX IF NOT EXISTS idx_fio_lote_cor ON fio_lote (cor);
