-- Serviços de costura por cliente e por produto (amplia o cadastro `costura`; não cria cadastro paralelo).
-- Romaneios já emitidos guardam a própria cópia dos serviços e valores: nada neles muda.
ALTER TABLE costura ADD COLUMN cliente_id TEXT;                              -- preenchido = exclusivo desse cliente
ALTER TABLE costura ADD COLUMN somente_produtos INTEGER NOT NULL DEFAULT 0;  -- 1 = só nos produtos vinculados
ALTER TABLE costura ADD COLUMN natureza TEXT NOT NULL DEFAULT 'principal';   -- principal | complementar
ALTER TABLE costura ADD COLUMN aplicacao TEXT NOT NULL DEFAULT 'automatica'; -- automatica | manual
ALTER TABLE costura ADD COLUMN ativo INTEGER NOT NULL DEFAULT 1;

-- Serviços definidos para uma referência (aba "Serviços de produção" do produto). valor NULL = o do cadastro.
CREATE TABLE IF NOT EXISTS costura_produto (
  ref        TEXT NOT NULL,
  servico    TEXT NOT NULL,
  valor      REAL,
  atualizado_por TEXT,
  atualizado_em  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (ref, servico)
);

-- Correção de serviços/valores de romaneio emitido: antes, depois, motivo e quem fez.
CREATE TABLE IF NOT EXISTS romaneio_correcao (
  id              TEXT PRIMARY KEY,
  romaneio_id     TEXT NOT NULL,
  numero          TEXT,
  antes_servicos  TEXT NOT NULL,
  antes_valor     REAL NOT NULL,
  depois_servicos TEXT NOT NULL,
  depois_valor    REAL NOT NULL,
  motivo          TEXT NOT NULL,
  usuario         TEXT,
  financeiro      TEXT,                 -- NULL | desconto | complemento (romaneio que já estava pago)
  ajuste_id       TEXT,
  criado_em       TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_romaneio_correcao ON romaneio_correcao(romaneio_id);

-- Estado inicial: a Etiqueta soma junto; os dois serviços da Artelassê passam a valer só para a Artelassê.
UPDATE costura SET natureza = 'complementar' WHERE nome = 'Etiqueta';
UPDATE costura SET cliente_id = (SELECT id FROM clientes WHERE cnpj = '53482931000130' LIMIT 1)
 WHERE nome IN ('Capas Artelasse', 'Peseira Artelasse');
