-- LOTE EM ESPERA (Corte) — quando chega mais peças ao Corte e a remessa que já está lá está
-- "cortando" ou "cortada" (aguardando romaneio), a parte nova NÃO se mistura: fica nesta tabela
-- como linha separada ("A cortar"). Ao FINALIZAR o corte dela, soma na remessa já cortada.
-- Aditivo e seguro: vazia, o sistema funciona exatamente como antes.
CREATE TABLE IF NOT EXISTS producao_espera (
  pedido_id     TEXT NOT NULL,
  parte         TEXT NOT NULL,
  setor         TEXT NOT NULL,
  pecas         INTEGER NOT NULL DEFAULT 0,
  status        TEXT NOT NULL DEFAULT 'aguardando',   -- aguardando | fazendo (ao finalizar, soma e some)
  iniciado_em   TEXT,
  operador      TEXT,
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (pedido_id, parte, setor)
);
-- Marca os envios de cor que ficaram em espera (a cor só "chega" ao setor quando o lote é cortado).
ALTER TABLE producao_envios ADD COLUMN espera INTEGER NOT NULL DEFAULT 0;
