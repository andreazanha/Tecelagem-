// CONTAS A PAGAR — listar, criar (com parcelamento), pagar (juros/desconto),
// editar, cancelar, excluir, resumo (KPIs).
import { Hono } from "hono";
import type { Env } from "../index";
import type { UsuarioAuth } from "../sessao";
import { novoId } from "../sessao";

const app = new Hono<{ Bindings: Env; Variables: { usuario: UsuarioAuth } }>();

const round2 = (x: number) => Math.round((Number(x) || 0) * 100) / 100;
const hoje = () => new Date().toISOString().slice(0, 10); // YYYY-MM-DD (UTC; suficiente p/ vencimentos)

// Soma N meses a uma data ISO (YYYY-MM-DD), preservando o dia quando possível.
function addMeses(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const base = new Date(Date.UTC(y, (m - 1) + n, 1));
  const ano = base.getUTCFullYear();
  const mes = base.getUTCMonth();
  const ultimo = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
  const dia = Math.min(d, ultimo);
  return `${ano}-${String(mes + 1).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}
function addDias(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const base = new Date(Date.UTC(y, m - 1, d + n));
  return base.toISOString().slice(0, 10);
}
function ehDataISO(s: string): boolean { return /^\d{4}-\d{2}-\d{2}$/.test(s); }

// Recalcula valor_pago (principal quitado) e status de um título a partir dos pagamentos.
async function recalcular(env: Env, contaId: string): Promise<void> {
  const conta = await env.DB.prepare(`SELECT valor, status FROM contas_pagar WHERE id = ?`).bind(contaId).first<{ valor: number; status: string }>();
  if (!conta) return;
  const pg = await env.DB.prepare(
    `SELECT COALESCE(SUM(valor - juros + desconto),0) AS principal FROM conta_pagamentos WHERE conta_id = ?`
  ).bind(contaId).first<{ principal: number }>();
  const principal = round2(pg?.principal ?? 0);
  let status = conta.status;
  if (status !== "cancelada") {
    if (principal >= round2(conta.valor) - 0.01) status = "paga";
    else if (principal > 0.001) status = "parcial";
    else status = "aberta";
  }
  await env.DB.prepare(`UPDATE contas_pagar SET valor_pago = ?, status = ?, atualizado_em = datetime('now') WHERE id = ?`)
    .bind(principal, status, contaId).run();
}

// ---------- LISTAR ----------
app.get("/", async (c) => {
  const url = new URL(c.req.url);
  const status = (url.searchParams.get("status") || "todas").trim();   // todas|aberta|parcial|paga|cancelada|vencidas|em_aberto
  const de = (url.searchParams.get("de") || "").trim();
  const ate = (url.searchParams.get("ate") || "").trim();
  const categoria = (url.searchParams.get("categoria_id") || "").trim();
  const credor = (url.searchParams.get("credor_id") || "").trim();
  const q = (url.searchParams.get("q") || "").trim();

  const cond: string[] = [];
  const bind: any[] = [];
  if (status === "em_aberto") cond.push(`status IN ('aberta','parcial')`);
  else if (status === "vencidas") { cond.push(`status IN ('aberta','parcial') AND vencimento < ?`); bind.push(hoje()); }
  else if (["aberta", "parcial", "paga", "cancelada"].includes(status)) { cond.push(`status = ?`); bind.push(status); }
  if (ehDataISO(de)) { cond.push(`vencimento >= ?`); bind.push(de); }
  if (ehDataISO(ate)) { cond.push(`vencimento <= ?`); bind.push(ate); }
  if (categoria) { cond.push(`categoria_id = ?`); bind.push(categoria); }
  if (credor) { cond.push(`credor_id = ?`); bind.push(credor); }
  if (q) { cond.push(`(descricao LIKE ? OR credor_nome LIKE ? OR documento LIKE ?)`); const like = `%${q}%`; bind.push(like, like, like); }

  const where = cond.length ? `WHERE ${cond.join(" AND ")}` : "";
  const rows = await c.env.DB.prepare(
    `SELECT id, descricao, credor_id, credor_nome, categoria_id, categoria_nome, documento,
            valor, valor_pago, vencimento, competencia, status, parcela_num, parcela_total,
            grupo_id, conta_bancaria_id, observacao, criado_em,
            (SELECT COUNT(*) FROM anexos a WHERE a.conta_id = contas_pagar.id) AS anexos_qtd
       FROM contas_pagar ${where}
      ORDER BY vencimento ASC, criado_em ASC
      LIMIT 1000`
  ).bind(...bind).all();
  return c.json({ contas: rows.results || [] });
});

// ---------- RESUMO (KPIs) ----------
app.get("/resumo", async (c) => {
  const d = hoje();
  const mesIni = d.slice(0, 7) + "-01";
  const r = await c.env.DB.prepare(
    `SELECT
        COALESCE(SUM(CASE WHEN status IN ('aberta','parcial') THEN valor - valor_pago END),0) AS aberto_total,
        COALESCE(SUM(CASE WHEN status IN ('aberta','parcial') AND vencimento < ? THEN valor - valor_pago END),0) AS vencido_total,
        COALESCE(SUM(CASE WHEN status IN ('aberta','parcial') AND vencimento = ? THEN valor - valor_pago END),0) AS hoje_total,
        COALESCE(SUM(CASE WHEN status IN ('aberta','parcial') AND vencimento > ? AND vencimento <= ? THEN valor - valor_pago END),0) AS semana_total,
        SUM(CASE WHEN status IN ('aberta','parcial') AND vencimento < ? THEN 1 ELSE 0 END) AS vencido_qtd,
        SUM(CASE WHEN status IN ('aberta','parcial') AND vencimento = ? THEN 1 ELSE 0 END) AS hoje_qtd,
        SUM(CASE WHEN status IN ('aberta','parcial') THEN 1 ELSE 0 END) AS aberto_qtd
       FROM contas_pagar`
  ).bind(d, d, d, addDias(d, 7), d, d).first<any>();
  const pago = await c.env.DB.prepare(
    `SELECT COALESCE(SUM(valor),0) AS pago_mes FROM conta_pagamentos WHERE data_pagamento >= ?`
  ).bind(mesIni).first<{ pago_mes: number }>();
  return c.json({
    aberto_total: round2(r?.aberto_total || 0),
    vencido_total: round2(r?.vencido_total || 0),
    hoje_total: round2(r?.hoje_total || 0),
    semana_total: round2(r?.semana_total || 0),
    vencido_qtd: r?.vencido_qtd || 0,
    hoje_qtd: r?.hoje_qtd || 0,
    aberto_qtd: r?.aberto_qtd || 0,
    pago_mes: round2(pago?.pago_mes || 0),
  });
});

// ---------- RELATÓRIO (por período + categoria) ----------
app.get("/relatorio", async (c) => {
  const de = (c.req.query("de") || "").trim();
  const ate = (c.req.query("ate") || "").trim();
  const categoria = (c.req.query("categoria_id") || "").trim();
  const temDe = /^\d{4}-\d{2}-\d{2}$/.test(de);
  const temAte = /^\d{4}-\d{2}-\d{2}$/.test(ate);

  // A PAGAR: contas (não canceladas) com vencimento no período.
  const condP: string[] = ["status <> 'cancelada'"];
  const bindP: any[] = [];
  if (temDe) { condP.push("vencimento >= ?"); bindP.push(de); }
  if (temAte) { condP.push("vencimento <= ?"); bindP.push(ate); }
  if (categoria) { condP.push("categoria_id = ?"); bindP.push(categoria); }
  const whereP = "WHERE " + condP.join(" AND ");

  const contas = await c.env.DB.prepare(
    `SELECT id, descricao, credor_nome, categoria_id, categoria_nome, documento, valor, valor_pago, vencimento, status
       FROM contas_pagar ${whereP} ORDER BY vencimento ASC`
  ).bind(...bindP).all();

  const porCategoria = await c.env.DB.prepare(
    `SELECT COALESCE(categoria_nome,'(sem categoria)') AS categoria,
            COUNT(*) AS qtd,
            COALESCE(SUM(valor),0) AS total,
            COALESCE(SUM(valor_pago),0) AS pago,
            COALESCE(SUM(valor - valor_pago),0) AS em_aberto
       FROM contas_pagar ${whereP} GROUP BY COALESCE(categoria_nome,'(sem categoria)') ORDER BY total DESC`
  ).bind(...bindP).all();

  const porStatus = await c.env.DB.prepare(
    `SELECT status, COUNT(*) AS qtd, COALESCE(SUM(valor),0) AS total FROM contas_pagar ${whereP} GROUP BY status`
  ).bind(...bindP).all();

  const totP = await c.env.DB.prepare(
    `SELECT COALESCE(SUM(valor),0) AS total, COALESCE(SUM(valor - valor_pago),0) AS em_aberto FROM contas_pagar ${whereP}`
  ).bind(...bindP).first<{ total: number; em_aberto: number }>();

  // PAGO: pagamentos efetuados no período (por data_pagamento). Filtra categoria via join.
  const condG: string[] = [];
  const bindG: any[] = [];
  if (temDe) { condG.push("pg.data_pagamento >= ?"); bindG.push(de); }
  if (temAte) { condG.push("pg.data_pagamento <= ?"); bindG.push(ate); }
  if (categoria) { condG.push("cp.categoria_id = ?"); bindG.push(categoria); }
  const whereG = condG.length ? "WHERE " + condG.join(" AND ") : "";
  const pagoTot = await c.env.DB.prepare(
    `SELECT COALESCE(SUM(pg.valor),0) AS pago, COALESCE(SUM(pg.juros),0) AS juros, COALESCE(SUM(pg.desconto),0) AS desconto, COUNT(*) AS qtd
       FROM conta_pagamentos pg JOIN contas_pagar cp ON cp.id = pg.conta_id ${whereG}`
  ).bind(...bindG).first<{ pago: number; juros: number; desconto: number; qtd: number }>();

  return c.json({
    periodo: { de: temDe ? de : null, ate: temAte ? ate : null },
    a_pagar_total: round2(totP?.total || 0),
    a_pagar_em_aberto: round2(totP?.em_aberto || 0),
    pago_total: round2(pagoTot?.pago || 0),
    pago_juros: round2(pagoTot?.juros || 0),
    pago_desconto: round2(pagoTot?.desconto || 0),
    pago_qtd: pagoTot?.qtd || 0,
    por_categoria: (porCategoria.results || []).map((x: any) => ({ categoria: x.categoria, qtd: x.qtd, total: round2(x.total), pago: round2(x.pago), em_aberto: round2(x.em_aberto) })),
    por_status: porStatus.results || [],
    contas: contas.results || [],
  });
});

// ---------- DETALHE ----------
app.get("/:id", async (c) => {
  const id = c.req.param("id");
  const conta = await c.env.DB.prepare(`SELECT * FROM contas_pagar WHERE id = ?`).bind(id).first<any>();
  if (!conta) return c.json({ error: "nao_encontrada" }, 404);
  const pagamentos = await c.env.DB.prepare(
    `SELECT * FROM conta_pagamentos WHERE conta_id = ? ORDER BY data_pagamento ASC, criado_em ASC`
  ).bind(id).all();
  return c.json({ conta, pagamentos: pagamentos.results || [] });
});

// ---------- CRIAR (com parcelamento opcional) ----------
app.post("/", async (c) => {
  const u = c.get("usuario");
  const b = await c.req.json().catch(() => ({}));
  const descricao = String(b.descricao || "").trim();
  const valor = round2(b.valor);
  const vencimento = String(b.vencimento || "").trim();
  if (!descricao) return c.json({ error: "faltam_dados", msg: "Descrição é obrigatória." }, 400);
  if (!(valor > 0)) return c.json({ error: "valor_invalido", msg: "Informe um valor maior que zero." }, 400);
  if (!ehDataISO(vencimento)) return c.json({ error: "data_invalida", msg: "Informe a data de vencimento." }, 400);

  const parcelas = Math.max(1, Math.min(360, Number(b.parcelas) || 1));
  const periodicidade = String(b.periodicidade || "mensal"); // mensal|quinzenal|semanal
  const credorId = b.credor_id ? String(b.credor_id) : null;
  const categoriaId = b.categoria_id ? String(b.categoria_id) : null;
  const documento = b.documento ? String(b.documento).trim() : null;
  const observacao = b.observacao ? String(b.observacao).trim() : null;
  const contaBancariaId = b.conta_bancaria_id ? String(b.conta_bancaria_id) : null;

  // Retrato dos nomes (não muda se editarem o cadastro).
  let credorNome: string | null = null;
  if (credorId) credorNome = (await c.env.DB.prepare(`SELECT nome FROM credores WHERE id = ?`).bind(credorId).first<{ nome: string }>())?.nome ?? null;
  let categoriaNome: string | null = null;
  if (categoriaId) categoriaNome = (await c.env.DB.prepare(`SELECT nome FROM categorias WHERE id = ?`).bind(categoriaId).first<{ nome: string }>())?.nome ?? null;

  // Divide o valor entre as parcelas (centavos; a última ajusta a diferença).
  const totalCent = Math.round(valor * 100);
  const baseCent = Math.floor(totalCent / parcelas);
  const grupoId = parcelas > 1 ? novoId() : null;

  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < parcelas; i++) {
    const cent = i === parcelas - 1 ? totalCent - baseCent * (parcelas - 1) : baseCent;
    const vParcela = round2(cent / 100);
    let venc = vencimento;
    if (i > 0) {
      if (periodicidade === "semanal") venc = addDias(vencimento, 7 * i);
      else if (periodicidade === "quinzenal") venc = addDias(vencimento, 15 * i);
      else venc = addMeses(vencimento, i);
    }
    const competencia = venc.slice(0, 7);
    stmts.push(c.env.DB.prepare(
      `INSERT INTO contas_pagar
         (id, descricao, credor_id, credor_nome, categoria_id, categoria_nome, documento,
          valor, valor_pago, vencimento, competencia, status, parcela_num, parcela_total,
          grupo_id, conta_bancaria_id, observacao, criado_por)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'aberta', ?, ?, ?, ?, ?, ?)`
    ).bind(
      novoId(), descricao, credorId, credorNome, categoriaId, categoriaNome, documento,
      vParcela, venc, competencia, i + 1, parcelas, grupoId, contaBancariaId, observacao, u.id
    ));
  }
  await c.env.DB.batch(stmts);
  return c.json({ ok: true, parcelas });
});

// ---------- EDITAR ----------
app.put("/:id", async (c) => {
  const id = c.req.param("id");
  const conta = await c.env.DB.prepare(`SELECT * FROM contas_pagar WHERE id = ?`).bind(id).first<any>();
  if (!conta) return c.json({ error: "nao_encontrada" }, 404);
  const b = await c.req.json().catch(() => ({}));

  const descricao = b.descricao !== undefined ? String(b.descricao).trim() : conta.descricao;
  const vencimento = b.vencimento !== undefined ? String(b.vencimento).trim() : conta.vencimento;
  const valor = b.valor !== undefined ? round2(b.valor) : conta.valor;
  if (!descricao) return c.json({ error: "faltam_dados", msg: "Descrição é obrigatória." }, 400);
  if (!ehDataISO(vencimento)) return c.json({ error: "data_invalida" }, 400);
  if (!(valor > 0)) return c.json({ error: "valor_invalido" }, 400);

  const credorId = b.credor_id !== undefined ? (b.credor_id ? String(b.credor_id) : null) : conta.credor_id;
  const categoriaId = b.categoria_id !== undefined ? (b.categoria_id ? String(b.categoria_id) : null) : conta.categoria_id;
  const documento = b.documento !== undefined ? (b.documento ? String(b.documento).trim() : null) : conta.documento;
  const observacao = b.observacao !== undefined ? (b.observacao ? String(b.observacao).trim() : null) : conta.observacao;
  const contaBancariaId = b.conta_bancaria_id !== undefined ? (b.conta_bancaria_id ? String(b.conta_bancaria_id) : null) : conta.conta_bancaria_id;

  let credorNome = conta.credor_nome;
  if (b.credor_id !== undefined) credorNome = credorId ? ((await c.env.DB.prepare(`SELECT nome FROM credores WHERE id = ?`).bind(credorId).first<{ nome: string }>())?.nome ?? null) : null;
  let categoriaNome = conta.categoria_nome;
  if (b.categoria_id !== undefined) categoriaNome = categoriaId ? ((await c.env.DB.prepare(`SELECT nome FROM categorias WHERE id = ?`).bind(categoriaId).first<{ nome: string }>())?.nome ?? null) : null;

  await c.env.DB.prepare(
    `UPDATE contas_pagar SET descricao=?, credor_id=?, credor_nome=?, categoria_id=?, categoria_nome=?,
            documento=?, valor=?, vencimento=?, competencia=?, conta_bancaria_id=?, observacao=?, atualizado_em=datetime('now')
      WHERE id=?`
  ).bind(descricao, credorId, credorNome, categoriaId, categoriaNome, documento, valor, vencimento, vencimento.slice(0, 7), contaBancariaId, observacao, id).run();
  await recalcular(c.env, id); // o valor pode ter mudado → revê status
  return c.json({ ok: true });
});

// ---------- PAGAR (baixa; permite parcial, juros e desconto) ----------
app.post("/:id/pagar", async (c) => {
  const u = c.get("usuario");
  const id = c.req.param("id");
  const conta = await c.env.DB.prepare(`SELECT * FROM contas_pagar WHERE id = ?`).bind(id).first<any>();
  if (!conta) return c.json({ error: "nao_encontrada" }, 404);
  if (conta.status === "cancelada") return c.json({ error: "conta_cancelada" }, 400);
  const b = await c.req.json().catch(() => ({}));
  const valorPago = round2(b.valor);
  const juros = round2(b.juros || 0);
  const desconto = round2(b.desconto || 0);
  const data = String(b.data_pagamento || hoje()).trim();
  if (!(valorPago > 0)) return c.json({ error: "valor_invalido", msg: "Informe o valor pago." }, 400);
  if (!ehDataISO(data)) return c.json({ error: "data_invalida" }, 400);
  const contaBancariaId = b.conta_bancaria_id ? String(b.conta_bancaria_id) : null;
  const forma = b.forma ? String(b.forma).trim() : null;
  const observacao = b.observacao ? String(b.observacao).trim() : null;

  await c.env.DB.prepare(
    `INSERT INTO conta_pagamentos (id, conta_id, valor, juros, desconto, data_pagamento, conta_bancaria_id, forma, observacao, criado_por)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(novoId(), id, valorPago, juros, desconto, data, contaBancariaId, forma, observacao, u.id).run();

  // Debita o que saiu do caixa da conta bancária (se informada).
  if (contaBancariaId) {
    await c.env.DB.prepare(`UPDATE contas_bancarias SET saldo_atual = saldo_atual - ? WHERE id = ?`).bind(valorPago, contaBancariaId).run();
  }
  await recalcular(c.env, id);
  const atual = await c.env.DB.prepare(`SELECT status, valor, valor_pago FROM contas_pagar WHERE id = ?`).bind(id).first<any>();
  return c.json({ ok: true, status: atual?.status });
});

// ---------- PAGAR EM LOTE (várias de uma vez; cada uma paga o saldo total) ----------
app.post("/pagar-lote", async (c) => {
  const u = c.get("usuario");
  const b = await c.req.json().catch(() => ({}));
  const ids: string[] = Array.isArray(b.ids) ? b.ids.map(String) : [];
  const data = String(b.data_pagamento || hoje()).trim();
  if (!ids.length) return c.json({ error: "sem_ids", msg: "Selecione ao menos uma conta." }, 400);
  if (!ehDataISO(data)) return c.json({ error: "data_invalida" }, 400);
  const contaBancariaId = b.conta_bancaria_id ? String(b.conta_bancaria_id) : null;
  const forma = b.forma ? String(b.forma).trim() : null;

  let pagas = 0, total = 0;
  for (const id of ids) {
    const conta = await c.env.DB.prepare(`SELECT valor, valor_pago, status FROM contas_pagar WHERE id = ?`).bind(id).first<any>();
    if (!conta || (conta.status !== "aberta" && conta.status !== "parcial")) continue;
    const saldo = round2(conta.valor - conta.valor_pago);
    if (!(saldo > 0)) continue;
    await c.env.DB.prepare(
      `INSERT INTO conta_pagamentos (id, conta_id, valor, juros, desconto, data_pagamento, conta_bancaria_id, forma, criado_por)
       VALUES (?, ?, ?, 0, 0, ?, ?, ?, ?)`
    ).bind(novoId(), id, saldo, data, contaBancariaId, forma, u.id).run();
    await recalcular(c.env, id);
    pagas++; total = round2(total + saldo);
  }
  if (contaBancariaId && total > 0) {
    await c.env.DB.prepare(`UPDATE contas_bancarias SET saldo_atual = saldo_atual - ? WHERE id = ?`).bind(total, contaBancariaId).run();
  }
  return c.json({ ok: true, pagas, total });
});

// ---------- ANEXOS (boleto/comprovante no R2) ----------
app.post("/:id/anexos", async (c) => {
  const u = c.get("usuario");
  const id = c.req.param("id");
  const conta = await c.env.DB.prepare(`SELECT id FROM contas_pagar WHERE id = ?`).bind(id).first<{ id: string }>();
  if (!conta) return c.json({ error: "nao_encontrada" }, 404);
  const TIPOS_OK = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic"];
  const MAX_BYTES = 10 * 1024 * 1024;
  const nome = String(c.req.query("nome") || "arquivo").slice(0, 200);
  const tipo = c.req.header("content-type") || "application/octet-stream";
  if (!TIPOS_OK.includes(tipo)) return c.json({ error: "tipo_invalido", msg: "Envie um PDF ou imagem (PDF, JPG, PNG)." }, 400);
  const buf = await c.req.arrayBuffer();
  if (buf.byteLength === 0) return c.json({ error: "vazio", msg: "Arquivo vazio." }, 400);
  if (buf.byteLength > MAX_BYTES) return c.json({ error: "grande", msg: "Arquivo maior que 10 MB." }, 400);
  const anexoId = novoId();
  const key = `anexos/${id}/${anexoId}`;
  await c.env.BUCKET.put(key, buf, { httpMetadata: { contentType: tipo } });
  await c.env.DB.prepare(
    `INSERT INTO anexos (id, conta_id, nome, tipo, tamanho, r2_key, criado_por) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(anexoId, id, nome, tipo, buf.byteLength, key, u.id).run();
  return c.json({ ok: true, id: anexoId, nome, tipo, tamanho: buf.byteLength });
});

app.get("/:id/anexos", async (c) => {
  const id = c.req.param("id");
  const r = await c.env.DB.prepare(`SELECT id, nome, tipo, tamanho, criado_em FROM anexos WHERE conta_id = ? ORDER BY criado_em ASC`).bind(id).all();
  return c.json({ anexos: r.results || [] });
});

app.get("/anexo/:anexoId", async (c) => {
  const row = await c.env.DB.prepare(`SELECT nome, tipo, r2_key FROM anexos WHERE id = ?`).bind(c.req.param("anexoId")).first<{ nome: string; tipo: string; r2_key: string }>();
  if (!row) return c.json({ error: "nao_encontrado" }, 404);
  const obj = await c.env.BUCKET.get(row.r2_key);
  if (!obj) return c.json({ error: "arquivo_sumiu" }, 404);
  const headers = new Headers();
  headers.set("Content-Type", row.tipo || "application/octet-stream");
  headers.set("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(row.nome)}`);
  headers.set("Cache-Control", "private, max-age=60");
  return new Response(obj.body, { headers });
});

app.delete("/anexo/:anexoId", async (c) => {
  const row = await c.env.DB.prepare(`SELECT r2_key FROM anexos WHERE id = ?`).bind(c.req.param("anexoId")).first<{ r2_key: string }>();
  if (!row) return c.json({ error: "nao_encontrado" }, 404);
  await c.env.BUCKET.delete(row.r2_key);
  await c.env.DB.prepare(`DELETE FROM anexos WHERE id = ?`).bind(c.req.param("anexoId")).run();
  return c.json({ ok: true });
});

// ---------- CANCELAR ----------
app.post("/:id/cancelar", async (c) => {
  const id = c.req.param("id");
  const conta = await c.env.DB.prepare(`SELECT id FROM contas_pagar WHERE id = ?`).bind(id).first<{ id: string }>();
  if (!conta) return c.json({ error: "nao_encontrada" }, 404);
  await c.env.DB.prepare(`UPDATE contas_pagar SET status='cancelada', atualizado_em=datetime('now') WHERE id = ?`).bind(id).run();
  return c.json({ ok: true });
});

// ---------- EXCLUIR (só sem pagamentos) ----------
app.delete("/:id", async (c) => {
  const id = c.req.param("id");
  const pg = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM conta_pagamentos WHERE conta_id = ?`).bind(id).first<{ n: number }>();
  if ((pg?.n ?? 0) > 0) return c.json({ error: "tem_pagamento", msg: "Essa conta já tem pagamento lançado. Cancele em vez de excluir." }, 400);
  await c.env.DB.prepare(`DELETE FROM contas_pagar WHERE id = ?`).bind(id).run();
  return c.json({ ok: true });
});

export default app;
