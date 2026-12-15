// Incluir ou tirar peças de um item do pedido (antes do Syntech e antes da Expedição). Só funciona com a senha de uso único que o gestor gera.
// A senha deixa de valer na hora em que é usada. Tirar peça: só as que ainda não foram bipadas/separadas.
import { useEffect, useState } from "react";
import { api, type LojaPedidoCompleto } from "../api";

export default function AjustarPecas({ pedidoId, onOk, onFechar }: { pedidoId: string; onOk: (msg: string) => void; onFechar: () => void }) {
  const [d, setD] = useState<LojaPedidoCompleto | null>(null);
  const [itemId, setItemId] = useState("");
  const [qtd, setQtd] = useState("");
  const [setor, setSetor] = useState("");
  const [motivo, setMotivo] = useState("");
  const [senha, setSenha] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState("");
  useEffect(() => { api.lojaPedidoCompleto(pedidoId).then(setD).catch(() => setErro("Não consegui carregar o pedido.")); }, [pedidoId]);
  const itens = (d?.itens || []).filter((i) => !Number(i.kit) && !/^(KT|ED)\d/i.test(String(i.ref || "")));
  const item = itens.find((i) => i.id === itemId);
  // setores onde há peças deste pedido (para dizer onde a peça entra ou sai)
  const setores = d?.producao?.setores_pecas?.length ? d.producao.setores_pecas : [...new Map((d?.producao?.partes || []).filter((p) => Number(p.pecas) > 0).map((p) => [p.setor, p])).values()];
  const SETOR: Record<string, string> = { tecelagem: "Tecelagem", passadoria: "Passadoria", corte: "Corte", costura: "Costura", revisao: "Revisão" };
  const nova = Math.trunc(Number(qtd));
  const delta = item && qtd !== "" && Number.isFinite(nova) ? nova - Number(item.qtd) : 0;
  const precisaSetor = setores.length > 0;
  const pronto = !!item && qtd !== "" && delta !== 0 && nova >= 0 && !!motivo.trim() && /^[0-9]{6}$/.test(senha) && (!precisaSetor || !!setor);
  async function gravar() {
    if (!pronto || ocupado || !item) return;
    setOcupado(true); setErro("");
    try {
      const r = await api.lojaAjustarPecas(pedidoId, { item_id: item.id, nova_qtd: nova, setor, motivo: motivo.trim(), senha });
      onOk((delta > 0 ? "Peças incluídas." : "Peças retiradas.") + (r.codigos_novos.length ? " Códigos novos: " + r.codigos_novos.join(", ") + "." : "") + (r.codigos_anulados.length ? " Códigos anulados: " + r.codigos_anulados.join(", ") + "." : "") + " A senha foi usada e não vale mais.");
    } catch (e) { setErro((e as Error).message || "Não consegui ajustar."); }
    finally { setOcupado(false); }
  }
  return (
    <div className="rj-bg" style={{ zIndex: 100 }} onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="rj" role="dialog" aria-label="Ajustar peças do pedido" style={{ width: "min(520px,96vw)", height: "auto", maxHeight: "92vh" }}>
        <div className="rj-h"><b>Incluir ou tirar peças</b><button type="button" onClick={onFechar}>Fechar</button></div>
        <div className="rj-b">
          <div className="ds-muted" style={{ marginBottom: 10 }}>Só vale antes de o pedido ir ao Syntech e antes da Expedição. Tirar só vale para peça ainda não bipada.</div>
          <label className="rj-fl" style={{ display: "flex", flexDirection: "column", alignItems: "stretch", gap: 4 }}>
            Item
            <select autoFocus value={itemId} onChange={(e) => { setItemId(e.target.value); setQtd(""); }}>
              <option value="">Escolha…</option>
              {itens.map((i) => <option key={i.id} value={i.id}>{(i.produto || i.ref || "Item") + " · " + (i.cor_grade || "—") + " · hoje " + i.qtd}</option>)}
            </select>
          </label>
          <label className="rj-fl" style={{ display: "flex", flexDirection: "column", alignItems: "stretch", gap: 4, marginTop: 10 }}>
            Nova quantidade do item {item ? "(hoje " + item.qtd + ")" : ""}
            <input type="number" min={0} inputMode="numeric" value={qtd} disabled={!item} onChange={(e) => setQtd(e.target.value)} />
          </label>
          {item && delta !== 0 ? <div style={{ marginTop: 6, fontWeight: 600 }}>{delta > 0 ? "Incluir " + delta + " peça(s)" : "Tirar " + -delta + " peça(s)"}</div> : null}
          {precisaSetor ? (
            <label className="rj-fl" style={{ display: "flex", flexDirection: "column", alignItems: "stretch", gap: 4, marginTop: 10 }}>
              Em qual setor a peça {delta < 0 ? "sai" : "entra"}?
              <select value={setor} onChange={(e) => setSetor(e.target.value)}>
                <option value="">Escolha…</option>
                {setores.map((p) => <option key={p.setor} value={p.setor}>{(SETOR[p.setor] || p.setor) + " · " + p.pecas + " peça(s)"}</option>)}
              </select>
            </label>
          ) : null}
          <label className="rj-fl" style={{ display: "flex", flexDirection: "column", alignItems: "stretch", gap: 4, marginTop: 10 }}>
            Motivo (fica no Histórico do pedido)
            <input type="text" maxLength={200} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
          </label>
          <label className="rj-fl" style={{ display: "flex", flexDirection: "column", alignItems: "stretch", gap: 4, marginTop: 10 }}>
            Senha de autorização (6 números, uso único)
            <input type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={senha} onChange={(e) => setSenha(e.target.value.replace(/[^0-9]/g, ""))} />
          </label>
          {erro ? <div style={{ color: "var(--ds-red)", marginTop: 10 }}>{erro}</div> : null}
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 12 }}>
            <button className="ds-btn ds-sec" onClick={onFechar}>Voltar</button>
            <button className="ds-btn ds-pri" disabled={!pronto || ocupado} onClick={gravar}>{delta < 0 ? "Tirar peças" : "Incluir peças"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
