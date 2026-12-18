-- Fibras de cada fio (ex.: fio "Chenille" = 100% Poliéster). Base do cálculo da composição na ficha técnica (Fase 4).
-- Só tabela nova: não altera tipos_fio nem nada do Syntech.
CREATE TABLE IF NOT EXISTS fio_fibra (
  tipo_fio_id TEXT NOT NULL,
  fibra TEXT NOT NULL,
  perc REAL NOT NULL,
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now')),
  atualizado_por TEXT,
  PRIMARY KEY (tipo_fio_id, fibra)
);
