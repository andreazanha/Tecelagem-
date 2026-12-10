-- Pagamento das costureiras: a marca de "pago" fica no próprio romaneio (e no desconto usado).
-- pagamentos_costura guarda o histórico (valores do dia, para o comprovante e o estorno). Nada antigo é marcado como pago.
ALTER TABLE romaneios_costura ADD COLUMN pagamento_id TEXT;
ALTER TABLE descontos ADD COLUMN pagamento_id TEXT;

CREATE TABLE IF NOT EXISTS pagamentos_costura (
  id             TEXT PRIMARY KEY,
  costureira     TEXT NOT NULL,
  data           TEXT NOT NULL,              -- dia do pagamento (Brasília)
  bruto          REAL NOT NULL,
  descontos      REAL NOT NULL DEFAULT 0,
  liquido        REAL NOT NULL,
  itens          TEXT NOT NULL,              -- JSON: romaneios e descontos como estavam no dia
  usuario_id     TEXT,
  usuario        TEXT,
  criado_em      TEXT NOT NULL DEFAULT (datetime('now')),
  estornado_em   TEXT,
  estornado_por  TEXT,
  estorno_motivo TEXT
);

-- Trava contra pagar/descontar duas vezes: cada romaneio ou desconto só entra em um pagamento ativo.
CREATE TABLE IF NOT EXISTS pagamento_itens (
  ref          TEXT PRIMARY KEY,             -- 'rom:<id>' ou 'desc:<id>'
  pagamento_id TEXT NOT NULL
);
