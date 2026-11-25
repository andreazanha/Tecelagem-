# Frente (na fila): Envio parcial / Remessa avulsa da Tecelagem

> Pedido do André (25/11). AINDA NÃO IMPLEMENTADO — está na fila. Mexe no BACK
> (produção), então vai numa cópia segura, mostrada e aprovada antes de ir pro ar.
> Não encosta no fluxo atual sem aprovação. Confirmar os detalhes com o André
> antes de começar (ver "Perguntas em aberto").

## O que é

Permitir **enviar um pedido por PARTES** para a Passadoria (hoje só dá pra enviar
o pedido inteiro). Ex.: pedido de **100 peças** → envio **20** agora; as **20**
seguem (Passadoria → Corte → **romaneio de 20**) e as **80** continuam na
Tecelagem pra terminar depois.

## Fluxo desejado

1. Na Tecelagem (tela do pedido / janela interna), botão para **envio parcial**:
   abrir, **selecionar o que vai agora** e enviar.
2. A **remessa avulsa** que seguiu:
   - carrega o **MESMO código do pedido** (identifica cliente etc.), mas anda como
     uma unidade separada pela produção;
   - passa na Passadoria, pode ser **cortada** (a remessa avulsa tem que poder ser
     cortada), e o **romaneio é gerado em cima dela** (ex.: romaneio de 20 peças).
3. O **restante fica na Tecelagem** até o operador mandar as próximas remessas.
4. **Reconciliação (regra de ouro):** a **soma das remessas = total do pedido**,
   nunca a mais. Pedido de 100, mandou 20 → fica "**entregue 20 de 100, faltam
   80**". O **romaneio da costureira NÃO pode virar 101** — tem que bater com o
   pedido, sem "quebrar" o pedido.

## Perguntas em aberto (confirmar com o André — negócio, não técnico)

1. A seleção do que vai na remessa é **item a item** (produto/cor/tamanho + quantas
   de cada) ou só um **número total de peças**?  ← pergunta feita em 25/11.
2. Cada remessa gera **um romaneio próprio** (20 + 80 = 100) ou o sistema deve
   **acrescentar no mesmo romaneio** da costureira conforme as remessas chegam?
3. O "código igual" da remessa precisa de um **sufixo** pra diferenciar as remessas
   (ex.: 1234-R1, 1234-R2) na produção, ou fica só o número com a contagem
   "entregue X de N"?
4. Isso vale para **todos os tipos** (Parte 1 / Parte 2 / Única / Reposição) ou só
   pedido normal de cliente?

## Pistas no código (ponto de partida — NÃO é o desenho final)

- Produção/cards: `web/src/components/Quadro.tsx` (ações fazer/finalizar/enviar;
  já existe `desmembrar` de OP consolidada e `retirarPedidoExplosao` — são de
  EXPLOSÃO, não de quantidade; o envio parcial é por QUANTIDADE dentro de UM pedido).
- Romaneio: `RomaneioModal` (em `web/src/pages/Romaneios.tsx`) + `api.obterRomaneio`.
- Backend de produção/romaneio: `src/routes/producao.ts`, `src/routes/*` de romaneio.
- Syntech (só leitura): `ITENS_PEDIDO` tem `QUANT_PED` e `QUANT_ENTR`
  (quant. pedida × entregue) — ver CLAUDE.md seção 3.5. É a mesma ideia de
  reconciliação, mas do lado do Syntech; aqui o controle é NOSSO.

## Regra da EXPLOSÃO (André, 25/11) — INQUEBRÁVEL

- O **envio parcial por QUANTIDADE** vale SÓ para **pedido individual** (normal).
- Em **EXPLOSÃO** (vários pedidos consolidados) NÃO se pode enviar pedaço/fração de
  um pedido pra frente — não dá pra saber de quem é. Na explosão só pode seguir
  **UM pedido INTEIRO de dentro da explosão** (nunca uma parte dele).
- Observação: isso já é o espírito do **"Retirar pedido da explosão"** que existe
  hoje (`retirarPedidoExplosao` em `Quadro.tsx`) — tira 1 pedido inteiro pra seguir
  sozinho. A novidade (parcial por quantidade) é EXCLUSIVA do pedido individual.

## Regras CONFIRMADAS pelo André (25/11) — como montar

- **Seleção = item por item (Jeito A), REAPROVEITANDO a telinha que já existe.** Hoje a
  Tecelagem já tem o "Visualizar pedido" com um quadradinho por item (produto/cor/tamanho),
  que grava em `producao_tecidas` (chave + qtd) via `POST /:pedido_id/:parte/tecidas`
  (`api.marcarTecida` / `api.tecidasProducao`). Essa MESMA seleção vira a base do envio
  parcial — falta só o botão "Enviar ticados à Passadoria".
- **Fluxo:** tica as peças → "Enviar ticados à frente" → o sistema SEPARA essas peças numa
  **remessa** com o MESMO número do pedido (cliente etc.) e manda pra Passadoria (passa, corta,
  gera romaneio só dessas peças). O **restante fica na Tecelagem**.
- **Romaneio (confirmado):** cada remessa pode ir pra uma **costureira diferente**, então
  **cada remessa gera o SEU romaneio**, mas **todos ligados ao mesmo PEDIDO** e **"abatendo"**
  do total (ex.: 20 agora p/ costureira A, +20 depois p/ costureira B → o pedido mostra
  entregue 40 de 100, faltam 60). **A soma das remessas NUNCA passa do total do pedido.**
- **Explosão:** inalterado — só pedido inteiro, nunca pedaço (ver seção da explosão acima).

## Pistas no código (confirmadas)

- Seleção por item: tabela `producao_tecidas`; back `POST /:pedido_id/:parte/tecidas`
  (producao.ts) + front no `CardModal`/"Visualizar pedido" (`Quadro.tsx`).
- Separar card: `retirarPedidoDaExplosao` / `desmembrarProducao` já criam cards separados
  (INSERT em `producao` com pedido_id + parte#op) — modelo pro "separar a remessa".
- Romaneio: `RomaneioModal` (`web/src/pages/Romaneios.tsx`) + `api.obterRomaneio` /
  `api.gerarRomaneioTassel`; back em `src/routes/romaneios*`. Ver como ligar o romaneio ao
  pedido e registrar o abatimento (entregue x total).
