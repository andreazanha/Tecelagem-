-- ETAPA 10: peças de estoque no livro. Só acréscimo. Não cria estoque: guarda apenas o que ainda precisa de
-- CONFERÊNCIA FÍSICA (peça já separada que precisa voltar, ou peça de estoque com defeito).
CREATE TABLE IF NOT EXISTS estoque_pendencia (
  id            TEXT PRIMARY KEY,
  pedido_id     TEXT NOT NULL,
  tipo          TEXT NOT NULL,            -- devolucao | defeito
  codigo        TEXT,                     -- código da unidade no pedido
  etiqueta      INTEGER,                  -- etiqueta BT que estava na peça (fica bloqueada até conferir)
  ref           TEXT,
  cor           TEXT,
  tamanho       TEXT,
  consumo       TEXT NOT NULL DEFAULT '[]', -- peças físicas que continuam reservadas até conferir
  motivo        TEXT,
  criado_por    TEXT,
  criado_em     TEXT NOT NULL DEFAULT (datetime('now')),
  conferido_por TEXT,
  conferido_em  TEXT,
  resultado     TEXT                      -- ok (voltou ao estoque) | defeito | baixado (Big já acertou no Syntech)
);
CREATE INDEX IF NOT EXISTS idx_estoque_pendencia_aberta ON estoque_pendencia(conferido_em, pedido_id);
CREATE INDEX IF NOT EXISTS idx_estoque_pendencia_etiqueta ON estoque_pendencia(etiqueta) WHERE conferido_em IS NULL;
