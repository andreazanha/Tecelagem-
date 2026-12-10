// Ordens de compra de insumos PERSISTIDAS. Um status por etapa:
//   aguardando_aprovacao -> (gestor COTAR) cotando -> (gestor APROVAR COMPRA:
//   gera PDF + WhatsApp) compra_efetuada -> (entrada no estoque) recebida_parcial/recebida.
// 'aprovada' = aprovou mas o envio no WhatsApp falhou (Com falha). 'recusada' = recusada.
//
// Permissões: compras.ordem = criar/ver; compras.aprovar = editar/aprovar/recusar.
import { movimentarUmaVez, jaExecutada } from "../mov-seguro";
import { Hono } from "hono";
import type { Env } from "../index";
import { exigirFuncao, exigirAlgumaFuncao, permissoesDoUsuario } from "../permissoes";
import type { UsuarioAuth } from "../sessao";
import { enviarMidiaZapi, abParaBase64, enviarWhatsapp } from "./atendimento";
import { gerarOrdemCompra, type OrdemCompraItem } from "../pdf";

const compras = new Hono<{ Bindings: Env }>();
const uid = () => crypto.randomUUID();

// Quem aprova (gestor/admin/legado) vê TODAS as ordens; os demais (PCP) só as próprias.
async function podeAprovarOrdens(env: Env, u: UsuarioAuth): Promise<boolean> {
  if (u.admin) return true;
  const p = await permissoesDoUsuario(env, u.id);
  if (!p.configurado) return true;                 // legado: mantém tudo até configurar
  return p.funcoes.has("compras.aprovar");
}

type EmpresaDados = { nome?: string; cnpj?: string; endereco?: string; telefone?: string; email?: string };
type FornDados = { nome?: string; contato?: string; telefone?: string; email?: string; cnpj?: string };
type ItemBody = { material_id?: string; nome?: string; codigo?: string; tamanho?: string; cor?: string; unidade?: string; saldo?: number; minimo?: number; qtd?: number; preco?: number };

function numOrNull(v: unknown): number | null { return v == null || v === "" ? null : (Number(v)); }

const p2 = (n: number) => String(n).padStart(2, "0");
function agoraBR() { return new Date(Date.now() - 3 * 3600 * 1000); } // horário de Brasília
function numeroOC(d: Date) {
  return `OC-${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}-${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}`;
}
function parse<T>(s: string | null | undefined, fb: T): T { try { return s ? JSON.parse(s) as T : fb; } catch { return fb; } }
// ISO (yyyy-mm-dd) → dd/mm/yyyy pro PDF; outros formatos passam como estão.
function dataEntregaBR(s: string | null): string | null {
  const v = (s || "").trim(); if (!v) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : v;
}

// Monta o objeto completo (cabeçalho + itens) de uma ordem.
async function carregarOrdem(env: Env, id: string) {
  const o = await env.DB.prepare("SELECT * FROM ordens_compra WHERE id=?").bind(id).first<Record<string, unknown>>();
  if (!o) return null;
  // Traz também a medida/código ATUAIS do material (ao vivo), pra identificar o insumo
  // na hora de receber — mesmo que o item da ordem tenha sido criado sem esses dados.
  const { results } = await env.DB.prepare(
    `SELECT i.*,
            COALESCE(
              CASE WHEN m.extra LIKE '{%' THEN NULLIF(json_extract(m.extra,'$.medida_interna'),'') END,
              CASE WHEN m.extra LIKE '{%' THEN NULLIF(json_extract(m.extra,'$.medida'),'') END,
              CASE WHEN m.extra LIKE '{%' THEN NULLIF(json_extract(m.extra,'$.comprimento'),'') END,
              m.tamanho
            ) AS mat_tamanho,
            m.cor AS mat_cor, m.codigo AS mat_codigo
       FROM ordem_compra_itens i LEFT JOIN materiais m ON m.id = i.material_id
      WHERE i.ordem_id=? ORDER BY i.ordem, i.rowid`
  ).bind(id).all();
  return {
    ...o,
    empresa: parse<EmpresaDados>(o.empresa_json as string, {}),
    fornecedor: parse<FornDados>(o.fornecedor_json as string, { nome: (o.fornecedor_nome as string) || "" }),
    itens: (results || []) as Array<Record<string, unknown>>,
  } as OrdemFull;
}

type OrdemFull = Record<string, unknown> & {
  empresa: EmpresaDados;
  fornecedor: FornDados;
  itens: Array<Record<string, unknown>>;
};

function totalItens(itens: Array<{ qtd?: unknown; preco?: unknown }>) {
  return itens.reduce((s, it) => s + (Number(it.preco) || 0) * (Number(it.qtd) || 0), 0);
}

// ── Criar ordem (PCP) — NÃO envia WhatsApp; fica aguardando aprovação ──────────
compras.post("/ordens", async (c) => {
  const g = await exigirFuncao(c, "compras.ordem"); if ("erro" in g) return g.erro;
  type Body = {
    fornecedor?: string; fornecedor_id?: string;
    empresa?: EmpresaDados; fornecedorDados?: FornDados;
    obs?: string; forma_pagamento?: string; data_entrega?: string; itens?: ItemBody[];
  };
  const b = await c.req.json<Body>().catch(() => ({} as Body));
  const itens = (Array.isArray(b.itens) ? b.itens : []).filter((it) => it && (Number(it.qtd) || 0) > 0);
  if (!itens.length) return c.json({ error: "sem_itens" }, 400);

  const now = agoraBR();
  const id = uid();
  const numero = numeroOC(now);
  const fornNome = b.fornecedorDados?.nome || b.fornecedor || "—";
  const total = totalItens(itens as Array<{ qtd?: unknown; preco?: unknown }>);
  const criadoEm = new Date().toISOString();

  await c.env.DB.prepare(
    `INSERT INTO ordens_compra
       (id, numero, fornecedor_id, fornecedor_nome, fornecedor_json, empresa_json,
        status, total, obs, forma_pagamento, data_entrega, criado_por_id, criado_por_nome, criado_em)
     VALUES (?,?,?,?,?,?, 'aguardando_aprovacao', ?,?,?,?,?,?,?)`
  ).bind(
    id, numero, b.fornecedor_id || null, fornNome,
    JSON.stringify(b.fornecedorDados || { nome: fornNome }),
    JSON.stringify(b.empresa || { nome: "Big Tricot" }),
    total, (b.obs || "").trim() || null, (b.forma_pagamento || "").trim() || null, (b.data_entrega || "").trim() || null, g.u.id, g.u.nome, criadoEm,
  ).run();

  const stmts = itens.map((it, i) => c.env.DB.prepare(
    `INSERT INTO ordem_compra_itens (id, ordem_id, material_id, nome, codigo, tamanho, cor, unidade, saldo, minimo, qtd, preco, ordem)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).bind(uid(), id, it.material_id || null, it.nome || "", it.codigo || null, it.tamanho || null, it.cor || null, it.unidade || null, numOrNull(it.saldo), numOrNull(it.minimo), Number(it.qtd) || 0, Number(it.preco) || 0, i));
  if (stmts.length) await c.env.DB.batch(stmts);

  // Avisa o gestor no WhatsApp (só texto) que há uma nova ordem aguardando aprovação.
  let aviso = false;
  const num = ((await c.env.DB.prepare("SELECT valor FROM config WHERE chave='estoque_min_wpp'").first<{ valor: string | null }>().catch(() => null))?.valor || "").trim();
  if (num) {
    const rBR = (n: number) => { try { return "R$ " + (Number(n) || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); } catch { return "R$ " + (Number(n) || 0).toFixed(2); } };
    const texto =
      `📝 *NOVA ORDEM DE COMPRA* — aguardando sua aprovação\n` +
      `Nº ${numero}\n` +
      `🚛 ${fornNome}\n` +
      `${itens.length} item(ns) · Total estimado ${rBR(total)}\n` +
      `Criada por ${g.u.nome}\n` +
      `Abra o sistema em *Ordens de compra* para revisar e aprovar.`;
    const r = await enviarWhatsapp(c.env, num, { tipo: "texto", texto }).catch(() => ({ enviado: false }));
    aviso = !!r.enviado;
  }

  return c.json({ ok: true, id, numero, aviso });
});

// ── Listar ordens (PCP ou gestor) ─────────────────────────────────────────────
compras.get("/ordens", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["compras.ordem", "compras.aprovar"]); if ("erro" in g) return g.erro;
  const todas = await podeAprovarOrdens(c.env, g.u); // gestor vê todas; PCP só as próprias
  const status = (c.req.query("status") || "").trim();
  let sql = `SELECT o.*, (SELECT COUNT(*) FROM ordem_compra_itens i WHERE i.ordem_id=o.id) AS n_itens
               FROM ordens_compra o`;
  const binds: unknown[] = [];
  const where: string[] = [];
  if (status === "recebida") { where.push("o.status IN ('recebida','recebida_parcial')"); } // a aba "Recebidas" junta total e parcial
  else if (status === "compra_efetuada") { where.push("o.status IN ('compra_efetuada','enviada')"); } // 'enviada' = legado
  else if (status) { where.push("o.status=?"); binds.push(status); }
  if (!todas) { where.push("o.criado_por_id=?"); binds.push(g.u.id); }
  if (where.length) sql += " WHERE " + where.join(" AND ");
  sql += " ORDER BY o.criado_em DESC LIMIT 300";
  const { results } = await c.env.DB.prepare(sql).bind(...binds).all();
  return c.json(results || []);
});

// ── Detalhe de uma ordem ──────────────────────────────────────────────────────
compras.get("/ordens/:id", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["compras.ordem", "compras.aprovar"]); if ("erro" in g) return g.erro;
  const o = await carregarOrdem(c.env, c.req.param("id"));
  if (!o) return c.json({ error: "nao_encontrada" }, 404);
  const todas = await podeAprovarOrdens(c.env, g.u);
  if (!todas && o.criado_por_id !== g.u.id) return c.json({ error: "nao_encontrada" }, 404); // PCP não vê ordem de outro
  return c.json(o);
});

// ── Ver PDF da ordem (sem enviar) — abre no navegador ─────────────────────────
// Monta os bytes do PDF de uma ordem (reutilizado na rota com login e na pública do WhatsApp).
async function montarPdfOrdem(o: Record<string, unknown>): Promise<Uint8Array | null> {
  const dataBR = dataEntregaBR(String(o.criado_em || "").slice(0, 10)) || "";
  const itens: OrdemCompraItem[] = (o.itens as Array<Record<string, unknown>>).map((it) => ({
    nome: String(it.nome || ""), tamanho: (it.tamanho as string) || undefined, cor: (it.cor as string) || undefined,
    codigo: (it.codigo as string) || undefined, unidade: (it.unidade as string) || undefined,
    saldo: it.saldo == null ? undefined : Number(it.saldo), minimo: it.minimo == null ? undefined : Number(it.minimo),
    qtd: Number(it.qtd) || 0, preco: Number(it.preco) || 0,
  }));
  if (!itens.length) return null;
  const fornNome = (o.fornecedor as FornDados)?.nome || (o.fornecedor_nome as string) || "—";
  return await gerarOrdemCompra({
    empresa: (o.empresa as EmpresaDados) || { nome: "Big Tricot" },
    fornecedor: (o.fornecedor as FornDados) || { nome: fornNome },
    numero: String(o.numero), data: dataBR, itens,
    data_entrega: dataEntregaBR((o.data_entrega as string) || null),
    forma_pagamento: (o.forma_pagamento as string) || null,
    obs: (o.obs as string) || null,
  });
}
function respostaPdf(numero: unknown, bytes: Uint8Array): Response {
  const nomeArq = `${numero}.pdf`.replace(/[^\w.\-]+/g, "_");
  return new Response(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, {
    status: 200,
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${nomeArq}"`, "Cache-Control": "no-store" },
  });
}
// Assinatura do link PÚBLICO do PDF (HMAC do id da ordem). Só quem tem o link assinado abre;
// não precisa de login (pra o fornecedor abrir pelo WhatsApp).
async function assinarOrdem(secretRaw: string | undefined, id: string): Promise<string> {
  const secret = (secretRaw || "").trim() || "big-tricot-oc-v1";
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("ordem-pdf:" + id));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 40);
}

compras.get("/ordens/:id/pdf", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["compras.ordem", "compras.aprovar"]); if ("erro" in g) return g.erro;
  const o = await carregarOrdem(c.env, c.req.param("id"));
  if (!o) return c.json({ error: "nao_encontrada" }, 404);
  const todas = await podeAprovarOrdens(c.env, g.u);
  if (!todas && o.criado_por_id !== g.u.id) return c.json({ error: "nao_encontrada" }, 404);
  const bytes = await montarPdfOrdem(o);
  if (!bytes) return c.json({ error: "sem_itens" }, 400);
  return respostaPdf(o.numero, bytes);
});

// PDF PÚBLICO (sem login) — só abre com a assinatura certa no link. Pro fornecedor abrir pelo WhatsApp.
compras.get("/ordens/:id/pdf-publico", async (c) => {
  const id = c.req.param("id");
  const sig = (c.req.query("sig") || "").trim();
  const esperada = await assinarOrdem(c.env.INTEGRACAO_TOKEN as string | undefined, id);
  if (!sig || sig !== esperada) return c.text("Link inválido.", 403);
  const o = await carregarOrdem(c.env, id);
  if (!o) return c.text("Ordem não encontrada.", 404);
  const bytes = await montarPdfOrdem(o);
  if (!bytes) return c.text("Ordem sem itens.", 400);
  return respostaPdf(o.numero, bytes);
});

// Dados pra enviar a ordem no WhatsApp: link PÚBLICO do PDF + telefone do fornecedor.
compras.get("/ordens/:id/compartilhar", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["compras.ordem", "compras.aprovar"]); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const o = await carregarOrdem(c.env, id);
  if (!o) return c.json({ error: "nao_encontrada" }, 404);
  const todas = await podeAprovarOrdens(c.env, g.u);
  if (!todas && o.criado_por_id !== g.u.id) return c.json({ error: "nao_encontrada" }, 404);
  const sig = await assinarOrdem(c.env.INTEGRACAO_TOKEN as string | undefined, id);
  const origin = new URL(c.req.url).origin;
  const forn = (o.fornecedor as FornDados) || {};
  // Telefone: usa o da ordem; se vazio (ordens antigas), busca no CADASTRO do fornecedor.
  let tel = (forn.telefone || "").trim();
  if (!tel && o.fornecedor_id) {
    const f = await c.env.DB.prepare("SELECT telefone FROM fornecedores WHERE id=?").bind(o.fornecedor_id).first<{ telefone: string | null }>().catch(() => null);
    tel = (f?.telefone || "").trim();
  }
  return c.json({
    pdf_url: `${origin}/api/compras/ordens/${encodeURIComponent(id)}/pdf-publico?sig=${sig}`,
    numero: String(o.numero),
    fornecedor_nome: forn.nome || "",
    fornecedor_telefone: tel,
  });
});

// Envia o PDF da ordem pelo WhatsApp (MESMO mecanismo que manda pro gestor hoje),
// para o número do fornecedor (ou outro informado). Envia o DOCUMENTO de verdade.
compras.post("/ordens/:id/enviar-fornecedor", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["compras.ordem", "compras.aprovar"]); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const o = await carregarOrdem(c.env, id);
  if (!o) return c.json({ error: "nao_encontrada" }, 404);
  const todas = await podeAprovarOrdens(c.env, g.u);
  if (!todas && o.criado_por_id !== g.u.id) return c.json({ error: "nao_encontrada" }, 404);
  const body = await c.req.json<{ telefone?: string }>().catch(() => ({} as { telefone?: string }));
  let num = String(body.telefone || "").replace(/\D+/g, "");
  if (num.length === 10 || num.length === 11) num = "55" + num;      // BR: adiciona o 55
  if (num.length < 12) return c.json({ error: "numero_invalido" }, 400);
  const bytes = await montarPdfOrdem(o);
  if (!bytes) return c.json({ error: "sem_itens" }, 400);
  const base64 = abParaBase64(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  const fornNome = (o.fornecedor as FornDados)?.nome || (o.fornecedor_nome as string) || "";
  const dataBR = dataEntregaBR(String(o.criado_em || "").slice(0, 10)) || "";
  const rBR = (n: number) => { try { return "R$ " + (Number(n) || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); } catch { return "R$ " + (Number(n) || 0).toFixed(2); } };
  const nItens = Array.isArray(o.itens) ? (o.itens as unknown[]).length : 0;
  const caption =
    `🧾 *ORDEM DE COMPRA* ${o.numero}` +
    (dataBR ? `\n📅 ${dataBR}` : "") +
    (fornNome ? `\n🚛 ${fornNome}` : "") +
    `\n${nItens} item(ns) · Total estimado ${rBR(Number(o.total) || 0)}` +
    (o.obs ? `\n📝 ${o.obs}` : "");
  const fileName = `${o.numero}.pdf`.replace(/[^\w.\-]+/g, "_");
  const r = await enviarMidiaZapi(c.env, num, {
    url: "", docData: `data:application/pdf;base64,${base64}`,
    ehImagem: false, ext: "pdf", fileName, caption,
  }).catch(() => ({ enviado: false }));
  if (r.enviado) return c.json({ ok: true });
  return c.json({ ok: false, motivo: (r as { motivo?: string }).motivo || "falha" });
});

// ── Receber ordem (dá ENTRADA no estoque; aceita parcial) ─────────────────────
// Body: { itens: [{ id, qtd }] } — qtd a receber AGORA de cada item (default = o que falta).
compras.post("/ordens/:id/receber", async (c) => {
  const feita = await jaExecutada(c); if (feita) return feita;
  const g = await exigirAlgumaFuncao(c, ["estoque.entrada", "compras.aprovar"]); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const o = await carregarOrdem(c.env, id);
  if (!o) return c.json({ error: "nao_encontrada" }, 404);
  if (o.status === "recusada") return c.json({ error: "recusada" }, 409);

  const body = await c.req.json<{ itens?: { id?: string; qtd?: number }[] }>().catch(() => ({} as { itens?: { id?: string; qtd?: number }[] }));
  const pedido = new Map<string, number>();
  for (const it of (Array.isArray(body.itens) ? body.itens : [])) {
    if (it && it.id) pedido.set(String(it.id), Math.max(0, Number(it.qtd) || 0));
  }

  const stmts: D1PreparedStatement[] = [];
  const numeroOrdem = String(o.numero || "");
  let recebidosAgora = 0;
  const novoRec = new Map<string, number>(); // id do item → recebido DEPOIS desta entrada
  for (const it of (o.itens as Array<Record<string, unknown>>)) {
    const itemId = String(it.id || "");
    const comprar = Number(it.qtd) || 0;
    const jaRec = Number(it.recebido) || 0;
    const resta = Math.max(0, comprar - jaRec);
    // quanto receber agora: o que veio no body; default = tudo que falta. NÃO limita ao
    // comprado — se chegou mais que o pedido (ex.: comprou 500, veio 535), entra 535.
    const pedido1 = pedido.has(itemId) ? pedido.get(itemId)! : resta;
    const receber = Math.max(0, pedido1);
    novoRec.set(itemId, jaRec + (receber > 0 ? receber : 0));
    if (receber <= 0) continue;
    recebidosAgora += receber;
    // duas pessoas recebendo a partir da mesma situação: só a primeira grava
    stmts.push(c.env.DB.prepare("INSERT INTO chaves_operacao (chave) VALUES (?)").bind(`oc:${itemId}:${jaRec}`));
    // atualiza o recebido do item
    stmts.push(c.env.DB.prepare("UPDATE ordem_compra_itens SET recebido = COALESCE(recebido,0) + ? WHERE id=?").bind(receber, itemId));
    // dá entrada no estoque do material (quando o item está ligado a um material)
    const matId = (it.material_id as string) || "";
    if (matId) {
      const mat = await c.env.DB.prepare("SELECT saldo FROM materiais WHERE id=?").bind(matId).first<{ saldo: number }>();
      if (mat) {
        stmts.push(c.env.DB.prepare("UPDATE materiais SET saldo=COALESCE(saldo,0)+? WHERE id=?").bind(receber, matId));
        stmts.push(c.env.DB.prepare(
          "INSERT INTO material_mov (id, material_id, tipo, quantidade, motivo, fonte, usuario_id, usuario_nome) VALUES (?, ?, 'entrada', ?, ?, 'material', ?, ?)"
        ).bind(uid(), matId, receber, `Ordem de compra ${numeroOrdem}`, g.u.id, g.u.nome));
      }
    }
  }
  if (!stmts.length) return c.json({ ok: false, motivo: "nada_a_receber" });
  // Status: se TODOS os itens já chegaram por completo → "recebida"; se chegou algo mas
  // ainda falta → "recebida_parcial". Não mexe em ordens recusadas.
  let todosCompletos = true;
  let algumRecebido = false;
  for (const it of (o.itens as Array<Record<string, unknown>>)) {
    const itemId = String(it.id || "");
    const comprar = Number(it.qtd) || 0;
    const rec = novoRec.has(itemId) ? novoRec.get(itemId)! : (Number(it.recebido) || 0);
    if (rec > 0) algumRecebido = true;
    if (comprar > 0 && rec < comprar) todosCompletos = false;
  }
  if (algumRecebido && o.status !== "recusada") {
    const novoStatus = todosCompletos ? "recebida" : "recebida_parcial";
    stmts.push(c.env.DB.prepare("UPDATE ordens_compra SET status=? WHERE id=? AND status<>'recusada'").bind(novoStatus, id));
  }
  const resposta: Record<string, unknown> = { ok: true, recebidos: recebidosAgora };
  return movimentarUmaVez(c, { itens: [...pedido.entries()] }, stmts, resposta, async () => { resposta.ordem = await carregarOrdem(c.env, id); });
});

// ── Editar ordem — quem só faz ordem (compras.ordem, ex.: PCP/Grasiela) edita
//    enquanto está 'aguardando_aprovacao'; o gestor (compras.aprovar) edita em
//    qualquer status, menos recusada (aprovada/enviada podem ser reenviadas). ───
compras.patch("/ordens/:id", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["compras.ordem", "compras.aprovar"]); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const o = await c.env.DB.prepare("SELECT status FROM ordens_compra WHERE id=?").bind(id).first<{ status: string }>();
  if (!o) return c.json({ error: "nao_encontrada" }, 404);
  if (o.status === "recusada") return c.json({ error: "nao_editavel", status: o.status }, 409);
  // Sem a função de aprovar, só pode mexer enquanto ainda está aguardando aprovação.
  if (o.status !== "aguardando_aprovacao" && !(await podeAprovarOrdens(c.env, g.u))) {
    return c.json({ error: "sem_permissao", chave: "compras.aprovar" }, 403);
  }

  type Body = { obs?: string; forma_pagamento?: string; data_entrega?: string; itens?: ItemBody[] };
  const b = await c.req.json<Body>().catch(() => ({} as Body));
  if (Array.isArray(b.itens)) {
    const itens = b.itens.filter((it) => it && (Number(it.qtd) || 0) > 0);
    await c.env.DB.prepare("DELETE FROM ordem_compra_itens WHERE ordem_id=?").bind(id).run();
    const stmts = itens.map((it, i) => c.env.DB.prepare(
      `INSERT INTO ordem_compra_itens (id, ordem_id, material_id, nome, codigo, tamanho, cor, unidade, saldo, minimo, qtd, preco, ordem)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(uid(), id, it.material_id || null, it.nome || "", it.codigo || null, it.tamanho || null, it.cor || null, it.unidade || null, numOrNull(it.saldo), numOrNull(it.minimo), Number(it.qtd) || 0, Number(it.preco) || 0, i));
    if (stmts.length) await c.env.DB.batch(stmts);
    const total = totalItens(itens as Array<{ qtd?: unknown; preco?: unknown }>);
    await c.env.DB.prepare("UPDATE ordens_compra SET total=? WHERE id=?").bind(total, id).run();
  }
  if (b.obs !== undefined) await c.env.DB.prepare("UPDATE ordens_compra SET obs=? WHERE id=?").bind((b.obs || "").trim() || null, id).run();
  if (b.forma_pagamento !== undefined) await c.env.DB.prepare("UPDATE ordens_compra SET forma_pagamento=? WHERE id=?").bind((b.forma_pagamento || "").trim() || null, id).run();
  if (b.data_entrega !== undefined) await c.env.DB.prepare("UPDATE ordens_compra SET data_entrega=? WHERE id=?").bind((b.data_entrega || "").trim() || null, id).run();
  const atual = await carregarOrdem(c.env, id);
  return c.json({ ok: true, ordem: atual });
});

// ── Aprovar: gera PDF e envia no WhatsApp ─────────────────────────────────────
compras.post("/ordens/:id/aprovar", async (c) => {
  const g = await exigirFuncao(c, "compras.aprovar"); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const o = await carregarOrdem(c.env, id);
  if (!o) return c.json({ error: "nao_encontrada" }, 404);
  if (o.status === "recusada") return c.json({ error: "recusada" }, 409);
  // Fluxo obrigatório: precisa COTAR antes de aprovar (não dá pra aprovar direto do "aguardando").
  if (o.status === "aguardando_aprovacao") return c.json({ error: "cote_antes" }, 409);
  const reenvio = o.status === "compra_efetuada" || o.status === "enviada" || o.status === "aprovada"; // já passou por aprovação → é reenvio

  const num = ((await c.env.DB.prepare("SELECT valor FROM config WHERE chave='estoque_min_wpp'").first<{ valor: string | null }>().catch(() => null))?.valor || "").trim();
  if (!num) return c.json({ error: "numero_nao_configurado" }, 400);

  const now = agoraBR();
  const dataBR = `${p2(now.getUTCDate())}/${p2(now.getUTCMonth() + 1)}/${now.getUTCFullYear()}`;
  const itens: OrdemCompraItem[] = (o.itens as Array<Record<string, unknown>>).map((it) => ({
    nome: String(it.nome || ""), tamanho: (it.tamanho as string) || undefined, cor: (it.cor as string) || undefined,
    codigo: (it.codigo as string) || undefined, unidade: (it.unidade as string) || undefined,
    saldo: it.saldo == null ? undefined : Number(it.saldo), minimo: it.minimo == null ? undefined : Number(it.minimo),
    qtd: Number(it.qtd) || 0, preco: Number(it.preco) || 0,
  }));
  if (!itens.length) return c.json({ error: "sem_itens" }, 400);
  const fornNome = (o.fornecedor as FornDados)?.nome || (o.fornecedor_nome as string) || "—";
  const total = totalItens(itens);

  // Marca aprovada ANTES de enviar (quem aprovou / quando).
  // No REENVIO (ordem já aprovada/enviada) preserva o aprovador original via COALESCE.
  const aprovadoEm = new Date().toISOString();
  if (reenvio) {
    await c.env.DB.prepare(
      "UPDATE ordens_compra SET status='aprovada', total=?, aprovado_por_id=COALESCE(aprovado_por_id,?), aprovado_por_nome=COALESCE(aprovado_por_nome,?), aprovado_em=COALESCE(aprovado_em,?), erro=NULL WHERE id=?"
    ).bind(total, g.u.id, g.u.nome, aprovadoEm, id).run();
  } else {
    await c.env.DB.prepare(
      "UPDATE ordens_compra SET status='aprovada', total=?, aprovado_por_id=?, aprovado_por_nome=?, aprovado_em=?, erro=NULL WHERE id=?"
    ).bind(total, g.u.id, g.u.nome, aprovadoEm, id).run();
  }

  let base64 = "";
  try {
    const bytes = await gerarOrdemCompra({
      empresa: (o.empresa as EmpresaDados) || { nome: "Big Tricot" },
      fornecedor: (o.fornecedor as FornDados) || { nome: fornNome },
      numero: String(o.numero), data: dataBR, itens,
      data_entrega: dataEntregaBR((o.data_entrega as string) || null),
      forma_pagamento: (o.forma_pagamento as string) || null,
      obs: (o.obs as string) || null,
    });
    base64 = abParaBase64(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  } catch (e) {
    await c.env.DB.prepare("UPDATE ordens_compra SET erro=? WHERE id=?").bind("pdf_falhou: " + String(e), id).run();
    return c.json({ ok: false, status: "aprovada", motivo: "pdf_falhou", detalhe: String(e) }, 500);
  }

  const rBR = (n: number) => { try { return "R$ " + (Number(n) || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); } catch { return "R$ " + (Number(n) || 0).toFixed(2); } };
  const caption =
    `🧾 *ORDEM DE COMPRA* ${o.numero}\n` +
    `📅 ${dataBR}\n` +
    `🚛 ${fornNome}\n` +
    `${itens.length} item(ns) · Total estimado ${rBR(total)}` +
    (o.obs ? `\n📝 ${o.obs}` : "");
  const fileName = `${o.numero}.pdf`.replace(/[^\w.\-]+/g, "_");

  const r = await enviarMidiaZapi(c.env, num, {
    url: "", docData: `data:application/pdf;base64,${base64}`,
    ehImagem: false, ext: "pdf", fileName, caption,
  }).catch(() => ({ enviado: false }));

  if (r.enviado) {
    await c.env.DB.prepare("UPDATE ordens_compra SET status='compra_efetuada', enviado_em=?, erro=NULL WHERE id=?").bind(new Date().toISOString(), id).run();
    return c.json({ ok: true, status: "compra_efetuada", numero: num });
  }
  const motivo = (r as { motivo?: string }).motivo || "falha";
  await c.env.DB.prepare("UPDATE ordens_compra SET erro=? WHERE id=?").bind("envio: " + motivo, id).run();
  return c.json({ ok: false, status: "aprovada", motivo });
});

// ── Recusar ───────────────────────────────────────────────────────────────────
compras.post("/ordens/:id/recusar", async (c) => {
  const g = await exigirFuncao(c, "compras.aprovar"); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const o = await c.env.DB.prepare("SELECT status FROM ordens_compra WHERE id=?").bind(id).first<{ status: string }>();
  if (!o) return c.json({ error: "nao_encontrada" }, 404);
  if (o.status === "compra_efetuada" || o.status === "enviada") return c.json({ error: "ja_efetuada" }, 409);
  const b = await c.req.json<{ motivo?: string }>().catch(() => ({} as { motivo?: string }));
  await c.env.DB.prepare("UPDATE ordens_compra SET status='recusada', erro=? WHERE id=?").bind((b.motivo || "").trim() || null, id).run();
  return c.json({ ok: true, status: "recusada" });
});

// ── Marcar "em cotação" (gestor) — passo intermediário entre aguardando e aprovar.
//    Só avança a partir de 'aguardando_aprovacao'. ──────────────────────────────
compras.post("/ordens/:id/cotar", async (c) => {
  const g = await exigirFuncao(c, "compras.aprovar"); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const o = await c.env.DB.prepare("SELECT status FROM ordens_compra WHERE id=?").bind(id).first<{ status: string }>();
  if (!o) return c.json({ error: "nao_encontrada" }, 404);
  if (o.status !== "aguardando_aprovacao") return c.json({ error: "status_invalido", status: o.status }, 409);
  await c.env.DB.prepare("UPDATE ordens_compra SET status='cotando' WHERE id=?").bind(id).run();
  const atual = await carregarOrdem(c.env, id);
  return c.json({ ok: true, ordem: atual });
});

// ── Excluir ordem (somente MASTER / admin) ────────────────────────────────────
compras.delete("/ordens/:id", async (c) => {
  const g = await exigirFuncao(c, "compras.aprovar"); if ("erro" in g) return g.erro;
  if (!g.u.admin) return c.json({ error: "somente_master" }, 403);
  const id = c.req.param("id");
  const o = await c.env.DB.prepare("SELECT id FROM ordens_compra WHERE id=?").bind(id).first();
  if (!o) return c.json({ error: "nao_encontrada" }, 404);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM ordem_compra_itens WHERE ordem_id=?").bind(id),
    c.env.DB.prepare("DELETE FROM ordens_compra WHERE id=?").bind(id),
  ]);
  return c.json({ ok: true });
});

export default compras;
