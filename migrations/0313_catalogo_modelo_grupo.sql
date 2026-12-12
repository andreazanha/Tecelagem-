-- Gestão de Catálogos por grupo (Normal, ED, KT, CL, PE): configuração do modelo independente em cada grupo.
-- Só acrescenta. O que já existe em `catalogo_modelo` não é alterado nem apagado; enquanto um grupo não tiver linha
-- aqui, ele continua valendo o valor antigo (a cópia para os outros grupos é feita no momento em que um deles muda).
CREATE TABLE IF NOT EXISTS catalogo_modelo_grupo (
  grupo          TEXT NOT NULL,             -- normal | ed | kt | cl | pe
  modelo         TEXT NOT NULL,             -- mesmo "modelo" de catalogo_modelo (número do modelo, em minúsculas)
  categoria_id   INTEGER,                   -- catalogo_categoria.id; NULL = sem categoria comercial própria
  colecao_id     INTEGER,                   -- catalogo_colecao.id
  atualizado_em  TEXT,
  atualizado_por TEXT,
  PRIMARY KEY (grupo, modelo)
);
