# Auditoria do cadastro de produtos (10/12/2026) — etapa 1

Dados de produção lidos **somente com SELECT**. Nada foi alterado no banco, no estoque ou no Syntech.

## Conferido

| Item | Quantidade |
|---|---|
| Referências no cadastro (ativas) | 367 (360) |
| Referências com composição de kit | 128 |
| Combinações cor × tamanho (ativas) | 11.598 |
| Pedidos / itens | 92 / 292 |
| Etiquetas de peça e de kit (pedidos com etiqueta) | 1.954 (64) |

Pedidos x etiquetas: **nenhuma** divergência de quantidade, cor ou produto encontrada.

## Corrigido no programa (regra única em `src/nomes-produto.ts`)

- Grade de reposição: colunas com tipo + medida (kit mostrava só a medida; avulso, nome + medida).
- Código de tamanho no lugar da medida (`KT1107-P` "9EP" = 120×180): grade e etiquetas novas mostram a medida.
  Etiquetas já coladas continuam valendo (a bipagem compara pelo código e pela medida). Nada gravado foi alterado.
- Duas cópias de "código → medida" (troca de item e bipagem) viraram `src/medida-cadastro.ts`.
- Teste permanente `scripts/teste-nomes-produto.mjs`, incluído na verificação antes de publicar.

## MA1076-2 (KIT PÉROLA MANTA +50X50 C/ ENCHIMENTO) — verde escuro

- No cadastro, o kit tem VERDE ESCURO; a **almofada `KT1076-A` não tem** (a capa `KT1076-C` e a peseira `KT1076-P` têm).
- Na grade de reposição / estoque pronto o verde escuro **aparece liberado** (reposição é por capa).
- Falta a imagem para saber em qual tela aparece bloqueado. O código `29631` não foi encontrado em `erp_produtos`.

## Cadastro do Syntech a revisar (o programa não deve adivinhar)

- Cor do kit sem cadastro na peça (27 casos): Pérola (`KT1076-A` sem VERDE ESCURO; `KT1076-P` sem GRAFITE MESCLA),
  Celine/1082 (`KT1082-A` sem MARÉ), 1092 e 1090 (HONEY GOLD), 1080 (AREIA).
- 17 kits sem composição (Pipoca `QC/QA/KC/KA1077`, vários kits ED): não dá para explodir em peças.
- `QA1076-2` diz "c/ enchimento" mas a composição leva capa.
- `1078A` aponta para `1078C` sem tamanho.
- Produtos sem medida (só "UN"): `CL1095`, `CL5083`, `CL5087` e outros; 9 ativos sem nenhum tamanho.
- 32 nomes de cor com mais de um código (ex.: AVELÃ 28/185/164): identificar sempre pelo código.

## Pendente de decisão

1. Etiqueta de peça de kit sai com a referência do **kit** (`MA1076-2`), não a do componente (`KT1076-A`). Mudar afeta
   a conferência da expedição; precisa de aprovação.
2. `pcTipoPrincipal` (`src/routes/pedidos.ts`) ainda classifica peseira/manta pela **largura** quando o nome da peça não
   diz o tipo. Qual é o nome certo da peça 90×200 do kit "MANTA": peseira ou manta?

## Ainda não feito

- Levar a regra única para catálogos, montagem de pedido, PDFs, romaneios e relatórios (`parseKit` e `tipoPeca`
  duplicados em `src/routes/integracao.ts` e `src/loja-estoque.ts`).
- Teste de ponta a ponta no navegador (sincronização → pedido → documentos → separação → bipagem).
