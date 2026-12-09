# Auditoria do tipo do produto (09/12/2026)

**Regra:** o tipo (Peseira, Manta, Almofada, Capa, Kit) vem SÓ do cadastro (nome no Syntech). Nenhuma interpretação por medida. Função única: `tipoDe` em src/classificar.ts.

## Escopo verificado
- Código inteiro (src, web, bridge, site): regras por medida removidas de classificar.ts (TAMANHO_PADRAO, tipoPorMedida), pedidos.ts (pcTipoPrincipal) e ImpressaoEtiquetas.tsx (tipoPrincipal). Busca final por esses nomes: 0 ocorrências.
- Pedidos ativos (63): nome do cadastro x medida, e itens sem tipo no nome.
- NÃO verificado ainda, um a um: conteúdo de cada PDF, etiqueta e romaneio já gerados (o código que os gera foi coberto pela busca acima).
- Fonte única criada: src/tipo-produto.ts. classificar.ts, pedidos.ts, etiquetas e a janela do pedido (JanelaPedidoCentral) usam a mesma função.
- Ainda fora da função única (só tiram o PREFIXO do nome para exibir, não decidem tipo): parte.ts, AgruparJanela.tsx, título da etiqueta; e as famílias "peseira" de estoque (loja-estoque.ts, integracao.ts), que tratam Peseira e Manta como a mesma família.

## Conflitos cadastro x medida (2)
| Pedido | Cliente | Ref | Cadastro atual | Medida | Ação |
|---|---|---|---|---|---|
| C1010 | SILVA E ALVES LTDA | ED1058-P | PESEIRA DALIA | 120X180 | Se é Manta, trocar o nome no Syntech para MANTA DALIA |
| C1014 | FRATELLI MODA CASA | 1106P | PESEIRA SIENA | 120X180 | Se é Manta, trocar o nome no Syntech para MANTA SIENA |

## Produtos sem tipo no nome (regularizar no cadastro) — 21
| Ref | Nome atual | Tamanho | Pedidos |
|---|---|---|---|
| KT1107-P | LUMI | 9EP | OP-614023, OP-E6D7E5, OP-B72558, OP-0D3CEF, OP-8AC60A, OP-D94E8D |
| QC1028-1 | PREDILETA | — | OP-57C3C6, OP-EF06A4, OP-DA3AF5, OP-C83203 |
| ED1058-P | DÁLIA | 9EP | OP-EEB2CE |
| QC1090-1 | LINEA | — | OP-6008EF, OP-73BA2B |
| QC1092-1 | ASPEN | — | OP-AC33AB |
| QC1081-1 | OTTO | — | OP-B525C3, OP-4BF309, OP-3EC2A1 |
| QC1100-1 | STANZA | — | OP-56BA6B, OP-8D6CCC, OP-A36069 |
| KC1080-1 | RICE | — | OP-BFFF4D |
| KC1088-1 | KORA | — | OP-8A6D10, OP-70C82A, OP-CC7E26 |
| KC1080-2 | RICE | — | OP-7F7DDD |
| ED1103-P | MONTANA | 4P | OP-A33AB0 |
| MC1076-2 | PÉROLA | — | OP-4FAA1D, OP-2796B1 |
| MC1078-2 | BALLS | — | OP-6AC052 |
| MC1103-2 | MONTANA | — | OP-19AD24, OP-6124DC |
| MC1091-2 | DAYTONA | — | OP-DAD7E5 |
| KT1091-C | DAYTONA | 6K | OP-820BFA, OP-A128A0, OP-31E5C0 |
| KT1078-C | BALLS | 6K | OP-2EA0EF |
| KT1103-C | MONTANA | 6K | OP-D98289, OP-782418 |
| QC1076-1 | PÉROLA | — | OP-B35BDE, OP-104CA9, OP-860839, OP-9C1BD5 |
| QC1088-1 | KORA | — | OP-6BFC09, OP-F21EB4, OP-72E8C7, OP-83BC9B |
| QC1091-1 | DAYTONA | — | OP-E38502, OP-ACA9E2, OP-CB07B5 |

Nenhum dos 21 dependia da medida para o tipo; a mudança não altera os pedidos ativos.

## Conferência dos pedidos de cliente em andamento (14 pedidos, 104 itens)
- Mesma referência com nomes diferentes: 0.
- Código de peça (peca_codigo) sem item correspondente (ref/cor): 0.
- Referências KT/ED sem receita de kit: 2 — KT1107-P (C1013) e ED1058-P (C1010). O sistema as trata como peça avulsa; confirmar no cadastro se são avulsas mesmo.
- NÃO conferido contra o cadastro Syntech (nome, cor e tamanho oficiais por referência): o usuário IA não tem permissão nas rotas de cadastro. Preciso que o André libere leitura ou rode a conferência.
