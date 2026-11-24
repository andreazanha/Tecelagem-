import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";

// Faixa de AVISO no topo do PCP › Pedidos: reposição que já ficou PRONTA mas ainda SEM ENTRADA
// no Syntech (o saldo não subiu desde o dia seguinte). Como a entrada é manual, o saldo pode
// ficar atrasado e o PCP mandar produzir de novo à toa — por isso o aviso aparece aqui, pra
// quem monta o pedido. SOME sozinho quando a entrada é feita (o saldo sobe no Syntech) ou quando
// marcam "entrada feita" na Separação Pronta Entrega. Reconfere a cada 2 min (ritmo da ponte).
type Item = { modelo: string; cor: string; qtd: number };

export function AvisoEntradaPendente() {
  const nav = useNavigate();
  const [total, setTotal] = useState(0);
  const [itens, setItens] = useState<Item[]>([]);

  useEffect(() => {
    let vivo = true;
    const buscar = () => api.reposicaoAviso()
      .then((r) => { if (!vivo) return; setTotal(r.total || 0); setItens((r.itens || []).slice(0, 6)); })
      .catch(() => {});
    buscar();
    const t = setInterval(buscar, 120000);
    return () => { vivo = false; clearInterval(t); };
  }, []);

  if (!total) return null;
  const resumo = itens.map((it) => `${it.modelo}${it.cor ? " " + it.cor : ""} (${it.qtd})`).join(" · ");

  return (
    <div style={{ margin: "0 0 12px", padding: "12px 14px", background: "#fffbeb", border: "1px solid #fde68a", borderLeft: "4px solid #f59e0b", borderRadius: 10, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
      <div style={{ fontSize: 22, lineHeight: 1 }}>⚠️</div>
      <div style={{ flex: 1, minWidth: 220 }}>
        <div style={{ fontWeight: 700, color: "#92400e" }}>
          {total} reposiç{total > 1 ? "ões prontas" : "ão pronta"} sem entrada no Syntech
        </div>
        <div style={{ fontSize: 12.5, color: "#a16207", marginTop: 2 }}>
          O saldo pode estar desatualizado — confira antes de mandar produzir de novo.
          {resumo && <span> {resumo}{total > itens.length ? " …" : ""}</span>}
        </div>
      </div>
      <button className="btn btn-primary" style={{ background: "#b45309", borderColor: "#b45309" }} onClick={() => nav("/estoque")}>
        Ver na Separação ▶
      </button>
    </div>
  );
}
