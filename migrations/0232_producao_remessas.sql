-- ENVIO PARCIAL / REMESSA AVULSA (Tecelagem): registra cada "remessa" que sai de um
-- pedido pra frente (Passadoria) com PARTE das peças, enquanto o restante continua na
-- Tecelagem. Cada remessa guarda EXATAMENTE quais itens levou (produto/cor/tamanho/qtd),
-- pra o detalhe, o corte e o romaneio mostrarem só o que foi nela. A soma das remessas de
-- um pedido NUNCA passa do total (garantido no back ao criar).
-- Só CRIA tabela nova; não altera nada do que já existe. Reversível.
CREATE TABLE IF NOT EXISTS producao_remessas (
  id           TEXT PRIMARY KEY,         -- id único da remessa (rem-<uuid>)
  pedido_id    TEXT NOT NULL,            -- pedido de origem
  parte_origem TEXT NOT NULL,            -- a parte de onde saiu (ex.: parte-1)
  parte_card   TEXT NOT NULL,            -- a parte do card da remessa que anda na produção (ex.: parte-1#R1)
  seq          INTEGER NOT NULL,         -- 1ª, 2ª, 3ª remessa deste pedido/parte
  pecas        INTEGER NOT NULL DEFAULT 0,
  itens        TEXT,                     -- JSON: [{chave, produto, cor, tamanho, tipo, qtd}]
  criado_em    TEXT DEFAULT (datetime('now')),
  criado_por   TEXT
);
CREATE INDEX IF NOT EXISTS idx_prem_pedido ON producao_remessas (pedido_id, parte_origem);
CREATE INDEX IF NOT EXISTS idx_prem_card ON producao_remessas (pedido_id, parte_card);
