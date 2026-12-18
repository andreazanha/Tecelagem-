// Catálogo de PERMISSÕES DE FUNÇÃO (controle fino de botões/ações) — lado do front.
// As CHAVES aqui têm que bater exatamente com src/permissoes.ts (backend). Rótulo e descrição são
// só para a tela. Função nova = adicionar uma linha aqui e a mesma chave no backend.

export interface FuncaoDef { key: string; label: string; desc?: string }
export interface CategoriaFuncao { id: string; titulo: string; icon: string; funcoes: FuncaoDef[]; pessoal?: boolean }

export const CATEGORIAS_FUNCAO: CategoriaFuncao[] = [
  {
    id: "pedidos", titulo: "Pedidos", icon: "📦", funcoes: [
      { key: "pedido.criar", label: "Criar pedido", desc: "novo pedido" },
      { key: "pedido.editar", label: "Editar pedido" },
      { key: "pedido.excluir", label: "Excluir pedido", desc: "apagar" },
      { key: "pedido.importar", label: "Importar por PDF" },
      { key: "pedido.etiquetas", label: "Imprimir etiquetas" },
    ],
  },
  {
    id: "producao", titulo: "Produção", icon: "🏭", funcoes: [
      { key: "producao.iniciar", label: "Iniciar produção" },
      { key: "producao.finalizar", label: "Finalizar etapa" },
      { key: "producao.enviar", label: "Enviar p/ próximo setor" },
      { key: "producao.voltar", label: "Voltar etapa" },
      { key: "producao.defeito", label: "Marcar defeito" },
      { key: "producao.devolver", label: "Devolver com defeito" },
      { key: "producao.prioridade", label: "Definir prioridade / urgente" },
      { key: "producao.desmembrar", label: "Desmembrar produção" },
      { key: "producao.revisadora", label: "Escolher revisadora" },
      { key: "producao.historico", label: "Ver histórico" },
    ],
  },
  {
    id: "estoque", titulo: "Estoque", icon: "📊", funcoes: [
      { key: "estoque.entrada", label: "Matéria-prima: dar entrada de fios e materiais" },
      { key: "estoque.saida", label: "Dar saída / baixa" },
      { key: "estoque.ajuste", label: "Ajustar estoque" },
      { key: "estoque.aprovar_reposicao", label: "Aprovar reposição (gerar OP)" },
      { key: "estoque.criar_reposicao", label: "Reposição: criar reposição" },
      { key: "reposicao.acompanhar", label: "Reposição: acompanhar reposições" },
      { key: "reposicao.consultar", label: "Reposição: consultar estoque (necessidade e o que produzir)" },
      { key: "reposicao.minimos", label: "Reposição: definir estoque mínimo e ideal" },
      { key: "reposicao.sugestao", label: "Reposição: gerar sugestão de reposição" },
      { key: "reposicao.nova", label: "Reposição: nova reposição (ordem de produção do estoque)" },
      { key: "reposicao.lancar_pronto", label: "Reposição: dar entrada no estoque (lançar estoque pronto)" },
      { key: "reposicao.etiquetas", label: "Reposição: imprimir etiquetas" },
      { key: "reposicao.historico", label: "Reposição: consultar histórico" },
      { key: "reposicao.syntech", label: "Reposição: gerenciar a integração com o Syntech (ligar/desligar)" },
    ],
  },
  {
    id: "expedicao", titulo: "Expedição", icon: "🚚", funcoes: [
      { key: "expedicao.fase", label: "Alterar fase / status de entrega" },
      { key: "expedicao.romaneio", label: "Gerar romaneio" },
      { key: "expedicao.etiquetas", label: "Imprimir etiquetas" },
    ],
  },
  {
    id: "fiscal", titulo: "Fiscal", icon: "🧾", funcoes: [
      { key: "fiscal.frete", label: "Cotar frete" },
      { key: "fiscal.nf", label: "Marcar NF emitida" },
    ],
  },
  {
    id: "crm", titulo: "CRM / Atendimento", icon: "🤝", funcoes: [
      { key: "clientes.aprovar", label: "Clientes da loja: aprovar cadastro e criar acesso" },
      { key: "clientes.editar", label: "Central do Cliente: editar o cadastro", desc: "botão Editar cadastro da ficha do cliente" },
      { key: "clientes.observacoes", label: "Central do Cliente: observações internas", desc: "ver e escrever as anotações internas do cliente" },
      { key: "clientes.acessos", label: "Central do Cliente: acessos às lojas", desc: "senha, bloqueio e instruções de acesso do cliente" },
      { key: "crm.assumir", label: "Assumir / puxar conversa" },
      { key: "crm.transferir", label: "Transferir p/ setor" },
      { key: "crm.encerrar", label: "Encerrar / reabrir" },
      { key: "crm.nota", label: "Adicionar nota" },
      { key: "crm.mover", label: "Mover no funil" },
      { key: "crm.excluir_msg", label: "Excluir mensagem" },
      { key: "crm.nova", label: "Nova conversa" },
      { key: "crm.campanha", label: "Criar / agendar campanha" },
      { key: "vendedor.interno", label: "Vendedor interno (dono de carteira)", desc: "pode ser responsável por clientes e recebe o pop-up quando o cliente faz pedido" },
    ],
  },
  {
    id: "relatorios", titulo: "Relatórios", icon: "📈", funcoes: [
      { key: "relatorio.acessar", label: "Acessar relatórios" },
      { key: "relatorio.exportar", label: "Exportar Excel" },
    ],
  },
  {
    id: "cadastros", titulo: "Cadastros", icon: "🗂️", funcoes: [
      { key: "cadastro.produtos", label: "Produtos" },
      { key: "cadastro.fios", label: "Fios & cores" },
      { key: "cadastro.tamanhos", label: "Tamanhos" },
      { key: "cadastro.materiais", label: "Materiais" },
      { key: "cadastro.fornecedores", label: "Fornecedores" },
      { key: "cadastro.operadores", label: "Operadores" },
    ],
  },
  {
    id: "pcp", titulo: "PCP", icon: "📋", funcoes: [
      { key: "pcp.liberar", label: "Liberar pedido bloqueado", desc: "tirar o cadeado p/ a Tecelagem" },
      { key: "pedido.trocar_item", label: "Trocar item de pedido já impresso (Separação)", desc: "trocar um item do pedido do catálogo que ainda não foi ao Syntech; desfaz a bipagem e pede nova etiqueta" },
      { key: "fichas.aprovar", label: "Ficha técnica: aprovar a ficha e a composição", desc: "só a ficha aprovada vale na produção e nas etiquetas; o administrador também pode aprovar" },
      { key: "loja.conferir", label: "Pedidos do catálogo: conferir, devolver e liberar", desc: "abre PCP › Pedidos Catálogo para ver, devolver ao representante e liberar o envio ao Syntech" },
      { key: "central.valores", label: "Central de Pedidos: ver valores", desc: "valores dos pedidos, preços e totais na lista e na janela do pedido" },
      { key: "central.financeiro", label: "Central de Pedidos: ver o financeiro do pedido", desc: "aba Financeiro da janela do pedido (nota fiscal, faturamento, pagamento)" },
      { key: "central.historico", label: "Central de Pedidos: consultar o histórico", desc: "linha do tempo do pedido" },
      { key: "central.lembretes", label: "Central de Pedidos: gerenciar lembretes", desc: "criar, editar, concluir e reabrir lembretes do pedido" },
      { key: "central.imprimir", label: "Central de Pedidos: imprimir documentos", desc: "PDF de produção e PDF do cliente" },
      { key: "central.cancelar", label: "Central de Pedidos: cancelar pedido", desc: "cancela o pedido do catálogo (ele continua visível como cancelado)" },
      { key: "central.reenviar", label: "Central de Pedidos: reenviar ao Syntech", desc: "tentar de novo / reenviar o pedido ao Syntech" },
      { key: "central.alterar_rep", label: "Central de Pedidos: mudar o representante", desc: "troca o representante do pedido" },
      { key: "central.previsao", label: "Central de Pedidos: alterar a previsão de entrega", desc: "muda a data de entrega do pedido" },
      { key: "central.autorizar", label: "Central de Pedidos: gerar senha de autorização", desc: "gera a senha de uso único que libera uma troca crítica (ex.: forma de pagamento)" },
      { key: "compras.ordem", label: "Criar ordem de compra de insumos", desc: "ver as compras sugeridas e criar a ordem (entra como 'aguardando aprovação')" },
      { key: "compras.aprovar", label: "Aprovar ordem de compra", desc: "o gestor edita, aprova e aí a ordem é enviada pro fornecedor no WhatsApp" },
    ],
  },
  {
    id: "gestao_catalogos", titulo: "Gestão de Catálogos (pessoa a pessoa)", icon: "🗂️", pessoal: true, funcoes: [
      { key: "catalogo.acesso_integral", label: "Acesso integral ao catálogo", desc: "no Catálogo Interno vê também exclusivos e private label (ver não dá direito de vender)" },
      { key: "catalogo.alterar", label: "Alterar o catálogo", desc: "mudar visibilidade, agrupamento, fotos e página inicial" },
      { key: "catalogo.publicar", label: "Publicar no catálogo", desc: "liberar produto novo e publicar ou programar Edição Limitada" },
      { key: "catalogo.liberar", label: "Liberar produto para cliente ou representante", desc: "autorizar quem compra um exclusivo" },
    ],
  },
  {
    id: "admin", titulo: "Administração", icon: "🔐", funcoes: [
      { key: "admin.usuarios", label: "Cadastrar / editar usuários" },
      { key: "admin.setores", label: "Cadastrar / editar setores" },
      { key: "admin.permissoes", label: "Alterar permissões" },
    ],
  },
];

// Todas as chaves (para "Marcar TUDO").
export const TODAS_FUNCOES: string[] = CATEGORIAS_FUNCAO.filter((c) => !c.pessoal).flatMap((c) => c.funcoes.map((f) => f.key));

// Setor → chaves de tela (espelha src/permissoes.ts). Usado para pré-preencher o acesso de um
// usuário legado a partir das telas que ele já enxerga, para que salvar NÃO tire acesso dele.
export const SETOR_PAGINAS: Record<string, string[]> = {
  tecelagem: ["producao"],
  passadoria: ["passadoria"],
  corte: ["corte"],
  costura: ["costura"],
  revisao: ["revisao"],
  estoque: ["estoque"],
  expedicao: ["expedicao"],
  transporte: ["transporte"],
  fiscal: ["fiscal"],
  crm: ["atendimento", "comercial"],
  pcp: [],
};

// Telas gerais (não pertencem a um setor) — controladas por checkbox no cadastro do usuário e
// derivam direto em usuarios.paginas. Setores (produção/fiscal/expedição/estoque/crm) são tratados
// à parte, com ver/editar.
export const TELAS_GERAIS: { key: string; label: string; tv?: boolean }[] = [
  { key: "pedidos", label: "Pedidos" },
  { key: "todos-pedidos", label: "Todos os Pedidos" },
  { key: "produtos", label: "Produtos" },
  { key: "catalogo", label: "Catálogo de produtos" },
  { key: "romaneios", label: "Romaneios" },
  { key: "representantes", label: "Representantes" },
  { key: "vendas-dashboard", label: "Vendas (Dashboard)" },
  { key: "treinar-ia", label: "Treinar a IA (Big)" },
  { key: "atendimento-gestor", label: "Atendimento — Gestor" },
  { key: "transporte", label: "Transporte" },
  { key: "cadastros", label: "Cadastros" },
  { key: "tv-dashboard", label: "Painel TV (Dashboard)", tv: true },
  { key: "tv-tecelagem", label: "TV Tecelagem", tv: true },
  { key: "tv-costura", label: "TV Costura", tv: true },
  { key: "tv-revisao", label: "TV Revisão", tv: true },
  { key: "tv-novo-pedido", label: "TV Novo Pedido", tv: true },
];

// ── TELAS organizadas na MESMA ORDEM do menu do sistema (tela Usuários e acessos › Acesso às telas) ──
// Cada chave aparece UMA vez (uma tela com vários atalhos no menu vale uma permissão só); "abre" lista o que ela abre.
// `setor`: a tela vem do ACESSO AO SETOR (Visualizar) e não de um marcador avulso — mesma regra de src/permissoes.ts.
export interface TelaDef { key: string; label: string; abre?: string; setor?: string }
export interface GrupoTelas { id: string; titulo: string; telas: TelaDef[] }
export const TELAS_POR_MENU: GrupoTelas[] = [
  { id: "crm", titulo: "CRM", telas: [
    { key: "atendimento", label: "Atendimento (CRM)", abre: "CRM Funil + WhatsApp, Navegador CRM", setor: "crm" },
    { key: "atendimento-gestor", label: "Atendimento — Gestor", abre: "Painel do Gestor, Setores do Atendimento" },
    { key: "treinar-ia", label: "Treinar a Big (IA)" },
    { key: "vendas-dashboard", label: "Vendas (Dashboard)" },
  ] },
  { id: "comercial", titulo: "Comercial", telas: [
    { key: "comercial", label: "Comercial", abre: "Clientes, Lojas Parceiras, Cadastros da Loja, Representantes", setor: "crm" },
    { key: "representantes", label: "Representantes", abre: "Representantes, Cadastros da Loja, Área do representante" },
  ] },
  { id: "producao", titulo: "Produção", telas: [
    { key: "producao", label: "Tecelagem", abre: "Tecelagem, Ficha Técnica de Programa", setor: "tecelagem" },
    { key: "passadoria", label: "Passadoria", setor: "passadoria" },
    { key: "corte", label: "Corte", setor: "corte" },
    { key: "costura", label: "Costura", setor: "costura" },
    { key: "revisao", label: "Revisão", setor: "revisao" },
    { key: "expedicao", label: "Expedição", abre: "Expedição, Impressão de etiquetas", setor: "expedicao" },
    { key: "fiscal", label: "Fiscal", setor: "fiscal" },
    { key: "transporte", label: "Transporte" },
    { key: "estoque", label: "Estoque / Separação Pronta Entrega", abre: "Separação, Matéria-prima, Entrada e saída", setor: "estoque" },
    { key: "todos-pedidos", label: "Todos os Pedidos", abre: "Todos os Pedidos, Relatório de vendas" },
  ] },
  { id: "pcp", titulo: "PCP e Estoque", telas: [
    { key: "pedidos", label: "Pedidos", abre: "Central de Pedidos e Produção, Aprovação Tecelagem, Criar pedido, Visão de estoque, Estoque Syntech, Inventário, Reposição, Catálogo Interno" },
    { key: "romaneios", label: "Romaneios" },
  ] },
  { id: "produtos", titulo: "Produtos e Cadastros", telas: [
    { key: "cadastros", label: "Cadastros", abre: "Cadastro de produtos e tamanhos, Fios, Materiais, Fornecedores, Central de Produtos, Matéria-prima" },
    { key: "produtos", label: "Produtos", abre: "Central de Produtos, Ficha Técnica, Histórico" },
    { key: "catalogo", label: "Catálogo de produtos", abre: "Usado só pelo servidor (catálogo)" },
  ] },
  { id: "tv", titulo: "Painéis de TV", telas: [
    { key: "tv-dashboard", label: "Painel TV (Dashboard)" },
    { key: "tv-tecelagem", label: "TV Tecelagem" },
    { key: "tv-costura", label: "TV Costura" },
    { key: "tv-revisao", label: "TV Revisão" },
    { key: "tv-novo-pedido", label: "TV Novo Pedido" },
  ] },
];

// Funções que merecem confirmação extra quando concedidas em massa.
export const FUNCOES_SENSIVEIS = new Set<string>([
  "pedido.excluir", "estoque.ajuste", "estoque.saida", "compras.aprovar", "admin.usuarios", "admin.setores", "admin.permissoes", "pcp.liberar", "reposicao.syntech", "clientes.aprovar", "clientes.editar", "clientes.observacoes", "clientes.acessos",
]);

// Funções da Reposição de estoque (menu aparece para quem tiver QUALQUER uma; cada aba/botão exige a sua).
export const FUNCOES_REPOSICAO = [
  "reposicao.acompanhar", "reposicao.consultar", "reposicao.minimos", "reposicao.sugestao", "reposicao.nova",
  "estoque.criar_reposicao", "estoque.aprovar_reposicao", "reposicao.lancar_pronto", "reposicao.etiquetas", "reposicao.historico", "reposicao.syntech",
];

// Funções que fazem a aba "Acompanhar" aparecer: cada uma libera a sua parte da MESMA tela e tem que funcionar sozinha.
export const FUNCOES_ABA_ACOMPANHAR = ["reposicao.acompanhar", "reposicao.nova", "reposicao.lancar_pronto", "reposicao.etiquetas", "reposicao.historico", "reposicao.syntech"];
