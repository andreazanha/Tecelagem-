// PRAZOS DA CARTEIRA DO REPRESENTANTE (só Master): quando um cliente é Recorrente, Novo ou Inativo.
// Vale para a lista "Minha carteira" da área do representante. Conta só pedidos FATURADOS no Syntech.
import { useEffect, useState } from "react";
import { api } from "../api";

export default function CarteiraRegras() {
  const [v, setV] = useState<{ dias: string; meses: string; min: string } | null>(null);
  const [msg, setMsg] = useState("");
  const [salvando, setSalvando] = useState(false);
  const ler = (r: { diasRecente: number; mesesJanela: number; minRecorrente: number }) => setV({ dias: String(r.diasRecente), meses: String(r.mesesJanela), min: String(r.minRecorrente) });
  useEffect(() => { api.carteiraRegras().then((r) => ler(r.regras)).catch((e) => setMsg((e as Error).message || "Não consegui carregar.")); }, []);

  async function salvar() {
    if (!v) return;
    setSalvando(true); setMsg("");
    try { ler((await api.carteiraRegrasSalvar({ diasRecente: Number(v.dias), mesesJanela: Number(v.meses), minRecorrente: Number(v.min) })).regras); setMsg("Salvo. Vale na próxima vez que o representante abrir a carteira."); }
    catch (e) { setMsg((e as Error).message || "Não consegui salvar."); }
    finally { setSalvando(false); }
  }

  const campo = (rotulo: string, k: "dias" | "meses" | "min", unidade: string) => (
    <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 600, color: "var(--ds-muted)", textTransform: "none", letterSpacing: 0 }}>
      {rotulo}
      <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <input inputMode="numeric" value={v?.[k] ?? ""} onChange={(e) => setV((x) => (x ? { ...x, [k]: e.target.value.replace(/\D/g, "").slice(0, 4) } : x))} style={{ width: 80, height: 32, border: "1px solid #cfd7e3", borderRadius: 4, padding: "0 8px", font: "inherit", fontSize: 14 }} />
        <span style={{ fontWeight: 500 }}>{unidade}</span>
      </span>
    </label>
  );

  return (
    <div style={{ maxWidth: 820, marginBottom: 18 }}>
      <p className="rj-nota" style={{ marginTop: 0 }}>Classificação dos clientes na <b>Minha carteira</b> do representante. Conta somente pedidos <b>faturados no Syntech</b>.</p>
      {v ? (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 18, alignItems: "flex-end" }}>
          {campo("Comprou recentemente: até", "dias", "dias (depois disso: Inativo)")}
          {campo("Período para contar compras", "meses", "meses")}
          {campo("Recorrente a partir de", "min", "compras no período")}
          <button type="button" className="rj-btn sm pri" disabled={salvando} onClick={salvar}>{salvando ? "Salvando…" : "Salvar prazos"}</button>
        </div>
      ) : !msg && <div className="rj-nota">Carregando…</div>}
      {msg && <div className="rj-nota">{msg}</div>}
    </div>
  );
}
