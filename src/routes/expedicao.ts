import { Hono } from "hono";
import { pedidosDaExplosao } from "./explosao";
import type { Env } from "../index";
import { exigirAlgumaFuncao } from "../permissoes";
import { garantirCodigos } from "./pedidos";
import { usuarioLogado } from "../sessao";
import { parcialV2Ativo, instrucoesMover, idCurto } from "../saldo-producao";
import { resumoExpedicao, mapaDeChaves, valorDasPecas, type PecaCod } from "../expedicao-livro";

export const expedicao = new Hono<{ Bindings: Env }>();

// Ordem canônica das fases do pedido (linha do tempo / "Todos os pedidos").
const FASES = ["tecelagem", "passadoria", "corte", "costura", "revisao", "expedicao", "fiscal", "transporte", "entregue"];
const idxFase = (s: string) => {
  const i = FASES.indexOf(s);
  return i < 0 ? 0 : i;
};

// Cria a linha de Expedição para todo pedido cujas partes já chegaram ao setor
// 'expedicao' (vindas da Revisão) e que ainda não têm registro de expedição.
export async function garantirExpedicao(env: Env) {
  await env.DB.prepare(
    `INSERT INTO expedicao (pedido_id)
       SELECT DISTINCT pr.pedido_id FROM producao pr
        WHERE pr.setor = 'expedicao'
          AND NOT EXISTS (SELECT 1 FROM expedicao e WHERE e.pedido_id = pr.pedido_id)`
  ).run();
  await env.DB.prepare(
    `INSERT INTO expedicao (pedido_id)
       SELECT DISTINCT s.pedido_id FROM saldo_producao s
        WHERE s.setor = 'expedicao' AND s.qtd > 0 AND s.situacao <> 'cancelado'
          AND NOT EXISTS (SELECT 1 FROM expedicao e WHERE e.pedido_id = s.pedido_id)`
  ).run().catch(() => {});
}

// Registra o avanço de fase na linha do tempo (mesma tabela da produção, parte sintética).
async function registrarEvento(env: Env, pedido_id: string, fase: string, status: string) {
  await env.DB.prepare(
    "INSERT INTO producao_eventos (pedido_id, parte, setor, status, operador) VALUES (?, '_envio', ?, ?, NULL)"
  )
    .bind(pedido_id, fase, status)
    .run();
}

// Cliente do pedido (vínculo, CNPJ ou nome único) — usado no pedido e na entrega parcial.
const JOIN_CLIENTE = `LEFT JOIN clientes cl ON cl.id = COALESCE(
         p.cliente_id,
         CASE WHEN COALESCE(p.cliente_cnpj,'') <> '' THEN (SELECT c2.id FROM clientes c2 WHERE c2.cnpj = p.cliente_cnpj LIMIT 1) END,
         CASE WHEN (SELECT COUNT(*) FROM clientes c3 WHERE lower(trim(c3.nome)) = lower(trim(p.cliente_nome))) = 1
              THEN (SELECT c4.id FROM clientes c4 WHERE lower(trim(c4.nome)) = lower(trim(p.cliente_nome))) END)`;

// Entregas parciais que estão numa fase: cada uma vira um card próprio (NF, volumes e transportadora só dela).
async function cardsDeEntrega(env: Env, fase: string, historico: boolean) {
  const { results } = await env.DB.prepare(
    `SELECT e.id AS pedido_id, e.pedido_id AS pedido_real, e.seq, e.fase, e.status, e.volumes, e.nf_numero, e.frete, e.transportadora, e.entrou_em, e.pecas,
            p.numero_erp, p.codigo_pai, p.cliente_nome, p.data_pedido, p.data_entrega, p.observacao, p.cliente_cnpj, p.vendedor,
            cl.razao_social AS cliente_razao, cl.cnpj AS cliente_cnpj_cad, cl.cep AS cliente_cep, cl.uf AS cliente_uf, cl.cidade AS cliente_cidade
       FROM entrega_parcial e JOIN pedidos p ON p.id = e.pedido_id
       ${JOIN_CLIENTE}
      WHERE e.fase = ? AND e.cancelada_em IS NULL
        AND (CASE WHEN e.fase = 'transporte' AND e.transportadora IS NOT NULL AND e.entrou_em < datetime('now', '-15 days') THEN 1 ELSE 0 END) = ?
      ORDER BY e.entrou_em DESC LIMIT 300`
  ).bind(fase, historico ? 1 : 0).all<Record<string, unknown>>().catch(() => ({ results: [] as Record<string, unknown>[] }));
  const cards = [];
  for (const r of results || []) {
    const v = await valorDasPecas(env, String(r.pedido_real), String(r.pedido_id));
    cards.push({ ...r, numero_erp: `${r.codigo_pai || r.numero_erp || "—"} · E${r.seq}`, codigo_pai: null, valor_total: null, valor_itens: v.valor, pecas_fisicas: r.pecas, entrega_parcial: true });
  }
  return cards;
}

// QUADRO de uma FASE (expedicao | fiscal | transporte) — um card por pedido.
expedicao.get("/", async (c) => {
  await garantirExpedicao(c.env);
  const fase = c.req.query("fase") || "expedicao";
  // Transporte › Histórico: os já despachados há MAIS de 15 dias (os que a lista normal deixa de mostrar). Só leitura.
  const historico = fase === "transporte" && c.req.query("historico") === "1";
  const { results } = await c.env.DB.prepare(
    `SELECT e.pedido_id, e.fase, e.status, e.volumes, e.nf_numero, e.frete, e.transportadora, e.entrou_em,
            p.numero_erp, p.codigo_pai, p.cliente_nome, p.data_pedido, p.data_entrega, p.observacao,
            p.cliente_cnpj, p.valor_total, p.vendedor,
            (SELECT SUM(COALESCE(i.valor_unit,0) * COALESCE(i.qtd,0)) FROM pedido_itens i WHERE i.pedido_id = p.id) AS valor_itens,
            cl.razao_social AS cliente_razao, cl.cnpj AS cliente_cnpj_cad, cl.cep AS cliente_cep, cl.uf AS cliente_uf, cl.cidade AS cliente_cidade,
            (SELECT SUM(pecas) FROM producao pr WHERE pr.pedido_id = e.pedido_id) AS pecas,
            (SELECT SUM(qtd) FROM saldo_producao s WHERE s.pedido_id = e.pedido_id AND s.situacao <> 'cancelado') AS livro_total,
            (SELECT COALESCE(SUM(qtd),0) FROM saldo_producao s WHERE s.pedido_id = e.pedido_id AND s.setor = 'expedicao' AND s.situacao <> 'cancelado') AS livro_chegou,
            (SELECT COUNT(*) FROM peca_codigo pc WHERE pc.pedido_id = e.pedido_id AND pc.nivel = 'peca') AS pecas_fisicas,
            (SELECT GROUP_CONCAT(DISTINCT parte) FROM producao pr WHERE pr.pedido_id = e.pedido_id) AS partes,
            (SELECT GROUP_CONCAT(DISTINCT resumo) FROM producao pr WHERE pr.pedido_id = e.pedido_id) AS resumos
       FROM expedicao e JOIN pedidos p ON p.id = e.pedido_id
       -- Cliente: pelo vínculo do pedido; se não tiver, pelo CNPJ do pedido ou pelo NOME quando só há UM cliente com esse nome
       -- (dados reais do cadastro — nada inventado). Pedido criado à mão costuma ficar sem vínculo.
       ${JOIN_CLIENTE}
      WHERE e.fase = ?
        -- Transporte: cards já despachados numa transportadora somem após 15 dias.
        AND ((? = 0 AND NOT (e.fase = 'transporte' AND e.transportadora IS NOT NULL
                 AND e.entrou_em < datetime('now', '-15 days')))
             OR (? = 1 AND e.fase = 'transporte' AND e.transportadora IS NOT NULL AND e.entrou_em < datetime('now', '-15 days')))
   ORDER BY CASE WHEN ? = 1 THEN e.entrou_em END DESC, (p.data_entrega IS NULL), p.data_entrega, p.numero_erp
   LIMIT CASE WHEN ? = 1 THEN 1000 ELSE -1 END`
  )
    .bind(fase, historico ? 1 : 0, historico ? 1 : 0, historico ? 1 : 0, historico ? 1 : 0)
    .all<Record<string, unknown>>();
  const comEntrega = new Set(((await c.env.DB.prepare("SELECT DISTINCT pedido_id FROM entrega_parcial WHERE cancelada_em IS NULL").all<{ pedido_id: string }>().catch(() => ({ results: [] as { pedido_id: string }[] }))).results || []).map((x) => x.pedido_id));
  if (fase !== "expedicao") {
    for (const r of results || []) {
      if (!comEntrega.has(String(r.pedido_id))) continue;
      // já houve entrega parcial: esta é só o RESTANTE (para a nota não sair em dobro)
      const v = await valorDasPecas(c.env, String(r.pedido_id), null);
      Object.assign(r, { numero_erp: `${r.codigo_pai || r.numero_erp || "—"} · final`, codigo_pai: null, pecas: v.pecas, pecas_fisicas: v.pecas, valor_total: null, valor_itens: v.valor });
    }
    return c.json([...(await cardsDeEntrega(c.env, fase, historico)), ...(results || [])]);
  }
  return c.json(results);
});

// ── TEXTO PADRÃO PARA A TRANSPORTADORA (um só, global) ────────────────────────
// O Fiscal copia esse texto (já com as medidas do pedido) pra mandar na transportadora.
// A parte padrão (saudação/instruções/contato) SÓ o GESTOR (admin) edita; todos leem.
// Guardado na tabela config (chave 'texto_transportadora'). Precisa vir ANTES do
// POST "/:pedido_id" pra não cair na rota genérica.
expedicao.get("/texto-transportadora", async (c) => {
  const row = await c.env.DB.prepare("SELECT valor FROM config WHERE chave = 'texto_transportadora'").first<{ valor: string | null }>();
  return c.json({ texto: row?.valor || "" });
});
expedicao.post("/texto-transportadora", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u?.admin) return c.json({ error: "so_gestor" }, 403);
  const b = await c.req.json<{ texto?: string }>().catch(() => ({}) as { texto?: string });
  const texto = (b.texto || "").slice(0, 4000);
  await c.env.DB.prepare(
    "INSERT INTO config (chave, valor, atualizado_em) VALUES ('texto_transportadora', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')"
  ).bind(texto).run();
  return c.json({ ok: true });
});

// Atualiza a expedição de um pedido: muda fase/status, salva volumes/NF/frete/transportadora.
expedicao.post("/:pedido_id", async (c) => {
  // Mover na expedição / marcar NF / cotar frete exige alguma dessas funções (o front esconde o
  // botão específico; aqui garante que quem não tem nenhuma delas não executa).
  const g = await exigirAlgumaFuncao(c, ["expedicao.fase", "fiscal.frete", "fiscal.nf"]); if ("erro" in g) return g.erro;
  const pedido_id = c.req.param("pedido_id");
  const b = await c.req
    .json<{
      fase?: string;
      status?: string;
      volumes?: unknown;
      nf_numero?: string | null;
      frete?: string | null;
      transportadora?: string | null;
    }>()
    .catch(() => ({}) as Record<string, never>);

  // ENTREGA PARCIAL (id "pedido~E1"): grava só nela. Do Fiscal só avança para o Transporte.
  if (pedido_id.includes("~E")) {
    const e = await c.env.DB.prepare("SELECT fase FROM entrega_parcial WHERE id=? AND cancelada_em IS NULL").bind(pedido_id).first<{ fase: string }>();
    if (!e) return c.json({ error: "entrega não encontrada" }, 404);
    const s2: string[] = [], v2: (string | null)[] = [];
    if (b.fase !== undefined && b.fase !== e.fase) {
      if (!(e.fase === "fiscal" && b.fase === "transporte") && !(e.fase === "transporte" && b.fase === "fiscal")) return c.json({ error: "fase_invalida", msg: "A entrega parcial só anda entre Fiscal e Transporte." }, 409);
      s2.push("fase = ?", "entrou_em = datetime('now')"); v2.push(b.fase);
    }
    if (b.status !== undefined) { s2.push("status = ?"); v2.push(b.status || "aguardando"); }
    if (b.volumes !== undefined) { s2.push("volumes = ?"); v2.push(b.volumes == null ? null : JSON.stringify(b.volumes)); }
    if (b.nf_numero !== undefined) { s2.push("nf_numero = ?"); v2.push((b.nf_numero || "").trim() || null); }
    if (b.frete !== undefined) { s2.push("frete = ?"); v2.push((b.frete || "").trim() || null); }
    if (b.transportadora !== undefined) { s2.push("transportadora = ?", "entrou_em = datetime('now')"); v2.push((b.transportadora || "").trim() || null); }
    if (s2.length) await c.env.DB.prepare(`UPDATE entrega_parcial SET ${s2.join(", ")} WHERE id = ? AND cancelada_em IS NULL`).bind(...v2, pedido_id).run();
    return c.json({ ok: true });
  }

  const atual = await c.env.DB.prepare("SELECT fase, status, transportadora FROM expedicao WHERE pedido_id = ?")
    .bind(pedido_id)
    .first<{ fase: string; status: string; transportadora: string | null }>();
  if (!atual) return c.json({ error: "pedido não está em expedição" }, 404);

  const sets: string[] = ["updated_at = datetime('now')"];
  const binds: (string | null)[] = [];
  let novaFase = atual.fase;
  let novoStatus = atual.status;

  const saindo = !!b.fase && FASES.includes(b.fase) && atual.fase === "expedicao" && FASES.indexOf(b.fase) > FASES.indexOf("expedicao");
  const livro = saindo ? await resumoExpedicao(c.env, pedido_id) : null;
  if (livro) {
    if (!(await parcialV2Ativo(c.env))) return c.json({ error: "livro_congelado", msg: "As movimentações deste pedido estão bloqueadas temporariamente. Fale com o PCP." }, 409);
    if (livro.chegou < livro.total) return c.json({ error: "pedido_incompleto", pendentes: livro.total - livro.chegou, msg: `Pedido incompleto: chegaram ${livro.chegou} de ${livro.total} peças. Só sai completo, ou em entrega parcial autorizada pelo administrador.` }, 409);
  }

  // NÃO sai da Expedição enquanto houver peça sem bipar (regra no SERVIDOR, não só na tela).
  if (b.fase && FASES.includes(b.fase) && atual.fase === "expedicao" && FASES.indexOf(b.fase) > FASES.indexOf("expedicao")) {
    // Se não der para gerar os códigos, NÃO libera: sem código não há como provar que as peças foram conferidas.
    const semCodigos = () => c.json({ error: "conferencia_indisponivel", msg: "Não consegui preparar a conferência deste pedido. Nada foi movido. Abra a Conferência da Expedição de novo ou fale com o suporte." }, 409);
    try { await garantirCodigos(c.env, pedido_id, false); } catch (e) { console.log("conferência: códigos não gerados:", (e as Error)?.message); return semCodigos(); }
    const falta = await c.env.DB.prepare("SELECT 1 AS x WHERE EXISTS (SELECT 1 FROM pedido_itens WHERE pedido_id = ?1 AND qtd > 0) AND NOT EXISTS (SELECT 1 FROM peca_codigo WHERE pedido_id = ?1 AND nivel = 'peca')").bind(pedido_id).first();
    if (falta) return semCodigos();
    const pend = await c.env.DB.prepare("SELECT COUNT(*) AS n, MIN(codigo) AS ex FROM peca_codigo WHERE pedido_id = ? AND nivel = 'peca' AND bipado_em IS NULL").bind(pedido_id).first<{ n: number; ex: string | null }>();
    if (Number(pend?.n || 0) > 0) return c.json({ error: "pecas_pendentes", pendentes: Number(pend?.n), msg: `Faltam bipar ${pend?.n} peça(s) na Conferência da Expedição (ex.: ${pend?.ex}). Bipe todas antes de expedir.` }, 409);
  }
  if (b.fase && FASES.includes(b.fase)) {
    novaFase = b.fase;
    sets.push("fase = ?", "entrou_em = datetime('now')");
    binds.push(b.fase);
  }
  if (b.status !== undefined) {
    novoStatus = b.status || "aguardando";
    sets.push("status = ?");
    binds.push(novoStatus);
  }
  if (b.volumes !== undefined) {
    sets.push("volumes = ?");
    binds.push(b.volumes == null ? null : JSON.stringify(b.volumes));
  }
  if (b.nf_numero !== undefined) {
    sets.push("nf_numero = ?");
    binds.push((b.nf_numero || "").trim() || null);
  }
  if (b.frete !== undefined) {
    sets.push("frete = ?");
    binds.push((b.frete || "").trim() || null);
  }
  if (b.transportadora !== undefined) {
    sets.push("transportadora = ?", "entrou_em = datetime('now')");
    binds.push((b.transportadora || "").trim() || null);
  }

  binds.push(pedido_id);
  const gravar = c.env.DB.prepare(`UPDATE expedicao SET ${sets.join(", ")} WHERE pedido_id = ?`).bind(...binds);
  if (livro) {
    // sai o restante: livro e fase numa operação só
    const u = await usuarioLogado(c.env, c);
    const { results: resto } = await c.env.DB.prepare("SELECT parte, chave, qtd FROM saldo_producao WHERE pedido_id=? AND setor='expedicao' AND situacao='normal' AND qtd>0").bind(pedido_id).all<{ parte: string; chave: string; qtd: number }>();
    const stmts = [];
    for (const r of resto || []) stmts.push(...instrucoesMover(c.env, { id: await idCurto("sai", `${pedido_id}|${r.parte}|${r.chave}|final|${crypto.randomUUID()}`), pedido_id, parte: r.parte, chave: r.chave, de: { setor: "expedicao" }, para: { setor: "expedicao", situacao: "expedido" }, qtd: Number(r.qtd), usuario_id: u?.id, usuario: u?.nome, origem: "expedicao_final" }));
    stmts.push(gravar);
    await c.env.DB.batch(stmts);
  } else await gravar.run();

  // Registra a entrada na nova fase (linha do tempo), só quando a fase muda.
  if (novaFase !== atual.fase) await registrarEvento(c.env, pedido_id, novaFase, novoStatus);
  return c.json({ ok: true });
});

// ENTREGA PARCIAL (pedido no livro): situação do pedido e entregas já feitas.
expedicao.get("/:pedido_id/parcial", async (c) => {
  const pedido_id = c.req.param("pedido_id");
  const r = await resumoExpedicao(c.env, pedido_id);
  if (!r) return c.json({ no_livro: false });
  const u = await usuarioLogado(c.env, c);
  const prontas = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM peca_codigo p WHERE p.pedido_id=? AND p.nivel='peca' AND p.bipado_em IS NOT NULL AND NOT EXISTS (SELECT 1 FROM entrega_parcial_peca e WHERE e.codigo=p.codigo)").bind(pedido_id).first<{ n: number }>();
  const { results: entregas } = await c.env.DB.prepare(`SELECT e.seq, e.pecas, e.volumes, e.motivo, e.autorizado_por, e.criado_em, e.cancelada_em, x.por AS cancelada_por, x.motivo AS cancelada_motivo,
      (e.cancelada_em IS NULL AND e.fase='fiscal' AND e.nf_numero IS NULL AND e.transportadora IS NULL) AS pode_cancelar
     FROM entrega_parcial e LEFT JOIN entrega_cancelamento x ON x.entrega_id=e.id WHERE e.pedido_id=? ORDER BY e.seq`).bind(pedido_id).all();
  let explosao = (await pedidosDaExplosao(c.env, pedido_id))?.pedidos;
  if (explosao?.some((p) => !p.codigos && p.total > p.saiu)) {
    await garantirCodigos(c.env, pedido_id, false); // sem as etiquetas não dá para saber o que cada pedido já bipou
    explosao = (await pedidosDaExplosao(c.env, pedido_id))?.pedidos;
  }
  return c.json({ explosao, no_livro: true, ativo: await parcialV2Ativo(c.env), admin: !!u?.admin, total: r.total, chegou: r.chegou, saiu: r.saiu, bipadas_prontas: Number(prontas?.n || 0), pendentes: r.pendentes, entregas: entregas || [] });
});

// Autoriza a saída das peças JÁ BIPADAS de um pedido incompleto. Só administrador. O pedido continua na Expedição.
expedicao.post("/:pedido_id/parcial", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u?.admin) return c.json({ error: "so_admin", msg: "Só o administrador pode autorizar uma entrega parcial." }, 403);
  const env = c.env;
  const pedido_id = c.req.param("pedido_id");
  const b = await c.req.json<{ motivo?: string; volumes?: string; pecas?: number; origem?: string }>().catch(() => ({}) as { motivo?: string; volumes?: string; pecas?: number; origem?: string });
  // EXPLOSÃO: liberar UM pedido original que está completo, sem esperar os outros
  const origem = (b.origem || "").trim();
  const motivo = (b.motivo || "").trim() || (origem ? `Pedido ${origem} completo` : "");
  if (!motivo) return c.json({ error: "sem_motivo", msg: "Escreva o motivo da entrega parcial." }, 400);
  const r = await resumoExpedicao(env, pedido_id);
  if (!r) return c.json({ error: "fora_do_livro", msg: "Este pedido ainda usa a expedição antiga." }, 409);
  if (!(await parcialV2Ativo(env))) return c.json({ error: "livro_congelado", msg: "As movimentações deste pedido estão bloqueadas temporariamente. Fale com o PCP." }, 409);
  const atual = await env.DB.prepare("SELECT fase FROM expedicao WHERE pedido_id=?").bind(pedido_id).first<{ fase: string }>();
  if (atual?.fase !== "expedicao") return c.json({ error: "fora_da_expedicao", msg: "O pedido não está na Expedição." }, 409);
  if (origem) {
    const x = (await pedidosDaExplosao(env, pedido_id))?.pedidos.find((p) => p.origem === origem);
    if (!x) return c.json({ error: "nao_encontrado", msg: "Esse pedido não está nesta explosão." }, 404);
    if (!x.pronto) return c.json({ error: "nao_pronto", msg: `O pedido ${origem} ainda não está inteiro na Expedição.` }, 409);
    if (x.bipadas < x.codigos) return c.json({ error: "falta_bipar", msg: `Faltam bipar ${x.codigos - x.bipadas} peça(s) do pedido ${origem}.` }, 409);
  }
  if (origem && !(await pedidosDaExplosao(env, pedido_id))!.pedidos.some((o) => o.origem !== origem && !o.cancelado && o.total > o.saiu)) return c.json({ error: "completo", msg: "É o último pedido da explosão: use Expedir." }, 409);
  let { results: pecas } = await env.DB.prepare("SELECT p.codigo, p.produto, p.ref, p.cor, p.tamanho, p.origem FROM peca_codigo p WHERE p.pedido_id=? AND p.nivel='peca' AND p.bipado_em IS NOT NULL AND NOT EXISTS (SELECT 1 FROM entrega_parcial_peca e WHERE e.codigo=p.codigo) ORDER BY p.seq").bind(pedido_id).all<PecaCod>();
  if (origem) pecas = (pecas || []).filter((p) => p.origem === origem);
  if (!pecas?.length) return c.json({ error: "nada_bipado", msg: "Bipe as peças que vão sair antes de autorizar." }, 409);
  // a tela confirma a quantidade que o administrador viu
  if (Number(b.pecas) !== pecas.length) return c.json({ error: "qtd_mudou", msg: `Agora há ${pecas.length} peça(s) bipada(s) para sair. Confira e autorize de novo.` }, 409);
  const faltaBipar = await env.DB.prepare("SELECT COUNT(*) AS n FROM peca_codigo WHERE pedido_id=? AND nivel='peca' AND bipado_em IS NULL").bind(pedido_id).first<{ n: number }>();
  if (!origem && r.chegou >= r.total && !Number(faltaBipar?.n)) return c.json({ error: "completo", msg: "O pedido está completo: use Expedir." }, 409);

  const chaveDe = await mapaDeChaves(env, pedido_id);
  const porChave = new Map<string, number>();
  for (const p of pecas) { const k = chaveDe(p); if (k && r.porChave.has(k)) porChave.set(k, (porChave.get(k) || 0) + 1); }
  const seqR = await env.DB.prepare("SELECT COALESCE(MAX(seq),0)+1 AS s FROM entrega_parcial WHERE pedido_id=?").bind(pedido_id).first<{ s: number }>();
  const seq = Number(seqR?.s || 1);
  const id = pedido_id + "~E" + seq;
  const stmts = [env.DB.prepare("INSERT INTO entrega_parcial (id,pedido_id,seq,pecas,volumes,motivo,autorizado_id,autorizado_por,origem) VALUES (?,?,?,?,?,?,?,?,?)").bind(id, pedido_id, seq, pecas.length, (b.volumes || "").trim() || null, motivo, u.id, u.nome, origem || null)];
  // chave primária no código: a mesma peça nunca entra em duas entregas (o lote todo desfaz)
  for (const p of pecas) stmts.push(env.DB.prepare("INSERT INTO entrega_parcial_peca (codigo,entrega_id,pedido_id,chave) VALUES (?,?,?,?)").bind(p.codigo, id, pedido_id, chaveDe(p) || null));
  for (const [chave, q] of porChave) {
    let falta = q;
    const { results: locais } = await env.DB.prepare("SELECT parte, qtd FROM saldo_producao WHERE pedido_id=? AND chave=? AND setor='expedicao' AND situacao='normal' AND qtd>0 ORDER BY parte").bind(pedido_id, chave).all<{ parte: string; qtd: number }>();
    for (const l of locais || []) {
      if (!falta) break;
      const n = Math.min(falta, Number(l.qtd)); falta -= n;
      stmts.push(...instrucoesMover(env, { id: await idCurto("sai", `${id}|${l.parte}|${chave}`), pedido_id, parte: l.parte, chave, de: { setor: "expedicao" }, para: { setor: "expedicao", situacao: "expedido" }, qtd: n, usuario_id: u.id, usuario: u.nome, origem: "entrega_parcial", motivo }));
    }
    if (falta) return c.json({ error: "saldo_mudou", msg: "Há mais peças bipadas do que chegaram à Expedição em uma linha. Confira a bipagem." }, 409);
  }
  stmts.push(env.DB.prepare("INSERT INTO producao_eventos (pedido_id, parte, setor, status, operador) VALUES (?, '_envio', 'expedicao', 'parcial', ?)").bind(pedido_id, u.nome));
  try {
    await env.DB.batch(stmts);
  } catch {
    return c.json({ error: "saldo_mudou", msg: "Essas peças já foram usadas em outra autorização. Nada foi gravado — atualize a tela." }, 409);
  }
  return c.json({ ok: true, id, seq, pecas: pecas.length });
});

// TODOS OS PEDIDOS: lista geral com a fase atual, a etapa e a linha do tempo
// (por onde passou e quanto tempo ficou em cada fase). Filtros por mês e setor.
// CANCELA uma entrega parcial: só administrador, e só enquanto não há nota fiscal nem despacho. As peças voltam a ficar
// disponíveis na Expedição numa operação única; o que saiu e quem cancelou ficam registrados.
expedicao.post("/:pedido_id/parcial/:seq/cancelar", async (c) => {
  const env = c.env;
  const u = await usuarioLogado(env, c);
  if (!u?.admin) return c.json({ error: "so_admin", msg: "Só o administrador pode cancelar uma entrega parcial." }, 403);
  const pedido_id = c.req.param("pedido_id");
  const b = await c.req.json<{ motivo?: string }>().catch(() => ({}) as { motivo?: string });
  const motivo = (b.motivo || "").trim();
  if (!motivo) return c.json({ error: "sem_motivo", msg: "Escreva o motivo do cancelamento." }, 400);
  if (!(await parcialV2Ativo(env))) return c.json({ error: "livro_congelado", msg: "As movimentações deste pedido estão bloqueadas temporariamente. Fale com o PCP." }, 409);
  const e = await env.DB.prepare("SELECT id, fase, nf_numero, transportadora, cancelada_em, pecas FROM entrega_parcial WHERE pedido_id=? AND seq=?").bind(pedido_id, Number(c.req.param("seq")))
    .first<{ id: string; fase: string; nf_numero: string | null; transportadora: string | null; cancelada_em: string | null; pecas: number }>();
  if (!e) return c.json({ error: "não encontrada", msg: "Entrega não encontrada." }, 404);
  if (e.cancelada_em) return c.json({ ok: true, duplicado: true });
  if (e.nf_numero || e.transportadora || e.fase !== "fiscal") return c.json({ error: "com_documento", msg: "Esta entrega já tem nota fiscal ou despacho. O cancelamento precisa seguir o procedimento fiscal e de transporte." }, 409);
  const ped = await env.DB.prepare("SELECT fase, nf_numero, transportadora FROM expedicao WHERE pedido_id=?").bind(pedido_id).first<{ fase: string; nf_numero: string | null; transportadora: string | null }>();
  const voltaPedido = !!ped && ped.fase !== "expedicao";
  if (voltaPedido && (ped.fase !== "fiscal" || ped.nf_numero || ped.transportadora)) return c.json({ error: "restante_com_documento", msg: "O restante do pedido já tem nota fiscal ou despacho. O cancelamento precisa seguir o procedimento fiscal e de transporte." }, 409);

  // O que continua fora: as outras entregas. Todo o resto marcado como enviado volta a ficar disponível.
  const { results: outras } = await env.DB.prepare("SELECT p.chave, COUNT(*) AS n FROM entrega_parcial_peca p JOIN entrega_parcial x ON x.id=p.entrega_id WHERE p.pedido_id=? AND p.entrega_id<>? AND x.cancelada_em IS NULL GROUP BY p.chave").bind(pedido_id, e.id).all<{ chave: string; n: number }>();
  const fica = new Map((outras || []).map((x) => [x.chave, Number(x.n)]));
  const { results: fora } = await env.DB.prepare("SELECT parte, chave, qtd FROM saldo_producao WHERE pedido_id=? AND setor='expedicao' AND situacao='expedido' AND qtd>0 ORDER BY parte").bind(pedido_id).all<{ parte: string; chave: string; qtd: number }>();
  const codigos = ((await env.DB.prepare("SELECT codigo FROM entrega_parcial_peca WHERE entrega_id=? ORDER BY codigo").bind(e.id).all<{ codigo: string }>()).results || []).map((x) => x.codigo);

  const stmts = [
    // trava: se a entrega ganhou nota/despacho ou já foi cancelada neste meio-tempo, o pedido_id vem vazio e o lote desfaz
    env.DB.prepare(`INSERT INTO entrega_cancelamento (entrega_id, pedido_id, motivo, codigos, por) VALUES (?1,
        (SELECT pedido_id FROM entrega_parcial WHERE id=?1 AND cancelada_em IS NULL AND fase='fiscal' AND nf_numero IS NULL AND transportadora IS NULL
           AND NOT EXISTS (SELECT 1 FROM expedicao x WHERE x.pedido_id=entrega_parcial.pedido_id AND x.fase<>'expedicao' AND (x.fase<>'fiscal' OR x.nf_numero IS NOT NULL OR x.transportadora IS NOT NULL))),
        ?2, ?3, ?4)`).bind(e.id, motivo, JSON.stringify(codigos), u.nome),
    env.DB.prepare("UPDATE entrega_parcial SET cancelada_em=datetime('now') WHERE id=?").bind(e.id),
    env.DB.prepare("DELETE FROM entrega_parcial_peca WHERE entrega_id=?").bind(e.id),
  ];
  for (const l of fora || []) {
    const manter = Math.min(fica.get(l.chave) || 0, Number(l.qtd));
    fica.set(l.chave, (fica.get(l.chave) || 0) - manter);
    const n = Number(l.qtd) - manter;
    if (n > 0) stmts.push(...instrucoesMover(env, { id: await idCurto("cancela", `${e.id}|${l.parte}|${l.chave}`), pedido_id, parte: l.parte, chave: l.chave, de: { setor: "expedicao", situacao: "expedido" }, para: { setor: "expedicao" }, qtd: n, usuario_id: u.id, usuario: u.nome, motivo, origem: "cancela_parcial" }));
  }
  if (voltaPedido) stmts.push(env.DB.prepare("UPDATE expedicao SET fase='expedicao', status='aguardando' WHERE pedido_id=?").bind(pedido_id));
  stmts.push(env.DB.prepare("INSERT INTO producao_eventos (pedido_id, parte, setor, status, operador) VALUES (?, '_envio', 'expedicao', 'cancelado', ?)").bind(pedido_id, u.nome));
  try { await env.DB.batch(stmts); } catch {
    const ja = await env.DB.prepare("SELECT 1 AS x FROM entrega_cancelamento WHERE entrega_id=?").bind(e.id).first();
    if (ja) return c.json({ ok: true, duplicado: true });
    return c.json({ error: "situacao_mudou", msg: "A entrega mudou enquanto você cancelava. Nada foi alterado — atualize a tela." }, 409);
  }
  return c.json({ ok: true, pecas: e.pecas });
});

expedicao.get("/todos", async (c) => {
  await garantirExpedicao(c.env);
  const mes = c.req.query("mes") || ""; // "YYYY-MM"
  const setor = c.req.query("setor") || ""; // filtra pela fase atual

  // Pedidos (com itens em produção) + dados de cabeçalho.
  const { results: peds } = await c.env.DB.prepare(
    `SELECT p.id AS pedido_id, p.numero_erp, p.codigo_pai, p.cliente_nome, p.data_pedido, p.data_entrega, p.created_at,
            (SELECT SUM(pecas) FROM producao pr WHERE pr.pedido_id = p.id) AS pecas,
            (SELECT GROUP_CONCAT(DISTINCT parte) FROM producao pr WHERE pr.pedido_id = p.id) AS partes
       FROM pedidos p
      WHERE EXISTS (SELECT 1 FROM producao pr WHERE pr.pedido_id = p.id) AND COALESCE(p.status,'') <> 'excluido'`
  ).all<{
    pedido_id: string;
    numero_erp: string | null;
    codigo_pai: string | null;
    cliente_nome: string;
    data_pedido: string | null;
    data_entrega: string | null;
    created_at: string;
    pecas: number | null;
    partes: string | null;
  }>();

  // Setor atual de cada parte (produção) e fase de expedição.
  const { results: prRows } = await c.env.DB.prepare(
    "SELECT pedido_id, setor, status, parte, prioridade FROM producao"
  ).all<{ pedido_id: string; setor: string; status: string; parte: string; prioridade: number }>();
  const setoresProd = new Map<string, string[]>();
  const cardsDe = new Map<string, { setor: string; status: string; parte: string; prioridade: number }[]>();
  for (const r of prRows) {
    const a = setoresProd.get(r.pedido_id) || [];
    a.push(r.setor);
    setoresProd.set(r.pedido_id, a);
    const cs = cardsDe.get(r.pedido_id) || [];
    cs.push(r);
    cardsDe.set(r.pedido_id, cs);
  }
  const { results: expRows } = await c.env.DB.prepare(
    "SELECT pedido_id, fase, status, transportadora FROM expedicao"
  ).all<{ pedido_id: string; fase: string; status: string; transportadora: string | null }>();
  const expDe = new Map<string, { fase: string; status: string; transportadora: string | null }>();
  for (const r of expRows) expDe.set(r.pedido_id, r);

  // Eventos (linha do tempo) de todos os pedidos.
  const { results: evRows } = await c.env.DB.prepare(
    "SELECT pedido_id, setor, em FROM producao_eventos ORDER BY em, id"
  ).all<{ pedido_id: string; setor: string; em: string }>();
  const eventosDe = new Map<string, { setor: string; em: string }[]>();
  for (const r of evRows) {
    const a = eventosDe.get(r.pedido_id) || [];
    a.push({ setor: r.setor, em: r.em });
    eventosDe.set(r.pedido_id, a);
  }

  const ms = (s?: string | null) => {
    if (!s) return NaN;
    const iso = s.includes("T") ? s : s.replace(" ", "T");
    const withZ = /[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : iso + "Z";
    return Date.parse(withZ);
  };
  const agora = Date.now();

  const lista = peds.map((p) => {
    // Fase atual: se há expedição, ela manda; senão, a fase mais avançada na produção.
    const exp = expDe.get(p.pedido_id);
    let faseAtual: string;
    if (exp) faseAtual = exp.fase;
    else {
      const setores = setoresProd.get(p.pedido_id) || ["tecelagem"];
      faseAtual = setores.reduce((acc, s) => (idxFase(s) > idxFase(acc) ? s : acc), setores[0]);
    }

    // Linha do tempo por FASE: primeira entrada em cada fase (a partir dos eventos + criação).
    const entradas = new Map<string, number>();
    entradas.set("tecelagem", ms(p.created_at));
    for (const e of eventosDe.get(p.pedido_id) || []) {
      const t = ms(e.em);
      if (!isNaN(t) && (!entradas.has(e.setor) || t < entradas.get(e.setor)!)) entradas.set(e.setor, t);
    }
    const ordenadas = [...entradas.entries()]
      .filter(([f]) => FASES.includes(f))
      .sort((a, b2) => idxFase(a[0]) - idxFase(b2[0]));
    const passagens = ordenadas.map(([fase, entrouT], i) => {
      const proxT = i < ordenadas.length - 1 ? ordenadas[i + 1][1] : agora;
      const atualF = fase === faseAtual;
      return {
        fase,
        entrouEm: new Date(entrouT).toISOString(),
        duracaoMin: Math.max(0, Math.round(((atualF ? agora : proxT) - entrouT) / 60000)),
        atual: atualF,
      };
    });

    const tipos = (p.partes || "")
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
    const tem = (x: string) => tipos.includes(x);
    let tipo = "ÚNICO";
    if (tem("pronta-entrega") && (tem("parte-1") || tem("parte-2") || tem("parte-unica"))) tipo = "MISTO";
    else if (tem("pronta-entrega")) tipo = "KIT";
    else if (tem("parte-1") || tem("parte-2")) tipo = "P1+P2";

    // Coluna/situação dentro do setor atual (para os filtros de "Todos os Pedidos").
    const cards = cardsDe.get(p.pedido_id) || [];
    const noSetor = cards.filter((cd) => cd.setor === faseAtual);
    const situacoes = exp ? [exp.status] : [...new Set(noSetor.map((cd) => cd.status))];
    const partesNoSetor = [...new Set(noSetor.map((cd) => cd.parte))];
    const prioridade = noSetor.some((cd) => !!cd.prioridade);

    return {
      pedido_id: p.pedido_id,
      numero_erp: p.numero_erp,
      codigo_pai: p.codigo_pai,
      cliente_nome: p.cliente_nome,
      data_pedido: p.data_pedido,
      data_entrega: p.data_entrega,
      created_at: p.created_at,
      pecas: p.pecas || 0,
      tipo,
      faseAtual,
      idx: idxFase(faseAtual),
      statusExp: exp ? exp.status : null,
      transportadora: exp ? exp.transportadora : null,
      situacoes,
      partesNoSetor,
      prioridade,
      passagens,
    };
  });

  const filtrada = lista.filter((o) => {
    if (setor && o.faseAtual !== setor) return false;
    if (mes) {
      const base = (o.data_pedido || o.created_at || "").slice(0, 7);
      if (base !== mes) return false;
    }
    return true;
  });
  filtrada.sort((a, b2) => (b2.created_at || "").localeCompare(a.created_at || ""));
  return c.json(filtrada);
});
