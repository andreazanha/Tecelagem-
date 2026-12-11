-- Explosao (varios pedidos num card): cada movimentacao de lote guarda QUANTO e de cada pedido original (JSON {pedido: qtd}).
-- So colunas novas, vazias no que ja existe: nenhuma movimentacao anterior e alterada.
ALTER TABLE producao_envios ADD COLUMN origens TEXT;
ALTER TABLE romaneio_linhas ADD COLUMN origens TEXT;
