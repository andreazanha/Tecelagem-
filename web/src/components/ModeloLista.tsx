// LISTA DE MODELOS (aba Produtos da Gestão de Catálogos) no padrão ERP da Tecelagem (tnv-grid): uma linha por MODELO,
// recolhida por padrão; ao expandir, subtabela com as variações (um CÓDIGO por linha: código, produto, grupo, tipo de produto,
// tamanhos e visibilidade). Só visual: o agrupamento vem do número do modelo no código do Syntech (agruparModelos).
import { escrita } from "../../../src/escrita";
import { useState, type ReactNode } from "react";
import type { VisItem } from "../api";
import { situacaoGrupo, type GrupoModelo } from "./ModelosAgrupados";

export const ehPendente = (g: GrupoModelo) => g.itens.some((i) => i.fora_padrao);
// produto NOVO do Syntech ainda não liberado: fica fora de TODOS os catálogos
export const ehAguardando = (g: GrupoModelo) => !ehPendente(g) && g.itens.some((i) => i.aguardando);

// CÓDIGO a código: quem aparece nos catálogos de Representante e Cliente e quem está esperando liberação.
export const codigosDoModelo = (g: GrupoModelo) => g.itens.flatMap((x) => (x.detalhe && x.detalhe.length ? x.detalhe : [{ ref: x.refs[0] || x.base, aguardando: x.aguardando }]).map((d) => {
  const pub = !x.fora_padrao && x.visibilidade === "publico";
  return { ref: d.ref, espera: pub && !!d.aguardando, aparece: pub && !d.aguardando };
}));
// "Em parte": há código aguardando, mas o resto do modelo JÁ aparece na loja.
export const apareceEmParte = (g: GrupoModelo) => ehAguardando(g) && codigosDoModelo(g).some((c) => c.aparece);

// Indicadores discretos (só ícone, sem círculo): publicado · oculto · parcial
const Vi = ({ v, dica }: { v: "ok" | "par" | "no"; dica: string }) => (
  <span className="gc-vi" title={dica} aria-label={dica}>
    {v === "ok" ? <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#0f766e" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
      : v === "par" ? <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#c2410c" strokeWidth="2.2" strokeLinecap="round"><circle cx="12" cy="12" r="8" /><path d="M12 4v16" /></svg>
      : <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#9aa3b2" strokeWidth="2.2" strokeLinecap="round"><path d="M5 12h14" /></svg>}
  </span>
);

// Foto REAL do modelo: a do catálogo (nossa foto, se houver, senão a do Syntech); se falhar, a do Syntech pela referência.
function Miniatura({ g, fotosBase, foto }: { g: GrupoModelo; fotosBase: string; foto?: string }) {
  const [erro, setErro] = useState(0);
  const it = g.itens.find((i) => /^\d+[a-z]$/i.test(i.refs[0] || "") && i.classes[0]) || g.itens.find((i) => i.classes[0] && i.refs[0]);
  const syntech = it && fotosBase ? `${fotosBase}/${encodeURIComponent(it.classes[0])}/${encodeURIComponent(it.refs[0])}.jpg` : "";
  const fontes = [foto || "", syntech].filter(Boolean);
  if (ehPendente(g) || erro >= fontes.length) return <i className="gc-ph" aria-hidden />;
  return <img className="gc-ph" src={fontes[erro]} alt="" loading="lazy" onError={() => setErro((n) => n + 1)} />;
}

const Lapis = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>
);
const Seta = () => <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m9 6 6 6-6 6" /></svg>;

export default function ModeloLista({ grupos, abertos, alternar, fotosBase, fotoDe, onEditar, vazio, max = 400, marcados, marcar, colecao, disp }: {
  grupos: GrupoModelo[]; abertos: Set<string>; alternar: (modelo: string) => void; fotosBase: string; fotoDe?: (g: GrupoModelo) => string;
  onEditar: (g: GrupoModelo) => void; vazio: ReactNode; max?: number;
  marcados: Set<string>; marcar: (modelos: string[], on: boolean) => void; colecao: (g: GrupoModelo) => ReactNode; disp: (g: GrupoModelo) => string;
}) {
  const visiveis = grupos.slice(0, max).filter((g) => !ehPendente(g)).map((g) => g.modelo);
  return (
    <table className="tnv-grid gc-grid" style={{ width: "100%" }}>
      <colgroup><col style={{ width: 34 }} /><col style={{ width: 40 }} /><col style={{ width: "9%" }} /><col style={{ width: "22%" }} /><col style={{ width: "6%" }} /><col style={{ width: "13%" }} /><col style={{ width: "12%" }} /><col style={{ width: "9%" }} /><col style={{ width: "11%" }} /><col style={{ width: "9%" }} /><col style={{ width: "15%" }} /><col style={{ width: "8%" }} /></colgroup>
      <thead><tr><th className="c"><input type="checkbox" aria-label="Selecionar todos" checked={visiveis.length > 0 && visiveis.every((m) => marcados.has(m))} onChange={(e) => marcar(visiveis, e.target.checked)} /></th><th /><th><div className="thin">Ref.</div></th><th><div className="thin">Modelo</div></th><th className="c"><div className="thin">Var.</div></th><th><div className="thin">Coleção</div></th><th><div className="thin">Disponibilidade</div></th><th className="c"><div className="thin">Interno</div></th><th className="c"><div className="thin">Representante</div></th><th className="c"><div className="thin">Cliente</div></th><th><div className="thin">Situação</div></th><th className="c"><div className="thin">Ações</div></th></tr></thead>
      <tbody>
        {grupos.length === 0 ? <tr><td colSpan={12}><div className="gc-vazio">{vazio}</div></td></tr> : grupos.slice(0, max).flatMap((g, gi) => {
          const aberta = abertos.has(g.modelo);
          const sit = situacaoGrupo(g);
          const pend = ehPendente(g);
          const agu = ehAguardando(g);
          const parte = agu && apareceEmParte(g);
          const rc: "ok" | "par" | "no" = parte ? "par" : pend || agu ? "no" : sit === "publico" ? "ok" : sit === "misto" ? "par" : "no";
          const dica = (cat: string) => parte ? `Aparece em parte no catálogo ${cat}: há códigos aguardando` : agu ? "Aguardando configuração: ainda não liberado" : pend ? "Ignorado pelo catálogo (código fora do padrão)" : rc === "ok" ? `Publicado no catálogo ${cat}` : rc === "par" ? "Parcial: só algumas variações aparecem" : `Oculto no catálogo ${cat}`;
          const ref = pend ? "—" : g.modelo;
          const esperando = codigosDoModelo(g).filter((c) => c.espera).length; // aguardando não aparece nem no Interno
          const ic: "ok" | "par" | "no" = pend ? "no" : !esperando ? "ok" : esperando === codigosDoModelo(g).length ? "no" : "par";
          const linhas: ReactNode[] = [
            <tr key={"m" + g.modelo} className={(gi % 2 ? "alt " : "") + "gm" + (aberta ? " open" : "")} onClick={() => alternar(g.modelo)}>
              <td className="c" onClick={(e) => e.stopPropagation()}>{!pend && <input type="checkbox" aria-label={"Selecionar " + g.nome} checked={marcados.has(g.modelo)} onChange={(e) => marcar([g.modelo], e.target.checked)} />}</td>
              <td className="gc-t"><Miniatura g={g} fotosBase={fotosBase} foto={fotoDe ? fotoDe(g) : ""} /></td>
              <td><span className={"gc-seta" + (aberta ? " o" : "")}><Seta /></span><span className="tnv-num">{ref}</span></td>
              <td title={g.nome}><b className="gc-nm">{escrita(g.nome)}</b></td>
              <td className="c tnv-num">{g.itens.length}</td>
              <td>{colecao(g)}</td><td>{disp(g)}</td>
              <td className="c"><Vi v={ic} dica={pend || ic !== "ok" ? dica("Interno") : "Publicado no catálogo Interno"} /></td>
              <td className="c"><Vi v={rc} dica={dica("do Representante")} /></td>
              <td className="c"><Vi v={rc} dica={dica("do Cliente")} /></td>
              <td>{pend ? <span className="gc-sit pe">Pendente</span> : parte ? <span className="gc-sit pe" title="Parte dos códigos já aparece na loja; os outros estão aguardando">Aparece em parte</span> : agu ? <span className="gc-sit pe" title="Produto novo: ainda não aparece nos catálogos">Aguardando</span> : sit === "publico" ? <span className="gc-sit ok" title="Aparece nos catálogos">Liberado</span> : sit === "misto" ? <span className="gc-sit pe">Parcial</span> : <span className="gc-sit re">Restrito</span>}</td>
              <td className="c" onClick={(e) => e.stopPropagation()}><button type="button" className="gc-ic" title="Configurar modelo" onClick={() => onEditar(g)}><Lapis /></button></td>
            </tr>,
          ];
          if (aberta) linhas.push(
            <tr key={"s" + g.modelo} className="gs"><td colSpan={12}>
              <table className="gc-sub">
                <colgroup><col style={{ width: "13%" }} /><col style={{ width: "30%" }} /><col style={{ width: "15%" }} /><col style={{ width: "14%" }} /><col style={{ width: "16%" }} /><col /></colgroup>
                <thead><tr><th>Código</th><th>Produto</th><th>Grupo</th><th>Tipo de produto</th><th>Tamanhos</th><th>Visibilidade</th></tr></thead>
                <tbody>{g.itens.flatMap((x: VisItem) => (x.detalhe && x.detalhe.length ? x.detalhe : [{ ref: x.refs[0] || x.base, nome: x.nome, classe: x.classes.join(", "), tamanhos: x.tamanhos }]).map((d) => (
                  <tr key={x.base + "|" + d.ref}>
                    <td><b>{d.ref}</b></td>
                    <td title={d.nome}>{escrita(d.nome) || "—"}</td>
                    <td>{x.grupo || "—"}</td>
                    <td>{d.classe || "—"}</td>
                    <td title={d.tamanhos.join(", ")}>{d.tamanhos.slice(0, 3).join(" · ") || "—"}{d.tamanhos.length > 3 ? "…" : ""}</td>
                    <td className={"gc-tag " + (x.visibilidade === "publico" ? "pub" : "res")}>{x.fora_padrao ? "Fora do padrão" : x.visibilidade !== "publico" ? "Só Interno" : ("aguardando" in d ? d.aguardando : x.aguardando) ? "Aguardando" : "Publicado"}</td>
                  </tr>
                )))}</tbody>
              </table>
              {pend && <div className="gc-aviso">⚠ Código fora do padrão (tem espaço/TAB no começo). Não foi ligado a nenhum modelo e o catálogo da loja já o ignora. Corrigir ou desativar no Syntech.</div>}
            </td></tr>
          );
          return linhas;
        })}
      </tbody>
    </table>
  );
}
