# Mapa técnico (GERADO — não editar à mão)

Gerado por `node scripts/gerar-mapa.mjs`. Serve para achar onde está cada coisa SEM varrer o projeto.

## API (prefixo → arquivo, linhas)

| Prefixo | Arquivo | Linhas |
|---|---|---|
| /api/pedidos | src/routes/trocar-item.ts | 541 |
| /api/pedidos | src/routes/pedidos.ts | 1872 |
| /api/clientes | src/routes/clientes.ts | 563 |
| /api/modelos | src/routes/catalogo.ts | 1162 |
| /api/cores | src/routes/catalogo.ts | 1162 |
| /api/tipos-fio | src/routes/catalogo.ts | 1162 |
| /api/tamanhos | src/routes/catalogo.ts | 1162 |
| /api/materiais | src/routes/materiais.ts | 524 |
| /api/colecoes | src/routes/colecoes.ts | 71 |
| /api/etiquetas | src/routes/etiquetas.ts | 366 |
| /api/tasseis | src/routes/catalogo.ts | 1162 |
| /api/prestadores | src/routes/catalogo.ts | 1162 |
| /api/costura | src/routes/catalogo.ts | 1162 |
| /api/operadores | src/routes/catalogo.ts | 1162 |
| /api/usuarios | src/routes/catalogo.ts | 1162 |
| /api/acesso | src/routes/acesso.ts | 236 |
| /api/setores | src/routes/setores.ts | 162 |
| /api/producao | src/routes/producao.ts | 1771 |
| /api/pausas | src/routes/pausas.ts | 118 |
| /api/acessos-loja | src/routes/acessos-loja.ts | 264 |
| /api/visibilidade | src/routes/visibilidade.ts | 400 |
| /api/central | src/routes/central.ts | 425 |
| /api/expedicao | src/routes/expedicao.ts | 328 |
| /api/romaneios | src/routes/romaneios.ts | 917 |
| /api/reposicao-defeito | src/reposicao-defeito.ts | 409 |
| /api/dashboard | src/routes/dashboard.ts | 392 |
| /api/push | src/routes/push.ts | 31 |
| /api/produtos | src/routes/produtos.ts | 1129 |
| /api/insumos | src/routes/produtos.ts | 1129 |
| /api/fornecedores | src/routes/produtos.ts | 1129 |
| /api/formas-pagamento | src/routes/produtos.ts | 1129 |
| /api/representantes | src/routes/comercial.ts | 567 |
| /api/comercial | src/routes/comercial.ts | 567 |
| /api/funil | src/routes/funil.ts | 458 |
| /api/parceiros | src/routes/parceiros.ts | 425 |
| /api/atendimento | src/routes/atendimento.ts | 5411 |
| /api/assistente | src/routes/assistente.ts | 99 |
| /api/relatorios | src/routes/relatorios.ts | 44 |
| /api/ia | src/routes/ia.ts | 105 |
| /api/placar | src/routes/placar.ts | 93 |
| /api/tecelagem | src/routes/tecelagem.ts | 174 |
| /api/integracao | src/routes/integracao.ts | 5243 |
| /api/loja | src/routes/loja.ts | 2477 |
| /api/reposicao | src/routes/reposicao.ts | 618 |
| /api/reservas | src/routes/reservas.ts | 101 |
| /api/saldos | src/routes/saldos.ts | 56 |
| /api/limpeza | src/routes/limpeza.ts | 80 |
| /api/compras | src/routes/compras.ts | 507 |
| /api/fichas | src/routes/fichas.ts | 182 |
| /api/chat | src/routes/chat.ts | 267 |

## Regras de negócio (src/*.ts na raiz)

- src/acesso-guard.ts (76 linhas)
- src/acesso.ts (108 linhas)
- src/atendimento_bot.ts (375 linhas)
- src/autorizacao.ts (87 linhas)
- src/baixa-cliente.ts (38 linhas)
- src/brand.ts (557 linhas)
- src/bridgeScript.ts (4 linhas)
- src/carteira-historico.ts (128 linhas)
- src/catalogo-fotos.ts (126 linhas)
- src/catalogo-regras.ts (162 linhas)
- src/catalogo-seguro.ts (142 linhas)
- src/central-perm.ts (31 linhas)
- src/classificar.ts (569 linhas)
- src/cliente-cadastro.ts (75 linhas)
- src/composicao.ts (37 linhas)
- src/cores-kit.ts (74 linhas)
- src/corte-envio.ts (175 linhas)
- src/estoque-baixa.ts (181 linhas)
- src/estoque-etiqueta.ts (140 linhas)
- src/firestore.ts (132 linhas)
- src/flags.ts (33 linhas)
- src/ia.ts (93 linhas)
- src/identificacao.ts (74 linhas)
- src/index.ts (447 linhas)
- src/loja-acesso-codigo.ts (320 linhas)
- src/loja-devolucao.ts (37 linhas)
- src/loja-estoque.ts (564 linhas)
- src/loja-midia.ts (65 linhas)
- src/loja-pedido-central.ts (142 linhas)
- src/loja-producao.ts (94 linhas)
- src/loja-rep-conferencia.ts (133 linhas)
- src/loja-simulador.ts (36 linhas)
- src/loja-vitrine.ts (113 linhas)
- src/medida-cadastro.ts (16 linhas)
- src/mov-seguro.ts (49 linhas)
- src/noite.ts (84 linhas)
- src/nomes-produto.ts (64 linhas)
- src/pagamento-costura.ts (149 linhas)
- src/parcial-linha.ts (36 linhas)
- src/parser.ts (344 linhas)
- src/pdf.ts (1899 linhas)
- src/pecas-kit.ts (16 linhas)
- src/pedido-historico.ts (57 linhas)
- src/pedido-lembretes.ts (20 linhas)
- src/permissoes.ts (182 linhas)
- src/pix.ts (62 linhas)
- src/producao-especial.ts (17 linhas)
- src/producao-linha-unica.ts (18 linhas)
- src/produto-visibilidade.ts (145 linhas)
- src/push-send.ts (143 linhas)
- src/reposicao-defeito.ts (409 linhas)
- src/reposicao-etiquetas.ts (35 linhas)
- src/reposicao-seguranca.ts (85 linhas)
- src/reserva-avisos.ts (376 linhas)
- src/romaneio-retorno.ts (320 linhas)
- src/saldo-producao.ts (121 linhas)
- src/senha-hash.ts (33 linhas)
- src/servicos-costura.ts (109 linhas)
- src/sessao-cookie.ts (5 linhas)
- src/sessao.ts (66 linhas)
- src/siteLoja.ts (3 linhas)
- src/siteTemplate.ts (3 linhas)
- src/siteTemplateFull.ts (3 linhas)
- src/tassel.ts (17 linhas)
- src/trava-pcp.ts (8 linhas)
- src/travas-escrita.ts (38 linhas)
- src/venda-valida.ts (17 linhas)
- src/vitrine-regras.ts (40 linhas)

## Telas (web/src/pages)

- Acessos.tsx (781)
- AcessosLoja.tsx (328)
- Atendimento.tsx (4252)
- AuditoriaCatalogo.tsx (19)
- AvisosCorte.tsx (80)
- BannersAba.tsx (100)
- Cadastros.tsx (3555)
- CadastrosLoja.tsx (414)
- CatalogoInterno.tsx (30)
- CategoriasAba.tsx (83)
- CentralPedidos.tsx (22)
- CentralProdutos.tsx (648)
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
- Equipamentos.tsx (120)
- Estoque.tsx (39)
- EstoqueMateriais.tsx (207)
- EstoqueReposicao.tsx (248)
- EstoqueScan.tsx (122)
- EstoqueSyntech.tsx (259)
- EstoqueVisao.tsx (109)
- Expedicao.tsx (159)
- FichaPrograma.tsx (729)
- FioPorCor.tsx (216)
- Fiscal.tsx (447)
- FotosAba.tsx (51)
- Funil.tsx (487)
- GestaoCatalogos.tsx (191)
- GestaoCompras.tsx (41)
- IaAcessos.tsx (138)
- ImagensLoja.tsx (164)
- ImpressaoEtiquetas.tsx (1286)
- Inventario.tsx (169)
- Login.tsx (176)
- LojaPedidos.tsx (317)
- LojasParceiras.tsx (220)
- MateriaPrima.tsx (48)
- MotivosPausa.tsx (133)
- NavegadorCrm.tsx (335)
- NovoPedido.tsx (703)
- NovoPedidoTV.tsx (115)
- OrdensCompra.tsx (592)
- PagamentoCostureiras.tsx (215)
- PaginaInicialAba.tsx (53)
- PainelGestor.tsx (117)
- Passadoria.tsx (35)
- Pcp.tsx (31)
- PedidoDetalhe.tsx (464)
- Pedidos.tsx (148)
- PedidosErp.tsx (551)
- PreparaEntrada.tsx (110)
- Producao.tsx (35)
- ProducaoNecessidade.tsx (221)
- Produtos.tsx (1402)
- RelatorioEstoqueMov.tsx (120)
- RelatorioProducao.tsx (138)
- RelatorioVendas.tsx (176)
- Reposicao.tsx (697)
- ReposicaoUnificada.tsx (42)
- ReservasEstoque.tsx (121)
- ReservasProtegidas.tsx (90)
- Revisao.tsx (64)
- Romaneios.tsx (481)
- RomaneiosTelas.tsx (876)
- SetoresAtendimento.tsx (96)
- SimuladorLoja.tsx (88)
- TodosPedidos.tsx (194)
- Transporte.tsx (203)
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
- components/ConferenciaExpedicaoModal.tsx (409)
- components/CorteNova.tsx (663)
- components/CosturaNova.tsx (477)
- components/CrmPedidoPopup.tsx (108)
- components/DemoMode.tsx (71)
- components/DevolverPedido.tsx (42)
- components/EdicaoLimitadaAba.tsx (161)
- components/EditorEtiquetas.tsx (445)
- components/EncaixeFoto.tsx (105)
- components/EnvioSyntech.tsx (37)
- components/EstoqueScanner.tsx (73)
- components/FichaModelo.tsx (177)
- components/GaleriaModelo.tsx (246)
- components/GerenciadorModelos.tsx (79)
- components/Icon.tsx (103)
- components/InstalarApp.tsx (29)
- components/JanelaPedidoCentral.tsx (299)
- components/Layout.tsx (1174)
- components/LeitorCamera.tsx (62)
- components/LimpezaTestes.tsx (103)
- components/Logo.tsx (41)
- components/MedidasModal.tsx (94)
- components/ModeloCampos.tsx (120)
- components/ModeloLista.tsx (106)
- components/ModelosAgrupados.tsx (120)
- components/MudarRepresentante.tsx (49)
- components/PaginasCategorias.tsx (68)
- components/PassadoriaNova.tsx (612)
- components/PcpNovoPedidoPopup.tsx (89)
- components/PedirValor.tsx (30)
- components/Quadro.tsx (2699)
- components/RefProduto.tsx (30)
- components/ReposicaoDefeito.tsx (292)
- components/RevisaoNova.tsx (509)
- components/ScannerBaixa.tsx (134)
- components/SeparacaoNova.tsx (520)
- components/ServicosCostura.tsx (212)
- components/TVFrame.tsx (34)
- components/TecelagemNova.tsx (866)
- components/TrocarItem.tsx (261)
- components/Vitrine.tsx (117)
- components/charts.tsx (243)
- components/gestaoV3.tsx (297)
- components/parcial-visao.tsx (143)
- ds/Acesso.tsx (229)
- ds/JanelaLiberar.tsx (95)
- ds/JanelaPausa.tsx (104)
- ds/MaisAcoes.tsx (39)
- ds/SessaoInativa.tsx (131)
- ds/Syn.tsx (5)
- ds/dialog.tsx (126)

## Banco

297 migrações em migrations/ (última: 0311_servicos_costura.sql). Tabela → migração: use `grep -l "CREATE TABLE.*nome" migrations/*`.

## Arquivos GERADOS (nunca editar)

- src/siteLoja.ts, src/siteTemplate*.ts ← site/loja.html e site/loja-nova.*
- src/bridgeScript.ts ← bridge/sync.js
