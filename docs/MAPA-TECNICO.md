# Mapa técnico (GERADO — não editar à mão)

Gerado por `node scripts/gerar-mapa.mjs`. Serve para achar onde está cada coisa SEM varrer o projeto.

## API (prefixo → arquivo, linhas)

| Prefixo | Arquivo | Linhas |
|---|---|---|
| /api/pedidos | src/routes/trocar-item.ts | 536 |
| /api/pedidos | src/routes/pedidos.ts | 1792 |
| /api/clientes | src/routes/clientes.ts | 563 |
| /api/modelos | src/routes/catalogo.ts | 1037 |
| /api/cores | src/routes/catalogo.ts | 1037 |
| /api/tipos-fio | src/routes/catalogo.ts | 1037 |
| /api/tamanhos | src/routes/catalogo.ts | 1037 |
| /api/materiais | src/routes/materiais.ts | 518 |
| /api/colecoes | src/routes/colecoes.ts | 71 |
| /api/etiquetas | src/routes/etiquetas.ts | 363 |
| /api/tasseis | src/routes/catalogo.ts | 1037 |
| /api/prestadores | src/routes/catalogo.ts | 1037 |
| /api/costura | src/routes/catalogo.ts | 1037 |
| /api/operadores | src/routes/catalogo.ts | 1037 |
| /api/usuarios | src/routes/catalogo.ts | 1037 |
| /api/setores | src/routes/setores.ts | 154 |
| /api/producao | src/routes/producao.ts | 1529 |
| /api/pausas | src/routes/pausas.ts | 118 |
| /api/acessos-loja | src/routes/acessos-loja.ts | 264 |
| /api/visibilidade | src/routes/visibilidade.ts | 373 |
| /api/central | src/routes/central.ts | 423 |
| /api/expedicao | src/routes/expedicao.ts | 308 |
| /api/romaneios | src/routes/romaneios.ts | 685 |
| /api/dashboard | src/routes/dashboard.ts | 384 |
| /api/push | src/routes/push.ts | 31 |
| /api/produtos | src/routes/produtos.ts | 1071 |
| /api/insumos | src/routes/produtos.ts | 1071 |
| /api/fornecedores | src/routes/produtos.ts | 1071 |
| /api/formas-pagamento | src/routes/produtos.ts | 1071 |
| /api/representantes | src/routes/comercial.ts | 566 |
| /api/comercial | src/routes/comercial.ts | 566 |
| /api/funil | src/routes/funil.ts | 458 |
| /api/parceiros | src/routes/parceiros.ts | 425 |
| /api/atendimento | src/routes/atendimento.ts | 5408 |
| /api/assistente | src/routes/assistente.ts | 96 |
| /api/relatorios | src/routes/relatorios.ts | 43 |
| /api/ia | src/routes/ia.ts | 105 |
| /api/placar | src/routes/placar.ts | 93 |
| /api/tecelagem | src/routes/tecelagem.ts | 174 |
| /api/integracao | src/routes/integracao.ts | 5038 |
| /api/loja | src/routes/loja.ts | 2407 |
| /api/reposicao | src/routes/reposicao.ts | 630 |
| /api/reservas | src/routes/reservas.ts | 101 |
| /api/limpeza | src/routes/limpeza.ts | 69 |
| /api/compras | src/routes/compras.ts | 505 |
| /api/fichas | src/routes/fichas.ts | 182 |
| /api/chat | src/routes/chat.ts | 267 |

## Regras de negócio (src/*.ts na raiz)

- src/atendimento_bot.ts (375 linhas)
- src/baixa-cliente.ts (38 linhas)
- src/brand.ts (557 linhas)
- src/bridgeScript.ts (4 linhas)
- src/carteira-historico.ts (128 linhas)
- src/catalogo-fotos.ts (126 linhas)
- src/catalogo-seguro.ts (142 linhas)
- src/central-perm.ts (31 linhas)
- src/classificar.ts (534 linhas)
- src/composicao.ts (37 linhas)
- src/estoque-baixa.ts (179 linhas)
- src/estoque-etiqueta.ts (144 linhas)
- src/firestore.ts (132 linhas)
- src/flags.ts (33 linhas)
- src/ia.ts (93 linhas)
- src/index.ts (429 linhas)
- src/loja-acesso-codigo.ts (320 linhas)
- src/loja-devolucao.ts (37 linhas)
- src/loja-estoque.ts (545 linhas)
- src/loja-midia.ts (65 linhas)
- src/loja-pedido-central.ts (132 linhas)
- src/loja-producao.ts (99 linhas)
- src/loja-rep-conferencia.ts (133 linhas)
- src/loja-simulador.ts (36 linhas)
- src/loja-vitrine.ts (113 linhas)
- src/noite.ts (84 linhas)
- src/parcial-linha.ts (36 linhas)
- src/parser.ts (344 linhas)
- src/pdf.ts (1825 linhas)
- src/pedido-historico.ts (57 linhas)
- src/pedido-lembretes.ts (20 linhas)
- src/permissoes.ts (171 linhas)
- src/pix.ts (62 linhas)
- src/produto-visibilidade.ts (144 linhas)
- src/push-send.ts (143 linhas)
- src/reposicao-etiquetas.ts (32 linhas)
- src/reserva-avisos.ts (376 linhas)
- src/senha-hash.ts (33 linhas)
- src/sessao.ts (52 linhas)
- src/siteLoja.ts (3 linhas)
- src/siteTemplate.ts (3 linhas)
- src/siteTemplateFull.ts (3 linhas)
- src/tassel.ts (17 linhas)
- src/vitrine-regras.ts (40 linhas)

## Telas (web/src/pages)

- Acessos.tsx (771)
- AcessosLoja.tsx (328)
- Atendimento.tsx (4252)
- AuditoriaCatalogo.tsx (19)
- AvisosCorte.tsx (80)
- BannersAba.tsx (100)
- Cadastros.tsx (3554)
- CadastrosLoja.tsx (414)
- CatalogoInterno.tsx (30)
- CategoriasAba.tsx (83)
- CentralPedidos.tsx (22)
- CentralProdutos.tsx (645)
- Clientes.tsx (802)
- Comercial.tsx (750)
- ConfigLoja.tsx (376)
- ControleTecelagem.tsx (333)
- Corte.tsx (36)
- Costura.tsx (65)
- CriarReposicao.tsx (453)
- CrmAtendimento.tsx (18)
- Dashboard.tsx (801)
- DiagSyntech.tsx (168)
- Estoque.tsx (39)
- EstoqueMateriais.tsx (206)
- EstoqueReposicao.tsx (248)
- EstoqueScan.tsx (122)
- EstoqueSyntech.tsx (259)
- EstoqueVisao.tsx (109)
- Expedicao.tsx (157)
- FichaPrograma.tsx (729)
- FioPorCor.tsx (215)
- Fiscal.tsx (447)
- FotosAba.tsx (51)
- Funil.tsx (487)
- GestaoCatalogos.tsx (172)
- GestaoCompras.tsx (41)
- IaAcessos.tsx (138)
- ImagensLoja.tsx (164)
- ImpressaoEtiquetas.tsx (1257)
- Inventario.tsx (169)
- Login.tsx (168)
- LojaPedidos.tsx (296)
- LojasParceiras.tsx (220)
- MateriaPrima.tsx (48)
- MotivosPausa.tsx (133)
- NavegadorCrm.tsx (335)
- NovoPedido.tsx (703)
- NovoPedidoTV.tsx (115)
- OrdensCompra.tsx (592)
- PaginaInicialAba.tsx (53)
- PainelGestor.tsx (117)
- Passadoria.tsx (35)
- Pcp.tsx (31)
- PedidoDetalhe.tsx (461)
- Pedidos.tsx (148)
- PedidosErp.tsx (541)
- PreparaEntrada.tsx (110)
- Producao.tsx (35)
- ProducaoNecessidade.tsx (221)
- Produtos.tsx (1401)
- RelatorioEstoqueMov.tsx (120)
- RelatorioProducao.tsx (138)
- RelatorioVendas.tsx (176)
- Reposicao.tsx (685)
- ReposicaoUnificada.tsx (41)
- ReservasEstoque.tsx (121)
- ReservasProtegidas.tsx (90)
- Revisao.tsx (64)
- Romaneios.tsx (375)
- RomaneiosTelas.tsx (833)
- SetoresAtendimento.tsx (96)
- SimuladorLoja.tsx (88)
- TodosPedidos.tsx (194)
- Transporte.tsx (196)
- TreinarBia.tsx (98)
- TvCostura.tsx (308)
- TvRevisao.tsx (279)
- TvTecelagem.tsx (291)
- VisibilidadeAba.tsx (52)

## Componentes compartilhados (web/src/components e web/src/ds)

- components/AcessoWhatsapp.tsx (201)
- components/AgruparJanela.tsx (168)
- components/AprovacaoTecelagem.tsx (410)
- components/Assistente.tsx (81)
- components/AvisoEntradaPendente.tsx (48)
- components/AvisoEstoqueBaixo.tsx (46)
- components/BibliotecaLogos.tsx (128)
- components/BotaoExcluirPedido.tsx (36)
- components/CarteiraRegras.tsx (46)
- components/CatalogoConfig.tsx (63)
- components/CatalogoLado.tsx (124)
- components/ChatWidget.tsx (425)
- components/ClientesAutorizados.tsx (54)
- components/ConferenciaExpedicaoModal.tsx (400)
- components/CorteNova.tsx (602)
- components/CosturaNova.tsx (459)
- components/CrmPedidoPopup.tsx (108)
- components/DemoMode.tsx (71)
- components/DevolverPedido.tsx (42)
- components/EdicaoLimitadaAba.tsx (161)
- components/EditorEtiquetas.tsx (445)
- components/EncaixeFoto.tsx (105)
- components/EnvioSyntech.tsx (37)
- components/EstoqueScanner.tsx (73)
- components/FichaModelo.tsx (174)
- components/GaleriaModelo.tsx (246)
- components/GerenciadorModelos.tsx (79)
- components/Icon.tsx (103)
- components/InstalarApp.tsx (29)
- components/JanelaPedidoCentral.tsx (295)
- components/Layout.tsx (1181)
- components/LeitorCamera.tsx (62)
- components/LimpezaTestes.tsx (103)
- components/Logo.tsx (41)
- components/MedidasModal.tsx (94)
- components/ModeloCampos.tsx (120)
- components/ModeloLista.tsx (102)
- components/ModelosAgrupados.tsx (120)
- components/MudarRepresentante.tsx (49)
- components/PaginasCategorias.tsx (68)
- components/PassadoriaNova.tsx (612)
- components/PcpNovoPedidoPopup.tsx (80)
- components/PedirValor.tsx (30)
- components/Quadro.tsx (2732)
- components/RevisaoNova.tsx (499)
- components/ScannerBaixa.tsx (134)
- components/SeparacaoNova.tsx (520)
- components/TVFrame.tsx (34)
- components/TecelagemNova.tsx (854)
- components/TrocarItem.tsx (260)
- components/Vitrine.tsx (117)
- components/charts.tsx (243)
- components/parcial-visao.tsx (89)
- ds/JanelaLiberar.tsx (93)
- ds/JanelaPausa.tsx (104)
- ds/MaisAcoes.tsx (39)
- ds/SessaoInativa.tsx (130)
- ds/Syn.tsx (5)
- ds/dialog.tsx (126)

## Banco

282 migrações em migrations/ (última: 0290_c1010_ordem_codigos.sql). Tabela → migração: use `grep -l "CREATE TABLE.*nome" migrations/*`.

## Arquivos GERADOS (nunca editar)

- src/siteLoja.ts, src/siteTemplate*.ts ← site/loja.html e site/loja-nova.*
- src/bridgeScript.ts ← bridge/sync.js
