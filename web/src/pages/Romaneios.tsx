import { escrita } from "../../../src/escrita";
import type { Pendencia } from "../api";
import { ServicosDeProdutos } from "../components/ServicosCostura";
import { dialog } from "../ds/dialog";
import { useEffect, useState } from "react";
import { api, type RomaneioPedido, type RomaneioData, type Costura } from "../api";
import { abrirPdf, brl, br, agrupLabel } from "../romaneiosUtil";
import { tabelaDeTasseis, valorDoTassel } from "../../../src/tassel";
import {
  Busca, RomaneioAvulso, RomaneiosGerados, RelatoriosPagamento, CosturaCadastro, TasseisCadastro, DescontosCadastro, PrestadoresCadastro,
} from "./RomaneiosTelas";
import "../tecelagem-nova.css";
import ClienteNome, { casaCliente } from "../components/ClienteNome";

// ROMANEIOS — módulo no padrão visual dos setores: cabeçalho azul-marinho, abas curtas em uma linha e,
// abaixo, a tela da aba (tabela compacta / indicadores / janelas internas). Só aparência: a lógica
// (cálculos, PDFs, QR, vias, retornos, pagamentos) é a mesma de antes.
type AbaRomaneio = "tassel" | "avulso" | "gerados" | "relatorios" | "tasseis" | "costura" | "vinculos" | "descontos" | "prestadores";
const ABAS: { id: AbaRomaneio; label: string }[] = [
  { id: "gerados", label: "Gerados" },
  { id: "tassel", label: "Tassel" },
  { id: "avulso", label: "Avulso" },
  { id: "relatorios", label: "Pagamentos" },
  { id: "costura", label: "Serviços Costura" },
  { id: "vinculos", label: "Serviços por Produto" },
  { id: "tasseis", label: "Valores Tassel" },
  { id: "descontos", label: "Descontos" },
  { id: "prestadores", label: "Prestadores" },
];

export function Romaneios() {
  // Mantém a aba ao atualizar a página (não volta para a primeira).
  const [aba, setAba] = useState<AbaRomaneio>(() => {
    try { const v = localStorage.getItem("romaneios-aba") as AbaRomaneio; return ABAS.some((a) => a.id === v) ? v : "gerados"; } catch { return "gerados"; }
  });
  useEffect(() => {
    try { localStorage.setItem("romaneios-aba", aba); } catch { /* ok */ }
  }, [aba]);
  return (
    <div className="quadro-page tec-nova">
      <div className="tnv tnv-app">
        <div className="tnv-faixa">
          <span className="tnv-fic">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /><path d="M9 13h6" /><path d="M9 17h4" /></svg>
          </span>
          <h1>Romaneios</h1>
          <span className="tnv-fsp" />
        </div>
        <div className="tnv-dtabs-wrap">
          <div className="tnv-dtabs rm-tabs">
            {ABAS.map((a) => (
              <button key={a.id} type="button" className={"tnv-dtab" + (aba === a.id ? " on" : "")} onClick={() => setAba(a.id)}>
                <span className="main"><span className="nm">{a.label}</span></span>
              </button>
            ))}
          </div>
        </div>
        <div className="rm-body">
          {aba === "tassel" && <RomaneiosPedidos />}
          {aba === "avulso" && <RomaneioAvulso />}
          {aba === "gerados" && <RomaneiosGerados />}
          {aba === "relatorios" && <RelatoriosPagamento />}
          {aba === "costura" && <CosturaCadastro />}
          {aba === "vinculos" && <div className="srv-pagina"><ServicosDeProdutos /></div>}
          {aba === "tasseis" && <TasseisCadastro />}
          {aba === "descontos" && <DescontosCadastro />}
          {aba === "prestadores" && <PrestadoresCadastro />}
        </div>
      </div>
    </div>
  );
}

// ── Pedidos de produção com tassel a confeccionar ────────────────────────────
// O romaneio de COSTURA não é criado aqui: nasce só no Corte (regra do André).
function RomaneiosPedidos() {
  const tipo = "tassel" as "costura" | "tassel";
  const [itens, setItens] = useState<RomaneioPedido[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [busca, setBusca] = useState("");
  const [aberto, setAberto] = useState<RomaneioPedido | null>(null);

  function recarregar() {
    api.listarRomaneiosPedidos().then(setItens).catch(() => {}).finally(() => setCarregando(false));
  }
  useEffect(() => { recarregar(); }, []);

  const q = busca.trim().toLowerCase();
  const base = tipo === "tassel" ? itens.filter((p) => p.temTassel) : itens;
  const lista = q
    ? base.filter((p) => p.numero.toLowerCase().includes(q) || casaCliente(p, q))
    : base;
  const qtdDe = (p: RomaneioPedido) => (tipo === "tassel" ? p.tasselTasseis ?? 0 : p.totalPecas) || 0;
  const valorDe = (p: RomaneioPedido) => (tipo === "tassel" ? p.tasselValor ?? 0 : p.valorEstimado ?? 0);
  const totalQtd = lista.reduce((s, p) => s + Number(qtdDe(p)), 0);

  return (
    <>
      <div className="tnv-tools">
        <Busca valor={busca} onChange={setBusca} placeholder="Buscar pedido, OP ou cliente…" />
        <span className="rm-hint">
          {tipo === "tassel"
            ? "Pedidos com tassel a confeccionar (ainda não são romaneios; os criados ficam em Gerados)."
            : "Pedidos que vão para produção. Gera o romaneio de costura (2 vias) para a costureira."}
        </span>
        <button className="tnv-tbtn ic" onClick={recarregar} title="Atualizar">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 1 1-2.6-6.4" /><path d="M21 3v6h-6" /></svg>Atualizar
        </button>
      </div>
      <div className="tnv-tblbox" style={{ borderTop: "1px solid var(--line)" }}>
        <div className="tnv-scroll">
          <table className="tnv-grid tnv-simple tnv-wide rmt" style={{ width: "100%" }}>
            <colgroup><col style={{ width: "150px" }} /><col /><col style={{ width: "140px" }} /><col style={{ width: "120px" }} /><col style={{ width: "100px" }} /><col style={{ width: "130px" }} /><col style={{ width: "180px" }} /></colgroup>
            <thead>
              <tr>
                <th><div className="thin">Pedido / OP</div></th><th><div className="thin">Cliente</div></th><th><div className="thin">Tipo</div></th><th><div className="thin">Entrega</div></th>
                <th className="r"><div className="thin">{tipo === "tassel" ? "Tasseis" : "Peças"}</div></th><th className="r"><div className="thin">Valor</div></th><th className="r"><div className="thin">Ações</div></th>
              </tr>
            </thead>
            <tbody>
              {carregando ? (
                <tr><td colSpan={7}><div className="tnv-vaz2">Carregando…</div></td></tr>
              ) : lista.length === 0 ? (
                <tr><td colSpan={7}><div className="tnv-vaz2">{tipo === "tassel" ? "— nenhum pedido com tassel" : "— nenhum pedido de produção"}</div></td></tr>
              ) : lista.map((p, i) => (
                <tr key={p.pedido_id} className={i % 2 ? "alt" : ""} onClick={() => setAberto(p)} title="clique para abrir o romaneio">
                  <td><span className="tnv-cnum tnv-num">{p.numero}</span></td>
                  <td><span className="tnv-cli" title={p.cliente_nome}><ClienteNome c={p} /></span></td>
                  <td><span className="tnv-parte">{p.reposicao ? "Reposição" : "Pedido"}</span></td>
                  <td><span className="tnv-dt tnv-num">{br(p.data_entrega)}</span></td>
                  <td className="r"><span className="tnv-num">{qtdDe(p)}</span></td>
                  <td className="r"><span className="tnv-num">{brl(valorDe(p))}</span></td>
                  <td onClick={(e) => e.stopPropagation()}>
                    <div className="tnv-acts"><button className="tnv-ab pri" onClick={() => setAberto(p)}>Abrir romaneio</button></div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="tnv-foot">
        <span>Pedidos exibidos: <b>{lista.length}</b></span>
        <span>{tipo === "tassel" ? "Tasseis" : "Peças"} exibidos: <b className="tnv-num">{totalQtd}</b></span>
        <span className="sp" />
      </div>
      {aberto && <RomaneioModal pedido={aberto} tipo={tipo} onFechar={() => { setAberto(null); recarregar(); }} />}
    </>
  );
}

// Modal de UM romaneio (costura OU tassel) — itens editáveis + gerar PDF.
type ServEdit = { nome: string; agrupamento: string; qtd: number; valorUnit: number; extra?: boolean };
type TasEdit = { cor: string; tamanho: string; tasseis: number; valorUnit: number };
export function RomaneioModal({ pedido, tipo, parcial, onFechar, onGerado }: { pedido: RomaneioPedido; tipo: "costura" | "tassel"; parcial?: boolean; onFechar: () => void; onGerado?: (prestador: string) => void }) {
  const ehTassel = tipo === "tassel";
  const [data, setData] = useState<RomaneioData | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [pessoas, setPessoas] = useState<string[]>([]);
  const [pessoa, setPessoa] = useState("");
  const [volumes, setVolumes] = useState("");
  const [dataRetorno, setDataRetorno] = useState("");
  const [gerando, setGerando] = useState("");
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  // Confirmação de geração: só gera DEPOIS de imprimir (sem imprimir, nada é registrado).
  const [confirmar, setConfirmar] = useState(false);
  const [impresso, setImpresso] = useState(false); // impressão SOLICITADA (o sistema não enxerga a impressora)
  const [impConfirmada, setImpConfirmada] = useState(false); // operador confirmou que imprimiu
  const [editando, setEditando] = useState(false);
  // Envio parcial: lotes marcados (parte + produto). O lote vai inteiro, sem digitar quantidade (docs/24).
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const alternar = (k: string) => setMarcados((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  // itens editáveis + cadastros (para valores ao adicionar)
  const [serv, setServ] = useState<ServEdit[]>([]);
  const [tas, setTas] = useState<TasEdit[]>([]);
  const [servCad, setServCad] = useState<Costura[]>([]);
  const [valTassel, setValTassel] = useState<Record<string, number>>({});

  useEffect(() => {
    api.obterRomaneio(pedido.pedido_id).then((d) => {
      setData(d);
      setServ(d.servicos.map((s) => ({ nome: s.nome, agrupamento: s.agrupamento, qtd: s.qtd, valorUnit: s.valorUnit })));
      setTas((d.tassel?.linhas || []).map((l) => ({ cor: l.cor, tamanho: l.tamanho, tasseis: l.tasseis, valorUnit: l.valorUnit })));
    }).catch((e) => setErro((e as Error).message)).finally(() => setCarregando(false));
    api.listarPrestadores().then((l) => {
      const nomes = l.filter((x) => (x.servico || "") === (ehTassel ? "tassel" : "costura") && Number(x.ativo ?? 1) !== 0).map((x) => x.nome);
      setPessoas(nomes);
      if (ehTassel && nomes.length === 1) setPessoa((v) => v || nomes[0]); // só há uma prestadora de tassel: já vem escolhida
    }).catch(() => {});
    if (ehTassel) api.listarTasseis().then((l) => setValTassel(tabelaDeTasseis(l))).catch(() => {});
    else api.listarCostura().then(setServCad).catch(() => {});
  }, [pedido.pedido_id, ehTassel]);

  const [previa, setPrevia] = useState<{ servicos: { nome: string; qtd: number; valorUnit: number; total: number }[]; totalValor: number; pendencias: Pendencia[] } | null>(null);
  const [vincular, setVincular] = useState<string[] | null>(null);
  const [recalc, setRecalc] = useState(0);
  const lotes = parcial && !ehTassel ? (data?.corte?.linhas || []).filter((l) => l.disponivel > 0 && marcados.has(l.parte + "|" + l.chave)).map((l) => ({ parte: l.parte, chave: l.chave, qtd: l.disponivel })) : [];
  const chaveLotes = lotes.map((l) => l.parte + "|" + l.chave).join(";");
  useEffect(() => {
    setPrevia(null);
    if (!chaveLotes) return;
    let vivo = true;
    api.calcularRomaneio(pedido.pedido_id, lotes).then((r) => { if (vivo) setPrevia(r); }).catch((e) => setErro((e as Error).message));
    return () => { vivo = false; };
  }, [chaveLotes, pedido.pedido_id, recalc]); // eslint-disable-line react-hooks/exhaustive-deps
  const pendencias = ehTassel ? [] : parcial ? previa?.pendencias || [] : data?.pendencias || [];
  function fecharVinculo() {
    setVincular(null);
    setRecalc((x) => x + 1);
    api.obterRomaneio(pedido.pedido_id).then((d) => { setData(d); setServ(d.servicos.map((s) => ({ nome: s.nome, agrupamento: s.agrupamento, qtd: s.qtd, valorUnit: s.valorUnit }))); }).catch((e) => setErro((e as Error).message));
  }

  // registrar=false → só visualiza; registrar=true → "Gerar" (marca como pendente).
  const linhasCorte = (data?.corte?.linhas || []).filter((l) => l.disponivel > 0);
  const chaveSel = (l: { parte: string; chave: string }) => l.parte + "|" + l.chave;
  // Há peças deste pedido no Corte: gerar o romaneio de costura É enviar (uma operação só).
  const envia = !ehTassel && (data?.corte?.disponivel || 0) > 0;
  const escolhidos = linhasCorte.filter((l) => marcados.has(chaveSel(l)));
  const nEscolhidas = parcial ? escolhidos.reduce((t, l) => t + l.disponivel, 0) : data?.corte?.disponivel || 0;
  const nFicam = Math.max(0, (data?.corte?.disponivel || 0) - nEscolhidas);
  const duasPartes = new Set(linhasCorte.map((l) => l.parte)).size > 1;
  const nomeParte = (p: string) => p.replace(/^parte-unica/, "Única").replace(/^parte-/, "Parte ").replace(/#.*$/, "");
  const noRomaneio = envia ? data?.corte?.noRomaneio || null : null;
  const falta = envia && !pessoa ? "Escolha a costureira." : envia && parcial && !nEscolhidas ? "Marque os lotes que vão ser enviados." : "";
  async function gerar(registrar: boolean, o?: { abrir?: boolean; onImprimir?: () => void }): Promise<boolean> {
    setErro(""); setOk(""); setGerando(registrar ? "gerar" : "ver");
    try {
      const base = { prestador: pessoa, volumes, dataRetorno, registrar };
      const opts = editando
        ? ehTassel
          ? { ...base, linhas: tas.filter((l) => l.tasseis > 0 && l.cor.trim()).map((l) => ({ cor: l.cor, tamanho: l.tamanho, qtd: l.tasseis })) }
          : base
        : base;
      // Costura: se houver serviço ADICIONAL, vai a lista inteira (o servidor confere que os dos produtos não mudaram).
      const comExtras = !ehTassel && !parcial && serv.some((s) => s.extra && s.qtd > 0 && s.nome);
      const corpo = comExtras ? { ...base, servicos: serv.filter((s) => s.qtd > 0 && s.nome).map((s) => ({ nome: s.nome, qtd: s.qtd })) } : opts;
      const itens = parcial && !ehTassel ? escolhidos.map((l) => ({ parte: l.parte, chave: l.chave, qtd: l.disponivel })) : undefined;
      // serviço não identificado: quem envia vê o aviso e decide, antes de gravar
      const r = ehTassel ? await api.gerarRomaneioTassel(pedido.pedido_id, opts) : await api.gerarRomaneioCostura(pedido.pedido_id, { ...corpo, ...(itens ? { itens } : {}) });
      if (o?.abrir !== false) await abrirPdf(r.url, "romaneio.pdf", o?.onImprimir);
      if (registrar) {
        setOk(envia ? "✓ Peças enviadas para a costura e romaneio salvo." : "✓ Romaneio gerado e salvo na base (pendente até retornar).");
        onGerado?.(pessoa);
      }
      return true;
    } catch (e) { setErro((e as Error).message); return false; } finally { setGerando(""); }
  }

  // helpers de edição
  const valDeServ = (nome: string) => servCad.find((s) => s.nome === nome)?.valor || 0;
  const agrDeServ = (nome: string) => servCad.find((s) => s.nome === nome)?.agrupamento || "todas";
  const valDeTas = (cor: string, tam: string) => valorDoTassel(valTassel, cor, tam.toUpperCase());
  const totServ = serv.reduce((s, l) => s + l.qtd * l.valorUnit, 0);
  const totTas = tas.reduce((s, l) => s + l.tasseis * l.valorUnit, 0);
  const tasTot = tas.reduce((s, l) => s + l.tasseis, 0);

  return (
    <div className="ds-dlg-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="ds-pw ds-pw-lg" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="ds-pw-t">
          <span className="ds-pw-tt">{envia ? (parcial ? "Enviar parcial para a Costura" : "Enviar para a Costura") + " · " + pedido.numero : "Romaneio Nº " + pedido.numero + " · " + (ehTassel ? "Tassel" : "Costura") + (data?.parcial ? " · PARCIAL" : "")}</span>
          <button className="ds-pw-x" title="fechar" onClick={onFechar}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
          </button>
        </div>
        <div className="ds-pw-sub"><ClienteNome c={pedido} linha /> · entrega <b>{br(pedido.data_entrega)}</b>{data?.parcial && !ehTassel ? <> · <b>Parcial</b>{data.coresParciais?.length ? <> — {data.coresParciais.join(", ")}</> : null}</> : null}</div>

        <div className="ds-pw-b">
          {erro && <div className="ds-rmsg er">{erro}</div>}
          {ok && <div className="ds-rmsg ok">{ok}</div>}
          <div className="ds-rcampos">
            <div className="ds-field">
              <label>{ehTassel ? "Prestador de tassel" : "Costureira"}</label>
              <select value={pessoa} onChange={(e) => setPessoa(e.target.value)}>
                <option value="">— escolher —</option>
                {pessoas.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
            <div className="ds-field">
              <label>Data retorno (devolução)</label>
              <input type="date" value={dataRetorno} onChange={(e) => setDataRetorno(e.target.value)} />
            </div>
            <div className="ds-field">
              <label>Volumes</label>
              <input type="number" min={0} placeholder="ex.: 2" value={volumes} onChange={(e) => setVolumes(e.target.value)} />
            </div>
          </div>

          {noRomaneio && <div className="ds-rmsg er">{noRomaneio.pecas} peças deste pedido já constam no romaneio {noRomaneio.numero}{noRomaneio.costureira ? " (" + noRomaneio.costureira + ")" : ""}. Elas vão para a costura sem gerar outro romaneio.</div>}

          {parcial && envia && (
            <>
              <div className="ds-rsec">
                <span className="ds-pw-lbl" style={{ margin: 0 }}>Lotes disponíveis no Corte — o lote vai inteiro</span>
                <span className="ds-rsec-acoes">
                  <button className="ds-btn ds-sm ds-sec" disabled={escolhidos.length === linhasCorte.length} onClick={() => setMarcados(new Set(linhasCorte.map(chaveSel)))}>Selecionar todos</button>
                  <button className="ds-btn ds-sm ds-sec" disabled={!escolhidos.length} onClick={() => setMarcados(new Set())}>Limpar seleção</button>
                </span>
              </div>
              <table className="ds-rt">
                <thead><tr><th className="ck"></th><th>Produto</th><th>Cor</th><th>Tamanho</th>{duasPartes && <th>Parte</th>}<th className="n">Peças</th></tr></thead>
                <tbody>
                  {linhasCorte.map((l) => {
                    const k = chaveSel(l), on = marcados.has(k);
                    return (
                      <tr key={k} className={"ds-click" + (on ? " ds-sel" : "")} aria-selected={on} onClick={() => alternar(k)}>
                        <td className="ck"><input type="checkbox" checked={on} onChange={() => alternar(k)} onClick={(e) => e.stopPropagation()} aria-label={"Selecionar " + l.nome} /></td>
                        <td><span className="b">{l.cod ? l.cod + " | " : ""}{l.rot || l.tipo} {escrita(l.modelo)}{l.conferir ? " (conferir)" : ""}</span></td>
                        <td>{escrita(l.cor)}</td>
                        <td>{l.tamanho}</td>
                        {duasPartes && <td>{nomeParte(l.parte)}</td>}
                        <td className="n b">{l.disponivel}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </>
          )}

          {pendencias.length > 0 && (
            <div className="srv-pend">
              <div className="srv-pend-t">Não é possível gerar o romaneio: há produto sem serviço definido.</div>
              <table className="ds-rt">
                <thead><tr><th>Referência</th><th>Produto</th><th>Tamanho</th><th>Peças</th><th>Situação</th></tr></thead>
                <tbody>{pendencias.map((x) => <tr key={x.ref + x.nome + x.motivo}><td className="ds-cod">{x.ref || "—"}</td><td>{x.nome}</td><td>{x.tamanhos.join(", ") || "—"}</td><td>{x.qtd}</td><td>{x.motivo}</td></tr>)}</tbody>
              </table>
              {pendencias.some((x) => x.ref) && <button type="button" className="ds-btn ds-sm ds-pri" onClick={() => setVincular([...new Set(pendencias.map((x) => x.ref).filter(Boolean))])}>Configurar serviços</button>}
              <span className="ds-muted"> Só quem tem acesso a Romaneios, Cadastros ou Produtos consegue salvar.</span>
            </div>
          )}
          {vincular && (
            <div className="ds-dlg-bg">
              <div className="ds-pw defr-janela" role="dialog" aria-modal="true" aria-label="Vincular serviços" onClick={(e) => e.stopPropagation()}>
                <div className="ds-pw-t"><span className="ds-pw-tt">Serviços de produção</span><button type="button" className="ds-pw-x" title="fechar" onClick={fecharVinculo}>✕</button></div>
                <div className="ds-pw-b"><ServicosDeProdutos refs={vincular} /></div>
              </div>
            </div>
          )}
          {parcial && envia && previa && (
            <table className="ds-rt">
              <thead><tr><th>Serviço</th><th className="n">Qtd</th><th className="n">Vl Unit.</th><th className="n">Vl Total</th></tr></thead>
              <tbody>
                {previa.servicos.map((s) => <tr key={s.nome + s.valorUnit}><td>{s.nome}</td><td className="n">{s.qtd}</td><td className="n">{brl(s.valorUnit)}</td><td className="n b">{brl(s.total)}</td></tr>)}
                <tr className="ds-tot"><td colSpan={3}>TOTAL</td><td className="n">{brl(previa.totalValor)}</td></tr>
              </tbody>
            </table>
          )}

          {!(parcial && envia) && (<>
          <div className="ds-rsec">
            <span className="ds-pw-lbl" style={{ margin: 0 }}>Itens do romaneio</span>
            <button className={"ds-btn ds-sm " + (editando ? "ds-out" : "ds-sec")} onClick={() => setEditando((v) => !v)}>
              {editando ? "Concluir edição" : "Editar itens"}
            </button>
          </div>
          </>)}

          {parcial && envia ? null : carregando || !data ? (
            <div className="ds-pw-load">Carregando…</div>
          ) : ehTassel ? (
            <>
              <table className="ds-rt">
                <thead>
                  <tr><th>Cor</th><th>Tam</th><th className="n">Tasseis</th><th className="n">Vl Unit.</th><th className="n">Vl Total</th>{editando && <th></th>}</tr>
                </thead>
                <tbody>
                  {tas.map((l, i) => (
                    <tr key={i}>
                      <td>{editando ? <input value={l.cor} onChange={(e) => setTas((a) => a.map((x, j) => j === i ? { ...x, cor: e.target.value, valorUnit: valDeTas(e.target.value, x.tamanho) } : x))} placeholder="Cor" /> : <span className="b">{escrita(l.cor) || "—"}</span>}</td>
                      <td>{editando ? <select value={l.tamanho} onChange={(e) => setTas((a) => a.map((x, j) => j === i ? { ...x, tamanho: e.target.value, valorUnit: valDeTas(x.cor, e.target.value) } : x))}><option value="G">G</option><option value="P">P</option></select> : l.tamanho}</td>
                      <td className="n">{editando ? <input className="n" type="number" min={0} value={l.tasseis || ""} onChange={(e) => setTas((a) => a.map((x, j) => j === i ? { ...x, tasseis: Number(e.target.value) } : x))} /> : <span className="b">{l.tasseis}</span>}</td>
                      <td className="n">{l.valorUnit ? brl(l.valorUnit) : "—"}</td>
                      <td className="n b">{brl(l.tasseis * l.valorUnit)}</td>
                      {editando && <td><button className="ds-rx" title="Remover" onClick={() => setTas((a) => a.filter((_, j) => j !== i))}>✕</button></td>}
                    </tr>
                  ))}
                  <tr className="ds-tot">
                    <td colSpan={2}>TOTAL</td>
                    <td className="n">{tasTot}</td>
                    <td></td>
                    <td className="n">{brl(totTas)}</td>
                    {editando && <td></td>}
                  </tr>
                </tbody>
              </table>
              {editando && <button className="ds-btn ds-sm ds-out" style={{ marginTop: 8 }} onClick={() => setTas((a) => [...a, { cor: "", tamanho: "G", tasseis: 0, valorUnit: 0 }])}>+ Adicionar cor</button>}
              {!data.tassel && !editando && <p className="ds-pw-load">Este pedido não tem tassel a confeccionar.</p>}
            </>
          ) : (
            <>
              <table className="ds-rt">
                <thead>
                  <tr><th>Serviço</th><th className="n">Qtd</th><th className="n">Vl Unit.</th><th className="n">Vl Total</th>{editando && <th></th>}</tr>
                </thead>
                <tbody>
                  {serv.map((s, i) => (
                    <tr key={i}>
                      <td>
                        {editando && s.extra
                          ? <select value={s.nome} onChange={(e) => setServ((a) => a.map((x, j) => j === i ? { ...x, nome: e.target.value, valorUnit: valDeServ(e.target.value), agrupamento: agrDeServ(e.target.value) } : x))}>
                              <option value="">— serviço —</option>
                              {servCad.map((c) => <option key={c.nome} value={c.nome}>{c.nome}</option>)}
                            </select>
                          : <span className="b">{s.nome} <span style={{ fontWeight: 400, color: "var(--ds-muted)" }}>· {agrupLabel(s.agrupamento)}</span></span>}
                      </td>
                      <td className="n">{editando && s.extra ? <input className="n" type="number" min={0} step={1} value={s.qtd || ""} onChange={(e) => setServ((a) => a.map((x, j) => j === i ? { ...x, qtd: Number(e.target.value) } : x))} /> : <span className="b">{s.qtd}</span>}</td>
                      <td className="n">{brl(s.valorUnit)}</td>
                      <td className="n b">{brl(s.qtd * s.valorUnit)}</td>
                      {editando && <td>{s.extra && <button className="ds-rx" title="Remover" onClick={() => setServ((a) => a.filter((_, j) => j !== i))}>✕</button>}</td>}
                    </tr>
                  ))}
                  {serv.length === 0 && !editando && (
                    <>
                      <tr><td className="b">Peseiras / Mantas</td><td className="n b">{data.peseirasMantas}</td><td className="n">—</td><td className="n">—</td></tr>
                      <tr><td className="b">Almofadas / Capas</td><td className="n b">{data.almofadasCapas}</td><td className="n">—</td><td className="n">—</td></tr>
                    </>
                  )}
                  <tr className="ds-tot">
                    <td>TOTAL GERAL</td>
                    <td className="n">{data.totalPecas} pç</td>
                    <td></td>
                    <td className="n">{serv.length ? brl(totServ) : "—"}</td>
                    {editando && <td></td>}
                  </tr>
                </tbody>
              </table>
              {editando && <button className="ds-btn ds-sm ds-out" style={{ marginTop: 8 }} onClick={() => setServ((a) => [...a, { nome: "", agrupamento: "todas", qtd: 0, valorUnit: 0, extra: true }])}>+ Adicionar serviço</button>}
              {serv.length === 0 && !editando && (
                <p className="ds-pw-hint">
                  O romaneio só cobra serviço vinculado ao produto. Para configurar, use <b>&nbsp;Serviços por Produto&nbsp;</b> em Romaneios.
                </p>
              )}
            </>
          )}
        </div>

        {parcial && envia && (
          <div className="ds-resumo" aria-live="polite">
            <span>Selecionados: <b>{escolhidos.length}</b> de {linhasCorte.length} lotes</span>
            <span>Vão para a costura: <b>{nEscolhidas}</b> peças</span>
            <span>Ficam no Corte: <b>{nFicam}</b> peças</span>
          </div>
        )}

        <div className="ds-df">
          <button className="ds-btn ds-sec" onClick={onFechar}>Fechar</button>
          <div className="ds-g">
            <button className="ds-btn ds-sec" disabled={!!gerando || !!pendencias.length || (parcial && envia && !nEscolhidas)} onClick={() => gerar(false)}>
              {gerando === "ver" ? "Abrindo…" : "Visualizar PDF"}
            </button>
            <button className="ds-btn ds-pri" disabled={!!gerando || !!falta || carregando || !!pendencias.length} title={pendencias.length ? "Configure os serviços dos produtos" : falta} onClick={() => { setErro(""); setImpresso(false); setImpConfirmada(false); setConfirmar(true); }}>
              {gerando === "gerar" ? "Gerando…" : envia ? "Gerar romaneio e enviar" + (nEscolhidas ? " (" + nEscolhidas + ")" : "") : "Gerar romaneio"}
            </button>
          </div>
        </div>
      </div>
      {confirmar && (
        <div className="ds-dlg-bg" style={{ zIndex: 130 }} onMouseDown={(e) => { if (e.target === e.currentTarget && !gerando) setConfirmar(false); }}>
          <div className="ds-pw" role="dialog" aria-modal="true">
            <div className="ds-pw-t"><span className="ds-pw-tt">Confirmar geração do romaneio</span></div>
            <div className="ds-pw-sub">Romaneio Nº <b>{pedido.numero}</b> · <ClienteNome c={pedido} linha /></div>
            <div className="ds-pw-b">
              <p style={{ margin: "0 0 10px", fontSize: 14, color: "var(--ds-ink)" }}>Para concluir a geração do romaneio, é necessário realizar a impressão.{envia ? <> Ao confirmar, <b>{nEscolhidas} peças saem do Corte e vão para {pessoa}</b>.</> : null}</p>
              <p style={{ margin: 0, fontSize: 13.5, fontWeight: 600, color: impConfirmada ? "var(--ds-green)" : impresso ? "var(--ds-blue)" : "var(--ds-orange-ink)" }}>{impConfirmada ? "Impressão confirmada" : impresso ? "Impressão solicitada" : "Aguardando impressão"}</p>
              {impresso && !impConfirmada && (
                <div style={{ marginTop: 10 }}>
                  <p style={{ margin: "0 0 8px", fontSize: 13, color: "var(--ds-muted)" }}>O sistema não consegue verificar a impressão física. Confirme que o romaneio foi impresso.</p>
                  <button className="ds-btn ds-sm ds-out" onClick={() => setImpConfirmada(true)}>Confirmo que foi impresso</button>
                </div>
              )}
              {erro && <div className="ds-pw-erro">{erro}</div>}
            </div>
            <div className="ds-df">
              <button className="ds-btn ds-sec" disabled={!!gerando} onClick={() => setConfirmar(false)}>Cancelar</button>
              <button className="ds-btn ds-sec" disabled={!!gerando} onClick={() => { setImpConfirmada(false); gerar(false, { onImprimir: () => setImpresso(true) }); }}>
                {gerando === "ver" ? "Abrindo…" : "Imprimir romaneio"}
              </button>
              <button className="ds-btn ds-pri" disabled={!impConfirmada || !!gerando} onClick={async () => { if (await gerar(true, { abrir: false })) setConfirmar(false); }}>
                {gerando === "gerar" ? "Gerando…" : "Confirmar e gerar"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

