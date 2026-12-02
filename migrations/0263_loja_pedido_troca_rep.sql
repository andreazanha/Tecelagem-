-- Registro de quem passou um pedido do catálogo para outro representante (só no nosso sistema; nada muda no Syntech).
CREATE TABLE IF NOT EXISTS loja_pedido_rep_troca (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pedido_id TEXT NOT NULL,
  de TEXT,
  para TEXT NOT NULL,
  usuario TEXT,
  quando TEXT NOT NULL DEFAULT (datetime('now'))
);
