-- PAUSAR / RETOMAR a tecelagem (cronômetro). NÃO cria status novo (o card continua
-- 'fazendo', então a tela ATUAL não muda em nada). Apenas guarda:
--   pausado_em = carimbo de quando foi pausado (NULL = não está pausado / está tecendo);
--   pausa_seg  = total de segundos JÁ acumulados em pausas anteriores.
-- Tempo EFETIVO de tecimento = (finalizado_em ou agora − iniciado_em) − pausa_seg
--   (− o tempo da pausa em curso, se estiver pausado agora).
-- Só ADICIONA colunas; nada é apagado. Reversível: ignorar as colunas = comportamento de antes.
ALTER TABLE producao ADD COLUMN pausado_em TEXT;
ALTER TABLE producao ADD COLUMN pausa_seg INTEGER NOT NULL DEFAULT 0;
