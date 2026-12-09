-- Pedido C1010 (Silva e Alves): os códigos das peças dos kits foram gerados com almofadas primeiro, mas as etiquetas
-- coladas seguem a ordem "peseira primeiro" (001 peseira, 002 e 003 almofadas, e assim por diante).
-- Ajusta SÓ o tipo/tamanho dos 18 códigos do kit, e só os que ainda NÃO foram conferidos na Expedição. Nada mais muda.
UPDATE peca_codigo SET tipo='Peseira', tamanho='90×200'
 WHERE pedido_id=(SELECT id FROM pedidos WHERE numero_erp='C1010') AND bipado_em IS NULL
   AND codigo IN ('C1010-001','C1010-004','C1010-007','C1010-010','C1010-013','C1010-016');
UPDATE peca_codigo SET tipo='Almofada', tamanho='50×50'
 WHERE pedido_id=(SELECT id FROM pedidos WHERE numero_erp='C1010') AND bipado_em IS NULL
   AND codigo IN ('C1010-002','C1010-003','C1010-005','C1010-006','C1010-008','C1010-009','C1010-011','C1010-012','C1010-014','C1010-015','C1010-017','C1010-018');
