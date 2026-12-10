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
