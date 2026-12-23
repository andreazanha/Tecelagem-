// Pagamento das costureiras sobre os próprios romaneios.
// A pagar = devolvido, não excluído e sem pagamento. Paga-se o romaneio inteiro. Defeito em romaneio já pago
// mantém a marca (a correção não é cobrada de novo). Estorno só pelo administrador, com motivo; o histórico fica.
import { Hono, type Context } from "hono";
import type { Env } from "./index";
import { exigirAlgumaPagina } from "./permissoes";
import { jaExecutada, movimentarUmaVez } from "./mov-seguro";
import { gerarComprovantePagamento } from "./pdf";
import { refDoPedido } from "./cliente-razao";

export const pagamentoCostura = new Hono<{ Bindings: Env }>();

const guarda = (c: Context<any>) => exigirAlgumaPagina(c, ["romaneios"]);
const hojeBR = () => new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
const centavos = (v: number) => Math.round((Number(v) || 0) * 100) / 100;

interface Rom {
  pedido_id: string; numero: string; cliente: string | null; costureira: string | null; total_pecas: number; total_valor: number;
  data_saida: string | null; data_retorno: string | null; data_retorno_real: string | null; retornou: number;
  rev_status: string | null; servicos: string | null; pagamento_id: string | null;
}
interface Desc { id: string; pessoa: string; descricao: string | null; valor: number; data: string | null }
export interface PagamentoRegistro {
  id: string; costureira: string; data: string; bruto: number; descontos: number; liquido: number; itens: string;
  usuario: string | null; criado_em: string; estornado_em: string | null; estornado_por: string | null; estorno_motivo: string | null;
}

const CAMPOS = "pedido_id, numero, cliente, costureira, total_pecas, total_valor, data_saida, data_retorno, data_retorno_real, retornou, rev_status, servicos, pagamento_id";

async function abertos(env: Env) {
  const { results: roms } = await env.DB.prepare(
    `SELECT ${CAMPOS} FROM romaneios_costura WHERE COALESCE(excluido,0)=0 AND pagamento_id IS NULL AND NOT (pedido_id LIKE 'avulso-def-%' AND total_valor=0) ORDER BY data_saida, numero`
  ).all<Rom>();
  const { results: descs } = await env.DB.prepare(
    "SELECT id, pessoa, descricao, valor, data FROM descontos WHERE excluido=0 AND tipo='costura' AND pagamento_id IS NULL ORDER BY data"
  ).all<Desc>();
  return { roms: roms || [], descs: descs || [] };
}

const registro = (r: PagamentoRegistro) => ({ ...r, itens: JSON.parse(r.itens) as { romaneios: Record<string, unknown>[]; descontos: Desc[] } });

pagamentoCostura.get("/", async (c) => {
  const g = await guarda(c); if ("erro" in g) return g.erro;
  const { roms, descs } = await abertos(c.env);
  const nomes = new Map<string, { nome: string; aguardando: Rom[]; aPagar: Rom[]; descontos: Desc[] }>();
  const de = (nome: string) => {
    let x = nomes.get(nome);
    if (!x) nomes.set(nome, (x = { nome, aguardando: [], aPagar: [], descontos: [] }));
    return x;
  };
  // Romaneio sem costureira não tem para quem pagar: aparece só em "Aguardando", com o nome vazio.
  for (const r of roms) (r.retornou && r.costureira ? de(r.costureira).aPagar : de(r.costureira || "").aguardando).push(r);
  for (const d of descs) de(d.pessoa).descontos.push(d);
  const { results: pagos } = await c.env.DB.prepare("SELECT * FROM pagamentos_costura ORDER BY criado_em DESC LIMIT 200").all<PagamentoRegistro>();
  return c.json({
    costureiras: [...nomes.values()].sort((a, b) => a.nome.localeCompare(b.nome, "pt")),
    pagos: (pagos || []).map(registro),
    admin: !!g.u.admin,
  });
});

pagamentoCostura.post("/", async (c) => {
  const g = await guarda(c); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ costureira?: string; romaneios?: string[]; descontos?: string[]; liquido?: number }>().catch(() => ({}) as Record<string, never>);
  const costureira = (b.costureira || "").trim();
  const ids = [...new Set((b.romaneios || []).map(String))];
  const idsDesc = [...new Set((b.descontos || []).map(String))];
  if (!costureira) return c.json({ error: "sem_costureira", msg: "Escolha a costureira." }, 400);
  if (!ids.length) return c.json({ error: "sem_romaneio", msg: "Marque pelo menos um romaneio." }, 400);
  const feita = await jaExecutada(c); if (feita) return feita;

  const mudou = () => c.json({ error: "pagamento_mudou", msg: "Algum romaneio ou desconto já foi pago ou mudou. A tela foi atualizada: confira antes de pagar. Nada foi registrado." }, 409);
  const { roms, descs } = await abertos(c.env);
  const escolhidos = roms.filter((r) => ids.includes(r.pedido_id) && r.costureira === costureira && r.retornou);
  const usados = descs.filter((d) => idsDesc.includes(d.id) && d.pessoa === costureira);
  if (escolhidos.length !== ids.length || usados.length !== idsDesc.length) return mudou();

  const bruto = centavos(escolhidos.reduce((t, r) => t + (Number(r.total_valor) || 0), 0));
  const desconto = centavos(usados.reduce((t, d) => t + (Number(d.valor) || 0), 0));
  const liquido = centavos(bruto - desconto);
  if (liquido < 0) return c.json({ error: "desconto_maior", msg: "Os descontos marcados passam do valor dos romaneios. Desmarque algum desconto: ele continua pendente." }, 400);
  // o valor que a pessoa viu na tela tem de ser o que vai ser registrado
  if (b.liquido !== undefined && centavos(b.liquido) !== liquido) return mudou();

  const id = crypto.randomUUID();
  const itens = {
    romaneios: escolhidos.map((r) => ({
      pedido_id: r.pedido_id, numero: r.numero, cliente: r.cliente, total_pecas: r.total_pecas, total_valor: centavos(r.total_valor),
      data_saida: r.data_saida, data_retorno: r.data_retorno_real, servicos: JSON.parse(r.servicos || "[]"),
    })),
    descontos: usados,
  };
  // Se outro pagamento (ou um defeito) passou na frente, o INSERT da trava falha e o lote inteiro é desfeito.
  // depois de um estorno, pagar os mesmos romaneios de novo é uma operação nova (não é clique repetido)
  const estornos = Number((await c.env.DB.prepare("SELECT COUNT(*) AS n FROM pagamentos_costura WHERE costureira=? AND estornado_em IS NOT NULL").bind(costureira).first<{ n: number }>())?.n) || 0;
  const stmts = [
    ...escolhidos.map((r) => c.env.DB.prepare(
      "INSERT INTO pagamento_itens (ref, pagamento_id) VALUES (?, (SELECT ? FROM romaneios_costura WHERE pedido_id=? AND retornou=1 AND COALESCE(excluido,0)=0 AND pagamento_id IS NULL))"
    ).bind("rom:" + r.pedido_id, id, r.pedido_id)),
    ...usados.map((d) => c.env.DB.prepare(
      "INSERT INTO pagamento_itens (ref, pagamento_id) VALUES (?, (SELECT ? FROM descontos WHERE id=? AND excluido=0 AND pagamento_id IS NULL))"
    ).bind("desc:" + d.id, id, d.id)),
    c.env.DB.prepare("INSERT INTO pagamentos_costura (id, costureira, data, bruto, descontos, liquido, itens, usuario_id, usuario) VALUES (?,?,?,?,?,?,?,?,?)")
      .bind(id, costureira, hojeBR(), bruto, desconto, liquido, JSON.stringify(itens), g.u.id, g.u.nome),
    ...escolhidos.map((r) => c.env.DB.prepare("UPDATE romaneios_costura SET pagamento_id=? WHERE pedido_id=? AND pagamento_id IS NULL").bind(id, r.pedido_id)),
    ...usados.map((d) => c.env.DB.prepare("UPDATE descontos SET pagamento_id=? WHERE id=? AND pagamento_id IS NULL").bind(id, d.id)),
  ];
  try {
    return await movimentarUmaVez(c, [b, estornos], stmts, { ok: true, id, bruto, descontos: desconto, liquido });
  } catch (e) {
    if (String(e).includes("pagamento_itens")) return mudou();
    throw e;
  }
});

pagamentoCostura.post("/:id/estornar", async (c) => {
  const g = await guarda(c); if ("erro" in g) return g.erro;
  if (!g.u.admin) return c.json({ error: "so_admin", msg: "Só o administrador pode estornar um pagamento." }, 403);
  const motivo = String((await c.req.json<{ motivo?: string }>().catch(() => ({}) as { motivo?: string })).motivo || "").trim();
  if (!motivo) return c.json({ error: "sem_motivo", msg: "Escreva o motivo do estorno." }, 400);
  const id = c.req.param("id");
  const p = await c.env.DB.prepare("SELECT estornado_em FROM pagamentos_costura WHERE id=?").bind(id).first<{ estornado_em: string | null }>();
  if (!p) return c.json({ error: "nao_encontrado", msg: "Pagamento não encontrado." }, 404);
  if (p.estornado_em) return c.json({ error: "ja_estornado", msg: "Este pagamento já foi estornado." }, 409);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE pagamentos_costura SET estornado_em=datetime('now'), estornado_por=?, estorno_motivo=? WHERE id=? AND estornado_em IS NULL").bind(g.u.nome, motivo, id),
    c.env.DB.prepare("UPDATE romaneios_costura SET pagamento_id=NULL WHERE pagamento_id=?").bind(id),
    c.env.DB.prepare("UPDATE descontos SET pagamento_id=NULL WHERE pagamento_id=?").bind(id),
    c.env.DB.prepare("DELETE FROM pagamento_itens WHERE pagamento_id=?").bind(id),
  ]);
  return c.json({ ok: true });
});

pagamentoCostura.get("/:id/comprovante.pdf", async (c) => {
  const g = await guarda(c); if ("erro" in g) return g.erro;
  const p = await c.env.DB.prepare("SELECT * FROM pagamentos_costura WHERE id=?").bind(c.req.param("id")).first<PagamentoRegistro>();
  if (!p) return c.json({ error: "nao_encontrado", msg: "Pagamento não encontrado." }, 404);
  const reg = registro(p);
  // Razão social e fantasia de cada romaneio, pelo pedido de origem (id/código/CNPJ; nunca por semelhança de nome).
  for (const r of reg.itens.romaneios) {
    const ped = await c.env.DB.prepare("SELECT cliente_nome, cliente_id, cliente_codigo, cliente_cnpj FROM pedidos WHERE id=?")
      .bind(String(r.pedido_id || "").split("~")[0]).first<{ cliente_nome: string | null; cliente_id: string | null; cliente_codigo: string | null; cliente_cnpj: string | null }>();
    const cli = ped ? await refDoPedido(c.env, ped).catch(() => null) : null;
    if (cli) { r.cliente_razao = cli.razao || null; r.cliente_fantasia = cli.fantasia || null; }
  }
  const bytes = await gerarComprovantePagamento(reg as never);
  return new Response(bytes, { headers: { "Content-Type": "application/pdf", "Content-Disposition": 'inline; filename="comprovante-costura.pdf"' } });
});

/** Romaneio já pago: não exclui, não troca a costureira e não desfaz o retorno sem estornar antes. */
export const MSG_PAGO = "Este romaneio já foi pago. Estorne o pagamento antes.";
export async function temRomaneioPago(env: Env, pedido_id: string): Promise<boolean> {
  return !!(await env.DB.prepare("SELECT 1 AS x FROM romaneios_costura WHERE (pedido_id=?1 OR pedido_id LIKE ?1||'~%') AND pagamento_id IS NOT NULL LIMIT 1").bind(pedido_id).first());
}
export async function romaneioPago(env: Env, romId: string): Promise<boolean> {
  return !!(await env.DB.prepare("SELECT 1 AS x FROM romaneios_costura WHERE pedido_id=? AND pagamento_id IS NOT NULL").bind(romId).first());
}
