-- EDIÇÃO LIMITADA (código que começa com ED): o Master decide QUANDO entra no catálogo. Produto ED novo fica
-- escondido até ele decidir (publicar agora, programar data/hora, deixar aguardando ou retirar).
-- A visibilidade continua sendo a mesma lista de liberados (catalogo_liberado_ref); aqui só fica a decisão/agenda.
CREATE TABLE IF NOT EXISTS catalogo_ed (
  ref       TEXT PRIMARY KEY,
  estado    TEXT NOT NULL,        -- 'programado' | 'publicado' | 'retirado' | 'aguardando'
  entra_em  TEXT,                 -- UTC (YYYY-MM-DD HH:MM:SS), só quando programado
  por       TEXT,
  em        TEXT
);
-- O que JÁ APARECE hoje continua no catálogo: se a trava "produto novo aguardando" está desligada, todos os ED atuais
-- estão visíveis e entram como liberados. Se está ligada, nada muda (o que está escondido continua escondido).
INSERT OR IGNORE INTO catalogo_liberado_ref (ref, liberado_em, liberado_por)
  SELECT ref, datetime('now'), 'migracao-ed' FROM erp_produtos
   WHERE UPPER(TRIM(COALESCE(ref,''))) GLOB 'ED[0-9]*'
     AND COALESCE((SELECT valor FROM config WHERE chave='catalogo_aguardando_ativo'),'') <> '1';
