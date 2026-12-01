-- Senha PROVISORIA do cliente (gerada pela Big ou pelo representante): no 1o acesso ele e obrigado a criar a propria senha.
ALTER TABLE clientes ADD COLUMN senha_temporaria INTEGER NOT NULL DEFAULT 0;
