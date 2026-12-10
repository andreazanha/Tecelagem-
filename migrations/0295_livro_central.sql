-- PRODUÇÃO PARCIAL — o livro de saldos como controle central. Só ACRÉSCIMOS.
-- Travas na própria base: nenhuma rotina (antiga ou futura) consegue apagar/alterar por fora um pedido que está no livro.
-- Pedido que não está no livro não é afetado.

-- Liberação usada SÓ dentro da operação atômica de "alterar/cancelar pedido" (entra e sai no mesmo lote).
CREATE TABLE IF NOT EXISTS livro_liberacao (pedido_id TEXT PRIMARY KEY);

CREATE TRIGGER IF NOT EXISTS livro_pedido_nao_apaga BEFORE DELETE ON pedidos
WHEN EXISTS (SELECT 1 FROM saldo_producao WHERE pedido_id = OLD.id)
BEGIN SELECT RAISE(ABORT, 'no_livro_de_saldos'); END;

CREATE TRIGGER IF NOT EXISTS livro_item_nao_apaga BEFORE DELETE ON pedido_itens
WHEN EXISTS (SELECT 1 FROM saldo_producao WHERE pedido_id = OLD.pedido_id)
  AND NOT EXISTS (SELECT 1 FROM livro_liberacao WHERE pedido_id = OLD.pedido_id)
BEGIN SELECT RAISE(ABORT, 'no_livro_de_saldos'); END;

CREATE TRIGGER IF NOT EXISTS livro_item_nao_entra BEFORE INSERT ON pedido_itens
WHEN EXISTS (SELECT 1 FROM saldo_producao WHERE pedido_id = NEW.pedido_id)
  AND NOT EXISTS (SELECT 1 FROM livro_liberacao WHERE pedido_id = NEW.pedido_id)
BEGIN SELECT RAISE(ABORT, 'no_livro_de_saldos'); END;

CREATE TRIGGER IF NOT EXISTS livro_item_nao_muda BEFORE UPDATE OF produto, ref, cor_grade, tamanho, qtd, parte, kit ON pedido_itens
WHEN (OLD.produto IS NOT NEW.produto OR OLD.ref IS NOT NEW.ref OR OLD.cor_grade IS NOT NEW.cor_grade OR OLD.tamanho IS NOT NEW.tamanho
      OR OLD.qtd IS NOT NEW.qtd OR OLD.parte IS NOT NEW.parte OR OLD.kit IS NOT NEW.kit)
  AND EXISTS (SELECT 1 FROM saldo_producao WHERE pedido_id = OLD.pedido_id)
BEGIN SELECT RAISE(ABORT, 'no_livro_de_saldos'); END;

CREATE TRIGGER IF NOT EXISTS livro_card_nao_apaga BEFORE DELETE ON producao
WHEN EXISTS (SELECT 1 FROM saldo_producao WHERE pedido_id = OLD.pedido_id AND parte = OLD.parte)
  AND NOT EXISTS (SELECT 1 FROM livro_liberacao WHERE pedido_id = OLD.pedido_id)
BEGIN SELECT RAISE(ABORT, 'no_livro_de_saldos'); END;

-- o card (Kanban) só pode morar num setor onde o livro diz que há peça
CREATE TRIGGER IF NOT EXISTS livro_card_so_onde_ha_peca BEFORE UPDATE OF setor ON producao
WHEN NEW.setor IS NOT OLD.setor
  AND NEW.setor IN ('tecelagem','passadoria','corte','costura','revisao','expedicao')
  AND EXISTS (SELECT 1 FROM saldo_producao WHERE pedido_id = OLD.pedido_id AND parte = OLD.parte)
  AND NOT EXISTS (SELECT 1 FROM saldo_producao WHERE pedido_id = OLD.pedido_id AND parte = OLD.parte AND setor = NEW.setor AND qtd > 0)
BEGIN SELECT RAISE(ABORT, 'no_livro_de_saldos'); END;

-- registro de toda vez que uma tela precisou ser refeita a partir do livro
CREATE TABLE IF NOT EXISTS livro_ajuste (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  pedido_id TEXT NOT NULL,
  parte     TEXT NOT NULL,
  livro     TEXT,
  telas     TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

-- PAGAMENTO DOS ROMANEIOS: só existe registro do que alguém MARCOU como pago. Sem registro não quer dizer "não pago"
-- (romaneios anteriores a `pagamento_controle_desde` aparecem como "sem informação").
CREATE TABLE IF NOT EXISTS romaneio_pagamento (
  id            TEXT PRIMARY KEY,
  romaneio_id   TEXT NOT NULL,
  tipo          TEXT NOT NULL CHECK (tipo IN ('costura','tassel')),
  valor         REAL NOT NULL DEFAULT 0,
  pago_por      TEXT,
  pago_em       TEXT NOT NULL DEFAULT (datetime('now')),
  desfeito_em   TEXT,
  desfeito_por  TEXT,
  desfeito_motivo TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_rom_pago_unico ON romaneio_pagamento(romaneio_id, tipo) WHERE desfeito_em IS NULL;
INSERT OR IGNORE INTO config (chave, valor) VALUES ('pagamento_controle_desde', date('now'));
