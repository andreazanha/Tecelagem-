// TABELA DE MODELOS AGRUPADOS (componente reutilizável — Produtos exclusivos hoje; Gestão de Catálogos depois).
// Uma linha por MODELO (recolhida por padrão); ao expandir mostra cada código-pai (variação) ligado a ele.
// O vínculo é pelo NÚMERO DO MODELO no código do Syntech (ver modeloDe em src/routes/visibilidade.ts), nunca por
// semelhança de nome. É só visual: não altera cadastros; a visibilidade grava por código-pai (como sempre).
import { escrita } from "../../../src/escrita";
import type { ReactNode } from "react";
import type { VisItem } from "../api";

export type Vis = VisItem["visibilidade"];
export const ROTULO_VIS: Record<Vis, string> = { publico: "Público (aparece)", exclusivo: "Exclusivo de cliente", private_label: "Private label", interno: "Uso interno" };
export type GrupoModelo = { modelo: string; nome: string; itens: VisItem[] };

export function agruparModelos(itens: VisItem[]): GrupoModelo[] {
  const m = new Map<string, VisItem[]>();
  for (const x of itens) { const k = x.modelo || x.base; (m.get(k) || m.set(k, []).get(k)!).push(x); }
  return [...m.entries()].map(([modelo, l]) => {
    l.sort((a, b) => a.base.localeCompare(b.base, "pt", { numeric: true }));
    const nome = (l.find((i) => /^\d+[a-z]$/i.test(i.refs[0] || ""))?.nome_curto) || l[0].nome_curto || l[0].nome;
    return { modelo, nome, itens: l };
  }).sort((a, b) => a.nome.localeCompare(b.nome, "pt"));
}
// publico = todas públicas · misto = há pública e restrita · restrito = todas restritas
export function situacaoGrupo(g: GrupoModelo): "publico" | "misto" | "restrito" {
  const r = g.itens.filter((i) => i.visibilidade !== "publico").length;
  return r === 0 ? "publico" : r === g.itens.length ? "restrito" : "misto";
}
export function rotuloGrupo(g: GrupoModelo): string {
  const s = situacaoGrupo(g);
  if (s === "publico") return ROTULO_VIS.publico;
  if (s === "misto") return "Visibilidade mista";
  const tipos = new Set(g.itens.map((i) => i.visibilidade));
  return tipos.size === 1 ? ROTULO_VIS[g.itens[0].visibilidade] : "Restrito (variado)";
}

const Seta = ({ aberta }: { aberta: boolean }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden style={{ transform: aberta ? "rotate(90deg)" : "none", transition: "transform .12s", flex: "none" }}><path d="m9 6 6 6-6 6" /></svg>
);
const corSel = (v: string) => (v === "publico" ? { color: "inherit", fontWeight: 400 } : { color: "var(--red)", fontWeight: 700 });
const selStyle = { height: 30, width: "100%", border: "1px solid var(--line)", borderRadius: 6, padding: "0 8px", font: "inherit", fontSize: 13, background: "#fff" } as const;

// Marca de catálogo: sim (verde) · parcial (laranja, só no modelo com visibilidade mista) · não (cinza)
const Marca = ({ v }: { v: "sim" | "parcial" | "nao" }) => v === "nao"
  ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#9aa3b2" strokeWidth="2.2" strokeLinecap="round" aria-label="Não"><path d="M5 12h14" /></svg>
  : <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={v === "sim" ? "#0F766E" : "#d97706"} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-label={v === "sim" ? "Sim" : "Parcial"}><path d="M20 6 9 17l-5-5" /></svg>;
const celCat = (visivel: boolean) => <td style={{ textAlign: "center" }}><Marca v={visivel ? "sim" : "nao"} /></td>;

export default function ModelosAgrupados({ grupos, abertos, alternar, busy, vazio, onMudar, onMudarLote, max = 300, tresColunas = false }: {
  tresColunas?: boolean;
  grupos: GrupoModelo[]; abertos: Set<string>; alternar: (modelo: string) => void; busy: string; vazio: ReactNode;
  onMudar: (x: VisItem, vis: Vis, obs: string) => void; onMudarLote: (g: GrupoModelo, vis: Vis) => void; max?: number;
}) {
  const cabec = tresColunas
    ? ["Modelo / Código-pai", "Nome / Classe", "Grupo", "Códigos", "Interno", "Representante", "Cliente", "Visibilidade", "Observação"]
    : ["Modelo / Código-pai", "Nome / Classe", "Grupo", "Tamanhos", "Códigos", "Visibilidade", "Observação"];
  const ncol = cabec.length;
  let n = 0;
  return (
    <table className="tnv-grid tnv-simple tnv-wide rmt" style={{ width: "100%", minWidth: tresColunas ? 1260 : 1080, cursor: "default" }}>
      <colgroup><col style={{ width: "170px" }} /><col /><col style={{ width: "160px" }} />{!tresColunas && <col style={{ width: "150px" }} />}<col style={{ width: tresColunas ? "110px" : "150px" }} />{tresColunas && <><col style={{ width: "76px" }} /><col style={{ width: "112px" }} /><col style={{ width: "76px" }} /></>}<col style={{ width: "210px" }} /><col style={{ width: tresColunas ? "200px" : "230px" }} /></colgroup>
      <thead><tr>{cabec.map((h) => <th key={h}><div className="thin">{h}</div></th>)}</tr></thead>
      <tbody>
        {grupos.length === 0 ? <tr><td colSpan={ncol}><div className="tnv-vaz2">{vazio}</div></td></tr> : grupos.slice(0, max).map((g) => {
          const aberta = abertos.has(g.modelo);
          const sit = situacaoGrupo(g);
          const gruposTxt = [...new Set(g.itens.map((i) => i.grupo).filter(Boolean))];
          const linhas: ReactNode[] = [];
          n++;
          linhas.push(
            <tr key={"m" + g.modelo} className={n % 2 ? "" : "alt"} style={{ cursor: "pointer", boxShadow: sit === "restrito" ? "inset 4px 0 0 var(--red)" : sit === "misto" ? "inset 4px 0 0 #d97706" : undefined }} onClick={() => alternar(g.modelo)}>
              <td><span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Seta aberta={aberta} /><span className="tnv-num">{escrita(g.modelo)}</span></span></td>
              <td><span className="tnv-cli" title={g.nome} style={{ fontWeight: 700 }}>{escrita(g.nome)}</span> <span style={{ marginLeft: 8, fontSize: 11.5, fontWeight: 700, border: "1px solid var(--line)", borderRadius: 4, padding: "1px 7px", color: "#475569", background: "#fff" }}>{g.itens.length} {g.itens.length === 1 ? "variação" : "variações"}</span></td>
              <td><span className="tnv-parte" title={gruposTxt.join(", ")}>{gruposTxt.slice(0, 2).join(", ")}{gruposTxt.length > 2 ? "…" : ""}</span></td>
              {!tresColunas && <td><span className="tnv-parte">—</span></td>}
              <td><span className="tnv-parte">{g.itens.reduce((a, i) => a + i.refs.length, 0)} códigos</span></td>
              {tresColunas && <>
                <td style={{ textAlign: "center" }}><Marca v="sim" /></td>
                <td style={{ textAlign: "center" }}><Marca v={sit === "publico" ? "sim" : sit === "misto" ? "parcial" : "nao"} /></td>
                <td style={{ textAlign: "center" }}><Marca v={sit === "publico" ? "sim" : sit === "misto" ? "parcial" : "nao"} /></td>
              </>}
              <td onClick={(e) => e.stopPropagation()}>
                <select value="" disabled={busy === "lote:" + g.modelo} onChange={(e) => { if (e.target.value) onMudarLote(g, e.target.value as Vis); }}
                  style={{ ...selStyle, ...(sit === "publico" ? {} : { color: sit === "misto" ? "#b45309" : "var(--red)", fontWeight: 700 }) }} title="Alterar todas as variações do modelo">
                  <option value="">{rotuloGrupo(g)}</option>
                  {(Object.keys(ROTULO_VIS) as Vis[]).map((k) => <option key={k} value={k}>Alterar todas: {ROTULO_VIS[k]}</option>)}
                </select>
              </td>
              <td><span className="tnv-parte">{sit === "misto" ? "Há variações públicas e restritas" : "—"}</span></td>
            </tr>
          );
          if (aberta) for (const x of g.itens) {
            n++;
            linhas.push(
              <tr key={"v" + x.base} className={n % 2 ? "" : "alt"} style={{ cursor: "default", boxShadow: x.visibilidade !== "publico" ? "inset 4px 0 0 var(--red)" : undefined }}>
                <td><span className="tnv-num" style={{ paddingLeft: 26 }}>{x.base}</span></td>
                <td><span className="tnv-cli" title={x.nome}>{x.classes.join(", ") || "—"}</span></td>
                <td><span className="tnv-parte">{x.grupo || "—"}</span></td>
                {!tresColunas && <td><span className="tnv-parte" title={x.tamanhos.join(", ")}>{x.tamanhos.slice(0, 3).join(", ") || "—"}{x.tamanhos.length > 3 ? "…" : ""}</span></td>}
                <td><span className="tnv-parte" title={x.refs.join(", ")}>{x.refs.slice(0, 3).join(", ")}{x.refs.length > 3 ? "…" : ""}</span></td>
                {tresColunas && <>{celCat(true)}{celCat(x.visibilidade === "publico")}{celCat(x.visibilidade === "publico")}</>}
                <td>
                  <select value={x.visibilidade} disabled={busy === x.base} onChange={(e) => onMudar(x, e.target.value as Vis, x.obs)} style={{ ...selStyle, ...corSel(x.visibilidade) }}>
                    {(Object.keys(ROTULO_VIS) as Vis[]).map((k) => <option key={k} value={k}>{ROTULO_VIS[k]}</option>)}
                  </select>
                </td>
                <td>
                  {x.visibilidade !== "publico"
                    ? <input defaultValue={x.obs} placeholder="ex.: exclusivo do cliente X" maxLength={200} disabled={busy === x.base} title={x.obs}
                        onBlur={(e) => { if (e.target.value !== x.obs) onMudar(x, x.visibilidade, e.target.value); }}
                        style={{ ...selStyle, boxSizing: "border-box" }} />
                    : <span className="tnv-parte">—</span>}
                </td>
              </tr>
            );
          }
          return linhas;
        })}
      </tbody>
    </table>
  );
}
