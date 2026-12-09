-- Toda peca avulsa 120x180 e Manta (Peseira so ate 75 cm de largura). So codigos ainda nao bipados.
UPDATE peca_codigo SET tipo = 'Manta'
 WHERE nivel = 'peca' AND grupo IS NULL AND bipado_em IS NULL
   AND UPPER(tipo) = 'PESEIRA' AND REPLACE(REPLACE(UPPER(tamanho),' ',''),'X','×') = '120×180';
