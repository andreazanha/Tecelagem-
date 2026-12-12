// PÁGINA CATEGORIAS da Gestão de Catálogos: só as categorias (criar, renomear, ordenar, ativar, excluir) e quantos modelos há em
// cada uma, por grupo. Nada de lista de produtos: a categoria de cada modelo se escolhe na lista do grupo ou na ficha dele.
import { useEffect, useMemo, useState } from "react";
import { api, type LojaImagemProduto, type VisOpcao, type Vitrine, type VitrineDados } from "../api";
import { dialog } from "../ds/dialog";
import { Syn } from "../ds/Syn";
import { NOME_GRUPO } from "../components/grupos";
import { modelosDeTodosOsGrupos, resumoPorGrupo } from "../components/contagem";
import type { VisCtx } from "../components/useVisibilidade";

const inp = { height: 28, border: "1px solid #cfd7e3", borderRadius: 4, padding: "0 8px", font: "inherit", fontSize: 13.5, width: "100%", boxSizing: "border-box" } as const;

type Alvo = "interno" | "representante" | "cliente";
const ALVOS: { k: Alvo; nome: string }[] = [{ k: "cliente", nome: "Cliente" }, { k: "representante", nome: "Representante" }, { k: "interno", nome: "Interno" }];
const chaveNome = (n: string) => String(n || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/^linha\s+/, "").replace(/\s+/g, " ").trim();

// MENU DOS CATÁLOGOS: uma lista só (as do Syntech + as criadas aqui, sem repetir) com ordem e visibilidade em cada catálogo.
function MenuDosCatalogos({ v }: { v: VisCtx }) {
  const [dados, setDados] = useState<VitrineDados | null>(null);
  const [alvo, setAlvo] = useState<Alvo>("cliente");
  const [msg, setMsg] = useState("");
  const carregar = () => api.vitrineLer().then((d) => setDados(d.error ? null : d)).catch(() => setDados(null));
  useEffect(() => { carregar(); }, []);
  if (!dados) return <p className="gc-mut">Carregando o menu…</p>;
  const vit = dados.vitrine;
  const nomeDe = new Map(dados.categorias.map((c) => [c.key, c] as const));
  const ordemAtual = (a: Alvo) => { const o = vit.ordemMenu?.[a] || []; const g = vit.categorias.map((c) => c.key); return [...o.filter((k) => g.includes(k)), ...g.filter((k) => !o.includes(k))]; };
  const linhas = ordemAtual(alvo).filter((k) => nomeDe.has(k));
  const qtd = (k: string) => dados.produtos.filter((p) => p.categorias.includes(k)).length;
  async function salvar(novo: Vitrine) {
    const r = await api.vitrineSalvar(novo);
    if (!r.ok) { await dialog.erro("Não consegui salvar.", r.msg || r.error || ""); return; }
    setMsg("Salvo. Vale na hora no catálogo novo."); carregar();
  }
  const aparece = (k: string, a: Alvo) => { const c = vit.categorias.find((x) => x.key === k); return !!c && c.visivel !== false && !(c.ocultaEm || []).includes(a); };
  function alternar(k: string, a: Alvo, ligado: boolean) {
    salvar({ ...vit, categorias: vit.categorias.map((c) => c.key !== k ? c : { ...c, visivel: true, ocultaEm: ligado ? (c.ocultaEm || []).filter((x) => x !== a) : [...new Set([...(c.ocultaEm || []), a])] }) });
  }
  function mover(k: string, d: -1 | 1) {
    const l = ordemAtual(alvo); const i = l.indexOf(k), j = i + d; if (i < 0 || j < 0 || j >= l.length) return;
    [l[i], l[j]] = [l[j], l[i]];
    salvar({ ...vit, ordemMenu: { interno: vit.ordemMenu?.interno || [], representante: vit.ordemMenu?.representante || [], cliente: vit.ordemMenu?.cliente || [], [alvo]: l } });
  }
  const criadas = v.categorias || [];
  async function usarDoSyntech(nome: string) {
    const r = await api.visibilidadeLista({ tipo: "categoria", nome, usarDoSyntech: true });
    if (!r.ok) { await dialog.erro("Não consegui.", r.error || ""); return; }
    v.carregar(); carregar();
  }
  return (
    <>
      <div className="ds-seclab">Menu dos catálogos</div>
      <p className="gc-mut">Aqui você decide quais categorias aparecem no menu, em que ordem e para quem. As do Syntech continuam no cadastro original (não são alteradas) e não precisam ser recriadas. Uma categoria com o mesmo nome aparece só uma vez.</p>
      <div className="gc-sub" style={{ display: "flex", gap: 6, alignItems: "center", margin: "4px 0 8px" }}>
        <span className="gc-mut">Ordem do menu do catálogo:</span>
        {ALVOS.map((a) => <button key={a.k} type="button" className={"ds-btn ds-sm " + (alvo === a.k ? "ds-pri" : "ds-ghost")} onClick={() => setAlvo(a.k)}>{a.nome}</button>)}
        {msg && <span className="gc-mut" style={{ marginLeft: 8 }}>{msg}</span>}
      </div>
      <table className="gc-sub gc-tab">
        <colgroup><col /><col style={{ width: 130 }} /><col style={{ width: 100 }} />{ALVOS.map((a) => <col key={a.k} style={{ width: 100 }} />)}<col style={{ width: 90 }} /><col style={{ width: 210 }} /></colgroup>
        <thead><tr><th>Categoria</th><th>Origem</th><th style={{ textAlign: "right" }}>Anúncios</th>{ALVOS.map((a) => <th key={a.k} style={{ textAlign: "center" }}>No menu · {a.nome}</th>)}<th style={{ textAlign: "center" }}>Ordem ({ALVOS.find((a) => a.k === alvo)?.nome})</th><th>Vincular modelos</th></tr></thead>
        <tbody>
          {linhas.map((k, i) => { const c = nomeDe.get(k)!; const vinc = !c.extra ? criadas.find((o) => chaveNome(o.nome) === chaveNome(c.nome)) : null; return (
            <tr key={k}>
              <td><b>{c.nome}</b></td>
              <td>{c.extra ? "Criada aqui" : <>Syntech <Syn /></>}</td>
              <td style={{ textAlign: "right" }}>{qtd(k)}</td>
              {ALVOS.map((a) => <td key={a.k} style={{ textAlign: "center" }}><input type="checkbox" checked={aparece(k, a.k)} aria-label={`${c.nome} no menu do ${a.nome}`} onChange={(e) => alternar(k, a.k, e.target.checked)} /></td>)}
              <td style={{ textAlign: "center" }}><button type="button" className="ds-btn ds-sm ds-ghost" title="Subir" disabled={i === 0} onClick={() => mover(k, -1)}>▲</button><button type="button" className="ds-btn ds-sm ds-ghost" title="Descer" disabled={i === linhas.length - 1} onClick={() => mover(k, 1)}>▼</button></td>
              <td>{c.extra ? "Já vincula" : vinc ? "Já vincula" : <button type="button" className="ds-btn ds-sm" onClick={() => usarDoSyntech(c.nome)}>Usar para vincular modelos</button>}</td>
            </tr>); })}
        </tbody>
      </table>
      <p className="gc-mut">Categoria desmarcada some do menu e da página inicial daquele catálogo, mas os produtos continuam no catálogo e a página da categoria continua existindo. Nada disso muda o Syntech.</p>
    </>
  );
}

export default function PaginaCategorias({ v }: { v: VisCtx; prods?: LojaImagemProduto[] | null }) {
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
  return (
    <div className="gc-pag">
      <MenuDosCatalogos v={v} />
      <div className="ds-seclab" style={{ marginTop: 22 }}>Categorias criadas aqui</div>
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

    </div>
  );
}
