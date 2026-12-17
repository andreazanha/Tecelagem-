// QUEM VÊ E QUEM COMPRA: a regra única do catálogo. Vitrine, preços, estoque e fechamento do pedido perguntam aqui.
// Ordem: propriedade (exclusivo/private label: só o cliente autorizado compra) → permissão da pessoa → situação do produto.
//
// A REGRA NOVA fica atrás da chave config 'catalogo_regra_nova' = '1'. Desligada, nada muda em relação a antes.
import type { Env } from "./index";
import { refsOcultos, refsAguardandoNoCompleto, bloqueioExclusivoCliente, refOculta, refsAguardando, carregarAgrupa, modeloCom, SQL_EXCLUSIVO_AUTO } from "./produto-visibilidade";
import { refsEsgotados, refsDoCadastro, refsFuturos, liberacoesValidas, liberacoesDe, cobre, type Quem } from "./catalogo-regras";

//  publico        = cliente e representante comum
//  rep_autorizado = representante marcado "vê exclusivos"
//  equipe         = Catálogo Interno com acesso integral (vê tudo, mas não compra por isso)
//  equipe_comum   = Catálogo Interno sem acesso integral: o mesmo que o representante, mais o "uso interno"
export type Visao = "publico" | "rep_autorizado" | "equipe" | "equipe_comum";
// Pessoa = a visão + quem está logado (as liberações especiais e a propriedade são por pessoa).
// alvo: qual catálogo esta pessoa está vendo (interno, representante ou cliente). Se faltar, deduz-se da visão e de quem está logado.
// forcarAlvo: aplica as regras por público mesmo com a regra nova desligada (só para a pré-visualização na Gestão).
export type Alvo = "interno" | "representante" | "cliente";
export type Pessoa = Quem & { visao: Visao; alvo?: Alvo; forcarAlvo?: boolean };
export const pessoaDe = (v: boolean | Visao | Pessoa): Pessoa => (typeof v === "object" ? v : { visao: v === true ? "equipe" : v === false ? "publico" : v });
export const visaoDe = (v: boolean | Visao | Pessoa): Visao => pessoaDe(v).visao;

export async function regraNovaLigada(env: Env): Promise<boolean> {
  const r = await env.DB.prepare("SELECT valor FROM config WHERE chave='catalogo_regra_nova'").first<{ valor: string | null }>().catch(() => null);
  return String(r?.valor || "") === "1";
}

async function refsUsoInterno(env: Env): Promise<Set<string>> {
  const rows = (await env.DB.prepare("SELECT ref FROM produto_visibilidade WHERE visibilidade='interno'").all<{ ref: string }>().catch(() => ({ results: [] as { ref: string }[] }))).results || [];
  return new Set(rows.map((r) => String(r.ref || "").trim().toLowerCase()).filter(Boolean));
}

// Exclusivo / private label (marcado na gestão ou automático do Syntech): tem DONO. Liberação especial não passa por cima.
async function refsComDono(env: Env): Promise<Set<string>> {
  const marcas = (await env.DB.prepare("SELECT ref FROM produto_visibilidade WHERE visibilidade IN ('exclusivo','private_label')").all<{ ref: string }>().catch(() => ({ results: [] as { ref: string }[] }))).results || [];
  const auto = (await env.DB.prepare("SELECT ref FROM erp_produtos WHERE " + SQL_EXCLUSIVO_AUTO).all<{ ref: string }>().catch(() => ({ results: [] as { ref: string }[] }))).results || [];
  return new Set([...marcas, ...auto].map((r) => String(r.ref || "").trim().toLowerCase()).filter(Boolean));
}

// Escondidos pela regra geral da visão, antes de olhar a pessoa.
async function escondidosDaVisao(env: Env, visao: Visao, comprando: boolean, excluirPedido = ""): Promise<Set<string>> {
  if (visao === "publico") return refsOcultos(env, excluirPedido); // inclui aguardando e fora de linha
  const base = await refsAguardandoNoCompleto(env); // aguardando liberação não aparece para ninguém
  // acesso integral VÊ o fora de linha esgotado, mas não vende (só com produção especial autorizada)
  if (visao === "equipe") return comprando ? new Set([...base, ...(await refsEsgotados(env, excluirPedido))]) : base;
  const fora = await refsEsgotados(env, excluirPedido); // fora de linha com estoque continua visível
  if (!(await regraNovaLigada(env))) return new Set([...base, ...fora]);
  const interno = await refsUsoInterno(env);
  if (visao === "rep_autorizado") return new Set([...base, ...fora, ...interno]); // representante deixa de ver "uso interno"
  // equipe comum: não vê exclusivo/private label, mas continua vendo o "uso interno"
  return new Set([...base, ...fora, ...[...(await refsOcultos(env, excluirPedido))].filter((r) => !interno.has(r))]);
}

// Códigos que esta pessoa NÃO enxerga (ou, com comprarPara, não pode vender/comprar para aquele cliente).
// Usar com refOculta, que também olha o código-pai.
// Público do catálogo: Interno (equipe com regra comum), Representante ou Cliente. Equipe com acesso integral vê tudo: sem alvo.
export function alvoDe(quem: Pessoa): Alvo | null {
  if (quem.alvo) return quem.alvo;
  if (quem.visao === "equipe") return null;
  if (quem.visao === "equipe_comum") return "interno";
  if (quem.visao === "rep_autorizado") return "representante";
  return quem.repId && !quem.clienteId ? "representante" : "cliente";
}
// O que o Master escondeu SÓ para este público (tabela catalogo_visib_alvo). Vale com a regra nova ligada.
async function escondidosPorAlvo(env: Env, quem: Pessoa): Promise<Set<string>> {
  const alvo = alvoDe(quem);
  if (!alvo) return new Set();
  if (!quem.forcarAlvo && !(await regraNovaLigada(env))) return new Set();
  const rows = (await env.DB.prepare("SELECT chave FROM catalogo_visib_alvo WHERE alvo=?").bind(alvo).all<{ chave: string }>().catch(() => ({ results: [] as { chave: string }[] }))).results || [];
  return new Set(rows.map((r) => String(r.chave || "").trim().toLowerCase()).filter(Boolean));
}
export async function codigosEscondidos(env: Env, v: boolean | Visao | Pessoa, comprarPara?: string, excluirPedido = ""): Promise<Set<string>> {
  const quem = pessoaDe(v);
  // As três leituras são independentes: vão ao banco juntas (antes uma de cada vez, e o catálogo esperava cada viagem).
  // futuros = futuro lançamento: fora de todos os catálogos comerciais até a publicação autorizada.
  const [base, extra, futuros] = await Promise.all([codigosEscondidosBase(env, quem, comprarPara, excluirPedido), escondidosPorAlvo(env, quem), refsFuturos(env)]);
  return extra.size || futuros.length ? new Set([...base, ...extra, ...futuros]) : base;
}
async function codigosEscondidosBase(env: Env, quem: Pessoa, comprarPara?: string, excluirPedido = ""): Promise<Set<string>> {
  const escondidos = await escondidosDaVisao(env, quem.visao, comprarPara !== undefined, excluirPedido);
  if (!escondidos.size || (!quem.repId && !quem.clienteId && comprarPara === undefined)) return escondidos;
  const [libsBrutas, donoLiga] = await Promise.all([liberacoesValidas(env), quem.visao === "publico" && quem.clienteId ? regraNovaLigada(env) : Promise.resolve(false)]);
  const libs = liberacoesDe(libsBrutas, quem, comprarPara);
  // cliente autorizado a um exclusivo passa a ver o PRÓPRIO produto (regra nova)
  const donoDe = donoLiga
    ? new Set(((await env.DB.prepare("SELECT modelo FROM catalogo_restricao_cliente WHERE cliente_id=?").bind(quem.clienteId).all<{ modelo: string }>().catch(() => ({ results: [] as { modelo: string }[] }))).results || []).map((r) => String(r.modelo)))
    : new Set<string>();
  if (!libs.length && !donoDe.size) return escondidos;
  const agr = await carregarAgrupa(env);
  const comDono = await refsComDono(env);
  const aguardando = new Set((await refsAguardando(env)).map((r) => r.toLowerCase()));
  const saida = new Set<string>();
  for (const ref of await refsDoCadastro(env)) {
    if (!refOculta(escondidos, ref)) continue;
    const r = ref.toLowerCase();
    const temDono = refOculta(comDono, ref);
    const solta = temDono ? donoDe.has(modeloCom(agr, ref)) && !(aguardando.has(r) && !refOculta(comDono, ref)) : !aguardando.has(r) && cobre(libs, agr, ref);
    if (!solta) saida.add(r);
  }
  return saida;
}

// Pode fechar o pedido com estes códigos para este cliente? Devolve null se pode.
export async function bloqueioDeCompra(env: Env, v: boolean | Visao | Pessoa, clienteId: string, refs: string[], excluirPedido = ""): Promise<{ status: 403 | 422; erro: string; msg: string } | null> {
  const quem = pessoaDe(v);
  const escondidos = await codigosEscondidos(env, quem, clienteId, excluirPedido);
  if (quem.visao !== "publico") { // exclusivo / private label: só para cliente autorizado, quem quer que esteja vendendo
    const msg = await bloqueioExclusivoCliente(env, clienteId, refs);
    if (msg) return { status: 403, erro: "produto_exclusivo_nao_autorizado", msg };
  }
  if (refs.some((r) => refOculta(escondidos, r))) return { status: 422, erro: "produto_indisponivel", msg: "Algum produto do pedido não está disponível para venda. Remova-o e tente de novo." };
  return null;
}
