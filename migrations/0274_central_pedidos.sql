-- Central de Pedidos e Produção (etapas 2 a 4): histórico do pedido do catálogo, lembretes e cancelamento que guarda o pedido.
-- Nada existente é alterado: só tabelas novas e colunas novas (nulas) em pedidos.
CREATE TABLE IF NOT EXISTS pedido_historico (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  pedido_id TEXT NOT NULL,            -- id do pedido do CATÁLOGO
  tipo      TEXT NOT NULL,            -- aprovado_producao · devolvido · devolucao_desfeita · representante · previsao · liberado · reenviado · cancelado · lembrete …
  descricao TEXT NOT NULL,
  antes     TEXT,
  depois    TEXT,
  usuario   TEXT,
  em        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_pedhist_ped ON pedido_historico (pedido_id, id);

CREATE TABLE IF NOT EXISTS pedido_lembretes (
  id            TEXT PRIMARY KEY,
  pedido_id     TEXT NOT NULL,        -- id do pedido do CATÁLOGO
  titulo        TEXT NOT NULL,
  descricao     TEXT,
  vence_em      TEXT NOT NULL,        -- UTC 'YYYY-MM-DD HH:MM:SS'
  responsavel   TEXT,                 -- nome do usuário que recebe o aviso
  prioridade    TEXT NOT NULL DEFAULT 'normal',   -- baixa · normal · alta
  criado_por    TEXT,
  criado_em     TEXT NOT NULL DEFAULT (datetime('now')),
  situacao      TEXT NOT NULL DEFAULT 'pendente', -- pendente · concluido · cancelado
  concluido_em  TEXT,
  concluido_por TEXT,
  avisado_em    TEXT                  -- evita aviso em duplicidade
);
CREATE INDEX IF NOT EXISTS idx_pedlemb_ped ON pedido_lembretes (pedido_id, situacao);
CREATE INDEX IF NOT EXISTS idx_pedlemb_venc ON pedido_lembretes (situacao, vence_em);

ALTER TABLE pedidos ADD COLUMN cancelado_em TEXT;
ALTER TABLE pedidos ADD COLUMN cancelado_por TEXT;
ALTER TABLE pedidos ADD COLUMN cancelado_motivo TEXT;
