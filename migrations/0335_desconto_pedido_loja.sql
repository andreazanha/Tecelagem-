-- Desconto (0 a 5%) que o representante escolhe junto da forma de pagamento do pedido da loja.
-- O valor de cada item continua o cheio; o desconto entra no envio ao Syntech e no fechamento do PDF.
ALTER TABLE pedidos ADD COLUMN loja_desc_pct REAL;
