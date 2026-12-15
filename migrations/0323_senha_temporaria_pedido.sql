-- Senha temporária de USO ÚNICO para ações críticas do pedido (hoje: trocar a forma de pagamento).
-- O gestor gera, quem faz a troca digita; a senha deixa de valer na hora em que é usada. Só o hash fica guardado.
CREATE TABLE IF NOT EXISTS pedido_senha_temp (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pedido_id TEXT NOT NULL,
  acao TEXT NOT NULL,
  senha_hash TEXT NOT NULL,
  gerada_por TEXT,
  gerada_em TEXT NOT NULL DEFAULT (datetime('now')),
  usada_em TEXT,
  usada_por TEXT
);
CREATE INDEX IF NOT EXISTS idx_pedido_senha_temp ON pedido_senha_temp (pedido_id, acao, usada_em);
