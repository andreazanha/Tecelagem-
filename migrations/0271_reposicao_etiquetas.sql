-- Etiquetas de código de barras da reposição: cada etiqueta impressa tem um número próprio (uma peça = uma etiqueta).
CREATE TABLE IF NOT EXISTS reposicao_etiquetas (
  numero INTEGER PRIMARY KEY AUTOINCREMENT,
  sku TEXT NOT NULL,
  cor TEXT NOT NULL,
  tamanho TEXT NOT NULL DEFAULT '',
  tipo TEXT NOT NULL DEFAULT 'kit',
  modelo TEXT NOT NULL DEFAULT '',
  criada_em TEXT NOT NULL DEFAULT (datetime('now')),
  criada_por TEXT
);
-- Entrada em estoque feita com a etiqueta. A chave é o número: a mesma etiqueta não entra duas vezes.
CREATE TABLE IF NOT EXISTS reposicao_etiqueta_uso (
  numero INTEGER PRIMARY KEY,
  pedido_id TEXT NOT NULL,
  usada_em TEXT NOT NULL DEFAULT (datetime('now')),
  usada_por TEXT
);
