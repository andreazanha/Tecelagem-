-- Login por equipamento: senha numérica, equipamentos, tentativas, autorizações por operação e histórico.
-- Só ACRESCENTA colunas e tabelas; nada do login atual é alterado.
ALTER TABLE usuarios ADD COLUMN pin_hash TEXT;
ALTER TABLE usuarios ADD COLUMN multi_sessao INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS equipamentos (
  id             TEXT PRIMARY KEY,
  nome           TEXT NOT NULL,
  setor          TEXT NOT NULL DEFAULT '',
  modo           TEXT NOT NULL DEFAULT 'individual',  -- individual | compartilhado | terminal
  ativo          INTEGER NOT NULL DEFAULT 1,
  bloqueio_min   INTEGER NOT NULL DEFAULT 30,         -- 0 = até o fim do expediente
  chave_hash     TEXT NOT NULL UNIQUE,                -- resumo do segredo guardado no cookie do aparelho
  criado_em      TEXT NOT NULL DEFAULT (datetime('now')),
  criado_por     TEXT,
  ultimo_acesso  TEXT
);

ALTER TABLE sessoes ADD COLUMN equipamento_id TEXT;
ALTER TABLE sessoes ADD COLUMN bloqueada_em TEXT;
ALTER TABLE sessoes ADD COLUMN identificado_em TEXT;  -- última vez que a senha foi digitada nesta sessão

CREATE TABLE IF NOT EXISTS autorizacoes (
  chave_hash     TEXT PRIMARY KEY,
  usuario_id     TEXT NOT NULL,
  equipamento_id TEXT NOT NULL,
  metodo         TEXT NOT NULL,
  caminho        TEXT NOT NULL,
  reutilizavel   INTEGER NOT NULL DEFAULT 0,          -- só para a sequência de bipagem de um mesmo pedido
  usada_em       TEXT,
  expira_em      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS acesso_tentativas (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  quando         TEXT NOT NULL DEFAULT (datetime('now')),
  usuario        TEXT NOT NULL,
  origem         TEXT NOT NULL,                       -- equipamento ou endereço de rede
  ok             INTEGER NOT NULL,
  tipo           TEXT NOT NULL DEFAULT 'login'
);
CREATE INDEX IF NOT EXISTS idx_tentativas_usuario ON acesso_tentativas (usuario, quando);

CREATE TABLE IF NOT EXISTS acesso_historico (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  quando         TEXT NOT NULL DEFAULT (datetime('now')),
  usuario_id     TEXT,
  usuario        TEXT,
  equipamento_id TEXT,
  equipamento    TEXT,
  setor          TEXT,
  acao           TEXT NOT NULL,                       -- entrou | saiu | operacao | bloqueou | ...
  detalhe        TEXT,
  status         INTEGER
);
CREATE INDEX IF NOT EXISTS idx_historico_quando ON acesso_historico (quando);
