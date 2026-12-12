# Reorganização da Gestão de Catálogos — plano (11/12/2026)

Base: produção em `ed02281e` (PR 502). PR 494 já publicado (11/12 00:18). Gestão V3 publicada no PR 501.
Branch de trabalho: `claude/gestao-catalogos-reorganizacao`, worktree `C:\Users\Usuario\Downloads\bigtricot-gestao`.
Nenhuma outra sessão tem alteração da Gestão de Catálogos pendente (nenhum branch no GitHub à frente da produção, fora o link copiado do catálogo novo, que é outro assunto).

## Hoje (o que existe)
- `web/src/pages/GestaoCatalogos.tsx`: 5 áreas / 10 abas (Produtos, Quem vê, Liberações, Edição Limitada, Coleções, Fotos e vídeos, Página inicial, Banners, Categorias extras, Configurações).
- Dados guardados por **nome do modelo** (`catalogo_modelo`, `central_modelo`, `colecao_produtos`) ou por **código-pai** (`produto_visibilidade`, `catalogo_situacao`). Só a Edição Limitada já é separada do modelo comum, pelo prefixo `ed` na chave.
- Por isso, hoje PÉROLA normal, PÉROLA ED e PÉROLA KT dividem fotos, categoria e coleção.

## Decisões de dados (aditivas, sem apagar nada)
1. **Grupo do produto** = derivado do código real, numa função única (`grupoDoCodigo`): ED → `ed`; KT, KA, KC, QA, QC, MA, MC ligados a uma família de kit → `kt`; CL → `cl`; PE → `pe`; resto → `normal`. Sem classificação automática do que não está confirmado: vai para "Sem grupo confirmado".
2. **Chave independente por grupo** = `grupo + ":" + modelo` (o `ed` atual vira `ed:` sem perder dados). Tabelas novas `catalogo_modelo_grupo` (categoria, coleção, nome, descrição, publicação) e `catalogo_foto_grupo`, com **cópia inicial** das configurações atuais para o grupo "normal" e "ed". Nada do que existe é alterado ou apagado.
3. Reaproveitar fotos de outro grupo = ação explícita ("Copiar fotos de…").
4. Categoria comercial separada de classificação original; opções vêm de `catalogo_categoria` + categorias do Syntech identificadas.
5. Regra nova de visibilidade continua **desligada**; a ficha só lê e grava no mecanismo que já existe.

## Etapas (cada uma testada local e mostrada antes da seguinte)
1. Esqueleto: menu Normal, ED, KT, CL, PE, Categorias, Coleções, Aparência, Configurações; função de grupo; lista por grupo (agrupada por modelo, busca, seletor de categoria, seleção em lote, clique seleciona, duplo clique abre a ficha, toque).
2. Ficha do modelo (tela própria, cabeçalho "KT | PÉROLA"): fotos e vídeos, personalização, visibilidade, produtos e variantes.
3. Categorias, Coleções (qualquer grupo, rascunho, pré-visualização), Aparência, Configurações.
4. Remoção das páginas duplicadas (as funções passam para as fichas, nada é excluído).
5. Testes: visibilidade nos 3 catálogos, independência entre grupos, preservação de fotos/configurações, 1366×768 e 1920×1080.

## Fora do escopo (preservado)
Kits sem composição e saldos negativos (André confere no Syntech), integração Syntech, bipagem, etiquetas, estoque, preços, pedidos.
