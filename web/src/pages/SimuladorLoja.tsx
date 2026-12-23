// SIMULADOR DE CELULAR E TABLET (só administrador): abre o catálogo ou a área do representante numa "tela" do tamanho do
// aparelho, funcionando de verdade, para conferir a usabilidade. O que se faz aqui é TESTE (regras no servidor).
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { dialog } from "../ds/dialog";
import { textoCliente } from "../components/ClienteNome";

type Como = "rep" | "cliente" | "visitante";
type Aparelho = "celular" | "tablet" | "deitado";
const TAM: Record<Aparelho, [number, number, string]> = { celular: [390, 844, "Celular"], tablet: [820, 1180, "Tablet em pé"], deitado: [1180, 820, "Tablet deitado"] };

export default function SimuladorLoja() {
  const [como, setComo] = useState<Como>("rep");
  const [aparelho, setAparelho] = useState<Aparelho>("celular");
  const [reps, setReps] = useState<{ id: string; nome: string }[]>([]);
  const [rep, setRep] = useState("");
  const [busca, setBusca] = useState("");
  const [clientes, setClientes] = useState<{ id: string; nome: string; cnpj: string; cidade: string; uf: string }[]>([]);
  const [cliente, setCliente] = useState("");
  const [url, setUrl] = useState("");
  const [abrindo, setAbrindo] = useState(false);
  const area = useRef<HTMLDivElement>(null);
  const [escala, setEscala] = useState(1);
  const [real, setReal] = useState(false);
  const zoom = real ? 1 : escala;

  useEffect(() => { api.lojaRepresentantes().then((r) => setReps(r.representantes.filter((x) => x.nome !== "Equipe Big Tricot"))).catch(() => setReps([])); }, []);
  useEffect(() => {
    if (como !== "cliente" || busca.trim().length < 2) { setClientes([]); return; }
    const t = setTimeout(() => api.visClientesBuscar(busca.trim()).then((r) => setClientes(r.clientes)).catch(() => setClientes([])), 300);
    return () => clearTimeout(t);
  }, [como, busca]);
  // encaixa o aparelho no espaço disponível, sem rolagem
  useEffect(() => {
    const el = area.current; if (!el) return;
    const medir = () => { const [w, h] = TAM[aparelho]; setEscala(Math.min(1, (el.clientWidth - 24) / (w + 24), (el.clientHeight - 16) / (h + 24))); };
    medir(); const o = new ResizeObserver(medir); o.observe(el); return () => o.disconnect();
  }, [aparelho]);

  const pronto = como === "visitante" || (como === "rep" ? !!rep : !!cliente);
  async function abrir() {
    setAbrindo(true);
    try { setUrl(""); const r = await api.simuladorAbrir(como, como === "rep" ? rep : como === "cliente" ? cliente : ""); setUrl(r.url); }
    catch (e) { dialog.erro("Simulador", (e as Error).message || "Não consegui abrir."); }
    finally { setAbrindo(false); }
  }
  async function limpar() {
    if (!(await dialog.confirmar({ titulo: "Apagar os pedidos de teste?", texto: "Apaga somente os pedidos feitos neste simulador.", okLabel: "Apagar testes", perigo: true }))) return;
    try { const r = await api.simuladorLimpar(); dialog.sucesso("Simulador", `${r.apagados} pedido(s) de teste apagado(s).`); }
    catch (e) { dialog.erro("Simulador", (e as Error).message || "Não consegui apagar."); }
  }

  const [w, h] = TAM[aparelho];
  const raio = aparelho === "celular" ? 32 : 18;
  const trocarComo = (v: Como) => { setComo(v); setUrl(""); };
  return (
    <div className="ds-fx sim">
      <aside className="sim-lado">
        <div><div className="ds-crumb">Gestão › Simulador</div><h1 className="ds-title" style={{ fontSize: 17 }}>Celular e tablet</h1></div>
        <div className="ds-field"><label>Ver como</label>
          <select value={como} onChange={(e) => trocarComo(e.target.value as Como)}><option value="rep">Representante</option><option value="cliente">Cliente (já logado)</option><option value="visitante">Cliente sem login</option></select>
        </div>
        {como === "rep" && <div className="ds-field"><label>Representante</label><select value={rep} onChange={(e) => { setRep(e.target.value); setUrl(""); }}><option value="">Escolha</option>{reps.map((r) => <option key={r.id} value={r.id}>{r.nome}</option>)}</select></div>}
        {como === "cliente" && <>
          <div className="ds-field"><label>Procurar cliente</label><div className="ds-search"><input value={busca} onChange={(e) => { setBusca(e.target.value); setCliente(""); }} placeholder="Nome ou CNPJ" /></div></div>
          <div className="ds-field"><label>Cliente</label><select value={cliente} onChange={(e) => { setCliente(e.target.value); setUrl(""); }}><option value="">{clientes.length ? "Escolha" : "Digite para procurar"}</option>{clientes.map((x) => <option key={x.id} value={x.id}>{textoCliente({ ...x, cliente_nome: x.nome })} · {x.cidade}/{x.uf}</option>)}</select></div>
        </>}
        <div className="ds-field"><label>Aparelho</label>
          <div style={{ display: "grid", gap: 6 }}>{(Object.keys(TAM) as Aparelho[]).map((k) => <button key={k} type="button" className={"ds-tab2" + (aparelho === k ? " ds-on" : "")} onClick={() => setAparelho(k)}>{TAM[k][2]}</button>)}</div>
        </div>
        <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, textTransform: "none", letterSpacing: 0 }}><input type="checkbox" checked={real} onChange={(e) => setReal(e.target.checked)} />Tamanho real (com rolagem)</label>
        <button type="button" className="ds-btn ds-pri" disabled={!pronto || abrindo} onClick={abrir}>{url ? "Reiniciar" : abrindo ? "Abrindo…" : "Abrir"}</button>
        <p className="sim-nota"><b>Modo teste.</b> Pedido feito aqui não vai ao Syntech, não reserva estoque e não avisa ninguém. Cadastro, senha e acesso ficam desligados.</p>
        <span style={{ flex: 1 }} />
        <button type="button" className="ds-btn ds-sec" onClick={limpar}>Apagar pedidos de teste</button>
      </aside>
      <div ref={area} className="sim-area" style={{ overflow: real ? "auto" : "hidden" }}>
        <div style={{ width: (w + 24) * zoom, height: (h + 24) * zoom, margin: "auto", flex: "none" }}>
          <div style={{ width: w + 24, height: h + 24, boxSizing: "border-box", padding: 12, borderRadius: aparelho === "celular" ? 44 : 30, background: "var(--ds-navy)", transform: `scale(${zoom})`, transformOrigin: "top left" }}>
            {url
              ? <iframe title="Simulação do aparelho" src={url} style={{ width: w, height: h, border: 0, borderRadius: raio, background: "#fff", display: "block" }} />
              : <div style={{ width: w, height: h, borderRadius: raio, background: "#fff", display: "flex", alignItems: "center", justifyContent: "center", textAlign: "center", padding: 40, boxSizing: "border-box", fontSize: 22, color: "var(--ds-muted)" }}>Escolha como quer ver e clique em Abrir.</div>}
          </div>
        </div>
      </div>
    </div>
  );
}
