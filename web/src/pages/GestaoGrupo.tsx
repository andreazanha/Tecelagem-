// LISTA DE UM GRUPO da Gestão de Catálogos (Normal, ED, KT, CL, PE): uma linha por MODELO, só com os produtos daquele
// grupo. Um clique seleciona, dois cliques abrem a ficha (no toque: tocar de novo no modelo já selecionado).
// A categoria comercial fica na própria linha e vale só para este grupo. Nada aqui altera o código nem o Syntech.
import { escrita } from "../../../src/escrita";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type LojaImagemProduto, type VisItem } from "../api";
import { dialog } from "../ds/dialog";
import { agruparModelos, type GrupoModelo } from "../components/ModelosAgrupados";
import { DESCRICAO_GRUPO, NOME_GRUPO, grupoDoCodigo, grupoDoProd, type GrupoOuNenhum } from "../components/grupos";
import type { VisCtx } from "../components/useVisibilidade";
import { QuemVe, refsDosItens } from "../components/QuemVe";
import EdicaoLimitadaAba from "../components/EdicaoLimitadaAba";
import { BarraMassa, type V3 } from "../components/gestaoV3";
import { OpcoesCategoria, categoriaEscolhida } from "../components/CategoriaSelect";
import { textoCliente, casaCliente } from "../components/ClienteNome";

const sel = { height: 28, border: "1px solid #cfd7e3", borderRadius: 4, padding: "0 6px", font: "inherit", fontSize: 13, background: "#fff", maxWidth: "100%" } as const;

const nFotos = (p: LojaImagemProduto) => (p.foto ? 1 : 0) + p.cores.filter((c) => c.foto).length;
const grupoDoItem = (x: VisItem): GrupoOuNenhum => grupoDoCodigo(x.refs[0] || x.base);

// Referência base mostrada na lista: 1012A/1012C → 1012; KT1076-C → KT1076. Código avulso (ex.: CL1090-C, que é um produto
// por código e não se junta ao CL1090-P sozinho) aparece inteiro, para não parecer o mesmo modelo repetido.
const refBase = (g: GrupoModelo): string => {
  const x = g.itens[0], ref = x?.refs[0] || "";
  if (!ref) return g.modelo;
  if (x.base === ref.toLowerCase()) return ref;
  return ref.replace(/[A-Za-z]+$/, "").replace(/-$/, "") || g.modelo;
};

export type EstadoLista = { busca: string; sel: string[]; rolagem: number; filtroSit?: string; linhas?: (GrupoModelo & { chaves: string[]; cliente: string })[] }; // linhas = a lista como estava na tela (ordem, busca e filtros) para a ficha navegar Anterior/Próximo

// Uma linha da lista. Nos grupos comuns é um MODELO; no CL é "cliente + família" (as variantes do mesmo dono e da mesma
// família ficam juntas; exclusivos de clientes diferentes nunca se misturam). 'chaves' = os modelos do cadastro por trás.
type Linha = GrupoModelo & { chaves: string[]; cliente: string };
const familiaCL = (g: GrupoModelo) => (/^cl(\d+)/i.exec(g.itens[0]?.refs[0] || "") || [])[1] || g.modelo;


export default function GestaoGrupo({ grupo, v, v3, prods, abrir, estado, guardar, agrupar, mudarVis, restaurar, aoRestaurar }: {
  grupo: GrupoOuNenhum; v: VisCtx; v3: V3; prods: LojaImagemProduto[] | null;
  agrupar: () => void; mudarVis: (gs: GrupoModelo[], vis: string) => Promise<void>;
  abrir: (g: GrupoModelo & { chaves?: string[] }) => void;
  restaurar?: string | null; aoRestaurar?: () => void; // reabre a ficha que estava aberta antes de atualizar a página
  estado: EstadoLista; guardar: (e: EstadoLista) => void; // a lista volta exatamente onde estava ao fechar a ficha
}) {
  const [busca, setBusca] = useState(estado.busca);
  const [marcados, setMarcados] = useState<Set<string>>(new Set(estado.sel));
  const [loteCat, setLoteCat] = useState("");
  const [loteCol, setLoteCol] = useState("");
  const [loteSit, setLoteSit] = useState("");
  const [loteTarja, setLoteTarja] = useState("");
  const [filtroSit, setFiltroSit] = useState(estado.filtroSit || "");
  const snap = useRef<{ linhas: Linha[]; filtroSit: string }>({ linhas: estado.linhas || [], filtroSit: estado.filtroSit || "" });
  const [gravando, setGravando] = useState(false);
  const [verED, setVerED] = useState(false); // ED: publicação, agenda e desconto da Edição Limitada
  const rolagem = useRef<HTMLDivElement>(null);
  const toque = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;
  useEffect(() => { if (rolagem.current) rolagem.current.scrollTop = estado.rolagem; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => guardar({ busca, sel: [...marcados], rolagem: rolagem.current?.scrollTop ?? 0, filtroSit: snap.current.filtroSit, linhas: snap.current.linhas }), [busca, marcados]); // eslint-disable-line react-hooks/exhaustive-deps

  const donosPor = useMemo(() => { const m = new Map<string, string[]>(); for (const d of v.donos || []) (m.get(d.modelo) || m.set(d.modelo, []).get(d.modelo)!).push(d.id + "|" + textoCliente({ ...d, cliente_nome: d.nome })); return m; }, [v.donos]);
  const grupos: Linha[] = useMemo(() => {
    const base = agruparModelos((v.itens || []).filter((x) => grupoDoItem(x) === grupo));
    if (grupo !== "cl") return base.map((g) => ({ ...g, chaves: [g.modelo], cliente: "" }));
    // CL: junta variantes da mesma família E do mesmo(s) dono(s); sem dono cadastrado, só junta com quem também não tem dono
    const por = new Map<string, Linha>();
    for (const g of base) {
      const donos = (donosPor.get(g.modelo) || []).slice().sort();
      const k = familiaCL(g) + "#" + donos.map((d) => d.split("|")[0]).join(",");
      const ja = por.get(k);
      if (ja) { ja.itens = [...ja.itens, ...g.itens]; ja.chaves.push(g.modelo); }
      else por.set(k, { ...g, chaves: [g.modelo], cliente: donos.map((d) => d.split("|")[1]).join(" · ") });
    }
    return [...por.values()];
  }, [v.itens, grupo, donosPor]);
  const cats = (v.categorias || []).filter((c) => c.ativa);
  // Categoria do modelo NESTE grupo: a gravada para o grupo; se nunca foi mexida, vale a que já existia antes dos grupos.
  const cfg = useMemo(() => new Map((v.grupoCfg || []).map((r) => [`${r.grupo}:${r.modelo}`, r])), [v.grupoCfg]);
  const catDe = (g: Linha): number | null => { const k = g.chaves[0]; return cfg.has(`${grupo}:${k}`) ? cfg.get(`${grupo}:${k}`)!.categoria_id : (v.fichas[k]?.categoria_id ?? null); };
  const colDe = (g: Linha): number | null => { const k = g.chaves[0]; return cfg.has(`${grupo}:${k}`) ? cfg.get(`${grupo}:${k}`)!.colecao_id : (v.fichas[k]?.colecao_id ?? null); };
  const cols = (v.colecoes || []).filter((c) => c.ativa);
  const fotosDe = (g: Linha) => (prods || []).filter((p) => g.chaves.includes(p.modelo || "") && grupoDoProd(p) === grupo).reduce((a, p) => a + nFotos(p), 0);
  const q = busca.trim().toLowerCase();
  const casa = (g: Linha) => !q || g.cliente.toLowerCase().includes(q) || (v.donos || []).some((d) => g.chaves.includes(d.modelo) && casaCliente({ ...d, cliente_nome: d.nome }, q)) || g.modelo.includes(q) || g.nome.toLowerCase().includes(q) || g.itens.some((x) => x.base.includes(q) || x.refs.some((r) => r.toLowerCase().includes(q)) || x.nome.toLowerCase().includes(q));
  // SITUAÇÃO COMERCIAL do modelo (Em linha · Fora de linha · Futuro lançamento): vem do controle de linha que já existia, POR GRUPO.
  const sitDe = (g: Linha): { s: "em_linha" | "fora_de_linha" | "futuro" | "misto"; estoque: boolean } => {
    const refs = g.itens.flatMap((x) => x.refs.map((r) => r.toLowerCase()));
    const ss = new Set(refs.map((r) => v.situacao[r] || "em_linha"));
    const s = ss.size > 1 ? "misto" : ([...ss][0] || "em_linha");
    return { s, estoque: s === "fora_de_linha" && refs.some((r) => !v.semEstoque.has(r)) };
  };
  const passa = (g: Linha) => { const x = sitDe(g); return !filtroSit || (filtroSit === "em_linha" ? x.s === "em_linha" : filtroSit === "fora_com" ? x.s === "fora_de_linha" && x.estoque : filtroSit === "fora_sem" ? x.s === "fora_de_linha" && !x.estoque : x.s === "futuro"); };
  const linhas = grupos.filter(casa).filter(passa);
  snap.current = { linhas, filtroSit };
  useEffect(() => {
    if (!restaurar || !v.itens) return;
    const l = linhas.find((x) => x.modelo === restaurar);
    aoRestaurar?.();
    if (l) abrir(l);
  }, [restaurar, v.itens]); // eslint-disable-line react-hooks/exhaustive-deps
  const nVar = (g: GrupoModelo) => g.itens.reduce((a, x) => a + x.refs.length, 0);

  const synDe = (g: Linha) => (prods || []).find((p) => g.chaves.includes(p.modelo || "") && grupoDoProd(p) === grupo)?.categoria || "";
  async function escolherCat(modelos: string[], valor: string) {
    const id = await categoriaEscolhida(v, valor); if (id === undefined) return;
    await gravar(modelos, { categoria_id: id });
  }
  async function gravar(modelos: string[], campos: { categoria_id?: number | null; colecao_id?: number | null }) {
    setGravando(true);
    try {
      const r = await api.visibilidadeGrupoCfg(grupo, modelos, campos);
      if (!r.ok) await dialog.erro("Não consegui salvar.", r.msg || r.error || "");
    } catch (e) { await dialog.erro("Não consegui salvar.", (e as Error).message); }
    setGravando(false);
    v.carregar();
  }
  async function gravarTarja(texto: string | null) {
    const alvos = linhas.filter((g) => marcados.has(g.modelo));
    if (!alvos.length) return;
    if (!(await dialog.confirmar({ titulo: texto ? `Escrever a tarja "${texto}" em ${alvos.length} modelo(s)?` : `Tirar a tarja de ${alvos.length} modelo(s)?`, texto: "Vale só para o grupo " + NOME_GRUPO[grupo] + ". É só o texto sobre a foto no catálogo; não muda o produto.", okLabel: "Aplicar" }))) return;
    setGravando(true);
    try { const r = await api.visibilidadeGrupoTarja(grupo, alvos.flatMap((g) => g.chaves), texto); if (!r.ok) await dialog.erro("Não consegui salvar.", r.msg || r.error || ""); else setLoteTarja(""); }
    catch (e) { await dialog.erro("Não consegui salvar.", (e as Error).message); }
    setGravando(false); v.carregar();
  }
  async function gravarSit(modelos: string[], linha: "em_linha" | "fora_de_linha" | "futuro") {
    setGravando(true);
    try { const r = await api.visibilidadeSituacaoSalvar(grupo, modelos, linha); if (!r.ok) await dialog.erro("Não consegui salvar.", r.msg || r.error || ""); }
    catch (e) { await dialog.erro("Não consegui salvar.", (e as Error).message); }
    setGravando(false); v.carregar();
  }
  const clicar = (g: Linha, e: React.MouseEvent) => {
    const mais = e.ctrlKey || e.metaKey || e.shiftKey;
    if (toque && marcados.size === 1 && marcados.has(g.modelo)) { abrir(g); return; }
    setMarcados((s) => { const n = new Set(mais ? s : []); if (mais && s.has(g.modelo)) n.delete(g.modelo); else n.add(g.modelo); return n; });
  };
  const todos = linhas.length > 0 && linhas.every((g) => marcados.has(g.modelo));
  const nomeCat = (id: number | null) => cats.find((c) => c.id === id)?.nome || "";

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      <div className="tnv-tools">
        <label className="tnv-search"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nome ou referência…" aria-label="Buscar por nome ou referência" /></label>
        <label className="gc-dica" style={{ margin: 0, order: 2 }}>Situação:&nbsp;<select style={sel} value={filtroSit} onChange={(e) => setFiltroSit(e.target.value)} aria-label="Filtrar por situação comercial"><option value="">Todas</option><option value="em_linha">Em linha</option><option value="fora_com">Fora de linha com estoque</option><option value="fora_sem">Fora de linha sem estoque</option><option value="futuro">Futuro lançamento</option></select></label>
        <span className="tnv-fsp" style={{ order: 2 }} />
        <button type="button" className="ds-btn ds-sm ds-sec" style={{ order: 3 }} title="Juntar à mão códigos que são o mesmo modelo" onClick={agrupar}>Agrupar modelos</button>
        {grupo === "ed" && <button type="button" className={"ds-btn ds-sm " + (verED ? "ds-pri" : "ds-sec")} style={{ order: 3 }} onClick={() => setVerED((x) => !x)}>{verED ? "Voltar à lista" : "Publicação e descontos da Edição Limitada"}</button>}
        <span className="gc-dica">{DESCRICAO_GRUPO[grupo]}. Um clique seleciona · dois cliques abrem a ficha{toque ? " · no toque, toque de novo no modelo selecionado" : ""}.</span>
      </div>
      {grupo === "ed" && verED && <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}><EdicaoLimitadaAba aoMudar={v.carregar} /></div>}
      {!(grupo === "ed" && verED) && (<>
      {(
        <div className="gc-lote" role="region" aria-label="Alterar a categoria dos selecionados">
          {marcados.size === 0 ? <span className="gc-dica" style={{ margin: 0 }}>Nenhum modelo selecionado. Marque um ou mais para mudar a categoria de uma vez.</span> : <><b>{marcados.size}</b> {marcados.size === 1 ? "modelo selecionado" : "modelos selecionados"}</>}
          <span className="sp" />
          <label>Categoria:&nbsp;
            <select style={sel} disabled={marcados.size === 0} value={loteCat} onChange={(e) => setLoteCat(e.target.value)} aria-label="Categoria para aplicar nos selecionados">
              <option value="">— não mudar —</option>
              <OpcoesCategoria v={v} />
            </select>
          </label>
          <label>Coleção:&nbsp;
            <select style={sel} disabled={marcados.size === 0} value={loteCol} onChange={(e) => setLoteCol(e.target.value)} aria-label="Coleção para aplicar nos selecionados">
              <option value="">— não mudar —</option>
              <option value="0">Sem coleção</option>
              {cols.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
          </label>
          <label>Situação:&nbsp;
            <select style={sel} disabled={marcados.size === 0} value={loteSit} onChange={(e) => setLoteSit(e.target.value)} aria-label="Situação comercial para aplicar nos selecionados">
              <option value="">— não mudar —</option><option value="em_linha">Em linha</option><option value="fora_de_linha">Fora de linha</option><option value="futuro">Futuro lançamento</option>
            </select>
          </label>
          <button type="button" className="ds-btn ds-sm ds-pri" disabled={(!loteCat && !loteCol && !loteSit) || gravando || marcados.size === 0} onClick={async () => {
            const alvos = linhas.filter((g) => marcados.has(g.modelo));
            if (loteSit) {
              // PRÉVIA: mostra os modelos e as referências que serão afetados antes de aplicar
              const nome = { em_linha: "Em linha", fora_de_linha: "Fora de linha", futuro: "Futuro lançamento" }[loteSit as "em_linha"];
              const lista = alvos.slice(0, 14).map((g) => `• ${g.nome} (${refBase(g)}): ${g.itens.flatMap((x) => x.refs).slice(0, 6).join(", ")}${g.itens.flatMap((x) => x.refs).length > 6 ? "…" : ""}`).join("\n") + (alvos.length > 14 ? `\n… e mais ${alvos.length - 14} modelo(s)` : "");
              const aviso = loteSit === "futuro" ? "\n\nFuturo lançamento some de TODOS os catálogos até você mudar para Em linha." : loteSit === "fora_de_linha" ? "\n\nFora de linha vende só o estoque e some quando zerar. Sem desconto e sem reposição." : "";
              if (!(await dialog.confirmar({ titulo: `Mudar para "${nome}" em ${alvos.length} modelo(s)?`, texto: `Vale só para o grupo ${NOME_GRUPO[grupo]}; o mesmo modelo em outro grupo não muda.\n\n${lista}${aviso}`, okLabel: "Aplicar" }))) return;
              await gravarSit(alvos.flatMap((g) => g.chaves), loteSit as "em_linha"); setLoteSit("");
              if (!loteCat && !loteCol) return;
            }
            if (!loteCat && !loteCol) return;
            const partes = [loteCat && `categoria ${loteCat === "0" ? "(nenhuma)" : `"${nomeCat(Number(loteCat))}"`}`, loteCol && `coleção ${loteCol === "0" ? "(nenhuma)" : `"${cols.find((c) => c.id === Number(loteCol))?.nome || ""}"`}`].filter(Boolean).join(" e ");
            if (!(await dialog.confirmar({ titulo: `Aplicar ${partes} em ${marcados.size} modelo(s)?`, texto: `Vale só para o grupo ${NOME_GRUPO[grupo]}. Os mesmos nomes nos outros grupos não mudam.`, okLabel: "Aplicar" }))) return;
            const campos: { categoria_id?: number | null; colecao_id?: number | null } = {};
            if (loteCat) campos.categoria_id = loteCat === "0" ? null : Number(loteCat);
            if (loteCol) campos.colecao_id = loteCol === "0" ? null : Number(loteCol);
            await gravar(linhas.filter((g) => marcados.has(g.modelo)).flatMap((g) => g.chaves), campos); setLoteCat(""); setLoteCol("");
          }}>Aplicar</button>
          <label>Tarja:&nbsp;
            <input style={{ ...sel, width: 150 }} maxLength={24} disabled={marcados.size === 0} value={loteTarja} onChange={(e) => setLoteTarja(e.target.value)} placeholder="Texto sobre a foto" aria-label="Tarja para aplicar nos selecionados" />
          </label>
          <button type="button" className="ds-btn ds-sm ds-pri" disabled={!loteTarja.trim() || gravando || marcados.size === 0} onClick={() => gravarTarja(loteTarja.trim())}>Aplicar tarja</button>
          <button type="button" className="ds-btn ds-sm ds-sec" disabled={gravando || marcados.size === 0} title="Tira a tarja dos modelos selecionados" onClick={() => gravarTarja(null)}>Tirar tarja</button>
          <button type="button" className="ds-btn ds-sm ds-sec" disabled={marcados.size === 0} onClick={() => setMarcados(new Set())}>Limpar seleção</button>
        </div>
      )}
      <div className="tnv-tblbox" style={{ flex: 1, minHeight: 0 }}>
        <div className="tnv-scroll" ref={rolagem}>
          {v.erro ? <div className="tnv-vaz2">{v.erro}</div> : !v.itens ? <div className="tnv-vaz2">Carregando…</div> : !linhas.length ? <div className="tnv-vaz2">{q ? "— nada encontrado nesta busca" : `— nenhum produto do grupo ${NOME_GRUPO[grupo]} no Syntech`}</div> : (
            <table className="ds-rt gc-grupo" aria-label={`Modelos do grupo ${NOME_GRUPO[grupo]}`}>
              <colgroup><col style={{ width: 36 }} /><col style={{ width: 120 }} /><col style={{ width: grupo === "cl" ? 250 : 190 }} /><col style={{ width: 80 }} /><col style={{ width: 64 }} /><col style={{ width: 96 }} /><col style={{ width: 210 }} /><col style={{ width: 200 }} /><col style={{ width: 200 }} /></colgroup>
              <thead><tr>
                <th className="ck"><input type="checkbox" aria-label="Selecionar todos" checked={todos} onChange={() => setMarcados(todos ? new Set() : new Set(linhas.map((g) => g.modelo)))} /></th>
                <th>Ref. base</th><th>{grupo === "cl" ? "Modelo · cliente" : "Modelo"}</th><th className="n">Variantes</th><th className="n">Fotos</th><th title="Interno · Representante · Cliente">Quem vê</th><th title="Em linha · Fora de linha · Futuro lançamento">Situação comercial</th><th>Categoria</th><th>Coleção</th>
              </tr></thead>
              <tbody>
                {linhas.map((g) => {
                  const on = marcados.has(g.modelo);
                  const cur = catDe(g), cc = colDe(g);
                  return (
                    <tr key={g.modelo} className={"ds-click" + (on ? " ds-sel" : "")} aria-selected={on} onClick={(e) => clicar(g, e)} onDoubleClick={() => abrir(g)}>
                      <td className="ck" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" aria-label={`Selecionar ${g.nome}`} checked={on} onChange={() => setMarcados((s) => { const n = new Set(s); if (n.has(g.modelo)) n.delete(g.modelo); else n.add(g.modelo); return n; })} />
                      </td>
                      <td className="b">{refBase(g)}</td>
                      <td className="b">{escrita(g.nome)}{cfg.get(`${grupo}:${g.chaves[0]}`)?.tarja && <small className="gc-tarja" title="Tarja sobre a foto no catálogo">{cfg.get(`${grupo}:${g.chaves[0]}`)?.tarja}</small>}{grupo === "cl" && <small className="gc-cli">{g.cliente || "sem cliente vinculado"}</small>}</td>
                      <td className="n">{nVar(g)}</td>
                      <td className="n">{prods ? fotosDe(g) : "…"}</td>
                      <td><QuemVe refs={refsDosItens(g.itens)} ef={v.efetiva} /></td>
                      <td onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
                        {(() => { const x = sitDe(g); return (<span className="gc-sit">
                          <select style={{ ...sel, width: 128 }} value={x.s === "misto" ? "" : x.s} disabled={gravando} aria-label={`Situação comercial de ${g.nome}`} onChange={(e) => gravarSit(g.chaves, e.target.value as "em_linha")}>
                            {x.s === "misto" && <option value="">Misto</option>}<option value="em_linha">Em linha</option><option value="fora_de_linha">Fora de linha</option><option value="futuro">Futuro lançamento</option>
                          </select>
                          {x.s === "fora_de_linha" && (x.estoque ? <i className="u" title="Aparece nos catálogos com o selo Últimas unidades, enquanto houver saldo.">Últimas un.</i> : <i className="z" title="Sem saldo livre: fora dos catálogos comerciais. Continua aqui para consulta.">sem estoque</i>)}
                          {x.s === "futuro" && <i className="f" title="Não aparece em nenhum catálogo até virar Em linha.">oculto</i>}
                        </span>); })()}
                      </td>
                      <td onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
                        <select style={{ ...sel, width: "100%" }} value={cur ?? 0} disabled={gravando} aria-label={`Categoria de ${g.nome}`} onChange={(e) => escolherCat(g.chaves, e.target.value)}>
                          <OpcoesCategoria v={v} nomeSyntech={synDe(g)} />
                          {cur != null && !cats.some((c) => c.id === cur) && <option value={cur}>(categoria desativada)</option>}
                        </select>
                      </td>
                      <td onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
                        <select style={{ ...sel, width: "100%" }} value={cc ?? 0} disabled={gravando} aria-label={`Coleção de ${g.nome}`} onChange={(e) => gravar(g.chaves, { colecao_id: Number(e.target.value) || null })}>
                          <option value={0}>— sem coleção —</option>
                          {cols.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
                          {cc != null && !cols.some((c) => c.id === cc) && <option value={cc}>(coleção desativada)</option>}
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
      <BarraMassa v3={v3} grupos={linhas} marcados={marcados} limpar={() => setMarcados(new Set())} mudarVis={mudarVis} />
      </>)}
      <div className="tnv-foot"><span>Grupo <b>{NOME_GRUPO[grupo]}</b>: <b>{linhas.length}</b> modelos · <b>{linhas.reduce((a, g) => a + nVar(g), 0)}</b> variantes</span><span className="sp" /><span className="env">Categoria comercial só organiza o catálogo; não muda o produto no Syntech.</span></div>
    </div>
  );
}
