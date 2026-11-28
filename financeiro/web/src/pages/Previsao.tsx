import { useEffect, useState } from "react";
import { api, fmtMoeda, fmtData } from "../api";
import { Icon } from "../ui";

interface Dia { dia: string; total: number; qtd: number }
interface ContaBanco { id: string; nome: string; banco: string | null; saldo_atual: number }

export default function Previsao() {
  const [dias, setDias] = useState<Dia[]>([]);
  const [vencidas, setVencidas] = useState<{ total: number; qtd: number }>({ total: 0, qtd: 0 });
  const [bancos, setBancos] = useState<ContaBanco[]>([]);
  const [saldoTotal, setSaldoTotal] = useState(0);
  const [janela, setJanela] = useState(30);
  const [carregando, setCarregando] = useState(true);

  async function carregar() {
    setCarregando(true);
    try {
      const [prev, bank] = await Promise.all([
        api.get<{ dias: Dia[]; vencidas: { total: number; qtd: number } }>("/dashboard/previsao?dias=" + janela),
        api.get<{ contas: ContaBanco[]; total: number }>("/dashboard/bancos"),
      ]);
      setDias(prev.dias); setVencidas(prev.vencidas); setBancos(bank.contas); setSaldoTotal(bank.total);
    } catch {}
    setCarregando(false);
  }
  useEffect(() => { carregar(); /* eslint-disable-next-line */ }, [janela]);

  const totalPrevisto = dias.reduce((s, d) => s + d.total, 0);
  const maxDia = Math.max(1, ...dias.map((d) => d.total));

  return (
    <div>
      <div className="ds-pagehd" style={{ display: "flex", alignItems: "center", marginBottom: 14 }}>
        <div>
          <div className="ds-crumb">Financeiro</div>
          <h1 className="ds-title">Previsão de pagamentos</h1>
        </div>
        <div style={{ flex: 1 }} />
        <div className="ds-field" style={{ width: 170 }}>
          <label>Janela</label>
          <select value={janela} onChange={(e) => setJanela(Number(e.target.value))}>
            <option value={15}>Próximos 15 dias</option>
            <option value={30}>Próximos 30 dias</option>
            <option value={60}>Próximos 60 dias</option>
            <option value={90}>Próximos 90 dias</option>
          </select>
        </div>
      </div>

      <div className="ds-kpis">
        <div className="ds-kpi" style={{ cursor: "default" }}>
          <span className="ds-ic ds-ic-teal"><Icon n="bank" size={20} /></span>
          <span><span className="ds-kl">Saldo em contas</span><div className="ds-kn">{fmtMoeda(saldoTotal)}</div></span>
        </div>
        <div className="ds-kpi" style={{ cursor: "default" }}>
          <span className="ds-ic ds-ic-red"><Icon n="alert" size={20} /></span>
          <span><span className="ds-kl">Já vencidas</span><div className="ds-kn">{fmtMoeda(vencidas.total)}</div><span className="ds-kl" style={{ fontWeight: 500 }}>{vencidas.qtd} conta(s)</span></span>
        </div>
        <div className="ds-kpi" style={{ cursor: "default" }}>
          <span className="ds-ic ds-ic-blue"><Icon n="calendar" size={20} /></span>
          <span><span className="ds-kl">A vencer na janela</span><div className="ds-kn">{fmtMoeda(totalPrevisto)}</div></span>
        </div>
        <div className="ds-kpi" style={{ cursor: "default" }}>
          <span className="ds-ic ds-ic-orange"><Icon n="money" size={20} /></span>
          <span><span className="ds-kl">Projeção após pagar</span><div className="ds-kn">{fmtMoeda(saldoTotal - vencidas.total - totalPrevisto)}</div></span>
        </div>
      </div>

      <div className="ds-sec-box">
        <div className="ds-sec-h"><span className="ds-name">Pagamentos por dia</span><span className="ds-count">próximos {janela} dias</span></div>
        <div style={{ padding: 4 }}>
          {carregando ? <div className="ds-empty">Carregando…</div>
            : dias.length === 0 ? <div className="ds-empty">Nenhum pagamento previsto nesta janela.</div>
            : dias.map((d) => (
              <div key={d.dia} style={{ display: "flex", alignItems: "center", gap: 12, padding: "9px 14px", borderBottom: "1px solid var(--ds-rowline)" }}>
                <span className="ds-num" style={{ width: 92, fontWeight: 600 }}>{fmtData(d.dia)}</span>
                <span className="ds-muted" style={{ width: 70, fontSize: 12.5 }}>{d.qtd} conta(s)</span>
                <span style={{ flex: 1, height: 10, background: "var(--ds-raised)", borderRadius: 6, overflow: "hidden" }}>
                  <span style={{ display: "block", height: "100%", width: `${Math.round((d.total / maxDia) * 100)}%`, background: "var(--ds-teal)" }} />
                </span>
                <span className="ds-num" style={{ width: 120, textAlign: "right", fontWeight: 700 }}>{fmtMoeda(d.total)}</span>
              </div>
            ))}
        </div>
      </div>

      <div className="ds-sec-box">
        <div className="ds-sec-h"><span className="ds-name">Contas bancárias</span></div>
        <div style={{ padding: 4 }}>
          {bancos.length === 0 ? <div className="ds-empty">Nenhuma conta cadastrada. Cadastre em <b>Cadastros › Contas bancárias</b>.</div>
            : bancos.map((b) => (
              <div key={b.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 14px", borderBottom: "1px solid var(--ds-rowline)" }}>
                <span style={{ fontWeight: 600 }}>{b.nome}</span>
                {b.banco && <span className="ds-muted" style={{ fontSize: 12.5 }}>{b.banco}</span>}
                <span style={{ flex: 1 }} />
                <span className="ds-num" style={{ fontWeight: 700, color: b.saldo_atual < 0 ? "var(--ds-red)" : "var(--ds-ink)" }}>{fmtMoeda(b.saldo_atual)}</span>
              </div>
            ))}
        </div>
      </div>

      <div className="ds-muted" style={{ fontSize: 12.5, marginTop: 4 }}>
        A previsão usa os vencimentos das contas em aberto. Mais pra frente ela também vai considerar os <b>recebimentos</b> (vendas/faturamento do Syntech) e as <b>antecipações de duplicatas</b>.
      </div>
    </div>
  );
}
