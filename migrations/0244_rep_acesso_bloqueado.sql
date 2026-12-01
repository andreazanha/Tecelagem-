-- Bloqueio do ACESSO do representante a loja (separado de 'ativo', que tem outros usos). 1 = nao entra.
ALTER TABLE representantes ADD COLUMN acesso_bloqueado INTEGER NOT NULL DEFAULT 0;
