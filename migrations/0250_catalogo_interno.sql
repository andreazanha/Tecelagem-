-- CATÁLOGO INTERNO (a equipe monta pedido): usa o portal do representante com um "vendedor interno" fixo
-- (Equipe Big Tricot). interno=1 marca esse vendedor: ele enxerga TODOS os produtos (inclusive exclusivos,
-- private label e produtos novos aguardando) e a comissão (GUIA no Syntech) vai para o representante do CLIENTE.
ALTER TABLE representantes ADD COLUMN interno INTEGER NOT NULL DEFAULT 0;

-- Clientes AUTORIZADOS a comprar um modelo exclusivo / private label (chave = número do modelo, ex.: 6644).
-- Sem cliente autorizado, o produto exclusivo NÃO pode ser vendido pelo catálogo interno.
CREATE TABLE IF NOT EXISTS catalogo_restricao_cliente (
  modelo     TEXT NOT NULL,
  cliente_id TEXT NOT NULL,
  criado_em  TEXT,
  criado_por TEXT,
  PRIMARY KEY (modelo, cliente_id)
);
