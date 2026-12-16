// ENTREGA PARCIAL (Expedição): despacha as peças JÁ BIPADAS de um pedido que ainda tem peças na produção.
// Cada entrega vira um cartão próprio "<pedido>~E<n>" no Fiscal e no Transporte. O resto do pedido segue normal
// e, no fim, a Expedição confere só o que faltava (as que já saíram continuam marcadas como bipadas).
import type { Env } from "./index";
import { registrar } from "./pedido-historico";

export type Quem = { id?: string | null; nome?: string | null };
export const ehEntrega = (id: string) => /~E\d+$/.test(id);
const partir = (id: string) => ({ pedido: id.replace(/~E\d+$/, ""), seq: Number(id.match(/~E(\d+)$/)?.[1] || 0) });
export class ErroParcial extends Error { constructor(public codigo: string, mensagem: string, public status = 409) { super(mensagem); } }

const nao = (codigo: string, msg: string, status = 409): never => { throw new ErroParcial(codigo, msg, status); };

/** Pedidos com peças na Revisão (ou já na Expedição) enquanto outra parte ainda está atrás, sem cartão na Expedição. */
export async function candidatos(env: Env) {
  const { results } = await env.DB.prepare(
    `SELECT p.id AS pedido_id, p.numero_erp, p.codigo_pai, p.cliente_nome, p.data_entrega,
            SUM(CASE WHEN f.setor IN ('revisao','expedicao') THEN f.pecas ELSE 0 END) AS prontas,
            SUM(f.pecas) AS total
       FROM producao_pecas f JOIN pedidos p ON p.id=f.pedido_id
      WHERE NOT EXISTS (SELECT 1 FROM expedicao e WHERE e.pedido_id=p.id) AND COALESCE(p.status,'')<>'excluido'
      GROUP BY p.id
     HAVING prontas > 0 AND prontas < total
      ORDER BY (p.data_entrega IS NULL), p.data_entrega`
  ).all();
  return results || [];
}

/** Põe o pedido na Expedição para conferir o que está pronto (não move peça nenhuma na produção). */
export async function abrir(env: Env, pedido_id: string, u: Quem) {
  const c = (await candidatos(env)).find((x) => (x as { pedido_id: string }).pedido_id === pedido_id) as { prontas: number; total: number } | undefined;
  if (!c) nao("sem_parcial", "Este pedido não tem peças prontas para envio parcial (ou já está na Expedição).");
  await env.DB.prepare("INSERT INTO expedicao (pedido_id) SELECT ?1 WHERE NOT EXISTS (SELECT 1 FROM expedicao WHERE pedido_id=?1)").bind(pedido_id).run();
  await registrar(env, pedido_id, "expedicao", `Envio parcial aberto na Expedição: ${c!.prontas} de ${c!.total} peças prontas na Revisão`, u.nome || null);
}

/** Como está o pedido para o envio parcial (a Revisão usa para avisar ou perguntar). */
export async function situacao(env: Env, pedido_id: string) {
  const r = await env.DB.prepare(
    `SELECT (SELECT COALESCE(SUM(pecas),0) FROM producao_pecas WHERE pedido_id=?1 AND setor IN ('revisao','expedicao')) AS prontas,
            (SELECT COALESCE(SUM(pecas),0) FROM producao_pecas WHERE pedido_id=?1) AS total,
            (SELECT COUNT(*) FROM entrega_parcial_peca WHERE pedido_id=?1) AS saiu,
            (SELECT COUNT(*) FROM expedicao WHERE pedido_id=?1) AS aberto`
  ).bind(pedido_id).first<{ prontas: number; total: number; saiu: number; aberto: number }>();
  return { prontas: Number(r?.prontas || 0), total: Number(r?.total || 0), saiu: Number(r?.saiu || 0), aberto: !!r?.aberto };
}

const SOLTAS = "pc.nivel='peca' AND pc.bipado_em IS NOT NULL AND NOT EXISTS (SELECT 1 FROM entrega_parcial_peca x WHERE x.codigo=pc.codigo)";

/** Cria a entrega com TODAS as peças bipadas que ainda não saíram. Exige que reste peça (senão é o envio normal). */
export async function despachar(env: Env, pedido_id: string, u: Quem) {
  const exp = await env.DB.prepare("SELECT fase FROM expedicao WHERE pedido_id=?").bind(pedido_id).first<{ fase: string }>();
  if (!exp || exp.fase !== "expedicao") nao("fora_da_expedicao", "Este pedido não está aberto na Expedição.");
  const n = await env.DB.prepare(
    `SELECT SUM(CASE WHEN ${SOLTAS} THEN 1 ELSE 0 END) AS prontas, SUM(CASE WHEN pc.nivel='peca' AND pc.bipado_em IS NULL THEN 1 ELSE 0 END) AS faltam
       FROM peca_codigo pc WHERE pc.pedido_id=?`
  ).bind(pedido_id).first<{ prontas: number | null; faltam: number | null }>();
  const prontas = Number(n?.prontas || 0), faltam = Number(n?.faltam || 0);
  if (!prontas) nao("nada_bipado", "Bipe na conferência as peças que vão sair agora.");
  if (!faltam) nao("pedido_completo", "Todas as peças foram bipadas: use Conferir e expedir, o pedido sai inteiro.");
  const seq = Number((await env.DB.prepare("SELECT COALESCE(MAX(seq),0)+1 AS s FROM entrega_parcial WHERE pedido_id=?").bind(pedido_id).first<{ s: number }>())?.s || 1);
  const id = `${pedido_id}~E${seq}`;
  await env.DB.batch([
    env.DB.prepare("INSERT INTO entrega_parcial (id,pedido_id,seq,pecas,autorizado_id,autorizado_por) VALUES (?,?,?,?,?,?)").bind(id, pedido_id, seq, prontas, u.id || null, u.nome || null),
    env.DB.prepare(`INSERT INTO entrega_parcial_peca (codigo,entrega_id,pedido_id) SELECT pc.codigo, ?, pc.pedido_id FROM peca_codigo pc WHERE pc.pedido_id=? AND ${SOLTAS}`).bind(id, pedido_id),
    env.DB.prepare("UPDATE entrega_parcial SET pecas=(SELECT COUNT(*) FROM entrega_parcial_peca WHERE entrega_id=?1) WHERE id=?1").bind(id),
  ]);
  const { results: itens } = await env.DB.prepare(
    "SELECT COUNT(*) AS n, p.ref, p.cor, p.tamanho FROM entrega_parcial_peca e JOIN peca_codigo p ON p.codigo=e.codigo WHERE e.entrega_id=? GROUP BY p.ref, p.cor, p.tamanho"
  ).bind(id).all<{ n: number; ref: string | null; cor: string | null; tamanho: string | null }>();
  await registrar(env, pedido_id, "expedicao", `Entrega parcial E${seq} despachada para o Fiscal: ${prontas} peças (faltam ${faltam}) — ` + (itens || []).map((i) => `${i.n} × ${[i.ref, i.cor, i.tamanho].filter(Boolean).join(" ")}`).join("; "), u.nome || null);
  return { id, seq, pecas: prontas, faltam };
}

/** Desfaz a entrega enquanto ela está no Fiscal e sem nota: as peças voltam a contar como "a sair". */
export async function cancelar(env: Env, id: string, u: Quem) {
  const e = await env.DB.prepare("SELECT pedido_id, seq, fase, nf_numero, pecas FROM entrega_parcial WHERE id=? AND cancelada_em IS NULL").bind(id).first<{ pedido_id: string; seq: number; fase: string; nf_numero: string | null; pecas: number }>();
  if (!e) nao("nao_encontrada", "Entrega não encontrada.", 404);
  if (e!.fase !== "fiscal" || e!.nf_numero) nao("ja_seguiu", "Esta entrega já tem nota fiscal ou já saiu do Fiscal.");
  await env.DB.batch([
    env.DB.prepare("UPDATE entrega_parcial SET cancelada_em=datetime('now') WHERE id=?").bind(id),
    env.DB.prepare("DELETE FROM entrega_parcial_peca WHERE entrega_id=?").bind(id),
  ]);
  await registrar(env, e!.pedido_id, "expedicao", `Entrega parcial E${e!.seq} cancelada: ${e!.pecas} peças voltaram para a Expedição`, u.nome || null);
}

/** Cartões das entregas numa fase (fiscal | transporte), no mesmo formato dos cartões de pedido. */
export async function cartoes(env: Env, fase: string, historico: boolean) {
  const { results } = await env.DB.prepare(
    `SELECT x.id AS pedido_id, x.fase, x.status, x.volumes, x.nf_numero, x.frete, x.transportadora, x.entrou_em, x.seq,
            p.numero_erp, p.codigo_pai, p.cliente_nome, p.data_pedido, p.data_entrega, p.observacao, p.cliente_cnpj, p.vendedor,
            x.pecas AS pecas, x.pecas AS pecas_fisicas,
            -- valor só das peças que estão indo; fica vazio se alguma não tiver preço direto (ex.: peça de kit), para não mostrar valor errado
            (SELECT CASE WHEN COUNT(v.preco)=COUNT(*) THEN SUM(v.preco) END FROM (
               SELECT CASE WHEN pc.grupo IS NULL THEN (SELECT i.valor_unit FROM pedido_itens i WHERE i.pedido_id=pc.pedido_id AND i.ref=pc.ref AND i.valor_unit>0 LIMIT 1) END AS preco
                 FROM entrega_parcial_peca ep JOIN peca_codigo pc ON pc.codigo=ep.codigo WHERE ep.entrega_id=x.id) v) AS valor_itens, NULL AS partes, NULL AS resumos, 1 AS entrega_parcial,
            (SELECT COUNT(*) FROM peca_codigo t WHERE t.pedido_id=x.pedido_id AND t.nivel='peca') AS total_pedido,
            cl.razao_social AS cliente_razao, cl.cnpj AS cliente_cnpj_cad, cl.cep AS cliente_cep, cl.uf AS cliente_uf, cl.cidade AS cliente_cidade
       FROM entrega_parcial x JOIN pedidos p ON p.id=x.pedido_id LEFT JOIN clientes cl ON cl.id=p.cliente_id
      WHERE x.cancelada_em IS NULL AND x.fase=?1
        AND (?2 = (x.fase='transporte' AND x.transportadora IS NOT NULL AND x.entrou_em < datetime('now','-15 days')))`
  ).bind(fase, historico ? 1 : 0).all<Record<string, unknown>>();
  return (results || []).map((r) => ({ ...r, numero_erp: `${r.codigo_pai || r.numero_erp || "—"} · E${r.seq}`, codigo_pai: null }));
}

/** Peças de um cartão (pedido ou entrega "~E<n>"): o que há no pedido, o que vai neste envio, o que já foi e o que falta. */
export async function pecas(env: Env, id: string) {
  const { pedido, seq } = ehEntrega(id) ? partir(id) : { pedido: id, seq: 0 };
  const { results } = await env.DB.prepare(
    `SELECT pc.ref, pc.produto, pc.cor, pc.tamanho, COUNT(*) AS pedido,
            SUM(CASE WHEN x.seq = ?2 THEN 1 ELSE 0 END) AS desta,
            SUM(CASE WHEN x.seq IS NOT NULL AND (?2 = 0 OR x.seq < ?2) THEN 1 ELSE 0 END) AS ja_foi
       FROM peca_codigo pc
       LEFT JOIN entrega_parcial_peca ep ON ep.codigo=pc.codigo LEFT JOIN entrega_parcial x ON x.id=ep.entrega_id
      WHERE pc.pedido_id=?1 AND pc.nivel='peca'
      GROUP BY pc.ref, pc.produto, pc.cor, pc.tamanho
      ORDER BY pc.produto, pc.tamanho, pc.cor`
  ).bind(pedido, seq).all<{ ref: string | null; produto: string | null; cor: string | null; tamanho: string | null; pedido: number; desta: number; ja_foi: number }>();
  return (results || []).map(({ desta, ...l }) => {
    const indo = seq ? Number(desta) : l.pedido - Number(l.ja_foi);
    return { ...l, ja_foi: Number(l.ja_foi), indo, falta: l.pedido - Number(l.ja_foi) - indo };
  });
}

/** Itens do pedido com a quantidade trocada pelo que VAI num envio (para o PDF do pedido sair só com isso).
 *  Devolve null se a soma não bater com as peças do envio: melhor não imprimir do que imprimir errado. */
export async function itensDoEnvio<T extends { ref?: string | null; cor_grade?: string | null; tamanho?: string | null; qtd?: number | null }>(env: Env, id: string, itens: T[]): Promise<{ itens: T[]; indo: number; total: number } | null> {
  const { pedido, seq } = ehEntrega(id) ? partir(id) : { pedido: id, seq: 0 };
  const { results } = await env.DB.prepare(
    `SELECT pc.ref, pc.cor, pc.tamanho, pc.grupo, x.seq AS saiu FROM peca_codigo pc
       LEFT JOIN entrega_parcial_peca ep ON ep.codigo=pc.codigo LEFT JOIN entrega_parcial x ON x.id=ep.entrega_id
      WHERE pc.pedido_id=? AND pc.nivel='peca'`
  ).bind(pedido).all<{ ref: string | null; cor: string | null; tamanho: string | null; grupo: number | null; saiu: number | null }>();
  const vai = (results || []).filter((p) => (seq ? Number(p.saiu) === seq : p.saiu == null));
  const nome = (t: unknown) => String(t || "").trim().toUpperCase();
  const med = (t: unknown) => nome(t).replace(/×/g, "X").replace(/,/g, ".").replace(/ /g, "");
  // cada unidade do item: a peça avulsa, ou o kit inteiro (todas as peças do mesmo grupo)
  const unidades = [...new Map(vai.map((p, i) => [p.grupo != null ? "k" + p.grupo : "p" + i, p])).values()];
  const livres = unidades.map((p) => ({ chave: nome(p.ref) + "|" + nome(p.cor), tam: med(p.tamanho), kit: p.grupo != null, usada: false }));
  const saida: T[] = [];
  for (const it of itens) {
    const chave = nome(it.ref) + "|" + nome(it.cor_grade), tam = med(it.tamanho);
    const iguais = itens.filter((x) => nome(x.ref) + "|" + nome(x.cor_grade) === chave);
    const umTamanho = new Set(iguais.map((x) => med(x.tamanho))).size === 1;
    let n = 0;
    for (const u of livres) {
      if (n >= Number(it.qtd || 0)) break;
      if (u.usada || u.chave !== chave || !(u.kit || umTamanho || u.tam === tam)) continue;
      u.usada = true; n++;
    }
    if (n) saida.push({ ...it, qtd: n });
  }
  if (!unidades.length || livres.some((u) => !u.usada)) return null;
  return { itens: saida, indo: vai.length, total: (results || []).length };
}

/** Atualiza situação/volumes/nota/transportadora de UMA entrega (mesmas telas do pedido inteiro). */
export async function atualizar(env: Env, id: string, b: { fase?: string; status?: string; volumes?: unknown; nf_numero?: string | null; frete?: string | null; transportadora?: string | null }, u: Quem) {
  const e = await env.DB.prepare("SELECT fase FROM entrega_parcial WHERE id=? AND cancelada_em IS NULL").bind(id).first<{ fase: string }>();
  if (!e) nao("nao_encontrada", "Entrega não encontrada.", 404);
  const sets: string[] = [], v: (string | null)[] = [];
  const set = (col: string, val: string | null) => { sets.push(col + "=?"); v.push(val); };
  if (b.fase !== undefined) {
    if (!["fiscal", "transporte", "entregue"].includes(b.fase)) nao("fase_invalida", "Para devolver a entrega, use Cancelar entrega.");
    set("fase", b.fase); sets.push("entrou_em=datetime('now')");
  }
  if (b.status !== undefined) set("status", b.status || "aguardando");
  if (b.volumes !== undefined) set("volumes", b.volumes == null ? null : JSON.stringify(b.volumes));
  if (b.nf_numero !== undefined) set("nf_numero", (b.nf_numero || "").trim() || null);
  if (b.frete !== undefined) set("frete", (b.frete || "").trim() || null);
  if (b.transportadora !== undefined) { set("transportadora", (b.transportadora || "").trim() || null); sets.push("entrou_em=datetime('now')"); }
  if (!sets.length) return;
  await env.DB.prepare(`UPDATE entrega_parcial SET ${sets.join(", ")} WHERE id=?`).bind(...v, id).run();
  const { pedido, seq } = partir(id);
  const oque = [b.nf_numero ? `nota ${b.nf_numero}` : "", b.transportadora ? `despachada por ${b.transportadora}` : "", b.fase ? `foi para ${b.fase}` : ""].filter(Boolean).join(", ");
  if (oque) await registrar(env, pedido, "expedicao", `Entrega parcial E${seq}: ${oque}`, u.nome || null);
}
