-- Visibilidade INDEPENDENTE por público (Interno, Representante, Cliente), por código-pai (grupo+modelo) ou por referência.
-- Uma linha = "este código NÃO aparece (nem pode ser comprado) para este público", somada às regras que já existem.
-- Só vale com a regra nova ligada (config catalogo_regra_nova). Desligada, nada muda. Só acrescenta tabela.
CREATE TABLE IF NOT EXISTS catalogo_visib_alvo (
  chave TEXT NOT NULL,
  alvo TEXT NOT NULL CHECK (alvo IN ('interno','representante','cliente')),
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now')),
  atualizado_por TEXT,
  PRIMARY KEY (chave, alvo)
);
