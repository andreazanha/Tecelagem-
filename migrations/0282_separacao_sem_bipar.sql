-- Período de implantação: separação liberada SEM bipar (auditoria: quem, quando, qual pedido, quantas peças).
CREATE TABLE IF NOT EXISTS separacao_sem_bipar (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pedido_id TEXT NOT NULL,
  numero TEXT,
  usuario TEXT,
  pecas INTEGER NOT NULL DEFAULT 0,
  codigos TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sep_sem_bipar_pedido ON separacao_sem_bipar (pedido_id);
