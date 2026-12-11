-- Serviços de costura por cliente e por produto (amplia o cadastro `costura`; não cria cadastro paralelo).
-- Romaneios já emitidos guardam a própria cópia dos serviços e valores: nada neles muda.
ALTER TABLE costura ADD COLUMN cliente_id TEXT;                              -- preenchido = exclusivo desse cliente
ALTER TABLE costura ADD COLUMN natureza TEXT NOT NULL DEFAULT 'principal';   -- principal | complementar
ALTER TABLE costura ADD COLUMN aplicacao TEXT NOT NULL DEFAULT 'automatica'; -- automatica | manual
ALTER TABLE costura ADD COLUMN ativo INTEGER NOT NULL DEFAULT 1;

ALTER TABLE costura ADD COLUMN substitui TEXT;                               -- não cobrar junto com este serviço

-- Serviços vinculados a uma referência (só o vinculado entra no romaneio) (aba "Serviços de produção" do produto). valor NULL = o do cadastro.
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

-- Produto que NÃO tem serviço remunerado (decisão explícita; diferente de "ainda não configurado").
CREATE TABLE IF NOT EXISTS costura_isento (
  ref            TEXT PRIMARY KEY,
  marcado_por    TEXT,
  marcado_em     TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Exclusividade pedida pelo André (11/12/2026). NENHUM produto é vinculado aqui: os vínculos são definidos na tela
-- "Serviços por Produto".
UPDATE costura SET natureza = 'complementar' WHERE nome = 'Etiqueta';
-- Na peseira Artelassê a etiqueta é o próprio serviço de R$ 0,80: nunca soma os R$ 0,50.
UPDATE costura SET substitui = 'Etiqueta' WHERE nome = 'Peseira Artelasse';
UPDATE costura SET cliente_id = (SELECT id FROM clientes WHERE cnpj = '53482931000130' LIMIT 1)
 WHERE nome IN ('Capas Artelasse', 'Peseira Artelasse');
