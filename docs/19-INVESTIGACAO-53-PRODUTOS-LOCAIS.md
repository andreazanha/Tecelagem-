# Investigação dos 53 produtos locais sem correspondência no Syntech

> **Somente leitura.** Nada foi alterado, desativado, corrigido ou excluído. Dados reais lidos em produção (cadastro local `produtos`, suas movimentações e fichas) e comparados com o espelho do Syntech (297 códigos ativos).
> Referência: auditoria geral (`docs/18`).

## 1. Resumo
- O cadastro local `produtos` tem **80 produtos**; **27** têm o mesmo código do Syntech e **53 não têm**.
- **Dos 53:** **14 têm saldo ou movimentação** (grupo A) e **39 nunca foram usados** (grupo B: saldo 0, nenhuma movimentação).
- **Saldo total dos 53: -16 peças** (12 produtos com saldo **negativo**, soma -35; 2 com saldo positivo: AKORA +10 e KIT WAVE 0011.03877 +9).
- **Nenhum dos 53 controla estoque** (`controla_estoque = 0`), **nenhum tem kit** cadastrado e **apenas 1 tem ficha de materiais**; 1 tem estoque mínimo.
- **Prefixos dos códigos:** OC 3 · (só número) 29 · KT 11 · AKORA 1 · OT 5 · OM 3 · MLUMI 1.
- **Criados em:** 05/07 (1), 09/07 (7), 17/09 (35), 18/09 (8), 30/09 (1), 02/10 (1) — ou seja, **todos até 02/10/2026, isto é, antes ou no início da integração com o Syntech (01/10)**. A cópia em massa de 17/09 (35 produtos) é a origem da maior parte.
- **Movimentações (do sistema todo são só 43, e **40 delas são destes 53 produtos**):** 35 saídas "baixa automática de pronta-entrega" (de **09/07 a 26/09**), 7 entradas por pedido (a partir de **05/07**) e 1 saída avulsa de correção. **A última movimentação é de 30/09/2026 — depois da integração com o Syntech não houve mais nenhuma.** O estoque local parou de ser usado.

## 2. O que são, de fato (agrupamento por situação)
1. **Mesmo modelo, código diferente (a maioria):** o Syntech guarda o produto como `1065A/1065C/1065P`, `ED1065-…`, `KT1065-…`; o cadastro local guardou `1065` (sem letra) ou `OC1065`. Para **47 dos 53** existe o modelo no Syntech (pelo número).
2. **Modelos que não existem mais no Syntech:** NOELLE (1109), POLAR (1110), FIRENZE (OM6001) — nenhum código no espelho.
3. **Mudaram de código:** KORA (local `AKORA` → Syntech 1088), LUMI (local `MLUMI` → Syntech ED1107), KIT WAVE (local `0011.03877` → modelo 1096).
4. **Kits antigos `KT…`/`OT…`/`OC…`/`OM…`:** peças e kits que o sistema controlava por pronta-entrega **antes** da ponte; hoje o Syntech tem `KT1093-A/-C`, `KC…`, `MC…` (INSUMOS KITS) e o estoque vem do espelho (`erp_estoque`) e da receita (`erp_kit_receita`).

## 3. Grupo A — com saldo ou movimentação (14)
| Código local | Nome | Tamanho | Cor | Saldo | Mov. | Últ. mov. | Situação no Syntech |
|---|---|---|---|---|---|---|---|
| `KT1096` | ALMOFADA WAVE | 50X50 | TERRACOTA | -9 | 9 | 2026-09-26 | modelo 1096 existe no Syntech (códigos 1096A, KT1096-A, ED1096-A…) |
| `KT1093` | ALMOFADA CHESS | 50X50 | RIVIERA/GRAF M./OFF | -8 | 8 | 2026-09-26 | modelo 1093 existe no Syntech (códigos KT1093-A, KT1093-C, KC1093-1…) |
| `KT1091` | KIT DAYTONA + 2- 55X35 C/ ENCHIM | 70X2.20 | OFF WHITE | -4 | 4 | 2026-09-23 | modelo 1091 existe no Syntech (códigos 1091A, KT1091-A, ED1091-A…) |
| `KT1103` | KIT MONTANA + 2- 50X50 C/ENCHIME | 90X2.00 | AREIA | -4 | 4 | 2026-09-23 | modelo 1103 existe no Syntech (códigos 1103A, KT1103-A, ED1103-A…) |
| `OT1012` | KIT ALANA + 2-45X45 C/ENCHIMENTO | 120X180 | GRAFITE | -2 | 2 | 2026-09-18 | modelo 1012 existe no Syntech (códigos 1012A, ED1012-A, 1012C…) |
| `KT1078` | KIT BALLS +2- 50X50 C/ ENCHIMENTO | 70X2.50 | MESCLA RIVIERA | -2 | 2 | 2026-09-23 | modelo 1078 existe no Syntech (códigos 1078A, KT1078-A, ED1078-A…) |
| `OT1040` | KIT FRASCATI + 2-45X45 C/ENCHIMEN | 60X200 | COBRE | -1 | 1 | 2026-09-18 | modelo 1040 existe no Syntech (códigos 1040A, ED1040-A, 1040C…) |
| `OT8019` | KIT GENEBRA + 2-50X50 C/ENCHIMENT | 60X200 | GEADA | -1 | 1 | 2026-09-18 | modelo 8019 existe no Syntech (códigos 8019A, ED8019-A, 8019C…) |
| `KT1081` | KIT OTTO +2- 55X35 C/ ENCHIMENTO | 70X2.50 | AREIA | -1 | 1 | 2026-09-23 | modelo 1081 existe no Syntech (códigos 1081A, KT1081-A, ED1081-A…) |
| `OT1077` | KIT PIPOCA +2- 55X35 C/ ENCHIMENT | 70X2.50 | BEGE SAARA | -1 | 1 | 2026-09-18 | modelo 1077 existe no Syntech (códigos 1077A, ED1077-A, 1077C…) |
| `KT1028` | KIT PREDILETA + 2- 55X35 C/ ENCH | 70X2.50 | WEST | -1 | 1 | 2026-09-23 | modelo 1028 existe no Syntech (códigos 1028A, KT1028-A, ED1028-A…) |
| `OT1028` | KIT PREDILETA + 2-45X45 C/ ENCHIM | 60X150 | ROLEX | -1 | 1 | 2026-09-18 | modelo 1028 existe no Syntech (códigos 1028A, KT1028-A, ED1028-A…) |
| `0011.03877` | KIT WAVE 1.20X1.80 + 2 - 50X50 | 1.20X1.80 | AREIA | 9 | 4 | 2026-07-09 | KIT WAVE → modelo 1096 no Syntech |
| `AKORA` | ALMOFADA KORA 50X50 | — | OFF WHITE: 10 | 10 | 1 | 2026-09-30 | KORA → modelo 1088 no Syntech |

**Leitura:** os saldos **negativos** (−1 a −9) são **saídas automáticas de pronta-entrega** (cada kit baixa suas peças) feitas entre 09/07 e 26/09 **sem entrada correspondente** — o estoque nunca foi alimentado por entrada para esses itens. Os pedidos de origem são os de nº **001 e 002** (26/09; numeração que parece de teste), **3768**, **3887** e **3962** (numeração do ERP). Uma entrada de AKORA vem de um pedido chamado "teste-re…". Não há ajuste/inventário depois disso.

## 4. Grupo B — nunca usados (39; saldo 0, nenhuma movimentação)
| Código local | Nome | Tamanho | Cor | Saldo | Mov. | Últ. mov. | Situação no Syntech |
|---|---|---|---|---|---|---|---|
| `1007` | ALMOFADA PARIS | 50X50 | VERDE MATA | 0 | 0 | — | modelo 1007 existe no Syntech (códigos 1007A, ED1007-A, 1007C…) |
| `1012` | PES ALANA | 90X200 | BEGE NOVO | 0 | 0 | — | modelo 1012 existe no Syntech (códigos 1012A, ED1012-A, 1012C…) |
| `1028` | ALMOFADA PREDILETA | 55X35 | BRANCO | 0 | 0 | — | modelo 1028 existe no Syntech (códigos 1028A, KT1028-A, ED1028-A…) |
| `1039` | PES ARIELI | 70X220 | VERDE PINHO | 0 | 0 | — | modelo 1039 existe no Syntech (códigos 1039A, ED1039-A, 1039C…) |
| `1040` | PES FRASCATI | 90X200 | COBRE | 0 | 0 | — | modelo 1040 existe no Syntech (códigos 1040A, ED1040-A, 1040C…) |
| `1058` | PES DALIA | 90X200 | AREIA | 0 | 0 | — | modelo 1058 existe no Syntech (códigos 1058A, ED1058-A, 1058C…) |
| `1061` | ALMOFADA BEGONIA | 45X45 | AREIA | 0 | 0 | — | modelo 1061 existe no Syntech (códigos 1061A, ED1061-A, 1061C…) |
| `1064` | ALMOFADA MAGNOLIA | 45X45 | AREIA | 0 | 0 | — | modelo 1064 existe no Syntech (códigos 1064A, ED1064-A, 1064C…) |
| `1065` | ALMOFADA AYLA | 50X50 | AVELA | 0 | 0 | — | modelo 1065 existe no Syntech (códigos 1065A, ED1065-A, 1065C…) |
| `1073` | ALMOFADA COLMEIA | 55X35 | TERRACOTA | 0 | 0 | — | modelo 1073 existe no Syntech (códigos 1073A, ED1073-A, 1073C…) |
| `1075` | PES BUBLLES | 90X200 | MARE | 0 | 0 | — | modelo 1075 existe no Syntech (códigos 1075A, ED1075-A, 1075C…) |
| `1076` | ALMOFADA PEROLA | 50X50 | ROMENIA | 0 | 0 | — | modelo 1076 existe no Syntech (códigos 1076A, KT1076-A, ED1076-A…) |
| `1077` | ALMOFADA POPCORN | 45X45 | OFF WHITE | 0 | 0 | — | modelo 1077 existe no Syntech (códigos 1077A, ED1077-A, 1077C…) |
| `1078` | ALMOFADA BALLS | 50X50 | AREIA | 0 | 0 | — | modelo 1078 existe no Syntech (códigos 1078A, KT1078-A, ED1078-A…) |
| `1080` | ALMOFADA RICE | 55X35 | TERRACOTA | 0 | 0 | — | modelo 1080 existe no Syntech (códigos 1080A, KT1080-A, ED1080-A…) |
| `1081` | ALMOFADA OTTO | 55X35 | AREIA | 0 | 0 | — | modelo 1081 existe no Syntech (códigos 1081A, KT1081-A, ED1081-A…) |
| `1082` | ALMOFADA CELINE | 55X35 | BROW | 0 | 0 | — | modelo 1082 existe no Syntech (códigos 1082A, KT1082-A, 1082C…) |
| `1084` | PES BALI | 90X200 | AVELA | 0 | 0 | — | modelo 1084 existe no Syntech (códigos 1084A, ED1084-A, 1084C…) |
| `1091` | ALMOFADA DAYTONA | 55X35 | VERDE ESCURO | 0 | 0 | — | modelo 1091 existe no Syntech (códigos 1091A, KT1091-A, ED1091-A…) |
| `1095` | ALMOFADA ELO | 55X35 | AREIA | 0 | 0 | — | modelo 1095 existe no Syntech (códigos 1095A, KT1095-A, ED1095-A…) |
| `1096` | ALMOFADA WAVE | 50X50 | AREIA | 0 | 0 | — | modelo 1096 existe no Syntech (códigos 1096A, KT1096-A, ED1096-A…) |
| `1103` | ALMOFADA MONTANA | 55X35 | OFF WHITE | 0 | 0 | — | modelo 1103 existe no Syntech (códigos 1103A, KT1103-A, ED1103-A…) |
| `1105` | ALMOFADA MOSAICO | 45X45 | AREIA/OFF WHITE | 0 | 0 | — | modelo 1105 existe no Syntech (códigos ED1105-P) |
| `1106` | ALMOFADA SIENA | 50X50 | AREIA | 0 | 0 | — | modelo 1106 existe no Syntech (códigos 1106A, ED1106-A, 1106C…) |
| `1108` | ALMOFADA HOLLY | 50X50 | VERM/VERDE/BRANC | 0 | 0 | — | modelo 1108 existe no Syntech (códigos ED1108-A, ED1108-C) |
| `1109` | ALMOFADA NOELLE | 50X50 | OFF WHITE - VERDE | 0 | 0 | — | NOELLE — não existe no Syntech |
| `1110` | ALMOFADA POLAR | 50X50 | BRNCO/OFF/VERMELHO | 0 | 0 | — | POLAR — não existe no Syntech |
| `8019` | ALMOFADA GENEBRA | 45X45 | BRANCO | 0 | 0 | — | modelo 8019 existe no Syntech (códigos 8019A, ED8019-A, 8019C…) |
| `KT1076` | KIT PEROLA +2- 55X35 C/ ENCHIMENT | 70X2.50 | JEANS | 0 | 0 | — | modelo 1076 existe no Syntech (códigos 1076A, KT1076-A, ED1076-A…) |
| `KT1082` | KIT CELINE +2- 55X35 C/ ENCHIMENT | 70X2.50 | OFF WHITE | 0 | 0 | — | modelo 1082 existe no Syntech (códigos 1082A, KT1082-A, 1082C…) |
| `KT1095` | KIT ELO + 2 - 50X50 C/ENCHIMENTO | 90X2.00 | MARÉ | 0 | 0 | — | modelo 1095 existe no Syntech (códigos 1095A, KT1095-A, ED1095-A…) |
| `KT1107` | MANTA LUMI | 120X180 | AREIA | 0 | 0 | — | modelo 1107 existe no Syntech (códigos ED1107-A, ED1107-C, ED1107-P) |
| `MLUMI` | MANTA LUMI | 70X2.50 | TERRACOTA | 0 | 0 | — | LUMI → modelo 1107 (ED1107-A/-C/-P) no Syntech |
| `OC1012` | ALMOFADA ALANA | 45X45 | AVELA | 0 | 0 | — | modelo 1012 existe no Syntech (códigos 1012A, ED1012-A, 1012C…) |
| `OC1028` | ALMOFADA PREDILETA | 50X50 | ROLEX | 0 | 0 | — | modelo 1028 existe no Syntech (códigos 1028A, KT1028-A, ED1028-A…) |
| `OC1040` | ALMOFADA FRASCATI | 45X45 | VEZALLI | 0 | 0 | — | modelo 1040 existe no Syntech (códigos 1040A, ED1040-A, 1040C…) |
| `OM1028` | PES PREDILETA | 90X220 | GEADA | 0 | 0 | — | modelo 1028 existe no Syntech (códigos 1028A, KT1028-A, ED1028-A…) |
| `OM6001` | MANTA FIRENZE | 145X145 | — | 0 | 0 | — | FIRENZE — não existe no Syntech |
| `OM8019` | PES GENEBRA | 60X200 | AVELA | 0 | 0 | — | modelo 8019 existe no Syntech (códigos 8019A, ED8019-A, 8019C…) |

## 5. Dependências (o que ainda lê ou grava nesses produtos)
| Quem | Como depende | Situação |
|---|---|---|
| **Importar pedido por PDF ("Criar pedido")** — `pedidos.ts:1231` | ao gerar os PDFs chama `baixaProntaEntrega`: procura o item do pedido em `produtos` (nome/ref/cor/tamanho) e **baixa o saldo**; o que não acha volta como "sem vínculo" | **ainda ativo no código**, mas a última baixa é de 26/09 |
| **Reposição antiga** — `producao.ts:64` (`enriquecerEstoque`) | usa `produtos.estoque`/`estoque_min` só para reposições **sem OP vinculada**; as novas usam o estoque do Syntech | caminho "de reserva" |
| **Assistente (WhatsApp)** — `assistente.ts:31` | lê nome/cor/tamanho/estoque/mínimo de `produtos` | lê o saldo local |
| **Telas** | `/produtos` (abas Produtos, Estoque, Entradas, Reposição, Ficha) e Separação Pronta Entrega (entrada por pedido) | exibem/gravam esses saldos |
| **Ficha de materiais** (`produto_insumos`) | **1 dos 53** tem ficha | baixa de insumos |
| **Kits** (`produto_kit`) | **nenhum** dos 53 | — |
| **Pedidos em produção** | **não consegui verificar** se há pedido aberto citando esses códigos (meu usuário não lê pedidos itens por código) | **a conferir** |
| **Catálogo/loja, preços, reservas, exclusivos** | **nenhuma dependência**: usam o espelho do Syntech | — |

## 6. Conclusões e opções (nada será feito sem a sua decisão)
- **Grupo B (39):** sem saldo, sem movimento, sem ficha, sem kit → candidatos a **desativar** (não excluir) depois de você confirmar. Risco baixo.
- **Grupo A (14):** o saldo **não representa estoque real** (saídas sem entrada, pedidos de teste). Antes de qualquer coisa: decidir se **zera/ajusta** os saldos (movimentação de correção registrada, nunca apagar histórico) ou deixa como histórico. **Não mexer agora** (a regra é preservar estoque).
- **Vínculo com o Syntech (47 + 3 de mesmo modelo/mudança de código):** quando a Central passar a trabalhar sobre o espelho, estes códigos locais viram "legado" ligado ao modelo — **sem recriar cadastro**.
- **NOELLE / POLAR / FIRENZE:** confirmar se são linhas descontinuadas.
- **Fluxo "Criar pedido por PDF":** se o PCP não o usa mais, a baixa automática local fica sem uso e todo o grupo local pode ser aposentado de uma vez.
