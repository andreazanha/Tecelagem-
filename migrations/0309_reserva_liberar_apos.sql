-- Faturado no Syntech: a reserva só sai depois que o estoque for lido de novo (sem janela livre nem desconto eterno).
ALTER TABLE erp_reserva ADD COLUMN liberar_apos TEXT;
