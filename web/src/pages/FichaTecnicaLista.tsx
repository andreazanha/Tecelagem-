// FICHA TÉCNICA — LISTAGEM (Fase 2, só leitura): Modelo › Tipo › Tamanho, tudo recolhido no começo.
// Lê /api/central/ficha-lista (reaproveita o agrupamento da Central e os cadastros atuais). Não grava nada.
// "Editar" abre, por enquanto, a ficha antiga daquele produto; a ficha nova (abas, versão, aprovação) vem na Fase 3.
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, type FichaListaLinha } from "../api";

const GRUPOS: [string, string][] = [["normal", "Normal"], ["kt", "KT"], ["ed", "ED"], ["cl", "CL"], ["pe", "PE"]];
const SIT: Record<string, [string, string]> = { completa: ["ds-prod", "Completa"], incompleta: ["ds-paus", "Incompleta"], sem: ["ds-lib", "Sem ficha"] };
const norm = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const kg = (n: number | null) => (n == null || n <= 0 ? "—" : n.toLocaleString("pt-BR", { minimumFractionDigits: 3, maximumFractionDigits: 3 }) + " kg");
const min = (n: number | null) => (n == null || n <= 0 ? "—" : Math.round(n) + " min");
const Seta = ({ aberto }: { aberto: boolean }) => (
  <svg viewBox="0 0 24 24" width={14} height={14} fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" style={{ transform: aberto ? "rotate(90deg)" : "none", transition: "transform .1s", flex: "0 0 auto" }}><path d="m9 18 6-6-6-6" /></svg>
);

export default function FichaTecnicaLista() {
  const [sp] = useSearchParams();
  const [linhas, setLinhas] = useState<FichaListaLinha[] | null>(null);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState(sp.get("modelo") || "");
  const [fTipo, setFTipo] = useState("");
  const [fGrupo, setFGrupo] = useState("");
  const [fGalga, setFGalga] = useState("");
  const [fSit, setFSit] = useState(""); // completa | incompleta | sem | semcomp
  const [abertos, setAbertos] = useState<Set<string>>(new Set());

  useEffect(() => { api.fichaLista().then((r) => setLinhas(r.linhas)).catch((e) => setErro((e as Error).message || "Não consegui carregar.")); }, []);

  // Filtros comuns (os indicadores contam em cima destes).
  const base = useMemo(() => {
    const q = norm(busca).trim();
    return (linhas || []).filter((l) =>
      (!q || norm(l.nome_modelo).includes(q) || norm(l.ref).includes(q) || norm(l.modelo).includes(q) || norm(l.tipo).includes(q) || norm(l.tamanho).includes(q)) &&
      (!fTipo || l.tipo === fTipo) && (!fGrupo || l.grupo === fGrupo) && (!fGalga || l.galga === fGalga));
  }, [linhas, busca, fTipo, fGrupo, fGalga]);
  const visiveis = useMemo(() => base.filter((l) => !fSit || (fSit === "semcomp" ? !l.composicao : l.situacao === fSit)), [base, fSit]);

  const tipos = useMemo(() => [...new Set((linhas || []).map((l) => l.tipo))].sort((a, b) => a.localeCompare(b, "pt")), [linhas]);
  const galgas = useMemo(() => [...new Set((linhas || []).map((l) => l.galga).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt", { numeric: true })), [linhas]);

  // Árvore Modelo › Tipo › linhas (já vem ordenado do servidor).
  const arvore = useMemo(() => {
    const m = new Map<string, { modelo: string; nome: string; tipos: Map<string, FichaListaLinha[]>; n: number }>();
    for (const l of visiveis) {
      let x = m.get(l.modelo); if (!x) { x = { modelo: l.modelo, nome: l.nome_modelo || l.modelo, tipos: new Map(), n: 0 }; m.set(l.modelo, x); }
      const t = x.tipos.get(l.tipo) || []; t.push(l); x.tipos.set(l.tipo, t); x.n++;
    }
    return [...m.values()].sort((a, b) => a.nome.localeCompare(b.nome, "pt"));
  }, [visiveis]);

  const ind = useMemo(() => ({
    modelos: new Set(base.map((l) => l.modelo)).size, variacoes: base.length,
    completas: base.filter((l) => l.situacao === "completa").length, incompletas: base.filter((l) => l.situacao === "incompleta").length,
    sem: base.filter((l) => l.situacao === "sem").length, semcomp: base.filter((l) => !l.composicao).length,
  }), [base]);

  const buscando = norm(busca).trim().length > 0;
  const aberto = (m: string) => abertos.has(m) || buscando;
  const alterna = (m: string) => setAbertos((s) => { const n = new Set(s); if (n.has(m)) n.delete(m); else n.add(m); return n; });
  const Ind = ({ k, l, n, f }: { k: string; l: string; n: number; f: string }) => (
    <div className={"ds-click" + (fSit === f && f ? " ds-on" : "")} onClick={() => setFSit(fSit === f ? "" : f)} title="Clique para filtrar" role="button">
      <div className="l">{l}</div><div className="n">{n.toLocaleString("pt-BR")}</div><span hidden>{k}</span>
    </div>
  );

  if (erro) return <div className="ds-fx"><div className="ds-cc-bloco"><div className="ds-cc-vazio">{erro}</div></div></div>;
  if (!linhas) return <div className="ds-fx"><div className="ds-cc-vazio">Carregando…</div></div>;

  return (
    <div className="ds-fx ds-cc">
      <div className="ds-cc-fixo">
        <div className="ds-cc-hd">
          <div className="ds-cc-nome"><h1>Ficha técnica</h1><div className="ds-cc-rz">Modelo › Tipo › Tamanho · uma linha por referência e tamanho (cor fica dentro da ficha)</div></div>
          <div className="ds-cc-acoes">
            <button className="ds-btn ds-sm ds-sec" onClick={() => setAbertos(new Set(arvore.map((a) => a.modelo)))}>Expandir todos</button>
            <button className="ds-btn ds-sm ds-sec" onClick={() => setAbertos(new Set())}>Recolher todos</button>
            <Link to="/central-produtos" className="ds-btn ds-sm ds-sec" style={{ textDecoration: "none" }}>Central de Produtos</Link>
          </div>
        </div>
        <div className="ds-cc-ind">
          <Ind k="m" l="Total de modelos" n={ind.modelos} f="" />
          <Ind k="v" l="Total de variações" n={ind.variacoes} f="" />
          <Ind k="c" l="Fichas completas" n={ind.completas} f="completa" />
          <Ind k="i" l="Fichas incompletas" n={ind.incompletas} f="incompleta" />
          <Ind k="s" l="Sem ficha técnica" n={ind.sem} f="sem" />
          <Ind k="x" l="Sem composição" n={ind.semcomp} f="semcomp" />
        </div>
        <div className="ds-cc-filtros" style={{ background: "var(--ds-surface)", borderLeft: "1px solid var(--ds-line)", borderRight: "1px solid var(--ds-line)" }}>
          <div className="ds-field" style={{ flex: "1 1 260px" }}><label>Pesquisar modelo, produto ou referência</label><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Ex.: CELINE, 1082A, peseira…" /></div>
          <div className="ds-field"><label>Tipo de produto</label><select value={fTipo} onChange={(e) => setFTipo(e.target.value)}><option value="">Todos</option>{tipos.map((t) => <option key={t}>{t}</option>)}</select></div>
          <div className="ds-field"><label>Categoria comercial</label><select value={fGrupo} onChange={(e) => setFGrupo(e.target.value)}><option value="">Todas</option>{GRUPOS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></div>
          <div className="ds-field"><label>Galga</label><select value={fGalga} onChange={(e) => setFGalga(e.target.value)}><option value="">Todas</option>{galgas.map((g) => <option key={g}>{g}</option>)}</select></div>
          <div className="ds-field"><label>Situação da ficha</label><select value={fSit} onChange={(e) => setFSit(e.target.value)}><option value="">Todas</option><option value="completa">Completa</option><option value="incompleta">Incompleta</option><option value="sem">Sem ficha</option><option value="semcomp">Sem composição</option></select></div>
        </div>
      </div>

      <div className="ds-cc-bloco" style={{ borderRadius: 0 }}>
        <table className="ds-cc-tab">
          <thead><tr><th>Modelo / Tipo / Tamanho</th><th>Ref. Syntech</th><th>Galga</th><th className="r">Peso de fio</th><th className="r">Tempo tecelagem</th><th>Composição</th><th>Situação</th><th /></tr></thead>
          <tbody>
            {arvore.length === 0 && <tr><td colSpan={8} className="ds-cc-vazio">Nada encontrado com esses filtros.</td></tr>}
            {arvore.map((m) => (
              <FragModelo key={m.modelo} m={m} aberto={aberto(m.modelo)} alterna={() => alterna(m.modelo)} />
            ))}
          </tbody>
        </table>
      </div>
      <div className="ds-cc-vazio" style={{ fontSize: 12 }}>Fase 2 (só leitura): peso, tempo e galga ainda vêm dos cadastros atuais; passam a vir da ficha nova na Fase 3. O custo entra com a ficha nova. “Editar” abre a ficha antiga do produto.</div>
    </div>
  );
}

function FragModelo({ m, aberto, alterna }: { m: { modelo: string; nome: string; tipos: Map<string, FichaListaLinha[]>; n: number }; aberto: boolean; alterna: () => void }) {
  return (
    <>
      <tr className="ds-cc-grp-tr" style={{ cursor: "pointer" }} onClick={alterna}>
        <td colSpan={8}><div className="ds-cc-grp"><Seta aberto={aberto} />{m.nome}<span style={{ fontWeight: 500, textTransform: "none", color: "var(--ds-muted)" }}>código {m.modelo} · {m.tipos.size} {m.tipos.size === 1 ? "tipo" : "tipos"} · {m.n} {m.n === 1 ? "variação" : "variações"}</span></div></td>
      </tr>
      {aberto && [...m.tipos.entries()].map(([tipo, ls]) => (
        <FragTipo key={tipo} tipo={tipo} ls={ls} />
      ))}
    </>
  );
}

function FragTipo({ tipo, ls }: { tipo: string; ls: FichaListaLinha[] }) {
  return (
    <>
      <tr><td colSpan={8} style={{ paddingLeft: 28, fontWeight: 700, background: "var(--ds-raised)" }}>{tipo}</td></tr>
      {ls.map((l) => {
        const [cls, txt] = SIT[l.situacao];
        const g = GRUPOS.find(([k]) => k === l.grupo)?.[1];
        return (
          <tr key={l.ref + "|" + l.tamanho}>
            <td style={{ paddingLeft: 52 }}>{l.tamanho.replace("X", " × ")}</td>
            <td><b>{l.ref}</b> {g && <span className="ds-badge ds-lib" style={{ marginLeft: 4, padding: "0 6px", fontSize: 11 }}>{g}</span>}</td>
            <td>{l.galga || "—"}</td>
            <td className="r">{kg(l.peso)}</td>
            <td className="r">{min(l.tempo)}</td>
            <td>{l.composicao ? <><span className="ds-badge ds-tec" style={{ padding: "0 6px", fontSize: 11, marginRight: 6 }}>Syntech</span>{l.composicao}</> : <span style={{ color: "var(--ds-red)" }}>Sem composição</span>}</td>
            <td><span className={"ds-badge " + cls}>{txt}</span></td>
            <td className="r">{l.local_id ? <Link className="ds-btn ds-sm ds-sec" style={{ textDecoration: "none" }} to={`/produtos?aba=ficha&produto=${encodeURIComponent(l.local_id)}`}>Editar</Link> : <button className="ds-btn ds-sm ds-sec" disabled title="Sem cadastro local deste produto: a ficha nova (Fase 3) cobre">Editar</button>}</td>
          </tr>
        );
      })}
    </>
  );
}
