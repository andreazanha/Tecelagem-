-- Backup dos cadastros de cliente que foram JUNTADOS ao cadastro certo (duplicados sem CNPJ).
-- "dados" guarda o cadastro apagado inteiro (cliente + lojas parceiras + vínculo do Syntech) para dar pra desfazer.
CREATE TABLE IF NOT EXISTS clientes_mesclados (
  id TEXT PRIMARY KEY,
  destino_id TEXT NOT NULL,
  mesclado_em TEXT NOT NULL DEFAULT (datetime('now')),
  motivo TEXT,
  dados TEXT NOT NULL
);
