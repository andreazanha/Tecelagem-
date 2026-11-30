# Movimentação parcial de pedidos entre setores

> **Aprovado pelo André em 29/nov/2026.** Este documento é a **fonte da verdade** da regra de
> movimentação parcial. Complementa `docs/14-ENVIO-PARCIAL-POR-PECAS.md` (que descreve a base
> técnica do envio parcial por cor). Enquanto durar o ambiente local, nada aqui vai ao ar sem
> autorização expressa do André (ver `CLAUDE.md` › Ambiente local).

## 1. Objetivo (nas palavras do André)

Um mesmo pedido/OP pode estar em **vários setores ao mesmo tempo**, com quantidades diferentes
(ex.: OP de 100 → 60 na Tecelagem, 20 no Corte, 20 na Costura). Cada setor encaminha o que já
concluiu, sem esperar o anterior terminar a OP inteira. O **Corte distribui** as peças entre
**costureiras**. **Nada se perde**: a soma sempre fecha com a OP, com histórico de cada remessa.

## 2. O que já existe (reaproveitado, não refeito)

O envio parcial por cor (passos 2–4a) montou a base:

- **`producao` (card mestre):** 1 linha por `pedido_id`+`parte`, com o **total** de peças, no setor
  **mais atrás** que ainda tem peça.
- **`producao_pecas` (ficha):** quantas peças em **cada setor agora**, com status/cronômetro próprios.
  Só vale se a OP usou o parcial de verdade (`temEnvios`).
- **`producao_envios` (histórico):** cada remessa — de/para setor, quantas, **cor** (`rotulo`), quem, quando.
- **Fatia:** cor adiantada vira linha `"<parte>@<setor>"`; ações mexem só nela (`acaoNaFatia`,
  `anexarFatias`, `separarFatia`, `localDasCores` em `src/routes/producao.ts`).
- **Juntar remessas:** peça que chega num setor que já tinha peça da mesma OP **soma na mesma linha**
  (uma linha só) — sem OP nova, sem card novo.
- **Passo 4a (29/nov):** a fatia anda sozinha por Passadoria/Corte/Costura (`SETORES_FATIA_ATIVA`),
  avança de passadoria/corte/costura (`SETORES_FATIA_AVANCA`); a **Revisão consolida** (a fatia é
  revisada mas só vai à Expedição quando o restante chega e junta — pedido nunca sai pela metade).

➡️ Com isso, os itens **1, 2 e 3** do pedido do André (independência, acumulação, envio parcial)
já estão, no essencial, prontos.

## 3. O que falta construir

### A) Distribuição entre costureiras — no CORTE (item 4)
Hoje há **um romaneio por pedido** (`romaneios_costura.pedido_id` é PRIMARY KEY), então **não dá**
pra mandar "Areia pra costureira A e Olive pra costureira B". É preciso permitir **vários romaneios
por OP**, cada um amarrado a **uma costureira** e às **cores/peças dela**, com controle independente
(recebeu → fazendo → concluiu → devolveu). A conclusão de uma não interfere nas outras.

### B) Romaneio parcial de verdade (gerado no Corte)
O romaneio passa a sair com **exatamente as peças/cores que estão no Corte** indo pra aquela
costureira, marcado **PARCIAL**, com o valor calculado **só sobre essas cores** (mesma conta de
hoje — `romaneioCostura` sobre o subconjunto de itens; manta/capa/kit intactos). Ver regra de preço
em `CLAUDE.md` § 3.2.
**Trava "nada na mão":** a soma dos romaneios de uma OP **nunca passa** do que a produção entregou;
o sistema mostra **quanto falta repartir**; é proibido baixar a quantidade de um romaneio na mão.

### C) Visualização consolidada + expandir (item 6)
A OP aparece **numa linha só** no setor, com a quantidade dali; ao **expandir**, mostra
cores/tamanhos/remessas/costureiras/situação. A consulta do pedido mostra **em quais setores** estão
todas as peças.

## 4. Rastreabilidade (item 5)
Reaproveita `producao_envios` (de/para, quantas, cor, quem, quando) e **acrescenta** o que falta:
**referência e tamanho** na remessa e, na distribuição do Corte, **a costureira**. Vínculo com OP e
pedido original preservado; a soma das peças (em andamento + concluídas) sempre = quantidade da OP.

## 5. Regras firmes (decididas)

1. **Distribuição = por COR INTEIRA.** Areia→A, Olive→B. Não se corta "10 das 20 Areia" na mão.
   (Partir a mesma cor entre 2 costureiras = **regra futura**, não entra agora.)
2. **Romaneio gerado no CORTE**, na hora de mandar pra costureira; marcado PARCIAL.
3. **Explosão (vários pedidos num grupo) só se separa por PEDIDO INTEIRO** — reusa
   `retirarPedidoDaExplosao` (`src/routes/producao.ts`). Nunca fragmenta a explosão abaixo do
   pedido. Cor só depois que o pedido virou card individual (`parte#pedido`).
4. **Nada na mão / nada se perde:** Σ(romaneios da OP) = o que a produção entregou.

## 6. O que NÃO é tocado (pra não quebrar)
- Explosão/OP agrupada: mesma chave `pedido_id`+`parte`; **sem** OP nova por remessa.
- **Reposição de estoque:** lógica de estoque/ranking intacta; o parcial não mexe em `pedido_itens`
  nem baixa estoque.
- **Conta de preço** (kit/manta/capa): mesma de hoje, só aplicada ao subconjunto parcial.
- **Cronômetros:** receber nova remessa **não zera** o tempo das peças que já estavam no setor.

## 7. Ordem de implementação (passos pequenos, testados, mostrados antes)
1. **Romaneio parcial de 1 costureira no Corte** — o romaneio reflete as peças que estão no Corte
   (parcial da OP), marcado PARCIAL, valor certo, sem edição manual de quantidade.
2. **Vários romaneios/costureiras por OP** — schema aceita mais de um romaneio por pedido; distribuir
   por cor; controle independente por costureira; trava da soma.
3. **Visualização consolidada + expandir** — linha única por setor + detalhe ao expandir; consulta
   do pedido mostra onde está cada peça.

Cada passo: um commit local testado; nada publicado; validação com foto de tela quando mexer em tela.
