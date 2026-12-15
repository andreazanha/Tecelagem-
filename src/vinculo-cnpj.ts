// LIGAÇÃO DA CONVERSA AO CLIENTE PELO CNPJ (regra do André, 15/12/2026: "à risca").
// A conversa do Atendimento tem de apontar para o cadastro certo do cliente, o que tem o código do Syntech.
// Antes, a ligação era só pelo telefone (e ficava no primeiro cadastro achado, que podia ser um repetido) e o CNPJ
// que perdeu o zero do começo (13 dígitos) não era reconhecido, então o "Histórico de compras" dizia "sem CNPJ".
import type { Env } from "./index";

/** CNPJ (14) ou CPF (11) com todos os dígitos. 13 dígitos = CNPJ que perdeu o zero; 10 = CPF que perdeu o zero. Outro tamanho: "" (não arrisca). */
export function documentoDe(v: unknown): string {
  const d = String(v ?? "").replace(/\D/g, "");
  const c = d.length === 13 || d.length === 10 ? "0" + d : d;
  return c.length === 14 || c.length === 11 ? c : "";
}

/**
 * Liga as conversas ao cliente cujo CNPJ é o da conversa e corrige o CNPJ da conversa para os dígitos completos.
 * Só age quando é SEGURO:
 *  · acha um único cadastro com o código do Syntech (ou, sem nenhum com código, um único cadastro);
 *  · a conversa está sem cliente, ou ligada a um cadastro com o MESMO CNPJ (repetido). Ligada a cadastro de CNPJ
 *    diferente: não mexe (alguém escolheu à mão ou há conflito; fica para revisão).
 * Nunca apaga nem junta cadastros e não mexe na hora de atualização da conversa. Passe `conversaId` para tratar uma só.
 */
export async function ligarConversasPeloCnpj(env: Env, conversaId?: string): Promise<{ ligadas: number; revisar: number }> {
  const { results: clis } = await env.DB.prepare("SELECT id, cnpj, COALESCE(codigo_erp,'') AS codigo FROM clientes WHERE COALESCE(cnpj,'')<>''")
    .all<{ id: string; cnpj: string; codigo: string }>();
  const porDoc = new Map<string, { id: string; codigo: string }[]>();
  const docDoCliente = new Map<string, string>();
  for (const c of clis || []) {
    const d = documentoDe(c.cnpj);
    if (!d) continue;
    docDoCliente.set(c.id, d);
    (porDoc.get(d) || porDoc.set(d, []).get(d)!).push({ id: c.id, codigo: c.codigo });
  }
  const filtro = conversaId ? " AND id = ?" : "";
  const st = env.DB.prepare(
    `SELECT id, cnpj, cliente_id FROM atend_conversas WHERE COALESCE(cnpj,'')<>'' AND COALESCE(estado,'')<>'grupo' AND COALESCE(origem,'')<>'grupo'${filtro}`
  );
  const { results: convs } = await (conversaId ? st.bind(conversaId) : st).all<{ id: string; cnpj: string; cliente_id: string | null }>();
  let ligadas = 0, revisar = 0;
  for (const v of convs || []) {
    const doc = documentoDe(v.cnpj);
    if (!doc) continue;
    const cands = porDoc.get(doc) || [];
    if (!cands.length) continue;
    const comCodigo = cands.filter((c) => c.codigo);
    const alvo = comCodigo.length === 1 ? comCodigo[0] : !comCodigo.length && cands.length === 1 ? cands[0] : null;
    if (!alvo) { revisar++; continue; }
    if (v.cliente_id && v.cliente_id !== alvo.id && docDoCliente.get(v.cliente_id) !== doc) { revisar++; continue; }
    if (v.cliente_id === alvo.id && v.cnpj === doc) continue;
    const r = await env.DB.prepare(
      "UPDATE atend_conversas SET cliente_id=?, cnpj=?, atualizado_em=atualizado_em WHERE id=? AND COALESCE(cliente_id,'')=? AND COALESCE(cnpj,'')=?"
    ).bind(alvo.id, doc, v.id, v.cliente_id || "", v.cnpj).run();
    if ((r as { meta?: { changes?: number } }).meta?.changes) ligadas++;
  }
  return { ligadas, revisar };
}
