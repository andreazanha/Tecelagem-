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

## Rodada de 10/12 (retomada): pedidos ativos, regras operacionais e setores

### Pedidos auditados (cópia só de leitura dos dados reais, 88 pedidos; nada alterado na produção)

| Achado | Onde | Situação / proposta (não aplicada) |
|---|---|---|
| Quantidade de peças nas etiquetas x pedido | todos | Sem divergência |
| Texto da etiqueta diferente só no formato (ordem das medidas, código 9EP/6K no lugar da medida) | 16 pedidos (C1010 e C1013 já bipados) | Não reimprimir nem regerar; os códigos continuam valendo |
| Etiqueta com código de tamanho "4P" (cadastro hoje: 90×200) | 1 reposição (ED1103-P) | Mesma peça; manter |
| Código de cor da almofada 1040A trocado pelo da capa | a870a9, C1014 | Era da própria correção da cor; resolvido (a almofada mantém o código dela) |
| Cor OLIVE GREEN na almofada 1077A, que a capa não tem | a870a9, C1014 | **Decisão do André** |
| Itens CL5083/CL5087/CL1095 com medida no pedido e tamanho "UN" no cadastro | 58883f, 991c65, fcb880, C1004 | Cadastro do Syntech; não alterado |

### Funcionalidades conferidas nesta rodada

| Funcionalidade | Problema | Correção | Teste |
|---|---|---|---|
| Cor da almofada | Passava a levar o número de cor da capa | `cores-kit.ts`: capa decide as cores, almofada mantém o número | teste-nomes-produto |
| Etiqueta de peça de kit com "Exigir etiqueta do estoque" ligado | Tela Impressão de etiquetas imprimia antes de o kit sair do estoque | Fica de fora até separar, com aviso no rodapé | tipos e build; **não conferido na tela** |
| Cadeado do PCP | "Concluir" apagava cartão retido | `producao.ts` recusa | tipos; sem teste próprio |
| Salvar usuário sem permissão de permissões | Apagava as telas da pessoa | `catalogo.ts` mantém as telas | teste-seguranca-acessos |
| Bipagem repetida | — | Recusada (`ja_bipada`), contou 1 vez | roteiro sobre a cópia dos dados reais |
| Listas principais e conferência de 17 pedidos ativos | — | Sem erro | mesmo roteiro |
| Rotas chamadas pela tela e menus | — | Todas existem | roteiros da auditoria por setor |
| Reposição: PC duplicado, exclusão, lançamento em dobro | Confirmados | Já estão no PR 498 (outra sessão); não repetidos aqui | — |

## Relatório por setor (10/12, rodada final)

O PR 494 agora **contém o PR 498** (reposição e estoque sem duplicidade): publicar o 494 publica os dois. Onde os dois corrigiam a mesma coisa ficou uma regra só. A tabela acima ("não repetidos aqui") é anterior a essa junção.

| Setor | Testado | Corrigido | Situação | Pendente |
|---|---|---|---|---|
| Revisão (Parte 1 e 2) | Pela tela e no banco: Parte 1 fica "Revisada, espera a outra parte"; ao enviar a Parte 2 as duas vão para a Expedição | Regra no servidor (PR 498); a parte revisada continua visível na lista | Aprovado | — |
| Costura (defeito) | Pela tela e no banco: C1012 voltou para a costureira que fez | "Defeito" devolve a peça e a Costura mostra "Voltou com defeito" | Aprovado | — |
| Separação | Pela tela: etiqueta não lançada, cor errada e repetida recusadas; certa aceita; sem "liberar sem bipar" quando a etiqueta é exigida | Quem tem a tela consegue bipar | Aprovado no banco de teste | Ligar as duas proteções na produção (abaixo) |
| Impressão de etiquetas | Pela tela: antes da saída, 0 etiquetas dos kits; depois de separar 1 kit, só as 3 peças dele | Peça de kit ainda no estoque fica de fora | Aprovado | — |
| Transporte | Pela tela, com usuário só de Transporte: envio para a Braspress conferido no banco | Permissão (não volta fase, NF nem frete) e lista de transportadoras que abria escondida | Aprovado | — |
| Permissões | Testes de acesso e usuários de teste | Função de imprimir etiquetas funciona sozinha; salvar usuário não apaga as telas | Aprovado nos pontos testados | Permissões de cada funcionário real **não foram lidas**; aprovação de compra sem tela, botões sempre recusados e caixinhas sem efeito não reconferidos |
| Nomes, cores, medidas | Testes permanentes e etiquetas dos 88 pedidos da cópia | Regra única (rodadas anteriores) | Parcial | Catálogo, PDFs e romaneios não conferidos visualmente nesta rodada; peseira x manta pela largura (**decisão do André**) |
| Rastreabilidade | Cópia dos dados: sem código de peça repetido, toda bipagem com nome | — | Parcial | O registro "pronto" de Tecelagem e Passadoria não guarda o nome (ele está no "fazendo"); o C1014 foi da Costura direto à Expedição, sem registro de Revisão (causa não verificada) |
| Syntech | Testes da ponte e do servidor (simulados); nada gravado no Syntech | PR 498 | Aprovado em teste | — |
| TV, romaneios e travas (2ª rodada do PR 498) | Testes permanentes | TV conta o finalizado e enviado; romaneio não lança duas vezes; voltar de fase não pula a bipagem; quem administra usuários não amplia o próprio acesso | Aprovado em teste (não conferido na tela) | — |
| Outros | — | — | Não reconferido | Janela antiga do cartão, Reposição antiga em Produtos, telas repetidas, KT como "Produção", nome do PDF |

**Bateria final:** tipos, build e os 19 `scripts/teste-*.mjs` passaram.

### Proteções desligadas na produção (não alteradas)
- "Exigir etiqueta do estoque": nunca foi ligada (nasce desligada). Liga-se na janela da Separação, como administrador. Antes, o estoque físico precisa ter etiquetas BT lançadas, senão a separação trava.
- Bipagem obrigatória da Separação: gravada como desligada em 09/12.

### Pendente de outras frentes
- `claude/lote-completo` (envio por lote) mexe na Revisão e na Costura: precisa ser atualizada por cima deste PR, e a migração `0304_envio_origens.sql` repete o número da `0304_reposicao_sem_duplicar.sql`.
- O webhook do WhatsApp só fecha depois de configurar `zapi_webhook_segredo` (PR 498).
