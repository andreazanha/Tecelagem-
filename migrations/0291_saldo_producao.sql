-- PRODUÇÃO PARCIAL — ETAPA 1: livro de saldos por produto e setor (só ACRÉSCIMO; nada existente é alterado).
-- Nada usa estas tabelas enquanto a chave "parcial_v2" (tabela config) estiver desligada (padrão).
-- saldo_producao: quantas peças de cada LINHA (peça + cor + tamanho = "chave", a mesma de chaveLinha) estão em cada setor/situação.
-- mov_producao: histórico IMUTÁVEL de cada movimentação (id único = idempotência: clique repetido/nova tentativa não duplica).
-- saldo_divergencia: inconsistências achadas pela conferência (registradas, NUNCA corrigidas sozinhas).
CREATE TABLE IF NOT EXISTS saldo_producao (
  pedido_id     TEXT NOT NULL,
  parte         TEXT NOT NULL,
  chave         TEXT NOT NULL,
  setor         TEXT NOT NULL,                    -- tecelagem | passadoria | corte | costura | revisao | expedicao | fiscal | transporte
  situacao      TEXT NOT NULL DEFAULT 'normal',   -- normal | retrabalho | transito | expedido | cancelado
  qtd           INTEGER NOT NULL DEFAULT 0 CHECK (qtd >= 0),   -- nunca negativa: a base recusa
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (pedido_id, parte, chave, setor, situacao)
);
CREATE INDEX IF NOT EXISTS idx_saldo_producao_pedido ON saldo_producao(pedido_id);
CREATE INDEX IF NOT EXISTS idx_saldo_producao_setor ON saldo_producao(setor, situacao);

CREATE TABLE IF NOT EXISTS mov_producao (
  id            TEXT PRIMARY KEY,                 -- identificador único da movimentação (idempotência)
  pedido_id     TEXT NOT NULL,
  parte         TEXT NOT NULL,
  chave         TEXT NOT NULL,
  de_setor      TEXT,                             -- NULL = entrada (peças que passam a existir no livro)
  de_situacao   TEXT,
  para_setor    TEXT NOT NULL,
  para_situacao TEXT NOT NULL DEFAULT 'normal',
  qtd           INTEGER NOT NULL CHECK (qtd > 0),
  usuario_id    TEXT,
  usuario       TEXT,
  motivo        TEXT,
  origem        TEXT,                             -- de onde veio o pedido da movimentação (tela/rotina)
  criado_em     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_mov_producao_pedido ON mov_producao(pedido_id, criado_em);

CREATE TABLE IF NOT EXISTS saldo_divergencia (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  pedido_id     TEXT NOT NULL,
  parte         TEXT NOT NULL,
  chave         TEXT NOT NULL,
  esperado      INTEGER NOT NULL,                 -- quantidade do pedido
  localizado    INTEGER NOT NULL,                 -- soma dos saldos
  detectado_em  TEXT NOT NULL DEFAULT (datetime('now')),
  resolvido_em  TEXT,
  resolvido_por TEXT,
  nota          TEXT
);
-- uma divergência ABERTA por linha (a conferência pode rodar de novo sem duplicar)
CREATE UNIQUE INDEX IF NOT EXISTS idx_saldo_divergencia_aberta ON saldo_divergencia(pedido_id, parte, chave) WHERE resolvido_em IS NULL;
