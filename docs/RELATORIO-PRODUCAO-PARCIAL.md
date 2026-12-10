# Produção parcial — relatório consolidado (10/12/2026)

**Situação:** pronto em rascunho (PR 478). **Nada foi publicado, nenhum merge, nenhuma migração no banco real.** A chave `parcial_v2` está desligada.

## 1. O que foi feito, etapa por etapa

| Etapa | O que faz |
|---|---|
| 1 | Livro de saldos: quanto de cada peça está em cada setor. Histórico que não se apaga. |
| 2 | Envio parcial da Tecelagem (tudo grava junto ou nada grava). Planejamento da carga dos pedidos em andamento. |
| 3 | Envio parcial da Passadoria para o Corte. |
| 4 | Corte envia para várias costureiras, um romaneio por envio. |
| 5 | Costureira devolve em partes; o que volta entra na Revisão. |
| 6 | Revisão parcial: revisa e envia só uma parte, ou revisa sem enviar. |
| 7 | Expedição espera o pedido completo; entrega parcial só com o administrador. |
| 8 | Cada entrega parcial segue para Fiscal e Transporte com nota e volumes próprios. |
| Defeitos | Retrabalho, perda com reposição (pode ser desfeita), análise de pagamento. Romaneio original nunca é alterado sozinho. |
| Correções | Entrada automática no livro, travas no banco, voltar etapa, alterar e cancelar pedido sem apagar nada. |
| 9 | Explosão: um saldo só, separado por pedido original; liberar ou cancelar um pedido de dentro. |
| 10 | Peças de estoque (kits, pronta entrega, Edição Limitada) no mesmo pedido e no mesmo livro. |

## 2. Etapa 10 em detalhe

- **Pedido misto:** fabricação segue pelos setores; estoque vai Separação → Revisão → Expedição, sem passar pela fabricação.
- **Kit:** conta cada peça física; o código do kit não é uma peça a mais.
- **Estoque:** físico = saldo do Syntech; reservado = reservas do sistema; disponível = um menos o outro. Não foi criado um segundo estoque.
- **Reserva:** continua a regra atual (no fechamento do pedido da loja, só KT e ED). Dois pedidos disputando a última peça: só um reserva.
- **Separação:** cada peça bipada anda na hora; dá para separar em partes.
- **Pedido juntado:** a tela pede "qual pedido você está separando"; peça ou etiqueta de outro pedido mostra alerta e não confirma.
- **Alterar/cancelar:** o que não foi separado volta a ficar disponível na hora. O que já foi separado continua reservado até alguém clicar "Voltou ao estoque" (botão **Conferir estoque**).
- **Defeito:** botão **Defeito** na peça separada; a etiqueta fica bloqueada e outra peça é separada no lugar.
- **Syntech:** o sistema continua só lendo o saldo. Não dá baixa, então não existe baixa em duplicidade.

## 3. Testes

| Bateria | Resultado |
|---|---|
| Estoque (Etapa 10) — `scripts/teste-estoque.mjs` | 64 verificações, todas passaram |
| Produção parcial (etapas 2 a 9) — `scripts/teste-envio-atomico.mjs` | 225 verificações, todas passaram |
| Livro de saldos — `scripts/teste-saldos.mjs` | passou |

Cobertos: só estoque, só fabricação, misto, vários kits, peça avulsa, Edição Limitada, separação parcial, cancelamento de reserva, alteração de quantidade, disputa de estoque, código repetido, código de outro pedido, defeito, expedição completa e parcial, saldos × movimentações.

Tudo rodou em **cópias** do banco, com kit e estoque inventados para o teste.

## 4. Limitações

**Estoque**
1. Peça com defeito continua no saldo do Syntech até a Big acertar lá. Até esse acerto, o sistema pode considerar essa peça disponível.
2. Pedido que nasce no Syntech não tem reserva do sistema (o Syntech já segura o estoque).
3. Lote de fio: não existe cadastro de lote ligado à peça, então não há o que preservar.
4. Pedido juntado com "junto" e "separado" ao mesmo tempo fica na rotina antiga.
5. Na lista da Separação, pedido "junto" pode aparecer como "Separado — pronto para a Revisão" antes de bipar (texto antigo da tela). O envio é bloqueado se faltar peça.
6. Pedido em separação no momento em que a chave for ligada entra no livro automaticamente (se o card ainda estiver no Estoque).

**Explosão**
7. Não dá para cancelar um pedido de dentro se ele tiver peça de estoque/kit, peça com costureira, em retrabalho, despachada, ou se for o último.
8. Explosão já liberada não pode ser "desfeita".

**Geral**
9. Alteração que criaria uma parte nova no pedido é recusada (fazer pedido novo).
10. Voltar etapa só alcança os últimos 30 dias.
11. Fiscal e Transporte são controlados pela Expedição, fora do livro. Reposição de estoque continua na rotina antiga.
12. Romaneios antigos sem marcação de pagamento aparecem como "sem informação"; o PDF de pagamento não mostra o que já foi pago.

## 5. Riscos

- **Não testado na Cloudflare** (o acesso ao ambiente de testes está vencido), nem em tablet, celular com câmera ou etiqueta impressa.
- Só parte das telas foi conferida visualmente.
- A migração dos pedidos em andamento foi testada só em cópia.
- Mudança grande de uma vez: ligar a chave sem homologar pode travar a fábrica. Há o bloqueio de emergência, mas não volta para a rotina antiga.

## 6. Pendências antes de publicar (nesta ordem)

1. Renovar o acesso ao ambiente de testes da Cloudflare.
2. Homologar lá, com banco de teste, setor por setor, incluindo bipagem com leitor e etiqueta impressa.
3. Cópia de segurança verificada do banco real e ponto de restauração.
4. Sua autorização para: publicar, aplicar as migrações (0291 a 0297), carregar os pedidos em andamento e só então ligar a chave.

Nenhuma funcionalidade nova será iniciada antes de terminar a homologação.
