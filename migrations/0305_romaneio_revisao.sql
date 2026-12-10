-- Revisão por romaneio: cada costureira devolve e é revisada sem depender das outras.
-- O retorno continua nas colunas que já existiam (retornou, data_retorno_real, retorno_em, retorno_por).
ALTER TABLE romaneios_costura ADD COLUMN rev_status TEXT; -- a_revisar | revisando | revisada | defeito
ALTER TABLE romaneios_costura ADD COLUMN rev_por TEXT;
ALTER TABLE romaneios_costura ADD COLUMN rev_inicio TEXT;
ALTER TABLE romaneios_costura ADD COLUMN rev_fim TEXT;
