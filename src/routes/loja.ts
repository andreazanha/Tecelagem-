// LOJA B2B — captura do pedido do cliente (Fase 4).
// A loja (/api/integracao/loja) monta o carrinho e, no "Finalizar pedido", chama
// POST /api/loja/pedido com o CNPJ + itens. Aqui a gente:
//  1) acha o cliente pelo CNPJ (sem pontuação) e confere que não está bloqueado;
//  2) resolve, por item, as CHAVES do Syntech (TAMANHO código + COD_COR) a partir
//     do espelho erp_produtos (fonte autoritativa) — se não achar a cor, RECUSA
//     (não deixa pedido errado ir pro ERP);
//  3) grava em pedidos/pedido_itens num canal próprio ('loja_b2b'), status
//     'aguardando_aprovacao' (fora da produção) e erp_sync_status='pendente'.
// O envio pro Syntech é feito DEPOIS pela ponte (passo 4), atrás da trava erp_liberado.
import { historicoDosClientes } from "../carteira-historico";
import { sqlDevolvido, devolucaoAberta, encerrarDevolucao } from "../loja-devolucao";
import { travaSimulador, ehSimulador, SQL_NAO_TESTE } from "../loja-simulador";
import { Hono } from "hono";
import type { Env } from "../index";
import { gerarPdfCliente, type PedidoInfo } from "../pdf";
import { marcarPecasDosKits } from "../pecas-kit";
import { agrupar, criarCatalogo, type ItemBase } from "../classificar";
import { fotosProdutoDoPedido, completarFotosPeloCatalogo } from "../catalogo-fotos";
import { carregarCores } from "../cores-kit";
import { montarReservaAtomica, faltasDaReserva, expirarCarrinhosVencidos } from "../loja-estoque";
import { calcularJanela12h } from "../noite";
import { flagLigado, FLAG_RESERVAS } from "../flags";
import { gerarCatalogoSite, gerarDocSite, dadosExclusivosLoja, LOJA_BUILD } from "./integracao";
import { usuarioLogado, lerCookie } from "../sessao";
import { hashSenha, conferirSenha } from "../senha-hash";
import { gerarSenhaTemporaria } from "./acessos-loja";
import { repResponsavel, repPorLink, repDoClienteParaLink, linkCodigoDoRep, avisarRepPedidoRecebido, expirarConferenciasVencidas, numeroCurto } from "../loja-rep-conferencia";
import { refsOcultos, refOculta, carregarAgrupa } from "../produto-visibilidade";
import { liberacoesValidas, liberacoesDe, cobre } from "../catalogo-regras";
import { bloqueioDeCompra, regraNovaLigada, type Visao , type Pessoa } from "../autorizacao";
import { refsSoEstoque, faltasForaDeLinha, marcarDeEstoque } from "../catalogo-regras";
import { temFuncaoPessoal } from "../permissoes";
import { exigirFuncao } from "../permissoes";
import { pedirCodigo, validarCodigo, criarTicketSenha, usarTicketSenha, situacaoCanalRapida, origemDe, registrar, chaveDoc } from "../loja-acesso-codigo";

export const loja = new Hono<{ Bindings: Env }>();
loja.use("*", travaSimulador); // páginas do simulador (X-Loja-Sim): nada de verdade é criado nem alterado
// Fora do simulador, os pedidos de TESTE não aparecem para o representante nem para o cliente.
const semTeste = (c: { req: { header: (n: string) => string | undefined } }, coluna: string) => (ehSimulador(c) ? "" : " AND " + SQL_NAO_TESTE(coluna));

const uid = () => crypto.randomUUID();
const soDigitos = (s: unknown) => String(s ?? "").replace(/\D+/g, "");
// Documento sem zeros à esquerda: o Syntech às vezes guarda o CNPJ com 13 dígitos (perdeu o 0). Comparar assim aceita as duas formas.
const semZeros = (s: unknown) => soDigitos(s).replace(/^0+/, "");
const norm = (s: unknown) => String(s ?? "").trim().toLowerCase();

// VALIDADE DO LINK MÁGICO (acesso/redefinir senha): padrão 30 min, ajustável sem deploy pela
// config 'loja_link_validade_min'. Vale pra cliente E rep.
async function linkValidadeMin(env: Env): Promise<number> {
  const r = await env.DB.prepare("SELECT valor FROM config WHERE chave='loja_link_validade_min' LIMIT 1").first<{ valor: string | null }>().catch(() => null);
  const n = Math.trunc(Number(r?.valor));
  return Number.isFinite(n) && n > 0 ? n : 30;
}
// true = link vencido (ou sem carimbo = link antigo, pré-expiração → pede um novo).
function linkVencido(acessoTokenEm: string | null | undefined, min: number): boolean {
  const em = String(acessoTokenEm || "").trim();
  if (!em) return true;
  const t = Date.parse(em.replace(" ", "T") + "Z");  // datetime('now') é UTC "YYYY-MM-DD HH:MM:SS"
  if (!Number.isFinite(t)) return true;
  return (Date.now() - t) > min * 60000;
}

// Região de PREÇO da loja: Norte+Nordeste usam a tabela "norte"; o resto, "sul".
// (mesma lógica do catálogo em atendimento.ts). A região do CADASTRO tem prioridade.
const UF_NORTE = new Set(["AC", "AP", "AM", "PA", "RO", "RR", "TO", "AL", "BA", "CE", "MA", "PB", "PE", "PI", "RN", "SE"]);
function regiaoDeUF(uf?: string | null): "sul" | "norte" {
  return UF_NORTE.has(String(uf || "").trim().toUpperCase()) ? "norte" : "sul";
}
function regiaoDoCliente(lojaRegiao?: string | null, uf?: string | null): "sul" | "norte" {
  const r = String(lojaRegiao || "").trim().toLowerCase();
  if (r === "sul" || r === "norte") return r;
  return regiaoDeUF(uf);
}

// "Liberado" = pode ver preços e comprar. É cliente nosso de verdade quando:
//  - tem código no Syntech (codigo_erp), OU
//  - está atribuído a um representante no Syntech (rep_codigo) — veio do ERP e já é aprovado,
//    NÃO precisa aprovar de novo, OU
//  - pertence a um REPRESENTANTE (campo representante preenchido) — o rep está na rua vendendo,
//    o cliente dele é aprovado na hora (regra do André), OU
//  - teve o cadastro da loja APROVADO pelo gestor (loja_status = aprovado).
// Só fica "em análise" quem se cadastrou SOZINHO pela loja e ainda não foi aprovado (sem código,
// sem rep, sem representante): esse passa pela aprovação manual da equipe.
function clienteLiberado(codigoErp?: string | null, lojaStatus?: string | null, repCodigo?: string | null, representante?: string | null): boolean {
  if (String(codigoErp || "").trim() !== "") return true;
  if (String(repCodigo || "").trim() !== "") return true;
  if (String(representante || "").trim() !== "") return true;
  return String(lojaStatus || "").trim() === "aprovado";
}

// Carteira do representante: liga por CÓDIGO do Syntech (clientes.rep_codigo =
// representantes.codigo_erp) quando o cliente veio ligado do ERP; senão cai no
// casamento por nome (clientes sem código). Assim a grafia do nome não importa.
async function carteiraDoRep(env: Env, repNome: string) {
  const repRow = await env.DB.prepare("SELECT COALESCE(codigo_erp,'') AS codigo_erp, COALESCE(ve_todos,0) AS ve_todos FROM representantes WHERE TRIM(LOWER(nome)) = TRIM(LOWER(?)) LIMIT 1").bind(repNome).first<{ codigo_erp: string; ve_todos: number }>();
  const codigo = (repRow?.codigo_erp || "").trim();
  // VENDEDOR INTERNO (ve_todos=1): enxerga TODOS os clientes. Representante normal vê só a carteira dele.
  const veTodos = Number(repRow?.ve_todos || 0) === 1;
  const filtro = veTodos
    ? "1=1"
    : `(? <> '' AND c.rep_codigo = ?)
         OR (COALESCE(c.rep_codigo,'') = '' AND TRIM(LOWER(COALESCE(c.representante,''))) = TRIM(LOWER(?)))`;
  // last_pedido = data do pedido mais recente da loja (canal loja_b2b) daquele CNPJ.
  // Os pedidos guardam o CNPJ só com dígitos; o cadastro guarda formatado — normaliza os dois.
  const consulta = env.DB.prepare(
    `SELECT c.id, c.nome, c.fantasia, c.cnpj, c.cidade, c.uf, c.loja_regiao, COALESCE(c.codigo_erp,'') AS codigo_erp,
            COALESCE(c.razao_social,'') AS razao_social, COALESCE(NULLIF(c.ultima_compra,''), c.ultimo_faturamento, '') AS compra_antiga,
            COALESCE(c.rep_codigo,'') AS rep_codigo, COALESCE(c.representante,'') AS representante,
            COALESCE(c.loja_status,'') AS loja_status, COALESCE(c.bloqueado,0) AS bloqueado,
            CASE WHEN COALESCE(c.senha_hash,'') <> '' THEN 1 ELSE 0 END AS tem_senha,
            COALESCE(NULLIF(TRIM(c.whatsapp),''), NULLIF(TRIM(c.telefone),''), '') AS whatsapp,
            (SELECT MAX(COALESCE(p.created_at, p.data_pedido)) FROM pedidos p
               WHERE p.canal='loja_b2b'
                 AND REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(p.cliente_cnpj,''),'.',''),'/',''),'-',''),' ','')
                   = REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(c.cnpj,''),'.',''),'/',''),'-',''),' ','')
            ) AS ultimo_pedido
       FROM clientes c
      WHERE ${filtro}
      ORDER BY c.nome`
  );
  const historico = await historicoDosClientes(env);
  const { results } = await (veTodos ? consulta : consulta.bind(codigo, codigo, repNome)).all<{ razao_social: string; compra_antiga: string; whatsapp: string; tem_senha: number; id: string; nome: string | null; fantasia: string | null; cnpj: string | null; cidade: string | null; uf: string | null; loja_regiao: string | null; codigo_erp: string; rep_codigo: string; representante: string; loja_status: string; bloqueado: number; ultimo_pedido: string | null }>();
  return results.map((r) => ({
    id: r.id, nome: r.nome, fantasia: r.fantasia, cnpj: r.cnpj, cidade: r.cidade, uf: r.uf,
    regiao: regiaoDoCliente(r.loja_regiao, r.uf),
    liberado: clienteLiberado(r.codigo_erp, r.loja_status, r.rep_codigo, r.representante),
    status: (r.codigo_erp || r.rep_codigo || r.representante) ? "aprovado" : (r.loja_status || ""),
    bloqueado: Number(r.bloqueado) === 1,
    tem_senha: Number(r.tem_senha) === 1,
    whatsapp: String(r.whatsapp || "").replace(/\D+/g, ""),
    ultimo_pedido: r.ultimo_pedido || null,
    codigo_erp: String(r.codigo_erp || "").trim(),
    razao_social: r.razao_social || "",
    // histórico FATURADO do Syntech e classificação comercial (não muda situação cadastral nem permissões)
    historico: historico.resumo(r.codigo_erp, r.cnpj, r.compra_antiga),
  }));
}

// Cores usadas no pedido → {hex, foto bytes} pro PDF (mesma fonte do PDF de produção).
async function coresLojaPdf(env: Env, nomes: string[]): Promise<Record<string, { hex?: string; foto?: Uint8Array }>> {
  const usados = new Set(nomes.map((n) => (n || "").trim().toUpperCase()).filter(Boolean));
  if (!usados.size) return {};
  const m: Record<string, { hex?: string; foto?: Uint8Array }> = {};
  try {
    const { results } = await env.DB.prepare("SELECT nome, hex, foto_key FROM cores").all<{ nome: string; hex: string | null; foto_key: string | null }>();
    for (const r of results || []) {
      const key = (r.nome || "").trim().toUpperCase();
      if (!usados.has(key)) continue;
      const e: { hex?: string; foto?: Uint8Array } = {};
      if (r.hex) e.hex = r.hex;
      if (r.foto_key && env.BUCKET) { try { const o = await env.BUCKET.get(r.foto_key); if (o) e.foto = new Uint8Array(await o.arrayBuffer()); } catch { /* sem foto */ } }
      if (e.hex || e.foto) m[key] = e;
    }
  } catch { /* sem tabela de cores: segue sem fotos */ }
  return m;
}

// Senha da loja (PBKDF2): hashSenha/conferirSenha agora vêm de ../senha-hash (compartilhado
// com a equipe). Reexporta hashSenha porque outras rotas (clientes) importam daqui.
export { hashSenha };

// ── SESSÃO DA LOJA (cliente/representante) — identidade pelo SERVIDOR, não pela URL ──────────────
// O login cria um "crachá" (token) na tabela loja_sessoes e manda num cookie HttpOnly. As rotas de
// dados leem a identidade DESTA sessão (quem é o cliente/representante), ignorando qualquer CNPJ/rep
// que venha na URL. Assim ninguém vê pedido de outro CNPJ só trocando o parâmetro.
const COOKIE_LOJA = "bt_loja";
export const setCookieLoja = (t: string, manter = true) => `${COOKIE_LOJA}=${encodeURIComponent(t)}; Path=/;${manter ? " Max-Age=2592000;" : ""} HttpOnly; Secure; SameSite=Lax`;
const apagarCookieLoja = () => `${COOKIE_LOJA}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
// Área do representante: cookie PRÓPRIO. Cliente e representante são logins separados; um nunca derruba o outro no mesmo navegador.
const COOKIE_REP = "bt_loja_rep";
const setCookieRep = (t: string) => `${COOKIE_REP}=${encodeURIComponent(t)}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`;
const apagarCookieRep = () => `${COOKIE_REP}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
const naAreaRep = (c: { req: { header: (n: string) => string | undefined } }) => c.req.header("x-loja-area") === "rep";

// A EQUIPE (Catálogo Interno) e o REPRESENTANTE são logins SEPARADOS: a equipe usa cookie próprio (só na página dela) e o
// cabeçalho X-Loja-Interno; nunca escreve no crachá da área do representante, e a área do representante não aceita o da equipe.
const COOKIE_INTERNO = "bt_loja_int";
export const setCookieInterno = (t: string) => `${COOKIE_INTERNO}=${encodeURIComponent(t)}; Path=/catalogo-interno; Max-Age=43200; HttpOnly; Secure; SameSite=Lax`;
const apagarCookieInterno = () => `${COOKIE_INTERNO}=; Path=/catalogo-interno; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;

export async function criarSessaoLoja(env: Env, tipo: "cliente" | "rep", ref: string, nome: string | null, op: { manter?: boolean; via?: "codigo" } = {}): Promise<string> {
  const token = crypto.randomUUID() + crypto.randomUUID().replace(/-/g, "");
  await env.DB.prepare("INSERT INTO loja_sessoes (token, tipo, ref, nome, via, expira_em) VALUES (?, ?, ?, ?, ?, datetime('now', ?))").bind(token, tipo, ref, nome || null, op.via || null, op.manter === false ? "+12 hours" : "+30 days").run();
  env.DB.prepare("DELETE FROM loja_sessoes WHERE expira_em < datetime('now')").run().catch(() => {}); // faxina das expiradas
  return token;
}
// O "crachá" da sessão vem do COOKIE (navegador normal) OU do cabeçalho X-Loja-Sessao
// (quando o app embute a loja numa janela que NÃO guarda cookie — "Visualização"). O header é
// o mesmo token; a loja o guarda no aparelho ao entrar e o manda em cada chamada /api/loja/*.
function tokenSessao(c: { req: { header: (n: string) => string | undefined } }): string {
  const simulado = c.req.header("x-loja-sim"); // simulador: só o login dele, nunca o cookie do aparelho
  if (simulado !== undefined) return simulado.trim() === "-" ? "" : simulado.trim();
  const equipe = String(c.req.header("x-loja-interno") || "").trim();
  if (equipe) return equipe;
  return lerCookie(c.req.header("cookie"), naAreaRep(c) ? COOKIE_REP : COOKIE_LOJA) || String(c.req.header("x-loja-sessao") || "").trim();
}
type SessaoLoja = { tipo: "cliente" | "rep"; ref: string; nome: string | null; via?: string | null };
async function sessaoLoja(c: { req: { header: (n: string) => string | undefined }; env: Env }): Promise<SessaoLoja | null> {
  const tok = tokenSessao(c);
  if (!tok) return null;
  const r = await c.env.DB.prepare("SELECT s.tipo, s.ref, s.nome, s.via, COALESCE(r.interno,0) AS interno, " +
    "CASE WHEN s.tipo='cliente' AND EXISTS(SELECT 1 FROM clientes b WHERE COALESCE(b.bloqueado,0)=1 AND LTRIM(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(b.cnpj,''),'.',''),'/',''),'-',''),' ',''),'0') = LTRIM(s.ref,'0')) THEN 1 ELSE 0 END AS bloqueado " +
    "FROM loja_sessoes s LEFT JOIN representantes r ON s.tipo='rep' AND r.id=s.ref WHERE s.token = ? AND s.expira_em > datetime('now')")
    .bind(tok).first<{ tipo: string; ref: string; nome: string | null; via: string | null; interno: number; bloqueado: number }>().catch(() => null);
  if (!r || (r.tipo !== "cliente" && r.tipo !== "rep")) return null;
  // sessão da equipe só vale vinda da página do Catálogo Interno (nunca pela área do representante)
  if (Number(r.interno) === 1 && !String(c.req.header("x-loja-interno") || "").trim()) return null;
  // cliente bloqueado pela empresa (por qualquer tela): a sessão aberta é encerrada na hora
  if (Number(r.bloqueado) === 1) { await c.env.DB.prepare("DELETE FROM loja_sessoes WHERE token=?").bind(tok).run().catch(() => {}); return null; }
  return { tipo: r.tipo as "cliente" | "rep", ref: r.ref, nome: r.nome, via: r.via };
}
// CATÁLOGO INTERNO: a sessão é do vendedor interno fixo (Equipe Big Tricot, representantes.interno=1)?
async function sessaoEhInterna(env: Env, sess: SessaoLoja | null): Promise<boolean> {
  if (!sess || sess.tipo !== "rep") return false;
  // vendedor interno fixo OU representante autorizado a ver exclusivos (ve_exclusivos) enxergam o catálogo completo
  const r = await env.DB.prepare("SELECT (COALESCE(interno,0)=1 OR COALESCE(ve_exclusivos,0)=1) AS i FROM representantes WHERE id=?").bind(sess.ref).first<{ i: number }>().catch(() => null);
  return Number(r?.i) === 1;
}
// Qual visão do catálogo esta sessão tem (regra em src/autorizacao.ts).
async function visaoDaSessao(env: Env, sess: SessaoLoja | null): Promise<Visao> {
  if (!sess || sess.tipo !== "rep") return "publico";
  const r = await env.DB.prepare("SELECT COALESCE(interno,0) AS i, COALESCE(ve_exclusivos,0) AS v FROM representantes WHERE id=?").bind(sess.ref).first<{ i: number; v: number }>().catch(() => null);
  if (Number(r?.i) === 1) return sess.via === "equipe_comum" && (await regraNovaLigada(env)) ? "equipe_comum" : "equipe";
  return Number(r?.v) === 1 ? "rep_autorizado" : "publico";
}
// Visão + pessoa logada: liberações especiais e produtos exclusivos valem por pessoa.
async function pessoaDaSessao(env: Env, sess: SessaoLoja | null): Promise<Pessoa> {
  const visao = await visaoDaSessao(env, sess);
  if (!sess) return { visao };
  if (sess.tipo === "rep") return visao === "equipe" || visao === "equipe_comum" ? { visao } : { visao, repId: sess.ref };
  const cli = await env.DB.prepare("SELECT id FROM clientes WHERE REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-',''),' ','') = ? LIMIT 1").bind(sess.ref).first<{ id: string }>().catch(() => null);
  return { visao, clienteId: cli?.id };
}
// FORA DE LINHA: sem autorização de produção especial só se vende o que está em estoque (vale mesmo com as reservas
// desligadas). Devolve o que falta e os códigos que ficam marcados no pedido para nunca virar produção.
async function conferirForaDeLinha(env: Env, quem: Pessoa, clienteId: string, itens: { ref: string; cor: string; tam: string; qtd: number }[], excluirPedido: string) {
  const so = await refsSoEstoque(env, quem, clienteId);
  for (const i of itens) if (/^PE\d/i.test(i.ref.trim())) so.add(i.ref.trim().toLowerCase()); // PE nunca é produzido: sempre conferido
  const marcar = itens.map((i) => i.ref.trim().toLowerCase()).filter((r) => so.has(r));
  return { marcar, faltas: marcar.length ? await faltasForaDeLinha(env, itens, so, excluirPedido) : [] };
}
const MSG_SEM_ESTOQUE_FL = "Há produto de pronta entrega ou fora de linha sem estoque suficiente. Reduza a quantidade ou remova o item.";
// Garante o vendedor interno (ve_todos=1, interno=1) e devolve o id.
async function garantirRepInterno(env: Env): Promise<{ id: string; nome: string }> {
  const ex = await env.DB.prepare("SELECT id, nome FROM representantes WHERE COALESCE(interno,0)=1 LIMIT 1").first<{ id: string; nome: string }>().catch(() => null);
  if (ex) return ex;
  const id = crypto.randomUUID(), nome = "Equipe Big Tricot";
  await env.DB.prepare("INSERT INTO representantes (id, nome, ativo, ve_todos, interno, observacao) VALUES (?, ?, 1, 1, 1, 'Vendedor interno do Catálogo Interno (equipe). A comissão vai para o representante de cada cliente.') ON CONFLICT(nome) DO UPDATE SET ve_todos=1, interno=1, ativo=1")
    .bind(id, nome).run();
  const r = await env.DB.prepare("SELECT id, nome FROM representantes WHERE COALESCE(interno,0)=1 LIMIT 1").first<{ id: string; nome: string }>();
  return r || { id, nome };
}
// Portal do representante: os produtos que o catálogo externo esconde (exclusivos etc.), SÓ para o representante com ve_exclusivos=1.
// O portal junta isso à lista na hora (sem preço/estoque; preço vem de /precos, que também respeita a permissão).
loja.get("/catalogo-exclusivos", async (c) => {
  const sess = await sessaoLoja(c);
  if (!sess) return c.json({ ok: false });
  try {
    const pessoa = await pessoaDaSessao(c.env, sess);
    const libs = liberacoesDe(await liberacoesValidas(c.env), pessoa);
    // dono de exclusivo (regra nova) também recebe o próprio produto por aqui
    const dono = pessoa.clienteId && (await regraNovaLigada(c.env)) ? await c.env.DB.prepare("SELECT 1 AS x FROM catalogo_restricao_cliente WHERE cliente_id=? LIMIT 1").bind(pessoa.clienteId).first() : null;
    const interna = sess.tipo === "rep" && (await sessaoEhInterna(c.env, sess));
    if (!interna && !libs.length && !dono) return c.json({ ok: false });
    const dados = await dadosExclusivosLoja(c.env, pessoa, sess.tipo === "rep" ? "representante" : "cliente");
    // liberação "só ver": a loja mostra sem botão de comprar (o servidor também recusa no fechamento)
    const agr = await carregarAgrupa(c.env);
    const comprar = libs.filter((l) => l.modo === "comprar");
    const so_ver = (dados.produtos as { grupos?: { linhas?: { cod?: string }[] }[] }[]).flatMap((p) => (p.grupos || []).flatMap((g) => (g.linhas || []).map((l) => String(l.cod)))).filter((cod) => cobre(libs, agr, cod) && !cobre(comprar, agr, cod));
    return c.json({ ok: true, ...dados, so_ver });
  } catch { return c.json({ ok: false }); }
});

// A equipe (usuário do sistema com permissão de criar pedido) pede para abrir o CATÁLOGO INTERNO: devolve um link de
// uso único (vale 3 min) que abre o portal já logado como vendedor interno. Nenhum segredo longo na URL.
loja.post("/interno-lancar", async (c) => {
  const g = await exigirFuncao(c, "pedido.criar"); if ("erro" in g) return g.erro;
  const rep = await garantirRepInterno(c.env);
  const token = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
  await c.env.DB.prepare("INSERT INTO loja_sessoes (token, tipo, ref, nome, expira_em) VALUES (?, 'lancamento', ?, ?, datetime('now','+3 minutes'))")
    .bind(token, rep.id, String((g.u as { nome?: string; usuario?: string }).nome || (g.u as { usuario?: string }).usuario || "")).run();
  // sem "acesso integral" marcado, a sessão da equipe vê o catálogo comum (só vale com a regra nova ligada)
  if (!(await temFuncaoPessoal(c.env, (g.u as { id: string }).id, "catalogo.acesso_integral"))) await c.env.DB.prepare("UPDATE loja_sessoes SET via='equipe_comum' WHERE token=?").bind(token).run();
  return c.json({ ok: true, url: new URL(c.req.url).origin + "/catalogo-interno?t=" + token });
});
// SIMULADOR (só administrador): link de uso único (3 min) para abrir o catálogo/área do representante numa tela simulada.
async function soAdmin(c: import("hono").Context<{ Bindings: Env }>) { const u = await usuarioLogado(c.env, c); return u && u.admin ? u : null; }
loja.post("/simulador-lancar", async (c) => {
  if (!(await soAdmin(c))) return c.json({ error: "so_admin", msg: "Só o administrador usa o simulador." }, 403);
  const b = await c.req.json<{ como?: string; id?: string }>().catch(() => ({} as { como?: string; id?: string }));
  const como = b.como === "rep" || b.como === "cliente" ? b.como : "visitante";
  const id = String(b.id || "").trim();
  if (como === "rep" && !(await c.env.DB.prepare("SELECT 1 AS x FROM representantes WHERE id=? AND COALESCE(ativo,1)=1 AND COALESCE(interno,0)=0").bind(id).first())) return c.json({ error: "rep", msg: "Escolha um representante ativo." }, 400);
  if (como === "cliente" && !(await c.env.DB.prepare("SELECT 1 AS x FROM clientes WHERE id=? AND LENGTH(REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-','')) >= 11").bind(id).first())) return c.json({ error: "cliente", msg: "Esse cliente está sem CNPJ no cadastro." }, 400);
  const token = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
  await c.env.DB.prepare("INSERT INTO loja_sessoes (token, tipo, ref, nome, expira_em) VALUES (?, 'sim', ?, NULL, datetime('now','+3 minutes'))").bind(token, como + ":" + id).run();
  return c.json({ ok: true, url: "/simulador-loja?t=" + token });
});
loja.post("/simulador-limpar", async (c) => {
  if (!(await soAdmin(c))) return c.json({ error: "so_admin" }, 403);
  const alvo = "SELECT id FROM pedidos WHERE canal='loja_b2b' AND COALESCE(idem,'') LIKE 'sim:%'";
  const n = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM (" + alvo + ")").first<{ n: number }>();
  await c.env.DB.batch(["erp_reserva WHERE pedido_id", "pedido_itens WHERE pedido_id", "loja_pedido_devolucao WHERE pedido_id", "pedidos WHERE id"].map((x) => c.env.DB.prepare("DELETE FROM " + x + " IN (" + alvo + ")")));
  return c.json({ ok: true, apagados: Number(n?.n || 0) });
});
// Troca o link do simulador pela sessão (12 h). Usado por GET /simulador-loja em index.ts.
export async function abrirSimulador(env: Env, lancamento: string): Promise<{ tipo: "rep" | "cliente" | "visitante"; guardar: Record<string, string> } | null> {
  const t = String(lancamento || "").trim();
  if (!/^[a-f0-9]{40,80}$/.test(t)) return null;
  const r = await env.DB.prepare("SELECT ref FROM loja_sessoes WHERE token=? AND tipo='sim' AND expira_em > datetime('now')").bind(t).first<{ ref: string }>().catch(() => null);
  await env.DB.prepare("DELETE FROM loja_sessoes WHERE token=?").bind(t).run().catch(() => {});
  if (!r) return null;
  const [como, id] = r.ref.split(":");
  const doze = (tok: string) => env.DB.prepare("UPDATE loja_sessoes SET expira_em = datetime('now','+12 hours') WHERE token=?").bind(tok).run().catch(() => {});
  if (como === "rep") {
    const rep = await env.DB.prepare("SELECT id, nome FROM representantes WHERE id=? AND COALESCE(ativo,1)=1 AND COALESCE(interno,0)=0").bind(id).first<{ id: string; nome: string }>();
    if (!rep) return null;
    const tok = await criarSessaoLoja(env, "rep", rep.id, rep.nome); await doze(tok);
    return { tipo: "rep", guardar: { bt_loja_tok: tok, bt_rep: JSON.stringify({ id: rep.id, nome: rep.nome, email: "", trocar_senha: false }) } };
  }
  if (como === "cliente") {
    const cl = await env.DB.prepare("SELECT nome, cnpj, uf, loja_regiao FROM clientes WHERE id=?").bind(id).first<{ nome: string | null; cnpj: string | null; uf: string | null; loja_regiao: string | null }>();
    if (!cl) return null;
    const cnpj = soDigitos(cl.cnpj); const tok = await criarSessaoLoja(env, "cliente", cnpj, cl.nome || ""); await doze(tok);
    return { tipo: "cliente", guardar: { bt_loja_tok: tok, bt_cnpj: cnpj, bt_cli: JSON.stringify({ nome: cl.nome || "", regiao: regiaoDoCliente(cl.loja_regiao, cl.uf), liberado: true }) } };
  }
  return { tipo: "visitante", guardar: {} };
}

// Troca o link de uso único pela sessão do vendedor interno (usado por GET /catalogo-interno em index.ts).
export async function abrirSessaoInterna(env: Env, lancamento: string): Promise<{ token: string; rep: { id: string; nome: string }; quem: string; via?: string | null } | null> {
  const t = String(lancamento || "").trim();
  if (!/^[a-f0-9]{40,80}$/.test(t)) return null;
  const r = await env.DB.prepare("SELECT ref, nome, via FROM loja_sessoes WHERE token=? AND tipo='lancamento' AND expira_em > datetime('now')").bind(t).first<{ ref: string; nome: string | null; via: string | null }>().catch(() => null);
  await env.DB.prepare("DELETE FROM loja_sessoes WHERE token=?").bind(t).run().catch(() => {}); // uso único
  if (!r) return null;
  const rep = await env.DB.prepare("SELECT id, nome FROM representantes WHERE id=? AND COALESCE(interno,0)=1 AND COALESCE(ativo,1)=1").bind(r.ref).first<{ id: string; nome: string }>().catch(() => null);
  if (!rep) return null;
  const token = await criarSessaoLoja(env, "rep", rep.id, rep.nome);
  // sessão da equipe vale só 12 horas (a do representante normal vale 30 dias)
  await env.DB.prepare("UPDATE loja_sessoes SET expira_em = datetime('now','+12 hours'), via = ? WHERE token=?").bind(r.via, token).run().catch(() => {});
  return { token, rep, quem: String(r.nome || ""), via: r.via };
}

// Catálogo Interno: se a página for RECARREGADA (F5, o app reabre, o portal se recarrega) o link de uso único já foi gasto;
// nesse caso vale a sessão do vendedor interno que ainda está ativa (cookie, 12 h) — sem pedir link novo.
export async function sessaoInternaAtual(c: { req: { header: (n: string) => string | undefined }; env: Env }): Promise<{ token: string; rep: { id: string; nome: string }; quem: string; via?: string | null } | null> {
  const token = lerCookie(c.req.header("cookie"), COOKIE_INTERNO);
  if (!token) return null;
  const rep = await c.env.DB.prepare("SELECT r.id, r.nome, s.via AS via FROM loja_sessoes s JOIN representantes r ON r.id=s.ref WHERE s.token=? AND s.tipo='rep' AND s.expira_em > datetime('now') AND COALESCE(r.interno,0)=1 AND COALESCE(r.ativo,1)=1")
    .bind(token).first<{ id: string; nome: string; via: string | null }>().catch(() => null);
  return rep ? { token, rep: { id: rep.id, nome: rep.nome }, quem: "", via: rep.via } : null;
}

async function apagarSessaoLoja(env: Env, c: { req: { header: (n: string) => string | undefined } }): Promise<void> {
  const tok = tokenSessao(c);
  if (!tok) return;
  // sair de uma área nunca apaga o login da outra (equipe e simulador têm o próprio crachá)
  const proprio = c.req.header("x-loja-interno") || c.req.header("x-loja-sim") !== undefined;
  const so = proprio ? "" : naAreaRep(c) ? " AND tipo='rep'" : " AND tipo<>'rep'";
  await env.DB.prepare("DELETE FROM loja_sessoes WHERE token = ?" + so).bind(tok).run().catch(() => {});
}

// ── Limite de tentativas de login (loja/rep): 5 erros seguidos → 15 min de bloqueio ──────────
const LOGIN_MAX_ERROS = 5, LOGIN_BLOQUEIO_MIN = 15;
// Minutos restantes de bloqueio (>0 = bloqueado), senão 0.
export async function loginBloqueado(env: Env, chave: string): Promise<number> {
  const r = await env.DB.prepare(
    "SELECT CAST((julianday(bloqueado_ate) - julianday('now')) * 1440 AS INTEGER) + 1 AS faltam FROM login_tentativas WHERE chave=? AND bloqueado_ate > datetime('now')"
  ).bind(chave).first<{ faltam: number }>().catch(() => null);
  return r && r.faltam > 0 ? r.faltam : 0;
}
export async function loginRegistrarFalha(env: Env, chave: string): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO login_tentativas (chave, erros, atualizado_em) VALUES (?, 1, datetime('now')) " +
    "ON CONFLICT(chave) DO UPDATE SET erros = erros + 1, atualizado_em = datetime('now')"
  ).bind(chave).run().catch(() => {});
  const r = await env.DB.prepare("SELECT erros FROM login_tentativas WHERE chave=?").bind(chave).first<{ erros: number }>().catch(() => null);
  if (r && r.erros >= LOGIN_MAX_ERROS) {
    await env.DB.prepare("UPDATE login_tentativas SET bloqueado_ate = datetime('now', '+' || ? || ' minutes'), erros = 0 WHERE chave=?")
      .bind(LOGIN_BLOQUEIO_MIN, chave).run().catch(() => {});
  }
}
export async function loginLimpar(env: Env, chave: string): Promise<void> {
  await env.DB.prepare("DELETE FROM login_tentativas WHERE chave=?").bind(chave).run().catch(() => {});
}
// O representante (id da sessão) pode montar pedido para ESTE cliente? (mesma regra da carteira:
// ve_todos vê todos; senão bate rep_codigo, ou representante pelo nome quando não tem rep_codigo.)
async function repVeCliente(env: Env, repId: string, cliRepCodigo: string, cliRepresentante: string): Promise<boolean> {
  const rep = await env.DB.prepare("SELECT COALESCE(nome,'') AS nome, COALESCE(codigo_erp,'') AS codigo_erp, COALESCE(ve_todos,0) AS ve_todos FROM representantes WHERE id=? LIMIT 1")
    .bind(repId).first<{ nome: string; codigo_erp: string; ve_todos: number }>().catch(() => null);
  if (!rep) return false;
  if (Number(rep.ve_todos) === 1) return true;
  const cod = String(rep.codigo_erp || "").trim();
  if (cod && String(cliRepCodigo || "").trim() === cod) return true;
  if (!String(cliRepCodigo || "").trim() && String(cliRepresentante || "").trim().toLowerCase() === String(rep.nome || "").trim().toLowerCase()) return true;
  return false;
}

type ItemLoja = {
  cod?: string; medida?: string; corNome?: string; corId?: string;
  qtd?: number | string; preco?: number | string; regiao?: string; nome?: string; grupo?: string;
};
type CorErp = { numero?: number; nome?: string };
type TamErp = { medida?: string; tamanho?: string };

// ENTRADA NA LOJA — CNPJ + SENHA. Devolve nome, região de preço e se está LIBERADO
// (pode ver preços/comprar). Cliente sem senha ainda é guiado a criar pelo link.
loja.post("/entrar", async (c) => {
  let body: { cnpj?: string; senha?: string; manter?: boolean; aparelho?: string } = {};
  try { body = await c.req.json(); } catch { return c.json({ erro: "json_invalido" }, 400); }
  const cnpjDig = soDigitos(body.cnpj);
  const manter = body.manter !== false;
  const origem = await origemDe(c, body.aparelho);
  const senha = String(body.senha || "");
  if (cnpjDig.length < 11) return c.json({ erro: "cnpj_invalido", msg: "Informe um CNPJ (ou CPF) válido." }, 400);
  const chaveLogin = "cli:" + semZeros(cnpjDig);
  const faltamBloq = await loginBloqueado(c.env, chaveLogin);
  if (faltamBloq > 0) return c.json({ erro: "muitas_tentativas", msg: `Muitas tentativas de entrada. Tente de novo em ${faltamBloq} min.` }, 429);

  const cli = await c.env.DB.prepare(
    "SELECT id, nome, cnpj, uf, loja_regiao, COALESCE(bloqueado,0) AS bloqueado, senha_hash, COALESCE(senha_temporaria,0) AS senha_temporaria, " +
    "COALESCE(rep_codigo,'') AS rep_codigo, COALESCE(loja_status,'') AS loja_status, COALESCE(codigo_erp,'') AS codigo_erp FROM clientes " +
    "WHERE LTRIM(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-',''),' ',''),'0') = ? AND COALESCE(cnpj,'') <> '' LIMIT 1"
  ).bind(semZeros(cnpjDig)).first<{ id: string; senha_temporaria: number; nome: string | null; cnpj: string | null; uf: string | null; loja_regiao: string | null; bloqueado: number; senha_hash: string | null; rep_codigo: string; loja_status: string; codigo_erp: string }>();

  // SEGURANÇA (item 8): mesma resposta genérica para "CNPJ não existe" e "senha errada" — não
  // revela se o CNPJ está cadastrado (evita descobrir clientes por tentativa). Mantém o convite a
  // cadastrar na própria mensagem, pra quem é novo. "bloqueado" segue com aviso próprio (de propósito).
  const credInvalidas = () => c.json({ erro: "credenciais_invalidas", msg: "CNPJ ou senha incorretos. Se é sua primeira vez, cadastre sua loja abaixo 👇" }, 401);
  const senhaErrada = async () => { await loginRegistrarFalha(c.env, chaveLogin); await registrar(c.env, "senha_erro", { cnpj: chaveDoc(cnpjDig), ...origem }); return credInvalidas(); };
  if (!cli) return senhaErrada();

  // Aceita a SENHA PADRÃO da loja (uma só pra todos — config 'loja_senha_padrao') OU a senha
  // individual do cliente (quem já criou a sua continua funcionando). Com a padrão, o cliente
  // entra só com CNPJ + senha padrão, sem precisar do link/criar senha. Padrão vazia = desligada.
  // Senha em branco NUNCA passa (não casa com a padrão nem com o hash) → cai na genérica.
  const senhaPadrao = ((await c.env.DB.prepare("SELECT valor FROM config WHERE chave='loja_senha_padrao' LIMIT 1").first<{ valor: string | null }>().catch(() => null))?.valor || "").trim();
  const okPadrao = senha.length > 0 && senhaPadrao.length > 0 && senha === senhaPadrao;
  const okIndividual = senha.length > 0 && !!cli.senha_hash && (await conferirSenha(senha, cli.senha_hash));
  if (!okPadrao && !okIndividual) return senhaErrada();
  await loginLimpar(c.env, chaveLogin); // acertou → zera o contador de tentativas
  // o aviso de bloqueio só aparece para quem sabe a senha (não revela se o CNPJ é cliente)
  if (Number(cli.bloqueado) === 1) return c.json({ erro: "cliente_bloqueado", msg: "Seu cadastro está bloqueado no momento. Fale com a Big Tricot." }, 403);
  await registrar(c.env, "senha_ok", { cnpj: chaveDoc(cnpjDig), clienteId: cli.id, ...origem });

  // Cria a SESSÃO do cliente (crachá no servidor) e manda num cookie HttpOnly.
  const tokenSess = await criarSessaoLoja(c.env, "cliente", soDigitos(cli.cnpj) || cnpjDig, cli.nome || null, { manter });
  c.header("Set-Cookie", setCookieLoja(tokenSess, manter), { append: true });
  return c.json({
    ok: true, sessao: tokenSess, nome: cli.nome || "", trocar_senha: okIndividual && !okPadrao && Number(cli.senha_temporaria) === 1, cnpj: soDigitos(cli.cnpj) || cnpjDig, regiao: regiaoDoCliente(cli.loja_regiao, cli.uf),
    liberado: clienteLiberado(cli.codigo_erp, cli.loja_status, cli.rep_codigo),
    status: (cli.codigo_erp || cli.rep_codigo) ? "aprovado" : (cli.loja_status || ""),
  });
});

// SESSÃO — ao recarregar a loja, confirma rapidinho (sem senha) o estado do cliente já logado:
// nome, região e se está liberado (o gestor pode ter aprovado nesse meio tempo).
loja.get("/sessao", async (c) => {
  // Identidade pela SESSÃO (cookie), não pela URL. Sem sessão de cliente válida → não logado.
  const s = await sessaoLoja(c);
  if (!s || s.tipo !== "cliente") return c.json({ ok: false });
  const cnpjDig = s.ref;
  if (cnpjDig.length < 11) return c.json({ ok: false });
  const cli = await c.env.DB.prepare(
    "SELECT nome, uf, loja_regiao, COALESCE(bloqueado,0) AS bloqueado, senha_hash, COALESCE(senha_temporaria,0) AS senha_temporaria, " +
    "COALESCE(rep_codigo,'') AS rep_codigo, COALESCE(loja_status,'') AS loja_status, COALESCE(codigo_erp,'') AS codigo_erp FROM clientes " +
    "WHERE REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-',''),' ','') = ? LIMIT 1"
  ).bind(cnpjDig).first<{ senha_temporaria: number; nome: string | null; uf: string | null; loja_regiao: string | null; bloqueado: number; senha_hash: string | null; rep_codigo: string; loja_status: string; codigo_erp: string }>();
  // Não exige mais senha_hash: com a senha padrão, o cliente pode nem ter senha individual.
  if (!cli || Number(cli.bloqueado) === 1) return c.json({ ok: false });
  return c.json({
    ok: true, nome: cli.nome || "", cnpj: cnpjDig, trocar_senha: Number(cli.senha_temporaria) === 1 && s.via !== "codigo", regiao: regiaoDoCliente(cli.loja_regiao, cli.uf),
    liberado: clienteLiberado(cli.codigo_erp, cli.loja_status, cli.rep_codigo),
    status: (cli.codigo_erp || cli.rep_codigo) ? "aprovado" : (cli.loja_status || ""),
  });
});

// ── ENTRADA POR CÓDIGO NO WHATSAPP ───────────────────────────────────────────
const respostaCliente = (cli: { nome: string | null; cnpj: string | null; uf: string | null; loja_regiao: string | null; codigo_erp: string; loja_status: string; rep_codigo: string; representante: string }, sessao: string) => ({
  ok: true, sessao, nome: cli.nome || "", cnpj: soDigitos(cli.cnpj), regiao: regiaoDoCliente(cli.loja_regiao, cli.uf),
  liberado: clienteLiberado(cli.codigo_erp, cli.loja_status, cli.rep_codigo, cli.representante),
  status: (cli.codigo_erp || cli.rep_codigo) ? "aprovado" : (cli.loja_status || ""),
});
// A loja pergunta se mostra o botão (ligado nas configurações e Z-API conectada).
loja.get("/acesso-wpp", async (c) => {
  const s = await situacaoCanalRapida(c.env);
  c.header("Cache-Control", "no-store");
  return c.json({ ligado: s.ligado, disponivel: s.disponivel });
});
// Com o CNPJ digitado: durante o teste, o botão só aparece para o cadastro em teste (CNPJ no corpo, fora do endereço).
loja.post("/acesso-wpp", async (c) => {
  const b = await c.req.json<{ cnpj?: string }>().catch(() => ({} as { cnpj?: string }));
  const s = await situacaoCanalRapida(c.env, soDigitos(b.cnpj).length >= 11 ? chaveDoc(b.cnpj) : "");
  c.header("Cache-Control", "no-store");
  return c.json({ ligado: s.ligado, disponivel: s.disponivel });
});
loja.post("/codigo-pedir", async (c) => {
  const b = await c.req.json<{ cnpj?: string; motivo?: string; aparelho?: string }>().catch(() => ({} as { cnpj?: string; motivo?: string; aparelho?: string }));
  if (soDigitos(b.cnpj).length < 11 || soDigitos(b.cnpj).length > 14) return c.json({ erro: "cnpj_invalido", msg: "Digite o CNPJ (ou CPF) da sua loja." }, 400);
  const r = await pedirCodigo(c.env, (p) => c.executionCtx.waitUntil(p), chaveDoc(b.cnpj), b.motivo === "senha" ? "senha" : "entrar", await origemDe(c, b.aparelho));
  return c.json(r.corpo, r.status);
});
loja.post("/codigo-validar", async (c) => {
  const b = await c.req.json<{ cnpj?: string; codigo?: string; motivo?: string; aparelho?: string; manter?: boolean }>().catch(() => ({} as { cnpj?: string; codigo?: string; motivo?: string; aparelho?: string; manter?: boolean }));
  if (soDigitos(b.cnpj).length < 11) return c.json({ erro: "cnpj_invalido", msg: "Digite o CNPJ (ou CPF) da sua loja." }, 400);
  const motivo = b.motivo === "senha" ? "senha" : "entrar";
  const r = await validarCodigo(c.env, chaveDoc(b.cnpj), soDigitos(b.codigo), motivo, await origemDe(c, b.aparelho));
  if (!r.ok) return c.json(r.corpo, r.status);
  await loginLimpar(c.env, "cli:" + chaveDoc(b.cnpj));
  if (motivo === "senha") return c.json({ ok: true, criar_senha: await criarTicketSenha(c.env, r.codigoId) });
  const manter = b.manter !== false;
  const tok = await criarSessaoLoja(c.env, "cliente", soDigitos(r.cli.cnpj), r.cli.nome || null, { manter, via: "codigo" });
  c.header("Set-Cookie", setCookieLoja(tok, manter), { append: true });
  return c.json(respostaCliente(r.cli, tok));
});
loja.post("/senha-nova-codigo", async (c) => {
  const b = await c.req.json<{ autorizacao?: string; nova?: string; manter?: boolean; aparelho?: string }>().catch(() => ({} as { autorizacao?: string; nova?: string; manter?: boolean; aparelho?: string }));
  const nova = String(b.nova || "");
  if (nova.length < 8 || nova.length > 100) return c.json({ erro: "senha_curta", msg: "Crie uma senha com pelo menos 8 letras ou números." }, 400);
  const cli = await usarTicketSenha(c.env, String(b.autorizacao || ""));
  if (!cli) return c.json({ erro: "autorizacao_vencida", msg: "O tempo para criar a senha acabou. Peça um novo código." }, 403);
  await c.env.DB.prepare("UPDATE clientes SET senha_hash=?, senha_atualizada_em=datetime('now'), acesso_token=NULL, senha_temporaria=0 WHERE id=?").bind(await hashSenha(nova), cli.id).run();
  // senha nova: quem estava conectado com a antiga precisa entrar de novo
  await c.env.DB.prepare("DELETE FROM loja_sessoes WHERE tipo='cliente' AND LTRIM(ref,'0')=?").bind(chaveDoc(cli.cnpj)).run();
  await registrar(c.env, "senha_trocada", { cnpj: chaveDoc(cli.cnpj), clienteId: cli.id, ...(await origemDe(c, b.aparelho)) });
  const manter = b.manter !== false;
  const tok = await criarSessaoLoja(c.env, "cliente", soDigitos(cli.cnpj), cli.nome || null, { manter, via: "codigo" });
  c.header("Set-Cookie", setCookieLoja(tok, manter), { append: true });
  return c.json(respostaCliente(cli, tok));
});
// O cliente avisou que o código não chegou (entra no relatório de cadastros para conferir).
loja.post("/acesso-ajuda", async (c) => {
  const b = await c.req.json<{ cnpj?: string; aparelho?: string }>().catch(() => ({} as { cnpj?: string; aparelho?: string }));
  const doc = chaveDoc(b.cnpj);
  if (doc.length < 9) return c.json({ ok: true });
  const ja = await c.env.DB.prepare("SELECT 1 AS x FROM loja_acesso_registro WHERE evento='pediu_ajuda' AND cnpj=? AND quando > datetime('now','-1 hour')").bind(doc).first();
  const pediu = await c.env.DB.prepare("SELECT 1 AS x FROM loja_codigos WHERE cnpj=? AND criado_em > datetime('now','-1 hour')").bind(doc).first();
  if (!ja && pediu) {
    const cli = await c.env.DB.prepare("SELECT id FROM clientes WHERE LTRIM(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-',''),' ',''),'0')=? LIMIT 1").bind(doc).first<{ id: string }>();
    await registrar(c.env, "pediu_ajuda", { cnpj: doc, clienteId: cli?.id, ...(await origemDe(c, b.aparelho)) });
  }
  return c.json({ ok: true });
});

// SAIR — encerra a sessão da loja (cliente OU rep): apaga o crachá do banco e o cookie.
loja.post("/sair", async (c) => {
  await apagarSessaoLoja(c.env, c);
  // sair do Catálogo Interno não derruba o login do representante neste aparelho (e vice-versa)
  c.header("Set-Cookie", c.req.header("x-loja-interno") ? apagarCookieInterno() : naAreaRep(c) ? apagarCookieRep() : apagarCookieLoja(), { append: true });
  return c.json({ ok: true });
});

// LINK DE ACESSO — o gestor gera um link com token e envia pro cliente. Ao abrir, o cliente
// confirma quem é (nome + CNPJ mascarado) e cria a senha dele. GET valida o token.
loja.post("/acesso", async (c) => {
  // POST (token no CORPO, não na URL). O front limpa o ?acesso= da barra antes de chamar.
  let b: { token?: string } = {};
  try { b = await c.req.json(); } catch { /* body opcional */ }
  const token = String(b.token || c.req.query("token") || "").trim();
  if (token.length < 10) return c.json({ erro: "token_invalido", msg: "Link inválido." }, 400);
  const cli = await c.env.DB.prepare(
    "SELECT nome, cnpj, senha_hash, acesso_token_em, COALESCE(bloqueado,0) AS bloqueado FROM clientes WHERE acesso_token = ? LIMIT 1"
  ).bind(token).first<{ nome: string | null; cnpj: string | null; senha_hash: string | null; acesso_token_em: string | null; bloqueado: number }>();
  if (!cli) return c.json({ erro: "token_invalido", msg: "Link inválido ou expirado. Peça um novo à Big Tricot." }, 404);
  if (linkVencido(cli.acesso_token_em, await linkValidadeMin(c.env))) return c.json({ erro: "link_expirado", msg: "Esse link venceu. Peça um novo à Big Tricot." }, 403);
  if (Number(cli.bloqueado) === 1) return c.json({ erro: "cliente_bloqueado", msg: "Cadastro bloqueado." }, 403);
  const dig = soDigitos(cli.cnpj);
  const mascara = dig.length >= 6 ? dig.slice(0, 2) + "•••" + dig.slice(-4) : "";
  return c.json({ ok: true, nome: cli.nome || "", cnpj_mascara: mascara, tem_senha: !!cli.senha_hash });
});

// DEFINIR / TROCAR A SENHA. Dois caminhos: (1) pelo token do link (primeiro acesso), ou
// (2) logado: CNPJ + senha_atual. Depois de definir, já devolve a sessão (liberado etc.).
loja.post("/definir-senha", async (c) => {
  let b: { token?: string; cnpj?: string; senha_atual?: string; nova?: string } = {};
  try { b = await c.req.json(); } catch { return c.json({ erro: "json_invalido" }, 400); }
  const nova = String(b.nova || "");
  if (nova.length < 8) return c.json({ erro: "senha_curta", msg: "Crie uma senha com pelo menos 8 caracteres." }, 400);

  let cli: { id: string; nome: string | null; cnpj: string | null; uf: string | null; loja_regiao: string | null; senha_hash: string | null; loja_status: string; codigo_erp: string; rep_codigo: string } | null = null;
  const token = String(b.token || "").trim();
  if (token.length >= 10) {
    cli = await c.env.DB.prepare(
      "SELECT id, nome, cnpj, uf, loja_regiao, senha_hash, acesso_token_em, COALESCE(loja_status,'') AS loja_status, COALESCE(codigo_erp,'') AS codigo_erp, COALESCE(rep_codigo,'') AS rep_codigo, COALESCE(bloqueado,0) AS bloqueado FROM clientes WHERE acesso_token = ? LIMIT 1"
    ).bind(token).first();
    if (!cli) return c.json({ erro: "token_invalido", msg: "Link inválido. Peça um novo à Big Tricot." }, 404);
    if (linkVencido((cli as { acesso_token_em?: string | null }).acesso_token_em, await linkValidadeMin(c.env))) return c.json({ erro: "link_expirado", msg: "Esse link venceu. Peça um novo à Big Tricot." }, 403);
  } else {
    const cnpjDig = soDigitos(b.cnpj);
    if (cnpjDig.length < 11) return c.json({ erro: "cnpj_invalido", msg: "CNPJ inválido." }, 400);
    cli = await c.env.DB.prepare(
      "SELECT id, nome, cnpj, uf, loja_regiao, senha_hash, COALESCE(loja_status,'') AS loja_status, COALESCE(codigo_erp,'') AS codigo_erp, COALESCE(rep_codigo,'') AS rep_codigo FROM clientes " +
      "WHERE REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-',''),' ','') = ? LIMIT 1"
    ).bind(cnpjDig).first();
    if (!cli) return c.json({ erro: "cliente_nao_encontrado", msg: "CNPJ não encontrado." }, 404);
    // Sem link (token): só define/troca a senha quem está LOGADO como ESTE cliente (sessão válida),
    // trocando a própria senha. Sem sessão: quem NÃO tem senha redefine pelo LINK da Big; quem TEM,
    // só sabendo a senha atual. Nunca criar senha só com o CNPJ (senão qualquer um que o saiba entra).
    const sess = await sessaoLoja(c);
    const logadoComoEle = !!sess && sess.tipo === "cliente" && soDigitos(sess.ref) === cnpjDig;
    if (!logadoComoEle) {
      if (!cli.senha_hash) return c.json({ erro: "precisa_link", msg: "Para criar ou redefinir sua senha, use o link que a Big Tricot te envia. Não dá pra criar senha só com o CNPJ." }, 403);
      if (!(await conferirSenha(String(b.senha_atual || ""), cli.senha_hash))) return c.json({ erro: "senha_invalida", msg: "Senha atual incorreta. Para redefinir, peça um novo link à Big Tricot." }, 401);
    }
  }

  if (cli.senha_hash && (await conferirSenha(nova, cli.senha_hash))) return c.json({ erro: "senha_igual", msg: "Escolha uma senha diferente da provisória." }, 400);
  const hash = await hashSenha(nova);
  // Se veio pelo LINK (token = o gestor confirmou que é cliente nosso), já LIBERA junto.
  const viaToken = token.length >= 10;
  const statusFinal = viaToken && String(cli.loja_status) !== "recusado" ? "aprovado" : ((cli.codigo_erp || cli.rep_codigo) ? "aprovado" : (cli.loja_status || ""));
  if (viaToken && String(cli.loja_status) !== "recusado") {
    await c.env.DB.prepare("UPDATE clientes SET senha_hash=?, loja_status='aprovado', senha_atualizada_em=datetime('now'), senha_temporaria=0 WHERE id=?").bind(hash, cli.id).run();
  } else {
    await c.env.DB.prepare("UPDATE clientes SET senha_hash=?, senha_atualizada_em=datetime('now'), senha_temporaria=0 WHERE id=?").bind(hash, cli.id).run();
  }
  // Token de link é de USO ÚNICO: some depois de criar a senha (não reaproveita o mesmo link).
  if (viaToken) await c.env.DB.prepare("UPDATE clientes SET acesso_token=NULL WHERE id=?").bind(cli.id).run().catch(() => {});
  // Já cria a SESSÃO e devolve o token (igual ao login). Essencial no iframe do iPhone, onde o
  // cookie de terceiro é bloqueado: sem o token, o 1º acesso pelo link ficaria "logado" na tela
  // mas sem sessão (preço/checkout dariam 401). O front guarda o token e manda no X-Loja-Sessao.
  const tokenSess = await criarSessaoLoja(c.env, "cliente", soDigitos(cli.cnpj), cli.nome || null);
  c.header("Set-Cookie", setCookieLoja(tokenSess), { append: true });
  return c.json({
    ok: true, sessao: tokenSess, nome: cli.nome || "", cnpj: soDigitos(cli.cnpj), regiao: regiaoDoCliente(cli.loja_regiao, cli.uf),
    liberado: clienteLiberado(cli.codigo_erp, statusFinal, cli.rep_codigo),
    status: statusFinal,
  });
});

// ── REPRESENTANTE (R1) — login próprio (e-mail + senha) e carteira (só os clientes dele) ──
loja.post("/rep-entrar", async (c) => {
  let b: { email?: string; cnpj?: string; senha?: string } = {};
  try { b = await c.req.json(); } catch { return c.json({ erro: "json_invalido" }, 400); }
  // Identificação do representante: CNPJ/CPF (novo, com ou sem pontuação) OU e-mail (jeito antigo, continua valendo).
  const ident = String(b.cnpj || b.email || "").trim().toLowerCase();
  const porEmail = ident.includes("@");
  const email = porEmail ? ident : "";
  const docRep = porEmail ? "" : semZeros(ident);
  const senha = String(b.senha || "");
  if (!porEmail && docRep.length < 10) return c.json({ erro: "identificacao_invalida", msg: "Informe o seu CNPJ (ou e-mail)." }, 400);
  const chaveLogin = "rep:" + (porEmail ? email : docRep);
  const faltamBloq = await loginBloqueado(c.env, chaveLogin);
  if (faltamBloq > 0) return c.json({ erro: "muitas_tentativas", msg: `Muitas tentativas de entrada. Tente de novo em ${faltamBloq} min.` }, 429);
  type RepLogin = { id: string; nome: string; email: string | null; senha_hash: string | null; ativo: number };
  let rep: RepLogin | null = null;
  if (porEmail) {
    rep = await c.env.DB.prepare(
      "SELECT id, nome, email, senha_hash, COALESCE(ativo,1) AS ativo FROM representantes WHERE LOWER(TRIM(COALESCE(email,'')))=? LIMIT 1"
    ).bind(email).first<RepLogin>();
  } else {
    // Por documento: se o mesmo CNPJ/CPF estiver em mais de um representante, só entra se UM deles estiver ativo;
    // senão é ambíguo e não entra (a Big resolve pelo Diagnóstico de acessos).
    const achados = (await c.env.DB.prepare(
      "SELECT id, nome, email, senha_hash, COALESCE(ativo,1) AS ativo FROM representantes " +
      "WHERE LTRIM(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(documento,''),'.',''),'/',''),'-',''),' ',''),'0') = ? AND COALESCE(documento,'') <> '' LIMIT 5"
    ).bind(docRep).all<RepLogin>()).results;
    const ativos = achados.filter((x) => Number(x.ativo) !== 0);
    rep = achados.length === 1 ? achados[0] : ativos.length === 1 ? ativos[0] : null;
  }
  // SEGURANÇA (item 8): "e-mail não existe" e "senha errada" devolvem a MESMA resposta genérica
  // (não revela se o e-mail é de um representante). "inativo"/"sem senha" seguem com aviso próprio.
  const credRep = () => c.json({ erro: "credenciais_invalidas", msg: "CNPJ (ou e-mail) ou senha incorretos." }, 401);
  if (!rep) { await loginRegistrarFalha(c.env, chaveLogin); return credRep(); }
  if (Number(rep.ativo) === 0) return c.json({ erro: "rep_inativo", msg: "Seu acesso está inativo. Fale com a Big Tricot." }, 403);
  // Acesso bloqueado pela Big na tela "Acessos das lojas" (não mexe no cadastro ativo/inativo).
  const bloqRep = await c.env.DB.prepare("SELECT COALESCE(acesso_bloqueado,0) AS b FROM representantes WHERE id=?").bind(rep.id).first<{ b: number }>().catch(() => null);
  if (bloqRep && Number(bloqRep.b) === 1) return c.json({ erro: "rep_inativo", msg: "Seu acesso está bloqueado no momento. Fale com a Big Tricot." }, 403);
  // Igual ao cliente: aceita a SENHA PADRÃO do representante (config 'rep_senha_padrao'; se não
  // existir, cai na mesma 'loja_senha_padrao' do cliente) OU a senha individual (quem já criou a
  // sua continua funcionando). Com a padrão, o rep entra só com e-mail + senha padrão, sem link
  // nem criar senha. Padrão vazia = desligada. Senha em branco NUNCA passa.
  const senhaPadrao = (
    ((await c.env.DB.prepare("SELECT valor FROM config WHERE chave='rep_senha_padrao' LIMIT 1").first<{ valor: string | null }>().catch(() => null))?.valor || "").trim()
    || ((await c.env.DB.prepare("SELECT valor FROM config WHERE chave='loja_senha_padrao' LIMIT 1").first<{ valor: string | null }>().catch(() => null))?.valor || "").trim()
  );
  const okPadrao = senha.length > 0 && senhaPadrao.length > 0 && senha === senhaPadrao;
  const okIndividual = senha.length > 0 && !!rep.senha_hash && (await conferirSenha(senha, rep.senha_hash));
  if (!okPadrao && !okIndividual) { await loginRegistrarFalha(c.env, chaveLogin); return credRep(); }
  await loginLimpar(c.env, chaveLogin); // acertou → zera o contador de tentativas
  // Cria a SESSÃO do representante (crachá no servidor) e manda num cookie HttpOnly.
  const tokenRep = await criarSessaoLoja(c.env, "rep", rep.id, rep.nome);
  c.header("Set-Cookie", setCookieRep(tokenRep), { append: true });
  const tmpRep = okIndividual && !okPadrao ? await c.env.DB.prepare("SELECT COALESCE(senha_temporaria,0) AS t FROM representantes WHERE id=?").bind(rep.id).first<{ t: number }>().catch(() => null) : null;
  return c.json({ ok: true, sessao: tokenRep, rep: { id: rep.id, nome: rep.nome, email: rep.email || "", trocar_senha: Number(tmpRep?.t) === 1 }, clientes: await carteiraDoRep(c.env, rep.nome) });
});

// Recarregar a sessão do rep (sem senha): devolve a carteira atualizada.
loja.get("/rep-carteira", async (c) => {
  const s = await sessaoLoja(c);
  if (!s || s.tipo !== "rep") return c.json({ ok: false });
  const id = s.ref;
  const rep = await c.env.DB.prepare(
    "SELECT id, nome, email, senha_hash, COALESCE(ativo,1) AS ativo FROM representantes WHERE id=? LIMIT 1"
  ).bind(id).first<{ id: string; nome: string; email: string | null; senha_hash: string | null; ativo: number }>();
  // Não exige mais senha_hash: com a senha padrão, o rep pode nem ter senha individual.
  if (!rep || Number(rep.ativo) === 0) return c.json({ ok: false });
  const tmpR2 = await c.env.DB.prepare("SELECT COALESCE(senha_temporaria,0) AS t FROM representantes WHERE id=?").bind(rep.id).first<{ t: number }>().catch(() => null);
  return c.json({ ok: true, rep: { id: rep.id, nome: rep.nome, email: rep.email || "", trocar_senha: Number(tmpR2?.t) === 1 }, clientes: await carteiraDoRep(c.env, rep.nome) });
});

// Vendas do representante (mini painel): soma por mês dos últimos 6 meses + KPIs do mês
// atual. Só pedidos REAIS do rep logado — exclui rascunho/em-espera (não é venda efetuada).
loja.get("/rep-vendas", async (c) => {
  const s = await sessaoLoja(c);
  if (!s || s.tipo !== "rep") return c.json({ ok: false });
  const id = s.ref;
  const rep = await c.env.DB.prepare(
    "SELECT id, nome, COALESCE(ativo,1) AS ativo FROM representantes WHERE id=? LIMIT 1"
  ).bind(id).first<{ id: string; nome: string; ativo: number }>();
  if (!rep || Number(rep.ativo) === 0) return c.json({ ok: false });
  let rows: { v: number; dt: string }[] = [];
  try {
    const r = await c.env.DB.prepare(
      `SELECT COALESCE(valor_total,0) AS v, COALESCE(created_at,'') AS dt
         FROM pedidos
        WHERE canal='loja_b2b'${semTeste(c, "idem")}
          AND TRIM(LOWER(COALESCE(vendedor,''))) = TRIM(LOWER(?))
          AND COALESCE(erp_sync_status,'') <> 'rascunho'
          AND COALESCE(created_at,'') >= datetime('now','-6 months','start of month')`
    ).bind(rep.nome).all<{ v: number; dt: string }>();
    rows = r.results || [];
  } catch { rows = []; }
  const ML = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  const now = new Date();
  const meses: { key: string; label: string; valor: number; pedidos: number }[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    meses.push({ key: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`, label: ML[d.getUTCMonth()], valor: 0, pedidos: 0 });
  }
  const ix = new Map(meses.map((m, i) => [m.key, i] as const));
  for (const r of rows) {
    const k = String(r.dt || "").slice(0, 7);
    const i = ix.get(k);
    if (i != null) { meses[i].valor += Number(r.v) || 0; meses[i].pedidos += 1; }
  }
  const atual = meses[meses.length - 1];
  return c.json({ ok: true, meses, mes_atual: { valor: atual.valor, pedidos: atual.pedidos } });
});

// Link de acesso do rep: valida o token e mostra quem é.
loja.post("/rep-acesso", async (c) => {
  // POST (token no CORPO). O front limpa o ?c=/?rep_acesso= da barra antes de chamar.
  let b: { token?: string } = {};
  try { b = await c.req.json(); } catch { /* body opcional */ }
  const token = String(b.token || c.req.query("token") || "").trim();
  if (token.length < 10) return c.json({ erro: "token_invalido", msg: "Link inválido." }, 400);
  const rep = await c.env.DB.prepare(
    "SELECT nome, email, senha_hash, acesso_token_em, COALESCE(ativo,1) AS ativo FROM representantes WHERE acesso_token=? LIMIT 1"
  ).bind(token).first<{ nome: string; email: string | null; senha_hash: string | null; acesso_token_em: string | null; ativo: number }>();
  if (!rep) return c.json({ erro: "token_invalido", msg: "Link inválido ou expirado. Peça um novo à Big Tricot." }, 404);
  if (linkVencido(rep.acesso_token_em, await linkValidadeMin(c.env))) return c.json({ erro: "link_expirado", msg: "Esse link venceu. Peça um novo à Big Tricot." }, 403);
  if (Number(rep.ativo) === 0) return c.json({ erro: "rep_inativo", msg: "Acesso inativo." }, 403);
  const em = String(rep.email || "");
  const mask = em ? em.replace(/^(.{1,2})[^@]*(@.*)$/, "$1•••$2") : "";
  return c.json({ ok: true, nome: rep.nome, email_mascara: mask, tem_senha: !!rep.senha_hash });
});

// Definir/trocar a senha do rep (via token do link, ou e-mail + senha atual).
loja.post("/rep-definir-senha", async (c) => {
  let b: { token?: string; email?: string; senha_atual?: string; nova?: string } = {};
  try { b = await c.req.json(); } catch { return c.json({ erro: "json_invalido" }, 400); }
  const nova = String(b.nova || "");
  if (nova.length < 8) return c.json({ erro: "senha_curta", msg: "Crie uma senha com pelo menos 8 caracteres." }, 400);
  let rep: { id: string; nome: string; email: string | null; senha_hash: string | null } | null = null;
  const token = String(b.token || "").trim();
  if (token.length >= 10) {
    const r = await c.env.DB.prepare("SELECT id, nome, email, senha_hash, acesso_token_em FROM representantes WHERE acesso_token=? LIMIT 1").bind(token).first<{ id: string; nome: string; email: string | null; senha_hash: string | null; acesso_token_em: string | null }>();
    if (!r) return c.json({ erro: "token_invalido", msg: "Link inválido. Peça um novo à Big Tricot." }, 404);
    if (linkVencido(r.acesso_token_em, await linkValidadeMin(c.env))) return c.json({ erro: "link_expirado", msg: "Esse link venceu. Peça um novo à Big Tricot." }, 403);
    rep = { id: r.id, nome: r.nome, email: r.email, senha_hash: r.senha_hash };
  } else {
    const email = String(b.email || "").trim().toLowerCase();
    const sessR = !email ? await sessaoLoja(c) : null;
    if (!email && !(sessR && sessR.tipo === "rep")) return c.json({ erro: "email_invalido", msg: "Informe o e-mail." }, 400);
    rep = email
      ? await c.env.DB.prepare("SELECT id, nome, email, senha_hash FROM representantes WHERE LOWER(TRIM(COALESCE(email,'')))=? LIMIT 1").bind(email).first()
      : await c.env.DB.prepare("SELECT id, nome, email, senha_hash FROM representantes WHERE id=? LIMIT 1").bind(sessR!.ref).first();
    if (!rep) return c.json({ erro: "rep_nao_encontrado", msg: "E-mail não encontrado." }, 404);
    // SEM self-service pelo e-mail: quem já tem senha só troca sabendo a senha atual. Quem esqueceu
    // redefine SEMPRE pelo LINK (token) enviado por e-mail via /rep-esqueci — nunca só com o e-mail
    // (senão qualquer um que saiba o e-mail do rep trocaria a senha e entraria como ele).
    // Igual ao cliente: sem link, só troca quem está LOGADO como ESTE representante (sessão válida).
    const sess = await sessaoLoja(c);
    const logadoComoEle = !!sess && sess.tipo === "rep" && sess.ref === rep.id;
    if (!logadoComoEle) {
      if (!rep.senha_hash) return c.json({ erro: "precisa_link", msg: "Para criar ou redefinir sua senha, use o link enviado no seu e-mail. Não dá pra criar senha só com o e-mail." }, 403);
      if (!(await conferirSenha(String(b.senha_atual || ""), rep.senha_hash))) return c.json({ erro: "senha_invalida", msg: "Senha atual incorreta. Para redefinir, use o link enviado no seu e-mail." }, 401);
    }
  }
  if (rep.senha_hash && (await conferirSenha(nova, rep.senha_hash))) return c.json({ erro: "senha_igual", msg: "Escolha uma senha diferente da provisória." }, 400);
  const hash = await hashSenha(nova);
  await c.env.DB.prepare("UPDATE representantes SET senha_hash=?, senha_atualizada_em=datetime('now'), senha_temporaria=0 WHERE id=?").bind(hash, rep.id).run();
  // Token de link é de USO ÚNICO: some depois de criar a senha.
  if (token.length >= 10) await c.env.DB.prepare("UPDATE representantes SET acesso_token=NULL WHERE id=?").bind(rep.id).run().catch(() => {});
  // Cria a SESSÃO e devolve o token (igual ao login) — p/ funcionar no iframe do iPhone (sem cookie).
  const tokenSess = await criarSessaoLoja(c.env, "rep", rep.id, rep.nome);
  c.header("Set-Cookie", setCookieRep(tokenSess), { append: true });
  return c.json({ ok: true, sessao: tokenSess, rep: { id: rep.id, nome: rep.nome, email: rep.email || "" }, clientes: await carteiraDoRep(c.env, rep.nome) });
});

// Código curto (10 chars, sem caracteres ambíguos) para o link de acesso/redefinição.
function gerarCodigoCurto(n = 10): string {
  const alf = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const a = new Uint8Array(n); crypto.getRandomValues(a);
  let s = ""; for (const x of a) s += alf[x % alf.length];
  return s;
}
function escHtml(s: string): string {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
// Envia o e-mail de redefinição de senha do representante via Resend (HTTP API).
async function enviarEmailReset(env: Env, para: string, nome: string, link: string): Promise<void> {
  const from = String(env.EMAIL_FROM || "Big Tricot <naoresponda@bigtricot.com.br>");
  const nm = escHtml((nome || "").split(" ")[0] || "");
  const lk = escHtml(link);
  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;color:#16202F;line-height:1.5">` +
    `<div style="font-size:20px;font-weight:bold;color:#254B80;margin-bottom:4px">Big Tricot</div>` +
    `<div style="font-size:13px;color:#64748B;letter-spacing:1px;margin-bottom:18px">ÁREA DO REPRESENTANTE</div>` +
    `<p>Olá${nm ? " " + nm : ""},</p>` +
    `<p>Recebemos um pedido para redefinir a senha do seu acesso de representante.</p>` +
    `<p style="margin:22px 0"><a href="${lk}" style="display:inline-block;background:#254B80;color:#fff;text-decoration:none;padding:13px 22px;border-radius:10px;font-weight:bold">Criar uma nova senha</a></p>` +
    `<p style="font-size:13px;color:#777">Ou copie e cole este link no navegador:<br><span style="color:#254B80">${lk}</span></p>` +
    `<p style="font-size:13px;color:#777;margin-top:22px">Se você não pediu isso, pode ignorar este e-mail — sua senha atual continua valendo.</p>` +
    `</div>`;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Authorization": `Bearer ${String(env.RESEND_API_KEY || "")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [para], subject: "Redefinir sua senha — Área do Representante", html }),
  });
  if (!r.ok) throw new Error("resend_falhou_" + r.status + "_" + (await r.text().catch(() => "")).slice(0, 200));
}

// "Esqueci minha senha" do rep (self-service): gera um link de redefinição e MANDA
// no e-mail cadastrado dele. A resposta é sempre a mesma (não revela se o e-mail
// existe) — evita que alguém descubra quais e-mails estão cadastrados. Se o envio
// de e-mail não estiver configurado (sem RESEND_API_KEY), devolve 'email_desligado'
// pra tela cair no fluxo do WhatsApp.
loja.post("/rep-esqueci", async (c) => {
  let b: { email?: string } = {};
  try { b = await c.req.json(); } catch { return c.json({ erro: "json_invalido" }, 400); }
  const email = String(b.email || "").trim().toLowerCase();
  if (!email || !email.includes("@")) return c.json({ erro: "email_invalido", msg: "Digite o seu e-mail no campo acima e clique de novo." }, 400);
  if (!String(c.env.RESEND_API_KEY || "").trim()) return c.json({ erro: "email_desligado" }, 200);
  const rep = await c.env.DB.prepare(
    "SELECT id, nome, email, COALESCE(ativo,1) AS ativo FROM representantes WHERE LOWER(TRIM(COALESCE(email,'')))=? LIMIT 1"
  ).bind(email).first<{ id: string; nome: string; email: string | null; ativo: number }>();
  // Só envia de fato se achou um representante ATIVO com e-mail; a resposta é igual nos dois casos.
  if (rep && Number(rep.ativo) !== 0 && String(rep.email || "").trim()) {
    const token = gerarCodigoCurto(10);
    await c.env.DB.prepare("UPDATE representantes SET acesso_token=?, acesso_token_em=datetime('now') WHERE id=?").bind(token, rep.id).run();
    const link = `https://vendas.bigtricot.com.br/r/?c=${token}`;
    try { await enviarEmailReset(c.env, String(rep.email), rep.nome || "", link); } catch { /* não revela falha de envio */ }
  }
  return c.json({ ok: true });
});

// O REP cadastra um cliente novo da carteira dele → vai pra fila de aprovação (pendente),
// já atrelado ao representante. Sem senha (o cliente não loga; o rep compra por ele).
loja.post("/rep-cadastrar-cliente", async (c) => {
  let b: Record<string, string> = {};
  try { b = await c.req.json(); } catch { return c.json({ erro: "json_invalido" }, 400); }
  const s = (k: string) => String(b[k] ?? "").trim();
  const sess = await sessaoLoja(c);
  if (!sess || sess.tipo !== "rep") return c.json({ erro: "rep_invalido", msg: "Sessão do representante inválida. Entre de novo." }, 401);
  const rep = await c.env.DB.prepare("SELECT id, nome, COALESCE(ativo,1) AS ativo FROM representantes WHERE id=? LIMIT 1")
    .bind(sess.ref).first<{ id: string; nome: string; ativo: number }>();
  if (!rep || Number(rep.ativo) === 0) return c.json({ erro: "rep_invalido", msg: "Sessão do representante inválida. Entre de novo." }, 401);
  const cnpjDig = soDigitos(b.cnpj);
  const nome = s("nome"), cidade = s("cidade"), uf = s("uf").toUpperCase().slice(0, 2);
  if (cnpjDig.length < 11) return c.json({ erro: "cnpj_invalido", msg: "Informe um CNPJ (ou CPF) válido." }, 400);
  if (!nome || !cidade || !uf) return c.json({ erro: "faltam_dados", msg: "Preencha razão social, cidade e UF." }, 400);
  const ex = await c.env.DB.prepare(
    "SELECT id, COALESCE(codigo_erp,'') AS codigo_erp FROM clientes WHERE REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-',''),' ','') = ? LIMIT 1"
  ).bind(cnpjDig).first<{ id: string; codigo_erp: string }>();
  if (ex && ex.codigo_erp) {
    // já é cliente: só garante o representante e devolve (fica liberado na hora).
    await c.env.DB.prepare("UPDATE clientes SET representante=CASE WHEN COALESCE(TRIM(representante),'')='' THEN ? ELSE representante END WHERE id=?").bind(rep.nome, ex.id).run();
    return c.json({ ok: true, ja_existe: true, msg: "Esse cliente já é nosso — coloquei na sua carteira.", clientes: await carteiraDoRep(c.env, rep.nome) });
  }
  const campos = {
    fantasia: s("fantasia") || nome, inscricao_estadual: s("inscricao"), endereco: s("endereco"), numero: s("numero"),
    bairro: s("bairro"), cep: soDigitos(b.cep), email: s("email"), telefone: s("telefone") || s("whatsapp"),
    whatsapp: soDigitos(b.whatsapp) || soDigitos(b.telefone),
  };
  // Rep é de confiança: o cliente já entra LIBERADO (rep monta o pedido na hora). O gestor
  // ainda vê na fila e o PEDIDO só vai pro Syntech depois da aprovação dele. Região pela UF.
  const regiaoRep = regiaoDeUF(uf);
  if (ex) {
    await c.env.DB.prepare(
      "UPDATE clientes SET nome=?, fantasia=?, inscricao_estadual=?, endereco=?, numero=?, bairro=?, cep=?, cidade=?, uf=?, email=?, telefone=?, whatsapp=COALESCE(NULLIF(TRIM(whatsapp),''), ?), representante=?, origem='rep', loja_status='aprovado', loja_regiao=?, loja_criar_erp=1, loja_cadastro_em=datetime('now') WHERE id=?"
    ).bind(nome, campos.fantasia, campos.inscricao_estadual, campos.endereco, campos.numero, campos.bairro, campos.cep, cidade, uf, campos.email, campos.telefone, campos.whatsapp, rep.nome, regiaoRep, ex.id).run();
  } else {
    await c.env.DB.prepare(
      "INSERT INTO clientes (id, nome, fantasia, cnpj, inscricao_estadual, endereco, numero, bairro, cep, cidade, uf, email, telefone, whatsapp, representante, origem, loja_status, loja_regiao, loja_criar_erp, loja_cadastro_em) " +
      "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'rep', 'aprovado', ?, 1, datetime('now'))"
    ).bind(uid(), nome, campos.fantasia, cnpjDig, campos.inscricao_estadual, campos.endereco, campos.numero, campos.bairro, campos.cep, cidade, uf, campos.email, campos.telefone, campos.whatsapp, rep.nome, regiaoRep).run();
  }
  // campos novos do formulário (responsável e complemento): só guarda se vieram preenchidos; nada mais do cadastro muda
  if (s("contato") || s("complemento")) {
    await c.env.DB.prepare(
      "UPDATE clientes SET contato=COALESCE(NULLIF(?,''), contato), complemento=COALESCE(NULLIF(?,''), complemento) WHERE REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-',''),' ','') = ?"
    ).bind(s("contato").slice(0, 80), s("complemento").slice(0, 60), cnpjDig).run().catch(() => {});
  }
  return c.json({ ok: true, cnpj: cnpjDig, msg: "Cliente cadastrado! Já pode montar o pedido.", clientes: await carteiraDoRep(c.env, rep.nome) });
});

// "Meus pedidos" do REPRESENTANTE: pedidos que ele montou (vendedor = nome do rep),
// com status amigável do nosso fluxo (em espera / enviado / aprovado / no Syntech).
loja.get("/rep-pedidos", async (c) => {
  const sess = await sessaoLoja(c);
  if (!sess || sess.tipo !== "rep") return c.json({ pedidos: [] });
  const repId = sess.ref;
  const rep = await c.env.DB.prepare("SELECT nome FROM representantes WHERE id=? LIMIT 1").bind(repId).first<{ nome: string }>();
  if (!rep) return c.json({ pedidos: [] });
  const { results: peds } = await c.env.DB.prepare(
    `SELECT p.id, p.cliente_nome, p.cliente_cnpj, p.valor_total, p.created_at,
            COALESCE(p.erp_sync_status,'pendente') AS sync, COALESCE(p.erp_liberado,0) AS liberado,
            COALESCE(p.loja_forma_desc,'') AS forma, p.erp_numero, p.reserva_expira_em AS expira_em,
            COALESCE(p.aprovado_erp_em,'') AS aprovado,
            (SELECT COALESCE(SUM(qtd),0) FROM pedido_itens WHERE pedido_id=p.id) AS pecas,
            (SELECT d.motivo FROM loja_pedido_devolucao d WHERE d.pedido_id=p.id AND d.encerrada_em IS NULL ORDER BY d.id DESC LIMIT 1) AS devolvido
       FROM pedidos p
      WHERE p.canal='loja_b2b'${semTeste(c, "p.idem")} AND TRIM(LOWER(COALESCE(p.vendedor,''))) = TRIM(LOWER(?))
      ORDER BY p.created_at DESC LIMIT 100`
  ).bind(rep.nome).all<{ id: string; cliente_nome: string | null; cliente_cnpj: string | null; valor_total: number | null; created_at: string | null; sync: string; liberado: number; forma: string; erp_numero: number | null; expira_em: string | null; aprovado: string; pecas: number }>();
  const pedidos = (peds || []).map((p) => {
    // Status AUTOMÁTICO: segue a aprovação real (aprovado_erp_em) e o retorno do Syntech
    // (faturado/cancelado, atualizados pela ponte). Vira "Aprovado" sozinho quando a Big aprova.
    const aprovadoDeVerdade = !!String(p.aprovado || "").trim();
    const nSuf = p.erp_numero ? (" · nº " + p.erp_numero) : "";
    let status: string, label: string;
    if (p.sync === "cancelado") { status = "cancelado"; label = "Cancelado"; }
    else if (p.sync === "rascunho") { status = "espera"; label = (p as { devolvido?: string }).devolvido ? "Devolvido para ajuste" : "Em espera"; }
    else if (p.sync === "producao") { status = "aprovado"; label = "Aprovado · em produção"; }
    else if (aprovadoDeVerdade || p.sync === "faturado") { status = "aprovado"; label = "Aprovado" + nSuf; }
    else if (p.sync === "enviado") { status = "syntech"; label = "Enviado para a Big Tricot" + nSuf; }
    else if (p.sync === "erro") { status = "erro"; label = "Com erro — a Big resolve"; }
    else if (Number(p.liberado) === 1) { status = "aguardando"; label = "Enviado para a Big Tricot"; }
    else { status = "aguardando"; label = "Enviado · aguardando a Big"; }
    return {
      id: p.id, cliente: p.cliente_nome, cnpj: p.cliente_cnpj, data: p.created_at,
      total: p.valor_total, pecas: Number(p.pecas) || 0, forma: p.forma,
      // expira_em só faz sentido pro 'em espera' (rascunho com reserva ativa) — igual ao cliente.
      expira_em: p.sync === "rascunho" ? (p.expira_em || "") : "",
      status, label, editavel: p.sync === "rascunho", devolvido: (p as { devolvido?: string }).devolvido || "",
    };
  });
  return c.json({ pedidos });
});

// Ação do rep num pedido EM ESPERA (rascunho): enviar à Big ou excluir.
loja.post("/rep-pedido-acao", async (c) => {
  const b = await c.req.json().catch(() => ({})) as { rep?: string; pedido_id?: string; acao?: string; cod_prazo?: string; forma_desc?: string };
  const sess = await sessaoLoja(c);
  if (!sess || sess.tipo !== "rep") return c.json({ erro: "rep_invalido" }, 403);
  const repId = sess.ref; const pid = String(b.pedido_id || "").trim(); const acao = String(b.acao || "").trim();
  if (!pid) return c.json({ erro: "faltam_dados" }, 400);
  const rep = await c.env.DB.prepare("SELECT nome FROM representantes WHERE id=? LIMIT 1").bind(repId).first<{ nome: string }>();
  if (!rep) return c.json({ erro: "rep_invalido" }, 403);
  const ped = await c.env.DB.prepare(
    "SELECT id, COALESCE(erp_sync_status,'') AS sync, COALESCE(loja_cod_prazo,'') AS prazo, COALESCE(aprovado_erp_em,'') AS aprovado FROM pedidos WHERE id=? AND canal='loja_b2b' AND TRIM(LOWER(COALESCE(vendedor,'')))=TRIM(LOWER(?)) LIMIT 1"
  ).bind(pid, rep.nome).first<{ id: string; sync: string; prazo: string; aprovado: string }>();
  if (!ped) return c.json({ erro: "nao_encontrado", msg: "Pedido não encontrado." }, 404);
  const devolvido = ped.sync === "rascunho" ? await devolucaoAberta(c.env, pid) : null;
  // Pedido devolvido pelo PCP não é apagado: cancelar/excluir só marca como cancelado (o registro fica).
  if (devolvido && (acao === "cancelar" || acao === "excluir")) {
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM erp_reserva WHERE pedido_id=?").bind(pid),
      c.env.DB.prepare("UPDATE pedidos SET erp_sync_status='cancelado' WHERE id=? AND canal='loja_b2b'").bind(pid),
      encerrarDevolucao(c.env, pid, "cancelado"),
    ]);
    return c.json({ ok: true, msg: "Pedido cancelado." });
  }
  // CANCELAR: o rep cancela o PRÓPRIO pedido enquanto a Big não aprovou (rascunho OU enviado-não-aprovado).
  if (acao === "cancelar") {
    if (String(ped.aprovado || "").trim()) return c.json({ erro: "ja_aprovado", msg: "Esse pedido já foi aprovado pela Big Tricot e está em produção. Fale com a Big para cancelar." }, 409);
    if (ped.sync === "rascunho") {
      await c.env.DB.batch([
        c.env.DB.prepare("DELETE FROM erp_reserva WHERE pedido_id=?").bind(pid),
        c.env.DB.prepare("DELETE FROM pedido_itens WHERE pedido_id=?").bind(pid),
        c.env.DB.prepare("DELETE FROM pedidos WHERE id=? AND canal='loja_b2b'").bind(pid),
      ]);
      return c.json({ ok: true, msg: "Pedido cancelado." });
    }
    if (!["enviado", "pendente", "erro"].includes(String(ped.sync))) return c.json({ erro: "nao_cancelavel", msg: "Esse pedido não pode mais ser cancelado por aqui." }, 409);
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM erp_reserva WHERE pedido_id=?").bind(pid), // devolve o estoque reservado
      c.env.DB.prepare("UPDATE pedidos SET erp_sync_status='cancelado' WHERE id=? AND canal='loja_b2b'").bind(pid),
    ]);
    return c.json({ ok: true, msg: "Pedido cancelado. As peças voltaram para o estoque." });
  }
  // APROVAR: o rep confirma o PRÓPRIO pedido enviado (status "Enviado para a Big Tricot"). Vira "Aprovado".
  if (acao === "aprovar") {
    if (String(ped.aprovado || "").trim()) return c.json({ ok: true, msg: "Pedido já aprovado." });
    return c.json({ ok: true, msg: "Pedido enviado à Big Tricot. A aprovação é feita por ela." });
  }
  if (ped.sync !== "rascunho") return c.json({ erro: "nao_rascunho", msg: "Esse pedido já foi enviado." }, 409);
  if (acao === "excluir") {
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM pedido_itens WHERE pedido_id=?").bind(pid),
      c.env.DB.prepare("DELETE FROM pedidos WHERE id=? AND canal='loja_b2b'").bind(pid),
    ]);
    return c.json({ ok: true, msg: "Pedido em espera excluído." });
  }
  if (acao === "enviar") {
    const prazo = String(b.cod_prazo || "").trim() || ped.prazo;
    if (!prazo) return c.json({ erro: "sem_forma", msg: "Escolha a forma de pagamento antes de enviar." }, 400);
    const formaDesc = String(b.forma_desc || "").trim().slice(0, 120) || null;
    // TRAVA DE ESTOQUE: ao enviar um rascunho do rep pro Syntech, confere/reserva as peças
    // (mesma trava do checkout do cliente), senão esse caminho fugiria do controle.
    // INTERRUPTOR "reservas_ativo": desligado (padrão) → envia o pedido SEM reservar estoque.
    const donoPed = await c.env.DB.prepare("SELECT cliente_id FROM pedidos WHERE id=?").bind(pid).first<{ cliente_id: string | null }>();
    const itensFL = (await c.env.DB.prepare("SELECT ref, COALESCE(cor_grade,'') AS cor, COALESCE(erp_tamanho,'') AS tam, qtd FROM pedido_itens WHERE pedido_id=?").bind(pid).all<{ ref: string; cor: string; tam: string; qtd: number }>()).results || [];
    const quem = await pessoaDaSessao(c.env, await sessaoLoja(c));
    const foraLinha = await conferirForaDeLinha(c.env, quem, String(donoPed?.cliente_id || ""), itensFL.map((i) => ({ ref: String(i.ref || ""), cor: i.cor, tam: i.tam, qtd: Number(i.qtd) || 0 })), pid);
    if (foraLinha.faltas.length) return c.json({ erro: "sem_estoque", msg: MSG_SEM_ESTOQUE_FL, faltas: foraLinha.faltas }, 409);
    const reservarEstoque = await flagLigado(c.env, FLAG_RESERVAS);
    const itensPed = reservarEstoque ? (((await c.env.DB.prepare("SELECT ref, COALESCE(cor_grade,'') AS cor, COALESCE(erp_tamanho,'') AS tam, qtd FROM pedido_itens WHERE pedido_id=?").bind(pid).all<{ ref: string; cor: string; tam: string; qtd: number }>().catch(() => ({ results: [] as { ref: string; cor: string; tam: string; qtd: number }[] }))).results) || []) : [];
    // Trava ATÔMICA (mesma do checkout do cliente): reserva no MESMO batch do UPDATE pra pendente.
    let reservaStmts: D1PreparedStatement[] = [];
    let alvo: Awaited<ReturnType<typeof montarReservaAtomica>>["alvo"] = [];
    if (reservarEstoque) {
      const rr = await montarReservaAtomica(c.env, pid, itensPed.map((it) => ({ ref: it.ref, cor: it.cor, tam: it.tam, qtd: Number(it.qtd) || 0, doEstoque: foraLinha.marcar.includes(String(it.ref || "").trim().toLowerCase()) })));
      reservaStmts = rr.stmts; alvo = rr.alvo;
    }
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE pedidos SET erp_sync_status='pendente', loja_fase='enviado', loja_cod_prazo=?, loja_forma_desc=COALESCE(?, loja_forma_desc) WHERE id=? AND canal='loja_b2b'").bind(prazo, formaDesc, pid),
      c.env.DB.prepare("UPDATE pedido_itens SET de_estoque=NULL WHERE pedido_id=?").bind(pid),
      ...marcarDeEstoque(c.env, pid, foraLinha.marcar),
      ...reservaStmts,
    ]);
    const faltas = alvo.length ? await faltasDaReserva(c.env, pid, alvo) : [];
    if (faltas.length) {
      // desfaz: volta o pedido pra rascunho e solta a reserva (nada vai pro Syntech sem estoque).
      await c.env.DB.batch([
        c.env.DB.prepare("DELETE FROM erp_reserva WHERE pedido_id=?").bind(pid),
        c.env.DB.prepare("UPDATE pedidos SET erp_sync_status='rascunho', loja_fase='em_espera' WHERE id=? AND canal='loja_b2b'").bind(pid),
      ]);
      return c.json({ erro: "sem_estoque", msg: "Alguns itens não têm estoque suficiente agora. Ajuste o pedido e tente novamente.", faltas }, 409);
    }
    if (devolvido) await encerrarDevolucao(c.env, pid, "reenviado").run();
    return c.json({ ok: true, msg: "Pedido enviado! Aguardando a Big Tricot aprovar." });
  }
  return c.json({ erro: "acao_invalida" }, 400);
});

// Reabrir um pedido EM ESPERA (rascunho) no catálogo: devolve o cliente + itens no
// formato do carrinho, pro rep adicionar mais produtos e salvar de novo o mesmo rascunho.
loja.get("/rep-pedido-itens", async (c) => {
  const id = String(c.req.query("id") || "").trim();
  const sess = await sessaoLoja(c);
  if (!sess || sess.tipo !== "rep") return c.json({ erro: "rep_invalido" }, 403);
  const repId = sess.ref;
  if (!id) return c.json({ erro: "faltam_dados" }, 400);
  const rep = await c.env.DB.prepare("SELECT nome FROM representantes WHERE id=? LIMIT 1").bind(repId).first<{ nome: string }>();
  if (!rep) return c.json({ erro: "rep_invalido" }, 403);
  const ped = await c.env.DB.prepare(
    "SELECT id, cliente_id, COALESCE(erp_sync_status,'') AS sync, COALESCE(loja_cod_prazo,'') AS prazo, COALESCE(loja_forma_desc,'') AS forma, COALESCE(observacao,'') AS obs, COALESCE(data_entrega,'') AS entrega FROM pedidos WHERE id=? AND canal='loja_b2b' AND TRIM(LOWER(COALESCE(vendedor,'')))=TRIM(LOWER(?)) LIMIT 1"
  ).bind(id, rep.nome).first<{ id: string; cliente_id: string | null; sync: string; prazo: string; forma: string; obs: string; entrega: string }>();
  if (!ped) return c.json({ erro: "nao_encontrado", msg: "Pedido não encontrado." }, 404);
  if (ped.sync !== "rascunho") return c.json({ erro: "nao_rascunho", msg: "Esse pedido já foi enviado — não dá mais pra editar. Peça liberação à Big Tricot." }, 409);
  const cli = await c.env.DB.prepare(
    "SELECT id, nome, fantasia, cnpj, uf, loja_regiao, COALESCE(codigo_erp,'') AS codigo_erp, COALESCE(rep_codigo,'') AS rep_codigo, COALESCE(loja_status,'') AS loja_status FROM clientes WHERE id=? LIMIT 1"
  ).bind(ped.cliente_id).first<{ id: string; nome: string | null; fantasia: string | null; cnpj: string | null; uf: string | null; loja_regiao: string | null; codigo_erp: string; rep_codigo: string; loja_status: string }>();
  if (!cli) return c.json({ erro: "cliente_nao_encontrado" }, 404);
  const regiao = regiaoDoCliente(cli.loja_regiao, cli.uf);
  const { results: itensRaw } = await c.env.DB.prepare(
    "SELECT produto, ref, cor_grade, tamanho, qtd, valor_unit FROM pedido_itens WHERE pedido_id=? ORDER BY rowid"
  ).bind(id).all<{ produto: string | null; ref: string | null; cor_grade: string | null; tamanho: string | null; qtd: number | null; valor_unit: number | null }>();
  const itens = (itensRaw || []).map((r) => ({
    cod: String(r.ref || ""), nome: String(r.produto || ""), grupo: "", medida: String(r.tamanho || ""),
    corNome: String(r.cor_grade || ""), preco: Number(r.valor_unit) || 0, qtd: Number(r.qtd) || 0, regiao,
  }));
  return c.json({
    ok: true,
    cliente: { id: cli.id, nome: cli.nome, fantasia: cli.fantasia, cnpj: cli.cnpj, regiao, liberado: clienteLiberado(cli.codigo_erp, cli.loja_status, cli.rep_codigo) },
    cod_prazo: ped.prazo, forma_desc: ped.forma, observacao: ped.obs, data_entrega: ped.entrega, itens,
  });
});

// Detalhe (SÓ LEITURA) de um pedido do rep pra "Meus pedidos": cabeçalho + itens com
// valor unitário e total. Funciona pra qualquer pedido do rep (rascunho/enviado/etc.).
loja.get("/rep-pedido-detalhe", async (c) => {
  const id = String(c.req.query("id") || "").trim();
  const sess = await sessaoLoja(c);
  if (!sess || sess.tipo !== "rep") return c.json({ erro: "rep_invalido" }, 403);
  const repId = sess.ref;
  if (!id) return c.json({ erro: "faltam_dados" }, 400);
  const rep = await c.env.DB.prepare("SELECT nome FROM representantes WHERE id=? LIMIT 1").bind(repId).first<{ nome: string }>();
  if (!rep) return c.json({ erro: "rep_invalido" }, 403);
  const ped = await c.env.DB.prepare(
    `SELECT id, erp_numero, cliente_nome, COALESCE(cliente_cnpj,'') AS cnpj, valor_total, created_at, data_pedido,
            COALESCE(loja_forma_desc,'') AS forma, COALESCE(erp_sync_status,'') AS sync,
            COALESCE(erp_liberado,0) AS liberado, COALESCE(aprovado_erp_em,'') AS aprovado
       FROM pedidos WHERE id=? AND canal='loja_b2b' AND TRIM(LOWER(COALESCE(vendedor,'')))=TRIM(LOWER(?)) LIMIT 1`
  ).bind(id, rep.nome).first<{ id: string; erp_numero: number | null; cliente_nome: string | null; cnpj: string; valor_total: number | null; created_at: string | null; data_pedido: string | null; forma: string; sync: string; liberado: number; aprovado: string }>();
  if (!ped) return c.json({ erro: "nao_encontrado" }, 404);
  const foiAprovado = !!String(ped.aprovado || "").trim();
  let status: string, label: string;
  if (ped.sync === "cancelado") { status = "cancelado"; label = "Cancelado"; }
  else if (ped.sync === "rascunho") { status = "espera"; label = "Em espera"; }
  else if (ped.sync === "producao") { status = "aprovado"; label = "Aprovado · em produção"; }
  else if (foiAprovado || ped.sync === "faturado") { status = "aprovado"; label = ped.erp_numero ? ("Aprovado · nº " + ped.erp_numero) : "Aprovado"; }
  else if (ped.sync === "enviado" || ped.sync === "pendente") { status = "syntech"; label = ped.erp_numero ? ("Enviado para a Big Tricot · nº " + ped.erp_numero) : "Enviado para a Big Tricot"; }
  else if (ped.sync === "erro") { status = "erro"; label = "Com erro — a Big resolve"; }
  else { status = "aguardando"; label = "Enviado · aguardando a Big"; }
  const { results: itensRaw } = await c.env.DB.prepare(
    "SELECT produto, ref, cor_grade, tamanho, qtd, valor_unit FROM pedido_itens WHERE pedido_id=? ORDER BY rowid"
  ).bind(id).all<{ produto: string | null; ref: string | null; cor_grade: string | null; tamanho: string | null; qtd: number | null; valor_unit: number | null }>();
  const itens = (itensRaw || []).map((r) => {
    const q = Number(r.qtd) || 0, vu = Number(r.valor_unit) || 0;
    const cor = String(r.cor_grade || "").trim(), tamanho = String(r.tamanho || "").trim();
    return { produto: String(r.produto || ""), ref: String(r.ref || ""), cor, tamanho, descricao: [cor, tamanho].filter(Boolean).join(" · "), qtd: q, valor_unit: vu, valor_total: Math.round(q * vu * 100) / 100 };
  });
  const devolvido = ped.sync === "rascunho" ? (await devolucaoAberta(c.env, id))?.motivo || "" : ""; // devolvido pelo PCP para ajuste
  if (devolvido) label = "Devolvido para ajuste";
  const pecas = itens.reduce((s, i) => s + i.qtd, 0);
  const total = Number(ped.valor_total) || itens.reduce((s, i) => s + i.valor_total, 0);
  return c.json({
    ok: true, status, label, cliente: ped.cliente_nome || "", cnpj: ped.cnpj || "",
    numero: ped.erp_numero ? String(ped.erp_numero) : String(ped.id).slice(0, 8).toUpperCase(),
    data: ped.created_at || ped.data_pedido || "", forma: ped.forma,
    pecas, total, editavel: ped.sync === "rascunho", aprovado: foiAprovado, itens, devolvido,
  });
});

// Consulta CNPJ na Receita (BrasilAPI) pra preencher o cadastro. ATENÇÃO: o e-mail pode
// estar desatualizado — devolvemos, mas o rep confere/atualiza antes de salvar.
loja.get("/consulta-cnpj", async (c) => {
  const cnpj = soDigitos(c.req.query("cnpj"));
  if (cnpj.length !== 14) return c.json({ ok: false, msg: "CNPJ precisa ter 14 dígitos." }, 400);
  try {
    const r = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return c.json({ ok: false, msg: "Não encontrei esse CNPJ na Receita." }, 404);
    const j = await r.json() as Record<string, unknown>;
    // SEGURANÇA: dados pessoais da empresa (endereço, telefone, e-mail) SÓ para a EQUIPE logada
    // (preenche o cadastro). Para quem não está logado (loja pública), devolve só a razão social
    // e a situação cadastral — nada de endereço/telefone/e-mail.
    const logado = await usuarioLogado(c.env, c).catch(() => null);
    const razao_social = String(j.razao_social ?? "").trim();
    const situacao = String(j.descricao_situacao_cadastral ?? "").trim();
    if (!logado) return c.json({ ok: true, dados: { razao_social, situacao } });
    return c.json({
      ok: true, dados: {
        razao_social, situacao,
        fantasia: String(j.nome_fantasia ?? "").trim(),
        endereco: String(j.logradouro ?? "").trim(),
        numero: String(j.numero ?? "").trim(),
        bairro: String(j.bairro ?? "").trim(),
        cep: String(j.cep ?? "").replace(/\D/g, ""),
        cidade: String(j.municipio ?? "").trim(),
        uf: String(j.uf ?? "").trim().toUpperCase().slice(0, 2),
        telefone: String(j.ddd_telefone_1 ?? "").replace(/\D/g, ""),
        email: String(j.email ?? "").trim().toLowerCase(),
      },
    });
  } catch { return c.json({ ok: false, msg: "Não consegui consultar a Receita agora. Preencha à mão." }, 502); }
});

loja.post("/pedido", async (c) => {
  let body: { cnpj?: string; itens?: ItemLoja[]; idem?: string; vendedor?: string; acao?: string; cod_prazo?: string; forma_desc?: string; pedido_id?: string; observacao?: string; data_entrega?: string; rep_link?: string } = {};
  try { body = await c.req.json(); } catch { return c.json({ erro: "json_invalido", msg: "Não consegui ler o pedido." }, 400); }

  // Identidade pela SESSÃO (cookie), não pela URL/corpo: cliente monta pro PRÓPRIO CNPJ;
  // representante monta pro cliente escolhido (CNPJ do corpo), mas só se for da carteira dele.
  const sess = await sessaoLoja(c);
  if (!sess) return c.json({ erro: "nao_autorizado", relogar: true, msg: "Sua sessão expirou. Entre de novo com seu CNPJ e senha para enviar o pedido — seu carrinho continua salvo." }, 401);
  const ehRep = sess.tipo === "rep";
  const teste = ehSimulador(c); // pedido do simulador
  const cnpjDig = ehRep ? soDigitos(body.cnpj) : sess.ref;
  const vendedor = ehRep ? (String(sess.nome || "").trim().slice(0, 80) || null) : null;
  // acao: 'espera' = rascunho (não vai pro Syntech) · 'enviar' = manda (rep: aguarda aprovação da Big)
  const acao = body.acao === "espera" ? "espera" : "enviar";
  const codPrazo = String(body.cod_prazo || "").trim().slice(0, 20) || null;
  const formaDesc = String(body.forma_desc || "").trim().slice(0, 120) || null;
  const observacao = String(body.observacao || "").trim().slice(0, 400) || null;
  // Data de entrega desejada (opcional, AAAA-MM-DD, não pode ser no passado). Fica no pedido; a Big confirma no Syntech.
  const entregaIn = String(body.data_entrega || "").trim();
  const dataEntrega = /^\d{4}-\d{2}-\d{2}$/.test(entregaIn) && entregaIn >= new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10) ? entregaIn : null;
  const pedidoEditar = String(body.pedido_id || "").trim().slice(0, 40) || null; // atualizar um rascunho existente
  const itensIn = Array.isArray(body.itens) ? body.itens : [];
  if (cnpjDig.length < 11) return c.json({ erro: "cnpj_invalido", msg: "Informe um CNPJ (ou CPF) válido para enviar o pedido." }, 400);
  if (!itensIn.length) return c.json({ erro: "carrinho_vazio", msg: "Seu carrinho está vazio." }, 400);
  // Rep enviando o pedido: forma de pagamento (prazo) é obrigatória.
  if (ehRep && acao === "enviar" && !codPrazo) return c.json({ erro: "sem_forma_pagamento", msg: "Escolha a forma de pagamento antes de enviar o pedido." }, 400);
  // Cliente só pode usar uma forma de pagamento que a Big liberou pra ele (não vale a escolhida por fora do catálogo).
  if (!ehRep && codPrazo && !(await prazosDoCliente(c.env, cnpjDig)).includes(codPrazo)) return c.json({ erro: "forma_nao_liberada", msg: "Essa forma de pagamento não está liberada para você. Escolha uma das opções da lista ou fale com a Big Tricot." }, 400);

  // 1) cliente pelo CNPJ (comparando só os dígitos), não bloqueado E liberado (aprovado)
  const cli = await c.env.DB.prepare(
    "SELECT id, nome, cnpj, loja_regiao, uf, COALESCE(bloqueado,0) AS bloqueado, COALESCE(senha_temporaria,0) AS senha_temporaria, COALESCE(codigo_erp,'') AS codigo_erp, COALESCE(rep_codigo,'') AS rep_codigo, COALESCE(representante,'') AS representante, COALESCE(loja_status,'') AS loja_status FROM clientes " +
    "WHERE REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-',''),' ','') = ? LIMIT 1"
  ).bind(cnpjDig).first<{ senha_temporaria: number; id: string; nome: string | null; cnpj: string | null; loja_regiao: string | null; uf: string | null; bloqueado: number; codigo_erp: string; rep_codigo: string; representante: string; loja_status: string }>();
  if (!cli) return c.json({ erro: "cliente_nao_encontrado", msg: "Não encontramos esse CNPJ no nosso cadastro. Fale com a Big Tricot para liberar seu acesso." }, 404);
  if (Number(cli.bloqueado) === 1) return c.json({ erro: "cliente_bloqueado", msg: "Seu cadastro está bloqueado no momento. Fale com a Big Tricot." }, 403);
  if (!teste && !ehRep && sess.via !== "codigo" && Number(cli.senha_temporaria) === 1) return c.json({ erro: "trocar_senha", msg: "Crie a sua senha definitiva antes de finalizar o pedido." }, 403);
  if (!clienteLiberado(cli.codigo_erp, cli.loja_status, cli.rep_codigo, cli.representante)) return c.json({ erro: "cadastro_em_analise", msg: "Seu cadastro ainda está em análise. Assim que a Big Tricot aprovar, você poderá finalizar pedidos. 💛" }, 403);
  if (ehRep && !teste) {
    const tmp = await c.env.DB.prepare("SELECT COALESCE(senha_temporaria,0) AS t FROM representantes WHERE id=?").bind(sess.ref).first<{ t: number }>().catch(() => null);
    if (Number(tmp?.t) === 1) return c.json({ erro: "trocar_senha", msg: "Crie a sua senha definitiva antes de montar pedidos." }, 403);
  }
  // Representante só monta pedido pra cliente da CARTEIRA dele (defesa no servidor, não só na tela).
  if (ehRep && !(await repVeCliente(c.env, sess.ref, cli.rep_codigo, cli.representante))) {
    return c.json({ erro: "cliente_fora_carteira", msg: "Esse cliente não está na sua carteira." }, 403);
  }

  // PEDIDO DO CLIENTE → vai ANTES ao representante responsável (conferência); só depois segue o fluxo oficial.
  // Sem representante responsável (ou vendedor interno/inativo) → mantém o fluxo antigo, direto à Big.
  // Cliente SEM representante que chegou por um link de catálogo de um rep → fica vinculado a esse rep.
  let repConf: Awaited<ReturnType<typeof repResponsavel>> = null;
  if (!ehRep && acao === "enviar") {
    repConf = await repResponsavel(c.env, cli.rep_codigo, cli.representante);
    if (!teste && !repConf && !String(cli.rep_codigo).trim() && !String(cli.representante).trim()) {
      const viaLink = await repPorLink(c.env, String(body.rep_link || ""));
      if (viaLink) {
        await c.env.DB.prepare("UPDATE clientes SET representante=?, rep_codigo=COALESCE(NULLIF(?,''), rep_codigo) WHERE id=?").bind(viaLink.nome, viaLink.codigo_erp, cli.id).run();
        repConf = viaLink;
      }
    }
  }

  // Rep editando um rascunho existente ("em espera"): confere que o pedido é dele e ainda é rascunho.
  if (pedidoEditar) {
    const dr = await c.env.DB.prepare("SELECT id, COALESCE(erp_sync_status,'') AS sync FROM pedidos WHERE id=? AND canal='loja_b2b' AND cliente_id=? LIMIT 1")
      .bind(pedidoEditar, cli.id).first<{ id: string; sync: string }>();
    if (!dr) return c.json({ erro: "pedido_nao_encontrado", msg: "Esse pedido não está mais disponível para edição." }, 404);
    if (dr.sync !== "rascunho") return c.json({ erro: "pedido_travado", msg: "Esse pedido já foi enviado e está travado. Peça liberação à Big Tricot." }, 409);
  }

  // idempotência: se o mesmo checkout já foi gravado, devolve o mesmo pedido.
  // (Pula quando é rep: rep pode salvar várias versões do rascunho / reenviar.)
  const idem = teste ? "sim:" + uid() : String(body.idem || "").trim().slice(0, 80) || null;
  // Só o reenvio recente do MESMO carrinho é repetição; a mesma compra feita outro dia é um pedido novo.
  const travaEnvio = idem && !pedidoEditar && acao === "enviar" ? "loja:" + idem : null;
  const envioAnterior = () => c.env.DB.prepare("SELECT id, erp_numero FROM pedidos WHERE canal='loja_b2b' AND idem = ? AND created_at >= datetime('now','-10 minutes') AND COALESCE(erp_sync_status,'') NOT IN ('rascunho','cancelado') ORDER BY created_at DESC LIMIT 1")
    .bind(idem).first<{ id: string; erp_numero: number | null }>();
  if (travaEnvio) {
    const ex = await envioAnterior();
    if (ex) return c.json({ ok: true, duplicado: true, pedido_id: ex.id, erp_numero: ex.erp_numero });
  }

  // 2) resolve as chaves do Syntech (TAMANHO código + COD_COR) por item, via erp_produtos.
  const refs = [...new Set(itensIn.map((i) => String(i.cod || "").trim()).filter(Boolean))];
  const mapProd = new Map<string, { cores: CorErp[]; tamanhos: TamErp[] }>();
  for (const ref of refs) {
    const row = await c.env.DB.prepare("SELECT cores, tamanhos FROM erp_produtos WHERE ref = ?").bind(ref)
      .first<{ cores: string | null; tamanhos: string | null }>();
    if (row) {
      let cores: CorErp[] = [], tamanhos: TamErp[] = [];
      try { const a = JSON.parse(row.cores || "[]"); if (Array.isArray(a)) cores = a; } catch { /* ignora */ }
      try { const a = JSON.parse(row.tamanhos || "[]"); if (Array.isArray(a)) tamanhos = a; } catch { /* ignora */ }
      mapProd.set(ref, { cores, tamanhos });
    }
  }

  type Resolvido = { ref: string; nome: string; grupo: string; medida: string; erp_tamanho: string; corNome: string; cod_cor: number | null; qtd: number; preco: number };
  const resolvidos: Resolvido[] = [];
  const cad = await carregarCores(c.env); // regra única de cor (src/cores-kit)
  const erros: string[] = [];
  for (const it of itensIn) {
    const ref = String(it.cod || "").trim();
    const qtd = Math.max(0, Math.trunc(Number(it.qtd) || 0));
    const preco = Math.round((Number(it.preco) || 0) * 100) / 100;
    if (!ref || qtd <= 0) continue;
    const medida = String(it.medida || "").trim();
    const corNome = String(it.corNome || "").trim();
    const p = mapProd.get(ref);
    let erp_tamanho = medida; let cod_cor: number | null = null;
    if (p) {
      const tam = p.tamanhos.find((t) => norm(t.medida) === norm(medida) || norm(t.tamanho) === norm(medida));
      if (tam && (tam.tamanho || tam.medida)) erp_tamanho = String(tam.tamanho || tam.medida).trim();
      // Kit: o "medida" exibido é a composição (texto longo) e NÃO bate com o código do
      // Syntech. Usa o código real do 1º tamanho do produto (ex.: "UN") — nunca o texto longo
      // (senão a coluna TAMANHO do Syntech estoura: erro -303 string truncation).
      else if (p.tamanhos[0] && (p.tamanhos[0].tamanho || p.tamanhos[0].medida)) {
        erp_tamanho = String(p.tamanhos[0].tamanho || p.tamanhos[0].medida).trim();
      }
      cod_cor = cad.codigo(ref, corNome);
    } else {
      erros.push(`Produto ${ref} não encontrado no catálogo do ERP.`);
    }
    // Produto SEM tamanho no Syntech (ex.: exclusivo CL1090-C): a medida mostrada vem da descrição, mas o código de tamanho enviado
    // ao Syntech continua vazio, como sempre foi (a medida da descrição NUNCA vai para a coluna TAMANHO).
    if (p && !p.tamanhos.length) erp_tamanho = "";
    // Segurança final: a coluna TAMANHO do Syntech é curta — nunca envia algo longo.
    if (erp_tamanho.length > 10) erp_tamanho = erp_tamanho.slice(0, 10);
    if (cod_cor == null && p) erros.push(`Cor "${corNome}" do produto ${ref} não encontrada.`);
    resolvidos.push({ ref, nome: String(it.nome || ref), grupo: String(it.grupo || ""), medida, erp_tamanho, corNome, cod_cor, qtd, preco });
  }
  if (!resolvidos.length) return c.json({ erro: "sem_itens_validos", msg: "Não há itens válidos no pedido." }, 400);
  const visao = await pessoaDaSessao(c.env, sess);
  const bloqueio = await bloqueioDeCompra(c.env, visao, cli.id, resolvidos.map((r) => r.ref));
  if (bloqueio) return c.json({ erro: bloqueio.erro, msg: bloqueio.msg }, bloqueio.status);
  // Se faltou identificar a cor/produto de algum item, NÃO grava (evita pedido errado no Syntech).
  if (erros.length) return c.json({ erro: "mapeamento_incompleto", msg: "Alguns itens não puderam ser identificados automaticamente. Fale com a Big Tricot.", detalhe: [...new Set(erros)] }, 422);

  const foraLinha = await conferirForaDeLinha(c.env, visao, cli.id, resolvidos.map((r) => ({ ref: r.ref, cor: r.corNome, tam: r.erp_tamanho, qtd: r.qtd })), String(pedidoEditar || ""));
  if (foraLinha.faltas.length) return c.json({ erro: "sem_estoque", msg: MSG_SEM_ESTOQUE_FL, faltas: foraLinha.faltas }, 409);

  // PREÇO AUTORITATIVO — o servidor RECALCULA o preço pela região do cliente, nunca confia no
  // it.preco que veio do navegador (senão dá pra mandar um preço menor e fraudar). Reusa o mesmo
  // catálogo da loja (gerarCatalogoSite: sul/norte por linha/tamanho, já com desconto EL). Se não
  // achar o item (ex.: kit/sob encomenda sem mapeamento), mantém o preço do cliente e segue — não
  // quebra o checkout — e registra pra gente ver.
  const regiaoCli = regiaoDoCliente(cli.loja_regiao, cli.uf);
  // Medida normalizada: tolera "55 × 35" / "55X35" / "55x35" (×/x/espaço/pontuação).
  const normMed = (s: unknown) => String(s ?? "").toLowerCase().replace(/[×]/g, "x").replace(/[^a-z0-9]/g, "");
  let precoReprecificados = 0, precoNaoAchados = 0;
  try {
    const catal = await gerarCatalogoSite(c.env, visao);
    const medDoTam = new Map<string, string>();
    for (const t of (catal.banco_tamanhos || [])) medDoTam.set(String(t.id), String(t.medida || t.nome || ""));
    type LinhaCat = { cod?: string; id_tamanho?: string; sul?: number; norte?: number };
    type ProdCat = { grupos?: { linhas?: LinhaCat[] }[] };
    const precoMap = new Map<string, { sul: number; norte: number }>();
    for (const p of (catal.produtos as ProdCat[]) || []) {
      for (const g of (p.grupos || [])) for (const l of (g.linhas || [])) {
        const med = medDoTam.get(String(l.id_tamanho || "")) || "";
        precoMap.set(norm(l.cod) + "|" + normMed(med), { sul: Number(l.sul) || 0, norte: Number(l.norte) || 0 });
      }
    }
    for (const r of resolvidos) {
      const srv = precoMap.get(norm(r.ref) + "|" + normMed(r.medida));
      const pc = srv ? (regiaoCli === "norte" ? srv.norte : srv.sul) : 0;
      if (pc > 0) { r.preco = Math.round(pc * 100) / 100; precoReprecificados++; } else precoNaoAchados++;
    }
  } catch (e) { console.log("preço servidor: catálogo falhou —", (e as Error)?.message); }
  if (precoNaoAchados) console.log(`preço servidor: ${precoReprecificados} reprecificado(s), ${precoNaoAchados} mantido(s) do cliente (não achados no catálogo)`);

  const total = Math.round(resolvidos.reduce((s, r) => s + r.qtd * r.preco, 0) * 100) / 100;

  // 3) grava o pedido (canal loja_b2b, fora da produção).
  //   - rascunho  (acao='espera'): erp_sync_status='rascunho' → a ponte NUNCA puxa. loja_fase='em_espera'.
  //   - enviado   (acao='enviar'): erp_sync_status='pendente'. loja_fase='enviado' quando é rep.
  //     Pedido de rep sempre fica erp_liberado=0 → espera a Big aprovar (a query da ponte respeita isso).
  const ehEspera = acao === "espera";
  const syncStatus = ehEspera ? "rascunho" : (repConf ? "conferencia" : "pendente");
  const lojaFase = ehRep ? (ehEspera ? "em_espera" : "enviado") : (repConf ? "conferencia" : null);
  const pedidoId = pedidoEditar || uid();

  // RESERVA DE ESTOQUE (Etapa 1 + trava atômica da Etapa 7) — o carrinho é o próprio pedido.
  // TANTO o rascunho ('espera') QUANTO o envio ('enviar') reservam as peças físicas. A trava é
  // ATÔMICA: cada peça entra por INSERT condicional (SALDO − reservas de OUTROS, reavaliado no
  // momento da escrita dentro da transação do batch) — dois pedidos disputando a última unidade
  // nunca reservam além do saldo. Peça SOB ENCOMENDA passa sem travar. Confere DEPOIS do batch;
  // se faltou, desfaz (libera a reserva e, em pedido novo, apaga o pedido) e recusa (409).
  // INTERRUPTOR "reservas_ativo": desligado (padrão) → NÃO reserva estoque nem abre a janela de 12h.
  // O pedido é salvo igual (itens, prazo, PDF); só a reserva deixa de acontecer. Reservas já criadas
  // por OUTROS pedidos não são tocadas. Ligado → trava atômica da Etapa 7, exatamente como antes.
  const reservarEstoque = !teste && (await flagLigado(c.env, FLAG_RESERVAS));
  let reservaStmts: D1PreparedStatement[] = [];
  let alvo: Awaited<ReturnType<typeof montarReservaAtomica>>["alvo"] = [];
  if (reservarEstoque) {
    const rr = await montarReservaAtomica(c.env, pedidoId, resolvidos.map((r) => ({ ref: r.ref, cor: r.corNome, tam: r.erp_tamanho, qtd: r.qtd, doEstoque: foraLinha.marcar.includes(r.ref.trim().toLowerCase()) })));
    reservaStmts = rr.stmts; alvo = rr.alvo;
  }
  // JANELA DE 12h = FLUXO DO CARRINHO: vale para QUALQUER carrinho com itens (Edição Limitada, kit
  // OU produto normal — Polisoft/Soft etc.). Só ED/KT travam estoque (as peças em 'alvo'), mas TODO
  // carrinho ganha janela + contador e ESVAZIA ao vencer (expirarCarrinhosVencidos já apaga o
  // rascunho inteiro). Continua sob o interruptor reservas_ativo: desligado (padrão produção) → sem
  // janela nenhuma. 'alvo' permanece restrito às peças que controlam estoque.
  // Pedido DEVOLVIDO pelo PCP para ajuste: não ganha janela/vencimento (nunca é apagado sozinho).
  const devolvido = pedidoEditar && ehRep ? await devolucaoAberta(c.env, pedidoEditar) : null;
  const abrirJanela = reservarEstoque && resolvidos.length > 0 && !devolvido;
  const reservaResp = ehRep ? "rep" : "cliente";
  // PROTEÇÃO NOTURNA (Etapa 1): o vencimento base é agora+12h; se cair de madrugada (20h–8h SP), o
  // vencimento EFETIVO vai para as 10h da manhã seguinte. Calculado no SERVIDOR (fuso SP) e gravado
  // como texto UTC. A janela conta enquanto o rascunho estiver ativo e NÃO reinicia ao editar o
  // carrinho (COALESCE preserva início/efetivo/original/flag). Sem itens ou interruptor off → NULL.
  // Validade do carrinho/reserva em MINUTOS (padrão 720 = 12h). Ajustável pela tela de Configurações
  // (chave 'reserva_janela_minutos') para testar rápido e depois voltar ao normal, sem deploy.
  const jmRow = await c.env.DB.prepare("SELECT valor FROM config WHERE chave='reserva_janela_minutos' LIMIT 1").first<{ valor: string | null }>().catch(() => null);
  const janelaMin = (() => { const n = Math.trunc(Number(jmRow?.valor)); return Number.isFinite(n) && n > 0 ? n : 720; })();
  const jw = calcularJanela12h(Date.now(), janelaMin);
  const janelaUpd = abrirJanela
    ? "reserva_responsavel=COALESCE(reserva_responsavel, ?), reserva_iniciada_em=COALESCE(reserva_iniciada_em, datetime('now')), reserva_expira_em=COALESCE(reserva_expira_em, ?), reserva_expira_original=COALESCE(reserva_expira_original, ?), reserva_noturna=CASE WHEN reserva_expira_em IS NULL THEN ? ELSE reserva_noturna END"
    : "reserva_responsavel=NULL, reserva_iniciada_em=NULL, reserva_expira_em=NULL, reserva_expira_original=NULL, reserva_noturna=0";

  const stmts: D1PreparedStatement[] = [];
  if (pedidoEditar) {
    // Atualiza o rascunho existente: troca os dados e substitui os itens.
    const sqlUpd = `UPDATE pedidos SET cliente_nome=?, vendedor=?, valor_total=?, erp_sync_status=?, loja_fase=?,
         loja_cod_prazo=?, loja_forma_desc=?, observacao=?, data_pedido=datetime('now'), ${janelaUpd} WHERE id=? AND canal='loja_b2b'`;
    const bindsUpd = abrirJanela
      ? [cli.nome || "SEM CLIENTE", vendedor, total, syncStatus, lojaFase, codPrazo, formaDesc, observacao, reservaResp, jw.expira, jw.original, jw.noturna, pedidoEditar]
      : [cli.nome || "SEM CLIENTE", vendedor, total, syncStatus, lojaFase, codPrazo, formaDesc, observacao, pedidoEditar];
    stmts.push(c.env.DB.prepare(sqlUpd).bind(...bindsUpd));
    stmts.push(c.env.DB.prepare("DELETE FROM pedido_itens WHERE pedido_id=?").bind(pedidoEditar));
  } else {
    const janelaVals = abrirJanela ? "datetime('now'), ?, ?, ?, ?" : "NULL, NULL, NULL, 0, NULL";
    const sqlIns = `INSERT INTO pedidos (id, cliente_nome, cliente_id, cliente_cnpj, vendedor, tipo, status, canal, valor_total,
         erp_sync_status, erp_liberado, loja_fase, loja_cod_prazo, loja_forma_desc, observacao, idem,
         reserva_iniciada_em, reserva_expira_em, reserva_expira_original, reserva_noturna, reserva_responsavel, data_pedido, created_at)
       VALUES (?, ?, ?, ?, ?, 'pedido', 'aguardando_aprovacao', 'loja_b2b', ?, ?, 0, ?, ?, ?, ?, ?, ${janelaVals}, datetime('now'), datetime('now'))`;
    const bindsIns = [pedidoId, cli.nome || "SEM CLIENTE", cli.id, cnpjDig, vendedor, total, syncStatus, lojaFase, codPrazo, formaDesc, observacao, idem];
    if (abrirJanela) bindsIns.push(jw.expira, jw.original, jw.noturna, reservaResp);
    stmts.push(c.env.DB.prepare(sqlIns).bind(...bindsIns));
  }
  for (const r of resolvidos) {
    stmts.push(c.env.DB.prepare(
      `INSERT INTO pedido_itens (id, pedido_id, produto, ref, cor_grade, cod_cor, tamanho, erp_tamanho, qtd, valor_unit, parte)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unico')`
    ).bind(uid(), pedidoId, r.nome, r.ref, r.corNome, r.cod_cor, r.medida, r.erp_tamanho, r.qtd, r.preco));
  }
  stmts.push(...marcarDeEstoque(c.env, pedidoId, foraLinha.marcar));
  stmts.push(c.env.DB.prepare("UPDATE pedidos SET data_entrega=? WHERE id=? AND canal='loja_b2b'").bind(dataEntrega, pedidoEditar || pedidoId));
  if (repConf) stmts.push(c.env.DB.prepare("UPDATE pedidos SET rep_resp_id=?, rep_conf_fase='aguardando', rep_aviso_em=NULL, reserva_perdida_em=NULL, rep_conf_em=NULL WHERE id=? AND canal='loja_b2b'").bind(repConf.id, pedidoId));
  for (const s of reservaStmts) stmts.push(s); // reserva as peças ATOMICAMENTE junto com o pedido
  // rascunho automático que chega atrasado não pode desfazer um envio: se o pedido já saiu do rascunho,
  // esta gravação duplica a própria chave e o banco desfaz o lote inteiro.
  if (pedidoEditar) stmts.unshift(c.env.DB.prepare("INSERT INTO chaves_operacao (chave) SELECT 'ja-enviado:' || id FROM pedidos, (SELECT 1 UNION ALL SELECT 2) WHERE id=? AND COALESCE(erp_sync_status,'')<>'rascunho'").bind(pedidoEditar));
  // dois envios ao mesmo tempo: o segundo bate na chave e o banco desfaz o lote inteiro
  if (travaEnvio) stmts.unshift(
    c.env.DB.prepare("DELETE FROM chaves_operacao WHERE chave=? AND criado_em < datetime('now','-10 minutes')").bind(travaEnvio),
    c.env.DB.prepare("INSERT INTO chaves_operacao (chave) VALUES (?)").bind(travaEnvio),
  );
  try { await c.env.DB.batch(stmts); }
  catch (e) {
    if (!String(e).includes("chaves_operacao")) throw e;
    if (pedidoEditar) return c.json({ erro: "pedido_travado", msg: "Esse pedido já foi enviado e está travado. Peça liberação à Big Tricot." }, 409);
    const ex = await envioAnterior();
    return ex ? c.json({ ok: true, duplicado: true, pedido_id: ex.id, erp_numero: ex.erp_numero })
      : c.json({ erro: "envio_em_andamento", msg: "Este pedido acabou de ser enviado. Confira em Meus pedidos antes de enviar de novo." }, 409);
  }

  // Confere o que REALMENTE ficou reservado (a trava condicional pode ter barrado peças sem saldo).
  const faltas = alvo.length ? await faltasDaReserva(c.env, pedidoId, alvo) : [];
  if (faltas.length) {
    if (travaEnvio) await c.env.DB.prepare("DELETE FROM chaves_operacao WHERE chave=?").bind(travaEnvio).run();
    // desfaz: pedido NOVO → apaga tudo; EDIÇÃO → solta a reserva e zera a janela (o carrinho é
    // revertido no navegador e re-sincronizado). Nunca deixa reserva acima do saldo.
    if (pedidoEditar) {
      await c.env.DB.batch([
        c.env.DB.prepare("DELETE FROM erp_reserva WHERE pedido_id=?").bind(pedidoId),
        c.env.DB.prepare("UPDATE pedidos SET reserva_iniciada_em=NULL, reserva_expira_em=NULL, reserva_responsavel=NULL WHERE id=? AND canal='loja_b2b'").bind(pedidoId),
        ...(devolvido ? [c.env.DB.prepare("UPDATE pedidos SET erp_sync_status='rascunho', loja_fase='em_espera' WHERE id=? AND canal='loja_b2b'").bind(pedidoId)] : []),
      ]);
    } else {
      await c.env.DB.batch([
        c.env.DB.prepare("DELETE FROM erp_reserva WHERE pedido_id=?").bind(pedidoId),
        c.env.DB.prepare("DELETE FROM pedido_itens WHERE pedido_id=?").bind(pedidoId),
        c.env.DB.prepare("DELETE FROM pedidos WHERE id=? AND canal='loja_b2b'").bind(pedidoId),
      ]);
    }
    return c.json({
      erro: "sem_estoque",
      msg: "Alguns itens não têm estoque suficiente no momento. Ajuste as quantidades e tente novamente.",
      faltas,
    }, 409);
  }

  if (devolvido && !ehEspera) await encerrarDevolucao(c.env, pedidoId, "reenviado").run(); // o ajuste voltou para o PCP

  // Aviso ao representante (portal + WhatsApp). Carimbo atômico evita aviso duplicado em reenvio.
  if (repConf && !teste) {
    const aviso = avisarRepPedidoRecebido(c.env, pedidoId).catch(() => {});
    try { c.executionCtx.waitUntil(aviso); } catch { await aviso; }
  }
  const msg = repConf
    ? "Pedido enviado ao seu representante, " + repConf.nome + ", para conferência. Depois que ele confirmar, o pedido segue para a Big Tricot."
    : devolvido && !ehEspera
    ? "Pedido ajustado enviado! A Big Tricot vai conferir."
    : ehEspera
    ? "Pedido salvo em espera. Você pode gerar o PDF e enviar ao cliente quando quiser."
    : ehRep
      ? "Pedido enviado! Aguardando a Big Tricot aprovar para entrar no Syntech."
      : "Pedido recebido! Ele será enviado para a Big Tricot (Syntech) e confirmado em breve.";
  return c.json({
    ok: true,
    pedido_id: pedidoId,
    cliente: cli.nome,
    itens: resolvidos.length,
    pecas: resolvidos.reduce((s, r) => s + r.qtd, 0),
    total,
    fase: lojaFase,
    msg,
  }, 201);
});

// DISPONIBILIDADE AO VIVO (Etapa 1) — devolve o MESMO mapa de estoque que o catálogo usa
// (saldo do Syntech − TODAS as reservas ativas, inclusive os carrinhos em rascunho). A loja
// chama isto de tempos em tempos (e ao focar a aba) pra refletir na hora as reservas de
// outros clientes: a última unidade some das opções assim que alguém a coloca no carrinho.
// Só LÊ — não reserva nada. Nunca derruba a loja (em erro, devolve vazio).
// Versão atual da página da loja (público, sem dados): a página aberta compara com a dela e se atualiza.
loja.get("/versao", (c) => { c.header("Cache-Control", "no-store"); return c.json({ build: LOJA_BUILD }); });

loja.get("/disponibilidade", async (c) => {
  // SÓ com sessão: o estoque NÃO vai mais no HTML público — quem não está logado não vê saldo.
  const sess = await sessaoLoja(c);
  if (!sess) return c.json({ ok: false, itens: {} }, 401);
  try {
    await expirarCarrinhosVencidos(c.env).catch(() => 0); // solta carrinhos vencidos antes de medir
    const cat = await gerarCatalogoSite(c.env, await pessoaDaSessao(c.env, sess));
    return c.json({ ok: true, atualizadoMs: cat.estoque.atualizadoMs, itens: cat.estoque.itens });
  } catch {
    return c.json({ ok: false, itens: {} });
  }
});

// PREÇOS DO CLIENTE — o preço NÃO vem mais no HTML público (qualquer um via as duas regiões no
// código-fonte). A loja busca aqui, SÓ com sessão, e recebe apenas o preço da região do cliente
// (rep recebe a referência = sul). Chave por linha = "cod|id_tamanho" → { p: preço, p0: preço
// cheio p/ o riscado da Edição Limitada }. Cliente em análise/bloqueado recebe mapa vazio.
loja.get("/precos", async (c) => {
  const sess = await sessaoLoja(c);
  if (!sess) return c.json({ erro: "nao_autorizado", relogar: true, precos: {} }, 401);
  let regiao: "sul" | "norte" = "sul";
  if (sess.tipo === "cliente") {
    const cli = await c.env.DB.prepare(
      "SELECT loja_regiao, uf, COALESCE(codigo_erp,'') AS codigo_erp, COALESCE(rep_codigo,'') AS rep_codigo, COALESCE(representante,'') AS representante, COALESCE(loja_status,'') AS loja_status, COALESCE(bloqueado,0) AS bloqueado FROM clientes " +
      "WHERE REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-',''),' ','') = ? LIMIT 1"
    ).bind(sess.ref).first<{ loja_regiao: string | null; uf: string | null; codigo_erp: string; rep_codigo: string; representante: string; loja_status: string; bloqueado: number }>();
    // Só cliente liberado (e não bloqueado) vê preço.
    if (!cli || Number(cli.bloqueado) === 1 || !clienteLiberado(cli.codigo_erp, cli.loja_status, cli.rep_codigo, cli.representante)) {
      return c.json({ ok: true, regiao: "sul", precos: {} });
    }
    regiao = regiaoDoCliente(cli.loja_regiao, cli.uf);
  }
  // Rep é staff logado e atende clientes de qualquer região → recebe AS DUAS (p/p0 = sul,
  // pn/pn0 = norte). Cliente recebe SÓ a região dele (só p/p0).
  const ehRep = sess.tipo === "rep";
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const precos: Record<string, { p: number; p0: number; pn?: number; pn0?: number }> = {};
  try {
    const doc = await gerarDocSite(c.env, await pessoaDaSessao(c.env, sess));
    const normais = Array.isArray(doc.produtos) ? (doc.produtos as unknown[]) : [];
    const elDoc = doc.edicao_limitada as { produtos?: unknown[] } | undefined;
    const limitada = elDoc && Array.isArray(elDoc.produtos) ? elDoc.produtos : [];
    type L = { cod?: string; id_tamanho?: string; sul?: number; norte?: number; sul0?: number; norte0?: number };
    for (const p of [...normais, ...limitada] as { grupos?: { linhas?: L[] }[] }[]) {
      for (const g of (p.grupos || [])) for (const l of (g.linhas || [])) {
        const sul = Number(l.sul) || 0, sul0 = Number(l.sul0 ?? l.sul) || 0;
        const norte = Number(l.norte) || 0, norte0 = Number(l.norte0 ?? l.norte) || 0;
        const key = String(l.cod) + "|" + String(l.id_tamanho || "");
        if (ehRep) precos[key] = { p: r2(sul), p0: r2(sul0), pn: r2(norte), pn0: r2(norte0) };
        else if (regiao === "norte") precos[key] = { p: r2(norte), p0: r2(norte0) };
        else precos[key] = { p: r2(sul), p0: r2(sul0) };
      }
    }
  } catch { /* vazio em erro — não derruba a loja */ }
  return c.json({ ok: true, regiao: ehRep ? "rep" : regiao, precos });
});

// STATUS DA RESERVA DO CARRINHO (Etapa 2) — fonte de verdade do PRAZO. Varre os vencidos e
// devolve, pro dono do carrinho, se a janela está ativa, QUANDO expira e QUE HORAS são no
// servidor (agora) — a loja corrige o relógio do navegador por esse 'agora'. Pedido já enviado
// (sync != rascunho) devolve enviado=true: contagem encerrada, peças seguem reservadas.
loja.get("/carrinho-status", async (c) => {
  await expirarCarrinhosVencidos(c.env).catch(() => 0);
  const agora = Date.now();
  const pid = String(c.req.query("pedido_id") || "").trim().slice(0, 40);
  if (!pid) return c.json({ ok: true, existe: false, ativo: false, agora });
  const row = await c.env.DB.prepare(
    "SELECT p.id, COALESCE(p.erp_sync_status,'') AS sync, p.reserva_expira_em AS exp, p.reserva_iniciada_em AS ini, COALESCE(p.reserva_prorrogacoes,0) AS prorr, COALESCE(p.vendedor,'') AS vend, COALESCE(cl.cnpj,'') AS cnpj " +
    "FROM pedidos p LEFT JOIN clientes cl ON cl.id=p.cliente_id WHERE p.id=? AND p.canal='loja_b2b' LIMIT 1"
  ).bind(pid).first<{ id: string; sync: string; exp: string | null; ini: string | null; prorr: number; vend: string; cnpj: string }>();
  if (!row) return c.json({ ok: true, existe: false, ativo: false, agora }); // foi esvaziado (expirou/limpou)
  // Dono vem da SESSÃO (cookie), não da URL: cliente pelo CNPJ da sessão, rep pelo nome da sessão.
  const s = await sessaoLoja(c);
  const cnpjDig = s?.tipo === "cliente" ? s.ref : "";
  const vendedor = s?.tipo === "rep" ? String(s.nome || "").trim() : "";
  const donoOk = vendedor
    ? row.vend.trim().toLowerCase() === vendedor.toLowerCase()
    : (cnpjDig.length >= 11 && soDigitos(row.cnpj) === cnpjDig);
  if (!donoOk) return c.json({ ok: true, existe: true, ativo: false, agora }); // não revela a janela a terceiros
  if (row.sync !== "rascunho") return c.json({ ok: true, existe: true, enviado: true, ativo: false, agora });
  const exp = row.exp ? new Date(String(row.exp).replace(" ", "T") + "Z").getTime() : null;
  const restante = exp != null ? Math.max(0, exp - agora) : null;
  const ehRep = !!row.vend;
  // A prorrogação é solicitada EXCLUSIVAMENTE pelo WhatsApp — a tela NÃO oferece opções nem botões.
  // O carrinho mostra apenas o contador (restante_ms/expira_em) calculado pelo servidor.
  return c.json({ ok: true, existe: true, ativo: exp != null, expira_em: exp, restante_ms: restante, agora, eh_rep: ehRep, prorrogacoes: Number(row.prorr) || 0 });
});

// PRORROGAÇÃO PELA TELA — REMOVIDA. A prorrogação passa a ser solicitada EXCLUSIVAMENTE pelo
// WhatsApp (uma única vez, +6h), tratada em reserva-avisos.ts (tratarRespostaProrrogacao).

// LIMPAR CARRINHO (Etapa 1) — quando o carrinho fica VAZIO, solta a reserva na hora: apaga a
// reserva + o rascunho (carrinho) daquele dono. Só mexe no que é 'rascunho' da loja e confere
// a posse (cliente pelo CNPJ ou representante pelo nome). Nunca toca em pedido já enviado.
loja.post("/carrinho-limpar", async (c) => {
  let b: { cnpj?: string; pedido_id?: string; vendedor?: string } = {};
  try { b = await c.req.json(); } catch { return c.json({ ok: true }); }
  const pid = String(b.pedido_id || "").trim().slice(0, 40);
  if (!pid) return c.json({ ok: true }); // nada pra limpar
  const s = await sessaoLoja(c);
  const cnpjDig = s?.tipo === "cliente" ? s.ref : "";
  const vendedor = s?.tipo === "rep" ? String(s.nome || "").trim() : "";
  const ped = await c.env.DB.prepare(
    "SELECT p.id, COALESCE(p.erp_sync_status,'') AS sync, COALESCE(p.vendedor,'') AS vend, COALESCE(cl.cnpj,'') AS cnpj " +
    "FROM pedidos p LEFT JOIN clientes cl ON cl.id=p.cliente_id WHERE p.id=? AND p.canal='loja_b2b' LIMIT 1"
  ).bind(pid).first<{ id: string; sync: string; vend: string; cnpj: string }>();
  if (!ped) return c.json({ ok: true });               // pedido não existe mais
  if (ped.sync !== "rascunho") return c.json({ ok: true }); // já foi enviado → não mexe
  if (await devolucaoAberta(c.env, pid)) return c.json({ ok: true, mantido: true }); // devolvido pelo PCP: o carrinho vazio não apaga
  const donoOk = vendedor
    ? ped.vend.trim().toLowerCase() === vendedor.toLowerCase()
    : (cnpjDig.length >= 11 && soDigitos(ped.cnpj) === cnpjDig);
  if (!donoOk) return c.json({ erro: "nao_dono" }, 403);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM erp_reserva WHERE pedido_id=?").bind(pid),
    c.env.DB.prepare("DELETE FROM pedido_itens WHERE pedido_id=?").bind(pid),
    c.env.DB.prepare("DELETE FROM pedidos WHERE id=? AND canal='loja_b2b' AND COALESCE(erp_sync_status,'')='rascunho'").bind(pid),
  ]);
  return c.json({ ok: true });
});

// Formas de pagamento (prazos do Syntech) — o rep escolhe uma antes de enviar o pedido.
// Formas de pagamento LIBERADAS pra um cliente. Ordem: as marcadas pra ele → as do REPRESENTANTE dele (regra geral da carteira)
// → a forma única do cadastro dele → nenhuma (lista vazia). Rep INTERNO (equipe da Big usando conta de representante)
// não tem regra geral: cada cliente dele é avaliado caso a caso.
async function prazosDoCliente(env: Env, cnpjDig: string): Promise<string[]> {
  const r = await env.DB.prepare(
    "SELECT COALESCE(c.loja_prazos,'') AS lista, COALESCE(c.loja_cod_prazo,'') AS unica, " +
    "(SELECT COALESCE(r.loja_prazos,'') FROM representantes r WHERE COALESCE(r.ativo,1)=1 AND COALESCE(r.interno,0)=0 AND COALESCE(r.ve_exclusivos,0)=0 AND ((COALESCE(r.codigo_erp,'')<>'' AND c.rep_codigo=r.codigo_erp) OR (COALESCE(c.rep_codigo,'')='' AND TRIM(LOWER(COALESCE(c.representante,'')))=TRIM(LOWER(r.nome)))) ORDER BY (COALESCE(r.loja_prazos,'')<>'') DESC LIMIT 1) AS do_rep " +
    "FROM clientes c WHERE REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(c.cnpj,''),'.',''),'/',''),'-',''),' ','') = ? LIMIT 1"
  ).bind(cnpjDig).first<{ lista: string; unica: string; do_rep: string | null }>().catch(() => null);
  const quebra = (s: string | null | undefined) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean);
  const proprias = quebra(r?.lista), doRep = quebra(r?.do_rep);
  return proprias.length ? proprias : doRep.length ? doRep : r?.unica ? [String(r.unica).trim()] : [];
}

// Equipe (admin que usa conta de representante / vendedor interno) marca, ANTES de enviar o catálogo, quais formas de pagamento o cliente vê.
async function equipeDaSessao(c: Parameters<typeof sessaoLoja>[0]): Promise<boolean> {
  const sess = await sessaoLoja(c);
  if (!sess || sess.tipo !== "rep") return false;
  return await sessaoEhInterna(c.env, sess);
}
loja.get("/rep-cliente-formas", async (c) => {
  if (!(await equipeDaSessao(c))) return c.json({ ok: false, msg: "sem_permissao" }, 403);
  const id = String(c.req.query("id") || "").trim();
  const cli = await c.env.DB.prepare("SELECT COALESCE(loja_prazos,'') AS lista, COALESCE(cnpj,'') AS cnpj FROM clientes WHERE id=? LIMIT 1").bind(id).first<{ lista: string; cnpj: string }>().catch(() => null);
  if (!cli) return c.json({ ok: false, msg: "cliente_nao_encontrado" }, 404);
  const { results } = await c.env.DB.prepare("SELECT codigo, descricao FROM erp_prazos ORDER BY CAST(codigo AS INTEGER), codigo").all<{ codigo: string; descricao: string }>();
  const proprias = cli.lista.split(",").map((x) => x.trim()).filter(Boolean);
  const efetivas = await prazosDoCliente(c.env, cli.cnpj.replace(/\D/g, ""));
  return c.json({ ok: true, prazos: results || [], marcados: proprias, efetivas, da_carteira: !proprias.length && efetivas.length > 0 });
});
loja.post("/rep-cliente-formas", async (c) => {
  if (!(await equipeDaSessao(c))) return c.json({ ok: false, msg: "sem_permissao" }, 403);
  const b = await c.req.json<{ id?: string; prazos?: string[] }>().catch(() => ({} as { id?: string; prazos?: string[] }));
  const validos = new Set(((await c.env.DB.prepare("SELECT codigo FROM erp_prazos").all<{ codigo: string }>()).results || []).map((r) => String(r.codigo).trim()));
  const lista = [...new Set((Array.isArray(b.prazos) ? b.prazos : []).map((x) => String(x).trim()).filter((x) => validos.has(x)))];
  const r = await c.env.DB.prepare("UPDATE clientes SET loja_prazos=?, loja_cod_prazo=? WHERE id=?").bind(lista.join(",") || null, lista[0] || null, String(b.id || "")).run();
  if (!r.meta.changes) return c.json({ ok: false, msg: "cliente_nao_encontrado" }, 404);
  return c.json({ ok: true, prazos: lista });
});

loja.get("/prazos", async (c) => {
  // Só com sessão (o rep usa isso pra montar o pedido): não expõe as formas de pagamento ao público.
  const sess = await sessaoLoja(c);
  if (!sess) return c.json([], 401);
  const { results } = await c.env.DB.prepare(
    "SELECT codigo, descricao, juros FROM erp_prazos ORDER BY CAST(codigo AS INTEGER), codigo"
  ).all<{ codigo: string; descricao: string; juros: number | null }>();
  // Cliente vê SÓ as formas liberadas pra ele. O representante continua vendo todas (ele monta e ajusta o pedido).
  if (sess.tipo === "cliente") {
    const liberadas = new Set(await prazosDoCliente(c.env, sess.ref));
    return c.json((results || []).filter((p) => liberadas.has(String(p.codigo).trim())));
  }
  return c.json(results || []);
});

// Dono do pedido, pela SESSÃO: cliente só o próprio pedido; representante só os pedidos que ele fez.
const donoDoPdf = (s: { tipo: string; ref: string; nome: string | null }, p: { cliente_cnpj: string | null; vendedor: string | null }) =>
  s.tipo === "cliente" ? soDigitos(p.cliente_cnpj) === s.ref : String(p.vendedor || "").trim().toLowerCase() === String(s.nome || "").trim().toLowerCase();

// Nome do arquivo do PDF: "Pedido #NÚMERO - Cliente.pdf" (sem caracteres proibidos em nome de arquivo).
const nomeArquivoPedido = (p: { id: string; cliente_nome?: string | null; erp_numero?: number | null }) => {
  const num = p.erp_numero ? String(p.erp_numero) : String(p.id).slice(0, 8).toUpperCase();
  const cli = String(p.cliente_nome || "").replace(/[\/:*?"<>|# -]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  return "Pedido #" + num + (cli ? " - " + cli : "") + ".pdf";
};

// LINK TEMPORÁRIO DO PDF: abrir o PDF numa janela nova (ex.: "Visualização" do app de Windows) não leva o login da loja.
// Aqui, com a sessão, o dono pede um link que vale 10 minutos e abre SOMENTE aquele pedido. Não serve como sessão (tipo 'pdf').
loja.post("/pedido-pdf/:id/link", async (c) => {
  const id = c.req.param("id");
  const s = await sessaoLoja(c);
  if (!s) return c.json({ erro: "nao_autorizado", relogar: true, msg: "Sua sessão expirou. Entre de novo para abrir o PDF." }, 401);
  const ped = await c.env.DB.prepare("SELECT id, cliente_nome, erp_numero, cliente_cnpj, vendedor FROM pedidos WHERE id=? AND canal='loja_b2b'").bind(id).first<{ id: string; cliente_nome: string | null; erp_numero: number | null; cliente_cnpj: string | null; vendedor: string | null }>();
  if (!ped) return c.json({ erro: "nao_encontrado", msg: "Pedido não encontrado." }, 404);
  if (!donoDoPdf(s, ped)) return c.json({ erro: "nao_autorizado", msg: "Esse pedido não é seu." }, 403);
  const chave = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
  await c.env.DB.prepare("INSERT INTO loja_sessoes (token, tipo, ref, nome, expira_em) VALUES (?, 'pdf', ?, NULL, datetime('now','+10 minutes'))").bind(chave, id).run();
  return c.json({ ok: true, url: "/api/loja/pedido-pdf/" + encodeURIComponent(id) + "/" + encodeURIComponent(nomeArquivoPedido(ped)) + "?k=" + chave, arquivo: nomeArquivoPedido(ped) });
});

// PDF do pedido (pro rep enviar ao cliente / cliente baixar). Escopado por CNPJ (dígitos).
loja.get("/pedido-pdf/:id/:arquivo?", async (c) => {
  const id = c.req.param("id");
  const chave = String(c.req.query("k") || "");
  const porLink = chave ? !!(await c.env.DB.prepare("SELECT 1 AS x FROM loja_sessoes WHERE token=? AND tipo='pdf' AND ref=? AND expira_em > datetime('now')").bind(chave, id).first().catch(() => null)) : false;
  const s = porLink ? null : await sessaoLoja(c);
  if (!porLink && !s) {
    return c.html('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:system-ui;padding:32px;color:#17253F"><h3>Não deu para abrir o PDF</h3><p>O link venceu ou a sua sessão terminou. Feche esta janela e clique no PDF de novo.</p>', 401, { "Cache-Control": "no-store" });
  }
  const ped = await c.env.DB.prepare(
    `SELECT p.id, p.cliente_nome, p.cliente_cnpj, p.vendedor, p.valor_total, p.created_at,
            COALESCE(p.loja_forma_desc,'') AS forma, COALESCE(p.observacao,'') AS obs,
            COALESCE(p.loja_fase,'') AS fase, COALESCE(p.erp_sync_status,'') AS sync,
            COALESCE(p.erp_liberado,0) AS liberado, p.erp_numero, COALESCE(p.aprovado_erp_em,'') AS aprovado,
            COALESCE(p.data_entrega,'') AS entrega
       FROM pedidos p WHERE p.id=? AND p.canal='loja_b2b'`
  ).bind(id).first<{ id: string; cliente_nome: string | null; cliente_cnpj: string | null; vendedor: string | null; valor_total: number | null; created_at: string | null; forma: string; obs: string; fase: string; sync: string; liberado: number; erp_numero: number | null; aprovado: string; entrega?: string }>();
  if (!ped) return c.json({ erro: "nao_encontrado" }, 404);
  if (s && !donoDoPdf(s, ped)) return c.json({ erro: "nao_autorizado" }, 403); // com link temporário o dono já foi conferido
  const { results: itensRaw } = await c.env.DB.prepare(
    "SELECT produto, ref, cor_grade, tamanho, qtd, valor_unit FROM pedido_itens WHERE pedido_id=? ORDER BY rowid"
  ).bind(id).all<{ produto: string | null; ref: string | null; cor_grade: string | null; tamanho: string | null; qtd: number | null; valor_unit: number | null }>();
  // Classifica igual ao PDF interno → cards agrupados por modelo+cor, com valores.
  const itensBase: ItemBase[] = (itensRaw || []).map((r) => ({
    produto: String(r.produto || ""), ref: r.ref || null, cor_grade: r.cor_grade || null,
    tamanho: r.tamanho || null, qtd: Number(r.qtd) || 0, parte: "unico", origem: null, valor_unit: Number(r.valor_unit) || 0,
  }));
  const mcat = await c.env.DB.prepare(
    "SELECT nome, parte, composicao, ref, tassel_peseira, tassel_almofada, pronta_entrega FROM modelos"
  ).all<{ nome: string; parte: number; composicao: string | null; ref: string | null; tassel_peseira: number | null; tassel_almofada: number | null }>();
  const blocos = agrupar(itensBase, criarCatalogo(mcat.results));
  const emissao = (() => { const m = String(ped.created_at || "").match(/(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : ""; })();
  const cnpjFmt = (() => { const d2 = soDigitos(ped.cliente_cnpj); return d2.length === 14 ? d2.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : (ped.cliente_cnpj || ""); })();
  // Fotos reais das cores do pedido + WhatsApp da Big pro rodapé + situação do pedido.
  const cores = await coresLojaPdf(c.env, (itensRaw || []).map((r) => String(r.cor_grade || "")));
  let whatsapp = "";
  try {
    const w = await c.env.DB.prepare("SELECT valor FROM config WHERE chave IN ('loja_whatsapp','numero_whatsapp') ORDER BY CASE chave WHEN 'loja_whatsapp' THEN 0 ELSE 1 END LIMIT 1").first<{ valor: string | null }>();
    whatsapp = String(w?.valor || "").replace(/\D/g, "");
  } catch { whatsapp = ""; }
  // "enviado" no Syntech = recebido, AGUARDANDO a Big aprovar. Só vira "Aprovado" quando o pedido
  // aprovado RETORNA da integração (aprovado_erp_em preenchido). Antes mostrava "Aprovado" cedo demais.
  const aprovadoDeVerdade = !!String(ped.aprovado || "").trim();
  const nSuf = ped.erp_numero ? " · nº " + ped.erp_numero : "";
  const statusLabel =
    ped.sync === "cancelado" ? "Cancelado"
    : ped.sync === "rascunho" ? "Em espera"
      : (aprovadoDeVerdade || ped.sync === "faturado") ? ("Aprovado" + nSuf)
        : (ped.sync === "enviado" || ped.sync === "pendente") ? ("Enviado para a Big Tricot" + nSuf)
          : ped.sync === "erro" ? "Em processamento"
            : Number(ped.liberado) === 1 ? "Enviado para a Big Tricot"
              : ped.fase === "enviado" ? "Aguardando confirmacao"
                : "Pedido recebido";
  // Dados completos do cliente (cadastro) pro cabeçalho — casa pelo CNPJ (sem pontuação).
  const cliCad = await c.env.DB.prepare(
    "SELECT razao_social, telefone, endereco, numero, complemento, bairro, cep, cidade, uf FROM clientes " +
    "WHERE REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-',''),' ','') = ? LIMIT 1"
  ).bind(soDigitos(ped.cliente_cnpj)).first<{
    razao_social: string | null; telefone: string | null; endereco: string | null; numero: string | null;
    complemento: string | null; bairro: string | null; cep: string | null; cidade: string | null; uf: string | null;
  }>();
  const rua = [cliCad?.endereco, cliCad?.numero].map((s) => (s || "").trim()).filter(Boolean).join(", ");
  const enderecoCliente = [rua, (cliCad?.complemento || "").trim(), (cliCad?.bairro || "").trim()].filter(Boolean).join(" - ");
  // Mesmo layout do Espelho do Pedido (com valor) + status e WhatsApp da loja.
  const info: PedidoInfo = {
    cliente: ped.cliente_nome || "Cliente",
    representante: ped.vendedor || "—",
    numero: ped.erp_numero ? String(ped.erp_numero) : String(ped.id).slice(0, 8).toUpperCase(),
    emissao,
    // Data de entrega pedida no carrinho (AAAA-MM-DD) → DD/MM/AAAA; sem data fica "—".
    entrega: /^\d{4}-\d{2}-\d{2}/.test(ped.entrega || "") ? String(ped.entrega).slice(0, 10).split("-").reverse().join("/") : "—",
    observacao: ped.obs || "",
    razaoSocial: cliCad?.razao_social || "",
    cnpj: cnpjFmt,
    telefone: cliCad?.telefone || "",
    endereco: enderecoCliente,
    cep: cliCad?.cep || "",
    cidadeUf: [cliCad?.cidade, cliCad?.uf].map((s) => (s || "").trim()).filter(Boolean).join(" - "),
    formaPagamento: ped.forma || "",
    statusLabel,
    whatsapp,
  };
  const fotosProduto = await fotosProdutoDoPedido(c.env, blocos.map((b) => b.modelo));
  // Foto que o Firestore antigo não tem: busca no catálogo atual da loja (fotos do painel, galeria e Syntech).
  if (blocos.some((b) => !fotosProduto[(b.modelo || "").toUpperCase().trim()])) {
    await completarFotosPeloCatalogo(c.env, await gerarDocSite(c.env, true).catch(() => null), blocos, fotosProduto);
  }
  await marcarPecasDosKits(c.env, blocos);
  const bytes = await gerarPdfCliente(info, blocos, cores, fotosProduto);
  const nomeArq = nomeArquivoPedido(ped);
  const nomeAscii = nomeArq.replace(/[^ -~]/g, "_").replace(/"/g, "");
  // dl=1 → força o DOWNLOAD direto (sem abrir o visualizador/impressora); senão abre inline.
  const baixar = !!c.req.query("dl");
  return new Response(bytes, { headers: {
    "Content-Type": "application/pdf",
    "Content-Disposition": `${baixar ? "attachment" : "inline"}; filename="${nomeAscii}"; filename*=UTF-8''${encodeURIComponent(nomeArq)}`,
    "Cache-Control": "no-store",
  } });
});

// CADASTRO DE LOJA NOVA (Fase S): o CNPJ não existe → o visitante preenche e a gente
// grava como 'pendente'. O gestor aprova depois (define região + prazo) e a ponte cria
// no Syntech. Aqui NÃO cria no ERP — só guarda pendente.
loja.post("/cadastro", async (c) => {
  let b: Record<string, string> = {};
  try { b = await c.req.json(); } catch { return c.json({ erro: "json_invalido" }, 400); }
  const s = (k: string) => String(b[k] ?? "").trim();
  const cnpjDig = soDigitos(b.cnpj);
  const nome = s("nome"), cidade = s("cidade"), uf = s("uf").toUpperCase().slice(0, 2);
  const senha = String(b.senha || "");
  if (cnpjDig.length < 11) return c.json({ erro: "cnpj_invalido", msg: "Informe um CNPJ (ou CPF) válido." }, 400);
  if (!nome || !cidade || !uf) return c.json({ erro: "faltam_dados", msg: "Preencha ao menos a razão social, cidade e UF." }, 400);
  if (senha.length < 8) return c.json({ erro: "senha_curta", msg: "Crie uma senha com pelo menos 8 caracteres." }, 400);

  const ex = await c.env.DB.prepare(
    "SELECT id, codigo_erp, COALESCE(loja_status,'') AS loja_status, COALESCE(senha_hash,'') AS senha_hash, COALESCE(rep_codigo,'') AS rep_codigo, COALESCE(representante,'') AS representante FROM clientes " +
    "WHERE LTRIM(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-',''),' ',''),'0') = ? AND COALESCE(cnpj,'') <> '' LIMIT 1"
  ).bind(semZeros(cnpjDig)).first<{ id: string; codigo_erp: string | null; loja_status: string; senha_hash: string; rep_codigo: string; representante: string }>();
  const jaCadastrado = () => c.json({ erro: "ja_cadastrado", msg: "Essa loja já tem cadastro. Volte e toque em Entrar pelo WhatsApp, ou fale com a Big Tricot." }, 409);
  if (ex && (ex.codigo_erp || "").trim()) return jaCadastrado();
  if (ex && ex.loja_status === "pendente") return c.json({ ok: true, pendente: true, msg: "Seu cadastro já está em análise. Assim que for aprovado, você poderá comprar. 💛" });

  if (ex && (ex.senha_hash || ex.loja_status === "aprovado" || ex.loja_status === "recusado" || ex.rep_codigo.trim() || ex.representante.trim())) return jaCadastrado();

  const senhaHash = await hashSenha(senha);

  const campos = {
    nome, fantasia: s("fantasia") || nome, cnpj: cnpjDig, inscricao_estadual: s("inscricao"),
    endereco: s("endereco"), numero: s("numero"), complemento: s("complemento"), bairro: s("bairro"),
    cep: soDigitos(b.cep), cidade, uf, email: s("email"), telefone: s("telefone") || s("whatsapp"),
    whatsapp: soDigitos(b.whatsapp) || soDigitos(b.telefone), simples_nacional: s("simples_nacional"),
  };
  if (ex) {
    await c.env.DB.prepare(
      "UPDATE clientes SET nome=?, fantasia=?, inscricao_estadual=?, endereco=?, numero=?, complemento=?, bairro=?, cep=?, cidade=?, uf=?, email=?, telefone=?, whatsapp=COALESCE(NULLIF(TRIM(whatsapp),''), ?), simples_nacional=?, senha_hash=?, senha_atualizada_em=datetime('now'), " +
      "origem='loja', loja_status='pendente', loja_cadastro_em=datetime('now') WHERE id=?"
    ).bind(campos.nome, campos.fantasia, campos.inscricao_estadual, campos.endereco, campos.numero, campos.complemento, campos.bairro, campos.cep, campos.cidade, campos.uf, campos.email, campos.telefone, campos.whatsapp, campos.simples_nacional, senhaHash, ex.id).run();
  } else {
    await c.env.DB.prepare(
      "INSERT INTO clientes (id, nome, fantasia, cnpj, inscricao_estadual, endereco, numero, complemento, bairro, cep, cidade, uf, email, telefone, whatsapp, simples_nacional, senha_hash, origem, loja_status, loja_cadastro_em, senha_atualizada_em) " +
      "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'loja', 'pendente', datetime('now'), datetime('now'))"
    ).bind(uid(), campos.nome, campos.fantasia, campos.cnpj, campos.inscricao_estadual, campos.endereco, campos.numero, campos.complemento, campos.bairro, campos.cep, campos.cidade, campos.uf, campos.email, campos.telefone, campos.whatsapp, campos.simples_nacional, senhaHash).run();
  }
  {
    // Cadastro feito pelo LINK de um representante: o cliente já entra APROVADO e na carteira dele (igual ao cliente que o
    // próprio rep cadastra). Não pega cliente que já é do Syntech nem que seja de OUTRO representante, nem recusado.
    const viaLink = await repPorLink(c.env, s("rep_link"));
    if (viaLink) {
      const r = await c.env.DB.prepare(
        "UPDATE clientes SET representante=?, rep_codigo=COALESCE(NULLIF(?,''), rep_codigo), loja_status='aprovado', loja_regiao=COALESCE(NULLIF(loja_regiao,''), ?), loja_criar_erp=1, origem='rep' " +
        "WHERE REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-',''),' ','') = ? AND COALESCE(codigo_erp,'')='' " +
        "AND (COALESCE(TRIM(representante),'')='' OR lower(TRIM(representante))=lower(?)) AND COALESCE(loja_status,'')<>'recusado'"
      ).bind(viaLink.nome, viaLink.codigo_erp, regiaoDeUF(uf), cnpjDig, viaLink.nome).run().catch(() => null);
      if (Number((r as { meta?: { changes?: number } } | null)?.meta?.changes ?? 0) > 0) {
        const tok = await criarSessaoLoja(c.env, "cliente", cnpjDig, nome);
        c.header("Set-Cookie", setCookieLoja(tok), { append: true });
        return c.json({ ok: true, aprovado: true, criado: true, sessao: tok, nome, regiao: regiaoDeUF(uf), msg: "Cadastro aprovado! Você já pode montar o seu pedido. O pedido vai primeiro para o seu representante, " + viaLink.nome + "." }, 201);
      }
    }
  }
  return c.json({ ok: true, pendente: true, criado: true, msg: "Recebemos seu cadastro! 🎉 Você já pode ver o catálogo; os preços e pedidos liberam assim que a Big Tricot aprovar seu acesso." }, 201);
});

// ÁREA DO CLIENTE — "Meus pedidos": lista os pedidos da loja daquele CNPJ (público,
// escopado pelo CNPJ em dígitos). Mostra situação amigável + itens (como o cliente pediu).
loja.get("/meus-pedidos", async (c) => {
  // Identidade pela SESSÃO: cliente vê os PRÓPRIOS pedidos; rep vê os pedidos QUE ELE fez
  // para o cliente escolhido (filtra pelo vendedor = nome do rep).
  const s = await sessaoLoja(c);
  if (!s) return c.json({ erro: "nao_autorizado", relogar: true }, 401);
  const cnpj = s.tipo === "cliente" ? s.ref : soDigitos(c.req.query("cnpj"));
  if (cnpj.length < 11) return c.json({ erro: "cnpj_invalido", msg: "CNPJ inválido." }, 400);
  const filtroRep = s.tipo === "rep" ? " AND LOWER(TRIM(COALESCE(vendedor,''))) = LOWER(TRIM(?)) " : "";
  const binds: unknown[] = [cnpj];
  if (s.tipo === "rep") binds.push(String(s.nome || ""));
  const { results: peds } = await c.env.DB.prepare(
    "SELECT id, erp_numero, valor_total, data_pedido, created_at, reserva_expira_em, COALESCE(cliente_nome,'') AS cliente_nome, COALESCE(erp_sync_status,'pendente') AS sync, COALESCE(aprovado_erp_em,'') AS aprovado, COALESCE(rep_conf_fase,'') AS conf " +
    "FROM pedidos WHERE canal='loja_b2b'" + semTeste(c, "pedidos.idem") + " AND NOT " + sqlDevolvido("pedidos.id") + " AND REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cliente_cnpj,''),'.',''),'/',''),'-',''),' ','') = ? " + filtroRep +
    "ORDER BY created_at DESC LIMIT 60"
  ).bind(...binds).all<{ id: string; erp_numero: number | null; valor_total: number | null; data_pedido: string | null; created_at: string | null; reserva_expira_em: string | null; cliente_nome: string; sync: string; aprovado: string; conf: string }>();
  if (!peds.length) return c.json({ pedidos: [] });
  // Nome do cliente dono do CNPJ (fantasia > razão social do cadastro) — pro rep identificar.
  const cliCad = await c.env.DB.prepare(
    "SELECT COALESCE(NULLIF(TRIM(fantasia),''), NULLIF(TRIM(nome),'')) AS nome FROM clientes " +
    "WHERE REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-',''),' ','') = ? LIMIT 1"
  ).bind(cnpj).first<{ nome: string | null }>();
  const clienteCad = String(cliCad?.nome || "").trim();
  const ids = peds.map((p) => p.id);
  const ph = ids.map(() => "?").join(",");
  const { results: itens } = await c.env.DB.prepare(
    `SELECT pedido_id, produto, ref, cor_grade, tamanho, qtd, valor_unit FROM pedido_itens WHERE pedido_id IN (${ph}) ORDER BY rowid`
  ).bind(...ids).all<{ pedido_id: string; produto: string | null; ref: string | null; cor_grade: string | null; tamanho: string | null; qtd: number; valor_unit: number | null }>();
  const porPed = new Map<string, { produto: string | null; ref: string | null; cor: string | null; tamanho: string | null; qtd: number; valor_unit: number | null }[]>();
  for (const it of itens) {
    const a = porPed.get(it.pedido_id) || [];
    a.push({ produto: it.produto, ref: it.ref, cor: it.cor_grade, tamanho: it.tamanho, qtd: it.qtd, valor_unit: it.valor_unit });
    porPed.set(it.pedido_id, a);
  }
  // Status REAL do nosso fluxo (não inventa etapas): rascunho→carrinho não finalizado,
  // enviado→confirmado, erro→em processamento, resto→recebido. 'status' é a chave pra cor.
  // "enviado" = está no Syntech AGUARDANDO a Big aprovar — NÃO é "Aprovado" ainda. Só vira
  // "Aprovado" quando o pedido aprovado RETORNA da integração (aprovado_erp_em preenchido).
  const statusKey = (sync: string, aprovado: string, conf = "") => sync === "conferencia" ? (conf === "conferindo" ? "conf_em" : "conf_aguardando") : sync === "cancelado" ? "cancelado" : sync === "rascunho" ? "aberto" : (String(aprovado || "").trim() || sync === "faturado") ? "producao" : (sync === "enviado" || sync === "pendente") ? "analise" : sync === "erro" ? "processando" : "recebido";
  // "aberto" = carrinho que o cliente montou e NÃO finalizou (expira sozinho; não é pedido feito).
  const statusLabel = (st: string) => st === "conf_aguardando" ? "Aguardando conferência do representante" : st === "conf_em" ? "Em conferência" : st === "aberto" ? "Carrinho não finalizado" : st === "producao" ? "Aprovado" : st === "analise" ? "Enviado para a Big Tricot" : st === "cancelado" ? "Cancelado" : st === "processando" ? "Em processamento" : "Pedido recebido";
  const pedidos = peds.map((p) => {
    const its = porPed.get(p.id) || [];
    const st = statusKey(p.sync, p.aprovado, p.conf);
    return {
      id: p.id, numero: p.erp_numero, data: p.created_at || p.data_pedido, total: p.valor_total,
      cliente: clienteCad || String(p.cliente_nome || "").trim(),
      pecas: its.reduce((s, it) => s + (Number(it.qtd) || 0), 0),
      status: st, status_label: statusLabel(st),
      expira_em: st === "aberto" ? (p.reserva_expira_em || null) : null,
      situacao: statusLabel(st) + (p.erp_numero ? " · nº " + p.erp_numero : ""),
      itens: its,
    };
  });
  return c.json({ pedidos });
});

// CLIENTE/REPRESENTANTE cancela o PRÓPRIO pedido — enquanto a Big AINDA NÃO aprovou (produção).
// Confere pelo CNPJ (mesma segurança do /meus-pedidos). Depois de aprovado, não dá por aqui
// (tem que falar com a Big). Solta a reserva de estoque e marca o pedido como 'cancelado'.
loja.post("/meus-pedidos/:id/cancelar", async (c) => {
  const id = c.req.param("id");
  if (await devolucaoAberta(c.env, id)) return c.json({ erro: "em_ajuste", msg: "Esse pedido está em ajuste com o seu representante." }, 409);
  const s = await sessaoLoja(c);
  if (!s) return c.json({ erro: "nao_autorizado", relogar: true }, 401);
  const ped = await c.env.DB.prepare(
    "SELECT COALESCE(erp_sync_status,'') AS sync, COALESCE(aprovado_erp_em,'') AS aprovado, COALESCE(vendedor,'') AS vendedor, " +
    "REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cliente_cnpj,''),'.',''),'/',''),'-',''),' ','') AS cnpjped " +
    "FROM pedidos WHERE id=? AND canal='loja_b2b' LIMIT 1"
  ).bind(id).first<{ sync: string; aprovado: string; vendedor: string; cnpjped: string }>();
  if (!ped) return c.json({ erro: "nao_encontrado" }, 404);
  const donoOk = s.tipo === "cliente" ? (ped.cnpjped === s.ref) : (ped.vendedor.trim().toLowerCase() === String(s.nome || "").trim().toLowerCase());
  if (!donoOk) return c.json({ erro: "nao_autorizado" }, 403);
  if (String(ped.aprovado || "").trim()) return c.json({ erro: "ja_aprovado", msg: "Esse pedido já foi aprovado pela Big Tricot e está em produção. Fale com a gente para cancelar." }, 409);
  if (!["enviado", "pendente", "erro", "rascunho", "conferencia"].includes(String(ped.sync))) return c.json({ erro: "nao_cancelavel", msg: "Esse pedido não pode mais ser cancelado por aqui." }, 409);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM erp_reserva WHERE pedido_id=?").bind(id), // devolve o estoque reservado
    c.env.DB.prepare("UPDATE pedidos SET erp_sync_status='cancelado' WHERE id=? AND canal='loja_b2b'").bind(id),
  ]);
  return c.json({ ok: true });
});

// CLIENTE aprova/confirma o PRÓPRIO pedido (foi ele que fez). Marca como "Aprovado" e mantém
// o estoque reservado. Só enquanto está "Enviado para a Big Tricot" (enviado e ainda não aprovado).
loja.post("/meus-pedidos/:id/aprovar", async (c) => {
  const id = c.req.param("id");
  const s = await sessaoLoja(c);
  if (!s) return c.json({ erro: "nao_autorizado", relogar: true }, 401);
  const ped = await c.env.DB.prepare(
    "SELECT COALESCE(erp_sync_status,'') AS sync, COALESCE(aprovado_erp_em,'') AS aprovado, COALESCE(vendedor,'') AS vendedor, " +
    "REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cliente_cnpj,''),'.',''),'/',''),'-',''),' ','') AS cnpjped " +
    "FROM pedidos WHERE id=? AND canal='loja_b2b' LIMIT 1"
  ).bind(id).first<{ sync: string; aprovado: string; vendedor: string; cnpjped: string }>();
  if (!ped) return c.json({ erro: "nao_encontrado" }, 404);
  const donoOk = s.tipo === "cliente" ? (ped.cnpjped === s.ref) : (ped.vendedor.trim().toLowerCase() === String(s.nome || "").trim().toLowerCase());
  if (!donoOk) return c.json({ erro: "nao_autorizado" }, 403);
  if (String(ped.aprovado || "").trim()) return c.json({ ok: true, jaAprovado: true });
  if (!["enviado", "pendente"].includes(String(ped.sync))) return c.json({ erro: "nao_aprovavel", msg: "Esse pedido não pode ser aprovado agora." }, 409);
  // Quem aprova é a Big, na Central de Pedidos (vai para a produção). Aqui nada é liberado nem enviado.
  return c.json({ ok: true });
});

// ══════════════ PORTAL DO REP: COMPARTILHAR CATÁLOGO + PEDIDOS RECEBIDOS DOS CLIENTES ══════════════
// Mesmo catálogo, dois modos de acesso (consulta sem login / pedido com CNPJ+senha). Pedido do cliente passa
// pela conferência do representante antes de seguir o fluxo oficial. Reserva e avisos: estrutura existente.

// Tabela de preços de UMA região (mesma conta do /precos), sem sessão. Só leitura do catálogo (já sem produtos ocultos).
async function precosDaRegiao(env: Env, regiao: "sul" | "norte"): Promise<Record<string, { p: number; p0: number }>> {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const precos: Record<string, { p: number; p0: number }> = {};
  try {
    const doc = await gerarDocSite(env);
    const normais = Array.isArray(doc.produtos) ? (doc.produtos as unknown[]) : [];
    const elDoc = doc.edicao_limitada as { produtos?: unknown[] } | undefined;
    const limitada = elDoc && Array.isArray(elDoc.produtos) ? elDoc.produtos : [];
    type L = { cod?: string; id_tamanho?: string; sul?: number; norte?: number; sul0?: number; norte0?: number };
    for (const p of [...normais, ...limitada] as { grupos?: { linhas?: L[] }[] }[]) {
      for (const g of (p.grupos || [])) for (const l of (g.linhas || [])) {
        const sul = Number(l.sul) || 0, sul0 = Number(l.sul0 ?? l.sul) || 0;
        const norte = Number(l.norte) || 0, norte0 = Number(l.norte0 ?? l.norte) || 0;
        const key = String(l.cod) + "|" + String(l.id_tamanho || "");
        precos[key] = regiao === "norte" ? { p: r2(norte), p0: r2(norte0) } : { p: r2(sul), p0: r2(sul0) };
      }
    }
  } catch { /* vazio em erro — não derruba a loja */ }
  return precos;
}

// CATÁLOGO SÓ PARA CONSULTA (link do rep, SEM login): devolve preços da região do representante + contato dele.
// Não cria sessão, carrinho nem pedido. Link desativado/inexistente → 404.
// Disponibilidade SÓ "tem / não tem" (1 ou 0) — o saldo real nunca sai pra quem não está logado. Serve para o catálogo de
// consulta esconder o que está zerado (KT/ED), igual ao catálogo com login.
async function dispSimNao(env: Parameters<typeof gerarCatalogoSite>[0]): Promise<Record<string, Record<string, Record<string, number>>>> {
  try {
    await expirarCarrinhosVencidos(env).catch(() => 0);
    const cat = await gerarCatalogoSite(env, false);
    const out: Record<string, Record<string, Record<string, number>>> = {};
    for (const [ref, meds] of Object.entries(cat.estoque.itens || {})) {
      out[ref] = {};
      for (const [med, cores] of Object.entries(meds || {})) {
        out[ref][med] = {};
        for (const [cor, v] of Object.entries(cores || {})) out[ref][med][cor] = (Number(v) || 0) > 0 ? 1 : 0;
      }
    }
    return out;
  } catch {
    return {};
  }
}
loja.get("/consulta-disp", async (c) => {
  const rep = await repPorLink(c.env, String(c.req.query("r") || ""));
  if (!rep) return c.json({ ok: false, itens: {} }, 404);
  return c.json({ ok: true, itens: await dispSimNao(c.env) });
});
loja.get("/consulta-info", async (c) => {
  const cod = String(c.req.query("r") || "").trim();
  const rep = await repPorLink(c.env, cod);
  if (!rep) {
    // Link de consulta enviado pela EQUIPE para cliente sem representante: é da Big Tricot (sem nome nem contato de ninguém).
    const equipe = cod.length >= 6 ? await c.env.DB.prepare("SELECT 1 AS x FROM representantes WHERE link_codigo=? AND interno=1 AND COALESCE(ativo,1)=1 LIMIT 1").bind(cod).first().catch(() => null) : null;
    if (!equipe) return c.json({ erro: "link_invalido", msg: "Esse link não está mais ativo. Peça um novo ao seu representante." }, 404);
    const reg: "sul" | "norte" = c.req.query("reg") === "norte" ? "norte" : "sul";
    return c.json({ ok: true, rep: { nome: "", whatsapp: "" }, regiao: reg, precos: await precosDaRegiao(c.env, reg) });
  }
  const row =await c.env.DB.prepare("SELECT ufs FROM representantes WHERE id=?").bind(rep.id).first<{ ufs: string | null }>().catch(() => null);
  const ufs = String(row?.ufs || "").split(/[,;\s]+/).map((u) => u.trim().toUpperCase()).filter((u) => /^[A-Z]{2}$/.test(u));
  const regiao: "sul" | "norte" = ufs.length > 0 && ufs.every((u) => UF_NORTE.has(u)) ? "norte" : "sul";
  return c.json({ ok: true, rep: { nome: rep.nome, whatsapp: rep.whatsapp }, regiao, precos: await precosDaRegiao(c.env, regiao) });
});

// Rep logado e ATIVO (sessão). null = sem permissão.
async function repLogado(c: Parameters<typeof sessaoLoja>[0]): Promise<{ id: string; nome: string } | null> {
  const sess = await sessaoLoja(c);
  if (!sess || sess.tipo !== "rep") return null;
  return await c.env.DB.prepare("SELECT id, nome FROM representantes WHERE id=? AND COALESCE(ativo,1)=1 AND COALESCE(acesso_bloqueado,0)=0 LIMIT 1").bind(sess.ref).first<{ id: string; nome: string }>().catch(() => null);
}

// Links de compartilhamento do rep (consulta / pedido). O código é próprio do rep e não revela dados pessoais.
loja.get("/rep-compartilhar", async (c) => {
  const rep = await repLogado(c);
  if (!rep) return c.json({ erro: "rep_invalido" }, 403);
  const interno = await c.env.DB.prepare("SELECT 1 AS x FROM representantes WHERE id=? AND interno=1").bind(rep.id).first().catch(() => null);
  if (interno) {
    // EQUIPE (Catálogo Interno): o link sai no nome do representante do cliente escolhido; sem cliente ou sem representante, só Big Tricot.
    const cliId = String(c.req.query("cliente") || "").trim();
    const cli = cliId ? await c.env.DB.prepare("SELECT COALESCE(rep_codigo,'') AS rep_codigo, COALESCE(representante,'') AS representante, loja_regiao, uf FROM clientes WHERE id=? LIMIT 1")
      .bind(cliId).first<{ rep_codigo: string; representante: string; loja_regiao: string | null; uf: string | null }>().catch(() => null) : null;
    const dono = cli ? await repDoClienteParaLink(c.env, cli.rep_codigo, cli.representante) : null;
    const codDono = dono ? await linkCodigoDoRep(c.env, dono.id) : "";
    if (dono && codDono) {
      const b = "https://pedidos.bigtricot.com.br/?r=" + encodeURIComponent(codDono);
      return c.json({ ok: true, rep: dono.nome, em_nome: dono.nome, link_consulta: b + "&m=consulta", link_pedido: b + "&m=pedido" });
    }
    const codBig = await linkCodigoDoRep(c.env, rep.id, true);
    if (!codBig) return c.json({ erro: "sem_codigo", msg: "Não consegui gerar o link agora. Tente de novo." }, 500);
    const norte = cli ? regiaoDoCliente(cli.loja_regiao, cli.uf) === "norte" : false;
    return c.json({ ok: true, rep: "Big Tricot", em_nome: "Big Tricot",
      link_consulta: "https://pedidos.bigtricot.com.br/?r=" + encodeURIComponent(codBig) + "&m=consulta" + (norte ? "&reg=norte" : ""),
      link_pedido: "https://pedidos.bigtricot.com.br/" });
  }
  const cod = await linkCodigoDoRep(c.env, rep.id);
  if (!cod) return c.json({ erro: "sem_codigo", msg: "Não consegui gerar seu link agora. Tente de novo." }, 500);
  const base = "https://pedidos.bigtricot.com.br/?r=" + encodeURIComponent(cod);
  return c.json({ ok: true, rep: rep.nome, link_consulta: base + "&m=consulta", link_pedido: base + "&m=pedido" });
});

const LABEL_CONF = (fase: string) => (fase === "conferindo" ? "Em conferência" : "Aguardando conferência do representante");

// PEDIDOS RECEBIDOS dos clientes (aguardando conferência) + histórico recente. Contador = aguardando + em conferência.
loja.get("/rep-recebidos", async (c) => {
  const rep = await repLogado(c);
  if (!rep) return c.json({ erro: "rep_invalido", pedidos: [], contagem: 0 }, 403);
  await expirarConferenciasVencidas(c.env).catch(() => 0); // reserva vencida: libera, marca e avisa (idempotente)
  const { results } = await c.env.DB.prepare(
    `SELECT p.id, COALESCE(p.cliente_nome,'') AS cliente, COALESCE(p.cliente_cnpj,'') AS cnpj, COALESCE(p.valor_total,0) AS total, p.created_at,
            COALESCE(p.erp_sync_status,'') AS sync, COALESCE(p.rep_conf_fase,'') AS fase, p.reserva_perdida_em AS perdida, p.erp_numero,
            (SELECT COALESCE(SUM(qtd),0) FROM pedido_itens WHERE pedido_id=p.id) AS pecas
       FROM pedidos p
      WHERE p.canal='loja_b2b'${semTeste(c, "p.idem")} AND p.rep_resp_id=? AND (p.erp_sync_status='conferencia' OR p.created_at >= datetime('now','-45 days'))
      ORDER BY p.created_at DESC LIMIT 120`
  ).bind(rep.id).all<{ id: string; cliente: string; cnpj: string; total: number; created_at: string | null; sync: string; fase: string; perdida: string | null; erp_numero: number | null; pecas: number }>();
  const lista = (results || []).map((p) => {
    const pendente = p.sync === "conferencia";
    return {
      id: p.id, numero: numeroCurto(p.id), cliente: p.cliente, cnpj: p.cnpj, data: p.created_at, total: Number(p.total) || 0, pecas: Number(p.pecas) || 0,
      pendente, reserva_perdida: pendente && !!p.perdida,
      status: pendente ? (p.fase === "conferindo" ? "conferindo" : "aguardando") : p.sync === "cancelado" ? "cancelado" : "enviado",
      label: pendente ? LABEL_CONF(p.fase) : p.sync === "cancelado" ? "Cancelado" : "Enviado à Big Tricot" + (p.erp_numero ? " · nº " + p.erp_numero : ""),
    };
  });
  const devolvidos = ((await c.env.DB.prepare(
    "SELECT p.id, p.cliente_nome AS cliente, d.motivo FROM loja_pedido_devolucao d JOIN pedidos p ON p.id=d.pedido_id WHERE d.encerrada_em IS NULL AND p.erp_sync_status='rascunho'" + semTeste(c, "p.idem") + " AND LOWER(TRIM(COALESCE(p.vendedor,'')))=LOWER(TRIM(?)) ORDER BY d.em DESC LIMIT 30"
  ).bind(rep.nome).all<{ id: string; cliente: string | null; motivo: string }>().catch(() => ({ results: [] as { id: string; cliente: string | null; motivo: string }[] }))).results) || [];
  return c.json({ ok: true, devolvidos, contagem: lista.filter((p) => p.pendente).length, pedidos: lista });
});

type ItemConf = { id: string; produto: string | null; ref: string | null; cor: string | null; cod_cor: number | null; tamanho: string | null; erp_tam: string | null; qtd: number; valor_unit: number | null };
async function carregarConf(env: Env, id: string, repId: string) {
  return await env.DB.prepare(
    `SELECT id, cliente_id, COALESCE(cliente_nome,'') AS cliente, COALESCE(cliente_cnpj,'') AS cnpj, COALESCE(valor_total,0) AS total, created_at, COALESCE(erp_sync_status,'') AS sync,
            COALESCE(rep_conf_fase,'') AS fase, COALESCE(loja_cod_prazo,'') AS prazo, COALESCE(loja_forma_desc,'') AS forma, COALESCE(observacao,'') AS obs,
            reserva_expira_em AS expira, reserva_perdida_em AS perdida
       FROM pedidos WHERE id=? AND canal='loja_b2b' AND rep_resp_id=? LIMIT 1`
  ).bind(id, repId).first<{ id: string; cliente_id: string | null; cliente: string; cnpj: string; total: number; created_at: string | null; sync: string; fase: string; prazo: string; forma: string; obs: string; expira: string | null; perdida: string | null }>();
}
async function itensConf(env: Env, id: string): Promise<ItemConf[]> {
  return ((await env.DB.prepare("SELECT id, produto, ref, cor_grade AS cor, cod_cor, tamanho, erp_tamanho AS erp_tam, qtd, valor_unit FROM pedido_itens WHERE pedido_id=? ORDER BY rowid").bind(id).all<ItemConf>()).results) || [];
}

// Detalhe completo do pedido recebido. Abrir marca "Em conferência" (só enquanto aguarda).
loja.get("/rep-recebido", async (c) => {
  const rep = await repLogado(c);
  if (!rep) return c.json({ erro: "rep_invalido" }, 403);
  const id = String(c.req.query("id") || "").trim();
  if (!id) return c.json({ erro: "faltam_dados" }, 400);
  await expirarConferenciasVencidas(c.env).catch(() => 0);
  let p = await carregarConf(c.env, id, rep.id);
  if (!p) return c.json({ erro: "nao_encontrado", msg: "Pedido não encontrado." }, 404);
  if (p.sync === "conferencia" && p.fase !== "conferindo") {
    await c.env.DB.prepare("UPDATE pedidos SET rep_conf_fase='conferindo' WHERE id=? AND erp_sync_status='conferencia' AND COALESCE(rep_conf_fase,'')<>'conferindo'").bind(id).run().catch(() => {});
    p = { ...p, fase: "conferindo" };
  }
  const cliReg = p.cliente_id ? await c.env.DB.prepare("SELECT loja_regiao, uf FROM clientes WHERE id=?").bind(p.cliente_id).first<{ loja_regiao: string | null; uf: string | null }>().catch(() => null) : null;
  const regiao = regiaoDoCliente(cliReg?.loja_regiao, cliReg?.uf);
  const itens = (await itensConf(c.env, id)).map((i) => {
    const q = Number(i.qtd) || 0, vu = Number(i.valor_unit) || 0;
    return { id: i.id, produto: String(i.produto || ""), ref: String(i.ref || ""), cor: String(i.cor || ""), tamanho: String(i.tamanho || ""), qtd: q, valor_unit: vu, valor_total: Math.round(q * vu * 100) / 100 };
  });
  const pendente = p.sync === "conferencia";
  return c.json({
    ok: true, id: p.id, numero: numeroCurto(p.id), cliente: p.cliente, cnpj: p.cnpj, data: p.created_at, pendente, regiao,
    status: pendente ? (p.fase === "conferindo" ? "conferindo" : "aguardando") : p.sync === "cancelado" ? "cancelado" : "enviado",
    label: pendente ? LABEL_CONF(p.fase) : p.sync === "cancelado" ? "Cancelado" : "Enviado à Big Tricot",
    cod_prazo: p.prazo, forma_desc: p.forma, observacao: p.obs,
    reserva: { ativa: pendente && !p.perdida && !!p.expira, perdida: pendente && !!p.perdida, expira_em: pendente && !p.perdida ? (p.expira || "") : "" },
    pecas: itens.reduce((s, i) => s + i.qtd, 0), total: itens.reduce((s, i) => s + i.valor_total, 0) || Number(p.total) || 0, itens,
  });
});

// Preço autoritativo do catálogo por (código | medida) e região — mesma fonte do /pedido (gerarCatalogoSite). Só leitura.
async function precosPorMedida(env: Env): Promise<Map<string, { sul: number; norte: number }>> {
  const normMed = (s: unknown) => String(s ?? "").toLowerCase().replace(/[×]/g, "x").replace(/[^a-z0-9]/g, "");
  const m = new Map<string, { sul: number; norte: number }>();
  try {
    const catal = await gerarCatalogoSite(env);
    const medDoTam = new Map<string, string>();
    for (const t of (catal.banco_tamanhos || [])) medDoTam.set(String((t as { id?: unknown }).id), String((t as { medida?: unknown; nome?: unknown }).medida || (t as { nome?: unknown }).nome || ""));
    type LinhaCat = { cod?: string; id_tamanho?: string; sul?: number; norte?: number };
    type ProdCat = { grupos?: { linhas?: LinhaCat[] }[] };
    for (const p of (catal.produtos as ProdCat[]) || []) for (const g of (p.grupos || [])) for (const l of (g.linhas || [])) {
      const med = medDoTam.get(String(l.id_tamanho || "")) || "";
      m.set(norm(l.cod) + "|" + normMed(med), { sul: Number(l.sul) || 0, norte: Number(l.norte) || 0 });
    }
  } catch { /* sem preço → o produto novo é recusado abaixo */ }
  return m;
}

// SALVAR a conferência: quantidades (0 = remove), PRODUTOS NOVOS e condições comerciais (forma de pagamento / observação).
// Produto novo: o servidor resolve cor/tamanho do Syntech e o PREÇO pela região do cliente (nunca confia no navegador),
// recusa produto de visibilidade restrita e soma na linha existente quando é o mesmo produto/cor/tamanho. Se a reserva
// estiver ativa, a trava atômica de estoque é refeita; sem saldo → desfaz tudo e avisa. Pedido não é enviado à Big.
loja.post("/rep-recebido-salvar", async (c) => {
  const rep = await repLogado(c);
  if (!rep) return c.json({ erro: "rep_invalido" }, 403);
  type NovoIn = { cod?: string; medida?: string; corNome?: string; qtd?: number | string; nome?: string };
  type Corpo = { id?: string; itens?: { id?: string; qtd?: number | string }[]; novos?: NovoIn[]; cod_prazo?: string; forma_desc?: string; observacao?: string };
  const b = await c.req.json<Corpo>().catch(() => ({} as Corpo));
  const id = String(b.id || "").trim();
  const p = id ? await carregarConf(c.env, id, rep.id) : null;
  if (!p) return c.json({ erro: "nao_encontrado", msg: "Pedido não encontrado." }, 404);
  if (p.sync !== "conferencia") return c.json({ erro: "ja_tratado", msg: "Esse pedido já foi tratado e não pode mais ser alterado." }, 409);
  const atuais = await itensConf(c.env, id);
  const novaQtd = new Map<string, number>();
  for (const it of Array.isArray(b.itens) ? b.itens : []) { const k = String(it.id || ""); const q = Math.max(0, Math.trunc(Number(it.qtd) || 0)); if (k) novaQtd.set(k, q); }
  const finais: ItemConf[] = atuais.map((i) => ({ ...i, qtd: novaQtd.has(i.id) ? (novaQtd.get(i.id) as number) : Number(i.qtd) || 0 }));

  // ── produtos NOVOS ──
  const inseridos: ItemConf[] = [];
  const novosIn = (Array.isArray(b.novos) ? b.novos : []).filter((n) => Math.trunc(Number(n.qtd) || 0) > 0).slice(0, 60);
  if (novosIn.length) {
    const cli = p.cliente_id ? await c.env.DB.prepare("SELECT loja_regiao, uf FROM clientes WHERE id=?").bind(p.cliente_id).first<{ loja_regiao: string | null; uf: string | null }>().catch(() => null) : null;
    const regiao = regiaoDoCliente(cli?.loja_regiao, cli?.uf);
    const ocultos = await refsOcultos(c.env);
    const precos = await precosPorMedida(c.env);
    const normMed = (s: unknown) => String(s ?? "").toLowerCase().replace(/[×]/g, "x").replace(/[^a-z0-9]/g, "");
    const erros: string[] = [];
    for (const n of novosIn) {
      const ref = String(n.cod || "").trim(), medida = String(n.medida || "").trim(), corNome = String(n.corNome || "").trim();
      const qtd = Math.max(0, Math.trunc(Number(n.qtd) || 0));
      if (!ref || !qtd) continue;
      if (refOculta(ocultos, ref)) { erros.push(`Produto ${ref} não está disponível no catálogo.`); continue; }
      const row = await c.env.DB.prepare("SELECT cores, tamanhos FROM erp_produtos WHERE ref = ?").bind(ref).first<{ cores: string | null; tamanhos: string | null }>().catch(() => null);
      if (!row) { erros.push(`Produto ${ref} não encontrado no catálogo do ERP.`); continue; }
      let tamanhos: TamErp[] = [];
      try { const a = JSON.parse(row.tamanhos || "[]"); if (Array.isArray(a)) tamanhos = a; } catch { /* ignora */ }
      const tam = tamanhos.find((t) => norm(t.medida) === norm(medida) || norm(t.tamanho) === norm(medida));
      let erpTam = medida;
      if (tam && (tam.tamanho || tam.medida)) erpTam = String(tam.tamanho || tam.medida).trim();
      else if (tamanhos[0] && (tamanhos[0].tamanho || tamanhos[0].medida)) erpTam = String(tamanhos[0].tamanho || tamanhos[0].medida).trim();
      if (erpTam.length > 10) erpTam = erpTam.slice(0, 10);
      const codCor = (await carregarCores(c.env)).codigo(ref, corNome);
      if (codCor == null) { erros.push(`Cor "${corNome}" do produto ${ref} não encontrada.`); continue; }
      const pr = precos.get(norm(ref) + "|" + normMed(medida));
      const preco = pr ? (regiao === "norte" ? pr.norte : pr.sul) : 0;
      if (!(preco > 0)) { erros.push(`Produto ${ref} (${medida}) está sem preço no catálogo.`); continue; }
      const preco2 = Math.round(preco * 100) / 100;
      // mesmo produto/cor/tamanho já no pedido → soma na linha
      const ja = finais.find((f) => norm(f.ref) === norm(ref) && norm(f.cor) === norm(corNome) && normMed(f.tamanho) === normMed(medida));
      if (ja) { ja.qtd = (Number(ja.qtd) || 0) + qtd; continue; }
      const novo: ItemConf = { id: uid(), produto: String(n.nome || ref).slice(0, 120), ref, cor: corNome, cod_cor: codCor, tamanho: medida, erp_tam: erpTam, qtd, valor_unit: preco2 };
      inseridos.push(novo); finais.push(novo);
    }
    if (erros.length) return c.json({ erro: "mapeamento_incompleto", msg: "Não consegui adicionar: " + [...new Set(erros)].join(" "), detalhe: [...new Set(erros)] }, 422);
  }

  const finaisOk = finais.filter((i) => (Number(i.qtd) || 0) > 0);
  if (!finaisOk.length) return c.json({ erro: "sem_itens", msg: "O pedido ficaria sem itens. Use \"Cancelar pedido\" se não for seguir." }, 400);
  const total = Math.round(finaisOk.reduce((s, i) => s + (Number(i.qtd) || 0) * (Number(i.valor_unit) || 0), 0) * 100) / 100;
  const prazo = String(b.cod_prazo ?? p.prazo).trim().slice(0, 20), forma = String(b.forma_desc ?? p.forma).trim().slice(0, 120), obs = String(b.observacao ?? p.obs).trim().slice(0, 400);

  const reservar = (await flagLigado(c.env, FLAG_RESERVAS)) && !p.perdida && !!p.expira; // só refaz a reserva se ela ainda está ativa
  const doSaldo = await refsSoEstoque(c.env, await pessoaDaSessao(c.env, await sessaoLoja(c)), String(p.cliente_id || ""));
  const montar = (lista: { ref: string | null; cor: string | null; erp_tam: string | null; qtd: number }[]) => montarReservaAtomica(c.env, id, lista.map((i) => ({ ref: String(i.ref || ""), cor: String(i.cor || ""), tam: String(i.erp_tam || ""), qtd: Number(i.qtd) || 0, doEstoque: doSaldo.has(String(i.ref || "").trim().toLowerCase()) })));
  const stmts: D1PreparedStatement[] = [];
  for (const i of atuais) {
    const f = finais.find((x) => x.id === i.id);
    if (!f || (Number(f.qtd) || 0) <= 0) stmts.push(c.env.DB.prepare("DELETE FROM pedido_itens WHERE id=? AND pedido_id=?").bind(i.id, id));
    else if ((Number(f.qtd) || 0) !== (Number(i.qtd) || 0)) stmts.push(c.env.DB.prepare("UPDATE pedido_itens SET qtd=? WHERE id=? AND pedido_id=?").bind(Number(f.qtd) || 0, i.id, id));
  }
  for (const n of inseridos) {
    stmts.push(c.env.DB.prepare("INSERT INTO pedido_itens (id, pedido_id, produto, ref, cor_grade, cod_cor, tamanho, erp_tamanho, qtd, valor_unit, parte) VALUES (?,?,?,?,?,?,?,?,?,?, 'unico')")
      .bind(n.id, id, n.produto, n.ref, n.cor, n.cod_cor, n.tamanho, n.erp_tam, Number(n.qtd) || 0, Number(n.valor_unit) || 0));
  }
  stmts.push(c.env.DB.prepare("UPDATE pedidos SET valor_total=?, loja_cod_prazo=?, loja_forma_desc=?, observacao=? WHERE id=? AND erp_sync_status='conferencia'").bind(total, prazo || null, forma || null, obs || null, id));
  let alvo: Awaited<ReturnType<typeof montarReservaAtomica>>["alvo"] = [];
  if (reservar) { const rr = await montar(finaisOk); alvo = rr.alvo; stmts.push(...rr.stmts); }
  await c.env.DB.batch(stmts);
  const faltas = alvo.length ? await faltasDaReserva(c.env, id, alvo) : [];
  if (faltas.length) {
    // desfaz: remove os produtos novos, volta as quantidades antigas e refaz a reserva antiga (a do próprio pedido sempre cabe)
    const volta: D1PreparedStatement[] = [];
    for (const n of inseridos) volta.push(c.env.DB.prepare("DELETE FROM pedido_itens WHERE id=? AND pedido_id=?").bind(n.id, id));
    for (const i of atuais) {
      volta.push(c.env.DB.prepare("INSERT OR REPLACE INTO pedido_itens (id, pedido_id, produto, ref, cor_grade, cod_cor, tamanho, erp_tamanho, qtd, valor_unit, parte) VALUES (?,?,?,?,?,?,?,?,?,?, 'unico')").bind(i.id, id, i.produto, i.ref, i.cor, i.cod_cor, i.tamanho, i.erp_tam, Number(i.qtd) || 0, Number(i.valor_unit) || 0));
    }
    volta.push(c.env.DB.prepare("UPDATE pedidos SET valor_total=? WHERE id=?").bind(Number(p.total) || 0, id));
    const rr = await montar(atuais); volta.push(...rr.stmts);
    await c.env.DB.batch(volta).catch(() => {});
    return c.json({ erro: "sem_estoque", msg: "Não há estoque suficiente para essas quantidades agora. Nada foi alterado.", faltas }, 409);
  }
  return c.json({ ok: true, total, pecas: finaisOk.reduce((s, i) => s + (Number(i.qtd) || 0), 0), msg: "Alterações salvas." });
});

// CONFIRMAR (envia oficialmente à Big) ou CANCELAR o pedido recebido. Confirmar revalida a disponibilidade (mesma trava
// atômica da loja), vira pedido DO REPRESENTANTE (vendedor = rep → comissão/GUIA) e segue o fluxo oficial (aprovação da Big).
// A troca de status é condicional (só se ainda está em conferência) → duplo clique/reenvio não duplica nada.
loja.post("/rep-recebido-acao", async (c) => {
  const rep = await repLogado(c);
  if (!rep) return c.json({ erro: "rep_invalido" }, 403);
  const b = await c.req.json<{ id?: string; acao?: string }>().catch(() => ({} as { id?: string; acao?: string }));
  const id = String(b.id || "").trim(), acao = String(b.acao || "").trim();
  const p = id ? await carregarConf(c.env, id, rep.id) : null;
  if (!p) return c.json({ erro: "nao_encontrado", msg: "Pedido não encontrado." }, 404);
  if (p.sync !== "conferencia") return c.json({ erro: "ja_tratado", msg: p.sync === "cancelado" ? "Esse pedido já foi cancelado." : "Esse pedido já foi enviado à Big Tricot." }, 409);
  const mudou = (r: unknown) => Number((r as { meta?: { changes?: number } })?.meta?.changes ?? 0) > 0;

  if (acao === "cancelar") {
    const r = await c.env.DB.prepare("UPDATE pedidos SET erp_sync_status='cancelado', rep_conf_fase=NULL WHERE id=? AND canal='loja_b2b' AND erp_sync_status='conferencia' AND rep_resp_id=?").bind(id, rep.id).run();
    if (!mudou(r)) return c.json({ erro: "ja_tratado", msg: "Esse pedido já foi tratado." }, 409);
    await c.env.DB.prepare("DELETE FROM erp_reserva WHERE pedido_id=?").bind(id).run().catch(() => {}); // devolve o estoque
    return c.json({ ok: true, msg: "Pedido cancelado. As peças voltaram para o estoque." });
  }
  if (acao !== "confirmar") return c.json({ erro: "acao_invalida" }, 400);
  if (!String(p.prazo || "").trim()) return c.json({ erro: "sem_forma_pagamento", msg: "Escolha a forma de pagamento antes de confirmar." }, 400);

  // Revalida a disponibilidade AGORA (reserva pode ter vencido). Refaz a reserva do próprio pedido de forma atômica,
  // sem mexer na janela configurada. Interruptor de reservas desligado → não há reserva a validar.
  const reservar = await flagLigado(c.env, FLAG_RESERVAS);
  const itens = await itensConf(c.env, id);
  const foraLinha = await conferirForaDeLinha(c.env, await pessoaDaSessao(c.env, await sessaoLoja(c)), String(p.cliente_id || ""), itens.map((i) => ({ ref: String(i.ref || ""), cor: String(i.cor || ""), tam: String(i.erp_tam || ""), qtd: Number(i.qtd) || 0 })), id);
  if (foraLinha.faltas.length) return c.json({ erro: "sem_estoque", msg: MSG_SEM_ESTOQUE_FL, faltas: foraLinha.faltas }, 409);
  let alvo: Awaited<ReturnType<typeof montarReservaAtomica>>["alvo"] = [];
  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare("UPDATE pedidos SET erp_sync_status='pendente', vendedor=?, loja_fase='enviado', erp_liberado=0, rep_conf_fase=NULL, rep_conf_em=datetime('now'), reserva_perdida_em=NULL WHERE id=? AND canal='loja_b2b' AND erp_sync_status='conferencia' AND rep_resp_id=?").bind(rep.nome, id, rep.id),
  ];
  if (reservar) {
    const rr = await montarReservaAtomica(c.env, id, itens.map((i) => ({ ref: String(i.ref || ""), cor: String(i.cor || ""), tam: String(i.erp_tam || ""), qtd: Number(i.qtd) || 0, doEstoque: foraLinha.marcar.includes(String(i.ref || "").trim().toLowerCase()) })));
    alvo = rr.alvo; stmts.push(...rr.stmts);
  }
  stmts.push(...marcarDeEstoque(c.env, id, foraLinha.marcar));
  const res = await c.env.DB.batch(stmts);
  if (!mudou(res[0])) {
    // alguém já tratou entre a leitura e a escrita: a reserva refeita acima pertence a um pedido que não é mais nosso → só limpa se cancelado
    return c.json({ erro: "ja_tratado", msg: "Esse pedido já foi tratado." }, 409);
  }
  const faltas = alvo.length ? await faltasDaReserva(c.env, id, alvo) : [];
  if (faltas.length) {
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM erp_reserva WHERE pedido_id=?").bind(id),
      c.env.DB.prepare("UPDATE pedidos SET erp_sync_status='conferencia', vendedor='', loja_fase='conferencia', rep_conf_fase='conferindo', rep_conf_em=NULL, reserva_perdida_em=datetime('now') WHERE id=? AND erp_sync_status='pendente' AND rep_resp_id=?").bind(id, rep.id),
    ]);
    return c.json({ erro: "sem_estoque", msg: "Algumas peças não estão mais disponíveis. Ajuste as quantidades (ou remova o item) e confirme de novo.", faltas }, 409);
  }
  return c.json({ ok: true, msg: "Pedido confirmado e enviado à Big Tricot." });
});

// O REP libera o acesso de um cliente da CARTEIRA DELE: gera uma senha aleatória (só o hash fica guardado), mostrada UMA vez
// pra ele repassar pelo WhatsApp DELE (a loja não envia nada). Só cliente liberado, sem senha ainda e com CNPJ único;
// redefinir senha existente é só da Big. Troca atômica (só grava se ainda não tinha senha) + limite diário + registro.
loja.post("/rep-liberar-acesso", async (c) => {
  const rep = await repLogado(c);
  if (!rep) return c.json({ erro: "rep_invalido" }, 403);
  const b = await c.req.json<{ cliente_id?: string }>().catch(() => ({} as { cliente_id?: string }));
  const cli = b.cliente_id ? await c.env.DB.prepare(
    "SELECT id, nome, fantasia, cnpj, COALESCE(whatsapp,'') AS whatsapp, COALESCE(telefone,'') AS telefone, COALESCE(bloqueado,0) AS bloqueado, COALESCE(codigo_erp,'') AS codigo_erp, " +
    "COALESCE(rep_codigo,'') AS rep_codigo, COALESCE(representante,'') AS representante, COALESCE(loja_status,'') AS loja_status, COALESCE(senha_hash,'') AS senha_hash FROM clientes WHERE id=? LIMIT 1"
  ).bind(String(b.cliente_id)).first<{ id: string; nome: string | null; fantasia: string | null; cnpj: string | null; whatsapp: string; telefone: string; bloqueado: number; codigo_erp: string; rep_codigo: string; representante: string; loja_status: string; senha_hash: string }>() : null;
  if (!cli) return c.json({ erro: "nao_encontrado", msg: "Cliente não encontrado." }, 404);
  if (!(await repVeCliente(c.env, rep.id, cli.rep_codigo, cli.representante))) return c.json({ erro: "cliente_fora_carteira", msg: "Esse cliente não está na sua carteira." }, 403);
  if (Number(cli.bloqueado) === 1) return c.json({ erro: "cliente_bloqueado", msg: "Esse cliente está bloqueado. Fale com a Big Tricot." }, 403);
  if (!clienteLiberado(cli.codigo_erp, cli.loja_status, cli.rep_codigo, cli.representante)) return c.json({ erro: "cadastro_em_analise", msg: "O cadastro desse cliente ainda está em análise." }, 403);
  if (cli.senha_hash) return c.json({ erro: "ja_tem_acesso", msg: "Esse cliente já tem acesso. Para redefinir a senha, fale com a Big Tricot." }, 409);
  const d = soDigitos(cli.cnpj);
  if (d.length !== 11 && d.length !== 13 && d.length !== 14) return c.json({ erro: "sem_documento", msg: "Esse cliente está sem CNPJ válido no cadastro. Fale com a Big Tricot." }, 400);
  const doc = d.length === 13 ? d.padStart(14, "0") : d;
  const rep2 = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM clientes WHERE id<>? AND LTRIM(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-',''),' ',''),'0') = ?").bind(cli.id, semZeros(d)).first<{ n: number }>();
  if (Number(rep2?.n || 0) > 0) return c.json({ erro: "documento_repetido", msg: "Esse CNPJ está em mais de um cadastro. Fale com a Big Tricot para resolver." }, 409);
  const lim = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM loja_acesso_log WHERE rep_id=? AND quando >= datetime('now','-1 day')").bind(rep.id).first<{ n: number }>().catch(() => null);
  if (Number(lim?.n || 0) >= 40) return c.json({ erro: "limite_diario", msg: "Limite diário de liberações atingido. Tente amanhã ou fale com a Big Tricot." }, 429);
  const senha = gerarSenhaTemporaria();
  const hash = await hashSenha(senha);
  const r = await c.env.DB.prepare("UPDATE clientes SET senha_hash=?, senha_atualizada_em=datetime('now'), acesso_token=NULL, senha_temporaria=1 WHERE id=? AND COALESCE(senha_hash,'')=''").bind(hash, cli.id).run();
  if (Number((r as { meta?: { changes?: number } })?.meta?.changes ?? 0) <= 0) return c.json({ erro: "ja_tem_acesso", msg: "Esse cliente já tem acesso." }, 409);
  await c.env.DB.prepare("INSERT INTO loja_acesso_log (id, cliente_id, rep_id) VALUES (?,?,?)").bind(uid(), cli.id, rep.id).run().catch(() => {});
  const codLink = await linkCodigoDoRep(c.env, rep.id).catch(() => "");
  return c.json({ ok: true, nome: cli.fantasia || cli.nome || "", cnpj: doc, senha, whatsapp: soDigitos(cli.whatsapp) || soDigitos(cli.telefone), loja: "https://pedidos.bigtricot.com.br/" + (codLink ? "?r=" + encodeURIComponent(codLink) + "&m=pedido" : "") });
});

// FICHA CADASTRAL do cliente da carteira do rep — SÓ LEITURA (não altera nada, não toca no Syntech). Cada rep vê só a própria carteira.
loja.get("/rep-cliente-ficha", async (c) => {
  const rep = await repLogado(c);
  if (!rep) return c.json({ erro: "rep_invalido" }, 403);
  const id = String(c.req.query("id") || "").trim();
  const cli = id ? await c.env.DB.prepare(
    "SELECT id, nome, razao_social, fantasia, cnpj, inscricao_estadual, contato, telefone, whatsapp, email, endereco, numero, complemento, bairro, cep, cidade, uf, representante, " +
    "COALESCE(codigo_erp,'') AS codigo_erp, COALESCE(rep_codigo,'') AS rep_codigo, loja_regiao, COALESCE(loja_cod_prazo,'') AS loja_cod_prazo, COALESCE(loja_status,'') AS loja_status, " +
    "COALESCE(bloqueado,0) AS bloqueado, CASE WHEN COALESCE(senha_hash,'') <> '' THEN 1 ELSE 0 END AS tem_senha, created_at FROM clientes WHERE id=? LIMIT 1"
  ).bind(id).first<Record<string, string | number | null>>() : null;
  if (!cli) return c.json({ erro: "nao_encontrado", msg: "Cliente não encontrado." }, 404);
  if (!(await repVeCliente(c.env, rep.id, String(cli.rep_codigo || ""), String(cli.representante || "")))) return c.json({ erro: "cliente_fora_carteira", msg: "Esse cliente não está na sua carteira." }, 403);
  const prazo = cli.loja_cod_prazo ? await c.env.DB.prepare("SELECT descricao FROM erp_prazos WHERE codigo=? LIMIT 1").bind(String(cli.loja_cod_prazo)).first<{ descricao: string }>().catch(() => null) : null;
  const t = (v: unknown) => String(v ?? "").trim();
  return c.json({
    ok: true,
    id: cli.id, codigo_erp: t(cli.codigo_erp), razao_social: t(cli.razao_social) || t(cli.nome), fantasia: t(cli.fantasia), cnpj: t(cli.cnpj), inscricao_estadual: t(cli.inscricao_estadual),
    responsavel: t(cli.contato), telefone: t(cli.telefone), whatsapp: t(cli.whatsapp), email: t(cli.email),
    endereco: t(cli.endereco), numero: t(cli.numero), complemento: t(cli.complemento), bairro: t(cli.bairro), cep: t(cli.cep), cidade: t(cli.cidade), uf: t(cli.uf),
    representante: t(cli.representante), tabela_precos: regiaoDoCliente(String(cli.loja_regiao || ""), String(cli.uf || "")) === "norte" ? "Norte / Nordeste" : "Sul / Sudeste / Centro-Oeste",
    condicoes_pagamento: prazo?.descricao || (cli.loja_cod_prazo ? "Código " + t(cli.loja_cod_prazo) : ""),
    bloqueado: Number(cli.bloqueado) === 1, liberado: clienteLiberado(String(cli.codigo_erp || ""), String(cli.loja_status || ""), String(cli.rep_codigo || ""), String(cli.representante || "")), tem_senha: Number(cli.tem_senha) === 1,
    cadastrado_em: t(cli.created_at),
  });
});

// ABAS "Pedidos" e "Histórico de compras" da ficha — SÓ LEITURA, só para cliente da carteira do rep.
// Junta os pedidos FATURADOS do Syntech (espelho erp_venda) com os pedidos do catálogo deste cliente, sem duplicar pelo número.
loja.get("/rep-cliente-historico", async (c) => {
  const rep = await repLogado(c);
  if (!rep) return c.json({ erro: "rep_invalido" }, 403);
  const id = String(c.req.query("id") || "").trim();
  const cli = id ? await c.env.DB.prepare(
    "SELECT cnpj, COALESCE(codigo_erp,'') AS codigo_erp, COALESCE(rep_codigo,'') AS rep_codigo, COALESCE(representante,'') AS representante, COALESCE(NULLIF(ultima_compra,''), ultimo_faturamento, '') AS compra_antiga FROM clientes WHERE id=? LIMIT 1"
  ).bind(id).first<{ cnpj: string | null; codigo_erp: string; rep_codigo: string; representante: string; compra_antiga: string }>() : null;
  if (!cli) return c.json({ erro: "nao_encontrado", msg: "Cliente não encontrado." }, 404);
  if (!(await repVeCliente(c.env, rep.id, cli.rep_codigo, cli.representante))) return c.json({ erro: "cliente_fora_carteira", msg: "Esse cliente não está na sua carteira." }, 403);
  const h = await historicoDosClientes(c.env);
  const faturados = h.vendasDe(cli.codigo_erp, cli.cnpj).vendas.sort((a, b) => b.numero - a.numero).slice(0, 80);
  type Item = { produto: string; ref: string; descricao: string; qtd: number; valor_unit: number };
  type Linha = { numero: string; data: string; pecas: number; valor: number; situacao: string; forma: string; syntech: boolean; itens: Item[] };
  const linhas: Linha[] = [];
  const porNumero = new Map<number, Linha>();
  const doc = soDigitos(cli.cnpj);
  if (doc.length >= 11) {
    const { results } = await c.env.DB.prepare(
      `SELECT id, erp_numero, valor_total, created_at, data_pedido, COALESCE(erp_sync_status,'') AS sync, COALESCE(aprovado_erp_em,'') AS aprovado,
              COALESCE(NULLIF(TRIM(loja_forma_desc),''), (SELECT descricao FROM erp_prazos WHERE codigo=pedidos.loja_cod_prazo LIMIT 1), '') AS forma
         FROM pedidos WHERE canal='loja_b2b'${semTeste(c, "idem")} AND COALESCE(reposicao,0)=0 AND COALESCE(status,'')<>'excluido' AND COALESCE(erp_sync_status,'')<>'rascunho'
          AND REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cliente_cnpj,''),'.',''),'/',''),'-',''),' ','')=?
        ORDER BY created_at DESC LIMIT 60`
    ).bind(doc).all<{ id: string; erp_numero: number | null; valor_total: number | null; created_at: string | null; data_pedido: string | null; sync: string; aprovado: string; forma: string }>();
    for (const p of results || []) {
      const { results: its } = await c.env.DB.prepare("SELECT produto, ref, cor_grade, tamanho, qtd, valor_unit FROM pedido_itens WHERE pedido_id=? ORDER BY rowid")
        .bind(p.id).all<{ produto: string | null; ref: string | null; cor_grade: string | null; tamanho: string | null; qtd: number | null; valor_unit: number | null }>();
      const itens = (its || []).map((i) => ({ produto: String(i.produto || ""), ref: String(i.ref || ""), descricao: [i.cor_grade, i.tamanho].map((x) => String(x || "").trim()).filter(Boolean).join(" · "), qtd: Number(i.qtd) || 0, valor_unit: Number(i.valor_unit) || 0 }));
      const situacao = p.sync === "cancelado" ? "Cancelado" : p.sync === "faturado" ? "Faturado" : p.aprovado.trim() ? "Aprovado" : p.sync === "erro" ? "Com erro" : p.sync === "conferencia" ? "Em conferência" : "Enviado para a Big Tricot";
      const linha: Linha = {
        numero: p.erp_numero ? String(p.erp_numero) : p.id.slice(0, 8).toUpperCase(), data: String(p.created_at || p.data_pedido || "").slice(0, 10),
        pecas: itens.reduce((s, i) => s + i.qtd, 0), valor: Number(p.valor_total) || itens.reduce((s, i) => s + i.qtd * i.valor_unit, 0), situacao, forma: String(p.forma || ""), syntech: !!p.erp_numero, itens,
      };
      linhas.push(linha);
      if (p.erp_numero) porNumero.set(Number(p.erp_numero), linha);
    }
  }
  for (const v of faturados) {
    const { results: its } = await c.env.DB.prepare("SELECT ref, produto, tamanho, qtd, preco FROM erp_venda_item WHERE numero=? ORDER BY seq")
      .bind(v.numero).all<{ ref: string | null; produto: string | null; tamanho: string | null; qtd: number | null; preco: number | null }>();
    const itens = (its || []).map((i) => ({ produto: String(i.produto || ""), ref: String(i.ref || ""), descricao: String(i.tamanho || ""), qtd: Number(i.qtd) || 0, valor_unit: Number(i.preco) || 0 }));
    const dados: Linha = { numero: String(v.numero), data: v.data, pecas: v.pecas, valor: v.valor, situacao: "Faturado", forma: "", syntech: true, itens };
    const ja = porNumero.get(v.numero);
    if (ja) { const forma = ja.forma; Object.assign(ja, dados); ja.forma = forma; } else linhas.push(dados);
  }
  linhas.sort((a, b) => b.data.localeCompare(a.data));
  return c.json({ ok: true, resumo: h.resumo(cli.codigo_erp, cli.cnpj, cli.compra_antiga), pedidos: linhas });
});

// DIAGNÓSTICO do RISCADO da Edição Limitada (HTML, público gated por ?k=). Fica aqui (em
// /api/loja/) porque no domínio do catálogo só esses caminhos chegam no worker — e aqui não
// há sessão do sistema. Mostra, por peça EL: preço CHEIO (sul0), COM desconto (sul), % e se
// risca. Abra: pedidos.bigtricot.com.br/api/loja/el-diag?k=bt-eldiag
loja.get("/el-diag", async (c) => {
  if (String(c.req.query("k") || "").trim() !== "bt-eldiag") {
    return new Response("Diagnóstico EL — abra com a chave: /api/loja/el-diag?k=bt-eldiag", { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  const cat = await gerarCatalogoSite(c.env);
  const cfgv = ((await c.env.DB.prepare("SELECT valor FROM config WHERE chave='desc_el_pct'").first<{ valor: string | null }>().catch(() => null))?.valor || "0").trim();
  const prods = ((cat.produtos as Array<Record<string, unknown>>) || []).filter((p) => p._edicao_limitada);
  const esc = (s: unknown) => String(s ?? "").replace(/[&<>]/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[m] as string));
  const brl = (n: unknown) => "R$ " + (Number(n) || 0).toFixed(2).replace(".", ",");
  let rows = "";
  for (const p of prods) {
    for (const gr of ((p.grupos as Array<Record<string, unknown>>) || [])) {
      for (const l of ((gr.linhas as Array<Record<string, unknown>>) || [])) {
        const ll = l as Record<string, unknown>;
        const sul0 = ll.sul0, sul = ll.sul;
        const risca = sul0 != null && Number(sul0) > Number(sul);
        rows += `<tr><td>${esc(p.id)}</td><td>${esc(ll.rotulo || gr.titulo || "")}</td><td class=r>${sul0 != null ? brl(sul0) : "—"}</td><td class=r>${brl(sul)}</td><td class=c>${esc(p._desc_pct)}%</td><td class=c>${risca ? "✅ risca" : "— sem risco"}</td></tr>`;
      }
    }
  }
  if (!rows) rows = `<tr><td colspan=6 style="text-align:center;color:#8a8073">Nenhum produto de Edição Limitada com estoque.</td></tr>`;
  const htmlOut = `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Diagnóstico EL</title>` +
    `<style>body{font-family:system-ui,-apple-system,sans-serif;padding:18px;color:#24201d}table{border-collapse:collapse;width:100%;max-width:980px}th,td{border:1px solid #e2ddd3;padding:7px 10px;font-size:14px}th{background:#f3efe8;text-align:left}td.r{text-align:right}td.c{text-align:center}h1{font-size:20px}.note{color:#555;margin:10px 0 18px;max-width:980px;line-height:1.55;background:#fff7ed;border:1px solid #f0d9c4;border-radius:10px;padding:12px 14px}</style>` +
    `<h1>Diagnóstico — preços da Edição Limitada</h1>` +
    `<div class=note>Desconto manual configurado na Gestão (<b>desc_el_pct</b>): <b>${esc(cfgv)}%</b>.<br><br>` +
    `Pra aparecer o <b>riscado</b> (de/por), a coluna <b>Preço cheio</b> tem que ser MAIOR que o <b>Preço com desconto</b> → aí a coluna <b>Risca?</b> mostra ✅.<br>` +
    `Se o <b>% desc = 0</b> e os dois preços são IGUAIS: não há desconto configurado. Ponha o preço <b>CHEIO</b> no Syntech e defina o <b>%</b> na Gestão → Configurar catálogo → Loja B2B.</div>` +
    `<table><thead><tr><th>Modelo</th><th>Peça</th><th>Preço cheio</th><th>Com desconto</th><th>% desc</th><th>Risca?</th></tr></thead><tbody>${rows}</tbody></table>`;
  return new Response(htmlOut, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
});

// DIAGNÓSTICO — POR QUE O AVISO DE WHATSAPP NÃO CHEGA
// Mostra, sem enviar nada: flags (zapi/reservas/carrinho), janela de envio, tempos,
// e o estado real dos carrinhos em rascunho da loja (telefone resolvido, mascarado,
// e se cada lembrete ainda consegue disparar antes do carrinho expirar).
// Abra: pedidos.bigtricot.com.br/api/loja/wa-diag?k=bt-wadiag
loja.get("/wa-diag", async (c) => {
  if (String(c.req.query("k") || "").trim() !== "bt-wadiag") {
    return new Response("Diagnóstico WhatsApp — abra com a chave: /api/loja/wa-diag?k=bt-wadiag", { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  const DB = c.env.DB;
  const cfg = async (chave: string): Promise<string> => ((await DB.prepare("SELECT valor FROM config WHERE chave=? LIMIT 1").bind(chave).first<{ valor: string | null }>().catch(() => null))?.valor || "").trim();
  const num = (s: string, padrao: number) => { const n = Math.trunc(Number(s)); return Number.isFinite(n) ? n : padrao; };
  const digits = (s: unknown) => String(s ?? "").replace(/\D+/g, "");
  const mask = (t: string) => { const d = digits(t); return d ? (d.length <= 4 ? d : d.slice(0, 2) + "·····" + d.slice(-4)) + ` (${d.length} díg.)` : "—"; };
  const esc = (s: unknown) => String(s ?? "").replace(/[&<>]/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[m] as string));
  const fromSql = (s: string | null) => (s ? new Date(String(s).replace(" ", "T") + "Z").getTime() : null);
  const horaSP = () => { try { return Number(new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", hour12: false }).format(new Date()).replace(/\D/g, "")); } catch { return new Date().getUTCHours() - 3; } };
  const fmtSP = (ms: number | null) => { if (ms == null) return "—"; try { return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(ms)).replace(", ", " "); } catch { return "—"; } };

  const zapi = await cfg("zapi_ativo");
  const reservas = await cfg("reservas_ativo");
  const carrinho = await cfg("aviso_carrinho_ativo");
  const hIni = num(await cfg("envio_hora_ini"), 8), hFim = num(await cfg("envio_hora_fim"), 20);
  const minCarr = Math.max(1, num(await cfg("aviso_carrinho_minutos"), 60));
  const hSP = horaSP();
  const naJanela = hIni <= hFim ? (hSP >= hIni && hSP < hFim) : (hSP >= hIni || hSP < hFim);
  const now = Date.now();
  const agoraSP = (() => { try { return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }).format(new Date()); } catch { return `${hSP}h`; } })();
  const agoraUTC = (() => { try { return new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", hour: "2-digit", minute: "2-digit" }).format(new Date()); } catch { return ""; } })();

  type Row = { id: string; erp_numero: number | null; vendedor: string | null; cliente_id: string | null; cliente_nome: string | null; created_at: string | null; data_pedido: string | null; exp: string | null; a2: string | null; ac: string | null; nut: number };
  const rows = ((await DB.prepare(
    `SELECT id, erp_numero, COALESCE(vendedor,'') AS vendedor, cliente_id, COALESCE(cliente_nome,'') AS cliente_nome,
            created_at, data_pedido, reserva_expira_em AS exp, reserva_aviso2_em AS a2, aviso_carrinho_em AS ac, COALESCE(reserva_noturna,0) AS nut
       FROM pedidos WHERE canal='loja_b2b' AND COALESCE(erp_sync_status,'')='rascunho'
      ORDER BY COALESCE(created_at, data_pedido) DESC LIMIT 12`
  ).all<Row>().catch(() => ({ results: [] as Row[] }))).results) || [];

  let tr = "";
  for (const p of rows) {
    // resolve destino igual ao destinoDoPedido (rep → representantes.whatsapp; senão clientes.whatsapp||telefone)
    let tel = "", quem = "";
    if (p.vendedor) { const r = await DB.prepare("SELECT whatsapp FROM representantes WHERE lower(nome)=lower(?) LIMIT 1").bind(p.vendedor).first<{ whatsapp: string | null }>().catch(() => null); tel = digits(r?.whatsapp); quem = "Rep: " + esc(p.vendedor); }
    else { const r = await DB.prepare("SELECT COALESCE(whatsapp,'') AS w, COALESCE(telefone,'') AS t FROM clientes WHERE id=? LIMIT 1").bind(p.cliente_id).first<{ w: string; t: string }>().catch(() => null); tel = digits(r?.w) || digits(r?.t); quem = "Cliente"; }
    const criadoMs = fromSql(p.created_at || p.data_pedido), expMs = fromSql(p.exp);
    const minExpira = expMs ? Math.round((expMs - now) / 60000) : null;
    const dispAbandono = criadoMs != null ? now >= criadoMs + minCarr * 60000 : false;        // já passou o tempo p/ disparar
    const abandonoAindaDaTempo = (criadoMs != null && expMs != null) ? (criadoMs + minCarr * 60000) < expMs : true; // dispara ANTES de expirar?
    const aviso2Elegivel = expMs != null && now >= expMs - 3600000;                              // ~1h antes de vencer
    // motivos por linha
    const motivos: string[] = [];
    if (!tel) motivos.push("❌ SEM TELEFONE no " + (p.vendedor ? "cadastro do representante" : "cadastro do cliente (nosso sistema)"));
    else if (tel.replace(/^55/, "").length < 10) motivos.push("⚠️ telefone curto (falta DDD/9?)");
    if (p.ac) motivos.push("carrinho: já avisado " + esc(fmtSP(fromSql(p.ac))));
    else if (!carrinho) motivos.push("carrinho: flag desligada");
    else if (!abandonoAindaDaTempo) motivos.push(`carrinho: ⏱ reserva expira antes dos ${minCarr} min → nunca dispara`);
    else if (!dispAbandono) motivos.push(`carrinho: aguardando (${minCarr} min após criar)`);
    else motivos.push("carrinho: ✅ pronto p/ disparar no próximo cron");
    if (p.a2) motivos.push("vencimento: já avisado " + esc(fmtSP(fromSql(p.a2))));
    else if (!reservas) motivos.push("vencimento: flag reservas desligada");
    else if (!aviso2Elegivel) motivos.push("vencimento: ainda falta >1h p/ vencer");
    else motivos.push("vencimento: ✅ elegível (próximo cron, ≤5 min)");
    tr += `<tr><td>${p.erp_numero ? "#" + p.erp_numero : esc(p.id).slice(0, 8)}</td><td>${quem}<br><small>${esc(p.cliente_nome)}</small></td><td>${esc(mask(tel))}</td><td>${esc(fmtSP(criadoMs))}</td><td>${esc(fmtSP(expMs))}${minExpira != null ? `<br><small>${minExpira} min</small>` : ""}</td><td style="font-size:12.5px">${motivos.map(esc).join("<br>")}</td></tr>`;
  }
  if (!rows.length) tr = `<tr><td colspan=6 style="text-align:center;color:#8a8073">Nenhum carrinho em rascunho na loja agora.</td></tr>`;

  const chip = (on: boolean, txt: string) => `<span style="display:inline-block;padding:3px 10px;border-radius:999px;font-size:13px;font-weight:700;background:${on ? "#dcfce7" : "#fee2e2"};color:${on ? "#166534" : "#991b1b"}">${on ? "LIGADO" : "DESLIGADO"} · ${txt}</span>`;
  const html = `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Diagnóstico WhatsApp</title>` +
    `<style>body{font-family:system-ui,-apple-system,sans-serif;padding:18px;color:#24201d;line-height:1.5}table{border-collapse:collapse;width:100%;max-width:1100px}th,td{border:1px solid #e2ddd3;padding:7px 10px;font-size:13.5px;vertical-align:top}th{background:#f3efe8;text-align:left}h1{font-size:20px}.box{max-width:1100px;background:#fff7ed;border:1px solid #f0d9c4;border-radius:10px;padding:12px 14px;margin:10px 0 16px}.chips>*{margin:3px 6px 3px 0}small{color:#6b6257}</style>` +
    `<h1>Diagnóstico — avisos de WhatsApp</h1>` +
    `<div class=box><div class=chips>${chip(zapi === "1", "WhatsApp (zapi_ativo)")} ${chip(reservas === "1", "Avisos de reserva (reservas_ativo)")} ${chip(carrinho === "1", "Carrinho abandonado (aviso_carrinho_ativo)")}</div>` +
    `<div style="margin-top:10px">⏰ Janela de envio: <b>${hIni}h–${hFim}h</b> · agora em Brasília são <b>${agoraSP}</b> (UTC ${agoraUTC}) → <b>${naJanela ? "✅ DENTRO da janela" : "⛔ FORA da janela (não envia agora)"}</b></div>` +
    `<div>🛒 Carrinho abandonado dispara <b>${minCarr} min</b> após criar (config <code>aviso_carrinho_minutos</code>).</div>` +
    `<div style="margin-top:8px;font-size:13px">Para o aviso SAIR: a flag correspondente tem que estar <b>LIGADA</b>, <b>zapi_ativo=1</b>, estar <b>dentro da janela</b>, haver <b>telefone</b> no cadastro (do cliente no nosso sistema, ou do representante) e o lembrete ainda ter <b>tempo de disparar antes do carrinho expirar</b>.</div></div>` +
    `<table><thead><tr><th>Pedido</th><th>Destino</th><th>Telefone</th><th>Criado</th><th>Expira</th><th>Situação dos lembretes</th></tr></thead><tbody>${tr}</tbody></table>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
});
