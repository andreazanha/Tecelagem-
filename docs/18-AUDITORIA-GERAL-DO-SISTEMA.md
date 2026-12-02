# Auditoria geral do sistema Big Tricot — diagnóstico e plano de simplificação

> **Somente leitura.** Nada foi criado, alterado, apagado ou publicado nesta etapa (só este documento e a regra no CLAUDE.md).
> Os dados de ALANA são REAIS, lidos do sistema em produção (consultas de leitura). Onde eu não consegui confirmar algo, está escrito.
> Números do levantamento por script: **74 rotas de tela · 73 itens de menu · 74 arquivos de tela (28 mil linhas) · 129 tabelas (255 migrações) · 33 arquivos de API (626 endpoints, 24 mil linhas) · 29 leituras/escritas da ponte com o Syntech.**

---

## 1. Resumo em linguagem simples

1. **Os produtos do Syntech já chegam completos e funcionando**: código, nome, grupo, cores, tamanhos **e preço por tamanho** (atacado/varejo). A ponte lê do Syntech a cada 2 minutos e grava num "espelho" (`erp_produtos`). O catálogo/loja é montado **direto desse espelho**. Isso é a fonte da verdade.
2. **Existem 4 cadastros de produto paralelos ao espelho**, criados em épocas diferentes, que repetem nome/código/tamanho/cor (ver seção 4). A Central de Produtos que eu construí **misturou o espelho com um deles** (o cadastro local `produtos`) — por isso mostrava ALANA 3 vezes e só 3 "variações" quando o Syntech tem 6 códigos, 21 cores e dezenas de tamanhos.
3. **O sistema agrupa "por modelo" de 3 jeitos diferentes** (loja, Gestão de Catálogos/Central, e produção por nome). Eles discordam entre si. Essa é a raiz do "mesmo modelo aparece mais de uma vez".
4. **Há muita tela repetida ou antiga ainda no ar**: ~15 telas com sobreposição clara (reposição ×4, estoque de matéria-prima ×3, fotos/banners ×2, cadastro de usuários ×2, pedidos ×2…). Detalhe na seção 6.
5. **Custos e formação de preço não existem em lugar nenhum** do sistema hoje. Essa é a única parte realmente nova da ficha técnica. O resto (materiais, programa, composição, fotos, categorias) já existe — espalhado.
6. **Eu criei estruturas novas sem entender isso antes** (2 tabelas e várias telas). Seção 12 lista o que fica sob revisão. Meu trabalho de "agrupamento único" ficou **pausado e guardado fora** do projeto (não aplicado).

---

## 2. Como o sistema funciona hoje (de onde vem cada dado)

### 2.1 O que vem do Syntech (somente leitura, pela ponte `bridge/sync.js`)
| Dado | Onde fica aqui | Observação |
|---|---|---|
| Produtos: código, nome, unidade, classe, grupo | `erp_produtos` | espelho; ~297 ativos |
| Cores (número, nome, hex) por código | `erp_produtos.cores` (JSON) | |
| Tamanhos por código **com preço** atacado/varejo e código de tamanho | `erp_produtos.tamanhos` (JSON) | preço varejo = atacado + 10% (ALANA confirma) |
| Preço promocional / desconto | `erp_produtos.preco_*_promo`, `desconto_pct` | |
| Composição e fios (TIPO_FIO, %) | `erp_produtos.composicao/fios` | lido em 02/dez; 297 de 297 com composição (45 são "100% DIVERSOS") |
| Estoque por peça/cor/tamanho | `erp_estoque` (+ `erp_estoque_hist`) | |
| Receita de kit | `erp_kit_receita` | |
| Formas de pagamento | `erp_prazos` | |
| Clientes, representantes, carteira | `clientes`, `representantes` | sincronizados e também enviados (porta de entrada) |
| Status do pedido (1/5/10/20/30) | `pedidos` (campos erp_*) | lido por NÚMERO |

**Escrita no Syntech:** só a porta de entrada (inserir pedido/cliente novo da loja). O resto é leitura (regra 3.1 do CLAUDE.md).

### 2.2 O que é mantido internamente (não existe no Syntech)
Produção por fase (Tecelagem→Transporte), romaneios, costureiras/prestadores, ficha de programa de máquina, motivos de pausa, reservas/conferência de pedidos da loja, catálogo comercial (fotos, banners, categorias, visibilidade, exclusivos), CRM/WhatsApp, acessos/permissões, usuário IA, **peso/tempo por tamanho**, **galga/máquina**, **ficha de materiais por produto**, estoque de matéria-prima (fios, aviamentos), ordens de compra.

### 2.3 Fluxo do catálogo (loja de cliente/representante)
`Syntech → ponte → erp_produtos → gerarCatalogoSite() (src/routes/integracao.ts) → loja`
- **Agrupa por modelo** com a função `baseCod` (código sem a(s) letra(s) final(is): `1012A/C/P → "1012"`), tipo pela letra final (A=Almofadas, C=Capas, P/M=Mantas e Peseiras, K=Kits) e o agrupamento manual `catalogo_agrupa`.
- Fotos: `loja_imagem` (nossa) com queda para a foto do Syntech. Texto: `loja_produto_extra`. Visibilidade: `produto_visibilidade` + exclusivos automáticos (classe EXCLUSIVO ou grupo ARTELASSE) + "aguardando configuração".
- Estoque/reserva **só para KT e ED** (regra 3.2); os demais são sob encomenda.

---

## 3. ALANA — o exemplo real, ponta a ponta

### 3.1 No Syntech (espelho `erp_produtos`) — 6 códigos
| Código | Produto | Grupo | Tamanhos (atacado) | Cores |
|---|---|---|---|---|
| `1012A` | ALMOFADA ALANA | SOFT | 45×45 R$ 107 · 55×35 R$ 99 · 50×50 R$ 111 | 21 |
| `1012C` | CAPA ALANA | SOFT | 45×45 R$ 84 · 55×35 R$ 81 · 50×50 R$ 86 | 21 |
| `1012P` | PESEIRA ALANA | SOFT | 7 tamanhos, de 60×200 R$ 173 a 120×180 (ex.: 70×220 R$ 188 · 70×250 R$ 210) | 21 |
| `ED1012-A` | ALMOFADA ALANA (Edição Limitada) | — | mesmos 3 tamanhos e preços | 21 |
| `ED1012-C` | CAPA ALANA (Ed. Limitada) | — | mesmos 3 tamanhos e preços | 21 |
| `ED1012-P` | PESEIRA ALANA (Ed. Limitada) | — | 9 tamanhos, de 60×150 R$ 158 a 120×180 | 21 |

As 21 cores: Avelã, Bege Novo, Blue Jeans, Branco, Cobre, Cobre Escuro, Colmeia, Geada, Grafite, Marinho Claro, Marsala, Maré, Neve, Pingo de Ouro, Preto, Rosa Prata, Tornado, Verde Armani, Verde Mata, Verde Pinho, Vermelho Fogo (+ Vezalli nas ED).
**Já está tudo aqui: códigos, cores, tamanhos, preços.** Nenhuma tela precisa cadastrar isso de novo.

### 3.2 No cadastro local `produtos` (o que a Central de Produtos misturou) — 3 linhas
| Código local | Nome | Tamanho | Cor | Observação |
|---|---|---|---|---|
| `OC1012` | ALMOFADA ALANA | 45X45 | AVELA | **não existe no Syntech** |
| `OT1012` | KIT ALANA + 2-45X45 C/ENCHIMENTO | 120X180 | GRAFITE | estoque −2; kit não existe no Syntech (regra 3.2) |
| `1012` | PES ALANA | 90X200 | BEGE NOVO | no Syntech o código é `1012P` |
Nenhuma das 3 tem ficha de materiais. É um cadastro **de estoque**, com 1 cor/1 tamanho de amostra por modelo — não representa o produto.

### 3.3 No cadastro de modelos `modelos` (tela "Cadastro de Produtos" do menu PCP)
`{ nome: Alana, ref: 1012, parte: 2, composição: "100% ACRÍLICO", cores: [], tamanhos: [], materiais: [], combinações: [] }` — só a "casca": nome, número, parte da tecelagem e uma composição digitada à mão. Listas de cores/tamanhos/materiais **vazias**. (33 modelos cadastrados, todos com composição digitada.)

### 3.4 Fichas técnicas de ALANA hoje
- Ficha de materiais (`produto_insumos`): **nenhuma** das 3 linhas locais tem.
- Peso/tempo por tamanho (`modelo_tamanhos`): **nenhum** para ALANA.
- Ficha de Programa (`ficha_programa`): só existe **1 ficha no sistema inteiro** (AN289, "vestido com franjas") — não é de ALANA.
- Composição: duas fontes (a digitada em `modelos` = "100% ACRÍLICO" e a do Syntech em `erp_produtos.composicao`). **Não consegui ler o valor do Syntech para ALANA** por uma consulta de leitura permitida; precisa conferir lado a lado.

### 3.5 Como cada parte do sistema "enxerga" ALANA
| Parte | Quantas vezes ALANA aparece | Por quê |
|---|---|---|
| **Loja (catálogo)** | **2 cartões**: "ALANA" (1012A/C/P) e "ALANA Edição Limitada" (`ED1012-`) | `baseCod` mantém o prefixo ED → base `ED1012-` (por desenho: ED é seção própria, com estoque limitado). *Deduzido do código; não consegui abrir a loja publicada.* |
| **Gestão de Catálogos** | **1 linha** (modelo `1012`) com as 6 códigos dentro | `modeloDe` tira o prefixo ED/KT e fica com o número |
| **Central de Produtos (a que eu fiz)** | **3 linhas**: `1012`, `oc1012`, `ot1012` | os códigos locais `OC1012`/`OT1012` têm prefixo desconhecido → viram "modelos" avulsos separados. *Deduzido do código; confira abrindo a Central.* |
| **Produção (Tecelagem/PDF)** | 1, pelo **nome** "Alana" (`modelos`) | `classificar.ts` casa por nome, não por código |

Ou seja: **4 respostas diferentes para "quantas ALANA?"** (2 · 1 · 3 · 1). É exatamente o problema que você descreveu.

---

## 4. Produtos: cadastros paralelos e formas de agrupar

### 4.1 Cinco "cadastros" que descrevem o mesmo produto
| # | Estrutura | Chave | Conteúdo | Usada por | Situação |
|---|---|---|---|---|---|
| A | **`erp_produtos`** (espelho Syntech) | código | tudo do produto + preços + cores + tamanhos + composição | loja, preços, pedidos, estoque Syntech, ponte | **Fonte da verdade — manter** |
| B | **`modelos`** (+ `modelo_cores`, `modelo_tamanhos`, `modelo_combinacoes`, `modelo_combinacao_guias`; `modelo_materiais` já foi removida) | **nome** | parte, tassel, composição digitada, peso/tempo por tamanho, combinações de cor | classificação da produção, PDFs, baixa de fio | **Repete A por nome** — a única coisa que A não tem é peso/tempo/parte/tassel |
| C | **`produtos`** (+ `produto_mov`, `produto_kit`, `produto_insumos`, `produtos_log`) | id/código local | nome, código, tamanho, cor, estoque físico local, ficha de materiais | entradas/saídas, baixa de insumos | **Repete A por código**, e cobre só amostras (ALANA = 3 linhas) |
| D | **`cores`, `tamanhos`, `tipos_fio`, `insumo_cores`** | nome | listas soltas de cores/tamanhos/fios | cadastros e fichas | cores/tamanhos **já existem em A** (por produto) |
| E | **`colecoes`/`colecao_produtos`** (antigo) × **`catalogo_categoria/colecao/modelo`** (Gestão de Catálogos) | — | agrupamentos comerciais | telas antigas × nova | **duas versões do mesmo conceito** |

### 4.2 Seis formas diferentes de agrupar "por modelo"
1. `baseCod(ref)` — loja (`integracao.ts`): tira letras finais, mantém prefixo (ED/KT).
2. `modeloDe(ref)` / `baseDoRef` — Gestão de Catálogos e visibilidade (`produto-visibilidade.ts`): pelo **número**, ignora ED/KT/KC/…
3. `modeloDe(produto)` por **nome** — produção (`classificar.ts`).
4. Tabela `modelos` por **nome** — cadastro antigo.
5. `agruparModelos()` — duplicado **no navegador** da Gestão (3 abas).
6. `agrupar()` na Central (a minha) — copiou o 2 e misturou com C.
Mais o agrupamento manual `catalogo_agrupa` (vale para 1/2/5/6, **não** para 3/4).

### 4.3 Por que a Central usou "informações diferentes"
Porque, em vez de **ler o espelho (A) como espinha**, eu juntei **A + C** e agrupei com uma cópia da regra 2. C não representa o produto (3 linhas × 6 códigos × 21 cores), e códigos locais com prefixos que o Syntech não usa (`OC`, `OT`) viraram modelos separados. A Central também **gravou em tabelas novas** (`central_modelo`, `central_programa`) em vez de ligar ao que já existia (`modelos`, `modelo_tamanhos`, `ficha_programa`).

---

## 5. Banco de dados — 129 tabelas por domínio

| Domínio | Tabelas | Observação |
|---|---|---|
| **Espelho do Syntech** | `erp_produtos`, `erp_estoque`, `erp_estoque_hist`, `erp_kit_receita`, `erp_prazos`, `erp_reserva`, `reserva_historico`, `inventario`, `inventario_item`, `pcp_notificacoes`, `formas_pagamento` | núcleo; manter |
| **Cadastro de produto** | `modelos`, `modelo_cores`, `modelo_tamanhos`, `modelo_combinacoes`, `modelo_combinacao_guias`, `cores`, `tamanhos`, `tipos_fio`, `produtos`, `produto_insumos`, `produto_kit`, `produto_mov`, `produtos_log`, `colecoes`, `colecao_produtos` | **sobreposição com o espelho (seção 4)** |
| **Materiais / compras** | `insumos`, `insumo_categorias`, `insumo_cores`, `insumo_mov`, `materiais`, `material_categorias`, `material_mov`, `refil_mapa`, `fornecedores`, `ordens_compra`, `ordem_compra_itens`, `etiqueta_estoque`, `etiqueta_presets`, `estoque_min` | **`insumos` (antigo) e `materiais` (novo) coexistem**; a ficha de materiais aponta para `insumos` |
| **Pedidos e produção** | `pedidos`, `pedido_itens`, `pedido_avisos`, `producao`, `producao_eventos`, `producao_tecidas`, `producao_pecas`, `producao_envios`, `producao_espera`, `producao_pausas`, `pausa_motivos`, `producao_op_estoque`, `romaneios_costura`, `romaneios_tassel`, `costura`, `tasseis`, `prestadores`, `operadores`, `expedicao`, `avisos`, `descontos`, `descontos_fixos`, `peca_codigo` | núcleo; manter |
| **Tecelagem (controle)** | `tecelagem_maquinas`, `tecelagem_motivos`, `tecelagem_registros`, `tecelagem_paradas` | máquinas aqui **e** em `ficha_maquina` (duas listas de máquinas) |
| **Fichas de programa** | `ficha_programa`, `ficha_maquina`, `ficha_galga`, `ficha_termo` | 1 ficha cadastrada; sem vínculo com modelo |
| **Catálogo / loja** | `catalogo_acessos`, `catalogo_agrupa`, `catalogo_categoria`, `catalogo_colecao`, `catalogo_modelo`, `catalogo_liberado_ref`, `catalogo_restricao_cliente`, `produto_visibilidade`, `loja_produto_extra`, `loja_imagem`, `loja_sessoes`, `loja_acesso_log`, `login_tentativas` | por **modelo (número)** e por **código**; manter |
| **Comercial / CRM** | `clientes`, `representantes`, `cliente_vendedor_hist`, `funil_cards/tarefas/eventos`, `atend_*` (9 tabelas), `ia_conhecimento`, `lojas_parceiras`, `crm_notificacoes` | módulo grande e separado (WhatsApp/IA) |
| **Reposição** | `reposicao_alertas`, `reposicao_lancamentos`, `reposicao_aprovacoes` | 4 telas sobre isso |
| **Acessos / sistema** | `usuarios`, `sessoes`, `setores`, `usuario_setores`, `usuario_permissoes`, `usuario_atalhos`, `setor_atalhos`, `ia_politicas/aprovacoes/auditoria/idempotencia`, `push_subscriptions`, `config`, `chat_leitura/figurinha/avatar` | manter |
| **Criadas por mim (Central)** | `central_modelo`, `central_programa` | **sob revisão** (seção 12) |
| **Sem uso aparente** | `contadores` (criada na migração 0018 — nenhum código a usa); `chat_lido`, `chat_membros`, `chat_mensagens`, `modelo_materiais` já foram **dropadas** | `contadores`: investigar antes de qualquer decisão |

Mais 49 tabelas são usadas por **um único arquivo** de API — normal para módulos isolados (CRM, tecelagem, compras), não indica erro.

---

## 6. Telas e rotas — classificação (74 rotas)

Legenda: **M** Manter · **R** Reorganizar · **U** Unificar com outra · **D** Descontinuar após validação · **I** Investigar dependências.

### 6.1 Pedidos e produção
| Tela / rota | Menu | O que faz | Class. | Observação |
|---|---|---|---|---|
| Pedidos `/todos-pedidos` | Produção | rastreio de todos os pedidos por fase | **M** | |
| Pedidos `/pedidos` (lista antiga) | **não** | lista de pedidos de antes do rastreio | **U/D** | só alcançada pelos botões "voltar" de Novo Pedido e Detalhe; duplica `/todos-pedidos` |
| Criar pedido `/pedidos/novo`, editar `/pedidos/:id/editar`, detalhe `/pedidos/:id` | PCP | criar/editar/ver pedido interno | **M** | |
| Aprovação Tecelagem `/pcp` | PCP | PCP libera pedidos | **M** | |
| Pedidos Syntech `/pedidos-erp` | PCP | conferência de pedidos que voltam do Syntech | **M** | no padrão ERP |
| Pedidos da Loja (B2B) `/loja-pedidos` | Gestão | status dos pedidos da loja | **M/R** | relação com `/pedidos-erp` a validar |
| Tecelagem, Passadoria, Corte, Costura, Revisão, Expedição, Fiscal, Transporte | Produção | fases | **M** | núcleo do negócio |
| Romaneios `/romaneios`; Impressão de etiquetas | PCP | | **M** | |
| Separação Pronta Entrega `/estoque` | Produção | kits chegam após a Costura | **M** | nome "Estoque" na rota confunde |
| Preparar Entrada `/preparar-entrada` | **não** | lista para digitar no Syntech | **I** | diz estar "embutida na Separação"; sem menu |
| Controle da Tecelagem; Aviso do Corte; Reservas protegidas; Motivos de pausa | Gestão/Config | | **M** | |
| Relatório de Produção `/relatorio-producao` | Gestão | | **M** | |
| 3 relatórios "em breve" (Atrasos, Revisão, Costureiras) | Gestão | **sem destino** | **D** do menu | itens vazios |

### 6.2 Estoque e reposição
| Tela | Menu | Class. | Observação |
|---|---|---|---|
| Visão do Estoque `/estoque-visao` | Estoque | **M** | |
| Inventário `/estoque-inventario` | Estoque | **M** | |
| Estoque do Syntech `/estoque-syntech` | Estoque | **M** | espelho por modelo/cor/tamanho |
| Precisa Produzir `/precisa-produzir` | Estoque | **M** | |
| Baixa de Estoque `/estoque-baixa` | Estoque | **M** | |
| **Estoque & Reposição** `/estoque-reposicao` (antiga) | Estoque | **U** | tema = Reposição |
| **Reposição (novo)** `/reposicao` | Estoque | **U** | tema = Reposição |
| **Criar reposição** `/criar-reposicao` | Estoque | **U** | tema = Reposição (os 3 + aba "reposição" de `/produtos`) |
| `/produtos` abas Estoque / Reposição / Entradas | só via abas | **U** | estoque local `produtos` × Syntech |
| Relatório de Estoque; Diagnóstico do Syntech `/diag-syntech` | Gestão | **M** / **D** | o diagnóstico é de uma etapa já concluída (procedures de OP/entrada) |
| Estoque scan `/estoque-scan` | **não** | **M** | destino dos QR codes |

### 6.3 Matéria-prima e compras
| Tela | Menu | Class. |
|---|---|---|
| Estoque de fios `/fio-por-cor` | PCP | **U** |
| Entrada/Saída de materiais `/estoque-materiais` | PCP | **U** |
| Materiais (estoque + cadastro) `/cadastros?aba=materiais` | PCP | **U** — **3 telas para matéria-prima** |
| Ordens de compra / Compras sugeridas (`GestaoCompras`) | PCP | **M** (a rota `/compras` só por abas) |
| Fornecedores `/cadastros?aba=fornecedores` | PCP | **R** (auxiliar) |
| Aba "Insumos" de `/produtos` | só via aba | **U** com Materiais (`insumos` × `materiais`) |

### 6.4 Cadastros de produto
| Tela | Menu | Class. | Observação |
|---|---|---|---|
| **Cadastro de Produtos** `/cadastros?aba=produtos` | PCP › Cadastros | **U** | é o cadastro de **modelos** (B) |
| **Cadastro de Tamanhos** `/cadastros?aba=tamanhos` | PCP › Cadastros | **U** | tamanhos já vêm do Syntech por produto |
| Fios / Cores `/cadastros?aba=tipos-fio` | Configurações | **R** | auxiliar |
| `/cadastros` abas Operadores · Setores · Usuários | **não** | **D** | duplicam `/acessos` |
| **Produtos** `/produtos` (7 abas) | via "Ficha Técnica" e "Histórico" | **R** | mistura cadastro (C), estoque, reposição, entradas, ficha, insumos e histórico |
| Ficha Técnica (materiais) `/produtos?aba=ficha` | Estoque | **U** | mesma tabela que a aba da Central |
| **Ficha Técnica de Programa** `/ficha-programa` | Gestão › Técnico | **U** | 1 ficha cadastrada; sem vínculo com modelo |
| **Central de Produtos** `/central-produtos` | Produtos | **I/R** | minha; ver seção 12 |

### 6.5 Catálogo e comercial
| Tela | Menu | Class. | Observação |
|---|---|---|---|
| Gestão de Catálogos `/gestao-catalogos` | Comercial | **M** | central comercial (fotos, categorias, banners, visibilidade) |
| **Imagens da loja** `/imagens-loja` | Gestão | **U** | mesmos dados da aba Fotos da Gestão |
| **Configurar catálogo (banner/vídeos)** `/config-loja` | Gestão | **U** | mesmos dados da aba Banners/Configurações |
| Auditoria do catálogo `/auditoria-catalogo` | Gestão | **R** | vira aba da Gestão de Catálogos |
| Catálogo Interno `/catalogo-interno` | Comercial | **M** | |
| Cadastros da Loja `/cadastros-loja` · Acessos das lojas `/acessos-loja` · Clientes `/clientes` · Ficha `/clientes/:id` | Comercial/CRM/Gestão | **U/I** | 3–4 telas sobre "quem é o cliente e como entra na loja" |
| Representantes e "Vendas (Dashboard)" | Comercial/CRM | **R** | **2 itens de menu para a mesma rota** `/comercial` |
| Painel Geral `/dashboard` · Relatório de vendas `/relatorio-vendas` | Gestão | **R/U** | vendas aparecem em 3 telas (com Visão geral do Comercial) |
| Redirecionamentos `/catalogo`, `/produtos-exclusivos` | — | **D** (o desvio) | |

### 6.6 CRM e atendimento
`/atendimento` (CRM Funil+WhatsApp, 4.146 linhas), `/navegador-crm`, `/painel-atendimento`, `/setores-atendimento`, `/treinar-bia`, `/lojas-parceiras`, `/funil` (sem menu, funil também dentro do CRM). **M**, com **I** para `/funil` (duplica o funil do CRM) e **R** para juntar Setores/Painel do atendimento dentro do CRM. Módulo grande e independente dos produtos.

### 6.7 Acessos, TVs e sistema
`/acessos`, `/ia-acessos`, `/login`, `/sem-acesso`, 5 TVs (`/dashboard`, `/tv/tecelagem|costura|revisao|novo-pedido`): **M**. Menu Configurações com 4 itens "em breve" sem destino (Parâmetros, Proteção de Tela, Integrações, Histórico do Sistema): **D** do menu.

**Placar do menu:** ~46 telas **M** · ~14 **U/R** (sobreposição) · ~8 **D** (itens vazios, redirecionamentos, abas duplicadas) · ~4 **I**.

---

## 7. APIs e integrações

- **33 arquivos de rota**, 626 endpoints. Maiores: `integracao.ts` (107 endpoints, 4.500 linhas — ponte, catálogo, estoque, diagnósticos), `atendimento.ts` (105), `catalogo.ts` (53 — `modelos`, cores, tamanhos, atalhos), `produtos.ts` (43), `loja.ts` (40), `pedidos.ts` (31).
- **Ponte (Syntech):** 29 chamadas — produtos, estoque, kits, prazos, clientes, representantes, carteira, pedidos (ida/volta), reposição, diagnósticos (`diag-*`: 5 que só existem para investigação).
- **Externas:** WhatsApp/Z-API (atendimento e avisos), Web Push, R2 (PDFs e imagens), IA (assistente "Big").
- **Sem uso pelo front:** `/api/push` e `/api/placar` (este é de propósito: leitura externa).
- **Rotas de diagnóstico** em `integracao.ts` (`diag`, `diag-*`) — **I/D** após validação.

---

## 8. Dependências entre módulos (resumo)

- **Loja/catálogo** depende de `erp_produtos` + `erp_estoque` + `erp_kit_receita` + `catalogo_*` + `loja_*` + `produto_visibilidade`. Mexer em **código/modelo/agrupamento** afeta loja, preços, reservas, exclusivos e autorizações de cliente (`catalogo_restricao_cliente` é por **chave de modelo**).
- **Produção** depende de `modelos` (por **nome**: parte, tassel, composição), `modelo_tamanhos` (peso para baixa de fio), `producao_*`, `romaneios_*`.
- **Baixa automática de insumos** depende de `produtos` + `produto_insumos` (ficha) + `insumos`.
- **Pedidos da loja** → ponte → Syntech → volta por status → conferência (`pedidos-erp`) → produção.
- **CRM** depende de `clientes`, `representantes`, `atend_*`; separado do restante.

---

## 9. Funcionalidades duplicadas / substituídas que continuam no ar (lista direta)

1. Reposição: `/estoque-reposicao`, `/reposicao`, `/criar-reposicao`, aba Reposição de `/produtos`.
2. Matéria-prima: `/fio-por-cor`, `/estoque-materiais`, Materiais (cadastros), aba Insumos de `/produtos`; tabelas `insumos` × `materiais`.
3. Fotos e banners: `/imagens-loja` + `/config-loja` × abas Fotos/Banners da Gestão de Catálogos.
4. Usuários/setores/operadores: abas de `/cadastros` × `/acessos`.
5. Pedidos: `/pedidos` × `/todos-pedidos`.
6. Ficha técnica: aba Ficha (Estoque) × aba da Central; Ficha de Programa × aba da Central.
7. Vendas: Painel Geral × Relatório de vendas × Visão geral do Comercial.
8. Coleções antigas (`colecoes`) × categorias/coleções da Gestão.
9. Composição: `modelos.composicao` (digitada) × `erp_produtos.composicao` (Syntech).
10. Listas de máquinas: `tecelagem_maquinas` × `ficha_maquina`.
11. Funil: `/funil` × funil dentro de `/atendimento`.
12. Itens de menu sem destino (7) e 2 itens para a mesma rota (`/comercial`).

---

## 10. Ficha técnica: o que já existe × o que realmente falta

| Pedido | Já existe? | Onde | Falta |
|---|---|---|---|
| Código, cor, tamanho, preço | **Sim** | `erp_produtos` | — |
| Composição | **Sim (2 fontes)** | Syntech + `modelos` | escolher **uma** fonte |
| Fio / galga / máquina | Parcial | `ficha_programa`, `tecelagem_maquinas`, composição Syntech | galga por **modelo** não existe |
| Peso e tempo por tamanho | **Sim** | `modelo_tamanhos` | ALANA não tem; preencher |
| Materiais por tamanho | **Sim** | `produto_insumos` | hoje por produto local (C), não por código do Syntech |
| Programa de máquina | **Sim** | `ficha_programa` | ligar ao modelo/tamanho; só 1 ficha cadastrada |
| Fotos / descrição / categoria / visibilidade | **Sim** | `loja_imagem`, `loja_produto_extra`, `catalogo_*` | — |
| **Custos, hora-máquina, impostos, comissão, markup, formação de preço** | **Não** | — | **tudo** (e só depois de validar a metodologia) |

---

## 11. Proposta de estrutura centralizada por modelo (conceito — NÃO implementado)

**Princípio:** uma única regra de "o que é um modelo" e **nenhum cadastro novo de produto/cor/tamanho**.

1. **Espinha = `erp_produtos`** (Syntech). Modelo = código base. Códigos individuais (`1012A`, `ED1012-C`…), cores, tamanhos e preços vêm **dali**, intocados.
2. **Uma função só** decide modelo, tipo (manta/capa/almofada/peseira/kit/edição) e nome — usada por loja, Gestão, Central e produção. Decisões que dependem de você: ver 13.
3. **Informações já existentes passam a ser "anexos" do modelo**, ligados por **número do modelo** (que já existe em `modelos.ref`, `catalogo_modelo.modelo`, `ficha_programa.numero`…):
   - produção: `modelos` (parte, tassel) + `modelo_tamanhos` (peso/tempo)
   - ficha de materiais: `produto_insumos` (hoje por produto local → passar a valer por código do Syntech, mantendo a baixa)
   - programa: `ficha_programa`
   - comercial: `catalogo_*`, `loja_*` (continua na Gestão, com atalho)
   - composição: **uma** fonte (Syntech) e a antiga vira só histórico
4. **Só o que não existe é criado:** custos/formação de preço (restrito ao Master).
5. **A Central vira uma tela de leitura/edição desses anexos por modelo**, não um cadastro.

---

## 12. O que eu já criei e fica sob revisão (transparência)

| Item | Publicado? | Problema | Sugestão |
|---|---|---|---|
| Central de Produtos (lista, Dados gerais, Cores e tamanhos) | **Sim** | lê `produtos` local + espelho; ALANA ×3 | reescrever sobre o espelho (A) |
| Aba Ficha de materiais | **Sim** | grava em `produto_insumos` **das linhas locais** (3 para ALANA) | religar a códigos do Syntech |
| Aba Programação | **Sim** | **tabela nova** `central_programa` em vez de `ficha_programa`/`modelo_tamanhos` | migrar/ligar às estruturas existentes |
| `central_modelo` (galga, especificação do fio) | **Sim** | tabela nova; galga/fio têm donos existentes | rever |
| Agrupamento único (`produto-modelos.ts`, teste, migração 0256) | **Não** — **pausado e guardado fora** do projeto (stash) | foi feito antes de eu entender que a loja usa outra regra | só retomar depois da sua decisão |
Nenhum desses itens apaga ou altera dados existentes. As 2 tabelas novas devem ter poucas linhas (não conferi em produção).

---

## 13. Plano de simplificação (para aprovação — nada será feito sem o seu "ok")

**Fase 0 — Decisões (você):**
1. **Qual é "o modelo"?** (a) número do código (Gestão hoje) **ou** (b) como a loja agrupa (ED separado). Sugestão: **(a)** como modelo, **e** o tipo "Edição limitada" como uma **seção dentro** do modelo (na loja continua aparecendo como cartão próprio).
2. Códigos locais sem correspondência no Syntech (`OC…`, `OT…`): são **legados** a desativar ou fazem parte do estoque que vocês controlam?
3. Composição: usar **só a do Syntech** e aposentar a digitada?
4. As 4 perguntas de metodologia de custos (impostos/comissão, etapas, indiretos, preço do fio).

**Fase 1 — Sem risco (só aparência e menu; reversível):** esconder itens de menu vazios (7), unificar os 2 itens de `/comercial`; passar **Imagens** e **Config. catálogo** a atalhos para a Gestão de Catálogos; esconder abas duplicadas de `/cadastros`; mesclar 4 telas de reposição em **uma** entrada de menu.
**Fase 2 — Regra única de modelo:** retomar o módulo pausado (ou novo, conforme Fase 0), com teste, sem mudar chaves usadas por autorizações de cliente sem migração.
**Fase 3 — Central sobre o espelho:** refazer Dados gerais/Cores e tamanhos lendo só `erp_produtos`; ligar anexos existentes; **remover** as 2 tabelas novas se vazias.
**Fase 4 — Ficha técnica:** ligar `produto_insumos` a códigos do Syntech; `ficha_programa` ao modelo; peso/tempo em `modelo_tamanhos`; composição única.
**Fase 5 — Custos e formação de preço** (restrito ao Master), após validar a metodologia.
**Fase 6 — Limpeza:** descontinuar telas antigas **depois** de validação de uso (nada é apagado antes); tabelas só após conferência.

**Riscos principais:** mudar a chave de modelo afeta **autorizações de cliente em produtos exclusivos**, **liberação de produtos novos** e **categorias**; tudo isso precisa de migração e teste antes. Mexer em `produtos`/`produto_insumos` afeta a **baixa automática**.
