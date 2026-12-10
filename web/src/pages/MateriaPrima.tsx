import { useEffect, useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { getUser, pode } from "../auth";
import { FioPorCor } from "./FioPorCor";
import { EstoqueMateriais } from "./EstoqueMateriais";
import { AbaMateriais } from "./Cadastros";
import "../tecelagem-nova.css";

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
  const faixa = (
    <div className="tnv-faixa">
      <span className="tnv-fic"><svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M12 3 3 8v8l9 5 9-5V8zM3 8l9 5 9-5M12 13v8" /></svg></span>
      <h1>Matéria-prima</h1>
      <nav className="tnv-ftabs">
        {visiveis.map((a) => <button key={a.k} className={"tnv-ftbtn" + (aba === a.k ? " on" : "")} onClick={() => ir(a.k)}>{a.rotulo}</button>)}
      </nav>
      <span className="tnv-fsp" />
    </div>
  );
  // Estoque de fios usa a página de altura da janela (só a tabela rola); as outras abas mantêm o conteúdo que já tinham.
  if (aba === "fios") return <div className="tnv tnv-app tnv-pg-fios">{faixa}<FioPorCor /></div>;
  return (
    <>
      <div className="tnv tnv-so-faixa">{faixa}</div>
      {aba === "movimento" && <EstoqueMateriais />}
      {aba === "materiais" && <AbaMateriais />}
    </>
  );
}
