import { Hono } from "hono";
import { repResponsavel, linkCodigoDoRep } from "../loja-rep-conferencia";
import type { Env } from "../index";
import { limparVendedor } from "./comercial";
import { ehClienteInterno } from "./funil";
import { garantirParceiroPendente } from "./parceiros";
import { exigirFuncao } from "../permissoes";
import { usuarioLogado } from "../sessao";
import { hashSenha } from "./loja";
import { comprasDoCliente } from "../historico-compras";
import { registrarCentral, registrarAlteracoes, perfilDoCliente } from "../cliente-central";
import { fantasiaValida } from "../cliente-razao";

export const clientes = new Hono<{ Bindings: Env }>();
registrarCentral(clientes); // Central do Cliente: /:id/central, /:id/notas

const str = (v: unknown) => String(v ?? "").trim() || null;

// Normaliza nome para casar de forma tolerante: minúsculas, sem acento, sem
// pontuação (colapsa tudo em espaços). Ex.: "Cris - Objetos (G M C)" → "cris objetos g m c".
const norm = (s: unknown) =>
  String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
const uid = () => crypto.randomUUID();

type ClienteRow = {
  id: string; nome: string; contato: string | null; whatsapp: string | null; email: string | null;
  cidade: string | null; uf: string | null; cnpj: string | null; representante: string | null;
  instagram: string | null; observacao: string | null; bloqueado?: number | boolean | null; nascimento?: string | null; loja_regiao?: string | null; ultima_compra?: string | null; ultimo_faturamento?: string | null; created_at?: string | null;
  vendedor_interno?: string | null;
};

// Mapa usuarios.id → nome (pra mostrar o nome do vendedor interno sem N consultas).
async function mapaUsuarios(env: Env): Promise<Map<string, string>> {
  const { results } = await env.DB.prepare("SELECT id, nome FROM usuarios").all<{ id: string; nome: string }>().catch(() => ({ results: [] as { id: string; nome: string }[] }));
  const m = new Map<string, string>();
  for (const u of results || []) m.set(u.id, u.nome);
  return m;
}

// Último vendedor conhecido de cada cliente (fallback do representante quando o
// cadastro não tem representante definido). Mapa nome → vendedor (limpo).
async function ultimoVendedorPorCliente(env: Env): Promise<Map<string, string>> {
  const { results } = await env.DB.prepare(
    `SELECT cliente_nome AS nome, vendedor FROM pedidos
      WHERE COALESCE(vendedor,'') <> '' AND COALESCE(reposicao,0)=0
      ORDER BY (data_pedido IS NULL), data_pedido ASC`
  ).all<{ nome: string; vendedor: string | null }>();
  const m = new Map<string, string>();
  for (const r of results) { const v = limparVendedor(r.vendedor); if (v) m.set(r.nome, v); } // último ganha
  return m;
}

// LISTA. Sem `?crm` mantém o formato leve (id+nome) usado no autocomplete do pedido.
// Com `?crm=1` traz os campos + estatísticas (pedidos, total, última compra, representante).
clientes.get("/", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "nao_logado" }, 401);
  if (!c.req.query("crm")) {
    const { results } = await c.env.DB.prepare("SELECT id, nome FROM clientes ORDER BY nome").all();
    return c.json(results);
  }
  const { results: cliAll } = await c.env.DB.prepare(
    "SELECT id, nome, contato, whatsapp, telefone, email, cidade, uf, cnpj, representante, instagram, observacao, bloqueado, nascimento, loja_regiao, ultima_compra, ultimo_faturamento, prospectado_em, vendedor_interno, origem, codigo_erp, razao_social, fantasia, created_at FROM clientes ORDER BY nome"
  ).all<ClienteRow>();
  // Representantes NÃO são clientes: exclui da lista quem tem o mesmo documento (CPF/CNPJ) de um rep
  // (ex.: um representante que também se cadastrou como cliente no Syntech).
  const repDocs = new Set<string>();
  try {
    const rd = (await c.env.DB.prepare("SELECT documento FROM representantes WHERE COALESCE(documento,'') <> ''").all<{ documento: string | null }>()).results;
    for (const r of rd) { const d = String(r.documento || "").replace(/\D/g, ""); if (d.length >= 11) repDocs.add(d); }
  } catch { /* coluna pode não existir ainda → não filtra */ }
  const ehRepDoc = (cnpj: string | null | undefined) => { const d = String(cnpj || "").replace(/\D/g, ""); return d.length >= 11 && repDocs.has(d); };
  // Nomes internos (ESTOQUE, OP CONSOLIDADA, REPOSIÇÃO, BIG TRICOT) não são clientes reais.
  const cli = cliAll.filter((c0) => !ehClienteInterno(c0.nome) && !ehRepDoc(c0.cnpj));
  const { results: stats } = await c.env.DB.prepare(
    `SELECT p.cliente_nome AS nome, COUNT(DISTINCT p.id) AS pedidos,
            COALESCE(SUM(i.qtd * i.valor_unit), 0) AS total, MAX(p.data_pedido) AS ultima
       FROM pedidos p LEFT JOIN pedido_itens i ON i.pedido_id = p.id
      WHERE COALESCE(p.reposicao,0)=0
      GROUP BY p.cliente_nome`
  ).all<{ nome: string; pedidos: number; total: number; ultima: string | null }>();
  const smap = new Map(stats.map((s) => [s.nome, s]));
  const vmap = await ultimoVendedorPorCliente(c.env);
  const umap = await mapaUsuarios(c.env);
  const lista = cli.map((c0) => {
    const s = smap.get(c0.nome);
    const pedidos = s?.pedidos || 0;
    const total = Number(s?.total) || 0;
    return {
      ...c0,
      representante: c0.representante || vmap.get(c0.nome) || null,
      vendedor_interno: c0.vendedor_interno || null,
      vendedor_interno_nome: c0.vendedor_interno ? (umap.get(c0.vendedor_interno) || null) : null,
      pedidos, total, ultima: s?.ultima || c0.ultima_compra || null,
      ticket: pedidos ? total / pedidos : 0,
    };
  });
  // Nome/telefone que este cliente usa no WhatsApp: a busca da tela também precisa achar por eles.
  const conversas = (await c.env.DB.prepare("SELECT cliente_id, nome, contato_nome, razao_social, telefone FROM atend_conversas WHERE COALESCE(cliente_id,'') <> ''")
    .all<{ cliente_id: string; nome: string | null; contato_nome: string | null; razao_social: string | null; telefone: string | null }>().catch(() => ({ results: [] as never[] }))).results;
  const apelidos = new Map<string, { nomes: string[]; fones: string[] }>();
  for (const v of conversas) {
    const a = apelidos.get(v.cliente_id) || { nomes: [], fones: [] };
    for (const n of [v.nome, v.contato_nome, v.razao_social]) if (n && !a.nomes.includes(n)) a.nomes.push(n);
    if (v.telefone) a.fones.push(v.telefone);
    apelidos.set(v.cliente_id, a);
  }
  return c.json(lista.map((x) => ({ ...x, apelidos: apelidos.get(x.id)?.nomes || [], telefones: apelidos.get(x.id)?.fones || [] })));
});

// Monta a "ficha 360" (dados + KPIs + histórico de pedidos não-reposição) de um
// cliente já carregado. Reutilizada pela ficha por id e pelo resolvedor do CRM.
async function fichaDoCliente(env: Env, cli: ClienteRow) {
  // FONTE ÚNICA do histórico de compras: src/historico-compras.ts (a mesma da conversa do Atendimento e das vendas dos representantes).
  const codErp = (await env.DB.prepare("SELECT COALESCE(codigo_erp,'') AS c FROM clientes WHERE id=?").bind(cli.id).first<{ c: string }>().catch(() => null))?.c || "";
  const todas = await comprasDoCliente(env, { codigo: codErp, cnpj: cli.cnpj });
  const compras = todas.map(({ itens: _i, ...resto }) => resto);
  const validas = todas.filter((p) => p.situacao !== "Cancelado");
  const total = validas.reduce((s, p) => s + p.valor, 0);
  const kpis = { total, pedidos: validas.length, ticket: validas.length ? total / validas.length : 0, ultima: validas[0]?.data_compra || cli.ultima_compra || null };
  const vmap = await ultimoVendedorPorCliente(env);
  const umap = await mapaUsuarios(env);
  return {
    ...cli,
    representante: cli.representante || vmap.get(cli.nome) || null,
    vendedor_interno: cli.vendedor_interno || null,
    vendedor_interno_nome: cli.vendedor_interno ? (umap.get(cli.vendedor_interno) || null) : null,
    kpis, compras,
  };
}

// RESOLVEDOR do Navegador CRM (desktop): a partir do texto do cabeçalho da conversa
// aberta no WhatsApp (nome do contato OU número), encontra o cliente e devolve a
// ficha 360. Só recebe esse texto — nunca mensagens. Registrado ANTES de "/:id"
// para não ser confundido com um id.
clientes.get("/resolver", async (c) => {
  const q = (c.req.query("q") || "").trim();
  if (!q) return c.json({ cliente: null, motivo: "vazio" });
  const dig = q.replace(/\D/g, "");
  const { results: cliAll } = await c.env.DB.prepare(
    "SELECT id, nome, contato, whatsapp, email, cidade, uf, cnpj, representante, instagram, observacao, bloqueado, nascimento, ultima_compra, ultimo_faturamento, created_at, razao_social, fantasia, codigo_erp FROM clientes"
  ).all<ClienteRow>();
  const cli = cliAll.filter((x) => !ehClienteInterno(x.nome));

  let achado: ClienteRow | undefined;
  let modo = "";
  // 1) Se o texto parece um telefone, casa pelo whatsapp (últimos 8 dígitos).
  if (dig.length >= 8) {
    const alvo = dig.slice(-8);
    achado = cli.find((x) => {
      const w = (x.whatsapp || "").replace(/\D/g, "");
      return w.length >= 8 && w.slice(-8) === alvo;
    });
    if (achado) modo = "telefone";
  }
  // 2) Senão, casa pelo nome de forma tolerante: acentos/pontuação ignorados;
  //    parênteses removidos (o WhatsApp costuma salvar "Cris - Objetos (G M C…)").
  //    Escolhe o MELHOR: exato > um contém o outro (maior trecho vence). Só o "melhor"
  //    evita mostrar cliente errado.
  if (!achado) {
    const nq = norm(q);
    let melhor = 0;
    for (const x of cli) {
      const nn = norm(x.nome);
      if (!nn) continue;
      let score = 0;
      if (nn === nq) score = 1000 + nn.length;
      else if (nq.length >= 4 && nn.includes(nq)) score = 500 + nq.length;
      else if (nn.length >= 4 && nq.includes(nn)) score = 400 + nn.length;
      if (score > melhor) { melhor = score; achado = x; }
    }
    if (achado) modo = "nome";
  }
  if (!achado) return c.json({ cliente: null, consulta: q });
  return c.json({ cliente: await fichaDoCliente(c.env, achado), modo, consulta: q });
});

// ── Fase S: fila de aprovação de cadastros da LOJA (gestor) ─────────────────────
// IMPORTANTE: estas rotas ESTÁTICAS têm que vir ANTES de "/:id", senão o "/:id"
// captura "/pendentes-loja", "/prazos-erp" e "/loja-config" como se fossem um id.
clientes.get("/pendentes-loja", async (c) => {
  const g = await exigirFuncao(c, "clientes.aprovar"); if ("erro" in g) return g.erro;
  const { results } = await c.env.DB.prepare(
    `SELECT id, nome, fantasia, cnpj, inscricao_estadual, endereco, numero, complemento, bairro, cep,
            cidade, uf, email, telefone, whatsapp, simples_nacional, loja_regiao, loja_cod_prazo,
            loja_cadastro_em, COALESCE(loja_erp_erro,'') AS loja_erp_erro, COALESCE(codigo_erp,'') AS codigo_erp,
            COALESCE(loja_status,'') AS loja_status, COALESCE(loja_criar_erp,0) AS loja_criar_erp
       FROM clientes
      WHERE COALESCE(loja_status,'') IN ('pendente','aprovado')
        AND COALESCE(origem,'') IN ('loja','rep')
      ORDER BY (loja_status='pendente') DESC, loja_cadastro_em DESC`
  ).all();
  return c.json(results);
});
clientes.get("/pendentes-loja-contagem", async (c) => {
  const g = await exigirFuncao(c, "clientes.aprovar"); if ("erro" in g) return g.erro;
  const r = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM clientes WHERE COALESCE(loja_status,'')='pendente' AND COALESCE(origem,'') IN ('loja','rep')").first<{ n: number }>();
  return c.json({ n: Number(r?.n || 0) });
});
clientes.get("/prazos-erp", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT codigo, descricao, juros FROM erp_prazos ORDER BY CAST(codigo AS INTEGER), codigo"
  ).all();
  return c.json(results);
});

// Identidade (razão social, fantasia, código, CNPJ) por ID do cadastro: só leitura, para telas que só têm id + nome.
clientes.get("/identidades", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "nao_logado" }, 401);
  const { results } = await c.env.DB.prepare("SELECT id, razao_social, fantasia, codigo_erp, cnpj FROM clientes")
    .all<{ id: string; razao_social: string | null; fantasia: string | null; codigo_erp: string | null; cnpj: string | null }>();
  return c.json(results.map((r) => ({ id: r.id, cliente_razao: (r.razao_social || "").trim(), cliente_fantasia: fantasiaValida(r.fantasia), cliente_cod: (r.codigo_erp || "").trim(), cliente_doc: (r.cnpj || "").replace(/\D/g, "") })));
});

// Busca de cliente pro link de acesso — varre TODOS os clientes (sem esconder nomes
// internos, ao contrário da lista do CRM) por nome, CNPJ ou cidade.
clientes.get("/buscar-loja", async (c) => {
  const g = await exigirFuncao(c, "clientes.aprovar"); if ("erro" in g) return g.erro;
  const qRaw = String(c.req.query("q") || "").trim();
  if (qRaw.length < 2) return c.json([]);
  // Busca IGNORANDO ACENTO: tira os acentos da pesquisa (JS) e da coluna (SQL, via REPLACEs),
  // pra "omega" achar "Ômega", "sao" achar "São" etc.
  const semAcentoStr = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");
  const PARES: [string, string][] = [["á", "a"], ["à", "a"], ["â", "a"], ["ã", "a"], ["é", "e"], ["ê", "e"], ["í", "i"], ["ó", "o"], ["ô", "o"], ["õ", "o"], ["ú", "u"], ["ü", "u"], ["ç", "c"], ["Á", "A"], ["À", "A"], ["Â", "A"], ["Ã", "A"], ["É", "E"], ["Ê", "E"], ["Í", "I"], ["Ó", "O"], ["Ô", "O"], ["Õ", "O"], ["Ú", "U"], ["Ü", "U"], ["Ç", "C"]];
  const semAcentoSql = (col: string) => PARES.reduce((e, [de, para]) => `REPLACE(${e},'${de}','${para}')`, col);
  const like = "%" + semAcentoStr(qRaw).replace(/[%_]/g, " ") + "%";
  const dig = qRaw.replace(/\D/g, "");
  const temDig = dig.length >= 3;
  const sql =
    `SELECT id, nome, razao_social, fantasia, codigo_erp, cnpj, cidade, uf, whatsapp, contato, email, representante, loja_regiao, loja_prazos, loja_cod_prazo
       FROM clientes
      WHERE ${semAcentoSql("nome")} LIKE ? COLLATE NOCASE OR ${semAcentoSql("COALESCE(cidade,'')")} LIKE ? COLLATE NOCASE
         OR ${semAcentoSql("COALESCE(razao_social,'')")} LIKE ? COLLATE NOCASE OR ${semAcentoSql("COALESCE(fantasia,'')")} LIKE ? COLLATE NOCASE OR COALESCE(codigo_erp,'') = ?` +
    (temDig ? " OR REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-',''),' ','') LIKE ?" : "") +
    " ORDER BY nome LIMIT 15";
  const binds = temDig ? [like, like, like, like, qRaw, "%" + dig + "%"] : [like, like, like, like, qRaw];
  const { results } = await c.env.DB.prepare(sql).bind(...binds).all();
  return c.json(results);
});
// Formas de pagamento que o cliente enxerga no catálogo (marcadas pela Big). Vazio = só a forma única do cadastro, se houver.
clientes.post("/:id/prazos-loja", async (c) => {
  const g = await exigirFuncao(c, "clientes.aprovar"); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const b = await c.req.json<{ prazos?: string[] }>().catch(() => ({} as { prazos?: string[] }));
  const validos = new Set(((await c.env.DB.prepare("SELECT codigo FROM erp_prazos").all<{ codigo: string }>()).results || []).map((r) => String(r.codigo).trim()));
  const lista = [...new Set((Array.isArray(b.prazos) ? b.prazos : []).map((x) => String(x).trim()).filter((x) => validos.has(x)))];
  const r = await c.env.DB.prepare("UPDATE clientes SET loja_prazos=?, loja_cod_prazo=? WHERE id=?").bind(lista.join(",") || null, lista[0] || null, id).run();
  if (!r.meta.changes) return c.json({ error: "cliente_nao_encontrado" }, 404);
  return c.json({ ok: true, prazos: lista });
});
clientes.get("/loja-config", async (c) => {
  const g = await exigirFuncao(c, "clientes.aprovar"); if ("erro" in g) return g.erro;
  const f = await c.env.DB.prepare("SELECT valor FROM config WHERE chave='loja_criar_clientes'").first<{ valor: string | null }>();
  return c.json({ criar_clientes: String(f?.valor || "") === "1" });
});

// FICHA 360: dados do cliente + histórico de pedidos (não-reposição) + KPIs.
// ETAPA 6 — CARTEIRAS (vendedor interno). Registrados ANTES de "/:id" pra não serem capturados.
// Usuários que PODEM ser vendedor interno: admin OU com a função 'vendedor.interno'.
async function vendedorElegivel(env: Env, usuarioId: string): Promise<boolean> {
  if (!usuarioId) return false;
  const r = await env.DB.prepare(
    "SELECT 1 FROM usuarios u WHERE u.id=? AND (COALESCE(u.admin,0)=1 OR EXISTS (SELECT 1 FROM usuario_permissoes p WHERE p.usuario_id=u.id AND p.permissao='vendedor.interno')) LIMIT 1"
  ).bind(usuarioId).first().catch(() => null);
  return !!r;
}
// Lista os vendedores internos elegíveis (pro seletor no cadastro e na atribuição em lote).
clientes.get("/vendedores-internos", async (c) => {
  const g = await exigirFuncao(c, "clientes.aprovar"); if ("erro" in g) return g.erro;
  const { results } = await c.env.DB.prepare(
    "SELECT u.id, u.nome FROM usuarios u WHERE COALESCE(u.admin,0)=1 OR EXISTS (SELECT 1 FROM usuario_permissoes p WHERE p.usuario_id=u.id AND p.permissao='vendedor.interno') ORDER BY u.nome"
  ).all<{ id: string; nome: string }>().catch(() => ({ results: [] as { id: string; nome: string }[] }));
  return c.json(results || []);
});
// Histórico de alterações da carteira de UM cliente.
clientes.get("/:id/vendedor-hist", async (c) => {
  const g = await exigirFuncao(c, "clientes.aprovar"); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const umap = await mapaUsuarios(c.env);
  const { results } = await c.env.DB.prepare(
    "SELECT de, para, por, por_nome, criado_em FROM cliente_vendedor_hist WHERE cliente_id=? ORDER BY criado_em DESC, rowid DESC LIMIT 50"
  ).bind(id).all<{ de: string | null; para: string | null; por: string | null; por_nome: string | null; criado_em: string }>().catch(() => ({ results: [] as { de: string | null; para: string | null; por: string | null; por_nome: string | null; criado_em: string }[] }));
  const nome = (x: string | null) => x ? (umap.get(x) || "(removido)") : "—";
  return c.json((results || []).map((r) => ({ ...r, de_nome: nome(r.de), para_nome: nome(r.para), quando: r.criado_em })));
});
// Define/limpa o vendedor interno de UM cliente (vínculo pelo ID real do cliente).
clientes.post("/:id/vendedor", async (c) => {
  const g = await exigirFuncao(c, "clientes.aprovar"); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const b = await c.req.json().catch(() => ({})) as { usuario_id?: string | null };
  const novo = String(b.usuario_id || "").trim() || null;
  if (novo && !(await vendedorElegivel(c.env, novo))) return c.json({ error: "vendedor_invalido" }, 400);
  const cli = await c.env.DB.prepare("SELECT COALESCE(vendedor_interno,'') AS atual FROM clientes WHERE id=? LIMIT 1").bind(id).first<{ atual: string }>();
  if (!cli) return c.json({ error: "cliente_nao_encontrado" }, 404);
  const atual = cli.atual || null;
  if (atual === novo) return c.json({ ok: true, inalterado: true });
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE clientes SET vendedor_interno=? WHERE id=?").bind(novo, id),
    c.env.DB.prepare("INSERT INTO cliente_vendedor_hist (id, cliente_id, de, para, por, por_nome) VALUES (?,?,?,?,?,?)").bind(uid(), id, atual, novo, g.u.id, g.u.nome),
  ]);
  return c.json({ ok: true });
});
// Atribui VÁRIOS clientes ao mesmo vendedor (ou limpa) de uma vez.
clientes.post("/vendedor-lote", async (c) => {
  const g = await exigirFuncao(c, "clientes.aprovar"); if ("erro" in g) return g.erro;
  const b = await c.req.json().catch(() => ({})) as { ids?: string[]; usuario_id?: string | null };
  const ids = Array.isArray(b.ids) ? b.ids.map((x) => String(x || "").trim()).filter(Boolean) : [];
  const novo = String(b.usuario_id || "").trim() || null;
  if (!ids.length) return c.json({ error: "sem_clientes" }, 400);
  if (novo && !(await vendedorElegivel(c.env, novo))) return c.json({ error: "vendedor_invalido" }, 400);
  let mudados = 0;
  for (let i = 0; i < ids.length; i += 40) {
    const lote = ids.slice(i, i + 40); const ph = lote.map(() => "?").join(",");
    const atuais = (await c.env.DB.prepare(`SELECT id, COALESCE(vendedor_interno,'') AS atual FROM clientes WHERE id IN (${ph})`).bind(...lote).all<{ id: string; atual: string }>().catch(() => ({ results: [] as { id: string; atual: string }[] }))).results || [];
    const stmts: D1PreparedStatement[] = [];
    for (const r of atuais) {
      const atual = r.atual || null;
      if (atual === novo) continue;
      stmts.push(c.env.DB.prepare("UPDATE clientes SET vendedor_interno=? WHERE id=?").bind(novo, r.id));
      stmts.push(c.env.DB.prepare("INSERT INTO cliente_vendedor_hist (id, cliente_id, de, para, por, por_nome) VALUES (?,?,?,?,?,?)").bind(uid(), r.id, atual, novo, g.u.id, g.u.nome));
      mudados++;
    }
    if (stmts.length) await c.env.DB.batch(stmts);
  }
  return c.json({ ok: true, mudados });
});

// LINK do catálogo do cliente (modo pedido), já com o código do REPRESENTANTE responsável (o cliente fica vinculado a ele).
// Sem representante responsável (vendedor interno/inativo) → link simples da loja. Só leitura; não revela CNPJ nem senha.
clientes.get("/:id/link-catalogo", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "nao_logado" }, 401);
  const cli = await c.env.DB.prepare("SELECT id, COALESCE(rep_codigo,'') AS rep_codigo, COALESCE(representante,'') AS representante FROM clientes WHERE id=? LIMIT 1")
    .bind(c.req.param("id")).first<{ id: string; rep_codigo: string; representante: string }>();
  if (!cli) return c.json({ error: "cliente_nao_encontrado" }, 404);
  const rep = await repResponsavel(c.env, cli.rep_codigo, cli.representante);
  const cod = rep ? await linkCodigoDoRep(c.env, rep.id).catch(() => "") : "";
  return c.json({ ok: true, link: "https://pedidos.bigtricot.com.br/" + (cod ? "?r=" + encodeURIComponent(cod) + "&m=pedido" : ""), rep_nome: rep?.nome || "" });
});

clientes.get("/:id", async (c) => {
  const id = c.req.param("id");
  const cli = await c.env.DB.prepare(
    "SELECT id, nome, contato, whatsapp, email, cidade, uf, cnpj, representante, instagram, observacao, bloqueado, nascimento, ultima_compra, ultimo_faturamento, razao_social, fantasia, cnpj_situacao, cnpj_checado_em, vendedor_interno, created_at FROM clientes WHERE id = ?"
  ).bind(id).first<ClienteRow>();
  if (!cli) return c.json({ error: "cliente não encontrado" }, 404);
  return c.json(await fichaDoCliente(c.env, cli));
});

// CRIA/ATUALIZA. Sem id, procura por nome (mantém 1 registro por cliente).
// Importação em lote (planilha). Cria/atualiza clientes casando por CNPJ (dígitos) ou nome,
// garante o representante e vincula todos os clientes a ele.
clientes.post("/importar", async (c) => {
  const b = await c.req.json<{ representante?: string; clientes?: Partial<ClienteRow>[] }>().catch(() => ({}) as { representante?: string; clientes?: Partial<ClienteRow>[] });
  const rep = String(b.representante ?? "").trim();
  const lista = Array.isArray(b.clientes) ? b.clientes : [];
  if (!lista.length) return c.json({ error: "planilha vazia ou não reconhecida" }, 400);
  if (rep) {
    const ex = await c.env.DB.prepare("SELECT id FROM representantes WHERE nome = ? LIMIT 1").bind(rep).first<{ id: string }>().catch(() => null);
    if (!ex) await c.env.DB.prepare("INSERT INTO representantes (id, nome, ativo) VALUES (?, ?, 1)").bind(crypto.randomUUID(), rep).run();
  }
  let criados = 0, atualizados = 0, ignorados = 0;
  for (const r of lista) {
    const nome = String(r.nome ?? "").trim();
    if (!nome) { ignorados++; continue; }
    const cnpjDig = String(r.cnpj ?? "").replace(/\D/g, "");
    let ex: { id: string } | null = null;
    if (cnpjDig.length >= 11) ex = await c.env.DB.prepare("SELECT id FROM clientes WHERE REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-','') = ? LIMIT 1").bind(cnpjDig).first<{ id: string }>().catch(() => null);
    if (!ex) ex = await c.env.DB.prepare("SELECT id FROM clientes WHERE nome = ? LIMIT 1").bind(nome).first<{ id: string }>().catch(() => null);
    const id = ex?.id || crypto.randomUUID();
    const repFinal = rep || String(r.representante ?? "").trim() || null;
    await c.env.DB.prepare(
      `INSERT INTO clientes (id, nome, whatsapp, email, cidade, uf, cnpj, representante, observacao, ultima_compra, ultimo_faturamento)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         whatsapp = COALESCE(NULLIF(excluded.whatsapp,''), clientes.whatsapp),
         email = COALESCE(NULLIF(excluded.email,''), clientes.email),
         cidade = COALESCE(NULLIF(excluded.cidade,''), clientes.cidade),
         uf = COALESCE(NULLIF(excluded.uf,''), clientes.uf),
         cnpj = COALESCE(NULLIF(excluded.cnpj,''), clientes.cnpj),
         representante = COALESCE(NULLIF(clientes.representante,''), NULLIF(excluded.representante,'')),
         observacao = COALESCE(NULLIF(excluded.observacao,''), clientes.observacao),
         ultima_compra = COALESCE(NULLIF(excluded.ultima_compra,''), clientes.ultima_compra),
         ultimo_faturamento = COALESCE(NULLIF(excluded.ultimo_faturamento,''), clientes.ultimo_faturamento)`
    ).bind(id, nome, str(r.whatsapp), str(r.email), str(r.cidade), str(r.uf), str(r.cnpj), repFinal, str(r.observacao), str((r as { ultima_compra?: string }).ultima_compra), str((r as { ultimo_faturamento?: string }).ultimo_faturamento)).run();
    if (ex) atualizados++; else { criados++; await garantirParceiroPendente(c.env, id).catch(() => {}); }
  }
  return c.json({ ok: true, criados, atualizados, ignorados });
});

// RESTAURA os representantes pelos PEDIDOS: usa o vendedor real dos pedidos (nome curto: "Augusto",
// "Anderson"…) como representante do cliente. Só mexe em quem está SEM representante ou com um nome
// "de ERP" (LTDA / REPRESENTAÇÕES / muito comprido) — não toca em quem você definiu à mão com nome curto.
// Serve pra desfazer a bagunça de uma importação que trouxe os nomes compridos do ERP.
clientes.post("/restaurar-representantes", async (c) => {
  const vmap = await ultimoVendedorPorCliente(c.env);
  const { results } = await c.env.DB.prepare("SELECT id, nome, representante FROM clientes").all<{ id: string; nome: string; representante: string | null }>().catch(() => ({ results: [] as { id: string; nome: string; representante: string | null }[] }));
  const ehNomeErp = (s: string) => { const u = s.toUpperCase(); return u.length > 24 || /\b(LTDA|EIRELI|REPRESENTA|COMERCIAL|COM\.|ASSESSORIA|ME\b|S\/?A)\b/.test(u); };
  let corrigidos = 0;
  for (const cli of (results || [])) {
    const v = vmap.get(cli.nome);
    if (!v) continue;                                   // sem vendedor nos pedidos: não tem como restaurar
    const atual = String(cli.representante ?? "").trim();
    if (atual && atual === v) continue;                  // já está certo
    if (atual && !ehNomeErp(atual)) continue;            // tem um nome curto (provável manual): preserva
    await c.env.DB.prepare("UPDATE clientes SET representante=? WHERE id=?").bind(v, cli.id).run().catch(() => {});
    corrigidos++;
  }
  return c.json({ ok: true, corrigidos });
});

// Marca uma lista de clientes como PROSPECTADOS hoje (chamado quando você cria a campanha de
// reativação a partir da seleção). Fica visível na lista com a data, pra não prospectar de novo.
clientes.post("/marcar-prospectados", async (c) => {
  const b = await c.req.json<{ ids?: string[] }>().catch(() => ({} as { ids?: string[] }));
  const ids = (Array.isArray(b.ids) ? b.ids : []).map((x) => String(x)).filter(Boolean).slice(0, 5000);
  if (!ids.length) return c.json({ ok: true, marcados: 0 });
  let marcados = 0;
  for (let i = 0; i < ids.length; i += 100) {
    const lote = ids.slice(i, i + 100);
    const ph = lote.map(() => "?").join(",");
    const r = await c.env.DB.prepare(`UPDATE clientes SET prospectado_em=datetime('now') WHERE id IN (${ph})`).bind(...lote).run().catch(() => null);
    marcados += Number((r as { meta?: { changes?: number } })?.meta?.changes ?? 0);
  }
  return c.json({ ok: true, marcados });
});

clientes.post("/", async (c) => {
  const b = await c.req.json<Partial<ClienteRow>>().catch(() => ({}) as Partial<ClienteRow>);
  const nome = (b.nome || "").trim();
  if (!nome) return c.json({ error: "nome é obrigatório" }, 400);
  let id = b.id;
  if (!id) {
    const ex = await c.env.DB.prepare("SELECT id FROM clientes WHERE nome = ?").bind(nome).first<{ id: string }>();
    id = ex?.id || crypto.randomUUID();
  }
  // EDITAR um cliente que já existe exige a função "clientes.editar" (só Master até marcarem outros) e fica no histórico. Cadastro novo segue como era.
  const antes = await c.env.DB.prepare("SELECT * FROM clientes WHERE id=?").bind(id).first<Record<string, unknown>>();
  if (antes) {
    const pf = await perfilDoCliente(c);
    if (!pf) return c.json({ error: "nao_autenticado", relogar: true }, 401);
    if (!pf.p.editar) return c.json({ error: "sem_permissao", chave: "clientes.editar" }, 403);
    await registrarAlteracoes(c.env, id, antes, b as Record<string, unknown>, pf.u);
  }
  const bloqueado = b.bloqueado === true || b.bloqueado === 1 ? 1 : 0;
  const lojaRegiaoIn = String((b as { loja_regiao?: string }).loja_regiao || "").trim().toLowerCase();
  const lojaRegiao = lojaRegiaoIn === "sul" || lojaRegiaoIn === "norte" ? lojaRegiaoIn : null;
  await c.env.DB.prepare(
    `INSERT INTO clientes (id, nome, contato, whatsapp, email, cidade, uf, cnpj, representante, instagram, observacao, bloqueado, nascimento, loja_regiao)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET nome=excluded.nome, contato=excluded.contato, whatsapp=excluded.whatsapp,
       email=excluded.email, cidade=excluded.cidade, uf=excluded.uf, cnpj=excluded.cnpj,
       representante=excluded.representante, instagram=excluded.instagram, observacao=excluded.observacao, bloqueado=excluded.bloqueado, nascimento=excluded.nascimento, loja_regiao=excluded.loja_regiao`
  )
    .bind(id, nome, str(b.contato), str(b.whatsapp), str(b.email), str(b.cidade), str(b.uf), str(b.cnpj), str(b.representante), str(b.instagram), str(b.observacao), bloqueado, str((b as { nascimento?: string }).nascimento), lojaRegiao)
    .run();
  // Bloqueado pela ficha: encerra quem estiver conectado no catálogo com esse CNPJ.
  if (bloqueado) await c.env.DB.prepare("DELETE FROM loja_sessoes WHERE tipo='cliente' AND LTRIM(ref,'0') = (SELECT LTRIM(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-',''),' ',''),'0') FROM clientes WHERE id=?)").bind(id).run().catch(() => {});
  // Cliente novo/atualizado na base → garante uma loja parceira PENDENTE pra aprovação.
  await garantirParceiroPendente(c.env, id).catch(() => {});
  return c.json({ id, nome });
});

// Aprova o cadastro: define região de preço + prazo e LIBERA a ponte pra criar no Syntech.
clientes.post("/:id/aprovar-loja", async (c) => {
  const g = await exigirFuncao(c, "clientes.aprovar"); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const b = await c.req.json<{ regiao?: string; cod_prazo?: string }>().catch(() => ({} as { regiao?: string; cod_prazo?: string }));
  const regiao = String(b.regiao || "").toLowerCase() === "norte" ? "norte" : "sul";
  const codPrazo = String(b.cod_prazo || "").trim() || null;
  const ex = await c.env.DB.prepare("SELECT id, COALESCE(codigo_erp,'') AS codigo_erp FROM clientes WHERE id=?")
    .bind(id).first<{ id: string; codigo_erp: string }>();
  if (!ex) return c.json({ error: "nao_encontrado" }, 404);
  // Se o cliente já tem código no Syntech, não precisa recriar (loja_criar_erp=0).
  const criar = ex.codigo_erp ? 0 : 1;
  await c.env.DB.prepare(
    "UPDATE clientes SET loja_status='aprovado', loja_regiao=?, loja_cod_prazo=?, loja_criar_erp=?, loja_erp_erro=NULL WHERE id=?"
  ).bind(regiao, codPrazo, criar, id).run();
  return c.json({ ok: true, criar_no_erp: criar === 1 });
});

// Recusa o cadastro (não cria no Syntech).
clientes.post("/:id/recusar-loja", async (c) => {
  const g = await exigirFuncao(c, "clientes.aprovar"); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  await c.env.DB.prepare("UPDATE clientes SET loja_status='recusado', loja_criar_erp=0 WHERE id=?").bind(id).run();
  return c.json({ ok: true });
});

// Liga/desliga a criação automática do cliente no Syntech (trava de segurança da ponte).
clientes.post("/loja-config", async (c) => {
  const g = await exigirFuncao(c, "clientes.aprovar"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ criar_clientes?: boolean }>().catch(() => ({} as { criar_clientes?: boolean }));
  const v = b.criar_clientes ? "1" : "0";
  await c.env.DB.prepare(
    "INSERT INTO config (chave, valor, atualizado_em) VALUES ('loja_criar_clientes', ?, datetime('now')) " +
    "ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')"
  ).bind(v).run();
  return c.json({ ok: true, criar_clientes: v === "1" });
});

// Gera (ou renova) o LINK de acesso à loja pra um cliente — o gestor envia e o cliente
// cria a senha dele ao abrir. Aceita {id} (cadastro da fila) ou {cnpj} (cliente existente).
clientes.post("/gerar-acesso-loja", async (c) => {
  const g = await exigirFuncao(c, "clientes.aprovar"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ id?: string; cnpj?: string; regiao?: string; cod_prazo?: string }>().catch(() => ({} as { id?: string; cnpj?: string; regiao?: string; cod_prazo?: string }));
  const id = String(b.id || "").trim();
  const cnpjDig = String(b.cnpj || "").replace(/\D+/g, "");
  const regiao = String(b.regiao || "").toLowerCase() === "norte" ? "norte" : "sul";
  const codPrazo = String(b.cod_prazo || "").trim() || null;
  let cli: { id: string; nome: string | null; senha_hash: string | null } | null = null;
  if (id) {
    cli = await c.env.DB.prepare("SELECT id, nome, senha_hash FROM clientes WHERE id=?").bind(id).first();
  } else if (cnpjDig.length >= 11) {
    cli = await c.env.DB.prepare(
      "SELECT id, nome, senha_hash FROM clientes WHERE REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-',''),' ','') = ? LIMIT 1"
    ).bind(cnpjDig).first();
  } else {
    return c.json({ error: "informe_id_ou_cnpj" }, 400);
  }
  if (!cli) return c.json({ error: "cliente_nao_encontrado", msg: "Não achei esse cliente. Confira o CNPJ." }, 404);
  const token = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "").slice(0, 8);
  // Gerar o link = o gestor confirma que é cliente nosso → grava região + prazo e já LIBERA
  // (vê preços). Não mexe no loja_criar_erp (não cria no Syntech aqui). 'recusado' não reativa.
  await c.env.DB.prepare(
    "UPDATE clientes SET acesso_token=?, acesso_token_em=datetime('now'), loja_regiao=?, loja_cod_prazo=?, loja_status=CASE WHEN COALESCE(loja_status,'') <> 'recusado' THEN 'aprovado' ELSE loja_status END WHERE id=?"
  ).bind(token, regiao, codPrazo, cli.id).run();
  const origin = new URL(c.req.url).origin;
  const link = `${origin}/api/integracao/loja?acesso=${token}`;
  return c.json({ ok: true, nome: cli.nome || "", link, tem_senha: !!cli.senha_hash });
});

// Gera o link de acesso de um REPRESENTANTE (ele abre e cria a senha dele). Login do rep = e-mail.
clientes.post("/gerar-acesso-rep", async (c) => {
  const g = await exigirFuncao(c, "clientes.aprovar"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ id?: string }>().catch(() => ({} as { id?: string }));
  const id = String(b.id || "").trim();
  if (!id) return c.json({ error: "informe_id" }, 400);
  const rep = await c.env.DB.prepare("SELECT id, nome, email, senha_hash FROM representantes WHERE id=?").bind(id).first<{ id: string; nome: string; email: string | null; senha_hash: string | null }>();
  if (!rep) return c.json({ error: "rep_nao_encontrado", msg: "Representante não encontrado." }, 200);
  if (!String(rep.email || "").trim()) return c.json({ error: "sem_email", msg: "Esse representante não tem e-mail no cadastro — e o e-mail é o login dele. Cadastre o e-mail do rep (nas Guias do Syntech) e tente de novo." }, 200);
  // Código curto (10 caracteres, sem letras/números ambíguos: 0/O, 1/l/I) — vira o link bonito /r/CODIGO.
  const alfabeto = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const aleat = new Uint8Array(10); crypto.getRandomValues(aleat);
  let token = ""; for (const n of aleat) token += alfabeto[n % alfabeto.length];
  await c.env.DB.prepare("UPDATE representantes SET acesso_token=?, acesso_token_em=datetime('now') WHERE id=?").bind(token, id).run();
  // Link curto e com domínio da loja. Usa ?c=CODIGO (query) em vez de /CODIGO no
  // caminho, pra funcionar só com o index.html da pasta /r/ (sem depender do .htaccess).
  const link = `https://vendas.bigtricot.com.br/r/?c=${token}`;
  return c.json({ ok: true, nome: rep.nome, email: rep.email || "", link, tem_senha: !!rep.senha_hash });
});

// A BIG CRIA A SENHA DO CLIENTE direto (mais seguro que mandar o cliente criar sozinho): o
// cliente se cadastra, a Big recebe e cadastra a senha por ele aqui. Aceita {id} ou {cnpj}.
// Grava região/prazo (como o link faz) e já LIBERA (loja_status='aprovado', exceto 'recusado').
clientes.post("/definir-senha-loja", async (c) => {
  const g = await exigirFuncao(c, "clientes.aprovar"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ id?: string; cnpj?: string; senha?: string; regiao?: string; cod_prazo?: string }>().catch(() => ({} as { id?: string; cnpj?: string; senha?: string; regiao?: string; cod_prazo?: string }));
  const id = String(b.id || "").trim();
  const cnpjDig = String(b.cnpj || "").replace(/\D+/g, "");
  const senha = String(b.senha || "");
  if (senha.length < 8) return c.json({ error: "senha_curta", msg: "A senha precisa ter pelo menos 8 caracteres." }, 400);
  const regiao = String(b.regiao || "").toLowerCase() === "norte" ? "norte" : "sul";
  const codPrazo = String(b.cod_prazo || "").trim() || null;
  let cli: { id: string; nome: string | null } | null = null;
  if (id) cli = await c.env.DB.prepare("SELECT id, nome FROM clientes WHERE id=?").bind(id).first();
  else if (cnpjDig.length >= 11) cli = await c.env.DB.prepare("SELECT id, nome FROM clientes WHERE REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-',''),' ','') = ? LIMIT 1").bind(cnpjDig).first();
  else return c.json({ error: "informe_id_ou_cnpj" }, 400);
  if (!cli) return c.json({ error: "cliente_nao_encontrado", msg: "Não achei esse cliente. Confira o CNPJ." }, 404);
  const hash = await hashSenha(senha);
  await c.env.DB.prepare(
    "UPDATE clientes SET senha_hash=?, senha_atualizada_em=datetime('now'), loja_regiao=?, loja_cod_prazo=?, loja_status=CASE WHEN COALESCE(loja_status,'') <> 'recusado' THEN 'aprovado' ELSE loja_status END WHERE id=?"
  ).bind(hash, regiao, codPrazo, cli.id).run();
  return c.json({ ok: true, nome: cli.nome || "" });
});

// A BIG CRIA A SENHA DO REPRESENTANTE direto. Login do rep = e-mail, então exige e-mail no cadastro.
clientes.post("/definir-senha-rep", async (c) => {
  const g = await exigirFuncao(c, "clientes.aprovar"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ id?: string; senha?: string }>().catch(() => ({} as { id?: string; senha?: string }));
  const id = String(b.id || "").trim();
  const senha = String(b.senha || "");
  if (!id) return c.json({ error: "informe_id" }, 400);
  if (senha.length < 8) return c.json({ error: "senha_curta", msg: "A senha precisa ter pelo menos 8 caracteres." }, 400);
  const rep = await c.env.DB.prepare("SELECT id, nome, email FROM representantes WHERE id=?").bind(id).first<{ id: string; nome: string; email: string | null }>();
  if (!rep) return c.json({ error: "rep_nao_encontrado", msg: "Representante não encontrado." }, 200);
  if (!String(rep.email || "").trim()) return c.json({ error: "sem_email", msg: "Esse representante não tem e-mail no cadastro — e o e-mail é o login dele. Cadastre o e-mail do rep e tente de novo." }, 200);
  const hash = await hashSenha(senha);
  await c.env.DB.prepare("UPDATE representantes SET senha_hash=?, senha_atualizada_em=datetime('now') WHERE id=?").bind(hash, id).run();
  return c.json({ ok: true, nome: rep.nome, email: rep.email || "" });
});
