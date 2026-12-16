-- C1009 (ARTELASSE): o romaneio foi lançado, baixado e revisado no pedido ERRADO; as peças nunca saíram do Corte.
-- Pedido do André em 16/12/2026: voltar o pedido ao Corte, excluir o romaneio C1009 (nada a pagar) e liberar as 45 peças
-- para novo envio. Só age se o pedido ainda estiver como foi conferido (Expedição aguardando, romaneio não pago, nada bipado).
INSERT INTO pedido_historico (pedido_id, tipo, descricao, antes, depois, usuario)
SELECT '8a20983d-b3c7-479b-a356-20b2d892b35c', 'ajuste_desenvolvimento',
  'Ajuste feito pelo desenvolvimento a pedido de André: pedido lançado por engano (não foi costurado). Romaneio C1009 (Silvia, 45 peças, R$ 192,00; gerado por Natalia 11/12, retorno por João 14/12, revisão por Betania 14/12) excluído e pedido devolvido ao Corte.',
  'Expedição', 'Corte', 'André'
WHERE EXISTS (SELECT 1 FROM producao WHERE pedido_id='8a20983d-b3c7-479b-a356-20b2d892b35c' AND parte='parte-unica' AND setor='expedicao' AND status='aguardando')
  AND NOT EXISTS (SELECT 1 FROM pagamento_itens WHERE ref='rom:8a20983d-b3c7-479b-a356-20b2d892b35c')
  AND NOT EXISTS (SELECT 1 FROM peca_codigo WHERE pedido_id='8a20983d-b3c7-479b-a356-20b2d892b35c' AND bipado_em IS NOT NULL);
UPDATE romaneios_costura SET excluido=1, retornou=0, data_retorno_real=NULL, retorno_por=NULL, retorno_em=NULL, rev_status=NULL, rev_por=NULL, rev_inicio=NULL, rev_fim=NULL, updated_at=datetime('now')
 WHERE pedido_id='8a20983d-b3c7-479b-a356-20b2d892b35c' AND pagamento_id IS NULL AND EXISTS (SELECT 1 FROM producao WHERE pedido_id='8a20983d-b3c7-479b-a356-20b2d892b35c' AND parte='parte-unica' AND setor='expedicao' AND status='aguardando')
  AND NOT EXISTS (SELECT 1 FROM pagamento_itens WHERE ref='rom:8a20983d-b3c7-479b-a356-20b2d892b35c')
  AND NOT EXISTS (SELECT 1 FROM peca_codigo WHERE pedido_id='8a20983d-b3c7-479b-a356-20b2d892b35c' AND bipado_em IS NOT NULL);
DELETE FROM romaneio_linhas WHERE pedido_id='8a20983d-b3c7-479b-a356-20b2d892b35c' AND romaneio_id='8a20983d-b3c7-479b-a356-20b2d892b35c' AND EXISTS (SELECT 1 FROM producao WHERE pedido_id='8a20983d-b3c7-479b-a356-20b2d892b35c' AND parte='parte-unica' AND setor='expedicao' AND status='aguardando')
  AND NOT EXISTS (SELECT 1 FROM pagamento_itens WHERE ref='rom:8a20983d-b3c7-479b-a356-20b2d892b35c')
  AND NOT EXISTS (SELECT 1 FROM peca_codigo WHERE pedido_id='8a20983d-b3c7-479b-a356-20b2d892b35c' AND bipado_em IS NOT NULL);
DELETE FROM expedicao WHERE pedido_id='8a20983d-b3c7-479b-a356-20b2d892b35c' AND status='aguardando' AND EXISTS (SELECT 1 FROM producao WHERE pedido_id='8a20983d-b3c7-479b-a356-20b2d892b35c' AND parte='parte-unica' AND setor='expedicao' AND status='aguardando')
  AND NOT EXISTS (SELECT 1 FROM pagamento_itens WHERE ref='rom:8a20983d-b3c7-479b-a356-20b2d892b35c')
  AND NOT EXISTS (SELECT 1 FROM peca_codigo WHERE pedido_id='8a20983d-b3c7-479b-a356-20b2d892b35c' AND bipado_em IS NOT NULL);
DELETE FROM producao_pecas WHERE pedido_id='8a20983d-b3c7-479b-a356-20b2d892b35c' AND parte='parte-unica' AND EXISTS (SELECT 1 FROM producao WHERE pedido_id='8a20983d-b3c7-479b-a356-20b2d892b35c' AND parte='parte-unica' AND setor='expedicao' AND status='aguardando')
  AND NOT EXISTS (SELECT 1 FROM pagamento_itens WHERE ref='rom:8a20983d-b3c7-479b-a356-20b2d892b35c')
  AND NOT EXISTS (SELECT 1 FROM peca_codigo WHERE pedido_id='8a20983d-b3c7-479b-a356-20b2d892b35c' AND bipado_em IS NOT NULL);
INSERT INTO producao_pecas (pedido_id, parte, setor, pecas, status, iniciado_em, finalizado_em, pausa_seg, operador)
SELECT '8a20983d-b3c7-479b-a356-20b2d892b35c', 'parte-unica', 'corte', 45, 'pronto', '2026-12-10 13:11:35', '2026-12-10 13:11:47', 0, 'Natalia' WHERE EXISTS (SELECT 1 FROM producao WHERE pedido_id='8a20983d-b3c7-479b-a356-20b2d892b35c' AND parte='parte-unica' AND setor='expedicao' AND status='aguardando')
  AND NOT EXISTS (SELECT 1 FROM pagamento_itens WHERE ref='rom:8a20983d-b3c7-479b-a356-20b2d892b35c')
  AND NOT EXISTS (SELECT 1 FROM peca_codigo WHERE pedido_id='8a20983d-b3c7-479b-a356-20b2d892b35c' AND bipado_em IS NOT NULL);
INSERT INTO producao_eventos (pedido_id, parte, setor, status, operador, agente, fora_setor, suspeito)
SELECT '8a20983d-b3c7-479b-a356-20b2d892b35c', 'parte-unica', 'corte', 'pronto', 'Natalia', 'André', 0, 0 WHERE EXISTS (SELECT 1 FROM producao WHERE pedido_id='8a20983d-b3c7-479b-a356-20b2d892b35c' AND parte='parte-unica' AND setor='expedicao' AND status='aguardando')
  AND NOT EXISTS (SELECT 1 FROM pagamento_itens WHERE ref='rom:8a20983d-b3c7-479b-a356-20b2d892b35c')
  AND NOT EXISTS (SELECT 1 FROM peca_codigo WHERE pedido_id='8a20983d-b3c7-479b-a356-20b2d892b35c' AND bipado_em IS NOT NULL);
-- por último: muda o cartão (as linhas acima dependem de ele ainda estar na Expedição)
UPDATE producao SET setor='corte', status='pronto', pecas=45, operador='Natalia', iniciado_em='2026-12-10 13:11:35', finalizado_em='2026-12-10 13:11:47', pausado_em=NULL, pausa_seg=0
 WHERE pedido_id='8a20983d-b3c7-479b-a356-20b2d892b35c' AND parte='parte-unica' AND EXISTS (SELECT 1 FROM producao WHERE pedido_id='8a20983d-b3c7-479b-a356-20b2d892b35c' AND parte='parte-unica' AND setor='expedicao' AND status='aguardando')
  AND NOT EXISTS (SELECT 1 FROM pagamento_itens WHERE ref='rom:8a20983d-b3c7-479b-a356-20b2d892b35c')
  AND NOT EXISTS (SELECT 1 FROM peca_codigo WHERE pedido_id='8a20983d-b3c7-479b-a356-20b2d892b35c' AND bipado_em IS NOT NULL);
