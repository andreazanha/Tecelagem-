// PÁGINA COLEÇÕES: coleções do catálogo com nome, descrição, imagem, ordem, estado (rascunho · publicada · futura) e os modelos
// dela, escolhidos de QUALQUER grupo (Normal, ED, KT, CL, PE). Coleção não é categoria. Embaixo, a vitrine "Coleção atual ·
// Clássicos · Edição Limitada" (rascunho e publicação) que já existia. O catálogo da loja ainda não lê estas coleções.
import { escrita } from "../../../src/escrita";
import { useMemo, useState } from "react";
import { api, type VisOpcao } from "../api";
import { dialog } from "../ds/dialog";
import { GRUPOS, NOME_GRUPO } from "../components/grupos";
import { modelosDeTodosOsGrupos, resumoPorGrupo, type ModeloDeGrupo } from "../components/contagem";
import { TelaColecoes, type V3 } from "../components/gestaoV3";
import type { GrupoModelo } from "../components/ModelosAgrupados";
import type { VisCtx } from "../components/useVisibilidade";

const inp = { height: 28, border: "1px solid #cfd7e3", borderRadius: 4, padding: "0 8px", font: "inherit", fontSize: 13.5, width: "100%", boxSizing: "border-box" } as const;
const ESTADO: Record<string, string> = { rascunho: "Rascunho", publicada: "Publicada", futura: "Futura (agendada)" };
const dataBR = (iso?: string | null) => (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split("-").reverse().join("/") : "");

export default function PaginaColecoes({ v, v3, grupos }: { v: VisCtx; v3: V3; grupos: GrupoModelo[] }) {
  const [novo, setNovo] = useState("");
  const [aberta, setAberta] = useState<number | null>(null);
  const [busca, setBusca] = useState("");
  const [marc, setMarc] = useState<Set<string>>(new Set());
  const [previa, setPrevia] = useState(false);
  const todos = useMemo(() => modelosDeTodosOsGrupos(v), [v.itens, v.grupoCfg, v.fichas]); // eslint-disable-line react-hooks/exhaustive-deps
  const cols = (v.colecoes || []) as VisOpcao[];
  const col = cols.find((c) => c.id === aberta) || null;
  async function acao(b: Omit<Parameters<typeof api.visibilidadeLista>[0], "tipo">) {
    try { const r = await api.visibilidadeLista({ tipo: "colecao", ...b }); if (!r.ok) await dialog.erro("Não consegui salvar.", (r as { msg?: string }).msg || r.error || ""); } catch (e) { await dialog.erro("Não consegui salvar.", (e as Error).message); }
    v.carregar();
  }
  async function mover(o: VisOpcao, d: -1 | 1) {
    const i = cols.findIndex((x) => x.id === o.id), outro = cols[i + d]; if (!outro) return;
    await acao({ id: o.id, nome: o.nome, ordem: outro.ordem }); await acao({ id: outro.id, nome: outro.nome, ordem: o.ordem });
  }
  async function excluir(o: VisOpcao, n: number) {
    if (await dialog.confirmar({ titulo: `Excluir a coleção "${o.nome}"?`, texto: n ? `${n} modelo(s) saem dela. Os produtos não mudam. Não dá para desfazer.` : "Não dá para desfazer.", okLabel: "Excluir", perigo: true })) { if (aberta === o.id) setAberta(null); acao({ id: o.id, nome: o.nome, excluir: true }); }
  }
  async function mexer(modelos: ModeloDeGrupo[], colecaoId: number | null) {
    try {
      for (const g of GRUPOS) {
        const ms = modelos.filter((m) => m.grupo === g).map((m) => m.modelo);
        if (!ms.length) continue;
        const r = await api.visibilidadeGrupoCfg(g, ms, { colecao_id: colecaoId });
        if (!r.ok) { await dialog.erro("Não consegui salvar.", r.msg || r.error || ""); break; }
      }
    } catch (e) { await dialog.erro("Não consegui salvar.", (e as Error).message); }
    setMarc(new Set()); v.carregar();
  }
  const chave = (m: ModeloDeGrupo) => m.grupo + ":" + m.modelo;
  const dela = col ? todos.filter((m) => m.col === col.id) : [];
  const q = busca.trim().toLowerCase();
  const candidatos = col ? todos.filter((m) => m.col !== col.id && (!q || m.nome.toLowerCase().includes(q) || m.ref.toLowerCase().includes(q))) : [];

  return (
    <div className="gc-pag">
      <div className="ds-seclab">Coleções do catálogo</div>
      <p className="gc-mut">Agrupam modelos de qualquer grupo (Normal, ED, KT, CL, PE) e não são categorias. Um modelo fica em uma coleção por vez, por grupo. Só as coleções Publicadas e ativas aparecem no catálogo novo (e só com os produtos que o público já pode ver). Rascunho e Futura nunca aparecem: a data da coleção futura é só lembrete, quem publica é você, mudando o estado para Publicada.</p>
      <table className="gc-sub gc-tab">
        <colgroup><col style={{ width: 230 }} /><col style={{ width: 190 }} /><col /><col style={{ width: 80 }} /><col style={{ width: 70 }} /><col style={{ width: 150 }} /></colgroup>
        <thead><tr><th>Nome</th><th>Estado</th><th>Modelos por grupo</th><th style={{ textAlign: "right" }}>Total</th><th style={{ textAlign: "center" }}>Ativa</th><th>Ordem · abrir · excluir</th></tr></thead>
        <tbody>
          {!cols.length && <tr><td colSpan={6} className="gc-mut">Nenhuma coleção criada ainda.</td></tr>}
          {cols.map((o) => { const l = todos.filter((m) => m.col === o.id); const est = o.estado || "publicada"; return (
            <tr key={o.id} className={aberta === o.id ? "gc-sel" : ""}>
              <td><input defaultValue={o.nome} style={inp} aria-label={"Nome da coleção " + o.nome} onBlur={(e) => { const n = e.target.value.trim(); if (n && n !== o.nome) acao({ id: o.id, nome: n }); }} /></td>
              <td><select style={{ ...inp, width: "auto" }} value={est} aria-label={"Estado de " + o.nome} onChange={(e) => acao({ id: o.id, nome: o.nome, estado: e.target.value })}>{Object.entries(ESTADO).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>{est === "futura" && <span className="gc-mut"> {dataBR(o.publica_em) || "sem data"}</span>}</td>
              <td>{resumoPorGrupo(l, NOME_GRUPO) || <span className="gc-mut">— nenhum modelo —</span>}</td>
              <td style={{ textAlign: "right" }}>{l.length}</td>
              <td style={{ textAlign: "center" }}><input type="checkbox" checked={!!o.ativa} aria-label={"Ativa: " + o.nome} onChange={(e) => acao({ id: o.id, nome: o.nome, ativa: e.target.checked })} /></td>
              <td><button type="button" className="ds-btn ds-sm ds-ghost" title="Subir" onClick={() => mover(o, -1)}>▲</button><button type="button" className="ds-btn ds-sm ds-ghost" title="Descer" onClick={() => mover(o, 1)}>▼</button><button type="button" className="ds-btn ds-sm ds-sec" onClick={() => { setAberta(aberta === o.id ? null : o.id); setMarc(new Set()); setPrevia(false); }}>{aberta === o.id ? "Fechar" : "Abrir"}</button><button type="button" className="ds-btn ds-sm ds-ghost" title="Excluir" onClick={() => excluir(o, l.length)}>✕</button></td>
            </tr>); })}
        </tbody>
      </table>
      <div className="gc-novo">
        <input value={novo} onChange={(e) => setNovo(e.target.value)} placeholder="Nova coleção" style={{ ...inp, maxWidth: 320 }} aria-label="Nome da nova coleção" onKeyDown={(e) => { if (e.key === "Enter" && novo.trim()) { acao({ nome: novo }); setNovo(""); } }} />
        <button type="button" className="ds-btn ds-sm ds-pri" disabled={!novo.trim()} onClick={() => { acao({ nome: novo }); setNovo(""); }}>Adicionar</button>
      </div>

      {col && (
        <div className="gc-col-det">
          <div className="ds-seclab" style={{ marginTop: 20 }}>Coleção: {col.nome}</div>
          <div className="gc-col-dados">
            <label>Descrição<textarea key={col.id + "d"} defaultValue={col.descricao || ""} maxLength={400} onBlur={(e) => { if (e.target.value !== (col.descricao || "")) acao({ id: col.id, nome: col.nome, descricao: e.target.value }); }} /></label>
            <label>Imagem (endereço https://…)<input key={col.id + "i"} style={inp} defaultValue={col.imagem || ""} onBlur={(e) => { if (e.target.value.trim() !== (col.imagem || "")) acao({ id: col.id, nome: col.nome, imagem: e.target.value.trim() }); }} />
              {col.imagem && <img src={col.imagem} alt="" className="gc-col-img" />}</label>
            {(col.estado || "publicada") === "futura" && <label>Publica em<input key={col.id + "p"} type="date" style={{ ...inp, width: 170 }} defaultValue={col.publica_em || ""} onBlur={(e) => { if (e.target.value !== (col.publica_em || "")) acao({ id: col.id, nome: col.nome, publica_em: e.target.value || null }); }} /></label>}
          </div>
          <div className="gc-col-listas">
            <div>
              <div className="gc-col-h"><b>Na coleção ({dela.length})</b><span style={{ flex: 1 }} /><button type="button" className="ds-btn ds-sm ds-sec" onClick={() => setPrevia((x) => !x)}>{previa ? "Fechar prévia" : "Prévia"}</button></div>
              {previa && <div className="gc-col-previa"><b>{col.nome}</b><span className="gc-mut"> · {ESTADO[col.estado || "publicada"]}</span>{col.descricao && <p>{col.descricao}</p>}{col.imagem && <img src={col.imagem} alt="" />}<p className="gc-mut">{dela.map((m) => m.nome + " (" + NOME_GRUPO[m.grupo] + ")").join(" · ") || "Nenhum modelo ainda."}</p></div>}
              <table className="gc-sub"><colgroup><col style={{ width: 70 }} /><col /><col style={{ width: 110 }} /><col style={{ width: 90 }} /></colgroup>
                <thead><tr><th>Grupo</th><th>Modelo</th><th>Ref.</th><th /></tr></thead>
                <tbody>{!dela.length && <tr><td colSpan={4} className="gc-mut">Nenhum modelo.</td></tr>}{dela.map((m) => <tr key={chave(m)}><td>{NOME_GRUPO[m.grupo]}</td><td><b>{escrita(m.nome)}</b></td><td>{m.ref}</td><td><button type="button" className="ds-btn ds-sm ds-sec" onClick={() => mexer([m], null)}>Tirar</button></td></tr>)}</tbody></table>
            </div>
            <div>
              <div className="gc-col-h"><b>Adicionar modelos</b><span style={{ flex: 1 }} /><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar nome ou referência…" style={{ ...inp, width: 220 }} aria-label="Buscar modelo para adicionar" /><button type="button" className="ds-btn ds-sm ds-pri" disabled={!marc.size} onClick={() => mexer(todos.filter((m) => marc.has(chave(m))), col.id)}>Adicionar {marc.size || ""}</button></div>
              <div className="gc-col-rol"><table className="gc-sub"><colgroup><col style={{ width: 34 }} /><col style={{ width: 70 }} /><col /><col style={{ width: 110 }} /><col style={{ width: 150 }} /></colgroup>
                <thead><tr><th /><th>Grupo</th><th>Modelo</th><th>Ref.</th><th>Hoje em</th></tr></thead>
                <tbody>{candidatos.map((m) => { const atual = cols.find((c) => c.id === m.col)?.nome; return <tr key={chave(m)}><td><input type="checkbox" aria-label={"Escolher " + m.nome + " " + NOME_GRUPO[m.grupo]} checked={marc.has(chave(m))} onChange={() => setMarc((s) => { const n = new Set(s); if (n.has(chave(m))) n.delete(chave(m)); else n.add(chave(m)); return n; })} /></td><td>{NOME_GRUPO[m.grupo]}</td><td><b>{escrita(m.nome)}</b></td><td>{m.ref}</td><td className="gc-mut">{atual || "—"}</td></tr>; })}</tbody></table></div>
            </div>
          </div>
        </div>
      )}

      <div className="ds-seclab" style={{ marginTop: 26 }}>Vitrine: coleção atual, clássicos e edição limitada</div>
      <p className="gc-mut">Em qual seção da loja cada modelo aparece, com rascunho da próxima coleção e publicação. Já existia; a Outlet agora se chama Edição Limitada.</p>
      <div className="gc-vit"><TelaColecoes v3={v3} grupos={grupos} /></div>
    </div>
  );
}
