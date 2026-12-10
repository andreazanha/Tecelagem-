# Envio parcial = lote completo (regra permanente do André, 10/12/2026)

## A regra
- Envio parcial entre setores é **só por lote completo**. Lote = a linha do pedido: **referência/modelo + peça + tamanho + cor**
  (com tassel é outro lote), **dentro do pedido e da parte** (origem). Nunca se juntam lotes de pedidos diferentes só por serem iguais.
- Ninguém **digita nem fraciona** quantidade de envio. A pessoa marca o lote (ou deixa onde está); a quantidade vem do pedido.
- O romaneio de costura sai dos lotes enviados, com as quantidades reais e os valores cadastrados. No envio completo, "Editar itens"
  só **acrescenta serviços do cadastro**; as linhas dos produtos ficam travadas.
- Explosão: a produção segue agrupada, e cada envio guarda quanto é de cada pedido original (coluna `origens`, migração 0304).
  Separar um pedido da explosão só enquanto as peças estão todas no mesmo setor.
- Um pedido pode ir para várias costureiras; **cada lote vai inteiro para uma só**.
- Bipagem individual, defeito, perda e divergência física **não são envio**: têm tratamento próprio e rastreável.

## Telas
Caixa de seleção, linha inteira clicável e destacada, **Selecionar todos**, **Limpar seleção**, quantidade só leitura,
resumo "lotes / peças que vão / peças que ficam" e botões no rodapé fixo.
- Tecelagem: "Enviar parcial" (`TecelagemNova.tsx`).
- Corte: "Enviar parcial" para a costureira (`RomaneioModal` em `pages/Romaneios.tsx`).
- Passadoria, Costura e Revisão enviam o cartão (ou a remessa) inteiro: não há quantidade para escolher.

## Servidor (a trava de verdade)
- `POST /producao/:pedido/:parte/enviar-parcial`: exige o lote (`rotulo`); a quantidade é calculada do pedido; número diferente
  é recusado (`lote_inteiro`); grava tudo num batch cuja 1ª instrução derruba o envio repetido; do Corte não sai por aqui (`use_romaneio`).
- `POST /romaneios/:id` (Corte → Costura, `src/corte-envio.ts`): cada lote exige a quantidade disponível exata; lote repetido é
  recusado; serviço extra precisa existir no cadastro e não altera a linha dos produtos (`quantidade_travada`); romaneio e movimentação no mesmo batch (`romaneio_linhas`).
- Testes: `node scripts/teste-corte-envio.mjs`.

## Quem criar um envio novo
Reaproveite essas duas rotas ou repita as mesmas travas no servidor. Campo de quantidade em transferência entre setores é proibido.
A produção parcial (PR 478, `parcial_v2` desligada) foi adaptada a esta regra na branch `claude/parcial-etapa2-lote`
(sem publicar; falta conferir as telas dela no sistema rodando antes de ligar).
