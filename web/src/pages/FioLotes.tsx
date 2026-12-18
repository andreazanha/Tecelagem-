// LOTES DE FIO: cada entrada de fio recebe um código interno LF-ano-número. Só rastreabilidade (não mexe no estoque).
import { useEffect, useMemo, useState } from "react";
import { api, type FioLote } from "../api";
import { dialog } from "../ds/dialog";

const dh = (v: string | null) => { const m = String(v || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : "—"; };

export default function FioLotes() {
  const [d, setD] = useState<{ lotes: FioLote[]; cores: string[]; pode_criar: boolean } | null>(null);
  const [busca, setBusca] = useState("");
  const [f, setF] = useState({ cor: "", quantidade_kg: "", fornecedor: "", nota_fiscal: "", lote_fornecedor: "", data_entrada: "", obs: "" });
  const [ocupado, setOcupado] = useState(false);
  const carregar = () => api.fioLotes().then(setD).catch((e) => dialog.erro("Não foi possível carregar", (e as Error).message));
  useEffect(() => { carregar(); }, []);
  const q = busca.trim().toLowerCase();
  const lista = useMemo(() => (d?.lotes || []).filter((l) => !q || `${l.codigo} ${l.cor} ${l.fornecedor || ""} ${l.nota_fiscal || ""} ${l.lote_fornecedor || ""}`.toLowerCase().includes(q)), [d, q]);
  async function criar() {
    setOcupado(true);
    try { const r = await api.fioLoteCriar(f); dialog.sucesso("Lote registrado", `Código ${r.codigo}`); setF({ ...f, quantidade_kg: "", nota_fiscal: "", lote_fornecedor: "", obs: "" }); carregar(); }
    catch (e) { dialog.erro("Não foi possível registrar", (e as Error).message); } finally { setOcupado(false); }
  }
  async function inativar(l: FioLote) {
    if (!(await dialog.confirmarTexto(`Inativar o lote ${l.codigo}? O código não é reaproveitado.`))) return;
    try { await api.fioLoteInativar(l.id); carregar(); } catch (e) { dialog.erro("Não foi possível inativar", (e as Error).message); }
  }
  if (!d) return <div className="ds-cc-vazio">Carregando…</div>;
  return (
    <div className="ds-cc">
      <section className="ds-cc-bloco"><h3>Lotes de fio</h3>
        <div className="ds-cc-aviso">Cada entrada de fio recebe um código interno (LF-ano-número). Este cadastro só serve para rastrear: não altera o estoque de fio. A composição fica guardada no lote do jeito que estava no dia do cadastro.</div>
        {d.pode_criar && <div style={{ padding: 12, display: "grid", gridTemplateColumns: "repeat(4, minmax(0,1fr))", gap: 10 }}>
          <div className="ds-field"><label>Cor do fio</label><select value={f.cor} onChange={(e) => setF({ ...f, cor: e.target.value })}><option value="">Escolha…</option>{d.cores.map((c) => <option key={c}>{c}</option>)}</select></div>
          <div className="ds-field"><label>Quantidade (kg)</label><input type="number" min="0" step="any" value={f.quantidade_kg} onChange={(e) => setF({ ...f, quantidade_kg: e.target.value })} /></div>
          <div className="ds-field"><label>Data de entrada</label><input type="date" value={f.data_entrada} onChange={(e) => setF({ ...f, data_entrada: e.target.value })} /></div>
          <div className="ds-field"><label>Fornecedor</label><input value={f.fornecedor} onChange={(e) => setF({ ...f, fornecedor: e.target.value })} /></div>
          <div className="ds-field"><label>Nota fiscal</label><input value={f.nota_fiscal} onChange={(e) => setF({ ...f, nota_fiscal: e.target.value })} /></div>
          <div className="ds-field"><label>Lote do fornecedor</label><input value={f.lote_fornecedor} onChange={(e) => setF({ ...f, lote_fornecedor: e.target.value })} /></div>
          <div className="ds-field" style={{ gridColumn: "span 2" }}><label>Observações</label><input value={f.obs} onChange={(e) => setF({ ...f, obs: e.target.value })} /></div>
          <div><button className="ds-btn ds-pri" disabled={ocupado || !f.cor} onClick={criar}>Registrar lote</button></div>
        </div>}
        <div style={{ padding: "0 12px 10px" }}><input placeholder="Procurar por código, cor, fornecedor ou nota…" value={busca} onChange={(e) => setBusca(e.target.value)} style={{ width: "100%", height: 32, border: "1px solid var(--ds-line)", padding: "0 8px", boxSizing: "border-box" }} /></div>
        <div style={{ overflowX: "auto" }}><table className="ds-cc-tab"><thead><tr><th>Código</th><th>Cor</th><th>Fio / composição</th><th className="r">Kg</th><th>Entrada</th><th>Fornecedor</th><th>NF</th><th>Lote forn.</th><th>Situação</th><th /></tr></thead><tbody>
          {lista.length === 0 && <tr><td colSpan={10} className="ds-cc-vazio">Nenhum lote registrado.</td></tr>}
          {lista.map((l) => <tr key={l.id}><td><b>{l.codigo}</b></td><td>{l.cor}</td><td>{l.fio_nome || "—"}{l.composicao ? ` · ${l.composicao}` : <span style={{ color: "var(--ds-red)" }}> · sem fibras</span>}</td><td className="r">{l.quantidade_kg ?? "—"}</td><td>{dh(l.data_entrada)}</td><td>{l.fornecedor || "—"}</td><td>{l.nota_fiscal || "—"}</td><td>{l.lote_fornecedor || "—"}</td>
            <td><span className={"ds-badge " + (l.situacao === "ativo" ? "ds-prod" : "ds-lib")}>{l.situacao === "ativo" ? "Ativo" : "Inativo"}</span></td>
            <td className="r">{l.situacao === "ativo" && <button className="ds-btn ds-sm ds-sec" onClick={() => inativar(l)}>Inativar</button>}</td></tr>)}
        </tbody></table></div>
      </section>
    </div>
  );
}
