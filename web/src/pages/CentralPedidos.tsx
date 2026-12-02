import { Navigate, useSearchParams } from "react-router-dom";
import { getUser, pode } from "../auth";

// Endereço antigo da tela de abas. As telas agora ficam direto na lista do PCP; aqui só encaminha atalhos e links salvos.
// As permissões continuam sendo as das próprias rotas (/loja-pedidos só admin; /pedidos-erp permissão "pedidos").
export function CentralPedidos() {
  const u = getUser();
  const [sp] = useSearchParams();
  const t = sp.get("t");
  if (t === "todos") return <Navigate to="/todos-pedidos" replace />;
  if (u?.admin && (t === "loja" || !pode(u, "pedidos"))) return <Navigate to="/loja-pedidos" replace />;
  return <Navigate to="/pedidos-erp" replace />;
}
