-- CENTRAL DE PRODUTOS (etapa 3): programação/produção por MODELO x TAMANHO.
-- Tabela nova; a Ficha Técnica de Programa atual (ficha_programa) continua como está — pode ser vinculada.
CREATE TABLE IF NOT EXISTS central_programa (
  modelo            TEXT NOT NULL,
  tamanho_chave     TEXT NOT NULL,       -- tamanho normalizado (maiúsculo, sem espaço, vírgula para ponto)
  tamanho           TEXT,
  programa_nome     TEXT,
  programa_ref      TEXT,
  maquina           TEXT,
  galga             TEXT,
  tempo_min         REAL,
  peso_kg           REAL,
  medida_antes      TEXT,
  medida_depois     TEXT,
  regulagens        TEXT,
  guias             TEXT,                -- JSON [{num,fio,cabos,fio2}]
  observacoes       TEXT,
  ficha_programa_id TEXT,                -- vínculo opcional com ficha_programa
  foto_key          TEXT,                -- R2: central/<id>.<ext>
  atualizado_em     TEXT,
  atualizado_por    TEXT,
  PRIMARY KEY (modelo, tamanho_chave)
);
