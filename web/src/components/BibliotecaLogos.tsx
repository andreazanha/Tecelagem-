import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { dialog } from "../ds/dialog";
import { logoPretoBranco, type MarcaEtq } from "../etiquetaComposicao";
import ClienteNome, { casaCliente, textoCliente } from "./ClienteNome";

// Biblioteca de logotipos das etiquetas: o ARQUIVO ORIGINAL é guardado como veio (nenhum recorte/contraste mexe nele);
// recorte de margens, contraste e corte do preto e branco só valem para a cópia que vai para a impressora térmica.
type Corte = { t: number; r: number; b: number; l: number };
const SEM: Corte = { t: 0, r: 0, b: 0, l: 0 };
type Cli = { id: string; nome: string; doc: string };
const bonito = (d: string) => (d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : d);

export default function BibliotecaLogos(p: { marcas: MarcaEtq[]; recarregar: () => Promise<void>; onFechar: () => void; dpi: number }) {
  const [busca, setBusca] = useState("");
  const [selId, setSelId] = useState<string>("novo");
  const [nome, setNome] = useState(""); const [cli, setCli] = useState<{ doc: string; nome: string } | null>(null);
  const [razao, setRazao] = useState(""); const [cnpj, setCnpj] = useState("");
  const [arq, setArq] = useState<File | null>(null); const [orig, setOrig] = useState<string>(""); const [arqNome, setArqNome] = useState("");
  const [corte, setCorte] = useState<Corte>(SEM); const [contraste, setContraste] = useState(0); const [limiar, setLimiar] = useState(140);
  const [bw, setBw] = useState<{ url: string; w: number; h: number } | null>(null);
  const [qCli, setQCli] = useState(""); const [achados, setAchados] = useState<Cli[]>([]);
  const [salvando, setSalvando] = useState(false); const [sujo, setSujo] = useState(false);
  const blobRef = useRef<Blob | null>(null);

  const lista = useMemo(() => { const q = busca.trim().toLowerCase(); return p.marcas.filter((m) => !m.padrao && (!q || m.nome.toLowerCase().includes(q) || casaCliente(m, q))); }, [p.marcas, busca]);
  const big = p.marcas.find((m) => m.padrao);
  const m = p.marcas.find((x) => x.id === selId) || null;

  // carrega o formulário ao escolher uma marca
  useEffect(() => {
    setArq(null); setSujo(false); setQCli(""); setAchados([]);
    if (!m) { setNome(""); setCli(null); setRazao(""); setCnpj(""); setCorte(SEM); setContraste(0); setLimiar(140); setOrig(""); setArqNome(""); blobRef.current = null; setBw(null); return; }
    setNome(m.nome); setCli(m.cliente_doc ? { doc: m.cliente_doc, nome: m.cliente_nome || "" } : null); setRazao(m.fornecedor_razao || ""); setCnpj(m.fornecedor_cnpj || "");
    setCorte(m.corte || SEM); setContraste(m.contraste || 0); setLimiar(m.limiar || 140); setArqNome(m.logo_nome || "");
    setOrig(m.logo || ""); blobRef.current = null;
    if (m.logo) fetch(m.logo).then((r) => r.blob()).then((b) => { blobRef.current = b; setBw((x) => x); setOrig(URL.createObjectURL(b)); }).catch(() => {});
  }, [selId, p.marcas.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // prévia em preto e branco (a mesma conta da impressão)
  useEffect(() => {
    const fonte: Blob | null = arq || blobRef.current; if (!fonte) { setBw(null); return; }
    const t = setTimeout(async () => { setBw(await logoPretoBranco(fonte, limiar, 40, { corte, contraste, dpi: p.dpi })); }, 120);
    return () => clearTimeout(t);
  }, [arq, orig, corte, contraste, limiar, p.dpi]);

  // busca de cliente
  useEffect(() => {
    if (qCli.trim().length < 2) { setAchados([]); return; }
    const t = setTimeout(() => { api.clientesEtiqueta(qCli.trim()).then(setAchados).catch(() => setAchados([])); }, 250);
    return () => clearTimeout(t);
  }, [qCli]);

  const marca = (f: () => void) => { f(); setSujo(true); };
  const escolherArquivo = (f: File | null) => {
    if (!f) return;
    if (!/^image\/(png|jpe?g|svg\+xml)$/i.test(f.type)) { dialog.avisar("Use um arquivo PNG, JPG ou SVG."); return; }
    if (f.size > 5 * 1024 * 1024) { dialog.avisar("O logo pode ter até 5 MB."); return; }
    setArq(f); setArqNome(f.name); setOrig(URL.createObjectURL(f)); setSujo(true);
    if (!nome.trim()) setNome(f.name.replace(/\.[^.]+$/, "").slice(0, 60));
  };
  async function salvar() {
    if (!nome.trim()) { dialog.avisar("Dê um nome ao logotipo."); return; }
    if (!m && !arq) { dialog.avisar("Escolha o arquivo do logotipo."); return; }
    setSalvando(true);
    try {
      const fd = new FormData(); if (m) fd.append("id", m.id); fd.append("nome", nome.trim());
      fd.append("cliente_doc", cli?.doc || ""); fd.append("cliente_nome", cli?.nome || ""); fd.append("fornecedor_razao", razao); fd.append("fornecedor_cnpj", cnpj);
      fd.append("limiar", String(limiar)); fd.append("contraste", String(contraste)); fd.append("corte", JSON.stringify(corte)); if (arq) fd.append("file", arq);
      const r = await api.salvarMarcaEtiqueta(fd) as { ok: boolean; id?: string };
      await p.recarregar(); setSujo(false); if (r.id) setSelId(r.id); setArq(null);
      dialog.sucesso("Logotipo salvo.");
    } catch { dialog.erro("Não consegui salvar o logotipo."); } finally { setSalvando(false); }
  }
  async function remover() {
    if (!m) return;
    if (!(await dialog.confirmar({ titulo: "Remover o logotipo " + m.nome + "?", texto: "Modelos que usam esta marca passam a sair sem logo. Não dá para desfazer.", okLabel: "Remover" }))) return;
    try { await api.excluirMarcaEtiqueta(m.id); await p.recarregar(); setSelId("novo"); } catch { dialog.erro("Não consegui remover."); }
  }
  const fechar = async () => { if (sujo && !(await dialog.confirmar({ titulo: "Fechar sem salvar?", texto: "Há alterações neste logotipo que não foram salvas.", okLabel: "Fechar mesmo assim" }))) return; p.onFechar(); };
  const lado = (k: keyof Corte, rot: string) => <label key={k}>{rot} ({corte[k]}%)<input type="range" min={0} max={45} step={0.5} value={corte[k]} onChange={(e) => marca(() => setCorte({ ...corte, [k]: Number(e.target.value) }))} /></label>;

  return (
    <div className="ds-dlg-bg" style={{ zIndex: 1300 }}>
      <div className="ds-pw ev-win bl-win" role="dialog" aria-modal="true" aria-label="Biblioteca de logotipos">
        <div className="ds-pw-t"><span className="ds-pw-tt">Biblioteca de logotipos</span></div>
        <div className="bl-corpo">
          <div className="bl-lista">
            <input placeholder="Buscar por logotipo ou cliente" value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Buscar logotipo" />
            <button className={"bl-it" + (selId === "novo" ? " on" : "")} onClick={() => setSelId("novo")}><b>+ Novo logotipo</b></button>
            {big && <div className="bl-it fixo" title="Logo fixo da Big Tricot"><img src={big.logo || ""} alt="" /><span><b>Big Tricot</b><small>Fixo. Não é obrigatório nas etiquetas.</small></span></div>}
            {lista.map((x) => <button key={x.id} className={"bl-it" + (selId === x.id ? " on" : "")} onClick={() => setSelId(x.id)}>{x.logo ? <img src={x.logo} alt="" /> : <i />}<span><b>{x.nome}</b><small>{x.cliente_nome ? "Cliente: " + textoCliente(x) : "Sem cliente vinculado"}</small></span></button>)}
            {!lista.length && <div className="ev-vazio">Nenhum logotipo encontrado.</div>}
          </div>
          <div className="bl-form">
            <div className="ev-g2">
              <label>Nome do logotipo<input value={nome} onChange={(e) => marca(() => setNome(e.target.value))} /></label>
              <label>Arquivo (PNG, JPG ou SVG, até 5 MB)<input type="file" accept="image/png,image/jpeg,image/svg+xml,.svg" onChange={(e) => escolherArquivo(e.target.files?.[0] || null)} /></label>
            </div>
            {arqNome && <div className="ev-dica">Arquivo original guardado: <b>{arqNome}</b>. Ele não é alterado: o recorte e o preto e branco valem só para a cópia que vai para a impressora.{m ? " Para trocar, escolha outro arquivo e salve." : ""}</div>}
            <div className="ev-t2">Cliente vinculado</div>
            {cli ? <div className="bl-cli"><span><b><ClienteNome c={{ ...cli, cliente_nome: cli.nome || "Cliente" }} /></b> {cli.doc ? "· " + bonito(cli.doc) : ""}</span><button className="ds-btn ds-sm ds-sec" onClick={() => marca(() => setCli(null))}>Remover vínculo</button></div>
              : <div className="bl-busca"><input placeholder="Digite o nome ou CNPJ do cliente" value={qCli} onChange={(e) => setQCli(e.target.value)} />
                {achados.length > 0 && <div className="bl-res">{achados.map((c) => <button key={c.id} onClick={() => { marca(() => setCli({ doc: c.doc, nome: c.nome })); setQCli(""); setAchados([]); }}>{c.nome}<small>{c.doc ? bonito(c.doc) : "sem CNPJ"}</small></button>)}</div>}</div>}
            <div className="ev-g2">
              <label>Fornecedor que sai com este logo (razão social)<input value={razao} onChange={(e) => marca(() => setRazao(e.target.value))} /></label>
              <label>CNPJ do fornecedor<input value={cnpj} onChange={(e) => marca(() => setCnpj(e.target.value.replace(/\D/g, "").slice(0, 14)))} /></label>
            </div>
            <div className="ev-t2">Recorte de margens, contraste e preto e branco</div>
            <div className="bl-prev">
              <div><div className="ev-dica">Original</div><div className="bl-img">{orig ? <img src={orig} alt="Original" /> : <span>sem arquivo</span>}</div></div>
              <div><div className="ev-dica">Como sai na impressora (1 bit, {p.dpi} dpi)</div><div className="bl-img bw">{bw ? <img src={bw.url} alt="Prévia preto e branco" style={{ imageRendering: "pixelated" }} /> : <span>sem prévia</span>}</div></div>
            </div>
            <div className="bl-sl">{lado("t", "Cortar do topo")}{lado("b", "Cortar da base")}{lado("l", "Cortar da esquerda")}{lado("r", "Cortar da direita")}
              <label>Contraste ({contraste})<input type="range" min={-100} max={100} value={contraste} onChange={(e) => marca(() => setContraste(Number(e.target.value)))} /></label>
              <label>Limiar do preto e branco ({limiar})<input type="range" min={30} max={250} value={limiar} onChange={(e) => marca(() => setLimiar(Number(e.target.value)))} /></label></div>
          </div>
        </div>
        <div className="ds-df ev-df">
          <span className="ev-st">{sujo ? <b className="ev-sujo">Alterações não salvas</b> : "Pronto"}</span>
          <button className="ds-btn ds-sec" onClick={fechar}>Fechar</button>
          {m && <button className="ds-btn ds-sec" onClick={remover}>Remover logotipo</button>}
          <button className="ds-btn ds-pri" disabled={salvando || (!sujo && !!m)} onClick={salvar}>{m ? "Salvar alterações" : "Salvar logotipo"}</button>
        </div>
      </div>
    </div>
  );
}
