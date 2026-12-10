-- EXPLOSÃO no livro de saldos. Só ACRÉSCIMOS.
-- Cada peça física passa a saber de qual pedido original é (vazio = pedido que não é explosão, ou ainda não atribuído).
ALTER TABLE peca_codigo ADD COLUMN origem TEXT;
-- Entrega de um pedido de dentro da explosão: qual pedido saiu.
ALTER TABLE entrega_parcial ADD COLUMN origem TEXT;
-- Cópia do pedido ORIGINAL como ele era ao entrar na explosão (e o registro de quando um deles é cancelado).
CREATE TABLE IF NOT EXISTS explosao_origem (
  explosao_id        TEXT NOT NULL,
  origem             TEXT NOT NULL,               -- número do pedido original
  pedido_original_id TEXT,
  cliente            TEXT,
  pedido_json        TEXT,
  itens_json         TEXT,
  criado_em          TEXT NOT NULL DEFAULT (datetime('now')),
  cancelado_em       TEXT,
  cancelado_por      TEXT,
  motivo             TEXT,
  PRIMARY KEY (explosao_id, origem)
);
CREATE INDEX IF NOT EXISTS idx_explosao_origem_numero ON explosao_origem(origem);
