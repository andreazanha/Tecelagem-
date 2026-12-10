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

**Confirmado pelo André:** a almofada herda a cor da capa (composição ou capa de mesma referência).

## Impacto nos dados reais (10/12/2026, só leitura)

- Itens de pedido (292, 62 de kit) e etiquetas de peça (1.824) e de reposição (446): **nenhum** com cor que a regra recuse.
- Saldo: só duas linhas negativas (-1) de kit em cor que deixa de existir: `QA1080-2` AREIA e `KC1092-1` HONEY GOLD. Não alteradas.
- Almofadas sem composição, cujas cores passam a ser as da capa:
  - perdem: `1040A` (9 cores), `1061A` (MESCLA COLOSSO e RIVIERA), `1077A` (OLIVE GREEN), `ED1040-A` (BEGE NOVO), `ED1090-A` (TERRACOTA);
  - ganham: `1075A` e `1058A` (MESCLAS), `ED1058-A`, `ED1108-A`.
  - O pedido C1014 tem `1077A` OLIVE GREEN: **continua como está**; só pedido novo nessa cor deixa de ser aceito.
- `1108A` e `TESTE ALMOFADA MONTANA` não têm capa de mesma referência: seguem com o próprio cadastro.

## Teste do fluxo inteiro

`scripts/teste-fluxo-completo.mjs` (roda antes de publicar): ponte grava cadastro e composição → catálogo → reposição → pedido da loja →
fila do Syntech (peça por peça) → PDFs → produção → Expedição → bipagem (sem contar duas vezes, reimpressão mantém o código).

**Não coberto:** se a gravação do Syntech aceita item numa cor que a peça não tem no cadastro (ex.: almofada na cor da capa). Só dá para
confirmar na ponte, com o Syntech. Antes desta mudança isso já acontecia quando o código pai tinha a cor.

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
- Separação manual (bipagem de saída do estoque) não está no teste de ponta a ponta; tem teste próprio de saldos e expedição.
