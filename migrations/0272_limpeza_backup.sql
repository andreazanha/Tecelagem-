-- Cópia de segurança do que a "Limpeza de testes" apaga (uma linha por registro, em texto JSON).
CREATE TABLE IF NOT EXISTS limpeza_backup (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lote TEXT NOT NULL,
  em TEXT NOT NULL DEFAULT (datetime('now')),
  por TEXT,
  tabela TEXT NOT NULL,
  dados TEXT NOT NULL
);
