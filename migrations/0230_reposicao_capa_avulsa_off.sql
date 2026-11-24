-- REPOSIÇÃO — capas avulsas DESLIGADAS (não aparecem como opção de reposição avulsa).
-- Regra do André: a capa avulsa 55×35 NÃO precisa de reposição (o tamanho segue existindo nos
-- kits e na venda — só não entra como peça avulsa a repor). É CONFIG (não regra fixa no código):
-- a lista guarda a MEDIDA só com dígitos ("5535" = 55×35). Pra ligar/desligar outra capa avulsa no
-- futuro, é só editar essa lista — sem mexer no código. Vazia = todas as capas avulsas aparecem.
INSERT OR IGNORE INTO config (chave, valor) VALUES ('reposicao_capa_avulsa_off', '["5535"]');
