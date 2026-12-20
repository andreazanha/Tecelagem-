-- Etiquetas por cliente: para cada (cliente, produto) qual modelo de etiqueta de composição sai,
-- e (opcional) uma composição própria do cliente. Não altera nada existente: a impressão só olha esta
-- tabela quando há linha; sem linha, segue a escolha automática de sempre.
CREATE TABLE IF NOT EXISTS etiqueta_cliente_produto (
  cliente_doc   TEXT NOT NULL,
  ref           TEXT NOT NULL,
  modelo_id     TEXT,
  composicao    TEXT,
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now')),
  atualizado_por TEXT,
  PRIMARY KEY (cliente_doc, ref)
);
