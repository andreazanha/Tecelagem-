-- Central de Produtos › Custos: parâmetros digitados pelo Master POR TAMANHO do modelo (cada tamanho é um custo).
-- valor_hora = custo da hora da tecelagem; valor_costura = mão de obra externa (costura); valor_tassel = tassel.
-- Só guarda o que o Master digita. Nada existente é alterado e nenhum valor é estimado.
CREATE TABLE IF NOT EXISTS central_custo (
  modelo         TEXT NOT NULL,
  tam            TEXT NOT NULL,     -- tamanho normalizado (ex.: 90x200)
  valor_hora     REAL,
  valor_costura  REAL,
  valor_tassel   REAL,
  atualizado_em  TEXT,
  atualizado_por TEXT,
  PRIMARY KEY (modelo, tam)
);
