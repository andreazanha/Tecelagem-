// Troca da forma de pagamento de um pedido que ainda NÃO foi ao Syntech. Só funciona com a senha de uso único
// que o gestor gera (a senha deixa de valer na hora em que é usada). Os juros quem soma é o Syntech.
import { useEffect, useState } from "react";
import { api } from "../api";

export default function TrocarPagamento({ pedidoId, atual, onOk, onFechar }: {
  pedidoId: string; atual: string; onOk: () => void; onFechar: () => void;
}) {
  const [prazos, setPrazos] = useState<{ codigo: string; descricao: string }[]>([]);
  const [cod, setCod] = useState("");
  const [senha, setSenha] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState("");
  useEffect(() => { api.cadastroPrazos().then(setPrazos).catch(() => setErro("Não consegui carregar as formas de pagamento.")); }, []);
  const pronto = !!cod && /^[0-9]{6}$/.test(senha);
  async function trocar() {
    if (!pronto || ocupado) return;
    setOcupado(true); setErro("");
    try { await api.lojaTrocarPagamento(pedidoId, cod, senha); onOk(); }
    catch (e) { setErro((e as Error).message || "Não consegui trocar."); }
    finally { setOcupado(false); }
  }
  return (
    <div className="rj-bg" style={{ zIndex: 100 }} onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="rj" role="dialog" aria-label="Trocar forma de pagamento" style={{ width: "min(460px,96vw)", height: "auto", maxHeight: "92vh" }}>
        <div className="rj-h"><b>Trocar forma de pagamento</b><button type="button" onClick={onFechar}>Fechar</button></div>
        <div className="rj-b">
          <div className="ds-muted" style={{ marginBottom: 10 }}>Forma atual: <b>{atual || "—"}</b>. Os juros da nova forma são somados pelo Syntech.</div>
          <label className="rj-fl" style={{ display: "flex", flexDirection: "column", alignItems: "stretch", gap: 4 }}>
            Nova forma de pagamento
            <select autoFocus value={cod} onChange={(e) => setCod(e.target.value)}>
              <option value="">Escolha…</option>
              {prazos.map((p) => <option key={p.codigo} value={p.codigo}>{p.descricao || p.codigo}</option>)}
            </select>
          </label>
          <label className="rj-fl" style={{ display: "flex", flexDirection: "column", alignItems: "stretch", gap: 4, marginTop: 10 }}>
            Senha de autorização (6 números, uso único)
            <input type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={senha} onChange={(e) => setSenha(e.target.value.replace(/[^0-9]/g, ""))} />
          </label>
          {erro ? <div style={{ color: "var(--ds-red)", marginTop: 10 }}>{erro}</div> : null}
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 12 }}>
            <button className="ds-btn ds-sec" onClick={onFechar}>Voltar</button>
            <button className="ds-btn ds-pri" disabled={!pronto || ocupado} onClick={trocar}>Trocar forma de pagamento</button>
          </div>
        </div>
      </div>
    </div>
  );
}
