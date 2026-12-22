// Pagamento das costureiras: Aguardando retorno · A pagar · Pagos. Os valores vêm do próprio romaneio.
import { useEffect, useState } from "react";
import { api, type PagCostura, type PagRomaneio, type PagRegistro } from "../api";
import { dialog } from "../ds/dialog";
import { abrirPdf, brl, br, dthora } from "../romaneiosUtil";
import { D, Janela, Campo } from "./RomaneiosTelas";
import ClienteNome from "../components/ClienteNome";

type Aba = "aguardando" | "apagar" | "pagos";
const soma = (l: { total_valor?: number; valor?: number }[]) => l.reduce((t, x) => t + (Number(x.total_valor ?? x.valor) || 0), 0);
const falhou = (t: string) => (e: unknown) => dialog.erro(t, (e as Error).message);

export function PagamentoCostureiras() {
  const [dados, setDados] = useState<PagCostura | null>(null);
  const [aba, setAba] = useState<Aba>("apagar");
  const [quem, setQuem] = useState("");
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [semDesconto, setSemDesconto] = useState<Set<string>>(new Set()); // desmarcados: continuam pendentes
  const [pagando, setPagando] = useState(false);
  const [novoDesc, setNovoDesc] = useState(false);

  const recarregar = () => api.pagamentosCostura().then(setDados).catch(falhou("Não consegui carregar os pagamentos."));
  useEffect(() => { recarregar(); }, []);

  const todas = dados?.costureiras || [];
  const pagos = (dados?.pagos || []).filter((p) => !quem || p.costureira === quem);
  const atual = todas.find((x) => x.nome === quem);
  const aPagar = atual?.aPagar || [];
  const escolhidos = aPagar.filter((r) => marcados.has(r.pedido_id));
  const descontos = (atual?.descontos || []).filter((d) => !semDesconto.has(d.id));
  const bruto = soma(escolhidos), desc = soma(descontos), liquido = Math.round((bruto - desc) * 100) / 100;
  const aguardando = todas.filter((x) => !quem || x.nome === quem).flatMap((x) => x.aguardando);

  const escolher = (nome: string) => { setQuem(nome); setMarcados(new Set()); setSemDesconto(new Set()); };
  const alternar = (set: Set<string>, id: string) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); return n; };

  async function pagar() {
    if (liquido < 0) return dialog.avisar("Os descontos marcados passam do valor dos romaneios. Desmarque algum desconto: ele continua pendente.");
    const sim = await dialog.confirmar({
      titulo: `Registrar o pagamento de ${quem}?`,
      texto: `${escolhidos.length} romaneio(s) · bruto ${brl(bruto)} · descontos ${brl(desc)} · líquido ${brl(liquido)}.`,
      okLabel: "Registrar pagamento",
    });
    if (!sim) return;
    setPagando(true);
    try {
      const r = await api.pagarCostureira({ costureira: quem, romaneios: escolhidos.map((x) => x.pedido_id), descontos: descontos.map((x) => x.id), liquido });
      setMarcados(new Set()); setSemDesconto(new Set());
      await recarregar();
      await abrirPdf(api.comprovantePagamentoUrl(r.id), "comprovante.pdf").catch(falhou("O pagamento foi registrado, mas o comprovante não abriu. Ele está na aba Pagos."));
    } catch (e) {
      await recarregar();
      falhou("O pagamento não foi confirmado.")(e);
    } finally { setPagando(false); }
  }

  async function estornar(p: PagRegistro) {
    const motivo = await dialog.perguntar(`Motivo do estorno do pagamento de ${p.costureira} (${brl(p.liquido)})`);
    if (!motivo?.trim()) return;
    try { await api.estornarPagamento(p.id, motivo.trim()); } catch (e) { falhou("Não consegui estornar.")(e); }
    recarregar();
  }

  const recibo = () => abrirPdf(api.reciboSelecionadosUrl(quem, escolhidos.map((x) => x.pedido_id), descontos.map((x) => x.id)), "recibo-" + quem + ".pdf").catch(falhou("Não consegui abrir o recibo."));

  const linhaRom = (r: PagRomaneio, extra?: boolean) => (
    <>
      <td className="b">Nº {r.numero}</td>
      <td><ClienteNome c={r} /></td>
      {extra && <td>{r.costureira || "sem costureira"}</td>}
      <td>{br(r.data_saida)}</td>
    </>
  );

  return (
    <>
      <div className="tnv-tools">
        <label className="rm-inl"><span>Costureira</span>
          <select value={quem} onChange={(e) => escolher(e.target.value)}>
            <option value="">Todas</option>
            {[...new Set([...todas.map((x) => x.nome), ...(dados?.pagos || []).map((p) => p.costureira)])].filter(Boolean).map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
      </div>
      <div className="tnv-kstrip">
        {([["aguardando", "Aguardando retorno", aguardando.length], ["apagar", "A pagar", todas.filter((x) => !quem || x.nome === quem).reduce((t, x) => t + x.aPagar.length, 0)], ["pagos", "Pagos", pagos.filter((p) => !p.estornado_em).length]] as [Aba, string, number][]).map(([k, nome, n]) => (
          <button key={k} className={"tnv-ki" + (aba === k ? " on" : "")} onClick={() => setAba(k)}><span className="kn">{n}</span><span className="kl">{nome}</span></button>
        ))}
      </div>

      <div className="tnv-tblbox">
        <div className="tnv-scroll rm-grupos">
          {!dados ? <div className="tnv-vaz2">Carregando…</div> : aba === "aguardando" ? (
            !aguardando.length ? <div className="tnv-vaz2">— nenhum romaneio aguardando retorno</div> : (
              <table className="ds-rt rmt2">
                <thead><tr><th>Romaneio</th><th>Cliente</th><th>Costureira</th><th>Saída</th><th>Situação</th><th className="n">Peças</th><th className="n">Valor</th></tr></thead>
                <tbody>{aguardando.map((r) => (
                  <tr key={r.pedido_id}>{linhaRom(r, true)}
                    <td>{r.rev_status === "defeito" ? <span className="rm-sit late">Voltou com defeito</span> : <span className="rm-sit pend">Com a costureira</span>}</td>
                    <td className="n">{r.total_pecas}</td><td className="n b">{brl(r.total_valor)}</td>
                  </tr>
                ))}</tbody>
              </table>
            )
          ) : aba === "apagar" ? (
            !quem ? (
              !todas.some((x) => x.aPagar.length) ? <div className="tnv-vaz2">— nenhum romaneio a pagar</div> : (
                <table className="ds-rt rmt2">
                  <thead><tr><th>Costureira</th><th className="n">Romaneios</th><th className="n">Bruto</th><th className="n">Descontos pendentes</th><th style={{ width: 120 }} /></tr></thead>
                  <tbody>{todas.filter((x) => x.aPagar.length).map((x) => (
                    <tr key={x.nome}>
                      <td className="b">{x.nome}</td><td className="n">{x.aPagar.length}</td><td className="n b">{brl(soma(x.aPagar))}</td><td className="n">{brl(soma(x.descontos))}</td>
                      <td><button className="ds-btn ds-sm ds-pri" onClick={() => escolher(x.nome)}>Selecionar</button></td>
                    </tr>
                  ))}</tbody>
                </table>
              )
            ) : (
              <div className="rm-grp">
                {!aPagar.length ? <div className="tnv-vaz2">— nenhum romaneio a pagar para {quem}</div> : (
                  <table className="ds-rt rmt2">
                    <thead><tr>
                      <th style={{ width: 44 }}><input type="checkbox" aria-label="Marcar todos" title="Marcar todos" checked={escolhidos.length === aPagar.length} onChange={(e) => setMarcados(new Set(e.target.checked ? aPagar.map((r) => r.pedido_id) : []))} /></th>
                      <th>Romaneio</th><th>Cliente</th><th>Saída</th><th>Retorno</th><th className="n">Peças</th><th className="n">Valor</th>
                    </tr></thead>
                    <tbody>{aPagar.map((r) => (
                      <tr key={r.pedido_id}>
                        <td><input type="checkbox" aria-label={"Marcar romaneio " + r.numero} checked={marcados.has(r.pedido_id)} onChange={() => setMarcados((s) => alternar(s, r.pedido_id))} /></td>
                        {linhaRom(r)}<td>{br(r.data_retorno_real)}</td><td className="n">{r.total_pecas}</td><td className="n b">{brl(r.total_valor)}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                )}
                {!!atual?.descontos.length && (
                  <table className="ds-rt rmt2" style={{ marginTop: 8 }}>
                    <thead><tr><th style={{ width: 44 }} /><th>Desconto pendente</th><th>Data</th><th className="n">Valor</th></tr></thead>
                    <tbody>{atual.descontos.map((d) => (
                      <tr key={d.id}>
                        <td><input type="checkbox" aria-label={"Aplicar desconto " + (d.descricao || "")} checked={!semDesconto.has(d.id)} onChange={() => setSemDesconto((s) => alternar(s, d.id))} /></td>
                        <td className="b">{d.descricao || "Desconto"}</td><td>{br(d.data)}</td><td className="n b">− {brl(d.valor)}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                )}
                <div className="rm-desc-f" style={{ marginTop: 10 }}>
                  <button className="ds-btn ds-sm ds-sec" onClick={() => setNovoDesc(true)}>Lançar desconto</button>
                </div>
              </div>
            )
          ) : !pagos.length ? <div className="tnv-vaz2">— nenhum pagamento registrado</div> : (
            <table className="ds-rt rmt2">
              <thead><tr><th>Pago em</th><th>Costureira</th><th>Romaneios</th><th className="n">Bruto</th><th className="n">Descontos</th><th className="n">Líquido</th><th>Registrado por</th><th>Situação</th><th /></tr></thead>
              <tbody>{pagos.map((p) => (
                <tr key={p.id}>
                  <td>{br(p.data)}</td><td className="b">{p.costureira}</td><td>{p.itens.romaneios.map((r) => r.numero).join(", ")}</td>
                  <td className="n">{brl(p.bruto)}</td><td className="n">{brl(p.descontos)}</td><td className="n b">{brl(p.liquido)}</td><td>{p.usuario || "—"}</td>
                  <td>{p.estornado_em
                    ? <span className="rm-sit late" title={`${p.estornado_por || ""} · ${dthora(p.estornado_em)}`}>Estornado: {p.estorno_motivo}</span>
                    : <span className="rm-sit ok">Pago</span>}</td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <button className="ds-btn ds-sm ds-out" onClick={() => abrirPdf(api.comprovantePagamentoUrl(p.id), "comprovante.pdf").catch(falhou("Não consegui abrir o comprovante."))}>Comprovante</button>{" "}
                    {dados.admin && !p.estornado_em && <button className="ds-btn ds-sm ds-sec" onClick={() => estornar(p)}>Estornar</button>}
                  </td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </div>
      </div>

      {/* folga à direita: o botão flutuante de mensagens cobria o "Registrar pagamento" */}
      <div className="tnv-foot rm-avfoot" style={{ paddingRight: 76 }}>
        {aba === "apagar" && quem ? (
          <>
            <span className="rm-total">Bruto: <b>{brl(bruto)}</b></span>
            <span className="rm-total">Descontos: <b>{brl(escolhidos.length ? desc : 0)}</b></span>
            <span className="rm-total">Líquido: <b>{brl(escolhidos.length ? liquido : 0)}</b></span>
            <span className="sp" />
            <button className="ds-btn ds-out" disabled={!escolhidos.length || liquido <= 0} onClick={recibo}>Recibo (Pix)</button>
            <button className="ds-btn ds-pri" disabled={!escolhidos.length || pagando} onClick={pagar}>{pagando ? "Registrando…" : "Registrar pagamento"}</button>
          </>
        ) : <span>Só entra em “A pagar” o romaneio que a costureira já devolveu.</span>}
      </div>
      {novoDesc && <NovoDesconto pessoa={quem} onFechar={() => setNovoDesc(false)} onFeito={() => { setNovoDesc(false); recarregar(); }} />}
    </>
  );
}

function NovoDesconto({ pessoa, onFechar, onFeito }: { pessoa: string; onFechar: () => void; onFeito: () => void }) {
  const [fixos, setFixos] = useState<{ nome: string; valor: number }[]>([]);
  const [desc, setDesc] = useState("");
  const [valor, setValor] = useState(0);
  const [salvando, setSalvando] = useState(false);
  useEffect(() => { api.listarDescontosFixos().then(setFixos).catch(() => {}); }, []);
  async function lancar() {
    if (valor <= 0 || !desc.trim()) { dialog.avisar("Informe a descrição e um valor maior que zero."); return; }
    setSalvando(true);
    try { await api.lancarDesconto({ pessoa, tipo: "costura", descricao: desc.trim(), valor }); onFeito(); }
    catch (e) { falhou("Não consegui lançar o desconto.")(e); } finally { setSalvando(false); }
  }
  return (
    <Janela titulo="Lançar desconto" sub={pessoa} onFechar={onFechar} onSalvar={lancar} salvando={salvando} okLabel="Lançar">
      <div className="rm-campos rm-c1">
        <Campo label="Desconto fixo (opcional)">
          <select value="" onChange={(e) => { const f = fixos.find((x) => x.nome === e.target.value); if (f) { setDesc(f.nome); setValor(f.valor); } }}>
            <option value="">— escolher um desconto fixo ou preencher abaixo —</option>
            {fixos.map((f) => <option key={f.nome} value={f.nome}>{f.nome} ({brl(f.valor)})</option>)}
          </select>
        </Campo>
        <Campo label="Descrição"><input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Motivo" /></Campo>
        <Campo label="Valor"><input type="number" min={0} step="0.01" value={valor || ""} onChange={(e) => setValor(Number(e.target.value))} /></Campo>
      </div>
    </Janela>
  );
}
