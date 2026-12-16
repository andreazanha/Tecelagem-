import { Hono } from "hono";
import type { Env } from "../index";
import { exigirAlgumaFuncao } from "../permissoes";
import { usuarioLogado } from "../sessao";
import { garantirCodigos } from "./pedidos";
import { reposicoesAbertas } from "../reposicao-defeito";
import * as parcial from "../entrega-parcial";

export const expedicao = new Hono<{ Bindings: Env }>();

// Ordem canônica das fases do pedido (linha do tempo / "Todos os pedidos").
const FASES = ["tecelagem", "passadoria", "corte", "costura", "revisao", "expedicao", "fiscal", "transporte", "entregue"];
const idxFase = (s: string) => {
  const i = FASES.indexOf(s);
  return i < 0 ? 0 : i;
};

// Cria a linha de Expedição para todo pedido cujas partes já chegaram ao setor
// 'expedicao' (vindas da Revisão) e que ainda não têm registro de expedição.
async function garantirExpedicao(env: Env) {
  await env.DB.prepare(
    `INSERT INTO expedicao (pedido_id)
       SELECT DISTINCT pr.pedido_id FROM producao pr
        WHERE pr.setor = 'expedicao'
          AND NOT EXISTS (SELECT 1 FROM expedicao e WHERE e.pedido_id = pr.pedido_id)`
  ).run();
}

// Registra o avanço de fase na linha do tempo (mesma tabela da produção, parte sintética).
async function registrarEvento(env: Env, pedido_id: string, fase: string, status: string) {
  await env.DB.prepare(
    "INSERT INTO producao_eventos (pedido_id, parte, setor, status, operador) VALUES (?, '_envio', ?, ?, NULL)"
  )
    .bind(pedido_id, fase, status)
    .run();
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
            (SELECT COUNT(*) FROM peca_codigo pc WHERE pc.pedido_id = e.pedido_id AND pc.nivel = 'peca') AS pecas_fisicas,
            (SELECT GROUP_CONCAT(DISTINCT parte) FROM producao pr WHERE pr.pedido_id = e.pedido_id) AS partes,
            (SELECT GROUP_CONCAT(DISTINCT resumo) FROM producao pr WHERE pr.pedido_id = e.pedido_id) AS resumos
       FROM expedicao e JOIN pedidos p ON p.id = e.pedido_id
       -- Cliente: pelo vínculo do pedido; se não tiver, pelo CNPJ do pedido ou pelo NOME quando só há UM cliente com esse nome
       -- (dados reais do cadastro — nada inventado). Pedido criado à mão costuma ficar sem vínculo.
       LEFT JOIN clientes cl ON cl.id = COALESCE(
         p.cliente_id,
         CASE WHEN COALESCE(p.cliente_cnpj,'') <> '' THEN (SELECT c2.id FROM clientes c2 WHERE c2.cnpj = p.cliente_cnpj LIMIT 1) END,
         CASE WHEN (SELECT COUNT(*) FROM clientes c3 WHERE lower(trim(c3.nome)) = lower(trim(p.cliente_nome))) = 1
              THEN (SELECT c4.id FROM clientes c4 WHERE lower(trim(c4.nome)) = lower(trim(p.cliente_nome))) END)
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
  // Entrega parcial: quantas já saíram de cada pedido; no Fiscal/Transporte cada entrega é um cartão próprio.
  const saiu = new Map(((await c.env.DB.prepare("SELECT pedido_id, COUNT(*) AS n FROM entrega_parcial_peca GROUP BY pedido_id").all<{ pedido_id: string; n: number }>()).results || []).map((x) => [x.pedido_id, x.n]));
  const inteiros = (results || []).map((r) => ({ ...r, ja_saiu: saiu.get(String(r.pedido_id)) || 0 }));
  if (fase === "expedicao") {
    const { results: bip } = await c.env.DB.prepare("SELECT pedido_id, SUM(CASE WHEN bipado_em IS NOT NULL THEN 1 ELSE 0 END) AS b, SUM(CASE WHEN bipado_em IS NULL THEN 1 ELSE 0 END) AS f FROM peca_codigo WHERE nivel='peca' AND pedido_id IN (SELECT pedido_id FROM expedicao WHERE fase='expedicao') GROUP BY pedido_id").all<{ pedido_id: string; b: number; f: number }>();
    const m = new Map((bip || []).map((x) => [x.pedido_id, x]));
    return c.json(inteiros.map((r) => { const x = m.get(String((r as Record<string, unknown>).pedido_id)); return { ...r, bipadas_a_sair: Math.max(0, (x?.b || 0) - r.ja_saiu), faltam_bipar: x?.f || 0 }; }));
  }
  return c.json([...inteiros, ...(await parcial.cartoes(c.env, fase, historico))]);
});

// ── ENTREGA PARCIAL ──────────────
// Abrir e despachar: quem pode mover na Expedição (função expedicao.fase). Cancelar: só administrador.
async function quemExpede(c: Parameters<typeof usuarioLogado>[1], fn: (u: parcial.Quem) => Promise<unknown>) {
  const g = await exigirAlgumaFuncao(c, ["expedicao.fase"]); if ("erro" in g) return g.erro;
  try { return c.json({ ok: true, ...((await fn(g.u)) as object) }); }
  catch (e) { if (e instanceof parcial.ErroParcial) return c.json({ error: e.codigo, msg: e.message }, e.status as 409); throw e; }
}
async function soAdmin(c: Parameters<typeof usuarioLogado>[1], fn: (u: parcial.Quem) => Promise<unknown>) {
  const u = await usuarioLogado(c.env, c);
  if (!u?.admin) return c.json({ error: "so_admin", msg: "Só o administrador pode cancelar uma entrega parcial." }, 403);
  try { return c.json({ ok: true, ...((await fn(u)) as object) }); }
  catch (e) { if (e instanceof parcial.ErroParcial) return c.json({ error: e.codigo, msg: e.message }, e.status as 409); throw e; }
}
expedicao.get("/pecas/:id", async (c) => {
  if (!(await usuarioLogado(c.env, c))) return c.json({ error: "sem_login", msg: "Entre no sistema." }, 401);
  return c.json(await parcial.pecas(c.env, c.req.param("id")));
});
expedicao.get("/parcial/candidatos", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["expedicao.fase"]);
  return c.json("erro" in g ? [] : await parcial.candidatos(c.env));
});
expedicao.get("/parcial/situacao/:id", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sem_login", msg: "Entre no sistema." }, 401);
  const pode = !("erro" in (await exigirAlgumaFuncao(c, ["expedicao.fase"])));
  return c.json({ ...(await parcial.situacao(c.env, c.req.param("id"))), pode });
});
expedicao.post("/parcial/:id/abrir", (c) => quemExpede(c, async (u) => { await parcial.abrir(c.env, c.req.param("id"), u); return {}; }));
expedicao.post("/parcial/:id/despachar", (c) => quemExpede(c, async (u) => parcial.despachar(c.env, c.req.param("id"), u)));
expedicao.post("/parcial/:id/cancelar", (c) => soAdmin(c, async (u) => { await parcial.cancelar(c.env, c.req.param("id"), u); return {}; }));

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
  const pedido_id = c.req.param("pedido_id");
  const g = await exigirAlgumaFuncao(c, ["expedicao.fase", "fiscal.frete", "fiscal.nf"]);
  let soTransporte = false;
  if ("erro" in g) {
    soTransporte = true;
    const u = await usuarioLogado(c.env, c);
    const acesso = u ? await c.env.DB.prepare("SELECT paginas FROM usuarios WHERE id=?").bind(u.id).first<{ paginas: string | null }>() : null;
    const noTransporte = await c.env.DB.prepare("SELECT 1 AS x FROM expedicao WHERE pedido_id=?1 AND fase='transporte' UNION SELECT 1 FROM entrega_parcial WHERE id=?1 AND fase='transporte'").bind(pedido_id).first();
    if (!noTransporte || !String(acesso?.paginas || "").includes('"transporte"')) return g.erro;
  }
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

  // quem entrou só pela tela Transporte não devolve para a Expedição nem mexe em nota, frete ou volumes
  if (soTransporte && (b.nf_numero !== undefined || b.frete !== undefined || b.volumes !== undefined || (b.fase && b.fase !== "transporte" && b.fase !== "entregue")))
    return c.json({ error: "sem_permissao", msg: "Pela tela Transporte só dá para mudar a situação, a transportadora e marcar como entregue." }, 403);

  if (parcial.ehEntrega(pedido_id)) {
    const u = await usuarioLogado(c.env, c);
    try { await parcial.atualizar(c.env, pedido_id, b, u || {}); return c.json({ ok: true }); }
    catch (e) { if (e instanceof parcial.ErroParcial) return c.json({ error: e.codigo, msg: e.message }, e.status as 409); throw e; }
  }

  const atual = await c.env.DB.prepare("SELECT fase, status, transportadora FROM expedicao WHERE pedido_id = ?")
    .bind(pedido_id)
    .first<{ fase: string; status: string; transportadora: string | null }>();
  if (!atual) return c.json({ error: "pedido não está em expedição" }, 404);

  const sets: string[] = ["updated_at = datetime('now')"];
  const binds: (string | null)[] = [];
  let novaFase = atual.fase;
  let novoStatus = atual.status;

  // NÃO sai da Expedição enquanto houver peça sem bipar (regra no SERVIDOR, não só na tela).
  // vale também para quem "volta" a uma fase anterior e depois pula para a frente
  if (b.fase && FASES.includes(b.fase) && FASES.indexOf(atual.fase) <= FASES.indexOf("expedicao") && FASES.indexOf(b.fase) > FASES.indexOf("expedicao")) {
    // Se não der para gerar os códigos, NÃO libera: sem código não há como provar que as peças foram conferidas.
    const abertas = await reposicoesAbertas(c.env, pedido_id);
    if (abertas.length) return c.json({ error: "reposicao_aberta", msg: `Há reposição por defeito aberta (${abertas.join(", ")}). Conclua ou cancele antes de expedir.` }, 409);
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
  await c.env.DB.prepare(`UPDATE expedicao SET ${sets.join(", ")} WHERE pedido_id = ?`)
    .bind(...binds)
    .run();

  // Registra a entrada na nova fase (linha do tempo), só quando a fase muda.
  if (novaFase !== atual.fase) await registrarEvento(c.env, pedido_id, novaFase, novoStatus);
  return c.json({ ok: true });
});

// TODOS OS PEDIDOS: lista geral com a fase atual, a etapa e a linha do tempo
// (por onde passou e quanto tempo ficou em cada fase). Filtros por mês e setor.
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
    const atras = (setoresProd.get(p.pedido_id) || []).some((s) => idxFase(s) < idxFase("expedicao"));
    if (exp && !(exp.fase === "expedicao" && atras)) faseAtual = exp.fase;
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
