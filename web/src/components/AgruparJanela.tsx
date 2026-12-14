// AGRUPAR PRODUTOS (Gestão de Catálogos): junta códigos que não se ligam sozinhos pelo número do modelo
// (ex.: 6644 capa de almofada + 6645 peseira da Paola) em UM modelo — na Gestão e no catálogo (um cartão só).
// Só organização: não altera cadastros do Syntech, fotos, descrições nem visibilidade.
// Visual: lista agrupada por NOME DO PRODUTO (recolhida; abre no clique ou na busca) à esquerda; escolhidos e nome à direita.
import { escrita } from "../../../src/escrita";
import { Fragment, useMemo, useState, type ReactNode } from "react";
import { api, type VisItem } from "../api";
import { dialog } from "../ds/dialog";
import { Syn } from "../ds/Syn";
import type { GrupoModelo } from "./ModelosAgrupados";

const TIPOS = ["ALMOFADA", "ALMOFADAS", "CAPA", "CAPAS", "PESEIRA", "PESEIRAS", "MANTA", "MANTAS", "KIT", "KITS"];
const semAcento = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().trim();
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
// "ALMOFADA ALANA | CAPA ALANA | PESEIRA ALANA" → nome "ALANA", peças "Almofada · Capa · Peseira" (nome uma vez só).
function resumo(i: VisItem): { nome: string; pecas: string } {
  const nomes = i.detalhe && i.detalhe.length ? i.detalhe.map((d) => d.nome) : [i.nome];
  const partes = nomes.map((n) => { const p = n.trim().split(/\s+/); return p.length > 1 && TIPOS.includes(semAcento(p[0])) ? { tipo: capital(p[0]), resto: p.slice(1).join(" ") } : { tipo: "", resto: n.trim() }; });
  const pecas = [...new Set(partes.map((p) => p.tipo).filter(Boolean))].join(" · ");
  const restos = [...new Map(partes.map((p) => [semAcento(p.resto), p.resto])).values()];
  return { nome: restos.join(" | "), pecas };
}
const codigos = (i: VisItem) => (i.refs.length ? i.refs.join(" + ") : i.base.toUpperCase());

// NOME DO PRODUTO (regra do André: a lista agrupa sempre por ele): sem o tipo na frente e sem tamanho/montagem no fim.
// "KIT ASPEN KING + 55X35" e "ASPEN QUEEN" → "ASPEN".
function nomeProduto(nome: string): string {
  // nomes "TRICOT ALM 30X50 CM … (PAOLA)": o produto é o que está entre parênteses, no fim
  const entre = /^\s*TRICOT\b.*\(([^()\d]+)\)\s*$/i.exec(nome);
  if (entre) return entre[1].trim();
  let p = nome.trim().split(/\s+/);
  while (p.length > 1 && TIPOS.includes(semAcento(p[0]))) p = p.slice(1);
  const fim = p.findIndex((w, k) => k > 0 && /^(KING|QUEEN|MANTA|CASAL|SOLTEIRO|\+|C\/|\d+\s*[X×]\s*\d.*)$/.test(semAcento(w)));
  return (fim > 0 ? p.slice(0, fim) : p).join(" ");
}
// Uma linha por NOME. Restrito (exclusivo, private label, uso interno) nunca se mistura com o público de mesmo nome.
type PorNome = { chave: string; nome: string; restrito: boolean; itens: VisItem[] };
function agruparPorNome(grupos: GrupoModelo[]): PorNome[] {
  const m = new Map<string, PorNome>();
  for (const g of grupos) for (const i of g.itens) {
    if (i.fora_padrao) continue;
    const nome = nomeProduto(g.nome) || g.nome, restrito = i.visibilidade !== "publico";
    const chave = semAcento(nome) + (restrito ? "|restrito" : "");
    (m.get(chave) || m.set(chave, { chave, nome, restrito, itens: [] }).get(chave)!).itens.push(i);
  }
  for (const x of m.values()) x.itens.sort((a, b) => a.base.localeCompare(b.base, "pt", { numeric: true }));
  return [...m.values()].sort((a, b) => a.chave.localeCompare(b.chave, "pt"));
}

export default function AgruparJanela({ grupos, onFechar, onFeito }: { grupos: GrupoModelo[]; onFechar: () => void; onFeito: () => void }) {
  const [q, setQ] = useState("");
  const [filtro, setFiltro] = useState<"todos" | "agrupados">("todos");
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [nome, setNome] = useState<string | null>(null); // null = ainda usando a sugestão
  const [busy, setBusy] = useState(false);

  const validos = useMemo(() => agruparPorNome(grupos), [grupos]);
  const t = q.trim().toLowerCase();
  const visiveis = useMemo(() => validos
    .filter((g) => filtro === "todos" || g.itens.some((i) => i.agrupado))
    .map((g) => {
      const doGrupo = !t || g.nome.toLowerCase().includes(t);
      return { ...g, itens: doGrupo ? g.itens : g.itens.filter((i) => i.nome.toLowerCase().includes(t) || i.base.includes(t) || i.refs.some((r) => r.toLowerCase().includes(t))) };
    })
    .filter((g) => g.itens.length), [validos, filtro, t]);
  // escolhidos na ordem em que foram marcados; o nome do grupo vem sugerido pelo primeiro
  const porBase = useMemo(() => new Map(validos.flatMap((g) => g.itens.map((i) => [i.base, { i, g }] as const))), [validos]);
  const escolhidos = [...sel].map((b) => porBase.get(b)).filter((x): x is { i: VisItem; g: PorNome } => !!x);
  const nomeFinal = nome ?? escolhidos[0]?.g.nome ?? "";
  const nAgrupados = validos.filter((g) => g.itens.some((i) => i.agrupado)).length;

  const marcar = (bases: string[], on: boolean) => setSel((s) => { const n = new Set(s); for (const b of bases) { if (on) n.add(b); else n.delete(b); } return n; });
  const abrir = (m: string) => setAbertos((s) => { const n = new Set(s); if (n.has(m)) n.delete(m); else n.add(m); return n; });

  async function agrupar() {
    const bases = [...sel];
    if (bases.length < 1) { dialog.avisar("Escolha um produto", "Marque pelo menos 1 código."); return; }
    if (!(await dialog.confirmar({ titulo: `Agrupar ${sel.size} ${sel.size === 1 ? "item" : "itens"} em "${nomeFinal.trim()}"?`, texto: "Eles passam a aparecer como UM modelo na Gestão e num cartão só no catálogo. Não muda nada no Syntech, nas fotos nem na visibilidade. Dá para separar depois.", okLabel: "Agrupar" }))) return;
    setBusy(true);
    try {
      const r = await api.visAgrupar(bases, nomeFinal.trim());
      if (!r.ok) { dialog.erro("Não consegui agrupar.", r.msg || r.error || ""); return; }
      onFeito(); onFechar();
    } catch (e) { dialog.erro("Não consegui agrupar.", (e as Error).message); }
    finally { setBusy(false); }
  }

  let n = 0;
  const linhaItem = (i: VisItem, filho: boolean): ReactNode => {
    const r = resumo(i), on = sel.has(i.base);
    return (
      <tr key={i.base} className={(on ? "on" : n++ % 2 ? "alt" : "") + (filho ? " filho" : "")} onClick={() => marcar([i.base], !on)}>
        <td className="c"><input type="checkbox" checked={on} onClick={(e) => e.stopPropagation()} onChange={() => marcar([i.base], !on)} aria-label={codigos(i)} /></td>
        <td className="cod gcag-cod" title={codigos(i)}>{codigos(i)}</td>
        <td title={r.nome}>{escrita(r.nome)}{i.agrupado && <span className="gcag-tag">Já agrupado</span>}</td>
        <td title={r.pecas}>{r.pecas || "—"}</td>
        <td title={i.grupo}>{i.grupo || "—"}</td>
      </tr>
    );
  };

  return (
    <div className="ds-dlg-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="gc-win gcag" role="dialog" aria-label="Agrupar produtos">
        <div className="gc-wh"><b>Agrupar produtos</b><span style={{ flex: 1 }} /><button type="button" className="ds-btn ds-sm ds-sec" onClick={onFechar} style={{ background: "transparent", color: "#fff", borderColor: "#ffffff59" }}>Fechar</button></div>
        <div className="gcag-m">
          <div className="gcag-l">
            <div className="gcag-bar">
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nome ou código…" />
              <div className="gc-seg">
                <button type="button" className={filtro === "todos" ? "on" : ""} onClick={() => setFiltro("todos")}>Todos<b>{validos.length}</b></button>
                <button type="button" className={filtro === "agrupados" ? "on" : ""} onClick={() => setFiltro("agrupados")}>Agrupados<b>{nAgrupados}</b></button>
              </div>
            </div>
            <div className="gcag-sc">
              <table className="gcag-t">
                <colgroup><col style={{ width: 36 }} /><col style={{ width: 220 }} /><col /><col className="c-pc" style={{ width: 240 }} /><col className="c-ln" style={{ width: 175 }} /></colgroup>
                <thead><tr><th /><th>Código<Syn /></th><th>Produto<Syn /></th><th>Peças</th><th>Linha<Syn /></th></tr></thead>
                <tbody>
                  {visiveis.map((g) => {
                    if (g.itens.length === 1) return linhaItem(g.itens[0], false);
                    const aberto = !!t || abertos.has(g.chave);
                    const modelos = [...new Set(g.itens.map((i) => (i.modelo || i.base).toUpperCase()))].join(", ");
                    const bases = g.itens.map((i) => i.base), marcados = bases.filter((b) => sel.has(b)).length;
                    const linhas = [...new Set(g.itens.map((i) => i.grupo).filter(Boolean))].join(", ");
                    const pecas = [...new Set(g.itens.flatMap((i) => resumo(i).pecas.split(" · ")).filter(Boolean))].join(" · ");
                    return (
                      <Fragment key={"m" + g.chave}>
                        <tr className={marcados === bases.length ? "on" : n++ % 2 ? "alt" : ""} onClick={() => abrir(g.chave)}>
                          <td className="c"><input type="checkbox" checked={marcados === bases.length} ref={(el) => { if (el) el.indeterminate = marcados > 0 && marcados < bases.length; }} onClick={(e) => e.stopPropagation()} onChange={() => marcar(bases, marcados < bases.length)} aria-label={"Marcar todos de " + g.nome} /></td>
                          <td className="gcag-cod" title={modelos}><span className={"gc-seta" + (aberto ? " o" : "")}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m9 6 6 6-6 6" /></svg></span>{modelos}<span className="gcag-qt">{g.itens.length} itens</span></td>
                          <td title={g.nome}><b>{escrita(g.nome)}</b>{g.restrito && <span className="gcag-tag">Restrito</span>}</td>
                          <td title={pecas}>{pecas || "—"}</td>
                          <td title={linhas}>{linhas || "—"}</td>
                        </tr>
                        {aberto && g.itens.map((i) => linhaItem(i, true))}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
              {visiveis.length === 0 && <div className="gc-vazio">Nada encontrado.</div>}
            </div>
          </div>
          <div className="gcag-r">
            <div className="gcag-rh">Escolhidos ({escolhidos.length})</div>
            <div className="gcag-sel">
              {escolhidos.length === 0 ? <div className="gcag-vz">Marque na lista os códigos que são o mesmo produto.<br />O que já aparece dentro de um modelo não precisa ser agrupado de novo.</div>
                : escolhidos.map(({ i }) => (
                  <div className="gcag-it" key={i.base}><div><b title={codigos(i)}>{codigos(i)}</b><small title={resumo(i).nome}>{escrita(resumo(i).nome)}</small></div><button type="button" onClick={() => marcar([i.base], false)}>Tirar</button></div>
                ))}
            </div>
            <div className="gcag-nome">
              <label htmlFor="gcag-nome">Nome do modelo agrupado</label>
              <input id="gcag-nome" value={nomeFinal} onChange={(e) => setNome(e.target.value.charAt(0).toUpperCase() + e.target.value.slice(1))} placeholder="Ex.: Paola" />
            </div>
          </div>
        </div>
        <div className="gc-wf">
          <span>Só organiza o catálogo: nada muda no Syntech, nas fotos nem na visibilidade.</span><span className="sp" />
          <button type="button" className="ds-btn ds-sec" onClick={onFechar}>Cancelar</button>
          <button type="button" className="ds-btn ds-pri" disabled={busy || sel.size < 1 || !nomeFinal.trim()} onClick={agrupar}>Agrupar</button>
        </div>
      </div>
    </div>
  );
}
