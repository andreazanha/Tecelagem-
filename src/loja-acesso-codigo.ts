// ACESSO DO CLIENTE POR CÓDIGO NO WHATSAPP (reaproveita a Z-API do CRM, a sessão e o hash de senha da loja).
// Regras: código de 6 números, vale 5 min, uso único, 60 s entre pedidos, limites por CNPJ, aparelho e rede;
// a resposta pública é igual exista ou não o CNPJ; só vai para o número DO CADASTRO, nunca para número de
// representante, nem para número usado em vários cadastros sem o Master conferir o responsável.
import type { Env } from "./index";
import { hashSenha, conferirSenha } from "./senha-hash";
import { enviarWhatsapp } from "./routes/atendimento";
import { ehClienteInterno } from "./routes/funil";

export const CODIGO_MIN = 5, ESPERA_SEG = 60;
const MAX_TENT_CODIGO = 5;
const MAX_PEDIDOS_CNPJ_HORA = 5, MAX_PEDIDOS_CNPJ_DIA = 10, MAX_PEDIDOS_APARELHO_HORA = 10, MAX_PEDIDOS_IP_HORA = 20, MAX_PEDIDOS_GERAL_HORA = 80;
const MAX_ERROS_CNPJ_HORA = 10, MAX_ERROS_APARELHO_HORA = 20;
export const CHAVE_LIGADO = "loja_wpp_acesso";
// TESTE: com o acesso desligado para todos, o Master pode liberar para UM cadastro (guarda o CNPJ/CPF dele).
export const CHAVE_TESTE = "loja_wpp_teste";
const MARCA_MENSAGEM = "código de acesso ao catálogo Big Tricot";

export const textoDoCodigo = (codigo: string) =>
  `Olá! Seu ${MARCA_MENSAGEM} é:\n\n${codigo}\n\nDigite esse código na tela de acesso ao catálogo.\nO código é válido por ${CODIGO_MIN} minutos.\n\nPor segurança, não compartilhe esse código com outras pessoas.`;

const dig = (s: unknown) => String(s ?? "").replace(/\D+/g, "");
export const chaveDoc = (s: unknown) => dig(s).replace(/^0+/, "");
const SQL_DOC = (col: string) => `LTRIM(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(${col},''),'.',''),'/',''),'-',''),' ',''),'0')`;
const SQL_FONE = (col: string) => `REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(${col},''),' ',''),'-',''),'(',''),')',''),'+',''),'.','')`;

export type Numero = { situacao: "celular" | "fixo" | "invalido" | "ausente"; numero: string; nucleo: string };
export function lerNumero(raw: unknown): Numero {
  let d = dig(raw);
  const nada = (situacao: "invalido" | "ausente"): Numero => ({ situacao, numero: "", nucleo: "" });
  if (!d) return nada("ausente");
  if ((d.length === 12 || d.length === 13) && d.startsWith("55")) d = d.slice(2);
  if (d.length === 10 && /[6-9]/.test(d[2])) d = d.slice(0, 2) + "9" + d.slice(2);
  if (!/^[1-9][1-9]/.test(d) || /^(\d)\1+$/.test(d.slice(2))) return nada("invalido");
  const celular = d.length === 11 && d[2] === "9";
  if (!celular && !(d.length === 10 && /[2-5]/.test(d[2]))) return nada("invalido");
  return { situacao: celular ? "celular" : "fixo", numero: "55" + d, nucleo: d.slice(0, 2) + d.slice(-8) };
}
export const mascara = (n: Numero) => (n.nucleo ? "final " + n.nucleo.slice(-4) : "");

export async function registrar(env: Env, evento: string, o: { cnpj?: string; clienteId?: string; aparelho?: string; ip?: string; detalhe?: string } = {}): Promise<void> {
  await env.DB.prepare("INSERT INTO loja_acesso_registro (evento, cnpj, cliente_id, aparelho, ip, detalhe) VALUES (?,?,?,?,?,?)")
    .bind(evento, o.cnpj || null, o.clienteId || null, o.aparelho || null, o.ip || null, o.detalhe ? o.detalhe.slice(0, 200) : null).run().catch(() => {});
}
async function resumo(txt: string): Promise<string> {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("bt-acesso|" + txt));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
export type Origem = { aparelho: string; ip: string };
export async function origemDe(c: { req: { header: (n: string) => string | undefined } }, aparelho: unknown): Promise<Origem> {
  const ip = String(c.req.header("cf-connecting-ip") || "").trim();
  return { aparelho: String(aparelho || "").replace(/[^A-Za-z0-9-]/g, "").slice(0, 64), ip: ip ? (await resumo(ip)).slice(0, 24) : "" };
}

async function cfg(env: Env, chaves: string[]): Promise<Record<string, string>> {
  const { results } = await env.DB.prepare(`SELECT chave, valor FROM config WHERE chave IN (${chaves.map(() => "?").join(",")})`).bind(...chaves).all<{ chave: string; valor: string | null }>();
  return Object.fromEntries((results || []).map((r) => [r.chave, r.valor || ""]));
}
const CHAVES_ZAPI = [CHAVE_LIGADO, CHAVE_TESTE, "zapi_ativo", "zapi_base", "zapi_instance", "zapi_token", "zapi_client_token", "numero_whatsapp"];
async function zapiGet(c: Record<string, string>, caminho: string): Promise<Record<string, unknown> | null> {
  try {
    const base = (c.zapi_base || "https://api.z-api.io").replace(/\/+$/, "");
    const r = await fetch(`${base}/instances/${c.zapi_instance}/token/${c.zapi_token}/${caminho}`, { headers: c.zapi_client_token ? { "Client-Token": c.zapi_client_token } : {}, signal: AbortSignal.timeout(6000) });
    if (!r.ok) return null;
    return (await r.json()) as Record<string, unknown>;
  } catch { return null; }
}
export type Canal = { ligado: boolean; conectado: boolean; disponivel: boolean; motivo: string };
// Liberado para este documento: ligado para todos, ou é o cadastro em teste.
const liberadoPara = (c: Record<string, string>, doc: string) => c[CHAVE_LIGADO] === "1" || (!!doc && c[CHAVE_TESTE] === doc);
// Ligado nas configurações + Z-API ligada e com o aparelho conectado. O acesso por senha não depende disto.
export async function situacaoCanal(env: Env, doc = ""): Promise<Canal> {
  const c = await cfg(env, CHAVES_ZAPI);
  const ligado = liberadoPara(c, doc);
  let conectado = false, motivo = "";
  if (c.zapi_ativo !== "1") motivo = "O WhatsApp do sistema está desligado.";
  else if (!c.zapi_instance || !c.zapi_token) motivo = "A Z-API não está configurada.";
  else {
    const s = await zapiGet(c, "status");
    conectado = s?.connected === true;
    if (!conectado) motivo = "A Z-API está desconectada ou não respondeu.";
  }
  return { ligado, conectado, disponivel: ligado && conectado, motivo };
}
let canalGuardado: { em: number; v: Canal } | null = null;
export async function situacaoCanalRapida(env: Env, doc = ""): Promise<Canal> {
  if (!liberadoPara(await cfg(env, [CHAVE_LIGADO, CHAVE_TESTE]), doc)) return { ligado: false, conectado: false, disponivel: false, motivo: "" };
  if (canalGuardado && Date.now() - canalGuardado.em < 30000) return canalGuardado.v;
  const s = await situacaoCanal(env, doc); canalGuardado = { em: Date.now(), v: { ...s, ligado: true, disponivel: s.conectado } }; return canalGuardado.v;
}
export const esquecerCanal = () => { canalGuardado = null; };

// ── PARA QUEM PODE IR ────────────────────────────────────────────────────────
type CliAcesso = { id: string; nome: string | null; cnpj: string | null; uf: string | null; loja_regiao: string | null; whatsapp: string | null; bloqueado: number; loja_status: string; codigo_erp: string; rep_codigo: string; representante: string };
const COLS = "id, nome, cnpj, uf, loja_regiao, whatsapp, COALESCE(bloqueado,0) AS bloqueado, COALESCE(loja_status,'') AS loja_status, COALESCE(codigo_erp,'') AS codigo_erp, COALESCE(rep_codigo,'') AS rep_codigo, COALESCE(representante,'') AS representante";
export async function clientesDoDoc(env: Env, doc: string): Promise<CliAcesso[]> {
  const { results } = await env.DB.prepare(`SELECT ${COLS} FROM clientes WHERE ${SQL_DOC("cnpj")} = ? AND COALESCE(cnpj,'') <> '' LIMIT 3`).bind(doc).all<CliAcesso>();
  return results || [];
}
const autorizado = (c: CliAcesso) => !Number(c.bloqueado) && c.loja_status !== "recusado" && !ehClienteInterno(c.nome || "") && !!(c.codigo_erp.trim() || c.rep_codigo.trim() || c.representante.trim() || c.loja_status === "aprovado");

// Números dos representantes e da própria Big: nunca recebem código de cliente.
async function numerosProibidos(env: Env): Promise<(n: Numero) => boolean> {
  const nucleos = new Set<string>(), finais = new Set<string>();
  const { results } = await env.DB.prepare("SELECT whatsapp FROM representantes WHERE COALESCE(whatsapp,'') <> ''").all<{ whatsapp: string }>();
  const proprio = (await cfg(env, ["numero_whatsapp"])).numero_whatsapp || "";
  for (const w of [...(results || []).map((r) => r.whatsapp), proprio]) {
    const n = lerNumero(w);
    if (n.nucleo) nucleos.add(n.nucleo); else { const d = dig(w); if (d.length === 8 || d.length === 9) finais.add(d.slice(-8)); }
  }
  return (n) => !!n.nucleo && (nucleos.has(n.nucleo) || finais.has(n.nucleo.slice(-8)));
}
async function responsaveisConferidos(env: Env): Promise<Map<string, Set<string>>> {
  const { results } = await env.DB.prepare("SELECT nucleo, clientes FROM loja_wpp_responsavel").all<{ nucleo: string; clientes: string }>();
  const m = new Map<string, Set<string>>();
  for (const r of results || []) { try { m.set(r.nucleo, new Set(JSON.parse(r.clientes) as string[])); } catch { /* ignora */ } }
  return m;
}
type Dono = { id: string; nome: string | null; cnpj: string | null };
// Cadastros diferentes (outro documento) que usam o mesmo número.
const outrosDonos = (eu: Dono, todos: Dono[]) => todos.filter((o) => o.id !== eu.id && !ehClienteInterno(o.nome || "") && (!chaveDoc(o.cnpj) || chaveDoc(o.cnpj) !== chaveDoc(eu.cnpj)));
const conferido = (m: Map<string, Set<string>>, nucleo: string, ids: string[]) => { const s = m.get(nucleo); return !!s && ids.every((i) => s.has(i)); };

async function podeReceber(env: Env, doc: string): Promise<{ ok: true; cli: CliAcesso; numero: Numero } | { ok: false; motivo: string; cli?: CliAcesso }> {
  const lista = await clientesDoDoc(env, doc);
  if (!lista.length) return { ok: false, motivo: "cnpj_sem_cadastro" };
  if (lista.length > 1) return { ok: false, motivo: "documento_repetido", cli: lista[0] };
  const cli = lista[0];
  if (!autorizado(cli)) return { ok: false, motivo: "sem_autorizacao", cli };
  const n = lerNumero(cli.whatsapp);
  if (!n.nucleo) return { ok: false, motivo: n.situacao === "ausente" ? "sem_numero" : "numero_invalido", cli };
  if ((await numerosProibidos(env))(n)) return { ok: false, motivo: "numero_de_representante", cli };
  const { results } = await env.DB.prepare(`SELECT id, nome, cnpj, whatsapp FROM clientes WHERE ${SQL_FONE("whatsapp")} LIKE '%' || ?`).bind(n.nucleo.slice(-8)).all<Dono & { whatsapp: string }>();
  const outros = outrosDonos(cli, (results || []).filter((o) => lerNumero(o.whatsapp).nucleo === n.nucleo));
  if (outros.length && !conferido(await responsaveisConferidos(env), n.nucleo, [cli.id, ...outros.map((o) => o.id)])) return { ok: false, motivo: "numero_compartilhado", cli };
  return { ok: true, cli, numero: n };
}

const contar = async (env: Env, sql: string, ...b: unknown[]) => Number((await env.DB.prepare(sql).bind(...b).first<{ n: number }>())?.n || 0);
function sorteiaCodigo(): string {
  const a = new Uint32Array(1), lim = Math.floor(0x100000000 / 1000000) * 1000000;
  do { crypto.getRandomValues(a); } while (a[0] >= lim);
  return String(a[0] % 1000000).padStart(6, "0");
}

export type RespostaPedido = { status: 200; corpo: { ok: true; espera: number; validade: number } } | { status: 429 | 503; corpo: { erro: string; msg: string; segundos?: number } };
export async function pedirCodigo(env: Env, depois: (p: Promise<unknown>) => void, doc: string, motivo: "entrar" | "senha", o: Origem): Promise<RespostaPedido> {
  const canal = await situacaoCanal(env, doc); // ligado para todos (ou cadastro em teste); não revela nada sobre os outros cadastros
  if (!canal.disponivel) {
    if (canal.ligado) await registrar(env, "canal_indisponivel", { cnpj: doc, ...o, detalhe: canal.motivo });
    return { status: 503, corpo: { erro: "wpp_indisponivel", msg: "O código pelo WhatsApp está indisponível agora. Entre com a sua senha ou fale com a Big Tricot." } };
  }
  const ultimo = await env.DB.prepare("SELECT CAST(strftime('%s','now') - strftime('%s', criado_em) AS INTEGER) AS ha FROM loja_codigos WHERE cnpj=? ORDER BY criado_em DESC LIMIT 1").bind(doc).first<{ ha: number }>();
  if (ultimo && ultimo.ha < ESPERA_SEG) return { status: 429, corpo: { erro: "aguarde", segundos: ESPERA_SEG - ultimo.ha, msg: `Aguarde ${ESPERA_SEG - ultimo.ha} segundos para pedir outro código.` } };
  const hora = "criado_em > datetime('now','-1 hour')";
  const demais =
    (await contar(env, `SELECT COUNT(*) AS n FROM loja_codigos WHERE cnpj=? AND ${hora}`, doc)) >= MAX_PEDIDOS_CNPJ_HORA ||
    (await contar(env, "SELECT COUNT(*) AS n FROM loja_codigos WHERE cnpj=? AND criado_em > datetime('now','-1 day')", doc)) >= MAX_PEDIDOS_CNPJ_DIA ||
    (!!o.aparelho && (await contar(env, `SELECT COUNT(*) AS n FROM loja_codigos WHERE aparelho=? AND ${hora}`, o.aparelho)) >= MAX_PEDIDOS_APARELHO_HORA) ||
    (!!o.ip && (await contar(env, `SELECT COUNT(*) AS n FROM loja_codigos WHERE ip=? AND ${hora}`, o.ip)) >= MAX_PEDIDOS_IP_HORA) ||
    (await contar(env, `SELECT COUNT(*) AS n FROM loja_codigos WHERE codigo_hash IS NOT NULL AND nucleo IS NOT NULL AND ${hora}`)) >= MAX_PEDIDOS_GERAL_HORA;
  if (demais) {
    await registrar(env, "limite_pedidos", { cnpj: doc, ...o });
    return { status: 429, corpo: { erro: "muitos_pedidos", msg: "Foram muitos pedidos de código. Tente mais tarde, entre com a senha ou fale com a Big Tricot." } };
  }
  const r = await podeReceber(env, doc);
  const codigo = sorteiaCodigo();
  const hash = await hashSenha(codigo); // calculado sempre, para o tempo de resposta não denunciar o cadastro
  const id = crypto.randomUUID();
  // A espera de 60 s é conferida de novo na própria gravação: dois toques ao mesmo tempo não geram dois envios.
  const novo = await env.DB.prepare(`INSERT INTO loja_codigos (id, cnpj, motivo, codigo_hash, nucleo, aparelho, ip, expira_em) SELECT ?,?,?,?,?,?,?, datetime('now','+${CODIGO_MIN} minutes') WHERE NOT EXISTS (SELECT 1 FROM loja_codigos WHERE cnpj=? AND criado_em > datetime('now','-${ESPERA_SEG} seconds'))`)
    .bind(id, doc, motivo, r.ok ? hash : null, r.ok ? r.numero.nucleo : null, o.aparelho || null, o.ip || null, doc).run();
  if (!novo.meta?.changes) return { status: 429, corpo: { erro: "aguarde", segundos: ESPERA_SEG, msg: `Aguarde ${ESPERA_SEG} segundos para pedir outro código.` } };
  await env.DB.batch([
    env.DB.prepare("UPDATE loja_codigos SET cancelado_em=datetime('now'), ticket_hash=NULL WHERE cnpj=? AND id<>? AND cancelado_em IS NULL").bind(doc, id),
    env.DB.prepare("DELETE FROM loja_codigos WHERE criado_em < datetime('now','-3 days')"),
    env.DB.prepare("DELETE FROM loja_acesso_registro WHERE quando < datetime('now','-180 days')"),
  ]);
  const quem = { cnpj: doc, clienteId: r.cli?.id, ...o };
  if (!r.ok) await registrar(env, "codigo_nao_enviado", { ...quem, detalhe: r.motivo });
  else depois(enviar(env, r.numero, codigo, quem));
  return { status: 200, corpo: { ok: true, espera: ESPERA_SEG, validade: CODIGO_MIN } };
}
async function enviar(env: Env, n: Numero, codigo: string, quem: { cnpj: string; clienteId?: string; aparelho: string; ip: string }): Promise<void> {
  const existe = await zapiGet(await cfg(env, CHAVES_ZAPI), "phone-exists/" + n.numero);
  if (existe && existe.exists === false) { await registrar(env, "sem_whatsapp", { ...quem, detalhe: mascara(n) }); return; }
  const r = await enviarWhatsapp(env, n.numero, { tipo: "texto", texto: textoDoCodigo(codigo) }).catch(() => ({ enviado: false, motivo: "erro" }));
  if (r.enviado) await registrar(env, "codigo_enviado", { ...quem, detalhe: mascara(n) });
  else await registrar(env, "falha_envio", { ...quem, detalhe: mascara(n) + " · " + String((r as { motivo?: string }).motivo || "").replace(/\d{8,}/g, "…") });
}

const ERRO_CODIGO = { erro: "codigo_invalido", msg: "Código errado ou vencido. Confira a mensagem ou peça outro código." };
export type Validado = { ok: true; cli: CliAcesso; codigoId: string } | { ok: false; status: 400 | 429; corpo: { erro: string; msg: string } };
export async function validarCodigo(env: Env, doc: string, codigo: string, motivo: "entrar" | "senha", o: Origem): Promise<Validado> {
  const falha = async (corpo = ERRO_CODIGO, status: 400 | 429 = 400): Promise<Validado> => { await registrar(env, status === 429 ? "limite_tentativas" : "codigo_errado", { cnpj: doc, ...o }); return { ok: false, status, corpo }; };
  const muitas = { erro: "muitas_tentativas", msg: "Foram muitas tentativas. Peça um novo código ou fale com a Big Tricot." };
  const erradas = "SELECT COUNT(*) AS n FROM loja_acesso_registro WHERE evento='codigo_errado' AND quando > datetime('now','-1 hour') AND ";
  if ((await contar(env, erradas + "cnpj=?", doc)) >= MAX_ERROS_CNPJ_HORA || (!!o.aparelho && (await contar(env, erradas + "aparelho=?", o.aparelho)) >= MAX_ERROS_APARELHO_HORA)) return falha(muitas, 429);
  const l = await env.DB.prepare("SELECT id, codigo_hash, tentativas FROM loja_codigos WHERE cnpj=? AND motivo=? AND usado_em IS NULL AND cancelado_em IS NULL AND expira_em > datetime('now') ORDER BY criado_em DESC LIMIT 1")
    .bind(doc, motivo).first<{ id: string; codigo_hash: string | null; tentativas: number }>();
  if (!l) return falha();
  const conta = await env.DB.prepare(`UPDATE loja_codigos SET tentativas = tentativas + 1 WHERE id=? AND tentativas < ${MAX_TENT_CODIGO}`).bind(l.id).run();
  if (!conta.meta?.changes) return falha(muitas, 429);
  const certo = /^\d{6}$/.test(codigo) && !!l.codigo_hash && (await conferirSenha(codigo, l.codigo_hash));
  if (!certo) return falha(l.tentativas + 1 >= MAX_TENT_CODIGO ? muitas : ERRO_CODIGO, l.tentativas + 1 >= MAX_TENT_CODIGO ? 429 : 400);
  const usa = await env.DB.prepare("UPDATE loja_codigos SET usado_em=datetime('now') WHERE id=? AND usado_em IS NULL AND cancelado_em IS NULL").bind(l.id).run();
  if (!usa.meta?.changes) return falha();
  const cli = (await clientesDoDoc(env, doc))[0];
  if (!cli || !autorizado(cli)) return falha(); // bloqueado entre o envio e a digitação
  await registrar(env, "codigo_ok", { cnpj: doc, clienteId: cli.id, ...o, detalhe: motivo });
  return { ok: true, cli, codigoId: l.id };
}

// Autorização curta (10 min, uso único) para criar a senha nova depois de validar o código.
export async function criarTicketSenha(env: Env, codigoId: string): Promise<string> {
  const t = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
  await env.DB.prepare("UPDATE loja_codigos SET ticket_hash=?, ticket_expira=datetime('now','+10 minutes') WHERE id=?").bind(await resumo(t), codigoId).run();
  return t;
}
export async function usarTicketSenha(env: Env, ticket: string): Promise<CliAcesso | null> {
  if (!/^[a-f0-9]{64}$/.test(ticket)) return null;
  const h = await resumo(ticket);
  const l = await env.DB.prepare("SELECT id, cnpj FROM loja_codigos WHERE ticket_hash=? AND ticket_expira > datetime('now')").bind(h).first<{ id: string; cnpj: string }>();
  if (!l) return null;
  const usa = await env.DB.prepare("UPDATE loja_codigos SET ticket_hash=NULL WHERE id=? AND ticket_hash=?").bind(l.id, h).run();
  if (!usa.meta?.changes) return null;
  const cli = (await clientesDoDoc(env, l.cnpj))[0];
  return cli && autorizado(cli) ? cli : null;
}

// WEBHOOK DO WHATSAPP: a mensagem do código (nossa) e a resposta só com o código não são guardadas nem viram atendimento.
export async function ehConversaDeCodigo(env: Env, b: Record<string, unknown>): Promise<boolean> {
  const t = b.text as { message?: string } | undefined;
  const texto = String(t?.message ?? "").trim();
  if (!texto) return false;
  if (texto.includes(MARCA_MENSAGEM)) return true; // a nossa mensagem ecoada, ou encaminhada de volta
  if (b.isGroup === true || !/^\D{0,2}\d{3}[\s.-]?\d{3}\D{0,2}$/.test(texto)) return false;
  const n = lerNumero(b.phone);
  if (!n.nucleo) return false;
  return !!(await env.DB.prepare("SELECT 1 AS x FROM loja_codigos WHERE nucleo=? AND criado_em > datetime('now','-15 minutes') LIMIT 1").bind(n.nucleo).first().catch(() => null));
}

// ── CADASTRO EM TESTE (só Master): confere o telefone e se o código chegaria. Não envia nenhuma mensagem. ──
export type Teste = { doc: string; nome: string; whatsapp: string; recebe: boolean; motivo: string; tem_whatsapp: boolean | null };
export async function cadastroEmTeste(env: Env): Promise<Teste | null> {
  const c = await cfg(env, CHAVES_ZAPI);
  const doc = c[CHAVE_TESTE];
  if (!doc) return null;
  const r = await podeReceber(env, doc);
  const cli = r.cli;
  let tem: boolean | null = null;
  if (r.ok && c.zapi_ativo === "1" && c.zapi_instance && c.zapi_token) { const e = await zapiGet(c, "phone-exists/" + r.numero.numero); if (e && typeof e.exists === "boolean") tem = e.exists; }
  return { doc: dig(cli?.cnpj) || doc, nome: cli?.nome || "", whatsapp: cli?.whatsapp || "", recebe: r.ok, motivo: r.ok ? "" : r.motivo, tem_whatsapp: tem };
}

// ── RELATÓRIO PARA REGULARIZAR CADASTROS (só Master) ─────────────────────────
export type LinhaRelatorio = { id: string; nome: string; cnpj: string; representante: string; whatsapp: string; nucleo: string; problemas: string[]; suspeitas: string[]; recebe: boolean; compartilhado_com: string[] };
export async function relatorioNumeros(env: Env): Promise<{ total: number; recebem: number; linhas: LinhaRelatorio[] }> {
  const { results } = await env.DB.prepare(`SELECT ${COLS} FROM clientes ORDER BY nome`).all<CliAcesso>();
  const { results: reps } = await env.DB.prepare("SELECT documento FROM representantes WHERE COALESCE(documento,'') <> ''").all<{ documento: string }>();
  const docsRep = new Set((reps || []).map((r) => chaveDoc(r.documento)));
  const base = (results || []).filter((c) => !ehClienteInterno(c.nome || ""));
  const porNucleo = new Map<string, CliAcesso[]>(), porDoc = new Map<string, number>();
  for (const c of base) {
    const n = lerNumero(c.whatsapp); if (n.nucleo) porNucleo.set(n.nucleo, [...(porNucleo.get(n.nucleo) || []), c]);
    const d = chaveDoc(c.cnpj); if (d) porDoc.set(d, (porDoc.get(d) || 0) + 1);
  }
  const proibido = await numerosProibidos(env), conf = await responsaveisConferidos(env);
  // Sinais de número desatualizado nos últimos 90 dias, contados só depois da última correção do número.
  const { results: ev } = await env.DB.prepare(
    "SELECT l.cliente_id AS id, l.evento, COUNT(*) AS n FROM loja_acesso_registro l WHERE l.cliente_id IS NOT NULL AND l.quando > datetime('now','-90 days') " +
    "AND l.evento IN ('sem_whatsapp','falha_envio','pediu_ajuda','codigo_enviado','codigo_ok') " +
    "AND l.id > COALESCE((SELECT MAX(x.id) FROM loja_acesso_registro x WHERE x.cliente_id=l.cliente_id AND x.evento IN ('numero_corrigido','codigo_ok')),0) - CASE WHEN l.evento='codigo_ok' THEN 1 ELSE 0 END " +
    "GROUP BY l.cliente_id, l.evento").all<{ id: string; evento: string; n: number }>();
  const sinais = new Map<string, Record<string, number>>();
  for (const e of ev || []) sinais.set(e.id, { ...(sinais.get(e.id) || {}), [e.evento]: e.n });
  const linhas: LinhaRelatorio[] = [];
  let total = 0, recebem = 0;
  for (const c of base) {
    const d = chaveDoc(c.cnpj);
    if (!d || Number(c.bloqueado) || docsRep.has(d)) continue;
    total++;
    const n = lerNumero(c.whatsapp), problemas: string[] = [], suspeitas: string[] = [];
    let compartilhado: string[] = [], travado = false;
    if (n.situacao === "ausente") problemas.push("ausente");
    if (n.situacao === "invalido") problemas.push("invalido");
    if (n.nucleo) {
      if (proibido(n)) problemas.push("representante");
      const outros = outrosDonos(c, porNucleo.get(n.nucleo) || []) as CliAcesso[];
      if (outros.length) {
        compartilhado = outros.map((o) => o.nome || "");
        problemas.push(conferido(conf, n.nucleo, [c.id, ...outros.map((o) => o.id)]) ? "conferido" : "duplicado");
      }
    }
    if ((porDoc.get(d) || 0) > 1) problemas.push("documento_repetido");
    const s = sinais.get(c.id) || {};
    if (s.sem_whatsapp) suspeitas.push("O número não tem WhatsApp");
    if (s.falha_envio) suspeitas.push("O envio falhou");
    if (s.pediu_ajuda) suspeitas.push("Cliente avisou que não recebeu");
    if (!s.codigo_ok && (s.codigo_enviado || 0) >= 2) suspeitas.push("Recebeu códigos e nunca confirmou");
    if (suspeitas.length) problemas.push("desatualizado");
    if (n.situacao === "fixo") problemas.push("fixo");
    travado = problemas.some((p) => ["ausente", "invalido", "representante", "duplicado", "documento_repetido"].includes(p));
    const recebe = !travado && autorizado(c);
    if (recebe) recebem++;
    if (problemas.length) linhas.push({ id: c.id, nome: c.nome || "", cnpj: dig(c.cnpj), representante: c.representante || "", whatsapp: c.whatsapp || "", nucleo: n.nucleo, problemas, suspeitas, recebe, compartilhado_com: compartilhado });
  }
  return { total, recebem, linhas };
}
export async function conferirResponsavel(env: Env, nucleo: string, liberar: boolean, por: string): Promise<number> {
  if (!/^\d{10}$/.test(nucleo)) return 0;
  if (!liberar) { await env.DB.prepare("DELETE FROM loja_wpp_responsavel WHERE nucleo=?").bind(nucleo).run(); await registrar(env, "responsavel_retirado", { detalhe: "final " + nucleo.slice(-4) + " · " + por }); return 0; }
  const { results } = await env.DB.prepare(`SELECT id, nome, whatsapp FROM clientes WHERE ${SQL_FONE("whatsapp")} LIKE '%' || ?`).bind(nucleo.slice(-8)).all<{ id: string; nome: string | null; whatsapp: string }>();
  const ids = (results || []).filter((c) => lerNumero(c.whatsapp).nucleo === nucleo && !ehClienteInterno(c.nome || "")).map((c) => c.id);
  if (ids.length < 2) return 0;
  await env.DB.prepare("INSERT INTO loja_wpp_responsavel (nucleo, clientes, por) VALUES (?,?,?) ON CONFLICT(nucleo) DO UPDATE SET clientes=excluded.clientes, por=excluded.por, em=datetime('now')").bind(nucleo, JSON.stringify(ids), por).run();
  await registrar(env, "responsavel_conferido", { detalhe: `final ${nucleo.slice(-4)} · ${ids.length} cadastros · ${por}` });
  return ids.length;
}
