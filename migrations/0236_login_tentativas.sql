-- Segurança: limite de tentativas de login da loja (cliente) e do representante.
-- 5 erros seguidos → bloqueia aquela chave (CNPJ/e-mail) por 15 min. Zera no acerto.
CREATE TABLE IF NOT EXISTS login_tentativas (
  chave          TEXT PRIMARY KEY,   -- 'cli:<cnpj>' ou 'rep:<email>'
  erros          INTEGER NOT NULL DEFAULT 0,
  bloqueado_ate  TEXT,               -- se > agora, está bloqueado
  atualizado_em  TEXT NOT NULL DEFAULT (datetime('now'))
);
