-- HISTÓRICO de alterações da Gestão de Catálogos: quando, quem, o quê, valor anterior e valor novo.
CREATE TABLE IF NOT EXISTS catalogo_historico (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  em TEXT NOT NULL DEFAULT (datetime('now')),
  usuario TEXT,
  area TEXT NOT NULL,      -- categoria | colecao | visibilidade | fotos | comercial | config
  alvo TEXT,               -- modelo / código / grupo afetado
  acao TEXT,               -- resumo curto
  antes TEXT,
  depois TEXT
);
CREATE INDEX IF NOT EXISTS idx_catalogo_historico_em ON catalogo_historico(em DESC);
