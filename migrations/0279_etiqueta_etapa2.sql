-- Etapa 2 do editor de etiquetas: logos (recorte, contraste, tipo do arquivo), modelos (categoria, versoes anteriores).
ALTER TABLE etiqueta_marca ADD COLUMN corte TEXT;          -- JSON {t,r,b,l} em % (recorte de margens do logo)
ALTER TABLE etiqueta_marca ADD COLUMN contraste INTEGER NOT NULL DEFAULT 0; -- -100..100
ALTER TABLE etiqueta_marca ADD COLUMN logo_nome TEXT;      -- nome do arquivo original enviado
ALTER TABLE etiqueta_modelo ADD COLUMN categoria TEXT;     -- categoria de produtos a que o modelo se destina (informativo)
CREATE TABLE IF NOT EXISTS etiqueta_modelo_versao (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  modelo_id TEXT NOT NULL,
  nome TEXT,
  doc TEXT NOT NULL,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  criado_por TEXT
);
CREATE INDEX IF NOT EXISTS idx_etq_modelo_versao ON etiqueta_modelo_versao(modelo_id, id);
