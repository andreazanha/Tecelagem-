// LISTA DE MODELOS (aba Produtos da Gestão de Catálogos): uma linha por MODELO, recolhida por padrão; ao expandir,
// subtabela com as variações (código, grupo, tipo de produto, tamanhos e visibilidade). Só visual: o agrupamento
// vem do número do modelo no código do Syntech (agruparModelos). Reutilizável por outras abas.
import { useState, type ReactNode } from "react";
import type { VisItem } from "../api";
import { situacaoGrupo, type GrupoModelo } from "./ModelosAgrupados";

export const ehPendente = (g: GrupoModelo) => g.itens.some((i) => i.fora_padrao);
// produto NOVO do Syntech ainda não liberado: fica fora dos catálogos de Representante e Cliente
export const ehAguardando = (g: GrupoModelo) => !ehPendente(g) && g.itens.some((i) => i.aguardando);

const Vi = ({ v, dica }: { v: "ok" | "par" | "no"; dica: string }) => (
  <span className={"gc-vi " + v} title={dica}>{v === "ok" ? "✓" : v === "par" ? "◐" : "—"}</span>
);

function Miniatura({ g, fotosBase }: { g: GrupoModelo; fotosBase: string }) {
  const [erro, setErro] = useState(false);
  const it = g.itens.find((i) => /^\d+[a-z]$/i.test(i.refs[0] || "") && i.classes[0]) || g.itens.find((i) => i.classes[0] && i.refs[0]);
  if (!it || erro || ehPendente(g)) return <i className="gc-ph" aria-hidden />;
  const url = `${fotosBase}/${encodeURIComponent(it.classes[0])}/${encodeURIComponent(it.refs[0])}.jpg`;
  return <img className="gc-ph" src={url} alt="" loading="lazy" onError={() => setErro(true)} />;
}

const Lapis = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>
);

export default function ModeloLista({ grupos, abertos, alternar, fotosBase, onEditar, vazio, max = 400 }: {
  grupos: GrupoModelo[]; abertos: Set<string>; alternar: (modelo: string) => void; fotosBase: string;
  onEditar: (g: GrupoModelo) => void; vazio: ReactNode; max?: number;
}) {
  return (
    <table className="gc-grid">
      <colgroup><col style={{ width: 60 }} /><col style={{ width: "9%" }} /><col style={{ width: "23%" }} /><col style={{ width: "7%" }} /><col style={{ width: "10%" }} /><col style={{ width: "11%" }} /><col style={{ width: "10%" }} /><col style={{ width: "14%" }} /><col style={{ width: "10%" }} /></colgroup>
      <thead><tr><th /><th>Ref.</th><th>Modelo</th><th className="c">Var.</th><th className="c">Interno</th><th className="c">Representante</th><th className="c">Cliente</th><th>Situação</th><th>Ações</th></tr></thead>
      <tbody>
        {grupos.length === 0 ? <tr><td colSpan={9}><div className="gc-vazio">{vazio}</div></td></tr> : grupos.slice(0, max).map((g) => {
          const aberta = abertos.has(g.modelo);
          const sit = situacaoGrupo(g);
          const pend = ehPendente(g);
          const agu = ehAguardando(g);
          const rc: "ok" | "par" | "no" = pend || agu ? "no" : sit === "publico" ? "ok" : sit === "misto" ? "par" : "no";
          const dica = (cat: string) => agu ? "Aguardando configuração: ainda não liberado" : pend ? "Ignorado pelo catálogo (código fora do padrão)" : rc === "ok" ? `Publicado no catálogo ${cat}` : rc === "par" ? "Parcial: só algumas variações aparecem" : `Oculto no catálogo ${cat}`;
          const ref = pend ? "—" : g.modelo;
          return [
            <tr key={"m" + g.modelo} className={"gm" + (aberta ? " gc-open" : "")} onClick={() => alternar(g.modelo)}>
              <td className="t"><Miniatura g={g} fotosBase={fotosBase} /></td>
              <td><span className="gc-seta">›</span>{ref}</td>
              <td title={g.nome}><b>{g.nome}</b></td>
              <td className="c">{g.itens.length}</td>
              <td className="c"><Vi v={pend ? "no" : "ok"} dica={pend ? dica("Interno") : "Publicado no catálogo Interno"} /></td>
              <td className="c"><Vi v={rc} dica={dica("do Representante")} /></td>
              <td className="c"><Vi v={rc} dica={dica("do Cliente")} /></td>
              <td>{pend ? <span className="gc-sit pe">● Pendente</span> : agu ? <span className="gc-sit pe" title="Produto novo: ainda não aparece nos catálogos">● Aguardando</span> : sit === "publico" ? <span className="gc-sit ok" title="Aparece nos catálogos">● Liberado</span> : sit === "misto" ? <span className="gc-sit pe">● Parcial</span> : <span className="gc-sit re">● Restrito</span>}</td>
              <td onClick={(e) => e.stopPropagation()}><span className="gc-ac"><button type="button" title="Configurar modelo" onClick={() => onEditar(g)}><Lapis /></button></span></td>
            </tr>,
            aberta && (
              <tr key={"s" + g.modelo} className="gs"><td colSpan={9}>
                <table className="gc-sub">
                  <colgroup><col style={{ width: "13%" }} /><col style={{ width: "30%" }} /><col style={{ width: "15%" }} /><col style={{ width: "14%" }} /><col style={{ width: "16%" }} /><col /></colgroup>
                  <thead><tr><th>Código</th><th>Produto</th><th>Grupo</th><th>Tipo de produto</th><th>Tamanhos</th><th>Visibilidade</th></tr></thead>
                  <tbody>{g.itens.flatMap((x: VisItem) => (x.detalhe && x.detalhe.length ? x.detalhe : [{ ref: x.refs[0] || x.base, nome: x.nome, classe: x.classes.join(", "), tamanhos: x.tamanhos }]).map((d) => (
                    <tr key={x.base + "|" + d.ref}>
                      <td><b>{d.ref}</b></td>
                      <td title={d.nome}>{d.nome || "—"}</td>
                      <td>{x.grupo || "—"}</td>
                      <td>{d.classe || "—"}</td>
                      <td title={d.tamanhos.join(", ")}>{d.tamanhos.slice(0, 3).join(" · ") || "—"}{d.tamanhos.length > 3 ? "…" : ""}</td>
                      <td className={"gc-tag " + (x.visibilidade === "publico" ? "pub" : "res")}>{x.fora_padrao ? "Fora do padrão" : x.aguardando ? "Aguardando" : x.visibilidade === "publico" ? "Publicado" : "Só Interno"}</td>
                    </tr>
                  )))}</tbody>
                </table>
                {pend && <div className="gc-aviso">⚠ Código fora do padrão (tem espaço/TAB no começo). Não foi ligado a nenhum modelo e o catálogo da loja já o ignora. Corrigir ou desativar no Syntech.</div>}
              </td></tr>
            ),
          ];
        })}
      </tbody>
    </table>
  );
}
