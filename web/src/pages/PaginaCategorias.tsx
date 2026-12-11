// PÁGINA CATEGORIAS da Gestão de Catálogos: só as categorias (criar, renomear, ordenar, ativar, excluir) e quantos modelos há em
// cada uma, por grupo. Nada de lista de produtos: a categoria de cada modelo se escolhe na lista do grupo ou na ficha dele.
import { useMemo, useState } from "react";
import { api, type LojaImagemProduto, type VisOpcao } from "../api";
import { dialog } from "../ds/dialog";
import { Syn } from "../ds/Syn";
import { NOME_GRUPO } from "../components/grupos";
import { modelosDeTodosOsGrupos, resumoPorGrupo } from "../components/contagem";
import type { VisCtx } from "../components/useVisibilidade";

const inp = { height: 28, border: "1px solid #cfd7e3", borderRadius: 4, padding: "0 8px", font: "inherit", fontSize: 13.5, width: "100%", boxSizing: "border-box" } as const;
const ORDEM_SYNTECH = ["Pronta Entrega", "Linha Polisoft", "Linha Soft", "Natal", "Edição Limitada", "Outros"];

export default function PaginaCategorias({ v, prods }: { v: VisCtx; prods: LojaImagemProduto[] | null }) {
  const [novo, setNovo] = useState("");
  const todos = useMemo(() => modelosDeTodosOsGrupos(v), [v.itens, v.grupoCfg, v.fichas]); // eslint-disable-line react-hooks/exhaustive-deps
  const cats = v.categorias || [];
  async function acao(b: Omit<Parameters<typeof api.visibilidadeLista>[0], "tipo">) {
    try { const r = await api.visibilidadeLista({ tipo: "categoria", ...b }); if (!r.ok) await dialog.erro("Não consegui salvar.", r.error || ""); } catch (e) { await dialog.erro("Não consegui salvar.", (e as Error).message); }
    v.carregar();
  }
  async function mover(o: VisOpcao, d: -1 | 1) {
    const i = cats.findIndex((x) => x.id === o.id), outro = cats[i + d]; if (!outro) return;
    await acao({ id: o.id, nome: o.nome, ordem: outro.ordem }); await acao({ id: outro.id, nome: outro.nome, ordem: o.ordem });
  }
  async function excluir(o: VisOpcao, n: number) {
    if (await dialog.confirmar({ titulo: `Excluir a categoria "${o.nome}"?`, texto: n ? `${n} modelo(s) ficam sem categoria. Os produtos e o Syntech não mudam. Não dá para desfazer.` : "Ninguém usa esta categoria. Não dá para desfazer.", okLabel: "Excluir", perigo: true })) acao({ id: o.id, nome: o.nome, excluir: true });
  }
  const doSyntech = ORDEM_SYNTECH.map((nome) => [nome, (prods || []).filter((p) => p.categoria === nome).length] as const);
  return (
    <div className="gc-pag">
      <div className="ds-seclab">Categorias do catálogo</div>
      <p className="gc-mut">A categoria só organiza o catálogo. Não muda o produto nem o Syntech, e cada grupo (Normal, ED, KT, CL, PE) tem a sua: o mesmo nome em outro grupo não é alterado.</p>
      <table className="gc-sub gc-tab">
        <colgroup><col style={{ width: 280 }} /><col /><col style={{ width: 90 }} /><col style={{ width: 80 }} /><col style={{ width: 130 }} /></colgroup>
        <thead><tr><th>Nome</th><th>Modelos por grupo</th><th style={{ textAlign: "right" }}>Total</th><th style={{ textAlign: "center" }}>Ativa</th><th>Ordem · excluir</th></tr></thead>
        <tbody>
          {!cats.length && <tr><td colSpan={5} className="gc-mut">Nenhuma categoria criada ainda.</td></tr>}
          {cats.map((o) => { const l = todos.filter((m) => m.cat === o.id); return (
            <tr key={o.id}>
              <td><input defaultValue={o.nome} style={inp} aria-label={"Nome da categoria " + o.nome} onBlur={(e) => { const n = e.target.value.trim(); if (n && n !== o.nome) acao({ id: o.id, nome: n }); }} /></td>
              <td>{resumoPorGrupo(l, NOME_GRUPO) || <span className="gc-mut">— nenhum modelo —</span>}</td>
              <td style={{ textAlign: "right" }}>{l.length}</td>
              <td style={{ textAlign: "center" }}><input type="checkbox" checked={!!o.ativa} aria-label={"Ativa: " + o.nome} onChange={(e) => acao({ id: o.id, nome: o.nome, ativa: e.target.checked })} /></td>
              <td><button type="button" className="ds-btn ds-sm ds-ghost" title="Subir" onClick={() => mover(o, -1)}>▲</button><button type="button" className="ds-btn ds-sm ds-ghost" title="Descer" onClick={() => mover(o, 1)}>▼</button><button type="button" className="ds-btn ds-sm ds-ghost" title="Excluir" onClick={() => excluir(o, l.length)}>✕</button></td>
            </tr>); })}
        </tbody>
      </table>
      <div className="gc-novo">
        <input value={novo} onChange={(e) => setNovo(e.target.value)} placeholder="Nova categoria" style={{ ...inp, maxWidth: 320 }} aria-label="Nome da nova categoria" onKeyDown={(e) => { if (e.key === "Enter" && novo.trim()) { acao({ nome: novo }); setNovo(""); } }} />
        <button type="button" className="ds-btn ds-sm ds-pri" disabled={!novo.trim()} onClick={() => { acao({ nome: novo }); setNovo(""); }}>Adicionar</button>
      </div>

      <div className="ds-seclab" style={{ marginTop: 22 }}>Categorias do Syntech <Syn /></div>
      <p className="gc-mut">Vêm automáticas do cadastro do Syntech e são preservadas: não se edita aqui. Mostram em quantos anúncios do catálogo cada uma aparece hoje.</p>
      <table className="gc-sub gc-tab" style={{ maxWidth: 520 }}>
        <thead><tr><th>Categoria</th><th style={{ textAlign: "right" }}>Anúncios no catálogo</th></tr></thead>
        <tbody>{doSyntech.map(([nome, n]) => <tr key={nome}><td>{nome}</td><td style={{ textAlign: "right" }}>{prods ? n : "…"}</td></tr>)}</tbody>
      </table>
    </div>
  );
}
