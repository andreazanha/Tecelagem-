-- Senha PROVISORIA do representante (gerada pela Big): no 1o acesso ele e obrigado a criar a propria senha.
ALTER TABLE representantes ADD COLUMN senha_temporaria INTEGER NOT NULL DEFAULT 0;
