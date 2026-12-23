# Padronização: nome fantasia + razão social (publicada em 11/12/2026)

**Regra:** onde o cliente aparece, o NOME FANTASIA vai em destaque e, logo abaixo, "Razão social: …" em fonte menor.
Componente único: `web/src/components/ClienteNome.tsx` (estilo `.ds-cli*` em `web/src/ds/ds.css`). Nas telas use `<ClienteNome c={objeto} />`
e nos filtros `casaCliente(objeto, termo)` (acha por fantasia, razão, CNPJ e código).

**Como o dado chega:** o servidor (`src/cliente-razao.ts`, middleware em `src/index.ts`) acrescenta `cliente_fantasia`, `cliente_razao`,
`cliente_cod`, `cliente_doc` ao lado de todo `cliente_nome` das respostas `/api/*`. Pedido novo do Syntech traz `cliente_codigo` + CNPJ (migração 0314);
pedidos antigos são ligados pela ponte (`rodadaVinculoClientes`, só LÊ o Syntech) pelo código do cliente — nunca por semelhança de nome.
PDFs: `identCliente` / `comIdentCliente` em `src/pdf.ts` e `src/cliente-razao.ts`.

## Faltas corrigidas em 22/12/2026 (ramo claude/razao-social-faltas)
Loja (pedidos, carteira, escolha de cliente), comprovante de costura, WhatsApp ao representante, telas internas e CRM.

## Ainda falta
- Saudação "Olá, NOME" do próprio cliente na loja (exige mudar o login).
- Lista "Também em" do Acesso por WhatsApp e cartões de cadastro pendente.
- Conteúdo impresso das etiquetas: intocado.
