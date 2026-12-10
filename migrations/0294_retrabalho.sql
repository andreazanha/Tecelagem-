-- PRODUÇÃO PARCIAL — defeito, retrabalho e perda/reposição (só ACRÉSCIMO).
-- A quantidade continua no livro de saldos (situação 'retrabalho'): defeito NUNCA cria peça no pedido.
CREATE TABLE IF NOT EXISTS defeito (
  id               TEXT PRIMARY KEY,                -- idempotência: clique repetido não cria outro
  pedido_id        TEXT NOT NULL,
  parte            TEXT NOT NULL,
  chave            TEXT NOT NULL,
  qtd              INTEGER NOT NULL CHECK (qtd > 0),
  voltou           INTEGER NOT NULL DEFAULT 0,      -- já devolvidas à Revisão
  perdidas         INTEGER NOT NULL DEFAULT 0,      -- perdas definitivas (cada uma gera reposição)
  motivo           TEXT NOT NULL,
  setor_responsavel TEXT NOT NULL,
  costureira_responsavel TEXT,
  observacao       TEXT,
  destino          TEXT NOT NULL,                   -- tecelagem | passadoria | corte | costura | perda
  criado_por       TEXT,
  criado_por_id    TEXT,
  criado_em        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_defeito_pedido ON defeito(pedido_id, parte);

-- Onde estão as peças de cada defeito agora (a soma é a parte 'retrabalho' do livro).
CREATE TABLE IF NOT EXISTS defeito_saldo (
  defeito_id   TEXT NOT NULL,
  setor        TEXT NOT NULL,
  romaneio_id  TEXT NOT NULL DEFAULT '',            -- só na costura
  reposicao    INTEGER NOT NULL DEFAULT 0,          -- 1 = peça NOVA sendo produzida no lugar de uma perdida
  qtd          INTEGER NOT NULL DEFAULT 0 CHECK (qtd >= 0),
  PRIMARY KEY (defeito_id, setor, romaneio_id, reposicao)
);

CREATE TABLE IF NOT EXISTS defeito_peca (
  defeito_id TEXT NOT NULL,
  codigo     TEXT NOT NULL,
  aberto     INTEGER NOT NULL DEFAULT 1,
  substituto TEXT,                                  -- código novo, quando a peça foi perdida
  PRIMARY KEY (defeito_id, codigo)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_defeito_peca_aberta ON defeito_peca(codigo) WHERE aberto = 1;

CREATE TABLE IF NOT EXISTS defeito_evento (
  id         TEXT PRIMARY KEY,
  defeito_id TEXT NOT NULL,
  pedido_id  TEXT NOT NULL,
  tipo       TEXT NOT NULL,                         -- defeito | seguiu | voltou | perda | pagamento
  texto      TEXT NOT NULL,
  qtd        INTEGER,
  usuario    TEXT,
  criado_em  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_defeito_evento ON defeito_evento(defeito_id);

-- Romaneio de RETRABALHO (id "<pedido>~T…" em romaneios_costura). O romaneio original nunca é alterado.
CREATE TABLE IF NOT EXISTS retrabalho_romaneio (
  romaneio_id          TEXT PRIMARY KEY,
  defeito_id           TEXT NOT NULL,
  pedido_id            TEXT NOT NULL,
  costureira           TEXT NOT NULL,
  qtd                  INTEGER NOT NULL CHECK (qtd > 0),
  voltou               INTEGER NOT NULL DEFAULT 0,
  perdidas             INTEGER NOT NULL DEFAULT 0 CHECK (voltou + perdidas <= qtd),
  remuneracao          TEXT NOT NULL CHECK (remuneracao IN ('remunerado','sem','pendente')),
  valor_unit           REAL,                        -- valor específico autorizado (NULL = valor original do serviço)
  original_romaneio_id TEXT,
  decidido_por         TEXT,
  decidido_em          TEXT
);
