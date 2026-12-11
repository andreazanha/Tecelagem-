-- Serviço de costura específico de UM tamanho de uma referência (opcional).
-- Se a referência tem serviço para o tamanho do item, ele vale no lugar do serviço geral da referência (costura_produto).
CREATE TABLE IF NOT EXISTS costura_produto_tamanho (
  ref        TEXT NOT NULL,
  tamanho    TEXT NOT NULL,   -- medida normalizada: MAIÚSCULA, sem espaços (ex.: 45X45)
  servico    TEXT NOT NULL,
  valor      REAL,
  atualizado_por TEXT,
  atualizado_em  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (ref, tamanho, servico)
);
