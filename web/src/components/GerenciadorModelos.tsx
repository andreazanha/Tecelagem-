import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { dialog } from "../ds/dialog";
import type { MarcaEtq } from "../etiquetaComposicao";
import { ampliarDoc, CSS_DOC, dimsDoc, renderDoc, type DadosDoc, type EtqDoc, type ModeloSalvo } from "../etiquetaDoc";

// Gerenciador de modelos de etiqueta: miniatura, busca, renomear, vínculo com cliente e categoria de produtos, versões anteriores.
const CATEGORIAS = ["Mantas", "Almofadas", "Capas de almofada", "Peseiras", "Kits"];
const bonito = (d: string) => (d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : d);
type Versao = { id: number; nome: string | null; criado_em: string; criado_por: string | null; doc: EtqDoc };

export default function GerenciadorModelos(p: {
  modelos: ModeloSalvo[]; modeloAtual: string; marcas: MarcaEtq[]; logoDe: (m: string) => { url: string; w: number; h: number } | null; marcaNome: string; exemplo: DadosDoc;
  recarregar: () => Promise<void>; abrir: (id: string) => void; onFechar: () => void;
}) {
  const [busca, setBusca] = useState(""); const [selId, setSelId] = useState(p.modeloAtual);
  const m = p.modelos.find((x) => x.id === selId) || p.modelos[0];
  const [nome, setNome] = useState(m.nome); const [cat, setCat] = useState(m.categoria || ""); const [cli, setCli] = useState<{ doc: string; nome: string } | null>(m.cliente_doc ? { doc: m.cliente_doc, nome: "" } : null);
  const [qCli, setQCli] = useState(""); const [achados, setAchados] = useState<{ id: string; nome: string; doc: string }[]>([]);
  const [versoes, setVersoes] = useState<Versao[]>([]); const [sujo, setSujo] = useState(false);

  useEffect(() => { setNome(m.nome); setCat(m.categoria || ""); setCli(m.cliente_doc ? { doc: m.cliente_doc, nome: "" } : null); setSujo(false); setQCli(""); setAchados([]); api.versoesModeloEtiqueta(m.id).then(setVersoes).catch(() => setVersoes([])); }, [m.id, m.atualizado_em]); // eslint-disable-line react-hooks/exhaustive-deps
  // descobre o nome do cliente vinculado
  useEffect(() => { if (cli && !cli.nome && cli.doc) api.clientesEtiqueta(cli.doc).then((r) => { const c = r.find((x) => x.doc === cli.doc); if (c) setCli({ doc: cli.doc, nome: c.nome }); }).catch(() => {}); }, [cli?.doc]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (qCli.trim().length < 2) { setAchados([]); return; } const t = setTimeout(() => { api.clientesEtiqueta(qCli.trim()).then(setAchados).catch(() => setAchados([])); }, 250); return () => clearTimeout(t); }, [qCli]);

  const lista = useMemo(() => { const q = busca.trim().toLowerCase(); return p.modelos.filter((x) => !q || (x.nome + " " + (x.categoria || "")).toLowerCase().includes(q)); }, [p.modelos, busca]);
  const mini = (doc: EtqDoc, alt = 78) => { const { pw, ph } = dimsDoc(doc); const z = Math.min(alt / (ph * 3.7795), 120 / (pw * 3.7795)); return ampliarDoc(renderDoc(doc, p.exemplo, { marcaNome: p.marcaNome, logoDe: p.logoDe, fornecedor: doc.fornecedor }), { pw, ph }, z); };

  async function salvarMeta() {
    if (!nome.trim()) { dialog.avisar("Dê um nome ao modelo."); return; }
    try { await api.salvarModeloEtiqueta({ id: m.id, nome: nome.trim(), doc: m.doc, cliente_doc: cli?.doc || null, categoria: cat.trim() || null }); await p.recarregar(); setSujo(false); dialog.sucesso("Modelo atualizado."); } catch { dialog.erro("Não consegui salvar."); }
  }
  async function restaurar(v: Versao) {
    if (!(await dialog.confirmar({ titulo: "Restaurar esta versão?", texto: "O modelo volta ao que estava em " + v.criado_em + ". A versão de hoje também fica guardada.", okLabel: "Restaurar" }))) return;
    try { await api.salvarModeloEtiqueta({ id: m.id, nome: m.nome, doc: v.doc, cliente_doc: m.cliente_doc, categoria: m.categoria || null }); await p.recarregar(); dialog.sucesso("Versão restaurada."); } catch { dialog.erro("Não consegui restaurar."); }
  }
  async function duplicar() { try { const r = await api.duplicarModeloEtiqueta(m.id); await p.recarregar(); setSelId(r.id); } catch { dialog.erro("Não consegui duplicar."); } }
  async function padrao() { try { await api.padraoModeloEtiqueta(m.id); await p.recarregar(); } catch { dialog.erro("Não consegui definir o padrão."); } }
  async function excluir() {
    if (!(await dialog.confirmar({ titulo: "Excluir o modelo " + m.nome + "?", texto: "Não dá para desfazer.", okLabel: "Excluir" }))) return;
    try { await api.excluirModeloEtiqueta(m.id); await p.recarregar(); setSelId(p.modelos.find((x) => x.id !== m.id)?.id || ""); } catch { dialog.erro("Não consegui excluir (o modelo padrão não pode ser excluído)."); }
  }
  const fechar = async () => { if (sujo && !(await dialog.confirmar({ titulo: "Fechar sem salvar?", texto: "Há alterações neste modelo que não foram salvas.", okLabel: "Fechar mesmo assim" }))) return; p.onFechar(); };

  return (
    <div className="ds-dlg-bg" style={{ zIndex: 1300 }}>
      <style>{CSS_DOC}</style>
      <div className="ds-pw ev-win bl-win" role="dialog" aria-modal="true" aria-label="Gerenciar modelos">
        <div className="ds-pw-t"><span className="ds-pw-tt">Gerenciar modelos de etiqueta</span></div>
        <div className="bl-corpo">
          <div className="bl-lista">
            <input placeholder="Pesquisar modelo ou categoria" value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Pesquisar modelo" />
            {lista.map((x) => <button key={x.id} className={"bl-it gm-it" + (x.id === m.id ? " on" : "")} onClick={() => setSelId(x.id)}><span className="gm-mini" dangerouslySetInnerHTML={{ __html: mini(x.doc, 44) }} /><span><b>{x.nome}{x.padrao ? " (padrão)" : ""}</b><small>{x.cliente_doc ? "Cliente " + bonito(x.cliente_doc) : "Todos os clientes"}{x.categoria ? " · " + x.categoria : ""}</small></span></button>)}
            {!lista.length && <div className="ev-vazio">Nenhum modelo encontrado.</div>}
          </div>
          <div className="bl-form">
            <div className="gm-topo"><div className="gm-grande" dangerouslySetInnerHTML={{ __html: mini(m.doc, 150) }} /><div className="ev-dica">{m.doc.w} × {m.doc.l} mm · {m.doc.dobra.on ? "dobrada" : "sem dobra"} · {m.doc.colunas} coluna(s) · {m.doc.dpi} dpi<br />Última alteração: {m.atualizado_em || "-"}</div></div>
            <div className="ev-g2">
              <label>Nome do modelo<input value={nome} onChange={(e) => { setNome(e.target.value); setSujo(true); }} /></label>
              <label>Categoria de produtos<input list="gm-cats" value={cat} placeholder="Todas" onChange={(e) => { setCat(e.target.value); setSujo(true); }} /><datalist id="gm-cats">{CATEGORIAS.map((c) => <option key={c} value={c} />)}</datalist></label>
            </div>
            <div className="ev-t2">Cliente vinculado</div>
            {cli ? <div className="bl-cli"><span><b>{cli.nome || "Cliente"}</b> · {bonito(cli.doc)}</span><button className="ds-btn ds-sm ds-sec" onClick={() => { setCli(null); setSujo(true); }}>Remover vínculo</button></div>
              : m.padrao ? <div className="ev-dica">Este é o modelo padrão: vale para todos os clientes e não pode ser vinculado a um cliente. Duplique o modelo para criar um exclusivo de cliente.</div> : <div className="bl-busca"><input placeholder="Sem vínculo (vale para todos). Digite o nome ou CNPJ para vincular" value={qCli} onChange={(e) => setQCli(e.target.value)} />
                {achados.length > 0 && <div className="bl-res">{achados.filter((c) => c.doc).map((c) => <button key={c.id} onClick={() => { setCli({ doc: c.doc, nome: c.nome }); setSujo(true); setQCli(""); setAchados([]); }}>{c.nome}<small>{bonito(c.doc)}</small></button>)}</div>}</div>}
            <div className="ev-dica">Modelo vinculado a um cliente só é usado nos pedidos desse cliente. Sem vínculo, vale para todos. A marca de um cliente nunca sai no pedido de outro.</div>
            <div className="ev-acoes"><button className="ds-btn ds-sm ds-pri" onClick={salvarMeta} disabled={!sujo}>Salvar dados do modelo</button><button className="ds-btn ds-sm ds-sec" onClick={() => p.abrir(m.id)}>Abrir no editor</button><button className="ds-btn ds-sm ds-sec" onClick={duplicar}>Duplicar</button>{!m.padrao && !m.cliente_doc && <button className="ds-btn ds-sm ds-sec" onClick={padrao}>Definir como padrão</button>}{!m.padrao && <button className="ds-btn ds-sm ds-sec" onClick={excluir}>Excluir</button>}</div>
            <div className="ev-t2">Versões anteriores ({versoes.length})</div>
            {!versoes.length ? <div className="ev-dica">Cada vez que o modelo é salvo, uma versão fica guardada aqui (as 25 últimas).</div>
              : <div className="gm-vers">{versoes.map((v, i) => <div key={v.id} className="gm-v"><span className="gm-mini" dangerouslySetInnerHTML={{ __html: mini(v.doc, 44) }} /><span><b>{v.criado_em}</b><small>{v.criado_por || "-"}{i === 0 ? " · versão atual" : ""}</small></span>{i > 0 && <button className="ds-btn ds-sm ds-sec" onClick={() => restaurar(v)}>Restaurar</button>}</div>)}</div>}
          </div>
        </div>
        <div className="ds-df ev-df"><span className="ev-st">{sujo ? <b className="ev-sujo">Alterações não salvas</b> : ""}</span><button className="ds-btn ds-sec" onClick={fechar}>Fechar</button></div>
      </div>
    </div>
  );
}
