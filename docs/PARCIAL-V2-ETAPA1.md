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

## Etapa 2 — envio atômico da Tecelagem (chave `parcial_v2` ligada + pedido já no livro)
- `enviarParcialAtomico` (`src/routes/producao.ts`): numa ÚNICA operação (batch do D1) faz: saída da tecelagem no livro + entrada na passadoria no livro + ficha por setor + histórico de envio + card mestre. Falhou qualquer passo → nada fica gravado. Cada movimentação tem id único (`env:` + hash de `x-req-id`/pedido/linha): clique duplo, nova tentativa e cliques simultâneos não duplicam nem perdem peça.
- Vale para `enviar-parcial` (por cor/linha) e para o botão Enviar tudo (Tecelagem→Passadoria). Resposta traz `atomico:true`.
- Trava anti-modelo-antigo: pedido que já está no livro (com a chave ligada) só anda pelo caminho novo. Tela/rotina antiga tentando outro movimento (Corte, voltar, desmembrar, retirar da explosão, concluir, mover remessa) recebe 409 `no_livro_de_saldos` e não muda nada. Pedido fora do livro, ou chave desligada → rotina antiga, sem alteração.
- Linha com divergência aberta não é movimentada.
- Reversão: (1) desligar a chave `parcial_v2` (volta tudo à rotina antiga, o livro fica parado; conferir divergências antes de religar); (2) `reverterMigracao` só remove o livro se NÃO houver movimentação feita depois; (3) o backup pré-etapa não deve ser restaurado por cima (perde produção do dia).
- Teste: `node scripts/teste-envio-atomico.mjs <copia.db>` (antigo × novo lado a lado, duplo clique, simultâneo, falha no meio, saldo acima, tela antiga, enviar tudo, chave desligada). 
- Limites desta etapa: só Tecelagem→Passadoria usa o livro; os demais setores (Etapas 3–10) ainda são travados para pedido no livro.

## Etapa 3 — Passadoria → Corte (mesmo caminho atômico, generalizado)
- `enviarParcialAtomico` agora recebe origem e destino. Vale para Tecelagem→Passadoria e Passadoria→Corte (envio parcial por cor/linha e botão Enviar tudo). Demais movimentos de pedido no livro continuam barrados (409 `no_livro_de_saldos`) até as próximas etapas.
- Corte que já está cortando/cortado: a parte que chega entra como LOTE EM ESPERA (igual à rotina antiga), decidido dentro da própria operação atômica; o histórico de envio marca `espera`.
- Teste (cópia do backup): antigo × novo dão ficha, card, envios e espera IGUAIS (1ª cor, 2ª cor em espera); total do pedido no livro nunca muda; clique repetido não duplica; falha injetada no meio não muda nada; Enviar tudo zera a passadoria; pular etapa por tela antiga é barrado.
