// Escolha de categoria COMERCIAL (lista e ficha): uma lista só, sem repetição — as do Syntech + as criadas na Gestão.
// Escolher uma do Syntech não recria nada: usa a ligação que já existe (ou cria a ligação com o mesmo nome, uma vez).
// "Original do Syntech" = nenhuma escolha comercial: vale a categoria que o Syntech já dá ao produto.
import { api } from "../api";
import { dialog } from "../ds/dialog";
import type { VisCtx } from "./useVisibilidade";

export function OpcoesCategoria({ v, nomeSyntech }: { v: VisCtx; nomeSyntech?: string }) {
  const ligadas = new Set((v.catSyntech || []).map((s) => s.id).filter((x): x is number => x != null));
  const criadas = (v.categorias || []).filter((c) => c.ativa && !ligadas.has(c.id));
  return (<>
    <option value={0}>{nomeSyntech ? `Original do Syntech: ${nomeSyntech}` : "Original do Syntech"}</option>
    <optgroup label="Categorias do Syntech">{(v.catSyntech || []).map((s) => <option key={s.key} value={s.id != null ? String(s.id) : "syn:" + s.key}>{s.nome}</option>)}</optgroup>
    {criadas.length > 0 && <optgroup label="Criadas na Gestão">{criadas.map((c) => <option key={c.id} value={String(c.id)}>{c.nome}</option>)}</optgroup>}
  </>);
}

// Valor do <select> → id da categoria comercial (null = voltar para a original do Syntech). Cria a ligação com o Syntech se for a primeira vez.
export async function categoriaEscolhida(v: VisCtx, valor: string): Promise<number | null | undefined> {
  if (valor.startsWith("syn:")) {
    const s = (v.catSyntech || []).find((x) => "syn:" + x.key === valor);
    if (!s) return undefined;
    const r = await api.visibilidadeLista({ tipo: "categoria", nome: s.nome, usarDoSyntech: true }) as { ok?: boolean; id?: number; error?: string };
    if (!r.ok || !r.id) { await dialog.erro("Não consegui usar a categoria do Syntech.", r.error || ""); return undefined; }
    return r.id;
  }
  return Number(valor) || null;
}
