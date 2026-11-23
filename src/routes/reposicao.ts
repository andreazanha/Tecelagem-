// ─────────────────────────────────────────────────────────────────────────────
// REPOSIÇÃO DE ESTOQUE (manual) — a Big monta um pedido pra REPOR o próprio estoque.
//
// Como funciona (confirmado com o Sérgio/Syntech):
//  • O pedido de reposição é criado AQUI no nosso sistema, com cliente = BIG TRICOT
//    (a própria fábrica), canal='reposicao', reposicao=1, erp_sync_status='pendente'.
//  • Quando a Big LIGAR o interruptor (config 'reposicao_syntech_ativo'='1'), a ponte
//    grava esse pedido no Syntech como PEDIDO DE VENDA (prazo 9 = "não gera título" +
//    forma 5 = transferência, cliente = Big Tricot). A partir daí uma pessoa gera a
//    O.P. no Syntech e a produção segue pelo fluxo normal (tecelagem).
//  • Enquanto o interruptor estiver DESLIGADO (padrão), o pedido fica só aqui, pra
//    a Big CONFERIR o conteúdo antes de mandar pro Syntech. NADA vai pro ERP.
//
// REGRA DO ANDRÉ (item a item):
//  • KIT  → escolhe o KIT inteiro + cor + quantos kits. O kit é explodido nas peças
//    na hora de enviar pro Syntech (desmembrarKits, preço REAL por peça). Na
//    reposição o kit VAI pra tecelagem (produz pra repor) — regra 3.2 do manual.
//  • AVULSO (almofada/manta) → escolhe produto + cor + tamanho + quantidade.
//
// Tudo em português simples: a tela é pra equipe, não pra programador.
// ─────────────────────────────────────────────────────────────────────────────
import { Hono } from "hono";
import type { Env } from "../index";
import { exigirFuncao } from "../permissoes";
import { flagLigado, FLAG_REPOSICAO_SYNTECH } from "../flags";

export const reposicao = new Hono<{ Bindings: Env }>();

const uid = () => crypto.randomUUID();
const norm = (s: unknown) => String(s ?? "").trim().toLowerCase();

type CorErp = { numero?: number; nome?: string };
type TamErp = { medida?: string; tamanho?: string; atacado?: number; varejo?: number };

// Só entram na reposição produtos de ESTOQUE: código começa com KT ou ED (regra 3.2 do manual).
// Todo o resto é feito sob encomenda (produzido na hora) e NÃO aparece aqui.
function ehEstoque(ref: string): boolean {
  return /^(KT|ED)/i.test(String(ref || "").trim());
}
// KIT (escolhe por kit, sem tamanho) = começa com KT ou tem receita. ED = avulso (por tamanho).
function ehKit(ref: string, temReceita: boolean): boolean {
  return /^KT/i.test(String(ref || "").trim()) || temReceita;
}

function parseJsonArr<T>(raw: string | null): T[] {
  try { const a = JSON.parse(raw || "[]"); return Array.isArray(a) ? a : []; } catch { return []; }
}

// ── CATÁLOGO pra montar a tela (kits e avulsos, com cores e tamanhos) ────────
reposicao.get("/catalogo", async (c) => {
  const g = await exigirFuncao(c, "estoque.criar_reposicao"); if ("erro" in g) return g.erro;
  const { results } = await c.env.DB.prepare(
    "SELECT ref, nome, COALESCE(inativo,0) AS inativo, cores, tamanhos FROM erp_produtos ORDER BY nome"
  ).all<{ ref: string; nome: string | null; inativo: number; cores: string | null; tamanhos: string | null }>()
    .catch(() => ({ results: [] as { ref: string; nome: string | null; inativo: number; cores: string | null; tamanhos: string | null }[] }));

  // Refs que têm receita de kit (reforço: além do prefixo KT/ED).
  const recRows = await c.env.DB.prepare("SELECT DISTINCT kit_ref FROM erp_kit_receita")
    .all<{ kit_ref: string }>().catch(() => ({ results: [] as { kit_ref: string }[] }));
  const temReceita = new Set((recRows.results || []).map((r) => String(r.kit_ref || "").trim().toUpperCase()));

  // SALDO disponível por SKU (ref | cor | tamanho-código), do espelho do estoque do ERP.
  const estRows = await c.env.DB.prepare("SELECT ref, cor, tamanho, saldo FROM erp_estoque")
    .all<{ ref: string | null; cor: string | null; tamanho: string | null; saldo: number | null }>()
    .catch(() => ({ results: [] as { ref: string | null; cor: string | null; tamanho: string | null; saldo: number | null }[] }));
  const kEst = (ref: string, cor: string, tam: string) => `${ref.trim().toUpperCase()}|${cor.trim().toUpperCase()}|${tam.trim().toUpperCase()}`;
  const saldoDe = new Map<string, number>();
  for (const e of estRows.results || []) {
    saldoDe.set(kEst(String(e.ref || ""), String(e.cor || ""), String(e.tamanho || "")), Number(e.saldo) || 0);
  }

  // RECEITA dos kits (peças que compõem cada kit) — pro kit mostrar o disponível do Syntech.
  // O kit (KT) não existe no Syntech; o saldo vem das PEÇAS. Disponível do kit (por cor) =
  // menor (saldo da peça ÷ quantidade na receita) entre as peças.
  const recDetal = await c.env.DB.prepare("SELECT kit_ref, componente_ref, quantidade, tamanho FROM erp_kit_receita")
    .all<{ kit_ref: string; componente_ref: string; quantidade: number; tamanho: string | null }>()
    .catch(() => ({ results: [] as { kit_ref: string; componente_ref: string; quantidade: number; tamanho: string | null }[] }));
  const receitaDe = new Map<string, { comp: string; qtd: number; tam: string }[]>();
  for (const r of recDetal.results || []) {
    const k = String(r.kit_ref || "").trim().toUpperCase();
    const arr = receitaDe.get(k) || [];
    arr.push({ comp: String(r.componente_ref || "").trim(), qtd: Math.max(1, Number(r.quantidade) || 1), tam: String(r.tamanho || "").trim() });
    receitaDe.set(k, arr);
  }
  // Info de produto (nome + código→medida do tamanho) de TODOS os produtos — pras PEÇAS do kit.
  const prodInfo = new Map<string, { nome: string; tamMap: Map<string, string> }>();
  for (const p of results || []) {
    const r = String(p.ref || "").trim().toUpperCase();
    if (!r) continue;
    const tamMap = new Map<string, string>();
    for (const t of parseJsonArr<TamErp>(p.tamanhos)) {
      const cod = String(t.tamanho || t.medida || "").trim().toUpperCase();
      const med = String(t.medida || t.tamanho || "").trim();
      if (cod) tamMap.set(cod, med);
    }
    prodInfo.set(r, { nome: String(p.nome || p.ref || "").trim(), tamMap });
  }

  // Lista de produtos (por NOME). Mesma estrutura nas DUAS categorias:
  //   CATEGORIA → PRODUTO (nome) → CORES → variações:
  //     • Almofada (ED) → os TAMANHOS dela (50X50…), SKU = própria ref.
  //     • Kit (KT) → as PEÇAS da receita (peseira/manta 70X220 + almofadas), cada peça com
  //       seu nome+tamanho, SEU SKU (ref da peça) e o disponível daquela peça no Syntech.
  type Variacao = { sku: string; codigo: string; label: string; medida: string; preco: number; saldo: number | null };
  type Prod = {
    ref: string; nome: string; tipo: "kit" | "avulso"; categoria: string;
    cores: { nome: string; numero: number | null; tamanhos: Variacao[] }[];
  };
  const produtos: Prod[] = [];
  for (const p of results || []) {
    if (Number(p.inativo) === 1) continue;
    const ref = String(p.ref || "").trim();
    if (!ref || !ehEstoque(ref)) continue;                 // só KT/ED
    const kit = ehKit(ref, temReceita.has(ref.toUpperCase()));
    const rec = kit ? (receitaDe.get(ref.toUpperCase()) || []) : [];

    type Base = { sku: string; codigo: string; label: string; medida: string; preco: number };
    let base: Base[];
    if (kit && rec.length) {
      // PEÇAS do kit (da receita): nome da peça + tamanho; SKU = ref da peça.
      base = rec.map((r) => {
        const info = prodInfo.get(r.comp.toUpperCase());
        const medida = info?.tamMap.get(r.tam.trim().toUpperCase()) || r.tam || "UN";
        const nome = info?.nome || r.comp;
        return { sku: r.comp, codigo: (r.tam || "UN").slice(0, 10), label: `${nome}${medida ? " " + medida : ""}`.trim(), medida, preco: 0 };
      });
    } else {
      // Tamanhos do próprio produto (almofada; ou kit sem receita cadastrada).
      const tamanhos = parseJsonArr<TamErp>(p.tamanhos)
        .map((t) => {
          const codigo = String(t.tamanho || t.medida || "").trim().slice(0, 10);
          let medida = String(t.medida || t.tamanho || "").trim();
          if (medida.length > 14) medida = codigo;     // medida longa (composição) → usa o código
          return { sku: ref, codigo, label: medida || codigo, medida, preco: Math.round((Number(t.atacado) || Number(t.varejo) || 0) * 100) / 100 };
        })
        .filter((t) => t.codigo);
      base = tamanhos.length ? tamanhos : [{ sku: ref, codigo: "UN", label: "Único", medida: "Único", preco: 0 }];
    }

    const cores = parseJsonArr<CorErp>(p.cores)
      .map((cc) => ({ nome: String(cc.nome || "").trim(), numero: cc.numero != null ? Number(cc.numero) : null }))
      .filter((cc) => cc.nome)
      .map((cc) => ({
        ...cc,
        tamanhos: base.map((b) => {
          const s = saldoDe.get(kEst(b.sku, cc.nome, b.codigo));
          return { ...b, saldo: s == null ? null : Math.round(s) };
        }),
      }));
    const categoria = /^ED/i.test(ref) ? "Edição Limitada" : "Pronta Entrega";
    produtos.push({ ref, nome: String(p.nome || ref), tipo: kit ? "kit" : "avulso", categoria, cores });
  }
  produtos.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  // Categorias na ordem fixa que o André pediu (Edição Limitada e Pronta Entrega).
  const ordem = ["Edição Limitada", "Pronta Entrega"];
  const categorias = ordem.filter((cat) => produtos.some((p) => p.categoria === cat));
  return c.json({ produtos, categorias, total: produtos.length });
});

// ── CRIAR uma reposição ──────────────────────────────────────────────────────
// body: { itens: [{ tipo:'kit'|'avulso', ref, cor, tamanho?, qtd }], observacao? }
reposicao.post("/criar", async (c) => {
  const g = await exigirFuncao(c, "estoque.criar_reposicao"); if ("erro" in g) return g.erro;
  let body: { itens?: { tipo?: string; ref?: string; cor?: string; tamanho?: string; qtd?: number | string }[]; observacao?: string } = {};
  try { body = await c.req.json(); } catch { return c.json({ erro: "json_invalido", msg: "Não consegui ler a reposição." }, 400); }
  const itensIn = Array.isArray(body.itens) ? body.itens : [];
  const observacao = String(body.observacao || "").trim().slice(0, 400) || null;
  if (!itensIn.length) return c.json({ erro: "sem_itens", msg: "Adicione pelo menos um item na reposição." }, 400);

  // Cliente = a PRÓPRIA Big Tricot. Prefere o cadastro que já tem código no ERP.
  const cli = await c.env.DB.prepare(
    "SELECT id, nome, COALESCE(cnpj,'') AS cnpj, COALESCE(codigo_erp,'') AS codigo_erp FROM clientes " +
    "WHERE UPPER(COALESCE(nome,'')) LIKE '%BIG%TRICOT%' ORDER BY (CASE WHEN COALESCE(codigo_erp,'')<>'' THEN 0 ELSE 1 END) LIMIT 1"
  ).first<{ id: string; nome: string | null; cnpj: string; codigo_erp: string }>();
  if (!cli) return c.json({ erro: "sem_cliente_big", msg: "Não achei o cadastro da Big Tricot no sistema. Avise o André." }, 422);

  // Resolve cada item (código do Syntech: cod_cor + tamanho + preço) lendo o espelho erp_produtos.
  const refs = [...new Set(itensIn.map((i) => String(i.ref || "").trim()).filter(Boolean))];
  const mapProd = new Map<string, { cores: CorErp[]; tamanhos: TamErp[] }>();
  for (const ref of refs) {
    const row = await c.env.DB.prepare("SELECT cores, tamanhos FROM erp_produtos WHERE ref=?").bind(ref)
      .first<{ cores: string | null; tamanhos: string | null }>();
    if (row) mapProd.set(ref, { cores: parseJsonArr<CorErp>(row.cores), tamanhos: parseJsonArr<TamErp>(row.tamanhos) });
  }

  type Linha = { ref: string; nome: string; corNome: string; cod_cor: number | null; tamanho: string; erp_tamanho: string; qtd: number; valor_unit: number; kit: boolean };
  const linhas: Linha[] = [];
  const erros: string[] = [];
  for (const it of itensIn) {
    const ref = String(it.ref || "").trim();
    const qtd = Math.max(0, Math.trunc(Number(it.qtd) || 0));
    const corNome = String(it.cor || "").trim();
    if (!ref || qtd <= 0) continue;
    const isKit = (it.tipo === "kit") || /^KT/i.test(ref);
    const p = mapProd.get(ref);
    if (!p) { erros.push(`Produto ${ref} não está no catálogo do ERP.`); continue; }
    // Cor → cod_cor
    let cod_cor: number | null = null;
    const cor = p.cores.find((cc) => norm(cc.nome) === norm(corNome));
    if (cor && cor.numero != null) cod_cor = Number(cor.numero);
    if (cod_cor == null) { erros.push(`Cor "${corNome || "(vazia)"}" do produto ${ref} não encontrada.`); continue; }

    if (isKit) {
      // Kit: guarda o TAMANHO escolhido (pro registro mostrar "Kit · 50X50"). O preço/explosão
      // são recalculados por desmembrarKits (peça a peça) na hora de enviar ao Syntech.
      const medida = String(it.tamanho || "").trim();
      const tam = p.tamanhos.find((t) => norm(t.tamanho) === norm(medida) || norm(t.medida) === norm(medida)) || p.tamanhos[0];
      const erp_tamanho = String(tam?.tamanho || tam?.medida || medida || "UN").trim().slice(0, 10) || "UN";
      const nome = (await c.env.DB.prepare("SELECT nome FROM erp_produtos WHERE ref=?").bind(ref).first<{ nome: string | null }>())?.nome || ref;
      linhas.push({ ref, nome, corNome, cod_cor, tamanho: medida || erp_tamanho, erp_tamanho, qtd, valor_unit: 0, kit: true });
    } else {
      // Avulso: precisa do tamanho escolhido + preço (atacado por tamanho).
      const medida = String(it.tamanho || "").trim();
      const tam = p.tamanhos.find((t) => norm(t.tamanho) === norm(medida) || norm(t.medida) === norm(medida));
      if (!tam) { erros.push(`Tamanho "${medida || "(vazio)"}" do produto ${ref} não encontrado.`); continue; }
      const erp_tamanho = String(tam.tamanho || tam.medida || medida).trim().slice(0, 10);
      const preco = Math.round((Number(tam.atacado) || Number(tam.varejo) || 0) * 100) / 100;
      const nome = (await c.env.DB.prepare("SELECT nome FROM erp_produtos WHERE ref=?").bind(ref).first<{ nome: string | null }>())?.nome || ref;
      linhas.push({ ref, nome, corNome, cod_cor, tamanho: medida || erp_tamanho, erp_tamanho, qtd, valor_unit: preco, kit: false });
    }
  }
  if (erros.length) return c.json({ erro: "mapeamento_incompleto", msg: "Alguns itens não puderam ser identificados.", detalhe: [...new Set(erros)] }, 422);
  if (!linhas.length) return c.json({ erro: "sem_itens_validos", msg: "Nenhum item válido na reposição." }, 400);

  const total = Math.round(linhas.reduce((s, r) => s + r.qtd * r.valor_unit, 0) * 100) / 100;
  const pedidoId = uid();
  const stmts: D1PreparedStatement[] = [];
  stmts.push(c.env.DB.prepare(
    `INSERT INTO pedidos (id, cliente_nome, cliente_id, cliente_cnpj, tipo, reposicao, status, canal, valor_total,
        erp_sync_status, erp_liberado, observacao, data_pedido, created_at)
     VALUES (?, ?, ?, ?, 'pedido', 1, 'aguardando_aprovacao', 'reposicao', ?, 'pendente', 1, ?, datetime('now'), datetime('now'))`
  ).bind(pedidoId, cli.nome || "BIG TRICOT", cli.id, cli.cnpj || null, total, observacao));
  for (const r of linhas) {
    stmts.push(c.env.DB.prepare(
      `INSERT INTO pedido_itens (id, pedido_id, produto, ref, cor_grade, cod_cor, tamanho, erp_tamanho, qtd, valor_unit, parte)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unico')`
    ).bind(uid(), pedidoId, r.nome, r.ref, r.corNome, r.cod_cor, r.tamanho, r.erp_tamanho, r.qtd, r.valor_unit));
  }
  await c.env.DB.batch(stmts);

  const ligado = await flagLigado(c.env, FLAG_REPOSICAO_SYNTECH);
  return c.json({
    ok: true, pedido_id: pedidoId, total, pecas: linhas.reduce((s, r) => s + r.qtd, 0),
    syntech_ligado: ligado,
    cliente: { nome: cli.nome, codigo_erp: cli.codigo_erp || null },
    aviso: ligado
      ? "A reposição vai para o Syntech na próxima rodada da ponte."
      : "Reposição criada só no sistema (o envio ao Syntech está DESLIGADO). Confira e, quando quiser ligar, avise.",
  });
});

// ── LISTA das reposições (pra conferir) ──────────────────────────────────────
reposicao.get("/lista", async (c) => {
  const g = await exigirFuncao(c, "estoque.criar_reposicao"); if ("erro" in g) return g.erro;
  const { results: peds } = await c.env.DB.prepare(
    `SELECT id, COALESCE(erp_sync_status,'pendente') AS sync, erp_numero, valor_total, observacao,
            created_at, erp_sync_erro
       FROM pedidos WHERE canal='reposicao' ORDER BY created_at DESC LIMIT 50`
  ).all<{ id: string; sync: string; erp_numero: number | null; valor_total: number | null; observacao: string | null; created_at: string | null; erp_sync_erro: string | null }>()
    .catch(() => ({ results: [] as { id: string; sync: string; erp_numero: number | null; valor_total: number | null; observacao: string | null; created_at: string | null; erp_sync_erro: string | null }[] }));
  const lista = [];
  for (const p of peds || []) {
    const { results: itens } = await c.env.DB.prepare(
      "SELECT produto, ref, cor_grade, tamanho, qtd, valor_unit FROM pedido_itens WHERE pedido_id=? ORDER BY rowid"
    ).bind(p.id).all<{ produto: string | null; ref: string | null; cor_grade: string | null; tamanho: string | null; qtd: number | null; valor_unit: number | null }>()
      .catch(() => ({ results: [] as { produto: string | null; ref: string | null; cor_grade: string | null; tamanho: string | null; qtd: number | null; valor_unit: number | null }[] }));
    const label =
      p.sync === "enviado" ? (p.erp_numero ? `Enviado ao Syntech · nº ${p.erp_numero}` : "Enviado ao Syntech") :
      p.sync === "erro" ? "Com erro" :
      p.sync === "cancelado" ? "Cancelada" :
      "Criada (ainda não enviada)";
    lista.push({
      id: p.id, sync: p.sync, label, erp_numero: p.erp_numero, valor_total: Number(p.valor_total) || 0,
      observacao: p.observacao || "", data: p.created_at || "", erro: p.erp_sync_erro || "",
      pecas: (itens || []).reduce((s, i) => s + (Number(i.qtd) || 0), 0),
      itens: (itens || []).map((i) => ({
        produto: String(i.produto || ""), ref: String(i.ref || ""), cor: String(i.cor_grade || ""),
        tamanho: String(i.tamanho || ""), qtd: Number(i.qtd) || 0, valor_unit: Number(i.valor_unit) || 0,
      })),
    });
  }
  const ligado = await flagLigado(c.env, FLAG_REPOSICAO_SYNTECH);
  return c.json({ lista, syntech_ligado: ligado });
});

// ── CANCELAR uma reposição que ainda NÃO foi enviada ─────────────────────────
reposicao.post("/cancelar", async (c) => {
  const g = await exigirFuncao(c, "estoque.criar_reposicao"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ id?: string }>().catch(() => ({} as { id?: string }));
  const id = String(b.id || "").trim();
  if (!id) return c.json({ erro: "sem_id" }, 400);
  const p = await c.env.DB.prepare("SELECT COALESCE(erp_sync_status,'pendente') AS sync FROM pedidos WHERE id=? AND canal='reposicao' LIMIT 1")
    .bind(id).first<{ sync: string }>();
  if (!p) return c.json({ erro: "nao_encontrada", msg: "Reposição não encontrada." }, 404);
  if (p.sync === "enviado") return c.json({ erro: "ja_enviada", msg: "Essa reposição já foi enviada ao Syntech — não dá pra cancelar por aqui." }, 409);
  await c.env.DB.prepare("UPDATE pedidos SET erp_sync_status='cancelado' WHERE id=? AND canal='reposicao'").bind(id).run();
  return c.json({ ok: true });
});
