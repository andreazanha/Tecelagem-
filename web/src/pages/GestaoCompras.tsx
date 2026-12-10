// Gestão de Compras — moldura única com 2 abas: Ordens de Compra | Compras Sugeridas.
// SÓ aparência/navegação: as rotas antigas continuam valendo (/ordens-compra e /compras),
// cada aba troca a rota — atalhos e permissões não mudam.
import { useNavigate } from "react-router-dom";
import { OrdensCompra } from "./OrdensCompra";
import { ComprasMateriais } from "./Cadastros";
import "../tecelagem-nova.css";

export function GestaoCompras({ aba }: { aba: "ordens" | "sugeridas" }) {
  const nav = useNavigate();
  const abas: ["ordens" | "sugeridas", string, string][] = [
    ["ordens", "Ordens de Compra", "/ordens-compra"],
    ["sugeridas", "Compras Sugeridas", "/compras"],
  ];
  return (
    <div className="quadro-page tec-nova">
      <div className="tnv tnv-app cp-shell">
        <div className="tnv-faixa">
          <span className="tnv-fic">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M6 6h15l-1.5 9h-12z" /><path d="M6 6 5 3H2" /><circle cx="9" cy="20" r="1" /><circle cx="18" cy="20" r="1" /></svg>
          </span>
          <h1>Gestão de Compras</h1>
          <span className="tnv-fsp" />
        </div>
        <div className="tnv-dtabs-wrap">
          <div className="tnv-dtabs cp-tabs">
            {abas.map(([k, nm, rota]) => (
              <button key={k} className={"tnv-dtab cp-tab" + (aba === k ? " on" : "")} onClick={() => { if (aba !== k) nav(rota); }}>
                <span className="main"><span className="nm">{nm}</span></span>
              </button>
            ))}
          </div>
        </div>
        <div className="cp-body">
          {aba === "ordens" ? <OrdensCompra /> : <ComprasMateriais />}
        </div>
      </div>
    </div>
  );
}
