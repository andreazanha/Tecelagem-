// ABA BANNERS da Gestão de Catálogos: lista + editor + pré-visualização. Usa os mesmos dados e a mesma rotina de
// salvar da tela "Configurar catálogo" (loja_banners): os banners aparecem na loja (cliente e representante).
// Agendamento por data/hora (horário de Brasília). Ativar/desativar, ordem e tempo de troca.
import { useEffect, useState } from "react";
import { api, type LojaBanner, type VitrineDados, type Destino } from "../api";
import { ImagemSlot, EscolherDestino } from "../components/Vitrine";
import { dialog } from "../ds/dialog";

const inp = { height: 32, width: "100%", border: "1px solid #cfd7e3", borderRadius: 4, padding: "0 10px", font: "inherit", fontSize: 14, boxSizing: "border-box" } as const;
const lbl = { display: "block", fontSize: 12.5, fontWeight: 700, color: "var(--ds-muted)", margin: "10px 0 4px" } as const;

function situacao(b: LojaBanner): { txt: string; cor: string } {
  if (b.ativo === false) return { txt: "Desativado", cor: "var(--ds-muted)" };
  const agora = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 16); // Brasília
  if ((b.inicio || "").trim() && agora < (b.inicio as string)) return { txt: "Agendado", cor: "#c2410c" };
  if ((b.fim || "").trim() && agora > (b.fim as string)) return { txt: "Encerrado", cor: "var(--ds-red)" };
  return { txt: "No ar", cor: "#15803d" };
}

export default function BannersAba({ onSujo }: { onSujo?: (s: boolean) => void }) {
  const [cat, setCat] = useState<VitrineDados | null>(null);
  const [lista, setLista] = useState<LojaBanner[] | null>(null);
  const [intervalo, setIntervalo] = useState(5);
  const [sel, setSel] = useState(0);
  const [sujo, setSujo] = useState(false);
  const [salvando, setSalvando] = useState(false);
  useEffect(() => { api.vitrineLer().then((r) => { if (r.produtos) setCat(r); }).catch(() => {}); }, []);
  useEffect(() => { onSujo?.(sujo); }, [sujo]);
  useEffect(() => () => onSujo?.(false), []);
  useEffect(() => { api.lojaBanners().then((r) => { setLista(r.banners || []); setIntervalo(r.intervalo || 5); }).catch(() => setLista([])); }, []);

  const up = (i: number, campo: keyof LojaBanner, valor: unknown) => { setLista((l) => (l || []).map((b, k) => (k === i ? { ...b, [campo]: valor } : b))); setSujo(true); };
  const add = () => { setLista((l) => { const n = [...(l || []), { id: "b" + Date.now().toString(36), ativo: true, ordem: (l || []).length + 1, nome: "Novo banner" } as LojaBanner]; setSel(n.length - 1); return n; }); setSujo(true); };
  async function excluir(i: number) {
    if (!(await dialog.confirmar({ titulo: "Excluir o banner?", texto: "Ele some da loja quando você salvar.", okLabel: "Excluir", perigo: true }))) return;
    setLista((l) => (l || []).filter((_, k) => k !== i)); setSel(0); setAberto(null); setSujo(true);
  }
  const mover = (i: number, d: -1 | 1) => (setAberto(null), setLista((l) => { const a = [...(l || [])]; const j = i + d; if (j < 0 || j >= a.length) return a; [a[i], a[j]] = [a[j], a[i]]; setSel(j); setSujo(true); return a.map((b, k) => ({ ...b, ordem: k + 1 })); }));
  // "Ao tocar no banner": produto, categoria ou endereço (só um deles fica gravado).
  const [aberto, setAberto] = useState<{ i: number; tipo: Destino["tipo"] } | null>(null);
  const destinoDe = (x: LojaBanner, i: number): Destino => x.produto_id ? { tipo: "produto", valor: x.produto_id } : x.categoria ? { tipo: "categoria", valor: x.categoria } : x.botao_link ? { tipo: "link", valor: x.botao_link } : { tipo: aberto?.i === i ? aberto.tipo : "nenhum", valor: "" };
  function mudarDestino(i: number, d: Destino) {
    setAberto({ i, tipo: d.tipo });
    setLista((l) => (l || []).map((x, k) => (k === i ? { ...x, produto_id: d.tipo === "produto" ? d.valor : "", categoria: d.tipo === "categoria" ? d.valor : "", botao_link: d.tipo === "link" ? d.valor : "" } : x))); setSujo(true);
  }
  async function salvar() {
    setSalvando(true);
    try { const r = await api.lojaBannersSalvar((lista || []).map((b, k) => ({ ...b, ordem: k + 1 })), intervalo); if (r.ok) { setSujo(false); dialog.sucesso("Banners salvos", "Já valem na loja."); } else dialog.erro("Não consegui salvar.", ""); }
    catch (e) { dialog.erro("Não consegui salvar.", (e as Error).message); }
    finally { setSalvando(false); }
  }
  if (!lista) return <div className="gc-vazio" style={{ flex: 1 }}>Carregando…</div>;
  const b = lista[sel];
  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 440px", flex: 1, minHeight: 0 }}>
        <div style={{ display: "flex", flexDirection: "column", minHeight: 0, borderRight: "1px solid var(--ds-line)" }}>
          <div className="gc-bar"><button type="button" className="ds-btn ds-pri" onClick={add}>+ Novo banner</button>
            <label style={{ fontSize: 13.5, marginLeft: 10 }}>Troca a cada <input type="number" min={2} max={30} value={intervalo} onChange={(e) => { setIntervalo(Number(e.target.value) || 5); setSujo(true); }} style={{ ...inp, width: 60, display: "inline-block", height: 28 }} /> s</label></div>
          <div style={{ flex: 1, overflow: "auto" }}>
            <table className="gc-grid"><colgroup><col style={{ width: 150 }} /><col /><col style={{ width: 120 }} /><col style={{ width: 110 }} /><col style={{ width: 130 }} /></colgroup>
              <thead><tr><th /><th>Título</th><th>Situação</th><th>Ativo</th><th>Ordem / excluir</th></tr></thead>
              <tbody>
                {lista.length === 0 && <tr><td colSpan={5}><div className="gc-vazio">Nenhum banner ainda.</div></td></tr>}
                {lista.map((x, i) => { const s = situacao(x); return (
                  <tr key={x.id || i} className="gm" style={{ background: sel === i ? "var(--ds-teal-soft)" : undefined }} onClick={() => setSel(i)}>
                    <td className="t">{x.img ? <img src={x.img} alt="" style={{ width: 130, height: 32, objectFit: "cover", borderRadius: 3, display: "block" }} /> : <i className="gc-ph" style={{ width: 130, height: 32 }} />}</td>
                    <td><b>{x.nome || x.titulo || "Sem título"}</b><div style={{ fontSize: 12, color: "var(--ds-muted)" }}>{x.inicio || x.fim ? `${(x.inicio || "").replace("T", " ") || "…"} até ${(x.fim || "").replace("T", " ") || "…"}` : "sem prazo"}</div></td>
                    <td style={{ color: s.cor, fontWeight: 700 }}>● {s.txt}</td>
                    <td onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={x.ativo !== false} onChange={(e) => up(i, "ativo", e.target.checked)} /></td>
                    <td onClick={(e) => e.stopPropagation()}><button type="button" className="ds-btn ds-sm ds-ghost" onClick={() => mover(i, -1)}>▲</button><button type="button" className="ds-btn ds-sm ds-ghost" onClick={() => mover(i, 1)}>▼</button><button type="button" className="ds-btn ds-sm ds-ghost" onClick={() => excluir(i)}>✕</button></td>
                  </tr>); })}
              </tbody></table>
          </div>
        </div>
        <div style={{ overflow: "auto", padding: "12px 18px" }}>
          {!b ? <div className="gc-vazio">Escolha ou crie um banner.</div> : (<>
            <div className="ds-seclab">Editar banner</div>
            <div className="ds-vt-banners" key={b.id || sel}>
              <ImagemSlot classe="pc" rotulo="Computador" dica="Clique para enviar (ex.: 1600 × 400)" lado={2000} url={b.img || ""} onMudar={(u) => up(sel, "img", u)} />
              <ImagemSlot classe="cel" rotulo="Celular (opcional)" dica="Em pé ou quadrada" lado={1200} url={b.img_mobile || ""} onMudar={(u) => up(sel, "img_mobile", u)} />
            </div>
            <label style={lbl}>Nome interno</label><input style={inp} value={b.nome || ""} onChange={(e) => up(sel, "nome", e.target.value)} />
            <label style={lbl}>Título sobre o banner (opcional)</label><input style={inp} value={b.titulo || ""} onChange={(e) => up(sel, "titulo", e.target.value)} />
            <label style={lbl}>Subtítulo</label><input style={inp} value={b.sub || ""} onChange={(e) => up(sel, "sub", e.target.value)} />
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <div><label style={lbl}>Texto do botão</label><input style={inp} value={b.botao_texto || ""} onChange={(e) => up(sel, "botao_texto", e.target.value)} /></div>
              <div style={{ gridColumn: "1 / -1" }}><label style={lbl}>Ao tocar no banner</label><EscolherDestino destino={destinoDe(b, sel)} onMudar={(d) => mudarDestino(sel, d)} produtos={cat?.produtos || []} categorias={cat?.categorias || []} /></div>
              <div><label style={lbl}>De (horário de Brasília)</label><input type="datetime-local" style={inp} value={b.inicio || ""} onChange={(e) => up(sel, "inicio", e.target.value)} /></div>
              <div><label style={lbl}>Até</label><input type="datetime-local" style={inp} value={b.fim || ""} onChange={(e) => up(sel, "fim", e.target.value)} /></div>
            </div>
            <div style={{ fontSize: 12.5, color: "var(--ds-muted)", marginTop: 8 }}>O banner aparece na loja do cliente e na do representante. Abrir uma categoria e a imagem de celular passam a valer por completo no catálogo novo.</div>
          </>)}
        </div>
      </div>
      <div className="gc-wf"><span>{lista.length} banners{sujo ? " · alterações não salvas" : ""}</span><span className="sp" /><button type="button" className="ds-btn ds-pri" disabled={!sujo || salvando} onClick={salvar}>{salvando ? "Salvando…" : "Salvar banners"}</button></div>
    </div>
  );
}
