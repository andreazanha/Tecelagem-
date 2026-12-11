# Envio parcial = lote completo (regra permanente do André, 10/12/2026)

## A regra
- Envio parcial entre setores é **só por lote completo**. Lote = a linha do pedido: **referência/modelo + peça + tamanho + cor**
  (com tassel é outro lote), **dentro do pedido e da parte** (origem). Nunca se juntam lotes de pedidos diferentes só por serem iguais.
- Ninguém **digita nem fraciona** quantidade de envio. A pessoa marca o lote (ou deixa onde está); a quantidade vem do pedido.
- O romaneio de costura sai dos lotes enviados, com as quantidades reais e os valores cadastrados. No envio completo, "Editar itens"
  só **acrescenta serviços do cadastro**; as linhas dos produtos ficam travadas.
- Explosão: a produção segue agrupada, e cada envio guarda quanto é de cada pedido original (coluna `origens`, migração 0304).
  Separar um pedido da explosão só enquanto as peças estão todas no mesmo setor.
- Um pedido pode ir para várias costureiras; **cada lote vai inteiro para uma só**.
- Bipagem individual, defeito, perda e divergência física **não são envio**: têm tratamento próprio e rastreável.

## Telas
Caixa de seleção, linha inteira clicável e destacada, **Selecionar todos**, **Limpar seleção**, quantidade só leitura,
resumo "lotes / peças que vão / peças que ficam" e botões no rodapé fixo.
- Tecelagem: "Enviar parcial" (`TecelagemNova.tsx`).
- Corte: "Enviar parcial" para a costureira (`RomaneioModal` em `pages/Romaneios.tsx`).
- Passadoria, Costura e Revisão enviam o cartão (ou a remessa) inteiro: não há quantidade para escolher.

## Servidor (a trava de verdade)
- `POST /producao/:pedido/:parte/enviar-parcial`: exige o lote (`rotulo`); a quantidade é calculada do pedido; número diferente
  é recusado (`lote_inteiro`); grava tudo num batch cuja 1ª instrução derruba o envio repetido; do Corte não sai por aqui (`use_romaneio`).
- `POST /romaneios/:id` (Corte → Costura, `src/corte-envio.ts`): cada lote exige a quantidade disponível exata; lote repetido é
  recusado; serviço extra precisa existir no cadastro e não altera a linha dos produtos (`quantidade_travada`); romaneio e movimentação no mesmo batch (`romaneio_linhas`).
- Testes: `node scripts/teste-corte-envio.mjs`.

## Quem criar um envio novo
Reaproveite essas duas rotas ou repita as mesmas travas no servidor. Campo de quantidade em transferência entre setores é proibido.
A produção parcial (PR 478, `parcial_v2` desligada) foi adaptada a esta regra na branch `claude/parcial-etapa2-lote`
(sem publicar; sem revisão de parte de um lote; falta conferir as telas dela no sistema rodando antes de ligar).

## Revisão e Expedição em pedido com mais de uma parte (10/12/2026)
- "Enviar" numa parte que está sendo revisada, com outra ainda pendente, marca a parte como **Revisada · aguarda o resto**
  (continua na Revisão). Quando a última é revisada, todas seguem juntas para a Expedição. Antes, duas partes na Revisão
  travavam uma à outra.
- A Expedição continua bloqueada até reunir tudo. A Pronta Entrega segue separada, como antes. As opções de administrador
  da Expedição não mudaram.

## Retorno e revisão por romaneio (10/12/2026, regra do André)
- Cada romaneio de costura é uma linha própria na Costura e na Revisão, mesmo com várias costureiras na mesma parte.
- **Finalizar** na Costura (ou marcar o retorno em Romaneios / leitor de QR) é o retorno daquele romaneio: só os lotes dele
  vão para a Revisão. O retorno libera o pagamento dele, como já acontecia ao marcar o retorno.
- A revisão (revisora, início, defeito, revisado) fica no próprio romaneio (migração 0305). Nada de tabela paralela.
- O pedido só segue para a Expedição quando todas as peças voltaram e todos os romaneios foram revisados.
- Desfazer o retorno só vale enquanto a revisão daquele romaneio não começou.
- Romaneio antigo (sem lotes gravados) continua como cartão inteiro, sem mudança.
- Código: src/romaneio-retorno.ts. Testes: casos 20 e 21 de scripts/teste-corte-envio.mjs.

## Teste isolado por sessão
node scripts/dev-teste.mjs (--limpo zera) sobe porta e banco próprios desta pasta (.wrangler/teste), usuário admin/admin.
Os testes de servidor leem o endereço sozinhos; os pacotes dos testes ficam em .wrangler/ da própria pasta.

## Pendências de teste
- **Impressão física do romaneio:** não testada (sem acesso à impressora). Testar à parte: imprimir um romaneio de envio
  parcial e um com serviço adicional e conferir lotes, quantidades, total de peças e valores no papel.
