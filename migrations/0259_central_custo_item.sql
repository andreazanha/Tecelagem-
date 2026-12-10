-- Central de Produtos › Custos: itens de custo por TAMANHO, escolhidos nos cadastros que JÁ existem
-- (materiais = etiquetas/zíper/embalagem…, costura = mão de obra externa, tasseis). Só guarda a escolha e a quantidade;
-- o valor vem sempre do cadastro (muda no cadastro, muda o custo). Nada existente é alterado.
CREATE TABLE IF NOT EXISTS central_custo_item (
  id      TEXT PRIMARY KEY,
  modelo  TEXT NOT NULL,
  tam     TEXT NOT NULL,        -- tamanho normalizado (ex.: 90x200)
  tipo    TEXT NOT NULL,        -- 'material' | 'costura' | 'tassel'
  ref_id  TEXT NOT NULL,        -- material.id | costura.nome | tamanho do tassel (G/P…)
  qtd     REAL NOT NULL DEFAULT 1,
  ordem   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_central_custo_item ON central_custo_item(modelo, tam);
