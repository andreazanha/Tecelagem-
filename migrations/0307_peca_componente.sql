-- Cada peça de kit guarda o próprio código e nome (do cadastro do Syntech), fotografados na criação.
-- O campo ref continua com o código do item/kit (reserva, baixa, troca e etiqueta de estoque dependem dele).
-- So colunas novas, vazias no que ja existe: nenhum codigo de peca antigo e alterado.
ALTER TABLE peca_codigo ADD COLUMN componente_ref TEXT;
ALTER TABLE peca_codigo ADD COLUMN componente_nome TEXT;
ALTER TABLE peca_codigo_anulado ADD COLUMN componente_ref TEXT;
