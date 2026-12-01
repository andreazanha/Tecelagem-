// GESTÃO DE CATÁLOGOS — etapa 1 (SÓ LEITURA, só Master). Mostra os 3 catálogos e, por modelo, em quais ele aparece:
// Interno · Representante · Cliente (o Cliente vale igual para os dois modos: consulta e pedido). Nesta etapa nada é
// editado aqui e nada muda no catálogo ao vivo: a leitura vem da marcação atual (produto_visibilidade). Planejamento:
// docs/16-GESTAO-DE-CATALOGOS.md. Exclusivo/private label/uso interno = só Interno.
import { useEffect, useMemo, useState } from "react";
import { api, type VisItem } from "../api";
import "../tecelagem-nova.css";

const MAX = 500;
const CATALOGOS: { nome: string; desc: string; modos?: string[] }[] = [
  { nome: "Catálogo Interno Big Tricot", desc: "Equipe da Big. Monta pedidos, inclusive de exclusivos e private label." },
  { nome: "Catálogo do Representante", desc: "Login do representante. Envia o pedido à Big." },
  { nome: "Catálogo do Cliente", desc: "Um só cadastro e uma só publicação. O representante escolhe o modo ao compartilhar.", modos: ["Somente consulta", "Com montagem de pedido"] },
];
const ROTULO: Record<VisItem["visibilidade"], string> = { publico: "Publicado", exclusivo: "Exclusivo de cliente", private_label: "Private label", interno: "Uso interno" };

const Marca = ({ on }: { on: boolean }) => on
  ? <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#0F766E" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-label="Sim"><path d="M20 6 9 17l-5-5" /></svg>
  : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#9aa3b2" strokeWidth="2.2" strokeLinecap="round" aria-label="Não"><path d="M5 12h14" /></svg>;

export default function GestaoCatalogos() {
  const [itens, setItens] = useState<VisItem[] | null>(null);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<"todos" | "publicados" | "restritos">("todos");

  const carregar = () => { setErro(""); api.visibilidadeListar().then((r) => setItens(r.itens || [])).catch((e) => setErro((e as Error).message || "Não consegui carregar.")); };
  useEffect(carregar, []);

  const q = busca.trim().toLowerCase();
  const linhas = useMemo(() => (itens || []).filter((x) =>
    (filtro === "todos" || (filtro === "restritos" ? x.visibilidade !== "publico" : x.visibilidade === "publico")) &&
    (!q || x.nome.toLowerCase().includes(q) || x.base.includes(q) || x.refs.some((r) => r.toLowerCase().includes(q)))
  ), [itens, filtro, q]);
  const nRestritos = (itens || []).filter((x) => x.visibilidade !== "publico").length;

  return (
    <div className="quadro-page tec-nova">
      <div className="tnv tnv-app" style={{ height: "calc(100vh - 150px)" }}>
        <div className="tnv-faixa">
          <h1>Gestão de Catálogos</h1>
          <span className="tnv-fsp" />
          <span style={{ fontSize: 12, color: "#9fb0cc" }}>Só o Master · visualização, sem efeito no catálogo ao vivo</span>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(260px,1fr))", gap: 10, padding: "10px 12px 4px" }}>
          {CATALOGOS.map((c) => (
            <div key={c.nome} style={{ border: "1px solid var(--line)", borderRadius: 8, background: "#fff", padding: "9px 12px" }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{c.nome}</div>
              <div style={{ fontSize: 12.5, color: "#6b7686", margin: "2px 0 0" }}>{c.desc}</div>
              {c.modos && <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>{c.modos.map((m) => <span key={m} style={{ fontSize: 11.5, fontWeight: 700, border: "1px solid var(--line)", borderRadius: 999, padding: "1px 9px" }}>{m}</span>)}</div>}
            </div>
          ))}
        </div>
        <div className="tnv-tools">
          <label className="tnv-search"><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nome ou código…" /></label>
          <button className="tnv-tbtn" onClick={carregar}>Atualizar</button>
        </div>
        <div className="tnv-kstrip">
          {([["todos", "Todos os modelos", (itens || []).length, ""], ["publicados", "Em todos os catálogos", (itens || []).length - nRestritos, "teal"], ["restritos", "Só Interno", nRestritos, "red"]] as const).map(([k, nm, n, cor]) => (
            <button key={k} className={"tnv-ki" + (filtro === k ? " on" : "")} onClick={() => setFiltro(k)}><span className={"kn " + cor}>{itens ? n : "…"}</span><span className="kl">{nm}</span></button>
          ))}
        </div>
        <div className="tnv-tblbox">
          <div className="tnv-scroll">
            <table className="tnv-grid tnv-simple tnv-wide rmt" style={{ width: "100%", minWidth: 860, cursor: "default" }}>
              <colgroup><col style={{ width: "110px" }} /><col /><col style={{ width: "170px" }} /><col style={{ width: "190px" }} /><col style={{ width: "100px" }} /><col style={{ width: "130px" }} /><col style={{ width: "100px" }} /></colgroup>
              <thead><tr>
                <th><div className="thin">Código-pai</div></th><th><div className="thin">Modelo</div></th><th><div className="thin">Grupo</div></th><th><div className="thin">Situação</div></th>
                <th style={{ textAlign: "center" }}><div className="thin">Interno</div></th><th style={{ textAlign: "center" }}><div className="thin">Representante</div></th><th style={{ textAlign: "center" }}><div className="thin">Cliente</div></th>
              </tr></thead>
              <tbody>
                {erro ? <tr><td colSpan={7}><div className="tnv-vaz2">{erro}</div></td></tr>
                  : !itens ? <tr><td colSpan={7}><div className="tnv-vaz2">Carregando…</div></td></tr>
                  : linhas.length === 0 ? <tr><td colSpan={7}><div className="tnv-vaz2">— nada neste filtro</div></td></tr>
                  : linhas.slice(0, MAX).map((x, i) => {
                    const pub = x.visibilidade === "publico";
                    return (
                      <tr key={x.base} className={i % 2 ? "alt" : ""} style={{ cursor: "default" }}>
                        <td><span className="tnv-num">{x.base}</span></td>
                        <td><span className="tnv-cli" title={x.nome}>{x.nome}</span></td>
                        <td><span className="tnv-parte">{x.grupo || "—"}</span></td>
                        <td><span style={{ fontWeight: 700, fontSize: 12.5, color: pub ? "#15803d" : "#b91c1c" }}>● {ROTULO[x.visibilidade]}</span></td>
                        <td style={{ textAlign: "center" }}><Marca on /></td>
                        <td style={{ textAlign: "center" }}><Marca on={pub} /></td>
                        <td style={{ textAlign: "center" }}><Marca on={pub} /></td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
        <div className="tnv-foot">
          <span>Exibindo: <b>{Math.min(linhas.length, MAX)}</b> de <b>{linhas.length}</b>{linhas.length > MAX ? " (refine a busca)" : ""}</span>
          <span className="sp" />
          <span className="env">Cliente vale igual para consulta e pedido. Exclusivo, private label e uso interno aparecem só no Interno. Para alterar, use Produtos exclusivos.</span>
        </div>
      </div>
    </div>
  );
}
