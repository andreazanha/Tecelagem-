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
- **Cliente em qualquer tela/PDF (regra do André, 17/12/2026):** **RAZÃO SOCIAL em destaque**, depois a **Fantasia** (menor) e o **CNPJ** (redes têm razões diferentes com a mesma fantasia). Telas: componente `web/src/components/ClienteNome.tsx`; PDFs: `identCliente`/`identCompacto` em `src/pdf.ts`.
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

## 0-A. 🔐 TELA ÚNICA E PERMISSÕES — OBRIGATÓRIO em TODO o sistema (regra do André, 10/12/2026)

- **Uma função = uma tela.** Administrador e funcionários usam a mesma rota, o mesmo componente, a mesma fonte de dados e as mesmas regras. **Nunca** criar versão paralela de tela.
- **Permissão só decide o que a pessoa acessa e pode fazer** (esconde botão/aba e o servidor recusa a ação). Nunca muda a estrutura da tela.
- **Proibido** condição por nome, login ou ID de funcionário, e liberação feita à mão em migração para uma pessoa. Tudo se define em **Gestão › Usuários e acessos**.
- **Cada permissão funciona sozinha** (ex.: "dar entrada no estoque" não pode depender de outra marcada) e autorizações diferentes ficam separadas (dar entrada ≠ ligar/desligar o Syntech).
- **Controle central:** `web/src/permissoes.ts` + `web/src/auth.ts` (tela) e `src/permissoes.ts` (servidor). Função nova entra nas duas listas, senão o servidor descarta a marcação.
- **Acesso sempre atual:** `web/src/acesso-atual.ts` renova sozinho (`/api/acesso/eu`). Não guardar permissão em outro lugar.
- **Endereço antigo redireciona** para a tela única; não monta a parte solta.
- **Validado = operação completa testada** (do clique ao registro gravado). Compilar não vale como validação.
- **Prioridade (10/12/2026):** estabilidade. Consertar o que existe antes de criar funcionalidade nova, sem mudar a identidade visual, sem perder dados e sem mexer em pedido em andamento.
- **Antes de publicar:** `git fetch`, ramo a partir da versão atual, `node scripts/teste-tela-unica.mjs` (também roda no deploy e trava a publicação) e, em tela com permissão, conferir com **administrador × perfil comum**, lado a lado. Tela nova com permissão entra nesse teste.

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
- **🔒 PCP (regra do André):** toda reposição **para produzir** nasce **retida no PCP** e só anda na Tecelagem depois
  de liberada (tela e servidor). A única dispensa é a pronta entrega que está no **Estoque** (`src/trava-pcp.ts`).
  "Lançar estoque pronto" não passa pelo PCP. Teste: `scripts/teste-reposicao-trava.mjs`.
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

### 3.2b Nome e medida de produto (regra única, `src/nomes-produto.ts`)
- Sempre **tipo + medida** (KIT KING / 70×250 + 2 capas 50×50; PESEIRA AVULSA 70×220). Nenhuma tela monta nome ou medida por conta própria.
- Nunca classificar manta/peseira pela largura em código novo; nunca mostrar código de tamanho (9EP) no lugar da medida.
- Entrada de estoque e reposição: toda cor cadastrada aparece, mesmo com saldo zero (disponibilidade vale só no catálogo).
- O que falta no cadastro do Syntech não se inventa: ver `docs/24-AUDITORIA-CADASTRO-PRODUTOS.md`.
- **COR DE KIT (regra do André, 10/12/2026, `src/cores-kit.ts`):** o código pai só identifica e agrupa; não precisa ter as cores. O kit existe na cor quando **todas as peças** a têm cadastrada (por código da cor); almofada = capa + enchimento e **herda a cor da capa** (confirmado pelo André): pela composição ou, sem composição, pela capa de mesma referência (1077A → 1077C). O enchimento não tem cor. Cor de cadastro não é saldo de estoque. Catálogo: cada linha do anúncio marca em `sem_cores` as cores que a referência não tem. Catálogo, reposição, estoque, pedidos e troca de item usam essa função; não ler `erp_produtos.cores` do kit direto. Pedidos já gravados não mudam. Não alterar cadastro do Syntech por causa disso.

### 3.2.1 Reposição e Syntech: nunca duplicar, nunca apagar vínculo
- Todo pedido gravado no Syntech (compra ou venda) leva uma marca única na observação e a ponte **procura antes de gravar**. Falha de comunicação nunca gera um segundo pedido.
- Apagar ordem de reposição passa por `src/reposicao-seguranca.ts`: com Pedido de Compra ou estoque movimentado exige confirmação, motivo e master. Rota nova que apague pedido usa essa função.
- Testes: `scripts/teste-reposicao-duplicidade.mjs` e `scripts/teste-syntech-ponte.mjs`.

### 3.2.2 Movimentação de estoque: uma operação nunca movimenta duas vezes
- Toda rota que mexe em saldo grava a **chave da operação no mesmo lote** da movimentação (`src/mov-seguro.ts`, tabela
  `chaves_operacao`) e atualiza o saldo de forma **relativa** (`saldo = saldo + ?`). Na tela, use `movimentar()` de `web/src/api.ts`.
- Movimentação igual em menos de 2 minutos pede confirmação; movimentações diferentes do mesmo produto passam normalmente.
- A proteção fica no **servidor e no banco**, nunca só na tela. Rota nova de estoque entra em `scripts/teste-estoque-movimentos.mjs`.

- **🚫 FORA DE LINHA (regra do André):** continua à venda **enquanto houver estoque** (respeitando quem pode ver) e **sai dos catálogos quando zera**.
  **Não produz sob encomenda nem repõe** sem autorização de produção especial (`travaForaDeLinha`). Cadastro, fotos, códigos e pedidos antigos ficam.
  **Não** é Edição Limitada: são classificações diferentes.
- **🔒 RESERVA DE ESTOQUE (11/12/2026):** vale para **todo item vendido pelo saldo** (KT, ED, PE, peças de kit e fora de linha, este por
  `pedido_itens.de_estoque`), sempre em `erp_reserva` (nunca um segundo controle). Segura em carrinho salvo (`rascunho`, com validade),
  aguardando o representante (`conferencia`, com validade), `pendente`, `enviado`, aprovado/separado e `producao`. **Aprovar no Syntech NÃO solta**
  (o Syntech só baixa no faturamento). Cancelado solta na hora; **faturado** solta depois que o estoque é lido de novo (`erp_reserva.liberar_apos`,
  no máximo 24h). Pedido digitado **direto no Syntech** não cria reserva aqui. Testes: `scripts/teste-reserva-estoque.mjs` e
  `scripts/teste-reserva-fora-de-linha.mjs`.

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

### 3.6 Envio parcial = LOTE COMPLETO (regra do André, 10/12/2026)
- Entre setores, o envio parcial é **só por lote inteiro** (modelo/referência + peça + tamanho + cor, dentro do pedido e da parte).
  **Nunca** crie campo para digitar quantidade de envio nem aceite fração: a quantidade vem do pedido e **o servidor confere**.
- Tela: caixas de seleção, linha clicável, Selecionar todos, Limpar seleção, resumo "vão / ficam". Costura: cada lote vai inteiro
  para **uma** costureira e o romaneio não se edita à mão. Bipagem, defeito e perda são outra coisa.
- Detalhes e travas: [`docs/24-ENVIO-POR-LOTE-COMPLETO.md`](docs/24-ENVIO-POR-LOTE-COMPLETO.md).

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

### 4.0.1 ⚠️ TODO AJUSTE EM DADO REAL FICA NO HISTÓRICO DO PEDIDO (regra do André, 15/12/2026)
- Quando o André (ou outro administrador) **pedir pra você mexer num pedido/romaneio/valor real** (corrigir valor, ajustar item, mover etapa, regravar dado), **grave uma linha em `pedido_historico`** do pedido: tipo `ajuste_desenvolvimento`, descrição do que mudou, `antes`/`depois`, e `usuario` = **o administrador que pediu**, dizendo que foi feito pelo desenvolvimento a pedido dele. **Nada pode passar batido.**
- Se o ajuste for por migração/script, a própria migração/script insere essa linha. Pelas telas do sistema, o registro já é automático.
- A aba "Histórico" do pedido (Central de Pedidos, `src/pedido-historico.ts`) junta tudo: venda, aprovação, etiquetas, PDFs abertos, separação, conferência, setores, pausas, romaneios, pagamento, reposição e ajustes.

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
node scripts/dev-teste.mjs          # TESTE ISOLADO desta pasta (porta e banco próprios; use este, nunca a porta de outra sessão)
```
> Obs.: este ambiente de nuvem **não tem rota de rede pra abrir as lojas** (`pedidos.`/`vendas.`),
> então não dá pra abrir o site publicado por aqui — confira pelo **arquivo gerado** e pelo **deploy
> verde**.

---

## 6. Estado atual das frentes de trabalho

> **Está em [`docs/ESTADO-ATUAL.md`](docs/ESTADO-ATUAL.md)** (as regras de negócio de cada frente: catálogo, loja, Central de Produtos, etiquetas, bipagem, envio parcial etc.). **Não leia o arquivo inteiro:** use `grep -n "tema" docs/ESTADO-ATUAL.md` e leia só a frente que você vai mexer. Registre lá o que concluir.
> **Mapa técnico (onde está cada rota/tela/componente):** [`docs/MAPA-TECNICO.md`](docs/MAPA-TECNICO.md), gerado por `node scripts/gerar-mapa.mjs` (rode ao criar rota/tela nova).

- **Login por equipamento** (12/2026): senha numérica, modos individual/compartilhado/terminal, painel do Master — ver [`docs/LOGIN-EQUIPAMENTOS.md`](docs/LOGIN-EQUIPAMENTOS.md).

### 6.1 MÉTODO DE TRABALHO proporcional (regra do André, 09/12/2026 — obrigatório)
- **Simples** (botão, coluna, texto, posição, cor): ache o arquivo direto (MAPA-TECNICO + `grep`), edite, rode só o `tsc` do lado mexido, mostre. **Sem auditoria geral, sem subagente, sem ler arquivo fora do assunto.**
- **Intermediária:** liste os arquivos envolvidos, confira só as dependências relevantes, implemente, teste só os setores afetados.
- **Crítica** (banco, estoque, movimentação, integração Syntech, bipagem, dados reais): analise impacto, proteja os dados, faça em cópia segura, teste completo.
- **Subagentes:** só com benefício claro (trabalho independente e longo). Nunca dois sobre os mesmos arquivos. Acompanhe: se não houver progresso real, pare.
- **Worktrees:** apague a do PR já publicado; nunca trabalhe em cópia desatualizada (`git fetch` antes).
- **Ferramenta de comando:** barras invertidas (`\s`, `\d`) somem em comando de shell/heredoc — para editar código com regex use a ferramenta Edit/Write (ou `String.fromCharCode(92)`), e confira o diff.
- **Pasta de trabalho pronta (dependências já instaladas):** use uma pasta/worktree com `npm ci` feito UMA vez (raiz e `web/`); não reinstale a cada pedido. Antes de começar: `git fetch origin` e parta de `origin/claude/rolagem-fase-architecture-s47d3e` (já houve cópia 136 commits atrasada). Verificação rápida da tela: `cd web && npm run check` (1ª vez ~68 s, depois ~12 s). Servidor: `npx tsc --noEmit` (~26 s).
- **Consulta SQL nova:** texto entre aspas ('peca'), nunca solto; teste a rota depois de publicar.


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
