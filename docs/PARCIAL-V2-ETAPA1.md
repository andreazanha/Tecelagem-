# Produção parcial — Etapa 1: livro de saldos (não publicada)

**O que é:** controle de saldo por produto (linha = peça + cor + tamanho) e por setor, com histórico imutável. Só ACRÉSCIMO ao banco; nada existente muda.

- **Banco (migração 0291):** `saldo_producao` (saldo por linha/setor/situação, nunca negativo — a base recusa), `mov_producao` (histórico; `id` único = idempotência), `saldo_divergencia` (inconsistências; uma aberta por linha).
- **Código:** `src/saldo-producao.ts` (`moverSaldo` atômica e idempotente, `conferirSaldos`, `parcialV2Ativo`); rotas só-admin em `src/routes/saldos.ts` (`/api/saldos/chave`, `/divergencias`, `/:pedido`, `/:pedido/conferencia`).
- **Chave de ativação:** `config.parcial_v2` — **padrão desligada**. Nada do sistema atual chama o livro; as etapas 2+ é que vão usar, só com a chave ligada.
- **Pedidos antigos:** sem saldo no livro = "não migrado" (não é erro, não bloqueia). **Nenhum dado real é migrado nesta etapa.**
- **Testes:** `node scripts/teste-saldos.mjs` (banco isolado em memória; 25 verificações: tudo-ou-nada, idempotência, saldo insuficiente, dois usuários, conferência por linha, divergência bloqueia movimento).
- **Recuperação:** (1) desligar `parcial_v2`; (2) as tabelas novas podem ficar (não atrapalham); (3) código: reverter o PR; (4) NÃO restaurar backup antigo do banco — apagaria operações novas. Ponto de restauração do código: tag `restauracao-antes-parcial-2026-12-09`.

## Etapa 2 — preparação (migração dos pedidos em andamento) — NÃO executada no banco real
- `src/saldo-migracao.ts`: `planejarMigracao` (SÓ LEITURA: localiza cada linha por setor e confere com ficha/lote/card; onde não bate, registra inconsistência e NÃO inventa), `executarMigracao` (idempotente: id fixo por linha+setor; origem `migracao_v2`), `reverterMigracao` (recusa se já houver movimentação feita depois).
- Simulação: `node scripts/planejar-migracao-saldos.mjs <copia.db> [--executar-na-copia]` (cópia local do backup; o banco real não é tocado).
- Resultado na cópia de 09/12/2026: 13 pedidos/partes aptos, 88 linhas, 984 peças (passadoria 504, tecelagem 212, corte 268); 0 inconsistências; 51 ignorados (49 estoque/pronta-entrega + 2 fora da cadeia); executar duas vezes não duplica (88 + 0); reverter remove as 88; tabelas de produção intactas.
- Antes de executar no real: refazer o plano num backup NOVO, conferir 0 inconsistências, e só com autorização do André.
