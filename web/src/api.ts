import { getUser, getToken, setToken } from "./auth";
import { dialog } from "./ds/dialog";
// Nome do usuário logado (para auditoria: quem gerou / quem deu retorno).
const quemSou = () => getUser()?.nome || undefined;

// Cabeçalho do crachá (token de sessão): vai em TODA chamada; o servidor usa pra saber quem é a
// pessoa com segurança. Sem token (não logado) manda vazio — o servidor então nega o que é sensível.
function authHeaders(): Record<string, string> {
  const t = getToken();
  return t ? { Authorization: `Bearer ${t}` } : {};
}

// Wrapper de fetch: injeta o token automaticamente em TODA chamada a /api (mesma origem). Assim
// nenhuma rota fica sem crachá por esquecimento — o backend consegue validar permissão em qualquer
// endpoint sem quebrar quem chamava com fetch "cru". Só adiciona o Authorization em URLs locais
// (relativas ou da própria origem), nunca em endpoints externos (não vaza o token).
const _nativeFetch: typeof globalThis.fetch = globalThis.fetch.bind(globalThis);
function fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
  const local = url.startsWith("/") || (typeof location !== "undefined" && url.startsWith(location.origin));
  if (!local) return _nativeFetch(input, init);
  const headers = { ...(init?.headers as Record<string, string> | undefined), ...authHeaders() };
  return _nativeFetch(input, { ...init, headers });
}

// Atalho para POST com corpo JSON (usado nas rotas de produtos/insumos).
const jsonPost = (url: string, body: unknown) =>
  fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...authHeaders() }, body: JSON.stringify(body) });

export interface PedidoItem {
  id?: string;
  produto: string;
  ref?: string | null;
  cor_grade?: string | null;
  tamanho?: string | null;
  qtd: number;
  parte: string;
  kit?: boolean; // marcado como kit (pronta-entrega / estoque)
  origem?: string | null; // número do pedido de origem (OP que junta vários)
  origem_cliente?: string | null; // cliente do pedido de origem (p/ desmembrar mostrar o cliente)
  valor_unit?: number; // preço de venda unitário (qtd × valor_unit = total do item)
}

export interface Pedido {
  id: string;
  numero_erp?: string | null;
  cliente_nome: string; cliente_fantasia?: string | null; cliente_razao?: string | null; cliente_cod?: string | null; cliente_doc?: string | null;
  vendedor?: string | null;
  codigo_terceiro?: string | null;
  codigo_pai?: string | null;
  tipo: string;
  entrega_pe?: string | null;
  data_pedido?: string | null;
  data_entrega?: string | null;
  data_tecelagem?: string | null;
  observacao?: string | null;
  pdf_key?: string | null;
  status: string;
  created_at: string;
  itens?: number | PedidoItem[];
  pecas?: number;
}

export interface NovoPedidoBody {
  numero_erp?: string;
  cliente_nome: string; cliente_fantasia?: string | null; cliente_razao?: string | null; cliente_cod?: string | null; cliente_doc?: string | null;
  cliente_cnpj?: string;
  cliente_cidade?: string;
  cliente_uf?: string;
  cliente_fone?: string;
  vendedor?: string;
  codigo_terceiro?: string;
  tipo: string;
  entrega_pe?: string | null;
  reposicao?: boolean;
  data_pedido?: string;
  data_entrega?: string;
  data_tecelagem?: string;
  observacao?: string;
  itens: PedidoItem[];
}

export interface Modelo {
  nome: string;
  parte: number; // 1 ou 2
  ref?: string | null;
  composicao?: string | null; // '100% POLIÉSTER' | '100% ACRÍLICO' | '100% ALGODÃO' | ''
  tassel_peseira?: number; // qtd de tassel (peseira) por peça
  tassel_almofada?: number; // qtd de tassel (almofada) por peça
  etiqueta_colar?: number; // 1 = usa etiqueta de colar (nome·tamanho·cor)
  pronta_entrega?: number; // 1 = modelo é PRONTA ENTREGA (ex.: Manta Lumi), além dos "KIT"
}

export const COMPOSICOES = ["", "100% POLIÉSTER", "100% ACRÍLICO", "100% ALGODÃO"];

export interface Cor {
  nome: string;
  hex?: string | null; // cor visual da bolinha do PDF (ex.: #7a5230)
  foto_key?: string | null; // se tiver foto da cor (amostra real)
  codigo?: string | null; // código da cor (fio)
  fio_id?: string | null; // tipo de fio vinculado
  fio_nome?: string | null; // nome do tipo de fio
  fornecedor_id?: string | null; // fornecedor (via tipo de fio)
  fornecedor_nome?: string | null;
  saldo?: number; // estoque de fio dessa cor, em kg
}

// Detalhe de um produto/modelo: além dos dados básicos, as cores selecionadas
// e os tamanhos com peso (kg de fio por peça) e tempo (min de produção).
export interface ModeloMaterial {
  tamanho: string;
  material_id: string;
  quantidade: number | null;
  categoria?: string;
  nome?: string;
  unidade?: string | null;
  cor?: string | null;
  codigo?: string | null;
  variacao?: string | null;  // variação do material (tamanho do material)
  cor_produto?: string | null; // cor do tricô (produto) ligada a este material — zíper
  extra?: string | null;     // JSON dos campos do material
  preco?: number | null;     // custo unitário do material/fio
  obs?: string | null;
  status?: string | null;    // ativo|inativo
  fonte?: string | null;     // material|fio
}
export interface Colecao {
  id: string;
  nome: string;
  ordem: number;
  produtos?: number;
}
export interface ColecaoProduto {
  modelo_nome: string;
  fio_id: string | null;
  fio_nome?: string | null;
  ref?: string | null;
  parte?: number;
  composicao?: string | null;
}
// Combinação de cores de um produto: o NOME é a cor do pedido; guias = GFx → cor.
export interface Combinacao { nome: string; guias: { guia: string; cor: string }[] }
export interface ModeloDetalhe extends Modelo {
  cores: string[];
  tamanhos: { tamanho: string; peso: number | null; tempo: number | null }[];
  materiais: ModeloMaterial[];
  combinacoes?: Combinacao[];
}

export interface TipoFio {
  id: string;
  nome: string;
  cor?: string | null;
  preco?: number | null; // custo por kg
  fornecedor_id: string | null;
  fornecedor_nome?: string | null;
}

export interface Tamanho {
  id: string;
  nome: string;
  ordem: number;
}

// Materiais (insumos). Categorias agora são CADASTRÁVEIS (slug livre).
export type MaterialCategoria = string;
export interface MaterialCategoriaDef {
  id: string;
  slug: string;
  nome: string;
  cor?: string | null;
  icone?: string | null;
  ordem: number;
  usa_cor?: number; // 1 = materiais desta categoria têm campo "Cor" (ex.: gráfica/etiqueta)
  itens?: number; // quantos materiais nessa categoria
}
export interface Material {
  id: string;
  categoria: MaterialCategoria;
  nome: string;
  tamanho?: string | null;
  fornecedor_id?: string | null;
  fornecedor_nome?: string | null;
  cor?: string | null;
  cor_hex?: string | null;
  codigo?: string | null;
  unidade?: string | null;   // un|cm|kg|m
  preco?: number | null;     // custo por unidade
  saldo?: number;            // estoque atual (unidade base)
  caixas?: number;           // contagem de caixas (independente da unidade base)
  minimo?: number;           // estoque mínimo (dispara compra)
  codigo_interno?: string | null; // SKU interno
  status?: string | null;    // ativo|inativo
  obs?: string | null;       // observações
  extra?: string | null;     // JSON dos campos específicos do tipo
}
// Mapa de refil: dada a medida do produto, qual refil usar (NULL = sem refil).
export interface RefilMapa {
  medida_produto: string;
  medida_refil: string | null;
}
// Resultado do "colar em massa" (uma linha = um registro).
export interface BulkResult {
  total: number;
  criados: number;
  ignorados: number;
  sem_senha?: number; // só operadores
  ids: string[];      // ids dos registros CRIADOS (para desfazer)
}
// Sugestão de compra: material com saldo abaixo do mínimo.
export interface CompraSugestao extends Material {
  faltam: number;
}

// Ordem de compra persistida (fluxo de aprovação do gestor).
export type OrdemCompraStatus = "aguardando_aprovacao" | "cotando" | "compra_efetuada" | "aprovada" | "enviada" | "recusada" | "recebida_parcial" | "recebida";
export interface OrdemCompraItemIn {
  material_id?: string | null; nome: string; codigo?: string | null;
  tamanho?: string | null; cor?: string | null; unidade?: string | null;
  saldo?: number | null; minimo?: number | null;
  qtd: number; preco?: number | null;
}
export interface OrdemCompra {
  id: string; numero: string; fornecedor_id: string | null; fornecedor_nome: string | null;
  status: OrdemCompraStatus; total: number; obs: string | null; forma_pagamento: string | null; data_entrega: string | null;
  criado_por_id: string | null; criado_por_nome: string | null; criado_em: string;
  aprovado_por_id: string | null; aprovado_por_nome: string | null; aprovado_em: string | null;
  enviado_em: string | null; erro: string | null; n_itens?: number;
}
export interface OrdemCompraItemRow {
  id: string; ordem_id: string; material_id: string | null; nome: string | null;
  codigo: string | null; tamanho: string | null; cor: string | null; unidade: string | null;
  saldo: number | null; minimo: number | null;
  qtd: number; preco: number; ordem: number; recebido?: number;
  mat_tamanho?: string | null; mat_cor?: string | null; mat_codigo?: string | null; // dados atuais do material
}
export interface OrdemCompraDetalhe extends OrdemCompra {
  empresa: { nome?: string; cnpj?: string; endereco?: string; telefone?: string; email?: string };
  fornecedor: { nome?: string; contato?: string; telefone?: string; email?: string; cnpj?: string };
  fornecedor_json?: string | null; empresa_json?: string | null;
  itens: OrdemCompraItemRow[];
}

// Catálogo de produtos espelhado do ERP
export interface CatalogoCor { numero?: number | string; nome?: string; hex?: string }
export interface CatalogoProduto {
  ref: string; nome: string | null; unidade: string | null; classe: string | null; grupo: string | null;
  preco_atacado: number | null; preco_varejo: number | null;
  preco_atacado_promo: number | null; preco_varejo_promo: number | null;
  estoque_geral: number | null; inativo: number; cores: string | null; tamanhos: string | null;
  saldo: number; atualizado_em: string;
}
export interface CatalogoResposta { fotos_base: string; grupos: string[]; itens: CatalogoProduto[] }

export interface Tassel {
  cor: string;
  tamanho: string; // G | P | ...
  valor: number; // mão de obra por tassel
}

export interface Prestador {
  id?: string;
  nome: string;
  telefone?: string | null;
  servico?: string | null; // tassel | costura | outro (motor de romaneio/pagamento)
  obs?: string | null;
  pix?: string | null; // chave Pix (recibo de pagamento)
  cidade?: string | null; // cidade do recebedor (BR Code Pix)
  tipo?: string | null; // Costureira | Tassel | Terceirizado | Prestador | Outro (gestão)
  setor?: string | null; // setor relacionado (id do setor)
  email?: string | null;
  ativo?: boolean;
}

export interface Costura {
  nome: string;
  valor: number;
  agrupamento?: string; // peseira_manta | almofada_capa | todas
  cliente_id?: string | null; cliente_nome?: string | null; natureza?: string; aplicacao?: string; ativo?: number; substitui?: string | null; produtos?: number;
}
export type Pendencia = { ref: string; nome: string; tamanhos: string[]; qtd: number; motivo: string };
export type ProdutoServicos = { tamanhos?: string[]; porTamanho?: { tamanho: string; nome: string; valor: number | null }[]; isento?: boolean; tipo?: string | null; clientes?: string | null; pedidos?: string | null; ref: string; nome: string | null; servicos: { nome: string; valor: number | null }[] };
export type CorrecaoDados = { produtos?: { ref: string; produto: string; tamanho: string; qtd: number }[]; numero: string; cliente: string | null; costureira: string | null; total_pecas: number; servicos: { nome: string; qtd: number; valorUnit: number }[]; total_valor: number; pago: boolean; podeFinanceiro: boolean; historico: { antes_valor: number; depois_valor: number; motivo: string; usuario: string | null; financeiro: string | null; criado_em: string }[] };

// Setor + contagens/nomes (tela de Acessos). `usuarios` = do setor (setor principal).
export interface SetorRow {
  id: string;
  nome: string;
  ativo: boolean;
  ordem: number;
  temTela: boolean;
  usuarios: number;
  usuarios_nomes: string[];
  usuarios_principal_nomes?: string[];
  usuarios_acesso_nomes?: string[];
  prestadores?: number;
  prestadores_nomes?: string[];
}

// CRM — cadastro de cliente enriquecido + estatísticas.
export interface ClienteCrm {
  id: string;
  telefone?: string | null;
  apelidos?: string[]; // nomes usados nas conversas do WhatsApp deste cliente (só pra busca)
  telefones?: string[];
  nome: string;
  contato?: string | null;
  whatsapp?: string | null;
  email?: string | null;
  cidade?: string | null;
  uf?: string | null;
  cnpj?: string | null;
  representante?: string | null;
  instagram?: string | null;
  observacao?: string | null;
  bloqueado?: number | boolean | null;
  nascimento?: string | null;
  loja_regiao?: string | null;     // 'sul' | 'norte' — região de preço na loja B2B
  loja_prazos?: string | null;     // formas de pagamento liberadas no catálogo (códigos separados por vírgula)
  loja_cod_prazo?: string | null;  // forma única do cadastro (vale quando não há lista)
  origem?: string | null;          // 'syntech' = veio da ponte; 'loja' = cadastro online
  codigo_erp?: string | null;      // código do cliente no Syntech (preenchido pela ponte)
  fantasia?: string | null;        // nome fantasia (do Syntech); a razão social vem em razao_social
  created_at?: string | null;
  ultimo_faturamento?: string | null;
  razao_social?: string | null;
  cnpj_situacao?: string | null;   // situação cadastral na Receita: ATIVA / BAIXADA / INAPTA / SUSPENSA / NÃO ENCONTRADO
  cnpj_checado_em?: string | null;
  prospectado_em?: string | null;  // data da última prospecção/reativação (marcado ao criar a campanha)
  vendedor_interno?: string | null;        // usuarios.id (Etapa 6) — NÃO é o representante comercial
  vendedor_interno_nome?: string | null;   // nome do vendedor interno (derivado no servidor)
  pedidos?: number;
  total?: number;
  ultima?: string | null;
  ticket?: number;
}
export interface CrmNotificacao {
  id: string; pedido_id: string | null; cliente_id: string | null; numero_erp: string | null; cliente_nome: string | null; cliente_fantasia?: string | null; cliente_razao?: string | null; cliente_cod?: string | null; cliente_doc?: string | null;
  representante: string | null; valor_total: number | null; pecas: number | null;
  recebido_em: string | null; criado_em: string; visto_em?: string | null;
}
export interface ClientePedido {
  id: string;
  numero: string | null;
  data: string | null;
  valor: number;
  situacao: string;
}
// Central do Cliente (GET /api/clientes/:id/central). Campos nulos = sem permissão ou sem dado.
export interface CentralCliente {
  cap: { editar: boolean; observacoes: boolean; acessos: boolean; valores: boolean; financeiro: boolean };
  cadastro: Record<string, string | number | null> & { id: string; nome: string };
  indicadores: { disponivel: boolean; total: number | null; pedidos: number; ticket: number | null; ultima: string | null; em_andamento: number; dias_sem_comprar: number | null; valores_ocultos: boolean };
  pedidos: { numero: string; data_compra: string; data_nf: string; pecas: number; valor: number | null; forma: string; situacao: string; etapa: string; syntech: boolean; pedido_id?: string; origem?: string; representante?: string; previsao?: string }[];
  conversas: { id: string; nome: string | null; setor: string | null; estado: string | null; responsavel: string | null; telefone: string | null; ultima_in_em: string | null; ultima_out_em: string | null; atualizado_em: string | null }[];
  acessos: { tem_senha: boolean; senha_temporaria: boolean; senha_atualizada_em: string | null; bloqueado: boolean; loja_status: string; ultimo_acesso: string | null; tabela_precos: string | null; prazos: string; documento_ok: boolean } | null;
  financeiro: { titulos_sincronizados: boolean; aviso: string; formas: string[]; faturado_total: number | null; notas: { numero: string; data_nf: string; valor: number | null; forma: string }[] } | null;
}
export interface ClienteFicha extends ClienteCrm {
  kpis: { total: number; pedidos: number; ticket: number; ultima: string | null };
  compras: { numero: string; data_compra: string; data_nf: string; pecas: number; valor: number; forma: string; situacao: string; etapa: string; syntech: boolean }[];
}

// ── CRM Funil de vendas ──────────────────────────────────────────────────────
export type FunilEtapa =
  | "atendimento" | "reativacao" | "prospeccao-enviada" | "catalogo-recebido"
  | "novo-lead" | "primeiro-contato" | "negociacao" | "aguardando-retorno"
  | "pos-venda" | "ativo" | "inativo" | "perdido";
export interface FunilCardBase { conversa_id?: string | null }
export interface FunilCard extends FunilCardBase {
  id: string;
  cliente_fantasia?: string | null; cliente_razao?: string | null;
  cliente_id: string | null;
  nome: string;
  cidade: string | null;
  uf: string | null;
  whatsapp: string | null;
  etapa: FunilEtapa;
  responsavel: string | null;
  valor_estimado: number | null;
  probabilidade: number | null;
  retorno_em: string | null;
  motivo_perdido: string | null;
  tentativas: number;
  diasParado: number;
  proxTarefa: { titulo: string; vence_em: string | null } | null;
  semTarefa: boolean;
  alerta: boolean;
  vermelho: boolean;
  retornoVencido: boolean;
  diasSemComprar: number | null;
  faixa: string | null;
}
// ── Robô de atendimento (WhatsApp) ───────────────────────────────────────────
export interface AtendColuna { id: string; label: string; cor: string; custom?: boolean }
export interface AtendConversa {
  id: string; telefone: string; nome: string | null; razao_social?: string | null; estado: string; coluna: string;
  setor: string | null; cnpj: string | null; cidade: string | null; uf: string | null;
  lojista: number | null; cliente_id?: string | null; responsavel: string | null; atualizado_em: string; ultima_in_em?: string | null; ultima_out_em?: string | null; encerrado_em?: string | null; coluna_manual?: string | null; ultima_msg: string | null;
  tipo: string | null; representante: string | null; origem: string | null; contato_nome: string | null; autorizado: number | null; interessado: number | null;
  funil_etapa?: string | null; lembrete?: number | null; silenciado?: number | null; agendado_ia?: number | null; agendado_enviado?: number | null; agendado_msg?: string | null; foto_url?: string | null; status_cliente?: string | null;
  remarket_em?: number | null; remarket_enviado?: number | null; transferido?: number | null;
}
export interface AtendMensagem { id: string; direcao: "in" | "out"; autor: string | null; tipo: string; texto: string | null; responder_texto?: string | null; responder_id?: string | null; arquivo_url?: string | null; status?: string | null; criado_em: string }
export interface ArqRapido { id: string; nome: string; nomeArq: string; key: string; ct: string; tamanho: number }
// Resposta pronta = atalho de texto; opcionalmente com um anexo (foto/arquivo) salvo no R2.
export interface RespostaPronta { titulo: string; texto: string; arquivo_key?: string; arquivo_nome?: string; arquivo_ct?: string }
export interface AtendBoard { colunas: AtendColuna[]; conversas: AtendConversa[] }
export interface AtendConversaDetalhe extends AtendConversa { card_id: string | null; nao_perturbe: number | null; razao_social?: string | null; bloqueado?: number | null; interesses: string[]; pedidos_resumo: { nome: string; qtd: number; total: number; ultima: string | null } | null; mensagens: AtendMensagem[] }
export interface AtendResposta { conversa_id: string; estado: string; coluna: string; respostas: { tipo: string; texto: string }[]; notificarHumano: boolean }
export interface ZapiConfig { zapi_base: string; zapi_instance?: string; zapi_token?: string; zapi_client_token?: string; zapi_instance_configurado: boolean; zapi_token_configurado: boolean; zapi_client_token_configurado: boolean; zapi_ativo: boolean; numero_whatsapp: string; atendimento_ativo: boolean; atendimento_ia: boolean; avisos_pedido_ativo: boolean; equipe_numeros: string; ia_prompt: string; ia_prompt_padrao: string; catalogo_url: string; catalogo_senha?: string; catalogo_senha_configurada: boolean; catalogo_msg: string; catalogo_varejo_url: string; catalogo_varejo_senha?: string; catalogo_varejo_senha_configurada: boolean; catalogo_varejo_msg: string; catalogo_varejo_msg_padrao: string; atend_hora_ini: string; atend_hora_fim: string; atend_domingo: boolean; followup_ativo: boolean; followup_hora_ini: string; followup_hora_fim: string; followup_domingo: boolean; followup_ia: boolean; pos_venda_ativo: boolean; pos_venda_dias: string; recompra_ativo: boolean; recompra_dias: string; reativacao_ativo: boolean; reativacao_dias: string; reativacao_limite: string; reativacao_intervalo_seg: string; reativacao_msg: string; reativacao_msg_padrao: string; aniversario_ativo: boolean; aniversario_msg: string; aniversario_msg_padrao: string; remarket_horas: string; remarket_msg: string; remarket_msg_padrao: string; encerramento_msg: string; encerramento_msg_padrao: string; encerramento_ativo: boolean; fechar_inativos_ativo: boolean; reservas_ativo: boolean; pcp_popup_ativo: boolean; pcp_popup_usuarios: string; crm_popup_ativo: boolean; aviso_carrinho_ativo: boolean; aviso_carrinho_minutos: string; reserva_janela_minutos: string; envio_hora_ini: string; envio_hora_fim: string; desc_el_pct: string; wa_teste_numero: string; catalogo_evento_token?: string; catalogo_evento_token_configurado: boolean; catalogo_evento_url: string; catalogo_log_url: string; webhook_url: string }

export interface FunilResumo { parados: number; semTarefa: number; retornos: number; alertas: number }
export interface FunilBoard { etapas: FunilEtapa[]; cards: FunilCard[]; resumo: FunilResumo }
export interface FunilTarefa { id: string; titulo: string; vence_em: string | null; responsavel: string | null; feita: number; criado_em: string; feito_em: string | null }
export interface FunilEvento { id: string; tipo: string; texto: string | null; autor: string | null; criado_em: string }
export interface FunilCardDetalhe extends Omit<FunilCard, "diasParado" | "proxTarefa" | "semTarefa" | "alerta" | "vermelho" | "retornoVencido" | "diasSemComprar" | "faixa"> {
  criado_em: string;
  movido_em: string;
  tarefas: FunilTarefa[];
  timeline: FunilEvento[];
  pedidos: { id: string; numero: string | null; data: string | null; valor: number; situacao: string }[];
}

export interface CardProducao {
  pedido_id: string;
  parte: string; // parte-1 | parte-2 | parte-unica | pronta-entrega
  setor?: string;
  status: string; // aguardando | tecendo | pronto | enviado
  pecas: number;
  resumo?: string | null;
  maquina?: string | null;
  operador?: string | null;
  prioridade?: number; // 1 = "passar na frente"
  iniciado_em?: string | null;
  finalizado_em?: string | null;
  pausado_em?: string | null; // carimbo da pausa em curso (null = tecendo); cronômetro para aqui
  pausa_seg?: number; // segundos já acumulados em pausas anteriores
  pausa_motivo?: string | null; // motivo da pausa em curso (vem do histórico aberto) — mostra na linha
  numero_erp?: string | null;
  cliente_nome: string; cliente_fantasia?: string | null; cliente_razao?: string | null; cliente_cod?: string | null; cliente_doc?: string | null;
  codigo_terceiro?: string | null;
  codigo_pai?: string | null;
  data_pedido?: string | null;
  data_entrega?: string | null;
  data_tecelagem?: string | null;
  observacao?: string | null;
  reposicao?: boolean | number; // pedido de reposição (produzir p/ estocar)
  op?: string | null; // OP de origem quando o card foi desmembrado de uma OP consolidada
  // Inteligência de estoque (só em cards de reposição): situação do produto + ordem sugerida.
  est_estoque?: number;
  est_min?: number;
  est_rank?: number; // 1 = fazer primeiro (mais em falta)
  est_urgencia?: "critico" | "baixo" | "atencao" | "ok";
  galga?: 3 | 7; // máquina (galga) sugerida pelo produto — só na Tecelagem
  tem_producao?: number; // Separação: 1 = o pedido tem parte de produção (misto de verdade)
  une_pe?: number; // 1 = pedido misto que se une ao kit de pronta-entrega (junto) na Revisão
  pe_tipo?: string; // "separado" = kit de pronta-entrega vindo do estoque (menu Pronta entrega)
  bloqueado?: boolean | number; // 1 = pedido preso no PCP (cadeado); a Tecelagem não pode mexer
  aviso?: string | null; // aviso do PCP p/ ESTE setor (popup ao iniciar); várias linhas separadas por \n
  // ENVIO PARCIAL POR COR (docs/14): `pecas` = peças NESTE setor; `pecas_total` = do pedido/parte.
  parcial?: number; // 1 = pedido usa o envio parcial
  pecas_total?: number;
  parcial_setores?: { setor: string; pecas: number }[]; // onde está o restante
  fatia?: string; // remessa que chegou antes: setor dela (a parte vem como "<parte>@<setor>")
  fatia_aguarda_restante?: number; // 1 = neste setor a remessa espera o restante do pedido
  // Costura/Revisão: a linha é um ROMANEIO (retorno e revisão independentes)
  rom_id?: string;
  rom_numero?: string;
  rom_partes?: string[];
  costureira?: string | null;
  // LINHA ÚNICA no Corte: lote que chegou depois da remessa já cortada vem ANEXADO à linha principal (não é mais linha separada).
  espera_pecas?: number; // peças que ainda não foram cortadas (chegaram depois)
  espera_status?: string; // "aguardando" | "fazendo"
  espera_iniciado_em?: string | null;
  espera_operador?: string | null;
}

export interface AvisoPedido { id: string; setor: string; texto: string; criado_em?: string }

// Expedição → Fiscal → Transporte
export interface Volume {
  tipo: string; // Caixa | Fardo
  altura: string;
  largura: string;
  comprimento: string;
  peso: string;
}
export interface CandidatoParcial { pedido_id: string; numero_erp: string | null; codigo_pai: string | null; cliente_nome: string; data_entrega: string | null; prontas: number; total: number }
export interface CardExpedicao {
  pedido_id: string;
  fase: string; // expedicao | fiscal | transporte
  status: string;
  volumes: string | null; // JSON
  nf_numero: string | null;
  frete: string | null;
  transportadora: string | null;
  entrou_em: string;
  numero_erp: string | null;
  codigo_pai: string | null;
  cliente_nome: string; cliente_fantasia?: string | null; cliente_cod?: string | null; cliente_doc?: string | null;
  data_pedido: string | null;
  data_entrega: string | null;
  observacao: string | null;
  pecas: number | null;
  pecas_fisicas?: number | null; // peças de verdade (kit aberto em peseira/almofadas)
  ja_saiu?: number; // peças que já saíram em entregas parciais
  bipadas_a_sair?: number; // bipadas na Expedição e ainda não despachadas
  faltam_bipar?: number;
  total_pedido?: number; // peças do pedido inteiro (no cartão da entrega parcial)
  entrega_parcial?: number; // cartão de UMA entrega parcial (pedido_id = "pedido~E1")
  partes: string | null;
  resumos: string | null;
  // Dados do destinatário (para o texto da transportadora e o cabeçalho da conferência).
  cliente_cnpj?: string | null;
  valor_total?: number | string | null;
  valor_itens?: number | null; // soma (valor unitário × qtd) dos itens do pedido — usado quando o pedido não tem valor_total
  vendedor?: string | null;
  cliente_razao?: string | null;
  cliente_cnpj_cad?: string | null;
  cliente_cep?: string | null;
  cliente_uf?: string | null;
  cliente_cidade?: string | null;
}
export interface PedidoTimeline {
  pedido_id: string;
  numero_erp: string | null;
  codigo_pai: string | null;
  cliente_nome: string; cliente_fantasia?: string | null; cliente_razao?: string | null; cliente_cod?: string | null; cliente_doc?: string | null;
  data_pedido: string | null;
  data_entrega: string | null;
  created_at: string;
  pecas: number;
  tipo: string; // ÚNICO | P1+P2 | KIT | MISTO
  faseAtual: string;
  idx: number;
  statusExp: string | null;
  transportadora: string | null;
  situacoes?: string[]; // situações (colunas) dentro do setor atual
  partesNoSetor?: string[]; // partes presentes no setor atual
  prioridade?: boolean; // tem card marcado como prioridade no setor atual
  passagens: { fase: string; entrouEm: string; duracaoMin: number; atual: boolean }[];
}
export interface ExpedicaoUpdate {
  fase?: string;
  status?: string;
  volumes?: Volume[] | null;
  nf_numero?: string | null;
  frete?: string | null;
  transportadora?: string | null;
}

// Conferência por bipagem — dois níveis no mesmo pedido:
//  • separacao = bipa o que sai do ESTOQUE (kit inteiro + avulsa) — só pronta entrega.
//  • expedicao = bipa cada PEÇA física (kit explodido + avulsas) — tudo que sai.
export type FaseConf = "expedicao" | "separacao";
export interface PecaExpedicao {
  codigo_produto?: string; // código REAL da peça (regra única); nunca o código pai do kit
  nome_peca?: string;
  sem_composicao?: boolean;
  conferir?: string | null; // divergência entre código, nome e tipo
  componente_ref?: string | null;
  codigo: string;
  seq: number;
  produto: string;
  ref: string | null;
  cor: string | null;
  tamanho: string;
  tipo: string;
  kit: number;
  nivel: "kit" | "peca";
  grupo: number | null;
  etiqueta?: string | null;      // etiqueta de estoque (BT…) que saiu nesta unidade
  estoque?: boolean;             // sai do estoque (precisa de etiqueta quando a exigência está ligada)
  kit_separado?: boolean;
  bipado: boolean;
  bipado_em?: string | null;
  bipado_por?: string | null;
}
export interface ConferenciaExpedicao {
  exige_etiqueta?: boolean;
  exige_bipagem?: boolean;
  pedido_id: string;
  fase: FaseConf;
  numero_erp: string | null;
  cliente: string | null;
  total: number;
  bipados: number;
  pecas: PecaExpedicao[];
}
export interface BipagemResultado {
  status: "ok" | "ja_bipada" | "outro_pedido" | "desconhecido" | "nivel_errado" | "vazio" | "etiqueta_errada" | "ambiguo" | "sem_codigo_unico" | "nao_liberado";
  por?: string | null; em?: string | null;
  opcoes?: { codigo: string; cor: string; tamanho: string }[];
  codigo?: string;
  peca?: PecaExpedicao;
  dica?: string;
  total: number;
  bipados: number;
  completo: boolean;
}

// Chat interno da equipe (conversa entre setores) — isolado do resto do sistema.
export interface ChatSetor { id: string; nome: string; }
export interface ChatMsg { id: string; de_setor: string; para_setor: string; autor: string | null; texto: string | null; imagem_key: string | null; criado_em: string; }
export interface ChatConversa {
  setor: string;
  nome: string;
  ultima: { texto: string | null; de_setor: string; autor: string | null; imagem_key: string | null; criado_em: string } | null;
  nao_lidas: number;
}
export interface ChatFigurinha { id: string; imagem_key: string; }
export interface ChatAvatar { usuario: string; nome: string | null; imagem_key: string; }
// Controle do Boss (admin): resumo de uma conversa entre dois setores quaisquer.
export interface ChatParResumo {
  a: string; b: string; nomeA: string; nomeB: string; total: number;
  ultima: { texto: string | null; de_setor: string; autor: string | null; imagem_key: string | null; criado_em: string } | null;
}

// Romaneio de costura (simplificado): peseiras/mantas e almofadas/capas somadas.
export interface RomaneioPedido {
  pedido_id: string;
  numero: string;
  cliente_nome: string; cliente_fantasia?: string | null; cliente_razao?: string | null; cliente_cod?: string | null; cliente_doc?: string | null;
  data_pedido: string | null;
  data_entrega: string | null;
  reposicao: boolean;
  peseirasMantas: number;
  almofadasCapas: number;
  outros: number;
  totalPecas: number;
  valorEstimado?: number; // valor de costura estimado (serviços × peças, do cadastro)
  temTassel?: boolean;
  tasselTasseis?: number;
  tasselValor?: number;
}
export interface RomaneioServico {
  nome: string;
  agrupamento: string;
  qtd: number;
  valorUnit: number;
  total: number;
}
export interface TasselLinha {
  cor: string;
  tamanho: string;
  tasseis: number;
  valorUnit: number;
  total: number;
}
// Linha do pedido na visão do Corte (todas as partes): quanto existe e quanto pode ir para a costura agora.
export interface LinhaCorte {
  parte: string; chave: string; cor: string; modelo: string; tipo: string; tamanho: string;
  qtd: number; disponivel: number; onde: string; nome: string;
  grupo: "peseira_manta" | "almofada_capa" | "outros";
  cod?: string; rot?: string; conferir?: string;
}
export interface RomaneioData extends RomaneioPedido {
  corte?: { total: number; disponivel: number; linhas: LinhaCorte[]; noRomaneio: { numero: string; costureira: string | null; pecas: number } | null };
  servicos: RomaneioServico[];
  totalValor: number;
  pendencias?: Pendencia[];
  parcial?: boolean; // romaneio parcial: so as cores ja entregues pela producao
  coresParciais?: string[];
  tassel: { linhas: TasselLinha[]; totalTasseis: number; totalValor: number } | null;
}
export interface RomaneioEmitido {
  pedido_id: string;
  numero: string;
  total_pecas: number;
  total_valor: number;
  data_saida: string | null;
  data_retorno: string | null;
  retornou?: number;
}
export interface DescontoLancado {
  id: string;
  pessoa: string;
  descricao: string | null;
  valor: number;
  data: string | null;
}
export interface PagamentoCostureira {
  costureira: string;
  romaneios: RomaneioEmitido[];
  totalPecas: number;
  totalValor: number;
  pendentes?: number;
  pendentePecas?: number;
  pendenteValor?: number;
  descontosValor?: number;
  liquido?: number;
  descontos?: DescontoLancado[];
}
export interface PagRomaneio {
  pedido_id: string; numero: string; cliente: string | null; cliente_fantasia?: string | null; cliente_razao?: string | null; cliente_cod?: string | null; cliente_doc?: string | null; costureira: string | null; total_pecas: number; total_valor: number;
  data_saida: string | null; data_retorno_real: string | null; rev_status: string | null;
}
export interface PagDesconto { id: string; descricao: string | null; valor: number; data: string | null }
export interface PagRegistro {
  id: string; costureira: string; data: string; bruto: number; descontos: number; liquido: number; usuario: string | null;
  estornado_em: string | null; estornado_por: string | null; estorno_motivo: string | null;
  itens: { romaneios: { numero: string }[] };
}
export interface PagCostura {
  admin: boolean;
  costureiras: { nome: string; aguardando: PagRomaneio[]; aPagar: PagRomaneio[]; descontos: PagDesconto[] }[];
  pagos: PagRegistro[];
}
export interface PagamentoData {
  mes: string;
  tipo?: string;
  grupos: PagamentoCostureira[];
  totalGeral: number;
}
export interface EmitidoRomaneio {
  tipo: string; // costura | tassel
  pedido_id: string;
  numero: string;
  cliente: string | null; cliente_fantasia?: string | null; cliente_razao?: string | null; cliente_cod?: string | null; cliente_doc?: string | null;
  pessoa: string | null;
  volumes: string | null;
  qtd: number;
  total_valor: number;
  data_saida: string | null;
  data_retorno: string | null;
  data_retorno_real: string | null;
  retornou: number;
  gerado_por?: string | null; // quem emitiu o romaneio
  retorno_por?: string | null; // quem marcou o retorno
  retorno_em?: string | null; // data/hora do retorno (UTC)
  updated_at?: string | null; // data/hora da última geração (UTC)
}

export interface Sugestao {
  numero_erp?: string;
  cliente_nome?: string;
  cliente_cnpj?: string;
  cliente_cidade?: string;
  cliente_uf?: string;
  cliente_fone?: string;
  vendedor?: string;
  data_pedido?: string;
  data_entrega?: string;
  reposicao?: boolean;
  itens: PedidoItem[];
  confianca: number;
  texto: string;
  metodo: "texto" | "ocr" | "nenhum";
}

export interface DashboardData {
  hoje: { pedidos: number; pecas: number; atrasados: number; entregaProxima: number; finalizados: number; eficiencia: number };
  producao: {
    aguardando_tecelagem: number; em_tecelagem: number;
    aguardando_passadoria: number; em_passadoria: number;
    aguardando_corte: number; em_corte: number;
    costura: number; revisao: number; expedicao: number;
  };
  urgentes: { numero: string | null; cliente: string; data_entrega: string | null; atrasado: number; etapa: string | null }[];
  ranking: { etapa: string; qtd: number }[];
  expedicao: { prontos: number; aguardando_nf: number; enviados_hoje: number };
  esteira: { setor: string; total: number; fazendo: number; aguardando: number; pecas: number }[];
  graficos: {
    pedidosPorEtapa: { etapa: string; qtd: number }[];
    pecasPorEtapa: { etapa: string; pecas: number }[];
    pedidosPorDia: { dia: string; qtd: number }[];
    pecasSemana: { dia: string; pecas: number }[];
    statusPrazo: { atrasados: number; hoje: number; amanha: number; emDia: number };
    topRepresentantes: { nome: string; qtd: number }[];
    topClientes: { nome: string; pecas: number; cliente_fantasia?: string | null; cliente_razao?: string | null; cliente_cod?: string | null; cliente_doc?: string | null; }[];
    hojeOntem: { hoje: number; ontem: number };
    metaMes: { realizadoPedidos: number; realizadoPecas: number };
  };
  avisos: { id: string; texto: string }[];
  eventos: { tipo: "entrou" | "expedido" | "atrasado"; numero: string | null; cliente: string }[];
  ultimoPedido: { id: string; numero: string | null; cliente: string; cliente_fantasia?: string | null; cliente_razao?: string | null; cliente_cod?: string | null; cliente_doc?: string | null; vendedor: string | null; data_entrega: string | null; pecas: number; created_at: string } | null;
  geradoEm: string;
}

export interface TvCosturaData {
  topo: {
    costureirasAtivas: number; costureirasTotal: number; pedidosComCostureiras: number;
    pecasEmCostura: number; finalizadosHoje: number; acumuladoAno: number;
    maquinasOperacao: number; maquinasTotal: number;
  };
  status: { emCostura: number; aguardando: number; emRevisao: number; finalizadosHoje: number };
  costureiras: { nome: string; qtdPedidos: number; qtdPecas: number; emCostura: string | null; aguardando: string[]; datas: string[] }[];
  tipos: { nome: string; pedidos: number; pct: number }[];
  ultimosFinalizados: { numero: string | null; cliente: string; pecas: number; finalizado_em: string | null }[];
  proximosPrazos: { numero: string | null; cliente: string; data_entrega: string | null }[];
  avisos: { texto: string }[];
  geradoEm: string;
}

export interface TvRevisaoData {
  topo: {
    revisadorasAtivas: number; revisadorasTotal: number; pedidosEmRevisao: number; pecasEmRevisao: number;
    totalDia: number; totalMes: number; totalAno: number;
  };
  status: { emRevisao: number; aguardando: number; finalizadosHoje: number };
  revisadoras: { nome: string; qtdPedidos: number; qtdPecas: number; emRevisao: string | null; aguardando: string[]; datas: string[] }[];
  ultimosFinalizados: { numero: string | null; cliente: string; pecas: number; finalizado_em: string | null }[];
  proximosPrazos: { numero: string | null; cliente: string; data_entrega: string | null }[];
  avisos: { texto: string }[];
  geradoEm: string;
}

export interface TvTecelagemData {
  topo: { aguardando: number; emTecimento: number; finalizadosHoje: number };
  pecas: { hoje: number; mes: number; ano: number; maquinasEmUso: number; maquinasTotal: number };
  emProducao: { numero: string | null; cliente: string; quantidade: number; dataInicio: string | null; previsao: string | null }[];
  pedidoAtual: { numero: string | null; cliente: string; cliente_fantasia?: string | null; cliente_razao?: string | null; cliente_cod?: string | null; cliente_doc?: string | null; quantidade: number; entrega: string | null; inicio: string | null } | null;
  topProdutos: { nome: string; pecas: number }[];
  atualizacoes: { numero: string | null; status: string; ts: string | null }[];
  geradoEm: string;
}

// GET com tempo-limite: em rede lenta (tablet) um fetch podia ficar PENDURADO por minutos.
// Isso, junto com a trava anti-empilhamento no front, congelava a atualização até recarregar
// a página. Aqui abortamos em `ms` (padrão 20s) pra a promise SEMPRE resolver/rejeitar e liberar.
function getT(url: string, ms = 20000): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  return fetch(url, { signal: ctrl.signal, headers: authHeaders() })
    .catch((e) => { if ((e as Error)?.name === "AbortError") throw new Error("sem resposta (conexão lenta)"); throw e; })
    .finally(() => clearTimeout(t)) as Promise<Response>;
}

// Sessão expirada/inválida: o servidor responde 401 com {relogar:true}. Limpa o login e volta pra
// tela de entrada (uma vez só). O 401 do próprio /login (senha errada) NÃO traz relogar, então não
// entra em loop.
function relogar() {
  try { localStorage.removeItem("usuario"); localStorage.removeItem("token"); } catch { /* ok */ }
  if (!location.pathname.startsWith("/login")) location.href = "/login";
}
// Só desloga depois de DOIS 401 "sessão inválida" SEGUIDOS. Um 401 passageiro (soluço do banco,
// upload pesado de imagem competindo por recurso) NÃO derruba o app — a próxima chamada (o quadro
// recarrega a cada 4s) zera o contador. Antes, um único 401 já redirecionava pro login ("desconectou").
let relogar401 = 0;

export type TrocaItemLinha = { id: string; produto: string | null; ref: string | null; cor: string | null; tamanho: string | null; qtd: number; valor_unit: number | null; estoque: boolean; pecas: number; separadas: number; etiquetas: string[]; bloqueio: string; leve?: boolean };
export type TrocaHistorico = { id: string; criado_em: string; usuario_nome: string | null; motivo: string; item_antigo: { produto?: string; ref?: string; cor?: string; tamanho?: string; qtd?: number }; item_novo: { produto?: string; ref?: string; cor?: string; tamanho?: string; qtd?: number }; valor_antes: number | null; valor_depois: number | null; pecas_novas: { codigo: string }[]; etiquetas_devolvidas: string[] };
export type TrocaSituacao = { permitido: boolean; bloqueio: string; numero?: string | null; itens: TrocaItemLinha[]; motivos: string[]; leve?: boolean };
export type TrocaOpcoes = { itens: TrocaOpcao[]; oculto: boolean; motivos?: string[] };
export type TrocaOpcao = { tipo?: string; saldo?: number | null; saldos?: { cor: string; tamanho: string; qtd: number }[]; cod: string; nome: string; grupo: string; kit: boolean; limitado: boolean; combos?: { tamanho_id: string; cor_id: string; qtd: number }[]; tamanhos: { id: string; medida: string; preco: number; disp?: number | null }[]; cores: { id: string; nome: string }[] };
export type TrocaResultado = { ok: boolean; repetido?: boolean; verificado?: boolean; msg?: string; troca_id?: string; numero?: string; reimprimir?: number; etiquetas_anuladas?: string[]; etiquetas_novas?: string[]; etiquetas_devolvidas?: string[]; desbipadas?: number; valor_antes?: number; valor_depois?: number; preco?: number; produto?: string; cor?: string; tamanho?: string };

// Excluir reposição com Pedido de Compra ou estoque já movimentado: o servidor recusa e diz o que fazer;
// só segue se a pessoa digitar a confirmação e o motivo (o servidor ainda exige o master).
async function excluirComTrava(url: string, method: "POST" | "DELETE", corpo: Record<string, unknown> = {}): Promise<Response> {
  const enviar = (c: Record<string, unknown>) => fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(c) });
  const r = await enviar(corpo);
  if (r.status !== 409) return r;
  const b = (await r.clone().json().catch(() => ({}))) as { error?: string; msg?: string; confirmar?: string };
  if (b.error !== "reposicao_confirmar") return r;
  const confirmar = await dialog.perguntar(`${b.msg} Depois disso, digite ${b.confirmar} para autorizar a exclusão.`);
  const motivo = confirmar ? await dialog.perguntar("Motivo da exclusão") : null;
  if (!confirmar || !motivo) throw new Error("Exclusão não autorizada. Nada foi apagado.");
  return enviar({ ...corpo, confirmar, motivo });
}
// Modelo fora de linha: o servidor recusa; quem pode autorizar confirma a produção especial e reenvia.
async function comProducaoEspecial(r: Response, reenviar: () => Promise<Response>): Promise<Response> {
  if (r.status !== 409) return r;
  const b = (await r.clone().json().catch(() => ({}))) as { error?: string; msg?: string; pode_autorizar?: boolean };
  if (b.error !== "fora_de_linha" || !b.pode_autorizar) return r;
  const sim = await dialog.confirmar({ titulo: "Autorizar produção especial?", texto: b.msg || "", okLabel: "Autorizar" });
  return sim ? reenviar() : r;
}
// Movimentação de estoque: a mesma operação (clique duplo, internet que caiu) vai com a mesma chave,
// e o servidor movimenta uma vez só. A chave só é trocada depois de uma resposta definitiva.
const pendentes = new Map<string, string>();
async function movimentar(url: string, body: unknown): Promise<Response> {
  const corpo = JSON.stringify(body);
  const assinatura = url + corpo;
  const chave = pendentes.get(assinatura) ?? crypto.randomUUID();
  pendentes.set(assinatura, chave);
  const enviar = (extra: Record<string, string> = {}) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "X-Operacao": chave, ...extra }, body: corpo });
  let r = await enviar(); // sem conexão: o erro sobe e a chave fica guardada para a nova tentativa
  if (r.status === 409) {
    const b = (await r.clone().json().catch(() => ({}))) as { error?: string; msg?: string };
    if (b.error === "movimento_repetido") {
      const sim = await dialog.confirmar({ titulo: "Possível duplicidade", texto: b.msg || "", okLabel: "É uma nova, lançar", perigo: true });
      if (!sim) { pendentes.delete(assinatura); throw new Error("Nada foi lançado de novo."); }
      r = await enviar({ "X-Confirmar-Repetida": "1" });
    }
  }
  if (r.status < 500) pendentes.delete(assinatura);
  return r;
}
async function j<T>(res: Response): Promise<T> {
  if (res.ok) relogar401 = 0;
  if (res.status === 401) {
    try { const b = await res.clone().json() as { relogar?: boolean }; if (b?.relogar) { relogar401++; if (relogar401 >= 2) relogar(); } } catch { /* ok */ }
  }
  if (!res.ok) {
    let msg = `Erro ${res.status}`;
    try {
      const body = (await res.json()) as { error?: string; msg?: string };
      if (body?.msg) msg = body.msg;        // mensagem amigável (preferida)
      else if (body?.error) msg = body.error;
    } catch {
      /* ignore */
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export interface RelatorioVendas {
  resumo: { pecas: number; valor: number; pedidos: number; modelos: number } | null;
  modelos: { produto: string; kit: number; pecas: number; valor: number; cores: number; tamanhos: number }[];
  cores: { cor: string; pecas: number; valor: number }[];
  tamanhos: { tamanho: string; pecas: number; valor: number }[];
  combos: { produto: string; kit: number; cor: string; tamanho: string; pecas: number; valor: number }[];
  porModeloCor: { produto: string; cor: string; pecas: number }[];
  porModeloTam: { produto: string; tamanho: string; pecas: number }[];
}

export interface RelProdEvento {
  id: number; em: string; pedido_id: string; parte: string; setor: string; status: string;
  operador: string | null; agente: string | null; agente_setor: string | null;
  duracao_seg: number | null; suspeito: number; fora_setor: number;
  numero_erp: string | null; codigo_pai: string | null; cliente_nome: string | null; cliente_fantasia?: string | null; cliente_razao?: string | null; cliente_cod?: string | null; cliente_doc?: string | null;
}
export interface RelProducaoDetalhado {
  resumo: { total: number; suspeitos: number; fora: number; pessoas: number } | null;
  eventos: RelProdEvento[];
}

export interface EstoqueMov {
  data: string; classe: "produto" | "insumo"; item: string; unidade: string;
  tipo: "entrada" | "saida"; qtd: number; usuario: string; origem: string; pedido: string;
}
export interface RelEstoqueMov {
  resumo: { total: number; entradas: number; saidas: number } | null;
  movimentos: EstoqueMov[];
  usuarios: string[];
}

export interface ErpPendente {
  id: string; numero_erp: string; cliente_nome: string; status: string;
  data_pedido: string | null; data_entrega: string | null; created_at: string;
  linhas: number; pecas: number;
  cidade?: string | null; uf?: string | null; representante?: string | null;
  so_pe?: number; // 1 = só pronta entrega (KT/ED) → vai pra Separação, não Produção
  tem_pe?: number; // 1 = tem algum item KT/ED (pronta entrega)
  tem_prod?: number; // 1 = tem algum item de produção (sem KT/ED)
  sem_catalogo?: number; // 1 = digitado direto no Syntech (não é a cópia de um pedido do catálogo)
}
export interface ReservaProtegida {
  id: string; erp_numero: number | null; cliente_nome: string | null; vendedor: string | null;
  erp_sync_em: string | null; pecas: number; linhas: number;
}
export interface PcpNotificacao {
  id: string; numero_erp: string; cliente_nome: string | null; vendedor: string | null; pecas: number; criado_em: string;
}
export interface ErpPendenteDetalhe {
  pedido: { id: string; numero_erp: string; cliente_nome: string; data_pedido: string | null; data_entrega: string | null };
  itens: { produto: string; ref: string | null; cor: string | null; tamanho: string | null; qtd: number; kit?: number; valor_unit?: number; fora_de_linha?: boolean; saldo_livre?: number }[];
}
export interface LojaPedido {
  cliente_fantasia?: string | null; cliente_razao?: string | null; cliente_cod?: string | null; cliente_doc?: string | null;
  id: string; cliente_nome: string | null; cliente_cnpj: string | null;
  valor_total: number | null; data_pedido: string | null; created_at: string | null;
  erp_sync_status: string; erp_liberado: number; erp_numero: number | null; erp_sync_erro: string | null;
  erp_status?: number | null; erp_canc?: string | null; erp_status_em?: string | null;
  vendedor?: string | null; loja_forma_desc?: string | null; data_entrega?: string | null;
  itens?: number; pecas?: number; teste?: number;
  producao_numero?: string | null; producao_aprovada_em?: string | null; reposicao?: number; producao_id?: string | null;
  devolvido_motivo?: string | null; devolvido_em?: string | null; devolvido_por?: string | null;
  ajuste_motivo?: string | null; ajuste_pecas_antes?: number | null; ajuste_total_antes?: number | null;
  prod_estado?: "" | "aguardando_inicio" | "iniciada" | "pausada"; prod_setor?: string; lemb_pend?: number; lemb_atras?: number; cancelado_em?: string | null;
}
export interface CapCentral { valores: boolean; financeiro: boolean; historico: boolean; lembretes: boolean; imprimir: boolean; cancelar: boolean; reenviar: boolean; alterar_rep: boolean; previsao: boolean; aprovar: boolean; autorizar: boolean }
export interface LembretePedido { id: string; titulo: string; descricao: string | null; vence_em: string; responsavel: string | null; prioridade: string; criado_por: string | null; criado_em: string; situacao: string; concluido_em: string | null; concluido_por: string | null; atrasado: number }
export interface LojaPedidoCompleto {
  pedido: Record<string, unknown>; cliente: Record<string, unknown> | null;
  itens: { id: string; produto: string | null; nome_loja: string | null; ref: string | null; cor_grade: string | null; tamanho: string | null; erp_tamanho: string | null; qtd: number; valor_unit: number | null; kit: number }[];
  producao: {
    setores_pecas?: { setor: string; pecas: number }[];
    numero: string | null; pedidos: { id: string; numero_erp: string | null; codigo_pai: string | null; status: string }[];
    partes: { pedido_id: string; parte: string; setor: string; status: string; pecas: number; maquina: string | null; operador: string | null; prioridade: number; bloqueado: number; iniciado_em: string | null; finalizado_em: string | null; pausado_em: string | null; pausa_seg: number }[];
    envios: { parte: string; de_setor: string; para_setor: string; pecas: number; parcial: number; por: string | null; em: string }[];
    pausas: { parte: string; setor: string; motivo_nome: string; observacao: string | null; iniciada_em: string; retomada_em: string | null; duracao_seg: number | null }[];
    expedicao: { fase: string; status: string; nf_numero: string | null; frete: string | null; transportadora: string | null; entrou_em: string }[];
    pecas: { total: number; bipadas: number } | null;
    resumo: { estado: string; setor: string } | null;
  };
  lembretes: LembretePedido[];
  historico: { em: string; tipo: string; descricao: string; usuario: string | null; antes?: string | null; depois?: string | null }[] | null;
  financeiro: { valor_original: number | null; valor_atual: number | null; condicao: string | null; erp_numero: number | string | null; erp_status: number | null; faturado: boolean; faturado_em: string | null; nf: string | null; frete: string | null } | null;
  cap: CapCentral;
}
export interface LojaPedidoItem {
  produto: string | null; ref: string | null; cor_grade: string | null; cod_cor: number | null;
  tamanho: string | null; erp_tamanho: string | null; qtd: number; valor_unit: number | null;
}
export interface CadastroLoja {
  id: string; nome: string | null; fantasia: string | null; cnpj: string | null; inscricao_estadual: string | null;
  endereco: string | null; numero: string | null; complemento: string | null; bairro: string | null; cep: string | null;
  cidade: string | null; uf: string | null; email: string | null; telefone: string | null; whatsapp: string | null;
  simples_nacional: string | null; loja_regiao: string | null; loja_cod_prazo: string | null; loja_cadastro_em: string | null;
  loja_erp_erro: string; codigo_erp: string; loja_status: string; loja_criar_erp: number;
}
export interface LojaBanner {
  id?: string; img?: string; img_mobile?: string; kicker?: string; titulo?: string; sub?: string;
  botao_texto?: string; botao_link?: string; ativo?: boolean; ordem?: number;
  nome?: string; inicio?: string; fim?: string;  // agendamento (datas em horário de Brasília; vazio = sem limite)
  produto_id?: string;  // ao clicar, abre esse produto do catálogo (em vez de um link externo)
  categoria?: string;   // ao clicar, abre essa categoria (vale na loja nova)
}
export interface CatalogoProdutoExtra {
  id: string; nome: string; pronta_entrega: boolean; kit: boolean;
  tem_video: boolean; extra_video: string; extra_texto: string;
  categoria?: string; modelo?: string; textos?: [string, string][];
}
export interface LojaImagemCor { id_cor: string; nome: string; hex: string; foto: string }
export interface LojaImagemProduto { id: string; nome: string; foto: string; categoria: string; cores: LojaImagemCor[]; kit?: boolean; modelo?: string; texto_catalogo?: boolean }
export interface EstoqueResumoLinha { produto: string | null; ref: string | null; cor: string | null; tamanho: string | null; medida?: string | null; codigo_tamanho?: string | null; saldo: number; reservado: number; disponivel: number }
export interface UnidadePE { tipo: "kit" | "avulso"; ref: string; modelo: string; cor: string; disponivel: number; saldo: number; reservado: number; minimo: number; ideal: number; falta: number; necessidade: number; limitante: string; status: "zerado_pedido" | "zerado" | "abaixo" | "ok"; op_aberta: boolean; op_numero: string; op_qtd: number; em_producao: number }
export interface NecessidadeResumo { zerado_pedido: number; zerado: number; abaixo: number; em_producao: number; em_producao_erp: number; ok: number; kits: number; avulsos: number }
export interface OpAberta { id: string; pedido_id: string; ref: string; cor: string; tamanho: string; tipo: string; modelo: string; qtd: number; numero: string; criado_em: string; bloqueado: number }
export interface ProdutoBusca { ref: string; nome: string; cores: string[]; tamanhos: { codigo: string; medida: string }[] }
export interface LimpezaPedido { id: string; numero: string; cliente: string; obs: string; criado: string | null; situacao: string; grupo: "catalogo" | "reposicao" | "syntech" | "outros"; pecas: number; reservado: number }
export interface InventarioItem { produto: string | null; ref: string; cor: string; tamanho: string; medida: string | null; sistema: number; contado: number | null; diferenca: number | null; reservado: number; motivo_provavel: string; motivo: string }
export interface PreparaEntradaItem { ref: string; produto: string; cor: string; tamanho: string; qtd: number; medida?: string | null }
export interface PreparaEntradaOp { id: string; pedido_id: string; numero: string; modelo: string; tipo: string; qtd: number; pronta: boolean; em_producao: boolean; itens: PreparaEntradaItem[]; bipadas?: { codigo: string; em: string; por: string | null }[] }
export interface ReposicaoLote { id: string; criado_em: string; criado_por: string | null; total_pecas: number; ops: number; status: string; syntech_pc_numero: string | null; integrado_em: string | null; erro: string | null }

export interface MaquinaTec { id: string; nome: string; ordem: number; ativo: number }
export interface MotivoTec { id: string; codigo: string; nome: string | null; tipo: string; ordem: number; ativo: number }
export interface ResumoTec {
  mes: string;
  maquinas: {
    maquina_id: string; nome: string; media: number | null; turnos: number;
    minParada: number; minLimpeza: number; minManutencao: number; motivos: Record<string, number>;
  }[];
}

// ── Ficha Técnica de Programa (tricô) ─────────────────────────────────────
export interface FichaItemLista { id: string; nome: string }
export interface FichaProgramaLinha {
  programa?: string; descricao?: string; tempo?: string;
}
export interface FichaGuiaFio { num?: string; fio?: string; cabos?: string; fio2?: string }
export interface FichaEconomizador { num?: string; c1?: string; c1p?: string; c2?: string; c2p?: string; c3?: string; c3p?: string; c4?: string; c4p?: string }
export interface FichaGraduacao { num?: string; local?: string }
export interface FichaTakeDown { tc?: string; tr?: string; local?: string }
export interface FichaVelocidade { n?: string; ms?: string; local?: string }
export interface FichaProgramaResumo {
  id: string; numero?: string; cliente?: string; descricao?: string;
  maquina?: string; galga?: string; data?: string; atualizado_em?: string;
}
export interface FichaPrograma extends FichaProgramaResumo {
  programador?: string; fio?: string; peso_total?: string; tempo_total?: string;
  imagem_key?: string | null;
  programa?: FichaProgramaLinha[];
  guia_fios?: FichaGuiaFio[];
  economizador?: FichaEconomizador[];
  graduacao?: FichaGraduacao[];
  take_down?: FichaTakeDown[];
  velocidade?: FichaVelocidade[];
}

// Parâmetros dos PDFs: separar (1 folha por pedido de origem) e a PRÉVIA da explosão ("ids=a,b&pai=007", nada gravado).
const qsPdf = (separar?: boolean, previa?: string) => { const q: string[] = []; if (separar) q.push("separar=1"); if (previa) q.push(previa); return q.length ? "?" + q.join("&") : ""; };
export type DefPeca = { id: string; codigo_original: string; codigo_atual: string; produto: string | null; ref: string | null; cor: string | null; tamanho: string | null; tipo: string | null };
export type DefReposicao = { id: string; pedido_id: string; numero: string; tipo: "descarte" | "retrabalho"; status: string; setor_identificado: string; setor_inicio: string; setor_atual: string; andamento: string; motivo: string; observacao: string | null; romaneio_origem: string | null; romaneio_novo: string | null; pagamento_autorizado: string | null; criado_em: string; criado_por: string | null; cancelamento_motivo: string | null; pedido_numero: string | null; cliente_nome: string | null; qtd: number; qtd_concluida: number; pecas: DefPeca[]; eventos: { acao: string; setor: string | null; por: string | null; em: string }[] };
export type DefPedido = { id: string; numero: string | null; cliente_nome: string | null };
export type DefDados = { elegivel: boolean; msg?: string; pedido?: DefPedido; produtos: { chave: string; produto: string; ref: string; cor: string; tamanho: string; tipo: string; original: number; repostas: number; pecas: { codigo: string; reposicao: string | null; solicitada: boolean; bipada: boolean }[] }[]; romaneios: { id: string; numero: string | null; costureira: string | null }[]; reposicoes: DefReposicao[] };

export const api = {
  // ── Reposição por defeito ──
  defeitoLista: (f: { setor?: string; abertas?: boolean } = {}) => fetch(`/api/reposicao-defeito?setor=${f.setor || ""}&abertas=${f.abertas ? 1 : 0}`).then((r) => j<{ reposicoes: DefReposicao[]; podePedir: boolean; podeAprovar: boolean }>(r)),
  defeitoPedidos: (busca: string) => fetch(`/api/reposicao-defeito/pedidos?busca=${encodeURIComponent(busca)}`).then((r) => j<DefPedido[]>(r)),
  defeitoPedido: (id: string) => fetch(`/api/reposicao-defeito/pedido/${encodeURIComponent(id)}`).then((r) => j<DefDados>(r)),
  defeitoSolicitar: (b: Record<string, unknown>) => movimentar("/api/reposicao-defeito", b).then((r) => j<{ id: string; numero: string; status: string }>(r)),
  defeitoAprovar: (id: string) => jsonPost(`/api/reposicao-defeito/${id}/aprovar`, {}).then((r) => j<{ ok: boolean }>(r)),
  defeitoCancelar: (id: string, motivo: string) => jsonPost(`/api/reposicao-defeito/${id}/cancelar`, { motivo }).then((r) => j<{ ok: boolean }>(r)),
  defeitoMover: (id: string, b: { acao: string; de: string }) => movimentar(`/api/reposicao-defeito/${id}/mover`, b).then((r) => j<{ ok: boolean }>(r)),
  defeitoRomaneio: (id: string, costureira: string) => jsonPost(`/api/reposicao-defeito/${id}/romaneio`, { costureira }).then((r) => j<{ ok: boolean }>(r)),
  defeitoPagamento: (id: string) => jsonPost(`/api/reposicao-defeito/${id}/autorizar-pagamento`, {}).then((r) => j<{ ok: boolean }>(r)),
  // ── Usuário IA (só administrador) ──
  iaPoliticas: () => fetch('/api/ia/politicas', { headers: authHeaders() }).then((r) => j<{ id: number; metodo: string; padrao: string; modo: string; nota: string | null }[]>(r)),
  iaSalvarPolitica: (b: { metodo: string; padrao: string; modo: string; nota?: string }) => fetch('/api/ia/politicas', { method: 'PUT', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify(b) }).then((r) => j<{ ok?: boolean; error?: string; msg?: string }>(r)),
  iaExcluirPolitica: (id: number) => fetch('/api/ia/politicas/' + id, { method: 'DELETE', headers: authHeaders() }).then((r) => j<{ ok?: boolean }>(r)),
  iaAprovacoes: (status = 'pendente') => fetch('/api/ia/aprovacoes?status=' + status, { headers: authHeaders() }).then((r) => j<{ id: number; metodo: string; caminho: string; corpo: string | null; status: string; criado_em: string }[]>(r)),
  iaDecidir: (id: number, aprovar: boolean) => jsonPost('/api/ia/aprovacoes/' + id + '/decidir', { aprovar }).then((r) => j<{ ok?: boolean; error?: string; msg?: string }>(r)),
  iaAuditoria: () => fetch('/api/ia/auditoria?limit=100', { headers: authHeaders() }).then((r) => j<{ id: number; em: string; metodo: string; caminho: string; modo: string | null; status: number | null; aprovacao_id: number | null; idem: string | null }[]>(r)),
  iaUsuario: () => fetch('/api/ia/usuario', { headers: authHeaders() }).then((r) => j<{ id: string; nome: string; usuario: string; bloqueado: number } | null>(r)),
  iaCriarUsuario: () => jsonPost('/api/ia/usuario', {}).then((r) => j<{ ok?: boolean }>(r)),
  iaToken: () => jsonPost('/api/ia/token', {}).then((r) => j<{ ok?: boolean; token?: string; error?: string; msg?: string }>(r)),
  iaDesligar: () => jsonPost('/api/ia/desligar', {}).then((r) => j<{ ok?: boolean }>(r)),
  iaReligar: () => jsonPost('/api/ia/religar', {}).then((r) => j<{ ok?: boolean }>(r)),
  // ── Ficha Técnica de Programa ───────────────────────────────────────────
  fichasMaquinas: () => fetch("/api/fichas/maquinas").then((r) => j<FichaItemLista[]>(r)),
  fichaMaquinaAdd: (nome: string) => jsonPost("/api/fichas/maquinas", { nome }).then((r) => j<{ ok: boolean; id: string }>(r)),
  fichaMaquinaDel: (id: string) => fetch(`/api/fichas/maquinas/${encodeURIComponent(id)}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  fichasGalgas: () => fetch("/api/fichas/galgas").then((r) => j<FichaItemLista[]>(r)),
  fichaGalgaAdd: (nome: string) => jsonPost("/api/fichas/galgas", { nome }).then((r) => j<{ ok: boolean; id: string }>(r)),
  fichaGalgaDel: (id: string) => fetch(`/api/fichas/galgas/${encodeURIComponent(id)}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  fichasListar: () => fetch("/api/fichas").then((r) => j<FichaProgramaResumo[]>(r)),
  fichaObter: (id: string) => fetch(`/api/fichas/${encodeURIComponent(id)}`).then((r) => j<FichaPrograma>(r)),
  fichaSalvar: (f: FichaPrograma) => jsonPost("/api/fichas", f).then((r) => j<{ ok: boolean; ficha: FichaPrograma }>(r)),
  fichaExcluir: (id: string) => fetch(`/api/fichas/${encodeURIComponent(id)}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  fichaImagemUpload: (id: string, file: File) => { const fd = new FormData(); fd.append("file", file); return fetch(`/api/fichas/${encodeURIComponent(id)}/imagem`, { method: "POST", body: fd }).then((r) => j<{ ok: boolean; imagem_key: string }>(r)); },
  fichaImagemUrl: (id: string) => `/api/fichas/imagem/${encodeURIComponent(id)}`,
  // Termos técnicos (autocomplete + dedup). Fios reutilizam o cadastro de produtos.
  fichasFios: (q?: string) => fetch("/api/fichas/fios" + (q ? "?q=" + encodeURIComponent(q) : "")).then((r) => j<FichaItemLista[]>(r)),
  fichaFioAdd: (nome: string) => jsonPost("/api/fichas/fios", { nome }).then((r) => j<{ ok: boolean; id: string; nome: string }>(r)),
  fichasTermos: (tipo: string, q?: string) => fetch(`/api/fichas/termos?tipo=${encodeURIComponent(tipo)}` + (q ? "&q=" + encodeURIComponent(q) : "")).then((r) => j<FichaItemLista[]>(r)),
  fichaTermoAdd: (tipo: string, nome: string) => jsonPost("/api/fichas/termos", { tipo, nome }).then((r) => j<{ ok: boolean; id: string; nome: string }>(r)),

  relatorioVendas: (de?: string, ate?: string, kits?: "todos" | "so" | "sem") => {
    const q = new URLSearchParams();
    if (de) q.set("de", de); if (ate) q.set("ate", ate); if (kits) q.set("kits", kits);
    return fetch("/api/relatorios/vendas?" + q.toString()).then((r) => j<RelatorioVendas>(r));
  },

  // ── Controle da Tecelagem ──────────────────────────────────────────────────
  listarMaquinasTec: () => fetch("/api/tecelagem/maquinas").then((r) => j<MaquinaTec[]>(r)),
  salvarMaquinaTec: (b: { id?: string; nome: string; ordem?: number; ativo?: boolean }) =>
    jsonPost("/api/tecelagem/maquinas", b).then((r) => j<{ id: string }>(r)),
  excluirMaquinaTec: (id: string) =>
    fetch(`/api/tecelagem/maquinas/${encodeURIComponent(id)}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  listarMotivosTec: () => fetch("/api/tecelagem/motivos").then((r) => j<MotivoTec[]>(r)),
  salvarMotivoTec: (b: { id?: string; codigo: string; nome?: string; tipo?: string; ordem?: number }) =>
    jsonPost("/api/tecelagem/motivos", b).then((r) => j<{ id: string; codigo: string }>(r)),
  excluirMotivoTec: (id: string) =>
    fetch(`/api/tecelagem/motivos/${encodeURIComponent(id)}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  getRegistroTec: (maquina_id: string, data: string, turno: string) =>
    fetch(`/api/tecelagem/registro?maquina_id=${encodeURIComponent(maquina_id)}&data=${data}&turno=${turno}`)
      .then((r) => j<{ registro: { id: string; percentual: number | null; operador: string | null; obs: string | null } | null; paradas: Record<string, number> }>(r)),
  salvarRegistroTec: (b: { maquina_id: string; data: string; turno: string; percentual?: number | null; operador?: string; obs?: string; paradas: Record<string, number> }) =>
    jsonPost("/api/tecelagem/registro", b).then((r) => j<{ id: string }>(r)),
  resumoTec: (mes: string) => fetch(`/api/tecelagem/resumo?mes=${mes}`).then((r) => j<ResumoTec>(r)),
  listarPedidos: () => fetch("/api/pedidos").then((r) => j<Pedido[]>(r)),
  proximoCodigoPai: () => fetch("/api/pedidos/proximo-codigo-pai").then((r) => j<{ codigo_pai: string }>(r)),
  obterPedido: (id: string) => fetch(`/api/pedidos/${id}`).then((r) => j<Pedido>(r)),
  limpezaLista: () => fetch("/api/limpeza").then((r) => j<{ pedidos: LimpezaPedido[] }>(r)),
  limpezaApagar: (ids: string[], confirmo: string) => jsonPost("/api/limpeza/apagar", { ids, confirmo }).then((r) => j<{ ok?: boolean; apagados?: number; msg?: string }>(r)),
  excluirPedido: (id: string) =>
    excluirComTrava(`/api/pedidos/${id}`, "DELETE").then((r) => j<{ ok: boolean }>(r)),
  criarPedido: (body: NovoPedidoBody) => {
    const enviar = (extra: Record<string, unknown> = {}) => fetch("/api/pedidos", { method: "POST", headers: { "Content-Type": "application/json", ...authHeaders() }, body: JSON.stringify({ ...body, ...extra }) });
    return enviar().then((r) => comProducaoEspecial(r, () => enviar({ autorizar_producao_especial: true }))).then((r) => j<{ id: string }>(r));
  },
  atualizarPedido: (id: string, body: NovoPedidoBody) =>
    fetch(`/api/pedidos/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then((r) => j<{ ok: boolean }>(r)),
  enviarPdfs: (id: string, files: File[]) => {
    const fd = new FormData();
    for (const f of files) fd.append("file", f);
    return fetch(`/api/pedidos/${id}/pdf`, { method: "POST", body: fd }).then((r) =>
      j<{ ok: boolean; total: number }>(r)
    );
  },
  listarOriginais: (id: string) =>
    fetch(`/api/pedidos/${id}/originais`).then((r) =>
      j<{ arquivos: { nome: string; url: string }[] }>(r)
    ),
  listarClientes: () => fetch("/api/clientes").then((r) => j<{ id: string; nome: string }[]>(r)),
  // CRM: lista com estatísticas, ficha 360 e salvar.
  clientesIdentidades: () => fetch("/api/clientes/identidades").then((r) => j<{ id: string; cliente_razao: string; cliente_fantasia: string; cliente_cod: string; cliente_doc: string }[]>(r)),
  listarClientesCrm: () => fetch("/api/clientes?crm=1").then((r) => j<ClienteCrm[]>(r)),
  clienteCentral: (id: string) => fetch(`/api/clientes/${encodeURIComponent(id)}/central`).then((r) => j<CentralCliente>(r)),
  clienteNotas: (id: string) => fetch(`/api/clientes/${encodeURIComponent(id)}/notas`).then((r) => j<{ notas: { id: string; texto: string; usuario_nome: string | null; criado_em: string }[]; historico: { campo: string; de: string | null; para: string | null; usuario_nome: string | null; criado_em: string }[] }>(r)),
  clienteNotaNova: (id: string, texto: string) => jsonPost(`/api/clientes/${encodeURIComponent(id)}/notas`, { texto }).then((r) => j<{ ok?: boolean; error?: string }>(r)),
  obterCliente: (id: string) => fetch(`/api/clientes/${id}`).then((r) => j<ClienteFicha>(r)),
  // ETAPA 6 — carteiras (vendedor interno)
  vendedoresInternos: () => fetch("/api/clientes/vendedores-internos").then((r) => j<{ id: string; nome: string }[]>(r)),
  setClienteVendedor: (id: string, usuario_id: string | null) => jsonPost(`/api/clientes/${encodeURIComponent(id)}/vendedor`, { usuario_id }).then((r) => j<{ ok?: boolean; error?: string }>(r)),
  setClienteVendedorLote: (ids: string[], usuario_id: string | null) => jsonPost("/api/clientes/vendedor-lote", { ids, usuario_id }).then((r) => j<{ ok?: boolean; mudados?: number; error?: string }>(r)),
  clienteVendedorHist: (id: string) => fetch(`/api/clientes/${encodeURIComponent(id)}/vendedor-hist`).then((r) => j<{ de_nome: string; para_nome: string; por_nome: string | null; quando: string }[]>(r)),
  // ETAPA 6 — notificações individuais do CRM (pop-up "seu cliente fez um pedido")
  crmNotificacoes: (hist = false) => fetch(`/api/atendimento/crm-notificacoes${hist ? "?hist=1" : ""}`).then((r) => j<{ agora: string; notificacoes: CrmNotificacao[] }>(r)),
  crmNotificacaoVista: (id: string) => jsonPost("/api/atendimento/crm-notificacoes/visto", { id }).then((r) => j<{ ok: boolean }>(r)),
  // Varredura por CNPJ na Receita (situação + preenche cidade/UF/razão em branco). Roda um lote agora.
  enriquecerCnpj: (limite?: number) => jsonPost("/api/atendimento/enriquecer-cnpj", { limite }).then((r) => j<{ checados: number; inativos: number; faltam: number }>(r)),
  // Restaura os representantes pelos pedidos (desfaz nomes compridos do ERP vindos de importação).
  restaurarRepresentantes: () => jsonPost("/api/clientes/restaurar-representantes", {}).then((r) => j<{ ok: boolean; corrigidos: number }>(r)),
  // Marca clientes como prospectados hoje (ao criar campanha de reativação a partir da seleção).
  marcarProspectados: (ids: string[]) => jsonPost("/api/clientes/marcar-prospectados", { ids }).then((r) => j<{ ok: boolean; marcados: number }>(r)),
  salvarCliente: (b: Partial<ClienteCrm>) =>
    jsonPost("/api/clientes", b).then((r) => j<{ id: string; nome: string }>(r)),
  importarClientes: (b: { representante?: string; clientes: Record<string, string>[] }) =>
    jsonPost("/api/clientes/importar", b).then((r) => j<{ ok?: boolean; criados?: number; atualizados?: number; ignorados?: number; error?: string }>(r)),
  // CRM Funil de vendas
  funilBoard: () => fetch("/api/funil").then((r) => j<FunilBoard>(r)),
  sincronizarFunil: () => jsonPost("/api/funil/sincronizar", {}).then((r) => j<{ criados: number; removidos: number; ignorados: number }>(r)),
  reativarFunil: (dias?: number) => jsonPost(`/api/funil/reativacao${dias ? `?dias=${dias}` : ""}`, {}).then((r) => j<{ criados: number; dias: number }>(r)),
  assumirCliente: (cardId: string) => jsonPost(`/api/funil/${cardId}/assumir`, { autor: quemSou() }).then((r) => j<{ ok: boolean; error?: string }>(r)),
  excluirCard: (id: string) => fetch(`/api/funil/${id}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  // Lojas parceiras (vitrine)
  parceiros: () => fetch("/api/parceiros").then((r) => j<LojaParceira[]>(r)),
  salvarParceiro: (b: Partial<LojaParceira>) => jsonPost("/api/parceiros", b).then((r) => j<{ ok: boolean; id: string }>(r)),
  excluirParceiro: (id: string) => fetch(`/api/parceiros/${encodeURIComponent(id)}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  aprovarParceiro: (id: string) => jsonPost(`/api/parceiros/${encodeURIComponent(id)}/aprovar`, {}).then((r) => j<{ ok: boolean }>(r)),
  aprovarTodosParceiros: (filtro?: { uf?: string; cidade?: string }) => jsonPost("/api/parceiros/aprovar-todos", filtro ?? {}).then((r) => j<{ ok: boolean; aprovadas: number }>(r)),
  recusarParceiro: (id: string) => jsonPost(`/api/parceiros/${encodeURIComponent(id)}/recusar`, {}).then((r) => j<{ ok: boolean }>(r)),
  importarClientesParceiros: () => jsonPost("/api/parceiros/importar-clientes", {}).then((r) => j<{ ok: boolean; criados: number }>(r)),
  esconderLojasSemCompra: (b: { ano?: number; aplicar?: boolean; semData?: boolean }) =>
    jsonPost("/api/parceiros/esconder-sem-compra", b).then((r) => j<{ dry_run?: boolean; ok?: boolean; ano: number; total_vitrine: number; a_esconder?: number; escondidas?: number; exemplos?: { nome: string; uf: string | null; cidade: string | null; ultima: string | null }[] }>(r)),
  // Treino da Big (base de conhecimento)
  conhecimento: () => fetch("/api/atendimento/conhecimento").then((r) => j<IaConhecimento[]>(r)),
  salvarConhecimento: (b: Partial<IaConhecimento>) => jsonPost("/api/atendimento/conhecimento", b).then((r) => j<{ ok: boolean; id: string }>(r)),
  excluirConhecimento: (id: string) => fetch(`/api/atendimento/conhecimento/${encodeURIComponent(id)}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  // Setores do atendimento
  atendSetores: () => fetch("/api/atendimento/setores").then((r) => j<AtendSetor[]>(r)),
  atendSalvarSetor: (b: { id?: string; nome: string; membros: string[]; ativo?: boolean }) => jsonPost("/api/atendimento/setores", b).then((r) => j<{ ok: boolean; id: string }>(r)),
  atendExcluirSetor: (id: string) => fetch(`/api/atendimento/setores/${encodeURIComponent(id)}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  // Enviar uma conversa para um SETOR inteiro (cai na fila e avisa os membros do setor).
  atendEnviarSetor: (id: string, setor: string) => jsonPost(`/api/atendimento/${encodeURIComponent(id)}/setor`, { setor }).then((r) => j<{ ok: boolean; setor: string }>(r)),
  // Painel do gestor
  atendPainel: () => fetch("/api/atendimento/painel").then((r) => j<AtendPainel>(r)),
  abrirConversaDoCard: (b: { telefone?: string | null; nome?: string | null; card_id?: string; cliente_id?: string; criar_card?: boolean; destino?: "prospeccao" | "atendimento" }) =>
    jsonPost("/api/atendimento/abrir-conversa", b).then((r) => j<{ id?: string; card_id?: string | null; error?: string }>(r)),
  // Robô de atendimento (WhatsApp)
  atendBoard: (usuario?: string, gestor?: boolean) => getT(`/api/atendimento?usuario=${encodeURIComponent(usuario || "")}&gestor=${gestor ? 1 : 0}`).then((r) => j<AtendBoard>(r)),
  // Reativa a IA em vários leads (manda uma saudação e devolve pra Big recomeçar o atendimento).
  atendReativarIa: (ids: string[]) => jsonPost("/api/atendimento/reativar-ia", { ids }).then((r) => j<{ ok: boolean; reativados: number }>(r)),
  // Busca em TODAS as conversas no servidor (acha até as que o quadro não carregou).
  atendBuscarTudo: (q: string) => getT(`/api/atendimento/buscar/tudo?q=${encodeURIComponent(q)}`).then((r) => j<{ resultados: { id: string; telefone: string; nome: string | null; contato_nome: string | null; cnpj: string | null; cidade: string | null; uf: string | null; estado: string | null; responsavel: string | null; ultima_msg: string | null; coluna: string }[] }>(r)),
  atendColunas: () => fetch("/api/atendimento/colunas").then((r) => j<{ colunas: AtendColuna[] }>(r)),
  atendSalvarColunas: (extra: { id?: string; label: string; cor: string }[], ordem: string[]) =>
    jsonPost("/api/atendimento/colunas", { extra, ordem }).then((r) => j<{ ok: boolean; colunas: AtendColuna[] }>(r)),
  atendMoverColuna: (id: string, coluna: string) =>
    jsonPost(`/api/atendimento/${id}/coluna`, { coluna }).then((r) => j<{ ok: boolean }>(r)),
  atendEncerrar: (id: string, autor?: string, reabrir?: boolean) =>
    jsonPost(`/api/atendimento/${id}/encerrar`, { autor, reabrir }).then((r) => j<{ ok: boolean }>(r)),
  atendFotoPerfil: (id: string) => fetch(`/api/atendimento/${id}/foto-perfil`).then((r) => j<{ link: string | null }>(r)),
  atendExcluirConversa: (id: string) => fetch(`/api/atendimento/${id}/excluir`, { method: "POST" }).then((r) => j<{ ok: boolean }>(r)),
  atendCampanhas: () => fetch("/api/atendimento/campanhas").then((r) => j<{ id: string; nome: string | null; mensagem: string; intervalo_seg: number; status: string; criado_em: string; total: number; enviados: number; pendentes: number; falhas: number; iniciar_em: string | null; no_quadro: number | null; arquivo_url: string | null; arquivo_tipo: string | null; arquivo_nome: string | null; arquivo_ext: string | null }[]>(r)),
  atendCampanhaQuadro: (id: string, mostrar: boolean) => jsonPost(`/api/atendimento/campanhas/${id}/quadro`, { mostrar }).then((r) => j<{ ok: boolean; no_quadro: number }>(r)),
  atendCampanhaAlvos: (id: string) => fetch(`/api/atendimento/campanhas/${id}/alvos`).then((r) => j<{ alvos: { telefone: string; nome: string | null }[] }>(r)),
  atendCampanhaLista: (id: string) => fetch(`/api/atendimento/campanhas/${id}/lista`).then((r) => j<{ contatos: { nome: string | null; telefone: string; status: string; respondeu: boolean; motivo: string | null }[]; responderam: number }>(r)),
  atendCriarCampanha: (b: { nome?: string; mensagem: string; intervalo_seg: number; alvos: { telefone: string; nome?: string }[]; rascunho?: boolean; iniciar_em?: number; arquivo_url?: string; arquivo_tipo?: string; arquivo_nome?: string; arquivo_ext?: string }) =>
    jsonPost("/api/atendimento/campanhas", b).then((r) => j<{ ok: boolean; id: string; total: number; error?: string }>(r)),
  atendCampanhaUpload: (file: File) => { const fd = new FormData(); fd.append("file", file); return fetch("/api/atendimento/campanhas/upload", { method: "POST", body: fd }).then((r) => j<{ ok: boolean; url: string; tipo: string; nome: string; ext: string; error?: string }>(r)); },
  atendInteressesContatos: () =>
    fetch("/api/atendimento/interesses-contatos").then((r) => j<{ contatos: { telefone: string; palavras: string }[] }>(r)),
  atendStatusCampanha: (id: string, status: string) =>
    jsonPost(`/api/atendimento/campanhas/${id}/status`, { status }).then((r) => j<{ ok: boolean }>(r)),
  atendDispararCampanha: (id: string) =>
    jsonPost(`/api/atendimento/campanhas/${id}/disparar`, {}).then((r) => j<{ ok: boolean; enviado?: boolean; motivo?: string }>(r)),
  atendEditarCampanha: (id: string, b: { nome?: string; mensagem: string; intervalo_seg: number; arquivo_url?: string; arquivo_tipo?: string; arquivo_nome?: string; arquivo_ext?: string }) =>
    jsonPost(`/api/atendimento/campanhas/${id}/editar`, b).then((r) => j<{ ok: boolean; error?: string }>(r)),
  atendContatosEmCampanha: () =>
    fetch("/api/atendimento/campanhas/em-campanha").then((r) => j<{ telefones: string[]; detalhes?: { telefone: string; campanha: string; data: string | null }[] }>(r)),
  atendFonteCatalogo: (dias: number) =>
    fetch(`/api/atendimento/campanhas/fonte-catalogo?dias=${dias}`).then((r) => j<{ viewers: { telefone: string; nome: string; regiao: string; rep: string; ts: number }[]; total: number; bloqueados: number; optout: number; dias: number; error?: string }>(r)),
  // ── Postagens em grupo (lojista / pessoa física) ──
  atendGruposLista: () => getT("/api/atendimento/grupos/lista").then((r) => j<{ grupos: { id: string; nome: string }[]; numero_big: string }>(r)),
  atendGruposBuscar: () => jsonPost("/api/atendimento/grupos/buscar", {}).then((r) => j<{ ok: boolean; achados: number; grupos: { id: string; nome: string }[]; error?: string }>(r)),
  atendGruposDiagnostico: () => getT("/api/atendimento/grupos/diagnostico").then((r) => j<{ ultimo: string; error?: string }>(r)),
  // ── Reservas de peças (quem pede primeiro leva) ──
  atendReservaPecas: () => getT("/api/atendimento/reservas/pecas").then((r) => j<{ pecas: { id: string; nome: string; cor: string | null; tamanho: string | null; quantidade: number; foto_url: string | null; ativo: number; criado_em: string; reservadas: number }[] }>(r)),
  atendReservaSalvarPeca: (b: { id?: string; nome: string; cor?: string; tamanho?: string; quantidade: number; foto_url?: string; ativo?: boolean }) =>
    jsonPost("/api/atendimento/reservas/pecas", b).then((r) => j<{ ok: boolean; id: string; error?: string }>(r)),
  atendReservaDelPeca: (id: string) => fetch(`/api/atendimento/reservas/pecas/${id}`, { method: "DELETE", headers: { ...authHeaders() } }).then((r) => j<{ ok: boolean }>(r)),
  atendReservaFila: (pecaId: string) => getT(`/api/atendimento/reservas/fila/${pecaId}`).then((r) => j<{ fila: { id: string; conversa_id: string | null; telefone: string | null; cliente_nome: string | null; cliente_fantasia?: string | null; cliente_razao?: string | null; cliente_cod?: string | null; cliente_doc?: string | null; quando: string; status: string; obs: string | null }[] }>(r)),
  atendReservar: (b: { peca_id: string; conversa_id?: string; telefone?: string; cliente_nome?: string; obs?: string }) =>
    jsonPost("/api/atendimento/reservas", b).then((r) => j<{ ok: boolean; id: string; error?: string }>(r)),
  atendReservaStatus: (id: string, status: string) => jsonPost(`/api/atendimento/reservas/${id}/status`, { status }).then((r) => j<{ ok: boolean }>(r)),
  atendReservaDel: (id: string) => fetch(`/api/atendimento/reservas/${id}`, { method: "DELETE", headers: { ...authHeaders() } }).then((r) => j<{ ok: boolean }>(r)),
  atendReservasConversa: (convId: string) => getT(`/api/atendimento/reservas/conversa/${convId}`).then((r) => j<{ reservas: { id: string; peca_id: string; quando: string; status: string; peca_nome: string; cor: string | null; tamanho: string | null; foto_url: string | null }[] }>(r)),
  atendGrupoPostar: (b: { grupos: { id: string; nome?: string }[]; mensagem?: string; comLink?: boolean; linkTexto?: string; arquivo_url?: string; arquivo_tipo?: string; arquivo_nome?: string; arquivo_ext?: string }) =>
    jsonPost("/api/atendimento/grupos/postar", b).then((r) => j<{ ok: boolean; enviados: number; falhas: string[]; error?: string }>(r)),
  atendGrupoAgendar: (b: { grupos: { id: string; nome?: string }[]; mensagem?: string; comLink?: boolean; linkTexto?: string; arquivo_url?: string; arquivo_tipo?: string; arquivo_nome?: string; arquivo_ext?: string; quando?: number; recorrencia?: string; dia_semana?: number; hora?: string }) =>
    jsonPost("/api/atendimento/grupos/agendar", b).then((r) => j<{ ok: boolean; criados: number; error?: string }>(r)),
  atendGruposAgendados: () => getT("/api/atendimento/grupos/agendados").then((r) => j<{ posts: { id: string; grupo_id: string; grupo_nome: string | null; mensagem: string; com_link: number; arquivo_nome: string | null; quando: string | null; recorrencia: string; dia_semana: number | null; hora: string | null; ativo: number; ultimo_envio_em: string | null }[] }>(r)),
  atendGrupoAgendadoAtivo: (id: string, on: boolean) => jsonPost(`/api/atendimento/grupos/agendados/${id}/ativo`, { on }).then((r) => j<{ ok: boolean }>(r)),
  atendGrupoAgendadoDel: (id: string) => fetch(`/api/atendimento/grupos/agendados/${id}`, { method: "DELETE", headers: { ...authHeaders() } }).then((r) => j<{ ok: boolean }>(r)),
  atendConversa: (id: string) => getT(`/api/atendimento/${id}`).then((r) => j<AtendConversaDetalhe>(r)),
  atendEntrada: (b: { telefone: string; texto: string }) =>
    jsonPost("/api/atendimento/entrada", b).then((r) => j<AtendResposta>(r)),
  atendReset: (telefone: string) =>
    jsonPost("/api/atendimento/reset", { telefone }).then((r) => j<{ ok: boolean; removida: boolean }>(r)),
  atendAssumir: (id: string, responsavel: string, pendente?: boolean) =>
    jsonPost(`/api/atendimento/${id}/assumir`, { responsavel, pendente }).then((r) => j<{ ok: boolean }>(r)),
  atendLiberarResponsavel: (id: string) =>
    jsonPost(`/api/atendimento/${id}/liberar-responsavel`, {}).then((r) => j<{ ok: boolean }>(r)),
  atendIaAssumir: (id: string) =>
    jsonPost(`/api/atendimento/${id}/ia-assumir`, {}).then((r) => j<{ ok: boolean; ia_ligada: boolean; respondeu: boolean }>(r)),
  atendLembrete: (id: string, on?: boolean) =>
    jsonPost(`/api/atendimento/${id}/lembrete`, on === undefined ? {} : { on }).then((r) => j<{ ok: boolean; lembrete: boolean }>(r)),
  atendSilenciar: (id: string, on?: boolean) =>
    jsonPost(`/api/atendimento/${id}/silenciar`, on === undefined ? {} : { on }).then((r) => j<{ ok: boolean; silenciado: boolean }>(r)),
  atendStatusCliente: (id: string, status: string) =>
    jsonPost(`/api/atendimento/${id}/status-cliente`, { status }).then((r) => j<{ ok: boolean; status: string | null }>(r)),
  atendJuntarDuplicados: () =>
    jsonPost("/api/atendimento/juntar-duplicados", {}).then((r) => j<{ ok: boolean; mesclados: number; removidos: number }>(r)),
  atendCruzarBase: () =>
    jsonPost("/api/atendimento/cruzar-base", {}).then((r) => j<{ ok: boolean; ligados: number; nomes: number }>(r)),
  atendConsultarCnpj: (cnpj: string) =>
    jsonPost("/api/atendimento/consultar-cnpj", { cnpj }).then((r) => j<{ ok: boolean; achou: boolean; na_base?: boolean; ativa?: boolean; nome?: string | null; cidade?: string | null; uf?: string | null; representante?: string | null; razao_social?: string | null; situacao?: string | null; receita?: string; erro_rede?: boolean; fonte?: string }>(r)),
  atendAgendarIa: (id: string, quando: number | null, mensagem?: string) =>
    jsonPost(`/api/atendimento/${id}/agendar-ia`, quando === null ? { cancelar: true } : { quando, mensagem }).then((r) => j<{ ok: boolean; agendado: number | null }>(r)),
  atendExcluirMsg: (id: string, msgId: string, paraTodos: boolean) =>
    jsonPost(`/api/atendimento/${id}/mensagem/${msgId}/excluir`, { paraTodos }).then((r) => j<{ ok: boolean; paraTodos: boolean; revogada: boolean; motivo?: string }>(r)),
  atendEncaminharMsg: (id: string, msgId: string, dest: { telefone?: string; conversaId?: string }) =>
    jsonPost(`/api/atendimento/${id}/mensagem/${msgId}/encaminhar`, dest).then((r) => j<{ ok: boolean }>(r)),
  atendEditarMsg: (id: string, msgId: string, texto: string) =>
    jsonPost(`/api/atendimento/${id}/mensagem/${msgId}/editar`, { texto }).then((r) => j<{ ok: boolean; editadoZap: boolean; motivo?: string }>(r)),
  atendReenviarMsg: (id: string, msgId: string) =>
    jsonPost(`/api/atendimento/${id}/mensagem/${msgId}/reenviar`, {}).then((r) => j<{ ok: boolean; enviado: boolean; motivo?: string }>(r)),
  atendContatosWhatsapp: () =>
    fetch("/api/atendimento/contatos-whatsapp").then((r) => j<{ contatos: { nome: string; telefone: string; foto?: string | null }[]; erro?: string }>(r)),
  atendNovaConversa: (b: { telefone: string; texto?: string; nome?: string; responsavel?: string }) =>
    jsonPost("/api/atendimento/nova-conversa", b).then((r) => j<{ ok: boolean; conversa_id: string; error?: string }>(r)),
  atendEnviarCatalogo: (id: string) =>
    jsonPost(`/api/atendimento/${id}/enviar-catalogo`, {}).then((r) => j<{ ok: boolean }>(r)),
  atendHistoricoCompras: (id: string) =>
    fetch(`/api/atendimento/${id}/historico-compras`).then((r) => j<{ ok: boolean; identificado: boolean; nome: string; compras: { numero: string; data_compra: string; data_nf: string; valor: number; forma: string; situacao: string; etapa: string }[] }>(r)),
  atendClienteLigado: (id: string) =>
    fetch(`/api/atendimento/${id}/cliente-ligado`).then((r) => j<{ ok: boolean; ligado: boolean; id?: string; nome?: string }>(r)),
  atendCatalogoTexto: (id: string) =>
    fetch(`/api/atendimento/${id}/catalogo-texto`).then((r) => j<{ texto: string }>(r)),
  atendSalvarEquipe: (equipe_numeros: string) =>
    jsonPost("/api/atendimento/config", { equipe_numeros }).then((r) => j<{ ok: boolean }>(r)),
  atendEnviar: (id: string, b: { texto: string; autor?: string; responder_a?: string }) =>
    jsonPost(`/api/atendimento/${id}/enviar`, b).then((r) => j<{ ok: boolean }>(r)),
  atendRespostas: () =>
    fetch(`/api/atendimento/respostas?u=${encodeURIComponent(getUser()?.usuario || "")}`).then((r) => j<RespostaPronta[]>(r)),
  atendSalvarRespostas: (respostas: RespostaPronta[]) =>
    jsonPost("/api/atendimento/respostas", { usuario: getUser()?.usuario || "", respostas }).then((r) => j<{ ok: boolean; respostas: RespostaPronta[] }>(r)),
  atendRespostasEmpresa: () =>
    fetch("/api/atendimento/respostas-empresa").then((r) => j<RespostaPronta[]>(r)),
  atendSalvarRespostasEmpresa: (respostas: RespostaPronta[]) =>
    jsonPost("/api/atendimento/respostas-empresa", { respostas }).then((r) => j<{ ok: boolean; respostas: RespostaPronta[] }>(r)),
  // Sobe um anexo pra uma resposta pronta (devolve a key que fica salva na resposta).
  atendRespostaUpload: (file: File) => { const fd = new FormData(); fd.append("file", file); return fetch("/api/atendimento/respostas/upload", { method: "POST", body: fd }).then((r) => j<{ ok: boolean; key: string; nome: string; ct: string; url: string; error?: string }>(r)); },
  // Envia uma resposta pronta COM anexo (arquivo + texto como legenda).
  atendEnviarResposta: (id: string, b: { arquivo_key: string; arquivo_nome?: string; texto?: string; autor?: string }) =>
    jsonPost(`/api/atendimento/${id}/enviar-resposta`, b).then((r) => j<{ ok: boolean; error?: string }>(r)),
  atendAutorizar: (id: string, representante?: string) =>
    jsonPost(`/api/atendimento/${id}/autorizar`, { representante }).then((r) => j<{ ok: boolean; representante: string }>(r)),
  atendNaoPerturbe: (id: string, nao_perturbe: boolean) =>
    jsonPost(`/api/atendimento/${id}/nao-perturbe`, { nao_perturbe }).then((r) => j<{ ok: boolean }>(r)),
  atendSalvarDados: (id: string, b: { contato_nome?: string; nome?: string; razao_social?: string; setor?: string; cnpj?: string; cidade?: string; uf?: string; lojista?: string; representante?: string }) =>
    jsonPost(`/api/atendimento/${id}/dados`, b).then((r) => j<{ ok: boolean }>(r)),
  atendNota: (id: string, b: { texto: string; autor?: string }) =>
    jsonPost(`/api/atendimento/${id}/nota`, b).then((r) => j<{ ok: boolean }>(r)),
  atendEnviarArquivo: (id: string, file: File, autor?: string, legenda?: string, signal?: AbortSignal) => {
    const fd = new FormData();
    fd.append("file", file);
    if (autor) fd.append("autor", autor);
    if (legenda) fd.append("legenda", legenda);
    // Tempo-limite: em conexão instável (tablet), o upload podia ficar "Enviando…" pra sempre.
    // Aborta em 90s e devolve um erro claro pra o botão destravar.
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 90000);
    // Se o usuário clicar em "Cancelar", o signal externo aborta o envio na hora.
    let cancelado = false;
    if (signal) {
      if (signal.aborted) { cancelado = true; ctrl.abort(); }
      else signal.addEventListener("abort", () => { cancelado = true; ctrl.abort(); }, { once: true });
    }
    return fetch(`/api/atendimento/${id}/enviar-arquivo`, { method: "POST", body: fd, signal: ctrl.signal, headers: authHeaders() })
      .then((r) => j<{ ok: boolean; enviado: boolean; motivo?: string; url: string }>(r))
      .catch((e) => {
        if ((e as Error)?.name === "AbortError") {
          if (cancelado) throw new Error("cancelado");
          throw new Error("demorou demais (conexão lenta). Tente de novo.");
        }
        throw e;
      })
      .finally(() => clearTimeout(t));
  },
  atendSugerir: (id: string) =>
    jsonPost(`/api/atendimento/${id}/sugerir`, {}).then((r) => j<{ sugestao: string }>(r)),
  atendArquivosRapidos: () => fetch("/api/atendimento/arquivos-rapidos").then((r) => j<{ arquivos: ArqRapido[] }>(r)),
  atendSalvarArquivoRapido: (file: File, nome?: string) => { const fd = new FormData(); fd.append("file", file); if (nome) fd.append("nome", nome); return fetch("/api/atendimento/arquivos-rapidos", { method: "POST", body: fd }).then((r) => j<{ ok: boolean; arquivos: ArqRapido[]; error?: string }>(r)); },
  atendExcluirArquivoRapido: (aid: string) => fetch(`/api/atendimento/arquivos-rapidos/${encodeURIComponent(aid)}`, { method: "DELETE" }).then((r) => j<{ ok: boolean; arquivos: ArqRapido[] }>(r)),
  atendEnviarRapido: (id: string, aid: string, autor?: string) => jsonPost(`/api/atendimento/${id}/enviar-rapido`, { aid, autor }).then((r) => j<{ ok: boolean; error?: string }>(r)),
  atendConfig: () => fetch("/api/atendimento/config").then((r) => j<ZapiConfig>(r)),
  atendSalvarConfig: (b: Partial<Omit<ZapiConfig, "webhook_url">>) =>
    jsonPost("/api/atendimento/config", b).then((r) => j<{ ok: boolean }>(r)),
  atendTestarZapi: (telefone: string) =>
    jsonPost("/api/atendimento/config/testar", { telefone }).then((r) => j<{ enviado: boolean; motivo?: string }>(r)),
  atendTestarIa: () =>
    jsonPost("/api/atendimento/ia-teste", {}).then((r) => j<{ ok: boolean; ia_ligada: boolean; erro?: string; tentativas: { modelo: string; ok: boolean; resposta?: string; erro?: string }[] }>(r)),
  atendSincronizarCatalogo: () =>
    jsonPost("/api/atendimento/sincronizar-catalogo", {}).then((r) => j<{ ok: boolean; novos: number; backfill?: number; logTotal?: number; logErro?: string; logUrl?: string; catalogoConversas?: number; ultimoTs?: string }>(r)),
  funilCard: (id: string) => fetch(`/api/funil/${id}`).then((r) => j<FunilCardDetalhe>(r)),
  criarCard: (b: { nome: string; whatsapp: string; cidade?: string; uf?: string; responsavel?: string; cliente_id?: string }) =>
    jsonPost("/api/funil", b).then((r) => j<{ id: string; nome: string }>(r)),
  atualizarCard: (id: string, b: Record<string, unknown>) =>
    fetch(`/api/funil/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }).then((r) => j<{ ok: boolean }>(r)),
  addTarefaFunil: (id: string, b: { titulo: string; vence_em?: string; responsavel?: string }) =>
    jsonPost(`/api/funil/${id}/tarefa`, b).then((r) => j<{ id: string }>(r)),
  concluirTarefaFunil: (tid: string) =>
    jsonPost(`/api/funil/tarefa/${tid}/concluir`, {}).then((r) => j<{ ok: boolean }>(r)),
  addEventoFunil: (id: string, b: { tipo: string; texto: string; autor?: string }) =>
    jsonPost(`/api/funil/${id}/evento`, b).then((r) => j<{ ok: boolean }>(r)),
  listarModelos: () => fetch("/api/modelos").then((r) => j<Modelo[]>(r)),
  // Lê um PDF de pedido (sem salvar) e devolve os itens — usado para testar a
  // impressão de etiquetas a partir de um arquivo, sem depender de pedido salvo.
  importarPedidoPdf: (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return fetch("/api/pedidos/importar", { method: "POST", body: fd }).then((r) =>
      j<{ numero_erp?: string; cliente_nome?: string; itens: { produto: string; ref?: string; cor_grade?: string; tamanho?: string; qtd: number; parte: string }[]; metodo: string }>(r));
  },
  // Etiquetas (impressão A4) de um ou mais pedidos — só itens de produção.
  etiquetasImpressas: (ids: string[]) => fetch(`/api/pedidos/etiquetas/impressas?ids=${encodeURIComponent(ids.join(","))}`).then((r) => j<{ uid: string; tipo: "barras" | "costura" }[]>(r)),
  etiquetasImprimir: (tipo: "barras" | "costura", itens: { pedido_id: string; uid: string }[], senha?: string) => jsonPost("/api/pedidos/etiquetas/imprimir", { tipo, itens, senha }).then((r) => r.json() as Promise<{ ok?: boolean; error?: string; msg?: string; ja?: number }>),
  etiquetasPedidos: (ids: string[]) =>
    fetch("/api/pedidos/etiquetas?ids=" + encodeURIComponent(ids.join(","))).then((r) => j<{ pedido_id: string; pedido: string | null; cliente: string; modelo: string; tamanho: string | null; cor: string | null; qtd: number; composicao: string | null; ref: string | null; kit: number; doc?: string | null }[]>(r)),
  // O endereço do logo exige o crachá (Authorization); <img src> e fetch cru da tela NÃO levam o token e davam 401 (logo quebrado).
  // Por isso baixamos o arquivo aqui, com o token, e entregamos um endereço blob: que a tela e a impressão leem sem login.
  marcasEtiqueta: async () => {
    const lista = await fetch("/api/etiquetas/marcas").then((r) => j<import("./etiquetaComposicao").MarcaEtq[]>(r));
    return Promise.all(lista.map(async (m) => {
      if (!m.logo || !m.logo.startsWith("/api/")) return m;
      try { const r = await fetch(m.logo, { cache: "no-store" }); if (!r.ok) return { ...m, logo: null }; return { ...m, logo: URL.createObjectURL(await r.blob()) }; } catch { return { ...m, logo: null }; }
    }));
  },
  salvarMarcaEtiqueta: (fd: FormData) => fetch("/api/etiquetas/marcas", { method: "POST", body: fd }).then((r) => j<{ ok: boolean }>(r)),
  excluirMarcaEtiqueta: (id: string) => fetch("/api/etiquetas/marcas/" + encodeURIComponent(id), { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  modelosEtiqueta: () => fetch("/api/etiquetas/modelos").then((r) => j<import("./etiquetaDoc").ModeloSalvo[]>(r)),
  salvarModeloEtiqueta: (m: unknown) => fetch("/api/etiquetas/modelos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(m) }).then((r) => j<{ ok: boolean; id: string }>(r)),
  duplicarModeloEtiqueta: (id: string) => fetch("/api/etiquetas/modelos/" + id + "/duplicar", { method: "POST" }).then((r) => j<{ ok: boolean; id: string }>(r)),
  padraoModeloEtiqueta: (id: string) => fetch("/api/etiquetas/modelos/" + id + "/padrao", { method: "POST" }).then((r) => j<{ ok: boolean }>(r)),
  excluirModeloEtiqueta: (id: string) => fetch("/api/etiquetas/modelos/" + id, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  etqClienteProdutos: (doc: string) => fetch("/api/etiquetas/cliente-produtos?doc=" + encodeURIComponent(doc)).then((r) => j<{ produtos: { ref: string; nome: string | null; composicao: string | null; modelo_id: string | null; composicao_cliente: string | null }[] }>(r)),
  etqClienteProdutosTodas: () => fetch("/api/etiquetas/cliente-produtos/todas").then((r) => j<{ cliente_doc: string; ref: string; modelo_id: string | null; composicao: string | null }[]>(r)),
  salvarEtqClienteProdutos: (doc: string, itens: { ref: string; modelo_id: string | null; composicao: string | null }[]) => fetch("/api/etiquetas/cliente-produtos", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ doc, itens }) }).then((r) => j<{ ok: boolean; gravados: number }>(r)),
  clientesEtiqueta: (q: string) => fetch("/api/etiquetas/clientes?q=" + encodeURIComponent(q)).then((r) => j<{ id: string; nome: string; doc: string; cliente_fantasia?: string | null; cliente_razao?: string | null; cliente_cod?: string | null; cliente_doc?: string | null; }[]>(r)),
  versoesModeloEtiqueta: (id: string) => fetch("/api/etiquetas/modelos/" + id + "/versoes").then((r) => j<{ id: number; nome: string | null; criado_em: string; criado_por: string | null; doc: import("./etiquetaDoc").EtqDoc }[]>(r)),
  kitReceitaEtiqueta: (refs: string[]) => fetch("/api/etiquetas/kit-receita?refs=" + encodeURIComponent(refs.join(","))).then((r) => j<Record<string, { ref: string; nome: string | null; quantidade: number; tamanho: string | null; medida: string | null; composicao: string | null }[]>>(r)),
  // Trocar item de pedido do catálogo (Separação) — só quem tem a função pedido.trocar_item
  trocarItemSituacao: (id: string, leve = false) => fetch("/api/pedidos/" + encodeURIComponent(id) + "/trocar-item" + (leve ? "?leve=1" : "")).then((r) => j<TrocaSituacao>(r)),
  trocarItemHistorico: (id: string) => fetch("/api/pedidos/" + encodeURIComponent(id) + "/trocar-item/historico").then((r) => j<TrocaHistorico[]>(r)),
  trocarItemOpcoes: (id: string, busca: string) => fetch("/api/pedidos/" + encodeURIComponent(id) + "/trocar-item/opcoes?busca=" + encodeURIComponent(busca)).then((r) => j<TrocaOpcoes>(r)),
  trocarItemEnviar: (id: string, corpo: Record<string, unknown>) => fetch("/api/pedidos/" + encodeURIComponent(id) + "/trocar-item", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) }).then((r) => j<TrocaResultado>(r)),
  medidasEtiqueta: (refs: string[]) => fetch("/api/etiquetas/medidas?refs=" + encodeURIComponent(refs.join(","))).then((r) => j<Record<string, Record<string, string>>>(r)),
  composicaoModelo: () => fetch("/api/etiquetas/composicao-modelo").then((r) => j<import("./etiquetaComposicao").ModeloComp>(r)),
  salvarComposicaoModelo: (m: unknown) => fetch("/api/etiquetas/composicao-modelo", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(m) }).then((r) => j<{ ok: boolean }>(r)),
  // Estoque das etiquetas de colar (por produto · tamanho · cor).
  listarEstoqueEtiquetas: (produto: string) =>
    fetch("/api/etiquetas?produto=" + encodeURIComponent(produto)).then((r) => j<{ tamanho: string; cor: string; saldo: number; minimo: number }[]>(r)),
  entradaEtiquetas: (produto: string, itens: { tamanho: string; cor: string; quantidade: number }[]) =>
    movimentar("/api/etiquetas/entrada", { produto, itens }).then((r) => j<{ ok: boolean; itens: number }>(r)),
  // Modelos de etiqueta (config da folha) salvos no servidor — sincronizam entre computadores.
  listarPresetsEtiqueta: () => fetch("/api/etiquetas/presets").then((r) => j<{ nome: string; cfg: Record<string, number | string> }[]>(r)),
  salvarPresetEtiqueta: (nome: string, cfg: unknown) =>
    jsonPost("/api/etiquetas/presets", { nome, cfg }).then((r) => j<{ ok: boolean; nome: string }>(r)),
  excluirPresetEtiqueta: (nome: string) =>
    fetch(`/api/etiquetas/presets/${encodeURIComponent(nome)}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  obterModelo: (nome: string) =>
    fetch(`/api/modelos/${encodeURIComponent(nome)}`).then((r) => j<ModeloDetalhe>(r)),
  salvarModelo: (
    m: Modelo & { cores?: string[]; tamanhos?: { tamanho: string; peso: number | null; tempo: number | null }[]; materiais?: { tamanho: string; material_id: string; quantidade: number | null; unidade?: string | null; obs?: string | null; status?: string; fonte?: string; cor_produto?: string | null }[]; combinacoes?: { nome: string; guias: { guia: string; cor: string }[] }[] },
    de?: string
  ) =>
    fetch("/api/modelos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(de && de !== m.nome ? { ...m, de } : m),
    }).then((r) => j<Modelo>(r)),
  importarModelos: (itens: { nome: string; ref?: string }[]) =>
    fetch("/api/modelos/bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ itens }),
    }).then((r) => j<{ ok: boolean; total: number }>(r)),
  excluirModelo: (nome: string) =>
    fetch(`/api/modelos/${encodeURIComponent(nome)}`, { method: "DELETE" }).then((r) =>
      j<{ ok: boolean }>(r)
    ),
  // ── Coleções ──────────────────────────────────────────────────────────────
  listarColecoes: () => fetch("/api/colecoes").then((r) => j<Colecao[]>(r)),
  salvarColecao: (b: { id?: string; nome: string; ordem?: number }) =>
    jsonPost("/api/colecoes", b).then((r) => j<Colecao>(r)),
  excluirColecao: (id: string) =>
    fetch(`/api/colecoes/${encodeURIComponent(id)}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  produtosDaColecao: (id: string) =>
    fetch(`/api/colecoes/${encodeURIComponent(id)}/produtos`).then((r) => j<ColecaoProduto[]>(r)),
  salvarProdutosColecao: (id: string, produtos: { modelo_nome: string; fio_id?: string | null }[]) =>
    jsonPost(`/api/colecoes/${encodeURIComponent(id)}/produtos`, { produtos }).then((r) => j<{ ok: boolean; total: number }>(r)),
  listarCores: () => fetch("/api/cores").then((r) => j<Cor[]>(r)),
  // Estoque de fio por cor (kg): entrada/baixa/ajuste + extrato.
  movFio: (nome: string, b: { tipo: "entrada" | "baixa" | "ajuste"; quantidade: number; motivo?: string }) =>
    movimentar(`/api/cores/${encodeURIComponent(nome)}/mov`, b).then((r) => j<{ nome: string; saldo: number }>(r)),
  movimentosFio: (nome: string) =>
    fetch(`/api/cores/${encodeURIComponent(nome)}/movimentos`).then((r) => j<{ tipo: string; quantidade: number; motivo: string | null; pedido_id: string | null; criado_em: string }[]>(r)),
  bulkCores: (texto: string, fio_id: string | null) =>
    jsonPost("/api/cores/bulk", { texto, fio_id }).then((r) => j<{ total: number; criados: number; ignorados: number; cores: string[] }>(r)),
  salvarCor: (cor: Cor & { de?: string }) =>
    fetch("/api/cores", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cor),
    }).then((r) => j<Cor>(r)),
  excluirCor: (nome: string) =>
    fetch(`/api/cores/${encodeURIComponent(nome)}`, { method: "DELETE" }).then((r) =>
      j<{ ok: boolean }>(r)
    ),
  atribuirFioCores: (fio_id: string | null, cores: string[]) =>
    jsonPost("/api/cores/atribuir-fio", { fio_id, cores }).then((r) => j<{ ok: boolean; atualizadas: number }>(r)),
  listarTiposFio: () => fetch("/api/tipos-fio").then((r) => j<TipoFio[]>(r)),
  salvarTipoFio: (b: { id?: string; nome: string; fornecedor_id: string | null; cor?: string | null; preco?: number | null }) =>
    jsonPost("/api/tipos-fio", b).then((r) => j<TipoFio>(r)),
  excluirTipoFio: (id: string) =>
    fetch(`/api/tipos-fio/${encodeURIComponent(id)}`, { method: "DELETE" }).then((r) =>
      j<{ ok: boolean }>(r)
    ),
  listarTamanhos: () => fetch("/api/tamanhos").then((r) => j<Tamanho[]>(r)),
  salvarTamanho: (b: { id?: string; nome: string; ordem: number }) =>
    jsonPost("/api/tamanhos", b).then((r) => j<Tamanho>(r)),
  bulkTamanhos: (texto: string) =>
    jsonPost("/api/tamanhos/bulk", { texto }).then((r) => j<{ total: number; criados: number; ignorados: number; ordenados: string[] }>(r)),
  listarMateriais: (categoria?: string) =>
    fetch("/api/materiais" + (categoria ? `?categoria=${categoria}` : "")).then((r) => j<Material[]>(r)),
  salvarMaterial: (b: Partial<Material>) =>
    jsonPost("/api/materiais", b).then((r) => j<{ id: string }>(r)),
  excluirTodosMateriais: (categoria: string) =>
    jsonPost("/api/materiais/excluir-todos", { categoria }).then((r) => j<{ ok: boolean; excluidos: number }>(r)),
  alterarMassaMateriais: (ids: string[], campo: string, valor: string) =>
    jsonPost("/api/materiais/alterar-massa", { ids, campo, valor }).then((r) => j<{ ok: boolean; alterados: number }>(r)),
  excluirMaterial: (id: string) =>
    fetch(`/api/materiais/${encodeURIComponent(id)}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  // Insumos (categorias dinâmicas de material)
  listarCategoriasMaterial: () =>
    fetch("/api/materiais/categorias").then((r) => j<MaterialCategoriaDef[]>(r)),
  salvarCategoriaMaterial: (b: { id?: string; nome: string; cor?: string | null; icone?: string | null; ordem?: number; usa_cor?: boolean | number }) =>
    jsonPost("/api/materiais/categorias", b).then((r) => j<MaterialCategoriaDef>(r)),
  excluirCategoriaMaterial: (id: string) =>
    fetch(`/api/materiais/categorias/${encodeURIComponent(id)}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  // Movimenta estoque do material (entrada de compra, baixa, ajuste)
  movMaterial: (id: string, b: { tipo: "entrada" | "baixa" | "ajuste"; quantidade: number; motivo?: string; alvo?: "saldo" | "caixas" }) =>
    movimentar(`/api/materiais/${encodeURIComponent(id)}/mov`, b).then((r) => j<{ id: string; saldo: number; caixas: number }>(r)),
  movimentosMaterial: (id: string) =>
    fetch(`/api/materiais/${encodeURIComponent(id)}/movimentos`).then((r) => j<{ tipo: string; quantidade: number; motivo: string | null; pedido_id: string | null; fonte: string | null; criado_em: string }[]>(r)),
  // Sugestão de compras (saldo abaixo do mínimo)
  comprasMateriais: () =>
    fetch("/api/materiais/compras").then((r) => j<CompraSugestao[]>(r)),
  testarAvisoEstoque: (ids?: string[]) =>
    jsonPost("/api/materiais/testar-aviso", ids && ids.length ? { ids } : {}).then((r) => j<{ ok: boolean; numero: string; materiais: number; motivo?: string }>(r)),
  // Envia a ORDEM DE COMPRA (gerada em PDF no servidor) pro WhatsApp do gestor.
  enviarOrdemCompra: (b: {
    fornecedor: string;
    empresa: { nome?: string; cnpj?: string; endereco?: string; telefone?: string; email?: string };
    fornecedorDados: { nome?: string; contato?: string; telefone?: string; email?: string; cnpj?: string };
    itens: { nome: string; tamanho?: string | null; cor?: string | null; codigo?: string | null; unidade?: string | null; qtd: number; preco?: number | null }[];
  }) =>
    jsonPost("/api/materiais/ordem-compra/enviar", b).then((r) => j<{ ok: boolean; numero: string; motivo?: string }>(r)),
  // ── Ordens de compra PERSISTIDAS (PCP cria → gestor aprova → envia) ──────────
  criarOrdemCompra: (b: {
    fornecedor: string; fornecedor_id?: string | null;
    empresa: { nome?: string; cnpj?: string; endereco?: string; telefone?: string; email?: string };
    fornecedorDados: { nome?: string; contato?: string; telefone?: string; email?: string; cnpj?: string };
    obs?: string; forma_pagamento?: string; data_entrega?: string;
    itens: OrdemCompraItemIn[];
  }) => jsonPost("/api/compras/ordens", b).then((r) => j<{ ok: boolean; id: string; numero: string; aviso?: boolean }>(r)),
  listarOrdensCompra: (status?: string) =>
    fetch("/api/compras/ordens" + (status ? `?status=${encodeURIComponent(status)}` : "")).then((r) => j<OrdemCompra[]>(r)),
  obterOrdemCompra: (id: string) =>
    fetch(`/api/compras/ordens/${encodeURIComponent(id)}`).then((r) => j<OrdemCompraDetalhe>(r)),
  editarOrdemCompra: (id: string, b: { obs?: string; forma_pagamento?: string; data_entrega?: string; itens?: OrdemCompraItemIn[] }) =>
    fetch(`/api/compras/ordens/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }).then((r) => j<{ ok: boolean; ordem: OrdemCompraDetalhe }>(r)),
  cotarOrdemCompra: (id: string) =>
    jsonPost(`/api/compras/ordens/${encodeURIComponent(id)}/cotar`, {}).then((r) => j<{ ok: boolean; ordem: OrdemCompraDetalhe }>(r)),
  aprovarOrdemCompra: (id: string) =>
    jsonPost(`/api/compras/ordens/${encodeURIComponent(id)}/aprovar`, {}).then((r) => j<{ ok: boolean; status: string; numero?: string; motivo?: string }>(r)),
  recusarOrdemCompra: (id: string, motivo?: string) =>
    jsonPost(`/api/compras/ordens/${encodeURIComponent(id)}/recusar`, { motivo }).then((r) => j<{ ok: boolean; status: string }>(r)),
  excluirOrdemCompra: (id: string) =>
    fetch(`/api/compras/ordens/${encodeURIComponent(id)}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  ordemCompraPdf: (id: string) =>
    fetch(`/api/compras/ordens/${encodeURIComponent(id)}/pdf`).then(async (r) => { if (!r.ok) throw new Error("Não consegui gerar o PDF desta ordem."); return r.blob(); }),
  ordemCompartilhar: (id: string) =>
    fetch(`/api/compras/ordens/${encodeURIComponent(id)}/compartilhar`).then((r) => j<{ pdf_url: string; numero: string; fornecedor_nome: string; fornecedor_telefone: string }>(r)),
  ordemEnviarFornecedor: (id: string, telefone: string) =>
    jsonPost(`/api/compras/ordens/${encodeURIComponent(id)}/enviar-fornecedor`, { telefone }).then((r) => j<{ ok: boolean; motivo?: string; error?: string }>(r)),
  receberOrdemCompra: (id: string, itens: { id: string; qtd: number }[]) =>
    movimentar(`/api/compras/ordens/${encodeURIComponent(id)}/receber`, { itens }).then((r) => j<{ ok: boolean; recebidos?: number; motivo?: string; ordem?: OrdemCompraDetalhe }>(r)),
  // Mapa de refil (medida do produto → medida do refil)
  listarRefilMapa: () =>
    fetch("/api/materiais/refil-mapa").then((r) => j<RefilMapa[]>(r)),
  salvarRefilMapa: (b: RefilMapa) =>
    jsonPost("/api/materiais/refil-mapa", b).then((r) => j<RefilMapa>(r)),
  excluirRefilMapa: (medida: string) =>
    fetch(`/api/materiais/refil-mapa/${encodeURIComponent(medida)}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  // Colar em massa (uma linha = um registro; colunas por Tab/;/,)
  bulkMateriais: (categoria: string, texto: string, opts?: { colunas?: string[]; labels?: string[]; nomeTemplate?: string; defaults?: Record<string, string> }) =>
    jsonPost("/api/materiais/bulk", { categoria, texto, ...(opts || {}) }).then((r) => j<BulkResult>(r)),
  bulkTiposFio: (texto: string) =>
    jsonPost("/api/tipos-fio/bulk", { texto }).then((r) => j<BulkResult>(r)),
  bulkOperadores: (texto: string) =>
    jsonPost("/api/operadores/bulk", { texto }).then((r) => j<BulkResult>(r)),
  bulkFornecedores: (texto: string) =>
    jsonPost("/api/fornecedores/bulk", { texto }).then((r) => j<BulkResult>(r)),
  excluirTamanho: (id: string) =>
    fetch(`/api/tamanhos/${encodeURIComponent(id)}`, { method: "DELETE" }).then((r) =>
      j<{ ok: boolean }>(r)
    ),
  enviarFotoCor: (nome: string, file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return fetch(`/api/cores/${encodeURIComponent(nome)}/foto`, { method: "POST", body: fd }).then(
      (r) => j<{ ok: boolean; foto_key: string }>(r)
    );
  },
  excluirFotoCor: (nome: string) =>
    fetch(`/api/cores/${encodeURIComponent(nome)}/foto`, { method: "DELETE" }).then((r) =>
      j<{ ok: boolean }>(r)
    ),
  fotoCorUrl: (nome: string) => `/api/cores/${encodeURIComponent(nome)}/foto`,
  listarTasseis: () => fetch("/api/tasseis").then((r) => j<Tassel[]>(r)),
  salvarTassel: (t: Tassel) =>
    fetch("/api/tasseis", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(t),
    }).then((r) => j<Tassel>(r)),
  excluirTassel: (cor: string, tamanho: string) =>
    fetch(`/api/tasseis/${encodeURIComponent(cor)}/${encodeURIComponent(tamanho)}`, {
      method: "DELETE",
    }).then((r) => j<{ ok: boolean }>(r)),
  listarProducao: (setor = "tecelagem") =>
    fetch(`/api/producao?setor=${encodeURIComponent(setor)}`).then((r) => j<CardProducao[]>(r)),
  // Aviso de urgência do Corte (WhatsApp): números do corte + gerente, e testar agora.
  avisosCorteGet: () =>
    fetch("/api/producao/avisos-corte").then((r) => j<{ corte: string[]; gerente: string[] }>(r)),
  avisosCorteSalvar: (corte: string[], gerente: string[]) =>
    jsonPost("/api/producao/avisos-corte", { corte, gerente }).then((r) => j<{ ok: boolean; corte: string[]; gerente: string[] }>(r)),
  avisosCorteTestar: () =>
    jsonPost("/api/producao/avisos-corte/testar", {}).then((r) => j<{ enviados: number; urgentes: number; msg: string; numeros: number }>(r)),
  // WhatsApp que recebe o aviso automático de entrada no estoque.
  obterEstoqueWpp: () => fetch("/api/produtos/estoque-wpp").then((r) => j<{ numeros: string[]; numero: string }>(r)),
  salvarEstoqueWpp: (numeros: string[]) =>
    fetch("/api/produtos/estoque-wpp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ numeros }) }).then((r) => j<{ ok: boolean; numeros: string[] }>(r)),
  // PCP: tira o cadeado do pedido (exige a função pcp.liberar + senha do usuário logado).
  quemLibera: () => fetch("/api/pedidos/liberar/usuarios").then((r) => j<{ id: string; nome: string }[]>(r)),
  liberarPedido: (pedido_id: string, senha: string, parte?: string, usuario_id?: string) =>
    fetch(`/api/pedidos/${pedido_id}/liberar`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ senha, parte, usuario_id }),
    }).then((r) => j<{ ok: boolean; error?: string; parte?: string | null; restam?: number }>(r)),
  dashboard: () => fetch("/api/dashboard").then((r) => j<DashboardData>(r)),
  tvTecelagem: () => fetch("/api/dashboard/tecelagem").then((r) => j<TvTecelagemData>(r)),
  tvCostura: () => fetch("/api/dashboard/costura").then((r) => j<TvCosturaData>(r)),
  tvRevisao: () => fetch("/api/dashboard/revisao").then((r) => j<TvRevisaoData>(r)),
  addAviso: (texto: string) =>
    fetch("/api/dashboard/avisos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ texto }),
    }).then((r) => j<{ id: string; texto: string }>(r)),
  removerAviso: (id: string) =>
    fetch(`/api/dashboard/avisos/${id}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  historicoPedidoProducao: (pedido_id: string) =>
    fetch(`/api/producao/historico-pedido/${encodeURIComponent(pedido_id)}`).then((r) => j<{ permitido: boolean; eventos: { em: string; tipo: string; descricao: string; usuario: string | null; antes?: string | null; depois?: string | null }[] }>(r)),
  detalheProducao: (pedido_id: string, parte: string) =>
    fetch(`/api/producao/${pedido_id}/${encodeURIComponent(parte)}`).then((r) =>
      j<
        CardProducao & {
          vendedor?: string | null;
          observacao?: string | null;
          codigo_terceiro?: string | null;
          aqui?: string; // setor desta visão (pra colorir a localização)
          localizacoes?: { setor: string; pecas: number }[]; // resumo: quantas peças em cada setor
          blocos: { modelo: string; ref: string; rotRef?: string; comp: string; cor: string; total: number; localizacao?: string; sizes: { tipo: string; tamanho: string; qtd: number; rot?: string; cod?: string; conferir?: string; chave?: string; localizacao?: string; em_espera?: boolean; tassel?: boolean }[] }[];
        }
      >(r)
    ),
  // Peças já tecidas (marcadas item a item no modal "Visualizar pedido").
  tecidasProducao: (pedido_id: string, parte: string) =>
    fetch(`/api/producao/${pedido_id}/${encodeURIComponent(parte)}/tecidas`).then((r) =>
      j<{ itens: { chave: string; qtd: number }[]; total: number }>(r)),
  marcarTecida: (pedido_id: string, parte: string, b: { chave: string; qtd: number; marcado: boolean }) =>
    fetch(`/api/producao/${pedido_id}/${encodeURIComponent(parte)}/tecidas`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b),
    }).then((r) => j<{ ok: boolean; total: number }>(r)),
  salvarCodigoTerceiro: (pedido_id: string, codigo: string) =>
    fetch(`/api/pedidos/${pedido_id}/codigo-terceiro`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ codigo }),
    }).then((r) => j<{ ok: boolean; codigo_terceiro: string | null }>(r)),
  atualizarProducao: (
    pedido_id: string,
    parte: string,
    body: { status: string; setor?: string; maquina?: string; operador?: string; agente?: string }
  ) =>
    fetch(`/api/producao/${pedido_id}/${encodeURIComponent(parte)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then((r) => j<{ ok: boolean; desmembrou?: boolean; conclusaoSuspeita?: boolean; foraSetor?: boolean; aguardando?: string; juntou?: string[] }>(r)),
  // Pausar/Retomar a produção (para/continua o cronômetro; o status segue 'fazendo').
  // Pausar EXIGE um motivo (validado no backend); observação é opcional.
  pausarProducao: (pedido_id: string, parte: string, motivo_id: string, observacao?: string) =>
    jsonPost(`/api/producao/${pedido_id}/${encodeURIComponent(parte)}/pausar`, { motivo_id, observacao: observacao || "" }).then((r) => j<{ ok?: boolean; error?: string; msg?: string }>(r)),
  retomarProducao: (pedido_id: string, parte: string) =>
    fetch(`/api/producao/${pedido_id}/${encodeURIComponent(parte)}/retomar`, { method: "POST" }).then((r) => j<{ ok?: boolean; error?: string; msg?: string }>(r)),
  // Envio parcial por peças (docs/14): manda X peças já prontas de um setor p/ o próximo.
  // Envia uma COR completa pra frente (parcial por cor — docs/14). rotulo = a cor enviada.
  // CORTE: corta só as linhas escolhidas (peça + cor + tamanho); o resto fica aguardando na mesma linha do pedido.
  cortarLinhasProducao: (pedido_id: string, parte: string, linhas: string[], operador?: string) =>
    jsonPost(`/api/producao/${pedido_id}/${encodeURIComponent(parte)}/cortar-linhas`, { linhas, operador }).then((r) => j<{ ok?: boolean; cortando?: number; aguardando?: number; error?: string; msg?: string }>(r)),
  enviarParcialProducao: (pedido_id: string, parte: string, pecas: number, rotulo?: string, de_setor?: string) =>
    jsonPost(`/api/producao/${pedido_id}/${encodeURIComponent(parte)}/enviar-parcial`, { pecas, rotulo, de_setor }).then((r) => j<{ ok?: boolean; enviadas?: number; restante?: number; destino?: string; parcial?: boolean; error?: string; msg?: string }>(r)),
  // Ficha de peças por setor + últimos envios (inclui a cor/rótulo já enviada).
  fichaPecasProducao: (pedido_id: string, parte: string) =>
    fetch(`/api/producao/${pedido_id}/${encodeURIComponent(parte)}/pecas`).then((r) => j<{ setores: { setor: string; pecas: number; status: string }[]; envios: { de_setor: string; para_setor: string; pecas: number; parcial: number; rotulo: string | null; por: string; em: string }[] }>(r)),
  // Motivos de pausa ativos para um setor (usado pela janela de pausa).
  pausaMotivos: (setor: string) =>
    fetch(`/api/pausas/motivos?setor=${encodeURIComponent(setor)}`).then((r) => j<{ id: string; nome: string }[]>(r)),
  // Cadastro de motivos (Master): listar todos, criar e editar (ativar/desativar, setores, nome).
  acessosLojaGerarSenha: (tipo: "cliente" | "rep", id: string, senha?: string) => jsonPost("/api/acessos-loja/gerar-senha", { tipo, id, senha }).then((r) => j<{ ok?: boolean; nome?: string; cnpj?: string; tipo_doc?: string; senha?: string; error?: string; msg?: string }>(r)),
  acessosLojaEnviarWhats: (tipo: "cliente" | "rep", id: string, telefone: string, senha: string) => jsonPost("/api/acessos-loja/enviar-whatsapp", { tipo, id, telefone, senha }).then((r) => j<{ ok?: boolean; motivo?: string; error?: string; msg?: string }>(r)),
  acessosLojaBloquear: (tipo: "cliente" | "rep", id: string, bloquear: boolean) => jsonPost("/api/acessos-loja/bloquear", { tipo, id, bloquear }).then((r) => j<{ ok?: boolean; error?: string; msg?: string }>(r)),
  acessosLojaCorrigirDoc: (tipo: "cliente" | "rep", id: string, documento: string) => jsonPost("/api/acessos-loja/corrigir-documento", { tipo, id, documento }).then((r) => j<{ ok?: boolean; error?: string; msg?: string }>(r)),
  // Gestão de Catálogos V3: devolve a resposta crua (a tela mostra a mensagem do servidor quando recusa).
  catalogoV3: (caminho: string, corpo?: unknown): Promise<Response> => (corpo === undefined ? fetch("/api/visibilidade" + caminho) : jsonPost("/api/visibilidade" + caminho, corpo)),
  visibilidadeListar: () => fetch(`/api/visibilidade`).then((r) => j<VisResposta>(r)),
  catalogoInternoLancar: () => jsonPost("/api/loja/interno-lancar", {}).then((r) => j<{ ok?: boolean; url?: string; error?: string }>(r)),
  visRestricaoListar: (modelo: string) => fetch(`/api/visibilidade/restricao?modelo=${encodeURIComponent(modelo)}`).then((r) => j<{ clientes: { id: string; nome: string; cnpj: string }[] }>(r)),
  visRestricaoSalvar: (modelo: string, cliente_id: string, remover = false) => jsonPost("/api/visibilidade/restricao", { modelo, cliente_id, remover }).then((r) => j<{ ok?: boolean; error?: string }>(r)),
  visClientesBuscar: (q: string) => fetch(`/api/visibilidade/clientes?q=${encodeURIComponent(q)}`).then((r) => j<{ clientes: { id: string; nome: string; cnpj: string; cidade: string; uf: string; cliente_fantasia?: string | null; cliente_razao?: string | null; cliente_cod?: string | null; cliente_doc?: string | null; }[] }>(r)),
  visAgrupar: (bases: string[], nome: string) => jsonPost("/api/visibilidade/agrupar", { bases, nome }).then((r) => j<{ ok?: boolean; modelo?: string; error?: string; msg?: string }>(r)),
  visDesagrupar: (base: string) => jsonPost("/api/visibilidade/desagrupar", { base }).then((r) => j<{ ok?: boolean; error?: string }>(r)),
  visibilidadeLiberar: (modelo: string, aguardar = false, semKt = false, grupo = "") => jsonPost("/api/visibilidade/liberar", { modelo, aguardar, sem_kt: semKt, ...(grupo ? { grupo } : {}) }).then((r) => j<{ ok?: boolean; n?: number; error?: string; msg?: string }>(r)),
  visibilidadeLista: (b: { tipo: "categoria" | "colecao"; id?: number; nome?: string; ordem?: number; ativa?: boolean; excluir?: boolean; descricao?: string; imagem?: string; estado?: string; publica_em?: string | null; usarDoSyntech?: boolean }) => jsonPost("/api/visibilidade/lista", b).then((r) => j<{ ok?: boolean; error?: string }>(r)),
  visibilidadeSituacao: () => fetch("/api/visibilidade/situacao-comercial").then((r) => j<{ ok?: boolean; linha?: Record<string, "fora_de_linha" | "futuro">; sem_estoque?: string[] }>(r)),
  visibilidadeSituacaoSalvar: (grupo: string, modelos: string[], linha: "em_linha" | "fora_de_linha" | "futuro") => jsonPost("/api/visibilidade/situacao-comercial", { grupo, modelos, linha }) as Promise<{ ok?: boolean; n?: number; error?: string; msg?: string }>,
  visibilidadeEfetiva: () => fetch("/api/visibilidade/efetiva").then((r) => j<{ ok?: boolean; por?: Record<string, string>; nova?: Record<string, string>; regra_nova?: boolean }>(r)),
  visibilidadeAlvo: () => fetch("/api/visibilidade/alvo").then((r) => j<{ ok?: boolean; regra_nova?: boolean; esconde?: { chave: string; alvo: string }[] }>(r)),
  visibilidadeAlvoSalvar: (chaves: string[], alvo: "interno" | "representante" | "cliente", esconder: boolean) => fetch("/api/visibilidade/alvo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chaves, alvo, esconder }) }).then((r) => j<{ ok?: boolean; n?: number; error?: string; msg?: string }>(r)),
  catalogoHistorico: (area = "", q = "", limite = 100) => fetch("/api/visibilidade/historico?area=" + encodeURIComponent(area) + "&q=" + encodeURIComponent(q) + "&limite=" + limite).then((r) => j<{ itens?: HistoricoItem[] }>(r)),
  visibilidadeGrupoTarja: (grupo: string, modelos: string[], tarja: string | null) => jsonPost("/api/visibilidade/grupo-tarja", { grupo, modelos, tarja }).then((r) => j<{ ok?: boolean; n?: number; error?: string; msg?: string }>(r)),
  visibilidadeGrupoCfg: (grupo: string, modelos: string[], campos: { categoria_id?: number | null; colecao_id?: number | null }) => jsonPost("/api/visibilidade/grupo-cfg", { grupo, modelos, ...campos }).then((r) => j<{ ok?: boolean; n?: number; error?: string; msg?: string }>(r)),
  visibilidadeModeloCfg: (modelo: string, categoria_id: number | null, colecao_id: number | null) => jsonPost("/api/visibilidade/modelo-cfg", { modelo, categoria_id, colecao_id }).then((r) => j<{ ok?: boolean; error?: string }>(r)),
  visibilidadeSalvar: (base: string, visibilidade: string, obs?: string) => jsonPost("/api/visibilidade", { base, visibilidade, obs }).then((r) => j<{ ok?: boolean; error?: string; msg?: string }>(r)),
  clienteLinkCatalogo: (id: string) => fetch(`/api/clientes/${encodeURIComponent(id)}/link-catalogo`).then((r) => j<{ ok: boolean; link: string; rep_nome: string }>(r)),
  acessoWppRelatorio: () => fetch(`/api/acessos-loja/whatsapp`).then((r) => j<RelatorioWpp>(r)),
  acessoWppTeste: (cnpj: string) => jsonPost("/api/acessos-loja/whatsapp/teste", { cnpj }).then((r) => j<{ ok?: boolean; error?: string; msg?: string }>(r)),
  acessoWppLigar: (ligar: boolean) => jsonPost("/api/acessos-loja/whatsapp/ligar", { ligar }).then((r) => j<{ ok?: boolean; error?: string; msg?: string }>(r)),
  acessoWppNumero: (id: string, whatsapp: string) => jsonPost("/api/acessos-loja/whatsapp/numero", { id, whatsapp }).then((r) => j<{ ok?: boolean; error?: string; msg?: string }>(r)),
  acessoWppResponsavel: (nucleo: string, liberar: boolean) => jsonPost("/api/acessos-loja/whatsapp/responsavel", { nucleo, liberar }).then((r) => j<{ ok?: boolean; error?: string; msg?: string }>(r)),
  acessosLojaDiagnostico: () => fetch(`/api/acessos-loja/diagnostico`).then((r) => j<DiagAcessos>(r)),
  pausaMotivosTodos: () =>
    fetch(`/api/pausas/motivos/todos`).then((r) => j<{ id: string; nome: string; ativo: boolean; setores: string[] }[]>(r)),
  criarPausaMotivo: (body: { nome: string; setores?: string[]; ativo?: boolean }) =>
    jsonPost(`/api/pausas/motivos`, body).then((r) => j<{ ok?: boolean; id?: string; error?: string; msg?: string }>(r)),
  editarPausaMotivo: (id: string, body: { nome?: string; setores?: string[]; ativo?: boolean }) =>
    fetch(`/api/pausas/motivos/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => j<{ ok?: boolean; error?: string; msg?: string }>(r)),
  desmembrarProducao: (pedido_id: string, parte: string) =>
    fetch(`/api/producao/${pedido_id}/${encodeURIComponent(parte)}/desmembrar`, { method: "POST" }).then((r) => j<{ ok: boolean; criados: number }>(r)),
  // Retirada de emergência: tira 1 pedido inteiro da explosão (segue individual até o Corte).
  retirarPedidoExplosao: (pedido_id: string, origem: string) =>
    fetch(`/api/producao/retirar-explosao/${pedido_id}/${encodeURIComponent(origem)}`, { method: "POST" }).then((r) => j<{ ok: boolean; criados: number }>(r)),
  concluirProducao: (pedido_id: string, parte: string) =>
    fetch(`/api/producao/${pedido_id}/${encodeURIComponent(parte)}/concluir`, { method: "POST" }).then((r) => j<{ ok: boolean }>(r)),
  avisosPedido: (id: string) => fetch(`/api/pedidos/${encodeURIComponent(id)}/avisos`).then((r) => j<AvisoPedido[]>(r)),
  addAvisoPedido: (id: string, setor: string, texto: string) => jsonPost(`/api/pedidos/${encodeURIComponent(id)}/avisos`, { setor, texto }).then((r) => j<AvisoPedido>(r)),
  removerAvisoPedido: (id: string, avisoId: string) =>
    fetch(`/api/pedidos/${encodeURIComponent(id)}/avisos/${encodeURIComponent(avisoId)}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  relatorioProducaoDetalhado: (q: { de?: string; ate?: string; setor?: string; operador?: string; flag?: string } = {}) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v) p.set(k, v);
    const qs = p.toString();
    return fetch(`/api/producao/relatorio/detalhado${qs ? "?" + qs : ""}`).then((r) => j<RelProducaoDetalhado>(r));
  },
  // Relatório de estoque (histórico entrada/saída) — só gestor/admin.
  relatorioEstoqueMov: (q: { de?: string; ate?: string; tipo?: string; classe?: string; busca?: string; usuario?: string } = {}) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v) p.set(k, v);
    const qs = p.toString();
    return fetch(`/api/produtos/relatorio/estoque${qs ? "?" + qs : ""}`).then((r) => j<RelEstoqueMov>(r));
  },

  // Integração ERP — pedidos aguardando conferência (porta de entrada).
  erpPendentes: () => fetch("/api/integracao/pendentes").then((r) => j<ErpPendente[]>(r)),
  erpPendenteDetalhe: (id: string) => fetch(`/api/integracao/pendentes/${encodeURIComponent(id)}`).then((r) => j<ErpPendenteDetalhe>(r)),
  erpSetDataEntrega: (id: string, dataISO: string | null) => jsonPost(`/api/integracao/pendentes/${encodeURIComponent(id)}/data-entrega`, { data_entrega: dataISO }).then((r) => j<{ ok: boolean; data_entrega: string | null }>(r)),
  erpAprovar: (id: string, entrega?: "junto" | "separado") => jsonPost(`/api/integracao/pendentes/${encodeURIComponent(id)}/aprovar`, entrega ? { entrega } : {}).then((r) => j<{ ok: boolean }>(r)),
  erpAceitar: (id: string) => jsonPost(`/api/integracao/pendentes/${encodeURIComponent(id)}/aceitar`, {}).then((r) => j<{ ok: boolean }>(r)),
  erpExcluir: (ids: string[]) => jsonPost("/api/integracao/pendentes/excluir", { ids }).then((r) => j<{ ok: boolean; excluidos: string[]; bloqueados: { id: string; numero: string | null; motivo: string }[] }>(r)),
  erpRecusar: (id: string) => jsonPost(`/api/integracao/pendentes/${encodeURIComponent(id)}/recusar`, {}).then((r) => j<{ ok: boolean }>(r)),
  erpPreverExplosao: (ids: string[]) => jsonPost("/api/integracao/aprovar-lote/previa", { ids }).then((r) => j<{ ok: boolean; codigo_pai: string }>(r)),
  erpConferirItens: (ids: string[]) => jsonPost("/api/pedidos/conferir-itens", { ids }).then((r) => j<{ avisos: { pedido: string; item: string; texto: string }[] }>(r)),
  erpAprovarLote: (ids: string[], entregas?: Record<string, string>, codigo_pai?: string) => jsonPost("/api/integracao/aprovar-lote", { ids, ...(entregas ? { entregas } : {}), ...(codigo_pai ? { codigo_pai } : {}) }).then((r) => j<{ ok: boolean; pedido_id: string; codigo_pai: string; pedidos: number }>(r)),
  // DESFAZER explosão: volta os pedidos pra "A conferir" (só se nada foi tecido ainda).
  erpDesfazerExplosao: (id: string) => jsonPost(`/api/integracao/explosao/${encodeURIComponent(id)}/desfazer`, {}).then((r) => j<{ ok: boolean; voltaram: number }>(r)),
  // ETAPA 5 — pop-up do PCP (pedidos recém-chegados em "Para conferir", ainda não tratados).
  pcpNotificacoes: () => fetch("/api/integracao/pcp-notificacoes").then((r) => j<{ agora: string; notificacoes: PcpNotificacao[] }>(r)),
  pcpNotificacaoVista: (id: string) => jsonPost("/api/integracao/pcp-notificacoes/visto", { id }).then((r) => j<{ ok: boolean }>(r)),
  // Lista enxuta de usuários (id+nome) p/ o seletor "quem recebe o aviso" na config da loja.
  usuariosBasico: () => fetch("/api/integracao/usuarios-basico").then((r) => j<{ usuarios: { id: string; nome: string; usuario: string; admin: boolean }[] }>(r)),
  // ETAPA 7 — reservas protegidas (recebidas no Syntech) + conferência manual
  // Consulta (só leitura, só Master): quem segura cada peça reservada.
  reservasEstoque: () => fetch("/api/reservas"),
  reservasProtegidas: () => fetch("/api/integracao/reservas-protegidas").then((r) => j<{ agora: string; reservas: ReservaProtegida[] }>(r)),
  reservaLiberar: (pedido_id: string, motivo: string) => jsonPost("/api/integracao/reserva-liberar", { pedido_id, motivo }).then((r) => j<{ ok?: boolean; liberadas?: number; error?: string; msg?: string }>(r)),
  // Loja B2B — pedidos capturados pela loja (só gestor). modo: off|teste|on.
  lojaPedidoCompleto: (id: string) => fetch(`/api/integracao/loja-pedidos/${encodeURIComponent(id)}/completo`).then((r) => j<LojaPedidoCompleto>(r)),
  lojaPedidos: () => fetch("/api/integracao/loja-pedidos").then((r) => j<{ modo: string; pedidos: LojaPedido[]; cap: CapCentral | null }>(r)),
  lojaSenhaTroca: (id: string, acao: "forma_pagamento" | "ajustar_pecas" = "forma_pagamento") => jsonPost(`/api/integracao/loja-pedidos/${encodeURIComponent(id)}/senha-troca-pagamento`, { acao }).then((r) => j<{ ok: boolean; codigo: string }>(r)),
  lojaItensOpcoes: (id: string, busca: string) => fetch(`/api/integracao/loja-pedidos/${encodeURIComponent(id)}/itens-opcoes?busca=${encodeURIComponent(busca)}`).then((r) => j<TrocaOpcoes>(r)),
  lojaAjustarPecas: (id: string, b: { item_id?: string; nova_qtd?: number; setor?: string; novo?: { cod: string; tamanho_id: string; cor_id: string; qtd: number }; motivo: string; senha: string }) => jsonPost(`/api/integracao/loja-pedidos/${encodeURIComponent(id)}/ajustar-pecas`, b).then((r) => j<{ ok: boolean; codigos_novos: string[]; codigos_anulados: string[] }>(r)),
  lojaTrocarPagamento: (id: string, cod_prazo: string, senha: string) => jsonPost(`/api/integracao/loja-pedidos/${encodeURIComponent(id)}/forma-pagamento`, { cod_prazo, senha }).then((r) => j<{ ok: boolean }>(r)),
  lojaCondicao: (id: string, texto: string) => jsonPost(`/api/integracao/loja-pedidos/${encodeURIComponent(id)}/condicao`, { texto }).then((r) => j<{ ok: boolean }>(r)),
  lojaPrevisao: (id: string, data: string) => jsonPost(`/api/integracao/loja-pedidos/${encodeURIComponent(id)}/previsao`, { data }).then((r) => j<{ ok: boolean }>(r)),
  lojaLembreteNovo: (id: string, b: { titulo: string; descricao?: string; vence_em: string; responsavel?: string; prioridade?: string }) => jsonPost(`/api/integracao/loja-pedidos/${encodeURIComponent(id)}/lembretes`, b).then((r) => j<{ ok: boolean }>(r)),
  lojaLembreteAcao: (lid: string, b: { acao?: string; titulo?: string; descricao?: string; vence_em?: string; responsavel?: string; prioridade?: string }) => fetch(`/api/integracao/loja-lembretes/${encodeURIComponent(lid)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }).then((r) => j<{ ok: boolean }>(r)),
  lojaLembreteUsuarios: () => fetch("/api/integracao/loja-lembretes-usuarios").then((r) => j<{ usuarios: string[]; eu: string }>(r)),
  lojaRepresentantes: () => fetch("/api/integracao/loja-representantes").then((r) => j<{ representantes: { id: string; nome: string }[] }>(r)),
  lojaMudarRepresentante: (id: string, rep_id: string) => jsonPost(`/api/integracao/loja-pedidos/${encodeURIComponent(id)}/representante`, { rep_id }).then((r) => j<{ ok?: boolean; vendedor: string }>(r)),
  simuladorAbrir: (como: string, id: string) => jsonPost("/api/loja/simulador-lancar", { como, id }).then((r) => j<{ url: string }>(r)),
  simuladorLimpar: () => jsonPost("/api/loja/simulador-limpar", {}).then((r) => j<{ apagados: number }>(r)),
  lojaAprovarProducao: (id: string) => jsonPost(`/api/integracao/loja-pedidos/${encodeURIComponent(id)}/aprovar-producao`, {}).then((r) => j<{ numero: string }>(r)),
  lojaDevolver: (id: string, motivo: string) => jsonPost(`/api/integracao/loja-pedidos/${encodeURIComponent(id)}/devolver`, { motivo }).then((r) => j<{ ok?: boolean }>(r)),
  lojaDesfazerDevolucao: (id: string) => jsonPost(`/api/integracao/loja-pedidos/${encodeURIComponent(id)}/desfazer-devolucao`, {}).then((r) => j<{ ok?: boolean }>(r)),
  lojaPedidoDetalhe: (id: string) => fetch(`/api/integracao/loja-pedidos/${encodeURIComponent(id)}`).then((r) => j<{ pedido: LojaPedido; itens: LojaPedidoItem[] }>(r)),
  lojaLiberar: (id: string) => jsonPost(`/api/integracao/loja-pedidos/${encodeURIComponent(id)}/liberar`, {}).then((r) => j<{ ok: boolean }>(r)),
  lojaReenviar: (id: string, forcar?: boolean) => jsonPost(`/api/integracao/loja-pedidos/${encodeURIComponent(id)}/reenviar`, forcar ? { forcar: true } : {}).then((r) => j<{ ok: boolean }>(r)),
  lojaConfig: (modo: string) => jsonPost("/api/integracao/loja-config", { modo }).then((r) => j<{ ok: boolean; modo: string }>(r)),
  lojaExcluir: (id: string, motivo?: string) => fetch(`/api/integracao/loja-pedidos/${encodeURIComponent(id)}`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ motivo: motivo || "" }) }).then((r) => j<{ ok: boolean }>(r)),
  lojaAprovarManual: (id: string) => jsonPost(`/api/integracao/loja-pedidos/${encodeURIComponent(id)}/aprovar-manual`, {}).then((r) => j<{ ok?: boolean; error?: string }>(r)),
  lojaLimparTodos: () => jsonPost("/api/integracao/loja-pedidos/limpar-todos", {}).then((r) => j<{ ok: boolean }>(r)),
  // Fase S — fila de aprovação de cadastros de clientes vindos da loja.
  cadastrosLojaContagem: () => fetch("/api/clientes/pendentes-loja-contagem").then((r) => (r.ok ? r.json() : { n: 0 })) as Promise<{ n: number }>,
  cadastrosLoja: () => fetch("/api/clientes/pendentes-loja").then((r) => j<CadastroLoja[]>(r)),
  cadastroPrazos: () => fetch("/api/clientes/prazos-erp").then((r) => j<{ codigo: string; descricao: string }[]>(r)),
  cadastroAprovar: (id: string, regiao: string, cod_prazo: string) => jsonPost(`/api/clientes/${encodeURIComponent(id)}/aprovar-loja`, { regiao, cod_prazo }).then((r) => j<{ ok: boolean; criar_no_erp: boolean }>(r)),
  cadastroRecusar: (id: string) => jsonPost(`/api/clientes/${encodeURIComponent(id)}/recusar-loja`, {}).then((r) => j<{ ok: boolean }>(r)),
  cadastroLojaConfig: () => fetch("/api/clientes/loja-config").then((r) => j<{ criar_clientes: boolean }>(r)),
  cadastroLojaConfigSalvar: (criar_clientes: boolean) => jsonPost("/api/clientes/loja-config", { criar_clientes }).then((r) => j<{ ok: boolean; criar_clientes: boolean }>(r)),
  cadastroGerarAcesso: (arg: { id?: string; cnpj?: string; regiao?: string; cod_prazo?: string }) => jsonPost("/api/clientes/gerar-acesso-loja", arg).then((r) => j<{ ok: boolean; nome: string; link: string; tem_senha: boolean; error?: string; msg?: string }>(r)),
  clienteSalvarPrazos: (id: string, prazos: string[]) => jsonPost(`/api/clientes/${encodeURIComponent(id)}/prazos-loja`, { prazos }).then((r) => j<{ ok: boolean; prazos: string[]; error?: string }>(r)),
  representanteSalvarPrazos: (id: string, prazos: string[]) => jsonPost(`/api/representantes/${encodeURIComponent(id)}/prazos-loja`, { prazos }).then((r) => j<{ ok: boolean; prazos: string[]; error?: string }>(r)),
  cadastroSalvarPrazos: (id: string, prazos: string[]) => jsonPost(`/api/clientes/${encodeURIComponent(id)}/prazos-loja`, { prazos }).then((r) => j<{ ok: boolean; prazos: string[]; error?: string }>(r)),
  cadastroBuscarCliente: (q: string) => fetch("/api/clientes/buscar-loja?q=" + encodeURIComponent(q)).then((r) => j<ClienteCrm[]>(r)),
  repGerarAcesso: (id: string) => jsonPost("/api/clientes/gerar-acesso-rep", { id }).then((r) => j<{ ok: boolean; nome: string; email: string; link: string; tem_senha: boolean; error?: string; msg?: string }>(r)),
  // Catálogo seguro (teste): gera/revoga link com token por cliente (por CNPJ ou id).
  catalogoEmitirLink: (arg: { cnpj?: string; cliente_id?: string; dias?: number }) => jsonPost("/api/catalogo/emitir", arg).then((r) => j<{ ok?: boolean; nome?: string; cliente_id?: string; autorizado?: boolean; regiao?: string; url?: string; error?: string }>(r)),
  catalogoRevogar: (arg: { token?: string; cliente_id?: string }) => jsonPost("/api/catalogo/revogar", arg).then((r) => j<{ ok?: boolean; revogado?: string; error?: string }>(r)),
  // A Big cria a senha direto (sem link): cliente por {id|cnpj}+senha, rep por {id}+senha.
  cadastroDefinirSenha: (arg: { id?: string; cnpj?: string; senha: string; regiao?: string; cod_prazo?: string }) => jsonPost("/api/clientes/definir-senha-loja", arg).then((r) => j<{ ok: boolean; nome: string; error?: string; msg?: string }>(r)),
  repDefinirSenha: (id: string, senha: string) => jsonPost("/api/clientes/definir-senha-rep", { id, senha }).then((r) => j<{ ok: boolean; nome: string; email: string; error?: string; msg?: string }>(r)),
  // Banners da loja (cadastro pela dona) + upload da imagem no nosso R2.
  lojaBanners: () => fetch("/api/integracao/loja-banners").then((r) => j<{ banners: LojaBanner[]; intervalo: number }>(r)),
  lojaBannersSalvar: (banners: LojaBanner[], intervalo: number) => jsonPost("/api/integracao/loja-banners", { banners, intervalo }).then((r) => j<{ ok: boolean; n: number }>(r)),
  bannerUpload: (file: File) => { const fd = new FormData(); fd.append("file", file); return fetch("/api/integracao/banner-upload", { method: "POST", body: fd }).then((r) => j<{ ok: boolean; url: string; error?: string }>(r)); },
  // Vídeos e textos por produto (catálogo).
  catalogoProdutosExtra: () => fetch("/api/integracao/catalogo-produtos").then((r) => j<CatalogoProdutoExtra[]>(r)),
  produtoExtraSalvar: (id: string, video: string, texto: string) => jsonPost("/api/integracao/produto-extra", { id, video, texto }).then((r) => j<{ ok: boolean }>(r)),
  // Imagens da loja: foto do produto e foto da cor por modelo (upload no nosso R2).
  lojaImagens: () => fetch("/api/integracao/loja-imagens").then((r) => j<{ produtos: LojaImagemProduto[] }>(r)),
  lojaImagemUpload: (file: File) => { const fd = new FormData(); fd.append("file", file); return fetch("/api/integracao/loja-imagem-upload", { method: "POST", body: fd }).then((r) => j<{ ok: boolean; url: string; error?: string }>(r)); },
  lojaImagemSalvar: (tipo: "produto" | "cor", modelo: string, cor: string, foto: string) => jsonPost("/api/integracao/loja-imagem", { tipo, modelo, cor, foto }).then((r) => j<{ ok: boolean; removido?: boolean }>(r)),
  // Página inicial e páginas de categoria do catálogo novo.
  vitrineLer: () => fetch("/api/visibilidade/vitrine").then((r) => j<VitrineDados>(r)),
  vitrineSalvar: (vitrine: Vitrine) => fetch("/api/visibilidade/vitrine", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ vitrine }) }).then((r) => j<{ ok?: boolean; error?: string; msg?: string; vitrine?: Vitrine }>(r)),
  // Galeria do produto no catálogo (várias fotos e vídeos, gerais ou por cor).
  midiaLer: (id: string) => fetch(`/api/visibilidade/midia/${encodeURIComponent(id)}`).then((r) => j<GaleriaProduto>(r)),
  midiaPublicar: (id: string, itens: Midia[]) => fetch(`/api/visibilidade/midia/${encodeURIComponent(id)}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ itens }) }).then((r) => j<{ ok?: boolean; error?: string; msg?: string }>(r)),
  lojaVideoUpload: (file: File) => { const fd = new FormData(); fd.append("file", file); return fetch("/api/integracao/loja-video-upload", { method: "POST", body: fd }).then((r) => j<{ ok: boolean; url: string; error?: string }>(r)); },
  // Estoque de produtos espelhado do ERP (só leitura).
  erpSyncStatus: () =>
    fetch("/api/integracao/sync-status").then((r) =>
      j<{ estoque: { itens: number; atualizado_em: string | null }; produtos: { itens: number; atualizado_em: string | null }; ponte_versao?: string | null; diag?: { proc?: string; com_cor?: number; sem_detalhe?: number; itens?: number; produtos?: number; erro?: string; em?: string } | null; agora: string }>(r)),
  erpKitAlertas: () =>
    fetch("/api/integracao/kit-alertas").then((r) => j<{ alertas: { kit: string; cor: string; montaveis: number; faltando: string; sobrando: { peca: string; qtd: number }[] }[] }>(r)),
  erpEstoqueReset: () => jsonPost("/api/integracao/estoque-reset", {}).then((r) => j<{ ok: boolean }>(r)),
  erpDiagProduto: (busca: string) =>
    fetch("/api/integracao/diag-produto?format=json&busca=" + encodeURIComponent(busca)).then((r) =>
      j<{
        busca: string;
        produtos: { ref: string; nome: string | null; estoque_geral: number | null; cores: string | null; tamanhos: string | null; inativo: number }[];
        receita: { kit_ref: string; componente_ref: string; quantidade: number; tamanho: string | null }[];
        estoque_por_peca: Record<string, { ref: string | null; cor: string | null; tamanho: string | null; saldo: number }[]>;
        pecas_sem_espelho: string[];
      }>(r)),
  erpEstoque: (q?: { ref?: string; busca?: string; completo?: boolean }) => {
    const p = new URLSearchParams();
    if (q?.ref) p.set("ref", q.ref);
    if (q?.busca) p.set("busca", q.busca);
    if (q?.completo) p.set("completo", "1");
    const qs = p.toString();
    return fetch("/api/integracao/estoque" + (qs ? `?${qs}` : "")).then((r) =>
      j<{ produto: string | null; nome?: string | null; ref: string | null; cor: string | null; tamanho: string | null; medida?: string | null; codigo_tamanho?: string | null; saldo: number; pedido?: number; ped_compra?: number; reservado: number; disponivel: number; producao?: number; unidade: string | null; atualizado_em: string }[]>(r));
  },
  // Necessidade de produção (Pronta Entrega): kits montados + avulsos, com disponível/mínimo/status.
  producaoNecessidade: (todos?: boolean) =>
    fetch("/api/integracao/producao-necessidade" + (todos ? "?todos=1" : "")).then((r) =>
      j<{ resumo: NecessidadeResumo; unidades: UnidadePE[]; ops: OpAberta[]; producao_erp: UnidadePE[] }>(r)),
  produtosBusca: (q: string) =>
    fetch("/api/integracao/produtos-busca?q=" + encodeURIComponent(q)).then((r) => j<{ produtos: ProdutoBusca[] }>(r)),
  // Inventário (contagem física × sistema).
  inventarioListar: () =>
    fetch("/api/integracao/inventario").then((r) => j<{ inventarios: { id: string; nome: string; criado_em: string; criado_por: string; fechado_em: string | null; contados: number; divergentes: number }[] }>(r)),
  inventarioCriar: (nome?: string) =>
    jsonPost("/api/integracao/inventario", { nome }).then((r) => j<{ ok: boolean; id: string; nome: string }>(r)),
  inventarioGet: (id: string) =>
    fetch("/api/integracao/inventario/" + id).then((r) => j<{
      inventario: { id: string; nome: string; criado_em: string; fechado_em: string | null };
      resumo: { skus: number; contados: number; nao_contados: number; divergentes: number; pecas_mais: number; pecas_menos: number };
      itens: InventarioItem[];
    }>(r)),
  inventarioContar: (id: string, it: { ref: string; cor: string; tamanho: string; produto?: string; contado: number | null; motivo?: string }) =>
    jsonPost(`/api/integracao/inventario/${id}/contar`, it).then((r) => j<{ ok: boolean }>(r)),
  inventarioFechar: (id: string) =>
    jsonPost(`/api/integracao/inventario/${id}/fechar`, {}).then((r) => j<{ ok: boolean }>(r)),
  // Preparar entrada: a lista pronta pra digitar no Syntech (kit explodido em peças × qtd).
  prepararEntrada: () =>
    fetch("/api/integracao/preparar-entrada").then((r) => j<{ ops: PreparaEntradaOp[]; lancados?: { pedido_id: string; lancamento_id: string; pc: string; status: string }[] }>(r)),
  prepararEntradaFeita: (id: string) =>
    jsonPost(`/api/integracao/preparar-entrada/${id}/feita`, {}).then((r) => j<{ ok?: boolean; error?: string }>(r)),
  // R2 — lança um LOTE de reposição (OPs prontas). Marca como lançadas e registra o lote (sem Syntech).
  reposicaoLancar: (op_ids: string[]) =>
    jsonPost("/api/integracao/reposicao-lancar", { op_ids }).then((r) => j<{ ok?: boolean; lote_id?: string; pecas?: number; ops?: number; error?: string; msg?: string }>(r)),
  reposicaoLancamentos: () =>
    fetch("/api/integracao/reposicao-lancamentos").then((r) => j<{ lancamentos: ReposicaoLote[] }>(r)),
  reposicaoLancamentoDetalhe: (id: string) =>
    fetch("/api/reposicao/lancamento/" + encodeURIComponent(id)).then((r) => j<{
      lote?: { id: string; criado_em: string; status: string; pc_numero: string | null; integrado_em: string | null; erro: string | null; total_pecas: number; fornecedor: string; total_valor: number };
      itens?: { cod_prod: string; modelo: string; cor: string; tamanho: string; qtd: number; preco: number }[];
      erro?: string; msg?: string;
    }>(r)),
  // R2b — cria as OPs do módulo novo. modo "produzir" = vai pra produção; "pronto" = nasce pronto (estoque pronto).
  reposicaoEtiquetasCriar: (itens: { sku: string; cor: string; tamanho: string; tipo: "kit" | "avulso"; modelo: string; qtd: number }[], substituta = false, lote_fio = "") =>
    jsonPost("/api/reposicao/etiquetas", { itens, substituta, lote_fio }).then((r) => j<{ ok?: boolean; codigos?: string[]; error?: string; msg?: string }>(r)),
  reposicaoEtiquetaLer: (codigo: string) =>
    fetch("/api/reposicao/etiquetas/" + encodeURIComponent(codigo)).then((r) => j<{ ok?: boolean; codigo?: string; sku?: string; cor?: string; tamanho?: string; usada_em?: string | null; usada_por?: string | null; error?: string; msg?: string }>(r)),
  reposicaoProduzir: (itens: { ref: string; cor: string; tamanho?: string; tipo: "kit" | "avulso"; modelo: string; qtd: number; etiquetas?: string[] }[], modo: "produzir" | "pronto", chave?: string, confirmar_duplicada?: boolean) =>
    jsonPost("/api/integracao/reposicao-produzir", { itens, modo, chave, confirmar_duplicada }).then((r) => comProducaoEspecial(r, () => jsonPost("/api/integracao/reposicao-produzir", { itens, modo, chave, confirmar_duplicada, autorizar_producao_especial: true }))).then(async (r) => {
      type Resp = { ok?: boolean; criadas?: number; modo?: string; error?: string; msg?: string };
      if (r.status === 409) { const b = (await r.clone().json()) as Resp; if (b.error === "possivel_duplicada") return b; }
      return j<Resp>(r);
    }),
  // Avisar no WhatsApp (números de estoque) pra concluir a entrada no Syntech dessa ordem.
  avisarEntradaWpp: (id: string) =>
    jsonPost(`/api/integracao/preparar-entrada/${id}/avisar-wpp`, {}).then((r) => j<{ ok?: boolean; enviados?: number; total?: number; texto?: string; error?: string; msg?: string }>(r)),
  // Aviso pro PCP: reposições prontas (desde antes de hoje) sem entrada no Syntech (saldo não subiu).
  reposicaoAviso: () =>
    fetch("/api/integracao/reposicao-aviso").then((r) => j<{ total: number; itens: { modelo: string; cor: string; tipo: string; qtd: number; numero: string; desde: string }[] }>(r)),
  // Visão geral do estoque (dashboard): peças, valor (atacado), produtos/SKUs, por categoria, top.
  estoqueVisao: () =>
    fetch("/api/integracao/estoque-visao").then((r) =>
      j<{
        totais: { pecas: number; valor: number; skus: number; produtos: number; zerados: number };
        categorias: { categoria: string; pecas: number; valor: number; produtos: number }[];
        top_produtos: { ref: string; nome: string; pecas: number; valor: number }[];
        negativos: { linhas: number; pecas: number; itens: { ref: string; produto: string; cor: string; tamanho: string; saldo: number; pedido: number }[] };
        sync_em: string | null; base_preco: string;
      }>(r)),
  estoqueMinSalvar: (ref: string, cor: string, minimo: number) =>
    jsonPost("/api/integracao/estoque-min", { ref, cor, minimo }).then((r) => j<{ ok: boolean; minimo?: number; removido?: boolean }>(r)),
  // Salva MÍNIMO e/ou IDEAL por ref+cor (só os campos passados são alterados).
  estoqueMinIdeal: (ref: string, cor: string, v: { minimo?: number; ideal?: number }) =>
    jsonPost("/api/integracao/estoque-min", { ref, cor, ...v }).then((r) => j<{ ok: boolean; minimo: number; ideal: number; removido: boolean }>(r)),
  // Estoque de produtos acabados + reposição: lista completa (todo kit/avulso por cor) + data de sync.
  estoqueReposicao: () =>
    fetch("/api/integracao/estoque-reposicao").then((r) => j<{ unidades: UnidadePE[]; sync: { em: string | null; minutos: number | null; desatualizado: boolean }; limite: number; agora: string }>(r)),
  reposicaoLimiteSalvar: (limite: number) =>
    jsonPost("/api/integracao/reposicao-limite", { limite }).then((r) => j<{ ok: boolean; limite: number }>(r)),
  reposicaoAprovar: (itens: { ref: string; cor: string; tamanho?: string; tipo: string; modelo: string; qtd: number }[]) =>
    jsonPost("/api/integracao/reposicao-aprovar", { itens }).then((r) => comProducaoEspecial(r, () => jsonPost("/api/integracao/reposicao-aprovar", { itens, autorizar_producao_especial: true }))).then((r) => j<{ ok?: boolean; criadas?: number; puladas?: number; total_pecas?: number; ops?: { numero: string }[]; error?: string }>(r)),
  // Diagnóstico do Syntech (estrutura das procedures/tabelas de estoque) — pra planejar a Etapa 4.
  diagSyntechEstoque: () =>
    fetch("/api/integracao/diag?pedido=estoque").then((r) =>
      j<{ pronto?: boolean; aviso?: string; quando?: string; total_procedures?: number; procedures?: Record<string, string>; total_tabelas?: number; tabelas?: Record<string, string[]>; erros?: string[] }>(r)),
  diagSyntechProcs: () =>
    fetch("/api/integracao/diag?pedido=procs").then((r) =>
      j<{ pronto?: boolean; aviso?: string; quando?: string | null; procedures?: Record<string, string>; triggers?: Record<string, string[]>; erros?: string[] }>(r)),
  // Mapa da ORDEM DE PRODUÇÃO (OP) do Syntech: procedures/geradores/tabelas + amostra das OPs mais novas.
  diagSyntechProducao: () =>
    fetch("/api/integracao/diag?pedido=producao").then((r) =>
      j<{ pronto?: boolean; aviso?: string; quando?: string | null; total_procedures?: number; procedures?: Record<string, string>; geradores?: { nome: string; valor: number | null }[]; total_tabelas?: number; tabelas?: Record<string, string[]>; contagem?: Record<string, number | null>; amostras?: Record<string, Record<string, unknown>[]>; erros?: string[] }>(r)),
  // Cria a ordem de produção (reposição que entra na esteira). Recusa se já houver OP aberta.
  producaoOpCriar: (u: { ref: string; cor: string; tamanho?: string; tipo: string; modelo: string; qtd: number }) =>
    jsonPost("/api/integracao/producao-op", u).then((r) => comProducaoEspecial(r, () => jsonPost("/api/integracao/producao-op", { ...u, autorizar_producao_especial: true }))).then((r) => j<{ ok?: boolean; pedido_id?: string; numero?: string; error?: string }>(r)),
  producaoOpCancelar: (id: string) =>
    excluirComTrava("/api/integracao/producao-op-cancelar", "POST", { id }).then((r) => j<{ ok?: boolean; error?: string; msg?: string }>(r)),
  // Exclui de vez uma OP (inclusive já iniciada) — pra limpar OPs de teste.
  producaoOpExcluir: (id: string) =>
    excluirComTrava("/api/integracao/producao-op-excluir", "POST", { id }).then((r) => j<{ ok?: boolean; error?: string }>(r)),
  // ── Baixa de estoque (ajuste/saída) ──
  estoqueSaidaEtiqueta: (codigo: string) =>
    fetch(`/api/estoque-saida/etiqueta?codigo=${encodeURIComponent(codigo)}`, { headers: { ...authHeaders() } }).then((r) =>
      j<{ ok: boolean; msg?: string; codigo?: string; modelo?: string; cor?: string; tamanho?: string }>(r)),
  // recusa (etiqueta, saldo, permissão) volta com a mensagem, para a tela mostrar
  estoqueSaidaDar: (b: { etiquetas: string[]; manual: { ref: string; cor: string; tamanho: string; qtd: number; nome: string }[]; motivo: string }) =>
    jsonPost("/api/estoque-saida", b).then(async (r) => {
      type R = { ok?: boolean; numero?: string; msg?: string; error?: string };
      if (r.status === 400 || r.status === 409) return (await r.json()) as R;
      return j<R>(r);
    }),
  estoqueSaidaDisponivel: (casas: { ref: string; cor: string; tamanho: string }[]) =>
    jsonPost("/api/estoque-saida/disponivel", { casas }).then((r) => j<{ livres: number[] }>(r)),
  estoqueSaidaRecentes: () =>
    fetch("/api/estoque-saida/recentes", { headers: { ...authHeaders() } }).then((r) =>
      j<{ admin: boolean; itens: { id: string; codigo: string | null; modelo: string; cor: string; pecas: number; motivo: string; por: string; quando: string; desfeita: string | null; situacao: string }[] }>(r)),
  estoqueSaidaDesfazer: (b: { id: string; confirmar?: boolean }) =>
    jsonPost("/api/estoque-saida/desfazer", b).then(async (r) => {
      type R = { ok?: boolean; msg?: string; error?: string };
      if (r.status === 404 || r.status === 409) return (await r.json()) as R;
      return j<R>(r);
    }),
  estoqueBaixaLista: (q?: string) =>
    fetch("/api/integracao/estoque-baixa-lista" + (q ? `?q=${encodeURIComponent(q)}` : ""), { headers: { ...authHeaders() } }).then((r) =>
      j<{
        itens: { ref: string; nome: string; cor: string; tamanho: string; medida: string; saldo: number; reservado: number; livre: number }[];
        baixas: { id: string; numero: string | null; motivo: string | null; created_at: string | null; status: string; erp_numero: number | null; erp_sync_erro: string | null; qtd: number; produto: string | null; cor: string | null; tamanho: string | null }[];
        cliente: { nome: string; configurado: boolean };
      }>(r)),
  estoqueBaixar: (bx: { ref: string; cor: string; tamanho: string; qtd: number; motivo: string; produto?: string }) =>
    movimentar("/api/integracao/estoque-baixa", bx).then((r) => j<{ ok?: boolean; pedido_id?: string; numero?: string; enviaSyntech?: boolean; error?: string; msg?: string; livre?: number; saldo?: number; reservado?: number }>(r)),
  estoqueBaixaCancelar: (id: string) =>
    jsonPost("/api/integracao/estoque-baixa-cancelar", { id }).then((r) => j<{ ok?: boolean; error?: string; msg?: string; era?: string }>(r)),
  estoqueBaixaLimparTudo: () =>
    jsonPost("/api/integracao/estoque-baixa-limpar-tudo", {}).then((r) => j<{ ok?: boolean; removidas?: number }>(r)),
  baixaConfigGet: () =>
    fetch("/api/integracao/baixa-config", { headers: { ...authHeaders() } }).then((r) => j<{ doc: string; nome: string; cod: string; configurado: boolean }>(r)),
  baixaConfigSalvar: (b: { doc: string; nome: string; cod: string }) =>
    jsonPost("/api/integracao/baixa-config", b).then((r) => j<{ ok?: boolean; configurado?: boolean }>(r)),
  // Resumo/inteligência do estoque: contagens + listas de ruptura e estoque baixo.
  erpEstoqueResumo: (baixo?: number) =>
    fetch("/api/integracao/estoque-resumo" + (baixo != null ? `?baixo=${baixo}` : "")).then((r) =>
      j<{
        totais: { skus: number; refs: number; pecas: number; sem_disponivel: number; ruptura_com_demanda: number; baixos: number };
        limiar_baixo: number;
        rupturas: EstoqueResumoLinha[];
        baixos: EstoqueResumoLinha[];
      }>(r)),
  // Catálogo de produtos espelhado do ERP (só leitura)
  catalogoProdutos: (q?: { busca?: string; grupo?: string }) => {
    const p = new URLSearchParams();
    if (q?.busca) p.set("busca", q.busca);
    if (q?.grupo) p.set("grupo", q.grupo);
    const qs = p.toString();
    return fetch("/api/integracao/produtos" + (qs ? `?${qs}` : "")).then((r) => j<CatalogoResposta>(r));
  },
  // Prévia do catálogo no formato do site (gerado do ERP) — não grava no site
  catalogoSitePreview: () =>
    fetch("/api/integracao/catalogo-site").then((r) => j<{ banco_cores: unknown[]; banco_tamanhos: unknown[]; produtos: unknown[]; estoque: unknown; _resumo: { produtos: number; cores: number; tamanhos: number } }>(r)),
  // Firebase do site: testar conexão e publicar (teste/main)
  firebaseCheck: () =>
    fetch("/api/integracao/site/firebase-check").then((r) => j<{ ok: boolean; existe_main?: boolean; campos?: string[]; produtos_no_main?: number; erro?: string }>(r)),
  publicarSite: (alvo: "teste" | "main") =>
    jsonPost(`/api/integracao/site/publicar?alvo=${alvo}`, {}).then((r) => j<{ ok?: boolean; alvo: string; resumo?: { produtos: number; cores: number; tamanhos: number }; erro?: string }>(r)),
  definirClienteCard: (pedido_id: string, parte: string, cliente: string) =>
    fetch(`/api/producao/${pedido_id}/${encodeURIComponent(parte)}/cliente`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cliente }),
    }).then((r) => j<{ ok: boolean; cliente: string | null }>(r)),
  definirPrioridade: (pedido_id: string, parte: string, prioridade: number) =>
    fetch(`/api/producao/${pedido_id}/${encodeURIComponent(parte)}/prioridade`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prioridade }),
    }).then((r) => j<{ ok: boolean; prioridade: number }>(r)),
  quemFezProducao: (pedido_id: string, parte: string) =>
    fetch(`/api/producao/${pedido_id}/${encodeURIComponent(parte)}/quem`).then((r) => (r.ok ? r.json() : [])) as Promise<{ setor: string; status: string; operador: string | null; agente: string | null; em: string }[]>,
  historicoProducao: (pedido_id: string, parte: string) =>
    fetch(`/api/producao/${pedido_id}/${encodeURIComponent(parte)}/historico`).then((r) =>
      j<{
        criadoEm: string;
        agora: string;
        totalMin: number;
        passagens: { setor: string; status: string; operador: string | null; entrouEm: string; saiuEm: string | null; duracaoMin: number; atual: boolean }[];
      }>(r)
    ),
  listarExpedicao: (fase: string) =>
    fetch(`/api/expedicao?fase=${encodeURIComponent(fase)}`).then((r) => j<CardExpedicao[]>(r)),
  listarTransporteHistorico: () =>
    fetch(`/api/expedicao?fase=transporte&historico=1`).then((r) => j<CardExpedicao[]>(r)),
  // Texto padrão para a transportadora (global). Só o gestor (admin) salva.
  textoTransportadora: () => fetch("/api/expedicao/texto-transportadora").then((r) => j<{ texto: string }>(r)),
  salvarTextoTransportadora: (texto: string) => jsonPost("/api/expedicao/texto-transportadora", { texto }).then((r) => j<{ ok: boolean }>(r)),
  atualizarExpedicao: (pedido_id: string, body: ExpedicaoUpdate) =>
    fetch(`/api/expedicao/${pedido_id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then((r) => j<{ ok: boolean }>(r)),
  expedicaoPecas: (id: string) => fetch(`/api/expedicao/pecas/${encodeURIComponent(id)}`).then((r) => j<{ ref: string | null; produto: string | null; cor: string | null; tamanho: string | null; pedido: number; indo: number; ja_foi: number; falta: number }[]>(r)),
  parcialCandidatos: () => fetch("/api/expedicao/parcial/candidatos").then((r) => j<CandidatoParcial[]>(r)),
  parcialSituacao: (id: string) => fetch(`/api/expedicao/parcial/situacao/${encodeURIComponent(id)}`).then((r) => j<{ prontas: number; total: number; saiu: number; aberto: boolean; pode: boolean }>(r)),
  parcialAcao: (id: string, acao: "abrir" | "despachar" | "cancelar") => jsonPost(`/api/expedicao/parcial/${encodeURIComponent(id)}/${acao}`, {}).then((r) => j<{ ok: boolean; id?: string; seq?: number; pecas?: number; faltam?: number }>(r)),
  // Conferência por bipagem (fase = expedicao | separacao). Interno — não escreve no Syntech.
  conferencia: (pedido_id: string, fase: FaseConf, regerar?: boolean) =>
    fetch(`/api/pedidos/${encodeURIComponent(pedido_id)}/conferencia?fase=${fase}${regerar ? "&regerar=1" : ""}`).then((r) => j<ConferenciaExpedicao>(r)),
  biparConferencia: (pedido_id: string, fase: FaseConf, codigo: string) =>
    jsonPost(`/api/pedidos/${encodeURIComponent(pedido_id)}/conferencia-bipar`, { codigo, fase }).then((r) => j<BipagemResultado>(r)),
  desbiparConferencia: (pedido_id: string, fase: FaseConf, codigo: string) =>
    jsonPost(`/api/pedidos/${encodeURIComponent(pedido_id)}/conferencia-desbipar`, { codigo, fase }).then((r) => j<{ ok: boolean; msg?: string; total: number; bipados: number; completo: boolean }>(r)),
  exigirEtiqueta: (ligado: boolean) => jsonPost("/api/pedidos/exige-etiqueta", { ligado }).then((r) => j<{ ok: boolean; exige_etiqueta: boolean }>(r)),
  exigirBipagem: (ligado: boolean) => jsonPost("/api/pedidos/exige-bipagem", { ligado }).then((r) => j<{ ok: boolean; exige_bipagem: boolean }>(r)),
  liberarSemBipar: (pedido_id: string) => jsonPost(`/api/pedidos/${encodeURIComponent(pedido_id)}/conferencia-liberar-sem-bipar`, {}).then((r) => j<{ ok: boolean; msg?: string; liberadas: number; total: number; bipados: number }>(r)),
  substituirEtiqueta: (pedido_id: string, codigo: string) =>
    jsonPost(`/api/pedidos/${encodeURIComponent(pedido_id)}/conferencia-substituir`, { codigo }).then((r) => j<{ ok: boolean; msg?: string; etiqueta?: { codigo: string; modelo: string; cor: string; tamanho: string } }>(r)),
  // Chat interno da equipe (isolado — não toca em pedido/estoque/Syntech).
  chatSetores: () => fetch("/api/chat/setores").then((r) => j<ChatSetor[]>(r)),
  chatConversas: (setor: string) => fetch(`/api/chat/conversas?setor=${encodeURIComponent(setor)}`).then((r) => j<ChatConversa[]>(r)),
  chatMensagens: (setor: string, com: string, desde?: string) =>
    fetch(`/api/chat/mensagens?setor=${encodeURIComponent(setor)}&com=${encodeURIComponent(com)}${desde ? `&desde=${encodeURIComponent(desde)}` : ""}`).then((r) => j<ChatMsg[]>(r)),
  chatEnviar: (de: string, para: string, texto: string) =>
    jsonPost("/api/chat/enviar", { de, para, texto }).then((r) => j<ChatMsg>(r)),
  chatEnviarFoto: (de: string, para: string, file: File, texto?: string) => {
    const fd = new FormData();
    fd.append("de", de); fd.append("para", para); if (texto) fd.append("texto", texto); fd.append("file", file);
    return fetch("/api/chat/enviar-foto", { method: "POST", body: fd }).then((r) => j<ChatMsg>(r));
  },
  // Controle do Boss (admin): ver todas as conversas e qualquer par de setores.
  chatTodas: () => fetch("/api/chat/todas").then((r) => j<ChatParResumo[]>(r)),
  chatConversaPar: (a: string, b: string) =>
    fetch(`/api/chat/conversa-par?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`).then((r) => j<ChatMsg[]>(r)),
  // Figurinhas do chat.
  chatFigurinhas: () => fetch("/api/chat/figurinhas").then((r) => j<ChatFigurinha[]>(r)),
  chatSubirFigurinha: (file: File) => {
    const fd = new FormData(); fd.append("file", file);
    return fetch("/api/chat/figurinha", { method: "POST", body: fd }).then((r) => j<ChatFigurinha>(r));
  },
  chatEnviarFigurinha: (de: string, para: string, imagem_key: string) =>
    jsonPost("/api/chat/enviar-figurinha", { de, para, imagem_key }).then((r) => j<ChatMsg>(r)),
  chatApagarFigurinha: (id: string) =>
    fetch(`/api/chat/figurinha/${encodeURIComponent(id)}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  // Foto do usuário (avatar) do chat.
  chatAvatares: () => fetch("/api/chat/avatares").then((r) => j<ChatAvatar[]>(r)),
  chatSubirAvatar: (file: File) => {
    const fd = new FormData(); fd.append("file", file);
    return fetch("/api/chat/avatar", { method: "POST", body: fd }).then((r) => j<ChatAvatar>(r));
  },
  todosPedidos: (params?: { mes?: string; setor?: string }) => {
    const q = new URLSearchParams();
    if (params?.mes) q.set("mes", params.mes);
    if (params?.setor) q.set("setor", params.setor);
    const qs = q.toString();
    return fetch(`/api/expedicao/todos${qs ? `?${qs}` : ""}`).then((r) => j<PedidoTimeline[]>(r));
  },
  listarRomaneiosPedidos: () => fetch("/api/romaneios/pedidos").then((r) => j<RomaneioPedido[]>(r)),
  obterRomaneio: (id: string) => fetch(`/api/romaneios/${id}`).then((r) => j<RomaneioData>(r)),
  pagamentosCostura: () => fetch("/api/romaneios/pagamentos").then((r) => j<PagCostura>(r)),
  pagarCostureira: (b: { costureira: string; romaneios: string[]; descontos: string[]; liquido: number }) =>
    movimentar("/api/romaneios/pagamentos", b).then((r) => j<{ ok: boolean; id: string }>(r)),
  estornarPagamento: (id: string, motivo: string) => jsonPost(`/api/romaneios/pagamentos/${id}/estornar`, { motivo }).then((r) => j<{ ok: boolean }>(r)),
  comprovantePagamentoUrl: (id: string) => `/api/romaneios/pagamentos/${id}/comprovante.pdf`,
  reciboSelecionadosUrl: (costureira: string, ids: string[], descontos: string[]) =>
    `/api/romaneios/recibo/pdf?${new URLSearchParams({ tipo: "costura", costureira, ids: ids.join(","), descontos: descontos.join(",") })}`,
  pagamentoCostura: (mes?: string, tipo: "costura" | "tassel" = "costura", costureira = "") => {
    const q = new URLSearchParams({ tipo });
    if (mes) q.set("mes", mes);
    if (costureira) q.set("costureira", costureira);
    return fetch(`/api/romaneios/pagamento?${q.toString()}`).then((r) => j<PagamentoData>(r));
  },
  gerarRomaneioCostura: (
    id: string,
    opts?: { prestador?: string; volumes?: string; dataRetorno?: string; registrar?: boolean; servicos?: { nome: string; qtd: number }[]; itens?: { parte: string; chave: string; qtd: number }[] }
  ) =>
    fetch(`/api/romaneios/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...(opts || {}), usuario: quemSou() }),
    }).then((r) => j<{ ok: boolean; url: string; totalValor: number; peseirasMantas: number; almofadasCapas: number; outros: number; totalPecas: number }>(r)),
  listarPrestadores: () => fetch("/api/prestadores").then((r) => j<Prestador[]>(r)),
  salvarPrestador: (p: Prestador) =>
    fetch("/api/prestadores", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(p),
    }).then((r) => j<Prestador>(r)),
  excluirPrestador: (nome: string) =>
    fetch(`/api/prestadores/${encodeURIComponent(nome)}`, { method: "DELETE" }).then((r) =>
      j<{ ok: boolean }>(r)
    ),
  ativarPrestador: (id: string, ativo: boolean) =>
    jsonPost(`/api/prestadores/${encodeURIComponent(id)}/ativar`, { ativo }).then((r) => j<{ ok: boolean; ativo: boolean }>(r)),
  clientesServico: () => fetch("/api/costura/clientes").then((r) => j<{ id: string; nome: string; cnpj: string | null }[]>(r)),
  produtosServicos: (f: { busca?: string; ref?: string; filtro?: string; producao?: boolean }) => fetch(`/api/costura/produtos?${new URLSearchParams({ busca: f.busca || "", ref: f.ref || "", filtro: f.filtro || "todos", producao: f.producao ? "1" : "0" })}`).then((r) => j<ProdutoServicos[]>(r)),
  salvarProdutosServicos: (refs: string[], servicos: { nome: string; valor: number | null }[], modo: "substituir" | "acrescentar" | "remover" | "isentar" = "substituir", tamanho = "") => jsonPost("/api/costura/produtos", { refs, servicos, modo, tamanho }).then((r) => j<{ ok: boolean }>(r)),
  calcularRomaneio: (id: string, itens: { parte: string; chave: string; qtd: number }[]) => jsonPost(`/api/romaneios/${id}/calcular`, { itens }).then((r) => j<{ servicos: { nome: string; qtd: number; valorUnit: number; total: number }[]; totalValor: number; pendencias: Pendencia[] }>(r)),
  correcaoRomaneio: (id: string) => fetch(`/api/romaneios/emitido/costura/${encodeURIComponent(id)}/servicos`).then((r) => j<CorrecaoDados>(r)),
  recalcularRomaneio: (id: string) => fetch(`/api/romaneios/emitido/costura/${encodeURIComponent(id)}/recalcular`).then((r) => j<{ servicos: { nome: string; qtd: number; valorUnit: number; total: number }[]; totalValor: number; pendencias: Pendencia[]; original: number; diferenca: number }>(r)),
  corrigirRomaneio: (id: string, b: { linhas: { nome: string; qtd: number; valorUnit: number }[]; motivo: string; total_anterior: number }) => movimentar(`/api/romaneios/emitido/costura/${encodeURIComponent(id)}/servicos`, b).then((r) => j<{ ok: boolean }>(r)),
  listarCostura: () => fetch("/api/costura").then((r) => j<Costura[]>(r)),
  salvarCostura: (cst: Costura) =>
    fetch("/api/costura", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cst),
    }).then((r) => j<Costura>(r)),
  excluirCostura: (nome: string) =>
    fetch(`/api/costura/${encodeURIComponent(nome)}`, { method: "DELETE" }).then((r) =>
      j<{ ok: boolean }>(r)
    ),
  // equipe=true: só quem do setor está cadastrado e ativo em Usuários (some sobra de cadastro antigo).
  listarOperadores: (setor?: string, equipe = false) =>
    fetch(`/api/operadores${setor ? `?setor=${encodeURIComponent(setor)}${equipe ? "&equipe=1" : ""}` : ""}`).then((r) =>
      j<{ id: string; nome: string; setor: string | null }[]>(r)
    ),
  salvarOperador: (b: { nome: string; senha: string; setor?: string }) =>
    fetch("/api/operadores", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(b),
    }).then((r) => j<{ id: string; nome: string; setor: string | null }>(r)),
  removerOperador: (id: string) =>
    fetch(`/api/operadores/${id}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  // Sair por inatividade: minutos sem uso (0 = desligado). Só o administrador muda.
  sessaoInativaMin: () => fetch("/api/usuarios/sessao-inativa").then((r) => j<{ min: number }>(r)),
  sessaoInativaSalvar: (min: number) => fetch("/api/usuarios/sessao-inativa", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ min }) }).then((r) => j<{ ok: boolean; min: number }>(r)),
  // Nomes das pessoas de um setor (tela de login — público, só nome + usuário).
  usuariosPorSetor: (setor: string) =>
    fetch(`/api/usuarios/por-setor?setor=${encodeURIComponent(setor)}`).then((r) => j<{ nome: string; usuario: string }[]>(r)).catch(() => [] as { nome: string; usuario: string }[]),
  login: async (usuario: string, senha: string) => {
    const r = await fetch("/api/usuarios/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usuario, senha }),
    });
    if (r.status === 401) return { ok: false as const };
    const data = await j<{ ok: boolean; token?: string; user?: import("./auth").Usuario; primeiro_acesso?: boolean; bloqueado?: boolean; erro?: string; nome?: string; usuario?: string }>(r);
    if (data.token) setToken(data.token);   // guarda o crachá pra mandar nas próximas chamadas
    return data;
  },
  // PRIMEIRO ACESSO: a pessoa cria a própria senha e já entra.
  definirSenha: async (usuario: string, senha: string) => {
    const r = await fetch("/api/usuarios/definir-senha", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usuario, senha }),
    });
    const data = await j<{ ok: boolean; token?: string; user?: import("./auth").Usuario; erro?: string }>(r);
    if (data.token) setToken(data.token);
    return data;
  },
  listarUsuarios: () =>
    fetch("/api/usuarios").then((r) => j<import("./auth").Usuario[]>(r)),
  salvarUsuario: (b: { id?: string; nome: string; usuario: string; senha?: string; admin: boolean; paginas: string[]; email?: string | null }) =>
    fetch("/api/usuarios", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(b),
    }).then((r) => j<import("./auth").Usuario>(r)),
  removerUsuario: (id: string) =>
    fetch(`/api/usuarios/${id}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  bloquearUsuario: (id: string, bloqueado: boolean) =>
    jsonPost(`/api/usuarios/${id}/bloquear`, { bloqueado }).then((r) => j<{ ok: boolean; bloqueado: boolean }>(r)),
  resetarSenhaUsuario: (id: string, senha: string) =>
    jsonPost(`/api/usuarios/${id}/resetar-senha`, { senha }).then((r) => j<{ ok: boolean }>(r)),

  // ── SETORES + ACESSO do usuário (permissões) ──────────────────────────────
  listarSetores: () =>
    fetch("/api/setores", { headers: authHeaders() }).then((r) =>
      j<SetorRow[]>(r)),
  salvarSetor: (b: { id?: string; nome: string; ordem?: number }) =>
    jsonPost("/api/setores", b).then((r) => j<{ id: string; nome: string; ativo: boolean }>(r)),
  ativarSetor: (id: string, ativo: boolean) =>
    jsonPost(`/api/setores/${encodeURIComponent(id)}/ativar`, { ativo }).then((r) => j<{ ok: boolean; ativo: boolean }>(r)),
  excluirSetor: (id: string) =>
    fetch(`/api/setores/${encodeURIComponent(id)}`, { method: "DELETE", headers: authHeaders() }).then((r) => j<{ ok?: boolean; error?: string; desativar?: boolean; usuarios?: number }>(r)),
  obterAcessoUsuario: (usuarioId: string) =>
    fetch(`/api/setores/acesso/${encodeURIComponent(usuarioId)}`, { headers: authHeaders() }).then((r) =>
      j<{ configurado: boolean; setor_principal: string | null; setores: { setor_id: string; ver: boolean; editar: boolean }[]; funcoes: string[] }>(r)),
  salvarAcessoUsuario: (usuarioId: string, b: { setor_principal?: string | null; setores: { setor_id: string; ver: boolean; editar: boolean }[]; funcoes: string[]; telas_gerais: string[] }) =>
    jsonPost(`/api/setores/acesso/${encodeURIComponent(usuarioId)}`, b).then((r) => j<{ ok: boolean; paginas: string[]; setor_principal: string | null; configurado: boolean }>(r)),
  validarOperador: async (id: string, senha: string) => {
    const r = await fetch("/api/operadores/validar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, senha }),
    });
    if (r.status === 401) return { ok: false as const };
    return j<{ ok: boolean; nome?: string }>(r);
  },
  gerarRomaneioTassel: (
    id: string,
    opts?: { prestador?: string; volumes?: string; dataRetorno?: string; registrar?: boolean; linhas?: { cor: string; tamanho: string; qtd: number }[] }
  ) =>
    fetch(`/api/romaneios/${id}/tassel`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...(typeof opts === "string" ? { prestador: opts } : opts || {}), usuario: quemSou() }),
    }).then((r) => j<{ ok: boolean; url: string; totalTasseis: number; totalValor: number }>(r)),
  listarEmitidos: (params?: { tipo?: string; status?: string; costureira?: string }) => {
    const q = new URLSearchParams();
    if (params?.tipo) q.set("tipo", params.tipo);
    if (params?.status) q.set("status", params.status);
    if (params?.costureira) q.set("costureira", params.costureira);
    const qs = q.toString();
    return fetch(`/api/romaneios/emitidos${qs ? `?${qs}` : ""}`).then((r) => j<EmitidoRomaneio[]>(r));
  },
  marcarRetornoRomaneio: (tipo: string, id: string, retornou: boolean) =>
    fetch(`/api/romaneios/emitido/${tipo}/${id}/retorno`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ retornou, usuario: quemSou() }),
    }).then((r) =>
      j<{ ok: boolean; retornou: boolean; tipo: string; numero: string; cliente: string; pessoa: string }>(r)
    ),
  excluirEmitido: (tipo: string, id: string, excluido: boolean) =>
    fetch(`/api/romaneios/emitido/${tipo}/${id}/excluir`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ excluido }),
    }).then((r) => j<{ ok: boolean; excluido: boolean }>(r)),
  editarEmitido: (tipo: string, id: string, body: { prestador?: string; volumes?: string; dataRetorno?: string }) =>
    fetch(`/api/romaneios/emitido/${tipo}/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then((r) => j<{ ok: boolean; url: string }>(r)),
  relatorioPagamentoUrl: (mes: string, tipo: "costura" | "tassel", costureira: string) => {
    const q = new URLSearchParams({ tipo });
    if (mes) q.set("mes", mes);
    if (costureira) q.set("costureira", costureira);
    return `/api/romaneios/pagamento/pdf?${q.toString()}`;
  },
  reciboPagamentoUrl: (mes: string, tipo: "costura" | "tassel", costureira: string) => {
    const q = new URLSearchParams({ tipo, costureira });
    if (mes) q.set("mes", mes);
    return `/api/romaneios/recibo/pdf?${q.toString()}`;
  },
  listarDescontosFixos: () => fetch("/api/romaneios/descontos-fixos").then((r) => j<{ nome: string; valor: number }[]>(r)),
  salvarDescontoFixo: (b: { nome: string; valor: number }) =>
    fetch("/api/romaneios/descontos-fixos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }).then((r) => j<{ nome: string; valor: number }>(r)),
  excluirDescontoFixo: (nome: string) =>
    fetch(`/api/romaneios/descontos-fixos/${encodeURIComponent(nome)}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  listarDescontos: (params: { mes?: string; tipo?: string; pessoa?: string }) => {
    const q = new URLSearchParams();
    if (params.mes) q.set("mes", params.mes);
    if (params.tipo) q.set("tipo", params.tipo);
    if (params.pessoa) q.set("pessoa", params.pessoa);
    return fetch(`/api/romaneios/descontos?${q.toString()}`).then((r) => j<DescontoLancado[]>(r));
  },
  lancarDesconto: (b: { pessoa: string; tipo: string; descricao?: string; valor: number; data?: string }) =>
    movimentar("/api/romaneios/descontos", b).then((r) => j<{ id: string }>(r)),
  excluirDesconto: (id: string, excluido: boolean) =>
    fetch(`/api/romaneios/descontos/${id}/excluir`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ excluido }) }).then((r) => j<{ ok: boolean }>(r)),
  gerarRomaneioAvulso: (body: {
    tipo: "costura" | "tassel";
    cliente?: string;
    numero?: string;
    prestador?: string;
    volumes?: string;
    dataRetorno?: string;
    linhas: { nome?: string; cor?: string; tamanho?: string; qtd: number }[];
  }) =>
    movimentar("/api/romaneios/avulso", { ...body, usuario: quemSou() }).then((r) => j<{ ok: boolean; url: string; totalValor: number }>(r)),
  classificarPedido: (id: string) =>
    fetch(`/api/pedidos/${id}/classificar`).then((r) =>
      j<{
        modo: "unica" | "split";
        temKit: boolean;
        contagem: { parteUnica: number; parte1: number; parte2: number; kits: number };
      }>(r)
    ),
  listarPdfsGerados: (id: string) =>
    fetch(`/api/pedidos/${id}/pdfs`).then((r) =>
      j<{ arquivos: { tipo: string; label: string; url: string }[] }>(r)
    ),
  kitsPedidos: (id: string) =>
    fetch(`/api/pedidos/${id}/kits-pedidos`).then((r) =>
      j<{ pedidos: { numero: string; pecas: number }[] }>(r)
    ),
  gerarPdfs: (
    id: string,
    opts?: { kit?: "junto" | "separado"; entregas?: Record<string, string> }
  ) =>
    fetch(`/api/pedidos/${id}/gerar-pdfs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(opts || {}),
    }).then((r) =>
      j<{ modo: string; temKit: boolean; arquivos: { tipo: string; label: string; url: string }[] }>(
        r
      )
    ),
  previaPdf: async (body: NovoPedidoBody) => {
    const res = await fetch("/api/pedidos/previa", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      let msg = `Erro ${res.status}`;
      try {
        const j = (await res.json()) as { error?: string };
        if (j?.error) msg = j.error;
      } catch {
        /* ignore */
      }
      throw new Error(msg);
    }
    return res.blob();
  },
  // PDF padrão Big Tricot (com campos de ticar). separar=true -> explosão sai 1 folha por pedido.
  pdfProducao: async (id: string, separar?: boolean, previa?: string) => {
    const res = await fetch(`/api/pedidos/${encodeURIComponent(id)}/pdf-producao${qsPdf(separar, previa)}`);
    if (!res.ok) { let m = `Erro ${res.status}`; try { const j = (await res.json()) as { error?: string }; if (j?.error) m = j.error; } catch { /* ignore */ } throw new Error(m); }
    return res.blob();
  },
  pdfCliente: async (id: string, separar?: boolean, previa?: string) => {
    const res = await fetch(`/api/pedidos/${encodeURIComponent(id)}/pdf-cliente${qsPdf(separar, previa)}`);
    if (!res.ok) throw new Error(`Erro ${res.status}`);
    return res.blob();
  },
  // O PDF do pedido (cliente) só com o que vai num envio do Fiscal ("pedido~E1" ou o restante)
  pdfEnvio: async (cardId: string) => {
    const res = await fetch(`/api/pedidos/${encodeURIComponent(cardId.replace(/~E\d+$/, ""))}/pdf-cliente?envio=${encodeURIComponent(cardId)}`);
    if (!res.ok) { const j = (await res.json().catch(() => ({}))) as { error?: string; msg?: string }; throw new Error(j.msg || j.error || `Erro ${res.status}`); }
    return res.blob();
  },
  // Folha da PRONTA ENTREGA (separação no estoque). Se não tiver PE, joga a mensagem do backend.
  pdfProntaEntrega: async (id: string, previa?: string) => {
    const res = await fetch(`/api/pedidos/${encodeURIComponent(id)}/pdf-pronta-entrega${qsPdf(false, previa)}`);
    if (!res.ok) { let m = "Este pedido não tem itens para separar no estoque."; try { const j = (await res.json()) as { error?: string }; if (j?.error) m = j.error; } catch { /* ignore */ } throw new Error(m); }
    return res.blob();
  },
  importarPdf: (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return fetch("/api/pedidos/importar", { method: "POST", body: fd }).then((r) =>
      j<Sugestao>(r)
    );
  },

  // ── Produtos ────────────────────────────────────────────────────────────
  listarProdutos: (p?: { ativo?: string; busca?: string; estoque?: string }) => {
    const q = new URLSearchParams();
    if (p?.ativo) q.set("ativo", p.ativo);
    if (p?.busca) q.set("busca", p.busca);
    if (p?.estoque) q.set("estoque", p.estoque);
    return fetch(`/api/produtos${q.toString() ? "?" + q : ""}`).then((r) => j<Produto[]>(r));
  },
  toggleEstoqueProduto: (id: string, on: boolean) =>
    jsonPost(`/api/produtos/${id}/estoque-flag`, { on, usuario: quemSou() }).then((r) => j<{ ok: boolean; controla_estoque: boolean }>(r)),
  // CENTRAL DE PRODUTOS (por modelo)
  fioLotes: () => fetch("/api/fio-lotes").then((r) => j<{ lotes: FioLote[]; cores: string[]; pode_criar: boolean }>(r)),
  fioLoteCriar: (b: Record<string, string>) => fetch("/api/fio-lotes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }).then((r) => j<{ ok: boolean; codigo: string }>(r)),
  fioLoteInativar: (id: string) => fetch(`/api/fio-lotes/${id}/inativar`, { method: "POST" }).then((r) => j<{ ok: boolean }>(r)),
  fichaTecItem: (ref: string, tamanho: string) => fetch(`/api/ficha-tecnica/item?ref=${encodeURIComponent(ref)}&tamanho=${encodeURIComponent(tamanho)}`).then((r) => j<FichaTecItem>(r)),
  compFichaConfig: () => fetch("/api/ficha-tecnica/composicao-etiqueta/config").then((r) => j<{ ativo: boolean }>(r)),
  compFichaLigar: (ativo: boolean) => fetch("/api/ficha-tecnica/composicao-etiqueta/config", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ativo }) }).then((r) => j<{ ok: boolean; ativo: boolean }>(r)),
  compFicha: () => fetch("/api/ficha-tecnica/composicao-etiqueta").then((r) => j<CompFicha>(r)),
  fichaTecOpcoes: () => fetch("/api/ficha-tecnica/opcoes").then((r) => j<FichaOpcoes>(r)),
  fichaTecCusto: (dados: FichaDados) => fetch("/api/ficha-tecnica/custo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dados }) }).then((r) => j<{ custo: FichaCusto }>(r)),
  fichaTecSalvar: (b: { ref: string; tamanho: string; dados: FichaDados; atualizado_em: string | null; motivo?: string }) => fetch("/api/ficha-tecnica/salvar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }).then((r) => j<{ ok: boolean; id?: string; atualizado_em: string | null; voltou_para_rascunho?: boolean; criada?: boolean; sem_mudanca?: boolean }>(r)),
  fichaTecAprovar: (id: string, motivo: string) => fetch(`/api/ficha-tecnica/${id}/aprovar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ motivo }) }).then((r) => j<{ ok: boolean; versao: number; atualizado_em: string | null }>(r)),
  fichaTecReplicar: (id: string, b: { abas: string[]; destinos: { ref: string; tamanho: string }[]; confirmar_sobrescrever?: boolean }) => fetch(`/api/ficha-tecnica/${id}/replicar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }).then(async (r) => ({ status: r.status, body: (await r.json().catch(() => ({}))) as { ok?: boolean; msg?: string; error?: string; feitos?: { ref: string; tamanho: string }[]; ja_tem_ficha?: { ref: string; tamanho: string }[] } })),
  fichaTecVincular: (id: string, ref: string, tamanho: string) => fetch(`/api/ficha-tecnica/${id}/refs`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ref, tamanho, confirmar: true }) }).then((r) => j<{ ok: boolean }>(r)),
  fichaTecDesvincular: (id: string, ref: string, tamanho: string) => fetch(`/api/ficha-tecnica/${id}/refs?ref=${encodeURIComponent(ref)}&tamanho=${encodeURIComponent(tamanho)}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  fichaTecFiosFibras: () => fetch("/api/ficha-tecnica/fios-fibras").then((r) => j<{ fios: { id: string; nome: string; fibras: { fibra: string; perc: number }[] }[]; pode_editar: boolean }>(r)),
  fichaTecSalvarFibras: (id: string, fibras: { fibra: string; perc: number }[]) => fetch(`/api/ficha-tecnica/fios-fibras/${id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fibras }) }).then((r) => j<{ ok: boolean }>(r)),
  fichaTecHistorico: (id: string) => fetch(`/api/ficha-tecnica/${id}/historico`).then((r) => j<FichaHist>(r)),
  fichaLista: () => fetch("/api/central/ficha-lista").then((r) => j<{ linhas: FichaListaLinha[] }>(r)),
  centralModelos: () => fetch("/api/central/modelos").then((r) => j<{ itens: CentralModeloLinha[] }>(r)),
  centralModelo: (m: string) => fetch("/api/central/modelo/" + encodeURIComponent(m)).then((r) => j<CentralModeloDet>(r)),
  centralFicha: (m: string) => fetch("/api/central/modelo/" + encodeURIComponent(m) + "/ficha").then((r) => j<{ tamanhos: CentralFichaTamanho[] }>(r)),
  centralFichaSalvar: (m: string, tamanho: string, itens: CentralFichaLinha[]) =>
    fetch("/api/central/modelo/" + encodeURIComponent(m) + "/ficha", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tamanho, itens }) }).then((r) => j<{ ok: boolean; variacoes: number; total: number }>(r)),
  centralProg: (m: string) => fetch("/api/central/modelo/" + encodeURIComponent(m) + "/programacao").then((r) => j<{ nome: string; tamanhos: CentralProgTamanho[] }>(r)),
  centralProgSalvar: (m: string, tamanho: string, dados: CentralProgTamanho["dados"]) =>
    fetch("/api/central/modelo/" + encodeURIComponent(m) + "/programacao", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tamanho, dados }) }).then((r) => j<{ ok: boolean }>(r)),
  centralProgFoto: (m: string, tamanho: string, file: File) => { const f = new FormData(); f.append("file", file); f.append("tamanho", tamanho); return fetch("/api/central/modelo/" + encodeURIComponent(m) + "/programacao/foto", { method: "POST", body: f }).then((r) => j<{ ok: boolean; foto: string }>(r)); },
  catalogoED: () => fetch("/api/visibilidade/edicao-limitada", { headers: authHeaders() }).then((r) => j<{ itens: ModeloED[]; desconto_geral?: number }>(r)),
  catalogoEDDesconto: (body: { modelos: string[]; pct: number | string | null }) => fetch("/api/visibilidade/edicao-limitada/desconto", { method: "POST", headers: { "Content-Type": "application/json", ...authHeaders() }, body: JSON.stringify(body) }).then((r) => j<{ ok: boolean; n: number }>(r)),
  carteiraRegras: () => fetch(`/api/visibilidade/carteira-regras`).then((r) => j<{ regras: { diasRecente: number; mesesJanela: number; minRecorrente: number } }>(r)),
  carteiraRegrasSalvar: (b: { diasRecente: number; mesesJanela: number; minRecorrente: number }) => jsonPost("/api/visibilidade/carteira-regras", b).then((r) => j<{ regras: { diasRecente: number; mesesJanela: number; minRecorrente: number } }>(r)),
  catalogoEDAcao: (b: { modelos: string[]; acao: "publicar" | "programar" | "aguardar" | "retirar"; data?: string; hora?: string }) =>
    fetch("/api/visibilidade/edicao-limitada/acao", { method: "POST", headers: { "content-type": "application/json", ...authHeaders() }, body: JSON.stringify(b) })
      .then(async (r) => { const d = (await r.json().catch(() => ({}))) as { ok?: boolean; msg?: string; error?: string }; if (!r.ok) throw new Error(d.msg || d.error || "Não consegui salvar."); return d; }),
  centralCustoHora: (valor: string) => fetch("/api/central/custo-hora", { method: "PUT", headers: { "content-type": "application/json", ...authHeaders() }, body: JSON.stringify({ valor }) }).then((r) => j<{ ok: boolean; valor: number | null }>(r)),
  centralCustoOpcoes: () => fetch("/api/central/custo-opcoes", { headers: authHeaders() }).then((r) => j<{ materiais: { id: string; nome: string; categoria: string; unidade: string; preco: number }[]; costura: { nome: string; valor: number }[]; tassel: { tamanho: string; valor: number }[] }>(r)),
  centralCustoParametros: (m: string, b: { tamanho: string; valor_hora: string; aplicar_todos?: boolean; peso?: string; tempo?: string; fio_preco?: string; itens?: { tipo: string; ref_id: string; qtd: string }[] }) =>
    fetch(`/api/central/modelo/${encodeURIComponent(m)}/custo-parametros`, { method: "PUT", headers: { "content-type": "application/json", ...authHeaders() }, body: JSON.stringify(b) }).then((r) => j<{ ok: boolean; tamanhos: number }>(r)),
  centralSalvar: (m: string, b: { galga: string; especificacao_fio: string; situacao: string; fio_id?: string }) =>
    fetch("/api/central/modelo/" + encodeURIComponent(m), { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }).then((r) => j<{ ok: boolean }>(r)),
  obterProduto: (id: string) => fetch(`/api/produtos/${id}`).then((r) => j<Produto & { ficha: FichaItem[]; kit: KitComponente[] }>(r)),
  salvarProduto: (p: Partial<Produto>) =>
    jsonPost("/api/produtos", { ...p, usuario: quemSou() }).then((r) => j<{ id: string }>(r)),
  cadastrarProdutosPorVariacoes: (body: { nome: string; ref?: string; categoria?: string; unidade?: string; tipo?: string; estoque_min?: number; reposicao_qtd?: number; cores: string[]; tamanhos: string[] }) =>
    jsonPost("/api/produtos/bulk-cores", { ...body, usuario: quemSou() }).then((r) => j<{ ok: boolean; criados: { nome: string; cor: string | null; tamanho: string | null }[]; pulados: number }>(r)),
  ativarProduto: (id: string, ativo: boolean) =>
    jsonPost(`/api/produtos/${id}/ativo`, { ativo, usuario: quemSou() }).then((r) => j<{ ok: boolean }>(r)),
  excluirProduto: (id: string) =>
    fetch(`/api/produtos/${id}?usuario=${encodeURIComponent(quemSou() || "")}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  enviarFotoProduto: (id: string, file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return fetch(`/api/produtos/${id}/foto`, { method: "POST", body: fd }).then((r) => j<{ ok: boolean; foto_key: string }>(r));
  },
  removerFotoProduto: (id: string) => fetch(`/api/produtos/${id}/foto`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  movProduto: (id: string, body: { tipo: string; origem: string; qtd: number; observacao?: string }) =>
    movimentar(`/api/produtos/${id}/mov`, { ...body, usuario: quemSou() }).then((r) => j<{ ok: boolean; mov_id: string; estoque: number }>(r)),
  movsProduto: (id: string) => fetch(`/api/produtos/${id}/movs`).then((r) => j<ProdutoMov[]>(r)),
  listarMovimentacoes: (p?: { tipo?: string; origem?: string }) => {
    const q = new URLSearchParams();
    if (p?.tipo) q.set("tipo", p.tipo);
    if (p?.origem) q.set("origem", p.origem);
    return fetch(`/api/produtos/movimentacoes${q.toString() ? "?" + q : ""}`).then((r) => j<ProdutoMov[]>(r));
  },
  salvarFicha: (id: string, itens: FichaItem[]) =>
    jsonPost(`/api/produtos/${id}/ficha`, { itens, usuario: quemSou() }).then((r) => j<{ ok: boolean; total: number }>(r)),
  salvarKitComposicao: (id: string, itens: KitComponente[]) =>
    jsonPost(`/api/produtos/${id}/kit`, { itens, usuario: quemSou() }).then((r) => j<{ ok: boolean; total: number }>(r)),
  itensPedidoParaEstoque: (pedidoId: string) =>
    fetch(`/api/produtos/pedido/${pedidoId}/itens`).then((r) =>
      j<{ pedido: { id: string; numero: string }; itens: ItemPedidoEstoque[]; producao: { parte: string; setor: string; status: string }[] }>(r)
    ),
  entradaPorPedido: (body: { pedido_id: string; pedido_numero: string; itens: { produto_id: string; qtd: number }[] }) =>
    movimentar("/api/produtos/entrada-pedido", { ...body, usuario: quemSou() }).then((r) => j<{ ok: boolean }>(r)),
  cadastrarProdutosDoPedido: (pedidoId: string) =>
    jsonPost("/api/produtos/cadastrar-do-pedido", { pedido_id: pedidoId, usuario: quemSou() }).then((r) => j<{ ok: boolean; criados: number; nomes: string[] }>(r)),
  baixaPreview: (movId: string) => fetch(`/api/produtos/mov/${movId}/baixa-preview`).then((r) => j<BaixaPreview>(r)),
  baixarInsumos: (movId: string) =>
    movimentar(`/api/produtos/mov/${movId}/baixar-insumos`, { usuario: quemSou() }).then((r) => j<{ ok: boolean; baixados: number }>(r)),
  listarLogProdutos: (tipo?: string) =>
    fetch(`/api/produtos/log${tipo ? "?tipo=" + tipo : ""}`).then((r) => j<ProdutoLog[]>(r)),
  listarReposicao: () => fetch("/api/produtos/reposicao").then((r) => j<RepAlerta[]>(r)),
  aprovarReposicao: (alertaId: string) =>
    jsonPost(`/api/produtos/reposicao/${alertaId}/aprovar`, { usuario: quemSou() }).then((r) => comProducaoEspecial(r, () => jsonPost(`/api/produtos/reposicao/${alertaId}/aprovar`, { usuario: quemSou(), autorizar_producao_especial: true }))).then((r) => j<{ ok: boolean; pedido_id: string; numero: string }>(r)),
  ignorarReposicao: (alertaId: string) =>
    jsonPost(`/api/produtos/reposicao/${alertaId}/ignorar`, {}).then((r) => j<{ ok: boolean }>(r)),

  // ── Comercial / Representantes ───────────────────────────────────────────
  listarRepresentantes: () => fetch("/api/representantes").then((r) => j<Representante[]>(r)),
  // Envia o contato do cliente pro WhatsApp de um representante (ele atende pelo número dele).
  atendEnviarRepresentante: (id: string, rep_id: string) => jsonPost(`/api/atendimento/${id}/enviar-representante`, { rep_id }).then((r) => j<{ ok?: boolean; representante?: string; error?: string }>(r)),
  salvarRepresentante: (rep: Partial<Representante>) =>
    jsonPost("/api/representantes", rep).then((r) => j<{ id: string; nome: string }>(r)),
  ativarRepresentante: (id: string, ativo: boolean) =>
    jsonPost(`/api/representantes/${id}/ativo`, { ativo }).then((r) => j<{ ok: boolean }>(r)),
  excluirRepresentante: (id: string) =>
    fetch(`/api/representantes/${id}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  vendasComercial: (params?: { de?: string; ate?: string }) => {
    const q = new URLSearchParams();
    if (params?.de) q.set("de", params.de);
    if (params?.ate) q.set("ate", params.ate);
    return fetch(`/api/comercial/vendas${q.toString() ? "?" + q : ""}`).then((r) => j<ComercialVendas>(r));
  },
  vendasDetalhe: (vendedor: string, params?: { de?: string; ate?: string }) => {
    const q = new URLSearchParams({ vendedor });
    if (params?.de) q.set("de", params.de);
    if (params?.ate) q.set("ate", params.ate);
    return fetch(`/api/comercial/vendas/detalhe?${q}`).then((r) => j<ComercialDetalhe>(r));
  },
  // Relatório de vendas semanal no WhatsApp (envio automático segunda de manhã)
  relatorioVendasConfig: () =>
    fetch("/api/comercial/relatorio/config").then((r) => j<{ ativo: boolean; numero: string }>(r)),
  salvarRelatorioVendasConfig: (b: { ativo?: boolean; numero?: string }) =>
    jsonPost("/api/comercial/relatorio/config", b).then((r) => j<{ ok: boolean }>(r)),
  testarRelatorioVendas: () =>
    jsonPost("/api/comercial/relatorio/testar", {}).then((r) => j<{ ok: boolean; numero: string; de: string; ate: string }>(r)),
  // Diagnóstico da carteira: cruza representantes cadastrados × carteira real × vendedores do Syntech.
  diagnosticoCarteira: () =>
    fetch("/api/comercial/diagnostico-carteira").then((r) => j<DiagnosticoCarteira>(r)),
  // Junta duplicados: move a carteira do nome antigo "de" pro representante "para".
  juntarCarteira: (de: string, para: string) =>
    jsonPost("/api/comercial/carteira/juntar", { de, para }).then((r) => j<{ ok?: boolean; movidos?: number; de?: string; para?: string; error?: string }>(r)),
  // Junta um representante duplicado em outro: move a carteira e apaga o cadastro repetido.
  juntarRep: (de: string, para: string) =>
    jsonPost("/api/comercial/carteira/juntar-rep", { de, para }).then((r) => j<{ ok?: boolean; movidos?: number; de?: string; para?: string; excluido?: boolean; error?: string }>(r)),

  // ── Insumos ─────────────────────────────────────────────────────────────
  listarInsumos: (p?: { ativo?: string; busca?: string }) => {
    const q = new URLSearchParams();
    if (p?.ativo) q.set("ativo", p.ativo);
    if (p?.busca) q.set("busca", p.busca);
    return fetch(`/api/insumos${q.toString() ? "?" + q : ""}`).then((r) => j<Insumo[]>(r));
  },
  salvarInsumo: (i: Partial<Insumo>) =>
    jsonPost("/api/insumos", { ...i, usuario: quemSou() }).then((r) => j<{ id: string }>(r)),
  cadastrarInsumosPorCores: (body: { base: string; cores: string[]; categoria?: string; unidade?: string; estoque_min?: number; codigo?: string; fornecedor_id?: string | null; observacao?: string }) =>
    jsonPost("/api/insumos/bulk-cores", { ...body, usuario: quemSou() }).then((r) => j<{ ok: boolean; criados: { nome: string; cor: string }[]; pulados: number }>(r)),
  ativarInsumo: (id: string, ativo: boolean) =>
    jsonPost(`/api/insumos/${id}/ativo`, { ativo, usuario: quemSou() }).then((r) => j<{ ok: boolean }>(r)),
  excluirInsumo: (id: string) =>
    fetch(`/api/insumos/${id}?usuario=${encodeURIComponent(quemSou() || "")}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  movInsumo: (id: string, body: { tipo: string; origem: string; qtd: number; observacao?: string }) =>
    movimentar(`/api/insumos/${id}/mov`, { ...body, usuario: quemSou() }).then((r) => j<{ ok: boolean; estoque: number }>(r)),
  movsInsumo: (id: string) => fetch(`/api/insumos/${id}/movs`).then((r) => j<InsumoMov[]>(r)),
  // listas próprias do insumo (categorias e cores, separadas das cores de produto)
  listarInsumoCategorias: () => fetch("/api/insumos/categorias").then((r) => j<{ id: string; nome: string }[]>(r)),
  addInsumoCategoria: (nome: string) => jsonPost("/api/insumos/categorias", { nome }).then((r) => j<{ id: string; nome: string }>(r)),
  excluirInsumoCategoria: (nome: string) => fetch(`/api/insumos/categorias/${encodeURIComponent(nome)}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),
  listarInsumoCores: () => fetch("/api/insumos/cores").then((r) => j<{ id: string; nome: string }[]>(r)),
  addInsumoCor: (nome: string) => jsonPost("/api/insumos/cores", { nome }).then((r) => j<{ id: string; nome: string }>(r)),
  excluirInsumoCor: (nome: string) => fetch(`/api/insumos/cores/${encodeURIComponent(nome)}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),

  // ── Assistente (IA) ─────────────────────────────────────────────────────
  perguntarAssistente: (pergunta: string) =>
    jsonPost("/api/assistente", { pergunta }).then((r) => j<{ resposta: string; dados: string }>(r)),

  // ── Fornecedores ────────────────────────────────────────────────────────
  listarFornecedores: () => fetch("/api/fornecedores").then((r) => j<Fornecedor[]>(r)),
  salvarFornecedor: (f: Partial<Fornecedor>) => jsonPost("/api/fornecedores", f).then((r) => j<{ id: string; nome: string }>(r)),
  excluirFornecedor: (id: string) => fetch(`/api/fornecedores/${id}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),

  // ── Formas de pagamento (lista gerenciável) ─────────────────────────────
  listarFormasPagamento: () => fetch("/api/formas-pagamento").then((r) => j<FormaPagamento[]>(r)),
  salvarFormaPagamento: (f: Partial<FormaPagamento>) => jsonPost("/api/formas-pagamento", f).then((r) => j<{ id: string; nome: string }>(r)),
  excluirFormaPagamento: (id: string) => fetch(`/api/formas-pagamento/${id}`, { method: "DELETE" }).then((r) => j<{ ok: boolean }>(r)),

  // ── Reposição de estoque (manual) ───────────────────────────────────────
  reposicaoCatalogo: () => fetch("/api/reposicao/catalogo").then((r) => j<ReposicaoCatalogo>(r)),
  reposicaoCriar: (itens: ReposicaoItemIn[], observacao?: string) =>
    movimentar("/api/reposicao/criar", { itens, observacao }).then((r) => comProducaoEspecial(r, () => movimentar("/api/reposicao/criar", { itens, observacao, autorizar_producao_especial: true }))).then((r) => j<ReposicaoCriarResp>(r)),
  reposicaoLista: () => fetch("/api/reposicao/lista").then((r) => j<{ lista: ReposicaoPedido[]; syntech_ligado: boolean }>(r)),
  reposicaoCancelar: (id: string) => jsonPost("/api/reposicao/cancelar", { id }).then((r) => j<{ ok?: boolean; erro?: string; msg?: string }>(r)),
  reposicaoSyntechFlag: (ligar: boolean) => jsonPost("/api/reposicao/syntech-flag", { ligar }).then((r) => j<{ ok?: boolean; ligado?: boolean; erro?: string; msg?: string }>(r)),
  reposicaoCompraFlagLer: () => fetch("/api/reposicao/compra-flag").then((r) => j<{ ligado: boolean }>(r)),
  reposicaoCompraFlag: (ligar: boolean) => jsonPost("/api/reposicao/compra-flag", { ligar }).then((r) => j<{ ok?: boolean; ligado?: boolean; erro?: string; msg?: string }>(r)),
};

// ── Tipos da Reposição ──────────────────────────────────────────────────────
// Um ITEM da tela = um KIT inteiro (tipo:'kit', vai desmembrado) ou uma peça AVULSA (tipo:'avulso').
export interface ReposicaoItem { sku: string; tipo: "kit" | "avulso"; label: string; sub: string; codigo: string; preco: number; saldo: number | null; titulo: string; medidas: string }
export interface ReposicaoCor { nome: string; numero: number | null; itens: ReposicaoItem[] }
export interface ReposicaoProduto { ref: string; nome: string; tipo: "kit" | "avulso"; categoria: string; cores: ReposicaoCor[] }
export interface ReposicaoCatalogo { produtos: ReposicaoProduto[]; categorias: string[]; total: number }
export interface ReposicaoItemIn { tipo: "kit" | "avulso"; ref: string; cor: string; tamanho?: string; qtd: number }
export interface ReposicaoCriarResp { ok?: boolean; pedido_id?: string; total?: number; pecas?: number; syntech_ligado?: boolean; cliente?: { nome: string | null; codigo_erp: string | null }; aviso?: string; erro?: string; msg?: string; detalhe?: string[] }
export interface ReposicaoPedidoItem { produto: string; ref: string; cor: string; tamanho: string; qtd: number; valor_unit: number }
export interface ReposicaoPedido { id: string; sync: string; label: string; erp_numero: number | null; valor_total: number; observacao: string; data: string; erro: string; pecas: number; itens: ReposicaoPedidoItem[] }

export const TIPOS: { value: string; label: string; pe?: boolean }[] = [
  { value: "unico", label: "Único" },
  { value: "unico_pe", label: "Único + Pronta Entrega", pe: true },
  { value: "p1p2", label: "Parte 1 + Parte 2" },
  { value: "p1p2_pe", label: "P1 + P2 + Pronta Entrega", pe: true },
  { value: "estoque", label: "Estoque" },
  { value: "pronta_entrega", label: "Pronta Entrega" },
];

export const PARTES: { value: string; label: string }[] = [
  { value: "unico", label: "Único" },
  { value: "p1", label: "Parte 1" },
  { value: "p2", label: "Parte 2" },
  { value: "kit", label: "Kit" },
  { value: "pe", label: "Pronta Entrega" },
  { value: "estoque", label: "Estoque" },
];

export function tipoLabel(v: string) {
  if (v === "auto" || !v) return "Classificação automática";
  return TIPOS.find((t) => t.value === v)?.label ?? v;
}

// ── Tipos da área de Produtos ────────────────────────────────────────────────
export interface Produto {
  id: string;
  nome: string;
  ref?: string | null;
  categoria?: string | null;
  tamanho?: string | null;
  cor?: string | null;
  tipo_fio?: string | null;
  unidade?: string;
  tipo?: string; // 'avulso' | 'kit'
  foto_key?: string | null;
  ativo?: number;
  observacao?: string | null;
  estoque?: number;
  estoque_min?: number;
  reposicao_qtd?: number;
  controla_estoque?: number;
  criado_em?: string;
  atualizado_em?: string;
}
export interface RepAlerta {
  id: string;
  produto_id: string;
  qtd_sugerida: number;
  estoque_no_alerta: number;
  estoque_min: number;
  criado_em: string;
  produto_nome: string;
  ref?: string | null;
  cor?: string | null;
  tamanho?: string | null;
  unidade?: string | null;
  estoque: number;
  pedido_id?: string | null;
  pedido_numero?: string | null;
}
export interface Representante {
  id: string;
  nome: string;
  loja_prazos?: string | null;   // formas de pagamento liberadas pra toda a carteira no catálogo
  whatsapp?: string | null;
  email?: string | null;
  ativo?: number;
  observacao?: string | null;
  ufs?: string | null;
  instagram?: string | null;
  cidades?: string | null;
  comissao?: number | null;
  meta_pecas?: number | null; // meta mensal em PEÇAS (0 = sem meta)
  ve_todos?: number | boolean | null; // vendedor interno: enxerga TODOS os clientes no portal
  ve_exclusivos?: number | boolean | null; // vê produtos exclusivos / private label no portal (ex.: o dono)
  interno?: number | boolean | null; // cadastro do sistema (vendedor do Catálogo Interno)
  carteira?: number; // nº de clientes na carteira (clientes.representante = nome)
  codigo_erp?: string | null; // GUIAS.CODIGO — preenchido = ligado ao Syntech
}
export interface VendaRep {
  vendedor: string;
  pedidos: number;
  pecas: number;
  valor: number;
}
export interface ComercialVendas {
  lista: VendaRep[];
  totais: { pedidos: number; pecas: number; valor: number };
}
export interface PedidoVenda {
  id: string;
  numero: string | null;
  cliente: string;
  data: string | null;
  pecas: number;
  valor: number;
  clienteNovo: boolean;
}
export interface ComercialDetalhe {
  vendedor: string;
  pedidos: PedidoVenda[];
  totais: { pedidos: number; pecas: number; valor: number; novos: number };
}
export interface DiagnosticoCarteira {
  resumo: {
    totalClientes: number;
    comRep: number;
    semRep: number;
    representantes: number;
    repsAtivos: number;
    nomesNaCarteira: number;
    vendedoresSyntech: number;
    gruposDuplicados: number;
    comCodigoSyntech?: number;
  };
  representantes: { nome: string; ativo: boolean; temWhatsapp: boolean; temSenha: boolean; carteira: number; noSyntech: boolean }[];
  repsDuplicados: { chave: string; reps: { nome: string; ativo: boolean; temWhatsapp: boolean; temSenha: boolean; carteira: number; noSyntech: boolean }[] }[];
  carteira: { nome: string; clientes: number; doSyntech: number; temRep: boolean }[];
  vendedores: { nome: string; pedidos: number; temRep: boolean; temCarteira: boolean }[];
  orfaos: {
    carteiraSemRep: { nome: string; clientes: number; doSyntech: number; temRep: boolean }[];
    repsSemCarteira: { nome: string; ativo: boolean }[];
    vendedoresSemRep: { nome: string; pedidos: number; temRep: boolean; temCarteira: boolean }[];
  };
}
export interface KitComponente {
  id?: string;
  componente_id?: string | null;
  nome: string;
  qtd: number;
  observacao?: string | null;
}
export interface FichaItem {
  id?: string;
  insumo_id?: string | null;
  nome: string;
  tipo?: string | null;
  qtd_por_unidade: number;
  unidade?: string | null;
  observacao?: string | null;
}
export interface ProdutoMov {
  id: string;
  produto_id: string;
  tipo: string; // entrada | saida
  origem: string; // avulsa | pedido | ajuste
  qtd: number;
  pedido_id?: string | null;
  pedido_numero?: string | null;
  usuario?: string | null;
  observacao?: string | null;
  insumos_baixados?: number;
  criado_em: string;
  produto_nome?: string | null;
  produto_ref?: string | null;
  produto_unidade?: string | null;
}
export interface Insumo {
  id: string;
  nome: string;
  categoria?: string | null;
  cor?: string | null;
  unidade?: string;
  codigo?: string | null;
  estoque?: number;
  estoque_min?: number;
  fornecedor_id?: string | null;
  fornecedor_nome?: string | null;
  ativo?: number;
  observacao?: string | null;
}
export interface Fornecedor {
  id: string;
  nome: string;
  contato?: string | null;
  telefone?: string | null;
  email?: string | null;
  cnpj?: string | null;
  observacao?: string | null;
  forma_pagamento?: string | null;
  ativo?: number;
}
export interface FormaPagamento {
  id: string;
  nome: string;
  ordem?: number;
  ativo?: number;
}
export interface InsumoMov {
  id: string;
  insumo_id: string;
  tipo: string;
  origem: string;
  qtd: number;
  usuario?: string | null;
  observacao?: string | null;
  criado_em: string;
}
export interface ProdutoLog {
  id: string;
  tipo: string;
  descricao: string;
  usuario?: string | null;
  ref_id?: string | null;
  criado_em: string;
}
export interface IaConhecimento {
  id: string; pergunta: string; resposta: string; ativo: number; criado_em?: string;
}
export interface AtendSetor { id: string; nome: string; membros: string | null; ativo: number; criado_em?: string }
export interface AtendPainel {
  gerais: { novas_hoje?: number; em_humano?: number; nao_assumidas?: number; catalogos_hoje?: number; leads_hoje?: number; indicados_hoje?: number };
  fila: { id: string; telefone: string; nome: string | null; setor: string | null; responsavel: string | null; ultima_in_em: string | null; espera_min: number }[];
  atendentes: { atendente: string; total: number; aguardando: number }[];
  setores: { setor: string; total: number }[];
  tempoResposta: { atendente: string; media_min: number; respostas: number }[];
}
export interface LojaParceira {
  id: string; nome: string; endereco: string | null; cidade: string | null; uf: string | null;
  whatsapp: string | null; instagram: string | null; site: string | null; ativo: number; loja_online?: number; criado_em?: string;
  pendente?: number; cliente_id?: string | null;
}
export interface ItemPedidoEstoque {
  ref?: string | null;
  produto: string;
  cor?: string | null;
  tamanho?: string | null;
  qtd: number;
  produto_id: string | null;
  produto_nome: string | null;
}
export interface BaixaPreview {
  ja_baixado: boolean;
  qtd_entrada: number;
  linhas: {
    insumo_id?: string | null;
    nome: string;
    tipo?: string | null;
    unidade?: string | null;
    qtd_por_unidade: number;
    qtd_total: number;
    estoque_atual: number | null;
    vinculado: boolean;
  }[];
}

export type DiagDoc = { whatsapp: string; cnpj: string; cnpj_original: string; tipo_doc: string; doc_situacao: "ok" | "ajustavel" | "invalido" | "sem"; repetido: boolean; tem_senha: boolean; codigo_erp: string; ultimo_acesso: string | null };
export type LinhaWpp = { id: string; nome: string; cnpj: string; representante: string; whatsapp: string; nucleo: string; problemas: string[]; suspeitas: string[]; recebe: boolean; compartilhado_com: string[] };
export type RelatorioWpp = { teste?: { doc: string; nome: string; whatsapp: string; recebe: boolean; motivo: string; tem_whatsapp: boolean | null } | null; canal: { ligado: boolean; conectado: boolean; disponivel: boolean; motivo: string }; total: number; recebem: number; linhas: LinhaWpp[]; registros: { id: number; quando: string; evento: string; cnpj: string | null; detalhe: string | null; cliente: string | null; cliente_fantasia?: string | null; cliente_razao?: string | null; cliente_cod?: string | null; cliente_doc?: string | null; }[]; dia: { enviados?: number | null; entradas?: number | null; falhas?: number | null; erros?: number | null }; error?: string; msg?: string };
export type DiagAcessos = {
  resumo: { clientes: Record<string, number>; representantes: Record<string, number> };
  clientes: (DiagDoc & { id: string; nome: string; bloqueado: boolean; loja_status: string; loja_prazos: string; representante: string; uf: string })[];
  representantes: (DiagDoc & { id: string; nome: string; email: string; ativo: boolean; bloqueado: boolean; tambem_cliente: boolean; loja_prazos: string; interno: boolean })[];
};

export type Destino = { tipo: "nenhum" | "produto" | "categoria" | "link"; valor: string };
export type SecaoInicio = { key: string; ligada: boolean; produtos: string[] };
export type PaginaCategoria = { key: string; visivel: boolean; banner: string; bannerMobile: string; titulo: string; descricao: string; botao: string; destino: Destino; manual: boolean; ordem: string[]; incluir: string[]; ocultaEm?: ("interno" | "representante" | "cliente")[] };
export type Vitrine = { inicio: SecaoInicio[]; categorias: PaginaCategoria[]; ordemMenu?: Record<"interno" | "representante" | "cliente", string[]> };
export type VitrineDados = { vitrine: Vitrine; categorias: { key: string; nome: string; extra: boolean }[]; produtos: { id: string; nome: string; foto: string; categorias: string[] }[]; error?: string; msg?: string };
export type Midia = { cor: string; tipo: "foto" | "video"; url: string; media: string; mini: string; oculta: boolean; enq?: string };
export type GaleriaProduto = { nome: string; publicada: boolean; itens: Midia[]; cores: { id: string; nome: string; amostra: string; hex: string }[]; max: { fotos: number; videos: number }; error?: string; msg?: string };

export type VisOpcao = { id: number; nome: string; ordem: number; ativa: number; descricao?: string | null; imagem?: string | null; estado?: string; publica_em?: string | null };
export type VisFicha = { foto: boolean; texto: boolean; categoria_id: number | null; colecao_id: number | null };
export type PonteProdutos = { quando: string; versao?: string; total_syntech: number; total_nosso: number; n_faltando: number; faltando: string[]; n_fantasmas: number; fantasmas: string[]; erro?: string };
export type HistoricoItem = { id: number; em: string; usuario: string; area: string; alvo: string; acao: string; antes: string; depois: string };
export type VisGrupoCfg = { grupo: string; modelo: string; categoria_id: number | null; colecao_id: number | null; tarja?: string | null };
export type VisDono = { modelo: string; id: string; nome: string; cliente_fantasia?: string | null; cliente_razao?: string | null; cliente_cod?: string | null; cliente_doc?: string | null; };
export type VisResposta = { grupo_cfg?: VisGrupoCfg[]; donos?: VisDono[]; itens: VisItem[]; fotos_base?: string; ponte?: PonteProdutos | null; fichas?: Record<string, VisFicha>; categorias?: VisOpcao[]; categorias_syntech?: { key: string; nome: string; id: number | null }[]; colecoes?: VisOpcao[] };
export type ModeloED = { desconto?: number | null; modelo: string; nome: string; refs: string[]; detalhe?: { ref: string; nome: string; classe: string; tamanhos: string[] }[]; tamanhos: number; estoque: number; reservado: number; foto_propria: boolean; estado: "aguardando" | "programado" | "publicado" | "retirado"; parcial: boolean; entra_em: string | null; quem: string };
export type VisItem = { base: string; nome: string; grupo: string; refs: string[]; modelo: string; classes: string[]; tamanhos: string[]; nome_curto: string; fora_padrao?: boolean; aguardando?: boolean; agrupado?: boolean; detalhe?: { ref: string; nome: string; classe: string; tamanhos: string[]; aguardando?: boolean }[]; visibilidade: "publico" | "exclusivo" | "private_label" | "interno"; obs: string };

export type CentralFichaLinha = { insumo_id: string | null; nome: string; tipo: string; qtd_por_unidade: number; unidade: string; observacao: string };
export type CentralFichaTamanho = { tamanho: string; variacoes: { id: string; codigo: string; cor: string }[]; linhas: CentralFichaLinha[]; divergentes: string[] };
export type CentralProgTamanho = {
  tamanho: string; salvo: boolean;
  dados: { programa_nome: string; programa_ref: string; maquina: string; galga: string; tempo_min: number | null; peso_kg: number | null; medida_antes: string; medida_depois: string; regulagens: string; guias: { num: string; fio: string; cabos: string; fio2: string }[]; observacoes: string; ficha_programa_id: string; foto: string };
};
export type FichaListaLinha = { tamanho_chave: string; ficha_id: string; versao: number; foto: string; modelo: string; nome_modelo: string; tipo: string; tamanho: string; ref: string; grupo: string; galga: string; peso: number | null; tempo: number | null; composicao: string; materiais: number; local_id: string; situacao: "completa" | "incompleta" | "sem" };
export type FioLote = { id: string; codigo: string; cor: string; fio_nome: string | null; composicao: string | null; fornecedor: string | null; nota_fiscal: string | null; lote_fornecedor: string | null; quantidade_kg: number | null; data_entrada: string | null; obs: string | null; situacao: string; criado_em: string; criado_por: string | null };
export type FichaDados = {
  geral: { colecao: string; categoria: string; descricao_tecnica: string; setor_tecelagem: string; programa_maquina: string; obs_fabricacao: string };
  producao: { maquina: string; galga: string; parte: string; programa: string; tempo_tecelagem: number | null; qtd_partes: number | null; peso_parte: number | null; peso_total: number | null; tempo_passadoria: number | null; tempo_corte: number | null; tempo_revisao: number | null; obs_tecnicas: string; instrucoes: string };
  materiais: { fonte: "material" | "fio"; ref_id: string; tipo: string; qtd: number | null; perda_pct: number | null; obs: string }[];
  acabamentos: { tipo: string; qtd: number | null; medida: string; posicao: string; material_id: string; servico: string; obs: string }[];
  composicao: { excecoes: { cor: string; motivo: string; fibras: { fibra: string; perc: number }[] }[] };
  custos: { passadoria: number | null; corte: number | null; costura: number | null; embalagem: number | null; acabamento: number | null; outros: number | null };
};
export type FichaCusto = { tipo: string; linhas: { rotulo: string; valor: number | null }[]; total: number; parcial: boolean; faltando: string[] };
export type FichaTecItem = {
  linha: FichaListaLinha; ficha: { id: string; situacao: string; versao_atual: number; atualizado_em: string | null; atualizado_por: string | null; criado_em: string } | null;
  refs: { ref: string; tamanho_chave: string }[]; dados: FichaDados; sugestao: boolean; irmaos: { ref: string; tamanho: string; situacao: string }[];
  fios_syntech: string; composicao_syntech: string; cores_syntech: string[]; composicao_calc: { fibras: { fibra: string; perc: number }[]; texto: string; completa: boolean; avisos: string[] }; custo: FichaCusto | null; pode_aprovar: boolean; admin: boolean;
};
export type FichaOpcoes = { materiais: { id: string; nome: string; categoria: string; unidade: string; codigo: string; preco: number | null }[]; fios: { id: string; nome: string; preco: number | null }[]; maquinas: string[]; galgas: string[] };
export type FichaHist = { eventos: { em: string; usuario: string | null; acao: string; descricao: string; antes: string | null; depois: string | null; motivo: string | null }[]; versoes: { versao: number; motivo: string | null; aprovado_por: string | null; aprovado_em: string }[] };
export type CentralModeloLinha = { modelo: string; nome: string; referencia: string; composicao: string; galga: string; variacoes: number; ficha: "completa" | "parcial" | "sem"; preco: string; situacao: string; foto: string; grupo: string };
export type CentralModeloDet = {
  modelo: string; nome: string; foto: string; categoria: string; colecao: string; galga: string; especificacao_fio: string; situacao: string; atualizado_em: string | null; atualizado_por: string | null;
  tabela_tamanhos?: { ref: string; medida: string; atacado: number | null; varejo: number | null; peso: number | null; tempo: number | null; variacoes: number; materiais: number; custo_fio: number | null; custo_tecelagem: number | null; valor_hora: number | null; valor_costura: number | null; valor_tassel: number | null; custo_aviamentos: number | null; custo_total: number | null; hora_propria: number | null; itens: { id: string; tipo: string; ref_id: string; nome: string; unidade: string; qtd: number; valor_unit: number; subtotal: number }[] }[];
  fio_id?: string; fio_nome?: string; fio_preco_kg?: number | null; fio_automatico?: boolean; composicao_syntech?: string; custo_hora?: number | null;
  syntech: { ref: string; nome: string; classe: string; grupo: string; tamanhos: string[]; cores: string[]; composicao: string; preco_atacado: number | null; inativo: boolean }[];
  variacoes: { id: string; codigo: string; cor: string; tamanho: string; ativo: boolean; tipo: string; materiais: number; peso: number | null; tempo: number | null }[];
};

export type CompFicha = { ativo: boolean; itens: Record<string, { texto: string; versao: number; ficha_id: string; syntech: string; difere: boolean; excecoes: Record<string, string> }>; incompletas: { ref: string; tamanho: string; avisos: string[] }[] };
