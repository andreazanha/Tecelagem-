// FICHA DO MODELO (janela de configuração individual): Publicação (liberar produto novo), Fotos e cores,
// Tamanhos e variações, Descrição + categoria/coleção, Visibilidade, Dados gerais e acesso à Ficha Técnica existente.
import { escrita } from "../../../src/escrita";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, type VisItem } from "../api";
import { dialog } from "../ds/dialog";
import { ROTULO_VIS, situacaoGrupo, rotuloGrupo, type GrupoModelo, type Vis } from "./ModelosAgrupados";
import { apareceEmParte, codigosDoModelo, ehAguardando, ehPendente } from "./ModeloLista";
import { DescricaoModelo, prodsDoModelo, useFotosLoja } from "./ModeloCampos";
import GaleriaModelo from "./GaleriaModelo";
import type { VisCtx } from "./useVisibilidade";
import ClientesAutorizados from "./ClientesAutorizados";
import { FichaColecao, type V3 } from "./gestaoV3";

type Sec = "col" | "pub" | "fotos" | "var" | "desc" | "vis" | "dados" | "tec";
const sel = { height: 30, border: "1px solid #cfd7e3", borderRadius: 4, padding: "0 8px", font: "inherit", fontSize: 13.5, background: "#fff" } as const;

export default function FichaModelo({ g, v, v3, onFechar }: { g: GrupoModelo; v: VisCtx; v3: V3; onFechar: () => void }) {
  const [sec, setSec] = useState<Sec>("col");
  const nav = useNavigate();
  const fotos = useFotosLoja();
  const sujo = useRef(false); // galeria com mudanças não publicadas
  const seguro = async (acao: () => void) => { if (sujo.current && !(await dialog.confirmar({ titulo: "Descartar o que não foi publicado?", texto: "As mudanças na galeria serão perdidas.", okLabel: "Descartar", perigo: true }))) return; sujo.current = false; acao(); };
  const fechar = () => { seguro(onFechar); };
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !sujo.current) onFechar(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onFechar]);
  const sit = situacaoGrupo(g);
  const pend = ehPendente(g);
  const aguarda = ehAguardando(g);
  const parte = aguarda && apareceEmParte(g);
  const codigos = codigosDoModelo(g);
  const lista = (l: { ref: string }[]) => l.map((c) => c.ref).join(", ");
  // Modelo com kit (KT) e código normal aguardando: dá para liberar só os normais.
  const esperaKt = codigos.filter((c) => c.espera && /^KT/i.test(c.ref.trim())).length;
  const esperaNormal = codigos.filter((c) => c.espera && !/^KT/i.test(c.ref.trim())).length;
  const podeSoNormais = aguarda && esperaKt > 0 && esperaNormal > 0;
  const f = v.fichas[g.modelo];
  const status = pend ? "Pendente · código fora do padrão" : parte ? "Aparece em parte nos catálogos" : aguarda ? "Aguardando configuração · não aparece nos catálogos" : sit === "publico" ? "Liberado nos catálogos" : sit === "misto" ? "Visibilidade parcial" : "Restrito · só Interno";
  const Item = ({ id, nome, ck }: { id: Sec; nome: string; ck?: "ok" | "pe" }) => (
    <button type="button" className={sec === id ? "on" : ""} onClick={() => { if (id !== sec) seguro(() => setSec(id)); }}>{nome}{ck ? <span className={"ck " + ck}>{ck === "ok" ? "✓" : "!"}</span> : null}</button>
  );
  const prodsMod = prodsDoModelo(fotos.prods, g.modelo, v.agrupados);
  // Conta o que o catálogo JÁ mostra (foto, texto e categoria vindos do Syntech/catálogo), não só o que foi digitado aqui.
  const temFoto = !!f?.foto || prodsMod.some((p) => !!p.foto);
  const temTexto = !!f?.texto || prodsMod.some((p) => p.texto_catalogo);
  const temCategoria = !!f?.categoria_id || prodsMod.some((p) => p.categoria !== "Outros");
  const checks: [string, boolean][] = [["Foto do modelo", temFoto], ["Descrição comercial", temTexto], ["Categoria", temCategoria]];
  const completa = checks.every(([, ok]) => ok);
  return (
    <div className="ds-dlg-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) fechar(); }}>
      <div className="gc-win" role="dialog" aria-label={"Configurar " + g.nome}>
        <div className="gc-wh"><b>{escrita(g.nome)}{!pend ? " · " + escrita(g.modelo) : ""}</b><span className="gc-st">{status}</span><span style={{ flex: 1 }} /><button type="button" className="ds-btn ds-sm ds-sec" onClick={fechar} style={{ background: "transparent", color: "#fff", borderColor: "#ffffff59" }}>Fechar</button></div>
        <div className="gc-wm">
          <div className="gc-nav">
            {!ehPendente(g) && <Item id="col" nome="Coleção e venda" />}
            <Item id="pub" nome="Publicação" ck={aguarda || pend ? "pe" : "ok"} />
            <Item id="fotos" nome="Fotos e vídeos" ck={temFoto ? "ok" : "pe"} />
            <Item id="var" nome="Tamanhos e variações" ck="ok" />
            <Item id="desc" nome="Descrição" ck={temTexto && temCategoria ? "ok" : "pe"} />
            <Item id="vis" nome="Visibilidade" ck={sit === "misto" ? "pe" : "ok"} />
            <Item id="dados" nome="Dados gerais" ck="ok" />
            <hr />
            <Item id="tec" nome="Ficha técnica" />
          </div>
          <div className="gc-wb">
            {sec === "col" && !pend && <FichaColecao v3={v3} g={g} />}
            {sec === "pub" && (<>
              <div className="ds-seclab">Publicação nos catálogos</div>
              {pend ? <div className="gc-rule">Este código está fora do padrão e não é ligado a nenhum modelo. O catálogo o ignora. Corrija ou desative no Syntech.</div> : (<>
                <div className="gc-rule" style={aguarda ? undefined : { background: "#ecfdf5", borderColor: "#a7f3d0", color: "#065f46" }}>
                  {parte ? <>Este modelo <b>já aparece</b> nos catálogos com os códigos <b>{lista(codigos.filter((c) => c.aparece))}</b>.<br />Estão <b>aguardando</b> (não aparecem): <b>{lista(codigos.filter((c) => c.espera))}</b>.</> : aguarda ? <>Este modelo está <b>aguardando configuração</b>: <b>não aparece em nenhum catálogo</b> (nem no Interno).</> : <>Situação atual: <b>{rotuloGrupo(g)}</b>. {sit === "publico" ? "O modelo aparece nos catálogos de Representante e Cliente." : "Há variações que aparecem só no catálogo Interno."}</>}
                </div>
                <div style={{ border: "1px solid var(--ds-line)", borderRadius: 4, padding: "10px 16px", maxWidth: 640 }}>
                  {checks.map(([nm, ok]) => <div key={nm} style={{ padding: "4px 0", fontSize: 14 }}><b style={{ color: ok ? "#15803d" : "#c2410c" }}>{ok ? "☑" : "☐"}</b> {nm}</div>)}
                  <div style={{ marginTop: 12, display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {aguarda
                      ? <button type="button" className="ds-btn ds-pri" disabled={v.busy === "lote:" + g.modelo} onClick={() => v.liberar(g)}>{parte ? "Liberar os que faltam" : "Liberar para Representante e Cliente"}</button>
                      : sit === "publico" ? <button type="button" className="ds-btn ds-sec" disabled={v.busy === "lote:" + g.modelo} onClick={() => v.liberar(g, true)}>Voltar a aguardando</button> : null}
                    {podeSoNormais && <button type="button" className="ds-btn ds-pri" disabled={v.busy === "lote:" + g.modelo} onClick={() => v.liberar(g, false, true)} title="Libera os códigos normais; os kits (KT) continuam aguardando">Liberar só os normais (KT continua aguardando)</button>}
                    {parte && <button type="button" className="ds-btn ds-sec" disabled={v.busy === "lote:" + g.modelo} onClick={() => v.liberar(g, true)}>Esconder o modelo inteiro</button>}
                  </div>
                  <div style={{ marginTop: 8, color: "var(--ds-muted)", fontSize: 13 }}>{aguarda ? (completa ? "Ficha completa." : "A ficha está incompleta; ao liberar, você será avisado do que falta.") : "Exclusivos e private label continuam bloqueados pela aba Visibilidade."}</div>
                </div>
              </>)}
            </>)}
            {sec === "fotos" && (<>
              <div className="ds-seclab">Fotos e vídeos do produto</div>
              {fotos.erro ? <div className="gc-vazio">{fotos.erro}</div> : !fotos.prods ? <div className="gc-vazio">Carregando…</div> : <GaleriaModelo prods={prodsMod} recarregar={() => { fotos.recarregar(); v.carregar(); }} onSujo={(s) => { sujo.current = s; }} />}
            </>)}
            {sec === "var" && (<>
              <div className="ds-seclab">Variações do modelo (códigos do Syntech, somente leitura)</div>
              <table className="gc-sub" style={{ background: "#fff" }}>
                <colgroup><col style={{ width: "12%" }} /><col style={{ width: "28%" }} /><col style={{ width: "14%" }} /><col style={{ width: "14%" }} /><col style={{ width: "16%" }} /><col /></colgroup>
                <thead><tr><th>Código</th><th>Produto</th><th>Grupo</th><th>Tipo de produto</th><th>Tamanhos</th><th>Visibilidade</th></tr></thead>
                <tbody>{g.itens.flatMap((x: VisItem) => (x.detalhe && x.detalhe.length ? x.detalhe : [{ ref: x.refs[0] || x.base, nome: x.nome, classe: x.classes.join(", "), tamanhos: x.tamanhos }]).map((d) => (
                  <tr key={x.base + "|" + d.ref}><td><b>{d.ref}</b></td><td title={d.nome}>{escrita(d.nome) || "—"}</td><td>{x.grupo || "—"}</td><td>{d.classe || "—"}</td><td>{d.tamanhos.join(" · ") || "—"}</td>
                    <td className={"gc-tag " + (x.visibilidade === "publico" ? "pub" : "res")}>{x.visibilidade === "publico" ? (("aguardando" in d ? d.aguardando : x.aguardando) ? "Aguardando" : "Publicado") : ROTULO_VIS[x.visibilidade]}</td></tr>
                )))}</tbody>
              </table>
            </>)}
            {sec === "desc" && (<>
              <div className="ds-seclab">Descrição comercial</div>
              <DescricaoModelo modelo={g.modelo} agrupados={v.agrupados} />
              <div className="ds-seclab" style={{ marginTop: 22 }}>Categoria e coleção criadas no painel (opcional)</div>
              <div className="gc-rule">A categoria que o catálogo usa hoje vem do Syntech (aparece acima, em cada anúncio). Estas são <b>extras</b>, criadas em Categorias e coleções, e passam a aparecer ao cliente na loja nova.</div>
              {!v.categorias.length && !v.colecoes.length ? <div className="gc-vazio">Você ainda não criou nenhuma categoria ou coleção. Crie na aba <b>Categorias e coleções</b> e elas aparecem aqui para escolher.</div> : (
              <div style={{ display: "flex", gap: 14, marginBottom: 18, flexWrap: "wrap" }}>
                <label style={{ fontSize: 13, fontWeight: 700, color: "var(--ds-muted)" }}>Categoria<br />
                  <select style={{ ...sel, minWidth: 220 }} value={f?.categoria_id ?? ""} onChange={(e) => v.salvarCfg(g.modelo, e.target.value ? Number(e.target.value) : null, f?.colecao_id ?? null)}>
                    <option value="">{v.categorias.length ? "— nenhuma —" : "nenhuma criada ainda"}</option>{v.categorias.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>
                <label style={{ fontSize: 13, fontWeight: 700, color: "var(--ds-muted)" }}>Coleção<br />
                  <select style={{ ...sel, minWidth: 220 }} value={f?.colecao_id ?? ""} onChange={(e) => v.salvarCfg(g.modelo, f?.categoria_id ?? null, e.target.value ? Number(e.target.value) : null)}>
                    <option value="">{v.colecoes.length ? "— nenhuma —" : "nenhuma criada ainda"}</option>{v.colecoes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>
              </div>)}
            </>)}
            {sec === "vis" && (<>
              <div className="ds-seclab">Visibilidade por variação</div>
              <div style={{ display: "flex", alignItems: "center", gap: 10, margin: "0 0 12px" }}>
                <span style={{ fontSize: 13.5 }}>Todas as variações:</span>
                <select value="" disabled={v.busy === "lote:" + g.modelo} onChange={(e) => { if (e.target.value) v.mudarLote(g, e.target.value as Vis); }} style={sel}>
                  <option value="">{rotuloGrupo(g)}</option>
                  {(Object.keys(ROTULO_VIS) as Vis[]).map((k) => <option key={k} value={k}>Alterar todas: {ROTULO_VIS[k]}</option>)}
                </select>
              </div>
              <table className="gc-sub" style={{ background: "#fff" }}>
                <colgroup><col style={{ width: "16%" }} /><col style={{ width: "20%" }} /><col style={{ width: "8%" }} /><col style={{ width: "12%" }} /><col style={{ width: "8%" }} /><col style={{ width: "22%" }} /><col /></colgroup>
                <thead><tr><th>Código</th><th>Grupo</th><th style={{ textAlign: "center" }}>Interno</th><th style={{ textAlign: "center" }}>Representante</th><th style={{ textAlign: "center" }}>Cliente</th><th>Situação</th><th>Observação</th></tr></thead>
                <tbody>{g.itens.map((x: VisItem) => {
                  const pub = x.visibilidade === "publico" && !x.aguardando;
                  return (
                    <tr key={x.base}>
                      <td title={x.refs.join(", ")}>{x.refs[0]}{x.refs.length > 1 ? "…" : ""}</td><td>{x.grupo || "—"}</td>
                      <td style={{ textAlign: "center" }}>{x.visibilidade === "publico" && x.aguardando ? "—" : "✓"}</td><td style={{ textAlign: "center" }}>{pub ? "✓" : "—"}</td><td style={{ textAlign: "center" }}>{pub ? "✓" : "—"}</td>
                      <td><select value={x.visibilidade} disabled={v.busy === x.base} onChange={(e) => v.mudar(x, e.target.value as Vis, x.obs)} style={{ ...sel, height: 28, width: "100%", fontSize: 13, color: x.visibilidade === "publico" ? "inherit" : "var(--ds-red)", fontWeight: x.visibilidade === "publico" ? 400 : 700 }}>
                        {(Object.keys(ROTULO_VIS) as Vis[]).map((k) => <option key={k} value={k}>{ROTULO_VIS[k]}</option>)}</select></td>
                      <td title={x.obs}>{x.obs ? <span style={{ fontSize: 12.5 }}>{x.obs}</span> : "—"}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
              {g.itens.some((x) => x.visibilidade === "exclusivo" || x.visibilidade === "private_label") && !pend && <div style={{ marginTop: 14 }}><ClientesAutorizados modelo={g.modelo} /></div>}
              <div className="gc-rule" style={{ marginTop: 12 }}>Exclusivo, private label e uso interno ficam só no Interno. A regra automática do Syntech (Classificação EXCLUSIVO ou grupo ARTELASSE) continua valendo por cima.</div>
            </>)}
            {sec === "dados" && (<>
              <div className="ds-seclab">Dados gerais</div>
              <table className="gc-sub" style={{ background: "#fff", maxWidth: 640 }}><tbody>
                <tr><td style={{ width: 180, fontWeight: 700 }}>Modelo (código)</td><td>{pend ? "—" : escrita(g.modelo)}</td></tr>
                <tr><td style={{ fontWeight: 700 }}>Nome</td><td>{escrita(g.nome)}</td></tr>
                <tr><td style={{ fontWeight: 700 }}>Variações</td><td>{g.itens.length}</td></tr>
                <tr><td style={{ fontWeight: 700 }}>Situação</td><td>{status}</td></tr>
              </tbody></table>
              {g.itens.some((x) => x.agrupado) && (
                <div style={{ marginTop: 14, maxWidth: 640 }}>
                  <div className="ds-seclab">Produtos agrupados neste modelo</div>
                  {g.itens.map((x) => (
                    <div key={x.base} style={{ display: "flex", alignItems: "center", gap: 10, padding: "6px 0", borderBottom: "1px solid #eef1f5", fontSize: 14 }}>
                      <b style={{ width: 90 }}>{x.refs[0]}</b><span style={{ flex: 1 }}>{escrita(x.nome)}</span>
                      <button type="button" className="ds-btn ds-sm ds-sec" onClick={async () => { if (await dialog.confirmar({ titulo: "Separar este código do modelo?", texto: "Ele volta a aparecer sozinho (se sobrar só um código, o agrupamento se desfaz).", okLabel: "Separar" })) { await api.visDesagrupar(x.base); v.carregar(); onFechar(); } }}>Separar</button>
                    </div>
                  ))}
                </div>
              )}
            </>)}
            {sec === "tec" && (<>
              <div className="ds-seclab">Ficha técnica</div>
              <div style={{ maxWidth: 640 }}>
                <div style={{ marginBottom: 10, fontSize: 14 }}>Usa a <b>Ficha Técnica existente</b> (Produtos › Ficha Técnica).</div>
                <button type="button" className="ds-btn ds-pri" onClick={() => nav("/produtos?aba=ficha")}>Abrir Ficha Técnica</button>
              </div>
            </>)}
          </div>
        </div>
        <div className="gc-wf"><span>{sec === "fotos" ? "A galeria só muda no catálogo depois de publicada." : "As alterações valem na hora."}</span><span className="sp" /><button type="button" className="ds-btn ds-sec" onClick={fechar}>Fechar</button></div>
      </div>
    </div>
  );
}
