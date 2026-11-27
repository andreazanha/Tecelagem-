-- R2 — Lançamento de reposição. Agrupa OPs de estoque PRONTAS num LOTE. Na R3 esse lote vira
-- um Pedido de Compra no Syntech. Aqui só registra o lote e marca as OPs como lançadas; NÃO
-- movimenta estoque (o saldo oficial continua no Syntech).
CREATE TABLE IF NOT EXISTS reposicao_lancamentos (
  id TEXT PRIMARY KEY,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  criado_por TEXT,
  total_pecas INTEGER NOT NULL DEFAULT 0,
  ops INTEGER NOT NULL DEFAULT 0,
  itens_json TEXT,
  syntech_pc_numero TEXT, -- nº do Pedido de Compra (preenchido na R3)
  integrado_em TEXT       -- quando o Pedido de Compra foi criado no Syntech (R3)
);

-- Liga a OP ao lote de lançamento (NULL = ainda aguardando lançamento).
ALTER TABLE producao_op_estoque ADD COLUMN lancamento_id TEXT;
CREATE INDEX IF NOT EXISTS idx_op_estoque_lancamento ON producao_op_estoque(lancamento_id);
