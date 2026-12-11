import { useState } from "react";
import type { CardExpedicao, Volume } from "../api";
import { opCodigo, parseVolumes, totalPeso } from "../expedicaoUtil";
import ClienteNome from "./ClienteNome";

const VAZIO: Volume = { tipo: "Caixa", altura: "", largura: "", comprimento: "", peso: "" };

// Formulário de Medidas, Pesos e Volumes (Expedição/Fiscal). Cada linha = 1 volume (caixa/fardo).
// Visual no padrão do sistema (janela interna): cabeçalho azul-marinho, tabela compacta, rodapé cinza.
export function MedidasModal({
  card,
  onFechar,
  onSalvar,
}: {
  card: CardExpedicao;
  onFechar: () => void;
  onSalvar: (vols: Volume[]) => Promise<void> | void;
}) {
  const [vols, setVols] = useState<Volume[]>(() => {
    const v = parseVolumes(card.volumes);
    return v.length ? v : [{ ...VAZIO, tipo: "Caixa" }];
  });
  const [salvando, setSalvando] = useState(false);

  const set = (i: number, campo: keyof Volume, valor: string) =>
    setVols((vs) => vs.map((v, idx) => (idx === i ? { ...v, [campo]: valor } : v)));
  const addLinha = () => setVols((vs) => [...vs, { ...VAZIO }]);
  const removeLinha = (i: number) => setVols((vs) => (vs.length > 1 ? vs.filter((_, idx) => idx !== i) : vs));

  const peso = totalPeso(vols);

  async function salvar() {
    // Mantém só linhas com algum dado preenchido.
    const limpas = vols.filter((v) => v.altura || v.largura || v.comprimento || v.peso);
    setSalvando(true);
    try {
      await onSalvar(limpas);
      onFechar();
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="ds-dlg-bg" onMouseDown={(e) => { if (e.target === e.currentTarget && !salvando) onFechar(); }}>
      <div className="ds-pw" style={{ width: 760 }} role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="ds-pw-t">
          <span className="ds-pw-tt">Medidas, pesos e volumes — {opCodigo(card)}</span>
          <button className="ds-pw-x" title="fechar" disabled={salvando} onClick={onFechar}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
          </button>
        </div>
        <div className="ds-pw-sub"><ClienteNome c={card} linha /> · o Fiscal visualiza este formulário para cotar o frete e emitir a NF.</div>

        <div className="ds-pw-b">
          <table className="ds-rt">
            <thead>
              <tr><th style={{ width: 130 }}>Caixa / Fardo</th><th className="n">Altura (cm)</th><th className="n">Largura (cm)</th><th className="n">Comprim. (cm)</th><th className="n">Peso (kg)</th><th style={{ width: 40 }} /></tr>
            </thead>
            <tbody>
              {vols.map((v, i) => (
                <tr key={i}>
                  <td>
                    <select value={v.tipo} onChange={(e) => set(i, "tipo", e.target.value)}>
                      <option value="Caixa">Caixa</option>
                      <option value="Fardo">Fardo</option>
                    </select>
                  </td>
                  <td className="n"><input className="n" style={{ width: "100%" }} inputMode="decimal" value={v.altura} onChange={(e) => set(i, "altura", e.target.value)} placeholder="—" /></td>
                  <td className="n"><input className="n" style={{ width: "100%" }} inputMode="decimal" value={v.largura} onChange={(e) => set(i, "largura", e.target.value)} placeholder="—" /></td>
                  <td className="n"><input className="n" style={{ width: "100%" }} inputMode="decimal" value={v.comprimento} onChange={(e) => set(i, "comprimento", e.target.value)} placeholder="—" /></td>
                  <td className="n"><input className="n" style={{ width: "100%" }} inputMode="decimal" value={v.peso} onChange={(e) => set(i, "peso", e.target.value)} placeholder="—" /></td>
                  <td><button className="ds-rx" title="Remover linha" onClick={() => removeLinha(i)}>✕</button></td>
                </tr>
              ))}
              <tr className="ds-tot">
                <td>Totais</td>
                <td colSpan={3}>Volumes: {vols.length}</td>
                <td className="n">{peso ? `${peso.toString().replace(".", ",")} kg` : "—"}</td>
                <td />
              </tr>
            </tbody>
          </table>
          <button className="ds-btn ds-sm ds-out" style={{ marginTop: 10 }} onClick={addLinha}>+ Adicionar linha</button>
        </div>

        <div className="ds-df">
          <button className="ds-btn ds-sec" disabled={salvando} onClick={onFechar}>Cancelar</button>
          <button className="ds-btn ds-pri" disabled={salvando} onClick={salvar}>{salvando ? "Salvando…" : "Salvar medidas"}</button>
        </div>
      </div>
    </div>
  );
}
