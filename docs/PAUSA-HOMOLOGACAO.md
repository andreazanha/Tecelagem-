# PAUSA da homologação da produção parcial (10/12/2026)

Pausada a pedido do André para correções urgentes no sistema em uso. **Retomar a partir daqui.**

## Onde está cada coisa
| O quê | Onde |
|---|---|
| Produção parcial | branch `claude/parcial-etapa2`, PR 478 (**rascunho**), cópia em `Downloads/bigtricot-dev` |
| Correções urgentes | branch `claude/urgente-producao`, cópia em `Downloads/bigtricot-urgente`, criada da produção (`ee4fbe09`) |
| Ambiente de homologação | https://rolagem-de-fase-staging.andre-sellmac.workers.dev (versão `d7d4d65e`) |
| Banco de teste | `rolagem-de-fase-homolog`; ponto de retorno em `bigtricot-teste/bookmark-pausa.txt` (a Cloudflare guarda 30 dias) |
| Antes da otimização | etiqueta git `homolog-v1-antes-desempenho` |
| Configuração do teste | `bigtricot-dev/wrangler.homolog.jsonc` (fora do git, contém segredo) |
| Testes | `scripts/teste-*.mjs` e `scripts/homologacao/` |
| Cópia do banco real | `Downloads/backups-bigtricot/d1-2026-12-10-homologacao.sql` |

Produção no momento da pausa: `ee4fbe09`, chave `parcial_v2` desligada, nada da homologação publicado.

## O que já está feito
- Ambiente isolado, auditoria, simulação da migração, falhas corrigidas.
- Desempenho (ver `DESEMPENHO-PARCIAL.md`): todas as operações medidas em até 2 s no teste.
- Regressão após a otimização: 225 de produção parcial, 76 de estoque, livro de saldos, 2 rodadas na Cloudflare, permissões e 12 pessoas simultâneas.
  Na 1ª rodada restam 3 falhas do próprio roteiro automático (ele não bipa a Expedição e a ordem da bipagem dupla varia); as mesmas situações passam na 2ª.

## Pendências
1. **Testes físicos** (`ROTEIRO-HOMOLOGACAO.md`): leitor, impressoras, tablet, várias pessoas. Não iniciados.
2. **Ensaio completo da carga** na produção (`PLANO-IMPLANTACAO.md`), com a fábrica parada.
3. **Servidor perto do banco na produção:** acrescentar `"placement": { "mode": "targeted", "region": "aws:us-east-1" }` no `wrangler.jsonc`. Só com autorização. Também vale para o sistema atual.
4. Enviar à costureira leva 2 s (a geração do PDF do romaneio).
5. Pendências de acesso e do romaneio antigo: ver o relatório completo (fora do git).
6. Menores: impressos do teste sem marca; defeito de estoque segue no saldo do Syntech; etiquetas não se acertam sozinhas se a gravação delas falhar.

## Para retomar
1. `git fetch`; incorporar a branch de produção na `claude/parcial-etapa2` (`git merge origin/claude/rolagem-fase-architecture-s47d3e`), resolvendo conflitos sem perder as correções urgentes.
2. Rodar os testes locais, publicar na homologação e rodar `scripts/homologacao/`.
3. Atualizar a cópia do banco real e refazer a simulação da migração.

**Cuidados nas correções urgentes**
- Migração nova usa número **0299 ou maior** (0292–0298 são da PR 478).
- Arquivos que a PR 478 também mexe (conflito provável): `src/routes/producao.ts`, `pedidos.ts`, `expedicao.ts`, `retrabalho.ts`, `src/estoque-baixa.ts`, `src/index.ts`, telas do Corte e da Expedição.
- Anotar cada correção publicada na tabela abaixo.

## Correções publicadas durante a pausa
| Data | PR | O que mudou | Incorporada na 478? |
|---|---|---|---|
| 10/12/2026 | 483 | Corte: romaneio e envio à Costura numa operação só (Enviar e Enviar parcial); migração 0300 | **Não.** Conflito em producao.ts, romaneios.ts e CorteNova.tsx. Teste: scripts/teste-corte-envio.mjs |
| 10/12/2026 | 482 | Edição Limitada: lista em ordem alfabética pelo nome do modelo | Não. Entra ao incorporar a produção |
| 10/12/2026 | 481 | Equipamento cadastrado continua conectado enquanto ligado | Sim, no código. A cópia de homologação ainda não foi atualizada |
| 10/12/2026 | 482 | Edição Limitada em ordem alfabética | Sim, no código |
| 10/12/2026 | 483 | Corte: romaneio e envio à Costura numa operação só (migração 0300) | Sim, adaptada: pedido no livro continua enviando pela aba Costureiras |
| 10/12/2026 | 484 | Costura: Parte 1 e 2 em uma linha | Sim, adaptada: aba Costureiras mostra as duas partes |
| 10/12/2026 | 485 | Expedição: código de barras (peseira contava almofada; migração 0301) | Sim, adaptada: o cartão da Expedição é criado antes da checagem de liberação |
| 10/12/2026 | 480 | Login por equipamento (senha numérica, três modos, painel do Master) | Sim, no código. A cópia de homologação ainda não foi atualizada |

## Depois da incorporação de 10/12 (482 a 485)
- Número de migração livre nas correções: **0302 ou maior**.
- Antes de retomar a homologação: publicar na homologação, aplicar 0300/0301, refazer a simulação da migração (o romaneio antigo agora pode ter "pedido~2") e conferir as telas do Corte, Costura e Expedição.
- Pendente: conferência obrigatória passa se a geração dos códigos falhar (`routes/expedicao.ts`, o `try/catch` em volta de `garantirCodigos`).
- Pendente na produção (já corrigido aqui): na lista da Costura, o 2º romaneio do mesmo pedido ("pedido~2") não aparece junto do 1º.
