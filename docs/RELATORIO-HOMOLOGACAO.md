# Homologação — relatório e pendências (10/12/2026)

**Endereço:** https://rolagem-de-fase-staging.andre-sellmac.workers.dev
**Situação:** PR 478 em rascunho. Sem merge, sem publicação, sem migração no banco real, chave desligada em produção.

## 1. Ambiente
- Banco novo e separado (`rolagem-de-fase-homolog`), carregado com cópia do banco real de 10/12 à 1h (exportação de 9 s, só leitura).
- Retirados da cópia: WhatsApp e seus dados, sessões, avisos, telefones e e-mails (4.848 campos).
- Sem ponte do Syntech, sem tarefas agendadas, sem e-mail; o navegador fica proibido de chamar outro servidor e os links da produção são trocados.
- O acesso à Cloudflare funciona por este computador. O código de acesso guardado no GitHub continua vencido (só afeta publicação automática do teste).

## 2. Arquitetura — o que está confirmado
| Pergunta | Resposta |
|---|---|
| Um único pedido central? | Sim. A explosão continua um pedido, com o saldo separado por pedido original. |
| Todos os setores no mesmo pedido? | Sim. |
| Livro é a fonte das quantidades? | Sim, para fabricação, kits, pronta entrega e Edição Limitada. **Fora dele:** reposição de estoque; Fiscal e Transporte (controlados pela Expedição). |
| Kanban mostra os saldos reais? | Sim; a cada abertura é conferido contra o livro. |
| Pedido novo entra sozinho? | Sim, com a chave ligada. |
| Rotina antiga movimenta pedido migrado? | Os caminhos conhecidos estão travados (sistema e banco). A revisão não achou rotina automática da ponte que mexa neles. |

## 3. Migração simulada (cópia de hoje)
| Setor | Antes | No livro |
|---|---|---|
| Tecelagem | 212 | 212 |
| Passadoria | 504 | 504 |
| Corte | 268 | 268 |

- 12 pedidos, 984 peças, 0 inconsistências; repetir não duplica; a reversão limpa tudo.
- Pedidos, itens, estoque (326), reservas (28), romaneios (2), valores e histórico: **nenhum registro alterado ou apagado**.
- Não entram: 49 cards de reposição (261 peças), 1 pronta entrega (entra sozinha ao ligar a chave).
- **Costureiras:** nenhuma peça na Costura hoje. Há romaneios antigos abertos sem pedido correspondente, não alterados; conferir com o André (detalhes na versão completa, fora do git).

## 4. Testes
| Bateria | Resultado |
|---|---|
| Produção parcial, sobre a cópia de hoje | 225 de 225 |
| Estoque e correções | 76 de 76 |
| Ponta a ponta na Cloudflare, 2 rodadas | todas as situações passaram (as falhas da 1ª eram do roteiro automático e foram refeitas na 2ª) |

## 5. Falhas encontradas e corrigidas
1. **Crítica:** dois salvando o mesmo pedido ao mesmo tempo podiam duplicar peças.
2. **Crítica:** remessa adiantada ficava presa na Passadoria/Corte até o resto alcançar.
3. Pedido juntado antigo podia não bipar mais, mesmo com a chave desligada.
4. Pedido com pronta entrega "separado" não podia ser alterado.
5. Mudança de preço em pedido do livro era descartada sem aviso.
6. Devolução ao estoque podia ficar presa se falhasse no meio.
7. Pedido com uma parte já cortada podia ficar sem romaneio ao ligar a chave.
8. Menores: peça em retrabalho gerava ajuste a cada abertura; "Cortar selecionadas" após perda; origem perdida ao desfazer perda.

## 6. Pendências

### Críticas (resolver antes de publicar)
1. **Seus testes na fábrica** (`ROTEIRO-HOMOLOGACAO.md`): leitor, impressoras, tablet e várias pessoas. Nada disso foi testado.
2. **Lentidão: resolvida na homologação** (salvar o pedido grande caiu de 14,8 s para 1,2 s; ver `DESEMPENHO-PARCIAL.md`). Falta aplicar a configuração de servidor na produção, com autorização.
3. **Carga na produção** exige a fábrica parada (`PLANO-IMPLANTACAO.md`); falta um ensaio completo desse passo a passo.

### Importantes
4. Impressos da homologação não saem marcados como teste.
5. Há ajustes de acesso de usuários a revisar (detalhes na versão completa, fora do git).
6. Peça com defeito de estoque continua no saldo do Syntech até a Big baixar lá.
7. Se falhar a gravação das etiquetas logo após alterar um pedido, elas não se acertam sozinhas.

### Limitações aceitas até aqui
- Não dá para criar parte nova num pedido do livro, cancelar de dentro da explosão um pedido com peça presa, nem desfazer explosão já liberada.
- Voltar etapa alcança 30 dias.
- Não há lote de fio ligado à peça.
- A tela de retrabalho mostra os 150 defeitos mais recentes.
- Fiscal, Transporte e reposição ficam fora do livro.

## 7. Recomendação
Não publicar ainda. Homologação **pausada** para correções urgentes no sistema atual; ver `PAUSA-HOMOLOGACAO.md`.
