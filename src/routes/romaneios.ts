import { usuarioLogado } from "../sessao";
import { comOrigem } from "../parcial-linha";
import { ehExplosao, origemDoItem } from "../linhas-pedido";
import { Hono, type Context } from "hono";
import type { Env } from "../index";
import { romaneioCostura, romaneioTassel, criarCatalogo, tabelaDeTasseis, valorDoTassel, type ItemBase, type RomaneioCostura } from "../classificar";
import { carregarComposicoes } from "../composicao";
import { gerarRomaneioCostura, gerarRomaneioTassel, gerarRelatorioPagamento, gerarReciboPagamento, type PedidoInfo, type ServicoLinha } from "../pdf";
import { pixPayload } from "../pix";
import { linhasForaDoSetor } from "./producao";
import { situacaoNoCorte, escolher, comandosDeEnvio, ErroEnvio, type Item, type SituacaoCorte } from "../corte-envio";
import { exigirFuncao } from "../permissoes";
import { chaveDoItem, nomeDoRotulo } from "../parcial-linha";

export const romaneios = new Hono<{ Bindings: Env }>();

async function catalogoDe(env: Env) {
  const m = await env.DB.prepare(
    "SELECT nome, parte, composicao, ref, tassel_peseira, tassel_almofada, pronta_entrega FROM modelos"
  ).all();
  return criarCatalogo(m.results as never[], await carregarComposicoes(env));
}
function br(iso?: string | null): string {
  if (!iso) return "—";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

interface CosturaServico {
  nome: string;
  valor: number;
  agrupamento: string;
}
async function servicosCostura(env: Env): Promise<CosturaServico[]> {
  const { results } = await env.DB.prepare(
    "SELECT nome, valor, agrupamento FROM costura ORDER BY nome"
  ).all<CosturaServico>();
  return results;
}
async function tabelaTassel(env: Env): Promise<Record<string, number>> {
  const { results } = await env.DB.prepare("SELECT cor, tamanho, valor FROM tasseis").all<{
    cor: string;
    tamanho: string;
    valor: number;
  }>();
  return tabelaDeTasseis(results);
}

// Monta as linhas do romaneio: cada serviço cadastrado cobra a família dele
// (peseira_manta / almofada_capa / todas). Qtd vem das peças somadas.
function montarServicos(servicos: CosturaServico[], rom: RomaneioCostura): { linhas: ServicoLinha[]; totalValor: number } {
  const linhas: ServicoLinha[] = [];
  for (const s of servicos) {
    const qtd =
      s.agrupamento === "peseira_manta" ? rom.peseirasMantas : s.agrupamento === "almofada_capa" ? rom.almofadasCapas : rom.totalPecas;
    if (qtd <= 0) continue;
    const valorUnit = Math.max(0, Number(s.valor) || 0);
    linhas.push({ nome: s.nome, agrupamento: s.agrupamento, qtd, valorUnit, total: qtd * valorUnit });
  }
  const totalValor = linhas.reduce((sum, l) => sum + l.total, 0);
  return { linhas, totalValor };
}

// Constrói as linhas a partir de uma EDIÇÃO manual (qtd/serviço informados na tela),
// puxando os valores do cadastro. Usado quando o usuário edita o romaneio.
async function linhasCosturaDe(env: Env, entrada: { nome?: string; qtd?: number | string }[]): Promise<ServicoLinha[]> {
  const map = new Map<string, { valor: number; agrupamento: string }>();
  for (const s of await servicosCostura(env)) map.set(s.nome, { valor: Number(s.valor) || 0, agrupamento: s.agrupamento });
  return entrada
    .filter((l) => Number(l.qtd) > 0 && (l.nome || "").trim())
    .map((l) => {
      const nome = (l.nome || "").trim();
      const qtd = Math.max(0, Math.trunc(Number(l.qtd) || 0));
      const cad = map.get(nome);
      const valorUnit = cad?.valor || 0;
      return { nome, agrupamento: cad?.agrupamento || "todas", qtd, valorUnit, total: qtd * valorUnit };
    });
}
async function linhasTasselDe(env: Env, entrada: { cor?: string; tamanho?: string; qtd?: number | string }[]) {
  const valores = await tabelaTassel(env);
  return entrada
    .filter((l) => Number(l.qtd) > 0 && (l.cor || "").trim())
    .map((l) => {
      const cor = (l.cor || "").trim();
      const tam: "G" | "P" = (l.tamanho || "G").trim().toUpperCase() === "P" ? "P" : "G";
      const qtd = Math.max(0, Math.trunc(Number(l.qtd) || 0));
      const valorUnit = valorDoTassel(valores, cor, tam);
      return { cor, tamanho: tam, tasseis: qtd, valorUnit, total: qtd * valorUnit };
    });
}

// Excluídos e os pedidos ORIGINAIS do catálogo/reposição não são ordens de produção (a produção deles é outro
// registro): romaneio neles pagaria a mesma peça duas vezes.
const SO_PRODUCAO = "COALESCE(status,'') <> 'excluido' AND NOT (COALESCE(canal,'') IN ('loja_b2b','reposicao') AND COALESCE(erp_integracao,0) = 0)";
const ehDeProducao = async (env: Env, id: string) => !!(await env.DB.prepare(`SELECT 1 AS x FROM pedidos WHERE id = ? AND ${SO_PRODUCAO}`).bind(id).first());

// LISTA dos pedidos que vão para produção (têm peças a costurar), com o romaneio já somado.
romaneios.get("/pedidos", async (c) => {
  const cat = await catalogoDe(c.env);
  const { results: peds } = await c.env.DB.prepare(
    `SELECT id, numero_erp, codigo_pai, cliente_nome, data_pedido, data_entrega, reposicao, created_at
       FROM pedidos WHERE ${SO_PRODUCAO} ORDER BY created_at DESC`
  ).all<{
    id: string;
    numero_erp: string | null;
    codigo_pai: string | null;
    cliente_nome: string;
    data_pedido: string | null;
    data_entrega: string | null;
    reposicao: number;
    created_at: string;
  }>();
  const { results: itens } = await c.env.DB.prepare(
    "SELECT pedido_id, produto, ref, cor_grade, tamanho, qtd, parte, kit FROM pedido_itens"
  ).all<ItemBase & { pedido_id: string }>();
  const porPedido = new Map<string, ItemBase[]>();
  for (const it of itens) {
    const a = porPedido.get(it.pedido_id) || [];
    a.push(it);
    porPedido.set(it.pedido_id, a);
  }
  const valoresTassel = await tabelaTassel(c.env);
  const servicos = await servicosCostura(c.env);
  const lista = [];
  for (const p of peds) {
    const its = porPedido.get(p.id) || [];
    const rom = romaneioCostura(its, !!Number(p.reposicao), cat);
    if (rom.totalPecas <= 0) continue;
    const tassel = romaneioTassel(its, cat, valoresTassel);
    lista.push({
      pedido_id: p.id,
      numero: p.codigo_pai || p.numero_erp || p.id.slice(0, 8),
      cliente_nome: p.cliente_nome,
      data_pedido: p.data_pedido,
      data_entrega: p.data_entrega,
      reposicao: !!Number(p.reposicao),
      ...rom,
      valorEstimado: montarServicos(servicos, rom).totalValor,
      temTassel: tassel.linhas.length > 0,
      tasselTasseis: tassel.totalTasseis,
      tasselValor: tassel.totalValor,
    });
  }
  return c.json(lista);
});

// ── ROMANEIO POR ENVIO (produção parcial v2, etapa 4) ─────────────────────────────────────────────────────────────
// Calcula o romaneio de UM envio (linhas + quantidades que vão para UMA costureira) com as MESMAS regras e valores de hoje
// (romaneioCostura + montarServicos). Não grava nada. A quantidade de cada linha vem do envio, não do pedido inteiro.
export async function calcularRomaneioLote(env: Env, pedido_id: string, linhas: { chave: string; qtd: number }[]) {
  const ped = await env.DB.prepare("SELECT * FROM pedidos WHERE id = ?").bind(pedido_id).first<Record<string, string>>();
  if (!ped) return null;
  const { results: itens } = await env.DB.prepare("SELECT produto, ref, cor_grade, tamanho, qtd, parte, kit, origem FROM pedido_itens WHERE pedido_id = ?").bind(pedido_id).all<ItemBase & { origem?: string | null }>();
  const cat = await catalogoDe(env);
  const falta = new Map(linhas.map((l) => [l.chave, Number(l.qtd) || 0]));
  const itensRom: ItemBase[] = [];
  for (const it of itens) {
    const ch = comOrigem(chaveDoItem(it, cat), ehExplosao(ped) ? origemDoItem(it, ped) : "");
    const r = falta.get(ch) || 0;
    if (r <= 0) continue;
    const q = Math.min(r, Number(it.qtd) || 0);
    if (q <= 0) continue;
    itensRom.push({ ...it, qtd: q });
    falta.set(ch, r - q);
  }
  const rom = romaneioCostura(itensRom, !!Number(ped.reposicao), cat);
  const { linhas: servicos, totalValor } = montarServicos(await servicosCostura(env), rom);
  const numero = ped.codigo_pai || ped.numero_erp || pedido_id.slice(0, 8);
  return { ped, numero, rom, servicos, totalValor, semItem: [...falta.entries()].filter(([, v]) => v > 0).map(([k]) => k) };
}

// Gera o PDF do romaneio do envio e guarda no R2 (mesmo caminho que o resto do sistema lê: pedidos/<id>/romaneio-costura.pdf).
export async function gravarPdfRomaneioLote(env: Env, romId: string, o: { ped: Record<string, string>; numero: string; prestador: string; rom: RomaneioCostura; servicos: ServicoLinha[]; totalValor: number; volumes?: string; dataSaidaISO: string; dataRetornoISO?: string; geradoPor?: string | null }) {
  const info: PedidoInfo = { cliente: o.ped.cliente_nome, representante: o.ped.vendedor || "—", numero: o.numero, emissao: br(o.ped.data_pedido), entrega: br(o.ped.data_entrega) };
  const bytes = await gerarRomaneioCostura(info, o.prestador, o.rom, o.servicos, o.totalValor, {
    volumes: o.volumes || "", dataSaida: br(o.dataSaidaISO), dataRetorno: o.dataRetornoISO ? br(o.dataRetornoISO) : "", geradoPor: o.geradoPor || undefined, qrToken: `BTROM|costura|${romId}`,
  });
  await env.BUCKET.put(`pedidos/${romId}/romaneio-costura.pdf`, bytes, { httpMetadata: { contentType: "application/pdf" } });
}

// Carrega tudo de um pedido para o romaneio (cabeçalho + peças somadas).
async function dadosPedido(env: Env, id: string) {
  const ped = await env.DB.prepare("SELECT * FROM pedidos WHERE id = ?").bind(id).first<Record<string, string>>();
  if (!ped) return null;
  const { results: itens } = await env.DB.prepare(
    "SELECT produto, ref, cor_grade, tamanho, qtd, parte, kit FROM pedido_itens WHERE pedido_id = ?"
  )
    .bind(id)
    .all<ItemBase>();
  const cat = await catalogoDe(env);
  // ROMANEIO PARCIAL: parte do pedido está em outro setor (ou aguardando corte) → o romaneio leva só o que está no CORTE.
  // Tira do pedido, quantidade a quantidade, o que está fora; nada fora → romaneio inteiro.
  const loc = await linhasForaDoSetor(env, id, "corte");
  const falta = new Map(loc?.fora || []);
  const itensRom: ItemBase[] = [];
  for (const it of itens) {
    const ch = falta.size ? chaveDoItem(it, cat) : "";
    const tirar = Math.min(falta.get(ch) || 0, Number(it.qtd) || 0);
    if (tirar > 0) falta.set(ch, (falta.get(ch) || 0) - tirar);
    if ((Number(it.qtd) || 0) - tirar > 0) itensRom.push(tirar ? { ...it, qtd: Number(it.qtd) - tirar } : it);
  }
  const parcial = !!loc && loc.fora.size > 0;
  const coresParciais = parcial ? [...new Set(loc!.dentro.map((l) => nomeDoRotulo(l.chave)))] : [];
  const rom = romaneioCostura(itensRom, !!Number(ped.reposicao), cat);
  return { ped, rom, itens: itensRom, cat, parcial, temLinhaNoCorte: !!loc, coresParciais };
}

// Mapeamento por tipo (costura | tassel) para reuso nos endpoints de emitidos.
const tipoOk = (t: string) => (t === "tassel" ? "tassel" : "costura");
const tabelaDe = (t: string) => (t === "tassel" ? "romaneios_tassel" : "romaneios_costura");
const pessoaCol = (t: string) => (t === "tassel" ? "prestador" : "costureira");
const qtdCol = (t: string) => (t === "tassel" ? "total_tasseis" : "total_pecas");
const pdfNome = (t: string) => (t === "tassel" ? "romaneio-tassel" : "romaneio-costura");

interface EmitidoRow {
  pedido_id: string;
  numero: string;
  pessoa: string | null;
  total_pecas: number;
  total_valor: number;
  data_saida: string | null;
  data_retorno: string | null;
  data_retorno_real: string | null;
  retornou: number;
}
// Resumo de pagamento por prestador (costureira/tasselista) num mês.
async function resumoPagamento(env: Env, mes: string, tipo: string, costureira: string) {
  const pcol = pessoaCol(tipo);
  const { results } = await env.DB.prepare(
    `SELECT pedido_id, numero, ${pcol} AS pessoa, ${qtdCol(tipo)} AS total_pecas, total_valor,
            data_saida, data_retorno, data_retorno_real, retornou
       FROM ${tabelaDe(tipo)} WHERE excluido = 0 ORDER BY ${pcol}, data_saida`
  ).all<EmitidoRow>();
  let filtrados = mes ? results.filter((r) => (r.data_saida || "").slice(0, 7) === mes) : results;
  if (costureira) filtrados = filtrados.filter((r) => (r.pessoa || "") === costureira);
  const porPessoa = new Map<string, { costureira: string; romaneios: EmitidoRow[]; totalPecas: number; totalValor: number; pendentes: number; pendentePecas: number; pendenteValor: number }>();
  for (const r of filtrados) {
    const nome = r.pessoa || (tipo === "tassel" ? "— sem prestador —" : "— sem costureira —");
    const g = porPessoa.get(nome) || { costureira: nome, romaneios: [], totalPecas: 0, totalValor: 0, pendentes: 0, pendentePecas: 0, pendenteValor: 0 };
    g.romaneios.push(r);
    // Só os RETORNADOS (liberados) entram no total a pagar; pendentes ficam à parte.
    if (r.retornou) {
      g.totalPecas += r.total_pecas || 0;
      g.totalValor += r.total_valor || 0;
    } else {
      g.pendentes += 1;
      g.pendentePecas += r.total_pecas || 0;
      g.pendenteValor += r.total_valor || 0;
    }
    porPessoa.set(nome, g);
  }
  // Descontos (lançamentos) do período/tipo — abatem do líquido a pagar.
  const { results: descs } = await env.DB.prepare(
    "SELECT id, pessoa, descricao, valor, data FROM descontos WHERE excluido = 0 AND tipo = ?"
  )
    .bind(tipo)
    .all<{ id: string; pessoa: string; descricao: string | null; valor: number; data: string | null }>();
  let descFil = mes ? descs.filter((d) => (d.data || "").slice(0, 7) === mes) : descs;
  if (costureira) descFil = descFil.filter((d) => (d.pessoa || "") === costureira);
  // garante grupo para quem tem desconto mas nenhum romaneio no período
  for (const d of descFil) {
    if (!porPessoa.has(d.pessoa))
      porPessoa.set(d.pessoa, { costureira: d.pessoa, romaneios: [], totalPecas: 0, totalValor: 0, pendentes: 0, pendentePecas: 0, pendenteValor: 0 });
  }

  const grupos = [...porPessoa.values()]
    .map((g) => {
      const ds = descFil.filter((d) => d.pessoa === g.costureira);
      const descontosValor = ds.reduce((s, d) => s + (d.valor || 0), 0);
      return { ...g, descontos: ds, descontosValor, liquido: g.totalValor - descontosValor };
    })
    .sort((a, b) => a.costureira.localeCompare(b.costureira, "pt"));
  // SERVIÇO (retornou ou não) e PAGAMENTO são coisas diferentes. Sem marcação de pago: "pendente" só para romaneio
  // emitido depois que o controle começou; os anteriores ficam "sem informação" (não se presume nada).
  const pagos = (await env.DB.prepare("SELECT id, romaneio_id, valor, pago_por, pago_em FROM romaneio_pagamento WHERE tipo=? AND desfeito_em IS NULL").bind(tipo)
    .all<{ id: string; romaneio_id: string; valor: number; pago_por: string | null; pago_em: string }>().catch(() => ({ results: [] }))).results || [];
  const pagoDe = new Map(pagos.map((p) => [p.romaneio_id, p]));
  const desde = (await env.DB.prepare("SELECT valor FROM config WHERE chave='pagamento_controle_desde'").first<{ valor: string | null }>().catch(() => null))?.valor || "9999-99-99";
  const ajustados = new Set(((await env.DB.prepare("SELECT a.romaneio_id FROM analise_pagamento a JOIN descontos d ON d.id=a.desconto_id WHERE a.estado='desconto' AND d.excluido=0").all<{ romaneio_id: string }>().catch(() => ({ results: [] }))).results || []).map((x) => x.romaneio_id));
  const comSituacao = grupos.map((g) => {
    const romaneios = g.romaneios.map((r) => {
      const p = pagoDe.get(r.pedido_id);
      return { ...r, pagamento: p ? "pago" : (r.data_saida || "") >= desde ? "pendente" : "sem_informacao", pago_por: p?.pago_por || null, pago_em: p?.pago_em || null, pagamento_id: p?.id || null, ajustado: ajustados.has(r.pedido_id) };
    });
    const pagoValor = Math.round(romaneios.reduce((s, r) => s + (r.pagamento === "pago" ? Number(pagoDe.get(r.pedido_id)?.valor || 0) : 0), 0) * 100) / 100;
    return { ...g, romaneios, pagoValor, faltaPagar: Math.max(0, Math.round((g.liquido - pagoValor) * 100) / 100) };
  });
  const totalGeral = comSituacao.reduce((s, g) => s + g.faltaPagar, 0); // liberados − descontos − o que já foi marcado como pago
  return { mes, tipo, grupos: comSituacao, totalGeral };
}

// PAGAMENTO (JSON). Registrado ANTES de "/:id" para não cair na rota com parâmetro.
romaneios.get("/pagamento", async (c) => {
  const r = await resumoPagamento(c.env, c.req.query("mes") || "", tipoOk(c.req.query("tipo") || ""), c.req.query("costureira") || "");
  return c.json(r);
});

// ── PAGAMENTO: só REGISTRA o que o administrador informa que pagou (o sistema não movimenta dinheiro).
romaneios.post("/pagamentos/marcar", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u?.admin) return c.json({ error: "so_admin", msg: "Só o administrador registra pagamento." }, 403);
  const b = await c.req.json<{ tipo?: string; ids?: string[] }>().catch(() => ({}) as { tipo?: string; ids?: string[] });
  const tipo = tipoOk(b.tipo || "");
  const ids = [...new Set((b.ids || []).map(String).filter(Boolean))].slice(0, 80);
  if (!ids.length) return c.json({ error: "vazio", msg: "Escolha o romaneio." }, 400);
  const stmts = ids.map((id) => c.env.DB.prepare(
    `INSERT OR IGNORE INTO romaneio_pagamento (id, romaneio_id, tipo, valor, pago_por)
       SELECT ?, pedido_id, ?, total_valor, ? FROM ${tabelaDe(tipo)} WHERE pedido_id=? AND excluido=0 AND COALESCE(retornou,0)=1`
  ).bind(crypto.randomUUID(), tipo, u.nome, id));
  let marcados = 0;
  for (const st of stmts) marcados += Number((await st.run()).meta?.changes || 0); // índice único: nunca paga duas vezes
  return c.json({ ok: true, marcados, ignorados: ids.length - marcados }); // ignorados: já pagos, ou serviço ainda não voltou
});

romaneios.post("/pagamentos/desfazer", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u?.admin) return c.json({ error: "so_admin", msg: "Só o administrador desfaz um registro de pagamento." }, 403);
  const b = await c.req.json<{ id?: string; motivo?: string }>().catch(() => ({}) as { id?: string; motivo?: string });
  const motivo = String(b.motivo || "").trim();
  if (!motivo) return c.json({ error: "sem_motivo", msg: "Escreva o motivo." }, 400);
  // o registro não é apagado: fica no histórico como desfeito
  const r = await c.env.DB.prepare("UPDATE romaneio_pagamento SET desfeito_em=datetime('now'), desfeito_por=?, desfeito_motivo=? WHERE id=? AND desfeito_em IS NULL").bind(u.nome, motivo, String(b.id || "")).run();
  return c.json({ ok: true, desfeito: Number(r.meta?.changes || 0) > 0 });
});

const romaneioPago = async (env: Env, tipo: string, id: string) => !!(await env.DB.prepare("SELECT 1 AS x FROM romaneio_pagamento WHERE romaneio_id=? AND tipo=? AND desfeito_em IS NULL").bind(id, tipo).first().catch(() => null));
const MSG_PAGO = "Este romaneio está marcado como PAGO. Desfaça o registro de pagamento antes.";

// ── Descontos FIXOS (catálogo reutilizável) ──────────────────────────────────
romaneios.get("/descontos-fixos", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT nome, valor FROM descontos_fixos ORDER BY nome").all();
  return c.json(results);
});
romaneios.post("/descontos-fixos", async (c) => {
  const b = await c.req.json<{ nome?: string; valor?: number | string }>().catch(() => ({}) as { nome?: string; valor?: number | string });
  const nome = (b.nome || "").trim();
  if (!nome) return c.json({ error: "nome é obrigatório" }, 400);
  const valor = Math.max(0, Number(b.valor) || 0);
  await c.env.DB.prepare(
    "INSERT INTO descontos_fixos (nome, valor) VALUES (?, ?) ON CONFLICT(nome) DO UPDATE SET valor = excluded.valor"
  )
    .bind(nome, valor)
    .run();
  return c.json({ nome, valor }, 201);
});
romaneios.delete("/descontos-fixos/:nome", async (c) => {
  await c.env.DB.prepare("DELETE FROM descontos_fixos WHERE nome = ?").bind(decodeURIComponent(c.req.param("nome"))).run();
  return c.json({ ok: true });
});

// ── Descontos LANÇADOS (esporádicos / por costureira) ────────────────────────
romaneios.get("/descontos", async (c) => {
  const tipo = tipoOk(c.req.query("tipo") || "");
  const mes = c.req.query("mes") || "";
  const pessoa = c.req.query("pessoa") || "";
  const { results } = await c.env.DB.prepare(
    "SELECT id, pessoa, descricao, valor, data FROM descontos WHERE excluido = 0 AND tipo = ? ORDER BY data DESC"
  )
    .bind(tipo)
    .all<{ id: string; pessoa: string; descricao: string | null; valor: number; data: string | null }>();
  let lista = mes ? results.filter((d) => (d.data || "").slice(0, 7) === mes) : results;
  if (pessoa) lista = lista.filter((d) => (d.pessoa || "") === pessoa);
  return c.json(lista);
});
romaneios.post("/descontos", async (c) => {
  const b = await c.req
    .json<{ pessoa?: string; tipo?: string; descricao?: string; valor?: number | string; data?: string }>()
    .catch(() => ({}) as { pessoa?: string; tipo?: string; descricao?: string; valor?: number | string; data?: string });
  const pessoa = (b.pessoa || "").trim();
  if (!pessoa) return c.json({ error: "Escolha a costureira/prestador do desconto." }, 400);
  const valor = Math.max(0, Number(b.valor) || 0);
  if (valor <= 0) return c.json({ error: "Informe o valor do desconto." }, 400);
  const id = crypto.randomUUID();
  const data = (b.data || "").trim() || new Date().toISOString().slice(0, 10);
  await c.env.DB.prepare(
    "INSERT INTO descontos (id, pessoa, tipo, descricao, valor, data) VALUES (?, ?, ?, ?, ?, ?)"
  )
    .bind(id, pessoa, tipoOk(b.tipo || ""), (b.descricao || "").trim() || null, valor, data)
    .run();
  return c.json({ id, pessoa, valor, data }, 201);
});
romaneios.post("/descontos/:id/excluir", async (c) => {
  const b = await c.req.json<{ excluido?: boolean }>().catch(() => ({}) as { excluido?: boolean });
  await c.env.DB.prepare("UPDATE descontos SET excluido = ? WHERE id = ?").bind(b.excluido ? 1 : 0, c.req.param("id")).run();
  return c.json({ ok: true, excluido: !!b.excluido });
});

// LISTA de todos os romaneios emitidos (costura + tassel), com status pendente/retornou.
romaneios.get("/emitidos", async (c) => {
  const filtroTipo = c.req.query("tipo") || ""; // ""|costura|tassel
  const status = c.req.query("status") || ""; // ""|pendente|retornou
  const costureira = c.req.query("costureira") || "";
  const carregar = async (tipo: string) => {
    const { results } = await c.env.DB.prepare(
      `SELECT '${tipo}' AS tipo, pedido_id, numero, cliente, ${pessoaCol(tipo)} AS pessoa, volumes,
              ${qtdCol(tipo)} AS qtd, total_valor, data_saida, data_retorno, data_retorno_real, retornou,
              gerado_por, retorno_por, retorno_em, updated_at
         FROM ${tabelaDe(tipo)} WHERE excluido = 0`
    ).all();
    return results as Record<string, unknown>[];
  };
  let lista: Record<string, unknown>[] = [];
  if (filtroTipo !== "tassel") lista = lista.concat(await carregar("costura"));
  if (filtroTipo !== "costura") lista = lista.concat(await carregar("tassel"));
  if (status === "pendente") lista = lista.filter((r) => !r.retornou);
  if (status === "retornou") lista = lista.filter((r) => r.retornou);
  if (costureira) lista = lista.filter((r) => (r.pessoa || "") === costureira);
  lista.sort((a, b) => String(b.data_saida || "").localeCompare(String(a.data_saida || "")));
  return c.json(lista);
});

// Marca/desmarca o RETORNO da costura/prestador.
// Romaneio de um ENVIO por costureira (produção parcial): o retorno é registrado por peça na aba Costureiras, nunca por aqui.
const romaneioDeEnvio = async (env: Env, id: string) => !!(await env.DB.prepare("SELECT 1 AS x FROM costura_lote WHERE romaneio_id=?").bind(id).first().catch(() => null))
  || !!(await env.DB.prepare("SELECT 1 AS x FROM retrabalho_romaneio WHERE romaneio_id=?").bind(id).first().catch(() => null));
const MSG_ROMANEIO_DE_ENVIO = "Este romaneio é de um envio por costureira ou de retrabalho: registre o retorno dentro do pedido (Costureiras ou Retrabalho). Ele não pode ser baixado nem excluído por aqui.";

romaneios.post("/emitido/:tipo/:id/retorno", async (c) => {
  if (await romaneioPago(c.env, tipoOk(c.req.param("tipo")), c.req.param("id"))) return c.json({ error: "romaneio_pago", msg: MSG_PAGO }, 409);
  const tipo = tipoOk(c.req.param("tipo"));
  const id = c.req.param("id");
  const b = await c.req.json<{ retornou?: boolean; usuario?: string }>().catch(() => ({}) as { retornou?: boolean; usuario?: string });
  if (tipo === "costura" && (await romaneioDeEnvio(c.env, id))) return c.json({ error: "romaneio_de_envio", msg: MSG_ROMANEIO_DE_ENVIO }, 409);
  const v = b.retornou ? 1 : 0;
  const quem = (b.usuario || "").trim() || null;
  // Ao marcar retorno guarda QUEM e a DATA/HORA; ao desmarcar, limpa os dois.
  await c.env.DB.prepare(
    `UPDATE ${tabelaDe(tipo)}
        SET retornou = ?,
            data_retorno_real = CASE WHEN ? = 1 THEN date('now') ELSE NULL END,
            retorno_em        = CASE WHEN ? = 1 THEN datetime('now') ELSE NULL END,
            retorno_por       = CASE WHEN ? = 1 THEN ? ELSE NULL END,
            updated_at = datetime('now')
      WHERE pedido_id = ?`
  )
    .bind(v, v, v, v, quem, id)
    .run();
  // devolve um resumo para a tela confirmar QUAL romaneio recebeu baixa (usado no leitor de QR)
  const r = await c.env.DB.prepare(
    `SELECT numero, cliente, ${pessoaCol(tipo)} AS pessoa FROM ${tabelaDe(tipo)} WHERE pedido_id = ?`
  )
    .bind(id)
    .first<{ numero: string; cliente: string; pessoa: string }>();
  if (!r) return c.json({ error: "romaneio não encontrado" }, 404);
  return c.json({ ok: true, retornou: !!v, tipo, numero: r.numero, cliente: r.cliente, pessoa: r.pessoa });
});

// Soft-delete / restaurar (para o undo/redo).
romaneios.post("/emitido/:tipo/:id/excluir", async (c) => {
  if (await romaneioPago(c.env, tipoOk(c.req.param("tipo")), c.req.param("id"))) return c.json({ error: "romaneio_pago", msg: MSG_PAGO }, 409);
  const tipo = tipoOk(c.req.param("tipo"));
  const b = await c.req.json<{ excluido?: boolean }>().catch(() => ({}) as { excluido?: boolean });
  if (tipo === "costura" && (await romaneioDeEnvio(c.env, c.req.param("id")))) return c.json({ error: "romaneio_de_envio", msg: MSG_ROMANEIO_DE_ENVIO }, 409);
  await c.env.DB.prepare(`UPDATE ${tabelaDe(tipo)} SET excluido = ?, updated_at = datetime('now') WHERE pedido_id = ?`)
    .bind(b.excluido ? 1 : 0, c.req.param("id"))
    .run();
  return c.json({ ok: true, excluido: !!b.excluido });
});

// Regera o PDF a partir do snapshot salvo (cabeçalho + linhas).
async function regenerarPdf(env: Env, tipo: string, id: string) {
  const r = await env.DB.prepare(`SELECT * FROM ${tabelaDe(tipo)} WHERE pedido_id = ?`).bind(id).first<Record<string, string>>();
  if (!r) return;
  const info: PedidoInfo = { cliente: r.cliente || "—", representante: "—", numero: r.numero, emissao: br(r.data_saida), entrega: "" };
  const opts = { volumes: r.volumes || "", dataSaida: br(r.data_saida), dataRetorno: r.data_retorno ? br(r.data_retorno) : "", geradoPor: r.gerado_por || undefined, qrToken: `BTROM|${tipo}|${id}` };
  if (tipo === "tassel") {
    const linhas = JSON.parse(r.linhas || "[]");
    const bytes = await gerarRomaneioTassel(info, r.prestador || "", { linhas, totalTasseis: Number(r.total_tasseis) || 0, totalValor: Number(r.total_valor) || 0 }, opts);
    await env.BUCKET.put(`pedidos/${id}/romaneio-tassel.pdf`, bytes, { httpMetadata: { contentType: "application/pdf" } });
  } else {
    const servicos = JSON.parse(r.servicos || "[]");
    const totalPecas = Number(r.total_pecas) || 0;
    const rom = { peseirasMantas: 0, almofadasCapas: 0, outros: totalPecas, totalPecas };
    const bytes = await gerarRomaneioCostura(info, r.costureira || "", rom, servicos, Number(r.total_valor) || 0, opts);
    await env.BUCKET.put(`pedidos/${id}/romaneio-costura.pdf`, bytes, { httpMetadata: { contentType: "application/pdf" } });
  }
}

// EDITA um romaneio emitido (prestador, volumes, data de retorno) e regera o PDF.
romaneios.put("/emitido/:tipo/:id", async (c) => {
  const tipo = tipoOk(c.req.param("tipo"));
  const id = c.req.param("id");
  const b = await c.req
    .json<{ prestador?: string; volumes?: string; dataRetorno?: string }>()
    .catch(() => ({}) as { prestador?: string; volumes?: string; dataRetorno?: string });
  await c.env.DB.prepare(
    `UPDATE ${tabelaDe(tipo)} SET ${pessoaCol(tipo)} = ?, volumes = ?, data_retorno = ?, updated_at = datetime('now') WHERE pedido_id = ?`
  )
    .bind((b.prestador || "").trim() || null, (b.volumes || "").trim() || null, (b.dataRetorno || "").trim() || null, id)
    .run();
  if (tipo === "costura" && (b.prestador || "").trim()) await c.env.DB.prepare("UPDATE costura_lote SET costureira=? WHERE romaneio_id=?").bind((b.prestador || "").trim(), id).run().catch(() => {});
  if (tipo === "costura" && (b.prestador || "").trim()) await c.env.DB.prepare("UPDATE retrabalho_romaneio SET costureira=? WHERE romaneio_id=?").bind((b.prestador || "").trim(), id).run().catch(() => {});
  await regenerarPdf(c.env, tipo, id);
  return c.json({ ok: true, url: `/api/pedidos/${id}/pdf/${pdfNome(tipo)}` });
});

// RECIBO de pagamento (com QR Code Pix e valor preenchido) de uma costureira/prestador.
romaneios.get("/recibo/pdf", async (c) => {
  const mes = c.req.query("mes") || "";
  const tipo = tipoOk(c.req.query("tipo") || "");
  const costureira = (c.req.query("costureira") || "").trim();
  if (!costureira) return c.json({ error: "Escolha a costureira/prestador para o recibo." }, 400);
  const resumo = await resumoPagamento(c.env, mes, tipo, costureira);
  const grupo = resumo.grupos[0];
  const bruto = grupo ? grupo.totalValor : 0;
  const descontoValor = grupo ? grupo.descontosValor : 0;
  const valor = grupo ? grupo.faltaPagar : 0; // o que falta = paga via Pix (o que já foi marcado como pago não é cobrado de novo)
  const liberados = grupo ? grupo.romaneios.filter((r) => r.retornou).length : 0;
  const prest = await c.env.DB.prepare("SELECT pix, cidade FROM prestadores WHERE nome = ?")
    .bind(costureira)
    .first<{ pix: string | null; cidade: string | null }>();
  const chave = (prest?.pix || "").trim();
  const temPix = !!chave && valor > 0;
  const payload = temPix ? pixPayload({ chave, nome: costureira, cidade: prest?.cidade || "BRASIL", valor }) : "";
  const nomesMes = ["", "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
  const [ano, mm] = mes.split("-");
  const mesLabel = mm ? `${nomesMes[Number(mm)] || mm}/${ano}` : "todos os meses";
  const bytes = await gerarReciboPagamento({
    costureira,
    mesLabel,
    valor,
    bruto,
    descontoValor: descontoValor + (grupo?.pagoValor || 0),
    descontos: [...(grupo ? grupo.descontos.map((d) => ({ descricao: d.descricao || "Desconto", valor: d.valor || 0 })) : []), ...(grupo?.pagoValor ? [{ descricao: "Já pago", valor: grupo.pagoValor }] : [])],
    romaneios: liberados,
    pecas: grupo ? grupo.totalPecas : 0,
    unidade: tipo === "tassel" ? "tasseis" : "pç",
    servico: tipo,
    pixPayload: payload,
    chave,
    temPix,
  });
  return new Response(bytes, {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="recibo-${costureira}-${mes || "tudo"}.pdf"` },
  });
});

// PDF do relatório de pagamento (Gerar relatório / Baixar PDF).
romaneios.get("/pagamento/pdf", async (c) => {
  const mes = c.req.query("mes") || "";
  const tipo = tipoOk(c.req.query("tipo") || "");
  const costureira = c.req.query("costureira") || "";
  const resumo = await resumoPagamento(c.env, mes, tipo, costureira);
  const bytes = await gerarRelatorioPagamento(resumo, tipo);
  return new Response(bytes, {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="pagamento-${tipo}-${mes || "tudo"}.pdf"` },
  });
});

// ROMANEIO AVULSO: produtos que NÃO passam pela produção. O usuário informa
// cliente, prestador, datas e as linhas (serviços+qtd p/ costura, ou cor/tam/qtd
// p/ tassel). Os VALORES vêm do cadastro. Gera o PDF e salva p/ pagamento.
// Registrado ANTES de "/:id" para não ser capturado pela rota com parâmetro.
romaneios.post("/avulso", async (c) => {
  const b = await c.req
    .json<{
      tipo?: string;
      cliente?: string;
      numero?: string;
      prestador?: string;
      volumes?: string;
      dataRetorno?: string;
      usuario?: string;
      linhas?: { nome?: string; cor?: string; tamanho?: string; qtd?: number | string }[];
    }>()
    .catch(() => ({}) as Record<string, never>);
  const tipo = b.tipo === "tassel" ? "tassel" : "costura";
  const geradoPor = (b.usuario || "").trim() || null;
  const cliente = (b.cliente || "").trim() || "—";
  const numero = (b.numero || "").trim() || "AVULSO";
  const prestador = (b.prestador || "").trim();
  const volumes = (b.volumes || "").trim();
  const dataRetornoISO = (b.dataRetorno || "").trim();
  const dataSaidaISO = new Date().toISOString().slice(0, 10);
  const entrada = (b.linhas || []).filter((l) => Number(l.qtd) > 0);
  if (!entrada.length) return c.json({ error: "Adicione pelo menos uma linha com quantidade." }, 400);

  const id = `avulso-${crypto.randomUUID()}`;
  const info: PedidoInfo = { cliente, representante: "—", numero, emissao: br(dataSaidaISO), entrega: "" };
  const opts = { volumes, dataSaida: br(dataSaidaISO), dataRetorno: dataRetornoISO ? br(dataRetornoISO) : "", geradoPor: geradoPor || undefined, qrToken: `BTROM|${tipo}|${id}` };

  if (tipo === "tassel") {
    const valores = await tabelaTassel(c.env);
    const linhas = entrada.map((l) => {
      const cor = (l.cor || "").trim();
      const tam = (l.tamanho || "G").trim().toUpperCase() === "P" ? "P" : "G";
      const qtd = Math.max(0, Math.trunc(Number(l.qtd) || 0));
      const valorUnit = valorDoTassel(valores, cor, tam);
      return { cor, tamanho: tam as "G" | "P", tasseis: qtd, valorUnit, total: qtd * valorUnit };
    });
    const totalTasseis = linhas.reduce((s, l) => s + l.tasseis, 0);
    const totalValor = linhas.reduce((s, l) => s + l.total, 0);
    const tassel = { linhas, totalTasseis, totalValor };
    const bytes = await gerarRomaneioTassel(info, prestador, tassel, opts);
    await c.env.BUCKET.put(`pedidos/${id}/romaneio-tassel.pdf`, bytes, { httpMetadata: { contentType: "application/pdf" } });
    await c.env.DB.prepare(
      `INSERT INTO romaneios_tassel (pedido_id, numero, cliente, prestador, volumes, total_tasseis, total_valor, data_saida, data_retorno, linhas, gerado_por)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(id, numero, cliente, prestador || null, volumes || null, totalTasseis, totalValor, dataSaidaISO, dataRetornoISO || null, JSON.stringify(linhas), geradoPor)
      .run();
    return c.json({ ok: true, url: `/api/pedidos/${id}/pdf/romaneio-tassel`, totalValor });
  }

  // costura
  const mapValor = new Map<string, { valor: number; agrupamento: string }>();
  for (const s of await servicosCostura(c.env)) mapValor.set(s.nome, { valor: Number(s.valor) || 0, agrupamento: s.agrupamento });
  const servicos: ServicoLinha[] = entrada.map((l) => {
    const nome = (l.nome || "").trim();
    const qtd = Math.max(0, Math.trunc(Number(l.qtd) || 0));
    const cad = mapValor.get(nome);
    const valorUnit = cad?.valor || 0;
    return { nome, agrupamento: cad?.agrupamento || "todas", qtd, valorUnit, total: qtd * valorUnit };
  });
  const totalValor = servicos.reduce((s, l) => s + l.total, 0);
  const totalPecas = servicos.reduce((s, l) => s + l.qtd, 0);
  const rom = { peseirasMantas: 0, almofadasCapas: 0, outros: totalPecas, totalPecas };
  const bytes = await gerarRomaneioCostura(info, prestador, rom, servicos, totalValor, opts);
  await c.env.BUCKET.put(`pedidos/${id}/romaneio-costura.pdf`, bytes, { httpMetadata: { contentType: "application/pdf" } });
  await c.env.DB.prepare(
    `INSERT INTO romaneios_costura (pedido_id, numero, cliente, costureira, volumes, total_pecas, total_valor, data_saida, data_retorno, servicos, gerado_por)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(id, numero, cliente, prestador || null, volumes || null, totalPecas, totalValor, dataSaidaISO, dataRetornoISO || null, JSON.stringify(servicos), geradoPor)
    .run();
  return c.json({ ok: true, url: `/api/pedidos/${id}/pdf/romaneio-costura`, totalValor });
});

// ── ENVIO DO CORTE PARA A COSTURA (correção C1014) ─────────────────────────────────────────────────────────────
// O romaneio e a saída das peças do Corte são UMA operação só, valendo para todas as partes do pedido.

// Romaneio antigo (de antes desta correção) que já cobre peças que continuam no Corte — caso do C1014, em que o
// romaneio saiu com as duas partes e só uma foi enviada. Essas peças não podem entrar em outro romaneio (pagaria 2x).
async function romaneioPendente(env: Env, pedido_id: string, s: SituacaoCorte) {
  const r = await env.DB.prepare("SELECT pedido_id AS id, numero, costureira, total_pecas FROM romaneios_costura WHERE pedido_id=? AND excluido=0")
    .bind(pedido_id).first<{ id: string; numero: string; costureira: string | null; total_pecas: number }>();
  if (!r) return null;
  const q = await env.DB.prepare(
    `SELECT COALESCE(SUM(CASE WHEN romaneio_id=?1 THEN qtd END),0) AS dele, COALESCE(SUM(CASE WHEN romaneio_id<>?1 THEN qtd END),0) AS outros,
            COALESCE(SUM(CASE WHEN romaneio_id=?1 THEN legado END),0) AS legado FROM romaneio_linhas WHERE pedido_id=?1`
  ).bind(pedido_id).first<{ dele: number; outros: number; legado: number }>();
  // Romaneio antigo vale pelo total dele; os novos, pelas linhas que levaram.
  const antigo = !Number(q?.dele) || Number(q?.legado) > 0;
  const alvo = antigo ? Number(r.total_pecas) || 0 : Number(q?.dele) || 0;
  const saiuDele = Math.max(0, s.fora - (Number(q?.outros) || 0));
  const falta = Math.min(Math.max(0, alvo - saiuDele), s.disponivel);
  return falta > 0 ? { ...r, pecas: falta } : null;
}

// Itens do pedido limitados às quantidades escolhidas (é sobre eles que se contam peças e valores).
function itensDoEnvio(todos: ItemBase[], itens: { chave: string; qtd: number }[], cat: ReturnType<typeof criarCatalogo>): ItemBase[] {
  const falta = new Map<string, number>();
  for (const i of itens) falta.set(i.chave, (falta.get(i.chave) || 0) + i.qtd);
  const out: ItemBase[] = [];
  for (const it of todos) {
    const ch = chaveDoItem(it, cat);
    const q = Math.min(falta.get(ch) || 0, Number(it.qtd) || 0);
    if (q <= 0) continue;
    out.push({ ...it, qtd: q });
    falta.set(ch, (falta.get(ch) || 0) - q);
  }
  return out;
}
// Família de serviço de uma linha (mesma regra de contagem do romaneio).
function grupoDaLinha(todos: ItemBase[], chave: string, reposicao: boolean, cat: ReturnType<typeof criarCatalogo>): "peseira_manta" | "almofada_capa" | "outros" {
  const r = romaneioCostura(itensDoEnvio(todos, [{ chave, qtd: 1 }], cat), reposicao, cat);
  return r.peseirasMantas > 0 ? "peseira_manta" : r.almofadasCapas > 0 ? "almofada_capa" : "outros";
}

async function enviarDoCorte(c: Context<{ Bindings: Env }>) {
  const id = c.req.param("id")!;
  const g = await exigirFuncao(c, "producao.enviar"); if ("erro" in g) return g.erro;
  const body = await c.req
    .json<{ prestador?: string; volumes?: string; dataRetorno?: string; registrar?: boolean; usuario?: string; itens?: Item[]; servicos?: { nome?: string; qtd?: number | string }[] }>()
    .catch(() => ({}) as { prestador?: string; volumes?: string; dataRetorno?: string; registrar?: boolean; usuario?: string; itens?: Item[]; servicos?: { nome?: string; qtd?: number | string }[] });
  const registrar = body.registrar !== false;
  const prestador = (body.prestador || "").trim();
  if (registrar && !prestador) return c.json({ error: "sem_costureira", msg: "Escolha a costureira que vai receber as peças." }, 400);
  if (!(await ehDeProducao(c.env, id))) return c.json({ error: "nao_producao", msg: "Este não é um pedido de produção." }, 409);
  const ped = await c.env.DB.prepare("SELECT * FROM pedidos WHERE id = ?").bind(id).first<Record<string, string>>();
  if (!ped) return c.json({ error: "pedido não encontrado" }, 404);

  // Número do envio ANTES de ler o saldo: se outro envio gravar no meio, a chave primária derruba este inteiro.
  const lote = (Number((await c.env.DB.prepare("SELECT COALESCE(MAX(lote),0) AS n FROM romaneio_linhas WHERE pedido_id=?").bind(id).first<{ n: number }>())?.n) || 0) + 1;
  const s = await situacaoNoCorte(c.env, id);
  const itens = escolher(s, Array.isArray(body.itens) ? body.itens : undefined);
  const escolhidas = itens.reduce((t, i) => t + i.qtd, 0);
  const tudo = escolhidas === s.total;
  const pendente = await romaneioPendente(c.env, id, s);
  const por = { porId: g.u.id, porNome: (body.usuario || "").trim() || g.u.nome };

  if (pendente) {
    if (escolhidas > pendente.pecas)
      return c.json({ error: "passa_do_romaneio", msg: `Só ${pendente.pecas} peças deste pedido constam no romaneio ${pendente.numero} já emitido. Envie primeiro essas peças.` }, 409);
    if (pendente.costureira && prestador && pendente.costureira !== prestador)
      return c.json({ error: "outra_costureira", msg: `Essas peças já estão no romaneio ${pendente.numero}, da costureira ${pendente.costureira}. Envie para ela ou exclua o romaneio antigo antes.` }, 409);
    if (!registrar) return c.json({ ok: true, url: `/api/pedidos/${pendente.id}/pdf/romaneio-costura`, totalPecas: escolhidas });
    await c.env.DB.batch([
      ...comandosDeEnvio(c.env, id, s, itens, { romaneioId: pendente.id, lote, costureira: prestador, legado: true, ...por }),
      c.env.DB.prepare("UPDATE romaneios_costura SET costureira=COALESCE(costureira, ?), updated_at=datetime('now') WHERE pedido_id=?").bind(prestador, pendente.id),
    ]);
    await regenerarPdf(c.env, "costura", pendente.id).catch(() => {});
    return c.json({ ok: true, url: `/api/pedidos/${pendente.id}/pdf/romaneio-costura`, totalPecas: escolhidas, semNovoRomaneio: true });
  }

  // Peças e valores calculados SÓ sobre o que foi escolhido.
  const { results: todos } = await c.env.DB.prepare("SELECT produto, ref, cor_grade, tamanho, qtd, parte, kit FROM pedido_itens WHERE pedido_id = ?").bind(id).all<ItemBase>();
  const cat = await catalogoDe(c.env);
  const itensRom = itensDoEnvio(todos, itens, cat);
  let rom = romaneioCostura(itensRom, !!Number(ped.reposicao), cat);
  let linhas: ServicoLinha[];
  let totalValor: number;
  if (Array.isArray(body.servicos) && body.servicos.length) {
    if (!tudo) return c.json({ error: "romaneio_parcial_sem_edicao", msg: "Romaneio parcial não pode ser editado à mão — ele reflete exatamente o que está sendo enviado." }, 409);
    linhas = await linhasCosturaDe(c.env, body.servicos);
    totalValor = linhas.reduce((t, l) => t + l.total, 0);
    const totalPecas = linhas.reduce((t, l) => t + l.qtd, 0);
    rom = { peseirasMantas: 0, almofadasCapas: 0, outros: totalPecas, totalPecas };
  } else ({ linhas, totalValor } = montarServicos(await servicosCostura(c.env), rom));
  if (rom.totalPecas <= 0) return c.json({ error: "Pedido sem peças de produção para o romaneio." }, 400);

  // 1º romaneio do pedido usa o próprio id; os seguintes, "<id>~2", "<id>~3"… (nunca sobrescreve o anterior).
  const { results: ja } = await c.env.DB.prepare("SELECT pedido_id FROM romaneios_costura WHERE pedido_id = ? OR pedido_id LIKE ?").bind(id, id + "~%").all<{ pedido_id: string }>();
  const usados = new Set((ja || []).map((x) => x.pedido_id));
  let n = 1;
  while (usados.has(n === 1 ? id : `${id}~${n}`)) n++;
  const romId = n === 1 ? id : `${id}~${n}`;
  const base = ped.codigo_pai || ped.numero_erp || id.slice(0, 8);
  const numero = n === 1 ? base : `${base}/${n}`;

  const volumes = (body.volumes || "").trim();
  const dataRetornoISO = (body.dataRetorno || "").trim();
  const dataSaidaISO = new Date().toISOString().slice(0, 10);
  const info: PedidoInfo = { cliente: ped.cliente_nome, representante: ped.vendedor || "—", numero, emissao: br(ped.data_pedido), entrega: br(ped.data_entrega) };
  const bytes = await gerarRomaneioCostura(info, prestador, rom, linhas, totalValor, {
    volumes, dataSaida: br(dataSaidaISO), dataRetorno: dataRetornoISO ? br(dataRetornoISO) : "", geradoPor: por.porNome || undefined, qrToken: `BTROM|costura|${romId}`,
  });
  const guardarPdf = (chave: string) => c.env.BUCKET.put(chave, bytes, { httpMetadata: { contentType: "application/pdf" } });

  if (!registrar) { // só ver/imprimir: não grava nada nem movimenta
    await guardarPdf(`pedidos/${id}/romaneio-previa.pdf`);
    return c.json({ ok: true, url: `/api/pedidos/${id}/pdf/romaneio-previa`, totalValor, servicos: linhas, ...rom });
  }

  await c.env.DB.batch([
    ...comandosDeEnvio(c.env, id, s, itens, { romaneioId: romId, lote, costureira: prestador, ...por }),
    c.env.DB.prepare(
      `INSERT INTO romaneios_costura (pedido_id, numero, cliente, costureira, volumes, total_pecas, total_valor, data_saida, data_retorno, servicos, gerado_por, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
    ).bind(romId, numero, ped.cliente_nome, prestador, volumes || null, rom.totalPecas, totalValor, dataSaidaISO, dataRetornoISO || null, JSON.stringify(linhas), por.porNome),
  ]);
  // O envio já está gravado; se o PDF falhar agora ele é refeito a partir do registro.
  await guardarPdf(`pedidos/${romId}/romaneio-costura.pdf`).catch(() => regenerarPdf(c.env, "costura", romId));
  return c.json({ ok: true, url: `/api/pedidos/${romId}/pdf/romaneio-costura`, totalValor, servicos: linhas, ...rom });
}

// DADOS do romaneio (para a tela grande): cabeçalho + serviços (costura, valores
// pré-fixados) + romaneio de tassel (se houver tasseis a fazer).
romaneios.get("/:id", async (c) => {
  const d = await dadosPedido(c.env, c.req.param("id"));
  if (!d) return c.json({ error: "pedido não encontrado" }, 404);
  const { ped, itens, cat } = d;
  let { rom } = d;
  const reposicao = !!Number(ped.reposicao);
  const s = await situacaoNoCorte(c.env, ped.id);
  const pendente = s.disponivel > 0 ? await romaneioPendente(c.env, ped.id, s) : null;
  const { results: todos } = await c.env.DB.prepare("SELECT produto, ref, cor_grade, tamanho, qtd, parte, kit FROM pedido_itens WHERE pedido_id = ?").bind(ped.id).all<ItemBase>();
  // Há peças no Corte: o romaneio de costura mostra exatamente elas (de todas as partes).
  if (s.disponivel > 0) rom = romaneioCostura(itensDoEnvio(todos, s.linhas.map((l) => ({ chave: l.chave, qtd: l.disponivel })), cat), reposicao, cat);
  const { linhas, totalValor } = montarServicos(await servicosCostura(c.env), rom);
  const tassel = romaneioTassel(itens, cat, await tabelaTassel(c.env));
  return c.json({
    pedido_id: ped.id,
    numero: ped.codigo_pai || ped.numero_erp || ped.id.slice(0, 8),
    cliente_nome: ped.cliente_nome,
    data_pedido: ped.data_pedido,
    data_entrega: ped.data_entrega,
    reposicao: !!Number(ped.reposicao),
    ...rom,
    servicos: linhas,
    totalValor,
    parcial: s.disponivel > 0 ? s.disponivel < s.total : d.parcial,
    coresParciais: d.coresParciais,
    corte: { total: s.total, disponivel: s.disponivel, linhas: s.linhas.map((l) => ({ ...l, grupo: grupoDaLinha(todos, l.chave, reposicao, cat) })), noRomaneio: pendente },
    tassel: tassel.linhas.length ? tassel : null,
  });
});

// GERA o romaneio de costura (2 vias) E tira as peças do Corte (registrar=false → só prévia, nada é gravado).
romaneios.post("/:id", async (c) => {
  // Pedido no livro de saldos: o romaneio nasce do ENVIO por costureira (aba Costureiras). O romaneio do pedido inteiro pagaria as peças duas vezes.
  if (await c.env.DB.prepare("SELECT 1 AS x FROM saldo_producao WHERE pedido_id=? LIMIT 1").bind(c.req.param("id")).first().catch(() => null))
    return c.json({ error: "use_romaneio_por_costureira", msg: "Este pedido envia à costura por costureira: abra o pedido no Corte, na aba Costureiras. O romaneio é criado junto com o envio." }, 409);
  return enviarDoCorte(c).catch((e) => {
    if (e instanceof ErroEnvio) return c.json({ error: e.codigo, msg: e.message }, e.status as 409);
    if (/UNIQUE|PRIMARY KEY|constraint/i.test(String((e as Error)?.message))) return c.json({ error: "ja_enviado", msg: "Essas peças acabaram de ser enviadas. Atualize a tela." }, 409);
    throw e;
  });
});

// GERA o PDF do romaneio de TASSEL (3 vias) já preenchido, salva o registro
// (base do prestador de tassel p/ pagamento) e devolve a URL.
romaneios.post("/:id/tassel", async (c) => {
  const id = c.req.param("id");
  const d = await dadosPedido(c.env, id);
  if (!d) return c.json({ error: "pedido não encontrado" }, 404);
  const { ped, itens, cat } = d;
  if (!(await ehDeProducao(c.env, id)))
    return c.json({ error: "Este não é um pedido de produção (excluído ou pedido original do catálogo/reposição)." }, 409);
  const body = await c.req
    .json<{ prestador?: string; volumes?: string; dataRetorno?: string; registrar?: boolean; usuario?: string; linhas?: { cor?: string; tamanho?: string; qtd?: number | string }[] }>()
    .catch(() => ({}) as { prestador?: string; volumes?: string; dataRetorno?: string; registrar?: boolean; usuario?: string; linhas?: { cor?: string; tamanho?: string; qtd?: number | string }[] });
  const geradoPor = (body.usuario || "").trim() || null;
  // Edição: se vier `linhas`, usa o ajuste do usuário; senão, calcula do pedido.
  let tassel: { linhas: { cor: string; tamanho: "G" | "P"; tasseis: number; valorUnit: number; total: number }[]; totalTasseis: number; totalValor: number };
  if (Array.isArray(body.linhas) && body.linhas.length) {
    const linhas = await linhasTasselDe(c.env, body.linhas);
    tassel = { linhas, totalTasseis: linhas.reduce((s, l) => s + l.tasseis, 0), totalValor: linhas.reduce((s, l) => s + l.total, 0) };
  } else {
    tassel = romaneioTassel(itens, cat, await tabelaTassel(c.env));
  }
  if (tassel.linhas.length === 0)
    return c.json({ error: "Nenhum tassel a confeccionar. Configure o tassel por peça nos Modelos e a tabela de Tasseis." }, 400);
  const prestador = (body.prestador || "").trim();
  const volumes = (body.volumes || "").trim();
  const dataRetornoISO = (body.dataRetorno || "").trim();
  const dataSaidaISO = new Date().toISOString().slice(0, 10);

  const numero = ped.codigo_pai || ped.numero_erp || id.slice(0, 8);
  const info: PedidoInfo = {
    cliente: ped.cliente_nome,
    representante: ped.vendedor || "—",
    numero,
    emissao: br(ped.data_pedido),
    entrega: br(ped.data_entrega),
  };
  const bytes = await gerarRomaneioTassel(info, prestador, tassel, {
    volumes,
    dataSaida: br(dataSaidaISO),
    dataRetorno: dataRetornoISO ? br(dataRetornoISO) : "",
    geradoPor: geradoPor || undefined,
    qrToken: `BTROM|tassel|${id}`,
  });
  await c.env.BUCKET.put(`pedidos/${id}/romaneio-tassel.pdf`, bytes, {
    httpMetadata: { contentType: "application/pdf" },
  });
  if (body.registrar !== false) {
    await c.env.DB.prepare(
      `INSERT INTO romaneios_tassel
         (pedido_id, numero, cliente, prestador, volumes, total_tasseis, total_valor, data_saida, data_retorno, linhas, gerado_por, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(pedido_id) DO UPDATE SET
         numero = excluded.numero, cliente = excluded.cliente, prestador = excluded.prestador, volumes = excluded.volumes,
         total_tasseis = excluded.total_tasseis, total_valor = excluded.total_valor,
         data_saida = excluded.data_saida, data_retorno = excluded.data_retorno,
         linhas = excluded.linhas, gerado_por = excluded.gerado_por, excluido = 0, updated_at = datetime('now')`
    )
      .bind(id, numero, ped.cliente_nome, prestador || null, volumes || null, tassel.totalTasseis, tassel.totalValor, dataSaidaISO, dataRetornoISO || null, JSON.stringify(tassel.linhas), geradoPor)
      .run();
  }
  return c.json({ ok: true, url: `/api/pedidos/${id}/pdf/romaneio-tassel`, ...tassel });
});
