import { useEffect, useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { getUser, podeFuncao } from "../auth";
import { FUNCOES_ABA_ACOMPANHAR } from "../permissoes";
import { Reposicao } from "./Reposicao";
import { EstoqueReposicao } from "./EstoqueReposicao";
import { CriarReposicao } from "./CriarReposicao";
import { ProducaoNecessidade } from "./ProducaoNecessidade";

// ÚNICA entrada "Estoque › Reposição": reúne as 4 telas que existiam, SEM mudar nenhuma regra, rota de API ou permissão.
// Cada aba só aparece para quem já tinha acesso àquela tela antes (mesma permissão do menu antigo).
// As rotas antigas continuam funcionando (links diretos), só saíram do menu.
type Aba = "acompanhar" | "necessidade" | "criar" | "produzir";
const ABAS: { k: Aba; rotulo: string; ok: (u: ReturnType<typeof getUser>) => boolean }[] = [
  { k: "acompanhar", rotulo: "Acompanhar", ok: (u) => FUNCOES_ABA_ACOMPANHAR.some((k) => podeFuncao(u, k)) },
  { k: "necessidade", rotulo: "Necessidade e mínimos", ok: (u) => podeFuncao(u, "reposicao.consultar") },
  { k: "criar", rotulo: "Criar reposição", ok: (u) => podeFuncao(u, "estoque.criar_reposicao") },
  { k: "produzir", rotulo: "Precisa produzir", ok: (u) => podeFuncao(u, "reposicao.consultar") },
];

export function ReposicaoUnificada() {
  const u = getUser();
  const [sp, setSp] = useSearchParams();
  const visiveis = ABAS.filter((a) => a.ok(u));
  const pedida = sp.get("aba") as Aba | null;
  const [aba, setAba] = useState<Aba>(() => (visiveis.find((a) => a.k === pedida) || visiveis[0])?.k || "acompanhar");
  useEffect(() => { const a = visiveis.find((x) => x.k === pedida); if (a && a.k !== aba) setAba(a.k); }, [pedida]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!u || visiveis.length === 0) return <Navigate to="/" replace />;
  const ir = (k: Aba) => { setAba(k); setSp({ aba: k }, { replace: true }); };
  return (
    <>
      <div className="ds-tabs2" style={{ margin: "0 0 10px" }}>
        {visiveis.map((a) => <button key={a.k} className={"ds-tab2" + (aba === a.k ? " ds-on" : "")} onClick={() => ir(a.k)}>{a.rotulo}</button>)}
      </div>
      {aba === "acompanhar" && <Reposicao />}
      {aba === "necessidade" && <EstoqueReposicao />}
      {aba === "criar" && <CriarReposicao />}
      {aba === "produzir" && <ProducaoNecessidade />}
    </>
  );
}
