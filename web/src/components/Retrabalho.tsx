// Defeito e retrabalho (pedido no livro de saldos): lista com as ações, campos de pagamento e o botão "Retrabalho (N)"
// que aparece nas telas dos setores só quando há peça em retrabalho ali.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, type RetrabalhoDados, type DefeitoItem, type PagamentoRetrabalho, type PerdaOpcao, type AnalisePagamento } from "../api";
import { dialog } from "../ds/dialog";

export const SETOR_NOME: Record<string, string> = { tecelagem: "Tecelagem", passadoria: "Passadoria", corte: "Corte", costura: "Costura", revisao: "Revisão", expedicao: "Expedição" };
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

function Engano({ d, admin, onFeito, onErro, onAviso }: { d: DefeitoItem; admin: boolean; onFeito: () => void; onErro: (m: string) => void; onAviso: (m: string) => void }) {
  const perda = d.destino === "perda";
  if (d.cancelado_em) return null;
  const eventos = d.eventos as (DefeitoItem["eventos"][number] & { id: string })[];
  // perdas dadas dentro do retrabalho que ainda não foram desfeitas
  const perdas = !perda && admin ? eventos.filter((e) => e.tipo === "perda" && !eventos.some((x) => x.id === `un:${e.id}`)) : [];
  async function desfazer(evento: string) {
    const motivo = await dialog.perguntar("Por que esta perda foi registrada por engano?");
    if (!motivo?.trim()) return;
    onErro(""); onAviso("");
    try { await api.desfazerPerda(d.id, evento, motivo.trim()); onAviso("Perda desfeita: a peça voltou para onde estava."); }
    catch (e) { onErro((e as Error).message); }
    onFeito();
  }
  async function cancelar() {
    const motivo = await dialog.perguntar(perda ? "Por que esta perda foi registrada por engano?" : "Por que este defeito foi marcado por engano?");
    if (!motivo?.trim()) return;
    onErro(""); onAviso("");
    try {
      const r = await api.cancelarDefeito(d.id, motivo.trim());
      onAviso(r.cancelado ? `${perda ? "Perda desfeita" : "Defeito cancelado"}: as peças voltaram para onde estavam.${r.estornado ? ` Retrabalho estornado: ${reais(r.estornado)}.` : ""}` : "O serviço já foi feito ou as peças já seguiram: nada foi alterado e o pagamento foi para a análise do administrador.");
    } catch (e) { onErro((e as Error).message); }
    onFeito();
  }
  return (
    <>
      {(!perda || admin) && <button className="tnv-rt-lk" onClick={cancelar}>{perda ? "Desfazer perda (engano)" : "Marcado por engano"}</button>}
      {perdas.map((e) => <button key={e.id} className="tnv-rt-lk" onClick={() => desfazer(e.id)}>Desfazer perda de {e.qtd} peça(s)</button>)}
    </>
  );
}

export function RetrabalhoLista({ dados, setor, comPedido, onFeito }: { dados: RetrabalhoDados; setor?: string; comPedido?: boolean; onFeito: () => void }) {
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  return (
    <div className="tnv-rt">
      {erro && <div className="tnv-cost-msg er">{erro}</div>}
      {aviso && <div className="tnv-cost-msg ok">{aviso}</div>}
      {dados.itens.map((d) => {
        const aqui = d.saldos.filter((l) => !setor || l.setor === setor);
        return (
          <div key={d.id} className="tnv-rt-d">
            <div className="tnv-rt-t">
              {comPedido && <b>OP {d.numero} · {d.cliente_nome}</b>}
              <span><b>{d.nome}</b> · {d.qtd} peça(s)</span>
              {d.cancelado_em ? <span className="tnv-parcial">CANCELADO (ENGANO)</span> : null}
              <span className="tnv-rt-m">{d.motivo} · responsável: {SETOR_NOME[d.setor_responsavel]}{d.responsavel_nome ? ` · ${d.responsavel_nome}` : ""}{d.costureira_responsavel ? ` (${d.costureira_responsavel})` : ""}{d.observacao ? ` · ${d.observacao}` : ""}</span>
              <span className="tnv-rt-m">Voltaram {d.voltou} · perdas {d.perdidas}</span>
            </div>
            {aqui.map((l) => <LinhaLocal key={`${l.setor}|${l.romaneio_id}|${l.reposicao}|${l.qtd}`} d={d} l={l} dados={dados} onFeito={onFeito} onErro={setErro} />)}
            {!d.cancelado_em && d.romaneios.map((r) => <Pendente key={r.romaneio_id} r={r} dados={dados} onFeito={onFeito} onErro={setErro} />)}
            <Engano d={d} admin={dados.admin} onFeito={onFeito} onErro={setErro} onAviso={setAviso} />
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

export function Janela({ titulo, onFechar, children }: { titulo: string; onFechar: () => void; children: ReactNode }) {
  return (
    <div className="tnv-rt-ov" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="tnv-rt-win">
        <div className="tnv-win-t"><span className="tt">{titulo}</span><span className="mw"><button className="wc cl" title="Fechar" onClick={onFechar}>✕</button></span></div>
        <div className="tnv-win-b">{children}</div>
        <div className="tnv-win-f"><span className="sp" /><button className="tnv-b sec" onClick={onFechar}>Fechar</button></div>
      </div>
    </div>
  );
}

// Perda definitiva de peça que está no setor (só administrador). A reposição começa na Tecelagem.
function FormPerda({ setor, itens, onFeito }: { setor: string; itens: PerdaOpcao[]; onFeito: () => void }) {
  const pedidos = [...new Map(itens.map((i) => [`${i.pedido_id}|${i.parte}`, i])).entries()];
  const [pedido, setPedido] = useState("");
  const [chave, setChave] = useState("");
  const [romaneio, setRomaneio] = useState("");
  const [qtd, setQtd] = useState("1");
  const [motivo, setMotivo] = useState("");
  const [responsavel, setResponsavel] = useState("");
  const [codigos, setCodigos] = useState("");
  const [observacao, setObservacao] = useState("");
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [gravando, setGravando] = useState(false);
  const [conserto, setConserto] = useState(false); // Expedição: dano que dá para consertar (em vez de perda)
  const [destino, setDestino] = useState("costura");
  const [pag, setPag] = useState<PagamentoRetrabalho>({});
  const [costureiras, setCostureiras] = useState<string[]>([]);
  useEffect(() => { if (setor === "expedicao") api.retrabalhoLista({ setor }).then((d) => setCostureiras(d.costureiras)).catch(() => {}); }, [setor]);
  const req = useRef(crypto.randomUUID());
  const linhas = itens.filter((i) => `${i.pedido_id}|${i.parte}` === pedido);
  const linha = linhas.find((i) => i.chave === chave);
  const lote = linha?.lotes.find((l) => l.romaneio_id === romaneio);
  const maximo = linha ? (lote ? Math.min(lote.falta, linha.qtd) : linha.qtd) : 0;
  const n = Number(qtd);
  const quem = responsavel || lote?.costureira || "";
  const ok = !!linha && (!linha.lotes.length || !!lote) && Number.isInteger(n) && n > 0 && n <= maximo && !!motivo.trim() && (conserto ? destino !== "costura" || pagamentoOk(pag) : !!quem.trim());
  const lista = () => codigos.split(/[\s,;]+/).filter(Boolean);

  async function gravar() {
    if (!ok || !linha || gravando) return;
    if (conserto) {
      setGravando(true); setErro(""); setAviso("");
      try {
        await api.marcarDefeito({ origem: "expedicao", pedido_id: linha.pedido_id, parte: linha.parte, chave, qtd: n, motivo: motivo.trim(), setor_responsavel: "expedicao", destino, observacao, codigos: lista(), ...pag }, req.current);
        req.current = crypto.randomUUID();
        setAviso(`Enviado para conserto na ${SETOR_NOME[destino]}.`);
        setChave(""); setQtd("1"); setMotivo(""); setCodigos(""); setObservacao("");
      } catch (e) { setErro((e as Error).message); }
      setGravando(false); onFeito(); return;
    }
    if (!(await dialog.confirmar({ titulo: "Dar perda definitiva?", texto: `${n} peça(s) de ${linha.nome} serão perdidas na ${SETOR_NOME[setor]}. A reposição começa na Tecelagem e o pedido só fecha quando ela for aprovada.` }))) return;
    setGravando(true); setErro(""); setAviso("");
    try {
      const r = await api.perdaSetor({ pedido_id: linha.pedido_id, parte: linha.parte, setor, chave, qtd: n, motivo: motivo.trim(), responsavel: quem.trim(), observacao, romaneio_id: romaneio, codigos: codigos.split(/[\s,;]+/).filter(Boolean) }, req.current);
      req.current = crypto.randomUUID();
      setAviso(`Perda registrada. Reposição na Tecelagem.${r.em_analise ? " O pagamento da costureira foi para análise." : ""}`);
      setChave(""); setRomaneio(""); setQtd("1"); setMotivo(""); setCodigos(""); setObservacao("");
    } catch (e) { setErro((e as Error).message); }
    setGravando(false); onFeito();
  }
  return (
    <div className="tnv-rt">
      {erro && <div className="tnv-cost-msg er">{erro}</div>}
      {aviso && <div className="tnv-cost-msg ok">{aviso}</div>}
      <div className="tnv-rt-form"><div className="tnv-rt-f">
        <label className="largo">Pedido
          <select value={pedido} onChange={(e) => { setPedido(e.target.value); setChave(""); setRomaneio(""); }}>
            <option value="">Escolha…</option>
            {pedidos.map(([k, i]) => <option key={k} value={k}>OP {i.numero} · {i.cliente_nome}{i.parte !== "parte-unica" ? ` · ${i.parte}` : ""}</option>)}
          </select>
        </label>
        <label className="largo">Peça
          <select value={chave} onChange={(e) => { setChave(e.target.value); setRomaneio(""); }}>
            <option value="">Escolha…</option>
            {linhas.map((i) => <option key={i.chave} value={i.chave}>{i.nome} — {i.qtd} aqui</option>)}
          </select>
        </label>
        {!!linha?.lotes.length && (
          <label>Com qual costureira
            <select value={romaneio} onChange={(e) => setRomaneio(e.target.value)}>
              <option value="">Escolha…</option>
              {linha.lotes.map((l) => <option key={l.romaneio_id} value={l.romaneio_id}>{l.costureira} — faltam {l.falta}</option>)}
            </select>
          </label>
        )}
        {setor === "expedicao" && (
          <label>O que aconteceu
            <select value={conserto ? "c" : "p"} onChange={(e) => setConserto(e.target.value === "c")}>
              <option value="p">Perda: produzir outra</option>
              <option value="c">Dano: consertar</option>
            </select>
          </label>
        )}
        {conserto && (
          <label>Consertar em
            <select value={destino} onChange={(e) => setDestino(e.target.value)}>
              {CADEIA.slice(0, 4).map((x) => <option key={x} value={x}>{SETOR_NOME[x]}</option>)}
            </select>
          </label>
        )}
        {conserto && destino === "costura" && <CamposPagamento v={pag} onChange={setPag} costureiras={costureiras} admin />}
        <label>Quantidade<input type="number" min={1} max={maximo || undefined} value={qtd} onChange={(e) => setQtd(e.target.value)} /></label>
        {!conserto && <label>Responsável<input value={quem} onChange={(e) => setResponsavel(e.target.value)} placeholder="Quem estava com a peça" /></label>}
        <label className="largo">{conserto ? "O que está errado" : "Motivo da perda"}<input value={motivo} onChange={(e) => setMotivo(e.target.value)} /></label>
        <label className="largo">Códigos de barras das peças (opcional)<input value={codigos} onChange={(e) => setCodigos(e.target.value)} placeholder="Bipe ou digite, separados por espaço" /></label>
        <label className="largo">Observação<input value={observacao} onChange={(e) => setObservacao(e.target.value)} /></label>
        <button className="tnv-ab pri" disabled={!ok || gravando} onClick={gravar}>{conserto ? "Enviar para conserto" : "Registrar perda"}</button>
      </div></div>
    </div>
  );
}

function LinhaAnalise({ a, onFeito, onErro }: { a: AnalisePagamento; onFeito: () => void; onErro: (m: string) => void }) {
  const [valor, setValor] = useState(a.valor ? a.valor.toFixed(2).replace(".", ",") : "");
  const [gravando, setGravando] = useState(false);
  async function decidir(d: "manter" | "desconto") {
    if (gravando) return;
    setGravando(true); onErro("");
    try { await api.decidirAnalise(a.id, d, valor); } catch (e) { onErro((e as Error).message); }
    setGravando(false); onFeito();
  }
  return (
    <div className="tnv-rt-d">
      <div className="tnv-rt-t">
        <b>{a.numero} · {a.costureira}</b>
        <span>{a.nome} · {a.qtd} peça(s)</span>
        <span className="tnv-rt-m">{a.motivo} · {a.criado_por || "—"} · {quando(a.criado_em)}</span>
        <span className="tnv-rt-m">Romaneio {reais(a.total_romaneio)} · {a.retornou ? "já liberado para pagamento" : "ainda não liberado"}</span>
      </div>
      <div className="tnv-rt-f">
        <label>Valor do desconto (R$)<input inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} /></label>
        <button className="tnv-ab sec" disabled={gravando} onClick={() => decidir("manter")}>Manter pagamento</button>
        <button className="tnv-ab pri" disabled={gravando || !valor.trim()} onClick={() => decidir("desconto")}>Lançar desconto</button>
      </div>
    </div>
  );
}

export function BotaoRetrabalho({ setor, onMudou }: { setor: string; onMudou?: () => void }) {
  const [dados, setDados] = useState<RetrabalhoDados | null>(null);
  const [aberto, setAberto] = useState<"" | "retrabalho" | "perda" | "analise">("");
  const [perdas, setPerdas] = useState<PerdaOpcao[]>([]);
  const [analises, setAnalises] = useState<AnalisePagamento[]>([]);
  const [erro, setErro] = useState("");
  const filtro = setor === "revisao" ? "" : setor; // a Revisão enxerga o retrabalho de todos os setores
  const carregar = () => api.retrabalhoLista({ setor: filtro }).then((d) => {
    setDados(d);
    if (!d.admin || !d.ativo) return;
    api.perdaOpcoes(setor).then((r) => setPerdas(r.itens)).catch(() => {});
    api.analisesPagamento().then(setAnalises).catch(() => {});
  }).catch(() => {});
  useEffect(() => { carregar(); /* eslint-disable-next-line */ }, [setor]);
  const total = (dados?.itens || []).reduce((s, d) => s + d.saldos.filter((l) => !filtro || l.setor === filtro).reduce((a, l) => a + l.qtd, 0), 0);
  if (!dados) return null;
  const abrir = (q: "retrabalho" | "perda" | "analise") => { setErro(""); carregar(); setAberto(q); };
  const fechar = () => { setAberto(""); onMudou?.(); };
  return (
    <>
      {(total > 0 || aberto === "retrabalho") && <button className="tnv-tbtn ic" onClick={() => abrir("retrabalho")}>Retrabalho ({total})</button>}
      {(perdas.length > 0 || aberto === "perda") && <button className="tnv-tbtn ic" onClick={() => abrir("perda")}>{setor === "expedicao" ? "Perda ou dano" : "Registrar perda"}</button>}
      {(analises.length > 0 || aberto === "analise") && <button className="tnv-tbtn ic" onClick={() => abrir("analise")}>Pagamentos em análise ({analises.length})</button>}
      {aberto === "retrabalho" && (
        <Janela titulo={`Retrabalho${filtro ? ` — ${SETOR_NOME[filtro]}` : ""}`} onFechar={fechar}>
          {dados.itens.length ? <RetrabalhoLista dados={dados} setor={filtro || undefined} comPedido onFeito={carregar} /> : <div className="tnv-win-vaz">Nada em retrabalho aqui.</div>}
        </Janela>
      )}
      {aberto === "perda" && (
        <Janela titulo={`${setor === "expedicao" ? "Perda ou dano" : "Registrar perda"} — ${SETOR_NOME[setor]}`} onFechar={fechar}><FormPerda setor={setor} itens={perdas} onFeito={carregar} /></Janela>
      )}
      {aberto === "analise" && (
        <Janela titulo="Pagamentos em análise" onFechar={fechar}>
          <div className="tnv-rt">
            {erro && <div className="tnv-cost-msg er">{erro}</div>}
            {analises.map((a) => <LinhaAnalise key={a.id} a={a} onFeito={carregar} onErro={setErro} />)}
            {!analises.length && <div className="tnv-win-vaz">Nada pendente.</div>}
          </div>
        </Janela>
      )}
    </>
  );
}
