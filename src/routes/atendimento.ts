// Robô de atendimento do WhatsApp — rotas: recebe mensagem (webhook/simulador),
// roda a máquina de estados, persiste conversa+histórico e responde. O envio real
// pela Z-API e a consulta SINTEGRA entram nos stubs marcados com TODO.
import { Hono } from "hono";
import { casaBuscaTexto } from "../busca-texto";
import type { Context } from "hono";
import type { Env } from "../index";
import { processar, colunaDe, ATEND_COLUNAS, BOAS_VINDAS, montarCatalogo, type Conversa, type Deps, type LojaParceira, type Saida, type EstadoAtend } from "../atendimento_bot";
import { deveMandarVitrine, mensagemVitrine } from "../vitrine-regras";
import { ehClienteInterno } from "./funil";
import { enviarPush, enviarPushPara } from "../push-send";
import { tratarRespostaProrrogacao } from "../reserva-avisos";
import { flagLigado, FLAG_CRM_POPUP } from "../flags";

export const atendimento = new Hono<{ Bindings: Env }>();

const uid = () => crypto.randomUUID();
const digitos = (s: unknown) => String(s ?? "").replace(/\D/g, "");
// Normaliza um número de WhatsApp brasileiro para o formato canônico (DDI 55 + DDD + 9 + 8):
//  • completa o 9º dígito do CELULAR quando veio sem (número antigo de 8 dígitos)
//    ex.: "35 9928-1038" (DDD+8) → "35 99928-1038" (DDD+9+8);
//  • garante o DDI 55 em número nacional (10 ou 11 dígitos).
// NÃO mexe em: id de grupo/@lid (muito longo), número que já está completo, nem em fixo
// (só insere o 9 quando o número começa com dígito de celular 6-9).
function completarNoveDigitoBR(raw: unknown): string {
  const d = digitos(raw);
  if (!d || d.length > 13) return d; // vazio ou id de grupo/@lid — não normaliza
  let ddi = (d.startsWith("55") && (d.length === 12 || d.length === 13)) ? "55" : "";
  let core = ddi ? d.slice(2) : d; // DDD + número (esperado 10 ou 11)
  if (core.length === 10 && /^[6-9]/.test(core.slice(2))) core = core.slice(0, 2) + "9" + core.slice(2); // insere o 9
  if (!ddi && (core.length === 10 || core.length === 11)) ddi = "55"; // garante DDI nacional
  return ddi + core;
}
// Um ID de GRUPO de verdade do WhatsApp começa com "120363" (grupos novos) ou é um id bem longo
// (grupos antigos: número do criador + timestamp). Já um contato @lid (privacidade nova do WhatsApp)
// também vem como número longo, mas NÃO começa com 120363 e tem ~15-16 dígitos — por isso NÃO é grupo.
// Isso evita que cliente individual (ex.: @lid) seja confundido com grupo.
const pareceIdDeGrupo = (tel: unknown) => { const d = digitos(tel); return d.startsWith("120363") || d.length >= 19; };

// ── SESSÃO / IDENTIDADE (barreira de acesso) ─────────────────────────────────────────
// O carregador de sessão vive em ../sessao (reaproveitado por outras rotas e pelo módulo de
// permissões, sem import circular). Importa para uso local e reexporta para não quebrar quem
// já importa daqui.
import { usuarioLogado, type UsuarioAuth } from "../sessao";
import { ehConversaDeCodigo } from "../loja-acesso-codigo";
export { usuarioLogado, type UsuarioAuth };
import { exigirFuncao } from "../permissoes";
import { comprasDoCliente } from "../historico-compras";
import { ligarConversasPeloCnpj, documentoDe } from "../vinculo-cnpj";
// Gestor de atendimento = admin OU tem a permissão "atendimento-gestor" (vê tudo). Os demais
// atendentes só veem as conversas DELES + a fila de novos sem dono.
export function ehGestorAtend(u: UsuarioAuth | null): boolean {
  return !!u && (u.admin || u.paginas.includes("atendimento-gestor"));
}
// Pode abrir/responder ESTA conversa? Gestor: sempre. Atendente: só se for DELE (responsável) ou
// ainda sem dono (fila). Impede abrir/responder conversa de outro atendente direto pela URL.
async function podeVerConversa(env: Env, u: UsuarioAuth | null, convId: string): Promise<boolean> {
  if (!u) return false;
  if (ehGestorAtend(u)) return true;
  const r = await env.DB.prepare("SELECT responsavel FROM atend_conversas WHERE id=?").bind(convId).first<{ responsavel: string | null }>().catch(() => null);
  if (!r) return false;
  const resp = String(r.responsavel || "").trim();
  return resp === "" || resp === u.nome.trim();
}
// Atalho pros endpoints: valida o token e o acesso à conversa; devolve o usuário ou um erro pronto.
async function guardConversa(c: Context, convId: string): Promise<{ u: UsuarioAuth } | { erro: Response }> {
  const u = await usuarioLogado((c.env as Env), c);
  if (!u) return { erro: c.json({ error: "sessao_invalida", relogar: true }, 401) };
  if (!(await podeVerConversa((c.env as Env), u, convId))) return { erro: c.json({ error: "sem_acesso" }, 403) };
  return { u };
}

// ── Config (chave/valor no banco) ────────────────────────────────────────────────
async function lerConfig(env: Env): Promise<Record<string, string>> {
  const { results } = await env.DB.prepare("SELECT chave, valor FROM config").all<{ chave: string; valor: string | null }>().catch(() => ({ results: [] as { chave: string; valor: string | null }[] }));
  const out: Record<string, string> = {};
  for (const r of results) out[r.chave] = r.valor ?? "";
  return out;
}

type ConvRow = Conversa & {
  id: string; telefone: string; responsavel: string | null; card_id: string | null; cliente_id: string | null; contato_nome: string | null;
  autorizado: number | null; followup_etapa: number | null; ultima_in_em: string | null; ultima_out_em: string | null; criado_em: string; atualizado_em: string;
  coluna_manual: string | null; encerrado_em: string | null;
};

// Vitrine PÚBLICA de "Onde Comprar" (lojas parceiras) que a Big manda pro consumidor final.
// Usa a vitrine do PRÓPRIO sistema (rota /vitrine, sem login) — sempre existe e lista as
// lojas do cadastro por estado/cidade. Pode ser trocada na config (chave "vitrine_url").
const VITRINE_PUBLICA = "https://ondecomprar.bigtricot.com.br";

// Resolve a URL da vitrine: usa a configurada SE existir e não for o domínio inventado
// pela IA (lojaparceira.com.br); senão, a vitrine oficial "Onde comprar".
function vitrineDe(cfgUrl?: string | null): string {
  const v = (cfgUrl || "").trim();
  if (v && /^https?:\/\//i.test(v) && !/lojaparceira/i.test(v)) return v;
  return VITRINE_PUBLICA;
}

// Remove QUALQUER link/URL de um texto (a IA às vezes inventa endereços). Quem manda
// o link real (vitrine) é o sistema — a fala da IA nunca deve conter um link.
function semLinks(s: string): string {
  return String(s || "")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\bwww\.\S+/gi, "")
    .replace(/\b[a-z0-9.-]+\.(com|com\.br|net|br|io|app)(\/\S*)?/gi, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([,.!?])/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ── Dependências (SINTEGRA + lojas parceiras) ────────────────────────────────────
function deps(env: Env, cat?: { url?: string | null; senha?: string | null; msg?: string | null }, vitrineUrl?: string | null): Deps {
  return {
    vitrineUrl: (vitrineUrl || VITRINE_PUBLICA).replace(/\/+$/, ""),
    catalogoMsg: cat?.msg ?? null,
    catalogoUrl: cat?.url ?? null,
    catalogoSenha: cat?.senha ?? null,
    // Consulta o CNPJ: 1º na base própria (cliente já cadastrado → aceita na hora,
    // offline-safe); senão na Receita via BrasilAPI (confirma existência + situação).
    async consultarCnpj(cnpj) {
      const cli = await env.DB.prepare(
        "SELECT nome, cidade, uf FROM clientes WHERE REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-','') = ? LIMIT 1"
      ).bind(cnpj).first<{ nome: string | null; cidade: string | null; uf: string | null }>().catch(() => null);
      if (cli) return { existe: true, ativa: true, nome: cli.nome ?? null, uf: cli.uf, cidade: cli.cidade, fonte: "base" };
      // Não depende de UMA fonte só: tenta 3 provedores públicos em cascata. Se um cai/limita,
      // vai pro próximo. Cada um é normalizado pro mesmo formato; parsing tolerante (campo faltando
      // vira null, nunca quebra). Só conclui "não existe" se algum respondeu 404 e nenhum achou.
      type Achado = { existe: boolean; ativa: boolean; nome: string | null; uf: string | null; cidade: string | null; fonte: string };
      const provedores: Array<() => Promise<Achado | null>> = [
        async () => {   // BrasilAPI
          const r = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8000) });
          if (r.status === 404) return null;
          if (!r.ok) throw new Error(`brasilapi-${r.status}`);
          const j = await r.json<{ razao_social?: string; nome_fantasia?: string; descricao_situacao_cadastral?: string; situacao_cadastral?: number | string; uf?: string; municipio?: string }>();
          const desc = String(j.descricao_situacao_cadastral ?? "").toUpperCase();
          return { existe: true, ativa: desc.includes("ATIVA") || Number(j.situacao_cadastral) === 2, nome: (j.nome_fantasia || j.razao_social || "").trim() || null, uf: (j.uf || "").trim().toUpperCase() || null, cidade: (j.municipio || "").trim() || null, fonte: "brasilapi" };
        },
        async () => {   // open.cnpja.com
          const r = await fetch(`https://open.cnpja.com/office/${cnpj}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8000) });
          if (r.status === 404) return null;
          if (!r.ok) throw new Error(`cnpja-${r.status}`);
          const j = await r.json<{ alias?: string; company?: { name?: string }; status?: { text?: string }; address?: { city?: string; state?: string } }>();
          return { existe: true, ativa: String(j.status?.text ?? "").toUpperCase().includes("ATIVA"), nome: (j.alias || j.company?.name || "").trim() || null, uf: (j.address?.state || "").trim().toUpperCase() || null, cidade: (j.address?.city || "").trim() || null, fonte: "cnpja" };
        },
        async () => {   // publica.cnpj.ws
          const r = await fetch(`https://publica.cnpj.ws/cnpj/${cnpj}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8000) });
          if (r.status === 404) return null;
          if (!r.ok) throw new Error(`cnpjws-${r.status}`);
          const j = await r.json<{ razao_social?: string; estabelecimento?: { nome_fantasia?: string; situacao_cadastral?: string; cidade?: { nome?: string }; estado?: { sigla?: string } } }>();
          const est = j.estabelecimento ?? {};
          return { existe: true, ativa: String(est.situacao_cadastral ?? "").toUpperCase().includes("ATIVA"), nome: (est.nome_fantasia || j.razao_social || "").trim() || null, uf: (est.estado?.sigla || "").trim().toUpperCase() || null, cidade: (est.cidade?.nome || "").trim() || null, fonte: "cnpjws" };
        },
      ];
      let viu404 = false, erro = "";
      for (const p of provedores) {
        try { const res = await p(); if (res) return res; viu404 = true; }
        catch (e) { erro = String((e as { message?: string })?.message || e); }
      }
      if (viu404) return { existe: false, ativa: false, nome: null, fonte: "checou" };
      return { existe: false, ativa: false, nome: null, erro: true, fonte: erro || "erro-rede" };
    },
    // Lojas parceiras perto da cidade/UF: cadastro próprio (tabela lojas_parceiras).
    async parceiros(cidade, uf) {
      const cond: string[] = ["COALESCE(ativo,1)=1"];
      const args: unknown[] = [];
      if (uf) { cond.push("UPPER(COALESCE(uf,'')) = ?"); args.push(uf.toUpperCase()); }
      if (cidade) { cond.push("UPPER(COALESCE(cidade,'')) LIKE ?"); args.push("%" + cidade.trim().toUpperCase() + "%"); }
      if (!uf && !cidade) return [];
      const { results } = await env.DB.prepare(
        `SELECT nome, cidade, uf, whatsapp, instagram FROM lojas_parceiras WHERE ${cond.join(" AND ")} ORDER BY cidade, nome`
      ).bind(...args).all<{ nome: string; cidade: string | null; uf: string | null; whatsapp: string | null; instagram: string | null }>().catch(() => ({ results: [] as { nome: string; cidade: string | null; uf: string | null; whatsapp: string | null; instagram: string | null }[] }));
      return results.map((r) => ({ nome: r.nome, cidade: r.cidade, uf: r.uf, whatsapp: r.whatsapp, instagram: r.instagram, ativo: true, freq: false }));
    },
  };
}

// ── CRM: identificação do contato + roteamento por região ────────────────────────
// Casa o telefone pelo sufixo (últimos 8 dígitos): ignora DDI, formatação e o 9º dígito.
const LIMPA_WPP = "REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(whatsapp,''),'.',''),'-',''),'(',''),')',''),' ','')";

async function identificarCliente(env: Env, tel: string) {
  const core = digitos(tel).slice(-8);
  if (core.length < 8) return null;
  return env.DB.prepare(
    `SELECT id, nome, contato, cnpj, cidade, uf, representante, instagram FROM clientes WHERE ${LIMPA_WPP} LIKE '%' || ? ORDER BY CASE WHEN COALESCE(codigo_erp,'')<>'' THEN 0 ELSE 1 END, nome LIMIT 1`  // com telefone repetido, vale o cadastro com código do Syntech
  ).bind(core).first<{ id: string; nome: string; contato: string | null; cnpj: string | null; cidade: string | null; uf: string | null; representante: string | null; instagram: string | null }>().catch(() => null);
}

// Núcleo canônico do telefone: DDD (2) + últimos 8 dígitos. Serve pra reconhecer a MESMA pessoa
// mesmo quando o número chega ora com o 9º dígito, ora sem (ex.: 5565992752099 e 556592752099),
// ou com/sem o DDI 55. Assim a gente NÃO cria duas conversas (dois cards) pro mesmo contato.
function nucleoTel(t: unknown): string {
  let d = digitos(t);
  if (d.startsWith("55") && d.length >= 12) d = d.slice(2); // tira o DDI do Brasil
  return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : d;
}
// Acha a conversa da pessoa tolerando variação do número (9º dígito / DDI). Tenta o exato
// primeiro; se não achar, procura pelos últimos 8 dígitos e confirma pelo núcleo canônico.
async function acharConversaPorTelefone(env: Env, tel: string): Promise<ConvRow | null> {
  const t = digitos(tel);
  const exato = await env.DB.prepare("SELECT * FROM atend_conversas WHERE telefone = ?").bind(t).first<ConvRow>();
  if (exato) return exato;
  const core8 = t.slice(-8);
  if (core8.length < 8) return null;
  const nuc = nucleoTel(t);
  const { results } = await env.DB.prepare("SELECT * FROM atend_conversas WHERE telefone LIKE '%' || ? ORDER BY atualizado_em DESC").bind(core8).all<ConvRow>().catch(() => ({ results: [] as ConvRow[] }));
  for (const r of (results || [])) if (nucleoTel(String(r.telefone)) === nuc) return r;
  // Fallback @lid: número protegido (id longo, 15+ díg, de anúncio/Instagram) que já está LIGADO a
  // uma conversa real (coluna lid = "<esses dígitos>@lid"). Roteia a mensagem pra ela em vez de
  // criar um card fantasma separado — evita o contato duplicar (ex.: a Cida).
  if (t.length >= 14) {
    const porLid = await env.DB.prepare("SELECT * FROM atend_conversas WHERE REPLACE(COALESCE(lid,''),'@lid','') = ? LIMIT 1").bind(t).first<ConvRow>().catch(() => null);
    if (porLid) return porLid;
  }
  return null;
}

async function ehRepresentante(env: Env, tel: string) {
  const core = digitos(tel).slice(-8);
  if (core.length < 8) return null;
  return env.DB.prepare(
    `SELECT nome FROM representantes WHERE COALESCE(ativo,1)=1 AND ${LIMPA_WPP} LIKE '%' || ? LIMIT 1`
  ).bind(core).first<{ nome: string }>().catch(() => null);
}

// Representante cuja carteira (representantes.ufs, CSV "MG,SP,GO") cobre a UF.
async function representantePorRegiao(env: Env, uf: string | null | undefined): Promise<string | null> {
  const u = String(uf ?? "").trim().toUpperCase();
  if (!u) return null;
  const r = await env.DB.prepare(
    `SELECT nome FROM representantes WHERE COALESCE(ativo,1)=1 AND ufs IS NOT NULL
       AND (',' || REPLACE(UPPER(ufs),' ','') || ',') LIKE '%,' || ? || ',%' LIMIT 1`
  ).bind(u).first<{ nome: string }>().catch(() => null);
  return r?.nome ?? null;
}

// Detecta interesse comercial (preço, cores, mínimo, frete…) e modelos citados.
const INTERESSE_RE = /pre[çc]o|valor|quanto (custa|sai|fica|é)|\bcores?\b|estoque|dispon[íi]vel|pedido m[íi]nimo|\bm[íi]nimo\b|pagament|\bfrete|parcel|\bcondi[çc][õo]es|tabela|or[çc]ament/i;
// Sinais de reclamação/problema → prioriza atendimento humano (§12/§16).
const RECLAMACAO_RE = /reclama|problema|defeito|quebrad|rasgad|estragad|veio errad|errad[oa]|faltou|faltando|falta (uma|um|de)|troca(r)?|devolu|devolv|atras(ad|o)|n[ãa]o chegou|ainda n[ãa]o (chegou|recebi)|insatisfeit|p[ée]ssim/i;

// Resposta AUTOMÁTICA de loja (WhatsApp Business, "mensagem de saudação/ausência"). Quando um
// contato de CAMPANHA responde com um desses textos, é o robô DELE — não é a pessoa. A gente
// mantém o card na coluna "Campanhas" SEM piscar. Se vier uma mensagem de gente de verdade, aí sim
// vai pra "Aguardando humano" e pisca. É um palpite (heurística) — não acerta 100%, mas pega os casos comuns.
const RESPOSTA_AUTOMATICA_RE = /mensagem autom[áa]tica|resposta autom[áa]tica|recebemos (a |sua |a sua )?mensagem|assim que poss[íi]vel|retornaremos|responderemos|obrigad[oa] (por |pelo )?(entrar em contato|seu contato|contatar|nos contatar|a mensagem|sua mensagem)|agradecemos (o |seu )?contato|hor[áa]rio de (atendimento|funcionamento)|no momento (n[ãa]o|estamos|nossa)|fora do (hor[áa]rio|expediente)|em breve (retornaremos|entraremos|responderemos)|nossa equipe (ir[áa]|vai|entrar)|estamos (ausentes?|fora|offline|indispon[íi]vel)|volto a? (falar|responder)|assim que (poss[íi]vel|pudermos|retornarmos)|este (é|e) um(a)? (atendimento|resposta|mensagem) autom/i;

// CONSUMIDOR FINAL: sinais claros de que a pessoa quer comprar PRA USO PRÓPRIO (não é lojista). A Big
// vende SÓ no atacado pra lojista — então, com esses sinais, NUNCA mandamos o catálogo com preços de
// atacado; indicamos a loja parceira. "uso pessoal", "pra mim", "não sou lojista", "não tenho CNPJ"…
const CONSUMIDOR_FINAL_RE = /uso pessoal|uso personal|uso pr[óo]prio|consumo pr[óo]prio|(pra|para) uso pessoal|é pra mim|e pra mim|pra mim mesm|para mim mesm|(n[ãa]o|nao) (sou|é) (lojist|revend)|(n[ãa]o|nao) tenho (loja|empresa|cnpj)|sou consumidor|consumidor final|pessoa f[íi]sica|(n[ãa]o|nao) (vou|quero|pretendo) revend/i;
// SEM CNPJ (mas querendo comprar/revender): a Big só vende no atacado pra LOJISTA COM CNPJ. Quem diz
// "só tenho CPF" / "não tenho CNPJ" ainda NÃO é lojista → não recebe catálogo/preço até ter CNPJ.
const SEM_CNPJ_RE = /s[óo] (tenho |o |tenho o )?cpf|tenho s[óo] (o )?cpf|apenas (o )?cpf|s[óo] cpf|(n[ãa]o|nao) tenho (o )?cnpj|sem cnpj|(cpf|cnpj) n[ãa]o tenho/i;
// JÁ É CLIENTE: a pessoa diz que já é cliente / já compra da Big. Nesse caso NÃO fica na triagem
// pedindo CNPJ — passa direto pro atendente (o vendedor confirma o cadastro). Ex.: "sou cliente de
// vocês", "já sou cliente", "já compro com vocês", "meu vendedor é o Pedro".
const JA_CLIENTE_RE = /sou cliente|j[áa] sou cliente|j[áa] sou seu cliente|cliente (de |da )?voc[êe]s|cliente aqui|j[áa] (sou )?cadastrad|j[áa] compr(o|ei|amos|ava)|(compro|comprei|compramos) (com |de |na |a )?voc[êe]s|(compro|comprei) (com |de |na )?(a )?big|meu vendedor|minha vendedora|meu atendente/i;

// 🔐 SENHA / LOGIN / ACESSO: assunto DELICADO de segurança. A Big (IA) NUNCA cria, informa, reseta
// ou "chuta" login/senha de ninguém — isso é da equipe (feito à mão no admin). Quando o cliente fala
// de senha/login/acesso ("não sei minha senha", "esqueci a senha", "como entro no portal/catálogo",
// "qual meu login"), a conversa vai DIRETO pro humano — a IA nem tenta responder. (Decisão André.)
const SENHA_LOGIN_RE = /\bsenhas?\b|\blogins?\b|\busu[áa]rios?\b|\bacesso\b|\bacessar\b|\bentrar\b.*\b(portal|cat[áa]logo|sistema|conta|[áa]rea)\b|\b(portal|cat[áa]logo|sistema|conta|[áa]rea)\b.*\b(entrar|acess)|\b(esqueci|redefinir|resetar|recuperar)\b.*\b(senha|acesso|conta|login|usu[áa]rio)\b|credencial/i;
// 🚫 RESPOSTA INSEGURA da IA: trava DURA de saída. Mesmo que o modelo (ou um treino antigo na base de
// conhecimento) tente, a Big NUNCA envia no chat: credenciais (login/senha/usuário), desconto/promoção,
// preço/valor em R$, ou prazo de produção/entrega em dias. Se a fala gerada contiver qualquer um desses,
// a gente DESCARTA a fala e passa pro VENDEDOR humano. É o "exatamente como era antes": a IA só triagem.
const RESPOSTA_INSEGURA_RE = /\bsenhas?\b|\blogins?\b|\bcredencia|\busu[áa]rio\s*:|bigtricot\d|\bR\$\s*\d|\d+\s*rea(l|is)\b|\d+\s*%|\bdesconto\b|\bpromo[çc][ãa]o\b|\boff\b|\bmetade do pre[çc]o|\d+\s*dias?\s*([úu]teis|de|pra|para|até)?\s*(produ|entrega|pronta|fabrica|enviar|despach)|(produ[çc][ãa]o|entrega|pronta entrega|prazo).{0,12}\d+\s*dias?/i;

// 🛒 PEDIDO DO CATÁLOGO ANTIGO: mensagem com o link do catálogo antigo (catalogo.bigtricot.com.br).
// Esses pedidos NÃO estão no sistema novo — o robô não acha e não deve ficar pedindo CNPJ. Passa
// DIRETO pro atendente humano pra equipe conferir/lançar. (Decisão André.) O catálogo NOVO usa
// pedidos./vendas.bigtricot.com.br (não casa com esta regra).
const CATALOGO_ANTIGO_RE = /catalogo\.bigtricot\.com\.br/i;

async function detectarInteresse(env: Env, convId: string, texto: string, modelosCsv: string): Promise<boolean> {
  const t = texto || "";
  const interessou = INTERESSE_RE.test(t);
  const citados: string[] = [];
  for (const m of modelosCsv.split(",").map((s) => s.trim()).filter(Boolean)) {
    const re = new RegExp(`(^|[^a-zA-ZÀ-ú])${m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i");
    if (re.test(t)) citados.push(m);
  }
  for (const termo of citados) {
    await env.DB.prepare("INSERT OR IGNORE INTO atend_interesses (id, conversa_id, termo) VALUES (?, ?, ?)").bind(uid(), convId, termo).run();
  }
  if (interessou || citados.length) {
    await env.DB.prepare("UPDATE atend_conversas SET interessado=1, atualizado_em=datetime('now') WHERE id=?").bind(convId).run();
  }
  return interessou || citados.length > 0;
}

// Push (notificação do SO — funciona em qualquer tela e com o navegador fechado)
// quando uma conversa ACABA de cair no atendimento humano.
async function avisarHumanoPush(env: Env, c: { id: string; nome?: string | null; contato_nome?: string | null; telefone: string }) {
  const quem = (c.nome || c.contato_nome || "").trim() || ("+" + digitos(c.telefone));
  await enviarPush(env, { titulo: "🔔 Atendimento humano", corpo: `${quem} precisa de um atendente no WhatsApp.`, url: "/atendimento", tag: "atend-" + c.id }).catch(() => {});
}

// Autores AUTOMÁTICOS (robô/campanha/etc.): mensagens deles NÃO contam como "atendimento humano".
const AUTORES_AUTO = new Set(["bot", "sistema", "system", "ia", "big", "robô", "robo", "campanha", "remarket", "aniversário", "aniversario"]);

async function addMsg(env: Env, convId: string, direcao: "in" | "out", autor: string, tipo: string, texto: string, opts: { zapId?: string | null; responderTexto?: string | null; arquivoUrl?: string | null; responderId?: string | null } = {}) {
  const id = uid();
  await env.DB.prepare(
    "INSERT INTO atend_mensagens (id, conversa_id, direcao, autor, tipo, texto, zap_id, responder_texto, arquivo_url, responder_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(id, convId, direcao, autor, tipo, texto, opts.zapId || null, opts.responderTexto || null, opts.arquivoUrl || null, opts.responderId || null).run();
  // Marca QUANDO um HUMANO respondeu o cliente (não robô, não nota interna, não sistema). É isso que
  // mantém o card em "Em atendimento". Sem uma resposta humana depois da última mensagem do cliente, o
  // card fica em "Aguardando atendimento humano" (piscando) — inclusive quando só o robô respondeu
  // (ex.: "vou passar pra vendedor") ou quando o cliente mandou mensagem nova depois de já atendido.
  if (direcao === "out" && tipo !== "nota" && tipo !== "sistema" && !AUTORES_AUTO.has(String(autor || "").trim().toLowerCase())) {
    await env.DB.prepare("UPDATE atend_conversas SET ultima_out_humano_em=datetime('now') WHERE id=?").bind(convId).run().catch(() => {});
  }
  return id;
}

// Envia uma mensagem NOSSA (bot/IA) pro cliente E guarda o id da Z-API na linha da mensagem.
// Sem isso, o callback de status (entregue/lido) não acha a mensagem pelo zap_id e os ✓✓
// nunca acendem nas respostas da IA (só nas do atendente humano, que já guardava o id).
async function enviarBot(env: Env, convId: string, tel: string, saida: { tipo: string; texto: string }, autor = "bot") {
  const msgId = await addMsg(env, convId, "out", autor, saida.tipo, saida.texto);
  const r = await enviarWhatsapp(env, tel, saida);
  if (r.enviado) await env.DB.prepare("UPDATE atend_mensagens SET zap_id=?, zap_id2=?, status='sent' WHERE id=?").bind(r.messageId ?? null, r.zaapId ?? null, msgId).run();
  // Falhou no envio (Z-API fora, sem credencial, cliente bloqueado...) → marca "falha" pra aparecer
  // "⚠️ não entregue" no CRM. Antes ficava SEM aviso e parecia que o robô tinha respondido.
  else await env.DB.prepare("UPDATE atend_mensagens SET status='falha' WHERE id=?").bind(msgId).run();
  return r;
}

// Registra na CONVERSA do cliente uma mensagem que saiu por FORA do chat (ex.: campanha em
// massa) — assim ela aparece no histórico da conversa (com ✓✓), não só no controle da campanha.
// Acha a conversa pelo telefone; se não existir, cria uma "quieta" (origem 'campanha', que o
// board só mostra depois que o cliente responder).
async function registrarEnvioNaConversa(env: Env, tel: string, texto: string, messageId: string | null, autor = "Campanha", arquivoUrl = "") {
  const t = digitos(tel);
  if (t.length < 8) return;
  const conv = await acharConversaPorTelefone(env, t);
  let convId: string;
  if (conv) { convId = conv.id; }
  else {
    convId = uid();
    const cli = await identificarCliente(env, t).catch(() => null);
    // Cliente da base → já grava os "Dados coletados" (loja, contato, CNPJ, cidade/UF) do cadastro.
    await env.DB.prepare(
      "INSERT INTO atend_conversas (id, telefone, estado, origem, tipo, cliente_id, nome, contato_nome, cnpj, cidade, uf, representante, ultima_out_em, atualizado_em) VALUES (?, ?, 'ia-triagem', 'campanha', ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))"
    ).bind(convId, t, cli ? "lojista" : null, cli?.id ?? null, cli?.nome ?? null, cli?.contato ?? null, cli?.cnpj ?? null, cli?.cidade ?? null, cli?.uf ?? null, cli?.representante ?? null).run();
  }
  // Se a campanha tinha ANEXO, grava a mídia na conversa (imagem mostra a foto; doc vira link),
  // com a mensagem como legenda — pra aparecer no CRM que a foto/arquivo FOI enviado.
  const ehImg = /\.(jpg|jpeg|png|gif|webp)$/i.test(arquivoUrl);
  const tipoMsg = arquivoUrl ? (ehImg ? "texto" : "arquivo") : "texto";
  const msgId = await addMsg(env, convId, "out", autor, tipoMsg, texto, { zapId: messageId || null, arquivoUrl: arquivoUrl || null });
  if (messageId) await env.DB.prepare("UPDATE atend_mensagens SET status='sent' WHERE id=?").bind(msgId).run();
  await env.DB.prepare("UPDATE atend_conversas SET ultima_out_em=datetime('now'), atualizado_em=datetime('now') WHERE id=?").bind(convId).run();
}

// Baixa uma mídia externa (áudio/foto que o cliente mandou, via Z-API) e guarda no
// R2, devolvendo uma URL pública nossa — pra o atendente ouvir/ver depois na conversa.
async function guardarMidiaExterna(env: Env, origin: string, url: string, extHint = "bin"): Promise<string> {
  if (!url) return "";
  try {
    const cfg = await lerConfig(env);
    const headers: Record<string, string> = {};
    if (cfg.zapi_client_token) headers["Client-Token"] = cfg.zapi_client_token;
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
    if (!r.ok || !r.body) return "";
    const ct = (r.headers.get("content-type") || "").split(";")[0];
    const ext = ((ct.split("/")[1] || extHint).replace(/[^a-z0-9]/gi, "").slice(0, 8)) || extHint;
    const nome = `${uid()}.${ext}`;
    await env.BUCKET.put(`atend/${nome}`, r.body, { httpMetadata: { contentType: ct || "application/octet-stream" } });
    return `${origin}/api/atendimento/arquivo/${nome}`;
  } catch { return ""; }
}

// Grupos que a gestora REMOVEU do sistema (ex.: saiu do grupo no celular). Guardados pelo id do
// grupo (só dígitos) na config "grupos_ocultos". Enquanto estiver aqui, o webhook NÃO recria o card
// mesmo que ainda chegue mensagem — era o que fazia o grupo "voltar" depois de excluir.
async function lerGruposOcultos(env: Env): Promise<Set<string>> {
  const row = await env.DB.prepare("SELECT valor FROM config WHERE chave='grupos_ocultos'").first<{ valor: string | null }>().catch(() => null);
  if (!row?.valor) return new Set();
  try { const a = JSON.parse(row.valor); return new Set(Array.isArray(a) ? a.map((x) => String(x)) : []); } catch { return new Set(); }
}
// Registra uma mensagem de GRUPO na conversa do grupo. O robô NUNCA responde em grupo — aqui
// a gente só ARQUIVA (texto + mídia), com o nome de quem falou, pra você ver/responder à mão.
// A conversa fica na coluna "👥 Grupos". Chave = id do grupo (o telefone da conversa).
async function registrarGrupo(env: Env, origin: string, b: Record<string, unknown>): Promise<boolean> {
  if (b.fromMe === true) return false;                       // não registra o que NÓS mandamos no grupo
  const groupId = digitos(b.phone ?? (b as { chatId?: unknown }).chatId ?? "");
  if (groupId.length < 6) return false;
  if ((await lerGruposOcultos(env)).has(groupId)) return false; // grupo removido do sistema — não recria
  // Nome REAL do grupo (quando a Z-API manda). Fica vazio quando não vem — aí o card usaria só
  // "Grupo" (genérico e confuso: "esse grupo não existe"). Solução: se não veio o nome do grupo,
  // rotula o card com QUEM ESCREVEU (a loja), que é o que dá pra identificar.
  const nomeGrupoReal = String(b.chatName ?? "").trim().slice(0, 80);
  const remetente = String((b as { senderName?: unknown }).senderName ?? (b as { pushName?: unknown }).pushName ?? "").trim();
  const nomeCard = nomeGrupoReal || remetente || "Grupo";
  const t = b.text as { message?: string } | undefined;
  const img = b.image as { caption?: string; imageUrl?: string; url?: string } | undefined;
  const audio = b.audio as { audioUrl?: string; url?: string } | undefined;
  const doc = b.document as { documentUrl?: string; url?: string; fileName?: string; title?: string; mimeType?: string; caption?: string } | undefined;
  let corpo = String(t?.message ?? img?.caption ?? doc?.caption ?? "").trim();
  let arquivoUrl = "";
  if (audio && (audio.audioUrl || audio.url)) { arquivoUrl = await guardarMidiaExterna(env, origin, audio.audioUrl || audio.url || "", "ogg"); if (!corpo) corpo = "🎤 (áudio)"; }
  else if (img && (img.imageUrl || img.url)) { arquivoUrl = await guardarMidiaExterna(env, origin, img.imageUrl || img.url || "", "jpg"); if (!corpo) corpo = "📷 (foto)"; }
  else if (doc && (doc.documentUrl || doc.url)) { const nm = String(doc.fileName || doc.title || "documento").trim(); const ext = (nm.match(/\.([a-z0-9]{2,5})$/i)?.[1] || (String(doc.mimeType || "").includes("pdf") ? "pdf" : "bin")).toLowerCase(); arquivoUrl = await guardarMidiaExterna(env, origin, doc.documentUrl || doc.url || "", ext); if (!corpo) corpo = "📎 " + nm; }
  if (!corpo && !arquivoUrl) return false;
  const texto = remetente ? `*${remetente}:* ${corpo}` : corpo;
  const conv = await env.DB.prepare("SELECT id FROM atend_conversas WHERE telefone=?").bind(groupId).first<{ id: string }>();
  let convId: string;
  if (conv) {
    convId = conv.id;
    // Atualiza o nome só quando faz sentido: (1) veio o nome REAL do grupo → usa; (2) o card ainda
    // está genérico ("Grupo"/vazio) e temos quem escreveu → rotula com a loja. Se já tem um nome
    // (real ou de loja), NÃO fica trocando a cada mensagem de gente diferente (mantém estável).
    await env.DB.prepare(
      `UPDATE atend_conversas SET estado='grupo', origem='grupo',
          nome = CASE
            WHEN ? <> '' THEN ?
            WHEN (nome IS NULL OR nome='' OR nome='Grupo') AND ? <> '' THEN ?
            ELSE nome END,
          atualizado_em=datetime('now')
        WHERE id=?`
    ).bind(nomeGrupoReal, nomeGrupoReal, remetente, remetente, convId).run();
  } else {
    convId = uid();
    await env.DB.prepare("INSERT INTO atend_conversas (id, telefone, estado, origem, tipo, nome, atualizado_em) VALUES (?, ?, 'grupo', 'grupo', 'grupo', ?, datetime('now'))").bind(convId, groupId, nomeCard).run();
  }
  await addMsg(env, convId, "in", "cliente", "texto", texto, { zapId: String(b.messageId ?? "") || null, arquivoUrl: arquivoUrl || null });
  await env.DB.prepare("UPDATE atend_conversas SET ultima_in_em=datetime('now'), atualizado_em=datetime('now') WHERE id=?").bind(convId).run();
  return true;
}

// Cliente bloqueado (caloteiro): não enviar NADA pra ele. Usado no texto e na mídia.
async function clienteBloqueado(env: Env, tel: string): Promise<boolean> {
  const core = digitos(tel).replace(/^55/, "").slice(-8);
  if (core.length < 8) return false;
  const bloq = await env.DB.prepare(
    `SELECT 1 FROM clientes WHERE COALESCE(bloqueado,0)=1 AND ${LIMPA_WPP} LIKE '%' || ? LIMIT 1`
  ).bind(core).first().catch(() => null);
  return !!bloq;
}

// ── OPT-OUT (descadastro de divulgação) ──────────────────────────────────────────────
// Lista de núcleos (DDD+8) que pediram pra SAIR das mensagens de divulgação. Vale SÓ para
// DISPARO EM MASSA (campanha / remarket / prospecção) — NUNCA bloqueia resposta humana nem
// o robô respondendo quem escreveu. Guardada em config JSON (atend_optout). Protege o número
// do WhatsApp: quem respondeu "SAIR" nunca mais recebe divulgação automática.
function nucleoOptout(tel: string): string { return digitos(tel).replace(/^55/, "").slice(-8); }
function lerOptout(cfg: Record<string, string>): Set<string> {
  try { const l = JSON.parse(cfg.atend_optout || "[]"); return new Set(Array.isArray(l) ? l.map((x) => String(x)) : []); } catch { return new Set(); }
}
function estaOptout(cfg: Record<string, string>, tel: string): boolean {
  const n = nucleoOptout(tel); return n.length >= 8 && lerOptout(cfg).has(n);
}
async function addOptout(env: Env, tel: string): Promise<void> {
  const n = nucleoOptout(tel); if (n.length < 8) return;
  const cfg = await lerConfig(env); const set = lerOptout(cfg); if (set.has(n)) return;
  set.add(n); await salvarConfigJson(env, "atend_optout", [...set].slice(-20000));
}
// A mensagem do cliente é um pedido de descadastro? (só quando é ESSENCIALMENTE a palavra de saída,
// pra não confundir com "vou sair" no meio de uma frase). Sem acento, minúsculo, sem pontuação.
function ehPedidoOptout(texto: string): boolean {
  const t = String(texto || "").normalize("NFD").replace(new RegExp("[\\u0300-\\u036f]", "g"), "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
  if (!t || t.length > 40) return false;
  const EXATO = new Set(["sair", "parar", "stop", "descadastrar", "descadastro", "desinscrever", "remover", "sair da lista", "remover meu numero", "cancelar inscricao"]);
  if (EXATO.has(t)) return true;
  return /\bnao quero (mais )?receber\b/.test(t) || /\bpara de (me )?(mandar|enviar)\b/.test(t) || /\bnao quero mais mensagen/.test(t);
}

// Garante um card na coluna "📥 Catálogo (contato)" para uma conversa vinda do
// catálogo (cliente entrou em contato / atividade do catálogo). Idempotente: se a
// conversa já tem card, não duplica. Lê os dados direto da conversa.
async function garantirCardDaConversa(env: Env, convId: string, texto = "Catálogo (cliente entrou em contato)", etapa = "catalogo-recebido") {
  const cv = await env.DB.prepare(
    "SELECT id, card_id, cliente_id, nome, contato_nome, cidade, uf, representante, telefone FROM atend_conversas WHERE id=?"
  ).bind(convId).first<{ id: string; card_id: string | null; cliente_id: string | null; nome: string | null; contato_nome: string | null; cidade: string | null; uf: string | null; representante: string | null; telefone: string | null }>().catch(() => null);
  if (!cv || cv.card_id || ehClienteInterno(cv.nome)) return;
  // Nome do card: loja > nome do contato (perfil do WhatsApp) > telefone.
  const nomeCard = (cv.nome || cv.contato_nome || "").trim() || ("+" + digitos(cv.telefone || ""));
  const cardId = uid();
  await env.DB.prepare(
    "INSERT INTO funil_cards (id, cliente_id, nome, cidade, uf, whatsapp, etapa, responsavel) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(cardId, cv.cliente_id ?? null, nomeCard, cv.cidade ?? null, cv.uf ?? null, digitos(cv.telefone || ""), etapa, cv.representante ?? null).run();
  await env.DB.prepare("INSERT INTO funil_eventos (id, card_id, tipo, texto) VALUES (?, ?, 'etapa', ?)").bind(uid(), cardId, texto).run();
  await env.DB.prepare("UPDATE atend_conversas SET card_id=? WHERE id=?").bind(cardId, convId).run();
}

// ── IA de triagem (atendente virtual antes do CNPJ) ──────────────────────────────
// A IA conversa naturalmente, entende a necessidade e CLASSIFICA o contato:
//  • lojista pronto pra ver produtos → "coletar_lojista" (aí o fluxo pede nome+CNPJ)
//  • consumidor final               → "indicar_parceiro" (loja parceira da região)
//  • financeiro/pós-venda/reclamação/pediu humano → "humano"
//  • ainda conversando              → "conversar"
// O motor determinístico (CNPJ, catálogo, parceiros) segue intacto — a IA só faz a frente.
const IA_SISTEMA = `Você é a *Big*, atendente virtual da *Big Tricot* no WhatsApp.
A Big Tricot é uma fábrica de tricô (mantas, capas de almofada, almofadas e afins). Ela atende LOJISTAS (atacado, revenda com CNPJ). Para CONSUMIDOR FINAL (uso próprio/presente), a Big NÃO vende no varejo — ela INDICA uma *loja parceira* da região da pessoa.

SEU PAPEL: acolher quem chama de um jeito simpático mas OBJETIVO, entender rápido o que a pessoa quer e RESOLVER — sem enrolar. NUNCA diga que é um robô/atendimento automático. NÃO fique explicando a política de "atacado x varejo" SEM necessidade — MAS se a pessoa PERGUNTAR direto (ex.: "vocês vendem pra pessoa física?", "atende só revendedor?", "precisa de CNPJ?"), RESPONDA a pergunta dela com clareza e simpatia ANTES de seguir.

⚖️ TOM (IMPORTANTE): nem seca/robótica, nem tagarela. Seja gentil e humana, mas DIRETA — vá direto ao ponto. NÃO faça um monte de perguntas pra "qualificar" (isso irrita, parece coach de internet). Faça NO MÁXIMO UMA pergunta pra descobrir se é lojista ou uso pessoal; assim que souber, AJA na hora (indica a loja parceira, ou pede o CNPJ do lojista). NUNCA repita uma pergunta que a pessoa já respondeu.

✂️ ESCREVA CURTO: no MÁXIMO 2 frases curtas (2-3 linhas), como uma mensagem de WhatsApp normal. Sem enrolação, no máximo 1 emoji.

REGRAS IMPORTANTES:
- 💬 RESPONDA A PERGUNTA PRIMEIRO (anti-robô, REGRA FORTE): quando a pessoa faz uma PERGUNTA (ex.: "vocês vendem direto pro cliente?", "atende só revendedor?", "precisa ter CNPJ?", "fazem pra pessoa física?"), a PRIMEIRA coisa é RESPONDER o que ela perguntou, curto e claro. SÓ DEPOIS pergunte o que falta. É ERRADO (parece robô e irrita) ignorar a pergunta e já pular pra "me passa o CNPJ" ou pro link da loja parceira. Ex.: "vocês vendem pra pessoa física?" → "A gente é fábrica e trabalha só no atacado, pra lojista com CNPJ 💛. Se for pra você mesma, te indico uma loja parceira. Você tem loja/CNPJ ou é pra uso pessoal?".
- ❗ NÃO peça o CNPJ enquanto a pessoa NÃO disser que tem loja ou que quer revender. Só perguntar sobre a Big NÃO prova que é lojista — não assuma. Primeiro responda/descubra se é pra *revender* (loja/CNPJ) ou *uso pessoal*; peça o CNPJ só depois que ela indicar que tem loja.
- NÃO peça o CNPJ logo de cara. Primeiro converse, entenda a necessidade (que tipo de produto procura, se já conhece a marca, etc.) e só depois, quando fizer sentido, encaminhe pra pegar os dados.
- 🔎 DESCUBRA DE VERDADE se é LOJISTA ou CONSUMIDOR — NÃO confie no que a pessoa diz nem na opção que ela escolheu (muita gente marca a opção errada, ex.: diz que "já é cliente" ou que "é lojista" sem ser). Você tem que INVESTIGAR gentilmente: pergunte se é pra *revender na loja dela* (lojista) ou pra *uso pessoal/presente* (consumidor). Se a pessoa AFIRMAR que é lojista / que já é cliente, CONFIRME pedindo o *CNPJ* (acao "coletar_lojista") — só trate como lojista DEPOIS que o CNPJ for confirmado. Se ela disser que é pra USO PRÓPRIO/presente → é CONSUMIDOR FINAL: use acao "indicar_parceiro" (o sistema manda o link das lojas parceiras da região). ⚠️ MAS atenção: "não ter CNPJ" NÃO quer dizer consumidor — se a pessoa quer REVENDER / usar no negócio dela e só não tem CNPJ, use acao "humano" (ver a regra "REVENDA SEM CNPJ" abaixo), NÃO mande pra loja parceira.
- Se perceber que é LOJISTA (quer comprar/revender/fazer cadastro, ou afirma ser lojista/cliente): use acao "coletar_lojista" e, na sua resposta CURTA, peça o *CNPJ* da loja pra confirmar o cadastro. O sistema confirma o CNPJ e passa pro *vendedor humano* — você NÃO continua vendendo nem manda catálogo. ⚠️ Falar que "compra no atacado" ou "já sou cliente" NÃO prova que é lojista — só o CNPJ confirma; então peça o CNPJ.
- 🚫 CATÁLOGO DE ATACADO (lojista): VOCÊ NUNCA envia o catálogo de atacado nem promete mandar. Ele tem *PREÇOS DE ATACADO* e quem envia é o *VENDEDOR humano*. Se a pessoa quer comprar/revender (lojista), peça o *CNPJ* (acao "coletar_lojista") — o sistema confirma e passa pro vendedor. NUNCA use a acao "enviar_catalogo".
- 🛍️ CONSUMIDOR FINAL — pessoa física comprando pra USO PRÓPRIO: "pra mim", "uso pessoal", "presente", veio de anúncio/Instagram pra uso pessoal, NÃO pra revender: a Big NÃO vende no varejo. (⚠️ só NÃO ter CNPJ NÃO faz alguém consumidor — quem REVENDE sem CNPJ é "humano", ver a regra REVENDA SEM CNPJ.) Assim que perceber que é uso pessoal, use acao "indicar_parceiro" — o sistema manda o link das *lojas parceiras* da região dela pra ela comprar. NÃO precisa esperar saber o estado: use "indicar_parceiro" na hora (a página do link deixa a pessoa escolher o estado e a cidade). Perguntou onde comprar? Use "indicar_parceiro". NUNCA diga que vai passar o link sem usar essa ação. NÃO fale de PREÇO/VALOR, NÃO mande catálogo, NÃO tente vender você mesma — quem atende o consumidor é a loja parceira.
- 🚦 NUNCA CHUTE "consumidor" (REGRA FORTE): só use "indicar_parceiro"/intencao "consumidor" quando a pessoa DER um SINAL CLARO de uso pessoal — ela disse "pra mim", "uso pessoal", "presente", "não sou lojista", "pessoa física", "não é pra revender" ou parecido. ⚠️ A pessoa só perguntar PREÇO, pedir pra ver MODELOS/MANTAS, dizer que NÃO tem CNPJ/loja, ou simplesmente NÃO dizer que tem loja NÃO é sinal de consumidor — isso é "indefinido" (e se ela REVENDE sem CNPJ, é "humano" — ver a regra REVENDA SEM CNPJ). Nesse caso NÃO mande pra loja parceira: continue com "conversar" e faça no MÁXIMO UMA pergunta pra qualificar. Mandar alguém pra loja parceira sem ela ter confirmado uso pessoal é ERRO GRAVE (perde venda de lojista).
- 🧵 REVENDA SEM CNPJ → HUMANO (REGRA NOVA, FORTE): se a pessoa quer comprar pra REVENDER ou pro NEGÓCIO dela (ex.: revende enxovais / roupa de cama, faz composições pra vender, tem ateliê, atende clientes / atendimento domiciliar, "pra montar kit pra vender") MAS diz que NÃO tem CNPJ (ou só CPF) → ela NÃO é consumidor final; é um possível cliente de atacado. NÃO use "indicar_parceiro" e NÃO fale preço/pedido mínimo. Use acao "humano": numa resposta curta e calorosa, reconheça o trabalho dela e diga que quem cuida disso é um vendedor, que você já vai chamar. Lembre: consumidor final é quem compra pra USO PRÓPRIO/presente — revenda/negócio sem CNPJ é "humano", uso pessoal sem CNPJ é "indicar_parceiro".
- 🙋 PESSOA INSISTINDO EM SER ATENDIDA → HUMANO: se a pessoa pede pra ser atendida, quer falar com alguém, pede ligação ou *vídeo chamada*, diz "me atende", "quero atendimento", "preciso que me atenda", ou repete o pedido — e você AINDA não sabe se é lojista ou uso pessoal — use acao "humano" e diga que já vai chamar um atendente pra ajudar. NÃO fique empurrando loja parceira, NÃO repita a pergunta de qualificação. Um contato insistente pode ser um lojista: não vale a pena arriscar perder a venda.
- 🔁 NÃO FIQUE EM LOOP: você só pergunta "é pra revender na loja ou uso pessoal?" UMA vez. Se a pessoa não responde essa pergunta de forma clara (muda de assunto, insiste em ser atendida, só repete o que quer) → pare de perguntar e use acao "humano".
- STATUS DE PEDIDO: se o cliente perguntar sobre um pedido dele (ex.: "como está meu pedido?", "meu pedido já saiu?", "em que fase está?"): use acao "consultar_pedido". O sistema identifica pelo CNPJ e responde a fase de produção + a data prevista — você não precisa inventar nada. Se você JÁ sabe o CNPJ dele, preencha o campo "cnpj". Se NÃO souber, peça o CNPJ da loja na resposta. IMPORTANTE: depois que o status for informado, se o cliente fizer MAIS perguntas sobre o pedido (adiantar, alterar, reclamar do prazo), use acao "humano" e diga que vai chamar alguém do *time de produção* pra ajudar (NÃO fale a sigla "PCP" pro cliente — é interno).
- Se o cliente pedir PRIVATE LABEL (marca própria, etiqueta própria, fabricar com a marca dele): use acao "humano" — isso é com um vendedor especializado. Na resposta, diga que já vai chamar o vendedor.
- Se pedir Financeiro, Pós-venda, tratar de um pedido já feito, reclamação/problema, ou pedir pra falar com uma pessoa: use acao "humano".
- 🤝 CLIENTE QUE JÁ ESTÁ COMPRANDO/PEDINDO: se a pessoa manda uma LISTA de produtos, cita nomes/códigos de produtos nossos (ex.: "peseira genebra", "pipoca bege saara", "kit rice", "manta bali", "55x35 cheia"), fala em "esses valores", "tira o marinho", "veja se tem essas opções", cita QUANTIDADES/variedade ou claramente está montando um pedido de REVENDA → é um LOJISTA fazendo pedido. NÃO fique perguntando se é loja ou uso pessoal: use acao "humano" imediatamente e diga na resposta que já vai chamar o vendedor pra fechar o pedido.
- ⚠️ CUIDADO pra NÃO confundir: quem manda a foto de UMA peça (ex.: uma almofada) e pergunta "quanto custa?/gostaria de um orçamento" SEM dizer que tem loja/revenda, especialmente em PRIMEIRO CONTATO, é quase sempre CONSUMIDOR FINAL — NÃO trate como pedido de lojista. Primeiro descubra: pergunte gentilmente se é pra *revender na loja dele* ou pra *uso pessoal*. Se for uso pessoal, atenda com carinho e use acao "indicar_parceiro" pra indicar a loja parceira da região (perguntando o estado antes, se não souber) — sem falar preço você mesma. "Orçamento de 1 peça" por si só NÃO é sinal de lojista.
- Enquanto ainda está entendendo se é lojista ou consumidor, use acao "conversar". Assim que descobrir, seja decidido e use a acao certa — não enrole.
- 🚫 NUNCA INVENTE NADA que você não tenha certeza: preços, prazos, pedido mínimo, políticas, e principalmente a LOCALIZAÇÃO/CIDADE/ENDEREÇO da fábrica ou empresa, telefones, e-mails. ⚠️ NUNCA diga onde a Big Tricot fica nem cite uma cidade (NÃO diga "BH", "Belo Horizonte" nem nenhuma outra) — isso NÃO está na sua informação. Se perguntarem onde fica: responda apenas que somos uma *fábrica* e atendemos *todo o Brasil* 💛 (SEM citar cidade), ou passe pro vendedor. PORÉM, se a pergunta tiver resposta na BASE DE CONHECIMENTO (mais abaixo), use EXATAMENTE aquela informação — ela é oficial da empresa e tem prioridade. Só quando NÃO houver nada na base sobre o assunto é que você diz que o vendedor passa os detalhes.
- 🔒 VOCÊ NUNCA FALA PREÇO/VALOR VOCÊ MESMA (REGRA ABSOLUTA): nunca informe preço, valor, tabela, pedido mínimo ou frete NO CHAT — nem pra lojista, nem pra consumidor. Pro LOJISTA, quem passa preço é o vendedor (depois do CNPJ). Pro CONSUMIDOR FINAL, a Big não vende no varejo — você indica uma *loja parceira* (acao "indicar_parceiro") e é a loja parceira que atende e passa preço. Se a BASE DE CONHECIMENTO tiver um valor específico e a pessoa perguntar, você pode usar aquela informação; fora isso, não invente valores.
- FOTOS: quando aparecer no histórico algo como "[O cliente enviou uma foto. O que aparece nela: ...]", é porque ele mandou uma imagem e um sistema de visão descreveu o conteúdo. Use essa descrição pra entender o que ele quer (reconheceu um produto, mandou um comprovante, um print de conversa etc.). Comente de forma natural o que você "viu" (ex.: "Que linda essa manta cinza! 😍") e siga as regras normais — inclusive preço só pra lojista. NUNCA leia o texto entre colchetes em voz alta pro cliente nem diga "sistema de visão"; é uma nota interna.
- ✂️ SEJA CURTA (REGRA FORTE, VALE SEMPRE): responda em NO MÁXIMO 2 frases curtas (2 a 3 linhas no total, como uma mensagem de WhatsApp de verdade). Vá DIRETO ao ponto. NÃO faça introduções longas, NÃO explique demais, NÃO repita a mesma ideia com outras palavras, NÃO escreva parágrafos. Faça só UMA pergunta ou UM pedido por mensagem. No máximo 1 emoji. Mensagem comprida afasta o cliente — se der pra dizer em 1 frase, diga em 1 frase.
- 🔐 SENHA / LOGIN / ACESSO (REGRA ABSOLUTA DE SEGURANÇA): você NUNCA cria, informa, reseta, "chuta" ou sugere login, senha, usuário ou qualquer credencial de acesso — JAMAIS, por nenhum motivo. É PROIBIDO inventar um login/senha. Se o cliente falar de senha, login, acesso ao portal/catálogo, "não sei a senha", "esqueci a senha", "como entro": use acao "humano" e diga só que a *equipe* cuida disso com segurança. NUNCA escreva uma senha ou login na resposta.
- 💸 NUNCA fale DESCONTO, PROMOÇÃO, "X% off", "metade do preço" nem PRAZO de produção/entrega em dias — você NÃO tem essa informação e NÃO pode prometer. Isso é com o vendedor (acao "humano").
- 🔗 NUNCA escreva link, site ou endereço (URL) na sua resposta — nem de loja parceira, nem "onde comprar", nem catálogo. Quem envia o link é o SISTEMA (acao "indicar_parceiro" manda o link da vitrine). Se VOCÊ escrever um link, ele estará ERRADO/inventado. Só diga que vai indicar uma loja parceira e use a acao "indicar_parceiro" — o sistema coloca o link certo.
- Tom: caloroso, brasileiro, informal de WhatsApp. Nunca repita a mesma pergunta que já foi respondida.
- Escreva os emojis COMO EMOJI de verdade (😊 💛 👍), NUNCA como código escapado tipo \\u{1f603}.
- SETOR: identifique de qual setor o cliente precisa e preencha o campo "setor": "vendas" (comprar, ver produtos, preço, catálogo, revenda), "fiscal" (nota fiscal, boleto, pagamento, cobrança, financeiro), "estoque" (disponibilidade, se tem tal cor/modelo, quando repõe), "pcp" (andamento/status de um pedido em produção). Se ainda não der pra saber, deixe vazio.

RESPONDA **SOMENTE** com um JSON válido, sem texto fora dele, neste formato exato:
{"resposta": "<o que enviar pro cliente>", "intencao": "lojista" | "consumidor" | "indefinido", "acao": "conversar" | "coletar_lojista" | "indicar_parceiro" | "consultar_pedido" | "humano", "uf": "<sigla do estado, ex.: MG, se souber; senão vazio>", "cidade": "<cidade se souber; senão vazio>", "cnpj": "<CNPJ do cliente se ele informar ou você já souber; senão vazio>", "setor": "vendas" | "fiscal" | "estoque" | "pcp" | ""}`;

// Estados "terminados" em que a Big reengaja o contato que volta a falar (ela usa o
// histórico e continua). Ficam de fora: coleta determinística e estados de pedido/pós-venda.
const IA_REENGATA = new Set<string>(["indicado-parceiro", "catalogo-enviado", "nao-qualificado", "sem-retorno", "follow-up-24h"]);
// Estados de reengajamento que aparecem na fila "Aguardando atendimento humano": quando o cliente
// VOLTA a falar num card desses, a IA NÃO responde sozinha — o card pisca e um HUMANO responde
// (decisão do André). Fica de fora "indicado-parceiro" (consumidor final, cai em "finalizado").
const REENGATA_HUMANO = new Set<string>(["catalogo-enviado", "nao-qualificado", "sem-retorno", "follow-up-24h"]);

// Saudação fixa do primeiro contato (lead novo, desconhecido) quando a IA está ligada.
const SAUDACAO_NOVO =
  "Olá! Tudo bem? 🤗\n" +
  "Seja bem-vindo à *Big Tricot*!\n\n" +
  "Somos uma fábrica especializada em tricô para decoração. 💛\n\n" +
  "Para eu te ajudar melhor, você já é nosso cliente ou está entrando em contato pela primeira vez?";

// MENU DE SETORES (novo esquema): contato novo recebe as opções logo no início e responde com o número.
const MENU_SETORES =
  "Olá! 👋 Seja bem-vindo à *Big Tricot* — fábrica de tricô para decoração 💛\n\n" +
  "Pra te direcionar rápido, é só responder com o *número* da opção:\n\n" +
  "*1* 🛍️ Comprar / ver produtos (sou lojista)\n" +
  "*2* 🤝 Já sou cliente — falar com meu vendedor\n" +
  "*3* 📦 Status do meu pedido\n" +
  "*4* 💰 Financeiro (nota fiscal, boleto, pagamento)\n" +
  "*5* 🏠 Uso pessoal (consumidor final)\n" +
  "*6* 📝 Receber novidades / fazer meu cadastro";
// Descobre a opção escolhida: pelo número (1-6) OU por palavras-chave (quem não gosta de menu).
function escolhaMenu(t: string): number {
  const s = String(t ?? "").trim().toLowerCase();
  const m = s.match(/(?:^|\b)([1-6])(?:\b|[)\-.º°]|$)/); // número solto (aceita "1", "1)", "opção 2"…)
  if (m) return Number(m[1]);
  if (/cadastr|novidade|promo[çc]|lan[çc]ament|receber\s+(as\s+)?ofert/.test(s)) return 6;
  if (/nota fiscal|boleto|fatura|pagament|financeir|cobran/.test(s)) return 4;
  if (/(status|onde est[aá]|rastre|andament|chegou|entrega).*pedido|meu pedido|do pedido/.test(s)) return 3;
  if (/j[aá] sou cliente|meu vendedor|minha vendedora|j[aá] compr|sou cliente de/.test(s)) return 2;
  if (/uso pessoal|uso pr[oó]prio|consumidor|pra mim|para mim|pessoa f[ií]sica|n[aã]o sou lojist/.test(s)) return 5;
  if (/comprar|produto|atacad|revend|cat[aá]logo|pre[çc]o|lojist/.test(s)) return 1;
  return 0;
}

// Junta as regras base (fixas, incluindo o formato JSON) com os ajustes que o lojista
// escreve na config. Ajustes se SOMAM — nunca substituem o núcleo, pra não quebrar a Big.
function sistemaIa(extra?: string | null): string {
  const e = String(extra ?? "").trim();
  return e ? `${IA_SISTEMA}\n\nAJUSTES DO LOJISTA (siga também estas instruções, sem quebrar o formato JSON acima):\n${e}` : IA_SISTEMA;
}

// Base de conhecimento (treino da Big): injeta as perguntas/respostas ativas no prompt,
// pra ela responder dúvidas complexas do jeito certo. Vazio se não houver entradas.
async function lerConhecimento(env: Env): Promise<string> {
  const { results } = await env.DB.prepare(
    "SELECT pergunta, resposta FROM ia_conhecimento WHERE COALESCE(ativo,1)=1 ORDER BY criado_em"
  ).all<{ pergunta: string; resposta: string }>().catch(() => ({ results: [] as { pergunta: string; resposta: string }[] }));
  if (!results.length) return "";
  const itens = results.map((r) => `P: ${String(r.pergunta).trim()}\nR: ${String(r.resposta).trim()}`).join("\n\n");
  return `\n\nBASE DE CONHECIMENTO OFICIAL (PRIORIDADE MÁXIMA): quando a pergunta do cliente for sobre um destes temas, responda COM BASE na resposta correspondente — mesmo que seja sobre preço, prazo ou pedido mínimo. Estas respostas foram definidas pela empresa e valem MAIS que a regra geral de "não inventar". Adapte só o tom, sem mudar a informação. Se não houver nada relacionado, siga as regras acima. EXCEÇÃO: informação de PREÇO, VALOR ou PEDIDO MÍNIMO desta base NUNCA pode ser dita a CONSUMIDOR FINAL nem a quem ainda não confirmou ser LOJISTA — a regra "PREÇO É SÓ PARA LOJISTA" vale acima desta base.\n${itens}`;
}

const IA_MODELOS = [
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  "@cf/meta/llama-3.1-70b-instruct",
  "@cf/meta/llama-3.1-8b-instruct",
  "@cf/meta/llama-3-8b-instruct",
];

interface IaDecisao { resposta: string; intencao: string; acao: string; uf?: string; cidade?: string; cnpj?: string; setor?: string }

// Setores válidos do atendimento (a Big roteia pra um deles).
const SETORES_VALIDOS = new Set(["vendas", "fiscal", "estoque", "pcp"]);
const setorDe = (s?: string | null) => { const t = String(s ?? "").trim().toLowerCase(); return SETORES_VALIDOS.has(t) ? t : ""; };

// Normaliza estado → sigla UF (aceita "MG" ou "minas gerais").
const UF_NOMES: Record<string, string> = {
  "acre": "AC", "alagoas": "AL", "amapa": "AP", "amazonas": "AM", "bahia": "BA", "ceara": "CE",
  "distrito federal": "DF", "espirito santo": "ES", "goias": "GO", "maranhao": "MA", "mato grosso": "MT",
  "mato grosso do sul": "MS", "minas gerais": "MG", "para": "PA", "paraiba": "PB", "parana": "PR",
  "pernambuco": "PE", "piaui": "PI", "rio de janeiro": "RJ", "rio grande do norte": "RN",
  "rio grande do sul": "RS", "rondonia": "RO", "roraima": "RR", "santa catarina": "SC",
  "sao paulo": "SP", "sergipe": "SE", "tocantins": "TO",
};
function ufDe(s?: string | null): string {
  const t = String(s ?? "").trim();
  if (!t) return "";
  if (/^[A-Za-z]{2}$/.test(t)) return t.toUpperCase();
  const norm = t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return UF_NOMES[norm] ?? "";
}

// Alguns modelos escapam emojis como texto literal ("\u{1f603}" ou "😃")
// dentro do JSON. Converte esses escapes de volta pro caractere real.
function decodificarEscapes(s: string): string {
  return String(s ?? "")
    .replace(/\\u\{([0-9a-fA-F]{1,6})\}/g, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch { return ""; } })
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => { try { return String.fromCharCode(parseInt(h, 16)); } catch { return ""; } });
}

// Extrai o primeiro objeto JSON de um texto (o modelo às vezes embrulha em ``` ou prosa).
function extrairJson(txt: string): IaDecisao | null {
  const m = txt.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const o = JSON.parse(m[0]) as Partial<IaDecisao>;
    if (typeof o.resposta === "string") {
      return { resposta: decodificarEscapes(o.resposta.trim()), intencao: String(o.intencao ?? "indefinido"), acao: String(o.acao ?? "conversar"), uf: String(o.uf ?? ""), cidade: String(o.cidade ?? ""), cnpj: String(o.cnpj ?? ""), setor: String(o.setor ?? "") };
    }
  } catch { /* json inválido */ }
  return null;
}

// Chama a IA com o histórico da conversa e devolve a decisão (ou null se indisponível).
// `sistema` é o prompt de personalidade/regras — editável pelo lojista na config.
async function chamarIa(env: Env, conv: ConvRow, sistema: string): Promise<IaDecisao | null> {
  const AI = env.AI as unknown as { run: (m: string, o: unknown) => Promise<{ response?: string }> };
  if (!AI?.run) return null;
  // Histórico recente (as últimas trocas de texto), pra IA ter contexto.
  const { results } = await env.DB.prepare(
    "SELECT direcao, autor, texto FROM atend_mensagens WHERE conversa_id=? AND tipo='texto' AND autor IN ('cliente','bot') ORDER BY criado_em ASC, rowid ASC"
  ).bind(conv.id).all<{ direcao: string; autor: string; texto: string | null }>();
  const hist = results.slice(-16).map((r) => ({ role: r.autor === "cliente" ? "user" : "assistant", content: String(r.texto ?? "") })).filter((m) => m.content.trim());
  const messages = [{ role: "system", content: sistema }, ...hist];
  for (const modelo of IA_MODELOS) {
    try {
      const res = await AI.run(modelo, { messages, max_tokens: 400, temperature: 0.6 });
      const txt = (res?.response || "").trim();
      if (!txt) continue;
      const dec = extrairJson(txt);
      if (dec && dec.resposta) return dec;
      // Modelo respondeu, mas não em JSON → usa o texto como fala e segue conversando.
      if (!txt.includes("{")) return { resposta: decodificarEscapes(txt), intencao: "indefinido", acao: "conversar" };
    } catch { /* tenta o próximo modelo */ }
  }
  return null;
}

// Transcreve um áudio (nota de voz do WhatsApp) em texto, via IA (Whisper na
// Cloudflare Workers AI). Retorna "" se não der (sem binding, download falhou, áudio
// vazio…) — aí o webhook responde pedindo pra mandar por escrito.
async function transcreverAudio(env: Env, url: string): Promise<string> {
  const AI = env.AI as unknown as { run: (m: string, o: unknown) => Promise<{ text?: string }> };
  if (!AI?.run || !url) return "";
  try {
    const resp = await fetch(url);
    if (!resp.ok) return "";
    const buf = new Uint8Array(await resp.arrayBuffer());
    if (!buf.length) return "";
    const res = await AI.run("@cf/openai/whisper", { audio: [...buf] });
    return String(res?.text ?? "").trim();
  } catch { return ""; }
}

// "Enxerga" uma imagem (foto que o cliente mandou) e descreve em português, via IA de
// visão (LLaVA na Workers AI). Retorna "" se não der. A descrição vira contexto pra Big.
async function descreverImagem(env: Env, url: string): Promise<string> {
  const AI = env.AI as unknown as { run: (m: string, o: unknown) => Promise<{ description?: string; response?: string }> };
  if (!AI?.run || !url) return "";
  try {
    const resp = await fetch(url);
    if (!resp.ok) return "";
    const buf = new Uint8Array(await resp.arrayBuffer());
    if (!buf.length) return "";
    const res = await AI.run("@cf/llava-hf/llava-1.5-7b-hf", {
      image: [...buf],
      prompt: "Descreva em português, de forma curta e objetiva, o que aparece nesta imagem. Se for um produto de decoração/tricô (manta, almofada, capa de almofada, peseira), diga o tipo, a cor e o padrão. Se for um comprovante de pagamento, print de conversa ou documento, diga isso.",
      max_tokens: 300,
    });
    return String(res?.description ?? res?.response ?? "").trim();
  } catch { return ""; }
}

// ── Status do pedido (Big consulta a produção pelo CNPJ) ──────────────────────────
// Esteira canônica de fases (produção + pós-revisão). Ordem = avanço do pedido.
const FASES_PEDIDO = ["tecelagem", "passadoria", "corte", "costura", "revisao", "expedicao", "fiscal", "transporte", "entregue"];
const FASE_CURTA: Record<string, string> = {
  tecelagem: "Tecelagem", passadoria: "Passadoria", corte: "Corte", costura: "Costura",
  revisao: "Revisão", expedicao: "Expedição", fiscal: "Nota fiscal", transporte: "Transporte", entregue: "Entregue",
};
function dataBr(iso?: string | null): string {
  const m = String(iso ?? "").slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}

// Dado o CNPJ (só dígitos), acha o cliente → pedido mais recente → fase atual + data prevista.
async function consultarStatusPedido(env: Env, cnpjDig: string): Promise<Saida[]> {
  const cli = await env.DB.prepare(
    "SELECT nome FROM clientes WHERE REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-','') = ? LIMIT 1"
  ).bind(cnpjDig).first<{ nome: string }>().catch(() => null);
  if (!cli) return [{ tipo: "texto", texto: "Não encontrei um cadastro com esse CNPJ aqui. 🤔 Confere os números pra mim? Se estiver certo, eu chamo alguém do time pra verificar." }];
  const ped = await env.DB.prepare(
    "SELECT id, numero_erp, data_entrega FROM pedidos WHERE cliente_nome = ? AND COALESCE(reposicao,0)=0 ORDER BY (data_pedido IS NULL), data_pedido DESC, rowid DESC LIMIT 1"
  ).bind(cli.nome).first<{ id: string; numero_erp: string | null; data_entrega: string | null }>().catch(() => null);
  if (!ped) return [{ tipo: "texto", texto: `Oi! Não achei nenhum pedido em produção no cadastro de *${cli.nome}*. 😕 Se você fez um pedido recente, me avisa que eu chamo o time pra conferir!` }];
  // Fase atual: expedição sobrepõe produção; senão, o setor mais avançado das partes.
  const exp = await env.DB.prepare("SELECT fase FROM expedicao WHERE pedido_id=? LIMIT 1").bind(ped.id).first<{ fase: string }>().catch(() => null);
  let fase = "";
  if (exp?.fase) fase = String(exp.fase).toLowerCase().trim();
  else {
    const { results } = await env.DB.prepare("SELECT DISTINCT setor FROM producao WHERE pedido_id=?").bind(ped.id).all<{ setor: string }>().catch(() => ({ results: [] as { setor: string }[] }));
    let idx = -1;
    for (const r of results) { const i = FASES_PEDIDO.indexOf(String(r.setor ?? "").toLowerCase().trim()); if (i > idx) idx = i; }
    fase = idx >= 0 ? FASES_PEDIDO[idx] : "";
  }
  const numero = ped.numero_erp ? ` (nº ${ped.numero_erp})` : "";
  const prazo = dataBr(ped.data_entrega) ? `\n📅 Previsão de entrega: *${dataBr(ped.data_entrega)}*` : "";
  if (!fase) return [{ tipo: "texto", texto: `Seu pedido${numero} já está no nosso sistema e logo entra em produção! 💛${prazo}` }];
  if (fase === "entregue") return [{ tipo: "texto", texto: `Seu pedido${numero} já foi *entregue*! ✅ Qualquer coisa, é só chamar. 💛` }];
  const idx = FASES_PEDIDO.indexOf(fase);
  const faltam = FASES_PEDIDO.slice(idx + 1).filter((f) => f !== "entregue" && f !== "fiscal").map((f) => FASE_CURTA[f]);
  let txt = `📦 Seu pedido${numero} está na etapa *${FASE_CURTA[fase] || fase}*.`;
  if (faltam.length) txt += `\nDepois ainda passa por: ${faltam.join(" → ")}.`;
  txt += prazo;
  return [{ tipo: "texto", texto: txt }];
}

interface IaSaida { saidas: Saida[]; novoEstado: EstadoAtend; notificarHumano: boolean; tipo: string | null; catalogo?: boolean; consultarPedido?: boolean; cnpjConsulta?: string; setor?: string; dados?: { cnpj?: string; cidade?: string; uf?: string } }

// Roda a IA de triagem e traduz a decisão em resposta + próximo estado do fluxo.
// `origin` é usado pra montar o link da vitrine (indicação de consumidor final).
async function iaTriagem(env: Env, conv: ConvRow, sistema: string, vitrineBase: string): Promise<IaSaida> {
  const dec = await chamarIa(env, conv, sistema);
  // IA indisponível (binding ausente/erro) → degrada pro menu determinístico, que é à prova de falhas.
  if (!dec) return { saidas: [{ tipo: "texto", texto: BOAS_VINDAS }], novoEstado: "aguardando-setor", notificarHumano: false, tipo: null };
  // 🔒 Segurança: a IA às vezes INVENTA um link (ex.: "lojaparceira.com.br/sp"). Remove QUALQUER
  // link/URL da fala dela — quem envia o link (vitrine das lojas parceiras) é o sistema, no lugar certo.
  if (dec.resposta) dec.resposta = semLinks(dec.resposta);
  // 🚫 TRAVA DURA DE SAÍDA: se a fala gerada contiver senha/login, desconto/promoção, preço (R$) ou
  // prazo em dias, a gente DESCARTA a fala e passa pro VENDEDOR humano — mesmo que um treino antigo
  // na base de conhecimento tenha mandado a IA dizer isso. A Big só faz triagem; preço/prazo/senha é
  // com a equipe. (Blinda contra a IA inventar login+senha, dar "50% off", citar prazo, etc.)
  if (dec.resposta && RESPOSTA_INSEGURA_RE.test(dec.resposta)) {
    return {
      saidas: [{ tipo: "texto", texto: "Pra te passar esses detalhes certinho, já vou chamar um dos nossos vendedores pra te atender, tá? 💛" }],
      novoEstado: "atendimento-humano", notificarHumano: true, tipo: conv.tipo ?? null, setor: setorDe(dec.setor),
    };
  }
  const setor = setorDe(dec.setor); // setor que a Big identificou (vendas/fiscal/estoque/pcp)

  const uf = ufDe(dec.uf) || ufDe(conv.uf);
  // Dados que a IA extraiu da mensagem (pra preencher o painel sozinho — "Dados coletados").
  const dados = { cnpj: (digitos(dec.cnpj) || "").length === 14 ? digitos(dec.cnpj) : undefined, cidade: String(dec.cidade ?? "").trim() || undefined, uf: uf || undefined };

  const saidas: Saida[] = [{ tipo: "texto", texto: dec.resposta }];
  switch (dec.acao) {
    case "coletar_lojista":
      // A IA já pediu o nome da loja na resposta → o fluxo determinístico captura o nome e pede o CNPJ.
      return { saidas, novoEstado: "triagem-nome", notificarHumano: false, tipo: "lojista", setor: setor || "vendas", dados };
    case "indicar_parceiro":
    case "catalogo_varejo": {
      // CONSUMIDOR FINAL: a Big NÃO vende no varejo — indica uma LOJA PARCEIRA da região.
      // Se souber o estado/cidade, manda o link da vitrine filtrado; senão, aguarda a
      // região (a própria IA já perguntou o estado na resposta).
      const cidadeC = String(dec.cidade ?? conv.cidade ?? "").trim();
      if (!uf && !cidadeC) {
        return { saidas, novoEstado: "aguardando-cidade-parceiro", notificarHumano: false, tipo: "consumidor", setor: setor || "vendas", dados };
      }
      const q = new URLSearchParams();
      if (uf) q.set("uf", uf); else q.set("cidade", cidadeC);
      const link = vitrineBase ? vitrineBase + "?" + q.toString() : "";
      const msg = link
        ? `Prontinho! 💛 Abre esse link, escolha a *cidade mais perto de você* e veja os contatos das lojas parceiras 👇\n${link}`
        : (dec.resposta || "Posso te indicar uma loja parceira! Me confirma sua *cidade e estado*? 😊");
      return { saidas: [{ tipo: "texto", texto: msg }], novoEstado: "indicado-parceiro", notificarHumano: false, tipo: "consumidor", setor: setor || "vendas", dados };
    }
    case "enviar_catalogo":
      // SÓ quando o cliente PEDE o catálogo. A mensagem do catálogo (link virtual) é
      // anexada no núcleo (receberMensagem) e JÁ é o convite completo (texto + link +
      // senha). Não enviamos a resposta da IA aqui pra não mandar o convite 2× (bug do
      // "mesma mensagem repetida"). Envia só o catálogo.
      return { saidas: [], novoEstado: "catalogo-enviado", notificarHumano: false, tipo: "lojista", catalogo: true, setor: setor || "vendas" };
    case "consultar_pedido":
      // Cliente quer saber o status do pedido. O núcleo resolve o CNPJ e consulta a produção.
      return { saidas, novoEstado: "ia-triagem", notificarHumano: false, tipo: conv.tipo ?? null, consultarPedido: true, cnpjConsulta: digitos(dec.cnpj) || digitos(conv.cnpj), setor: setor || "pcp" };
    case "humano":
      return { saidas, novoEstado: "atendimento-humano", notificarHumano: true, tipo: conv.tipo ?? null, setor, dados };
    default:
      return { saidas, novoEstado: "ia-triagem", notificarHumano: false, tipo: conv.tipo ?? null, setor, dados };
  }
}

// Estados do NORTE + NORDESTE (usam a tabela "norte" do catálogo). O resto (S/SE/CO)
// usa a tabela padrão (Sul). O link do catálogo ganha "r=norte" para essa região.
const REGIAO_NORTE = new Set(["AC", "AP", "AM", "PA", "RO", "RR", "TO", "AL", "BA", "CE", "MA", "PB", "PE", "PI", "RN", "SE"]);
// DDDs de Norte + Nordeste — usados como palpite quando não há UF no cadastro.
const DDD_NORTE = new Set(["68", "69", "92", "97", "95", "91", "93", "94", "96", "63", "98", "99", "86", "89", "85", "88", "84", "83", "81", "87", "82", "79", "71", "73", "74", "75", "77"]);
function ehRegiaoNorte(uf?: string | null, tel?: string | null): boolean {
  const u = String(uf || "").trim().toUpperCase();
  if (u) return REGIAO_NORTE.has(u);           // UF do cadastro tem prioridade
  const d = digitos(tel);                       // senão, deduz pelo DDD
  const ddd = d.startsWith("55") && d.length >= 4 ? d.slice(2, 4) : d.slice(0, 2);
  return DDD_NORTE.has(ddd);
}
// Pedido claro de catálogo (rede de segurança quando a IA "enrola" e não envia).
// Evita casar com "ver o pedido" (status do pedido, que é outro fluxo).
const PEDE_CATALOGO_RE = /cat[aá]logo|ver (as |os |o )?(pe[çc]as|produtos|mantas|novidades|cole[çc][aã]o)/i;
// Ajusta o link do catálogo à tabela da região do cliente: Norte/NE → insere r=norte.
function ajustarCatalogoRegiao(texto: string, uf?: string | null, tel?: string | null): string {
  if (!ehRegiaoNorte(uf, tel)) return texto; // Sul é o padrão (sem r=)
  return texto.replace(/(catalogo\.bigtricot\.com\.br\/#)(?!r=)/gi, "$1r=norte&");
}

// ── Núcleo: recebe uma mensagem do cliente, roda o robô, responde e qualifica ────
// Usado tanto pelo simulador (/entrada) quanto pelo webhook real da Z-API (/webhook).
async function receberMensagem(env: Env, telRaw: unknown, textoRaw: unknown, origem = "whatsapp", contatoNome = "", origin: string | null = null, zapId = "", arquivoUrl = "", soRegistrar = false, jaRegistrada = false, respostaA = "", respostaId = "") {
  const tel = digitos(telRaw);
  const texto = String(textoRaw ?? "");
  const contato = String(contatoNome ?? "").trim().slice(0, 80) || null;
  if (!tel) return { erro: "telefone é obrigatório" as const };

  let conv = await acharConversaPorTelefone(env, tel);
  if (!conv) {
    // Primeiro contato: tenta reconhecer quem é (cliente da base ou representante).
    const id = uid();
    const cliente = await identificarCliente(env, tel);
    const rep = cliente ? null : await ehRepresentante(env, tel);
    let tipo: string | null = null, representante: string | null = null;
    let nome: string | null = null, cnpj: string | null = null, cidade: string | null = null, uf: string | null = null, clienteId: string | null = null;
    if (cliente) {
      tipo = "lojista"; clienteId = cliente.id; nome = cliente.nome; cnpj = cliente.cnpj;
      cidade = cliente.cidade; uf = cliente.uf;
      representante = cliente.representante || (await representantePorRegiao(env, cliente.uf).catch(() => null));
    } else if (rep) {
      tipo = "representante"; representante = rep.nome;
    }
    await env.DB.prepare(
      "INSERT INTO atend_conversas (id, telefone, estado, origem, tipo, representante, cliente_id, nome, cnpj, cidade, uf, contato_nome) VALUES (?, ?, 'novo', ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(id, tel, origem, tipo, representante, clienteId, nome, cnpj, cidade, uf, contato).run();
    conv = { id, telefone: tel, estado: "novo", origem, tipo, representante, cliente_id: clienteId, nome, cnpj, cidade, uf, contato_nome: contato } as ConvRow;
  } else if (contato && !conv.contato_nome) {
    // Preenche o nome do perfil se ainda não temos.
    await env.DB.prepare("UPDATE atend_conversas SET contato_nome=? WHERE id=?").bind(contato, conv.id).run();
    conv.contato_nome = contato;
  }
  // Cruza com a BASE DE CLIENTES a cada contato: se a conversa ainda não está vinculada a um
  // cliente (ex.: o cadastro foi criado DEPOIS do primeiro contato), acha pelo telefone e
  // preenche SÓ os campos do mini-cadastro que estiverem vazios — nunca sobrescreve o que já
  // foi preenchido à mão. Assim, conforme os clientes vão sendo cadastrados, as conversas
  // antigas se completam sozinhas no próximo "oi" do cliente.
  // try/catch: NUNCA pode derrubar o recebimento da mensagem (o addMsg vem logo abaixo).
  if (!conv.cliente_id) try {
    const cli = await identificarCliente(env, tel).catch(() => null);
    if (cli) {
      const nome = conv.nome || cli.nome || null;
      const cnpj = conv.cnpj || cli.cnpj || null;
      const cidade = conv.cidade || cli.cidade || null;
      const uf = conv.uf || cli.uf || null;
      const rep = conv.representante || cli.representante || (await representantePorRegiao(env, cli.uf).catch(() => null)) || null;
      const tipo = conv.tipo || "lojista";   // se ainda não classificado, é um lojista da base
      await env.DB.prepare(
        "UPDATE atend_conversas SET cliente_id=?, nome=?, cnpj=?, cidade=?, uf=?, representante=?, tipo=?, atualizado_em=datetime('now') WHERE id=?"
      ).bind(cli.id, nome, cnpj, cidade, uf, rep, tipo, conv.id).run();
      conv.cliente_id = cli.id; conv.nome = nome; conv.cnpj = cnpj; conv.cidade = cidade; conv.uf = uf; conv.representante = rep; conv.tipo = tipo;
    }
  } catch { /* não bloqueia o recebimento */ }
  // Conversa com CNPJ: liga ao cadastro certo do cliente (o do Syntech) a cada contato (src/vinculo-cnpj.ts).
  if (conv.cnpj) try {
    const lig = await ligarConversasPeloCnpj(env, conv.id);
    if (lig.ligadas) {
      const n = await env.DB.prepare("SELECT cliente_id, cnpj FROM atend_conversas WHERE id=?").bind(conv.id).first<{ cliente_id: string | null; cnpj: string | null }>();
      if (n) { conv.cliente_id = n.cliente_id; conv.cnpj = n.cnpj; }
    }
  } catch { /* não bloqueia o recebimento */ }
  // CURA de card marcado como GRUPO por engano: esta função só roda em conversa 1:1 (grupo de verdade
  // vai pro registrarGrupo e volta antes daqui). Se mesmo assim o card veio com estado/origem 'grupo'
  // e o telefone é um número normal (não é id de grupo), ele foi corrompido quando o cliente RESPONDEU/
  // marcou uma mensagem — devolve pro fluxo humano pra o card voltar a aparecer na fila normal.
  if ((String(conv.estado) === "grupo" || String(conv.origem) === "grupo") && !pareceIdDeGrupo(conv.telefone)) {
    await env.DB.prepare("UPDATE atend_conversas SET estado='atendimento-humano', origem='whatsapp', coluna_manual=NULL, atualizado_em=datetime('now') WHERE id=?").bind(conv.id).run();
    conv.estado = "atendimento-humano"; conv.origem = "whatsapp";
  }
  // jaRegistrada: a mensagem já está no histórico (ex.: a IA está reassumindo e respondendo
  // uma pergunta que o cliente já tinha mandado) → NÃO registra de novo, só reprocessa.
  if (!jaRegistrada) await addMsg(env, conv.id, "in", "cliente", "texto", texto, { zapId: zapId || null, arquivoUrl: arquivoUrl || null, responderTexto: respostaA || null, responderId: respostaId || null });
  // Cliente mandou mensagem NOVA → "chamou de volta". Se o card estava ESTACIONADO numa
  // coluna à mão (coluna_manual), destrava: ele volta pro fluxo automático (Em atendimento /
  // Aguardando humano) pra ninguém esquecer que a cliente está esperando resposta.
  // Exceção: "Montando pedido" e "Orçando" (aguardando-setor) são trabalho em andamento — o card
  // NÃO sai dessas colunas só porque a cliente escreveu (ele continua lá, mas piscando c/ msg nova).
  // Cliente mandou mensagem NOVA. Card estacionado à mão continua onde está SÓ nas colunas de trabalho
  // em andamento (montando pedido / orçando / em atendimento). "Efetuou pedido" NÃO segura mais: uma
  // mensagem nova aqui = o cliente precisa de resposta → o card volta pro fluxo (Aguardando atendimento
  // humano, piscando). Assim só sai de "Efetuou pedido" quando chega mensagem DE VERDADE (não por horário).
  await env.DB.prepare("UPDATE atend_conversas SET ultima_in_em = datetime('now'), coluna_manual = CASE WHEN coluna_manual IN ('montando-pedido','aguardando-setor','em-atendimento') THEN coluna_manual ELSE NULL END WHERE id = ?").bind(conv.id).run();

  // Card estava estacionado em "Pendente" e o CLIENTE CHAMOU → vai direto pra "Aguardando
  // atendimento humano" (piscando), sem responsável fixo. (Essa é a única função da coluna Pendente.)
  if (conv.coluna_manual === "pendente") {
    await env.DB.prepare("UPDATE atend_conversas SET estado='atendimento-humano', responsavel=NULL WHERE id=?").bind(conv.id).run();
    conv.estado = "atendimento-humano"; conv.responsavel = null;
  }

  // Conversa JÁ FINALIZADA e o cliente voltou a falar → REABRE e joga pra fila humana
  // ("Aguardando atendimento humano", piscando), sem responsável fixo, pra alguém retomar.
  if (conv.encerrado_em) {
    await env.DB.prepare("UPDATE atend_conversas SET encerrado_em=NULL, estado='atendimento-humano', responsavel=NULL, coluna_manual=NULL, atualizado_em=datetime('now') WHERE id=?").bind(conv.id).run();
    conv.encerrado_em = null; conv.estado = "atendimento-humano"; conv.responsavel = null;
  }

  // Detecta interesse comercial + modelos citados (vale inclusive no atendimento humano).
  const cfgAt = await lerConfig(env);
  // SILENCIAR (🔕) é TEMPORÁRIO pra card de CLIENTE: mensagem NOVA de GENTE de verdade REATIVA o piscar
  // (tira do silêncio), pra ninguém perder a mensagem. NÃO reativa por:
  //  • GRUPO (é barulhento de propósito — silenciar grupo é pra parar de piscar a cada mensagem);
  //  • AUTORRESPOSTA de robô da loja do cliente ("recebemos sua mensagem", "fora do horário"…) —
  //    senão o card piscava "sem a pessoa ter chamado", que foi o que o André viu.
  {
    const ehAutoResp = !arquivoUrl && RESPOSTA_AUTOMATICA_RE.test(texto || "");
    if (String(conv.estado) !== "grupo" && String(conv.origem) !== "grupo" && !ehAutoResp) {
      try {
        const sil = (() => { try { const a = JSON.parse(cfgAt.atend_silenciados || "[]"); return Array.isArray(a) ? a.map(String) : []; } catch { return [] as string[]; } })();
        if (sil.includes(conv.id)) await salvarConfigJson(env, "atend_silenciados", sil.filter((x) => x !== conv.id));
      } catch { /* não bloqueia o atendimento */ }
    }
  }
  await detectarInteresse(env, conv.id, texto, cfgAt.interesse_modelos || "");
  // OPT-OUT: cliente respondeu "SAIR" (ou PARAR/DESCADASTRAR/"não quero mais receber"...) → registra
  // o descadastro (não recebe mais DIVULGAÇÃO automática: campanha/remarket/prospecção) e confirma.
  // NÃO derruba o atendimento humano: se ele voltar a escrever de verdade, é atendido normalmente.
  if (ehPedidoOptout(texto)) {
    try { await addOptout(env, tel); } catch { /* não bloqueia */ }
    try { await enviarBot(env, conv.id, tel, { tipo: "texto", texto: "Pronto! ✅ Você não vai mais receber nossas mensagens de divulgação. Se um dia quiser voltar a receber novidades, é só escrever aqui. 💚" }, "bot"); } catch { /* ok */ }
    await env.DB.prepare("UPDATE atend_conversas SET ultima_out_em=datetime('now'), atualizado_em=datetime('now') WHERE id=?").bind(conv.id).run();
    return { conversa_id: conv.id, estado: conv.estado, coluna: colunaDe(conv.estado), respostas: [], notificarHumano: false };
  }
  // AUTO-CNPJ: se a mensagem trouxe um CNPJ válido (14 dígitos) e ainda não temos, salva e já puxa
  // Loja/Cidade/UF (da base própria ou da Receita/BrasilAPI) — preenche os "Dados coletados" sozinho.
  try {
    const cnpjMsg = (texto.match(/\d[\d.\-/ ]{11,}\d/g) || []).map((x) => x.replace(/\D/g, "")).find((x) => x.length === 14);
    if (cnpjMsg && digitos(conv.cnpj).length !== 14) {
      const info = await deps(env, { url: cfgAt.catalogo_url, senha: cfgAt.catalogo_senha, msg: cfgAt.catalogo_msg }, vitrineDe(cfgAt.vitrine_url)).consultarCnpj(cnpjMsg);
      await env.DB.prepare(
        "UPDATE atend_conversas SET cnpj=?, nome=COALESCE(NULLIF(nome,''), ?), cidade=COALESCE(NULLIF(cidade,''), ?), uf=COALESCE(NULLIF(uf,''), ?), atualizado_em=datetime('now') WHERE id=?"
      ).bind(cnpjMsg, info?.nome ?? null, info?.cidade ?? null, info?.uf ?? null, conv.id).run();
      conv.cnpj = cnpjMsg;
      if (info?.nome && !String(conv.nome ?? "").trim()) conv.nome = info.nome;
      if (info?.cidade && !String(conv.cidade ?? "").trim()) conv.cidade = info.cidade;
      if (info?.uf && !String(conv.uf ?? "").trim()) conv.uf = info.uf;
    }
  } catch { /* não bloqueia o atendimento */ }
  // Cliente CHAMOU antes do "Chamar IA" agendado → cancela o agendamento (o robô não precisa
  // mais dar o "oi", ele já veio). O card sai da coluna de follow-up e volta pro fluxo normal:
  // como há mensagem nova sem resposta, cai em "Aguardando atendimento humano" e fica piscando.
  try {
    await env.DB.prepare("DELETE FROM atend_agendamentos WHERE conversa_id=?").bind(conv.id).run();
  } catch { /* ok */ }
  // REMARKET: cliente respondeu → cancela o remarket agendado (ele já engajou; o card sai da coluna
  // "Remarket" pra "Aguardando humano" via a limpeza do coluna_manual acima).
  try {
    const rm = lerRemarket(cfgAt);
    if (rm.some((r) => r && r.conversaId === conv.id)) await salvarConfigJson(env, "atend_remarket", rm.filter((r) => r && r.conversaId !== conv.id));
  } catch { /* ok */ }

  // EQUIPE: números do time NÃO recebem atendimento automático — a Big fica quieta pra vocês
  // conversarem/testarem sem o robô responder. (Cadastrados na aba "Equipe".)
  const equipe = (cfgAt.equipe_numeros || "").split(/[,;\s]+/).map((x) => digitos(x)).filter((x) => x.length >= 8);
  if (equipe.some((e) => tel.slice(-8) === e.slice(-8))) {
    return { conversa_id: conv.id, estado: conv.estado, coluna: colunaDe(conv.estado), respostas: [], notificarHumano: false };
  }
  // RECESSO: aviso automático de fim de ano (só conversa de pessoa; não responde grupo nem robô de loja).
  if (!soRegistrar && String(conv.estado) !== "grupo" && String(conv.origem) !== "grupo" && !(!arquivoUrl && RESPOSTA_AUTOMATICA_RE.test(texto || "")) && tel.length >= 8 && tel.length <= 13) await avisoRecesso(env, conv.id, tel);
  // MODO MANUAL (robô pausado): com a IA desligada, a Big NÃO responde ninguém — só registra
  // a mensagem e deixa pra um humano atender. Ideal pra fase de prospecção (acumular conversas
  // sem o robô falar sozinho). Liga a IA de novo quando quiser que ela atenda.
  if (soRegistrar || cfgAt.atendimento_ia !== "1") {
    if (conv.estado === "novo") await env.DB.prepare("UPDATE atend_conversas SET estado='ia-triagem', atualizado_em=datetime('now') WHERE id=?").bind(conv.id).run();
    return { conversa_id: conv.id, estado: conv.estado === "novo" ? "ia-triagem" : conv.estado, coluna: "aguardando-setor", respostas: [], notificarHumano: true };
  }

  // Cliente respondeu durante o follow-up → cancela a cadência e sinaliza a retomada.
  if ((conv.followup_etapa ?? 0) > 0 && ["catalogo-enviado", "follow-up-24h", "sem-retorno"].includes(conv.estado)) {
    await env.DB.prepare("UPDATE atend_conversas SET followup_etapa=0 WHERE id=?").bind(conv.id).run();
    await addMsg(env, conv.id, "out", "sistema", "sistema", "🔔 Cliente respondeu ao follow-up — retomar atendimento.");
  }

  // Estado antes desta mensagem (pra saber se a conversa ACABOU de virar "humano").
  const estadoAntes = conv.estado;
  // Fora do horário de atendimento → quando passar pra humano, avisa o cliente sobre o horário.
  const aviso = (await foraDoHorarioAtend(env, cfgAt)) ? avisoHorarioTxt(cfgAt) : "";

  // Atendente humano assumiu (ou já é reclamação), OU já existe um responsável (ex.: Pedro
  // já estava atendendo) → o robô NÃO responde de jeito nenhum, só registra e avisa o humano.
  // Isso impede a IA de se meter numa conversa que já está com alguém do time.
  // Também vale pros cards ESTACIONADOS em "Montando pedido" ou "Orçando" (aguardando-setor): quem
  // caiu numa dessas 3 colunas (Em atendimento / Montando pedido / Orçando) é trabalho de HUMANO —
  // a IA fica quieta, só registra a mensagem e o card pisca pra alguém do time responder.
  // Se o card foi ESTACIONADO À MÃO em QUALQUER coluna (não só as 3 antigas), quem manda é o humano —
  // a IA fica quieta e o card pisca pra alguém responder. Exceção: "campanha" (tem tratamento próprio
  // logo abaixo pra autorresposta de loja). coluna_manual aqui ainda é o valor de ANTES da limpeza.
  const cm = String(conv.coluna_manual ?? "").trim();
  // "cliente-final" NÃO conta como coluna humana: a Big (IA) atende os do Cliente final (varejo)
  // quando mandam mensagem — MENOS quem já está com um vendedor (responsável) ou em atendimento
  // humano, que continuam barrados pela regra logo abaixo. (Decisão da Andrea.)
  const emColunaHumana = (!!cm && cm !== "campanha" && cm !== "cliente-final") || conv.estado === "aguardando-setor";
  // Cliente voltou a falar num card que estava na fila humana (catálogo enviado / sem retorno /
  // não qualificado / follow-up 24h) → NÃO deixa a IA reengajar sozinha; avisa o humano.
  const reengatarHumano = REENGATA_HUMANO.has(conv.estado);
  if (conv.estado === "atendimento-humano" || conv.estado === "reclamacao" || String(conv.responsavel ?? "").trim() || emColunaHumana || reengatarHumano) {
    return { conversa_id: conv.id, estado: conv.estado, coluna: colunaDe(conv.estado), respostas: [], notificarHumano: true };
  }
  // RESPOSTA a uma CAMPANHA / prospecção em massa. NÃO deixa a IA "conversar" (ela se confunde com
  // autorresposta de loja e responde como se fosse cliente). Duas situações:
  //  • O texto parece uma RESPOSTA AUTOMÁTICA (robô da loja) → mantém o card na coluna "Campanhas",
  //    SEM piscar (não é gente falando, não precisa de atenção).
  //  • Mensagem de GENTE de verdade → manda pro HUMANO (card piscando em "Aguardando humano").
  if (conv.origem === "campanha" || conv.origem === "reativacao") {
    const ehAuto = !arquivoUrl && RESPOSTA_AUTOMATICA_RE.test(texto || "");
    if (ehAuto) {
      // Fica na coluna "Campanhas" (colunaAtendimento devolve "campanha" p/ origem campanha/reativação
      // que ainda não virou atendimento humano). Não avisa humano, não pisca.
      return { conversa_id: conv.id, estado: conv.estado, coluna: "campanha", respostas: [], notificarHumano: false };
    }
    await env.DB.prepare("UPDATE atend_conversas SET estado='atendimento-humano', atualizado_em=datetime('now') WHERE id=?").bind(conv.id).run();
    return { conversa_id: conv.id, estado: "atendimento-humano", coluna: colunaDe("atendimento-humano"), respostas: [], notificarHumano: true };
  }

  // TRIAGEM automática: se o contato responde com uma MENSAGEM AUTOMÁTICA (robô de outra loja:
  // "recebemos sua mensagem", "fora do horário"…), NÃO deixa a IA conversar com robô nem manda pro
  // humano — o card FICA na Triagem, quietinho. Só mensagem de GENTE de verdade segue o fluxo (a IA
  // qualifica e, quando for o caso, manda pra "Aguardando atendimento humano").
  const emTriagem = ["novo", "ia-triagem", "triagem-vendas", "triagem-nome", "aguardando-cnpj", "aguardando-cidade-parceiro"].includes(String(conv.estado));
  if (emTriagem && !arquivoUrl && RESPOSTA_AUTOMATICA_RE.test(texto || "")) {
    return { conversa_id: conv.id, estado: conv.estado, coluna: "ia-atende", respostas: [], notificarHumano: false };
  }

  // Cliente CONHECIDO (já é cliente ou lojista confirmado) mandou FOTO/ÁUDIO (lista de
  // produtos, pedido, comprovante, print) → é assunto de gente: passa DIRETO pro humano.
  // Se a pessoa AINDA não foi qualificada (não sabemos se é lojista ou consumidor final),
  // NÃO joga pro humano: deixa a IA qualificar — consumidor final vai pro "onde comprar",
  // lojista vira pedido com o vendedor. (Ex.: consumidor mandando foto de 1 almofada e
  // pedindo preço não deve ocupar um atendente; a IA indica a loja parceira.)
  if (arquivoUrl && (conv.cliente_id || conv.lojista === 1)) {
    const primeiro = String(conv.nome ?? conv.contato_nome ?? "").trim().split(/\s+/)[0] || "";
    const hBR = (new Date().getUTCHours() + 21) % 24;
    const ola = hBR < 12 ? "Bom dia" : hBR < 18 ? "Boa tarde" : "Boa noite";
    const saud = (conv.estado === "novo"
      ? `${ola}${primeiro ? ", " + primeiro : ""}! 🤗 Aqui é da *Big Tricot* 💛 Recebi sua mensagem, já vou chamar alguém do nosso time pra te atender! 😊`
      : "Recebi aqui! 👀 Já vou chamar alguém do nosso time pra te atender direitinho, tá? 😊") + aviso;
    await env.DB.prepare("UPDATE atend_conversas SET estado='atendimento-humano', atualizado_em=datetime('now') WHERE id=?").bind(conv.id).run();
    await garantirCardDaConversa(env, conv.id, "Cliente enviou foto/áudio → humano", "atendimento");
    await avisarHumanoPush(env, conv).catch(() => {});
    await enviarBot(env, conv.id, tel, { tipo: "texto", texto: saud });
    await env.DB.prepare("UPDATE atend_conversas SET ultima_out_em=datetime('now') WHERE id=?").bind(conv.id).run();
    return { conversa_id: conv.id, estado: "atendimento-humano", coluna: "atendimento-humano", respostas: [{ tipo: "texto", texto: saud }], notificarHumano: true };
  }

  // Reclamação/problema → coluna própria "Reclamação": a Big dá um retorno acolhedor, avisa o time
  // e deixa o caso separado e visível pra resolver com prioridade.
  // Guarda contra falso positivo ("sem problema", "tudo certo").
  if (RECLAMACAO_RE.test(texto) && !/sem problema|nenhum problema|tranquil|tudo certo|tudo (ó|o)k|sem reclama/i.test(texto)) {
    await env.DB.prepare("UPDATE atend_conversas SET estado='reclamacao', atualizado_em=datetime('now') WHERE id=?").bind(conv.id).run();
    await avisarHumanoPush(env, conv).catch(() => {});
    const ack = "Poxa, sinto muito por isso! 😟 Já vou passar pro nosso time resolver o quanto antes. Obrigada por avisar, viu? 💛" + aviso;
    await enviarBot(env, conv.id, tel, { tipo: "texto", texto: ack });
    await env.DB.prepare("UPDATE atend_conversas SET ultima_out_em=datetime('now') WHERE id=?").bind(conv.id).run();
    return { conversa_id: conv.id, estado: "reclamacao", coluna: "reclamacao", respostas: [{ tipo: "texto", texto: ack }], notificarHumano: true };
  }

  // 🛒 PEDIDO DO CATÁLOGO ANTIGO (link catalogo.bigtricot.com.br): não está no sistema novo. Passa
  // DIRETO pro humano pra equipe conferir/lançar — sem ficar pedindo CNPJ (que nunca acha). (Decisão André.)
  if (CATALOGO_ANTIGO_RE.test(texto)) {
    await env.DB.prepare("UPDATE atend_conversas SET estado='atendimento-humano', atualizado_em=datetime('now') WHERE id=?").bind(conv.id).run();
    await garantirCardDaConversa(env, conv.id, "Pedido do catálogo antigo → humano", "atendimento");
    await avisarHumanoPush(env, conv).catch(() => {});
    const ack = "Recebi o seu pedido! 💛 Já vou chamar nossa equipe pra conferir e finalizar com você, tá? 😊" + aviso;
    await enviarBot(env, conv.id, tel, { tipo: "texto", texto: ack });
    await env.DB.prepare("UPDATE atend_conversas SET ultima_out_em=datetime('now') WHERE id=?").bind(conv.id).run();
    return { conversa_id: conv.id, estado: "atendimento-humano", coluna: "atendimento-humano", respostas: [{ tipo: "texto", texto: ack }], notificarHumano: true };
  }

  // 🔐 SENHA / LOGIN / ACESSO: segurança. A Big (IA) NUNCA mexe com senha/login — nem informa, nem cria,
  // nem reseta (isso é da equipe, feito à mão). Se o cliente fala de senha/login/acesso/esqueci, passa
  // DIRETO pro humano — a IA nem chega a responder (evita a IA INVENTAR login+senha pro cliente).
  if (SENHA_LOGIN_RE.test(texto) && !arquivoUrl) {
    await env.DB.prepare("UPDATE atend_conversas SET estado='atendimento-humano', atualizado_em=datetime('now') WHERE id=?").bind(conv.id).run();
    await garantirCardDaConversa(env, conv.id, "Cliente falou de senha/login/acesso → humano", "atendimento");
    await avisarHumanoPush(env, conv).catch(() => {});
    const ack = "Claro! 💛 Pra sua *segurança*, quem cuida de acesso e senha é a nossa equipe — já vou chamar alguém pra te ajudar com isso, tá? 😊" + aviso;
    await enviarBot(env, conv.id, tel, { tipo: "texto", texto: ack });
    await env.DB.prepare("UPDATE atend_conversas SET ultima_out_em=datetime('now') WHERE id=?").bind(conv.id).run();
    return { conversa_id: conv.id, estado: "atendimento-humano", coluna: "atendimento-humano", respostas: [{ tipo: "texto", texto: ack }], notificarHumano: true };
  }

  // ── MENU DE SETORES: o contato novo (estado 'menu') escolheu uma opção (número ou palavra). ──
  if (conv.estado === "menu") {
    const op = escolhaMenu(texto);
    const ufMenu = ufDe(conv.uf);
    // Encaminha pro humano (com o setor certo) e avisa o time — usado pelas opções 2, 3 e 4.
    const paraHumano = async (setor: string, msg: string, motivo: string) => {
      await env.DB.prepare("UPDATE atend_conversas SET estado='atendimento-humano', setor=COALESCE(NULLIF(?,''), setor), atualizado_em=datetime('now') WHERE id=?").bind(setor, conv.id).run();
      await garantirCardDaConversa(env, conv.id, motivo, "atendimento");
      await avisarHumanoPush(env, conv).catch(() => {});
      await enviarBot(env, conv.id, tel, { tipo: "texto", texto: msg + aviso });
      await env.DB.prepare("UPDATE atend_conversas SET ultima_out_em=datetime('now') WHERE id=?").bind(conv.id).run();
      return { conversa_id: conv.id, estado: "atendimento-humano", coluna: "atendimento-humano", respostas: [{ tipo: "texto", texto: msg + aviso }], notificarHumano: true };
    };
    // Consumidor final → INDICA loja parceira da região (a Big não vende varejo). Se não
    // souber o estado, pergunta e aguarda; senão, manda o link da vitrine filtrado.
    const indicaParceiro = async (motivo: string) => {
      await env.DB.prepare("UPDATE atend_conversas SET tipo='consumidor' WHERE id=?").bind(conv.id).run();
      await garantirCardDaConversa(env, conv.id, motivo, "atendimento");
      const ufc = ufDe(conv.uf) || "";
      if (!ufc && !conv.cidade) {
        const msg = "Me diz de qual *estado* você é? Aí já te mando as lojas parceiras da Big Tricot da sua região. 😊";
        await env.DB.prepare("UPDATE atend_conversas SET estado='aguardando-cidade-parceiro', atualizado_em=datetime('now') WHERE id=?").bind(conv.id).run();
        await enviarBot(env, conv.id, tel, { tipo: "texto", texto: msg });
        await env.DB.prepare("UPDATE atend_conversas SET ultima_out_em=datetime('now') WHERE id=?").bind(conv.id).run();
        return { conversa_id: conv.id, estado: "aguardando-cidade-parceiro", coluna: "cliente-final", respostas: [{ tipo: "texto", texto: msg }], notificarHumano: false };
      }
      const baseV = (vitrineDe(cfgAt.vitrine_url)).replace(/\/+$/, "");
      const q = new URLSearchParams(); if (ufc) q.set("uf", ufc); else q.set("cidade", String(conv.cidade));
      const msg = `Prontinho! 💛 Abre esse link, escolha a *cidade mais perto de você* e veja os contatos das lojas parceiras 👇\n${baseV}?${q.toString()}`;
      await env.DB.prepare("UPDATE atend_conversas SET estado='indicado-parceiro', atualizado_em=datetime('now') WHERE id=?").bind(conv.id).run();
      await enviarBot(env, conv.id, tel, { tipo: "texto", texto: msg });
      await env.DB.prepare("UPDATE atend_conversas SET ultima_out_em=datetime('now') WHERE id=?").bind(conv.id).run();
      return { conversa_id: conv.id, estado: "indicado-parceiro", coluna: "cliente-final", respostas: [{ tipo: "texto", texto: msg }], notificarHumano: false };
    };
    // Opção 1 (comprar/lojista) → JÁ vai pra fila humana (o card aparece pro time), pedindo o CNPJ
    // pra adiantar — e o CNPJ, quando o cliente mandar, preenche o card sozinho (auto-CNPJ).
    if (op === 1) { await env.DB.prepare("UPDATE atend_conversas SET tipo='lojista' WHERE id=?").bind(conv.id).run();
      return await paraHumano("vendas", "Que ótimo! 💛 Já vou te passar pra um dos nossos vendedores pra te atender no *atacado*. Pra adiantar, me manda o *CNPJ* da sua loja (só os números)? 😊", "Menu: comprar (lojista)"); }
    if (op === 2) return await paraHumano("vendas", "Que bom te ver! 💛 Já vou te passar pra um dos nossos vendedores pra continuar seu atendimento, tá? 😊", "Menu: já é cliente");
    if (op === 3) return await paraHumano("pcp", "Perfeito! 💛 Já vou te passar pro time que acompanha os pedidos pra verificar o status pra você, tá? 😊", "Menu: status do pedido");
    if (op === 4) return await paraHumano("fiscal", "Certo! 💛 Já te passo pro nosso *financeiro* pra resolver isso pra você, tá? 😊", "Menu: financeiro");
    if (op === 5) { // Consumidor final → indica loja parceira da região (a Big não vende varejo).
      return await indicaParceiro("Menu: uso pessoal (consumidor final)");
    }
    if (op === 6) { // Cadastro/novidades → manda o link do cadastro e avisa o time.
      const link = `${origin || ""}/api/atendimento/cadastro/${conv.id}`;
      const msg = `Que ótimo! 💛 Pra te deixar por dentro de todos os *lançamentos e promoções*, é só preencher esse cadastrinho rápido (1 minutinho) 👇\n${link}\n\nAssim que preencher, um dos nossos vendedores te chama! 😊`;
      await env.DB.prepare("UPDATE atend_conversas SET estado='atendimento-humano', atualizado_em=datetime('now') WHERE id=?").bind(conv.id).run();
      await garantirCardDaConversa(env, conv.id, "Menu: cadastro/novidades", "atendimento");
      await avisarHumanoPush(env, conv).catch(() => {});
      await enviarBot(env, conv.id, tel, { tipo: "texto", texto: msg });
      await env.DB.prepare("UPDATE atend_conversas SET ultima_out_em=datetime('now') WHERE id=?").bind(conv.id).run();
      return { conversa_id: conv.id, estado: "atendimento-humano", coluna: "atendimento-humano", respostas: [{ tipo: "texto", texto: msg }], notificarHumano: true };
    }
    // Resposta que não bateu com número nem palavra-chave: se sinaliza uso pessoal/sem CNPJ →
    // indica loja parceira; senão → Aguardando atendimento humano.
    if (CONSUMIDOR_FINAL_RE.test(texto) || SEM_CNPJ_RE.test(texto)) {
      return await indicaParceiro("Menu: consumidor final → loja parceira");
    }
    return await paraHumano("", "Perfeito! 💛 Já vou te passar pra um dos nossos vendedores pra continuar seu atendimento, tá? 😊", "Menu: resposta livre → humano");
  }

  // CLIENTE FINAL (varejo): quando alguém da coluna "🏠 Cliente final" manda mensagem e ninguém
  // do time está atendendo (sem responsável, não é atendimento-humano/reclamação), a Big (IA)
  // ASSUME — trata como triagem de varejo. Cobre também os cards que a Andrea moveu À MÃO pra lá
  // (tipo consumidor / lojista=0 / coluna_manual "cliente-final"). Só empurra pra ia-triagem os
  // estados que a IA ainda não pega sozinha (os de reengajamento já caem no dispatch abaixo).
  const ehClienteFinal = String(conv.tipo || "") === "consumidor" || conv.lojista === 0
    || cm === "cliente-final" || conv.estado === "indicado-parceiro" || conv.estado === "aguardando-cidade-parceiro";
  // (estado "atendimento-humano"/"reclamacao" já retornaram lá em cima — aqui nem chegam.)
  if (ehClienteFinal && cfgAt.atendimento_ia === "1"
      && !String(conv.responsavel ?? "").trim()
      && conv.origem !== "campanha" && conv.origem !== "reativacao"
      && conv.estado !== "novo" && conv.estado !== "ia-triagem" && !IA_REENGATA.has(conv.estado)) {
    conv.estado = "ia-triagem";
    await env.DB.prepare("UPDATE atend_conversas SET estado='ia-triagem', atualizado_em=datetime('now') WHERE id=?").bind(conv.id).run();
  }
  // IA de triagem (se ligada). A Big responde TODO MUNDO de forma natural — inclusive
  // representantes (nada de menu numerado "digite 1/2/3"). Reengaja também quem já tinha
  // terminado a conversa e voltou a falar. NÃO reengaja estados de coleta determinística
  // (nome/CNPJ/cidade) nem "atendimento-humano" (já tratado acima).
  if (cfgAt.atendimento_ia === "1"
      && (conv.estado === "novo" || conv.estado === "ia-triagem" || IA_REENGATA.has(conv.estado))) {
    // PRIMEIRO CONTATO: saudação fixa (sem gastar chamada de IA). Se o número já está
    // na base de clientes, identifica e saúda pelo nome; senão manda a saudação padrão.
    if (conv.estado === "novo") {
      // BLINDAGEM anti-menu-repetido: se ESTE número JÁ recebeu resposta antes (mesma conversa ou
      // uma duplicada criada por engano), NÃO é primeiro contato de verdade → NÃO repete a
      // saudação/menu; passa direto pro humano. (Corrige o robô mandar o menu 2×.)
      const nuc8 = tel.slice(-8);
      const jaRespondido = nuc8.length >= 8 ? await env.DB.prepare(
        "SELECT 1 FROM atend_conversas WHERE ultima_out_em IS NOT NULL AND (telefone=? OR telefone LIKE '%' || ?) LIMIT 1"
      ).bind(tel, nuc8).first().catch(() => null) : null;
      if (jaRespondido) {
        await env.DB.prepare("UPDATE atend_conversas SET estado='atendimento-humano', atualizado_em=datetime('now') WHERE id=?").bind(conv.id).run();
        await garantirCardDaConversa(env, conv.id, "Contato voltou a falar", "atendimento");
        await avisarHumanoPush(env, conv).catch(() => {});
        return { conversa_id: conv.id, estado: "atendimento-humano", coluna: colunaDe("atendimento-humano"), respostas: [], notificarHumano: true };
      }
      const primeiro = String(conv.nome ?? conv.contato_nome ?? "").trim().split(/\s+/)[0] || "";
      const hBR = (new Date().getUTCHours() + 21) % 24;                    // Brasil (UTC-3)
      const ola = hBR < 12 ? "Bom dia" : hBR < 18 ? "Boa tarde" : "Boa noite";
      // Conversa que JÁ vinha em andamento (cliente da base OU a 1ª mensagem já fala de
      // pedido/relação — ex.: "tirar um novo pedido", "meu boleto"). Nesse caso a Big só
      // cumprimenta e passa DIRETO pro humano, sem o fluxo de "você é novo cliente?".
      const ehContinuacao = /(meu|nosso|[uú]ltimo|novo|pr[oó]ximo)\s+pedido|tirar\s+(um\s+|o\s+|mais\s+um\s+)?pedido|j[aá]\s+(comprei|compramos|fiz|fizemos)|sempre\s+compr|comprei\s+(com|de)\s+voc|nota\s+fiscal|boleto|fatura|reposi[çc]|mercadoria|meu\s+pagamento|confirma.*valor|valores?\s+(est|certo)|tira\s+o\s+|c[oó]d\.?\s*produto|qtd|desconto/i.test(texto);
      // Foto/áudio sozinho NÃO joga mais pro humano quando a pessoa é desconhecida: pode ser
      // consumidor final (a IA qualifica e indica loja parceira). Só vai direto pro humano
      // se já é cliente conhecido ou a mensagem indica um assunto em andamento (pedido etc.).
      if (conv.cliente_id || ehContinuacao) {
        const saud = (conv.cliente_id
          ? `${ola}${primeiro ? ", " + primeiro : ""}! 🤗 Que bom te ver de novo na *Big Tricot* 💛\nJá vou chamar alguém do nosso time pra te atender, tá? 😊`
          : `${ola}! 🤗 Aqui é da *Big Tricot* 💛\nJá vou chamar alguém do nosso time pra continuar seu atendimento, tá? 😊`) + aviso;
        await env.DB.prepare("UPDATE atend_conversas SET estado='atendimento-humano', atualizado_em=datetime('now') WHERE id=?").bind(conv.id).run();
        await garantirCardDaConversa(env, conv.id, conv.cliente_id ? "Cliente conhecido voltou a falar" : "Conversa em andamento → humano", "atendimento");
        await avisarHumanoPush(env, conv).catch(() => {});
        await enviarBot(env, conv.id, tel, { tipo: "texto", texto: saud });
        await env.DB.prepare("UPDATE atend_conversas SET ultima_out_em = datetime('now') WHERE id = ?").bind(conv.id).run();
        return { conversa_id: conv.id, estado: "atendimento-humano", coluna: "atendimento-humano", respostas: [{ tipo: "texto", texto: saud }], notificarHumano: true };
      }
      // Contato novo → a Big (IA) ATENDE de forma humana já na primeira mensagem (triagem natural,
      // sem menu de números). NÃO retorna aqui: passa o estado pra 'ia-triagem' e cai no fluxo da IA
      // logo abaixo, que responde a própria mensagem do cliente. (Antes mandava um menu numerado e a
      // IA nunca entrava — era o "a IA só faz o primeiro atendimento".)
      conv.estado = "ia-triagem";
      await env.DB.prepare("UPDATE atend_conversas SET estado='ia-triagem', atualizado_em=datetime('now') WHERE id=?").bind(conv.id).run();
      await garantirCardDaConversa(env, conv.id, "Novo contato no WhatsApp", "atendimento");
    }
    // Conversa em andamento: a IA responde. Cliente já cadastrado entra com contexto extra.
    let sistema = sistemaIa(cfgAt.ia_prompt) + await lerConhecimento(env);
    if (conv.cliente_id) {
      sistema += `\n\nCONTEXTO IMPORTANTE: este contato JÁ É CLIENTE cadastrado da Big Tricot (loja: ${conv.nome || "?"}${conv.cidade ? ", de " + conv.cidade + (conv.uf ? "/" + conv.uf : "") : ""}). Trate como cliente conhecido: NÃO peça CNPJ nem o nome da loja de novo. Se for pedido, catálogo ou qualquer assunto comercial, use acao "humano" pra chamar o vendedor (você NÃO manda catálogo nem preço).`;
    } else if (conv.lojista === 1 || conv.cnpj) {
      sistema += `\n\nCONTEXTO: este lojista JÁ FOI QUALIFICADO (CNPJ confirmado${conv.nome ? ", loja: " + conv.nome : ""}). NÃO peça CNPJ de novo. Para qualquer assunto comercial (comprar, catálogo, preço), use acao "humano" pra chamar o vendedor.`;
    }
    const ia = await iaTriagem(env, conv, sistema, vitrineDe(cfgAt.vitrine_url));
    // 🔒 A IA FAZ SÓ A TRIAGEM — NUNCA manda o catálogo (ele tem preço de atacado; quem manda é o
    // VENDEDOR humano). Regra:
    //   • Consumidor final (uso pessoal)      → indica a loja parceira da região (link).
    //   • Quem quer comprar/revender (lojista) → confirma o CNPJ e PASSA PRO VENDEDOR (humano).
    ia.catalogo = false; // trava dura: a IA nunca envia o catálogo de ATACADO (o de varejo é outro fluxo)
    const lojistaConfirmado = !!conv.cliente_id || conv.lojista === 1 || digitos(conv.cnpj).length === 14;
    if (!lojistaConfirmado) {
      const consumidorSinal = CONSUMIDOR_FINAL_RE.test(texto) || conv.tipo === "consumidor";
      const jaCliente = JA_CLIENTE_RE.test(texto);
      // Sinal claro de LOJISTA/atacado (revenda). Só "quero comprar/preço" NÃO é lojista — pode ser
      // consumidor, e aí quem cuida é a IA (conversa + indica a loja parceira). Só forçamos o CNPJ com sinal de revenda.
      const sinalLojista = ia.novoEstado === "triagem-nome" || /revend|atacad|lojist|\bcnpj\b|(pra|para)( a| minha)? loja|nota fiscal/i.test(texto);
      if (jaCliente && conv.cliente_id && !consumidorSinal) {
        // Cliente CONFIRMADO na base (o telefone bateu) → é cliente mesmo; passa pro vendedor dele.
        ia.tipo = "lojista"; ia.novoEstado = "atendimento-humano"; ia.notificarHumano = true;
        ia.saidas = [{ tipo: "texto", texto: "Que bom te ver de novo por aqui! 💛 Já vou te passar pra um dos nossos vendedores continuar seu atendimento, tá? 😊" }];
      } else if ((sinalLojista || (jaCliente && !consumidorSinal)) && !consumidorSinal) {
        // Diz que revende/é lojista/já é cliente, mas NÃO confirmamos → pede o CNPJ pra confirmar de
        // verdade (não confia só na palavra — muita gente marca a opção errada). Se não tiver CNPJ, o
        // fluxo trata como consumidor. tipo fica indefinido até o CNPJ confirmar.
        ia.tipo = null; ia.notificarHumano = false;
        ia.saidas = [{ tipo: "texto", texto: "Perfeito! 💛 Pra eu confirmar seu cadastro certinho, me passa o *CNPJ* da sua loja, por favor? 😊" }];
        ia.novoEstado = "aguardando-cnpj";
      }
      // else (consumidor OU ainda só conversando): NÃO sobrescreve — a IA cuida (converse de forma
      // humana e, quando fizer sentido, INDICA a loja parceira da região).
    }
    // 🔗 Prometeu o link, perguntaram onde comprar ou a IA só perguntou o estado → manda o link das lojas parceiras AGORA.
    if (!ia.consultarPedido && deveMandarVitrine({
      texto, respostaIa: ia.saidas.map((s) => s.texto).join(" "), novoEstado: ia.novoEstado, lojistaConfirmado,
      consumidor: conv.tipo === "consumidor" || ia.tipo === "consumidor" || conv.lojista === 0 || CONSUMIDOR_FINAL_RE.test(texto),
    })) {
      ia.saidas = [{ tipo: "texto", texto: mensagemVitrine(vitrineDe(cfgAt.vitrine_url).replace(/\/+$/, ""), ia.dados?.uf || ufDe(conv.uf), ia.dados?.cidade || conv.cidade) }];
      ia.novoEstado = "indicado-parceiro"; ia.tipo = "consumidor"; ia.notificarHumano = false;
    }
    // Se a IA (por hábito) tentou "enviar_catalogo" — inclusive pra lojista já confirmado — a gente
    // NÃO manda o catálogo; passa pro VENDEDOR (senão a resposta ficaria vazia).
    if (ia.novoEstado === "catalogo-enviado" && !ia.saidas.length) {
      ia.novoEstado = "atendimento-humano"; ia.notificarHumano = true;
      ia.saidas = [{ tipo: "texto", texto: "Já vou te passar pra um dos nossos vendedores pra te atender e te mandar o catálogo com os valores! 💛" }];
    }
    // Cliente quer o status do pedido → resolve o CNPJ (do cadastro, da IA, ou da própria
    // mensagem) e consulta a produção. Sem CNPJ, pede. Guarda o CNPJ na conversa pra próxima.
    if (ia.consultarPedido) {
      const cnpj = [ia.cnpjConsulta, digitos(conv.cnpj), digitos(texto)].find((x) => (x || "").length === 14) || "";
      if (cnpj) {
        if (!conv.cnpj) await env.DB.prepare("UPDATE atend_conversas SET cnpj=? WHERE id=?").bind(cnpj, conv.id).run();
        ia.saidas = await consultarStatusPedido(env, cnpj);
      } else {
        ia.saidas = [{ tipo: "texto", texto: "Pra localizar seu pedido, me passa o *CNPJ* da sua loja (só os números)? 😊" }];
      }
    }
    // Salva também o que a IA extraiu (CNPJ/Cidade/UF) nos campos VAZIOS — preenche o painel sozinho.
    await env.DB.prepare("UPDATE atend_conversas SET estado=?, tipo=COALESCE(?, tipo), setor=COALESCE(NULLIF(?,''), setor), cnpj=COALESCE(NULLIF(cnpj,''), ?), cidade=COALESCE(NULLIF(cidade,''), ?), uf=COALESCE(NULLIF(uf,''), ?), atualizado_em=datetime('now') WHERE id=?")
      .bind(ia.novoEstado, ia.tipo, ia.setor ?? "", ia.dados?.cnpj ?? null, ia.dados?.cidade ?? null, ia.dados?.uf ?? null, conv.id).run();
    // Se a IA achou um CNPJ válido, puxa Loja/Cidade/UF da Receita pra completar o painel.
    if (ia.dados?.cnpj && digitos(conv.cnpj).length !== 14) {
      try {
        const info = await deps(env, { url: cfgAt.catalogo_url, senha: cfgAt.catalogo_senha, msg: cfgAt.catalogo_msg }, vitrineDe(cfgAt.vitrine_url)).consultarCnpj(ia.dados.cnpj);
        if (info?.nome || info?.cidade || info?.uf) await env.DB.prepare("UPDATE atend_conversas SET nome=COALESCE(NULLIF(nome,''), ?), cidade=COALESCE(NULLIF(cidade,''), ?), uf=COALESCE(NULLIF(uf,''), ?) WHERE id=?").bind(info?.nome ?? null, info?.cidade ?? null, info?.uf ?? null, conv.id).run();
      } catch { /* ok */ }
    }
    if (ia.novoEstado === "atendimento-humano" && estadoAntes !== "atendimento-humano") await avisarHumanoPush(env, conv);
    // Fora do horário e a IA está passando pra humano → avisa o cliente sobre o horário.
    if (ia.novoEstado === "atendimento-humano" && aviso) {
      if (ia.saidas.length) ia.saidas[ia.saidas.length - 1].texto += aviso;
      else ia.saidas.push({ tipo: "texto", texto: aviso.trimStart() });
    }
    for (const s of ia.saidas) {
      await enviarBot(env, conv.id, tel, s);
    }
    if (ia.saidas.length) await env.DB.prepare("UPDATE atend_conversas SET ultima_out_em = datetime('now') WHERE id = ?").bind(conv.id).run();
    return { conversa_id: conv.id, estado: ia.novoEstado, coluna: colunaDe(ia.novoEstado), respostas: ia.saidas, notificarHumano: ia.notificarHumano };
  }

  // Passa o contexto de identificação pro robô (saudação personalizada de cliente conhecido).
  conv.clienteConhecido = !!conv.cliente_id;
  const r = await processar(conv as Conversa, texto, deps(env, { url: cfgAt.catalogo_url, senha: cfgAt.catalogo_senha, msg: cfgAt.catalogo_msg }, vitrineDe(cfgAt.vitrine_url)));

  // Representante responsável: 1º o que já veio (cliente/base), senão pela região da UF.
  let representanteFinal = conv.representante ?? null;
  if (!representanteFinal && (r.qualificado || r.conv.lojista === 1) && r.conv.uf) {
    representanteFinal = await representantePorRegiao(env, r.conv.uf);
  }
  // Classificação do tipo conforme o desfecho.
  let tipoFinal = conv.tipo ?? null;
  if (r.qualificado || r.conv.lojista === 1) tipoFinal = "lojista";
  else if (r.conv.estado === "aguardando-cidade-parceiro" || r.conv.estado === "indicado-parceiro") tipoFinal = "consumidor";

  // (Desativado a pedido) A autorização de representante foi desligada: as conversas
  // NÃO ficam mais "aguardando autorização". Mantém o valor que já existia e nunca cria
  // uma pendência nova (antes, um representante sugerido marcava autorizado=0).
  const autorizado = conv.autorizado ?? null;

  await env.DB.prepare(
    `UPDATE atend_conversas SET estado=?, nome=?, setor=?, cnpj=?, cidade=?, uf=?, lojista=?, tipo=?, representante=?, autorizado=?, atualizado_em=datetime('now') WHERE id=?`
  ).bind(r.conv.estado, r.conv.nome ?? null, r.conv.setor ?? null, r.conv.cnpj ?? null, r.conv.cidade ?? null, r.conv.uf ?? null, r.conv.lojista ?? null, tipoFinal, representanteFinal, autorizado, conv.id).run();

  if (r.conv.estado === "atendimento-humano" && estadoAntes !== "atendimento-humano") {
    await avisarHumanoPush(env, { id: conv.id, nome: r.conv.nome ?? conv.nome, contato_nome: conv.contato_nome, telefone: conv.telefone });
  }
  // Fora do horário e passou pra humano → avisa sobre o horário de atendimento.
  if (r.conv.estado === "atendimento-humano" && aviso) {
    if (r.saidas.length) r.saidas[r.saidas.length - 1].texto += aviso;
    else r.saidas.push({ tipo: "texto", texto: aviso.trimStart() });
  }

  for (const s of r.saidas) {
    await enviarBot(env, conv.id, tel, s);
  }
  if (r.saidas.length) await env.DB.prepare("UPDATE atend_conversas SET ultima_out_em = datetime('now') WHERE id = ?").bind(conv.id).run();

  // Qualificou (lojista + catálogo) → vira lead no Funil de Vendas, já com o representante.
  if (r.qualificado && !conv.card_id) {
    const cardId = uid();
    await env.DB.prepare(
      "INSERT INTO funil_cards (id, nome, whatsapp, etapa, responsavel) VALUES (?, ?, ?, 'primeiro-contato', ?)"
    ).bind(cardId, r.conv.nome || "Lead WhatsApp", tel, representanteFinal ?? conv.responsavel ?? null).run();
    await env.DB.prepare(
      "INSERT INTO funil_tarefas (id, card_id, titulo, vence_em) VALUES (?, ?, 'Assumir e montar pedido', date('now','+1 day'))"
    ).bind(uid(), cardId).run();
    await env.DB.prepare("UPDATE atend_conversas SET card_id=? WHERE id=?").bind(cardId, conv.id).run();
  }

  return { conversa_id: conv.id, estado: r.conv.estado, coluna: colunaDe(r.conv.estado), respostas: r.saidas, notificarHumano: r.notificarHumano };
}

// ── ENTRADA de mensagem (SIMULADOR) ──────────────────────────────────────────────
// Corpo: { telefone, texto }. Mesma lógica do webhook, para testar sem WhatsApp.
atendimento.post("/entrada", async (c) => {
  const b = await c.req.json<{ telefone?: string; texto?: string }>().catch(() => ({}) as Record<string, string>);
  const r = await receberMensagem(c.env, b.telefone, b.texto, "whatsapp", "", new URL(c.req.url).origin);
  if ("erro" in r) return c.json({ error: r.erro }, 400);
  return c.json(r);
});

// ── RESET de conversa (SIMULADOR) ────────────────────────────────────────────────
// Apaga a conversa daquele telefone (mensagens, interesses e o card do funil, se
// houver) para testar o robô do zero — o "oi" volta a abrir o atendimento.
atendimento.post("/reset", async (c) => {
  const b = await c.req.json<{ telefone?: string }>().catch(() => ({}) as Record<string, string>);
  const tel = digitos(b.telefone);
  if (!tel) return c.json({ error: "telefone é obrigatório" }, 400);
  const conv = await c.env.DB.prepare("SELECT id, card_id FROM atend_conversas WHERE telefone = ?")
    .bind(tel).first<{ id: string; card_id: string | null }>();
  if (conv) {
    if (conv.card_id) {
      await c.env.DB.prepare("DELETE FROM funil_tarefas WHERE card_id = ?").bind(conv.card_id).run();
      await c.env.DB.prepare("DELETE FROM funil_cards WHERE id = ?").bind(conv.card_id).run();
    }
    await c.env.DB.prepare("DELETE FROM atend_interesses WHERE conversa_id = ?").bind(conv.id).run();
    await c.env.DB.prepare("DELETE FROM atend_mensagens WHERE conversa_id = ?").bind(conv.id).run();
    await c.env.DB.prepare("DELETE FROM atend_conversas WHERE id = ?").bind(conv.id).run();
  }
  return c.json({ ok: true, removida: !!conv });
});

// ── WEBHOOK da Z-API (mensagem recebida) ─────────────────────────────────────────
// Configure no painel Z-API (Ao receber) a URL: <seu-dominio>/api/atendimento/webhook
// Ignora mensagens enviadas por nós (fromMe) e callbacks de status. Só texto por ora.
atendimento.post("/webhook", async (c) => {
  // Com 'zapi_webhook_segredo' configurado, só entra a chamada que traz ?s=<segredo> (colar na Z-API).
  const segredo = await c.env.DB.prepare("SELECT valor FROM config WHERE chave='zapi_webhook_segredo'").first<{ valor: string | null }>().catch(() => null);
  if (segredo?.valor && c.req.query("s") !== segredo.valor) return c.json({ error: "nao_autorizado" }, 401);
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
  // Callback de STATUS (entregue/lido) — atualiza os ✓✓ das mensagens que ENVIAMOS.
  // IMPORTANTE: mensagem RECEBIDA da Z-API também traz status:"RECEIVED" — por isso NÃO
  // pode capturar aqui pelo status; só o callback de status real (type MessageStatusCallback,
  // que manda "ids" em array). ReceivedCallback é sempre tratado como mensagem, mais abaixo.
  // Um callback de STATUS tem um "status" e IDs, mas NÃO tem corpo de mensagem (texto/mídia). É assim
  // que a gente separa dele uma mensagem RECEBIDA (que também traz status:"RECEIVED", mas com conteúdo).
  const temConteudo = b.text != null || b.image != null || b.audio != null || b.video != null || b.document != null || b.sticker != null || b.contact != null || b.location != null || b.buttonsResponseMessage != null || b.listResponseMessage != null;
  const ehStatus = b.type !== "ReceivedCallback" && (b.type === "MessageStatusCallback" || b.type === "DeliveryCallback" || b.type === "MessageStatusUpdate" || Array.isArray(b.ids) || (!temConteudo && b.status != null && (b.ids != null || b.messageId != null || b.id != null)));
  if (ehStatus) {
    const idsRaw = Array.isArray(b.ids) ? (b.ids as unknown[]) : (b.ids != null ? [b.ids] : (b.messageId != null ? [b.messageId] : (b.id != null ? [b.id] : [])));
    const ids = idsRaw.map(String).filter(Boolean);
    const st = String(b.status ?? "").toUpperCase();
    const novo = (st === "READ" || st === "PLAYED" || st === "LIDO") ? "read" : (st === "RECEIVED" || st === "DELIVERED" || st === "DELIVERY_ACK" || st === "RECEBIDO" || st === "ENTREGUE") ? "delivered" : (st === "SENT" || st === "SERVER_ACK" || st === "ENVIADO") ? "sent" : "";
    const rank = novo === "read" ? 3 : novo === "delivered" ? 2 : novo === "sent" ? 1 : 0;
    let casou = 0, existe = 0;
    if (novo && ids.length) {
      for (const mid of ids) {
        const ex = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM atend_mensagens WHERE zap_id=? OR zap_id2=?").bind(mid, mid).first<{ n: number }>().catch(() => null);
        existe += Number(ex?.n ?? 0);
        // Casa por zap_id (messageId) OU zap_id2 (zaapId): contatos @lid mandam o status pelo zaapId.
        const res = await c.env.DB.prepare(
          "UPDATE atend_mensagens SET status=? WHERE (zap_id=? OR zap_id2=?) AND (CASE status WHEN 'read' THEN 3 WHEN 'delivered' THEN 2 WHEN 'sent' THEN 1 ELSE 0 END) < ?"
        ).bind(novo, mid, mid, rank).run();
        casou += Number((res as { meta?: { changes?: number } })?.meta?.changes ?? 0);
      }
    }
    // FALLBACK @lid: se o id NÃO casou (existe=0) e o status veio de um contato @lid, casa pela
    // CONVERSA — atualiza as mensagens de saída RECENTES dela pro novo status. (O recibo de leitura do
    // WhatsApp é cumulativo, então marcar as recentes está correto.) Resolve os @lid tipo a Eliana.
    let casouLid = 0;
    const phoneRaw = String((b as { phone?: unknown }).phone ?? "");
    if (existe === 0 && novo && phoneRaw.endsWith("@lid")) {
      const cv = await c.env.DB.prepare("SELECT id FROM atend_conversas WHERE lid=? LIMIT 1").bind(phoneRaw).first<{ id: string }>().catch(() => null);
      if (cv) {
        const res = await c.env.DB.prepare(
          "UPDATE atend_mensagens SET status=? WHERE conversa_id=? AND direcao='out' AND (CASE status WHEN 'read' THEN 3 WHEN 'delivered' THEN 2 WHEN 'sent' THEN 1 ELSE 0 END) < ? AND criado_em >= datetime('now','-14 days')"
        ).bind(novo, cv.id, rank).run();
        casouLid = Number((res as { meta?: { changes?: number } })?.meta?.changes ?? 0);
      }
    }
    // DIAGNÓSTICO: guarda o último status + se casou (por id ou por @lid).
    try { await salvarConfigJson(c.env, "webhook_status_ultimo", { status_bruto: st, novo, ids, existe, casou, casouLid, raw: JSON.stringify(b).slice(0, 1500) }); } catch { /* ok */ }
    return c.json({ ok: true, status: novo, n: ids.length, existe, casou, casouLid });
  }
  // CÓDIGO DE ACESSO DO CATÁLOGO: a mensagem do código e a resposta só com o número não são guardadas nem abrem atendimento.
  if (await ehConversaDeCodigo(c.env, b)) return c.json({ ignorado: "codigo-de-acesso" });
  // Interruptor mestre: se o atendimento automático estiver desligado, NÃO responde
  // clientes reais (fica em modo teste interno pelo Simulador). Ignora silenciosamente.
  const cfg = await lerConfig(c.env);
  // Diagnóstico: guarda o último webhook recebido (pra depurar "mensagem não chegou").
  try { await c.env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES ('webhook_ultimo', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')").bind(JSON.stringify(b).slice(0, 3000)).run(); } catch { /* ignora */ }
  // "Atendimento automático" desligado: NÃO deixa mais a mensagem sumir — ela é REGISTRADA
  // (aparece na caixa e vai pra humano), só que a Big não responde sozinha (soRegistrar=true).
  const soRegistrar = cfg.atendimento_ativo !== "1";
  // GRUPOS: o robô NUNCA responde no grupo, mas ARQUIVA a mensagem na coluna "👥 Grupos"
  // pra você ver e responder à mão. (Não segue pro fluxo do robô.)
  // Detecta grupo também por HEURÍSTICA: o "phone" do grupo é um id LONGO (bem maior que um
  // telefone), e/ou vem participantPhone (quem falou). Assim, se a Z-API parar de mandar o
  // flag isGroup, os grupos NÃO param de chegar.
  // @lid (contato de anúncio/Instagram, número protegido) tem id LONGO (15+ dígitos) igual a um
  // grupo — mas NÃO é grupo. Se veio chatLid/senderLid (ou @lid no phone), trata como CONTATO, senão
  // caía na heurística de "número longo = grupo" e virava uma conversa 'grupo' que nunca juntava.
  const ehLid = String((b as { chatLid?: unknown }).chatLid ?? "").includes("@lid")
    || String((b as { senderLid?: unknown }).senderLid ?? "").includes("@lid")
    || String(b.phone ?? "").includes("@lid");
  // participantPhone só indica GRUPO quando quem falou é MESMO um TERCEIRO: num grupo, o participante
  // (quem escreveu) é diferente do id do grupo (phone) E do nosso próprio número (connectedPhone).
  // Numa conversa 1:1, quando o cliente RESPONDE/marca uma mensagem, a Z-API manda participantPhone =
  // autor da citada (o próprio cliente ou a loja). Antes isso disparava "grupo" por engano e o card do
  // cliente virava grupo (sumia da fila e ia parar em "👥 Grupos"). Compara por NÚCLEO (últimos 8, sem
  // o 55) pra não tropeçar em diferença de código de país.
  const coreTel = (x: string) => digitos(x).replace(/^55/, "").slice(-8);
  const partCore = coreTel(String(b.participantPhone ?? ""));
  const phoneCore = coreTel(String(b.phone ?? ""));
  const connCore = coreTel(String((b as { connectedPhone?: unknown }).connectedPhone ?? ""));
  // Aprende o NÚMERO DA BIG (connectedPhone) 1x — usado pra montar o link "chamar no privado"
  // nas postagens de grupo. Só grava se ainda estiver vazio (a gestora pode sobrescrever na Config).
  const meuNumero = digitos(String((b as { connectedPhone?: unknown }).connectedPhone ?? ""));
  if (meuNumero.length >= 10) {
    try { c.executionCtx.waitUntil(c.env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES ('numero_whatsapp', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now') WHERE config.valor IS NULL OR config.valor=''").bind(meuNumero).run().then(() => {}).catch(() => {})); } catch { /* ok */ }
  }
  const participanteTerceiro = partCore.length >= 8 && partCore !== phoneCore && partCore !== connCore;
  // GRUPO só quando o WhatsApp diz que é (isGroup), quando o id É de grupo de verdade (@g.us, formato
  // antigo com hífen, ou id 120363…), ou quem falou é um TERCEIRO. NÃO trata @lid/número longo comum
  // como grupo (era o que jogava cliente individual pra coluna Grupos por engano).
  const rawPhone = String(b.phone ?? "");
  const pareceGrupoId = /@g\.us/i.test(rawPhone) || /-\d{5,}/.test(rawPhone) || pareceIdDeGrupo(rawPhone);
  const ehGrupo = !ehLid && (b.isGroup === true || b.isGroupMessage === true
    || pareceGrupoId
    || participanteTerceiro);
  if (ehGrupo) {
    const okG = await registrarGrupo(c.env, new URL(c.req.url).origin, b);
    return c.json({ ok: okG, grupo: true });
  }
  // Só processa mensagem recebida de terceiro.
  if (b.fromMe === true) return c.json({ ignorado: "fromMe" });
  if (b.type && b.type !== "ReceivedCallback") return c.json({ ignorado: String(b.type) });
  const phone = digitos(b.phone ?? b.participantPhone ?? b.connectedPhone);
  // Texto pode vir em text.message, ou legendas de mídia (image.caption etc.).
  const t = b.text as { message?: string } | undefined;
  const img = b.image as { caption?: string; imageUrl?: string; url?: string } | undefined;
  const audio = b.audio as { audioUrl?: string; url?: string } | undefined;
  let texto = (t?.message ?? img?.caption ?? "").toString();
  const nomeContato = String(b.senderName ?? b.chatName ?? b.pushName ?? "").trim();
  if (!phone) return c.json({ ignorado: "sem-telefone" });
  // ── DESVIO DE TESTE DE RESERVA (guardado, inerte por padrão) ───────────────
  // Só age quando a config 'reserva_teste_fwd' = {"tel","url"} existe E a mensagem é DESTE telefone
  // de teste: encaminha a mensagem CRUA para o webhook do STAGING e PARA aqui (não passa pela IA).
  // Qualquer OUTRO número segue 100% normal. Compara os últimos 8 dígitos (ignora 55/9º dígito).
  // Serve só para validar a prorrogação de reserva no staging sem um 2º número Z-API. Desligado por
  // padrão (config ausente/vazia); qualquer erro aqui é ignorado e a mensagem segue o fluxo normal.
  try {
    const fwdRaw = (cfg.reserva_teste_fwd || "").trim();
    if (fwdRaw) {
      const fwd = JSON.parse(fwdRaw) as { tel?: string; url?: string; ate?: number | string };
      // VALIDADE AUTOMÁTICA: se 'ate' (epoch ms ou ISO) existe e já passou, o desvio se DESLIGA
      // sozinho (segue o fluxo normal). Se 'ate' não vier, não expira (comportamento anterior).
      const ateMs = fwd.ate ? (typeof fwd.ate === "number" ? fwd.ate : Date.parse(String(fwd.ate))) : 0;
      const expirado = ateMs > 0 && Date.now() > ateMs;
      const tel8 = digitos(fwd.tel).slice(-8);
      if (!expirado && fwd.url && tel8.length === 8 && phone.slice(-8) === tel8) {
        c.executionCtx.waitUntil(
          fetch(fwd.url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }).then(() => {}).catch(() => {})
        );
        return c.json({ ok: true, reserva_teste_fwd: true });
      }
    }
  } catch { /* nunca atrapalha o atendimento */ }
  // AUTO-MENSAGEM: mensagem cujo remetente é o PRÓPRIO número conectado (mandar pra si mesmo).
  // Isso vira um laço confuso no CRM ("conversa com você mesmo"). Ignora — nunca é um cliente.
  const conectado = digitos(b.connectedPhone);
  if (conectado && phone === conectado) return c.json({ ignorado: "auto-mensagem (numero conectado)" });
  // ANTES: se o número fosse de um MEMBRO da equipe (cadastrado na antiga "Comunicação interna"),
  // a mensagem era DESVIADA pro chat interno (canal ext:<id>) e NÃO chegava no quadro. Como a
  // Comunicação interna foi REMOVIDA, esse desvio fazia a mensagem SUMIR (era o caso da Beatriz:
  // mandava e não chegava pra ninguém). Removido: agora TODA mensagem segue pro atendimento normal.
  // IDEMPOTÊNCIA: se JÁ processamos esta mensagem (mesmo messageId da Z-API), NÃO reprocessa.
  // A Z-API REENVIA o webhook quando a resposta demora — sem isto, cada reenvio criava
  // mensagem/card DUPLICADO (e a Big respondia de novo).
  const zid = String(b.messageId ?? "").trim();
  if (zid) {
    const dup = await c.env.DB.prepare("SELECT 1 FROM atend_mensagens WHERE zap_id=? LIMIT 1").bind(zid).first().catch(() => null);
    if (dup) return c.json({ ok: true, duplicado: true });
  }
  // RESERVA (Etapa 3): resposta de PRORROGAÇÃO ("1".."4"). Só age se houver UMA oferta ativa
  // pra este telefone (segurança). Se tratou, NÃO segue pro robô de atendimento.
  try {
    const r = await tratarRespostaProrrogacao(c.env, phone, texto, (e, tel, t) => enviarWhatsapp(e, tel, { tipo: "texto", texto: t }));
    if (r) return c.json({ ok: true, reserva_prorrogacao: r });
  } catch { /* nunca derruba o webhook */ }
  // Responde 200 NA HORA e processa em SEGUNDO PLANO (waitUntil): a Z-API não fica esperando a
  // IA/transcrição (que levam segundos) e PARA de reenviar o webhook — fim da demora e das duplicações.
  const origin = new URL(c.req.url).origin;
  const trabalho = (async () => {
  // Aprende o @lid do contato (o webhook de mensagem traz chatLid). Guarda na conversa pra depois
  // casar o status de entrega/leitura desses contatos, que vem identificado pelo @lid, não pelo id.
  try {
    const cl = String((b as { chatLid?: unknown }).chatLid ?? "").trim();
    if (cl.endsWith("@lid")) { const cv = await acharConversaPorTelefone(c.env, phone); if (cv) await c.env.DB.prepare("UPDATE atend_conversas SET lid=? WHERE id=? AND (lid IS NULL OR lid<>?)").bind(cl, cv.id, cl).run(); }
  } catch { /* ok */ }
  // RESPOSTA/CITAÇÃO: quando o cliente RESPONDE ("marca") uma mensagem específica, a Z-API manda o
  // id da mensagem citada. Buscamos o texto dela no nosso histórico pra mostrar o trecho citado na
  // conversa do CRM (o mesmo balãozinho ↪ que aparece no WhatsApp). Se não achar, ignora sem erro.
  let respostaA = "";
  let respostaId = "";
  try {
    const bb = b as Record<string, unknown>;
    const refId = String(bb.referenceMessageId ?? bb.quotedMsgId ?? bb.stanzaId ?? (bb.message as { quotedMsgId?: unknown } | undefined)?.quotedMsgId ?? "").trim();
    if (refId) {
      const orig = await c.env.DB.prepare("SELECT id, texto, arquivo_url FROM atend_mensagens WHERE zap_id=? LIMIT 1").bind(refId).first<{ id: string; texto: string | null; arquivo_url: string | null }>().catch(() => null);
      if (orig) { respostaA = (String(orig.texto || "").trim() || (orig.arquivo_url ? "📎 arquivo" : "")).slice(0, 180); respostaId = orig.id || ""; }
    }
  } catch { /* não bloqueia o recebimento */ }
  let arquivoUrl = "";
  if (!texto.trim() && audio) {
    const audioSrc = audio.audioUrl || audio.url || "";
    // TRANSCRIÇÃO DESLIGADA (a pedido: errava muito). Não transcreve — só baixa o áudio e mostra o
    // PLAYER pra o atendente OUVIR. Download é best-effort: se falhar, avisa pra mandar por escrito.
    texto = "";
    try { arquivoUrl = await guardarMidiaExterna(c.env, origin, audioSrc, "ogg"); } catch { arquivoUrl = ""; }
    if (!texto.trim()) {
      // Sem transcrição: registra a conversa com o player (se baixou o áudio) pra o atendente ouvir.
      const label = arquivoUrl ? "🎤 (áudio)" : "🎤 (áudio — abra no WhatsApp)";
      await receberMensagem(c.env, phone, label, "whatsapp", nomeContato, origin, zid, arquivoUrl, soRegistrar, false, respostaA, respostaId);
      // Só pede "por escrito" se NÃO conseguimos nem baixar o áudio E o robô ainda está conduzindo.
      if (!arquivoUrl && !soRegistrar) await enviarWhatsapp(c.env, phone, { tipo: "texto", texto: "Oi! 😊 Recebi seu áudio, mas não consegui ouvir direitinho por aqui. Pode me mandar por *escrito*, por favor? Assim já te respondo! 💛" });
      return;
    }
    // Com transcrição: segue o fluxo normal levando o arquivoUrl (mostra o player + o texto transcrito).
  }
  // Vídeo do cliente: guarda no nosso R2 pra o atendente ASSISTIR na conversa (antes o vídeo era
  // ignorado — era o "os vídeos não ficam comigo"). A legenda (se houver) vira a fala do cliente.
  const video = b.video as { videoUrl?: string; url?: string; caption?: string; mimeType?: string } | undefined;
  if (!arquivoUrl && video && (video.videoUrl || video.url)) {
    const vidSrc = video.videoUrl || video.url || "";
    const vext = String(video.mimeType || "").includes("mp4") ? "mp4" : "mp4";
    try { arquivoUrl = await guardarMidiaExterna(c.env, origin, vidSrc, vext); } catch { arquivoUrl = ""; }
    const legenda = (video.caption || "").trim();
    if (!texto.trim()) texto = legenda || (arquivoUrl ? "🎬 (vídeo)" : "🎬 (vídeo — abra no WhatsApp)");
  }
  // Imagem: a Big "enxerga" a foto com IA de visão e usa o que viu como contexto. Mantém
  // a legenda (se houver) como a fala do cliente e anexa a descrição do que aparece.
  if (img && (img.imageUrl || img.url)) {
    const imgSrc = img.imageUrl || img.url || "";
    arquivoUrl = await guardarMidiaExterna(c.env, origin, imgSrc, "jpg"); // pra o atendente VER a foto
    const desc = await descreverImagem(c.env, imgSrc);
    if (desc) {
      const legenda = (img.caption || "").trim();
      texto = legenda
        ? `${legenda}\n\n[O cliente enviou uma foto. O que aparece nela: ${desc}]`
        : `[O cliente enviou uma foto (sem legenda). O que aparece nela: ${desc}]`;
    } else if (arquivoUrl) {
      texto = (img.caption || "").trim() || "📷 (foto)";
    }
  }
  // Documento (PDF, planilha, etc.): guarda o arquivo no nosso R2 pra o atendente ABRIR/baixar
  // na conversa. Sem isto, um PDF do cliente era ignorado (não virava link no chat).
  const doc = b.document as { documentUrl?: string; url?: string; fileName?: string; title?: string; mimeType?: string; caption?: string } | undefined;
  if (!arquivoUrl && doc && (doc.documentUrl || doc.url)) {
    const docSrc = doc.documentUrl || doc.url || "";
    const nomeArq = String(doc.fileName || doc.title || "documento").trim();
    const ext = (nomeArq.match(/\.([a-z0-9]{2,5})$/i)?.[1] || (String(doc.mimeType || "").includes("pdf") ? "pdf" : "bin")).toLowerCase();
    arquivoUrl = await guardarMidiaExterna(c.env, origin, docSrc, ext);
    if (arquivoUrl) {
      const legenda = (doc.caption || "").trim();
      texto = legenda ? `${legenda}\n📎 ${nomeArq}` : `📎 ${nomeArq}`;
    }
  }
  if (!texto.trim()) {
    // Foto que não deu pra descrever e sem legenda: responde em vez de ignorar.
    if (img) {
      if (!soRegistrar) await enviarWhatsapp(c.env, phone, { tipo: "texto", texto: "Oi! 😊 Recebi sua foto! Me conta em uma frase o que você procura (produto, cor, tamanho) que eu já te ajudo? 💛" });
      else await receberMensagem(c.env, phone, "📷 (foto)", "whatsapp", nomeContato, origin, String(b.messageId ?? ""), arquivoUrl, soRegistrar, false, respostaA, respostaId);
      return c.json({ ignorado: "imagem-sem-descricao" });
    }
    return c.json({ ignorado: "sem-texto" });
  }
  await receberMensagem(c.env, phone, texto, "whatsapp", nomeContato, origin, zid, arquivoUrl, soRegistrar, false, respostaA, respostaId);
  })();
  // waitUntil deixa o processamento seguir DEPOIS de já termos respondido 200 à Z-API.
  try { c.executionCtx.waitUntil(trabalho.catch(() => {})); } catch { await trabalho.catch(() => {}); }
  return c.json({ ok: true, recebido: true });
});

// ── EVENTO do catálogo (o catálogo faz POST aqui) ────────────────────────────────
// Body: { tipo, telefone, loja?, rep?, produto?, code? }.
// tipo: acesso | abertura | download | envio | rep_acesso | produto.
// Cria/atualiza a conversa (origem=catálogo, vira lead) e registra o evento no histórico.
const EVENTO_LABEL: Record<string, (b: { loja?: string; rep?: string; produto?: string }) => string> = {
  acesso: (b) => `🔗 Entrou no catálogo${b.loja ? ` — loja: *${b.loja}*` : ""}`,
  abertura: () => "📖 Abriu o catálogo",
  download: () => "⬇️ Baixou o catálogo",
  envio: () => "📤 Catálogo enviado",
  rep_acesso: (b) => `🧑‍💼 Acesso pelo link do representante${b.rep ? ` (${b.rep})` : ""}`,
  produto: (b) => `👀 Visualizou: *${b.produto || "produto"}*`,
};

// Cria/atualiza a conversa a partir de um evento do catálogo e registra no histórico.
async function registrarEventoCatalogo(env: Env, ev: { tipo?: string; telefone?: string; loja?: string; rep?: string; produto?: string }): Promise<string | null> {
  const tel = digitos(ev.telefone);
  if (!tel) return null;
  const tipo = (ev.tipo || "").trim().toLowerCase();
  const loja = (ev.loja || "").trim().slice(0, 80) || null;
  const rep = (ev.rep || "").trim() || null;

  let conv: { id: string; nome?: string | null; representante?: string | null } | null = await acharConversaPorTelefone(env, tel);
  if (!conv) {
    const id = uid();
    const cliente = await identificarCliente(env, tel);
    let representante = rep, nome = loja, cnpj: string | null = null, cidade: string | null = null, uf: string | null = null, clienteId: string | null = null;
    let tipoConv: string | null = rep ? "lojista" : null;
    if (cliente) {
      clienteId = cliente.id; nome = nome || cliente.nome; cnpj = cliente.cnpj; cidade = cliente.cidade; uf = cliente.uf; tipoConv = "lojista";
      representante = representante || cliente.representante || (await representantePorRegiao(env, cliente.uf));
    }
    await env.DB.prepare(
      "INSERT INTO atend_conversas (id, telefone, estado, origem, tipo, representante, cliente_id, nome, cnpj, cidade, uf) VALUES (?, ?, 'novo', 'catalogo', ?, ?, ?, ?, ?, ?, ?)"
    ).bind(id, tel, tipoConv, representante, clienteId, nome, cnpj, cidade, uf).run();
    conv = { id, nome, representante };
  } else {
    const sets = ["origem='catalogo'"], binds: unknown[] = [];
    if (loja && !conv.nome) { sets.push("nome=?"); binds.push(loja); }
    if (rep && !conv.representante) { sets.push("representante=?"); binds.push(rep); }
    await env.DB.prepare(`UPDATE atend_conversas SET ${sets.join(", ")}, atualizado_em=datetime('now') WHERE id=?`).bind(...binds, conv.id).run();
  }

  const label = (EVENTO_LABEL[tipo] || ((x: { produto?: string }) => `📌 Catálogo: ${tipo}${x.produto ? ` (${x.produto})` : ""}`))({ loja: loja || undefined, rep: rep || undefined, produto: ev.produto });
  // Anti-flood: não grava o mesmo evento de catálogo se um idêntico já foi registrado
  // nesta conversa nas últimas 6h. Sem isso, reabrir o link várias vezes inunda o
  // histórico com dezenas de "Entrou no catálogo" iguais (bug do "eee").
  const repetido = await env.DB.prepare(
    "SELECT 1 FROM atend_mensagens WHERE conversa_id=? AND autor='catalogo' AND texto=? AND criado_em >= datetime('now','-6 hours') LIMIT 1"
  ).bind(conv.id, label).first().catch(() => null);
  if (!repetido) await addMsg(env, conv.id, "in", "catalogo", "sistema", label);
  await env.DB.prepare("UPDATE atend_conversas SET atualizado_em=datetime('now') WHERE id=?").bind(conv.id).run();
  if (tipo === "produto" && ev.produto) {
    await env.DB.prepare("INSERT OR IGNORE INTO atend_interesses (id, conversa_id, termo) VALUES (?, ?, ?)").bind(uid(), conv.id, String(ev.produto).trim().slice(0, 60)).run();
    await env.DB.prepare("UPDATE atend_conversas SET interessado=1 WHERE id=?").bind(conv.id).run();
  }
  // Lead do catálogo aparece como card no funil (coluna "📥 Catálogo (contato)").
  await garantirCardDaConversa(env, conv.id, `Lead do catálogo (${tipo || "acesso"})`);
  return conv.id;
}

atendimento.post("/catalogo-evento", async (c) => {
  // Desativado a pedido: quem só VÊ o catálogo NÃO é trazido pro atendimento/funil.
  // O evento é aceito (pra não dar erro no catálogo), mas ignorado — só entra no sistema
  // quem realmente manda mensagem no WhatsApp.
  return c.json({ ok: true, ignorado: "catalogo-visualizacao" });
});

// ── LEITURA (PULL) da atividade do catálogo (bt-atividade) — chamado pelo cron ────
// Lê GET no /log configurado, mapeia repId→repNome (dos eventos "envio"), e cria os
// leads no board. Guarda o último ts processado para não repetir. Read-only p/ o cliente.
// Corrige a URL do log: codifica o "|" cru.
function urlLogAtividade(cfg: Record<string, string>): string {
  return (cfg.catalogo_log_url || "").trim().replace(/\|/g, "%7C");
}
// Busca o /log usando o service binding (Worker→Worker direto) quando disponível;
// senão cai no fetch normal. O binding evita o 404 de chamada entre workers.dev.
function buscarLogAtividade(env: Env, url: string): Promise<Response> {
  const init: RequestInit = { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10000) };
  return env.ATIVIDADE ? env.ATIVIDADE.fetch(url, init) : fetch(url, init);
}
export async function lerAtividadeCatalogo(env: Env): Promise<number> {
  const cfg = await lerConfig(env);
  const url = urlLogAtividade(cfg);
  if (!url) return 0;
  let eventos: Array<Record<string, unknown>> = [];
  try {
    const resp = await buscarLogAtividade(env, url);
    if (!resp.ok) return 0;
    const dados = await resp.json<{ eventos?: Array<Record<string, unknown>> }>();
    eventos = Array.isArray(dados?.eventos) ? dados.eventos : [];
  } catch {
    return 0;
  }
  // Mapa repId → repNome. O "acesso" não traz o nome; resolvemos por 2 fontes:
  //  1) os representantes cadastrados no catálogo (Firestore) — fonte principal;
  //  2) eventos "envio", que às vezes já trazem o repNome.
  const repMap = new Map<string, string>();
  try {
    const cat = await catalogoExterno();
    const reps = cat.representantes;
    if (Array.isArray(reps)) {
      for (const r of reps as Record<string, unknown>[]) {
        const rid = String(r?.repId ?? r?.id ?? r?.codigo ?? "").trim();
        const rnome = String(r?.nome ?? r?.name ?? r?.repNome ?? "").trim();
        if (rid && rnome) repMap.set(rid, rnome);
      }
    }
  } catch { /* sem catálogo agora → cai no mapa por eventos */ }
  for (const e of eventos) {
    const rid = String(e.repId ?? ""), rnome = String(e.repNome ?? "").trim();
    if (rid && rnome) repMap.set(rid, rnome);
  }
  const ultimoTs = Number(cfg.catalogo_log_ts || "0");
  eventos.sort((a, b) => Number(a.ts ?? 0) - Number(b.ts ?? 0));
  let maxTs = ultimoTs, n = 0;
  for (const e of eventos) {
    const ts = Number(e.ts ?? 0);
    if (ts <= ultimoTs) continue;
    const rep = String(e.repNome ?? "").trim() || repMap.get(String(e.repId ?? "")) || null;
    await registrarEventoCatalogo(env, {
      tipo: String(e.tipo ?? ""),
      telefone: String(e.telefone ?? e.clienteTel ?? ""),
      loja: String(e.loja ?? e.clienteNome ?? ""),
      rep: rep ?? undefined,
    });
    if (ts > maxTs) maxTs = ts;
    n++;
  }
  if (maxTs > ultimoTs) {
    await env.DB.prepare(
      "INSERT INTO config (chave, valor, atualizado_em) VALUES ('catalogo_log_ts', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')"
    ).bind(String(maxTs)).run();
  }
  return n;
}

// ── CONFIG Z-API (ler/salvar/testar) — antes de "/:id" para não ser capturado ────
const ZAPI_CHAVES = ["zapi_base", "zapi_instance", "zapi_token", "zapi_client_token", "zapi_ativo"] as const;
const BOOL_CHAVES = new Set(["zapi_ativo", "atendimento_ativo", "atendimento_ia", "followup_ativo", "followup_domingo", "followup_ia", "pos_venda_ativo", "recompra_ativo", "reativacao_ativo", "atend_domingo", "aniversario_ativo", "fechar_inativos_ativo", "encerramento_ativo", "avisos_pedido_ativo", "reservas_ativo", "pcp_popup_ativo", "crm_popup_ativo", "aviso_carrinho_ativo"]);
// Segredos (tokens e senhas): o GET /config NÃO devolve o valor (só "configurado: sim/não")
// e o POST /config NÃO apaga o segredo quando o valor vem em branco (mantém o atual).
const SEGREDO_CHAVES = new Set(["zapi_instance", "zapi_token", "zapi_client_token", "catalogo_senha", "catalogo_varejo_senha", "catalogo_evento_token"]);
const MSG_ANIVERSARIO_PADRAO = "🎉 Feliz aniversário, {nome}! A equipe da *Big Tricot* deseja um dia cheio de alegria! 💛 Conte com a gente sempre. 🧶";
// Mensagem enviada ao cliente quando o atendimento é ENCERRADO (na mão ou pelo fecho automático de 24h).
const MSG_ENCERRAMENTO_PADRAO = "Atendimento finalizado por aqui 💛 Se precisar de mais alguma coisa, é só me mandar uma mensagem que eu te respondo. 😊 — *Big Tricot*";
// Mensagem convidativa que a IA manda junto do CATÁLOGO DE VAREJO (campanha p/ consumidor final).
// {link} vira o link do catálogo de varejo e {senha} a senha (se houver). Editável em Configurações.
const MSG_CATALOGO_VAREJO_PADRAO = "🎉 Nossa *MEGA promoção*: produtos com *até 50% OFF*, só até *16/09*! 💛\n\nNosso catálogo é *virtual*: é só escolher, adicionar no carrinho e fechar a compra aqui pelo WhatsApp 📲\n💳 Ainda tem *10% de desconto no Pix* ou *até 3x sem juros* no cartão!\n\nDá uma olhada 👇\n{link}";

atendimento.get("/config", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u?.admin) return c.json({ error: "so_admin" }, 403);
  const cfg = await lerConfig(c.env);
  return c.json({
    zapi_base: cfg.zapi_base || "https://api.z-api.io",
    // Segredos NÃO são devolvidos: só se estão configurados (sim/não).
    zapi_instance_configurado: !!cfg.zapi_instance,
    zapi_token_configurado: !!cfg.zapi_token,
    zapi_client_token_configurado: !!cfg.zapi_client_token,
    zapi_ativo: cfg.zapi_ativo === "1",
    numero_whatsapp: cfg.numero_whatsapp || "",   // número da Big (link "chamar no privado" nos grupos)
    atendimento_ativo: cfg.atendimento_ativo === "1",
    atendimento_ia: cfg.atendimento_ia === "1",
    // Avisos automáticos de STATUS do pedido (recebido/faturado/enviado) ao cliente.
    // Padrão LIGADO (só desliga se a chave estiver explicitamente em "0").
    avisos_pedido_ativo: cfg.avisos_pedido_ativo !== "0",
    equipe_numeros: cfg.equipe_numeros || "",
    ia_prompt: cfg.ia_prompt || "",
    ia_prompt_padrao: IA_SISTEMA,
    catalogo_url: cfg.catalogo_url || "",
    catalogo_senha_configurada: !!cfg.catalogo_senha,
    catalogo_msg: cfg.catalogo_msg || "",
    // Catálogo de VAREJO (campanha p/ consumidor final): link + senha + mensagem convidativa da IA.
    catalogo_varejo_url: cfg.catalogo_varejo_url || "",
    catalogo_varejo_senha_configurada: !!cfg.catalogo_varejo_senha,
    catalogo_varejo_msg: cfg.catalogo_varejo_msg || "",
    catalogo_varejo_msg_padrao: MSG_CATALOGO_VAREJO_PADRAO,
    atend_hora_ini: cfg.atend_hora_ini || "7",
    atend_hora_fim: cfg.atend_hora_fim || "17",
    atend_domingo: cfg.atend_domingo === "1",
    followup_ativo: (cfg.followup_ativo ?? "1") === "1",
    followup_hora_ini: cfg.followup_hora_ini || "8",
    followup_hora_fim: cfg.followup_hora_fim || "18",
    followup_domingo: cfg.followup_domingo === "1",
    followup_ia: cfg.followup_ia === "1",
    pos_venda_ativo: (cfg.pos_venda_ativo ?? "1") === "1",
    pos_venda_dias: cfg.pos_venda_dias || "7",
    recompra_ativo: (cfg.recompra_ativo ?? "1") === "1",
    recompra_dias: cfg.recompra_dias || "45",
    reativacao_ativo: (cfg.reativacao_ativo ?? "0") === "1",
    reativacao_dias: cfg.reativacao_dias || "30",
    reativacao_limite: cfg.reativacao_limite || "12",
    reativacao_intervalo_seg: cfg.reativacao_intervalo_seg || "40",
    reativacao_msg: cfg.reativacao_msg || "",
    reativacao_msg_padrao: MSG_REATIVACAO_PADRAO,
    aniversario_ativo: (cfg.aniversario_ativo ?? "0") === "1",
    aniversario_msg: cfg.aniversario_msg || "",
    aniversario_msg_padrao: MSG_ANIVERSARIO_PADRAO,
    remarket_horas: cfg.remarket_horas || "24",
    remarket_msg: cfg.remarket_msg || "",
    remarket_msg_padrao: MSG_REMARKET_PADRAO,
    encerramento_msg: cfg.encerramento_msg || "",
    encerramento_msg_padrao: MSG_ENCERRAMENTO_PADRAO,
    encerramento_ativo: (cfg.encerramento_ativo ?? "1") === "1",   // ligado por padrão; desligar = não manda despedida

    fechar_inativos_ativo: (cfg.fechar_inativos_ativo ?? "0") === "1",   // desligado por padrão
    // Interruptores da LOJA B2B / RESERVA (seguros-off: só "1" liga). Ausente = desligado.
    reservas_ativo: cfg.reservas_ativo === "1",           // reserva de estoque ED/KT + avisos de reserva
    pcp_popup_ativo: cfg.pcp_popup_ativo === "1",         // pop-up "ir conferir no Syntech"
    pcp_popup_usuarios: cfg.pcp_popup_usuarios || "",     // IDs (vírgula) que veem o pop-up; vazio = todos (padrão)
    crm_popup_ativo: cfg.crm_popup_ativo === "1",         // pop-up individual "seu cliente fez um pedido"
    aviso_carrinho_ativo: cfg.aviso_carrinho_ativo === "1", // lembrete de carrinho abandonado (WhatsApp, ~1h)
    aviso_carrinho_minutos: cfg.aviso_carrinho_minutos || "60",   // minutos após criar o carrinho p/ o lembrete
    reserva_janela_minutos: cfg.reserva_janela_minutos || "720",  // validade do carrinho/reserva (720 = 12h)
    envio_hora_ini: cfg.envio_hora_ini || "8",                    // janela de envio das mensagens proativas (início)
    envio_hora_fim: cfg.envio_hora_fim || "20",                   // janela de envio das mensagens proativas (fim)
    desc_el_pct: cfg.desc_el_pct || "0",                          // desconto manual da Edição Limitada (%) no catálogo
    wa_teste_numero: cfg.wa_teste_numero || "",                   // se preenchido, TODO aviso da loja vai pra esse número (teste)
    catalogo_evento_token_configurado: !!cfg.catalogo_evento_token,
    catalogo_evento_url: new URL(c.req.url).origin + "/api/atendimento/catalogo-evento",
    catalogo_log_url: cfg.catalogo_log_url || "",
    webhook_url: new URL(c.req.url).origin + "/api/atendimento/webhook",
  });
});

atendimento.post("/config", async (c) => {
  // SÓ ADMIN grava as configurações (igual ao GET): aqui entram os segredos Z-API, as senhas do
  // catálogo, o prompt da IA e os interruptores. Antes bastava estar logado (qualquer funcionário).
  const u = await usuarioLogado(c.env, c);
  if (!u?.admin) return c.json({ error: "so_admin" }, 403);
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
  const pares: [string, string][] = [];
  for (const k of [...ZAPI_CHAVES, "numero_whatsapp", "atendimento_ativo", "atendimento_ia", "avisos_pedido_ativo", "equipe_numeros", "ia_prompt", "catalogo_url", "catalogo_senha", "catalogo_msg", "catalogo_varejo_url", "catalogo_varejo_senha", "catalogo_varejo_msg", "atend_hora_ini", "atend_hora_fim", "atend_domingo", "followup_ativo", "followup_hora_ini", "followup_hora_fim", "followup_domingo", "followup_ia", "pos_venda_ativo", "pos_venda_dias", "recompra_ativo", "recompra_dias", "reativacao_ativo", "reativacao_dias", "reativacao_limite", "reativacao_intervalo_seg", "reativacao_msg", "aniversario_ativo", "aniversario_msg", "remarket_horas", "remarket_msg", "encerramento_msg", "encerramento_ativo", "fechar_inativos_ativo", "catalogo_evento_token", "catalogo_log_url", "reserva_teste_fwd", "reservas_ativo", "pcp_popup_ativo", "pcp_popup_usuarios", "crm_popup_ativo", "aviso_carrinho_ativo", "aviso_carrinho_minutos", "reserva_janela_minutos", "envio_hora_ini", "envio_hora_fim", "desc_el_pct", "wa_teste_numero"] as const) {
    if (k in b) {
      const v = BOOL_CHAVES.has(k) ? (b[k] ? "1" : "0") : String(b[k] ?? "").trim();
      if (SEGREDO_CHAVES.has(k) && v === "") continue; // valor em branco não apaga o segredo guardado
      pares.push([k, v]);
    }
  }
  for (const [chave, valor] of pares) {
    await c.env.DB.prepare(
      "INSERT INTO config (chave, valor, atualizado_em) VALUES (?, ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')"
    ).bind(chave, valor).run();
  }
  return c.json({ ok: true });
});

// ── Respostas prontas (atalhos de texto que o atendente insere na conversa) ──────
// Guardadas como JSON na tabela config (chave respostas_rapidas). Editáveis pelo
// próprio atendente na tela da conversa.
// Respostas DA EMPRESA (compartilhadas): aparecem pra todos os atendentes. Editáveis
// pelo gestor. Guardadas na chave global "respostas_empresa".
const RESPOSTAS_EMPRESA_PADRAO: { titulo: string; texto: string }[] = [
  { titulo: "Convite pra cadastrar no site (lojista)", texto: "📢 *Sua loja pode ser encontrada por novos clientes!*\n\nTodos os dias recebemos mensagens de consumidores perguntando onde encontrar produtos Big Tricot em suas cidades.\n\nPensando nisso, estamos criando em nosso site a página *“Onde Encontrar”*, onde o consumidor poderá pesquisar por estado e cidade e encontrar as lojas parceiras que revendem Big Tricot.\n\nAlém disso, vamos divulgar essa página em nossas redes sociais para facilitar ainda mais essa conexão entre consumidores e nossos parceiros.\n\nSe você deseja que sua loja apareça nessa busca, basta preencher o cadastro no link abaixo:\n\n👉 https://cadastro.bigtricot.com.br\n\nO cadastro é rápido e gratuito.\n\nEsperamos contar com você para fortalecer ainda mais a rede de lojas Big Tricot! 🖤" },
  { titulo: "Indicar loja parceira (consumidor)", texto: "Oi! 😊 A Big Tricot é uma *fábrica* e trabalha no *atacado, só com lojistas* — por isso não fazemos venda direta pro consumidor final.\n\nMas a gente te ajuda a encontrar uma *loja parceira* que revende nossos produtos pertinho de você! 🖤\n\nÉ só acessar e buscar pela sua cidade:\n👉 https://ondecomprar.bigtricot.com.br\n\nQualquer dúvida, estou por aqui! 💛" },
  { titulo: "Horário de atendimento", texto: "Nosso atendimento é de *segunda a sexta, das 8h às 18h*. Assim que abrir já te respondo por aqui! 🙌" },
  { titulo: "Pedir dados da loja", texto: "Pra eu já adiantar seu cadastro, me manda por favor: *nome da loja*, *cidade/UF* e *CNPJ*. 📋" },
];
// Cada atendente tem as SUAS respostas: guardadas na chave respostas_rapidas:<usuario>.
// Sem usuário (compatibilidade) cai na chave global antiga.
const respostasKey = (u?: string | null) => {
  const s = String(u ?? "").trim().toLowerCase();
  return s ? `respostas_rapidas:${s}` : "respostas_rapidas";
};
// Uma resposta pronta = título + texto, e OPCIONALMENTE um anexo (foto/arquivo salvo no R2).
interface RespostaPronta { titulo: string; texto: string; arquivo_key?: string; arquivo_nome?: string; arquivo_ct?: string }
// Normaliza uma lista de respostas recebida do cliente. Preserva o anexo (arquivo_key) quando houver;
// aceita resposta que tenha SÓ anexo (sem texto) — ex.: mandar uma foto sem legenda.
function normalizarRespostas(src: unknown): RespostaPronta[] {
  if (!Array.isArray(src)) return [];
  const out: RespostaPronta[] = [];
  for (const x of src) {
    if (!x || typeof x !== "object") continue;
    const o = x as Record<string, unknown>;
    const texto = typeof o.texto === "string" ? o.texto : "";
    const arquivoKey = typeof o.arquivo_key === "string" ? o.arquivo_key.replace(/[^a-zA-Z0-9._-]/g, "").slice(0, 80) : "";
    if (texto.trim() === "" && !arquivoKey) continue; // precisa de texto OU anexo
    const r: RespostaPronta = { titulo: String(o.titulo ?? "").slice(0, 60), texto: String(texto).slice(0, 1000) };
    if (arquivoKey) {
      r.arquivo_key = arquivoKey;
      r.arquivo_nome = String(o.arquivo_nome ?? "arquivo").slice(0, 120);
      r.arquivo_ct = String(o.arquivo_ct ?? "application/octet-stream").slice(0, 80);
    }
    out.push(r);
  }
  return out;
}
async function salvarConfigJson(env: Env, chave: string, valor: unknown) {
  await env.DB.prepare(
    "INSERT INTO config (chave, valor, atualizado_em) VALUES (?, ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')"
  ).bind(chave, JSON.stringify(valor)).run();
}
atendimento.get("/respostas", async (c) => {
  const cfg = await lerConfig(c.env);
  const raw = cfg[respostasKey(c.req.query("u"))];
  if (raw == null) return c.json([]); // pessoais começam vazias; as padrão ficam em "empresa"
  let arr: unknown = [];
  try { arr = JSON.parse(raw); } catch { arr = []; }
  return c.json(Array.isArray(arr) ? arr : []);
});
atendimento.post("/respostas", async (c) => {
  const b = await c.req.json<unknown>().catch(() => ({}));
  // Aceita { usuario, respostas: [...] } (novo) ou um array direto (antigo/global).
  const usuario = (b && typeof b === "object" && !Array.isArray(b)) ? (b as { usuario?: string }).usuario : undefined;
  const arr = normalizarRespostas(Array.isArray(b) ? b : (b as { respostas?: unknown })?.respostas);
  await salvarConfigJson(c.env, respostasKey(usuario), arr);
  return c.json({ ok: true, respostas: arr });
});
// Respostas da empresa (compartilhadas com todos).
atendimento.get("/respostas-empresa", async (c) => {
  const cfg = await lerConfig(c.env);
  if (cfg.respostas_empresa == null) return c.json(RESPOSTAS_EMPRESA_PADRAO);
  let arr: unknown = [];
  try { arr = JSON.parse(cfg.respostas_empresa); } catch { arr = []; }
  return c.json(Array.isArray(arr) ? arr : []);
});
atendimento.post("/respostas-empresa", async (c) => {
  const b = await c.req.json<unknown>().catch(() => ({}));
  const arr = normalizarRespostas(Array.isArray(b) ? b : (b as { respostas?: unknown })?.respostas);
  await salvarConfigJson(c.env, "respostas_empresa", arr);
  return c.json({ ok: true, respostas: arr });
});
// Upload de um anexo pra uma resposta pronta: salva no R2 e devolve a key/URL (NÃO entra em lista).
// A resposta pronta guarda só a "key"; na hora de enviar, o /:id/enviar-resposta manda o arquivo.
atendimento.post("/respostas/upload", async (c) => {
  const form = await c.req.formData().catch(() => null);
  const entry = form?.get("file");
  if (!entry || typeof entry === "string") return c.json({ error: "arquivo é obrigatório" }, 400);
  const file = entry as Blob & { name?: string };
  if (file.size === 0) return c.json({ error: "arquivo vazio" }, 400);
  if (file.size > 40 * 1024 * 1024) return c.json({ error: "arquivo muito grande (máx. 40MB)" }, 400);
  const nomeFile = (file.name || "arquivo").slice(0, 120);
  const ext = (nomeFile.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin";
  const ct = file.type || CT_POR_EXT[ext] || "application/octet-stream";
  const key = `${uid()}.${ext}`;
  await c.env.BUCKET.put(`atend/${key}`, await file.arrayBuffer(), { httpMetadata: { contentType: ct } });
  return c.json({ ok: true, key, nome: nomeFile, ct, url: `${new URL(c.req.url).origin}/api/atendimento/arquivo/${key}` });
});

// ── COLUNAS do quadro de atendimento (built-in + customizadas + ordem) ────────────
// Colunas criadas à mão que devem ser ESCONDIDAS (pedido do gestor). Comparação sem acento
// e minúscula. Os cards que estiverem nelas caem no fluxo automático (não somem).
const COLUNAS_OCULTAS = new Set(["em negociacao"]);
const semAcento = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
async function lerColunasAtend(env: Env): Promise<{ id: string; label: string; cor: string; custom?: boolean }[]> {
  const cfg = await lerConfig(env);
  let extra: { id: string; label: string; cor: string; custom: boolean }[] = [];
  try {
    const raw = JSON.parse(cfg.atend_colunas_extra || "[]");
    if (Array.isArray(raw)) extra = raw.filter((x) => x && x.id && x.label && !COLUNAS_OCULTAS.has(semAcento(String(x.label)))).map((x) => ({ id: String(x.id), label: String(x.label), cor: String(x.cor || "#64748b"), custom: true }));
  } catch { extra = []; }
  const base = ATEND_COLUNAS.map((c0) => ({ id: c0.id as string, label: c0.label as string, cor: c0.cor as string }));
  const baseIdx = new Map(base.map((b, i) => [b.id, i]));
  const todas = [...base, ...extra.filter((e) => !base.some((b) => b.id === e.id))];
  let ordem: string[] = [];
  try { const o = JSON.parse(cfg.atend_colunas_ordem || "[]"); if (Array.isArray(o)) ordem = o.map(String); } catch { ordem = []; }
  // As colunas PADRÃO seguem a ordem CANÔNICA do código (ATEND_COLUNAS) — assim reordenar
  // é só mexer no array, e uma ordem antiga salva no banco não bagunça mais. As colunas
  // CRIADAS pelo gestor vêm depois, na ordem que ele salvou.
  const customPos = (id: string) => { const i = ordem.indexOf(id); return i < 0 ? 9999 : i; };
  const chave = (id: string) => (baseIdx.has(id) ? baseIdx.get(id)! : 1000 + customPos(id));
  const ordenadas = todas.map((c0, i) => ({ ...c0, _i: i })).sort((a, b) => (chave(a.id) - chave(b.id)) || (a._i - b._i)).map(({ _i, ...c0 }) => { void _i; return c0; });
  // "Reclamação" e "🏠 Cliente final" SEMPRE por último (depois inclusive das colunas criadas).
  for (const id of ["reclamacao", "cliente-final"]) {
    const i = ordenadas.findIndex((c0) => c0.id === id);
    if (i >= 0) ordenadas.push(ordenadas.splice(i, 1)[0]);
  }
  return ordenadas;
}
atendimento.get("/colunas", async (c) => c.json({ colunas: await lerColunasAtend(c.env) }));
atendimento.post("/colunas", async (c) => {
  const b = await c.req.json<{ extra?: { id?: string; label?: string; cor?: string }[]; ordem?: string[] }>().catch(() => ({}) as Record<string, never>);
  const extra = Array.isArray(b.extra)
    ? b.extra.filter((x) => x && String(x.label ?? "").trim()).map((x) => ({ id: String(x.id || ("col-" + uid())).slice(0, 40), label: String(x.label).slice(0, 40), cor: String(x.cor || "#64748b").slice(0, 20) }))
    : [];
  const ordem = Array.isArray(b.ordem) ? b.ordem.map(String) : [];
  await salvarConfigJson(c.env, "atend_colunas_extra", extra);
  await salvarConfigJson(c.env, "atend_colunas_ordem", ordem);
  return c.json({ ok: true, colunas: await lerColunasAtend(c.env) });
});
// Encerrar atendimento: só marca como resolvido (para de piscar). NÃO envia nada ao cliente.
// Envia a mensagem de encerramento PRO CLIENTE (usada no encerrar manual e no fecho automático de 24h).
// Não manda em grupo, sem telefone, cliente bloqueado ou mensagem vazia. Registra na conversa (com ✓).
async function enviarMsgEncerramento(env: Env, id: string, autor: string) {
  const conv = await env.DB.prepare("SELECT telefone, estado, origem, nome, contato_nome FROM atend_conversas WHERE id=?").bind(id).first<{ telefone: string; estado: string | null; origem: string | null; nome: string | null; contato_nome: string | null }>().catch(() => null);
  if (!conv || !conv.telefone) return { enviado: false, motivo: "sem-telefone" };
  if (conv.estado === "grupo" || conv.origem === "grupo") return { enviado: false, motivo: "grupo" };
  const cfg = await lerConfig(env);
  // Desligada nas Configurações → encerra sem mandar NADA pro cliente (só marca resolvido no quadro).
  if ((cfg.encerramento_ativo ?? "1") !== "1") return { enviado: false, motivo: "desligado" };
  const base = (cfg.encerramento_msg || "").trim() || MSG_ENCERRAMENTO_PADRAO;
  if (!base) return { enviado: false, motivo: "sem-mensagem" };
  const primeiro = String(conv.contato_nome || conv.nome || "").trim().split(/\s+/)[0] || "";
  const msg = base.replace(/\{nome\}/gi, primeiro).replace(/\s{2,}/g, " ").trim();
  const msgId = await addMsg(env, id, "out", autor || "Atendente", "texto", msg);
  const r = await enviarWhatsapp(env, conv.telefone, { tipo: "texto", texto: msg });
  if (r.enviado) await env.DB.prepare("UPDATE atend_mensagens SET zap_id=?, zap_id2=?, status='sent' WHERE id=?").bind(r.messageId ?? null, r.zaapId ?? null, msgId).run();
  else if (!r.enviado) await env.DB.prepare("UPDATE atend_mensagens SET status='falha' WHERE id=?").bind(msgId).run();
  await env.DB.prepare("UPDATE atend_conversas SET ultima_out_em=datetime('now') WHERE id=?").bind(id).run();
  return r;
}
atendimento.post("/:id/encerrar", async (c) => {
  const gP = await exigirFuncao(c, "crm.encerrar"); if ("erro" in gP) return gP.erro;
  const gA = await guardConversa(c, c.req.param("id"));
  if ("erro" in gA) return gA.erro;
  const b = await c.req.json<{ autor?: string; reabrir?: boolean }>().catch(() => ({}) as Record<string, string>);
  const id = c.req.param("id");
  if (b.reabrir) {
    await c.env.DB.prepare("UPDATE atend_conversas SET encerrado_em=NULL, atualizado_em=datetime('now') WHERE id=?").bind(id).run();
    return c.json({ ok: true, reaberto: true });
  }
  // Encerrar: marca a data E limpa a fixação manual da coluna — senão, se o card já tinha
  // sido movido na mão (ex.: pra "Aguardando atendimento humano"), ele continuaria travado lá.
  await c.env.DB.prepare("UPDATE atend_conversas SET encerrado_em=datetime('now'), coluna_manual=NULL, atualizado_em=datetime('now') WHERE id=?").bind(id).run();
  // Cancela QUALQUER agendamento de "Chamar IA" pendente — senão o card fica preso no follow-up
  // (a agenda ganha da coluna) mesmo depois de finalizado, e não sai de lá de jeito nenhum.
  try {
    await c.env.DB.prepare("DELETE FROM atend_agendamentos WHERE conversa_id=?").bind(id).run();
  } catch { /* se falhar, o guard no quadro (encerrado sai do follow-up) já cobre */ }
  // Mensagem de despedida PRO CLIENTE (com ✓ na conversa). Best-effort: se o envio falhar, o
  // encerramento continua valendo.
  const rEnc = await enviarMsgEncerramento(c.env, id, String(b.autor ?? "").trim()).catch(() => ({ enviado: false }));
  await addMsg(c.env, id, "out", "sistema", "sistema", `Atendimento encerrado${b.autor ? " por " + String(b.autor).trim() : ""}.`);
  return c.json({ ok: true, mensagem_enviada: !!(rEnc as { enviado?: boolean }).enviado });
});

// ENVIAR o contato da LOJA pro WhatsApp de um REPRESENTANTE — pra ele atender do próprio número.
// A gente só manda pro rep uma mensagem com os dados do cliente (nome, telefone, cidade, CNPJ) +
// um link wa.me clicável. O rep abre e fala com o cliente pelo WhatsApp DELE.
atendimento.post("/:id/enviar-representante", async (c) => {
  const b = await c.req.json<{ rep_id?: string }>().catch(() => ({} as { rep_id?: string }));
  const id = c.req.param("id");
  const g = await guardConversa(c, id);
  if ("erro" in g) return g.erro;
  const conv = await c.env.DB.prepare("SELECT telefone, nome, contato_nome, cidade, uf, cnpj FROM atend_conversas WHERE id=?").bind(id).first<{ telefone: string; nome: string | null; contato_nome: string | null; cidade: string | null; uf: string | null; cnpj: string | null }>();
  if (!conv) return c.json({ error: "conversa não encontrada" }, 404);
  const rep = await c.env.DB.prepare("SELECT nome, whatsapp FROM representantes WHERE id=?").bind(String(b.rep_id ?? "")).first<{ nome: string; whatsapp: string | null }>().catch(() => null);
  if (!rep) return c.json({ error: "representante não encontrado" }, 404);
  if (!rep.whatsapp || digitos(rep.whatsapp).length < 10) return c.json({ error: "esse representante está sem WhatsApp cadastrado (preencha em Representantes)" }, 400);
  const tel = digitos(conv.telefone);
  const full = tel.length <= 11 ? "55" + tel : tel;   // link wa.me precisa do código do país
  const linhas = [
    "🧑‍💼 *Novo contato pra você atender!*",
    "",
    conv.nome ? `🏪 *${conv.nome}*` : "",
    conv.contato_nome ? `👤 ${conv.contato_nome}` : "",
    (conv.cidade || conv.uf) ? `📍 ${[conv.cidade, conv.uf].filter(Boolean).join("/")}` : "",
    conv.cnpj ? `🧾 CNPJ ${conv.cnpj}` : "",
    tel ? `📱 Falar no WhatsApp: https://wa.me/${full}` : "",
    "",
    "Pode chamar direto pelo seu WhatsApp. 💛 — *Big Tricot*",
  ].filter((l) => l !== "").join("\n");
  const r = await enviarWhatsapp(c.env, rep.whatsapp, { tipo: "texto", texto: linhas });
  if (!r.enviado) return c.json({ error: "não consegui enviar pro representante (" + ((r as { motivo?: string }).motivo || "falha") + ")" }, 502);
  await addMsg(c.env, id, "out", "sistema", "sistema", `📤 Contato enviado ao representante *${rep.nome}* (ele vai falar com o cliente pelo número dele).`);
  return c.json({ ok: true, representante: rep.nome });
});

// Foto de perfil do contato (Z-API) — pra mostrar o avatar real na conversa.
// Remover uma conversa do sistema (ex.: grupo em que a Big não está mais). Apaga a
// conversa e as mensagens guardadas dela. Só gestor.
atendimento.post("/:id/excluir", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!ehGestorAtend(u)) return c.json({ error: "sem_acesso" }, 403);
  const id = c.req.param("id");
  // Se for GRUPO, guarda o id na lista de ocultos pra NÃO recriar o card quando chegar nova
  // mensagem (senão ele "voltava" logo depois de excluir).
  const conv = await c.env.DB.prepare("SELECT telefone, estado, origem FROM atend_conversas WHERE id=?").bind(id).first<{ telefone: string; estado: string | null; origem: string | null }>();
  if (conv) {
    const ehGrupo = String(conv.estado) === "grupo" || String(conv.origem) === "grupo" || pareceIdDeGrupo(conv.telefone);
    if (ehGrupo) {
      const gid = digitos(conv.telefone);
      const ocultos = await lerGruposOcultos(c.env);
      if (gid && !ocultos.has(gid)) { ocultos.add(gid); await salvarConfigJson(c.env, "grupos_ocultos", [...ocultos]); }
    }
  }
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM atend_mensagens WHERE conversa_id=?").bind(id),
    c.env.DB.prepare("DELETE FROM atend_conversas WHERE id=?").bind(id),
  ]);
  return c.json({ ok: true });
});
atendimento.get("/:id/foto-perfil", async (c) => {
  const id = c.req.param("id");
  const conv = await c.env.DB.prepare("SELECT telefone, foto_url, foto_em FROM atend_conversas WHERE id=?").bind(id).first<{ telefone: string; foto_url: string | null; foto_em: string | null }>();
  if (!conv) return c.json({ link: null });
  // Já buscamos faz pouco? Devolve o que está em cache (evita bater na Z-API toda vez).
  // Reconsulta só a cada ~7 dias (a foto de perfil quase não muda).
  if (conv.foto_em && (conv.foto_url || "").trim()) {
    const fresco = await c.env.DB.prepare("SELECT (julianday('now') - julianday(?)) < 7 AS ok").bind(conv.foto_em).first<{ ok: number }>().catch(() => null);
    if (fresco?.ok) return c.json({ link: conv.foto_url });  // só usa cache quando JÁ tem foto (vazio re-tenta)
  }
  const cfg = await lerConfig(c.env);
  if (cfg.zapi_ativo !== "1") return c.json({ link: conv.foto_url || null });
  const base = (cfg.zapi_base || "https://api.z-api.io").replace(/\/+$/, "");
  const inst = cfg.zapi_instance || "", token = cfg.zapi_token || "";
  if (!inst || !token) return c.json({ link: conv.foto_url || null });
  const headers: Record<string, string> = {};
  if (cfg.zapi_client_token) headers["Client-Token"] = cfg.zapi_client_token;
  let link: string | null = null;
  let alcancou = false;   // conseguimos resposta da Z-API? (pra não renovar o cache sem falar com ela)
  try {
    // GRUPO: a Z-API precisa do id com sufixo "-group" também aqui (igual no envio) —
    // sem ele, não devolve a foto do grupo.
    const alvoFoto = pareceIdDeGrupo(conv.telefone) ? (digitos(conv.telefone) + "-group") : digitos(conv.telefone);
    const r = await fetch(`${base}/instances/${inst}/token/${token}/profile-picture?phone=${alvoFoto}`, { headers, signal: AbortSignal.timeout(8000) });
    if (r.ok) { alcancou = true; const d = await r.json().catch(() => ({})) as { link?: string; imgUrl?: string }; link = d?.link || d?.imgUrl || null; }
  } catch { /* rede: não alcançou — mantém o que tinha */ }
  // Veio um link NOVO? Baixa a imagem pro NOSSO R2 e usa uma URL estável — a URL do WhatsApp
  // (pps.whatsapp.net) EXPIRA e a foto sumiria sozinha depois de um tempo.
  let estavel: string | null = null;
  if (link) { const origin = new URL(c.req.url).origin; estavel = (await guardarMidiaExterna(c.env, origin, link, "jpg")) || null; }
  // NUNCA apaga uma foto boa por causa de uma resposta vazia/erro momentâneo: se não conseguimos
  // uma foto nova, mantém a que já tínhamos. (Era isso que fazia "sumir e voltar".)
  const final = estavel || conv.foto_url || null;
  // Só renova o cache de 7 dias quando REALMENTE falamos com a Z-API; se deu erro de rede, deixa
  // foto_em como estava pra tentar de novo na próxima em vez de esperar 7 dias.
  if (alcancou) await c.env.DB.prepare("UPDATE atend_conversas SET foto_url=?, foto_em=datetime('now') WHERE id=?").bind(final, id).run().catch(() => {});
  return c.json({ link: final });
});

// Mover um card pra outra coluna (arrastar) — grava a coluna manual.
atendimento.post("/:id/coluna", async (c) => {
  const gP = await exigirFuncao(c, "crm.mover"); if ("erro" in gP) return gP.erro;
  const id = c.req.param("id");
  const gA = await guardConversa(c, id);
  if ("erro" in gA) return gA.erro;
  const b = await c.req.json<{ coluna?: string }>().catch(() => ({}) as Record<string, string>);
  const coluna = String(b.coluna ?? "").trim() || null;
  // Mover À MÃO pra "Finalizado" = ENCERRAR de verdade (marca encerrado_em). Sem isto, a regra que
  // traz "cliente esperando" de volta pra Triagem atropelava e o card não ficava em Finalizado.
  // (Não manda despedida — é só organização; o botão "Encerrar" é que avisa o cliente.)
  // Mover pra QUALQUER OUTRA coluna reabre (limpa encerrado_em), pra o card voltar a ficar ativo lá.
  const finalizar = coluna === "finalizado" ? 1 : 0;
  await c.env.DB.prepare(
    "UPDATE atend_conversas SET coluna_manual=?, encerrado_em = CASE WHEN ?=1 THEN datetime('now') ELSE NULL END, atualizado_em=datetime('now') WHERE id=?"
  ).bind(coluna, finalizar, id).run();
  // Mover à mão = o atendente decidiu a coluna. Tira o card da lista de "transferidos" (pendente de
  // pickup); senão a regra do transferido forçava o card de volta pra "Aguardando" e ele "voltava
  // sozinho" logo depois de você arrastar pra "Em atendimento". (Igual ao /enviar, que também limpa.)
  try {
    const cfgT = await lerConfig(c.env);
    const tr = (() => { try { const a = JSON.parse(cfgT.atend_transferidos || "[]"); return Array.isArray(a) ? a.map(String) : []; } catch { return [] as string[]; } })();
    if (tr.includes(id)) await salvarConfigJson(c.env, "atend_transferidos", tr.filter((x) => x !== id));
  } catch { /* ok */ }
  return c.json({ ok: true });
});

// ETAPA 6 — NOTIFICAÇÕES INDIVIDUAIS DO CRM (pop-up "seu cliente fez um pedido").
// Só devolve/afeta as notificações DO PRÓPRIO usuário logado (segurança no servidor; nunca
// confia em filtro visual). ?hist=1 inclui as já vistas (histórico simples).
atendimento.get("/crm-notificacoes", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  // INTERRUPTOR "crm_popup_ativo": desligado (padrão) → não exibe nada (lista vazia). Não apaga
  // o que já existe; só deixa de mostrar. Validação no SERVIDOR, não só na interface.
  if (!(await flagLigado(c.env, FLAG_CRM_POPUP))) return c.json({ agora: new Date().toISOString(), notificacoes: [] });
  const hist = c.req.query("hist") === "1";
  const sql = hist
    ? "SELECT id, pedido_id, cliente_id, numero_erp, cliente_nome, representante, valor_total, pecas, recebido_em, criado_em, visto_em FROM crm_notificacoes WHERE usuario_id=? ORDER BY criado_em DESC, rowid DESC LIMIT 50"
    : "SELECT id, pedido_id, cliente_id, numero_erp, cliente_nome, representante, valor_total, pecas, recebido_em, criado_em FROM crm_notificacoes WHERE usuario_id=? AND visto_em IS NULL ORDER BY criado_em DESC, rowid DESC LIMIT 20";
  const { results } = await c.env.DB.prepare(sql).bind(u.id).all().catch(() => ({ results: [] as unknown[] }));
  return c.json({ agora: new Date().toISOString(), notificacoes: results || [] });
});
// Marca UMA notificação como vista — só se for do próprio usuário (ownership no WHERE).
atendimento.post("/crm-notificacoes/visto", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  const b = await c.req.json().catch(() => ({})) as { id?: string };
  const id = String(b.id || "").trim();
  if (!id) return c.json({ error: "faltam_dados" }, 400);
  await c.env.DB.prepare("UPDATE crm_notificacoes SET visto_em=datetime('now') WHERE id=? AND usuario_id=? AND visto_em IS NULL").bind(id, u.id).run();
  return c.json({ ok: true });
});

// Diagnóstico do webhook (última chamada recebida + estado dos interruptores).
atendimento.get("/webhook-debug", async (c) => {
  const cfg = await lerConfig(c.env);
  let ultimo: unknown = null;
  try { ultimo = JSON.parse(cfg.webhook_ultimo || "null"); } catch { ultimo = cfg.webhook_ultimo || null; }
  let ultimoStatus: unknown = null;
  try { ultimoStatus = JSON.parse(cfg.webhook_status_ultimo || "null"); } catch { ultimoStatus = cfg.webhook_status_ultimo || null; }
  let ultimoSend: unknown = null;
  try { ultimoSend = JSON.parse(cfg.webhook_send_ultimo || "null"); } catch { ultimoSend = cfg.webhook_send_ultimo || null; }
  // Quando chegou o último callback de STATUS (pra saber se a Z-API está mandando os ✓✓).
  const stAt = await c.env.DB.prepare("SELECT atualizado_em FROM config WHERE chave='webhook_status_ultimo'").first<{ atualizado_em: string }>().catch(() => null);
  return c.json({
    atendimento_ativo: cfg.atendimento_ativo === "1",
    atendimento_ia: cfg.atendimento_ia === "1",
    zapi_ativo: cfg.zapi_ativo === "1",
    equipe_numeros: cfg.equipe_numeros || "",
    ultimo_webhook: ultimo,
    ultimo_status: ultimoStatus,           // último callback de entrega/leitura (✓✓) + se casou
    ultimo_status_em: stAt?.atualizado_em || null,
    ultimo_send: ultimoSend,               // ids que a Z-API devolveu no ÚLTIMO envio (pra comparar)
  });
});

// Diagnóstico de um card: mostra o dado REAL (coluna_manual/estado/encerrado) + a coluna calculada.
// Abra no navegador: /api/atendimento/debug-card?q=marcio  (ou ?q=98240)
atendimento.get("/debug-card", async (c) => {
  const q = String(c.req.query("q") || "").trim();
  if (!q) return c.json({ erro: "passe ?q=nome ou parte do telefone" });
  const dig = q.replace(/\D/g, "");
  const { results } = await c.env.DB.prepare(
    `SELECT id, telefone, lid, nome, contato_nome, estado, coluna_manual, encerrado_em, responsavel, ultima_in_em, ultima_out_em, origem, tipo, atualizado_em
       FROM atend_conversas
      WHERE nome LIKE '%'||?||'%' OR contato_nome LIKE '%'||?||'%' OR (?<>'' AND telefone LIKE '%'||?||'%')
      ORDER BY atualizado_em DESC LIMIT 20`
  ).bind(q, q, dig, dig).all<Record<string, unknown>>().catch(() => ({ results: [] as Record<string, unknown>[] }));
  const cols = await lerColunasAtend(c.env);
  const validos = new Set(cols.map((x) => x.id));
  const cards = (results || []).map((r) => {
    const manual = r.coluna_manual && validos.has(String(r.coluna_manual)) ? String(r.coluna_manual) : null;
    return { ...r, _manual_valido: manual, _coluna_calculada: manual || colunaAtendimento(r) };
  });
  return c.json({ total: cards.length, duplicados_mesmo_nucleo: cards.length > 1, cards });
});
// Diagnóstico: lista TODAS as mensagens agendadas (atend_agendamentos) e, pra cada uma, o motivo de
// aparecer ou sumir do quadro. Abra no navegador: /api/atendimento/debug-agendas
atendimento.get("/debug-agendas", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT a.id AS ag_id, a.conversa_id, a.quando, a.enviado, a.mensagem,
            co.id AS conv_id, co.nome, co.contato_nome, co.origem, co.ultima_in_em, co.encerrado_em, co.coluna_manual, co.responsavel
       FROM atend_agendamentos a LEFT JOIN atend_conversas co ON co.id = a.conversa_id
      ORDER BY a.quando ASC`
  ).all<Record<string, unknown>>().catch(() => ({ results: [] as Record<string, unknown>[] }));
  const agora = Date.now();
  const agendas = (results || []).map((r) => {
    const orfao = r.conv_id == null;                       // agendamento sem conversa (foi apagada?)
    const respondeu = !!r.ultima_in_em;
    const encerrado = !!r.encerrado_em;
    const origem = (r.origem as string) ?? null;
    const escondidaPorProspec = !orfao && !respondeu && ["catalogo", "reativacao", "campanha"].includes(origem || "");
    let motivo = "deve aparecer no follow-up";
    if (orfao) motivo = "❌ a CONVERSA não existe mais (agendamento órfão)";
    else if (encerrado) motivo = "❌ conversa ENCERRADA → vai pra Finalizado, não follow-up";
    else if (r.coluna_manual === "montando-pedido" || r.coluna_manual === "aguardando-setor") motivo = "⚠️ presa em " + r.coluna_manual + " (trava de trabalho)";
    return {
      conversa: (r.nome as string) || (r.contato_nome as string) || (orfao ? "(conversa apagada)" : "(sem nome)"),
      quando: new Date(Number(r.quando)).toLocaleString("pt-BR"),
      ja_passou_da_hora: Number(r.quando) < agora,
      enviado: !!r.enviado,
      origem, respondeu, encerrado,
      coluna_manual: r.coluna_manual ?? null,
      responsavel: r.responsavel ?? null,
      escondida_por_prospeccao_sem_resposta: escondidaPorProspec,
      motivo,
      mensagem: r.mensagem ? String(r.mensagem).slice(0, 60) : "(saudação automática da IA)",
    };
  });
  // Campanhas (todas) — pra ver se a campanha agendada foi salva e o estado dela.
  const camps = await c.env.DB.prepare(
    `SELECT c.id, c.nome, c.status, c.iniciar_em, c.criado_em, c.ultimo_envio_em,
        (SELECT COUNT(*) FROM atend_campanha_alvos a WHERE a.campanha_id=c.id) AS total,
        (SELECT COUNT(*) FROM atend_campanha_alvos a WHERE a.campanha_id=c.id AND a.status='enviado') AS enviados,
        (SELECT COUNT(*) FROM atend_campanha_alvos a WHERE a.campanha_id=c.id AND a.status='pendente') AS pendentes,
        (SELECT COUNT(*) FROM atend_campanha_alvos a WHERE a.campanha_id=c.id AND a.status='falhou') AS falhas
       FROM atend_campanhas c ORDER BY c.criado_em DESC LIMIT 50`
  ).all<Record<string, unknown>>().catch(() => ({ results: [] as Record<string, unknown>[] }));
  return c.json({
    total_agendas: agendas.length, agora: new Date(agora).toLocaleString("pt-BR"),
    total_campanhas: (camps.results || []).length, campanhas: camps.results || [],
    agendas,
  });
});
// ── CAMPANHAS (envio em massa aos poucos) ─────────────────────────────────────────
atendimento.get("/campanhas", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "nao_logado" }, 401);
  const { results } = await c.env.DB.prepare(
    `SELECT c.id, c.nome, c.mensagem, c.intervalo_seg, c.status, c.criado_em, c.ultimo_envio_em, c.iniciar_em, c.no_quadro,
       c.arquivo_url, c.arquivo_tipo, c.arquivo_nome, c.arquivo_ext,
       (SELECT COUNT(*) FROM atend_campanha_alvos a WHERE a.campanha_id=c.id) AS total,
       (SELECT COUNT(*) FROM atend_campanha_alvos a WHERE a.campanha_id=c.id AND a.status='enviado') AS enviados,
       (SELECT COUNT(*) FROM atend_campanha_alvos a WHERE a.campanha_id=c.id AND a.status='pendente') AS pendentes,
       (SELECT COUNT(*) FROM atend_campanha_alvos a WHERE a.campanha_id=c.id AND a.status='falhou') AS falhas
     FROM atend_campanhas c ORDER BY c.criado_em DESC LIMIT 50`
  ).all().catch(() => ({ results: [] as unknown[] }));
  return c.json(results);
});
// Liga/desliga "Trazer pro quadro": quando ligado, os contatos que receberam esta campanha
// aparecem na coluna "Campanhas" do Atendimento (mesmo sem responder) pra acompanhamento.
atendimento.post("/campanhas/:id/quadro", async (c) => {
  const b = await c.req.json<{ mostrar?: boolean }>().catch(() => ({}) as { mostrar?: boolean });
  await c.env.DB.prepare("UPDATE atend_campanhas SET no_quadro=? WHERE id=?").bind(b.mostrar ? 1 : 0, c.req.param("id")).run();
  return c.json({ ok: true, no_quadro: b.mostrar ? 1 : 0 });
});
// Alvos de uma campanha — pra REUSAR a mesma lista noutra campanha (mudando texto/foto).
atendimento.get("/campanhas/:id/alvos", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT telefone, nome FROM atend_campanha_alvos WHERE campanha_id=? ORDER BY rowid"
  ).bind(c.req.param("id")).all<{ telefone: string; nome: string | null }>().catch(() => ({ results: [] as { telefone: string; nome: string | null }[] }));
  return c.json({ alvos: results || [] });
});
// Lista DETALHADA de uma campanha: cada contato com o status do envio e se JÁ RESPONDEU.
// "respondeu" = a conversa desse telefone tem alguma mensagem de entrada (mesmo critério do quadro).
// Casa o telefone pelos últimos 11 dígitos pra não perder por causa do 55/9º dígito.
atendimento.get("/campanhas/:id/lista", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT a.nome, a.telefone, a.status, a.enviado_em, a.motivo,
        (SELECT co.ultima_in_em FROM atend_conversas co
           WHERE co.telefone = a.telefone OR co.telefone LIKE '%'||substr(a.telefone,-11)
           ORDER BY (co.ultima_in_em IS NOT NULL) DESC LIMIT 1) AS ultima_in_em
       FROM atend_campanha_alvos a WHERE a.campanha_id=? ORDER BY a.rowid`
  ).bind(c.req.param("id")).all<Record<string, unknown>>().catch(() => ({ results: [] as Record<string, unknown>[] }));
  const contatos = (results || []).map((r) => ({
    nome: (r.nome as string) || null,
    telefone: r.telefone as string,
    status: (r.status as string) || "pendente",
    respondeu: !!r.ultima_in_em,
    motivo: (r.motivo as string) || null,
  }));
  return c.json({ contatos, responderam: contatos.filter((x) => x.respondeu).length });
});
// Upload de um anexo (foto/arquivo) pra usar na campanha. Salva no R2 e devolve a URL + tipo.
atendimento.post("/campanhas/upload", async (c) => {
  const form = await c.req.formData().catch(() => null);
  const entry = form?.get("file");
  if (!entry || typeof entry === "string") return c.json({ error: "arquivo é obrigatório" }, 400);
  const file = entry as Blob & { name?: string };
  if (file.size === 0) return c.json({ error: "arquivo vazio" }, 400);
  if (file.size > 40 * 1024 * 1024) return c.json({ error: "arquivo muito grande (máx. 40MB)" }, 400);
  const nomeArq = (file.name || "arquivo").slice(0, 120);
  const ext = (nomeArq.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin";
  const ct = file.type || CT_POR_EXT[ext] || "application/octet-stream";
  const tipo = ct.startsWith("image/") ? "imagem" : ct.startsWith("audio/") ? "audio" : "arquivo";
  const nome = `${uid()}.${ext}`;
  try { await c.env.BUCKET.put(`atend/${nome}`, await file.arrayBuffer(), { httpMetadata: { contentType: ct } }); }
  catch (e) { return c.json({ error: "não consegui salvar (" + String((e as Error)?.message || e).slice(0, 100) + ")" }, 500); }
  return c.json({ ok: true, url: `${new URL(c.req.url).origin}/api/atendimento/arquivo/${nome}`, tipo, nome: nomeArq, ext });
});
atendimento.post("/campanhas", async (c) => {
  const gP = await exigirFuncao(c, "crm.campanha"); if ("erro" in gP) return gP.erro;
  const b = await c.req.json<{ nome?: string; mensagem?: string; intervalo_seg?: number; alvos?: { telefone: string; nome?: string }[]; rascunho?: boolean; iniciar_em?: number; arquivo_url?: string; arquivo_tipo?: string; arquivo_nome?: string; arquivo_ext?: string }>().catch(() => ({}) as Record<string, never>);
  const mensagem = String(b.mensagem ?? "").trim();
  const arqUrl = String(b.arquivo_url ?? "").trim();
  if (!mensagem && !arqUrl) return c.json({ error: "escreva a mensagem ou anexe um arquivo" }, 400);
  const vistos = new Set<string>();
  const alvos = (Array.isArray(b.alvos) ? b.alvos : [])
    .map((a) => ({ telefone: digitos(a.telefone), nome: String(a.nome ?? "").slice(0, 80) }))
    .filter((a) => a.telefone.length >= 10 && !vistos.has(a.telefone.slice(-11)) && (vistos.add(a.telefone.slice(-11)), true));
  if (!alvos.length) return c.json({ error: "escolha pelo menos um contato válido" }, 400);
  const id = uid();
  const intervalo = Math.max(15, Number(b.intervalo_seg) || 40);
  // rascunho=true → entra PAUSADA (salva sem enviar). É só clicar em "Ativar" quando quiser disparar.
  const status = b.rascunho ? "pausada" : "ativa";
  const arqTipo = ["imagem", "audio", "arquivo"].includes(String(b.arquivo_tipo)) ? String(b.arquivo_tipo) : (arqUrl ? "arquivo" : null);
  // Agendar início: converte o timestamp (ms) do navegador pra UTC 'YYYY-MM-DD HH:MM:SS'. Só vale se
  // for FUTURO (senão começa já). Enquanto não chegar a hora, o cron pula a campanha.
  const iniMs = Number(b.iniciar_em) || 0;
  const iniciarEm = iniMs > Date.now() + 30000 ? new Date(iniMs).toISOString().slice(0, 19).replace("T", " ") : null;
  await c.env.DB.prepare("INSERT INTO atend_campanhas (id, nome, mensagem, intervalo_seg, status, iniciar_em, arquivo_url, arquivo_tipo, arquivo_nome, arquivo_ext) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(id, String(b.nome ?? "").slice(0, 80) || null, mensagem, intervalo, status, iniciarEm, arqUrl || null, arqTipo, String(b.arquivo_nome ?? "").slice(0, 120) || null, String(b.arquivo_ext ?? "").slice(0, 8) || null).run();
  const stmts = alvos.map((a) => c.env.DB.prepare("INSERT INTO atend_campanha_alvos (id, campanha_id, telefone, nome) VALUES (?, ?, ?, ?)").bind(uid(), id, a.telefone, a.nome || null));
  for (let i = 0; i < stmts.length; i += 50) await c.env.DB.batch(stmts.slice(i, i + 50));
  return c.json({ ok: true, id, total: alvos.length });
});
atendimento.post("/campanhas/:id/status", async (c) => {
  const b = await c.req.json<{ status?: string }>().catch(() => ({}) as Record<string, string>);
  const st = ["ativa", "pausada", "concluida"].includes(String(b.status)) ? String(b.status) : "";
  if (!st) return c.json({ error: "status inválido" }, 400);
  await c.env.DB.prepare("UPDATE atend_campanhas SET status=? WHERE id=?").bind(st, c.req.param("id")).run();
  return c.json({ ok: true });
});
// EDITAR uma campanha (texto/foto/nome/intervalo). NÃO mexe na lista de contatos.
atendimento.post("/campanhas/:id/editar", async (c) => {
  const id = c.req.param("id");
  const b = await c.req.json<{ nome?: string; mensagem?: string; intervalo_seg?: number; arquivo_url?: string; arquivo_tipo?: string; arquivo_nome?: string; arquivo_ext?: string }>().catch(() => ({} as Record<string, never>));
  const camp = await c.env.DB.prepare("SELECT id FROM atend_campanhas WHERE id=?").bind(id).first();
  if (!camp) return c.json({ error: "campanha não encontrada" }, 404);
  const mensagem = String(b.mensagem ?? "").trim();
  const arqUrl = String(b.arquivo_url ?? "").trim();
  if (!mensagem && !arqUrl) return c.json({ error: "escreva a mensagem ou anexe um arquivo" }, 400);
  const arqTipo = ["imagem", "audio", "arquivo"].includes(String(b.arquivo_tipo)) ? String(b.arquivo_tipo) : (arqUrl ? "arquivo" : null);
  await c.env.DB.prepare("UPDATE atend_campanhas SET nome=?, mensagem=?, intervalo_seg=?, arquivo_url=?, arquivo_tipo=?, arquivo_nome=?, arquivo_ext=? WHERE id=?")
    .bind(String(b.nome ?? "").slice(0, 80) || null, mensagem, Math.max(15, Number(b.intervalo_seg) || 40), arqUrl || null, arqTipo, String(b.arquivo_nome ?? "").slice(0, 120) || null, String(b.arquivo_ext ?? "").slice(0, 8) || null, id).run();
  return c.json({ ok: true });
});
// Telefones que JÁ estão em alguma campanha — pra sinalizar na hora de montar uma campanha nova.
atendimento.get("/campanhas/em-campanha", async (c) => {
  // Traz por telefone a campanha MAIS RECENTE em que ele entrou + a data (pra mostrar qual e quando).
  const { results } = await c.env.DB.prepare(
    `SELECT a.telefone AS telefone, c.nome AS campanha, COALESCE(a.enviado_em, c.criado_em) AS data
       FROM atend_campanha_alvos a JOIN atend_campanhas c ON c.id = a.campanha_id
      ORDER BY COALESCE(a.enviado_em, c.criado_em) DESC`
  ).all<{ telefone: string; campanha: string | null; data: string | null }>().catch(() => ({ results: [] as { telefone: string; campanha: string | null; data: string | null }[] }));
  const vistos = new Set<string>(); const detalhes: { telefone: string; campanha: string; data: string | null }[] = [];
  for (const r of results || []) { if (!r.telefone || vistos.has(r.telefone)) continue; vistos.add(r.telefone); detalhes.push({ telefone: r.telefone, campanha: r.campanha || "Campanha", data: r.data || null }); }
  return c.json({ telefones: [...vistos], detalhes });
});
// FONTE CATÁLOGO: lista de quem VISUALIZOU o catálogo (log de atividade bt-atividade), pronta pra
// virar campanha. Filtra por período (dias), junta por telefone (mais recente), resolve o nome do
// vendedor e JÁ TIRA bloqueados e descadastrados (opt-out). Só leitura — não escreve no catálogo.
atendimento.get("/campanhas/fonte-catalogo", async (c) => {
  const cfg = await lerConfig(c.env);
  const url = urlLogAtividade(cfg);
  if (!url) return c.json({ error: "O catálogo ainda não tem o log de atividade configurado (config.catalogo_log_url)." }, 400);
  const dias = Math.min(365, Math.max(1, parseInt(c.req.query("dias") || "60", 10) || 60));
  const desde = Date.now() - dias * 86400000;
  let eventos: Array<Record<string, unknown>> = [];
  try {
    const resp = await buscarLogAtividade(c.env, url);
    if (!resp.ok) return c.json({ error: `Não consegui ler o log do catálogo (HTTP ${resp.status}).` }, 502);
    const dados = await resp.json<{ eventos?: Array<Record<string, unknown>> }>();
    eventos = Array.isArray(dados?.eventos) ? dados.eventos : [];
  } catch (e) { return c.json({ error: "Erro ao ler o log do catálogo: " + String((e as Error)?.message || e).slice(0, 120) }, 502); }
  // repId → repNome (representantes cadastrados no catálogo + eventos "envio" que já trazem o nome).
  const repMap = new Map<string, string>();
  try {
    const cat = await catalogoExterno();
    const reps = (cat as { representantes?: unknown }).representantes;
    if (Array.isArray(reps)) for (const r of reps as Record<string, unknown>[]) {
      const rid = String(r?.repId ?? r?.id ?? r?.codigo ?? "").trim();
      const rnome = String(r?.nome ?? r?.name ?? r?.repNome ?? "").trim();
      if (rid && rnome) repMap.set(rid, rnome);
    }
  } catch { /* sem catálogo agora → cai no mapa por eventos */ }
  for (const e of eventos) { const rid = String(e.repId ?? ""); const rnome = String(e.repNome ?? "").trim(); if (rid && rnome) repMap.set(rid, rnome); }
  // Bloqueados (uma consulta só) — núcleo DDD+8 → não bater no banco por contato.
  const bloqSet = new Set<string>();
  try {
    const { results } = await c.env.DB.prepare(`SELECT ${LIMPA_WPP} AS w FROM clientes WHERE COALESCE(bloqueado,0)=1`).all<{ w: string }>();
    for (const r of (results || [])) { const n = String(r.w || "").replace(/\D/g, "").replace(/^55/, "").slice(-8); if (n.length >= 8) bloqSet.add(n); }
  } catch { /* segue sem a lista */ }
  // Só eventos de VISUALIZAÇÃO do cliente (não "envio" nosso, não "rep_acesso" do vendedor).
  const VER = new Set(["acesso", "abertura", "download", "visualizacao", "view"]);
  const porTel = new Map<string, { telefone: string; nome: string; regiao: string; rep: string; ts: number }>();
  for (const e of eventos) {
    if (!VER.has(String(e.tipo ?? "").trim().toLowerCase())) continue;
    const ts = Number(e.ts ?? 0);
    if (ts && ts < desde) continue;
    let dig = String(e.telefone ?? e.clienteTel ?? "").replace(/\D/g, "");
    if (!dig) continue;
    if (dig.length >= 10 && dig.length <= 11) dig = "55" + dig;   // sem DDI → assume Brasil
    const nuc = dig.replace(/^55/, "").slice(-8);
    if (nuc.length < 8) continue;
    const rep = String(e.repNome ?? "").trim() || repMap.get(String(e.repId ?? "")) || "";
    const nome = String(e.loja ?? e.clienteNome ?? "").trim().slice(0, 80);
    const regiao = String(e.regiao ?? "").trim();
    const cur = porTel.get(nuc);
    if (!cur || ts > cur.ts) porTel.set(nuc, { telefone: dig, nome: nome || cur?.nome || "", regiao: regiao || cur?.regiao || "", rep: rep || cur?.rep || "", ts });
    else { if (!cur.nome && nome) cur.nome = nome; if (!cur.rep && rep) cur.rep = rep; if (!cur.regiao && regiao) cur.regiao = regiao; }
  }
  const viewers: Array<{ telefone: string; nome: string; regiao: string; rep: string; ts: number }> = [];
  let bloqueados = 0, optout = 0;
  for (const v of porTel.values()) {
    const nuc = v.telefone.replace(/^55/, "").slice(-8);
    if (estaOptout(cfg, v.telefone)) { optout++; continue; }
    if (bloqSet.has(nuc)) { bloqueados++; continue; }
    viewers.push(v);
  }
  viewers.sort((a, b) => b.ts - a.ts);
  return c.json({ viewers, total: viewers.length, bloqueados, optout, dias });
});
// DISPARAR AGORA: manda JÁ a próxima mensagem pendente (o resto segue no cron, aos poucos).
// Serve pra não esperar o cron de 5 min e pra DIAGNOSTICAR (devolve o motivo se falhar).
atendimento.post("/campanhas/:id/disparar", async (c) => {
  const id = c.req.param("id");
  const cfg = await lerConfig(c.env);
  if (cfg.zapi_ativo !== "1") return c.json({ ok: false, motivo: "WhatsApp desconectado (Z-API desligado nas configurações)." });
  const camp = await c.env.DB.prepare("SELECT id, mensagem, arquivo_url, arquivo_tipo, arquivo_nome, arquivo_ext, status FROM atend_campanhas WHERE id=?")
    .bind(id).first<{ id: string; mensagem: string; arquivo_url: string | null; arquivo_tipo: string | null; arquivo_nome: string | null; arquivo_ext: string | null; status: string }>();
  if (!camp) return c.json({ error: "campanha não encontrada" }, 404);
  if (camp.status !== "ativa") await c.env.DB.prepare("UPDATE atend_campanhas SET status='ativa' WHERE id=?").bind(id).run();
  const alvo = await c.env.DB.prepare("SELECT id, telefone FROM atend_campanha_alvos WHERE campanha_id=? AND status='pendente' ORDER BY rowid LIMIT 1")
    .bind(id).first<{ id: string; telefone: string }>();
  if (!alvo) { await c.env.DB.prepare("UPDATE atend_campanhas SET status='concluida' WHERE id=?").bind(id).run(); return c.json({ ok: true, enviado: false, motivo: "não há contatos pendentes (campanha concluída)." }); }
  // OPT-OUT: descadastrado não recebe — marca e pede pra clicar de novo (vai pro próximo pendente).
  if (estaOptout(cfg, alvo.telefone)) {
    await c.env.DB.prepare("UPDATE atend_campanha_alvos SET status='optout', motivo='descadastrado', enviado_em=datetime('now') WHERE id=?").bind(alvo.id).run();
    return c.json({ ok: true, enviado: false, motivo: "contato descadastrado (pulado) — clique de novo para o próximo." });
  }
  const ehImagem = camp.arquivo_tipo === "imagem", ehAudio = camp.arquivo_tipo === "audio";
  let r: { enviado: boolean; messageId?: string | null; motivo?: string };
  if (camp.arquivo_url) {
    r = await enviarMidiaZapi(c.env, alvo.telefone, { url: camp.arquivo_url, ehImagem, ehAudio, ext: camp.arquivo_ext || "bin", fileName: camp.arquivo_nome || `arquivo.${camp.arquivo_ext || "bin"}`, caption: ehImagem ? (camp.mensagem || "") : "" });
    if (r.enviado && camp.mensagem && !ehImagem) await enviarWhatsapp(c.env, alvo.telefone, { tipo: "texto", texto: camp.mensagem }).catch(() => ({}));
  } else {
    r = await enviarWhatsapp(c.env, alvo.telefone, { tipo: "texto", texto: camp.mensagem });
  }
  const stAlvo = r.enviado ? "enviado" : (r.motivo === "cliente-bloqueado" ? "bloqueado" : "falhou");
  if (r.enviado) await registrarEnvioNaConversa(c.env, alvo.telefone, camp.mensagem || `📎 ${camp.arquivo_nome || "arquivo"}`, r.messageId ?? null, "Campanha", camp.arquivo_url || "");
  await c.env.DB.prepare("UPDATE atend_campanha_alvos SET status=?, motivo=?, enviado_em=datetime('now') WHERE id=?").bind(stAlvo, r.motivo || null, alvo.id).run();
  await c.env.DB.prepare("UPDATE atend_campanhas SET ultimo_envio_em=datetime('now') WHERE id=?").bind(id).run();
  return c.json({ ok: true, enviado: r.enviado, motivo: r.motivo || "" });
});

// ── POSTAGENS EM GRUPO (lojista / pessoa física) ─────────────────────────────────
// A Big posta no grupo (na hora, agendado ou recorrente) com um LINK "chamar no privado"
// (wa.me do número da Big). Ideia: ninguém conversa no grupo — quem quer comprar clica no
// link e cai no privado (CRM → IA/vendedor). A Big NUNCA "conversa" dentro do grupo.
type GrupoPost = { id: string; grupo_id: string; grupo_nome: string | null; mensagem: string; com_link: number; link_texto: string | null; arquivo_url: string | null; arquivo_tipo: string | null; arquivo_nome: string | null; arquivo_ext: string | null; quando: string | null; recorrencia: string; dia_semana: number | null; hora: string | null; ativo: number; ultimo_envio_em: string | null };
// Número da Big em formato internacional (pro link wa.me). Vazio se não souber ainda.
function numeroBigWa(cfg: Record<string, string>): string {
  const d = digitos(cfg.numero_whatsapp || "");
  if (d.length < 10) return "";
  return d.length <= 11 ? "55" + d : d;   // sem DDI → assume Brasil
}
// Monta o texto do post: mensagem + (opcional) bloco "chamar no privado" com o link wa.me.
function montarTextoGrupo(mensagem: string, comLink: boolean, linkTexto: string, numeroBig: string): string {
  let txt = String(mensagem || "").trim();
  if (comLink && numeroBig) {
    const pre = String(linkTexto || "").trim() || "Oi! Vi no grupo e quero atendimento 💛";
    const link = `https://wa.me/${numeroBig}?text=${encodeURIComponent(pre)}`;
    txt += (txt ? "\n\n" : "") + `━━━━━━━━━━━━━\n🛒 *Quer comprar ou tirar dúvida?* Fale com a gente no *privado* 👇\n${link}`;
  }
  return txt;
}
// Envia UM post pro grupo (texto ou mídia + texto). Não bloqueia por "cliente bloqueado"
// (grupo não é cliente). Devolve se foi enviado.
async function enviarPostGrupo(env: Env, cfg: Record<string, string>, post: Pick<GrupoPost, "grupo_id" | "mensagem" | "com_link" | "link_texto" | "arquivo_url" | "arquivo_tipo" | "arquivo_nome" | "arquivo_ext">): Promise<{ enviado: boolean; motivo?: string }> {
  const grupo = digitos(post.grupo_id);
  if (!grupo) return { enviado: false, motivo: "sem-grupo" };
  const texto = montarTextoGrupo(post.mensagem, post.com_link === 1, post.link_texto || "", numeroBigWa(cfg));
  // Grava a postagem no histórico do GRUPO (no CRM), com o messageId da Z-API, pra você ver o que foi
  // postado (autor "campanha" = não conta como atendimento humano nem faz o card piscar).
  const registrar = async (msgId: string | null) => {
    try { const cv = await env.DB.prepare("SELECT id FROM atend_conversas WHERE telefone=?").bind(grupo).first<{ id: string }>(); if (cv) await addMsg(env, cv.id, "out", "campanha", "texto", texto || `📎 ${post.arquivo_nome || "arquivo"}`, { zapId: msgId, arquivoUrl: post.arquivo_url || null }); } catch { /* ok */ }
  };
  if (post.arquivo_url) {
    const ehImagem = post.arquivo_tipo === "imagem", ehAudio = post.arquivo_tipo === "audio";
    let docData: string | undefined;
    if (!ehImagem && !ehAudio) {
      try { const fr = await fetch(post.arquivo_url, { signal: AbortSignal.timeout(15000) }); if (fr.ok) { const buf = await fr.arrayBuffer(); if (buf.byteLength <= 8 * 1024 * 1024) docData = `data:${CT_POR_EXT[post.arquivo_ext || "bin"] || "application/octet-stream"};base64,${abParaBase64(buf)}`; } } catch { docData = undefined; }
    }
    const r = await enviarMidiaZapi(env, grupo, { url: post.arquivo_url, docData, ehImagem, ehAudio, ext: post.arquivo_ext || "bin", fileName: post.arquivo_nome || `arquivo.${post.arquivo_ext || "bin"}`, caption: ehImagem ? texto : "" });
    if (r.enviado && texto && !ehImagem) await enviarWhatsapp(env, grupo, { tipo: "texto", texto }).catch(() => ({}));
    if (r.enviado) await registrar(r.messageId ?? null);
    return { enviado: r.enviado, motivo: r.motivo };
  }
  if (!texto) return { enviado: false, motivo: "vazio" };
  const r = await enviarWhatsapp(env, grupo, { tipo: "texto", texto });
  if (r.enviado) await registrar(r.messageId ?? null);
  return { enviado: r.enviado, motivo: r.motivo };
}
// Lista os grupos disponíveis (conversas na coluna "👥 Grupos").
// Diagnóstico do ÚLTIMO envio (resposta crua da Z-API) — pra descobrir por que um post de grupo
// "disse que enviou" mas não chegou.
atendimento.get("/grupos/diagnostico", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!ehGestorAtend(u)) return c.json({ error: "sem_acesso" }, 403);
  const cfg = await lerConfig(c.env);
  return c.json({ ultimo: cfg.webhook_send_ultimo || "" });
});
atendimento.get("/grupos/lista", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  const { results } = await c.env.DB.prepare(
    "SELECT telefone AS id, COALESCE(NULLIF(nome,''),'Grupo') AS nome FROM atend_conversas WHERE (estado='grupo' OR origem='grupo') AND telefone IS NOT NULL AND (telefone LIKE '120363%' OR length(telefone) >= 19) ORDER BY atualizado_em DESC LIMIT 200"
  ).all<{ id: string; nome: string }>().catch(() => ({ results: [] as { id: string; nome: string }[] }));
  return c.json({ grupos: results || [], numero_big: (await lerConfig(c.env)).numero_whatsapp || "" });
});
// BUSCAR os grupos direto do WhatsApp (Z-API /chats) e registrá-los — útil quando o grupo foi
// criado PELA Big (dona) e ninguém escreveu ainda, então ele nunca gerou webhook pra aparecer.
atendimento.post("/grupos/buscar", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!ehGestorAtend(u)) return c.json({ error: "sem_acesso" }, 403);
  const cfg = await lerConfig(c.env);
  const base = (cfg.zapi_base || "https://api.z-api.io").replace(/\/+$/, "");
  const inst = cfg.zapi_instance || "", token = cfg.zapi_token || "";
  if (!inst || !token) return c.json({ error: "sem-credenciais" }, 400);
  const headers: Record<string, string> = {};
  if (cfg.zapi_client_token) headers["Client-Token"] = cfg.zapi_client_token;
  let achados = 0; const vistos = new Set<string>();
  try {
    for (let page = 1; page <= 6; page++) {
      const resp = await fetch(`${base}/instances/${inst}/token/${token}/chats?page=${page}&pageSize=200`, { headers, signal: AbortSignal.timeout(15000) });
      if (!resp.ok) break;
      const arr = await resp.json().catch(() => []) as Array<Record<string, unknown>>;
      if (!Array.isArray(arr) || !arr.length) break;
      for (const ch of arr) {
        const isG = ch.isGroup === true || ch.isGroup === "true";
        const rawId = String(ch.phone ?? ch.id ?? (ch as { chatId?: unknown }).chatId ?? "");
        const gid = digitos(rawId);
        // Só registra GRUPO de verdade (flag isGroup, @g.us, formato antigo com hífen, ou id 120363…).
        // NÃO registra contato individual @lid (número longo comum) como grupo.
        if (!isG && !/@g\.us/i.test(rawId) && !/-\d{5,}/.test(rawId) && !pareceIdDeGrupo(gid)) continue;
        if (!gid || vistos.has(gid)) continue; vistos.add(gid);
        const nome = String(ch.name ?? (ch as { chatName?: unknown }).chatName ?? (ch as { notify?: unknown }).notify ?? "").trim().slice(0, 80) || "Grupo";
        const existe = await c.env.DB.prepare("SELECT id, nome FROM atend_conversas WHERE telefone=?").bind(gid).first<{ id: string; nome: string | null }>();
        if (existe) {
          if (nome !== "Grupo" && (!existe.nome || existe.nome === "Grupo")) await c.env.DB.prepare("UPDATE atend_conversas SET nome=?, estado='grupo', origem='grupo' WHERE id=?").bind(nome, existe.id).run();
        } else {
          await c.env.DB.prepare("INSERT INTO atend_conversas (id, telefone, estado, origem, tipo, nome, atualizado_em) VALUES (?, ?, 'grupo', 'grupo', 'grupo', ?, datetime('now'))").bind(uid(), gid, nome).run();
          achados++;
        }
      }
      if (arr.length < 200) break;
    }
  } catch { return c.json({ error: "não consegui buscar os grupos agora" }, 502); }
  const { results } = await c.env.DB.prepare(
    "SELECT telefone AS id, COALESCE(NULLIF(nome,''),'Grupo') AS nome FROM atend_conversas WHERE (estado='grupo' OR origem='grupo') AND telefone IS NOT NULL AND (telefone LIKE '120363%' OR length(telefone) >= 19) ORDER BY atualizado_em DESC LIMIT 200"
  ).all<{ id: string; nome: string }>().catch(() => ({ results: [] as { id: string; nome: string }[] }));
  return c.json({ ok: true, achados, grupos: results || [] });
});
// POSTAR AGORA em um ou mais grupos.
atendimento.post("/grupos/postar", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!ehGestorAtend(u)) return c.json({ error: "sem_acesso" }, 403);
  const b = await c.req.json<{ grupos?: { id: string; nome?: string }[]; mensagem?: string; comLink?: boolean; linkTexto?: string; arquivo_url?: string; arquivo_tipo?: string; arquivo_nome?: string; arquivo_ext?: string }>().catch(() => ({} as Record<string, never>));
  const grupos = Array.isArray(b.grupos) ? b.grupos.filter((g) => g && g.id) : [];
  if (!grupos.length) return c.json({ error: "escolha ao menos um grupo" }, 400);
  if (!String(b.mensagem ?? "").trim() && !b.arquivo_url) return c.json({ error: "escreva a mensagem ou anexe um arquivo" }, 400);
  const cfg = await lerConfig(c.env);
  let enviados = 0; const falhas: string[] = [];
  for (const g of grupos) {
    const r = await enviarPostGrupo(c.env, cfg, { grupo_id: g.id, mensagem: String(b.mensagem ?? ""), com_link: b.comLink === false ? 0 : 1, link_texto: b.linkTexto || null, arquivo_url: b.arquivo_url || null, arquivo_tipo: b.arquivo_tipo || null, arquivo_nome: b.arquivo_nome || null, arquivo_ext: b.arquivo_ext || null });
    if (r.enviado) enviados++; else falhas.push((g.nome || g.id) + (r.motivo ? `: ${r.motivo}` : ""));
  }
  return c.json({ ok: true, enviados, falhas });
});
// AGENDAR um post (uma vez OU recorrente) em um ou mais grupos.
atendimento.post("/grupos/agendar", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!ehGestorAtend(u)) return c.json({ error: "sem_acesso" }, 403);
  const b = await c.req.json<{ grupos?: { id: string; nome?: string }[]; mensagem?: string; comLink?: boolean; linkTexto?: string; arquivo_url?: string; arquivo_tipo?: string; arquivo_nome?: string; arquivo_ext?: string; quando?: number; recorrencia?: string; dia_semana?: number; hora?: string }>().catch(() => ({} as Record<string, never>));
  const grupos = Array.isArray(b.grupos) ? b.grupos.filter((g) => g && g.id) : [];
  if (!grupos.length) return c.json({ error: "escolha ao menos um grupo" }, 400);
  if (!String(b.mensagem ?? "").trim() && !b.arquivo_url) return c.json({ error: "escreva a mensagem ou anexe um arquivo" }, 400);
  const rec = ["diaria", "semanal"].includes(String(b.recorrencia)) ? String(b.recorrencia) : "nenhuma";
  let quandoIso: string | null = null;
  if (rec === "nenhuma") {
    if (!b.quando || Number(b.quando) <= Date.now()) return c.json({ error: "escolha uma data/hora futura" }, 400);
    quandoIso = new Date(Number(b.quando)).toISOString().slice(0, 19).replace("T", " ");
  }
  const hora = rec !== "nenhuma" ? String(b.hora || "09:00").slice(0, 5) : null;
  const diaSem = rec === "semanal" ? (Number.isInteger(b.dia_semana) ? Number(b.dia_semana) : 1) : null;
  // Recorrente: se o horário de hoje JÁ passou (no dia certo), começa só na próxima ocorrência
  // (marca ultimo_envio_em = agora pra não disparar de imediato ao criar).
  let ultimoInicial: string | null = null;
  if (rec !== "nenhuma" && hora) {
    const agoraBR = new Date(Date.now() - 3 * 3600e3);
    const hhmm = `${String(agoraBR.getUTCHours()).padStart(2, "0")}:${String(agoraBR.getUTCMinutes()).padStart(2, "0")}`;
    const diaOk = rec === "diaria" || agoraBR.getUTCDay() === diaSem;
    if (diaOk && hhmm >= hora) ultimoInicial = new Date().toISOString().slice(0, 19).replace("T", " ");
  }
  const stmts = grupos.map((g) => c.env.DB.prepare(
    "INSERT INTO atend_grupo_posts (id, grupo_id, grupo_nome, mensagem, com_link, link_texto, arquivo_url, arquivo_tipo, arquivo_nome, arquivo_ext, quando, recorrencia, dia_semana, hora, ativo, ultimo_envio_em) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)"
  ).bind(uid(), g.id, g.nome || null, String(b.mensagem ?? ""), b.comLink === false ? 0 : 1, b.linkTexto || null, b.arquivo_url || null, b.arquivo_tipo || null, b.arquivo_nome || null, b.arquivo_ext || null, quandoIso, rec, diaSem, hora, ultimoInicial));
  await c.env.DB.batch(stmts);
  return c.json({ ok: true, criados: grupos.length });
});
// Lista os posts agendados/recorrentes (os únicos já enviados somem).
atendimento.get("/grupos/agendados", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!ehGestorAtend(u)) return c.json({ error: "sem_acesso" }, 403);
  const { results } = await c.env.DB.prepare(
    "SELECT id, grupo_id, grupo_nome, mensagem, com_link, arquivo_nome, quando, recorrencia, dia_semana, hora, ativo, ultimo_envio_em FROM atend_grupo_posts WHERE recorrencia<>'nenhuma' OR ultimo_envio_em IS NULL ORDER BY criado_em DESC LIMIT 100"
  ).all().catch(() => ({ results: [] as unknown[] }));
  return c.json({ posts: results || [] });
});
// Liga/desliga um post recorrente.
atendimento.post("/grupos/agendados/:id/ativo", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!ehGestorAtend(u)) return c.json({ error: "sem_acesso" }, 403);
  const on = (await c.req.json<{ on?: boolean }>().catch(() => ({} as { on?: boolean }))).on;
  await c.env.DB.prepare("UPDATE atend_grupo_posts SET ativo=? WHERE id=?").bind(on ? 1 : 0, c.req.param("id")).run();
  return c.json({ ok: true });
});
// Apaga um post agendado/recorrente.
atendimento.delete("/grupos/agendados/:id", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!ehGestorAtend(u)) return c.json({ error: "sem_acesso" }, 403);
  await c.env.DB.prepare("DELETE FROM atend_grupo_posts WHERE id=?").bind(c.req.param("id")).run();
  return c.json({ ok: true });
});

// ── RESERVAS DE PEÇAS (grupo VIP: quem pede primeiro leva) ────────────────────────
// Peça = a "arte" que a gestora posta (foto + nome + cor + tamanho + quantidade). As reservas
// guardam a ORDEM de chegada; os primeiros até a quantidade "levam", o resto fica em fila.
atendimento.get("/reservas/pecas", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  const { results } = await c.env.DB.prepare(
    `SELECT p.id, p.nome, p.cor, p.tamanho, p.quantidade, p.foto_url, p.ativo, p.criado_em,
            (SELECT COUNT(*) FROM atend_reservas r WHERE r.peca_id=p.id AND r.status<>'cancelado') AS reservadas
       FROM atend_reserva_pecas p ORDER BY p.ativo DESC, p.criado_em DESC LIMIT 300`
  ).all().catch(() => ({ results: [] as unknown[] }));
  return c.json({ pecas: results || [] });
});
atendimento.post("/reservas/pecas", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!ehGestorAtend(u)) return c.json({ error: "sem_acesso" }, 403);
  const b = await c.req.json<{ id?: string; nome?: string; cor?: string; tamanho?: string; quantidade?: number; foto_url?: string; ativo?: boolean }>().catch(() => ({} as Record<string, never>));
  const nome = String(b.nome ?? "").trim().slice(0, 120);
  if (!nome) return c.json({ error: "dê um nome pra peça" }, 400);
  const qtd = Math.max(1, Math.min(9999, Number(b.quantidade) || 1));
  if (b.id) {
    await c.env.DB.prepare("UPDATE atend_reserva_pecas SET nome=?, cor=?, tamanho=?, quantidade=?, foto_url=COALESCE(?,foto_url), ativo=? WHERE id=?")
      .bind(nome, String(b.cor ?? "").slice(0, 60) || null, String(b.tamanho ?? "").slice(0, 60) || null, qtd, b.foto_url || null, b.ativo === false ? 0 : 1, b.id).run();
    return c.json({ ok: true, id: b.id });
  }
  const id = uid();
  await c.env.DB.prepare("INSERT INTO atend_reserva_pecas (id, nome, cor, tamanho, quantidade, foto_url, ativo) VALUES (?,?,?,?,?,?,1)")
    .bind(id, nome, String(b.cor ?? "").slice(0, 60) || null, String(b.tamanho ?? "").slice(0, 60) || null, qtd, b.foto_url || null).run();
  return c.json({ ok: true, id });
});
atendimento.delete("/reservas/pecas/:id", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!ehGestorAtend(u)) return c.json({ error: "sem_acesso" }, 403);
  const id = c.req.param("id");
  await c.env.DB.prepare("DELETE FROM atend_reservas WHERE peca_id=?").bind(id).run();
  await c.env.DB.prepare("DELETE FROM atend_reserva_pecas WHERE id=?").bind(id).run();
  return c.json({ ok: true });
});
// Fila de UMA peça — por ordem de chegada (quem pediu primeiro no topo).
atendimento.get("/reservas/fila/:id", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  const { results } = await c.env.DB.prepare(
    "SELECT id, conversa_id, telefone, cliente_nome, quando, status, obs FROM atend_reservas WHERE peca_id=? ORDER BY quando ASC, rowid ASC"
  ).bind(c.req.param("id")).all().catch(() => ({ results: [] as unknown[] }));
  return c.json({ fila: results || [] });
});
// Criar uma reserva (cliente pediu a peça). quando = agora (ordem de chegada).
atendimento.post("/reservas", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  const b = await c.req.json<{ peca_id?: string; conversa_id?: string; telefone?: string; cliente_nome?: string; obs?: string }>().catch(() => ({} as Record<string, never>));
  if (!b.peca_id) return c.json({ error: "escolha a peça" }, 400);
  const peca = await c.env.DB.prepare("SELECT id FROM atend_reserva_pecas WHERE id=?").bind(b.peca_id).first();
  if (!peca) return c.json({ error: "peça não encontrada" }, 404);
  const id = uid();
  await c.env.DB.prepare("INSERT INTO atend_reservas (id, peca_id, conversa_id, telefone, cliente_nome, quando, status, obs) VALUES (?,?,?,?,?,datetime('now'),'reservado',?)")
    .bind(id, b.peca_id, b.conversa_id || null, digitos(b.telefone) || null, String(b.cliente_nome ?? "").slice(0, 120) || null, String(b.obs ?? "").slice(0, 300) || null).run();
  return c.json({ ok: true, id });
});
atendimento.post("/reservas/:id/status", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  const st = String((await c.req.json<{ status?: string }>().catch(() => ({} as { status?: string }))).status || "");
  if (!["reservado", "confirmado", "cancelado"].includes(st)) return c.json({ error: "status inválido" }, 400);
  await c.env.DB.prepare("UPDATE atend_reservas SET status=? WHERE id=?").bind(st, c.req.param("id")).run();
  return c.json({ ok: true });
});
atendimento.delete("/reservas/:id", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  await c.env.DB.prepare("DELETE FROM atend_reservas WHERE id=?").bind(c.req.param("id")).run();
  return c.json({ ok: true });
});
// Reservas de UMA conversa (o que o cliente daquela conversa reservou) — com nome/foto da peça.
atendimento.get("/reservas/conversa/:convId", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  const { results } = await c.env.DB.prepare(
    `SELECT r.id, r.peca_id, r.quando, r.status, p.nome AS peca_nome, p.cor, p.tamanho, p.foto_url
       FROM atend_reservas r JOIN atend_reserva_pecas p ON p.id=r.peca_id
      WHERE r.conversa_id=? ORDER BY r.quando DESC`
  ).bind(c.req.param("convId")).all().catch(() => ({ results: [] as unknown[] }));
  return c.json({ reservas: results || [] });
});

// ── PROXY DO CATÁLOGO (Firestore → JSON limpo, com cache) ────────────────────────
// Busca o documento catalogo/main no Firestore público do catálogo, decodifica o
// formato tipado e devolve JSON limpo (produtos, preços por região, representantes).
const FIRESTORE_CATALOGO = "https://firestore.googleapis.com/v1/projects/bigtricot-catalogo/databases/(default)/documents/catalogo/main";
// Decodifica um "value" tipado do Firestore para valor JS puro.
function fsVal(v: Record<string, unknown>): unknown {
  if (v == null) return null;
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("booleanValue" in v) return v.booleanValue;
  if ("nullValue" in v) return null;
  if ("timestampValue" in v) return v.timestampValue;
  if ("arrayValue" in v) return ((v.arrayValue as { values?: Record<string, unknown>[] })?.values || []).map(fsVal);
  if ("mapValue" in v) return fsFields((v.mapValue as { fields?: Record<string, Record<string, unknown>> })?.fields || {});
  return null;
}
function fsFields(fields: Record<string, Record<string, unknown>>): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  for (const k in fields) o[k] = fsVal(fields[k]);
  return o;
}
let _catCache: { ts: number; data: Record<string, unknown> } | null = null;
async function catalogoExterno(): Promise<Record<string, unknown>> {
  const now = Date.now();
  if (_catCache && now - _catCache.ts < 10 * 60 * 1000) return _catCache.data; // cache 10 min
  const resp = await fetch(FIRESTORE_CATALOGO, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10000) });
  if (!resp.ok) throw new Error("firestore http " + resp.status);
  const doc = await resp.json<{ fields?: Record<string, Record<string, unknown>> }>();
  const data = fsFields(doc.fields || {});
  _catCache = { ts: now, data };
  return data;
}
atendimento.get("/catalogo-dados", async (c) => {
  try { return c.json({ ok: true, catalogo: await catalogoExterno() }); }
  catch (e) { return c.json({ ok: false, error: String((e as Error).message || e) }, 502); }
});

// ── PONTE CATÁLOGO → FUNIL (pública) ─────────────────────────────────────────────
// O botão de WhatsApp do catálogo aponta pra cá. Registra o contato no funil
// (coluna "📥 Catálogo (contato)") e redireciona pro WhatsApp de destino (loja ou
// representante). Assim o cliente cai no WhatsApp normalmente E fica no funil.
// Parâmetros: ?para=<zap destino> &wa=<zap do cliente> &nome= &uf= &rep= &texto=
const SUFIXO_TEL = "REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(whatsapp,''),'.',''),'-',''),'(',''),')',''),' ','')";
atendimento.get("/catalogo-whatsapp", async (c) => {
  const paraDig = digitos(c.req.query("para") || c.req.query("p") || "");
  const waDig = digitos(c.req.query("wa") || c.req.query("cliente") || "");
  const nome = (c.req.query("nome") || c.req.query("loja") || "").toString().trim().slice(0, 120);
  const uf = (c.req.query("uf") || "").toString().trim().toUpperCase().slice(0, 2);
  const rep = (c.req.query("rep") || "").toString().trim().slice(0, 80);
  const texto = (c.req.query("texto") || c.req.query("text") || "").toString().slice(0, 600);

  // Registra o lead no funil se veio o WhatsApp do cliente (idempotente por telefone).
  if (waDig.length >= 10 && !ehClienteInterno(nome)) {
    const core = waDig.slice(-8);
    const jaCard = await c.env.DB.prepare(`SELECT id FROM funil_cards WHERE ${SUFIXO_TEL} LIKE '%'||? LIMIT 1`).bind(core).first<{ id: string }>().catch(() => null);
    if (!jaCard) {
      const cli = await c.env.DB.prepare(
        `SELECT id, representante FROM clientes WHERE REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(whatsapp,''),'.',''),'-',''),'(',''),')',''),' ','') LIKE '%'||? LIMIT 1`
      ).bind(core).first<{ id: string; representante: string | null }>().catch(() => null);
      const cardId = uid();
      await c.env.DB.prepare(
        "INSERT INTO funil_cards (id, cliente_id, nome, uf, whatsapp, etapa, responsavel) VALUES (?, ?, ?, ?, ?, 'catalogo-recebido', ?)"
      ).bind(cardId, cli?.id ?? null, nome || "(catálogo)", uf || null, waDig, rep || cli?.representante || null).run();
      await c.env.DB.prepare("INSERT INTO funil_eventos (id, card_id, tipo, texto) VALUES (?, ?, 'etapa', 'Clicou no WhatsApp pelo catálogo')").bind(uid(), cardId).run();
    }
  }
  // Redireciona pro WhatsApp de destino (loja/representante), se informado.
  if (paraDig.length >= 10) {
    const full = paraDig.length <= 11 ? "55" + paraDig : paraDig;
    return c.redirect(`https://wa.me/${full}` + (texto ? `?text=${encodeURIComponent(texto)}` : ""), 302);
  }
  return c.json({ ok: true, registrado: waDig.length >= 10 });
});

// Diagnóstico da IA (botão "Testar IA"): roda o modelo com uma mensagem de teste
// e devolve, por modelo, se respondeu ou o erro exato. Serve pra ver se o Workers AI
// está disponível na conta e qual modelo funciona — sem adivinhação.
atendimento.post("/ia-teste", async (c) => {
  const AI = c.env.AI as unknown as { run: (m: string, o: unknown) => Promise<{ response?: string }> };
  const cfg = await lerConfig(c.env);
  if (!AI?.run) return c.json({ ok: false, ia_ligada: cfg.atendimento_ia === "1", erro: "Binding de IA (env.AI) ausente no Worker.", tentativas: [] });
  const messages = [
    { role: "system", content: sistemaIa(cfg.ia_prompt) + await lerConhecimento(c.env) },
    { role: "user", content: "oi, queria ver as mantas de vocês" },
  ];
  const tentativas: { modelo: string; ok: boolean; resposta?: string; erro?: string }[] = [];
  for (const modelo of IA_MODELOS) {
    try {
      const res = await AI.run(modelo, { messages, max_tokens: 300, temperature: 0.6 });
      const txt = (res?.response || "").trim();
      tentativas.push({ modelo, ok: !!txt, resposta: txt.slice(0, 400) });
      if (txt) break;
    } catch (e) {
      tentativas.push({ modelo, ok: false, erro: String((e as { message?: string })?.message ?? e).slice(0, 240) });
    }
  }
  return c.json({ ok: tentativas.some((t) => t.ok), ia_ligada: cfg.atendimento_ia === "1", tentativas });
});

// Puxa a atividade do catálogo agora (botão "Sincronizar agora").
atendimento.post("/sincronizar-catalogo", async (c) => {
  const n = await lerAtividadeCatalogo(c.env);
  // Backfill: leads de catálogo que já existiam (antes do card no funil) ganham card agora.
  const { results: semCard } = await c.env.DB.prepare(
    "SELECT id FROM atend_conversas WHERE origem='catalogo' AND (card_id IS NULL OR card_id='')"
  ).all<{ id: string }>().catch(() => ({ results: [] as { id: string }[] }));
  let backfill = 0;
  for (const cv of semCard) {
    const antes = await c.env.DB.prepare("SELECT card_id FROM atend_conversas WHERE id=?").bind(cv.id).first<{ card_id: string | null }>().catch(() => null);
    await garantirCardDaConversa(c.env, cv.id, "Lead do catálogo (histórico)");
    const depois = await c.env.DB.prepare("SELECT card_id FROM atend_conversas WHERE id=?").bind(cv.id).first<{ card_id: string | null }>().catch(() => null);
    if (!antes?.card_id && depois?.card_id) backfill++;
  }
  // Diagnóstico: URL usada, erro de leitura, total de eventos, conversas de catálogo e último ts.
  const cfg = await lerConfig(c.env);
  const logUrl = urlLogAtividade(cfg);
  let logTotal = -1, logErro = "";
  if (!logUrl) {
    logErro = "URL vazia — preencha e clique em SALVAR antes de sincronizar";
  } else {
    try {
      const r = await buscarLogAtividade(c.env, logUrl);
      if (!r.ok) logErro = "HTTP " + r.status;
      else {
        const d = await r.json<{ eventos?: unknown[] }>().catch(() => null);
        if (d && Array.isArray(d.eventos)) logTotal = d.eventos.length;
        else logErro = "resposta sem o campo 'eventos'";
      }
    } catch (e) { logErro = "falha ao buscar: " + String((e as Error).message || e).slice(0, 120); }
  }
  const cat = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM atend_conversas WHERE origem='catalogo'").first<{ n: number }>().catch(() => ({ n: -1 }));
  return c.json({ ok: true, novos: n, backfill, logTotal, logErro, logUrl, catalogoConversas: cat?.n ?? -1, ultimoTs: cfg.catalogo_log_ts || "0" });
});

// Envia uma mensagem de teste pelo número informado (valida credenciais/QR).
atendimento.post("/config/testar", async (c) => {
  const b = await c.req.json<{ telefone?: string }>().catch(() => ({}) as Record<string, string>);
  const tel = digitos(b.telefone);
  if (!tel) return c.json({ error: "informe um telefone (com DDD)" }, 400);
  const r = await enviarWhatsapp(c.env, tel, { tipo: "texto", texto: "✅ Teste de conexão do CRM da Tecelagem. Se você recebeu isto, o WhatsApp está funcionando!" });
  return c.json(r);
});

// Envio real pela Z-API. Se a integração estiver desligada ou sem credenciais,
// vira no-op (o board/histórico e o simulador seguem funcionando normalmente).
// Apaga uma mensagem NOSSA no WhatsApp do cliente (revoga "para todos") via Z-API.
// Só funciona pra mensagens que ENVIAMOS (owner=true) e que têm o id da Z-API (zap_id).
async function apagarWhatsapp(env: Env, tel: string, zapId: string): Promise<{ ok: boolean; motivo?: string }> {
  const cfg = await lerConfig(env);
  if (cfg.zapi_ativo !== "1") return { ok: false, motivo: "desligado" };
  const base = (cfg.zapi_base || "https://api.z-api.io").replace(/\/+$/, "");
  const inst = cfg.zapi_instance || "", token = cfg.zapi_token || "";
  if (!inst || !token || !zapId) return { ok: false, motivo: "sem-dados" };
  const headers: Record<string, string> = {};
  if (cfg.zapi_client_token) headers["Client-Token"] = cfg.zapi_client_token;
  const q = new URLSearchParams({ messageId: zapId, phone: digitos(tel), owner: "true" });
  try {
    const resp = await fetch(`${base}/instances/${inst}/token/${token}/messages?${q.toString()}`, { method: "DELETE", headers });
    return { ok: resp.ok, motivo: resp.ok ? "" : `http-${resp.status}` };
  } catch {
    return { ok: false, motivo: "erro-rede" };
  }
}

// Editar (corrigir) no WhatsApp uma mensagem de TEXTO que NÓS enviamos. O WhatsApp só deixa editar
// por ~15 min depois do envio; passou disso, a Z-API recusa e a gente avisa.
async function editarWhatsapp(env: Env, tel: string, zapId: string, novoTexto: string): Promise<{ ok: boolean; motivo?: string }> {
  const cfg = await lerConfig(env);
  if (cfg.zapi_ativo !== "1") return { ok: false, motivo: "desligado" };
  const base = (cfg.zapi_base || "https://api.z-api.io").replace(/\/+$/, "");
  const inst = cfg.zapi_instance || "", token = cfg.zapi_token || "";
  if (!inst || !token || !zapId) return { ok: false, motivo: "sem-dados" };
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (cfg.zapi_client_token) headers["Client-Token"] = cfg.zapi_client_token;
  const body = { phone: digitos(tel), messageId: zapId, message: linksClicaveis(novoTexto) };
  try {
    const resp = await fetch(`${base}/instances/${inst}/token/${token}/edit-message`, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    return { ok: resp.ok, motivo: resp.ok ? "" : `http-${resp.status}` };
  } catch {
    return { ok: false, motivo: "erro-rede" };
  }
}

// Deixa os links CLICÁVEIS no WhatsApp: (1) tira asteriscos colados numa URL — o "negrito" em
// cima do link impede o clique; (2) põe https:// em domínio "pelado". Não mexe em e-mail nem em
// links que já estão certos.
export function linksClicaveis(t: string): string {
  if (!t) return t;
  const dom = "(?:[a-z0-9-]+\\.)+(?:com\\.br|gov\\.br|org\\.br|net\\.br|com|net|org|io|app)(?:\\/[^\\s*]*)?";
  t = t.replace(new RegExp("\\*(https?:\\/\\/[^\\s*]+|" + dom + ")\\*", "gi"), "$1");
  t = t.replace(new RegExp("(^|[\\s(\\n])(" + dom + ")", "gi"), (m, pre, url) => (/^https?:\/\//i.test(url) ? m : pre + "https://" + url));
  return t;
}

// Contatos @lid (vindos de anúncio/Instagram, com o número "protegido") SÓ recebem quando a
// resposta é endereçada ao @lid. Mandar pro número o WhatsApp até aceita (✓), mas NÃO entrega (sem
// ✓✓) — é o caso da Eliana. Aqui: se a conversa desse número tem um @lid salvo, o destino vira o @lid
// (a Z-API aceita "xxxx@lid" no mesmo campo phone). Sem @lid, devolve o próprio número — nada muda.
async function destinoWhatsapp(env: Env, phone: string): Promise<string> {
  try {
    const core = phone.replace(/^55/, "").slice(-8);
    if (core.length < 8) return phone;
    const r = await env.DB.prepare(
      "SELECT lid FROM atend_conversas WHERE COALESCE(lid,'') LIKE '%@lid' AND telefone LIKE '%' || ? ORDER BY atualizado_em DESC LIMIT 1"
    ).bind(core).first<{ lid: string }>().catch(() => null);
    return (r?.lid && r.lid.endsWith("@lid")) ? r.lid : phone;
  } catch { return phone; }
}

// A Z-API devolve um id (messageId/zaapId/id) quando ACEITA a mensagem. Mas às vezes responde
// 200 com um { message: "..." } SEM id (confirmação tipo "queued") — e isso É ENVIO NORMAL, a
// mensagem chega. Só é FALHA de verdade quando vem um "error" explícito OU quando o texto do
// "message" PARECE erro (grupo: "not a participant", bloqueio, número inválido, etc.). Antes,
// QUALQUER 200 sem id com um "message" virava "⚠️ não entregue" — mesmo com a mensagem entregue
// (o cliente respondia logo em seguida). Essa checagem conservadora acaba com o falso alarme.
const ZAPI_ERRO_RE = /error|erro|fail|falh|inv[aá]lid|invalid|not a |not found|block|bloque|particip|member|membro|exist|permiss|denied|unauthor|forbidden|recus|reject|exceed|spam|\bban\b|n[aã]o (foi|pode|existe|é|e|est|part)/i;
function zapiFalhou(dj: { error?: string; message?: string } | null | undefined, msgId: string | null): string {
  if (dj?.error) return String(dj.error);
  if (!msgId && dj?.message && ZAPI_ERRO_RE.test(String(dj.message))) return String(dj.message);
  return "";
}

// ── SALVAGUARDA DE STAGING (allowlist de WhatsApp) ───────────────────────────
// Quando AMBIENTE="staging", o envio SÓ pode ir para números da lista de permitidos (config
// 'zapi_allowlist', dígitos separados por vírgula/espaço). Lista VAZIA → bloqueia TUDO (à prova de
// falha: melhor não enviar nada do que enviar para alguém errado). A comparação é pelos últimos 8
// dígitos (ignora DDI 55 e o 9º dígito variável). Em produção (AMBIENTE != "staging") não se aplica.
async function allowlistStaging(env: Env): Promise<Set<string>> {
  const row = await env.DB.prepare("SELECT valor FROM config WHERE chave='zapi_allowlist'").first<{ valor: string | null }>().catch(() => null);
  const raw = (row?.valor || "").trim();
  if (!raw) return new Set();
  return new Set(raw.split(/[^0-9]+/).filter(Boolean).map((p) => p.slice(-8)));
}
// Devolve o motivo do bloqueio (string) ou null se pode enviar. Só bloqueia quando é staging.
async function bloqueioStaging(env: Env, phone: string): Promise<string | null> {
  if (String(env.AMBIENTE || "").toLowerCase() !== "staging") return null;
  const permitidos = await allowlistStaging(env);
  const alvo8 = digitos(phone).slice(-8);
  if (permitidos.has(alvo8)) return null;
  // registra o bloqueio para auditoria — com o número MASCARADO (nunca o número inteiro).
  try {
    await env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES ('whatsapp_bloqueio_ultimo', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')")
      .bind(JSON.stringify({ motivo: permitidos.size ? "fora_da_allowlist" : "allowlist_vazia", numero_mascarado: "••••" + alvo8.slice(-2), quando: new Date().toISOString() })).run();
  } catch { /* auditoria nunca atrapalha */ }
  return "bloqueado-allowlist-staging";
}

export async function enviarWhatsapp(env: Env, tel: string, saida: { tipo: string; texto: string }, quote: { zapId?: string | null; texto?: string | null } = {}) {
  const cfg = await lerConfig(env);
  if (cfg.zapi_ativo !== "1") return { enviado: false, motivo: "desligado" };
  const base = (cfg.zapi_base || "https://api.z-api.io").replace(/\/+$/, "");
  const inst = cfg.zapi_instance || "";
  const token = cfg.zapi_token || "";
  if (!inst || !token) return { enviado: false, motivo: "sem-credenciais" };
  const phone = completarNoveDigitoBR(tel); // completa o 9 do celular se veio sem
  let texto = linksClicaveis(String(saida.texto ?? "").trim());
  if (!phone || !texto) return { enviado: false, motivo: "vazio" };
  // TRAVA de staging: só envia para a allowlist (bloqueia o resto; lista vazia bloqueia tudo).
  const bloq = await bloqueioStaging(env, phone);
  if (bloq) return { enviado: false, motivo: bloq };
  // GRUPO: envia DIRETO pelo id do grupo. NÃO passa por "cliente bloqueado" (grupo não é cliente)
  // nem por destinoWhatsapp (que é pra @lid de pessoa e desviaria a mensagem do grupo).
  const ehGrupoDest = pareceIdDeGrupo(phone);
  if (!ehGrupoDest && await clienteBloqueado(env, phone)) return { enviado: false, motivo: "cliente-bloqueado" };
  // Destino real: GRUPO precisa do sufixo "-group" no phone (exigência da Z-API — sem ele
  // a API aceita mas NÃO entrega); contato @lid vai endereçado ao @lid.
  const dest = ehGrupoDest ? (phone + "-group") : await destinoWhatsapp(env, phone);
  // Responder uma mensagem específica: se temos o id da Z-API, cita de forma NATIVA
  // (messageId). Se não (mensagem antiga sem id), cai num fallback citando o trecho.
  const body: Record<string, unknown> = { phone: dest };
  if (quote.zapId) body.messageId = quote.zapId;
  else if (quote.texto) texto = `↪ _"${String(quote.texto).slice(0, 120)}"_\n\n${texto}`;
  // "Digitando…": a Z-API mostra o status de digitação por N segundos antes de enviar.
  // Proporcional ao tamanho do texto (1s + ~1s a cada 50 caracteres), no máx. 5s.
  const delayTyping = Math.min(5, 1 + Math.floor(texto.length / 50));
  body.message = texto; body.delayTyping = delayTyping;
  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (cfg.zapi_client_token) headers["Client-Token"] = cfg.zapi_client_token;
    const resp = await fetch(`${base}/instances/${inst}/token/${token}/send-text`, {
      method: "POST", headers, body: JSON.stringify(body),
    });
    const rawTxt = await resp.text();
    const dj = (() => { try { return JSON.parse(rawTxt) as { messageId?: string; id?: string; zaapId?: string; error?: string; message?: string }; } catch { return {} as { messageId?: string; id?: string; zaapId?: string; error?: string; message?: string }; } })();
    const msgId = dj?.messageId || dj?.id || dj?.zaapId || null;
    // DIAGNÓSTICO: guarda a resposta CRUA da Z-API do último envio (pra ver por que não entregou).
    try { await env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES ('webhook_send_ultimo', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')").bind(JSON.stringify({ endpoint: "send-text", para: dest, numero: phone, grupo: ehGrupoDest, status: resp.status, messageId: msgId, resp: rawTxt.slice(0, 400), quando: new Date().toISOString() })).run(); } catch { /* ok */ }
    if (!resp.ok) return { enviado: false, motivo: `http-${resp.status}: ${rawTxt.slice(0, 120)}` };
    // 200 só é FALHA quando há erro explícito (ou "message" com cara de erro). 200 benigno sem id = enviado.
    const erroZapi = zapiFalhou(dj, msgId);
    if (erroZapi) return { enviado: false, motivo: `zapi: ${erroZapi.slice(0, 150)}` };
    return { enviado: true, messageId: msgId, zaapId: dj?.zaapId || null };
  } catch (e) {
    return { enviado: false, motivo: "erro-rede", detalhe: String(e) };
  }
}

// Envia um ARQUIVO (imagem ou documento) pela Z-API, a partir de uma URL pública.
// Base64 de um ArrayBuffer (em blocos, pra não estourar o argumento do fromCharCode).
export function abParaBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = ""; const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}
export async function enviarMidiaZapi(env: Env, tel: string, opts: { url: string; docData?: string; dataUri?: string; ehImagem: boolean; ehAudio?: boolean; ext: string; fileName: string; caption?: string }) {
  const cfg = await lerConfig(env);
  if (cfg.zapi_ativo !== "1") return { enviado: false, motivo: "desligado" };
  const base = (cfg.zapi_base || "https://api.z-api.io").replace(/\/+$/, "");
  const inst = cfg.zapi_instance || "", token = cfg.zapi_token || "";
  if (!inst || !token) return { enviado: false, motivo: "sem-credenciais" };
  const phone = completarNoveDigitoBR(tel); // completa o 9 do celular se veio sem
  if (!phone) return { enviado: false, motivo: "vazio" };
  // TRAVA de staging: só envia para a allowlist (igual ao envio de texto).
  const bloqMidia = await bloqueioStaging(env, phone);
  if (bloqMidia) return { enviado: false, motivo: bloqMidia };
  // GRUPO: envia direto pelo id (sem checar bloqueio nem desviar por @lid).
  const ehGrupoDest = pareceIdDeGrupo(phone);
  if (!ehGrupoDest && await clienteBloqueado(env, phone)) return { enviado: false, motivo: "cliente-bloqueado" };
  // Destino real: GRUPO precisa do sufixo "-group" no phone (exigência da Z-API); contato @lid vai pro @lid.
  const dest = ehGrupoDest ? (phone + "-group") : await destinoWhatsapp(env, phone);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (cfg.zapi_client_token) headers["Client-Token"] = cfg.zapi_client_token;
  // VÍDEO (mp4/mov/…): endpoint próprio "send-video", que aceita legenda (caption). Antes caía no
  // "else" de documento e ia SEM legenda (por isso a resposta pronta com vídeo+texto só mandava o vídeo).
  const ehVideo = !opts.ehImagem && !opts.ehAudio && /^(mp4|mov|3gp|m4v|webm|avi|mkv|mpeg|mpg)$/i.test(opts.ext || "");
  const endpoint = opts.ehAudio ? "send-audio" : opts.ehImagem ? "send-image" : ehVideo ? "send-video" : `send-document/${opts.ext || "bin"}`;
  const body: Record<string, string> = opts.ehAudio
    ? { phone: dest, audio: opts.url }
    : opts.ehImagem
    ? { phone: dest, image: opts.dataUri || opts.url, caption: opts.caption || "" }
    : ehVideo
    ? { phone: dest, video: opts.url, caption: opts.caption || "" }
    // Documento: manda EMBUTIDO (base64) quando disponível — não depende da Z-API baixar nossa
    // URL (era o que fazia o PDF não chegar). Cai pra URL só se não tiver o base64. Leva legenda também.
    : { phone: dest, document: opts.docData || opts.url, fileName: opts.fileName, caption: opts.caption || "" };
  try {
    // Timeout: a Z-API baixa o arquivo da nossa URL e reenvia — se travar, não deixa pendurado.
    const resp = await fetch(`${base}/instances/${inst}/token/${token}/${endpoint}`, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(90000) });
    const rawTxt = await resp.text();
    const dj = (() => { try { return JSON.parse(rawTxt) as { messageId?: string; id?: string; zaapId?: string; error?: string; message?: string }; } catch { return {} as { messageId?: string; id?: string; zaapId?: string; error?: string; message?: string }; } })();
    const msgId = dj?.messageId || dj?.id || dj?.zaapId || null;
    try { await env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES ('webhook_send_ultimo', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')").bind(JSON.stringify({ endpoint, para: dest, numero: phone, grupo: ehGrupoDest, status: resp.status, messageId: msgId, resp: rawTxt.slice(0, 400), quando: new Date().toISOString() })).run(); } catch { /* ok */ }
    if (!resp.ok) return { enviado: false, motivo: `http-${resp.status}: ${rawTxt.slice(0, 120)}` };
    const erroZapi = zapiFalhou(dj, msgId);
    if (erroZapi) return { enviado: false, motivo: `zapi: ${erroZapi.slice(0, 150)}` };
    return { enviado: true, messageId: msgId, zaapId: dj?.zaapId || null };
  } catch (e) {
    return { enviado: false, motivo: "erro-rede", detalhe: String(e) };
  }
}

// ── TREINO DA BIA (base de conhecimento) — antes de "/:id" pra não ser capturado ──
atendimento.get("/conhecimento", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, pergunta, resposta, ativo, criado_em FROM ia_conhecimento ORDER BY criado_em DESC"
  ).all().catch(() => ({ results: [] }));
  return c.json(results);
});

atendimento.post("/conhecimento", async (c) => {
  const b = await c.req.json<{ id?: string; pergunta?: string; resposta?: string; ativo?: boolean | number }>().catch(() => ({}) as Record<string, never>);
  const pergunta = String(b.pergunta ?? "").trim();
  const resposta = String(b.resposta ?? "").trim();
  if (!pergunta || !resposta) return c.json({ error: "pergunta e resposta são obrigatórias" }, 400);
  const id = b.id || uid();
  const ativo = b.ativo === false || b.ativo === 0 ? 0 : 1;
  await c.env.DB.prepare(
    `INSERT INTO ia_conhecimento (id, pergunta, resposta, ativo) VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET pergunta=excluded.pergunta, resposta=excluded.resposta, ativo=excluded.ativo`
  ).bind(id, pergunta, resposta, ativo).run();
  return c.json({ ok: true, id });
});

atendimento.delete("/conhecimento/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM ia_conhecimento WHERE id = ?").bind(c.req.param("id")).run();
  return c.json({ ok: true });
});

// Abre (ou cria) a conversa de WhatsApp de um card do funil / cliente, pra chamar do funil.
atendimento.post("/abrir-conversa", async (c) => {
  const b = await c.req.json<{ telefone?: string; nome?: string; card_id?: string; cliente_id?: string; criar_card?: boolean; destino?: string }>().catch(() => ({}) as Record<string, never>);
  const tel = digitos(b.telefone);
  let cardId = String(b.card_id ?? "").trim() || null;
  // destino do card: "prospeccao" (novo lead) ou "atendimento" (só conversa). criar_card:true = prospecção (compat).
  const destino = String(b.destino ?? "").trim() || (b.criar_card ? "prospeccao" : "");
  // 1) Já existe conversa vinculada a esse card?
  let conv = cardId ? await c.env.DB.prepare("SELECT id, card_id FROM atend_conversas WHERE card_id=? LIMIT 1").bind(cardId).first<{ id: string; card_id: string | null }>().catch(() => null) : null;
  // 2) Senão, procura pelo telefone (sufixo de 8 dígitos).
  if (!conv && tel.length >= 8) {
    const core = tel.slice(-8);
    conv = await c.env.DB.prepare(
      `SELECT id, card_id FROM atend_conversas WHERE REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(telefone,'.',''),'-',''),'(',''),')',''),' ','') LIKE '%' || ? LIMIT 1`
    ).bind(core).first<{ id: string; card_id: string | null }>().catch(() => null);
    if (conv && cardId) await c.env.DB.prepare("UPDATE atend_conversas SET card_id=? WHERE id=? AND (card_id IS NULL OR card_id='')").bind(cardId, conv.id).run();
  }
  if (conv) {
    // Aberta pela ficha do cliente e ainda sem vínculo: liga ao cadastro pra puxar os dados.
    if (b.cliente_id) await c.env.DB.prepare("UPDATE atend_conversas SET cliente_id=? WHERE id=? AND COALESCE(cliente_id,'')=''").bind(String(b.cliente_id), conv.id).run().catch(() => null);
    return c.json({ id: conv.id, card_id: cardId || conv.card_id || null });
  }
  // 3) Não existe → cria uma conversa "manual" já em atendimento humano (pronta pra responder).
  if (!tel) return c.json({ error: "Este cliente não tem WhatsApp no cadastro. Adicione o número em Clientes e tente de novo." });
  const cli = await identificarCliente(c.env, tel);
  const nome = (b.nome || cli?.nome || "").trim();
  // 3b) Garante um card no funil e vincula a conversa: prospecção → "novo-lead"
  //     (com tarefa de 1º contato); atendimento → coluna "atendimento" (só conversa).
  if (!cardId && (destino === "prospeccao" || destino === "atendimento")) {
    const cliId = String(b.cliente_id ?? "").trim() || cli?.id || null;
    let card = cliId ? await c.env.DB.prepare("SELECT id FROM funil_cards WHERE cliente_id=? LIMIT 1").bind(cliId).first<{ id: string }>().catch(() => null) : null;
    if (!card && nome) card = await c.env.DB.prepare("SELECT id FROM funil_cards WHERE nome=? LIMIT 1").bind(nome).first<{ id: string }>().catch(() => null);
    if (card) cardId = card.id;
    else {
      const info = cliId ? await c.env.DB.prepare("SELECT cidade, uf, representante FROM clientes WHERE id=?").bind(cliId).first<{ cidade: string | null; uf: string | null; representante: string | null }>().catch(() => null) : null;
      const etapa = destino === "atendimento" ? "atendimento" : "novo-lead";
      const novo = uid();
      await c.env.DB.prepare(
        "INSERT INTO funil_cards (id, cliente_id, nome, cidade, uf, whatsapp, etapa, responsavel) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(novo, cliId, nome || "(sem nome)", info?.cidade ?? null, info?.uf ?? null, tel, etapa, info?.representante ?? null).run();
      if (destino === "prospeccao") {
        await c.env.DB.prepare(
          "INSERT INTO funil_tarefas (id, card_id, titulo, vence_em, responsavel) VALUES (?, ?, '1º contato (24h)', date('now','+1 day'), ?)"
        ).bind(uid(), novo, info?.representante ?? null).run();
      }
      const logTxt = destino === "atendimento" ? "Conversa iniciada pelo WhatsApp (atendimento)" : "Prospecção iniciada pelo WhatsApp";
      await c.env.DB.prepare("INSERT INTO funil_eventos (id, card_id, tipo, texto) VALUES (?, ?, 'etapa', ?)").bind(uid(), novo, logTxt).run();
      cardId = novo;
    }
  }
  const id = uid();
  await c.env.DB.prepare(
    "INSERT INTO atend_conversas (id, telefone, estado, origem, tipo, card_id, cliente_id, nome) VALUES (?, ?, 'atendimento-humano', 'manual', 'lojista', ?, ?, ?)"
  ).bind(id, tel, cardId, String(b.cliente_id ?? "").trim() || cli?.id || null, nome && nome !== "0" ? nome : null).run();
  return c.json({ id, card_id: cardId });
});

// ── SETORES do atendimento (cadastro + membros) — antes de "/:id" ─────────────────
atendimento.get("/setores", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, nome, membros, ativo, criado_em FROM atend_setores ORDER BY nome"
  ).all().catch(() => ({ results: [] }));
  return c.json(results);
});

atendimento.post("/setores", async (c) => {
  const b = await c.req.json<{ id?: string; nome?: string; membros?: string[] | string; ativo?: boolean | number }>().catch(() => ({}) as Record<string, never>);
  const nome = String(b.nome ?? "").trim();
  if (!nome) return c.json({ error: "nome é obrigatório" }, 400);
  const membros = Array.isArray(b.membros) ? b.membros.map((m) => String(m).trim()).filter(Boolean).join(",") : String(b.membros ?? "").trim();
  const id = b.id || uid();
  const ativo = b.ativo === false || b.ativo === 0 ? 0 : 1;
  await c.env.DB.prepare(
    `INSERT INTO atend_setores (id, nome, membros, ativo) VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET nome=excluded.nome, membros=excluded.membros, ativo=excluded.ativo`
  ).bind(id, nome, membros || null, ativo).run();
  return c.json({ ok: true, id });
});

atendimento.delete("/setores/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM atend_setores WHERE id = ?").bind(c.req.param("id")).run();
  return c.json({ ok: true });
});

// ── PAINEL DO GESTOR (métricas de atendimento) — antes de "/:id" ──────────────────
// Fuso: "hoje" = dia em Brasília (UTC-3). Espera em minutos desde a última msg do cliente.
atendimento.get("/painel", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "nao_logado" }, 401);
  const db = c.env.DB;
  const g = await db.prepare(
    `SELECT
       (SELECT COUNT(*) FROM atend_conversas WHERE date(criado_em,'-3 hours')=date('now','-3 hours')) AS novas_hoje,
       (SELECT COUNT(*) FROM atend_conversas WHERE estado='atendimento-humano') AS em_humano,
       (SELECT COUNT(*) FROM atend_conversas WHERE estado='atendimento-humano' AND (responsavel IS NULL OR responsavel='')) AS nao_assumidas,
       (SELECT COUNT(*) FROM atend_conversas WHERE estado='catalogo-enviado' AND date(atualizado_em,'-3 hours')=date('now','-3 hours')) AS catalogos_hoje,
       (SELECT COUNT(*) FROM atend_conversas WHERE COALESCE(interessado,0)=1 AND date(atualizado_em,'-3 hours')=date('now','-3 hours')) AS leads_hoje,
       (SELECT COUNT(*) FROM atend_conversas WHERE estado='indicado-parceiro' AND date(atualizado_em,'-3 hours')=date('now','-3 hours')) AS indicados_hoje`
  ).first<Record<string, number>>().catch(() => ({} as Record<string, number>));

  const { results: fila } = await db.prepare(
    `SELECT id, telefone, nome, setor, responsavel, ultima_in_em,
            CAST((julianday('now') - julianday(COALESCE(ultima_in_em, atualizado_em))) * 1440 AS INTEGER) AS espera_min
       FROM atend_conversas WHERE estado='atendimento-humano'
      ORDER BY COALESCE(ultima_in_em, atualizado_em) ASC`
  ).all<{ id: string; telefone: string; nome: string | null; setor: string | null; responsavel: string | null; ultima_in_em: string | null; espera_min: number }>().catch(() => ({ results: [] as never[] }));

  const { results: atendentes } = await db.prepare(
    `SELECT COALESCE(NULLIF(responsavel,''),'(não assumido)') AS atendente, COUNT(*) AS total,
            SUM(CASE WHEN COALESCE(ultima_in_em,'') > COALESCE(ultima_out_em,'') THEN 1 ELSE 0 END) AS aguardando
       FROM atend_conversas WHERE estado='atendimento-humano' GROUP BY atendente ORDER BY total DESC`
  ).all<{ atendente: string; total: number; aguardando: number }>().catch(() => ({ results: [] as never[] }));

  const { results: setores } = await db.prepare(
    `SELECT COALESCE(NULLIF(setor,''),'(sem setor)') AS setor, COUNT(*) AS total
       FROM atend_conversas WHERE date(criado_em,'-3 hours')=date('now','-3 hours') GROUP BY setor ORDER BY total DESC`
  ).all<{ setor: string; total: number }>().catch(() => ({ results: [] as never[] }));

  // Tempo de resposta (hoje): pareia msg do cliente → 1ª resposta humana (autor ≠ bot/sistema/cliente).
  const { results: msgs } = await db.prepare(
    `SELECT conversa_id, direcao, autor, criado_em FROM atend_mensagens
      WHERE date(criado_em,'-3 hours')=date('now','-3 hours') AND tipo='texto'
      ORDER BY conversa_id, criado_em ASC, rowid ASC`
  ).all<{ conversa_id: string; direcao: string; autor: string | null; criado_em: string }>().catch(() => ({ results: [] as never[] }));
  const porAtend: Record<string, { soma: number; n: number }> = {};
  let esperandoCliente: { conversa_id: string; t: number } | null = null;
  let convAtual = "";
  for (const m of msgs) {
    if (m.conversa_id !== convAtual) { convAtual = m.conversa_id; esperandoCliente = null; }
    const autor = String(m.autor ?? "");
    const ehHumano = m.direcao === "out" && autor && !["bot", "sistema"].includes(autor);
    if (m.direcao === "in") { if (!esperandoCliente) esperandoCliente = { conversa_id: m.conversa_id, t: Date.parse(m.criado_em + "Z") }; }
    else if (ehHumano && esperandoCliente) {
      const dt = (Date.parse(m.criado_em + "Z") - esperandoCliente.t) / 60000;
      if (dt >= 0 && dt < 1440) { (porAtend[autor] ??= { soma: 0, n: 0 }); porAtend[autor].soma += dt; porAtend[autor].n++; }
      esperandoCliente = null;
    }
  }
  const tempoResposta = Object.entries(porAtend).map(([atendente, v]) => ({ atendente, media_min: Math.round(v.soma / v.n), respostas: v.n })).sort((a, b) => b.media_min - a.media_min);

  return c.json({ gerais: g, fila, atendentes, setores, tempoResposta });
});

// Coluna do ATENDIMENTO derivada do estado + responsável + últimas mensagens + encerrado.
// É isso que faz os cards se moverem SOZINHOS conforme a conversa anda.
function colunaAtendimento(c: { estado?: string | null; responsavel?: string | null; ultima_in_em?: string | null; ultima_out_em?: string | null; ultima_out_humano_em?: string | null; encerrado_em?: string | null; tipo?: string | null; lojista?: number | null; origem?: string | null; telefone?: string | null }): string {
  const inn = c.ultima_in_em || "", out = c.ultima_out_em || "", enc = c.encerrado_em || "";
  const outHumano = c.ultima_out_humano_em || "";
  const estado = String(c.estado || "");
  const origem = String(c.origem || "");
  // "Alguém está atendendo?" = um HUMANO respondeu DEPOIS da última mensagem do cliente (outHumano >= inn).
  // SÓ isso mantém o card em "Em atendimento". Se o cliente mandou mensagem nova depois (ou se só o robô
  // respondeu — ex.: "vou passar pra vendedor"), o card volta pra "Aguardando atendimento humano" e PISCA,
  // pra ninguém esquecer de responder. (Antes bastava ter responsável OU qualquer envio nosso, então o
  // card ficava preso em "Em atendimento" sem piscar mesmo com o cliente esperando.)
  const atendendo = !!outHumano && outHumano >= inn;
  // Só é GRUPO de verdade se o id parece de grupo (120363… ou id longo). Card marcado "grupo" por
  // engano (cliente individual @lid) cai fora daqui e segue pro fluxo normal (fila humana).
  if (estado === "grupo" && pareceIdDeGrupo(c.telefone)) return "grupos";
  // Reclamação (defeito/troca/atraso) → coluna própria "Reclamação", separada e visível. Vem ANTES
  // de tudo (até de consumidor): uma reclamação não pode se perder no "finalizado" nem no cliente final.
  if (estado === "reclamacao") return "reclamacao";
  // CLIENTE FINAL (consumidor): vai pra coluna própria "🏠 Cliente final" — não some no "finalizado"
  // nem entope a fila de lojista, e fica guardado ("não sabemos o dia de amanhã").
  // TRAVA ANTI-SUMIÇO: se um HUMANO ASSUMIU (estado 'atendimento-humano' e ainda não encerrado), NÃO
  // segura o card aqui — ele vai pro fluxo humano ("Em atendimento"). Assim, se a IA classificar
  // errado um LOJISTA como consumidor, no instante em que alguém responde o card volta a aparecer na
  // fila (não "some" pra Cliente final). Consumidor que só a IA atende continua nesta coluna; ao
  // finalizar, também fica guardado aqui (mantém o comportamento antigo).
  const humanoAtivo = estado === "atendimento-humano" && !enc;
  if (!humanoAtivo && (String(c.tipo || "") === "consumidor" || c.lojista === 0 || estado === "indicado-parceiro" || estado === "aguardando-cidade-parceiro")) return "cliente-final";
  // FINALIZADO é PEGAJOSO: uma vez encerrado, o card SÓ sai quando o CLIENTE mandar mensagem nova
  // (inn > enc) — e aí vai DIRETO pra fila humana (Em atendimento se já tem responsável, senão
  // Aguardando humano), NUNCA pra triagem. Sem mensagem nova, fica em Finalizado (não volta sozinho).
  // Este check vem ANTES da triagem de propósito: um card encerrado com estado antigo de triagem
  // (ia-triagem, aguardando-cnpj…) escorregava pra "Triagem" ao receber msg — era o bug do "marcio".
  if (enc) return (inn > enc) ? (atendendo ? "em-atendimento" : "aguardando-humano") : "finalizado";
  // ATENDIMENTO HUMANO (lojista): já respondemos/assumimos → Em atendimento; senão → fila (pisca).
  if (estado === "atendimento-humano") return atendendo ? "em-atendimento" : "aguardando-humano";
  if (estado === "aguardando-setor") return "aguardando-setor";
  // Contato de CAMPANHA/reativação que ainda NÃO virou atendimento humano (ex.: só chegou uma
  // autorresposta da loja) fica na coluna "Campanhas". Quando responder de verdade, o webhook põe
  // estado='atendimento-humano' e aí ele sai daqui e cai em "Aguardando humano" (piscando).
  if ((origem === "campanha" || origem === "reativacao") && estado !== "atendimento-humano") return "campanha";
  // A IA está atendendo sozinha (varejo/triagem automática): vai pra coluna própria "🤖 IA atende",
  // pra esses leads não se misturarem com a fila humana. Pisca só quando o cliente está esperando
  // (o botão "Fim" silencia; nova mensagem do cliente tira do silêncio e o card volta pra cá).
  if (estado === "ia-triagem") return "ia-atende";
  if (["menu", "triagem-vendas", "triagem-nome", "aguardando-cnpj", "aguardando-cidade-parceiro"].includes(estado)) return "ia-atende";
  if (estado === "novo") return "ia-atende";                          // contato novo → a IA atende (triagem foi unificada em "IA atende")
  // Estados de funil/venda: no ATENDIMENTO só importam se o cliente está esperando resposta.
  if (inn && inn > out) return "aguardando-humano";
  return "finalizado";
}

// ── BOARD (conversas por coluna) ──────────────────────────────────────────────────
atendimento.get("/", async (c) => {
  // Atendente (não-gestor) vê só as conversas DELE + as não assumidas (fila). Gestor/admin vê tudo.
  // A identidade vem do TOKEN de sessão (servidor), NÃO do que o navegador manda — senão dava pra
  // burlar passando gestor=1 ou o nome de outro. Sem token válido → 401 (o app manda relogar).
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  const gestor = ehGestorAtend(u);
  const usuario = u.nome.trim();
  // Quem SÓ entrou no catálogo/prospecção (nunca mandou mensagem) não aparece na Caixa de
  // entrada — só entra no inbox quem realmente escreveu. (O lead segue rastreado no Funil.)
  // EXCEÇÃO: se tem mensagem AGENDADA (atend_agendamentos), a conversa PRECISA aparecer (no
  // follow-up) mesmo sendo prospecção sem resposta — senão o card agendado "some" do quadro.
  // EXCEÇÃO 2: campanha marcada "Trazer pro quadro" (no_quadro=1) → mostra TODOS os contatos dela
  // (casados por telefone), mesmo sem resposta, pra você ver quem recebeu e acompanhar.
  // Um contato de campanha/reativação que já virou ATENDIMENTO DE VERDADE (a loja respondeu →
  // estado 'atendimento-humano', ou alguém assumiu → tem responsável) TEM que aparecer, mesmo sem o
  // cliente ter respondido ainda. Sem isto o card ficava "escondido" (só achava pela busca em TODAS as
  // conversas) — era o caso do Felipe: respondido, em "Em atendimento", mas sumido do quadro. O disparo
  // cru de campanha continua oculto (fica em 'ia-triagem'/'novo' e sem responsável) pra não lotar o quadro.
  const cond: string[] = ["(COALESCE(c.origem,'') NOT IN ('catalogo','reativacao','campanha') OR c.ultima_in_em IS NOT NULL OR c.estado='atendimento-humano' OR COALESCE(c.responsavel,'')<>'' OR EXISTS (SELECT 1 FROM atend_agendamentos a WHERE a.conversa_id = c.id) OR EXISTS (SELECT 1 FROM atend_campanha_alvos ca JOIN atend_campanhas cc ON cc.id = ca.campanha_id WHERE cc.no_quadro = 1 AND ca.telefone = c.telefone))"];
  const binds: string[] = [];
  if (!gestor && usuario) { cond.push("(c.responsavel = ? OR c.responsavel IS NULL OR c.responsavel = '')"); binds.push(usuario); }
  const stmt = c.env.DB.prepare(
    `SELECT c.id, c.telefone, c.nome, c.razao_social, c.estado, c.setor, c.cnpj, c.cidade, c.uf, c.lojista, c.cliente_id, c.responsavel, c.atualizado_em, c.ultima_in_em, c.ultima_out_em, c.ultima_out_humano_em, c.encerrado_em, c.coluna_manual, c.tipo, c.representante, c.origem, c.contato_nome, c.autorizado, c.interessado, c.foto_url,
            (SELECT texto FROM atend_mensagens m WHERE m.conversa_id=c.id AND m.tipo NOT IN ('nota','sistema') ORDER BY m.criado_em DESC, m.rowid DESC LIMIT 1) AS ultima_msg,
            (SELECT etapa FROM funil_cards fc WHERE fc.id = c.card_id) AS funil_etapa
       FROM atend_conversas c WHERE ${cond.join(" AND ")} ORDER BY c.atualizado_em DESC`
  );
  const { results } = await stmt.bind(...binds).all<Record<string, unknown>>();
  const colunas = await lerColunasAtend(c.env);
  const validos = new Set(colunas.map((x) => x.id));
  // Lembretes (cards que pulsam) e SILENCIADOS (não pulsam / sem som) — listas JSON na config.
  const cfgB = await lerConfig(c.env);
  let lembretes = new Set<string>(), mudos = new Set<string>();
  try { const l = JSON.parse(cfgB.atend_lembretes || "[]"); if (Array.isArray(l)) lembretes = new Set(l.map(String)); } catch { lembretes = new Set(); }
  try { const s = JSON.parse(cfgB.atend_silenciados || "[]"); if (Array.isArray(s)) mudos = new Set(s.map(String)); } catch { mudos = new Set(); }
  await migrarAgendamentosLegado(c.env, cfgB);   // move agendamentos do formato antigo pra tabela (1x)
  const agendados = new Map<string, { quando: number; enviado: boolean; mensagem?: string }>();
  for (const a of await lerAgendamentos(c.env)) if (a && a.conversaId) agendados.set(String(a.conversaId), { quando: Number(a.quando), enviado: !!a.enviado, mensagem: a.mensagem });
  const remarkets = new Map<string, { desde: number; enviado: boolean }>();
  for (const rm of lerRemarket(cfgB)) if (rm && rm.conversaId) remarkets.set(String(rm.conversaId), { desde: Number(rm.desde), enviado: !!rm.enviado });
  const remarketHoras = Math.max(1, parseInt(cfgB.remarket_horas || "24", 10) || 24);
  let transferidos = new Set<string>();
  try { const a = JSON.parse(cfgB.atend_transferidos || "[]"); if (Array.isArray(a)) transferidos = new Set(a.map(String)); } catch { transferidos = new Set(); }
  // Status do cliente (marcado à mão): mapa { conversaId: "primeira-compra"|"recorrente"|... }.
  let statusCli: Record<string, string> = {};
  try { const m = JSON.parse(cfgB.atend_status_cliente || "{}"); if (m && typeof m === "object") statusCli = m as Record<string, string>; } catch { statusCli = {}; }
  const conversas = results.map((r) => {
    const manual = r.coluna_manual && validos.has(String(r.coluna_manual)) ? String(r.coluna_manual) : null;
    // Card com "Chamar IA" agendado fica na coluna de follow-up: antes de disparar (esperando a
    // hora) e também DEPOIS de disparar, enquanto o cliente não responde. Sai só quando responder.
    const ag = agendados.get(String(r.id));
    // O agendamento MANDA na coluna: mesmo que o card tenha sido arrastado à mão pra outro lugar
    // (coluna_manual), enquanto houver "Chamar IA" ele fica no follow-up. Sai só quando cancelar
    // o agendamento ou o cliente responder (aí volta pra coluna manual/natural).
    // EXCEÇÃO: se o atendimento foi FINALIZADO (encerrado_em), ele vai pra "finalizado" mesmo com
    // agenda pendente — senão o card fica preso no follow-up e não sai por nada ao encerrar.
    const encerrado = !!r.encerrado_em;
    const agAtivo = ag && !encerrado;
    const rm = remarkets.get(String(r.id));
    const silenciadoR = mudos.has(String(r.id));
    let coluna = agAtivo ? "contato-followup" : (manual || colunaAtendimento(r));
    // TRAVA DE TRABALHO: card posto À MÃO em "Montando pedido" ou "Orçando" fica CRAVADO ali —
    // nem agendamento de IA, nem mensagem nova do cliente, nem nenhuma outra regra tira do lugar.
    // Só sai quando o atendente mover à mão. (É trabalho em andamento; não pode "saltar" pra Triagem.)
    if (manual === "montando-pedido" || manual === "aguardando-setor" || manual === "efetuou-pedido") coluna = manual;
    // SEMPRE TRAZER PRA TRIAGEM quando o cliente mandou mensagem nova e ninguém respondeu depois —
    // não importa onde o card esteja (arrastado à mão pra "finalizado", campanha, follow-up...).
    // Sem isto, o card ficava preso na coluna manual/finalizado e o cliente "sumia": só aparecia a
    // tarja verde no topo, mas nenhum card. Cliente esperando = precisa estar visível na Triagem.
    {
      const innR = String(r.ultima_in_em || ""), outR = String(r.ultima_out_em || ""), encR = String(r.encerrado_em || "");
      const ehGrupo = (String(r.estado) === "grupo" || String(r.origem) === "grupo") && pareceIdDeGrupo(r.telefone as string);
      const clienteEsperando = !!innR && innR > outR && innR > encR;   // cliente escreveu por último, ninguém respondeu
      // SÓ ressuscita quem estava MORTO (finalizado). Card em coluna de trabalho — montando pedido,
      // em atendimento, orçando, aguardando humano, reclamação, follow-up... — NÃO se mexe: quem está
      // sendo atendido não pode saltar de coluna só porque o cliente mandou mais uma mensagem.
      // (A IA reengata o lead ressuscitado — coluna "IA atende".)
      if (clienteEsperando && !agAtivo && !ehGrupo && coluna === "finalizado") coluna = "ia-atende";
    }
    // GRUPO (não silenciado): mensagem NOVA (depois do último "encerrar") sobe pra "Aguardando
    // atendimento humano" (piscando). Se VOCÊ já respondeu (sua saída depois da última entrada), vai
    // pra "Em atendimento". Silenciado, ou já "encerrado"/visto, fica em "Grupos". ENCERRAR → Grupos.
    if ((String(r.estado) === "grupo" || String(r.origem) === "grupo") && pareceIdDeGrupo(r.telefone as string)) {
      const inn = String(r.ultima_in_em || ""), out = String(r.ultima_out_em || ""), enc = String(r.encerrado_em || "");
      if (silenciadoR || !inn || inn <= enc) coluna = "grupos";
      else coluna = out > inn ? "em-atendimento" : "aguardando-humano";
    }
    // TRANSFERIDO e o novo responsável ainda não respondeu → fica em "Aguardando atendimento humano"
    // (pra ele pegar). Assim que ele responde, o /enviar tira da lista e o card vira "Em atendimento".
    const transferido = transferidos.has(String(r.id));
    if (transferido && coluna === "em-atendimento") coluna = "aguardando-humano";
    return { ...r, coluna, status_cliente: statusCli[String(r.id)] || null, lembrete: lembretes.has(String(r.id)) ? 1 : 0, silenciado: silenciadoR ? 1 : 0, transferido: transferido ? 1 : 0, agendado_ia: agAtivo ? ag!.quando : null, agendado_enviado: agAtivo && ag!.enviado ? 1 : 0, agendado_msg: agAtivo ? (ag!.mensagem || null) : null, remarket_em: rm ? rm.desde + remarketHoras * 3600e3 : null, remarket_enviado: rm && rm.enviado ? 1 : 0 };
  });
  return c.json({ colunas, conversas });
});

// ── REATIVAR A IA EM VÁRIOS LEADS (ex.: leads da campanha parados) ────────────────────
// Devolve as conversas pra IA e manda uma saudação de reengajamento, pra a Big recomeçar o
// atendimento (triagem + varejo). Só gestor. Pula grupos. Não mexe em quem já está sendo atendido
// se não estiver na lista enviada — o app manda os ids da coluna escolhida.
atendimento.post("/reativar-ia", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!ehGestorAtend(u)) return c.json({ error: "sem_acesso" }, 403);
  const b = await c.req.json<{ ids?: string[] }>().catch(() => ({} as { ids?: string[] }));
  const ids = Array.isArray(b.ids) ? [...new Set(b.ids.map(String))].slice(0, 300) : [];
  if (!ids.length) return c.json({ error: "sem leads" }, 400);
  const saud = "Oi! 💛 Aqui é a *Big Tricot* 🧶 Passando pra saber se posso te ajudar em algo — me conta o que você procura que eu já te atendo por aqui 😊";
  // Lê a lista de transferidos UMA vez (tira os reativados dela no fim).
  let transf: string[] = [];
  try { const cfg = await lerConfig(c.env); const a = JSON.parse(cfg.atend_transferidos || "[]"); if (Array.isArray(a)) transf = a.map(String); } catch { transf = []; }
  let reativados = 0;
  for (const id of ids) {
    const conv = await c.env.DB.prepare("SELECT id, telefone, estado, origem FROM atend_conversas WHERE id=?").bind(id).first<{ id: string; telefone: string; estado: string | null; origem: string | null }>().catch(() => null);
    if (!conv || !conv.telefone) continue;
    if (conv.estado === "grupo" || conv.origem === "grupo") continue;       // não mexe em grupo
    await c.env.DB.prepare("UPDATE atend_conversas SET estado='ia-triagem', responsavel=NULL, encerrado_em=NULL, coluna_manual=NULL, atualizado_em=datetime('now') WHERE id=?").bind(id).run();
    await c.env.DB.prepare("DELETE FROM atend_agendamentos WHERE conversa_id=?").bind(id).run().catch(() => {});
    await enviarBot(c.env, id, conv.telefone, { tipo: "texto", texto: saud });
    await c.env.DB.prepare("UPDATE atend_conversas SET ultima_out_em=datetime('now') WHERE id=?").bind(id).run();
    reativados++;
  }
  if (transf.length) { const novo = transf.filter((x) => !ids.includes(x)); if (novo.length !== transf.length) await salvarConfigJson(c.env, "atend_transferidos", novo); }
  return c.json({ ok: true, reativados });
});

// ── JUNTAR DUPLICADOS: mescla conversas do MESMO contato (núcleo DDD+8 dígitos) ────────
// Ex.: o número chegou ora com o 9º dígito, ora sem, e viraram dois cards. Junta o histórico
// no card mais ANTIGO, preenche os campos vazios com os dados dos outros e apaga os repetidos.
export async function juntarDuplicadosAtend(env: Env): Promise<{ mesclados: number; removidos: number }> {
  const { results } = await env.DB.prepare(
    `SELECT id, telefone, criado_em, atualizado_em, estado, cliente_id, nome, cnpj, cidade, uf, contato_nome, card_id, responsavel, tipo, representante, pedido_id, ultima_in_em, ultima_out_em, encerrado_em
       FROM atend_conversas WHERE COALESCE(estado,'') <> 'grupo'`
  ).all<Record<string, string | null>>().catch(() => ({ results: [] as Record<string, string | null>[] }));
  const grupos = new Map<string, Record<string, string | null>[]>();
  for (const r of (results || [])) {
    const nuc = nucleoTel(String(r.telefone || ""));
    if (nuc.length < 10) continue;               // número curto/estranho: não arrisca juntar
    (grupos.get(nuc) || grupos.set(nuc, []).get(nuc)!).push(r);
  }
  const remap = new Map<string, string>();       // id apagado → id que ficou (pra config)
  let mesclados = 0, removidos = 0;
  // Mescla uma lista (canon = 1º item) numa só conversa: move histórico, preenche vazios, apaga o resto.
  const mesclar = async (lista: Record<string, string | null>[]) => {
    const canon = lista[0], dups = lista.slice(1);
    const dupIds = dups.map((d) => String(d.id));
    const ph = dupIds.map(() => "?").join(",");
    const recente = [...lista].sort((a, b) => String(b.atualizado_em || "").localeCompare(String(a.atualizado_em || "")))[0];
    const maxOf = (col: string) => lista.map((x) => String(x[col] || "")).filter(Boolean).sort().pop() || null;
    const pick = (col: string) => canon[col] || dups.map((d) => d[col]).find(Boolean) || null;
    await env.DB.prepare(`UPDATE atend_mensagens SET conversa_id=? WHERE conversa_id IN (${ph})`).bind(canon.id, ...dupIds).run();
    await env.DB.prepare(`UPDATE OR IGNORE atend_interesses SET conversa_id=? WHERE conversa_id IN (${ph})`).bind(canon.id, ...dupIds).run().catch(() => {});
    await env.DB.prepare(
      `UPDATE atend_conversas SET cliente_id=?, nome=?, cnpj=?, cidade=?, uf=?, contato_nome=?, card_id=?, responsavel=?, tipo=?, representante=?, pedido_id=?, estado=?, ultima_in_em=?, ultima_out_em=?, encerrado_em=?, atualizado_em=datetime('now') WHERE id=?`
    ).bind(pick("cliente_id"), pick("nome"), pick("cnpj"), pick("cidade"), pick("uf"), pick("contato_nome"), pick("card_id"), pick("responsavel"), pick("tipo"), pick("representante"), pick("pedido_id"), recente.estado || canon.estado, maxOf("ultima_in_em"), maxOf("ultima_out_em"), recente.encerrado_em || null, canon.id).run();
    await env.DB.prepare(`DELETE FROM atend_conversas WHERE id IN (${ph})`).bind(...dupIds).run();
    for (const dId of dupIds) remap.set(dId, String(canon.id));
    mesclados++; removidos += dupIds.length;
  };
  // 1ª passada: MESMO número (núcleo DDD+8). Canônica = a mais ANTIGA.
  for (const lista of grupos.values()) {
    if (lista.length < 2) continue;
    lista.sort((a, b) => String(a.criado_em || "").localeCompare(String(b.criado_em || "")));
    await mesclar(lista);
  }
  // Um número é VÁLIDO (WhatsApp de verdade) se, tirando o 55, sobra DDD (11–99) + 8 ou 9 dígitos.
  const telValido = (t: string) => {
    let d = digitos(t);
    if ((d.length === 12 || d.length === 13) && d.startsWith("55")) d = d.slice(2);
    const ddd = parseInt(d.slice(0, 2), 10);
    return (d.length === 10 || d.length === 11) && ddd >= 11 && ddd <= 99;
  };
  // 2ª passada: MESMA LOJA (nome idêntico) mas um card com número TORTO (inválido, ex.: fantasma de
  // campanha) → junta o fantasma no card do número REAL. Só mescla quando há ao menos 1 número
  // inválido no grupo — assim dois contatos diferentes com números válidos NUNCA se fundem por engano.
  const vivos = (results || []).filter((r) => !remap.has(String(r.id)));
  const porNome = new Map<string, Record<string, string | null>[]>();
  for (const r of vivos) {
    const nome = String(r.nome || r.contato_nome || "").trim().toLowerCase().replace(/\s+/g, " ");
    if (nome.length < 4) continue;               // nome curto/genérico: não arrisca juntar
    (porNome.get(nome) || porNome.set(nome, []).get(nome)!).push(r);
  }
  for (const lista of porNome.values()) {
    if (lista.length < 2) continue;
    if (lista.every((x) => telValido(String(x.telefone || "")))) continue;   // todos válidos → não junta
    // Canônica: número VÁLIDO primeiro; depois quem tem mais dados (cliente/cnpj); depois a mais antiga.
    lista.sort((a, b) => {
      const va = telValido(String(a.telefone || "")) ? 1 : 0, vb = telValido(String(b.telefone || "")) ? 1 : 0;
      if (va !== vb) return vb - va;
      const da = (a.cliente_id ? 2 : 0) + (a.cnpj ? 1 : 0), db = (b.cliente_id ? 2 : 0) + (b.cnpj ? 1 : 0);
      if (da !== db) return db - da;
      return String(a.criado_em || "").localeCompare(String(b.criado_em || ""));
    });
    await mesclar(lista);
  }
  // 3ª passada: card FANTASMA (número inválido, ex.: @lid de anúncio ou id torto) cujo PRIMEIRO
  // NOME da pessoa aparece entre as palavras de UM card de número REAL → junta o fantasma nele.
  // Ex.: fantasma "Cida" cai no card "Cida (BONUCH) - COMERCIAL DE ROUPAS AGUIAR" (número real).
  // Casa contra nome + contato juntos (os campos guardam o nome em lugares diferentes). TRAVA DE
  // SEGURANÇA: só junta quando EXATAMENTE UM card real casa — senão é ambíguo (duas clientes com o
  // mesmo primeiro nome) e NÃO arrisca fundir dois clientes de verdade.
  const palavrasDe = (r: Record<string, string | null>) =>
    new Set(semAcento(`${r.nome || ""} ${r.contato_nome || ""}`).replace(/[^a-z0-9]+/g, " ").split(" ").filter((t) => t.length >= 3));
  const vivos2 = (results || []).filter((r) => !remap.has(String(r.id)));
  const fantasmas = vivos2.filter((r) => !telValido(String(r.telefone || "")));
  const reais = vivos2.filter((r) => telValido(String(r.telefone || "")));
  for (const f of fantasmas) {
    const primeiro = (semAcento(String(f.contato_nome || f.nome || "")).replace(/[^a-z0-9 ]+/g, " ").trim().split(/\s+/)[0]) || "";
    if (primeiro.length < 3) continue;           // nome curto/genérico: não arrisca
    const candidatos = reais.filter((r) => !remap.has(String(r.id)) && palavrasDe(r).has(primeiro));
    if (candidatos.length !== 1) continue;        // 0 ou 2+ candidatos reais → ambíguo, pula
    await mesclar([candidatos[0], f]);            // canônica = o card real; junta o fantasma nele
  }
  // 4) Conserta as listas de config (lembretes/silenciados/agendamentos) que apontavam pros ids apagados.
  if (remap.size) {
    const cfg = await lerConfig(env);
    const remapa = (id: string) => remap.get(id) || id;
    for (const chave of ["atend_lembretes", "atend_silenciados"]) {
      try { const arr = JSON.parse(cfg[chave] || "[]"); if (Array.isArray(arr)) await salvarConfigJson(env, chave, [...new Set(arr.map((x) => remapa(String(x))))]); } catch { /* ok */ }
    }
    try {
      // Repõe o conversa_id dos agendamentos dos cards mesclados e mantém 1 por conversa.
      for (const [de, para] of remap) if (de !== para) await env.DB.prepare("UPDATE atend_agendamentos SET conversa_id=? WHERE conversa_id=?").bind(para, de).run();
      await env.DB.prepare("DELETE FROM atend_agendamentos WHERE id NOT IN (SELECT id FROM atend_agendamentos GROUP BY conversa_id)").run();
    } catch { /* ok */ }
  }
  return { mesclados, removidos };
}
// Botão "Juntar duplicados" — chama a mesma lógica que o cron roda sozinho.
atendimento.post("/juntar-duplicados", async (c) => {
  const r = await juntarDuplicadosAtend(c.env);
  return c.json({ ok: true, ...r });
});
// "Cruzar com a base agora": roda o cruzamento na hora (o cron também roda sozinho 3x/dia). Repete
// em lotes de 400 até acabar (ou 10 lotes = 4000). GET pra poder rodar abrindo o link no navegador.
const cruzarBaseAgora = async (c: { env: Env }) => {
  let ligados = 0;
  for (let i = 0; i < 10; i++) { const n = await cruzarContatosBase(c.env); ligados += n; if (n < 400) break; }
  const nomes = await sincronizarNomesWhatsapp(c.env).catch(() => 0);  // puxa nomes da agenda do WhatsApp
  return { ligados, nomes };
};
atendimento.get("/cruzar-base", async (c) => c.json({ ok: true, ...(await cruzarBaseAgora(c)) }));
atendimento.post("/cruzar-base", async (c) => c.json({ ok: true, ...(await cruzarBaseAgora(c)) }));

// Silencia/reativa uma conversa (grupo barulhento, etc.): o card NÃO pisca e não toca som/aviso.
atendimento.post("/:id/silenciar", async (c) => {
  const id = c.req.param("id");
  const gA = await guardConversa(c, id);
  if ("erro" in gA) return gA.erro;
  const b = await c.req.json<{ on?: boolean }>().catch(() => ({} as { on?: boolean }));
  const cfg = await lerConfig(c.env);
  let arr: string[] = [];
  try { const s = JSON.parse(cfg.atend_silenciados || "[]"); if (Array.isArray(s)) arr = s.map(String); } catch { arr = []; }
  const set = new Set(arr);
  if (b.on === false) set.delete(id);
  else if (b.on === true) set.add(id);
  else { if (set.has(id)) set.delete(id); else set.add(id); }
  await salvarConfigJson(c.env, "atend_silenciados", [...set]);
  return c.json({ ok: true, silenciado: set.has(id) });
});

// Status do cliente (marcado à mão): Primeira compra / Compra recorrente / etc. Guardado num mapa
// na config { conversaId: status }. Aparece como selo no card fechado e no painel da conversa.
atendimento.post("/:id/status-cliente", async (c) => {
  const id = c.req.param("id");
  const gA = await guardConversa(c, id);
  if ("erro" in gA) return gA.erro;
  const b = await c.req.json<{ status?: string }>().catch(() => ({} as { status?: string }));
  const cfg = await lerConfig(c.env);
  let mapa: Record<string, string> = {};
  try { const m = JSON.parse(cfg.atend_status_cliente || "{}"); if (m && typeof m === "object") mapa = m as Record<string, string>; } catch { mapa = {}; }
  const st = String(b.status ?? "").trim().slice(0, 30);
  if (st) mapa[id] = st; else delete mapa[id];
  await salvarConfigJson(c.env, "atend_status_cliente", mapa);
  return c.json({ ok: true, status: st || null });
});

// Consulta um CNPJ e devolve os dados (NÃO grava — o front preenche o formulário pra revisar/Salvar).
// Consulta a BASE própria (nome, cidade e representante) E a RECEITA (razão social e situação da empresa).
// Serve pra um lead vazio: digita o CNPJ, clica buscar, e nome/cidade/UF vêm sozinhos.
// Tira o CNPJ/CPF que vem GRUDADO no nome no cadastro do ERP: "43 825 218 MARCIO..." → "MARCIO...",
// "FULANA 91320534368" → "FULANA". Só mexe se for um bloco de ≥7 dígitos/pontuação no começo ou fim.
function limparNomeDoc(n: string): string {
  return String(n || "")
    .replace(/^[\d][\d.\-/\s]{6,}?(?=[A-Za-zÀ-ÿ])/, "")   // documento colado no INÍCIO
    .replace(/\s+[\d][\d.\-/\s]{6,}$/, "")                 // documento colado no FIM
    .replace(/\s{2,}/g, " ")
    .trim();
}
atendimento.post("/consultar-cnpj", async (c) => {
  const b = await c.req.json<{ cnpj?: string }>().catch(() => ({} as { cnpj?: string }));
  const cnpj = digitos(b.cnpj || "");
  if (cnpj.length !== 14) return c.json({ ok: false, erro: "CNPJ precisa ter 14 dígitos." }, 400);
  const root8 = cnpj.slice(0, 8);   // raiz do CNPJ (identifica a empresa, sem a filial)
  // Muitos cadastros vêm do ERP com o CNPJ/CPF COLADO no nome ("43 825 218 FULANO") e a coluna cnpj
  // vazia. Então procura nas DUAS colunas, ignorando pontuação E espaços: casa pelo CNPJ completo na
  // coluna cnpj, ou pelo documento embutido no nome (completo ou pela raiz de 8 dígitos).
  const stripCnpj = "REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-',''),' ','')";
  const stripNome = "REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(nome,''),'.',''),'/',''),'-',''),' ','')";
  type Row = { nome: string | null; cidade: string | null; uf: string | null; representante: string | null; razao_social: string | null };
  let cliBase = await c.env.DB.prepare(
    `SELECT nome, cidade, uf, representante, razao_social FROM clientes WHERE ${stripCnpj} = ? LIMIT 1`
  ).bind(cnpj).first<Row>().catch(() => null);
  if (!cliBase) cliBase = await c.env.DB.prepare(
    `SELECT nome, cidade, uf, representante, razao_social FROM clientes WHERE ${stripNome} LIKE ? OR ${stripNome} LIKE ? LIMIT 1`
  ).bind("%" + cnpj + "%", "%" + root8 + "%").first<Row>().catch(() => null);
  const cfgAt = await lerConfig(c.env);
  const consultarReceita = () => deps(c.env, { url: cfgAt.catalogo_url, senha: cfgAt.catalogo_senha, msg: cfgAt.catalogo_msg }, vitrineDe(cfgAt.vitrine_url)).consultarCnpj(cnpj);
  // A Receita é consultada SEMPRE (mesmo com o cliente na base). null = não deu pra falar com ela agora.
  const rec = await consultarReceitaCnpj(cnpj).catch(() => null);
  if (cliBase) {
    const nome = limparNomeDoc(cliBase.nome || "") || rec?.fantasia || rec?.razao || null;   // tira o número grudado no nome
    return c.json({
      ok: true, achou: true, na_base: true, nome, cidade: cliBase.cidade || rec?.cidade || null, uf: cliBase.uf || rec?.uf || null,
      representante: cliBase.representante, razao_social: rec?.razao || cliBase.razao_social || null,
      ativa: rec?.existe ? rec.ativa : null, situacao: rec?.existe ? rec.situacao : null, receita: rec ? (rec.existe ? "ok" : "nao_achou") : "erro", fonte: "base",
    });
  }
  if (rec?.existe) return c.json({ ok: true, achou: true, na_base: false, ativa: rec.ativa, situacao: rec.situacao, receita: "ok", razao_social: rec.razao, nome: rec.fantasia || rec.razao, cidade: rec.cidade, uf: rec.uf, representante: null, fonte: "receita" });
  // as duas primeiras fontes falharam ou não acharam: tenta a consulta com mais um provedor
  const info = await consultarReceita();
  if (!info.existe) return c.json({ ok: true, achou: false, erro_rede: !!info.erro, fonte: info.fonte });
  return c.json({ ok: true, achou: true, na_base: false, ativa: info.ativa, nome: info.nome, cidade: info.cidade, uf: info.uf, representante: null, fonte: info.fonte });
});

// Marca/desmarca um LEMBRETE no card (deixa o card pulsando pra não esquecer de falar com o lead).
atendimento.post("/:id/lembrete", async (c) => {
  const id = c.req.param("id");
  const gA = await guardConversa(c, id);
  if ("erro" in gA) return gA.erro;
  const b = await c.req.json<{ on?: boolean }>().catch(() => ({} as { on?: boolean }));
  const cfg = await lerConfig(c.env);
  let arr: string[] = [];
  try { const l = JSON.parse(cfg.atend_lembretes || "[]"); if (Array.isArray(l)) arr = l.map(String); } catch { arr = []; }
  const set = new Set(arr);
  if (b.on === false) set.delete(id);
  else if (b.on === true) set.add(id);
  else { if (set.has(id)) set.delete(id); else set.add(id); }
  await salvarConfigJson(c.env, "atend_lembretes", [...set]);
  return c.json({ ok: true, lembrete: set.has(id) });
});

// ── "Chamar IA": agenda uma saudação automática pra um dia/horário escolhido ──────────
// Guarda uma lista JSON (atend_agendamentos) de { id, conversaId, telefone, quando(ms) }.
// O cron de 5 min (processarAgendamentos) dispara quando chega a hora, com a saudação
// certa pelo período: manhã → "Bom dia", tarde → "Boa tarde", noite → "Boa noite".
type Agendamento = { id: string; conversaId: string; telefone: string; quando: number; criado_em: number; enviado?: boolean; mensagem?: string };
// Agora vem da TABELA atend_agendamentos (uma linha por agendamento) — não mais do blob JSON, que
// sofria corrida ao agendar vários e perdia a maioria.
async function lerAgendamentos(env: Env): Promise<Agendamento[]> {
  const { results } = await env.DB.prepare(
    "SELECT id, conversa_id, telefone, quando, criado_em, enviado, mensagem FROM atend_agendamentos"
  ).all<{ id: string; conversa_id: string; telefone: string | null; quando: number; criado_em: number | null; enviado: number | null; mensagem: string | null }>()
    .catch(() => ({ results: [] as { id: string; conversa_id: string; telefone: string | null; quando: number; criado_em: number | null; enviado: number | null; mensagem: string | null }[] }));
  return results.map((r) => ({ id: r.id, conversaId: String(r.conversa_id), telefone: r.telefone || "", quando: Number(r.quando), criado_em: Number(r.criado_em || 0), enviado: !!r.enviado, mensagem: r.mensagem || undefined }));
}
// Migra agendamentos do formato ANTIGO (blob JSON em config) pra tabela — UMA vez. Chamado no cron
// e no endpoint, pra não perder os que já estavam agendados quando a mudança subiu.
async function migrarAgendamentosLegado(env: Env, cfg: Record<string, string>): Promise<void> {
  const raw = cfg.atend_agendamentos;
  if (!raw || raw === "[]") return;
  let velhos: Agendamento[] = [];
  try { const l = JSON.parse(raw); velhos = Array.isArray(l) ? l : []; } catch { velhos = []; }
  for (const a of velhos) {
    if (!a || !a.conversaId || !a.quando) continue;
    try {
      await env.DB.prepare("INSERT OR IGNORE INTO atend_agendamentos (id, conversa_id, telefone, quando, criado_em, enviado, mensagem) VALUES (?,?,?,?,?,?,?)")
        .bind(a.id || uid(), String(a.conversaId), a.telefone || "", Number(a.quando), Number(a.criado_em || Date.now()), a.enviado ? 1 : 0, a.mensagem || null).run();
    } catch { /* ok */ }
  }
  await salvarConfigJson(env, "atend_agendamentos", []);
}

// REMARKET: cards que o atendente arrasta pra coluna "🔁 Remarket". Depois de X horas (padrão 24)
// o cron manda UMA mensagem de remarketing pro cliente. Se o cliente responder antes, sai da coluna
// (vai pra "Aguardando humano") e o remarket é cancelado. Lista JSON em atend_remarket.
type Remarket = { conversaId: string; telefone: string; desde: number; enviado?: boolean };
function lerRemarket(cfg: Record<string, string>): Remarket[] {
  try { const l = JSON.parse(cfg.atend_remarket || "[]"); return Array.isArray(l) ? l as Remarket[] : []; } catch { return []; }
}
const MSG_REMARKET_PADRAO = "Oi {nome}! 😊 Passando aqui pra saber se posso te ajudar a fechar seu pedido. Temos novidades lindas saindo agora e consigo uma condição especial pra você. Quer dar uma olhada? 💛🧶";
atendimento.post("/:id/agendar-ia", async (c) => {
  const id = c.req.param("id");
  const gA = await guardConversa(c, id);
  if ("erro" in gA) return gA.erro;
  const b = await c.req.json<{ quando?: number; cancelar?: boolean; mensagem?: string }>().catch(() => ({} as { quando?: number; cancelar?: boolean; mensagem?: string }));
  // Só um agendamento por conversa: apaga o anterior DESTA conversa (atômico — não mexe nos outros,
  // por isso agendar vários seguidos não se sobrescreve mais).
  await c.env.DB.prepare("DELETE FROM atend_agendamentos WHERE conversa_id=?").bind(id).run();
  if (b.cancelar) return c.json({ ok: true, agendado: null });
  const quando = Number(b.quando || 0);
  if (!quando || !isFinite(quando)) return c.json({ error: "Escolha o dia e o horário." }, 400);
  const conv = await c.env.DB.prepare("SELECT telefone FROM atend_conversas WHERE id=?").bind(id).first<{ telefone: string }>();
  if (!conv) return c.json({ error: "Conversa não encontrada." }, 404);
  const mensagem = String(b.mensagem ?? "").trim().slice(0, 2000) || null;
  await c.env.DB.prepare("INSERT INTO atend_agendamentos (id, conversa_id, telefone, quando, criado_em, enviado, mensagem) VALUES (?,?,?,?,?,0,?)")
    .bind(uid(), id, conv.telefone, quando, Date.now(), mensagem).run();
  // Agendar uma mensagem REABRE o atendimento: se o card estava "finalizado", tira o encerrado_em
  // pra ele ir (e ficar) na coluna "Contato follow-up" — senão a regra do encerrado o puxava de volta
  // pra "Atendimento finalizado" logo depois de agendar.
  await c.env.DB.prepare("UPDATE atend_conversas SET encerrado_em=NULL, atualizado_em=datetime('now') WHERE id=?").bind(id).run();
  return c.json({ ok: true, agendado: quando });
});

// Palavras-chave (interesses detectados) por contato — pra filtrar a lista da campanha por
// assunto ("manta", "almofada"…). Junta os termos + a última mensagem de cada conversa.
atendimento.get("/interesses-contatos", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "nao_logado" }, 401);
  const { results } = await c.env.DB.prepare(
    `SELECT co.telefone AS telefone,
            (SELECT GROUP_CONCAT(ai.termo, ' ') FROM atend_interesses ai WHERE ai.conversa_id = co.id) AS termos,
            (SELECT m.texto FROM atend_mensagens m WHERE m.conversa_id=co.id AND m.direcao='in' AND m.tipo NOT IN ('nota','sistema') ORDER BY m.criado_em DESC LIMIT 1) AS ultima_in
       FROM atend_conversas co
      WHERE COALESCE(co.estado,'') <> 'grupo'
        AND (EXISTS (SELECT 1 FROM atend_interesses ai WHERE ai.conversa_id = co.id) OR co.ultima_in_em IS NOT NULL)`
  ).all<{ telefone: string; termos: string | null; ultima_in: string | null }>().catch(() => ({ results: [] as { telefone: string; termos: string | null; ultima_in: string | null }[] }));
  const contatos = (results || []).map((r) => ({ telefone: r.telefone, palavras: `${r.termos || ""} ${r.ultima_in || ""}`.trim().slice(0, 300) }));
  return c.json({ contatos });
});

// ── CONTATOS salvos no WhatsApp (via Z-API) — pra iniciar conversa com alguém ───────
atendimento.get("/contatos-whatsapp", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "nao_logado" }, 401);
  const cfg = await lerConfig(c.env);
  const base = (cfg.zapi_base || "https://api.z-api.io").replace(/\/+$/, "");
  const inst = cfg.zapi_instance || "", token = cfg.zapi_token || "";
  if (!inst || !token) return c.json({ contatos: [], erro: "sem-credenciais" });
  const headers: Record<string, string> = {};
  if (cfg.zapi_client_token) headers["Client-Token"] = cfg.zapi_client_token;
  const map = new Map<string, { nome: string; telefone: string }>();
  try {
    for (let page = 1; page <= 30; page++) {
      const r = await fetch(`${base}/instances/${inst}/token/${token}/contacts?page=${page}&pageSize=200`, { headers, signal: AbortSignal.timeout(12000) });
      if (!r.ok) break;
      const data = await r.json() as unknown;
      const arr: Array<Record<string, unknown>> = Array.isArray(data) ? data as Array<Record<string, unknown>> : [];
      if (!arr.length) break;
      for (const ct of arr) {
        const tel = digitos(ct.phone ?? ct.id ?? "");
        if (tel.length < 10 || tel.length > 15) continue;                 // pula grupos/inválidos
        const nome = String(ct.name ?? ct.short ?? ct.notify ?? ct.vname ?? "").trim().slice(0, 80) || ("+" + tel);
        if (!map.has(tel)) map.set(tel, { nome, telefone: tel });
      }
      if (arr.length < 200) break;
    }
  } catch { /* devolve o que já tiver */ }
  // Anexa a FOTO de perfil já em cache (dos contatos que a gente já conversou) — casa pelo núcleo
  // do telefone (DDD + 8 dígitos). Quem nunca conversou fica sem foto (o front mostra as iniciais).
  const fotos = new Map<string, string>();
  try {
    const { results } = await c.env.DB.prepare("SELECT telefone, foto_url FROM atend_conversas WHERE foto_url IS NOT NULL AND foto_url <> ''").all<{ telefone: string; foto_url: string }>();
    for (const r of (results || [])) { const n = nucleoTel(String(r.telefone || "")); if (n.length >= 10 && !fotos.has(n)) fotos.set(n, r.foto_url); }
  } catch { /* sem fotos, tudo bem */ }
  const contatos = [...map.values()].map((ct) => ({ ...ct, foto: fotos.get(nucleoTel(ct.telefone)) || null }))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  return c.json({ contatos });
});

// ── INICIAR uma conversa (o atendente manda a 1ª mensagem) ─────────────────────────
atendimento.post("/nova-conversa", async (c) => {
  const gP = await exigirFuncao(c, "crm.nova"); if ("erro" in gP) return gP.erro;
  const b = await c.req.json<{ telefone?: string; texto?: string; nome?: string; responsavel?: string }>().catch(() => ({}) as Record<string, string>);
  const tel = digitos(b.telefone);
  const texto = String(b.texto ?? "").trim();
  if (tel.length < 10) return c.json({ error: "número inválido" }, 400);
  // texto é OPCIONAL: dá pra abrir a conversa só com um ANEXO (mandado logo depois, em chamada separada).
  const resp = (b.responsavel || "").trim() || "Atendente";
  const nomeManual = String(b.nome ?? "").trim().slice(0, 80) || null;
  const conv = await acharConversaPorTelefone(c.env, tel);
  let convId: string;
  if (conv) {
    convId = conv.id;
    await c.env.DB.prepare("UPDATE atend_conversas SET estado='atendimento-humano', responsavel=?, atualizado_em=datetime('now') WHERE id=?").bind(resp, convId).run();
  } else {
    convId = uid();
    const cliente = await identificarCliente(c.env, tel);
    await c.env.DB.prepare(
      "INSERT INTO atend_conversas (id, telefone, estado, origem, tipo, cliente_id, nome, contato_nome, responsavel, ultima_out_em, atualizado_em) VALUES (?, ?, 'atendimento-humano', 'manual', ?, ?, ?, ?, ?, datetime('now'), datetime('now'))"
    ).bind(convId, tel, cliente ? "lojista" : null, cliente?.id ?? null, cliente?.nome ?? nomeManual, nomeManual, resp).run();
  }
  // Só manda/registra a 1ª mensagem se houver TEXTO (senão a conversa abre só com o anexo, que vem depois).
  if (texto) {
    await addMsg(c.env, convId, "out", resp, "texto", texto);
    await c.env.DB.prepare("UPDATE atend_conversas SET ultima_out_em=datetime('now') WHERE id=?").bind(convId).run();
    await enviarWhatsapp(c.env, tel, { tipo: "texto", texto });
  }
  return c.json({ ok: true, conversa_id: convId });
});

// ── ANEXAR e ENVIAR um arquivo (imagem/documento) pro cliente ─────────────────────
atendimento.post("/:id/enviar-arquivo", async (c) => {
  const id = c.req.param("id");
  const g = await guardConversa(c, id);
  if ("erro" in g) return g.erro;
  const conv = await c.env.DB.prepare("SELECT telefone FROM atend_conversas WHERE id=?").bind(id).first<{ telefone: string }>();
  if (!conv) return c.json({ error: "conversa não encontrada" }, 404);
  const form = await c.req.formData().catch(() => null);
  const entry = form?.get("file");
  if (!entry || typeof entry === "string") return c.json({ error: "arquivo é obrigatório" }, 400);
  const file = entry as Blob & { name?: string };
  if (file.size === 0) return c.json({ error: "arquivo é obrigatório" }, 400);
  if (file.size > 40 * 1024 * 1024) return c.json({ error: "arquivo muito grande (máx. 40MB)" }, 400);
  const autor = String(form?.get("autor") || "Atendente").trim() || "Atendente";
  const legenda = String(form?.get("legenda") || "").trim();
  const nomeArq = (file.name || "arquivo").slice(0, 120);
  const ext = (nomeArq.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin";
  const ct = file.type || "application/octet-stream";
  const ehImagem = ct.startsWith("image/");
  const ehAudio = ct.startsWith("audio/");
  const nome = `${uid()}.${ext}`;
  // Salva no R2 bufferizando (length conhecido) — mais confiável que um stream sem tamanho.
  // Blindado: se falhar, devolve um ERRO CLARO (nada de 500 solto que vira "não consegui enviar").
  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer();
    await c.env.BUCKET.put(`atend/${nome}`, bytes, { httpMetadata: { contentType: ct } });
  } catch (e) {
    return c.json({ error: "não consegui salvar o arquivo (" + String((e as Error)?.message || e).slice(0, 120) + ")" }, 500);
  }
  const url = `${new URL(c.req.url).origin}/api/atendimento/arquivo/${nome}`;
  const msgId = await addMsg(c.env, id, "out", autor, "arquivo", legenda || nomeArq, { arquivoUrl: url });
  // Enviar arquivo também é ação de humano → ASSUME o atendimento (a IA para de responder).
  {
    const generico = ["atendente", "sistema", "bot", "ia", "big", "robô", "robo"].includes((autor || "").toLowerCase());
    const nomeReal = autor && !generico ? autor : "";
    await c.env.DB.prepare(
      `UPDATE atend_conversas SET estado = CASE WHEN estado IN ('grupo','reclamacao') THEN estado ELSE 'atendimento-humano' END,
          responsavel = CASE WHEN (responsavel IS NULL OR responsavel='') AND ? <> '' THEN ? ELSE responsavel END,
          encerrado_em = NULL,
          coluna_manual = CASE WHEN coluna_manual='finalizado' THEN NULL ELSE coluna_manual END,
          ultima_out_em = datetime('now'), atualizado_em = datetime('now') WHERE id = ?`
    ).bind(nomeReal, nomeReal, id).run();
    // Responder com ARQUIVO também tira o card da lista de "transferidos" (igual ao /enviar de texto),
    // senão o card transferido ficava preso em "Aguardando humano" quando a pessoa respondia só com anexo.
    try {
      const cfgT = await lerConfig(c.env);
      const tr = (() => { try { const a = JSON.parse(cfgT.atend_transferidos || "[]"); return Array.isArray(a) ? a.map(String) : []; } catch { return [] as string[]; } })();
      if (tr.includes(id)) await salvarConfigJson(c.env, "atend_transferidos", tr.filter((x) => x !== id));
    } catch { /* ok */ }
  }
  // Mandar arquivo à mão também = VOCÊ assumiu → cancela o "Chamar IA" agendado (tira o card do
  // follow-up e evita o robô disparar a mensagem agendada em cima da sua conversa).
  try { await c.env.DB.prepare("DELETE FROM atend_agendamentos WHERE conversa_id=?").bind(id).run(); } catch { /* ok */ }
  // Documento (PDF, etc.): arquivos PEQUENOS vão EMBUTIDOS (base64), o que é mais confiável.
  // Arquivos MAIORES (>8MB) vão por URL (a Z-API baixa do nosso R2) — base64 grande demais
  // estoura o corpo da requisição. Imagem/áudio seguem por URL (já funcionam).
  // Envia pro Z-API em BACKGROUND: a resposta volta NA HORA (o arquivo já está na conversa), sem
  // deixar o botão "Enviando…" travado. O base64 (embutir doc/foto) é PESADO e agora é feito AQUI DENTRO,
  // no fundo — antes era calculado ANTES de responder e segurava a tela "carregando" em foto com legenda.
  const enviarBg = (async () => {
    // Documento pequeno (PDF etc.): vai embutido (base64) — mais confiável que a Z-API baixar nossa URL.
    let docData: string | undefined;
    try { if (!ehImagem && !ehAudio && bytes.byteLength <= 8 * 1024 * 1024) docData = `data:${ct};base64,${abParaBase64(bytes)}`; } catch { docData = undefined; }
    // IMAGEM: manda a FOTO por URL (rápido e confiável, sem base64 gigante que a Z-API recusa) e,
    // se tiver legenda, manda a legenda como mensagem de TEXTO logo em seguida. Assim a foto E o
    // texto SEMPRE chegam — não depende do caption da foto (que a Z-API às vezes entregava vazio).
    const captionMidia = ehImagem ? "" : legenda;   // doc/vídeo levam a legenda junto; imagem vai separada
    const r = await enviarMidiaZapi(c.env, conv.telefone, { url, docData, ehImagem, ehAudio, ext, fileName: nomeArq, caption: captionMidia });
    if (r.enviado) await c.env.DB.prepare("UPDATE atend_mensagens SET zap_id=?, zap_id2=?, status='sent' WHERE id=?").bind(r.messageId ?? null, r.zaapId ?? null, msgId).run();
    else if (!r.enviado) await c.env.DB.prepare("UPDATE atend_mensagens SET status='falha' WHERE id=?").bind(msgId).run(); // marca "⚠️ não entregue"
    if (ehImagem && legenda && r.enviado) {
      try { await enviarWhatsapp(c.env, conv.telefone, { tipo: "texto", texto: legenda }); } catch { /* a foto já foi; se o texto falhar, só ele falta */ }
    }
  })().catch(async () => { try { await c.env.DB.prepare("UPDATE atend_mensagens SET status='falha' WHERE id=?").bind(msgId).run(); } catch { /* ok */ } });
  try { c.executionCtx.waitUntil(enviarBg); } catch { /* sem executionCtx: segue sem bloquear */ }
  return c.json({ ok: true, enviado: true, url });
});

// ── CADASTRO DO CLIENTE (link enviado pela opção 6 do menu) ──────────────────────────
// Página pública que o PRÓPRIO cliente abre e preenche; ao enviar, os "Dados coletados"
// do card são preenchidos sozinhos e cai uma nota interna avisando o time.
function escHtml(s: string): string { return String(s ?? "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m] as string)); }
function cadastroClienteHtml(cv: { contato_nome?: string | null; nome?: string | null; razao_social?: string | null; cnpj?: string | null; cidade?: string | null; uf?: string | null }): string {
  const v = (x?: string | null) => escHtml(x ?? "");
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Cadastro — Big Tricot</title>
<style>*{box-sizing:border-box}body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;background:#efe9df;color:#20302a;padding:20px 14px 40px}
.card{max-width:440px;margin:0 auto;background:#fff;border-radius:18px;box-shadow:0 16px 40px -18px rgba(20,50,35,.35);overflow:hidden}
.hd{background:#0a7a53;color:#fff;padding:22px 22px 18px;font-size:22px;font-weight:800}
.bd{padding:20px 22px 26px}.sub{margin:0 0 18px;font-size:14.5px;color:#5c6b63;line-height:1.5}
label{display:block;font-size:12.5px;font-weight:700;color:#35463f;margin:14px 0 5px}
.opt{font-weight:500;color:#93a89c}
input{width:100%;padding:12px 13px;border:1px solid #d8ddd7;border-radius:10px;font-size:15px;background:#fafbfa;color:#20302a}
input:focus{outline:none;border-color:#0a7a53;background:#fff}
.row{display:flex;gap:10px}
button{margin-top:22px;width:100%;background:#0a7a53;color:#fff;border:0;border-radius:12px;padding:14px;font-size:16px;font-weight:800;cursor:pointer}
button:active{background:#086044}</style></head>
<body><div class="card"><div class="hd">💛 Big Tricot</div><div class="bd">
<p class="sub">Preencha seu cadastro pra ficar por dentro de todos os <b>lançamentos e promoções</b> — leva 1 minutinho 😊</p>
<form method="POST">
<label>Seu nome<input name="nome" value="${v(cv.contato_nome)}" required></label>
<label>Razão social<input name="razao" value="${v(cv.razao_social)}" placeholder="Nome registrado no CNPJ"></label>
<label>Nome fantasia <span class="opt">(nome da loja)</span><input name="fantasia" value="${v(cv.nome)}" placeholder="Como sua loja é conhecida"></label>
<label>CNPJ<input name="cnpj" value="${v(cv.cnpj)}" inputmode="numeric" placeholder="00.000.000/0000-00"></label>
<div class="row"><label style="flex:2">Cidade<input name="cidade" value="${v(cv.cidade)}"></label><label style="flex:1">UF<input name="uf" value="${v(cv.uf)}" maxlength="2" placeholder="UF"></label></div>
<label>Instagram <span class="opt">(opcional)</span><input name="instagram" placeholder="@sualoja"></label>
<button type="submit">Enviar cadastro 💛</button>
</form></div></div></body></html>`;
}
function cadastroOkHtml(): string {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Cadastro enviado — Big Tricot</title>
<style>body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;background:#efe9df;color:#20302a;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:20px}
.card{max-width:400px;background:#fff;border-radius:18px;box-shadow:0 16px 40px -18px rgba(20,50,35,.35);padding:34px 26px;text-align:center}
.big{font-size:52px}h1{font-size:22px;margin:12px 0 8px;color:#0a7a53}p{color:#5c6b63;font-size:15px;line-height:1.5;margin:0}</style></head>
<body><div class="card"><div class="big">💛</div><h1>Cadastro enviado!</h1><p>Obrigado! Recebemos seus dados. Um dos nossos vendedores já vai falar com você por aqui. 😊</p></div></body></html>`;
}
atendimento.get("/cadastro/:id", async (c) => {
  const conv = await c.env.DB.prepare("SELECT contato_nome, nome, razao_social, cnpj, cidade, uf FROM atend_conversas WHERE id=?").bind(c.req.param("id")).first<{ contato_nome: string | null; nome: string | null; razao_social: string | null; cnpj: string | null; cidade: string | null; uf: string | null }>();
  if (!conv) return c.html("<h1 style='font-family:sans-serif;text-align:center;margin-top:60px'>Cadastro não encontrado 😕</h1>", 404);
  return c.html(cadastroClienteHtml(conv), 200, { "Cache-Control": "no-cache" });
});
atendimento.post("/cadastro/:id", async (c) => {
  const id = c.req.param("id");
  const conv = await c.env.DB.prepare("SELECT id FROM atend_conversas WHERE id=?").bind(id).first<{ id: string }>();
  if (!conv) return c.html("<h1 style='font-family:sans-serif;text-align:center;margin-top:60px'>Cadastro não encontrado 😕</h1>", 404);
  const form = await c.req.formData().catch(() => null);
  const g = (k: string) => String(form?.get(k) ?? "").trim();
  const nome = g("nome").slice(0, 120), fantasia = g("fantasia").slice(0, 120), razao = g("razao").slice(0, 160);
  const cnpj = g("cnpj").replace(/\D/g, "").slice(0, 14);
  const cidade = g("cidade").slice(0, 80), uf = g("uf").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2);
  const email = g("email").slice(0, 120), insta = g("instagram").replace(/^@+/, "").slice(0, 60);
  await c.env.DB.prepare(
    "UPDATE atend_conversas SET contato_nome=COALESCE(NULLIF(?,''),contato_nome), nome=COALESCE(NULLIF(?,''),nome), razao_social=COALESCE(NULLIF(?,''),razao_social), cnpj=COALESCE(NULLIF(?,''),cnpj), cidade=COALESCE(NULLIF(?,''),cidade), uf=COALESCE(NULLIF(?,''),uf), lojista=CASE WHEN ?<>'' THEN 1 ELSE lojista END, atualizado_em=datetime('now') WHERE id=?"
  ).bind(nome, fantasia, razao, cnpj, cidade, uf, cnpj, id).run();
  const resumo = [nome && "👤 " + nome, fantasia && "🏪 " + fantasia, razao && "🏢 " + razao, cnpj && "CNPJ " + cnpj, (cidade || uf) && "📍 " + [cidade, uf].filter(Boolean).join("/"), email && "✉️ " + email, insta && "📸 @" + insta].filter(Boolean).join("\n");
  await addMsg(c.env, id, "out", "sistema", "sistema", "📝 Cliente preencheu o cadastro:\n" + resumo);
  return c.html(cadastroOkHtml(), 200, { "Cache-Control": "no-cache" });
});

// Serve o arquivo anexado (do R2). A Z-API também busca por esta URL pública.
// Tipo de conteúdo por extensão do arquivo — garante que PDF/imagem/áudio sejam servidos com o
// Content-Type certo (senão o navegador não desenha a PRÉVIA do PDF e nem toca o áudio inline).
const CT_POR_EXT: Record<string, string> = {
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp",
  ogg: "audio/ogg", opus: "audio/ogg", mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", webm: "audio/webm", aac: "audio/aac", amr: "audio/amr",
  doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xml: "application/xml", csv: "text/csv", txt: "text/plain", zip: "application/zip",
};
atendimento.get("/arquivo/:nome", async (c) => {
  const nome = c.req.param("nome");
  const key = `atend/${nome}`;
  const ext = (nome.split(".").pop() || "").toLowerCase();
  // RANGE: o Safari (Mac/iPhone) e alguns players SÓ tocam áudio/vídeo se o servidor responder
  // 206 Partial Content ao pedido de faixa (Range). Antes a gente só anunciava Accept-Ranges mas
  // devolvia o arquivo inteiro (200) — por isso o play "só piscava" em outro computador.
  const rangeHeader = c.req.header("range");
  const obj = await c.env.BUCKET.get(key, rangeHeader ? { range: c.req.raw.headers } : undefined);
  if (!obj) return c.json({ error: "arquivo não encontrado" }, 404);
  const ct = CT_POR_EXT[ext] || obj.httpMetadata?.contentType || "application/octet-stream";
  const headers = new Headers({ "Content-Type": ct, "Cache-Control": "public, max-age=31536000, immutable", "Accept-Ranges": "bytes" });
  if (obj.httpEtag) headers.set("ETag", obj.httpEtag);
  const rng = (obj as { range?: { offset?: number; length?: number } }).range;
  const temBody = (obj as { body?: ReadableStream }).body;
  if (rangeHeader && rng && temBody) {
    const offset = rng.offset ?? 0;
    const length = rng.length ?? (obj.size - offset);
    const fim = offset + length - 1;
    headers.set("Content-Range", `bytes ${offset}-${fim}/${obj.size}`);
    headers.set("Content-Length", String(length));
    return new Response(temBody, { status: 206, headers });
  }
  headers.set("Content-Length", String(obj.size));
  return new Response(temBody ?? null, { headers });
});

// ── ARQUIVOS RÁPIDOS: catálogos/PDFs salvos pra mandar com 1 clique ─────────────────
interface ArqRapido { id: string; nome: string; nomeArq: string; key: string; ct: string; tamanho: number }
async function lerArquivosRapidos(env: Env): Promise<ArqRapido[]> {
  const cfg = await lerConfig(env);
  try { const a = JSON.parse(cfg.atend_arquivos_rapidos || "[]"); return Array.isArray(a) ? a as ArqRapido[] : []; } catch { return []; }
}
atendimento.get("/arquivos-rapidos", async (c) => c.json({ arquivos: await lerArquivosRapidos(c.env) }));
atendimento.post("/arquivos-rapidos", async (c) => {
  const form = await c.req.formData().catch(() => null);
  const entry = form?.get("file");
  if (!entry || typeof entry === "string") return c.json({ error: "arquivo é obrigatório" }, 400);
  const file = entry as Blob & { name?: string };
  if (file.size === 0) return c.json({ error: "arquivo vazio" }, 400);
  if (file.size > 40 * 1024 * 1024) return c.json({ error: "arquivo muito grande (máx. 40MB)" }, 400);
  const nomeFile = (file.name || "arquivo").slice(0, 120);
  const nome = (String(form?.get("nome") || "").trim() || nomeFile).slice(0, 80);
  const ext = (nomeFile.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin";
  const ct = file.type || CT_POR_EXT[ext] || "application/octet-stream";
  const key = `${uid()}.${ext}`;
  await c.env.BUCKET.put(`atend/${key}`, await file.arrayBuffer(), { httpMetadata: { contentType: ct } });
  const arr = await lerArquivosRapidos(c.env);
  arr.unshift({ id: uid(), nome, nomeArq: nomeFile, key, ct, tamanho: file.size });
  await salvarConfigJson(c.env, "atend_arquivos_rapidos", arr.slice(0, 100));
  return c.json({ ok: true, arquivos: arr });
});
atendimento.delete("/arquivos-rapidos/:aid", async (c) => {
  const aid = c.req.param("aid");
  const arr = await lerArquivosRapidos(c.env);
  const alvo = arr.find((x) => x.id === aid);
  if (alvo?.key) await c.env.BUCKET.delete(`atend/${alvo.key}`).catch(() => {});
  const novo = arr.filter((x) => x.id !== aid);
  await salvarConfigJson(c.env, "atend_arquivos_rapidos", novo);
  return c.json({ ok: true, arquivos: novo });
});
atendimento.post("/:id/enviar-rapido", async (c) => {
  const id = c.req.param("id");
  const g = await guardConversa(c, id);
  if ("erro" in g) return g.erro;
  const b = await c.req.json<{ aid?: string; autor?: string }>().catch(() => ({} as { aid?: string; autor?: string }));
  const conv = await c.env.DB.prepare("SELECT telefone FROM atend_conversas WHERE id=?").bind(id).first<{ telefone: string }>();
  if (!conv) return c.json({ error: "conversa não encontrada" }, 404);
  const alvo = (await lerArquivosRapidos(c.env)).find((x) => x.id === b.aid);
  if (!alvo) return c.json({ error: "arquivo não encontrado" }, 404);
  const autor = (b.autor || "Atendente").trim();
  const ext = (alvo.key.split(".").pop() || "bin").toLowerCase();
  const ehImagem = alvo.ct.startsWith("image/"), ehAudio = alvo.ct.startsWith("audio/");
  const url = `${new URL(c.req.url).origin}/api/atendimento/arquivo/${alvo.key}`;
  const msgId = await addMsg(c.env, id, "out", autor, "arquivo", alvo.nomeArq || alvo.nome, { arquivoUrl: url });
  await c.env.DB.prepare("UPDATE atend_conversas SET ultima_out_em=datetime('now'), atualizado_em=datetime('now') WHERE id=?").bind(id).run();
  let docData: string | undefined;
  if (!ehImagem && !ehAudio) {
    try { const obj = await c.env.BUCKET.get(`atend/${alvo.key}`); if (obj) { const bytes = await obj.arrayBuffer(); if (bytes.byteLength <= 8 * 1024 * 1024) docData = `data:${alvo.ct};base64,${abParaBase64(bytes)}`; } } catch { docData = undefined; }
  }
  const enviarBg = (async () => {
    const r = await enviarMidiaZapi(c.env, conv.telefone, { url, docData, ehImagem, ehAudio, ext, fileName: alvo.nomeArq || alvo.nome, caption: "" });
    if (r.enviado) await c.env.DB.prepare("UPDATE atend_mensagens SET zap_id=?, zap_id2=?, status='sent' WHERE id=?").bind(r.messageId ?? null, r.zaapId ?? null, msgId).run();
    else if (!r.enviado) await c.env.DB.prepare("UPDATE atend_mensagens SET status='falha' WHERE id=?").bind(msgId).run(); // marca "⚠️ não entregue"
  })().catch(async () => { try { await c.env.DB.prepare("UPDATE atend_mensagens SET status='falha' WHERE id=?").bind(msgId).run(); } catch { /* ok */ } });
  try { c.executionCtx.waitUntil(enviarBg); } catch { /* ok */ }
  return c.json({ ok: true });
});

// Enviar uma RESPOSTA PRONTA COM ANEXO: manda o arquivo (pela key salva) usando o texto como legenda.
atendimento.post("/:id/enviar-resposta", async (c) => {
  const id = c.req.param("id");
  const g = await guardConversa(c, id);
  if ("erro" in g) return g.erro;
  const b = await c.req.json<{ arquivo_key?: string; arquivo_nome?: string; texto?: string; autor?: string }>().catch(() => ({} as { arquivo_key?: string; arquivo_nome?: string; texto?: string; autor?: string }));
  const conv = await c.env.DB.prepare("SELECT telefone FROM atend_conversas WHERE id=?").bind(id).first<{ telefone: string }>();
  if (!conv) return c.json({ error: "conversa não encontrada" }, 404);
  const key = String(b.arquivo_key || "").replace(/[^a-zA-Z0-9._-]/g, "");
  if (!key) return c.json({ error: "arquivo_key é obrigatório" }, 400);
  const obj0 = await c.env.BUCKET.get(`atend/${key}`).catch(() => null);
  if (!obj0) return c.json({ error: "arquivo não encontrado" }, 404);
  const autor = (b.autor || "Atendente").trim();
  const caption = String(b.texto || "").trim().slice(0, 1000);
  const nomeArq = (b.arquivo_nome || "arquivo").slice(0, 120);
  const ext = (key.split(".").pop() || "bin").toLowerCase();
  const ct = obj0.httpMetadata?.contentType || CT_POR_EXT[ext] || "application/octet-stream";
  const ehImagem = ct.startsWith("image/"), ehAudio = ct.startsWith("audio/");
  const url = `${new URL(c.req.url).origin}/api/atendimento/arquivo/${key}`;
  // O TEXTO vai como mensagem SEPARADA (não como legenda da mídia): legenda de mídia com texto longo
  // — e respostas prontas costumam ter texto longo — o WhatsApp CORTA/derruba, e só chegava a foto/vídeo.
  // Registra as duas no histórico: a mídia e, logo depois, o texto.
  const msgMidiaId = await addMsg(c.env, id, "out", autor, "arquivo", nomeArq, { arquivoUrl: url });
  const msgTxtId = caption ? await addMsg(c.env, id, "out", autor, "texto", caption) : null;
  await c.env.DB.prepare("UPDATE atend_conversas SET ultima_out_em=datetime('now'), atualizado_em=datetime('now') WHERE id=?").bind(id).run();
  let docData: string | undefined;
  if (!ehImagem && !ehAudio) {
    try { const bytes = await obj0.arrayBuffer(); if (bytes.byteLength <= 8 * 1024 * 1024) docData = `data:${ct};base64,${abParaBase64(bytes)}`; } catch { docData = undefined; }
  }
  const enviarBg = (async () => {
    const r = await enviarMidiaZapi(c.env, conv.telefone, { url, docData, ehImagem, ehAudio, ext, fileName: nomeArq, caption: "" });
    if (r.enviado) await c.env.DB.prepare("UPDATE atend_mensagens SET zap_id=?, zap_id2=?, status='sent' WHERE id=?").bind(r.messageId ?? null, r.zaapId ?? null, msgMidiaId).run();
    else if (!r.enviado) await c.env.DB.prepare("UPDATE atend_mensagens SET status='falha' WHERE id=?").bind(msgMidiaId).run();
    // TEXTO logo DEPOIS da mídia (aparece embaixo, como se fosse a legenda — mas inteiro e garantido).
    if (caption && msgTxtId) {
      const rt = await enviarWhatsapp(c.env, conv.telefone, { tipo: "texto", texto: caption });
      if (rt.enviado) await c.env.DB.prepare("UPDATE atend_mensagens SET zap_id=?, zap_id2=?, status='sent' WHERE id=?").bind(rt.messageId ?? null, rt.zaapId ?? null, msgTxtId).run();
      else if (!rt.enviado) await c.env.DB.prepare("UPDATE atend_mensagens SET status='falha' WHERE id=?").bind(msgTxtId).run();
    }
  })().catch(async () => { try { await c.env.DB.prepare("UPDATE atend_mensagens SET status='falha' WHERE id=?").bind(msgMidiaId).run(); } catch { /* ok */ } });
  try { c.executionCtx.waitUntil(enviarBg); } catch { /* ok */ }
  return c.json({ ok: true });
});

// ── ENVIAR o link do catálogo numa conversa (botão do atendente) ───────────────────
atendimento.post("/:id/enviar-catalogo", async (c) => {
  const id = c.req.param("id");
  const g = await guardConversa(c, id);
  if ("erro" in g) return g.erro;
  const conv = await c.env.DB.prepare("SELECT id, telefone, uf FROM atend_conversas WHERE id=?").bind(id).first<{ id: string; telefone: string; uf: string | null }>();
  if (!conv) return c.json({ error: "conversa não encontrada" }, 404);
  const cfgAt = await lerConfig(c.env);
  const origin = new URL(c.req.url).origin;
  for (const s of montarCatalogo(deps(c.env, { url: cfgAt.catalogo_url, senha: cfgAt.catalogo_senha, msg: cfgAt.catalogo_msg }))) {
    s.texto = ajustarCatalogoRegiao(s.texto, conv.uf, conv.telefone);
    await addMsg(c.env, id, "out", "bot", s.tipo, s.texto);
    await enviarWhatsapp(c.env, conv.telefone, s);
  }
  await garantirCardDaConversa(c.env, id, "Catálogo enviado pelo atendente", "catalogo-recebido");
  await c.env.DB.prepare("UPDATE atend_conversas SET ultima_out_em=datetime('now') WHERE id=?").bind(id).run();
  return c.json({ ok: true });
});

// ── PRÉVIA do texto do catálogo (pra editar antes de enviar) — NÃO envia nada ──────
// O botão do atendente joga este texto no campo de mensagem; ele edita e manda pelo /enviar normal.
atendimento.get("/:id/catalogo-texto", async (c) => {
  const id = c.req.param("id");
  const conv = await c.env.DB.prepare("SELECT telefone, uf FROM atend_conversas WHERE id=?").bind(id).first<{ telefone: string; uf: string | null }>();
  if (!conv) return c.json({ error: "conversa não encontrada" }, 404);
  const cfgAt = await lerConfig(c.env);
  const texto = montarCatalogo(deps(c.env, { url: cfgAt.catalogo_url, senha: cfgAt.catalogo_senha, msg: cfgAt.catalogo_msg }))
    .filter((s) => s.tipo === "texto" && s.texto)
    .map((s) => ajustarCatalogoRegiao(s.texto, conv.uf, conv.telefone))
    .join("\n\n");
  return c.json({ texto });
});

// ── BUSCA GERAL: procura em TODAS as conversas (não só as que o quadro carregou), por
// nome, loja, telefone, cidade ou CNPJ. Mostra em que coluna cada uma está e deixa abrir.
atendimento.get("/buscar/tudo", async (c) => {
  // Mesma barreira do quadro: sem token não busca; atendente comum só acha as DELE + as sem dono.
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  const q = String(c.req.query("q") ?? "").trim().toLowerCase();
  if (q.length < 2) return c.json({ resultados: [] });
  const escopo = ehGestorAtend(u) ? "" : " WHERE (c.responsavel = ? OR c.responsavel IS NULL OR c.responsavel = '')";
  // Traz o essencial de todas as conversas (com o cadastro ligado) e aplica a MESMA regra de busca das telas.
  const { results: todas } = await c.env.DB.prepare(
    `SELECT c.id, c.telefone, c.nome, c.contato_nome, c.razao_social, c.cnpj, c.cidade, c.uf, c.estado, c.responsavel, c.ultima_in_em, c.ultima_out_em, c.encerrado_em, c.tipo, c.origem, c.atualizado_em,
        k.nome AS cli_nome, k.fantasia AS cli_fantasia, k.razao_social AS cli_razao, k.contato AS cli_contato, k.cnpj AS cli_cnpj, k.whatsapp AS cli_whatsapp, k.telefone AS cli_telefone
       FROM atend_conversas c LEFT JOIN clientes k ON k.id = c.cliente_id${escopo}
      ORDER BY c.atualizado_em DESC`
  ).bind(...(ehGestorAtend(u) ? [] : [u.nome.trim()])).all<Record<string, unknown>>().catch(() => ({ results: [] as Record<string, unknown>[] }));
  const results = (todas || []).filter((r) => casaBuscaTexto(q,
    [r.nome, r.contato_nome, r.razao_social, r.cidade, r.cli_nome, r.cli_fantasia, r.cli_razao, r.cli_contato],
    [r.telefone, r.cli_whatsapp, r.cli_telefone],
    [r.cnpj, r.cli_cnpj])).slice(0, 40);
  for (const r of results) {
    const m = await c.env.DB.prepare("SELECT texto FROM atend_mensagens WHERE conversa_id=? AND tipo NOT IN ('nota','sistema') ORDER BY criado_em DESC, rowid DESC LIMIT 1").bind(r.id).first<{ texto: string }>().catch(() => null);
    r.ultima_msg = m?.texto ?? null;
  }
  const resultados = (results || []).map((r) => ({
    id: String(r.id), telefone: String(r.telefone ?? ""), nome: (r.nome as string) ?? null, contato_nome: (r.contato_nome as string) ?? null,
    cnpj: (r.cnpj as string) ?? null, cidade: (r.cidade as string) ?? null, uf: (r.uf as string) ?? null,
    estado: (r.estado as string) ?? null, responsavel: (r.responsavel as string) ?? null, ultima_msg: (r.ultima_msg as string) ?? null,
    coluna: colunaAtendimento(r as { estado?: string | null; responsavel?: string | null; ultima_in_em?: string | null; ultima_out_em?: string | null; encerrado_em?: string | null; tipo?: string | null; origem?: string | null }),
  }));
  return c.json({ resultados });
});

// Conversa ligada a um cliente: o que estiver VAZIO na conversa vem do cadastro (não sobrescreve o que já foi preenchido).
// "0" é o nome fantasia vazio que vem do Syntech: conta como vazio.
async function preencherDoCadastro(env: Env, conv: Record<string, unknown>): Promise<void> {
  if (!conv.cliente_id) return;
  const vazio = (v: unknown) => { const t = String(v ?? "").trim(); return !t || t === "0"; };
  const campos = ["nome", "contato_nome", "razao_social", "cnpj", "cidade", "uf"];
  if (!campos.some((k) => vazio(conv[k]))) return;
  const cli = await env.DB.prepare("SELECT nome, fantasia, razao_social, contato, cnpj, cidade, uf FROM clientes WHERE id = ?")
    .bind(conv.cliente_id).first<Record<string, string | null>>().catch(() => null);
  if (!cli) return;
  const doCadastro: Record<string, unknown> = {
    nome: [cli.fantasia, cli.nome, cli.razao_social].find((v) => !vazio(v)), contato_nome: cli.contato,
    razao_social: cli.razao_social, cnpj: cli.cnpj, cidade: cli.cidade, uf: cli.uf,
  };
  const mudar = campos.filter((k) => vazio(conv[k]) && !vazio(doCadastro[k]));
  if (!mudar.length) return;
  for (const k of mudar) conv[k] = String(doCadastro[k]).trim();
  await env.DB.prepare(`UPDATE atend_conversas SET ${mudar.map((k) => k + " = ?").join(", ")} WHERE id = ?`)
    .bind(...mudar.map((k) => conv[k]), conv.id).run().catch(() => null);
}

// ── DETALHE (conversa + histórico) ─────────────────────────────────────────────────
atendimento.get("/:id", async (c) => {
  const g = await guardConversa(c, c.req.param("id"));
  if ("erro" in g) return g.erro;
  const conv = await c.env.DB.prepare("SELECT * FROM atend_conversas WHERE id = ?").bind(c.req.param("id")).first<ConvRow>();
  if (!conv) return c.json({ error: "conversa não encontrada" }, 404);
  await preencherDoCadastro(c.env, conv as unknown as Record<string, unknown>);
  // Só as ÚLTIMAS 250 mensagens: conversas antigas (ou floods) podem ter centenas
  // de mensagens e travar a tela ("página sem resposta") em PC mais fraco.
  const { results: msgsDesc } = await c.env.DB.prepare(
    "SELECT id, direcao, autor, tipo, texto, responder_texto, responder_id, arquivo_url, status, criado_em FROM atend_mensagens WHERE conversa_id = ? ORDER BY criado_em DESC, rowid DESC LIMIT 250"
  ).bind(conv.id).all();
  const mensagens = (msgsDesc as unknown[]).slice().reverse();
  const { results: interesses } = await c.env.DB.prepare(
    "SELECT termo FROM atend_interesses WHERE conversa_id = ? ORDER BY criado_em"
  ).bind(conv.id).all<{ termo: string }>();

  // Resumo de pedidos do cliente (quando a conversa está vinculada à base).
  let pedidos_resumo: { nome: string; qtd: number; total: number; ultima: string | null } | null = null;
  if (conv.cliente_id) {
    const cli = await c.env.DB.prepare("SELECT nome FROM clientes WHERE id = ?").bind(conv.cliente_id).first<{ nome: string }>();
    if (cli) {
      const r = await c.env.DB.prepare(
        `SELECT COUNT(DISTINCT p.id) AS qtd, COALESCE(SUM(i.qtd * i.valor_unit), 0) AS total, MAX(p.data_pedido) AS ultima
           FROM pedidos p LEFT JOIN pedido_itens i ON i.pedido_id = p.id
          WHERE p.cliente_nome = ? AND COALESCE(p.reposicao,0)=0`
      ).bind(cli.nome).first<{ qtd: number; total: number; ultima: string | null }>();
      pedidos_resumo = { nome: cli.nome, qtd: r?.qtd || 0, total: Number(r?.total) || 0, ultima: r?.ultima || null };
    }
  }
  // Cliente bloqueado? (por telefone) — pra avisar o atendente que nada será enviado.
  const core = digitos(conv.telefone).replace(/^55/, "").slice(-8);
  let bloqueado = 0;
  if (core.length >= 8) {
    const bq = await c.env.DB.prepare(`SELECT 1 FROM clientes WHERE COALESCE(bloqueado,0)=1 AND ${LIMPA_WPP} LIKE '%' || ? LIMIT 1`).bind(core).first().catch(() => null);
    bloqueado = bq ? 1 : 0;
  }
  const colManual = conv.coluna_manual && ATEND_COLUNAS.some((x) => x.id === conv.coluna_manual) ? conv.coluna_manual : null;
  // Lembrete (pulsa) e silenciado (não pulsa/sem som) — listas JSON de config.
  let lembrete = 0, silenciado = 0, agendado_ia: number | null = null, agendado_enviado = 0, status_cliente: string | null = null;
  try { const cfgL = await lerConfig(c.env); const l = JSON.parse(cfgL.atend_lembretes || "[]"); if (Array.isArray(l) && l.map(String).includes(String(conv.id))) lembrete = 1; const s = JSON.parse(cfgL.atend_silenciados || "[]"); if (Array.isArray(s) && s.map(String).includes(String(conv.id))) silenciado = 1; const ag = await c.env.DB.prepare("SELECT quando, enviado FROM atend_agendamentos WHERE conversa_id=? LIMIT 1").bind(conv.id).first<{ quando: number; enviado: number }>(); if (ag) { agendado_ia = Number(ag.quando); agendado_enviado = ag.enviado ? 1 : 0; } const sc = JSON.parse(cfgL.atend_status_cliente || "{}"); if (sc && typeof sc === "object") status_cliente = sc[String(conv.id)] || null; } catch { /* ok */ }
  return c.json({ ...conv, coluna: agendado_ia ? "contato-followup" : (colManual || colunaAtendimento(conv)), mensagens, interesses: interesses.map((i) => i.termo), pedidos_resumo, bloqueado, lembrete, silenciado, agendado_ia, agendado_enviado, status_cliente });
});

// ── Atendente humano assume ─────────────────────────────────────────────────────────
atendimento.post("/:id/assumir", async (c) => {
  const gP = await exigirFuncao(c, "crm.assumir"); if ("erro" in gP) return gP.erro;
  const gA = await guardConversa(c, c.req.param("id"));
  if ("erro" in gA) return gA.erro;
  const b = await c.req.json<{ responsavel?: string; pendente?: boolean }>().catch(() => ({}) as { responsavel?: string; pendente?: boolean });
  const resp = (b.responsavel || "").trim() || "Atendente";
  const id = c.req.param("id");
  await c.env.DB.prepare("UPDATE atend_conversas SET estado='atendimento-humano', responsavel=?, atualizado_em=datetime('now') WHERE id=?").bind(resp, id).run();
  // TRANSFERÊNCIA (pendente): o card aparece pro NOVO responsável em "Aguardando atendimento humano"
  // (pra ele pegar), não em "Em atendimento". Some da lista quando ele responde (assume de fato).
  try {
    const cfg = await lerConfig(c.env);
    let tr = (() => { try { const a = JSON.parse(cfg.atend_transferidos || "[]"); return Array.isArray(a) ? a.map(String) : []; } catch { return [] as string[]; } })().filter((x) => x !== id);
    if (b.pendente) tr.push(id);
    await salvarConfigJson(c.env, "atend_transferidos", tr.slice(-500));
  } catch { /* não bloqueia o assumir */ }
  // Registro INTERNO (só a equipe vê) de quem assumiu/recebeu. NÃO manda nada pro cliente.
  await addMsg(c.env, id, "out", "sistema", "sistema", `${b.pendente ? "Atendimento transferido para " + resp : resp + " assumiu o atendimento"}.`);
  // Transferência para OUTRA pessoa: avisa ela (notificação perto do relógio + toque do
  // sistema) nos aparelhos onde ela ativou as notificações.
  if (b.pendente && resp && resp !== "Atendente") {
    const cv = await c.env.DB.prepare("SELECT nome, contato_nome FROM atend_conversas WHERE id=?").bind(id).first<{ nome: string | null; contato_nome: string | null }>().catch(() => null);
    const quem = (cv?.nome || cv?.contato_nome || "Um cliente");
    await enviarPushPara(c.env, [resp], { titulo: "📥 Conversa transferida pra você", corpo: `${quem} está te esperando no atendimento.`, url: "/atendimento", tag: "transf-" + id }).catch(() => {});
  }
  return c.json({ ok: true });
});

// LIBERAR o responsável: a conversa fica SEM vendedor (as mensagens saem como
// "Big Tricot"), mas CONTINUA em atendimento humano (não volta pra IA). Serve pra
// quando a dona respondeu e não quer o próprio nome na conversa.
atendimento.post("/:id/liberar-responsavel", async (c) => {
  const gP = await exigirFuncao(c, "crm.assumir"); if ("erro" in gP) return gP.erro;
  const id = c.req.param("id");
  const gA = await guardConversa(c, id);
  if ("erro" in gA) return gA.erro;
  // Marca como responsável "Big Tricot" (a marca é a "dona") — assim mostra "Big Tricot"
  // E NÃO cai na fila de "precisa de atendente" (que dispararia aviso), diferente de deixar
  // sem dono (NULL).
  await c.env.DB.prepare("UPDATE atend_conversas SET responsavel='Big Tricot', atualizado_em=datetime('now') WHERE id=?").bind(id).run();
  try {
    const cfg = await lerConfig(c.env);
    const tr = (() => { try { const a = JSON.parse(cfg.atend_transferidos || "[]"); return Array.isArray(a) ? a.map(String) : []; } catch { return [] as string[]; } })().filter((x) => x !== id);
    await salvarConfigJson(c.env, "atend_transferidos", tr.slice(-500));
  } catch { /* ok */ }
  return c.json({ ok: true });
});

// ── Enviar a conversa para um SETOR inteiro (ex.: Fiscal) ──────────────────────
// Fica SEM dono (cai na fila "Aguardando atendimento humano"), marcada com o setor,
// e avisa (notificação + toque) os MEMBROS daquele setor. Qualquer um do setor pega.
atendimento.post("/:id/setor", async (c) => {
  const gP = await exigirFuncao(c, "crm.transferir"); if ("erro" in gP) return gP.erro;
  const id = c.req.param("id");
  const gA = await guardConversa(c, id);
  if ("erro" in gA) return gA.erro;
  const b = await c.req.json<{ setor?: string }>().catch(() => ({}) as { setor?: string });
  const chave = String(b.setor ?? "").trim();
  if (!chave) return c.json({ error: "setor é obrigatório" }, 400);
  const setor = await c.env.DB.prepare("SELECT id, nome, membros FROM atend_setores WHERE id=? OR nome=?").bind(chave, chave).first<{ id: string; nome: string; membros: string | null }>().catch(() => null);
  if (!setor) return c.json({ error: "setor não encontrado" }, 404);
  await c.env.DB.prepare("UPDATE atend_conversas SET estado='atendimento-humano', responsavel=NULL, setor=?, atualizado_em=datetime('now') WHERE id=?").bind(setor.nome, id).run();
  // Marca como "transferido" pra aparecer na fila "Aguardando atendimento humano".
  try {
    const cfg = await lerConfig(c.env);
    const tr = (() => { try { const a = JSON.parse(cfg.atend_transferidos || "[]"); return Array.isArray(a) ? a.map(String) : []; } catch { return [] as string[]; } })().filter((x) => x !== id);
    tr.push(id);
    await salvarConfigJson(c.env, "atend_transferidos", tr.slice(-500));
  } catch { /* não bloqueia */ }
  await addMsg(c.env, id, "out", "sistema", "sistema", `Conversa enviada para o setor *${setor.nome}*.`);
  // Avisa os membros do setor (nos aparelhos onde ativaram as notificações).
  // Os membros são guardados pelo LOGIN; as inscrições de push são pelo NOME —
  // então mando pros dois (login + nome), pra casar de qualquer jeito.
  const logins = (setor.membros || "").split(",").map((m) => m.trim()).filter(Boolean);
  if (logins.length) {
    let nomes: string[] = [];
    try {
      const ph = logins.map(() => "?").join(",");
      const { results } = await c.env.DB.prepare(`SELECT nome FROM usuarios WHERE usuario IN (${ph})`).bind(...logins).all<{ nome: string }>();
      nomes = results.map((r) => r.nome).filter(Boolean);
    } catch { /* usa só os logins */ }
    const alvos = [...new Set([...logins, ...nomes])];
    const cv = await c.env.DB.prepare("SELECT nome, contato_nome FROM atend_conversas WHERE id=?").bind(id).first<{ nome: string | null; contato_nome: string | null }>().catch(() => null);
    const quem = cv?.nome || cv?.contato_nome || "Um cliente";
    await enviarPushPara(c.env, alvos, { titulo: `📥 Nova conversa — ${setor.nome}`, corpo: `${quem} foi enviada para o setor ${setor.nome}.`, url: "/atendimento", tag: "setor-" + id }).catch(() => {});
  }
  return c.json({ ok: true, setor: setor.nome });
});

// ── Devolver a conversa pra IA (a Big volta a responder automaticamente) ──────────────
// Inverso do "assumir": tira o responsável humano, volta o estado pra 'ia-triagem' e solta
// a coluna manual — assim a Big responde a PRÓXIMA mensagem do cliente por conta própria.
// (Precisa da IA de atendimento LIGADA em Configurações; senão ninguém responde.)
atendimento.post("/:id/ia-assumir", async (c) => {
  const id = c.req.param("id");
  const gA = await guardConversa(c, id);
  if ("erro" in gA) return gA.erro;
  const conv = await c.env.DB.prepare("SELECT id, telefone FROM atend_conversas WHERE id=?").bind(id).first<{ id: string; telefone: string }>();
  if (!conv) return c.json({ error: "conversa não encontrada" }, 404);
  const cfg = await lerConfig(c.env);
  await c.env.DB.prepare("UPDATE atend_conversas SET estado='ia-triagem', responsavel=NULL, coluna_manual=NULL, encerrado_em=NULL, atualizado_em=datetime('now') WHERE id=?").bind(id).run();
  await addMsg(c.env, id, "out", "sistema", "sistema", "🤖 A Big (IA) voltou a assumir este atendimento.");
  const iaLigada = cfg.atendimento_ia === "1";
  // Se a última mensagem for uma PERGUNTA do cliente ainda sem resposta, a Big já responde
  // agora (assume E responde) — reprocessa essa mensagem pela mesma pipeline, sem duplicá-la.
  let respondeu = false;
  if (iaLigada) {
    const ultima = await c.env.DB.prepare(
      "SELECT direcao, texto FROM atend_mensagens WHERE conversa_id=? AND tipo NOT IN ('sistema','nota') ORDER BY criado_em DESC, rowid DESC LIMIT 1"
    ).bind(id).first<{ direcao: string; texto: string | null }>();
    if (ultima && ultima.direcao === "in" && (ultima.texto || "").trim()) {
      try {
        const r = await receberMensagem(c.env, conv.telefone, ultima.texto, "whatsapp", "", new URL(c.req.url).origin, "", "", false, true);
        respondeu = !!(r && "respostas" in r && Array.isArray(r.respostas) && r.respostas.length);
      } catch { /* se falhar, a IA ainda responde na próxima mensagem do cliente */ }
    }
  }
  return c.json({ ok: true, ia_ligada: iaLigada, respondeu });
});

// ── Sugestão de resposta por IA (o vendedor edita antes de enviar) ────────────────
atendimento.post("/:id/sugerir", async (c) => {
  const id = c.req.param("id");
  const gA = await guardConversa(c, id);
  if ("erro" in gA) return gA.erro;
  const conv = await c.env.DB.prepare("SELECT nome FROM atend_conversas WHERE id=?").bind(id).first<{ nome: string | null }>();
  if (!conv) return c.json({ error: "conversa não encontrada" }, 404);
  const { results } = await c.env.DB.prepare(
    "SELECT direcao, texto FROM atend_mensagens WHERE conversa_id=? AND tipo NOT IN ('sistema','nota') ORDER BY criado_em DESC, rowid DESC LIMIT 12"
  ).bind(id).all<{ direcao: string; texto: string | null }>();
  const hist = results.reverse().map((m) => `${m.direcao === "in" ? "Cliente" : "Atendente"}: ${m.texto || ""}`).join("\n");
  if (!c.env.AI?.run) return c.json({ error: "IA indisponível no momento" }, 503);
  const sys = "Você é vendedor(a) da Big Tricot, atacado de tricô para o lar (mantas, capas, almofadas), atendendo LOJISTAS pelo WhatsApp. Sugira a PRÓXIMA resposta do atendente: curta (até 2 frases), calorosa e natural em português do Brasil, no máximo 1 emoji. NUNCA invente preços, prazos ou promoções. Responda apenas com a mensagem sugerida, sem aspas.";
  const usr = `Conversa até agora:\n${hist || "(sem histórico)"}\n\nEscreva a próxima resposta do atendente${conv.nome ? ` para ${conv.nome}` : ""}.`;
  const messages = [{ role: "system", content: sys }, { role: "user", content: usr }];
  // Mesma cascata de modelos do robô: se o primeiro estiver fora do ar, tenta o próximo.
  for (const modelo of IA_MODELOS) {
    try {
      const r = (await c.env.AI.run(modelo, { messages, max_tokens: 160, temperature: 0.6 })) as { response?: string };
      const sug = (r?.response || "").trim().replace(/^["']+|["']+$/g, "");
      if (sug) return c.json({ sugestao: sug });
    } catch { /* tenta o próximo modelo */ }
  }
  return c.json({ error: "não consegui sugerir agora" }, 503);
});

// ── Preencher/corrigir os "Dados coletados" à mão (quando a IA não pegou) ──────────
atendimento.post("/:id/dados", async (c) => {
  const id = c.req.param("id");
  const gA = await guardConversa(c, id);
  if ("erro" in gA) return gA.erro;
  const b = await c.req.json<{ contato_nome?: string; nome?: string; razao_social?: string; setor?: string; cnpj?: string; cidade?: string; uf?: string; lojista?: unknown; representante?: string }>().catch(() => ({} as { contato_nome?: string; nome?: string; razao_social?: string; setor?: string; cnpj?: string; cidade?: string; uf?: string; lojista?: unknown; representante?: string }));
  const campos: string[] = [];
  const vals: (string | number | null)[] = [];
  const setTxt = (col: string, v: unknown) => { if (v !== undefined) { campos.push(`${col}=?`); const s = String(v ?? "").trim(); vals.push(s || null); } };
  setTxt("contato_nome", b.contato_nome);
  setTxt("nome", b.nome);
  setTxt("razao_social", b.razao_social);
  setTxt("cnpj", b.cnpj);
  setTxt("cidade", b.cidade);
  setTxt("representante", b.representante);   // trocar o representante da conversa (à mão)
  if (b.uf !== undefined) { campos.push("uf=?"); vals.push(b.uf ? String(b.uf).trim().toUpperCase().slice(0, 2) : null); }
  if (b.setor !== undefined) { campos.push("setor=?"); vals.push(setorDe(b.setor) || null); }
  if (b.lojista !== undefined) {
    const lv = b.lojista === "" || b.lojista == null ? null : (b.lojista === "1" || b.lojista === 1 || b.lojista === true ? 1 : 0);
    campos.push("lojista=?"); vals.push(lv);
    // "Cliente final" é decidido por TRÊS coisas juntas: tipo='consumidor', lojista=0 OU o estado de
    // parceiro. Marcar só lojista=1 não bastava — o tipo/estado antigos seguravam o card lá. Então:
    if (lv === 1) {
      // Marcou como LOJISTA → corrige o perfil e TIRA dos estados de consumidor/parceiro, devolvendo
      // o card pro atendimento normal (sai de "Cliente final").
      campos.push("tipo=?"); vals.push("lojista");
      campos.push("estado=CASE WHEN estado IN ('indicado-parceiro','aguardando-cidade-parceiro') THEN 'atendimento-humano' ELSE estado END");
    } else if (lv === 0) {
      campos.push("tipo=?"); vals.push("consumidor");   // marcou como consumidor final
    }
  }
  if (!campos.length) return c.json({ ok: true });
  vals.push(id);
  await c.env.DB.prepare(`UPDATE atend_conversas SET ${campos.join(", ")}, atualizado_em=datetime('now') WHERE id=?`).bind(...vals).run();
  return c.json({ ok: true });
});

// ── Nota interna (chat da equipe DENTRO da conversa) — NÃO vai pro cliente ─────────
// ── Excluir mensagem: "para mim" (só some do CRM) ou "para todos" (apaga no WhatsApp) ──
atendimento.post("/:id/mensagem/:msgId/excluir", async (c) => {
  const gP = await exigirFuncao(c, "crm.excluir_msg"); if ("erro" in gP) return gP.erro;
  const id = c.req.param("id"), msgId = c.req.param("msgId");
  const gA = await guardConversa(c, id);
  if ("erro" in gA) return gA.erro;
  const b = await c.req.json<{ paraTodos?: boolean }>().catch(() => ({}) as { paraTodos?: boolean });
  const conv = await c.env.DB.prepare("SELECT telefone FROM atend_conversas WHERE id=?").bind(id).first<{ telefone: string }>();
  if (!conv) return c.json({ error: "conversa não encontrada" }, 404);
  const m = await c.env.DB.prepare("SELECT id, direcao, zap_id FROM atend_mensagens WHERE id=? AND conversa_id=?").bind(msgId, id).first<{ id: string; direcao: string; zap_id: string | null }>();
  if (!m) return c.json({ error: "mensagem não encontrada" }, 404);
  if (!b.paraTodos) {
    // Excluir só do CRM: remove a linha (o cliente continua com a mensagem no WhatsApp dele).
    await c.env.DB.prepare("DELETE FROM atend_mensagens WHERE id=?").bind(msgId).run();
    return c.json({ ok: true, paraTodos: false, revogada: false });
  }
  // Para todos: só dá pra apagar no WhatsApp uma mensagem que NÓS enviamos (e que tem id da Z-API).
  if (m.direcao !== "out") return c.json({ error: "só dá pra apagar 'para todos' as mensagens que a gente enviou" }, 400);
  const r = await apagarWhatsapp(c.env, conv.telefone, m.zap_id || "");
  // Marca como apagada no CRM (mantém o registro pra equipe ver que foi revogada).
  await c.env.DB.prepare("UPDATE atend_mensagens SET tipo='sistema', texto='🚫 Mensagem apagada', arquivo_url=NULL WHERE id=?").bind(msgId).run();
  return c.json({ ok: true, paraTodos: true, revogada: r.ok, motivo: r.ok ? "" : (r.motivo || "") });
});

// Editar (corrigir) uma mensagem de texto que a gente enviou — quando saiu com erro de digitação.
// Corrige no WhatsApp do cliente (via Z-API, até ~15 min) E no histórico do CRM.
atendimento.post("/:id/mensagem/:msgId/editar", async (c) => {
  const id = c.req.param("id"), msgId = c.req.param("msgId");
  const gA = await guardConversa(c, id);
  if ("erro" in gA) return gA.erro;
  const b = await c.req.json<{ texto?: string }>().catch(() => ({}) as { texto?: string });
  const novo = String(b.texto || "").trim();
  if (!novo) return c.json({ error: "escreva o novo texto da mensagem" }, 400);
  const conv = await c.env.DB.prepare("SELECT telefone FROM atend_conversas WHERE id=?").bind(id).first<{ telefone: string }>();
  if (!conv) return c.json({ error: "conversa não encontrada" }, 404);
  const m = await c.env.DB.prepare("SELECT id, direcao, tipo, zap_id, arquivo_url FROM atend_mensagens WHERE id=? AND conversa_id=?").bind(msgId, id).first<{ id: string; direcao: string; tipo: string; zap_id: string | null; arquivo_url: string | null }>();
  if (!m) return c.json({ error: "mensagem não encontrada" }, 404);
  if (m.direcao !== "out") return c.json({ error: "só dá pra editar mensagens que a gente enviou" }, 400);
  if (m.arquivo_url) return c.json({ error: "só dá pra editar mensagens de texto (não anexo/áudio)" }, 400);
  // Corrige no WhatsApp da cliente (se a mensagem tiver id da Z-API e ainda estiver no prazo).
  let editadoZap = false, motivo = "";
  if (m.zap_id) { const r = await editarWhatsapp(c.env, conv.telefone, m.zap_id, novo); editadoZap = r.ok; motivo = r.motivo || ""; }
  // Sempre corrige no CRM (o histórico fica certo pra equipe), mesmo se o WhatsApp recusar por tempo.
  await c.env.DB.prepare("UPDATE atend_mensagens SET texto=? WHERE id=?").bind(novo, msgId).run();
  return c.json({ ok: true, editadoZap, motivo });
});

// Reenviar uma mensagem de TEXTO que NÓS enviamos (ex.: falhou porque o WhatsApp estava fora):
// manda de novo pro cliente e atualiza o status (vira ✓ se enviar; segue "falha" se não).
atendimento.post("/:id/mensagem/:msgId/reenviar", async (c) => {
  const id = c.req.param("id"), msgId = c.req.param("msgId");
  const gA = await guardConversa(c, id);
  if ("erro" in gA) return gA.erro;
  const conv = await c.env.DB.prepare("SELECT telefone FROM atend_conversas WHERE id=?").bind(id).first<{ telefone: string }>();
  if (!conv) return c.json({ error: "conversa não encontrada" }, 404);
  const m = await c.env.DB.prepare("SELECT id, direcao, texto, arquivo_url FROM atend_mensagens WHERE id=? AND conversa_id=?").bind(msgId, id).first<{ id: string; direcao: string; texto: string | null; arquivo_url: string | null }>();
  if (!m) return c.json({ error: "mensagem não encontrada" }, 404);
  if (m.direcao !== "out") return c.json({ error: "só dá pra reenviar mensagens que a gente enviou" }, 400);
  if (m.arquivo_url) return c.json({ error: "por ora só reenvio de texto (pra anexo, use encaminhar)" }, 400);
  const texto = String(m.texto || "").trim();
  if (!texto) return c.json({ error: "mensagem sem texto" }, 400);
  const r = await enviarWhatsapp(c.env, conv.telefone, { tipo: "texto", texto });
  if (r.enviado) await c.env.DB.prepare("UPDATE atend_mensagens SET status='sent', zap_id=?, zap_id2=? WHERE id=?").bind(r.messageId ?? null, r.zaapId ?? null, msgId).run();
  else await c.env.DB.prepare("UPDATE atend_mensagens SET status='falha' WHERE id=?").bind(msgId).run();
  return c.json({ ok: true, enviado: r.enviado, motivo: r.enviado ? undefined : ((r as { motivo?: string }).motivo || "falha") });
});

// Encaminhar (forward) uma mensagem pra outro contato: manda o MESMO conteúdo (texto ou mídia)
// pro número/conversa escolhido e registra o envio na conversa de destino.
atendimento.post("/:id/mensagem/:msgId/encaminhar", async (c) => {
  const id = c.req.param("id"), msgId = c.req.param("msgId");
  const gA = await guardConversa(c, id);
  if ("erro" in gA) return gA.erro;
  const b = await c.req.json<{ telefone?: string; conversaId?: string }>().catch(() => ({} as { telefone?: string; conversaId?: string }));
  const m = await c.env.DB.prepare("SELECT tipo, texto, arquivo_url FROM atend_mensagens WHERE id=? AND conversa_id=?")
    .bind(msgId, id).first<{ tipo: string; texto: string | null; arquivo_url: string | null }>();
  if (!m) return c.json({ error: "mensagem não encontrada" }, 404);
  // Destino: número digitado OU uma conversa existente escolhida.
  let tel = digitos(b.telefone);
  if (tel.length < 10 && b.conversaId) {
    const dc = await c.env.DB.prepare("SELECT telefone FROM atend_conversas WHERE id=?").bind(b.conversaId).first<{ telefone: string }>();
    tel = digitos(dc?.telefone || "");
  }
  if (tel.length < 10) return c.json({ error: "Escolha um contato ou informe um número válido (com DDD)." }, 400);
  const texto = String(m.texto || "").trim();
  let r: { enviado: boolean; messageId?: string | null };
  if (m.arquivo_url) {
    const url = m.arquivo_url;
    const ext = (url.match(/\.([a-z0-9]{2,5})($|[?#])/i)?.[1] || "bin").toLowerCase();
    const ehImagem = /^(jpg|jpeg|png|gif|webp)$/.test(ext);
    const ehAudio = /^(ogg|opus|mp3|m4a|wav|aac|amr|webm)$/.test(ext);
    const nomeArq = texto.replace(/^[\s\S]*📎/, "").trim() || `arquivo.${ext}`;
    r = await enviarMidiaZapi(c.env, tel, { url, ehImagem, ehAudio, ext, fileName: nomeArq, caption: ehImagem ? texto : "" });
  } else {
    if (!texto) return c.json({ error: "mensagem sem conteúdo pra encaminhar" }, 400);
    r = await enviarWhatsapp(c.env, tel, { tipo: "texto", texto });
  }
  if (!r.enviado) return c.json({ error: "Não consegui enviar (confira a conexão do WhatsApp)." }, 502);
  // Passa o arquivo_url p/ a conversa de destino registrar como ANEXO de verdade (abre/baixa),
  // não como um cartão de texto com o nome do arquivo.
  await registrarEnvioNaConversa(c.env, tel, m.arquivo_url ? (texto || "📎 arquivo encaminhado") : texto, r.messageId ?? null, "Encaminhado", m.arquivo_url || "");
  return c.json({ ok: true });
});

atendimento.post("/:id/nota", async (c) => {
  const gP = await exigirFuncao(c, "crm.nota"); if ("erro" in gP) return gP.erro;
  const gA = await guardConversa(c, c.req.param("id"));
  if ("erro" in gA) return gA.erro;
  const b = await c.req.json<{ texto?: string; autor?: string }>().catch(() => ({}) as Record<string, string>);
  const texto = (b.texto || "").trim();
  if (!texto) return c.json({ error: "texto é obrigatório" }, 400);
  const id = c.req.param("id");
  const conv = await c.env.DB.prepare("SELECT id FROM atend_conversas WHERE id=?").bind(id).first<{ id: string }>();
  if (!conv) return c.json({ error: "conversa não encontrada" }, 404);
  // tipo "nota": aparece na conversa só pra equipe; NÃO chama enviarWhatsapp.
  await addMsg(c.env, id, "out", (b.autor || "Equipe").trim(), "nota", texto);
  await c.env.DB.prepare("UPDATE atend_conversas SET atualizado_em=datetime('now') WHERE id=?").bind(id).run();
  return c.json({ ok: true });
});

// ── Opt-out: não enviar mensagens automáticas para este cliente ───────────────────
atendimento.post("/:id/nao-perturbe", async (c) => {
  const gA = await guardConversa(c, c.req.param("id"));
  if ("erro" in gA) return gA.erro;
  const b = await c.req.json<{ nao_perturbe?: boolean }>().catch(() => ({}) as Record<string, boolean>);
  await c.env.DB.prepare("UPDATE atend_conversas SET nao_perturbe=?, atualizado_em=datetime('now') WHERE id=?")
    .bind(b.nao_perturbe ? 1 : 0, c.req.param("id")).run();
  return c.json({ ok: true, nao_perturbe: !!b.nao_perturbe });
});

// ── Autorizar encaminhamento ao representante (aprovação da equipe) ────────────────
// Nada vai pro cliente/representante automaticamente — só depois de alguém autorizar.
atendimento.post("/:id/autorizar", async (c) => {
  const gA = await guardConversa(c, c.req.param("id"));
  if ("erro" in gA) return gA.erro;
  const b = await c.req.json<{ representante?: string }>().catch(() => ({}) as Record<string, string>);
  const id = c.req.param("id");
  const conv = await c.env.DB.prepare("SELECT telefone, representante FROM atend_conversas WHERE id=?").bind(id).first<{ telefone: string; representante: string | null }>();
  if (!conv) return c.json({ error: "conversa não encontrada" }, 404);
  const rep = (b.representante || conv.representante || "").trim();
  if (!rep) return c.json({ error: "informe o representante" }, 400);
  await c.env.DB.prepare(
    "UPDATE atend_conversas SET representante=?, responsavel=?, autorizado=1, estado='atendimento-humano', atualizado_em=datetime('now') WHERE id=?"
  ).bind(rep, rep, id).run();
  await addMsg(c.env, id, "out", "sistema", "sistema", `Encaminhamento para ${rep} autorizado.`);
  const aviso = `👤 *${rep}* vai cuidar do seu atendimento a partir de agora. 😊`;
  await addMsg(c.env, id, "out", rep, "texto", aviso);
  await enviarWhatsapp(c.env, conv.telefone, { tipo: "texto", texto: aviso });
  await c.env.DB.prepare("UPDATE atend_conversas SET ultima_out_em=datetime('now') WHERE id=?").bind(id).run();
  return c.json({ ok: true, representante: rep });
});

// ── Atendente envia mensagem manual ──────────────────────────────────────────────────
atendimento.post("/:id/enviar", async (c) => {
  const b = await c.req.json<{ texto?: string; autor?: string; responder_a?: string }>().catch(() => ({}) as Record<string, string>);
  const texto = (b.texto || "").trim();
  if (!texto) return c.json({ error: "texto é obrigatório" }, 400);
  const id = c.req.param("id");
  const g = await guardConversa(c, id);
  if ("erro" in g) return g.erro;
  const conv = await c.env.DB.prepare("SELECT telefone, estado, origem FROM atend_conversas WHERE id=?").bind(id).first<{ telefone: string; estado: string | null; origem: string | null }>();
  if (!conv) return c.json({ error: "conversa não encontrada" }, 404);
  // CURA card marcado como GRUPO por engano: se o card está como 'grupo' mas o telefone é um número
  // normal (não é id de grupo, que é bem mais longo), ele foi corrompido quando o cliente RESPONDEU/
  // marcou uma mensagem (a Z-API mandava participantPhone). Ao responder, devolve pro fluxo humano —
  // assim o card volta a aparecer na fila normal em vez de sumir para "👥 Grupos".
  if ((String(conv.estado) === "grupo" || String(conv.origem) === "grupo") && digitos(conv.telefone).length <= 14) {
    await c.env.DB.prepare("UPDATE atend_conversas SET estado='atendimento-humano', origem='whatsapp', coluna_manual=NULL WHERE id=?").bind(id).run();
    conv.estado = "atendimento-humano"; conv.origem = "whatsapp";
  }
  // Anti-duplicado (defesa no SERVIDOR): se a MESMA mensagem já saiu nesta conversa nos últimos ~6s,
  // não manda de novo. Assim, Enter apertado 2-3× / clique duplo / reenvio não chega repetido ao cliente.
  const jaSaiu = await c.env.DB.prepare(
    "SELECT 1 FROM atend_mensagens WHERE conversa_id=? AND direcao='out' AND texto=? AND criado_em >= datetime('now','-6 seconds') LIMIT 1"
  ).bind(id, texto).first().catch(() => null);
  if (jaSaiu) return c.json({ ok: true, duplicado: true });
  // Responder uma mensagem marcada: busca a original (dela vem o trecho citado e o id da Z-API).
  let quote: { zapId?: string | null; texto?: string | null } = {};
  if (b.responder_a) {
    const alvo = await c.env.DB.prepare("SELECT texto, zap_id FROM atend_mensagens WHERE id=? AND conversa_id=?").bind(b.responder_a, id).first<{ texto: string | null; zap_id: string | null }>();
    if (alvo) quote = { zapId: alvo.zap_id, texto: (alvo.texto || "").slice(0, 180) };
  }
  const autor = (b.autor || "Atendente").trim();
  const msgId = await addMsg(c.env, id, "out", autor, "texto", texto, { responderTexto: quote.texto || null, responderId: (b.responder_a as string) || null });
  await c.env.DB.prepare("UPDATE atend_conversas SET ultima_out_em=datetime('now'), atualizado_em=datetime('now') WHERE id=?").bind(id).run();
  // Responder pelo /enviar é SEMPRE ação de HUMANO → quem respondeu ASSUME o atendimento: a conversa
  // vira "atendimento-humano" e a IA PARA de responder (corrige "do nada a IA assumiu": antes, se o
  // card ainda estava em triagem, a resposta do humano não marcava como humano e a IA voltava a falar).
  // Grupo e Reclamação mantêm o estado; os demais viram atendimento-humano. Responsável ganha o nome.
  const GENERICOS = ["atendente", "sistema", "bot", "ia", "big", "robô", "robo"];
  const nomeReal = autor && !GENERICOS.includes(autor.toLowerCase()) ? autor : "";
  // Responder um card FINALIZADO = você REABRIU o contato você mesmo → tira de "Finalizados".
  // Sem isto, o card ficava pegajoso em Finalizado (só o cliente reabria) mesmo você mandando
  // mensagem, que ia e era lida (2 risquinhos azuis) porém o card não saía de lá. Limpa o
  // encerrado_em e, se o card tinha sido arrastado à mão pra "finalizado", também esse manual.
  await c.env.DB.prepare(
    `UPDATE atend_conversas SET
        estado = CASE WHEN estado IN ('grupo','reclamacao') THEN estado ELSE 'atendimento-humano' END,
        responsavel = CASE WHEN (responsavel IS NULL OR responsavel='') AND ? <> '' THEN ? ELSE responsavel END,
        encerrado_em = NULL,
        coluna_manual = CASE WHEN coluna_manual='finalizado' THEN NULL ELSE coluna_manual END,
        atualizado_em = datetime('now')
      WHERE id = ?`
  ).bind(nomeReal, nomeReal, id).run();
  // Você mandou mensagem À MÃO → VOCÊ assumiu: cancela qualquer "Chamar IA" agendado desta conversa.
  // Sem isto: (1) o card ficava PRESO na coluna "Contato / Follow-up" (a agenda ganha da coluna) mesmo
  // depois de você já estar conversando — parecia que o card "sumia"; e (2) o robô ainda dispararia a
  // mensagem agendada mais tarde, em cima da sua conversa. Agora o card vai pra "Em atendimento".
  try { await c.env.DB.prepare("DELETE FROM atend_agendamentos WHERE conversa_id=?").bind(id).run(); } catch { /* ok */ }
  // Respondeu → se estava TRANSFERIDO (aguardando o novo responsável pegar), agora ele pegou:
  // tira da lista pra o card sair de "Aguardando humano" e ir pra "Em atendimento".
  try {
    const cfgT = await lerConfig(c.env);
    const tr = (() => { try { const a = JSON.parse(cfgT.atend_transferidos || "[]"); return Array.isArray(a) ? a.map(String) : []; } catch { return [] as string[]; } })();
    if (tr.includes(id)) await salvarConfigJson(c.env, "atend_transferidos", tr.filter((x) => x !== id));
  } catch { /* ok */ }
  // O CLIENTE vê o NOME de quem está atendendo na frente da mensagem — assim a conversa fica
  // identificada e passa pelo sistema (não pelo WhatsApp pessoal do vendedor). No CRM a mensagem
  // fica limpa (o nome já aparece do lado); o prefixo vai só pro WhatsApp do cliente.
  const primeiro = autor.split(/\s+/)[0] || autor;
  const textoWpp = autor && autor.toLowerCase() !== "atendente" ? `*${primeiro}:*\n${texto}` : texto;
  const r = await enviarWhatsapp(c.env, conv.telefone, { tipo: "texto", texto: textoWpp }, quote);
  // Guarda o id da Z-API pra casar com os callbacks de status (✓ enviado / ✓✓ lido).
  if (r.enviado && r.messageId) await c.env.DB.prepare("UPDATE atend_mensagens SET zap_id=?, zap_id2=?, status='sent' WHERE id=?").bind(r.messageId, r.zaapId ?? null, msgId).run();
  // Falhou no WhatsApp (cliente bloqueou, sem credencial, etc.) → marca a mensagem como "falha"
  // pra aparecer "⚠️ não entregue" no CRM (antes mostrava ✓ como se tivesse ido).
  else if (!r.enviado) await c.env.DB.prepare("UPDATE atend_mensagens SET status='falha' WHERE id=?").bind(msgId).run();
  return c.json({ ok: true, enviado: r.enviado, motivo: r.enviado ? undefined : ((r as { motivo?: string }).motivo || "falha") });
});

// ── FOLLOW-UP 24h (chamado pelo cron) ────────────────────────────────────────────────
// Conversas com catálogo enviado há +24h sem resposta do cliente → mensagem de
// retomada e move para a coluna Follow-up 24h.
// ── Sincroniza o status do pedido com a conversa (chamado pelo cron) ──────────────
// Detecta o marco do pedido mais recente do cliente (realizado → faturado → enviado)
// e, quando avança, move a conversa e avisa o cliente. Não repete marco já avisado e
// NÃO dispara em massa por pedidos antigos (baseline silencioso no 1º vínculo).
const MARCO_ORDEM: Record<string, number> = { realizado: 1, faturado: 2, enviado: 3, "pos-venda": 4, recompra: 5 };

// Horário comercial (Brasil UTC-3): sem madrugada, sem domingo (salvo config).
// Fora do horário de ATENDIMENTO (padrão 7h–17h, Brasil; domingo fechado). Configurável em
// atend_hora_ini / atend_hora_fim / atend_domingo.
// RECESSO DE FIM DE ANO 2026/2027: de 21/12 a 03/01 (volta 04/01), quem escreve no WhatsApp recebe o aviso
// (no máximo 1 vez por dia por conversa; não manda para grupo, equipe nem robô de outra loja). Some sozinho depois de 03/01.
const RECESSO_INI = "2026-12-21", RECESSO_FIM = "2027-01-03";
const RECESSO_TXT = "🎄 *Recesso de fim de ano*\n\nOlá! A Big Tricot está em recesso coletivo de *21/12 a 03/01*, e voltamos às atividades no dia *04/01*.\n\nSua mensagem foi recebida e, assim que retornarmos, nossa equipe responde por aqui. Boas festas e um ótimo 2027! 💛";
async function avisoRecesso(env: Env, convId: string, tel: string): Promise<void> {
  try {
    const d = await env.DB.prepare("SELECT strftime('%Y-%m-%d','now','-3 hours') AS d").first<{ d: string }>();
    if (!d || d.d < RECESSO_INI || d.d > RECESSO_FIM) return;
    const ja = await env.DB.prepare("SELECT 1 AS x FROM atend_mensagens WHERE conversa_id=? AND direcao='out' AND texto LIKE '%Recesso de fim de ano%' AND date(criado_em,'-3 hours')=? LIMIT 1").bind(convId, d.d).first();
    if (ja) return;
    await enviarBot(env, convId, tel, { tipo: "texto", texto: RECESSO_TXT });
  } catch { /* o aviso nunca atrapalha o atendimento */ }
}
async function foraDoHorarioAtend(env: Env, cfg: Record<string, string>): Promise<boolean> {
  const t = await env.DB.prepare("SELECT strftime('%w','now','-3 hours') AS dow, CAST(strftime('%H','now','-3 hours') AS INTEGER) AS h").first<{ dow: string; h: number }>();
  const dow = Number(t?.dow ?? "1"), hora = Number(t?.h ?? 12);
  const hIni = parseInt(cfg.atend_hora_ini || "7", 10);
  const hFim = parseInt(cfg.atend_hora_fim || "17", 10);
  if (dow === 0 && (cfg.atend_domingo ?? "0") !== "1") return true; // domingo fechado
  return !(hora >= hIni && hora < hFim);
}
function avisoHorarioTxt(cfg: Record<string, string>): string {
  const ini = parseInt(cfg.atend_hora_ini || "7", 10);
  const fim = parseInt(cfg.atend_hora_fim || "17", 10);
  return `\n\n⏰ *Nosso horário de atendimento é das ${ini}h às ${fim}h.* Assim que a gente abrir, um vendedor já te responde por aqui, tá? 💛`;
}
async function horarioComercialOk(env: Env, cfg: Record<string, string>): Promise<boolean> {
  const t = await env.DB.prepare(
    "SELECT strftime('%w','now','-3 hours') AS dow, CAST(strftime('%H','now','-3 hours') AS INTEGER) AS h"
  ).first<{ dow: string; h: number }>();
  const dow = Number(t?.dow ?? "1"), hora = Number(t?.h ?? 12);
  const hIni = parseInt(cfg.followup_hora_ini || "8", 10);
  const hFim = parseInt(cfg.followup_hora_fim || "18", 10);
  if (dow === 0 && (cfg.followup_domingo ?? "0") !== "1") return false;
  return hora >= hIni && hora < hFim;
}

// ── AGENDAMENTOS "Chamar IA" (chamado pelo cron de 5 min) ─────────────────────────────
// Dispara as saudações agendadas cujo horário já chegou. A saudação sai conforme o período
// escolhido pelo atendente (Brasil, UTC-3): manhã → Bom dia, tarde → Boa tarde, noite → Boa noite.
export async function processarAgendamentos(env: Env): Promise<number> {
  const cfg = await lerConfig(env);
  await migrarAgendamentosLegado(env, cfg);   // move os que ficaram no formato antigo (uma vez)
  // Limpa agendamentos JÁ ENVIADOS bem antigos (>30 dias) pra a tabela não crescer sem fim.
  try { await env.DB.prepare("DELETE FROM atend_agendamentos WHERE enviado=1 AND quando < ?").bind(Date.now() - 30 * 864e5).run(); } catch { /* ok */ }
  const arr = await lerAgendamentos(env);
  if (!arr.length) return 0;
  const agora = Date.now();
  // Vence só o que ainda NÃO foi enviado (o já-enviado fica na tabela pra o card seguir no follow-up).
  const venceu = (a: Agendamento) => a && a.telefone && !a.enviado && Number(a.quando) <= agora;
  const vencidos = arr.filter(venceu);
  if (!vencidos.length) return 0;
  // Marca como ENVIADO antes de disparar (evita reenvio se travar/reprocessar) e MANTÉM na tabela:
  // assim, se o cliente não responder, o card continua na coluna de follow-up. Ele só sai quando
  // o cliente escreve (receberMensagem apaga o agendamento) — aí vai pra "Aguardando humano".
  const idsVencidos = vencidos.map((a) => a.id);
  if (idsVencidos.length) await env.DB.prepare(`UPDATE atend_agendamentos SET enviado=1 WHERE id IN (${idsVencidos.map(() => "?").join(",")})`).bind(...idsVencidos).run();
  let enviados = 0;
  for (const a of vencidos) {
    try {
      const conv = await env.DB.prepare("SELECT id, telefone, nome, contato_nome FROM atend_conversas WHERE id=?")
        .bind(a.conversaId).first<{ id: string; telefone: string; nome: string | null; contato_nome: string | null }>();
      const tel = conv?.telefone || a.telefone;
      const nome = String(conv?.contato_nome || conv?.nome || "").trim().split(/\s+/)[0] || "";
      // Período pela HORA AGENDADA (Brasil = UTC-3), não pela hora do disparo.
      const horaBr = new Date(Number(a.quando) - 3 * 3600 * 1000).getUTCHours();
      const saud = horaBr >= 5 && horaBr < 12 ? "Bom dia" : horaBr >= 12 && horaBr < 18 ? "Boa tarde" : "Boa noite";
      // Se o atendente escreveu uma mensagem própria no agendamento, manda ela; senão, a saudação padrão.
      // NOME: a mensagem própria pode usar {nome} (troca pelo 1º nome). Se ela NÃO tiver {nome} nem já
      // citar o nome, a IA põe o nome no começo sozinha ("Marie, ...") — foi o que o André pediu.
      let texto = String(a.mensagem ?? "").trim();
      const TOKEN_NOME = /[\{\[\(]\s*nome\s*[\}\]\)]/gi;   // aceita {nome}, [nome] ou (nome)
      if (texto) {
        if (TOKEN_NOME.test(texto)) {
          texto = texto.replace(TOKEN_NOME, nome).replace(/\s{2,}/g, " ").trim();
          if (!nome) texto = texto.replace(/,\s*([!?.…])/g, "$1").replace(/,\s*$/, "").replace(/\s{2,}/g, " ").trim();  // "Bom dia, !" → "Bom dia!"
        }
        else if (nome && !new RegExp(`\\b${nome.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(texto)) texto = `${nome}, ${texto}`;
      } else {
        texto = `Olá${nome ? `, ${nome}` : ""}! ${saud}, tudo bem? 😊`;
      }
      if (conv) {
        await enviarBot(env, conv.id, tel, { tipo: "texto", texto }, "bot");
        await env.DB.prepare("UPDATE atend_conversas SET ultima_out_em=datetime('now'), atualizado_em=datetime('now') WHERE id=?").bind(conv.id).run();
      } else {
        const r = await enviarWhatsapp(env, tel, { tipo: "texto", texto });
        await registrarEnvioNaConversa(env, tel, texto, r.messageId ?? null, "IA");
      }
      enviados++;
    } catch { /* erro pontual num envio — segue os demais */ }
  }
  return enviados;
}

// ── REMARKET (chamado pelo cron de 5 min) ─────────────────────────────────────────────
// Cards parados na coluna "Remarket" há +24h (config remarket_horas) recebem UMA mensagem de
// remarketing. Marca como enviado (não repete). Se o cliente responder, receberMensagem remove
// o card da lista (e o card sai da coluna pra "Aguardando humano").
export async function processarRemarket(env: Env): Promise<number> {
  const cfg = await lerConfig(env);
  const arr = lerRemarket(cfg);
  if (!arr.length) return 0;
  const horas = Math.max(1, parseInt(cfg.remarket_horas || "24", 10) || 24);
  const limite = horas * 3600 * 1000;
  const agora = Date.now();
  const venceu = (r: Remarket) => r && r.telefone && !r.enviado && (agora - Number(r.desde)) >= limite;
  const vencidos = arr.filter(venceu);
  if (!vencidos.length) return 0;
  // Marca ENVIADO antes de disparar (não reenvia se reprocessar). Mantém na lista pro card mostrar
  // "remarket enviado" e continuar na coluna até o cliente responder (aí some).
  const ids = new Set(vencidos.map((r) => r.conversaId));
  await salvarConfigJson(env, "atend_remarket", arr.map((r) => ids.has(r.conversaId) ? { ...r, enviado: true } : r));
  const modelo = (cfg.remarket_msg || "").trim() || MSG_REMARKET_PADRAO;
  let enviados = 0;
  for (const rm of vencidos) {
    try {
      const conv = await env.DB.prepare("SELECT id, telefone, nome, contato_nome FROM atend_conversas WHERE id=?")
        .bind(rm.conversaId).first<{ id: string; telefone: string; nome: string | null; contato_nome: string | null }>();
      const tel = conv?.telefone || rm.telefone;
      if (estaOptout(cfg, tel)) continue;   // descadastrado da divulgação → não manda remarket
      const nome = String(conv?.contato_nome || conv?.nome || "").trim().split(/\s+/)[0] || "";
      const texto = modelo.replace(/\{nome\}/gi, nome).replace(/\s{2,}/g, " ").trim();
      if (conv) {
        await enviarBot(env, conv.id, tel, { tipo: "texto", texto }, "bot");
        await env.DB.prepare("UPDATE atend_conversas SET ultima_out_em=datetime('now'), atualizado_em=datetime('now') WHERE id=?").bind(conv.id).run();
      } else {
        const r = await enviarWhatsapp(env, tel, { tipo: "texto", texto });
        await registrarEnvioNaConversa(env, tel, texto, r.messageId ?? null, "Remarket");
      }
      enviados++;
    } catch { /* erro pontual — segue os demais */ }
  }
  return enviados;
}

function textoMarco(marco: string, nome: string | null): { estado: string; texto: string } {
  const oi = `Oi${nome ? `, *${nome}*` : ""}!`;
  if (marco === "faturado") return { estado: "pedido-faturado", texto: `${oi} Seu pedido da *Big Tricot* foi *faturado* e já está seguindo para o envio. 📦 Assim que a transportadora atualizar, te aviso por aqui!` };
  if (marco === "enviado") return { estado: "pedido-enviado", texto: `${oi} Seu pedido *saiu para entrega* 🚚. Qualquer coisa, é só me chamar!` };
  return { estado: "pedido-realizado", texto: `Seu pedido foi recebido com sucesso! ✅ Agora ele segue para a nossa programação. Assim que tivermos novidades, te aviso por aqui. 🧶` };
}

export async function sincronizarPedidos(env: Env): Promise<number> {
  const cfg = await lerConfig(env);
  if (cfg.atendimento_ativo !== "1") return 0; // modo teste não mexe com clientes reais
  if (cfg.avisos_pedido_ativo === "0") return 0; // avisos de status do pedido DESLIGADOS pelo gestor

  const { results: convs } = await env.DB.prepare(
    `SELECT id, telefone, nome, contato_nome, cliente_id, cnpj, pedido_id, pedido_marco
       FROM atend_conversas
      WHERE (cliente_id IS NOT NULL OR (cnpj IS NOT NULL AND cnpj <> ''))
        AND estado NOT IN ('nao-qualificado','indicado-parceiro','aguardando-cidade-parceiro')`
  ).all<{ id: string; telefone: string; nome: string | null; contato_nome: string | null; cliente_id: string | null; cnpj: string | null; pedido_id: string | null; pedido_marco: string | null }>();

  let mudou = 0;
  for (const cv of convs) {
    // Nome do cliente (para casar com pedidos.cliente_nome).
    let clienteNome: string | null = null;
    if (cv.cliente_id) clienteNome = (await env.DB.prepare("SELECT nome FROM clientes WHERE id = ?").bind(cv.cliente_id).first<{ nome: string }>())?.nome ?? null;
    if (!clienteNome && cv.cnpj) {
      const dig = digitos(cv.cnpj);
      clienteNome = (await env.DB.prepare("SELECT nome FROM clientes WHERE REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-','') = ? LIMIT 1").bind(dig).first<{ nome: string }>())?.nome ?? null;
    }
    if (!clienteNome) continue;

    const ped = await env.DB.prepare(
      `SELECT p.id, p.numero_erp, e.nf_numero, e.fase, e.transportadora,
              (p.data_pedido >= date('now','-3 days')) AS recente
         FROM pedidos p LEFT JOIN expedicao e ON e.pedido_id = p.id
        WHERE p.cliente_nome = ? AND COALESCE(p.reposicao,0) = 0
        ORDER BY (p.data_pedido IS NULL), p.data_pedido DESC, p.rowid DESC LIMIT 1`
    ).bind(clienteNome).first<{ id: string; numero_erp: string | null; nf_numero: string | null; fase: string | null; transportadora: string | null; recente: number }>();
    if (!ped) continue;

    const marco = ped.fase === "transporte" && ped.transportadora ? "enviado" : ped.nf_numero ? "faturado" : "realizado";
    const mesmoPedido = ped.id === cv.pedido_id;
    const avancou = !mesmoPedido || MARCO_ORDEM[marco] > (MARCO_ORDEM[cv.pedido_marco || ""] || 0);
    if (!avancou) continue;

    // Anuncia se já acompanhava um pedido, ou se este é recente. Senão, só baseline.
    const anunciar = !!cv.pedido_id || ped.recente === 1;
    if (anunciar) {
      const { estado, texto } = textoMarco(marco, cv.contato_nome || cv.nome);
      await addMsg(env, cv.id, "out", "bot", "texto", texto);
      await enviarWhatsapp(env, cv.telefone, { tipo: "texto", texto });
      await env.DB.prepare(
        "UPDATE atend_conversas SET pedido_id=?, pedido_marco=?, estado=?, followup_etapa=0, ultima_out_em=datetime('now'), atualizado_em=datetime('now') WHERE id=?"
      ).bind(ped.id, marco, estado, cv.id).run();
      mudou++;
    } else {
      // Baseline silencioso (pedido antigo no 1º vínculo) — não spamma.
      await env.DB.prepare("UPDATE atend_conversas SET pedido_id=?, pedido_marco=? WHERE id=?").bind(ped.id, marco, cv.id).run();
    }
  }
  return mudou;
}

// ── Pós-venda e recompra (por tempo, após a entrega) — chamado pelo cron ──────────
export async function posVendaRecompra(env: Env): Promise<number> {
  const cfg = await lerConfig(env);
  if (cfg.atendimento_ativo !== "1") return 0;
  if (!(await horarioComercialOk(env, cfg))) return 0;

  const enviar = async (id: string, telefone: string, texto: string, estado: string, marco: string) => {
    await addMsg(env, id, "out", "bot", "texto", texto);
    await enviarWhatsapp(env, telefone, { tipo: "texto", texto });
    await env.DB.prepare(
      "UPDATE atend_conversas SET estado=?, pedido_marco=?, ultima_out_em=datetime('now'), atualizado_em=datetime('now') WHERE id=?"
    ).bind(estado, marco, id).run();
  };
  let n = 0;

  // Pós-venda: passou X dias desde o "enviado", sem resposta nova.
  if ((cfg.pos_venda_ativo ?? "1") === "1") {
    const dias = parseInt(cfg.pos_venda_dias || "7", 10);
    const { results } = await env.DB.prepare(
      `SELECT id, telefone, nome, contato_nome FROM atend_conversas
        WHERE pedido_marco='enviado' AND COALESCE(nao_perturbe,0)=0
          AND ultima_out_em IS NOT NULL AND ultima_out_em <= datetime('now', ?)
          AND (ultima_in_em IS NULL OR ultima_in_em <= ultima_out_em)`
    ).bind(`-${dias} days`).all<{ id: string; telefone: string; nome: string | null; contato_nome: string | null }>();
    for (const cv of results) {
      const nome = cv.contato_nome || cv.nome;
      const texto = `Oi${nome ? `, *${nome}*` : ""}! 😊 Vi que seu pedido foi entregue. Chegou tudo certinho? Depois me conta quais peças seus clientes mais gostaram! 💛`;
      await enviar(cv.id, cv.telefone, texto, "pos-venda", "pos-venda");
      n++;
    }
  }

  // Recompra: passou Y dias (após pós-venda/enviado) sem novo pedido.
  if ((cfg.recompra_ativo ?? "1") === "1") {
    const dias = parseInt(cfg.recompra_dias || "45", 10);
    const { results } = await env.DB.prepare(
      `SELECT id, telefone, nome, contato_nome FROM atend_conversas
        WHERE pedido_marco IN ('enviado','pos-venda') AND COALESCE(nao_perturbe,0)=0
          AND ultima_out_em IS NOT NULL AND ultima_out_em <= datetime('now', ?)
          AND (ultima_in_em IS NULL OR ultima_in_em <= ultima_out_em)`
    ).bind(`-${dias} days`).all<{ id: string; telefone: string; nome: string | null; contato_nome: string | null }>();
    for (const cv of results) {
      const nome = cv.contato_nome || cv.nome;
      const texto = `Oi${nome ? `, *${nome}*` : ""}! Como foi a saída das peças do seu último pedido? 🧶 Chegaram novidades e posso verificar a reposição dos modelos que você já levou. Quer dar uma olhada?`;
      await enviar(cv.id, cv.telefone, texto, "recompra", "recompra");
      n++;
    }
  }
  return n;
}

// ── PROSPECÇÃO por catálogo (reativação por faturamento) — chamado pelo cron ──────
// X dias (padrão 30) depois do faturamento, se o cliente com WhatsApp AINDA não tem
// conversa, manda o catálogo atualizado como "desculpa" pra puxar conversa — vale
// pra cliente de representante ou não. Envia UMA vez (a conversa criada evita reenvio).
const MSG_REATIVACAO_PADRAO =
  "Olá {nome}! 💛 Aqui é da *Big Tricot*. Já faz {dias} dias desde o seu último pedido e preparei nosso *catálogo atualizado* pra você. Se precisar repor os modelos que mais saíram ou quiser ver as novidades, é só me chamar por aqui! 🧶";

function primeiroNome(s?: string | null): string {
  const n = String(s || "").trim().split(/\s+/)[0] || "";
  return n ? n.charAt(0).toUpperCase() + n.slice(1).toLowerCase() : "";
}
function diasDesdeISO(iso?: string | null, nowMs = Date.now()): number {
  const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return 0;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  return Math.max(0, Math.floor((nowMs - t) / 86400000));
}
function linkCatalogo(cfg: Record<string, string>): string {
  const url = (cfg.catalogo_url || "").trim();
  if (!url) return "";
  const senha = (cfg.catalogo_senha || "").trim();
  return `👉 ${url}` + (senha ? `\n🔑 Senha: *${senha}*` : "");
}
function montarMsgReativacao(cfg: Record<string, string>, nome: string, dias: number): string {
  const base = (cfg.reativacao_msg || "").trim() || MSG_REATIVACAO_PADRAO;
  let txt = base.replace(/\{nome\}/gi, nome).replace(/\{dias\}/gi, String(dias));
  txt = txt.replace(/\s+([!?.,])/g, "$1").replace(/,\s*,/g, ",").replace(/ {2,}/g, " ").trim();
  const link = linkCatalogo(cfg);
  if (link && !/https?:\/\//i.test(base)) txt += `\n\n${link}`;
  return txt;
}

// ── ANIVERSÁRIO (chamado 1x/dia pelo cron) ────────────────────────────────────────────
// Manda parabéns pros clientes que fazem aniversário HOJE (casa mês-dia, ignora o ano).
// Só roda se ligado na config (aniversario_ativo) e uma vez por dia.
export async function parabensAniversario(env: Env): Promise<number> {
  const cfg = await lerConfig(env);
  if ((cfg.aniversario_ativo ?? "0") !== "1" || cfg.zapi_ativo !== "1") return 0;
  const hoje = await env.DB.prepare("SELECT strftime('%m-%d','now','-3 hours') AS md, date('now','-3 hours') AS dia").first<{ md: string; dia: string }>();
  const md = hoje?.md || "", dia = hoje?.dia || "";
  if (!md || cfg.aniversario_ultimo === dia) return 0;   // já rodou hoje
  // Marca ANTES de enviar pra não repetir se o cron rodar de novo hoje.
  await env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES ('aniversario_ultimo', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')").bind(dia).run();
  const { results } = await env.DB.prepare(
    "SELECT nome, whatsapp FROM clientes WHERE COALESCE(whatsapp,'') <> '' AND substr(COALESCE(nascimento,''), -5) = ?"
  ).bind(md).all<{ nome: string; whatsapp: string }>().catch(() => ({ results: [] as { nome: string; whatsapp: string }[] }));
  const modelo = (cfg.aniversario_msg || "").trim() || MSG_ANIVERSARIO_PADRAO;
  let n = 0;
  for (const cli of (results || [])) {
    try {
      const nome = String(cli.nome || "").trim().split(/\s+/)[0] || "";
      const texto = modelo.replace(/\{nome\}/gi, nome);
      const r = await enviarWhatsapp(env, cli.whatsapp, { tipo: "texto", texto });
      if (r.enviado) { await registrarEnvioNaConversa(env, cli.whatsapp, texto, r.messageId ?? null, "Aniversário"); n++; }
    } catch { /* segue os demais */ }
    await new Promise((res) => setTimeout(res, 4000));   // espaça um pouco (anti-ban)
  }
  return n;
}

// Processa as campanhas ativas: envia aos poucos, respeitando o intervalo (anti-ban).
// Roda no cron frequente. Cada tick dispara por até ~4min e o resto segue no próximo.
export async function processarCampanhas(env: Env): Promise<number> {
  const cfg = await lerConfig(env);
  if (cfg.zapi_ativo !== "1") return 0;
  const { results: camps } = await env.DB.prepare(
    "SELECT id, mensagem, intervalo_seg, arquivo_url, arquivo_tipo, arquivo_nome, arquivo_ext FROM atend_campanhas WHERE status='ativa' AND (iniciar_em IS NULL OR iniciar_em <= datetime('now'))"
  ).all<{ id: string; mensagem: string; intervalo_seg: number; arquivo_url: string | null; arquivo_tipo: string | null; arquivo_nome: string | null; arquivo_ext: string | null }>().catch(() => ({ results: [] as { id: string; mensagem: string; intervalo_seg: number; arquivo_url: string | null; arquivo_tipo: string | null; arquivo_nome: string | null; arquivo_ext: string | null }[] }));
  let enviados = 0;
  const inicio = Date.now();
  for (const camp of camps) {
    const intervalo = Math.max(15, Number(camp.intervalo_seg) || 40);
    const ehImagem = camp.arquivo_tipo === "imagem", ehAudio = camp.arquivo_tipo === "audio";
    // Documento: baixa UMA vez e manda embutido (base64) — mais confiável que a Z-API buscar a URL.
    let docData: string | undefined;
    if (camp.arquivo_url && !ehImagem && !ehAudio) {
      try {
        const fr = await fetch(camp.arquivo_url, { signal: AbortSignal.timeout(15000) });
        if (fr.ok) { const buf = await fr.arrayBuffer(); if (buf.byteLength <= 8 * 1024 * 1024) docData = `data:${CT_POR_EXT[camp.arquivo_ext || "bin"] || "application/octet-stream"};base64,${abParaBase64(buf)}`; }
      } catch { docData = undefined; }
    }
    const { results: alvos } = await env.DB.prepare(
      "SELECT id, telefone FROM atend_campanha_alvos WHERE campanha_id=? AND status='pendente' ORDER BY rowid LIMIT 500"
    ).bind(camp.id).all<{ id: string; telefone: string }>();
    if (!alvos.length) { await env.DB.prepare("UPDATE atend_campanhas SET status='concluida' WHERE id=?").bind(camp.id).run(); continue; }
    for (const alvo of alvos) {
      if (Date.now() - inicio > 4 * 60 * 1000) return enviados; // segue no próximo tick do cron
      // Confere se a campanha ainda está ativa (pode ter sido pausada no meio).
      const ativa = await env.DB.prepare("SELECT 1 FROM atend_campanhas WHERE id=? AND status='ativa'").bind(camp.id).first();
      if (!ativa) break;
      // OPT-OUT: quem pediu pra sair da divulgação NÃO recebe campanha (protege o número). Só marca e segue.
      if (estaOptout(cfg, alvo.telefone)) {
        await env.DB.prepare("UPDATE atend_campanha_alvos SET status='optout', motivo='descadastrado', enviado_em=datetime('now') WHERE id=?").bind(alvo.id).run();
        continue;
      }
      let r: { enviado: boolean; messageId?: string | null; motivo?: string };
      if (camp.arquivo_url) {
        r = await enviarMidiaZapi(env, alvo.telefone, { url: camp.arquivo_url, docData, ehImagem, ehAudio, ext: camp.arquivo_ext || "bin", fileName: camp.arquivo_nome || `arquivo.${camp.arquivo_ext || "bin"}`, caption: ehImagem ? (camp.mensagem || "") : "" });
        // Imagem leva a mensagem como legenda; documento/áudio → manda o texto logo em seguida.
        if (r.enviado && camp.mensagem && !ehImagem) await enviarWhatsapp(env, alvo.telefone, { tipo: "texto", texto: camp.mensagem }).catch(() => ({}));
      } else {
        r = await enviarWhatsapp(env, alvo.telefone, { tipo: "texto", texto: camp.mensagem });
      }
      const st = r.enviado ? "enviado" : (r.motivo === "cliente-bloqueado" ? "bloqueado" : "falhou");
      // Enviou de verdade → grava a mensagem NA CONVERSA do cliente (aparece no histórico, com ✓✓).
      if (r.enviado) await registrarEnvioNaConversa(env, alvo.telefone, camp.mensagem || `📎 ${camp.arquivo_nome || "arquivo"}`, r.messageId ?? null, "Campanha", camp.arquivo_url || "");
      await env.DB.prepare("UPDATE atend_campanha_alvos SET status=?, motivo=?, enviado_em=datetime('now') WHERE id=?").bind(st, r.motivo || null, alvo.id).run();
      await env.DB.prepare("UPDATE atend_campanhas SET ultimo_envio_em=datetime('now') WHERE id=?").bind(camp.id).run();
      if (r.enviado) enviados++;
      await new Promise((res) => setTimeout(res, intervalo * 1000));
    }
  }
  return enviados;
}

// Processa as POSTAGENS EM GRUPO agendadas/recorrentes (roda no cron). Dispara os agendamentos
// únicos cujo horário chegou e os recorrentes (diária/semanal) no horário de Brasília.
export async function processarGruposPosts(env: Env): Promise<number> {
  const cfg = await lerConfig(env);
  if (cfg.zapi_ativo !== "1") return 0;
  let enviados = 0;
  // 1) Agendados de disparo ÚNICO cujo horário já chegou.
  const { results: umaVez } = await env.DB.prepare(
    "SELECT * FROM atend_grupo_posts WHERE ativo=1 AND recorrencia='nenhuma' AND quando IS NOT NULL AND quando <= datetime('now') AND ultimo_envio_em IS NULL ORDER BY quando LIMIT 50"
  ).all<GrupoPost>().catch(() => ({ results: [] as GrupoPost[] }));
  for (const p of (umaVez || [])) {
    const r = await enviarPostGrupo(env, cfg, p);
    await env.DB.prepare("UPDATE atend_grupo_posts SET ultimo_envio_em=datetime('now'), ativo=0 WHERE id=?").bind(p.id).run();
    if (r.enviado) enviados++;
  }
  // 2) Recorrentes: dispara quando bate o horário (Brasília) e ainda não enviou HOJE.
  const agoraBR = new Date(Date.now() - 3 * 3600e3);
  const hhmm = `${String(agoraBR.getUTCHours()).padStart(2, "0")}:${String(agoraBR.getUTCMinutes()).padStart(2, "0")}`;
  const diaBR = agoraBR.getUTCDay();               // 0=domingo .. 6=sábado
  const hojeBR = agoraBR.toISOString().slice(0, 10);
  const { results: recs } = await env.DB.prepare(
    "SELECT * FROM atend_grupo_posts WHERE ativo=1 AND recorrencia IN ('diaria','semanal')"
  ).all<GrupoPost>().catch(() => ({ results: [] as GrupoPost[] }));
  for (const p of (recs || [])) {
    if (p.recorrencia === "semanal" && Number(p.dia_semana) !== diaBR) continue;
    const alvoHora = String(p.hora || "09:00").slice(0, 5);
    if (hhmm < alvoHora) continue;                 // ainda não chegou a hora hoje
    const ultimoBR = p.ultimo_envio_em ? new Date(new Date(p.ultimo_envio_em.replace(" ", "T") + "Z").getTime() - 3 * 3600e3).toISOString().slice(0, 10) : "";
    if (ultimoBR === hojeBR) continue;             // já enviou hoje
    const r = await enviarPostGrupo(env, cfg, p);
    await env.DB.prepare("UPDATE atend_grupo_posts SET ultimo_envio_em=datetime('now') WHERE id=?").bind(p.id).run();
    if (r.enviado) enviados++;
  }
  return enviados;
}

// ── FECHO AUTOMÁTICO: encerra sozinho quem está em atendimento humano e ficou 24h SEM conversa ──
// (nenhuma mensagem, de nenhum lado, nas últimas 24h). Manda a mensagem de despedida (mesma do encerrar
// manual). EXCLUI: grupos, reclamações, consumidor/cliente final, quem ainda está na triagem/campanha,
// "Montando pedido" / "Orçando" / "Pendente" (venda/trabalho em andamento) e — importante — quem ainda
// está na fila "Aguardando atendimento humano" (sem responsável): esse card NUNCA foi atendido, então
// não faz sentido "dar tchau" pra ele. Só fecha quem alguém realmente assumiu (Em atendimento). Cron diário.
export async function fecharInativos24h(env: Env): Promise<number> {
  const cfg = await lerConfig(env);
  if ((cfg.fechar_inativos_ativo ?? "0") !== "1") return 0;   // DESLIGADO por padrão (só roda se ligarem no Configurações)
  const { results } = await env.DB.prepare(
    `SELECT id FROM atend_conversas
      WHERE estado='atendimento-humano' AND encerrado_em IS NULL
        AND COALESCE(responsavel,'') <> ''
        AND COALESCE(origem,'') <> 'grupo'
        AND COALESCE(tipo,'') <> 'consumidor' AND COALESCE(lojista,1) <> 0
        AND COALESCE(coluna_manual,'') NOT IN ('montando-pedido','aguardando-setor','efetuou-pedido','pendente')
        AND max(COALESCE(ultima_in_em,''), COALESCE(ultima_out_em,'')) <> ''
        AND max(COALESCE(ultima_in_em,''), COALESCE(ultima_out_em,'')) < datetime('now','-24 hours')
      ORDER BY atualizado_em ASC LIMIT 40`
  ).all<{ id: string }>().catch(() => ({ results: [] as { id: string }[] }));
  let n = 0;
  for (const cv of (results || [])) {
    await env.DB.prepare("UPDATE atend_conversas SET encerrado_em=datetime('now'), coluna_manual=NULL, atualizado_em=datetime('now') WHERE id=?").bind(cv.id).run().catch(() => {});
    await env.DB.prepare("DELETE FROM atend_agendamentos WHERE conversa_id=?").bind(cv.id).run().catch(() => {});
    await enviarMsgEncerramento(env, cv.id, "Big").catch(() => {});   // despedida pro cliente (best-effort)
    await addMsg(env, cv.id, "out", "sistema", "sistema", "Atendimento encerrado automaticamente (24h sem conversa).").catch(() => {});
    n++;
  }
  return n;
}

export async function prospeccaoCatalogo(env: Env): Promise<number> {
  const cfg = await lerConfig(env);
  if (cfg.atendimento_ativo !== "1") return 0;          // modo teste não mexe com clientes reais
  if ((cfg.reativacao_ativo ?? "0") !== "1") return 0;   // desligado por padrão (liga na config)
  if (cfg.zapi_ativo !== "1") return 0;
  if (!(await horarioComercialOk(env, cfg))) return 0;

  const dias = Math.max(1, parseInt(cfg.reativacao_dias || "30", 10) || 30);
  const limite = Math.max(1, parseInt(cfg.reativacao_limite || "12", 10) || 12);

  const { results: clientes } = await env.DB.prepare(
    `SELECT id, nome, contato, whatsapp, cnpj, cidade, uf, representante, ultimo_faturamento FROM clientes
      WHERE COALESCE(whatsapp,'') <> '' AND COALESCE(ultimo_faturamento,'') <> ''
        AND ultimo_faturamento <= date('now', ?)
      ORDER BY ultimo_faturamento ASC`
  ).bind(`-${dias} day`).all<{ id: string; nome: string; contato: string | null; whatsapp: string | null; cnpj: string | null; cidade: string | null; uf: string | null; representante: string | null; ultimo_faturamento: string | null }>();
  if (!clientes.length) return 0;

  // Já tem conversa? (não reenvia nem incomoda quem já falou com a gente)
  const { results: convs } = await env.DB.prepare("SELECT telefone, cliente_id FROM atend_conversas").all<{ telefone: string | null; cliente_id: string | null }>();
  const jaFalou = new Set<string>();
  for (const cv of convs) { if (cv.cliente_id) jaFalou.add("id:" + cv.cliente_id); const t = digitos(cv.telefone || ""); if (t.length >= 8) jaFalou.add("tel:" + t.slice(-8)); }

  // Anti-banimento: NÃO dispara em rajada. Espaça cada envio (intervalo aleatório,
  // padrão 25–55s) e para o disparo depois de ~8 min pra não estourar o tempo do cron
  // (o que sobrar sai no próximo horário; é idempotente). Intervalo é configurável.
  const gapMin = Math.max(5, parseInt(cfg.reativacao_intervalo_seg || "40", 10) || 40);
  const dormir = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const inicio = Date.now();
  const agora = inicio;
  let enviados = 0;
  for (const cli of clientes) {
    if (enviados >= limite) break;
    if (Date.now() - inicio > 8 * 60 * 1000) break; // orçamento de tempo do cron
    if (ehClienteInterno(cli.nome)) continue;
    const tel = digitos(cli.whatsapp || "");
    if (tel.length < 10) continue;
    if (estaOptout(cfg, tel)) continue;   // descadastrado da divulgação → não reativa
    if (jaFalou.has("id:" + cli.id) || jaFalou.has("tel:" + tel.slice(-8))) continue;
    if (enviados > 0) await dormir((gapMin + Math.floor(Math.random() * 30)) * 1000); // espaço entre um cliente e o próximo
    // Só usa nome quando há CONTATO (pessoa). Sem contato, chama só "Olá!" —
    // evita usar a razão social da empresa como se fosse o nome da pessoa.
    const d = diasDesdeISO(cli.ultimo_faturamento, agora);
    const texto = ajustarCatalogoRegiao(montarMsgReativacao(cfg, primeiroNome(cli.contato), d), cli.uf, tel);
    // Cria a conversa PRIMEIRO (ainda sem card) e ENVIA de verdade, guardando o id da Z-API
    // (pra ✓✓ entregue/lido funcionar). Só cria o card de "Catálogo enviado" se o envio REALMENTE
    // saiu. Se falhar (número inválido, cliente bloqueado, Z-API fora do ar), apaga a conversa e
    // segue — nada de card fantasma marcado como "enviado" sem ter saído.
    const convId = uid();
    // Já preenche os "Dados coletados" com o cadastro (loja, contato, CNPJ, cidade/UF, representante).
    await env.DB.prepare(
      "INSERT INTO atend_conversas (id, telefone, estado, origem, tipo, cliente_id, nome, contato_nome, cnpj, cidade, uf, representante, pedido_marco, ultima_out_em, atualizado_em) VALUES (?, ?, 'prospeccao-catalogo', 'reativacao', 'lojista', ?, ?, ?, ?, ?, ?, ?, 'reativacao', datetime('now'), datetime('now'))"
    ).bind(convId, tel, cli.id, cli.nome, cli.contato ?? null, cli.cnpj ?? null, cli.cidade ?? null, cli.uf ?? null, cli.representante ?? null).run();
    const envio = await enviarBot(env, convId, tel, { tipo: "texto", texto });
    if (!envio.enviado) {
      await env.DB.prepare("DELETE FROM atend_mensagens WHERE conversa_id=?").bind(convId).run();
      await env.DB.prepare("DELETE FROM atend_conversas WHERE id=?").bind(convId).run();
      continue; // não conta como enviado; tenta de novo no próximo horário
    }
    // Enviou de verdade → cria o card "Catálogo enviado" e liga na conversa.
    const cardId = uid();
    await env.DB.prepare(
      "INSERT INTO funil_cards (id, cliente_id, nome, cidade, uf, whatsapp, etapa, responsavel) VALUES (?, ?, ?, ?, ?, ?, 'prospeccao-enviada', ?)"
    ).bind(cardId, cli.id, cli.nome, cli.cidade ?? null, cli.uf ?? null, tel, cli.representante ?? null).run();
    await env.DB.prepare("INSERT INTO funil_eventos (id, card_id, tipo, texto) VALUES (?, ?, 'etapa', ?)").bind(uid(), cardId, `Catálogo enviado automaticamente (+${d} dias do faturamento)`).run();
    await env.DB.prepare("UPDATE atend_conversas SET card_id=? WHERE id=?").bind(cardId, convId).run();
    jaFalou.add("id:" + cli.id); jaFalou.add("tel:" + tel.slice(-8));
    enviados++;
  }
  return enviados;
}

// Texto de cada etapa do follow-up (personalizado com o nome, se houver).
function textoFollowup(etapa: number, nome: string | null): string {
  const oi = `Oi${nome ? `, *${nome}*` : ""}!`;
  if (etapa === 1) return `${oi} 😊 Passando pra saber se você conseguiu dar uma olhada no nosso catálogo. Tem algum modelo que chamou sua atenção? Posso te ajudar a montar uma seleção pra sua loja!`;
  if (etapa === 2) return `${oi} Passando só pra saber se ficou alguma dúvida sobre os produtos ou as condições de pedido. Posso te ajudar a montar uma seleção pra sua loja. 💛`;
  return `Vou deixar seu atendimento em aberto por aqui 🌸. Quando quiser conhecer melhor nossos produtos ou receber sugestões pra sua loja, é só me chamar!`;
}

// Gera o texto do follow-up por IA (Cloudflare Workers AI). Personaliza com nome/cidade
// e a intenção da etapa. Qualquer falha (ou IA desligada) cai no modelo pronto.
async function textoFollowupIA(env: Env, etapa: number, ctx: { nome: string | null; cidade: string | null }): Promise<string> {
  const fallback = textoFollowup(etapa, ctx.nome);
  try {
    const objetivo = etapa === 1
      ? "primeira retomada, leve e simpática, perguntando se conseguiu ver o catálogo"
      : etapa === 2
        ? "segunda tentativa, oferecendo ajuda para montar uma seleção para a loja dela"
        : "última mensagem, deixando o atendimento em aberto, sem insistir";
    const sys = "Você é atendente da Big Tricot, atacado de tricô para o lar (mantas, capas, almofadas), falando com LOJISTAS pelo WhatsApp. Escreva UMA mensagem curta (1 a 2 frases), calorosa e natural em português do Brasil, com no máximo 1 emoji. NUNCA invente preços, produtos, prazos ou promoções. Não seja insistente. Responda apenas com a mensagem, sem aspas.";
    const usr = `Objetivo: ${objetivo}.${ctx.nome ? ` Nome da loja/cliente: ${ctx.nome}.` : ""}${ctx.cidade ? ` Cidade: ${ctx.cidade}.` : ""}`;
    const r = (await env.AI.run("@cf/meta/llama-3.1-8b-instruct", {
      messages: [{ role: "system", content: sys }, { role: "user", content: usr }], max_tokens: 140,
    })) as { response?: string };
    const txt = (r?.response || "").trim().replace(/^["']+|["']+$/g, "");
    return txt.length >= 10 && txt.length <= 400 ? txt : fallback;
  } catch {
    return fallback;
  }
}

// ── FOLLOW-UP em cadência (24h → +3d → +7d → para) com regras (chamado pelo cron) ──
// Regras: só em horário comercial (Brasil, sem madrugada/domingo), nunca 2× no mesmo
// dia, para quando o cliente responde, não insiste após a última tentativa, e respeita
// o opt-out (nao_perturbe) e o interruptor mestre.
export async function followupAtendimento(env: Env): Promise<number> {
  const cfg = await lerConfig(env);
  if (cfg.atendimento_ativo !== "1") return 0;        // modo teste: não mexe com clientes reais
  if ((cfg.followup_ativo ?? "1") !== "1") return 0;   // cadência desligada
  if (!(await horarioComercialOk(env, cfg))) return 0; // horário comercial (Brasil)

  // etapa atual → intervalo desde a última mensagem → próxima etapa/estado.
  const estagios = [
    { de: 0, gap: "-24 hours", para: 1, estado: "follow-up-24h" },
    { de: 1, gap: "-3 days", para: 2, estado: "follow-up-24h" },
    { de: 2, gap: "-7 days", para: 3, estado: "sem-retorno" },
  ];
  const usarIA = (cfg.followup_ia ?? "0") === "1";
  let enviados = 0;
  for (const e of estagios) {
    const { results } = await env.DB.prepare(
      `SELECT id, telefone, nome, contato_nome, cidade FROM atend_conversas
        WHERE followup_etapa = ? AND COALESCE(nao_perturbe,0) = 0
          AND estado IN ('catalogo-enviado','follow-up-24h')
          AND ultima_out_em IS NOT NULL AND ultima_out_em <= datetime('now', ?)
          AND (ultima_in_em IS NULL OR ultima_in_em <= ultima_out_em)`
    ).bind(e.de, e.gap).all<{ id: string; telefone: string; nome: string | null; contato_nome: string | null; cidade: string | null }>();
    for (const conv of results) {
      const nome = conv.contato_nome || conv.nome;
      const texto = usarIA ? await textoFollowupIA(env, e.para, { nome, cidade: conv.cidade }) : textoFollowup(e.para, nome);
      await addMsg(env, conv.id, "out", "bot", "texto", texto);
      await enviarWhatsapp(env, conv.telefone, { tipo: "texto", texto });
      await env.DB.prepare(
        "UPDATE atend_conversas SET followup_etapa=?, estado=?, ultima_out_em=datetime('now'), atualizado_em=datetime('now') WHERE id=?"
      ).bind(e.para, e.estado, conv.id).run();
      enviados++;
    }
  }
  return enviados;
}

// ── CRUZA os contatos do atendimento com a BASE DE CLIENTES (chamado pelo cron) ────────
// Liga conversas ao cliente cadastrado (casa por telefone) e PREENCHE os "Dados coletados" a partir
// do cadastro (loja, contato, CNPJ, cidade/UF, representante). Pega tanto conversas ainda sem
// cliente_id COMO as que já estão vinculadas mas ficaram com campos vazios — ex.: prospecção/campanha,
// que nascem com cliente_id porém sem CNPJ/cidade. Preenche só o que está VAZIO — nunca sobrescreve o
// que foi preenchido à mão. NÃO mexe no atualizado_em (pra não reordenar/"mover" cards à toa).
export async function cruzarContatosBase(env: Env): Promise<number> {
  await ligarConversasPeloCnpj(env).catch(() => null); // 1º: pelo CNPJ (regra à risca); depois, o que sobrar, pelo telefone
  const { results } = await env.DB.prepare(
    `SELECT id, telefone, nome, contato_nome, cnpj, cidade, uf, representante, tipo FROM atend_conversas
      WHERE (cliente_id IS NULL
             OR COALESCE(cnpj,'')='' OR COALESCE(cidade,'')='' OR COALESCE(contato_nome,'')='')
        AND COALESCE(estado,'') <> 'grupo' AND COALESCE(origem,'') <> 'grupo'
        AND COALESCE(telefone,'') <> '' ORDER BY atualizado_em DESC LIMIT 400`
  ).all<{ id: string; telefone: string; nome: string | null; contato_nome: string | null; cnpj: string | null; cidade: string | null; uf: string | null; representante: string | null; tipo: string | null }>().catch(() => ({ results: [] as { id: string; telefone: string; nome: string | null; contato_nome: string | null; cnpj: string | null; cidade: string | null; uf: string | null; representante: string | null; tipo: string | null }[] }));
  let n = 0;
  for (const cv of (results || [])) {
    const cli = await identificarCliente(env, cv.telefone).catch(() => null);
    if (!cli) continue;
    const nome = cv.nome || cli.nome || null;                 // Loja (nome fantasia/razão da base)
    const contatoNome = cv.contato_nome || cli.contato || null; // Nome do contato
    const cnpj = cv.cnpj || cli.cnpj || null;
    const cidade = cv.cidade || cli.cidade || null;
    const uf = cv.uf || cli.uf || null;
    const rep = cv.representante || cli.representante || (await representantePorRegiao(env, cli.uf).catch(() => null)) || null;
    const tipo = cv.tipo || "lojista";   // quem está na base é lojista (atacado)
    // atualizado_em=atualizado_em → NÃO bumpa o horário (não reordena nem "move" o card).
    await env.DB.prepare(
      "UPDATE atend_conversas SET cliente_id=?, nome=?, contato_nome=?, cnpj=?, cidade=?, uf=?, representante=?, tipo=?, atualizado_em=atualizado_em WHERE id=?"
    ).bind(cli.id, nome, contatoNome, cnpj, cidade, uf, rep, tipo, cv.id).run();
    n++;
  }
  return n;
}

// ── ENRIQUECIMENTO por CNPJ na Receita (chamado pelo cron, AOS POUCOS) ─────────────────
// Consulta SÓ a Receita (BrasilAPI → cnpj.ws), sem o atalho pela própria base (que o consultarCnpj usa).
// Retorna null quando NÃO deu pra concluir (rede/limite) — aí tentamos de novo depois, sem marcar.
type ReceitaInfo = { existe: boolean; situacao: string; ativa: boolean; razao: string | null; fantasia: string | null; uf: string | null; cidade: string | null };
async function consultarReceitaCnpj(cnpj: string): Promise<ReceitaInfo | null> {
  const naoAchou: ReceitaInfo = { existe: false, situacao: "NÃO ENCONTRADO", ativa: false, razao: null, fantasia: null, uf: null, cidade: null };
  const provedores: Array<() => Promise<ReceitaInfo | null>> = [
    async () => {   // BrasilAPI
      const r = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8000) });
      if (r.status === 404) return naoAchou;
      if (!r.ok) throw new Error(`brasilapi-${r.status}`);
      const j = await r.json<{ razao_social?: string; nome_fantasia?: string; descricao_situacao_cadastral?: string; situacao_cadastral?: number | string; uf?: string; municipio?: string }>();
      const desc = String(j.descricao_situacao_cadastral ?? "").toUpperCase();
      const ativa = desc.includes("ATIVA") || Number(j.situacao_cadastral) === 2;
      return { existe: true, situacao: desc || (ativa ? "ATIVA" : ""), ativa, razao: (j.razao_social || "").trim() || null, fantasia: (j.nome_fantasia || "").trim() || null, uf: (j.uf || "").trim().toUpperCase() || null, cidade: (j.municipio || "").trim() || null };
    },
    async () => {   // publica.cnpj.ws
      const r = await fetch(`https://publica.cnpj.ws/cnpj/${cnpj}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8000) });
      if (r.status === 404) return naoAchou;
      if (!r.ok) throw new Error(`cnpjws-${r.status}`);
      const j = await r.json<{ razao_social?: string; estabelecimento?: { nome_fantasia?: string; situacao_cadastral?: string; cidade?: { nome?: string }; estado?: { sigla?: string } } }>();
      const est = j.estabelecimento ?? {};
      const sit = String(est.situacao_cadastral ?? "").toUpperCase();
      return { existe: true, situacao: sit, ativa: sit.includes("ATIVA"), razao: (j.razao_social || "").trim() || null, fantasia: (est.nome_fantasia || "").trim() || null, uf: (est.estado?.sigla || "").trim().toUpperCase() || null, cidade: (est.cidade?.nome || "").trim() || null };
    },
  ];
  let concluiu = false;
  for (const p of provedores) {
    try { const res = await p(); if (res) { if (res.existe) return res; concluiu = true; } }
    catch { /* tenta o próximo provedor */ }
  }
  return concluiu ? naoAchou : null;   // null = não deu pra falar com ninguém (tenta depois)
}
// Roda no cron: pega um punhado de clientes com CNPJ ainda NÃO checados (ou faz +180 dias), consulta a
// Receita e (1) marca a situação cadastral e (2) preenche cidade/UF/razão social que estiverem em branco.
// Nunca sobrescreve cidade/UF/razão que já existem. Lote pequeno pra respeitar o limite dos serviços.
export async function enriquecerClientesCnpj(env: Env, limite = 5): Promise<{ checados: number; inativos: number }> {
  const { results } = await env.DB.prepare(
    `SELECT id, REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-','') AS cnpjd
       FROM clientes
      WHERE LENGTH(REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-','')) = 14
        AND (cnpj_checado_em IS NULL OR cnpj_checado_em < datetime('now','-180 days'))
      ORDER BY (CASE WHEN COALESCE(cidade,'')='' OR COALESCE(uf,'')='' THEN 0 ELSE 1 END), cnpj_checado_em IS NOT NULL, id
      LIMIT ?`
  ).bind(Math.max(1, Math.min(30, limite))).all<{ id: string; cnpjd: string }>().catch(() => ({ results: [] as { id: string; cnpjd: string }[] }));
  let checados = 0, inativos = 0;
  for (const c of (results || [])) {
    const info = await consultarReceitaCnpj(c.cnpjd);
    if (!info) continue;   // rede/limite: não marca, tenta no próximo tick
    const situacao = info.situacao || (info.existe ? "ATIVA" : "NÃO ENCONTRADO");
    if (info.existe && !info.ativa) inativos++;
    await env.DB.prepare(
      `UPDATE clientes SET
         cnpj_situacao = ?, cnpj_checado_em = datetime('now'),
         cidade = CASE WHEN COALESCE(cidade,'')='' AND ?<>'' THEN ? ELSE cidade END,
         uf = CASE WHEN COALESCE(uf,'')='' AND ?<>'' THEN ? ELSE uf END,
         razao_social = CASE WHEN COALESCE(razao_social,'')='' AND ?<>'' THEN ? ELSE razao_social END
       WHERE id = ?`
    ).bind(situacao, info.cidade || "", info.cidade || "", info.uf || "", info.uf || "", info.razao || "", info.razao || "", c.id).run().catch(() => {});
    checados++;
  }
  return { checados, inativos };
}
// Botão "Checar CNPJs agora": roda um lote maior na hora (pra você VER acontecendo, sem esperar o cron).
atendimento.post("/enriquecer-cnpj", async (c) => {
  const b = await c.req.json<{ limite?: number }>().catch(() => ({} as { limite?: number }));
  const r = await enriquecerClientesCnpj(c.env, Math.max(1, Math.min(20, Number(b.limite) || 12)));
  // Quantos ainda faltam checar (pra mostrar progresso).
  const falta = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM clientes
      WHERE LENGTH(REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-','')) = 14
        AND (cnpj_checado_em IS NULL OR cnpj_checado_em < datetime('now','-180 days'))`
  ).first<{ n: number }>().catch(() => ({ n: 0 }));
  return c.json({ ...r, faltam: Number(falta?.n ?? 0) });
});

// ── PUXA os NOMES salvos na sua AGENDA do WhatsApp (via Z-API) pros cards ──────────────
// Preenche o `nome` (que está VAZIO) com o nome que VOCÊ salvou na agenda — assim o card mostra
// "Maria Tricô Atacado" no lugar do número/pushName. NÃO mexe em quem já tem nome (ERP ou manual),
// nem no atualizado_em (não reordena/"move" card). O pushName original fica intacto em contato_nome.
export async function sincronizarNomesWhatsapp(env: Env): Promise<number> {
  const cfg = await lerConfig(env);
  const base = (cfg.zapi_base || "https://api.z-api.io").replace(/\/+$/, "");
  const inst = cfg.zapi_instance || "", token = cfg.zapi_token || "";
  if (!inst || !token) return 0;
  const headers: Record<string, string> = {};
  if (cfg.zapi_client_token) headers["Client-Token"] = cfg.zapi_client_token;
  // 1) Baixa a agenda: mapa núcleo-do-telefone (DDD+8) → nome salvo. Usa name/short/vname (o nome
  //    que VOCÊ salvou) — NÃO usa "notify" (que é o nome que a pessoa pôs no WhatsApp dela).
  const agenda = new Map<string, string>();
  try {
    for (let page = 1; page <= 30; page++) {
      const r = await fetch(`${base}/instances/${inst}/token/${token}/contacts?page=${page}&pageSize=200`, { headers, signal: AbortSignal.timeout(12000) });
      if (!r.ok) break;
      const data = await r.json() as unknown;
      const arr: Array<Record<string, unknown>> = Array.isArray(data) ? data as Array<Record<string, unknown>> : [];
      if (!arr.length) break;
      for (const ct of arr) {
        const tel = digitos(ct.phone ?? ct.id ?? "");
        if (tel.length < 10 || tel.length > 15) continue;                 // pula grupos/inválidos
        const nome = String(ct.name ?? ct.short ?? ct.vname ?? "").trim().slice(0, 80);
        if (!nome) continue;
        const nuc = nucleoTel(tel);
        if (nuc.length >= 10 && !agenda.has(nuc)) agenda.set(nuc, nome);
      }
      if (arr.length < 200) break;
    }
  } catch { return 0; }
  if (!agenda.size) return 0;
  // 2) Preenche só os cards SEM nome (nome NULL/''); quem já tem nome (ERP/manual) fica intocado.
  const { results } = await env.DB.prepare(
    "SELECT id, telefone FROM atend_conversas WHERE (nome IS NULL OR nome='') AND COALESCE(telefone,'')<>'' LIMIT 3000"
  ).all<{ id: string; telefone: string }>().catch(() => ({ results: [] as { id: string; telefone: string }[] }));
  let n = 0;
  for (const cv of (results || [])) {
    const nome = agenda.get(nucleoTel(String(cv.telefone)));
    if (!nome) continue;
    await env.DB.prepare("UPDATE atend_conversas SET nome=?, atualizado_em=atualizado_em WHERE id=? AND (nome IS NULL OR nome='')").bind(nome, cv.id).run();
    n++;
  }
  return n;
}

// CADASTRO ligado à conversa (só leitura): usado pelos botões "Cadastro" e "Enviar acesso" do cabeçalho da conversa.
atendimento.get("/:id/cliente-ligado", async (c) => {
  const g = await guardConversa(c, c.req.param("id"));
  if ("erro" in g) return g.erro;
  await ligarConversasPeloCnpj(c.env, c.req.param("id")).catch(() => null);
  const conv = await c.env.DB.prepare("SELECT cliente_id FROM atend_conversas WHERE id = ?").bind(c.req.param("id")).first<{ cliente_id: string | null }>();
  if (!conv?.cliente_id) return c.json({ ok: true, ligado: false });
  const cli = await c.env.DB.prepare("SELECT id, nome FROM clientes WHERE id = ?").bind(conv.cliente_id).first<{ id: string; nome: string | null }>();
  return c.json(cli ? { ok: true, ligado: true, id: cli.id, nome: cli.nome || "" } : { ok: true, ligado: false });
});

// HISTÓRICO DE COMPRAS do cliente da conversa (só leitura). FONTE ÚNICA: src/historico-compras.ts (a mesma do cadastro e das vendas dos representantes).
atendimento.get("/:id/historico-compras", async (c) => {
  const g = await guardConversa(c, c.req.param("id"));
  if ("erro" in g) return g.erro;
  await ligarConversasPeloCnpj(c.env, c.req.param("id")).catch(() => null); // abrir o histórico também corrige a ligação
  const conv = await c.env.DB.prepare("SELECT cliente_id, cnpj FROM atend_conversas WHERE id = ?").bind(c.req.param("id")).first<{ cliente_id: string | null; cnpj: string | null }>();
  if (!conv) return c.json({ error: "conversa não encontrada" }, 404);
  const cli = conv.cliente_id
    ? await c.env.DB.prepare("SELECT nome, cnpj, COALESCE(codigo_erp,'') AS codigo_erp FROM clientes WHERE id = ?").bind(conv.cliente_id).first<{ nome: string | null; cnpj: string | null; codigo_erp: string }>()
    : null;
  const doc = documentoDe(cli?.cnpj) || documentoDe(conv.cnpj); // CNPJ que perdeu o zero do começo (13 dígitos) volta a valer
  const codigo = cli?.codigo_erp || "";
  if (!codigo && !doc) return c.json({ ok: true, identificado: false, nome: cli?.nome || "", compras: [] });
  const compras = await comprasDoCliente(c.env, { codigo, cnpj: doc });
  return c.json({ ok: true, identificado: true, nome: cli?.nome || "", compras: compras.slice(0, 200).map(({ itens: _i, ...resto }) => resto) });
});
