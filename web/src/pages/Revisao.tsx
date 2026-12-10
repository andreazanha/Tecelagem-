import { useEffect, useState } from "react";
import { Quadro, type QuadroCfg, type ColCfg } from "../components/Quadro";
import { api } from "../api";
import { lerCache, gravarCache } from "../cacheTela";

// Revisão é organizada por REVISADORA: cada coluna é uma revisadora interna
// (Cadastros › Operadores, setor Revisão). Operadores de "Todos os setores" não
// viram coluna (ficam só como quem opera/confirma a senha).
const BASE: Omit<QuadroCfg, "colunas"> = {
  setor: "revisao",
  titulo: "Revisão",
  painel: true,
  painelPessoas: true,
  painelPE: true,
  painelIcone: "🔍",
  fazerLabel: "Revisar",
  fazendoLabel: "Revisando",
  proxSetor: "expedicao",
  proxSetorReposicao: "estoque", // reposição, ao sair da Revisão, volta p/ o Estoque dar entrada
  pedeMaquina: false,
  recursoLabel: "Revisadora",
  recursoTotal: 6,
  statRecursoLabel: "Revisadoras",
  statFila: "Aguardando",
  statFazendo: "Revisando",
  statPronto: "—",
  mostrarMaquinas: false,
  enviarLabel: "Enviar p/ expedição ▶",
  setorDefeito: "costura", // "Voltou com defeito" devolve à costureira que fez
  agruparPorPedido: true, // junta kit + Parte 1/2/Única do mesmo pedido num card só
  nota: "Cada coluna é uma revisadora. Revisar → coluna dela → Enviar p/ expedição. Com defeito, devolve para a costureira que fez.",
};

export function Revisao() {
  const [revisadoras, setRevisadoras] = useState<string[]>(() => lerCache<string[]>("pessoas:revisao") ?? []);

  useEffect(() => {
    // Só operadores do setor EXATO "revisao" (exclui os de "Todos os setores").
    api
      .listarOperadores("revisao", true)
      .then((l) => { const n = l.filter((o) => (o.setor || "") === "revisao").map((o) => o.nome); setRevisadoras(n); gravarCache("pessoas:revisao", n); })
      .catch(() => {});
  }, []);

  const colunas: ColCfg[] = [
    { cor: "prioridade", titulo: "Passar na frente", sub: "Urgentes / clientes atrasados", status: "aguardando", acao: "fazer", somentePrioridade: true },
    { cor: "aguardando", titulo: "Aguardando para revisar", sub: "Chegou da costura", status: "aguardando", operador: "", acao: "fazer", botaoLabel: "Revisar ▶" },
    ...revisadoras.map<ColCfg>((nome) => ({
      cor: "fazendo",
      titulo: nome,
      sub: "Revisadora",
      status: "fazendo",
      operador: nome,
      acao: "enviar",
      acaoExtra: "devolverDefeito",
    })),
  ];

  return <Quadro cfg={{ ...BASE, nota: revisadoras.length ? BASE.nota : SEM, colunas, pessoas: revisadoras }} />;
}

const SEM =
  "⚠️ Nenhuma revisadora cadastrada. Cadastre em Cadastros › Operadores com setor 'Revisão' — cada revisadora vira uma coluna aqui. (Operadores de 'Todos os setores' não viram coluna.)";
