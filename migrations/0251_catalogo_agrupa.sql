-- AGRUPAR PRODUTOS manualmente (Gestão de Catálogos): junta códigos-pai que não se ligam sozinhos pelo número do modelo
-- (ex.: 6644 capa de almofada + 6645 peseira da Paola) em UM modelo. Vale na Gestão e no catálogo (um cartão só).
-- Chave = código-pai em minúsculas (6644). modelo = chave do modelo resultante (o menor código do grupo).
CREATE TABLE IF NOT EXISTS catalogo_agrupa (
  base       TEXT PRIMARY KEY,
  modelo     TEXT NOT NULL,
  nome       TEXT,
  criado_em  TEXT,
  criado_por TEXT
);
