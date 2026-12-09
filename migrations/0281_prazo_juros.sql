-- Juros (%) de cada prazo de pagamento, lido da tabela PRAZO do Syntech pela ponte (SOMENTE LEITURA).
-- Ainda não muda preço, pedido nem tela: só guarda o dado para uso futuro.
ALTER TABLE erp_prazos ADD COLUMN juros REAL;
