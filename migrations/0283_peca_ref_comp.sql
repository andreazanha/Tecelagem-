-- Referência REAL do componente da peça (vem de erp_kit_receita.componente_ref). A coluna `ref` continua sendo a do item vendido (kit).
ALTER TABLE peca_codigo ADD COLUMN ref_comp TEXT;
