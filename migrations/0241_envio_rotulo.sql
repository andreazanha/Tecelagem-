-- ENVIO PARCIAL — guardar QUAL cor (rótulo) foi enviada em cada envio parcial.
-- Regra do André: o parcial é por COR COMPLETA (termina uma cor, manda a cor inteira
-- pra frente). Este rótulo registra a cor enviada (rastreabilidade + a tela saber
-- quais cores já foram). Aditivo e seguro.
ALTER TABLE producao_envios ADD COLUMN rotulo TEXT;
