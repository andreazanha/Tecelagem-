import { useEffect, useMemo, useState } from "react";
import { api, type CardExpedicao, type CandidatoParcial, type Volume } from "../api";
import { dialog } from "../ds/dialog";
import { MedidasModal } from "../components/MedidasModal";
import { ConferenciaBipagemModal } from "../components/ConferenciaExpedicaoModal";
import { brLong, opCodigo } from "../expedicaoUtil";
import { getUser, podeFuncao } from "../auth";
import { lerCache, gravarCache } from "../cacheTela";
import "../tecelagem-nova.css";
import ClienteNome, { casaCliente, partesCliente } from "../components/ClienteNome";

// Expedição: pedidos aprovados na Revisão chegam aqui. Conferir peça por peça (bipagem), preencher
// medidas/pesos/volumes e expedir (envia ao Fiscal). Visual no padrão dos demais setores.
const Ic = ({ d, s = 16 }: { d: string; s?: number }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    {d.split("|").map((p, i) => <path key={i} d={p} />)}
  </svg>
);
const D = {
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z|M20 20l-3.2-3.2",
  refresh: "M21 12a9 9 0 1 1-2.6-6.4|M21 3v6h-6",
  max: "M8 3H5a2 2 0 0 0-2 2v3|M16 3h3a2 2 0 0 1 2 2v3|M8 21H5a2 2 0 0 1-2-2v-3|M16 21h3a2 2 0 0 0 2-2v-3",
  truck: "M3 7h11v9H3z|M14 10h4l3 3v3h-7z|M7 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z|M17 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z",
  play: "M7 4.5v15l12-7.5z",
};

export function Expedicao() {
  const [cards, setCards] = useState<CardExpedicao[]>(() => lerCache<CardExpedicao[]>("exp:expedicao") ?? []);
  const [carregando, setCarregando] = useState(() => !lerCache<CardExpedicao[]>("exp:expedicao"));
  const [busca, setBusca] = useState("");
  const [maxi, setMaxi] = useState(false);
  const [medidas, setMedidas] = useState<CardExpedicao | null>(null);
  const [conf, setConf] = useState<CardExpedicao | null>(null);
  const [parciais, setParciais] = useState<CandidatoParcial[]>([]);
  const podeParcial = podeFuncao(getUser(), "expedicao.fase");

  function recarregar() {
    api
      .listarExpedicao("expedicao")
      .then((d) => { if (Array.isArray(d)) { setCards(d); gravarCache("exp:expedicao", d); } })
      .catch(() => {})
      .finally(() => setCarregando(false));
    if (podeParcial) api.parcialCandidatos().then((d) => { if (Array.isArray(d)) setParciais(d); }).catch(() => {});
  }

  async function abrirParcial(p: CandidatoParcial) {
    const cod = p.codigo_pai || p.numero_erp || "";
    if (!(await dialog.confirmar({ titulo: "Abrir envio parcial?", texto: `${cod} · ${p.cliente_nome}: ${p.prontas} de ${p.total} peças estão prontas. Ele aparece aqui para bipar o que vai sair; o restante continua na produção.`, okLabel: "Abrir" }))) return;
    try { await api.parcialAcao(p.pedido_id, "abrir"); } catch (e) { dialog.erro("Envio parcial", (e as Error).message); }
    recarregar();
  }
  async function despachar(c: CardExpedicao) {
    if (!(await dialog.confirmar({ titulo: "Despachar as peças bipadas?", texto: `${c.bipadas_a_sair} peça(s) bipada(s) de ${opCodigo(c)} vão para o Fiscal agora. Faltam ${c.faltam_bipar}, que continuam no pedido.`, okLabel: "Despachar" }))) return;
    try {
      const r = await api.parcialAcao(c.pedido_id, "despachar");
      setMedidas({ ...c, pedido_id: r.id!, numero_erp: `${c.codigo_pai || c.numero_erp} · E${r.seq}`, codigo_pai: null, volumes: null, entrega_parcial: 1 });
    } catch (e) { dialog.erro("Envio parcial", (e as Error).message); }
    recarregar();
  }
  useEffect(() => {
    recarregar();
  }, []);

  // "Finalizar" = salvar as medidas e já enviar ao Fiscal (a pessoa do Fiscal recebe com as medidas prontas).
  async function salvarMedidas(c: CardExpedicao, vols: Volume[]) {
    await api.atualizarExpedicao(c.pedido_id, { volumes: vols, fase: "fiscal", status: "aguardando" });
    setMedidas(null);
    recarregar();
    dialog.sucesso("Pedido enviado ao Fiscal", `${opCodigo(c)} · ${c.cliente_razao || c.cliente_nome || ""} foi para o Fiscal, que recebe o aviso.`);
  }

  const q = busca.trim().toLowerCase();
  const lista = useMemo(
    () =>
      q
        ? cards.filter(
            (c) =>
              (c.numero_erp || "").toLowerCase().includes(q) ||
              (c.codigo_pai || "").toLowerCase().includes(q) ||
              casaCliente(c, q)
          )
        : cards,
    [cards, q]
  );
  const totalPecas = lista.reduce((s, c) => s + (Number(c.pecas_fisicas || c.pecas) || 0), 0);
  const hoje = new Date().toISOString().slice(0, 10);
  const podeExpedir = podeFuncao(getUser(), "expedicao.fase");

  return (
    <div className="quadro-page tec-nova">
      <div className={"tnv tnv-app" + (maxi ? " tnv-max" : "")}>
        <div className="tnv-faixa">
          <span className="tnv-fic"><Ic d={D.truck} s={20} /></span>
          <h1>Expedição</h1>
          <span className="tnv-fsp" />
        </div>

        <div className="tnv-tools">
          <label className="tnv-search"><Ic d={D.search} /><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar pedido, código pai ou cliente…" /></label>
          <button className="tnv-tbtn ic" onClick={recarregar} title="Atualizar"><Ic d={D.refresh} s={15} />Atualizar</button>
          <button className={"tnv-tbtn ic" + (maxi ? " on" : "")} onClick={() => setMaxi((v) => !v)} title="Maximizar área de trabalho"><Ic d={D.max} s={15} />Maximizar</button>
        </div>

        <div className="tnv-tblbox" style={{ borderTop: "1px solid var(--line)" }}>
          <div className="tnv-scroll">
            <table className="tnv-grid tnv-simple">
              <colgroup>
                <col style={{ width: "150px" }} /><col /><col style={{ width: "110px" }} /><col style={{ width: "130px" }} /><col style={{ width: "190px" }} /><col style={{ width: parciais.length || cards.some((c) => c.ja_saiu || c.bipadas_a_sair) ? "330px" : "230px" }} />
              </colgroup>
              <thead>
                <tr>
                  <th><div className="thin">Pedido</div></th>
                  <th><div className="thin">Cliente</div></th>
                  <th className="r"><div className="thin">Peças</div></th>
                  <th><div className="thin">Entrega</div></th>
                  <th><div className="thin">Situação</div></th>
                  <th className="r"><div className="thin">Ações</div></th>
                </tr>
              </thead>
              <tbody>
                {carregando ? (
                  <tr><td colSpan={6}><div className="tnv-vaz2">Carregando…</div></td></tr>
                ) : lista.length === 0 && parciais.length === 0 ? (
                  <tr><td colSpan={6}><div className="tnv-vaz2">— nenhum pedido para expedir</div></td></tr>
                ) : lista.map((c, i) => {
                  const atrasado = !!c.data_entrega && c.data_entrega.slice(0, 10) < hoje;
                  return (
                    <tr key={c.pedido_id} className={(i % 2 ? "alt" : "") + (atrasado ? " s-late" : "")}>
                      <td><span className="tnv-cnum tnv-num">{opCodigo(c)}</span></td>
                      <td><span className="tnv-cli" title={c.cliente_nome}><ClienteNome c={c} /></span></td>
                      <td className="r"><span className="tnv-num" title={c.pecas_fisicas ? `${c.pecas_fisicas} peças físicas (kits abertos) · ${c.pecas || 0} itens do pedido` : undefined}>{c.pecas_fisicas || c.pecas || 0}</span>{c.pecas_fisicas && c.pecas_fisicas !== (c.pecas || 0) ? <span className="muted" style={{ display: "block", fontSize: 11 }}>{c.pecas || 0} itens</span> : null}</td>
                      <td><span className={"tnv-dt tnv-num" + (atrasado ? " tnv-late" : "")}>{brLong(c.data_entrega)}</span></td>
                      <td><span className="tnv-sit lib"><span className="tnv-dotc" />{c.ja_saiu ? `Parcial: ${c.ja_saiu} já enviadas` : "Aguardando conferência"}</span></td>
                      <td>
                        <div className="tnv-acts">
                          <span className="tnv-slot" />
                          {podeParcial && !!c.bipadas_a_sair && !!c.faltam_bipar && <button className="tnv-ab sec" onClick={() => despachar(c)}>Despachar {c.bipadas_a_sair} parcial</button>}
                          {podeExpedir && <button className="tnv-ab pri" onClick={() => setConf(c)}><Ic d={D.play} s={13} />Conferir e expedir</button>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {parciais.map((p) => (
                  <tr key={"parc-" + p.pedido_id}>
                    <td><span className="tnv-cnum tnv-num">{p.codigo_pai || p.numero_erp}</span></td>
                    <td><span className="tnv-cli">{p.cliente_nome}</span></td>
                    <td className="r"><span className="tnv-num">{p.prontas} de {p.total}</span></td>
                    <td><span className="tnv-dt tnv-num">{p.data_entrega ? brLong(p.data_entrega) : "—"}</span></td>
                    <td><span className="tnv-sit wait">Resto em produção</span></td>
                    <td><div className="tnv-acts"><span className="tnv-slot" /><button className="tnv-ab sec" onClick={() => abrirParcial(p)}>Envio parcial</button></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="tnv-foot">
          <span>Pedidos exibidos: <b>{lista.length}</b></span>
          <span>Peças exibidas: <b className="tnv-num">{totalPecas}</b></span>
          <span className="sp" />
        </div>
      </div>

      {conf && (
        <ConferenciaBipagemModal
          pedidoId={conf.pedido_id}
          cliente={partesCliente(conf).razao || partesCliente(conf).fantasia}
          fantasia={partesCliente(conf).razao ? partesCliente(conf).fantasia : ""}
          codigoPedido={opCodigo(conf)}
          fase="expedicao"
          info={{
            cnpj: conf.cliente_cnpj_cad || conf.cliente_cnpj,
            representante: conf.vendedor,
            cepCidade: [conf.cliente_cep, [conf.cliente_cidade, conf.cliente_uf].filter(Boolean).join(" - ")].filter(Boolean).join("  ·  "),
            entrega: conf.data_entrega ? brLong(conf.data_entrega) : "",
          }}
          onFechar={() => setConf(null)}
          onConcluir={() => { const c = conf; setConf(null); setMedidas(c); }}
        />
      )}

      {medidas && (
        <MedidasModal card={medidas} onFechar={() => setMedidas(null)} onSalvar={(vols) => salvarMedidas(medidas, vols)} />
      )}
    </div>
  );
}
