-- Reposição sem duplicar: marca quando o lote foi entregue à ponte e guarda a chave de cada envio da tela.
ALTER TABLE reposicao_lancamentos ADD COLUMN enviado_ponte_em TEXT;
CREATE TABLE IF NOT EXISTS reposicao_chaves (chave TEXT PRIMARY KEY, criado_em TEXT NOT NULL DEFAULT (datetime('now')));
