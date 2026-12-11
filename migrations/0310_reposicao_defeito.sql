-- REPOSIÇÃO POR DEFEITO: ordem complementar ligada ao pedido. Só acrescenta tabelas; nada do pedido muda.
CREATE TABLE IF NOT EXISTS reposicao_defeito (
  id                   TEXT PRIMARY KEY,
  pedido_id            TEXT NOT NULL,
  seq                  INTEGER NOT NULL,           -- 1, 2, 3… dentro do pedido
  numero               TEXT NOT NULL,              -- ex.: C1016-D1
  tipo                 TEXT NOT NULL,              -- descarte | retrabalho
  status               TEXT NOT NULL,              -- solicitada | aprovada | concluida | cancelada | substituida
  setor_identificado   TEXT NOT NULL,
  setor_inicio         TEXT NOT NULL,
  setor_atual          TEXT NOT NULL,
  andamento            TEXT NOT NULL DEFAULT 'aguardando', -- aguardando | fazendo
  motivo               TEXT NOT NULL,
  observacao           TEXT,
  romaneio_origem      TEXT,                       -- romaneio da peça com defeito (fica como estava)
  romaneio_novo        TEXT,                       -- romaneio da reposição (quando precisa)
  pagamento_autorizado TEXT,                       -- quem autorizou pagar o serviço refeito (NULL = não paga)
  criado_em            TEXT NOT NULL DEFAULT (datetime('now')),
  criado_por           TEXT,
  aprovado_em          TEXT,
  aprovado_por         TEXT,
  iniciado_em          TEXT,
  concluida_em         TEXT,
  concluida_por        TEXT,
  cancelada_em         TEXT,
  cancelada_por        TEXT,
  cancelamento_motivo  TEXT,
  UNIQUE (pedido_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_repdef_status ON reposicao_defeito(status, setor_atual);

-- Uma linha por PEÇA FÍSICA (a quantidade é o número de linhas).
CREATE TABLE IF NOT EXISTS reposicao_defeito_peca (
  id              TEXT PRIMARY KEY,
  reposicao_id    TEXT NOT NULL,
  pedido_id       TEXT NOT NULL,
  codigo_original TEXT NOT NULL,                   -- etiqueta da peça com defeito
  codigo_atual    TEXT NOT NULL,                   -- etiqueta que vale hoje (nova no descarte)
  produto         TEXT,
  ref             TEXT,
  cor             TEXT,
  tamanho         TEXT,
  tipo            TEXT,
  ativa           INTEGER NOT NULL DEFAULT 1,
  substitui       TEXT                             -- peça de uma reposição anterior que deu defeito de novo
);
-- Dois usuários não repõem a mesma peça: só uma reposição ativa por etiqueta.
CREATE UNIQUE INDEX IF NOT EXISTS idx_repdef_peca_ativa ON reposicao_defeito_peca(codigo_atual) WHERE ativa = 1;
CREATE INDEX IF NOT EXISTS idx_repdef_peca_rep ON reposicao_defeito_peca(reposicao_id);
CREATE INDEX IF NOT EXISTS idx_repdef_peca_pedido ON reposicao_defeito_peca(pedido_id);

CREATE TABLE IF NOT EXISTS reposicao_defeito_evento (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  reposicao_id TEXT NOT NULL,
  pedido_id    TEXT NOT NULL,
  acao         TEXT NOT NULL,
  setor        TEXT,
  por          TEXT,
  em           TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_repdef_evento ON reposicao_defeito_evento(reposicao_id);
