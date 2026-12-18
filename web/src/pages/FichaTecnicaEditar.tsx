// FICHA TÉCNICA — EDIÇÃO (Fase 3): cabeçalho e rodapé fixos, abas, rascunho + aprovação com versão.
// Peso, tempo e galga valem SEMPRE desta ficha. Custo: só administrador. Não dá baixa no estoque e não mexe no Syntech.
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, type FichaCusto, type FichaDados, type FichaHist, type FichaListaLinha, type FichaOpcoes, type FichaTecItem } from "../api";
import { dialog } from "../ds/dialog";

const ABAS = ["Geral", "Matérias-primas", "Produção", "Acabamentos", "Composição", "Custos", "Etiquetas", "Histórico"] as const;
type Aba = (typeof ABAS)[number];
const TIPOS_MAT = ["Fio principal", "Fio secundário", "Fio adicional", "Forro", "Zíper", "Linha de costura", "Enchimento", "Pompom", "Franja", "Tassel", "Etiqueta de composição", "Etiqueta decorativa", "Embalagem", "Outros"];
const TIPOS_ACAB = ["Franja", "Pompom", "Tassel", "Barra", "Zíper", "Forro", "Etiquetas", "Outros"];
const VAZIO: FichaDados = {
  geral: { colecao: "", categoria: "", descricao_tecnica: "", setor_tecelagem: "", programa_maquina: "", obs_fabricacao: "" },
  producao: { maquina: "", galga: "", parte: "", programa: "", tempo_tecelagem: null, qtd_partes: null, peso_parte: null, peso_total: null, tempo_passadoria: null, tempo_corte: null, tempo_revisao: null, obs_tecnicas: "", instrucoes: "" },
  materiais: [], acabamentos: [], composicao: { excecoes: [] }, custos: { passadoria: null, corte: null, costura: null, embalagem: null, acabamento: null, outros: null },
};
const dh = (v: string | null | undefined) => {
  const m = String(v || "").match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return v || "—";
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
};
const brl = (n: number | null | undefined) => (n == null ? "—" : n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
const nu = (n: number | null | undefined, c = 3) => (n == null ? "—" : n.toLocaleString("pt-BR", { minimumFractionDigits: 0, maximumFractionDigits: c }));
const toNum = (v: string): number | null => { if (v === "") return null; const x = Number(v.replace(",", ".")); return Number.isFinite(x) ? x : null; };

function Campo({ k, children, syntech }: { k: string; children: React.ReactNode; syntech?: boolean }) {
  return <div className="ds-field"><label>{k}{syntech && <span className="ds-badge ds-tec" style={{ marginLeft: 6, padding: "0 6px", fontSize: 10.5 }}>Syntech</span>}</label>{children}</div>;
}
function Num({ v, on, ph }: { v: number | null; on: (n: number | null) => void; ph?: string }) {
  return <input type="number" step="any" min="0" value={v ?? ""} placeholder={ph} onChange={(e) => on(toNum(e.target.value))} />;
}

export default function FichaTecnicaEditar() {
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const ref = sp.get("ref") || "", tamanho = sp.get("tamanho") || "";
  const [it, setIt] = useState<FichaTecItem | null>(null);
  const [op, setOp] = useState<FichaOpcoes | null>(null);
  const [d, setD] = useState<FichaDados>(VAZIO);
  const [orig, setOrig] = useState("");
  const [em, setEm] = useState<string | null>(null);
  const [aba, setAba] = useState<Aba>("Geral");
  const [erro, setErro] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [custo, setCusto] = useState<FichaCusto | null>(null);
  const [hist, setHist] = useState<FichaHist | null>(null);
  const [replicar, setReplicar] = useState(false);
  const topo = useRef<HTMLDivElement>(null);
  const sujo = !!it && JSON.stringify(d) !== orig;

  function carregar() {
    setIt(null); setErro("");
    api.fichaTecItem(ref, tamanho).then((r) => {
      setIt(r); setD(r.dados); setEm(r.ficha?.atualizado_em ?? null); setCusto(r.custo); setHist(null);
      setOrig(r.sugestao || !r.ficha ? JSON.stringify(VAZIO) : JSON.stringify(r.dados));
    }).catch((e) => setErro((e as Error).message || "Não consegui carregar a ficha."));
  }
  useEffect(() => { carregar(); /* eslint-disable-next-line */ }, [ref, tamanho]);
  useEffect(() => { api.fichaTecOpcoes().then(setOp).catch(() => {}); }, []);

  // aviso de alterações não salvas: fechar a aba, atualizar a página ou clicar em qualquer link do sistema
  useEffect(() => {
    if (!sujo) return;
    const antes = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    const clique = (e: MouseEvent) => {
      const a = (e.target as HTMLElement | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.origin !== location.origin) return;
      if (!window.confirm("Há alterações não salvas nesta ficha. Sair mesmo assim?")) { e.preventDefault(); e.stopPropagation(); }
    };
    window.addEventListener("beforeunload", antes); document.addEventListener("click", clique, true);
    return () => { window.removeEventListener("beforeunload", antes); document.removeEventListener("click", clique, true); };
  }, [sujo]);

  // custo ao vivo (só administrador): pergunta ao servidor com o que está na tela
  useEffect(() => {
    if (aba !== "Custos" || !it?.admin) return;
    const t = setTimeout(() => { api.fichaTecCusto(d).then((r) => setCusto(r.custo)).catch(() => {}); }, 350);
    return () => clearTimeout(t);
  }, [aba, d, it?.admin]);
  useEffect(() => {
    if (aba !== "Histórico" || !it?.ficha || hist) return;
    api.fichaTecHistorico(it.ficha.id).then(setHist).catch(() => {});
  }, [aba, it?.ficha, hist]);

  const set = <K extends keyof FichaDados>(k: K, v: FichaDados[K]) => setD((x) => ({ ...x, [k]: v }));
  const setG = (k: keyof FichaDados["geral"], v: string) => set("geral", { ...d.geral, [k]: v });
  const setP = <K extends keyof FichaDados["producao"]>(k: K, v: FichaDados["producao"][K]) => set("producao", { ...d.producao, [k]: v });
  const idx = it ? it.irmaos.findIndex((x) => x.tamanho.toUpperCase().replace(/\s/g, "") === (it.linha.tamanho || "").toUpperCase().replace(/\s/g, "")) : -1;
  const ant = idx > 0 ? it!.irmaos[idx - 1] : null, prox = idx >= 0 && it && idx < it.irmaos.length - 1 ? it.irmaos[idx + 1] : null;
  const ir = (x: { ref: string; tamanho: string }) => nav(`/ficha-tecnica/editar?ref=${encodeURIComponent(x.ref)}&tamanho=${encodeURIComponent(x.tamanho)}`);
  const podeSair = () => !sujo || window.confirm("Há alterações não salvas nesta ficha. Sair mesmo assim?");

  async function salvar(): Promise<boolean> {
    if (!it) return false;
    setOcupado(true);
    try {
      const r = await api.fichaTecSalvar({ ref, tamanho: it.linha.tamanho, dados: d, atualizado_em: em });
      if (r.voltou_para_rascunho) dialog.avisar("Ficha voltou para rascunho", "Você alterou uma ficha aprovada. As versões aprovadas continuam guardadas; a nova precisa ser aprovada de novo.");
      const novo = await api.fichaTecItem(ref, it.linha.tamanho);
      setIt(novo); setD(novo.dados); setOrig(JSON.stringify(novo.dados)); setEm(novo.ficha?.atualizado_em ?? null); setCusto(novo.custo); setHist(null);
      return true;
    } catch (e) { dialog.erro("Não foi possível salvar", (e as Error).message); return false; } finally { setOcupado(false); }
  }
  async function salvarEProximo() { if (await salvar()) { if (prox) ir(prox); else nav("/ficha-tecnica"); } }
  async function aprovar() {
    if (!it) return;
    if (sujo && !(await salvar())) return;
    const f = (await api.fichaTecItem(ref, it.linha.tamanho)).ficha;
    if (!f) return;
    const motivo = await dialog.perguntar(`Aprovar esta ficha como versão ${f.versao_atual + 1}? Depois de aprovada, ela passa a valer. Escreva o motivo (opcional):`, "");
    if (motivo === null) return;
    setOcupado(true);
    try { await api.fichaTecAprovar(f.id, motivo); carregar(); dialog.sucesso("Ficha aprovada", `Versão ${f.versao_atual + 1} guardada.`); } catch (e) { dialog.erro("Não foi possível aprovar", (e as Error).message); } finally { setOcupado(false); }
  }

  if (erro) return <div className="ds-fx"><div className="ds-cc-bloco"><div className="ds-cc-vazio">{erro} <Link to="/ficha-tecnica">Voltar à lista</Link></div></div></div>;
  if (!it) return <div className="ds-fx"><div className="ds-cc-vazio">Carregando a ficha…</div></div>;
  const l = it.linha, f = it.ficha;
  const sit = !f ? ["ds-lib", "Sem ficha (nova)"] : f.situacao === "aprovada" ? ["ds-prod", `Aprovada v${f.versao_atual}`] : ["ds-paus", f.versao_atual ? `Rascunho (base v${f.versao_atual})` : "Rascunho"];
  const abasVis = ABAS.filter((a) => a !== "Custos" || it.admin);

  return (
    <div className="ds-cc" ref={topo}>
      <div className="ds-cc-fixo">
        <div className="ds-cc-hd">
          <div style={{ width: 54, height: 54, background: "#fff", borderRadius: 3, overflow: "hidden", flex: "0 0 auto" }}>{l.foto ? <img src={l.foto} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }} /> : null}</div>
          <div className="ds-cc-nome"><h1>{l.nome_modelo} · {l.tipo} {l.tamanho.replace("X", " × ")}</h1>
            <div className="ds-cc-rz">Referência {l.ref} · modelo {l.modelo}</div></div>
          <div className="ds-cc-meta"><span><b>Situação:</b> <span className={"ds-badge " + sit[0]} style={{ marginLeft: 4 }}>{sit[1]}</span></span><span><b>Atualizada:</b> {f?.atualizado_em ? dh(f.atualizado_em) : "—"}</span><span><b>Usuário:</b> {f?.atualizado_por || "—"}</span></div>
          <div className="ds-cc-acoes">
            <button className="ds-btn ds-sm ds-sec" disabled={!ant} onClick={() => podeSair() && ant && ir(ant)}>◂ Anterior{ant ? ` (${ant.tamanho.replace("X", "×")})` : ""}</button>
            <button className="ds-btn ds-sm ds-sec" disabled={!prox} onClick={() => podeSair() && prox && ir(prox)}>Próximo{prox ? ` (${prox.tamanho.replace("X", "×")})` : ""} ▸</button>
            <Link to="/ficha-tecnica" className="ds-btn ds-sm ds-sec" style={{ textDecoration: "none" }}>Voltar à lista</Link>
          </div>
        </div>
        <div className="ds-cc-abas"><div className="ds-cc-abas-l">{abasVis.map((a) => <button key={a} className={"ds-cc-aba" + (aba === a ? " ds-on" : "")} onClick={() => setAba(a)}>{a}</button>)}</div></div>
      </div>

      <div className="ds-cc-corpo" style={{ minHeight: 360 }}>
        {it.sugestao && <div className="ds-cc-aviso" style={{ border: "1px solid var(--ds-line)" }}>Ficha ainda não criada. Galga, tempo e peso abaixo são sugestões dos cadastros atuais: confira e salve para criar a ficha.</div>}
        {aba === "Geral" && <AbaGeral it={it} d={d} setG={setG} op={op} onMudou={carregar} />}
        {aba === "Matérias-primas" && <AbaMateriais d={d} set={set} op={op} admin={it.admin} />}
        {aba === "Produção" && <AbaProducao d={d} setP={setP} op={op} />}
        {aba === "Acabamentos" && <AbaAcabamentos d={d} set={set} op={op} />}
        {aba === "Composição" && <AbaComposicao it={it} d={d} op={op} sujo={sujo} set={set} />}
        {aba === "Custos" && it.admin && <AbaCustos d={d} set={set} custo={custo} />}
        {aba === "Etiquetas" && <div className="ds-cc-bloco"><h3>Etiquetas</h3><div className="ds-cc-vazio">Modelos de etiqueta e Private Label entram na Fase 5. A impressão atual não foi alterada.</div></div>}
        {aba === "Histórico" && <AbaHistorico f={f} hist={hist} />}
      </div>

      <div className="ds-cc-rodape">
        <span style={{ marginRight: "auto", fontSize: 12.5, color: sujo ? "var(--ds-orange-ink, #B45309)" : "var(--ds-muted)" }}>{sujo ? "● Há alterações não salvas" : f ? "Tudo salvo" : ""}</span>
        <button className="ds-btn ds-sec" onClick={() => podeSair() && nav("/ficha-tecnica")}>Cancelar</button>
        <button className="ds-btn ds-sec" disabled={ocupado || !f || sujo} title={!f ? "Salve a ficha antes de copiar" : sujo ? "Salve antes de copiar" : "Copiar esta ficha para outro tamanho ou produto"} onClick={() => setReplicar(true)}>Copiar ficha…</button>
        <button className="ds-btn ds-sec" disabled={ocupado || !sujo} onClick={salvar}>Salvar</button>
        <button className="ds-btn ds-sec" disabled={ocupado || (!sujo && !prox)} onClick={salvarEProximo}>Salvar e próximo</button>
        <button className="ds-btn ds-pri" disabled={ocupado || !it.pode_aprovar || (!!f && f.situacao === "aprovada" && !sujo)} title={!it.pode_aprovar ? "Você não tem a função de aprovar fichas" : ""} onClick={aprovar}>Aprovar ficha</button>
      </div>
      {replicar && f && <JanelaReplicar origem={l} fichaId={f.id} onFechar={() => setReplicar(false)} onFeito={() => { setReplicar(false); }} />}
    </div>
  );
}

function AbaComposicao({ it, d, op, sujo, set }: { it: FichaTecItem; d: FichaDados; op: FichaOpcoes | null; sujo: boolean; set: <K extends keyof FichaDados>(k: K, v: FichaDados[K]) => void }) {
  const ex = d.composicao.excecoes;
  const upEx = (i: number, p: Partial<FichaDados["composicao"]["excecoes"][number]>) => set("composicao", { excecoes: ex.map((e, j) => (j === i ? { ...e, ...p } : e)) });
  const [fios, setFios] = useState<{ id: string; nome: string; fibras: { fibra: string; perc: number }[] }[] | null>(null);
  const [pode, setPode] = useState(false);
  const [edit, setEdit] = useState<{ id: string; linhas: { fibra: string; perc: string }[] } | null>(null);
  const [calc, setCalc] = useState(it.composicao_calc);
  const carregar = () => api.fichaTecFiosFibras().then((r) => { setFios(r.fios); setPode(r.pode_editar); }).catch(() => {});
  useEffect(() => { carregar(); }, []);
  const usados = [...new Set(d.materiais.filter((m) => m.fonte === "fio" && m.ref_id).map((m) => m.ref_id))];
  // recalcula na hora com o que está na tela (mesma conta do servidor)
  useEffect(() => {
    if (!fios) return;
    const peso = new Map<string, number>(); const avisos: string[] = []; let total = 0;
    for (const m of d.materiais) {
      if (m.fonte !== "fio") continue;
      const f = fios.find((x) => x.id === m.ref_id); const nome = f?.nome || op?.fios.find((x) => x.id === m.ref_id)?.nome || "Fio";
      if (m.qtd == null || m.qtd <= 0) { avisos.push(nome + ": sem quantidade"); continue; }
      if (!f || !f.fibras.length) { avisos.push(nome + ": fibras do fio não cadastradas"); continue; }
      total += m.qtd; for (const x of f.fibras) peso.set(x.fibra, (peso.get(x.fibra) || 0) + (m.qtd * x.perc) / 100);
    }
    const fibras = total > 0 ? [...peso.entries()].map(([fibra, p]) => ({ fibra, perc: Math.round((p / total) * 1000) / 10 })).sort((x, y) => y.perc - x.perc) : [];
    setCalc({ fibras, texto: fibras.map((x) => String(x.perc).replace(".", ",") + "% " + x.fibra).join(" / "), completa: !avisos.length && fibras.length > 0, avisos });
  }, [d.materiais, fios, op]);
  async function gravar() {
    if (!edit) return;
    try { await api.fichaTecSalvarFibras(edit.id, edit.linhas.map((l) => ({ fibra: l.fibra.trim(), perc: Number(l.perc.replace(",", ".")) })).filter((l) => l.fibra && l.perc > 0)); setEdit(null); carregar(); dialog.sucesso("Fibras salvas"); }
    catch (e) { dialog.erro("Não foi possível salvar as fibras", (e as Error).message); }
  }
  const igual = calc.completa && it.composicao_syntech && calc.texto.replace(/\s/g, "").toUpperCase().replace(/Ê/g, "E") === it.composicao_syntech.replace(/\s/g, "").toUpperCase().replace(/Ê/g, "E");
  return (
    <div className="ds-cc-blocos">
      <section className="ds-cc-bloco"><h3>Composição da ficha</h3><div className="ds-cc-campos">
        <div className="ds-cc-campo"><div className="k">Calculada pelos fios desta ficha</div><div className="v">{calc.texto || "—"}</div></div>
        <div className="ds-cc-campo"><div className="k">Composição no Syntech <span className="ds-badge ds-tec" style={{ padding: "0 6px", fontSize: 10.5 }}>Syntech</span></div><div className="v">{it.composicao_syntech || "—"}</div></div>
      </div>
        {calc.avisos.map((x) => <div key={x} className="ds-cc-aviso">{x}</div>)}
        {calc.completa && !igual && it.composicao_syntech && <div className="ds-cc-aviso">A composição calculada é diferente da do Syntech. Confira antes de aprovar a ficha.</div>}
        {calc.completa && igual && <div className="ds-cc-nota"><div className="q">Bate com a composição do Syntech.</div></div>}
        <div className="ds-cc-nota"><div className="q">A composição é calculada pelo peso de cada fio (quantidade líquida na aba Matérias-primas) e vale como parte da ficha: é aprovada junto com ela{sujo ? ". Salve a ficha para guardar." : "."} A etiqueta só passa a usar esta composição numa fase futura, depois da sua aprovação.</div></div>
      </section>
      <section className="ds-cc-bloco" style={{ gridColumn: "1 / -1" }}><h3>Exceções por cor</h3>
        <div className="ds-cc-aviso">Use só quando uma cor tem composição diferente da calculada acima (ex.: cor com outro fio). A cor sem exceção usa a composição da ficha. As exceções são aprovadas junto com a ficha.</div>
        <table className="ds-cc-tab"><thead><tr><th>Cor</th><th>Fibras (devem somar 100%)</th><th>Motivo</th><th /></tr></thead><tbody>
          {ex.length === 0 && <tr><td colSpan={4} className="ds-cc-vazio">Nenhuma exceção: todas as cores usam a composição da ficha.</td></tr>}
          {ex.map((e, i) => <tr key={i}>
            <td><select value={e.cor} onChange={(ev) => upEx(i, { cor: ev.target.value })}><option value="">Escolha…</option>{it.cores_syntech.map((c) => <option key={c}>{c}</option>)}</select></td>
            <td>{e.fibras.map((f, k) => <span key={k} style={{ display: "inline-flex", gap: 4, marginRight: 8 }}>
              <input value={f.fibra} placeholder="Fibra" style={{ width: 110 }} onChange={(ev) => upEx(i, { fibras: e.fibras.map((x, j) => (j === k ? { ...x, fibra: ev.target.value } : x)) })} />
              <input type="number" value={f.perc || ""} placeholder="%" style={{ width: 64 }} onChange={(ev) => upEx(i, { fibras: e.fibras.map((x, j) => (j === k ? { ...x, perc: Number(ev.target.value) || 0 } : x)) })} />
              <button className="ds-btn ds-sm ds-danger" onClick={() => upEx(i, { fibras: e.fibras.filter((_, j) => j !== k) })}>×</button></span>)}
              <button className="ds-btn ds-sm ds-out" onClick={() => upEx(i, { fibras: [...e.fibras, { fibra: "", perc: 0 }] })}>+ Fibra</button></td>
            <td><input value={e.motivo} onChange={(ev) => upEx(i, { motivo: ev.target.value })} /></td>
            <td className="r"><button className="ds-btn ds-sm ds-danger" onClick={() => set("composicao", { excecoes: ex.filter((_, j) => j !== i) })}>Remover</button></td></tr>)}
        </tbody></table>
        <div style={{ padding: 10, borderTop: "1px solid var(--ds-line)" }}><button className="ds-btn ds-sm ds-out" onClick={() => set("composicao", { excecoes: [...ex, { cor: "", motivo: "", fibras: [{ fibra: "", perc: 0 }] }] })}>+ Adicionar exceção de cor</button></div>
      </section>
      <section className="ds-cc-bloco"><h3>Fibras dos fios usados</h3>
        <table className="ds-cc-tab"><thead><tr><th>Fio</th><th>Fibras</th><th /></tr></thead><tbody>
          {usados.length === 0 && <tr><td colSpan={3} className="ds-cc-vazio">Adicione fios na aba Matérias-primas.</td></tr>}
          {usados.map((id) => { const f = fios?.find((x) => x.id === id); const nome = f?.nome || op?.fios.find((x) => x.id === id)?.nome || id;
            return <tr key={id}><td><b>{nome}</b></td><td>{f?.fibras.length ? f.fibras.map((x) => x.perc + "% " + x.fibra).join(" / ") : <span style={{ color: "var(--ds-red)" }}>não cadastradas</span>}</td>
              <td className="r">{pode && <button className="ds-btn ds-sm ds-sec" onClick={() => setEdit({ id, linhas: f?.fibras.length ? f.fibras.map((x) => ({ fibra: x.fibra, perc: String(x.perc) })) : [{ fibra: "", perc: "" }] })}>Editar fibras</button>}</td></tr>; })}
        </tbody></table>
        {!pode && <div className="ds-cc-nota"><div className="q">Só quem tem a função de aprovar fichas cadastra as fibras dos fios.</div></div>}
        {edit && <div style={{ padding: 12, borderTop: "1px solid var(--ds-line)" }}>
          {edit.linhas.map((l, k) => <div key={k} style={{ display: "flex", gap: 8, marginBottom: 6 }}>
            <input placeholder="Fibra (ex.: Poliéster)" value={l.fibra} onChange={(e) => setEdit({ ...edit, linhas: edit.linhas.map((x, j) => (j === k ? { ...x, fibra: e.target.value } : x)) })} style={{ flex: 1 }} />
            <input placeholder="%" type="number" value={l.perc} onChange={(e) => setEdit({ ...edit, linhas: edit.linhas.map((x, j) => (j === k ? { ...x, perc: e.target.value } : x)) })} style={{ width: 80 }} />
            <button className="ds-btn ds-sm ds-danger" onClick={() => setEdit({ ...edit, linhas: edit.linhas.filter((_, j) => j !== k) })}>Remover</button></div>)}
          <div style={{ display: "flex", gap: 8 }}><button className="ds-btn ds-sm ds-out" onClick={() => setEdit({ ...edit, linhas: [...edit.linhas, { fibra: "", perc: "" }] })}>+ Fibra</button><span style={{ flex: 1 }} /><button className="ds-btn ds-sm ds-sec" onClick={() => setEdit(null)}>Cancelar</button><button className="ds-btn ds-sm ds-pri" onClick={gravar}>Salvar fibras</button></div>
          <div className="ds-muted" style={{ fontSize: 12, marginTop: 6 }}>As fibras precisam somar 100%. Vale para todas as fichas que usam este fio.</div></div>}
      </section>
    </div>
  );
}

function AbaGeral({ it, d, setG, op, onMudou }: { it: FichaTecItem; d: FichaDados; setG: (k: keyof FichaDados["geral"], v: string) => void; op: FichaOpcoes | null; onMudou: () => void }) {
  const l = it.linha; const f = it.ficha;
  const [cand, setCand] = useState<FichaListaLinha[] | null>(null);
  const [sel, setSel] = useState("");
  useEffect(() => { if (f) api.fichaLista().then((r) => setCand(r.linhas.filter((x) => x.modelo === l.modelo && x.tipo === l.tipo && x.tamanho_chave === l.tamanho_chave && x.ref !== l.ref && !x.ficha_id))).catch(() => {}); }, [f, l]);
  async function vincular() {
    if (!f || !sel) return;
    if (!(await dialog.confirmarTexto(`Vincular ${sel} a esta ficha? As duas referências passarão a usar a MESMA ficha: qualquer alteração vale para ambas.`))) return;
    try { await api.fichaTecVincular(f.id, sel, l.tamanho); onMudou(); } catch (e) { dialog.erro("Não foi possível vincular", (e as Error).message); }
  }
  async function desvincular(ref: string) {
    if (!f) return;
    if (!(await dialog.confirmarTexto(`Desvincular ${ref} desta ficha? Ela volta a ficar sem ficha.`))) return;
    try { await api.fichaTecDesvincular(f.id, ref, l.tamanho); onMudou(); } catch (e) { dialog.erro("Não foi possível desvincular", (e as Error).message); }
  }
  return (
    <div className="ds-cc-blocos">
      <section className="ds-cc-bloco"><h3>Identificação</h3><div className="ds-cc-campos">
        {[["Modelo", l.nome_modelo], ["Referência", l.ref], ["Tipo de produto", l.tipo], ["Tamanho", l.tamanho.replace("X", " × ")], ["Composição", it.composicao_syntech || "—"]].map(([k, v]) => (
          <div className="ds-cc-campo" key={k}><div className="k">{k} <span className="ds-badge ds-tec" style={{ padding: "0 6px", fontSize: 10.5 }}>Syntech</span></div><div className="v">{v}</div></div>))}
        <div className="ds-cc-campo"><div className="k">Categoria comercial</div><div className="v">{({ normal: "Normal", kt: "KT", ed: "ED", cl: "CL", pe: "PE" } as Record<string, string>)[l.grupo] || "—"}</div></div>
      </div><div className="ds-cc-nota"><div className="q">Os dados do Syntech são só de leitura aqui; a ficha não altera o cadastro de lá.</div></div></section>
      <section className="ds-cc-bloco"><h3>Dados da Big Tricot</h3><div style={{ padding: 12, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        <Campo k="Coleção"><input value={d.geral.colecao} onChange={(e) => setG("colecao", e.target.value)} /></Campo>
        <Campo k="Categoria"><input value={d.geral.categoria} onChange={(e) => setG("categoria", e.target.value)} /></Campo>
        <Campo k="Setor de tecelagem"><input value={d.geral.setor_tecelagem} onChange={(e) => setG("setor_tecelagem", e.target.value)} /></Campo>
        <Campo k="Programa utilizado na máquina"><input value={d.geral.programa_maquina} onChange={(e) => setG("programa_maquina", e.target.value)} /></Campo>
        <div style={{ gridColumn: "1 / -1" }}><Campo k="Descrição técnica"><textarea rows={2} value={d.geral.descricao_tecnica} onChange={(e) => setG("descricao_tecnica", e.target.value)} /></Campo></div>
        <div style={{ gridColumn: "1 / -1" }}><Campo k="Observações de fabricação"><textarea rows={2} value={d.geral.obs_fabricacao} onChange={(e) => setG("obs_fabricacao", e.target.value)} /></Campo></div>
      </div></section>
      <section className="ds-cc-bloco" style={{ gridColumn: "1 / -1" }}><h3>Referências que usam esta ficha</h3>
        {!f ? <div className="ds-cc-vazio">Salve a ficha para poder vincular outras referências a ela.</div> : <>
          <table className="ds-cc-tab"><tbody>{it.refs.map((r) => (
            <tr key={r.ref}><td><b>{r.ref}</b></td><td>{r.ref === l.ref ? "esta referência" : "compartilha esta ficha"}</td><td className="r">{r.ref !== l.ref && <button className="ds-btn ds-sm ds-sec" onClick={() => desvincular(r.ref)}>Desvincular</button>}</td></tr>))}</tbody></table>
          <div style={{ display: "flex", gap: 8, padding: 10, alignItems: "center", borderTop: "1px solid var(--ds-line)" }}>
            <span style={{ fontSize: 13 }}>Vincular outra referência do mesmo modelo, tipo e tamanho:</span>
            <select value={sel} onChange={(e) => setSel(e.target.value)} style={{ height: 30 }}><option value="">{cand ? (cand.length ? "Escolha…" : "Nenhuma disponível") : "Carregando…"}</option>{(cand || []).map((c) => <option key={c.ref} value={c.ref}>{c.ref}</option>)}</select>
            <button className="ds-btn ds-sm ds-out" disabled={!sel} onClick={vincular}>Vincular…</button>
            {it.refs.length > 1 && <span className="ds-badge ds-fora">Ficha compartilhada: salvar muda {it.refs.map((r) => r.ref).join(" e ")}</span>}
          </div></>}
      </section>
    </div>
  );
}

function AbaMateriais({ d, set, op, admin }: { d: FichaDados; set: <K extends keyof FichaDados>(k: K, v: FichaDados[K]) => void; op: FichaOpcoes | null; admin: boolean }) {
  const lin = d.materiais;
  const up = (i: number, p: Partial<FichaDados["materiais"][number]>) => set("materiais", lin.map((m, j) => (j === i ? { ...m, ...p } : m)));
  const escolher = (i: number, v: string) => { const [fonte, id] = v.split(":"); up(i, { fonte: fonte === "fio" ? "fio" : "material", ref_id: id || "" }); };
  const adicionar = () => set("materiais", [...lin, { fonte: "fio", ref_id: "", tipo: "Fio principal", qtd: null, perda_pct: null, obs: "" }]);
  return (
    <div className="ds-cc-bloco"><h3>Matérias-primas de uma unidade deste tamanho</h3>
      <div className="ds-cc-aviso">O consumo é só deste tamanho. Qtd líquida = o que vai na peça; qtd bruta = líquida + perda. Esta ficha não dá baixa no estoque.</div>
      <div style={{ overflowX: "auto" }}><table className="ds-cc-tab">
        <thead><tr><th>Função</th><th>Material / fio</th><th>Código</th><th>Un.</th><th className="r">Qtd líquida</th><th className="r">Perda %</th><th className="r">Qtd bruta</th>{admin && <><th className="r">Custo unit.</th><th className="r">Custo total</th></>}<th /></tr></thead>
        <tbody>
          {lin.length === 0 && <tr><td colSpan={admin ? 10 : 8} className="ds-cc-vazio">Nenhum material ainda.</td></tr>}
          {lin.map((m, i) => {
            const fio = m.fonte === "fio" ? op?.fios.find((x) => x.id === m.ref_id) : null;
            const mat = m.fonte === "material" ? op?.materiais.find((x) => x.id === m.ref_id) : null;
            const un = m.fonte === "fio" ? "kg" : mat?.unidade || "un";
            const bruto = m.qtd != null ? m.qtd / (1 - (m.perda_pct || 0) / 100) : null;
            const preco = fio ? fio.preco : mat ? mat.preco : null;
            return (
              <tr key={i}>
                <td><select value={m.tipo} onChange={(e) => up(i, { tipo: e.target.value })}>{TIPOS_MAT.map((t) => <option key={t}>{t}</option>)}</select></td>
                <td><select value={m.ref_id ? m.fonte + ":" + m.ref_id : ""} onChange={(e) => escolher(i, e.target.value)} style={{ minWidth: 0, width: 190 }}><option value="">Escolha…</option>
                  <optgroup label="Fios">{(op?.fios || []).map((x) => <option key={x.id} value={"fio:" + x.id}>{x.nome}</option>)}</optgroup>
                  <optgroup label="Materiais">{(op?.materiais || []).map((x) => <option key={x.id} value={"material:" + x.id}>{x.nome}</option>)}</optgroup></select></td>
                <td>{mat?.codigo || "—"}</td><td>{un}</td>
                <td className="r"><Num v={m.qtd} on={(n) => up(i, { qtd: n })} /></td>
                <td className="r"><Num v={m.perda_pct} on={(n) => up(i, { perda_pct: n })} /></td>
                <td className="r">{nu(bruto == null ? null : Math.round(bruto * 10000) / 10000, 4)}</td>
                {admin && <><td className="r">{preco == null ? <span style={{ color: "var(--ds-red)" }}>sem preço</span> : brl(preco)}</td><td className="r">{preco != null && bruto != null ? brl(bruto * preco) : "—"}</td></>}
                <td className="r"><button className="ds-btn ds-sm ds-danger" onClick={() => set("materiais", lin.filter((_, j) => j !== i))}>Remover</button></td>
              </tr>);
          })}
        </tbody></table></div>
      <div style={{ padding: 10, borderTop: "1px solid var(--ds-line)" }}><button className="ds-btn ds-sm ds-out" onClick={adicionar}>+ Adicionar fio ou material</button></div>
    </div>
  );
}

function AbaProducao({ d, setP, op }: { d: FichaDados; setP: <K extends keyof FichaDados["producao"]>(k: K, v: FichaDados["producao"][K]) => void; op: FichaOpcoes | null }) {
  const p = d.producao;
  const g = (k: "maquina" | "galga" | "parte" | "programa", lista?: string[]) => lista ? (
    <><input list={"dl-" + k} value={p[k]} onChange={(e) => setP(k, e.target.value)} /><datalist id={"dl-" + k}>{lista.map((x) => <option key={x} value={x} />)}</datalist></>
  ) : <input value={p[k]} onChange={(e) => setP(k, e.target.value)} />;
  return (
    <div className="ds-cc-blocos">
      <section className="ds-cc-bloco"><h3>Tecelagem</h3><div style={{ padding: 12, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        <Campo k="Máquina utilizada">{g("maquina", op?.maquinas)}</Campo>
        <Campo k="Galga">{g("galga", op?.galgas)}</Campo>
        <Campo k="Parte (1 ou 2)"><select value={p.parte} onChange={(e) => setP("parte", e.target.value)}><option value="">—</option><option>Parte 1</option><option>Parte 2</option><option>Peça inteira</option></select></Campo>
        <Campo k="Programa de tecelagem">{g("programa")}</Campo>
        <Campo k="Tempo de máquina por unidade (min)"><Num v={p.tempo_tecelagem} on={(n) => setP("tempo_tecelagem", n)} /></Campo>
        <Campo k="Quantidade de partes tecidas"><Num v={p.qtd_partes} on={(n) => setP("qtd_partes", n)} /></Campo>
        <Campo k="Peso de cada parte (kg)"><Num v={p.peso_parte} on={(n) => setP("peso_parte", n)} /></Campo>
        <Campo k="Peso total de fio (kg)"><Num v={p.peso_total} on={(n) => setP("peso_total", n)} /></Campo>
      </div></section>
      <section className="ds-cc-bloco"><h3>Demais setores</h3><div style={{ padding: 12, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        <Campo k="Tempo de passadoria (min)"><Num v={p.tempo_passadoria} on={(n) => setP("tempo_passadoria", n)} /></Campo>
        <Campo k="Tempo de corte (min)"><Num v={p.tempo_corte} on={(n) => setP("tempo_corte", n)} /></Campo>
        <Campo k="Tempo de revisão (min)"><Num v={p.tempo_revisao} on={(n) => setP("tempo_revisao", n)} /></Campo>
        <div className="ds-cc-nota" style={{ border: 0, padding: 0 }}><div className="q">Serviços de costura: continuam no cadastro de serviços de costura (esta ficha não altera valores nem pagamentos).</div></div>
        <div style={{ gridColumn: "1 / -1" }}><Campo k="Observações técnicas"><textarea rows={2} value={p.obs_tecnicas} onChange={(e) => setP("obs_tecnicas", e.target.value)} /></Campo></div>
        <div style={{ gridColumn: "1 / -1" }}><Campo k="Instruções de fabricação"><textarea rows={3} value={p.instrucoes} onChange={(e) => setP("instrucoes", e.target.value)} /></Campo></div>
      </div></section>
    </div>
  );
}

function AbaAcabamentos({ d, set, op }: { d: FichaDados; set: <K extends keyof FichaDados>(k: K, v: FichaDados[K]) => void; op: FichaOpcoes | null }) {
  const lin = d.acabamentos;
  const up = (i: number, p: Partial<FichaDados["acabamentos"][number]>) => set("acabamentos", lin.map((a, j) => (j === i ? { ...a, ...p } : a)));
  return (
    <div className="ds-cc-bloco"><h3>Acabamentos</h3>
      <div className="ds-cc-aviso">O serviço de costura de cada acabamento é só uma anotação aqui: o valor e o pagamento continuam no cadastro de serviços de costura.</div>
      <div style={{ overflowX: "auto" }}><table className="ds-cc-tab">
        <thead><tr><th>Acabamento</th><th className="r">Qtd</th><th>Medida</th><th>Posição</th><th>Material</th><th>Serviço</th><th>Observações</th><th /></tr></thead>
        <tbody>
          {lin.length === 0 && <tr><td colSpan={8} className="ds-cc-vazio">Nenhum acabamento.</td></tr>}
          {lin.map((a, i) => (
            <tr key={i}>
              <td><select value={a.tipo} onChange={(e) => up(i, { tipo: e.target.value })}>{TIPOS_ACAB.map((t) => <option key={t}>{t}</option>)}</select></td>
              <td className="r"><Num v={a.qtd} on={(n) => up(i, { qtd: n })} /></td>
              <td><input value={a.medida} onChange={(e) => up(i, { medida: e.target.value })} style={{ width: 90 }} /></td>
              <td><input value={a.posicao} onChange={(e) => up(i, { posicao: e.target.value })} style={{ width: 120 }} /></td>
              <td><select value={a.material_id} onChange={(e) => up(i, { material_id: e.target.value })} style={{ minWidth: 160 }}><option value="">—</option>{(op?.materiais || []).map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}</select></td>
              <td><input value={a.servico} onChange={(e) => up(i, { servico: e.target.value })} style={{ width: 130 }} /></td>
              <td><input value={a.obs} onChange={(e) => up(i, { obs: e.target.value })} /></td>
              <td className="r"><button className="ds-btn ds-sm ds-danger" onClick={() => set("acabamentos", lin.filter((_, j) => j !== i))}>Remover</button></td>
            </tr>))}
        </tbody></table></div>
      <div style={{ padding: 10, borderTop: "1px solid var(--ds-line)" }}><button className="ds-btn ds-sm ds-out" onClick={() => set("acabamentos", [...lin, { tipo: "Franja", qtd: null, medida: "", posicao: "", material_id: "", servico: "", obs: "" }])}>+ Adicionar acabamento</button></div>
    </div>
  );
}

function AbaCustos({ d, set, custo }: { d: FichaDados; set: <K extends keyof FichaDados>(k: K, v: FichaDados[K]) => void; custo: FichaCusto | null }) {
  const c = d.custos;
  const campos: [keyof FichaDados["custos"], string][] = [["passadoria", "Passadoria"], ["corte", "Corte"], ["costura", "Costura"], ["embalagem", "Embalagem"], ["acabamento", "Acabamento (serviço)"], ["outros", "Outros"]];
  return (
    <div className="ds-cc-blocos">
      <section className="ds-cc-bloco"><h3>Valores digitados (R$ por unidade)</h3><div style={{ padding: 12, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        {campos.map(([k, n]) => <Campo key={k} k={n}><Num v={c[k]} on={(v) => set("custos", { ...c, [k]: v })} /></Campo>)}
      </div><div className="ds-cc-nota"><div className="q">Fios, materiais e tecelagem vêm dos cadastros (preço dos materiais e valor da hora). Só administrador vê e altera.</div></div></section>
      <section className="ds-cc-bloco"><h3>Custo padrão por unidade</h3>
        <table className="ds-cc-tab"><tbody>
          {(custo?.linhas || []).map((x) => <tr key={x.rotulo}><td>{x.rotulo}</td><td className="r">{x.valor == null ? <span style={{ color: "var(--ds-faint)" }}>não informado</span> : brl(x.valor)}</td></tr>)}
          <tr><td><b>Total {custo?.parcial ? "(parcial)" : ""}</b></td><td className="r"><b>{custo ? brl(custo.total) : "—"}</b></td></tr>
        </tbody></table>
        {custo?.parcial && <div className="ds-cc-aviso" style={{ flexDirection: "column" }}><b>Atenção: o total está incompleto (o que falta não foi contado como zero de verdade):</b>{custo.faltando.map((x) => <div key={x}>• {x}</div>)}</div>}
      </section>
    </div>
  );
}

function AbaHistorico({ f, hist }: { f: FichaTecItem["ficha"]; hist: FichaHist | null }) {
  if (!f) return <div className="ds-cc-bloco"><div className="ds-cc-vazio">A ficha ainda não foi criada.</div></div>;
  if (!hist) return <div className="ds-cc-vazio">Carregando…</div>;
  return (
    <div className="ds-cc-blocos">
      <section className="ds-cc-bloco"><h3>Versões aprovadas</h3><table className="ds-cc-tab"><thead><tr><th>Versão</th><th>Data</th><th>Aprovada por</th><th>Motivo</th></tr></thead><tbody>
        {hist.versoes.length === 0 && <tr><td colSpan={4} className="ds-cc-vazio">Nenhuma versão aprovada ainda.</td></tr>}
        {hist.versoes.map((v) => <tr key={v.versao}><td>v{v.versao}</td><td>{dh(v.aprovado_em)}</td><td>{v.aprovado_por || "—"}</td><td>{v.motivo || "—"}</td></tr>)}</tbody></table></section>
      <section className="ds-cc-bloco" style={{ gridColumn: "1 / -1" }}><h3>Alterações</h3><table className="ds-cc-tab"><thead><tr><th>Data e hora</th><th>Usuário</th><th>O que aconteceu</th><th>Motivo</th></tr></thead><tbody>
        {hist.eventos.map((e, i) => <tr key={i}><td>{dh(e.em)}</td><td>{e.usuario || "—"}</td><td>{e.descricao}</td><td>{e.motivo || "—"}</td></tr>)}</tbody></table></section>
    </div>
  );
}

// ── COPIAR / REPLICAR a ficha para outros tamanhos ou outros produtos (cópias independentes) ──
function JanelaReplicar({ origem, fichaId, onFechar, onFeito }: { origem: FichaListaLinha; fichaId: string; onFechar: () => void; onFeito: () => void }) {
  const [todas, setTodas] = useState<FichaListaLinha[] | null>(null);
  const [busca, setBusca] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [abas, setAbas] = useState<Set<string>>(new Set(["geral", "acabamentos"]));
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => { api.fichaLista().then((r) => setTodas(r.linhas.filter((x) => x.ficha_id !== fichaId))).catch(() => setTodas([])); }, [fichaId]);
  const chave = (x: FichaListaLinha) => x.ref + "|" + x.tamanho_chave;
  const q = busca.trim().toLowerCase();
  const lista = useMemo(() => (todas || []).filter((x) => (q ? (x.nome_modelo + " " + x.ref + " " + x.tipo + " " + x.tamanho).toLowerCase().includes(q) : x.modelo === origem.modelo)).slice(0, 150), [todas, q, origem.modelo]);
  const alterna = (k: string) => setSel((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const marcar = (fn: (x: FichaListaLinha) => boolean) => setSel(new Set((todas || []).filter((x) => x.modelo === origem.modelo && fn(x)).map(chave)));
  const alternaAba = (a: string) => setAbas((s) => { const n = new Set(s); if (n.has(a)) n.delete(a); else n.add(a); return n; });
  async function copiar() {
    const destinos = (todas || []).filter((x) => sel.has(chave(x))).map((x) => ({ ref: x.ref, tamanho: x.tamanho }));
    setOcupado(true);
    try {
      let r = await api.fichaTecReplicar(fichaId, { abas: [...abas], destinos });
      if (r.status === 409 && r.body.error === "precisa_confirmar") {
        const lst = (r.body.ja_tem_ficha || []).map((x) => `${x.ref} ${x.tamanho}`).join(", ");
        if (!(await dialog.confirmarTexto(`Estes destinos já têm ficha e as abas escolhidas serão SUBSTITUÍDAS: ${lst}. Continuar?`))) return;
        r = await api.fichaTecReplicar(fichaId, { abas: [...abas], destinos, confirmar_sobrescrever: true });
      }
      if (r.status !== 200) { dialog.erro("Não foi possível copiar", r.body.msg || "Tente de novo."); return; }
      dialog.sucesso("Ficha copiada", `${r.body.feitos?.length || 0} destino(s) criados como rascunho. Cada um precisa ser conferido e aprovado.`);
      onFeito();
    } finally { setOcupado(false); }
  }
  const ABA_N: [string, string][] = [["geral", "Geral"], ["producao", "Produção (tempo, peso, galga)"], ["materiais", "Matérias-primas"], ["acabamentos", "Acabamentos"], ["composicao", "Composição (exceções por cor)"]];
  return (
    <div className="ds-dlg-bg"><div className="ds-dlg" style={{ maxWidth: 760, width: "92vw", maxHeight: "86vh", display: "flex", flexDirection: "column" }}>
      <div className="ds-cc-hd" style={{ borderRadius: 0 }}><div className="ds-cc-nome"><h1 style={{ fontSize: 16 }}>Copiar ficha</h1><div className="ds-cc-rz">De {origem.nome_modelo} · {origem.tipo} {origem.tamanho.replace("X", " × ")} ({origem.ref}) para outros tamanhos ou produtos</div></div></div>
      <div style={{ padding: 12, overflow: "auto", flex: 1 }}>
        <div style={{ fontWeight: 700, marginBottom: 4 }}>1. O que copiar</div>
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginBottom: 4 }}>{ABA_N.map(([k, n]) => <label key={k} style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={abas.has(k)} onChange={() => alternaAba(k)} />{n}</label>)}</div>
        <div className="ds-muted" style={{ fontSize: 12, marginBottom: 10 }}>Para outro tamanho, normalmente não se copia Produção nem Matérias-primas (o consumo muda com o tamanho).</div>
        <div style={{ fontWeight: 700, marginBottom: 4 }}>2. Para onde copiar</div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 6 }}>
          <button className="ds-btn ds-sm ds-sec" onClick={() => marcar((x) => x.ref === origem.ref && x.tipo === origem.tipo)}>Outros tamanhos deste produto</button>
          <button className="ds-btn ds-sm ds-sec" onClick={() => marcar((x) => x.tamanho_chave === origem.tamanho_chave)}>Mesmo tamanho, outros produtos do modelo</button>
          <button className="ds-btn ds-sm ds-ghost" onClick={() => setSel(new Set())}>Limpar</button>
          <input placeholder="Procurar outro modelo ou referência…" value={busca} onChange={(e) => setBusca(e.target.value)} style={{ flex: 1, minWidth: 200, height: 30, border: "1px solid var(--ds-line)", padding: "0 8px" }} />
        </div>
        <div style={{ border: "1px solid var(--ds-line)", maxHeight: 260, overflow: "auto" }}><table className="ds-cc-tab"><tbody>
          {!todas && <tr><td className="ds-cc-vazio">Carregando…</td></tr>}
          {todas && lista.length === 0 && <tr><td className="ds-cc-vazio">Nada encontrado.</td></tr>}
          {lista.map((x) => (
            <tr key={chave(x)} onClick={() => alterna(chave(x))} style={{ cursor: "pointer" }}>
              <td style={{ width: 28 }}><input type="checkbox" checked={sel.has(chave(x))} onChange={() => alterna(chave(x))} /></td>
              <td>{x.nome_modelo}</td><td>{x.tipo}</td><td>{x.tamanho.replace("X", " × ")}</td><td><b>{x.ref}</b></td>
              <td>{x.ficha_id ? <span className="ds-badge ds-paus" style={{ padding: "0 6px", fontSize: 11 }}>já tem ficha</span> : <span className="ds-muted">sem ficha</span>}</td>
            </tr>))}
        </tbody></table></div>
        <div className="ds-muted" style={{ fontSize: 12, marginTop: 8 }}>É uma cópia independente: depois de copiar, cada ficha segue o seu caminho. Todas as cópias ficam como <b>rascunho</b> e precisam ser conferidas e aprovadas. {sel.size} destino(s) escolhido(s).</div>
      </div>
      <div className="ds-cc-rodape" style={{ position: "static" }}>
        <button className="ds-btn ds-sec" onClick={onFechar}>Cancelar</button>
        <button className="ds-btn ds-pri" disabled={ocupado || !sel.size || !abas.size} onClick={copiar}>{ocupado ? "Copiando…" : `Copiar para ${sel.size} destino(s)`}</button>
      </div>
    </div></div>
  );
}
