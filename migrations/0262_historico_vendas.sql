-- ESPELHO (só leitura) das vendas FATURADAS do Syntech, enviado pela ponte. Serve à carteira do representante: última compra,
-- quantidade, valores e classificação comercial. Não é um segundo histórico: a fonte continua sendo o Syntech.
CREATE TABLE IF NOT EXISTS erp_venda (
  numero INTEGER PRIMARY KEY,
  cod_cli TEXT,
  cnpj TEXT,
  data TEXT,
  data_fat TEXT,
  pecas INTEGER NOT NULL DEFAULT 0,
  valor REAL NOT NULL DEFAULT 0,
  atualizado_em TEXT
);
CREATE INDEX IF NOT EXISTS idx_erp_venda_cli ON erp_venda (cod_cli);
CREATE INDEX IF NOT EXISTS idx_erp_venda_cnpj ON erp_venda (cnpj);

CREATE TABLE IF NOT EXISTS erp_venda_item (
  numero INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  ref TEXT,
  produto TEXT,
  tamanho TEXT,
  qtd INTEGER NOT NULL DEFAULT 0,
  preco REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (numero, seq)
);
