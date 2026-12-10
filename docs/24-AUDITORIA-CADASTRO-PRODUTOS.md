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

## Cor de kit (regra do André, 10/12/2026): vem das peças, não do código pai

`src/cores-kit.ts`. Reavaliação dos 27 casos (kit com cor que uma peça não tem no próprio cadastro):

- **17 saem** (a peça final realmente não tem): HONEY GOLD nos 6 kits 1092; GRAFITE MESCLA nos 10 kits 1076; AREIA no `QA1080-2`.
- **10 continuam** porque quem não tem a cor é a almofada, e a composição dela é a capa, que tem: MARÉ (1082), HONEY GOLD (1090), VERDE ESCURO (`MA1076-2`).
- **50 combinações kit x cor passam a existir** (as peças têm, o código pai não): ex. VERDE ESCURO nos kits Pérola, MARINHO (1078), BEGE NOVO e GOLDEN (1080), GRAFITE MESCLA (1088), COBRE (1028).
- Catálogo: a lista de cores continua sendo por anúncio; o tamanho sem a cor fica sem saldo (bloqueado), como antes.
- Pedidos, etiquetas e PDFs já gravados não mudam.

**A confirmar:** a almofada herdar a cor da capa é leitura de "almofada = capa + enchimento". Se a regra for o cadastro do código `-A`, os 10 casos saem também.

## MA1076-2 (KIT PÉROLA MANTA +50X50 C/ ENCHIMENTO) — verde escuro

Com a regra acima aparece liberado (peseira `KT1076-P` e capa `KT1076-C` têm a cor). O código `29631` citado não existe em `erp_produtos`.

## Cadastro do Syntech a revisar (o programa não deve adivinhar)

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
