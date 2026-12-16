-- C1008: a peça acrescentada em 16/12/2026 (C1008-061) entrou com o nome do catálogo ("Manta savana - Quenia")
-- e aparecia numa linha separada. Passa a ter o nome do item do pedido de produção. O código não muda.
INSERT INTO pedido_historico (pedido_id, tipo, descricao, usuario)
SELECT 'c88bcd97-4755-4828-9395-dce75c76e267', 'ajuste_desenvolvimento',
       'Nome da peça C1008-061 corrigido de "Manta savana - Quenia" para "MANTA SAVANA 1.20X1.80 COM TASSEL" (mesma peça e mesmo código), a pedido do André', 'André'
 WHERE EXISTS (SELECT 1 FROM peca_codigo WHERE codigo='C1008-061' AND pedido_id='c88bcd97-4755-4828-9395-dce75c76e267' AND produto='Manta savana - Quenia');
UPDATE peca_codigo SET produto='MANTA SAVANA 1.20X1.80 COM TASSEL', tipo='MANTA'
 WHERE codigo='C1008-061' AND pedido_id='c88bcd97-4755-4828-9395-dce75c76e267' AND produto='Manta savana - Quenia';
