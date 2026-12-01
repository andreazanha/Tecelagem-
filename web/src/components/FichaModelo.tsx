// FICHA DO MODELO (janela de configuração individual). Etapa 1: Publicação (situação atual), Variações (somente
// leitura do Syntech), Visibilidade (por variação ou todas, com confirmação), Dados gerais e acesso à Ficha Técnica
// existente. Fotos e Descrição entram nas próximas etapas (aparecem desabilitadas).
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { VisItem } from "../api";
import { ROTULO_VIS, situacaoGrupo, rotuloGrupo, type GrupoModelo, type Vis } from "./ModelosAgrupados";

type Sec = "pub" | "var" | "vis" | "dados" | "tec";

export default function FichaModelo({ g, onFechar, onMudar, onMudarLote, busy }: {
  g: GrupoModelo; onFechar: () => void; busy: string;
  onMudar: (x: VisItem, vis: Vis, obs: string) => void; onMudarLote: (g: GrupoModelo, vis: Vis) => void;
}) {
  const [sec, setSec] = useState<Sec>("pub");
  const nav = useNavigate();
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") onFechar(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onFechar]);
  const sit = situacaoGrupo(g);
  const pend = g.itens.some((i) => i.fora_padrao);
  const status = pend ? "Pendente · código fora do padrão" : sit === "publico" ? "Liberado nos catálogos" : sit === "misto" ? "Visibilidade parcial" : "Restrito · só Interno";
  const Item = ({ id, nome, ck, off }: { id?: Sec; nome: string; ck?: "ok" | "pe"; off?: boolean }) => (
    <button type="button" className={id && sec === id ? "on" : ""} disabled={off} title={off ? "Disponível nas próximas etapas" : undefined} onClick={() => id && setSec(id)}>
      {nome}{off ? <span className="ck" style={{ fontWeight: 600, color: "var(--ds-faint)" }}>em breve</span> : ck ? <span className={"ck " + ck}>{ck === "ok" ? "✓" : "!"}</span> : null}
    </button>
  );
  return (
    <div className="ds-dlg-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="gc-win" role="dialog" aria-label={"Configurar " + g.nome}>
        <div className="gc-wh"><b>{g.nome}{!pend ? " · " + g.modelo : ""}</b><span className="gc-st">{status}</span><span style={{ flex: 1 }} /><button type="button" className="ds-btn ds-sm ds-sec" onClick={onFechar} style={{ background: "transparent", color: "#fff", borderColor: "#ffffff59" }}>Fechar</button></div>
        <div className="gc-wm">
          <div className="gc-nav">
            <Item id="pub" nome="Publicação" ck={sit === "publico" && !pend ? "ok" : "pe"} />
            <Item nome="Fotos e cores" off />
            <Item id="var" nome="Tamanhos e variações" ck="ok" />
            <Item nome="Descrição" off />
            <Item id="vis" nome="Visibilidade" ck={sit === "misto" ? "pe" : "ok"} />
            <Item id="dados" nome="Dados gerais" ck="ok" />
            <hr />
            <Item id="tec" nome="Ficha técnica" />
          </div>
          <div className="gc-wb">
            {sec === "pub" && (<>
              <div className="ds-seclab">Publicação nos catálogos</div>
              <div className="gc-rule" style={sit === "publico" && !pend ? { background: "#ecfdf5", borderColor: "#a7f3d0", color: "#065f46" } : undefined}>
                Situação atual: <b>{pend ? "código fora do padrão (ignorado pelo catálogo)" : rotuloGrupo(g)}</b>.
                {sit === "publico" && !pend && " O modelo aparece nos catálogos de Representante e Cliente."}
                {sit !== "publico" && !pend && " Há variações que aparecem só no catálogo Interno."}
              </div>
              <div style={{ color: "var(--ds-muted)", fontSize: 13.5, maxWidth: 640 }}>Fotos, descrição e a liberação de produtos novos entram nas próximas etapas. Nada muda no catálogo ao vivo por esta janela, exceto a visibilidade que você alterar na aba Visibilidade.</div>
            </>)}
            {sec === "var" && (<>
              <div className="ds-seclab">Variações do modelo (códigos do Syntech, somente leitura)</div>
              <table className="gc-sub" style={{ background: "#fff" }}>
                <colgroup><col style={{ width: "16%" }} /><col style={{ width: "20%" }} /><col style={{ width: "18%" }} /><col style={{ width: "26%" }} /><col /></colgroup>
                <thead><tr><th>Código</th><th>Grupo</th><th>Tipo de produto</th><th>Tamanhos</th><th>Visibilidade</th></tr></thead>
                <tbody>{g.itens.map((x) => (
                  <tr key={x.base}><td title={x.refs.join(", ")}>{x.refs.slice(0, 3).join(", ")}{x.refs.length > 3 ? "…" : ""}</td><td>{x.grupo || "—"}</td><td>{x.classes.join(", ") || "—"}</td><td>{x.tamanhos.join(" · ") || "—"}</td>
                    <td className={"gc-tag " + (x.visibilidade === "publico" ? "pub" : "res")}>{x.visibilidade === "publico" ? "Publicado" : ROTULO_VIS[x.visibilidade]}</td></tr>
                ))}</tbody>
              </table>
            </>)}
            {sec === "vis" && (<>
              <div className="ds-seclab">Visibilidade por variação</div>
              <div style={{ display: "flex", alignItems: "center", gap: 10, margin: "0 0 12px" }}>
                <span style={{ fontSize: 13.5 }}>Todas as variações:</span>
                <select value="" disabled={busy === "lote:" + g.modelo} onChange={(e) => { if (e.target.value) onMudarLote(g, e.target.value as Vis); }} style={{ height: 30, border: "1px solid #cfd7e3", borderRadius: 5, padding: "0 8px", font: "inherit", fontSize: 13 }}>
                  <option value="">{rotuloGrupo(g)}</option>
                  {(Object.keys(ROTULO_VIS) as Vis[]).map((k) => <option key={k} value={k}>Alterar todas: {ROTULO_VIS[k]}</option>)}
                </select>
              </div>
              <table className="gc-sub" style={{ background: "#fff" }}>
                <colgroup><col style={{ width: "16%" }} /><col style={{ width: "20%" }} /><col style={{ width: "8%" }} /><col style={{ width: "12%" }} /><col style={{ width: "8%" }} /><col style={{ width: "22%" }} /><col /></colgroup>
                <thead><tr><th>Código</th><th>Grupo</th><th style={{ textAlign: "center" }}>Interno</th><th style={{ textAlign: "center" }}>Representante</th><th style={{ textAlign: "center" }}>Cliente</th><th>Situação</th><th>Observação</th></tr></thead>
                <tbody>{g.itens.map((x) => {
                  const pub = x.visibilidade === "publico";
                  return (
                    <tr key={x.base}>
                      <td title={x.refs.join(", ")}>{x.refs[0]}{x.refs.length > 1 ? "…" : ""}</td><td>{x.grupo || "—"}</td>
                      <td style={{ textAlign: "center" }}>✓</td><td style={{ textAlign: "center" }}>{pub ? "✓" : "—"}</td><td style={{ textAlign: "center" }}>{pub ? "✓" : "—"}</td>
                      <td><select value={x.visibilidade} disabled={busy === x.base} onChange={(e) => onMudar(x, e.target.value as Vis, x.obs)} style={{ height: 28, width: "100%", border: "1px solid #cfd7e3", borderRadius: 5, padding: "0 6px", font: "inherit", fontSize: 13, color: pub ? "inherit" : "var(--ds-red)", fontWeight: pub ? 400 : 700 }}>
                        {(Object.keys(ROTULO_VIS) as Vis[]).map((k) => <option key={k} value={k}>{ROTULO_VIS[k]}</option>)}</select></td>
                      <td title={x.obs}>{x.obs ? <span style={{ fontSize: 12.5 }}>{x.obs}</span> : "—"}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
              <div className="gc-rule" style={{ marginTop: 12 }}>Exclusivo, private label e uso interno ficam só no Interno. A regra automática do Syntech (Classificação EXCLUSIVO ou grupo ARTELASSE) continua valendo por cima.</div>
            </>)}
            {sec === "dados" && (<>
              <div className="ds-seclab">Dados gerais</div>
              <table className="gc-sub" style={{ background: "#fff", maxWidth: 640 }}><tbody>
                <tr><td style={{ width: 180, fontWeight: 700 }}>Modelo (código)</td><td>{pend ? "—" : g.modelo}</td></tr>
                <tr><td style={{ fontWeight: 700 }}>Nome</td><td>{g.nome}</td></tr>
                <tr><td style={{ fontWeight: 700 }}>Variações</td><td>{g.itens.length}</td></tr>
                <tr><td style={{ fontWeight: 700 }}>Situação</td><td>{status}</td></tr>
              </tbody></table>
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
        <div className="gc-wf"><span>Mudanças de visibilidade valem na hora, como na tela de visibilidade.</span><span className="sp" /><button type="button" className="ds-btn ds-sec" onClick={onFechar}>Fechar</button></div>
      </div>
    </div>
  );
}
