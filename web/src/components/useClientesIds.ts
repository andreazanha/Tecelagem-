// Razão social / fantasia / código / CNPJ por ID do cadastro, para telas cuja rota só devolve `id` + `nome`.
// Só leitura; a ligação é pelo ID (nunca por semelhança de nome). Se a busca falhar, a tela mostra só o nome, como antes.
import { useEffect, useState } from "react";
import { api } from "../api";
import type { ClienteIds } from "./ClienteNome";

export function useClientesIds(): (id: string | null | undefined, nome: string | null | undefined) => ClienteIds {
  const [mapa, setMapa] = useState<Map<string, ClienteIds>>(() => new Map());
  useEffect(() => {
    let vivo = true;
    api.clientesIdentidades().then((l) => { if (vivo && Array.isArray(l)) setMapa(new Map(l.map((x) => [x.id, x]))); }).catch(() => {});
    return () => { vivo = false; };
  }, []);
  return (id, nome) => ({ ...(id ? mapa.get(id) : undefined), cliente_nome: nome });
}
