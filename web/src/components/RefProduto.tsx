// Referência mostrada em telas de pedido (regra única): o código real do item.
// Código pai de kit nunca aparece: mostra os códigos das peças da composição, ou o aviso de que não há.
import { useEffect, useState } from "react";
import { api } from "../api";
import { AVISO_SEM_COMPOSICAO, classe, codigoVisivel } from "../../../src/identificacao";

const guardado = new Map<string, Promise<string>>();
function pecasDoKit(kit: string): Promise<string> {
  let p = guardado.get(kit);
  if (!p) {
    p = api.kitReceitaEtiqueta([kit])
      .then((r) => (r[kit] || []).map((c) => c.ref).join(" · ") || AVISO_SEM_COMPOSICAO)
      .catch(() => { guardado.delete(kit); return "—"; });
    guardado.set(kit, p);
  }
  return p;
}

export function RefProduto({ valor }: { valor: string | null | undefined }) {
  const kit = classe(valor) === "kit_pai" ? String(valor).trim().toUpperCase() : "";
  const [pecas, setPecas] = useState("");
  useEffect(() => {
    let vivo = true;
    setPecas("");
    if (kit) pecasDoKit(kit).then((t) => { if (vivo) setPecas(t); });
    return () => { vivo = false; };
  }, [kit]);
  return <>{kit ? pecas || "…" : codigoVisivel(valor) || "—"}</>;
}
