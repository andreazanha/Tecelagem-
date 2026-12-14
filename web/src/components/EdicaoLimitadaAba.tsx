import { escrita } from "../../../src/escrita";
import { useEffect, useMemo, useState } from "react";
import { api, type ModeloED } from "../api";
import { dialog } from "../ds/dialog";

// EDIÇÃO LIMITADA — aba própria da Gestão de Catálogos (só Master). Mostra SÓ os códigos ED que vêm do Syntech (separados dos
// produtos comuns: ED1012 não se mistura com o 1012). O Master decide quando cada modelo entra no catálogo; ED novo fica escondido.
type Sit = ModeloED["estado"];
const ROTULO: Record<Sit, string> = { aguardando: "Aguardando você decidir", programado: "Programado", publicado: "No catálogo", retirado: "Fora do catálogo" };
const COR: Record<Sit, string> = { aguardando: "var(--orange,#B45309)", programado: "var(--blue,#1D4ED8)", publicado: "var(--green,#15803D)", retirado: "var(--muted,#6B7686)" };

const Syn = () => (
  <span className="ds-src" title="Vem do Syntech (somente leitura)" aria-label="Vem do Syntech"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"><ellipse cx="12" cy="5" rx="8" ry="3" /><path d="M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" /></svg></span>
);
const quando = (utc: string) => new Date(utc.replace(" ", "T") + "Z").toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(",", " às");
const hojeBR = () => new Date(Date.now() + 86400000).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

export default function EdicaoLimitadaAba({ aoMudar }: { aoMudar: () => void }) {
  const [itens, setItens] = useState<ModeloED[] | null>(null);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<"" | Sit>("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [janela, setJanela] = useState<ModeloED[] | null>(null);
  const [opcao, setOpcao] = useState<"publicar" | "programar" | "aguardar">("programar");
  const [data, setData] = useState(hojeBR());
  const [hora, setHora] = useState("08:00");
  const [ocupado, setOcupado] = useState(false);
  const [descGeral, setDescGeral] = useState(0);
  const [descLote, setDescLote] = useState("");
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const alternar = (k: string) => setAbertos((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });

  const carregar = () => api.catalogoED().then((r) => { setItens(r.itens); setDescGeral(r.desconto_geral || 0); setErro(""); setSel(new Set()); }).catch((e) => setErro((e as Error).message || "Não consegui carregar."));
  useEffect(() => { carregar(); }, []);

  const q = busca.trim().toLowerCase();
  const linhas = useMemo(() => (itens || []).filter((m) => (!filtro || m.estado === filtro) && (!q || m.nome.toLowerCase().includes(q) || m.refs.some((r) => r.toLowerCase().includes(q)))), [itens, filtro, q]);
  const selec = linhas.filter((m) => sel.has(m.modelo));
  const conta = (s: Sit) => (itens || []).filter((m) => m.estado === s).length;
  const todos = linhas.length > 0 && linhas.every((m) => sel.has(m.modelo));
  const toggle = (k: string) => setSel((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const titulo = (m: ModeloED) => `ED${m.modelo} · ${escrita(m.nome) || "(sem nome)"}`;

  async function mudarDesconto(lista: ModeloED[], valor: string) {
    const v = valor.trim();
    if (!lista.length) return;
    if (v !== "" && !(Number(v.replace(",", ".")) >= 0 && Number(v.replace(",", ".")) <= 90)) { dialog.erro("Desconto", "Informe um número de 0 a 90 (ou deixe em branco para valer o desconto geral)."); return; }
    setOcupado(true);
    try { await api.catalogoEDDesconto({ modelos: lista.map((m) => m.modelo), pct: v === "" ? null : v }); await carregar(); aoMudar(); }
    catch (e) { dialog.erro("Desconto", (e as Error).message || "Não consegui salvar."); }
    finally { setOcupado(false); }
  }
  async function agir(lista: ModeloED[], acao: "publicar" | "programar" | "aguardar" | "retirar") {
    if (!lista.length) return;
    if (acao === "retirar" && !(await dialog.confirmar({ titulo: lista.length === 1 ? `Tirar ${titulo(lista[0])} do catálogo?` : `Tirar ${lista.length} modelos do catálogo?`, texto: "Deixa de aparecer para representantes e clientes. Nada muda no Syntech.", okLabel: "Tirar do catálogo", perigo: true }))) return;
    setOcupado(true);
    try {
      await api.catalogoEDAcao({ modelos: lista.map((m) => m.modelo), acao, ...(acao === "programar" ? { data, hora } : {}) });
      setJanela(null); await carregar(); aoMudar();
    } catch (e) { dialog.erro("Edição Limitada", (e as Error).message || "Não consegui salvar."); }
    finally { setOcupado(false); }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      <div className="tnv-tools">
        <label className="tnv-search"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar modelo ou código ED…" /></label>
        <span className="gc-seg">
          {([["", "Todos", (itens || []).length], ["aguardando", "Aguardando", conta("aguardando")], ["programado", "Programados", conta("programado")], ["publicado", "No catálogo", conta("publicado")], ["retirado", "Fora do catálogo", conta("retirado")]] as const).map(([k, nm, n]) => (
            <button key={k} type="button" className={filtro === k ? "on" : ""} onClick={() => { setFiltro(k); setSel(new Set()); }}>{nm}<b>{itens ? n : "…"}</b></button>
          ))}
        </span>
        <span style={{ flex: 1 }} />
        <span style={{ fontSize: 12, color: "var(--muted)" }}>Só códigos ED do Syntech<Syn /> · ED novo fica escondido até você decidir</span>
      </div>

      <div className="tnv-tblbox" style={{ flex: 1, minHeight: 0 }}>
        <div className="tnv-scroll">
          {erro ? <div className="tnv-vaz2">{erro}</div> : !itens ? <div className="tnv-vaz2">Carregando…</div> : linhas.length === 0 ? <div className="tnv-vaz2">— nenhum produto de Edição Limitada neste filtro</div> : (
            <table className="rj-tb" style={{ minWidth: 1180 }}>
              <thead><tr>
                <th style={{ width: 40 }}><span className={"tnv-ck" + (todos ? " on" : "")} onClick={() => setSel(todos ? new Set() : new Set(linhas.map((m) => m.modelo)))} /></th>
                <th style={{ width: 90 }}>Ref.</th><th>Modelo<Syn /></th><th className="r" style={{ width: 60 }}>Var.</th><th className="r" style={{ width: 110 }}>Desconto %</th><th className="r" style={{ width: 100 }}>Tamanhos<Syn /></th><th className="r" style={{ width: 100 }}>Estoque<Syn /></th><th className="r" style={{ width: 100 }}>Reservado</th><th style={{ width: 100 }}>Foto própria</th><th style={{ width: 250 }}>Situação no catálogo</th><th style={{ width: 130 }}>Quem decidiu</th><th style={{ width: 240, textAlign: "center" }}>Ações</th>
              </tr></thead>
              <tbody>{linhas.flatMap((m) => [(
                <tr key={m.modelo} onClick={() => alternar(m.modelo)} style={{ cursor: "pointer", ...(sel.has(m.modelo) ? { background: "var(--teal-soft,#E3F3F1)" } : {}) }}>
                  <td style={{ boxShadow: `inset 3px 0 0 ${COR[m.estado]}` }} onClick={(e) => e.stopPropagation()}><span className={"tnv-ck" + (sel.has(m.modelo) ? " on" : "")} onClick={() => toggle(m.modelo)} /></td>
                  <td style={{ fontFamily: "ui-monospace,Consolas,monospace", fontSize: 12 }}><span style={{ display: "inline-block", width: 14, color: "var(--muted,#6B7686)" }}>{abertos.has(m.modelo) ? "▾" : "▸"}</span>ED{escrita(m.modelo)}</td>
                  <td style={{ fontWeight: 700 }}>{escrita(m.nome) || "(sem nome)"}</td>
                  <td className="r">{m.refs.length}</td>
                  <td className="r" onClick={(e) => e.stopPropagation()}>
                    <input key={m.modelo + ":" + (m.desconto ?? "g")} defaultValue={m.desconto ?? ""} placeholder={String(descGeral) + " (geral)"} disabled={ocupado}
                      style={{ width: 88, textAlign: "right", border: "1px solid var(--ds-line,#D9DFE7)", borderRadius: 4, padding: "3px 6px", fontSize: 12, background: m.desconto != null ? "#fff" : "var(--ds-zebra,#F7F9FB)" }}
                      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                      onBlur={(e) => { const nv = e.target.value.trim(); if (nv !== (m.desconto != null ? String(m.desconto) : "")) mudarDesconto([m], nv); }} />
                  </td>
                  <td className="r">{m.tamanhos || "—"}</td><td className="r">{m.estoque}</td><td className="r">{m.reservado || "—"}</td>
                  <td>{m.foto_propria ? "Sim" : "—"}</td>
                  <td><span style={{ color: COR[m.estado], fontWeight: 700 }}>{m.estado === "programado" && m.entra_em ? "Entra em " + quando(m.entra_em) : ROTULO[m.estado]}</span>{m.parcial && <div style={{ fontSize: 11, color: "var(--muted)" }}>parte dos códigos já aparece</div>}</td>
                  <td>{m.quem || "—"}</td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }} onClick={(e) => e.stopPropagation()}>
                    {m.estado === "publicado"
                      ? <button type="button" className="rj-btn sm" disabled={ocupado} onClick={() => agir([m], "retirar")}>Tirar</button>
                      : <><button type="button" className="rj-btn sm" disabled={ocupado} style={{ marginRight: 6 }} onClick={() => { setOpcao("programar"); setJanela([m]); }}>{m.estado === "programado" ? "Mudar data" : "Programar"}</button>
                          <button type="button" className="rj-btn sm pri" disabled={ocupado} onClick={() => agir([m], "publicar")}>Publicar agora</button></>}
                  </td>
                </tr>),
                ...(abertos.has(m.modelo) ? [(
                  <tr key={m.modelo + "-cod"}><td /><td colSpan={11} style={{ padding: "4px 8px 10px 24px", background: "var(--ds-zebra,#F7F9FB)" }}>
                    <table className="rj-tb" style={{ width: "100%", minWidth: 0 }}>
                      <thead><tr><th style={{ width: 130 }}>Código<Syn /></th><th>Produto<Syn /></th><th style={{ width: 200 }}>Tipo de produto<Syn /></th><th>Tamanhos<Syn /></th></tr></thead>
                      <tbody>{(m.detalhe || m.refs.map((r) => ({ ref: r, nome: "", classe: "", tamanhos: [] as string[] }))).map((d) => (
                        <tr key={d.ref}><td style={{ fontWeight: 700, fontFamily: "ui-monospace,Consolas,monospace", fontSize: 12 }}>{d.ref}</td><td>{escrita(d.nome) || "—"}</td><td>{d.classe || "—"}</td><td>{d.tamanhos.join(" · ") || "—"}</td></tr>
                      ))}</tbody>
                    </table>
                  </td></tr>)] : [])
              ])}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="tnv-foot acoes">
        <span>Exibindo: <b>{linhas.length}</b> modelo(s)</span>
        <span className="selinfo">{selec.length} selecionado(s)</span>
        <span className="sp" />
        <input value={descLote} onChange={(e) => setDescLote(e.target.value)} placeholder="Desconto %" title="Desconto em % para os modelos marcados (em branco = volta ao desconto geral)" style={{ width: 84, textAlign: "right", border: "1px solid var(--ds-line,#D9DFE7)", borderRadius: 4, padding: "4px 6px", fontSize: 12 }} />
        <button type="button" className="rj-btn sm" disabled={!selec.length || ocupado} onClick={() => mudarDesconto(selec, descLote)}>Aplicar desconto</button>
        <button type="button" className="rj-btn sm" disabled={!selec.length || ocupado} onClick={() => agir(selec, "retirar")}>Tirar do catálogo</button>
        <button type="button" className="rj-btn sm" disabled={!selec.length || ocupado} onClick={() => { setOpcao("programar"); setJanela(selec); }}>Programar entrada</button>
        <button type="button" className="rj-btn sm pri" disabled={!selec.length || ocupado} onClick={() => agir(selec, "publicar")}>Publicar agora</button>
      </div>

      {janela && (
        <div className="rj-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) setJanela(null); }}>
          <div className="rj" role="dialog" aria-label="Quando entra no catálogo" style={{ width: "min(620px,96vw)", height: "auto", maxHeight: "92vh" }}>
            <div className="rj-h"><b>{janela.length === 1 ? titulo(janela[0]) + " — quando entra no catálogo" : janela.length + " modelos — quando entram no catálogo"}</b><button type="button" onClick={() => setJanela(null)}>Fechar</button></div>
            <div className="rj-b">
              {([["publicar", "Publicar agora", "Aparece no catálogo na hora."], ["programar", "Programar data e hora", "Fica escondido e entra sozinho no momento marcado (horário de Brasília)."], ["aguardar", "Deixar aguardando", "Continua escondido até você decidir."]] as const).map(([k, t, d]) => (
                <label key={k} style={{ display: "flex", gap: 10, alignItems: "flex-start", background: "#fff", border: "1px solid var(--ds-line,#D9DFE7)", borderRadius: 4, padding: "10px 12px", marginBottom: 8, cursor: "pointer" }}>
                  <input type="radio" name="ed-q" checked={opcao === k} onChange={() => setOpcao(k)} style={{ marginTop: 2 }} />
                  <span><b style={{ display: "block" }}>{t}</b><small style={{ color: "var(--ds-muted,#6B7686)" }}>{d}</small>
                    {k === "programar" && opcao === "programar" && (
                      <span style={{ display: "flex", gap: 10, marginTop: 8 }}>
                        <span className="rj-fl" style={{ display: "flex", flexDirection: "column", alignItems: "stretch" }}>Data<input value={data} onChange={(e) => setData(e.target.value)} placeholder="DD/MM/AAAA" style={{ width: 130 }} /></span>
                        <span className="rj-fl" style={{ display: "flex", flexDirection: "column", alignItems: "stretch" }}>Hora<input value={hora} onChange={(e) => setHora(e.target.value)} placeholder="HH:MM" style={{ width: 90 }} /></span>
                      </span>
                    )}
                  </span>
                </label>
              ))}
            </div>
            <div className="rj-f"><span className="sp" /><button type="button" className="rj-btn" onClick={() => setJanela(null)}>Cancelar</button><button type="button" className="rj-btn pri" disabled={ocupado} onClick={() => agir(janela, opcao)}>Confirmar</button></div>
          </div>
        </div>
      )}
    </div>
  );
}
