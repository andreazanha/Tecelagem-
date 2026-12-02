import { useEffect, useState, type CSSProperties } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { getUser, pode } from "../auth";
import { LojaPedidos } from "./LojaPedidos";
import { PedidosErp } from "./PedidosErp";

// ÚNICA entrada "PCP › Pedidos": reúne Pedidos Catálogo, Conferência Syntech e Todos os Pedidos em abas, SEM mudar regra, API ou
// permissão. Cada aba só aparece para quem já tinha acesso à tela antiga. As rotas antigas continuam existindo (só saíram do menu).
type Aba = "loja" | "syntech";
const ABAS: { k: Aba; rotulo: string; ok: (u: ReturnType<typeof getUser>) => boolean }[] = [
  { k: "loja", rotulo: "Pedidos Catálogo", ok: (u) => !!u?.admin },
  { k: "syntech", rotulo: "Conferência Syntech", ok: (u) => pode(u, "pedidos") },
];
const CHAVE = "pedidos_aba";
const lembrada = (): string | null => { try { return localStorage.getItem(CHAVE); } catch { return null; } };

export function CentralPedidos() {
  const u = getUser();
  const [sp, setSp] = useSearchParams();
  const visiveis = ABAS.filter((a) => a.ok(u));
  const pedida = (sp.get("t") || lembrada()) as Aba | null;
  const [aba, setAba] = useState<Aba>(() => (visiveis.find((a) => a.k === pedida) || visiveis[0])?.k || "syntech");
  useEffect(() => { const a = visiveis.find((x) => x.k === sp.get("t")); if (a && a.k !== aba) setAba(a.k); }, [sp]); // eslint-disable-line react-hooks/exhaustive-deps
  if (sp.get("t") === "todos") return <Navigate to="/todos-pedidos" replace />; // agora fica no menu Produção
  if (!u || visiveis.length === 0) return <Navigate to="/" replace />;
  const ir = (k: Aba) => { setAba(k); setSp({ t: k }, { replace: true }); try { localStorage.setItem(CHAVE, k); } catch { /* ok */ } };
  return (
    <div style={{ "--ds-fx-sub": "46px" } as CSSProperties}>
      <div className="ds-tabs2" style={{ margin: "0 0 10px" }}>
        {visiveis.map((a) => <button key={a.k} className={"ds-tab2" + (aba === a.k ? " ds-on" : "")} onClick={() => ir(a.k)}>{a.rotulo}</button>)}
      </div>
      {aba === "loja" && <LojaPedidos />}
      {aba === "syntech" && <PedidosErp />}
    </div>
  );
}
