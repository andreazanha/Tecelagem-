// CONFERÊNCIA DO REPRESENTANTE — pedido feito pelo CLIENTE na loja vai primeiro ao representante responsável.
// Estados do pedido (erp_sync_status): 'conferencia' (aguardando/em conferência do rep; a ponte NUNCA puxa) →
// o rep confirma → 'pendente' com vendedor = rep (segue o fluxo oficial de pedido de representante) ou 'cancelado'.
// A RESERVA de estoque é a mesma da loja (erp_reserva + janela configurada): aqui não se cria mecanismo novo.
// Se a janela vencer durante a conferência, a reserva é liberada, o rep é avisado e a disponibilidade é
// validada DE NOVO (trava atômica existente) antes do envio oficial. Nada prolonga o prazo configurado.
import type { Env } from "./index";
import { flagLigado, FLAG_RESERVAS } from "./flags";
import { enviarWhatsapp } from "./routes/atendimento";
import { refDoPedido, partesClienteTexto } from "./cliente-razao";

const digits = (s: unknown) => String(s ?? "").replace(/\D+/g, "");
const brl = (n: number) => "R$ " + (Number(n) || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const numeroCurto = (id: string) => String(id || "").slice(0, 8).toUpperCase();
const URL_PORTAL_REP = "https://vendas.bigtricot.com.br/";

export type RepResp = { id: string; nome: string; whatsapp: string; codigo_erp: string };

// Representante RESPONSÁVEL pelo cliente: por código do Syntech (rep_codigo) ou, na falta, pelo nome gravado no cliente.
// Vendedor interno (ve_todos), inativo ou com acesso bloqueado NÃO conta → o pedido segue o fluxo antigo (direto à Big).
export async function repResponsavel(env: Env, cliRepCodigo: string, cliRepresentante: string): Promise<RepResp | null> {
  const cod = String(cliRepCodigo || "").trim(), nome = String(cliRepresentante || "").trim();
  type R = { id: string; nome: string; whatsapp: string | null; codigo_erp: string | null; ativo: number; ve_todos: number; bloq: number };
  const sel = "SELECT id, nome, whatsapp, codigo_erp, COALESCE(ativo,1) AS ativo, COALESCE(ve_todos,0) AS ve_todos, COALESCE(acesso_bloqueado,0) AS bloq FROM representantes ";
  let r: R | null = null;
  if (cod) r = await env.DB.prepare(sel + "WHERE codigo_erp=? LIMIT 1").bind(cod).first<R>().catch(() => null);
  if (!r && nome) r = await env.DB.prepare(sel + "WHERE lower(trim(nome))=lower(trim(?)) LIMIT 1").bind(nome).first<R>().catch(() => null);
  if (!r || Number(r.ativo) === 0 || Number(r.ve_todos) === 1 || Number(r.bloq) === 1) return null;
  return { id: r.id, nome: r.nome, whatsapp: digits(r.whatsapp), codigo_erp: String(r.codigo_erp || "") };
}

// Link enviado pela EQUIPE (Catálogo Interno): sai no nome do representante do cliente. null = sai só como Big Tricot.
export async function repDoClienteParaLink(env: Env, cliRepCodigo: string, cliRepresentante: string): Promise<RepResp | null> {
  const cod = String(cliRepCodigo || "").trim(), nome = String(cliRepresentante || "").trim();
  type R = { id: string; nome: string; whatsapp: string | null; codigo_erp: string | null; ativo: number; interno: number; bloq: number };
  const sel = "SELECT id, nome, whatsapp, codigo_erp, COALESCE(ativo,1) AS ativo, COALESCE(interno,0) AS interno, COALESCE(acesso_bloqueado,0) AS bloq FROM representantes ";
  let r: R | null = null;
  if (cod) r = await env.DB.prepare(sel + "WHERE codigo_erp=? LIMIT 1").bind(cod).first<R>().catch(() => null);
  if (!r && nome) r = await env.DB.prepare(sel + "WHERE lower(trim(nome))=lower(trim(?)) LIMIT 1").bind(nome).first<R>().catch(() => null);
  if (!r || Number(r.ativo) === 0 || Number(r.interno) === 1 || Number(r.bloq) === 1) return null;
  return { id: r.id, nome: r.nome, whatsapp: digits(r.whatsapp), codigo_erp: String(r.codigo_erp || "") };
}

// Representante dono de um LINK de catálogo compartilhado (código curto público, sem dados pessoais).
// Quem vê todos os clientes (ve_todos) também é representante e tem link. O vendedor interno da equipe (interno) nunca
// "é representante" por link: não vincula cliente nem aprova cadastro (o link "Big Tricot" dele só serve para consulta).
export async function repPorLink(env: Env, codigo: string): Promise<RepResp | null> {
  const c = String(codigo || "").trim();
  if (c.length < 6 || c.length > 40) return null;
  const r = await env.DB.prepare(
    "SELECT id, nome, whatsapp, codigo_erp FROM representantes WHERE link_codigo=? AND COALESCE(ativo,1)=1 AND COALESCE(acesso_bloqueado,0)=0 AND COALESCE(interno,0)=0 LIMIT 1"
  ).bind(c).first<{ id: string; nome: string; whatsapp: string | null; codigo_erp: string | null }>().catch(() => null);
  return r ? { id: r.id, nome: r.nome, whatsapp: digits(r.whatsapp), codigo_erp: String(r.codigo_erp || "") } : null;
}

// Código do link do rep (cria na 1ª vez). 10 caracteres sem ambíguos, igual ao link de acesso.
export async function linkCodigoDoRep(env: Env, repId: string, consultaDaEquipe = false): Promise<string> {
  const ex = await env.DB.prepare("SELECT link_codigo, COALESCE(interno,0) AS interno FROM representantes WHERE id=?").bind(repId).first<{ link_codigo: string | null; interno: number }>().catch(() => null);
  if (Number(ex?.interno) === 1 && !consultaDaEquipe) return ""; // o código da equipe só vale para o link de consulta "Big Tricot"
  if (ex?.link_codigo) return ex.link_codigo;
  const alf = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  for (let t = 0; t < 5; t++) {
    const a = new Uint8Array(10); crypto.getRandomValues(a);
    let cod = ""; for (const x of a) cod += alf[x % alf.length];
    const r = await env.DB.prepare("UPDATE representantes SET link_codigo=? WHERE id=? AND link_codigo IS NULL").bind(cod, repId).run().catch(() => null);
    const n = Number((r as { meta?: { changes?: number } } | null)?.meta?.changes ?? 0);
    const now = await env.DB.prepare("SELECT link_codigo FROM representantes WHERE id=?").bind(repId).first<{ link_codigo: string | null }>().catch(() => null);
    if (now?.link_codigo) return now.link_codigo;
    if (n > 0) return cod;
  }
  return "";
}

// Número do aviso: o do rep (ou o de TESTE 'wa_teste_numero', igual aos demais avisos da loja).
async function destinoRep(env: Env, rep: RepResp): Promise<string> {
  const tr = await env.DB.prepare("SELECT valor FROM config WHERE chave='wa_teste_numero' LIMIT 1").first<{ valor: string | null }>().catch(() => null);
  const teste = digits(tr?.valor);
  return teste.replace(/^55/, "").length >= 10 ? teste : rep.whatsapp;
}

// AVISO ao rep: "cliente enviou um pedido p/ conferência". Sem duplicar (carimbo atômico rep_aviso_em).
export async function avisarRepPedidoRecebido(env: Env, pedidoId: string): Promise<"enviado" | "ja_avisado" | "sem_destino" | "sem_pedido"> {
  const r = await env.DB.prepare("UPDATE pedidos SET rep_aviso_em=datetime('now') WHERE id=? AND canal='loja_b2b' AND erp_sync_status='conferencia' AND rep_aviso_em IS NULL").bind(pedidoId).run();
  if (Number((r as { meta?: { changes?: number } })?.meta?.changes ?? 0) <= 0) {
    const ex = await env.DB.prepare("SELECT 1 FROM pedidos WHERE id=? AND canal='loja_b2b' LIMIT 1").bind(pedidoId).first().catch(() => null);
    return ex ? "ja_avisado" : "sem_pedido";
  }
  const p = await env.DB.prepare(
    "SELECT COALESCE(cliente_nome,'') AS cliente, cliente_id, cliente_cnpj, COALESCE(valor_total,0) AS total, rep_resp_id, (SELECT COALESCE(SUM(qtd),0) FROM pedido_itens WHERE pedido_id=pedidos.id) AS pecas FROM pedidos WHERE id=?"
  ).bind(pedidoId).first<{ cliente: string; cliente_id: string | null; cliente_cnpj: string | null; total: number; rep_resp_id: string | null; pecas: number }>().catch(() => null);
  if (!p || !p.rep_resp_id) return "sem_pedido";
  const rep = await env.DB.prepare("SELECT id, nome, whatsapp, codigo_erp FROM representantes WHERE id=?").bind(p.rep_resp_id).first<{ id: string; nome: string; whatsapp: string | null; codigo_erp: string | null }>().catch(() => null);
  if (!rep) return "sem_destino";
  const tel = await destinoRep(env, { id: rep.id, nome: rep.nome, whatsapp: digits(rep.whatsapp), codigo_erp: String(rep.codigo_erp || "") });
  if (!tel) return "sem_destino";
  const cli = partesClienteTexto(p.cliente, await refDoPedido(env, { cliente_nome: p.cliente, cliente_id: p.cliente_id, cliente_cnpj: p.cliente_cnpj }).catch(() => null));
  const msg = [
    "*Novo pedido para conferir* 🛍️",
    "Cliente: " + (cli.principal || "—"),
    ...(cli.fantasia ? ["Fantasia: " + cli.fantasia] : []),
    "Pedido nº " + numeroCurto(pedidoId),
    "Peças: " + (Number(p.pecas) || 0) + " · Valor: " + brl(Number(p.total) || 0),
    "Confira e confirme no portal: " + URL_PORTAL_REP + "?rep=1&recebido=" + pedidoId,
  ].join(String.fromCharCode(10));
  await enviarWhatsapp(env, tel, { tipo: "texto", texto: msg }).catch(() => {});
  return "enviado";
}

// Reserva VENCEU durante a conferência: libera as peças (mesma regra do carrinho), marca o pedido e avisa o rep.
// Roda no cron de 5 min. Só age com o interruptor de reservas LIGADO. O pedido NÃO é apagado.
export async function expirarConferenciasVencidas(env: Env): Promise<number> {
  if (!(await flagLigado(env, FLAG_RESERVAS))) return 0;
  const alvo = (await env.DB.prepare(
    "SELECT id FROM pedidos WHERE canal='loja_b2b' AND erp_sync_status='conferencia' AND reserva_perdida_em IS NULL AND reserva_expira_em IS NOT NULL AND reserva_expira_em <= datetime('now')"
  ).all<{ id: string }>().catch(() => ({ results: [] as { id: string }[] }))).results || [];
  for (const { id } of alvo) {
    const r = await env.DB.prepare("UPDATE pedidos SET reserva_perdida_em=datetime('now') WHERE id=? AND erp_sync_status='conferencia' AND reserva_perdida_em IS NULL").bind(id).run().catch(() => null);
    if (Number((r as { meta?: { changes?: number } } | null)?.meta?.changes ?? 0) <= 0) continue; // outro ciclo já tratou
    await env.DB.prepare("DELETE FROM erp_reserva WHERE pedido_id=?").bind(id).run().catch(() => {});
    const p = await env.DB.prepare("SELECT COALESCE(cliente_nome,'') AS cliente, cliente_id, cliente_cnpj, rep_resp_id FROM pedidos WHERE id=?").bind(id).first<{ cliente: string; cliente_id: string | null; cliente_cnpj: string | null; rep_resp_id: string | null }>().catch(() => null);
    if (!p?.rep_resp_id) continue;
    const rep = await env.DB.prepare("SELECT id, nome, whatsapp, codigo_erp FROM representantes WHERE id=?").bind(p.rep_resp_id).first<{ id: string; nome: string; whatsapp: string | null; codigo_erp: string | null }>().catch(() => null);
    if (!rep) continue;
    const tel = await destinoRep(env, { id: rep.id, nome: rep.nome, whatsapp: digits(rep.whatsapp), codigo_erp: String(rep.codigo_erp || "") });
    if (!tel) continue;
    const cli = partesClienteTexto(p.cliente, await refDoPedido(env, { cliente_nome: p.cliente, cliente_id: p.cliente_id, cliente_cnpj: p.cliente_cnpj }).catch(() => null));
    const nomeCli = cli.principal ? cli.principal + (cli.fantasia ? " - Fantasia: " + cli.fantasia : "") : "cliente";
    const msg = [
      "*Reserva vencida* ⏰",
      "O pedido nº " + numeroCurto(id) + " (" + nomeCli + ") ainda aguarda sua conferência, mas a reserva das peças venceu.",
      "Ao confirmar, a disponibilidade é conferida de novo.",
      URL_PORTAL_REP + "?rep=1&recebido=" + id,
    ].join(String.fromCharCode(10));
    await enviarWhatsapp(env, tel, { tipo: "texto", texto: msg }).catch(() => {});
  }
  return alvo.length;
}
