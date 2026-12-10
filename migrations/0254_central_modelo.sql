-- CENTRAL DE PRODUTOS (etapa 1): dados da Big Tricot por MODELO (número do código no Syntech).
-- Só guarda o que o Syntech NÃO fornece (galga, especificação do fio, situação interna).
-- Nada existente é alterado; as demais informações continuam nas tabelas atuais.
CREATE TABLE IF NOT EXISTS central_modelo (
  modelo            TEXT PRIMARY KEY,
  galga             TEXT,
  especificacao_fio TEXT,
  situacao          TEXT NOT NULL DEFAULT 'ativo',
  atualizado_em     TEXT,
  atualizado_por    TEXT
);
