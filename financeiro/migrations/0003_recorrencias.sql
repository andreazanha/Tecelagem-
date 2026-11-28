-- Contas fixas (recorrentes): o modelo que repete todo mês. O sistema gera a
-- conta do mês a partir daqui (ver gerarRecorrencias no backend). Idempotente:
-- a conta gerada guarda recorrencia_id + competencia e nunca duplica.
CREATE TABLE IF NOT EXISTS recorrencias (
  id             TEXT PRIMARY KEY,
  descricao      TEXT NOT NULL,
  credor_id      TEXT,
  credor_nome    TEXT,
  categoria_id   TEXT,
  categoria_nome TEXT,
  valor          REAL NOT NULL DEFAULT 0,   -- valor padrão (contas que variam, o usuário ajusta no mês)
  dia_vencimento INTEGER NOT NULL DEFAULT 1, -- dia do mês (1..31; ajusta pro último dia quando o mês não tem)
  conta_bancaria_id TEXT,
  observacao     TEXT,
  ativo          INTEGER NOT NULL DEFAULT 1,
  criado_em      TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Liga a conta gerada ao seu modelo (e permite a checagem de duplicidade por competência).
ALTER TABLE contas_pagar ADD COLUMN recorrencia_id TEXT;
CREATE INDEX IF NOT EXISTS idx_cp_recorrencia ON contas_pagar(recorrencia_id, competencia);
