-- SEPARAÇÃO COM A ETIQUETA DO ESTOQUE: cada unidade separada guarda a etiqueta (BT…) que saiu; a mesma
-- etiqueta não sai duas vezes. Etiqueta substituta (da perdida) não soma estoque.
ALTER TABLE peca_codigo ADD COLUMN etiqueta INTEGER;
CREATE UNIQUE INDEX IF NOT EXISTS idx_peca_codigo_etiqueta ON peca_codigo(etiqueta) WHERE etiqueta IS NOT NULL;
ALTER TABLE reposicao_etiquetas ADD COLUMN substituta INTEGER NOT NULL DEFAULT 0;
