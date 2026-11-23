-- Interruptor da ESCRITA da reposição no Syntech. DESLIGADO por padrão (0): a reposição é
-- criada no nosso sistema mas NÃO é enviada ao Syntech até a Big ligar (depois de validar
-- o conteúdo com o Sérgio). Quando ligar (1), a ponte grava como pedido de venda com
-- prazo 9 ("não gera título") + forma 5 (transferência), cliente = Big Tricot.
INSERT OR IGNORE INTO config (chave, valor) VALUES ('reposicao_syntech_ativo', '0');
