-- Lote do fio na etiqueta de estoque (Edicao Limitada): guarda o codigo LF-ano-numero de fio_lote.
-- O codigo de barras continua BT000123; o lote e so um dado da etiqueta (rastreabilidade).
ALTER TABLE reposicao_etiquetas ADD COLUMN fio_lote TEXT;
