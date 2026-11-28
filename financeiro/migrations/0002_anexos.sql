-- Anexos das contas a pagar (boletos, notas, comprovantes). O arquivo em si
-- fica no R2 (binding BUCKET); aqui guardamos só os metadados + a chave do R2.
CREATE TABLE IF NOT EXISTS anexos (
  id         TEXT PRIMARY KEY,
  conta_id   TEXT NOT NULL,
  nome       TEXT NOT NULL,          -- nome original do arquivo
  tipo       TEXT,                   -- content-type (application/pdf, image/jpeg…)
  tamanho    INTEGER NOT NULL DEFAULT 0,
  r2_key     TEXT NOT NULL,          -- caminho do objeto no R2
  criado_em  TEXT NOT NULL DEFAULT (datetime('now')),
  criado_por TEXT
);
CREATE INDEX IF NOT EXISTS idx_anexos_conta ON anexos(conta_id);
