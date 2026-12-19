import { Hono } from "hono";
import { enriquecerCliente, mapasCliente } from "./cliente-razao";
import { paginasParaGravar } from "./travas-escrita";
import { cors } from "hono/cors";
import { pedidos } from "./routes/pedidos";
import { trocarItem } from "./routes/trocar-item";
import { clientes } from "./routes/clientes";
import { modelos, cores, tiposFio, tamanhos, tasseis, prestadores, costura, operadores, usuarios } from "./routes/catalogo";
import { acesso } from "./routes/acesso";
import { guardaDeAcesso, anotarOperacao } from "./acesso-guard";
import { soEquipamentoAtivo, equipamentoDe, modosAtivos, MSG_FORA_DA_FABRICA } from "./acesso";
import { producao, avisarCorteUrgencia } from "./routes/producao";
import { pausas } from "./routes/pausas";
import { acessosLoja } from "./routes/acessos-loja";
import { visibilidade } from "./routes/visibilidade";
import { central } from "./routes/central";
import { expedicao } from "./routes/expedicao";
import { romaneios } from "./routes/romaneios";
import { reposicaoDefeito } from "./reposicao-defeito";
import { dashboard } from "./routes/dashboard";
import { push } from "./routes/push";
import { produtos, insumos, fornecedores, formasPagamento, lembreteReposicao } from "./routes/produtos";
import { representantes, comercial, enviarRelatoriosSemanais } from "./routes/comercial";
import { funil } from "./routes/funil";
import { parceiros, vitrineHtml, cadastroHtml } from "./routes/parceiros";
import { materiais, avisarEstoqueMinimo } from "./routes/materiais";
import { colecoes } from "./routes/colecoes";
import { etiquetas } from "./routes/etiquetas";
import { atendimento, followupAtendimento, sincronizarPedidos, posVendaRecompra, prospeccaoCatalogo, processarCampanhas, processarAgendamentos, processarGruposPosts, parabensAniversario, juntarDuplicadosAtend, cruzarContatosBase, sincronizarNomesWhatsapp, enriquecerClientesCnpj, fecharInativos24h } from "./routes/atendimento";
import { assistente } from "./routes/assistente";
import { relatorios } from "./routes/relatorios";
import { placar } from "./routes/placar";
import { ia } from "./routes/ia";
import { guardaIA } from "./ia";
import { tecelagem } from "./routes/tecelagem";
import { setores } from "./routes/setores";
import { integracao, construirLojaHtml } from "./routes/integracao";
import { expirarCarrinhosVencidos, liberarFaturadosAntigos } from "./loja-estoque";
import { expirarConferenciasVencidas } from "./loja-rep-conferencia";
import { processarLembretes } from "./pedido-lembretes";
import { processarAvisosReserva, processarCarrinhoAbandonado } from "./reserva-avisos";
import { enviarWhatsapp } from "./routes/atendimento";
import { loja, abrirSessaoInterna, sessaoInternaAtual, setCookieInterno, abrirSimulador } from "./routes/loja";
import { reposicao } from "./routes/reposicao";
import { estoqueSaida } from "./routes/estoque-saida";
import { reservas } from "./routes/reservas";
import { limpeza } from "./routes/limpeza";
import { saldos } from "./routes/saldos";
import { usuarioLogado, lerCookie, COOKIE_SESSAO } from "./sessao";
import { permissoesDoUsuario } from "./permissoes";
import compras from "./routes/compras";
import { fichas } from "./routes/fichas";
import { fichaTecnica } from "./routes/ficha-tecnica";
import { fioLotes } from "./routes/fio-lotes";
import { chat } from "./routes/chat";

export interface Env {
  DB: D1Database;
  BUCKET: R2Bucket;
  ASSETS: Fetcher;
  AI: Ai;
  // Service binding para o worker de atividade do catálogo (bt-atividade).
  // Necessário porque Worker→Worker no mesmo *.workers.dev dá 404 por fetch normal.
  ATIVIDADE?: Fetcher;
  // Web Push (notificação de pedido novo). Definidos em wrangler.jsonc › vars.
  VAPID_PUBLIC?: string;
  VAPID_JWK?: string;
  VAPID_SUBJECT?: string;
  // Digital Asset Links do app Android (TWA/PWABuilder) — preenchido quando o
  // instalador é gerado (fingerprint SHA-256). Ver wrangler.jsonc › vars.
  ASSETLINKS?: string;
  // Chave da INTEGRAÇÃO com o ERP (ponte Syntech/Firebird → porta de entrada).
  // Definida como SEGREDO do ambiente (não vai no código). A ponte envia no header
  // X-Integracao-Token; se não bater (ou não estiver definida), a entrada é recusada.
  INTEGRACAO_TOKEN?: string;
  // SEGUNDO token da ponte, SÓ para ROTAÇÃO sem parar: durante a troca, o sistema aceita
  // INTEGRACAO_TOKEN e INTEGRACAO_TOKEN_2 ao mesmo tempo. Fora da troca, fica vazio/ausente.
  INTEGRACAO_TOKEN_2?: string;
  // Conta de serviço do Firebase (projeto bigtricot-catalogo) para escrever o
  // catálogo no site. É o JSON inteiro da chave, guardado como SEGREDO no
  // Cloudflare. Nunca vai no código/repositório.
  FIREBASE_SA?: string;
  // Envio de e-mail (reset de senha do representante) via Resend.
  // RESEND_API_KEY é SEGREDO (não vai no código). EMAIL_FROM é o remetente
  // verificado no Resend (ex.: "Big Tricot <naoresponda@bigtricot.com.br>").
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  // Nome do ambiente ("staging" no Worker de teste; ausente/outro em produção). Definido em
  // wrangler.staging.jsonc › vars. Usado como TRAVA de segurança do WhatsApp: quando é "staging",
  // o envio só vai para números da allowlist (config zapi_allowlist).
  AMBIENTE?: string;
}

const app = new Hono<{ Bindings: Env }>();

// CORS: só as origens da própria Big Tricot (antes liberava QUALQUER site — "*").
// Pedido de servidor (ponte/placar) não manda Origin, então não é afetado.
const ORIGENS_OK = new Set([
  "https://vendas.bigtricot.com.br",     // área do representante
  "https://pedidos.bigtricot.com.br",    // loja do cliente
  "https://cadastro.bigtricot.com.br",   // auto-cadastro da loja
  "https://rolagem-de-fase.andre-sellmac.workers.dev", // app da equipe / desktop
]);
// ── CABEÇALHOS DE SEGURANÇA em TODA resposta (API + SPA + estáticos) ──────────
// nosniff: o navegador não "adivinha" o tipo do conteúdo. frame-ancestors: só a área do rep e o
// app da equipe podem embutir num iframe (no lugar do X-Frame-Options, que não aceita 2 domínios).
// no-referrer: não vaza a URL (que pode ter token) pra outros sites. HSTS: sempre HTTPS.
app.use("*", async (c, next) => {
  await next();
  try {
    // Reembrulha a resposta com uma cópia MUTÁVEL dos cabeçalhos (set direto nem sempre persiste
    // em respostas de assets/SPA) e adiciona os cabeçalhos de segurança.
    const h = new Headers(c.res.headers);
    h.set("X-Content-Type-Options", "nosniff");
    h.set("Referrer-Policy", "no-referrer");
    h.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    h.set("Content-Security-Policy", "frame-ancestors 'self' https://vendas.bigtricot.com.br https://pedidos.bigtricot.com.br https://sistema.bigtricot.com.br https://rolagem-de-fase.andre-sellmac.workers.dev");
    // Nenhuma tela usa câmera/microfone/localização — desliga essas permissões no navegador.
    h.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    c.res = new Response(c.res.body, { status: c.res.status, statusText: c.res.statusText, headers: h });
  } catch { /* não quebra a resposta se algo der errado */ }
});
// A página pública "Onde comprar" (site externo ao repositório) só pode LER a lista pública de lojas parceiras, nada mais.
const ORIGEM_ONDE_COMPRAR = "https://ondecomprar.bigtricot.com.br";
app.use("/api/*", cors({
  origin: (o, c) => (o && (ORIGENS_OK.has(o) || (o === ORIGEM_ONDE_COMPRAR && c.req.path === "/api/parceiros/publico")) ? o : ""),   // origem desconhecida → sem header (navegador bloqueia)
  allowHeaders: ["Content-Type", "Authorization", "X-Auth-Token", "X-Integracao-Token"],
  allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
  credentials: true,
}));

// ── BARREIRA DE ACESSO (sessão) EM TODAS AS ROTAS /api ───────────────────────
// Antes, cada rota se defendia sozinha (e MUITAS ficavam abertas: /api/usuarios,
// representantes, funil, parceiros, dashboard, materiais, etc.). Agora, por PADRÃO,
// toda rota /api exige uma SESSÃO de equipe válida (token Bearer conferido no banco).
// Sem sessão → 401. Só passam sem sessão as rotas da LISTA PÚBLICA abaixo, que têm
// a própria proteção (token da ponte, chave do placar, CNPJ da loja) ou são abertas
// por natureza (login, webhook do WhatsApp, vitrine). As rotas que já chamam
// exigirFuncao continuam valendo por cima (defesa em profundidade).
function rotaPublica(path: string): boolean {
  // Tela de login (equipe) e saúde do serviço.
  if (path === "/api/health") return true;
  // Acesso: dados do aparelho, confirmação por operação e desbloqueio (cada um confere o que precisa).
  if (path === "/api/acesso/equipamento" || path === "/api/acesso/autorizar" || path === "/api/acesso/desbloquear" || path === "/api/acesso/pessoas") return true;
  if (path === "/api/usuarios/login" || path === "/api/usuarios/definir-senha" || path === "/api/usuarios/por-setor" || path === "/api/usuarios/logout") return true;
  // Notificações push (service worker / navegador).
  if (path === "/api/push/public-key" || path === "/api/push/unsubscribe") return true;
  // Webhook do WhatsApp (Z-API) — chamado pela Z-API, sem login.
  if (path === "/api/atendimento/webhook") return true;
  // Arquivo de mídia do atendimento (foto/áudio/vídeo/PDF). O nome é um uid ALEATÓRIO
  // (link-capacidade) e serve SÓ objetos do R2 'atend/'. Precisa ser público pra a Z-API
  // BAIXAR a mídia e entregar ao cliente, e pro <img> do CRM carregar. É só leitura (GET).
  if (path.startsWith("/api/atendimento/arquivo/")) return true;
  // PONTE (Syntech): confere o próprio X-Integracao-Token em cada rota.
  if (path.startsWith("/api/integracao/")) return true;
  // Placar externo (Ryze): chave própria (SHA-256 no código).
  if (path === "/api/placar" || path.startsWith("/api/placar/")) return true;
  // LOJA (cliente/representante): identidade por CNPJ — NÃO usa sessão de equipe.
  if (path.startsWith("/api/loja/")) return true;
  // Vitrine pública de lojas parceiras + auto-cadastro do parceiro.
  if (path === "/api/parceiros/publico" || path === "/api/parceiros/autocadastro") return true;
  return false;
}
// Rotas /api cujos dados pertencem a TELAS específicas (qualquer uma das listadas libera). Admin sempre passa.
const PAGINAS_DA_API: { prefixo: string; paginas: string[]; funcoes?: string[]; soEscrita?: boolean }[] = [
  { prefixo: "/api/tecelagem", paginas: [] },   // Controle da Tecelagem: só admin
  { prefixo: "/api/funil", paginas: ["comercial"] },
  { prefixo: "/api/parceiros", paginas: ["comercial"] },
  { prefixo: "/api/relatorios", paginas: ["todos-pedidos"] },
  { prefixo: "/api/romaneios", paginas: ["romaneios", "costura", "corte", "expedicao", "pedidos"] },
  // A função de imprimir etiquetas abre a tela sozinha (main.tsx): o servidor aceita a mesma coisa.
  { prefixo: "/api/etiquetas", paginas: ["cadastros", "expedicao", "pedidos", "estoque"], funcoes: ["pedido.etiquetas", "expedicao.etiquetas"] },
  { prefixo: "/api/colecoes", paginas: ["cadastros", "produtos", "comercial"] },
  { prefixo: "/api/dashboard", paginas: ["tv-dashboard", "tv-novo-pedido"], soEscrita: true },   // leitura segue aberta (protetor de tela)
];
app.use("/api/*", async (c, next) => {
  if (c.req.method === "OPTIONS") return next();           // preflight do CORS
  const url = new URL(c.req.url);
  if (rotaPublica(url.pathname)) return next();            // rotas públicas (lista acima)
  const parar = await guardaDeAcesso(c);                   // equipamento: bloqueio de tela e confirmação por operação
  if (parar) return parar;
  const u = await usuarioLogado(c.env, c);                 // confere a sessão no banco
  if (!u) return c.json({ error: "nao_autenticado", relogar: true }, 401);
  // Trava "só na fábrica" (desligada por padrão): quem não é administrador e está fora de equipamento cadastrado perde a sessão.
  if (!u.admin && !u.ia && !u.id.startsWith("term:") && (await soEquipamentoAtivo(c.env))) {
    const eq = await equipamentoDe(c.env, c);
    if (!eq || !eq.ativo || !(await modosAtivos(c.env))) return c.json({ error: "nao_autenticado", relogar: true, fora_da_fabrica: true, msg: MSG_FORA_DA_FABRICA }, 401);
  }
  // TELA × API: quem NÃO tem a tela liberada em Acessos não puxa os dados dela pelo servidor (antes só o navegador escondia).
  // Vale só para usuário configurado (o legado segue como era até o gestor configurar) e só para estas rotas.
  if (!u.admin && !u.ia) {
    const regra = PAGINAS_DA_API.find((r) => url.pathname === r.prefixo || url.pathname.startsWith(r.prefixo + "/"));
    if (regra && !(regra.soEscrita && c.req.method === "GET")) {
      const p = await permissoesDoUsuario(c.env, u.id);
      if (p.configurado && !regra.paginas.some((k) => u.paginas.includes(k)) && !regra.funcoes?.some((f) => p.funcoes.has(f)))
        return c.json({ error: "sem_permissao", tela: regra.paginas }, 403);
    }
  }
  // Gravações sem trava própria: exigem a tela correspondente (src/travas-escrita.ts).
  const telas = !u.admin && !u.ia ? paginasParaGravar(c.req.method, url.pathname) : null;
  if (telas && !telas.some((k) => u.paginas.includes(k)) && (await permissoesDoUsuario(c.env, u.id)).configurado)
    return c.json({ error: "sem_permissao", tela: telas }, 403);
  // Usuário IA: política + aprovação + duplicidade + auditoria ANTES de qualquer rota (src/ia.ts).
  if (u.ia) return guardaIA(c, u.id, next);
  await next();
  await anotarOperacao(c, u);
  // Imagens/PDFs em <img src>/<a href> não mandam header Authorization. Então, quando a chamada
  // vem autenticada pelo header (Bearer/X-Auth-Token) e ainda NÃO tem o cookie de sessão, gravamos
  // o cookie (HttpOnly) — aí as próximas requisições de imagem/arquivo carregam com a sessão.
  const auth = c.req.header("authorization") || "";
  const tokenHeader = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : (c.req.header("x-auth-token") || "").trim();
  if (tokenHeader && !lerCookie(c.req.header("cookie"), COOKIE_SESSAO)) {
    c.header("Set-Cookie", `${COOKIE_SESSAO}=${encodeURIComponent(tokenHeader)}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`, { append: true });
  }
});

// Razão social ao lado do nome fantasia: acrescenta cliente_fantasia/cliente_razao/cliente_cod/cliente_doc em todo objeto da API que tem cliente_nome (src/cliente-razao.ts). Só acrescenta campos; não grava nada.
app.use("/api/*", async (c, next) => {
  await next();
  try {
    const p = new URL(c.req.url).pathname;
    if (c.req.method !== "GET" && c.req.method !== "POST") return;
    // /api/integracao é da ponte e da loja pública (não enriquece), exceto estas telas internas que mostram cliente:
    const telaInterna = /^\/api\/integracao\/(loja-pedidos|reservas-protegidas|pcp-notificacoes|producao-necessidade|estoque-baixa-lista|reposicao-lancamentos|pendentes)(\/|$)/.test(p) && !c.req.header("X-Integracao-Token");
    if ((p.startsWith("/api/integracao") && !telaInterna) || p.startsWith("/api/placar") || p.startsWith("/api/health")) return;
    const res = c.res;
    if (!res || res.status !== 200 || !(res.headers.get("content-type") || "").includes("application/json")) return;
    const len = Number(res.headers.get("content-length") || 0);
    if (len > 4_000_000) return;
    const texto = await res.clone().text();
    if (!texto.includes("cliente_nome") && !texto.includes("\"cliente\":")) return;
    const dados = JSON.parse(texto);
    enriquecerCliente(dados, await mapasCliente(c.env));
    const h = new Headers(res.headers); h.delete("content-length");
    c.res = new Response(JSON.stringify(dados), { status: res.status, headers: h });
  } catch { /* nunca derruba a resposta original */ }
});

app.get("/api/health", (c) =>
  c.json({ ok: true, service: "rolagem-de-fase", ts: new Date().toISOString() })
);

app.route("/api/pedidos", trocarItem); // /:id/trocar-item… (antes do pedidos, que tem /:id genérico)
app.route("/api/pedidos", pedidos);
app.route("/api/clientes", clientes);
app.route("/api/modelos", modelos);
app.route("/api/cores", cores);
app.route("/api/tipos-fio", tiposFio);
app.route("/api/tamanhos", tamanhos);
app.route("/api/materiais", materiais);
app.route("/api/colecoes", colecoes);
app.route("/api/etiquetas", etiquetas);
app.route("/api/tasseis", tasseis);
app.route("/api/prestadores", prestadores);
app.route("/api/costura", costura);
app.route("/api/operadores", operadores);
app.route("/api/usuarios", usuarios);
app.route("/api/acesso", acesso);
app.route("/api/setores", setores);
app.route("/api/producao", producao);
app.route("/api/pausas", pausas);
app.route("/api/acessos-loja", acessosLoja);
app.route("/api/visibilidade", visibilidade);
app.route("/api/central", central); // Central de Produtos (por modelo)
app.route("/api/expedicao", expedicao);
app.route("/api/romaneios", romaneios);
app.route("/api/reposicao-defeito", reposicaoDefeito);
app.route("/api/dashboard", dashboard);
app.route("/api/push", push);
app.route("/api/produtos", produtos);
app.route("/api/insumos", insumos);
app.route("/api/fornecedores", fornecedores);
app.route("/api/formas-pagamento", formasPagamento);
app.route("/api/representantes", representantes);
app.route("/api/comercial", comercial);
app.route("/api/funil", funil);
app.route("/api/parceiros", parceiros);
app.route("/api/atendimento", atendimento);
app.route("/api/assistente", assistente);
app.route("/api/relatorios", relatorios);
app.route("/api/ia", ia); // administração do usuário IA (só admin)
app.route("/api/placar", placar); // leitura externa (Ryze): só total de vendas/pedidos, com chave própria
app.route("/api/tecelagem", tecelagem);
app.route("/api/integracao", integracao);
app.route("/api/loja", loja);
app.route("/api/reposicao", reposicao);
app.route("/api/estoque-saida", estoqueSaida);
app.route("/api/reservas", reservas);
app.route("/api/saldos", saldos); // livro de saldos da produção parcial (etapa 1, só admin, chave desligada)
app.route("/api/limpeza", limpeza); // apagar pedidos de teste (só admin)
// ⛔ /api/catalogo (catálogo seguro de TESTE) DESLIGADO: a tela de identificação com a marca
// "Big Tricot" pedindo WhatsApp foi marcada pelo Google como "página enganosa". Projeto pausado;
// desmontado pra tirar esse motivo. Os arquivos ficam no repo pra retomar depois (ver catalogo-seguro.ts).
app.route("/api/compras", compras);
app.route("/api/fichas", fichas);
app.route("/api/ficha-tecnica", fichaTecnica);
app.route("/api/fio-lotes", fioLotes);
app.route("/api/chat", chat); // chat interno da equipe — isolado, não toca em pedido/estoque/Syntech

// Fallback: serve o SPA (assets estáticos do build do Vite).
// IMPORTANTE: como o worker intercepta todas as rotas e busca o asset por código,
// o arquivo _headers NÃO é aplicado. Então definimos o cache aqui:
//  - HTML (index.html / SPA): nunca cacheia → toda atualização chega na hora.
//  - /assets/* (nomes com hash): cache eterno e imutável.
// Digital Asset Links: liga o app Android (TWA gerado pelo PWABuilder) a este
// domínio, para abrir em tela cheia sem a barra do navegador. O conteúdo (com o
// fingerprint SHA-256 do instalador) é definido na var ASSETLINKS depois de gerar o APK.
app.get("/.well-known/assetlinks.json", (c) => {
  try { return c.json(c.env.ASSETLINKS ? JSON.parse(c.env.ASSETLINKS) : []); } catch { return c.json([]); }
});

// No subdomínio cadastro.bigtricot.com.br, a RAIZ serve direto o formulário de
// auto-cadastro da loja — assim o link fica limpo (só "cadastro.bigtricot.com.br",
// sem caminho). Só intercepta a raiz; /api, assets e o resto seguem normais.
app.use("*", async (c, next) => {
  const url = new URL(c.req.url);
  if (url.hostname.startsWith("cadastro.") && url.pathname === "/") {
    return c.html(cadastroHtml(), 200, { "Cache-Control": "no-cache" });
  }
  // Subdomínio do REPRESENTANTE (vendas.bigtricot.com.br): a RAIZ e o link /r/ (acesso do rep
  // por e-mail, ?c=token) abrem direto o portal do rep. /api, assets e o resto seguem normais.
  if (url.hostname.startsWith("vendas.") && (url.pathname === "/" || url.pathname === "/r" || url.pathname === "/r/")) {
    try {
      const html = await construirLojaHtml(c.env, true);
      return c.html(html, 200, { "Cache-Control": "no-store" });
    } catch (e) {
      return new Response("Não consegui abrir a área do representante:\n\n" + (e as Error).message, { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
  }
  // Subdomínio do CLIENTE (pedidos.bigtricot.com.br): a RAIZ abre o catálogo da loja.
  if (url.hostname.startsWith("pedidos.") && url.pathname === "/") {
    try {
      const html = await construirLojaHtml(c.env, false);
      // Não-cache REFORÇADO: o catálogo muda a cada deploy/preço, então um F5 normal tem que trazer a
      // versão nova (sem precisar de aba anônima). Cobre navegador E qualquer CDN na frente.
      return c.html(html, 200, {
        "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
        "CDN-Cache-Control": "no-store",
        "Cloudflare-CDN-Cache-Control": "no-store",
        "Pragma": "no-cache",
        "Expires": "0",
      });
    } catch (e) {
      return new Response("Não consegui abrir a loja:\n\n" + (e as Error).message, { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
  }
  await next();
});

// ENDEREÇO DE EMERGÊNCIA do catálogo: os endereços bonitos (pedidos./vendas.) dependem de uma hospedagem de fora; se ela cair
// (ex.: suspensa em 18/12/2026), o catálogo continua abrindo por aqui, no endereço do próprio sistema. Mesmo conteúdo da raiz de
// pedidos. (cliente) e de vendas. (representante); os parâmetros do link (?r=...&m=pedido) funcionam igual.
const CAT_SEM_CACHE = { "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0", "CDN-Cache-Control": "no-store", "Cloudflare-CDN-Cache-Control": "no-store", "Pragma": "no-cache", "Expires": "0" };
app.get("/catalogo-cliente", async (c) => {
  try { return c.html(await construirLojaHtml(c.env, false), 200, CAT_SEM_CACHE); }
  catch (e) { return new Response("Não consegui abrir a loja:\n\n" + (e as Error).message, { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" } }); }
});
app.get("/catalogo-representante", async (c) => {
  try { return c.html(await construirLojaHtml(c.env, true), 200, CAT_SEM_CACHE); }
  catch (e) { return new Response("Não consegui abrir a área do representante:\n\n" + (e as Error).message, { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" } }); }
});

// O link antigo (…workers.dev) não deve ser usado diretamente: quando alguém ABRE a
// página no navegador (aba/topo), mandamos para o endereço bonito. Só vale para
// navegação direta — o iframe das páginas novas manda "Sec-Fetch-Dest: iframe" e a
// ponte/API não mandam "document", então continuam funcionando normalmente (é o iframe
// que alimenta pedidos./vendas./sistema.). Páginas públicas (vitrine, cadastrar-loja) e
// a API ficam de fora.
app.use("*", async (c, next) => {
  if (c.req.method === "GET" && c.req.header("Sec-Fetch-Dest") === "document") {
    const url = new URL(c.req.url);
    const p = url.pathname;
    if (p === "/api/integracao/loja") {
      const rep = url.searchParams.get("rep") === "1";
      return c.redirect(rep ? "https://vendas.bigtricot.com.br/" : "https://pedidos.bigtricot.com.br/", 302);
    }
    // IMPORTANTE: só desvia o LINK ANTIGO (…workers.dev) pro domínio bonito. No domínio
    // bonito (sistema./pedidos./vendas.) NÃO redireciona — senão o F5 (atualizar a página)
    // numa tela interna, ex.: /atendimento, jogava o usuário de volta pro começo (Pedidos).
    // Agora o SPA é servido normalmente e o React Router mantém a tela onde você estava.
    const ehLinkAntigo = url.hostname.endsWith(".workers.dev");
    const manter = p.startsWith("/api/") || p === "/catalogo-cliente" || p === "/catalogo-representante" || p === "/loja-nova" || p === "/vitrine" || p === "/cadastrar-loja" || p.startsWith("/.well-known");
    if (ehLinkAntigo && !manter) {
      // páginas do sistema de gestão (SPA) → subdomínio próprio
      return c.redirect("https://sistema.bigtricot.com.br/", 302);
    }
  }
  await next();
});

// CATÁLOGO INTERNO (equipe monta pedido): abre o portal já logado como vendedor interno, com o catálogo COMPLETO
// (inclui exclusivos, private label e produtos novos aguardando). Só entra com o link de uso único gerado por
// POST /api/loja/interno-lancar (exige usuário do sistema com permissão); sem link válido, nada é servido.
// SIMULADOR de celular/tablet (administrador): o catálogo ou a área do representante, com guardados do aparelho separados
// (prefixo "sim:") e marcado como teste. Só entra com o link de uso único de POST /api/loja/simulador-lancar.
app.get("/simulador-loja", async (c) => {
  const ab = await abrirSimulador(c.env, new URL(c.req.url).searchParams.get("t") || "");
  if (!ab) return c.html("<!doctype html><meta charset=utf-8><body style=\"font-family:system-ui;padding:32px\"><h3>Simulação encerrada</h3><p>Clique em Reiniciar no simulador.</p>", 401, { "Cache-Control": "no-store" });
  const html = await construirLojaHtml(c.env, ab.tipo === "rep");
  const guardar = JSON.stringify(ab.guardar).replace(/</g, "\\u003c");
  const boot = "<style>#repFechar{display:none!important}</style><script>window.__SIM__=true;(function(){try{var P=Storage.prototype;['getItem','setItem','removeItem'].forEach(function(n){var f=P[n];P[n]=function(k){var a=Array.prototype.slice.call(arguments);if(this===window.localStorage&&String(k).indexOf('bt_')===0)a[0]='sim:'+k;return f.apply(this,a);};});Object.keys(localStorage).filter(function(k){return k.indexOf('sim:')===0}).forEach(function(k){delete localStorage[k]});var g=" + guardar + ";Object.keys(g).forEach(function(k){localStorage.setItem(k,g[k])});}catch(e){}try{history.replaceState(null,'','/simulador-loja');}catch(e){}})();</script>";
  const out = html.includes("</head>") ? html.replace("</head>", () => boot + "</head>") : boot + html;
  return c.html(out, 200, { "Cache-Control": "no-store" });
});

app.get("/catalogo-interno", async (c) => {
  const ab = (await abrirSessaoInterna(c.env, new URL(c.req.url).searchParams.get("t") || "")) || (await sessaoInternaAtual(c));
  if (!ab) return c.html("<!doctype html><meta charset=utf-8><body style=\"font-family:system-ui;padding:32px\"><h3>Link expirado</h3><p>Volte ao sistema e abra o Catálogo Interno de novo (o link vale só 3 minutos e uma vez).</p>", 401, { "Cache-Control": "no-store" });
  try {
    const html = await construirLojaHtml(c.env, true, true, ab.via === "equipe_comum" ? "equipe_comum" : undefined);
    // guardados do aparelho SEPARADOS para a equipe (token, login, carrinho): nada se mistura com a área do representante
    const separa = "window.__CAT_INTERNO__=true;(function(){try{var P=Storage.prototype;['getItem','setItem','removeItem'].forEach(function(n){var f=P[n];P[n]=function(k){var a=Array.prototype.slice.call(arguments);if(this===window.localStorage&&String(k).indexOf('bt_')===0)a[0]='equipe:'+k;return f.apply(this,a);};});}catch(e){}})();";
    const boot = "<script>" + separa + "try{history.replaceState(null,'','/catalogo-interno');}catch(e){}try{localStorage.setItem('bt_loja_tok'," + JSON.stringify(ab.token) + ");localStorage.setItem('bt_rep'," + JSON.stringify(JSON.stringify({ id: ab.rep.id, nome: ab.rep.nome, email: "", trocar_senha: false })) + ");localStorage.removeItem('bt_cnpj');}catch(e){}document.addEventListener('DOMContentLoaded',function(){var e=document.querySelector('.rep-hello');if(e)e.textContent='Catálogo Interno (equipe)';document.title='Catálogo Interno — Big Tricot';});</script>";
    const out = html.includes("</head>") ? html.replace("</head>", boot + "</head>") : boot + html;
    c.header("Set-Cookie", setCookieInterno(ab.token), { append: true });
    return c.html(out, 200, { "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0" });
  } catch (e) {
    return new Response("Não consegui abrir o catálogo interno:\n\n" + (e as Error).message, { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
});

// CATÁLOGO NOVO em teste: mesmo catálogo e mesmas regras da loja do cliente, só com o desenho novo. Endereço escondido
// (ninguém chega por link do sistema) até o André aprovar.
app.get("/loja-nova", async (c) => {
  try {
    const html = await construirLojaHtml(c.env, false);
    const liga = "<script>window.__NOVO__=true;</script>";
    const out = html.includes("</head>") ? html.replace("</head>", () => liga + "</head>") : liga + html;
    return c.html(out, 200, { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" });
  } catch (e) {
    return new Response("Não consegui abrir a loja:\n\n" + (e as Error).message, { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
});

// Vitrine pública de lojas parceiras (SEM login) — link que a Big manda pro consumidor
// final e que pode ser divulgado por fora. Aceita ?uf= e ?cidade= pra já filtrar.
app.get("/vitrine", async (c) => {
  const url = new URL(c.req.url);
  const html = await vitrineHtml(c.env, url.searchParams.get("uf") ?? undefined, url.searchParams.get("cidade") ?? undefined);
  return c.html(html, 200, { "Cache-Control": "no-cache" });
});

// Autocadastro público de loja parceira (link do convite enviado aos lojistas).
app.get("/cadastrar-loja", (c) => c.html(cadastroHtml(), 200, { "Cache-Control": "no-cache" }));

app.all("*", async (c) => {
  let res = await c.env.ASSETS.fetch(c.req.raw);
  if (res.status === 404) {
    const url = new URL(c.req.url);
    url.pathname = "/index.html";
    res = await c.env.ASSETS.fetch(new Request(url.toString(), { headers: c.req.raw.headers }));
  }
  const ct = res.headers.get("content-type") || "";
  const path = new URL(c.req.url).pathname;
  res = new Response(res.body, res);
  if (ct.includes("text/html")) {
    res.headers.set("Cache-Control", "no-cache, no-store, must-revalidate");
  } else if (path.startsWith("/assets/")) {
    res.headers.set("Cache-Control", "public, max-age=31536000, immutable");
  }
  return res;
});

// Worker: além do fetch (SPA + API), um handler AGENDADO (cron) que relembra as
// reposições pendentes por push — "várias vezes até o pedido ser gerado".
export default {
  fetch: (req: Request, env: Env, ctx: ExecutionContext) => app.fetch(req, env, ctx),
  scheduled: (event: ScheduledController, env: Env, ctx: ExecutionContext) => {
    // Cron frequente (a cada 5 min): só as campanhas — dispara aos poucos, sem banir.
    if (event.cron === "*/5 * * * *") { ctx.waitUntil(processarCampanhas(env)); ctx.waitUntil(processarAgendamentos(env)); ctx.waitUntil(processarGruposPosts(env).then(() => {})); ctx.waitUntil(juntarDuplicadosAtend(env).then(() => {})); ctx.waitUntil(enriquecerClientesCnpj(env, 4).then(() => {})); ctx.waitUntil(expirarCarrinhosVencidos(env).then(() => {})); ctx.waitUntil(liberarFaturadosAntigos(env).then(() => {})); ctx.waitUntil(expirarConferenciasVencidas(env).then(() => {})); ctx.waitUntil(processarLembretes(env)); ctx.waitUntil(processarAvisosReserva(env, (e, tel, texto) => enviarWhatsapp(e, tel, { tipo: "texto", texto })).then(() => {})); ctx.waitUntil(processarCarrinhoAbandonado(env, (e, tel, texto) => enviarWhatsapp(e, tel, { tipo: "texto", texto })).then(() => {})); return; }
    ctx.waitUntil(lembreteReposicao(env));
    ctx.waitUntil(followupAtendimento(env)); // retomada 24h do robô de atendimento
    ctx.waitUntil(cruzarContatosBase(env)); // liga contatos à base de clientes (sozinho)
    ctx.waitUntil(sincronizarNomesWhatsapp(env)); // puxa nomes salvos na agenda do WhatsApp
    ctx.waitUntil(sincronizarPedidos(env));  // status do pedido → conversa (realizado/faturado/enviado)
    ctx.waitUntil(posVendaRecompra(env));    // pós-venda e recompra por tempo
    ctx.waitUntil(prospeccaoCatalogo(env));  // reativação: catálogo X dias após o faturamento
    ctx.waitUntil(processarCampanhas(env));  // também nos crons diários (garantia)
    ctx.waitUntil(processarGruposPosts(env).then(() => {})); // posts agendados/recorrentes nos grupos
    ctx.waitUntil(parabensAniversario(env)); // parabéns de aniversário (1x/dia, se ligado)
    ctx.waitUntil(avisarEstoqueMinimo(env)); // resumo diário no WhatsApp: materiais abaixo do mínimo
    // Aviso de urgência do CORTE (reposição crítica + pedidos de cliente no prazo), 2x/dia em
    // dias úteis: de manhã (0 11 = 8h BRT) e início da tarde (0 15 = 12h BRT). Seg–sex.
    {
      const d = new Date().getUTCDay(); // 1–5 = seg–sex (nesses horários o dia UTC = dia BRT)
      if (d >= 1 && d <= 5 && (event.cron === "0 11 * * *" || event.cron === "0 15 * * *")) {
        ctx.waitUntil(avisarCorteUrgencia(env).then(() => {}));
      }
    }
    ctx.waitUntil(enviarRelatoriosSemanais(env).then(() => {})); // relatório de vendas (segunda de manhã, se ligado)
    ctx.waitUntil(fecharInativos24h(env).then(() => {})); // encerra sozinho quem ficou 24h sem conversa
    // (desativado a pedido) lerAtividadeCatalogo — quem só VÊ o catálogo NÃO vira lead aqui.
  },
};
