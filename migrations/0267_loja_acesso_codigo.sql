-- ACESSO DO CLIENTE POR CÓDIGO NO WHATSAPP.
-- Códigos: só o resumo protegido (hash) é guardado, nunca o código. Uma linha por pedido, exista ou não o CNPJ.
CREATE TABLE IF NOT EXISTS loja_codigos (
  id            TEXT PRIMARY KEY,
  cnpj          TEXT NOT NULL,               -- documento sem pontuação e sem zeros à esquerda
  motivo        TEXT NOT NULL,               -- 'entrar' | 'senha'
  codigo_hash   TEXT,                        -- vazio quando nada foi enviado
  nucleo        TEXT,                        -- DDD + 8 últimos dígitos do número que recebeu
  aparelho      TEXT,
  ip            TEXT,                        -- resumo do endereço de rede
  criado_em     TEXT NOT NULL DEFAULT (datetime('now')),
  expira_em     TEXT NOT NULL,
  tentativas    INTEGER NOT NULL DEFAULT 0,
  usado_em      TEXT,
  cancelado_em  TEXT,
  ticket_hash   TEXT,                        -- autorização curta para criar a senha nova
  ticket_expira TEXT
);
CREATE INDEX IF NOT EXISTS idx_loja_codigos_cnpj ON loja_codigos(cnpj, criado_em);
CREATE INDEX IF NOT EXISTS idx_loja_codigos_nucleo ON loja_codigos(nucleo, criado_em);
CREATE INDEX IF NOT EXISTS idx_loja_codigos_ticket ON loja_codigos(ticket_hash);

-- Registro de envios, falhas e tentativas (sem códigos, sem senhas, sem número completo).
CREATE TABLE IF NOT EXISTS loja_acesso_registro (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  quando     TEXT NOT NULL DEFAULT (datetime('now')),
  evento     TEXT NOT NULL,
  cnpj       TEXT,
  cliente_id TEXT,
  aparelho   TEXT,
  ip         TEXT,
  detalhe    TEXT
);
CREATE INDEX IF NOT EXISTS idx_loja_acesso_registro_quando ON loja_acesso_registro(quando);
CREATE INDEX IF NOT EXISTS idx_loja_acesso_registro_cnpj ON loja_acesso_registro(cnpj, quando);
CREATE INDEX IF NOT EXISTS idx_loja_acesso_registro_cli ON loja_acesso_registro(cliente_id, quando);

-- Número usado por mais de um cadastro que o Master conferiu ser do MESMO responsável.
CREATE TABLE IF NOT EXISTS loja_wpp_responsavel (
  nucleo   TEXT PRIMARY KEY,
  clientes TEXT NOT NULL,                    -- lista (JSON) dos cadastros conferidos
  por      TEXT,
  em       TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Como a sessão foi aberta ('codigo' = pelo WhatsApp: não obriga trocar senha provisória).
ALTER TABLE loja_sessoes ADD COLUMN via TEXT;
