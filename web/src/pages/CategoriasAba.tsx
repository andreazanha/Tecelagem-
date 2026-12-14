// ABA CATEGORIAS E COLEÇÕES: organização comercial dos modelos (listas editáveis + escolha por modelo).
// Por enquanto é só organização: não muda as seções que o catálogo mostra hoje.
import { escrita } from "../../../src/escrita";
import { useRef, useState } from "react";
import PaginasCategorias from "../components/PaginasCategorias";
import { api, type VisOpcao } from "../api";
import { dialog } from "../ds/dialog";
import { agruparModelos } from "../components/ModelosAgrupados";
import type { VisCtx } from "../components/useVisibilidade";

const inp = { height: 30, border: "1px solid #cfd7e3", borderRadius: 4, padding: "0 8px", font: "inherit", fontSize: 14 } as const;

function Lista({ tipo, titulo, itens, contagem, v }: { tipo: "categoria" | "colecao"; titulo: string; itens: VisOpcao[]; contagem: Record<number, number>; v: VisCtx }) {
  const [novo, setNovo] = useState("");
  async function acao(b: Parameters<typeof api.visibilidadeLista>[0]) { try { const r = await api.visibilidadeLista(b); if (!r.ok) dialog.erro("Não consegui salvar.", r.error || ""); } catch (e) { dialog.erro("Não consegui salvar.", (e as Error).message); } v.carregar(); }
  async function excluir(o: VisOpcao) {
    if (await dialog.confirmar({ titulo: `Excluir "${o.nome}"?`, texto: "Os modelos que estavam nela ficam sem " + (tipo === "colecao" ? "coleção." : "categoria."), okLabel: "Excluir", perigo: true })) acao({ tipo, id: o.id, excluir: true });
  }
  async function mover(o: VisOpcao, d: -1 | 1) {
    const i = itens.findIndex((x) => x.id === o.id), outro = itens[i + d]; if (!outro) return;
    await acao({ tipo, id: o.id, nome: o.nome, ordem: outro.ordem });
    await acao({ tipo, id: outro.id, nome: outro.nome, ordem: o.ordem });
  }
  return (
    <div style={{ border: "1px solid var(--ds-line)", borderRadius: 4, overflow: "hidden", background: "#fff" }}>
      <div style={{ background: "var(--ds-th,#E9EDF2)", height: 36, display: "flex", alignItems: "center", padding: "0 12px", fontSize: 12.5, fontWeight: 800, textTransform: "uppercase", letterSpacing: ".03em" }}>{titulo}</div>
      <table className="gc-sub" style={{ border: 0 }}>
        <colgroup><col /><col style={{ width: 80 }} /><col style={{ width: 70 }} /><col style={{ width: 120 }} /></colgroup>
        <thead><tr><th>Nome</th><th style={{ textAlign: "center" }}>Modelos</th><th style={{ textAlign: "center" }}>Ativa</th><th>Ordem / ações</th></tr></thead>
        <tbody>
          {itens.length === 0 && <tr><td colSpan={4} style={{ color: "var(--ds-muted)" }}>Nenhuma ainda.</td></tr>}
          {itens.map((o) => (
            <tr key={o.id}>
              <td><input defaultValue={o.nome} style={{ ...inp, width: "100%" }} onBlur={(e) => { const n = e.target.value.trim(); if (n && n !== o.nome) acao({ tipo, id: o.id, nome: n }); }} /></td>
              <td style={{ textAlign: "center" }}>{contagem[o.id] || 0}</td>
              <td style={{ textAlign: "center" }}><input type="checkbox" checked={!!o.ativa} onChange={(e) => acao({ tipo, id: o.id, nome: o.nome, ativa: e.target.checked })} /></td>
              <td><button type="button" className="ds-btn ds-sm ds-ghost" title="Subir" onClick={() => mover(o, -1)}>▲</button><button type="button" className="ds-btn ds-sm ds-ghost" title="Descer" onClick={() => mover(o, 1)}>▼</button><button type="button" className="ds-btn ds-sm ds-ghost" title="Excluir" onClick={() => excluir(o)}>✕</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ display: "flex", gap: 8, padding: 10, borderTop: "1px solid var(--ds-line)" }}>
        <input value={novo} onChange={(e) => setNovo(e.target.value)} placeholder={tipo === "colecao" ? "Nova coleção" : "Nova categoria"} style={{ ...inp, flex: 1 }} onKeyDown={(e) => { if (e.key === "Enter" && novo.trim()) { acao({ tipo, nome: novo }); setNovo(""); } }} />
        <button type="button" className="ds-btn ds-sm ds-pri" disabled={!novo.trim()} onClick={() => { acao({ tipo, nome: novo }); setNovo(""); }}>Adicionar</button>
      </div>
    </div>
  );
}

export default function CategoriasAba({ v, onSujo }: { v: VisCtx; onSujo?: (s: boolean) => void }) {
  const [parte, setParte] = useState<"paginas" | "organizar">("paginas");
  const sujo = useRef(false);
  const trocar = async (p: "paginas" | "organizar") => { if (p === parte) return; if (sujo.current && !(await dialog.confirmar({ titulo: "Sair sem salvar?", texto: "As mudanças das páginas serão perdidas.", okLabel: "Sair sem salvar", perigo: true }))) return; sujo.current = false; setParte(p); };
  const grupos = agruparModelos(v.itens || []).filter((g) => !g.itens.some((i) => i.fora_padrao));
  const cCat: Record<number, number> = {}, cCol: Record<number, number> = {};
  for (const g of grupos) { const f = v.fichas[g.modelo]; if (f?.categoria_id) cCat[f.categoria_id] = (cCat[f.categoria_id] || 0) + 1; if (f?.colecao_id) cCol[f.colecao_id] = (cCol[f.colecao_id] || 0) + 1; }
  const chaves = (
    <div className="gc-bar"><span className="gc-seg"><button type="button" className={parte === "paginas" ? "on" : ""} onClick={() => trocar("paginas")}>Páginas das categorias</button><button type="button" className={parte === "organizar" ? "on" : ""} onClick={() => trocar("organizar")}>Organizar modelos</button></span></div>
  );
  if (parte === "paginas") return <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>{chaves}<PaginasCategorias onSujo={(s) => { sujo.current = s; onSujo?.(s); }} /></div>;
  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>{chaves}
    <div style={{ flex: 1, minHeight: 0, overflow: "auto", padding: "4px 14px 12px" }}>
      <div className="gc-rule" style={{ background: "#ecfdf5", borderColor: "#a7f3d0", color: "#065f46" }}>As categorias do Syntech (Linha Soft, Polisoft, Natal, Edição Limitada, Pronta Entrega) são automáticas. As que você criar aqui ganham página própria no catálogo novo; a loja atual não muda.</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(360px,1fr))", gap: 14, marginBottom: 14 }}>
        <Lista tipo="categoria" titulo="Categorias" itens={v.categorias} contagem={cCat} v={v} />
        <Lista tipo="colecao" titulo="Coleções" itens={v.colecoes} contagem={cCol} v={v} />
      </div>
      <div style={{ border: "1px solid var(--ds-line)", borderRadius: 4, overflow: "hidden", background: "#fff" }}>
        <div style={{ background: "var(--ds-th,#E9EDF2)", height: 36, display: "flex", alignItems: "center", padding: "0 12px", fontSize: 12.5, fontWeight: 800, textTransform: "uppercase", letterSpacing: ".03em" }}>Categoria e coleção de cada modelo</div>
        <table className="gc-sub" style={{ border: 0 }}>
          <colgroup><col style={{ width: 100 }} /><col /><col style={{ width: 260 }} /><col style={{ width: 260 }} /></colgroup>
          <thead><tr><th>Modelo</th><th>Nome</th><th>Categoria</th><th>Coleção</th></tr></thead>
          <tbody>{grupos.map((g) => { const f = v.fichas[g.modelo];
            return (<tr key={g.modelo}><td>{escrita(g.modelo)}</td><td><b>{escrita(g.nome)}</b></td>
              <td><select style={{ ...inp, width: "100%" }} value={f?.categoria_id ?? ""} onChange={(e) => v.salvarCfg(g.modelo, e.target.value ? Number(e.target.value) : null, f?.colecao_id ?? null)}><option value="">—</option>{v.categorias.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></td>
              <td><select style={{ ...inp, width: "100%" }} value={f?.colecao_id ?? ""} onChange={(e) => v.salvarCfg(g.modelo, f?.categoria_id ?? null, e.target.value ? Number(e.target.value) : null)}><option value="">—</option>{v.colecoes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></td></tr>); })}</tbody>
        </table>
      </div>
    </div>
    </div>
  );
}
