// Ordens de compra de insumos — lista + detalhe, no padrão visual dos setores (tabela compacta, indicadores,
// janela interna). SÓ aparência: o fluxo é o mesmo de antes (1 status por etapa):
//   aguardando_aprovacao (PCP cria) → gestor confere e COTA → cotando → APROVAR COMPRA (gera PDF + WhatsApp)
//   → compra_efetuada (aguarda o recebimento) → recebida_parcial / recebida. Dá pra RECUSAR enquanto aguardando/cotando.
import { escrita } from "../../../src/escrita";
import { useEffect, useState, useCallback, useMemo } from "react";
import { api, type OrdemCompra, type OrdemCompraDetalhe, type OrdemCompraItemRow, type OrdemCompraStatus, type Material } from "../api";
import { getUser, podeFuncao } from "../auth";
import { dialog } from "../ds/dialog";
import { verPdf } from "../ds/pdfView";
import "../tecelagem-nova.css";

const nBR = (v: number) => (Number(v) || 0).toLocaleString("pt-BR", { maximumFractionDigits: 3 });
const rBR = (v: number) => "R$ " + (Number(v) || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function dataHora(iso: string | null) {
  if (!iso) return "—";
  try { return new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" }); }
  catch { return iso; }
}
// data de entrega (ISO yyyy-mm-dd) → dd/mm/aaaa
function dataEnt(s: string | null | undefined) {
  const v = (s || "").trim(); if (!v) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : v;
}

const Ic = ({ d, s = 15 }: { d: string; s?: number }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">{d.split("|").map((p, i) => <path key={i} d={p} />)}</svg>
);
const D = {
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z|M20 20l-3.2-3.2", refresh: "M21 12a9 9 0 1 1-2.6-6.4|M21 3v6h-6",
  max: "M8 3H5a2 2 0 0 0-2 2v3|M16 3h3a2 2 0 0 1 2 2v3|M8 21H5a2 2 0 0 1-2-2v-3|M16 21h3a2 2 0 0 0 2-2v-3",
  x: "M18 6 6 18|M6 6l12 12", trash: "M4 7h16|M10 11v6|M14 11v6|M5 7l1 13h12l1-13|M9 7V4h6v3", plus: "M12 5v14|M5 12h14",
};

// Situação em texto com um pequeno indicador (sem etiquetas coloridas).
type Sit = "ag" | "cot" | "ef" | "rec" | "par" | "fal" | "rus";
const SIT: Record<OrdemCompraStatus, { txt: string; c: Sit }> = {
  aguardando_aprovacao: { txt: "Aguardando aprovação", c: "ag" },
  cotando: { txt: "Cotando", c: "cot" },
  compra_efetuada: { txt: "Compra efetuada", c: "ef" },
  enviada: { txt: "Compra efetuada", c: "ef" }, // legado
  aprovada: { txt: "Com falha no envio", c: "fal" },
  recebida_parcial: { txt: "Recebido parcial", c: "par" },
  recebida: { txt: "Recebida", c: "rec" },
  recusada: { txt: "Recusada", c: "rus" },
};
function Situacao({ s }: { s: OrdemCompraStatus }) {
  const c = SIT[s] || { txt: String(s), c: "rus" as Sit };
  return <span className={"cp-sit " + c.c}><i />{c.txt}</span>;
}

// Indicadores: cada um agrupa os status reais da ordem.
const GRUPOS: { id: string; label: string; cor: string; status: OrdemCompraStatus[] | null }[] = [
  { id: "todas", label: "Todas", cor: "", status: null },
  { id: "ag", label: "Aguardando aprovação", cor: "orange", status: ["aguardando_aprovacao"] },
  { id: "cot", label: "Cotando", cor: "blue", status: ["cotando"] },
  { id: "ef", label: "Compra efetuada", cor: "teal", status: ["compra_efetuada", "enviada"] },
  { id: "rec", label: "Recebidas", cor: "green", status: ["recebida", "recebida_parcial"] },
  { id: "fal", label: "Com falha", cor: "red", status: ["aprovada"] },
  { id: "rus", label: "Recusadas", cor: "", status: ["recusada"] },
];

export function OrdensCompra() {
  const u = getUser();
  const podeAprovar = podeFuncao(u, "compras.aprovar");
  const ehMaster = !!u?.admin;
  const [grupo, setGrupo] = useState("todas");
  const [lista, setLista] = useState<OrdemCompra[]>([]);
  const [carregou, setCarregou] = useState(false);
  const [abertaId, setAbertaId] = useState<string | null>(null);
  const [busca, setBusca] = useState("");
  const [de, setDe] = useState("");
  const [ate, setAte] = useState("");
  const [maxi, setMaxi] = useState(false);

  // Busca TODAS as ordens (sem filtro de status): os indicadores contam o total real e o filtro é feito na tela.
  const recarregar = useCallback(async () => {
    try { setLista(await api.listarOrdensCompra("")); } catch { /* mantém */ }
    finally { setCarregou(true); }
  }, []);
  useEffect(() => { recarregar(); }, [recarregar]);

  async function excluir(o: OrdemCompra) {
    if (!(await dialog.confirmar({ titulo: `Excluir a ordem ${o.numero}?`, texto: "Esta ação não pode ser desfeita.", okLabel: "Excluir", perigo: true }))) return;
    try { await api.excluirOrdemCompra(o.id); recarregar(); }
    catch (e) { dialog.erro("Não consegui excluir.", (e as Error).message); }
  }

  const q = busca.trim().toLowerCase();
  const diaDe = (iso: string | null) => (iso || "").slice(0, 10);
  // base = busca + período (os indicadores contam em cima dela); depois aplica o indicador escolhido
  const base = useMemo(() => lista.filter((o) =>
    (!q || String(o.numero).toLowerCase().includes(q) || (o.fornecedor_nome || "").toLowerCase().includes(q)) &&
    (!de || diaDe(o.criado_em) >= de) && (!ate || diaDe(o.criado_em) <= ate)
  ), [lista, q, de, ate]);
  const contar = (g: (typeof GRUPOS)[number]) => (g.status ? base.filter((o) => g.status!.includes(o.status)).length : base.length);
  const gAtual = GRUPOS.find((g) => g.id === grupo) || GRUPOS[0];
  const linhas = gAtual.status ? base.filter((o) => gAtual.status!.includes(o.status)) : base;
  const totalValor = linhas.reduce((s, o) => s + (Number(o.total) || 0), 0);

  return (
    <div className={"cp-aba" + (maxi ? " cp-max" : "")}>
      <div className="tnv-tools">
        <label className="tnv-search"><Ic d={D.search} s={16} /><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por número da ordem ou fornecedor…" /></label>
        <label className="rm-inl"><span>Criada de</span><input type="date" value={de} onChange={(e) => setDe(e.target.value)} /></label>
        <label className="rm-inl"><span>até</span><input type="date" value={ate} onChange={(e) => setAte(e.target.value)} /></label>
        {(de || ate) && <button className="tnv-tbtn" onClick={() => { setDe(""); setAte(""); }}>Limpar período</button>}
        <button className="tnv-tbtn ic" onClick={recarregar} title="Atualizar"><Ic d={D.refresh} />Atualizar</button>
        <button className={"tnv-tbtn ic" + (maxi ? " on" : "")} onClick={() => setMaxi((v) => !v)} title="Maximizar área de trabalho"><Ic d={D.max} />Maximizar</button>
      </div>

      <div className="tnv-kstrip">
        {GRUPOS.map((g) => (
          <button key={g.id} className={"tnv-ki" + (grupo === g.id ? " on" : "")} onClick={() => setGrupo(g.id)}>
            <span className={"kn " + g.cor}>{contar(g)}</span><span className="kl">{g.label}</span>
          </button>
        ))}
      </div>

      <div className="tnv-tblbox">
        <div className="tnv-scroll">
          <table className="tnv-grid tnv-simple tnv-wide rmt" style={{ width: "100%", minWidth: 1180 }}>
            <colgroup>
              <col style={{ width: "150px" }} /><col /><col style={{ width: "70px" }} /><col style={{ width: "130px" }} /><col style={{ width: "120px" }} /><col style={{ width: "190px" }} /><col style={{ width: "130px" }} /><col style={{ width: "140px" }} /><col style={{ width: "130px" }} />
            </colgroup>
            <thead>
              <tr>
                <th><div className="thin">Nº da ordem</div></th><th><div className="thin">Fornecedor</div></th><th className="r"><div className="thin">Itens</div></th><th className="r"><div className="thin">Valor total</div></th>
                <th><div className="thin">Prev. entrega</div></th><th><div className="thin">Situação</div></th><th><div className="thin">Criada em</div></th><th><div className="thin">Responsável</div></th><th className="r"><div className="thin">Ações</div></th>
              </tr>
            </thead>
            <tbody>
              {!carregou ? (
                <tr><td colSpan={9}><div className="tnv-vaz2">Carregando…</div></td></tr>
              ) : linhas.length === 0 ? (
                <tr><td colSpan={9}><div className="tnv-vaz2">— nenhuma ordem {grupo !== "todas" || q || de || ate ? "neste filtro" : "ainda"}</div></td></tr>
              ) : linhas.map((o, i) => (
                <tr key={o.id} className={i % 2 ? "alt" : ""} onClick={() => setAbertaId(o.id)} title="clique para abrir a ordem">
                  <td><span className="tnv-cnum tnv-num">{o.numero}</span></td>
                  <td><span className="tnv-cli" title={o.fornecedor_nome || ""}>{o.fornecedor_nome || "—"}</span></td>
                  <td className="r"><span className="tnv-num">{o.n_itens ?? "—"}</span></td>
                  <td className="r"><span className="tnv-num">{rBR(o.total)}</span></td>
                  <td><span className="tnv-dt tnv-num">{dataEnt(o.data_entrega)}</span></td>
                  <td><Situacao s={o.status} /></td>
                  <td><span className="tnv-dt tnv-num">{dataHora(o.criado_em)}</span></td>
                  <td><span className="tnv-parte">{o.criado_por_nome || "—"}</span></td>
                  <td onClick={(e) => e.stopPropagation()}>
                    <div className="rm-acts">
                      <button className="tnv-ab sec" style={{ width: "auto", padding: "0 12px" }} onClick={() => setAbertaId(o.id)}>Abrir</button>
                      {ehMaster && <button className="tnv-ibtn danger" title="Excluir ordem" onClick={() => excluir(o)}><Ic d={D.trash} /></button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="tnv-foot">
        <span>Ordens exibidas: <b>{linhas.length}</b></span>
        <span>Valor total: <b className="tnv-num">{rBR(totalValor)}</b></span>
        <span className="sp" />
        <span className="env">{podeAprovar ? "Confira e clique em Cotar; depois Aprovar compra envia ao fornecedor." : "Suas ordens criadas (o gestor cota e aprova a compra)."}</span>
      </div>

      {abertaId && (
        <DetalheOrdem id={abertaId} podeAprovar={podeAprovar} onFechar={() => setAbertaId(null)} onMudou={recarregar} />
      )}
    </div>
  );
}

function DetalheOrdem({ id, podeAprovar, onFechar, onMudou }: { id: string; podeAprovar: boolean; onFechar: () => void; onMudou: () => void }) {
  const [ord, setOrd] = useState<OrdemCompraDetalhe | null>(null);
  const [itens, setItens] = useState<OrdemCompraItemRow[]>([]);
  const [obs, setObs] = useState("");
  const [formaPag, setFormaPag] = useState("");
  const [dataEntrega, setDataEntrega] = useState("");
  const [formas, setFormas] = useState<string[]>([]);
  const [erro, setErro] = useState("");
  const [busy, setBusy] = useState(false);
  const [receberOpen, setReceberOpen] = useState(false);
  const [waOpen, setWaOpen] = useState(false);
  const [recusarOpen, setRecusarOpen] = useState(false);
  const [mats, setMats] = useState<Material[]>([]);
  const [addBusca, setAddBusca] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const ehMaster = !!getUser()?.admin;

  useEffect(() => {
    let vivo = true;
    api.obterOrdemCompra(id).then((o) => { if (!vivo) return; setOrd(o); setItens(o.itens || []); setObs(o.obs || ""); setFormaPag(o.forma_pagamento || ""); setDataEntrega(o.data_entrega || ""); })
      .catch((e) => { if (vivo) setErro((e as Error).message); });
    api.listarFormasPagamento().then((l) => { if (vivo) setFormas(l.filter((x) => x.ativo !== 0).map((x) => x.nome)); }).catch(() => {});
    api.listarMateriais().then((l) => { if (vivo) setMats(l); }).catch(() => {});
    return () => { vivo = false; };
  }, [id]);

  // Adiciona um material novo como item da ordem (qtd 1, preço do cadastro).
  function adicionarMaterial(m: Material) {
    const novo: OrdemCompraItemRow = {
      id: "novo-" + Math.random().toString(36).slice(2), ordem_id: id, material_id: m.id,
      nome: m.nome || "", codigo: m.codigo_interno || m.codigo || null,
      tamanho: m.tamanho || null, cor: m.cor || null, unidade: m.unidade || null,
      saldo: m.saldo ?? null, minimo: m.minimo ?? null,
      qtd: 1, preco: Number(m.preco) || 0, ordem: itens.length, recebido: 0,
    };
    setItens((arr) => [...arr, novo]);
    setAddOpen(false); setAddBusca("");
  }

  // Editável enquanto NÃO foi efetuada a compra: "aguardando" (quem criou) e "cotando" (só gestor).
  const editavel = !!ord && (ord.status === "aguardando_aprovacao" || (ord.status === "cotando" && podeAprovar));
  // Já passou pela aprovação (compra efetuada / falha / recebida) → libera "Receber no estoque".
  const compraEfetuada = !!ord && (ord.status === "compra_efetuada" || ord.status === "enviada");
  const podeReceber = !!ord && (compraEfetuada || ord.status === "aprovada" || ord.status === "recebida_parcial" || ord.status === "recebida");
  // Reaprovar = reenviar o PDF de uma ordem que já foi efetuada ou falhou no envio.
  const reaprovar = !!ord && (compraEfetuada || ord.status === "aprovada");
  const total = itens.reduce((s, it) => s + (Number(it.qtd) || 0) * (Number(it.preco) || 0), 0);

  function setItem(i: number, patch: Partial<OrdemCompraItemRow>) {
    setItens((arr) => arr.map((it, k) => (k === i ? { ...it, ...patch } : it)));
  }
  function removerItem(i: number) { setItens((arr) => arr.filter((_, k) => k !== i)); }

  async function salvar(): Promise<boolean> {
    if (!ord) return false;
    try {
      const r = await api.editarOrdemCompra(ord.id, {
        obs, forma_pagamento: formaPag, data_entrega: dataEntrega,
        itens: itens.map((it) => ({ material_id: it.material_id, nome: it.nome || "", codigo: it.codigo, tamanho: it.tamanho, cor: it.cor, unidade: it.unidade, saldo: it.saldo, minimo: it.minimo, qtd: Number(it.qtd) || 0, preco: Number(it.preco) || 0 })),
      });
      setOrd(r.ordem); setItens(r.ordem.itens || []);
      return true;
    } catch (e) { dialog.erro("Não consegui salvar.", (e as Error).message); return false; }
  }

  // Salva as alterações SEM reenviar o PDF (ex.: só ajustar a data de entrega).
  async function salvarSo() {
    setBusy(true);
    try { if (await salvar()) { onMudou(); dialog.sucesso("Alterações salvas (sem reenviar)."); } }
    finally { setBusy(false); }
  }

  async function excluirAqui() {
    if (!ord) return;
    if (!(await dialog.confirmar({ titulo: `Excluir a ordem ${ord.numero}?`, texto: "Esta ação não pode ser desfeita.", okLabel: "Excluir", perigo: true }))) return;
    setBusy(true);
    try { await api.excluirOrdemCompra(ord.id); onMudou(); onFechar(); }
    catch (e) { dialog.erro("Não consegui excluir.", (e as Error).message); }
    finally { setBusy(false); }
  }

  async function ver() {
    if (!ord) return;
    setBusy(true);
    try { verPdf(await api.ordemCompraPdf(ord.id), `${ord.numero}.pdf`); }
    catch (e) { dialog.erro("Não consegui abrir o PDF.", (e as Error).message); }
    finally { setBusy(false); }
  }

  async function cotar() {
    if (!ord) return;
    setBusy(true);
    try {
      if (editavel) { if (!(await salvar())) { setBusy(false); return; } }
      const r = await api.cotarOrdemCompra(ord.id);
      setOrd(r.ordem); setItens(r.ordem.itens || []); onMudou();
    } catch (e) { dialog.erro("Não consegui cotar.", (e as Error).message); }
    finally { setBusy(false); }
  }

  async function aprovar() {
    if (!ord) return;
    const itensValidos = itens.filter((it) => (Number(it.qtd) || 0) > 0);
    if (!itensValidos.length) { dialog.avisar("A ordem precisa de ao menos um item com quantidade."); return; }
    const ok = await dialog.confirmar(reaprovar
      ? { titulo: `Reenviar a ordem ${ord.numero}?`, texto: "O PDF é reenviado no WhatsApp do fornecedor.", okLabel: "Reenviar" }
      : { titulo: `Aprovar a compra da ordem ${ord.numero}?`, texto: "Isso marca como COMPRA EFETUADA e envia o PDF no WhatsApp do fornecedor.", okLabel: "Aprovar compra" });
    if (!ok) return;
    setBusy(true);
    try {
      if (editavel) { if (!(await salvar())) { setBusy(false); return; } }
      const r = await api.aprovarOrdemCompra(ord.id);
      onMudou();
      if (r.ok) { dialog.sucesso(reaprovar ? `Ordem ${ord.numero} reenviada no WhatsApp.` : `Compra efetuada — ordem ${ord.numero} enviada no WhatsApp.`); onFechar(); }
      else if (r.status === "aprovada") { dialog.avisar("A compra foi aprovada, mas o envio no WhatsApp falhou.", `${r.motivo || "falha"}. Confira o número do gestor e a conexão, e tente reenviar.`); const o = await api.obterOrdemCompra(ord.id); setOrd(o); }
      else dialog.avisar(r.motivo || "Não foi possível aprovar a compra.");
    } catch (e) { dialog.erro("Não consegui aprovar.", (e as Error).message); }
    finally { setBusy(false); }
  }

  async function recusar(motivo: string) {
    if (!ord) return;
    setBusy(true);
    try { await api.recusarOrdemCompra(ord.id, motivo || undefined); setRecusarOpen(false); onMudou(); onFechar(); }
    catch (e) { dialog.erro("Não consegui recusar.", (e as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <div className="tnv" style={{ display: "contents" }}>
      <div className="ds-dlg-bg" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onFechar(); }}>
        <div className="ds-pw ds-pw-lg cp-win" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
          <div className="ds-pw-t">
            <span className="ds-pw-tt">{ord ? `Ordem ${ord.numero}` : "Ordem de compra"}</span>
            {ord && <span className="cp-win-sit"><Situacao s={ord.status} /></span>}
            <button className="ds-pw-x" title="fechar" disabled={busy} onClick={onFechar}><Ic d={D.x} s={14} /></button>
          </div>
          {!ord && !erro && <div className="ds-pw-b"><div className="ds-pw-load">Carregando…</div></div>}
          {erro && <div className="ds-pw-b"><div className="ds-pw-erro">{erro}</div></div>}
          {ord && (
            <>
              <div className="ds-pw-sub">
                <b>{ord.fornecedor_nome || ord.fornecedor?.nome || "—"}</b>
                {ord.fornecedor?.telefone ? ` · ${ord.fornecedor.telefone}` : ""}
                {ord.fornecedor?.cnpj ? ` · CNPJ ${ord.fornecedor.cnpj}` : ""}
                {" · "}Criada por {ord.criado_por_nome || "—"} em {dataHora(ord.criado_em)}
                {ord.aprovado_por_nome ? ` · Aprovada por ${ord.aprovado_por_nome} em ${dataHora(ord.aprovado_em)}` : ""}
                {ord.enviado_em ? ` · Compra efetuada em ${dataHora(ord.enviado_em)}` : ""}
              </div>
              <div className="ds-pw-b">
                {ord.erro && <div className="cp-erro">{ord.erro}</div>}

                <table className="ds-rt cp-itens">
                  <thead><tr>
                    <th style={{ width: 90 }}>Cód.</th><th>Material</th><th className="n" style={{ width: 90 }}>Estoque</th><th className="n" style={{ width: 80 }}>Mín.</th><th className="n" style={{ width: 100 }}>Comprar</th><th className="n" style={{ width: 120 }}>Recebido</th><th style={{ width: 60 }}>Un</th><th className="n" style={{ width: 110 }}>Vl unit.</th><th className="n" style={{ width: 120 }}>Total</th>{editavel && <th style={{ width: 40 }} />}
                  </tr></thead>
                  <tbody>
                    {itens.map((it, i) => {
                      const baixo = it.saldo != null && it.minimo != null && Number(it.saldo) < Number(it.minimo);
                      const rec = Number(it.recebido) || 0, comp = Number(it.qtd) || 0, dif = rec - comp;
                      return (
                        <tr key={it.id || i}>
                          <td className="b">{it.codigo || it.mat_codigo || "—"}</td>
                          <td>{it.nome}{(it.tamanho || it.mat_tamanho) ? ` · ${it.tamanho || it.mat_tamanho}` : ""}{(it.cor || it.mat_cor) ? ` · ${escrita(it.cor) || it.mat_cor}` : ""}</td>
                          <td className={"n" + (baixo ? " cmp-baixo" : "")}>{it.saldo != null ? nBR(Number(it.saldo)) : "—"}</td>
                          <td className="n">{it.minimo != null ? nBR(Number(it.minimo)) : "—"}</td>
                          <td className="n">
                            {editavel
                              ? <input className="n" value={String(it.qtd ?? 0)} inputMode="decimal" onChange={(e) => setItem(i, { qtd: Number(e.target.value.replace(",", ".")) || 0 })} />
                              : nBR(it.qtd)}
                          </td>
                          <td className="n">{rec <= 0 ? "—" : (
                            <span className={dif >= 0 ? "cp-ok" : "cp-pend"}>{nBR(rec)}{dif !== 0 ? <small>{dif > 0 ? ` (+${nBR(dif)})` : ` (faltam ${nBR(-dif)})`}</small> : null}</span>
                          )}</td>
                          <td>{it.unidade || ""}</td>
                          <td className="n">
                            {editavel
                              ? <input className="n" value={String(it.preco ?? 0)} inputMode="decimal" onChange={(e) => setItem(i, { preco: Number(e.target.value.replace(",", ".")) || 0 })} />
                              : (it.preco ? rBR(it.preco) : "—")}
                          </td>
                          <td className="n b">{it.preco ? rBR((Number(it.qtd) || 0) * (Number(it.preco) || 0)) : "—"}</td>
                          {editavel && <td><button className="ds-rx" title="Remover item" onClick={() => removerItem(i)}>✕</button></td>}
                        </tr>
                      );
                    })}
                    <tr className="ds-tot"><td colSpan={editavel ? 8 : 8}>Total estimado</td><td className="n">{rBR(total)}</td>{editavel && <td />}</tr>
                  </tbody>
                </table>

                {editavel && (
                  <div style={{ marginTop: 8 }}>
                    {!addOpen ? (
                      <button className="ds-btn ds-sm ds-out" disabled={busy} onClick={() => setAddOpen(true)}><Ic d={D.plus} s={13} />Adicionar item</button>
                    ) : (
                      <div className="cp-add">
                        <div className="cp-add-h">
                          <b>Adicionar material</b>
                          <input autoFocus value={addBusca} placeholder="Buscar por nome, código, cor…" onChange={(e) => setAddBusca(e.target.value)} />
                          <button className="ds-btn ds-sm ds-sec" onClick={() => { setAddOpen(false); setAddBusca(""); }}>Cancelar</button>
                        </div>
                        <div className="cp-add-l">
                          {(() => {
                            const b = addBusca.trim().toLowerCase();
                            const jaTem = new Set(itens.map((it) => it.material_id).filter(Boolean));
                            const lista = mats.filter((m) => m.status !== "inativo")
                              .filter((m) => !b || `${m.nome || ""} ${m.codigo_interno || ""} ${m.codigo || ""} ${m.cor || ""} ${m.tamanho || ""}`.toLowerCase().includes(b))
                              .slice(0, 80);
                            if (!lista.length) return <div className="cp-add-v">Nenhum material{b ? ` para "${addBusca}"` : ""}.</div>;
                            return lista.map((m) => (
                              <div key={m.id} className="cp-add-i" onClick={() => adicionarMaterial(m)}>
                                <span className="c">{m.codigo_interno || m.codigo || "—"}</span>
                                <span className="n">{m.nome}{m.tamanho ? ` · ${m.tamanho}` : ""}{m.cor ? ` · ${escrita(m.cor)}` : ""}{jaTem.has(m.id) ? " (já na ordem)" : ""}</span>
                                <span className="e">estoque {m.saldo != null ? nBR(Number(m.saldo)) : "—"}{m.unidade ? " " + m.unidade : ""}</span>
                                <span className="a">Adicionar</span>
                              </div>
                            ));
                          })()}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="cp-campos">
                  <div className="ds-field"><label>Data de entrega (sai no PDF)</label>
                    <input type="date" value={dataEntrega} disabled={!editavel} onChange={(e) => setDataEntrega(e.target.value)} />
                  </div>
                  <div className="ds-field"><label>Forma de pagamento (sai no PDF)</label>
                    <input list="formas-pag-sugestoes" value={formaPag} disabled={!editavel} placeholder={editavel ? "ex.: Boleto 30 dias · PIX à vista · 30/60/90…" : "—"} onChange={(e) => setFormaPag(e.target.value)} />
                    <datalist id="formas-pag-sugestoes">{formas.map((n) => <option key={n} value={n} />)}</datalist>
                  </div>
                  <div className="ds-field" style={{ gridColumn: "span 2" }}><label>Observação (sai no PDF)</label>
                    <textarea value={obs} disabled={!editavel} rows={2} placeholder={editavel ? "ex.: prazo de entrega, condições…" : ""} onChange={(e) => setObs(e.target.value)} />
                  </div>
                </div>
              </div>

              {/* rodapé fixo: ações à direita; Excluir (master) à esquerda */}
              <div className="ds-df cp-df">
                {ehMaster && <button className="ds-btn ds-sm ds-danger" disabled={busy} onClick={excluirAqui}><Ic d={D.trash} s={14} />Excluir</button>}
                <span style={{ flex: 1 }} />
                {podeReceber && <button className="ds-btn ds-sec" disabled={busy} onClick={() => setReceberOpen(true)}>Receber no estoque</button>}
                <button className="ds-btn ds-sec" disabled={busy} onClick={ver}>Ver PDF</button>
                <button className="ds-btn ds-sec" disabled={busy} onClick={() => setWaOpen(true)}>Enviar WhatsApp</button>
                {editavel && <button className="ds-btn ds-sec" disabled={busy} onClick={salvarSo}>Salvar alterações</button>}
                {/* 1ª etapa — Aguardando: só COTAR (confere) e Recusar. Sem aprovar direto. */}
                {podeAprovar && ord.status === "aguardando_aprovacao" && (
                  <>
                    <button className="ds-btn ds-danger" disabled={busy} onClick={() => setRecusarOpen(true)}>Recusar</button>
                    <button className="ds-btn ds-pri" disabled={busy} onClick={cotar}>{busy ? "Processando…" : "Cotar"}</button>
                  </>
                )}
                {/* 2ª etapa — Cotando: some o Cotar, aparece APROVAR COMPRA (+ Recusar). */}
                {podeAprovar && ord.status === "cotando" && (
                  <>
                    <button className="ds-btn ds-danger" disabled={busy} onClick={() => setRecusarOpen(true)}>Recusar</button>
                    <button className="ds-btn ds-pri" disabled={busy} onClick={aprovar}>{busy ? "Processando…" : "Aprovar compra"}</button>
                  </>
                )}
                {/* Com falha no envio: permite tentar reenviar (reaprovar). */}
                {podeAprovar && ord.status === "aprovada" && (
                  <button className="ds-btn ds-pri" disabled={busy} onClick={aprovar}>{busy ? "Enviando…" : "Reenviar (aprovar compra)"}</button>
                )}
              </div>
            </>
          )}
        </div>
        {receberOpen && ord && (
          <ReceberModal ordem={ord} itens={itens} onFechar={() => setReceberOpen(false)}
            onRecebido={(o) => { setReceberOpen(false); setOrd(o); setItens(o.itens || []); onMudou(); }} />
        )}
        {waOpen && ord && <WhatsAppModal ordemId={ord.id} onFechar={() => setWaOpen(false)} />}
        {recusarOpen && ord && <RecusarModal numero={ord.numero} busy={busy} onFechar={() => setRecusarOpen(false)} onConfirmar={recusar} />}
      </div>
    </div>
  );
}

// Recusar: pede o motivo (opcional) numa janela interna (no lugar do prompt do navegador).
function RecusarModal({ numero, busy, onFechar, onConfirmar }: { numero: string; busy: boolean; onFechar: () => void; onConfirmar: (motivo: string) => void }) {
  const [motivo, setMotivo] = useState("");
  return (
    <div className="ds-dlg-bg" style={{ zIndex: 140 }} onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onFechar(); }}>
      <div className="ds-pw" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="ds-pw-t"><span className="ds-pw-tt">Recusar ordem {numero}</span><button className="ds-pw-x" title="fechar" disabled={busy} onClick={onFechar}><Ic d={D.x} s={14} /></button></div>
        <div className="ds-pw-b">
          <div className="ds-field"><label>Motivo (opcional)</label><textarea autoFocus rows={3} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Diga o motivo da recusa" /></div>
        </div>
        <div className="ds-df">
          <button className="ds-btn ds-sec" disabled={busy} onClick={onFechar}>Cancelar</button>
          <button className="ds-btn ds-danger" disabled={busy} onClick={() => onConfirmar(motivo)}>{busy ? "Recusando…" : "Recusar ordem"}</button>
        </div>
      </div>
    </div>
  );
}

// Enviar a ordem pelo WhatsApp: pega o link PÚBLICO do PDF + telefone do fornecedor,
// deixa confirmar/trocar o número e envia o PDF.
function WhatsAppModal({ ordemId, onFechar }: { ordemId: string; onFechar: () => void }) {
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [tel, setTel] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [okMsg, setOkMsg] = useState("");
  const [dados, setDados] = useState<{ numero: string; fornecedor_nome: string } | null>(null);
  useEffect(() => {
    let vivo = true;
    api.ordemCompartilhar(ordemId)
      .then((d) => { if (!vivo) return; setDados({ numero: d.numero, fornecedor_nome: d.fornecedor_nome }); setTel(d.fornecedor_telefone || ""); })
      .catch((e) => { if (vivo) setErro((e as Error).message || "Não consegui preparar o envio."); })
      .finally(() => { if (vivo) setCarregando(false); });
    return () => { vivo = false; };
  }, [ordemId]);
  async function enviar() {
    if (!dados || enviando) return;
    const d = (tel || "").replace(/\D+/g, "");
    if (d.length < 10) { setErro("Digite um número com DDD (ex.: 35 99999-9999)."); return; }
    setEnviando(true); setErro("");
    try {
      const r = await api.ordemEnviarFornecedor(ordemId, tel);
      if (r.ok) { setOkMsg("PDF enviado no WhatsApp."); setTimeout(onFechar, 1400); }
      else { setErro("Não consegui enviar (" + (r.motivo || r.error || "falha") + "). Confira o número e a conexão do WhatsApp."); setEnviando(false); }
    } catch (e) { setErro((e as Error).message || "Falha no envio."); setEnviando(false); }
  }
  return (
    <div className="ds-dlg-bg" style={{ zIndex: 140 }} onMouseDown={(e) => { if (e.target === e.currentTarget && !enviando) onFechar(); }}>
      <div className="ds-pw" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="ds-pw-t"><span className="ds-pw-tt">Enviar ordem no WhatsApp</span><button className="ds-pw-x" title="fechar" disabled={enviando} onClick={onFechar}><Ic d={D.x} s={14} /></button></div>
        {dados && <div className="ds-pw-sub">{dados.numero} · {dados.fornecedor_nome}</div>}
        <div className="ds-pw-b">
          {carregando ? (
            <div className="ds-pw-load">Preparando…</div>
          ) : !dados ? (
            <div className="ds-pw-erro" style={{ marginTop: 0 }}>{erro || "Não consegui preparar o envio."}</div>
          ) : (
            <>
              <p style={{ margin: "0 0 12px", fontSize: 13.5, color: "var(--ds-ink-2)" }}>O fornecedor recebe o <b>PDF da ordem no WhatsApp</b> — o mesmo documento que você recebe hoje.</p>
              <div className="ds-field"><label>Número do WhatsApp (com DDD)</label>
                <input value={tel} onChange={(e) => { setTel(e.target.value); setErro(""); }} placeholder="35 99999-9999" disabled={enviando} />
              </div>
              <div className="ds-pw-hint">Vem o número do fornecedor; você pode trocar por outro.</div>
              {erro && <div className="ds-pw-erro">{erro}</div>}
              {okMsg && <div className="ds-pw-hint" style={{ color: "var(--ds-green)", fontWeight: 700 }}>{okMsg}</div>}
            </>
          )}
        </div>
        <div className="ds-df">
          <button className="ds-btn ds-sec" onClick={onFechar} disabled={enviando}>{dados ? "Cancelar" : "Fechar"}</button>
          {dados && <button className="ds-btn ds-pri" onClick={enviar} disabled={enviando || !!okMsg}>{enviando ? "Enviando…" : "Enviar PDF no WhatsApp"}</button>}
        </div>
      </div>
    </div>
  );
}

// Recebimento da ordem no estoque (aceita parcial): por item, quanto chegou agora.
function ReceberModal({ ordem, itens, onFechar, onRecebido }: { ordem: OrdemCompraDetalhe; itens: OrdemCompraItemRow[]; onFechar: () => void; onRecebido: (o: OrdemCompraDetalhe) => void }) {
  const restante = (it: OrdemCompraItemRow) => Math.max(0, (Number(it.qtd) || 0) - (Number(it.recebido) || 0));
  const [qtd, setQtd] = useState<Record<string, string>>(() => {
    const m: Record<string, string> = {};
    for (const it of itens) m[it.id] = String(restante(it));
    return m;
  });
  const [busy, setBusy] = useState(false);
  // Não limita ao comprado: se chegou mais que o pedido, recebe o que veio de verdade.
  const totalReceber = itens.reduce((s, it) => s + (Number((qtd[it.id] || "0").replace(",", ".")) || 0), 0);

  async function confirmar() {
    const lista = itens
      .map((it) => ({ id: it.id, qtd: Number((qtd[it.id] || "0").replace(",", ".")) || 0 }))
      .filter((x) => x.qtd > 0);
    if (!lista.length) { dialog.avisar("Informe a quantidade recebida de ao menos um item."); return; }
    setBusy(true);
    try {
      const r = await api.receberOrdemCompra(ordem.id, lista);
      if (r.ok && r.ordem) { dialog.sucesso(`Entrada no estoque feita (${nBR(r.recebidos || 0)} un no total).`); onRecebido(r.ordem); }
      else dialog.avisar(r.motivo === "nada_a_receber" ? "Nada a receber." : "Não foi possível receber.");
    } catch (e) { dialog.erro("Não consegui receber.", (e as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <div className="ds-dlg-bg" style={{ zIndex: 140 }} onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onFechar(); }}>
      <div className="ds-pw cp-rec" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="ds-pw-t"><span className="ds-pw-tt">Receber no estoque — {ordem.numero}</span><button className="ds-pw-x" title="fechar" disabled={busy} onClick={onFechar}><Ic d={D.x} s={14} /></button></div>
        <div className="ds-pw-sub">Informe quanto chegou de cada item. Pode receber <b>parcial</b> — o que faltar continua pendente. A quantidade entra no estoque do material.</div>
        <div className="ds-pw-b">
          <table className="ds-rt">
            <thead><tr>
              <th style={{ width: 80 }}>Cód.</th><th>Material</th><th className="n" style={{ width: 80 }}>Estoque</th><th className="n" style={{ width: 90 }}>Comprar</th><th className="n" style={{ width: 90 }}>Já recebido</th><th className="n" style={{ width: 80 }}>Falta</th><th className="n" style={{ width: 120 }}>Receber agora</th>
            </tr></thead>
            <tbody>
              {itens.map((it) => {
                const falta = restante(it);
                return (
                  <tr key={it.id} style={falta <= 0 ? { opacity: 0.5 } : undefined}>
                    <td className="b">{it.codigo || it.mat_codigo || "—"}</td>
                    <td>{it.nome}{(it.tamanho || it.mat_tamanho) ? ` · ${it.tamanho || it.mat_tamanho}` : ""}{(it.cor || it.mat_cor) ? ` · ${escrita(it.cor) || it.mat_cor}` : ""} <span style={{ color: "var(--ds-muted)" }}>{it.unidade || ""}</span></td>
                    <td className="n">{it.saldo != null ? nBR(Number(it.saldo)) : "—"}</td>
                    <td className="n">{nBR(Number(it.qtd) || 0)}</td>
                    <td className="n">{nBR(Number(it.recebido) || 0)}</td>
                    <td className="n b">{nBR(falta)}</td>
                    <td className="n"><input className="n" style={{ width: "100%" }} value={qtd[it.id] ?? "0"} inputMode="decimal" disabled={falta <= 0} onChange={(e) => setQtd((q) => ({ ...q, [it.id]: e.target.value }))} /></td>
                  </tr>
                );
              })}
              <tr className="ds-tot"><td colSpan={6}>Total a receber agora</td><td className="n">{nBR(totalReceber)}</td></tr>
            </tbody>
          </table>
        </div>
        <div className="ds-df">
          <button className="ds-btn ds-sec" disabled={busy} onClick={onFechar}>Cancelar</button>
          <button className="ds-btn ds-pri" disabled={busy} onClick={confirmar}>{busy ? "Recebendo…" : "Confirmar entrada"}</button>
        </div>
      </div>
    </div>
  );
}
