-- ENVIO PARCIAL POR PEÇAS (base) — ver docs/14-ENVIO-PARCIAL-POR-PECAS.md
-- Passo 1 (seguro/aditivo): cria a "ficha de peças por setor" + o histórico de envios parciais.
-- NÃO altera a tabela `producao` nem o fluxo atual. Enquanto ninguém usa o envio parcial,
-- estas tabelas ficam vazias e o sistema funciona exatamente como hoje.

-- Quantas peças de um pedido/parte estão EM CADA setor agora (o "card único por setor que soma").
-- Um pedido pode ter várias linhas aqui ao mesmo tempo (ex.: 50 no corte, 30 na tecelagem).
CREATE TABLE IF NOT EXISTS producao_pecas (
  pedido_id     TEXT NOT NULL,
  parte         TEXT NOT NULL,                         -- mesma convenção da `producao` (aceita sufixo #op)
  setor         TEXT NOT NULL,                         -- tecelagem | passadoria | corte | costura | revisao | ...
  pecas         INTEGER NOT NULL DEFAULT 0,            -- peças deste pedido/parte paradas NESTE setor
  status        TEXT NOT NULL DEFAULT 'aguardando',    -- aguardando | fazendo | pronto (do lote neste setor)
  iniciado_em   TEXT,
  finalizado_em TEXT,
  pausado_em    TEXT,
  pausa_seg     INTEGER NOT NULL DEFAULT 0,
  pausa_motivo  TEXT,
  operador      TEXT,
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (pedido_id, parte, setor)
);
CREATE INDEX IF NOT EXISTS idx_prodpecas_setor ON producao_pecas(setor, status);
CREATE INDEX IF NOT EXISTS idx_prodpecas_pedido ON producao_pecas(pedido_id, parte);

-- Rastreabilidade: cada envio parcial (quem mandou, quando, quantas peças, de onde p/ onde).
CREATE TABLE IF NOT EXISTS producao_envios (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  pedido_id  TEXT NOT NULL,
  parte      TEXT NOT NULL,
  de_setor   TEXT NOT NULL,
  para_setor TEXT NOT NULL,
  pecas      INTEGER NOT NULL,
  parcial    INTEGER NOT NULL DEFAULT 1,               -- 1 = envio parcial; 0 = envio do restante/total
  por_id     TEXT,
  por        TEXT,
  em         TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_prodenvios_pedido ON producao_envios(pedido_id, parte);
