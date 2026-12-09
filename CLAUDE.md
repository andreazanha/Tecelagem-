# MANUAL DO PROJETO — Big Tricot (leia isto primeiro)

> **Este é o manual que TODA sessão do Claude lê sozinha ao abrir o projeto.**
> Ele existe pra você (Claude) já saber tudo do negócio **sem o André precisar explicar de novo**.
> Leia inteiro antes de começar qualquer coisa.
>
> **Dono do projeto:** André (Big Tricot). **O André NÃO é programador.** Fale com ele em
> **português simples**, sem jargão. Detalhe técnico você descobre **lendo o próprio código** —
> não pergunte coisa de programação pro André.
>
> **Mantenha este manual SEMPRE em dia:** sempre que mexer em algo importante, atualize este
> arquivo (ver a seção "Como manter este manual em dia").

---

## 0. 🎨 DESIGN SYSTEM — padrão visual OBRIGATÓRIO (leia ANTES de mexer em qualquer tela)

> **Regra do André, INQUEBRÁVEL:** o ERP tem **um padrão visual único**. Antes de criar ou
> mexer em QUALQUER tela — **inclusive em funcionalidades que não são "de visual"** — você é
> **obrigado** a consultar o Design System e usar os componentes compartilhados. Não invente
> visual novo por funcionalidade. O André **não deve precisar lembrar você disso** a cada pedido.

- **Fonte da verdade:** [`DESIGN_SYSTEM.md`](DESIGN_SYSTEM.md) (as regras) + a **folha central**
  `web/src/ds/ds.css` (tokens `--ds-*` + componentes `.ds-*`), importada em `web/src/main.tsx`.
- **Sempre REUTILIZE** os componentes/classes existentes (botão, tabela, cabeçalho de seção,
  janela, filtro, indicador, formulário, situação). **Precisou de um componente novo? Ele entra
  no `ds.css`** (e é documentado no `DESIGN_SYSTEM.md`) — **nunca** solto numa tela.
- **Cores só pelos tokens** `--ds-*` (não escreva `#` de cor na tela). Fonte **Inter**. Ícones
  **SVG** (estilo Lucide), **sem emoji** na interface. Nada de gradiente, sombra decorativa,
  botão-cápsula, banner, card gigante ou menu lateral.
- **Resumo do padrão:** cabeçalho de seção azul-marinho · cabeçalho de tabela cinza · linhas
  alternadas + separadores + faixa lateral de situação · botões compactos de cantos discretos ·
  verde-petróleo só na ação · alerta só quando precisa · janela interna (título + abas + rodapé) ·
  menu só no topo · uma rolagem principal · compacto.
- **Referência viva:** a **Tecelagem** (visual novo) já consome o DS — use-a de exemplo.
- **Implantação é gradual** (uma tela por vez, mostrada antes de publicar). **Não** saia trocando
  telas de outros módulos **sem o André autorizar**. O DS é **só aparência** — não mexe em regra
  de negócio, integração, permissão, cronômetro nem movimentação.
- **⚠️ REGRAS OBRIGATÓRIAS de alinhamento, responsividade e validação visual** (botões da mesma
  barra com a mesma altura e alinhados; janelas internas centralizadas, com título/rodapé fixos na
  rolagem e tamanho consistente entre abas; formulários compactos com borda e datas DD/MM/AAAA; sem
  rolagem horizontal; responsivo em PC/notebook/tablet). Estão em [`DESIGN_SYSTEM.md`](DESIGN_SYSTEM.md)
  ("Regras OBRIGATÓRIAS…"). **Antes de dar qualquer tela por pronta, gere um screenshot e CONFIRA à
  vista** (alinhamento, altura, espaçamento, contraste, divisões, responsividade). Não basta
  funcionar — tem que estar visualmente correto.

---

## 1. O que é o negócio

**Big Tricot** é uma **malharia de decoração** (home decor). Produz e vende:

- **Mantas**, **capas de almofada**, **almofadas** (capa + enchimento) e **kits** (conjuntos).

Canais e sistemas:

- **Catálogo online / loja B2B** — duas lojas (ver seção 2):
  - **Representante:** `vendas.bigtricot.com.br`
  - **Cliente:** `pedidos.bigtricot.com.br`
- **Sistema próprio** (este projeto) — controla **toda a produção**, do pedido à entrega, com
  rastreabilidade (quem, quando, o quê). A produção tem **9 fases** (Tecelagem, Passadoria, Corte,
  Costura, Revisão, Expedição, Fiscal, Transporte...). Ver `docs/00-VISAO-GERAL.md`.
- **ERP Syntech** — o sistema **oficial/financeiro** da Big. É **manual e da Big** (ver as regras
  fixas na seção 3). Nosso sistema **conversa** com o Syntech pela **ponte**, mas não manda nele.

---

## 2. O fluxo real do pedido (do clique à produção)

Confirmado no código e em `FLUXO-PEDIDO-ERP.md`. A ordem é esta:

1. **O pedido nasce na loja.**
   - **Cliente** finaliza o dele em `pedidos.bigtricot.com.br`.
   - **Representante** finaliza o dele em `vendas.bigtricot.com.br` (botão "✅ Enviar à Big").
   - O pedido fica **pendente**, aguardando ir pro Syntech. As peças já ficam **reservadas** no
     estoque e há um **contador** rodando.

2. **A PONTE envia o pedido pro Syntech, automaticamente.**
   - A ponte é um programinha (`bridge/sync.js`) que roda **no servidor da fábrica, 24h**, como
     tarefa agendada do Windows a **cada 2 minutos**. Ela se **atualiza sozinha**.
   - Ao gravar no Syntech, nosso sistema marca o pedido como **enviado** (`erp_sync_status='enviado'`),
     **mantém a reserva** e **encerra o contador**.
   - **Esta é a ÚNICA escrita automática permitida no Syntech**: inserir o pedido novo da loja (a
     "porta de entrada"). Nada mais (ver regra fixa na seção 3).

3. **A Big APROVA o pedido dentro do Syntech** (ação manual, no próprio ERP).

4. **Depois de aprovado, o pedido VOLTA pro sistema** com o status atualizado.
   - A ponte lê do Syntech os pedidos nos status **10 = aprovado**, **20 = separado**,
     **30 = faturado** (`STATUS_INGEST`) e traz pra cá.
   - No sistema ele aparece pra **conferência no PCP** ("Para conferir").

5. **Segue toda a produção** (as 9 fases — Tecelagem etc.), rastreada fase a fase.

6. **Único passo manual no fim = FATURAR dentro do Syntech.**
   - No Syntech, **só dá baixa no produto (estoque) quando FATURA** (status **30**). Antes disso o
     pedido fica **aguardando a produção finalizar**.
   - Enquanto a Big não aprova no Syntech, o pedido na loja fica **"Enviado para a Big Tricot"**;
     quando a Big aprova, vira **"Aprovado"**.

> Resumo em uma linha: **loja → ponte grava no Syntech → Big aprova no Syntech → volta pro sistema →
> produção → Big fatura no Syntech.** Tudo automático, menos **aprovar** e **faturar** (manuais, da Big).

---

## 3. Regras fixas (INQUEBRÁVEIS)

### 3.1 O Syntech é MANUAL e da Big — quase intocável
- **Nunca** altere, edite, apague ou automatize nada **dentro** do Syntech: não automatize
  **aprovar**, **faturar**, **dar baixa**, **mudar status** nem mexer em cadastro de lá.
- Do Syntech, no máximo: **LER** um dado que ele **já gerou** (status do pedido, número, etc.).
- **Única exceção** (já existente e confirmada pelo André): a **ponte insere o pedido novo da loja**
  no Syntech — é a porta de entrada do pedido. Fora isso, trate o Syntech como **somente leitura**.
- Na dúvida se algo "escreve no Syntech", **não faça** e **pergunte ao André** antes.

### 3.2 O que vira PRODUÇÃO e o que é ESTOQUE
- **🏷️ ROTEAMENTO POR CÓDIGO (regra do André, DECISIVA):** o que separa "produzir" de "pegar do
  estoque" é o **começo do CÓDIGO** do item. Código que começa com **KT** (kit) ou **ED** → vai pra
  **SEPARAÇÃO / estoque** (NUNCA produz). Qualquer outro código → **PRODUZ na tecelagem**.
  Ex.: `1012` (Alana) → produz; `KT1012` / `ED1012` → separação. **É a blindagem do Celine:** kit
  (KT/ED) nunca cai na tecelagem por engano, nem que a classificação por nome/flag falhe.
  - **⚠️ A regra acima é do PEDIDO DE VENDA** (o que o cliente/representante compra e entra em
    "Pedidos Syntech"). **Na REPOSIÇÃO é o CONTRÁRIO:** aí o kit **SIM** vai pra **TECELAGEM** (produz
    pra repor o estoque). Ou seja: o mesmo kit é **separação** quando é VENDA e **tecelagem** quando é
    REPOSIÇÃO. É o **tipo do pedido** (venda × reposição) + o **código** que decidem.
- **Item normal da loja (manta, capa, almofada) → vai pra PRODUÇÃO (tecelagem)** sempre que é
  pedido pelo cliente ou representante. É o caminho normal (loja → Syntech → Big aprova → volta →
  produção, seção 2).
- **KIT = SEMPRE estoque**, **NUNCA** entra na produção/tecelagem. É controlado **aqui no nosso
  sistema**, não no Syntech (o Syntech nunca reconhece um kit).
- **Pronta-entrega** (item já pronto, marcado como pronta-entrega) = sai do **estoque**, **não**
  passa pela Tecelagem.
- **📦 ESTOQUE/RESERVA DO CATÁLOGO — regra INQUEBRÁVEL (confirmada pelo André):** o que **limita**
  venda por estoque é **SÓ o prefixo do CÓDIGO**: **KT** (kit) ou **ED** (edição limitada) → têm
  **estoque físico limitado** (consultam disponibilidade, respeitam reservas de outras lojas, não
  vendem acima do saldo). **Qualquer outro produto (sem KT/ED) é SOB ENCOMENDA = ILIMITADO:** não
  consulta, não reserva, não baixa estoque de produto acabado e **nunca** bloqueia carrinho/quantidade/
  fechamento por "falta de estoque" (segue normal pra produção após aprovado). Em **pedido misto**, a
  trava de estoque vale **só nos itens KT/ED**. **NUNCA** criar estoque fictício (ex.: 999999) — sob
  encomenda simplesmente não tem limite.
  - ⚠️ **Armadilha que já causou o bug (14/out… corrigida):** NÃO decidir "tem limite de estoque?"
    pela flag `pronta_entrega`, que no backend é ligada pelo **NOME do grupo do Syntech** conter
    "pronta" (`secaoDoGrupo` em `integracao.ts`) — isso marcava produto **sem** KT/ED como limitado e
    o travava **no navegador**. O limite é só por CÓDIGO (KT/ED). No catálogo (`site/loja.html`, a
    FONTE) use **`temLimiteEstoque(p)` = `p._kit || p._edicao_limitada`**; o backend (`loja-estoque.ts`
    `ehRefReservavel` = `^KT` ou `^ED\d`) **já** só reserva KT/ED. `pronta_entrega` serve só pra
    **seção/rótulo** do catálogo, **nunca** pra decidir estoque.
- Regra do KIT ao enviar pro Syntech: o kit é **explodido** em peças; manda-se a **ALMOFADA** (que
  tem cadastro próprio no Syntech, com o enchimento já no preço) + a **PESEIRA** — **mas o ESTOQUE é
  controlado pela CAPA** (a almofada só diz que tem enchimento; não gera outro item, continua sendo a
  capa). Isso é **regra geral dos produtos**. Ver `src/loja-estoque.ts` e `src/routes/integracao.ts`.
- **💰 PREÇO DO KIT (regra INQUEBRÁVEL, confirmada pelo André): o preço do kit é a SOMA EXATA dos
  preços REAIS das peças (atacado por tamanho) lidos do Syntech. NUNCA aplicar fator nem "espremer"
  o preço.** Se uma peça não tiver preço no Syntech, o sistema **PARA e avisa — nunca chuta**
  (o pedido fica pendente, não vai com preço inventado). A MESMA conta vale nos **dois lugares**,
  pra loja e Syntech **nunca** divergirem: (1) o **envio pro Syntech** em `desmembrarKits` e (2) o
  **preço mostrado na loja** em `gerarDocSite` — ambos em `src/routes/integracao.ts`, somando o
  preço por tamanho do espelho `erp_produtos.tamanhos` (que a ponte sincroniza de
  `TAMANHO_PROD.PRECO_VENDA` do Syntech). **Houve um bug antigo (16/out a 14/nov): um `fator`
  espremia o preço pra somar o valor do kit da loja — REMOVIDO.** Não reintroduza.

### 3.3 Comissão
- A comissão é controlada **no Syntech**, então o pedido da loja precisa **levar o representante**
  (campo GUIA) quando vai pro Syntech. Ver `pedidos-para-erp` e `gravarUmPedido`.

### 3.4 Documentação oficial do Syntech — o que ela cobre (e o que NÃO cobre)
> **Fonte da verdade:** 2 PDFs oficiais do Syntech ("Integração Produtos e Pedidos" e
> "Integração Clientes e Comunicação"). Leia esta seção antes de mexer na integração de pedidos.

- **IDA (mandar o pedido) — DOCUMENTADA:** `APP_PEDIDO_INSERT_V2` cria o pedido e **devolve o
  NÚMERO** (a doc diz textualmente: *"a chave primária é o número que retorna"*) → depois
  `APP_ITENS_PEDIDO_INSERT` e `APP_CORES_PEDIDO_INSERT`, **nessa ordem**, usando esse mesmo número.
  É a **ÚNICA escrita documentada** (bate com a regra 3.1: a ponte só insere o pedido novo).
- **O campo "Nº Ped.Cli./Orig" a doc NÃO usa** — no exemplo oficial ele vai **vazio**, e a procedure
  nem tem parâmetro pra ele. Deixar vazio está **certo**. **Não** tente ligar o pedido de volta por
  esse campo (não dá sem o Syntech mudar a procedure, e isso é terreno da Big).
- **VOLTA (ler o pedido aprovado) — NÃO DOCUMENTADA:** a doc **não** fala de ler pedido de volta,
  **não** tem os status 10/20/30, **não** cita "orçamento" nem "Ped.Fabr" (só mostra o pedido
  entrando como **"REGISTRADO"**). **Todo o nosso mecanismo de volta foi reverse-engineered** — por
  isso é frágil. O **NÚMERO que a IDA devolve** é o único elo oficial com o pedido (guardado em
  `erp_numero`; é por ele que a ponte consulta o status — `rodadaStatusPedidos`).
- **DATA_ALT_REG:** documentado **só pra PRODUTOS** (o Syntech atualiza sozinho em qualquer mudança —
  é o campo de sync incremental de produto). Pro **PEDIDO** é input do insert; o **exemplo oficial
  manda VAZIO**; nosso código manda a data de hoje (**meia-noite, sem hora**) — commit `45ed8a1`.
  **A doc NÃO diz** se o Syntech atualiza o DATA_ALT_REG do pedido quando ele é aprovado/faturado —
  por isso a "volta por data" é furada (o carimbo de meia-noite fica atrás da marca-d'água e some).
- ⚠️ **REGRA:** nunca deduza como a VOLTA funciona a partir do código — ela **não tem fonte
  oficial** no PDF. Dúvida sobre status/numeração do pedido no Syntech → confira a seção 3.5 (resposta
  oficial do Sergio); se não estiver lá, **pergunte ao Syntech, não chute.**

### 3.5 A VOLTA do pedido — resposta oficial do Syntech (Sergio), que o PDF NÃO cobria
> Confirmado pelo **Sergio (Syntech)**. É a **fonte da verdade da VOLTA** (o PDF só cobria a IDA).

- **`DATA_ALT_REG`:** o Syntech **atualiza** esse campo sempre que o pedido é registrado ou alterado
  (resolve a dúvida que ficou aberta na 3.4). Mesmo assim, **não** rastreie a volta por data — veja abaixo.
- **Status do pedido:** a tabela `PEDIDO` tem o campo `STATUS` (liga na tabela `PEDIDO_STATUS`).
  Códigos oficiais: **1 = Registrado · 5 = Cancelado · 10 = Aprovado · 20 = Separado · 30 = Faturado.**
- **✅ Jeito CERTO de rastrear o status:** ler a tabela **`PEDIDO_RASTR`**, linkando pelo **NÚMERO** do
  pedido (o mesmo número que a `APP_PEDIDO_INSERT_V2` devolveu). Lá aparece o `STATUS` e a **DATA com
  data E HORA** de registro de cada status. ⇒ Rastrear por NÚMERO aqui **não depende de `DATA_ALT_REG`** —
  acaba o furo do carimbo de meia-noite.
- **Item a item:** a tabela `ITENS_PEDIDO` tem `QUANT_PED` e `QUANT_ENTR` (a diferença = o que falta
  entregar) e o campo `BAIXADO` (`' '` = normal; `'B'` = item não será entregue, foi baixado).
- **Regra de ouro da VOLTA:** rastreie o pedido da loja **pelo NÚMERO na `PEDIDO_RASTR`**, nunca pela
  data. A tela "Pedidos da Loja" tem que mostrar **todos** os status (inclusive Faturado e Cancelado).

---

## 4. Como VOCÊ (Claude) deve trabalhar neste projeto

### 4.0 ⚠️ ANTES DE CRIAR QUALQUER COISA: REAPROVEITE O QUE JÁ EXISTE (regra do André, INQUEBRÁVEL)
> Regra criada em dez/2026 depois que foram criadas telas e tabelas novas sem entender o que o sistema já tinha (ex.: um "cadastro" de produto paralelo ao que o Syntech já entrega).

- **Antes de criar** tela, rota, tabela, cadastro, campo ou função: **verifique, lendo o código e os dados reais, se já existe estrutura que sirva** (tabela, tela, API, regra) e **reaproveite**. Só crie algo novo para o que **realmente não existe**.
- **Os dados do Syntech já chegam prontos** (produtos, códigos, cores, tamanhos, preços por tamanho, composição, estoque) em `erp_produtos`/`erp_estoque`/`erp_kit_receita` (ver `docs/18-AUDITORIA-GERAL-DO-SISTEMA.md`). **Nunca** peça para cadastrar de novo o que já vem do Syntech e **nunca** crie cadastro paralelo.
- **Ao propor algo, mostre primeiro**: o que já existe, o que será reaproveitado, o que de fato é novo e por quê. Use dados **reais** (ex.: o modelo ALANA), nunca dados fictícios, para justificar.
- **Antes de criar tabela/tela/API nova**, consulte a auditoria (`docs/18`) e a seção 6 deste manual; se houver sobreposição, **pergunte ao André** em vez de criar.
- **Telas/tabelas antigas não são apagadas** sem validação; mas **não crie versões novas ao lado das antigas** sem plano de unificar.
- **Produtos — diretriz do André (ainda NÃO implementada, depende de aprovação do plano):** a listagem principal mostra **UMA linha por MODELO** (ALANA uma vez só, com todos os códigos/variações dentro, organizados por tipo), com **uma regra única de agrupamento** usada por TODAS as telas (hoje existem 6 jeitos diferentes — ver auditoria seção 4.2). Preservar sempre os códigos originais do Syntech, preços, estoques, fichas e a visibilidade individual de cada código; exclusivos de cliente nunca se juntam a produtos públicos por regra automática; o que não for identificável com segurança é agrupado **à mão**. **Não corrija isso tela por tela.**

1. **Nada vai pro ar sem o André ver e aprovar.** Trabalhe sempre numa **cópia segura** (branch),
   em **mudanças pequenas e reversíveis**. **Teste e mostre** antes de publicar.
2. **Descubra o técnico lendo o código.** O André não programa — **não faça perguntas técnicas a
   ele**. Se precisa saber como algo funciona, **leia o código/os docs**.
3. **Só pergunte ao André coisas do dia a dia do NEGÓCIO**, em **português simples** e **uma de cada
   vez** (ex.: "o representante também vende pronta entrega?", nunca "qual schema da tabela X?").
4. **Fale sempre em português simples** com o André, inclusive ao explicar o que fez.
5. **⚠️ ARMADILHA DOS ARQUIVOS GERADOS** (erro que já nos custou caro — leia com atenção):
   - `src/siteLoja.ts` é **GERADO** de **`site/loja.html`** (por `scripts/gen-site-template.mjs`).
   - `src/bridgeScript.ts` é **GERADO** de **`bridge/sync.js`** (por `scripts/gen-bridge-script.mjs`).
   - O **deploy regenera esses `.ts`** antes de publicar. Se você editar o `.ts` gerado, sua mudança
     é **apagada** no deploy. **SEMPRE edite a FONTE** (`site/loja.html`, `bridge/sync.js`) e rode o
     gerador pra conferir. Os dois `.ts` começam com o aviso "GERADO ... NÃO edite à mão".
6. **Confirme o resultado de verdade.** Depois de publicar, verifique (deploy verde, e o conteúdo
   certo no arquivo que foi pro ar). Não diga "está pronto" sem ter checado.

### 4.1 Ritmo de desenvolvimento (fase de validação — o sistema ainda NÃO está em uso pela equipe)
> Prioridade: **avançar rápido**, sem comprometer a integridade dos dados e das funcionalidades existentes.

- **Seja objetivo** na análise e na implementação. **Não investigue** partes do sistema que não têm
  relação com o pedido.
- **Reutilize** componentes e funcionalidades existentes (não reescreva o que já existe).
- **NÃO reconstrua o ambiente local a cada alteração.**
- **Ajuste só visual** → verificação simples: compila (`tsc`) e funciona. **Alteração de banco,
  estoque, movimentação de peças ou integração** → manter os testes de **segurança e integridade**.
- **Impedimento técnico:** se não resolver em **2 tentativas**, **PARE e informe o problema** antes
  de continuar (não insista no mesmo caminho).
- **Não amplie o escopo** sem autorização.
- **Autonomia** para editar, implementar e testar. **Autorização** só antes de **publicar em produção**.
- **Relatórios curtos e objetivos:** o que foi feito e o que ficou pendente.

---

## 5. Mapa técnico rápido (onde está cada coisa)

**Stack:** Cloudflare Worker + **Hono** (`src/`) · **D1** (SQLite, `migrations/`) · **R2** (PDFs,
binding `BUCKET`) · **React + Vite** SPA (`web/`). Detalhes: `README.md` e `docs/01-ARQUITETURA.md`.

- **API / rotas:** `src/routes/*.ts` (ex.: `loja.ts`, `integracao.ts`, `pedidos.ts`, `producao.ts`,
  `tecelagem.ts`, `expedicao.ts`, `etiquetas.ts`, `chat.ts`, `setores.ts`, `push.ts`).
- **Loja (catálogo) — FONTE:** `site/loja.html` → gera `src/siteLoja.ts`. Servida em `src/index.ts`
  (`pedidos.` = cliente, `vendas.` = representante).
- **Ponte (integração Syntech) — FONTE:** `bridge/sync.js` → gera `src/bridgeScript.ts`. Roda no
  servidor da fábrica (`C:\ponte-bigtricot`), tarefa agendada "TecelagemPonte", a cada 2 min, modo
  `--once`, com **auto-atualização**. Todos os endpoints de integração usam o header
  `X-Integracao-Token` (`integracao.ts`).
- **Estoque/KIT:** `src/loja-estoque.ts` (estoque controlado pela **capa**).

**Como publicar (deploy):**
- Branch de trabalho/produção: **`claude/rolagem-fase-architecture-s47d3e`**.
- Fluxo: criar **branch de feature** → **PR** → **merge (squash)** na branch de produção.
- O **`.github/workflows/deploy.yml`** dispara sozinho no push dessa branch e faz: instalar deps →
  `build:web` → `gen-bridge-script.mjs` → `gen-site-template.mjs` → migrations do D1 → publicar na
  Cloudflare. (Por isso os geradores rodam no deploy — ver armadilha 4.5.)

**Rodar/testar local:**
```bash
npm run db:migrate:local            # banco D1 local
npm run dev                         # Worker em http://localhost:8787  (admin/admin)
npm run dev:web                     # frontend com hot-reload (outro terminal)
```
> Obs.: este ambiente de nuvem **não tem rota de rede pra abrir as lojas** (`pedidos.`/`vendas.`),
> então não dá pra abrir o site publicado por aqui — confira pelo **arquivo gerado** e pelo **deploy
> verde**.

---

## 6. Estado atual (em que estamos trabalhando)

Frentes abertas / em evolução (atualizar conforme avança):

- **Sair por inatividade (dez/2026, regra do André — PC compartilhado):** depois de **3 min sem mexer** (mouse, teclado/leitor de código de barras, toque, rolagem; também o painel do Catálogo ao lado, via aviso `{bigtricot:"atividade"}` do `site/loja.html`) o sistema ENCERRA a sessão de verdade (logout no servidor, apaga login/dados do navegador e volta à tela de senha) para TODOS os usuários, inclusive administrador. Aos 20 s finais abre aviso com "Continuar conectado". Não vale em TV/painel (`/dashboard`, `/tv/...`) nem nas lojas. Várias abas dividem o último movimento (`bt_ultima_atividade`) e saem juntas. Código: `web/src/ds/SessaoInativa.tsx` (montado em `main.tsx`).
- **Tempo da inatividade:** config `sessao_inativa_min` (padrão 3; 0 = desligado), lida em `GET /api/usuarios/sessao-inativa`; o administrador muda em Ferramentas (engrenagem) › Sair por inatividade (`PUT` mesma rota). Para teste local: `localStorage.bt_inativo_teste_seg` (segundos). Não existe registro de "saiu por inatividade" no histórico (não há tabela de acesso).
- **Mobile global (dez/2026, NÃO publicado):** padrão único de celular (≤760px) em `web/src/ds/ds-mobile.css` + `ds/useMobile.ts`, `ds/MaisAcoes.tsx`, `ds/tabelaLista.ts` (cabeçalho compacto + gaveta, tela cheia nas janelas com rodapé fixo e teclado, tabela→lista de cartões automática, filtros recolhíveis, indicadores em 2 colunas, balão do chat que não cobre ações). Regras e como aplicar: `DESIGN_SYSTEM.md` › "Mobile". Computador/tablet não mudam. PWA: ícones, cor #17253f e service worker SEM cache (nunca `/api/*`). Reposição foi a 1ª referência; faltam as telas listadas no PR.

- **Central de Pedidos reformulada (8/dez/2026, publicado):** lista sem a coluna Ver (clique seleciona, duplo clique abre), ordem automática por situação (`ordemDe` em `LojaPedidos.tsx`), rodapé Limpar seleção · Abrir pedido (azul, exatamente 1 selecionado) · Explodir pedidos. **Explodir não é bug:** exige 2 ou mais pedidos "Aprovado · falta enviar" (com `producao_id`); com menos, a tela mostra o motivo no rodapé e na dica (`motivoExplodir`). Janela do pedido (`JanelaPedidoCentral.tsx`): rodapé fixo com menus Imprimir e Ações, ação principal dinâmica, Resumo em 3 colunas, acompanhamento clicável, alerta de lembrete não salvo; botões azul/azul-marinho no `ds.css`. **PDFs usam o número de produção C…** (`producao_numero`, depois `numero_erp`) em vez do id longo (`src/routes/pedidos.ts`, `baseNum`). Faltam: observações separadas por tipo e nº do pedido de compra (campo novo no backend), foto/zoom no Produtos, testes com perfis limitados.
- **Etiqueta única de estoque: entrada e saída (dez/2026):** entrada pela Reposição (etiqueta BT por kit/peça, `reposicao_etiquetas` + `reposicao_etiqueta_uso`, cada uma entra uma vez) e saída pela Separação (`src/estoque-etiqueta.ts`, `biparEtiqueta`): só sai com a BT do mesmo produto/cor/tamanho; kit montado não se desmancha; as etiquetas das peças só imprimem depois de o kit ser separado. Tudo depende da caixa **"Exigir etiqueta do estoque"** (config `separacao_exige_etiqueta`, **hoje DESLIGADA**; o André liga mais para a frente). A caixa só aparece para **administrador** na janela de **Separação** (botão "Separado → Revisão", que só existe com o pedido em Aguardando/Em separação) — não existe na Expedição. **Entrada só bipando (PR #426):** com a caixa ligada, `/api/integracao/reposicao-produzir` em modo `pronto` recusa se faltar etiqueta bipada por peça (`entrada_sem_etiqueta`); modo `produzir` não é afetado. Só vale para pedido do catálogo (C…) e códigos KT/ED. Nada escreve no Syntech.
- **Manta Lumi e KT avulso de Pronta Entrega (8/dez/2026, publicado):** o Syntech tem DOIS cadastros da Lumi: **KT1107-P** (grupo PRONTA ENTREGA, peça avulsa, sem kit) e **ED1107** (Edição Limitada); nunca se misturam (`baseCod` KT1107 ≠ ED1107). Antes, o catálogo excluía todo código KT (peça de kit) e a aba Pronta Entrega da reposição só montava kits `?C`. Agora: **#427** (`reposicao.ts`) lista na Pronta Entrega o KT+dígito de grupo PRONTA ENTREGA, ativo, que não é peça de kit `?C` (almofada nunca; grade cor×tamanho do Syntech); **#428** (`integracao.ts` `gerarDocSite`) deixa entrar no catálogo de vendas o KT de grupo PRONTA que não é componente de kit nem `-A`, com `_estoque_limitado` (`temLimiteEstoque` em `site/loja.html`): consulta saldo/reservas e some cor/tamanho zerado. Os outros 45 KT são grupo INSUMOS KITS e seguem fora. **A Lumi só aparece no catálogo quando tiver estoque.** Pendente: conferir se a aba Fotos (Gestão de Catálogos) junta a Lumi KT com a ED1107 no modelo 1107.
- **Kits da Pronta Entrega (8/dez/2026, publicado):** reposição de kits com capas (`ehKitPE` = `^[A-Z]C`; os ?A com almofada não entram) em grade cheia e vazia com todos os tamanhos do Syntech (#410); receita real em `erp_kit_receita` (ex.: KC1078-2 = 2 capas KT-C + 1 peseira KT-P; o "50X50" do nome é só descrição); o saldo do kit é o menor entre `floor(saldo da peça ÷ qtd)`. No PDF (#415, `composicaoKit` em `classificar.ts`) kit de capas sai como **Capa** (ref `^[A-Z]Cd`), "+ 50X50" sem hífen é medida e não quantidade, e a composição do fio não aparece na via do cliente.
- **Atendimento do CRM no visual novo (8/dez/2026, publicado, PR #429):** `web/src/pages/Atendimento.tsx` + `ds.css`: cabeçalho em 3 linhas (título e caminho / conexão Z-API, som, configurações / abas Conversas e Funil + Nova conversa / busca, seletor único de atendentes dinâmico e menu Ações com Grupos, Equipe, Campanhas e o antigo Mais ações), etapas 4 por página, colunas iguais azul-marinho com rolagem própria, cartões compactos em 3 linhas, chat interno sem cobrir cartões. Só visual: Z-API, mensagens, IA, distribuição, automação, lembretes, permissões e tempo real não mudaram. Cores: verde suave = aguardando/IA/espera humano; laranja = lembrete. Testado em 1366×768, 1920×1080 e tablet; **não testado**: arrastar cartão com mouse real, celular com menu aberto, Z-API real.
- **⚠️ NUNCA disparar o deploy manual enquanto o deploy do push ainda roda (8/dez/2026):** disparar `gh workflow run deploy.yml` poucos segundos depois do merge faz o GitHub cancelar o deploy do push NO MEIO do envio dos arquivos; o pacote principal do sistema (`assets/index-….js`) ficou corrompido no Cloudflare e respondeu erro 500, deixando o sistema e o app de Windows em BRANCO. Conserto: gerar um pacote com nome novo (qualquer commit novo muda o nome) e publicar de novo. Regra: depois do merge, ESPERAR o deploy do push terminar (`gh run list --workflow deploy.yml`) e só disparar manual se ele falhar ou for cancelado sozinho.
- **Como publicar de verdade (8/dez/2026):** depois do merge do PR, disparar `gh workflow run deploy.yml --ref claude/rolagem-fase-architecture-s47d3e`. O deploy automático do push costuma aparecer como cancelado (cinza, 9–44 s) quando já há um manual — não é falha. Conferir com `gh run list --workflow deploy.yml`: só o **verde** manual vale. O sistema de permissões pode bloquear `gh pr merge`/`gh workflow run` até o André dizer "sim, publicar" direto.

- **Teste do código com um cadastro só (dez/2026):** em Gestão › Acessos das lojas › Clientes pelo WhatsApp, com o acesso desligado, o Master pode liberar para UM CNPJ (config `loja_wpp_teste`); o botão aparece só quando esse CNPJ é digitado. Ligar para todos ou desligar encerra o teste. Regra do André: a loja **nunca abre o WhatsApp sozinha**; Falar com a Big é sempre um botão.
- **Acesso do cliente por código no WhatsApp (dez/2026):** loja do cliente: CNPJ + senha continua; **Entrar pelo WhatsApp** e **Esqueci minha senha** enviam código de 6 números (5 min, uso único, 60 s entre pedidos, limites) pela MESMA Z-API. Regra em `src/loja-acesso-codigo.ts`; tabelas `loja_codigos`, `loja_acesso_registro`, `loja_wpp_responsavel` (migração 0267; ⚠️ `loja_acesso_log` é outra coisa: senha liberada pelo rep). Nunca envia para número de representante/da Big nem para número em vários cadastros sem o Master conferir o **mesmo responsável**; resposta pública igual exista ou não o CNPJ. **Liga/desliga** (config `loja_wpp_acesso`, começa DESLIGADO), relatório de números e registro em Gestão › Acessos das lojas › Clientes pelo WhatsApp (só Master). Z-API desconectada: botão some e a senha funciona. "Manter conectado" marcado = 30 dias; desmarcado = sai ao fechar o navegador (máx. 12 h). Cliente bloqueado perde a sessão na hora; cadastro público não altera senha/WhatsApp de cadastro existente; representante não troca WhatsApp já preenchido. Mensagem do código (e resposta só com o número) não entra no CRM. A senha padrão compartilhada NÃO foi mexida.
- **Links de fora no app de Windows (dez/2026):** o app (Tauri, código em `desktop/src-tauri`) só manda um link para o navegador do computador quando a janela PRINCIPAL tenta sair; como o sistema roda num iframe da casca, o site de fora tentava abrir dentro do sistema. `web/src/abrir-fora.ts` (só no app) pede a saída pela janela principal. Endereços do próprio Big Tricot continuam abrindo dentro. Não exige nova versão do app.
- **Botão Fechar no app desktop (dez/2026):** o endereço `vendas.bigtricot.com.br` é uma página-CASCA **externa (fora deste repositório)** que embute o portal do representante num iframe — por isso no app o portal fica ANINHADO (app → camada → casca → portal). O Fechar do portal (`site/loja.html`) detecta o app pelo nome da janela (catálogo interno) **ou** por `location.ancestorOrigins` conter `sistema.bigtricot.com.br`, e avisa TODAS as camadas acima (`parent` em cadeia). ⚠️ `sistema.bigtricot.com.br` TAMBÉM é uma casca externa: a cadeia real no app é casca do sistema → sistema (iframe, onde ficam as camadas `[data-bigtricot-ov]`) → camada → casca `vendas.` → portal; avisar só o `top` NÃO funciona. O sistema (`web/src/fechar-visualizacao.ts`) fecha a camada. Não exige nova versão do app.
- **Menu — reorganização em ETAPAS (dez/2026, etapa 1 pronta, NÃO publicada)** — decisões do André: mantém os 8 módulos; **uma tela antiga só sai do menu quando a substituta estiver funcionando integralmente** (cadastros antigos de produtos/tamanhos/ficha/programação ficam em Produtos › Cadastros atuais até a Central estar completa e validada); **permissões preservadas na tela E na API — unificar nunca amplia acesso**; cabeçalho/atalhos/rodapé intocados; quando uma tela for definitivamente substituída, atualizar os atalhos dos usuários para a função nova. Etapa 1 (só `Layout.tsx`): submenus (PCP › Pedidos: Da Loja B2B → Conferência Syntech → Todos os Pedidos; Estoque › Reposição e Matéria-prima; Produtos › Cadastros atuais), 7 itens "em breve" sem tela removidos, filtro de permissão também nos filhos dos submenus. Rótulos curtos dos atalhos preservados em `ATALHO_CURTO`. Mockup: `prototipo/menu-definitivo-v1.html`; revisão Clientes×Cadastros da Loja×Acessos: `docs/20-…`.
- **⚠️ Auditoria geral (dez/2026) — `docs/18-AUDITORIA-GERAL-DO-SISTEMA.md`:** diagnóstico completo (telas, menus, tabelas, APIs, duplicidades, ALANA real) e plano de simplificação **aguardando aprovação do André**. Enquanto isso, **NÃO criar novas telas/tabelas/APIs** de produto e **NÃO aplicar** o trabalho de agrupamento pausado.
- **Central de Produtos (dez/2026, etapas 1–3 PUBLICADAS — SOB REVISÃO, ver auditoria seção 12; mistura o espelho do Syntech com o cadastro local `produtos`)** — estrutura aprovada pelo André (diagnóstico em `docs/17-CENTRAL-DE-PRODUTOS-DIAGNOSTICO.md`, mockup `prototipo/central-produtos-v1.html`). Uma linha por MODELO (número do código; `modeloCom`). Etapa 1 = lista + Dados gerais + Cores e tamanhos (`web/src/pages/CentralProdutos.tsx`, `src/routes/central.ts`, tabela nova `central_modelo` — galga/especificação do fio/situação; migração 0254); menu Produtos › Central de Produtos. LÊ erp_produtos/produtos/modelo_tamanhos/produto_insumos; não altera nada existente. **Etapa 2 (Ficha de materiais):** aba por TAMANHO; lê/grava `produto_insumos` (mesma tabela da baixa automática; `GET/PUT /api/central/modelo/:m/ficha`); salvar vale para todas as cores do tamanho; avisa quando as cores têm fichas diferentes; copiar ficha entre tamanhos. **Etapa 3 (Programação e produção, pronta p/ aprovação):** por TAMANHO, tabela nova `central_programa` (migração 0255; programa, máquina, galga, tempo, peso, medidas, regulagens, guias, observações, foto no R2 `central/`); peso/tempo de `modelo_tamanhos` só como sugestão (não altera o cadastro); importa da `ficha_programa` (copia, sem alterar); botão imprime a ficha da máquina SEM valores financeiros. **Próximas etapas:** (Programação já feita) (liga `ficha_programa` ao modelo/tamanho), Configurações gerenciais + Custos e preços (SÓ Master/gestor, nunca em API pública/PDF; **metodologia ainda NÃO validada** — 4 perguntas pendentes no doc), por fim esconder telas antigas do menu (sem apagar).

- **Central de Produtos — UM TAMANHO = UM CUSTO (dez/2026):** regras do André: (1) cada tamanho do modelo tem seu próprio custo; cor não importa; (2) **tamanhos, cores, valores (atacado/varejo) e composição do fio vêm SEMPRE do Syntech** (somente leitura) e todo campo/coluna que vem de lá leva o **símbolo de banco de dados** (`<Syn />` / classe `.ds-src` do ds.css; passar `syn` no `Campo`) — usar em qualquer tela nova; (3) custo = fio (peso × preço do fio/kg) + tecelagem (tempo ÷ 60 × valor da hora) + costura + tassel + aviamentos; (4) cada modelo usa UM fio: o tipo vem de `tipos_fio` (já tem `preco` por kg) casando com a composição do Syntech; se não casar o Master escolhe em Dados gerais (`central_modelo.fio_id`, migração 0257); (5) **o Master não preenche o que já está cadastrado:** os itens do custo são ESCOLHIDOS dos cadastros existentes — materiais (etiqueta de composição/bandeira, zíper, embalagem… `materiais.preco`), costura/mão de obra externa (`costura`) e tassel (`tasseis`, valor mais comum do tamanho G/P; cor não importa) — guardando só a escolha e a quantidade em `central_custo_item` (migração 0259); o valor vem sempre do cadastro (mudou lá, muda o custo); (6) o **valor da hora da tecelagem é UM só** (`config.custo_hora_tecelagem`, preenchido uma vez no topo da aba Custos; o tamanho pode ter um valor próprio opcional em `central_custo.valor_hora`, migração 0258). Aba Custos e preços (SÓ admin, tela e API): lista os tamanhos do Syntech; clicar abre a janela do tamanho, onde o Master também preenche peso/tempo (gravados em `modelo_tamanhos`, o cadastro de tamanhos atual) e o preço do fio (`tipos_fio.preco`, vale para todos os modelos com esse fio), com "aplicar a todos os tamanhos". O total só aparece com fio e tecelagem calculados; NENHUM valor é estimado. Cuidado: o preço de material pode estar por rolo/caixa — a quantidade digitada deve estar na MESMA unidade do cadastro. Pendente: impostos/comissão; a ficha de materiais/programação ainda parte das variações LOCAIS — migrar para os tamanhos do Syntech é decisão pendente.
- **Mudar representante do pedido do catálogo (dez/2026):** PCP › Pedidos Catálogo, botão **Mudar representante** (só admin, tela e API; pendente, com erro, enviado ou faturado). Troca `pedidos.vendedor` (e da cópia em Pedidos Syntech), registra em `loja_pedido_rep_troca` (migração 0263). Se já está no Syntech, nada muda lá; se ainda não foi, vai com o GUIA do novo representante (a janela avisa). No portal, o rep não tem botão de cancelar pedido já enviado à Big: cancelar é em Pedidos Catálogo.
- **Fotos quadradas no catálogo novo (dez/2026):** vitrine e tela do produto usam quadro 1:1, o mesmo formato do **Ajustar encaixe**; no computador a foto e a barra Voltar ficam paradas ao rolar. Foto nova só aparece depois de **Publicar galeria**.
- **Login do cliente ≠ login do representante no mesmo navegador (dez/2026):** a área do representante usa cookie próprio (`bt_loja_rep`), guardado `bt_rep_tok` e cabeçalho `X-Loja-Area: rep`; entrar ou sair de um nunca derruba o outro. Rota nova de login do representante deve usar `setCookieRep`.
- **Login da equipe ≠ login do representante (dez/2026, regra do André):** o Catálogo Interno usa cookie próprio (`bt_loja_int`, só em `/catalogo-interno`), cabeçalho `X-Loja-Interno` e guardados do aparelho com prefixo `equipe:`. O servidor recusa sessão do vendedor interno fora da página da equipe. No topo do catálogo aparece o representante logado e, embaixo, o cliente. No endereço `vendas.` não há sistema: tela do sistema aberta lá volta para a área do representante (`web/src/so-representante.ts`). No app de Windows, "Abrir área do representante" ainda abre dentro do programa (abrir no navegador exige nova versão do app).
- **Sair no Catálogo Interno (dez/2026):** a equipe não tem tela de login para voltar (mostrava "Link expirado"). em `site/loja.html`: no painel ao lado o botão chama-se **Trocar usuário** e leva ao login do representante sem fechar nada; em outra aba, Sair fecha a aba ou volta ao sistema (`sairDaEquipe`). O Sair do representante não mudou.
- **Equipe | Representante no painel ao lado (dez/2026):** no topo do painel dá para trocar. Representante abre a área do representante (`/api/integracao/loja?rep=1`) com e-mail e senha dele; o Sair volta ao login para entrar com outro. Logins continuam separados e as duas telas ficam carregadas (não perde o pedido da equipe).
- **Composição na etiqueta (dez/2026):** vem do **Syntech pelo código** do item (`/api/pedidos/etiquetas`, mesma regra da ficha de produção); sem código no Syntech vale o cadastro do modelo. **Nunca supor um fio** (o antigo padrão "100% Poliéster" saiu); a tela avisa "Sem composição".
- **Impressão de etiquetas em três painéis (dez/2026):** `ImpressaoEtiquetas.tsx`: Configurações · Selecionar pedidos (busca, tabela com peças e etiquetas, selecionar todos, PDF; aba **Conferir itens** para desmarcar/mudar quantidade) · Prévia; rodapé com totais, Limpar seleção, **Imprimir teste** (só a primeira linha/fileira; nada é gravado) e Imprimir etiquetas. Só a tela mudou: o desenho impresso (medidas, margens, fontes, barras) é o mesmo. **A lista começa oculta** (regra do André): aparece ao pesquisar ou em Mostrar lista, mais novos primeiro; oculta, mostra só os marcados. O pedido só aparece depois de ir para produção (`/api/pedidos` esconde A conferir, Aceito e excluído).
- **Conversa do WhatsApp no celular (dez/2026):** `ds.css` (bloco CONVERSA NO CELULAR) + `Atendimento.tsx`: cabeçalho baixo com voltar e menu de três pontos, campo até 4 linhas com enviar sempre visível, sem balão do chat interno na central (celular/tablet), aviso pequeno no fluxo (`.ds-aviso-msg`) e nenhum aviso da conversa aberta. ⚠️ `sistema.bigtricot.com.br` é uma casca em iframe hospedada na Hostinger (fora do repositório): teclado e área segura do iPhone dependem dela.
- **Link de catálogo do representante e da equipe (dez/2026):** quem vê todos os clientes (`ve_todos`) também tem link que abre. A **equipe** (Catálogo Interno, `interno`) também compartilha: o link sai **no nome do representante do cliente escolhido**; sem cliente ou sem representante sai só como **Big Tricot** (consulta sem nome de ninguém, preço da região do cliente; link geral = Sul; pedido = loja normal). O vendedor interno nunca vincula cliente nem aprova cadastro por link. No link de **pedidos** também aparece no topo "Catálogo de pedidos · Representante: nome".
- **Editor visual da etiqueta de composição (dez/2026, ETAPA 1, PR em rascunho, NÃO publicado):** botão "Editor de etiquetas de composição" (só admin) em Impressão de etiquetas › Composição. Modelo = documento em mm (elementos texto/logo/símbolos/linha, cada um com x/y/largura/altura/rotação) guardado na tabela `etiqueta_modelo` (migração 0278; rotas `/api/etiquetas/modelos*`, leitura para quem imprime, criar/editar/excluir só admin). O modelo antigo (config `etq_composicao_modelo`) é convertido sozinho no primeiro modelo "Padrão Big Tricot" (`docDoLegado`). Renderizador ÚNICO prévia/editor/impressão: `web/src/etiquetaDoc.ts` (`renderDoc`); implementação própria em DOM/SVG (sem Konva/Fabric); editor carregado sob demanda (`components/EditorEtiquetas.tsx`). Campos automáticos `{composicao} {tamanho} {produto} {ref} {cor} {razao} {cnpj} {marca}`: dado faltando BLOQUEIA a impressão. Etapa 2 (ainda não feita): biblioteca de logos, agrupar/distribuir/multi-seleção, forma, código de barras/QR, miniatura/vínculo a cliente/versões, kits por componente, escolha automática do modelo por pedido.
- **Editor de etiquetas — ETAPA 2 (dez/2026, PR em rascunho, NÃO publicado):** biblioteca de logotipos (`BibliotecaLogos.tsx`; PNG/JPG/SVG, original guardado byte a byte no R2, vínculo ao cliente, busca, recorte de margens, contraste e limiar com prévia 1 bit; migração 0279 + `/api/etiquetas/clientes`); seleção múltipla (Shift, área, Ctrl+A), agrupar (Ctrl+G), distribuir, espelhar, centralizar; elementos forma, código de barras (Code 128) e QR Code (mesmo renderizador `renderDoc`); biblioteca de símbolos + validação NM ISO 3758 só como AVISO (`etiquetaNorma.ts`, cada metade da dobra é conferida sozinha); gerenciador de modelos (`GerenciadorModelos.tsx`: miniatura, busca, renomear, cliente, categoria, versões das 25 últimas gravações com restaurar; modelo padrão não pode ser de cliente). **Escolha automática do modelo** em `ImpressaoEtiquetas.tsx` (`modeloPara`): modelo de outro cliente nunca vale; cliente+categoria > cliente > categoria > padrão; empate = aviso; marca/logo de um cliente em pedido de outro BLOQUEIA a impressão. **Kits:** a etiqueta de composição gera UMA por componente físico lido de `erp_kit_receita`/`erp_produtos` (`GET /api/etiquetas/kit-receita`); kit sem receita não gera etiqueta (nunca por nome). Impressão: resolução (203/300/600), cópias e lotes; vários modelos no mesmo trabalho usam `@page` nomeado.
- **Menu Comercial (dez/2026):** saiu o item "Abrir a loja (catálogo)" (e o atalho Loja), a pedido do André. **Cadastros da Loja fica** (decisão dele).
- **Carrinho do catálogo (dez/2026):** cada linha mostra a descrição DO CADASTRO daquele código (nome no Syntech, campo `desc` do grupo), não "Mantas e Peseiras"; redesenhar o carrinho mantém a rolagem. ⚠️ Testes locais: encerrar o `wrangler dev` inteiro (processos node), não só o `workerd`, senão acumulam e travam o banco local.
- **Devolver pedido ao representante (dez/2026, regra do André):** o PCP (função `loja.conferir` marcada no Acessos; usuário antigo NÃO ganha sozinho) ou o admin, em PCP › Pedidos Catálogo, devolve pedido ainda fora do Syntech com motivo; ele vira rascunho do rep (`loja_pedido_devolucao`, migração 0264; nunca vence, carrinho vazio não apaga, cancelar só marca cancelado, cliente não vê como carrinho), o rep reabre, ajusta e envia (mesmo pedido) e volta marcado como Ajustado. Quem só confere vê: itens, devolver, trazer de volta e Liberar envio. O resto da tela é só admin. Pedido de representante continua esperando o Liberar envio (o André desistiu do envio direto por causa disso). Regra em `src/loja-devolucao.ts`.
- **Central de Pedidos e Produção — ETAPA 1 de 4 (dez/2026, plano aprovado pelo André):** `/pedidos-erp` (`CentralPedidos.tsx`) com abas **Pedidos do catálogo** (`LojaPedidos.tsx`, agora no DS; admin ou `loja.conferir`) e **Conferência e produção** (`PedidosErp`, permissão `pedidos`); `/loja-pedidos` redireciona. O modo de envio e o "excluir todos" foram para Gestão de Catálogos › Configurações. "Aprovar" manual agora se chama **Marcar confirmado**. Nesta etapa o caminho do pedido NÃO muda. Próximas: **2** aprovar manda para produção sem Syntech e envia na bipagem da Expedição (bloquear produção em dobro na volta); **3** prazo de ajuste que começa na aprovação do PCP, com liberação dele, e encerra ao mandar para produção (cronômetro da reserva roda até a Big aprovar; antes de enviar o rep mexe livre); **4** sugestão (sem decidir sozinha) de pedidos para juntar por datas próximas e produtos parecidos (referência/nome), usando o Explodir. Senhas/acessos ficam como estão.
- **Reposição de estoque — uma tela só, permissão por recurso (dez/2026):** `/reposicao` (`ReposicaoUnificada.tsx`) é a MESMA para todos; o que cada pessoa vê/faz vem só das funções marcadas em Acessos (e é conferido no servidor): `reposicao.acompanhar|consultar|minimos|sugestao|nova|lancar_pronto|etiquetas|historico|syntech` + `estoque.criar_reposicao` + `estoque.aprovar_reposicao`. ⚠️ Antes, `estoque.criar_reposicao` NÃO estava na lista `CHAVES_FUNCAO` (`src/permissoes.ts`) e o servidor descartava a marcação ao salvar o usuário — função nova só vale se entrar nessa lista E em `web/src/permissoes.ts`. A migração 0276 deu as funções novas a quem já tinha o acesso pelas regras antigas (ninguém perde nada). Mudança de permissão só aparece na tela no próximo login (o servidor já vale na hora). Não criar tela por perfil.
- **Simulador de celular e tablet (dez/2026):** Gestão › Painéis e vendas (`/simulador-loja-tela`, só admin). Abre `/simulador-loja` (link de uso único) como representante, cliente ou visitante. Regras no servidor em `src/loja-simulador.ts`: cabeçalho `X-Loja-Sim` (nunca usa/grava cookie), guardados com prefixo `sim:`, pedido marcado `idem=sim:…` (ponte nunca envia, sem reserva, sem WhatsApp, "[TESTE]" na Central), cadastro/senha/acesso desligados e pedido real não pode ser alterado. ⚠️ Rota nova que grave algo pela loja já nasce bloqueada no simulador.
- **PRODUÇÃO ANTES DO SYNTECH — etapa 2 (dez/2026, regra do André):** na Central, **Aprovar para produção** cria o pedido em "Conferência e produção" com número próprio `C1001…` (`pedidos.producao_numero`, migração 0265; loja fica `erp_sync_status='producao'`). **Só vai ao Syntech com TODAS as peças bipadas** na Expedição (ou na Separação, se for só estoque): `liberarNaExpedicao` em `src/loja-producao.ts` (vale para pedidos juntados; quantidade diferente → erro, não envia). A volta do Syntech não recria produção. Fila da ponte: venda do catálogo só vai com `erp_liberado=1` (baixa de estoque segue como antes). Aprovar pelo portal (cliente/rep) não libera mais nada. Recusar/excluir na conferência volta o pedido para "Aguardando aprovação". ⚠️ **O Syntech repete números** (base nova): casar registros por número só se criados DEPOIS do pedido do catálogo.
- **Catálogo Interno ao lado (dez/2026):** pedido do André para ler o WhatsApp/CRM montando o pedido. O Catálogo Interno abre num painel à direita (`components/CatalogoLado.tsx`, classes `.ds-lado*`): arrasta a divisória, minimiza, tela inteira, fecha; o menu não troca de tela. Tela menor que 1000px abre inteiro. A janela da conversa do CRM tem o botão **Catálogo ao lado** (quem pode criar pedido). No navegador há também "Outra aba". Não exige versão nova do programa de Windows.
- **Romaneio de costura só no Corte (dez/2026, regra do André):** a costureira só é escolhida quando o pedido é cortado. Saiu a aba "Costureiras" de PCP › Romaneios (a lista de pedidos parecia romaneio já criado); o servidor recusa romaneio de costura sem parte cortada no Corte (ou cores do parcial no Corte). Listas e geração de romaneio ignoram pedido excluído e o original do catálogo/reposição (evita pagar em dobro). O Avulso (fora da produção) continua.
- **Romaneio de tassel no padrão (dez/2026, regra do André):** o tassel usa o MESMO romaneio da costura (janela com prestadora, valor, gerar/registrar, retorno e pagamento em Romaneios); a janela do pedido e o cartão do PCP abrem essa janela (não existe mais o PDF rápido sem registro). Valor por cor no cadastro "Valores Tassel"; cor sem cadastro vale o valor mais comum do tamanho (`src/tassel.ts`). Com uma só prestadora de tassel ela já vem escolhida.
- **Ficha da tecelagem e romaneio de tassel (dez/2026):** a peça com tassel sai com **COM TASSEL** na ficha (regra única `tasseisPorPeca` em `classificar.ts`); capa sozinha sai como **Capa** (só vira Almofada quando junta capa + almofada do mesmo tamanho); com e sem tassel nunca somam. Pedido do catálogo usa o nome do código no Syntech (migração 0266). Vias do tassel por folha: até 10 linhas, 3 numa folha; até 21, duas numa folha e a 3ª na outra; acima disso, uma por folha.
- **Enviar para produção na mesma tela + tassel (dez/2026):** em Pedidos do catálogo, depois de aprovar aparece **Enviar para produção** (abre a `JanelaPedido` da conferência; precisa da permissão `pedidos`). Romaneio de tassel: conta Peseira/Manta (G) e Almofada/Capa (P); vale o cadastro do modelo e, sem ele, nome do código no Syntech com "COM TASSEL" conta 4 por peça (`romaneioTassel` em `classificar.ts`).
- **PDF do pedido na loja (dez/2026):** janela nova não leva o login da loja (no app dava `nao_autorizado`). O portal pede antes um link temporário (`POST /api/loja/pedido-pdf/:id/link`, 10 min, só aquele pedido, linha `tipo='pdf'` em `loja_sessoes`).
- **Carteira do representante e Ficha do cliente (dez/2026, layout APROVADO; diagnóstico em `docs/21-…`):** etapa 1 = histórico faturado do Syntech: a ponte (`rodadaHistoricoVendas`, SÓ LEITURA: PEDIDO status 30 + ITENS_PEDIDO) espelha em `erp_venda`/`erp_venda_item` (`src/carteira-historico.ts`, com a classificação: recorrente, novo, ativo, inativo, sem compras, histórico incompleto; prazos em config `carteira_dias_recente`/`carteira_meses_janela`/`carteira_min_recorrente`). Acompanhar: `GET /api/integracao/historico-vendas-situacao`. Etapa 2 (completar campos de cadastro) precisa de autorização; etapa 3 (tela nova, protótipo `prototipo/carteira-representante-v1.html`) vem depois de conferir os dados reais. A "última compra" antiga do cadastro (planilha) NÃO entra em contas: só prova que já era cliente (não vira "sem compras" nem "novo"). O Syntech começou a ser usado com dados reais agora (02/12/2026), ainda sem faturados: zero é o esperado.
- **Baixa de estoque pelo catálogo (dez/2026):** a baixa passa a ser um pedido feito no catálogo para o cliente interno "AJUSTE DE ESTOQUE" (documento em `config.baixa_cliente_doc`; o cliente precisa existir no catálogo com esse mesmo documento). `src/baixa-cliente.ts`: vai ao Syntech sem título (`reposicao=1` → prazo 9/forma 5 na ponte) e sem representante; aprovado, NÃO vira conferência/produção/separação; a reserva só sai ao faturar ou cancelar; fica fora dos relatórios de venda; continua visível em Pedidos Catálogo. O faturamento e a configuração no Syntech são do André.
- **Minha carteira nova + Ficha em abas (dez/2026):** em `site/loja.html` (classes `ct-*`; ⚠️ `CART` é o carrinho, a carteira usa `CTR`): 6 indicadores clicáveis, busca e filtros, tabela (celular em cartões), ficha com abas Cadastro · Pedidos · Histórico · Acesso e rodapé fixo. Dados: `GET /api/loja/rep-carteira` (agora com `historico` e `codigo_erp`) e `GET /api/loja/rep-cliente-historico` (trava de carteira; faturados do Syntech + pedidos do catálogo, sem duplicar, sem rascunho). Prazos: Gestão de Catálogos › Configurações (`/api/visibilidade/carteira-regras`, só Master). Atende também o pedido antigo da lista de recorrentes.
- **Tela "Baixa de Estoque" retirada (dez/2026):** decisão do André — a baixa será feita de outra maneira (ainda não definida). Saíram o menu e a tela; as rotas do servidor (`/api/integracao/estoque-baixa*`) e a configuração do cliente de ajuste continuam, sem uso. Não havia nenhuma baixa pendente em produção quando saiu.
- **Pedidos direto na lista do PCP (dez/2026, substitui as abas abaixo):** o menu PCP tem os itens "Pedidos Catálogo" (`/loja-pedidos`, só admin) e "Conferência Syntech" (`/pedidos-erp`, permissão `pedidos`); `/central-pedidos` só redireciona.
- **Pedidos unificados (dez/2026, histórico):** menu PCP › Pedidos virou UMA entrada (`/central-pedidos`, `CentralPedidos.tsx`, aba na URL `?t=`, última aba lembrada no navegador) com 3 abas que embutem as telas existentes SEM mudar regra/API: **Pedidos Catálogo** (antes "Da Loja B2B"; nome pedido pelo André; só admin), Conferência Syntech (`pedidos`; é a tela `PedidosErp` com barra fixa e Excluir só admin) e Todos os Pedidos (`todos-pedidos`). Item do menu usa `pages`+`orAdmin`. `.ds-fx` aceita a variável `--ds-fx-sub` (altura da faixa de abas) para a barra de ações continuar fixa. Atalhos antigos (/loja-pedidos, /pedidos-erp, /todos-pedidos) abrem /central-pedidos; rotas antigas continuam existindo.
- **Estoque de fios no visual novo (dez/2026):** `MateriaPrima.tsx` desenha a faixa azul-marinho com as 3 abas dentro; `FioPorCor.tsx` tem indicadores compactos (cadastradas, kg, com e sem estoque), busca, filtros por tipo de fio e situação, tabela única agrupada por fio com cabeçalho fixo e janelas `rj-*`. Só aparência (mesmas APIs e permissões `estoque.entrada`/`estoque.ajuste`); `/fio-por-cor` redireciona para `/materia-prima?t=fios`; extrato mostra data/hora local.
- **Estoque de fios no visual novo (dez/2026):** `MateriaPrima.tsx` desenha a faixa azul-marinho com as 3 abas dentro; `FioPorCor.tsx` tem indicadores compactos (cadastradas, kg, com e sem estoque), busca, filtros por tipo de fio e situação, tabela única agrupada por fio com cabeçalho fixo e janelas `rj-*`. Só aparência (mesmas APIs e permissões `estoque.entrada`/`estoque.ajuste`); `/fio-por-cor` redireciona para `/materia-prima?t=fios`; extrato mostra data/hora local. As abas Entrada/Saída e Materiais e compras seguem no visual antigo.
- **IA e link das lojas parceiras (dez/2026):** `src/vitrine-regras.ts` garante no servidor que o link vai junto quando a IA promete e não manda, quando perguntam onde comprar, ou quando ela só perguntaria o estado (a página já deixa escolher). Nunca para lojista/revenda, cliente confirmado ou quando a IA passa para humano.
- **"Onde comprar" (dez/2026):** `ondecomprar.bigtricot.com.br` é página EXTERNA (fora deste repositório) que lê `/api/parceiros/publico` no endereço workers.dev. A lista de origens do CORS (`src/index.ts`) libera esse endereço SÓ para essa rota pública. Ao mexer em CORS/segurança, conferir essa página (ficou fora do ar por isso desde o aperto de nov/2026).
- **Janela "Agrupar produtos" (dez/2026):** `AgruparJanela.tsx` lista SEMPRE agrupada por NOME DO PRODUTO (regra do André; restritos nunca se misturam com públicos; recolhido, abre no clique/busca), mostra o nome uma vez com as peças, painel de escolhidos e nome sugerido. Mesma API/regra de agrupamento. Símbolo do Syntech agora é componente compartilhado `web/src/ds/Syn.tsx`.
- **Matéria-prima unificada (dez/2026, NÃO publicada):** menu Estoque › Matéria-prima virou UMA entrada (`/materia-prima`, `MateriaPrima.tsx`, aba na URL `?t=`) com 3 abas que embutem as telas existentes SEM mudar regra/API: Estoque de fios (`FioPorCor`, permissão `estoque`), Entrada / Saída (`EstoqueMateriais`, `estoque`) e Materiais e compras (`AbaMateriais` exportada de `Cadastros.tsx`, permissão `cadastros`; categorias e Compras sugeridas ficam dentro dela). Atalhos antigos (/fio-por-cor, /estoque-materiais) abrem /materia-prima; rotas antigas continuam existindo. "Cadastro de Materiais" em PCP › Cadastros e /compras, /ordens-compra NÃO foram mexidos.
- **Entrada de estoque bipando + etiquetas de kit (dez/2026, pedido do André):** em Estoque › Reposição, **Etiquetas de kit** escolhe modelo, cor e quantidade (mesma grade da reposição: kits ?C, capas avulsas e ED) e imprime no rolo térmico; **Lançar estoque pronto** tem o campo **Bipar etiqueta** (cada leitura soma 1). **Cada etiqueta tem número único** (`BT000123`, tabelas `reposicao_etiquetas` e `reposicao_etiqueta_uso`, migração 0271, regra em `src/reposicao-etiquetas.ts`): não soma duas vezes na lista nem dá entrada de novo (a trava é no servidor); ordem cancelada/excluída libera as etiquetas dela; o "Imprimir teste" não vale; cada impressão cria números novos. A aprovação e o Pedido de Compra no Syntech seguem o fluxo que já existia (interruptor R3). Peseira avulsa não está nessa grade.
- **Kit em medidas (dez/2026, regra do André):** na Reposição (grade e etiqueta) a variação do kit aparece em números (peseira/manta + capa, ex.: 70x250 + 55x35), não KING/QUEEN. As etiquetas saem na quantidade digitada; as colunas do rolo começam em 1 (de Impressão de etiquetas só herda o tamanho); com 2 ou 3 colunas a tela avisa quantas posições sobram em branco.
- **Bipagem sem depender do cursor (dez/2026):** na janela Lançar estoque pronto a leitura entra mesmo com o cursor fora do campo Bipar etiqueta (depois de tocar num modelo, quantidade, botão ou busca) e com leitor que termina com Enter, Tab ou nada (só códigos BT + 6 números ou TESTE). Digitar quantidade e buscar modelo continuam normais.
- **Cor nova na Reposição (dez/2026, regra do André: cor lançada no Syntech aparece em todos os lugares):** além das cores do código do kit, a Reposição mostra as cores cadastradas só nas peças: o kit aparece se todas as peças dele têm a cor; a capa avulsa, se a capa tem. Em Criar reposição o código da cor vem das peças. **Vale também no kit do catálogo e no pedido da loja/conferência** (`corNasPecas` em `src/loja-estoque.ts`). Cor que falta numa peça do kit fica esgotada naquela opção (ex.: almofada sem a cor = sem a opção "com enchimento").
- **Reposição unificada (dez/2026, NÃO publicada):** menu Estoque › Reposição virou UMA entrada (`/reposicao`, `ReposicaoUnificada.tsx`) com 4 abas que embutem as telas existentes SEM mudar regra/API: Acompanhar (Reposição novo), Necessidade e mínimos (Estoque & Reposição), Criar reposição, Precisa produzir. Cada aba só aparece para quem já tinha a permissão da tela antiga (`pedidos` ou função `estoque.criar_reposicao`; item do menu usa `orFunc`). Rotas antigas continuam existindo; atalhos antigos (/estoque-reposicao, /criar-reposicao, /precisa-produzir) abrem /reposicao. Cada aba ainda mostra o cabeçalho da tela original (fundir as telas de verdade é etapa futura).
- **Catálogos unificados (dez/2026, NÃO publicado):** as telas antigas "Configurar catálogo (banner, vídeos)" (/config-loja) e "Imagens da loja" (/imagens-loja) saíram do menu Gestão (categoria "Loja e catálogo" removida; rotas antigas continuam existindo). Tudo vive na Gestão de Catálogos: vídeo (link mp4) + texto no modelo › Descrição (mesma gravação `produtoExtraSalvar`), fotos/banners nas abas já existentes, Loja B2B/Reserva na aba Configurações (componente `LojaB2B` reaproveitado). Atalhos salvos com /config-loja ou /imagens-loja passam a abrir /gestao-catalogos (`ATALHO_SUBSTITUIDO` no Layout). Permissão continua só admin.
- **ED só aparece se for publicado (dez/2026, regra do André):** mesmo com foto e estoque, ED só entra no catálogo do cliente/representante quando o Master publica (ou programa) na aba Edição Limitada. A migração 0269 tirou da lista de liberados os ED que tinham entrado em bloco pela 0249 sem decisão dele.
- **Edição Limitada com aba própria (dez/2026, NÃO publicada):** regra do André: o Master decide QUANDO o produto ED entra no catálogo; **ED novo fica escondido** até ele decidir; só códigos ED vindos do Syntech aparecem na aba, e **ED não se mistura com o produto comum** (ED1012 ≠ 1012: saiu da aba Produtos; liberar/aguardar pela ficha do modelo comum não mexe nos ED). Gestão de Catálogos › Edição Limitada (`components/EdicaoLimitadaAba.tsx`; rotas só admin `GET/POST /api/visibilidade/edicao-limitada[/acao]`: publicar, programar DD/MM/AAAA HH:MM horário de Brasília, aguardar, retirar). Visibilidade continua na mesma lista `catalogo_liberado_ref`; decisão/agenda em `catalogo_ed` (migração 0261, que mantém visível o que já aparecia). Regra no servidor em `refsAguardando` (`produto-visibilidade.ts`), então vale para catálogo, preços, estoque e pedido; programados são promovidos na primeira consulta após a hora marcada. desde dez/2026 o aguardando também some do Catálogo Interno.
- **Gestão de Catálogos (dez/2026)** — central única do Master em Comercial › Gestão de Catálogos (substitui "Produtos
  exclusivos"; a rota antiga redireciona). 3 catálogos (Interno · Representante · Cliente; o Cliente tem 2 modos, escolhidos pelo
  rep ao compartilhar) + abas Produtos · Fotos · Categorias e coleções · Banners · Visibilidade · Configurações. **Modelo = número
  no código do Syntech** (1092A / ED1092-A / KC1092-1 → 1092; `modeloDe`), nunca por nome; código com espaço/TAB fica sozinho como
  Pendente. **Regras de visibilidade (servidor, `src/produto-visibilidade.ts` `refsOcultos`):** exclusivo/private label/uso interno
  (tabela `produto_visibilidade`), exclusivo automático do Syntech (Classificação EXCLUSIVO ou grupo ARTELASSE) e **produto novo
  AGUARDANDO configuração** (não está em `catalogo_liberado_ref`; a migração 0249 liberou tudo o que já existia; o Master libera
  pela ficha do modelo). Fotos usam `loja_imagem`, descrição usa `loja_produto_extra`, banners usam `loja_banners` (mesmos dados das
  telas antigas); categorias/coleções (`catalogo_categoria/colecao/modelo`) são só organização (ainda não mudam as seções da loja).
  Planejamento: `docs/16-GESTAO-DE-CATALOGOS.md`; mockups: `prototipo/gestao-catalogos-v5.html`. Código: `web/src/pages/GestaoCatalogos.tsx`,
  `components/ModeloLista|FichaModelo|ModeloCampos|CatalogoConfig`, `src/routes/visibilidade.ts`.
  **Catálogo Interno (equipe monta pedido):** Comercial › Catálogo Interno (ou "Abrir" no cartão Interno). `POST /api/loja/interno-lancar`
  (exige `pedido.criar`) gera link de uso único (3 min) → `GET /catalogo-interno?t=` abre o portal do rep logado como o vendedor
  interno fixo "Equipe Big Tricot" (`representantes.interno=1`, `ve_todos=1`; sessão de 12 h) com o catálogo COMPLETO
  (`gerarCatalogoSite(env, interno=true)` mostra exclusivos, mas não o que está aguardando). Pedido segue o fluxo da loja (vai à Big, aprovação, ponte
  envia ao Syntech). **Comissão:** em `pedidos-para-erp`, se o vendedor é o interno, o GUIA é o `rep_codigo` do CLIENTE. **Exclusivo/
  private label só para cliente autorizado** (`catalogo_restricao_cliente`, tela: ficha do modelo › Visibilidade;
  `bloqueioExclusivoCliente` no `/pedido`, 403). Migração 0250.

- **Portal do representante novo + Compartilhar catálogo + Pedidos recebidos (dez/2026, ainda NÃO publicado)** —
  visual definitivo do portal (`site/loja.html`, azul-marinho/cinza/verde-petróleo, logo Big Tricot) com 8 atalhos e
  indicadores. **Compartilhar catálogo:** o MESMO catálogo em 2 modos por link do rep (`/?r=CODIGO&m=consulta|pedido`;
  código em `representantes.link_codigo`): **consulta** = sem login/sem carrinho, preços da região do rep
  (`/api/loja/consulta-info`, região pelo `ufs` do rep) (só a identificação do representante; **nenhum botão de WhatsApp**, nem da Big nem dele, em qualquer link `?r=`, nos dois modos e nas duas lojas); **pedido** = CNPJ+senha,
  cliente novo/sem rep fica vinculado ao rep do link. **Pedido do CLIENTE agora vai ANTES ao rep responsável**
  (`erp_sync_status='conferencia'`, a ponte NUNCA puxa; fase aguardando/conferindo; só quando o cliente tem rep
  responsável ativo e não é vendedor interno — senão fluxo antigo, direto à Big). O rep confere/edita quantidades e
  condições, cancela ou **confirma** → vira pedido DO REP (`vendedor`=rep, 'pendente', erp_liberado=0, segue a aprovação
  da Big). Código: `src/loja-rep-conferencia.ts` + endpoints `rep-recebidos/rep-recebido/rep-recebido-salvar/rep-recebido-acao`
  em `src/routes/loja.ts`; migração 0245. **Reserva:** mesma estrutura (erp_reserva + janela configurada); se vencer
  durante a conferência, `expirarConferenciasVencidas` (cron 5 min) libera, marca `reserva_perdida_em`, avisa o rep, e ao
  confirmar a disponibilidade é revalidada pela trava atômica existente (nunca prolonga o prazo). Aviso ao rep:
  WhatsApp (Z-API) + portal, sem duplicar (`rep_aviso_em`). **Visibilidade comercial:** tabela local
  `produto_visibilidade` (exclusivo/private_label/interno somem do catálogo, preços, estoque e do pedido — filtro em
  `gerarCatalogoSite`); tabela vazia = sem efeito; AINDA não há tela para cadastrar (só o servidor).

- **Modelo com 1 letra a menos no Syntech (dez/2026):** `resolverModelo` (`classificar.ts`) também reconhece o modelo quando o nome vem sem a última letra (ex.: "DAYTON" em vez de "DAYTONA", só palavras de 5+ letras). Antes a peseira caía num modelo "Tricot" avulso, ia pra Parte 2 e sumia da folha do modelo (pedido C1006).
- **Central de Pedidos e Produção em UMA tela só (dez/2026, pedido do André; tudo vem do catálogo):** a aba "Conferência e produção" deixou de existir. Em `/pedidos-erp` (`CentralPedidos.tsx` → `LojaPedidos.tsx`) dá para marcar vários pedidos (clicar na linha): 1 pedido aprovado = **Enviar para produção** (janela de sempre); 2 ou mais aprovados ("Aprovado · falta enviar") = **Explodir (N pedidos)**, que abre `JanelaProduzirExplodir` (exportada de `PedidosErp.tsx`, prévia + Finalizar). O botão **Estoque Syntech** (consultar/diagnóstico/zerar espelho) está na barra (`JanelaEstoqueSyntech`). A lista antiga de A conferir/Aceitos (Aceitar, Recusar, Excluir) saiu: cancelar/devolver seguem na barra do catálogo. ⚠️ Quem só tem a tela "pedidos" (sem a função `loja.conferir`) enxerga a tela mas o servidor não lista os pedidos do catálogo para ele; dar `loja.conferir` ao PCP.
- **Explosão só nasce no Finalizar (dez/2026, regra do André):** em Pedidos Syntech, "Explodir (N pedidos)" não cria mais a explosão: abre a tela de imprimir com uma PRÉVIA (`POST /api/integracao/aprovar-lote/previa` só reserva o código-pai; PDFs em `/api/pedidos/previa/pdf-*?ids=a,b&pai=NNN`, montados na memória em `previaExplosao`, `pedidos.ts`). Os pedidos continuam em "A conferir" até o **Finalizar** (`aprovar-lote` com `codigo_pai`, usa o mesmo número das folhas; se alguém tomou o número, pega o próximo). Fechar a janela antes não cria nada. Romaneio de tassel da explosão só na tela depois do Finalizar.
- **Liberar só os normais, KT em espera (06/12/2026, pedido do André):** na ficha do modelo › Publicação, quando o modelo está aguardando e tem código KT e código normal, aparece **Liberar só os normais (KT continua aguardando)** (`POST /api/visibilidade/liberar` com `sem_kt`; só Master). O KT segue fora de todos os catálogos até ser liberado com o botão normal. Liberar/voltar a aguardar o modelo inteiro não mudou.
- **Envio parcial por COR E TAMANHO (05/12/2026, regra do André):** na Tecelagem, Enviar parcial lista cada cor com as linhas (peça + tamanho); manda a cor inteira ou só a almofada/peseira etc. (linha inteira). Chave da linha em `src/parcial-linha.ts` (gravada em `producao_envios.rotulo`; envio antigo só com a cor continua valendo); localização é por linha em todos os setores e o romaneio parcial leva só as linhas do Corte. A quantidade da linha vem do pedido, nunca da tela. Detalhe em `docs/14`.
- **Envio parcial POR COR (PUBLICADO em produção em 30/nov/2026 — v3.1700.0)** — regra e detalhes
  em `docs/14-ENVIO-PARCIAL-POR-PECAS.md` (fonte da verdade). Passos 2 e 3 **feitos em 29/nov, só no
  visual experimental**: a Tecelagem manda uma **cor pronta** pra frente e a **Passadoria recebe** a
  remessa, trabalha nela (Passar/Pausar/Enviar) sem mexer no resto do pedido, e tudo **soma numa
  linha só** quando o restante chega. Chave técnica: `producao` = card "mestre" (total, no setor mais
  atrás); `producao_pecas` = peças por setor (só vale com envio registrado — senão é ignorada);
  `producao_envios` = histórico com a **cor**. A cor que chega antes vira uma "fatia" com a parte
  `"<parte>@<setor>"`; ações dela mexem SÓ nela (back em `src/routes/producao.ts`: `acaoNaFatia`,
  `anexarFatias`, `sincronizarFichaAposMover`, `separarFatia`). Na tela: etiqueta azul **PARCIAL** +
  "de N" (`ehParcial`/`dicaParcial` no `Quadro.tsx`; `.tnv-parcial`/`.tnv-pcs-de` no `tecelagem-nova.css`).
  Pedido que não usa parcial fica **idêntico a antes**. **Passo 4a feito em 29/nov**: a fatia agora
  também é processada no **Corte** e na **Costura** (`SETORES_FATIA_ATIVA` += corte/costura/revisao) e
  SEGUE sozinha de passadoria/corte/costura (novo `SETORES_FATIA_AVANCA`); a **Revisão** virou o
  ponto de JUNÇÃO — a fatia é revisada mas só vai à Expedição quando o restante chega e junta numa
  linha só (o pedido nunca sai pela metade). **Romaneio parcial — passo 1 (backend) feito e publicado**:
  o romaneio de costura sai **PARCIAL** quando há cor no Corte (só as cores que estão lá, com o valor
  certo) e **recusa edição manual** da quantidade — "nada na mão" (`src/routes/romaneios.ts` +
  `coresNoSetorDoPedido` em `src/routes/producao.ts`; migração `0241_envio_rotulo.sql` guarda a cor de
  cada envio). **Falta** (próximos passos, ver `docs/15-movimentacao-parcial.md`): mostrar **PARCIAL na
  tela de Romaneios** + **carimbo PARCIAL no PDF**; permitir **vários romaneios/costureiras por OP**
  (dividir por cor, com trava da soma — nunca repartir além do que a produção entregou); e a
  **visão consolidada + expandir** (uma linha por setor, detalhe ao expandir).


- **Usuário Claude IA (operador, 30/nov/2026)** — conta marcada `usuarios.ia=1` (migração 0243), entra só por
  TOKEN (Acessos › Usuário IA › Gerar token; guardado no PC do André em `BIGTRICOT_IA_TOKEN` + `BIGTRICOT_IA_URL`,
  nunca no repositório). A trava é NO SERVIDOR (`src/ia.ts`, antes de toda rota): regra por caminho/método
  (`ia_politicas`: livre / exige aprovação / bloqueado; sem regra = GET livre, escrita bloqueada; DELETE nunca livre),
  aprovação de USO ÚNICO (`ia_aprovacoes`: o André aprova na tela; a IA repete a MESMA chamada com `X-Aprovacao-Id`),
  proteção contra duplicidade (`Idempotency-Key`) e histórico de tudo (`ia_auditoria`). Tela: `web/src/pages/IaAcessos.tsx`;
  rotas admin `/api/ia/*` (só admin humano). **Como operar:** `node scripts/ia.mjs GET|POST|... /api/... ['{json}'] [--aprov ID]`.
  Em teste NÃO mandar nada ao Syntech nem mexer no estoque oficial; `/api/integracao` (Syntech) é sempre "exige aprovação".
  Visual novo de Tecelagem/Passadoria/Corte é OFICIAL (sem modo experimental).

- **Lote em espera no Corte (30/nov/2026)** — quando chega mais peças ao Corte e a remessa que já está lá está
  "cortando" ou "cortada" (aguardando romaneio), a parte nova NÃO se mistura: vira linha separada "A cortar"
  (tabela `producao_espera`, migração 0242; envio marcado `producao_envios.espera=1`; parte `<parte>@corte~e`).
  Ao **finalizar** o corte dela, soma na remessa já cortada (`fundirEspera`). O romaneio parcial só leva as
  cores já cortadas (`coresNoSetorDoPedido`). Só vale para o **Corte** (outros setores seguem somando). Código
  em `src/routes/producao.ts` (`acaoNaEspera`, `anexarFatias`, `sincronizarFichaAposMover`, `enviar-parcial`).

- **Tecelagem — visual NOVO reformulado (tabela única, aprovado pelo André)** —
  `web/src/components/TecelagemNova.tsx` + `web/src/tecelagem-nova.css`. **Só aparência**:
  reaproveita 100% dos dados e das AÇÕES reais (via props do `Quadro`: onAcao fazer/finalizar/enviar,
  onPausar, onRetomar, onPrioridade, onLiberar), NÃO muda regra, cronômetro, histórico, PCP nem
  permissão. Fica **atrás do botão experimental** (`tec_visual_v2`, padrão LIGADO só p/ **admin**;
  botão "Voltar ao atual" chama `alternarVisual` no `Quadro`) — a equipe continua no visual antigo
  (`PainelTecelagem`). Estrutura: faixa + barra de ferramentas (busca, **Aguardando PCP** com
  contador+popover que **Libera** via `onLiberar`, Filtros, Atualizar, Maximizar) + **abas de
  divisão em botões** (Todas/Parte 1/Parte 2/Reposição, contadores; fora de "Todas" oculta a coluna
  Parte/Finura) + **6 indicadores que filtram** (contam conforme a aba) + **TABELA ÚNICA** (sem
  grupos expansíveis): cabeçalho fixo, zebra, divisórias, **colunas redimensionáveis e ordenáveis**,
  faixa lateral de situação, **expandir a linha** p/ ver os produtos (lazy `api.detalheProducao`),
  **Situação em texto colorido+ícone** (Produzindo verde / Liberado azul / Pausado laranja + motivo /
  Tecido verde-petróleo), **coluna Ações padronizada em 2 posições fixas** (secundária branca à
  esquerda, principal verde-petróleo à direita; botões 100×28) + rodapé com totais. **Regra do PCP
  (só visibilidade):** pedido retido **e ainda não iniciado** some da lista e dos contadores; ao
  liberar reaparece; se **já estiver em produção**, fica visível com o sinal "Retido no PCP" (faixa
  vermelha) — não oculta nem interrompe. A **janela interna do pedido** (`JanelaPedido`) é a mesma.
  Protótipo navegável de referência: `prototipo/tecelagem-experimental.html` (standalone, só p/
  avaliação — NÃO é servido nem entra no deploy).
- **Passadoria — MESMO visual NOVO (tabela única, aprovado pelo André)** —
  `web/src/components/PassadoriaNova.tsx` (reaproveita a folha `tecelagem-nova.css` e os componentes
  `tnv-*` da Tecelagem). **Só aparência**, com os **dados e o FLUXO REAIS da Passadoria**:
  **Aguardando → (Passar) → Passando → (Enviar p/ corte) → Corte**. Reaproveita 100% das AÇÕES reais
  (props do `Quadro`: onAcao **fazer**/**enviar**, onPrioridade, onLiberar, onPausar, onRetomar).
  Fica **atrás do botão experimental** próprio (`pass_visual_v2`, chave separada da Tecelagem, padrão
  LIGADO só p/ **admin**; "Voltar ao atual" volta ao `PainelTec`). Estrutura igual à Tecelagem: faixa
  + barra de ferramentas + **abas de divisão** (Todas / Parte 1 / Parte 2 / Kits — **sem Finura**, que
  é da Tecelagem) + **5 indicadores que filtram** (Todos / Aguardando / Passando / Pausados /
  Urgentes) + **TABELA ÚNICA** (colunas reais: Nº/Explosão, Cliente/Reposição, Parte, Peças, Entrega,
  Dias, Prior., Tempo, Situação/Motivo, Ações) + rodapé. Ações: **Passar** (aguardando) · **Pausar** +
  **Enviar p/ corte** (passando) · **Retomar** (pausado); seleção em lote envia Passando ao Corte.
  ⚠️ **DECISÃO do André (28/nov):** o sistema hoje **não conta peça a peça** (recebidas/passadas/
  faltam da Tecelagem) — trabalha por **parte inteira**. Por isso a tela **não** tem as colunas
  Recebidas/Passadas/Faltam do protótipo (seriam número inventado); se um dia criarmos essa contagem
  de verdade (back + Tecelagem mandando parcial), aí essas colunas ganham dado real. Wiring no
  `Quadro.tsx` (branch `cfg.setor === "passadoria"`; `podeVisualNovo`/`visualKey` agora servem os dois
  setores). Protótipo de referência: `prototipo/passadoria-experimental.html` (standalone, NÃO deploy).
- **Motivos de pausa na produção (componente compartilhado — começa na Tecelagem)** — ao clicar em
  **Pausar** abre a janela `web/src/ds/JanelaPausa.tsx` (DS): escolhe o **motivo** (obrigatório),
  observação opcional, e só então o cronômetro para (cancelar/fechar NÃO pausa). A **linha pausada**
  fica laranja, mostra o **motivo** embaixo do nome, o **tempo de pausa correndo** e **Retomar**
  (`web/src/components/TecelagemNova.tsx`). Backend em `src/routes/producao.ts` (pausar exige motivo
  válido p/ o setor + **impede pausa duplicada**; retomar fecha a pausa; finalizar/reiniciar também
  fecham) e `src/routes/pausas.ts` (catálogo de motivos + histórico). Dados em
  **migração 0238→0239**: `pausa_motivos` (catálogo) e `producao_pausas` (histórico: 1 linha por
  pausa — ordem, setor, motivo, observação, quem/quando pausou e retomou, duração; `motivo_nome` é
  retrato, não muda se editarem o cadastro). O cronômetro em curso continua em
  `producao.pausado_em`/`pausa_seg` (não mudou). Tela do **Master** (só admin) em Configurações ›
  **Motivos de pausa** (`web/src/pages/MotivosPausa.tsx`, rota `/config-pausas`): cadastrar/editar,
  ativar/desativar e escolher setores. Relatórios (pausas por motivo, tempo perdido etc.) ficam pra
  depois — o histórico já está estruturado pra isso. Uma ordem pode ter **várias pausas** sem perder
  registros. Endpoints: `GET/POST/PATCH /api/pausas/motivos*`, `GET /api/pausas/historico`,
  `POST /api/producao/:pedido_id/:parte/pausar` (com `{motivo_id, observacao}`) e `.../retomar`.
- **Cabeçalho global novo — padrão de navegação (em etapas)** — `web/src/components/Layout.tsx` + CSS
  em `web/src/styles.css` (bloco "NOVO CABEÇALHO GLOBAL"). **Etapa 1 (feita):** cabeçalho em 2 linhas —
  linha 1 azul-marinho (marca + controles da direita: **sino** push, **TV**, **Ferramentas** ⚙ e
  **perfil**) e linha 2 cinza com os módulos em menus suspensos (texto, sem emoji). **Ferramentas**
  reúne Desfazer/Refazer, Ambiente de demonstração (ex-botão roxo "Testar"), Protetor de tela e
  Bloquear tela (os 2 controles que ficam "off"), Atualizar e Instalar app. **Menu do perfil:**
  identificação + **Alterar senha** (self-service novo, `POST /api/usuarios/trocar-senha`) + Sair;
  Meu perfil/Preferências/Sobre/Personalizar atalhos aparecem como "em breve". **Rodapé de status**
  (24px): conexão (Ponte) à esquerda, **Big Tricot + versão** à direita (a versão saiu do topo).
  Mesmas rotas/permissões/atalhos de teclado. **Etapa 2 (feita):** barra de **atalhos
  personalizados** no centro da linha azul, salvos **no banco** por usuário (`usuario_atalhos`;
  padrão por setor em `setor_atalhos` — migração 0238). Endpoints em `catalogo.ts` (Hono `usuarios`):
  `GET/POST /api/usuarios/atalhos`, `/atalhos/restaurar`, `/atalhos-setor/:setor` e `/atalhos-setor`
  (os de setor só admin). O front resolve a chave (rota) → item do menu e **filtra por permissão**
  (tirar permissão some o atalho). Barra com **excedentes (»)**, botão **+** e **botão direito**
  (adicionar/remover). Janela de personalização (`JanelaAtalhos`): buscar, módulos com checkbox,
  prévia, reordenar (arrastar ou ↑↓), restaurar padrão, esconder a barra, e — pro admin — aba
  **"Padrão do setor"**. ⚠️ **Toda chamada `fetch` crua do Layout precisa do header `authH()`** (o
  wrapper de token do `api.ts` só vale dentro do `api.ts`).
- **Etiquetas de código de barras / impressão térmica** (`src/routes/etiquetas.ts`).
- **Expedição e estoque por bipagem** (ler código de barras pra dar entrada/saída) — `expedicao.ts`.
- **Central de avisos no WhatsApp** (notificações pra equipe/cliente).
- **Chat interno por setor** (`chat.ts`, `setores.ts`).

- **Cor/tamanho zerado SOME do catálogo (05/12/2026, regra do André):** em KT/ED, com o estoque lido, a opção sem saldo naquela cor não aparece (tem no King e não no Queen → só o King) e cor zerada em tudo não aparece. Antes o kit mostrava "estoque esgotado". Em `site/loja.html` (`tamanhosHTML`); link de consulta sem login não lê estoque e continua mostrando tudo. As bolinhas e o filtro de cor da vitrine seguem a mesma regra, e **KT/ED zerado em todas as cores some da vitrine, das categorias e da busca** (`esgotado` em `site/loja-nova.js`); quem abrir o link direto vê só "Produto sem estoque no momento".
- **Busca da loja sem preenchimento automático (05/12/2026):** o navegador jogava o e-mail salvo na busca. O campo `#q` fica somente-leitura quando não está em uso e a loja descarta texto que apareça sem a pessoa estar no campo (`site/loja.html` e `site/loja-nova.js`). Não tirar essa proteção em layout novo.
- **Saída do estoque pela etiqueta (05/12/2026, regra do André):** opção **Exigir etiqueta do estoque** na janela de Separação (só admin; começa DESLIGADA; config `separacao_exige_etiqueta`). Ligada: kit e avulsa KT/ED (pedidos C…) só separam com etiqueta BT do mesmo produto/cor/tamanho (qualquer uma; kit com enchimento aceita a do kit sem enchimento = mesma capa); cada etiqueta sai uma vez; na Expedição peça de kit bipa a etiqueta individual (liberada após separar o kit) e a avulsa a MESMA etiqueta; pedido só de estoque só vai ao Syntech após a Expedição. Etiqueta perdida: **Repor etiqueta perdida** na impressão (não soma; saídas nunca passam das entradas) ou **Imprimir substituta** na peça separada. Regra em `src/estoque-etiqueta.ts` (migração 0273). Pedido que nasce no Syntech vem com kit desmanchado: essas peças seguem como antes. **Correção junto:** kit (QC/KC/MC, com receita) aprovado no catálogo agora vai para a Separação (antes iria à tecelagem) e as peças dele vêm da receita do Syntech.
- **Excluir carrinho (05/12/2026):** botão **Excluir carrinho** no carrinho do cliente e do representante (`excluirCarrinho` em `site/loja.html`): apaga o rascunho e solta a reserva; só limpa a tela se o servidor confirmar. Confirmações usam a janela da loja (`btConfirma`), não `confirm()`.
- **Limpeza de testes (05/12/2026):** Gestão de Catálogos › Configurações › Limpeza de testes (só admin, tela e API `/api/limpeza`): marca pedidos, digita APAGAR e eles saem (cópia em `limpeza_backup`, migração 0272). Libera reserva e etiquetas de reposição (as etiquetas ficam) e tira lote de reposição sem ordem. ⚠️ O Syntech pode reusar números: registro antigo (mesmo excluído) bloqueia o pedido novo, por isso aqui se apaga de verdade. Nada é escrito no Syntech.
- **Estoque do Syntech em grade (dez/2026, pedido do André):** `EstoqueSyntech.tsx` usa a grade da Reposição (`.rp-op.rp-est`): modelos por categoria (Pronta Entrega = KT, Edição Limitada = ED, Outros códigos), cor × peça/medida, com botão **Saldo do Syntech** (padrão, para conferir; coluna mostra código · tamanho) ou **Disponível para vender** (saldo negativo, reservado e produzindo abaixo); nos dois modos aparecem **em pedido** e **em compra** (colunas PEDIDO e PED_COMPRA do Syntech, só leitura). ⚠️ Em apuração (05/12): o SALDO que a ponte lê (`APP_ESTOQUE_DETALHADO`) mostrou 12 onde a tela do Syntech mostra 0 (KT1076-C Jeans) e resumo do modelo. Só leitura. `/api/integracao/estoque?completo=1` traz o nome do cadastro e toda cor × tamanho cadastrado de KT/ED com 0 quando não há saldo (cor nova aparece sozinha).
- **Transporte no visual novo (dez/2026, NÃO publicado):** `web/src/pages/Transporte.tsx` no padrão dos setores (`tnv-*` de `tecelagem-nova.css`): faixa azul-marinho, busca (pedido/cliente/NF), abas compactas com contador (`.tnv-dtabs.cmp`): Aguardando transportadora · Translovato · Braspress · Total Express · BB Turismo · Jadlog · Correios · Patrus Transportes · Transporte Interno · Retirado pelo cliente · Histórico; tabela única (cidade/UF, NF, peças, volumes e peso vindos da expedição/cliente — nada novo) e rodapé de ações fixo (enviar em lote / voltar). Transportadoras continuam fixas em `expedicaoUtil.ts` (`TRANSPORTADORAS`; slug legado `envio-proprio` = Transporte Interno). Histórico = despachados há mais de 15 dias (`GET /api/expedicao?fase=transporte&historico=1`, só leitura; a regra dos 15 dias não mudou). Syntech intocado.
- **"Criar pedido" saiu do menu (dez/2026):** decisão do André — não usam mais; rota `/pedidos/novo` mantida (nada apagado).
- **Todos os Pedidos no menu Produção e no visual novo (dez/2026, NÃO publicado):** `/todos-pedidos` saiu de PCP › Pedidos (que fica com Pedidos Catálogo e Conferência Syntech) e entrou em Produção (mesma permissão `todos-pedidos`). Tela `TodosPedidos.tsx` no padrão dos setores: abas por fase com contadores, filtros de mês/situação/parte/urgentes, tabela única agrupada por mês, rodapé fixo, janela com a linha do tempo. Só leitura; esconde `excluido`.
- **Pedidos Syntech — barra fixa + Excluir (dez/2026, NÃO publicado):** tela `PedidosErp.tsx` com página de altura da janela (`.ds-fx` no ds.css): filtros e cabeçalho da tabela parados, rola só a lista, barra de ações SEMPRE visível (contagem de pedidos/peças + Visualizar/Aceitar/Recusar/Excluir/Produzir-Separação-Explodir; sem seleção ficam desativados). **Excluir** (só admin, tela e API `POST /api/integracao/pendentes/excluir`): exclusão LOCAL — o pedido vira status `excluido` (migração 0256: `excluido_em/excluido_por`) e o registro FICA com o mesmo `numero_erp`, então `/pedido` (idempotente por numero_erp) devolve "duplicado" e a ponte nunca o recria. Nada é alterado no Syntech. Bloqueia se já houver produção, histórico, movimento de estoque, reserva, romaneio ou expedição/faturamento. `/api/pedidos` e `/pendentes` escondem `excluido`. **Pedido `excluido` NUNCA vira produção:** `garantirCards` (producao.ts) e o quadro dos setores ignoram esse status (bug corrigido em dez/2026: os excluídos voltavam sozinhos para a Aprovação Tecelagem; migração 0260 limpa só os cards intocados criados por engano); dashboard, comercial, clientes e assistente também escondem. Ao criar qualquer lista/rotina nova sobre `pedidos`, excluir `status='excluido'`. (O "Recusar" antigo apaga de verdade a linha — por isso pode voltar se o pedido for alterado no Syntech; Excluir não.)

- **Central de Pedidos e Produção reestruturada (dez/2026, aprovada pelo André):** a lista (`LojaPedidos.tsx`) ganhou coluna Código (C…; sem código mostra o identificador original, nunca inventa), 7 indicadores, uma barra de filtros, faixas laterais (amarela aguardando aprovação · azul aguardando início · verde suave iniciada · laranja pausada · vermelha erro · cinza Syntech/cancelado) e pendentes no topo (estado vem de `producao`, via `src/loja-pedido-central.ts`). **Todo pedido abre** (duplo clique, código ou olho) na `JanelaPedidoCentral.tsx` (~95% da tela; abas Resumo · Produtos · Produção · Documentos · Financeiro · Lembretes · Histórico; só consulta) — `GET /api/integracao/loja-pedidos/:id/completo`. As AÇÕES do pedido ficam no rodapé da janela (Documentos · Operações · Ações principais); a barra da lista só tem contagem/total e Explodir. **Histórico** = `pedido_historico` (grava aprovar/liberar/reenviar/cancelar/previsão a partir de agora) + o que já existia (devolução, troca de rep, produção, pausas, envios). **Lembretes** = `pedido_lembretes` (aviso por push no cron de 5 min, uma vez só; nunca bloqueiam nada). **Cancelar** agora NÃO apaga: o pedido fica `cancelado` com quem/quando/motivo (reserva solta; Syntech intocado). **Permissões novas** (`central.*` em Acessos; `src/central-perm.ts`): o que já existia continua valendo, a função nova só ACRESCENTA acesso; Financeiro exige marcação explícita; sem `central.valores` nenhum valor sai do servidor. Financeiro mostra só o confirmado (parcelas, vencimentos, valor faturado e diferença pedido×nota: indisponível). Faltam: foto do produto na aba Produtos. PDFs do pedido do catálogo usam o nome do código no Syntech (`nomeItem` em `pedidos.ts`).
- **Trocar item na Separação (dez/2026, NÃO publicado):** botão **Trocar** por linha em Produção › Separação › janela do pedido › Produtos / Itens (`web/src/components/TrocarItem.tsx`, `src/routes/trocar-item.ts`, migração 0280 `pedido_troca_item` + `peca_codigo_anulado`). Só para pedido do catálogo (C…) ainda NÃO liberado ao Syntech (se já foi, bloqueia: a Big troca dentro do Syntech; o Syntech nunca é tocado). Função `pedido.trocar_item` (Acessos; admin sempre; usuário antigo não ganha sozinho), na tela e na API. Item novo só das opções reais do catálogo; KT/ED sem saldo bloqueia (sob encomenda é ilimitado); não troca estoque por produção nem o contrário; item de produção já andando bloqueia ("resolva com o PCP"). A troca desfaz a bipagem (a etiqueta BT volta ao estoque), anula as etiquetas antigas (número nunca reaproveitado), cria as do item novo, refaz a reserva, atualiza valor/cards e registra em histórico (janela + linha do tempo). Duplo clique protegido por chave. Depois da troca: reimprimir as etiquetas do item novo.

Já no ar recentemente:
- **Pedidos Syntech no Design System** (`web/src/pages/PedidosErp.tsx`): tela reescrita no padrão DS
  — indicadores (A conferir / Aceitos filtram), barra de integração compacta com "Consultar estoque",
  toolbar de filtros (número/cliente, situação, representante, período), tabela em grade (cabeçalho
  escuro, divisórias verticais, zebra, faixa de situação) e barra de ações da seleção (Visualizar,
  Aceitar, Recusar, Produzir, Explodir). Janelas internas: Conferência, Produzir/Explodir (escolha
  junto/separado preservada) e Estoque Syntech (abas Buscar/Diagnóstico de kit/Espelho + Zerar).
  **Janela de confirmação padrão** do ERP: `web/src/ds/dialog.tsx` (`dialog.confirmar/.avisar/.erro/
  .sucesso` + `<DialogHost/>` em `main.tsx`), centralizada e sem desfoque, no lugar de
  `alert()/confirm()`. Só aparência + LEITURA de Cidade/UF e Representante (join `clientes` em
  `/api/integracao/pendentes`) — nenhuma regra/integração/permissão/movimentação mudou. Componentes
  novos no `ds.css` (ver `DESIGN_SYSTEM.md`).
- **Volta do pedido da loja consertada** (`integracao.ts` `/loja-pedidos-status` + `web/src/pages/LojaPedidos.tsx`):
  a ponte lê o status pelo **NÚMERO** (não por data — fim do furo do carimbo de meia-noite); o cliente
  passa a ver "Aprovado"/"Faturado"/"Cancelado" e a tela "Pedidos da Loja" mostra o status real com a
  hora (status oficiais 1/5/10/20/30 — ver 3.5).
- **Venda da loja → "Pedidos Syntech" já na APROVAÇÃO:** quando a Big **aprova** a venda no Syntech
  (status 10), ela **já** aparece em "Pedidos Syntech" pra conferência/separação — não espera mais o
  faturamento. Criada por `garantirConferenciaVenda` (`integracao.ts`), chamada na **porta de entrada
  `/pedido`** (aprovação) e no **`/loja-pedidos-status`** em TODO status aprovado (10/20/30) — este é
  lido **por NÚMERO** pela ponte (`rodadaStatusPedidos`), então **pega até pedido que já estava
  aprovado/separado antes** (não depende da marca `DATA_ALT_REG`). Idempotente (não duplica).
  Roteia pela regra do **código** (3.2): `KT`/`ED` → separação (kit=1); número → tecelagem.
  **NÃO baixa estoque na aprovação** — só quando o PCP aprovar/produzir. Se o pedido for **cancelado**
  no Syntech antes de entrar em produção, o registro de conferência é removido (via
  `/loja-pedidos-status`). As 2 travas antigas que apagavam a venda ao aprovar foram removidas.
- **Menus reorganizados** (`web/src/components/Layout.tsx` + guards de rota em `web/src/main.tsx`):
  - Novo menu **"Comercial"** (equipe): Cadastros da Loja, Abrir a loja, Representantes, Abrir área
    do representante. Liberado por permissão `comercial` **ou** `representantes` (tela Acessos).
  - Menu **"Gestão" trancado só pro admin** — o grupo some pra equipe no menu, e as rotas do Gestão
    são `admin` (nem pela URL a equipe entra). Quem é admin = 👑 na tela **Acessos**.
  - **PCP**: "Criar pedido" no topo; "Pedidos do ERP" → **"Pedidos Syntech"**. **Produção**:
    "Separação Pronta Entrega" em 2º. CRM, Estoque e Configurações: não mexidos.
- **Placar de vendas pra fora** (`src/routes/placar.ts`): `GET /api/placar` **só-de-leitura** (total
  de vendas/pedidos rumo à meta), com **chave própria** (só o hash SHA-256 fica no código). Feito pra
  uma ferramenta externa (ex.: Ryze) ler o placar sem acessar o resto. Nunca dar a chave da ponte.
- **Loja**: botão do cliente "📤 Enviar para a Big"; Enviar/Cancelar **somem** depois que o pedido
  vai pro Syntech ("Enviado para a Big Tricot") — no cliente e no representante.
- **Ponte** lendo os status **10/20/30** e com **auto-atualização** mais confiável.

---

- **📷 QUALIDADE DAS FOTOS — prioridade absoluta do André (dez/2026):** textura, pontos e tranças têm que ficar nítidos. **Nunca** reduzir, recomprimir, filtrar ou alterar por IA a foto enviada: `loja_midia.url` = arquivo original byte a byte (até 60 MB, JPG/PNG/WebP); `media` = cópia da tela do produto (até 1800 px, qualidade 0,92); `mini` = vitrine (até 800 px, 0,9). A loja amplia em tela cheia carregando o original só nessa hora (zoom por roda, dois dedos, botões, arrastar e passar de foto: função `ampliar` em `site/loja.html`; reaproveitar na loja nova). Foto do produto sem corte (`contain`); a grade da vitrine ainda corta em quadrado até a loja nova. Armazenamento no R2 (sem serviço novo; Cloudinary não contratado). Detalhes e medições em `docs/22`. **Descrição do modelo** (ficha) mostra o que o catálogo já exibe (categoria do Syntech e quadros de texto) + o texto a mais; vídeo só em Fotos e vídeos.
- **Liberar pedido (cadeado do PCP) — janela nova (dez/2026):** `ds/JanelaLiberar.tsx`: escolhe o **usuário** que está liberando e digita a senha dele (lista só quem tem `pcp.liberar`; admin liberando como ele mesmo não precisa). Corrigido o "Senha incorreta" depois de redefinir senha: a rota comparava texto puro em vez do hash. 5 erros bloqueiam aquele usuário na janela por 15 min.
- **Encaixar foto no quadrado (dez/2026, pedido do André):** em Fotos e vídeos, cada foto pode ser ampliada e arrastada para preencher o quadrado (`EncaixeFoto.tsx`). Recorta só as cópias `media`/`mini` a partir do original (que não muda); o ajuste fica em `loja_midia.enq` (migração 0270) e dá para desfazer ("Mostrar foto inteira"). O zoom em tela cheia continua mostrando a foto inteira.
- **Galeria do produto (dez/2026, etapa 1 do catálogo novo):** Gestão de Catálogos › **Fotos e vídeos** (e a mesma seção na ficha do modelo; `GaleriaModelo.tsx`): várias fotos e vídeos por produto, gerais ou ligados a uma cor, ordem, principal, ocultar, substituir, excluir e prévia; nada muda antes de **Publicar galeria**; **Voltar ao automático** apaga a galeria. Tabela `loja_midia` (migração 0268), regra em `src/loja-midia.ts`; até 30 fotos e 3 vídeos MP4 de 60 MB; a foto ORIGINAL é guardada e o computador cria as cópias de exibição (regra de qualidade no item abaixo). Produto sem galeria fica como antes; as bolinhas de cor continuam em `loja_imagem`. **A loja atual só usa a capa e o primeiro vídeo geral**; fotos por cor só aparecem ao cliente quando a nova tela de produto existir. Rotas de fotos, vídeos, banners e textos do catálogo agora são só do Master (antes aceitavam a tela "pedidos").
- **Produtos por categoria (dez/2026):** na aba Produtos da Gestão de Catálogos há uma faixa de categorias (as mesmas da loja, vindas de `loja-imagens`, + as criadas no painel + Sem categoria). Um modelo com anúncio em duas categorias (peças e kit) aparece nas duas. Só filtro de tela.
- **Aguardando não aparece em catálogo NENHUM (regra do André, dez/2026):** nem no Interno/Equipe nem para representante com `ve_exclusivos` (que continuam vendo exclusivos); o pedido interno com item aguardando é recusado. Só as telas do Master (fotos, vídeos, textos) usam o catálogo completo (`gerarDocSite(env, true, true)`).
- **Modelo aguardando em parte (dez/2026):** a espera é por CÓDIGO; se só parte do modelo aguarda, o resto aparece na loja. A lista mostra **Aparece em parte** e a ficha lista os códigos, com **Esconder o modelo inteiro**.
- **Kit na ficha do modelo (dez/2026):** na loja o kit é um anúncio à parte (cores e fotos próprias), mas no painel entra no modelo das peças (`loja-imagens` informa `modelo` pelos códigos das linhas; kit ED continua separado). Em Fotos e vídeos, escolhe-se de qual anúncio são as fotos.
- **Página inicial e categorias do catálogo novo (dez/2026, etapa 2, só painel):** Gestão de Catálogos › **Página inicial** (ligar, ordenar seções; escolher Lançamentos e Destaques) e Categorias e coleções › **Páginas das categorias** (ordem, visibilidade, banner de computador e de celular, textos, destino, ordem dos produtos; categorias do Syntech automáticas + criadas no painel). Tudo num registro só (`config.loja_vitrine`, regra em `src/loja-vitrine.ts`, `GET/PUT /api/visibilidade/vitrine`, só Master); só oferece produtos públicos. **A loja atual não lê isso.** A aba Banners (que vale na loja atual) ganhou imagem de celular e "Ao tocar no banner" (produto, categoria ou endereço; categoria só na loja nova).
- **Catálogo novo ESCONDIDO no ar (dez/2026):** endereço de teste `https://rolagem-de-fase.andre-sellmac.workers.dev/loja-nova` (cabeçalho, página inicial, categorias, busca/filtros e tela de produto novos; mesmos produtos, preços, estoque, carrinho e login da loja). Código em `site/loja-nova.js` e `site/loja-nova.css`, colados na loja pelo gerador; a loja atual não muda. A casca `pedidos.bigtricot.com.br` (cPanel, pasta `/home/bigtrico/pedidos.bigtricot.com.br`, `index.html`; anterior guardado em `index-antigo.html`) passou a **repassar `?...` e `#...`** para a loja (dez/2026); a loja nova escondida também abre em `https://pedidos.bigtricot.com.br/?novo=1` (pedidos feitos ali são reais). O link copiado de produto/categoria sai com `pedidos.bigtricot.com.br` + `r`/`m`/`novo=1` (`linkPublico` em `site/loja-nova.js`; tirar o `novo=1` no lançamento).
- **Visual novo em TODOS os catálogos (regra do André, dez/2026):** a loja do cliente passou a usar o catálogo novo por padrão (`?novo=0` volta ao antigo, só emergência). O que mudar em um catálogo vale em todos. No portal, o botão de compartilhar produto/categoria pergunta "Só consulta" ou "Para fazer pedido" e usa os links do representante (`/api/loja/rep-compartilhar`; na Equipe, o do representante do cliente escolhido, senão Big Tricot).
- **Visual novo no representante e no Catálogo Interno (dez/2026, pedido do André):** ligado por padrão na área do representante e na Equipe (`PORTAL` em `site/loja-nova.js`; `?novo=0` desliga); mesmas regras de carrinho, pedido e login. A loja do cliente continua no visual atual até o lançamento; o compartilhar de produto e categoria do portal usa os links do representante.
- **Cores do catálogo (dez/2026, pedido do André):** saíram bege e terracota; agora azul-marinho, branco e cinza-claro. Todas as cores vêm das variáveis `--t-*` no começo de `site/loja.html` (**para mudar cor, mude só lá**; não escrever cor solta). Vermelho só em erro/alerta; fotos e amostras de fio sem filtro; vitrine sem fundo desfocado e sem degradê. A área do representante mantém o verde-petróleo nas ações.
- **Reformulação do catálogo digital (dez/2026, visual APROVADO, em etapas):** diagnóstico, plano, limites de fotos e decisão pendente sobre categorias em `docs/22-REFORMULACAO-CATALOGO.md`; propostas em `prototipo/catalogo-novo-*`. Regra nova do André para a implementação: em link compartilhado por representante **não aparece botão de WhatsApp** em nenhuma tela (nem o dele).

---

## 7. Como manter este manual em dia

- Ao concluir algo importante (nova regra de negócio, mudança de fluxo, nova frente de trabalho),
  **atualize este `CLAUDE.md`** na mesma leva — de preferência no mesmo PR da mudança.
- Mantenha curto e verdadeiro: se o código e o manual divergirem, **o código manda** — corrija o
  manual.
- A seção 6 ("Estado atual") é a que mais envelhece: revise-a sempre.

---

## 8. Para ler mais fundo (documentação do projeto)

- `README.md` — stack, instalação, deploy.
- `docs/00-VISAO-GERAL.md` — negócio, as 9 fases, tipos de pedido.
- `docs/01-ARQUITETURA.md`, `docs/02-BANCO-DE-DADOS.md`, `docs/03-FLUXOS-OPERACIONAIS.md`,
  `docs/04-MODULOS.md`, `docs/05-RELACIONAMENTOS.md`, `docs/06-PERMISSOES.md`.
- `FLUXO-PEDIDO-ERP.md` — o ciclo pedido → Syntech → conferência, em detalhe.
- `DEPLOY.md`, `STAGING.md` — publicação e ambiente de testes.
