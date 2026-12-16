import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { api, type CardExpedicao, type Volume } from "../api";
import { brLong, opCodigo, parseVolumes, totalPeso } from "../expedicaoUtil";
import { getUser, podeFuncao } from "../auth";
import { lerCache, gravarCache } from "../cacheTela";
import { dialog } from "../ds/dialog";
import { MedidasModal } from "../components/MedidasModal";
import { souMaster, excluirPedidoConfirmando } from "../components/BotaoExcluirPedido";
import "../tecelagem-nova.css";
import { abrirImpressao } from "../etiquetaImpressa";
import ClienteNome, { casaCliente } from "../components/ClienteNome";

// Fiscal: pedidos com Expedição finalizada chegam aqui. O Fiscal vê as medidas/volumes, cota o frete
// (texto pronto p/ a transportadora) e marca "NF emitida" → o pedido vai p/ Transporte.
// Visual no padrão dos demais setores: lista simples + janela interna do pedido.
const Ic = ({ d, s = 16 }: { d: string; s?: number }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    {d.split("|").map((p, i) => <path key={i} d={p} />)}
  </svg>
);
const D = {
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z|M20 20l-3.2-3.2",
  refresh: "M21 12a9 9 0 1 1-2.6-6.4|M21 3v6h-6",
  max: "M8 3H5a2 2 0 0 0-2 2v3|M16 3h3a2 2 0 0 1 2 2v3|M8 21H5a2 2 0 0 1-2-2v-3|M16 21h3a2 2 0 0 0 2-2v-3",
  file: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z|M14 2v6h6|M9 13h6|M9 17h4",
  text: "M4 6h16|M4 12h16|M4 18h10",
  x: "M18 6 6 18|M6 6l12 12",
  min: "M5 12h14",
  sq: "M5 5h14v14H5z",
  rest: "M8 8V5h11v11h-3|M5 8h11v11H5z",
  copy: "M9 9h11v11H9z|M5 15H4V4h11v1",
  check: "M4 12l5 5L20 6",
  clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z|M12 7v5l3 2",
};
const kg = (n: number) => (n ? String(Math.round(n * 1000) / 1000).replace(".", ",") + " kg" : "—");
const cubagem = (vols: Volume[]) => vols.reduce((s, v) => s + ((Number(v.altura) * Number(v.largura) * Number(v.comprimento)) || 0), 0) / 1_000_000;
const NI = "não informado";
const soDig = (t: string) => String(t || "").replace(/\D/g, "");
const fmtCnpj = (t: string) => { const x = soDig(t); return x.length === 14 ? x.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : x.length === 11 ? x.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4") : t; };
const fmtCep = (t: string) => { const x = soDig(t); return x.length === 8 ? x.replace(/^(\d{5})(\d{3})$/, "$1-$2") : t; };

// Formata o VALOR NF (vem como número ou texto) em "R$ 1.234,56".
function valorNF(v: number | string | null | undefined): string {
  if (v == null || v === "") return "";
  let n = typeof v === "number" ? v : Number(v);
  if (!isFinite(n)) n = Number(String(v).replace(/\./g, "").replace(",", ".")); // caso venha "1.234,56"
  if (!isFinite(n) || n <= 0) return "";
  return "R$ " + n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
// Dados REAIS do cliente/pedido (nada inventado): o que faltar aparece como "não informado" e vira aviso na janela.
function dadosCliente(c: CardExpedicao) {
  const cnpj = c.cliente_cnpj_cad || c.cliente_cnpj || "";
  const cep = c.cliente_cep || "";
  const uf = c.cliente_uf || "";
  const valor = valorNF(c.valor_total);
  const valorItens = valor ? "" : valorNF(c.valor_itens);
  return { razao: c.cliente_razao || c.cliente_nome || "", cnpj, cep, uf, cidade: c.cliente_cidade || "", valor, valorItens };
}

// Monta o texto pronto pra mandar na transportadora: cabeçalho (Cliente + Pedido), os dados do destinatário,
// as medidas que a Expedição colocou e, no final, o texto padrão do gestor (se houver).
function montarTextoTransp(c: CardExpedicao, vols: Volume[], peso: number, cub: number, padrao: string): string {
  const d = dadosCliente(c);
  const L: string[] = [];
  L.push(`Cliente: ${d.razao || "—"}`);
  if ((c.cliente_fantasia || "").trim() && (c.cliente_fantasia || "").trim().toLowerCase() !== (d.razao || "").trim().toLowerCase()) L.push(`Nome fantasia: ${(c.cliente_fantasia || "").trim()}`);
  L.push(`Pedido: ${c.numero_erp || c.codigo_pai || "—"}`);
  L.push(`CNPJ DEST: ${d.cnpj ? fmtCnpj(d.cnpj) : NI}`);
  L.push(`CEP DEST: ${d.cep ? fmtCep(d.cep) : NI}`);
  L.push(`ESTADO DEST: ${d.uf || NI}`);
  // O sistema NÃO guarda o valor da NF (ela é emitida no ERP; aqui só o nº). Antes da NF a cotação usa o valor COMERCIAL do pedido.
  L.push(d.valor ? `VALOR DO PEDIDO (comercial${c.nf_numero ? `, NF ${c.nf_numero}` : ", NF ainda não emitida"}): ${d.valor}` : d.valorItens ? `VALOR DO PEDIDO (soma dos itens${c.nf_numero ? `, NF ${c.nf_numero}` : ", NF ainda não emitida"}): ${d.valorItens}` : `VALOR DO PEDIDO: ${NI}`);
  L.push(`QTDE DE VOLUME: ${vols.length}`);
  L.push("");
  L.push("Medidas (altura × largura × comprimento):");
  vols.forEach((v, i) => {
    const dims = `${v.altura || "?"} × ${v.largura || "?"} × ${v.comprimento || "?"} cm`;
    const pz = v.peso ? ` · ${String(v.peso).replace(".", ",")} kg` : "";
    L.push(`- ${v.tipo || "Volume"} ${i + 1}: ${dims}${pz}`);
  });
  if (peso) L.push(`Peso total: ${String(peso).replace(".", ",")} kg`);
  if (cub > 0) L.push(`Cubagem: ${cub.toFixed(3).replace(".", ",")} m³`);
  const p = (padrao || "").trim();
  if (p) { L.push(""); L.push(p); }
  return L.join("\n");
}

export function Fiscal() {
  const [cards, setCards] = useState<CardExpedicao[]>(() => lerCache<CardExpedicao[]>("exp:fiscal") ?? []);
  const [carregando, setCarregando] = useState(() => !lerCache<CardExpedicao[]>("exp:fiscal"));
  const [busca, setBusca] = useState("");
  const [maxi, setMaxi] = useState(false);
  const [janela, setJanela] = useState<CardExpedicao | null>(null);
  const [nfModal, setNfModal] = useState<CardExpedicao | null>(null);
  const [medidas, setMedidas] = useState<CardExpedicao | null>(null);
  const admin = !!getUser()?.admin; // "gestor" = quem edita o texto padrão
  const [textoPadrao, setTextoPadrao] = useState("");
  const [editTexto, setEditTexto] = useState(false);
  useEffect(() => { api.textoTransportadora().then((d) => setTextoPadrao(d?.texto || "")).catch(() => {}); }, []);

  function recarregar() {
    api
      .listarExpedicao("fiscal")
      .then((d) => {
        if (!Array.isArray(d)) return;
        setCards(d);
        gravarCache("exp:fiscal", d);
        setJanela((j) => (j ? d.find((x) => x.pedido_id === j.pedido_id) || null : j)); // janela aberta acompanha os dados novos
      })
      .catch(() => {})
      .finally(() => setCarregando(false));
  }
  useEffect(() => {
    recarregar();
  }, []);

  async function salvarMedidas(c: CardExpedicao, vols: Volume[]) {
    await api.atualizarExpedicao(c.pedido_id, { volumes: vols });
    setMedidas(null);
    recarregar();
  }
  async function mudar(c: CardExpedicao, body: Parameters<typeof api.atualizarExpedicao>[1]) {
    try {
      await api.atualizarExpedicao(c.pedido_id, body);
    } catch {
      dialog.erro("Não foi possível atualizar.", "Tente novamente.");
    } finally {
      setJanela(null);
      recarregar();
    }
  }

  const q = busca.trim().toLowerCase();
  const lista = useMemo(
    () =>
      q
        ? cards.filter(
            (c) =>
              (c.numero_erp || "").toLowerCase().includes(q) ||
              (c.codigo_pai || "").toLowerCase().includes(q) ||
              casaCliente(c, q) ||
              (c.nf_numero || "").toLowerCase().includes(q)
          )
        : cards,
    [cards, q]
  );
  const totalPecas = lista.reduce((s, c) => s + (Number(c.pecas) || 0), 0);
  const hoje = new Date().toISOString().slice(0, 10);
  const podeFrete = podeFuncao(getUser(), "fiscal.frete");
  const podeNF = podeFuncao(getUser(), "fiscal.nf");

  return (
    <div className="quadro-page tec-nova">
      <div className={"tnv tnv-app" + (maxi ? " tnv-max" : "")}>
        <div className="tnv-faixa">
          <span className="tnv-fic"><Ic d={D.file} s={20} /></span>
          <h1>Fiscal</h1>
          <span className="tnv-fsp" />
        </div>

        <div className="tnv-tools">
          <label className="tnv-search"><Ic d={D.search} /><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar pedido, cliente ou NF…" /></label>
          {admin && <button className="tnv-tbtn ic" onClick={() => setEditTexto(true)} title="Editar a mensagem padrão que vai no final do texto da transportadora"><Ic d={D.text} s={15} />Texto p/ transportadora</button>}
          <button className="tnv-tbtn ic" onClick={recarregar} title="Atualizar"><Ic d={D.refresh} s={15} />Atualizar</button>
          <button className={"tnv-tbtn ic" + (maxi ? " on" : "")} onClick={() => setMaxi((v) => !v)} title="Maximizar área de trabalho"><Ic d={D.max} s={15} />Maximizar</button>
        </div>

        <div className="tnv-tblbox" style={{ borderTop: "1px solid var(--line)" }}>
          <div className="tnv-scroll">
            <table className="tnv-grid tnv-simple tnv-wide">
              <colgroup>
                <col style={{ width: "140px" }} /><col /><col style={{ width: "84px" }} /><col style={{ width: "110px" }} /><col style={{ width: "90px" }} /><col style={{ width: "110px" }} /><col style={{ width: "190px" }} /><col style={{ width: lista.some((c) => c.entrega_parcial) ? "360px" : "250px" }} />
              </colgroup>
              <thead>
                <tr>
                  <th><div className="thin">Pedido / OP</div></th>
                  <th><div className="thin">Cliente</div></th>
                  <th className="r"><div className="thin">Peças</div></th>
                  <th><div className="thin">Entrega</div></th>
                  <th className="r"><div className="thin">Volumes</div></th>
                  <th className="r"><div className="thin">Peso total</div></th>
                  <th><div className="thin">Situação</div></th>
                  <th className="r"><div className="thin">Ações</div></th>
                </tr>
              </thead>
              <tbody>
                {carregando ? (
                  <tr><td colSpan={8}><div className="tnv-vaz2">Carregando…</div></td></tr>
                ) : lista.length === 0 ? (
                  <tr><td colSpan={8}><div className="tnv-vaz2">— nenhum pedido no Fiscal</div></td></tr>
                ) : lista.map((c, i) => {
                  const vols = parseVolumes(c.volumes);
                  const peso = totalPeso(vols);
                  const atrasado = !!c.data_entrega && c.data_entrega.slice(0, 10) < hoje;
                  return (
                    <tr key={c.pedido_id} className={(i % 2 ? "alt" : "") + (atrasado ? " s-late" : "")} onClick={() => setJanela(c)} title="clique p/ abrir o pedido">
                      <td><span className="tnv-cnum tnv-num">{opCodigo(c)}</span></td>
                      <td><span className="tnv-cli" title={c.cliente_nome}><ClienteNome c={c} /></span></td>
                      <td className="r"><span className="tnv-num">{c.pecas || 0}</span></td>
                      <td><span className={"tnv-dt tnv-num" + (atrasado ? " tnv-late" : "")}>{brLong(c.data_entrega)}</span></td>
                      <td className="r"><span className="tnv-num">{vols.length || "—"}</span></td>
                      <td className="r"><span className="tnv-num">{kg(peso)}</span></td>
                      <td>
                        {avisoParcial(c) && <div><span className="tnv-sit wait" title={avisoParcial(c)!.longo}><b>{avisoParcial(c)!.curto}</b></span></div>}
                        {!vols.length
                          ? <span className="tnv-sit wait"><Ic d={D.clock} s={12} />Aguardando medidas</span>
                          : c.nf_numero ? <span className="tnv-sit prod"><Ic d={D.check} s={12} />NF {c.nf_numero}</span>
                          : <span className="tnv-sit lib"><span className="tnv-dotc" />Pronto para NF</span>}
                      </td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <div className="tnv-acts">
                          {!!c.entrega_parcial && !c.nf_numero && !!getUser()?.admin && <button className="tnv-ab sec" onClick={async () => { if (!(await dialog.confirmar({ titulo: "Cancelar esta entrega parcial?", texto: `As peças de ${opCodigo(c)} voltam para a Expedição.`, okLabel: "Cancelar entrega", perigo: true }))) return; try { await api.parcialAcao(c.pedido_id, "cancelar"); window.location.reload(); } catch (e) { dialog.erro("Entrega parcial", (e as Error).message); } }}>Cancelar entrega</button>}
                          {podeFrete && <button className="tnv-ab sec" onClick={() => setMedidas(c)}>Ajustar medidas</button>}
                          {podeNF && <button className="tnv-ab pri" onClick={() => setNfModal(c)}>NF emitida</button>}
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
          <span>Pedidos exibidos: <b>{lista.length}</b></span>
          <span>Peças exibidas: <b className="tnv-num">{totalPecas}</b></span>
          <span className="sp" />
          <span className="env">A NF é emitida no ERP. Aqui o Fiscal confere as medidas, cota o frete e marca "NF emitida" — o pedido segue para o Transporte.</span>
        </div>
      </div>

      {janela && (
        <JanelaFiscal
          card={janela}
          textoPadrao={textoPadrao}
          podeFrete={podeFrete}
          podeNF={podeNF}
          onMedidas={() => setMedidas(janela)}
          onNF={() => setNfModal(janela)}
          onClose={() => setJanela(null)}
          onExcluido={() => { setJanela(null); recarregar(); }}
        />
      )}
      {nfModal && <NfModal card={nfModal} onFechar={() => setNfModal(null)} onConfirmar={(nf, frete) => { const c = nfModal; setNfModal(null); mudar(c, { fase: "transporte", status: "aguardando", nf_numero: nf, frete }); }} />}
      {medidas && <MedidasModal card={medidas} onFechar={() => setMedidas(null)} onSalvar={(vols) => salvarMedidas(medidas, vols)} />}
      {editTexto && <EditarTextoModal valor={textoPadrao} onFechar={() => setEditTexto(false)} onSalvar={async (t) => { try { await api.salvarTextoTransportadora(t); setTextoPadrao(t); } catch { dialog.erro("Não foi possível salvar o texto."); } setEditTexto(false); }} />}
    </div>
  );
}

// Aviso de envio parcial: a nota é só das peças que estão indo (ou, no fim, só do restante).
function avisoParcial(c: CardExpedicao): { curto: string; longo: string } | null {
  if (c.entrega_parcial) return { curto: `PARCIAL: ${c.pecas} de ${c.total_pedido} peças`, longo: `Envio PARCIAL: estão indo ${c.pecas} de ${c.total_pedido} peças deste pedido. Faça a nota só do que está indo; o restante segue depois.` };
  if (c.ja_saiu) return { curto: `RESTANTE: ${c.ja_saiu} já foram`, longo: `Este pedido já teve envio parcial: ${c.ja_saiu} peças foram antes. Faça a nota só do restante.` };
  return null;
}

/* ── JANELA INTERNA do pedido: ~85% da tela, arrastável, redimensionável, rodapé fixo ───── */
function JanelaFiscal({ card, textoPadrao, podeFrete, podeNF, onMedidas, onNF, onClose, onExcluido }: {
  card: CardExpedicao; textoPadrao: string; podeFrete: boolean; podeNF: boolean;
  onMedidas: () => void; onNF: () => void; onClose: () => void; onExcluido: () => void;
}) {
  const [max, setMax] = useState(false);
  const [min, setMin] = useState(false);
  const [menu, setMenu] = useState(false); // menu de ações restritas (Excluir pedido — só master)
  const W = typeof window !== "undefined" ? window.innerWidth : 1440;
  const H = typeof window !== "undefined" ? window.innerHeight : 900;
  const w0 = Math.round(W * 0.85);
  const [pos, setPos] = useState({ x: Math.max(8, Math.round((W - w0) / 2)), y: 72 });
  const [size, setSize] = useState({ w: w0, h: Math.max(420, H - 100) });
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const rez = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  useEffect(() => {
    const mv = (e: MouseEvent) => {
      if (drag.current) setPos({ x: e.clientX - drag.current.dx, y: Math.max(56, e.clientY - drag.current.dy) });
      if (rez.current) setSize({ w: Math.max(560, rez.current.w + (e.clientX - rez.current.x)), h: Math.max(360, rez.current.h + (e.clientY - rez.current.y)) });
    };
    const up = () => { drag.current = null; rez.current = null; };
    window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up);
    return () => { window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up); };
  }, []);

  const vols = parseVolumes(card.volumes);
  const peso = totalPeso(vols);
  const cub = cubagem(vols);
  const d = dadosCliente(card);
  const valorTxt = d.valor ? `${d.valor} (valor comercial do pedido)` : d.valorItens ? `${d.valorItens} (soma dos itens do pedido)` : "";
  const pendentes = [!d.cnpj && "CNPJ", !d.cep && "CEP", !d.uf && "estado", !valorTxt && "valor do pedido"].filter(Boolean) as string[];
  const texto = vols.length ? montarTextoTransp(card, vols, peso, cub, textoPadrao) : "";
  const style: CSSProperties = max
    ? { left: 12, top: 64, width: "calc(100vw - 24px)", height: "calc(100vh - 80px)" }
    : { left: pos.x, top: pos.y, width: size.w, height: min ? undefined : size.h };
  const C = ({ l, children, span }: { l: string; children: ReactNode; span?: number }) => (
    <div className="c" style={span ? { gridColumn: `span ${span}` } : undefined}><span className="l">{l}</span><span className="v">{children}</span></div>
  );
  const ni = <span className="fx-ni">—</span>;

  return (
    <div className="tnv" style={{ display: "contents" }}>
      <div className="tnv-win" style={style} onMouseDown={(e) => { e.stopPropagation(); if (menu) setMenu(false); }}>
        <div className="tnv-win-t" onMouseDown={(e) => { if (!max) drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y }; }}>
          <span className="ic"><Ic d={D.file} s={16} /></span>
          <span className="tt">Pedido {opCodigo(card)} — {card.cliente_nome}</span>
          <span className="mw">
            <button className="wc" title="minimizar" onClick={() => setMin((v) => !v)}><Ic d={D.min} s={15} /></button>
            <button className="wc" title={max ? "restaurar" : "maximizar"} onClick={() => setMax((v) => !v)}><Ic d={max ? D.rest : D.sq} s={13} /></button>
            <button className="wc cl" title="fechar" onClick={onClose}><Ic d={D.x} s={14} /></button>
          </span>
        </div>
        {!min && (<>
          <div className="tnv-win-b fx-b">
            {avisoParcial(card) && <div className="ds-alerta" style={{ gridColumn: "1 / -1" }}><b>{avisoParcial(card)!.longo}</b></div>}
            {/* dados do pedido e do cliente: uma seção compacta, na horizontal */}
            <div className="fx-resumo">
              <C l="Cliente" span={2}><span title={d.razao}>{d.razao || ni}</span></C>
              <C l="CNPJ">{d.cnpj ? fmtCnpj(d.cnpj) : ni}</C>
              <C l="CEP">{d.cep ? fmtCep(d.cep) : ni}</C>
              <C l="Cidade / UF">{[d.cidade, d.uf].filter(Boolean).join(" - ") || ni}</C>
              <C l="Pedido">{opCodigo(card)}</C>
              <C l="Peças">{card.pecas || 0}</C>
              <C l="Entrega">{brLong(card.data_entrega)}</C>
              {card.vendedor ? <C l="Representante">{card.vendedor}</C> : null}
              <C l="Valor do pedido" span={2}>{valorTxt || ni}</C>
              {card.nf_numero ? <C l="NF">{card.nf_numero}</C> : null}
              {card.frete ? <C l="Frete">{card.frete}</C> : null}
              {card.observacao ? <C l="Observação" span={2}><span title={card.observacao}>{card.observacao}</span></C> : null}
            </div>
            {pendentes.length > 0 && <div className="fx-pend">Dados pendentes: {pendentes.join(", ").replace(/, ([^,]*)$/, " e $1")}.</div>}

            <PecasDoPedido card={card} />

            <div className="fx-h">Medidas e pesos dos volumes</div>
            {vols.length ? (
              <table className="fx-tbl">
                <thead><tr><th>Volume</th><th className="r">Altura (cm)</th><th className="r">Largura (cm)</th><th className="r">Comprimento (cm)</th><th className="r">Peso</th><th className="r">Cubagem</th></tr></thead>
                <tbody>
                  {vols.map((v, i) => {
                    const c1 = (Number(v.altura) * Number(v.largura) * Number(v.comprimento)) / 1_000_000;
                    return (
                      <tr key={i} className={i % 2 ? "alt" : ""}>
                        <td>{v.tipo || "Volume"} {i + 1}</td><td className="r">{v.altura || "—"}</td><td className="r">{v.largura || "—"}</td><td className="r">{v.comprimento || "—"}</td>
                        <td className="r">{v.peso ? String(v.peso).replace(".", ",") + " kg" : "—"}</td><td className="r">{c1 > 0 ? c1.toFixed(3).replace(".", ",") + " m³" : "—"}</td>
                      </tr>
                    );
                  })}
                  <tr className="tot"><td>Totais</td><td colSpan={3}>{vols.length} volume(s)</td><td className="r">{kg(peso)}</td><td className="r">{cub > 0 ? cub.toFixed(3).replace(".", ",") + " m³" : "—"}</td></tr>
                </tbody>
              </table>
            ) : <div className="tnv-win-vaz">Sem medidas ainda — use "Ajustar medidas".</div>}

            {texto && <BlocoTransportadora texto={texto} />}
          </div>
          <div className="tnv-win-f">
            {souMaster() && !card.entrega_parcial && (
              <div className="fx-menuwrap" onMouseDown={(e) => e.stopPropagation()}>
                <button className="tnv-b sec" onClick={() => setMenu((v) => !v)} title="Ações restritas (só master)">Mais ações</button>
                {menu && (
                  <div className="fx-menu">
                    <button className="fx-mi danger" onClick={() => { setMenu(false); excluirPedidoConfirmando({ pedido_id: card.pedido_id, parte: "", cliente_nome: card.cliente_nome, numero_erp: card.numero_erp, codigo_pai: card.codigo_pai, status: "aguardando", pecas: card.pecas || 0 } as never, onExcluido); }}>Excluir pedido</button>
                  </div>
                )}
              </div>
            )}
            <span className="sp" />
            <button className="tnv-b sec" onClick={onClose}><Ic d={D.x} s={13} />Fechar</button>
            {podeFrete && <button className="tnv-b sec" onClick={onMedidas}>Ajustar medidas</button>}
            {podeNF && <button className="tnv-b pri" onClick={onNF}><Ic d={D.check} s={14} />NF emitida → Transporte</button>}
          </div>
          <span className="tnv-win-rez" onMouseDown={(e) => { e.preventDefault(); rez.current = { x: e.clientX, y: e.clientY, w: size.w, h: size.h }; }} />
        </>)}
      </div>
    </div>
  );
}

// Folha A4 com o que vai neste envio (e, no parcial, o que já foi e o que falta).
function imprimirPecas(card: CardExpedicao, linhas: Awaited<ReturnType<typeof api.expedicaoPecas>>) {
  const e = (t: unknown) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const soma = (k: "pedido" | "indo" | "ja_foi" | "falta") => linhas.reduce((t, l) => t + l[k], 0);
  const temJaFoi = soma("ja_foi") > 0, temFalta = soma("falta") > 0;
  const cols: [string, "pedido" | "indo" | "ja_foi" | "falta"][] = [["No pedido", "pedido"], ...(temJaFoi ? [["Já foi", "ja_foi"] as [string, "ja_foi"]] : []), ["Indo agora", "indo"], ...(temFalta ? [["Falta", "falta"] as [string, "falta"]] : [])];
  const aviso = avisoParcial(card);
  const tr = linhas.map((l) => `<tr><td>${e(l.produto)}</td><td>${e(l.ref)}</td><td>${e(l.cor)}</td><td>${e(l.tamanho)}</td>${cols.map(([, k]) => `<td class="r">${l[k] || "—"}</td>`).join("")}</tr>`).join("");
  abrirImpressao(`<!doctype html><html><head><meta charset="utf-8"><title>Peças ${e(opCodigo(card))}</title><style>
    @page { size: A4; margin: 12mm; } body{margin:0;font-family:Arial,Helvetica,sans-serif;font-size:10pt;color:#000}
    h1{font-size:15pt;margin:0 0 4px} p{margin:0 0 8px} table{width:100%;border-collapse:collapse} th,td{border:1px solid #777;padding:3px 5px;text-align:left} th{font-size:8.5pt;text-transform:uppercase} .r{text-align:right} tfoot td{font-weight:700} thead{display:table-header-group}
  </style></head><body><h1>${e(opCodigo(card))} — ${e(card.cliente_nome)}</h1><p>Entrega: ${e(brLong(card.data_entrega))} · Impresso em ${e(new Date().toLocaleDateString("pt-BR"))}</p>${aviso ? `<p><b>${e(aviso.curto)}</b></p>` : ""}
  <table><thead><tr><th>Produto</th><th>Código</th><th>Cor</th><th>Tamanho</th>${cols.map(([n]) => `<th class="r">${n}</th>`).join("")}</tr></thead><tbody>${tr}</tbody><tfoot><tr><td colspan="4">Totais</td>${cols.map(([, k]) => `<td class="r">${soma(k)}</td>`).join("")}</tr></tfoot></table></body></html>`);
}

// Peças do pedido: o que está indo neste envio; no envio parcial, também o que já foi e o que falta.
function PecasDoPedido({ card }: { card: CardExpedicao }) {
  const id = card.pedido_id;
  const [linhas, setLinhas] = useState<Awaited<ReturnType<typeof api.expedicaoPecas>> | null>(null);
  const [erro, setErro] = useState(false);
  useEffect(() => {
    let vivo = true;
    setLinhas(null); setErro(false);
    api.expedicaoPecas(id).then((l) => { if (vivo) setLinhas(Array.isArray(l) ? l : []); }).catch(() => { if (vivo) setErro(true); });
    return () => { vivo = false; };
  }, [id]);
  if (erro) return <div className="fx-pend">Não foi possível carregar a lista de peças. Feche e abra o pedido de novo.</div>;
  if (!linhas?.length) return null;
  const soma = (k: "pedido" | "indo" | "ja_foi" | "falta") => linhas.reduce((t, l) => t + l[k], 0);
  const temJaFoi = soma("ja_foi") > 0, temFalta = soma("falta") > 0;
  return (
    <>
      <div className="fx-h" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>Peças do pedido<button className="ds-btn ds-sm ds-sec" onClick={() => imprimirPecas(card, linhas)}>Imprimir lista</button></div>
      <table className="fx-tbl">
        <thead><tr><th>Produto</th><th>Código</th><th>Cor</th><th>Tamanho</th><th className="r">No pedido</th>{temJaFoi && <th className="r">Já foi</th>}<th className="r">Indo agora</th>{temFalta && <th className="r">Falta</th>}</tr></thead>
        <tbody>
          {linhas.map((l, i) => (
            <tr key={i} className={i % 2 ? "alt" : ""}>
              <td>{l.produto || "—"}</td><td>{l.ref || "—"}</td><td>{l.cor || "—"}</td><td>{l.tamanho || "—"}</td>
              <td className="r">{l.pedido}</td>{temJaFoi && <td className="r">{l.ja_foi || "—"}</td>}<td className="r">{l.indo || "—"}</td>
              {temFalta && <td className="r">{l.falta ? <span className="tnv-sit wait"><b>{l.falta}</b></span> : "—"}</td>}
            </tr>
          ))}
          <tr className="tot"><td colSpan={4}>Totais</td><td className="r">{soma("pedido")}</td>{temJaFoi && <td className="r">{soma("ja_foi")}</td>}<td className="r">{soma("indo")}</td>{temFalta && <td className="r">{soma("falta")}</td>}</tr>
        </tbody>
      </table>
    </>
  );
}

// Bloco "Texto para a transportadora": mostra o texto pronto e um botão de copiar.
// Qualquer pessoa do Fiscal copia; só o gestor muda o texto padrão (botão no topo).
function BlocoTransportadora({ texto }: { texto: string }) {
  const [copiado, setCopiado] = useState(false);
  async function copiar() {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(texto);
      else {
        const ta = document.createElement("textarea");
        ta.value = texto; ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.focus(); ta.select(); document.execCommand("copy"); document.body.removeChild(ta);
      }
      setCopiado(true); setTimeout(() => setCopiado(false), 1800);
    } catch { /* ok */ }
  }
  const linhas = texto.split("\n").length;
  return (
    <div className="fx-tx">
      <div className="fx-th">
        <span className="fx-h" style={{ margin: 0 }}>Texto para a transportadora (cotação de frete)</span>
        <button className={"tnv-ab sec" + (copiado ? " ok" : "")} style={{ width: "auto", padding: "0 12px", marginLeft: "auto" }} onClick={copiar}><Ic d={D.copy} s={13} />{copiado ? "Copiado" : "Copiar texto"}</button>
      </div>
      <textarea className="fx-txt" readOnly value={texto} rows={linhas} onFocus={(e) => e.currentTarget.select()} />
    </div>
  );
}

// Janela do GESTOR: edita a mensagem padrão (saudação/instruções/contato) que entra no final.
function EditarTextoModal({ valor, onFechar, onSalvar }: { valor: string; onFechar: () => void; onSalvar: (t: string) => void }) {
  const [t, setT] = useState(valor);
  return (
    <div className="ds-dlg-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="ds-pw" style={{ width: 560 }} role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="ds-pw-t">
          <span className="ds-pw-tt">Texto padrão para a transportadora</span>
          <button className="ds-pw-x" title="fechar" onClick={onFechar}><Ic d={D.x} s={14} /></button>
        </div>
        <div className="ds-pw-sub">Só o gestor edita. Entra no final do texto de todos os pedidos.</div>
        <div className="ds-pw-b">
          <p style={{ margin: "0 0 10px", fontSize: 13, color: "var(--ds-muted)" }}>
            Saudação, instruções de coleta, contato… O cabeçalho (cliente e pedido) e as medidas entram sozinhos.
          </p>
          <div className="ds-field">
            <textarea style={{ minHeight: 160, lineHeight: 1.4 }} autoFocus value={t} onChange={(e) => setT(e.target.value)}
              placeholder={"Ex.:\nFavor agendar a coleta no próximo dia útil.\nContato: (00) 00000-0000 — Big Tricot.\nObrigado!"} />
          </div>
        </div>
        <div className="ds-df">
          <button className="ds-btn ds-sec" onClick={onFechar}>Cancelar</button>
          <button className="ds-btn ds-pri" onClick={() => onSalvar(t)}>Salvar texto padrão</button>
        </div>
      </div>
    </div>
  );
}

function NfModal({ card, onFechar, onConfirmar }: { card: CardExpedicao; onFechar: () => void; onConfirmar: (nf: string, frete: string) => void }) {
  const [nf, setNf] = useState(card.nf_numero || "");
  const [frete, setFrete] = useState(card.frete || "");
  return (
    <div className="ds-dlg-bg" style={{ zIndex: 140 }} onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="ds-pw" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="ds-pw-t">
          <span className="ds-pw-tt">NF emitida → Transporte</span>
          <button className="ds-pw-x" title="fechar" onClick={onFechar}><Ic d={D.x} s={14} /></button>
        </div>
        <div className="ds-pw-sub">{opCodigo(card)} · <ClienteNome c={card} /></div>
        <div className="ds-pw-b">
          <div className="ds-field" style={{ marginBottom: 14 }}>
            <label>Número da NF</label>
            <input autoFocus value={nf} onChange={(e) => setNf(e.target.value)} placeholder="ex.: 123456" />
          </div>
          <div className="ds-field">
            <label>Frete (opcional)</label>
            <input value={frete} onChange={(e) => setFrete(e.target.value)} placeholder="ex.: R$ 240 · Transp. X" />
          </div>
        </div>
        <div className="ds-df">
          <button className="ds-btn ds-sec" onClick={onFechar}>Cancelar</button>
          <button className="ds-btn ds-pri" onClick={() => onConfirmar(nf.trim(), frete.trim())}>Confirmar → Transporte</button>
        </div>
      </div>
    </div>
  );
}
