// TROCAR ITEM de um pedido do catálogo (C…) que já foi impresso e está na Separação, ANTES de ir ao Syntech.
// O Syntech NUNCA é tocado: se o pedido já foi liberado/enviado, a troca é bloqueada (a Big troca lá dentro).
// Mexe só em dados nossos: itens (pedido de produção + pedido original do catálogo), códigos/etiquetas das peças,
// reserva de estoque do catálogo, peças dos cards de produção e histórico. Tudo com trava contra duplo clique.
import { Hono } from "hono";
import type { Env } from "../index";
import { exigirFuncaoRigida } from "../permissoes";
import { gerarCatalogoSite } from "./integracao";
import { unidadesEsperadas, atualizarPecasDosCards } from "./pedidos";
import { NUM_PRODUCAO } from "../loja-producao";
import { medidaNoCadastro } from "../medida-cadastro";
import { carregarCores } from "../cores-kit";
import { consumoDosKits, explodirAlvo, saldoDe, reservadoDe, montarReservaAtomica, type ItemReserva, faltasDaReserva, ehRefReservavel, FILTRO_RESERVA_ATIVA } from "../loja-estoque";
import { temReceita, ehKtEd } from "../estoque-etiqueta";
import { consumoDoPedido, baixarPorPedido, estornarPedido } from "../estoque-baixa";
import { flagLigado, FLAG_RESERVAS } from "../flags";
import { registrar } from "../pedido-historico";
import { refsOcultos, refOculta, bloqueioExclusivoCliente } from "../produto-visibilidade";
import { refsSoEstoque, faltasForaDeLinha } from "../catalogo-regras";

export const trocarItem = new Hono<{ Bindings: Env }>();

const uid = () => crypto.randomUUID();
const norm = (s: unknown) => String(s ?? "").trim().toLowerCase();
const normMed = (s: unknown) => String(s ?? "").toLowerCase().replace(/[×]/g, "x").replace(/[^a-z0-9]/g, "");
const UF_NORTE = new Set(["AC", "AP", "AM", "PA", "RO", "RR", "TO", "AL", "BA", "CE", "MA", "PB", "PE", "PI", "RN", "SE"]);
const SETORES: Record<string, string> = { tecelagem: "Tecelagem", passadoria: "Passadoria", corte: "Corte", costura: "Costura", revisao: "Revisão", separacao: "Separação", estoque: "Separação", expedicao: "Expedição", fiscal: "Fiscal", transporte: "Transporte" };
const nomeSetor = (s: string) => SETORES[s] || s;
const MOTIVOS = ["Cliente pediu outra cor", "Cliente pediu outro tamanho", "Cliente pediu outro produto", "Peça com defeito ou avariada", "Erro no pedido", "Outro motivo"];

type PedRow = { id: string; numero_erp: string | null; status: string | null; codigo_pai: string | null; erp_integracao: number | null; cliente_nome: string | null };
type LojaRow = { id: string; erp_sync_status: string | null; erp_liberado: number | null; erp_numero: string | null; cliente_id: string | null; valor_total: number | null };
type ItemRow = { id: string; produto: string | null; ref: string | null; cor_grade: string | null; tamanho: string | null; erp_tamanho: string | null; qtd: number; kit: number | null; cod_cor: number | null; valor_unit: number | null; origem: string | null };
type PecaRow = { codigo: string; pedido_id: string; seq: number; produto: string | null; ref: string | null; cor: string | null; tamanho: string | null; tipo: string | null; kit: number; criado_em: string | null; bipado_em: string | null; bipado_por: string | null; nivel: string; grupo: number | null; separado_em: string | null; separado_por: string | null; etiqueta: number | null };
const COLS_ITEM = "id, produto, ref, cor_grade, tamanho, erp_tamanho, qtd, kit, cod_cor, valor_unit, origem";
const mudou = (r: unknown) => Number((r as { meta?: { changes?: number } })?.meta?.changes ?? 0) > 0;
const BT = (n: number | null) => (n ? "BT" + String(n).padStart(6, "0") : null);

// ── contexto: o pedido de produção (C…), o original do catálogo e os bloqueios gerais ──
async function contexto(env: Env, id: string): Promise<{ erro: string; http?: number } | { prod: PedRow; loja: LojaRow }> {
  const prod = await env.DB.prepare("SELECT id, numero_erp, status, codigo_pai, erp_integracao, cliente_nome FROM pedidos WHERE id=?").bind(id).first<PedRow>();
  if (!prod) return { erro: "Pedido não encontrado.", http: 404 };
  if (["excluido", "cancelado"].includes(String(prod.status || ""))) return { erro: "Esse pedido foi cancelado ou excluído." };
  const num = String(prod.numero_erp || "").trim();
  if (!Number(prod.erp_integracao) || !NUM_PRODUCAO.test(num)) return { erro: "Só dá para trocar item de pedido do catálogo (número C…). Pedido que nasceu no Syntech é trocado dentro do Syntech, pela Big." };
  if (String(prod.codigo_pai || "").trim()) return { erro: "Este pedido está juntado numa explosão. Peça ao PCP para separar antes de trocar o item." };
  const loja = await env.DB.prepare("SELECT id, erp_sync_status, erp_liberado, erp_numero, cliente_id, valor_total FROM pedidos WHERE canal='loja_b2b' AND producao_numero=? ORDER BY created_at DESC LIMIT 1").bind(num).first<LojaRow>();
  if (!loja) return { erro: "Não encontrei o pedido original do catálogo ligado a este número. Fale com o PCP." };
  if (Number(loja.erp_liberado) === 1 || loja.erp_numero || String(loja.erp_sync_status || "") !== "producao")
    return { erro: "Este pedido já foi liberado/enviado ao Syntech (situação: " + (loja.erp_sync_status || "—") + "). O Syntech é só da Big: a troca precisa ser feita lá dentro, pela Big." };
  return { prod, loja };
}

const separar = (it: { kit?: number | null; ref?: string | null }, kits: Awaited<ReturnType<typeof consumoDosKits>>) =>
  Number(it.kit) === 1 || ehKtEd(it.ref) || temReceita(kits, it.ref);

type CardRow = { parte: string; setor: string; status: string };
// Bloqueio de UM item, a partir de dados JÁ carregados (nenhuma consulta). "" = pode trocar.
function bloqueioPuro(it: ItemRow, cards: CardRow[], bipadasNoItem: number, kits: Awaited<ReturnType<typeof consumoDosKits>>): string {
  if (String(it.origem || "").trim()) return "Este item veio de outro pedido (explosão). Peça ao PCP.";
  if (separar(it, kits)) {
    const fora = cards.find((c) => /^pronta-entrega/.test(c.parte) && c.setor !== "estoque");
    if (fora) return `Este pedido já passou da Separação (está em ${nomeSetor(fora.setor)}). Resolva com o PCP.`;
  } else {
    const andou = cards.find((c) => !/^pronta-entrega/.test(c.parte) && (c.setor !== "tecelagem" || c.status !== "aguardando"));
    if (andou) return `Esse item já está em produção no setor ${nomeSetor(andou.setor)}. Resolva com o PCP.`;
    if (!cards.some((c) => !/^pronta-entrega/.test(c.parte))) return "Esse item vai para a produção, mas o pedido não tem a produção criada. Resolva com o PCP.";
  }
  if (bipadasNoItem > 0) return "Já foi conferido na Expedição. Desfaça a conferência lá antes de trocar.";
  return "";
}
const chaveRefCor = (ref: unknown, cor: unknown) => String(ref ?? "").trim().toUpperCase() + "|" + String(cor ?? "").trim().toLowerCase();

// Bloqueio de UM item (usado na troca): carrega o que precisa e usa a mesma regra da lista.
async function bloqueioDoItem(env: Env, pedidoId: string, it: ItemRow, kits: Awaited<ReturnType<typeof consumoDosKits>>): Promise<string> {
  const [cards, exp] = await Promise.all([
    env.DB.prepare("SELECT parte, setor, status FROM producao WHERE pedido_id=?").bind(pedidoId).all<CardRow>(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM peca_codigo WHERE pedido_id=? AND upper(trim(COALESCE(ref,'')))=upper(trim(?)) AND lower(COALESCE(cor,''))=lower(?) AND bipado_em IS NOT NULL").bind(pedidoId, it.ref || "", it.cor_grade || "").first<{ n: number }>(),
  ]);
  return bloqueioPuro(it, cards.results || [], Number(exp?.n) || 0, kits);
}

const pecasDoItem = async (env: Env, pedidoId: string, ref: string | null, cor: string | null) =>
  ((await env.DB.prepare("SELECT * FROM peca_codigo WHERE pedido_id=? AND upper(trim(COALESCE(ref,'')))=upper(trim(?)) AND lower(COALESCE(cor,''))=lower(?) ORDER BY seq").bind(pedidoId, ref || "", cor || "").all<PecaRow>()).results) || [];

// ── situação: itens do pedido com o estado de cada um. ?leve=1 devolve só as linhas (instantâneo); o histórico é outra rota ──
trocarItem.get("/:id/trocar-item", async (c) => {
  const g = await exigirFuncaoRigida(c, "pedido.trocar_item"); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const leve = c.req.query("leve") === "1";
  const ctx = await contexto(c.env, id);
  if ("erro" in ctx) return c.json({ permitido: false, bloqueio: ctx.erro, itens: [], motivos: MOTIVOS }, ctx.http === 404 ? 404 : 200);
  const qItens = c.env.DB.prepare(`SELECT ${COLS_ITEM} FROM pedido_itens WHERE pedido_id=? AND qtd>0 ORDER BY rowid`).bind(id).all<ItemRow>();
  if (leve) {
    const itens = (await qItens).results || [];
    return c.json({ permitido: true, bloqueio: "", leve: true, numero: ctx.prod.numero_erp, itens: itens.map((it) => ({ id: it.id, produto: it.produto, ref: it.ref, cor: it.cor_grade, tamanho: it.tamanho, qtd: it.qtd, valor_unit: it.valor_unit })), motivos: MOTIVOS });
  }
  // tudo em paralelo e UMA consulta por tabela (antes eram ~3 consultas por item, uma atrás da outra)
  const [kits, ri, rc, rp] = await Promise.all([
    consumoDosKits(c.env), qItens,
    c.env.DB.prepare("SELECT parte, setor, status FROM producao WHERE pedido_id=?").bind(id).all<CardRow>(),
    c.env.DB.prepare("SELECT codigo, ref, cor, separado_em, bipado_em, etiqueta FROM peca_codigo WHERE pedido_id=? ORDER BY seq").bind(id).all<PecaRow>(),
  ]);
  const cards = rc.results || [], pecasAll = rp.results || [];
  const porItem = new Map<string, PecaRow[]>();
  for (const p of pecasAll) { const k = chaveRefCor(p.ref, p.cor); const l = porItem.get(k); if (l) l.push(p); else porItem.set(k, [p]); }
  const out = (ri.results || []).map((it) => {
    const pecas = porItem.get(chaveRefCor(it.ref, it.cor_grade)) || [];
    return {
      id: it.id, produto: it.produto, ref: it.ref, cor: it.cor_grade, tamanho: it.tamanho, qtd: it.qtd, valor_unit: it.valor_unit, estoque: separar(it, kits),
      pecas: pecas.length, separadas: pecas.filter((p) => p.separado_em).length, etiquetas: pecas.map((p) => BT(p.etiqueta)).filter(Boolean),
      bloqueio: bloqueioPuro(it, cards, pecas.filter((p) => p.bipado_em).length, kits),
    };
  });
  return c.json({ permitido: true, bloqueio: "", numero: ctx.prod.numero_erp, itens: out, motivos: MOTIVOS });
});

// histórico das trocas (carrega depois, sem travar a tela)
trocarItem.get("/:id/trocar-item/historico", async (c) => {
  const g = await exigirFuncaoRigida(c, "pedido.trocar_item"); if ("erro" in g) return g.erro;
  const rows = ((await c.env.DB.prepare("SELECT id, criado_em, usuario_nome, motivo, item_antigo, item_novo, valor_antes, valor_depois, pecas_novas, etiquetas_devolvidas FROM pedido_troca_item WHERE pedido_id=? ORDER BY criado_em DESC, rowid DESC").bind(c.req.param("id")).all<Record<string, string | number | null>>().catch(() => ({ results: [] as Record<string, string | number | null>[] }))).results || []);
  return c.json(rows.map((h) => ({ ...h, item_antigo: JSON.parse(String(h.item_antigo || "{}")), item_novo: JSON.parse(String(h.item_novo || "{}")), pecas_novas: JSON.parse(String(h.pecas_novas || "[]")), etiquetas_devolvidas: JSON.parse(String(h.etiquetas_devolvidas || "[]")) })));
});

// ── opções reais do catálogo para o item novo (mesma fonte da loja; o servidor revalida tudo no POST) ──
type Linha = { cod?: string; id_tamanho?: string; sul?: number; norte?: number };
type Grupo = { titulo?: string; desc?: string; ref?: string; linhas?: Linha[] };
type ProdCat = { nome?: string; _kit?: boolean; cores?: { id_cor: string; oculta?: boolean }[]; grupos?: Grupo[] };
async function regiaoDo(env: Env, lojaId: string): Promise<"sul" | "norte"> {
  const cli = await env.DB.prepare("SELECT c.loja_regiao AS r, c.uf AS uf FROM pedidos p LEFT JOIN clientes c ON c.id=p.cliente_id WHERE p.id=?").bind(lojaId).first<{ r: string | null; uf: string | null }>().catch(() => null);
  const r = String(cli?.r || "").trim().toLowerCase();
  if (r === "sul" || r === "norte") return r;
  return UF_NORTE.has(String(cli?.uf || "").trim().toUpperCase()) ? "norte" : "sul";
}
// busca tolerante: sem acento, sem maiúscula, várias palavras em qualquer ordem, pedaço de palavra/código
const semAcento = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
// código tolerante: hífen, espaço, ponto e barra não contam (ED1058-P = ed1058p = ED 1058 P = 1058-p)
const compacto = (s: unknown) => semAcento(s).replace(/[^a-z0-9]/g, "");
function casa(palavras: string[], termoC: string, texto: string, codn: string): boolean {
  if (termoC.length >= 2 && compacto(codn).includes(termoC)) return true;
  const alvo = texto + " " + codn, alvoC = compacto(alvo);
  return palavras.every((w) => { const wc = compacto(w); return alvo.includes(w) || (wc.length >= 2 && alvoC.includes(wc)); });
}
// saldo DISPONÍVEL (menos o reservado por outros pedidos) por cor/tamanho — só KT/ED
async function saldosDe(env: Env, ref: string, lojaId: string): Promise<{ total: number; linhas: { cor: string; tamanho: string; qtd: number }[] }> {
  const rows = ((await env.DB.prepare("SELECT cor, tamanho, saldo FROM erp_estoque WHERE lower(ref)=lower(?)").bind(ref).all<{ cor: string | null; tamanho: string | null; saldo: number }>()).results) || [];
  const linhas: { cor: string; tamanho: string; qtd: number }[] = []; let total = 0;
  for (const r of rows) {
    const q = Math.max(0, (Number(r.saldo) || 0) - (await reservadoDe(env, ref, String(r.cor || ""), String(r.tamanho || ""), lojaId)));
    total += q; linhas.push({ cor: String(r.cor || ""), tamanho: await medidaDoCodigo(env, ref, String(r.tamanho || "")), qtd: q });
  }
  return { total, linhas };
}
type TamEsp = { medida?: string; tamanho?: string; atacado?: number; varejo?: number };
function espelhoOpcoes(coresJson: string | null, tamJson: string | null, varejo: boolean, fator: number) {
  let cores: { nome?: string }[] = [], tams: (TamEsp | string)[] = [];
  try { const a = JSON.parse(coresJson || "[]"); if (Array.isArray(a)) cores = a; } catch { /* sem cores */ }
  try { const a = JSON.parse(tamJson || "[]"); if (Array.isArray(a)) tams = a; } catch { /* sem tamanhos */ }
  return {
    cores: cores.filter((x) => x?.nome).map((x) => ({ id: "m:" + x.nome, nome: String(x.nome) })),
    tamanhos: tams.map((t) => (typeof t === "string" ? { medida: t } as TamEsp : t)).filter((t) => t.medida).map((t) => ({ id: "m:" + t.medida, medida: String(t.medida), preco: Math.round((Number(varejo ? t.varejo : t.atacado) || 0) * fator * 100) / 100 })),
  };
}
trocarItem.get("/:id/trocar-item/opcoes", async (c) => {
  const g = await exigirFuncaoRigida(c, "pedido.trocar_item"); if ("erro" in g) return g.erro;
  const ctx = await contexto(c.env, c.req.param("id"));
  if ("erro" in ctx) return c.json({ erro: ctx.erro }, 409);
  return c.json(await buscarOpcoes(c.env, ctx.loja.id, c.req.query("busca")));
});

// busca de produto (catálogo + cadastro do Syntech): usada na troca de item e na inclusão de item novo
export async function buscarOpcoes(env: Env, lojaId: string, busca: unknown) {
  const termo = semAcento(busca).trim().slice(0, 80);
  const palavras = termo.split(/\s+/).filter(Boolean);
  const termoC = compacto(termo);
  if (!palavras.length || termoC.length < 2) return { itens: [], motivos: [], oculto: false };
  const reg = await regiaoDo(env, lojaId);
  const cat = await gerarCatalogoSite(env, true);
  const med = new Map(cat.banco_tamanhos.map((t) => [String(t.id), String(t.medida || t.nome || "")]));
  const corNome = new Map(cat.banco_cores.map((x) => [String(x.id), String(x.nome)]));
  const ach: { pts: number; o: Record<string, unknown> }[] = [];
  const vistos = new Set<string>();
  const pontos = (codn: string, nome: string) => {
    const codC = compacto(codn);
    return codC === termoC ? 100 : codC.startsWith(termoC) ? 80 : /^(kt|ed)/.test(codC) && codC.slice(2).startsWith(termoC) ? 70 : codC.includes(termoC) ? 60
      : palavras.every((w) => nome.split(/[^a-z0-9]+/).some((t) => t.startsWith(w))) ? 40 : 20;
  };
  for (const p of (cat.produtos as ProdCat[])) {
    for (const gr of p.grupos || []) {
      const todas = (gr.linhas || []).filter((l) => l.cod);
      const cods = [...new Set(todas.map((l) => String(l.cod)))];
      for (const cod of cods) {
        const nome = semAcento([p.nome, gr.titulo, gr.desc].join(" ")), codn = semAcento(cod);
        const coresTxt = semAcento((p.cores || []).filter((x) => !x.oculta).map((x) => corNome.get(x.id_cor) || x.id_cor).join(" "));
        if (!casa(palavras, termoC, nome + " " + coresTxt, codn)) continue;
        if (vistos.has(codn)) continue; vistos.add(codn);
        const ls = todas.filter((l) => String(l.cod) === cod);
        const limitado = ehRefReservavel(cod) || !!p._kit;
        const sd = limitado ? await saldosDe(env, cod, lojaId) : null;
        ach.push({ pts: pontos(codn, nome), o: {
          cod, nome: String(p.nome || ""), grupo: String(gr.titulo || ""), kit: !!p._kit, limitado, tipo: /^ED/i.test(cod) ? "Edição limitada" : limitado ? "Estoque" : "Sob encomenda",
          saldo: sd ? sd.total : null, saldos: sd ? sd.linhas : [],
          tamanhos: ls.map((l) => { const medida = med.get(String(l.id_tamanho)) || String(l.id_tamanho); return { id: String(l.id_tamanho), medida, preco: Number(reg === "norte" ? l.norte : l.sul) || 0, disp: sd ? sd.linhas.filter((x) => normMed(x.tamanho) === normMed(medida)).reduce((t, x) => t + x.qtd, 0) : null }; }),
          cores: (p.cores || []).filter((x) => !x.oculta).map((x) => ({ id: x.id_cor, nome: corNome.get(x.id_cor) || x.id_cor })),
        } });
      }
    }
  }
  // KT/ED que o catálogo não montou (ex.: ainda sem foto/agrupamento) mas existem no espelho do Syntech: oferece direto do espelho, com saldo
  const motivos: string[] = [];
  const espelho = ((await env.DB.prepare("SELECT ref, nome, inativo, cores, tamanhos, atualizado_em FROM erp_produtos WHERE upper(ref) GLOB 'ED[0-9]*' OR upper(ref) GLOB 'KT[0-9]*' OR upper(ref) GLOB 'PE[0-9]*'").all<{ ref: string; nome: string | null; inativo: number | null; cores: string | null; tamanhos: string | null; atualizado_em: string | null }>().catch(() => ({ results: [] }))).results) || [];
  const cfgE = async (k: string) => (await env.DB.prepare("SELECT valor FROM config WHERE chave=?").bind(k).first<{ valor: string | null }>().catch(() => null))?.valor || "";
  const markupN = Number(await cfgE("catalogo_markup_norte_pct")) || 10, varejo = (await cfgE("catalogo_preco")) === "varejo";
  const cad = await carregarCores(env); // regra única de cor (src/cores-kit)
  for (const r of espelho) {
    r.cores = JSON.stringify(cad.de(r.ref));
    const codn = semAcento(r.ref);
    if (vistos.has(codn)) continue;
    if (!casa(palavras, termoC, semAcento(r.nome) + " " + semAcento(r.cores), codn)) continue;
    const rotulo = `${r.ref} · ${String(r.nome || "").trim()}`;
    if (Number(r.inativo)) { motivos.push(`Existe no Syntech (${rotulo}) mas está inativo.`); continue; }
    if (/\s/.test(r.ref)) { motivos.push(`Existe no Syntech (${rotulo}) mas o código tem espaço e não é aceito.`); continue; }
    const sd = await saldosDe(env, r.ref, lojaId);
    if (sd.total <= 0) { motivos.push(`Existe no Syntech (${rotulo}) mas está sem saldo em estoque (ou o estoque ainda não chegou do Syntech).`); continue; }
    const m = espelhoOpcoes(r.cores, r.tamanhos, varejo, reg === "norte" ? 1 + markupN / 100 : 1);
    if (!m.tamanhos.length || !m.cores.length) { motivos.push(`Existe no Syntech (${rotulo}) com saldo, mas sem cor ou tamanho cadastrado.`); continue; }
    vistos.add(codn);
    ach.push({ pts: pontos(codn, semAcento(r.nome)), o: { cod: r.ref, nome: String(r.nome || "").trim(), grupo: "do cadastro do Syntech", kit: /^KT/i.test(r.ref), limitado: true, tipo: /^ED/i.test(r.ref) ? "Edição limitada" : "Estoque", saldo: sd.total, saldos: sd.linhas, tamanhos: m.tamanhos.map((t) => ({ ...t, disp: sd.linhas.filter((x) => normMed(x.tamanho) === normMed(t.medida)).reduce((a, x) => a + x.qtd, 0) })), cores: m.cores } });
  }
  // ESTOQUE LIMITADO (KT/ED): só entra o que tem saldo disponível (saldo − reservado por OUTROS pedidos). Tamanho e cor dependem um do outro (combos).
  const semSaldo: string[] = [];
  for (let i = ach.length - 1; i >= 0; i--) {
    const o = ach[i].o as { cod: string; nome: string; limitado: boolean; saldos: { cor: string; tamanho: string; qtd: number }[]; tamanhos: { id: string; medida: string; disp?: number | null }[]; cores: { id: string; nome: string }[]; combos?: { tamanho_id: string; cor_id: string; qtd: number }[] };
    if (!o.limitado) continue;
    const combos: { tamanho_id: string; cor_id: string; qtd: number }[] = [];
    for (const sl of o.saldos || []) {
      if (!(sl.qtd > 0)) continue;
      const t = o.tamanhos.find((x) => normMed(x.medida) === normMed(sl.tamanho));
      const cr = o.cores.find((x) => semAcento(x.nome).trim() === semAcento(sl.cor).trim());
      if (t && cr) { const j = combos.find((k) => k.tamanho_id === t.id && k.cor_id === cr.id); if (j) j.qtd += sl.qtd; else combos.push({ tamanho_id: t.id, cor_id: cr.id, qtd: sl.qtd }); }
    }
    if (!combos.length) { semSaldo.push(`Existe no Syntech (${o.cod} · ${o.nome}) mas está sem saldo disponível em estoque.`); ach.splice(i, 1); continue; }
    o.combos = combos;
    o.tamanhos = o.tamanhos.filter((t) => combos.some((k) => k.tamanho_id === t.id));
    o.cores = o.cores.filter((cr) => combos.some((k) => k.cor_id === cr.id));
  }
  motivos.push(...semSaldo);
  ach.sort((x, y) => y.pts - x.pts || String(x.o.cod).localeCompare(String(y.o.cod)));
  const itens = ach.slice(0, 40).map((x) => x.o);
  if (!itens.length && !motivos.length) {
    const ult = ((await env.DB.prepare("SELECT MAX(atualizado_em) AS u FROM erp_produtos").first<{ u: string | null }>().catch(() => null))?.u) || "";
    motivos.push("Não encontrado no catálogo nem no cadastro do Syntech. Se for um produto novo, ele ainda não chegou do Syntech (a ponte traz os cadastros a cada poucos minutos)" + (ult ? "; última atualização do cadastro: " + ult.slice(0, 16).replace("T", " ") + " (UTC)" : "") + ".");
  }
  return { itens, motivos: itens.length ? [] : motivos, oculto: false };
}

// ── troca ──
type Corpo = { item_id?: string; esperado?: { ref?: string; cor?: string; qtd?: number }; cod?: string; tamanho_id?: string; cor_id?: string; qtd?: number; motivo?: string; chave?: string; verificar?: boolean };
type Novo = { ref: string; produto: string; cor: string; tamanho: string; erp_tamanho: string; cod_cor: number; qtd: number; valor_unit: number; kit: number };

export async function resolverNovo(env: Env, b: Corpo, lojaId: string, clienteId: string | null, kits: Awaited<ReturnType<typeof consumoDosKits>>): Promise<{ erro: string } | { n: Novo }> {
  const cod = String(b.cod || "").trim(), qtd = Math.trunc(Number(b.qtd) || 0);
  if (!cod || !b.tamanho_id || !b.cor_id) return { erro: "Escolha o produto, o tamanho e a cor do item novo." };
  if (qtd < 1 || qtd > 999) return { erro: "Informe a quantidade (de 1 a 999)." };
  // a equipe usa o catálogo COMPLETO (como o Catálogo Interno); só o exclusivo/private label de outro cliente é barrado
  if (clienteId) { const bl = await bloqueioExclusivoCliente(env, clienteId, [cod]); if (bl) return { erro: bl }; }
  const reg = await regiaoDo(env, lojaId);
  let medida = "", cor = "", preco = 0, nomeProd = "";
  if (String(b.tamanho_id).startsWith("m:")) {
    // KT/ED que o catálogo não montou, oferecido direto do cadastro do Syntech (espelho)
    if (!ehRefReservavel(cod) || !String(b.cor_id).startsWith("m:")) return { erro: "Esse produto/tamanho não existe no catálogo." };
    const e = await env.DB.prepare("SELECT nome, inativo, cores, tamanhos FROM erp_produtos WHERE ref=?").bind(cod).first<{ nome: string | null; inativo: number | null; cores: string | null; tamanhos: string | null }>().catch(() => null);
    if (!e || Number(e.inativo)) return { erro: `O produto ${cod} não está ativo no cadastro do Syntech.` };
    const cfgE = async (k: string) => (await env.DB.prepare("SELECT valor FROM config WHERE chave=?").bind(k).first<{ valor: string | null }>().catch(() => null))?.valor || "";
    const mk = Number(await cfgE("catalogo_markup_norte_pct")) || 10;
    const m = espelhoOpcoes(JSON.stringify((await carregarCores(env)).de(cod)), e.tamanhos, (await cfgE("catalogo_preco")) === "varejo", reg === "norte" ? 1 + mk / 100 : 1);
    const t = m.tamanhos.find((x) => x.id === b.tamanho_id), cr = m.cores.find((x) => x.id === b.cor_id);
    if (!t || !cr) return { erro: "Esse tamanho ou cor não existe no cadastro do Syntech." };
    medida = t.medida; cor = cr.nome; preco = t.preco; nomeProd = String(e.nome || "");
  } else {
    const cat = await gerarCatalogoSite(env, true);
    const med = new Map(cat.banco_tamanhos.map((t) => [String(t.id), String(t.medida || t.nome || "")]));
    const corNome = new Map(cat.banco_cores.map((x) => [String(x.id), String(x.nome)]));
    let linha: Linha | null = null, prod: ProdCat | null = null;
    for (const p of (cat.produtos as ProdCat[])) for (const gr of p.grupos || []) for (const l of gr.linhas || []) if (String(l.cod) === cod && String(l.id_tamanho) === String(b.tamanho_id)) { linha = l; prod = p; }
    if (!linha || !prod) return { erro: "Esse produto/tamanho não existe no catálogo." };
    if (!(prod.cores || []).some((x) => x.id_cor === b.cor_id && !x.oculta)) return { erro: "Essa cor não existe para o produto escolhido." };
    medida = med.get(String(b.tamanho_id)) || String(b.tamanho_id); cor = corNome.get(String(b.cor_id)) || String(b.cor_id);
    preco = Math.round((Number(reg === "norte" ? linha.norte : linha.sul) || 0) * 100) / 100; nomeProd = String(prod.nome || "");
  }
  if (!(preco > 0)) return { erro: `O produto ${cod} (${medida}) está sem preço no catálogo.` };
  const row = await env.DB.prepare("SELECT nome, cores, tamanhos FROM erp_produtos WHERE ref=?").bind(cod).first<{ nome: string | null; cores: string | null; tamanhos: string | null }>().catch(() => null);
  if (!row) return { erro: `O produto ${cod} não foi encontrado no cadastro do Syntech.` };
  let tams: { tamanho?: string; medida?: string }[] = [];
  try { const a = JSON.parse(row.tamanhos || "[]"); if (Array.isArray(a)) tams = a; } catch { /* sem tamanhos */ }
  const t = tams.find((x) => norm(x.medida) === norm(medida) || norm(x.tamanho) === norm(medida));
  let erpTam = t ? String(t.tamanho || t.medida || "").trim() : (tams[0] ? String(tams[0].tamanho || tams[0].medida || "").trim() : "");
  if (erpTam.length > 10) erpTam = erpTam.slice(0, 10);
  const codCor = (await carregarCores(env)).codigo(cod, cor);
  if (codCor == null) return { erro: `A cor "${cor}" do produto ${cod} não foi encontrada no Syntech.` };
  return { n: { ref: cod, produto: String(row.nome || nomeProd || cod).trim().slice(0, 120), cor, tamanho: medida, erp_tamanho: erpTam, cod_cor: codCor, qtd, valor_unit: preco, kit: (await refsSoEstoque(env, {}, clienteId || "")).has(cod.toLowerCase()) || separar({ ref: cod }, kits) ? 1 : 0 } };
}

// medida legível (ex.: "120×180") do código de tamanho, pela regra única (src/nomes-produto)
const medidaDoCodigo = async (env: Env, ref: string, cod: string): Promise<string> => (await medidaNoCadastro(env, ref, cod)).replace(/\s+/g, "").replace(/x/gi, "×");

// o que falta de estoque para o pedido FICAR com estes itens (só peças que RESERVAM: KT/ED/peças de kit).
// `foco` = só as peças DO ITEM NOVO (as demais linhas do pedido já estão reservadas/separadas e não podem barrar a troca).
// A mensagem diz a causa real: reservado por outro pedido, estoque só em outro tamanho/cor, ou sem saldo nenhum.
async function faltasPara(env: Env, lojaId: string, itensFinais: ItemReserva[], foco?: ItemReserva[]) {
  const alvo = await explodirAlvo(env, itensFinais);
  const chave = (a: { ref: string; cor: string; tam: string }) => `${a.ref.toLowerCase()}|${(a.cor || "").toLowerCase()}|${a.tam || ""}`;
  const chavesFoco = foco ? new Set((await explodirAlvo(env, foco)).map(chave)) : null;
  const faltas: string[] = [];
  for (const a of alvo) {
    if (chavesFoco && !chavesFoco.has(chave(a))) continue;
    const saldo = await saldoDe(env, a.ref, a.cor, a.tam), outros = await reservadoDe(env, a.ref, a.cor, a.tam, lojaId);
    const tem = saldo - outros;
    if (tem >= a.qtd) continue;
    const p = await env.DB.prepare("SELECT nome FROM erp_produtos WHERE lower(ref)=lower(?)").bind(a.ref).first<{ nome: string | null }>().catch(() => null);
    const med = await medidaDoCodigo(env, a.ref, a.tam);
    let m = `${p?.nome || a.ref} ${a.cor || ""}${a.tam ? " " + med : ""}: precisa de ${a.qtd}, disponível ${Math.max(0, tem)}`;
    if (outros > 0) {
      const quem = ((await env.DB.prepare(`SELECT COALESCE(NULLIF(p.producao_numero,''), p.numero_erp) AS num, p.cliente_nome AS cli, SUM(rv.qtd) AS q FROM erp_reserva rv JOIN pedidos p ON p.id=rv.pedido_id
        WHERE lower(rv.ref)=lower(?) AND lower(COALESCE(rv.cor,''))=lower(?) AND COALESCE(rv.tamanho,'')=? AND rv.pedido_id<>? AND ${FILTRO_RESERVA_ATIVA} GROUP BY 1,2`).bind(a.ref, a.cor, a.tam, lojaId).all<{ num: string | null; cli: string | null; q: number }>().catch(() => ({ results: [] }))).results) || [];
      m += `. ${outros} reservado(s) para outro pedido: ` + quem.map((x) => `${x.num || "—"} (${x.cli || "—"}) ${x.q}`).join(", ");
    } else if (saldo <= 0) m += ". Não há saldo desse tamanho/cor no estoque";
    // há estoque da MESMA peça em outro tamanho/cor? (muito comum: escolher 60×150 quando o estoque está em 120×180)
    const outras = ((await env.DB.prepare("SELECT cor, tamanho, saldo FROM erp_estoque WHERE lower(ref)=lower(?) AND saldo>0 AND NOT (lower(COALESCE(cor,''))=lower(?) AND COALESCE(tamanho,'')=?)").bind(a.ref, a.cor, a.tam).all<{ cor: string | null; tamanho: string | null; saldo: number }>().catch(() => ({ results: [] }))).results) || [];
    const livres: string[] = [];
    for (const o of outras) { const d = (Number(o.saldo) || 0) - (await reservadoDe(env, a.ref, String(o.cor || ""), String(o.tamanho || ""), lojaId)); if (d > 0) livres.push(`${o.cor || ""} ${await medidaDoCodigo(env, a.ref, String(o.tamanho || ""))}: ${d}`); }
    if (livres.length) m += `. Essa peça tem estoque em: ${livres.join(" · ")}`;
    faltas.push(m);
  }
  return faltas;
}

trocarItem.post("/:id/trocar-item", async (c) => {
  const g = await exigirFuncaoRigida(c, "pedido.trocar_item"); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const b = await c.req.json<Corpo>().catch(() => ({} as Corpo));
  const chave = String(b.chave || "").trim().slice(0, 80);
  const erro = (msg: string, http = 409, extra: Record<string, unknown> = {}) => c.json({ ok: false, erro: "bloqueado", msg, ...extra }, http as 409);

  // duplo clique / reenvio: a mesma chave devolve a troca que já foi feita
  if (chave && !b.verificar) {
    const ja = await c.env.DB.prepare("SELECT id FROM pedido_troca_item WHERE chave=?").bind(chave).first<{ id: string }>();
    if (ja) return c.json({ ok: true, repetido: true, troca_id: ja.id, msg: "Essa troca já tinha sido feita." });
  }
  const motivo = String(b.motivo || "").trim().slice(0, 300);
  if (!b.verificar && motivo.length < 3) return erro("Informe o motivo da troca.", 400);
  const ctx = await contexto(c.env, id);
  if ("erro" in ctx) return erro(ctx.erro, ctx.http || 409);
  const kits = await consumoDosKits(c.env);
  const antigo = b.item_id ? await c.env.DB.prepare(`SELECT ${COLS_ITEM} FROM pedido_itens WHERE id=? AND pedido_id=?`).bind(b.item_id, id).first<ItemRow>() : null;
  if (!antigo || Number(antigo.qtd) <= 0) return erro("Esse item não existe mais no pedido. Feche e abra o pedido de novo.");
  const esp = b.esperado || {};
  if (norm(esp.ref) !== norm(antigo.ref) || norm(esp.cor) !== norm(antigo.cor_grade) || Number(esp.qtd) !== Number(antigo.qtd))
    return erro("Esse item acabou de ser alterado por outra pessoa. Feche e abra o pedido de novo para ver como ficou.");
  const bl = await bloqueioDoItem(c.env, id, antigo, kits); if (bl) return erro(bl);

  const r = await resolverNovo(c.env, b, ctx.loja.id, ctx.loja.cliente_id, kits);
  if ("erro" in r) return erro(r.erro, 422);
  const novo = r.n;
  if (norm(novo.ref) === norm(antigo.ref) && norm(novo.cor) === norm(antigo.cor_grade) && normMed(novo.tamanho) === normMed(antigo.tamanho)) return erro("O item novo é igual ao atual. Escolha outro produto, cor ou tamanho.", 422);
  const classeAntiga = separar(antigo, kits), classeNova = novo.kit === 1;
  if (classeAntiga !== classeNova) return erro(classeAntiga
    ? "O item atual sai do ESTOQUE (separação) e o novo vai para a PRODUÇÃO. Essa troca muda o caminho do pedido: peça ao PCP."
    : "O item atual vai para a PRODUÇÃO e o novo sai do ESTOQUE (separação). Essa troca muda o caminho do pedido: peça ao PCP.", 422);

  const todos = ((await c.env.DB.prepare(`SELECT ${COLS_ITEM} FROM pedido_itens WHERE pedido_id=? AND qtd>0`).bind(id).all<ItemRow>()).results) || [];
  if (todos.some((x) => x.id !== antigo.id && norm(x.ref) === norm(novo.ref) && norm(x.cor_grade) === norm(novo.cor))) {
    const h = await c.env.DB.prepare("SELECT criado_em, usuario_nome FROM pedido_troca_item WHERE pedido_id=? AND lower(item_novo) LIKE ? ORDER BY criado_em DESC LIMIT 1").bind(id, "%" + novo.ref.toLowerCase() + "%").first<{ criado_em: string; usuario_nome: string | null }>().catch(() => null);
    const quando = h ? " Já foi trocado por esse item em " + h.criado_em.slice(8, 10) + "/" + h.criado_em.slice(5, 7) + " por " + (h.usuario_nome || "—") + "; a peça está reservada para este pedido." : "";
    return erro("Esse produto nessa cor já está neste pedido." + quando + " Aumente a quantidade dele em vez de trocar.", 422);
  }
  if (todos.some((x) => x.id !== antigo.id && norm(x.ref) === norm(antigo.ref) && norm(x.cor_grade) === norm(antigo.cor_grade))) return erro("O pedido tem mais de uma linha desse produto/cor. Resolva com o PCP.");
  // a linha correspondente no pedido ORIGINAL do catálogo (é ela que vai ao Syntech): tem que ser uma só
  const lojaItens = ((await c.env.DB.prepare(`SELECT ${COLS_ITEM} FROM pedido_itens WHERE pedido_id=?`).bind(ctx.loja.id).all<ItemRow>()).results) || [];
  const pares = lojaItens.filter((x) => norm(x.ref) === norm(antigo.ref) && norm(x.cor_grade) === norm(antigo.cor_grade) && Number(x.qtd) === Number(antigo.qtd) && norm(x.tamanho) === norm(antigo.tamanho));
  if (pares.length !== 1) return erro("Não achei, no pedido original do catálogo, a linha desse item (ou há mais de uma igual). Fale com o PCP.");
  const lojaAntigo = pares[0];

  // estoque: o pedido FICA com os itens novos — KT/ED/peças de kit só se houver saldo (sob encomenda é ilimitado)
  const soEstoque = await refsSoEstoque(c.env, {}, ctx.loja.cliente_id || "");
  const marcados = new Set((((await c.env.DB.prepare("SELECT id FROM pedido_itens WHERE pedido_id=? AND de_estoque=1").bind(ctx.loja.id).all<{ id: string }>()).results) || []).map((x) => x.id));
  const novoDoSaldo = soEstoque.has(novo.ref.toLowerCase());
  const finais = [...todos.filter((x) => x.id !== antigo.id).map((x) => ({ ref: String(x.ref || ""), cor: String(x.cor_grade || ""), tam: String(x.erp_tamanho || ""), qtd: Number(x.qtd) || 0 })), { ref: novo.ref, cor: novo.cor, tam: novo.erp_tamanho, qtd: novo.qtd }];
  const lojaFinais = [...lojaItens.filter((x) => x.id !== lojaAntigo.id).map((x) => ({ ref: String(x.ref || ""), cor: String(x.cor_grade || ""), tam: String(x.erp_tamanho || ""), qtd: Number(x.qtd) || 0, doEstoque: marcados.has(x.id) })), { ref: novo.ref, cor: novo.cor, tam: novo.erp_tamanho, qtd: novo.qtd, doEstoque: novoDoSaldo }];
  const faltas = await faltasPara(c.env, ctx.loja.id, lojaFinais, [{ ref: novo.ref, cor: novo.cor, tam: novo.erp_tamanho, qtd: novo.qtd, doEstoque: novoDoSaldo }]);
  // fora de linha sem autorização: só entra se houver saldo, e sai do estoque (nunca vira produção)
  for (const f of await faltasForaDeLinha(c.env, [{ ref: novo.ref, cor: novo.cor, tam: novo.erp_tamanho, qtd: novo.qtd }], soEstoque, ctx.loja.id)) faltas.push(`${novo.produto} ${f.cor}: fora de linha, precisa de ${f.qtd}, disponível ${f.disponivel}`);
  if (faltas.length) return c.json({ ok: false, erro: "sem_estoque", msg: "Sem estoque para o item novo. Nada foi alterado. " + faltas.join("; ") + ".", faltas }, 409);
  const valorAntes = Math.round(lojaItens.reduce((s, x) => s + (Number(x.qtd) || 0) * (Number(x.valor_unit) || 0), 0) * 100) / 100;
  const valorDepois = Math.round((lojaItens.filter((x) => x.id !== lojaAntigo.id).reduce((s, x) => s + (Number(x.qtd) || 0) * (Number(x.valor_unit) || 0), 0) + novo.qtd * novo.valor_unit) * 100) / 100;
  if (b.verificar) return c.json({ ok: true, verificado: true, disponivel: true, valor_antes: valorAntes, valor_depois: valorDepois, preco: novo.valor_unit, produto: novo.produto, cor: novo.cor, tamanho: novo.tamanho });

  // ── etiquetas/peças: as do item antigo são ANULADAS (número nunca reaproveitado); as do novo recebem número novo ──
  const velhas = await pecasDoItem(c.env, id, antigo.ref, antigo.cor_grade);
  const todasCods = ((await c.env.DB.prepare("SELECT codigo, nivel, grupo, seq FROM peca_codigo WHERE pedido_id=? UNION ALL SELECT codigo, '', NULL, 0 FROM peca_codigo_anulado WHERE pedido_id=?").bind(id, id).all<{ codigo: string; nivel: string; grupo: number | null; seq: number }>()).results) || [];
  const trocaId = uid();
  const quem = g.u.nome || g.u.id;
  const guarda = "EXISTS (SELECT 1 FROM pedido_itens WHERE id=? AND pedido_id=? AND COALESCE(ref,'')=? AND COALESCE(cor_grade,'')=? AND qtd=?)";
  const gb = [antigo.id, id, antigo.ref || "", antigo.cor_grade || "", antigo.qtd];
  const stmts: D1PreparedStatement[] = [];
  const novasPecas: { codigo: string; tipo: string; produto: string | null; tamanho: string }[] = [];
  const m = todasCods.map((x) => /^(.*)-(K\d+|\d+)$/.exec(x.codigo)).find(Boolean);
  if (todasCods.length && m) {
    const pref = m[1];
    const maxPeca = Math.max(0, ...todasCods.map((x) => /-(\d+)$/.exec(x.codigo)).filter(Boolean).map((x) => Number(x![1])));
    const maxK = Math.max(0, ...todasCods.map((x) => /-K(\d+)$/.exec(x.codigo)).filter(Boolean).map((x) => Number(x![1])), ...todasCods.map((x) => Number(x.grupo) || 0));
    const maxSeq = Math.max(0, ...todasCods.map((x) => Number(x.seq) || 0));
    const exp = await unidadesEsperadas(c.env, id, [{ produto: novo.produto, ref: novo.ref, cor: novo.cor, tamanho: novo.tamanho, qtd: novo.qtd, kit: novo.kit }]);
    let pn = maxPeca, i = 0;
    for (const u of exp?.unidades || []) {
      const grupo = u.grupo != null ? maxK + u.grupo : null;
      const codigo = u.nivel === "kit" ? `${pref}-K${grupo}` : `${pref}-${String(++pn).padStart(3, "0")}`;
      stmts.push(c.env.DB.prepare(
        `INSERT INTO peca_codigo (codigo, pedido_id, seq, produto, ref, cor, tamanho, tipo, kit, nivel, grupo, componente_ref, componente_nome) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,? WHERE ${guarda}`
      ).bind(codigo, id, maxSeq + (++i), u.produto, u.ref, u.cor, u.tamanho, u.tipo, u.nivel === "kit" || u.grupo != null ? 1 : 0, u.nivel, grupo, u.componente_ref || null, u.componente_nome || null, ...gb));
      novasPecas.push({ codigo, tipo: u.tipo, produto: u.produto, tamanho: u.tamanho });
    }
  }
  const resumoItem = (x: { produto: string | null; ref: string | null; cor_grade?: string | null; cor?: string; tamanho: string | null; qtd: number; valor_unit: number | null }) => ({ produto: x.produto, ref: x.ref, cor: x.cor_grade ?? x.cor ?? null, tamanho: x.tamanho, qtd: x.qtd, valor_unit: x.valor_unit });
  const reservaAntes = ((await c.env.DB.prepare("SELECT id, ref, cor, tamanho, qtd FROM erp_reserva WHERE pedido_id=?").bind(ctx.loja.id).all()).results) || [];
  const devolvidas = velhas.map((p) => BT(p.etiqueta)).filter(Boolean) as string[];
  // 1) histórico + códigos anulados (só entram se o item ainda está como estava: trava contra 2 trocas ao mesmo tempo)
  stmts.unshift(c.env.DB.prepare(
    `INSERT INTO pedido_troca_item (id, chave, pedido_id, loja_id, numero, usuario_id, usuario_nome, motivo, item_antigo, item_novo, valor_antes, valor_depois, pecas_anuladas, pecas_novas, etiquetas_devolvidas, reserva)
     SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE ${guarda}`
  ).bind(trocaId, chave || trocaId, id, ctx.loja.id, ctx.prod.numero_erp, g.u.id, quem, motivo, JSON.stringify(resumoItem(antigo)), JSON.stringify(resumoItem({ ...novo, cor_grade: novo.cor })), valorAntes, valorDepois,
    JSON.stringify(velhas.map((p) => ({ codigo: p.codigo, tipo: p.tipo, etiqueta: BT(p.etiqueta), separado: !!p.separado_em }))), JSON.stringify(novasPecas), JSON.stringify(devolvidas), JSON.stringify({ antes: reservaAntes }), ...gb));
  for (const p of velhas) stmts.push(c.env.DB.prepare(
    `INSERT OR IGNORE INTO peca_codigo_anulado (codigo, pedido_id, troca_id, produto, ref, cor, tamanho, tipo, etiqueta, separado_em, anulado_por, componente_ref) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${guarda}`
  ).bind(p.codigo, id, trocaId, p.produto, p.ref, p.cor, p.tamanho, p.tipo, p.etiqueta, p.separado_em, quem, (p as { componente_ref?: string | null }).componente_ref ?? null, ...gb));
  // 2) as peças do item antigo saem (a etiqueta BT separada volta ao estoque: o monte só conta o que está ligado a um pedido) — antes de trocar a linha
  for (const p of velhas) stmts.push(c.env.DB.prepare(`DELETE FROM peca_codigo WHERE codigo=? AND pedido_id=? AND EXISTS (SELECT 1 FROM peca_codigo_anulado WHERE codigo=? AND troca_id=?)`).bind(p.codigo, id, p.codigo, trocaId));
  // 3) as linhas (pedido de produção e pedido original do catálogo) trocam no lugar — só se ainda estão como estavam
  stmts.push(c.env.DB.prepare(
    "UPDATE pedido_itens SET produto=?, ref=?, cor_grade=?, tamanho=?, erp_tamanho=?, cod_cor=?, qtd=?, kit=?, valor_unit=? WHERE id=? AND pedido_id=? AND COALESCE(ref,'')=? AND COALESCE(cor_grade,'')=? AND qtd=? AND EXISTS (SELECT 1 FROM pedido_troca_item WHERE id=?)"
  ).bind(novo.produto, novo.ref, novo.cor, novo.tamanho, novo.erp_tamanho, novo.cod_cor, novo.qtd, novo.kit, novo.valor_unit, ...gb, trocaId));
  stmts.push(c.env.DB.prepare(
    "UPDATE pedido_itens SET produto=?, ref=?, cor_grade=?, tamanho=?, erp_tamanho=?, cod_cor=?, qtd=?, valor_unit=? WHERE id=? AND pedido_id=? AND qtd=? AND EXISTS (SELECT 1 FROM pedido_troca_item WHERE id=?)"
  ).bind(novo.produto, novo.ref, novo.cor, novo.tamanho, novo.erp_tamanho, novo.cod_cor, novo.qtd, novo.valor_unit, lojaAntigo.id, ctx.loja.id, lojaAntigo.qtd, trocaId));
  stmts.push(c.env.DB.prepare("UPDATE pedido_itens SET de_estoque=? WHERE id=? AND pedido_id=? AND lower(ref)=lower(?)").bind(soEstoque.has(novo.ref.toLowerCase()) ? 1 : null, lojaAntigo.id, ctx.loja.id, novo.ref));
  stmts.push(c.env.DB.prepare("UPDATE pedidos SET valor_total=? WHERE id=? AND EXISTS (SELECT 1 FROM pedido_troca_item WHERE id=?)").bind(valorDepois, ctx.loja.id, trocaId));
  // a reserva do pedido original muda JUNTO com os itens (mesmo batch = tudo ou nada); a checagem de saldo continua dentro do INSERT
  const usaReserva = (await flagLigado(c.env, FLAG_RESERVAS)) || reservaAntes.length > 0; // reserva já existente nunca fica velha (mesmo com o interruptor desligado)
  const alvoVelho = usaReserva ? await explodirAlvo(c.env, [{ ref: String(lojaAntigo.ref || ""), cor: String(lojaAntigo.cor_grade || ""), tam: String(lojaAntigo.erp_tamanho || ""), qtd: Number(lojaAntigo.qtd) || 0, doEstoque: marcados.has(lojaAntigo.id) }]) : [];
  const alvoNovo = usaReserva ? await explodirAlvo(c.env, [{ ref: novo.ref, cor: novo.cor, tam: novo.erp_tamanho, qtd: novo.qtd, doEstoque: novoDoSaldo }]) : [];
  if (usaReserva) {
    // SÓ mexe na reserva do item trocado: o que as outras linhas já seguram NÃO é refeito (o saldo delas pode já ter sido baixado pela separação)
    const okTroca = "EXISTS (SELECT 1 FROM pedido_troca_item WHERE id=?)";
    const mesma = "pedido_id=? AND lower(ref)=lower(?) AND lower(COALESCE(cor,''))=lower(?) AND COALESCE(tamanho,'')=?";
    for (const a of alvoVelho) stmts.push(c.env.DB.prepare(`UPDATE erp_reserva SET qtd = qtd - ? WHERE ${mesma} AND ${okTroca}`).bind(a.qtd, ctx.loja.id, a.ref, a.cor || "", a.tam || "", trocaId));
    stmts.push(c.env.DB.prepare(`DELETE FROM erp_reserva WHERE pedido_id=? AND qtd<=0 AND ${okTroca}`).bind(ctx.loja.id, trocaId));
    for (const a of alvoNovo) stmts.push(c.env.DB.prepare(
      `INSERT INTO erp_reserva (id, pedido_id, ref, cor, tamanho, qtd)
         SELECT ?,?,?,?,?,? WHERE ${okTroca} AND ? + (SELECT COALESCE(SUM(qtd),0) FROM erp_reserva WHERE ${mesma}) <= (
            (SELECT COALESCE(SUM(saldo),0) FROM erp_estoque WHERE lower(ref)=lower(?) AND lower(COALESCE(cor,''))=lower(?) AND COALESCE(tamanho,'')=?)
            - (SELECT COALESCE(SUM(rv.qtd),0) FROM erp_reserva rv JOIN pedidos p ON p.id=rv.pedido_id
                WHERE lower(rv.ref)=lower(?) AND lower(COALESCE(rv.cor,''))=lower(?) AND COALESCE(rv.tamanho,'')=? AND rv.pedido_id<>? AND ${FILTRO_RESERVA_ATIVA}))`
    ).bind(uid(), ctx.loja.id, a.ref, a.cor || null, a.tam || null, a.qtd, trocaId, a.qtd, ctx.loja.id, a.ref, a.cor || "", a.tam || "", a.ref, a.cor, a.tam, a.ref, a.cor, a.tam, ctx.loja.id));
  }
  try { await c.env.DB.batch(stmts); }
  catch (e) {
    const ja = chave ? await c.env.DB.prepare("SELECT id FROM pedido_troca_item WHERE chave=?").bind(chave).first<{ id: string }>() : null;
    if (ja) return c.json({ ok: true, repetido: true, troca_id: ja.id, msg: "Essa troca já tinha sido feita." });
    return erro("Não consegui trocar o item agora. Nada foi alterado. (" + String((e as Error).message || e).slice(0, 120) + ")", 500);
  }
  const feita = await c.env.DB.prepare("SELECT id FROM pedido_troca_item WHERE id=?").bind(trocaId).first();
  if (!feita) return erro("Esse item acabou de ser trocado por outra pessoa. Feche e abra o pedido de novo.");

  // ── reserva do catálogo (refeita a partir do que está gravado; sem saldo → desfaz tudo) ──
  let reservaDepois: unknown[] = [];
  if (usaReserva) {
    const got = ((await c.env.DB.prepare("SELECT lower(ref) AS ref, lower(COALESCE(cor,'')) AS cor, COALESCE(tamanho,'') AS tam, SUM(qtd) AS q FROM erp_reserva WHERE pedido_id=? GROUP BY 1,2,3").bind(ctx.loja.id).all<{ ref: string; cor: string; tam: string; q: number }>()).results) || [];
    const falta = alvoNovo.some((a) => (got.find((x) => x.ref === a.ref.toLowerCase() && x.cor === (a.cor || "").toLowerCase() && x.tam === (a.tam || ""))?.q || 0) < a.qtd);
    if (falta) {
      // desfaz: itens, peças e histórico voltam ao que eram; a reserva é refeita com os itens antigos
      const volta: D1PreparedStatement[] = [
        c.env.DB.prepare("UPDATE pedido_itens SET produto=?, ref=?, cor_grade=?, tamanho=?, erp_tamanho=?, cod_cor=?, qtd=?, kit=?, valor_unit=? WHERE id=? AND pedido_id=?").bind(antigo.produto, antigo.ref, antigo.cor_grade, antigo.tamanho, antigo.erp_tamanho, antigo.cod_cor, antigo.qtd, antigo.kit, antigo.valor_unit, antigo.id, id),
        c.env.DB.prepare("UPDATE pedido_itens SET produto=?, ref=?, cor_grade=?, tamanho=?, erp_tamanho=?, cod_cor=?, qtd=?, valor_unit=? WHERE id=? AND pedido_id=?").bind(lojaAntigo.produto, lojaAntigo.ref, lojaAntigo.cor_grade, lojaAntigo.tamanho, lojaAntigo.erp_tamanho, lojaAntigo.cod_cor, lojaAntigo.qtd, lojaAntigo.valor_unit, lojaAntigo.id, ctx.loja.id),
        c.env.DB.prepare("UPDATE pedidos SET valor_total=? WHERE id=?").bind(Number(ctx.loja.valor_total) || valorAntes, ctx.loja.id),
        ...novasPecas.map((p) => c.env.DB.prepare("DELETE FROM peca_codigo WHERE codigo=? AND pedido_id=?").bind(p.codigo, id)),
        ...velhas.map((p) => c.env.DB.prepare("INSERT OR REPLACE INTO peca_codigo (codigo, pedido_id, seq, produto, ref, cor, tamanho, tipo, kit, criado_em, bipado_em, bipado_por, nivel, grupo, separado_em, separado_por, etiqueta, componente_ref, componente_nome) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
          .bind(p.codigo, p.pedido_id, p.seq, p.produto, p.ref, p.cor, p.tamanho, p.tipo, p.kit, p.criado_em, p.bipado_em, p.bipado_por, p.nivel, p.grupo, p.separado_em, p.separado_por, p.etiqueta, (p as { componente_ref?: string | null }).componente_ref ?? null, (p as { componente_nome?: string | null }).componente_nome ?? null)),
        c.env.DB.prepare("DELETE FROM peca_codigo_anulado WHERE troca_id=?").bind(trocaId),
        c.env.DB.prepare("DELETE FROM pedido_troca_item WHERE id=?").bind(trocaId),
      ];
      await c.env.DB.batch(volta).catch(() => {});
      await c.env.DB.batch([c.env.DB.prepare("DELETE FROM erp_reserva WHERE pedido_id=?").bind(ctx.loja.id), ...(reservaAntes as { id?: string; ref: string; cor: string | null; tamanho: string | null; qtd: number }[]).map((r) => c.env.DB.prepare("INSERT INTO erp_reserva (id, pedido_id, ref, cor, tamanho, qtd) VALUES (?,?,?,?,?,?)").bind(r.id || uid(), ctx.loja.id, r.ref, r.cor, r.tamanho, r.qtd))]).catch(() => {});
      const why = await faltasPara(c.env, ctx.loja.id, [{ ref: novo.ref, cor: novo.cor, tam: novo.erp_tamanho, qtd: novo.qtd, doEstoque: novoDoSaldo }], [{ ref: novo.ref, cor: novo.cor, tam: novo.erp_tamanho, qtd: novo.qtd, doEstoque: novoDoSaldo }]).catch(() => [] as string[]);
      return c.json({ ok: false, erro: "sem_estoque", msg: (why.length ? "Sem estoque para o item novo. " + why.join("; ") + "." : "Não consegui reservar o item novo agora, por um problema do sistema (não por falta de estoque). Nada foi alterado; tente de novo.") + " Nada foi alterado." }, 409);
    }
    reservaDepois = ((await c.env.DB.prepare("SELECT ref, cor, tamanho, qtd FROM erp_reserva WHERE pedido_id=?").bind(ctx.loja.id).all()).results) || [];
    await c.env.DB.prepare("UPDATE pedido_troca_item SET reserva=? WHERE id=?").bind(JSON.stringify({ antes: reservaAntes, depois: reservaDepois }), trocaId).run().catch(() => {});
  }
  // ── o que depende: peças dos cards (sem mover de setor), consumo de materiais/etiquetas de colar, linha do tempo ──
  await atualizarPecasDosCards(c.env, id).catch(() => {});
  try { await estornarPedido(c.env, id, { id: g.u.id, nome: quem }); await baixarPorPedido(c.env, id, await consumoDoPedido(c.env, id), { id: g.u.id, nome: quem }); } catch { /* ajusta depois */ }
  const descAnt = `${antigo.produto || antigo.ref} ${antigo.cor_grade || ""} ${antigo.tamanho || ""} (${antigo.qtd})`.replace(/\s+/g, " ");
  const descNovo = `${novo.produto} ${novo.cor} ${novo.tamanho} (${novo.qtd})`.replace(/\s+/g, " ");
  await registrar(c.env, ctx.loja.id, "troca_item", `Item trocado (${ctx.prod.numero_erp}): ${motivo}`, quem, descAnt, descNovo);
  return c.json({ ok: true, troca_id: trocaId, numero: ctx.prod.numero_erp, msg: "Item trocado.", reimprimir: novasPecas.length, etiquetas_anuladas: velhas.map((p) => p.codigo), etiquetas_novas: novasPecas.map((p) => p.codigo), etiquetas_devolvidas: devolvidas, desbipadas: velhas.filter((p) => p.separado_em).length, valor_antes: valorAntes, valor_depois: valorDepois });
});

// ── RELATÓRIO de reserva a mais (órfã): pedidos do catálogo ativos cuja reserva é MAIOR que o que os itens atuais pedem ──
// Só LÊ. Quem corrige é a rota "refazer-reserva" (abaixo), uma por pedido, sempre pelos itens atuais e sem apagar à mão.
trocarItem.get("/trocar-item/reservas-orfas", async (c) => {
  const g = await exigirFuncaoRigida(c, "pedido.trocar_item"); if ("erro" in g) return g.erro;
  const peds = ((await c.env.DB.prepare(`SELECT DISTINCT p.id, COALESCE(NULLIF(p.producao_numero,''), p.numero_erp) AS num, p.cliente_nome AS cli, p.erp_sync_status AS st FROM erp_reserva rv JOIN pedidos p ON p.id=rv.pedido_id WHERE ${FILTRO_RESERVA_ATIVA} LIMIT 400`).all<{ id: string; num: string | null; cli: string | null; st: string | null }>()).results) || [];
  const out: Record<string, unknown>[] = [];
  for (const p of peds) {
    const itens = ((await c.env.DB.prepare("SELECT ref, COALESCE(cor_grade,'') AS cor, COALESCE(erp_tamanho,'') AS tam, qtd, de_estoque FROM pedido_itens WHERE pedido_id=?").bind(p.id).all<{ ref: string; cor: string; tam: string; qtd: number; de_estoque: number | null }>()).results) || [];
    const esperado = new Map<string, number>();
    for (const a of await explodirAlvo(c.env, itens.map((x) => ({ ref: String(x.ref || ""), cor: x.cor, tam: x.tam, qtd: Number(x.qtd) || 0, doEstoque: x.de_estoque === 1 })))) { const k = `${a.ref.toLowerCase()}|${(a.cor || "").toLowerCase()}|${a.tam || ""}`; esperado.set(k, (esperado.get(k) || 0) + a.qtd); }
    const atual = ((await c.env.DB.prepare("SELECT ref, COALESCE(cor,'') AS cor, COALESCE(tamanho,'') AS tam, SUM(qtd) AS q FROM erp_reserva WHERE pedido_id=? GROUP BY 1,2,3").bind(p.id).all<{ ref: string; cor: string; tam: string; q: number }>()).results) || [];
    for (const r of atual) {
      const e = esperado.get(`${String(r.ref).toLowerCase()}|${String(r.cor).toLowerCase()}|${r.tam}`) || 0;
      if ((Number(r.q) || 0) > e) out.push({ pedido_id: p.id, numero: p.num, cliente: p.cli, situacao: p.st, ref: r.ref, cor: r.cor, tamanho: await medidaDoCodigo(c.env, r.ref, r.tam), reservado: Number(r.q) || 0, esperado: e, sobra: (Number(r.q) || 0) - e });
    }
  }
  return c.json({ total: out.length, itens: out, como_corrigir: "POST /api/pedidos/<pedido_id>/trocar-item/refazer-reserva (refaz a reserva só pelos itens atuais do pedido; nada é apagado à mão)" });
});

trocarItem.post("/:id/trocar-item/refazer-reserva", async (c) => {
  const g = await exigirFuncaoRigida(c, "pedido.trocar_item"); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const ped = await c.env.DB.prepare("SELECT id, canal, erp_sync_status AS st, erp_numero FROM pedidos WHERE id=?").bind(id).first<{ id: string; canal: string | null; st: string | null; erp_numero: string | null }>();
  if (!ped || ped.canal !== "loja_b2b") return c.json({ ok: false, erro: "bloqueado", msg: "Informe o pedido original do catálogo (o do relatório)." }, 409);
  if (!["producao", "pendente", "erro", "enviado"].includes(String(ped.st || ""))) return c.json({ ok: false, erro: "bloqueado", msg: "Esse pedido não tem reserva ativa." }, 409);
  const itens = ((await c.env.DB.prepare("SELECT ref, COALESCE(cor_grade,'') AS cor, COALESCE(erp_tamanho,'') AS tam, qtd, de_estoque FROM pedido_itens WHERE pedido_id=?").bind(id).all<{ ref: string; cor: string; tam: string; qtd: number; de_estoque: number | null }>()).results) || [];
  const antes = ((await c.env.DB.prepare("SELECT id, ref, cor, tamanho, qtd FROM erp_reserva WHERE pedido_id=?").bind(id).all<{ id: string; ref: string; cor: string | null; tamanho: string | null; qtd: number }>()).results) || [];
  const rr = await montarReservaAtomica(c.env, id, itens.map((x) => ({ ref: String(x.ref || ""), cor: x.cor, tam: x.tam, qtd: Number(x.qtd) || 0, doEstoque: x.de_estoque === 1 })));
  await c.env.DB.batch(rr.stmts);
  const faltou = (await faltasDaReserva(c.env, id, rr.alvo)).length > 0;
  if (faltou) { // não deu para reservar tudo: volta exatamente como estava
    await c.env.DB.batch([c.env.DB.prepare("DELETE FROM erp_reserva WHERE pedido_id=?").bind(id), ...antes.map((r) => c.env.DB.prepare("INSERT INTO erp_reserva (id, pedido_id, ref, cor, tamanho, qtd) VALUES (?,?,?,?,?,?)").bind(r.id, id, r.ref, r.cor, r.tamanho, r.qtd))]);
    return c.json({ ok: false, erro: "sem_estoque", msg: "Não foi possível refazer: o saldo não cobre os itens. A reserva ficou como estava." }, 409);
  }
  const depois = ((await c.env.DB.prepare("SELECT ref, cor, tamanho, qtd FROM erp_reserva WHERE pedido_id=?").bind(id).all()).results) || [];
  await registrar(c.env, id, "reserva_refeita", "Reserva refeita pelos itens atuais (conferência)", g.u.nome || g.u.id, JSON.stringify(antes.map((r) => ({ ref: r.ref, cor: r.cor, tamanho: r.tamanho, qtd: r.qtd }))), JSON.stringify(depois)).catch(() => {});
  return c.json({ ok: true, antes: antes.length, depois: depois.length });
});
