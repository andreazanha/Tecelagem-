# Design System — Big Tricot ERP

> **Padrão visual ÚNICO e OBRIGATÓRIO de todo o ERP.** Aprovado pelo André.
> Antes de criar ou mexer em QUALQUER tela, leia este arquivo e use a folha
> central. Não invente visual novo por funcionalidade.

**Folha central:** `web/src/ds/ds.css` — importada uma vez em `web/src/main.tsx`.
Tokens (cores, fonte, cantos) ficam em `:root` com prefixo `--ds-*`; os
componentes compartilhados são classes com prefixo `.ds-*`.

## Objetivo

ERP industrial **moderno, profissional, compacto e organizado**, com
identidade própria e **consistente em todo o sistema**. Nada de cara de site
genérico ou "feito por IA".

## Regras (USAR)

- **Cabeçalho de seção** em **azul-marinho** (`--ds-navy`), título branco,
  contadores discretos à direita → `.ds-sec-h`.
- **Cabeçalho de tabela** em **cinza** (`--ds-colh`), divisões bem definidas →
  `.ds-colh`. Grupos em cinza um pouco mais escuro → `.ds-grph`.
- **Linhas alternadas** (branco / `--ds-zebra`) com **separador visível** e
  **faixa lateral** de situação → `.ds-row` + `.ds-alt` + `.ds-run/paus/urg/late`.
- **Botões compactos**, mesma altura, **cantos discretos** (`--ds-radius-sm`,
  7px) → `.ds-btn` (`.ds-pri` verde-petróleo = ação principal; `.ds-sec`,
  `.ds-out`, `.ds-ghost`, `.ds-danger`). Versão `.ds-sm` dentro de tabelas.
- **Verde-petróleo** (`--ds-teal`) **só na ação principal**.
- **Cores de alerta** (laranja/vermelho/âmbar) **só quando significam algo**
  (pausado / atrasado / urgente). O resto é neutro.
- **Janela interna** (MDI) com **barra de título azul-marinho + abas + conteúdo
  + rodapé de ações** → `.ds-win`, `.ds-win-t`, `.ds-win-tabs`, `.ds-win-body`,
  `.ds-win-foot`. Não escurece a tela toda.
- **Menu só no topo** (nunca lateral). **Uma rolagem principal** sempre que der.
- **Tipografia:** fonte **Inter**, pesos definidos, números tabulares (`.ds-num`).
- **Aproveitar o espaço** (compacto, sem buracos).

## Regras (NÃO USAR)

- Gradientes · sombras decorativas · emojis na interface.
- Cards gigantes · espaçamento exagerado.
- Botões em **cápsula** (pill) · cabeçalho em forma de **banner**.
- **Menu lateral**.
- Cara de rede social / site comercial.
- **Componente visual criado isolado** para uma funcionalidade — se precisar de
  um componente novo, ele entra **aqui, na folha central**.

## Componentes compartilhados (classes da folha central)

| Para... | Use |
|---|---|
| Botão | `.ds-btn` + `.ds-pri / .ds-sec / .ds-out / .ds-ghost / .ds-danger` (+ `.ds-sm`) |
| Cabeçalho de seção (azul-marinho) | `.ds-sec-box` + `.ds-sec-h` (`.ds-dot`, `.ds-name`, `.ds-sep`, `.ds-fin`, `.ds-count`). **Não use `.ds-sec`** (é o botão secundário). |
| Tabela | `.ds-table` + `.ds-colh` + `.ds-grph` + `.ds-row` (`.ds-alt`, faixas `.ds-run/paus/urg/late`) |
| Indicador (KPI) | `.ds-kpis` + `.ds-kpi` (`.ds-ic` + `.ds-ic-blue/green/orange/teal/red`, `.ds-kl`, `.ds-kn`, `.ds-on`) |
| Filtro | `.ds-filter` (`.ds-ft`, `.ds-clr`) |
| Situação de produção | `.ds-badge` + `.ds-prod/paus/lib/tec/lock`; explosão: `.ds-chip-expl` |
| Aviso antes de confirmar; fora de linha | `.ds-alerta`; `.ds-badge.ds-fora` |
| Formulário | `.ds-field` (label + input/select/textarea); busca: `.ds-search` |
| Janela interna | `.ds-win` + `.ds-win-t` (`.ds-tt`, `.ds-mw`, `.ds-wc`, `.ds-cl`) + `.ds-win-tabs` (`.ds-tab`, `.ds-on`) + `.ds-win-body` + `.ds-win-foot` |
| Título / rótulo | `.ds-title`, `.ds-h`, `.ds-label`, `.ds-muted`, `.ds-num` |
| Cabeçalho de página | `.ds-pagehd` + `.ds-crumb` (migalha) + `.ds-title` |
| Barra de integração (status compacto) | `.ds-syncbar` (`.ds-sdot`, `.ds-sk`, `.ds-sp`) |
| Toolbar de filtros/pesquisa | `.ds-toolbar` (`.ds-grow`, `.ds-sp`) com `.ds-field`/`.ds-search` dentro |
| Grade de tabela de dados (divisórias verticais) | `.ds-table` + `.ds-colh`/`.ds-row` + `.ds-dt-row` (`.ds-h`/`.ds-b`, `.ds-c`/`.ds-r`, `.ds-sel`, `.ds-dt-cli` com `.ds-cn`/`.ds-cs`). A tela define `gridTemplateColumns`. |
| Barra de ações da seleção | `.ds-actbar` (`.ds-ai`, `.ds-sp`) |
| Formulário desktop | `.ds-fgrid` (`.ds-c2`/`.ds-c3`/`.ds-c4`) + `.ds-seclab` (cabeçalho de seção) + `.ds-field` + `.ds-ro` (campo bloqueado) + `.ds-req` (obrigatório) + `.ds-vmsg` (validação) |
| Cartão de opção (radio) | `.ds-radiocard` (`.ds-on`, `.ds-rdot`, `.ds-rtx`/`.ds-rt`/`.ds-rd`) |
| Faixa-resumo (números de contexto) | `.ds-summary` (`.ds-sv`, `.ds-sl`) |
| Tabela interna (dentro de janela) | `.ds-itab` (`.ds-r`/`.ds-c`, `.ds-ref`, `.ds-tag`, `.ds-zero`) |
| Toggle (ligar/desligar opção) | `.ds-toggle` (`.ds-on`, `.ds-sw`) |
| Confirmação / aviso / erro | **`dialog`** de `web/src/ds/dialog.tsx` → `.ds-dlg-bg` + `.ds-dlg` (centralizada, fundo escurecido sem desfoque). Monte `<DialogHost/>` uma vez. |

**Ícones:** SVG simples (estilo Lucide), nunca emoji na interface nova.

**Confirmações/avisos:** use SEMPRE `dialog.confirmar/.avisar/.erro/.sucesso` (janela padrão
centralizada). **Nunca** `alert()`, `confirm()` ou `prompt()` do navegador, nem alerta no topo da tela.

**Seleção de lotes em tabela:** `.ds-rt` com coluna `.ck` (caixa de seleção), linha `.ds-click` e marcada `.ds-sel`;
botões da seção em `.ds-rsec-acoes`; resumo fixo acima do rodapé em `.ds-resumo`.

## Como trabalhar (obrigatório)

1. **Reutilize** os componentes/classes acima. Não copie estilo de uma tela
   pra outra à mão.
2. Precisa de algo que **não existe**? Crie no **ds.css** (e documente aqui).
   Nunca crie um componente visual solto numa tela.
3. **Tecelagem** é a referência viva (já consome o DS). Consulte-a.
4. As cores vêm **sempre** dos tokens `--ds-*`. Não escreva `#` de cor na tela.

## Implantação (gradual)

Não é um "troca-tudo de uma vez". A base (ds.css) já está no ar e **não muda
nada sozinha**. As telas migram **uma de cada vez**, cada uma mostrada e
aprovada antes de publicar. Ordem combinada com o André: **Tecelagem** (quadro,
janela de visualização do pedido, envio parcial, recebimento de remessas na
Passadoria) primeiro; os demais módulos **só com autorização dele**.

## Regras OBRIGATÓRIAS de alinhamento, responsividade e validação

> Valem para **toda tela reformulada** e **toda funcionalidade nova**. Não basta o
> código funcionar — a interface precisa estar **visualmente correta**.

### Alinhamento e responsividade
- Botões de uma **mesma barra de ações**: **mesma altura** e **alinhados** (use `.ds-btn`
  com o mesmo tamanho — ou todos `.ds-sm`, ou todos normais; nunca misture alturas na mesma
  barra). Padronize ícone, espaçamento interno, fonte e borda.
- **Alinhamento vem do COMPONENTE, não de gambiarra:** o alinhamento sai dos **containers e
  alturas padronizados** do `ds.css` (`.ds-toolbar`, `.ds-win-foot`, `.ds-actbar`, `.ds-field`,
  `.ds-btn`), **nunca** de `margin`/`height` improvisado numa tela pra "disfarçar" desalinhamento.
  Numa toolbar, **campos e botões têm a MESMA altura** (o `.ds-toolbar` já padroniza 38px e
  alinha pela base). Se um alinhamento não sai do componente, **conserte o componente no `ds.css`**
  (e confira que não quebra as telas já aprovadas) — não remende na tela.
- **Botão de verdade:** ação é **botão** com borda/altura do DS (`.ds-btn`), nunca texto solto.
  `.ds-ghost` só para ação terciária (ex.: "Limpar"), mantendo a mesma altura da barra.
- Nenhum botão **cortado, sobreposto ou desalinhado** em resoluções diferentes.
- **Responsivo** em computador, notebook e tablet.
- **Sem rolagem horizontal** da página inteira.
- Cabeçalho e rodapé das **janelas internas ficam visíveis** quando o conteúdo rola
  (`.ds-win` já faz: título/abas/rodapé fixos, só o `.ds-win-body` rola).

### Janelas internas
- **Centralizadas** na horizontal e na vertical.
- **Dimensões consistentes** ao trocar de aba (reserve altura mínima — evita "pulo").
- Barra de título **azul-marinho** (`.ds-win-t`), rodapé de ações **fixo** (`.ds-win-foot`).
- **Sem mudança brusca de tamanho** durante o carregamento (reserve o espaço).
- Informação em **grupos com cabeçalho** (`.ds-seclab`), nunca texto solto.

### Formulários
- Campos **compactos, alinhados, com borda visível** (`.ds-field`).
- **Rótulos padronizados**. Campo **só-leitura** com cara diferente do editável (`.ds-ro`).
- **Datas** em **DD/MM/AAAA**.
- Nada de informação como texto solto/desorganizado — use `.ds-fgrid` / `.ds-opw-gf`.

### Validação visual OBRIGATÓRIA (antes de dar uma tela por pronta)
Confira à vista: alinhamento dos botões · alinhamento dos campos · altura dos componentes ·
espaçamentos · legibilidade · contraste · divisões das tabelas · responsividade ·
consistência com as demais telas do ERP. Gere um screenshot e **olhe** antes de publicar.

## O que NÃO muda

O Design System é **só aparência**. Não altera regra de negócio, integração
(Syntech/ponte), permissões, cronômetro nem movimentação de produção.

## Símbolo "vem do Syntech" (obrigatório)
Todo campo, coluna ou cabeçalho cuja informação é **lida do Syntech** (código, tamanho, cor, preço, composição…) leva o ícone de banco de dados ao lado do rótulo: classe `.ds-src` (ds.css), com tooltip "Vem do Syntech (somente leitura)". Campos que o usuário digita não levam o símbolo. Na Central de Produtos: componente `<Syn />` e a propriedade `syn` do `Campo`.

## Tela de preparo e impressão (três painéis)
Impressão de etiquetas (`.et-*` em `tecelagem-nova.css`): faixa azul-marinho, três painéis (Configurações 25% · lista de escolha 30% · prévia 45%), cada um com título fixo e rolagem própria, e rodapé fixo com totais e ações. Escolha por tabela compacta com caixas de marcar e "Selecionar todos". Sem dados escolhidos, a prévia mostra uma orientação, nunca exemplo fictício. Zoom muda só a tela. O balão do chat interno fica escondido nessa tela.

## Conversa no celular (`.at-m*`, `.ds-aviso-msg`)
Até 759px: cabeçalho de uma linha (voltar, foto, nome com reticências, três pontos), só as mensagens rolam, campo fixo até 4 linhas. Aviso de mensagem: faixa pequena dentro do fluxo, nunca flutuando sobre a conversa.

## Painel ao lado (`.ds-lado*`)
Painel fixo à direita que divide a tela com o sistema (hoje: Catálogo Interno, `components/CatalogoLado.tsx`). Barra azul-marinho com ações, divisória arrastável, estados: lado a lado, minimizado (aba vertical), tela inteira. `body.ds-com-lado #root` encolhe o sistema. Tela menor que 1000px: abre inteiro. Troca de modo no topo: `.ds-lado-seg` (botões com `aria-selected`; o ativo fica branco), hoje Equipe | Representante.

## Galeria de fotos e vídeos (`.ds-gal*`)
Três colunas: lista (geral e cores), grade de itens (`.ds-gal-item`, foto inteira, sem cortar; principal com borda verde-petróleo) e prévia do celular; rodapé fixo com Descartar e Publicar. Abaixo de 1250px a prévia some; no celular a lista vira faixa. Nada vale antes de publicar e sair com mudanças pede confirmação.
Cada foto tem **Encaixar no quadrado** (`.ds-gal-enc` abre a janela `.ds-enc`: arrastar, barra de ampliar, aviso de perda de nitidez). Só as cópias de exibição são recortadas; o original fica inteiro.

## Lista ordenável com ajustes (`.ds-vt*`)
Esquerda: itens com setas de ordem, resumo e chave liga/desliga (`.ds-vt-sw`); direita: ajustes do item escolhido; rodapé com Descartar e Salvar. Produtos escolhidos usam a lista `.ds-vt-prods`. Rodapés da Gestão de Catálogos reservam espaço para o balão de conversa.

- **Quadro de anúncio** (`.ds-anuncio`, na descrição do modelo): nome do anúncio e categoria (com o símbolo do Syntech), textos que o catálogo já mostra (somente leitura) e o campo do texto a mais.

**Janela de liberar pedido** (`ds/JanelaLiberar.tsx`, classes `.ds-pw*`): título com cadeado, escolha do usuário, senha e rodapé Cancelar/Liberar.

## Atendimento (CRM) — cabeçalho em 3 linhas e Kanban (`.ds-at*`)
Escopo `.ds-at` na raiz da tela (`pages/Atendimento.tsx`). **Linha 1:** título + caminho · à direita conexão Z-API (`.ds-at-st`, ponto verde/laranja), som e configurações (`.ds-at-ic`, só gestor). **Linha 2:** abas Conversas | Funil de vendas (`.ds-at-tabs`, selecionada em azul-marinho) · botão verde-petróleo **Nova conversa**. **Linha 3:** busca (`.ds-at-busca`), seletor único de atendentes (`.ds-at-sel`, lista dinâmica: quem tem conversa + usuários do setor, mais "Somente robô") e **Ações** (`.ds-at-menu`: Grupos com contagem, Equipe, Campanhas, Reservas, Simular, Juntar duplicados, Cruzar com a base; sem duplicar). Todos com 34 px de altura.
Linha acima do Kanban (`.ds-at-etapas`): "Etapas de atendimento" à esquerda; anterior · Página X de Y · próxima à direita (4 etapas por página). Colunas iguais, cabeçalho azul-marinho fixo (nome branco, contador, ícone de automação), corpo cinza-claro com rolagem própria; a última coluna deixa folga embaixo para o botão flutuante do chat.
Cartão (`.ds-at-card`) em 3 linhas: foto + nome + loja + cidade/UF · prévia com ícone de áudio/imagem/documento · hora, marcas (IA, Agendada, Sem piscar) e ações discretas com dica (`.ds-at-ab`: chamar IA, lembrete, ligar IA, piscar, finalizar, mover). Cores só com significado: branco = normal; verde suave piscando = cliente aguardando / IA atendendo / espera humana (regra de `pulsaVerde`, não mudou); laranja piscando = lembrete manual.

## Mobile (celular ≤ 760px) — padrão ÚNICO para todas as telas
Folha: `web/src/ds/ds-mobile.css` (carregada DEPOIS de ds.css e styles.css em `main.tsx`). **Tudo vive dentro de `@media (max-width:760px)`** — computador e tablet não mudam (provado por captura idêntica). Ponto de corte único: `MQ_MOBILE` em `ds/useMobile.ts`. A adaptação é por **componentes/classes compartilhados**, nunca por tela ou por usuário; permissão só controla acesso.
- **Estrutura:** nunca rolagem horizontal da página; uma rolagem só (`.content`); altura `100dvh`; áreas de segurança (`env(safe-area-inset-*)` → `--m-top/--m-bot/--m-esq/--m-dir`). Não resolver com zoom nem escondendo o que corta.
- **Cabeçalho:** barra azul-marinho de 52px (+ área de segurança) com ☰ · logo · sino · ferramentas · perfil. Atalhos do computador e painéis de TV não aparecem. O ☰ abre a **gaveta lateral** (mesma lista de módulos e permissões do computador) por cima do conteúdo; o rodapé de status respeita a barra inferior do iPhone.
- **Título e ações:** `.ds-pagehd` — título em largura total, botões embaixo (principal larga). Ações secundárias entram em `<MaisAcoes itens={[…]} />` (`ds/MaisAcoes.tsx`): no computador são botões lado a lado, no celular viram o menu **Mais**.
- **Indicadores** `.ds-kpis`: sempre 2 colunas. **Abas** `.ds-tabs2`: uma faixa que rola só por dentro. **Botões:** mínimo 44px de altura; campos com 16px (evita zoom do iPhone).
- **Filtros recolhíveis:** toda `.ds-toolbar` com 4+ filhos mostra só a pesquisa + "Mais filtros" (automático, `ds/tabelaLista.ts`). Para manter aberta: `data-m="aberta"`.
- **Tabela → lista de cartões (automático):** no celular, toda `.ds-table` (cabeçalho `.ds-colh` + `.ds-dt-row`) e toda `<table class="tnv-grid">` viram cartões "Rótulo: valor" (rótulo = texto do cabeçalho; 1ª coluna = título; coluna Situação/Status = selo; coluna Ações = linha própria). Toque no cartão = mesmo clique da linha. Manual: `data-label`/`data-t`/`data-b` na célula e `ds-m-lista` na tabela. Para manter como tabela (rola só por dentro dela): `data-m="tabela"`. Tabela sem cabeçalho do DS rola só por dentro.
- **Janelas** (`.ds-win`, `.ds-pw*`, `.ds-pj`, `.rj`, `.tnv-win`, `.modal-card`): **tela cheia** com título fixo (+ voltar/fechar de 44px), corpo com rolagem própria e rodapé fixo com as ações; acompanham o teclado (`--vvh/--vvt` medidos por `iniciarViewportVars()`, classe `ds-teclado` no `<html>`). Caixas de aviso/confirmação (`.ds-dlg`) continuam pequenas, com botões grandes.
- **Chat interno (balão):** pequeno, fixo acima do rodapé de status; sobe quando há barra de ações; **oculto** nas telas de Atendimento/WhatsApp, com a gaveta aberta e com qualquer janela em tela cheia aberta.
- **Como aplicar numa tela nova:** use só as classes do DS (nada de largura fixa em px nem `min-width` grande sem necessidade); a adaptação sai sozinha. Se a tela tiver CSS próprio (`<style>` dentro do componente), adicione as regras mobile no `ds-mobile.css` (escopo `.app`), nunca na tela. **Antes de dar por pronta: captura em 320, 375, 390, 430, 768 e desktop e conferir `scrollWidth`.**
- **PWA:** manifest com cor azul-marinho (`theme_color`/`background_color` #17253f), ícones 192/512 e adaptável (maskable), `apple-touch-icon` opaco; `sw.js` só trata notificações (push) e **nunca** guarda arquivos ou `/api/*` em cache.

## Faixa de contexto e cartões de escolha
- `.ds-quem` (`.ds-quem-l`, `.ds-quem-i`, `.ds-quem-n`): faixa fixa no topo com o registro aberto (número e cliente), para não perder de vista em qual pedido se está.
- `.ds-escolha` / `.ds-escolha-i`: cartões (ícone SVG + nome + uma linha) para escolher o caminho antes de abrir a tela de trabalho. Ex.: tipo de etiqueta.
- `.ds-opcao` (`.ds-opcao-m`, `.ds-opcao-t`): item de lista com miniatura para escolher algo salvo (ex.: etiqueta).

## Central do Cliente (ficha do cliente) — componentes `.ds-cc-*` (ds.css)
Cabeçalho azul-marinho compacto e FIXO (`.ds-cc-hd`), faixa de 6 indicadores (`.ds-cc-ind`, "—" quando não há dado, nunca zero inventado), barra de ações rápidas (`.ds-cc-acoes`), abas sublinhadas (`.ds-cc-aba`) e blocos de dados horizontais (`.ds-cc-bloco` + `.ds-cc-campo`). Tabelas `.ds-cc-tab` (cabeçalho cinza, linhas alternadas). Só o conteúdo da aba rola; as 4 primeiras faixas ficam fixas (`.ds-cc-fixo`, sticky). Sem avatar, sem sombra, sem cartão grande.
