# Desempenho — produção parcial, homologação (10/12/2026)

## Causa
Cada ida ao banco levava cerca de 135 ms (o sistema respondia no Brasil; o banco fica nos EUA) e o sistema fazia muitas idas, uma atrás da outra. Salvar o pedido grande: 107 idas = 14,4 s dos 14,8 s.

| Investigado | Resultado |
|---|---|
| Quantidade de consultas | Principal causa |
| Consultas repetidas | 3 por item ao calcular insumos (54 no pedido grande); 2 por produto na Separação (36); 1 por linha ao cancelar |
| Gravações uma a uma | Não: já eram em bloco |
| Reprocessamento dos saldos | Pequeno; mantido |
| Carregamento excessivo / interface | Não pesaram nos tempos medidos |
| Índices | Não eram o problema (cada consulta é rápida) |
| Distância servidor–banco | Principal fator multiplicador |

## Correções
1. Servidor posicionado junto do banco (configuração, só na homologação).
2. Consultas repetidas enviadas juntas, numa ida: mesmos comandos, mesma ordem, mesmas regras. Conferido: insumos idênticos nos 81 pedidos (801 → 127 idas).

Nenhuma validação, trava ou gravação atômica foi alterada; a tela só confirma depois de gravar.

## Tempos (mesmos pedidos, banco voltado ao mesmo ponto)
| Operação | Antes | Só servidor perto | Final | Idas ao banco |
|---|---|---|---|---|
| abrir tecelagem | 2,6 s | 0,7 s | 0,8 s | 19 → 19 |
| abrir passadoria | 2,5 s | 0,7 s | 0,7 s | 19 → 19 |
| abrir corte | 2,6 s | 0,7 s | 0,7 s | 19 → 19 |
| abrir costura | 2,5 s | 0,5 s | 0,8 s | 19 → 19 |
| abrir revisão | 2,8 s | 0,6 s | 0,5 s | 21 → 21 |
| abrir separação | 7,6 s | 1,2 s | 0,6 s | 58 → 23 |
| abrir expedição | 0,7 s | 0,2 s | 0,4 s | 5 → 5 |
| lista de pedidos | 0,5 s | 0,4 s | 0,4 s | 3 → 3 |
| abrir pedido grande | 0,4 s | 0,2 s | 0,2 s | 3 → 3 |
| salvar grande sem mudança | 8,6 s | 1,2 s | 0,4 s | 66 → 13 |
| salvar grande mudando preço | 9,4 s | 1,2 s | 0,5 s | 66 → 13 |
| salvar grande mudando quantidade | 14,8 s | 2,0 s | 1,2 s | 107 → 54 |
| criar pedido grande | 8,7 s | 1,3 s | 0,4 s | 61 → 8 |
| iniciar tecelagem | 2,2 s | 0,7 s | 0,5 s | 14 → 14 |
| envio parcial de uma cor | 3,5 s | 0,7 s | 0,7 s | 26 → 26 |
| remessa para o corte | 3,7 s | 0,7 s | 0,9 s | 28 → 28 |
| iniciar corte | 1,8 s | 0,6 s | 0,4 s | 13 → 13 |
| finalizar corte | 2,0 s | 0,4 s | 0,4 s | 13 → 13 |
| enviar à costureira | 5,0 s | 2,1 s | 2,0 s | 23 → 23 |
| retorno parcial da costura | 2,2 s | 0,4 s | 0,5 s | 16 → 16 |
| retorno total da costura | 2,7 s | 0,8 s | 0,5 s | 20 → 20 |
| iniciar revisão | 1,8 s | 0,4 s | 0,4 s | 13 → 13 |
| revisar e enviar | 3,2 s | 0,6 s | 0,7 s | 23 → 23 |
| abrir separação de kits | 3,3 s | 1,0 s | 0,8 s | 25 → 25 |
| bipar um kit | 2,8 s | 0,5 s | 0,5 s | 21 → 21 |
| cancelar pedido no livro | 6,4 s | 1,1 s | 0,9 s | 44 → 27 |

Pedido grande: 151 peças, 18 linhas. Variações de poucos décimos entre medições são normais.

## 12 pessoas ao mesmo tempo
| Ação | Metade até | 95% até | Pior |
|---|---|---|---|
| abrir tela (48) | 0,6 s | 1,3 s | 1,3 s |
| iniciar (12) | 1,0 s | 1,4 s | 1,4 s |
| enviar parcial (12) | 1,0 s | 1,2 s | 1,2 s |

Nenhum erro, nenhum saldo negativo, totais iguais antes e depois.
