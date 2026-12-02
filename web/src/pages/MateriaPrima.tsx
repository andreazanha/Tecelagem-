import { useEffect, useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { getUser, pode } from "../auth";
import { FioPorCor } from "./FioPorCor";
import { EstoqueMateriais } from "./EstoqueMateriais";
import { AbaMateriais } from "./Cadastros";

// ÚNICA entrada "Estoque › Matéria-prima": reúne Estoque de fios, Entrada/Saída de materiais e Materiais (categorias + compras
// sugeridas), SEM mudar regra, API ou permissão. Cada aba só aparece para quem já tinha a permissão da tela antiga.
// As rotas antigas continuam funcionando (links diretos), só saíram do menu.
type Aba = "fios" | "movimento" | "materiais";
const ABAS: { k: Aba; rotulo: string; ok: (u: ReturnType<typeof getUser>) => boolean }[] = [
  { k: "fios", rotulo: "Estoque de fios", ok: (u) => pode(u, "estoque") },
  { k: "movimento", rotulo: "Entrada / Saída", ok: (u) => pode(u, "estoque") },
  { k: "materiais", rotulo: "Materiais e compras", ok: (u) => pode(u, "cadastros") },
];

export function MateriaPrima() {
  const u = getUser();
  const [sp, setSp] = useSearchParams();
  const visiveis = ABAS.filter((a) => a.ok(u));
  const pedida = sp.get("t") as Aba | null;
  const [aba, setAba] = useState<Aba>(() => (visiveis.find((a) => a.k === pedida) || visiveis[0])?.k || "fios");
  useEffect(() => { const a = visiveis.find((x) => x.k === pedida); if (a && a.k !== aba) setAba(a.k); }, [pedida]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!u || visiveis.length === 0) return <Navigate to="/" replace />;
  const ir = (k: Aba) => { setAba(k); setSp({ t: k }, { replace: true }); };
  return (
    <>
      <div className="ds-tabs2" style={{ margin: "0 0 10px" }}>
        {visiveis.map((a) => <button key={a.k} className={"ds-tab2" + (aba === a.k ? " ds-on" : "")} onClick={() => ir(a.k)}>{a.rotulo}</button>)}
      </div>
      {aba === "fios" && <FioPorCor />}
      {aba === "movimento" && <EstoqueMateriais />}
      {aba === "materiais" && <AbaMateriais />}
    </>
  );
}
