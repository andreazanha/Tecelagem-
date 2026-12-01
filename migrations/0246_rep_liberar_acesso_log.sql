-- Registro de quem (representante) liberou o acesso de qual cliente (senha gerada pelo portal do representante).
CREATE TABLE IF NOT EXISTS loja_acesso_log (
  id          TEXT PRIMARY KEY,
  cliente_id  TEXT NOT NULL,
  rep_id      TEXT NOT NULL,
  quando      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_loja_acesso_log_rep ON loja_acesso_log (rep_id, quando);
