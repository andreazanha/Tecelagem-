// SAÍDA DE ESTOQUE na mesma janela da entrada. Quem não é administrador só bipa; o administrador bipa ou digita
// e pode desfazer. O servidor confere tudo de novo (etiqueta, saldo livre e permissão).
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { dialog } from "../ds/dialog";
import { getUser } from "../auth";
import { normalizarLeitura, ehEtiquetaUnica, ehLeituraCompleta, CODIGO_TESTE } from "../etiquetaKit";

const MOTIVOS = ["Venda avulsa", "Brinde", "Defeito", "Perda", "Acerto de contagem", "Outro"];
type Lida = { codigo: string; modelo: string; cor: string; tamanho: string };
type Saldo = { ref: string; nome: string; cor: string; tamanho: string; medida: string; livre: number };
type Recente = Awaited<ReturnType<typeof api.estoqueSaidaRecentes>>["itens"][number];
const chaveDe = (s: Saldo) => `${s.ref}|${s.cor}|${s.tamanho}`;
const dataBr = (s: string) => { const m = String(s || "").match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}:\d{2})/); return m ? `${m[3]}/${m[2]} ${m[4]}` : s; };

export function SaidaEstoque({ onFechar }: { onFechar: () => void }) {
  const admin = !!getUser()?.admin;
  const [leitura, setLeitura] = useState("");
  const [lidas, setLidas] = useState<Lida[]>([]);
  const [aviso, setAviso] = useState<{ ok: boolean; msg: string } | null>(null);
  const [motivo, setMotivo] = useState("");
  const [obs, setObs] = useState("");
  const [busca, setBusca] = useState("");
  const [saldos, setSaldos] = useState<Saldo[] | null>(null);
  const [qtds, setQtds] = useState<Record<string, number>>({});
  const [digitando, setDigitando] = useState(false);
  const [recentes, setRecentes] = useState<Recente[]>([]);
  const [salvando, setSalvando] = useState(false);
  const campo = useRef<HTMLInputElement>(null);
  const jaLidas = useRef(new Set<string>());

  const carregarRecentes = () => api.estoqueSaidaRecentes().then((r) => setRecentes(r.itens)).catch(() => {});
  const carregarSaldos = () => api.estoqueBaixaLista().then((r) => setSaldos(r.itens.filter((i) => i.livre > 0))).catch((e) => setAviso({ ok: false, msg: (e as Error).message }));
  useEffect(() => { carregarRecentes(); }, []);
  useEffect(() => { if (digitando && saldos == null) carregarSaldos(); }, [digitando, saldos]);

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
  const digitadas = (saldos || []).filter((s) => (qtds[chaveDe(s)] || 0) > 0);
  const total = lidas.length + digitadas.reduce((n, s) => n + qtds[chaveDe(s)], 0);
  const termo = busca.trim().toLowerCase();
  const filtrados = (saldos || []).filter((s) => !termo ? (qtds[chaveDe(s)] || 0) > 0 : `${s.nome} ${s.ref} ${s.cor} ${s.medida}`.toLowerCase().includes(termo)).slice(0, 80);

  async function darSaida() {
    if (!motivo) return setAviso({ ok: false, msg: "Escolha o motivo antes de dar saída." });
    if (!(await dialog.confirmar({ titulo: "Dar saída?", texto: `Vão sair ${total} item(ns) do estoque. Motivo: ${motivo}.`, okLabel: "Dar saída" }))) return;
    setSalvando(true);
    try {
      const r = await api.estoqueSaidaDar({
        etiquetas: lidas.map((l) => l.codigo),
        manual: digitadas.map((s) => ({ ref: s.ref, cor: s.cor, tamanho: s.tamanho, nome: s.nome, qtd: qtds[chaveDe(s)] })),
        motivo: obs.trim() ? `${motivo}: ${obs.trim()}` : motivo,
      });
      if (!r.ok) return setAviso({ ok: false, msg: r.msg || "Não foi possível dar saída." });
      setLidas([]); setQtds({}); setObs(""); jaLidas.current = new Set(); setSaldos(null);
      setAviso({ ok: true, msg: `Saída ${r.numero || ""} registrada.` });
      carregarRecentes();
    } catch (e) { setAviso({ ok: false, msg: (e as Error).message }); }
    finally { setSalvando(false); }
  }

  async function desfazer(r: Recente, confirmar = false) {
    if (!confirmar && !(await dialog.confirmar({ titulo: "Desfazer saída?", texto: `${r.modelo} ${r.cor.toUpperCase()}${r.codigo ? " (" + r.codigo + ")" : ""} volta para o estoque.`, okLabel: "Desfazer" }))) return;
    try {
      const x = await api.estoqueSaidaDesfazer({ id: r.id, confirmar });
      if (x.ok) { setAviso({ ok: true, msg: "Saída desfeita." }); setSaldos(null); return carregarRecentes(); }
      if (x.error === "confirmar" && (await dialog.confirmar({ titulo: "Atenção: falta mexer no Syntech", texto: x.msg || "", okLabel: "Já vi, desfazer", perigo: true }))) return desfazer(r, true);
      if (x.error !== "confirmar") setAviso({ ok: false, msg: x.msg || "Não foi possível desfazer." });
    } catch (e) { setAviso({ ok: false, msg: (e as Error).message }); }
  }

  const COLS = "112px minmax(150px,2fr) minmax(90px,1fr) 60px minmax(110px,1.3fr) minmax(150px,1.6fr) 90px";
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
          {admin && <button className={"ds-btn ds-sm " + (digitando ? "ds-pri" : "ds-out")} onClick={() => setDigitando(!digitando)}>Digitar quantidade</button>}
        </div>

        <div className="sd-corpo">
          {admin && digitando && (
            <>
              <div className="ds-seclab">Digitar (só administrador)</div>
              <input className="sd-busca" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar modelo, código ou cor" />
              {saldos == null ? <div className="rp-empty">Carregando o estoque…</div>
                : filtrados.length === 0 ? <div className="rp-empty">{termo ? "Nenhuma peça com saldo livre." : "Busque a peça para digitar a quantidade."}</div>
                : <div className="ds-table">{filtrados.map((s, i) => (
                    <div key={chaveDe(s)} className={"ds-row sd-linha" + (i % 2 ? " ds-alt" : "")}>
                      <span><b>{s.nome}</b> <small>{s.ref}</small></span><span>{s.cor}</span><span>{s.medida || s.tamanho}</span><span className="sd-livre">tem {s.livre}</span>
                      <input inputMode="numeric" aria-label={`Quantidade de ${s.nome} ${s.cor}`} value={qtds[chaveDe(s)] || ""}
                        onChange={(e) => setQtds((q) => ({ ...q, [chaveDe(s)]: Math.min(s.livre, Number(e.target.value.replace(/\D/g, "")) || 0) }))} />
                    </div>))}</div>}
            </>
          )}

          <div className="ds-seclab">Vão sair · {total}</div>
          {total === 0 ? <div className="rp-empty">Bipe as etiquetas das peças que vão sair.</div> : (
            <div className="ds-table">
              {lidas.map((l, i) => (
                <div key={l.codigo} className={"ds-row sd-linha ds-run" + (i % 2 ? " ds-alt" : "")}>
                  <span><b>{l.modelo}</b> <small>{l.codigo}</small></span><span>{l.cor.toUpperCase()}</span><span>{l.tamanho}</span><span className="sd-livre">1</span>
                  <button className="ds-btn ds-sm ds-sec" onClick={() => tirar(l.codigo)}>Tirar</button>
                </div>))}
              {digitadas.map((s) => (
                <div key={"d" + chaveDe(s)} className="ds-row sd-linha ds-run">
                  <span><b>{s.nome}</b> <small>digitada</small></span><span>{s.cor}</span><span>{s.medida || s.tamanho}</span><span className="sd-livre">{qtds[chaveDe(s)]}</span>
                  <button className="ds-btn ds-sm ds-sec" onClick={() => setQtds((q) => ({ ...q, [chaveDe(s)]: 0 }))}>Tirar</button>
                </div>))}
            </div>
          )}

          <div className="ds-seclab">Últimas saídas</div>
          {recentes.length === 0 ? <div className="rp-empty">Nenhuma saída ainda.</div> : (
            <div className="ds-table sd-rec">
              <div className="ds-colh ds-dt-row ds-h" style={{ gridTemplateColumns: COLS }}><span>Quando</span><span>Peça</span><span>Cor</span><span>Pçs</span><span>Motivo</span><span>Situação</span><span /></div>
              {recentes.map((r, i) => (
                <div key={r.id} className={"ds-row ds-dt-row ds-b" + (i % 2 ? " ds-alt" : "")} style={{ gridTemplateColumns: COLS }}>
                  <span>{dataBr(r.quando)}<small>{r.por}</small></span>
                  <span><b>{r.modelo}</b><small>{r.codigo || "digitada"}</small></span>
                  <span>{r.cor.toUpperCase()}</span><span>{r.pecas}</span><span>{r.motivo}</span><span>{r.situacao}</span>
                  <span>{admin && !r.desfeita && <button className="ds-btn ds-sm ds-sec" onClick={() => desfazer(r)}>Desfazer</button>}</span>
                </div>))}
            </div>
          )}
        </div>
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
