-- Modelos da etiqueta de composição (editor visual): cada modelo é um documento estruturado (elementos em mm) guardado no banco.
-- O modelo antigo (config 'etq_composicao_modelo') é convertido para o primeiro modelo, "Padrão", na primeira abertura.
CREATE TABLE IF NOT EXISTS etiqueta_modelo (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  padrao INTEGER NOT NULL DEFAULT 0,
  cliente_doc TEXT,
  doc TEXT NOT NULL,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now')),
  atualizado_por TEXT
);
