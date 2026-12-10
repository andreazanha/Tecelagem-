# Auditoria visual — telas que ainda usam o visual antigo (dez/2026)

Critério: a tela ainda usa o cabeçalho/cartões antigos (`page-head`, `card`, `btn-*`) e não o Design System (`ds-*`). Vale igual para todos os usuários; a permissão só decide quem chega na tela.
Quem vê: "equipe" = qualquer usuário com a permissão da tela; "admin" = só administrador.

| Setor (menu) | Tela | Rota | Quem vê | Prioridade |
|---|---|---|---|---|
| CRM | Atendimento (WhatsApp) — 4.211 linhas, parte já em DS | /atendimento | equipe | média (grande) |
| CRM | Funil | /funil | equipe | média |
| CRM | Navegador CRM | /navegador-crm | equipe | baixa |
| Comercial | Clientes | /clientes | equipe | alta (uso diário) |
| Comercial | Cadastros da Loja | /cadastros-loja | equipe | média |
| PCP / Pedidos | Pedidos | /pedidos | equipe | alta |
| PCP / Pedidos | Detalhe do pedido | /pedidos/:id | equipe | alta |
| PCP / Pedidos | Novo pedido / editar (fora do menu) | /pedidos/novo, /pedidos/:id/editar | equipe | baixa |
| Estoque | Entrada/Saída de materiais | /estoque-materiais | equipe | alta (a Beatriz precisa) |
| Estoque | Leitura por código (scan) | /estoque-scan | equipe | média |
| Produtos / Configurações | Cadastros (3.553 linhas, parte em DS) | /cadastros | equipe | média (grande) |
| Produtos | Produtos / Ficha técnica / Histórico | /produtos | equipe | média |
| Gestão | Controle da Tecelagem | /controle-tecelagem | admin | baixa |
| Gestão | Relatório de Vendas | /relatorio-vendas | admin | baixa |
| Gestão | Relatório de Produção | /relatorio-producao | admin | baixa |
| Gestão | Relatório de Estoque | /relatorio-estoque | admin | baixa |
| Gestão | Reservas protegidas | /reservas-protegidas | admin | baixa |

Total: 17 telas (a contagem anterior "18" estava errada por uma).
As telas de reposição (Necessidade e mínimos, Precisa produzir) foram migradas para o DS no PR #405.
Pendente de decisão: aba "Criar reposição" (`CriarReposicao.tsx`, CSS próprio `.rpx`) — NÃO é equivalente a "Nova reposição": uma cria pedido de reposição que a ponte leva ao Syntech (`POST /api/reposicao/criar`); a outra cria OP interna de estoque (`POST /api/integracao/reposicao-produzir`).
