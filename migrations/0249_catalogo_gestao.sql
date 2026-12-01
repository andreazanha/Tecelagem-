-- GESTÃO DE CATÁLOGOS (etapa 2): produto NOVO do Syntech fica "aguardando configuração" e NÃO aparece nos catálogos
-- externos (representante/cliente) até o Master liberar. Tudo o que já existe hoje entra como LIBERADO (nada some).
-- Chave = código (ref) do produto. Quem não está aqui = aguardando. Só vale com a chave catalogo_aguardando_ativo=1.
CREATE TABLE IF NOT EXISTS catalogo_liberado_ref (
  ref         TEXT PRIMARY KEY,
  liberado_em TEXT,
  liberado_por TEXT
);
INSERT OR IGNORE INTO catalogo_liberado_ref (ref, liberado_em, liberado_por)
  SELECT ref, datetime('now'), 'migracao' FROM erp_produtos WHERE ref IS NOT NULL AND ref <> '';

-- Categorias e coleções (organização comercial dos modelos) + a escolha de cada modelo. Chave do modelo = número do
-- modelo no código do Syntech (ex.: 1092). Só organização: não muda o que o catálogo mostra hoje.
CREATE TABLE IF NOT EXISTS catalogo_categoria (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  nome   TEXT NOT NULL,
  ordem  INTEGER NOT NULL DEFAULT 0,
  ativa  INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS catalogo_colecao (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  nome   TEXT NOT NULL,
  ordem  INTEGER NOT NULL DEFAULT 0,
  ativa  INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS catalogo_modelo (
  modelo        TEXT PRIMARY KEY,
  categoria_id  INTEGER,
  colecao_id    INTEGER,
  atualizado_em TEXT,
  atualizado_por TEXT
);

-- liga a regra (por último, depois de popular a lista de liberados)
INSERT INTO config (chave, valor, atualizado_em) VALUES ('catalogo_aguardando_ativo', '1', datetime('now'))
  ON CONFLICT(chave) DO UPDATE SET valor='1', atualizado_em=datetime('now');
