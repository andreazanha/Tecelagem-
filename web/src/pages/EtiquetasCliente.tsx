// ETIQUETAS POR CLIENTE — para cada produto que o cliente compra: qual modelo de etiqueta de composição sai
// e (opcional) uma composição própria do cliente. Reaproveita os modelos e logos que já existem (Impressão de etiquetas).
// A impressão só olha estas escolhas quando elas existem; sem escolha, segue a seleção automática de sempre.
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { getUser } from "../auth";
import { dialog } from "../ds/dialog";
import { ampliarDoc, CSS_DOC, dimsDoc, renderDoc, type ModeloSalvo } from "../etiquetaDoc";
import { logoPretoBranco, type MarcaEtq } from "../etiquetaComposicao";
import ClienteNome from "../components/ClienteNome";

type Cli = { id: string; nome: string; doc: string };
type Linha = { ref: string; nome: string | null; composicao: string | null; modelo_id: string; comp_cli: string };
const soDig = (s: string | null | undefined) => String(s || "").replace(/\D+/g, "");
const fmtDoc = (d: string) => d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : d;
// tamanho lido do nome do produto (ex.: "ALM 30X50 CM" → "30×50"; "PESEIRA 70X2.60" → "70×2,60")
const tamanhoDe = (nome: string | null) => { const m = String(nome || "").match(/(?<![\d.,])(\d{1,3}(?:[.,]\d{1,2})?)\s*[xX]\s*(\d{1,3}(?:[.,]\d{1,2})?)/); return m ? m[1].replace(".", ",") + "×" + m[2].replace(".", ",") : "—"; };

export function EtiquetasCliente() {
  const admin = !!getUser()?.admin;
  const [busca, setBusca] = useState("");
  const [achados, setAchados] = useState<Cli[]>([]);
  const [cli, setCli] = useState<Cli | null>(null);
  const [modelos, setModelos] = useState<ModeloSalvo[]>([]);
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [carregando, setCarregando] = useState(false);
  const [sujo, setSujo] = useState(false);
  const [logo, setLogo] = useState<string | null>(null);
  const nav = useNavigate();
  const [marcas, setMarcas] = useState<MarcaEtq[]>([]);
  const [logos, setLogos] = useState<Record<string, { url: string; w: number; h: number } | null>>({});

  useEffect(() => { api.modelosEtiqueta().then(setModelos).catch(() => setModelos([])); }, []);
  useEffect(() => {
    const q = busca.trim(); if (q.length < 2 || cli) { setAchados([]); return; }
    const t = setTimeout(() => { api.clientesEtiqueta(q).then(setAchados).catch(() => setAchados([])); }, 250);
    return () => clearTimeout(t);
  }, [busca, cli]);

  async function abrirCliente(c: Cli) {
    setCli(c); setAchados([]); setBusca(""); setCarregando(true); setSujo(false);
    try {
      const [r, marcas] = await Promise.all([api.etqClienteProdutos(c.doc), api.marcasEtiqueta().catch(() => [] as { id: string; nome?: string; cliente_doc?: string | null; logo?: string | null }[])]);
      setLinhas(r.produtos.map((p) => ({ ref: p.ref, nome: p.nome, composicao: p.composicao, modelo_id: p.modelo_id || "", comp_cli: p.composicao_cliente || "" })));
      const m = (marcas as { cliente_doc?: string | null; logo?: string | null; padrao?: boolean }[]).find((x) => !x.padrao && soDig(x.cliente_doc) === c.doc);
      setMarcas(marcas as MarcaEtq[]); setLogo(m?.logo || null);
    } catch { setLinhas([]); await dialog.alerta("Não consegui carregar os produtos deste cliente."); }
    setCarregando(false);
  }
  // Logos em preto e branco (como saem na térmica), uma vez por marca.
  useEffect(() => {
    let vivo = true;
    (async () => { const nv: Record<string, { url: string; w: number; h: number } | null> = {};
      for (const m of marcas) { if (!m.logo) { nv[m.id] = null; continue; } try { const b = await (await fetch(m.logo)).blob(); nv[m.id] = await logoPretoBranco(b, m.limiar, 50, { corte: m.corte, contraste: m.contraste, dpi: 300 }); } catch { nv[m.id] = null; } }
      if (vivo) setLogos(nv); })();
    return () => { vivo = false; };
  }, [marcas]);
  // Prévia: o modelo escolhido; sem escolha, o do cliente (se tiver) ou o padrão — com os dados reais do produto.
  const [ampliada, setAmpliada] = useState<Linha | null>(null);
  const modeloDe = (l: Linha) => modelos.find((x) => x.id === l.modelo_id) || modelos.find((x) => soDig(x.cliente_doc) === cli?.doc) || modelos.find((x) => x.padrao) || modelos[0];
  const previa = (l: Linha, alt = 150) => {
    const mc = marcas.find((x) => !x.padrao && soDig(x.cliente_doc) === cli?.doc);
    const m = modeloDe(l);
    if (!m) return "";
    const { pw, ph } = dimsDoc(m.doc);
    const dados = { composicao: l.comp_cli.trim() || l.composicao, modelo: l.nome || l.ref, tamanho: tamanhoDe(l.nome) === "—" ? null : tamanhoDe(l.nome), ref: l.ref, cor: null as string | null, lote: null as string | null };
    const ctx = { marcaNome: mc?.nome || "Big Tricot", logoDe: (marca: string) => { const x = marca && marca !== "auto" ? marcas.find((q) => q.id === marca) : mc; return (x && logos[x.id]) || null; }, fornecedor: (mc && (mc.fornecedor_razao || mc.fornecedor_cnpj)) ? { razao: mc.fornecedor_razao || "", cnpj: mc.fornecedor_cnpj || "" } : m.doc.fornecedor };
    return ampliarDoc(renderDoc(m.doc, dados, ctx), { pw, ph }, alt / (ph * 3.7795));
  };
  const modelosDoCliente = useMemo(() => modelos.filter((m) => !m.cliente_doc || soDig(m.cliente_doc) === cli?.doc), [modelos, cli]);
  const mudar = (ref: string, campo: "modelo_id" | "comp_cli", v: string) => { setLinhas((l) => l.map((x) => (x.ref === ref ? { ...x, [campo]: v } : x))); setSujo(true); };
  const faltam = linhas.filter((l) => !l.modelo_id).length;
  async function salvar() {
    if (!cli) return;
    try {
      await api.salvarEtqClienteProdutos(cli.doc, linhas.map((l) => ({ ref: l.ref, modelo_id: l.modelo_id || null, composicao: l.comp_cli.trim() || null })));
      setSujo(false); await dialog.alerta("Etiquetas do cliente salvas.");
    } catch { await dialog.alerta("Não consegui salvar. Só o administrador pode gravar."); }
  }

  return (
    <div className="ds-sec-box" style={{ margin: 18 }}>
      {ampliada && (
        <div className="ds-dlg-bg" onClick={() => setAmpliada(null)}>
          <div className="ds-pw" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} style={{ width: "auto", maxWidth: 520 }}>
            <div className="ds-pw-t"><span className="ds-pw-tt">Prévia — {ampliada.ref}</span></div>
            <div className="ds-pw-b" style={{ display: "flex", justifyContent: "center", padding: 24 }}><style>{CSS_DOC}</style><div style={{ border: "1px solid var(--ds-line)", background: "#fff" }} dangerouslySetInnerHTML={{ __html: previa(ampliada, 420) }} /></div>
            <div style={{ display: "flex", justifyContent: "flex-end", padding: "0 18px 16px" }}><button className="ds-btn ds-sec" onClick={() => setAmpliada(null)}>Fechar</button></div>
          </div>
        </div>
      )}
      <div className="ds-sec-h"><span className="ds-name">Etiquetas por cliente</span><span className="ds-sep" /><span className="ds-fin">escolha, para cada produto do cliente, qual etiqueta de composição sai</span>{admin && <span className="ds-count"><button className="ds-btn ds-out ds-sm" onClick={() => nav("/impressao-etiquetas?editor=1")}>Abrir editor de etiquetas</button></span>}</div>
      <div style={{ padding: "12px 16px", background: "var(--ds-surface)" }}>
        <div className="ds-field" style={{ maxWidth: 520 }}>
          <label>Cliente</label>
          {cli
            ? <div style={{ display: "flex", gap: 10, alignItems: "center" }}><b><ClienteNome c={{ ...cli, cliente_nome: cli.nome }} /></b><span className="ds-muted">CNPJ {fmtDoc(cli.doc)}</span><button className="ds-btn ds-sec ds-sm" onClick={() => { setCli(null); setLinhas([]); setLogo(null); }}>Trocar cliente</button></div>
            : <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nome ou CNPJ do cliente" />}
          {!cli && achados.length > 0 && (
            <div style={{ marginTop: 6, background: "var(--ds-surface)", border: "1px solid var(--ds-line)", borderRadius: 7, maxHeight: 260, overflow: "auto" }}>
              {achados.map((c) => <div key={c.id} onClick={() => abrirCliente(c)} style={{ padding: "8px 12px", cursor: "pointer", borderBottom: "1px solid var(--ds-line)" }}><b><ClienteNome c={{ ...c, cliente_nome: c.nome }} /></b> <span className="ds-muted">{fmtDoc(c.doc)}</span></div>)}
            </div>
          )}
        </div>
      </div>
      {cli && (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: 14, padding: "10px 16px", borderTop: "1px solid var(--ds-line)", background: "var(--ds-surface)" }}>
            <div style={{ width: 54, height: 54, border: "1px solid var(--ds-line)", borderRadius: 7, display: "flex", alignItems: "center", justifyContent: "center", background: "#fff", overflow: "hidden", fontSize: 10, color: "var(--ds-muted)", textAlign: "center" }}>
              {logo ? <img src={logo} alt="" style={{ maxWidth: "100%", maxHeight: "100%" }} /> : "sem logo"}
            </div>
            <div><b><ClienteNome c={{ ...cli, cliente_nome: cli.nome }} /></b><div className="ds-muted" style={{ fontSize: 12 }}>{logo ? "Logo cadastrado na Biblioteca de logotipos." : "Este cliente ainda não tem logo cadastrado. Cadastre em Impressão de etiquetas → Configurar etiquetas → Biblioteca de logotipos."}</div></div>
          </div>
          {carregando ? <div style={{ padding: 20 }} className="ds-muted">Carregando…</div> : !linhas.length ? <div style={{ padding: 20 }} className="ds-muted">Este cliente ainda não comprou nenhum produto.</div> : (
            <><style>{CSS_DOC}</style><table className="ds-tbl">
              <thead><tr><th style={{ width: 120 }}>Código</th><th>Produto</th><th style={{ width: 90 }}>Tamanho</th><th style={{ width: 190 }}>Composição própria<br /><span style={{ textTransform: "none", fontWeight: 500 }}>(vazio = a do produto)</span></th><th style={{ width: 280 }}>Etiqueta que sai</th><th style={{ width: 150 }}>Prévia <span style={{ textTransform: "none", fontWeight: 500 }}>(clique p/ ampliar)</span></th><th style={{ width: 120 }}>Situação</th></tr></thead>
              <tbody>
                {linhas.map((l) => (
                  <tr key={l.ref}>
                    <td className={l.modelo_id ? "ds-sit-ok" : "ds-sit-falta"}>{l.ref}</td>
                    <td>{l.nome || "—"}</td>
                    <td>{tamanhoDe(l.nome)}</td>
                    <td><input className="ds-cell" value={l.comp_cli} disabled={!admin} placeholder={l.composicao || "sem composição"} onChange={(e) => mudar(l.ref, "comp_cli", e.target.value)} /></td>
                    <td><select value={l.modelo_id} disabled={!admin} onChange={(e) => mudar(l.ref, "modelo_id", e.target.value)}><option value="">— automática —</option>{modelosDoCliente.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}</select></td>
                    <td>{admin && modeloDe(l) && <div style={{ marginTop: 6 }}><button className="ds-btn ds-out ds-sm" title="Abre o editor neste modelo: posição do texto, tamanho, logo. A mudança vale para todos os produtos que usam este modelo." onClick={() => nav("/impressao-etiquetas?editor=1&modelo=" + encodeURIComponent(modeloDe(l)!.id))}>Editar este modelo</button></div>}
                    <div title="Clique para ampliar" style={{ minHeight: 40, cursor: "zoom-in", border: "1px solid var(--ds-line)", display: "inline-block", background: "#fff" }} onClick={() => setAmpliada(l)} dangerouslySetInnerHTML={{ __html: previa(l) }} /></td>
                    <td><span className={"ds-badge " + (l.modelo_id ? "ds-prod" : "ds-paus")}>{l.modelo_id ? "Definida" : "Automática"}</span></td>
                  </tr>
                ))}
              </tbody>
            </table></>
          )}
          <div style={{ display: "flex", gap: 10, alignItems: "center", padding: "12px 16px", background: "var(--ds-surface)", borderTop: "1px solid var(--ds-line)" }}>
            <span className="ds-muted" style={{ fontSize: 12.5 }}>{linhas.length ? faltam + " de " + linhas.length + " produtos usando a escolha automática" : ""}</span>
            <span style={{ flex: 1 }} />
            {admin && <button className="ds-btn ds-pri" disabled={!sujo} onClick={salvar}>Salvar</button>}
          </div>
        </>
      )}
    </div>
  );
}
