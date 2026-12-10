-- GALERIA DO CATÁLOGO: várias fotos e vídeos por produto, ligados ou não a uma cor.
-- Produto SEM linhas aqui continua como antes (foto única + vídeo automáticos). Nada é copiado nem apagado.
-- Não mexe em códigos, preços nem estoque.
CREATE TABLE IF NOT EXISTS loja_midia (
  id         TEXT PRIMARY KEY,
  modelo     TEXT NOT NULL,               -- id do produto no catálogo (o mesmo de loja_imagem.modelo)
  cor        TEXT NOT NULL DEFAULT '',    -- id da cor no catálogo; '' = foto geral
  tipo       TEXT NOT NULL,               -- 'foto' | 'video'
  url        TEXT NOT NULL,               -- tamanho grande (ou o vídeo)
  media      TEXT,                        -- ~900 px
  mini       TEXT,                        -- ~400 px
  ordem      INTEGER NOT NULL DEFAULT 0,  -- a primeira visível de cada grupo é a principal
  oculta     INTEGER NOT NULL DEFAULT 0,
  criado_em  TEXT NOT NULL DEFAULT (datetime('now')),
  por        TEXT
);
CREATE INDEX IF NOT EXISTS idx_loja_midia_modelo ON loja_midia(modelo, ordem);
