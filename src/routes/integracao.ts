// INTEGRAÇÃO COM ERP (Syntech/Firebird) — "porta de entrada" dos pedidos.
// A ponte (programa que lê o Firebird) envia cada pedido novo aqui, autenticando
// com o header X-Integracao-Token (segredo do ambiente INTEGRACAO_TOKEN).
//
// Modo CONFERÊNCIA: o pedido entra como status 'aguardando_aprovacao' — fica FORA
// da produção (garantirCards ignora esse status) até alguém APROVAR. Ao aprovar,
// vira 'novo' e a explosão acontece normalmente. Assim nenhum cancelado/rascunho
// cai na produção sem conferência.
import { carregarCores } from "../cores-kit";
import { movimentarUmaVez, jaExecutada } from "../mov-seguro";
import { liberarReposicao, travaDoItem } from "../reposicao-seguranca";
import { Hono } from "hono";
import type { Env } from "../index";
import { comLeituraUnica } from "../leitura-unica";
import { exigirFuncao, exigirAlgumaFuncao, exigirAlgumaPagina, permissoesDoUsuario } from "../permissoes";
import { usuarioLogado } from "../sessao";
import { sqlDevolvido, devolucaoAberta, encerrarDevolucao, usuarioQueConfere } from "../loja-devolucao";
import { buscarOpcoes, resolverNovo } from "./trocar-item";
import { resumoProducaoLote, detalheCompleto, nomeSetor, idsDeProducao, sqlValorFinal } from "../loja-pedido-central";
import { capacidades } from "../central-perm";
import { registrar } from "../pedido-historico";
import { hashSenha, conferirSenha } from "../senha-hash";
import { equipamentoDe, origemDe, travado, anotarTentativa, MSG_TRAVADO } from "../acesso";
import { proximoNumeroProducao, stmtsProducaoDaLoja, stmtVoltaParaAprovacao, liberarNaExpedicao } from "../loja-producao";
import { proximoCodigoPai, unidadesEsperadas, atualizarPecasDosCards } from "./pedidos";
import { cadastrarProdutosDoPedido } from "./produtos";
import { consumoDoPedido, baixarPorPedido, estornarPedido, type Autor } from "../estoque-baixa";
import { ehDocDeBaixa, ehNomeDeBaixa, marcarPedidosDeBaixa } from "../baixa-cliente";
import { gravarVendas, situacaoHistorico, type VendaIn } from "../carteira-historico";
import { SYNC_JS, SYNC_VERSAO } from "../bridgeScript";
import { SITE_ONLINE_HTML } from "../siteTemplate";
import { SITE_FULL_HTML } from "../siteTemplateFull";
import { SITE_LOJA_HTML } from "../siteLoja";
// Identificador da VERSÃO da página da loja (muda a cada deploy que mexe na loja). A página carrega o dela e
// pergunta ao servidor (/api/loja/versao) se ainda é a atual — assim ninguém fica com a loja antiga aberta.
export const LOJA_BUILD = (() => { let h = 2166136261; for (let i = 0; i < SITE_LOJA_HTML.length; i++) { h ^= SITE_LOJA_HTML.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36) + "-" + SITE_LOJA_HTML.length.toString(36); })();
import { vitrineDaLoja } from "../loja-vitrine";
import { modeloDe as modeloDoRef } from "../produto-visibilidade";
import { codigosEscondidos, pessoaDe, regraNovaLigada, type Visao, type Pessoa } from "../autorizacao";
import { travaForaDeLinha } from "../producao-especial";
import { refsSoEstoque, refsForaDeLinha, saldoForaDeLinha, refsUltimasUnidades } from "../catalogo-regras";
import { carregarSituacao, nomesCategorias, chaveModelo, chaveLinha } from "../catalogo-regras";
import { grupoDoCodigo as grupoDoCodigoTarja } from "../catalogo-grupos";
import { classe } from "../identificacao";
import { aplicarMidias } from "../loja-midia";
import { lerDocumento, gravarDocumento } from "../firestore";
import { limparReservasRefletidas, kitAlertas, FILTRO_RESERVA_ATIVA, consumoDosKits, necessidadeProducao, listarOpsAbertas, kitsLancados } from "../loja-estoque";
import { temReceita as kitTemReceita } from "../estoque-etiqueta";
import { avisarRecebidoSyntech, notificarVendedorInterno } from "../reserva-avisos";
import { codigoEtiqueta, numeroEtiqueta, lerEtiquetas, AINDA_LANCADA } from "../reposicao-etiquetas";
import { exigeEtiqueta } from "../estoque-etiqueta";
import { flagLigado, FLAG_RESERVAS, FLAG_PCP_POPUP, FLAG_REPOSICAO_SYNTECH, FLAG_REPOSICAO_COMPRA } from "../flags";
import { enviarWhatsapp } from "./atendimento";
import { ehClienteInterno } from "./funil";
import { refsOcultos, refsAguardandoNoCompleto, refOculta, medidaGenerica, rotuloSemTamanho, carregarAgrupa, modeloCom } from "../produto-visibilidade";

export const integracao = new Hono<{ Bindings: Env }>();

// TOKEN DA PONTE — aceita o ATUAL e um SEGUNDO token (rotação sem parar). Durante a troca, os
// dois valem; fora dela, só INTEGRACAO_TOKEN. Comparação de tempo constante (não vaza o token
// medindo o tempo de resposta).
function igualConstante(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
function tokenPonteOk(env: Env, recebidoRaw: string): boolean {
  const recebido = (recebidoRaw || "").trim();
  if (!recebido) return false;
  for (const t of [env.INTEGRACAO_TOKEN, env.INTEGRACAO_TOKEN_2]) {
    const esperado = (t || "").trim();
    if (esperado && igualConstante(recebido, esperado)) return true;
  }
  return false;
}

// ── HEARTBEAT DA PONTE ───────────────────────────────────────────────────────
// Toda chamada autenticada com o token da integração (ou seja, vinda da PONTE)
// grava o horário do "último contato". Serve só pro indicador de status no
// sistema — é fire-and-forget e NUNCA atrapalha a resposta da ponte.
integracao.use("*", async (c, next) => {
  try {
    const recebido = (c.req.header("X-Integracao-Token") || c.req.query("token") || "").trim();
    if (tokenPonteOk(c.env, recebido)) {
      // A ponte manda a versão dela no cabeçalho X-Ponte-Versao → guardamos pra mostrar no sistema
      // ("rodando + versão X") sem precisar abrir o PC da fábrica.
      const versao = (c.req.header("X-Ponte-Versao") || "").trim().slice(0, 40);
      const stmts = [
        c.env.DB.prepare(
          "INSERT INTO config (chave, valor, atualizado_em) VALUES ('ponte_ultimo_contato', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')"
        ).bind(new Date().toISOString()),
      ];
      if (versao) stmts.push(c.env.DB.prepare(
        "INSERT INTO config (chave, valor, atualizado_em) VALUES ('ponte_versao', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')"
      ).bind(versao));
      c.executionCtx.waitUntil(c.env.DB.batch(stmts).then(() => {}).catch(() => {}));
    }
  } catch { /* nunca atrapalha a ponte */ }
  await next();
});

// ── AUTO-ATUALIZAÇÃO DA PONTE ────────────────────────────────────────────────
// A ponte (bridge/sync.js) baixa daqui a versão mais nova de si mesma e se
// atualiza sozinha. Protegido pelo mesmo token. O conteúdo é gerado no build a
// partir de bridge/sync.js (scripts/gen-bridge-script.mjs).
integracao.get("/bridge-sync", (c) => {
  const recebido = (c.req.header("X-Integracao-Token") || "").trim();
  if (!tokenPonteOk(c.env, recebido)) return c.json({ error: "nao_autorizado" }, 401);
  return new Response(SYNC_JS, {
    status: 200,
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "X-Ponte-Versao": SYNC_VERSAO,
      "Cache-Control": "no-store",
    },
  });
});

const uid = () => crypto.randomUUID();
const str = (v: unknown) => { const s = String(v ?? "").trim(); return s || null; };
const inteiro = (v: unknown) => Math.max(0, Math.trunc(Number(v) || 0));

// ── TESTE DE WHATSAPP (EXCLUSIVO DO STAGING) ─────────────────────────────────
// Monta uma reserva FICTÍCIA perto do vencimento (vencimento acelerado) apontando o lembrete para
// UM número de teste, e coloca esse número na allowlist (só ele poderá receber). NÃO liga o envio
// (zapi_ativo continua como está) e é BARRADO fora do staging e sem o token. Em seguida, o cron de
// avisos (a cada 5 min) manda o lembrete de "~1h antes" para esse número; responder "Sim" prorroga
// +6h. Não toca em produção, não usa números de clientes/representantes reais.
integracao.get("/_teste-reserva-whats", async (c) => {
  // Token SÓ no cabeçalho X-Integracao-Token (nunca na URL — evita vazar em histórico/logs). Chame
  // pelo console do navegador: fetch('…?tel=…',{headers:{'X-Integracao-Token':'<token staging>'}}).
  const recebido = (c.req.header("X-Integracao-Token") || "").trim();
  if (!tokenPonteOk(c.env, recebido)) return c.json({ error: "nao_autorizado", msg: "Token só no cabeçalho X-Integracao-Token." }, 401);
  if (String(c.env.AMBIENTE || "").toLowerCase() !== "staging") return c.json({ error: "somente_staging" }, 403);
  const tel = String(c.req.query("tel") || "").replace(/\D+/g, "");
  if (tel.length < 10) return c.json({ error: "tel_invalido", msg: "Informe ?tel= com DDI+DDD+numero, só dígitos (ex.: 55DDDNÚMERO)." }, 400);
  const min = Math.min(180, Math.max(2, Math.trunc(Number(c.req.query("min")) || 55))); // vence em ~min minutos
  const pid = "teste-whats-reserva";
  await c.env.DB.batch([
    // 1) allowlist = SÓ este número (qualquer outro fica bloqueado pela trava de staging)
    c.env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES ('zapi_allowlist', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')").bind(tel),
    // 2) aponta o cliente FICTÍCIO de teste para este número (destino do lembrete)
    c.env.DB.prepare("UPDATE clientes SET whatsapp=? WHERE id='cli-stg-1'").bind(tel),
    // 3) (re)cria a reserva fictícia (rascunho EL) vencendo em ~min minutos, pronta para o lembrete
    c.env.DB.prepare("DELETE FROM erp_reserva WHERE pedido_id=?").bind(pid),
    c.env.DB.prepare("DELETE FROM pedido_itens WHERE pedido_id=?").bind(pid),
    c.env.DB.prepare("DELETE FROM pedidos WHERE id=?").bind(pid),
    c.env.DB.prepare(
      `INSERT INTO pedidos (id, cliente_nome, cliente_id, cliente_cnpj, tipo, status, canal, valor_total,
         erp_sync_status, erp_liberado, loja_fase, reserva_iniciada_em, reserva_expira_em,
         reserva_expira_original, reserva_noturna, reserva_responsavel, reserva_prorrogacoes, data_pedido, created_at)
       VALUES (?, 'Loja Teste Direto', 'cli-stg-1', '11111111000111', 'pedido', 'aguardando_aprovacao', 'loja_b2b', 44.90,
         'rascunho', 0, 'em_espera', datetime('now','-2 hours'), datetime('now', ?), datetime('now', ?), 0, 'cliente', 0, datetime('now'), datetime('now'))`
    ).bind(pid, `+${min} minutes`, `+${min} minutes`),
    c.env.DB.prepare("INSERT INTO pedido_itens (id, pedido_id, produto, ref, cor_grade, cod_cor, tamanho, erp_tamanho, qtd, valor_unit, parte) VALUES (?, ?, 'ALMOFADA MODELO TESTE A', 'ED01A', 'Off-White', 1, '45X45', '45X45', 1, 44.90, 'unico')").bind(uid(), pid),
    c.env.DB.prepare("INSERT INTO erp_reserva (id, pedido_id, ref, cor, tamanho, qtd) VALUES (?, ?, 'ED01C', 'Off-White', '45X45', 1)").bind(uid(), pid),
  ]);
  const zap = await c.env.DB.prepare("SELECT valor FROM config WHERE chave='zapi_ativo'").first<{ valor: string | null }>().catch(() => null);
  const inst = await c.env.DB.prepare("SELECT valor FROM config WHERE chave='zapi_instance'").first<{ valor: string | null }>().catch(() => null);
  return c.json({
    ok: true,
    ambiente: "staging",
    pedido_id: pid,
    vence_em_min: min,
    allowlist_so_este_numero: true,
    numero_mascarado: "••••" + tel.slice(-2),
    envio_ligado: (zap?.valor || "0") === "1",
    tem_credencial_zapi: !!(inst?.valor || "").trim(),
    proximo_passo: (zap?.valor || "0") === "1"
      ? "Aguarde o lembrete no WhatsApp (até ~5 min) e responda 'Sim'."
      : "Envio ainda DESLIGADO (zapi_ativo=0). Ligue só quando autorizado para receber o lembrete.",
  });
});

// Depois que um pedido importado "vira produção" (aprovado), roda o MESMO pós-processo
// do PDF: cadastra os produtos que faltam e dá baixa de estoque dos insumos. Não trava.
async function posProcessar(env: Env, pedidoId: string, autor?: Autor) {
  await cadastrarProdutosDoPedido(env, pedidoId).catch(() => {});
  await baixarPorPedido(env, pedidoId, await consumoDoPedido(env, pedidoId), autor).catch(() => {});
}

// Quando uma VENDA da loja FATURA, cria o registro de conferência em "Pedidos Syntech"
// (idempotente por numero_erp) — pra você aprovar/juntar e seguir pra SEPARAÇÃO.
// BLINDAGEM DO CELINE (regra 3.2 do manual): código começa com KT ou ED → kit=1 (vai pra
// SEPARAÇÃO, nunca tecelagem); código sem sigla (número) → produção (tecelagem). Entra como
// VENDA (reposicao=0). O estoque não baixa errado: kit não tem ficha → consumo = 0.
async function garantirConferenciaVenda(env: Env, lojaId: string): Promise<boolean> {
  const ped = await env.DB.prepare(
    "SELECT erp_numero, COALESCE(cliente_nome,'') AS cliente_nome, cliente_cnpj, COALESCE(vendedor,'') AS vendedor, data_pedido, COALESCE(created_at,'') AS criado, producao_numero FROM pedidos WHERE id=? AND canal='loja_b2b' LIMIT 1"
  ).bind(lojaId).first<{ erp_numero: number | null; cliente_nome: string; cliente_cnpj: string | null; vendedor: string; data_pedido: string | null; criado: string; producao_numero: string | null }>().catch(() => null);
  if (!ped || ped.erp_numero == null) return false;
  // JÁ FOI PARA A PRODUÇÃO antes de ir ao Syntech: a aprovação que volta de lá não cria nada de novo.
  if (ped.producao_numero) return false;
  // PEDIDO DE BAIXA DE ESTOQUE: para no Syntech; não segue para conferência, produção nem separação.
  if (await ehDocDeBaixa(env, ped.cliente_cnpj)) { await marcarPedidosDeBaixa(env); return false; }
  const num = String(ped.erp_numero);
  const existe = await env.DB.prepare(
    // o Syntech pode repetir um número já usado antes: só conta registro criado DEPOIS deste pedido
    "SELECT 1 AS x FROM pedidos WHERE CAST(numero_erp AS TEXT)=CAST(? AS TEXT) AND COALESCE(erp_integracao,0)=1 AND COALESCE(created_at,'') >= ? LIMIT 1"
  ).bind(num, ped.criado).first().catch(() => null);
  if (existe) return false;
  // BLINDAGEM (bug "o pedido explodido volta sozinho"): quando a venda da loja é EXPLODIDA, os
  // pedidos individuais somem e viram UMA OP consolidada cujo numero_erp é a lista juntada
  // ("34, 33"). Aí o teste exato acima não acha mais o "34", e a ponte (que vê a venda ainda
  // aprovada no Syntech) recria a conferência -> o pedido reaparece em "A conferir" e corre o
  // risco de ser produzido EM DOBRO. Então: se o número já entrou numa explosão (virou item com
  // origem = número, dentro de um pedido de integração), NÃO recria. O "Desfazer explosão"
  // remove esses itens, então aí ele volta a aparecer — do jeito certo.
  const naExplosao = await env.DB.prepare(
    `SELECT 1 AS x FROM pedido_itens pi JOIN pedidos p ON p.id = pi.pedido_id
      WHERE COALESCE(p.erp_integracao,0)=1 AND CAST(pi.origem AS TEXT)=CAST(? AS TEXT) AND COALESCE(p.created_at,'') >= ? LIMIT 1`
  ).bind(num, ped.criado).first().catch(() => null);
  if (naExplosao) return false;
  const itensRaw = (await env.DB.prepare(
    "SELECT produto, ref, cor_grade, tamanho, erp_tamanho, qtd, COALESCE(kit,0) AS kit, cod_cor, COALESCE(valor_unit,0) AS valor_unit, COALESCE(de_estoque,0) AS de_estoque FROM pedido_itens WHERE pedido_id=? ORDER BY rowid"
  ).bind(lojaId).all<{ produto: string | null; ref: string | null; cor_grade: string | null; tamanho: string | null; erp_tamanho: string | null; qtd: number | null; kit: number; cod_cor: number | null; valor_unit: number | null; de_estoque: number }>().catch(() => ({ results: [] }))).results;
  if (!itensRaw.length) return false;
  const confId = uid();
  const stmts: D1PreparedStatement[] = [
    env.DB.prepare(
      "INSERT INTO pedidos (id, numero_erp, cliente_nome, vendedor, tipo, data_pedido, status, erp_integracao, reposicao, bloqueado, created_at) VALUES (?,?,?,?, 'pedido', ?, 'aguardando_aprovacao', 1, 0, 0, datetime('now'))"
    ).bind(confId, num, ped.cliente_nome, ped.vendedor, ped.data_pedido),
  ];
  const kitsRec = await consumoDosKits(env); // código de kit (MA/MC/QC/KC…) tem receita: é pronta entrega
  for (const it of itensRaw) {
    const sigla = String(it.ref || "").trim().toUpperCase();
    const vaiSeparar = Number(it.kit) === 1 || Number(it.de_estoque) === 1 || sigla.startsWith("KT") || sigla.startsWith("ED") || /^PE\d/.test(sigla) || kitTemReceita(kitsRec, sigla);
    stmts.push(env.DB.prepare(
      "INSERT INTO pedido_itens (id, pedido_id, produto, ref, cor_grade, tamanho, erp_tamanho, qtd, kit, cod_cor, valor_unit, parte) VALUES (?,?,?,?,?,?,?,?,?,?,?, 'unico')"
    ).bind(uid(), confId, it.produto, it.ref, it.cor_grade, it.tamanho, it.erp_tamanho, it.qtd, vaiSeparar ? 1 : 0, it.cod_cor, Number(it.valor_unit) || 0));
  }
  await env.DB.batch(stmts);
  return true;
}

type ItemIn = { produto?: string; ref?: string; cor?: string; tamanho?: string; qtd?: number | string; preco?: number | string };
type PedidoIn = {
  numero?: string | number; data?: string; data_entrega?: string; vendedor?: string;
  cliente?: { nome?: string; cnpj?: string; cidade?: string; uf?: string; codigo?: string | number; fantasia?: string } | string;
  itens?: ItemIn[];
};

// ── VÍNCULO PEDIDO → CLIENTE (só leitura no Syntech): a ponte manda o COD_CLI dos pedidos que já estão aqui sem código.
// Só PREENCHE cliente_codigo vazio (e o CNPJ vazio); nunca mexe em valor, item, data, etapa ou nome. Serve pra achar a razão social no cadastro.
integracao.get("/pedidos-sem-cliente-codigo", async (c) => {
  if (!tokenPonteOk(c.env, c.req.header("X-Integracao-Token") || "")) return c.json({ error: "nao_autorizado" }, 401);
  const { results } = await c.env.DB.prepare(
    "SELECT DISTINCT numero_erp AS numero FROM pedidos WHERE COALESCE(cliente_codigo,'')='' AND COALESCE(erp_integracao,0)=1 AND COALESCE(numero_erp,'')<>'' ORDER BY numero_erp DESC LIMIT 400"
  ).all<{ numero: string }>();
  return c.json({ numeros: results.map((r) => r.numero) });
});
integracao.post("/pedidos-cliente-codigo", async (c) => {
  if (!tokenPonteOk(c.env, c.req.header("X-Integracao-Token") || "")) return c.json({ error: "nao_autorizado" }, 401);
  const b = await c.req.json<{ itens?: { numero?: string | number; cod_cli?: string | number; cnpj?: string }[] }>().catch(() => ({} as { itens?: { numero?: string | number; cod_cli?: string | number; cnpj?: string }[] }));
  const itens = (Array.isArray(b.itens) ? b.itens : []).slice(0, 500);
  const stmts: D1PreparedStatement[] = [];
  for (const i of itens) {
    const num = str(i.numero), cod = str(i.cod_cli);
    if (!num || !cod) continue;
    const doc = (str(i.cnpj) || "").replace(/\D/g, "");
    stmts.push(c.env.DB.prepare(
      "UPDATE pedidos SET cliente_codigo=?, cliente_cnpj=CASE WHEN COALESCE(cliente_cnpj,'')='' AND ?<>'' THEN ? ELSE cliente_cnpj END WHERE numero_erp=? AND COALESCE(erp_integracao,0)=1 AND COALESCE(cliente_codigo,'')=''"
    ).bind(cod, doc, doc, num));
  }
  let n = 0;
  for (let k = 0; k < stmts.length; k += 50) { const r = await c.env.DB.batch(stmts.slice(k, k + 50)); for (const x of r) n += x.meta?.changes ?? 0; }
  return c.json({ ok: true, recebidos: itens.length, atualizados: n });
});

// ── PORTA DE ENTRADA: recebe um pedido do ERP (via ponte) ───────────────────────
integracao.post("/pedido", async (c) => {
  // Autenticação por token (segredo do ambiente). Sem token configurado → recusa tudo.
  const recebido = (c.req.header("X-Integracao-Token") || "").trim();
  if (!tokenPonteOk(c.env, recebido)) return c.json({ error: "nao_autorizado" }, 401);

  const b = await c.req.json<PedidoIn>().catch(() => ({} as PedidoIn));
  const numero = str(b.numero);
  if (!numero) return c.json({ error: "numero_obrigatorio" }, 400);
  const itens = Array.isArray(b.itens) ? b.itens : [];
  if (!itens.length) return c.json({ error: "sem_itens" }, 400);

  const cliente = typeof b.cliente === "string" ? { nome: b.cliente } : (b.cliente || {});
  const clienteNome = str(cliente.nome) || "SEM CLIENTE";

  // Idempotência: se já importamos esse número do ERP, não duplica (a ponte pode reenviar).
  const existe = await c.env.DB.prepare(
    "SELECT id, status, COALESCE(created_at,'') AS criado, COALESCE(cliente_nome,'') AS cliente, COALESCE(data_pedido,'') AS data FROM pedidos WHERE numero_erp = ? AND COALESCE(erp_integracao,0) = 1 ORDER BY created_at DESC LIMIT 1"
  ).bind(numero).first<{ id: string; status: string | null; criado: string; cliente: string; data: string }>();
  if (existe) {
    // NÚMERO REPETIDO no Syntech: se o registro que temos é ANTERIOR a um pedido do catálogo com esse número, ou é de outro
    // cliente E de outra data, é outro pedido — não é reenvio.
    const lojaDepois = await c.env.DB.prepare("SELECT 1 AS x FROM pedidos WHERE canal='loja_b2b' AND CAST(erp_numero AS TEXT)=CAST(? AS TEXT) AND COALESCE(created_at,'') > ? LIMIT 1").bind(numero, existe.criado).first().catch(() => null);
    const nomeIgual = existe.cliente.trim().toLowerCase() === clienteNome.trim().toLowerCase();
    const dataIgual = !str(b.data) || !existe.data || existe.data.slice(0, 10) === String(str(b.data)).slice(0, 10);
    if (!lojaDepois && (nomeIgual || dataIgual)) return c.json({ ok: true, duplicado: true, pedido_id: existe.id, status: existe.status });
  }

  // CATÁLOGO/KITS NÃO PRODUZEM: se este número do ERP corresponde a um pedido da LOJA (canal
  // 'loja_b2b'), ele é VENDA DE ESTOQUE — NÃO pode virar pedido de produção (senão um kit/pedido do
  // catálogo entra na tecelagem, como aconteceu com o Celine). Aqui só marcamos a APROVAÇÃO real
  // (status do cliente vira "Confirmado"). A reserva CONTINUA: o Syntech só baixa o estoque no
  // faturamento; quem solta é /loja-pedidos-status (faturado ou cancelado).
  // Best-effort/idempotente: re-envio da ponte mantém a 1ª data.
  const lojaPed = await c.env.DB.prepare(
    `SELECT id, cliente_cnpj FROM pedidos
      WHERE canal='loja_b2b' AND CAST(erp_numero AS TEXT)=CAST(? AS TEXT)
        AND COALESCE(erp_sync_status,'')='enviado' ORDER BY created_at DESC LIMIT 1`
  ).bind(numero).first<{ id: string; cliente_cnpj: string | null }>().catch(() => null);
  // BAIXA DE ESTOQUE aprovada: só registra a aprovação. A peça segue segurada até faturar/cancelar (ver /loja-pedidos-status).
  if (lojaPed?.id && (await ehDocDeBaixa(c.env, lojaPed.cliente_cnpj))) {
    await marcarPedidosDeBaixa(c.env);
    await c.env.DB.prepare("UPDATE pedidos SET aprovado_erp_em=COALESCE(aprovado_erp_em, datetime('now')) WHERE id=?").bind(lojaPed.id).run();
    return c.json({ ok: true, loja: true, baixa: true, pedido_loja_id: lojaPed.id, numero, produz: false, conferencia: false });
  }
  if (lojaPed?.id) {
    try {
      await c.env.DB.prepare("UPDATE pedidos SET aprovado_erp_em=COALESCE(aprovado_erp_em, datetime('now')) WHERE id=?").bind(lojaPed.id).run();
      // JÁ NA APROVAÇÃO (status 10): a venda da loja cai em "Pedidos Syntech" pra conferência/
      // separação — não espera mais o faturamento. Idempotente (não duplica quando faturar) e
      // respeita a blindagem do Celine (KT/ED → separação; número → tecelagem). NÃO baixa estoque
      // aqui: a baixa só acontece quando o PCP aprovar/produzir lá.
      await garantirConferenciaVenda(c.env, lojaPed.id).catch(() => false);
    } catch { /* best-effort; nunca quebra a resposta pra ponte */ }
    return c.json({ ok: true, loja: true, pedido_loja_id: lojaPed.id, numero, produz: false, conferencia: true });
  }

  // Pedido do cliente de baixa lançado direto no Syntech: também não entra na conferência nem na produção.
  if (await ehNomeDeBaixa(c.env, clienteNome)) return c.json({ ok: true, baixa: true, numero, produz: false, conferencia: false });

  const pedidoId = uid();
  const stmts = [
    c.env.DB.prepare(
      `INSERT INTO pedidos (id, numero_erp, cliente_nome, cliente_codigo, cliente_cnpj, vendedor, tipo, data_pedido, data_entrega, status, erp_integracao, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pedido', ?, ?, 'aguardando_aprovacao', 1, datetime('now'))`
    ).bind(pedidoId, numero, clienteNome, str(cliente.codigo), (str(cliente.cnpj) || "").replace(/\D/g, "") || null, str(b.vendedor), str(b.data), str(b.data_entrega)),
  ];
  let nItens = 0;
  for (const it of itens) {
    const produto = str(it.produto);
    if (!produto) continue;
    nItens++;
    // A ponte MANDA o preço do item (it.preco = ITENS_PEDIDO.PRECO). Grava em valor_unit pra via do
    // cliente mostrar o valor real — antes isso era descartado e o valor caía no DEFAULT 0.
    const precoNum = (typeof it.preco === "number" ? it.preco : parseFloat(String(it.preco ?? "").replace(",", "."))) || 0;
    stmts.push(
      c.env.DB.prepare(
        "INSERT INTO pedido_itens (id, pedido_id, produto, ref, cor_grade, tamanho, qtd, parte, valor_unit) VALUES (?, ?, ?, ?, ?, ?, ?, 'unico', ?)"
      ).bind(uid(), pedidoId, produto, str(it.ref), str(it.cor), str(it.tamanho), inteiro(it.qtd), precoNum)
    );
  }
  // ETAPA 5 — pop-up do PCP: guarda UMA notificação "Para conferir" (idempotente por numero_erp).
  // É só informativo; NÃO aprova, não explode e não mexe nos botões do PCP.
  // INTERRUPTOR "pcp_popup_ativo": desligado (padrão) → NÃO cria a notificação. O pedido do ERP
  // é importado normalmente; só o pop-up deixa de existir. Não altera nada já gravado.
  if (await flagLigado(c.env, FLAG_PCP_POPUP)) {
    const pecasTotal = itens.reduce((s, it) => s + (inteiro(it.qtd) || 0), 0);
    stmts.push(c.env.DB.prepare("INSERT OR IGNORE INTO pcp_notificacoes (id, numero_erp, cliente_nome, vendedor, pecas) VALUES (?,?,?,?,?)").bind(uid(), numero, clienteNome, str(b.vendedor), pecasTotal));
  }
  await c.env.DB.batch(stmts);
  return c.json({ ok: true, pedido_id: pedidoId, numero, itens: nItens }, 201);
});

// ── PORTA DE ENTRADA: recebe os REPRESENTANTES (GUIAS) do Syntech ───────────────
// A ponte lê a tabela GUIAS do ERP e manda a lista aqui. A gente liga pelo CÓDIGO
// (codigo_erp), nunca por nome — assim some a duplicação. Não renomeia nem apaga
// cadastro existente: se já há um rep com esse código, atualiza contatos/comissão/UF;
// senão cria (casando por nome EXATO quando houver, sem roubar o código de outro).
type GuiaIn = { codigo?: string | number; fantasia?: string; nome?: string; cpf?: string; uf?: string; cidade?: string; telefone?: string; email?: string; comissao?: number | string; bloqueado?: string | number | boolean };
integracao.post("/representantes", async (c) => {
  const recebido = (c.req.header("X-Integracao-Token") || "").trim();
  if (!tokenPonteOk(c.env, recebido)) return c.json({ error: "nao_autorizado" }, 401);

  const b = await c.req.json<{ representantes?: GuiaIn[] }>().catch(() => ({} as { representantes?: GuiaIn[] }));
  const lista = Array.isArray(b.representantes) ? b.representantes : [];
  if (!lista.length) return c.json({ error: "sem_representantes" }, 400);

  const soDigitos = (v: unknown) => { const s = String(v ?? "").replace(/\D/g, ""); return s || null; };
  const ufLimpa = (v: unknown) => { const s = String(v ?? "").trim().toUpperCase().slice(0, 2); return /^[A-Z]{2}$/.test(s) ? s : null; };
  const num = (v: unknown) => { if (v == null || String(v).trim() === "") return null; const n = Number(String(v).replace(",", ".")); return Number.isFinite(n) ? n : null; };
  const ehBloqueado = (v: unknown) => { const s = String(v ?? "").trim().toUpperCase(); return s === "S" || s === "1" || s === "TRUE" || v === true; };
  const primeiroNome = (nome: string) => nome.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split(/[\s\-]+/).filter(Boolean)[0] || "";

  // Carrega os reps que AINDA não têm código, pra tentar casar automaticamente pelo
  // 1º nome (+UF) e só ANEXAR o código — sem criar duplicado nem renomear.
  const semCodigo = (await c.env.DB.prepare("SELECT id, nome, ufs FROM representantes WHERE COALESCE(codigo_erp,'') = ''").all<{ id: string; nome: string; ufs: string | null }>()).results;
  const porPrimeiro = new Map<string, { id: string; nome: string; ufs: string | null }[]>();
  for (const r of semCodigo) { const k = primeiroNome(r.nome); if (!k) continue; (porPrimeiro.get(k) || porPrimeiro.set(k, []).get(k)!).push(r); }
  const jaAnexados = new Set<string>();

  let recebidos = 0, pulados = 0, criados = 0, casados = 0, atualizados = 0;
  for (const g of lista) {
    const codigo = str(g.codigo);
    const nomeFinal = (str(g.fantasia) || str(g.nome) || "").trim();
    if (!codigo || !nomeFinal) { pulados++; continue; }
    recebidos++;
    const wpp = soDigitos(g.telefone);
    const email = str(g.email);
    const com = num(g.comissao);
    const uf2 = ufLimpa(g.uf);
    const doc = soDigitos(g.cpf);   // documento do rep (p/ não confundir com cliente)
    const ativo = ehBloqueado(g.bloqueado) ? 0 : 1;

    // 1) já existe rep com esse código? atualiza contatos/comissão/UF (sem renomear).
    const up = await c.env.DB.prepare(
      `UPDATE representantes SET
         whatsapp = COALESCE(NULLIF(TRIM(COALESCE(whatsapp,'')),''), ?),
         email    = COALESCE(NULLIF(TRIM(COALESCE(email,'')),''), ?),
         ufs      = COALESCE(NULLIF(TRIM(COALESCE(ufs,'')),''), ?),
         comissao = COALESCE(?, comissao),
         documento = COALESCE(?, documento),
         ativo    = ?
       WHERE codigo_erp = ?`
    ).bind(wpp, email, uf2, com, doc, ativo, codigo).run();
    if ((up.meta?.changes ?? 0) > 0) { atualizados++; continue; }

    // 2) tenta casar com um cadastro existente SEM código, pelo 1º nome (+UF se houver).
    //    Só anexa quando o casamento é ÚNICO e ainda não foi usado — evita flood e erro.
    const cand = (porPrimeiro.get(primeiroNome(nomeFinal)) || []).filter((r) => !jaAnexados.has(r.id));
    let alvo: { id: string; nome: string; ufs: string | null } | null = null;
    if (cand.length === 1) alvo = cand[0];
    else if (cand.length > 1 && uf2) {
      const porUf = cand.filter((r) => (r.ufs || "").toUpperCase().includes(uf2));
      if (porUf.length === 1) alvo = porUf[0];
    }
    if (alvo) {
      jaAnexados.add(alvo.id);
      await c.env.DB.prepare(
        `UPDATE representantes SET codigo_erp = ?,
           whatsapp = COALESCE(NULLIF(TRIM(COALESCE(whatsapp,'')),''), ?),
           email    = COALESCE(NULLIF(TRIM(COALESCE(email,'')),''), ?),
           ufs      = COALESCE(NULLIF(TRIM(COALESCE(ufs,'')),''), ?),
           comissao = COALESCE(?, comissao), documento = COALESCE(?, documento), ativo = ?
         WHERE id = ?`
      ).bind(codigo, wpp, email, uf2, com, doc, ativo, alvo.id).run();
      casados++;
      continue;
    }

    // 3) sem casamento: cria (ou, se já existir rep com NOME exato, anexa o código sem roubar).
    await c.env.DB.prepare(
      `INSERT INTO representantes (id, nome, whatsapp, email, ativo, ufs, cidades, comissao, codigo_erp, documento)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(nome) DO UPDATE SET
         codigo_erp = COALESCE(representantes.codigo_erp, excluded.codigo_erp),
         whatsapp   = COALESCE(NULLIF(TRIM(COALESCE(representantes.whatsapp,'')),''), excluded.whatsapp),
         email      = COALESCE(NULLIF(TRIM(COALESCE(representantes.email,'')),''), excluded.email),
         ufs        = COALESCE(NULLIF(TRIM(COALESCE(representantes.ufs,'')),''), excluded.ufs),
         comissao   = COALESCE(excluded.comissao, representantes.comissao),
         documento  = COALESCE(excluded.documento, representantes.documento),
         ativo      = excluded.ativo`
    ).bind(uid(), nomeFinal, wpp, email, ativo, uf2, str(g.cidade), com, codigo, doc).run();
    criados++;
  }
  const tot = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM representantes WHERE COALESCE(codigo_erp,'') <> ''").first<{ n: number }>();
  return c.json({ ok: true, recebidos, pulados, criados, casados, atualizados, com_codigo: tot?.n ?? 0 });
});

// ── PORTA DE ENTRADA: carteira por CÓDIGO (CLIENTES.GUIA do Syntech) ─────────────
// A ponte manda, pra cada cliente, o código do representante dele no Syntech
// (CLIENTES.GUIA). A gente grava em clientes.rep_codigo, casando pelo código do
// cliente no ERP (clientes.codigo_erp = CLIENTES.CODIGO). Assim a carteira de cada
// rep passa a ser contada por código — independente da grafia do nome. NÃO mexe no
// texto clientes.representante (nada é apagado); a contagem por código tem prioridade.
type CarteiraIn = { cod?: string | number; cnpj?: string; guia?: string | number };
integracao.post("/carteira-codigos", async (c) => {
  const recebido = (c.req.header("X-Integracao-Token") || "").trim();
  if (!tokenPonteOk(c.env, recebido)) return c.json({ error: "nao_autorizado" }, 401);

  const b = await c.req.json<{ mapa?: CarteiraIn[] }>().catch(() => ({} as { mapa?: CarteiraIn[] }));
  const mapa = Array.isArray(b.mapa) ? b.mapa : [];
  if (!mapa.length) return c.json({ error: "sem_mapa" }, 400);

  // A maioria dos clientes NÃO tem codigo_erp (entraram por PDF/manual), então casamos
  // principalmente pelo CNPJ (dígitos). Monta índices em memória pra não varrer a tabela
  // a cada linha. (id, cnpj, codigo_erp de todos os clientes.)
  const soDig = (v: unknown) => String(v ?? "").replace(/\D/g, "");
  const todos = (await c.env.DB.prepare("SELECT id, cnpj, COALESCE(codigo_erp,'') AS codigo_erp, COALESCE(rep_codigo,'') AS rep_codigo FROM clientes").all<{ id: string; cnpj: string | null; codigo_erp: string; rep_codigo: string }>()).results;
  const porCnpj = new Map<string, { id: string; rep: string; cod: string }>();
  const porCodigo = new Map<string, { id: string; rep: string; cod: string }>();
  for (const cli of todos) {
    const d = soDig(cli.cnpj);
    if (d.length >= 11) porCnpj.set(d, { id: cli.id, rep: cli.rep_codigo, cod: cli.codigo_erp });
    if (cli.codigo_erp) porCodigo.set(cli.codigo_erp.trim(), { id: cli.id, rep: cli.rep_codigo, cod: cli.codigo_erp });
  }

  const stmts: D1PreparedStatement[] = [];
  let casados = 0, semCliente = 0, codPreenchidos = 0;
  const jaFeito = new Set<string>();
  for (const m of mapa) {
    const cod = str(m.cod);
    const guia = str(m.guia);
    const cnpjD = soDig(m.cnpj);
    if (!guia || guia === "0") continue;
    // casa primeiro por código do cliente (quando existe), senão por CNPJ.
    const alvo = (cod && porCodigo.get(cod)) || (cnpjD.length >= 11 ? porCnpj.get(cnpjD) : undefined);
    if (!alvo) { semCliente++; continue; }
    if (jaFeito.has(alvo.id)) continue;
    jaFeito.add(alvo.id);
    casados++;
    // Além do representante (rep_codigo), GRAVA o código do cliente no ERP (codigo_erp) quando
    // está vazio. Esse código já vinha da ponte (CLIENTES.CODIGO), mas antes era só usado pra
    // casar e DESCARTADO — por isso todo cliente do Syntech ficava "Em análise" (sem codigo_erp
    // = não liberado). Com o código preenchido, o cliente do ERP já aparece LIBERADO. Nunca
    // sobrescreve um código que já existe.
    const precisaRep = alvo.rep !== guia;
    const precisaCod = !!cod && !alvo.cod;
    if (!precisaRep && !precisaCod) continue; // já está tudo certo
    if (precisaCod) codPreenchidos++;
    // Ao casar com o Syntech (ganha código/representante), o cliente é real → já APROVA
    // (menos se recusado de propósito), pra não ficar pendente na fila à toa.
    const apr = ", loja_status=CASE WHEN COALESCE(loja_status,'')='recusado' THEN loja_status ELSE 'aprovado' END";
    if (precisaRep && precisaCod) stmts.push(c.env.DB.prepare(`UPDATE clientes SET rep_codigo = ?, codigo_erp = ?${apr} WHERE id = ?`).bind(guia, cod, alvo.id));
    else if (precisaRep) stmts.push(c.env.DB.prepare(`UPDATE clientes SET rep_codigo = ?${apr} WHERE id = ?`).bind(guia, alvo.id));
    else stmts.push(c.env.DB.prepare(`UPDATE clientes SET codigo_erp = ?${apr} WHERE id = ?`).bind(cod, alvo.id));
  }
  let aplicados = 0;
  for (let i = 0; i < stmts.length; i += 50) {
    const res = await c.env.DB.batch(stmts.slice(i, i + 50));
    for (const r of res) aplicados += (r.meta?.changes ?? 0);
  }
  const ligados = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM clientes WHERE COALESCE(rep_codigo,'') <> ''").first<{ n: number }>();
  return c.json({ ok: true, recebidos: mapa.length, casados, sem_cliente: semCliente, atualizados: aplicados, codigo_preenchidos: codPreenchidos, clientes_com_codigo: ligados?.n ?? 0 });
});

// ── SYNC DE CLIENTES DO SYNTECH → nosso cadastro ────────────────────────────────
// A ponte lê a tabela CLIENTES do Firebird e manda a lista aqui. A gente:
//   • CASA por código (codigo_erp = CLIENTES.CODIGO) ou por CNPJ (dígitos);
//   • se EXISTE: preenche SÓ o que está vazio (codigo_erp, rep_codigo, whatsapp, telefone) —
//     NUNCA sobrescreve o que foi digitado à mão;
//   • se NÃO existe: CRIA o cliente marcado origem='syntech' (é o selo "veio do Syntech").
// Nomes internos (ESTOQUE, BIG TRICOT, etc.) são ignorados. Não apaga ninguém. Idempotente.
type ClienteSyncIn = { codigo?: string | number; cod?: string | number; cnpj?: string; nome?: string; razao?: string; fantasia?: string; fone?: string; telefone?: string; celular?: string; whatsapp?: string; cidade?: string; uf?: string; guia?: string | number; representante?: string; ie?: string; endereco?: string; numero?: string; complemento?: string; bairro?: string; cep?: string; email?: string };
// Se a sincronização de clientes quebrar, devolve o MOTIVO (a ponte grava no log) em vez de um "Internal Server Error" mudo.
import { prepararCadastroErp } from "../cliente-cadastro";
integracao.use("/clientes-sync", async (c, next) => { await next(); if (c.error) return c.json({ error: "falha_clientes_sync", msg: String(c.error.message || c.error).slice(0, 300) }, 500); });
integracao.post("/clientes-sync", async (c) => {
  const recebido = (c.req.header("X-Integracao-Token") || "").trim();
  if (!tokenPonteOk(c.env, recebido)) return c.json({ error: "nao_autorizado" }, 401);
  const b = await c.req.json<{ clientes?: ClienteSyncIn[] }>().catch(() => ({} as { clientes?: ClienteSyncIn[] }));
  const lista = Array.isArray(b.clientes) ? b.clientes : [];
  if (!lista.length) return c.json({ error: "sem_clientes", msg: "Envie { clientes: [...] }." }, 400);
  const soDig = (v: unknown) => String(v ?? "").replace(/\D/g, "");
  const txt = (v: unknown) => String(v ?? "").trim();
  // índice dos clientes atuais (por código e por CNPJ) — pra casar sem varrer a tabela por linha
  type CliRow = { id: string; nome?: string | null; cnpj: string | null; codigo_erp: string; whatsapp: string; telefone: string; rep_codigo: string };
  const todos = (await c.env.DB.prepare("SELECT id, nome, cnpj, COALESCE(codigo_erp,'') AS codigo_erp, COALESCE(whatsapp,'') AS whatsapp, COALESCE(telefone,'') AS telefone, COALESCE(rep_codigo,'') AS rep_codigo FROM clientes").all<CliRow>().catch(() => ({ results: [] as CliRow[] }))).results;
  const porCnpj = new Map<string, CliRow>(), porCod = new Map<string, CliRow>();
  for (const cli of todos) { const d = soDig(cli.cnpj); if (d.length >= 11) porCnpj.set(d, cli); if (cli.codigo_erp) porCod.set(cli.codigo_erp.trim(), cli); }
  // Cadastro antigo (planilha) SEM CNPJ e SEM código: só dá para ligar ao Syntech pelo NOME exato, e só quando é o único com esse nome
  // (senão cria um duplicado). Nome normalizado (sem acento/caixa/pontuação).
  const nomeChave = (v: unknown) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
  const porNomeSemDoc = new Map<string, CliRow | null>();
  for (const cli of todos) {
    if (soDig(cli.cnpj).length >= 11 || cli.codigo_erp) continue;
    const k = nomeChave(cli.nome); if (!k) continue;
    porNomeSemDoc.set(k, porNomeSemDoc.has(k) ? null : cli);   // null = nome repetido → ambíguo, não liga
  }
  const nomesNoSyntech = new Map<string, number>();
  for (const r of lista) { const k = nomeChave(txt(r.nome) || txt(r.razao)); if (k) nomesNoSyntech.set(k, (nomesNoSyntech.get(k) || 0) + 1); }
  // Documentos dos REPRESENTANTES: quem é rep NÃO entra como cliente (mesmo que exista no Syntech).
  const repDocs = new Set<string>();
  try {
    const rd = (await c.env.DB.prepare("SELECT documento FROM representantes WHERE COALESCE(documento,'') <> ''").all<{ documento: string | null }>().catch(() => ({ results: [] as { documento: string | null }[] }))).results;
    for (const r of rd) { const d = soDig(r.documento); if (d.length >= 11) repDocs.add(d); }
  } catch { /* coluna pode nao existir ainda */ }
  const stmts: D1PreparedStatement[] = [];
  let criados = 0, atualizados = 0, casados = 0, pulados = 0;
  const feitos = new Set<string>();
  const cadastro = await prepararCadastroErp(c.env);
  for (const r of lista) {
    const nome = txt(r.nome) || txt(r.razao);
    if (!nome || ehClienteInterno(nome)) { pulados++; continue; }   // nomes internos não entram
    const cnpjD = soDig(r.cnpj);
    if (cnpjD.length >= 11 && repDocs.has(cnpjD)) { pulados++; continue; }   // é representante, não cliente
    const cod = txt(r.codigo) || txt(r.cod);
    const guia = txt(r.guia);
    const fone = soDig(r.fone) || soDig(r.telefone);
    const wpp = soDig(r.celular) || soDig(r.whatsapp) || fone;      // WhatsApp preferido = celular
    const kNome = nomeChave(nome);
    const alvo = (cod && porCod.get(cod)) || (cnpjD.length >= 11 ? porCnpj.get(cnpjD) : undefined)
      || ((cod || cnpjD.length >= 11) && nomesNoSyntech.get(kNome) === 1 ? (porNomeSemDoc.get(kNome) || undefined) : undefined);
    if (alvo) {
      if (feitos.has(alvo.id)) continue; feitos.add(alvo.id);
      casados++;
      const sets: string[] = [], binds: unknown[] = [];
      const ganhouCodigo = !alvo.codigo_erp && cod;
      const ganhouRep = !alvo.rep_codigo && guia && guia !== "0";
      if (ganhouCodigo) { sets.push("codigo_erp=?"); binds.push(cod); }
      if (ganhouRep) { sets.push("rep_codigo=?"); binds.push(guia); }
      // CNPJ/CPF vazio no sistema → preenche com o do Syntech (o pedido da loja exige CNPJ). Nunca troca um que já existe.
      if (soDig(alvo.cnpj).length < 11 && cnpjD.length >= 11 && !porCnpj.has(cnpjD)) { sets.push("cnpj=?"); binds.push(cnpjD); porCnpj.set(cnpjD, alvo); }
      // Ao ganhar código do Syntech ou representante, o cliente é real → APROVA (menos se recusado).
      if (ganhouCodigo || ganhouRep) sets.push("loja_status=CASE WHEN COALESCE(loja_status,'')='recusado' THEN loja_status ELSE 'aprovado' END");
      if (sets.length) { atualizados++; binds.push(alvo.id); stmts.push(c.env.DB.prepare(`UPDATE clientes SET ${sets.join(", ")} WHERE id=?`).bind(...binds)); }
      stmts.push(...cadastro(alvo.id, cod, r, { whatsapp: wpp, telefone: fone }));
    } else {
      criados++;
      // Veio do Syntech (tem código) → já entra APROVADO (não fica pendente na fila).
      const novoId = uid();
      stmts.push(c.env.DB.prepare(
        "INSERT INTO clientes (id, nome, fantasia, cnpj, cidade, uf, telefone, whatsapp, representante, codigo_erp, rep_codigo, origem, loja_status) VALUES (?,?,?,?,?,?,?,?,?,?,?, 'syntech', 'aprovado')"
      ).bind(novoId, nome, txt(r.fantasia) || null, cnpjD || null, txt(r.cidade) || null, txt(r.uf).toUpperCase().slice(0, 2) || null, fone || null, wpp || null, txt(r.representante) || null, cod || null, (guia && guia !== "0") ? guia : null));
      stmts.push(...cadastro(novoId, cod, r, { whatsapp: wpp, telefone: fone }));
    }
  }
  let aplicados = 0;
  const falhas: string[] = [];
  for (let i = 0; i < stmts.length; i += 50) {
    const parte = stmts.slice(i, i + 50);
    try { const res = await c.env.DB.batch(parte); for (const x of res) aplicados += (x.meta?.changes ?? 0); }
    catch {
      // um registro ruim derrubava o lote todo (500) e ninguém mais era atualizado: tenta um a um e pula só o que falha
      for (const st of parte) {
        try { const x = await st.run(); aplicados += (x.meta?.changes ?? 0); }
        catch (e) { if (falhas.length < 5) falhas.push(String((e as Error)?.message || e).slice(0, 120)); }
      }
    }
  }
  const totSyntech = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM clientes WHERE origem='syntech'").first<{ n: number }>().catch(() => null);
  return c.json({ ok: true, recebidos: lista.length, criados, atualizados, casados, pulados, aplicados, clientes_do_syntech: totSyntech?.n ?? 0, ...(falhas.length ? { falhas } : {}) });
});

// ── HISTÓRICO DE VENDAS FATURADAS (a ponte só LÊ no Syntech e manda o espelho pra cá) ──
integracao.post("/historico-vendas", async (c) => {
  if (!tokenPonteOk(c.env, c.req.header("X-Integracao-Token") || "")) return c.json({ error: "nao_autorizado" }, 401);
  const b = await c.req.json<{ pedidos?: VendaIn[]; completo?: boolean }>().catch(() => ({} as { pedidos?: VendaIn[]; completo?: boolean }));
  const pedidos = Array.isArray(b.pedidos) ? b.pedidos : [];
  if (pedidos.length > 500) return c.json({ error: "lote_grande" }, 413);
  return c.json({ ok: true, ...(await gravarVendas(c.env, pedidos, b.completo === true)) });
});
// Acompanhar a carga (só leitura, totais).
integracao.get("/historico-vendas-situacao", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  return c.json(await situacaoHistorico(c.env));
});

// ── LISTA os pedidos do ERP aguardando conferência ──────────────────────────────
integracao.get("/pendentes", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  // Cidade/UF e Representante vêm do CADASTRO do cliente (LEFT JOIN, só leitura — não altera
  // regra, integração nem movimentação). Representante: usa o vendedor do pedido quando houver
  // (pedido de rep); senão o representante do cadastro do cliente.
  const { results } = await c.env.DB.prepare(
    `SELECT p.id, p.numero_erp, p.cliente_nome, p.status, p.data_pedido, p.data_entrega, p.created_at,
            cl.cidade AS cidade, cl.uf AS uf,
            COALESCE(NULLIF(TRIM(COALESCE(p.vendedor,'')),''), NULLIF(TRIM(COALESCE(cl.representante,'')),'')) AS representante,
            (SELECT COUNT(*) FROM pedido_itens i WHERE i.pedido_id = p.id) AS linhas,
            (SELECT COALESCE(SUM(i.qtd),0) FROM pedido_itens i WHERE i.pedido_id = p.id) AS pecas,
            (SELECT CASE WHEN COUNT(*)>0 AND SUM(CASE WHEN UPPER(COALESCE(i.ref,'')) LIKE 'KT%' OR UPPER(COALESCE(i.ref,'')) LIKE 'ED%' OR UPPER(COALESCE(i.ref,'')) GLOB 'PE[0-9]*' THEN 0 ELSE 1 END)=0 THEN 1 ELSE 0 END FROM pedido_itens i WHERE i.pedido_id = p.id) AS so_pe,
            (SELECT CASE WHEN SUM(CASE WHEN UPPER(COALESCE(i.ref,'')) LIKE 'KT%' OR UPPER(COALESCE(i.ref,'')) LIKE 'ED%' OR UPPER(COALESCE(i.ref,'')) GLOB 'PE[0-9]*' THEN 1 ELSE 0 END)>0 THEN 1 ELSE 0 END FROM pedido_itens i WHERE i.pedido_id = p.id) AS tem_pe,
            (SELECT CASE WHEN SUM(CASE WHEN UPPER(COALESCE(i.ref,'')) LIKE 'KT%' OR UPPER(COALESCE(i.ref,'')) LIKE 'ED%' OR UPPER(COALESCE(i.ref,'')) GLOB 'PE[0-9]*' THEN 0 ELSE 1 END)>0 THEN 1 ELSE 0 END FROM pedido_itens i WHERE i.pedido_id = p.id) AS tem_prod,
            NOT EXISTS (SELECT 1 FROM pedidos x WHERE x.canal='loja_b2b' AND x.producao_numero = p.numero_erp) AS sem_catalogo
       FROM pedidos p
       LEFT JOIN clientes cl ON cl.id = p.cliente_id
      WHERE COALESCE(p.erp_integracao,0) = 1 AND p.status IN ('aguardando_aprovacao','aguardando_explosao')
      ORDER BY p.created_at DESC, p.numero_erp DESC`
  ).all();
  return c.json(results);
});

// EXCLUIR pedido do Syntech (SÓ ADMIN). Exclusão LOCAL: o pedido vira status 'excluido' (some de todas as telas),
// mas o registro FICA com o mesmo numero_erp — assim a porta de entrada (/pedido, idempotente por numero_erp) devolve
// "duplicado" se a ponte reenviar e o pedido nunca volta. NADA é alterado dentro do Syntech.
// Bloqueia se o pedido já tem produção, estoque/reserva, separação/expedição, romaneio ou faturamento.
integracao.post("/pendentes/excluir", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  if (!g.u.admin) return c.json({ error: "somente_admin" }, 403);
  const b = await c.req.json<{ ids?: string[] }>().catch(() => ({} as { ids?: string[] }));
  const ids = Array.from(new Set((Array.isArray(b.ids) ? b.ids : []).map((x) => String(x)).filter(Boolean))).slice(0, 200);
  if (!ids.length) return c.json({ error: "sem_ids" }, 400);
  const excluidos: string[] = [];
  const bloqueados: { id: string; numero: string | null; motivo: string }[] = [];
  const tem = async (sql: string, id: string) => { try { return !!(await c.env.DB.prepare(sql).bind(id).first()); } catch { return false; } };
  for (const id of ids) {
    const p = await c.env.DB.prepare("SELECT id, numero_erp, status, COALESCE(erp_integracao,0) AS erp, COALESCE(erp_sync_status,'') AS sync FROM pedidos WHERE id = ?")
      .bind(id).first<{ id: string; numero_erp: string | null; status: string | null; erp: number; sync: string }>();
    if (!p || !p.erp) { bloqueados.push({ id, numero: p?.numero_erp ?? null, motivo: "Não é um pedido do Syntech." }); continue; }
    let motivo = "";
    if (!["aguardando_aprovacao", "aguardando_explosao"].includes(String(p.status || ""))) motivo = "Já saiu da fila de conferência.";
    else if (await tem("SELECT 1 FROM producao WHERE pedido_id = ? LIMIT 1", id)) motivo = "Já tem produção.";
    else if (await tem("SELECT 1 FROM producao_eventos WHERE pedido_id = ? LIMIT 1", id)) motivo = "Já tem histórico de produção.";
    else if (await tem("SELECT 1 FROM material_mov WHERE pedido_id = ? LIMIT 1", id)) motivo = "Já tem movimento de estoque.";
    else if (await tem("SELECT 1 FROM erp_reserva WHERE pedido_id = ? LIMIT 1", id)) motivo = "Tem reserva de estoque.";
    else if (await tem("SELECT 1 FROM producao_op_estoque WHERE pedido_id = ? LIMIT 1", id)) motivo = "Já tem movimento de estoque.";
    else if (await tem("SELECT 1 FROM romaneios_costura WHERE pedido_id = ? LIMIT 1", id)) motivo = "Já tem romaneio.";
    else if (await tem("SELECT 1 FROM expedicao WHERE pedido_id = ? LIMIT 1", id)) motivo = "Já está na expedição/faturamento.";
    if (motivo) { bloqueados.push({ id, numero: p.numero_erp, motivo }); continue; }
    await stmtVoltaParaAprovacao(c.env, id).run(); // veio do catálogo → volta para "Aguardando aprovação"
    await c.env.DB.prepare("UPDATE pedidos SET status='excluido', excluido_em=datetime('now'), excluido_por=? WHERE id=? AND COALESCE(erp_integracao,0)=1 AND status IN ('aguardando_aprovacao','aguardando_explosao')")
      .bind(g.u.id, id).run();
    excluidos.push(id);
  }
  return c.json({ ok: true, excluidos, bloqueados });
});

// Troca a DATA DE ENTREGA de um pedido do Syntech (é só um dado/metadado — NÃO move o pedido,
// não aprova, não explode). O PCP pode ajustar na janela do pedido. Espera ISO (yyyy-mm-dd) ou vazio.
integracao.post("/pendentes/:id/data-entrega", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const body = await c.req.json<{ data_entrega?: string | null }>().catch(() => ({} as { data_entrega?: string | null }));
  const raw = (body.data_entrega ?? "").toString().trim();
  const d = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null; // só aceita ISO; qualquer outra coisa limpa
  await c.env.DB.prepare("UPDATE pedidos SET data_entrega = ? WHERE id = ? AND COALESCE(erp_integracao,0) = 1").bind(d, id).run();
  return c.json({ ok: true, data_entrega: d });
});

// Config "pcp_popup_usuarios": lista de IDs (separados por vírgula) que DEVEM ver o pop-up
// "Aprovar pedido no Syntech". VAZIA → quem é do setor Fiscal.
async function idsPopupPcp(env: Env): Promise<Set<string>> {
  try {
    const row = await env.DB.prepare("SELECT valor FROM config WHERE chave='pcp_popup_usuarios' LIMIT 1").first<{ valor: string | null }>();
    return new Set(String(row?.valor ?? "").split(",").map((s) => s.trim()).filter(Boolean));
  } catch { return new Set(); }
}

// Decide se ESTE usuário deve ver o pop-up do PCP. Com lista preenchida: só os escolhidos.
// Lista vazia: só quem tem o Fiscal como setor.
async function usuarioVePopupPcp(env: Env, u: { id: string }): Promise<boolean> {
  const alvo = await idsPopupPcp(env);
  if (alvo.size > 0) return alvo.has(u.id);
  return !!(await env.DB.prepare("SELECT 1 AS x FROM usuarios WHERE id=? AND setor_principal='fiscal'").bind(u.id).first());
}

// ETAPA 5 — POP-UP DO PCP: notificações de pedidos recém-chegados em "Para conferir" ainda não
// tratados (visto_em IS NULL). A tela do PCP consulta aqui e mostra o pop-up (sem recarregar).
integracao.get("/pcp-notificacoes", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  const vazio = { agora: new Date().toISOString(), notificacoes: [] as unknown[] };
  // INTERRUPTOR "pcp_popup_ativo": desligado (padrão) → não exibe nada (lista vazia). Não apaga
  // o que já existe no banco; só deixa de mostrar. Validação no SERVIDOR, não só na tela.
  if (!(await flagLigado(c.env, FLAG_PCP_POPUP))) return c.json(vazio);
  // SÓ AS PESSOAS ESCOLHIDAS (config "pcp_popup_usuarios") veem; vazio = padrão antigo.
  if (!(await usuarioVePopupPcp(c.env, u))) return c.json(vazio);
  const { results } = await c.env.DB.prepare(
    // Pedido do catálogo só avisa depois de FINALIZADO na Expedição (já no Fiscal). Os demais avisam ao chegar.
    "SELECT id, numero_erp, cliente_nome, vendedor, pecas, criado_em FROM pcp_notificacoes n WHERE visto_em IS NULL AND NOT EXISTS (" +
    "SELECT 1 FROM pedidos l WHERE l.canal='loja_b2b' AND l.producao_numero IS NOT NULL AND CAST(l.erp_numero AS REAL)=CAST(n.numero_erp AS REAL) AND NOT EXISTS (" +
    "SELECT 1 FROM pedidos p JOIN expedicao e ON e.pedido_id=p.id AND e.fase IN ('fiscal','transporte') WHERE COALESCE(p.erp_integracao,0)=1 AND (p.numero_erp=l.producao_numero OR EXISTS (SELECT 1 FROM pedido_itens i WHERE i.pedido_id=p.id AND i.origem=l.producao_numero)))" +
    ") ORDER BY criado_em DESC, rowid DESC LIMIT 20"
  ).all().catch(() => ({ results: [] as unknown[] }));
  return c.json({ agora: new Date().toISOString(), notificacoes: results || [] });
});
// Marca uma notificação como TRATADA (botão "Já vou aprovar") — não repete depois. Qualquer
// usuário que ESTEJA vendo o aviso pode marcar (ação de equipe sobre a mesma notificação).
integracao.post("/pcp-notificacoes/visto", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!(await usuarioVePopupPcp(c.env, u))) return c.json({ error: "sem_permissao", msg: "Só quem recebe este aviso pode dispensá-lo." }, 403);
  const b = await c.req.json().catch(() => ({})) as { id?: string; numero?: string | number };
  const id = String(b.id || "").trim();
  const numero = String(b.numero ?? "").trim();
  if (!id && !numero) return c.json({ error: "faltam_dados" }, 400);
  const campo = id ? "id=?" : "numero_erp=?";
  await c.env.DB.prepare(`UPDATE pcp_notificacoes SET visto_em=datetime('now'), visto_por=? WHERE ${campo} AND visto_em IS NULL`)
    .bind(u.nome || u.usuario || "", id || numero).run();
  return c.json({ ok: true });
});

// Lista básica de usuários (id + nome) para o seletor "quem recebe o aviso" na config.
// SEM senha/dados sensíveis. Só exige estar logado. Exclui bloqueados.
integracao.get("/usuarios-basico", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  const { results } = await c.env.DB.prepare(
    "SELECT id, nome, COALESCE(usuario,'') AS usuario, COALESCE(admin,0) AS admin FROM usuarios WHERE COALESCE(bloqueado,0)=0 ORDER BY nome"
  ).all<{ id: string; nome: string; usuario: string; admin: number }>().catch(() => ({ results: [] as { id: string; nome: string; usuario: string; admin: number }[] }));
  return c.json({ usuarios: (results || []).map((r) => ({ id: r.id, nome: r.nome, usuario: r.usuario, admin: !!r.admin })) });
});

// ETAPA 7 — RESERVAS PROTEGIDAS: pedidos da loja RECEBIDOS no Syntech ('enviado') que ainda
// seguram estoque. A reserva NÃO expira sozinha (regra aprovada) — enquanto a ponte não detectar
// cancelamentos de verdade, a única forma de soltar é a CONFERÊNCIA MANUAL abaixo (usuário
// autorizado + motivo + registro). Nunca libera automaticamente.
integracao.get("/reservas-protegidas", async (c) => {
  const g = await exigirFuncao(c, "pcp.liberar"); if ("erro" in g) return g.erro;
  const { results } = await c.env.DB.prepare(
    `SELECT p.id, p.erp_numero, p.cliente_nome, COALESCE(p.vendedor,'') AS vendedor, p.erp_sync_em,
            (SELECT COALESCE(SUM(qtd),0) FROM erp_reserva r WHERE r.pedido_id=p.id) AS pecas,
            (SELECT COUNT(*) FROM erp_reserva r WHERE r.pedido_id=p.id) AS linhas
       FROM pedidos p
      WHERE p.canal='loja_b2b' AND COALESCE(p.erp_sync_status,'')='enviado'
        AND EXISTS (SELECT 1 FROM erp_reserva r WHERE r.pedido_id=p.id)
      ORDER BY p.erp_sync_em DESC`
  ).all().catch(() => ({ results: [] as unknown[] }));
  return c.json({ agora: new Date().toISOString(), reservas: results || [] });
});
// Libera MANUALMENTE a reserva de um pedido recebido (conferência). Exige MOTIVO e registra no
// histórico. Só vale pra 'enviado' (recebido no Syntech). Não aprova/produz nada.
integracao.post("/reserva-liberar", async (c) => {
  const g = await exigirFuncao(c, "pcp.liberar"); if ("erro" in g) return g.erro;
  const b = await c.req.json().catch(() => ({})) as { pedido_id?: string; motivo?: string };
  const pid = String(b.pedido_id || "").trim();
  const motivo = String(b.motivo || "").trim();
  if (!pid || motivo.length < 3) return c.json({ error: "motivo_obrigatorio", msg: "Informe o motivo da liberação." }, 400);
  const ped = await c.env.DB.prepare("SELECT COALESCE(erp_sync_status,'') AS s, erp_numero FROM pedidos WHERE id=? AND canal='loja_b2b' LIMIT 1").bind(pid).first<{ s: string; erp_numero: number | null }>();
  if (!ped) return c.json({ error: "nao_encontrado" }, 404);
  if (ped.s !== "enviado") return c.json({ error: "nao_elegivel", msg: "Só pedidos recebidos no Syntech podem ter a reserva liberada manualmente." }, 409);
  const n = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM erp_reserva WHERE pedido_id=?").bind(pid).first<{ n: number }>();
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM erp_reserva WHERE pedido_id=?").bind(pid),
    c.env.DB.prepare("INSERT INTO reserva_historico (id, pedido_id, evento, telefone, detalhe) VALUES (?,?,?,?,?)")
      .bind(uid(), pid, "liberacao_manual", null, `nº ${ped.erp_numero ?? "—"} — liberado por ${g.u.nome}: ${motivo.slice(0, 400)}`),
  ]);
  return c.json({ ok: true, liberadas: Number(n?.n) || 0 });
});

// Itens de um pedido pendente (pra conferir antes de aprovar).
integracao.get("/pendentes/:id", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const ped = await c.env.DB.prepare(
    "SELECT id, numero_erp, cliente_nome, data_pedido, data_entrega FROM pedidos WHERE id = ? AND COALESCE(erp_integracao,0) = 1"
  ).bind(id).first();
  if (!ped) return c.json({ error: "nao_encontrado" }, 404);
  const { results: itens } = await c.env.DB.prepare(
    "SELECT produto, ref, cor_grade AS cor, tamanho, erp_tamanho, qtd, COALESCE(kit,0) AS kit, COALESCE(valor_unit,0) AS valor_unit FROM pedido_itens WHERE pedido_id = ? ORDER BY produto, tamanho"
  ).bind(id).all<{ ref: string | null; cor: string | null; erp_tamanho: string | null; qtd: number }>();
  const saldo = await saldoForaDeLinha(c.env, itens.map((i) => ({ ref: String(i.ref || ""), cor: i.cor || "", tam: i.erp_tamanho || "", qtd: Number(i.qtd) || 0 })));
  return c.json({ pedido: ped, itens: itens.map((i, n) => (saldo[n] === null ? i : { ...i, fora_de_linha: true, saldo_livre: saldo[n] })) });
});

// ── ACEITAR (segurar): pedido válido, FORA da produção, pra explodir depois ──────
// Fica numa fila de "aguardando explosão" — serve pra acumular pedidos pequenos e
// depois explodir vários juntos (render mais na tecelagem). Não gera cards ainda.
integracao.post("/pendentes/:id/aceitar", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const r = await c.env.DB.prepare(
    "UPDATE pedidos SET status = 'aguardando_explosao' WHERE id = ? AND COALESCE(erp_integracao,0) = 1 AND status = 'aguardando_aprovacao'"
  ).bind(id).run();
  return c.json({ ok: (r.meta?.changes ?? 0) > 0 });
});

// ── APROVAR/EXPLODIR: entra na produção. Vale pra pendente OU aceito (segurado). ──
integracao.post("/pendentes/:id/aprovar", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  // Escolha de envio da pronta entrega (tela de configuração do "Produzir"): junto/separado.
  const body = await c.req.json<{ entrega?: string }>().catch(() => ({} as { entrega?: string }));
  const entregaPe = body.entrega === "separado" ? "separado" : body.entrega === "junto" ? "junto" : null;
  if (entregaPe) await c.env.DB.prepare("UPDATE pedidos SET entrega_pe = ? WHERE id = ?").bind(entregaPe, id).run();
  // VENDA DA LOJA em "Pedidos Syntech": agora PODE ser aprovada/explodida. O roteamento segue a
  // REGRA DO CÓDIGO (CLAUDE.md 3.2): item kit (KT/ED → kit=1) vai pra SEPARAÇÃO; código sem sigla
  // (número) vai pra tecelagem. O kit NUNCA cai na tecelagem (blindagem do Celine) e o estoque não
  // baixa errado (kit não tem ficha de produção → consumo = 0). Por isso a trava antiga, que APAGAVA
  // a venda da fila, foi removida daqui.
  const r = await c.env.DB.prepare(
    "UPDATE pedidos SET status = 'novo', bloqueado = 1 WHERE id = ? AND COALESCE(erp_integracao,0) = 1 AND status IN ('aguardando_aprovacao','aguardando_explosao')"
  ).bind(id).run();
  const ok = (r.meta?.changes ?? 0) > 0;
  // Igual ao PDF: nasce bloqueado (PCP libera), cadastra produtos e baixa estoque.
  // A explosão/cards são gerados pelo garantirCards quando o quadro da produção carrega.
  if (ok) await posProcessar(c.env, id, { id: g.u.id, nome: g.u.nome });
  return c.json({ ok });
});

// ── APROVAR VÁRIOS JUNTOS (explosão consolidada / OP pai) ────────────────────────
// Junta vários pedidos do ERP numa OP só (código pai), pra render mais na tecelagem.
// Cada item guarda a ORIGEM (pedido + loja/cliente), então depois o sistema desmembra
// por pedido/loja (inclusive mesma empresa com CNPJs diferentes). Igual aos PDFs.
// PRÉVIA (não grava nada): confere se os pedidos ainda podem ser explodidos e diz o código-pai que a explosão vai ter,
// para as folhas já saírem com ele. A explosão só é CRIADA no "Finalizar" (aprovar-lote).
integracao.post("/aprovar-lote/previa", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ ids?: string[] }>().catch(() => ({} as { ids?: string[] }));
  const ids = Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === "string") : [];
  if (ids.length < 2) return c.json({ error: "selecione_dois_ou_mais" }, 400);
  const ph = ids.map(() => "?").join(",");
  const { results: peds } = await c.env.DB.prepare(
    `SELECT id FROM pedidos WHERE id IN (${ph}) AND COALESCE(erp_integracao,0) = 1 AND status IN ('aguardando_aprovacao','aguardando_explosao')`
  ).bind(...ids).all<{ id: string }>();
  if (peds.length < 2) return c.json({ error: "pedidos_nao_encontrados" }, 400);
  return c.json({ ok: true, codigo_pai: await proximoCodigoPai(c.env) });
});
integracao.post("/aprovar-lote", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ ids?: string[]; entregas?: Record<string, string>; codigo_pai?: string }>().catch(() => ({} as { ids?: string[]; entregas?: Record<string, string>; codigo_pai?: string }));
  const ids = Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === "string") : [];
  if (ids.length < 2) return c.json({ error: "selecione_dois_ou_mais" }, 400);
  const entregasEscolha = b.entregas && typeof b.entregas === "object" ? b.entregas : {};

  // VENDA DA LOJA no lote: também PODE ser juntada/explodida (roteamento pelo código — CLAUDE.md 3.2:
  // KT/ED → separação; número → tecelagem). A trava antiga que bloqueava o lote foi removida.

  const ph = ids.map(() => "?").join(",");
  const { results: peds } = await c.env.DB.prepare(
    `SELECT id, numero_erp, cliente_nome, data_pedido, data_entrega FROM pedidos
      WHERE id IN (${ph}) AND COALESCE(erp_integracao,0) = 1 AND status IN ('aguardando_aprovacao','aguardando_explosao')`
  ).bind(...ids).all<{ id: string; numero_erp: string; cliente_nome: string; data_pedido: string | null; data_entrega: string | null }>();
  if (peds.length < 2) return c.json({ error: "pedidos_nao_encontrados" }, 400);

  const { results: itens } = await c.env.DB.prepare(
    `SELECT pedido_id, produto, ref, cor_grade, tamanho, qtd, COALESCE(valor_unit,0) AS valor_unit FROM pedido_itens WHERE pedido_id IN (${ph}) ORDER BY produto, tamanho`
  ).bind(...ids).all<{ pedido_id: string; produto: string; ref: string | null; cor_grade: string | null; tamanho: string | null; qtd: number; valor_unit: number | null }>();

  const porId = new Map(peds.map((p) => [p.id, p]));
  const numeros = peds.map((p) => p.numero_erp).join(", ");
  const clientesDistintos = [...new Set(peds.map((p) => p.cliente_nome))];
  const clienteOP = clientesDistintos.length === 1 ? clientesDistintos[0] : "VÁRIOS CLIENTES";
  const dataPedido = peds.map((p) => p.data_pedido).filter(Boolean).sort()[0] || null;
  const dataEntrega = peds.map((p) => p.data_entrega).filter(Boolean).sort()[0] || null;
  // Usa o código que já saiu nas folhas impressas; se alguém já tomou esse número no meio tempo, pega o próximo.
  const livre = await proximoCodigoPai(c.env);
  const pedido = String(b.codigo_pai || "").replace(/\D/g, "").padStart(3, "0");
  let codigoPai = livre;
  if (/^\d{3}$/.test(pedido) && pedido !== "000") {
    const usado = await c.env.DB.prepare("SELECT 1 AS x FROM pedidos WHERE codigo_pai = ? OR codigo_pai = ? LIMIT 1").bind(pedido, "OP-" + pedido).first().catch(() => null);
    if (!usado) codigoPai = pedido;
  }

  // Envio da pronta entrega POR PEDIDO DE ORIGEM (tela de configuração do "Explodir"):
  // mapeia a escolha de cada pedido (por id) pro número de origem e guarda como JSON.
  const entregasPorOrigem: Record<string, string> = {};
  for (const p of peds) {
    const esc = entregasEscolha[p.id];
    if (esc === "separado" || esc === "junto") entregasPorOrigem[(p.numero_erp || "").trim()] = esc;
  }
  const entregasPeJson = Object.keys(entregasPorOrigem).length ? JSON.stringify(entregasPorOrigem) : null;
  // Padrão geral do pedido consolidado: separado se qualquer um escolheu separado.
  const entregaPeDefault = Object.values(entregasPorOrigem).includes("separado") ? "separado" : Object.keys(entregasPorOrigem).length ? "junto" : null;

  const novoId = uid();
  const stmts = [
    c.env.DB.prepare(
      `INSERT INTO pedidos (id, numero_erp, cliente_nome, codigo_pai, tipo, data_pedido, data_entrega, status, erp_integracao, bloqueado, entrega_pe, entregas_pe, created_at)
       VALUES (?, ?, ?, ?, 'pedido', ?, ?, 'novo', 1, 1, ?, ?, datetime('now'))`
    ).bind(novoId, numeros, clienteOP, codigoPai, dataPedido, dataEntrega, entregaPeDefault, entregasPeJson),
  ];
  for (const it of itens) {
    const org = porId.get(it.pedido_id);
    stmts.push(
      c.env.DB.prepare(
        "INSERT INTO pedido_itens (id, pedido_id, produto, ref, cor_grade, tamanho, qtd, valor_unit, parte, origem, origem_cliente) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'unico', ?, ?)"
      ).bind(uid(), novoId, it.produto, it.ref, it.cor_grade, it.tamanho, it.qtd, Number(it.valor_unit) || 0, org?.numero_erp || null, org?.cliente_nome || null)
    );
  }
  // Remove os pedidos individuais (viraram a OP consolidada).
  for (const id of ids) {
    stmts.push(c.env.DB.prepare("DELETE FROM pedido_itens WHERE pedido_id = ?").bind(id));
    stmts.push(c.env.DB.prepare("DELETE FROM pedidos WHERE id = ? AND COALESCE(erp_integracao,0) = 1 AND status IN ('aguardando_aprovacao','aguardando_explosao')").bind(id));
  }
  await c.env.DB.batch(stmts);
  await posProcessar(c.env, novoId, { id: g.u.id, nome: g.u.nome });
  return c.json({ ok: true, pedido_id: novoId, codigo_pai: codigoPai, pedidos: peds.length });
});

// ── DESFAZER EXPLOSÃO: volta os pedidos pra "A conferir" ─────────────────────────
// Reverte uma explosão/OP consolidada ENQUANTO ninguém começou a tecer (nenhum card iniciado).
// Devolve o estoque consumido (estorno exato), remove os cards e a OP, e recria cada pedido de
// ORIGEM de volta em "Pedidos Syntech" (status 'aguardando_aprovacao' = A conferir). Pros pedidos
// de VENDA DA LOJA, recria da FONTE (loja_b2b) via garantirConferenciaVenda — que agora só volta a
// funcionar porque a explosão foi apagada (fim do item 1). Serve pro teste (repetir sem criar pedido
// novo) e pra vida real (explodiu errado → desfaz). Idempotente o bastante: se nada der pra reverter,
// não quebra.
integracao.post("/explosao/:id/desfazer", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const ped = await c.env.DB.prepare(
    "SELECT id, codigo_pai FROM pedidos WHERE id=? AND COALESCE(erp_integracao,0)=1 LIMIT 1"
  ).bind(id).first<{ id: string; codigo_pai: string | null }>().catch(() => null);
  if (!ped) return c.json({ error: "nao_encontrado" }, 404);
  // Reversível só se NINGUÉM começou DE VERDADE (sem operador/início/fim). Não travar pelo status
  // 'fazendo'/'pronto' sozinho: os cards de SEPARAÇÃO (pronta entrega) já nascem assim, mesmo sem
  // ninguém ter mexido. O que marca trabalho real é operador/iniciado_em/finalizado_em.
  const iniciado = await c.env.DB.prepare(
    `SELECT 1 AS x FROM producao WHERE pedido_id=?
       AND (operador IS NOT NULL OR iniciado_em IS NOT NULL OR finalizado_em IS NOT NULL) LIMIT 1`
  ).bind(id).first().catch(() => null);
  if (iniciado) return c.json({ error: "ja_comecou" }, 409);
  // Guarda os itens (com a ORIGEM) pra reconstruir os pedidos individuais.
  const { results: itens } = await c.env.DB.prepare(
    "SELECT produto, ref, cor_grade, tamanho, qtd, origem, origem_cliente FROM pedido_itens WHERE pedido_id=? ORDER BY origem, rowid"
  ).bind(id).all<{ produto: string | null; ref: string | null; cor_grade: string | null; tamanho: string | null; qtd: number | null; origem: string | null; origem_cliente: string | null }>();
  // Devolve o estoque consumido (estorno exato, não dobra).
  await estornarPedido(c.env, id, { id: g.u.id, nome: g.u.nome }).catch(() => {});
  // PEDIDO ÚNICO (não é explosão — ex.: pronta entrega/misto produzido sozinho): tira os cards e
  // devolve ELE MESMO pra "A conferir" (sem apagar, é a mesma linha). Serve pros cards da Separação.
  const ehExplosao = !!ped.codigo_pai || itens.some((it) => (it.origem || "").trim());
  if (!ehExplosao) {
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM producao WHERE pedido_id=?").bind(id),
      c.env.DB.prepare("UPDATE pedidos SET status='aguardando_aprovacao', bloqueado=0, entrega_pe=NULL WHERE id=?").bind(id),
    ]);
    return c.json({ ok: true, voltaram: 1 });
  }
  // EXPLOSÃO: remove os cards + os itens + a própria OP consolidada (e recria as origens abaixo).
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM producao WHERE pedido_id=?").bind(id),
    c.env.DB.prepare("DELETE FROM pedido_itens WHERE pedido_id=?").bind(id),
    c.env.DB.prepare("DELETE FROM pedidos WHERE id=?").bind(id),
  ]);
  // 3) Recria cada pedido de ORIGEM de volta em "A conferir".
  const porOrigem = new Map<string, { cliente: string; itens: typeof itens }>();
  for (const it of itens) {
    const org = String(it.origem || "").trim();
    if (!org) continue;
    if (!porOrigem.has(org)) porOrigem.set(org, { cliente: it.origem_cliente || "", itens: [] });
    porOrigem.get(org)!.itens.push(it);
  }
  let voltaram = 0;
  for (const [org, info] of porOrigem) {
    // pedido do catálogo aprovado direto para a produção: recria com o mesmo número C…
    const daLoja = await c.env.DB.prepare("SELECT id FROM pedidos WHERE canal='loja_b2b' AND producao_numero=? LIMIT 1").bind(org).first<{ id: string }>().catch(() => null);
    if (daLoja?.id) { const s = await stmtsProducaoDaLoja(c.env, daLoja.id, org); if (s) { await c.env.DB.batch(s); voltaram++; continue; } }
    // VENDA DA LOJA: recria da FONTE (tem erp_tamanho/cod_cor/kit certinhos).
    const loja = await c.env.DB.prepare(
      "SELECT id FROM pedidos WHERE canal='loja_b2b' AND CAST(erp_numero AS TEXT)=CAST(? AS TEXT) LIMIT 1"
    ).bind(org).first<{ id: string }>().catch(() => null);
    if (loja?.id && (await garantirConferenciaVenda(c.env, loja.id).catch(() => false))) { voltaram++; continue; }
    // Já existe uma conferência com esse número (ex.: o próprio bug tinha recriado)? Não duplica.
    const jaTem = await c.env.DB.prepare(
      "SELECT 1 AS x FROM pedidos WHERE CAST(numero_erp AS TEXT)=CAST(? AS TEXT) AND COALESCE(erp_integracao,0)=1 LIMIT 1"
    ).bind(org).first().catch(() => null);
    if (jaTem) { voltaram++; continue; }
    // Pedido direto do Syntech (não-loja): reconstrói do que a explosão guardou.
    const confId = uid();
    const rec: D1PreparedStatement[] = [
      c.env.DB.prepare(
        "INSERT INTO pedidos (id, numero_erp, cliente_nome, tipo, status, erp_integracao, reposicao, bloqueado, created_at) VALUES (?,?,?, 'pedido', 'aguardando_aprovacao', 1, 0, 0, datetime('now'))"
      ).bind(confId, org, info.cliente),
    ];
    const kitsRec = await consumoDosKits(c.env);
    const foraLinha = new Set(await refsForaDeLinha(c.env));
    for (const it of info.itens) {
      const sigla = String(it.ref || "").trim().toUpperCase();
      const kit = foraLinha.has(sigla.toLowerCase()) || sigla.startsWith("KT") || sigla.startsWith("ED") || /^PE\d/.test(sigla) || kitTemReceita(kitsRec, sigla) ? 1 : 0;
      rec.push(c.env.DB.prepare(
        "INSERT INTO pedido_itens (id, pedido_id, produto, ref, cor_grade, tamanho, qtd, kit, parte) VALUES (?,?,?,?,?,?,?,?, 'unico')"
      ).bind(uid(), confId, it.produto, it.ref, it.cor_grade, it.tamanho, it.qtd, kit));
    }
    await c.env.DB.batch(rec);
    voltaram++;
  }
  return c.json({ ok: true, voltaram });
});

// ── ESTOQUE DE PRODUTOS (espelho do ERP) ────────────────────────────────────────
// A ponte manda o saldo (lido do Firebird). Guardamos e só EXIBIMOS. Read-only aqui.
// body: { itens: [{ produto, ref, cor, tamanho, saldo, unidade }], full?: boolean }

type EstoqueResumoLinha = { produto: string | null; ref: string | null; cor: string | null; tamanho: string | null; saldo: number; reservado: number; disponivel: number };

// Resolve o CÓDIGO do tamanho (ex.: "5K") para a MEDIDA real (ex.: "50 × 50"), lendo o cadastro
// da peça (erp_produtos.tamanhos). Devolve mapa "ref|cod(minúsculo)" → medida já formatada.
async function medidasDeRefs(env: Env, refsIn: string[]): Promise<Map<string, string>> {
  const refs = [...new Set(refsIn.map((r) => String(r || "").trim()).filter(Boolean))];
  const codToMed = new Map<string, string>();
  const fmtMed = (m: string) => m.replace(/(\d)\s*[x×X]\s*(\d)/g, "$1 × $2");
  for (let i = 0; i < refs.length; i += 100) {
    const lote = refs.slice(i, i + 100); const ph = lote.map(() => "?").join(",");
    const tr = ((await env.DB.prepare(`SELECT ref, tamanhos FROM erp_produtos WHERE ref IN (${ph})`).bind(...lote).all<{ ref: string; tamanhos: string | null }>().catch(() => ({ results: [] as { ref: string; tamanhos: string | null }[] }))).results) || [];
    for (const p of tr) {
      try { const a = JSON.parse(p.tamanhos || "[]"); if (Array.isArray(a)) for (const t of a) {
        const cod = String((t && (t.tamanho ?? t.codigo)) || "").trim().toLowerCase();
        const med = String((t && (t.medida ?? t.tamanho)) || "").trim();
        if (cod && med) codToMed.set(p.ref + "|" + cod, fmtMed(med));
      } } catch { /* tamanhos inválido → ignora */ }
    }
  }
  return codToMed;
}

integracao.post("/estoque", async (c) => {
  const recebido = (c.req.header("X-Integracao-Token") || "").trim();
  if (!tokenPonteOk(c.env, recebido)) return c.json({ error: "nao_autorizado" }, 401);

  type EstoqueIn = { produto?: string; ref?: string; cor?: string; tamanho?: string; saldo?: number | string; unidade?: string; producao?: number | string; pedido?: number | string; ped_compra?: number | string };
  const b = await c.req.json<{ itens?: EstoqueIn[]; full?: boolean; lote?: string; fim?: boolean }>().catch(() => ({} as { itens?: EstoqueIn[]; full?: boolean; lote?: string; fim?: boolean }));
  const itens: EstoqueIn[] = Array.isArray(b.itens) ? b.itens : [];
  const norm = (s: unknown) => String(s ?? "").trim();
  const lote = norm(b.lote) || null; // carimbo desta rodada de sincronização
  // Permite itens VAZIO só quando é o fim de uma rodada com lote → "Syntech sem nada" →
  // limpa o espelho inteiro (a ponte confirma que leu e não veio saldo nenhum).
  const limparTudo = itens.length === 0 && b.fim === true && !!lote;
  if (!itens.length && !limparTudo) return c.json({ error: "sem_itens" }, 400);

  const chaveDe = (ref: string, cor: string, tam: string) => `${ref}|${cor}|${tam}`.toLowerCase();
  const stmts = itens.map((it) => {
    const ref = norm(it.ref), cor = norm(it.cor), tam = norm(it.tamanho);
    const chave = chaveDe(ref, cor, tam);
    const prod = Math.max(0, Number(it.producao) || 0);     // em produção no Syntech (OP aberta)
    const ped = Math.max(0, Number(it.pedido) || 0);        // reservado em pedido de venda no Syntech
    const pcompra = Math.max(0, Number(it.ped_compra) || 0); // em compra no Syntech
    // O SALDO da procedure do Syntech já vem SOMADO com o Pedido de Compra que ainda não chegou. O que está na
    // prateleira é sem ele (conferido com a tela do Syntech). O pedido de venda continua descontado.
    const saldo = (Number(it.saldo) || 0) - pcompra;
    return c.env.DB.prepare(
      `INSERT INTO erp_estoque (chave, produto, ref, cor, tamanho, saldo, unidade, producao, pedido, ped_compra, lote, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(chave) DO UPDATE SET produto=excluded.produto, ref=excluded.ref, cor=excluded.cor,
         tamanho=excluded.tamanho, saldo=excluded.saldo, unidade=excluded.unidade,
         producao=excluded.producao, pedido=excluded.pedido, ped_compra=excluded.ped_compra,
         lote=excluded.lote, atualizado_em=datetime('now')`
    ).bind(chave, norm(it.produto) || null, ref || null, cor || null, tam || null, saldo, norm(it.unidade) || null, prod, ped, pcompra, lote);
  });
  if (stmts.length) await c.env.DB.batch(stmts);
  // FIM da rodada: apaga tudo que NÃO é deste lote (saldo que sumiu do Syntech) — assim o
  // espelho fica idêntico ao Syntech, sem estoque fantasma. Só varre se a rodada chegou
  // completa (fim=true) e com lote (senão não mexe, pra não apagar nada por engano).
  let removidos = 0;
  if (b.fim === true && lote) {
    const del = await c.env.DB.prepare("DELETE FROM erp_estoque WHERE lote IS NULL OR lote <> ?").bind(lote).run();
    removidos = (del.meta && (del.meta.changes as number)) || 0;
    // marca a hora desta sincronização e solta as reservas locais que o SALDO já reflete.
    await c.env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES ('estoque_sync_em', datetime('now'), datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=datetime('now'), atualizado_em=datetime('now')").run().catch(() => {});
    await limparReservasRefletidas(c.env).catch(() => 0);
    // 📸 FOTO DIÁRIA do saldo (histórico pra previsão de ruptura). Um registro por SKU por dia
    // (dia do Brasil, UTC-3); a última foto do dia vence. A ponte manda fim=true a cada ~2 min, então
    // só tiramos foto nova se a última do dia tiver mais de ~55 min (≈1/hora) — evita gastar escrita à toa.
    const ultimaFoto = await c.env.DB.prepare(
      "SELECT atualizado_em FROM erp_estoque_hist WHERE dia=date('now','-3 hours') ORDER BY atualizado_em DESC LIMIT 1"
    ).first<{ atualizado_em: string }>().catch(() => null);
    const precisaFoto = !ultimaFoto || (Date.now() - new Date(String(ultimaFoto.atualizado_em).replace(" ", "T") + "Z").getTime()) > 55 * 60 * 1000;
    if (precisaFoto) {
      await c.env.DB.prepare(
        `INSERT INTO erp_estoque_hist (dia, chave, ref, cor, tamanho, produto, saldo, atualizado_em)
           SELECT date('now','-3 hours'), chave, ref, cor, tamanho, produto, saldo, datetime('now') FROM erp_estoque WHERE true
         ON CONFLICT(dia, chave) DO UPDATE SET saldo=excluded.saldo, ref=excluded.ref, cor=excluded.cor,
           tamanho=excluded.tamanho, produto=excluded.produto, atualizado_em=excluded.atualizado_em`
      ).run().catch(() => {});
      // Poda o histórico antigo (mantém ~400 dias) pra não crescer sem limite.
      await c.env.DB.prepare("DELETE FROM erp_estoque_hist WHERE dia < date('now','-400 days')").run().catch(() => {});
    }
  }
  return c.json({ ok: true, n: stmts.length, removidos });
});

// LÊ o estoque espelhado (pra exibir). Filtro opcional ?ref= / ?busca=.
integracao.get("/estoque", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const ref = (c.req.query("ref") || "").trim();
  const busca = (c.req.query("busca") || "").trim().toLowerCase();
  let sql = "SELECT produto, ref, cor, tamanho, saldo, unidade, COALESCE(producao,0) AS producao, COALESCE(pedido,0) AS pedido, COALESCE(ped_compra,0) AS ped_compra, atualizado_em FROM erp_estoque";
  const cond: string[] = [], binds: unknown[] = [];
  if (ref) { cond.push("ref = ?"); binds.push(ref); }
  if (busca) { cond.push("(lower(produto) LIKE ? OR lower(ref) LIKE ?)"); binds.push(`%${busca}%`, `%${busca}%`); }
  if (cond.length) sql += " WHERE " + cond.join(" AND ");
  sql += " ORDER BY ref, produto, cor, tamanho LIMIT 1000";
  const { results } = await c.env.DB.prepare(sql).bind(...binds).all();
  // Enriquece cada linha com a MEDIDA real (ex.: "50 × 50") — o Syntech guarda o estoque pelo
  // CÓDIGO do tamanho (ex.: "5K"), que é por peça. O cadastro da peça (erp_produtos.tamanhos)
  // tem código→medida; resolvo aqui pra a tela mostrar a medida, não o código cru.
  const rows = (results || []) as { produto?: string | null; ref?: string | null; cor?: string | null; tamanho?: string | null; saldo?: number; unidade?: string | null; producao?: number; atualizado_em?: string }[];
  const refs = [...new Set(rows.map((r) => String(r.ref || "").trim()).filter(Boolean))];
  const codToMed = new Map<string, string>(); // "ref|cod(lower)" -> medida
  const nomeDaRef = new Map<string, string>(); // a coluna "produto" do espelho às vezes traz só o código
  for (let i = 0; i < refs.length; i += 100) {
    const lote = refs.slice(i, i + 100); const ph = lote.map(() => "?").join(",");
    const tr = ((await c.env.DB.prepare(`SELECT ref, nome, tamanhos FROM erp_produtos WHERE ref IN (${ph})`).bind(...lote).all<{ ref: string; nome: string | null; tamanhos: string | null }>().catch(() => ({ results: [] as { ref: string; nome: string | null; tamanhos: string | null }[] }))).results) || [];
    for (const p of tr) {
      if (p.nome) nomeDaRef.set(p.ref, String(p.nome).trim());
      try { const a = JSON.parse(p.tamanhos || "[]"); if (Array.isArray(a)) for (const t of a) {
        const cod = String((t && (t.tamanho ?? t.codigo)) || "").trim().toLowerCase();
        const med = String((t && (t.medida ?? t.tamanho)) || "").trim();
        if (cod && med) codToMed.set(p.ref + "|" + cod, med);
      } } catch { /* tamanhos inválido → ignora */ }
    }
  }
  const fmtMed = (m: string) => m.replace(/(\d)\s*[x×X]\s*(\d)/g, "$1 × $2");
  // RESERVADO por peça (ref|cor|tam) pelos pedidos ATIVOS → disponível = saldo − reservado.
  // Uma query só (as reservas ativas são poucas); casa pela MESMA chave do espelho.
  const resMap = new Map<string, number>();
  const resRows = ((await c.env.DB.prepare(
    `SELECT lower(rv.ref) AS ref, lower(COALESCE(rv.cor,'')) AS cor, COALESCE(rv.tamanho,'') AS tam, COALESCE(SUM(rv.qtd),0) AS q
       FROM erp_reserva rv JOIN pedidos p ON p.id = rv.pedido_id
      WHERE ${FILTRO_RESERVA_ATIVA} GROUP BY 1,2,3`
  ).all<{ ref: string; cor: string; tam: string; q: number }>().catch(() => ({ results: [] as { ref: string; cor: string; tam: string; q: number }[] }))).results) || [];
  for (const r of resRows) resMap.set(`${r.ref}|${String(r.cor).toLowerCase()}|${r.tam}`, Number(r.q) || 0);
  const out = rows.map((r) => {
    const cod = String(r.tamanho || "").trim();
    const med = codToMed.get(String(r.ref || "") + "|" + cod.toLowerCase());
    const saldo = Number(r.saldo) || 0;
    const reservado = resMap.get(`${String(r.ref || "").toLowerCase()}|${String(r.cor || "").toLowerCase()}|${cod}`) || 0;
    return { ...r, nome: nomeDaRef.get(String(r.ref || "").trim()) || null, codigo_tamanho: cod || null, medida: med ? fmtMed(med) : null, reservado, disponivel: Math.max(0, saldo - reservado) };
  });
  // ?completo=1 → inclui TODOS os kits (KT…) e Edição Limitada (ED…) CADASTRADOS: cada cor × tamanho do cadastro
  // que ainda não tem saldo no espelho aparece com 0 (assim cor nova lançada no Syntech já aparece na grade).
  // Só na visão completa (sem filtro de ref/busca), pra não poluir outras telas.
  if ((c.req.query("completo") || "") === "1" && !ref && !busca) {
    const chave = (r: unknown, co: unknown, t: unknown) => [r, co, t].map((x) => String(x ?? "").trim().toLowerCase()).join("|");
    const presentes = new Set(out.map((r) => String(r.ref || "").trim().toLowerCase()).filter(Boolean));
    const celulas = new Set(out.map((r) => chave(r.ref, r.cor, r.tamanho)));
    const regs = ((await c.env.DB.prepare(
      "SELECT ref, nome, cores, tamanhos FROM erp_produtos WHERE COALESCE(inativo,0)=0 AND (UPPER(COALESCE(ref,'')) LIKE 'KT%' OR UPPER(COALESCE(ref,'')) GLOB 'ED[0-9]*' OR UPPER(COALESCE(ref,'')) GLOB 'PE[0-9]*') ORDER BY nome"
    ).all<{ ref: string; nome: string | null; cores: string | null; tamanhos: string | null }>().catch(() => ({ results: [] as { ref: string; nome: string | null; cores: string | null; tamanhos: string | null }[] }))).results) || [];
    const lista = (j: string | null): Record<string, unknown>[] => { try { const a = JSON.parse(j || "[]"); return Array.isArray(a) ? a : []; } catch { return []; } };
    const cad = await carregarCores(c.env); // regra única de cor (src/cores-kit)
    for (const p of regs) {
      const rref = String(p.ref || "").trim();
      if (!rref) continue;
      const base = { produto: p.nome || rref, nome: p.nome || null, ref: rref, saldo: 0, unidade: null, producao: 0, pedido: 0, ped_compra: 0, atualizado_em: "", reservado: 0, disponivel: 0 };
      let pos = 0;
      for (const co of cad.de(rref)) for (const t of lista(p.tamanhos)) {
        const cor = String(co.nome ?? "").trim(), cod = String(t.tamanho ?? t.codigo ?? "").trim(), med = String(t.medida ?? cod).trim();
        if (!cor || !cod) continue;
        pos++;
        if (!celulas.has(chave(rref, cor, cod))) { celulas.add(chave(rref, cor, cod)); out.push({ ...base, cor, tamanho: cod, codigo_tamanho: cod, medida: med ? fmtMed(med) : null }); }
      }
      if (!pos && !presentes.has(rref.toLowerCase())) out.push({ ...base, cor: null, tamanho: null, codigo_tamanho: null, medida: null });
    }
  }
  return c.json(out);
});

// RESUMO/INTELIGÊNCIA do estoque: contagens certas sobre o espelho INTEIRO (sem o LIMIT da lista)
// + as listas de RUPTURA (sem disponível) e de ESTOQUE BAIXO. disponível = saldo − reservado.
// ?baixo=N define o limiar de "estoque baixo" (padrão 5) — enquanto não houver mínimo por produto (Etapa 2).
integracao.get("/estoque-resumo", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const baixo = Math.max(0, Number(c.req.query("baixo") || "5") || 5);
  // CTE: cada SKU do espelho com o seu reservado (pedidos ativos) e o disponível.
  const comDisp = (extra: string, ...binds: unknown[]) => c.env.DB.prepare(
    `WITH res AS (
       SELECT lower(rv.ref) AS ref, lower(COALESCE(rv.cor,'')) AS cor, COALESCE(rv.tamanho,'') AS tam, COALESCE(SUM(rv.qtd),0) AS q
         FROM erp_reserva rv JOIN pedidos p ON p.id = rv.pedido_id
        WHERE ${FILTRO_RESERVA_ATIVA} GROUP BY 1,2,3),
     e AS (
       SELECT e.produto, e.ref, e.cor, e.tamanho, e.saldo,
              COALESCE(r.q,0) AS reservado,
              MAX(0, e.saldo - COALESCE(r.q,0)) AS disponivel
         FROM erp_estoque e
         LEFT JOIN res r ON r.ref=lower(e.ref) AND r.cor=lower(COALESCE(e.cor,'')) AND r.tam=COALESCE(e.tamanho,''))
     ${extra}`
  ).bind(...binds);
  const tot = await comDisp(
    `SELECT COUNT(*) AS skus, COUNT(DISTINCT ref) AS refs, COALESCE(SUM(saldo),0) AS pecas,
            SUM(CASE WHEN disponivel<=0 THEN 1 ELSE 0 END) AS sem_disponivel,
            SUM(CASE WHEN disponivel<=0 AND reservado>0 THEN 1 ELSE 0 END) AS ruptura_com_demanda,
            SUM(CASE WHEN disponivel>0 AND disponivel<=? THEN 1 ELSE 0 END) AS baixos
       FROM e`, baixo
  ).first<{ skus: number; refs: number; pecas: number; sem_disponivel: number; ruptura_com_demanda: number; baixos: number }>().catch(() => null);
  const rupturas = ((await comDisp(
    "SELECT produto, ref, cor, tamanho, saldo, reservado, disponivel FROM e WHERE disponivel<=0 AND reservado>0 ORDER BY reservado DESC LIMIT 200"
  ).all<EstoqueResumoLinha>().catch(() => ({ results: [] as EstoqueResumoLinha[] }))).results) || [];
  const baixos = ((await comDisp(
    "SELECT produto, ref, cor, tamanho, saldo, reservado, disponivel FROM e WHERE disponivel>0 AND disponivel<=? ORDER BY disponivel ASC, reservado DESC LIMIT 200", baixo
  ).all<EstoqueResumoLinha>().catch(() => ({ results: [] as EstoqueResumoLinha[] }))).results) || [];
  // Enriquece a MEDIDA (código→medida) só das refs listadas — poucas.
  const medMap = await medidasDeRefs(c.env, [...rupturas, ...baixos].map((r) => String(r.ref || "")));
  const enriquecer = (arr: EstoqueResumoLinha[]) => arr.map((r) => {
    const cod = String(r.tamanho || "").trim();
    return { ...r, codigo_tamanho: cod || null, medida: medMap.get(String(r.ref || "") + "|" + cod.toLowerCase()) || null };
  });
  return c.json({
    totais: tot || { skus: 0, refs: 0, pecas: 0, sem_disponivel: 0, ruptura_com_demanda: 0, baixos: 0 },
    limiar_baixo: baixo,
    rupturas: enriquecer(rupturas),
    baixos: enriquecer(baixos),
  });
});

// NECESSIDADE DE PRODUÇÃO (Pronta Entrega): kits montados + avulsos, por cor, com disponível,
// mínimo e status (zerado/abaixo). Ordenado do mais crítico pro menos (fila automática).
integracao.get("/producao-necessidade", async (c) => {
  const g = await exigirFuncao(c, "reposicao.consultar"); if ("erro" in g) return g.erro;
  const todos = c.req.query("todos") === "1"; // ?todos=1 traz também os que estão OK
  const [todas, ops, fora] = await Promise.all([necessidadeProducao(c.env), listarOpsAbertas(c.env), refsForaDeLinha(c.env)]);
  const foraLinha = new Set(fora);
  const unidades = todas.filter((u) => !foraLinha.has(u.ref.toLowerCase())); // fora de linha nunca é sugerido
  // "precisa produzir" = falta algo, ainda não tem OP aberta (nossa) E não está em produção no Syntech.
  const precisa = (u: UnidadePEl) => u.status !== "ok" && !u.op_aberta && (u.em_producao || 0) <= 0;
  const emProd = (u: UnidadePEl) => u.op_aberta || (u.em_producao || 0) > 0; // em produção (nossa OP OU Syntech)
  const resumo = {
    zerado_pedido: unidades.filter((u) => u.status === "zerado_pedido" && !emProd(u)).length,
    zerado: unidades.filter((u) => u.status === "zerado" && !emProd(u)).length,
    abaixo: unidades.filter((u) => u.status === "abaixo" && !emProd(u)).length,
    em_producao: ops.length, // nossas OPs abertas (fila de kit + buscador por produto/tamanho)
    em_producao_erp: unidades.filter((u) => (u.em_producao || 0) > 0).length, // unidades em produção no Syntech
    ok: unidades.filter((u) => u.status === "ok" && !emProd(u)).length,
    kits: new Set(unidades.filter((u) => u.tipo === "kit").map((u) => u.ref)).size,
    avulsos: new Set(unidades.filter((u) => u.tipo === "avulso").map((u) => u.ref)).size,
  };
  // fila = o que precisa produzir (sem OP nossa e sem OP no Syntech). ops = nossas OPs na esteira.
  const fila = unidades.filter((u) => todos ? (precisa(u) || u.status === "ok") : precisa(u));
  // em produção no Syntech (coluna PRODUCAO) e SEM OP nossa — pra mostrar "já está sendo produzido lá".
  const producao_erp = unidades.filter((u) => (u.em_producao || 0) > 0 && !u.op_aberta);
  return c.json({ resumo, unidades: fila, ops, producao_erp });
});
// Tipo local só pra tipar o filtro acima (espelha UnidadePE do loja-estoque).
type UnidadePEl = { status: string; op_aberta: boolean; tipo: string; ref: string; em_producao: number };

// ESTOQUE DE PRODUTOS ACABADOS + REPOSIÇÃO: lista COMPLETA (todo kit/avulso de pronta entrega, por
// cor) com saldo/reservado/disponível/em-produção/mínimo/ideal/necessidade — pra a página agrupar
// por modelo. Inclui a data da última sincronização do Syntech e se está desatualizada.
integracao.get("/estoque-reposicao", async (c) => {
  const g = await exigirFuncao(c, "reposicao.consultar"); if ("erro" in g) return g.erro;
  const foraLinha = new Set(await refsForaDeLinha(c.env));
  // fora de linha continua mostrando o saldo, sem pedir reposição
  const unidades = (await necessidadeProducao(c.env)).map((u) => (foraLinha.has(u.ref.toLowerCase()) ? { ...u, falta: 0, necessidade: 0, status: "ok" as const } : u));
  const syncRow = await c.env.DB.prepare("SELECT valor FROM config WHERE chave='estoque_sync_em'").first<{ valor: string }>().catch(() => null);
  const syncEm = syncRow?.valor || null;
  let desatualizado = true; let minutos: number | null = null;
  if (syncEm) {
    const t = new Date(String(syncEm).replace(" ", "T") + (String(syncEm).includes("Z") ? "" : "Z")).getTime();
    minutos = Math.max(0, Math.round((Date.now() - t) / 60000));
    desatualizado = minutos > 30; // mais de 30 min sem sincronizar = dados velhos (trava aprovação na etapa 2)
  }
  const limRow = await c.env.DB.prepare("SELECT valor FROM config WHERE chave='reposicao_limite_pecas'").first<{ valor: string }>().catch(() => null);
  const limite = Math.max(0, Math.round(Number(limRow?.valor) || 0)) || 50; // 0/sem config = 50 peças (padrão)
  return c.json({ unidades, sync: { em: syncEm, minutos, desatualizado }, limite, agora: new Date().toISOString() });
});

// Salva o LIMITE de peças por ordem de reposição (pra ordens pequenas). 0 = sem limite.
integracao.post("/reposicao-limite", async (c) => {
  const g = await exigirFuncao(c, "reposicao.sugestao"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ limite?: number | string }>().catch(() => ({} as { limite?: number | string }));
  const limite = Math.max(0, Math.round(Number(b.limite) || 0));
  await c.env.DB.prepare(
    "INSERT INTO config (chave, valor, atualizado_em) VALUES ('reposicao_limite_pecas', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')"
  ).bind(String(limite)).run();
  return c.json({ ok: true, limite });
});

// APROVAÇÃO HUMANA da reposição: cria as OPs de estoque (reposicao=1, BLOQUEADAS no PCP) pela
// esteira existente — uma por item aprovado. Exige a permissão específica "estoque.aprovar_reposicao".
// Bloqueia se o estoque estiver desatualizado (>30 min). Anti-duplicata (pula item com OP já aberta).
// Registra quem/quando/quanto em reposicao_aprovacoes. NÃO grava no Syntech (só depois de fabricado).
integracao.post("/reposicao-aprovar", async (c) => {
  const g = await exigirFuncao(c, "estoque.aprovar_reposicao"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ itens?: { ref?: string; cor?: string; tamanho?: string; tipo?: string; modelo?: string; qtd?: number | string }[] }>().catch(() => ({} as { itens?: { ref?: string; cor?: string; tamanho?: string; tipo?: string; modelo?: string; qtd?: number | string }[] }));
  const itens = (b.itens || []).map((it) => ({
    ref: String(it.ref ?? "").trim(), cor: String(it.cor ?? "").trim(), tamanho: String(it.tamanho ?? "").trim(),
    tipo: it.tipo === "avulso" ? "avulso" : "kit", modelo: String(it.modelo ?? it.ref ?? "").trim(), qtd: Math.max(0, Math.round(Number(it.qtd) || 0)),
  })).filter((it) => it.ref && it.cor && it.qtd > 0);
  if (!itens.length) return c.json({ error: "sem_itens" }, 400);
  // TRAVA: não aprova com dados desatualizados (mais de 30 min sem sincronizar o Syntech).
  const syncRow = await c.env.DB.prepare("SELECT valor FROM config WHERE chave='estoque_sync_em'").first<{ valor: string }>().catch(() => null);
  if (!syncRow?.valor) return c.json({ error: "sem_sincronizacao" }, 409);
  const tSync = new Date(String(syncRow.valor).replace(" ", "T") + (String(syncRow.valor).includes("Z") ? "" : "Z")).getTime();
  if ((Date.now() - tSync) / 60000 > 30) return c.json({ error: "dados_desatualizados" }, 409);
  const usuario = ("u" in g && g.u ? (g.u as { nome?: string }).nome : "") || "";
  const usuarioId = ("u" in g && g.u ? (g.u as { id?: string }).id : "") || "";
  const especial = await travaForaDeLinha(c.env, { id: usuarioId, nome: usuario }, itens.map((i) => i.ref), (b as { autorizar_producao_especial?: boolean }).autorizar_producao_especial === true);
  if ("recusa" in especial) return c.json(especial.recusa, 409);
  const feitos: { ref: string; cor: string; tamanho: string; tipo: string; modelo: string; qtd: number; numero: string }[] = [];
  let puladas = 0;
  for (const it of itens) {
    const existe = await c.env.DB.prepare(
      `SELECT o.id FROM producao_op_estoque o JOIN pedidos ped ON ped.id=o.pedido_id
        WHERE o.concluida_em IS NULL AND lower(o.ref)=lower(?) AND lower(o.cor)=lower(?) AND lower(COALESCE(o.tamanho,''))=lower(?)
          AND COALESCE(ped.status,'') NOT IN ('cancelado','recusado') LIMIT 1`
    ).bind(it.ref, it.cor, it.tamanho).first<{ id: string }>().catch(() => null);
    if (existe) { puladas++; continue; }
    const pedidoId = uid();
    const numero = "OP-" + pedidoId.slice(0, 6).toUpperCase();
    const desc = `${it.modelo} ${it.cor}${it.tamanho ? " " + it.tamanho : ""} × ${it.qtd}`;
    try { await c.env.DB.batch([
      ...travaDoItem(c.env, it.ref, it.cor, it.tamanho),
      c.env.DB.prepare(
        `INSERT INTO pedidos (id, numero_erp, cliente_nome, tipo, reposicao, data_pedido, observacao, status, bloqueado)
         VALUES (?, ?, 'PRODUÇÃO ESTOQUE', 'auto', 1, date('now'), ?, 'novo', 1)`
      ).bind(pedidoId, numero, [`Reposição aprovada por ${usuario || "equipe"} — ${desc}`, especial.nota].filter(Boolean).join(" ")),
      c.env.DB.prepare(
        `INSERT INTO pedido_itens (id, pedido_id, produto, ref, cor_grade, tamanho, qtd, parte, kit, valor_unit)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'kit', 1, 0)`
      ).bind(uid(), pedidoId, it.modelo, it.ref, it.cor, it.tamanho || null, it.qtd),
      c.env.DB.prepare(
        `INSERT INTO producao_op_estoque (id, ref, cor, tamanho, tipo, modelo, pedido_id, qtd, criado_em, criado_por)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?)`
      ).bind(uid(), it.ref, it.cor.toLowerCase(), it.tamanho || null, it.tipo, it.modelo, pedidoId, it.qtd, usuario),
    ]); } catch (e) {
      if (String(e).includes("chaves_operacao")) { puladas++; continue; }
      throw e;
    }
    feitos.push({ ...it, numero });
  }
  const totalPecas = feitos.reduce((s, x) => s + x.qtd, 0);
  await c.env.DB.prepare(
    `INSERT INTO reposicao_aprovacoes (id, criado_em, usuario, usuario_id, total_pecas, ops_criadas, itens_json)
     VALUES (?, datetime('now'), ?, ?, ?, ?, ?)`
  ).bind(uid(), usuario, usuarioId, totalPecas, feitos.length, JSON.stringify(feitos)).run();
  return c.json({ ok: true, criadas: feitos.length, puladas, total_pecas: totalPecas, ops: feitos });
});

// CRIA a ORDEM DE PRODUÇÃO (estoque) de uma unidade: um pedido de reposição (reposicao=1)
// que entra na esteira Tecelagem→Corte→Revisão, igual às reposições que a fábrica já produz.
// NÃO grava no Syntech (isso é a Etapa 4). Recusa se já houver OP aberta pra o mesmo modelo+cor.
integracao.post("/producao-op", async (c) => {
  const g = await exigirFuncao(c, "reposicao.nova"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ ref?: string; cor?: string; tamanho?: string; tipo?: string; modelo?: string; qtd?: number | string }>().catch(() => ({} as { ref?: string; cor?: string; tamanho?: string; tipo?: string; modelo?: string; qtd?: number | string }));
  const ref = String(b.ref ?? "").trim();
  const cor = String(b.cor ?? "").trim();
  const tamanho = String(b.tamanho ?? "").trim();
  const tipo = b.tipo === "avulso" ? "avulso" : "kit";
  const modelo = String(b.modelo ?? ref).trim();
  const qtd = Math.max(1, Math.round(Number(b.qtd) || 0));
  if (!ref || !cor) return c.json({ error: "ref_cor_obrigatorios" }, 400);
  if (!qtd) return c.json({ error: "qtd_invalida" }, 400);
  // já tem OP aberta pra esse modelo+cor+tamanho?
  const existe = await c.env.DB.prepare(
    `SELECT o.id, COALESCE(ped.numero_erp,'') AS numero FROM producao_op_estoque o JOIN pedidos ped ON ped.id=o.pedido_id
      WHERE o.concluida_em IS NULL AND lower(o.ref)=lower(?) AND lower(o.cor)=lower(?) AND lower(COALESCE(o.tamanho,''))=lower(?)
        AND COALESCE(ped.status,'') NOT IN ('cancelado','recusado') LIMIT 1`
  ).bind(ref, cor, tamanho).first<{ id: string; numero: string }>().catch(() => null);
  if (existe) return c.json({ error: "op_ja_aberta", numero: existe.numero }, 409);
  const pedidoId = uid();
  const numero = "OP-" + pedidoId.slice(0, 6).toUpperCase();
  const usuario = ("u" in g && g.u ? (g.u as { nome?: string }).nome : "") || "";
  const especial = await travaForaDeLinha(c.env, { id: ("u" in g && g.u ? (g.u as { id?: string }).id : "") || "", nome: usuario }, [ref], (b as { autorizar_producao_especial?: boolean }).autorizar_producao_especial === true);
  if ("recusa" in especial) return c.json(especial.recusa, 409);
  const desc = `${modelo} ${cor}${tamanho ? " " + tamanho : ""} × ${qtd}`;
  try { await c.env.DB.batch([
    ...travaDoItem(c.env, ref, cor, tamanho),
    c.env.DB.prepare(
      // bloqueado=1: a OP NASCE travada no PCP (igual pedido de cliente) — o PCP libera pra produzir.
      `INSERT INTO pedidos (id, numero_erp, cliente_nome, tipo, reposicao, data_pedido, observacao, status, bloqueado)
       VALUES (?, ?, 'PRODUÇÃO ESTOQUE', 'auto', 1, date('now'), ?, 'novo', 1)`
    ).bind(pedidoId, numero, [`Ordem de produção p/ estoque — ${desc}`, especial.nota].filter(Boolean).join(" ")),
    c.env.DB.prepare(
      `INSERT INTO pedido_itens (id, pedido_id, produto, ref, cor_grade, tamanho, qtd, parte, kit, valor_unit)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'kit', 1, 0)`
    ).bind(uid(), pedidoId, modelo, ref, cor, tamanho || null, qtd),
    c.env.DB.prepare(
      `INSERT INTO producao_op_estoque (id, ref, cor, tamanho, tipo, modelo, pedido_id, qtd, criado_em, criado_por)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?)`
    ).bind(uid(), ref, cor.toLowerCase(), tamanho || null, tipo, modelo, pedidoId, qtd, usuario),
  ]); } catch (e) {
    if (String(e).includes("chaves_operacao")) return c.json({ error: "op_ja_aberta" }, 409);
    throw e;
  }
  return c.json({ ok: true, pedido_id: pedidoId, numero });
});

// CANCELA uma OP de estoque ainda não iniciada (apaga o pedido de reposição + cards intocados).
integracao.post("/producao-op-cancelar", async (c) => {
  const g = await exigirFuncao(c, "reposicao.nova"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ id?: string; motivo?: string; confirmar?: string }>().catch(() => ({} as { id?: string; motivo?: string; confirmar?: string }));
  const id = String(b.id ?? "").trim();
  if (!id) return c.json({ error: "id_obrigatorio" }, 400);
  const op = await c.env.DB.prepare(
    "SELECT id, pedido_id FROM producao_op_estoque WHERE concluida_em IS NULL AND id=? LIMIT 1"
  ).bind(id).first<{ id: string; pedido_id: string }>().catch(() => null);
  if (!op) return c.json({ error: "op_nao_encontrada" }, 404);
  // só cancela se a produção ainda não começou (nenhum card com operador/início)
  const comecou = await c.env.DB.prepare(
    "SELECT 1 FROM producao WHERE pedido_id=? AND (operador IS NOT NULL OR iniciado_em IS NOT NULL OR finalizado_em IS NOT NULL) LIMIT 1"
  ).bind(op.pedido_id).first().catch(() => null);
  if (comecou) return c.json({ error: "op_ja_em_producao", msg: "A produção já começou — cancele pela esteira." }, 409);
  const trava = await liberarReposicao(c.env, op.pedido_id, g.u, b);
  if (!trava.ok) return c.json(trava.body, trava.status);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM producao WHERE pedido_id=?").bind(op.pedido_id),
    c.env.DB.prepare("DELETE FROM pedido_itens WHERE pedido_id=?").bind(op.pedido_id),
    c.env.DB.prepare("DELETE FROM pedidos WHERE id=?").bind(op.pedido_id),
  ]);
  return c.json({ ok: true });
});

// EXCLUIR de vez uma OP de estoque (inclusive se já tiver começado) — pra limpar OPs de TESTE.
// Diferente do cancelar: não checa se a produção começou. Apaga pedido + itens + cards + a OP.
integracao.post("/producao-op-excluir", async (c) => {
  const g = await exigirFuncao(c, "reposicao.nova"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ id?: string; motivo?: string; confirmar?: string }>().catch(() => ({} as { id?: string; motivo?: string; confirmar?: string }));
  const id = String(b.id ?? "").trim();
  if (!id) return c.json({ error: "id_obrigatorio" }, 400);
  const op = await c.env.DB.prepare("SELECT id, pedido_id FROM producao_op_estoque WHERE id=? LIMIT 1").bind(id).first<{ id: string; pedido_id: string }>().catch(() => null);
  if (!op) return c.json({ error: "op_nao_encontrada" }, 404);
  const trava = await liberarReposicao(c.env, op.pedido_id, g.u, b);
  if (!trava.ok) return c.json(trava.body, trava.status);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM producao WHERE pedido_id=?").bind(op.pedido_id),
    c.env.DB.prepare("DELETE FROM pedido_itens WHERE pedido_id=?").bind(op.pedido_id),
    c.env.DB.prepare("DELETE FROM pedidos WHERE id=?").bind(op.pedido_id),
  ]);
  return c.json({ ok: true });
});

// Define/atualiza o ESTOQUE MÍNIMO de um modelo+cor (gatilho do "precisa produzir").
// minimo <= 0 remove o mínimo (volta a só alertar quando zerar).
integracao.post("/estoque-min", async (c) => {
  const g = await exigirFuncao(c, "reposicao.minimos"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ ref?: string; cor?: string; minimo?: number | string; ideal?: number | string }>().catch(() => ({} as { ref?: string; cor?: string; minimo?: number | string; ideal?: number | string }));
  const ref = String(b.ref ?? "").trim();
  const cor = String(b.cor ?? "").trim().toLowerCase();
  if (!ref || !cor) return c.json({ error: "ref_cor_obrigatorios" }, 400);
  // O front edita MÍNIMO e IDEAL separadamente — então só sobrescreve o campo que VEIO no corpo.
  const temMin = b.minimo !== undefined && b.minimo !== null && String(b.minimo) !== "";
  const temIdeal = b.ideal !== undefined && b.ideal !== null && String(b.ideal) !== "";
  const minimo = Math.max(0, Math.round(Number(b.minimo) || 0));
  const ideal = Math.max(0, Math.round(Number(b.ideal) || 0));
  await c.env.DB.prepare(
    `INSERT INTO estoque_min (ref, cor, minimo, ideal, atualizado_em) VALUES (?, ?, ?, ?, datetime('now'))
     ON CONFLICT(ref, cor) DO UPDATE SET minimo=${temMin ? "excluded.minimo" : "minimo"}, ideal=${temIdeal ? "excluded.ideal" : "ideal"}, atualizado_em=datetime('now')`
  ).bind(ref, cor, temMin ? minimo : 0, temIdeal ? ideal : 0).run();
  // Se mínimo E ideal zeraram, remove (volta a só alertar quando faltar).
  await c.env.DB.prepare("DELETE FROM estoque_min WHERE ref=? AND cor=? AND COALESCE(minimo,0)<=0 AND COALESCE(ideal,0)<=0").bind(ref, cor).run();
  const row = await c.env.DB.prepare("SELECT COALESCE(minimo,0) AS minimo, COALESCE(ideal,0) AS ideal FROM estoque_min WHERE ref=? AND cor=?").bind(ref, cor).first<{ minimo: number; ideal: number }>();
  return c.json({ ok: true, minimo: row?.minimo ?? 0, ideal: row?.ideal ?? 0, removido: !row });
});

// ── BAIXA DE ESTOQUE (ajuste/saída) ──────────────────────────────────────────
// Tirar uma peça do estoque por perda/defeito/brinde etc. A baixa NÃO mexe no espelho
// (o Syntech é o dono); ela nasce como um PEDIDO (canal='baixa') pro cliente interno de
// AJUSTE — mesmo encanamento do pedido de venda — e, ao faturar sem cobrança no Syntech,
// o saldo cai e a ponte traz. ANTES de aceitar, confere os CARRINHOS/pedidos ativos
// (reserva atômica): nunca baixa uma peça que já está reservada em carrinho/pedido —
// é o que impede o oversell (o medo do gestor). O envio ao Syntech só liga quando o
// cliente de AJUSTE estiver configurado (documento), senão a baixa fica retida (local),
// segurando a peça, até configurar.

// Documento do cliente de AJUSTE (só dígitos) + nome, lidos da config.
async function baixaClienteCfg(env: Env): Promise<{ doc: string; nome: string; cod: string; configurado: boolean }> {
  const get = async (k: string) => ((await env.DB.prepare("SELECT valor FROM config WHERE chave=?").bind(k).first<{ valor: string | null }>().catch(() => null))?.valor || "").trim();
  const doc = (await get("baixa_cliente_doc")).replace(/\D/g, "");
  const nome = (await get("baixa_cliente_nome")) || "AJUSTE DE ESTOQUE";
  const cod = await get("baixa_cliente_cod");
  return { doc, nome, cod, configurado: doc.length >= 11 };
}

// GET/POST do cliente de ajuste (documento/nome/código ERP).
integracao.get("/baixa-config", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const cli = await baixaClienteCfg(c.env);
  return c.json({ doc: cli.doc, nome: cli.nome, cod: cli.cod, configurado: cli.configurado });
});
integracao.post("/baixa-config", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ doc?: string; nome?: string; cod?: string }>().catch(() => ({} as { doc?: string; nome?: string; cod?: string }));
  const doc = String(b.doc ?? "").replace(/\D/g, "").slice(0, 14);
  const nome = String(b.nome ?? "").trim().slice(0, 80) || "AJUSTE DE ESTOQUE";
  const cod = String(b.cod ?? "").trim().slice(0, 20);
  const up = (k: string, v: string) => c.env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES (?, ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')").bind(k, v);
  await c.env.DB.batch([up("baixa_cliente_doc", doc), up("baixa_cliente_nome", nome), up("baixa_cliente_cod", cod)]);
  return c.json({ ok: true, configurado: doc.length >= 11 });
});

// Lista as peças do estoque (saldo + reservado + livre) pra escolher o que baixar, e as baixas recentes.
integracao.get("/estoque-baixa-lista", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const q = (c.req.query("q") || "").trim().toLowerCase();
  // reservado ativo por peça (carrinhos/pedidos) — a mesma conta da trava.
  const resMap = new Map<string, number>();
  for (const r of (((await c.env.DB.prepare(
    `SELECT lower(rv.ref) AS ref, lower(COALESCE(rv.cor,'')) AS cor, COALESCE(rv.tamanho,'') AS tam, COALESCE(SUM(rv.qtd),0) AS q
       FROM erp_reserva rv JOIN pedidos p ON p.id=rv.pedido_id WHERE ${FILTRO_RESERVA_ATIVA} GROUP BY 1,2,3`
  ).all<{ ref: string; cor: string; tam: string; q: number }>().catch(() => ({ results: [] as { ref: string; cor: string; tam: string; q: number }[] }))).results) || [])) resMap.set(`${r.ref}|${String(r.cor).toLowerCase()}|${r.tam}`, Number(r.q) || 0);
  const est = (((await c.env.DB.prepare(
    `SELECT e.ref, COALESCE(p.nome, e.produto, e.ref) AS nome, e.cor, e.tamanho, COALESCE(e.saldo,0) AS saldo, p.tamanhos
       FROM erp_estoque e LEFT JOIN erp_produtos p ON p.ref = e.ref
      WHERE COALESCE(e.saldo,0) > 0 ORDER BY nome, e.cor, e.tamanho`
  ).all<{ ref: string; nome: string; cor: string | null; tamanho: string | null; saldo: number; tamanhos: string | null }>().catch(() => ({ results: [] as { ref: string; nome: string; cor: string | null; tamanho: string | null; saldo: number; tamanhos: string | null }[] }))).results) || []);
  // traduz o CÓDIGO do tamanho (ex.: "5K") pra MEDIDA real (ex.: "55×35") pelo cadastro da peça.
  const medidaDe = (tamanhosJson: string | null, cod: string): string => {
    if (!cod) return "";
    try {
      const arr = tamanhosJson ? JSON.parse(tamanhosJson) : [];
      if (Array.isArray(arr)) {
        const hit = arr.find((x: { tamanho?: string; medida?: string }) => String(x?.tamanho || "").trim().toLowerCase() === cod.toLowerCase());
        const m = hit && hit.medida ? String(hit.medida).trim() : "";
        if (/\d\s*[x×]\s*\d/i.test(m)) return m.replace(/x/gi, "×").replace(/\s+/g, "");
      }
    } catch { /* sem medida */ }
    return "";
  };
  const itens = est.map((e) => {
    const ref = (e.ref || "").trim(); const cor = (e.cor || "").trim(); const tam = (e.tamanho || "").trim();
    const reservado = resMap.get(`${ref.toLowerCase()}|${cor.toLowerCase()}|${tam}`) || 0;
    const livre = Math.max(0, (Number(e.saldo) || 0) - reservado);
    const medida = medidaDe(e.tamanhos, tam);
    return { ref, nome: String(e.nome || ref), cor, tamanho: tam, medida, saldo: Number(e.saldo) || 0, reservado, livre };
  }).filter((x) => !q || `${x.nome} ${x.ref} ${x.cor} ${x.tamanho} ${x.medida}`.toLowerCase().includes(q));
  // baixas recentes (canal='baixa')
  const baixas = (((await c.env.DB.prepare(
    `SELECT p.id, p.numero_erp AS numero, p.observacao AS motivo, p.created_at, COALESCE(p.erp_sync_status,'pendente') AS status, p.erp_numero, p.erp_sync_erro,
            (SELECT COALESCE(SUM(qtd),0) FROM pedido_itens WHERE pedido_id=p.id) AS qtd,
            (SELECT COALESCE(produto,ref) FROM pedido_itens WHERE pedido_id=p.id LIMIT 1) AS produto,
            (SELECT cor_grade FROM pedido_itens WHERE pedido_id=p.id LIMIT 1) AS cor,
            (SELECT tamanho FROM pedido_itens WHERE pedido_id=p.id LIMIT 1) AS tamanho
       FROM pedidos p WHERE p.canal='baixa' ORDER BY p.created_at DESC LIMIT 40`
  ).all<{ id: string; numero: string | null; motivo: string | null; created_at: string | null; status: string; erp_numero: number | null; erp_sync_erro: string | null; qtd: number; produto: string | null; cor: string | null; tamanho: string | null }>().catch(() => ({ results: [] as { id: string; numero: string | null; motivo: string | null; created_at: string | null; status: string; erp_numero: number | null; erp_sync_erro: string | null; qtd: number; produto: string | null; cor: string | null; tamanho: string | null }[] }))).results) || []);
  const cli = await baixaClienteCfg(c.env);
  return c.json({ itens, baixas, cliente: { nome: cli.nome, configurado: cli.configurado } });
});

// Dá baixa de uma peça. Confere a disponibilidade (saldo − reservas ativas) ATOMICAMENTE:
// recusa se a peça estiver em carrinho/pedido. Cria o pedido de baixa (cliente AJUSTE).
integracao.post("/estoque-baixa", async (c) => {
  const feita = await jaExecutada(c); if (feita) return feita;
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ ref?: string; cor?: string; tamanho?: string; qtd?: number | string; motivo?: string; produto?: string }>().catch(() => ({} as { ref?: string; cor?: string; tamanho?: string; qtd?: number | string; motivo?: string; produto?: string }));
  const ref = String(b.ref ?? "").trim();
  const cor = String(b.cor ?? "").trim();
  const tamanho = String(b.tamanho ?? "").trim();
  const qtd = Math.max(1, Math.round(Number(b.qtd) || 0));
  const motivo = String(b.motivo ?? "").trim().slice(0, 200);
  const produto = String(b.produto ?? ref).trim();
  if (!ref || !cor) return c.json({ error: "ref_cor_obrigatorios" }, 400);
  if (!qtd) return c.json({ error: "qtd_invalida" }, 400);
  if (!motivo) return c.json({ error: "motivo_obrigatorio", msg: "Diga o motivo da baixa (ex.: perda, defeito, brinde)." }, 400);
  // disponibilidade AGORA = saldo − reservas ativas de outros pedidos
  const saldoRow = await c.env.DB.prepare(
    "SELECT COALESCE(SUM(saldo),0) AS s FROM erp_estoque WHERE lower(ref)=lower(?) AND lower(COALESCE(cor,''))=lower(?) AND COALESCE(tamanho,'')=?"
  ).bind(ref, cor, tamanho).first<{ s: number }>().catch(() => null);
  const saldo = Number(saldoRow?.s) || 0;
  const resRow = await c.env.DB.prepare(
    `SELECT COALESCE(SUM(rv.qtd),0) AS q FROM erp_reserva rv JOIN pedidos p ON p.id=rv.pedido_id
      WHERE lower(rv.ref)=lower(?) AND lower(COALESCE(rv.cor,''))=lower(?) AND COALESCE(rv.tamanho,'')=? AND ${FILTRO_RESERVA_ATIVA}`
  ).bind(ref, cor, tamanho).first<{ q: number }>().catch(() => null);
  const reservado = Number(resRow?.q) || 0;
  const livre = Math.max(0, saldo - reservado);
  if (qtd > livre) return c.json({ error: "sem_estoque", msg: `Só dá pra baixar ${livre} agora (saldo ${saldo} − ${reservado} reservada(s) em carrinho/pedido).`, livre, saldo, reservado }, 409);
  // resolve o código da cor (CORES.NUMERO) pelo cadastro — best-effort (pro envio ao Syntech)
  let codCor: number | null = null;
  try {
    codCor = (await carregarCores(c.env)).codigo(ref, cor);
  } catch { /* cod_cor fica null; resolvido depois */ }
  const cli = await baixaClienteCfg(c.env);
  const pedidoId = uid();
  const numero = "BX-" + pedidoId.slice(0, 6).toUpperCase();
  const usuario = ("u" in g && g.u ? (g.u as { nome?: string }).nome : "") || "";
  const obs = `Baixa de estoque — ${motivo}${usuario ? " (por " + usuario + ")" : ""}`;
  // ATÔMICO: pedido + item + reserva CONDICIONAL (só grava se couber no disponível, reavaliado
  // dentro do batch). Se dois lançamentos disputarem a última peça, o 2º não grava a reserva.
  const stmts = [
    c.env.DB.prepare(
      // reposicao=1: marca "NÃO é venda de cliente" (mesmo flag que os relatórios de venda já
      // excluem com reposicao=0). A baixa não cria card de produção nem producao_op_estoque,
      // então não aparece na esteira nem no "precisa produzir" — fica inerte fora do canal 'baixa'.
      `INSERT INTO pedidos (id, numero_erp, canal, cliente_nome, cliente_cnpj, tipo, reposicao, data_pedido, observacao, status, bloqueado, erp_sync_status, erp_liberado)
       VALUES (?, ?, 'baixa', ?, ?, 'baixa', 1, date('now'), ?, 'novo', 0, 'pendente', 1)`
    ).bind(pedidoId, numero, cli.nome, cli.configurado ? cli.doc : null, obs),
    c.env.DB.prepare(
      `INSERT INTO pedido_itens (id, pedido_id, produto, ref, cor_grade, cod_cor, tamanho, erp_tamanho, qtd, parte, kit, valor_unit)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'baixa', 0, 0)`
    ).bind(uid(), pedidoId, produto, ref, cor, codCor, tamanho || null, tamanho || null, qtd),
    c.env.DB.prepare(
      // baixa_saldo_ref = saldo ANTES da baixa; usado pra soltar a reserva quando o Syntech refletir.
      `INSERT INTO erp_reserva (id, pedido_id, ref, cor, tamanho, qtd, baixa_saldo_ref)
         SELECT ?,?,?,?,?,?,?
          WHERE ? <= (
            (SELECT COALESCE(SUM(saldo),0) FROM erp_estoque WHERE lower(ref)=lower(?) AND lower(COALESCE(cor,''))=lower(?) AND COALESCE(tamanho,'')=?)
            - (SELECT COALESCE(SUM(rv.qtd),0) FROM erp_reserva rv JOIN pedidos p ON p.id=rv.pedido_id
                WHERE lower(rv.ref)=lower(?) AND lower(COALESCE(rv.cor,''))=lower(?) AND COALESCE(rv.tamanho,'')=? AND rv.pedido_id<>? AND ${FILTRO_RESERVA_ATIVA})
          )`
    ).bind(uid(), pedidoId, ref, cor || null, tamanho || null, qtd, saldo, qtd, ref, cor, tamanho, ref, cor, tamanho, pedidoId),
  ];
  const resposta = { ok: true, pedido_id: pedidoId, numero, enviaSyntech: cli.configurado };
  return movimentarUmaVez(c, { ref, cor, tamanho, qtd, motivo }, stmts, resposta, async () => {
    // confere se a reserva pegou (a condicional pode ter barrado numa corrida)
    const got = await c.env.DB.prepare("SELECT COALESCE(SUM(qtd),0) AS q FROM erp_reserva WHERE pedido_id=?").bind(pedidoId).first<{ q: number }>().catch(() => null);
    if ((Number(got?.q) || 0) >= qtd) return;
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM erp_reserva WHERE pedido_id=?").bind(pedidoId),
      c.env.DB.prepare("DELETE FROM pedido_itens WHERE pedido_id=?").bind(pedidoId),
      c.env.DB.prepare("DELETE FROM pedidos WHERE id=?").bind(pedidoId),
    ]);
    return c.json({ error: "sem_estoque", msg: "A peça acabou de ser reservada em outro pedido. Tente de novo.", livre: Math.max(0, livre - qtd) }, 409);
  });
});

// Cancela/desfaz uma baixa e DEVOLVE a peça (solta a reserva). Funciona em qualquer status —
// inclusive 'enviado' (gravada no Syntech), porque o "Baixar" do Syntech na verdade CANCELA o
// pedido lá, então a baixa pode nunca ter saído do estoque. Isso é SÓ do nosso lado: se a peça
// realmente saiu do Syntech (faturada), confira lá antes. Devolve o status pra tela avisar.
integracao.post("/estoque-baixa-cancelar", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ id?: string }>().catch(() => ({} as { id?: string }));
  const id = String(b.id ?? "").trim();
  if (!id) return c.json({ error: "id_obrigatorio" }, 400);
  const p = await c.env.DB.prepare("SELECT COALESCE(erp_sync_status,'pendente') AS s FROM pedidos WHERE id=? AND canal='baixa' LIMIT 1").bind(id).first<{ s: string }>().catch(() => null);
  if (!p) return c.json({ error: "baixa_nao_encontrada" }, 404);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM erp_reserva WHERE pedido_id=?").bind(id),
    c.env.DB.prepare("DELETE FROM pedido_itens WHERE pedido_id=?").bind(id),
    c.env.DB.prepare("DELETE FROM pedidos WHERE id=? AND canal='baixa'").bind(id),
  ]);
  return c.json({ ok: true, era: p.s });
});

// LIMPAR TODAS as baixas (solta todas as reservas de baixa de uma vez) — pra devolver o estoque
// quando as baixas de teste ficaram "fantasmas" (o Syntech cancelou/não baixou). Só do nosso lado.
integracao.post("/estoque-baixa-limpar-tudo", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const n = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM pedidos WHERE canal='baixa'").first<{ n: number }>().catch(() => ({ n: 0 }));
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM erp_reserva WHERE pedido_id IN (SELECT id FROM pedidos WHERE canal='baixa')"),
    c.env.DB.prepare("DELETE FROM pedido_itens WHERE pedido_id IN (SELECT id FROM pedidos WHERE canal='baixa')"),
    c.env.DB.prepare("DELETE FROM pedidos WHERE canal='baixa'"),
  ]);
  return c.json({ ok: true, removidas: Number(n?.n) || 0 });
});

// VISÃO GERAL do estoque (dashboard/relatório): peças e valor a preço de ATACADO POR TAMANHO
// (erp_produtos.tamanhos[].atacado), só dos saldos POSITIVOS. Saldos negativos (venda/saída sem
// entrada lançada) ficam FORA do valor e vêm numa lista à parte. Quebra: Kits (KT) × Edição
// Limitada (ED) × Outros. Só leitura — não altera nada.
integracao.get("/estoque-visao", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  type Est = { ref: string | null; cor: string | null; tamanho: string | null; saldo: number | null; produto: string | null; pedido: number | null };
  const est = ((await c.env.DB.prepare("SELECT ref, cor, tamanho, saldo, produto, pedido FROM erp_estoque").all<Est>().catch(() => ({ results: [] as Est[] }))).results) || [];
  const prods = ((await c.env.DB.prepare("SELECT ref, nome, preco_atacado, tamanhos FROM erp_produtos").all<{ ref: string; nome: string | null; preco_atacado: number | null; tamanhos: string | null }>().catch(() => ({ results: [] as { ref: string; nome: string | null; preco_atacado: number | null; tamanhos: string | null }[] }))).results) || [];
  const pm = new Map<string, { nome: string | null; base: number; tam: Map<string, number> }>();
  for (const p of prods) {
    const tam = new Map<string, number>();
    try { const a = JSON.parse(p.tamanhos || "[]"); if (Array.isArray(a)) for (const t of a) { const k = String(t?.tamanho ?? "").trim(); const v = Number(t?.atacado) || 0; if (k && v > 0) tam.set(k, v); } } catch { /* sem tamanhos */ }
    pm.set(p.ref, { nome: p.nome, base: Number(p.preco_atacado) || 0, tam });
  }
  const precoDe = (ref: string, tamanho: string | null) => { const p = pm.get(ref); if (!p) return 0; return p.tam.get(String(tamanho ?? "").trim()) || p.base || 0; };
  const catDe = (ref: string) => (/^KT/i.test(ref) ? "Kits (KT)" : /^ED\d/i.test(ref) ? "Edição Limitada (ED)" : "Outros");
  const tot = { pecas: 0, valor: 0, skus: 0, produtos: 0, zerados: 0 };
  const refs = new Set<string>();
  const cats = new Map<string, { categoria: string; pecas: number; valor: number; refs: Set<string> }>();
  const porRef = new Map<string, { ref: string; nome: string; pecas: number; valor: number }>();
  const neg = { linhas: 0, pecas: 0, itens: [] as { ref: string; produto: string; cor: string; tamanho: string; saldo: number; pedido: number }[] };
  for (const e of est) {
    const ref = String(e.ref || "").trim(); const saldo = Number(e.saldo) || 0;
    if (!ref) continue;
    if (saldo < 0) { neg.linhas++; neg.pecas += saldo; neg.itens.push({ ref, produto: String(e.produto || pm.get(ref)?.nome || ref), cor: String(e.cor || ""), tamanho: String(e.tamanho || ""), saldo, pedido: Number(e.pedido) || 0 }); continue; }
    if (saldo === 0) { tot.zerados++; continue; }
    const valor = saldo * precoDe(ref, e.tamanho);
    tot.pecas += saldo; tot.valor += valor; tot.skus++; refs.add(ref);
    const cn = catDe(ref); const ct = cats.get(cn) || { categoria: cn, pecas: 0, valor: 0, refs: new Set<string>() };
    ct.pecas += saldo; ct.valor += valor; ct.refs.add(ref); cats.set(cn, ct);
    const pr = porRef.get(ref) || { ref, nome: String(pm.get(ref)?.nome || e.produto || ref), pecas: 0, valor: 0 };
    pr.pecas += saldo; pr.valor += valor; porRef.set(ref, pr);
  }
  tot.produtos = refs.size;
  neg.itens.sort((a, b) => a.saldo - b.saldo);
  const sync = await c.env.DB.prepare("SELECT valor FROM config WHERE chave='estoque_sync_em'").first<{ valor: string | null }>().catch(() => null);
  return c.json({
    totais: tot,
    categorias: [...cats.values()].map((x) => ({ categoria: x.categoria, pecas: x.pecas, valor: x.valor, produtos: x.refs.size })).sort((a, b) => b.valor - a.valor),
    top_produtos: [...porRef.values()].sort((a, b) => b.valor - a.valor).slice(0, 15),
    negativos: { linhas: neg.linhas, pecas: neg.pecas, itens: neg.itens.slice(0, 80) },
    sync_em: sync?.valor || null,
    base_preco: "atacado por tamanho",
  });
});

// BUSCA de produtos (pro seletor "Criar OP de qualquer produto"): devolve os produtos que
// casam a busca, cada um com suas CORES e TAMANHOS (código + medida). Fonte: cadastro do ERP.
integracao.get("/produtos-busca", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const q = (c.req.query("q") || "").trim().toLowerCase();
  if (q.length < 2) return c.json({ produtos: [] });
  const { results } = await c.env.DB.prepare(
    "SELECT ref, nome, cores, tamanhos FROM erp_produtos WHERE COALESCE(inativo,0)=0 AND (lower(nome) LIKE ? OR lower(ref) LIKE ?) ORDER BY nome LIMIT 40"
  ).bind(`%${q}%`, `%${q}%`).all<{ ref: string; nome: string | null; cores: string | null; tamanhos: string | null }>().catch(() => ({ results: [] as { ref: string; nome: string | null; cores: string | null; tamanhos: string | null }[] }));
  const fmtMed = (m: string) => m.replace(/(\d)\s*[x×X]\s*(\d)/g, "$1 × $2");
  const cad = await carregarCores(c.env);
  const produtos = (results || []).map((p) => {
    const cores = cad.de(p.ref).map((x) => String(x.nome || "").trim()).filter(Boolean);
    let tamanhos: { codigo: string; medida: string }[] = [];
    try { const a = JSON.parse(p.tamanhos || "[]"); if (Array.isArray(a)) tamanhos = a.map((t) => {
      const codigo = String((t && (t.tamanho ?? t.codigo)) || (typeof t === "string" ? t : "")).trim();
      const medida = fmtMed(String((t && (t.medida ?? t.tamanho)) || (typeof t === "string" ? t : "")).trim());
      return { codigo, medida };
    }).filter((t) => t.codigo || t.medida); } catch { /* vazio */ }
    return { ref: p.ref, nome: p.nome || p.ref, cores: [...new Set(cores)], tamanhos };
  });
  return c.json({ produtos });
});

// ── INVENTÁRIO (contagem física × sistema, com divergências e motivos) ──────────────
function motivoProvavel(dif: number, reservado: number): string {
  if (!dif) return "";
  if (dif < 0) {
    const base = "Falta física — venda/saída não lançada, perda ou erro de contagem";
    return reservado > 0 ? `${base} · há ${reservado} reservado em pedidos (confira se já saiu)` : base;
  }
  return "Sobra física — produção/entrada não lançada, devolução ou erro de contagem";
}
// Lista as rodadas de inventário.
integracao.get("/inventario", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const { results } = await c.env.DB.prepare(
    `SELECT i.id, i.nome, i.criado_em, i.criado_por, i.fechado_em,
            (SELECT COUNT(*) FROM inventario_item it WHERE it.inventario_id=i.id AND it.contado IS NOT NULL) AS contados,
            (SELECT COUNT(*) FROM inventario_item it WHERE it.inventario_id=i.id AND it.contado IS NOT NULL AND it.contado <> COALESCE(it.sistema,0)) AS divergentes
       FROM inventario i ORDER BY i.criado_em DESC LIMIT 50`
  ).all().catch(() => ({ results: [] }));
  return c.json({ inventarios: results || [] });
});
// Cria uma rodada de inventário.
integracao.post("/inventario", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ nome?: string }>().catch(() => ({} as { nome?: string }));
  const id = uid();
  const usuario = ("u" in g && g.u ? (g.u as { nome?: string }).nome : "") || "";
  const nome = String(b.nome ?? "").trim() || `Inventário ${new Date().toLocaleDateString("pt-BR")}`;
  await c.env.DB.prepare("INSERT INTO inventario (id, nome, criado_em, criado_por) VALUES (?, ?, datetime('now'), ?)").bind(id, nome, usuario).run();
  return c.json({ ok: true, id, nome });
});
// Detalhe: todos os SKUs do estoque com o saldo do sistema + o contado + divergência + motivo.
integracao.get("/inventario/:id", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const invId = c.req.param("id");
  const inv = await c.env.DB.prepare("SELECT id, nome, criado_em, fechado_em FROM inventario WHERE id=?").bind(invId).first().catch(() => null);
  if (!inv) return c.json({ error: "inventario_nao_encontrado" }, 404);
  const est = ((await c.env.DB.prepare("SELECT produto, ref, cor, tamanho, saldo FROM erp_estoque ORDER BY produto, ref, cor, tamanho").all<{ produto: string | null; ref: string | null; cor: string | null; tamanho: string | null; saldo: number }>().catch(() => ({ results: [] as { produto: string | null; ref: string | null; cor: string | null; tamanho: string | null; saldo: number }[] }))).results) || [];
  // contagens já feitas
  const cont = new Map<string, { contado: number | null; motivo: string | null }>();
  const itens = ((await c.env.DB.prepare("SELECT ref, cor, tamanho, contado, motivo FROM inventario_item WHERE inventario_id=?").bind(invId).all<{ ref: string; cor: string; tamanho: string; contado: number | null; motivo: string | null }>().catch(() => ({ results: [] as { ref: string; cor: string; tamanho: string; contado: number | null; motivo: string | null }[] }))).results) || [];
  for (const it of itens) cont.set(`${String(it.ref).toLowerCase()}|${String(it.cor).toLowerCase()}|${String(it.tamanho).toLowerCase()}`, { contado: it.contado, motivo: it.motivo });
  // reservado por peça
  const resMap = new Map<string, number>();
  for (const r of (((await c.env.DB.prepare(`SELECT lower(rv.ref) AS ref, lower(COALESCE(rv.cor,'')) AS cor, lower(COALESCE(rv.tamanho,'')) AS tam, COALESCE(SUM(rv.qtd),0) AS q FROM erp_reserva rv JOIN pedidos p ON p.id=rv.pedido_id WHERE ${FILTRO_RESERVA_ATIVA} GROUP BY 1,2,3`).all<{ ref: string; cor: string; tam: string; q: number }>().catch(() => ({ results: [] as { ref: string; cor: string; tam: string; q: number }[] }))).results) || [])) resMap.set(`${r.ref}|${String(r.cor).toLowerCase()}|${r.tam}`, Number(r.q) || 0);
  const medMap = await medidasDeRefs(c.env, est.map((e) => String(e.ref || "")));
  let contados = 0, divergentes = 0, pecasMais = 0, pecasMenos = 0;
  const out = est.map((e) => {
    const ref = String(e.ref || ""), cor = String(e.cor || ""), tam = String(e.tamanho || "");
    const k = `${ref.toLowerCase()}|${cor.toLowerCase()}|${tam.toLowerCase()}`;
    const sistema = Number(e.saldo) || 0;
    const c0 = cont.get(k);
    const contado = c0 && c0.contado != null ? Number(c0.contado) : null;
    const reservado = resMap.get(k) || 0;
    const dif = contado != null ? contado - sistema : null;
    if (contado != null) { contados++; if (dif !== 0) { divergentes++; if ((dif || 0) > 0) pecasMais += dif || 0; else pecasMenos += Math.abs(dif || 0); } }
    return {
      produto: e.produto, ref, cor, tamanho: tam, medida: medMap.get(ref + "|" + tam.toLowerCase()) || null,
      sistema, contado, diferenca: dif, reservado,
      motivo_provavel: dif != null && dif !== 0 ? motivoProvavel(dif, reservado) : "",
      motivo: c0?.motivo || "",
    };
  });
  return c.json({
    inventario: inv,
    resumo: { skus: est.length, contados, nao_contados: est.length - contados, divergentes, pecas_mais: pecasMais, pecas_menos: pecasMenos },
    itens: out,
  });
});
// Registra/atualiza a contagem de um SKU.
integracao.post("/inventario/:id/contar", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const invId = c.req.param("id");
  const b = await c.req.json<{ ref?: string; cor?: string; tamanho?: string; produto?: string; contado?: number | string | null; motivo?: string }>().catch(() => ({} as { ref?: string; cor?: string; tamanho?: string; produto?: string; contado?: number | string | null; motivo?: string }));
  const ref = String(b.ref ?? "").trim(), cor = String(b.cor ?? "").trim(), tam = String(b.tamanho ?? "").trim();
  if (!ref) return c.json({ error: "ref_obrigatorio" }, 400);
  const contado = b.contado === null || b.contado === "" || b.contado === undefined ? null : Math.max(0, Math.round(Number(b.contado) || 0));
  const motivo = String(b.motivo ?? "").trim() || null;
  const usuario = ("u" in g && g.u ? (g.u as { nome?: string }).nome : "") || "";
  // saldo do sistema no momento (congela pra divergência ficar estável)
  const sal = await c.env.DB.prepare("SELECT COALESCE(SUM(saldo),0) AS s FROM erp_estoque WHERE lower(ref)=lower(?) AND lower(COALESCE(cor,''))=lower(?) AND lower(COALESCE(tamanho,''))=lower(?)").bind(ref, cor, tam).first<{ s: number }>().catch(() => null);
  await c.env.DB.prepare(
    `INSERT INTO inventario_item (id, inventario_id, ref, cor, tamanho, produto, sistema, contado, motivo, por, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(inventario_id, ref, cor, tamanho) DO UPDATE SET contado=excluded.contado, sistema=excluded.sistema, motivo=excluded.motivo, por=excluded.por, atualizado_em=datetime('now')`
  ).bind(uid(), invId, ref, cor, tam, String(b.produto ?? "").trim() || null, Number(sal?.s) || 0, contado, motivo, usuario).run();
  return c.json({ ok: true });
});
// Fecha a rodada de inventário.
integracao.post("/inventario/:id/fechar", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  await c.env.DB.prepare("UPDATE inventario SET fechado_em=datetime('now') WHERE id=?").bind(c.req.param("id")).run();
  return c.json({ ok: true });
});

// ── PREPARAR ENTRADA (a lista pronta pra digitar no Syntech) ────────────────────────
// Pra cada OP de estoque, mostra o que precisa dar entrada no Syntech: explode o KIT nas
// PEÇAS reais (capa/peseira, pela receita) × a quantidade; avulso entra direto. Marca quando
// a OP já passou pela produção ("pronta pra entrada"). Só leitura; a entrada em si é no Syntech.
integracao.get("/preparar-entrada", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["pedidos", "estoque", "reposicao.lancar_pronto", "reposicao.acompanhar"]); if ("erro" in g) return g.erro;
  const ops = ((await c.env.DB.prepare(
    `SELECT o.id, o.pedido_id, o.ref, COALESCE(o.cor,'') AS cor, COALESCE(o.tamanho,'') AS tamanho, COALESCE(o.tipo,'') AS tipo,
            COALESCE(o.modelo, o.ref) AS modelo, COALESCE(o.qtd,0) AS qtd, COALESCE(ped.numero_erp,'') AS numero,
            (SELECT COUNT(*) FROM producao pr WHERE pr.pedido_id=o.pedido_id AND pr.setor='estoque') AS em_estoque,
            (SELECT COUNT(*) FROM producao pr WHERE pr.pedido_id=o.pedido_id AND pr.setor<>'estoque'
                AND (pr.finalizado_em IS NULL)) AS em_producao
       FROM producao_op_estoque o JOIN pedidos ped ON ped.id=o.pedido_id
      WHERE o.concluida_em IS NULL AND o.lancamento_id IS NULL AND COALESCE(ped.status,'') NOT IN ('cancelado','recusado')
      ORDER BY (SELECT COUNT(*) FROM producao pr WHERE pr.pedido_id=o.pedido_id AND pr.setor='estoque') DESC, o.criado_em DESC`
  ).all<{ id: string; pedido_id: string; ref: string; cor: string; tamanho: string; tipo: string; modelo: string; qtd: number; numero: string; em_estoque: number; em_producao: number }>().catch(() => ({ results: [] as { id: string; pedido_id: string; ref: string; cor: string; tamanho: string; tipo: string; modelo: string; qtd: number; numero: string; em_estoque: number; em_producao: number }[] }))).results) || [];
  // receitas dos kits envolvidos
  const kitRefs = [...new Set(ops.filter((o) => o.tipo === "kit").map((o) => o.ref))];
  const recPorKit = new Map<string, { ref: string; tam: string; qtd: number }[]>();
  if (kitRefs.length) {
    const ph = kitRefs.map(() => "?").join(",");
    const rec = ((await c.env.DB.prepare(`SELECT kit_ref, componente_ref, quantidade, tamanho FROM erp_kit_receita WHERE kit_ref IN (${ph})`).bind(...kitRefs).all<{ kit_ref: string; componente_ref: string; quantidade: number; tamanho: string | null }>().catch(() => ({ results: [] as { kit_ref: string; componente_ref: string; quantidade: number; tamanho: string | null }[] }))).results) || [];
    for (const r of rec) { const a = recPorKit.get(r.kit_ref) || []; a.push({ ref: r.componente_ref, tam: String(r.tamanho || "").trim(), qtd: Number(r.quantidade) || 1 }); recPorKit.set(r.kit_ref, a); }
  }
  // nomes dos produtos (pra exibir a peça)
  const refsItens = new Set<string>();
  for (const o of ops) { if (o.tipo === "kit") for (const comp of recPorKit.get(o.ref) || []) refsItens.add(comp.ref); else refsItens.add(o.ref); }
  const nomes = new Map<string, string>();
  const refsArr = [...refsItens];
  for (let i = 0; i < refsArr.length; i += 100) {
    const lote = refsArr.slice(i, i + 100); const ph = lote.map(() => "?").join(",");
    for (const p of (((await c.env.DB.prepare(`SELECT ref, nome FROM erp_produtos WHERE ref IN (${ph})`).bind(...lote).all<{ ref: string; nome: string | null }>().catch(() => ({ results: [] as { ref: string; nome: string | null }[] }))).results) || [])) nomes.set(p.ref, String(p.nome || p.ref));
  }
  // etiquetas bipadas na entrada de cada OP (cada OP tem o seu pedido)
  const bips = new Map<string, { codigo: string; em: string; por: string | null }[]>();
  const pids = [...new Set(ops.map((o) => o.pedido_id))];
  for (let i = 0; i < pids.length; i += 90) {
    const parte = pids.slice(i, i + 90);
    const { results } = await c.env.DB.prepare(
      `SELECT e.pedido_id, e.numero, e.usada_em AS em, us.nome AS por FROM reposicao_etiqueta_uso e LEFT JOIN usuarios us ON us.id=e.usada_por
        WHERE e.pedido_id IN (${parte.map(() => "?").join(",")}) ORDER BY e.numero`
    ).bind(...parte).all<{ pedido_id: string; numero: number; em: string; por: string | null }>();
    for (const r of results || []) { const a = bips.get(r.pedido_id) || []; a.push({ codigo: codigoEtiqueta(r.numero), em: r.em, por: r.por }); bips.set(r.pedido_id, a); }
  }
  // código de tamanho do Syntech (5K) → medida (55X35), só para exibir
  const medidas = new Map<string, string>();
  for (let i = 0; i < refsArr.length; i += 90) {
    const parte = refsArr.slice(i, i + 90);
    const { results } = await c.env.DB.prepare(`SELECT ref, tamanhos FROM erp_produtos WHERE ref IN (${parte.map(() => "?").join(",")})`).bind(...parte).all<{ ref: string; tamanhos: string | null }>();
    for (const r of results || []) {
      let l: { medida?: string; tamanho?: string }[] = [];
      try { l = JSON.parse(r.tamanhos || "[]"); } catch { /* cadastro sem tamanhos */ }
      for (const t of Array.isArray(l) ? l : []) if (t?.tamanho && t.medida) medidas.set(r.ref + "|" + String(t.tamanho).trim(), String(t.medida));
    }
  }
  const out = ops.map((o) => {
    const itens = o.tipo === "kit"
      ? (recPorKit.get(o.ref) || []).map((comp) => ({ ref: comp.ref, produto: nomes.get(comp.ref) || comp.ref, cor: o.cor, tamanho: comp.tam, qtd: comp.qtd * o.qtd }))
      : [{ ref: o.ref, produto: nomes.get(o.ref) || o.modelo, cor: o.cor, tamanho: o.tamanho, qtd: o.qtd }];
    return {
      id: o.id, pedido_id: o.pedido_id, numero: o.numero, modelo: o.modelo, tipo: o.tipo, qtd: o.qtd,
      pronta: o.em_estoque > 0, em_producao: o.em_producao > 0 && o.em_estoque === 0,
      itens: itens.map((it) => ({ ...it, medida: medidas.get(it.ref + "|" + String(it.tamanho).trim()) || null })), bipadas: bips.get(o.pedido_id) || [],
    };
  });
  // Reposições JÁ LANÇADAS em lote (Pedido de Compra no Syntech) cujo card ainda está na esteira: o card mostra
  // o nº do PC e o andamento em vez de ficar "esperando o que digitar". Só leitura.
  const lancados = ((await c.env.DB.prepare(
    `SELECT o.pedido_id, o.lancamento_id, COALESCE(l.syntech_pc_numero,'') AS pc, COALESCE(l.status,'') AS status
       FROM producao_op_estoque o JOIN reposicao_lancamentos l ON l.id=o.lancamento_id
      WHERE o.lancamento_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM producao pr WHERE pr.pedido_id=o.pedido_id AND pr.setor='estoque')`
  ).all<{ pedido_id: string; lancamento_id: string; pc: string; status: string }>().catch(() => ({ results: [] as { pedido_id: string; lancamento_id: string; pc: string; status: string }[] }))).results) || [];
  return c.json({ ops: out, lancados });
});
// Marca a entrada da OP como FEITA (você já digitou no Syntech): fecha a OP e tira o card da esteira.
integracao.post("/preparar-entrada/:id/feita", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["pedidos", "estoque", "reposicao.lancar_pronto"]); if ("erro" in g) return g.erro;
  const op = await c.env.DB.prepare("SELECT id, pedido_id FROM producao_op_estoque WHERE id=? AND concluida_em IS NULL").bind(c.req.param("id")).first<{ id: string; pedido_id: string }>().catch(() => null);
  if (!op) return c.json({ error: "op_nao_encontrada" }, 404);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE producao_op_estoque SET concluida_em=datetime('now') WHERE id=?").bind(op.id),
    // tira o card da esteira; garantirCards NÃO recria porque a OP está concluída (ver producao.ts).
    c.env.DB.prepare("DELETE FROM producao WHERE pedido_id=?").bind(op.pedido_id),
  ]);
  return c.json({ ok: true });
});

// R2 — LANÇAMENTO de reposição: agrupa OPs PRONTAS (card em 'estoque') num LOTE. Marca as OPs
// como lançadas (fecha a OP e tira o card, igual ao "já dei entrada" de hoje) e guarda o lote em
// reposicao_lancamentos pra, na R3, virar um Pedido de Compra no Syntech. NÃO mexe em estoque.
// Só lote COMPLETO (a OP inteira). Idempotente: ignora OP já concluída/lançada.
integracao.post("/reposicao-lancar", async (c) => {
  const g = await exigirFuncao(c, "reposicao.lancar_pronto"); if ("erro" in g) return g.erro;
  const u = await usuarioLogado(c.env, c);
  const b = await c.req.json<{ op_ids?: string[] }>().catch(() => ({} as { op_ids?: string[] }));
  const ids = Array.isArray(b.op_ids) ? [...new Set(b.op_ids.filter(Boolean))] : [];
  if (!ids.length) return c.json({ error: "sem_ops", msg: "Selecione ao menos um lote pronto." }, 400);
  type OpRow = { id: string; pedido_id: string; ref: string; cor: string; tamanho: string; tipo: string; modelo: string; qtd: number; numero: string; em_estoque: number };
  const ph = ids.map(() => "?").join(",");
  const ops = ((await c.env.DB.prepare(
    `SELECT o.id, o.pedido_id, o.ref, COALESCE(o.cor,'') AS cor, COALESCE(o.tamanho,'') AS tamanho,
            COALESCE(o.tipo,'') AS tipo, COALESCE(o.modelo,o.ref) AS modelo, COALESCE(o.qtd,0) AS qtd,
            COALESCE(ped.numero_erp,'') AS numero,
            (SELECT COUNT(*) FROM producao pr WHERE pr.pedido_id=o.pedido_id AND pr.setor='estoque') AS em_estoque
       FROM producao_op_estoque o JOIN pedidos ped ON ped.id=o.pedido_id
      WHERE o.id IN (${ph}) AND o.concluida_em IS NULL AND o.lancamento_id IS NULL`
  ).bind(...ids).all<OpRow>().catch(() => ({ results: [] as OpRow[] }))).results) || [];
  const prontas = ops.filter((o) => o.em_estoque > 0); // só lança o que está PRONTO
  if (!prontas.length) return c.json({ error: "nada_a_lancar", msg: "Nenhum dos lotes selecionados está pronto pra lançar." }, 400);
  const loteId = uid();
  // Só MARCA como lançado (lote "aguardando integração"). NÃO fecha a OP (concluida_em) nem tira o card.
  // A marcação só vale para ordem ainda sem lote: dois cliques ao mesmo tempo não criam dois lotes.
  const marcadas = await c.env.DB.batch(prontas.map((o) => c.env.DB.prepare("UPDATE producao_op_estoque SET lancamento_id=? WHERE id=? AND lancamento_id IS NULL").bind(loteId, o.id)));
  const minhas = prontas.filter((_, i) => marcadas[i].meta.changes);
  if (!minhas.length) return c.json({ error: "ja_lancado", msg: "Esses lotes acabaram de ser lançados. Nada foi duplicado." }, 409);
  const totalPecas = minhas.reduce((s, o) => s + (Number(o.qtd) || 0), 0);
  const itensJson = JSON.stringify(minhas.map((o) => ({ ref: o.ref, cor: o.cor, tamanho: o.tamanho, tipo: o.tipo, modelo: o.modelo, qtd: o.qtd, numero: o.numero })));
  await c.env.DB.prepare("INSERT INTO reposicao_lancamentos (id, criado_por, total_pecas, ops, itens_json) VALUES (?,?,?,?,?)")
    .bind(loteId, u?.id || null, totalPecas, minhas.length, itensJson).run();
  return c.json({ ok: true, lote_id: loteId, pecas: totalPecas, ops: minhas.length });
});

// HISTÓRICO dos lotes de lançamento, com os estados (aguardando integração / recebimento / entrada
// confirmada / erro). Só leitura.
integracao.get("/reposicao-lancamentos", async (c) => {
  const g = await exigirFuncao(c, "reposicao.historico"); if ("erro" in g) return g.erro;
  type LoteRow = { id: string; criado_em: string; criado_por: string | null; total_pecas: number; ops: number; status: string; syntech_pc_numero: string | null; integrado_em: string | null; erro: string | null };
  const { results } = await c.env.DB.prepare(
    `SELECT id, criado_em, criado_por, total_pecas, ops, status, syntech_pc_numero, integrado_em, erro
       FROM reposicao_lancamentos ORDER BY criado_em DESC LIMIT 200`
  ).all<LoteRow>().catch(() => ({ results: [] as LoteRow[] }));
  return c.json({ lancamentos: results || [] });
});

// R3 — a PONTE busca aqui os lotes "aguardando integração" já PRONTOS pra virar Pedido de Compra
// no Syntech (header + itens + cores, kit explodido em peças, preço de venda, código interno da cor,
// consolidado por produto/tamanho/cor). Só devolve se o interruptor reposicao_compra_ativo estiver
// LIGADO. NÃO escreve nada — é só a montagem. A ponte faz os INSERTs e chama /reposicao-lote-integrado.
integracao.post("/reposicao-lotes-pendentes", async (c) => {
  const recebido = (c.req.header("X-Integracao-Token") || "").trim();
  if (!tokenPonteOk(c.env, recebido)) return c.json({ error: "nao_autorizado" }, 401);
  if (!(await flagLigado(c.env, FLAG_REPOSICAO_COMPRA))) return c.json({ lotes: [], desligado: true });

  type Lote = { id: string };
  // Pega os que ainda não integraram E os que deram erro (pra reprocessar sozinho depois de um ajuste;
  // o interruptor fica desligado fora do teste, então não fica tentando em produção).
  // Fica 'integrando' enquanto está com a ponte (não pode ser excluído). Sem resposta em 10 min, volta
  // a ser entregue: a ponte procura o pedido de compra pelo número do lote antes de criar outro.
  const PEGAVEL = "(status IN ('aguardando_integracao','erro') OR (status='integrando' AND COALESCE(enviado_ponte_em,'') < datetime('now','-10 minutes')))";
  const candidatos = ((await c.env.DB.prepare(`SELECT id, status FROM reposicao_lancamentos WHERE ${PEGAVEL} ORDER BY criado_em ASC LIMIT 20`).all<Lote & { status: string }>()).results) || [];
  const lotes: Lote[] = [];
  for (const l of candidatos) {
    // nenhuma ordem válida e nunca enviado: não há o que comprar
    if (l.status !== "integrando" && !(await c.env.DB.prepare("SELECT 1 AS x FROM producao_op_estoque o JOIN pedidos p ON p.id=o.pedido_id WHERE o.lancamento_id=? AND COALESCE(p.status,'') NOT IN ('cancelado','recusado','excluido') LIMIT 1").bind(l.id).first())) {
      await c.env.DB.prepare("UPDATE reposicao_lancamentos SET status='cancelado', erro='Sem ordem de reposição válida.' WHERE id=? AND status=?").bind(l.id, l.status).run();
      continue;
    }
    const r = await c.env.DB.prepare(`UPDATE reposicao_lancamentos SET status='integrando', enviado_ponte_em=datetime('now') WHERE id=? AND ${PEGAVEL}`).bind(l.id).run();
    if (r.meta.changes) lotes.push({ id: l.id });
  }
  if (!lotes.length) return c.json({ lotes: [] });

  type Op = { id: string; lancamento_id: string; ref: string; cor: string; tamanho: string | null; tipo: string; modelo: string; qtd: number };
  const loteIds = lotes.map((l) => l.id);
  const phL = loteIds.map(() => "?").join(",");
  const ops = ((await c.env.DB.prepare(
    `SELECT id, lancamento_id, ref, COALESCE(cor,'') AS cor, tamanho, COALESCE(tipo,'kit') AS tipo, COALESCE(modelo,ref) AS modelo, COALESCE(qtd,0) AS qtd
       FROM producao_op_estoque WHERE lancamento_id IN (${phL})
          AND EXISTS (SELECT 1 FROM pedidos p WHERE p.id=producao_op_estoque.pedido_id AND COALESCE(p.status,'') NOT IN ('cancelado','recusado','excluido'))`
  ).bind(...loteIds).all<Op>().catch(() => ({ results: [] as Op[] }))).results) || [];

  // receitas dos kits
  const kitRefs = [...new Set(ops.filter((o) => o.tipo === "kit").map((o) => o.ref))];
  const recPorKit = new Map<string, { ref: string; tam: string; qtd: number }[]>();
  if (kitRefs.length) {
    const ph = kitRefs.map(() => "?").join(",");
    for (const r of (((await c.env.DB.prepare(`SELECT kit_ref, componente_ref, tamanho, quantidade FROM erp_kit_receita WHERE kit_ref IN (${ph})`).bind(...kitRefs).all<{ kit_ref: string; componente_ref: string; tamanho: string | null; quantidade: number }>().catch(() => ({ results: [] as { kit_ref: string; componente_ref: string; tamanho: string | null; quantidade: number }[] }))).results) || [])) {
      const a = recPorKit.get(r.kit_ref) || []; a.push({ ref: String(r.componente_ref || "").trim(), tam: String(r.tamanho || "").trim(), qtd: Number(r.quantidade) || 1 }); recPorKit.set(r.kit_ref, a);
    }
  }
  // dados dos produtos-peça: tamanhos (preço) + cores (código interno)
  const pecaRefs = new Set<string>();
  for (const o of ops) { if (o.tipo === "kit") for (const comp of recPorKit.get(o.ref) || []) pecaRefs.add(comp.ref); else pecaRefs.add(o.ref); }
  type Prod = { tamanhos: { tamanho?: string; medida?: string; atacado?: number; varejo?: number }[]; cores: { numero?: number; nome?: string }[] };
  const prodByRef = new Map<string, Prod>();
  const refsArr = [...pecaRefs];
  for (let i = 0; i < refsArr.length; i += 100) {
    const lote = refsArr.slice(i, i + 100); const ph = lote.map(() => "?").join(",");
    for (const p of (((await c.env.DB.prepare(`SELECT ref, tamanhos, cores FROM erp_produtos WHERE ref IN (${ph})`).bind(...lote).all<{ ref: string; tamanhos: string | null; cores: string | null }>().catch(() => ({ results: [] as { ref: string; tamanhos: string | null; cores: string | null }[] }))).results) || [])) {
      let tamanhos: Prod["tamanhos"] = []; let cores: Prod["cores"] = [];
      try { tamanhos = JSON.parse(p.tamanhos || "[]"); } catch { /* */ }
      try { cores = JSON.parse(p.cores || "[]"); } catch { /* */ }
      prodByRef.set(String(p.ref).toUpperCase(), { tamanhos, cores });
    }
  }
  const norm = (s: string) => String(s || "").toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/X/g, ""); // 55X35 ~ 5535, 1,40 ~ 140
  const cad = await carregarCores(c.env);
  const codCor = (ref: string, corNome: string): number | null => cad.codigo(ref, corNome);
  const tamInfo = (ref: string, tam: string): { codigo: string; preco: number } => {
    const ts = prodByRef.get(ref.toUpperCase())?.tamanhos || [];
    const achou = ts.find((x) => norm(String(x.tamanho || "")) === norm(tam) || norm(String(x.medida || "")) === norm(tam));
    // Tamanho que não existe na peça: NÃO chuta o primeiro (foi assim que a manta CHESS entrou como peseira 1K).
    const m = achou || (!norm(tam) || ts.length === 1 ? ts[0] : undefined);
    const preco = Math.round((Number(m?.atacado) || Number(m?.varejo) || 0) * 100) / 100;
    return { codigo: String(m?.tamanho || tam || "").slice(0, 3), preco };
  };

  const hoje = new Date().toISOString().slice(0, 10);
  const saida = lotes.map((l) => {
    const loteOps = ops.filter((o) => o.lancamento_id === l.id);
    // explode em peças (cod_prod, tam, cor, qtd, preco)
    type Peca = { cod_prod: string; tam: string; cor: string; qtd: number; preco: number; cod_cor: number | null };
    const pecas: Peca[] = [];
    for (const o of loteOps) {
      if (o.tipo === "kit") {
        for (const comp of recPorKit.get(o.ref) || []) {
          const ti = tamInfo(comp.ref, comp.tam);
          pecas.push({ cod_prod: comp.ref, tam: ti.codigo, cor: o.cor, qtd: comp.qtd * o.qtd, preco: ti.preco, cod_cor: codCor(comp.ref, o.cor) });
        }
      } else {
        const ti = tamInfo(o.ref, o.tamanho || "");
        pecas.push({ cod_prod: o.ref, tam: ti.codigo, cor: o.cor, qtd: o.qtd, preco: ti.preco, cod_cor: codCor(o.ref, o.cor) });
      }
    }
    // consolida itens por (cod_prod, tam) e cores por (cod_prod, tam, cod_cor)
    const itMap = new Map<string, { cod_prod: string; tamanho: string; preco: number; quant: number }>();
    const coMap = new Map<string, { cod_prod: string; tamanho: string; cod_cor: number | null; quant: number }>();
    const faltas: string[] = [];
    for (const p of pecas) {
      if (p.preco <= 0) faltas.push(`${p.cod_prod}: sem preço`);
      if (p.cod_cor == null) faltas.push(`${p.cod_prod}/${p.cor}: sem código de cor`);
      const ik = `${p.cod_prod}|${p.tam}`;
      const it = itMap.get(ik) || { cod_prod: p.cod_prod, tamanho: p.tam, preco: p.preco, quant: 0 };
      it.quant += p.qtd; if (!it.preco && p.preco) it.preco = p.preco; itMap.set(ik, it);
      const ck = `${p.cod_prod}|${p.tam}|${p.cod_cor}`;
      const co = coMap.get(ck) || { cod_prod: p.cod_prod, tamanho: p.tam, cod_cor: p.cod_cor, quant: 0 };
      co.quant += p.qtd; coMap.set(ck, co);
    }
    // Fornecedor/prazo pelo CÓDIGO: ED… → Edição Limitada (forn 411, prazo 13); o resto → BIG TRICOT
    // (forn 1, prazo 9). NÃO mistura num mesmo lote (seria 1 pedido com 2 fornecedores).
    const temED = pecas.some((p) => /^ED\d/i.test(String(p.cod_prod || "")));
    const temNormal = pecas.some((p) => !/^ED\d/i.test(String(p.cod_prod || "")));
    if (temED && temNormal) faltas.push("lote misto: Edição Limitada + normal — separe em lançamentos diferentes");
    const header = temED && !temNormal
      ? { cod_forn: 411, cod_prazo: 13, data: hoje, data_prev: hoje, cod_dig: 4, obs: `Reposicao Edicao Limitada (lote ${l.id})` }
      : { cod_forn: 1, cod_prazo: 9, data: hoje, data_prev: hoje, cod_dig: 4, obs: `Reposicao de estoque (lote ${l.id})` };
    return {
      lote_id: l.id,
      header,
      itens: [...itMap.values()],
      cores: [...coMap.values()],
      faltas: [...new Set(faltas)], // se tiver falta (preço/cor/misto), a ponte NÃO deve gravar — avisa
    };
  });
  return c.json({ lotes: saida });
});

// R3 — a PONTE avisa o resultado da criação do Pedido de Compra de um lote.
integracao.post("/reposicao-lote-integrado", async (c) => {
  const recebido = (c.req.header("X-Integracao-Token") || "").trim();
  if (!tokenPonteOk(c.env, recebido)) return c.json({ error: "nao_autorizado" }, 401);
  const b = await c.req.json<{ lote_id?: string; pc_numero?: string | number; erro?: string }>().catch(() => ({} as { lote_id?: string; pc_numero?: string | number; erro?: string }));
  const loteId = String(b.lote_id ?? "").trim();
  if (!loteId) return c.json({ error: "lote_obrigatorio" }, 400);
  if (b.erro) {
    // um erro atrasado não desfaz um pedido de compra já registrado nem revive lote cancelado
    await c.env.DB.prepare("UPDATE reposicao_lancamentos SET status='erro', erro=? WHERE id=? AND status IN ('aguardando_integracao','integrando','erro')").bind(String(b.erro).slice(0, 500), loteId).run();
    return c.json({ ok: true, status: "erro" });
  }
  const pc = String(b.pc_numero ?? "").trim();
  if (!pc) return c.json({ error: "pc_numero_obrigatorio" }, 400);
  // aguardando_recebimento: o Pedido de Compra foi criado; o saldo sobe quando a entrada for confirmada.
  await c.env.DB.prepare("UPDATE reposicao_lancamentos SET status='aguardando_recebimento', syntech_pc_numero=?, integrado_em=datetime('now'), erro=NULL WHERE id=? AND status IN ('aguardando_integracao','integrando','erro')").bind(pc, loteId).run();
  return c.json({ ok: true, status: "aguardando_recebimento" });
});

// R3 — a ponte pergunta quais lotes estão "Aguardando recebimento" (pra conferir no Syntech se já
// foram recebidos). Só leitura do nosso lado; devolve o número do Pedido de Compra de cada um.
integracao.post("/reposicao-recebimento-pendentes", async (c) => {
  const recebido = (c.req.header("X-Integracao-Token") || "").trim();
  if (!tokenPonteOk(c.env, recebido)) return c.json({ error: "nao_autorizado" }, 401);
  type Row = { id: string; pc: string };
  const lotes = ((await c.env.DB.prepare(
    "SELECT id, COALESCE(syntech_pc_numero,'') AS pc FROM reposicao_lancamentos WHERE status='aguardando_recebimento' AND COALESCE(syntech_pc_numero,'') <> '' ORDER BY integrado_em ASC LIMIT 50"
  ).all<Row>().catch(() => ({ results: [] as Row[] }))).results) || [];
  return c.json({ lotes: lotes.map((l) => ({ lote_id: l.id, pc_numero: l.pc })) });
});

// R3 — a ponte avisa que um Pedido de Compra foi RECEBIDO no Syntech (entrada confirmada): o lote
// passa pra 'entrada_confirmada'. NÃO mexe no estoque daqui — quem incorpora é o Syntech.
integracao.post("/reposicao-lote-recebido", async (c) => {
  const recebido = (c.req.header("X-Integracao-Token") || "").trim();
  if (!tokenPonteOk(c.env, recebido)) return c.json({ error: "nao_autorizado" }, 401);
  const b = await c.req.json<{ lote_id?: string }>().catch(() => ({} as { lote_id?: string }));
  const loteId = String(b.lote_id ?? "").trim();
  if (!loteId) return c.json({ error: "lote_obrigatorio" }, 400);
  await c.env.DB.prepare(
    "UPDATE reposicao_lancamentos SET status='entrada_confirmada', recebido_em=datetime('now') WHERE id=? AND status='aguardando_recebimento'"
  ).bind(loteId).run();
  return c.json({ ok: true, status: "entrada_confirmada" });
});

// R2b — cria as OPs de estoque do módulo novo de Reposição. Uma OP por item (ref+cor+tamanho).
//  • modo "produzir": a OP NASCE na produção (bloqueada no PCP, igual /producao-op) → esteira
//    Tecelagem→…→Revisão→pronta. O card da Tecelagem é criado pelo garantirCards.
//  • modo "pronto": já fabricado/conferido → nasce PRONTO no Estoque (card setor='estoque'), SEM
//    passar pela produção → já cai em "Aguardando lançamento".
// NÃO mexe em estoque e NÃO vai pro Syntech.
integracao.post("/reposicao-produzir", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["reposicao.nova", "reposicao.lancar_pronto"]); if ("erro" in g) return g.erro;
  const u = await usuarioLogado(c.env, c);
  type ItemProd = { ref?: string; cor?: string; tamanho?: string; tipo?: string; modelo?: string; qtd?: number | string; etiquetas?: string[] };
  type Corpo = { itens?: ItemProd[]; modo?: string; chave?: string; confirmar_duplicada?: boolean };
  const b = await c.req.json<Corpo>().catch(() => ({} as Corpo));
  const modo = b.modo === "pronto" ? "pronto" : "produzir";
  { const gm = await exigirFuncao(c, modo === "pronto" ? "reposicao.lancar_pronto" : "reposicao.nova"); if ("erro" in gm) return gm.erro; }
  const bruto = Array.isArray(b.itens) ? b.itens : [];
  const itens = bruto.map((it) => ({
    ref: String(it.ref ?? "").trim(), cor: String(it.cor ?? "").trim(), tamanho: String(it.tamanho ?? "").trim(),
    tipo: it.tipo === "avulso" ? "avulso" : "kit", modelo: String(it.modelo ?? it.ref ?? "").trim(),
    qtd: Math.max(1, Math.round(Number(it.qtd) || 0)),
    etiquetas: modo === "pronto" && Array.isArray(it.etiquetas) ? it.etiquetas.map(String) : [],
  })).filter((it) => it.ref && it.cor && it.qtd > 0);
  if (!itens.length) return c.json({ error: "sem_itens", msg: "Nenhum item válido." }, 400);
  // Reenvio da MESMA aprovação (clique repetido, internet que caiu): responde ok sem criar de novo.
  const chave = String(b.chave || "").slice(0, 80);
  const repetido = () => c.json({ ok: true, repetido: true, criadas: itens.length, modo });
  if (chave && (await c.env.DB.prepare("SELECT 1 AS x FROM chaves_operacao WHERE chave=?").bind(chave).first())) return repetido();
  // Outra reposição igual (produto, cor, tamanho e quantidade) nos últimos 7 dias: avisa e deixa confirmar.
  if (!b.confirmar_duplicada) {
    const iguais: string[] = [];
    for (const it of itens) {
      const o = await c.env.DB.prepare(
        `SELECT p.numero_erp AS numero, strftime('%d/%m %H:%M', o.criado_em, '-3 hours') AS quando
           FROM producao_op_estoque o JOIN pedidos p ON p.id=o.pedido_id
          WHERE lower(o.ref)=lower(?) AND lower(COALESCE(o.cor,''))=lower(?) AND lower(COALESCE(o.tamanho,''))=lower(?) AND o.qtd=?
            AND o.criado_em > datetime('now','-7 days') AND COALESCE(p.status,'') NOT IN ('cancelado','recusado','excluido')
          ORDER BY o.criado_em DESC LIMIT 1`
      ).bind(it.ref, it.cor, it.tamanho, it.qtd).first<{ numero: string; quando: string }>();
      if (o) iguais.push(`${it.modelo} ${it.cor}${it.tamanho ? " " + it.tamanho : ""} × ${it.qtd} (${o.numero}, ${o.quando})`);
    }
    if (iguais.length) return c.json({ error: "possivel_duplicada", msg: "Já existe reposição igual: " + iguais.join("; ") + ". Se for mesmo uma nova, confirme." }, 409);
  }
  let notaEspecial = "";
  if (modo === "produzir") {
    const especial = await travaForaDeLinha(c.env, { id: u?.id || "", nome: u?.nome }, itens.map((i) => i.ref), (b as { autorizar_producao_especial?: boolean }).autorizar_producao_especial === true);
    if ("recusa" in especial) return c.json(especial.recusa, 409);
    notaEspecial = especial.nota;
  }
  // Com "Exigir etiqueta do estoque" ligada, estoque PRONTO só entra bipando: uma etiqueta (BT) por peça, nada digitado na mão.
  if (modo === "pronto" && (await exigeEtiqueta(c.env))) {
    const falta = itens.find((it) => it.etiquetas.length < it.qtd);
    if (falta) return c.json({ error: "entrada_sem_etiqueta", msg: `Entrada só com a etiqueta bipada: ${falta.modelo} ${falta.cor} tem ${falta.etiquetas.length} de ${falta.qtd} etiquetas lidas. Bipe a etiqueta de cada peça.` }, 400);
  }
  // ETIQUETAS BIPADAS: cada uma tem que existir, ser deste item, aparecer uma vez só e nunca ter dado entrada.
  const numeros = itens.flatMap((it) => it.etiquetas.map((e) => numeroEtiqueta(e) ?? -1));
  if (numeros.length) {
    if (new Set(numeros).size !== numeros.length) return c.json({ error: "etiqueta_repetida", msg: "A mesma etiqueta foi bipada mais de uma vez." }, 409);
    const lidas = await lerEtiquetas(c.env, numeros.filter((n) => n > 0));
    for (const it of itens) {
      if (it.etiquetas.length > it.qtd) return c.json({ error: "etiqueta_a_mais", msg: "Há mais etiquetas bipadas do que peças no item " + it.modelo + "." }, 400);
      for (const cod of it.etiquetas) {
        const e = lidas.get(numeroEtiqueta(cod) ?? -1);
        if (!e) return c.json({ error: "etiqueta_desconhecida", msg: "Etiqueta não encontrada: " + cod }, 400);
        if (e.usada_em) return c.json({ error: "etiqueta_usada", msg: "A etiqueta " + cod + " já deu entrada no estoque. Remova o item e bipe de novo as outras." }, 409);
        if (e.sku !== it.ref || e.cor !== it.cor.toLowerCase() || e.tamanho !== it.tamanho) return c.json({ error: "etiqueta_de_outro", msg: "A etiqueta " + cod + " é de outro produto." }, 400);
      }
    }
  }
  // Edição Limitada (ED…) NUNCA é tecida — só entra como estoque pronto. Trava de servidor
  // (a tela já esconde ED no "Produzir", isto é a rede de segurança).
  if (modo === "produzir" && itens.some((it) => /^ED\d/i.test(it.ref))) {
    return c.json({ error: "ed_nao_produz", msg: "Edição Limitada não passa pela tecelagem. Use “Lançar estoque pronto”." }, 400);
  }
  const stmts: ReturnType<typeof c.env.DB.prepare>[] = [];
  // Etiquetas de ordem cancelada voltam a valer: tira o registro antigo antes de gravar o novo.
  for (const n of numeros) stmts.push(c.env.DB.prepare(
    "DELETE FROM reposicao_etiqueta_uso WHERE numero=? AND NOT EXISTS (SELECT 1 FROM pedidos p WHERE p.id=reposicao_etiqueta_uso.pedido_id AND COALESCE(p.status,'')<>'excluido') AND NOT " + AINDA_LANCADA("reposicao_etiqueta_uso.pedido_id")
  ).bind(n));
  for (const it of itens) {
    const pedidoId = uid();
    const numero = "OP-" + pedidoId.slice(0, 6).toUpperCase();
    const desc = `${it.modelo} ${it.cor}${it.tamanho ? " " + it.tamanho : ""} × ${it.qtd}`;
    const bloq = modo === "pronto" ? 0 : 1;
    // A chave da tabela é o número: se outra pessoa aprovar a mesma etiqueta ao mesmo tempo, o lote inteiro falha.
    for (const cod of it.etiquetas) stmts.push(c.env.DB.prepare("INSERT INTO reposicao_etiqueta_uso (numero, pedido_id, usada_por) VALUES (?,?,?)").bind(numeroEtiqueta(cod), pedidoId, u?.id || null)); // produzir nasce travado (PCP libera); pronto não
    stmts.push(c.env.DB.prepare(
      `INSERT INTO pedidos (id, numero_erp, cliente_nome, tipo, reposicao, data_pedido, observacao, status, bloqueado)
       VALUES (?, ?, 'PRODUÇÃO ESTOQUE', 'auto', 1, date('now'), ?, 'novo', ?)`
    ).bind(pedidoId, numero, (modo === "pronto" ? "Estoque pronto — " : "Produção p/ estoque — ") + desc + (notaEspecial ? " " + notaEspecial : ""), bloq));
    stmts.push(c.env.DB.prepare(
      `INSERT INTO pedido_itens (id, pedido_id, produto, ref, cor_grade, tamanho, qtd, parte, kit, valor_unit)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'kit', ?, 0)`
    ).bind(uid(), pedidoId, it.modelo, it.ref, it.cor, it.tamanho || null, it.qtd, it.tipo === "kit" ? 1 : 0));
    stmts.push(c.env.DB.prepare(
      `INSERT INTO producao_op_estoque (id, ref, cor, tamanho, tipo, modelo, pedido_id, qtd, criado_em, criado_por)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?)`
    ).bind(uid(), it.ref, it.cor.toLowerCase(), it.tamanho || null, it.tipo, it.modelo, pedidoId, it.qtd, u?.id || null));
    if (modo === "pronto") {
      // nasce PRONTO no Estoque (não passa pela Tecelagem). garantirCards não recria (já tem card).
      stmts.push(c.env.DB.prepare(
        `INSERT INTO producao (pedido_id, parte, setor, status, pecas, resumo, bloqueado)
         VALUES (?, 'unico', 'estoque', 'pronto', ?, 'estoque pronto', 0) ON CONFLICT(pedido_id, parte) DO NOTHING`
      ).bind(pedidoId, it.qtd));
    }
  }
  if (chave) stmts.unshift(c.env.DB.prepare("INSERT INTO chaves_operacao (chave) VALUES (?)").bind(chave));
  try { await c.env.DB.batch(stmts); }
  catch (e) {
    if (String(e).includes("chaves_operacao")) return repetido();
    if (String(e).includes("reposicao_etiqueta_uso")) return c.json({ error: "etiqueta_usada", msg: "Uma dessas etiquetas acabou de dar entrada em outra aprovação. Nada foi criado." }, 409);
    throw e;
  }
  return c.json({ ok: true, criadas: itens.length, modo });
});

// AVISAR NO WHATSAPP: manda pro(s) número(s) de estoque (config 'estoque_whatsapp') um texto
// pedindo pra concluir a entrada no Syntech — com a ordem e o que está entrando (modelo, cor,
// código do tamanho, qtd; kit explodido nas peças). O envio usa o Z-API já conectado.
integracao.post("/preparar-entrada/:id/avisar-wpp", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["pedidos", "estoque"]); if ("erro" in g) return g.erro;
  const op = await c.env.DB.prepare(
    `SELECT o.id, o.ref, LOWER(COALESCE(o.cor,'')) AS cor, COALESCE(o.tamanho,'') AS tamanho,
            COALESCE(o.tipo,'') AS tipo, COALESCE(o.modelo,o.ref) AS modelo, COALESCE(o.qtd,0) AS qtd,
            COALESCE(ped.numero_erp,'') AS numero
       FROM producao_op_estoque o JOIN pedidos ped ON ped.id=o.pedido_id
      WHERE o.id=? AND o.concluida_em IS NULL`
  ).bind(c.req.param("id")).first<{ id: string; ref: string; cor: string; tamanho: string; tipo: string; modelo: string; qtd: number; numero: string }>().catch(() => null);
  if (!op) return c.json({ error: "op_nao_encontrada", msg: "Ordem não encontrada ou já concluída." }, 404);

  // Explode o kit nas peças reais (igual à Preparar Entrada); avulso é ele mesmo.
  let itens: { ref: string; cor: string; tam: string; qtd: number }[] = [];
  if (op.tipo === "kit") {
    const rec = ((await c.env.DB.prepare("SELECT componente_ref, quantidade, tamanho FROM erp_kit_receita WHERE kit_ref=?").bind(op.ref).all<{ componente_ref: string; quantidade: number; tamanho: string | null }>().catch(() => ({ results: [] as { componente_ref: string; quantidade: number; tamanho: string | null }[] }))).results) || [];
    itens = rec.map((r) => ({ ref: r.componente_ref, cor: op.cor, tam: String(r.tamanho || "").trim(), qtd: (Number(r.quantidade) || 1) * Number(op.qtd) }));
  } else {
    itens = [{ ref: op.ref, cor: op.cor, tam: op.tamanho, qtd: Number(op.qtd) }];
  }
  // Nomes dos produtos (pra mostrar a peça por extenso).
  const refs = [...new Set(itens.map((i) => i.ref))];
  const nomes = new Map<string, string>();
  if (refs.length) {
    const ph = refs.map(() => "?").join(",");
    for (const p of (((await c.env.DB.prepare(`SELECT ref, nome FROM erp_produtos WHERE ref IN (${ph})`).bind(...refs).all<{ ref: string; nome: string | null }>().catch(() => ({ results: [] as { ref: string; nome: string | null }[] }))).results) || [])) nomes.set(p.ref, String(p.nome || p.ref));
  }
  // Números de destino (config 'estoque_whatsapp' — JSON array, com compat de texto antigo).
  const cfgNum = await c.env.DB.prepare("SELECT valor FROM config WHERE chave='estoque_whatsapp'").first<{ valor: string | null }>().catch(() => null);
  let numeros: string[] = [];
  try { const v = JSON.parse(cfgNum?.valor || "[]"); if (Array.isArray(v)) numeros = v.map((x) => String(x)); else numeros = String(cfgNum?.valor || "").split(/[,\n;]+/); }
  catch { numeros = String(cfgNum?.valor || "").split(/[,\n;]+/); }
  numeros = [...new Set(numeros.map((n) => n.replace(/\D+/g, "")).filter((n) => n.length >= 10))];
  if (!numeros.length) return c.json({ error: "sem_numero", msg: "Cadastre o número do WhatsApp de estoque primeiro (botão 📱 WhatsApp de estoque)." }, 400);

  // Monta o texto.
  const cap = (s: string) => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
  const linhas = itens.map((i) => `• ${nomes.get(i.ref) || i.ref}${i.cor ? ` — ${cap(i.cor)}` : ""}${i.tam ? ` — tam ${i.tam}` : ""} — ${i.qtd} un`).join("\n");
  const ordem = op.numero ? `*nº ${op.numero}*` : `de *${op.modelo}*`;
  const texto = `🧶 *Big Tricot — Entrada pendente no Syntech*\n\nPra concluir a entrada, entre no *Syntech* e dê entrada na ordem ${ordem}.\n\n*Está entrando:*\n${linhas}\n\nAssim que der entrada no Syntech, marque "entrada feita" no sistema. ✅`;

  let enviados = 0;
  for (const num of numeros) {
    const r = await enviarWhatsapp(c.env, num, { tipo: "texto", texto }).catch(() => ({ enviado: false }));
    if ((r as { enviado?: boolean }).enviado) enviados++;
  }
  return c.json({ ok: enviados > 0, enviados, total: numeros.length, texto });
});

// ── AVISO PRO PCP: reposição pronta SEM ENTRADA no Syntech ────────────────────────────────
// A reposição que já ficou pronta (voltou pro setor 'estoque') precisa de ENTRADA MANUAL no
// Syntech (a Big digita lá). Se ninguém digita, o saldo fica MAIS BAIXO que o real e o PCP pode
// mandar produzir de novo à toa. Aqui a gente avisa quando a reposição ficou pronta ANTES DE HOJE
// e o saldo no Syntech NÃO subiu desde então (indício de que esqueceram a entrada). O aviso SOME
// sozinho quando o saldo sobe (entrada feita) — ou quando marcam "entrada feita" na Separação.
// Carimba pronta_em/saldo_base na 1ª vez que vê cada OP pronta (base do relógio do aviso).
integracao.get("/reposicao-aviso", async (c) => {
  const g = await exigirFuncao(c, "reposicao.consultar"); if ("erro" in g) return g.erro;
  type OpAviso = { id: string; ref: string; cor: string; tamanho: string; tipo: string; modelo: string; qtd: number; pronta_em: string | null; saldo_base: number | null; numero: string; em_estoque: number };
  const ops = ((await c.env.DB.prepare(
    `SELECT o.id, o.ref, LOWER(COALESCE(o.cor,'')) AS cor, COALESCE(o.tamanho,'') AS tamanho,
            COALESCE(o.tipo,'') AS tipo, COALESCE(o.modelo,o.ref) AS modelo, COALESCE(o.qtd,0) AS qtd,
            o.pronta_em, o.saldo_base, COALESCE(ped.numero_erp,'') AS numero,
            (SELECT COUNT(*) FROM producao pr WHERE pr.pedido_id=o.pedido_id AND pr.setor='estoque') AS em_estoque
       FROM producao_op_estoque o JOIN pedidos ped ON ped.id=o.pedido_id
      WHERE o.concluida_em IS NULL AND COALESCE(ped.status,'') NOT IN ('cancelado','recusado')`
  ).all<OpAviso>().catch(() => ({ results: [] as OpAviso[] }))).results) || [];
  const prontas = ops.filter((o) => Number(o.em_estoque) > 0);
  if (!prontas.length) return c.json({ total: 0, itens: [] });

  // Explode o KIT nas peças reais (o saldo de estoque é das peças, não do kit).
  const kitRefs = [...new Set(prontas.filter((o) => o.tipo === "kit").map((o) => o.ref))];
  const recPorKit = new Map<string, { ref: string; tam: string }[]>();
  if (kitRefs.length) {
    const ph = kitRefs.map(() => "?").join(",");
    const rec = ((await c.env.DB.prepare(`SELECT kit_ref, componente_ref, tamanho FROM erp_kit_receita WHERE kit_ref IN (${ph})`).bind(...kitRefs).all<{ kit_ref: string; componente_ref: string; tamanho: string | null }>().catch(() => ({ results: [] as { kit_ref: string; componente_ref: string; tamanho: string | null }[] }))).results) || [];
    for (const r of rec) { const a = recPorKit.get(r.kit_ref) || []; a.push({ ref: r.componente_ref, tam: String(r.tamanho || "").trim() }); recPorKit.set(r.kit_ref, a); }
  }
  // chaves (ref|cor|tamanho, minúsculo) que compõem o saldo daquela OP.
  const chavesDe = (o: OpAviso): string[] => o.tipo === "kit"
    ? (recPorKit.get(o.ref) || []).map((comp) => `${comp.ref}|${o.cor}|${comp.tam}`.toLowerCase())
    : [`${o.ref}|${o.cor}|${o.tamanho}`.toLowerCase()];

  // Saldo ATUAL por chave (uma consulta só, em lotes).
  const todasChaves = [...new Set(prontas.flatMap(chavesDe))].filter(Boolean);
  const saldoPorChave = new Map<string, number>();
  for (let i = 0; i < todasChaves.length; i += 100) {
    const lote = todasChaves.slice(i, i + 100); const ph = lote.map(() => "?").join(",");
    for (const r of (((await c.env.DB.prepare(`SELECT chave, saldo FROM erp_estoque WHERE chave IN (${ph})`).bind(...lote).all<{ chave: string; saldo: number }>().catch(() => ({ results: [] as { chave: string; saldo: number }[] }))).results) || [])) saldoPorChave.set(String(r.chave).toLowerCase(), Number(r.saldo) || 0);
  }
  const saldoAtual = (o: OpAviso) => chavesDe(o).reduce((s, ch) => s + (saldoPorChave.get(ch) || 0), 0);

  // 1) Carimba pronta_em + saldo_base nos que acabaram de ficar prontos (ainda sem carimbo).
  const semCarimbo = prontas.filter((o) => !o.pronta_em);
  if (semCarimbo.length) {
    await c.env.DB.batch(semCarimbo.map((o) =>
      c.env.DB.prepare("UPDATE producao_op_estoque SET pronta_em=datetime('now'), saldo_base=? WHERE id=? AND pronta_em IS NULL").bind(saldoAtual(o), o.id)
    )).catch(() => {});
  }
  // 2) Aviso = ficou pronta ANTES DE HOJE (dia do Brasil) E o saldo NÃO subiu desde então.
  const brDia = (utc: string) => { const d = new Date(String(utc).replace(" ", "T") + "Z"); d.setUTCHours(d.getUTCHours() - 3); return d.toISOString().slice(0, 10); };
  const hojeBr = (() => { const d = new Date(); d.setUTCHours(d.getUTCHours() - 3); return d.toISOString().slice(0, 10); })();
  const itens = prontas.filter((o) => {
    if (!o.pronta_em) return false;                       // acabou de ficar pronta → espera o dia seguinte
    if (!(brDia(o.pronta_em) < hojeBr)) return false;     // só a partir do dia seguinte
    if (o.saldo_base == null) return true;                // sem base → trata como entrada não feita
    return saldoAtual(o) <= Number(o.saldo_base);         // saldo não subiu = entrada não feita
  }).map((o) => ({ modelo: o.modelo, cor: o.cor, tipo: o.tipo, qtd: Number(o.qtd) || 0, numero: o.numero, desde: o.pronta_em }));
  return c.json({ total: itens.length, itens });
});

// DIAGNÓSTICO visual de um produto/kit: mostra, numa página legível, a receita do kit
// e o SALDO POR COR E TAMANHO (erp_estoque) de cada peça + o estoque_geral. Serve pra
// ver DE ONDE vem cada número. Abra logado: /api/integracao/diag-produto?busca=balls
integracao.get("/diag-produto", async (c) => {
  // Aceita sessão (UI) OU o token de integração (?token=) — assim dá pra abrir direto
  // no navegador pra diagnosticar o estoque por cor das peças. Só leitura.
  const recebido = (c.req.header("X-Integracao-Token") || c.req.query("token") || "").trim();
  if (!tokenPonteOk(c.env, recebido)) { const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro; }
  const busca = (c.req.query("busca") || "balls").trim().toLowerCase();
  const esc = (s: unknown) => String(s ?? "").replace(/[&<>]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[ch] || ch));
  // 1) produtos (erp_produtos) que casam a busca — inclui kit e peças (KT…).
  const prod = await c.env.DB.prepare(
    "SELECT ref, nome, estoque_geral, cores, tamanhos, COALESCE(inativo,0) AS inativo FROM erp_produtos WHERE lower(nome) LIKE ? OR lower(ref) LIKE ? ORDER BY nome LIMIT 60"
  ).bind(`%${busca}%`, `%${busca}%`).all<{ ref: string; nome: string | null; estoque_geral: number | null; cores: string | null; tamanhos: string | null; inativo: number }>().catch(() => ({ results: [] as Record<string, unknown>[] }));
  const refs = new Set<string>((prod.results as { ref: string }[]).map((p) => p.ref).filter(Boolean));
  // 2) receita dos kits encontrados + peças (componentes) referenciadas.
  const recRows = await c.env.DB.prepare("SELECT kit_ref, componente_ref, quantidade, tamanho FROM erp_kit_receita").all<{ kit_ref: string; componente_ref: string; quantidade: number; tamanho: string | null }>().catch(() => ({ results: [] as Record<string, unknown>[] }));
  const rec = (recRows.results as { kit_ref: string; componente_ref: string; quantidade: number; tamanho: string | null }[]).filter((r) => refs.has(r.kit_ref));
  for (const r of rec) refs.add(r.componente_ref);
  // 3) estoque por cor/tamanho (erp_estoque) de TODAS as refs envolvidas.
  const refList = [...refs];
  let estoque: { ref: string | null; cor: string | null; tamanho: string | null; saldo: number }[] = [];
  if (refList.length) {
    const ph = refList.map(() => "?").join(",");
    const r = await c.env.DB.prepare(`SELECT ref, cor, tamanho, saldo FROM erp_estoque WHERE ref IN (${ph}) ORDER BY ref, cor, tamanho`).bind(...refList).all<{ ref: string | null; cor: string | null; tamanho: string | null; saldo: number }>().catch(() => ({ results: [] as typeof estoque }));
    estoque = (r.results as typeof estoque);
  }
  const estPorRef = new Map<string, typeof estoque>();
  for (const e of estoque) { const k = (e.ref || ""); const a = estPorRef.get(k) || []; a.push(e); estPorRef.set(k, a); }
  // JSON (consumido pelo painel do admin) — mesma informação, sem HTML.
  if ((c.req.query("format") || "") === "json") {
    return c.json({
      busca,
      produtos: prod.results,
      receita: rec,
      estoque_por_peca: Object.fromEntries([...estPorRef.entries()]),
      pecas_sem_espelho: refList.filter((r) => !(estPorRef.get(r) || []).length),
    });
  }
  // monta HTML
  const tabProd = (prod.results as { ref: string; nome: string | null; estoque_geral: number | null; cores: string | null; tamanhos: string | null; inativo: number }[]).map((p) => {
    let nc = 0, nt = 0; try { nc = (JSON.parse(p.cores || "[]") as unknown[]).length; } catch { /* */ } try { nt = (JSON.parse(p.tamanhos || "[]") as unknown[]).length; } catch { /* */ }
    return `<tr><td><b>${esc(p.ref)}</b></td><td>${esc(p.nome)}</td><td style="text-align:right">${esc(p.estoque_geral)}</td><td style="text-align:center">${nc}</td><td style="text-align:center">${nt}</td><td style="text-align:center">${p.inativo ? "sim" : "não"}</td></tr>`;
  }).join("");
  const tabRec = rec.map((r) => `<tr><td><b>${esc(r.kit_ref)}</b></td><td>${esc(r.componente_ref)}</td><td style="text-align:center">${esc(r.quantidade)}</td><td style="text-align:center">${esc(r.tamanho)}</td></tr>`).join("");
  const blocosEst = refList.map((ref) => {
    const rows = (estPorRef.get(ref) || []);
    if (!rows.length) return `<h3>${esc(ref)} <span style="color:#b91c1c;font-weight:400">— sem linhas no erp_estoque (não espelhado por cor)</span></h3>`;
    const body = rows.map((e) => `<tr><td>${esc(e.tamanho)}</td><td>${esc(e.cor)}</td><td style="text-align:right">${esc(e.saldo)}</td></tr>`).join("");
    return `<h3>${esc(ref)} <span style="color:#555;font-weight:400">(${rows.length} linha(s))</span></h3><table><thead><tr><th>Tamanho</th><th>Cor</th><th>Saldo</th></tr></thead><tbody>${body}</tbody></table>`;
  }).join("");
  const html = `<!doctype html><html lang="pt-br"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Diagnóstico — ${esc(busca)}</title>
<style>body{font-family:system-ui,-apple-system,sans-serif;margin:0;background:#f6f4ef;color:#2c2721;padding:18px}h1{font-size:20px}h2{font-size:16px;margin-top:26px;border-bottom:2px solid #e2dccf;padding-bottom:4px}h3{font-size:14px;margin:18px 0 6px}table{border-collapse:collapse;width:100%;max-width:720px;background:#fff;border:1px solid #e2dccf;border-radius:8px;overflow:hidden;font-size:13px}th,td{padding:6px 10px;border-bottom:1px solid #eee;text-align:left}th{background:#faf7f1;font-size:11px;text-transform:uppercase;letter-spacing:.03em;color:#6b6358}.muted{color:#6b6358;font-size:13px}</style></head>
<body><h1>Diagnóstico de estoque — "${esc(busca)}"</h1>
<p class="muted">Mostra, direto do espelho (erp_produtos / erp_kit_receita / erp_estoque), de onde vem cada número. Troque a busca na URL: <code>?busca=balls</code>.</p>
<h2>1) Produtos encontrados (erp_produtos)</h2><table><thead><tr><th>Ref</th><th>Nome</th><th>Estoque geral</th><th>#cores</th><th>#tam</th><th>inativo</th></tr></thead><tbody>${tabProd || '<tr><td colspan="6">nada</td></tr>'}</tbody></table>
<h2>2) Receita do(s) kit(s) (erp_kit_receita)</h2><table><thead><tr><th>Kit</th><th>Componente</th><th>Qtd</th><th>Tam</th></tr></thead><tbody>${tabRec || '<tr><td colspan="4">nenhum kit nessa busca</td></tr>'}</tbody></table>
<h2>3) Saldo por cor e tamanho de cada peça (erp_estoque)</h2>${blocosEst || '<p class="muted">sem dados</p>'}
</body></html>`;
  return c.html(html);
});

// ── AUDITORIA Syntech × catálogo ────────────────────────────────────────────────
// Mostra, direto do espelho do Syntech: 1) cada PEÇA e seus tamanhos (CÓDIGO → MEDIDA
// real — lembrando que o código é POR PEÇA, não global); 2) os PROBLEMAS (kit sem
// receita, componente sem a medida do código usado, quantidade estranha, ref com lixo,
// nomes duplicados). Aberto sem login (só dados de catálogo, nada sensível), igual aos
// outros diag. Lido em /api/integracao/diag-auditoria (?format=json pro JSON cru).
integracao.get("/diag-auditoria", async (c) => {
  // Auditoria é sensível (lista produtos/estoque/receitas) → exige ADMIN logado (ou o token da ponte).
  const recAud = (c.req.header("X-Integracao-Token") || c.req.query("token") || "").trim();
  if (!tokenPonteOk(c.env, recAud)) {
    const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
    if (!g.u.admin) return c.json({ erro: "so_admin", msg: "Só o admin pode abrir a auditoria." }, 403);
  }
  const esc = (s: unknown) => String(s ?? "").replace(/[&<>]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[ch] || ch));
  const ehMedida = (m: string) => /\d\s*[x×]\s*\d/i.test(String(m || ""));
  const { results: prods } = await c.env.DB.prepare(
    "SELECT ref, nome, tamanhos, COALESCE(estoque_geral,0) AS estoque_geral, COALESCE(inativo,0) AS inativo FROM erp_produtos"
  ).all<{ ref: string; nome: string | null; tamanhos: string | null; estoque_geral: number; inativo: number }>().catch(() => ({ results: [] as { ref: string; nome: string | null; tamanhos: string | null; estoque_geral: number; inativo: number }[] }));
  const { results: rec } = await c.env.DB.prepare(
    "SELECT kit_ref, componente_ref, quantidade, tamanho FROM erp_kit_receita ORDER BY kit_ref, componente_ref"
  ).all<{ kit_ref: string; componente_ref: string; quantidade: number; tamanho: string | null }>().catch(() => ({ results: [] as { kit_ref: string; componente_ref: string; quantidade: number; tamanho: string | null }[] }));
  // saldo REAL por ref (soma do erp_estoque) — pra mostrar o que aparece ou não na Edição Limitada.
  const { results: estRows } = await c.env.DB.prepare("SELECT ref, SUM(saldo) AS s FROM erp_estoque GROUP BY ref").all<{ ref: string | null; s: number | null }>().catch(() => ({ results: [] as { ref: string | null; s: number | null }[] }));
  const saldoDe = new Map<string, number>();
  for (const e of estRows) saldoDe.set(String(e.ref || "").trim(), Number(e.s) || 0);

  // tamanhos por peça: ref -> { nome, map(codigo->medida), list }
  const tamsDe = new Map<string, { nome: string; map: Map<string, string>; list: { cod: string; med: string }[] }>();
  for (const p of prods) {
    const map = new Map<string, string>(); const list: { cod: string; med: string }[] = [];
    try {
      const a = JSON.parse(p.tamanhos || "[]");
      if (Array.isArray(a)) for (const t of a) {
        const cod = String((t && typeof t === "object" ? (t.tamanho ?? "") : "")).trim();
        const med = String((t && typeof t === "object" ? (t.medida ?? t.tamanho ?? "") : t) ?? "").trim();
        if (cod || med) { if (cod) map.set(cod.toLowerCase(), med); list.push({ cod, med }); }
      }
    } catch { /* tamanhos inválido */ }
    tamsDe.set(p.ref, { nome: String(p.nome || p.ref), map, list });
  }
  const temReceita = new Set(rec.map((r) => r.kit_ref));
  const compRefs = new Set(rec.map((r) => r.componente_ref).filter(Boolean));

  // PROBLEMAS
  const kitSemReceita = prods.filter((p) => /\bKIT\b/i.test(String(p.nome || "")) && /\b(QUEEN|KING|CASAL|MANTA)\b/i.test(String(p.nome || "")) && !temReceita.has(p.ref)).map((p) => ({ ref: p.ref, nome: String(p.nome || "") }));
  const refLixo = prods.filter((p) => p.ref !== p.ref.trim() || /[\t\n\r]/.test(p.ref) || /\s/.test(p.ref)).map((p) => ({ ref: p.ref, nome: String(p.nome || "") }));
  const porNome = new Map<string, string[]>();
  for (const p of prods) { const k = String(p.nome || "").trim().toUpperCase(); if (!k) continue; const a = porNome.get(k) || []; a.push(p.ref); porNome.set(k, a); }
  const duplicados = [...porNome.entries()].filter(([, refs]) => refs.length > 1);
  const compSemMedida: { kit: string; comp: string; cod: string; nomeComp: string }[] = [];
  const qtdEstranha: { kit: string; comp: string; qtd: number; nomeComp: string }[] = [];
  for (const r of rec) {
    const cod = String(r.tamanho || "").trim().toLowerCase();
    const peca = tamsDe.get(r.componente_ref);
    const med = cod && peca ? peca.map.get(cod) : "";
    if (!med || !ehMedida(med)) compSemMedida.push({ kit: r.kit_ref, comp: r.componente_ref, cod: String(r.tamanho || ""), nomeComp: peca?.nome || r.componente_ref });
    const q = Number(r.quantidade) || 0; if (q > 4 || q < 1) qtdEstranha.push({ kit: r.kit_ref, comp: r.componente_ref, qtd: q, nomeComp: peca?.nome || r.componente_ref });
  }
  // EDIÇÃO LIMITADA: refs ED… — aparece no catálogo SÓ com saldo real (some quando zera).
  const elCands = prods.filter((p) => /^ED\d/i.test(String(p.ref || ""))).map((p) => ({ ref: p.ref, nome: String(p.nome || ""), saldo: saldoDe.get(p.ref.trim()) || 0 })).sort((a, b) => (b.saldo - a.saldo) || a.ref.localeCompare(b.ref));
  const elAparece = elCands.filter((x) => x.saldo > 0);

  if ((c.req.query("format") || "") === "json") {
    return c.json({
      total_pecas: prods.length, total_receitas: temReceita.size,
      pecas: [...tamsDe.entries()].map(([ref, v]) => ({ ref, nome: v.nome, tamanhos: v.list })),
      edicao_limitada: { total: elCands.length, aparecem: elAparece.length, itens: elCands },
      problemas: { kit_sem_receita: kitSemReceita, componente_sem_medida: compSemMedida, quantidade_estranha: qtdEstranha, ref_com_lixo: refLixo, nomes_duplicados: duplicados.map(([n, refs]) => ({ nome: n, refs })) },
    });
  }

  // PEÇAS (só as que são componentes de kit ou têm cara de peça KT…): código → medida
  const pecasKT = [...tamsDe.entries()].filter(([ref]) => compRefs.has(ref) || /^KT/i.test(ref) || /^\d+[A-Z]$/i.test(ref)).sort((a, b) => a[0].localeCompare(b[0]));
  const linhaPeca = pecasKT.map(([ref, v]) => {
    const tags = v.list.length
      ? v.list.map((t) => `<span class="tg ${ehMedida(t.med) ? "" : "bad"}">${esc(t.cod || "—")} → ${esc(t.med || "(sem medida)")}</span>`).join(" ")
      : '<span class="bad2">(sem tamanhos cadastrados)</span>';
    return `<tr><td><b>${esc(ref)}</b></td><td>${esc(v.nome)}</td><td>${tags}</td></tr>`;
  }).join("");

  const bloco = (titulo: string, cor: string, linhas: string, vazio: string) =>
    `<h2 style="border-color:${cor}">${titulo} <span class="ct">${linhas ? "" : "0"}</span></h2>` + (linhas ? `<table><tbody>${linhas}</tbody></table>` : `<p class="ok">✓ ${vazio}</p>`);

  const html = `<!doctype html><html lang="pt-br"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Auditoria Syntech × catálogo</title>
<style>body{font-family:system-ui,-apple-system,sans-serif;margin:0;background:#f6f4ef;color:#2c2721;padding:18px;max-width:900px;margin:0 auto}h1{font-size:20px}h2{font-size:15px;margin:26px 0 8px;border-bottom:2px solid #ad5033;padding-bottom:4px}.ct{font-size:12px;color:#b91c1c;font-weight:700}table{border-collapse:collapse;width:100%;background:#fff;border:1px solid #e2dccf;border-radius:8px;overflow:hidden;font-size:13px}td{padding:6px 10px;border-bottom:1px solid #eee;text-align:left;vertical-align:top}.tg{display:inline-block;background:#eef7ee;border:1px solid #c7e3c7;border-radius:6px;padding:1px 7px;margin:2px;font-size:12px;white-space:nowrap}.tg.bad{background:#fdecec;border-color:#f3b4b4;color:#b91c1c}.bad2{color:#b91c1c;font-weight:600}.ok{color:#15803d;font-size:13px}.muted{color:#6b6358;font-size:13px}code{background:#efe9df;padding:1px 5px;border-radius:4px}</style></head>
<body><h1>🔎 Auditoria Syntech × catálogo</h1>
<p class="muted">Tudo lido do espelho do Syntech (erp_produtos / erp_kit_receita). O <b>código de tamanho é por peça</b> (não é global). Veja <code>?format=json</code> pro dado cru.</p>
<h2>Peças e seus tamanhos (código → medida real)</h2>
<table><tbody>${linhaPeca || '<tr><td colspan="3" class="muted">nenhuma peça encontrada</td></tr>'}</tbody></table>
<h2 style="border-color:#7c3aed">🏷️ Edição Limitada (ref ED…) — ${elAparece.length} de ${elCands.length} aparecem no catálogo</h2>
<p class="muted">EL é promoção com estoque controlado: aparece <b>só com saldo</b> e <b>some quando zera</b>. Verde = tem estoque e está no catálogo; cinza = esgotado (oculto).</p>
<table><tbody>${elCands.map((x) => `<tr><td><b>${esc(x.ref)}</b></td><td>${esc(x.nome)}</td><td style="text-align:right">${esc(x.saldo)}</td><td>${x.saldo > 0 ? '<span style="color:#15803d;font-weight:700">✓ aparece</span>' : '<span class="muted">esgotado (oculto)</span>'}</td></tr>`).join("") || '<tr><td colspan="4" class="muted">nenhum produto ED cadastrado</td></tr>'}</tbody></table>
${bloco("⚠️ Kits SEM receita (somem do catálogo até cadastrar)", "#b91c1c", kitSemReceita.map((k) => `<tr><td><b>${esc(k.ref)}</b></td><td>${esc(k.nome)}</td></tr>`).join(""), "todo kit tem receita")}
${bloco("⚠️ Componente SEM medida pro código usado (fica sem medida na tela)", "#b91c1c", compSemMedida.map((x) => `<tr><td><b>${esc(x.kit)}</b></td><td>${esc(x.nomeComp)} (<code>${esc(x.comp)}</code>)</td><td>código <code>${esc(x.cod || "—")}</code> sem medida cadastrada</td></tr>`).join(""), "toda peça de receita tem a medida do seu código")}
${bloco("⚠️ Quantidade estranha na receita (esperado 1 peseira, 2 almofadas/capas)", "#d97706", qtdEstranha.map((x) => `<tr><td><b>${esc(x.kit)}</b></td><td>${esc(x.nomeComp)} (<code>${esc(x.comp)}</code>)</td><td>quantidade <b>${esc(x.qtd)}</b></td></tr>`).join(""), "quantidades ok")}
${bloco("⚠️ Ref com espaço/caractere invisível", "#d97706", refLixo.map((x) => `<tr><td><code>${esc(JSON.stringify(x.ref))}</code></td><td>${esc(x.nome)}</td></tr>`).join(""), "nenhuma ref com lixo")}
${bloco("⚠️ Nomes duplicados (mesma descrição, refs diferentes)", "#d97706", duplicados.map(([n, refs]) => `<tr><td>${esc(n)}</td><td>${refs.map((r) => `<code>${esc(r)}</code>`).join(" ")}</td></tr>`).join(""), "nenhum nome duplicado")}
</body></html>`;
  return c.html(html);
});

// ALERTA de peças do kit: avisa a equipe quando as peças não batem pra montar o kit
// (ex.: sobra peseira por falta de capa). Usado pelo popup no admin.
integracao.get("/kit-alertas", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const alertas = await kitAlertas(c.env).catch(() => []);
  return c.json({ alertas });
});

// STATUS da sincronização do ERP: quantos itens de estoque/produtos e QUANDO foi a
// última atualização da ponte. Serve pra saber se o espelho do estoque está "vivo".
integracao.get("/sync-status", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const est = await c.env.DB.prepare("SELECT COUNT(*) AS n, MAX(atualizado_em) AS ult FROM erp_estoque").first<{ n: number; ult: string | null }>().catch(() => null);
  const prod = await c.env.DB.prepare("SELECT COUNT(*) AS n, MAX(atualizado_em) AS ult FROM erp_produtos").first<{ n: number; ult: string | null }>().catch(() => null);
  let diag: unknown = null;
  try { const d = await c.env.DB.prepare("SELECT valor FROM config WHERE chave='estoque_diag'").first<{ valor: string | null }>(); diag = d?.valor ? JSON.parse(d.valor) : null; } catch { diag = null; }
  const pv = await c.env.DB.prepare("SELECT valor FROM config WHERE chave='ponte_versao'").first<{ valor: string | null }>().catch(() => null);
  return c.json({
    estoque: { itens: Number(est?.n) || 0, atualizado_em: est?.ult || null },
    produtos: { itens: Number(prod?.n) || 0, atualizado_em: prod?.ult || null },
    ponte_versao: pv?.valor || null,
    diag,
    agora: new Date().toISOString(),
  });
});

// Status da PONTE pro indicador no sistema: quando foi o último contato dela e se
// está em dia. A ponte roda ~a cada 2 min, então damos folga: até 5 min = ativa,
// até 15 min = atrasada, mais que isso = parada.
integracao.get("/ponte-status", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const row = await c.env.DB.prepare("SELECT valor FROM config WHERE chave='ponte_ultimo_contato'").first<{ valor: string | null }>().catch(() => null);
  const ultimo = row?.valor || null;
  let ha_segundos: number | null = null;
  if (ultimo) { const t = Date.parse(ultimo); if (!isNaN(t)) ha_segundos = Math.max(0, Math.round((Date.now() - t) / 1000)); }
  let status: "ativa" | "atrasada" | "parada" | "sem_dados" = "sem_dados";
  if (ha_segundos != null) status = ha_segundos <= 300 ? "ativa" : ha_segundos <= 900 ? "atrasada" : "parada";
  const vrow = await c.env.DB.prepare("SELECT valor FROM config WHERE chave='ponte_versao'").first<{ valor: string | null }>().catch(() => null);
  return c.json({ ultimo_contato: ultimo, ha_segundos, status, versao: vrow?.valor || null, agora: new Date().toISOString() });
});

// Zera o estoque espelhado (erp_estoque). A ponte repõe tudo na próxima rodada, já com a
// correção de cor — serve pra "começar do zero" o estoque e limpar linhas antigas.
integracao.post("/estoque-reset", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  await c.env.DB.prepare("DELETE FROM erp_estoque").run();
  return c.json({ ok: true });
});

// A ponte reporta o resultado da sincronização de estoque por cor (diagnóstico).
integracao.post("/estoque-diag", async (c) => {
  const recebido = (c.req.header("X-Integracao-Token") || "").trim();
  if (!tokenPonteOk(c.env, recebido)) return c.json({ error: "nao_autorizado" }, 401);
  const b = await c.req.json().catch(() => ({}));
  const valor = JSON.stringify({ ...(b as Record<string, unknown>), em: new Date().toISOString() }).slice(0, 4000);
  await c.env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES ('estoque_diag', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')").bind(valor).run();
  return c.json({ ok: true });
});

// ── DIAGNÓSTICO: a ponte manda a estrutura do banco do Syntech (uma vez) ───────
// Guardo cru na config (chave erp_diag) pra inspecionar os nomes das colunas de
// preço por tamanho. POST protegido por token (vem da ponte); GET pede sessão.
integracao.post("/diag", async (c) => {
  const recebido = (c.req.header("X-Integracao-Token") || "").trim();
  if (!tokenPonteOk(c.env, recebido)) return c.json({ error: "nao_autorizado" }, 401);
  const txt = await c.req.text();
  await c.env.DB.prepare(
    "INSERT INTO config (chave, valor, atualizado_em) VALUES ('erp_diag', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')"
  ).bind(txt.slice(0, 900000)).run();
  return c.json({ ok: true, bytes: txt.length });
});
// Diagnóstico LEVE das procedures APP_* (Fase 4). Guardado numa chave própria pra não
// colidir com o diagnóstico grande (erp_diag). Lido via GET /diag?pedido=procs.
integracao.post("/diag-procs", async (c) => {
  const recebido = (c.req.header("X-Integracao-Token") || "").trim();
  if (!tokenPonteOk(c.env, recebido)) return c.json({ error: "nao_autorizado" }, 401);
  const txt = await c.req.text();
  await c.env.DB.prepare(
    "INSERT INTO config (chave, valor, atualizado_em) VALUES ('erp_diag_procs', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')"
  ).bind(txt.slice(0, 200000)).run();
  return c.json({ ok: true, bytes: txt.length });
});
// Diagnóstico de ESTOQUE (viabilidade de dar entrada pela ponte): procedures + tabelas de
// movimento/entrada (só estrutura, sem dados). Lido via GET /diag?pedido=estoque.
integracao.post("/diag-estoque", async (c) => {
  const recebido = (c.req.header("X-Integracao-Token") || "").trim();
  if (!tokenPonteOk(c.env, recebido)) return c.json({ error: "nao_autorizado" }, 401);
  const txt = await c.req.text();
  await c.env.DB.prepare(
    "INSERT INTO config (chave, valor, atualizado_em) VALUES ('erp_diag_estoque', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')"
  ).bind(txt.slice(0, 300000)).run();
  return c.json({ ok: true, bytes: txt.length });
});
// Diagnóstico da ORDEM DE PRODUÇÃO (OP) do Syntech: tabelas/colunas/procedures/geradores
// de produção + amostra das OPs mais novas (pra mapear a OP criada lá). Lido via GET /diag?pedido=producao.
// Diagnóstico FINANCEIRO/FISCAL do Syntech (SÓ LEITURA, feito pela ponte uma vez): colunas, chaves, contagens,
// linhas de exemplo e o caminho pedido → nota → NF-e → títulos → baixas. Contém dados de clientes e valores:
// o POST exige o token da ponte e a leitura (GET /diag-financeiro) é SÓ do admin (ou do token da ponte).
integracao.post("/diag-financeiro", async (c) => {
  const recebido = (c.req.header("X-Integracao-Token") || "").trim();
  if (!tokenPonteOk(c.env, recebido)) return c.json({ error: "nao_autorizado" }, 401);
  const txt = await c.req.text();
  await c.env.DB.prepare(
    "INSERT INTO config (chave, valor, atualizado_em) VALUES ('erp_diag_financeiro', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')"
  ).bind(txt.slice(0, 900000)).run();
  return c.json({ ok: true, bytes: txt.length });
});
integracao.get("/diag-financeiro", async (c) => {
  const rec = (c.req.header("X-Integracao-Token") || "").trim();
  if (!tokenPonteOk(c.env, rec)) {
    const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
    if (!g.u.admin && !g.u.ia) return c.json({ erro: "so_admin", msg: "Só o admin (ou o usuário Claude IA, só leitura) lê o diagnóstico financeiro." }, 403);
  }
  const r = await c.env.DB.prepare("SELECT valor, atualizado_em FROM config WHERE chave='erp_diag_financeiro'").first<{ valor: string | null; atualizado_em: string | null }>();
  if (!r || !r.valor) return c.json({ vazio: true, msg: "A ponte ainda não mandou o diagnóstico financeiro." });
  let d: Record<string, unknown> = {};
  try { d = JSON.parse(r.valor); } catch { return c.json({ erro: "ilegivel" }); }
  const parte = (c.req.query("parte") || "").trim();
  if (!parte) return c.json({ quando: r.atualizado_em, versao: d.versao, partes: Object.keys(d), tabelas: Object.keys((d.tabelas as object) || {}) });
  if (parte === "tabela") { const t = (c.req.query("nome") || "").toUpperCase(); return c.json({ tabela: t, dados: (d.tabelas as Record<string, unknown>)?.[t] ?? null, chaves: (d.chaves as Record<string, unknown>)?.[t] ?? null }); }
  return c.json({ [parte]: d[parte] ?? null });
});
integracao.post("/diag-producao", async (c) => {
  const recebido = (c.req.header("X-Integracao-Token") || "").trim();
  if (!tokenPonteOk(c.env, recebido)) return c.json({ error: "nao_autorizado" }, 401);
  const txt = await c.req.text();
  await c.env.DB.prepare(
    "INSERT INTO config (chave, valor, atualizado_em) VALUES ('erp_diag_producao', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')"
  ).bind(txt.slice(0, 500000)).run();
  return c.json({ ok: true, bytes: txt.length });
});
// Diagnóstico da RECEITA DO KIT no Syntech (tabelas/colunas com KIT). Lido via GET /diag?pedido=kit.
integracao.post("/diag-kit", async (c) => {
  const recebido = (c.req.header("X-Integracao-Token") || "").trim();
  if (!tokenPonteOk(c.env, recebido)) return c.json({ error: "nao_autorizado" }, 401);
  const txt = await c.req.text();
  await c.env.DB.prepare(
    "INSERT INTO config (chave, valor, atualizado_em) VALUES ('erp_diag_kit', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')"
  ).bind(txt.slice(0, 300000)).run();
  return c.json({ ok: true, bytes: txt.length });
});
// RECEITA DO KIT (tabela INSUMOS_PROD do Syntech). A ponte manda a lista toda e aqui
// a gente SUBSTITUI a tabela erp_kit_receita inteira (é pequena). Protegido por token.
integracao.post("/kits", async (c) => {
  const recebido = (c.req.header("X-Integracao-Token") || "").trim();
  if (!tokenPonteOk(c.env, recebido)) return c.json({ error: "nao_autorizado" }, 401);
  type KitIn = { kit?: string; componente?: string; quantidade?: number | string; tamanho?: string };
  const b = await c.req.json<{ itens?: KitIn[] }>().catch(() => ({} as { itens?: KitIn[] }));
  const itens: KitIn[] = Array.isArray(b.itens) ? b.itens : [];
  const norm = (s: unknown) => String(s ?? "").trim();
  // Dedup por (kit, componente) — a última linha vence (PK não aceita repetido).
  const mapa = new Map<string, KitIn>();
  for (const it of itens) {
    const kit = norm(it.kit), comp = norm(it.componente);
    if (!kit || !comp) continue;
    mapa.set(`${kit}|${comp}`.toLowerCase(), it);
  }
  // Tamanho que NÃO existe na peça da receita (ex.: manta CHESS: a receita diz KT1093-P 4K, mas o 4K só existe
  // na KT1093-M): usa a peça IRMÃ (mesmo número, outro sufixo) que tem esse tamanho. Sem irmã única, deixa como veio.
  const prods = ((await c.env.DB.prepare("SELECT ref, tamanhos FROM erp_produtos").all<{ ref: string; tamanhos: string | null }>().catch(() => ({ results: [] as { ref: string; tamanhos: string | null }[] }))).results) || [];
  const tamsDe = new Map<string, Set<string>>();
  for (const p of prods) {
    const st = new Set<string>();
    try { for (const t of JSON.parse(p.tamanhos || "[]")) { const v = String((t && t.tamanho) ?? "").trim().toLowerCase(); if (v) st.add(v); } } catch { /* sem tamanhos */ }
    tamsDe.set(String(p.ref).trim().toUpperCase(), st);
  }
  const resolverComp = (comp: string, tam: string): string => {
    const t = tam.trim().toLowerCase(); const ref = comp.toUpperCase();
    const proprios = tamsDe.get(ref);
    if (!t || !proprios || !proprios.size || proprios.has(t)) return comp;
    const i = ref.lastIndexOf("-"); if (i < 0) return comp;
    const pref = ref.slice(0, i + 1);
    const irmas = [...tamsDe.entries()].filter(([r, st]) => r !== ref && r.startsWith(pref) && st.has(t)).map(([r]) => r);
    return irmas.length === 1 ? irmas[0] : comp;
  };
  const stmts = [c.env.DB.prepare("DELETE FROM erp_kit_receita")];
  const vistos = new Set<string>();
  for (const it of mapa.values()) {
    const compFinal = resolverComp(norm(it.componente), norm(it.tamanho));
    const chave = (norm(it.kit) + "|" + compFinal).toLowerCase();
    if (vistos.has(chave)) continue; // a chave (kit, componente) não aceita repetido
    vistos.add(chave);
    stmts.push(c.env.DB.prepare(
      "INSERT INTO erp_kit_receita (kit_ref, componente_ref, quantidade, tamanho, atualizado_em) VALUES (?, ?, ?, ?, datetime('now'))"
    ).bind(norm(it.kit), compFinal, Number(it.quantidade) || 1, norm(it.tamanho) || null));
  }
  await c.env.DB.batch(stmts);
  return c.json({ ok: true, n: stmts.length - 1 });
});
integracao.get("/diag", async (c) => {
  // ?pedido=envio → resposta CRUA da Z-API do ÚLTIMO envio (pra ver por que uma mensagem
  // não chegou, inclusive em grupo). Liberado sem login pra abrir direto no navegador.
  if (c.req.query("pedido") === "envio") {
    const r = await c.env.DB.prepare("SELECT valor, atualizado_em FROM config WHERE chave='webhook_send_ultimo'").first<{ valor: string | null; atualizado_em: string | null }>();
    if (!r || !r.valor) return c.json({ vazio: true, msg: "Ainda não há registro de envio. Mande uma mensagem pelo sistema e abra este link de novo." });
    let obj: unknown = null; try { obj = JSON.parse(r.valor); } catch { obj = r.valor; }
    return c.json({ atualizado_em: r.atualizado_em, ultimo_envio: obj });
  }
  // ?pedido=kit → receita do kit (só a ESTRUTURA das tabelas/colunas/amostra, nada
  // sensível). Liberado SEM login pra a dona conseguir abrir direto no navegador.
  if (c.req.query("pedido") === "kit") {
    const kr = await c.env.DB.prepare("SELECT valor, atualizado_em FROM config WHERE chave='erp_diag_kit'").first<{ valor: string | null; atualizado_em: string | null }>();
    if (!kr || !kr.valor) return c.json({ vazio: true, msg: "Ainda não recebi o diagnóstico de kit da ponte. Rode a ponte e tente de novo." });
    let obj: unknown = null; try { obj = JSON.parse(kr.valor); } catch { obj = kr.valor; }
    return c.json({ atualizado_em: kr.atualizado_em, diag: obj });
  }
  // ?pedido=kits → a RECEITA já espelhada (erp_kit_receita), agrupada por kit. Liberado
  // sem login (só códigos/quantidades, nada sensível) pra conferir a sincronização.
  if (c.req.query("pedido") === "kits") {
    const { results } = await c.env.DB.prepare(
      "SELECT r.kit_ref, p1.nome AS kit_nome, p1.preco_atacado AS kit_preco, r.componente_ref, p2.nome AS componente_nome, " +
      "r.quantidade, r.tamanho, p2.estoque_geral AS componente_estoque, p2.preco_atacado AS comp_atacado, p2.preco_varejo AS comp_varejo " +
      "FROM erp_kit_receita r " +
      "LEFT JOIN erp_produtos p1 ON p1.ref = r.kit_ref " +
      "LEFT JOIN erp_produtos p2 ON p2.ref = r.componente_ref " +
      "ORDER BY r.kit_ref, r.componente_ref"
    ).all<{ kit_ref: string; kit_nome: string | null; kit_preco: number | null; componente_ref: string; componente_nome: string | null; quantidade: number; tamanho: string | null; componente_estoque: number | null; comp_atacado: number | null; comp_varejo: number | null }>();
    const kits: Record<string, { nome: string | null; preco_kit: number; estoque_vivo: number; soma_pecas: number; componentes: { ref: string; nome: string | null; quantidade: number; tamanho: string | null; estoque: number; preco_atacado: number; preco_varejo: number }[] }> = {};
    for (const r of results) {
      const k = (kits[r.kit_ref] ||= { nome: r.kit_nome, preco_kit: Number(r.kit_preco) || 0, estoque_vivo: Infinity, soma_pecas: 0, componentes: [] });
      const est = Number(r.componente_estoque) || 0;
      const qtd = Number(r.quantidade) || 1;
      const pa = Number(r.comp_atacado) || 0, pv = Number(r.comp_varejo) || 0;
      k.componentes.push({ ref: r.componente_ref, nome: r.componente_nome, quantidade: qtd, tamanho: r.tamanho, estoque: est, preco_atacado: pa, preco_varejo: pv });
      k.soma_pecas = Math.round((k.soma_pecas + (pa || pv) * qtd) * 100) / 100;
      k.estoque_vivo = Math.min(k.estoque_vivo, Math.floor(est / qtd));
    }
    for (const k of Object.values(kits)) if (!isFinite(k.estoque_vivo)) k.estoque_vivo = 0;
    // Também lista TODOS os produtos cujo nome fala "KIT" (pra achar duplicado no catálogo).
    const { results: pk } = await c.env.DB.prepare(
      "SELECT ref, nome, estoque_geral, COALESCE(inativo,0) AS inativo FROM erp_produtos WHERE UPPER(COALESCE(nome,'')) LIKE '%KIT%' OR UPPER(COALESCE(ref,'')) LIKE '%1078%' ORDER BY nome"
    ).all<{ ref: string; nome: string | null; estoque_geral: number | null; inativo: number }>().catch(() => ({ results: [] as { ref: string; nome: string | null; estoque_geral: number | null; inativo: number }[] }));
    return c.json({ total_kits: Object.keys(kits).length, kits, produtos_kit: pk });
  }
  // ?pedido=fichas → nomes das FICHAS do catálogo antigo (foto/vídeo/textos) que tenham
  // "BALLS" no nome, pra eu ver de onde o kit pode herdar vídeo/textos. Sem login.
  if (c.req.query("pedido") === "fichas") {
    type FProd = { nome?: string; foto?: string; video?: string; blocos?: Record<string, unknown> };
    let base: Record<string, unknown> = {};
    try { base = (await lerDocumento(c.env, "catalogo/main")) || {}; } catch { base = {}; }
    const el = (base.edicao_limitada && typeof base.edicao_limitada === "object") ? (base.edicao_limitada as Record<string, unknown>) : {};
    const todos = [
      ...(Array.isArray(base.produtos) ? (base.produtos as FProd[]) : []),
      ...(Array.isArray(el.produtos) ? (el.produtos as FProd[]) : []),
    ];
    const lista = todos
      .filter((p) => /BALL|KIT/i.test(String(p?.nome || "")))
      .map((p) => ({ nome: p.nome || "", tem_foto: !!p.foto, tem_video: !!p.video, blocos: p.blocos && typeof p.blocos === "object" ? Object.keys(p.blocos) : [] }));
    return c.json({ total_fichas: todos.length, com_ball_ou_kit: lista });
  }
  // Aceita sessão (UI) OU o token de integração (pra eu, dev, inspecionar sem login).
  const recebido = (c.req.header("X-Integracao-Token") || c.req.query("token") || "").trim();
  const temToken = tokenPonteOk(c.env, recebido);
  if (!temToken) { const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro; }
  // ?pedido=tabelas → só o ESQUEMA (nomes de tabela + colunas) que a ponte já mapeou,
  // do diagnóstico guardado (erp_diag). Nada de dados. Protegido (exige login OU token,
  // como o resto deste GET). ?q=GUIA filtra por nome de tabela/coluna; sem q, destaca as
  // que parecem de representante/vendedor/comissão. Serve pra montar a sincronização de reps.
  if (c.req.query("pedido") === "tabelas") {
    const r = await c.env.DB.prepare("SELECT valor, atualizado_em FROM config WHERE chave='erp_diag'").first<{ valor: string | null; atualizado_em: string | null }>();
    if (!r || !r.valor) return c.json({ vazio: true, msg: "Ainda não recebi o diagnóstico da ponte." });
    let d: { quando?: string; tabelas?: { nome: string; colunas: string[] }[] } = {};
    try { d = JSON.parse(r.valor); } catch { return c.json({ erro: "diag ilegível" }); }
    const tabs = Array.isArray(d.tabelas) ? d.tabelas : [];
    const q = (c.req.query("q") || "").toUpperCase().trim();
    const alvo = q || "GUIA|REPRES|VEND|COMISS|FANTASIA|AGENTE";
    const re = new RegExp(alvo);
    const casa = tabs
      .filter((t) => re.test(String(t.nome).toUpperCase()) || (t.colunas || []).some((cc) => re.test(String(cc).toUpperCase())))
      .map((t) => ({ nome: t.nome, colunas: t.colunas }));
    return c.json({ quando: d.quando || r.atualizado_em, total_tabelas: tabs.length, nomes: tabs.map((t) => t.nome), casam: casa });
  }
  // ?pedido=estoque → viabilidade de dar ENTRADA de estoque pela ponte: procedures e tabelas
  // ligadas a estoque/movimento/entrada (só estrutura). Sem login (nada sensível, só nomes).
  if (c.req.query("pedido") === "estoque") {
    const er = await c.env.DB.prepare("SELECT valor, atualizado_em FROM config WHERE chave='erp_diag_estoque'").first<{ valor: string | null; atualizado_em: string | null }>();
    if (!er || !er.valor) return c.json({ pronto: false, aviso: "A ponte ainda não mandou o mapa de estoque. Espere a ponte atualizar e rodar (~2-5 min) e abra de novo." });
    type EstSrc = { quando?: string; procedures?: Record<string, { campo: string; dir: string }[]>; tabelas?: Record<string, string[]>; erros?: string[] };
    let src: EstSrc | null = null;
    try { src = JSON.parse(er.valor) as EstSrc; } catch { /* ignora */ }
    if (!src) return c.json({ pronto: false, aviso: "Mapa de estoque ilegível; aguarde a próxima rodada da ponte." });
    const procedures: Record<string, string> = {};
    for (const nome of Object.keys(src.procedures || {})) {
      const ins = (src.procedures![nome] || []).filter((x) => x.dir === "in").map((x) => x.campo);
      const outs = (src.procedures![nome] || []).filter((x) => x.dir === "out").map((x) => x.campo);
      procedures[nome] = `(${ins.join(", ")})` + (outs.length ? ` → ${outs.join(", ")}` : "");
    }
    return c.json({
      quando: src.quando || er.atualizado_em,
      total_procedures: Object.keys(procedures).length,
      procedures,
      total_tabelas: Object.keys(src.tabelas || {}).length,
      tabelas: src.tabelas || {},
      erros: src.erros || [],
    });
  }
  // ?pedido=producao → mapa da ORDEM DE PRODUÇÃO (OP) do Syntech: procedures/geradores/
  // tabelas de produção + amostra das OPs mais novas, pra eu montar a leitura da OP.
  if (c.req.query("pedido") === "producao") {
    const pr = await c.env.DB.prepare("SELECT valor, atualizado_em FROM config WHERE chave='erp_diag_producao'").first<{ valor: string | null; atualizado_em: string | null }>();
    if (!pr || !pr.valor) return c.json({ pronto: false, aviso: "A ponte ainda não mandou o mapa de produção. Gere a OP no Syntech, espere a ponte atualizar e rodar (~2-5 min) e abra de novo." });
    type ProdSrc = { quando?: string; procedures?: Record<string, { campo: string; dir: string }[]>; geradores?: { nome: string; valor: number | null }[]; tabelas?: Record<string, string[]>; colunas?: Record<string, { campo: string; tipo: number; obrigatorio: boolean }[]>; amostras?: Record<string, Record<string, unknown>[]>; contagem?: Record<string, number | null>; erros?: string[] };
    let src: ProdSrc | null = null;
    try { src = JSON.parse(pr.valor) as ProdSrc; } catch { /* ignora */ }
    if (!src) return c.json({ pronto: false, aviso: "Mapa de produção ilegível; aguarde a próxima rodada da ponte." });
    const procedures: Record<string, string> = {};
    for (const nome of Object.keys(src.procedures || {})) {
      const ins = (src.procedures![nome] || []).filter((x) => x.dir === "in").map((x) => x.campo);
      const outs = (src.procedures![nome] || []).filter((x) => x.dir === "out").map((x) => x.campo);
      procedures[nome] = `(${ins.join(", ")})` + (outs.length ? ` → ${outs.join(", ")}` : "");
    }
    return c.json({
      pronto: true,
      quando: src.quando || pr.atualizado_em,
      total_procedures: Object.keys(procedures).length,
      procedures,
      geradores: src.geradores || [],
      total_tabelas: Object.keys(src.tabelas || {}).length,
      tabelas: src.tabelas || {},
      contagem: src.contagem || {},
      amostras: src.amostras || {},
      erros: src.erros || [],
    });
  }
  // ?pedido=procs → confirmação LEVE das procedures APP_* (Fase 4). Lê do diagnóstico
  // minúsculo dedicado (erp_diag_procs); se não houver, cai de volta no erp_diag.pedido.
  if (c.req.query("pedido") === "procs") {
    type ProcSrc = {
      quando?: string;
      procedures?: Record<string, { campo: string; ordem: number; dir: string; tipo: number; tam: number }[]>;
      triggers?: Record<string, { nome: string; tipo: number; seq: number; inativo: boolean }[]>;
      erros?: string[];
    };
    let src: ProcSrc | null = null;
    let quando: string | null = null;
    const pr = await c.env.DB.prepare("SELECT valor, atualizado_em FROM config WHERE chave='erp_diag_procs'").first<{ valor: string | null; atualizado_em: string | null }>();
    if (pr && pr.valor) { try { src = JSON.parse(pr.valor) as ProcSrc; quando = (src.quando || pr.atualizado_em) ?? null; } catch { /* ignora */ } }
    if (!src || !src.procedures) {
      const dr = await c.env.DB.prepare("SELECT valor, atualizado_em FROM config WHERE chave='erp_diag'").first<{ valor: string | null; atualizado_em: string | null }>();
      if (dr && dr.valor) { try { const dd = JSON.parse(dr.valor) as { pedido?: ProcSrc; quando?: string }; if (dd.pedido && dd.pedido.procedures) { src = dd.pedido; quando = (dd.quando || dr.atualizado_em) ?? null; } } catch { /* ignora */ } }
    }
    if (!src || !src.procedures) return c.json({ pronto: false, aviso: "A ponte ainda não confirmou as procedures. Espere a ponte rodar (~2 min)." });
    const procedures: Record<string, string> = {};
    for (const nome of Object.keys(src.procedures || {})) {
      const ins = (src.procedures[nome] || []).filter((x) => x.dir === "in").map((x) => x.campo);
      const outs = (src.procedures[nome] || []).filter((x) => x.dir === "out").map((x) => x.campo);
      procedures[nome] = `(${ins.join(", ")})` + (outs.length ? ` → ${outs.join(", ")}` : "");
    }
    const triggers: Record<string, string[]> = {};
    for (const t of Object.keys(src.triggers || {})) triggers[t] = (src.triggers![t] || []).map((x) => `${x.nome}${x.inativo ? " (inativo)" : ""}`);
    return c.json({ pronto: true, quando, procedures, procedures_detalhe: src.procedures || {}, triggers, erros: src.erros || [] });
  }
  const row = await c.env.DB.prepare("SELECT valor, atualizado_em FROM config WHERE chave='erp_diag'").first<{ valor: string | null; atualizado_em: string | null }>();
  if (!row || !row.valor) return c.json({ pronto: false, aviso: "A ponte ainda não mandou o diagnóstico. Espere a ponte rodar (~2 min)." });
  // ?raw=1 devolve o JSON completo; senão um resumo focado em preços/tamanhos.
  if (c.req.query("raw") === "1") return new Response(row.valor, { headers: { "Content-Type": "application/json; charset=utf-8" } });
  let d: { tabelas?: { nome: string; colunas: string[] }[]; amostras?: Record<string, unknown[]>; erros?: string[]; quando?: string; pedido?: unknown } = {};
  try { d = JSON.parse(row.valor); } catch { return c.json({ pronto: true, erro: "json_invalido", quando: row.atualizado_em }); }
  // ?pedido=1 → resumo ENXUTO da estrutura de escrita de pedido (Fase 4):
  // só os campos obrigatórios, geradores com valor, e a amostra de um pedido real.
  // ?pedido=full → o objeto completo (grande).
  if (c.req.query("pedido")) {
    const p = (d.pedido || {}) as {
      colunas?: Record<string, { campo: string; obrigatorio: boolean; tipo: number; tam: number }[]>;
      geradores?: { nome: string; valor: number | null }[];
      amostra?: { pedido?: Record<string, unknown>; itens?: unknown[]; cores?: unknown[] };
      outras?: Record<string, unknown[]>;
      procedures?: Record<string, { campo: string; ordem: number; dir: string; tipo: number; tam: number }[]>;
      triggers?: Record<string, { nome: string; tipo: number; seq: number; inativo: boolean; fonte: string | null }[]>;
      erros?: string[];
    };
    if (c.req.query("pedido") === "full") return c.json({ pronto: true, quando: d.quando || row.atualizado_em, pedido: d.pedido || null });
    const obrigatorios: Record<string, string[]> = {};
    for (const t of Object.keys(p.colunas || {})) obrigatorios[t] = (p.colunas![t] || []).filter((x) => x.obrigatorio).map((x) => x.campo);
    const outras_qtd: Record<string, number> = {};
    for (const t of Object.keys(p.outras || {})) outras_qtd[t] = Array.isArray(p.outras![t]) ? p.outras![t].length : 0;
    return c.json({
      pronto: true, quando: d.quando || row.atualizado_em,
      obrigatorios,
      geradores_com_valor: (p.geradores || []).filter((g) => g.valor != null),
      amostra: p.amostra || null,
      outras_qtd,
      erros: p.erros || [],
    });
  }
  const tabelas = Array.isArray(d.tabelas) ? d.tabelas : [];
  const tamProd = tabelas.find((t) => t.nome === "TAMANHO_PROD");
  const produtos = tabelas.find((t) => t.nome === "PRODUTOS");
  return c.json({
    pronto: true,
    quando: d.quando || row.atualizado_em,
    total_tabelas: tabelas.length,
    TAMANHO_PROD_colunas: tamProd?.colunas || null,
    PRODUTOS_colunas: produtos?.colunas || null,
    amostra_TAMANHO_PROD: d.amostras?.["TAMANHO_PROD"] || null,
    amostra_PRODUTOS: d.amostras?.["PRODUTOS"] || null,
    outras_amostras: Object.keys(d.amostras || {}).filter((k) => k !== "TAMANHO_PROD" && k !== "PRODUTOS"),
    erros: d.erros || [],
  });
});

// ── CONFERE os preços por tamanho que vieram do ERP ────────────────────────────
// Mostra uma amostra legível (ref, nome, cada tamanho com atacado/varejo) pra
// confirmar que o preço por tamanho chegou. Token OU sessão.
integracao.get("/catalogo-precos", async (c) => {
  const recebido = (c.req.header("X-Integracao-Token") || c.req.query("token") || "").trim();
  if (!tokenPonteOk(c.env, recebido)) { const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro; }
  const { results } = await c.env.DB.prepare(
    "SELECT ref, nome, tamanhos FROM erp_produtos WHERE COALESCE(inativo,0)=0 ORDER BY nome LIMIT 25"
  ).all<{ ref: string; nome: string | null; tamanhos: string | null }>();
  type T = { medida?: string; tamanho?: string; atacado?: number; varejo?: number };
  const amostra = (results || []).map((p) => {
    let ts: unknown[] = []; try { const a = JSON.parse(p.tamanhos || "[]"); ts = Array.isArray(a) ? a : []; } catch { /* vazio */ }
    const tamanhos = ts.map((t) => typeof t === "string"
      ? { medida: t, atacado: null, varejo: null }
      : { medida: (t as T).medida || (t as T).tamanho || "", atacado: (t as T).atacado ?? null, varejo: (t as T).varejo ?? null });
    return { ref: p.ref, nome: p.nome, tamanhos };
  });
  const com_preco = amostra.filter((p) => p.tamanhos.some((t) => Number(t.atacado) > 0)).length;
  return c.json({ total_produtos: results?.length || 0, com_preco, aviso: com_preco ? "Preços por tamanho OK ✓" : "Ainda sem preço por tamanho — espere a ponte re-puxar (~4 min).", amostra });
});

// ── GERADOR do catálogo no FORMATO DO SITE (prévia) ──────────────────────────────
// Transforma os produtos do ERP (erp_produtos + erp_estoque) no formato que o site
// (Firebase catalogo/main) espera: banco_cores, banco_tamanhos, produtos, estoque.
// É só PRÉVIA — não grava no site. Serve pra validar o formato antes de ligar.
function slugId(s: string, usados: Set<string>): string {
  let base = String(s || "").toLowerCase()
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "x";
  let id = base, i = 2;
  while (usados.has(id)) { id = `${base}-${i++}`; }
  usados.add(id);
  return id;
}
let _marcaT0 = Date.now(); let _marcaN = 0; const _marcas: string[] = [];
export function marcaIni(): void { _marcaT0 = Date.now(); _marcas.length = 0; _marcaN = 0; }
function marca(nome: string): void { _marcas.push(nome + ";dur=" + (Date.now() - _marcaT0)); }
export function marcasTexto(): string { return _marcas.join(", "); }
void _marcaN;
export async function gerarCatalogoSite(env: Env, interno: boolean | Visao | Pessoa = false, gestao = false): Promise<{
  banco_cores: { id: string; nome: string; hex: string; categoria: string; foto: string }[];
  banco_tamanhos: { id: string; nome: string; medida: string }[];
  produtos: unknown[];
  estoque: { atualizadoMs: number; itens: Record<string, Record<string, Record<string, number>>> };
  kit_pecas: Record<string, { c: string; q: number }[]>;
  _resumo: { produtos: number; cores: number; tamanhos: number; erros_kits?: string[] };
}> {
  const cfg = async (k: string) => ((await env.DB.prepare("SELECT valor FROM config WHERE chave=?").bind(k).first<{ valor: string | null }>().catch(() => null))?.valor || "").trim();
  // As leituras de configuração são independentes: vão ao banco ao mesmo tempo (antes eram uma de cada vez).
  const [cfgFotos, cfgMarkup, cfgDescEl, cfgDescModelo, cfgPreco] = await Promise.all([
    cfg("erp_fotos_base"), cfg("catalogo_markup_norte_pct"), cfg("desc_el_pct"), cfg("desc_el_modelo"), cfg("catalogo_preco"),
  ]);
  const fotosBase = (cfgFotos || "https://bigtricot.syntechsistemas.com").replace(/\/+$/, "");
  const markupNorte = Number(cfgMarkup) || 10;
  // DESCONTO MANUAL da Edição Limitada (%), escolhido na tela (chave desc_el_pct). Aplica-se a TODOS
  // os produtos EL (além de qualquer promoção do Syntech — vale o MAIOR). 0 = sem desconto manual.
  const descElManual = Math.max(0, Math.min(90, Math.round(Number(cfgDescEl) || 0)));
  // DESCONTO POR MODELO (Gestão de Catálogos › Edição Limitada): { REF_MAIÚSCULA: % }. Se o modelo tem valor (inclusive 0 = sem
  // desconto), ele vale NO LUGAR do geral e do Syntech; sem valor, segue a regra de sempre.
  let descElModelo: Record<string, number> = {};
  try { const o = JSON.parse(cfgDescModelo || "{}"); if (o && typeof o === "object") descElModelo = o as Record<string, number>; } catch { /* sem descontos por modelo */ }
  // Qual preço o catálogo mostra: "atacado" (lojista, padrão) ou "varejo" (consumidor).
  // Os dois vêm por tamanho do ERP (TAMANHO_PROD.PRECO_VENDA / PRECO_VENDA_LJ).
  const campoPreco = cfgPreco === "varejo" ? "varejo" : "atacado";

  // Produtos com código começando em "KT" são PEÇAS/COMPONENTES de kit — não entram
  // no catálogo (o kit "pai" aparece inteiro, com a composição no próprio nome).
  const { results: prodsRaw } = await env.DB.prepare(
    "SELECT ref, nome, classe, grupo, preco_varejo, preco_atacado, preco_varejo_promo, preco_atacado_promo, COALESCE(desconto_pct,0) AS desconto_pct, estoque_geral, cores, tamanhos FROM erp_produtos WHERE COALESCE(inativo,0)=0 AND (UPPER(COALESCE(ref,'')) NOT LIKE 'KT%' OR (UPPER(ref) GLOB 'KT[0-9]*' AND UPPER(ref) NOT LIKE '%-A' AND UPPER(COALESCE(grupo,'')) LIKE '%PRONTA%' AND ref NOT IN (SELECT componente_ref FROM erp_kit_receita WHERE componente_ref IS NOT NULL))) ORDER BY nome"
  ).all<{ ref: string; nome: string | null; classe: string | null; grupo: string | null; preco_varejo: number | null; preco_atacado: number | null; preco_varejo_promo: number | null; preco_atacado_promo: number | null; desconto_pct: number | null; estoque_geral: number | null; cores: string | null; tamanhos: string | null }>();
  // Ignora códigos bichados (com espaço/TAB no ref) — ex.: um duplicado "\tQC107855X35"
  // que o ERP gerou com um TAB grudado no código e polui o catálogo.
  const prods = prodsRaw.filter((p) => { const r = String(p.ref || ""); return r !== "" && !/\s/.test(r); });

  // DESCONTO (promoção) por referência, vindo do Syntech (PRODUTO.PROMOCAO='S' + DESCONTO_AUTO):
  // a ponte grava o preço já com desconto em preco_*_promo. Aqui derivamos o % (inteiro) a partir
  // do preço base vs. o preço promocional do MESMO campo que o catálogo exibe (atacado/varejo).
  // Só vale quando há promo < base. Usado SÓ na Edição Limitada (decisão do gestor).
  const descPctPorRef = new Map<string, number>();
  for (const p of prods) {
    // 1º: o percentual que a ponte manda direto (DESCONTO_AUTO) — robusto mesmo com preço por tamanho.
    let pct = Math.round(Number(p.desconto_pct) || 0);
    // 2º (fallback): deriva do preço base vs. promocional do cabeçalho, se a ponte ainda não mandou o %.
    if (pct <= 0) {
      const base = Number(campoPreco === "varejo" ? p.preco_varejo : p.preco_atacado) || 0;
      const promo = Number(campoPreco === "varejo" ? p.preco_varejo_promo : p.preco_atacado_promo) || 0;
      pct = base > 0 && promo > 0 && promo < base ? Math.round((1 - promo / base) * 100) : 0;
    }
    if (pct > 0 && pct < 100) descPctPorRef.set(p.ref, pct);
  }

  const idsCor = new Set<string>(), idsTam = new Set<string>();
  const corPorChave = new Map<string, { id: string; nome: string; hex: string; categoria: string; foto: string }>();
  const corIdPorNome = new Map<string, string>();
  const tamPorMedida = new Map<string, { id: string; nome: string; medida: string }>();
  const idCor = (nome: string, hex: string, categoria: string) => {
    // Identidade da cor = só o NOME (minúsculo, sem espaços nas pontas). O MESMO nome sempre
    // vira o MESMO id, não importa o hex nem de onde veio (produto, peça de kit ou estoque).
    // Antes a chave incluía o hex, então uma cor que só existe em peça de kit (ex.: "bege
    // novo", só na capa) ganhava um id diferente do estoque e "sumia" do catálogo.
    const chave = (nome || "").trim().toLowerCase() || ("#" + (hex || "").toLowerCase());
    let c = corPorChave.get(chave);
    if (!c) { c = { id: slugId(nome || hex || "cor", idsCor), nome: nome || "", hex: hex || "", categoria: categoria || "", foto: "" }; corPorChave.set(chave, c); if (nome) corIdPorNome.set((nome || "").trim().toLowerCase(), c.id); }
    else { if (!c.hex && hex) c.hex = hex; if (!c.categoria && categoria) c.categoria = categoria; if (!c.nome && nome) c.nome = nome; } // completa hex/cat se vier depois
    return c.id;
  };
  const idTam = (medida: string) => {
    const m = String(medida || "").trim();
    let t = tamPorMedida.get(m.toLowerCase());
    if (!t) { t = { id: slugId(m || "tam", idsTam), nome: m, medida: m }; tamPorMedida.set(m.toLowerCase(), t); }
    return t.id;
  };

  // O código do ERP diz o TIPO pela letra final: 8019A=Almofada, 8019C=Capa,
  // 8019P=Peseira/Manta. O número base (8019) é o MODELO. No site a gente mostra
  // UM produto por modelo (ex.: "GENEBRA") e, DENTRO dele, um grupo por tipo
  // (Almofada/Capa/Peseira-Manta), cada grupo com seus tamanhos. As cores ficam
  // no nível do produto (união das variações).
  // Títulos e ordem das seções iguais ao site: Mantas e Peseiras, Capas, Almofadas.
  const TIPO_NOME: Record<string, string> = { P: "Mantas e Peseiras", C: "Capas", A: "Almofadas", M: "Mantas", K: "Kits" };
  const TIPO_ORDEM: Record<string, number> = { P: 0, C: 1, A: 2, M: 3, K: 4 };
  // Código AVULSO (ex.: CL1090-C / CL1090-P, exclusivos de cliente): cada código é um produto próprio (cartão próprio).
  // KC/KA/QC/QA/MC/MA são KITS: o sufixo "ST" (sem tassel, ex.: QC1080-1ST) é OUTRO kit — não pode virar o mesmo código do kit com tassel.
  const baseCod = (ref: string) => (/^(KC|KA|QC|QA|MC|MA)\d/i.test(String(ref || "").trim()) ? String(ref || "").trim() : /^(ED|KT|PE)?\d/i.test(String(ref || "").trim()) ? ((ref || "").replace(/[A-Za-z]+$/, "") || ref || "") : (ref || ""));
  const tipoLetra = (ref: string) => { const m = (ref || "").match(/([A-Za-z])$/); return m ? m[1].toUpperCase() : ""; };
  // Tira só a palavra do TIPO no começo (ALMOFADA/CAPA/…) pra exibir o modelo limpo.
  // "KIT" é mantido de propósito: o nome do kit carrega a composição (ex.: "KIT ASPEN
  // +2- 55X35 C/ ENCHIMENTO"), então o cliente vê o nome E o que compõe o kit.
  const nomeModelo = (nome: string) => (nome || "").replace(/^\s*(ALMOFADAS?|CAPAS?|PESEIRAS?|MANTAS?|PESEIRA E MANTA)\s+/i, "").trim() || nome || "";

  // Mapeia o GRUPO do Syntech para a SEÇÃO do site. O site usa o campo "linha"
  // (polisoft/soft/natal/padrao) + a flag "pronta_entrega". Edição Limitada é
  // uma seção separada (edicao_limitada) — por ora cai em padrao, marcada.
  const secaoDoGrupo = (grupo: string): { linha: string; pronta_entrega: boolean; edicao_limitada: boolean } => {
    const g = (grupo || "").toLowerCase();
    if (g.includes("polisoft")) return { linha: "polisoft", pronta_entrega: false, edicao_limitada: false };
    if (g.includes("soft")) return { linha: "soft", pronta_entrega: false, edicao_limitada: false };
    if (g.includes("natal")) return { linha: "natal", pronta_entrega: false, edicao_limitada: false };
    if (g.includes("pronta")) return { linha: "padrao", pronta_entrega: true, edicao_limitada: false };
    if (g.includes("limitad") || g.includes("edic")) return { linha: "padrao", pronta_entrega: false, edicao_limitada: true };
    return { linha: "padrao", pronta_entrega: false, edicao_limitada: false };
  };

  type Linha = { id: string; cod: string; id_tamanho: string; sul: number; norte: number };
  type Variacao = { ref: string; descricao: string; base: string; letra: string; nomeModelo: string; grupo: string; foto: string; estoque: number; cores: { id_cor: string; oculta: boolean }[]; linhas: Linha[] };
  // tamanho pode vir como texto antigo ("45X45") ou objeto novo com preço por tamanho.
  type TamIn = { medida: string; tamanho?: string; atacado?: number; varejo?: number };
  const normTam = (t: unknown): TamIn => (typeof t === "string"
    ? { medida: t }
    : { medida: String((t as TamIn)?.medida || (t as TamIn)?.tamanho || "").trim(), tamanho: (t as TamIn)?.tamanho, atacado: Number((t as TamIn)?.atacado) || 0, varejo: Number((t as TamIn)?.varejo) || 0 });
  // AGRUPAMENTO MANUAL (Gestão de Catálogos): códigos escolhidos viram UM produto no catálogo (um cartão, com grupos por tipo).
  const agrupaCat = new Map<string, { modelo: string; nome: string }>();
  try { for (const r of (await env.DB.prepare("SELECT base, modelo, nome FROM catalogo_agrupa").all<{ base: string; modelo: string; nome: string | null }>()).results || []) agrupaCat.set(String(r.base).toLowerCase(), { modelo: String(r.modelo), nome: String(r.nome || "") }); } catch { /* sem agrupamento */ }
  const letraDoProduto = (p: { nome?: string | null; classe?: string | null }): string => {
    const n = String(p.nome || "").toUpperCase(), c = String(p.classe || "").toUpperCase();
    if (/\bPES\b|PESEIRA|MANTA/.test(n)) return "P";
    if (c.includes("CAPA") || /\bCAPA\b/.test(n)) return "C";
    if (/\bALM\b|ALMOFADA/.test(n)) return "A";
    return "";
  };
  marca("cat_ate_agrupa"); const cadCores = await carregarCores(env); marca("cat_cores"); // regra única de cor (src/cores-kit)
  const variacoes: Variacao[] = prods.map((p) => {
    const tamanhos = ((): TamIn[] => { try { const a = JSON.parse(p.tamanhos || "[]"); return (Array.isArray(a) ? a : []).map(normTam).filter((x) => x.medida); } catch { return []; } })();
    // preço de fallback (nível do produto) — usado só se o tamanho não trouxer preço.
    const fb = Number(campoPreco === "varejo" ? p.preco_varejo : p.preco_atacado) || 0;
    // Sem tamanho (ou genérico, ex.: "tam"): usa a medida da DESCRIÇÃO deste código (ou a própria descrição) — nunca "tam".
    const rotSem = rotuloSemTamanho(p.nome || "");
    const tamanhosOk = tamanhos.map((t) => (medidaGenerica(t.medida) ? { ...t, medida: rotSem } : t));
    const linhas = (tamanhosOk.length ? tamanhosOk : [{ medida: rotSem } as TamIn]).map((t) => {
      const porTam = Number(campoPreco === "varejo" ? t.varejo : t.atacado) || 0;
      const base = porTam || fb; // preço por tamanho; cai no do produto se faltar
      const sul = Math.round(base * 100) / 100;
      const norte = Math.round(base * (1 + markupNorte / 100) * 100) / 100;
      return { id: `${p.ref}-${idTam(t.medida)}`, cod: p.ref, id_tamanho: idTam(t.medida), sul, norte };
    });
    const agr = agrupaCat.get(baseCod(p.ref).toLowerCase());
    const doCadastro = cadCores.de(p.ref).map((c) => ({ id_cor: idCor(String(c.nome || "").trim(), c.hex || "", p.grupo || ""), oculta: false }));
    return { ref: p.ref, descricao: String(p.nome || "").trim(), base: agr ? agr.modelo : baseCod(p.ref), letra: tipoLetra(p.ref) || (agr ? letraDoProduto(p) : ""), nomeModelo: agr && agr.nome ? agr.nome : nomeModelo(p.nome || p.ref), grupo: p.grupo || "", foto: p.classe && p.ref ? `${fotosBase}/${encodeURIComponent(p.classe)}/${encodeURIComponent(p.ref)}.jpg` : "", estoque: Number(p.estoque_geral) || 0, cores: doCadastro, linhas };
  });

  // agrupa as variações (A/C/P) por modelo (código base)
  const porModelo = new Map<string, { base: string; nome: string; grupo: string; foto: string; cores: Map<string, { id_cor: string; oculta: boolean }>; vars: Variacao[] }>();
  for (const v of variacoes) {
    let g = porModelo.get(v.base);
    if (!g) { g = { base: v.base, nome: v.nomeModelo, grupo: v.grupo, foto: "", cores: new Map(), vars: [] }; porModelo.set(v.base, g); }
    g.vars.push(v);
    if (!g.grupo && v.grupo) g.grupo = v.grupo;
    if (v.nomeModelo && (!g.nome || v.nomeModelo.length < g.nome.length)) g.nome = v.nomeModelo;
    if (!g.foto && v.foto) g.foto = v.foto;
    for (const c of v.cores) if (!g.cores.has(c.id_cor)) g.cores.set(c.id_cor, c);
  }

  // Reverse: id_tamanho -> medida (pra rotular as seções da Edição Limitada por tamanho).
  const medDoId = new Map<string, string>();
  for (const t of tamPorMedida.values()) medDoId.set(t.id, t.medida);
  const numMed = (m: string) => { const mm = String(m || "").match(/(\d+)\D+(\d+)/); return mm ? Number(mm[1]) * 100000 + Number(mm[2]) : 999999; };
  const ordMed = (a: Linha, b: Linha) => numMed(medDoId.get(a.id_tamanho) || "") - numMed(medDoId.get(b.id_tamanho) || "");
  const fmtMed = (m: string) => String(m || "").replace(/(\d)\s*[×xX]\s*(\d)/g, "$1 × $2");
  // EDIÇÃO LIMITADA: organiza o produto por TAMANHO — capa em cima, almofada embaixo, com/sem
  // enchimento igual aos kits, e estoque COMPARTILHADO (compartilha=true). Ordem: Peseiras
  // (crescente) → Mantas → cada tamanho de Capa/Almofada (crescente). (Kit do modelo, quando
  // existir, vem como produto de kit próprio — ordenado na seção EL.)
  type LinhaEL = Linha & { rotulo?: string };
  const regroupEL = (base: string, vars: Variacao[]): { id: string; titulo: string; ref: string; estoque: number; linhas: LinhaEL[]; compartilha: boolean }[] => {
    const capaV = vars.find((v) => v.letra === "C");
    const almoV = vars.find((v) => v.letra === "A");
    const grupos: { id: string; titulo: string; ref: string; estoque: number; linhas: LinhaEL[]; compartilha: boolean }[] = [];
    for (const v of vars.filter((v) => v.letra === "P")) grupos.push({ id: `${base}-P`, titulo: "Peseiras", ref: v.ref, estoque: v.estoque, linhas: v.linhas.slice().sort(ordMed), compartilha: false });
    for (const v of vars.filter((v) => v.letra === "M")) grupos.push({ id: `${base}-M`, titulo: "Mantas", ref: v.ref, estoque: v.estoque, linhas: v.linhas.slice().sort(ordMed), compartilha: false });
    const ids: string[] = []; const seen = new Set<string>();
    for (const v of [capaV, almoV]) if (v) for (const l of v.linhas) if (l.id_tamanho && !seen.has(l.id_tamanho)) { seen.add(l.id_tamanho); ids.push(l.id_tamanho); }
    ids.sort((a, b) => numMed(medDoId.get(a) || "") - numMed(medDoId.get(b) || ""));
    for (const idt of ids) {
      const linhas: LinhaEL[] = [];
      const lc = capaV?.linhas.find((x) => x.id_tamanho === idt);
      const la = almoV?.linhas.find((x) => x.id_tamanho === idt);
      if (lc) linhas.push({ ...lc, rotulo: "Capa ( sem enchimento )" });
      if (la) linhas.push({ ...la, rotulo: "Almofada ( com enchimento )" });
      if (!linhas.length) continue;
      grupos.push({ id: `${base}-${idt}`, titulo: fmtMed(medDoId.get(idt) || ""), ref: "", estoque: 0, linhas, compartilha: linhas.length > 1 });
    }
    return grupos;
  };

  const produtos = [...porModelo.values()].map((g) => {
    const vars = g.vars.slice().sort((a, b) => (TIPO_ORDEM[a.letra] ?? 9) - (TIPO_ORDEM[b.letra] ?? 9) || a.ref.localeCompare(b.ref));
    const sec = secaoDoGrupo(g.grupo);
    // Edição Limitada é definida SÓ pela sigla ED na referência (ex.: ED1012-C/A/P), NÃO
    // pelo nome do grupo do Syntech — que vinha marcando produto errado como EL. Quem é ED
    // não entra em Pronta Entrega nem nas linhas: vai só pra seção Edição Limitada.
    const isEL = vars.some((v) => /^ED\d/i.test((v.ref || "").trim()));
    // % de desconto do produto (maior entre as variações). SÓ aplicado na Edição Limitada.
    const porModelo = isEL ? vars.map((v) => descElModelo[String(v.ref || "").trim().toUpperCase()]).find((x) => typeof x === "number" && x >= 0 && x <= 90) : undefined;
    const descPct = isEL ? (porModelo !== undefined ? porModelo : Math.max(descElManual, vars.reduce((mx, v) => Math.max(mx, descPctPorRef.get(v.ref) || 0), 0))) : 0;
    // Monta os grupos e, SÓ na Edição Limitada com desconto, embute o preço com desconto em
    // sul/norte (o preço que o carrinho usa e que vai pro pedido) e guarda o ORIGINAL em
    // sul0/norte0 (para o site mostrar riscado). Assim o cliente paga o valor com desconto.
    const gruposBase: { id: string; titulo: string; desc?: string; ref: string; estoque: number; linhas: LinhaEL[]; compartilha: boolean }[] = isEL
      ? regroupEL(g.base, vars)
      : (() => { const usados = new Set<string>(); return vars.map((v) => { let id = `${g.base}-${v.letra || "x"}`; if (usados.has(id)) id = `${id}-${v.ref}`; usados.add(id); return { id, titulo: TIPO_NOME[v.letra] || "", desc: v.descricao, ref: v.ref, estoque: v.estoque, linhas: v.linhas.slice() as LinhaEL[], compartilha: false }; }); })();
    // DESCONTO EL: incide SÓ sobre a CAPA. O ENCHIMENTO (que no Syntech não tem valor próprio) é
    // derivado como (almofada − capa) e fica CHEIO. Ex.: capa 63, almofada 86 → enchimento 23; com
    // 50% → capa 31,50 e almofada = 86 − 63×50% = 54,50. Peseiras/mantas (peça única) levam o
    // desconto cheio. Guarda sul0/norte0 (preço cheio) para o site mostrar riscado.
    const descFrac = isEL && descPct > 0 ? descPct / 100 : 0;
    const r2 = (n: number) => Math.round(n * 100) / 100;
    const grupos = descFrac > 0
      ? gruposBase.map((gr) => {
        const capaL = gr.linhas.find((l) => /sem enchimento/i.test(l.rotulo || ""));
        const capaSul = capaL ? capaL.sul : 0, capaNorte = capaL ? capaL.norte : 0;
        return { ...gr, linhas: gr.linhas.map((l) => {
          const ehAlmofada = !!capaL && l !== capaL && /com enchimento/i.test(l.rotulo || "");
          const sul = ehAlmofada ? r2(l.sul - capaSul * descFrac) : r2(l.sul * (1 - descFrac));
          const norte = ehAlmofada ? r2(l.norte - capaNorte * descFrac) : r2(l.norte * (1 - descFrac));
          return { ...l, sul0: l.sul, norte0: l.norte, sul, norte };
        }) };
      })
      : gruposBase;
    return {
      id: g.base,
      nome: g.nome,
      linha: isEL ? "padrao" : sec.linha,
      pronta_entrega: isEL ? false : sec.pronta_entrega || vars.some((v) => /^PE\d/i.test((v.ref || "").trim())), // código PE é sempre pronta entrega
      _edicao_limitada: isEL,
      _estoque_limitado: vars.some((v) => /^(KT|PE)\d/i.test((v.ref || "").trim())), // peça KT avulsa de Pronta Entrega (ex.: Manta Lumi): estoque físico limitado, sem ser kit
      _desc_pct: descPct,
      _kit: false,
      _kitTitulo: "",
      composicao: "", // o catálogo não mostra composição (só o PDF da Tecelagem); antes mostrava "100% Poliéster" fixo para todos
      tipo: "avulso",
      lancamento: false,
      foto: g.foto,
      video: "",
      // blocos: textos descritivos por produto (o site faz Object.keys(blocos)).
      // Vazio aqui — pode vir a ser preenchido depois.
      blocos: {},
      estoque_geral: vars.reduce((s, v) => s + (Number(v.estoque) || 0), 0),
      cores: [...g.cores.values()],
      grupos,
    };
  });

  // estoque: itens[ref][medida][id_cor] = saldo (casa a cor pelo nome)
  const { results: est } = await env.DB.prepare("SELECT ref, cor, tamanho, saldo FROM erp_estoque").all<{ ref: string | null; cor: string | null; tamanho: string | null; saldo: number }>().catch(() => ({ results: [] as { ref: string | null; cor: string | null; tamanho: string | null; saldo: number }[] }));
  // O CÓDIGO do tamanho é POR PEÇA; a loja procura o estoque pela MEDIDA, mas o Syntech
  // guarda o saldo pelo CÓDIGO. Mapa código→medida de cada peça, pra gravar o saldo nas DUAS
  // chaves: por MEDIDA (produto normal/EL casa aqui) e por CÓDIGO (os kits usam). Sem isso, o
  // produto normal/EL aparecia SEM estoque e sem trava (a loja procurava "45×45" e só existia "1C").
  const medPorCod = new Map<string, Map<string, string>>();
  for (const p of prods) {
    try { const a = JSON.parse(p.tamanhos || "[]"); if (Array.isArray(a)) for (const t of a) { const tt = normTam(t); const cod = String(tt.tamanho || "").trim().toLowerCase(); if (cod && tt.medida) { let mm = medPorCod.get(p.ref); if (!mm) { mm = new Map(); medPorCod.set(p.ref, mm); } mm.set(cod, tt.medida); } } } catch { /* tamanhos inválido */ }
  }
  const itens: Record<string, Record<string, Record<string, number>>> = {};
  const setItem = (ref: string, medKey: string, cid: string, saldo: number) => { itens[ref] = itens[ref] || {}; itens[ref][medKey] = itens[ref][medKey] || {}; itens[ref][medKey][cid] = saldo; };
  for (const e of est) {
    const ref = (e.ref || "").trim(); if (!ref) continue;
    const codeKey = (e.tamanho || "").trim() || "-";
    // MESMO id da cor que a exibição usa (idCor, por NOME) — assim o saldo casa mesmo
    // quando a cor só existe em peça de kit (ex.: bege novo). Antes gerava id separado.
    const cid = idCor((e.cor || "").trim() || "cor", "", "");
    const saldo = Number(e.saldo) || 0;
    setItem(ref, codeKey, cid, saldo);                                  // por CÓDIGO (os kits usam)
    const med = medPorCod.get(ref)?.get(codeKey.toLowerCase());
    if (med && med !== codeKey) setItem(ref, med, cid, saldo);          // por MEDIDA (loja normal/EL casa)
  }
  // Desconta as RESERVAS locais (pedidos já enviados pelo cliente/rep, mas ainda não
  // refletidos no SALDO do Syntech). Assim vender um kit/capa baixa NA HORA as outras
  // opções que dividem a mesma capa (vazio, cheio e avulsa). Quando o Syntech empenha e a
  // ponte traz o SALDO menor, a reserva deixa de contar (não desconta duas vezes).
  // INTERRUPTOR "reservas_ativo": só desconta reservas do catálogo quando a função está LIGADA.
  // Desligada (padrão em produção) → o catálogo mostra o SALDO cru do Syntech, exatamente como
  // antes do sistema de reservas. Não apaga nem libera reserva nenhuma — apenas deixa de descontar.
  marca("cat_estoque"); if (await flagLigado(env, FLAG_RESERVAS)) try {
    // MESMO filtro da trava (FILTRO_RESERVA_ATIVA, não uma cópia): a vitrine e a trava têm que concordar.
    // Antes a cópia daqui não contava pedido 'producao' nem rascunho devolvido: a peça aparecia livre e o
    // carrinho dava "sem estoque" ao adicionar. Enviado conta SEMPRE; rascunho só com a janela ativa.
    const { results: rvs } = await env.DB.prepare(
      `SELECT rv.ref AS ref, rv.cor AS cor, rv.tamanho AS tamanho, SUM(rv.qtd) AS q
         FROM erp_reserva rv JOIN pedidos p ON p.id = rv.pedido_id
        WHERE ${FILTRO_RESERVA_ATIVA}
        GROUP BY rv.ref, rv.cor, rv.tamanho`
    ).all<{ ref: string; cor: string | null; tamanho: string | null; q: number }>();
    for (const rv of rvs || []) {
      const ref = (rv.ref || "").trim(); if (!ref) continue;
      const codeKey = (rv.tamanho || "").trim() || "-";
      const cid = idCor((rv.cor || "").trim() || "cor", "", "");
      const dec = (mk: string) => { if (itens[ref] && itens[ref][mk] && itens[ref][mk][cid] != null) itens[ref][mk][cid] = Math.max(0, (Number(itens[ref][mk][cid]) || 0) - (Number(rv.q) || 0)); };
      dec(codeKey);                                                     // baixa pela chave CÓDIGO
      const med = medPorCod.get(ref)?.get(codeKey.toLowerCase());
      if (med && med !== codeKey) dec(med);                             // e pela chave MEDIDA
    }
  } catch { /* reservas: nunca derruba o catálogo */ }

  // EDIÇÃO LIMITADA — capa e almofada são a MESMA peça física (almofada = capa + enchimento):
  // CONTROLE PELA CAPA. A almofada avulsa (…A) reserva a capa (…C), então a disponibilidade de
  // AMBAS é a da CAPA (saldo − reservas, já descontadas acima na ref -C). Espelha o valor da CAPA
  // para a almofada (não o maior), para a reserva de qualquer um aparecer nas duas. A trava
  // "compartilha" conta o par uma vez só (igual kit).
  try {
    const elPar = new Map<string, { capa?: string; almo?: string }>();
    for (const p of prods) { const r = (p.ref || "").trim(); if (!/^ED\d/i.test(r)) continue; const e = elPar.get(baseCod(r)) || {}; const lt = tipoLetra(r); if (lt === "C") e.capa = r; else if (lt === "A") e.almo = r; elPar.set(baseCod(r), e); }
    for (const { capa, almo } of elPar.values()) {
      if (!capa || !almo) continue;
      const ic = itens[capa] || {}, ia = itens[almo] || {};
      for (const med of new Set([...Object.keys(ic), ...Object.keys(ia)])) {
        const mc = ic[med] || {}, ma = ia[med] || {};
        for (const cor of new Set([...Object.keys(mc), ...Object.keys(ma)])) {
          const sh = Number(mc[cor]) || 0; // a CAPA manda (controle pela capa)
          (itens[capa] = itens[capa] || {})[med] = itens[capa][med] || {}; itens[capa][med][cor] = sh;
          (itens[almo] = itens[almo] || {})[med] = itens[almo][med] || {}; itens[almo][med][cor] = sh;
        }
      }
    }
  } catch { /* espelho EL: nunca derruba o catálogo */ }

  // ── KITS (pronta entrega): usa a RECEITA do Syntech (erp_kit_receita) pra
  //   1) marcar o produto como KIT e jogar na Pronta Entrega;
  //   2) nome do anúncio = só a FAMÍLIA ("Kit Balls"); o tamanho (Queen 70×2,20)
  //      vira a opção DENTRO, no lugar do "UN"/"único";
  //   3) COMPOSIÇÃO com os tamanhos de verdade ("1× Peseira 70×2,20 + 2× Capas 55×35");
  //   4) estoque AO VIVO = menor( estoque_da_peça ÷ quantidade ).
  // As peças (KT…) ficam fora do catálogo, mas existem em erp_produtos (com estoque).
  const errosKits: string[] = []; // um kit com problema NÃO pode esconder os outros: o erro fica registrado aqui (_resumo.erros_kits)
  try {
    const { results: rec } = await env.DB.prepare(
      "SELECT kit_ref, componente_ref, quantidade, tamanho FROM erp_kit_receita"
    ).all<{ kit_ref: string; componente_ref: string; quantidade: number; tamanho: string | null }>();
    if (rec && rec.length) {
      const compRefs = [...new Set(rec.map((r) => r.componente_ref).filter(Boolean))];
      type CompFull = { nome: string; estoque: number; cores: { nome?: string; hex?: string }[]; tamanhos: TamIn[]; pa: number; pv: number };
      const compInfo = new Map<string, CompFull>();
      if (compRefs.length) {
        // D1 aceita no máximo ~100 variáveis por consulta: lê as peças em lotes de 80.
        const cps: { ref: string; nome: string | null; estoque_geral: number | null; cores: string | null; tamanhos: string | null; preco_atacado: number | null; preco_varejo: number | null }[] = [];
        for (let i = 0; i < compRefs.length; i += 80) {
          const lote = compRefs.slice(i, i + 80);
          const ph = lote.map(() => "?").join(",");
          const { results: parte } = await env.DB.prepare(
            `SELECT ref, nome, estoque_geral, cores, tamanhos, preco_atacado, preco_varejo FROM erp_produtos WHERE ref IN (${ph})`
          ).bind(...lote).all<{ ref: string; nome: string | null; estoque_geral: number | null; cores: string | null; tamanhos: string | null; preco_atacado: number | null; preco_varejo: number | null }>();
          cps.push(...parte);
        }
        for (const cp of cps) {
          let cc: { nome?: string; hex?: string }[] = [], tt: TamIn[] = [];
          try { const a = JSON.parse(cp.cores || "[]"); if (Array.isArray(a)) cc = a; } catch { /* ignora */ }
          try { const a = JSON.parse(cp.tamanhos || "[]"); if (Array.isArray(a)) tt = a.map(normTam).filter((x) => x.medida); } catch { /* ignora */ }
          compInfo.set(cp.ref, { nome: String(cp.nome || cp.ref).trim(), estoque: Number(cp.estoque_geral) || 0, cores: cc, tamanhos: tt, pa: Number(cp.preco_atacado) || 0, pv: Number(cp.preco_varejo) || 0 });
        }
      }
      const recPorKit = new Map<string, { comp: string; qtd: number; tam: string }[]>();
      for (const r of rec) {
        const arr = recPorKit.get(r.kit_ref) || [];
        arr.push({ comp: r.componente_ref, qtd: Number(r.quantidade) || 1, tam: String(r.tamanho || "").trim() });
        recPorKit.set(r.kit_ref, arr);
      }
      const tituloCaso = (s: string) => s.toLowerCase().replace(/(^|[^\p{L}\p{N}])(\p{L})/gu, (_m, a, ch) => a + ch.toUpperCase());
      // Dimensão da PESEIRA/colcha pela variação (a dona confirmou as medidas).
      const DIM_VARIACAO: Record<string, string> = { QUEEN: "70×2,20", KING: "70×2,50", CASAL: "70×2,00", MANTA: "90×2,00", MANTAS: "90×2,00" };
      // Lê do NOME do kit a família ("Kit Balls"), a variação (QUEEN) e a medida da
      // almofada (o "+ 55X35"). Ex.: "KIT BALLS QUEEN + 55X35".
      const parseKit = (nome: string) => {
        const up = (nome || "").toUpperCase();
        let almofada = "";
        const mp = up.match(/\+\s*(?:ALMOFADAS?\s*)?([0-9]{1,3}\s*[X×]\s*[0-9]{1,3}(?:[.,][0-9]+)?)/);
        if (mp) almofada = mp[1].replace(/\s+/g, "").replace(/X/g, "×");
        let variacao = "", peseiraDim = "";
        for (const k of Object.keys(DIM_VARIACAO)) { if (new RegExp("\\b" + k + "\\b").test(up)) { variacao = k; peseiraDim = DIM_VARIACAO[k]; break; } }
        let fam = nome;
        if (variacao) { const i = up.indexOf(variacao); if (i >= 0) fam = nome.slice(0, i); }
        else { const ip = nome.indexOf("+"); if (ip >= 0) fam = nome.slice(0, ip); }
        fam = fam.replace(/[-–+\s]+$/, "").trim();
        return { familia: fam || nome, variacao, almofada, peseiraDim };
      };
      // Tipo da peça pelo NOME: peseira/manta, almofada (cheia, c/ enchimento) ou capa (só a capa).
      const tipoPeca = (n: string) => { const u = (n || "").toUpperCase(); if (/PESEIRA|MANTA/.test(u)) return "peseira"; if (/ALMOFADA/.test(u)) return "almofada"; if (/CAPA/.test(u)) return "capa"; return "outro"; };
      const VAR_ORDEM: Record<string, number> = { QUEEN: 0, KING: 1, CASAL: 3, MANTA: 2, MANTAS: 2 };

      // 1) Calcula cada KIT (variação) e AGRUPA por família ("Kit Balls"), pra virar
      //    UM anúncio só, com cada variação como uma opção de tamanho.
      type Linha0 = { id: string; cod: string; id_tamanho: string; sul: number; norte: number };
      type KitVar = { prod: typeof produtos[number]; medida: string; vivo: number; pecas: number; variacao: string; temEnch: boolean; tassel: string; almofada: string; linha: Linha0 | null; estCor: Record<string, number>; temCor: boolean };
      const porFamilia = new Map<string, { fam: string; vars: KitVar[] }>();
      // CONTROLE PELA CAPA (kits KT, igual à Edição Limitada): a almofada (com enchimento) é a MESMA
      // peça física da capa do kit vazio (almofada = capa + enchimento). Monta família|variação → capa
      // (ref + código de tamanho), tirada dos kits SEM enchimento, pra o kit CHEIO ler o estoque PELA
      // CAPA — assim a EXIBIÇÃO bate com a BAIXA (consumoDosKits, que já reserva a capa).
      const capaDaVarKit = new Map<string, { ref: string; tam: string }>();
      for (const prod of produtos) {
        const itensR = recPorKit.get(prod.id); if (!itensR) continue;
        if (/ENCHIMENTO|\+\s*ALMOFADAS?\b/i.test(prod.nome)) continue;           // só o kit VAZIO carrega a capa (kit cheio: "C/ ENCHIMENTO" ou "+ALMOFADAS 55X35")
        const pk = parseKit(prod.nome);
        const capaIt = itensR.find((it) => tipoPeca(compInfo.get(it.comp)?.nome || "") === "capa");
        if (capaIt) capaDaVarKit.set(pk.familia + "|" + pk.variacao + "|" + pk.almofada, { ref: capaIt.comp, tam: capaIt.tam });
      }
      // COR DO KIT (regra única, src/cores-kit): o código pai só agrupa; vale a cor que TODAS as peças têm.
      // As peças também passam a mostrar a cor pela composição (almofada = a da capa).
      const cad = cadCores;
      for (const [ref, info] of compInfo) info.cores = cad.de(ref) as typeof info.cores;
      const coresDoKit = (ref: string, atuais: { id_cor: string; oculta: boolean }[]) => cad.de(ref).map((c) => {
        const id = idCor(String(c.nome || "").trim(), c.hex || "", "");
        return atuais.find((a) => a.id_cor === id) || { id_cor: id, oculta: false };
      });
      // Só aparece o kit que foi LANÇADO (não se monta kit com peça que sobrou de outro).
      marca("cat_ate_kits"); const lancados = await kitsLancados(env); marca("cat_kitsLancados");
      // COM TASSEL × SEM TASSEL: o kit sem tassel leva a peseira/manta -PST/-MST (ou diz "SEM/S/ TASSEL" no nome). Onde a família tem
      // os dois, cada opção aparece marcada ("· sem tassel" / "· com tassel"); família sem versão sem tassel não muda nada.
      const ehKitST = (p: { id: string; nome: string }) => /\bS\s*\/?\s*TASSEL|\bSEM\s+TASSEL/i.test(p.nome || "") || (recPorKit.get(p.id) || []).some((x) => /\d-?[PM]ST$/i.test(x.comp));
      const famComST = new Set<string>();
      for (const p of produtos) if (recPorKit.has(p.id) && ehKitST(p)) famComST.add(parseKit(p.nome).familia);
      for (const prod of produtos) {
        const itensR = recPorKit.get(prod.id);
        if (!itensR) continue;
        try {
        prod.cores = coresDoKit(prod.id, prod.cores);
        const pk = parseKit(prod.nome);
        const temEnch = /ENCHIMENTO|\+\s*ALMOFADAS?\b/i.test(prod.nome);
        const tassel = ehKitST(prod) ? "sem tassel" : famComST.has(pk.familia) ? "com tassel" : "";
        let vivo = Infinity;
        let pecas = 0;
        const partes: { ordem: number; txt: string }[] = [];
        for (const it of itensR) {
          const info = compInfo.get(it.comp) || { nome: it.comp, estoque: 0 };
          pecas += Number(it.qtd) || 0;
          vivo = Math.min(vivo, Math.floor(info.estoque / (it.qtd || 1)));
          const tp = tipoPeca(info.nome);
          // MEDIDA REAL do Syntech, SEM tabela fixa. O código do tamanho (ex.: "2K") é um slot
          // DE CADA PEÇA — não é global (o "1K" da peseira pode ser outra medida que o "1K" da
          // almofada). Então casa o código da receita com o cadastro DAQUELA peça (compInfo.
          // tamanhos) e usa a MEDIDA cadastrada. Se a peça não tiver medida válida pro código,
          // NÃO inventa: fica sem medida (a composição mostra só "1- Peseira" etc.). A peça sem
          // medida é listada na auditoria (/diag-auditoria) pra cadastrarem no Syntech.
          const dim = (() => {
            const cod = String(it.tam || "").trim().toLowerCase();
            const tams = compInfo.get(it.comp)?.tamanhos;
            const hit = cod && tams ? tams.find((x) => String(x.tamanho || "").trim().toLowerCase() === cod) : undefined;
            const m = hit && hit.medida ? String(hit.medida).trim() : "";
            return /\d\s*[x×]\s*\d/i.test(m) ? m.replace(/x/gi, "×").replace(/\s+/g, "") : "";
          })();
          // kit de MANTA: a peça grande é a manta (o título já diz "Manta"), não "Peseira"
          const ehMantaKit = /^MANTA/i.test(String(pk.variacao || ""));
          const rotulo = tp === "peseira" ? (ehMantaKit ? (it.qtd > 1 ? "Mantas" : "Manta") : it.qtd > 1 ? "Peseiras" : "Peseira")
            : tp === "almofada" ? (it.qtd > 1 ? "Almofadas" : "Almofada")
              : tp === "capa" ? (it.qtd > 1 ? "Capas" : "Capa")
                : tituloCaso(info.nome);
          partes.push({ ordem: tp === "peseira" ? 0 : 1, txt: `${it.qtd}- ${rotulo}${dim ? " " + dim : ""}` });
        }
        vivo = isFinite(vivo) ? Math.max(0, vivo) : 0;
        // Estoque do kit POR COR = SÓ a CAPA (a peça que tem a cor do cliente). Puxa o
        // saldo individual da capa (erp_estoque), por cor, SÓ no tamanho em que ela entra
        // neste kit (it.tam, código do Syntech ex.: "5K") — nunca soma os outros tamanhos
        // (era o bug que inflava, ex.: 160/180). Peseira/enchimento não limitam.
        // Normaliza código/medida de tamanho pra comparar: minúsculo, sem espaços,
        // × e x viram o mesmo caractere. Assim "5K"=="5k" e "55X35"=="55×35".
        const normTamKey = (s: string) => String(s || "").trim().toLowerCase().replace(/\s+/g, "").replace(/[×x]/g, "x");
        const corTamStock = (comp: string, tam: string): Record<string, number> | null => {
          const m = itens[comp]; if (!m) return null;
          const keys = Object.keys(m);
          const t = normTamKey(tam);
          let meds = keys;
          if (t) {
            // O estoque pode estar chaveado pelo CÓDIGO ("5K") OU pela MEDIDA ("55×35"). A
            // receita traz o CÓDIGO (it.tam); traduz pro MEDIDA pelo cadastro da peça
            // (compInfo.tamanhos) e aceita a chave do estoque que casar com QUALQUER um.
            const medDaPeca = (() => {
              const tams = compInfo.get(comp)?.tamanhos;
              const hit = tams ? tams.find((x) => normTamKey(x.tamanho || "") === t) : undefined;
              return hit && hit.medida ? normTamKey(hit.medida) : "";
            })();
            const alvos = new Set([t]); if (medDaPeca) alvos.add(medDaPeca);
            const hit = keys.filter((k) => alvos.has(normTamKey(k)));
            // Tamanho ESPECÍFICO do kit sem saldo nesse tamanho → NÃO herda de outros
            // tamanhos (era o bug que dava a entrada da Queen em TODOS os kits). Mostra 0.
            if (!hit.length) return null;
            meds = hit;
          }
          const acc: Record<string, number> = {}; let any = false;
          for (const med of meds) for (const cid of Object.keys(m[med])) { acc[cid] = (acc[cid] || 0) + (Number(m[med][cid]) || 0); any = true; }
          return any ? acc : null;
        };
        // As peças COM cor (capa E peseira) limitam o kit. Para cada cor, o menor
        // ( saldo_da_peça_na_cor ÷ qtd ), puxando cada peça do cadastro individual no SEU
        // tamanho. Enchimento (sem cor) não limita.
        const coloridas = itensR
          .map((it) => {
            // ALMOFADA (com enchimento) → lê o estoque DA CAPA da mesma variação (controle pela capa).
            let cRef = it.comp, cTam = it.tam, cInfo = compInfo.get(it.comp);
            if (tipoPeca(cInfo?.nome || "") === "almofada") {
              const capa = capaDaVarKit.get(pk.familia + "|" + pk.variacao + "|" + pk.almofada);
              if (capa) { cRef = capa.ref; cTam = capa.tam; cInfo = compInfo.get(capa.ref) || cInfo; }
            }
            return { qtd: Number(it.qtd) || 1, cs: corTamStock(cRef, cTam), info: cInfo };
          })
          .filter((x) => !!(x.info && Array.isArray(x.info.cores) && x.info.cores.length > 0));
        const temCor = coloridas.length > 0 && coloridas.every((x) => x.cs != null);
        const estCor: Record<string, number> = {};
        if (temCor) {
          const cids = new Set<string>();
          for (const x of coloridas) for (const cid of Object.keys(x.cs!)) cids.add(cid);
          for (const cid of cids) {
            let v = Infinity;
            for (const x of coloridas) v = Math.min(v, Math.floor((Number(x.cs![cid]) || 0) / (x.qtd || 1)));
            estCor[cid] = isFinite(v) ? Math.max(0, v) : 0;
          }
          for (const c of cad.de(prod.id)) {
            const cid = idCor(String(c.nome || "").trim(), c.hex || "", "");
            if (estCor[cid] > 0) estCor[cid] = Math.min(estCor[cid], lancados.livre(prod.id, c.nome || ""));
          }
        }
        // total do kit (badge/soma) = soma das cores; se não tiver por cor, mantém o 'vivo'.
        if (temCor) vivo = Object.values(estCor).reduce((s, n) => s + (Number(n) || 0), 0);
        else vivo = 0; // SEM saldo real por cor/tamanho das peças → NÃO chuta o total do cadastro; mostra 0 (sob encomenda)
        partes.sort((a, b) => a.ordem - b.ordem);
        // Composição no formato pedido (regra fixa): "1- Peseira 70×2,20 + 2- Capas 55×35
        // ( sem enchimento )" e "... + 2- Almofadas 55×35 ( com enchimento )". Separador "+".
        const compBase = partes.map((p) => p.txt).join(" + ");
        const comp = compBase ? `${compBase}${tassel ? " · " + tassel : ""} ( ${temEnch ? "com" : "sem"} enchimento )` : compBase;
        const medida = comp || (pk.variacao ? tituloCaso(pk.variacao) : "Único");
        const fam = pk.familia ? tituloCaso(pk.familia) : (prod.nome || prod.id);
        const l0 = (prod.grupos[0] && prod.grupos[0].linhas[0]) || null;
        // PREÇO DO KIT NA LOJA = SOMA EXATA dos preços reais das peças (atacado por tamanho),
        // do Syntech — MESMA conta do envio pro Syntech (desmembrarKits). Assim loja e Syntech
        // NUNCA divergem. Se faltar preço de alguma peça, cai no preço do cadastro do kit (o
        // ENVIO pro Syntech é que PARA; o catálogo nunca fica em branco).
        let precoKit = 0, faltouPreco = false;
        for (const it of itensR) {
          const cinfo = compInfo.get(it.comp);
          const tcod = normTamKey(it.tam);
          const tt = cinfo?.tamanhos?.find((x) => normTamKey(x.tamanho || "") === tcod || normTamKey(x.medida || "") === tcod);
          const pUnit = Number(tt?.atacado) || Number(tt?.varejo) || 0;
          if (!(pUnit > 0)) faltouPreco = true;
          precoKit += pUnit * (Number(it.qtd) || 1);
        }
        const linhaKit = (precoKit > 0 && !faltouPreco)
          ? { ...(l0 || { id: `${prod.id}-0`, cod: prod.id, id_tamanho: "" }), sul: Math.round(precoKit * 100) / 100, norte: Math.round(precoKit * 100) / 100 }
          : l0;
        const g = porFamilia.get(fam) || { fam, vars: [] };
        g.vars.push({ prod, medida, vivo, pecas, variacao: pk.variacao, temEnch, tassel, almofada: pk.almofada, linha: linhaKit, estCor, temCor });
        porFamilia.set(fam, g);
        } catch (e) { errosKits.push("kit " + prod.id + ": " + String((e as Error)?.message || e).slice(0, 160)); }
      }

      // 1b) KITS SEM RECEITA no Syntech (ex.: variantes do WAVE ainda não cadastradas em
      //     INSUMOS_PROD): NÃO inventa composição nem medida. Antes, aqui a composição era
      //     fabricada do NOME + tabela fixa (era o bug da auditoria: "Peseira 90×2,00 + 2 Capas
      //     50×50" sem nada disso vir do cadastro). Agora a variante de kit SEM receita fica
      //     OCULTA do catálogo até cadastrarem a composição real no Syntech — aí volta sozinha,
      //     puxando medida/peça/estoque reais igual à Balls.
      const ocultarSemReceita = new Set<string>();
      for (const prod of produtos) {
        if (recPorKit.has(prod.id)) continue;              // tem receita → tratado acima
        if (!/\bKIT\b/i.test(prod.nome || "")) continue;    // só kits
        const pk = parseKit(prod.nome);
        if (!pk.variacao) continue;                         // sem Queen/King/Manta → não é variante agrupável
        ocultarSemReceita.add(prod.id);                     // kit variante sem receita → some do catálogo
      }

      // CONTROLE REAL DOS KITS (por etiqueta): quantos kits PRONTOS existem por cor = etiquetas de kit já bipadas
      // (entrada na Reposição) − kits vendidos (kit cheio e vazio dividem a mesma capa). Só vale para quem tem etiqueta:
      // sem etiqueta, segue o cálculo antigo (pelas peças). Usado para a capa/almofada AVULSA mostrar tudo o que
      // NÃO está dentro de kit pronto, em vez de reservar capa para kit que ninguém montou.
      const kitsProntos = new Map<string, number>();
      const chaveCorKit = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
      const refCapaDoKit = (r: string) => String(r || "").trim().toUpperCase().replace(/^([KQM])A/, "$1C");
      try {
        const lab = (await env.DB.prepare("SELECT e.sku AS sku, e.cor AS cor, COUNT(*) AS n FROM reposicao_etiquetas e JOIN reposicao_etiqueta_uso u ON u.numero = e.numero WHERE e.tipo = 'kit' GROUP BY e.sku, e.cor").all<{ sku: string; cor: string; n: number }>()).results || [];
        const vend = (await env.DB.prepare("SELECT i.ref AS ref, i.cor_grade AS cor, SUM(i.qtd) AS q FROM pedido_itens i JOIN pedidos p ON p.id = i.pedido_id WHERE p.canal = 'loja_b2b' AND p.status <> 'cancelado' AND (i.ref LIKE 'KC%' OR i.ref LIKE 'KA%' OR i.ref LIKE 'QC%' OR i.ref LIKE 'QA%' OR i.ref LIKE 'MC%' OR i.ref LIKE 'MA%') GROUP BY i.ref, i.cor_grade").all<{ ref: string; cor: string | null; q: number }>().catch(() => ({ results: [] as { ref: string; cor: string | null; q: number }[] }))).results || [];
        const vendidos = new Map<string, number>();
        for (const x of vend) { const k = refCapaDoKit(x.ref) + "|" + chaveCorKit(x.cor); vendidos.set(k, (vendidos.get(k) || 0) + (Number(x.q) || 0)); }
        for (const x of lab) { const k = refCapaDoKit(x.sku) + "|" + chaveCorKit(x.cor); kitsProntos.set(k, Math.max(0, (kitsProntos.get(k) || 0) + (Number(x.n) || 0))); }
        for (const [k, v] of kitsProntos) kitsProntos.set(k, Math.max(0, v - (vendidos.get(k) || 0)));
      } catch { /* sem o controle por etiqueta: mantém o cálculo antigo */ }
      const nomePorIdCor = new Map([...corPorChave.values()].map((c) => [c.id, c.nome] as [string, string]));

      // 2) Monta um PRODUTO unificado por família e remove os individuais.
      const idsRemover = new Set<string>();
      const unificados: (typeof produtos[number])[] = [];
      for (const grp of porFamilia.values()) {
        const removerAntes = new Set(idsRemover);
        const unificadosAntes = unificados.length;
        try {
        const vars = grp.vars.slice().sort((a, b) =>
          ((VAR_ORDEM[a.variacao] ?? 9) - (VAR_ORDEM[b.variacao] ?? 9)) || ((a.temEnch ? 1 : 0) - (b.temEnch ? 1 : 0)));
        // Cada kit lê o estoque da SUA peça colorida: o "sem enchimento" (vazio) pela CAPA
        // (KT…-C) e o "com enchimento" (cheio) pela ALMOFADA (KT…-A) — cada peça tem saldo
        // próprio no Syntech, por cor/tamanho. Quem limita o kit é min(saldo_da_peça ÷ 2,
        // peseira). As almofadas são divididas entre o kit e a venda avulsa (ver RESERVA
        // abaixo): o que o kit cheio segura não aparece mais na almofada avulsa.
        //
        // REGRA capa/almofada (clone): numa MESMA variação (Queen/King/Manta) E MESMA MEDIDA de almofada (55x35 nunca
        // empresta saldo para 50x50), o kit "sem
        // enchimento" (capa) e o "com enchimento" (almofada) são a MESMA peça física — a
        // almofada é a capa já com o enchimento. As duas opções COMPARTILHAM o estoque:
        // tanto faz em qual peça o Syntech tem o saldo, as duas mostram o mesmo número por
        // cor. A loja conta a peça UMA vez e impede vender as duas além do que existe.
        const porVariacao = new Map<string, typeof vars>();
        for (const v of vars) { const k = (v.variacao || "x") + "|" + v.almofada + "|" + v.tassel; const a = porVariacao.get(k); if (a) a.push(v); else porVariacao.set(k, [v]); }
        for (const lista of porVariacao.values()) {
          if (lista.length < 2) continue;                 // só há clone quando há capa E almofada
          const cids = new Set<string>();
          for (const v of lista) for (const cid of Object.keys(v.estCor)) cids.add(cid);
          if (!cids.size) continue;                       // sem saldo por cor (ex.: WAVE) → nada a clonar
          const shared: Record<string, number> = {};
          for (const cid of cids) shared[cid] = Math.max(...lista.map((v) => Number(v.estCor[cid]) || 0));
          const vivoShared = Object.values(shared).reduce((s, n) => s + (Number(n) || 0), 0);
          for (const v of lista) { v.estCor = { ...shared }; v.temCor = true; v.vivo = vivoShared; }
        }
        const coresMap = new Map<string, { id_cor: string; oculta: boolean }>();
        // UMA SEÇÃO por tamanho (Queen/King/Manta), cada uma com a capa e a almofada
        // dela embaixo — pra separar e não confundir. A variação vira o TÍTULO da seção
        // (não repete no texto de cada opção).
        const secoes = new Map<string, { titulo: string; est: number; linhas: Linha0[] }>();
        const ordemSec: string[] = [];
        let estTotal = 0;
        for (const v of vars) {
          idsRemover.add(v.prod.id);
          for (const c of v.prod.cores) if (!coresMap.has(c.id_cor)) coresMap.set(c.id_cor, c);
          const tid = idTam(v.medida);
          const key = v.variacao || "x";
          if (!secoes.has(key)) {
            const tituloSec = v.variacao
              ? `Kit ${v.pecas} ${v.pecas === 1 ? "Peça" : "Peças"} ${tituloCaso(v.variacao)}`
              : (v.pecas ? `Kit ${v.pecas} ${v.pecas === 1 ? "Peça" : "Peças"}` : "Tamanho");
            secoes.set(key, { titulo: tituloSec, est: 0, linhas: [] }); ordemSec.push(key);
          }
          const sec = secoes.get(key)!;
          sec.linhas.push({ id: `${v.prod.id}-${tid}`, cod: v.prod.id, id_tamanho: tid, sul: v.linha ? v.linha.sul : 0, norte: v.linha ? v.linha.norte : 0 });
          // estoque da variação contado UMA vez: capa e almofada são a mesma peça (clone),
          // então o saldo da seção é o do par, não a soma das duas opções.
          sec.est = Math.max(sec.est, v.temCor ? Object.values(v.estCor).reduce((s, n) => s + (Number(n) || 0), 0) : v.vivo); // maior das opções (com/sem tassel não zeram a seção)
          // estoque por variação E por cor (cada opção tem o código do kit dela). Kit SEM
          // receita no Syntech (ex.: WAVE ainda sem composição) escreve 0 → aparece como
          // "estoque esgotado" e não deixa comprar (kit é pronta entrega, não sob encomenda);
          // volta a ter saldo quando cadastrarem a composição no Syntech.
          itens[v.prod.id] = itens[v.prod.id] || {};
          itens[v.prod.id][v.medida] = itens[v.prod.id][v.medida] || {};
          if (v.prod.cores.length) { for (const c of v.prod.cores) itens[v.prod.id][v.medida][c.id_cor] = v.temCor ? (v.estCor[c.id_cor] || 0) : v.vivo; }
          else itens[v.prod.id][v.medida]["-"] = v.vivo;
        }
        // total do anúncio = soma do saldo de cada variação (já contado uma vez por par).
        estTotal = [...secoes.values()].reduce((s, sec) => s + (Number(sec.est) || 0), 0);
        const prim = vars[0].prod;
        // `compartilha` marca as seções de KIT (capa+almofada da mesma peça) pra loja
        // impedir vender as duas além do estoque; seções avulsas não compartilham.
        const grupos = ordemSec.map((key) => { const s = secoes.get(key)!; return { id: `${prim.id}-${key}`, titulo: s.titulo, ref: "", estoque: s.est, linhas: s.linhas, compartilha: s.linhas.length > 1 }; });

        // RESERVA de componentes pelos kits: cada kit disponível "segura" as peças que
        // usa (capa/almofada) no tamanho dela. A venda avulsa mostra só o que SOBRA —
        // assim não vende a mesma capa duas vezes (ex.: 10 kits manta usam 20 capas; de
        // 30 sobram 10 pra avulsa). reservado[ref][tam][cor] = Σ (kit disponível × qtd).
        const reservado: Record<string, Record<string, Record<string, number>>> = {};
        // kit vazio e cheio da MESMA família dividem a mesma capa física; se os dois têm a capa na receita (ex.: QA1076-2),
        // a capa só pode ser reservada UMA vez (senão a avulsa some por conta dupla).
        const jaReservou = new Set<string>();
        for (const v of vars) {
          // cada kit disponível reserva a SUA peça colorida: o vazio reserva a CAPA, o
          // cheio reserva a ALMOFADA. Como são peças (refs) diferentes, não há dupla
          // contagem; a venda avulsa de cada peça mostra só o que SOBRA depois dos kits.
          if (!v.temCor) continue;
          for (const it of (recPorKit.get(v.prod.id) || [])) {
            const tamKey = String(it.tam || "").trim();
            const chaveRes = refCapaDoKit(v.prod.id) + "|" + it.comp + "|" + tamKey;
            if (jaReservou.has(chaveRes)) continue;
            jaReservou.add(chaveRes);
            const r1 = (reservado[it.comp] ||= {});
            const r2 = (r1[tamKey] ||= {});
            for (const cid of Object.keys(v.estCor)) {
              let kitsDaCor = Number(v.estCor[cid]) || 0;
              // kits prontos de verdade (etiquetas − vendidos) limitam o que o kit "segura"; sem etiqueta, cálculo antigo
              const prontos = kitsProntos.get(refCapaDoKit(v.prod.id) + "|" + chaveCorKit(nomePorIdCor.get(cid)));
              if (prontos !== undefined) kitsDaCor = Math.min(kitsDaCor, prontos);
              r2[cid] = (r2[cid] || 0) + kitsDaCor * (Number(it.qtd) || 1);
            }
          }
        }

        // AVULSAS: além dos kits, vende a CAPA e a ALMOFADA separadas (só 50×50), no
        // mesmo anúncio. Usa os componentes do kit (ex.: KT1078-C capa, KT1078-A almofada),
        // que têm estoque, preço (por tamanho) e cores próprios.
        const compRefsFam = new Set<string>();
        for (const v of vars) for (const it of (recPorKit.get(v.prod.id) || [])) compRefsFam.add(it.comp);
        const soDig = (m: string) => String(m || "").toLowerCase().replace(/[^0-9]/g, "");
        // Tamanho 50×50 de CADA peça, tirado da receita da variação 50×50 (Manta): ex.
        // capa → 5K, almofada → 7K. É a fonte confiável do "qual tamanho é o 50×50".
        const tam50 = new Map<string, string>();
        for (const v of vars) {
          if (soDig(v.almofada) !== "5050") continue;
          for (const it of (recPorKit.get(v.prod.id) || [])) if (it.tam) tam50.set(it.comp, it.tam.slice(0, 10));
        }
        // Linhas avulsas de UMA peça (capa OU almofada), já com o rótulo de enchimento no
        // nome da medida ("50×50 ( sem enchimento )" / "( com enchimento )") — a loja joga
        // esse "enchimento" numa linha de baixo em destaque, igual aos kits.
        const avulsaLinhas = (ref: string, ench: "sem" | "com", stockRef?: string) => {
          const cf = compInfo.get(ref); if (!cf) return null;
          const sref = stockRef || ref;                         // de qual peça LER o estoque (controle pela capa)
          const scod = String(tam50.get(sref) || "").trim();    // código 50×50 da peça do ESTOQUE (capa)
          const cod = (tam50.get(ref) || "").toLowerCase();     // código 50×50 da peça do PREÇO (ref)
          // só o tamanho 50×50: casa pelo CÓDIGO da receita (5K/7K); se não achar, pela MEDIDA 50×50.
          let tams = cod ? cf.tamanhos.filter((t) => String(t.tamanho || "").trim().toLowerCase() === cod) : [];
          if (!tams.length) tams = cf.tamanhos.filter((t) => soDig(t.medida) === "5050");
          if (!tams.length) return null;                        // sem 50×50 → sem opção avulsa
          const linhasA: Linha0[] = [];
          let estAv = 0;
          for (const t of tams) {
            const porTam = Number(campoPreco === "varejo" ? t.varejo : t.atacado) || 0;
            const base = porTam || (campoPreco === "varejo" ? cf.pv : cf.pa) || 0;
            const sul = Math.round(base * 100) / 100;
            const norte = Math.round(base * (1 + markupNorte / 100) * 100) / 100;
            const medEnch = `${t.medida} ( ${ench} enchimento )`;   // ex.: "50×50 ( sem enchimento )"
            const tid = idTam(medEnch);
            linhasA.push({ id: `${ref}-${tid}`, cod: ref, id_tamanho: tid, sul, norte });
            // saldo POR COR da peça NESTE tamanho (cadastro individual = erp_estoque, por
            // código Syntech ex.: "5K"). Nunca usa o estoque_geral (soma de tudo).
            const stKey = scod || String(t.tamanho || "").trim();   // capa → código da capa; capa própria → o mesmo
            const escTam = (itens[sref] && itens[sref][stKey]) || null;
            const resvTam = (reservado[sref] && reservado[sref][stKey]) || {}; // capas já seguradas pelos kits
            itens[ref] = itens[ref] || {};
            itens[ref][medEnch] = itens[ref][medEnch] || {};
            // SEM saldo por cor/tamanho no espelho → 0 (sob encomenda), nunca o total do cadastro.
            if (cf.cores.length) { for (const c of cf.cores) { const cid = idCor(c.nome || "", c.hex || "", ""); const bruto = escTam ? (Number(escTam[cid]) || 0) : 0; const s = Math.max(0, bruto - (Number(resvTam[cid]) || 0)); itens[ref][medEnch][cid] = s; estAv += s; } }
            else { const bruto = escTam ? Object.values(escTam).reduce((a, n) => a + (Number(n) || 0), 0) : 0; const resvTotal = Object.values(resvTam).reduce((a, n) => a + (Number(n) || 0), 0); const s = Math.max(0, bruto - resvTotal); itens[ref][medEnch]["-"] = s; estAv += s; }
          }
          for (const c of cf.cores) { const cid = idCor(c.nome || "", c.hex || "", ""); if (!coresMap.has(cid)) coresMap.set(cid, { id_cor: cid, oculta: false }); }
          return { estoque: estAv, linhas: linhasA };
        };
        const capaRef = [...compRefsFam].find((r) => tipoPeca(compInfo.get(r)?.nome || "") === "capa");
        const almoRef = [...compRefsFam].find((r) => tipoPeca(compInfo.get(r)?.nome || "") === "almofada");
        // UMA seção "Almofada avulsa 50×50" com as duas opções: sem enchimento (capa) e com
        // enchimento (almofada), cada uma com seu preço e estoque próprios.
        const avSem = capaRef ? avulsaLinhas(capaRef, "sem") : null;
        // CONTROLE PELA CAPA: a almofada (com enchimento) = capa + enchimento. Lê o estoque DA CAPA
        // (capaRef), não da almofada (que no Syntech fica esgotada — é montada na hora).
        const avCom = almoRef ? avulsaLinhas(almoRef, "com", capaRef || undefined) : null;
        const avLinhas = [...(avSem?.linhas || []), ...(avCom?.linhas || [])];
        if (avLinhas.length) {
          // capa e almofada dividem a MESMA capa física → o disponível é o da capa (não soma os dois).
          const estAv = Math.max(avSem?.estoque || 0, avCom?.estoque || 0);
          // compartilha=true: a loja divide o teto entre as duas opções (não vende além da capa).
          grupos.push({ id: `${prim.id}-av`, titulo: "Almofada avulsa 50×50", ref: "", estoque: estAv, linhas: avLinhas, compartilha: !!(capaRef && almoRef) });
          estTotal += estAv;
        }

        // MANTA AVULSA: a manta (ex.: KT1100-M, 120×180) também vende solta. Só mostra o que SOBRA depois
        // dos kits-manta (mesma conta da capa: o kit "segura" a manta em `reservado`). Estoque e preço por
        // tamanho vêm do Syntech (erp_estoque / TAMANHO_PROD); nada é inventado.
        const mantaRef = [...compRefsFam].find((r) => /manta/i.test(compInfo.get(r)?.nome || ""));
        if (mantaRef) {
          const cfM = compInfo.get(mantaRef)!;
          let tamReceita = "";
          for (const v of vars) for (const it of (recPorKit.get(v.prod.id) || [])) if (it.comp === mantaRef && it.tam) tamReceita = String(it.tam).trim();
          let tamsM = tamReceita ? cfM.tamanhos.filter((t) => String(t.tamanho || "").trim().toLowerCase() === tamReceita.toLowerCase()) : [];
          if (!tamsM.length) tamsM = cfM.tamanhos;
          const linhasM: Linha0[] = [];
          let estM = 0;
          for (const t of tamsM) {
            const porTam = Number(campoPreco === "varejo" ? t.varejo : t.atacado) || 0;
            const base = porTam || (campoPreco === "varejo" ? cfM.pv : cfM.pa) || 0;
            const sul = Math.round(base * 100) / 100;
            const norte = Math.round(base * (1 + markupNorte / 100) * 100) / 100;
            const medM = String(t.medida || "").trim();
            const tid = idTam(medM);
            linhasM.push({ id: `${mantaRef}-${tid}`, cod: mantaRef, id_tamanho: tid, sul, norte });
            const stKey = tamReceita || String(t.tamanho || "").trim();
            const escTam = (itens[mantaRef] && itens[mantaRef][stKey]) || null;
            const resvTam = (reservado[mantaRef] && reservado[mantaRef][stKey]) || {};
            itens[mantaRef] = itens[mantaRef] || {};
            itens[mantaRef][medM] = itens[mantaRef][medM] || {};
            if (cfM.cores.length) { for (const c of cfM.cores) { const cid = idCor(c.nome || "", c.hex || "", ""); const bruto = escTam ? (Number(escTam[cid]) || 0) : 0; const sM = Math.max(0, bruto - (Number(resvTam[cid]) || 0)); itens[mantaRef][medM][cid] = sM; estM += sM; } }
            else { const bruto = escTam ? Object.values(escTam).reduce((a, n) => a + (Number(n) || 0), 0) : 0; const resvTotal = Object.values(resvTam).reduce((a, n) => a + (Number(n) || 0), 0); const sM = Math.max(0, bruto - resvTotal); itens[mantaRef][medM]["-"] = sM; estM += sM; }
          }
          for (const c of cfM.cores) { const cid = idCor(c.nome || "", c.hex || "", ""); if (!coresMap.has(cid)) coresMap.set(cid, { id_cor: cid, oculta: false }); }
          if (linhasM.length) {
            grupos.push({ id: `${prim.id}-avm`, titulo: "Manta avulsa " + String(tamsM[0]?.medida || "").replace(/x/i, "×"), ref: "", estoque: estM, linhas: linhasM, compartilha: false });
            estTotal += estM;
          }
        }

        // Cor do anúncio que ESTE kit não tem (falta numa peça dele) = esgotada nesta linha. Sem o 0, a linha
        // emprestava o saldo da opção ao lado e deixava montar um pedido que o servidor recusa.
        for (const v of vars) {
          if (!v.prod.cores.length) continue;
          const doKit = itens[v.prod.id]?.[v.medida];
          if (doKit) for (const cid of coresMap.keys()) if (doKit[cid] === undefined) doKit[cid] = 0;
        }

        // EDIÇÃO LIMITADA em formato de KIT: toda ref com sigla ED é Edição Limitada (regra da
        // dona — vale pra almofada/capa/peseira/kit). Se as peças do kit (ou o ref do kit) forem
        // ED…, o kit é EL → vai pra Edição Limitada e NÃO é forçado pra Pronta Entrega (antes,
        // qualquer kit virava Pronta Entrega e perdia a EL). Sem ED → segue normal (nada muda).
        const isELkit = vars.some((v) =>
          /ED\d/i.test(String(v.prod.id || "")) ||
          (recPorKit.get(v.prod.id) || []).some((it) => /^ED/i.test(String(it.comp || "").trim()))
        );
        unificados.push({
          id: "kit-" + grp.fam.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, ""),
          nome: grp.fam, linha: isELkit ? "padrao" : prim.linha, pronta_entrega: isELkit ? false : true, _edicao_limitada: isELkit, _estoque_limitado: false,
          _desc_pct: 0, // desconto por enquanto só nos avulsos EL; kits ficam sem riscado
          _kit: true, _kitTitulo: grp.fam, composicao: "", tipo: "avulso", lancamento: false,
          foto: prim.foto, video: "", blocos: {}, estoque_geral: estTotal,
          cores: [...coresMap.values()],
          grupos,
        });
        } catch (e) {
          // esta família falhou: volta ao que era (os kits dela ficam como antes) e as outras continuam
          errosKits.push("família " + grp.fam + ": " + String((e as Error)?.message || e).slice(0, 160));
          for (const v of grp.vars) if (!removerAntes.has(v.prod.id)) idsRemover.delete(v.prod.id);
          unificados.length = unificadosAntes;
        }
      }
      // troca os kits individuais pelos anúncios unificados; remove também as variantes de kit
      // SEM receita (ficam ocultas do catálogo até cadastrarem a composição no Syntech).
      for (let i = produtos.length - 1; i >= 0; i--) if (idsRemover.has(produtos[i].id) || ocultarSemReceita.has(produtos[i].id)) produtos.splice(i, 1);
      for (const u of unificados) produtos.push(u);
    }
  } catch (e) { errosKits.push("geral: " + String((e as Error)?.message || e).slice(0, 160)); /* kits: nunca derruba o catálogo */ }

  // COR POR LINHA: o anúncio junta as cores de várias referências (peseira, capa, almofada, kits). Cada linha diz
  // quais delas a sua referência NÃO tem, para a loja não oferecer aquele tamanho nessa cor (regra de src/cores-kit).
  for (const p of produtos as unknown as { cores?: { id_cor: string }[]; grupos?: { linhas?: { cod: string; sem_cores?: string[] }[] }[] }[]) {
    for (const g of p.grupos || []) for (const l of g.linhas || []) {
      const daRef = cadCores.de(l.cod);
      if (!daRef.length) continue;
      const tem = new Set(daRef.map((c) => idCor(String(c.nome || "").trim(), c.hex || "", "")));
      const sem = (p.cores || []).map((c) => c.id_cor).filter((id) => !tem.has(id));
      if (sem.length) l.sem_cores = sem;
    }
  }

  // VISIBILIDADE COMERCIAL (tabela local): modelos exclusivos / private label / uso interno NÃO saem nos catálogos
  // externos. Como TUDO (HTML da loja, /precos, /disponibilidade, preço do /pedido) nasce daqui, a trava vale
  // também para chamadas diretas à API. Tabela vazia = nenhum efeito.
  try {
    // CATÁLOGO INTERNO (equipe): vê exclusivos e private label, mas não o que está aguardando liberação.
    // gestao=true é só para as telas do Master (fotos, vídeos, textos), que precisam preparar o produto antes de liberar.
    marca("cat_ate_ocultos"); const ocultos = gestao ? new Set<string>() : await codigosEscondidos(env, interno); marca("cat_ocultos");
    if (ocultos.size) {
      type LinhaV = { cod?: string }; type GrupoV = { linhas?: LinhaV[] };
      for (let i = produtos.length - 1; i >= 0; i--) {
        const pv = produtos[i] as unknown as { grupos?: GrupoV[] };
        const gs = (pv.grupos || []).map((g) => ({ ...g, linhas: (g.linhas || []).filter((l) => !refOculta(ocultos, String(l.cod || ""))) })).filter((g) => g.linhas.length > 0);
        if (!gs.length) { produtos.splice(i, 1); continue; }
        pv.grupos = gs as unknown as GrupoV[];
      }
      for (const k of Object.keys(itens)) if (refOculta(ocultos, k)) delete itens[k];
    }
  } catch { /* visibilidade: nunca derruba o catálogo */ }

  // FORA DE LINHA com estoque: vende só o saldo (a loja limita as quantidades). Com produção especial autorizada, segue livre.
  try {
    const so = gestao ? new Set<string>() : await refsSoEstoque(env, pessoaDe(interno));
    if (so.size) {
      for (const p of produtos as unknown as { grupos?: { linhas?: { cod?: string; so_estoque?: number }[] }[]; _estoque_limitado?: boolean }[]) {
        const linhas = (p.grupos || []).flatMap((g) => g.linhas || []);
        for (const l of linhas) if (so.has(String(l.cod || "").toLowerCase())) {
          l.so_estoque = 1;
          const cod = String(l.cod); // almofada sem saldo próprio mostra o da capa (o estoque é controlado pela capa)
          if (/A$/i.test(cod) && !itens[cod] && itens[cod.slice(0, -1) + "C"]) itens[cod] = itens[cod.slice(0, -1) + "C"];
        }
        if (linhas.length && linhas.every((l) => l.so_estoque)) {
          p._estoque_limitado = true;
          // só o que tem peça: o visitante não recebe saldo, então a loja dele não saberia esconder sozinha
          const q = p as unknown as { cores?: { id_cor: string; oculta?: boolean }[]; grupos: { linhas: { cod: string; id_tamanho: string }[] }[] };
          const tem = (cod: string, med: string, cor?: string) => Object.entries(itens[cod]?.[med] || {}).some(([id, n]) => (!cor || id === cor) && n > 0);
          const medida = (id: string) => [...tamPorMedida.values()].find((m) => (m as { id?: string }).id === id) as { medida?: string; nome?: string } | undefined;
          const medDe = (id: string) => medida(id)?.medida || medida(id)?.nome || id;
          // sem peça nenhuma só aparece por liberação "ver": mostra o produto inteiro
          if (!(q.grupos || []).some((g) => (g.linhas || []).some((l) => tem(l.cod, medDe(l.id_tamanho))))) continue;
          for (const g of q.grupos || []) g.linhas = (g.linhas || []).filter((l) => tem(l.cod, medDe(l.id_tamanho)));
          q.grupos = (q.grupos || []).filter((g) => g.linhas.length);
          for (const c of q.cores || []) if (!q.grupos.some((g) => g.linhas.some((l) => tem(l.cod, medDe(l.id_tamanho), c.id_cor)))) c.oculta = true;
        }
      }
    }
  } catch { /* fora de linha: nunca derruba o catálogo (o fechamento do pedido confere de novo) */ }

  // ÚLTIMAS UNIDADES: produto fora de linha que ainda tem saldo livre ganha o selo (automático; sem desconto, sem categoria).
  try {
    if (!gestao) {
      const ult = new Set(await refsUltimasUnidades(env));
      if (ult.size) {
        for (const p of produtos as unknown as { grupos?: { linhas?: { cod?: string }[] }[]; ultimas_unidades?: boolean }[])
          if ((p.grupos || []).some((g) => (g.linhas || []).some((l) => ult.has(String(l.cod || "").toLowerCase())))) p.ultimas_unidades = true;
      }
    }
  } catch { /* selo: nunca derruba o catálogo */ }

  // TARJA PERSONALIZADA (texto escolhido na Gestão, por modelo e por grupo): vai sobre a foto, igual ao selo acima.
  try {
    if (!gestao) {
      const rt = (await env.DB.prepare("SELECT grupo, modelo, tarja FROM catalogo_modelo_grupo WHERE tarja IS NOT NULL AND tarja <> ''").all<{ grupo: string; modelo: string; tarja: string }>()).results || [];
      if (rt.length) {
        const mapa = new Map(rt.map((r) => [String(r.grupo) + ":" + String(r.modelo).toLowerCase(), r.tarja]));
        for (const p of produtos as unknown as { id?: string; _kit?: boolean; _edicao_limitada?: boolean; tarja?: string; grupos?: { linhas?: { cod?: string }[] }[] }[]) {
          // o anúncio de kit reúne vários códigos (id "kit-…"): a tarja é achada pelo código de um deles
          const id = String((p._kit ? p.grupos?.[0]?.linhas?.[0]?.cod : p.id) || ""); if (!id) continue;
          const t = mapa.get((p._edicao_limitada ? "ed" : grupoDoCodigoTarja(id)) + ":" + modeloDoRef(id).toLowerCase());
          if (t) p.tarja = t;
        }
      }
    }
  } catch { /* tarja: nunca derruba o catálogo */ }

  // COLEÇÃO (Clássicos / Outlet): só muda a seção onde o produto aparece. Sem marca = coleção atual.
  try {
    const sit = await carregarSituacao(env);
    if (sit.size) {
      const agr = await carregarAgrupa(env), nomes = await nomesCategorias(env);
      for (const p of produtos as unknown as { grupos?: { linhas?: { cod?: string }[] }[]; colecao?: string; colecao_nome?: string }[]) {
        const cod = p.grupos?.[0]?.linhas?.[0]?.cod;
        // KIT não herda a marca antiga, que é só pelo número do modelo (ex.: "1028"): ela vale para as peças, não para o kit.
        const cat = cod ? sit.get(grupoDoCodigoTarja(cod) === "kt" ? chaveLinha(agr, cod).toLowerCase() : chaveModelo(agr, cod))?.categoria : undefined;
        if (cat && cat !== "atual") { p.colecao = cat; p.colecao_nome = nomes[cat]; }
      }
    }
  } catch { /* coleção: nunca derruba o catálogo */ }

  const kit_pecas = await pecasDosKits(env, produtos);
  return {
    kit_pecas,
    banco_cores: [...corPorChave.values()],
    banco_tamanhos: [...tamPorMedida.values()],
    produtos,
    estoque: { atualizadoMs: Date.now(), itens },
    _resumo: { produtos: produtos.length, cores: corPorChave.size, tamanhos: tamPorMedida.size, ...(errosKits.length ? { erros_kits: errosKits } : {}) },
  };
}

// Código individual das peças de cada kit presente no catálogo: { "CÓDIGO DO KIT": [{ c: código da peça, q: quantidade }] }.
async function pecasDosKits(env: Env, produtos: unknown[]): Promise<Record<string, { c: string; q: number }[]>> {
  const noCatalogo = new Set<string>();
  for (const p of produtos as { grupos?: { linhas?: { cod?: string }[] }[] }[]) for (const g of p.grupos || []) for (const l of g.linhas || []) noCatalogo.add(String(l.cod || "").trim().toUpperCase());
  const r = await env.DB.prepare("SELECT kit_ref, componente_ref, quantidade FROM erp_kit_receita ORDER BY kit_ref, componente_ref").all<{ kit_ref: string; componente_ref: string; quantidade: number }>().catch(() => ({ results: [] as { kit_ref: string; componente_ref: string; quantidade: number }[] }));
  const out: Record<string, { c: string; q: number }[]> = {};
  for (const x of r.results || []) {
    const k = String(x.kit_ref || "").trim().toUpperCase();
    if (noCatalogo.has(k) && classe(k) === "kit_pai") (out[k] = out[k] || []).push({ c: String(x.componente_ref || "").trim().toUpperCase(), q: Number(x.quantidade) || 1 });
  }
  return out;
}

// Monta o DOCUMENTO COMPLETO do catálogo no formato do site, 100% do ERP.
// Usa só o LAYOUT/CONFIG do catálogo atual (aberturas, linhas_ocultas, reajustes,
// varejo, _bancoTamV3, region, cor_categorias, capa, representantes, pedido_config,
// contato…) e troca TODO o conteúdo de produto pelo ERP. Separa a Edição Limitada
// na seção própria. IMPORTANTE: o site NÃO mostra produto SEM FOTO — por isso
// casamos cada produto do ERP com a FOTO do catálogo atual pelo NOME do modelo
// (as fotos continuam no Cloudinary; só o preço/estrutura vem do Syntech).
const normNome = (s: string) => String(s || "").toUpperCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Z0-9]/g, "");
export async function gerarDocSite(env: Env, interno: boolean | Visao | Pessoa = false, gestao = false): Promise<Record<string, unknown>> {
  const cat = await gerarCatalogoSite(env, interno, gestao); marca("doc_catalogo_pronto");
  type Prod = { nome?: string; foto?: string; fotoDescricao?: string; blocos?: Record<string, unknown>; _edicao_limitada?: boolean;[k: string]: unknown };
  const prods = (cat.produtos as Prod[]) || [];
  let base: Record<string, unknown> = {};
  try { base = (await lerDocumento(env, "catalogo/main")) || {}; } catch { base = {}; }
  const baseEL = (base.edicao_limitada && typeof base.edicao_limitada === "object") ? (base.edicao_limitada as Record<string, unknown>) : {};

  // Mapa NOME-do-modelo → foto/vídeo/descrição/blocos, do catálogo atual (produtos + EL).
  type FotoInfo = { foto: string; video: string; fotoDescricao: string; blocos: Record<string, unknown> };
  const fotoMap = new Map<string, FotoInfo>();
  const baseProdAll = [
    ...(Array.isArray(base.produtos) ? (base.produtos as Prod[]) : []),
    ...(Array.isArray(baseEL.produtos) ? (baseEL.produtos as Prod[]) : []),
  ];
  for (const p of baseProdAll) {
    if (p && p.foto) {
      const k = normNome(p.nome || "");
      if (k && !fotoMap.has(k)) fotoMap.set(k, { foto: p.foto, video: String((p as { video?: unknown }).video || ""), fotoDescricao: p.fotoDescricao || "", blocos: (p.blocos && typeof p.blocos === "object") ? p.blocos : {} });
    }
  }
  const aber = (base.aberturas && typeof base.aberturas === "object") ? (base.aberturas as Record<string, { foto?: string }>) : {};
  const placeholder = aber.padrao?.foto || ((base.capa as { foto?: string } | undefined)?.foto) || "";
  // Deriva o MODELO (a linha, ex.: "WAVE") a partir do nome do kit, pra casar a
  // foto/ficha do card curado mesmo quando o kit AINDA não está agrupado (sem receita):
  // "KIT WAVE KING + 55X35" → tira "KIT", corta na variação/"+" → "WAVE".
  const modeloDoNome = (nome: string) =>
    String(nome || "").replace(/^\s*KITS?\s+/i, "").replace(/\b(QUEEN|KING|CASAL|MANTAS?)\b.*$/i, "").replace(/\+.*$/, "").trim();
  for (const p of prods) {
    // KIT: casa foto/vídeo/textos tentando vários nomes — a ficha do catálogo antigo
    // pode estar na FAMÍLIA ("Kit Balls"), no MODELO sem "KIT" ("Balls"/"Wave", a mesma
    // linha das peças) ou no nome longo do Syntech ("KIT BALLS QUEEN + 55X35").
    const kitTit = (p as { _kitTitulo?: unknown })._kitTitulo;
    const fam = (typeof kitTit === "string" && kitTit.trim()) ? kitTit.trim() : "";
    // modelo = da família ("Kit Balls" → "Balls") OU derivado do nome do produto
    // (serve pros kits ainda NÃO agrupados: "KIT WAVE KING + 55X35" → "Wave").
    const modelo = (fam ? fam.replace(/^\s*KITS?\s+/i, "").trim() : "") || modeloDoNome(p.nome || "");
    const mMain = (fam && fotoMap.get(normNome(fam))) || fotoMap.get(normNome(p.nome || ""));
    const mAlt = modelo ? fotoMap.get(normNome(modelo)) : undefined;      // herda foto/vídeo/textos do modelo ("Balls"/"Wave")
    p.foto = mMain?.foto || mAlt?.foto || p.foto || placeholder;
    p.video = mMain?.video || mAlt?.video || "";
    p.fotoDescricao = mMain?.fotoDescricao || mAlt?.fotoDescricao || "";
    const bl = (mMain?.blocos && Object.keys(mMain.blocos).length) ? mMain.blocos
      : (mAlt?.blocos && Object.keys(mAlt.blocos).length) ? mAlt.blocos : null;
    if (bl) p.blocos = bl;
  }
  // KIT: só AGORA (depois de casar a foto/vídeo/textos) renomeia o anúncio pra só a
  // família ("Kit Balls"), deixando o título limpo.
  for (const p of prods) {
    const t = (p as { _kitTitulo?: unknown })._kitTitulo;
    if (typeof t === "string" && t.trim()) p.nome = t.trim();
  }

  // EXTRA da dona (nosso banco): vídeo e textos que ela coloca por produto. Vence o
  // catálogo antigo — é a forma de pôr vídeo/texto em quem não tem (ex.: kits).
  try {
    const { results: extras } = await env.DB.prepare("SELECT ref, video, texto FROM loja_produto_extra").all<{ ref: string; video: string | null; texto: string | null }>();
    if (extras && extras.length) {
      const exMap = new Map<string, { video: string | null; texto: string | null }>();
      for (const e of extras) exMap.set(String(e.ref || "").trim(), { video: e.video, texto: e.texto });
      for (const p of prods) {
        const ex = exMap.get(String((p as { id?: unknown }).id || "").trim());
        if (!ex) continue;
        if (ex.video && ex.video.trim()) p.video = ex.video.trim();
        if (ex.texto && ex.texto.trim()) {
          const bl: Record<string, unknown> = (p.blocos && typeof p.blocos === "object") ? { ...p.blocos } : {};
          bl["Detalhes"] = ex.texto.trim();
          p.blocos = bl;
        }
      }
    }
  } catch { /* extra: silencioso */ }

  // Foto do TECIDO por cor: casa pelo NOME da cor com o banco_cores do catálogo atual.
  type CorBase = { nome?: string; foto?: string };
  const corFotoMap = new Map<string, string>();
  for (const c of (Array.isArray(base.banco_cores) ? (base.banco_cores as CorBase[]) : [])) {
    const k = normNome(c.nome || "");
    if (k && c.foto && !corFotoMap.has(k)) corFotoMap.set(k, c.foto);
  }
  for (const c of (Array.isArray(cat.banco_cores) ? (cat.banco_cores as { nome?: string; foto?: string }[]) : [])) {
    const f = corFotoMap.get(normNome(c.nome || ""));
    if (f) c.foto = f;
  }

  // OVERRIDE de imagens da dona (tabela loja_imagem, editada na página "Imagens"):
  //  - foto do PRODUTO (tipo='produto') vence a foto casada do Syntech/Cloudinary;
  //  - foto da COR por MODELO (tipo='cor') — a global é por NOME de cor (igual pra todos),
  //    então aqui gravamos a foto NA PRÓPRIA cor do produto, pra cada modelo ter a sua
  //    (é o que conserta Stanza/Chess). A loja lê a foto da cor do produto, caindo na
  //    global só quando não há override.
  try {
    const { results: imgs } = await env.DB.prepare("SELECT tipo, modelo, cor, foto FROM loja_imagem").all<{ tipo: string; modelo: string; cor: string; foto: string }>();
    const ovProd = new Map<string, string>(), ovCor = new Map<string, string>();
    for (const r of imgs || []) { if (!r.foto) continue; if (r.tipo === "produto") ovProd.set(String(r.modelo), r.foto); else ovCor.set(String(r.modelo) + "|" + String(r.cor), r.foto); }
    const corFotoGlobal = new Map<string, string>();
    for (const c of (Array.isArray(cat.banco_cores) ? (cat.banco_cores as { id?: string; foto?: string }[]) : [])) if (c.id && c.foto) corFotoGlobal.set(String(c.id), c.foto);
    for (const p of prods) {
      const pid = String((p as { id?: unknown }).id || "");
      if (pid && ovProd.has(pid)) p.foto = ovProd.get(pid)!;
      const cores = (p as { cores?: { id_cor: string; foto?: string }[] }).cores;
      if (Array.isArray(cores)) for (const c of cores) {
        c.foto = ovCor.get(pid + "|" + String(c.id_cor)) || corFotoGlobal.get(String(c.id_cor)) || "";
      }
    }
  } catch { /* overrides de imagem: silencioso */ }

  // GALERIA publicada no painel (várias fotos/vídeos por produto e por cor): vale por cima do automático.
  marca("doc_antes_midias"); try { await aplicarMidias(env, prods as Record<string, unknown>[]); marca("doc_midias"); } catch { /* galeria: fica o automático */ }

  // Estoque REAL por cor/tamanho (espelho do erp_estoque), pra decidir o "sai quando zera"
  // da EL. NÃO usa estoque_geral do cadastro — esse costuma vir 0 mesmo com saldo por cor.
  const estItens = ((cat.estoque as { itens?: Record<string, Record<string, Record<string, number>>> } | undefined)?.itens) || {};
  const temEstoqueReal = (p: Prod): boolean => {
    const gs = (p as { grupos?: { linhas?: { cod?: string }[] }[] }).grupos || [];
    for (const g of gs) for (const l of (g.linhas || [])) {
      const m = estItens[String(l.cod || "")]; if (!m) continue;
      for (const med of Object.keys(m)) for (const cor of Object.keys(m[med])) if ((Number(m[med][cor]) || 0) > 0) return true;
    }
    return false;
  };
  const normais: Prod[] = [], limitada: Prod[] = [];
  for (const p of prods) {
    if (p._edicao_limitada) {
      // Edição Limitada é promoção com estoque controlado: SAI do catálogo quando NÃO há
      // mais saldo REAL (por cor/tamanho). Enquanto tiver saldo, aparece.
      if (temEstoqueReal(p)) limitada.push(p);
    } else normais.push(p);
  }
  // Edição Limitada: SÓ o que tem sigla ED (ED####) E ainda tem estoque. Não herda os
  // produtos do catálogo antigo — monta explícito e esconde se vazio.
  const edicaoLimitada = {
    produtos: limitada,
    oculta: limitada.length === 0,
    abertura: (baseEL as { abertura?: unknown }).abertura ?? null,
    ordenar_por: (baseEL as { ordenar_por?: unknown }).ordenar_por ?? null,
    categorias: [],
  };
  return {
    ...base, // mantém TODO o layout/config do site
    produtos: normais,
    edicao_limitada: edicaoLimitada,
    estoque_el: {}, // estoque da EL antiga não se aplica
    banco_cores: cat.banco_cores,
    banco_tamanhos: cat.banco_tamanhos,
    kit_pecas: cat.kit_pecas,
    estoque: cat.estoque,
    atualizado_em: Date.now(),
    _origem_erp: true,
    _resumo: {
      ...cat._resumo,
      normais: normais.length,
      edicao_limitada: limitada.length,
      produtos_com_foto: prods.filter((p) => p.foto && (!placeholder || p.foto !== placeholder)).length,
    },
  };
}

// Prévia (JSON) do catálogo gerado do ERP no formato do site. Não grava no site.
integracao.get("/catalogo-site", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  return c.json(await gerarCatalogoSite(c.env));
});


// KIT: é um anúncio à parte, com cores e fotos próprias, mas é o MESMO modelo das peças. O modelo sai dos códigos
// das linhas (o que mais aparece). Kit de Edição Limitada não se mistura com o modelo comum.
function modeloDoKit(agr: Awaited<ReturnType<typeof carregarAgrupa>>, p: unknown): string {
  const n = new Map<string, number>();
  for (const g of (p as { grupos?: { linhas?: { cod?: string }[] }[] }).grupos || []) for (const l of g.linhas || []) { const m = l.cod ? modeloCom(agr, String(l.cod)) : ""; if (m) n.set(m, (n.get(m) || 0) + 1); }
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
}
// Mesma divisão de categorias que o catálogo da loja usa (SECOES em loja.html).
function categoriaDaLoja(p: unknown): string {
  const x = p as { pronta_entrega?: boolean; linha?: string };
  return x.pronta_entrega ? "Pronta Entrega" : x.linha === "polisoft" ? "Linha Polisoft" : x.linha === "soft" ? "Linha Soft" : x.linha === "natal" ? "Natal" : "Outros";
}
// Quadros de texto que o anúncio já mostra no catálogo: [título, texto].
function textosDoCatalogo(p: unknown): [string, string][] {
  const b = (p as { blocos?: unknown }).blocos;
  if (!b || typeof b !== "object") return [];
  return Object.entries(b as Record<string, unknown>).map(([t, v]) => [t, String(v ?? "").trim()] as [string, string]).filter(([, v]) => v);
}

// Lista os produtos do catálogo (id, nome, se já tem vídeo) + o EXTRA salvo pela dona,
// pra tela "Vídeos e textos" do admin escolher e editar.
integracao.get("/catalogo-produtos", async (c) => {
  const g = await soMasterCatalogo(c); if ("erro" in g) return g.erro;
  const doc = await gerarDocSite(c.env, true, true); // gestão: vê também exclusivos e produtos aguardando
  const normais = Array.isArray(doc.produtos) ? (doc.produtos as Record<string, unknown>[]) : [];
  const elDoc = doc.edicao_limitada as { produtos?: unknown[] } | undefined;
  const limitada = elDoc && Array.isArray(elDoc.produtos) ? (elDoc.produtos as Record<string, unknown>[]) : [];
  const todos = [...normais, ...limitada];
  const agr = await carregarAgrupa(c.env);
  const el = new Set<Record<string, unknown>>(limitada);
  const { results: ex } = await c.env.DB.prepare("SELECT ref, video, texto FROM loja_produto_extra").all<{ ref: string; video: string | null; texto: string | null }>().catch(() => ({ results: [] as { ref: string; video: string | null; texto: string | null }[] }));
  const exMap = new Map(ex.map((e) => [String(e.ref || "").trim(), e]));
  const lista = todos.map((p) => {
    const id = String(p.id || "");
    const e = exMap.get(id.trim());
    const categoria = el.has(p) ? "Edição Limitada" : categoriaDaLoja(p);
    return {
      id, nome: String(p.nome || ""), pronta_entrega: !!p.pronta_entrega, kit: !!p._kit,
      categoria, ...(p._kit && !el.has(p) ? { modelo: modeloDoKit(agr, p) } : {}),
      textos: textosDoCatalogo(p).filter(([t]) => !(t === "Detalhes" && e?.texto)),
      tem_video: !!(p.video && String(p.video).trim()),
      extra_video: e?.video || "", extra_texto: e?.texto || "",
    };
  }).filter((p) => p.id);
  return c.json(lista);
});

// Salva (ou apaga) o vídeo/texto EXTRA de um produto do catálogo.
integracao.post("/produto-extra", async (c) => {
  const g = await soMasterCatalogo(c); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ id?: string; video?: string; texto?: string }>().catch(() => ({} as { id?: string; video?: string; texto?: string }));
  const id = String(b.id || "").trim();
  if (!id) return c.json({ error: "sem_id" }, 400);
  const video = String(b.video || "").trim() || null;
  const texto = String(b.texto || "").trim() || null;
  if (!video && !texto) {
    await c.env.DB.prepare("DELETE FROM loja_produto_extra WHERE ref=?").bind(id).run();
    return c.json({ ok: true, removido: true });
  }
  await c.env.DB.prepare(
    "INSERT INTO loja_produto_extra (ref, video, texto, atualizado_em) VALUES (?,?,?,datetime('now')) ON CONFLICT(ref) DO UPDATE SET video=excluded.video, texto=excluded.texto, atualizado_em=datetime('now')"
  ).bind(id, video, texto).run();
  return c.json({ ok: true });
});

// Fotos, vídeos e banners do catálogo: só o Master mexe (as telas já são só dele; a API agora também).
const TIPOS_IMAGEM: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };
async function soMasterCatalogo(c: Parameters<typeof usuarioLogado>[1]): Promise<{ u: unknown } | { erro: Response }> {
  const u = await usuarioLogado(c.env as Env, c);
  if (!u) return { erro: Response.json({ error: "sessao_invalida", relogar: true }, { status: 401 }) };
  if (!u.admin) return { erro: Response.json({ error: "so_master", msg: "Só o Master mexe no catálogo." }, { status: 403 }) };
  return { u };
}

// ── BANNERS da loja (cadastrados pela dona) ──────────────────────────────────
// Lê/grava a lista de banners (config loja_banners). Cada banner:
//   { id, img, kicker, titulo, sub, botao_texto, botao_link, ativo, ordem }
integracao.get("/loja-banners", async (c) => {
  const g = await soMasterCatalogo(c); if ("erro" in g) return g.erro;
  const raw = await c.env.DB.prepare("SELECT valor FROM config WHERE chave='loja_banners'").first<{ valor: string | null }>();
  let banners: unknown[] = [];
  try { const a = raw?.valor ? JSON.parse(raw.valor) : []; if (Array.isArray(a)) banners = a; } catch { banners = []; }
  const ir = await c.env.DB.prepare("SELECT valor FROM config WHERE chave='loja_banner_intervalo'").first<{ valor: string | null }>();
  const intervalo = Math.max(2, Math.min(30, Number(ir?.valor) || 5));
  return c.json({ banners, intervalo });
});
integracao.post("/loja-banners", async (c) => {
  const g = await soMasterCatalogo(c); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ banners?: unknown[]; intervalo?: number }>().catch(() => ({} as { banners?: unknown[]; intervalo?: number }));
  const lista = Array.isArray(b.banners) ? b.banners.slice(0, 30) : [];
  const intervalo = Math.max(2, Math.min(30, Number(b.intervalo) || 5));
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES ('loja_banners', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')").bind(JSON.stringify(lista)),
    c.env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES ('loja_banner_intervalo', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')").bind(String(intervalo)),
  ]);
  return c.json({ ok: true, n: lista.length });
});
// Upload da imagem do banner → R2 → devolve a URL pública nossa.
integracao.post("/banner-upload", async (c) => {
  const g = await soMasterCatalogo(c); if ("erro" in g) return g.erro;
  const form = await c.req.formData().catch(() => null);
  const entry = form?.get("file");
  if (!entry || typeof entry === "string") return c.json({ error: "arquivo é obrigatório" }, 400);
  const file = entry as Blob & { name?: string };
  if (file.size === 0) return c.json({ error: "arquivo vazio" }, 400);
  if (file.size > 12 * 1024 * 1024) return c.json({ error: "imagem muito grande (máx. 12MB)" }, 400);
  const ct = file.type || "image/jpeg";
  if (!TIPOS_IMAGEM[ct]) return c.json({ error: "envie uma imagem (jpg/png/webp)" }, 400);
  const ext = TIPOS_IMAGEM[ct];
  const nome = `banner-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  try { await c.env.BUCKET.put(`loja/${nome}`, await file.arrayBuffer(), { httpMetadata: { contentType: ct } }); }
  catch (e) { return c.json({ error: "não consegui salvar (" + String((e as Error)?.message || e).slice(0, 100) + ")" }, 500); }
  return c.json({ ok: true, url: `${new URL(c.req.url).origin}/api/integracao/loja-arquivo/${nome}` });
});
// Serve a imagem do banner (do R2).
integracao.get("/loja-arquivo/:nome", async (c) => {
  const nome = c.req.param("nome").replace(/[^a-zA-Z0-9._-]/g, "");
  // O iPhone só toca vídeo se o servidor entregar o arquivo em pedaços (cabeçalho Range).
  const faixa = /^bytes=(\d*)-(\d*)$/.exec(c.req.header("Range") || "");
  const info = faixa && (faixa[1] || faixa[2]) ? await c.env.BUCKET.head(`loja/${nome}`) : null;
  let ini = 0, fim = 0;
  if (info && faixa) {
    ini = faixa[1] ? Number(faixa[1]) : Math.max(0, info.size - Number(faixa[2]));
    fim = faixa[1] && faixa[2] ? Math.min(Number(faixa[2]), info.size - 1) : info.size - 1;
    if (ini > fim || ini >= info.size) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${info.size}` } });
  }
  const obj = await c.env.BUCKET.get(`loja/${nome}`, info ? { range: { offset: ini, length: fim - ini + 1 } } : undefined);
  if (!obj) return c.text("não encontrado", 404);
  const h = new Headers();
  obj.writeHttpMetadata(h);
  h.set("Cache-Control", "public, max-age=31536000, immutable");
  h.set("Accept-Ranges", "bytes");
  h.set("X-Content-Type-Options", "nosniff");
  if (info) h.set("Content-Range", `bytes ${ini}-${fim}/${info.size}`);
  return new Response(obj.body, { status: info ? 206 : 200, headers: h });
});
// Vídeo MP4 da galeria (até 60 MB) → R2.
integracao.post("/loja-video-upload", async (c) => {
  const g = await soMasterCatalogo(c); if ("erro" in g) return g.erro;
  const form = await c.req.formData().catch(() => null);
  const entry = form?.get("file");
  if (!entry || typeof entry === "string") return c.json({ error: "arquivo é obrigatório" }, 400);
  const file = entry as Blob;
  if (file.size > 60 * 1024 * 1024) return c.json({ error: "vídeo muito grande (máx. 60MB)" }, 400);
  const dados = await file.arrayBuffer();
  const marca = new TextDecoder().decode(dados.slice(4, 8));
  if (marca !== "ftyp") return c.json({ error: "envie um vídeo MP4" }, 400);
  const nome = `vid-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.mp4`;
  try { await c.env.BUCKET.put(`loja/${nome}`, dados, { httpMetadata: { contentType: "video/mp4" } }); }
  catch (e) { return c.json({ error: "não consegui salvar (" + String((e as Error)?.message || e).slice(0, 100) + ")" }, 500); }
  return c.json({ ok: true, url: `${new URL(c.req.url).origin}/api/integracao/loja-arquivo/${nome}` });
});

// ── IMAGENS da loja (fotos de cor por modelo + foto do produto) ──────────────
// Página "Imagens": a dona sobe/troca as fotos. Guarda em loja_imagem e serve do R2.
// Upload da imagem → R2 → devolve a URL nossa (mesmo esquema do banner).
integracao.post("/loja-imagem-upload", async (c) => {
  const g = await soMasterCatalogo(c); if ("erro" in g) return g.erro;
  const form = await c.req.formData().catch(() => null);
  const entry = form?.get("file");
  if (!entry || typeof entry === "string") return c.json({ error: "arquivo é obrigatório" }, 400);
  const file = entry as Blob & { name?: string };
  if (file.size === 0) return c.json({ error: "arquivo vazio" }, 400);
  // foto de produto é guardada ORIGINAL (sem reduzir): limite alto
  if (file.size > 60 * 1024 * 1024) return c.json({ error: "imagem muito grande (máx. 60MB)" }, 400);
  const ct = file.type || "image/jpeg";
  if (!TIPOS_IMAGEM[ct]) return c.json({ error: "envie uma imagem (jpg/png/webp)" }, 400);
  const ext = TIPOS_IMAGEM[ct];
  const nome = `img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  try { await c.env.BUCKET.put(`loja/${nome}`, await file.arrayBuffer(), { httpMetadata: { contentType: ct } }); }
  catch (e) { return c.json({ error: "não consegui salvar (" + String((e as Error)?.message || e).slice(0, 100) + ")" }, 500); }
  return c.json({ ok: true, url: `${new URL(c.req.url).origin}/api/integracao/loja-arquivo/${nome}` });
});
// Lista os produtos do catálogo (com as cores) e a foto ATUAL de cada um — já com os
// overrides aplicados — pra a dona ver e trocar. Inclui a Edição Limitada.
integracao.get("/loja-imagens", async (c) => {
  const g = await soMasterCatalogo(c); if ("erro" in g) return g.erro;
  const doc = await gerarDocSite(c.env, true, true); // gestão: vê também exclusivos e produtos aguardando (para pôr foto)
  type Cor = { id_cor?: string; foto?: string };
  type P = { id?: string; nome?: string; foto?: string; cores?: Cor[]; pronta_entrega?: boolean; linha?: string; _kit?: boolean; grupos?: { linhas?: { cod?: string }[] }[] };
  const agr = await carregarAgrupa(c.env);
  const banco = Array.isArray((doc as { banco_cores?: unknown }).banco_cores) ? (doc as { banco_cores: { id?: string; nome?: string; hex?: string }[] }).banco_cores : [];
  const corInfo = new Map<string, { nome: string; hex: string }>();
  for (const c2 of banco) corInfo.set(String(c2.id || ""), { nome: String(c2.nome || ""), hex: String(c2.hex || "") });
  const normais = Array.isArray((doc as { produtos?: unknown }).produtos) ? (doc as { produtos: P[] }).produtos : [];
  const elDoc = (doc as { edicao_limitada?: { produtos?: P[] } }).edicao_limitada;
  const el = elDoc && Array.isArray(elDoc.produtos) ? elDoc.produtos : [];
  const monta = (p: P, categoria: string) => ({
    id: String(p.id || ""), nome: String(p.nome || ""), foto: String(p.foto || ""), categoria,
    texto_catalogo: textosDoCatalogo(p).length > 0,
    ...(p._kit ? { kit: true, ...(categoria === "Edição Limitada" ? {} : { modelo: modeloDoKit(agr, p) }) } : {}),
    cores: (Array.isArray(p.cores) ? p.cores : []).map((c2) => { const ci = corInfo.get(String(c2.id_cor || "")) || { nome: "", hex: "" }; return { id_cor: String(c2.id_cor || ""), nome: ci.nome, hex: ci.hex, foto: String(c2.foto || "") }; }),
  });
  const produtos = [...normais.map((p) => monta(p, categoriaDaLoja(p))), ...el.map((p) => monta(p, "Edição Limitada"))];
  return c.json({ produtos });
});
// Salva (ou remove, se foto vazia) a foto de um produto (tipo=produto) ou de uma cor de
// um modelo (tipo=cor). Chave: (tipo, modelo, cor).
integracao.post("/loja-imagem", async (c) => {
  const g = await soMasterCatalogo(c); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ tipo?: string; modelo?: string; cor?: string; foto?: string }>().catch(() => ({} as { tipo?: string; modelo?: string; cor?: string; foto?: string }));
  const tipo = b.tipo === "cor" ? "cor" : "produto";
  const modelo = String(b.modelo || "").trim();
  const cor = tipo === "cor" ? String(b.cor || "").trim() : "";
  const foto = String(b.foto || "").trim();
  if (!modelo) return c.json({ error: "modelo é obrigatório" }, 400);
  if (tipo === "cor" && !cor) return c.json({ error: "cor é obrigatória" }, 400);
  if (!foto) {
    await c.env.DB.prepare("DELETE FROM loja_imagem WHERE tipo=? AND modelo=? AND cor=?").bind(tipo, modelo, cor).run();
    return c.json({ ok: true, removido: true });
  }
  await c.env.DB.prepare("INSERT INTO loja_imagem (tipo, modelo, cor, foto, atualizado_em) VALUES (?,?,?,?,datetime('now')) ON CONFLICT(tipo,modelo,cor) DO UPDATE SET foto=excluded.foto, atualizado_em=datetime('now')").bind(tipo, modelo, cor, foto).run();
  return c.json({ ok: true });
});
// DIAGNÓSTICO (aberto, só leitura): por que a Edição Limitada não aparece? Mostra os
// produtos candidatos (sigla ED na ref OU grupo com "limit"/"edic"), com grupo, se tem
// ED, estoque_geral do cadastro e o estoque REAL (soma do erp_estoque por ref).
integracao.get("/diag-el", async (c) => {
  const g = await soMasterCatalogo(c); if ("erro" in g) return g.erro;
  const { results: prods } = await c.env.DB.prepare("SELECT ref, nome, grupo, estoque_geral FROM erp_produtos").all<{ ref: string | null; nome: string | null; grupo: string | null; estoque_geral: number | null }>().catch(() => ({ results: [] as { ref: string | null; nome: string | null; grupo: string | null; estoque_geral: number | null }[] }));
  const { results: est } = await c.env.DB.prepare("SELECT ref, SUM(saldo) AS s FROM erp_estoque GROUP BY ref").all<{ ref: string | null; s: number | null }>().catch(() => ({ results: [] as { ref: string | null; s: number | null }[] }));
  const estByRef = new Map<string, number>();
  for (const e of est || []) estByRef.set(String(e.ref || "").trim(), Number(e.s) || 0);
  const grupos = new Map<string, number>();
  const amostra: { ref: string; nome: string; grupo: string; isED: boolean; estoque_geral: number; estoque_real: number }[] = [];
  for (const p of prods || []) {
    const ref = String(p.ref || "").trim(); const grupo = String(p.grupo || "");
    const gl = grupo.toLowerCase();
    const isED = /^ED\d/i.test(ref);
    if (!(isED || gl.includes("limit") || gl.includes("edic"))) continue;
    grupos.set(grupo, (grupos.get(grupo) || 0) + 1);
    if (amostra.length < 80) amostra.push({ ref, nome: String(p.nome || ""), grupo, isED, estoque_geral: Number(p.estoque_geral) || 0, estoque_real: estByRef.get(ref) || 0 });
  }
  return c.json({ candidatos: amostra.length, grupos: [...grupos.entries()].map(([g, n]) => ({ grupo: g, n })), amostra });
});

// ── LOJA B2B (catálogo NOVO, feito do zero) ──────────────────────────────────
// Página própria (site/loja.html), 100% dos dados do Syntech: produtos, preços
// por tamanho, estoque, cores, seções. As fotos vêm casadas do Cloudinary (o
// Syntech guarda foto no servidor interno, que o cliente não acessa pela net).
// Aberta por enquanto (prévia). Login/carrinho/pedido vêm nas próximas fases.
// Monta o HTML da loja com os dados injetados. repPortal=true marca a página como
// "portal do representante" (usado no subdomínio vendas.* pra abrir o login do rep
// direto na raiz, sem ?rep=1 na URL). Lança erro se não conseguir montar os dados.
// Tira preço e estoque (nunca vão no HTML/JSON público: vêm de /api/loja/precos e /disponibilidade, só com sessão).
export function limparPrecosEstoque(produtos: unknown[]): void {
  for (const p0 of produtos) {
    const p = p0 as { grupos?: ({ linhas?: Record<string, unknown>[] } & Record<string, unknown>)[] } & Record<string, unknown>;
    if (!p || typeof p !== "object") continue;
    delete p.estoque_geral; delete p.estoque; delete p._desc_pct;
    for (const g of (p.grupos || [])) {
      if (g && typeof g === "object") delete g.estoque;
      for (const l of (g.linhas || [])) { if (l && typeof l === "object") { delete l.sul; delete l.norte; delete l.sul0; delete l.norte0; } }
    }
  }
}
// Produtos que o catálogo EXTERNO esconde (exclusivo / private label / uso interno; aguardando NÃO) — para o representante autorizado
// (representantes.ve_exclusivos=1) ver no portal. Só a diferença entre o catálogo completo e o público, sem preço nem estoque.
export async function dadosExclusivosLoja(envBanco: Env, visao: Visao | Pessoa = "equipe", alvo: "cliente" | "representante" | "interno" = "cliente"): Promise<{ produtos: unknown[]; banco_cores: unknown; banco_tamanhos: unknown; kit_pecas: unknown; categorias_de: Record<string, string[]>; categorias_so: Record<string, string> }> {
  const env = comLeituraUnica(envBanco); // o catálogo é montado duas vezes: as leituras repetidas vão ao banco uma vez só
  const lista = (d: Record<string, unknown>) => {
    const el = d.edicao_limitada as { produtos?: unknown[] } | undefined;
    return [...(Array.isArray(d.produtos) ? (d.produtos as unknown[]) : []), ...(el && Array.isArray(el.produtos) ? el.produtos : [])] as { id?: string }[];
  };
  // entra o produto que o público não vê E o que o público vê com menos códigos (liberação de um código)
  const codigos = (p: unknown) => ((p as { grupos?: { linhas?: { cod?: string; so_estoque?: number }[] }[] }).grupos || []).flatMap((g) => (g.linhas || []).map((l) => String(l.cod) + (l.so_estoque ? "*" : ""))).sort().join("|");
  const publico = new Map(lista(await gerarDocSite(env, false)).map((p) => [String(p.id), codigos(p)]));
  const cheio = await gerarDocSite(env, visao);
  const extras = lista(cheio).filter((p) => publico.get(String(p.id)) !== codigos(p));
  // A categoria escolhida na Gestão também vale para estes produtos, que chegam depois da página pronta
  // (sem isso eles caíam na categoria do Syntech, ex.: "Linha Polisoft").
  const categorias_de: Record<string, string[]> = {}, categorias_so: Record<string, string> = {};
  try {
    const vit = await vitrineDaLoja(env, cheio as Record<string, unknown>, modeloDoRef, alvo);
    for (const p of extras) {
      const id = String(p.id);
      if (vit.de[id]) categorias_de[id] = vit.de[id];
      if (vit.so[id]) categorias_so[id] = vit.so[id];
    }
  } catch { /* sem vitrine a loja usa o padrão */ }
  limparPrecosEstoque(extras);
  return { produtos: extras, banco_cores: cheio.banco_cores, banco_tamanhos: cheio.banco_tamanhos, kit_pecas: cheio.kit_pecas, categorias_de, categorias_so };
}

export async function construirLojaHtml(envBanco: Env, repPortal = false, interno = false, viaInterna?: string): Promise<string> {
  const env = comLeituraUnica(envBanco);
  let dados: { produtos: unknown[]; kit_erros?: unknown; kit_pecas?: unknown; banco_cores: unknown; banco_tamanhos: unknown; estoque: unknown; banners?: unknown[]; banner_intervalo?: number; whatsapp?: string; vitrine?: unknown };
  {
    // Área do representante (vendas.): a lista nasce com o público "Representante" (escondidos só dele). Sem a regra nova ligada isso não muda nada.
    // Catálogo Interno da equipe SEM acesso integral: com a regra nova ligada a lista também respeita o que foi escondido do Interno.
    // Desligada, a lista é a de sempre (equipe completa).
    const comum = interno && viaInterna === "equipe_comum" && (await regraNovaLigada(env));
    const doc = await gerarDocSite(env, comum ? { visao: "equipe_comum", alvo: "interno" } : repPortal && !interno ? { visao: "publico", alvo: "representante" } : interno);
    const normais = Array.isArray(doc.produtos) ? (doc.produtos as unknown[]) : [];
    const elDoc = doc.edicao_limitada as { produtos?: unknown[] } | undefined;
    const limitada = elDoc && Array.isArray(elDoc.produtos) ? elDoc.produtos : [];
    // Banners cadastrados pela dona (config loja_banners). Só os ATIVOS, por ordem.
    let banners: unknown[] = [];
    try {
      const raw = await env.DB.prepare("SELECT valor FROM config WHERE chave='loja_banners'").first<{ valor: string | null }>();
      const arr = raw?.valor ? JSON.parse(raw.valor) : [];
      // "agora" em horário de Brasília no formato YYYY-MM-DDTHH:mm (compara com as datas do agendamento).
      const agora = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date()).replace(" ", "T");
      if (Array.isArray(arr)) banners = arr.filter((b) => {
        if (!b || (b as { ativo?: unknown }).ativo === false) return false;        // inativo nunca aparece
        const ini = String((b as { inicio?: unknown }).inicio || "").trim();
        const fim = String((b as { fim?: unknown }).fim || "").trim();
        if (ini && agora < ini) return false;   // ainda não começou
        if (fim && agora > fim) return false;    // já terminou
        return true;
      }).sort((a, b) => (Number((a as { ordem?: number }).ordem) || 0) - (Number((b as { ordem?: number }).ordem) || 0));
    } catch { banners = []; }
    let banner_intervalo = 5;
    try { const ir = await env.DB.prepare("SELECT valor FROM config WHERE chave='loja_banner_intervalo'").first<{ valor: string | null }>(); banner_intervalo = Math.max(2, Math.min(30, Number(ir?.valor) || 5)); } catch { banner_intervalo = 5; }
    // Número do WhatsApp da Big (pro botão flutuante da loja). Usa loja_whatsapp se
    // existir, senão o numero_whatsapp do atendimento. Só dígitos.
    let whatsapp = "";
    try {
      const w = await env.DB.prepare("SELECT valor FROM config WHERE chave IN ('loja_whatsapp','numero_whatsapp') ORDER BY CASE chave WHEN 'loja_whatsapp' THEN 0 ELSE 1 END LIMIT 1").first<{ valor: string | null }>();
      whatsapp = String(w?.valor || "").replace(/\D+/g, "");
    } catch { whatsapp = ""; }
    dados = { produtos: [...normais, ...limitada], kit_erros: (doc._resumo as { erros_kits?: string[] } | undefined)?.erros_kits, kit_pecas: doc.kit_pecas, banco_cores: doc.banco_cores, banco_tamanhos: doc.banco_tamanhos, estoque: doc.estoque, banners, banner_intervalo, whatsapp };
    try { dados.vitrine = await vitrineDaLoja(env, doc as Record<string, unknown>, modeloDoRef, interno ? "interno" : repPortal ? "representante" : "cliente"); } catch { /* sem vitrine a loja usa o padrão */ }
    // 🔒 SEGURANÇA: preço e estoque NÃO vão no HTML público (qualquer visitante via as duas
    // regiões e o saldo no código-fonte). A estrutura (produtos/cores/tamanhos/seções/flags
    // _kit/_edicao_limitada) continua. O preço vem de /api/loja/precos e o estoque de
    // /api/loja/disponibilidade — ambos SÓ com sessão e só o que é do cliente.
    for (const p0 of dados.produtos) {
      const p = p0 as { grupos?: ({ linhas?: Record<string, unknown>[] } & Record<string, unknown>)[] } & Record<string, unknown>;
      if (!p || typeof p !== "object") continue;
      delete p.estoque_geral;
      delete p.estoque;      // nenhum saldo em nível de produto (defensivo)
      delete p._desc_pct;    // % de desconto (riscado) vem só do /api/loja/precos, com sessão
      for (const g of (p.grupos || [])) {
        if (g && typeof g === "object") delete g.estoque;   // saldo do grupo NÃO vai no HTML público
        for (const l of (g.linhas || [])) {
          if (l && typeof l === "object") { delete l.sul; delete l.norte; delete l.sul0; delete l.norte0; }
        }
      }
    }
    dados.estoque = { atualizadoMs: 0, itens: {} };
  }
  const json = JSON.stringify(dados).split("<").join("\\u003c").split("\u2028").join("\\u2028").split("\u2029").join("\\u2029");
  let inject = `<script>window.__LOJA_BUILD__="${LOJA_BUILD}";window.__DADOS__=${json};</script>`;
  if (repPortal) inject = `<script>window.__REP_PORTAL__=true;${interno ? "window.__INTERNO__=true;" : ""}</script>` + inject;
  return SITE_LOJA_HTML.includes("</head>") ? SITE_LOJA_HTML.replace("</head>", inject + "</head>") : inject + SITE_LOJA_HTML;
}

integracao.get("/loja", async (c) => {
  try {
    marcaIni(); const html = await construirLojaHtml(c.env); marca("total"); if (c.req.query("tempos") === "1") return c.json({ tempos: marcasTexto() });
    return new Response(html, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
  } catch (e) {
    return new Response("Não consegui montar a loja:\n\n" + (e as Error).message, { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
});

// ════════════════════════════════════════════════════════════════════════════
// FASE 4 — Pedido da loja B2B → Syntech (via ponte + procedures APP_*)
// ════════════════════════════════════════════════════════════════════════════
const tokenOk = (c: { env: Env; req: { header: (k: string) => string | undefined; query: (k: string) => string | undefined } }) => {
  const recebido = (c.req.header("X-Integracao-Token") || c.req.query("token") || "").trim();
  return tokenPonteOk(c.env, recebido);
};
const lerCfg = async (env: Env, k: string) => ((await env.DB.prepare("SELECT valor FROM config WHERE chave=?").bind(k).first<{ valor: string | null }>().catch(() => null))?.valor || "").trim();
// Modo de envio da loja → ERP: 'off' (nada), 'teste' (só os liberados), 'on' (todos).
const modoEnvioLoja = async (env: Env) => { const m = await lerCfg(env, "loja_erp_envio"); return m === "on" || m === "off" ? m : "teste"; };

// Monta os itens que vão pro Syntech. O KIT NÃO é mais aberto em peças: lá o kit é
// produto SIMPLES (só nome + preço) e a composição/produção fica no NOSSO sistema —
// então manda o CÓDIGO do kit (uma linha só). A lógica de abrir continua abaixo, mas
// DESLIGADA (ABRIR_KIT=false), caso um dia precise voltar. Usado no envio E na tela
// "Ver itens", pra os dois mostrarem/enviarem a mesma coisa.
type ItemLoja = { ref: string; produto: string | null; cor_grade: string | null; cod_cor: number | null; tamanho?: string | null; erp_tamanho: string | null; qtd: number; valor_unit: number | null };
async function desmembrarKits(env: Env, itensRaw: ItemLoja[]): Promise<ItemLoja[]> {
  const out: ItemLoja[] = [];
  // Kit é ABERTO nas PEÇAS pro Syntech (itens separados), com o preço de cada peça —
  // manda a peça COMO ESTÁ na receita. A ALMOFADA tem cadastro próprio no Syntech (com o
  // enchimento já no preço, por tamanho). O ESTOQUE é controlado pela CAPA à parte
  // (loja-estoque), regra dos produtos. false = manda o kit fechado (uma linha só).
  const ABRIR_KIT: boolean = true;
  for (const it of itensRaw) {
    const { results: rec } = await env.DB.prepare(
      "SELECT componente_ref, quantidade, tamanho FROM erp_kit_receita WHERE kit_ref = ?"
    ).bind(it.ref).all<{ componente_ref: string; quantidade: number; tamanho: string | null }>().catch(() => ({ results: [] as { componente_ref: string; quantidade: number; tamanho: string | null }[] }));
    if (ABRIR_KIT && rec && rec.length) {
      const refs = [...new Set(rec.map((r) => r.componente_ref))];
      const ph = refs.map(() => "?").join(",");
      const { results: comps } = await env.DB.prepare(
        `SELECT ref, nome, preco_atacado, preco_varejo, tamanhos FROM erp_produtos WHERE ref IN (${ph})`
      ).bind(...refs).all<{ ref: string; nome: string | null; preco_atacado: number | null; preco_varejo: number | null; tamanhos: string | null }>().catch(() => ({ results: [] as { ref: string; nome: string | null; preco_atacado: number | null; preco_varejo: number | null; tamanhos: string | null }[] }));
      const cmap = new Map(comps.map((cp) => [cp.ref, cp]));
      const nrm = (s: unknown) => String(s ?? "").trim().toLowerCase();
      // Preço REAL da peça. A Big Tricot usa "Preços Diferenciados": o preço fica POR
      // TAMANHO (ex.: capa 4K = R$58, peseira 1K = R$146), não no cabeçalho do produto
      // (que costuma vir 0). Então procura o preço no tamanho da receita (4K/1K); só
      // se não achar é que cai no preço de cabeçalho.
      const precoLinha = (ref: string, tam: string | null): number => {
        const cp = cmap.get(ref);
        if (!cp) return 0;
        try {
          const arr = cp.tamanhos ? JSON.parse(cp.tamanhos) : [];
          if (Array.isArray(arr) && arr.length) {
            const alvo = nrm(tam);
            const achou = alvo && arr.find((x: { tamanho?: string; medida?: string }) => nrm(x.tamanho) === alvo || nrm(x.medida) === alvo);
            // tamanho inexistente na peça: não cai no 1º tamanho (preço errado); só usa o 1º se não há tamanho pedido ou há um só
            const t = achou || ((!alvo || arr.length === 1) ? arr[0] : null);
            const pt = Number(t?.atacado || t?.varejo || 0);
            if (pt > 0) return pt;
          }
        } catch { /* usa cabeçalho */ }
        return Number(cp.preco_atacado || cp.preco_varejo || 0);
      };
      // REGRA (confirmada pelo André): o preço do kit é a SOMA EXATA dos preços REAIS das peças
      // (atacado por tamanho), lidos do Syntech. NUNCA aplicar fator nem espremer o preço.
      // Se uma peça não tiver preço no Syntech, PARA e avisa — nunca chuta.
      for (const r of rec) {
        const cp = cmap.get(r.componente_ref);
        const tcod = (String(r.tamanho || "").trim() || "UN").slice(0, 10);
        const precoPeca = precoLinha(r.componente_ref, r.tamanho);   // preço REAL do Syntech (atacado/tamanho)
        if (!(precoPeca > 0)) {
          throw new Error(`PRECO_NAO_ENCONTRADO: peça ${r.componente_ref} (tamanho ${tcod}) do kit ${it.ref} não tem preço no Syntech. PAREI — não vou chutar.`);
        }
        out.push({
          ref: r.componente_ref, produto: cp?.nome || r.componente_ref, cor_grade: it.cor_grade, cod_cor: it.cod_cor,
          tamanho: tcod, erp_tamanho: tcod, qtd: (Number(r.quantidade) || 1) * (Number(it.qtd) || 0),
          valor_unit: Math.round(precoPeca * 100) / 100,   // preço CHEIO da peça, sem fator
        });
      }
    } else {
      let t = String(it.erp_tamanho || "").trim();
      if (t.length > 6) {
        try {
          const row = await env.DB.prepare("SELECT tamanhos FROM erp_produtos WHERE ref=?").bind(it.ref).first<{ tamanhos: string | null }>();
          const arr = row?.tamanhos ? JSON.parse(row.tamanhos) : [];
          const t0 = Array.isArray(arr) && arr[0] ? arr[0] : null;
          if (t0) t = String(t0.tamanho || t0.medida || t).trim();
        } catch { /* mantém */ }
        t = t.slice(0, 10);
      }
      out.push({ ...it, erp_tamanho: t });
    }
  }
  // CONSOLIDA peças iguais (mesma ref + tamanho + cor) numa linha só. O Syntech recusa
  // a MESMA cor repetida na mesma linha do pedido (trigger BI_CORES_PEDIDO → "JA_EXISTE"),
  // o que acontece quando o pedido tem a mesma peça/cor vinda de kits diferentes (ex.:
  // capa da mesma cor no kit Queen e no King). Soma a quantidade e faz a média ponderada
  // do preço (mantém o total do pedido).
  const mapc = new Map<string, ItemLoja & { _tot: number }>();
  for (const it of out) {
    const key = `${it.ref}|${(it.erp_tamanho || "").trim()}|${it.cod_cor ?? ""}`;
    const q = Number(it.qtd) || 0;
    const v = Number(it.valor_unit) || 0;
    const ex = mapc.get(key);
    if (ex) { ex.qtd += q; ex._tot += q * v; }
    else mapc.set(key, { ...it, qtd: q, _tot: q * v });
  }
  const consol: ItemLoja[] = [];
  for (const g of mapc.values()) {
    const tot = g._tot, qt = g.qtd;
    const item: ItemLoja = { ref: g.ref, produto: g.produto, cor_grade: g.cor_grade, cod_cor: g.cod_cor, tamanho: g.tamanho, erp_tamanho: g.erp_tamanho, qtd: qt, valor_unit: qt > 0 ? Math.round((tot / qt) * 100) / 100 : g.valor_unit };
    consol.push(item);
  }
  return consol;
}
// A PONTE busca aqui os pedidos de loja prontos pra gravar no Syntech (auth token).
integracao.get("/pedidos-para-erp", async (c) => {
  if (!tokenOk(c)) return c.json({ error: "nao_autorizado" }, 401);
  const modo = await modoEnvioLoja(c.env);
  if (modo === "off") return c.json({ modo, pedidos: [] });
  // Pedido de REPRESENTANTE (tem vendedor) SEMPRE espera a aprovação da Big — mesmo no modo "on".
  // Pedido de cliente direto segue o modo (on = envia automático; teste = só liberados).
  // Pedido do catálogo VENDA só vai ao Syntech depois de liberado (conferência completa na Expedição ou um administrador).
  // Exceção que continua igual: a baixa de estoque (reposicao=1, sem representante) no modo automático.
  const filtroLiberado = modo === "on"
    ? " AND (COALESCE(p.erp_liberado,0) = 1 OR (COALESCE(p.reposicao,0) = 1 AND COALESCE(p.vendedor,'') = ''))"
    : " AND COALESCE(p.erp_liberado,0) = 1";
  await marcarPedidosDeBaixa(c.env); // pedido do cliente de baixa segue marcado como "não é venda" (vai sem título)
  // REPOSIÇÃO: só entra na fila do Syntech quando o INTERRUPTOR estiver LIGADO (reposicao_syntech_ativo,
  // off por padrão). Os pedidos de reposição (canal='reposicao', cliente = Big Tricot) não passam pelo
  // filtroLiberado (não têm representante); a ponte grava com prazo 9 + forma 5.
  const canalRepo = (await flagLigado(c.env, FLAG_REPOSICAO_SYNTECH)) ? " OR p.canal='reposicao'" : "";
  // cod_guia = código do representante no Syntech (GUIAS.CODIGO), achado pelo NOME do
  // vendedor do pedido. A ponte grava isso no campo GUIA do pedido → comissão no ERP.
  // Pedido sem vendedor (cliente direto) fica sem GUIA (null), como antes.
  const { results: peds } = await c.env.DB.prepare(
    `SELECT p.id, p.cliente_nome, p.cliente_cnpj, p.valor_total, p.data_pedido, cl.codigo_erp AS cod_cli,
            COALESCE(p.reposicao,0) AS reposicao,
            p.data_entrega, p.observacao, p.loja_forma_desc AS forma_desc,
            NULLIF(TRIM(p.loja_cod_prazo),'') AS cod_prazo, COALESCE(p.loja_desc_pct,0) AS desc_pct,
            CASE WHEN EXISTS (SELECT 1 FROM representantes ri WHERE COALESCE(ri.interno,0)=1 AND LOWER(TRIM(ri.nome)) = LOWER(TRIM(COALESCE(p.vendedor,''))))
                 THEN NULLIF(TRIM(COALESCE(cl.rep_codigo,'')),'')
                 ELSE (SELECT r.codigo_erp FROM representantes r
              WHERE COALESCE(p.vendedor,'') <> '' AND COALESCE(r.codigo_erp,'') <> ''
                AND LOWER(TRIM(r.nome)) = LOWER(TRIM(p.vendedor)) LIMIT 1) END AS cod_guia
       FROM pedidos p LEFT JOIN clientes cl ON cl.id = p.cliente_id
      WHERE COALESCE(p.erp_sync_status,'pendente')='pendente'
        AND COALESCE(p.idem,'') NOT LIKE 'sim:%'
        AND ( ((p.canal='loja_b2b' OR (p.canal='baixa' AND COALESCE(p.cliente_cnpj,'')<>''))${filtroLiberado})${canalRepo} )
      ORDER BY p.created_at LIMIT 20`
  ).all<{ id: string; cliente_nome: string | null; cliente_cnpj: string | null; valor_total: number | null; data_pedido: string | null; cod_cli: string | null; cod_guia: string | null; reposicao: number; data_entrega: string | null; observacao: string | null; forma_desc: string | null; cod_prazo: string | null }>();
  // Condição só ESCRITA (informada à mão): vira código apenas se o texto for exatamente o de uma condição do Syntech.
  const { results: prazos } = await c.env.DB.prepare("SELECT codigo, descricao FROM erp_prazos").all<{ codigo: string; descricao: string | null }>();
  const nomeDe = (v: unknown) => String(v ?? "").trim().toLocaleUpperCase("pt-BR");
  for (const p of peds) {
    if (p.cod_prazo || !p.forma_desc) continue;
    const iguais = prazos.filter((z) => nomeDe(z.descricao) === nomeDe(p.forma_desc));
    if (iguais.length === 1) p.cod_prazo = iguais[0].codigo;
  }
  const pedidos = [];
  const erros: { id: string; cliente: string | null; erro: string }[] = [];
  for (const p of peds) {
    const { results: itensRaw } = await c.env.DB.prepare(
      "SELECT ref, erp_tamanho, cod_cor, qtd, valor_unit, produto, cor_grade FROM pedido_itens WHERE pedido_id = ? ORDER BY rowid"
    ).bind(p.id).all<ItemLoja>();
    try {
      let itens = await desmembrarKits(c.env, itensRaw);   // kit vira as peças aqui (preço REAL do Syntech)
      // Desconto (0 a 5%) escolhido pelo representante: o Syntech recebe o preço de cada peça JÁ com o desconto (ele soma os juros do prazo depois).
      const dp = Math.min(5, Math.max(0, Number((p as { desc_pct?: number }).desc_pct) || 0));
      if (dp > 0) itens = itens.map((it) => ({ ...it, valor_unit: Math.round((Number(it.valor_unit) || 0) * (1 - dp / 100) * 100) / 100 }));
      const deBaixa = await ehDocDeBaixa(c.env, p.cliente_cnpj); // sem representante = sem comissão
      pedidos.push({ id: p.id, cliente_nome: p.cliente_nome, cnpj: p.cliente_cnpj, cod_cli: p.cod_cli, cod_guia: deBaixa ? null : p.cod_guia, valor_total: p.valor_total, data: p.data_pedido, reposicao: Number(p.reposicao) === 1 ? 1 : 0,
        cod_prazo: p.cod_prazo, forma_desc: p.forma_desc, data_entrega: p.data_entrega, observacao: p.observacao, itens });
    } catch (e) {
      // Preço de peça não encontrado no Syntech: NÃO manda o pedido (nunca chuta). Fica pendente e avisa.
      erros.push({ id: p.id, cliente: p.cliente_nome, erro: (e as Error).message });
    }
  }
  return c.json({ modo, pedidos, erros });
});

// A PONTE confirma que gravou no ERP (auth token): guarda o NUMERO do Syntech e,
// se descobriu o COD_CLI pelo CNPJ, guarda no cliente (cache pros próximos).
integracao.post("/pedido-erp-gravado", async (c) => {
  if (!tokenOk(c)) return c.json({ error: "nao_autorizado" }, 401);
  const b = await c.req.json().catch(() => ({})) as { id?: string; numero_erp?: number | string; cod_cli?: number | string };
  const id = String(b.id || "").trim();
  const numero = Math.trunc(Number(b.numero_erp) || 0);
  if (!id || !numero) return c.json({ error: "faltam_dados" }, 400);
  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare("UPDATE pedidos SET erp_sync_status='enviado', erp_numero=?, erp_sync_em=datetime('now'), erp_sync_erro=NULL WHERE id=? AND canal IN ('loja_b2b','baixa','reposicao')").bind(numero, id),
  ];
  const cod = String(b.cod_cli || "").trim();
  if (cod) stmts.push(c.env.DB.prepare("UPDATE clientes SET codigo_erp=? WHERE id=(SELECT cliente_id FROM pedidos WHERE id=?) AND COALESCE(codigo_erp,'')=''").bind(cod, id));
  await c.env.DB.batch(stmts);
  // POP-UP "ir conferir no Syntech": no MOMENTO em que a ponte grava o pedido da LOJA no Syntech,
  // cria UMA notificação para a equipe ir aprovar lá. Gated por "pcp_popup_ativo" (off por padrão).
  // INSERT OR IGNORE por numero_erp (UNIQUE) → quando o pedido aprovado RETORNA (passo 4 em /pedido),
  // a segunda inserção é no-op: não duplica o pop-up. Best-effort: nunca afeta a confirmação da ponte.
  try {
    if (await flagLigado(c.env, FLAG_PCP_POPUP)) {
      const p = await c.env.DB.prepare(
        "SELECT COALESCE(cliente_nome,'') AS cliente_nome, COALESCE(vendedor,'') AS vendedor, (SELECT COALESCE(SUM(qtd),0) FROM pedido_itens WHERE pedido_id=pedidos.id) AS pecas FROM pedidos WHERE id=? AND canal='loja_b2b' LIMIT 1"
      ).bind(id).first<{ cliente_nome: string; vendedor: string; pecas: number }>().catch(() => null);
      if (p) {
        await c.env.DB.prepare("INSERT OR IGNORE INTO pcp_notificacoes (id, numero_erp, cliente_nome, vendedor, pecas) VALUES (?,?,?,?,?)")
          .bind(uid(), numero, p.cliente_nome || null, p.vendedor || null, Number(p.pecas) || 0).run().catch(() => {});
      }
    }
  } catch { /* pop-up e best-effort; nunca quebra a confirmacao da ponte */ }
  // ETAPA 5 — recebido no Syntech (Evento 1): confirma por WhatsApp UMA vez, ao destinatário certo.
  // Best-effort (waitUntil): falha de WhatsApp NUNCA afeta a confirmação da ponte nem o pedido.
  try { c.executionCtx.waitUntil(avisarRecebidoSyntech(c.env, id, numero, (e, tel, texto) => enviarWhatsapp(e, tel, { tipo: "texto", texto })).then(() => {}).catch(() => {})); } catch { /* ok */ }
  // ETAPA 6 — pop-up individual no CRM para o vendedor interno dono da carteira (best-effort).
  try { c.executionCtx.waitUntil(notificarVendedorInterno(c.env, id, numero).then(() => {}).catch(() => {})); } catch { /* ok */ }
  return c.json({ ok: true });
});

// A PONTE avisa que deu erro ao gravar (auth token): marca o pedido como 'erro'.
integracao.post("/pedido-erp-erro", async (c) => {
  if (!tokenOk(c)) return c.json({ error: "nao_autorizado" }, 401);
  const b = await c.req.json().catch(() => ({})) as { id?: string; erro?: string };
  const id = String(b.id || "").trim();
  if (!id) return c.json({ error: "faltam_dados" }, 400);
  await c.env.DB.prepare("UPDATE pedidos SET erp_sync_status='erro', erp_sync_erro=?, erp_sync_em=datetime('now') WHERE id=? AND canal IN ('loja_b2b','baixa','reposicao')")
    .bind(String(b.erro || "erro desconhecido").slice(0, 500), id).run();
  return c.json({ ok: true });
});

// ── CONFERÊNCIA do pedido gravado: a ponte LÊ o pedido no Syntech e compara com o do catálogo. Nunca reenvia nem altera o pedido. ──
integracao.get("/pedidos-conferir", async (c) => {
  if (!tokenOk(c)) return c.json({ error: "nao_autorizado" }, 401);
  const { results } = await c.env.DB.prepare(
    `SELECT p.id, p.erp_numero AS numero_erp, p.loja_cod_prazo AS cod_prazo, p.loja_forma_desc AS forma_desc, p.data_entrega, p.observacao,
            p.valor_total, cl.codigo_erp AS cod_cli
       FROM pedidos p LEFT JOIN clientes cl ON cl.id = p.cliente_id
      WHERE p.canal='loja_b2b' AND p.erp_numero IS NOT NULL AND COALESCE(p.erp_sync_status,'') IN ('enviado','faturado')
        AND NOT EXISTS (SELECT 1 FROM pedido_erp_conferencia k WHERE k.pedido_id = p.id AND k.numero_erp = p.erp_numero)
      ORDER BY p.erp_sync_em DESC LIMIT 10`
  ).all<{ id: string; valor_total: number | null }>();
  const pedidos = [];
  for (const p of results) {
    let pecas: number | null = null, valor: number | null = p.valor_total;
    try {
      const { results: raw } = await c.env.DB.prepare("SELECT ref, erp_tamanho, cod_cor, qtd, valor_unit, produto, cor_grade FROM pedido_itens WHERE pedido_id = ? ORDER BY rowid").bind(p.id).all<ItemLoja>();
      const itens = await desmembrarKits(c.env, raw);
      pecas = itens.reduce((s, i) => s + (Number(i.qtd) || 0), 0);
      valor = Math.round(itens.reduce((s, i) => s + (Number(i.qtd) || 0) * (Number(i.valor_unit) || 0), 0) * 100) / 100;
    } catch { /* sem preço de alguma peça: confere o restante */ }
    pedidos.push({ ...p, pecas, valor });
  }
  return c.json({ pedidos });
});
integracao.post("/pedido-erp-conferido", async (c) => {
  if (!tokenOk(c)) return c.json({ error: "nao_autorizado" }, 401);
  const b = await c.req.json().catch(() => ({})) as { id?: string; numero_erp?: number; no_erp?: unknown; divergencias?: { campo?: string; catalogo?: string; syntech?: string }[] };
  const id = String(b.id || "").trim(), numero = Math.trunc(Number(b.numero_erp) || 0);
  if (!id || !numero) return c.json({ error: "faltam_dados" }, 400);
  const dif = Array.isArray(b.divergencias) ? b.divergencias : [];
  await c.env.DB.prepare(
    "INSERT INTO pedido_erp_conferencia (pedido_id, numero_erp, conferido_em, no_erp, divergencias) VALUES (?,?,datetime('now'),?,?) " +
    "ON CONFLICT(pedido_id) DO UPDATE SET numero_erp=excluded.numero_erp, conferido_em=excluded.conferido_em, no_erp=excluded.no_erp, divergencias=excluded.divergencias"
  ).bind(id, numero, JSON.stringify(b.no_erp ?? null).slice(0, 4000), dif.length ? JSON.stringify(dif).slice(0, 4000) : null).run();
  if (dif.length) await registrar(c.env, id, "conferencia_erp", "Conferir no Syntech: " + dif.map((d) => `${d.campo} (catálogo: ${d.catalogo} / Syntech: ${d.syntech})`).join("; ").slice(0, 400), null);
  return c.json({ ok: true, divergencias: dif.length });
});

// ── STATUS dos pedidos da loja no Syntech (fecha o ciclo da reserva) ────────────
// A ponte lê o PEDIDO.STATUS de cada pedido da loja que está 'enviado' e devolve aqui.
// Lifecycle Syntech: Registrado → Aprovado(10) → Separado → Faturado → Cancelado(CANC='S').
// Quando o pedido é FATURADO, o Syntech já baixou o estoque (o espelho reflete); quando é
// CANCELADO, o estoque nunca baixou. Nos dois casos a reserva local deve ser solta.
// O número do "faturado" fica na config 'erp_status_faturado' (descoberto no painel). Enquanto
// não estiver preenchido, só o CANCELADO solta sozinho (CANC='S' é certo); o faturado fica só
// registrando o número pra gente ver qual é.
async function statusFaturadoCfg(env: Env): Promise<number | null> {
  try {
    const row = await env.DB.prepare("SELECT valor FROM config WHERE chave='erp_status_faturado' LIMIT 1").first<{ valor: string | null }>();
    const n = Math.trunc(Number(String(row?.valor ?? "").trim()));
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch { return null; }
}

// A PONTE pede a lista de pedidos da loja 'enviados' (pra ler o STATUS atual deles no Syntech).
integracao.get("/loja-pedidos-abertos", async (c) => {
  if (!tokenOk(c)) return c.json({ error: "nao_autorizado" }, 401);
  const { results } = await c.env.DB.prepare(
    `SELECT id, erp_numero FROM pedidos
      WHERE canal='loja_b2b' AND COALESCE(erp_sync_status,'')='enviado' AND erp_numero IS NOT NULL
      ORDER BY EXISTS(SELECT 1 FROM erp_reserva rv WHERE rv.pedido_id=pedidos.id) DESC, COALESCE(erp_status_em,'') ASC, erp_sync_em DESC LIMIT 200`
  ).all<{ id: string; erp_numero: number }>().catch(() => ({ results: [] as { id: string; erp_numero: number }[] }));
  return c.json({ pedidos: (results || []).map((r) => ({ id: r.id, numero_erp: r.erp_numero })) });
});

// A PONTE devolve o STATUS/CANC lido de cada pedido. Registra sempre (pro painel) e, quando o
// pedido chega em FATURADO (>= número configurado) ou CANCELADO (CANC='S'), solta a reserva dele.
integracao.post("/loja-pedidos-status", async (c) => {
  if (!tokenOk(c)) return c.json({ error: "nao_autorizado" }, 401);
  const b = await c.req.json().catch(() => ({})) as { itens?: { id?: string; numero_erp?: number | string; status?: number | string | null; canc?: string | null }[] };
  const itens = Array.isArray(b.itens) ? b.itens : [];
  if (!itens.length) return c.json({ ok: true, atualizados: 0, reservas_soltas: 0, aprovados: 0 });
  // Códigos OFICIAIS do Syntech (confirmados pelo Sergio — ver CLAUDE.md 3.5):
  //   1=Registrado · 5=Cancelado · 10=Aprovado · 20=Separado · 30=Faturado.
  // statusFaturadoCfg continua como override opcional; o padrão é o oficial (30).
  const ST_CANCELADO = 5;
  const ST_APROVADO = 10;
  const ST_FATURADO = (await statusFaturadoCfg(c.env)) ?? 30;
  const stmts: D1PreparedStatement[] = [];
  let soltas = 0, aprovados = 0;
  // Pedidos APROVADOS (10/20/30) entram em "Pedidos Syntech" já na aprovação — como a ponte lê o
  // status POR NÚMERO (rodadaStatusPedidos), isto pega até pedido que já estava aprovado/separado
  // antes (não depende da marca de data DATA_ALT_REG da porta de entrada).
  const conferir: string[] = [];
  for (const it of itens) {
    const id = String(it.id || "").trim();
    if (!id) continue;
    const num = it.numero_erp != null ? String(it.numero_erp).trim() : "";
    const status = it.status != null && String(it.status).trim() !== "" ? Math.trunc(Number(it.status)) : null;
    const canc = it.canc != null ? String(it.canc).trim().toUpperCase() : null;
    // Registra o status real lido (pra tela mostrar o status + a hora).
    stmts.push(c.env.DB.prepare("UPDATE pedidos SET erp_status=?, erp_status_em=datetime('now'), erp_canc=? WHERE id=? AND canal='loja_b2b'").bind(status, canc, id));
    const cancelado = canc === "S" || status === ST_CANCELADO;
    const faturado = !cancelado && status != null && status >= ST_FATURADO;
    const aprovado = !cancelado && status != null && status >= ST_APROVADO; // 10/20/30 já significam "aprovado"
    // APROVADO: marca aprovado_erp_em UMA vez → o CLIENTE passa a ver "Aprovado". Mantém a reserva
    // (as peças seguem comprometidas) e o pedido segue 'enviado' pra ponte continuar acompanhando.
    // NÃO depende de data: a ponte lê o status pelo NÚMERO (ver rodadaStatusPedidos / PEDIDO_RASTR).
    if (aprovado) {
      stmts.push(c.env.DB.prepare("UPDATE pedidos SET aprovado_erp_em=COALESCE(aprovado_erp_em, datetime('now')) WHERE id=? AND canal='loja_b2b'").bind(id));
      aprovados++;
      conferir.push(id); // já cai em "Pedidos Syntech" na aprovação (idempotente mais abaixo)
    }
    // TERMINAL: cancelado solta a reserva na hora (nunca baixou). Faturado só marca a reserva e ela
    // sai depois que o estoque for lido de novo (limparReservasRefletidas), para não vender duas vezes.
    if (cancelado || faturado) {
      stmts.push(c.env.DB.prepare(cancelado
        ? "DELETE FROM erp_reserva WHERE pedido_id IN (SELECT id FROM pedidos WHERE id=? AND canal='loja_b2b')"
        : "UPDATE erp_reserva SET liberar_apos=COALESCE(liberar_apos, datetime('now')) WHERE pedido_id IN (SELECT id FROM pedidos WHERE id=? AND canal='loja_b2b')").bind(id));
      stmts.push(c.env.DB.prepare("UPDATE pedidos SET erp_sync_status=? WHERE id=? AND canal='loja_b2b' AND COALESCE(erp_sync_status,'')='enviado'").bind(cancelado ? "cancelado" : "faturado", id));
      soltas++;
    }
    // CANCELADO no Syntech: se a aprovação já tinha criado o registro de conferência, remove ele
    // ENQUANTO ainda não entrou em produção (status aguardando_*). Se já foi produzido/explodido,
    // não mexe (não desfaz produção). Evita pedido fantasma em "Pedidos Syntech".
    if (cancelado && num) {
      const depois = "COALESCE(created_at,'') >= COALESCE((SELECT created_at FROM pedidos WHERE id=?),'9999')"; // número repetido: nunca apaga registro antigo
      stmts.push(c.env.DB.prepare("DELETE FROM pedido_itens WHERE pedido_id IN (SELECT id FROM pedidos WHERE CAST(numero_erp AS TEXT)=CAST(? AS TEXT) AND COALESCE(erp_integracao,0)=1 AND status IN ('aguardando_aprovacao','aguardando_explosao') AND " + depois + ")").bind(num, id));
      stmts.push(c.env.DB.prepare("DELETE FROM pedidos WHERE CAST(numero_erp AS TEXT)=CAST(? AS TEXT) AND COALESCE(erp_integracao,0)=1 AND status IN ('aguardando_aprovacao','aguardando_explosao') AND " + depois).bind(num, id));
    }
  }
  if (stmts.length) await c.env.DB.batch(stmts);
  // VENDA APROVADA/separada/faturada → aparece em "Pedidos Syntech" pra conferência/separação.
  // garantirConferenciaVenda é idempotente (não duplica) — por isso roda em todo aprovado.
  let em_conferencia = 0;
  for (const id of conferir) {
    try { if (await garantirConferenciaVenda(c.env, id)) em_conferencia++; } catch { /* não quebra a resposta pra ponte */ }
  }
  return c.json({ ok: true, atualizados: itens.length, reservas_soltas: soltas, aprovados, em_conferencia });
});

// ── Fase S: CLIENTES da loja pra ponte criar no Syntech ─────────────────────────
// A ponte busca os cadastros APROVADOS que o gestor liberou (loja_criar_erp=1) e que
// ainda não têm código no Syntech. Devolve tudo que o APP_CLIENTES_INSERT_V2 pede.
integracao.get("/clientes-para-erp", async (c) => {
  if (!tokenOk(c)) return c.json({ error: "nao_autorizado" }, 401);
  // Trava de segurança: só cria cliente no Syntech quando o gestor ligou o automático.
  const flag = await c.env.DB.prepare("SELECT valor FROM config WHERE chave='loja_criar_clientes'").first<{ valor: string | null }>();
  if (String(flag?.valor || "") !== "1") return c.json({ clientes: [] });
  const { results } = await c.env.DB.prepare(
    `SELECT id, nome, fantasia, cnpj, inscricao_estadual, endereco, numero, complemento, bairro, cep,
            cidade, uf, email, nascimento, telefone, whatsapp, simples_nacional, loja_cod_prazo
       FROM clientes
      WHERE COALESCE(loja_criar_erp,0)=1 AND COALESCE(loja_status,'')='aprovado' AND COALESCE(codigo_erp,'')=''
      ORDER BY (COALESCE(loja_erp_erro,'')<>''), loja_cadastro_em LIMIT 10` // quem deu erro vai pro fim: não segura os outros
  ).all();
  return c.json({ clientes: results });
});

// A ponte confirma que criou o cliente no Syntech: guarda o CODIGO e fecha o pedido de criação.
integracao.post("/cliente-erp-gravado", async (c) => {
  if (!tokenOk(c)) return c.json({ error: "nao_autorizado" }, 401);
  const b = await c.req.json().catch(() => ({})) as { id?: string; codigo_erp?: number | string };
  const id = String(b.id || "").trim();
  const cod = String(b.codigo_erp || "").trim();
  if (!id || !cod) return c.json({ error: "faltam_dados" }, 400);
  await c.env.DB.prepare(
    "UPDATE clientes SET codigo_erp=?, loja_criar_erp=0, loja_erp_erro=NULL WHERE id=?"
  ).bind(cod, id).run();
  return c.json({ ok: true });
});

// A ponte avisa que deu erro ao criar o cliente (guarda o motivo pra aparecer na fila).
integracao.post("/cliente-erp-erro", async (c) => {
  if (!tokenOk(c)) return c.json({ error: "nao_autorizado" }, 401);
  const b = await c.req.json().catch(() => ({})) as { id?: string; erro?: string };
  const id = String(b.id || "").trim();
  if (!id) return c.json({ error: "faltam_dados" }, 400);
  await c.env.DB.prepare("UPDATE clientes SET loja_erp_erro=? WHERE id=?")
    .bind(String(b.erro || "erro desconhecido").slice(0, 500), id).run();
  return c.json({ ok: true });
});

// A ponte espelha a tabela PRAZO do Syntech (formas de pagamento) pro nosso D1.
integracao.post("/prazos", async (c) => {
  if (!tokenOk(c)) return c.json({ error: "nao_autorizado" }, 401);
  const b = await c.req.json().catch(() => ({})) as { prazos?: { codigo?: unknown; descricao?: unknown; juros?: unknown }[] };
  const lista = Array.isArray(b.prazos) ? b.prazos : [];
  if (!lista.length) return c.json({ ok: true, gravados: 0 });
  const stmts: D1PreparedStatement[] = [];
  for (const p of lista) {
    const cod = String(p.codigo ?? "").trim();
    if (!cod) continue;
    stmts.push(c.env.DB.prepare(
      "INSERT INTO erp_prazos (codigo, descricao, juros, atualizado_em) VALUES (?, ?, ?, datetime('now')) " +
      "ON CONFLICT(codigo) DO UPDATE SET descricao=excluded.descricao, juros=COALESCE(excluded.juros, erp_prazos.juros), atualizado_em=datetime('now')"
    ).bind(cod, String(p.descricao ?? "").trim() || null, (p.juros == null || p.juros === "" || !Number.isFinite(Number(p.juros))) ? null : Number(p.juros)));
  }
  if (stmts.length) await c.env.DB.batch(stmts);
  // ESPELHO: a ponte manda a tabela PRAZO inteira. Forma apagada no Syntech some daqui tambem (so da lista da loja; pedidos antigos guardam o nome da forma).
  let removidos = 0;
  const mantem = new Set(lista.map((p) => String(p.codigo ?? "").trim()).filter(Boolean));
  if (mantem.size) {
    const { results: atuais } = await c.env.DB.prepare("SELECT codigo FROM erp_prazos").all<{ codigo: string }>();
    const aSair = (atuais || []).map((r) => String(r.codigo ?? "")).filter((k) => k.trim() && !mantem.has(k.trim()));
    for (let i = 0; i < aSair.length; i += 90) { // D1 limita as variaveis por consulta: apaga em blocos
      const bloco = aSair.slice(i, i + 90);
      await c.env.DB.prepare("DELETE FROM erp_prazos WHERE codigo IN (" + bloco.map(() => "?").join(",") + ")").bind(...bloco).run();
      removidos += bloco.length;
    }
  }
  return c.json({ ok: true, gravados: stmts.length, removidos });
});

// ── ADMIN (gestor): tela "Pedidos da Loja" ──────────────────────────────────
// Ver a lista/os itens e liberar o envio: quem confere pedidos do catálogo (função marcada no Acessos) ou quem já podia.
async function podeVerLoja(c: Parameters<typeof usuarioQueConfere>[0], soVer = false): Promise<{ ok: true } | { erro: Response }> {
  if (await usuarioQueConfere(c)) return { ok: true };
  // soVer: quem tem a TELA "Pedidos" também consulta a lista; liberar envio continua pedindo "relatorios".
  const g = await exigirAlgumaFuncao(c, soVer ? ["relatorios", "pedidos"] : ["relatorios"]); return "erro" in g ? { erro: g.erro } : { ok: true };
}
const DEV = "FROM loja_pedido_devolucao d WHERE d.pedido_id=p.id";
integracao.get("/loja-pedidos", async (c) => {
  const g = await podeVerLoja(c, true); if ("erro" in g) return g.erro;
  const modo = await modoEnvioLoja(c.env);
  const { results } = await c.env.DB.prepare(
    `SELECT p.id, p.cliente_nome, p.cliente_cnpj, ${sqlValorFinal("p")} AS valor_total, p.data_pedido, p.created_at,
            COALESCE(p.erp_sync_status,'pendente') AS erp_sync_status, COALESCE(p.erp_liberado,0) AS erp_liberado,
            COALESCE(p.vendedor,'') AS vendedor, COALESCE(p.data_entrega,'') AS data_entrega,
            p.erp_numero, p.erp_sync_erro, p.erp_status, p.erp_canc, p.erp_status_em,
            (SELECT COUNT(*) FROM pedido_itens WHERE pedido_id=p.id) AS itens,
            (SELECT COALESCE(SUM(qtd),0) FROM pedido_itens WHERE pedido_id=p.id) AS pecas,
            (SELECT d.motivo ${DEV} AND d.encerrada_em IS NULL ORDER BY d.id DESC LIMIT 1) AS devolvido_motivo,
            (SELECT d.em ${DEV} AND d.encerrada_em IS NULL ORDER BY d.id DESC LIMIT 1) AS devolvido_em,
            (SELECT d.por ${DEV} AND d.encerrada_em IS NULL ORDER BY d.id DESC LIMIT 1) AS devolvido_por,
            (SELECT d.motivo ${DEV} AND d.como='reenviado' ORDER BY d.id DESC LIMIT 1) AS ajuste_motivo,
            (SELECT d.pecas_antes ${DEV} AND d.como='reenviado' ORDER BY d.id DESC LIMIT 1) AS ajuste_pecas_antes,
            (SELECT d.total_antes ${DEV} AND d.como='reenviado' ORDER BY d.id DESC LIMIT 1) AS ajuste_total_antes,
            CASE WHEN COALESCE(p.idem,'') LIKE 'sim:%' THEN 1 ELSE 0 END AS teste,
            p.producao_numero, p.producao_aprovada_em, COALESCE(p.reposicao,0) AS reposicao,
            (SELECT COUNT(*) FROM pedido_lembretes l WHERE l.pedido_id=p.id AND l.situacao='pendente') AS lemb_pend,
            (SELECT COUNT(*) FROM pedido_lembretes l WHERE l.pedido_id=p.id AND l.situacao='pendente' AND l.vence_em < datetime('now')) AS lemb_atras,
            (SELECT x.id FROM pedidos x WHERE p.producao_numero IS NOT NULL AND COALESCE(x.erp_integracao,0)=1 AND x.numero_erp=p.producao_numero AND x.status IN ('aguardando_aprovacao','aguardando_explosao') LIMIT 1) AS producao_id
       FROM pedidos p WHERE p.canal='loja_b2b' AND (COALESCE(p.erp_sync_status,'')!='rascunho' OR ${sqlDevolvido("p.id")})
       ORDER BY p.created_at DESC LIMIT 200`
  ).all();
  // Situação REAL da produção (só leitura): aguardando início / iniciada / pausada + setor atual. A lista usa para cor e ordem.
  const lista = (results || []) as Record<string, unknown>[];
  const prodMap = await resumoProducaoLote(c.env, lista.map((r) => ({ id: String(r.id), producao_numero: (r.producao_numero as string) || null }))).catch(() => new Map());
  const k = await capacidades(c);
  const veValores = !k || k.cap.valores;
  const pedidos = lista.map((r) => { const x = prodMap.get(String(r.id)); const b = x ? { ...r, prod_estado: x.estado, prod_setor: x.setor ? nomeSetor(x.setor) : "" } : r; return veValores ? b : { ...b, valor_total: null }; });
  return c.json({ modo, pedidos, cap: k?.cap || null });
});
// MUDAR O REPRESENTANTE de um pedido do catálogo (só administrador). Se o pedido JÁ está no Syntech, a troca vale só no
// nosso sistema (o GUIA/comissão enviado não muda). Se AINDA NÃO foi, ele irá ao Syntech com o novo representante (a tela avisa).
// Pedido do cliente em conferência do representante e cancelado ficam de fora. Fica registrado quem trocou.
integracao.get("/loja-representantes", async (c) => {
  const kr = await capacidades(c);
  if (!kr) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!kr.cap.alterar_rep) return c.json({ error: "so_admin", msg: "Você não tem permissão para mudar o representante." }, 403);
  const { results } = await c.env.DB.prepare("SELECT id, nome FROM representantes WHERE COALESCE(ativo,1)=1 ORDER BY nome").all<{ id: string; nome: string }>();
  return c.json({ representantes: results || [] });
});
integracao.post("/loja-pedidos/:id/representante", async (c) => {
  const kr = await capacidades(c);
  if (!kr) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!kr.cap.alterar_rep) return c.json({ error: "so_admin", msg: "Você não tem permissão para mudar o representante." }, 403);
  const u = kr.u;
  const id = c.req.param("id");
  const b = await c.req.json<{ rep_id?: string }>().catch(() => ({} as { rep_id?: string }));
  const rep = b.rep_id ? await c.env.DB.prepare("SELECT id, nome FROM representantes WHERE id=? AND COALESCE(ativo,1)=1").bind(String(b.rep_id)).first<{ id: string; nome: string }>() : null;
  if (!rep) return c.json({ error: "rep_invalido", msg: "Escolha um representante ativo." }, 400);
  const ped = await c.env.DB.prepare("SELECT COALESCE(vendedor,'') AS vendedor, COALESCE(erp_sync_status,'') AS sync, erp_numero FROM pedidos WHERE id=? AND canal='loja_b2b'")
    .bind(id).first<{ vendedor: string; sync: string; erp_numero: number | null }>();
  if (!ped) return c.json({ error: "nao_encontrado", msg: "Pedido não encontrado." }, 404);
  if (!["pendente", "erro", "producao", "enviado", "faturado"].includes(ped.sync)) return c.json({ error: "situacao", msg: "Nessa situação não dá para mudar o representante do pedido." }, 409);
  const stmts = [
    c.env.DB.prepare("UPDATE pedidos SET vendedor=? WHERE id=? AND canal='loja_b2b'").bind(rep.nome, id),
    c.env.DB.prepare("INSERT INTO loja_pedido_rep_troca (pedido_id, de, para, usuario) VALUES (?,?,?,?)").bind(id, ped.vendedor, rep.nome, u.id),
  ];
  // a cópia que já foi para a conferência ("Pedidos Syntech") acompanha o novo nome
  if (ped.erp_numero != null) stmts.push(c.env.DB.prepare("UPDATE pedidos SET vendedor=? WHERE COALESCE(erp_integracao,0)=1 AND CAST(numero_erp AS TEXT)=CAST(? AS TEXT) AND COALESCE(vendedor,'')=?").bind(rep.nome, String(ped.erp_numero), ped.vendedor));
  await c.env.DB.batch(stmts);
  return c.json({ ok: true, vendedor: rep.nome });
});
// APROVAR: o pedido do catálogo entra em "Conferência e produção" com número próprio, SEM ir ao Syntech agora.
integracao.post("/loja-pedidos/:id/aprovar-producao", async (c) => {
  const quem = await usuarioQueConfere(c);
  if (!quem) return c.json({ error: "sem_permissao", msg: "Você não tem permissão para aprovar pedidos do catálogo." }, 403); // administrador ou função marcada
  const id = c.req.param("id");
  const p = await c.env.DB.prepare("SELECT COALESCE(erp_sync_status,'pendente') AS sync, COALESCE(idem,'') AS idem, cliente_cnpj, producao_numero, COALESCE(aprovado_erp_em,'') AS aprovado, COALESCE(reposicao,0) AS reposicao FROM pedidos WHERE id=? AND canal='loja_b2b'")
    .bind(id).first<{ sync: string; idem: string; cliente_cnpj: string | null; producao_numero: string | null; aprovado: string; reposicao: number }>();
  if (!p) return c.json({ error: "nao_encontrado", msg: "Pedido não encontrado." }, 404);
  if (p.idem.startsWith("sim:")) return c.json({ error: "teste", msg: "Pedido de teste do simulador não vai para a produção." }, 409);
  if (Number(p.reposicao) === 1 || (await ehDocDeBaixa(c.env, p.cliente_cnpj))) return c.json({ error: "baixa", msg: "Baixa de estoque não vai para a produção." }, 409);
  const pode = !p.producao_numero && (p.sync === "pendente" || p.sync === "erro" || (p.sync === "enviado" && !p.aprovado.trim()));
  if (!pode) return c.json({ error: "situacao", msg: p.producao_numero ? "Esse pedido já está na produção (" + p.producao_numero + ")." : "Nessa situação o pedido não pode ser aprovado." }, 409);
  const numero = await proximoNumeroProducao(c.env);
  const stmts = await stmtsProducaoDaLoja(c.env, id, numero);
  if (!stmts) return c.json({ error: "sem_itens", msg: "O pedido está sem itens." }, 409);
  // trava contra dois cliques: só um ganha o número
  const r = await c.env.DB.prepare(
    "UPDATE pedidos SET producao_numero=?, producao_aprovada_em=datetime('now'), aprovado_erp_em=COALESCE(aprovado_erp_em, datetime('now')), erp_sync_erro=NULL, " +
    "erp_liberado=CASE WHEN erp_sync_status='enviado' THEN erp_liberado ELSE 0 END, erp_sync_status=CASE WHEN erp_sync_status='enviado' THEN 'enviado' ELSE 'producao' END " +
    "WHERE id=? AND canal='loja_b2b' AND producao_numero IS NULL AND COALESCE(erp_sync_status,'pendente') IN ('pendente','erro','enviado')"
  ).bind(numero, id).run();
  if (Number((r as { meta?: { changes?: number } })?.meta?.changes ?? 0) <= 0) return c.json({ error: "situacao", msg: "Esse pedido mudou. Atualize a tela." }, 409);
  await c.env.DB.batch(stmts);
  await registrar(c.env, id, "aprovado_producao", "Aprovado para produção (" + numero + ")", quem.nome);
  return c.json({ ok: true, numero });
});
// DEVOLVER AO REPRESENTANTE: só pedido com representante que ainda NÃO foi (nem está indo) ao Syntech.
integracao.post("/loja-pedidos/:id/devolver", async (c) => {
  const u = await usuarioQueConfere(c);
  if (!u) return c.json({ error: "sem_permissao", msg: "Você não tem permissão para devolver pedidos." }, 403);
  const id = c.req.param("id");
  const b = await c.req.json<{ motivo?: string }>().catch(() => ({} as { motivo?: string }));
  const motivo = String(b.motivo || "").trim().slice(0, 400);
  if (motivo.length < 3) return c.json({ error: "sem_motivo", msg: "Escreva o motivo da devolução." }, 400);
  const ped = await c.env.DB.prepare(
    `SELECT p.valor_total, (SELECT COALESCE(SUM(qtd),0) FROM pedido_itens WHERE pedido_id=p.id) AS pecas,
            EXISTS (SELECT 1 FROM representantes r WHERE COALESCE(r.ativo,1)=1 AND LOWER(TRIM(r.nome))=LOWER(TRIM(COALESCE(p.vendedor,'')))) AS tem_rep
       FROM pedidos p WHERE p.id=? AND p.canal='loja_b2b'`
  ).bind(id).first<{ valor_total: number | null; pecas: number; tem_rep: number }>();
  if (!ped) return c.json({ error: "nao_encontrado", msg: "Pedido não encontrado." }, 404);
  if (!Number(ped.tem_rep)) return c.json({ error: "sem_representante", msg: "Esse pedido não tem um representante ativo para receber a devolução." }, 409);
  // troca atômica: só devolve se continuar fora do Syntech (se alguém liberou nesse meio tempo, não mexe)
  const r = await c.env.DB.prepare(
    "UPDATE pedidos SET erp_sync_status='rascunho', erp_liberado=0, loja_fase='em_espera', erp_sync_erro=NULL, reserva_iniciada_em=NULL, reserva_expira_em=NULL, reserva_expira_original=NULL, reserva_noturna=0, reserva_responsavel=NULL " +
    "WHERE id=? AND canal='loja_b2b' AND erp_numero IS NULL AND COALESCE(aprovado_erp_em,'')='' AND ((COALESCE(erp_sync_status,'pendente')='pendente' AND COALESCE(erp_liberado,0)=0) OR erp_sync_status='erro')"
  ).bind(id).run();
  if (Number((r as { meta?: { changes?: number } })?.meta?.changes ?? 0) <= 0) return c.json({ error: "ja_enviado", msg: "Esse pedido já foi liberado ou enviado ao Syntech e não pode mais ser devolvido." }, 409);
  await c.env.DB.prepare("INSERT INTO loja_pedido_devolucao (pedido_id, motivo, por, total_antes, pecas_antes) VALUES (?,?,?,?,?)")
    .bind(id, motivo, u.nome, Number(ped.valor_total) || 0, Number(ped.pecas) || 0).run();
  return c.json({ ok: true });
});
// DESFAZER: o PCP traz o pedido de volta como estava (ex.: o representante não respondeu).
integracao.post("/loja-pedidos/:id/desfazer-devolucao", async (c) => {
  const u = await usuarioQueConfere(c);
  if (!u) return c.json({ error: "sem_permissao", msg: "Você não tem permissão." }, 403);
  const id = c.req.param("id");
  if (!(await devolucaoAberta(c.env, id))) return c.json({ error: "nao_devolvido", msg: "Esse pedido não está devolvido." }, 409);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE pedidos SET erp_sync_status='pendente', erp_liberado=0, loja_fase='enviado' WHERE id=? AND canal='loja_b2b' AND erp_sync_status='rascunho'").bind(id),
    encerrarDevolucao(c.env, id, "desfeita"),
  ]);
  return c.json({ ok: true });
});
// DETALHE COMPLETO do pedido (janela da Central): abre em QUALQUER situação, só consulta — não muda nada.
integracao.get("/loja-pedidos/:id/completo", async (c) => {
  const g = await podeVerLoja(c, true); if ("erro" in g) return g.erro;
  const k = await capacidades(c);
  if (!k) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  const d = await detalheCompleto(c.env, c.req.param("id"), k.cap);
  if (!d) return c.json({ error: "nao_encontrado" }, 404);
  return c.json(d);
});
integracao.get("/loja-pedidos/:id", async (c) => {
  const g = await podeVerLoja(c, true); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const ped = await c.env.DB.prepare(
    `SELECT id, cliente_nome, cliente_cnpj, valor_total, data_pedido, created_at,
            COALESCE(erp_sync_status,'pendente') AS erp_sync_status, COALESCE(erp_liberado,0) AS erp_liberado, erp_numero, erp_sync_erro
       FROM pedidos WHERE id=? AND canal='loja_b2b'`
  ).bind(id).first();
  if (!ped) return c.json({ error: "nao_encontrado" }, 404);
  const { results: itensRaw } = await c.env.DB.prepare(
    "SELECT produto, ref, cor_grade, cod_cor, tamanho, erp_tamanho, qtd, valor_unit FROM pedido_itens WHERE pedido_id=? ORDER BY rowid"
  ).bind(id).all<ItemLoja>();
  // Mostra o KIT já desmembrado nas peças — igual ao que vai pro Syntech.
  const itens = await desmembrarKits(c.env, itensRaw);
  return c.json({ pedido: ped, itens });
});
integracao.post("/loja-pedidos/:id/liberar", async (c) => {
  const g = await podeVerLoja(c); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  if (await c.env.DB.prepare("SELECT 1 AS x FROM pedidos WHERE id=? AND COALESCE(idem,'') LIKE 'sim:%'").bind(id).first()) return c.json({ error: "teste", msg: "Pedido de teste do simulador não vai ao Syntech." }, 409);
  const eu = await usuarioLogado(c.env, c);
  const ped = await c.env.DB.prepare("SELECT producao_numero AS num, COALESCE(reposicao,0) AS reposicao, cliente_cnpj FROM pedidos WHERE id=? AND canal='loja_b2b'")
    .bind(id).first<{ num: string | null; reposicao: number; cliente_cnpj: string | null }>();
  if (!ped) return c.json({ error: "nao_encontrado", msg: "Pedido não encontrado." }, 404);
  if (ped.num) {
    // Na produção: ninguém força. Só reavalia a conferência e envia se estiver 100% bipado na Expedição.
    await c.env.DB.prepare("UPDATE pedidos SET erp_sync_status='producao', erp_sync_erro=NULL WHERE id=? AND erp_sync_status='erro' AND COALESCE(erp_liberado,0)=0").bind(id).run();
    await c.env.DB.prepare("UPDATE pedidos SET erp_sync_status='pendente', erp_sync_erro=NULL WHERE id=? AND erp_sync_status='erro' AND erp_liberado=1").bind(id).run();
    const { results: partes } = await c.env.DB.prepare(
      "SELECT id FROM pedidos x WHERE COALESCE(erp_integracao,0)=1 AND COALESCE(status,'')<>'excluido' AND (numero_erp=?1 OR EXISTS (SELECT 1 FROM pedido_itens i WHERE i.pedido_id=x.id AND i.origem=?1))"
    ).bind(ped.num).all<{ id: string }>();
    for (const x of partes || []) await liberarNaExpedicao(c.env, x.id);
    const st = await c.env.DB.prepare("SELECT erp_sync_status AS s, erp_sync_erro AS e FROM pedidos WHERE id=?").bind(id).first<{ s: string; e: string | null }>();
    if (st?.s !== "pendente" && st?.s !== "enviado") return c.json({ error: "falta_bipar", msg: st?.e || "Esse pedido só vai ao Syntech quando todas as peças forem bipadas na Expedição." }, 409);
  } else {
    // Fora da produção, só a baixa de estoque é liberada à mão. Venda passa primeiro por "Aprovar para produção".
    if (Number(ped.reposicao) !== 1 && !(await ehDocDeBaixa(c.env, ped.cliente_cnpj))) return c.json({ error: "falta_bipar", msg: "Aprove o pedido para produção. Ele vai ao Syntech quando todas as peças forem bipadas na Expedição." }, 409);
    await c.env.DB.prepare("UPDATE pedidos SET erp_liberado=1 WHERE id=? AND canal='loja_b2b' AND COALESCE(erp_sync_status,'pendente')='pendente'").bind(id).run();
  }
  await registrar(c.env, id, "liberado", "Envio ao Syntech liberado", eu?.nome || null);
  return c.json({ ok: true });
});
integracao.post("/loja-pedidos/:id/reenviar", async (c) => {
  const kr = await capacidades(c);
  if (!kr) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!kr.cap.reenviar) return c.json({ error: "sem_permissao", msg: "Você não tem permissão para reenviar ao Syntech." }, 403);
  const id = c.req.param("id");
  const b = await c.req.json<{ forcar?: boolean }>().catch(() => ({} as { forcar?: boolean }));
  const semBipar = await c.env.DB.prepare("SELECT 1 AS x FROM pedidos WHERE id=? AND canal='loja_b2b' AND producao_numero IS NOT NULL AND COALESCE(erp_liberado,0)=0").bind(id).first();
  if (semBipar) return c.json({ error: "falta_bipar", msg: "Esse pedido só vai ao Syntech quando todas as peças forem bipadas na Expedição." }, 409);
  if (b.forcar) {
    // FORÇADO: reenvia um pedido marcado como ENVIADO (a ponte confirmou, mas o Syntech
    // não persistiu). Limpa o número antigo pra ganhar um novo. CUIDADO: só usar quando
    // confirmado que o pedido NÃO está no Syntech — senão duplica.
    await c.env.DB.prepare("UPDATE pedidos SET erp_sync_status='pendente', erp_liberado=1, erp_numero=NULL, erp_sync_erro=NULL WHERE id=? AND canal='loja_b2b' AND erp_sync_status IN ('enviado','erro')").bind(id).run();
  } else {
    // volta pra 'pendente' (com liberado) pra ponte tentar de novo — só se deu erro.
    await c.env.DB.prepare("UPDATE pedidos SET erp_sync_status='pendente', erp_liberado=1, erp_sync_erro=NULL WHERE id=? AND canal='loja_b2b' AND erp_sync_status='erro'").bind(id).run();
  }
  await registrar(c.env, id, "reenviado", b.forcar ? "Reenvio forçado ao Syntech" : "Novo envio ao Syntech solicitado", kr.u.nome);
  return c.json({ ok: true });
});
// CANCELAR um pedido do catálogo. O pedido FICA no sistema como "Cancelado" (com quem, quando e o motivo) para poder ser aberto e consultado;
// a reserva de estoque é solta. NÃO mexe no Syntech (lá, se já entrou como orçamento, exclua por lá). Pedido já na produção não cancela por aqui.
integracao.delete("/loja-pedidos/:id", async (c) => {
  const k = await capacidades(c);
  if (!k) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!k.cap.cancelar) return c.json({ error: "sem_permissao", msg: "Você não tem permissão para cancelar pedidos." }, 403);
  const id = c.req.param("id");
  const b = await c.req.json<{ motivo?: string }>().catch(() => ({} as { motivo?: string }));
  const motivo = String(b.motivo || "").trim().slice(0, 300);
  const naFila = "SELECT id FROM pedidos WHERE COALESCE(erp_integracao,0)=1 AND numero_erp=(SELECT producao_numero FROM pedidos WHERE id=? AND canal='loja_b2b')";
  const prod = await c.env.DB.prepare("SELECT producao_numero AS n, COALESCE(erp_sync_status,'') AS sync, (SELECT status FROM pedidos x WHERE COALESCE(x.erp_integracao,0)=1 AND x.numero_erp=pedidos.producao_numero LIMIT 1) AS st FROM pedidos WHERE id=? AND canal='loja_b2b'")
    .bind(id).first<{ n: string | null; sync: string; st: string | null }>().catch(() => null);
  if (!prod) return c.json({ error: "nao_encontrado", msg: "Pedido não encontrado." }, 404);
  if (prod.sync === "cancelado") return c.json({ ok: true });
  if (prod.sync === "faturado") return c.json({ error: "faturado", msg: "Pedido faturado não pode ser cancelado por aqui." }, 409);
  if (prod.n && !["aguardando_aprovacao", "aguardando_explosao"].includes(String(prod.st || ""))) return c.json({ error: "em_producao", msg: "Esse pedido já entrou na produção (" + prod.n + ") e não pode ser cancelado por aqui." }, 409);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM pedido_itens WHERE pedido_id IN (" + naFila + ")").bind(id),
    c.env.DB.prepare("DELETE FROM pedidos WHERE id IN (" + naFila + ")").bind(id),
    c.env.DB.prepare("DELETE FROM erp_reserva WHERE pedido_id=?").bind(id), // solta a reserva de estoque
    c.env.DB.prepare("UPDATE pedidos SET erp_sync_status='cancelado', erp_liberado=0, cancelado_em=datetime('now'), cancelado_por=?, cancelado_motivo=? WHERE id=? AND canal='loja_b2b'").bind(k.u.nome, motivo || null, id),
  ]);
  await registrar(c.env, id, "cancelado", "Pedido cancelado" + (motivo ? ": " + motivo : ""), k.u.nome);
  return c.json({ ok: true });
});
// ALTERAR A PREVISÃO DE ENTREGA do pedido do catálogo (e da cópia que está na conferência/produção). Fica no histórico (antes → depois).
integracao.post("/loja-pedidos/:id/previsao", async (c) => {
  const k = await capacidades(c);
  if (!k) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!k.cap.previsao) return c.json({ error: "sem_permissao", msg: "Você não tem permissão para alterar a previsão de entrega." }, 403);
  const id = c.req.param("id");
  const b = await c.req.json<{ data?: string }>().catch(() => ({} as { data?: string }));
  const data = String(b.data || "").trim();
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(data)) return c.json({ error: "data", msg: "Informe a data de entrega." }, 400);
  const ped = await c.env.DB.prepare("SELECT data_entrega, producao_numero, COALESCE(erp_sync_status,'') AS sync FROM pedidos WHERE id=? AND canal='loja_b2b'").bind(id).first<{ data_entrega: string | null; producao_numero: string | null; sync: string }>();
  if (!ped) return c.json({ error: "nao_encontrado", msg: "Pedido não encontrado." }, 404);
  if (ped.sync === "cancelado" || ped.sync === "faturado") return c.json({ error: "situacao", msg: "Nessa situação a previsão não pode ser alterada." }, 409);
  const st = [c.env.DB.prepare("UPDATE pedidos SET data_entrega=? WHERE id=? AND canal='loja_b2b'").bind(data, id)];
  if (ped.producao_numero) st.push(c.env.DB.prepare("UPDATE pedidos SET data_entrega=? WHERE COALESCE(erp_integracao,0)=1 AND numero_erp=?").bind(data, ped.producao_numero));
  await c.env.DB.batch(st);
  await registrar(c.env, id, "previsao", "Previsão de entrega alterada", k.u.nome, ped.data_entrega || "—", data);
  return c.json({ ok: true });
});
// CONDIÇÃO DE PAGAMENTO do pedido que NÃO veio do catálogo (sem forma escolhida): o PCP informa antes de aprovar. Não altera pedido que já tem forma.
integracao.post("/loja-pedidos/:id/condicao", async (c) => {
  const k = await capacidades(c);
  if (!k) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!k.cap.aprovar) return c.json({ error: "sem_permissao", msg: "Você não tem permissão para informar a condição de pagamento." }, 403);
  const id = c.req.param("id");
  const b = await c.req.json<{ texto?: string }>().catch(() => ({} as { texto?: string }));
  const texto = String(b.texto || "").trim().slice(0, 80);
  if (!texto) return c.json({ error: "texto", msg: "Informe a condição de pagamento." }, 400);
  const ped = await c.env.DB.prepare("SELECT COALESCE(loja_forma_desc,'') AS forma, COALESCE(erp_sync_status,'') AS sync, producao_numero FROM pedidos WHERE id=? AND canal='loja_b2b'").bind(id).first<{ forma: string; sync: string; producao_numero: string | null }>();
  if (!ped) return c.json({ error: "nao_encontrado", msg: "Pedido não encontrado." }, 404);
  if (ped.forma.trim()) return c.json({ error: "ja_tem", msg: "Esse pedido já veio com a condição de pagamento escolhida na loja." }, 409);
  if (ped.sync === "cancelado" || ped.sync === "faturado") return c.json({ error: "situacao", msg: "Nessa situação não dá para informar a condição." }, 409);
  await c.env.DB.prepare("UPDATE pedidos SET loja_forma_desc=? WHERE id=? AND canal='loja_b2b'").bind(texto, id).run();
  await registrar(c.env, id, "condicao", "Condição de pagamento informada", k.u.nome, "—", texto);
  return c.json({ ok: true });
});
// SENHA TEMPORÁRIA (uso único) para TROCAR a forma de pagamento de um pedido da loja que AINDA NÃO foi ao Syntech.
// 1) quem tem a função "gerar senha de autorização" (gestor/quem o Master marcar) gera a senha; 2) quem faz a troca (PCP) digita;
// 3) a senha deixa de valer NA HORA em que é usada. Os juros da forma quem soma é o Syntech (tabela PRAZO) — aqui só muda a forma.
// Depois que o pedido está no Syntech, a troca é da Big lá dentro (nunca alteramos o Syntech).
async function foraDoSyntech(env: Env, id: string): Promise<{ ok: true; forma: string } | { ok: false; status: 404 | 409; msg: string }> {
  const ped = await env.DB.prepare("SELECT COALESCE(erp_sync_status,'') AS sync, erp_numero, COALESCE(loja_forma_desc,'') AS forma, COALESCE(loja_cod_prazo,'') AS cod FROM pedidos WHERE id=? AND canal='loja_b2b'").bind(id).first<{ sync: string; erp_numero: number | null; forma: string; cod: string }>().catch(() => null);
  if (!ped) return { ok: false, status: 404, msg: "Pedido não encontrado." };
  if (ped.erp_numero || ["enviado", "faturado", "cancelado"].includes(ped.sync)) return { ok: false, status: 409, msg: "Esse pedido já está no Syntech (ou encerrado). A troca da forma de pagamento precisa ser feita lá pela Big." };
  return { ok: true, forma: ped.forma || ped.cod };
}
integracao.post("/loja-pedidos/:id/senha-troca-pagamento", async (c) => {
  const k = await capacidades(c);
  if (!k) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!k.cap.autorizar) return c.json({ error: "sem_permissao", msg: "Você não tem permissão para gerar a senha de autorização." }, 403);
  const id = c.req.param("id");
  const st = await foraDoSyntech(c.env, id);
  if (!st.ok) return c.json({ error: "situacao", msg: st.msg }, st.status);
  const bAc = await c.req.json<{ acao?: string }>().catch(() => ({} as { acao?: string }));
  const acao = bAc.acao === "ajustar_pecas" ? "ajustar_pecas" : "forma_pagamento";
  const codigo = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM pedido_senha_temp WHERE pedido_id=? AND acao=? AND usada_em IS NULL").bind(id, acao),
    c.env.DB.prepare("INSERT INTO pedido_senha_temp (pedido_id, acao, senha_hash, gerada_por) VALUES (?, ?, ?, ?)").bind(id, acao, await hashSenha(codigo), k.u.nome),
  ]);
  await registrar(c.env, id, "senha_temporaria", acao === "ajustar_pecas" ? "Senha temporária de uso único gerada para ajustar as peças do pedido" : "Senha temporária de uso único gerada para trocar a forma de pagamento", k.u.nome, "—", "—");
  return c.json({ ok: true, codigo });
});
integracao.post("/loja-pedidos/:id/forma-pagamento", async (c) => {
  const k = await capacidades(c);
  if (!k) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!k.cap.aprovar && !k.cap.autorizar) return c.json({ error: "sem_permissao", msg: "Você não tem permissão para trocar a forma de pagamento." }, 403);
  const id = c.req.param("id");
  const b = await c.req.json<{ cod_prazo?: string; senha?: string }>().catch(() => ({} as { cod_prazo?: string; senha?: string }));
  const cod = String(b.cod_prazo || "").trim(), senha = String(b.senha || "").trim();
  if (!cod) return c.json({ error: "prazo", msg: "Escolha a nova forma de pagamento." }, 400);
  if (!/^[0-9]{6}$/.test(senha)) return c.json({ error: "senha", msg: "Digite a senha de 6 números." }, 400);
  const st = await foraDoSyntech(c.env, id);
  if (!st.ok) return c.json({ error: "situacao", msg: st.msg }, st.status);
  const prazo = await c.env.DB.prepare("SELECT codigo, COALESCE(descricao,'') AS descricao FROM erp_prazos WHERE codigo=?").bind(cod).first<{ codigo: string; descricao: string }>().catch(() => null);
  if (!prazo) return c.json({ error: "prazo", msg: "Forma de pagamento não encontrada." }, 400);
  const origem = origemDe(c, await equipamentoDe(c.env, c)), chave = "ptemp:" + id;
  if (await travado(c.env, chave, origem)) return c.json({ error: "travado", msg: MSG_TRAVADO }, 429);
  const row = await c.env.DB.prepare("SELECT id, senha_hash, COALESCE(gerada_por,'') AS gerada_por FROM pedido_senha_temp WHERE pedido_id=? AND acao='forma_pagamento' AND usada_em IS NULL ORDER BY id DESC LIMIT 1").bind(id).first<{ id: number; senha_hash: string; gerada_por: string }>().catch(() => null);
  const certa = !!row && (await conferirSenha(senha, row.senha_hash));
  await anotarTentativa(c.env, chave, origem, certa, "senha_temp");
  if (!certa || !row) return c.json({ error: "senha_invalida", msg: "Senha inválida ou já usada. Peça uma nova ao gestor." }, 401);
  // gasta a senha ANTES de trocar: dois cliques ao mesmo tempo não usam a mesma senha duas vezes
  const gasta = await c.env.DB.prepare("UPDATE pedido_senha_temp SET usada_em=datetime('now'), usada_por=? WHERE id=? AND usada_em IS NULL").bind(k.u.nome, row.id).run();
  if (!gasta.meta.changes) return c.json({ error: "senha_invalida", msg: "Senha inválida ou já usada. Peça uma nova ao gestor." }, 401);
  const nova = prazo.descricao.trim() || prazo.codigo;
  await c.env.DB.prepare("UPDATE pedidos SET loja_cod_prazo=?, loja_forma_desc=? WHERE id=? AND canal='loja_b2b'").bind(prazo.codigo, nova.slice(0, 80), id).run();
  await registrar(c.env, id, "forma_pagamento", "Forma de pagamento trocada com senha temporária (gerada por " + (row.gerada_por || "—") + ")", k.u.nome, st.forma || "—", nova);
  return c.json({ ok: true });
});
// AJUSTE DE PEÇAS (incluir ou tirar) com senha temporária de uso único — mesma senha da troca de pagamento, ação "ajustar_pecas".
// Só PEÇA SIMPLES de produção (não kit, não KT/ED), pedido que AINDA NÃO foi ao Syntech e ainda não chegou à Expedição.
// Incluir: cria o código da peça nova e soma na contagem do setor escolhido. Tirar: só peça ainda NÃO bipada/separada (anula o código
// e tira da contagem do setor escolhido). Tudo vai no Histórico (motivo, quem gerou a senha e quem ajustou).
// Busca de produto para INCLUIR um item que o pedido não tem (mesma busca da troca de item; só produto sob encomenda).
integracao.get("/loja-pedidos/:id/itens-opcoes", async (c) => {
  const k = await capacidades(c);
  if (!k) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!k.cap.aprovar && !k.cap.autorizar) return c.json({ error: "sem_permissao", msg: "Você não tem permissão para ajustar as peças do pedido." }, 403);
  const id = c.req.param("id");
  const st = await foraDoSyntech(c.env, id);
  if (!st.ok) return c.json({ error: "situacao", msg: st.msg }, st.status);
  const r = await buscarOpcoes(c.env, id, c.req.query("busca"));
  const itens = (r.itens as { cod: string; kit: boolean; limitado: boolean }[]).filter((o) => !o.limitado && !o.kit);
  const motivos = !itens.length && r.itens.length ? ["Kit, pronta-entrega e edição limitada não podem ser incluídos por aqui."] : r.motivos;
  return c.json({ itens, motivos });
});
integracao.post("/loja-pedidos/:id/ajustar-pecas", async (c) => {
  const k = await capacidades(c);
  if (!k) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!k.cap.aprovar && !k.cap.autorizar) return c.json({ error: "sem_permissao", msg: "Você não tem permissão para ajustar as peças do pedido." }, 403);
  const id = c.req.param("id");
  const b = await c.req.json<{ novo?: { cod?: string; tamanho_id?: string; cor_id?: string; qtd?: number }; item_id?: string; nova_qtd?: number | string; setor?: string; motivo?: string; senha?: string }>().catch(() => ({} as { novo?: { cod?: string; tamanho_id?: string; cor_id?: string; qtd?: number }; item_id?: string; nova_qtd?: number | string; setor?: string; motivo?: string; senha?: string }));
  const itemId = String(b.item_id || "").trim(), nova = Math.trunc(Number(b.nova_qtd)), motivo = String(b.motivo || "").trim().slice(0, 200), senha = String(b.senha || "").trim(), setorEsc = String(b.setor || "").trim();
  const erro = (msg: string, status: 400 | 404 | 409 = 409) => c.json({ error: "ajuste", msg }, status);
  const novo = b.novo || null;
  if (!novo && (!itemId || !Number.isFinite(nova) || nova < 0)) return erro("Escolha o item e informe a nova quantidade.", 400);
  if (!motivo) return erro("Escreva o motivo do ajuste.", 400);
  if (!/^[0-9]{6}$/.test(senha)) return c.json({ error: "senha", msg: "Digite a senha de 6 números." }, 400);
  const st = await foraDoSyntech(c.env, id);
  if (!st.ok) return c.json({ error: "situacao", msg: st.msg }, st.status);
  type Item = { erp_tamanho?: string; cod_cor?: number; id: string; produto: string | null; ref: string | null; cor_grade: string | null; tamanho: string | null; qtd: number; valor_unit: number | null; kit: number | null; de_estoque: string | null };
  let item: Item | null = null;
  if (novo) {
    const dono = await c.env.DB.prepare("SELECT cliente_id FROM pedidos WHERE id=?").bind(id).first<{ cliente_id: string | null }>();
    const rn = await resolverNovo(c.env, novo, id, dono?.cliente_id || null, await consumoDosKits(c.env));
    if ("erro" in rn) return erro(rn.erro);
    if (rn.n.kit || /^(KT|ED)\d/i.test(rn.n.ref)) return erro("Kit, pronta-entrega e edição limitada não podem ser incluídos por aqui.");
    item = { id: crypto.randomUUID(), produto: rn.n.produto, ref: rn.n.ref, cor_grade: rn.n.cor, tamanho: rn.n.tamanho, erp_tamanho: rn.n.erp_tamanho, cod_cor: rn.n.cod_cor, qtd: 0, valor_unit: rn.n.valor_unit, kit: 0, de_estoque: null };
  } else item = await c.env.DB.prepare("SELECT id, produto, ref, cor_grade, tamanho, qtd, valor_unit, kit, de_estoque FROM pedido_itens WHERE id=? AND pedido_id=?").bind(itemId, id).first<Item>().catch(() => null);
  if (!item) return erro("Item não encontrado neste pedido.", 404);
  const ref = String(item.ref || ""), cor = String(item.cor_grade || "");
  if (Number(item.kit) || item.de_estoque || /^(KT|ED)\d/i.test(ref)) return erro("Só dá para ajustar peça simples de produção (não vale para kit nem pronta-entrega).");
  const alvoQtd = novo ? Math.trunc(Number(novo.qtd)) : nova;
  const delta = alvoQtd - Number(item.qtd);
  if (!delta) return erro("A quantidade é a mesma. Informe um número diferente.", 400);
  const iguais = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM pedido_itens WHERE pedido_id=? AND COALESCE(ref,'')=? AND COALESCE(cor_grade,'')=?").bind(id, ref, cor).first<{ n: number }>();
  if (novo && Number(iguais?.n) > 0) return erro("Esse produto nessa cor já está no pedido. Aumente a quantidade dele.");
  if (Number(iguais?.n) > 1) return erro("Há mais de um item igual (mesmo código e cor) neste pedido. Esse ajuste é feito pelo suporte.");
  if (alvoQtd === 0) {
    const outros = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM pedido_itens WHERE pedido_id=? AND id<>?").bind(id, itemId).first<{ n: number }>();
    if (!Number(outros?.n)) return erro("O pedido ficaria sem nenhum item. Para isso, cancele o pedido.");
  }
  const lojaP = await c.env.DB.prepare("SELECT COALESCE(producao_numero,'') AS num FROM pedidos WHERE id=?").bind(id).first<{ num: string }>();
  let pid = "";
  let itemProd: { id: string; qtd: number; produto: string | null; tamanho: string | null } | null = null;
  if (lojaP?.num) {
    const ids = (await idsDeProducao(c.env, [lojaP.num])).get(lojaP.num) || [];
    if (ids.length > 1) return erro("Este pedido tem mais de um pedido de produção. Esse ajuste é feito pelo suporte.");
    pid = ids[0] || "";
  }
  if (pid && !novo) {
    const linhas = ((await c.env.DB.prepare("SELECT id, qtd, produto, tamanho FROM pedido_itens WHERE pedido_id=? AND COALESCE(ref,'')=? AND COALESCE(cor_grade,'')=?").bind(pid, ref, cor).all<{ id: string; qtd: number; produto: string | null; tamanho: string | null }>()).results) || [];
    if (linhas.length !== 1 || Number(linhas[0].qtd) !== Number(item.qtd)) return erro("O item do pedido de produção não bate com o do catálogo. Esse ajuste é feito pelo suporte.");
    itemProd = linhas[0];
  }
  const prods = ((await c.env.DB.prepare("SELECT parte, setor, pecas FROM producao WHERE pedido_id=?").bind(pid).all<{ parte: string; setor: string; pecas: number }>()).results) || [];
  const pp = prods.length ? (((await c.env.DB.prepare("SELECT parte, setor, pecas FROM producao_pecas WHERE pedido_id=?").bind(pid).all<{ parte: string; setor: string; pecas: number }>().catch(() => ({ results: [] as { parte: string; setor: string; pecas: number }[] }))).results) || []) : [];
  if (novo && prods.some((p) => /^pronta-entrega/.test(p.parte))) return erro("Este pedido é de separação de estoque. Esse ajuste é feito pelo suporte.");
  if (prods.length > 1) return erro("Pedido dividido em várias partes. Esse ajuste é feito pelo suporte.");
  const FIM = ["expedicao", "fiscal", "transporte", "separacao", "estoque"];
  if (prods.some((p) => FIM.includes(p.setor)) || pp.some((p) => FIM.includes(p.setor))) return erro("O pedido já chegou à Expedição ou além. Esse ajuste é feito pelo suporte.");
  let setorAlvo: { parte: string; setor: string; pecas: number } | null = null;
  if (prods.length) {
    if (novo) {
      setorAlvo = pp.length ? pp.find((x) => x.setor === "tecelagem") || null : prods[0].setor === "tecelagem" ? prods[0] : null;
      if (!setorAlvo) return erro("Este pedido já saiu da Tecelagem. Produto novo precisa ser tecido: faça um pedido à parte ou fale com o suporte.");
    } else if (pp.length) {
      setorAlvo = pp.find((x) => x.setor === setorEsc) || null;
      if (!setorAlvo) return erro("Escolha o setor onde a peça entra ou sai.", 400);
    } else setorAlvo = prods[0];
    if (delta < 0 && Number(setorAlvo.pecas) < -delta) return erro("Esse setor tem só " + setorAlvo.pecas + " peça(s) deste pedido.");
  }
  const nCod = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM peca_codigo WHERE pedido_id=? AND nivel='peca'").bind(pid).first<{ n: number }>();
  const temCodigos = Number(nCod?.n) > 0;
  type Cod = { codigo: string; seq: number; produto: string | null; ref: string | null; cor: string | null; tamanho: string | null; tipo: string | null; etiqueta: number | null; separado_em: string | null; componente_ref: string | null };
  let remover: Cod[] = [];
  let novas: { produto: string; ref: string | null; cor: string | null; tamanho: string; tipo: string; componente_ref?: string | null; componente_nome?: string | null }[] = [];
  let pref = "", maxPeca = 0, maxSeq = 0;
  if (temCodigos) {
    if (delta < 0) {
      remover = ((await c.env.DB.prepare("SELECT codigo, seq, produto, ref, cor, tamanho, tipo, etiqueta, separado_em, componente_ref FROM peca_codigo WHERE pedido_id=? AND COALESCE(ref,'')=? AND COALESCE(cor,'')=? AND nivel='peca' AND kit=0 AND bipado_em IS NULL AND separado_em IS NULL ORDER BY seq DESC LIMIT ?").bind(pid, ref, cor, -delta).all<Cod>()).results) || [];
      if (remover.length < -delta) return erro("Só " + remover.length + " peça(s) deste item ainda não foram bipadas ou separadas. As outras já existem e precisam ser tratadas pelo suporte.");
    } else {
      const exp = await unidadesEsperadas(c.env, pid, [{ produto: String(itemProd?.produto || item.produto || ""), ref: item.ref, cor: item.cor_grade, tamanho: itemProd?.tamanho || item.tamanho, qtd: delta, kit: 0 }]);
      novas = ((exp?.unidades || []) as typeof novas & { nivel?: string }[]).filter((u) => (u as { nivel?: string }).nivel !== "kit");
      if (novas.length !== delta) return erro("Não consegui montar o código da peça nova. Esse ajuste é feito pelo suporte.");
      const todas = ((await c.env.DB.prepare("SELECT codigo, seq FROM peca_codigo WHERE pedido_id=? UNION ALL SELECT codigo, 0 AS seq FROM peca_codigo_anulado WHERE pedido_id=?").bind(pid, pid).all<{ codigo: string; seq: number }>()).results) || [];
      const m = todas.map((x) => /^(.*)-(\d+)$/.exec(x.codigo)).find(Boolean);
      if (!m) return erro("Não consegui descobrir a numeração dos códigos. Esse ajuste é feito pelo suporte.");
      pref = m[1];
      maxPeca = Math.max(0, ...todas.map((x) => /-(\d+)$/.exec(x.codigo)).filter(Boolean).map((x) => Number(x![1])));
      maxSeq = Math.max(0, ...todas.map((x) => Number(x.seq) || 0));
    }
  }
  // senha: confere (com trava de tentativas) só DEPOIS de validar o ajuste, e só gasta quando vai gravar
  const origem = origemDe(c, await equipamentoDe(c.env, c)), chave = "ptemp:" + id;
  if (await travado(c.env, chave, origem)) return c.json({ error: "travado", msg: MSG_TRAVADO }, 429);
  const row = await c.env.DB.prepare("SELECT id, senha_hash, COALESCE(gerada_por,'') AS gerada_por FROM pedido_senha_temp WHERE pedido_id=? AND acao='ajustar_pecas' AND usada_em IS NULL ORDER BY id DESC LIMIT 1").bind(id).first<{ id: number; senha_hash: string; gerada_por: string }>().catch(() => null);
  const certa = !!row && (await conferirSenha(senha, row.senha_hash));
  await anotarTentativa(c.env, chave, origem, certa, "senha_temp");
  if (!certa || !row) return c.json({ error: "senha_invalida", msg: "Senha inválida ou já usada. Peça uma nova ao gestor." }, 401);
  const gasta = await c.env.DB.prepare("UPDATE pedido_senha_temp SET usada_em=datetime('now'), usada_por=? WHERE id=? AND usada_em IS NULL").bind(k.u.nome, row.id).run();
  if (!gasta.meta.changes) return c.json({ error: "senha_invalida", msg: "Senha inválida ou já usada. Peça uma nova ao gestor." }, 401);
  const stmts: D1PreparedStatement[] = [];
  if (novo) {
    const irmao = await c.env.DB.prepare("SELECT parte FROM pedido_itens WHERE pedido_id=? AND COALESCE(kit,0)=0 LIMIT 1").bind(pid || id).first<{ parte: string | null }>();
    for (const [linhaId, ped] of pid ? [[item.id, id], [crypto.randomUUID(), pid]] : [[item.id, id]])
      stmts.push(c.env.DB.prepare("INSERT INTO pedido_itens (id, pedido_id, produto, ref, cor_grade, tamanho, erp_tamanho, cod_cor, qtd, parte, kit, valor_unit) VALUES (?,?,?,?,?,?,?,?,?,?,0,?)")
        .bind(linhaId, ped, item.produto, item.ref, item.cor_grade, item.tamanho, item.erp_tamanho || null, item.cod_cor ?? null, alvoQtd, irmao?.parte || "unico", item.valor_unit));
  } else stmts.push(alvoQtd === 0
    ? c.env.DB.prepare("DELETE FROM pedido_itens WHERE id=? AND pedido_id=? AND qtd=?").bind(itemId, id, item.qtd)
    : c.env.DB.prepare("UPDATE pedido_itens SET qtd=? WHERE id=? AND pedido_id=? AND qtd=?").bind(alvoQtd, itemId, id, item.qtd));
  if (itemProd) stmts.push(alvoQtd === 0
    ? c.env.DB.prepare("DELETE FROM pedido_itens WHERE id=? AND pedido_id=? AND qtd=?").bind(itemProd.id, pid, itemProd.qtd)
    : c.env.DB.prepare("UPDATE pedido_itens SET qtd=? WHERE id=? AND pedido_id=? AND qtd=?").bind(alvoQtd, itemProd.id, pid, itemProd.qtd));
  for (const p of remover) {
    stmts.push(c.env.DB.prepare("INSERT OR IGNORE INTO peca_codigo_anulado (codigo, pedido_id, troca_id, produto, ref, cor, tamanho, tipo, etiqueta, separado_em, anulado_por, componente_ref) VALUES (?,?,NULL,?,?,?,?,?,?,?,?,?)")
      .bind(p.codigo, pid, p.produto, p.ref, p.cor, p.tamanho, p.tipo, p.etiqueta, p.separado_em, k.u.nome, p.componente_ref));
    stmts.push(c.env.DB.prepare("DELETE FROM peca_codigo WHERE codigo=? AND pedido_id=? AND bipado_em IS NULL AND separado_em IS NULL").bind(p.codigo, pid));
  }
  const codigosNovos: string[] = [];
  let pn = maxPeca, sq = maxSeq;
  for (const u of novas) {
    const codigo = pref + "-" + String(++pn).padStart(3, "0");
    codigosNovos.push(codigo);
    stmts.push(c.env.DB.prepare("INSERT INTO peca_codigo (codigo, pedido_id, seq, produto, ref, cor, tamanho, tipo, kit, nivel, grupo, componente_ref, componente_nome) VALUES (?,?,?,?,?,?,?,?,0,'peca',NULL,?,?)")
      .bind(codigo, pid, ++sq, u.produto, u.ref, u.cor, u.tamanho, u.tipo, u.componente_ref || null, u.componente_nome || null));
  }
  if (setorAlvo) {
    stmts.push(c.env.DB.prepare("UPDATE producao SET pecas = pecas + ? WHERE pedido_id=? AND parte=?").bind(delta, pid, prods[0].parte));
    if (pp.length) {
      stmts.push(c.env.DB.prepare("UPDATE producao_pecas SET pecas = pecas + ?, atualizado_em=datetime('now') WHERE pedido_id=? AND parte=? AND setor=?").bind(delta, pid, setorAlvo.parte, setorAlvo.setor));
      stmts.push(c.env.DB.prepare("DELETE FROM producao_pecas WHERE pedido_id=? AND parte=? AND setor=? AND pecas<=0 AND (SELECT COUNT(*) FROM producao_pecas WHERE pedido_id=?)>1").bind(pid, setorAlvo.parte, setorAlvo.setor, pid));
    }
  }
  if (item.valor_unit != null) stmts.push(c.env.DB.prepare("UPDATE pedidos SET valor_total = ROUND(COALESCE(valor_total,0) + ?, 2) WHERE id=? AND valor_total IS NOT NULL").bind(delta * Number(item.valor_unit), id));
  if (pid && item.valor_unit != null) stmts.push(c.env.DB.prepare("UPDATE pedidos SET valor_total = ROUND(COALESCE(valor_total,0) + ?, 2) WHERE id=? AND valor_total IS NOT NULL").bind(delta * Number(item.valor_unit), pid));
  try { await c.env.DB.batch(stmts); }
  catch {
    await c.env.DB.prepare("UPDATE pedido_senha_temp SET usada_em=NULL, usada_por=NULL WHERE id=?").bind(row.id).run().catch(() => {});
    return c.json({ error: "falha", msg: "Não consegui gravar o ajuste. Nada foi alterado e a senha continua valendo." }, 500);
  }
  if (novo && pid) await atualizarPecasDosCards(c.env, pid).catch(() => {});
  const nome = [item.produto, item.cor_grade].filter(Boolean).join(" · ");
  await registrar(c.env, id, "ajuste_pecas", (delta > 0 ? "Peças incluídas" : "Peças retiradas") + " (" + nome + "): " + item.qtd + " para " + alvoQtd + (setorAlvo ? " no setor " + setorAlvo.setor : "") + ". Motivo: " + motivo + "." + (codigosNovos.length ? " Códigos novos: " + codigosNovos.join(", ") + "." : "") + (remover.length ? " Códigos anulados: " + remover.map((x) => x.codigo).join(", ") + "." : "") + " Senha gerada por " + (row.gerada_por || "—") + ".", k.u.nome, String(item.qtd), String(alvoQtd));
  if (pid && pid !== id) await registrar(c.env, pid, "ajuste_pecas", (delta > 0 ? "Peças incluídas" : "Peças retiradas") + " (" + nome + "): " + item.qtd + " para " + alvoQtd + ". Motivo: " + motivo + ". Senha gerada por " + (row.gerada_por || "—") + ".", k.u.nome, String(item.qtd), String(alvoQtd)).catch(() => {});
  return c.json({ ok: true, codigos_novos: codigosNovos, codigos_anulados: remover.map((x) => x.codigo) });
});
// LEMBRETES do pedido (nunca bloqueiam nada). Quem tem a função "gerenciar lembretes" cria, edita, conclui, reabre e cancela.
const LEMB_PRIOR = ["baixa", "normal", "alta"];
integracao.get("/loja-lembretes-usuarios", async (c) => {
  const k = await capacidades(c);
  if (!k) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  const { results } = await c.env.DB.prepare("SELECT nome FROM usuarios WHERE COALESCE(bloqueado,0)=0 AND COALESCE(ia,0)=0 AND usuario <> 'setup' ORDER BY nome").all<{ nome: string }>();
  return c.json({ usuarios: (results || []).map((r) => r.nome), eu: k.u.nome });
});
integracao.post("/loja-pedidos/:id/lembretes", async (c) => {
  const k = await capacidades(c);
  if (!k) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!k.cap.lembretes) return c.json({ error: "sem_permissao", msg: "Você não tem permissão para gerenciar lembretes." }, 403);
  const id = c.req.param("id");
  const b = await c.req.json<{ titulo?: string; descricao?: string; vence_em?: string; responsavel?: string; prioridade?: string }>().catch(() => ({} as Record<string, string>));
  const titulo = String(b.titulo || "").trim().slice(0, 120);
  const venceEm = String(b.vence_em || "").trim();
  if (titulo.length < 2) return c.json({ error: "titulo", msg: "Escreva o título do lembrete." }, 400);
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}(:[0-9]{2})?$/.test(venceEm)) return c.json({ error: "data", msg: "Informe a data e a hora do lembrete." }, 400);
  if (!(await c.env.DB.prepare("SELECT 1 AS x FROM pedidos WHERE id=? AND canal='loja_b2b'").bind(id).first())) return c.json({ error: "nao_encontrado", msg: "Pedido não encontrado." }, 404);
  const lid = crypto.randomUUID();
  await c.env.DB.prepare("INSERT INTO pedido_lembretes (id, pedido_id, titulo, descricao, vence_em, responsavel, prioridade, criado_por) VALUES (?,?,?,?,?,?,?,?)")
    .bind(lid, id, titulo, String(b.descricao || "").trim().slice(0, 500) || null, venceEm.length === 16 ? venceEm + ":00" : venceEm, String(b.responsavel || k.u.nome).trim(), LEMB_PRIOR.includes(String(b.prioridade)) ? String(b.prioridade) : "normal", k.u.nome).run();
  return c.json({ ok: true, id: lid });
});
integracao.patch("/loja-lembretes/:lid", async (c) => {
  const k = await capacidades(c);
  if (!k) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!k.cap.lembretes) return c.json({ error: "sem_permissao", msg: "Você não tem permissão para gerenciar lembretes." }, 403);
  const lid = c.req.param("lid");
  const b = await c.req.json<{ acao?: string; titulo?: string; descricao?: string; vence_em?: string; responsavel?: string; prioridade?: string }>().catch(() => ({} as Record<string, string>));
  const l = await c.env.DB.prepare("SELECT id, situacao FROM pedido_lembretes WHERE id=?").bind(lid).first<{ id: string; situacao: string }>();
  if (!l) return c.json({ error: "nao_encontrado", msg: "Lembrete não encontrado." }, 404);
  if (b.acao === "concluir") await c.env.DB.prepare("UPDATE pedido_lembretes SET situacao='concluido', concluido_em=datetime('now'), concluido_por=? WHERE id=?").bind(k.u.nome, lid).run();
  else if (b.acao === "cancelar") await c.env.DB.prepare("UPDATE pedido_lembretes SET situacao='cancelado', concluido_em=datetime('now'), concluido_por=? WHERE id=?").bind(k.u.nome, lid).run();
  else if (b.acao === "reabrir") await c.env.DB.prepare("UPDATE pedido_lembretes SET situacao='pendente', concluido_em=NULL, concluido_por=NULL, avisado_em=NULL WHERE id=?").bind(lid).run();
  else {
    const venceEm = String(b.vence_em || "").trim();
    if (venceEm && !/^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}(:[0-9]{2})?$/.test(venceEm)) return c.json({ error: "data", msg: "Data ou hora inválida." }, 400);
    await c.env.DB.prepare("UPDATE pedido_lembretes SET titulo=COALESCE(NULLIF(?,''),titulo), descricao=COALESCE(?,descricao), vence_em=COALESCE(NULLIF(?,''),vence_em), responsavel=COALESCE(NULLIF(?,''),responsavel), prioridade=COALESCE(NULLIF(?,''),prioridade), avisado_em=CASE WHEN ? <> '' THEN NULL ELSE avisado_em END WHERE id=?")
      .bind(String(b.titulo || "").trim().slice(0, 120), b.descricao == null ? null : String(b.descricao).slice(0, 500), venceEm.length === 16 ? venceEm + ":00" : venceEm, String(b.responsavel || "").trim(), LEMB_PRIOR.includes(String(b.prioridade)) ? String(b.prioridade) : "", venceEm, lid).run();
  }
  return c.json({ ok: true });
});
// APROVAR manualmente um pedido da loja que ficou travado (ex.: o Syntech não devolveu a
// aprovação, ou é um pedido de teste). Marca aprovado_erp_em → o status do cliente vira
// "Confirmado". MANTÉM a reserva (as peças continuam comprometidas com o pedido). NÃO mexe no
// Syntech. É o par do "Cancelar" (DELETE), pra o gestor destravar o pedido pelo nosso lado.
integracao.post("/loja-pedidos/:id/aprovar-manual", async (c) => {
  const g = await exigirFuncao(c, "relatorios"); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const ped = await c.env.DB.prepare("SELECT COALESCE(erp_sync_status,'') AS s FROM pedidos WHERE id=? AND canal='loja_b2b' LIMIT 1").bind(id).first<{ s: string }>().catch(() => null);
  if (!ped) return c.json({ error: "nao_encontrado" }, 404);
  await c.env.DB.prepare("UPDATE pedidos SET aprovado_erp_em=COALESCE(aprovado_erp_em, datetime('now')) WHERE id=? AND canal='loja_b2b'").bind(id).run();
  return c.json({ ok: true });
});
// Excluir TODOS os pedidos da loja (limpeza geral de testes).
integracao.post("/loja-pedidos/limpar-todos", async (c) => {
  const g = await exigirFuncao(c, "relatorios"); if ("erro" in g) return g.erro;
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM erp_reserva WHERE pedido_id IN (SELECT id FROM pedidos WHERE canal='loja_b2b')"),
    c.env.DB.prepare("DELETE FROM pedido_itens WHERE pedido_id IN (SELECT id FROM pedidos WHERE canal='loja_b2b')"),
    c.env.DB.prepare("DELETE FROM pedidos WHERE canal='loja_b2b'"),
  ]);
  return c.json({ ok: true });
});
integracao.post("/loja-config", async (c) => {
  const g = await exigirFuncao(c, "relatorios"); if ("erro" in g) return g.erro;
  const b = await c.req.json().catch(() => ({})) as { modo?: string };
  const modo = b.modo === "on" || b.modo === "off" || b.modo === "teste" ? b.modo : null;
  if (!modo) return c.json({ error: "modo_invalido" }, 400);
  await c.env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES ('loja_erp_envio', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')").bind(modo).run();
  return c.json({ ok: true, modo });
});

// TESTE DE CONEXÃO com o Firebase do site. Lê catalogo/main e devolve os campos
// do topo (sem expor conteúdo sensível) — serve pra validar a chave FIREBASE_SA.
integracao.get("/site/firebase-check", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  try {
    const main = await lerDocumento(c.env, "catalogo/main");
    if (!main) return c.json({ ok: true, existe_main: false });
    const prods = Array.isArray((main as { produtos?: unknown[] }).produtos) ? (main as { produtos: unknown[] }).produtos.length : 0;
    return c.json({ ok: true, existe_main: true, campos: Object.keys(main), produtos_no_main: prods });
  } catch (e) {
    return c.json({ ok: false, erro: (e as Error).message }, 200);
  }
});

// INSPECIONA a estrutura do catálogo real do site (catalogo/main) — só leitura.
// Mostra os campos do topo, nº de produtos (inclusive edição limitada) e uma
// amostra com os códigos/preços por tamanho (cod, id_tamanho, sul, norte). Serve
// pra eu entender como casar os preços do ERP sem mudar o layout. Token ou sessão.
integracao.get("/site/inspecionar", async (c) => {
  const recebido = (c.req.header("X-Integracao-Token") || c.req.query("token") || "").trim();
  if (!tokenPonteOk(c.env, recebido)) { const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro; }
  const alvo = c.req.query("alvo") === "teste" ? "teste" : "main";
  try {
    const doc = (await lerDocumento(c.env, "catalogo/" + alvo)) as Record<string, unknown> | null;
    if (!doc) return c.json({ existe: false, alvo });
    type Linha = { cod?: unknown; id_tamanho?: unknown; sul?: unknown; norte?: unknown };
    type Grupo = { titulo?: unknown; linhas?: Linha[] };
    type Prod = { id?: unknown; nome?: unknown; linha?: unknown; pronta_entrega?: unknown; grupos?: Grupo[] };
    const prods = Array.isArray(doc.produtos) ? (doc.produtos as Prod[]) : [];
    const elRaw = doc.edicao_limitada as { produtos?: unknown } | undefined;
    const el = elRaw && Array.isArray(elRaw.produtos) ? (elRaw.produtos as Prod[]) : [];
    const amostraProd = (p: Prod) => ({
      id: p?.id, nome: p?.nome, linha: p?.linha, pronta_entrega: p?.pronta_entrega,
      grupos: Array.isArray(p?.grupos) ? p.grupos.map((g) => ({
        titulo: g?.titulo,
        linhas: Array.isArray(g?.linhas) ? g.linhas.slice(0, 3).map((l) => ({ cod: l?.cod, id_tamanho: l?.id_tamanho, sul: l?.sul, norte: l?.norte })) : [],
      })) : [],
    });
    return c.json({
      existe: true, alvo, _origem_erp: doc._origem_erp === true,
      campos_topo: Object.keys(doc),
      total_produtos: prods.length,
      total_edicao_limitada: el.length,
      amostra_produtos: prods.slice(0, 3).map(amostraProd),
      amostra_edicao_limitada: el.slice(0, 2).map(amostraProd),
      banco_tamanhos: Array.isArray(doc.banco_tamanhos) ? (doc.banco_tamanhos as unknown[]).slice(0, 12) : null,
    });
  } catch (e) { return c.json({ erro: (e as Error).message }, 200); }
});

// PUBLICA o catálogo do ERP no Firebase do site. alvo=teste (padrão, cliente não
// vê) ou alvo=main (vai pro ar). Lê o catalogo/main atual pra preservar os campos
// editoriais (capa, representantes, textos…) e só troca produtos/cores/tamanhos.
integracao.post("/site/publicar", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const alvo = c.req.query("alvo") === "main" ? "main" : "teste";
  try {
    const doc = await gerarDocSite(c.env);
    await gravarDocumento(c.env, "catalogo/" + alvo, doc);
    return c.json({ ok: true, alvo, resumo: doc._resumo });
  } catch (e) {
    return c.json({ ok: false, alvo, erro: (e as Error).message }, 200);
  }
});

// PRÉVIA no LAYOUT COMPLETO do site (index.html, com "Montar pedido"). O servidor
// lê a ÁREA DE TESTE (catalogo/teste) pela chave de serviço e injeta na página
// (window.__PREVIEW_DATA__) — não depende das regras do Firebase nem toca no site
// no ar. Entra em modo visualização, sem login. Abra sem precisar de senha.
integracao.get("/site-teste", async (c) => {
  const g = await soMasterCatalogo(c); if ("erro" in g) return g.erro;
  // Catálogo montado AO VIVO 100% do ERP (não lê o catálogo antigo de produtos).
  // Usa só o layout do site. Sempre fresco — reflete o Syntech na hora.
  let data: Record<string, unknown> = {};
  try { data = await gerarDocSite(c.env); }
  catch (e) { return new Response("Não consegui montar o catálogo do ERP:\n\n" + (e as Error).message, { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" } }); }
  // Diagnóstico: ?debug=1 mostra o que foi gerado (origem, contagens, amostras por seção).
  if (c.req.query("debug") === "1") {
    type P = { nome?: string; linha?: string; pronta_entrega?: boolean; grupos?: { linhas?: { sul?: number }[] }[] };
    const resumo = (p: P) => ({ nome: p.nome, linha: p.linha, pe: p.pronta_entrega === true, menor_preco: p.grupos?.[0]?.linhas?.[0]?.sul });
    const ps = Array.isArray((data as { produtos?: unknown[] }).produtos) ? (data as { produtos: P[] }).produtos : [];
    const el = (((data as { edicao_limitada?: { produtos?: unknown[] } }).edicao_limitada) || {}).produtos;
    const elArr = Array.isArray(el) ? (el as P[]) : [];
    return c.json({
      origem_erp: (data as { _origem_erp?: boolean })._origem_erp === true,
      resumo: (data as { _resumo?: unknown })._resumo,
      total_produtos: ps.length,
      total_edicao_limitada: elArr.length,
      amostra_produtos: ps.slice(0, 8).map(resumo),
      amostra_edicao_limitada: elArr.slice(0, 8).map(resumo),
    });
  }
  // Blindagem: o site faz Object.keys(produto.blocos); garante que todo produto
  // (inclusive os de Edição Limitada) tenha os campos que ele espera.
  const blindar = (p: Record<string, unknown>) => {
    if (p && typeof p === "object") {
      if (p.blocos == null || typeof p.blocos !== "object") p.blocos = {};
      if (p.video == null) p.video = "";
      if (!Array.isArray(p.cores)) p.cores = [];
      if (!Array.isArray(p.grupos)) p.grupos = [];
    }
  };
  const prods = Array.isArray((data as { produtos?: unknown[] }).produtos) ? (data as { produtos: Record<string, unknown>[] }).produtos : [];
  for (const p of prods) blindar(p);
  const elp = ((data as { edicao_limitada?: { produtos?: unknown[] } }).edicao_limitada || {}).produtos;
  if (Array.isArray(elp)) for (const p of elp as Record<string, unknown>[]) blindar(p);
  const json = JSON.stringify(data).split("<").join("\\u003c").split("\u2028").join("\\u2028").split("\u2029").join("\\u2029");
  // Diagnóstico no TÍTULO da aba: se a injeção funcionar, o título começa com
  // "PREVIEW_OK:<n> prods". Se der erro de execução, "PREVIEW_ERRO: ...". Se o
  // título continuar o normal do site, o <script> injetado teve erro de sintaxe.
  const inject = `<script>try{window.__PREVIEW_DATA__=${json};try{document.title="PREVIEW_OK:"+((window.__PREVIEW_DATA__&&window.__PREVIEW_DATA__.produtos||[]).length)+" prods";}catch(_e){}}catch(e){try{document.title="PREVIEW_ERRO: "+(e&&e.message||e);}catch(_e){}}</script>`;
  const html = SITE_FULL_HTML.includes("</head>") ? SITE_FULL_HTML.replace("</head>", inject + "</head>") : inject + SITE_FULL_HTML;
  return new Response(html, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
});

// PRÉVIA VISUAL: serve o HTML do site REAL (catalogo-online) com os produtos do
// ERP injetados. NÃO toca no site que está no ar (catalogo/main no Firebase) —
// os dados são embutidos na página (window.__PREVIEW_DATA__), sem ler/gravar o
// Firebase. Serve só pra ver o visual com os dados reais.
integracao.get("/catalogo-preview", async (c) => {
  const g = await soMasterCatalogo(c); if ("erro" in g) return g.erro;
  const cat = await gerarCatalogoSite(c.env);
  const data = {
    produtos: cat.produtos,
    banco_cores: cat.banco_cores,
    banco_tamanhos: cat.banco_tamanhos,
    estoque: cat.estoque,
    capa: null,
    representantes: [],
    popup_promo: null,
    edicao_limitada: {},
    linhas_ocultas: {},
    atualizado_em: Date.now(),
  };
  // Escapa "<" (evita fechar o <script> sem querer) e os separadores de linha
  // U+2028/U+2029 (válidos em JSON, inválidos em string JS). Sem regex literal
  // pra não confundir o empacotador.
  const json = JSON.stringify(data)
    .split("<").join("\\u003c")
    .split(" ").join("\\u2028")
    .split(" ").join("\\u2029");
  const inject = `<script>window.__PREVIEW_DATA__=${json};</script>`;
  const html = SITE_ONLINE_HTML.includes("</head>")
    ? SITE_ONLINE_HTML.replace("</head>", inject + "</head>")
    : inject + SITE_ONLINE_HTML;
  return new Response(html, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
});

// ── CATÁLOGO DE PRODUTOS (espelho do ERP) ────────────────────────────────────────
// A ponte manda os produtos (nome, preços, grupo, classe, cores, tamanhos). Read-only.
// body: { itens: [{ ref, nome, unidade, classe, grupo, preco_atacado, preco_varejo,
//   preco_atacado_promo, preco_varejo_promo, estoque_geral, inativo, cores:[...], tamanhos:[...] }] }
// CONFERÊNCIA DE PRODUTOS (independe de data): a ponte manda TODOS os códigos que existem no Syntech; aqui comparamos
// com o espelho (erp_produtos) e devolvemos os que FALTAM — a ponte então lê só esses e envia. Assim produto novo
// chega mesmo se a data de alteração dele for vazia/antiga. Só LÊ e responde: não apaga nem altera nada
// (códigos "fantasmas" — que estão aqui e já não existem no Syntech — só são contados e mostrados).
integracao.post("/produtos-conferir", async (c) => {
  const recebido = (c.req.header("X-Integracao-Token") || "").trim();
  if (!tokenPonteOk(c.env, recebido)) return c.json({ error: "nao_autorizado" }, 401);
  const b = await c.req.json<{ codigos?: unknown[]; erro?: string; versao?: string }>().catch(() => ({} as { codigos?: unknown[]; erro?: string; versao?: string }));
  const codigos = (Array.isArray(b.codigos) ? b.codigos : []).map((x) => String(x ?? "").trim()).filter(Boolean);
  if (!codigos.length) return c.json({ error: "sem_codigos" }, 400);
  const nossos = (await c.env.DB.prepare("SELECT ref FROM erp_produtos").all<{ ref: string }>()).results || [];
  const nossosSet = new Set(nossos.map((r) => String(r.ref || "").trim().toLowerCase()));
  const deles = new Set(codigos.map((x) => x.toLowerCase()));
  const faltando = codigos.filter((x) => !nossosSet.has(x.toLowerCase())).slice(0, 400);
  const fantasmas = nossos.map((r) => String(r.ref || "").trim()).filter((r) => r && !deles.has(r.toLowerCase()));
  // Produto APAGADO no Syntech: não some do banco (nada é excluído), mas é marcado INATIVO no espelho para sair do catálogo e da Gestão.
  // Trava: só com poucos casos e com a lista do Syntech parecida com a nossa (uma leitura ruim nunca esconde tudo). Reversível: se
  // o código voltar ao Syntech, a ponte o regrava com o estado de lá.
  let inativados = 0;
  // Limite: até 20 códigos (qualquer leitura), OU até 8% do espelho quando a lista do Syntech cobre pelo menos 90% dele (exclusão em lote de kits
  // passava de 20 e nunca era inativada). Uma leitura parcial/ruim (lista muito menor que a nossa) continua não inativando nada.
  const limiteFant = codigos.length >= nossos.length * 0.9 ? Math.max(20, Math.floor(nossos.length * 0.08)) : 20;
  if (fantasmas.length && fantasmas.length <= limiteFant && codigos.length >= nossos.length * 0.5) {
    const brutos = nossos.map((r) => String(r.ref || "")).filter((r) => r.trim() && !deles.has(r.trim().toLowerCase()));
    const res = await c.env.DB.batch(brutos.map((r) => c.env.DB.prepare("UPDATE erp_produtos SET inativo=1 WHERE ref=? AND COALESCE(inativo,0)=0").bind(r)));
    inativados = res.reduce((a, x) => a + (x.meta?.changes ?? 0), 0);
  }
  const status = { quando: new Date().toISOString(), versao: String(b.versao || ""), total_syntech: codigos.length, total_nosso: nossos.length, faltando: faltando.slice(0, 50), n_faltando: faltando.length, fantasmas: fantasmas.slice(0, 20), n_fantasmas: fantasmas.length, inativados, erro: String(b.erro || "").slice(0, 200) };
  await c.env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES ('ponte_produtos_conferencia', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')").bind(JSON.stringify(status)).run();
  return c.json({ ok: true, faltando });
});

integracao.post("/produtos", async (c) => {
  const recebido = (c.req.header("X-Integracao-Token") || "").trim();
  if (!tokenPonteOk(c.env, recebido)) return c.json({ error: "nao_autorizado" }, 401);

  type ProdIn = {
    ref?: string; nome?: string; unidade?: string; classe?: string; grupo?: string;
    preco_atacado?: number | string; preco_varejo?: number | string;
    preco_atacado_promo?: number | string; preco_varejo_promo?: number | string;
    desconto_pct?: number | string;
    estoque_geral?: number | string; inativo?: number | string | boolean;
    cores?: unknown; tamanhos?: unknown; data_alt_reg?: string;
    composicao?: string; tipo_composicao?: string; fios?: unknown; tem_compos?: number | boolean;
  };
  const b = await c.req.json<{ itens?: ProdIn[] }>().catch(() => ({} as { itens?: ProdIn[] }));
  const itens: ProdIn[] = Array.isArray(b.itens) ? b.itens : [];
  if (!itens.length) return c.json({ error: "sem_itens" }, 400);

  const numOrNull = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
  const stmts = itens.filter((it) => str(it.ref)).map((it) =>
    c.env.DB.prepare(
      `INSERT INTO erp_produtos (ref, nome, unidade, classe, grupo, preco_atacado, preco_varejo, preco_atacado_promo, preco_varejo_promo, desconto_pct, estoque_geral, inativo, cores, tamanhos, data_alt_reg, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(ref) DO UPDATE SET nome=excluded.nome, unidade=excluded.unidade, classe=excluded.classe, grupo=excluded.grupo,
         preco_atacado=excluded.preco_atacado, preco_varejo=excluded.preco_varejo,
         preco_atacado_promo=excluded.preco_atacado_promo, preco_varejo_promo=excluded.preco_varejo_promo,
         desconto_pct=excluded.desconto_pct,
         estoque_geral=excluded.estoque_geral, inativo=excluded.inativo, cores=excluded.cores,
         tamanhos=excluded.tamanhos, data_alt_reg=excluded.data_alt_reg, atualizado_em=datetime('now')`
    ).bind(
      str(it.ref), str(it.nome), str(it.unidade), str(it.classe), str(it.grupo),
      numOrNull(it.preco_atacado), numOrNull(it.preco_varejo), numOrNull(it.preco_atacado_promo), numOrNull(it.preco_varejo_promo),
      Math.max(0, Number(it.desconto_pct) || 0),
      numOrNull(it.estoque_geral), (it.inativo === 1 || it.inativo === "1" || it.inativo === true || it.inativo === "S") ? 1 : 0,
      JSON.stringify(Array.isArray(it.cores) ? it.cores : []), JSON.stringify(Array.isArray(it.tamanhos) ? it.tamanhos : []),
      str(it.data_alt_reg)
    )
  );
  // Composição/fio vindos do Syntech (ponte nova): só grava quando a ponte avisa (tem_compos) — ponte antiga não apaga nada.
  for (const it of itens) {
    if (!str(it.ref) || !it.tem_compos) continue;
    const fios = Array.isArray(it.fios) ? it.fios : [];
    stmts.push(c.env.DB.prepare("UPDATE erp_produtos SET composicao=?, composicao_tipo=?, fios=?, compos_em=datetime('now') WHERE ref=?")
      .bind(str(it.composicao), str(it.tipo_composicao), JSON.stringify(fios), str(it.ref)));
  }
  await c.env.DB.batch(stmts);
  return c.json({ ok: true, n: stmts.length });
});

// RESUMO da composição/fio que a ponte trouxe do Syntech (SÓ LEITURA): quantos produtos têm, quais composições existem,
// quais fios (código/nome) e a lista dos que ainda estão sem composição. Base do filtro "sem composição".
integracao.get("/composicao-resumo", async (c) => {
  const g = await exigirAlgumaPagina(c, ["catalogo", "produtos", "comercial", "pedidos", "atendimento"]); if ("erro" in g) return g.erro;
  const db = c.env.DB;
  const um = async (sql: string) => (await db.prepare(sql).first<Record<string, number | string | null>>().catch(() => null)) || {};
  const tot = await um("SELECT COUNT(*) AS n, SUM(CASE WHEN COALESCE(composicao,'')<>'' THEN 1 ELSE 0 END) AS com, SUM(CASE WHEN compos_em IS NOT NULL THEN 1 ELSE 0 END) AS lidos, MAX(compos_em) AS ultima FROM erp_produtos WHERE COALESCE(inativo,0)=0");
  const { results: dist } = await db.prepare("SELECT composicao, COUNT(*) AS n FROM erp_produtos WHERE COALESCE(inativo,0)=0 AND COALESCE(composicao,'')<>'' GROUP BY composicao ORDER BY n DESC LIMIT 40").all().catch(() => ({ results: [] }));
  const { results: fioRows } = await db.prepare("SELECT fios FROM erp_produtos WHERE COALESCE(inativo,0)=0 AND COALESCE(fios,'') NOT IN ('','[]')").all<{ fios: string }>().catch(() => ({ results: [] as { fios: string }[] }));
  const fiosMap = new Map<string, { cod: string; nome: string; n: number; percs: Set<number> }>();
  for (const r of fioRows || []) {
    let arr: { cod?: string; nome?: string; perc?: number }[] = [];
    try { arr = JSON.parse(r.fios); } catch { /* ignora */ }
    for (const f of arr) { const k = String(f.cod || "") + "|" + String(f.nome || ""); const e = fiosMap.get(k) || { cod: String(f.cod || ""), nome: String(f.nome || ""), n: 0, percs: new Set<number>() }; e.n++; e.percs.add(Number(f.perc) || 0); fiosMap.set(k, e); }
  }
  const { results: sem } = await db.prepare("SELECT ref, nome, grupo, CASE WHEN compos_em IS NULL THEN 0 ELSE 1 END AS lido FROM erp_produtos WHERE COALESCE(inativo,0)=0 AND COALESCE(composicao,'')='' ORDER BY grupo, ref LIMIT 60").all().catch(() => ({ results: [] }));
  const { results: semPorGrupo } = await db.prepare("SELECT COALESCE(grupo,'') AS grupo, COUNT(*) AS n FROM erp_produtos WHERE COALESCE(inativo,0)=0 AND COALESCE(composicao,'')='' GROUP BY grupo ORDER BY n DESC").all().catch(() => ({ results: [] }));
  return c.json({ ativos: tot.n || 0, com_composicao: tot.com || 0, ja_lidos_da_ponte: tot.lidos || 0, ultima_leitura: tot.ultima || null,
    composicoes: dist, fios: [...fiosMap.values()].map((e) => ({ cod: e.cod, nome: e.nome, produtos: e.n, percentuais: [...e.percs] })),
    sem_composicao_por_grupo: semPorGrupo, sem_composicao_amostra: sem });
});

// LÊ o catálogo (pra exibir). Junta o saldo total (erp_estoque) e a base das fotos.
integracao.get("/produtos", async (c) => {
  // Catálogo de produtos: liberado pra quem tem o acesso ao catálogo (ou telas que já abriam).
  const g = await exigirAlgumaPagina(c, ["catalogo", "produtos", "comercial", "pedidos", "atendimento"]); if ("erro" in g) return g.erro;
  const busca = (c.req.query("busca") || "").trim().toLowerCase();
  const grupo = (c.req.query("grupo") || "").trim();
  let sql =
    `SELECT p.ref, p.nome, p.unidade, p.classe, p.grupo, p.preco_atacado, p.preco_varejo,
            p.preco_atacado_promo, p.preco_varejo_promo, p.estoque_geral, p.inativo, p.cores, p.tamanhos, p.atualizado_em,
            (SELECT COALESCE(SUM(e.saldo),0) FROM erp_estoque e WHERE e.ref = p.ref) AS saldo
       FROM erp_produtos p`;
  const cond: string[] = [], binds: unknown[] = [];
  if (busca) { cond.push("(lower(p.nome) LIKE ? OR lower(p.ref) LIKE ?)"); binds.push(`%${busca}%`, `%${busca}%`); }
  if (grupo) { cond.push("p.grupo = ?"); binds.push(grupo); }
  if (cond.length) sql += " WHERE " + cond.join(" AND ");
  sql += " ORDER BY p.inativo, p.nome LIMIT 2000";
  const { results } = await c.env.DB.prepare(sql).bind(...binds).all();
  const fotos_base = (await c.env.DB.prepare("SELECT valor FROM config WHERE chave='erp_fotos_base'").first<{ valor: string | null }>().catch(() => null))?.valor || "";
  // grupos distintos (pro filtro)
  const { results: grupos } = await c.env.DB.prepare("SELECT DISTINCT grupo FROM erp_produtos WHERE grupo IS NOT NULL AND grupo <> '' ORDER BY grupo").all<{ grupo: string }>().catch(() => ({ results: [] as { grupo: string }[] }));
  return c.json({ fotos_base, grupos: (grupos || []).map((x) => x.grupo), itens: results || [] });
});

// ── RECUSAR: apaga o pedido do ERP (ex.: cancelado) ─────────────────────────────
integracao.post("/pendentes/:id/recusar", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  if (await c.env.DB.prepare("SELECT 1 AS x FROM pedidos WHERE id=? AND status IN ('aguardando_aprovacao','aguardando_explosao')").bind(id).first()) await stmtVoltaParaAprovacao(c.env, id).run();
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM pedido_itens WHERE pedido_id = ? AND (SELECT COALESCE(erp_integracao,0) FROM pedidos WHERE id = ?) = 1").bind(id, id),
    c.env.DB.prepare("DELETE FROM pedidos WHERE id = ? AND COALESCE(erp_integracao,0) = 1 AND status IN ('aguardando_aprovacao','aguardando_explosao')").bind(id),
  ]);
  return c.json({ ok: true });
});
