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

## Reversão / emergência (substitui a regra anterior)
- Pedido que já está no livro NUNCA volta sozinho para a rotina antiga. Desligar `parcial_v2` = CONGELAMENTO: as movimentações desses pedidos ficam bloqueadas (409 `livro_congelado`); religar volta ao normal. Todas as movimentações ficam preservadas.
- A chave fica DESLIGADA em produção até todos os setores estarem implementados e validados no ambiente de testes da Cloudflare (só banco de testes).

## Etapa 4 — Corte → Costura por costureira (`POST /api/producao/:pedido/:parte/enviar-costura`)
- Corpo: `{ costureira, linhas:[{chave,qtd}] | todas:true, volumes?, dataRetorno? }`; cabeçalho `x-req-id`.
- Uma operação atômica: livro (corte→costura), ficha, lote (`costura_lote`, `costura_lote_linha`, migração 0292), romaneio próprio (`romaneios_costura`, id `<pedido>~R<hash>`, mesmas regras e valores), histórico e card. PDF gerado depois (se falhar, a resposta traz `pdf:false`).
- Exige corte finalizado; linhas aguardando corte não saem; mais que o saldo é recusado.
- Pendente: tela do Corte (escolher costureira/quantidades) e rota para regerar o PDF; romaneio do envio não é apagado se o pedido for excluído (a exclusão apaga só pelo id exato).
- Achado na ROTINA ATUAL (não alterada): o romaneio parcial atual conta só as cores com registro de envio no Corte. No C1003 (cópia) contaria 125 de 245 peças (R$ 512,50 em vez de R$ 842,50).

## Etapa 4 — Tela do Corte
- Janela do pedido ganha a aba **Costureiras** quando o pedido está no livro: quantidade por linha, costureira, data de devolução, volumes, lista "Já enviados" com PDF. O botão "Gerar romaneio" da lista abre essa aba; o romaneio antigo (pedido inteiro) é recusado para pedido no livro.
- Envio de PARTE de uma linha não marca a linha inteira como enviada no histórico (as outras telas continuam mostrando a linha no Corte).
- Teste visual local: `cd web && npx vite build` e `node scripts/servidor-local-teste.mjs <copia.db>`; abrir http://localhost:8790 com a sessão `teste-local`.

## Etapa 5 — Retorno parcial da costureira (Costura → Revisão)
- `POST /api/producao/romaneio-lote/:romId/retorno` (linhas ou `todas`, header `x-req-id`): uma operação atômica (livro, `qtd_devolvida` do lote, ficha, histórico, card).
- O romaneio só vira "retornado" (entra no pagamento) quando TODO o envio voltar. Baixa e exclusão pela tela antiga são recusadas para romaneio de envio.
- Telas: aba Costureiras (Corte e Costura) com "Retorno"; a lista da Costura mostra a(s) costureira(s) e o botão "Retorno".
- PENDENTE antes de ativar a chave: (1) pedido que JÁ esteja na Costura na hora da migração não tem lote para devolver (e o "Finalizar" antigo é recusado) — a migração precisa criar o lote ou o retorno precisa aceitar saldo sem lote; (2) a conclusão da Revisão de pedido no livro só vem na Etapa 6; (3) com filtro por costureira, "Peças externas" conta o card inteiro; (4) não há como desfazer um retorno lançado errado.

## Etapa 6 — Revisão parcial (Revisão → Expedição)
- `POST /api/producao/:pedido/:parte/revisar` `{linhas, enviar}` (header `x-req-id`), atômico. `enviar:false` marca as peças como situação `revisado` (ficam na Revisão) e para a contagem; `enviar:true` leva para `expedicao` (usa primeiro as já revisadas).
- Finalizar peça ainda não revisada exige a revisão iniciada (Revisar). Peça nova que volta da costura tira o status "pronto".
- As ÚLTIMAS peças de uma parte só seguem se a outra parte já foi revisada (mesma regra de antes, agora na função `irmasSemRevisao`, usada pelas duas rotas).
- Tela: aba **Revisão** na janela do pedido.
- PENDENTE: marcar DEFEITO em pedido do livro ainda não existe (é recusado com aviso); a Expedição só enxerga o pedido quando TODAS as peças da parte chegam (parcial lá é a Etapa 7); a conclusão na Expedição/Fiscal ainda não movimenta o livro.

## Etapa 7 — Expedição (consolidação e entrega parcial)
- Pedido no livro aparece na Expedição assim que a primeira peça chega ("Parcial · X de N").
- Bipagem só até a quantidade que já chegou em cada linha. Pedido incompleto não segue para o Fiscal (409 `pedido_incompleto`).
- Entrega parcial: `POST /api/expedicao/:pedido_id/parcial` — só administrador logado, com motivo; saem as peças já bipadas; tabelas `entrega_parcial` / `entrega_parcial_peca` (migração 0293). Peça que saiu não é desbipada nem sai de novo. O pedido continua na Expedição até completar; no "Expedir" final o restante vira `expedido` no livro.
- PENDENTE: etiqueta de estoque (BT) não passa pelo limite de chegada (a trava final continua valendo); não há como desfazer uma entrega parcial autorizada.

## Etapa 8 — Fiscal e Transporte
- Cada entrega parcial vira um card próprio (id "pedido~E1", numero "C1003 · E1") com NF, volumes, pesos, frete e transportadora próprios, gravados em entrega_parcial. Só anda entre Fiscal e Transporte.
- O pedido que completa depois aparece como "· final", só com as peças restantes. Valor de cada nota = soma das peças pelo preço dos itens; sem preço identificado, não mostra valor.
- O sistema não emite NF (segue manual no Syntech).

## Defeito, retrabalho, perda e cancelamento (migração 0294; cancelamento na 0293)
- Defeito é marcado na aba Revisão da janela do pedido, por linha e quantidade (código da peça opcional): motivo, setor responsável, destino (Tecelagem, Passadoria, Corte, Costura) e observação. A peça fica no livro em `retrabalho`; o total do pedido não muda.
- Botão "Retrabalho (N)" nas telas dos setores (só aparece quando há peça ali; na Revisão mostra todos): seguir para o próximo setor ou voltar para a Revisão, parcial ou total. Voltou = precisa revisar de novo. Pode repetir.
- Costura: romaneio próprio de retrabalho ("OP · RETRABALHO"), ligado ao original (que nunca muda). Remunerado (valor original; valor específico só admin), sem remuneração (R$ 0,00) ou aguardando o admin. Rotina antiga não baixa/exclui esse romaneio.
- Perda definitiva (só admin): a unidade volta como REPOSIÇÃO na Tecelagem e passa por todos os setores; código da peça perdida é trocado por um novo (precisa imprimir a etiqueta). Expedição fica bloqueada até aprovar.
- Cancelar entrega parcial (só admin, com motivo): só sem NF nem despacho (da entrega e, se o restante já foi ao Fiscal, também dele; nesse caso o pedido volta para a Expedição). Botão no Fiscal e na conferência da Expedição.
- NÃO coberto: perda de peça que ainda não chegou à Revisão (ex.: sumiu na costureira antes do retorno); cancelar um defeito marcado por engano (dá para devolver à Revisão, mas um retrabalho remunerado continuaria no pagamento).

## Perda em qualquer setor, engano e análise de pagamento (também na 0294)
- Botão "Registrar perda" nas telas dos setores (só administrador): peça, quantidade, motivo, responsável, códigos. A reposição começa na Tecelagem; o total do pedido não muda. Na Costura escolhe o romaneio; a peça perdida deixa de ser esperada.
- "Marcado por engano" (no retrabalho): se nada andou, as peças voltam para a Revisão e o retrabalho não pago é estornado (romaneio fica guardado, fora do pagamento). Se o serviço já foi feito, nada muda e o pagamento vai para análise.
- "Pagamentos em análise" (administrador): manter ou lançar desconto (tabela `descontos`). O romaneio original nunca é alterado. O sistema não tem marca de "pago": "serviço feito" = romaneio com retorno.
- Envio inteiro perdido não entra no pagamento sem decisão do administrador.
- NÃO coberto: desfazer uma perda registrada por engano; perda de peça já na Expedição.
