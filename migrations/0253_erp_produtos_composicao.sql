-- Composição e fio do produto, lidos do cadastro do Syntech pela ponte (SÓ LEITURA). Fonte única: não é digitado aqui.
--   composicao      = texto do Syntech (PRODUTOS.COMPOSICAO), ex.: "100% POLIÉSTER"
--   composicao_tipo = PRODUTOS.TIPO_COMPOSICAO
--   fios            = JSON [{cod, nome, perc, parte}] (PRODUTOS.TIPO_FIOn / PERCn / PARTEn)
ALTER TABLE erp_produtos ADD COLUMN composicao TEXT;
ALTER TABLE erp_produtos ADD COLUMN composicao_tipo TEXT;
ALTER TABLE erp_produtos ADD COLUMN fios TEXT;
ALTER TABLE erp_produtos ADD COLUMN compos_em TEXT;
