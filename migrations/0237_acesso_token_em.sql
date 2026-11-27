-- Carimbo de quando o link de acesso/redefinição foi gerado. Serve pra EXPIRAR o link
-- (padrão 30 min, ajustável pela config 'loja_link_validade_min'). Link sem carimbo
-- (gerado antes desta migração) é tratado como vencido → o gestor gera um novo.
ALTER TABLE clientes ADD COLUMN acesso_token_em TEXT;
ALTER TABLE representantes ADD COLUMN acesso_token_em TEXT;
