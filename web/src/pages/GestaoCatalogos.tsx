// GESTÃO DE CATÁLOGOS — central administrativa (só Master). Etapa 1: tela principal (3 catálogos, abas), aba
// Produtos (modelos agrupados, ficha do modelo) e aba Visibilidade (configuração detalhada). Fotos, Categorias e
// coleções, Banners e Configurações entram nas próximas etapas. Planejamento: docs/16-GESTAO-DE-CATALOGOS.md.
import { LojaB2B } from "./ConfigLoja";
import CarteiraRegras from "../components/CarteiraRegras";
import EnvioSyntech from "../components/EnvioSyntech";
import LimpezaTestes from "../components/LimpezaTestes";
import EdicaoLimitadaAba from "../components/EdicaoLimitadaAba";
import { useEffect, useMemo, useState, useRef } from "react";
import { dialog } from "../ds/dialog";
import ModeloLista, { ehAguardando, ehPendente } from "../components/ModeloLista";
import FotosAba from "./FotosAba";
import PaginaCategorias from "./PaginaCategorias";
import PaginaColecoes from "./PaginaColecoes";
import HistoricoCatalogo from "../components/HistoricoCatalogo";
import PaginasCategorias from "../components/PaginasCategorias";
import GestaoGrupo, { type EstadoLista } from "./GestaoGrupo";
import { GRUPOS, type GrupoCat } from "../components/grupos";
import BannersAba from "./BannersAba";
import CatalogoConfig from "../components/CatalogoConfig";
import { useFotosLoja, prodsDoModelo } from "../components/ModeloCampos";
import AgruparJanela from "../components/AgruparJanela";
import { abrirCatalogoInterno } from "../components/abrirCatalogoInterno";
import FichaModelo from "../components/FichaModelo";
import FichaGrupo, { type LinhaGrupo } from "../components/FichaGrupo";
import VisibilidadeAba from "./VisibilidadeAba";
import { useVisibilidade } from "../components/useVisibilidade";
import { agruparModelos, situacaoGrupo, type GrupoModelo } from "../components/ModelosAgrupados";
import PaginaInicialAba from "./PaginaInicialAba";
import { useGestaoV3, BarraMassa, TelaLiberacoes, TelaColecoes, ConfigRegra, sitDe, disponibilidade, liberacoesDoItem } from "../components/gestaoV3";
import { api } from "../api";
import "../tecelagem-nova.css";

type Aba = GrupoCat | "categorias" | "colecoes" | "inicio" | "banners" | "paginas" | "config" | "produtos" | "visibilidade" | "liberacoes" | "limitada" | "fotos";
// Menu por TIPO de produto (Normal, ED, KT, CL, PE) e depois as áreas gerais. "Telas antigas" é provisório: as funções delas
// passam para a ficha de cada modelo (etapas 2 e 4) e esse item sai do menu. Nada foi apagado.
const AREAS: [string, [Aba, string][]][] = [
  ["Normal", [["normal", "Normal"]]], ["ED", [["ed", "ED"]]], ["KT", [["kt", "KT"]]], ["CL", [["cl", "CL"]]], ["PE", [["pe", "PE"]]],
  ["Categorias", [["categorias", "Categorias"]]],
  ["Coleções", [["colecoes", "Coleções"]]],
  ["Aparência", [["inicio", "Página inicial"], ["banners", "Banners"], ["paginas", "Páginas das categorias"]]],
  ["Configurações", [["config", "Configurações"]]],
];
const ehGrupo = (a: Aba): a is GrupoCat => (GRUPOS as readonly string[]).includes(a);
const ICO = {
  interno: <path d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-6h6v6" />,
  rep: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8" /></>,
  cli: <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />,
};
// Categorias do catálogo, na mesma ordem em que aparecem na loja (as criadas no painel vêm depois).
const ORDEM_CAT = ["Pronta Entrega", "Linha Polisoft", "Linha Soft", "Natal", "Edição Limitada", "Outros"];
const SEM_CAT = "Sem categoria";
const CATALOGOS = [
  { nome: "Catálogo Interno", curto: "Interno", ico: ICO.interno, url: "" },
  { nome: "Catálogo do Representante", curto: "Representante", ico: ICO.rep, url: "https://vendas.bigtricot.com.br" },
  { nome: "Catálogo do Cliente", curto: "Cliente", ico: ICO.cli, url: "https://pedidos.bigtricot.com.br" },
];

// Ao atualizar a página (F5) a tela volta exatamente onde estava: mesma aba e mesma ficha aberta.
const CHAVE_ESTADO = "gc_estado";
const lerEstado = (): { aba?: string; modelo?: string | null } => { try { return JSON.parse(sessionStorage.getItem(CHAVE_ESTADO) || "{}"); } catch { return {}; } };

export default function GestaoCatalogos() {
  const v = useVisibilidade();
  const v3 = useGestaoV3();
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const marcarModelos = (ms: string[], on: boolean) => setMarcados((s) => { const n = new Set(s); for (const m of ms) if (on) n.add(m); else n.delete(m); return n; });
  const mudarVisMassa = async (gs: GrupoModelo[], vis: string) => { for (const x of gs.flatMap((g) => g.itens)) { const r = await api.visibilidadeSalvar(x.base, vis, x.obs); if (r.error) { await dialog.erro("Não foi possível gravar", r.msg || r.error); break; } } await v.carregar(); };
  const fotos = useFotosLoja();
  const salvo = useRef(lerEstado()); // aba e ficha de antes da atualização
  const [aba, setAbaDireto] = useState<Aba>(() => (AREAS.some(([, subs]) => subs.some(([k]) => k === salvo.current.aba)) ? (salvo.current.aba as Aba) : "normal"));
  const sujo = useRef(false); // aba com mudanças ainda não salvas
  const setAba = async (a: Aba) => { if (a === aba) return; if (sujo.current && !(await dialog.confirmar({ titulo: "Sair sem salvar?", texto: "As mudanças desta aba serão perdidas.", okLabel: "Sair sem salvar", perigo: true }))) return; sujo.current = false; setAbaDireto(a); };
  const marcar = (s: boolean) => { sujo.current = s; };
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<"todos" | "publicos" | "restritos" | "pendentes">("todos");
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const [ficha, setFicha] = useState<string | null>(null);
  const [fichaGrp, setFichaGrp] = useState<LinhaGrupo | null>(null); // ficha aberta a partir da lista de um grupo
  useEffect(() => {
    if (salvo.current.modelo && !fichaGrp) return; // ainda reabrindo a ficha de antes da atualização
    try { sessionStorage.setItem(CHAVE_ESTADO, JSON.stringify({ aba, modelo: fichaGrp?.modelo || null })); } catch { /* sem armazenamento: só não lembra */ }
  }, [aba, fichaGrp]);
  const [estadosLista, setEstadosLista] = useState<Record<string, EstadoLista>>({}); // busca, seleção e rolagem de cada grupo
  const [agrupando, setAgrupando] = useState(false);
  const [cfgCat, setCfgCat] = useState<"Interno" | "Representante" | "Cliente" | null>(null);

  const [cat, setCat] = useState(""); // categoria escolhida ("" = todas)
  const q = busca.trim().toLowerCase();
  // Edição Limitada (códigos ED) NÃO se mistura com os produtos comuns: tem aba própria (ED1012 ≠ 1012).
  const grupos = useMemo(() => agruparModelos((v.itens || []).filter((x) => !(x.refs.length && x.refs.every((r) => /^ED\d/i.test(r.trim()))))), [v.itens]);
  const fichaG = ficha ? grupos.find((g) => g.modelo === ficha) || null : null;
  // Em que categorias cada modelo aparece: as mesmas do catálogo (um kit conta no modelo das peças) + as criadas no painel.
  const catsDe = new Map<string, string[]>();
  if (fotos.prods) for (const g of grupos) {
    const s = new Set(prodsDoModelo(fotos.prods, g.modelo, v.agrupados).map((p) => p.categoria));
    const propria = v.categorias.find((c) => c.id === v.fichas[g.modelo]?.categoria_id);
    if (propria) s.add(propria.nome);
    catsDe.set(g.modelo, s.size ? [...s] : [SEM_CAT]);
  }
  const nomesCat = [...new Set([...ORDEM_CAT, ...v.categorias.map((c) => c.nome), SEM_CAT])];
  const abasCat = nomesCat.map((nome) => ({ nome, n: grupos.filter((g) => catsDe.get(g.modelo)?.includes(nome)).length })).filter((a) => a.n > 0 || a.nome === cat);
  const daCat = cat && fotos.prods ? grupos.filter((g) => catsDe.get(g.modelo)?.includes(cat)) : grupos;
  const casaVar = (x: GrupoModelo["itens"][number]) => x.base.includes(q) || x.refs.some((r) => r.toLowerCase().includes(q)) || x.nome.toLowerCase().includes(q) || x.grupo.toLowerCase().includes(q);
  const casa = (g: GrupoModelo) => !q || g.modelo.includes(q) || g.nome.toLowerCase().includes(q) || g.itens.some(casaVar);
  const noFiltro = (g: GrupoModelo) => {
    const s = situacaoGrupo(g);
    return filtro === "todos" || (filtro === "publicos" ? s === "publico" && !ehPendente(g) && !ehAguardando(g) : filtro === "restritos" ? s !== "publico" : ehPendente(g) || ehAguardando(g));
  };
  const linhas = daCat.filter((g) => noFiltro(g) && casa(g));
  const abertosEf = useMemo(() => {
    const s = new Set(abertos);
    if (q) for (const g of linhas) if (g.itens.some(casaVar) && !g.modelo.includes(q) && !g.nome.toLowerCase().includes(q)) s.add(g.modelo);
    return s;
  }, [abertos, linhas, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const nPub = daCat.filter((g) => situacaoGrupo(g) === "publico" && !ehPendente(g) && !ehAguardando(g)).length;
  const nRes = daCat.filter((g) => situacaoGrupo(g) !== "publico").length;
  const nPen = daCat.filter((g) => ehPendente(g) || ehAguardando(g)).length;
  const nVar = linhas.reduce((a, g) => a + g.itens.length, 0);
  const tudo = linhas.length > 0 && linhas.every((g) => abertos.has(g.modelo));
  // foto REAL do modelo (a do catálogo: nossa foto se houver, senão a do Syntech)
  const fotoDe = (g: GrupoModelo): string => { const ps = prodsDoModelo(fotos.prods, g.modelo, v.agrupados); return ps.find((p) => p.foto)?.foto || ps.flatMap((p) => p.cores).find((c) => c.foto)?.foto || ""; };
  const alternar = (m: string) => setAbertos((s) => { const n = new Set(s); if (n.has(m)) n.delete(m); else n.add(m); return n; });

  return (
    <div className="quadro-page tec-nova gcm">
      <div className="tnv tnv-app" style={{ height: "calc(100vh - 150px)", display: "flex", flexDirection: "column" }}>
        <div className="tnv-faixa">
          <span className="tnv-fic"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{ICO.cli}</svg></span>
          <h1>Gestão de Catálogos</h1>
          {CATALOGOS.map((c, ci) => (
            <span key={c.nome} className="gc-cat" title={c.nome}>
              <span>{c.curto}</span>
              <button type="button" onClick={async () => { if (c.url) { window.open(c.url, "_blank"); return; } const e = await abrirCatalogoInterno(); if (e) dialog.erro("Catálogo Interno", e); }}>{c.url ? "Visualizar" : "Abrir"}</button>
              <button type="button" onClick={() => setCfgCat(((["Interno", "Representante", "Cliente"] as const)[ci]))}>Configurar</button>
            </span>
          ))}
          <span className="tnv-fsp" />{typeof location !== "undefined" && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) && <span className="ds-ambiente-teste" style={{ marginRight: 12 }}>Ambiente de teste</span>}<span style={{ fontSize: 12, color: "#9fb0cc" }}>Só o Master · não é alterado pelo Syntech</span>
        </div>
        <div className="gc-tabs">{AREAS.map(([nm, subs]) => <button key={nm} type="button" className={subs.some(([k]) => k === aba) ? "on" : ""} onClick={() => { setFichaGrp(null); if (!subs.some(([k]) => k === aba)) setAba(subs[0][0]); }}>{nm}</button>)}</div>
        {AREAS.filter(([, subs]) => subs.length > 1 && subs.some(([k]) => k === aba)).map(([nm, subs]) => <div key={nm} className="tnv-tools"><span className="gc-seg">{subs.map(([k, n]) => <button key={k} type="button" className={aba === k ? "on" : ""} onClick={() => setAba(k)}>{n}</button>)}</span></div>)}
        {ehGrupo(aba) && fichaGrp && (() => {
          // Anterior/Próximo seguem a lista como estava na tela (grupo, ordem, busca e filtros); a ficha remonta no novo modelo, no topo.
          const lista = estadosLista[aba]?.linhas || [], i = lista.findIndex((x) => x.modelo === fichaGrp.modelo);
          const nav = i < 0 ? null : { pos: i + 1, total: lista.length, anterior: i > 0 ? () => setFichaGrp(lista[i - 1]) : null, proximo: i < lista.length - 1 ? () => setFichaGrp(lista[i + 1]) : null };
          return <FichaGrupo key={aba + fichaGrp.modelo} grupo={aba} g={{ ...fichaGrp, itens: fichaGrp.itens.map((x) => (v.itens || []).find((n) => n.base === x.base) || x) }} v={v} v3={v3} fotos={fotos} navegacao={nav} onFechar={() => setFichaGrp(null)} />;
        })()}
        {ehGrupo(aba) && !fichaGrp && <GestaoGrupo key={aba} grupo={aba} restaurar={salvo.current.aba === aba ? salvo.current.modelo || null : null} aoRestaurar={() => { salvo.current.modelo = null; }} v={v} v3={v3} agrupar={() => setAgrupando(true)} mudarVis={mudarVisMassa} prods={fotos.prods} abrir={setFichaGrp} estado={estadosLista[aba] || { busca: "", sel: [], rolagem: 0 }} guardar={(e) => setEstadosLista((s) => ({ ...s, [aba]: e }))} />}
        {aba === "liberacoes" && <TelaLiberacoes v3={v3} grupos={grupos} />}
        {aba === "colecoes" && <PaginaColecoes v={v} v3={v3} grupos={grupos} />}

        {aba === "produtos" && (
          <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
            <div className="tnv-dtabs-wrap">
              <div className="tnv-dtabs cmp" aria-label="Categorias do catálogo">
                {[{ nome: "", n: grupos.length }, ...abasCat].map((a) => (
                  <button key={a.nome || "todas"} type="button" className={"tnv-dtab" + (cat === a.nome ? " on" : "")} aria-pressed={cat === a.nome} onClick={() => setCat(a.nome)}>
                    <span className="main"><span className="nm">{a.nome || "Todas as categorias"}</span></span><span className="ct">{v.itens ? a.n : "…"}</span>
                  </button>
                ))}
                {!fotos.prods && <span className="rj-nota" style={{ margin: 0, alignSelf: "center" }}>{fotos.erro || "Carregando categorias…"}</span>}
              </div>
            </div>
            <div className="tnv-tools">
              <label className="tnv-search"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar modelo, referência ou código (inclui variações)" /></label>
              <span className="gc-seg">
                {([["todos", "Todos", daCat.length, ""], ["publicos", "Públicos", nPub, ""], ["restritos", "Restritos", nRes, "r"], ["pendentes", "Pendentes", nPen, ""]] as const).map(([k, nm, n, c]) => (
                  <button key={k} type="button" className={c + (filtro === k ? " on" : "")} onClick={() => setFiltro(k)}>{nm}<b>{v.itens ? n : "…"}</b></button>
                ))}
              </span>
              <button type="button" className="tnv-tbtn" onClick={() => setAbertos(tudo ? new Set() : new Set(linhas.map((g) => g.modelo)))}>{tudo ? "Recolher todos" : "Expandir todos"}</button>
              <button type="button" className="tnv-tbtn" title="Juntar produtos que são o mesmo modelo" onClick={() => setAgrupando(true)}>Agrupar produtos</button>
              <span className="gc-leg">
                <span><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#0f766e" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg> Publicado</span>
                <span><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#9aa3b2" strokeWidth="2.2" strokeLinecap="round"><path d="M5 12h14" /></svg> Oculto</span>
                <span><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#c2410c" strokeWidth="2.2" strokeLinecap="round"><circle cx="12" cy="12" r="8" /><path d="M12 4v16" /></svg> Parcial</span>
              </span>
            </div>
            <BarraMassa v3={v3} grupos={grupos} marcados={marcados} limpar={() => setMarcados(new Set())} mudarVis={mudarVisMassa} />
            <div className="tnv-tblbox" style={{ flex: 1, minHeight: 0 }}>
              <div className="tnv-scroll">
                {v.erro ? <div className="tnv-vaz2">{v.erro}</div> : !v.itens ? <div className="tnv-vaz2">Carregando…</div>
                  : <ModeloLista grupos={linhas} abertos={abertosEf} alternar={alternar} fotosBase={v.fotosBase} fotoDe={fotoDe} onEditar={(g) => setFicha(g.modelo)} vazio="— nada neste filtro" marcados={marcados} marcar={marcarModelos} disp={(g) => disponibilidade(g.itens.flatMap((x) => x.refs))} colecao={(g) => { const s = sitDe(v3.d, g.modelo); const nLib = liberacoesDoItem(v3.d, [g.modelo, ...g.itens.flatMap((x) => x.refs)]).filter((l) => l.situacao === "valendo").length; return <span>{v3.d?.nomes[s?.categoria || "atual"] || "…"}{s?.linha === "fora_de_linha" && <span className="gc-sit pe" style={{ marginLeft: 6 }}>Fora de linha</span>}{nLib > 0 && <span className="gc-sit" style={{ marginLeft: 6 }} title="Liberações especiais valendo">{nLib} lib.</span>}</span>; }} />}
              </div>
            </div>
            <div className="tnv-foot"><span>Exibindo: <b>{linhas.length}</b> modelos · <b>{nVar}</b> variações{cat ? <> · categoria <b>{cat}</b></> : null}</span><span className="sp" /><span className="env" title="A ponte compara todos os códigos do Syntech com os nossos a cada rodada (2 min).">{!v.ponte ? "Ponte de produtos: sem conferência ainda" : (() => { const min = Math.max(0, Math.round((Date.now() - new Date(v.ponte.quando).getTime()) / 60000)); return `Ponte de produtos: conferido há ${min} min · Syntech ${v.ponte.total_syntech} · aqui ${v.ponte.total_nosso}` + (v.ponte.n_faltando ? ` · faltando ${v.ponte.n_faltando}` : " · nada faltando") + (v.ponte.n_fantasmas ? ` · ${v.ponte.n_fantasmas} só aqui` : ""); })()}</span></div>
          </div>
        )}
        {aba === "visibilidade" && <VisibilidadeAba itens={v.itens} erro={v.erro} busy={v.busy} carregar={v.carregar} mudar={v.mudar} mudarLote={v.mudarLote} />}
        {aba === "limitada" && <EdicaoLimitadaAba aoMudar={v.carregar} />}
        {aba === "inicio" && <PaginaInicialAba onSujo={marcar} irBanners={() => setAba("banners")} />}
        {aba === "fotos" && <FotosAba agrupados={v.agrupados} onSujo={marcar} />}
        {aba === "categorias" && <PaginaCategorias v={v} prods={fotos.prods} />}
        {aba === "paginas" && <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}><PaginasCategorias onSujo={marcar} /></div>}
        {aba === "banners" && <BannersAba onSujo={marcar} />}
        {aba === "config" && (
          <div className="gc-pag">
            <p className="gc-mut" style={{ marginTop: 0 }}>Regras gerais do catálogo. Nada aqui lista produtos: o produto se configura na ficha dele. As informações de cada catálogo ficam no botão <b>Configurar</b> da barra do topo (Interno, Representante ou Cliente).</p>
            <div className="ds-seclab">Acessos e permissões</div>
            <p className="gc-mut">Quem pode ver tudo, alterar, publicar e liberar é definido em Acessos (menu do sistema). Alterações de catálogo são sempre do Master. A regra de quem vê o quê:</p>
            <ConfigRegra v3={v3} />
            <div className="ds-seclab" style={{ marginTop: 20 }}>Conferir o que cada um vê</div>
            <p className="gc-mut">Escolha um representante ou cliente e veja o catálogo como ele vê (só consulta, não altera nada).</p>
            <div className="gc-vit"><TelaLiberacoes v3={v3} grupos={grupos} /></div>
            <div className="ds-seclab" style={{ marginTop: 20 }}>Integração com o Syntech</div>
            <p className="gc-mut">O catálogo só insere o pedido novo no Syntech. Aprovar e faturar continuam manuais, dentro do Syntech. Produtos, preços, estoques e categorias do Syntech chegam automáticos e são somente leitura aqui.</p>
            <EnvioSyntech />
            <div className="ds-seclab" style={{ marginTop: 20 }}>Regras comerciais e carteira</div>
            <CarteiraRegras />
            <div className="ds-seclab" style={{ marginTop: 20 }}>Reservas de estoque e loja B2B</div>
            <p className="gc-mut">Só KT e ED têm estoque limitado e reserva; os demais são sob encomenda.</p>
            <LojaB2B />
            <div className="ds-seclab" style={{ marginTop: 20 }}>Histórico de alterações</div>
            <p className="gc-mut">Quem mudou o quê e quando: categorias, coleções, visibilidade, fotos e condições comerciais, com o valor de antes e o de depois.</p>
            <HistoricoCatalogo />
            <div className="ds-seclab" style={{ marginTop: 20 }}>Manutenção (restrita)</div>
            <p className="gc-mut">Funções que apagam dados. Pedem confirmação por escrito e valem só para pedidos de teste escolhidos por você.</p>
            <LimpezaTestes />
          </div>
        )}
      </div>
      {fichaG && !fichaGrp && <FichaModelo g={fichaG} v={v} v3={v3} onFechar={() => { setFicha(null); setFichaGrp(null); }} />}
      {agrupando && <AgruparJanela grupos={grupos} onFechar={() => setAgrupando(false)} onFeito={v.carregar} />}
      {cfgCat && <CatalogoConfig inicial={cfgCat} onFechar={() => setCfgCat(null)} irAba={setAba} />}
    </div>
  );
}
