// Comercial / CRM: cadastro de representantes e vendas por representante.
import { pedidoEhVenda, itemEhVenda } from "../venda-valida";
import { Hono } from "hono";
import type { Env } from "../index";
import { enviarWhatsapp } from "./atendimento";
import { exigirAlgumaFuncao } from "../permissoes";

const uid = () => crypto.randomUUID();

// Limpa o nome do vendedor que às vezes vem poluído do PDF do ERP
// ("PEDRO HENRIQUE 35992103017 EMITENTE Entrega:…") — mesma regra do quadro.
export function limparVendedor(v?: string | null): string {
  if (!v) return "";
  let s = v.split(/\s+\d{4,}/)[0];
  s = s.split(/\s*\b(EMITENTE|ENTREGA|TRANSPORTADOR|FONES?|OBS|ADICION|CNPJ|CPF|RG|INSCR)/i)[0];
  s = s.replace(/[-–·,;:]+\s*$/, "").trim();
  return s;
}

// ── Cadastro de representantes ────────────────────────────────────────────────
export const representantes = new Hono<{ Bindings: Env }>();

representantes.get("/", async (c) => {
  // Carteira: conta por CÓDIGO (clientes.rep_codigo = codigo_erp) quando o cliente já
  // veio ligado do Syntech; senão cai no casamento por nome (clientes sem código).
  const { results } = await c.env.DB.prepare(
    `SELECT r.id, r.nome, r.whatsapp, r.email, r.ativo, r.observacao, r.ufs, r.instagram, r.cidades, r.comissao, r.codigo_erp, COALESCE(r.meta_pecas,0) AS meta_pecas, COALESCE(r.ve_todos,0) AS ve_todos, COALESCE(r.ve_exclusivos,0) AS ve_exclusivos, COALESCE(r.interno,0) AS interno,
            COALESCE(r.loja_prazos,'') AS loja_prazos, COALESCE(r.interno,0) AS interno,
            (SELECT COUNT(*) FROM clientes c
              WHERE (COALESCE(r.codigo_erp,'') <> '' AND c.rep_codigo = r.codigo_erp)
                 OR (COALESCE(c.rep_codigo,'') = '' AND TRIM(LOWER(COALESCE(c.representante,''))) = TRIM(LOWER(r.nome)))) AS carteira
       FROM representantes r ORDER BY r.nome`
  ).all();
  return c.json(results);
});

representantes.post("/", async (c) => {
  const b = await c.req.json<{ id?: string; nome?: string; whatsapp?: string; email?: string; ativo?: boolean | number; observacao?: string; ufs?: string; instagram?: string; cidades?: string; comissao?: number | string; meta_pecas?: number | string; ve_todos?: boolean | number }>().catch(() => ({}) as Record<string, never>);
  const nome = (b.nome || "").trim();
  if (!nome) return c.json({ error: "nome é obrigatório" }, 400);
  const metaPecas = Math.max(0, Math.round(Number(b.meta_pecas) || 0)); // meta mensal em peças (0 = sem meta)
  const veTodos = b.ve_todos === true || b.ve_todos === 1 ? 1 : 0; // vendedor interno: enxerga todos os clientes
  // Normaliza a carteira de UFs: "mg, sp ; go" → "MG,SP,GO".
  const ufs = (b.ufs || "").split(/[,;\s]+/).map((u) => u.trim().toUpperCase()).filter((u) => /^[A-Z]{2}$/.test(u)).join(",") || null;
  const cidades = (b.cidades || "").split(/[;\n]+/).map((s) => s.trim()).filter(Boolean).join(", ") || null;
  const comissao = b.comissao != null && String(b.comissao).trim() !== "" ? Number(String(b.comissao).replace(",", ".")) : null;
  const existe = b.id ? await c.env.DB.prepare("SELECT id, COALESCE(ve_exclusivos,0) AS ve_exclusivos FROM representantes WHERE id = ?").bind(b.id).first<{ id: string; ve_exclusivos: number }>() : null;
  // vê exclusivos/private label no portal: só muda quando a tela manda; senão mantém o que já está
  const veEx = (b as { ve_exclusivos?: unknown }).ve_exclusivos == null ? Number(existe?.ve_exclusivos || 0) : ((b as { ve_exclusivos?: unknown }).ve_exclusivos === true || (b as { ve_exclusivos?: unknown }).ve_exclusivos === 1 ? 1 : 0);
  const id = b.id || uid();
  await c.env.DB.prepare(
    `INSERT INTO representantes (id, nome, whatsapp, email, ativo, observacao, ufs, instagram, cidades, comissao, meta_pecas, ve_todos, ve_exclusivos) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET nome = excluded.nome, whatsapp = excluded.whatsapp, email = excluded.email,
       ativo = excluded.ativo, observacao = excluded.observacao, ufs = excluded.ufs, instagram = excluded.instagram,
       cidades = excluded.cidades, comissao = excluded.comissao, meta_pecas = excluded.meta_pecas, ve_todos = excluded.ve_todos, ve_exclusivos = excluded.ve_exclusivos`
  )
    .bind(id, nome, (b.whatsapp || "").trim() || null, (b.email || "").trim() || null, b.ativo === false || b.ativo === 0 ? 0 : 1, (b.observacao || "").trim() || null, ufs, (b.instagram || "").trim() || null, cidades, Number.isFinite(comissao as number) ? comissao : null, metaPecas, veTodos, veEx)
    .run();
  return c.json({ id, nome }, existe ? 200 : 201);
});

// Formas de pagamento que TODO cliente da carteira deste representante vê no catálogo (o cliente pode ter as dele, que valem mais).
representantes.post("/:id/prazos-loja", async (c) => {
  const b = await c.req.json<{ prazos?: string[] }>().catch(() => ({} as { prazos?: string[] }));
  const validos = new Set(((await c.env.DB.prepare("SELECT codigo FROM erp_prazos").all<{ codigo: string }>()).results || []).map((r) => String(r.codigo).trim()));
  const lista = [...new Set((Array.isArray(b.prazos) ? b.prazos : []).map((x) => String(x).trim()).filter((x) => validos.has(x)))];
  const r = await c.env.DB.prepare("UPDATE representantes SET loja_prazos=? WHERE id=? AND COALESCE(interno,0)=0 AND COALESCE(ve_exclusivos,0)=0").bind(lista.join(",") || null, c.req.param("id")).run();
  if (!r.meta.changes) return c.json({ error: "representante_nao_encontrado", msg: "Representante não encontrado, ou é interno (interno é por cliente)." }, 404);
  return c.json({ ok: true, prazos: lista });
});

representantes.post("/:id/ativo", async (c) => {
  const b = await c.req.json<{ ativo?: boolean }>().catch(() => ({}) as { ativo?: boolean });
  await c.env.DB.prepare("UPDATE representantes SET ativo = ? WHERE id = ?").bind(b.ativo ? 1 : 0, c.req.param("id")).run();
  return c.json({ ok: true });
});

representantes.delete("/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM representantes WHERE id = ?").bind(c.req.param("id")).run();
  return c.json({ ok: true });
});

// ── Vendas por representante ──────────────────────────────────────────────────
export const comercial = new Hono<{ Bindings: Env }>();

// Agrega os pedidos por vendedor (valor = Σ qtd × preço, peças e nº de pedidos)
// no período (?de=YYYY-MM-DD&ate=YYYY-MM-DD). Junta os nomes já "limpos".
comercial.get("/vendas", async (c) => {
  const de = (c.req.query("de") || "").trim();
  const ate = (c.req.query("ate") || "").trim();
  const cond: string[] = [pedidoEhVenda()];
  const binds: string[] = [];
  if (de) { cond.push("p.data_pedido >= ?"); binds.push(de); }
  if (ate) { cond.push("p.data_pedido <= ?"); binds.push(ate); }
  const where = "WHERE " + cond.join(" AND ");
  const { results } = await c.env.DB.prepare(
    `SELECT p.id, p.vendedor, COALESCE(SUM(i.qtd), 0) AS pecas, COALESCE(SUM(i.qtd * i.valor_unit), 0) AS valor
       FROM pedidos p LEFT JOIN pedido_itens i ON i.pedido_id = p.id AND ${itemEhVenda()}
       ${where}
      GROUP BY p.id`
  ).bind(...binds).all<{ id: string; vendedor: string | null; pecas: number; valor: number }>();

  const map = new Map<string, { vendedor: string; pedidos: number; pecas: number; valor: number }>();
  for (const r of results) {
    const nome = limparVendedor(r.vendedor) || "(sem vendedor)";
    const g = map.get(nome) || { vendedor: nome, pedidos: 0, pecas: 0, valor: 0 };
    g.pedidos += 1;
    g.pecas += Number(r.pecas) || 0;
    g.valor += Number(r.valor) || 0;
    map.set(nome, g);
  }
  const lista = [...map.values()].sort((a, b) => b.valor - a.valor);
  const totais = lista.reduce((t, g) => ({ pedidos: t.pedidos + g.pedidos, pecas: t.pecas + g.pecas, valor: t.valor + g.valor }), { pedidos: 0, pecas: 0, valor: 0 });
  return c.json({ lista, totais });
});

// Detalhe das vendas de UM representante no período: cada pedido com cliente,
// data, peças, valor e se é cliente novo (primeira compra dentro do período —
// ou a 1ª compra do cliente na base, quando não há filtro de data).
comercial.get("/vendas/detalhe", async (c) => {
  const vend = (c.req.query("vendedor") || "").trim();
  const de = (c.req.query("de") || "").trim();
  const ate = (c.req.query("ate") || "").trim();
  if (!vend) return c.json({ error: "vendedor é obrigatório" }, 400);

  const cond: string[] = [pedidoEhVenda()];
  const binds: string[] = [];
  if (de) { cond.push("p.data_pedido >= ?"); binds.push(de); }
  if (ate) { cond.push("p.data_pedido <= ?"); binds.push(ate); }
  const where = "WHERE " + cond.join(" AND ");
  const { results } = await c.env.DB.prepare(
    `SELECT p.id, p.numero_erp, p.vendedor, p.cliente_nome, p.data_pedido,
            COALESCE(SUM(i.qtd), 0) AS pecas, COALESCE(SUM(i.qtd * i.valor_unit), 0) AS valor
       FROM pedidos p LEFT JOIN pedido_itens i ON i.pedido_id = p.id AND ${itemEhVenda()}
       ${where}
      GROUP BY p.id
      ORDER BY p.data_pedido DESC, p.created_at DESC`
  ).bind(...binds).all<{ id: string; numero_erp: string | null; vendedor: string | null; cliente_nome: string; data_pedido: string | null; pecas: number; valor: number }>();

  // 1ª compra de cada cliente na base inteira (para marcar "cliente novo").
  const primeiras = await c.env.DB.prepare(
    `SELECT p.cliente_nome AS cliente_nome, MIN(p.data_pedido) AS primeira FROM pedidos p WHERE p.data_pedido IS NOT NULL AND ${pedidoEhVenda()} GROUP BY p.cliente_nome`
  ).all<{ cliente_nome: string; primeira: string | null }>();
  const primeiraDe = new Map<string, string | null>();
  for (const r of primeiras.results) primeiraDe.set(r.cliente_nome, r.primeira);

  const pedidos = results
    .filter((r) => (limparVendedor(r.vendedor) || "(sem vendedor)") === vend)
    .map((r) => {
      const primeira = primeiraDe.get(r.cliente_nome) || null;
      // novo: a 1ª compra do cliente caiu dentro do período (ou é este pedido).
      const novo = de ? !!(primeira && primeira >= de) : !!(primeira && r.data_pedido && primeira >= r.data_pedido);
      return {
        id: r.id,
        numero: r.numero_erp,
        cliente: r.cliente_nome,
        data: r.data_pedido,
        pecas: Number(r.pecas) || 0,
        valor: Number(r.valor) || 0,
        clienteNovo: novo,
      };
    });
  const totais = pedidos.reduce((t, p) => ({ pedidos: t.pedidos + 1, pecas: t.pecas + p.pecas, valor: t.valor + p.valor, novos: t.novos + (p.clienteNovo ? 1 : 0) }), { pedidos: 0, pecas: 0, valor: 0, novos: 0 });
  return c.json({ vendedor: vend, pedidos, totais });
});

// ── DIAGNÓSTICO DA CARTEIRA (só leitura) ─────────────────────────────────────────
// Mostra como a carteira dos representantes está ligada hoje e cruza três fontes:
//   1) os representantes cadastrados (tabela representantes);
//   2) a carteira real (valores distintos em clientes.representante);
//   3) os nomes de vendedor que vêm do Syntech (pedidos.vendedor, já "limpos").
// Serve pra achar duplicados e nomes "órfãos" (carteira sem rep cadastrado, ou
// vendedor do Syntech que não vira representante). Não altera nada.
comercial.get("/diagnostico-carteira", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["comercial", "pedidos"]); if ("erro" in g) return g.erro;
  const norm = (s?: string | null) => (s || "").trim().toLowerCase();

  // 1) Representantes cadastrados. codigo_erp preenchido = veio do Syntech (GUIAS).
  const reps = (await c.env.DB.prepare(
    "SELECT nome, ativo, whatsapp, senha_hash, codigo_erp FROM representantes ORDER BY nome"
  ).all<{ nome: string; ativo: number; whatsapp: string | null; senha_hash: string | null; codigo_erp: string | null }>()).results;
  const repPorNorm = new Map<string, { nome: string; ativo: boolean; temWhatsapp: boolean; temSenha: boolean; carteira: number; doSyntechCad: boolean; codigo: string }>();
  const repPorCodigo = new Map<string, string>(); // codigo_erp → chave norm do rep
  for (const r of reps) {
    const codigo = (r.codigo_erp || "").trim();
    const k = norm(r.nome);
    repPorNorm.set(k, {
      nome: r.nome, ativo: r.ativo !== 0,
      temWhatsapp: !!(r.whatsapp || "").trim(), temSenha: !!(r.senha_hash || "").trim(),
      carteira: 0, doSyntechCad: !!codigo, codigo,
    });
    if (codigo) repPorCodigo.set(codigo, k);
  }

  // Totais gerais (todos os clientes). "sem rep" = sem código E sem nome de representante.
  const totRow = await c.env.DB.prepare(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN COALESCE(rep_codigo,'') = '' AND COALESCE(TRIM(representante),'') = '' THEN 1 ELSE 0 END) AS sem_rep
       FROM clientes`
  ).first<{ total: number; sem_rep: number }>();
  const totalClientes = Number(totRow?.total) || 0;
  const semRep = Number(totRow?.sem_rep) || 0;

  // 2a) Carteira por NOME — só dos clientes que AINDA não têm código (os que vieram
  //     ligados do Syntech já contam por código, abaixo). Serve pros órfãos.
  const cartRows = (await c.env.DB.prepare(
    `SELECT representante AS rep, COUNT(*) AS n,
            SUM(CASE WHEN codigo_erp IS NOT NULL AND TRIM(codigo_erp) <> '' THEN 1 ELSE 0 END) AS syntech
       FROM clientes WHERE COALESCE(rep_codigo,'') = '' GROUP BY representante`
  ).all<{ rep: string | null; n: number; syntech: number }>()).results;
  const carteiraPorNorm = new Map<string, { nome: string; clientes: number; doSyntech: number }>();
  for (const row of cartRows) {
    const nomeCru = (row.rep || "").trim();
    if (!nomeCru) continue;
    const k = norm(nomeCru);
    const atual = carteiraPorNorm.get(k) || { nome: nomeCru, clientes: 0, doSyntech: 0 };
    atual.clientes += Number(row.n) || 0;
    atual.doSyntech += Number(row.syntech) || 0;
    carteiraPorNorm.set(k, atual);
  }
  // Carteira por NOME entra na ficha do rep (clientes sem código).
  for (const [k, cart] of carteiraPorNorm) {
    const rep = repPorNorm.get(k);
    if (rep) rep.carteira += cart.clientes;
  }
  // 2b) Carteira por CÓDIGO: cada cliente ligado (rep_codigo) conta pro rep do código.
  const codRows = (await c.env.DB.prepare(
    "SELECT rep_codigo AS cod, COUNT(*) AS n FROM clientes WHERE COALESCE(rep_codigo,'') <> '' GROUP BY rep_codigo"
  ).all<{ cod: string; n: number }>()).results;
  for (const row of codRows) {
    const k = repPorCodigo.get((row.cod || "").trim());
    if (k) { const rep = repPorNorm.get(k); if (rep) rep.carteira += Number(row.n) || 0; }
  }
  const carteira = [...carteiraPorNorm.values()].map((cart) => ({
    ...cart, temRep: repPorNorm.has(norm(cart.nome)),
  })).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));

  // 3) Vendedores do Syntech (pedidos.vendedor), nomes limpos e reagrupados.
  const vendRows = (await c.env.DB.prepare(
    "SELECT vendedor, COUNT(*) AS pedidos FROM pedidos WHERE COALESCE(reposicao,0)=0 GROUP BY vendedor"
  ).all<{ vendedor: string | null; pedidos: number }>()).results;
  const vendPorNorm = new Map<string, { nome: string; pedidos: number }>();
  for (const row of vendRows) {
    const nome = limparVendedor(row.vendedor);
    if (!nome) continue;
    const k = norm(nome);
    const atual = vendPorNorm.get(k) || { nome, pedidos: 0 };
    atual.pedidos += Number(row.pedidos) || 0;
    vendPorNorm.set(k, atual);
  }
  const vendedores = [...vendPorNorm.values()].map((v) => ({
    ...v, temRep: repPorNorm.has(norm(v.nome)), temCarteira: carteiraPorNorm.has(norm(v.nome)),
  })).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));

  // noSyntech = veio da tabela GUIAS do Syntech (tem codigo_erp) OU aparece como
  // vendedor nos pedidos do ERP. O código é a fonte mais confiável.
  const representantes = [...repPorNorm.values()]
    .map((r) => ({ ...r, noSyntech: r.doSyntechCad || vendPorNorm.has(norm(r.nome)) }))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));

  // Possíveis representantes duplicados: cadastros que compartilham o PRIMEIRO
  // nome (sem acento). Ex.: "Anderson - DF e GO" e "Anderson Rodrigues". Só
  // sugere — quem decide juntar é o usuário (pode ser gente diferente c/ mesmo nome).
  const primeiroNome = (nome: string) =>
    nome.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split(/[\s\-]+/).filter(Boolean)[0] || "";
  const porPrimeiro = new Map<string, typeof representantes>();
  for (const r of representantes) {
    const k = primeiroNome(r.nome);
    if (!k) continue;
    const arr = porPrimeiro.get(k) || [];
    arr.push(r);
    porPrimeiro.set(k, arr);
  }
  const repsDuplicados = [...porPrimeiro.entries()]
    .filter(([, arr]) => arr.length >= 2)
    .map(([chave, reps]) => ({ chave, reps: [...reps].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")) }))
    .sort((a, b) => a.chave.localeCompare(b.chave, "pt-BR"));

  return c.json({
    resumo: {
      totalClientes,
      comRep: totalClientes - semRep,
      semRep,
      representantes: representantes.length,
      repsAtivos: representantes.filter((r) => r.ativo).length,
      nomesNaCarteira: carteira.length,
      vendedoresSyntech: vendedores.length,
      gruposDuplicados: repsDuplicados.length,
      comCodigoSyntech: representantes.filter((r) => r.doSyntechCad).length,
    },
    representantes,
    repsDuplicados,
    carteira,
    vendedores,
    // Pendências: o que não casa entre as três fontes.
    orfaos: {
      // Carteira com nome que NÃO existe como representante cadastrado.
      carteiraSemRep: carteira.filter((x) => !x.temRep),
      // Representante cadastrado SEM nenhum cliente na carteira.
      repsSemCarteira: representantes.filter((r) => r.carteira === 0).map((r) => ({ nome: r.nome, ativo: r.ativo })),
      // Vendedor que o Syntech manda mas que NÃO é representante cadastrado.
      vendedoresSemRep: vendedores.filter((v) => !v.temRep),
    },
  });
});

// Junta duplicados: move toda a carteira de um nome antigo (clientes.representante
// = "de") para um representante cadastrado ("para"). O "para" precisa existir no
// cadastro — assim a gente nunca cria um nome órfão novo. Grava o nome EXATO do
// cadastro, pra casar certinho dali pra frente. Não apaga cliente nenhum.
comercial.post("/carteira/juntar", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["comercial", "pedidos"]); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ de?: string; para?: string }>().catch(() => ({} as { de?: string; para?: string }));
  const de = (b.de || "").trim();
  const para = (b.para || "").trim();
  if (!de || !para) return c.json({ error: "informe 'de' e 'para'" }, 400);
  // O destino precisa ser um representante cadastrado (usamos o nome exato dele).
  const rep = await c.env.DB.prepare("SELECT nome FROM representantes WHERE TRIM(LOWER(nome)) = TRIM(LOWER(?)) LIMIT 1").bind(para).first<{ nome: string }>();
  if (!rep) return c.json({ error: "o representante de destino não existe no cadastro" }, 400);
  if (de.trim().toLowerCase() === rep.nome.trim().toLowerCase()) return c.json({ error: "origem e destino são o mesmo nome" }, 400);
  const res = await c.env.DB.prepare(
    "UPDATE clientes SET representante = ? WHERE TRIM(LOWER(COALESCE(representante,''))) = TRIM(LOWER(?))"
  ).bind(rep.nome, de).run();
  return c.json({ ok: true, movidos: res.meta?.changes ?? 0, de, para: rep.nome });
});

type RepRow = { id: string; nome: string; whatsapp: string | null; email: string | null; observacao: string | null; ufs: string | null; instagram: string | null; cidades: string | null; comissao: number | null; senha_hash: string | null; acesso_token: string | null };

// Junta um representante DUPLICADO em outro: move a carteira do "de" pro "para"
// (ambos cadastrados) e APAGA o cadastro repetido "de". As vendas (pedidos.vendedor)
// continuam no histórico. Serve pra quando a mesma pessoa está cadastrada 2x.
comercial.post("/carteira/juntar-rep", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["comercial", "pedidos"]); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ de?: string; para?: string }>().catch(() => ({} as { de?: string; para?: string }));
  const de = (b.de || "").trim();
  const para = (b.para || "").trim();
  if (!de || !para) return c.json({ error: "informe 'de' e 'para'" }, 400);
  if (de.toLowerCase() === para.toLowerCase()) return c.json({ error: "origem e destino são o mesmo representante" }, 400);
  const cols = "id, nome, whatsapp, email, observacao, ufs, instagram, cidades, comissao, senha_hash, acesso_token";
  const repPara = await c.env.DB.prepare(`SELECT ${cols} FROM representantes WHERE TRIM(LOWER(nome)) = TRIM(LOWER(?)) LIMIT 1`).bind(para).first<RepRow>();
  if (!repPara) return c.json({ error: "o representante de destino não existe no cadastro" }, 400);
  const repDe = await c.env.DB.prepare(`SELECT ${cols} FROM representantes WHERE TRIM(LOWER(nome)) = TRIM(LOWER(?)) LIMIT 1`).bind(de).first<RepRow>();
  if (!repDe) return c.json({ error: "o representante de origem não existe no cadastro" }, 400);

  // 1) move a carteira pro nome exato do destino.
  const res = await c.env.DB.prepare(
    "UPDATE clientes SET representante = ? WHERE TRIM(LOWER(COALESCE(representante,''))) = TRIM(LOWER(?))"
  ).bind(repPara.nome, repDe.nome).run();

  // 2) não perde dado: preenche no destino os campos que estavam vazios, copiando
  //    da origem (ex.: o WhatsApp costuma estar no cadastro "Nome Sobrenome" e a
  //    carteira no "Nome - UF" do Syntech — assim o destino fica completo).
  const vazio = (v: unknown) => v == null || String(v).trim() === "";
  const pick = (campo: keyof RepRow) => (vazio(repPara[campo]) ? (repDe[campo] ?? null) : repPara[campo]);
  await c.env.DB.prepare(
    `UPDATE representantes SET whatsapp=?, email=?, observacao=?, ufs=?, instagram=?, cidades=?, comissao=?, senha_hash=?, acesso_token=? WHERE id=?`
  ).bind(
    pick("whatsapp"), pick("email"), pick("observacao"), pick("ufs"), pick("instagram"),
    pick("cidades"), pick("comissao"), pick("senha_hash"), pick("acesso_token"), repPara.id
  ).run();

  // 3) apaga o cadastro duplicado de origem.
  await c.env.DB.prepare("DELETE FROM representantes WHERE id = ?").bind(repDe.id).run();
  return c.json({ ok: true, movidos: res.meta?.changes ?? 0, de: repDe.nome, para: repPara.nome, excluido: true });
});

// ── RELATÓRIO DE VENDAS (semana + mês, por representante ou geral) ────────────────
// Base do relatório semanal: reúne, para um período, o total por representante, e
// calcula em paralelo o acumulado do mês. Usado pela tela, pelo PDF e pelo envio.
const isoDia = (d: Date) => d.toISOString().slice(0, 10);

// Última semana COMPLETA (domingo→sábado) já encerrada antes de hoje.
export function semanaPassada(hoje = new Date()): { de: string; ate: string } {
  const d = new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth(), hoje.getUTCDate()));
  const dow = d.getUTCDay();                       // 0=domingo … 6=sábado
  const voltaAteSabado = dow === 6 ? 7 : dow + 1;  // dias até o sábado anterior
  const sab = new Date(d); sab.setUTCDate(d.getUTCDate() - voltaAteSabado);
  const dom = new Date(sab); dom.setUTCDate(sab.getUTCDate() - 6);
  return { de: isoDia(dom), ate: isoDia(sab) };
}
// Mês corrente até a data de referência (1º dia → ate).
const mesAte = (ate: string) => ({ de: `${ate.slice(0, 7)}-01`, ate });

// Agrega vendas por representante no período (mesma conta do /vendas: Σ qtd×preço).
async function agregarVendas(env: Env, de: string, ate: string) {
  const { results } = await env.DB.prepare(
    `SELECT p.id, p.vendedor, COALESCE(SUM(i.qtd),0) AS pecas, COALESCE(SUM(i.qtd*i.valor_unit),0) AS valor
       FROM pedidos p LEFT JOIN pedido_itens i ON i.pedido_id = p.id AND ${itemEhVenda()}
      WHERE ${pedidoEhVenda()} AND p.data_pedido >= ? AND p.data_pedido <= ?
      GROUP BY p.id`
  ).bind(de, ate).all<{ vendedor: string | null; pecas: number; valor: number }>();
  const map = new Map<string, { vendedor: string; pedidos: number; pecas: number; valor: number }>();
  for (const r of results) {
    const nome = limparVendedor(r.vendedor) || "(sem vendedor)";
    const g = map.get(nome) || { vendedor: nome, pedidos: 0, pecas: 0, valor: 0 };
    g.pedidos += 1; g.pecas += Number(r.pecas) || 0; g.valor += Number(r.valor) || 0;
    map.set(nome, g);
  }
  const lista = [...map.values()].sort((a, b) => b.valor - a.valor);
  const totais = lista.reduce((t, g) => ({ pedidos: t.pedidos + g.pedidos, pecas: t.pecas + g.pecas, valor: t.valor + g.valor }), { pedidos: 0, pecas: 0, valor: 0 });
  return { lista, totais };
}
const doRep = (a: { vendedor: string; pedidos: number; pecas: number; valor: number }[], rep: string) =>
  a.find((x) => x.vendedor === rep) || { vendedor: rep, pedidos: 0, pecas: 0, valor: 0 };

// Vendas por dia da semana (Σ por data_pedido) de UM representante.
async function vendasPorDia(env: Env, rep: string, de: string, ate: string) {
  const { results } = await env.DB.prepare(
    `SELECT p.data_pedido AS dia, p.vendedor, COALESCE(SUM(i.qtd*i.valor_unit),0) AS valor
       FROM pedidos p LEFT JOIN pedido_itens i ON i.pedido_id = p.id AND ${itemEhVenda()}
      WHERE ${pedidoEhVenda()} AND p.data_pedido >= ? AND p.data_pedido <= ?
      GROUP BY p.id`
  ).bind(de, ate).all<{ dia: string | null; vendedor: string | null; valor: number }>();
  const porDia = new Map<string, number>();
  for (const r of results) {
    if ((limparVendedor(r.vendedor) || "(sem vendedor)") !== rep || !r.dia) continue;
    porDia.set(r.dia, (porDia.get(r.dia) || 0) + (Number(r.valor) || 0));
  }
  return [...porDia.entries()].map(([dia, valor]) => ({ dia, valor })).sort((a, b) => a.dia.localeCompare(b.dia));
}

// Top produtos (Σ valor) de UM representante no período.
async function topProdutos(env: Env, rep: string, de: string, ate: string, limite = 5) {
  const { results } = await env.DB.prepare(
    `SELECT p.vendedor, i.produto, COALESCE(SUM(i.qtd*i.valor_unit),0) AS valor
       FROM pedidos p JOIN pedido_itens i ON i.pedido_id = p.id AND ${itemEhVenda()}
      WHERE ${pedidoEhVenda()} AND p.data_pedido >= ? AND p.data_pedido <= ?
      GROUP BY p.id, i.produto`
  ).bind(de, ate).all<{ vendedor: string | null; produto: string; valor: number }>();
  const map = new Map<string, number>();
  for (const r of results) {
    if ((limparVendedor(r.vendedor) || "(sem vendedor)") !== rep) continue;
    map.set(r.produto, (map.get(r.produto) || 0) + (Number(r.valor) || 0));
  }
  const ord = [...map.entries()].map(([produto, valor]) => ({ produto, valor })).sort((a, b) => b.valor - a.valor);
  const top = ord.slice(0, limite);
  const outros = ord.slice(limite).reduce((s, x) => s + x.valor, 0);
  if (outros > 0) top.push({ produto: "Outros", valor: outros });
  return top;
}

// Monta o relatório completo (dados prontos pra tela e pro PDF).
export async function montarRelatorio(env: Env, rep: string, de: string, ate: string) {
  const mes = mesAte(ate);
  const [semAgg, mesAgg] = await Promise.all([agregarVendas(env, de, ate), agregarVendas(env, mes.de, mes.ate)]);
  const geral = !rep || rep.toLowerCase() === "todos" || rep.toLowerCase() === "geral";
  if (geral) {
    return { tipo: "geral" as const, periodo: { de, ate }, mesPeriodo: mes, semana: semAgg, mes: mesAgg };
  }
  const comissaoRow = await env.DB.prepare("SELECT comissao FROM representantes WHERE lower(nome)=lower(?) LIMIT 1").bind(rep).first<{ comissao: number | null }>().catch(() => null);
  const [porDia, top] = await Promise.all([vendasPorDia(env, rep, de, ate), topProdutos(env, rep, de, ate)]);
  return {
    tipo: "rep" as const, rep, periodo: { de, ate }, mesPeriodo: mes,
    comissaoPct: comissaoRow?.comissao ?? null,
    semana: doRep(semAgg.lista, rep),
    mes: doRep(mesAgg.lista, rep),
    porDia, topProdutos: top,
  };
}

comercial.get("/relatorio", async (c) => {
  const rep = (c.req.query("rep") || "").trim();
  let de = (c.req.query("de") || "").trim();
  let ate = (c.req.query("ate") || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(de) || !/^\d{4}-\d{2}-\d{2}$/.test(ate)) {
    const w = semanaPassada(); de = w.de; ate = w.ate;
  }
  return c.json(await montarRelatorio(c.env, rep, de, ate));
});

// ── ENVIO AUTOMÁTICO do relatório semanal no WhatsApp ────────────────────────────
// Cada representante recebe o DELE; o gestor recebe um resumo GERAL. Dispara toda
// segunda de manhã (guardas no cron). Começa DESLIGADO (config relatorio_vendas_ativo).
const moneyBR = (v: number) => "R$ " + (Number(v) || 0).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".");
const diaBR = (iso: string) => (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.slice(8, 10) + "/" + iso.slice(5, 7) : iso || "—");
const cfgLer = async (env: Env, k: string) => ((await env.DB.prepare("SELECT valor FROM config WHERE chave=?").bind(k).first<{ valor: string | null }>().catch(() => null))?.valor || "").trim();
const cfgSet = async (env: Env, k: string, v: string) => { await env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES (?, ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')").bind(k, v).run(); };

type RelRep = Extract<Awaited<ReturnType<typeof montarRelatorio>>, { tipo: "rep" }>;
type RelGeral = Extract<Awaited<ReturnType<typeof montarRelatorio>>, { tipo: "geral" }>;

function textoRelatorioRep(rel: RelRep): string {
  const { periodo, semana, mes, mesPeriodo, comissaoPct } = rel;
  const linhas = [
    `📊 *Vendas da semana* — ${rel.rep}`,
    `${diaBR(periodo.de)} a ${diaBR(periodo.ate)}`,
    ``,
    `🗓️ Semana: *${moneyBR(semana.valor)}* · ${semana.pedidos} pedido(s) · ${semana.pecas} peça(s)`,
    `📅 Mês (até ${diaBR(mesPeriodo.ate)}): ${moneyBR(mes.valor)} · ${mes.pedidos} pedido(s)`,
  ];
  if (comissaoPct != null) linhas.push(`💰 Comissão (semana): ${moneyBR(semana.valor * comissaoPct / 100)} (${comissaoPct}%)`);
  if (rel.topProdutos && rel.topProdutos.length) {
    linhas.push(``, `🏆 Top produtos:`);
    for (const t of rel.topProdutos) linhas.push(`• ${t.produto} — ${moneyBR(t.valor)}`);
  }
  linhas.push(``, `💛 Bom trabalho!`);
  return linhas.join("\n");
}

function textoRelatorioGeral(rel: RelGeral): string {
  const { periodo, semana, mes, mesPeriodo } = rel;
  const linhas = [
    `📊 *Vendas da semana — GERAL*`,
    `${diaBR(periodo.de)} a ${diaBR(periodo.ate)}`,
    ``,
    `Total: *${moneyBR(semana.totais.valor)}* · ${semana.totais.pedidos} pedido(s) · ${semana.totais.pecas} peça(s)`,
    `Mês (até ${diaBR(mesPeriodo.ate)}): ${moneyBR(mes.totais.valor)}`,
  ];
  if (semana.lista.length) {
    linhas.push(``, `🏅 Ranking da semana:`);
    semana.lista.slice(0, 15).forEach((r, i) => linhas.push(`${i + 1}. ${r.vendedor} — ${moneyBR(r.valor)} (${r.pedidos} ped.)`));
  }
  return linhas.join("\n");
}

// Executa o envio. opts.force ignora as guardas (usado pelo botão de teste).
export async function enviarRelatoriosSemanais(env: Env, opts: { force?: boolean; soGestor?: boolean } = {}): Promise<{ enviados: number; reps: number; de: string; ate: string; gestor: boolean }> {
  const agoraBR = new Date(Date.now() - 3 * 3600 * 1000);
  if (!opts.force) {
    if (agoraBR.getUTCDay() !== 1) return { enviados: 0, reps: 0, de: "", ate: "", gestor: false };   // só segunda
    if (agoraBR.getUTCHours() < 7) return { enviados: 0, reps: 0, de: "", ate: "", gestor: false };    // só de manhã
    if (await cfgLer(env, "relatorio_vendas_ativo") !== "1") return { enviados: 0, reps: 0, de: "", ate: "", gestor: false };
    const hoje = agoraBR.toISOString().slice(0, 10);
    if (await cfgLer(env, "relatorio_vendas_ultimo") === hoje) return { enviados: 0, reps: 0, de: "", ate: "", gestor: false };
    await cfgSet(env, "relatorio_vendas_ultimo", hoje);
  }
  const { de, ate } = semanaPassada(agoraBR);
  let enviados = 0, totalReps = 0;
  if (!opts.soGestor) {
    const { results: reps } = await env.DB.prepare(
      "SELECT nome, whatsapp FROM representantes WHERE ativo = 1 AND whatsapp IS NOT NULL AND TRIM(whatsapp) <> ''"
    ).all<{ nome: string; whatsapp: string }>();
    totalReps = reps.length;
    for (const r of reps) {
      const rel = await montarRelatorio(env, r.nome, de, ate);
      if (rel.tipo !== "rep") continue;
      const res = await enviarWhatsapp(env, r.whatsapp, { tipo: "texto", texto: textoRelatorioRep(rel) }).catch(() => ({ enviado: false }));
      if (res.enviado) enviados++;
    }
  }
  // Resumo geral pro gestor.
  const num = (await cfgLer(env, "relatorio_vendas_wpp")) || (await cfgLer(env, "estoque_min_wpp"));
  let gestor = false;
  if (num) {
    const geral = await montarRelatorio(env, "geral", de, ate);
    if (geral.tipo === "geral") {
      const res = await enviarWhatsapp(env, num, { tipo: "texto", texto: textoRelatorioGeral(geral) }).catch(() => ({ enviado: false }));
      gestor = !!res.enviado;
    }
  }
  return { enviados, reps: totalReps, de, ate, gestor };
}

// Liga/desliga + número do gestor pro relatório semanal.
comercial.get("/relatorio/config", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["comercial", "pedidos"]); if ("erro" in g) return g.erro;
  return c.json({
    ativo: (await cfgLer(c.env, "relatorio_vendas_ativo")) === "1",
    numero: (await cfgLer(c.env, "relatorio_vendas_wpp")) || (await cfgLer(c.env, "estoque_min_wpp")) || "",
  });
});
comercial.post("/relatorio/config", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["comercial", "pedidos"]); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ ativo?: boolean; numero?: string }>().catch(() => ({} as { ativo?: boolean; numero?: string }));
  if (b.ativo !== undefined) await cfgSet(c.env, "relatorio_vendas_ativo", b.ativo ? "1" : "0");
  if (b.numero !== undefined) await cfgSet(c.env, "relatorio_vendas_wpp", (b.numero || "").trim());
  return c.json({ ok: true });
});

// Teste: envia AGORA o resumo geral pro gestor (não manda pros representantes).
comercial.post("/relatorio/testar", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["comercial", "pedidos"]); if ("erro" in g) return g.erro;
  const num = (await cfgLer(c.env, "relatorio_vendas_wpp")) || (await cfgLer(c.env, "estoque_min_wpp"));
  if (!num) return c.json({ error: "numero_nao_configurado" }, 400);
  const r = await enviarRelatoriosSemanais(c.env, { force: true, soGestor: true });
  return c.json({ ok: r.gestor, numero: num, de: r.de, ate: r.ate });
});
