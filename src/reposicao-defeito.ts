// REPOSIÇÃO POR DEFEITO — ordem complementar ligada ao pedido que está em produção.
// Não mexe em quantidade, valor, Syntech, estoque nem nos cards (`producao`) do pedido: o original segue como está.
// A peça é controlada pela etiqueta dela (peca_codigo): no descarte a antiga é anulada e nasce "<código>-R1";
// no retrabalho a etiqueta continua e volta a precisar de bipagem. A Expedição não sai com reposição aberta.
import { Hono, type Context } from "hono";
import type { Env } from "./index";
import { exigirAlgumaFuncao, exigirAlgumaPagina, permissoesDoUsuario } from "./permissoes";
import { jaExecutada, movimentarUmaVez } from "./mov-seguro";
import { garantirCodigos } from "./routes/pedidos";
import { catalogoDe } from "./routes/romaneios";
import { calcularServicos, msgPendencias, type PedidoServico } from "./servicos-costura";
import type { ItemBase } from "./classificar";

export const reposicaoDefeito = new Hono<{ Bindings: Env }>();

export const SETORES = ["tecelagem", "passadoria", "corte", "costura", "revisao"];
const IDENTIFICADO = [...SETORES, "expedicao"];
const ABERTAS = "('solicitada','aprovada')";
const PAGINAS = ["pedidos", "producao", "passadoria", "corte", "costura", "revisao", "expedicao", "romaneios"];
const QUEM_PEDE = ["producao.defeito", "pcp.liberar"];
const QUEM_APROVA = ["pcp.liberar"];
const QUEM_MOVE = ["producao.iniciar", "producao.finalizar", "producao.enviar", "producao.voltar", "producao.defeito", "pcp.liberar"];

interface Rep {
  id: string; pedido_id: string; seq: number; numero: string; tipo: "descarte" | "retrabalho"; status: string;
  setor_identificado: string; setor_inicio: string; setor_atual: string; andamento: string; motivo: string; observacao: string | null;
  romaneio_origem: string | null; romaneio_novo: string | null; pagamento_autorizado: string | null; iniciado_em: string | null; criado_por: string | null;
}
interface Peca {
  id: string; reposicao_id: string; pedido_id: string; codigo_original: string; codigo_atual: string; produto: string | null;
  ref: string | null; cor: string | null; tamanho: string | null; tipo: string | null; ativa: number; substitui: string | null;
}
interface Codigo {
  codigo: string; pedido_id: string; seq: number; produto: string | null; ref: string | null; cor: string | null; tamanho: string | null;
  tipo: string | null; kit: number; nivel: string; grupo: number | null; etiqueta: number | null; separado_em: string | null; bipado_em: string | null;
}

const erro = (c: Context<any>, codigo: string, msg: string, status = 409) => c.json({ error: codigo, msg }, status as 409);
const evento = (env: Env, r: { id: string; pedido_id: string }, acao: string, setor: string | null, por: string | null) =>
  env.DB.prepare("INSERT INTO reposicao_defeito_evento (reposicao_id, pedido_id, acao, setor, por) VALUES (?,?,?,?,?)").bind(r.id, r.pedido_id, acao, setor, por);
const lerRep = (env: Env, id: string) => env.DB.prepare("SELECT * FROM reposicao_defeito WHERE id=?").bind(id).first<Rep>();
const pecasDa = async (env: Env, id: string) =>
  (await env.DB.prepare("SELECT * FROM reposicao_defeito_peca WHERE reposicao_id=? ORDER BY codigo_original").bind(id).all<Peca>()).results || [];
const colunaCodigo = "codigo, pedido_id, seq, produto, ref, cor, tamanho, tipo, kit, nivel, grupo";

// ── travas usadas pela Expedição e pela bipagem ────────────────────────────────────────────────────────────────
/** Números das reposições que ainda seguram o pedido. */
export async function reposicoesAbertas(env: Env, pedido_id: string): Promise<string[]> {
  const { results } = await env.DB.prepare(`SELECT numero FROM reposicao_defeito WHERE pedido_id=? AND status IN ${ABERTAS} ORDER BY seq`).bind(pedido_id).all<{ numero: string }>();
  return (results || []).map((r) => r.numero);
}
/** Por que este código não pode ser bipado (ou null). */
export async function motivoDaRecusa(env: Env, pedido_id: string, codigo: string): Promise<string | null> {
  const aberta = await env.DB.prepare(
    `SELECT r.numero, r.setor_atual, r.status FROM reposicao_defeito_peca p JOIN reposicao_defeito r ON r.id=p.reposicao_id
      WHERE p.pedido_id=? AND p.codigo_atual=? AND p.ativa=1 AND r.status IN ${ABERTAS}`
  ).bind(pedido_id, codigo).first<{ numero: string; setor_atual: string; status: string }>();
  if (aberta) return aberta.status === "solicitada"
    ? `Peça com defeito informado (${aberta.numero}), aguardando o PCP. Ela não pode ser conferida.`
    : `Peça em reposição (${aberta.numero}), ainda em ${aberta.setor_atual}. Bipe só depois da revisão.`;
  const trocada = await env.DB.prepare(
    `SELECT p.codigo_atual, r.numero FROM reposicao_defeito_peca p JOIN reposicao_defeito r ON r.id=p.reposicao_id
      WHERE p.pedido_id=? AND p.codigo_original=? AND p.codigo_atual<>p.codigo_original AND r.status<>'cancelada'`
  ).bind(pedido_id, codigo).first<{ codigo_atual: string; numero: string }>();
  return trocada ? `Peça DESCARTADA por defeito (${trocada.numero}). Não conta. A etiqueta que vale é ${trocada.codigo_atual}.` : null;
}

// ── consultas ──────────────────────────────────────────────────────────────────────────────────────────────────
async function comDetalhes(env: Env, reps: (Rep & Record<string, unknown>)[]) {
  if (!reps.length) return [];
  const ids = JSON.stringify(reps.map((r) => r.id));
  const { results: pecas } = await env.DB.prepare("SELECT * FROM reposicao_defeito_peca WHERE reposicao_id IN (SELECT value FROM json_each(?)) ORDER BY codigo_original").bind(ids).all<Peca>();
  const { results: eventos } = await env.DB.prepare("SELECT reposicao_id, acao, setor, por, em FROM reposicao_defeito_evento WHERE reposicao_id IN (SELECT value FROM json_each(?)) ORDER BY id").bind(ids).all<{ reposicao_id: string }>();
  return reps.map((r) => {
    const minhas = (pecas || []).filter((p) => p.reposicao_id === r.id);
    return {
      ...r, qtd: minhas.length, qtd_concluida: r.status === "concluida" ? minhas.length : 0,
      pecas: minhas, eventos: (eventos || []).filter((e) => e.reposicao_id === r.id),
    };
  });
}
const SELECAO = `SELECT r.*, COALESCE(p.codigo_pai, p.numero_erp) AS pedido_numero, p.cliente_nome FROM reposicao_defeito r JOIN pedidos p ON p.id=r.pedido_id WHERE COALESCE(p.status,'')<>'excluido'`;

// Lista para o PCP (todas) e para o setor (?setor=costura&abertas=1).
reposicaoDefeito.get("/", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  const setor = c.req.query("setor") || "";
  const abertas = c.req.query("abertas") === "1" || !!setor;
  const { results } = await c.env.DB.prepare(
    `${SELECAO} ${abertas ? `AND r.status IN ${ABERTAS}` : ""} ${setor ? "AND r.status='aprovada' AND r.setor_atual=?1" : ""}
     ORDER BY CASE r.status WHEN 'solicitada' THEN 0 WHEN 'aprovada' THEN 1 ELSE 2 END, r.criado_em DESC LIMIT 300`
  ).bind(...(setor ? [setor] : [])).all<Rep & Record<string, unknown>>();
  const perms = g.u.admin ? null : await permissoesDoUsuario(c.env, g.u.id);
  const pode = (l: string[]) => !!g.u.admin || !perms!.configurado || l.some((f) => perms!.funcoes.has(f));
  return c.json({ reposicoes: await comDetalhes(c.env, results || []), podePedir: pode(QUEM_PEDE), podeAprovar: pode(QUEM_APROVA), admin: !!g.u.admin });
});

// Pedidos em andamento (para escolher qual teve defeito).
reposicaoDefeito.get("/pedidos", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  const busca = "%" + (c.req.query("busca") || "").trim() + "%";
  const dig = (c.req.query("busca") || "").replace(/\D/g, "");
  const { results } = await c.env.DB.prepare(
    `SELECT p.id, COALESCE(p.codigo_pai, p.numero_erp) AS numero, p.cliente_nome, p.cliente_id, p.cliente_codigo, p.cliente_cnpj FROM pedidos p
      WHERE COALESCE(p.status,'') <> 'excluido' AND COALESCE(p.reposicao,0)=0
        AND EXISTS (SELECT 1 FROM producao pr WHERE pr.pedido_id=p.id AND pr.parte NOT LIKE 'pronta-entrega%')
        AND NOT EXISTS (SELECT 1 FROM expedicao e WHERE e.pedido_id=p.id AND e.fase IN ('fiscal','transporte','entregue'))
        AND (COALESCE(p.numero_erp,'') LIKE ?1 OR COALESCE(p.codigo_pai,'') LIKE ?1 OR COALESCE(p.cliente_nome,'') LIKE ?1 OR COALESCE(p.cliente_codigo,'') LIKE ?1 OR COALESCE(p.cliente_cnpj,'') LIKE ?1
          OR EXISTS (SELECT 1 FROM clientes cl WHERE (cl.id=p.cliente_id OR (COALESCE(p.cliente_codigo,'')<>'' AND cl.codigo_erp=p.cliente_codigo) OR cl.nome=p.cliente_nome)
            AND (COALESCE(cl.razao_social,'') LIKE ?1 OR COALESCE(cl.fantasia,'') LIKE ?1 OR COALESCE(cl.codigo_erp,'') LIKE ?1 OR COALESCE(cl.cnpj,'') LIKE ?1
              OR (?2<>'' AND REPLACE(REPLACE(REPLACE(COALESCE(cl.cnpj,''),'.',''),'/',''),'-','') LIKE ?2))))
      ORDER BY p.data_entrega IS NULL, p.data_entrega LIMIT 30`
  ).bind(busca, dig.length >= 8 ? "%" + dig + "%" : "").all();
  return c.json(results || []);
});

async function pedidoElegivel(env: Env, id: string) {
  const p = await env.DB.prepare("SELECT id, COALESCE(codigo_pai, numero_erp) AS numero, numero_erp, cliente_nome, status, reposicao FROM pedidos WHERE id=?")
    .bind(id).first<{ id: string; numero: string | null; numero_erp: string | null; cliente_nome: string | null; status: string | null; reposicao: number }>();
  if (!p || p.status === "excluido") return { msg: "Pedido não encontrado." };
  if (Number(p.reposicao)) return { msg: "Reposição de estoque não usa esta função." };
  if (!(await env.DB.prepare("SELECT 1 AS x FROM producao WHERE pedido_id=? AND parte NOT LIKE 'pronta-entrega%' LIMIT 1").bind(id).first())) return { msg: "Este pedido ainda não está em produção." };
  if (await env.DB.prepare("SELECT 1 AS x FROM expedicao WHERE pedido_id=? AND fase IN ('fiscal','transporte','entregue')").bind(id).first()) return { msg: "Este pedido já saiu da Expedição." };
  return { p };
}

// Dados da janela: produtos do pedido (peça a peça), romaneios e histórico.
reposicaoDefeito.get("/pedido/:id", async (c) => {
  const g = await exigirAlgumaPagina(c, PAGINAS); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const e = await pedidoElegivel(c.env, id);
  const { results: reps } = await c.env.DB.prepare(`${SELECAO} AND r.pedido_id=? ORDER BY r.seq DESC`).bind(id).all<Rep & Record<string, unknown>>();
  const reposicoes = await comDetalhes(c.env, reps || []);
  if (!e.p) return c.json({ elegivel: false, msg: e.msg, produtos: [], romaneios: [], reposicoes });
  await garantirCodigos(c.env, id, false);
  const { results: cods } = await c.env.DB.prepare(`SELECT codigo, produto, ref, cor, tamanho, tipo, bipado_em FROM peca_codigo WHERE pedido_id=? AND nivel='peca' ORDER BY seq`).bind(id).all<Codigo>();
  const { results: ativas } = await c.env.DB.prepare(
    `SELECT p.codigo_atual, r.numero, r.status FROM reposicao_defeito_peca p JOIN reposicao_defeito r ON r.id=p.reposicao_id WHERE p.pedido_id=? AND p.ativa=1 AND r.status IN ${ABERTAS}`
  ).bind(id).all<{ codigo_atual: string; numero: string; status: string }>();
  const emUso = new Map((ativas || []).map((x) => [x.codigo_atual, x]));
  type Produto = { chave: string; produto: string; ref: string; cor: string; tamanho: string; tipo: string; original: number; repostas: number; pecas: { codigo: string; reposicao: string | null; solicitada: boolean; bipada: boolean }[] };
  const mapa = new Map<string, Produto>();
  const chaveDe = (x: { produto: string | null; ref: string | null; cor: string | null; tamanho: string | null; tipo: string | null }) => [x.ref, x.produto, x.cor, x.tamanho, x.tipo].map((v) => v || "").join("|");
  for (const k of cods || []) {
    let x = mapa.get(chaveDe(k));
    if (!x) mapa.set(chaveDe(k), (x = { chave: chaveDe(k), produto: k.produto || "", ref: k.ref || "", cor: k.cor || "", tamanho: k.tamanho || "", tipo: k.tipo || "", original: 0, repostas: 0, pecas: [] }));
    x.original++;
    const u = emUso.get(k.codigo);
    x.pecas.push({ codigo: k.codigo, reposicao: u?.numero || null, solicitada: u?.status === "solicitada", bipada: !!k.bipado_em });
  }
  for (const r of reposicoes) if (r.status !== "cancelada" && r.status !== "solicitada") for (const p of r.pecas) { const x = mapa.get(chaveDe(p)); if (x) x.repostas++; }
  const { results: roms } = await c.env.DB.prepare("SELECT pedido_id AS id, numero, costureira FROM romaneios_costura WHERE (pedido_id=?1 OR pedido_id LIKE ?1||'~%') AND COALESCE(excluido,0)=0 ORDER BY numero").bind(id).all();
  return c.json({ elegivel: true, pedido: e.p, produtos: [...mapa.values()], romaneios: roms || [], reposicoes });
});

// ── solicitar (e, para quem pode, já aprovar) ─────────────────────────────────────────────────────────────────
reposicaoDefeito.post("/", async (c) => {
  const g = await exigirAlgumaFuncao(c, QUEM_PEDE); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ pedido_id?: string; codigos?: string[]; tipo?: string; motivo?: string; observacao?: string; setor_identificado?: string; setor_inicio?: string; romaneio_origem?: string; aprovar?: boolean }>().catch(() => ({}) as Record<string, never>);
  const feita = await jaExecutada(c); if (feita) return feita;
  const codigos = [...new Set((b.codigos || []).map(String))];
  const motivo = String(b.motivo || "").trim();
  const tipo = b.tipo === "retrabalho" ? "retrabalho" : b.tipo === "descarte" ? "descarte" : "";
  const inicio = String(b.setor_inicio || ""), achado = String(b.setor_identificado || "");
  if (!codigos.length) return erro(c, "sem_peca", "Informe pelo menos uma peça com defeito.", 400);
  if (!tipo) return erro(c, "sem_tipo", "Diga se a peça será descartada ou retrabalhada.", 400);
  if (motivo.length < 3) return erro(c, "sem_motivo", "Escreva o motivo do defeito.", 400);
  if (!SETORES.includes(inicio) || !IDENTIFICADO.includes(achado)) return erro(c, "sem_setor", "Escolha o setor onde o defeito apareceu e onde a reposição começa.", 400);
  if (b.aprovar) { const a = await exigirAlgumaFuncao(c, QUEM_APROVA); if ("erro" in a) return a.erro; }
  const e = await pedidoElegivel(c.env, String(b.pedido_id || ""));
  if (!e.p) return erro(c, "pedido_nao_elegivel", e.msg!);
  const ped = e.p;
  await garantirCodigos(c.env, ped.id, false);
  const { results: achadas } = await c.env.DB.prepare(`SELECT ${colunaCodigo} FROM peca_codigo WHERE pedido_id=? AND nivel='peca' AND codigo IN (SELECT value FROM json_each(?))`)
    .bind(ped.id, JSON.stringify(codigos)).all<Codigo>();
  if ((achadas || []).length !== codigos.length) return erro(c, "peca_mudou", "Alguma etiqueta não vale mais para este pedido. Feche e abra a janela de novo.");
  // peça que já está numa reposição APROVADA e deu defeito de novo: a anterior dá lugar à nova
  const { results: antigas } = await c.env.DB.prepare(
    `SELECT p.id, p.codigo_atual, r.id AS rep, r.numero, r.status FROM reposicao_defeito_peca p JOIN reposicao_defeito r ON r.id=p.reposicao_id
      WHERE p.pedido_id=? AND p.ativa=1 AND p.codigo_atual IN (SELECT value FROM json_each(?)) AND r.status IN ${ABERTAS}`
  ).bind(ped.id, JSON.stringify(codigos)).all<{ id: string; codigo_atual: string; rep: string; numero: string; status: string }>();
  const pendente = (antigas || []).find((x) => x.status === "solicitada");
  if (pendente) return erro(c, "ja_solicitada", `A peça ${pendente.codigo_atual} já está na reposição ${pendente.numero}, aguardando o PCP.`);

  const seq = (Number((await c.env.DB.prepare("SELECT COALESCE(MAX(seq),0) AS n FROM reposicao_defeito WHERE pedido_id=?").bind(ped.id).first<{ n: number }>())?.n) || 0) + 1;
  const id = crypto.randomUUID();
  const numero = `${ped.numero || ped.id.slice(0, 6)}-D${seq}`;
  const romOrigem = String(b.romaneio_origem || "").split("~")[0] === ped.id ? String(b.romaneio_origem) : null;
  const anterior = new Map((antigas || []).map((x) => [x.codigo_atual, x]));
  const stmts = [
    c.env.DB.prepare(
      `INSERT INTO reposicao_defeito (id, pedido_id, seq, numero, tipo, status, setor_identificado, setor_inicio, setor_atual, motivo, observacao, romaneio_origem, criado_por)
       VALUES (?,?,?,?,?,'solicitada',?,?,?,?,?,?,?)`
    ).bind(id, ped.id, seq, numero, tipo, achado, inicio, inicio, motivo, String(b.observacao || "").trim() || null, romOrigem, g.u.nome),
    ...(antigas || []).map((x) => c.env.DB.prepare("UPDATE reposicao_defeito_peca SET ativa=0 WHERE id=?").bind(x.id)),
    ...(achadas || []).map((k) => c.env.DB.prepare(
      `INSERT INTO reposicao_defeito_peca (id, reposicao_id, pedido_id, codigo_original, codigo_atual, produto, ref, cor, tamanho, tipo, substitui) VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(crypto.randomUUID(), id, ped.id, k.codigo, k.codigo, k.produto, k.ref, k.cor, k.tamanho, k.tipo, anterior.get(k.codigo)?.id || null)),
    ...[...new Set((antigas || []).map((x) => x.rep))].map((rep) => c.env.DB.prepare(
      "UPDATE reposicao_defeito SET status='substituida' WHERE id=?1 AND NOT EXISTS (SELECT 1 FROM reposicao_defeito_peca WHERE reposicao_id=?1 AND ativa=1)"
    ).bind(rep)),
    evento(c.env, { id, pedido_id: ped.id }, "solicitada", achado, g.u.nome),
  ];
  try {
    const resp = await movimentarUmaVez(c, [b, seq], stmts, { ok: true, id, numero, status: "solicitada" });
    if (resp.status !== 200 || !b.aprovar) return resp;
  } catch (x) {
    if (/UNIQUE|reposicao_defeito/.test(String(x))) return erro(c, "ja_registrada", "Essa peça (ou esse número) acabou de ser registrada por outra pessoa. Atualize a tela.");
    throw x;
  }
  const r = await lerRep(c.env, id);
  if (r && r.status === "solicitada") { const falha = await aprovar(c.env, r, g.u.nome); if (falha) return erro(c, "nao_aprovada", `${numero} foi registrada, mas não aprovada: ${falha}`); }
  return c.json({ ok: true, id, numero, status: "aprovada" });
});

// Aprovar: no descarte, anula a etiqueta antiga e cria a nova; no retrabalho, só tira a bipagem. Tudo ou nada.
async function aprovar(env: Env, r: Rep, quem: string): Promise<string | null> {
  const pecas = (await pecasDa(env, r.id)).filter((p) => p.ativa);
  const { results: atuais } = await env.DB.prepare(`SELECT ${colunaCodigo}, etiqueta, separado_em, bipado_em FROM peca_codigo WHERE pedido_id=? AND codigo IN (SELECT value FROM json_each(?))`)
    .bind(r.pedido_id, JSON.stringify(pecas.map((p) => p.codigo_atual))).all<Codigo>();
  if (!pecas.length || (atuais || []).length !== pecas.length) return "as etiquetas do pedido mudaram. Cancele e registre de novo.";
  const stmts: D1PreparedStatement[] = [
    // trava: duas aprovações ao mesmo tempo — a segunda esbarra aqui e desfaz tudo
    env.DB.prepare("INSERT INTO chaves_operacao (chave) VALUES (?)").bind("repdef:aprovar:" + r.id),
    env.DB.prepare("UPDATE reposicao_defeito SET status='aprovada', aprovado_em=datetime('now'), aprovado_por=? WHERE id=?").bind(quem, r.id),
    evento(env, r, "aprovada", r.setor_inicio, quem),
  ];
  for (const p of pecas) {
    const k = atuais!.find((x) => x.codigo === p.codigo_atual)!;
    if (r.tipo === "retrabalho") {
      stmts.push(env.DB.prepare("UPDATE peca_codigo SET bipado_em=NULL, bipado_por=NULL WHERE codigo=? AND pedido_id=?").bind(k.codigo, r.pedido_id));
      continue;
    }
    const base = k.codigo.replace(/-R\d+$/, "");
    const usados = Number((await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM (SELECT codigo FROM peca_codigo WHERE codigo LIKE ?1 UNION SELECT codigo FROM peca_codigo_anulado WHERE codigo LIKE ?1)"
    ).bind(base + "-R%").first<{ n: number }>())?.n) || 0;
    const novo = `${base}-R${usados + 1}`;
    stmts.push(
      env.DB.prepare("INSERT INTO peca_codigo_anulado (codigo, pedido_id, troca_id, produto, ref, cor, tamanho, tipo, etiqueta, separado_em, anulado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .bind(k.codigo, r.pedido_id, r.id, k.produto, k.ref, k.cor, k.tamanho, k.tipo, k.etiqueta, k.separado_em, quem),
      env.DB.prepare("DELETE FROM peca_codigo WHERE codigo=? AND pedido_id=?").bind(k.codigo, r.pedido_id),
      env.DB.prepare(`INSERT INTO peca_codigo (${colunaCodigo}) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(novo, r.pedido_id, k.seq, k.produto, k.ref, k.cor, k.tamanho, k.tipo, k.kit, k.nivel, k.grupo),
      env.DB.prepare("UPDATE reposicao_defeito_peca SET codigo_atual=? WHERE id=?").bind(novo, p.id),
    );
  }
  try { await env.DB.batch(stmts); } catch (e) {
    if (String(e).includes("chaves_operacao")) return null; // já aprovada pela outra chamada
    throw e;
  }
  return null;
}

reposicaoDefeito.post("/:id/aprovar", async (c) => {
  const g = await exigirAlgumaFuncao(c, QUEM_APROVA); if ("erro" in g) return g.erro;
  const r = await lerRep(c.env, c.req.param("id"));
  if (!r) return erro(c, "nao_encontrada", "Reposição não encontrada.", 404);
  if (r.status === "aprovada") return c.json({ ok: true, repetido: true });
  if (r.status !== "solicitada") return erro(c, "situacao", "Esta reposição não está mais aguardando aprovação.");
  const e = await pedidoElegivel(c.env, r.pedido_id);
  if (!e.p) return erro(c, "pedido_nao_elegivel", e.msg!);
  const falha = await aprovar(c.env, r, g.u.nome);
  return falha ? erro(c, "nao_aprovada", `Não aprovei: ${falha}`) : c.json({ ok: true });
});

// Cancelar: devolve as etiquetas como estavam. Já em produção: só o administrador.
reposicaoDefeito.post("/:id/cancelar", async (c) => {
  const g = await exigirAlgumaFuncao(c, QUEM_PEDE); if ("erro" in g) return g.erro;
  const r = await lerRep(c.env, c.req.param("id"));
  if (!r) return erro(c, "nao_encontrada", "Reposição não encontrada.", 404);
  if (r.status === "cancelada") return c.json({ ok: true, repetido: true });
  if (r.status !== "solicitada" && r.status !== "aprovada") return erro(c, "situacao", "Reposição concluída não pode ser cancelada.");
  const motivo = String((await c.req.json<{ motivo?: string }>().catch(() => ({}) as { motivo?: string })).motivo || "").trim();
  if (motivo.length < 3) return erro(c, "sem_motivo", "Escreva o motivo do cancelamento.", 400);
  const aprovada = r.status === "aprovada";
  if (aprovada) {
    const a = await exigirAlgumaFuncao(c, QUEM_APROVA); if ("erro" in a) return a.erro;
    if ((r.iniciado_em || r.setor_atual !== r.setor_inicio) && !g.u.admin) return erro(c, "so_admin", "A reposição já está em produção: só o administrador cancela.", 403);
  }
  if (r.romaneio_novo && (await c.env.DB.prepare("SELECT 1 AS x FROM romaneios_costura WHERE pedido_id=? AND pagamento_id IS NOT NULL").bind(r.romaneio_novo).first()))
    return erro(c, "romaneio_pago", "O romaneio desta reposição já foi pago. Estorne o pagamento antes.");
  const pecas = await pecasDa(c.env, r.id);
  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare("INSERT INTO chaves_operacao (chave) VALUES (?)").bind("repdef:cancelar:" + r.id),
    c.env.DB.prepare("UPDATE reposicao_defeito SET status='cancelada', cancelada_em=datetime('now'), cancelada_por=?, cancelamento_motivo=? WHERE id=?").bind(g.u.nome, motivo, r.id),
    c.env.DB.prepare("UPDATE reposicao_defeito_peca SET ativa=0 WHERE reposicao_id=?").bind(r.id),
    evento(c.env, r, "cancelada", r.setor_atual, g.u.nome),
  ];
  if (aprovada && r.tipo === "descarte") {
    for (const p of pecas.filter((x) => x.ativa && x.codigo_atual !== x.codigo_original)) {
      const novo = await c.env.DB.prepare(`SELECT ${colunaCodigo}, bipado_em FROM peca_codigo WHERE codigo=? AND pedido_id=?`).bind(p.codigo_atual, r.pedido_id).first<Codigo>();
      if (!novo || novo.bipado_em) return erro(c, "ja_conferida", `A peça nova ${p.codigo_atual} já foi conferida ou não existe mais: não dá para cancelar.`);
      stmts.push(
        // a etiqueta nova fica anulada (o número não é reaproveitado) e a original volta a valer
        c.env.DB.prepare("INSERT INTO peca_codigo_anulado (codigo, pedido_id, troca_id, produto, ref, cor, tamanho, tipo, anulado_por) VALUES (?,?,?,?,?,?,?,?,?)")
          .bind(novo.codigo, r.pedido_id, r.id, novo.produto, novo.ref, novo.cor, novo.tamanho, novo.tipo, g.u.nome),
        c.env.DB.prepare("DELETE FROM peca_codigo WHERE codigo=? AND pedido_id=?").bind(novo.codigo, r.pedido_id),
        c.env.DB.prepare(`INSERT INTO peca_codigo (${colunaCodigo}) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
          .bind(p.codigo_original, r.pedido_id, novo.seq, novo.produto, novo.ref, novo.cor, novo.tamanho, novo.tipo, novo.kit, novo.nivel, novo.grupo),
        c.env.DB.prepare("DELETE FROM peca_codigo_anulado WHERE codigo=?").bind(p.codigo_original),
        c.env.DB.prepare("UPDATE reposicao_defeito_peca SET codigo_atual=codigo_original WHERE id=?").bind(p.id),
      );
    }
  }
  // a reposição anterior (que esta substituía) volta a valer
  for (const p of pecas.filter((x) => x.substitui)) {
    stmts.push(
      c.env.DB.prepare("UPDATE reposicao_defeito_peca SET ativa=1 WHERE id=?").bind(p.substitui),
      c.env.DB.prepare("UPDATE reposicao_defeito SET status='aprovada' WHERE status='substituida' AND id=(SELECT reposicao_id FROM reposicao_defeito_peca WHERE id=?)").bind(p.substitui),
    );
  }
  if (r.romaneio_novo) stmts.push(c.env.DB.prepare("UPDATE romaneios_costura SET excluido=1, updated_at=datetime('now') WHERE pedido_id=?").bind(r.romaneio_novo));
  try { await c.env.DB.batch(stmts); } catch (e) {
    if (String(e).includes("chaves_operacao")) return c.json({ ok: true, repetido: true });
    throw e;
  }
  return c.json({ ok: true });
});

// Andamento nos setores. A reposição anda INTEIRA (nunca quantidade digitada).
reposicaoDefeito.post("/:id/mover", async (c) => {
  const g = await exigirAlgumaFuncao(c, QUEM_MOVE); if ("erro" in g) return g.erro;
  const feita = await jaExecutada(c); if (feita) return feita;
  const b = await c.req.json<{ acao?: string; de?: string; para?: string }>().catch(() => ({}) as Record<string, never>);
  const r = await lerRep(c.env, c.req.param("id"));
  if (!r) return erro(c, "nao_encontrada", "Reposição não encontrada.", 404);
  if (r.status !== "aprovada") return erro(c, "situacao", r.status === "solicitada" ? "Aguardando aprovação do PCP." : "Esta reposição já foi encerrada.");
  if (b.de !== r.setor_atual) return erro(c, "mudou", "A reposição já mudou de setor. Atualize a tela.");
  const i = SETORES.indexOf(r.setor_atual);
  const guarda = "WHERE id=? AND status='aprovada' AND setor_atual=?";
  const stmts: D1PreparedStatement[] = [];
  if (b.acao === "iniciar") {
    if (r.andamento === "fazendo") return c.json({ ok: true, repetido: true });
    stmts.push(c.env.DB.prepare(`UPDATE reposicao_defeito SET andamento='fazendo', iniciado_em=COALESCE(iniciado_em, datetime('now')) ${guarda}`).bind(r.id, r.setor_atual), evento(c.env, r, "iniciada", r.setor_atual, g.u.nome));
  } else if (b.acao === "enviar" || b.acao === "voltar") {
    const para = b.para || SETORES[b.acao === "enviar" ? i + 1 : i - 1];
    const j = SETORES.indexOf(para);
    if (j < 0 || (b.acao === "enviar" ? j <= i : j >= i)) return erro(c, "setor", "Setor de destino inválido.", 400);
    stmts.push(c.env.DB.prepare(`UPDATE reposicao_defeito SET setor_atual=?, andamento='aguardando', iniciado_em=COALESCE(iniciado_em, datetime('now')) ${guarda}`).bind(para, r.id, r.setor_atual),
      evento(c.env, r, b.acao === "enviar" ? "enviada" : "devolvida", para, g.u.nome));
    // saiu da costura para a frente: o romaneio novo fica devolvido
    if (r.romaneio_novo && r.setor_atual === "costura" && b.acao === "enviar")
      stmts.push(c.env.DB.prepare("UPDATE romaneios_costura SET retornou=1, data_retorno_real=date('now'), retorno_em=datetime('now'), retorno_por=?, updated_at=datetime('now') WHERE pedido_id=? AND retornou=0").bind(g.u.nome, r.romaneio_novo));
  } else if (b.acao === "concluir") {
    if (r.setor_atual !== "revisao") return erro(c, "setor", "Só conclui depois da Revisão.");
    stmts.push(c.env.DB.prepare(`UPDATE reposicao_defeito SET status='concluida', andamento='aguardando', concluida_em=datetime('now'), concluida_por=? ${guarda}`).bind(g.u.nome, r.id, r.setor_atual),
      c.env.DB.prepare("UPDATE reposicao_defeito_peca SET ativa=0 WHERE reposicao_id=?").bind(r.id), evento(c.env, r, "concluida", "revisao", g.u.nome));
  } else return erro(c, "acao", "Ação desconhecida.", 400);
  return movimentarUmaVez(c, [r.id, b], stmts, { ok: true });
});

// Romaneio novo para a costureira (quando a reposição passa pela Costura). Nasce SEM valor: pagar é outra decisão.
reposicaoDefeito.post("/:id/romaneio", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["producao.enviar", "pcp.liberar"]); if ("erro" in g) return g.erro;
  const r = await lerRep(c.env, c.req.param("id"));
  if (!r) return erro(c, "nao_encontrada", "Reposição não encontrada.", 404);
  if (r.romaneio_novo) return c.json({ ok: true, repetido: true, romaneio: r.romaneio_novo });
  if (r.status !== "aprovada" || r.setor_atual !== "costura") return erro(c, "setor", "O romaneio é gerado quando a reposição está na Costura.");
  const costureira = String((await c.req.json<{ costureira?: string }>().catch(() => ({}) as { costureira?: string })).costureira || "").trim();
  if (!costureira) return erro(c, "sem_costureira", "Escolha a costureira.", 400);
  const romId = "avulso-def-" + r.id;
  const ped = await c.env.DB.prepare("SELECT cliente_nome FROM pedidos WHERE id=?").bind(r.pedido_id).first<{ cliente_nome: string | null }>();
  const linhas = await servicosDa(c.env, r);
  if (linhas.pendencias.length) return erro(c, "servicos_pendentes", msgPendencias(linhas.pendencias));
  try {
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO romaneios_costura (pedido_id, numero, cliente, costureira, total_pecas, total_valor, data_saida, servicos, gerado_por, updated_at)
         VALUES (?,?,?,?,?,0,date('now'),?,?,datetime('now'))`
      ).bind(romId, r.numero, ped?.cliente_nome || null, costureira, linhas.pecas, JSON.stringify(linhas.linhas.map((l) => ({ ...l, valorUnit: 0, total: 0 }))), g.u.nome),
      c.env.DB.prepare("UPDATE reposicao_defeito SET romaneio_novo=? WHERE id=?").bind(romId, r.id),
      evento(c.env, r, "romaneio para " + costureira, "costura", g.u.nome),
    ]);
  } catch (e) {
    if (String(e).includes("UNIQUE")) return c.json({ ok: true, repetido: true, romaneio: romId });
    throw e;
  }
  return c.json({ ok: true, romaneio: romId });
});

async function servicosDa(env: Env, r: Rep) {
  const pecas = await pecasDa(env, r.id);
  const { results: itens } = await env.DB.prepare("SELECT produto, ref, cor_grade, tamanho, qtd, parte, kit, origem, origem_cliente FROM pedido_itens WHERE pedido_id=?").bind(r.pedido_id).all<ItemBase>();
  const cat = await catalogoDe(env);
  const norma = (v: unknown) => String(v || "").trim().toUpperCase();
  const levados: ItemBase[] = pecas.map((p) => {
    const it = (itens || []).find((x) => norma(x.ref) === norma(p.ref) && norma(x.tamanho) === norma(p.tamanho)) || (itens || []).find((x) => norma(x.ref) === norma(p.ref));
    // peça de dentro de um kit: o serviço é o da PEÇA (peseira, almofada…), não o do kit inteiro
    const solta = { produto: `${p.tipo || ""} ${p.produto || ""}`.trim(), ref: p.ref || "", cor_grade: p.cor || "", tamanho: p.tamanho || "", parte: "unico", kit: 0 };
    return { ...(it && !it.kit ? it : solta), qtd: 1, tamanho: p.tamanho || it?.tamanho || "" } as ItemBase;
  });
  const ped = await env.DB.prepare("SELECT id, numero_erp, codigo_pai, cliente_id, cliente_cnpj, cliente_nome FROM pedidos WHERE id=?").bind(r.pedido_id).first<PedidoServico>();
  const { linhas, totalValor, pendencias } = await calcularServicos(env, ped!, levados, false, cat);
  return { linhas, totalValor, pendencias, pecas: pecas.length };
}

// Conferência do defeito: quem cuida do pagamento decide que o serviço refeito será pago (valor da tabela).
reposicaoDefeito.post("/:id/autorizar-pagamento", async (c) => {
  const g = await exigirAlgumaPagina(c, ["romaneios"]); if ("erro" in g) return g.erro;
  const r = await lerRep(c.env, c.req.param("id"));
  if (!r?.romaneio_novo) return erro(c, "sem_romaneio", "Gere o romaneio da reposição antes.");
  if (r.status === "cancelada") return erro(c, "situacao", "Reposição cancelada.");
  const { linhas, totalValor, pendencias } = await servicosDa(c.env, r);
  if (pendencias.length) return erro(c, "servicos_pendentes", msgPendencias(pendencias));
  const u = await c.env.DB.prepare("UPDATE romaneios_costura SET total_valor=?, servicos=?, updated_at=datetime('now') WHERE pedido_id=? AND pagamento_id IS NULL AND total_valor=0")
    .bind(totalValor, JSON.stringify(linhas), r.romaneio_novo).run();
  if (!u.meta.changes) return c.json({ ok: true, repetido: true });
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE reposicao_defeito SET pagamento_autorizado=? WHERE id=?").bind(g.u.nome, r.id),
    evento(c.env, r, "pagamento autorizado", null, g.u.nome),
  ]);
  return c.json({ ok: true, valor: totalValor });
});
