// FICHA COMPLETA DO MODELO DENTRO DE UM GRUPO ("KT | PÉROLA"): tela cheia, tudo na mesma página, sem abas.
// Fotos e vídeos · personalização comercial (categoria, coleção, descrição, publicação) · quem vê · produtos e tamanhos.
// Cada grupo é independente: aqui só entram os anúncios e os códigos DESTE grupo (o KT não mexe no Normal do mesmo nome).
// Nada daqui altera código, preço, estoque ou o Syntech (o que vem de lá aparece marcado e somente leitura).
import { escrita } from "../../../src/escrita";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, type LojaImagemProduto, type VisItem } from "../api";
import { dialog } from "../ds/dialog";
import { Syn } from "../ds/Syn";
import { OpcoesCategoria, categoriaEscolhida } from "./CategoriaSelect";
import { ROTULO_VIS, rotuloGrupo, type GrupoModelo, type Vis } from "./ModelosAgrupados";
import { codigosDoModelo, ehAguardando, ehPendente } from "./ModeloLista";
import { DescricaoModelo, modeloDoProd, type useFotosLoja } from "./ModeloCampos";
import GaleriaModelo from "./GaleriaModelo";
import ClientesAutorizados from "./ClientesAutorizados";
import { FichaColecao, type V3 } from "./gestaoV3";
import { AlvoBotoes, ALVOS, NOME_CAT, type AlvoNome, QuemVe, nivelDeRefs, refsDosItens } from "./QuemVe";
import { DESCRICAO_GRUPO, NOME_GRUPO, grupoDoProd, type GrupoOuNenhum } from "./grupos";
import type { VisCtx } from "./useVisibilidade";

const sel = { height: 30, border: "1px solid #cfd7e3", borderRadius: 4, padding: "0 8px", font: "inherit", fontSize: 13.5, background: "#fff" } as const;
export type LinhaGrupo = GrupoModelo & { chaves?: string[]; cliente?: string };

export type NavegacaoFicha = { pos: number; total: number; anterior: (() => void) | null; proximo: (() => void) | null };
export default function FichaGrupo({ grupo, g, v, v3, fotos, onFechar, navegacao }: {
  grupo: GrupoOuNenhum; g: LinhaGrupo; v: VisCtx; v3: V3; fotos: ReturnType<typeof useFotosLoja>; onFechar: () => void; navegacao?: NavegacaoFicha | null;
}) {
  const nav = useNavigate();
  const [sujo, setSujo] = useState(false); // galeria com mudanças ainda não publicadas
  const [gravando, setGravando] = useState(false);
  const acoesGaleria = useRef<{ publicar: () => Promise<boolean> } | null>(null);
  const [versaoGaleria, setVersaoGaleria] = useState(0); // remonta a galeria depois de copiar fotos de outro grupo
  const chaves = g.chaves || [g.modelo];
  const k0 = chaves[0];
  const pend = ehPendente(g), aguarda = ehAguardando(g);
  const refs = refsDosItens(g.itens);
  // Antes de sair deste modelo (voltar à lista ou trocar de modelo): se a galeria tem mudanças sem publicar, pergunta. Nunca publica sozinho.
  async function podeSair(): Promise<boolean> {
    if (!sujo) return true;
    const r = await dialog.escolher("Fotos e vídeos ainda não publicados", "Você mexeu na galeria deste modelo e não publicou. O que prefere fazer?", [{ valor: "publicar", label: "Publicar galeria" }, { valor: "descartar", label: "Descartar mudanças" }, { valor: "ficar", label: "Continuar editando" }]);
    if (r === "publicar") return (await acoesGaleria.current?.publicar()) ?? false;
    return r === "descartar";
  }
  const fechar = async () => { if (await podeSair()) onFechar(); };
  const ir = async (f: (() => void) | null) => { if (f && !gravando && (await podeSair())) f(); };
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !sujo) onFechar(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onFechar, sujo]);

  // anúncios (produtos da loja) deste modelo E deste grupo — é isso que mantém os grupos independentes
  const prodsGrupo = useMemo(() => (fotos.prods || []).filter((p) => chaves.includes(modeloDoProd(p, v.agrupados)) && grupoDoProd(p) === grupo), [fotos.prods, g, grupo, v.agrupados]); // eslint-disable-line react-hooks/exhaustive-deps
  const soDoGrupo = (p: { id: string; kit?: boolean; categoria?: string }) => grupoDoProd(p) === grupo;

  // categoria e coleção DESTE grupo (a gravada para o grupo; se nunca foi mexida, a que já existia antes dos grupos)
  const cfg = (v.grupoCfg || []).find((r) => r.grupo === grupo && r.modelo === k0);
  const cat = cfg ? cfg.categoria_id : (v.fichas[k0]?.categoria_id ?? null);
  const col = cfg ? cfg.colecao_id : (v.fichas[k0]?.colecao_id ?? null);
  const cats = (v.categorias || []).filter((c) => c.ativa), cols = (v.colecoes || []).filter((c) => c.ativa);
  async function gravar(campos: { categoria_id?: number | null; colecao_id?: number | null }) {
    setGravando(true);
    try { const r = await api.visibilidadeGrupoCfg(grupo, chaves, campos); if (!r.ok) await dialog.erro("Não consegui salvar.", r.msg || r.error || ""); }
    catch (e) { await dialog.erro("Não consegui salvar.", (e as Error).message); }
    setGravando(false); v.carregar();
  }

  // PUBLICAÇÃO só deste grupo
  async function publicar(aguardar: boolean) {
    const ok = await dialog.confirmar(aguardar
      ? { titulo: `Voltar "${g.nome}" (${NOME_GRUPO[grupo]}) para aguardando?`, texto: `Os códigos do grupo ${NOME_GRUPO[grupo]} somem dos catálogos de Representante e Cliente. Os outros grupos do mesmo nome não mudam.`, okLabel: "Voltar a aguardar" }
      : { titulo: `Liberar "${g.nome}" (${NOME_GRUPO[grupo]}) nos catálogos?`, texto: `Só os códigos do grupo ${NOME_GRUPO[grupo]} passam a aparecer para Representante e Cliente, conforme a visibilidade de cada código. Os outros grupos do mesmo nome não mudam.`, okLabel: "Liberar" });
    if (!ok) return;
    setGravando(true);
    try {
      // Edição Limitada tem rota própria (publica/retira todos os códigos ED do modelo); a rota geral só enxerga os códigos normais.
      if (grupo === "ed") await api.catalogoEDAcao({ modelos: [k0], acao: aguardar ? "aguardar" : "publicar" });
      else { const r = await api.visibilidadeLiberar(k0, aguardar, false, grupo); if (!r.ok) await dialog.erro("Não consegui salvar.", r.msg || r.error || ""); }
    }
    catch (e) { await dialog.erro("Não consegui salvar.", (e as Error).message); }
    await v.carregar(); setGravando(false);
  }

  async function mudarAlvo(chaves: string[], a: AlvoNome, esconder: boolean, rotulo: string) {
    const nome = NOME_CAT[ALVOS.indexOf(a)];
    if (!(await dialog.confirmar({ titulo: (esconder ? "Esconder " : "Voltar a mostrar ") + rotulo + " no catálogo " + nome + "?", texto: v.regraNova ? "Vale na hora, no catálogo e também na hora de comprar (o servidor confere)." : "A regra nova está desligada: isto fica guardado e só passa a valer quando ela for ligada em Configurações. Hoje nada muda para quem usa os catálogos.", okLabel: esconder ? "Esconder" : "Mostrar" }))) return;
    try { const r = await api.visibilidadeAlvoSalvar(chaves, a, esconder); if (!r.ok) await dialog.erro("Não consegui salvar.", r.msg || r.error || ""); }
    catch (e) { await dialog.erro("Não consegui salvar.", (e as Error).message); }
    v.carregar();
  }
  const nIRC = ([0, 1, 2] as const).map((i) => nivelDeRefs(refs, v.efetiva, i));
  const status = pend ? "Pendente · código fora do padrão"
    : aguarda ? "Aguardando liberação · não aparece nos catálogos"
    : nIRC.every((n) => n === 2) ? "Liberado em todos os catálogos"
    : nIRC.some((n) => n === 1) ? "Liberado em parte"
    : nIRC[0] > 0 && nIRC[1] === 0 && nIRC[2] === 0 ? "Só no Interno"
    : "Visibilidade restrita";
  const codigos = codigosDoModelo(g);
  const refBase = (g.itens[0]?.refs[0] || g.modelo).replace(/[A-Za-z]+$/, "").replace(/-$/, "");
  const numero = (/(\d{3,6})/.exec(refBase) || [])[1] || "";
  const refsVenda = refs.filter((r) => !/^(KC|KA|QC|QA|MC|MA)\d/i.test(r.trim()));

  return (
    <div className="gc-ficha" role="region" aria-label={`Ficha ${NOME_GRUPO[grupo]} | ${g.nome}`}>
      <div className="gc-fh">
        <button type="button" className="ds-btn ds-sm ds-sec" onClick={fechar}>← Voltar à lista {NOME_GRUPO[grupo]}</button>
        <b className="gc-ft">{NOME_GRUPO[grupo]} | {escrita(g.nome)}</b>
        <span className="gc-fref">{refBase}{g.cliente ? ` · ${g.cliente}` : ""}</span>
        <span className="gc-fst" title={nIRC.map((n, i) => ["Interno", "Representante", "Cliente"][i] + ": " + ["bloqueado", "liberado em parte", "liberado"][n]).join("\n")}>{status}</span>
        <QuemVe refs={refs} ef={v.efetiva} />
        <span className="sp" />
        <span className="gc-fdica">{DESCRICAO_GRUPO[grupo]}</span>
        {navegacao && (
          <span className="gc-fnav" role="navigation" aria-label="Navegar entre os modelos da lista">
            <button type="button" className="ds-btn ds-sm ds-sec" disabled={!navegacao.anterior || gravando} onClick={() => ir(navegacao.anterior)}>‹ Anterior</button>
            <span className="gc-fpos" aria-live="polite">{navegacao.pos} de {navegacao.total}</span>
            <button type="button" className="ds-btn ds-sm ds-pri" disabled={!navegacao.proximo || gravando} onClick={() => ir(navegacao.proximo)}>Próximo ›</button>
          </span>
        )}
      </div>

      <div className="gc-fb">
        <div className="gc-fgrid">
          {/* ESQUERDA: fotos e vídeos */}
          <section>
            <div className="ds-seclab">Fotos e vídeos</div>
            {prodsGrupo.length > 0 && <CopiarFotos grupo={grupo} numero={numero} destinos={prodsGrupo} todos={fotos.prods || []} sujo={sujo} aoCopiar={() => { fotos.recarregar(); setVersaoGaleria((n) => n + 1); }} />}
            {fotos.erro ? <div className="gc-vazio">{fotos.erro}</div> : !fotos.prods ? <div className="gc-vazio">Carregando…</div>
              : !prodsGrupo.length ? <div className="gc-rule">Nenhum anúncio do grupo <b>{NOME_GRUPO[grupo]}</b> deste modelo aparece na lista de imagens do catálogo ainda (produto novo aguardando, ou kit sem anúncio). As fotos ficam disponíveis assim que ele entrar. As fotos de outros grupos do mesmo nome não são mostradas aqui.</div>
              : <GaleriaModelo key={versaoGaleria} prods={prodsGrupo} recarregar={() => { fotos.recarregar(); v.carregar(); }} onSujo={setSujo} acoes={acoesGaleria} />}
          </section>

          {/* DIREITA: personalização, publicação, quem vê */}
          <section>
            <div className="ds-seclab">Personalização comercial</div>
            <table className="gc-sub gc-fdef"><tbody>
              <tr><td>Nome <Syn /></td><td><b>{escrita(g.nome)}</b> <span className="gc-mut">· vem do Syntech, não é alterado aqui</span></td></tr>
              <tr><td>Códigos <Syn /></td><td title={refs.join(", ")}>{refs.join(" · ")}</td></tr>
              <tr><td>Categoria</td><td>
                <select style={{ ...sel, minWidth: 240 }} value={cat ?? 0} disabled={gravando} aria-label="Categoria neste grupo" onChange={async (e) => { const id = await categoriaEscolhida(v, e.target.value); if (id !== undefined) gravar({ categoria_id: id }); }}>
                  <OpcoesCategoria v={v} nomeSyntech={prodsGrupo[0]?.categoria} />
                  {cat != null && !cats.some((c) => c.id === cat) && <option value={cat}>(categoria desativada)</option>}
                </select> <span className="gc-mut">{cat == null ? "no catálogo vale a original do Syntech; " : "substitui a do Syntech só no catálogo (o cadastro de lá não muda); "}vale só para {NOME_GRUPO[grupo]}</span></td></tr>
              <tr><td>Coleção</td><td>
                <select style={{ ...sel, minWidth: 240 }} value={col ?? 0} disabled={gravando} aria-label="Coleção neste grupo" onChange={(e) => gravar({ colecao_id: Number(e.target.value) || null })}>
                  <option value={0}>— sem coleção —</option>{cols.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
                  {col != null && !cols.some((c) => c.id === col) && <option value={col}>(coleção desativada)</option>}
                </select></td></tr>
              <tr><td>Tarja</td><td>
                <input key={k0 + (cfg?.tarja || "")} defaultValue={cfg?.tarja || ""} maxLength={24} placeholder="Ex.: Novidade (vazio = sem tarja)" aria-label="Tarja neste grupo" disabled={gravando} style={{ ...sel, minWidth: 240 }}
                  onBlur={async (e) => { const t = e.target.value.trim(); if (t === (cfg?.tarja || "")) return; setGravando(true); try { const r = await api.visibilidadeGrupoTarja(grupo, chaves, t || null); if (!r.ok) await dialog.erro("Não consegui salvar.", r.msg || r.error || ""); } catch (er) { await dialog.erro("Não consegui salvar.", (er as Error).message); } setGravando(false); v.carregar(); }} />
                <span className="gc-mut"> texto sobre a foto do produto no catálogo, igual ao selo “Últimas unidades”; vale só para {NOME_GRUPO[grupo]}</span></td></tr>
              <tr><td>Publicação</td><td>
                {pend ? <span className="gc-mut">Código fora do padrão: o catálogo o ignora. Corrija ou desative no Syntech.</span> : (<>
                  <b>{status}</b>{" "}
                  {aguarda
                    ? <button type="button" className="ds-btn ds-sm ds-pri" disabled={gravando} onClick={() => publicar(false)}>{gravando ? "Liberando…" : "Liberar " + NOME_GRUPO[grupo]}</button>
                    : grupo !== "ed" && <button type="button" className="ds-btn ds-sm ds-sec" disabled={gravando} onClick={() => publicar(true)}>Voltar a aguardando</button>}
                  {grupo === "ed" && <span className="gc-mut"> · a Edição Limitada é publicada pela agenda própria dela</span>}
                </>)}
              </td></tr>
              <tr><td>Ficha técnica</td><td><button type="button" className="ds-btn ds-sm ds-sec" onClick={() => nav("/produtos?aba=ficha")}>Abrir a Ficha Técnica</button> <span className="gc-mut">a que já existe em Produtos</span></td></tr>
            </tbody></table>

            <div className="ds-seclab" style={{ marginTop: 18 }}>Descrição para o catálogo</div>
            <DescricaoModelo modelo={k0} modelos={chaves} agrupados={v.agrupados} soDoGrupo={soDoGrupo} />

            <div className="ds-seclab" style={{ marginTop: 18 }}>Quem vê — por código</div>
            <div className="gc-fall">
              <span>Todos os códigos:</span>
              <select value="" disabled={v.busy === "lote:" + g.modelo} onChange={(e) => { if (e.target.value) v.mudarLote(g, e.target.value as Vis); }} style={sel} aria-label="Alterar todos os códigos">
                <option value="">{rotuloGrupo(g)}</option>
                {(Object.keys(ROTULO_VIS) as Vis[]).map((k) => <option key={k} value={k}>Alterar todos: {ROTULO_VIS[k]}</option>)}
              </select>
            </div>
            <div className="gc-fall">
              <span>Escolher por público:</span>
              {ALVOS.map((a, i) => { const bases = g.itens.map((x: VisItem) => x.base.toLowerCase()); const todos = bases.every((b) => v.esconde.has(a + ":" + b)); return (
                <button key={a} type="button" className="ds-btn ds-sm ds-sec" title={todos ? "Voltar a mostrar o grupo todo para este público" : "Esconder o grupo todo só deste público"} onClick={() => mudarAlvo(bases, a, !todos, g.nome + " (" + NOME_GRUPO[grupo] + ", todos os códigos)")}>{todos ? "Mostrar para " : "Esconder de "}{NOME_CAT[i]}</button>); })}
            </div>
            {!v.regraNova && <div className="gc-rule">Regra nova desligada. As letras I · R · C mostram como ficará quando ela for ligada; hoje os catálogos seguem a regra atual e nada muda para quem usa.</div>}
            <table className="gc-sub">
              <colgroup><col style={{ width: "24%" }} /><col style={{ width: 96 }} /><col /></colgroup>
              <thead><tr><th>Código</th><th title="Interno · Representante · Cliente">I · R · C</th><th>Regra (vale para o grupo de códigos)</th></tr></thead>
              <tbody>{g.itens.flatMap((x: VisItem) => {
                const cods = x.detalhe && x.detalhe.length ? x.detalhe.map((d) => d.ref) : (x.refs.length ? x.refs : [x.base]);
                return cods.map((ref, i) => (
                  <tr key={x.base + "|" + ref}>
                    <td><b>{ref}</b></td>
                    <td><AlvoBotoes refKey={ref} base={x.base} ef={v.efetiva} esconde={v.esconde} onMudar={(a, esc) => mudarAlvo([ref.toLowerCase()], a, esc, ref)} /></td>
                    {i === 0 && <td rowSpan={cods.length} style={{ verticalAlign: "middle", whiteSpace: "normal" }}><select value={x.visibilidade} disabled={v.busy === x.base} onChange={(e) => v.mudar(x, e.target.value as Vis, x.obs)} style={{ ...sel, height: 28, width: "100%", fontSize: 13, color: x.visibilidade === "publico" ? "inherit" : "var(--ds-red)", fontWeight: x.visibilidade === "publico" ? 400 : 700 }} aria-label={`Regra de ${x.refs[0]}`}>
                      {(Object.keys(ROTULO_VIS) as Vis[]).map((k) => <option key={k} value={k}>{ROTULO_VIS[k]}</option>)}</select></td>}
                  </tr>
                ));
              })}</tbody>
            </table>
            <div className="gc-mut" style={{ marginTop: 6 }}>Clique numa letra para esconder aquele código só daquele público (Interno, Representante ou Cliente); clique de novo para mostrar. Exclusivos e private label seguem bloqueados para quem não foi autorizado, e isso é conferido também no servidor.</div>
            {(grupo === "cl" || g.itens.some((x) => x.visibilidade === "exclusivo" || x.visibilidade === "private_label")) && !pend && <div style={{ marginTop: 12 }}>
              {grupo === "cl" && <div className="gc-rule">Produto de cliente (CL): só os clientes autorizados abaixo podem comprar. Sem ninguém autorizado, ninguém compra. Cada modelo CL tem a própria lista; não vale para outros clientes nem para o mesmo nome em outro grupo.</div>}
              <ClientesAutorizados modelo={k0} modelos={chaves} /></div>}
          </section>
        </div>

        <section>
          <div className="ds-seclab">Produtos, tamanhos e variantes <Syn /></div>
          <table className="gc-sub">
            <colgroup><col style={{ width: 130 }} /><col /><col style={{ width: 130 }} /><col style={{ width: "26%" }} /><col style={{ width: 96 }} /><col style={{ width: 150 }} /></colgroup>
            <thead><tr><th>Código</th><th>Produto</th><th>Tipo</th><th>Tamanhos</th><th title="Interno · Representante · Cliente">I · R · C</th><th>Situação</th></tr></thead>
            <tbody>{g.itens.flatMap((x: VisItem) => (x.detalhe && x.detalhe.length ? x.detalhe : [{ ref: x.refs[0] || x.base, nome: x.nome, classe: x.classes.join(", "), tamanhos: x.tamanhos, aguardando: x.aguardando }]).map((d) => (
              <tr key={x.base + "|" + d.ref}>
                <td><b>{d.ref}</b></td><td title={d.nome}>{escrita(d.nome) || "—"}</td><td>{d.classe || "—"}</td><td title={d.tamanhos.join(" · ")}>{d.tamanhos.join(" · ") || "—"}</td>
                <td><QuemVe refs={[d.ref]} ef={v.efetiva} /></td>
                <td>{x.visibilidade !== "publico" ? ROTULO_VIS[x.visibilidade] : d.aguardando ? "Aguardando" : "Publicado"}</td>
              </tr>
            )))}</tbody>
          </table>
          <div className="gc-mut" style={{ marginTop: 6 }}>{codigos.length} código(s) · só o que existe de fato no Syntech. Componentes de kit não ficam liberados para venda avulsa por aparecerem aqui.</div>
        </section>

        <section>
          <div className="ds-seclab">Linha e liberações especiais <span className="gc-mut" style={{ textTransform: "none", letterSpacing: 0, fontWeight: 400 }}>· seção da vitrine e linha valem para o modelo inteiro; as liberações valem só para este grupo</span></div>
          {pend ? null : <div style={{ maxWidth: 900 }}><FichaColecao v3={v3} g={g} refsGrupo={refsVenda} situacaoGrupo={{ atual: (() => { const s = new Set(refsVenda.map((r) => v.situacao[r.toLowerCase()] || "em_linha")); return s.size === 1 ? [...s][0] : "em_linha"; })(), salvar: async (l) => { const r = await api.visibilidadeSituacaoSalvar(grupo, chaves, l); if (!r.ok) await dialog.erro("Não consegui salvar.", r.msg || r.error || ""); v.carregar(); } }} /></div>}
        </section>
      </div>

      <div className="gc-ff"><span>{sujo ? "Há mudanças na galeria que só valem no catálogo depois de publicadas." : "As alterações valem na hora (a galeria de fotos só muda no catálogo depois de publicada)."}</span><span className="sp" /><button type="button" className="ds-btn ds-sec" onClick={fechar}>Fechar</button></div>
    </div>
  );
}

// REAPROVEITAR FOTOS de outro grupo: escolha manual, uma vez. As fotos são COPIADAS para o anúncio deste grupo (acrescentam às
// que já existem) e depois cada lado segue o seu caminho: mudar uma não muda a outra. Nada fica sincronizado.
function CopiarFotos({ grupo, numero, destinos, todos, sujo, aoCopiar }: { grupo: GrupoOuNenhum; numero: string; destinos: LojaImagemProduto[]; todos: LojaImagemProduto[]; sujo: boolean; aoCopiar: () => void }) {
  const [aberto, setAberto] = useState(false);
  const [origem, setOrigem] = useState("");
  const [destino, setDestino] = useState(destinos[0]?.id || "");
  const [busy, setBusy] = useState(false);
  const fontes = todos.filter((p) => grupoDoProd(p) !== grupo && numero && (/(\d{3,6})/.exec(p.id) || [])[1] === numero);
  if (!fontes.length) return null;
  async function copiar() {
    const src = fontes.find((p) => p.id === origem), dst = destinos.find((p) => p.id === destino);
    if (!src || !dst) return;
    if (sujo && !(await dialog.confirmar({ titulo: "Há mudanças na galeria sem publicar", texto: "Ao copiar, elas serão descartadas. Publique antes se quiser guardá-las.", okLabel: "Descartar e copiar", perigo: true }))) return;
    setBusy(true);
    try {
      const a = await api.midiaLer(src.id), b = await api.midiaLer(dst.id);
      if (!a.itens || !b.itens) { await dialog.erro("Não consegui ler as fotos.", a.msg || b.msg || ""); return; }
      const ja = new Set(b.itens.map((m) => m.url));
      const novas = a.itens.filter((m) => !ja.has(m.url));
      if (!novas.length) { await dialog.avisar("Nada a copiar", "Todas as fotos de " + NOME_GRUPO[grupoDoProd(src)] + " já estão neste anúncio."); return; }
      if (!(await dialog.confirmar({ titulo: `Copiar ${novas.length} foto(s)/vídeo(s) de ${NOME_GRUPO[grupoDoProd(src)]} para ${NOME_GRUPO[grupo]}?`, texto: "As cópias entram no fim da galeria de " + dst.nome + " e já valem no catálogo. Depois disso os dois grupos são independentes: mudar um não muda o outro.", okLabel: "Copiar" }))) return;
      const r = await api.midiaPublicar(dst.id, [...b.itens, ...novas]);
      if (!r.ok) { await dialog.erro("Não consegui copiar.", r.msg || r.error || ""); return; }
      aoCopiar();
    } catch (e) { await dialog.erro("Não consegui copiar.", (e as Error).message); }
    finally { setBusy(false); }
  }
  return (
    <div className="gc-copia">
      {!aberto ? <button type="button" className="ds-btn ds-sm ds-sec" onClick={() => setAberto(true)}>Reaproveitar fotos de outro grupo…</button> : (<>
        <span>Copiar de</span>
        <select style={sel} value={origem} onChange={(e) => setOrigem(e.target.value)} aria-label="Anúncio de origem"><option value="">— escolher —</option>{fontes.map((p) => <option key={p.id} value={p.id}>{NOME_GRUPO[grupoDoProd(p)]} · {escrita(p.nome)} ({p.id})</option>)}</select>
        {destinos.length > 1 && <><span>para</span><select style={sel} value={destino} onChange={(e) => setDestino(e.target.value)} aria-label="Anúncio de destino">{destinos.map((p) => <option key={p.id} value={p.id}>{escrita(p.nome)} ({p.id})</option>)}</select></>}
        <button type="button" className="ds-btn ds-sm ds-pri" disabled={!origem || busy} onClick={copiar}>Copiar</button>
        <button type="button" className="ds-btn ds-sm ds-sec" onClick={() => setAberto(false)}>Cancelar</button>
        <small className="gc-mut">É uma cópia única, não fica ligada à origem.</small>
      </>)}
    </div>
  );
}
