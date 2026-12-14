// SAÍDA DE ESTOQUE sem montar pedido (regra do André): na mesma janela da entrada. Quem não é administrador sai SÓ
// bipando a etiqueta; o administrador bipa ou digita. Cada etiqueta sai uma vez; o administrador pode desfazer.
// Nada escreve no estoque do Syntech: nasce um pedido de ajuste (canal='baixa', o mesmo caminho que já existia) que
// segura as peças, e o saldo de lá só baixa quando for faturado.
import { Hono } from "hono";
import type { Env } from "../index";
import { exigirFuncao } from "../permissoes";
import { jaExecutada, movimentarUmaVez } from "../mov-seguro";
import { codigoEtiqueta, numeroEtiqueta, lerEtiquetas } from "../reposicao-etiquetas";
import { consumoDosKits, FILTRO_RESERVA_ATIVA } from "../loja-estoque";
import { carregarCores } from "../cores-kit";

export const estoqueSaida = new Hono<{ Bindings: Env }>();

const FUNCAO = "reposicao.lancar_pronto"; // a mesma permissão de quem dá a entrada
const uid = () => crypto.randomUUID();
type Peca = { ref: string; cor: string; tamanho: string; qtd: number; nome: string };
const chave = (p: { ref: string; cor: string; tamanho: string }) => `${p.ref}|${p.cor}|${p.tamanho}`.toLowerCase();

/** Saldo do Syntech e quanto está reservado desta peça, agora. */
async function saldo(env: Env, p: { ref: string; cor: string; tamanho: string }) {
  const s = await env.DB.prepare("SELECT COALESCE(SUM(saldo),0) AS s FROM erp_estoque WHERE lower(ref)=lower(?) AND lower(COALESCE(cor,''))=lower(?) AND COALESCE(tamanho,'')=?")
    .bind(p.ref, p.cor, p.tamanho).first<{ s: number }>();
  const r = await env.DB.prepare(
    `SELECT COALESCE(SUM(rv.qtd),0) AS q FROM erp_reserva rv JOIN pedidos p ON p.id=rv.pedido_id
      WHERE lower(rv.ref)=lower(?) AND lower(COALESCE(rv.cor,''))=lower(?) AND COALESCE(rv.tamanho,'')=? AND ${FILTRO_RESERVA_ATIVA}`
  ).bind(p.ref, p.cor, p.tamanho).first<{ q: number }>();
  const total = Number(s?.s) || 0, reservado = Number(r?.q) || 0;
  return { total, reservado, livre: Math.max(0, total - reservado) };
}

const min = (v: unknown) => String(v ?? "").trim().toLowerCase();
type Base = { estoque: { ref: string; cor: string; t: string; saldo: number }[]; medidas: Map<string, string>; kits: Awaited<ReturnType<typeof consumoDosKits>> };
async function carregarBase(env: Env): Promise<Base> {
  const estoque = (await env.DB.prepare("SELECT ref, COALESCE(cor,'') AS cor, COALESCE(tamanho,'') AS t, COALESCE(saldo,0) AS saldo FROM erp_estoque").all<Base["estoque"][number]>()).results || [];
  const prods = (await env.DB.prepare("SELECT ref, tamanhos FROM erp_produtos WHERE COALESCE(tamanhos,'')<>''").all<{ ref: string; tamanhos: string }>()).results || [];
  const medidas = new Map<string, string>();
  for (const p of prods) {
    try { for (const x of JSON.parse(p.tamanhos) as { tamanho?: string; medida?: string }[]) if (x?.medida) medidas.set(min(p.ref) + "|" + min(x.tamanho), min(x.medida).replace(/×/g, "x").replace(/\s+/g, "")); } catch { /* sem medida */ }
  }
  return { estoque, medidas, kits: await consumoDosKits(env) };
}

/** Cor e tamanho escritos como no Syntech (a etiqueta guarda a cor em minúsculas, e o banco não casa "ê" com "Ê").
 *  Tamanho: o mesmo código; se não houver, o código da mesma medida; sem tamanho na receita, o único que existe. */
function comoNoSyntech(base: Base, ref: string, cor: string, tam: string): { ref: string; cor: string; tamanho: string } {
  const mesmas = base.estoque.filter((x) => min(x.ref) === min(ref) && min(x.cor) === min(cor));
  const medida = base.medidas.get(min(ref) + "|" + min(tam));
  const achou = mesmas.find((x) => min(x.t) === min(tam))
    || (medida ? mesmas.find((x) => base.medidas.get(min(ref) + "|" + min(x.t)) === medida) : undefined)
    || (!tam && mesmas.length === 1 ? mesmas[0] : undefined);
  return { ref: achou?.ref ?? mesmas[0]?.ref ?? ref, cor: achou?.cor ?? mesmas[0]?.cor ?? cor, tamanho: achou?.t ?? tam };
}

/** As peças físicas de UM item: kit = as peças da receita; almofada de Edição Limitada = a capa. */
function fisicasDe(base: Base, ref: string, cor: string, tam: string) {
  const receita = [...base.kits].find(([k]) => min(k) === min(ref))?.[1];
  const lista = receita?.length ? receita : [{ ref: /^ED\d.*A$/i.test(ref) ? ref.replace(/A$/i, "C") : ref, tam, qtd: 1 }];
  return lista.map((f) => ({ ...comoNoSyntech(base, f.ref, cor, f.tam), qtd: f.qtd }));
}

type Lida = { numero: number; codigo: string; modelo: string; cor: string; tamanho: string; pecas: Peca[] };
type Recusa = { erro: string };

/** Confere UMA etiqueta e diz quais peças físicas ela tira do estoque (kit = as peças da receita). */
async function lerParaSaida(env: Env, texto: string): Promise<Lida | Recusa> {
  const n = numeroEtiqueta(texto);
  if (n == null) return { erro: "Isso não é uma etiqueta de estoque (BT…)." };
  const cod = codigoEtiqueta(n);
  const e = (await lerEtiquetas(env, [n])).get(n);
  if (!e) return { erro: `Etiqueta ${cod} não encontrada.` };
  if (!e.usada_em) return { erro: `A etiqueta ${cod} ainda não deu entrada no estoque.` };
  if (await env.DB.prepare("SELECT 1 FROM estoque_saida_etiqueta WHERE numero=?").bind(n).first()) return { erro: `A etiqueta ${cod} já saiu do estoque.` };
  const noPedido = await env.DB.prepare("SELECT p.numero_erp FROM peca_codigo pc JOIN pedidos p ON p.id=pc.pedido_id AND COALESCE(p.status,'')<>'excluido' WHERE pc.etiqueta=? LIMIT 1").bind(n).first<{ numero_erp: string | null }>();
  if (noPedido) return { erro: `A etiqueta ${cod} já saiu no pedido ${noPedido.numero_erp || "?"}.` };
  const det = await env.DB.prepare("SELECT tipo, modelo FROM reposicao_etiquetas WHERE numero=?").bind(n).first<{ tipo: string; modelo: string }>();
  const modelo = det?.modelo || e.sku;
  const base = await carregarBase(env);
  if (det?.tipo === "kit" && ![...base.kits].some(([k, f]) => min(k) === min(e.sku) && f.length)) return { erro: `O kit ${e.sku} está sem a composição das peças. Avise o administrador.` };
  const pecas: Peca[] = fisicasDe(base, e.sku, e.cor, e.tamanho || "").map((f) => ({ ...f, nome: modelo }));
  return { numero: n, codigo: cod, modelo, cor: e.cor, tamanho: e.tamanho, pecas };
}

estoqueSaida.get("/etiqueta", async (c) => {
  const g = await exigirFuncao(c, FUNCAO); if ("erro" in g) return g.erro;
  const r = await lerParaSaida(c.env, c.req.query("codigo") || "");
  if ("erro" in r) return c.json({ ok: false, msg: r.erro });
  return c.json({ ok: true, codigo: r.codigo, modelo: r.modelo, cor: r.cor, tamanho: r.tamanho, pecas: r.pecas.length });
});

// GRADE (só administrador): quanto há livre de cada casa. No kit, quantos kits dá para montar com as peças livres.
estoqueSaida.post("/disponivel", async (c) => {
  const g = await exigirFuncao(c, FUNCAO); if ("erro" in g) return g.erro;
  if (!g.u.admin) return c.json({ error: "so_admin" }, 403);
  const b = await c.req.json<{ casas?: { ref: string; cor: string; tamanho: string }[] }>().catch(() => ({} as { casas?: never[] }));
  const base = await carregarBase(c.env);
  const { results } = await c.env.DB.prepare(
    `SELECT rv.ref, COALESCE(rv.cor,'') AS cor, COALESCE(rv.tamanho,'') AS t, rv.qtd AS q FROM erp_reserva rv JOIN pedidos p ON p.id=rv.pedido_id WHERE ${FILTRO_RESERVA_ATIVA}`
  ).all<{ ref: string; cor: string; t: string; q: number }>();
  const k = (ref: string, cor: string, t: string) => `${min(ref)}|${min(cor)}|${min(t)}`;
  const livre = new Map<string, number>();
  for (const x of base.estoque) livre.set(k(x.ref, x.cor, x.t), (livre.get(k(x.ref, x.cor, x.t)) || 0) + Number(x.saldo));
  for (const x of results || []) livre.set(k(x.ref, x.cor, x.t), (livre.get(k(x.ref, x.cor, x.t)) || 0) - Number(x.q));
  return c.json({ livres: (b.casas || []).slice(0, 600).map((casa) =>
    Math.max(0, Math.min(...fisicasDe(base, String(casa.ref), String(casa.cor), String(casa.tamanho || "")).map((f) => Math.floor((livre.get(k(f.ref, f.cor, f.tamanho)) || 0) / f.qtd))))) });
});

// DAR SAÍDA: etiquetas bipadas e/ou quantidades digitadas (só administrador). Vira UM pedido de ajuste.
estoqueSaida.post("/", async (c) => {
  const feita = await jaExecutada(c); if (feita) return feita;
  const g = await exigirFuncao(c, FUNCAO); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ etiquetas?: string[]; manual?: { ref?: string; cor?: string; tamanho?: string; qtd?: number; nome?: string }[]; motivo?: string }>().catch(() => ({} as Record<string, never>));
  const motivo = String(b.motivo ?? "").trim().slice(0, 200);
  const codigos = [...new Set((b.etiquetas || []).map((x) => String(x).trim().toUpperCase()).filter(Boolean))].slice(0, 200);
  const manual = (b.manual || []).filter((m) => Math.round(Number(m.qtd) || 0) > 0).slice(0, 200);
  if (!motivo) return c.json({ error: "motivo_obrigatorio", msg: "Escolha o motivo da saída." }, 400);
  if (manual.length && !g.u.admin) return c.json({ error: "so_admin", msg: "Só o administrador dá saída digitando. Bipe a etiqueta." }, 403);
  if (!codigos.length && !manual.length) return c.json({ error: "vazio", msg: "Bipe uma etiqueta para dar saída." }, 400);

  const linhas: (Peca & { numero: number | null })[] = [];
  const numeros: number[] = [];
  for (const cod of codigos) {
    const r = await lerParaSaida(c.env, cod);
    if ("erro" in r) return c.json({ error: "etiqueta", msg: r.erro }, 409);
    numeros.push(r.numero);
    for (const p of r.pecas) linhas.push({ ...p, numero: r.numero });
  }
  const base = manual.length ? await carregarBase(c.env) : null;
  const nomes = new Map<string, string>();
  if (base) for (const p of (await c.env.DB.prepare("SELECT ref, nome FROM erp_produtos").all<{ ref: string; nome: string | null }>()).results || []) nomes.set(min(p.ref), String(p.nome || p.ref));
  for (const m of manual) {
    const ref = String(m.ref ?? "").trim(), cor = String(m.cor ?? "").trim();
    if (!ref || !cor) return c.json({ error: "ref_cor", msg: "Peça digitada sem código ou cor." }, 400);
    const kit = [...base!.kits].some(([k, f]) => min(k) === min(ref) && f.length);
    const nome = String(m.nome ?? ref).trim();
    for (const f of fisicasDe(base!, ref, cor, String(m.tamanho ?? "").trim()))
      linhas.push({ ref: f.ref, cor: f.cor, tamanho: f.tamanho, qtd: f.qtd * Math.round(Number(m.qtd)), nome: kit ? `${nome} · ${nomes.get(min(f.ref)) || f.ref}` : nome, numero: null });
  }

  // soma por peça física e confere o que está livre
  const total = new Map<string, Peca>();
  for (const l of linhas) { const k = chave(l); const t = total.get(k); if (t) t.qtd += l.qtd; else total.set(k, { ref: l.ref, cor: l.cor, tamanho: l.tamanho, qtd: l.qtd, nome: l.nome }); }
  const pecas: (Peca & { antes: number })[] = [];
  for (const p of total.values()) {
    const s = await saldo(c.env, p);
    if (p.qtd > s.livre) return c.json({ error: "sem_estoque", msg: `${p.nome} ${p.cor.toUpperCase()} (${p.ref}): o Syntech tem ${s.total}, ${s.reservado} reservada(s). Só dá para sair ${s.livre}.` }, 409);
    pecas.push({ ...p, antes: s.total });
  }

  const ler = async (k: string) => String((await c.env.DB.prepare("SELECT valor FROM config WHERE chave=?").bind(k).first<{ valor: string | null }>())?.valor ?? "").trim();
  const doc = (await ler("baixa_cliente_doc")).replace(/\D/g, "");
  if (doc.length < 11) return c.json({ error: "sem_cliente", msg: "O cliente de ajuste de estoque não está configurado." }, 409);
  const cliente = (await ler("baixa_cliente_nome")) || "AJUSTE DE ESTOQUE";
  let cores: Awaited<ReturnType<typeof carregarCores>> | null = null;
  try { cores = await carregarCores(c.env); } catch { /* o código da cor é resolvido no envio */ }

  const pedidoId = uid(), numero = "BX-" + pedidoId.slice(0, 6).toUpperCase();
  const db = c.env.DB;
  const stmts: D1PreparedStatement[] = [db.prepare(
    // reposicao=1 = "não é venda": não entra nos relatórios nem na produção
    `INSERT INTO pedidos (id, numero_erp, canal, cliente_nome, cliente_cnpj, tipo, reposicao, data_pedido, observacao, status, bloqueado, erp_sync_status, erp_liberado)
     VALUES (?, ?, 'baixa', ?, ?, 'baixa', 1, date('now'), ?, 'novo', 0, 'pendente', 1)`
  ).bind(pedidoId, numero, cliente, doc, `Saída de estoque — ${motivo} (por ${g.u.nome})`)];
  for (const p of pecas) {
    stmts.push(db.prepare(
      `INSERT INTO pedido_itens (id, pedido_id, produto, ref, cor_grade, cod_cor, tamanho, erp_tamanho, qtd, parte, kit, valor_unit)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'baixa', 0, 0)`
    ).bind(uid(), pedidoId, p.nome, p.ref, p.cor, cores ? cores.codigo(p.ref, p.cor) : null, p.tamanho || null, p.tamanho || null, p.qtd));
    // reserva CONDICIONAL: só grava se ainda couber (duas pessoas na última peça)
    stmts.push(db.prepare(
      `INSERT INTO erp_reserva (id, pedido_id, ref, cor, tamanho, qtd, baixa_saldo_ref)
       SELECT ?,?,?,?,?,?,?
        WHERE ? <= (
          (SELECT COALESCE(SUM(saldo),0) FROM erp_estoque WHERE lower(ref)=lower(?) AND lower(COALESCE(cor,''))=lower(?) AND COALESCE(tamanho,'')=?)
          - (SELECT COALESCE(SUM(rv.qtd),0) FROM erp_reserva rv JOIN pedidos p ON p.id=rv.pedido_id
              WHERE lower(rv.ref)=lower(?) AND lower(COALESCE(rv.cor,''))=lower(?) AND COALESCE(rv.tamanho,'')=? AND rv.pedido_id<>? AND ${FILTRO_RESERVA_ATIVA}))`
    ).bind(uid(), pedidoId, p.ref, p.cor, p.tamanho || null, p.qtd, p.antes, p.qtd, p.ref, p.cor, p.tamanho, p.ref, p.cor, p.tamanho, pedidoId));
  }
  for (const l of linhas) stmts.push(db.prepare(
    "INSERT INTO estoque_saida (id, pedido_id, numero, ref, cor, tamanho, qtd, modelo, motivo, por, por_nome) VALUES (?,?,?,?,?,?,?,?,?,?,?)"
  ).bind(uid(), pedidoId, l.numero, l.ref, l.cor, l.tamanho, l.qtd, l.nome, motivo, g.u.id, g.u.nome));
  for (const n of numeros) stmts.push(db.prepare("INSERT INTO estoque_saida_etiqueta (numero, pedido_id) VALUES (?,?)").bind(n, pedidoId));

  const qtd = pecas.reduce((s, p) => s + p.qtd, 0);
  const resposta = { ok: true, numero, pecas: qtd };
  return movimentarUmaVez(c, { codigos, manual, motivo }, stmts, resposta, async () => {
    const got = await db.prepare("SELECT COALESCE(SUM(qtd),0) AS q FROM erp_reserva WHERE pedido_id=?").bind(pedidoId).first<{ q: number }>();
    if ((Number(got?.q) || 0) >= qtd) return;
    await db.batch(["erp_reserva", "pedido_itens", "estoque_saida", "estoque_saida_etiqueta"].map((t) => db.prepare(`DELETE FROM ${t} WHERE pedido_id=?`).bind(pedidoId))
      .concat(db.prepare("DELETE FROM pedidos WHERE id=?").bind(pedidoId)));
    return c.json({ error: "sem_estoque", msg: "Uma dessas peças acabou de ser reservada em outro pedido. Tente de novo." }, 409);
  });
});

type Linha = { id: string; pedido_id: string; numero: number | null; ref: string; cor: string; tamanho: string; qtd: number; modelo: string | null; motivo: string; por_nome: string | null; criado_em: string; desfeita_em: string | null };
type Ped = { sync: string; erp_numero: number | null; presas: number };
const lerPedido = (env: Env, id: string) => env.DB.prepare(
  "SELECT COALESCE(erp_sync_status,'pendente') AS sync, erp_numero, (SELECT COUNT(*) FROM erp_reserva r WHERE r.pedido_id=pedidos.id) AS presas FROM pedidos WHERE id=?"
).bind(id).first<Ped>();

// Últimas saídas (uma linha por etiqueta ou por peça digitada).
estoqueSaida.get("/recentes", async (c) => {
  const g = await exigirFuncao(c, FUNCAO); if ("erro" in g) return g.erro;
  const { results } = await c.env.DB.prepare(
    `SELECT s.id, s.numero, s.modelo, s.cor, s.tamanho, s.qtd, s.motivo, s.por_nome, datetime(s.criado_em,'-3 hours') AS quando, datetime(s.desfeita_em,'-3 hours') AS desfeita,
            s.ref, s.pedido_id, p.erp_numero, COALESCE(p.erp_sync_status,'pendente') AS sync,
            (SELECT COUNT(*) FROM erp_reserva r WHERE r.pedido_id=s.pedido_id) AS presas
       FROM estoque_saida s LEFT JOIN pedidos p ON p.id=s.pedido_id ORDER BY s.criado_em DESC, s.numero DESC LIMIT 150`
  ).all<Linha & { quando: string; desfeita: string | null; erp_numero: number | null; sync: string; presas: number }>();
  type Item = { id: string; codigo: string | null; modelo: string; cor: string; pecas: number; motivo: string; por: string; quando: string; desfeita: string | null; situacao: string };
  const itens = new Map<string, Item>();
  for (const r of results || []) {
    const k = r.numero == null ? r.id : r.pedido_id + "|" + r.numero;
    const ja = itens.get(k);
    if (ja) { ja.pecas += r.qtd; continue; }
    const situacao = r.desfeita ? "Desfeita" : r.sync === "pendente" || r.sync === "erro" ? "Indo para o Syntech" : r.presas ? `No Syntech${r.erp_numero ? " nº " + r.erp_numero : ""}: aguardando faturar` : `No Syntech${r.erp_numero ? " nº " + r.erp_numero : ""}`;
    itens.set(k, { id: r.id, codigo: r.numero == null ? null : codigoEtiqueta(r.numero), modelo: r.modelo || r.ref, cor: r.cor, pecas: r.qtd, motivo: r.motivo, por: r.por_nome || "", quando: r.quando, desfeita: r.desfeita, situacao });
  }
  return c.json({ itens: [...itens.values()].slice(0, 60), admin: !!g.u.admin });
});

// DESFAZER (só administrador): por linha ou bipando a etiqueta. A peça volta a valer aqui; se o pedido de ajuste já está
// no Syntech, o que fazer LÁ é manual, e a tela pede confirmação dizendo o quê.
estoqueSaida.post("/desfazer", async (c) => {
  const g = await exigirFuncao(c, FUNCAO); if ("erro" in g) return g.erro;
  if (!g.u.admin) return c.json({ error: "so_admin", msg: "Só o administrador desfaz uma saída." }, 403);
  const b = await c.req.json<{ id?: string; codigo?: string; confirmar?: boolean }>().catch(() => ({} as { id?: string; codigo?: string; confirmar?: boolean }));
  const n = b.codigo ? numeroEtiqueta(b.codigo) : null;
  const alvo = n != null
    ? await c.env.DB.prepare("SELECT * FROM estoque_saida WHERE numero=? AND desfeita_em IS NULL LIMIT 1").bind(n).first<Linha>()
    : await c.env.DB.prepare("SELECT * FROM estoque_saida WHERE id=? AND desfeita_em IS NULL").bind(String(b.id || "")).first<Linha>();
  if (!alvo) return c.json({ error: "nao_encontrada", msg: "Essa saída não existe ou já foi desfeita." }, 404);
  const linhas = alvo.numero == null ? [alvo]
    : (await c.env.DB.prepare("SELECT * FROM estoque_saida WHERE pedido_id=? AND numero=? AND desfeita_em IS NULL").bind(alvo.pedido_id, alvo.numero).all<Linha>()).results || [alvo];
  const p = await lerPedido(c.env, alvo.pedido_id);
  const fora = !!p && !["pendente", "erro", "cancelado"].includes(p.sync);
  if (fora && !b.confirmar) {
    const onde = p!.erp_numero ? ` (pedido nº ${p!.erp_numero})` : "";
    return c.json({ error: "confirmar", msg: `Este ajuste já está no Syntech${onde}. Cancele ou tire a peça dele lá. Se ele já foi faturado, devolva a peça à mão no estoque de lá.` }, 409);
  }
  const db = c.env.DB;
  const stmts: D1PreparedStatement[] = [];
  for (const l of linhas) {
    const onde = "pedido_id=? AND lower(ref)=lower(?) AND lower(COALESCE(cor,''))=lower(?) AND COALESCE(tamanho,'')=?";
    stmts.push(db.prepare("UPDATE estoque_saida SET desfeita_em=datetime('now'), desfeita_por=? WHERE id=? AND desfeita_em IS NULL").bind(g.u.nome, l.id));
    stmts.push(db.prepare(`UPDATE erp_reserva SET qtd=qtd-? WHERE ${onde}`).bind(l.qtd, l.pedido_id, l.ref, l.cor, l.tamanho));
    stmts.push(db.prepare(`DELETE FROM erp_reserva WHERE ${onde} AND qtd<=0`).bind(l.pedido_id, l.ref, l.cor, l.tamanho));
    // o item do pedido só muda enquanto ele ainda não foi ao Syntech
    if (!fora) {
      const item = "pedido_id=? AND lower(ref)=lower(?) AND lower(COALESCE(cor_grade,''))=lower(?) AND COALESCE(tamanho,'')=?";
      stmts.push(db.prepare(`UPDATE pedido_itens SET qtd=qtd-? WHERE ${item}`).bind(l.qtd, l.pedido_id, l.ref, l.cor, l.tamanho));
      stmts.push(db.prepare(`DELETE FROM pedido_itens WHERE ${item} AND qtd<=0`).bind(l.pedido_id, l.ref, l.cor, l.tamanho));
    }
  }
  if (alvo.numero != null) stmts.push(db.prepare("DELETE FROM estoque_saida_etiqueta WHERE numero=?").bind(alvo.numero));
  // nada mais vivo neste pedido de ajuste: ele sai da fila e solta o que sobrou
  stmts.push(db.prepare("UPDATE pedidos SET erp_sync_status='cancelado' WHERE id=? AND canal='baixa' AND NOT EXISTS (SELECT 1 FROM estoque_saida s WHERE s.pedido_id=? AND s.desfeita_em IS NULL)").bind(alvo.pedido_id, alvo.pedido_id));
  await db.batch(stmts);
  return c.json({ ok: true });
});
