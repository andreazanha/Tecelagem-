# Auditoria estrutural do sistema Big Tricot — diagnóstico e proposta de simplificação (v2)

> **Etapa de AUDITORIA. Somente leitura.** Nada foi alterado, criado, excluído, migrado ou publicado. Os números e os dados de ALANA são **reais**, lidos do sistema em produção por consultas de leitura e do próprio código.
> **Aguardando a sua aprovação** antes de qualquer mudança.
> Método: leitura do código (74 rotas de tela, 74 arquivos de tela, 33 arquivos de API, 255 migrações, ponte do Syntech), cruzamento automático **tela → APIs → tabelas**, histórico do git (data da 1ª versão de cada tela) e consultas de leitura aos dados reais.
> Aviso de leitura: a coluna "tabelas" do Anexo A é montada automaticamente pelos endpoints que cada tela chama; tabelas com nomes iguais a colunas (`cores`, `tamanhos`, `pedidos`…) podem aparecer a mais. Onde isso importa, conferi a mão (seção 5).

---

## 1. Resumo (em português simples)

1. **A integração com o Syntech começou em 01/10/2026** (ponte + espelho `erp_produtos`). **41 telas nasceram antes** disso (sistema original, sem Syntech) e **26 depois**. Quase todo o "estoque/reposição" e o "catálogo" são pós-Syntech; quase toda a "produção", "cadastros" e "CRM" são pré-Syntech.
2. **O Syntech já entrega tudo que descreve o produto**: 297 códigos ativos, 38 modelos, cada código com cores, tamanhos **e preço por tamanho**, grupo, composição e estoque. Essas informações já funcionam e alimentam a loja.
3. **Mesmo assim sobraram 4 cadastros internos que repetem o produto** (modelos, produtos locais, listas de cores/tamanhos/fios, coleções antigas) e **6 jeitos diferentes de agrupar "por modelo"**. Por isso o mesmo modelo aparece 1, 2 ou 3 vezes conforme a tela (ALANA: 2 · 1 · 3 · 1).
4. **O cadastro antigo de modelos NÃO é lixo**: ele guarda informações que o Syntech **não tem** e a produção usa todo dia (parte 1/2, tassel, pronta-entrega). Essas precisam ser **preservadas** e ligadas ao modelo.
5. **Dos 14 itens que você listou**, 9 são sobreposições reais (unificáveis sem perder recurso), 2 devem continuar (Gestão de Catálogos e Estoque do Syntech), 2 são complementares (Pedidos da Loja × Pedidos Syntech) e 1 é a Central, que eu criei e precisa ser refeita sobre o espelho.
6. **Custos e formação de preço não existem em lugar nenhum do sistema.** É a única funcionalidade realmente nova da ficha técnica.
7. **A Central de Produtos que eu publiquei errou o caminho** (misturou o espelho com um cadastro local e criou 2 tabelas novas). A seção 7 diz exatamente o que fazer com ela.

---

## 2. De onde vem cada informação: Syntech × interno

### 2.1 Vem do Syntech (somente leitura; a ponte lê a cada 2 min)
| Informação | Fica em | Observação real |
|---|---|---|
| Código, nome, unidade, **classe**, **grupo** | `erp_produtos` | 297 ativos; grupos: Pronta Entrega 89 · Edição Limitada 81 · Polisoft 51 · Insumos Kits 45 · Soft 27 · Kits 2 · Artelassê 2 |
| **Cores** (número, nome, hex) por código | `erp_produtos.cores` | ALANA: 21 cores |
| **Tamanhos** por código, com **preço atacado/varejo** | `erp_produtos.tamanhos` | varejo = atacado +10% (ALANA 45×45: R$107 / R$117,70) |
| Promoção / desconto | `preco_*_promo`, `desconto_pct` | |
| **Composição e fios** | `erp_produtos.composicao`, `fios` | 297/297 com composição (45 são "100% DIVERSOS", a corrigir no Syntech) |
| Estoque por peça/cor/tamanho | `erp_estoque` (+ histórico) | |
| Receita de kit | `erp_kit_receita` | kits são controlados aqui, o Syntech não os reconhece |
| Formas de pagamento | `erp_prazos` | |
| Clientes, representantes, carteira | `clientes`, `representantes` | também enviamos cliente/pedido novo (única escrita permitida) |
| Status do pedido (1/5/10/20/30) | `pedidos` (campos erp_*) | lido pelo NÚMERO em `PEDIDO_RASTR` |

### 2.2 É cadastrado/mantido internamente (o Syntech não tem)
- **Produção por fase** (Tecelagem→Transporte), pausas, romaneios, prestadores/costureiras, etiquetas.
- **Atributos de produção por modelo**: parte 1/2, tassel (peseira/almofada), etiqueta de colar, pronta-entrega (tabela `modelos`).
- **Peso e tempo por tamanho** (`modelo_tamanhos`) — usados na baixa de fio.
- **Ficha de materiais** (`produto_insumos`) e estoque de aviamentos/fios (`insumos`/`materiais`/`cores.saldo`).
- **Ficha de programa de máquina** (`ficha_programa`), controle de máquinas da tecelagem.
- **Catálogo comercial**: fotos, descrições, banners, categorias/coleções, visibilidade/exclusivos, agrupamento manual.
- **CRM/WhatsApp/IA**, acessos e permissões, usuário IA, ordens de compra, reservas/conferência de pedidos da loja.
- **Nada de custo, hora-máquina, imposto, comissão ou markup existe** (nem lá nem aqui).

---

## 3. Linha do tempo: antes e depois do Syntech

| Fase | Período | O que nasceu |
|---|---|---|
| **Sistema original (sem Syntech)** | 30/05 → 30/09/2026 | Pedido por **PDF do ERP** (`/pedidos/novo`), cadastro de modelos/cores/tamanhos/materiais (`/cadastros`, 19/06), os 8 quadros de produção, romaneios, relatórios, dashboards/TVs, acessos, CRM/WhatsApp (jul), comercial/representantes, produtos locais e ficha (05/07), cores/tamanhos/materiais (09/07), estoque de materiais e fios (22–23/07) |
| **Integração Syntech** | **01/10/2026** (ponte + `erp_produtos`) | Pedidos Syntech (01/10), loja B2B (08/10), Configurar catálogo (15/10), Cadastros da Loja (19/10), Estoque do Syntech (21/10), **Ficha de Programa (23/10)**, Imagens da loja (30/10), Auditoria do catálogo (31/10) |
| **Estoque/reposição sobre o Syntech** | nov/2026 | Visão do estoque, Inventário, Baixa, Precisa Produzir (09–10/11), **Estoque & Reposição (16/11)**, **Criar reposição (23/11)**, **Reposição novo (26/11)** |
| **Catálogos e Central** | 30/11 → 02/12/2026 | Gestão de Catálogos, Catálogo Interno, Acessos das lojas, usuário IA, **Central de Produtos (01/12)** |

**Consequência:** o processo original (PDF do ERP → classificar pelo cadastro de modelos **por nome**) continua no sistema ao lado do novo (ponte → espelho → Pedidos Syntech). Os dois convivem; o cadastro de modelos é a "ponte" entre eles.

---

## 4. ALANA — o caso real, ponta a ponta

### 4.1 No Syntech (espelho) — 6 códigos
| Código | Produto | Grupo | Tamanhos (preço atacado) | Cores |
|---|---|---|---|---|
| `1012A` | ALMOFADA ALANA | SOFT | 45×45 R$107 · 55×35 R$99 · 50×50 R$111 | 21 |
| `1012C` | CAPA ALANA | SOFT | 45×45 R$84 · 55×35 R$81 · 50×50 R$86 | 21 |
| `1012P` | PESEIRA ALANA | SOFT | 7 tamanhos: 60×200 R$173 · 70×220 R$188 · 70×250 R$210 … até 120×180 | 21 |
| `ED1012-A` / `-C` | Almofada / Capa (Edição Limitada) | Ed. Limitada | mesmos 3 tamanhos e preços | 21 |
| `ED1012-P` | Peseira (Edição Limitada) | Ed. Limitada | 9 tamanhos: 60×150 R$158 … 120×180 | 21 |
Cores: Avelã, Bege Novo, Blue Jeans, Branco, Cobre, Cobre Escuro, Colmeia, Geada, Grafite, Marinho Claro, Marsala, Maré, Neve, Pingo de Ouro, Preto, Rosa Prata, Tornado, Verde Armani, Verde Mata, Verde Pinho, Vermelho Fogo.
**Tudo já está no Syntech: nada disso precisa ser cadastrado de novo.**

### 4.2 Nos cadastros internos
| Cadastro | O que tem de ALANA |
|---|---|
| `modelos` (cadastro antigo) | 1 linha: **Alana · ref 1012 · parte 2 · composição "100% ACRÍLICO"**; listas de cores/tamanhos/materiais/combinações **vazias** |
| `produtos` (local) | 3 linhas: `OC1012` almofada 45X45 AVELA · `OT1012` KIT ALANA 120X180 GRAFITE (estoque −2) · `1012` "PES ALANA" 90X200 BEGE NOVO. **Nenhum desses 3 códigos existe no Syntech** (lá é `1012A/C/P`) |
| `modelo_tamanhos` (peso/tempo) | nenhum |
| `produto_insumos` (ficha de materiais) | nenhuma |
| `ficha_programa` | nenhuma (só existe 1 ficha no sistema, de outro produto) |
| `catalogo_*` / `loja_*` | dados comerciais por modelo `1012` (fotos, visibilidade) — *não consegui ler por consulta de leitura; conferir na Gestão de Catálogos* |

### 4.3 Quantas vezes ALANA aparece, por tela
| Onde | Vezes | Motivo |
|---|---|---|
| **Loja (catálogo)** | **2 cartões**: "ALANA" e "ALANA Edição Limitada" | `baseCod` mantém o prefixo `ED` → base `ED1012-` (por desenho: Ed. Limitada é seção própria) *(deduzido do código)* |
| **Gestão de Catálogos** | **1 linha** (modelo `1012`) | `modeloDe` ignora ED/KT e usa o número |
| **Central de Produtos** | **3 linhas** (`1012`, `oc1012`, `ot1012`) | códigos locais `OC…`/`OT…` com prefixo desconhecido viram "modelos" separados *(deduzido do código; confira abrindo a tela)* |
| **Produção / PDFs** | 1, pelo **nome** "Alana" | classificação casa por nome com `modelos` |

---

## 5. Análise dos 14 itens que você listou

Para cada um: finalidade real · quando nasceu · tabelas · APIs · de onde vêm os dados · quem depende dele · veredito.

### 5.1 Cadastro antigo de produtos — `/cadastros?aba=produtos` (arquivo de 3.554 linhas)
- **Finalidade real:** cadastro de **modelos** (não de produtos): nome, parte 1/2, composição digitada, ref, tassel peseira/almofada, etiqueta de colar, pronta-entrega + listas de cores, tamanhos e combinações + coleções.
- **Nasceu:** 19/06/2026 (**antes** do Syntech). **Tabelas:** `modelos` (33 linhas), `modelo_cores`, `modelo_tamanhos`, `modelo_combinacoes`, `modelo_combinacao_guias`, `colecoes`, `colecao_produtos`. **APIs:** `/api/modelos`, `/api/colecoes`, `/api/cores`, `/api/tamanhos`.
- **Dados:** 100% internos (digitados).
- **Quem depende:** **a produção.** `pedidos.ts:51`, `producao.ts:264`, `romaneios.ts:13` e `loja.ts:1398` leem `modelos` (parte, composição, ref, tassel, pronta-entrega) para classificar cada pedido, inclusive os que vêm do Syntech/loja. Também: Criar pedido (PDF), Impressão de etiquetas, PDFs da Tecelagem.
- **Achado real:** o Syntech tem **38 modelos**; o cadastro antigo tem **33**: **10 modelos do Syntech não têm linha** e **3 modelos antigos apontam para refs que não existem mais no Syntech** (Native 1104, Pérola 1087, Rice 1086).
- **Veredito: REORGANIZAR/UNIFICAR.** Manter os **atributos de produção** (parte, tassel, etiqueta, pronta-entrega) como anexo do modelo; **descartar** as listas de cores/tamanhos/combinações (o Syntech já tem) e a composição digitada (o Syntech tem).

### 5.2 Central de Produtos — `/central-produtos` (minha, 01/12)
- **Finalidade pretendida:** uma linha por modelo com todas as informações. **Real:** lista por modelo + Dados gerais + Cores e tamanhos + Ficha de materiais + Programação.
- **Tabelas:** lê `erp_produtos`, **`produtos` (local)**, `modelo_tamanhos`, `produto_insumos`, `ficha_programa`, `catalogo_*`; **grava** em `central_modelo` e `central_programa` (**novas**) e em `produto_insumos`. **APIs:** `/api/central`.
- **Problemas:** (1) variações = cadastro local (3 linhas p/ ALANA) em vez do espelho (6 códigos × 21 cores); (2) códigos locais legados viram modelos separados; (3) criou tabelas novas para galga/fio/programa que já tinham donos; (4) agrupamento é uma cópia da regra da Gestão.
- **Veredito: REFAZER SOBRE O ESPELHO** (seção 7). Hoje: **investigar/não ampliar**.

### 5.3 Gestão de Catálogos — `/gestao-catalogos` (30/11)
- **Finalidade real:** tudo que é **comercial por modelo**: modelos, fotos, categorias/coleções, banners, visibilidade/exclusivos, liberação de produto novo, restrição por cliente, agrupamento manual.
- **Tabelas:** `catalogo_agrupa/categoria/colecao/modelo/liberado_ref/restricao_cliente`, `produto_visibilidade`, `loja_imagem`, `loja_produto_extra`, `erp_produtos`. **APIs:** `/api/visibilidade`, `/api/integracao`.
- **Dados:** Syntech (códigos/nomes) + internos (comercial). **Modelo = número do código.**
- **Dependências:** a loja, o catálogo interno, os exclusivos e as **autorizações de cliente** (chave = modelo).
- **Veredito: MANTER** como casa das informações comerciais; absorve Imagens, Configurar catálogo e Auditoria.

### 5.4 Cadastro de tamanhos — `/cadastros?aba=tamanhos`
- **Finalidade real:** lista de tamanhos (`tamanhos`: nome, ordem — usada só por `catalogo.ts`) e, por modelo × tamanho, **peso (kg) e tempo (min)** (`modelo_tamanhos`).
- **Nasceu:** 19/06 (antes). **Dados:** internos.
- **Quem depende:** `estoque-baixa.ts:68` usa o **peso** para baixar fio do estoque.
- **Achado:** a lista de tamanhos **repete** o que o Syntech já dá por código. O que **não** repete é peso/tempo (ALANA não tem).
- **Veredito: UNIFICAR.** Descartar a lista (vem do Syntech); manter peso/tempo como anexo de modelo × tamanho.

### 5.5 Ficha Técnica — `/produtos?aba=ficha` (05/07, antes) e Ficha de Programa — `/ficha-programa` (23/10)
- **Ficha de materiais:** `produto_insumos` por **produto local** (qtd por unidade, ligada a `insumos`); alimenta a **baixa automática** na entrada de estoque (`produtos.ts:427,799`). **Dados internos.**
- **Ficha de programa:** `ficha_programa` (nº programa, máquina, galga, fio, peso, tempo, guias, graduação, velocidade, foto) — **1 ficha cadastrada**, sem vínculo com modelo.
- **Veredito: UNIFICAR** no modelo. Ligar a ficha de materiais ao **código do Syntech** (hoje está presa a 80 linhas locais, 53 sem correspondente no Syntech) mantendo a baixa; ligar a ficha de programa ao modelo/tamanho.

### 5.6 Imagens da loja — `/imagens-loja` (30/10) e 5.7 Configuração do catálogo — `/config-loja` (15/10)
- **Finalidade real:** (a) foto do produto e de cada cor → `loja_imagem`; (b) banners/vídeos/textos → `config` + `loja_produto_extra`. **Dados internos**, depois do Syntech.
- **Achado:** a Gestão de Catálogos já tem as abas **Fotos** e **Banners/Configurações** lendo **as mesmas tabelas**.
- **Dependências:** a loja lê `loja_imagem`/`loja_produto_extra` (os dados ficam; só a tela sobra).
- **Veredito: UNIFICAR** na Gestão de Catálogos; telas antigas → **descontinuar após validação**.

### 5.8 Estoque e Reposição `/estoque-reposicao` (16/11) · 5.9 Reposição (novo) `/reposicao` (26/11) · 5.10 Criar reposição `/criar-reposicao` (23/11)
- **Finalidade real (as três):** decidir **o que repor** do estoque de pronta-entrega: necessidade × mínimo, aprovar, lançar ordem de produção, acompanhar.
- **Tabelas:** `estoque_min`, `reposicao_aprovacoes`, `reposicao_alertas`, `reposicao_lancamentos`, `producao_op_estoque`, `erp_produtos`, `erp_estoque`, `erp_kit_receita`. **APIs:** `/api/integracao`, `/api/reposicao`. **Dados:** Syntech (estoque, kits) + internos (mínimos, lançamentos).
- **Mais:** `Precisa Produzir` (09/11) e a aba "Reposição" de `/produtos` tratam do mesmo tema.
- **Dependências:** Preparar Entrada e Separação Pronta Entrega leem `producao_op_estoque`/`reposicao_lancamentos`.
- **Veredito: UNIFICAR** em **uma** entrada "Reposição" com abas (Necessidade · Criar · Acompanhar), reaproveitando as telas novas; a antiga → **descontinuar após validação**.

### 5.11 Estoque do Syntech — `/estoque-syntech` (21/10)
- **Finalidade real:** espelho do saldo por modelo/cor/tamanho (igual à tela do Syntech). **Tabelas:** `erp_estoque`, `erp_produtos`, `erp_reserva`. **Dados:** Syntech (somente leitura).
- **Veredito: MANTER** (é leitura do espelho; Visão do Estoque e Inventário bebem da mesma fonte).

### 5.12 Cadastro e estoque de materiais
- Hoje **3 telas** para matéria-prima: `/fio-por-cor` (saldo de fios em `cores.saldo`), `/estoque-materiais` (aviamentos em `materiais`/`material_mov`) e `/cadastros?aba=materiais`; mais a aba **Insumos** de `/produtos` (tabela `insumos`, **antiga**).
- **Duas tabelas de materiais:** `insumos` (05/07, usada só por `produtos.ts` e pela ficha de materiais) × `materiais` (09/07, usada por compras, baixa e catálogo). A **ficha técnica aponta para `insumos`**.
- **Dados:** internos (preço/fornecedor vêm de compra). QR codes apontam para `/estoque-scan`.
- **Veredito: UNIFICAR** em "Matéria-prima" (fios + materiais) e decidir **uma** tabela (precisa de migração planejada; a baixa automática depende).

### 5.13 Pedidos da Loja B2B — `/loja-pedidos` (08/10) × 5.14 Pedidos Syntech — `/pedidos-erp` (01/10)
- **São o MESMO pedido em fases diferentes**: Loja B2B = pedido que o cliente/representante fez e foi (ou será) enviado ao Syntech, com **status real** lido por número; Pedidos Syntech = depois que a Big **aprovou** no Syntech, para **conferir/separar/produzir/explodir kit**. Tabelas: `pedidos`, `pedido_itens`, `erp_reserva`, `erp_*`.
- **Dependências:** ponte (ida/volta), reservas, produção, catálogo.
- **Veredito: COMPLEMENTARES** — manter as duas funções, mas numa só área "Pedidos" com abas (Da loja · Conferência Syntech · Todos).

---

## 6. Mapa de sobreposição de "o que é um produto/modelo"

### 6.1 Cadastros que descrevem o mesmo produto
| # | Estrutura | Chave | Nasceu | Situação |
|---|---|---|---|---|
| A | **`erp_produtos`** (espelho) | **código** | 01/10 | **fonte da verdade** |
| B | `modelos` (+ cores/tamanhos/combinações) | **nome** | 19/06 | repete A; única parte insubstituível: parte, tassel, etiqueta, pronta-entrega, peso/tempo |
| C | `produtos` local (80 linhas; **53 sem correspondente no Syntech**; só 15 com estoque ≠ 0) | código local | 05/07 | cadastro de **estoque** (entradas, kits, ficha); não representa o produto |
| D | `cores`, `tamanhos`, `tipos_fio`, `insumo_cores` | nome | jun/jul | cores/tamanhos já existem em A; `cores` tem também **saldo de fio** (não é só cadastro) |
| E | `colecoes`/`colecao_produtos` × `catalogo_categoria/colecao/modelo` | — | jun × nov | duas versões do mesmo conceito |

### 6.2 Seis jeitos de agrupar por modelo
1. `baseCod` (loja) · 2. `modeloDe/baseDoRef` (Gestão/visibilidade) · 3. `modeloDe` por **nome** (produção) · 4. tabela `modelos` por **nome** · 5. `agruparModelos` no **navegador** (Gestão) · 6. `agrupar` da Central. O agrupamento manual (`catalogo_agrupa`) só vale para 1, 2, 5 e 6.

---

## 7. Central de Produtos — análise e proposta

### 7.1 O que fazer com o que já está publicado
| Parte publicada | Veredito | Por quê |
|---|---|---|
| Lista por modelo | **refazer** sobre o espelho | hoje mistura `produtos` local |
| Dados gerais | **manter a ideia**, refazer a leitura | composição/grupo/classe do Syntech ✔; galga/fio precisam de dono definido |
| Cores e tamanhos | **refazer** | deve mostrar os 6 códigos × 21 cores × tamanhos **com preço**, vindos do Syntech |
| Ficha de materiais | **religar** | gravar por **código do Syntech** (hoje presa às linhas locais) mantendo a baixa |
| Programação | **religar** | usar `ficha_programa` + `modelo_tamanhos` em vez de `central_programa` |
| `central_modelo`, `central_programa` | **candidatas a remover** | 2 tabelas novas, poucas linhas (não conferi) |

### 7.2 Estrutura proposta (conceito — nada será criado antes da sua aprovação)
**ALANA aparece uma vez.** Ao abrir:
- **Cabeçalho:** foto, "ALANA", modelo `1012`, composição (Syntech), grupo, situação.
- **Referências comerciais (por tipo):** Manta/Peseira `1012P`, Capa `1012C`, Almofada `1012A`, Kit (receita), **Edição limitada** `ED1012-A/-C/-P` — todos os **códigos originais do Syntech** preservados, cada um com seus tamanhos e preços.
- **Cores e tamanhos:** a grade real do Syntech (21 cores × tamanhos), com o preço atual de cada tamanho.
- **Imagens:** as da Gestão de Catálogos (mesma tabela), por modelo e por cor.
- **Ficha técnica:** materiais por **código/tamanho** (mantendo baixa), peso e tempo por tamanho, atributos de produção do modelo (parte, tassel…).
- **Programação:** ficha de programa ligada ao modelo/tamanho.
- **Custos e preços** (só Master): depois da metodologia validada; compara com o preço atual do Syntech.
- **Comercial:** atalho para a Gestão de Catálogos.
**Nenhum cadastro novo de produto/cor/tamanho. Só é criado o que não existe: custos.**

### 7.3 Regra única de "modelo" (decisão sua)
- **Opção A (sugerida):** modelo = **número do código** (como a Gestão faz). `ED…` e `KT…` entram **dentro** do modelo como seção/tipo ("Edição limitada", "Kit"). A loja continua mostrando a Edição Limitada em cartão próprio, se vocês quiserem.
- **Opção B:** modelo = como a loja agrupa hoje (Edição Limitada = outro modelo).
- **Tratar à parte (por segurança):** códigos de **cliente exclusivo** (ex.: `CL1090-C`, `CL1090-P`, grupo ARTELASSE) **nunca** juntam com produto público por regra automática; só **à mão**. Códigos locais sem correspondente no Syntech (`OC…`, `OT…`, `OM…`, `KT…` antigos) ficam fora até você decidir se são legado.
- **Ponto de atenção:** autorizações de cliente para exclusivos (`catalogo_restricao_cliente`), liberação de produto novo e categorias usam a **chave do modelo** — qualquer mudança na regra exige migração e teste.

---

## 8. Funcionalidades duplicadas / substituídas que continuam no ar
1. Reposição: `/estoque-reposicao`, `/reposicao`, `/criar-reposicao`, aba Reposição de `/produtos`, `/precisa-produzir`.
2. Matéria-prima: `/fio-por-cor`, `/estoque-materiais`, Materiais (cadastros), aba Insumos; tabelas `insumos` × `materiais`.
3. Fotos/banners: `/imagens-loja` + `/config-loja` × abas da Gestão de Catálogos.
4. Usuários/setores/operadores: abas de `/cadastros` × `/acessos`.
5. Pedidos: `/pedidos` (lista antiga) × `/todos-pedidos`; Criar pedido por PDF × Pedidos Syntech.
6. Ficha técnica: aba Ficha (Estoque) × Central; Ficha de Programa × Central.
7. Vendas: Painel Geral × Relatório de vendas × Visão geral do Comercial.
8. Coleções antigas × categorias/coleções da Gestão.
9. Composição: `modelos.composicao` × `erp_produtos.composicao`.
10. Máquinas: `tecelagem_maquinas` × `ficha_maquina`.
11. Funil: `/funil` × funil dentro de `/atendimento`.
12. Clientes/acesso à loja: Clientes × Cadastros da Loja × Acessos das lojas.
13. Menu: 7 itens sem destino; 2 itens para a mesma rota (`/comercial`).

---

## 9. Telas antigas que ainda têm dependências em outros setores
| Tela/estrutura antiga | Quem depende | Impacto se sair |
|---|---|---|
| Cadastro de modelos (`modelos`) | **Produção, Romaneios, pedidos da loja, PDFs, Etiquetas, Criar pedido** | classificação de pedido por parte/tassel quebra |
| `modelo_tamanhos` (peso) | Baixa de fio (`estoque-baixa.ts`) | estoque de fio descontado errado |
| `cores` (saldo de fio) | `/fio-por-cor`, baixa de estoque, QR | perde o controle de fio |
| `produtos` + `produto_mov` | Separação Pronta Entrega (`/estoque`), baixa de insumos, Preparar Entrada | entradas de kit param |
| `produto_insumos` + `insumos` | baixa automática de insumos | baixa deixa de funcionar |
| Criar pedido (PDF) | PCP, se ainda usado | pedidos manuais sem ponte |
| Imagens/Config loja (dados) | **a loja** lê `loja_imagem`, `loja_produto_extra` | os dados ficam; só a tela é substituída |
| `ficha_programa` | nenhuma dependência de produção identificada | — |
| Aba Reposição / `estoque-reposicao` | Preparar Entrada, Precisa Produzir | trocar por tela única |

---

## 10. O que pode ser unificado sem perder recurso
| Unificar | Em | Recursos preservados |
|---|---|---|
| Imagens da loja + Configurar catálogo + Auditoria do catálogo | **Gestão de Catálogos** (abas Fotos, Banners, Config., Auditoria) | mesmos dados/tabelas |
| Estoque & Reposição + Reposição + Criar reposição + Precisa Produzir | **Reposição** (abas) | necessidade, criação, acompanhamento, mínimos |
| Fio por cor + Materiais + Entrada/Saída + Insumos | **Matéria-prima** (abas) | saldo, QR, compras |
| Pedidos da Loja + Pedidos Syntech + Todos os pedidos (+ lista antiga) | **Pedidos** (abas) | status real, conferência, rastreio |
| Painel Geral + Relatório de vendas + Visão geral do Comercial | **Vendas** | gráficos e rankings |
| Cadastro de modelos + Tamanhos + Ficha técnica + Ficha de programa | **Central de Produtos (por modelo)** | parte/tassel, peso/tempo, ficha, programa |
| Setores/Painel do atendimento + Funil + Navegador CRM | **CRM** | tudo |
| Clientes + Cadastros da Loja + Acessos das lojas | **Clientes** (abas: Cadastro · Acesso à loja) | importação, regiões, senhas |
| Abas Operadores/Setores/Usuários de `/cadastros` | **Acessos** (já existe) | — |

## 11. O que pode eventualmente ser desativado (somente após validação)
O sistema **não registra qual tela cada pessoa abre** — por isso nada deve sair sem perguntar às equipes (e, com sua autorização, medir o uso por algumas semanas).
| Candidata | Condição para desativar |
|---|---|
| `/pedidos` (lista antiga) | `/todos-pedidos` cobre; trocar os botões "voltar" |
| `/imagens-loja`, `/config-loja` | abas da Gestão equivalentes validadas |
| `/estoque-reposicao` | Reposição unificada validada |
| Abas Operadores/Setores/Usuários de `/cadastros` | `/acessos` validado |
| `/diag-syntech` e rotas `diag-*` | confirmar que a investigação terminou |
| 7 itens de menu "em breve" | remover do menu (não há tela) |
| Redirecionamentos `/catalogo`, `/produtos-exclusivos` | após atualizar atalhos/favoritos |
| Criar pedido por PDF | **só se** o PCP confirmar que não usa mais |
| Tabelas (`insumos` ou `materiais`, `colecoes`, `central_*`, `contadores`) | **por último**, com migração, após as telas |

---

## 12. Proposta de reorganização completa do menu (conceito)

**Princípios:** menu só no topo; 1 casa por assunto; rótulos em linguagem do dia a dia; abas dentro das telas em vez de itens soltos; permissões atuais preservadas.

| Menu | Itens (cada um com abas quando indicado) |
|---|---|
| **CRM** | CRM (Conversas · Funil · Navegador · Painel do gestor · Setores) · Clientes (Cadastro · Acesso à loja) · Lojas parceiras · Treinar a Big |
| **Comercial** | Vendas (Visão geral · Relatórios · Ranking) · Representantes (carteira, automações) · **Catálogos**: Gestão de Catálogos (Modelos · Fotos · Categorias · Banners · Visibilidade · Auditoria) · Catálogo Interno · Abrir loja · Abrir área do representante |
| **Pedidos** | Pedidos (Todos · Da loja B2B · Conferência Syntech) · Criar pedido* (*se ainda usado) |
| **Produtos** | **Central de Produtos** (por modelo: Dados gerais · Referências e cores · Ficha técnica · Programação · Custos* · Catálogo) |
| **Produção** | PCP (Aprovação · Romaneios · Etiquetas) · Tecelagem · Passadoria · Corte · Costura · Revisão · Expedição · Fiscal · Transporte · Separação Pronta Entrega |
| **Estoque** | Visão · Estoque do Syntech · Inventário · Baixa · **Reposição** (Necessidade · Criar · Acompanhar) · **Matéria-prima** (Fios · Materiais · Entrada/Saída · Compras) |
| **Compras** | Ordens de compra · Compras sugeridas · Fornecedores |
| **Gestão** *(admin)* | Painel geral · Relatórios (Produção · Estoque · Vendas) · Controle (Reservas protegidas · Tecelagem · Aviso do Corte) · Acessos (Usuários · Lojas · Usuário IA) |
| **Configurações** | Cadastros auxiliares (Fios e cores · Materiais · Máquinas e galgas · Tamanhos* ) · Motivos de pausa · Parâmetros de custo e preço* (Master) · Painéis de TV |
\* só se mantido após a decisão correspondente.
**Resultado:** de ~73 itens de menu para ~30 entradas; nenhum recurso removido.

---

## 13. Plano de simplificação (para sua aprovação — nada é feito sem o seu "ok")

**Fase 0 — Decisões suas (não envolve código):**
1. Regra de "modelo": **A** (número do código) ou **B** (como a loja agrupa)? — recomendo A.
2. Códigos locais sem correspondente no Syntech (`OC…`, `OT…`, `OM…`, `KT…` antigos, `AKORA`, `MLUMI`): são **legado** ou parte do estoque que vocês controlam?
3. Composição: usar **só a do Syntech**?
4. "Criar pedido por PDF" ainda é usado pelo PCP?
5. Metodologia de custos (4 perguntas já enviadas).

**Fase 1 — Menu e rótulos (sem risco, reversível):** esconder os 7 itens vazios; unir os 2 itens de `/comercial`; reorganizar menus como na seção 12 mantendo as telas atuais por trás.
**Fase 2 — Unificar telas por abas** (Gestão de Catálogos, Reposição, Matéria-prima, Pedidos): sem mudar dados nem regras.
**Fase 3 — Regra única de modelo** (conforme Fase 0), com testes automáticos e migração das chaves usadas por autorizações de cliente.
**Fase 4 — Central de Produtos sobre o espelho**, ligando os anexos existentes; remover `central_*` se vazias.
**Fase 5 — Ficha técnica:** ficha de materiais por código do Syntech; peso/tempo por tamanho; programa ligado ao modelo; composição única.
**Fase 6 — Custos e preços** (Master).
**Fase 7 — Limpeza:** descontinuar telas antigas **após validação de uso** e só então tabelas redundantes, com migração.

**Riscos principais:** (a) mudar a chave de modelo afeta **exclusivos, liberações e categorias**; (b) mexer em `produtos`/`produto_insumos`/`insumos` afeta a **baixa automática**; (c) mexer em `modelos` afeta a **classificação da produção**; (d) `cores` tem **saldo de fio**. Todas exigem migração + teste antes.

---

## 14. Estado do trabalho que eu estava fazendo
- **Publicado (sob revisão):** Central etapas 1–3 (migrações 0254 e 0255 aplicadas).
- **Pausado e guardado fora do projeto (não aplicado):** módulo de agrupamento único + teste + migração 0256.
- **Nada novo foi criado nesta auditoria** — só este documento e a regra no CLAUDE.md (seção 4.0).

---

## Anexo A — Inventário completo de telas e rotas (71 rotas)
Classe: **M** manter · **R** reorganizar · **U** unificar · **D** descontinuar após validação · **I** investigar. "Antes/depois" = 1ª versão da tela em relação a 01/10/2026 (início da integração). Totais: **M 44 · R 8 · U 9 · D 1 · I 9**. 17 telas leem dados do Syntech.

| Rota | Finalidade real | 1ª versão | Lê/usa Syntech | APIs (/api/…) | Tabelas tocadas pelos endpoints que a tela chama | Quem leva para ela (outras telas) | Classe — observação |
|---|---|---|---|---|---|---|---|
| `/dashboard` | Painel Geral (e Painel TV): números do dia por setor | 2026-06-20 (antes) | não | dashboard | avisos, pedidos, pedido_itens, costura, producao, expedicao | — | **R** — juntar com os outros painéis de vendas |
| `/tv/tecelagem` | Tela de TV da Tecelagem (somente leitura) | 2026-06-21 (antes) | não | dashboard | pedidos, pedido_itens, producao | — | **M** |
| `/tv/costura` | Tela de TV da Costura | 2026-06-21 (antes) | não | dashboard | pedidos, costura, producao, avisos, operadores | — | **M** |
| `/tv/revisao` | Tela de TV da Revisão | 2026-06-21 (antes) | não | dashboard | pedidos, producao, avisos, operadores | — | **M** |
| `/tv/novo-pedido` | Tela de TV: avisa pedido novo | 2026-06-22 (antes) | não | — | — | — | **M** |
| `/login` | Entrada no sistema | 2026-06-21 (antes) | não | usuarios | usuarios | — | **M** |
| `/sem-acesso` | Aviso de falta de permissão | — | — | — | — | — | **M** |
| `/pedidos` | Lista ANTIGA de pedidos (de antes do rastreio por fase) | 2026-06-19 (antes) | não | pedidos | pedidos, pedido_itens, producao, producao_eventos, romaneios_costura, romaneios_tassel | NovoPedido, PedidoDetalhe | **U** — duplica /todos-pedidos; só é alcançada por botões 'voltar' de Criar pedido e Detalhe |
| `/pedidos/novo` | Criar pedido a partir do PDF do ERP (importa e classifica pelo cadastro de modelos) | 2026-06-19 (antes) | não | modelos, pedidos | pedidos, modelos, pedido_itens, producao, clientes, cores | Pedidos | **I** — nasceu ANTES da ponte; hoje o pedido chega sozinho em Pedidos Syntech — ver se o PCP ainda usa |
| `/pedidos/:id/editar` | Editar pedido criado por PDF | 2026-06-19 (antes) | não | modelos, pedidos | pedidos, modelos, pedido_itens, producao, clientes, cores | — | **I** — junto com Criar pedido |
| `/pedidos/:id` | Detalhe do pedido (itens, avisos, produção, romaneios) | 2026-06-19 (antes) | não | pedidos, romaneios | pedidos, pedido_itens, avisos, pedido_avisos, producao, romaneios_tassel | — | **M** |
| `/central-produtos` | Central de Produtos (por modelo) — NOVA, sob revisão | 2026-12-01 (depois) | não | central, insumos, fichas | ficha_programa, modelos, central_modelo | — | **I** — ver seção 6; mistura espelho Syntech com cadastro local |
| `/cadastros` | 8 abas: Produtos(=modelos), Fios/Cores, Tamanhos, Materiais, Fornecedores, Operadores, Setores, Usuários | 2026-06-19 (antes) | não | colecoes, modelos, tipos-fio, cores, tamanhos, materiais, fornecedores, etiquetas, compras, formas-pagamento, operadores, operadores, setores, usuarios | modelos, materiais, cores, modelo_cores, modelo_tamanhos, produtos | Produtos | **R** — abas Operadores/Setores/Usuários duplicam /acessos; Produtos e Tamanhos repetem o Syntech |
| `/compras` | Compras sugeridas (aba de Gestão de Compras) | — | — | — | — | — | **M** |
| `/ordens-compra` | Ordens de compra de insumos (+ aba Compras sugeridas) | — | — | — | — | — | **M** |
| `/produtos` | 7 abas: Produtos locais, Estoque, Reposição, Entradas, Ficha, Insumos, Histórico | 2026-07-05 (antes) | não | produtos, produtos, cores, insumos, pedidos, insumos, fornecedores | produtos, produto_insumos, produto_mov, estoque_min, pedidos, pedido_itens | FichaModelo | **R** — mistura cadastro local, estoque e reposição; só 'Ficha' e 'Histórico' estão no menu |
| `/comercial` | Central de Representantes (visão geral de vendas, carteira, relatórios, automações) | 2026-07-06 (antes) | não | comercial, representantes | pedidos, representantes, clientes, pedido_itens, config | — | **M** — 2 itens de menu apontam para cá |
| `/clientes` | Clientes (importação de planilha, régua de reativação, vínculo com vendedor) | 2026-07-08 (antes) | não | atendimento, clientes | clientes, representantes, cliente_vendedor_hist, atend_conversas, pedidos, usuarios | CrmPedidoPopup | **I** — sobrepõe Cadastros da Loja e Acessos das lojas |
| `/clientes/:id` | Ficha do cliente | — | — | — | — | — | **M** |
| `/funil` | Funil de vendas (cartões, tarefas) | 2026-07-08 (antes) | não | funil, atendimento | funil_cards, funil_tarefas, clientes, pedidos, atend_conversas, funil_eventos | Atendimento | **I** — também existe dentro de /atendimento; não está no menu |
| `/atendimento` | CRM: conversas WhatsApp + funil + IA (arquivo de 4.146 linhas) | 2026-07-31 (antes) | não | — | — | PainelGestor | **M** — módulo grande e independente de produtos |
| `/navegador-crm` | Navegador interno do CRM | 2026-09-17 (antes) | não | — | — | — | **I** |
| `/lojas-parceiras` | Cadastro de lojas parceiras | 2026-07-31 (antes) | não | parceiros | lojas_parceiras, clientes, produtos | — | **M** |
| `/treinar-bia` | Treinar a IA do atendimento | 2026-07-31 (antes) | não | atendimento | ia_conhecimento | — | **M** |
| `/setores-atendimento` | Setores do atendimento | 2026-07-31 (antes) | não | atendimento, usuarios | atend_setores, setores, modelos | — | **R** — levar para dentro do CRM |
| `/painel-atendimento` | Painel do gestor do atendimento | 2026-07-31 (antes) | não | atendimento | atend_conversas, atend_mensagens, setores | — | **R** — levar para dentro do CRM |
| `/romaneios` | Romaneios de costura e tassel | 2026-06-20 (antes) | não | romaneios, prestadores, tasseis, costura | pedidos, modelos, costura, romaneios_costura, romaneios_tassel, pedido_itens | PedidoDetalhe | **M** |
| `/pcp` | PCP libera pedidos para a Tecelagem | 2026-09-26 (antes) | não | producao, operadores, prestadores, operadores, pedidos, produtos | producao, pedidos, pedido_itens, producao_eventos, produtos, modelos | — | **M** |
| `/pedidos-erp` | Pedidos Syntech: conferência dos pedidos que voltam aprovados do Syntech | 2026-10-01 (depois) | **sim** | integracao, pedidos | pedidos, pedido_itens, erp_produtos, erp_estoque, producao, tamanhos | — | **M** — já no padrão ERP |
| `/reservas-protegidas` | Reservas de estoque protegidas | 2026-11-01 (depois) | **sim** | integracao | pedidos, erp_reserva, reserva_historico | — | **M** |
| `/estoque-visao` | Visão geral do estoque (valor, categorias) | 2026-11-09 (depois) | **sim** | integracao | pedidos, produtos, config, erp_estoque, erp_produtos | — | **M** |
| `/estoque-inventario` | Contagem física × saldo Syntech | 2026-11-09 (depois) | **sim** | integracao | pedidos, inventario, inventario_item, erp_estoque | EstoqueVisao | **M** |
| `/preparar-entrada` | Lista para digitar a entrada no Syntech | 2026-11-09 (depois) | **sim** | integracao | pedidos, producao, producao_op_estoque, erp_produtos, erp_kit_receita, reposicao_lancamentos | EstoqueVisao | **I** — sem menu; diz estar embutida na Separação Pronta Entrega |
| `/estoque-baixa` | Baixa de estoque (perda/brinde) com trava de reserva | 2026-11-10 (depois) | **sim** | integracao | pedidos, pedido_itens, erp_reserva, erp_estoque, erp_produtos, config | — | **M** |
| `/estoque-syntech` | Estoque do Syntech por modelo/cor/tamanho (espelho) | 2026-10-21 (depois) | **sim** | integracao | pedidos, erp_estoque, erp_produtos, erp_reserva, producao, tamanhos | EstoqueVisao | **M** |
| `/estoque-reposicao` | Estoque & Reposição (versão antiga): mínimos e aprovações | 2026-11-16 (depois) | **sim** | integracao | pedidos, config, estoque_min, pedido_itens, producao_op_estoque, reposicao_aprovacoes | — | **U** — tema = Reposição |
| `/criar-reposicao` | Reposição: criar (3 painéis) | 2026-11-23 (depois) | **sim** | reposicao | pedidos, tamanhos, erp_produtos, pedido_itens, cores, config | — | **U** — tema = Reposição |
| `/reposicao` | Reposição: acompanhar lançamentos | 2026-11-26 (depois) | **sim** | integracao, reposicao | pedidos, producao, erp_produtos, producao_op_estoque, reposicao_lancamentos, erp_kit_receita | — | **U** — tema = Reposição |
| `/precisa-produzir` | Fila automática do que falta produzir (pronta entrega) | 2026-11-09 (depois) | **sim** | integracao, pedidos | pedidos, producao, pedido_itens, producao_op_estoque, config, estoque_min | EstoqueVisao, PreparaEntrada | **M** — pode virar aba da Reposição |
| `/diag-syntech` | Diagnóstico técnico das procedures/tabelas do Syntech | 2026-11-09 (depois) | **sim** | integracao | pedidos, cores, producao, produtos, config, erp_produtos | — | **D** — serviu para descobrir a 'porta' de entrada de estoque; técnico |
| `/config-loja` | Configurar catálogo: banners e vídeos/textos de produto | 2026-10-15 (depois) | **sim** | integracao, atendimento | pedidos, config, produtos, loja_produto_extra, usuarios, clientes | CatalogoConfig | **U** — mesmos dados das abas Banners/Configurações da Gestão de Catálogos |
| `/config-pausas` | Motivos de pausa (Master) | 2026-11-27 (depois) | não | pausas | setores, pausa_motivos | — | **M** |
| `/imagens-loja` | Imagens da loja: foto do produto e de cada cor | 2026-10-30 (depois) | **sim** | integracao | pedidos, cores, produtos, loja_imagem | — | **U** — mesmos dados da aba Fotos da Gestão de Catálogos |
| `/auditoria-catalogo` | Conferência Syntech × catálogo | 2026-10-31 (depois) | não | — | — | — | **R** — virar aba da Gestão de Catálogos |
| `/gestao-catalogos` | Gestão de Catálogos: modelos, fotos, categorias, banners, visibilidade | 2026-12-01 (depois) | **sim** | integracao, visibilidade, loja | pedidos, loja_produto_extra, produtos, loja_imagem, catalogo_agrupa, erp_produtos | CentralProdutos | **M** — casa das informações COMERCIAIS por modelo |
| `/catalogo-interno` | Gera link para a equipe montar pedido no portal do representante | 2026-12-01 (depois) | não | loja | representantes, loja_sessoes, login_tentativas | — | **M** |
| `/acessos-loja` | Acesso (CNPJ/senha) de clientes e representantes à loja | 2026-12-01 (depois) | não | acessos-loja | clientes, representantes, loja_sessoes, pedidos | — | **I** — sobrepõe Cadastros da Loja e Clientes |
| `/acessos` | Usuários, prestadores, setores e permissões | 2026-09-26 (antes) | não | usuarios, prestadores, setores | setores, usuarios, modelos, usuario_setores, cores, modelo_cores | — | **M** |
| `/ia-acessos` | Usuário IA (token, aprovações) | 2026-11-30 (depois) | não | ia | usuarios, ia_politicas, ia_aprovacoes, sessoes, ia_auditoria | — | **M** |
| `/producao` | Tecelagem (quadro de produção) | 2026-06-20 (antes) | não | producao, operadores, prestadores, operadores, pedidos, produtos | producao, pedidos, pedido_itens, producao_eventos, produtos, modelos | — | **M** |
| `/controle-tecelagem` | Controle da Tecelagem (máquinas, paradas, registros) | 2026-07-27 (antes) | não | tecelagem | tecelagem_maquinas, tecelagem_motivos, tecelagem_registros, tecelagem_paradas | — | **M** — lista de máquinas própria (tecelagem_maquinas) |
| `/passadoria` | Passadoria (quadro) | 2026-06-20 (antes) | não | producao, operadores, prestadores, operadores, pedidos, produtos | producao, pedidos, pedido_itens, producao_eventos, produtos, modelos | — | **M** |
| `/corte` | Corte (quadro) | 2026-06-21 (antes) | não | producao, operadores, prestadores, operadores, pedidos, produtos | producao, pedidos, pedido_itens, producao_eventos, produtos, modelos | — | **M** |
| `/avisos-corte` | Aviso do Corte por WhatsApp | 2026-11-09 (depois) | não | producao | pedidos, producao, avisos, config | — | **M** |
| `/costura` | Costura (quadro) | 2026-06-21 (antes) | não | producao, operadores, prestadores, operadores, pedidos, produtos | producao, pedidos, pedido_itens, producao_eventos, produtos, modelos | — | **M** |
| `/revisao` | Revisão (quadro) | 2026-06-21 (antes) | não | producao, operadores, prestadores, operadores, pedidos, produtos | producao, pedidos, pedido_itens, producao_eventos, produtos, modelos | — | **M** |
| `/estoque` | Separação Pronta Entrega (entrada dos kits após a Costura) | 2026-06-21 (antes) | não | producao, operadores, prestadores, operadores, pedidos, produtos | producao, pedidos, pedido_itens, producao_eventos, produtos, modelos | AvisoEntradaPendente | **M** — rota se chama 'estoque', o que confunde |
| `/fio-por-cor` | Estoque de fios por cor | 2026-07-22 (antes) | não | cores | cores, material_mov, modelos | EstoqueScan | **U** — matéria-prima (1 de 3 telas) |
| `/estoque-materiais` | Entrada/saída de materiais (aviamentos) | 2026-07-23 (antes) | não | materiais | materiais, material_mov, material_categorias, fornecedores | EstoqueScan | **U** — matéria-prima (2 de 3) |
| `/estoque-scan` | Destino dos QR codes: registrar entrada/saída pelo celular | 2026-07-23 (antes) | não | cores, materiais | materiais, material_mov, modelos, fornecedores, cores | EstoqueScanner | **M** — sem menu (de propósito) |
| `/relatorio-vendas` | Relatório: o que mais vende | 2026-07-23 (antes) | não | relatorios | pedidos, pedido_itens, modelos, cores, tamanhos | — | **R** — juntar com os outros painéis de vendas |
| `/relatorio-producao` | Relatório de produção | 2026-09-30 (antes) | não | producao | — | — | **M** |
| `/relatorio-estoque` | Relatório de movimentação de estoque | 2026-10-07 (depois) | não | produtos | — | — | **M** |
| `/loja-pedidos` | Pedidos da Loja (B2B): status real do Syntech, aprovação automática | 2026-10-08 (depois) | **sim** | integracao | pedidos, pedido_itens, erp_reserva, config | — | **R** — relação com Pedidos Syntech a validar (mesmo pedido, fases diferentes) |
| `/cadastros-loja` | Cadastros da Loja: dar acesso à loja a cliente/representante, região, forma de pagamento | 2026-10-19 (depois) | **sim** | clientes, representantes | clientes, representantes, config, erp_prazos, usuarios, usuario_permissoes | — | **I** — sobrepõe Clientes e Acessos das lojas |
| `/expedicao` | Expedição (quadro) | 2026-06-22 (antes) | não | expedicao, pedidos | pedidos, peca_codigo, expedicao | — | **M** |
| `/impressao-etiquetas` | Impressão de etiquetas de código de barras | 2026-07-17 (antes) | não | etiquetas, pedidos, modelos | etiqueta_presets, pedidos, pedido_itens, modelos, expedicao, peca_codigo | — | **M** — lê o cadastro de modelos |
| `/fiscal` | Fiscal (quadro) | 2026-06-22 (antes) | não | expedicao, pedidos | expedicao, config, pedidos, pedido_itens, producao, producao_eventos | — | **M** |
| `/transporte` | Transporte (quadro) | 2026-06-22 (antes) | não | expedicao | expedicao | — | **M** |
| `/todos-pedidos` | Todos os pedidos: rastreio por fase e linha do tempo | 2026-06-22 (antes) | não | — | — | — | **M** |
| `/ficha-programa` | Ficha Técnica de Programa (máquina, galga, fio, guias) | 2026-10-23 (depois) | não | fichas | ficha_programa, tipos_fio, ficha_termo | — | **U** — só 1 ficha cadastrada; sem vínculo com modelo |

## Anexo B — Menus e submenus atuais (resumo)
- **CRM:** CRM (Funil+WhatsApp) · Navegador CRM · Painel do Gestor · Clientes · Lojas Parceiras · Treinar a Big · Setores do Atendimento · Vendas (Dashboard).
- **Comercial:** Cadastros da Loja · Abrir a loja · Representantes · Catálogo Interno · Gestão de Catálogos · Abrir área do representante.
- **Produção:** Pedidos · Separação Pronta Entrega · Tecelagem · Passadoria · Corte · Costura · Revisão · Expedição · Fiscal · Transporte.
- **Estoque:** Visão · Inventário · Estoque & Reposição · Reposição (novo) · Criar reposição · Estoque do Syntech · Precisa Produzir · Baixa · Ficha Técnica · Histórico.
- **Produtos:** Central de Produtos.
- **PCP:** Criar pedido · Aprovação Tecelagem · Pedidos Syntech · Romaneios · Impressão de etiquetas · Ordens de compra · Estoque de matéria-prima (Fios · Entrada/Saída · Materiais) · Cadastros (Produtos · Tamanhos · Materiais · Fornecedores).
- **Gestão (admin):** Painéis (Geral · Vendas) · Loja e catálogo (Pedidos da Loja · Configurar catálogo · Imagens) · Controle (Reservas · Tecelagem · Aviso do Corte) · Relatórios (Produção · Atrasos* · Revisão* · Costureiras* · Estoque) · Técnico (Ficha de Programa · Auditoria do catálogo · Diagnóstico Syntech) · Acessos (Usuários · Usuário IA · Acessos das lojas).
- **Configurações:** Motivos de pausa · Parâmetros* · Proteção de Tela* · Integrações* · Histórico do Sistema* · 5 painéis de TV. (*em breve, sem tela)

## Anexo C — Tabelas (129) por domínio
Aproximadamente: Espelho Syntech (11) · Cadastro de produto (15) · Materiais/compras (14) · Pedidos e produção (23) · Tecelagem (4) · Fichas de programa (4) · Catálogo/loja (13) · Comercial/CRM (≈25) · Reposição (3) · Acessos/sistema (≈14) · **Central (minhas, 2)**. Sem uso no código: `contadores` (migração 0018); já removidas: `chat_lido`, `chat_membros`, `chat_mensagens`, `modelo_materiais`.

## Anexo D — APIs e integrações
- 33 arquivos de rota, **626 endpoints**: `integracao.ts` 107 (ponte, catálogo, estoque, diagnósticos) · `atendimento.ts` 105 · `catalogo.ts` 53 (modelos, cores, tamanhos) · `produtos.ts` 43 · `loja.ts` 40 · `pedidos.ts` 31 · demais menores.
- **Ponte ↔ Syntech (29 chamadas):** produtos, estoque, kits, prazos, clientes, representantes, carteira, pedidos (ida/volta/status), reposição (compra/recebimento), diagnósticos (`diag-*`).
- **Externas:** WhatsApp (Z-API), Web Push, R2 (PDFs/imagens), IA de atendimento.
- Sem uso pelo front: `/api/push`, `/api/placar` (este último é leitura externa, de propósito).
