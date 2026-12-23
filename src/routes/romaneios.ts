import { calcularServicos, msgPendencias, cadastroServicos, type ItemServico, type PedidoServico } from "../servicos-costura";
import { Hono, type Context } from "hono";
import { jaExecutada, movimentarUmaVez } from "../mov-seguro";
import type { Env } from "../index";
import { registrarAbertura } from "../pedido-historico";
import { romaneioCostura, romaneioTassel, criarCatalogo, tabelaDeTasseis, valorDoTassel, type ItemBase, type RomaneioCostura } from "../classificar";
import { carregarComposicoes } from "../composicao";
import { gerarRomaneioCostura, gerarRomaneioTassel, gerarRelatorioPagamento, gerarReciboPagamento, type PedidoInfo, type ServicoLinha } from "../pdf";
import { pixPayload } from "../pix";
import { linhasForaDoSetor, origensDosLotes } from "./producao";
import { situacaoNoCorte, escolher, comandosDeEnvio, ErroEnvio, type Item, type SituacaoCorte } from "../corte-envio";
import { exigirFuncao, exigirAlgumaFuncao, exigirAlgumaPagina } from "../permissoes";
import { ErroRomaneio, retornarRomaneio, desfazerRetorno } from "../romaneio-retorno";
import { chaveDoItem, nomeDoRotulo } from "../parcial-linha";
import { comIdentCliente, refDoPedido } from "../cliente-razao";
import { pagamentoCostura, romaneioPago, MSG_PAGO } from "../pagamento-costura";

export const romaneios = new Hono<{ Bindings: Env }>();

export async function catalogoDe(env: Env) {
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
export async function servicosCostura(env: Env): Promise<CosturaServico[]> {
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

// A lista vinda da tela precisa conter os serviços dos produtos SEM mudança; o que sobrar é serviço ADICIONAL (qualquer
// serviço do cadastro, com quantidade inteira; sai como linha própria no romaneio). Qualquer outra coisa → null.
function servicosAdicionais(cadastro: CosturaServico[], base: ServicoLinha[], entrada: { nome?: string; qtd?: number | string }[]): ServicoLinha[] | null {
  const falta = new Map(base.map((l) => [l.nome, l.qtd]));
  const extras: ServicoLinha[] = [];
  for (const e of entrada) {
    const nome = String(e.nome || "").trim(), qtd = Number(e.qtd);
    if (!nome || !Number.isInteger(qtd) || qtd <= 0) return null;
    if (falta.get(nome) === qtd) { falta.delete(nome); continue; } // é a própria linha do produto
    const s = cadastro.find((x) => x.nome === nome);
    if (!s) return null;
    const valorUnit = Math.max(0, Number(s.valor) || 0);
    extras.push({ nome: base.some((l) => l.nome === nome) ? `${nome} (adicional)` : nome, agrupamento: s.agrupamento, qtd, valorUnit, total: qtd * valorUnit });
  }
  return falta.size ? null : extras;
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
      valorEstimado: (await calcularServicos(c.env, p as unknown as PedidoServico, its, !!Number(p.reposicao), cat)).totalValor,
      temTassel: tassel.linhas.length > 0,
      tasselTasseis: tassel.totalTasseis,
      tasselValor: tassel.totalValor,
    });
  }
  return c.json(lista);
});

// Carrega tudo de um pedido para o romaneio (cabeçalho + peças somadas).
async function dadosPedido(env: Env, id: string) {
  const ped = await env.DB.prepare("SELECT * FROM pedidos WHERE id = ?").bind(id).first<Record<string, string>>();
  if (!ped) return null;
  const { results: itens } = await env.DB.prepare(
    "SELECT produto, ref, cor_grade, tamanho, qtd, parte, kit, origem, origem_cliente FROM pedido_itens WHERE pedido_id = ?"
  )
    .bind(id)
    .all<ItemServico>();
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
async function resumoPagamento(env: Env, mes: string, tipo: string, costureira: string, ids: string[] = []) {
  const pcol = pessoaCol(tipo);
  const { results } = await env.DB.prepare(
    `SELECT pedido_id, numero, ${pcol} AS pessoa, ${qtdCol(tipo)} AS total_pecas, total_valor,
            data_saida, data_retorno, data_retorno_real, retornou
       FROM ${tabelaDe(tipo)} WHERE excluido = 0${tipo === "costura" ? " AND pagamento_id IS NULL" : ""} ORDER BY ${pcol}, data_saida`
  ).all<EmitidoRow>();
  let filtrados = mes ? results.filter((r) => (r.data_saida || "").slice(0, 7) === mes) : results;
  if (costureira) filtrados = filtrados.filter((r) => (r.pessoa || "") === costureira);
  if (ids.length) filtrados = filtrados.filter((r) => ids.includes(r.pedido_id));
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
    "SELECT id, pessoa, descricao, valor, data FROM descontos WHERE excluido = 0 AND pagamento_id IS NULL AND tipo = ?"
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
  const totalGeral = grupos.reduce((s, g) => s + g.liquido, 0); // líquido (liberados − descontos)
  return { mes, tipo, grupos, totalGeral };
}

// Pagamento das costureiras (a pagar, pagar, estornar, comprovante).
romaneios.route("/pagamentos", pagamentoCostura);

// PAGAMENTO (JSON). Registrado ANTES de "/:id" para não cair na rota com parâmetro.
// Valores pagos, descontos e chave Pix: só para quem tem a tela de Romaneios.
for (const caminho of ["/pagamento", "/pagamento/pdf", "/recibo/pdf", "/descontos", "/descontos-fixos"]) {
  romaneios.get(caminho, async (c, next) => {
    const g = await exigirAlgumaPagina(c, ["romaneios"]); if ("erro" in g) return g.erro;
    await next();
  });
}

romaneios.get("/pagamento", async (c) => {
  const r = await resumoPagamento(c.env, c.req.query("mes") || "", tipoOk(c.req.query("tipo") || ""), c.req.query("costureira") || "");
  return c.json(r);
});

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
  const feita = await jaExecutada(c); if (feita) return feita;
  const id = crypto.randomUUID();
  const data = (b.data || "").trim() || new Date().toISOString().slice(0, 10);
  return movimentarUmaVez(c, b, [c.env.DB.prepare(
    "INSERT INTO descontos (id, pessoa, tipo, descricao, valor, data) VALUES (?, ?, ?, ?, ?, ?)"
  ).bind(id, pessoa, tipoOk(b.tipo || ""), (b.descricao || "").trim() || null, valor, data)], { id, pessoa, valor, data });
});
romaneios.post("/descontos/:id/excluir", async (c) => {
  const b = await c.req.json<{ excluido?: boolean }>().catch(() => ({}) as { excluido?: boolean });
  if (await c.env.DB.prepare("SELECT 1 AS x FROM descontos WHERE id = ? AND pagamento_id IS NOT NULL").bind(c.req.param("id")).first())
    return c.json({ error: "desconto_pago", msg: "Este desconto já entrou num pagamento. Estorne o pagamento antes." }, 409);
  await c.env.DB.prepare("UPDATE descontos SET excluido = ? WHERE id = ?").bind(b.excluido ? 1 : 0, c.req.param("id")).run();
  return c.json({ ok: true, excluido: !!b.excluido });
});

// LISTA de todos os romaneios emitidos (costura + tassel), com status pendente/retornou.
// Razão social / fantasia / código / CNPJ de cada romaneio: pelo pedido de origem (id, código ou CNPJ, se o nome for o mesmo)
// ou pelo nome EXATO do cadastro. Nunca por semelhança. Só acrescenta campos à resposta.
async function identificarClientes(env: Env, lista: Record<string, unknown>[]) {
  type P = { id: string; cliente_nome: string | null; cliente_id: string | null; cliente_codigo: string | null; cliente_cnpj: string | null };
  const base = "CASE WHEN instr(pedido_id,'~')>0 THEN substr(pedido_id,1,instr(pedido_id,'~')-1) ELSE pedido_id END";
  const { results } = await env.DB.prepare(
    `SELECT id, cliente_nome, cliente_id, cliente_codigo, cliente_cnpj FROM pedidos WHERE id IN (SELECT ${base} FROM romaneios_costura UNION SELECT ${base} FROM romaneios_tassel)`
  ).all<P>().catch(() => ({ results: [] as P[] }));
  const porId = new Map(results.map((p) => [p.id, p]));
  for (const r of lista) {
    const nome = String(r.cliente || "").trim();
    if (!nome) continue;
    const p = porId.get(String(r.pedido_id).split("~")[0]);
    const ref = await refDoPedido(env, p && String(p.cliente_nome || "").trim() === nome ? p : { cliente_nome: nome }).catch(() => null);
    if (ref) { r.cliente_fantasia = ref.fantasia || null; r.cliente_razao = ref.razao || null; r.cliente_cod = ref.cod || null; r.cliente_doc = ref.doc || null; }
  }
}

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
  await identificarClientes(c.env, lista);
  return c.json(lista);
});

// Marca/desmarca o RETORNO da costura/prestador.
romaneios.post("/emitido/:tipo/:id/retorno", async (c) => {
  const tipo = tipoOk(c.req.param("tipo"));
  const id = c.req.param("id");
  const b = await c.req.json<{ retornou?: boolean; usuario?: string }>().catch(() => ({}) as { retornou?: boolean; usuario?: string });
  const v = b.retornou ? 1 : 0;
  const quem = (b.usuario || "").trim() || null;
  // COSTURA: o retorno é do romaneio — só os lotes dele vão para a Revisão (src/romaneio-retorno.ts).
  if (tipo === "costura") {
    const g = await exigirAlgumaFuncao(c, ["producao.enviar", "producao.finalizar", "producao.voltar"]); if ("erro" in g) return g.erro;
    try {
      if (b.retornou) await retornarRomaneio(c.env, id, { id: g.u.id, nome: quem || g.u.nome });
      else await desfazerRetorno(c.env, id, { id: g.u.id, nome: quem || g.u.nome });
    } catch (e) {
      if (e instanceof ErroRomaneio) return c.json({ error: e.codigo, msg: e.message }, e.status as 409);
      throw e;
    }
    const f = await c.env.DB.prepare("SELECT numero, cliente, costureira AS pessoa FROM romaneios_costura WHERE pedido_id = ?").bind(id).first<{ numero: string; cliente: string; pessoa: string }>();
    return c.json({ ok: true, retornou: !!v, tipo, numero: f?.numero, cliente: f?.cliente, pessoa: f?.pessoa });
  }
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

const MSG_RETORNADO = "Este romaneio já voltou. Desfaça o retorno antes de editar ou excluir.";
async function jaRetornou(env: Env, tipo: string, id: string) {
  const tabela = tipo === "tassel" ? "romaneios_tassel" : "romaneios_costura";
  return !!(await env.DB.prepare(`SELECT 1 AS x FROM ${tabela} WHERE pedido_id=? AND retornou=1`).bind(id).first());
}

// Soft-delete / restaurar (para o undo/redo).
romaneios.post("/emitido/:tipo/:id/excluir", async (c) => {
  const tipo = tipoOk(c.req.param("tipo"));
  const b = await c.req.json<{ excluido?: boolean }>().catch(() => ({}) as { excluido?: boolean });
  const romId = c.req.param("id");
  if (tipo === "costura" && await romaneioPago(c.env, romId)) return c.json({ error: "romaneio_pago", msg: MSG_PAGO }, 409);
  if (b.excluido && await jaRetornou(c.env, tipo, romId)) return c.json({ error: "romaneio_retornado", msg: MSG_RETORNADO }, 409);
  if (!b.excluido && tipo === "costura" && !romId.startsWith("avulso-")) {
    const pedido = romId.split("~")[0];
    const este = await c.env.DB.prepare("SELECT total_pecas AS n FROM romaneios_costura WHERE pedido_id=? AND excluido=1").bind(romId).first<{ n: number }>();
    const outros = await c.env.DB.prepare("SELECT COALESCE(SUM(total_pecas),0) AS n FROM romaneios_costura WHERE (pedido_id=? OR pedido_id LIKE ?) AND pedido_id<>? AND COALESCE(excluido,0)=0")
      .bind(pedido, pedido + "~%", romId).first<{ n: number }>();
    if (este && Number(outros?.n) > 0 && Number(outros?.n) + Number(este.n) > (await situacaoNoCorte(c.env, pedido)).total)
      return c.json({ error: "pecas_em_outro_romaneio", msg: "Essas peças já estão em outro romaneio. Restaurar este pagaria a mesma peça duas vezes." }, 409);
  }
  await c.env.DB.prepare(`UPDATE ${tabelaDe(tipo)} SET excluido = ?, updated_at = datetime('now') WHERE pedido_id = ?`)
    .bind(b.excluido ? 1 : 0, c.req.param("id"))
    .run();
  return c.json({ ok: true, excluido: !!b.excluido });
});

// Regera o PDF a partir do snapshot salvo (cabeçalho + linhas).
async function regenerarPdf(env: Env, tipo: string, id: string, revisao = "") {
  const r = await env.DB.prepare(`SELECT * FROM ${tabelaDe(tipo)} WHERE pedido_id = ?`).bind(id).first<Record<string, string>>();
  if (!r) return;
  const ped = await env.DB.prepare("SELECT vendedor, data_pedido, data_entrega FROM pedidos WHERE id=?").bind(id.split("~")[0]).first<{ vendedor: string | null; data_pedido: string | null; data_entrega: string | null }>();
  const info: PedidoInfo = { cliente: r.cliente || "—", representante: ped?.vendedor || "—", numero: r.numero, emissao: ped?.data_pedido ? br(ped.data_pedido) : br(r.data_saida), entrega: ped?.data_entrega ? br(ped.data_entrega) : "" };
  // reimpressão operacional: acrescenta a razão social pelo pedido de origem (o romaneio já emitido não muda no histórico)
  { const pOrig = await env.DB.prepare("SELECT cliente_nome, cliente_id, cliente_codigo, cliente_cnpj FROM pedidos WHERE id = ?").bind(String(id).split("~")[0]).first<{ cliente_nome: string; cliente_id: string | null; cliente_codigo: string | null; cliente_cnpj: string | null }>().catch(() => null); if (pOrig && String(pOrig.cliente_nome || "").trim() === String(r.cliente || "").trim()) await comIdentCliente(env, info, pOrig); }
  const opts = { volumes: r.volumes || "", dataSaida: br(r.data_saida), dataRetorno: r.data_retorno ? br(r.data_retorno) : "", geradoPor: r.gerado_por || undefined, qrToken: `BTROM|${tipo}|${id}`, revisao };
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

// "Editar serviços e valores": não muda número, QR, costureira, datas nem a quantidade de peças enviadas.
const arred = (v: number) => Math.round(v * 100) / 100;
async function situacaoDaCorrecao(env: Env, id: string) {
  const r = await env.DB.prepare("SELECT pedido_id, numero, cliente, costureira, total_pecas, total_valor, servicos, pagamento_id, excluido FROM romaneios_costura WHERE pedido_id=?")
    .bind(id).first<{ pedido_id: string; numero: string; cliente: string | null; costureira: string | null; total_pecas: number; total_valor: number; servicos: string; pagamento_id: string | null; excluido: number }>();
  if (!r) return null;
  const { results } = await env.DB.prepare("SELECT antes_valor, depois_valor, depois_servicos, motivo, usuario, financeiro, criado_em FROM romaneio_correcao WHERE romaneio_id=? ORDER BY criado_em, rowid")
    .bind(id).all<{ antes_valor: number; depois_valor: number; depois_servicos: string; motivo: string; usuario: string | null; financeiro: string | null; criado_em: string }>();
  const ultima = results?.[results.length - 1];
  // pago: o registro pago não muda; o que vale hoje é a última correção financeira
  const servicos = JSON.parse((r.pagamento_id && ultima ? ultima.depois_servicos : r.servicos) || "[]") as ServicoLinha[];
  const valor = r.pagamento_id && ultima ? ultima.depois_valor : Number(r.total_valor) || 0;
  return { r, servicos, valor, historico: results || [] };
}

/** Produtos, tamanhos e quantidades que SAÍRAM neste romaneio (lidos dos lotes gravados; só leitura). */
async function itensEnviados(env: Env, id: string) {
  const { results: lin } = await env.DB.prepare("SELECT parte, chave, qtd FROM romaneio_linhas WHERE romaneio_id=? AND qtd>0").bind(id).all<{ parte: string; chave: string; qtd: number }>();
  if (!lin?.length) return { itens: [] as ItemServico[], ped: null as Record<string, string> | null, cat: null as ReturnType<typeof criarCatalogo> | null };
  const base = id.split("~")[0];
  const ped = await env.DB.prepare("SELECT * FROM pedidos WHERE id=?").bind(base).first<Record<string, string>>();
  const { results: todos } = await env.DB.prepare("SELECT produto, ref, cor_grade, tamanho, qtd, parte, kit, origem, origem_cliente FROM pedido_itens WHERE pedido_id=?").bind(base).all<ItemServico>();
  const cat = await catalogoDe(env);
  return { itens: itensDoEnvio(todos || [], lin, cat), ped, cat };
}

romaneios.get("/emitido/costura/:id/servicos", async (c) => {
  const g = await exigirAlgumaPagina(c, ["romaneios"]); if ("erro" in g) return g.erro;
  const s = await situacaoDaCorrecao(c.env, c.req.param("id"));
  if (!s) return c.json({ error: "nao_encontrado", msg: "Romaneio não encontrado." }, 404);
  const env = await itensEnviados(c.env, c.req.param("id"));
  const prod = new Map<string, { ref: string; produto: string; tamanho: string; qtd: number }>();
  for (const i of env.itens) { const k = [i.ref, i.produto, i.tamanho].join("|"); const p = prod.get(k) || { ref: String(i.ref || ""), produto: String(i.produto || ""), tamanho: String(i.tamanho || ""), qtd: 0 }; p.qtd += Number(i.qtd) || 0; prod.set(k, p); }
  return c.json({
    produtos: [...prod.values()],
    numero: s.r.numero, cliente: s.r.cliente, costureira: s.r.costureira, total_pecas: s.r.total_pecas, servicos: s.servicos, total_valor: s.valor,
    pago: !!s.r.pagamento_id, podeFinanceiro: !!g.u.admin, historico: s.historico.map(({ depois_servicos: _, ...h }) => h),
  });
});

// PDF de uma versão anterior (0 = original emitido).
romaneios.get("/emitido/costura/:id/pdf/:rev", async (c) => {
  const g = await exigirAlgumaPagina(c, ["romaneios"]); if ("erro" in g) return g.erro;
  const o = await c.env.BUCKET.get(`pedidos/${c.req.param("id")}/romaneio-costura-rev${Number(c.req.param("rev")) || 0}.pdf`);
  if (!o) return c.json({ error: "nao_encontrado", msg: "Essa versão não está guardada." }, 404);
  registrarAbertura(c.env, c.req.param("id"), "pdf", "PDF aberto: Romaneio de costura (revisão " + (Number(c.req.param("rev")) || 0) + ")", g.u.nome || null).catch(() => {});
  return new Response(await o.arrayBuffer(), { headers: { "Content-Type": "application/pdf", "Content-Disposition": "inline" } });
});

// Prévia: o que o romaneio cobraria HOJE pelos serviços cadastrados nos produtos, com as quantidades que saíram. Não grava nada.
romaneios.get("/emitido/costura/:id/recalcular", async (c) => {
  const g = await exigirAlgumaPagina(c, ["romaneios"]); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const s = await situacaoDaCorrecao(c.env, id);
  if (!s) return c.json({ error: "nao_encontrado", msg: "Romaneio não encontrado." }, 404);
  const e = await itensEnviados(c.env, id);
  if (!e.itens.length || !e.ped || !e.cat) return c.json({ error: "sem_itens", msg: "Este romaneio é antigo ou avulso e não guarda os produtos enviados. Edite os serviços à mão." }, 409);
  const calc = await calcularServicos(c.env, e.ped as unknown as PedidoServico, e.itens, !!Number(e.ped.reposicao), e.cat);
  return c.json({ servicos: calc.linhas, totalValor: calc.totalValor, pendencias: calc.pendencias, original: s.valor, diferenca: arred(calc.totalValor - s.valor) });
});

romaneios.post("/emitido/costura/:id/servicos", async (c) => {
  const g = await exigirAlgumaPagina(c, ["romaneios"]); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const b = await c.req.json<{ linhas?: { nome?: string; qtd?: number | string; valorUnit?: number | string }[]; motivo?: string; total_anterior?: number }>().catch(() => ({}) as Record<string, never>);
  const feita = await jaExecutada(c); if (feita) return feita;
  const motivo = String(b.motivo || "").trim();
  if (motivo.length < 3) return c.json({ error: "sem_motivo", msg: "Escreva o motivo da correção." }, 400);
  const s = await situacaoDaCorrecao(c.env, id);
  if (!s || Number(s.r.excluido)) return c.json({ error: "nao_encontrado", msg: "Romaneio não encontrado ou excluído." }, 404);
  const pecas = Number(s.r.total_pecas) || 0;
  const cadastro = await cadastroServicos(c.env);
  const linhas: ServicoLinha[] = [];
  for (const l of b.linhas || []) {
    const nome = String(l.nome || "").trim(), qtd = Number(l.qtd), valorUnit = Number(l.valorUnit);
    if (!nome || !Number.isInteger(qtd) || qtd <= 0 || !Number.isFinite(valorUnit) || valorUnit < 0)
      return c.json({ error: "linha_invalida", msg: "Cada serviço precisa de nome, quantidade inteira e valor." }, 400);
    if (pecas > 0 && qtd > pecas) return c.json({ error: "acima_das_pecas", msg: `Este romaneio tem ${pecas} peças: nenhum serviço pode passar disso.` }, 400);
    linhas.push({ nome, agrupamento: s.servicos.find((x) => x.nome === nome)?.agrupamento || cadastro.find((x) => x.nome === nome)?.agrupamento || "todas", qtd, valorUnit: arred(valorUnit), total: arred(qtd * valorUnit) });
  }
  if (!linhas.length) return c.json({ error: "sem_linhas", msg: "O romaneio precisa de pelo menos um serviço." }, 400);
  const total = arred(linhas.reduce((t, l) => t + l.total, 0));
  if (b.total_anterior != null && arred(Number(b.total_anterior)) !== arred(s.valor))
    return c.json({ error: "mudou", msg: "Este romaneio mudou enquanto você editava. Feche e abra de novo." }, 409);

  const corrId = crypto.randomUUID();
  const log = (financeiro: string | null, ajuste: string | null) => c.env.DB.prepare(
    "INSERT INTO romaneio_correcao (id, romaneio_id, numero, antes_servicos, antes_valor, depois_servicos, depois_valor, motivo, usuario, financeiro, ajuste_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)"
  ).bind(corrId, id, s.r.numero, JSON.stringify(s.servicos), s.valor, JSON.stringify(linhas), total, motivo, g.u.nome, financeiro, ajuste);

  if (!s.r.pagamento_id) {
    // trava: só grava se continua sem pagamento e com o valor que a pessoa viu
    const resp = await movimentarUmaVez(c, [id, b], [
      c.env.DB.prepare("INSERT INTO chaves_operacao (chave) SELECT CASE WHEN EXISTS (SELECT 1 FROM romaneios_costura WHERE pedido_id=? AND pagamento_id IS NULL AND total_valor=?) THEN ? END")
        .bind(id, s.r.total_valor, "rom-corr:" + corrId),
      log(null, null),
      c.env.DB.prepare("UPDATE romaneios_costura SET servicos=?, total_valor=?, updated_at=datetime('now') WHERE pedido_id=?").bind(JSON.stringify(linhas), total, id),
    ], { ok: true, totalValor: total, url: `/api/pedidos/${id}/pdf/romaneio-costura` }, async () => {
      // guarda a versão anterior do PDF e gera a revisada, com o número da revisão
      const rev = Number((await c.env.DB.prepare("SELECT COUNT(*) AS n FROM romaneio_correcao WHERE romaneio_id=?").bind(id).first<{ n: number }>())?.n) || 1;
      const antigo = await c.env.BUCKET.get(`pedidos/${id}/romaneio-costura.pdf`);
      if (antigo) await c.env.BUCKET.put(`pedidos/${id}/romaneio-costura-rev${rev - 1}.pdf`, await antigo.arrayBuffer(), { httpMetadata: { contentType: "application/pdf" } });
      await regenerarPdf(c.env, "costura", id, `REVISÃO ${rev} · corrigido em ${br(new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10))}`);
    });
    return resp;
  }

  // já pago: o romaneio pago fica como está; só o administrador lança a diferença, uma única vez
  if (!g.u.admin) return c.json({ error: "ja_pago", msg: "Este romaneio já foi pago. A correção financeira precisa do administrador." }, 403);
  const dif = arred(total - s.valor);
  if (!dif) return c.json({ error: "sem_diferenca", msg: "O valor não mudou: não há correção financeira a lançar." }, 400);
  const ajuste = (dif < 0 ? "desc-corr-" : "avulso-ajuste-") + corrId;
  const lancamento = dif < 0
    ? c.env.DB.prepare("INSERT INTO descontos (id, pessoa, tipo, descricao, valor, data) VALUES (?,?,'costura',?,?,date('now','-3 hours'))")
        .bind(ajuste, s.r.costureira, `Correção do romaneio ${s.r.numero} (pago a maior): ${motivo}`, -dif)
    : c.env.DB.prepare(
        `INSERT INTO romaneios_costura (pedido_id, numero, cliente, costureira, total_pecas, total_valor, data_saida, retornou, data_retorno_real, servicos, gerado_por, updated_at)
         VALUES (?,?,?,?,0,?,date('now','-3 hours'),1,date('now','-3 hours'),?,?,datetime('now'))`
      ).bind(ajuste, s.r.numero + " (ajuste)", s.r.cliente, s.r.costureira, dif, JSON.stringify([{ nome: "Diferença do romaneio " + s.r.numero, agrupamento: "todas", qtd: 1, valorUnit: dif, total: dif }]), g.u.nome);
  return movimentarUmaVez(c, [id, b], [
    c.env.DB.prepare("INSERT INTO chaves_operacao (chave) VALUES (?)").bind(`rom-ajuste:${id}:${s.historico.length}`),
    log(dif < 0 ? "desconto" : "complemento", ajuste),
    lancamento,
  ], { ok: true, totalValor: total, financeiro: dif });
});

// EDITA um romaneio emitido (prestador, volumes, data de retorno) e regera o PDF.
romaneios.put("/emitido/:tipo/:id", async (c) => {
  const tipo = tipoOk(c.req.param("tipo"));
  const id = c.req.param("id");
  const b = await c.req
    .json<{ prestador?: string; volumes?: string; dataRetorno?: string }>()
    .catch(() => ({}) as { prestador?: string; volumes?: string; dataRetorno?: string });
  if (tipo === "costura" && await romaneioPago(c.env, id)) return c.json({ error: "romaneio_pago", msg: MSG_PAGO }, 409);
  if (await jaRetornou(c.env, tipo, id)) return c.json({ error: "romaneio_retornado", msg: MSG_RETORNADO }, 409);
  await c.env.DB.prepare(
    `UPDATE ${tabelaDe(tipo)} SET ${pessoaCol(tipo)} = ?, volumes = ?, data_retorno = ?, updated_at = datetime('now') WHERE pedido_id = ?`
  )
    .bind((b.prestador || "").trim() || null, (b.volumes || "").trim() || null, (b.dataRetorno || "").trim() || null, id)
    .run();
  await regenerarPdf(c.env, tipo, id);
  return c.json({ ok: true, url: `/api/pedidos/${id}/pdf/${pdfNome(tipo)}` });
});

// RECIBO de pagamento (com QR Code Pix e valor preenchido) de uma costureira/prestador.
romaneios.get("/recibo/pdf", async (c) => {
  const mes = c.req.query("mes") || "";
  const tipo = tipoOk(c.req.query("tipo") || "");
  const costureira = (c.req.query("costureira") || "").trim();
  if (!costureira) return c.json({ error: "Escolha a costureira/prestador para o recibo." }, 400);
  const ids = (c.req.query("ids") || "").split(",").filter(Boolean);
  const resumo = await resumoPagamento(c.env, mes, tipo, costureira, ids);
  const grupo = resumo.grupos[0];
  // com romaneios escolhidos na tela, os descontos são só os marcados
  if (grupo && c.req.query("descontos") !== undefined) {
    const d = (c.req.query("descontos") || "").split(",");
    grupo.descontos = grupo.descontos.filter((x) => d.includes(x.id));
    grupo.descontosValor = grupo.descontos.reduce((s, x) => s + (x.valor || 0), 0);
    grupo.liquido = grupo.totalValor - grupo.descontosValor;
  }
  const bruto = grupo ? grupo.totalValor : 0;
  const descontoValor = grupo ? grupo.descontosValor : 0;
  const valor = grupo ? grupo.liquido : 0; // líquido = paga via Pix
  const liberados = grupo ? grupo.romaneios.filter((r) => r.retornou).length : 0;
  const prest = await c.env.DB.prepare("SELECT pix, cidade FROM prestadores WHERE nome = ?")
    .bind(costureira)
    .first<{ pix: string | null; cidade: string | null }>();
  const chave = (prest?.pix || "").trim();
  const temPix = !!chave && valor > 0;
  const payload = temPix ? pixPayload({ chave, nome: costureira, cidade: prest?.cidade || "BRASIL", valor }) : "";
  const nomesMes = ["", "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
  const [ano, mm] = mes.split("-");
  const mesLabel = mm ? `${nomesMes[Number(mm)] || mm}/${ano}` : ids.length ? "romaneios selecionados" : "todos os meses";
  const bytes = await gerarReciboPagamento({
    costureira,
    mesLabel,
    valor,
    bruto,
    descontoValor,
    descontos: grupo ? grupo.descontos.map((d) => ({ descricao: d.descricao || "Desconto", valor: d.valor || 0 })) : [],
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

  const feita = await jaExecutada(c); if (feita) return feita;
  const id = `avulso-${crypto.randomUUID()}`;
  const info: PedidoInfo = { cliente, representante: "—", numero, emissao: br(dataSaidaISO), entrega: "" };
  await comIdentCliente(c.env, info, { cliente_nome: cliente }); // cliente digitado: só liga se for o nome EXATO do cadastro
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
    return movimentarUmaVez(c, b, [c.env.DB.prepare(
      `INSERT INTO romaneios_tassel (pedido_id, numero, cliente, prestador, volumes, total_tasseis, total_valor, data_saida, data_retorno, linhas, gerado_por)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(id, numero, cliente, prestador || null, volumes || null, totalTasseis, totalValor, dataSaidaISO, dataRetornoISO || null, JSON.stringify(linhas), geradoPor)],
      { ok: true, url: `/api/pedidos/${id}/pdf/romaneio-tassel`, totalValor },
      async () => { await c.env.BUCKET.put(`pedidos/${id}/romaneio-tassel.pdf`, bytes, { httpMetadata: { contentType: "application/pdf" } }); });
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
  return movimentarUmaVez(c, b, [c.env.DB.prepare(
    `INSERT INTO romaneios_costura (pedido_id, numero, cliente, costureira, volumes, total_pecas, total_valor, data_saida, data_retorno, servicos, gerado_por)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, numero, cliente, prestador || null, volumes || null, totalPecas, totalValor, dataSaidaISO, dataRetornoISO || null, JSON.stringify(servicos), geradoPor)],
    { ok: true, url: `/api/pedidos/${id}/pdf/romaneio-costura`, totalValor },
    async () => { await c.env.BUCKET.put(`pedidos/${id}/romaneio-costura.pdf`, bytes, { httpMetadata: { contentType: "application/pdf" } }); });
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
function itensDoEnvio(todos: ItemServico[], itens: { parte?: string; chave: string; qtd: number }[], cat: ReturnType<typeof criarCatalogo>): ItemServico[] {
  const daOrigem = new Map(itens.map((i) => [i.chave, String(i.parte || "").split("#")[1] || ""]));
  todos = [...todos].sort((x, y) => Number(String(y.origem || "") === daOrigem.get(chaveDoItem(y, cat))) - Number(String(x.origem || "") === daOrigem.get(chaveDoItem(x, cat))));
  const falta = new Map<string, number>();
  for (const i of itens) falta.set(i.chave, (falta.get(i.chave) || 0) + i.qtd);
  const out: ItemServico[] = [];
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
  const pendente = await romaneioPendente(c.env, id, s);
  const origens = new Map<string, string>();
  for (const parte of new Set(itens.map((i) => i.parte)))
    for (const [chave, v] of await origensDosLotes(c.env, id, parte, ped as { numero_erp?: string | null; codigo_pai?: string | null })) origens.set(parte + "|" + chave, v);
  const por = { porId: g.u.id, porNome: (body.usuario || "").trim() || g.u.nome, origens };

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
  const { results: todos } = await c.env.DB.prepare("SELECT produto, ref, cor_grade, tamanho, qtd, parte, kit, origem, origem_cliente FROM pedido_itens WHERE pedido_id = ?").bind(id).all<ItemServico>();
  const cat = await catalogoDe(c.env);
  const itensRom = itensDoEnvio(todos, itens, cat);
  const rom = romaneioCostura(itensRom, !!Number(ped.reposicao), cat);
  const calculo = await calcularServicos(c.env, ped as unknown as PedidoServico, itensRom, !!Number(ped.reposicao), cat);
  let { linhas, totalValor } = calculo;
  // produto sem serviço definido: não gera, nem a prévia para imprimir (não há "enviar mesmo assim")
  if (calculo.pendencias.length)
    return c.json({ error: "servicos_pendentes", msg: msgPendencias(calculo.pendencias), pendencias: calculo.pendencias }, 409);
  // "Editar itens": pode INCLUIR serviços adicionais; os serviços dos produtos (quantidade vinda dos lotes) são travados.
  if (Array.isArray(body.servicos) && body.servicos.length) {
    const cadastro = (await cadastroServicos(c.env)).filter((x) => Number(x.ativo) !== 0 && (!x.cliente_id || calculo.clientes.includes(x.cliente_id)));
    const extras = servicosAdicionais(cadastro, linhas, body.servicos);
    if (!extras)
      return c.json({ error: "quantidade_travada", msg: "As quantidades dos produtos vêm dos lotes enviados e não podem ser alteradas. Dá para incluir serviços adicionais." }, 409);
    linhas = [...linhas, ...extras];
    if (linhas.some((l) => l.qtd > rom.totalPecas))
      return c.json({ error: "acima_das_pecas", msg: `Este envio tem ${rom.totalPecas} peças: nenhum serviço do romaneio pode passar disso.` }, 409);
    totalValor = linhas.reduce((t, l) => t + l.total, 0);
  }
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
  await comIdentCliente(c.env, info, ped as never);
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

// Serviços e valores dos lotes marcados, ANTES de confirmar o envio (não grava nada).
romaneios.post("/:id/calcular", async (c) => {
  const id = c.req.param("id");
  const b = await c.req.json<{ itens?: Item[] }>().catch(() => ({}) as { itens?: Item[] });
  const ped = await c.env.DB.prepare("SELECT * FROM pedidos WHERE id = ?").bind(id).first<Record<string, string>>();
  if (!ped) return c.json({ error: "pedido não encontrado" }, 404);
  const { results: todos } = await c.env.DB.prepare("SELECT produto, ref, cor_grade, tamanho, qtd, parte, kit, origem, origem_cliente FROM pedido_itens WHERE pedido_id = ?").bind(id).all<ItemServico>();
  const cat = await catalogoDe(c.env);
  const r = await calcularServicos(c.env, ped as unknown as PedidoServico, itensDoEnvio(todos, (b.itens || []).map((i) => ({ parte: i.parte, chave: i.chave, qtd: Number(i.qtd) || 0 })), cat), !!Number(ped.reposicao), cat);
  return c.json({ servicos: r.linhas, totalValor: r.totalValor, pendencias: r.pendencias });
});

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
  const { results: todos } = await c.env.DB.prepare("SELECT produto, ref, cor_grade, tamanho, qtd, parte, kit, origem, origem_cliente FROM pedido_itens WHERE pedido_id = ?").bind(ped.id).all<ItemServico>();
  // Há peças no Corte: o romaneio de costura mostra exatamente elas (de todas as partes).
  if (s.disponivel > 0) rom = romaneioCostura(itensDoEnvio(todos, s.linhas.map((l) => ({ chave: l.chave, qtd: l.disponivel })), cat), reposicao, cat);
  const doRomaneio = s.disponivel > 0 ? itensDoEnvio(todos, s.linhas.map((l) => ({ parte: l.parte, chave: l.chave, qtd: l.disponivel })), cat) : d.itens;
  const { linhas, totalValor, pendencias } = await calcularServicos(c.env, ped as unknown as PedidoServico, doRomaneio, reposicao, cat);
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
    pendencias,
    parcial: s.disponivel > 0 ? s.disponivel < s.total : d.parcial,
    coresParciais: d.coresParciais,
    corte: { total: s.total, disponivel: s.disponivel, linhas: s.linhas.map((l) => ({ ...l, grupo: grupoDaLinha(todos, l.chave, reposicao, cat) })), noRomaneio: pendente },
    tassel: tassel.linhas.length ? tassel : null,
  });
});

// GERA o romaneio de costura (2 vias) E tira as peças do Corte (registrar=false → só prévia, nada é gravado).
romaneios.post("/:id", (c) => enviarDoCorte(c).catch((e) => {
  if (e instanceof ErroEnvio) return c.json({ error: e.codigo, msg: e.message }, e.status as 409);
  if (/UNIQUE|PRIMARY KEY|constraint/i.test(String((e as Error)?.message))) return c.json({ error: "ja_enviado", msg: "Essas peças acabaram de ser enviadas. Atualize a tela." }, 409);
  throw e;
}));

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
  // Romaneios de tassel já emitidos deste pedido (ativos): o novo NUNCA sobrescreve nem repete o que já saiu.
  const { results: jaTassel } = await c.env.DB.prepare("SELECT pedido_id, linhas, excluido FROM romaneios_tassel WHERE pedido_id = ? OR pedido_id LIKE ?").bind(id, id + "~%").all<{ pedido_id: string; linhas: string | null; excluido: number }>();
  const ativos = (jaTassel || []).filter((r) => !Number(r.excluido));
  const geradoPor = (body.usuario || "").trim() || null;
  // Edição: se vier `linhas`, usa o ajuste do usuário; senão, calcula do pedido.
  let tassel: { linhas: { cor: string; tamanho: "G" | "P"; tasseis: number; valorUnit: number; total: number }[]; totalTasseis: number; totalValor: number };
  if (Array.isArray(body.linhas) && body.linhas.length) {
    const linhas = await linhasTasselDe(c.env, body.linhas);
    tassel = { linhas, totalTasseis: linhas.reduce((s, l) => s + l.tasseis, 0), totalValor: linhas.reduce((s, l) => s + l.total, 0) };
  } else {
    tassel = romaneioTassel(itens, cat, await tabelaTassel(c.env));
    if (ativos.length) { // só o que FALTA: tira o que já está em outro romaneio de tassel do pedido
      const feito = new Map<string, number>();
      for (const r of ativos) for (const l of JSON.parse(r.linhas || "[]") as { cor: string; tamanho: string; tasseis: number }[]) feito.set(l.cor + "|" + l.tamanho, (feito.get(l.cor + "|" + l.tamanho) || 0) + (Number(l.tasseis) || 0));
      const linhas = tassel.linhas.map((l) => ({ ...l, tasseis: l.tasseis - (feito.get(l.cor + "|" + l.tamanho) || 0) })).filter((l) => l.tasseis > 0).map((l) => ({ ...l, total: l.tasseis * l.valorUnit }));
      tassel = { linhas, totalTasseis: linhas.reduce((s, l) => s + l.tasseis, 0), totalValor: linhas.reduce((s, l) => s + l.total, 0) };
    }
  }
  if (tassel.linhas.length === 0 && ativos.length) return c.json({ error: "tudo_emitido", msg: "Todo o tassel deste pedido já está em romaneio. Para um novo, escolha as cores e quantidades." }, 409);
  if (tassel.linhas.length === 0)
    return c.json({ error: "Nenhum tassel a confeccionar. Configure o tassel por peça nos Modelos e a tabela de Tasseis." }, 400);
  const prestador = (body.prestador || "").trim();
  const volumes = (body.volumes || "").trim();
  const dataRetornoISO = (body.dataRetorno || "").trim();
  const dataSaidaISO = new Date().toISOString().slice(0, 10);

  // 1º romaneio do pedido usa o próprio id; os seguintes, "<id>~2", "<id>~3"… (um excluído não conta e é refeito no lugar).
  const usadosT = new Set(ativos.map((r) => r.pedido_id));
  let nT = 1;
  while (usadosT.has(nT === 1 ? id : id + "~" + nT)) nT++;
  const romId = nT === 1 ? id : id + "~" + nT;
  const baseNum = ped.codigo_pai || ped.numero_erp || id.slice(0, 8);
  const numero = nT === 1 ? baseNum : baseNum + "/" + nT;
  const info: PedidoInfo = {
    cliente: ped.cliente_nome,
    representante: ped.vendedor || "—",
    numero,
    emissao: br(ped.data_pedido),
    entrega: br(ped.data_entrega),
  };
  await comIdentCliente(c.env, info, ped as never);
  const bytes = await gerarRomaneioTassel(info, prestador, tassel, {
    volumes,
    dataSaida: br(dataSaidaISO),
    dataRetorno: dataRetornoISO ? br(dataRetornoISO) : "",
    geradoPor: geradoPor || undefined,
    qrToken: `BTROM|tassel|${romId}`,
  });
  await c.env.BUCKET.put(`pedidos/${romId}/romaneio-tassel.pdf`, bytes, {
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
      .bind(romId, numero, ped.cliente_nome, prestador || null, volumes || null, tassel.totalTasseis, tassel.totalValor, dataSaidaISO, dataRetornoISO || null, JSON.stringify(tassel.linhas), geradoPor)
      .run();
  }
  return c.json({ ok: true, url: `/api/pedidos/${romId}/pdf/romaneio-tassel`, ...tassel });
});
