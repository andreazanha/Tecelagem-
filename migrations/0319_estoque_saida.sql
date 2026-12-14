-- SAÍDA DE ESTOQUE pela etiqueta (ou digitada pelo administrador). Cada linha é uma peça física que saiu;
-- o pedido de ajuste (canal='baixa') é criado por trás. Desfazer não apaga a linha: fica quem desfez e quando.
CREATE TABLE IF NOT EXISTS estoque_saida (
  id           TEXT PRIMARY KEY,
  pedido_id    TEXT NOT NULL,
  numero       INTEGER,            -- etiqueta (BT…); vazio quando foi digitada
  ref          TEXT NOT NULL,
  cor          TEXT NOT NULL,
  tamanho      TEXT NOT NULL DEFAULT '',
  qtd          INTEGER NOT NULL,
  modelo       TEXT,
  motivo       TEXT NOT NULL,
  por          TEXT,
  por_nome     TEXT,
  criado_em    TEXT NOT NULL DEFAULT (datetime('now')),
  desfeita_em  TEXT,
  desfeita_por TEXT
);
CREATE INDEX IF NOT EXISTS idx_estoque_saida_pedido ON estoque_saida(pedido_id);
CREATE INDEX IF NOT EXISTS idx_estoque_saida_criado ON estoque_saida(criado_em);

-- Etiqueta que está FORA do estoque: a chave é o número, então a mesma etiqueta não sai duas vezes.
CREATE TABLE IF NOT EXISTS estoque_saida_etiqueta (
  numero    INTEGER PRIMARY KEY,
  pedido_id TEXT NOT NULL
);
