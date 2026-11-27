-- MOTIVOS DE PAUSA + HISTÓRICO DE PAUSAS DA PRODUÇÃO
-- Componente compartilhado (começa na Tecelagem, serve a todos os setores da produção).
-- O estado da pausa EM CURSO continua em producao.pausado_em / producao.pausa_seg (não muda).
-- Aqui só acrescentamos: o CATÁLOGO de motivos (cadastro do Master) e o HISTÓRICO (cada pausa).

-- Catálogo de motivos (cadastro exclusivo do Master/admin).
CREATE TABLE IF NOT EXISTS pausa_motivos (
  id            TEXT PRIMARY KEY,
  nome          TEXT NOT NULL,
  ativo         INTEGER NOT NULL DEFAULT 1,
  setores       TEXT NOT NULL DEFAULT '',   -- CSV de setores onde vale; '' = todos os setores
  ordem         INTEGER NOT NULL DEFAULT 0,
  criado_em     TEXT NOT NULL DEFAULT (datetime('now')),
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Histórico: UMA linha por pausa. O motivo_nome é um retrato (snapshot) — editar/desativar
-- um motivo no cadastro NÃO altera o que já foi gravado aqui.
CREATE TABLE IF NOT EXISTS producao_pausas (
  id              TEXT PRIMARY KEY,
  pedido_id       TEXT NOT NULL,
  parte           TEXT NOT NULL,
  setor           TEXT NOT NULL,
  motivo_id       TEXT,
  motivo_nome     TEXT NOT NULL,
  observacao      TEXT,
  iniciada_em     TEXT NOT NULL DEFAULT (datetime('now')),
  iniciada_por_id TEXT,
  iniciada_por    TEXT,
  retomada_em     TEXT,                       -- NULL = pausa ainda em curso (aberta)
  retomada_por_id TEXT,
  retomada_por    TEXT,
  retomada_motivo TEXT,                        -- 'retomar' | 'finalizar' | 'reinicio' (como a pausa fechou)
  duracao_seg     INTEGER
);
CREATE INDEX IF NOT EXISTS idx_pausas_parte  ON producao_pausas(pedido_id, parte);
CREATE INDEX IF NOT EXISTS idx_pausas_aberta ON producao_pausas(pedido_id, parte) WHERE retomada_em IS NULL;
CREATE INDEX IF NOT EXISTS idx_pausas_motivo ON producao_pausas(motivo_id);

-- Motivos iniciais (os 3 pedidos pelo André), válidos em todos os setores.
INSERT OR IGNORE INTO pausa_motivos (id, nome, ativo, setores, ordem) VALUES
  ('mot_quebra_maquina',  'Quebra de máquina',       1, '', 1),
  ('mot_falta_materia',   'Falta de matéria-prima',  1, '', 2),
  ('mot_prioriza_outro',  'Priorizar outro pedido',  1, '', 3);
