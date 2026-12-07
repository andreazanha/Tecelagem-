# 14 — ENVIO PARCIAL POR PEÇAS (com abatimento)

> **Regra de negócio confirmada pelo André (28/nov/2026).** Este documento é a **fonte da
> verdade** deste assunto — se alguém perguntar "como funciona o envio parcial?", é aqui.
> Status: **REGRA COMBINADA / ainda NÃO implementada no sistema real** (hoje só existe nos
> protótipos). O backend/banco atuais ainda movem o pedido **inteiro** entre setores.

---

## 1. O problema (caso de uso real)

Um pedido **muito grande** (ex.: 200 peças) não precisa esperar ficar 100% pronto num setor pra
avançar. A fábrica quer **mandar uma parte pra frente** (passar, cortar, costurar) enquanto o
**restante** ainda está sendo feito atrás. Assim a linha não para esperando o pedido inteiro.

## 2. As regras combinadas

> **Atualização de 05/12/2026 (pedido do André):** o parcial é por **cor e tamanho**. Pode mandar a
> cor inteira ou só uma linha dela (ex.: só a almofada 50×50 de uma cor, ou só a peseira). A linha
> vai **inteira**. Capa e almofada do mesmo tamanho continuam sendo uma peça só na máquina. O rótulo
> do envio guarda a linha (`src/parcial-linha.ts`); envios antigos, de cor inteira, continuam valendo.
> O romaneio parcial do Corte leva só as linhas que estão lá.

1. **O parcial é por COR COMPLETA** (corrigido pelo André em 28/nov, depois do 1º teste). Quando uma
   **cor termina**, manda-se **a cor inteira** pra frente — **nunca um pedaço da cor** (se tem 10 de
   uma cor, ou vão as 10 ou não vai nenhuma). Caso típico: **pedido grande, terminou uma cor → já
   manda essa cor**, e o resto continua. O pedido vai **abatendo** cor a cor. (NÃO é um número cego
   "manda X de N" — é escolher a COR pronta.)

2. **Qualquer setor de produção pode fracionar.** Não é só a Tecelagem: Tecelagem, Passadoria,
   Corte e Costura — cada um pode processar uma parte e **já empurrar pra frente**, segurando o
   resto pra terminar depois.

3. **Um card ÚNICO por pedido em cada setor.** Se chegam vários lotes do mesmo pedido num setor,
   eles **somam** no mesmo card (ex.: chegou 50, depois 30 → o card mostra "80 recebidas"); nunca
   vira dois cards separados do mesmo pedido.

4. **O mesmo pedido fica espalhado por VÁRIOS setores ao mesmo tempo.** As peças do pedido se
   distribuem pela linha: uma parte parada na Tecelagem, outra no Corte, outra na Passadoria. Cada
   setor mostra o card com **a quantidade de peças que está ali naquele momento**.

5. **O card SOME do setor quando aquele setor termina tudo.** Quando um setor processou e enviou
   **todas** as peças daquele pedido (e não falta nenhuma chegando pra ele), o card **desaparece
   daquele setor**. Ex.: a Tecelagem terminou de tecer tudo → o card some da Tecelagem e continua
   só no Corte; o Corte terminou → some do Corte e fica só na Costura.

6. **O parcial pode seguir até a Revisão** mesmo antes de qualquer setor ter terminado tudo. A
   **Revisão vai juntando** os pedaços que chegam e **consolida** — o pedido só é dado como
   **completo** quando **todas** as peças chegaram (mantém a regra atual: só vai pra Expedição
   quando o pedido está inteiro — ver `docs/03-FLUXOS-OPERACIONAIS.md`).

7. **Rastreabilidade total.** Cada envio parcial registra **quem mandou, quando e quantas peças**,
   sem quebrar o vínculo com o pedido/OP de origem.

### Imagem mental: "onda de peças"
O pedido é como uma **onda** que atravessa a linha. Num instante qualquer, por exemplo:
`30 tecendo · 50 na Passadoria · 40 no Corte · 30 na Costura · 50 já na Revisão`. Cada setor vê o
card com a sua fatia; quando a fatia de um setor zera, o card some de lá.

## 3. O que já existe hoje (e o que falta)

- **Existe (protótipos, aprovados pelo André):** o visual do parcial — colunas
  **Total → Recebidas → Passadas/Processadas → Faltam**, e o motivo de pausa
  **"Aguardando restante da Tecelagem"**. Ver `prototipo/passadoria-experimental.html` e
  `prototipo/corte-experimental.html`.
- **NÃO existe (sistema real):** o backend e o banco ainda movem o **pedido inteiro**. Cada ordem
  de produção guarda só o **total de peças** (`pecas`) — não há campo de "enviadas / faltam" nem
  registro de lotes parciais. É isso que precisa ser construído.

## 4. Plano de implementação (passos pequenos, cada um mostrado antes de ir pro ar)

0. **Combinar as regras finas** (este documento) — confirmar pontos em aberto (§5).
1. **Banco** — passar a guardar, por pedido em cada setor: total, **enviadas**, **faltam**, e o
   registro de cada **lote parcial** (quantas peças, de qual pedido, quem/quando). Invisível ainda.
2. **Backend** — ação "enviar parcial" (escolher a quantidade) que cria o lote pra frente e **abate**
   do setor de origem; o card some do setor quando zera. Atrás de uma chave, sem mudar o fluxo atual.
3. **Tela da Tecelagem** (atrás do visual experimental, só admin) — colunas enviadas/faltam + botão
   **"Enviar parcial"**. Testar com o André.
4. **Passadoria, Corte e Costura** — mesmo mecanismo; a **Revisão** consolida até o pedido fechar.
5. **Rastreabilidade/relatórios** — já saem do passo 1 (quem enviou, quando, quantas).

## 4.1 Decisão técnica (base) — "ficha de peças por setor"

> Decidido por leitura do código (o André não precisa entrar nisso). Status: **passo 1 feito**
> (migração `0240_producao_pecas.sql`), atrás de branch, ainda não publicado.

- Hoje a tabela `producao` tem **1 linha por (pedido_id, parte)** com **um `setor` só** — por isso o
  pedido mora num setor de cada vez. Mudar isso direto seria arriscado (mexe em todas as telas).
- **Escolha:** manter `producao` como está e **adicionar** uma tabela nova `producao_pecas`
  (pedido_id, parte, **setor**, pecas, status, cronômetros) — a "ficha de peças por setor". Assim o
  mesmo pedido pode ter **várias linhas ao mesmo tempo** (ex.: 50 no corte, 30 na tecelagem), que é
  o "card único por setor que soma". Mais a tabela `producao_envios` para a **rastreabilidade**
  (quem mandou, quando, quantas, de→para).
- Enquanto o envio parcial **não é usado**, as tabelas ficam vazias e **nada muda** no sistema atual.
- O **visual novo** (experimental) vai ler dessa ficha; o visual antigo da equipe só muda quando o
  André aprovar cada passo. Consolidação final continua na **Revisão**.

Progresso: **[x] passo 1 (banco)** · **[x] passo 2 (backend: envio por cor + ficha coerente)** ·
**[x] passo 3 (Tecelagem envia cor; Passadoria recebe e trabalha a remessa)** · [ ] passo 4
(Corte/Costura também processarem a remessa sozinhos + consolidação na Revisão).

### Fluxo de envio na Tecelagem (ajustado com o André em 29/nov)
Decisão do André: **não existe "concluir" como passo separado** — a pessoa **envia**, e o que não
foi enviado **continua tecendo** (só para se ela pausar). Então, no visual experimental:
- Pedido **Produzindo** → botões **Pausar** e **Enviar**. "Enviar" manda, num passo só, tudo o que
  está na Tecelagem pra Passadoria (o antigo passo "Concluir/Tecido" saiu do caminho normal).
- Para mandar **só uma cor pronta** e deixar o resto tecendo: abrir o pedido → **Enviar parcial** →
  escolher a cor. O restante segue **Produzindo**.
- O **tempo de tecelagem** é registrado mesmo enviando direto de Produzindo (o backend grava a
  conclusão do setor de origem com a duração — `producao.ts`, no endpoint `POST /:pedido_id/:parte`).
- O estado "Tecido/pronto" ainda existe para pedidos concluídos **antes** desta mudança (mostram
  Parcial + Enviar), mas o fluxo novo não passa mais por ele.

### Como ficou (passos 2 e 3, feitos em 29/nov — ainda SÓ no visual experimental, não publicado)
- **A regra do mestre + a ficha.** `producao` continua com 1 linha por pedido/parte (o "mestre"),
  no setor mais atrás que ainda tem peças, com `pecas` = TOTAL. `producao_pecas` diz quantas peças
  estão em CADA setor; `producao_envios` guarda cada envio (quem/quando/quantas/de→para + a **cor**).
  A ficha só vale quando existe envio — linha sem envio é ignorada (conserta o bug de "ficha órfã"
  que a versão por-quantidade criava só de abrir a janela do pedido).
- **A cor que chega antes vira uma "fatia":** aparece no quadro do setor da frente como uma linha do
  pedido, com a parte escrita `"<parte>@<setor>"` (ex.: `parte-unica@passadoria`). As ações dessa
  linha (Passar, Pausar/Retomar, Enviar) mexem SÓ na fatia — o restante do pedido (mestre) não é
  tocado. Quando o restante chega ao mesmo setor, **soma na mesma linha** (decisão do André: uma
  linha por pedido em cada setor). A fatia só anda sozinha nos setores já implementados
  (`SETORES_FATIA_ATIVA` = por enquanto **passadoria**); mais à frente ela espera o restante.
- **Na tela:** etiqueta azul **PARCIAL** ao lado do cliente, e **"de N"** embaixo das peças (quanto
  está aqui × total do pedido). A janela de cada setor mostra só as cores que estão nele. O botão
  **Parcial** da Tecelagem abre a janela do pedido já na escolha de cor (cor pronta → "Enviar cor";
  cor já enviada → "enviada"). Vale na Tecelagem e na Passadoria (mesmos componentes).
- **Pedido que não usa parcial:** nada muda — segue inteiro, sem ficha, sem etiqueta.
- **Testado** (banco local, 38 checagens): envio de 1 cor; Tecelagem mostra o que falta e a
  Passadoria recebe a cor; janela de cada setor com as cores certas; pausa/retomada só da remessa
  sem tocar na Tecelagem; soma numa linha só quando o restante chega; a fatia seguindo até o Corte e
  esperando lá; e o pedido sem parcial intacto.

## 5. Pontos ainda a confirmar com o André (um de cada vez)

- [ ] Dá pra enviar parcial de peças que ainda **não foram processadas** naquele setor, ou só do que
      **já ficou pronto** ali? (ex.: a Passadoria só manda pro Corte o que **já passou**).
- [ ] Quantidade **mínima** por envio parcial (ex.: evitar mandar 1 peça por vez), ou livre?
- [ ] O parcial vale também pra **reposição de estoque** e **kits**, ou só pedidos de cliente?
- [ ] Explosão de pedidos: o parcial é por **peça** dentro da explosão, independente de qual pedido
      de origem? (confirmar que não precisa casar peça↔pedido antes da Revisão).
