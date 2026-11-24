-- AVISO PRO PCP: reposição pronta que ainda não teve ENTRADA no Syntech.
-- Guarda, por ordem de reposição (producao_op_estoque):
--   pronta_em  = quando ela ficou PRONTA (voltou pro setor 'estoque'), carimbado na 1ª vez
--                que o sistema a vê pronta. É a partir daí que o relógio do aviso conta.
--   saldo_base = o SALDO no Syntech naquele momento (soma das peças reais). Se o saldo subir
--                acima disso, a entrada foi feita → o aviso some sozinho. Se não subir até o
--                dia seguinte, provavelmente esqueceram a entrada → o PCP é avisado.
-- Só ADICIONA colunas; nada é apagado.
ALTER TABLE producao_op_estoque ADD COLUMN pronta_em TEXT;
ALTER TABLE producao_op_estoque ADD COLUMN saldo_base REAL;
