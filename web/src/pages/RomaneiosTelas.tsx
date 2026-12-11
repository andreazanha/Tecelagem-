// Telas do módulo de ROMANEIOS no padrão visual dos setores (tabela compacta, indicadores, janelas internas).
// SÓ aparência: toda a lógica (cálculos, PDFs, QR, vias, retornos, pagamentos, descontos) é a mesma de antes.
import { CorrigirRomaneio, ServicosDeProdutos } from "../components/ServicosCostura";
import { useEffect, useState, type ReactNode } from "react";
import { api, type Tassel, type Prestador, type Costura, type EmitidoRomaneio, type PagamentoData, type PagamentoCostureira } from "../api";
import { historico } from "../historico";
import { ScannerBaixa } from "../components/ScannerBaixa";
import { dialog } from "../ds/dialog";
import { abrirPdf, brl, br, dthora, AGRUP, agrupLabel, pdfUrl } from "../romaneiosUtil";
import { PagamentoCostureiras } from "./PagamentoCostureiras";

/* ── ícones monocromáticos (Lucide) ─────────────────────────────────────── */
const Ic = ({ d, s = 15 }: { d: string; s?: number }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    {d.split("|").map((p, i) => <path key={i} d={p} />)}
  </svg>
);
export const D = {
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z|M20 20l-3.2-3.2",
  eye: "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z|M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  pen: "M12 20h9|M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z",
  trash: "M4 7h16|M10 11v6|M14 11v6|M5 7l1 13h12l1-13|M9 7V4h6v3",
  undo: "M9 14 4 9l5-5|M4 9h11a5 5 0 0 1 0 10h-1",
  plus: "M12 5v14|M5 12h14",
  x: "M18 6 6 18|M6 6l12 12",
  qr: "M4 4h6v6H4z|M14 4h6v6h-6z|M4 14h6v6H4z|M14 14h2v2h-2z|M18 14h2v6h-4|M14 18v2",
  file: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z|M14 2v6h6|M9 13h6|M9 17h4",
  receipt: "M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2z|M9 8h6|M9 12h6",
  check: "M4 12l5 5L20 6",
};

/* ── blocos de interface compartilhados ──────────────────────────────────── */
export function Busca({ valor, onChange, placeholder }: { valor: string; onChange: (v: string) => void; placeholder: string }) {
  return <label className="tnv-search"><Ic d={D.search} s={16} /><input value={valor} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} /></label>;
}
export function Janela({ titulo, sub, onFechar, onSalvar, salvando, okLabel, children, largura }: {
  titulo: string; sub?: string; onFechar: () => void; onSalvar: () => void; salvando?: boolean; okLabel: string; children: ReactNode; largura?: number;
}) {
  return (
    <div className="ds-dlg-bg" onMouseDown={(e) => { if (e.target === e.currentTarget && !salvando) onFechar(); }}>
      <div className="ds-pw" style={largura ? { width: largura } : undefined} role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="ds-pw-t">
          <span className="ds-pw-tt">{titulo}</span>
          <button className="ds-pw-x" title="fechar" disabled={salvando} onClick={onFechar}><Ic d={D.x} s={14} /></button>
        </div>
        {sub ? <div className="ds-pw-sub">{sub}</div> : null}
        <div className="ds-pw-b">{children}</div>
        <div className="ds-df">
          <button className="ds-btn ds-sec" disabled={salvando} onClick={onFechar}>Cancelar</button>
          <button className="ds-btn ds-pri" disabled={salvando} onClick={onSalvar}>{salvando ? "Salvando…" : okLabel}</button>
        </div>
      </div>
    </div>
  );
}
export const Campo = ({ label, children }: { label: string; children: ReactNode }) => <div className="ds-field"><label>{label}</label>{children}</div>;
const IcBtn = ({ d, title, onClick, perigo }: { d: string; title: string; onClick: () => void; perigo?: boolean }) => (
  <button className={"tnv-ibtn" + (perigo ? " danger" : "")} title={title} onClick={onClick}><Ic d={d} s={15} /></button>
);
const Vazio = ({ cols, txt }: { cols: number; txt: string }) => <tr><td colSpan={cols}><div className="tnv-vaz2">{txt}</div></td></tr>;
function erro(e: unknown, t = "Não consegui concluir.") { dialog.erro(t, (e as Error).message); }

/* ============================================================================
   ROMANEIO AVULSO (produtos que não passam pela produção)
   ========================================================================== */
export function RomaneioAvulso() {
  const [tipo, setTipo] = useState<"costura" | "tassel">("costura");
  const [cliente, setCliente] = useState("");
  const [numero, setNumero] = useState("");
  const [pessoa, setPessoa] = useState("");
  const [volumes, setVolumes] = useState("");
  const [dataRetorno, setDataRetorno] = useState("");
  const [costureiras, setCostureiras] = useState<string[]>([]);
  const [tasselistas, setTasselistas] = useState<string[]>([]);
  const [servicos, setServicos] = useState<Costura[]>([]);
  // linhas: costura {nome, qtd}; tassel {cor, tamanho, qtd}
  const [linhas, setLinhas] = useState<{ nome?: string; cor?: string; tamanho?: string; qtd: number }[]>([{ qtd: 0 }]);
  const [gerando, setGerando] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    api.listarPrestadores().then((l) => {
      setCostureiras(l.filter((x) => (x.servico || "") === "costura" && Number(x.ativo ?? 1) !== 0).map((x) => x.nome));
      setTasselistas(l.filter((x) => (x.servico || "") === "tassel" && Number(x.ativo ?? 1) !== 0).map((x) => x.nome));
    }).catch(() => {});
    api.listarCostura().then(setServicos).catch(() => {});
  }, []);

  const valorDe = (nome?: string) => servicos.find((s) => s.nome === nome)?.valor || 0;
  const setLinha = (i: number, patch: Partial<{ nome: string; cor: string; tamanho: string; qtd: number }>) =>
    setLinhas((ls) => ls.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  const addLinha = () => setLinhas((ls) => [...ls, { qtd: 0, tamanho: "G" }]);
  const delLinha = (i: number) => setLinhas((ls) => (ls.length > 1 ? ls.filter((_, idx) => idx !== i) : ls));

  const totalValor = linhas.reduce((s, l) => s + (tipo === "costura" ? valorDe(l.nome) * (Number(l.qtd) || 0) : 0), 0);
  const totalQtd = linhas.reduce((s, l) => s + (Number(l.qtd) || 0), 0);
  const pessoas = tipo === "tassel" ? tasselistas : costureiras;

  async function gerar() {
    setMsg("");
    const validas = linhas.filter((l) => Number(l.qtd) > 0 && (tipo === "tassel" ? (l.cor || "").trim() : (l.nome || "").trim()));
    if (!validas.length) return setMsg("Adicione pelo menos uma linha com serviço/cor e quantidade.");
    setGerando(true);
    try {
      const r = await api.gerarRomaneioAvulso({ tipo, cliente, numero, prestador: pessoa, volumes, dataRetorno, linhas: validas });
      await abrirPdf(r.url, "romaneio.pdf");
    } catch (e) { setMsg((e as Error).message); } finally { setGerando(false); }
  }

  return (
    <>
      <div className="tnv-tools">
        <div className="rm-chips">
          <button className={"rm-chip" + (tipo === "costura" ? " on" : "")} onClick={() => setTipo("costura")}>Costura</button>
          <button className={"rm-chip" + (tipo === "tassel" ? " on" : "")} onClick={() => setTipo("tassel")}>Tassel</button>
        </div>
        <span className="rm-hint">Para produtos que não passam pela produção. Os valores são pré-fixados do cadastro e o romaneio fica salvo para o pagamento.</span>
      </div>
      <div className="tnv-tblbox rm-form">
        <div className="tnv-scroll" style={{ padding: "14px 16px" }}>
          <div className="rm-campos">
            <Campo label="Cliente"><input value={cliente} onChange={(e) => setCliente(e.target.value)} placeholder="Nome do cliente" /></Campo>
            <Campo label="Nº do romaneio"><input value={numero} onChange={(e) => setNumero(e.target.value)} placeholder="ex.: AVULSO-01" /></Campo>
            <Campo label={tipo === "tassel" ? "Prestador de tassel" : "Costureira"}>
              <select value={pessoa} onChange={(e) => setPessoa(e.target.value)}>
                <option value="">— escolher —</option>
                {pessoas.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </Campo>
            <Campo label="Data de retorno"><input type="date" value={dataRetorno} onChange={(e) => setDataRetorno(e.target.value)} /></Campo>
            <Campo label="Volumes"><input type="number" min={0} value={volumes} onChange={(e) => setVolumes(e.target.value)} placeholder="ex.: 2" /></Campo>
          </div>

          <table className="ds-rt rm-linhas">
            <thead>
              {tipo === "tassel"
                ? <tr><th>Cor</th><th style={{ width: 160 }}>Tamanho</th><th className="n" style={{ width: 120 }}>Tasseis</th><th style={{ width: 44 }} /></tr>
                : <tr><th>Serviço</th><th className="n" style={{ width: 110 }}>Qtd</th><th className="n" style={{ width: 130 }}>Vl. unit.</th><th className="n" style={{ width: 130 }}>Vl. total</th><th style={{ width: 44 }} /></tr>}
            </thead>
            <tbody>
              {linhas.map((l, i) => (
                <tr key={i}>
                  {tipo === "tassel" ? (
                    <>
                      <td><input value={l.cor || ""} onChange={(e) => setLinha(i, { cor: e.target.value })} placeholder="Cor (ex.: AREIA)" /></td>
                      <td>
                        <select value={l.tamanho || "G"} onChange={(e) => setLinha(i, { tamanho: e.target.value })}>
                          <option value="G">G (peseira)</option>
                          <option value="P">P (almofada)</option>
                        </select>
                      </td>
                      <td className="n"><input className="n" style={{ width: "100%" }} type="number" min={0} value={l.qtd || ""} onChange={(e) => setLinha(i, { qtd: Number(e.target.value) })} /></td>
                    </>
                  ) : (
                    <>
                      <td>
                        <select value={l.nome || ""} onChange={(e) => setLinha(i, { nome: e.target.value })}>
                          <option value="">— serviço —</option>
                          {servicos.map((s) => <option key={s.nome} value={s.nome}>{s.nome}</option>)}
                        </select>
                      </td>
                      <td className="n"><input className="n" style={{ width: "100%" }} type="number" min={0} value={l.qtd || ""} onChange={(e) => setLinha(i, { qtd: Number(e.target.value) })} /></td>
                      <td className="n">{brl(valorDe(l.nome))}</td>
                      <td className="n b">{brl(valorDe(l.nome) * (Number(l.qtd) || 0))}</td>
                    </>
                  )}
                  <td><button className="ds-rx" title="Remover linha" onClick={() => delLinha(i)}>✕</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <button className="ds-btn ds-sm ds-out" style={{ marginTop: 10 }} onClick={addLinha}>+ Adicionar serviço</button>
          {msg && <div className="ds-pw-erro">{msg}</div>}
        </div>
      </div>
      <div className="tnv-foot rm-avfoot">
        {tipo === "costura"
          ? <span className="rm-total">Total geral: <b>{brl(totalValor)}</b></span>
          : <span className="rm-total">Total: <b>{totalQtd}</b> tasseis</span>}
        <span className="sp" />
        <span className="rm-hint">{tipo === "tassel" ? "3 vias" : "2 vias"}</span>
        <button className="ds-btn ds-pri" disabled={gerando} onClick={gerar}>{gerando ? "Gerando…" : "Gerar romaneio"}</button>
      </div>
    </>
  );
}

/* ============================================================================
   ROMANEIOS GERADOS (status, retorno, editar, excluir + desfazer)
   ========================================================================== */
export function RomaneiosGerados() {
  const [corrigir, setCorrigir] = useState("");
  const [itens, setItens] = useState<EmitidoRomaneio[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [fTipo, setFTipo] = useState<"" | "costura" | "tassel">("");
  const [fStatus, setFStatus] = useState<"" | "pendente" | "retornou">("");
  const [soAtrasados, setSoAtrasados] = useState(false);
  const [busca, setBusca] = useState("");
  const [editar, setEditar] = useState<EmitidoRomaneio | null>(null);
  const [scanner, setScanner] = useState(false);

  function recarregar() {
    api.listarEmitidos({}).then((l) => setItens(Array.isArray(l) ? l : [])).catch(() => {}).finally(() => setCarregando(false));
  }
  useEffect(() => {
    recarregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Recarrega ao desfazer/refazer (undo global).
  useEffect(() => {
    const h = () => recarregar();
    window.addEventListener("historico:mudou", h);
    return () => window.removeEventListener("historico:mudou", h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hoje = new Date().toISOString().slice(0, 10);
  const atrasado = (e: EmitidoRomaneio) => !e.retornou && !!e.data_retorno && e.data_retorno.slice(0, 10) < hoje;

  async function marcarRetorno(e: EmitidoRomaneio, retornou: boolean) {
    await api.marcarRetornoRomaneio(e.tipo, e.pedido_id, retornou).catch(() => {});
    historico.registrar({
      label: retornou ? `marcar retorno ${e.numero}` : `desmarcar retorno ${e.numero}`,
      desfazer: () => api.marcarRetornoRomaneio(e.tipo, e.pedido_id, !retornou),
      refazer: () => api.marcarRetornoRomaneio(e.tipo, e.pedido_id, retornou),
    });
    recarregar();
  }
  async function excluir(e: EmitidoRomaneio) {
    if (!(await dialog.confirmar({ titulo: `Excluir o romaneio Nº ${e.numero}?`, texto: "Dá para desfazer (Ctrl+Z).", okLabel: "Excluir", perigo: true }))) return;
    await api.excluirEmitido(e.tipo, e.pedido_id, true).catch(() => {});
    historico.registrar({
      label: `excluir romaneio ${e.numero}`,
      desfazer: () => api.excluirEmitido(e.tipo, e.pedido_id, false),
      refazer: () => api.excluirEmitido(e.tipo, e.pedido_id, true),
    });
    recarregar();
  }

  const kpi = {
    total: itens.length,
    pend: itens.filter((e) => !e.retornou).length,
    ret: itens.filter((e) => !!e.retornou).length,
    atr: itens.filter(atrasado).length,
  };
  const q = busca.trim().toLowerCase();
  const lista = itens.filter((e) =>
    (!fTipo || e.tipo === fTipo) &&
    (!fStatus || (fStatus === "pendente" ? !e.retornou : !!e.retornou)) &&
    (!soAtrasados || atrasado(e)) &&
    (!q || e.numero.toLowerCase().includes(q) || (e.cliente || "").toLowerCase().includes(q) || (e.pessoa || "").toLowerCase().includes(q))
  );
  const totalValor = lista.reduce((s, e) => s + (Number(e.total_valor) || 0), 0);
  const limparTudo = () => { setFTipo(""); setFStatus(""); setSoAtrasados(false); };
  const nenhumFiltro = !fTipo && !fStatus && !soAtrasados;

  return (
    <>
      <div className="tnv-tools">
        <Busca valor={busca} onChange={setBusca} placeholder="Buscar por número, cliente ou prestador…" />
        <div className="rm-chips">
          <button className={"rm-chip" + (nenhumFiltro ? " on" : "")} onClick={limparTudo}>Todos</button>
          <button className={"rm-chip" + (fTipo === "costura" ? " on" : "")} onClick={() => setFTipo(fTipo === "costura" ? "" : "costura")}>Costura</button>
          <button className={"rm-chip" + (fTipo === "tassel" ? " on" : "")} onClick={() => setFTipo(fTipo === "tassel" ? "" : "tassel")}>Tassel</button>
          <button className={"rm-chip" + (fStatus === "pendente" ? " on" : "")} onClick={() => setFStatus(fStatus === "pendente" ? "" : "pendente")}>Pendentes</button>
          <button className={"rm-chip" + (fStatus === "retornou" ? " on" : "")} onClick={() => setFStatus(fStatus === "retornou" ? "" : "retornou")}>Retornados</button>
        </div>
        <button className="tnv-tbtn ic pri" onClick={() => setScanner(true)} title="Escanear o QR do romaneio para dar baixa no certo"><Ic d={D.qr} s={15} />Dar baixa por QR</button>
      </div>
      <div className="tnv-kstrip">
        <button className={"tnv-ki" + (nenhumFiltro ? " on" : "")} onClick={limparTudo}><span className="kn">{kpi.total}</span><span className="kl">Total de romaneios</span></button>
        <button className={"tnv-ki" + (fStatus === "pendente" && !soAtrasados ? " on" : "")} onClick={() => { setSoAtrasados(false); setFStatus(fStatus === "pendente" ? "" : "pendente"); }}><span className="kn orange">{kpi.pend}</span><span className="kl">Pendentes</span></button>
        <button className={"tnv-ki" + (fStatus === "retornou" ? " on" : "")} onClick={() => { setSoAtrasados(false); setFStatus(fStatus === "retornou" ? "" : "retornou"); }}><span className="kn green">{kpi.ret}</span><span className="kl">Retornados</span></button>
        <button className={"tnv-ki" + (soAtrasados ? " on" : "")} onClick={() => { setFStatus(""); setSoAtrasados((v) => !v); }}><span className="kn red">{kpi.atr}</span><span className="kl">Atrasados</span></button>
      </div>
      {scanner && <ScannerBaixa onFechar={() => setScanner(false)} onBaixa={recarregar} />}

      <div className="tnv-tblbox">
        <div className="tnv-scroll">
          <table className="tnv-grid tnv-simple rmt" style={{ width: "100%" }}>
            <colgroup>
              <col style={{ width: "90px" }} /><col style={{ width: "80px" }} /><col /><col style={{ width: "140px" }} /><col style={{ width: "120px" }} /><col style={{ width: "90px" }} /><col style={{ width: "100px" }} /><col style={{ width: "170px" }} /><col style={{ width: "100px" }} /><col style={{ width: "290px" }} />
            </colgroup>
            <thead>
              <tr>
                <th><div className="thin">Nº</div></th><th><div className="thin">Tipo</div></th><th><div className="thin">Cliente</div></th><th><div className="thin">Prestador</div></th>
                <th><div className="thin">Gerado por</div></th><th><div className="thin">Saída</div></th><th><div className="thin">Retorno previsto</div></th>
                <th><div className="thin">Situação / Retorno</div></th><th className="r"><div className="thin">Valor</div></th><th className="r"><div className="thin">Ações</div></th>
              </tr>
            </thead>
            <tbody>
              {carregando ? <Vazio cols={10} txt="Carregando…" /> : lista.length === 0 ? <Vazio cols={10} txt="— nenhum romaneio gerado para este filtro" /> : lista.map((e, i) => {
                const atr = atrasado(e);
                return (
                  <tr key={e.tipo + e.pedido_id} className={(i % 2 ? "alt" : "") + (atr ? " s-late" : "")}>
                    <td><span className="tnv-cnum tnv-num">{e.numero}</span></td>
                    <td><span className="tnv-parte">{e.tipo === "tassel" ? "Tassel" : "Costura"}</span></td>
                    <td><span className="tnv-cli" title={e.cliente || ""}>{e.cliente || "—"}</span></td>
                    <td><span className="tnv-parte">{e.pessoa || "—"}</span></td>
                    <td>{e.gerado_por ? <span className="tnv-parte" title={dthora(e.updated_at)}>{e.gerado_por}</span> : "—"}</td>
                    <td><span className="tnv-dt tnv-num">{br(e.data_saida)}</span></td>
                    <td><span className={"tnv-dt tnv-num" + (atr ? " tnv-late" : "")}>{br(e.data_retorno)}</span></td>
                    <td>
                      {e.retornou
                        ? <span className="rm-sit ok" title={(e.retorno_por ? `Retorno por ${e.retorno_por}` : "") + (e.retorno_em ? ` em ${dthora(e.retorno_em)}` : "")}>Retornado{e.retorno_em ? ` · ${dthora(e.retorno_em).slice(0, 10)}` : e.data_retorno_real ? ` · ${br(e.data_retorno_real)}` : ""}</span>
                        : atr ? <span className="rm-sit late">Atrasado</span> : <span className="rm-sit pend">Pendente</span>}
                    </td>
                    <td className="r"><span className="tnv-num">{brl(e.total_valor)}</span></td>
                    <td>
                      <div className="rm-acts">
                        <IcBtn d={D.eye} title="Ver PDF" onClick={() => abrirPdf(pdfUrl(e), "romaneio-" + e.numero + ".pdf").catch((x) => erro(x, "Não consegui abrir o PDF."))} />
                        {e.retornou
                          ? <IcBtn d={D.undo} title="Desfazer o retorno" onClick={() => marcarRetorno(e, false)} />
                          : <button className="tnv-ab sec" style={{ width: "auto", padding: "0 10px" }} title="Marcar como retornado" onClick={() => marcarRetorno(e, true)}>Registrar retorno</button>}
                        <IcBtn d={D.pen} title="Editar" onClick={() => setEditar(e)} />
                        {e.tipo === "costura" && <IcBtn d={D.receipt} title="Editar serviços e valores" onClick={() => setCorrigir(e.pedido_id)} />}
                        <IcBtn d={D.trash} title="Excluir" perigo onClick={() => excluir(e)} />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      <div className="tnv-foot">
        <span>Romaneios exibidos: <b>{lista.length}</b></span>
        <span>Valor exibido: <b className="tnv-num">{brl(totalValor)}</b></span>
        <span className="sp" />
        <span className="env">Editar e excluir com desfazer (Ctrl+Z).</span>
      </div>
      {corrigir && <CorrigirRomaneio id={corrigir} onFechar={() => setCorrigir("")} onSalvo={() => { setCorrigir(""); recarregar(); }} />}
      {editar && <EditarEmitidoModal emitido={editar} onFechar={() => setEditar(null)} onSalvo={() => { setEditar(null); recarregar(); }} />}
    </>
  );
}

function EditarEmitidoModal({ emitido, onFechar, onSalvo }: { emitido: EmitidoRomaneio; onFechar: () => void; onSalvo: () => void }) {
  const [pessoas, setPessoas] = useState<string[]>([]);
  const [pessoa, setPessoa] = useState(emitido.pessoa || "");
  const [volumes, setVolumes] = useState(emitido.volumes || "");
  const [dataRetorno, setDataRetorno] = useState(emitido.data_retorno || "");
  const [salvando, setSalvando] = useState(false);
  const ehTassel = emitido.tipo === "tassel";

  useEffect(() => {
    api.listarPrestadores().then((l) => setPessoas(l.filter((x) => (x.servico || "") === (ehTassel ? "tassel" : "costura")).map((x) => x.nome))).catch(() => {});
  }, [ehTassel]);

  async function salvar() {
    setSalvando(true);
    try {
      await api.editarEmitido(emitido.tipo, emitido.pedido_id, { prestador: pessoa, volumes, dataRetorno });
      onSalvo();
    } catch (e) { erro(e, "Não consegui salvar."); } finally { setSalvando(false); }
  }

  return (
    <Janela titulo={`Editar romaneio Nº ${emitido.numero}`} sub={`${emitido.cliente || "—"} · o PDF é regerado com os novos dados (mantém os itens e valores)`} onFechar={onFechar} onSalvar={salvar} salvando={salvando} okLabel="Salvar e regerar PDF">
      <div className="rm-campos rm-c3">
        <Campo label={ehTassel ? "Prestador de tassel" : "Costureira"}>
          <select value={pessoa} onChange={(e) => setPessoa(e.target.value)}>
            <option value="">— escolher —</option>
            {pessoas.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </Campo>
        <Campo label="Data de retorno"><input type="date" value={dataRetorno} onChange={(e) => setDataRetorno(e.target.value)} /></Campo>
        <Campo label="Volumes"><input type="number" min={0} value={volumes} onChange={(e) => setVolumes(e.target.value)} /></Campo>
      </div>
    </Janela>
  );
}

/* ============================================================================
   PAGAMENTOS (fim do mês, por prestador) — mesma lógica financeira de antes
   ========================================================================== */
// Costureiras têm controle de pago (aguardando · a pagar · pagos); o tassel segue no relatório por mês.
export function RelatoriosPagamento() {
  const [qual, setQual] = useState<"costura" | "tassel">("costura");
  return (
    <>
      <div className="tnv-tools">
        <div className="rm-chips">
          <button className={"rm-chip" + (qual === "costura" ? " on" : "")} onClick={() => setQual("costura")}>Costureiras</button>
          <button className={"rm-chip" + (qual === "tassel" ? " on" : "")} onClick={() => setQual("tassel")}>Tassel</button>
        </div>
      </div>
      {qual === "costura" ? <PagamentoCostureiras /> : <RelatorioTassel />}
    </>
  );
}

function RelatorioTassel() {
  const [data, setData] = useState<PagamentoData | null>(null);
  const [mes, setMes] = useState(() => new Date().toISOString().slice(0, 7));
  const tipo = "tassel" as "costura" | "tassel";
  const [costureira, setCostureira] = useState("");
  const [pessoas, setPessoas] = useState<string[]>([]);
  const [carregando, setCarregando] = useState(true);

  function recarregar() {
    setCarregando(true);
    api.pagamentoCostura(mes, tipo, costureira).then(setData).catch(() => {}).finally(() => setCarregando(false));
  }
  useEffect(() => {
    recarregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mes, tipo, costureira]);
  // Recarrega ao desfazer/refazer (ex.: undo de exclusão de desconto).
  useEffect(() => {
    const h = () => recarregar();
    window.addEventListener("historico:mudou", h);
    return () => window.removeEventListener("historico:mudou", h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mes, tipo, costureira]);
  useEffect(() => {
    setCostureira("");
    api.listarPrestadores()
      .then((l) => setPessoas(l.filter((x) => (x.servico || "") === (tipo === "tassel" ? "tassel" : "costura")).map((x) => x.nome)))
      .catch(() => {});
  }, [tipo]);

  const abrirRelatorio = () => abrirPdf(api.relatorioPagamentoUrl(mes, tipo, costureira), "pagamento-" + mes + ".pdf").catch((e) => erro(e, "Não consegui abrir o PDF."));
  const mesLabel = (m: string) => {
    const [y, mm] = m.split("-");
    const nomes = ["", "Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
    return `${nomes[Number(mm)] || mm} / ${y}`;
  };

  // Indicadores = soma dos campos que cada prestador já traz (nenhum cálculo novo).
  const gs = data?.grupos || [];
  const kRet = gs.reduce((s, g) => s + (Number(g.totalValor) || 0), 0);
  const kPend = gs.reduce((s, g) => s + (Number(g.pendenteValor) || 0), 0);
  const kDesc = gs.reduce((s, g) => s + (Number(g.descontosValor) || 0), 0);
  const kLiq = gs.reduce((s, g) => s + (Number(g.liquido ?? g.totalValor) || 0), 0);

  return (
    <>
      <div className="tnv-tools">
        <label className="rm-inl"><span>Mês (data de saída)</span><input type="month" value={mes} onChange={(e) => setMes(e.target.value)} /></label>
        <label className="rm-inl"><span>{tipo === "tassel" ? "Prestador" : "Costureira"}</span>
          <select value={costureira} onChange={(e) => setCostureira(e.target.value)}>
            <option value="">Todas</option>
            {pessoas.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <button className="tnv-tbtn ic pri" onClick={abrirRelatorio}><Ic d={D.file} s={15} />Gerar PDF</button>
      </div>
      <div className="tnv-kstrip">
        <div className="tnv-ki static"><span className="kn">{brl(kRet)}</span><span className="kl">Serviços retornados</span></div>
        <div className="tnv-ki static"><span className="kn orange">{brl(kPend)}</span><span className="kl">Valor pendente</span></div>
        <div className="tnv-ki static"><span className="kn">{brl(kDesc)}</span><span className="kl">Descontos</span></div>
        <div className="tnv-ki static"><span className="kn teal">{brl(kLiq)}</span><span className="kl">Líquido a pagar</span></div>
      </div>

      <div className="tnv-tblbox">
        <div className="tnv-scroll rm-grupos">
          {carregando || !data ? (
            <div className="tnv-vaz2">Carregando…</div>
          ) : data.grupos.length === 0 ? (
            <div className="tnv-vaz2">— nenhum romaneio emitido em {mesLabel(mes)}</div>
          ) : (
            data.grupos.map((g) => (
              <div className="rm-grp" key={g.costureira}>
                <div className="rm-grp-h">
                  <span className="nm">{g.costureira}</span>
                  <span className="rs">
                    a pagar: <b>{g.totalPecas} {tipo === "tassel" ? "tasseis" : "pç"}</b> · <b>{brl(g.totalValor)}</b>
                    {g.pendentes ? <span className="pn"> · {g.pendentes} pendente(s) {brl(g.pendenteValor || 0)} (não conta)</span> : null}
                  </span>
                  <button className="ds-btn ds-sm ds-out" title="Recibo de pagamento com QR Code Pix" onClick={() => abrirPdf(api.reciboPagamentoUrl(mes, tipo, g.costureira), "recibo-" + g.costureira + ".pdf").catch((e) => erro(e, "Não consegui abrir o recibo."))}><Ic d={D.receipt} s={14} />Recibo (Pix)</button>
                </div>
                <table className="ds-rt rmt2">
                  <thead>
                    <tr><th>Romaneio / Pedido</th><th>Saída</th><th>Retorno previsto</th><th>Situação</th><th className="n">{tipo === "tassel" ? "Tasseis" : "Peças"}</th><th className="n">Valor</th></tr>
                  </thead>
                  <tbody>
                    {g.romaneios.map((r) => (
                      <tr key={r.pedido_id} className={r.retornou ? "" : "pn"}>
                        <td className="b">Nº {r.numero}</td>
                        <td>{br(r.data_saida)}</td>
                        <td>{br(r.data_retorno)}</td>
                        <td>{r.retornou ? <span className="rm-sit ok">Liberado</span> : <span className="rm-sit pend">Pendente</span>}</td>
                        <td className="n">{r.total_pecas}</td>
                        <td className="n b">{brl(r.total_valor)}</td>
                      </tr>
                    ))}
                    <tr className="ds-tot">
                      <td colSpan={4}>{(g.descontosValor || 0) > 0 ? "Subtotal (liberados)" : "Total a pagar"}</td>
                      <td className="n">{g.totalPecas} {tipo === "tassel" ? "tasseis" : "pç"}</td>
                      <td className="n">{brl(g.totalValor)}</td>
                    </tr>
                  </tbody>
                </table>
                <DescontosGrupo g={g} mes={mes} tipo={tipo} onMudar={recarregar} />
              </div>
            ))
          )}
        </div>
      </div>
      <div className="tnv-foot">
        <span>Prestadores: <b>{gs.length}</b></span>
        <span className="sp" />
        <span className="env">Romaneios pendentes aparecem, mas não entram no valor a pagar.</span>
      </div>
    </>
  );
}

// Descontos de UMA prestadora no período (lista + lançar + excluir) dentro do Pagamento.
function DescontosGrupo({ g, mes, tipo, onMudar }: { g: PagamentoCostureira; mes: string; tipo: "costura" | "tassel"; onMudar: () => void }) {
  const [fixos, setFixos] = useState<{ nome: string; valor: number }[]>([]);
  const [abrir, setAbrir] = useState(false);
  const [desc, setDesc] = useState("");
  const [valor, setValor] = useState(0);
  const [data, setData] = useState(() => (mes ? `${mes}-15` : new Date().toISOString().slice(0, 10)));
  const [salvando, setSalvando] = useState(false);

  useEffect(() => { api.listarDescontosFixos().then(setFixos).catch(() => {}); }, []);

  async function lancar() {
    if (valor <= 0 || !desc.trim()) { dialog.avisar("Informe a descrição e um valor maior que zero."); return; }
    setSalvando(true);
    try {
      await api.lancarDesconto({ pessoa: g.costureira, tipo, descricao: desc.trim(), valor, data });
      setDesc(""); setValor(0); setAbrir(false);
      onMudar();
    } catch (e) { erro(e, "Não consegui lançar o desconto."); } finally { setSalvando(false); }
  }
  async function excluir(id: string) {
    await api.excluirDesconto(id, true).catch(() => {});
    historico.registrar({
      label: "excluir desconto",
      desfazer: () => api.excluirDesconto(id, false),
      refazer: () => api.excluirDesconto(id, true),
    });
    onMudar();
  }
  const escolherFixo = (nome: string) => {
    const f = fixos.find((x) => x.nome === nome);
    if (f) { setDesc(f.nome); setValor(f.valor); }
  };

  return (
    <div className="rm-desc">
      {(g.descontos || []).length > 0 && (
        <table className="ds-rt rmt2" style={{ marginBottom: 8 }}>
          <thead><tr><th>Desconto</th><th>Data</th><th className="n">Valor</th><th style={{ width: 40 }} /></tr></thead>
          <tbody>
            {(g.descontos || []).map((d) => (
              <tr key={d.id}>
                <td className="b">{d.descricao || "Desconto"}</td>
                <td>{br(d.data)}</td>
                <td className="n b">− {brl(d.valor)}</td>
                <td><button className="ds-rx" title="Remover (Ctrl+Z desfaz)" onClick={() => excluir(d.id)}>✕</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="rm-desc-f">
        <button className="ds-btn ds-sm ds-sec" onClick={() => setAbrir(true)}><Ic d={D.plus} s={13} />Lançar desconto</button>
        <span className="sp" />
        <span className="liq">Líquido a pagar: <b>{brl(g.liquido ?? g.totalValor)}</b>
          {(g.descontosValor || 0) > 0 && <span className="mut"> (bruto {brl(g.totalValor)} − {brl(g.descontosValor || 0)})</span>}
        </span>
      </div>
      {abrir && (
        <Janela titulo="Lançar desconto" sub={`${g.costureira} · ${tipo === "tassel" ? "Tassel" : "Costura"}`} onFechar={() => setAbrir(false)} onSalvar={lancar} salvando={salvando} okLabel="Lançar">
          <div className="rm-campos rm-c2">
            <div style={{ gridColumn: "span 2" }}><Campo label="Desconto fixo (opcional)">
              <select value="" onChange={(e) => escolherFixo(e.target.value)}>
                <option value="">— escolher um desconto fixo ou preencher abaixo —</option>
                {fixos.map((f) => <option key={f.nome} value={f.nome}>{f.nome} ({brl(f.valor)})</option>)}
              </select>
            </Campo></div>
            <div style={{ gridColumn: "span 2" }}><Campo label="Descrição"><input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="motivo" /></Campo></div>
            <Campo label="Valor"><input type="number" min={0} step="0.01" value={valor || ""} onChange={(e) => setValor(Number(e.target.value))} /></Campo>
            <Campo label="Data"><input type="date" value={data} onChange={(e) => setData(e.target.value)} /></Campo>
          </div>
        </Janela>
      )}
    </div>
  );
}

/* ============================================================================
   CADASTROS: Serviços Costura · Valores Tassel · Descontos · Prestadores
   ========================================================================== */
export function CosturaCadastro() {
  const [itens, setItens] = useState<Costura[]>([]);
  const [busca, setBusca] = useState("");
  const [jan, setJan] = useState<{ editando: boolean; c: Costura } | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [clientes, setClientes] = useState<{ id: string; nome: string; cnpj: string | null }[]>([]);
  const [vincular, setVincular] = useState(false);
  const recarregar = () => { api.listarCostura().then(setItens).catch(() => {}); };
  useEffect(recarregar, []);
  useEffect(() => { api.clientesServico().then(setClientes).catch(() => {}); }, []);

  async function salvar() {
    if (!jan) return;
    if (!jan.c.nome.trim()) { dialog.avisar("Informe o nome do serviço."); return; }
    setSalvando(true);
    try { await api.salvarCostura(jan.c); setJan(null); recarregar(); } catch (e) { erro(e, "Não consegui salvar."); } finally { setSalvando(false); }
  }
  async function remover(c: Costura) {
    if (!(await dialog.confirmar({ titulo: `Excluir o serviço “${c.nome}”?`, texto: "Os romaneios já gerados não mudam.", okLabel: "Excluir", perigo: true }))) return;
    try { await api.excluirCostura(c.nome); recarregar(); } catch (e) { erro(e, "Não consegui excluir."); }
  }
  const q = busca.trim().toLowerCase();
  const lista = q ? itens.filter((c) => c.nome.toLowerCase().includes(q)) : itens;

  return (
    <>
      <div className="tnv-tools">
        <Busca valor={busca} onChange={setBusca} placeholder="Buscar serviço…" />
        <span className="rm-hint">Serviço de um cliente só entra nos pedidos dele; o principal do cliente substitui o principal padrão.</span>
        <button className="tnv-tbtn" onClick={() => setVincular(true)}>Vincular a produtos</button>
        <button className="tnv-tbtn ic pri" onClick={() => setJan({ editando: false, c: { nome: "", valor: 0, agrupamento: "todas" } })}><Ic d={D.plus} s={15} />Novo serviço</button>
      </div>
      <div className="tnv-tblbox" style={{ borderTop: "1px solid var(--line)" }}>
        <div className="tnv-scroll">
          <table className="tnv-grid tnv-simple rmt" style={{ width: "100%" }}>
            <colgroup><col /><col style={{ width: "260px" }} /><col style={{ width: "160px" }} /><col style={{ width: "120px" }} /></colgroup>
            <thead><tr><th><div className="thin">Serviço</div></th><th><div className="thin">Agrupamento</div></th><th className="r"><div className="thin">Valor unitário</div></th><th className="r"><div className="thin">Ações</div></th></tr></thead>
            <tbody>
              {lista.length === 0 ? <Vazio cols={4} txt="— nenhum serviço de costura cadastrado" /> : lista.map((c, i) => (
                <tr key={c.nome} className={i % 2 ? "alt" : ""}>
                  <td><span className="tnv-cli">{c.nome}</span><span className="srv-info">{[c.natureza === "complementar" ? "Complementar" : "Principal", c.cliente_nome ? "Só " + c.cliente_nome : "Todos os clientes", c.somente_produtos ? "só produtos vinculados" : "", c.produtos ? c.produtos + " produto(s)" : "", c.aplicacao === "manual" ? "manual" : "", c.ativo === 0 ? "INATIVO" : ""].filter(Boolean).join(" · ")}</span></td>
                  <td><span className="tnv-parte">{agrupLabel(c.agrupamento)}</span></td>
                  <td className="r"><span className="tnv-num">{brl(c.valor)}</span></td>
                  <td><div className="rm-acts"><IcBtn d={D.pen} title="Editar" onClick={() => setJan({ editando: true, c: { ...c } })} /><IcBtn d={D.trash} title="Excluir" perigo onClick={() => remover(c)} /></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="tnv-foot"><span>Serviços: <b>{lista.length}</b></span><span className="sp" /></div>
      {jan && (
        <Janela titulo={jan.editando ? "Editar serviço" : "Novo serviço"} onFechar={() => setJan(null)} onSalvar={salvar} salvando={salvando} okLabel="Salvar">
          <div className="rm-campos rm-c1">
            <Campo label="Serviço de costura"><input value={jan.c.nome} disabled={jan.editando} onChange={(e) => setJan({ ...jan, c: { ...jan.c, nome: e.target.value } })} placeholder="Ex.: Capas tricô / Etiqueta" autoFocus={!jan.editando} /></Campo>
            <Campo label="Agrupamento (cobra qual família)">
              <select value={jan.c.agrupamento || "todas"} onChange={(e) => setJan({ ...jan, c: { ...jan.c, agrupamento: e.target.value } })}>
                {AGRUP.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
              </select>
            </Campo>
            <Campo label="Valor unitário"><input type="number" min={0} step="0.01" value={jan.c.valor} onChange={(e) => setJan({ ...jan, c: { ...jan.c, valor: Number(e.target.value) } })} autoFocus={jan.editando} /></Campo>
            <Campo label="Cliente">
              <select value={jan.c.cliente_id || ""} onChange={(e) => setJan({ ...jan, c: { ...jan.c, cliente_id: e.target.value || null } })}>
                <option value="">Todos os clientes</option>
                {clientes.map((x) => <option key={x.id} value={x.id}>{x.nome}{x.cnpj ? " · " + x.cnpj : ""}</option>)}
              </select>
            </Campo>
            <Campo label="Produtos">
              <select value={jan.c.somente_produtos ? "1" : "0"} onChange={(e) => setJan({ ...jan, c: { ...jan.c, somente_produtos: Number(e.target.value) } })}>
                <option value="0">Qualquer produto da família</option>
                <option value="1">Somente os produtos vinculados</option>
              </select>
            </Campo>
            <Campo label="Tipo">
              <select value={jan.c.natureza || "principal"} onChange={(e) => setJan({ ...jan, c: { ...jan.c, natureza: e.target.value } })}>
                <option value="principal">Principal (um por peça)</option>
                <option value="complementar">Complementar (soma junto)</option>
              </select>
            </Campo>
            <Campo label="Aplicação">
              <select value={jan.c.aplicacao || "automatica"} onChange={(e) => setJan({ ...jan, c: { ...jan.c, aplicacao: e.target.value } })}>
                <option value="automatica">Automática</option>
                <option value="manual">Manual (só quando escolhido)</option>
              </select>
            </Campo>
            <Campo label="Situação">
              <select value={jan.c.ativo === 0 ? "0" : "1"} onChange={(e) => setJan({ ...jan, c: { ...jan.c, ativo: Number(e.target.value) } })}>
                <option value="1">Ativo</option>
                <option value="0">Inativo</option>
              </select>
            </Campo>
          </div>
        </Janela>
      )}
      {vincular && (
        <div className="ds-dlg-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) { setVincular(false); recarregar(); } }}>
          <div className="ds-pw defr-janela" role="dialog" aria-modal="true" aria-label="Vincular serviços a produtos">
            <div className="ds-pw-t"><span className="ds-pw-tt">Serviços de produção · vários produtos</span><button type="button" className="ds-pw-x" title="fechar" onClick={() => { setVincular(false); recarregar(); }}>✕</button></div>
            <div className="ds-pw-b"><ServicosDeProdutos /></div>
          </div>
        </div>
      )}
    </>
  );
}

export function TasseisCadastro() {
  const [itens, setItens] = useState<Tassel[]>([]);
  const [busca, setBusca] = useState("");
  const [jan, setJan] = useState<{ editando: boolean; t: Tassel } | null>(null);
  const [salvando, setSalvando] = useState(false);
  const recarregar = () => { api.listarTasseis().then(setItens).catch(() => {}); };
  useEffect(recarregar, []);

  async function salvar() {
    if (!jan) return;
    if (!jan.t.cor.trim()) { dialog.avisar("Informe a cor."); return; }
    setSalvando(true);
    try { await api.salvarTassel(jan.t); setJan(null); recarregar(); } catch (e) { erro(e, "Não consegui salvar."); } finally { setSalvando(false); }
  }
  async function remover(t: Tassel) {
    if (!(await dialog.confirmar({ titulo: `Excluir o valor de ${t.cor} · ${t.tamanho}?`, okLabel: "Excluir", perigo: true }))) return;
    try { await api.excluirTassel(t.cor, t.tamanho); recarregar(); } catch (e) { erro(e, "Não consegui excluir."); }
  }
  const q = busca.trim().toLowerCase();
  const lista = q ? itens.filter((t) => t.cor.toLowerCase().includes(q)) : itens;

  return (
    <>
      <div className="tnv-tools">
        <Busca valor={busca} onChange={setBusca} placeholder="Buscar cor…" />
        <span className="rm-hint">Valor da mão de obra por tassel, por cor e tamanho (G = peseira, P = almofada).</span>
        <button className="tnv-tbtn ic pri" onClick={() => setJan({ editando: false, t: { cor: "", tamanho: "G", valor: 0 } })}><Ic d={D.plus} s={15} />Novo valor</button>
      </div>
      <div className="tnv-tblbox" style={{ borderTop: "1px solid var(--line)" }}>
        <div className="tnv-scroll">
          <table className="tnv-grid tnv-simple rmt" style={{ width: "100%" }}>
            <colgroup><col /><col style={{ width: "200px" }} /><col style={{ width: "180px" }} /><col style={{ width: "120px" }} /></colgroup>
            <thead><tr><th><div className="thin">Cor</div></th><th><div className="thin">Tamanho</div></th><th className="r"><div className="thin">Valor unitário</div></th><th className="r"><div className="thin">Ações</div></th></tr></thead>
            <tbody>
              {lista.length === 0 ? <Vazio cols={4} txt="— nenhum valor de tassel cadastrado" /> : lista.map((t, i) => (
                <tr key={t.cor + "|" + t.tamanho} className={i % 2 ? "alt" : ""}>
                  <td><span className="tnv-cli">{t.cor}</span></td>
                  <td><span className="tnv-parte">{t.tamanho === "P" ? "P (almofada)" : t.tamanho === "G" ? "G (peseira)" : t.tamanho}</span></td>
                  <td className="r"><span className="tnv-num">{brl(t.valor)}</span></td>
                  <td><div className="rm-acts"><IcBtn d={D.pen} title="Editar" onClick={() => setJan({ editando: true, t: { ...t } })} /><IcBtn d={D.trash} title="Excluir" perigo onClick={() => remover(t)} /></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="tnv-foot"><span>Valores: <b>{lista.length}</b></span><span className="sp" /></div>
      {jan && (
        <Janela titulo={jan.editando ? "Editar valor de tassel" : "Novo valor de tassel"} onFechar={() => setJan(null)} onSalvar={salvar} salvando={salvando} okLabel="Salvar">
          <div className="rm-campos rm-c1">
            <Campo label="Cor"><input value={jan.t.cor} disabled={jan.editando} onChange={(e) => setJan({ ...jan, t: { ...jan.t, cor: e.target.value } })} placeholder="Ex.: AREIA" autoFocus={!jan.editando} /></Campo>
            <Campo label="Tamanho">
              <select value={jan.t.tamanho} disabled={jan.editando} onChange={(e) => setJan({ ...jan, t: { ...jan.t, tamanho: e.target.value } })}>
                <option value="G">G (peseira)</option>
                <option value="P">P (almofada)</option>
              </select>
            </Campo>
            <Campo label="Valor unitário (mão de obra)"><input type="number" min={0} step="0.01" value={jan.t.valor} onChange={(e) => setJan({ ...jan, t: { ...jan.t, valor: Number(e.target.value) } })} autoFocus={jan.editando} /></Campo>
          </div>
        </Janela>
      )}
    </>
  );
}

export function DescontosCadastro() {
  const [itens, setItens] = useState<{ nome: string; valor: number }[]>([]);
  const [busca, setBusca] = useState("");
  const [jan, setJan] = useState<{ editando: boolean; d: { nome: string; valor: number } } | null>(null);
  const [salvando, setSalvando] = useState(false);
  const recarregar = () => { api.listarDescontosFixos().then(setItens).catch(() => {}); };
  useEffect(recarregar, []);

  async function salvar() {
    if (!jan) return;
    if (!jan.d.nome.trim()) { dialog.avisar("Informe a descrição do desconto."); return; }
    setSalvando(true);
    try { await api.salvarDescontoFixo(jan.d); setJan(null); recarregar(); } catch (e) { erro(e, "Não consegui salvar."); } finally { setSalvando(false); }
  }
  async function remover(d: { nome: string; valor: number }) {
    if (!(await dialog.confirmar({ titulo: `Excluir o desconto “${d.nome}”?`, okLabel: "Excluir", perigo: true }))) return;
    try { await api.excluirDescontoFixo(d.nome); recarregar(); } catch (e) { erro(e, "Não consegui excluir."); }
  }
  const q = busca.trim().toLowerCase();
  const lista = q ? itens.filter((d) => d.nome.toLowerCase().includes(q)) : itens;

  return (
    <>
      <div className="tnv-tools">
        <Busca valor={busca} onChange={setBusca} placeholder="Buscar desconto…" />
        <span className="rm-hint">Descontos fixos reutilizáveis (ex.: “Almofada refeita”). Você aplica nos Pagamentos e eles abatem do líquido a pagar.</span>
        <button className="tnv-tbtn ic pri" onClick={() => setJan({ editando: false, d: { nome: "", valor: 0 } })}><Ic d={D.plus} s={15} />Novo desconto</button>
      </div>
      <div className="tnv-tblbox" style={{ borderTop: "1px solid var(--line)" }}>
        <div className="tnv-scroll">
          <table className="tnv-grid tnv-simple rmt" style={{ width: "100%" }}>
            <colgroup><col /><col style={{ width: "180px" }} /><col style={{ width: "120px" }} /></colgroup>
            <thead><tr><th><div className="thin">Descrição</div></th><th className="r"><div className="thin">Valor</div></th><th className="r"><div className="thin">Ações</div></th></tr></thead>
            <tbody>
              {lista.length === 0 ? <Vazio cols={3} txt="— nenhum desconto fixo cadastrado" /> : lista.map((d, i) => (
                <tr key={d.nome} className={i % 2 ? "alt" : ""}>
                  <td><span className="tnv-cli">{d.nome}</span></td>
                  <td className="r"><span className="tnv-num">{brl(d.valor)}</span></td>
                  <td><div className="rm-acts"><IcBtn d={D.pen} title="Editar" onClick={() => setJan({ editando: true, d: { ...d } })} /><IcBtn d={D.trash} title="Excluir" perigo onClick={() => remover(d)} /></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="tnv-foot"><span>Descontos: <b>{lista.length}</b></span><span className="sp" /></div>
      {jan && (
        <Janela titulo={jan.editando ? "Editar desconto" : "Novo desconto"} onFechar={() => setJan(null)} onSalvar={salvar} salvando={salvando} okLabel="Salvar">
          <div className="rm-campos rm-c1">
            <Campo label="Descrição"><input value={jan.d.nome} disabled={jan.editando} onChange={(e) => setJan({ ...jan, d: { ...jan.d, nome: e.target.value } })} placeholder="Ex.: Almofada refeita" autoFocus={!jan.editando} /></Campo>
            <Campo label="Valor"><input type="number" min={0} step="0.01" value={jan.d.valor} onChange={(e) => setJan({ ...jan, d: { ...jan.d, valor: Number(e.target.value) } })} autoFocus={jan.editando} /></Campo>
          </div>
        </Janela>
      )}
    </>
  );
}

const VAZIO_PREST: Prestador = { nome: "", telefone: "", servico: "costura", obs: "", pix: "", cidade: "" };
export function PrestadoresCadastro() {
  const [itens, setItens] = useState<Prestador[]>([]);
  const [busca, setBusca] = useState("");
  const [jan, setJan] = useState<{ editando: boolean; p: Prestador } | null>(null);
  const [salvando, setSalvando] = useState(false);
  const recarregar = () => { api.listarPrestadores().then(setItens).catch(() => {}); };
  useEffect(recarregar, []);

  async function salvar() {
    if (!jan) return;
    if (!jan.p.nome.trim()) { dialog.avisar("Informe o nome do prestador."); return; }
    setSalvando(true);
    try { await api.salvarPrestador(jan.p); setJan(null); recarregar(); } catch (e) { erro(e, "Não consegui salvar."); } finally { setSalvando(false); }
  }
  async function remover(p: Prestador) {
    if (!(await dialog.confirmar({ titulo: `Excluir o prestador “${p.nome}”?`, texto: "Os romaneios e pagamentos já registrados dele permanecem.", okLabel: "Excluir", perigo: true }))) return;
    try { await api.excluirPrestador(p.nome); recarregar(); } catch (e) { erro(e, "Não consegui excluir."); }
  }
  const q = busca.trim().toLowerCase();
  const lista = q ? itens.filter((p) => p.nome.toLowerCase().includes(q) || (p.cidade || "").toLowerCase().includes(q)) : itens;
  const nomeServ = (s?: string | null) => (s === "tassel" ? "Tassel" : s === "outro" ? "Outro" : "Costura");

  return (
    <>
      <div className="tnv-tools">
        <Busca valor={busca} onChange={setBusca} placeholder="Buscar prestador ou cidade…" />
        <span className="rm-hint">A chave Pix e a cidade entram no recibo de pagamento (QR Code Pix com o valor preenchido).</span>
        <button className="tnv-tbtn ic pri" onClick={() => setJan({ editando: false, p: { ...VAZIO_PREST } })}><Ic d={D.plus} s={15} />Novo prestador</button>
      </div>
      <div className="tnv-tblbox" style={{ borderTop: "1px solid var(--line)" }}>
        <div className="tnv-scroll">
          <table className="tnv-grid tnv-simple rmt" style={{ width: "100%" }}>
            <colgroup><col /><col style={{ width: "170px" }} /><col style={{ width: "120px" }} /><col style={{ width: "240px" }} /><col style={{ width: "170px" }} /><col style={{ width: "120px" }} /></colgroup>
            <thead><tr><th><div className="thin">Nome</div></th><th><div className="thin">Telefone</div></th><th><div className="thin">Serviço</div></th><th><div className="thin">Chave Pix</div></th><th><div className="thin">Cidade</div></th><th className="r"><div className="thin">Ações</div></th></tr></thead>
            <tbody>
              {lista.length === 0 ? <Vazio cols={6} txt="— nenhum prestador cadastrado" /> : lista.map((p, i) => (
                <tr key={p.nome} className={i % 2 ? "alt" : ""}>
                  <td><span className="tnv-cli">{p.nome}</span></td>
                  <td><span className="tnv-parte">{p.telefone || "—"}</span></td>
                  <td><span className="tnv-parte">{nomeServ(p.servico)}</span></td>
                  <td><span className="tnv-parte" title={p.pix || ""}>{p.pix || "—"}</span></td>
                  <td><span className="tnv-parte">{p.cidade || "—"}</span></td>
                  <td><div className="rm-acts"><IcBtn d={D.pen} title="Editar" onClick={() => setJan({ editando: true, p: { ...p } })} /><IcBtn d={D.trash} title="Excluir" perigo onClick={() => remover(p)} /></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="tnv-foot"><span>Prestadores: <b>{lista.length}</b></span><span className="sp" /></div>
      {jan && (
        <Janela titulo={jan.editando ? "Editar prestador" : "Novo prestador"} onFechar={() => setJan(null)} onSalvar={salvar} salvando={salvando} okLabel="Salvar" largura={560}>
          <div className="rm-campos rm-c2">
            <div style={{ gridColumn: "span 2" }}><Campo label="Nome"><input value={jan.p.nome} disabled={jan.editando} onChange={(e) => setJan({ ...jan, p: { ...jan.p, nome: e.target.value } })} placeholder="Nome do prestador" autoFocus={!jan.editando} /></Campo></div>
            <Campo label="Telefone"><input value={jan.p.telefone ?? ""} onChange={(e) => setJan({ ...jan, p: { ...jan.p, telefone: e.target.value } })} placeholder="(00) 00000-0000" /></Campo>
            <Campo label="Serviço">
              <select value={jan.p.servico ?? "costura"} onChange={(e) => setJan({ ...jan, p: { ...jan.p, servico: e.target.value } })}>
                <option value="costura">Costura</option>
                <option value="tassel">Tassel</option>
                <option value="outro">Outro</option>
              </select>
            </Campo>
            <div style={{ gridColumn: "span 2" }}><Campo label="Chave Pix"><input value={jan.p.pix ?? ""} onChange={(e) => setJan({ ...jan, p: { ...jan.p, pix: e.target.value } })} placeholder="CPF, e-mail, telefone ou aleatória" /></Campo></div>
            <div style={{ gridColumn: "span 2" }}><Campo label="Cidade"><input value={jan.p.cidade ?? ""} onChange={(e) => setJan({ ...jan, p: { ...jan.p, cidade: e.target.value } })} placeholder="Cidade" /></Campo></div>
          </div>
        </Janela>
      )}
    </>
  );
}

