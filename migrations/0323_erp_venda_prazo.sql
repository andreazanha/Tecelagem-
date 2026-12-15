-- Forma de pagamento (COD_PRAZO do Syntech) em cada venda faturada espelhada
ALTER TABLE erp_venda ADD COLUMN cod_prazo TEXT;
