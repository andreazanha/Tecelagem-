# Central de Produtos — diagnóstico e proposta (para aprovação)

> **Etapa 1 e 2 (só análise + mockups). Nada foi alterado, apagado ou publicado.**
> Mockups: `prototipo/central-produtos-v1.html` (1920×1080, navegável).

## 1. Mapa das telas de hoje (o que cada uma faz)

| Tela (menu atual) | Rota / arquivo | Finalidade | Tabelas principais | Observação |
|---|---|---|---|---|
| **Cadastro de Produtos** (PCP › Cadastros) | `/cadastros?aba=produtos` · `Cadastros.tsx` `AbaProdutos` | Cria/edita **1 linha por variação** (modelo + cor + tamanho) e kit | `produtos`, `produto_kit` | Base do estoque local, baixa e produção |
| **Cadastro de Tamanhos** (PCP › Cadastros) | `/cadastros?aba=tamanhos` · `AbaTamanhos` | Lista de tamanhos e, por modelo, **peso (kg) e tempo (min)** | `tamanhos`, `modelo_tamanhos`, `modelo_cores` | Peso e tempo já existem aqui (usados na baixa de fio) |
| **Cores / Fios** (Configurações › Fios) | `/cadastros?aba=tipos-fio` · `AbaFiosCores` | Cores e tipos de fio | `cores`, `tipos_fio`, `insumo_cores` | Cor tem flag "poliéster" (legado) |
| **Materiais** (PCP › matéria prima) | `/cadastros?aba=materiais` · `AbaMateriais` | Aviamentos (zíper, etiqueta, forro, enchimento…) + estoque | `materiais`, `material_categorias`, `material_mov`, `insumos`, `insumo_*` | Dois cadastros convivem: `materiais` (novo) e `insumos` (antigo) |
| **Fornecedores** | `/cadastros?aba=fornecedores` | Fornecedores de fio/material | `fornecedores` | Auxiliar |
| **Ficha Técnica** (Estoque) | `/produtos?aba=ficha` · `Produtos.tsx` `AbaFicha` | **Ficha de materiais por produto/variação**: o que consome por unidade (qtd/un) | `produto_insumos` | **Alimenta a baixa automática** (`produtos.ts`, `estoque-baixa.ts`) |
| **Produtos (estoque/reposição/entradas/histórico)** | `/produtos?aba=…` | Estoque físico, entradas, histórico | `produtos`, `produto_mov`, `insumo_mov` | É **estoque**, não cadastro — fica onde está |
| **Ficha Técnica de Programa** (Gestão › Técnico) | `/ficha-programa` · `FichaPrograma.tsx` | Ficha da **máquina**: nº do programa, máquina, galga, fio, peso, tempo, guia de fios, graduação, velocidade, foto | `ficha_programa`, `ficha_maquina`, `ficha_galga`, `ficha_termo` | **Solta**: não está ligada a modelo/tamanho |
| **Fio por cor** (PCP) | `/fio-por-cor` | Estoque de fio por cor | `cores` (saldo e movimento de fio) | Estoque, fica |
| **Gestão de Catálogos** (Comercial) | `/gestao-catalogos` · `GestaoCatalogos.tsx` | Comercial: modelos, fotos, categorias/coleções, banners, visibilidade, configurações | `catalogo_modelo`, `catalogo_categoria/colecao`, `loja_imagem`, `loja_produto_extra`, banners (configuração da loja), `produto_visibilidade`, `catalogo_liberado_ref` | Já nasceu **por modelo** (modelo = número do código Syntech) |
| **Imagens (fotos de cor e produto)** / **Configurar catálogo** (Gestão › Loja) | `/imagens-loja`, `/config-loja` | Telas **antigas** de fotos e banners | `loja_imagem`, banners (configuração da loja) | **Mesmos dados** da Gestão de Catálogos (duplicidade de tela) |
| **Auditoria do catálogo (Syntech)** | `/auditoria-catalogo` | Conferência de leitura | `erp_produtos` | Diagnóstico, fica |
| **Espelho do Syntech** (sem tela própria) | — | O que vem do Syntech: código, nome, grupo, classe, preços, cores, tamanhos, **composição e fios** | `erp_produtos` | Fonte oficial (somente leitura) |

## 2. Duplicidades encontradas

1. **Quatro "donos" do conceito de modelo:** `produtos` (cada variação), `modelo_cores/modelo_tamanhos`, `catalogo_modelo` (Gestão) e `erp_produtos` (Syntech). Ligam-se por **nome** ou por **número no código**, não por uma chave única.
2. **Peso e tempo** aparecem em `modelo_tamanhos` (usado na baixa) **e** em `ficha_programa` (peso_total/tempo_total) — hoje digitados nos dois lugares.
3. **Galga, máquina e fio** estão em `ficha_programa`/`ficha_galga`/`ficha_maquina`, em `tecelagem_maquinas` e em `tipos_fio` — e a composição do fio já vem do Syntech.
4. **Foto:** `produtos.foto_key`, `loja_imagem` (catálogo) e `ficha_programa.imagem_key` (foto da peça).
5. **Materiais:** `materiais` (novo) × `insumos` (antigo) × `produto_insumos` (ficha). A ficha aponta para `insumo_id` opcional.
6. **Telas repetidas:** fotos e banners existem na Gestão de Catálogos **e** nas telas antigas.
7. **Preço/custo:** **não existe nada hoje** (nenhuma tabela ou tela de custo, hora-máquina, impostos, comissão, markup). Só o preço de venda lido do Syntech (`erp_produtos`).

## 3. O que já vem do Syntech (não criar campo novo)

Referência/código, nome, grupo, classe, unidade, preços (atacado/varejo/promo), cores, tamanhos, **composição e fios (TIPO_FIO, %)** e situação (inativo). **Galga, máquina, peso, tempo e consumos NÃO vêm do Syntech** — estes são nossos.

## 4. Proposta de unificação

**Central de Produtos = uma linha por MODELO** (número do código; igual ao que a Gestão de Catálogos já usa). Todas as tabelas atuais **continuam existindo e sendo usadas** — a Central é uma tela nova que **lê e grava nas mesmas tabelas** (nenhuma migração destrutiva). Só entram **tabelas novas** para o que não existe: vínculo ficha-de-programa↔tamanho, parâmetros de custo e simulações de preço.

| Aba da Central | Lê/grava | Substitui na prática |
|---|---|---|
| Dados gerais | `erp_produtos` (lê), `produtos`, `catalogo_modelo` (categoria) | Cadastro de Produtos |
| Cores e tamanhos | `produtos`, `modelo_cores`, `modelo_tamanhos`, `erp_produtos` | Cadastro de Produtos + Tamanhos |
| Ficha de materiais | `produto_insumos` (mesma tabela → **baixa automática intacta**) | Ficha Técnica (Estoque) |
| Programação e produção | `ficha_programa` (+ vínculo novo ao modelo/tamanho) | Ficha Técnica de Programa |
| Custos e preços | **novas** (custo por tamanho, simulações) | — (não existe hoje) |
| Catálogo (atalho) | abre a Gestão de Catálogos no mesmo modelo | — (continua na Gestão) |

**Preservado:** códigos individuais de cada variação (estoque, produção, PCP, Syntech), baixa automática, kits, integrações da ponte, regras KT/ED.

## 5. Menus: o que pode sair da lista (propostas — não será removido sem sua aprovação)

- **Passam a abrir dentro da Central:** Cadastro de Produtos, Cadastro de Tamanhos, Ficha Técnica (Estoque), Ficha Técnica de Programa.
- **Ficam como "Cadastros auxiliares" em Configurações:** Materiais, Fios e cores, Tamanhos (lista), Máquinas e galgas, Fornecedores.
- **Configurações gerenciais (só Master/gestor autorizado):** hora-máquina, impostos, comissão, 3 markups, custos indiretos.
- **Continuam como estão:** Estoque (visão, inventário, reposição, baixa, entradas), Gestão de Catálogos (comercial).
- **Candidatas a esconder (você decide):** "Imagens (fotos de cor e produto)" e "Configurar catálogo (banner, vídeos)" — mesmos dados da Gestão de Catálogos.

## 6. Custos e formação de preço — metodologia PARA VALIDAR

**Custo do tamanho** = fio (peso × preço/kg) + hora-máquina × tempo de tecimento/60 + aviamentos (da ficha de materiais) + passadoria + corte + costura + acabamento + embalagem + custos indiretos (% de rateio).

**Markup × margem (a diferença que importa):**
- **Markup** = quanto se soma **sobre o custo** (markup 1,5 → preço = custo × 1,5).
- **Margem** = quanto sobra **do preço** depois de custo, impostos e comissão.
- Mesmo número engana: markup de 50% ≠ margem de 50%.

Proposta: você configura **3 markups** (multiplicador sobre o custo, ex.: conservador / padrão / agressivo). Para cada tamanho o sistema mostra, lado a lado: custo total, preço sugerido por cada markup, **impostos** (% do preço), **comissão** (% do preço), **margem líquida estimada** = (preço − custo − impostos − comissão) ÷ preço, e o campo **preço escolhido** (você marca qual markup vale em cada tamanho ou digita outro).
Opcional: informar a **margem líquida desejada** e o sistema calcula o preço por "divisor": preço = custo ÷ (1 − imposto% − comissão% − margem%).

**Nunca atualiza o Syntech** — o preço escolhido é só referência (você lança no Syntech manualmente).

**Perguntas para fechar a metodologia (uma de cada vez, na aprovação):**
1. Impostos e comissão incidem sobre o preço de venda (como acima)? Há alíquotas diferentes por região/canal?
2. Passadoria, corte, costura, acabamento: custo fixo por peça, por minuto ou por tamanho?
3. Custos indiretos: percentual único sobre o custo ou valor por hora-máquina?
4. Preço de referência do fio: último valor de compra ou média?

## 7. Segurança dos dados de custo

Custo, hora-máquina, impostos, comissão e markup ficam em tabelas próprias, **lidos só no servidor** por rota exclusiva de Master/gestor autorizado (nova permissão `custos`). **Nunca** entram em: API de catálogo/loja, portal do representante, PDFs de produção/tecelagem, ficha técnica de máquina, nem na resposta de nenhuma rota usada por operadores. Teste automático: nenhum endpoint não-gestor devolve campos de custo.

## 8. Plano de execução (depois de aprovado)

1. Central (lista + Dados gerais + Cores e tamanhos) — só leitura/edição das tabelas atuais.
2. Ficha de materiais (reaproveita `produto_insumos`, cópia entre tamanhos).
3. Programação e produção (vínculo da ficha de programa ao modelo/tamanho, ficha da máquina sem valores).
4. Configurações gerenciais + Custos e preços (após validar a metodologia).
5. Menus (esconder telas antigas por último, sem apagar nada).

Cada etapa é mostrada antes de publicar.
