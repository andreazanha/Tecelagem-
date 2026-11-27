-- Segurança: carimba QUANDO a senha foi trocada, em cada troca (auditoria).
-- Usuários internos (usuarios), representantes e clientes.
ALTER TABLE clientes ADD COLUMN senha_atualizada_em TEXT;
ALTER TABLE representantes ADD COLUMN senha_atualizada_em TEXT;
ALTER TABLE usuarios ADD COLUMN senha_atualizada_em TEXT;
