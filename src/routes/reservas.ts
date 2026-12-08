// RESERVAS DE ESTOQUE — CONSULTA (só leitura, só Master).
// Responde "por que esta peça está indisponível?": lista cada reserva (erp_reserva) com o pedido/carrinho
// que a segura, quem é o cliente/representante, até quando vale e se ela está ATIVA (conta contra a venda)
// ou não. NÃO altera nada: liberar reserva continua só em "Reservas protegidas" (com motivo e histórico).
import { Hono } from "hono";
import type { Env } from "../index";
import { usuarioLogado } from "../sessao";
import { FILTRO_RESERVA_ATIVA } from "../loja-estoque";

export const reservas = new Hono<{ Bindings: Env }>();

type Linha = {
  rid: string; pedido_id: string; ref: string; cor: string | null; tamanho: string | null; qtd: number;
  canal: string | null; sync: string | null; fase: string | null; vendedor: string | null;
  cliente_nome: string | null; cliente_cnpj: string | null; erp_numero: number | null;
  iniciada_em: string | null; expira_em: string | null; criado_em: string | null; ativa: number; devolvido: number;
};

// Situação em português simples + o que ela significa pra venda.
function situacao(l: Linha): { chave: string; rotulo: string } {
  if (!l.sync) return { chave: "orfa", rotulo: "Órfã (pedido não existe)" };
  if (["cancelado", "excluido", "faturado"].includes(String(l.sync))) return { chave: "inconsistente", rotulo: `Pedido ${l.sync} ainda reserva` };
  if (l.sync === "rascunho") return l.ativa ? { chave: "carrinho", rotulo: "Carrinho / pedido em espera" } : { chave: "expirada", rotulo: "Carrinho expirado (já não conta)" };
  if (l.sync === "enviado") return { chave: "enviado", rotulo: "Enviado à Big, aguardando" };
  if (l.sync === "producao") return { chave: "enviado", rotulo: "Aprovado · em produção" };
  if (l.sync === "pendente" || l.sync === "erro") return { chave: "pendente", rotulo: l.sync === "erro" ? "Pedido com erro" : "Pedido pendente" };
  return { chave: "outro", rotulo: String(l.sync) };
}

reservas.get("/", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!u.admin) return c.json({ error: "so_master", msg: "Só o Master consulta as reservas." }, 403);

  let results: Linha[] = [];
  try {
  const rs = await c.env.DB.prepare(
    `SELECT rv.id AS rid, rv.pedido_id, rv.ref, rv.cor, rv.tamanho, rv.qtd,
            p.canal, p.erp_sync_status AS sync, p.loja_fase AS fase, p.vendedor, p.cliente_nome, p.cliente_cnpj, p.erp_numero,
            p.reserva_iniciada_em AS iniciada_em, p.reserva_expira_em AS expira_em, p.created_at AS criado_em,
            CASE WHEN p.id IS NOT NULL AND ${FILTRO_RESERVA_ATIVA} THEN 1 ELSE 0 END AS ativa,
            CASE WHEN EXISTS (SELECT 1 FROM loja_pedido_devolucao dv WHERE dv.pedido_id=rv.pedido_id AND dv.encerrada_em IS NULL) THEN 1 ELSE 0 END AS devolvido
       FROM erp_reserva rv LEFT JOIN pedidos p ON p.id = rv.pedido_id
      ORDER BY rv.ref, rv.cor, rv.tamanho, p.created_at DESC LIMIT 3000`
  ).all<Linha>();
  results = rs.results || [];
  } catch (e) {
    return c.json({ error: "consulta_falhou", msg: "A consulta de reservas falhou: " + String((e as Error)?.message || e).slice(0, 300) }, 500);
  }
  const linhas = results;

  // Saldo oficial (Syntech) por peça. Chave com minúsculas feitas no JS nos DOIS lados (o lower() do SQLite não baixa acento).
  const chave = (ref: string, cor: string | null, tam: string | null) => `${String(ref).toLowerCase()}|${String(cor || "").toLowerCase()}|${String(tam || "").toLowerCase()}`;
  const saldo = new Map<string, number>();
  const refs = [...new Set(linhas.map((l) => String(l.ref).toLowerCase()))];
  for (let i = 0; i < refs.length; i += 50) {
    const lote = refs.slice(i, i + 50);
    const ph = lote.map(() => "?").join(",");
    const rows = (await c.env.DB.prepare(`SELECT ref, cor, tamanho, COALESCE(SUM(saldo),0) AS s FROM erp_estoque WHERE lower(ref) IN (${ph}) GROUP BY ref, cor, tamanho`)
      .bind(...lote).all<{ ref: string; cor: string | null; tamanho: string | null; s: number }>().catch(() => ({ results: [] as { ref: string; cor: string | null; tamanho: string | null; s: number }[] }))).results || [];
    for (const r of rows) saldo.set(chave(r.ref, r.cor, r.tamanho), (saldo.get(chave(r.ref, r.cor, r.tamanho)) || 0) + (Number(r.s) || 0));
  }

  // Reservado ATIVO por peça (o que realmente tira da venda).
  const ativoPor = new Map<string, number>();
  for (const l of linhas) if (l.ativa) ativoPor.set(chave(l.ref, l.cor, l.tamanho), (ativoPor.get(chave(l.ref, l.cor, l.tamanho)) || 0) + (Number(l.qtd) || 0));

  // Carrinhos duplicados: mais de um rascunho ATIVO do mesmo representante + mesmo cliente.
  const rascPorCliente = new Map<string, Set<string>>();
  for (const l of linhas) {
    if (l.sync !== "rascunho" || !l.ativa) continue;
    const k = `${String(l.vendedor || "").toLowerCase()}|${String(l.cliente_cnpj || "").replace(/\D+/g, "") || String(l.cliente_nome || "").toLowerCase()}`;
    (rascPorCliente.get(k) || rascPorCliente.set(k, new Set()).get(k)!).add(l.pedido_id);
  }

  const itens = linhas.map((l) => {
    const sit = situacao(l);
    const k = `${String(l.vendedor || "").toLowerCase()}|${String(l.cliente_cnpj || "").replace(/\D+/g, "") || String(l.cliente_nome || "").toLowerCase()}`;
    const dup = l.sync === "rascunho" && l.ativa && (rascPorCliente.get(k)?.size || 0) > 1;
    const sd = saldo.get(chave(l.ref, l.cor, l.tamanho)) ?? null;
    const at = ativoPor.get(chave(l.ref, l.cor, l.tamanho)) || 0;
    return {
      id: l.rid, pedido_id: l.pedido_id, ref: l.ref, cor: l.cor || "", tamanho: l.tamanho || "", qtd: Number(l.qtd) || 0,
      situacao: sit.chave, rotulo: sit.rotulo, ativa: !!l.ativa, duplicado: dup, devolvido: !!l.devolvido,
      cliente: l.cliente_nome || "", cnpj: l.cliente_cnpj || "", representante: l.vendedor || "",
      canal: l.canal || "", fase: l.fase || "", erp_numero: l.erp_numero,
      reservado_em: l.iniciada_em || l.criado_em || "", expira_em: l.expira_em || "",
      saldo: sd, reservado_ativo: at, livre: sd == null ? null : Math.max(0, sd - at),
    };
  });

  const resumo = {
    total: itens.length,
    ativas: itens.filter((i) => i.ativa).length,
    expiradas: itens.filter((i) => i.situacao === "expirada").length,
    inconsistentes: itens.filter((i) => i.situacao === "inconsistente" || i.situacao === "orfa").length,
    duplicados: itens.filter((i) => i.duplicado).length,
  };
  return c.json({ agora: new Date().toISOString(), resumo, reservas: itens });
});
