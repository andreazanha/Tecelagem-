// Área de PRODUTOS: catálogo, estoque, ficha técnica, insumos, baixa de insumos
// e histórico. Tudo em tabelas novas — não toca no fluxo de pedidos/produção.
import { movimentarUmaVez, jaExecutada } from "../mov-seguro";
import { Hono, type Context } from "hono";
import type { Env } from "../index";
import { gerarRelatorioEstoque, type LinhaEstoque } from "../pdf";
import { enviarPush } from "../push-send";
import { colsBulk } from "./materiais";
import { enviarWhatsapp } from "./atendimento";
import { exigirFuncao, exigirAlgumaPagina } from "../permissoes";
import { usuarioLogado } from "../sessao";
import { refsForaDeLinha } from "../catalogo-regras";
import { travaForaDeLinha } from "../producao-especial";

// Lembrete recorrente (chamado pelo cron): enquanto houver reposição PENDENTE,
// reenvia o push. A mesma tag substitui o aviso anterior (não empilha).
export async function lembreteReposicao(env: Env): Promise<void> {
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM reposicao_alertas WHERE status = 'pendente'").first<{ n: number }>();
  const n = Number(row?.n) || 0;
  if (!n) return;
  await enviarPush(env, {
    titulo: "⚠️ Reposição aguardando aprovação",
    corpo: n === 1 ? "1 pedido de reposição montado, aguardando sua aprovação." : `${n} pedidos de reposição montados, aguardando aprovação.`,
    url: "/produtos?aba=reposicao",
    tag: "reposicao",
  });
}

const uid = () => crypto.randomUUID();
const num = (v: unknown) => Math.max(0, Number(v) || 0);
const str = (v: unknown) => String(v ?? "").trim() || null;

// Normaliza uma lista de números de WhatsApp: tira espaços, remove vazios e duplicados,
// preservando a ordem. Usada ao salvar e ao ler os avisos de entrada no estoque.
function normalizarNumerosEstoque(brutos: unknown[]): string[] {
  const vistos = new Set<string>();
  const out: string[] = [];
  for (const b of brutos) {
    const n = String(b ?? "").trim();
    if (!n || vistos.has(n)) continue;
    vistos.add(n);
    out.push(n);
  }
  return out;
}

// Lê o config 'estoque_whatsapp' aceitando: JSON array (novo), ou texto único /
// separado por vírgula ou quebra de linha (formatos antigos).
function parseNumerosEstoque(valor: string | null | undefined): string[] {
  const raw = (valor || "").trim();
  if (!raw) return [];
  if (raw.startsWith("[")) {
    try {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return normalizarNumerosEstoque(arr);
    } catch { /* cai no split abaixo */ }
  }
  return normalizarNumerosEstoque(raw.split(/[,\n;]+/));
}

// Grava uma linha no histórico da área de produtos (data/usuário/descrição).
async function log(env: Env, tipo: string, descricao: string, usuario?: string | null, refId?: string | null) {
  await env.DB.prepare(
    "INSERT INTO produtos_log (id, tipo, descricao, usuario, ref_id) VALUES (?, ?, ?, ?, ?)"
  )
    .bind(uid(), tipo, descricao, (usuario || "").trim() || null, refId || null)
    .run();
}

const normTxt = (s: unknown) => String(s || "").trim().toLowerCase();
type ProdLite = { id: string; nome: string; ref: string | null; cor: string | null; tamanho: string | null };
type ItemLite = { produto?: string; ref?: string | null; cor_grade?: string | null; tamanho?: string | null; qtd?: number };

// Casa um item de pedido a um produto cadastrado (pela referência; refina por cor/tamanho).
export function casarProduto(it: ItemLite, prods: ProdLite[]): ProdLite | null {
  let cand = prods.filter((p) => p.ref && normTxt(p.ref) === normTxt(it.ref));
  if (cand.length > 1) {
    const fino = cand.filter((p) => normTxt(p.cor) === normTxt(it.cor_grade) && normTxt(p.tamanho) === normTxt(it.tamanho));
    if (fino.length) cand = fino;
  }
  return cand[0] || null;
}

// Quantidade a repor para o estoque voltar ao patamar "mínimo + reposição".
// No mínimo, produz a reposição pré-definida; se o estoque caiu ABAIXO do mínimo,
// produz a mais para cobrir o buraco (é isso que faz o pedido "aumentar" quando
// o estoque baixa mais enquanto a aprovação não sai).
function qtdRepor(min: number, qtd: number, est: number): number {
  const alvo = min + qtd; // patamar-alvo após a reposição
  return Math.max(1, Math.trunc(Math.max(qtd, alvo - est)));
}

// Verifica se um produto atingiu o mínimo. Se sim, MONTA automaticamente um pedido
// de reposição (que fica AGUARDANDO APROVAÇÃO humana, fora da produção) e abre um
// alerta ligado a ele. Se já existe um alerta pendente e o estoque caiu mais, apenas
// ATUALIZA a quantidade do pedido montado. Retorna o alerta (p/ o aviso/push).
export async function verificarReposicao(
  env: Env,
  produtoId: string
): Promise<{ id: string; nome: string; qtd: number; estoque: number; min: number; atualizado?: boolean } | null> {
  const p = await env.DB.prepare("SELECT nome, ref, cor, tamanho, estoque, estoque_min, reposicao_qtd, ativo FROM produtos WHERE id = ?")
    .bind(produtoId)
    .first<{ nome: string; ref: string | null; cor: string | null; tamanho: string | null; estoque: number; estoque_min: number; reposicao_qtd: number; ativo: number }>();
  if (!p || !p.ativo) return null;
  const min = Number(p.estoque_min) || 0, est = Number(p.estoque) || 0, base = Number(p.reposicao_qtd) || 0;
  if (min <= 0 || base <= 0 || est > min) return null; // não precisa repor
  if (p.ref && (await refsForaDeLinha(env)).includes(p.ref.toLowerCase())) return null; // fora de linha não repõe sozinho
  const qtd = qtdRepor(min, base, est);

  const ja = await env.DB.prepare(
    "SELECT id, pedido_id, qtd_sugerida FROM reposicao_alertas WHERE produto_id = ? AND status = 'pendente' LIMIT 1"
  ).bind(produtoId).first<{ id: string; pedido_id: string | null; qtd_sugerida: number }>();

  if (ja) {
    // Já tem um pedido montado aguardando aprovação. Se o estoque baixou mais e a
    // quantidade necessária cresceu, atualiza o pedido (e o alerta).
    if (qtd > (Number(ja.qtd_sugerida) || 0)) {
      const stmts = [
        env.DB.prepare("UPDATE reposicao_alertas SET qtd_sugerida = ?, estoque_no_alerta = ? WHERE id = ?").bind(qtd, est, ja.id),
      ];
      if (ja.pedido_id) {
        stmts.push(env.DB.prepare("UPDATE pedido_itens SET qtd = ? WHERE pedido_id = ?").bind(qtd, ja.pedido_id));
      }
      await env.DB.batch(stmts);
      await log(env, "estoque", `Reposição atualizada: ${p.nome} agora produzir ${qtd} (estoque caiu para ${est}, aguardando aprovação)`, null, produtoId);
      return { id: ja.id, nome: p.nome, qtd, estoque: est, min, atualizado: true };
    }
    return null; // sem mudança
  }

  // Monta o pedido de reposição (aguardando aprovação — fora da produção até aprovar).
  const alertaId = uid();
  const pedidoId = uid();
  const numero = "REP-" + pedidoId.slice(0, 6).toUpperCase();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO pedidos (id, numero_erp, cliente_nome, tipo, reposicao, data_pedido, observacao, status, bloqueado)
       VALUES (?, ?, 'REPOSIÇÃO INTERNA', 'auto', 1, date('now'), 'Reposição automática de estoque (aguardando aprovação)', 'aguardando_aprovacao', 1)`
    ).bind(pedidoId, numero),
    env.DB.prepare(
      `INSERT INTO pedido_itens (id, pedido_id, produto, ref, cor_grade, tamanho, qtd, parte, kit, valor_unit)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'kit', 1, 0)`
    ).bind(uid(), pedidoId, p.nome, p.ref, p.cor, p.tamanho, qtd),
    env.DB.prepare(
      "INSERT INTO reposicao_alertas (id, produto_id, qtd_sugerida, estoque_no_alerta, estoque_min, pedido_id) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(alertaId, produtoId, qtd, est, min, pedidoId),
  ]);
  await log(env, "estoque", `Reposição montada: ${p.nome} × ${qtd} (${numero}) — estoque ${est} ≤ mínimo ${min}, aguardando aprovação`, null, produtoId);
  return { id: alertaId, nome: p.nome, qtd, estoque: est, min };
}

// Onde as peças de um pedido estão na produção (setor/status de cada parte).
export async function localizacaoProducao(env: Env, pedidoId: string) {
  const { results } = await env.DB.prepare(
    "SELECT parte, setor, status FROM producao WHERE pedido_id = ?"
  ).bind(pedidoId).all<{ parte: string; setor: string; status: string }>();
  return results;
}

/** Pedido apagado: devolve ao estoque o que a pronta entrega tinha baixado (uma vez só). */
export async function estornarProntaEntrega(env: Env, pedidoId: string) {
  const { results } = await env.DB.prepare("SELECT produto_id, qtd, pedido_numero FROM produto_mov WHERE pedido_id=? AND origem='pronta-entrega' AND tipo='saida'")
    .bind(pedidoId).all<{ produto_id: string; qtd: number; pedido_numero: string | null }>();
  if (!results?.length) return;
  const stmts = [env.DB.prepare("INSERT INTO chaves_operacao (chave) VALUES (?)").bind("estorno-pronta:" + pedidoId)];
  for (const m of results) {
    stmts.push(
      env.DB.prepare("INSERT INTO produto_mov (id, produto_id, tipo, origem, qtd, pedido_id, pedido_numero, observacao) VALUES (?, ?, 'entrada', 'estorno', ?, ?, ?, 'Pedido excluído: pronta entrega devolvida')")
        .bind(crypto.randomUUID(), m.produto_id, m.qtd, pedidoId, m.pedido_numero),
      env.DB.prepare("UPDATE produtos SET estoque = estoque + ?, atualizado_em = datetime('now') WHERE id = ?").bind(m.qtd, m.produto_id),
    );
  }
  try { await env.DB.batch(stmts); }
  catch (e) { if (!String(e).includes("chaves_operacao")) throw e; }
}

// Baixa AUTOMÁTICA das peças de PRONTA ENTREGA no estoque de produtos (ao gerar os PDFs).
// Idempotente: se já baixou este pedido, não repete. Retorna o que ficou sem vínculo.
type ProdEstoque = ProdLite & { estoque: number };
export async function baixaProntaEntrega(
  env: Env,
  pedido: { id: string; numero: string },
  kitItens: ItemLite[]
): Promise<{
  baixados: number;
  jaBaixado: boolean;
  semVinculo: (ItemLite & { qtd: number })[];
  insuficientes: (ItemLite & { qtd: number; tinha: number; faltou: number })[];
  alertas: { id: string; nome: string; qtd: number; estoque: number; min: number }[];
}> {
  const ja = await env.DB.prepare("SELECT 1 FROM produto_mov WHERE pedido_id = ? AND origem = 'pronta-entrega' LIMIT 1").bind(pedido.id).first();
  if (ja) return { baixados: 0, jaBaixado: true, semVinculo: [], insuficientes: [], alertas: [] };
  const { results: prods } = await env.DB.prepare("SELECT id, nome, ref, cor, tamanho, estoque FROM produtos WHERE ativo = 1").all<ProdEstoque>();
  const semVinculo: (ItemLite & { qtd: number })[] = [];
  const insuficientes: (ItemLite & { qtd: number; tinha: number; faltou: number })[] = [];
  const alertas: { id: string; nome: string; qtd: number; estoque: number; min: number }[] = [];
  let baixados = 0;
  const saidas: D1PreparedStatement[] = [];
  const mexidos: string[] = [];
  for (const it of kitItens) {
    const qtd = Math.max(0, Math.trunc(Number(it.qtd) || 0));
    if (qtd <= 0) continue;
    const match = casarProduto(it, prods) as ProdEstoque | null;
    if (!match) { semVinculo.push({ ...it, qtd }); continue; }
    // produto existe mas sem estoque suficiente → registra (o cliente vai saber que está em produção)
    const tinha = Number(match.estoque) || 0;
    if (tinha < qtd) insuficientes.push({ ...it, qtd, tinha, faltou: qtd - tinha });
    saidas.push(
      env.DB.prepare(
        `INSERT INTO produto_mov (id, produto_id, tipo, origem, qtd, pedido_id, pedido_numero, observacao)
         VALUES (?, ?, 'saida', 'pronta-entrega', ?, ?, ?, ?)`
      ).bind(uid(), match.id, qtd, pedido.id, pedido.numero, `Baixa automática (pronta entrega) — pedido ${pedido.numero}`),
      env.DB.prepare("UPDATE produtos SET estoque = estoque - ?, atualizado_em = datetime('now') WHERE id = ?").bind(qtd, match.id),
    );
    match.estoque = tinha - qtd;
    mexidos.push(match.id);
    baixados++;
  }
  if (saidas.length) {
    // a chave por pedido entra no mesmo lote: duas aprovações ao mesmo tempo baixam uma vez só
    try { await env.DB.batch([env.DB.prepare("INSERT INTO chaves_operacao (chave) VALUES (?)").bind("pronta:" + pedido.id), ...saidas]); }
    catch (e) {
      if (String(e).includes("chaves_operacao")) return { baixados: 0, jaBaixado: true, semVinculo: [], insuficientes: [], alertas: [] };
      throw e;
    }
    for (const id of mexidos) { const al = await verificarReposicao(env, id); if (al) alertas.push(al); } // bateu o mínimo?
  }
  await log(env, "estoque", `Baixa automática pronta entrega ${pedido.numero}: ${baixados} produto(s)${semVinculo.length ? ` · ${semVinculo.length} sem vínculo` : ""}`, null, pedido.id);
  return { baixados, jaBaixado: false, semVinculo, insuficientes, alertas };
}

// ══════════════════════════════ PRODUTOS ══════════════════════════════
export const produtos = new Hono<{ Bindings: Env }>();

// LISTA (filtros: ?ativo=1|0|todos, ?busca=)
produtos.get("/", async (c) => {
  const ativo = c.req.query("ativo") ?? "todos";
  const busca = (c.req.query("busca") || "").trim().toLowerCase();
  let sql = "SELECT * FROM produtos";
  const binds: unknown[] = [];
  const cond: string[] = [];
  if (ativo === "1" || ativo === "0") cond.push(`ativo = ${ativo === "1" ? 1 : 0}`);
  // ?estoque=1 → só os produtos que controlam estoque (selecionados) + kits (pronta-entrega).
  if (c.req.query("estoque") === "1") cond.push("(controla_estoque = 1 OR tipo = 'kit')");
  if (cond.length) sql += " WHERE " + cond.join(" AND ");
  sql += " ORDER BY nome";
  const { results } = await c.env.DB.prepare(sql).bind(...binds).all<Record<string, unknown>>();
  const lista = busca
    ? results.filter((p) => `${p.nome} ${p.ref || ""} ${p.categoria || ""} ${p.cor || ""}`.toLowerCase().includes(busca))
    : results;
  return c.json(lista);
});

// Movimentações recentes de estoque (aba "Entradas"). ?tipo= ?origem=
produtos.get("/movimentacoes", async (c) => {
  const tipo = c.req.query("tipo") || "";
  const origem = c.req.query("origem") || "";
  const cond: string[] = [];
  if (tipo) cond.push(`m.tipo = '${tipo === "saida" ? "saida" : "entrada"}'`);
  if (origem) cond.push(`m.origem = '${["avulsa", "pedido", "ajuste"].includes(origem) ? origem : "avulsa"}'`);
  const where = cond.length ? "WHERE " + cond.join(" AND ") : "";
  const { results } = await c.env.DB.prepare(
    `SELECT m.*, p.nome AS produto_nome, p.ref AS produto_ref, p.unidade AS produto_unidade
       FROM produto_mov m LEFT JOIN produtos p ON p.id = m.produto_id
       ${where} ORDER BY m.criado_em DESC, m.rowid DESC LIMIT 300`
  ).all();
  return c.json(results);
});

// ── RELATÓRIO DE ESTOQUE (histórico entrada/saída) — SÓ GESTOR (admin) ──────────
// Junta movimentos de PRODUTOS (produto_mov) e INSUMOS/fio/etiqueta (material_mov)
// num feed único, com quem fez. Filtros: de, ate (YYYY-MM-DD), tipo (entrada|saida),
// classe (produto|insumo), busca (item), usuario. Guard "relatorios" = só admin.
produtos.get("/relatorio/estoque", async (c) => {
  const g = await exigirFuncao(c, "relatorios"); if ("erro" in g) return g.erro;
  const de = (c.req.query("de") || "").slice(0, 10);
  const ate = (c.req.query("ate") || "").slice(0, 10);
  const tipo = (c.req.query("tipo") || "").trim();           // entrada | saida
  const classe = (c.req.query("classe") || "").trim();       // produto | insumo
  const busca = (c.req.query("busca") || "").trim().toLowerCase();
  const usuario = (c.req.query("usuario") || "").trim().toLowerCase();

  // Feed unificado. tipo normalizado: produto usa pm.tipo; insumo = entrada se
  // quantidade>=0 senão saída (baixa é negativa). qtd sempre positivo pra exibir.
  const uniao =
    `SELECT pm.criado_em AS data, 'produto' AS classe,
            COALESCE(p.nome, pm.produto_id) AS item, COALESCE(p.unidade,'un') AS unidade,
            CASE WHEN pm.tipo='saida' THEN 'saida' ELSE 'entrada' END AS tipo,
            ABS(COALESCE(pm.qtd,0)) AS qtd, COALESCE(pm.usuario,'') AS usuario,
            COALESCE(pm.origem,'') AS origem, COALESCE(pm.pedido_numero, pm.pedido_id, '') AS pedido
       FROM produto_mov pm LEFT JOIN produtos p ON p.id = pm.produto_id
     UNION ALL
     SELECT mm.criado_em AS data, 'insumo' AS classe,
            COALESCE(mt.nome, mm.material_id) AS item,
            COALESCE(mt.unidade, CASE mm.fonte WHEN 'fio' THEN 'kg' WHEN 'caixas' THEN 'cx' ELSE 'un' END) AS unidade,
            CASE WHEN COALESCE(mm.quantidade,0) >= 0 THEN 'entrada' ELSE 'saida' END AS tipo,
            ABS(COALESCE(mm.quantidade,0)) AS qtd, COALESCE(mm.usuario_nome,'') AS usuario,
            COALESCE(mm.motivo, mm.fonte, '') AS origem, COALESCE(mm.pedido_id,'') AS pedido
       FROM material_mov mm LEFT JOIN materiais mt ON mt.id = mm.material_id`;

  const cond: string[] = [], binds: unknown[] = [];
  if (de) { cond.push("date(t.data) >= ?"); binds.push(de); }
  if (ate) { cond.push("date(t.data) <= ?"); binds.push(ate); }
  if (tipo === "entrada" || tipo === "saida") { cond.push("t.tipo = ?"); binds.push(tipo); }
  if (classe === "produto" || classe === "insumo") { cond.push("t.classe = ?"); binds.push(classe); }
  if (busca) { cond.push("lower(t.item) LIKE ?"); binds.push(`%${busca}%`); }
  if (usuario) { cond.push("lower(t.usuario) LIKE ?"); binds.push(`%${usuario}%`); }
  const where = cond.length ? "WHERE " + cond.join(" AND ") : "";

  const { results: movimentos } = await c.env.DB.prepare(
    `SELECT * FROM (${uniao}) t ${where} ORDER BY t.data DESC LIMIT 1000`
  ).bind(...binds).all();
  const resumo = await c.env.DB.prepare(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN t.tipo='entrada' THEN 1 ELSE 0 END) AS entradas,
            SUM(CASE WHEN t.tipo='saida' THEN 1 ELSE 0 END) AS saidas
       FROM (${uniao}) t ${where}`
  ).bind(...binds).first<{ total: number; entradas: number; saidas: number }>();
  const { results: usuarios } = await c.env.DB.prepare(
    `SELECT DISTINCT t.usuario FROM (${uniao}) t WHERE t.usuario <> '' ORDER BY t.usuario`
  ).all<{ usuario: string }>().catch(() => ({ results: [] as { usuario: string }[] }));

  return c.json({ resumo, movimentos, usuarios: (usuarios || []).map((u) => u.usuario) });
});

// RELATÓRIO DE ESTOQUE em PDF (faltas e sobras, organizado por categoria). ?so=falta
produtos.get("/relatorio-estoque/pdf", async (c) => {
  const so = c.req.query("so");
  const { results } = await c.env.DB.prepare(
    "SELECT nome, ref, categoria, cor, tamanho, tipo, unidade, estoque, estoque_min FROM produtos WHERE ativo = 1 ORDER BY categoria, nome"
  ).all<LinhaEstoque>();
  const linhas = so === "falta" ? results.filter((l) => (Number(l.estoque) || 0) < (Number(l.estoque_min) || 0)) : results;
  const bytes = await gerarRelatorioEstoque(linhas);
  return new Response(bytes, {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": 'inline; filename="relatorio-estoque.pdf"' },
  });
});

// Fila de REPOSIÇÃO: pedidos já MONTADOS aguardando aprovação humana.
produtos.get("/reposicao", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT a.id, a.produto_id, a.qtd_sugerida, a.estoque_no_alerta, a.estoque_min, a.status, a.pedido_id, a.criado_em,
            p.nome AS produto_nome, p.ref, p.cor, p.tamanho, p.unidade, p.estoque,
            ped.numero_erp AS pedido_numero
       FROM reposicao_alertas a JOIN produtos p ON p.id = a.produto_id
       LEFT JOIN pedidos ped ON ped.id = a.pedido_id
      WHERE a.status = 'pendente' ORDER BY a.criado_em DESC`
  ).all();
  return c.json(results);
});

// APROVA a reposição montada: libera o pedido para a produção (status → novo).
// (Mantém o caminho antigo /gerar como sinônimo.)
async function aprovarReposicao(c: Context<{ Bindings: Env }>) {
  const alertaId = c.req.param("id");
  const b = await c.req.json<{ usuario?: string }>().catch(() => ({}) as { usuario?: string });
  const a = await c.env.DB.prepare("SELECT * FROM reposicao_alertas WHERE id = ?").bind(alertaId).first<Record<string, unknown>>();
  if (!a) return c.json({ error: "alerta não encontrado" }, 404);
  if (a.status !== "pendente") return c.json({ error: "esta reposição já foi resolvida" }, 409);
  const p = await c.env.DB.prepare("SELECT nome, ref FROM produtos WHERE id = ?").bind(a.produto_id as string).first<{ nome: string; ref: string | null }>();
  // alerta antigo de um modelo que saiu de linha: só com autorização de produção especial
  const autor = await usuarioLogado(c.env, c);
  const especial = await travaForaDeLinha(c.env, { id: autor?.id || "", nome: autor?.nome }, [p?.ref || ""], (b as { autorizar_producao_especial?: boolean }).autorizar_producao_especial === true);
  if ("recusa" in especial) return c.json(especial.recusa, 409);
  let pedidoId = a.pedido_id as string | null;
  let numero = "";
  const qtd = Math.max(0, Math.trunc(Number(a.qtd_sugerida) || 0));

  if (pedidoId) {
    // Pedido já montado: só libera para a produção.
    const ped = await c.env.DB.prepare("SELECT numero_erp FROM pedidos WHERE id = ?").bind(pedidoId).first<{ numero_erp: string | null }>();
    numero = ped?.numero_erp || "REP-" + pedidoId.slice(0, 6).toUpperCase();
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE pedidos SET status = 'novo', bloqueado = 1, observacao = ? WHERE id = ?").bind(["Reposição automática de estoque", especial.nota].filter(Boolean).join(" "), pedidoId),
      c.env.DB.prepare("UPDATE reposicao_alertas SET status = 'gerado', resolvido_em = datetime('now') WHERE id = ?").bind(alertaId),
    ]);
  } else {
    // Alerta antigo sem pedido montado: cria o pedido já liberado.
    const prod = await c.env.DB.prepare("SELECT nome, ref, cor, tamanho FROM produtos WHERE id = ?").bind(a.produto_id as string).first<{ nome: string; ref: string | null; cor: string | null; tamanho: string | null }>();
    if (!prod) return c.json({ error: "produto não encontrado" }, 404);
    pedidoId = uid();
    numero = "REP-" + pedidoId.slice(0, 6).toUpperCase();
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO pedidos (id, numero_erp, cliente_nome, tipo, reposicao, data_pedido, observacao, status, bloqueado)
         VALUES (?, ?, 'REPOSIÇÃO INTERNA', 'auto', 1, date('now'), ?, 'novo', 1)`
      ).bind(pedidoId, numero, ["Reposição automática de estoque", especial.nota].filter(Boolean).join(" ")),
      c.env.DB.prepare(
        `INSERT INTO pedido_itens (id, pedido_id, produto, ref, cor_grade, tamanho, qtd, parte, kit, valor_unit)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'kit', 1, 0)`
      ).bind(uid(), pedidoId, prod.nome, prod.ref, prod.cor, prod.tamanho, qtd),
      c.env.DB.prepare("UPDATE reposicao_alertas SET status = 'gerado', pedido_id = ?, resolvido_em = datetime('now') WHERE id = ?").bind(pedidoId, alertaId),
    ]);
  }
  await log(c.env, "estoque", `Reposição aprovada: ${p?.nome || ""} × ${qtd} (${numero}) — liberada para produção`, b.usuario, a.produto_id as string);
  return c.json({ ok: true, pedido_id: pedidoId, numero });
}
produtos.post("/reposicao/:id/aprovar", aprovarReposicao);
produtos.post("/reposicao/:id/gerar", aprovarReposicao);

// Ignora/cancela a reposição: descarta o pedido montado (ainda não estava na produção).
produtos.post("/reposicao/:id/ignorar", async (c) => {
  const alertaId = c.req.param("id");
  const a = await c.env.DB.prepare("SELECT pedido_id FROM reposicao_alertas WHERE id = ? AND status = 'pendente'").bind(alertaId).first<{ pedido_id: string | null }>();
  const stmts = [
    c.env.DB.prepare("UPDATE reposicao_alertas SET status = 'ignorado', resolvido_em = datetime('now') WHERE id = ? AND status = 'pendente'").bind(alertaId),
  ];
  if (a?.pedido_id) {
    stmts.push(c.env.DB.prepare("DELETE FROM pedido_itens WHERE pedido_id = ?").bind(a.pedido_id));
    stmts.push(c.env.DB.prepare("DELETE FROM pedidos WHERE id = ? AND status = 'aguardando_aprovacao'").bind(a.pedido_id));
  }
  await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

// Histórico geral (aba "Histórico"). ?tipo=
produtos.get("/log", async (c) => {
  const tipo = c.req.query("tipo") || "";
  const where = tipo ? "WHERE tipo = ?" : "";
  const stmt = c.env.DB.prepare(`SELECT * FROM produtos_log ${where} ORDER BY criado_em DESC, rowid DESC LIMIT 400`);
  const { results } = await (tipo ? stmt.bind(tipo) : stmt).all();
  return c.json(results);
});

// Itens de um pedido já existente, casados com produtos pela referência (entrada por pedido).
produtos.get("/pedido/:pedidoId/itens", async (c) => {
  const pedidoId = c.req.param("pedidoId");
  const ped = await c.env.DB.prepare("SELECT id, numero_erp, codigo_pai FROM pedidos WHERE id = ?")
    .bind(pedidoId)
    .first<{ id: string; numero_erp: string | null; codigo_pai: string | null }>();
  if (!ped) return c.json({ error: "pedido não encontrado" }, 404);
  const { results: itens } = await c.env.DB.prepare(
    "SELECT produto, ref, cor_grade, tamanho, SUM(qtd) AS qtd FROM pedido_itens WHERE pedido_id = ? GROUP BY produto, ref, cor_grade, tamanho"
  )
    .bind(pedidoId)
    .all<{ produto: string; ref: string | null; cor_grade: string | null; tamanho: string | null; qtd: number }>();
  const { results: prods } = await c.env.DB.prepare("SELECT id, nome, ref, cor, tamanho FROM produtos WHERE ativo = 1").all<ProdLite>();
  const casados = itens.map((it) => {
    const match = casarProduto(it, prods);
    return {
      ref: it.ref,
      produto: it.produto,
      cor: it.cor_grade,
      tamanho: it.tamanho,
      qtd: Number(it.qtd) || 0,
      produto_id: match?.id || null,
      produto_nome: match?.nome || null,
    };
  });
  // localização na produção (onde estão as peças) — ajuda quando falta vínculo
  const producao = await localizacaoProducao(c.env, pedidoId);
  return c.json({ pedido: { id: ped.id, numero: ped.codigo_pai || ped.numero_erp || ped.id.slice(0, 8) }, itens: casados, producao });
});

// Prévia dos insumos a baixar de uma ENTRADA (ficha × quantidade da entrada).
produtos.get("/mov/:movId/baixa-preview", async (c) => {
  const movId = c.req.param("movId");
  const mov = await c.env.DB.prepare("SELECT * FROM produto_mov WHERE id = ?")
    .bind(movId)
    .first<Record<string, unknown>>();
  if (!mov) return c.json({ error: "movimentação não encontrada" }, 404);
  const { results: ficha } = await c.env.DB.prepare(
    "SELECT * FROM produto_insumos WHERE produto_id = ?"
  )
    .bind(mov.produto_id as string)
    .all<Record<string, unknown>>();
  const qtdEntrada = Number(mov.qtd) || 0;
  const linhas = [] as Record<string, unknown>[];
  for (const f of ficha) {
    let estoque: number | null = null;
    if (f.insumo_id) {
      const ins = await c.env.DB.prepare("SELECT estoque FROM insumos WHERE id = ?").bind(f.insumo_id as string).first<{ estoque: number }>();
      estoque = ins ? Number(ins.estoque) : null;
    }
    linhas.push({
      insumo_id: f.insumo_id,
      nome: f.nome,
      tipo: f.tipo,
      unidade: f.unidade,
      qtd_por_unidade: Number(f.qtd_por_unidade) || 0,
      qtd_total: (Number(f.qtd_por_unidade) || 0) * qtdEntrada,
      estoque_atual: estoque,
      vinculado: !!f.insumo_id,
    });
  }
  return c.json({ ja_baixado: !!Number(mov.insumos_baixados), qtd_entrada: qtdEntrada, linhas });
});

// Um produto + sua ficha técnica.
produtos.get("/:id", async (c) => {
  const id = c.req.param("id");
  const p = await c.env.DB.prepare("SELECT * FROM produtos WHERE id = ?").bind(id).first();
  if (!p) return c.json({ error: "produto não encontrado" }, 404);
  const { results: ficha } = await c.env.DB.prepare("SELECT * FROM produto_insumos WHERE produto_id = ? ORDER BY rowid").bind(id).all();
  const { results: kit } = await c.env.DB.prepare("SELECT * FROM produto_kit WHERE kit_id = ? ORDER BY rowid").bind(id).all();
  return c.json({ ...p, ficha, kit });
});

// Movimentações de estoque de um produto (extrato).
produtos.get("/:id/movs", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT * FROM produto_mov WHERE produto_id = ? ORDER BY criado_em DESC, rowid DESC LIMIT 200"
  )
    .bind(c.req.param("id"))
    .all();
  return c.json(results);
});

// Foto do produto (R2).
produtos.get("/:id/foto", async (c) => {
  const obj = await c.env.BUCKET.get(`produtos/${c.req.param("id")}`);
  if (!obj) return c.json({ error: "sem foto" }, 404);
  return new Response(obj.body, {
    headers: { "Content-Type": obj.httpMetadata?.contentType || "image/png", "Cache-Control": "no-cache" },
  });
});

// CADASTRO RÁPIDO por VARIAÇÕES: cria de uma vez um produto por combinação de
// COR × TAMANHO (mesmo nome/ref/categoria). Pula os que já existem
// (nome+ref+tamanho+cor). Aceita só cores, só tamanhos, ou os dois (faz o cruzamento).
produtos.post("/bulk-cores", async (c) => {
  const b = await c.req.json<{ nome?: string; ref?: string; categoria?: string; unidade?: string; tipo?: string; estoque_min?: number; reposicao_qtd?: number; cores?: string[]; tamanhos?: string[]; usuario?: string }>().catch(() => ({}) as Record<string, never>);
  const nome = String(b.nome || "").trim();
  if (!nome) return c.json({ error: "informe o nome do produto" }, 400);
  const cores = [...new Set((b.cores || []).map((x) => String(x || "").trim()).filter(Boolean))];
  const tamanhos = [...new Set((b.tamanhos || []).map((x) => String(x || "").trim()).filter(Boolean))];
  if (!cores.length && !tamanhos.length) return c.json({ error: "selecione pelo menos uma cor ou um tamanho" }, 400);

  const ref = String(b.ref || "").trim() || null;
  const categoria = String(b.categoria || "").trim() || null;
  const unidade = String(b.unidade || "un").trim() || "un";
  const tipo = b.tipo === "kit" ? "kit" : "avulso";
  const estMin = num(b.estoque_min);
  const repo = num(b.reposicao_qtd);

  // se um dos eixos ficar vazio, usa [null] para não multiplicar por zero
  const listaCor: (string | null)[] = cores.length ? cores : [null];
  const listaTam: (string | null)[] = tamanhos.length ? tamanhos : [null];

  const chave = (n: unknown, r: unknown, t: unknown, co: unknown) => `${String(n || "").trim()}|${String(r || "").trim()}|${String(t || "").trim()}|${String(co || "").trim()}`.toLowerCase();
  const { results: existentes } = await c.env.DB.prepare("SELECT nome, ref, tamanho, cor FROM produtos").all<{ nome: string; ref: string | null; tamanho: string | null; cor: string | null }>();
  const jaTem = new Set(existentes.map((p) => chave(p.nome, p.ref, p.tamanho, p.cor)));

  const stmts: D1PreparedStatement[] = [];
  const criados: { nome: string; cor: string | null; tamanho: string | null }[] = [];
  let pulados = 0;
  for (const cor of listaCor) {
    for (const tam of listaTam) {
      if (jaTem.has(chave(nome, ref, tam, cor))) { pulados++; continue; }
      jaTem.add(chave(nome, ref, tam, cor));
      stmts.push(
        c.env.DB.prepare(
          `INSERT INTO produtos (id, nome, ref, categoria, tamanho, cor, unidade, tipo, estoque_min, reposicao_qtd, ativo, atualizado_em)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, datetime('now'))`
        ).bind(uid(), nome, ref, categoria, tam, cor, unidade, tipo, estMin, repo)
      );
      criados.push({ nome, cor, tamanho: tam });
    }
  }
  if (stmts.length) await c.env.DB.batch(stmts);
  await log(c.env, "produto", `Cadastro rápido: ${nome} em ${criados.length} variação(ões)${pulados ? ` (${pulados} já existiam)` : ""}`, b.usuario, null);
  return c.json({ ok: true, criados, pulados });
});

// CRIA/ATUALIZA produto (upsert por id).
produtos.post("/", async (c) => {
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
  const nome = String(b.nome || "").trim();
  if (!nome) return c.json({ error: "nome é obrigatório" }, 400);
  const existe = b.id ? await c.env.DB.prepare("SELECT id FROM produtos WHERE id = ?").bind(b.id as string).first() : null;
  const id = (b.id as string) || uid();
  const tipo = b.tipo === "kit" ? "kit" : "avulso";
  // Kit é pronta-entrega por natureza → sempre controla estoque.
  const controla = tipo === "kit" || b.controla_estoque === true || b.controla_estoque === 1 ? 1 : 0;
  await c.env.DB.prepare(
    `INSERT INTO produtos (id, nome, ref, categoria, tamanho, cor, tipo_fio, unidade, tipo, estoque_min, reposicao_qtd, controla_estoque, ativo, observacao, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(id) DO UPDATE SET nome = excluded.nome, ref = excluded.ref, categoria = excluded.categoria,
       tamanho = excluded.tamanho, cor = excluded.cor, tipo_fio = excluded.tipo_fio, unidade = excluded.unidade,
       tipo = excluded.tipo, estoque_min = excluded.estoque_min, reposicao_qtd = excluded.reposicao_qtd,
       controla_estoque = excluded.controla_estoque, ativo = excluded.ativo, observacao = excluded.observacao, atualizado_em = datetime('now')`
  )
    .bind(
      id,
      nome,
      String(b.ref || "").trim() || null,
      String(b.categoria || "").trim() || null,
      String(b.tamanho || "").trim() || null,
      String(b.cor || "").trim() || null,
      String(b.tipo_fio || "").trim() || null,
      String(b.unidade || "un").trim() || "un",
      tipo,
      num(b.estoque_min),
      num(b.reposicao_qtd),
      controla,
      b.ativo === false || b.ativo === 0 ? 0 : 1,
      String(b.observacao || "").trim() || null
    )
    .run();
  await log(c.env, "produto", `${existe ? "Produto editado" : "Produto criado"}: ${nome}`, b.usuario as string, id);
  return c.json({ id, nome }, existe ? 200 : 201);
});

// Ativar/desativar.
produtos.post("/:id/ativo", async (c) => {
  const id = c.req.param("id");
  const b = await c.req.json<{ ativo?: boolean; usuario?: string }>().catch(() => ({}) as { ativo?: boolean; usuario?: string });
  const v = b.ativo ? 1 : 0;
  const p = await c.env.DB.prepare("SELECT nome FROM produtos WHERE id = ?").bind(id).first<{ nome: string }>();
  await c.env.DB.prepare("UPDATE produtos SET ativo = ?, atualizado_em = datetime('now') WHERE id = ?").bind(v, id).run();
  await log(c.env, "produto", `Produto ${v ? "ativado" : "desativado"}: ${p?.nome || id}`, b.usuario, id);
  return c.json({ ok: true, ativo: !!v });
});

// Marca/desmarca um produto como parte do estoque de pronta-entrega.
produtos.post("/:id/estoque-flag", async (c) => {
  const id = c.req.param("id");
  const b = await c.req.json<{ on?: boolean; usuario?: string }>().catch(() => ({}) as { on?: boolean; usuario?: string });
  const v = b.on ? 1 : 0;
  const p = await c.env.DB.prepare("SELECT nome FROM produtos WHERE id = ?").bind(id).first<{ nome: string }>();
  await c.env.DB.prepare("UPDATE produtos SET controla_estoque = ?, atualizado_em = datetime('now') WHERE id = ?").bind(v, id).run();
  await log(c.env, "estoque", `${p?.nome || id} ${v ? "adicionado ao" : "removido do"} estoque de pronta-entrega`, b.usuario, id);
  return c.json({ ok: true, controla_estoque: !!v });
});

// EXCLUI produto (mantém as movimentações no histórico).
produtos.delete("/:id", async (c) => {
  const id = c.req.param("id");
  const p = await c.env.DB.prepare("SELECT nome FROM produtos WHERE id = ?").bind(id).first<{ nome: string }>();
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM produto_insumos WHERE produto_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM produtos WHERE id = ?").bind(id),
  ]);
  await c.env.BUCKET.delete(`produtos/${id}`).catch(() => {});
  await log(c.env, "produto", `Produto excluído: ${p?.nome || id}`, c.req.query("usuario"), id);
  return c.json({ ok: true });
});

// FOTO (multipart) → R2.
produtos.post("/:id/foto", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.parseBody();
  const file = body["file"];
  if (!(file instanceof File)) return c.json({ error: "arquivo ausente" }, 400);
  const key = `produtos/${id}`;
  await c.env.BUCKET.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: file.type || "image/png" } });
  await c.env.DB.prepare("UPDATE produtos SET foto_key = ?, atualizado_em = datetime('now') WHERE id = ?").bind(key, id).run();
  return c.json({ ok: true, foto_key: key });
});

produtos.delete("/:id/foto", async (c) => {
  const id = c.req.param("id");
  await c.env.BUCKET.delete(`produtos/${id}`).catch(() => {});
  await c.env.DB.prepare("UPDATE produtos SET foto_key = NULL WHERE id = ?").bind(id).run();
  return c.json({ ok: true });
});

// MOVIMENTAÇÃO de estoque (entrada/saída avulsa ou ajuste).
produtos.post("/:id/mov", async (c) => {
  const feita = await jaExecutada(c); if (feita) return feita;
  const id = c.req.param("id");
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
  const tipo = b.tipo === "saida" ? "saida" : "entrada";
  const origem = ["avulsa", "ajuste"].includes(String(b.origem)) ? String(b.origem) : "avulsa";
  const qtd = num(b.qtd);
  if (qtd <= 0) return c.json({ error: "quantidade deve ser maior que zero" }, 400);
  if (origem === "ajuste") {
    const g = await exigirFuncao(c, "estoque.ajuste"); if ("erro" in g) return g.erro;
    if (!String(b.observacao || "").trim()) return c.json({ error: "motivo_obrigatorio", msg: "Escreva o motivo do ajuste." }, 400);
  }
  const p = await c.env.DB.prepare("SELECT nome, estoque, unidade FROM produtos WHERE id = ?").bind(id).first<{ nome: string; estoque: number; unidade: string }>();
  if (!p) return c.json({ error: "produto não encontrado" }, 404);
  const delta = tipo === "entrada" ? qtd : -qtd;
  const movId = uid();
  const observacao = String(b.observacao || "").trim() || null;
  const resposta: Record<string, unknown> = { ok: true, mov_id: movId, estoque: Number(p.estoque) + delta, alerta: null };
  return movimentarUmaVez(c, { tipo, origem, qtd, observacao }, [
    c.env.DB.prepare(
      `INSERT INTO produto_mov (id, produto_id, tipo, origem, qtd, usuario, observacao) VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(movId, id, tipo, origem, qtd, (String(b.usuario || "").trim() || null), observacao),
    c.env.DB.prepare("UPDATE produtos SET estoque = estoque + ?, atualizado_em = datetime('now') WHERE id = ?").bind(delta, id),
  ], resposta, async () => {
    await log(c.env, "estoque", `${tipo === "entrada" ? "Entrada" : "Saída"} ${qtd} ${p.unidade} — ${p.nome} (${origem})`, b.usuario as string, id);
    // Saída pode ter atingido o mínimo → abre alerta de reposição.
    resposta.alerta = tipo === "saida" ? await verificarReposicao(c.env, id) : null;
  });
});

// ENTRADA POR PEDIDO: cria entradas a partir dos itens escolhidos de um pedido.
produtos.post("/entrada-pedido", async (c) => {
  const feita = await jaExecutada(c); if (feita) return feita;
  const b = await c.req.json<{ pedido_id?: string; pedido_numero?: string; usuario?: string; itens?: { produto_id?: string; qtd?: number; observacao?: string }[] }>().catch(() => ({}) as Record<string, never>);
  const itens = (b.itens || []).filter((i) => i.produto_id && num(i.qtd) > 0);
  if (!itens.length) return c.json({ error: "selecione ao menos um item com produto e quantidade" }, 400);
  const criadas: { produto_id: string; mov_id: string; qtd: number }[] = [];
  const stmts: D1PreparedStatement[] = [];
  for (const it of itens) {
    const qtd = num(it.qtd);
    const movId = uid();
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO produto_mov (id, produto_id, tipo, origem, qtd, pedido_id, pedido_numero, usuario, observacao)
         VALUES (?, ?, 'entrada', 'pedido', ?, ?, ?, ?, ?)`
      ).bind(movId, it.produto_id!, qtd, b.pedido_id || null, b.pedido_numero || null, (b.usuario || "").trim() || null, (it.observacao || "").trim() || null),
      c.env.DB.prepare("UPDATE produtos SET estoque = estoque + ?, atualizado_em = datetime('now') WHERE id = ?").bind(qtd, it.produto_id!),
    );
    criadas.push({ produto_id: it.produto_id!, mov_id: movId, qtd });
  }
  const conteudo = { pedido: b.pedido_id || b.pedido_numero || null, itens: itens.map((i) => [i.produto_id, num(i.qtd), i.observacao || ""]) };
  return movimentarUmaVez(c, conteudo, stmts, { ok: true, criadas }, async () => {
  await log(c.env, "estoque", `Entrada por pedido ${b.pedido_numero || ""}: ${criadas.length} produto(s)`, b.usuario, b.pedido_id);

  // Aviso automático no WhatsApp (um ou mais números cadastrados em config 'estoque_whatsapp'):
  // modelo · cor · tamanho · quantidade de cada peça que entrou. Best-effort (não trava a entrada).
  try {
    const cfgRow = await c.env.DB.prepare("SELECT valor FROM config WHERE chave='estoque_whatsapp'").first<{ valor: string | null }>();
    const numeros = parseNumerosEstoque(cfgRow?.valor);
    if (numeros.length && criadas.length) {
      const ids = criadas.map((x) => x.produto_id);
      const ph = ids.map(() => "?").join(",");
      const { results: prods } = await c.env.DB.prepare(`SELECT id, nome, cor, tamanho FROM produtos WHERE id IN (${ph})`)
        .bind(...ids).all<{ id: string; nome: string; cor: string | null; tamanho: string | null }>();
      const byId = new Map(prods.map((p) => [p.id, p]));
      const linhas = criadas.map((x) => {
        const p = byId.get(x.produto_id);
        const partes = [p?.nome || "produto", p?.cor, p?.tamanho].filter(Boolean).join(" · ");
        return `• ${partes}: ${x.qtd} pç`;
      });
      const texto = `📦 *Entrada no estoque*${b.pedido_numero ? ` — Pedido ${b.pedido_numero}` : ""}\n\n${linhas.join("\n")}`;
      for (const numero of numeros) {
        c.executionCtx.waitUntil(enviarWhatsapp(c.env, numero, { tipo: "texto", texto }).then(() => {}).catch(() => {}));
      }
    }
  } catch { /* aviso é best-effort */ }
  });
});

// Números de WhatsApp que recebem o aviso automático de ENTRADA no estoque.
// Armazenados como JSON array em config 'estoque_whatsapp'; aceita formatos antigos
// (texto único ou separado por vírgula/quebra de linha) por compatibilidade.
produtos.get("/estoque-wpp", async (c) => {
  const row = await c.env.DB.prepare("SELECT valor FROM config WHERE chave='estoque_whatsapp'").first<{ valor: string | null }>().catch(() => null);
  const numeros = parseNumerosEstoque(row?.valor);
  return c.json({ numeros, numero: numeros[0] || "" });
});
produtos.post("/estoque-wpp", async (c) => {
  const b = await c.req.json<{ numeros?: string[]; numero?: string }>().catch(() => ({}) as { numeros?: string[]; numero?: string });
  const brutos = Array.isArray(b.numeros) ? b.numeros : (b.numero != null ? [b.numero] : []);
  const numeros = normalizarNumerosEstoque(brutos);
  await c.env.DB.prepare(
    "INSERT INTO config (chave, valor, atualizado_em) VALUES ('estoque_whatsapp', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')"
  ).bind(JSON.stringify(numeros)).run();
  return c.json({ ok: true, numeros });
});

// Cria os produtos (avulsos) dos itens de um pedido que AINDA não existem no
// catálogo (casados por ref/cor/tamanho). Não duplica. Reutilizado na criação do
// pedido (automático ao subir/salvar o PDF) e no botão de cadastro manual.
export async function cadastrarProdutosDoPedido(env: Env, pedidoId: string, usuario?: string | null): Promise<{ criados: number; nomes: string[] }> {
  const { results: itens } = await env.DB.prepare(
    "SELECT produto, ref, cor_grade, tamanho FROM pedido_itens WHERE pedido_id = ? GROUP BY produto, ref, cor_grade, tamanho"
  ).bind(pedidoId).all<{ produto: string; ref: string | null; cor_grade: string | null; tamanho: string | null }>();
  const { results: prods } = await env.DB.prepare("SELECT id, nome, ref, cor, tamanho FROM produtos WHERE ativo = 1").all<ProdLite>();
  const nomes: string[] = [];
  for (const it of itens) {
    if (!String(it.produto || "").trim()) continue;
    if (casarProduto(it, prods)) continue; // já existe produto vinculável
    const id = uid();
    await env.DB.prepare(
      `INSERT INTO produtos (id, nome, ref, cor, tamanho, unidade, tipo, ativo) VALUES (?, ?, ?, ?, ?, 'un', 'avulso', 1)`
    ).bind(id, it.produto.trim(), String(it.ref || "").trim() || null, String(it.cor_grade || "").trim() || null, String(it.tamanho || "").trim() || null).run();
    prods.push({ id, nome: it.produto, ref: it.ref, cor: it.cor_grade, tamanho: it.tamanho }); // evita duplicar iguais no mesmo pedido
    nomes.push(it.produto.trim());
  }
  if (nomes.length) await log(env, "produto", `Cadastro automático via pedido: ${nomes.length} produto(s)`, usuario, pedidoId);
  return { criados: nomes.length, nomes };
}

// CADASTRO AUTOMÁTICO a partir de um pedido (botão manual / pedidos antigos).
produtos.post("/cadastrar-do-pedido", async (c) => {
  const g = await exigirAlgumaPagina(c, ["producao", "passadoria", "corte", "costura", "revisao", "expedicao", "produtos", "cadastros", "pedidos"]); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ pedido_id?: string; usuario?: string }>().catch(() => ({}) as { pedido_id?: string; usuario?: string });
  if (!b.pedido_id) return c.json({ error: "pedido_id é obrigatório" }, 400);
  const r = await cadastrarProdutosDoPedido(c.env, b.pedido_id, b.usuario);
  return c.json({ ok: true, ...r });
});

// FICHA TÉCNICA: substitui a lista de insumos do produto.
produtos.post("/:id/ficha", async (c) => {
  const id = c.req.param("id");
  const b = await c.req.json<{ usuario?: string; itens?: Record<string, unknown>[] }>().catch(() => ({}) as { usuario?: string; itens?: Record<string, unknown>[] });
  const p = await c.env.DB.prepare("SELECT nome FROM produtos WHERE id = ?").bind(id).first<{ nome: string }>();
  if (!p) return c.json({ error: "produto não encontrado" }, 404);
  const linhas = (b.itens || []).filter((i) => String(i.nome || "").trim());
  const stmts: D1PreparedStatement[] = [c.env.DB.prepare("DELETE FROM produto_insumos WHERE produto_id = ?").bind(id)];
  for (const l of linhas) {
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO produto_insumos (id, produto_id, insumo_id, nome, tipo, qtd_por_unidade, unidade, observacao)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        uid(),
        id,
        (l.insumo_id as string) || null,
        String(l.nome).trim(),
        String(l.tipo || "").trim() || null,
        num(l.qtd_por_unidade),
        String(l.unidade || "").trim() || null,
        String(l.observacao || "").trim() || null
      )
    );
  }
  await c.env.DB.batch(stmts);
  await log(c.env, "ficha", `Ficha técnica atualizada: ${p.nome} (${linhas.length} insumo(s))`, b.usuario, id);
  return c.json({ ok: true, total: linhas.length });
});

// COMPOSIÇÃO DO KIT: substitui a lista de produtos que compõem o kit.
produtos.post("/:id/kit", async (c) => {
  const id = c.req.param("id");
  const b = await c.req.json<{ usuario?: string; itens?: Record<string, unknown>[] }>().catch(() => ({}) as { usuario?: string; itens?: Record<string, unknown>[] });
  const p = await c.env.DB.prepare("SELECT nome FROM produtos WHERE id = ?").bind(id).first<{ nome: string }>();
  if (!p) return c.json({ error: "produto não encontrado" }, 404);
  const linhas = (b.itens || []).filter((i) => String(i.nome || "").trim() && num(i.qtd) > 0);
  const stmts: D1PreparedStatement[] = [c.env.DB.prepare("DELETE FROM produto_kit WHERE kit_id = ?").bind(id)];
  for (const l of linhas) {
    stmts.push(
      c.env.DB.prepare(
        "INSERT INTO produto_kit (id, kit_id, componente_id, nome, qtd, observacao) VALUES (?, ?, ?, ?, ?, ?)"
      ).bind(uid(), id, (l.componente_id as string) || null, String(l.nome).trim(), num(l.qtd), String(l.observacao || "").trim() || null)
    );
  }
  await c.env.DB.batch(stmts);
  await log(c.env, "produto", `Composição do kit atualizada: ${p.nome} (${linhas.length} produto(s))`, b.usuario, id);
  return c.json({ ok: true, total: linhas.length });
});

// BAIXA DE INSUMOS de uma entrada (aplica a prévia; deduz o estoque dos insumos vinculados).
produtos.post("/mov/:movId/baixar-insumos", async (c) => {
  const movId = c.req.param("movId");
  const b = await c.req.json<{ usuario?: string }>().catch(() => ({}) as { usuario?: string });
  const mov = await c.env.DB.prepare("SELECT * FROM produto_mov WHERE id = ?").bind(movId).first<Record<string, unknown>>();
  if (!mov) return c.json({ error: "movimentação não encontrada" }, 404);
  if (Number(mov.insumos_baixados)) return c.json({ error: "os insumos desta entrada já foram baixados" }, 409);
  const prod = await c.env.DB.prepare("SELECT nome FROM produtos WHERE id = ?").bind(mov.produto_id as string).first<{ nome: string }>();
  const { results: ficha } = await c.env.DB.prepare("SELECT * FROM produto_insumos WHERE produto_id = ?").bind(mov.produto_id as string).all<Record<string, unknown>>();
  const qtdEntrada = Number(mov.qtd) || 0;
  const stmts: D1PreparedStatement[] = [];
  let baixados = 0;
  for (const f of ficha) {
    if (!f.insumo_id) continue; // só baixa insumos vinculados ao cadastro
    const total = (Number(f.qtd_por_unidade) || 0) * qtdEntrada;
    if (total <= 0) continue;
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO insumo_mov (id, insumo_id, tipo, origem, qtd, produto_mov_id, usuario, observacao)
         VALUES (?, ?, 'saida', 'ficha', ?, ?, ?, ?)`
      ).bind(uid(), f.insumo_id as string, total, movId, (b.usuario || "").trim() || null, `Baixa por entrada de ${prod?.nome || ""}`)
    );
    stmts.push(c.env.DB.prepare("UPDATE insumos SET estoque = estoque - ?, atualizado_em = datetime('now') WHERE id = ?").bind(total, f.insumo_id as string));
    baixados++;
  }
  stmts.push(c.env.DB.prepare("UPDATE produto_mov SET insumos_baixados = 1 WHERE id = ?").bind(movId));
  // o banco (gatilho) recusa o lote inteiro se os insumos desta entrada já saíram
  try { await c.env.DB.batch(stmts); }
  catch (e) {
    if (String(e).includes("insumos_ja_baixados")) return c.json({ error: "os insumos desta entrada já foram baixados" }, 409);
    throw e;
  }
  await log(c.env, "baixa", `Baixa de insumos: ${prod?.nome || ""} × ${qtdEntrada} (${baixados} insumo(s))`, b.usuario, mov.produto_id as string);
  return c.json({ ok: true, baixados });
});

// ══════════════════════════════ INSUMOS ══════════════════════════════
export const insumos = new Hono<{ Bindings: Env }>();

insumos.get("/", async (c) => {
  const ativo = c.req.query("ativo") ?? "todos";
  const busca = (c.req.query("busca") || "").trim().toLowerCase();
  let sql = "SELECT i.*, f.nome AS fornecedor_nome FROM insumos i LEFT JOIN fornecedores f ON f.id = i.fornecedor_id";
  if (ativo === "1" || ativo === "0") sql += ` WHERE i.ativo = ${ativo === "1" ? 1 : 0}`;
  sql += " ORDER BY i.nome";
  const { results } = await c.env.DB.prepare(sql).all<Record<string, unknown>>();
  const lista = busca
    ? results.filter((i) => `${i.nome} ${i.categoria || ""} ${i.cor || ""} ${i.codigo || ""} ${i.fornecedor_nome || ""}`.toLowerCase().includes(busca))
    : results;
  return c.json(lista);
});

// ── Listas próprias do insumo: CATEGORIAS e CORES (separadas das cores de produto) ──
for (const [rota, tabela] of [["categorias", "insumo_categorias"], ["cores", "insumo_cores"]] as const) {
  insumos.get(`/${rota}`, async (c) => {
    const { results } = await c.env.DB.prepare(`SELECT id, nome FROM ${tabela} ORDER BY nome`).all();
    return c.json(results);
  });
  insumos.post(`/${rota}`, async (c) => {
    const b = await c.req.json<{ nome?: string }>().catch(() => ({}) as { nome?: string });
    const nome = String(b.nome || "").trim();
    if (!nome) return c.json({ error: "nome é obrigatório" }, 400);
    await c.env.DB.prepare(`INSERT INTO ${tabela} (id, nome) VALUES (?, ?) ON CONFLICT(nome) DO NOTHING`).bind(uid(), nome).run();
    const row = await c.env.DB.prepare(`SELECT id, nome FROM ${tabela} WHERE nome = ?`).bind(nome).first();
    return c.json(row, 201);
  });
  insumos.delete(`/${rota}/:nome`, async (c) => {
    await c.env.DB.prepare(`DELETE FROM ${tabela} WHERE nome = ?`).bind(decodeURIComponent(c.req.param("nome"))).run();
    return c.json({ ok: true });
  });
}

insumos.get("/:id/movs", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT * FROM insumo_mov WHERE insumo_id = ? ORDER BY criado_em DESC, rowid DESC LIMIT 200"
  )
    .bind(c.req.param("id"))
    .all();
  return c.json(results);
});

insumos.post("/", async (c) => {
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
  const nome = String(b.nome || "").trim();
  if (!nome) return c.json({ error: "nome é obrigatório" }, 400);
  const existe = b.id ? await c.env.DB.prepare("SELECT id FROM insumos WHERE id = ?").bind(b.id as string).first() : null;
  const id = (b.id as string) || uid();
  await c.env.DB.prepare(
    `INSERT INTO insumos (id, nome, categoria, cor, unidade, codigo, estoque_min, fornecedor_id, ativo, observacao, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(id) DO UPDATE SET nome = excluded.nome, categoria = excluded.categoria, cor = excluded.cor, unidade = excluded.unidade,
       codigo = excluded.codigo, estoque_min = excluded.estoque_min, fornecedor_id = excluded.fornecedor_id, ativo = excluded.ativo,
       observacao = excluded.observacao, atualizado_em = datetime('now')`
  )
    .bind(
      id,
      nome,
      String(b.categoria || "").trim() || null,
      String(b.cor || "").trim() || null,
      String(b.unidade || "un").trim() || "un",
      String(b.codigo || "").trim() || null,
      num(b.estoque_min),
      String(b.fornecedor_id || "").trim() || null,
      b.ativo === false || b.ativo === 0 ? 0 : 1,
      String(b.observacao || "").trim() || null
    )
    .run();
  await log(c.env, "insumo", `${existe ? "Insumo editado" : "Insumo criado"}: ${nome}`, b.usuario as string, id);
  return c.json({ id, nome }, existe ? 200 : 201);
});

// CADASTRO RÁPIDO por cores: cria de uma vez um insumo por cor. O nome fica igual
// (ex.: "Zíper") e a COR vai no campo próprio — pula os que já existem (nome+cor).
insumos.post("/bulk-cores", async (c) => {
  const b = await c.req.json<{ base?: string; cores?: string[]; categoria?: string; unidade?: string; estoque_min?: number; codigo?: string; fornecedor_id?: string; observacao?: string; usuario?: string }>().catch(() => ({}) as Record<string, never>);
  const base = String(b.base || "").trim();
  if (!base) return c.json({ error: "informe o nome-base (ex.: Zíper)" }, 400);
  const cores = [...new Set((b.cores || []).map((x) => String(x || "").trim()).filter(Boolean))];
  if (!cores.length) return c.json({ error: "selecione ao menos uma cor" }, 400);

  const chave = (n: unknown, co: unknown) => `${String(n || "").trim()}|${String(co || "").trim()}`.toLowerCase();
  const { results: existentes } = await c.env.DB.prepare("SELECT nome, cor FROM insumos").all<{ nome: string; cor: string | null }>();
  const jaTem = new Set(existentes.map((x) => chave(x.nome, x.cor)));

  const categoria = String(b.categoria || "").trim() || null;
  const unidade = String(b.unidade || "un").trim() || "un";
  const estMin = num(b.estoque_min);
  const obs = String(b.observacao || "").trim() || null;
  const codigo = String(b.codigo || "").trim();
  const fornecedor = String(b.fornecedor_id || "").trim() || null;

  const stmts: D1PreparedStatement[] = [];
  const criados: { nome: string; cor: string }[] = [];
  let pulados = 0;
  for (const cor of cores) {
    if (jaTem.has(chave(base, cor))) { pulados++; continue; }
    jaTem.add(chave(base, cor));
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO insumos (id, nome, categoria, cor, unidade, codigo, estoque_min, fornecedor_id, ativo, observacao, atualizado_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, datetime('now'))`
      ).bind(uid(), base, categoria, cor, unidade, codigo ? `${codigo}-${cor}` : null, estMin, fornecedor, obs)
    );
    criados.push({ nome: base, cor });
  }
  if (stmts.length) await c.env.DB.batch(stmts);
  await log(c.env, "insumo", `Cadastro rápido: ${base} em ${criados.length} cor(es)${pulados ? ` (${pulados} já existiam)` : ""}`, b.usuario, null);
  return c.json({ ok: true, criados, pulados });
});

insumos.post("/:id/ativo", async (c) => {
  const id = c.req.param("id");
  const b = await c.req.json<{ ativo?: boolean; usuario?: string }>().catch(() => ({}) as { ativo?: boolean; usuario?: string });
  const v = b.ativo ? 1 : 0;
  const i = await c.env.DB.prepare("SELECT nome FROM insumos WHERE id = ?").bind(id).first<{ nome: string }>();
  await c.env.DB.prepare("UPDATE insumos SET ativo = ?, atualizado_em = datetime('now') WHERE id = ?").bind(v, id).run();
  await log(c.env, "insumo", `Insumo ${v ? "ativado" : "desativado"}: ${i?.nome || id}`, b.usuario, id);
  return c.json({ ok: true, ativo: !!v });
});

insumos.delete("/:id", async (c) => {
  const id = c.req.param("id");
  const i = await c.env.DB.prepare("SELECT nome FROM insumos WHERE id = ?").bind(id).first<{ nome: string }>();
  await c.env.DB.prepare("DELETE FROM insumos WHERE id = ?").bind(id).run();
  await log(c.env, "insumo", `Insumo excluído: ${i?.nome || id}`, c.req.query("usuario"), id);
  return c.json({ ok: true });
});

// Movimentação de estoque do insumo (entrada/saída avulsa ou ajuste).
insumos.post("/:id/mov", async (c) => {
  const feita = await jaExecutada(c); if (feita) return feita;
  const id = c.req.param("id");
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
  const tipo = b.tipo === "saida" ? "saida" : "entrada";
  const origem = ["avulsa", "ajuste"].includes(String(b.origem)) ? String(b.origem) : "avulsa";
  const qtd = num(b.qtd);
  if (qtd <= 0) return c.json({ error: "quantidade deve ser maior que zero" }, 400);
  if (origem === "ajuste") {
    const g = await exigirFuncao(c, "estoque.ajuste"); if ("erro" in g) return g.erro;
    if (!String(b.observacao || "").trim()) return c.json({ error: "motivo_obrigatorio", msg: "Escreva o motivo do ajuste." }, 400);
  }
  const i = await c.env.DB.prepare("SELECT nome, estoque, unidade FROM insumos WHERE id = ?").bind(id).first<{ nome: string; estoque: number; unidade: string }>();
  if (!i) return c.json({ error: "insumo não encontrado" }, 404);
  const delta = tipo === "entrada" ? qtd : -qtd;
  const observacao = String(b.observacao || "").trim() || null;
  return movimentarUmaVez(c, { tipo, origem, qtd, observacao }, [
    c.env.DB.prepare(
      `INSERT INTO insumo_mov (id, insumo_id, tipo, origem, qtd, usuario, observacao) VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(uid(), id, tipo, origem, qtd, (String(b.usuario || "").trim() || null), observacao),
    c.env.DB.prepare("UPDATE insumos SET estoque = estoque + ?, atualizado_em = datetime('now') WHERE id = ?").bind(delta, id),
  ], { ok: true, estoque: Number(i.estoque) + delta }, async () => {
    await log(c.env, "insumo", `${tipo === "entrada" ? "Entrada" : "Saída"} ${qtd} ${i.unidade} — ${i.nome} (${origem})`, b.usuario as string, id);
  });
});

// ── FORNECEDORES (base para ordem de compra) ─────────────────────────────────
export const fornecedores = new Hono<{ Bindings: Env }>();

fornecedores.get("/", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, nome, contato, telefone, email, cnpj, observacao, forma_pagamento, ativo FROM fornecedores ORDER BY nome"
  ).all();
  return c.json(results);
});

fornecedores.post("/", async (c) => {
  const b = await c.req.json<{ id?: string; nome?: string; contato?: string; telefone?: string; email?: string; cnpj?: string; observacao?: string; forma_pagamento?: string; ativo?: boolean | number }>().catch(() => ({}) as Record<string, never>);
  const nome = String(b.nome || "").trim();
  if (!nome) return c.json({ error: "nome é obrigatório" }, 400);
  const existe = b.id ? await c.env.DB.prepare("SELECT id FROM fornecedores WHERE id = ?").bind(b.id).first() : null;
  const id = b.id || uid();
  await c.env.DB.prepare(
    `INSERT INTO fornecedores (id, nome, contato, telefone, email, cnpj, observacao, forma_pagamento, ativo)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET nome = excluded.nome, contato = excluded.contato, telefone = excluded.telefone,
       email = excluded.email, cnpj = excluded.cnpj, observacao = excluded.observacao,
       forma_pagamento = excluded.forma_pagamento, ativo = excluded.ativo`
  )
    .bind(id, nome, str(b.contato), str(b.telefone), str(b.email), str(b.cnpj), str(b.observacao), (b.forma_pagamento || "").trim() || null, b.ativo === false || b.ativo === 0 ? 0 : 1)
    .run();
  return c.json({ id, nome }, existe ? 200 : 201);
});

// COLAR EM MASSA: uma linha = um fornecedor. Colunas por Tab/;/, na ordem
// nome · contato · telefone · email. Só o nome é obrigatório; nome repetido é ignorado.
fornecedores.post("/bulk", async (c) => {
  const b = await c.req.json<{ texto?: string }>().catch(() => ({}) as Record<string, unknown>);
  const linhas = String(b.texto || "").split(/[\r\n]+/).map((s) => s.trim()).filter(Boolean);
  const parsed: { nome: string; contato: string | null; telefone: string | null; email: string | null }[] = [];
  const vistos = new Set<string>();
  let total = 0;
  for (const linha of linhas) {
    const p = colsBulk(linha);
    const nome = p[0] || "";
    if (!nome) continue;
    total++;
    if (vistos.has(nome.toLowerCase())) continue;
    vistos.add(nome.toLowerCase());
    parsed.push({ nome, contato: p[1] || null, telefone: p[2] || null, email: p[3] || null });
  }
  if (!total) return c.json({ error: "nenhum fornecedor reconhecido", exemplo: "Coats;João;(11) 99999-0000;joao@coats.com" }, 400);

  const { results: exist } = await c.env.DB.prepare("SELECT nome FROM fornecedores").all<{ nome: string }>();
  const jaTinha = new Set(exist.map((x) => x.nome.toLowerCase()));
  const novos = parsed.filter((p) => !jaTinha.has(p.nome.toLowerCase())).map((p) => ({ ...p, id: uid() }));
  const stmts = novos.map((p) =>
    c.env.DB.prepare("INSERT INTO fornecedores (id, nome, contato, telefone, email, ativo) VALUES (?, ?, ?, ?, ?, 1)")
      .bind(p.id, p.nome, p.contato, p.telefone, p.email)
  );
  if (stmts.length) await c.env.DB.batch(stmts);
  return c.json({ total, criados: novos.length, ignorados: total - novos.length, ids: novos.map((p) => p.id) }, 201);
});

fornecedores.delete("/:id", async (c) => {
  const id = c.req.param("id");
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE insumos SET fornecedor_id = NULL WHERE fornecedor_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM fornecedores WHERE id = ?").bind(id),
  ]);
  return c.json({ ok: true });
});

// ── Formas de pagamento (lista gerenciável; usada no fornecedor e na ordem) ─────
export const formasPagamento = new Hono<{ Bindings: Env }>();

formasPagamento.get("/", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, nome, ordem, ativo FROM formas_pagamento ORDER BY ordem, nome"
  ).all();
  return c.json(results);
});

formasPagamento.post("/", async (c) => {
  const b = await c.req.json<{ id?: string; nome?: string; ordem?: number; ativo?: boolean | number }>().catch(() => ({}) as Record<string, never>);
  const nome = String(b.nome || "").trim();
  if (!nome) return c.json({ error: "nome é obrigatório" }, 400);
  const existe = b.id ? await c.env.DB.prepare("SELECT id FROM formas_pagamento WHERE id = ?").bind(b.id).first() : null;
  const id = b.id || uid();
  const ordem = Number.isFinite(Number(b.ordem)) ? Number(b.ordem) : 0;
  await c.env.DB.prepare(
    `INSERT INTO formas_pagamento (id, nome, ordem, ativo)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET nome = excluded.nome, ordem = excluded.ordem, ativo = excluded.ativo`
  ).bind(id, nome, ordem, b.ativo === false || b.ativo === 0 ? 0 : 1).run();
  return c.json({ id, nome }, existe ? 200 : 201);
});

formasPagamento.delete("/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM formas_pagamento WHERE id = ?").bind(c.req.param("id")).run();
  return c.json({ ok: true });
});
