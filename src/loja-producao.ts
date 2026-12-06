// PRODUÇÃO ANTES DO SYNTECH (regra do André):
//   1. o PCP APROVA o pedido do catálogo → ele entra em "Conferência e produção" com número próprio (C1001…), sem Syntech;
//   2. quando TODAS as peças são bipadas na Expedição, o pedido é liberado para a ponte enviar ao Syntech;
//   3. o que volta do Syntech nunca vira produção de novo (o pedido já tem número de produção).
// Nada aqui escreve no Syntech: quem envia continua sendo a ponte, só o pedido novo.
import type { Env } from "./index";
import { consumoDosKits } from "./loja-estoque";
import { temReceita, exigeEtiqueta } from "./estoque-etiqueta";

const uid = () => crypto.randomUUID();
export const NUM_PRODUCAO = /^C\d+$/;

export async function proximoNumeroProducao(env: Env): Promise<string> {
  const r = await env.DB.prepare(
    "INSERT INTO config (chave, valor, atualizado_em) VALUES ('loja_numero_producao', '1001', datetime('now')) " +
    "ON CONFLICT(chave) DO UPDATE SET valor = CAST(valor AS INTEGER) + 1, atualizado_em = datetime('now') RETURNING valor"
  ).first<{ valor: string | number }>();
  return "C" + String(r?.valor ?? Date.now()).replace(/\.0$/, "");
}

// Cria o registro de conferência/produção a partir do pedido do catálogo. KT/ED → separação; demais → tecelagem.
// O nome de cada item é o do CÓDIGO no Syntech (como nos outros pedidos): é dele que a ficha da tecelagem tira o tipo da peça.
export async function stmtsProducaoDaLoja(env: Env, lojaId: string, numero: string): Promise<D1PreparedStatement[] | null> {
  const p = await env.DB.prepare("SELECT COALESCE(cliente_nome,'') AS cliente_nome, COALESCE(vendedor,'') AS vendedor, data_pedido, data_entrega, observacao FROM pedidos WHERE id=? AND canal='loja_b2b'")
    .bind(lojaId).first<{ cliente_nome: string; vendedor: string; data_pedido: string | null; data_entrega: string | null; observacao: string | null }>();
  if (!p) return null;
  const itens = (await env.DB.prepare("SELECT COALESCE((SELECT NULLIF(TRIM(e.nome),'') FROM erp_produtos e WHERE e.ref=pedido_itens.ref LIMIT 1), produto) AS produto, ref, cor_grade, tamanho, erp_tamanho, qtd, COALESCE(kit,0) AS kit, cod_cor, COALESCE(valor_unit,0) AS valor_unit FROM pedido_itens WHERE pedido_id=? ORDER BY rowid")
    .bind(lojaId).all<{ produto: string | null; ref: string | null; cor_grade: string | null; tamanho: string | null; erp_tamanho: string | null; qtd: number | null; kit: number; cod_cor: number | null; valor_unit: number | null }>()).results || [];
  if (!itens.length) return null;
  const id = uid();
  const stmts: D1PreparedStatement[] = [
    env.DB.prepare("INSERT INTO pedidos (id, numero_erp, cliente_nome, vendedor, tipo, data_pedido, data_entrega, observacao, status, erp_integracao, reposicao, bloqueado, created_at) VALUES (?,?,?,?, 'pedido', ?, ?, ?, 'aguardando_aprovacao', 1, 0, 0, datetime('now'))")
      .bind(id, numero, p.cliente_nome, p.vendedor, p.data_pedido, p.data_entrega, p.observacao),
  ];
  const kits = await consumoDosKits(env); // código de KIT (QC/KC/MC…) tem receita: sai do estoque, nunca é tecido
  for (const it of itens) {
    const sigla = String(it.ref || "").trim().toUpperCase();
    const separar = Number(it.kit) === 1 || sigla.startsWith("KT") || sigla.startsWith("ED") || temReceita(kits, sigla);
    stmts.push(env.DB.prepare("INSERT INTO pedido_itens (id, pedido_id, produto, ref, cor_grade, tamanho, erp_tamanho, qtd, kit, cod_cor, valor_unit, parte) VALUES (?,?,?,?,?,?,?,?,?,?,?, 'unico')")
      .bind(uid(), id, it.produto, it.ref, it.cor_grade, it.tamanho, it.erp_tamanho, it.qtd, separar ? 1 : 0, it.cod_cor, Number(it.valor_unit) || 0));
  }
  return stmts;
}

// O PCP recusou/excluiu o pedido na conferência: o pedido do catálogo volta para "Aguardando aprovação".
export function stmtVoltaParaAprovacao(env: Env, pedidoProducaoId: string) {
  return env.DB.prepare(
    "UPDATE pedidos SET producao_numero=NULL, producao_aprovada_em=NULL, aprovado_erp_em=NULL, erp_sync_status=CASE WHEN erp_sync_status='producao' THEN 'pendente' ELSE erp_sync_status END, erp_liberado=0 " +
    "WHERE canal='loja_b2b' AND producao_numero IS NOT NULL AND producao_numero = (SELECT numero_erp FROM pedidos WHERE id=? AND COALESCE(erp_integracao,0)=1)"
  ).bind(pedidoProducaoId);
}

async function tudoBipado(env: Env, pedidoId: string): Promise<boolean> {
  const r = await env.DB.prepare(
    "SELECT SUM(CASE WHEN nivel='peca' THEN 1 ELSE 0 END) AS pecas, SUM(CASE WHEN nivel='peca' AND bipado_em IS NULL THEN 1 ELSE 0 END) AS falta, " +
    "SUM(CASE WHEN nivel='kit' OR (nivel='peca' AND grupo IS NULL) THEN 1 ELSE 0 END) AS sep, SUM(CASE WHEN (nivel='kit' OR (nivel='peca' AND grupo IS NULL)) AND separado_em IS NULL THEN 1 ELSE 0 END) AS faltaSep " +
    "FROM peca_codigo WHERE pedido_id=?"
  ).bind(pedidoId).first<{ pecas: number; falta: number; sep: number; faltaSep: number }>();
  if (Number(r?.pecas) > 0 && Number(r?.falta) === 0) return true;
  if (await exigeEtiqueta(env)) return false; // com a etiqueta obrigatória, só vai ao Syntech depois da Expedição
  // pedido só de estoque (kit/ED): a conferência dele é a da Separação
  const normal = await env.DB.prepare("SELECT 1 AS x FROM pedido_itens WHERE pedido_id=? AND COALESCE(kit,0)=0 LIMIT 1").bind(pedidoId).first();
  return !normal && Number(r?.sep) > 0 && Number(r?.faltaSep) === 0;
}

// Chamado quando a conferência de um pedido de produção avança. Libera para o Syntech os pedidos do catálogo cujas peças
// foram TODAS bipadas (vale também para pedidos juntados numa OP: cada peça guarda a origem).
export async function liberarNaExpedicao(env: Env, pedidoProducaoId: string): Promise<number> {
  const p = await env.DB.prepare("SELECT numero_erp FROM pedidos WHERE id=? AND COALESCE(erp_integracao,0)=1").bind(pedidoProducaoId).first<{ numero_erp: string | null }>();
  if (!p || !(await tudoBipado(env, pedidoProducaoId))) return 0;
  const origens = (await env.DB.prepare("SELECT DISTINCT origem FROM pedido_itens WHERE pedido_id=? AND COALESCE(origem,'')<>''").bind(pedidoProducaoId).all<{ origem: string }>()).results || [];
  const numeros = [...new Set([String(p.numero_erp || "").trim(), ...origens.map((o) => o.origem.trim())])].filter((n) => NUM_PRODUCAO.test(n));
  let liberados = 0;
  for (const num of numeros) {
    const loja = await env.DB.prepare("SELECT id, (SELECT COALESCE(SUM(qtd),0) FROM pedido_itens WHERE pedido_id=pedidos.id) AS q FROM pedidos WHERE canal='loja_b2b' AND producao_numero=? AND erp_sync_status='producao'")
      .bind(num).first<{ id: string; q: number }>();
    if (!loja) continue;
    const partes = (await env.DB.prepare(
      "SELECT id, numero_erp FROM pedidos x WHERE COALESCE(erp_integracao,0)=1 AND COALESCE(status,'')<>'excluido' AND (numero_erp=? OR EXISTS (SELECT 1 FROM pedido_itens i WHERE i.pedido_id=x.id AND i.origem=?))"
    ).bind(num, num).all<{ id: string; numero_erp: string }>()).results || [];
    let completo = partes.length > 0, qtd = 0;
    for (const x of partes) {
      if (!(await tudoBipado(env, x.id))) { completo = false; break; }
      const s = await env.DB.prepare("SELECT COALESCE(SUM(qtd),0) AS q FROM pedido_itens WHERE pedido_id=? AND (origem=? OR (COALESCE(origem,'')='' AND ?=?))")
        .bind(x.id, num, x.numero_erp, num).first<{ q: number }>();
      qtd += Number(s?.q || 0);
    }
    if (!completo) continue;
    if (qtd !== Number(loja.q)) { // o que foi conferido não bate com o pedido: não manda nada ao Syntech, um administrador decide
      await env.DB.prepare("UPDATE pedidos SET erp_sync_status='erro', erp_sync_erro=? WHERE id=? AND erp_sync_status='producao'")
        .bind(`Conferidas ${qtd} peças e o pedido tem ${loja.q}. Confira antes de enviar ao Syntech.`, loja.id).run();
      continue;
    }
    const r = await env.DB.prepare("UPDATE pedidos SET erp_sync_status='pendente', erp_liberado=1, erp_sync_erro=NULL WHERE id=? AND erp_sync_status='producao'").bind(loja.id).run();
    liberados += Number((r as { meta?: { changes?: number } })?.meta?.changes ?? 0);
  }
  return liberados;
}
