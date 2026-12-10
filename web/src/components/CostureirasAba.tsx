// Aba "Costureiras" da janela do Corte (produção parcial v2): escolher costureira e quantas peças de cada linha vão.
// Cada envio gera o próprio romaneio. Só aparece em pedido que usa o livro de saldos.
import { useEffect, useRef, useState } from "react";
import { api, type CosturaDoPedido } from "../api";
import { abrirPdf, brl } from "../romaneiosUtil";
import { dialog } from "../ds/dialog";

export function CostureirasAba({ pedidoId, parte, titulo, podeEnviar, onEnviado }: { pedidoId: string; parte: string; titulo?: string; podeEnviar: boolean; onEnviado?: () => void }) {
  const [dados, setDados] = useState<CosturaDoPedido | null>(null);
  const [pessoas, setPessoas] = useState<string[]>([]);
  const [pessoa, setPessoa] = useState("");
  const [dataRetorno, setDataRetorno] = useState("");
  const [volumes, setVolumes] = useState("");
  const [qtd, setQtd] = useState<Record<string, string>>({}); // chave → quantidade digitada ("" = não vai)
  const [msg, setMsg] = useState<{ t: string; erro?: boolean } | null>(null);
  const [enviando, setEnviando] = useState(false);
  const reqId = useRef(crypto.randomUUID()); // o mesmo clique repetido não cria dois romaneios

  const carregar = () => api.costuraDoPedido(pedidoId, parte).then(setDados).catch((e) => setMsg({ t: (e as Error).message, erro: true }));
  useEffect(() => {
    carregar();
    api.listarPrestadores()
      .then((l) => setPessoas(l.filter((x) => (x.servico || "") === "costura" && Number(x.ativo ?? 1) !== 0).map((x) => x.nome)))
      .catch(() => {});
  }, [pedidoId, parte]);

  if (!dados) return <div className="tnv-win-vaz">{msg?.t || "Carregando…"}</div>;
  const disponiveis = (dados.linhas || []).filter((l) => !l.aguardando_corte);
  const esperando = (dados.linhas || []).filter((l) => l.aguardando_corte);
  const escolhidas = disponiveis.map((l) => ({ chave: l.chave, qtd: Number(qtd[l.chave] || 0), max: l.qtd })).filter((l) => l.qtd > 0);
  const invalidas = escolhidas.some((l) => !Number.isInteger(l.qtd) || l.qtd > l.max);
  const total = escolhidas.reduce((s, l) => s + l.qtd, 0);
  const pronto = !!dados.cortado && !!dados.ativo && podeEnviar;

  async function enviar() {
    if (enviando || !pessoa || !total || invalidas) return;
    if (!(await dialog.confirmar({ titulo: "Enviar à costureira?", texto: `${total} peça(s) para ${pessoa}. O romaneio é gerado junto.` }))) return;
    setEnviando(true); setMsg(null);
    try {
      const r = await api.enviarCostura(pedidoId, parte, { costureira: pessoa, linhas: escolhidas.map(({ chave, qtd }) => ({ chave, qtd })), volumes, dataRetorno }, reqId.current);
      reqId.current = crypto.randomUUID();
      setQtd({}); setPessoa(""); setVolumes("");
      setMsg({ t: r.pdf === false ? "Enviado. O PDF não foi gerado: use o botão PDF abaixo para tentar de novo." : `Enviado: ${r.enviadas} peça(s). Romaneio gerado.`, erro: r.pdf === false });
      await carregar();
      onEnviado?.();
    } catch (e) {
      setMsg({ t: (e as Error).message, erro: true });
      await carregar();
    } finally { setEnviando(false); }
  }

  async function pdf(romId: string) {
    setMsg(null);
    const url = `/api/pedidos/${encodeURIComponent(romId)}/pdf/romaneio-costura`;
    try { await abrirPdf(url, "romaneio.pdf"); }
    catch {
      try { await api.regerarPdfRomaneio(romId); await abrirPdf(url, "romaneio.pdf"); }
      catch (e) { setMsg({ t: (e as Error).message, erro: true }); }
    }
  }

  return (
    <div className="tnv-cost">
      {titulo && <div className="tnv-ptbl-h">{titulo}</div>}
      {msg && <div className={"tnv-cost-msg" + (msg.erro ? " er" : "")}>{msg.t}</div>}
      {!dados.ativo && <div className="tnv-cost-msg er">Movimentações bloqueadas temporariamente. Fale com o administrador.</div>}
      {disponiveis.length > 0 && !dados.cortado && <div className="tnv-cost-msg">Finalize o corte para poder enviar à costureira.</div>}
      {disponiveis.length ? (<>
        <div className="tnv-ptbl cost">
          <div className="ph"><span>Peça</span><span className="r">No corte</span><span className="r">Vai agora</span></div>
          {disponiveis.map((l, i) => (
            <div key={l.chave} className={"pr" + (i % 2 ? " alt" : "")}>
              <span>{l.nome}</span>
              <span className="r tnv-num">{l.qtd}</span>
              <span className="r"><input type="number" min={0} max={l.qtd} inputMode="numeric" disabled={!pronto} aria-label={"Quantidade de " + l.nome}
                className={Number(qtd[l.chave] || 0) > l.qtd ? "er" : ""} value={qtd[l.chave] ?? ""} placeholder="0"
                onChange={(e) => setQtd((q) => ({ ...q, [l.chave]: e.target.value }))} /></span>
            </div>
          ))}
        </div>
        <div className="tnv-cost-f">
          <div className="ds-field"><label>Costureira</label>
            <select value={pessoa} disabled={!pronto} onChange={(e) => setPessoa(e.target.value)}>
              <option value="">— escolher —</option>
              {pessoas.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          <div className="ds-field"><label>Data de devolução</label><input type="date" value={dataRetorno} disabled={!pronto} onChange={(e) => setDataRetorno(e.target.value)} /></div>
          <div className="ds-field"><label>Volumes</label><input value={volumes} disabled={!pronto} onChange={(e) => setVolumes(e.target.value)} /></div>
        </div>
        <div className="tnv-cost-a">
          <button className="tnv-b sec" disabled={!pronto} onClick={() => setQtd(Object.fromEntries(disponiveis.map((l) => [l.chave, String(l.qtd)])))}>Marcar tudo</button>
          <button className="tnv-b pri" disabled={!pronto || !pessoa || !total || invalidas || enviando} onClick={enviar}>{enviando ? "Enviando…" : `Enviar ${total || ""} para a costureira`}</button>
        </div>
      </>) : <div className="tnv-win-vaz">Não há peças cortadas aguardando envio.</div>}
      {esperando.length > 0 && <div className="tnv-cost-msg">Aguardando corte (ainda não podem sair): {esperando.map((l) => `${l.nome} (${l.qtd})`).join(", ")}.</div>}
      {(dados.lotes || []).length > 0 && (<>
        <div className="tnv-ptbl-h">Já enviados</div>
        <div className="tnv-ptbl lotes">
          <div className="ph"><span>Costureira</span><span>Data</span><span className="r">Peças</span><span className="r">Valor</span><span /></div>
          {(dados.lotes || []).map((t, i) => (
            <div key={t.romaneio_id} className={"pr" + (i % 2 ? " alt" : "")}>
              <span>{t.costureira}</span><span className="tnv-num">{new Date(t.criado_em.replace(" ", "T") + "Z").toLocaleDateString("pt-BR")}</span>
              <span className="r tnv-num">{t.total_pecas}</span><span className="r tnv-num">{t.total_valor != null ? brl(t.total_valor) : "—"}</span>
              <span className="r"><button className="tnv-ab" onClick={() => pdf(t.romaneio_id)}>PDF</button></span>
            </div>
          ))}
        </div>
      </>)}
    </div>
  );
}
