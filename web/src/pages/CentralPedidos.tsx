// CENTRAL DE PEDIDOS E PRODUÇÃO: uma tela só. Os pedidos do CATÁLOGO, a conferência, o produzir/explodir e as folhas ficam
// todos aqui (antes a "Conferência e produção" era outra aba). Acesso: administrador ou função "loja.conferir"; quem já tinha
// só a tela "pedidos" continua entrando, mas as ações de aprovar/devolver seguem as permissões de sempre (servidor confere).
import { Navigate, useSearchParams } from "react-router-dom";
import { getUser, pode, podeConferirLoja } from "../auth";
import { LojaPedidos } from "./LojaPedidos";

export function CentralPedidos() {
  const u = getUser();
  const [sp] = useSearchParams();
  if (sp.get("t") === "todos") return <Navigate to="/todos-pedidos" replace />;
  if (!podeConferirLoja(u) && !pode(u, "pedidos")) return <Navigate to="/" replace />;
  return (
    <div className="ds-fx">
      <div className="ds-pagehd" style={{ alignItems: "flex-end" }}>
        <div><div className="ds-crumb">PCP › Central de Pedidos e Produção</div><h1 className="ds-title">Central de Pedidos e Produção</h1></div>
      </div>
      <LojaPedidos />
    </div>
  );
}
