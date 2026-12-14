// SAÍDA DE ESTOQUE na mesma janela da entrada. Quem não é administrador só bipa; o administrador bipa ou digita na
// MESMA grade da entrada (modelos · cor × tamanho · resumo) e pode desfazer. O servidor confere tudo de novo.
import { escrita } from "../../../src/escrita";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { api, type ReposicaoProduto } from "../api";
import { dialog } from "../ds/dialog";
import { getUser } from "../auth";
import { normalizarLeitura, ehEtiquetaUnica, ehLeituraCompleta, CODIGO_TESTE } from "../etiquetaKit";

const MOTIVOS = ["Venda avulsa", "Brinde", "Defeito", "Perda", "Acerto de contagem", "Outro"];
type Lida = { codigo: string; modelo: string; cor: string; tamanho: string };
type Saldo = { ref: string; nome: string; cor: string; tamanho: string; medida: string; livre: number };
type Recente = Awaited<ReturnType<typeof api.estoqueSaidaRecentes>>["itens"][number];
// peça (ou kit) digitada: da grade ou da busca por código
type Digitada = { ref: string; cor: string; tamanho: string; nome: string; rotulo: string; qtd: number; max: number };
type Vista = "grade" | "busca" | "recentes";
const nomeDe = (i: { titulo: string; medidas: string }) => `${i.titulo} ${i.medidas}`.trim();
const soInt = (v: string) => Math.max(0, Math.trunc(Number(String(v).replace(/[^\d]/g, "")) || 0));
// Enter na grade vai para a próxima casa
function proxima(e: KeyboardEvent<HTMLInputElement>) {
  if (e.key !== "Enter") return;
  e.preventDefault();
  const casas = [...document.querySelectorAll<HTMLInputElement>("input[data-sdq]:not(:disabled)")];
  casas[casas.indexOf(e.currentTarget) + 1]?.focus();
}
const dataBr = (s: string) => { const m = String(s || "").match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}:\d{2})/); return m ? `${m[3]}/${m[2]} ${m[4]}` : s; };

export function SaidaEstoque({ onFechar, produtos, categorias }: { onFechar: () => void; produtos: ReposicaoProduto[]; categorias: string[] }) {
  const admin = !!getUser()?.admin;
  const [leitura, setLeitura] = useState("");
  const [lidas, setLidas] = useState<Lida[]>([]);
  const [aviso, setAviso] = useState<{ ok: boolean; msg: string } | null>(null);
  const [motivo, setMotivo] = useState("");
  const [obs, setObs] = useState("");
  const [vista, setVista] = useState<Vista>("grade");
  const [categoria, setCategoria] = useState(categorias[0] || "");
  const [filtro, setFiltro] = useState("");
  const [modeloRef, setModeloRef] = useState("");
  const [livres, setLivres] = useState<Record<string, number>>({});
  const [versao, setVersao] = useState(0); // sobe a cada saída/desfazer para reler o que há livre
  const [busca, setBusca] = useState("");
  const [saldos, setSaldos] = useState<Saldo[] | null>(null);
  const [digitadas, setDigitadas] = useState<Record<string, Digitada>>({});
  const [recentes, setRecentes] = useState<Recente[]>([]);
  const [salvando, setSalvando] = useState(false);
  const campo = useRef<HTMLInputElement>(null);
  const jaLidas = useRef(new Set<string>());

  const carregarRecentes = () => api.estoqueSaidaRecentes().then((r) => setRecentes(r.itens)).catch(() => {});
  useEffect(() => { carregarRecentes(); }, []);
  useEffect(() => {
    if (vista === "busca" && saldos == null) api.estoqueBaixaLista().then((r) => setSaldos(r.itens.filter((i) => i.livre > 0))).catch((e) => setAviso({ ok: false, msg: (e as Error).message }));
  }, [vista, saldos]);

  const modelos = useMemo(() => {
    const q = filtro.trim().toLowerCase();
    return produtos.filter((p) => (!categoria || p.categoria === categoria) && (!q || p.nome.toLowerCase().includes(q) || p.ref.toLowerCase().includes(q)))
      .sort((a, b) => a.nome.localeCompare(b.nome, "pt"));
  }, [produtos, categoria, filtro]);
  const modelo = modelos.find((p) => p.ref === modeloRef) || modelos[0] || null;
  const colunas = useMemo(() => {
    const m = new Map<string, { sku: string; codigo: string; titulo: string; medidas: string }>();
    for (const cor of modelo?.cores || []) for (const it of cor.itens) if (!m.has(`${it.sku}|${it.codigo}`)) m.set(`${it.sku}|${it.codigo}`, it);
    return [...m.values()];
  }, [modelo]);
  const chaveCasa = (sku: string, codigo: string, cor: string) => `${sku}|${codigo}|${cor}`;
  // quanto há livre em cada casa do modelo aberto
  useEffect(() => {
    if (!admin || !modelo) return;
    const casas = modelo.cores.flatMap((c) => c.itens.map((i) => ({ ref: i.sku, cor: c.nome, tamanho: i.codigo })));
    if (!casas.length) return;
    let vale = true;
    api.estoqueSaidaDisponivel(casas).then((r) => { if (vale) setLivres((l) => ({ ...l, ...Object.fromEntries(casas.map((c, i) => [chaveCasa(c.ref, c.tamanho, c.cor), r.livres[i] || 0])) })); })
      .catch((e) => { if (vale) setAviso({ ok: false, msg: (e as Error).message }); });
    return () => { vale = false; };
  }, [modelo?.ref, versao, admin]); // eslint-disable-line react-hooks/exhaustive-deps

  async function ler(texto: string = leitura) {
    const cod = normalizarLeitura(texto); setLeitura("");
    campo.current?.focus();
    if (!cod) return;
    if (cod === CODIGO_TESTE) return setAviso({ ok: true, msg: "Leitor funcionando. A etiqueta de teste não sai." });
    if (!ehEtiquetaUnica(cod)) return setAviso({ ok: false, msg: `${cod}: isso não é uma etiqueta de estoque.` });
    if (jaLidas.current.has(cod)) return setAviso({ ok: false, msg: `${cod} já está na lista.` });
    jaLidas.current.add(cod);
    try {
      const r = await api.estoqueSaidaEtiqueta(cod);
      if (!r.ok) { jaLidas.current.delete(cod); return setAviso({ ok: false, msg: r.msg || "Etiqueta recusada." }); }
      setLidas((l) => [{ codigo: r.codigo!, modelo: r.modelo!, cor: r.cor!, tamanho: r.tamanho || "" }, ...l]);
      setAviso({ ok: true, msg: `${r.codigo} · ${r.modelo} ${String(r.cor).toUpperCase()}` });
    } catch (e) { jaLidas.current.delete(cod); setAviso({ ok: false, msg: (e as Error).message }); }
  }
  // leitor que não termina com Enter: confere sozinho quando o código está completo
  useEffect(() => {
    if (!ehLeituraCompleta(leitura)) return;
    const t = window.setTimeout(() => ler(leitura), 400);
    return () => window.clearTimeout(t);
  }, [leitura]);

  const tirar = (cod: string) => { jaLidas.current.delete(cod); setLidas((l) => l.filter((x) => x.codigo !== cod)); };
  const digitar = (k: string, d: Omit<Digitada, "qtd">, v: string) => setDigitadas((l) => {
    const qtd = Math.min(d.max, soInt(v));
    const novo = { ...l };
    if (qtd > 0) novo[k] = { ...d, qtd }; else delete novo[k];
    return novo;
  });
  const linhas = Object.entries(digitadas);
  const total = lidas.length + linhas.reduce((n, [, d]) => n + d.qtd, 0);
  const doModelo = (ref: string) => linhas.reduce((n, [k, d]) => n + (k.startsWith(ref + "#") ? d.qtd : 0), 0);
  const termo = busca.trim().toLowerCase();
  const achados = (saldos || []).filter((s) => termo && `${s.nome} ${s.ref} ${s.cor} ${s.medida}`.toLowerCase().includes(termo)).slice(0, 80);

  async function darSaida() {
    if (!motivo) return setAviso({ ok: false, msg: "Escolha o motivo antes de dar saída." });
    if (!(await dialog.confirmar({ titulo: "Dar saída?", texto: `Vão sair ${total} item(ns) do estoque. Motivo: ${motivo}.`, okLabel: "Dar saída" }))) return;
    setSalvando(true);
    try {
      const r = await api.estoqueSaidaDar({
        etiquetas: lidas.map((l) => l.codigo),
        manual: linhas.map(([, d]) => ({ ref: d.ref, cor: d.cor, tamanho: d.tamanho, nome: d.nome, qtd: d.qtd })),
        motivo: obs.trim() ? `${motivo}: ${obs.trim()}` : motivo,
      });
      if (!r.ok) return setAviso({ ok: false, msg: r.msg || "Não foi possível dar saída." });
      setLidas([]); setDigitadas({}); setObs(""); jaLidas.current = new Set(); setSaldos(null); setVersao((v) => v + 1);
      setAviso({ ok: true, msg: `Saída ${r.numero || ""} registrada.` });
      carregarRecentes();
    } catch (e) { setAviso({ ok: false, msg: (e as Error).message }); }
    finally { setSalvando(false); }
  }

  async function desfazer(r: Recente, confirmar = false) {
    if (!confirmar && !(await dialog.confirmar({ titulo: "Desfazer saída?", texto: `${r.modelo} ${r.cor.toUpperCase()}${r.codigo ? " (" + r.codigo + ")" : ""} volta para o estoque.`, okLabel: "Desfazer" }))) return;
    try {
      const x = await api.estoqueSaidaDesfazer({ id: r.id, confirmar });
      if (x.ok) { setAviso({ ok: true, msg: "Saída desfeita." }); setSaldos(null); setVersao((v) => v + 1); return carregarRecentes(); }
      if (x.error === "confirmar" && (await dialog.confirmar({ titulo: "Atenção: falta mexer no Syntech", texto: x.msg || "", okLabel: "Já vi, desfazer", perigo: true }))) return desfazer(r, true);
      if (x.error !== "confirmar") setAviso({ ok: false, msg: x.msg || "Não foi possível desfazer." });
    } catch (e) { setAviso({ ok: false, msg: (e as Error).message }); }
  }

  const COLS = "112px minmax(150px,2fr) minmax(90px,1fr) 60px minmax(110px,1.3fr) minmax(150px,1.6fr) 90px";
  const historico = (
    <>
      <div className="ds-seclab">Últimas saídas</div>
      {recentes.length === 0 ? <div className="rp-empty">Nenhuma saída ainda.</div> : (
        <div className="ds-table sd-rec">
          <div className="ds-colh ds-dt-row ds-h" style={{ gridTemplateColumns: COLS }}><span>Quando</span><span>Peça</span><span>Cor</span><span>Pçs</span><span>Motivo</span><span>Situação</span><span /></div>
          {recentes.map((r, i) => (
            <div key={r.id} className={"ds-row ds-dt-row ds-b" + (i % 2 ? " ds-alt" : "")} style={{ gridTemplateColumns: COLS }}>
              <span>{dataBr(r.quando)}<small>{r.por}</small></span>
              <span><b>{escrita(r.modelo)}</b><small>{r.codigo || "digitada"}</small></span>
              <span>{r.cor.toUpperCase()}</span><span>{r.pecas}</span><span>{r.motivo}</span><span>{r.situacao}</span>
              <span>{admin && !r.desfeita && <button className="ds-btn ds-sm ds-sec" onClick={() => desfazer(r)}>Desfazer</button>}</span>
            </div>))}
        </div>
      )}
    </>
  );

  // o que vai sair (etiquetas bipadas e digitadas): o mesmo resumo nas duas telas
  const resumo = total === 0
    ? <div className="rp-empty">{admin ? "Bipe as etiquetas ou digite na grade." : "Bipe as etiquetas das peças que vão sair."}</div>
    : (
      <>
        {lidas.map((l) => (
          <div key={l.codigo} className="rp-si">
            <span className="nm">{escrita(l.modelo)} <span className="tm">· {l.cor.toUpperCase()} · {l.codigo}</span></span><b>1</b>
            <button className="rx" title="Tirar" onClick={() => tirar(l.codigo)}>✕</button>
          </div>))}
        {linhas.map(([k, d]) => (
          <div key={k} className="rp-si">
            <span className="nm">{escrita(d.nome)} <span className="tm">· {escrita(d.cor)} · {escrita(d.rotulo)}</span></span>
            <input inputMode="numeric" aria-label={`Quantidade de ${d.nome} ${d.cor}`} value={d.qtd} onFocus={(e) => e.currentTarget.select()} onChange={(e) => digitar(k, d, e.target.value)} />
            <button className="rx" title="Tirar" onClick={() => digitar(k, d, "0")}>✕</button>
          </div>))}
      </>
    );

  return (
    <>
      <div className="ds-win-body" style={{ padding: 0, overflow: "hidden", display: "flex", flexDirection: "column" }}>
        <div className="rp-bip">
          <label htmlFor="sd-leitor">Bipar etiqueta</label>
          <input id="sd-leitor" ref={campo} autoFocus autoComplete="off" value={leitura} placeholder="Passe o leitor aqui"
            onChange={(e) => setLeitura(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" || (e.key === "Tab" && leitura.trim())) { e.preventDefault(); ler(); } }} />
          <span className={"rp-bipmsg" + (aviso ? (aviso.ok ? " ok" : " erro") : "")} role="status">{aviso ? aviso.msg : "Cada etiqueta tira 1 e só sai uma vez."}</span>
        </div>
        <div className="sd-motivo">
          <label>Motivo <select value={motivo} onChange={(e) => setMotivo(e.target.value)}><option value="">Escolha…</option>{MOTIVOS.map((m) => <option key={m}>{m}</option>)}</select></label>
          <input value={obs} maxLength={150} onChange={(e) => setObs(e.target.value)} placeholder="Observação (opcional)" />
          {admin && <>
            <button className={"ds-btn ds-sm " + (vista === "busca" ? "ds-pri" : "ds-out")} onClick={() => setVista(vista === "busca" ? "grade" : "busca")}>Buscar por código</button>
            <button className={"ds-btn ds-sm " + (vista === "recentes" ? "ds-pri" : "ds-out")} onClick={() => setVista(vista === "recentes" ? "grade" : "recentes")}>Últimas saídas</button>
          </>}
        </div>

        {!admin ? (
          <div className="sd-corpo">
            <div className="ds-seclab">Vão sair · {total}</div>
            {resumo}
            {historico}
          </div>
        ) : vista === "recentes" ? <div className="sd-corpo">{historico}</div> : (
          <div className="rp-op rp-fill sd-grade">
            <div className="rp-col">
              <div className="rp-ch">Modelos</div>
              <div className="rp-lf">
                <select aria-label="Categoria" value={categoria} onChange={(e) => setCategoria(e.target.value)}>{categorias.map((c) => <option key={c} value={c}>{escrita(c)}</option>)}</select>
                <input value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder="Buscar modelo ou código" />
              </div>
              <div className="rp-body">
                {modelos.length === 0 ? <div className="rp-empty">Nenhum modelo com esses filtros.</div>
                  : modelos.map((p) => { const n = doModelo(p.ref); return (
                    <div key={p.ref} className={"rp-mrow" + (modelo?.ref === p.ref ? " on" : "")} onClick={() => { setModeloRef(p.ref); setVista("grade"); }}>
                      {escrita(p.nome)}<span className="sp" /><span className={"rp-mb" + (n ? " has" : "")}>{n}</span>
                    </div>); })}
              </div>
            </div>

            <div className="rp-col mid">
              <div className="rp-ch">{vista === "busca" ? "Buscar por código (peças fora da grade)" : `Saída | ${escrita(modelo?.nome) || "—"}`}</div>
              <div className="rp-body">
                {vista === "busca" ? (
                  <div className="sd-pad">
                    <input className="sd-busca" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Modelo, código ou cor" />
                    {saldos == null ? <div className="rp-empty">Carregando o estoque…</div>
                      : achados.length === 0 ? <div className="rp-empty">{termo ? "Nenhuma peça com saldo livre." : "Digite para procurar a peça."}</div>
                      : <div className="ds-table">{achados.map((s, i) => { const k = `busca#${s.ref}|${s.cor}|${s.tamanho}`; return (
                        <div key={k} className={"ds-row sd-linha" + (i % 2 ? " ds-alt" : "")}>
                          <span><b>{s.nome}</b> <small>{s.ref}</small></span><span>{escrita(s.cor)}</span><span>{s.medida || s.tamanho}</span><span className="sd-livre">tem {s.livre}</span>
                          <input inputMode="numeric" aria-label={`Quantidade de ${s.nome} ${s.cor}`} value={digitadas[k]?.qtd || ""}
                            onChange={(e) => digitar(k, { ref: s.ref, cor: s.cor, tamanho: s.tamanho, nome: s.nome, rotulo: s.medida || s.tamanho, max: s.livre }, e.target.value)} />
                        </div>); })}</div>}
                  </div>
                ) : !modelo ? <div className="rp-empty">Selecione um modelo à esquerda.</div> : (
                  <table className="rp-grid">
                    <thead><tr><th className="corh">Cor</th>{colunas.map((c) => <th key={c.sku + c.codigo}>{c.titulo}<br /><span style={{ fontWeight: 400, textTransform: "none" }}>{c.medidas}</span></th>)}</tr></thead>
                    <tbody>{modelo.cores.map((cor) => (
                      <tr key={cor.nome}><td className="cor">{escrita(cor.nome)}</td>
                        {colunas.map((c) => {
                          const it = cor.itens.find((x) => x.sku === c.sku && x.codigo === c.codigo);
                          if (!it) return <td key={c.sku + c.codigo} className="block" />;
                          const tem = livres[chaveCasa(it.sku, it.codigo, cor.nome)];
                          const k = `${modelo.ref}#${chaveCasa(it.sku, it.codigo, cor.nome)}`;
                          return (
                            <td key={c.sku + c.codigo} className="cell">
                              <input data-sdq inputMode="numeric" disabled={!tem} aria-label={`${nomeDe(it)} ${cor.nome}`} className={digitadas[k] ? "has" : ""} value={digitadas[k]?.qtd || ""} placeholder="0"
                                onFocus={(e) => e.currentTarget.select()} onKeyDown={proxima}
                                onChange={(e) => digitar(k, { ref: it.sku, cor: cor.nome, tamanho: it.codigo, nome: modelo.nome, rotulo: nomeDe(it), max: tem || 0 }, e.target.value)} />
                              <span className="sd-tem">{tem == null ? "…" : `tem ${tem}`}</span>
                            </td>);
                        })}
                      </tr>))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>

            <div className="rp-col">
              <div className="rp-ch">Vão sair · {total}</div>
              <div className="rp-body rp-sum">{resumo}</div>
            </div>
          </div>
        )}
      </div>
      <div className="ds-win-foot">
        <span className="rp-tt">Para sair <b>{total}</b></span>
        <span className="ds-sp" />
        <button className="ds-btn ds-sm ds-out" disabled={salvando} onClick={onFechar}>Fechar</button>
        <button className="ds-btn ds-sm ds-pri" disabled={salvando || total === 0} onClick={darSaida}>{salvando ? "Registrando…" : "Dar saída"}</button>
      </div>
    </>
  );
}
