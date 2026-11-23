-- SESSÃO DE VERDADE da LOJA (cliente e representante). Antes, o site mandava o CNPJ/representante
-- na URL e o servidor confiava. Agora o login cria um "crachá" (token) guardado aqui, enviado num
-- cookie HttpOnly; as rotas de dados pegam a identidade DESTA sessão, não da URL.
CREATE TABLE IF NOT EXISTS loja_sessoes (
  token      TEXT PRIMARY KEY,
  tipo       TEXT NOT NULL,              -- 'cliente' | 'rep'
  ref        TEXT NOT NULL,              -- cnpj (só dígitos) p/ cliente; id do representante p/ rep
  nome       TEXT,
  criado_em  TEXT DEFAULT (datetime('now')),
  expira_em  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_loja_sessoes_exp ON loja_sessoes (expira_em);
