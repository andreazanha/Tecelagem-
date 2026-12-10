-- Cadastro completo do cliente como veio do Syntech (para saber o que foi editado à mão aqui).
CREATE TABLE IF NOT EXISTS cliente_erp (
  cliente_id TEXT PRIMARY KEY,
  codigo TEXT,
  dados TEXT NOT NULL,
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Conferência do pedido gravado no Syntech contra o pedido do catálogo (só leitura lá).
CREATE TABLE IF NOT EXISTS pedido_erp_conferencia (
  pedido_id TEXT PRIMARY KEY,
  numero_erp INTEGER NOT NULL,
  conferido_em TEXT NOT NULL DEFAULT (datetime('now')),
  no_erp TEXT,
  divergencias TEXT
);
