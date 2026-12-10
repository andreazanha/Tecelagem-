// Aba "Revisão" da janela do pedido (só pedido que usa o livro de saldos): revisar por peça e quantidade,
// enviar uma parte para a Expedição ou só finalizar a revisão (para a contagem) sem enviar.
import { Fragment, useEffect, useRef, useState } from "react";
import { api, type RevisaoDoPedido, type RetrabalhoDados, type PagamentoRetrabalho } from "../api";
import { RetrabalhoLista, CamposPagamento, pagamentoOk, SETOR_NOME } from "./Retrabalho";
import { dialog } from "../ds/dialog";


export function RevisaoLivroAba({ pedidoId, parte, onFeito, onRevisar }: { pedidoId: string; parte: string; onFeito?: () => void; onRevisar?: () => void }) {
  const [dados, setDados] = useState<RevisaoDoPedido | null>(null);
  const [qtd, setQtd] = useState<Record<string, string>>({});
  const [enviando, setEnviando] = useState(false);
  const [msg, setMsg] = useState<{ t: string; erro?: boolean } | null>(null);
  const reqId = useRef(crypto.randomUUID());
  const [retrab, setRetrab] = useState<RetrabalhoDados | null>(null);
  const [defeito, setDefeito] = useState<string | null>(null); // linha com o formulário de defeito aberto

  const carregar = () => {
    api.retrabalhoLista({ pedido_id: pedidoId }).then(setRetrab).catch(() => {});
    return api.revisaoDoPedido(pedidoId, parte).then(setDados).catch((e) => setMsg({ t: (e as Error).message, erro: true }));
  };
  useEffect(() => { carregar(); }, [pedidoId, parte]);

  if (!dados) return <div className="tnv-win-vaz">{msg?.t || "Carregando…"}</div>;
  const linhas = (dados.linhas || []).filter((l) => l.a_revisar + l.revisadas + l.enviadas + l.retrabalho > 0);
  const abertas = linhas.filter((l) => l.a_revisar + l.revisadas > 0);
  const escolhidas = abertas.map((l) => ({ chave: l.chave, qtd: Number(qtd[l.chave] || 0), l })).filter((x) => x.qtd > 0);
  const total = escolhidas.reduce((s, x) => s + x.qtd, 0);
  const errado = abertas.some((l) => { const n = Number(qtd[l.chave] || 0); return !Number.isInteger(n) || n < 0 || n > l.a_revisar + l.revisadas; });
  const revisando = dados.status === "fazendo" && !dados.pausado;
  // sem enviar: só vale peça ainda não revisada; enviando: usa primeiro as já revisadas
  const podeParar = total > 0 && !errado && revisando && escolhidas.every((x) => x.qtd <= x.l.a_revisar);
  const podeEnviar = total > 0 && !errado && (revisando || escolhidas.every((x) => x.qtd <= x.l.revisadas));

  async function finalizar(enviar: boolean) {
    if (enviando) return;
    const texto = enviar ? `${total} peça(s) seguem para a Expedição.` : `${total} peça(s) ficam revisadas aqui, sem enviar. A contagem de tempo para.`;
    if (!(await dialog.confirmar({ titulo: enviar ? "Enviar para a Expedição?" : "Finalizar revisão sem enviar?", texto }))) return;
    setEnviando(true); setMsg(null);
    try {
      await api.revisar(pedidoId, parte, { linhas: escolhidas.map(({ chave, qtd }) => ({ chave, qtd })), enviar }, reqId.current);
      reqId.current = crypto.randomUUID();
      setQtd({});
      setMsg({ t: enviar ? `Enviado: ${total} peça(s) para a Expedição.` : `Revisão finalizada: ${total} peça(s) aguardando envio.` });
      await carregar();
      onFeito?.();
    } catch (e) {
      setMsg({ t: (e as Error).message, erro: true });
      await carregar();
    } finally { setEnviando(false); }
  }

  return (
    <div className="tnv-cost">
      {msg && <div className={"tnv-cost-msg" + (msg.erro ? " er" : "")}>{msg.t}</div>}
      {!dados.ativo && <div className="tnv-cost-msg er">Movimentações bloqueadas temporariamente. Fale com o PCP.</div>}
      {dados.ativo && !revisando && abertas.some((l) => l.a_revisar > 0) && (
        <div className="tnv-cost-msg">
          {dados.pausado ? "A revisão está pausada. Retome para finalizar peças." : "Clique em Revisar para começar a contar o tempo antes de finalizar peças."}
          {!dados.pausado && onRevisar && <button className="tnv-ab" style={{ marginLeft: 10 }} onClick={onRevisar}>Revisar</button>}
        </div>
      )}
      <div className="tnv-ptbl rev">
        <div className="ph"><span>Peça</span><span className="r">A revisar</span><span className="r">Revisadas</span><span className="r">Enviadas</span><span className="r">Retrabalho</span><span className="r">Agora</span><span /></div>
        {linhas.map((l, i) => (
          <Fragment key={l.chave}>
          <div className={"pr" + (i % 2 ? " alt" : "")}>
            <span>{l.nome}</span>
            <span className="r tnv-num">{l.a_revisar}</span><span className="r tnv-num">{l.revisadas}</span><span className="r tnv-num">{l.enviadas}</span><span className="r tnv-num">{l.retrabalho}</span>
            <span className="r">
              {l.a_revisar + l.revisadas > 0 && <input type="number" min={0} max={l.a_revisar + l.revisadas} inputMode="numeric" placeholder="0" value={qtd[l.chave] ?? ""} disabled={!dados.ativo}
                className={Number(qtd[l.chave] || 0) > l.a_revisar + l.revisadas ? "er" : ""} onChange={(e) => setQtd((v) => ({ ...v, [l.chave]: e.target.value }))} />}
            </span>
            <span className="r">{dados.ativo && l.a_revisar + l.revisadas > 0 && <button className="tnv-ab sec" onClick={() => setDefeito(defeito === l.chave ? null : l.chave)}>Defeito</button>}</span>
          </div>
          {defeito === l.chave && retrab && <FormDefeito pedidoId={pedidoId} parte={parte} chave={l.chave} maximo={l.a_revisar + l.revisadas} dados={retrab} onFechar={() => setDefeito(null)} onFeito={async (t) => { setDefeito(null); setMsg({ t }); await carregar(); onFeito?.(); }} />}
          </Fragment>
        ))}
      </div>
      {!linhas.length && <div className="tnv-win-vaz">Nenhuma peça deste pedido chegou à Revisão.</div>}
      {retrab && retrab.itens.length > 0 && (
        <>
          <div className="tnv-rt-h">Retrabalho deste pedido</div>
          <RetrabalhoLista dados={retrab} onFeito={() => { carregar(); onFeito?.(); }} />
        </>
      )}
      {dados.ativo && abertas.length > 0 && (
        <div className="tnv-cost-a">
          <button className="tnv-b sec" onClick={() => setQtd(Object.fromEntries(abertas.map((l) => [l.chave, String(l.a_revisar + l.revisadas)])))}>Marcar tudo</button>
          <button className="tnv-b sec" disabled={!podeParar || enviando} onClick={() => finalizar(false)}>Finalizar sem enviar</button>
          <button className="tnv-b pri" disabled={!podeEnviar || enviando} onClick={() => finalizar(true)}>{enviando ? "Gravando…" : `Enviar ${total || ""} para a Expedição`}</button>
        </div>
      )}
    </div>
  );
}

function FormDefeito({ pedidoId, parte, chave, maximo, dados, onFechar, onFeito }: { pedidoId: string; parte: string; chave: string; maximo: number; dados: RetrabalhoDados; onFechar: () => void; onFeito: (t: string) => void }) {
  const [f, setF] = useState({ qtd: "1", codigos: "", motivo: "", setor_responsavel: "", destino: "", observacao: "" });
  const [pag, setPag] = useState<PagamentoRetrabalho>({});
  const [gravando, setGravando] = useState(false);
  const [erro, setErro] = useState("");
  const req = useRef(crypto.randomUUID());
  const muda = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((v) => ({ ...v, [k]: e.target.value }));
  const n = Number(f.qtd);
  const pronto = Number.isInteger(n) && n > 0 && n <= maximo && !!f.motivo.trim() && !!f.setor_responsavel && !!f.destino && (f.destino !== "costura" || pagamentoOk(pag));

  async function gravar() {
    if (gravando) return;
    if (f.destino === "perda" && !(await dialog.confirmar({ titulo: "Dar perda definitiva?", texto: `${n} peça(s) serão perdidas e a reposição começa na Tecelagem. O pedido só fecha quando ela for aprovada.` }))) return;
    setGravando(true); setErro("");
    try {
      await api.marcarDefeito({ pedido_id: pedidoId, parte, chave, ...f, qtd: n, codigos: f.codigos.split(/[\s,;]+/).filter(Boolean), ...(f.destino === "costura" ? pag : {}) }, req.current);
      onFeito(f.destino === "perda" ? `Perda registrada: ${n} peça(s) em reposição.` : `Defeito registrado: ${n} peça(s) em retrabalho.`);
    } catch (e) { setErro((e as Error).message); setGravando(false); }
  }

  return (
    <div className="tnv-rt-form">
      {erro && <div className="tnv-cost-msg er">{erro}</div>}
      <div className="tnv-rt-f">
        <label>Quantidade<input type="number" min={1} max={maximo} value={f.qtd} onChange={muda("qtd")} /></label>
        <label className="largo">Motivo do defeito<input value={f.motivo} onChange={muda("motivo")} /></label>
        <label>Setor responsável
          <select value={f.setor_responsavel} onChange={muda("setor_responsavel")}><option value="">Escolha…</option>{["tecelagem", "passadoria", "corte", "costura"].map((s) => <option key={s} value={s}>{SETOR_NOME[s]}</option>)}</select>
        </label>
        <label>A peça volta para
          <select value={f.destino} onChange={muda("destino")}><option value="">Escolha…</option>{["tecelagem", "passadoria", "corte", "costura"].map((s) => <option key={s} value={s}>{SETOR_NOME[s]}</option>)}{dados.admin && <option value="perda">Perda definitiva</option>}</select>
        </label>
        {f.destino === "costura" && <CamposPagamento v={pag} onChange={setPag} costureiras={dados.costureiras} admin={dados.admin} />}
        <label className="largo">Códigos de barras das peças (opcional)<input value={f.codigos} onChange={muda("codigos")} placeholder="Bipe ou digite, separados por espaço" onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); setF((v) => ({ ...v, codigos: v.codigos.trim() + " " })); } }} /></label>
        <label className="largo">Observação<input value={f.observacao} onChange={muda("observacao")} /></label>
        <button className="tnv-ab sec" onClick={onFechar}>Cancelar</button>
        <button className="tnv-ab pri" disabled={!pronto || gravando} onClick={gravar}>{gravando ? "Gravando…" : "Registrar defeito"}</button>
      </div>
    </div>
  );
}
