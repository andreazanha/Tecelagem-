import { useEffect, useState } from "react";
import { api, fmtMoeda, fmtData } from "../api";
import { Icon } from "../ui";

interface CatLinha { categoria: string; qtd: number; total: number; pago: number; em_aberto: number }
interface ContaLinha { id: string; descricao: string; credor_nome: string | null; categoria_nome: string | null; documento: string | null; valor: number; valor_pago: number; vencimento: string; status: string }
interface Rel {
  periodo: { de: string | null; ate: string | null };
  a_pagar_total: number; a_pagar_em_aberto: number;
  pago_total: number; pago_juros: number; pago_desconto: number; pago_qtd: number;
  por_categoria: CatLinha[]; por_status: { status: string; qtd: number; total: number }[]; contas: ContaLinha[];
}

function primeiroDiaMes(): string { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`; }
function hojeISO(): string { return new Date().toISOString().slice(0, 10); }

const LABEL_STATUS: Record<string, string> = { aberta: "Em aberto", parcial: "Parcial", paga: "Paga", cancelada: "Cancelada" };

export default function Relatorios() {
  const [de, setDe] = useState(primeiroDiaMes());
  const [ate, setAte] = useState(hojeISO());
  const [categoria, setCategoria] = useState("");
  const [cats, setCats] = useState<{ id: string; nome: string }[]>([]);
  const [rel, setRel] = useState<Rel | null>(null);
  const [carregando, setCarregando] = useState(false);

  async function carregar() {
    setCarregando(true);
    try {
      const p = new URLSearchParams();
      if (de) p.set("de", de); if (ate) p.set("ate", ate); if (categoria) p.set("categoria_id", categoria);
      const r = await api.get<Rel>("/contas-pagar/relatorio?" + p.toString());
      setRel(r);
    } catch {}
    setCarregando(false);
  }
  useEffect(() => { api.get<{ categorias: any[] }>("/cadastros/categorias").then((r) => setCats(r.categorias)).catch(() => {}); }, []);
  useEffect(() => { carregar(); /* eslint-disable-next-line */ }, [de, ate, categoria]);

  function exportarCSV() {
    if (!rel) return;
    const br = (n: number) => (Number(n) || 0).toFixed(2).replace(".", ",");
    const linhas: string[] = [];
    linhas.push("Relatório de Contas a Pagar");
    linhas.push(`Período;${fmtData(de)} a ${fmtData(ate)}`);
    linhas.push("");
    linhas.push("Por categoria");
    linhas.push("Categoria;Qtd;Valor;Pago;Em aberto");
    rel.por_categoria.forEach((c) => linhas.push(`${c.categoria};${c.qtd};${br(c.total)};${br(c.pago)};${br(c.em_aberto)}`));
    linhas.push("");
    linhas.push("Contas");
    linhas.push("Vencimento;Descrição;Credor;Categoria;Documento;Valor;Pago;Situação");
    rel.contas.forEach((c) => linhas.push([fmtData(c.vencimento), c.descricao, c.credor_nome || "", c.categoria_nome || "", c.documento || "", br(c.valor), br(c.valor_pago), LABEL_STATUS[c.status] || c.status].map((x) => String(x).replace(/;/g, ",")).join(";")));
    const blob = new Blob(["﻿" + linhas.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `contas-a-pagar_${de}_a_${ate}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div>
      <div className="ds-pagehd no-print" style={{ display: "flex", alignItems: "center", marginBottom: 14 }}>
        <div><div className="ds-crumb">Financeiro</div><h1 className="ds-title">Relatórios</h1></div>
        <div style={{ flex: 1 }} />
        <button className="ds-btn ds-sec" onClick={() => window.print()}><Icon n="print" />Imprimir / PDF</button>
        <button className="ds-btn ds-out" onClick={exportarCSV} style={{ marginLeft: 8 }}><Icon n="download" />Exportar Excel</button>
      </div>

      <div className="ds-toolbar no-print">
        <div className="ds-field"><label>De</label><input type="date" value={de} onChange={(e) => setDe(e.target.value)} /></div>
        <div className="ds-field"><label>Até</label><input type="date" value={ate} onChange={(e) => setAte(e.target.value)} /></div>
        <div className="ds-field ds-grow"><label>Categoria</label>
          <select value={categoria} onChange={(e) => setCategoria(e.target.value)}>
            <option value="">Todas</option>
            {cats.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </div>
        <div className="ds-sp" />
        <button className="ds-btn ds-ghost" onClick={() => { setDe(primeiroDiaMes()); setAte(hojeISO()); setCategoria(""); }}>Este mês</button>
      </div>

      <div className="rel-print">
        <div className="rel-h">
          <span className="rt">Contas a Pagar</span>
          <span className="rp">Período: {fmtData(de)} a {fmtData(ate)}{categoria ? ` · ${cats.find((c) => c.id === categoria)?.nome || ""}` : ""}</span>
        </div>

        {carregando || !rel ? <div className="ds-empty">Carregando…</div> : (
          <>
            <div className="ds-summary" style={{ marginBottom: 18 }}>
              <div><div className="ds-sv">{fmtMoeda(rel.a_pagar_total)}</div><div className="ds-sl">A pagar no período</div></div>
              <div><div className="ds-sv">{fmtMoeda(rel.a_pagar_em_aberto)}</div><div className="ds-sl">Ainda em aberto</div></div>
              <div><div className="ds-sv">{fmtMoeda(rel.pago_total)}</div><div className="ds-sl">Pago no período ({rel.pago_qtd})</div></div>
              <div><div className="ds-sv">{fmtMoeda(rel.pago_juros)}</div><div className="ds-sl">Juros pagos</div></div>
              <div><div className="ds-sv">{fmtMoeda(rel.pago_desconto)}</div><div className="ds-sl">Descontos obtidos</div></div>
            </div>

            <h3 className="ds-h" style={{ margin: "0 0 6px" }}>Por categoria</h3>
            <table className="rel-tab">
              <thead><tr><th>Categoria</th><th className="r">Contas</th><th className="r">Valor</th><th className="r">Pago</th><th className="r">Em aberto</th></tr></thead>
              <tbody>
                {rel.por_categoria.length === 0 ? <tr><td colSpan={5} style={{ textAlign: "center", color: "var(--ds-muted)" }}>Nenhuma conta no período.</td></tr>
                  : rel.por_categoria.map((c) => (
                    <tr key={c.categoria}><td>{c.categoria}</td><td className="r">{c.qtd}</td><td className="r">{fmtMoeda(c.total)}</td><td className="r">{fmtMoeda(c.pago)}</td><td className="r">{fmtMoeda(c.em_aberto)}</td></tr>
                  ))}
              </tbody>
              {rel.por_categoria.length > 0 && (
                <tfoot><tr><td>Total</td><td className="r">{rel.por_categoria.reduce((s, c) => s + c.qtd, 0)}</td><td className="r">{fmtMoeda(rel.a_pagar_total)}</td><td className="r">{fmtMoeda(rel.a_pagar_total - rel.a_pagar_em_aberto)}</td><td className="r">{fmtMoeda(rel.a_pagar_em_aberto)}</td></tr></tfoot>
              )}
            </table>

            <h3 className="ds-h" style={{ margin: "20px 0 6px" }}>Contas no período (por vencimento)</h3>
            <table className="rel-tab">
              <thead><tr><th>Vencimento</th><th>Descrição</th><th>Categoria</th><th className="r">Valor</th><th className="r">Em aberto</th><th>Situação</th></tr></thead>
              <tbody>
                {rel.contas.length === 0 ? <tr><td colSpan={6} style={{ textAlign: "center", color: "var(--ds-muted)" }}>Nenhuma conta no período.</td></tr>
                  : rel.contas.map((c) => (
                    <tr key={c.id}>
                      <td>{fmtData(c.vencimento)}</td>
                      <td>{c.descricao}{c.credor_nome ? ` — ${c.credor_nome}` : ""}</td>
                      <td>{c.categoria_nome || "—"}</td>
                      <td className="r">{fmtMoeda(c.valor)}</td>
                      <td className="r">{fmtMoeda(c.valor - c.valor_pago)}</td>
                      <td>{LABEL_STATUS[c.status] || c.status}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </>
        )}
      </div>
    </div>
  );
}
