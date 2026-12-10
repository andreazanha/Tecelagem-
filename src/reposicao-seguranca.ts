// Exclusão segura de reposição: nada sai sem respeitar o lote, o Pedido de Compra e o estoque.
// Todo caminho que apaga uma ordem de reposição passa por aqui. Histórico em limpeza_backup.
import type { Env } from "./index";

export type Confirmacao = { motivo?: string; confirmar?: string };
type Autor = { id: string; nome: string; admin?: number | boolean };
type Op = { id: string; pedido_id: string; ref: string; cor: string; tamanho: string | null; tipo: string | null; modelo: string | null; qtd: number; concluida_em: string | null; lancamento_id: string | null };
type Lote = { id: string; status: string; syntech_pc_numero: string | null; erro: string | null };
type Recusa = { ok: false; status: 403 | 409; body: { error: string; msg: string; confirmar?: string; pc?: string; situacao?: string } };

const SITUACAO: Record<string, string> = {
  aguardando_integracao: "aguardando envio ao Syntech", erro: "com erro no envio ao Syntech", integrando: "sendo enviado ao Syntech agora",
  aguardando_recebimento: "criado no Syntech, aguardando recebimento", entrada_confirmada: "entrada já confirmada no estoque",
};
const NA_FILA = ["aguardando_integracao", "erro"];

/**
 * Confere e já desliga as ordens de reposição do pedido. Quem chama apaga o pedido depois.
 * Sem confirmação, recusa tudo o que já tem Pedido de Compra ou movimentou estoque.
 */
export async function liberarReposicao(env: Env, pedidoId: string, autor: Autor, conf: Confirmacao = {}): Promise<{ ok: true } | Recusa> {
  const ops = (await env.DB.prepare("SELECT * FROM producao_op_estoque WHERE pedido_id=?").bind(pedidoId).all<Op>()).results || [];
  if (!ops.length) return { ok: true };
  const ids = [...new Set(ops.map((o) => o.lancamento_id).filter((x): x is string => !!x))];
  const lotes: Lote[] = [];
  for (const id of ids) {
    const l = await env.DB.prepare("SELECT id, status, syntech_pc_numero, erro FROM reposicao_lancamentos WHERE id=?").bind(id).first<Lote>();
    if (l && l.status !== "cancelado") lotes.push(l);
  }
  const enviando = (): Recusa => ({ ok: false, status: 409, body: { error: "reposicao_enviando", msg: "O Pedido de Compra desta reposição está sendo enviado ao Syntech agora. Espere alguns minutos e tente de novo." } });
  if (lotes.some((l) => l.status === "integrando")) return enviando();

  const comPc = lotes.filter((l) => !NA_FILA.includes(l.status));
  const entrou = ops.some((o) => o.concluida_em) || comPc.some((l) => l.status === "entrada_confirmada");
  const pcs = comPc.map((l) => String(l.syntech_pc_numero || "")).filter(Boolean).join(", ");
  if (comPc.length || entrou) {
    const palavra = pcs || "ESTORNAR";
    const situacao = comPc.map((l) => SITUACAO[l.status] || l.status).join(", ") || "entrada no estoque já feita";
    const oque = (pcs ? `Existe o Pedido de Compra ${pcs} no Syntech (${situacao}).` : "Esta reposição já deu entrada no estoque.")
      + (entrou ? " O estoque foi movimentado: o estorno precisa ser feito no Syntech antes." : " Cancele esse pedido de compra no Syntech antes.");
    const motivo = String(conf.motivo || "").trim();
    if (String(conf.confirmar || "").trim().toUpperCase() !== palavra.toUpperCase() || !motivo) {
      return { ok: false, status: 409, body: { error: "reposicao_confirmar", msg: oque, confirmar: palavra, pc: pcs, situacao } };
    }
    if (!autor.admin) return { ok: false, status: 403, body: { error: "so_master", msg: oque + " Só o master pode autorizar esta exclusão." } };
  }

  // Tira o lote da fila ANTES de apagar: se a ponte acabou de pegar, nada é excluído.
  for (const l of lotes.filter((x) => NA_FILA.includes(x.status))) {
    const r = await env.DB.prepare("UPDATE reposicao_lancamentos SET status='excluindo' WHERE id=? AND status=?").bind(l.id, l.status).run();
    if (!r.meta.changes) return enviando();
  }
  const guarda = (tabela: string, dados: unknown) => env.DB.prepare("INSERT INTO limpeza_backup (lote, por, tabela, dados) VALUES (?,?,?,?)").bind(pedidoId, autor.nome, tabela, JSON.stringify(dados));
  const stmts = [
    ...ops.map((o) => guarda("producao_op_estoque", o)),
    guarda("reposicao_exclusao", { motivo: conf.motivo || null, pc: pcs || null, estoque_movimentado: entrou, autor: autor.id }),
    env.DB.prepare("DELETE FROM producao_op_estoque WHERE pedido_id=?").bind(pedidoId),
  ];
  for (const l of lotes) {
    const resto = (await env.DB.prepare("SELECT * FROM producao_op_estoque WHERE lancamento_id=? AND pedido_id<>?").bind(l.id, pedidoId).all<Op>()).results || [];
    const nota = `Reposição excluída por ${autor.nome}${conf.motivo ? ": " + conf.motivo : ""}.` + (l.syntech_pc_numero ? ` Conferir o PC ${l.syntech_pc_numero} no Syntech.` : "");
    stmts.push(guarda("reposicao_lancamentos", l));
    if (NA_FILA.includes(l.status)) {
      const itens = resto.map((o) => ({ ref: o.ref, cor: o.cor, tamanho: o.tamanho || "", tipo: o.tipo || "", modelo: o.modelo || o.ref, qtd: o.qtd }));
      stmts.push(resto.length
        ? env.DB.prepare("UPDATE reposicao_lancamentos SET status=?, total_pecas=?, ops=?, itens_json=? WHERE id=?").bind(l.status, resto.reduce((s, o) => s + (Number(o.qtd) || 0), 0), resto.length, JSON.stringify(itens), l.id)
        : env.DB.prepare("UPDATE reposicao_lancamentos SET status='cancelado', erro=? WHERE id=?").bind(nota, l.id));
    } else {
      // Com Pedido de Compra: o lote só é cancelado quando não sobra nenhuma ordem nele.
      stmts.push(env.DB.prepare("UPDATE reposicao_lancamentos SET status=?, erro=? WHERE id=?").bind(resto.length ? l.status : "cancelado", nota, l.id));
    }
  }
  await env.DB.batch(stmts);
  return { ok: true };
}

/** Entra no mesmo lote que cria a ordem: a segunda criação simultânea do mesmo item falha inteira. */
export function travaDoItem(env: Env, ref: string, cor: string, tamanho: string) {
  const chave = `item:${ref}|${cor}|${tamanho}`.toLowerCase();
  return [
    env.DB.prepare("DELETE FROM reposicao_chaves WHERE chave=? AND criado_em < datetime('now','-1 minute')").bind(chave),
    env.DB.prepare("INSERT INTO reposicao_chaves (chave) VALUES (?)").bind(chave),
  ];
}
