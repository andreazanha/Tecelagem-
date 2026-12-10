-- PRODUÇÃO PARCIAL — ETAPA 4: envios do Corte para a Costura por COSTUREIRA (só ACRÉSCIMO; nada existente é alterado).
-- Cada envio = 1 lote = 1 romaneio (romaneios_costura, com id próprio "<pedido>~R<hash>"; os romaneios existentes não são tocados).
-- Só é usado por pedidos que já estão no livro de saldos (chave "parcial_v2"); com a chave desligada nada aqui é lido nem gravado.
CREATE TABLE IF NOT EXISTS costura_lote (
  id            TEXT PRIMARY KEY,                 -- identificador único do envio (idempotência: clique repetido não cria outro)
  pedido_id     TEXT NOT NULL,
  parte         TEXT NOT NULL,
  costureira    TEXT NOT NULL,
  romaneio_id   TEXT NOT NULL UNIQUE,             -- id em romaneios_costura (um romaneio por envio; nunca duplica)
  total_pecas   INTEGER NOT NULL CHECK (total_pecas > 0),
  rom_json      TEXT,                             -- contagens do romaneio (para regerar o PDF igual)
  status        TEXT NOT NULL DEFAULT 'na_costura',   -- na_costura | devolvido (Etapa 5)
  criado_por    TEXT,
  criado_em     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_costura_lote_pedido ON costura_lote(pedido_id, parte);

CREATE TABLE IF NOT EXISTS costura_lote_linha (
  lote_id       TEXT NOT NULL,
  chave         TEXT NOT NULL,                    -- a mesma chave de linha do livro de saldos
  qtd           INTEGER NOT NULL CHECK (qtd > 0),
  qtd_devolvida INTEGER NOT NULL DEFAULT 0 CHECK (qtd_devolvida >= 0 AND qtd_devolvida <= qtd),
  PRIMARY KEY (lote_id, chave)
);
