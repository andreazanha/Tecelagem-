// GRAVAÇÕES QUE NÃO TINHAM TRAVA NENHUMA: quem pode gravar em cada uma, pela TELA liberada em Acessos.
// Vale para usuário já configurado (admin sempre passa; conta nunca configurada segue como era). Só entram aqui as
// gravações que não conferem permissão na própria rota; consulta (GET) não muda.
interface Trava { re: RegExp; paginas: string[] }
const r = (caminho: string, paginas: string[]): Trava => ({ re: new RegExp("^/api/" + caminho + "$"), paginas });
const RESTO = "(?:/.*)?"; // o próprio endereço e o que vier depois dele

const TRAVAS: Trava[] = [
  r("(?:modelos|tipos-fio|tamanhos|formas-pagamento)" + RESTO, ["cadastros"]),
  r("cores" + RESTO, ["cadastros", "estoque"]),
  r("materiais(?:/categorias(?:/[^/]+)?|/refil-mapa(?:/[^/]+)?|/bulk|/excluir-todos|/alterar-massa)?", ["cadastros", "estoque"]),
  { re: /^\/api\/materiais\/(?!categorias$|bulk$|excluir-todos$|alterar-massa$|refil-mapa$|testar-aviso$)[^/]+$/, paginas: ["cadastros", "estoque"] }, // apagar um material
  r("fornecedores" + RESTO, ["cadastros", "produtos"]),
  // /operadores/validar fica de fora: é a confirmação do operador no chão de fábrica.
  r("operadores(?!/validar$)" + RESTO, ["cadastros"]),
  r("costura/produtos", ["romaneios", "cadastros", "produtos"]),
  r("(?:prestadores|costura|tasseis)" + RESTO, ["romaneios", "cadastros"]),
  // cadastrar-do-pedido fica de fora: os setores da produção usam.
  r("produtos(?!/cadastrar-do-pedido$)" + RESTO, ["produtos", "cadastros"]),
  r("insumos" + RESTO, ["produtos", "cadastros"]),
  r("representantes" + RESTO, ["comercial", "representantes"]),
  r("clientes(?:/importar|/restaurar-representantes|/marcar-prospectados)?", ["comercial", "representantes", "pedidos"]),
  r("fichas" + RESTO, ["producao", "cadastros", "produtos"]),
  r("atendimento" + RESTO, ["atendimento", "atendimento-gestor", "treinar-ia", "comercial", "representantes", "pedidos", "cadastros", "produtos"]),
  // Romaneios: dinheiro (descontos, avulso, alterar/excluir emitido). O envio do Corte (POST /romaneios/:id) segue como era.
  r("romaneios/(?:descontos(?:-fixos)?|avulso)" + RESTO, ["romaneios"]),
  r("romaneios/[^/]+/tassel", ["romaneios", "pedidos"]),
  r("romaneios/emitido/[^/]+/[^/]+(?:/excluir)?", ["romaneios"]),
  r("romaneios/emitido/costura/[^/]+/servicos", ["romaneios"]),
  r("romaneios/emitido/[^/]+/[^/]+/retorno", ["romaneios", "costura"]),
];

/** Telas que liberam esta gravação, ou null quando a regra não é daqui. */
export function paginasParaGravar(metodo: string, caminho: string): string[] | null {
  if (metodo === "GET" || metodo === "HEAD" || metodo === "OPTIONS") return null;
  return TRAVAS.find((t) => t.re.test(caminho))?.paginas ?? null;
}
