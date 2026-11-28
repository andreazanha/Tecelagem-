# Big Tricot Financeiro

Sistema financeiro **independente** da Big Tricot — repositório e banco próprios.
Mesmo stack e mesmo visual (Design System) do sistema de produção, mas separado dele.

**Primeiro módulo: Contas a Pagar** (lançar contas, parcelar, dar baixa com juros/desconto,
previsão de pagamentos, saldo das contas bancárias). As integrações com o sistema de produção
(vendas/clientes) e com o Syntech (faturamento de NF → contas a receber / antecipação de
duplicatas) entram depois — a base já foi pensada para recebê-las.

## Stack
- **Cloudflare Worker + Hono** (`src/`) — API em `/api/*`
- **Cloudflare D1 (SQLite)** (`migrations/`) — banco próprio `bigtricot-financeiro`
- **React + Vite** (`web/`) — SPA servida pelo Worker
- Senha **PBKDF2**, sessão por token (mesmo padrão do sistema atual)

## Rodar local
```bash
npm run install:all          # deps do worker + do web
wrangler d1 create bigtricot-financeiro   # 1x: cria o banco e devolve o database_id
# cole o database_id em wrangler.jsonc (campo database_id)
npm run db:migrate:local     # cria as tabelas no banco local
npm run dev                  # Worker em http://localhost:8787
npm run dev:web              # frontend com hot-reload (outro terminal) → http://localhost:5173
```
No **primeiro acesso** a tela pede para **criar o administrador** (nome, usuário e senha).

## Publicar (Cloudflare)
```bash
wrangler d1 create bigtricot-financeiro   # só na 1ª vez; cole o id em wrangler.jsonc
npm run deploy                            # migra o banco remoto, builda o web e publica
```
> Precisa de uma conta Cloudflare (CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID). Depois dá para
> ligar um domínio próprio (ex.: `financeiro.bigtricot.com.br`).

## Segurança / integração (próximas etapas)
- Ler **vendas/clientes** do sistema atual: por *service binding* (preferido) ou API só-leitura
  com chave própria — **nunca** reaproveitar o token da ponte de produção.
- Ler **faturamento de NF** do Syntech: ponte financeira **somente-leitura** separada.
- Nada neste sistema escreve no Syntech.

## Estrutura
```
src/
  index.ts            Worker (Hono) + barreira de sessão + rotas
  sessao.ts           identidade/sessão (token no servidor)
  senha-hash.ts       PBKDF2
  routes/
    auth.ts           primeiro acesso, login, logout, trocar senha
    contas-pagar.ts   contas a pagar (CRUD, parcelas, baixa, resumo)
    cadastros.ts      categorias, credores, contas bancárias
    dashboard.ts      previsão de pagamentos + saldo bancário
migrations/0001_inicial.sql   esquema do banco
web/                  SPA React/Vite (Design System em src/ds.css)
```
