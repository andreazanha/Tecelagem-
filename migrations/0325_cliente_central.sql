-- Central do Cliente: observações internas (com data/hora e usuário) e histórico das alterações do cadastro.
-- Só tabelas novas; não mexe em nenhum dado existente.
CREATE TABLE IF NOT EXISTS cliente_notas (
  id           TEXT PRIMARY KEY,
  cliente_id   TEXT NOT NULL,
  texto        TEXT NOT NULL,
  usuario_id   TEXT,
  usuario_nome TEXT,
  criado_em    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_cliente_notas_cli ON cliente_notas (cliente_id, criado_em);
CREATE TABLE IF NOT EXISTS cliente_historico (
  id           TEXT PRIMARY KEY,
  cliente_id   TEXT NOT NULL,
  campo        TEXT NOT NULL,
  de           TEXT,
  para         TEXT,
  usuario_id   TEXT,
  usuario_nome TEXT,
  criado_em    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_cliente_hist_cli ON cliente_historico (cliente_id, criado_em);
