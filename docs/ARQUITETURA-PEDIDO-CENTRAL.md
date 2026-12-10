# Análise: o pedido central e o livro de saldos (09/12/2026)

Análise pedida pelo André. Nada foi reestruturado.

## Onde as quantidades ficam hoje
| Onde | O que guarda |
|---|---|
| `pedido_itens` | o que foi vendido (quantidade comercial) |
| `saldo_producao` / `mov_producao` | livro: peças por linha, setor e situação + histórico |
| `producao_pecas` | peças por setor (o que as telas mostram) |
| `producao` | o card do Kanban: setor, situação, total, operador, cronômetro |
| `producao_espera`, `producao_envios` | lote esperando corte; onde cada linha está |
| `peca_codigo` | códigos de barras |

## Respostas
- **O livro atende integralmente?** Não ainda. Ele decide os movimentos dos pedidos que estão nele (Tecelagem até Expedição), mas:
  1. **Pedido novo não entra no livro sozinho.** Só existe a carga dos pedidos em andamento (`scripts/planejar-migracao-saldos.mjs`). Impede a ativação.
  2. Fiscal e Transporte são controlados fora dele (entregas parciais); separação/pronta entrega, reposição de estoque e explosões ainda não.
- **Fonte única?** Para decidir movimento de pedido no livro, o livro. As telas ainda leem cópias (`producao_pecas`, `producao`, `producao_envios`), gravadas junto, na mesma operação.
- **Todos os setores usam o mesmo pedido?** Sim (`pedido_id`). Partes 1/2 e desmembramentos viram cards diferentes do mesmo pedido.
- **Telas derivadas dos saldos?** Só Revisão (aba), Costureiras no Corte, Expedição, retrabalho e perdas. Quadros dos setores: das cópias.
- **Ainda há movimento do pedido inteiro?** Sim, para quem não está no livro. No livro, "Enviar" na Tecelagem/Passadoria move todas as peças daquele setor.
- **Kanban e livro podem divergir?** Sim, por rotinas que não olham o livro:
  - editar os itens do pedido (`PUT /api/pedidos/:id`);
  - excluir pedido, "voltar para conferir" e ações de OP em `integracao.ts` (apagam o card e deixam o livro);
  - limpeza (`limpeza.ts`), que não conhece as tabelas novas.
  Existe conferência (`GET /api/saldos/:pedido/conferencia`), mas é manual e sem tela.

## Proposta (a aprovar, nesta ordem)
1. Pedido novo entrar no livro ao entrar na produção.
2. Travar edição/exclusão/volta de pedido que já está no livro (ou ajustar o livro junto, com autorização).
3. Quadros dos setores calculados a partir do livro; o card guarda só prioridade, operador e tempo.
4. Conferência automática diária com aviso de divergência.

## Correções aplicadas (PR 478, ainda não publicadas) — migração 0295
- **Entrada automática:** pedido novo liberado pelo PCP entra no livro uma única vez (`src/entrada-livro.ts`).
- **Telas pelo livro:** a cada abertura do quadro, o que as telas mostram é conferido e, se diferir, refeito pelo livro (registro em `livro_ajuste`).
- **Travas na base:** pedido no livro não pode ser apagado, voltar para conferência nem ir para setor sem peça. Itens só mudam pela operação de alteração abaixo.
- **Voltar etapa** (`/api/voltar`, permissão "Voltar etapa", botão em cada setor): desfaz um envio dos últimos 30 dias enquanto as peças continuam no destino. Envio à costureira cancelado deixa o romaneio excluído (guardado). Recusa romaneio pago, com nota fiscal ou peça já bipada.
- **Alterar pedido** (`src/alterar-livro.ts`): aumento entra na Tecelagem; redução sai como `cancelado`, das menos trabalhadas para as mais. Peça na costureira, em retrabalho ou despachada não sai. Etiquetas são acertadas.
- **Excluir pedido** no livro vira cancelamento: some das telas, histórico e romaneios ficam.
- **Limites:** item que criaria outra parte (outro tipo de peça) ou mexeria em KIT é recusado: lançar pedido novo.
- **Perda:** pode ser desfeita enquanto a reposição não andou e não há pagamento/desconto; também na Expedição (antes do despacho), com opção de conserto.
- **Costureiras na ativação:** o envio é ligado ao romaneio já existente; dúvida = conferência manual (o pedido inteiro fica fora).
- **Pagamento:** "serviço" (voltou ou não) separado de "pagamento" (marcado pelo administrador). Antigos sem marcação: "sem informação".

## Ainda na rotina antiga (inteiros, sem controle em dobro)
Reposição de estoque, pronta entrega/KIT (Etapa 10), Fiscal/Transporte (controlados pela Expedição).

## Ordem de ativação
1. Aplicar as migrações. 2. Planejar e rodar a carga dos pedidos em andamento. 3. Só então ligar a chave `parcial_v2`.

## Etapa 9 — Explosão no livro (migração 0296, não publicada)
- A explosão continua sendo UM pedido consolidado (agrupamento operacional). O saldo é um só, e a chave da linha leva o pedido original ("…¦@1001"): não existe segundo saldo. Regra única em src/linhas-pedido.ts.
- Cada pedido original é COPIADO ao explodir (tabela explosao_origem: número, cliente, datas, itens). Os registros originais continuam sendo retirados das listas, como antes (não ficam dois pedidos vivos, para não contar em dobro).
- Tecelagem/Passadoria trabalham por cor/produto somado (o envio leva a cor de todos os pedidos); Corte, Costura, Revisão, perda, defeito e voltar etapa mostram e movem por pedido.
- Etiquetas: cada código sabe o pedido (peca_codigo.origem) e a etiqueta da Expedição imprime "Ped. N".
- Liberar um pedido completo: administrador, com todas as peças dele bipadas; é uma entrega parcial com o número do pedido (Fiscal próprio).
- Cancelar um pedido de dentro: botão Explosões. Recusa se tiver peça presa (costureira, retrabalho, despachada), se tiver KIT, ou se for o único que ainda falta sair.
- Explosões em andamento entram pela mesma migração (itens com origem); o que não fechar fica fora, na rotina antiga, para conferência manual.
- Depois de liberada pelo PCP, a explosão não pode mais ser "desfeita" (está no livro). Antes de liberar, pode.

## Etapa 10 — Peças de estoque no livro (migração 0297, não publicada)
- `src/estoque-livro.ts`: partes `pronta-entrega*` entram no setor `estoque`, uma linha por peça física (nunca o kit pai). Caminho: estoque → revisão → expedição.
- Quem move é a bipagem (`sincronizarSeparacao`: um movimento por peça, id fixo). Nada de segundo estoque: `erp_estoque` + `erp_reserva` + `peca_codigo`.
- Explosão: separar/bipar exige `origem`; peça ou etiqueta de outro pedido é recusada.
- Alterar/cancelar (`planejarEstoque`): libera a reserva do que não foi separado; o separado vira pendência em `estoque_pendencia` e segue reservado até conferir.
- Defeito de peça de estoque: `/api/estoque-pedido/:pedido/defeito` (não usa retrabalho).
- Syntech: somente leitura.
- Relatório consolidado: `docs/RELATORIO-PRODUCAO-PARCIAL.md`. Teste: `scripts/teste-estoque.mjs`.
