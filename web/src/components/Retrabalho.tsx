// Defeito e retrabalho (pedido no livro de saldos): lista com as ações, campos de pagamento e o botão "Retrabalho (N)"
// que aparece nas telas dos setores só quando há peça em retrabalho ali.
import { useEffect, useRef, useState } from "react";
import { api, type RetrabalhoDados, type DefeitoItem, type PagamentoRetrabalho } from "../api";
import { dialog } from "../ds/dialog";

export const SETOR_NOME: Record<string, string> = { tecelagem: "Tecelagem", passadoria: "Passadoria", corte: "Corte", costura: "Costura", revisao: "Revisão" };
const CADEIA = ["tecelagem", "passadoria", "corte", "costura", "revisao"];
const PAG: Record<string, string> = { remunerado: "Remunerado", sem: "Sem remuneração", pendente: "Aguardando o administrador" };
const reais = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const quando = (s: string) => new Date(s.replace(" ", "T") + "Z").toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

export function CamposPagamento({ v, onChange, costureiras, admin, semCostureira, semPendente }: { v: PagamentoRetrabalho; onChange: (v: PagamentoRetrabalho) => void; costureiras: string[]; admin: boolean; semCostureira?: boolean; semPendente?: boolean }) {
  return (
    <>
      {!semCostureira && (
        <label>Costureira que vai refazer
          <select value={v.costureira || ""} onChange={(e) => onChange({ ...v, costureira: e.target.value })}>
            <option value="">Escolha…</option>
            {costureiras.map((n) => <option key={n}>{n}</option>)}
          </select>
        </label>
      )}
      <label>Pagamento
        <select value={v.remuneracao || ""} onChange={(e) => onChange({ ...v, remuneracao: e.target.value })}>
          <option value="">Escolha…</option>
          <option value="remunerado">Retrabalho remunerado</option>
          <option value="sem">Sem remuneração (R$ 0,00)</option>
          {!semPendente && <option value="pendente">Aguardando o administrador</option>}
        </select>
      </label>
      {admin && v.remuneracao === "remunerado" && (
        <label>Valor por peça (vazio = original)
          <input inputMode="decimal" placeholder="Original" value={v.valor_unit || ""} onChange={(e) => onChange({ ...v, valor_unit: e.target.value })} />
        </label>
      )}
    </>
  );
}
export const pagamentoOk = (v: PagamentoRetrabalho, semCostureira = false) => !!v.remuneracao && (semCostureira || !!v.costureira);

type Local = DefeitoItem["saldos"][number];

function LinhaLocal({ d, l, dados, onFeito, onErro }: { d: DefeitoItem; l: Local; dados: RetrabalhoDados; onFeito: () => void; onErro: (m: string) => void }) {
  const depois = CADEIA.slice(CADEIA.indexOf(l.setor) + 1);
  const destinos = l.reposicao ? depois.slice(0, 1) : depois; // peça de reposição passa por todos os setores
  const [para, setPara] = useState(l.reposicao ? destinos[0] : "revisao");
  const [qtd, setQtd] = useState(String(l.qtd));
  const [pag, setPag] = useState<PagamentoRetrabalho>({});
  const [perda, setPerda] = useState<string | null>(null); // motivo, quando o administrador está dando perda
  const [gravando, setGravando] = useState(false);
  const req = useRef(crypto.randomUUID());
  const n = Number(qtd);
  const valido = Number.isInteger(n) && n > 0 && n <= l.qtd;
  const rom = d.romaneios.find((r) => r.romaneio_id === l.romaneio_id);

  async function executar(f: () => Promise<unknown>) {
    if (gravando) return;
    setGravando(true); onErro("");
    try { await f(); req.current = crypto.randomUUID(); setPerda(null); } catch (e) { onErro((e as Error).message); }
    finally { setGravando(false); onFeito(); }
  }
  const corpo = { de: l.setor, romaneio_id: l.romaneio_id, reposicao: l.reposicao, qtd: n };
  return (
    <div className="tnv-rt-l">
      <div className="tnv-rt-onde">
        <b className="tnv-num">{l.qtd}</b> na {SETOR_NOME[l.setor]}{rom ? ` · ${rom.costureira} · ${PAG[rom.remuneracao]}${rom.remuneracao === "remunerado" ? ` · ${reais(rom.total_valor)}` : ""}` : ""}
        {l.reposicao ? <span className="tnv-parcial">REPOSIÇÃO</span> : null}
        {rom && <a href={`/api/pedidos/${encodeURIComponent(rom.romaneio_id)}/pdf/romaneio-costura?auth=${localStorage.getItem("token") || ""}`} target="_blank" rel="noreferrer">Romaneio</a>}
      </div>
      {dados.ativo && (
        <div className="tnv-rt-f">
          <label>Quantidade<input type="number" min={1} max={l.qtd} value={qtd} onChange={(e) => setQtd(e.target.value)} /></label>
          <label>Seguir para
            <select value={para} onChange={(e) => setPara(e.target.value)}>
              {destinos.map((s) => <option key={s} value={s}>{s === "revisao" ? "Revisão (voltou pronta)" : SETOR_NOME[s]}</option>)}
            </select>
          </label>
          {para === "costura" && <CamposPagamento v={pag} onChange={setPag} costureiras={dados.costureiras} admin={dados.admin} />}
          <button className="tnv-ab pri" disabled={!valido || gravando || (para === "costura" && !pagamentoOk(pag))} onClick={() => executar(() => api.retrabalhoMover(d.id, { ...corpo, ...pag, para }, req.current))}>Confirmar</button>
          {dados.admin && perda === null && <button className="tnv-ab sec" onClick={() => setPerda("")}>Perda definitiva</button>}
        </div>
      )}
      {perda !== null && (
        <div className="tnv-rt-f">
          <label className="largo">Motivo da perda<input value={perda} onChange={(e) => setPerda(e.target.value)} /></label>
          <button className="tnv-ab sec" onClick={() => setPerda(null)}>Voltar</button>
          <button className="tnv-ab pri" disabled={!valido || !perda.trim() || gravando} onClick={async () => {
            if (!(await dialog.confirmar({ titulo: "Dar perda definitiva?", texto: `${n} peça(s) serão perdidas e a reposição começa na Tecelagem. O pedido só fecha quando ela for aprovada.` }))) return;
            executar(() => api.retrabalhoPerda(d.id, { ...corpo, motivo: perda }, req.current));
          }}>Confirmar perda</button>
        </div>
      )}
    </div>
  );
}

function Pendente({ r, dados, onFeito, onErro }: { r: DefeitoItem["romaneios"][number]; dados: RetrabalhoDados; onFeito: () => void; onErro: (m: string) => void }) {
  const [pag, setPag] = useState<PagamentoRetrabalho>({});
  if (r.remuneracao !== "pendente" || !dados.admin) return null;
  return (
    <div className="tnv-rt-f">
      <span className="tnv-rt-onde">Decidir o pagamento de {r.costureira} ({r.qtd} peça(s))</span>
      <CamposPagamento v={pag} onChange={setPag} costureiras={[]} admin semCostureira semPendente />
      <button className="tnv-ab pri" disabled={!pagamentoOk(pag, true)} onClick={() => api.retrabalhoPagamento(r.romaneio_id, pag).catch((e) => onErro((e as Error).message)).finally(onFeito)}>Gravar</button>
    </div>
  );
}

export function RetrabalhoLista({ dados, setor, comPedido, onFeito }: { dados: RetrabalhoDados; setor?: string; comPedido?: boolean; onFeito: () => void }) {
  const [erro, setErro] = useState("");
  return (
    <div className="tnv-rt">
      {erro && <div className="tnv-cost-msg er">{erro}</div>}
      {dados.itens.map((d) => {
        const aqui = d.saldos.filter((l) => !setor || l.setor === setor);
        return (
          <div key={d.id} className="tnv-rt-d">
            <div className="tnv-rt-t">
              {comPedido && <b>OP {d.numero} · {d.cliente_nome}</b>}
              <span><b>{d.nome}</b> · {d.qtd} peça(s)</span>
              <span className="tnv-rt-m">{d.motivo} · responsável: {SETOR_NOME[d.setor_responsavel]}{d.costureira_responsavel ? ` (${d.costureira_responsavel})` : ""}{d.observacao ? ` · ${d.observacao}` : ""}</span>
              <span className="tnv-rt-m">Voltaram {d.voltou} · perdas {d.perdidas}</span>
            </div>
            {aqui.map((l) => <LinhaLocal key={`${l.setor}|${l.romaneio_id}|${l.reposicao}|${l.qtd}`} d={d} l={l} dados={dados} onFeito={onFeito} onErro={setErro} />)}
            {d.romaneios.map((r) => <Pendente key={r.romaneio_id} r={r} dados={dados} onFeito={onFeito} onErro={setErro} />)}
            <details>
              <summary>Histórico</summary>
              {d.eventos.map((e, i) => <div key={i} className="tnv-rt-m">{quando(e.criado_em)} · {e.usuario || "—"} · {e.qtd} peça(s) · {e.texto}</div>)}
              {d.codigos.map((c) => <div key={c.codigo} className="tnv-rt-m">Código {c.codigo}{c.substituto ? ` — perdido, substituído por ${c.substituto}` : ""}</div>)}
            </details>
          </div>
        );
      })}
    </div>
  );
}

export function BotaoRetrabalho({ setor, onMudou }: { setor: string; onMudou?: () => void }) {
  const [dados, setDados] = useState<RetrabalhoDados | null>(null);
  const [aberto, setAberto] = useState(false);
  const filtro = setor === "revisao" ? "" : setor; // a Revisão enxerga o retrabalho de todos os setores
  const carregar = () => api.retrabalhoLista({ setor: filtro }).then(setDados).catch(() => {});
  useEffect(() => { carregar(); /* eslint-disable-next-line */ }, [setor]);
  const total = (dados?.itens || []).reduce((s, d) => s + d.saldos.filter((l) => !filtro || l.setor === filtro).reduce((a, l) => a + l.qtd, 0), 0);
  if (!dados || (!total && !aberto)) return null;
  const fechar = () => { setAberto(false); onMudou?.(); };
  return (
    <>
      <button className="tnv-tbtn ic" onClick={() => { carregar(); setAberto(true); }}>Retrabalho ({total})</button>
      {aberto && (
        <div className="tnv-rt-ov" onMouseDown={(e) => { if (e.target === e.currentTarget) fechar(); }}>
          <div className="tnv-rt-win">
            <div className="tnv-win-t"><span className="tt">Retrabalho{filtro ? ` — ${SETOR_NOME[filtro]}` : ""}</span><span className="mw"><button className="wc cl" title="Fechar" onClick={fechar}>✕</button></span></div>
            <div className="tnv-win-b">
              {total ? <RetrabalhoLista dados={dados} setor={filtro || undefined} comPedido onFeito={carregar} /> : <div className="tnv-win-vaz">Nada em retrabalho aqui.</div>}
            </div>
            <div className="tnv-win-f"><span className="sp" /><button className="tnv-b sec" onClick={fechar}>Fechar</button></div>
          </div>
        </div>
      )}
    </>
  );
}
