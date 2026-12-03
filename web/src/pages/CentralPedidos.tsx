// CENTRAL DE PEDIDOS E PRODUÇÃO: uma tela só, com os pedidos do CATÁLOGO e a CONFERÊNCIA/PRODUÇÃO (antiga Conferência
// Syntech). Cada aba mantém a permissão que já tinha: Catálogo = administrador ou função "loja.conferir"; Conferência =
// tela "pedidos". As rotas antigas continuam valendo e caem aqui.
import { Navigate, useSearchParams } from "react-router-dom";
import { getUser, pode, podeConferirLoja } from "../auth";
import { LojaPedidos } from "./LojaPedidos";
import { PedidosErp } from "./PedidosErp";

export function CentralPedidos() {
  const u = getUser();
  const [sp, setSp] = useSearchParams();
  const cat = podeConferirLoja(u), conf = pode(u, "pedidos");
  if (sp.get("t") === "todos") return <Navigate to="/todos-pedidos" replace />;
  const pedida = sp.get("t") === "catalogo" || sp.get("t") === "loja" ? "catalogo" : sp.get("t") === "conferencia" ? "conferencia" : "";
  const aba = pedida === "catalogo" && cat ? "catalogo" : pedida === "conferencia" && conf ? "conferencia" : cat ? "catalogo" : "conferencia";
  const abas = ([["catalogo", "Pedidos do catálogo", cat], ["conferencia", "Conferência e produção", conf]] as const).filter((a) => a[2]);
  return (
    <div className="ds-fx">
      <div className="ds-pagehd" style={{ alignItems: "flex-end" }}>
        <div><div className="ds-crumb">PCP › Central de Pedidos e Produção</div><h1 className="ds-title">Central de Pedidos e Produção</h1></div>
        <span className="ds-sp" />
        {abas.length > 1 && <div className="ds-tabs2" style={{ margin: 0 }}>{abas.map(([k, n]) => <button key={k} type="button" className={"ds-tab2" + (aba === k ? " ds-on" : "")} onClick={() => setSp({ t: k }, { replace: true })}>{n}</button>)}</div>}
      </div>
      {aba === "catalogo" ? <LojaPedidos /> : <PedidosErp embutida />}
    </div>
  );
}
