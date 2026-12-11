# Padronização: nome fantasia + razão social (publicada em 11/12/2026)

**Regra:** onde o cliente aparece, o NOME FANTASIA vai em destaque e, logo abaixo, "Razão social: …" em fonte menor.
Componente único: `web/src/components/ClienteNome.tsx` (estilo `.ds-cli*` em `web/src/ds/ds.css`). Nas telas use `<ClienteNome c={objeto} />`
e nos filtros `casaCliente(objeto, termo)` (acha por fantasia, razão, CNPJ e código).

**Como o dado chega:** o servidor (`src/cliente-razao.ts`, middleware em `src/index.ts`) acrescenta `cliente_fantasia`, `cliente_razao`,
`cliente_cod`, `cliente_doc` ao lado de todo `cliente_nome` das respostas `/api/*`. Pedido novo do Syntech traz `cliente_codigo` + CNPJ (migração 0314);
pedidos antigos são ligados pela ponte (`rodadaVinculoClientes`, só LÊ o Syntech) pelo código do cliente — nunca por semelhança de nome.
PDFs: `identCliente` / `comIdentCliente` em `src/pdf.ts` e `src/cliente-razao.ts`.

## AINDA NÃO RECEBERAM a alteração (não esquecer)
- **Catálogo / loja (`site/loja.html`, `site/loja-nova.*`, `src/routes/loja.ts`):** carrinho, pedido enviado, "meus pedidos" do cliente e do representante, PDF de espelho do navegador (B2B). Outra frente mexe nesses arquivos — fazer depois de ela publicar.
- **Etiquetas / conteúdo impresso das etiquetas:** intocadas por ordem do André.
- **CRM:** cartões de Atendimento (feitos), Funil (feito); faltam: Campanhas, lista de "Lojas parceiras", ficha de conversa em grupo, Painel de atendimento, Navegador CRM, "Carteira do representante".
- **Reservas / Reposição / Estoque (telas):** `ReservasProtegidas` feita; faltam telas de reposição e "Criar reposição" (lista de pedidos).
- **Títulos de janela em texto puro** ("Pedido 123 — Cliente") e caixas de confirmação (`dialog.confirmarTexto`) ainda usam só o nome.
- **Buscas feitas no servidor por nome** (não pelo navegador) ainda não procuram por fantasia/razão.
- **Explosão por pedido de origem:** só resolve pelo nome exato do cadastro.
