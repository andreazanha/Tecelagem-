import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, type CentralModeloLinha, type CentralModeloDet } from "../api";
import { getUser } from "../auth";
import { dialog } from "../ds/dialog";
import "../tecelagem-nova.css";

// CENTRAL DE PRODUTOS — uma linha por MODELO (número do código no Syntech). Etapa 1: lista, Dados gerais e
// Cores e tamanhos. Lê as tabelas atuais; só grava galga / especificação do fio / situação (central_modelo).
// As demais abas apontam para as telas atuais até serem trazidas para cá (ver docs/17-CENTRAL-DE-PRODUTOS-DIAGNOSTICO.md).

function Ic({ d, size = 14 }: { d: string; size?: number }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" style={{ flex: "0 0 auto" }}><path d={d} /></svg>;
}
const IC_BOX = "M21 8 12 3 3 8v8l9 5 9-5ZM3 8l9 5 9-5M12 13v8";
const IC_X = "M18 6 6 18M6 6l12 12";
const norm = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const FL: React.CSSProperties = { display: "flex", flexDirection: "column", alignItems: "stretch", gap: 3, fontSize: 11, fontWeight: 600, color: "#6B7686" };
const num = (n: number | null | undefined, casas = 3) => (n == null ? "—" : Number(n).toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas }));

const SIT_FICHA: Record<string, [string, string]> = { completa: ["ok", "Completa"], parcial: ["pa", "Parcial"], sem: ["no", "Sem ficha"] };
function Sit({ cls, txt }: { cls: string; txt: string }) {
  const cor = cls === "ok" ? "var(--ds-ok, #15803D)" : cls === "pa" ? "#B45309" : "#6B7686";
  const bola = cls === "ok" ? "#15803D" : cls === "pa" ? "#f59e0b" : "#9aa5b5";
  return <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontWeight: 600, fontSize: 12, color: cor }}><i style={{ width: 7, height: 7, borderRadius: "50%", background: bola, display: "inline-block" }} />{txt}</span>;
}
function Foto({ src, nome }: { src: string; nome: string }) {
  const [ok, setOk] = useState(!!src);
  return (
    <span style={{ width: 36, height: 36, border: "1px solid var(--ds-line, #D9DFE7)", borderRadius: 3, background: "#E9EDF2", color: "#6B7686", fontWeight: 700, display: "inline-flex", alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
      {ok ? <img src={src} alt="" loading="lazy" onError={() => setOk(false)} style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : String(nome || "?").slice(0, 1).toUpperCase()}
    </span>
  );
}

export function CentralProdutos() {
  const [lista, setLista] = useState<CentralModeloLinha[] | null>(null);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [fFicha, setFFicha] = useState("");
  const [fSit, setFSit] = useState("ativo");
  const [aberto, setAberto] = useState<string | null>(null);

  function carregar() { setErro(""); api.centralModelos().then((r) => setLista(r.itens)).catch((e) => setErro((e as Error).message)); }
  useEffect(carregar, []);

  const vis = useMemo(() => {
    const q = norm(busca);
    return (lista || []).filter((m) => (!q || norm(m.nome).includes(q) || norm(m.referencia).includes(q)) && (!fFicha || m.ficha === fFicha) && (!fSit || m.situacao === fSit));
  }, [lista, busca, fFicha, fSit]);
  const totVar = vis.reduce((s, m) => s + m.variacoes, 0);

  return (
    <div className="quadro-page tec-nova gcm">
      <div className="tnv tnv-app" style={{ height: "calc(100vh - 150px)", display: "flex", flexDirection: "column" }}>
        <div className="tnv-faixa">
          <span className="tnv-fic"><Ic d={IC_BOX} size={18} /></span>
          <h1>Central de Produtos</h1>
          <span className="tnv-fsp" />
          <span style={{ fontSize: 12, color: "#9fb0cc" }}>Um modelo por linha · dados do Syntech + cadastros internos</span>
        </div>
        <div className="tnv-tools" style={{ flexWrap: "nowrap" }}>
          <input className="rj-sel" placeholder="Buscar referência ou modelo…" value={busca} onChange={(e) => setBusca(e.target.value)} style={{ minWidth: 260 }} />
          <select className="rj-sel" value={fFicha} onChange={(e) => setFFicha(e.target.value)}>
            <option value="">Ficha técnica: todas</option><option value="completa">Completa</option><option value="parcial">Parcial</option><option value="sem">Sem ficha</option>
          </select>
          <select className="rj-sel" value={fSit} onChange={(e) => setFSit(e.target.value)}>
            <option value="ativo">Situação: ativos</option><option value="inativo">Inativos</option><option value="">Todos</option>
          </select>
          <span style={{ flex: 1 }} />
          <button type="button" className="tnv-tbtn" onClick={carregar}>Atualizar</button>
        </div>
        <div className="rp-corpo">
          {erro && <div className="rj-msg er">{erro}</div>}
          {!lista && !erro ? <div className="tnv-vaz2">Carregando…</div> : vis.length === 0 ? <div className="tnv-vaz2">Nenhum modelo encontrado.</div> : (
            <table className="rj-tb">
              <colgroup><col style={{ width: 56 }} /><col style={{ width: 110 }} /><col /><col style={{ width: 230 }} /><col style={{ width: 80 }} /><col style={{ width: 100 }} /><col style={{ width: 140 }} /><col style={{ width: 150 }} /><col style={{ width: 90 }} /></colgroup>
              <thead><tr><th>Foto</th><th>Referência</th><th>Modelo</th><th>Composição</th><th>Galga</th><th className="r">Variações</th><th>Ficha técnica</th><th>Formação de preço</th><th>Ações</th></tr></thead>
              <tbody>
                {vis.map((m) => {
                  const f = SIT_FICHA[m.ficha] || SIT_FICHA.sem;
                  return (
                    <tr key={m.modelo} className="rj-lk" onClick={() => setAberto(m.modelo)}>
                      <td><Foto src={m.foto} nome={m.nome} /></td>
                      <td style={{ fontFamily: "ui-monospace,Consolas,monospace", fontWeight: 600, color: "#4b586b" }}>{m.referencia}</td>
                      <td><b>{m.nome || "(sem nome)"}</b></td>
                      <td>{m.composicao}</td>
                      <td>{m.galga || "—"}</td>
                      <td className="r">{m.variacoes}</td>
                      <td><Sit cls={f[0]} txt={f[1]} /></td>
                      <td><Sit cls="no" txt="Pendente" /></td>
                      <td><span style={{ color: "var(--ds-teal-ink, #0F766E)", fontWeight: 600 }}>Abrir</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
        <div className="tnv-foot">
          <span><b>{vis.length}</b> modelos</span><span><b>{totVar}</b> variações</span>
          <span className="sp" />
          <span>Formação de preço: etapa seguinte (precisa da metodologia validada)</span>
        </div>
      </div>
      {aberto && <JanelaModelo modelo={aberto} onFechar={() => setAberto(null)} onSalvo={carregar} />}
    </div>
  );
}

type AbaM = "dados" | "cores" | "materiais" | "programa" | "custos" | "catalogo";

function JanelaModelo({ modelo, onFechar, onSalvo }: { modelo: string; onFechar: () => void; onSalvo: () => void }) {
  const admin = !!getUser()?.admin;
  const [d, setD] = useState<CentralModeloDet | null>(null);
  const [erro, setErro] = useState("");
  const [aba, setAba] = useState<AbaM>("dados");
  const [galga, setGalga] = useState("");
  const [espec, setEspec] = useState("");
  const [sit, setSit] = useState("ativo");
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    api.centralModelo(modelo).then((r) => { setD(r); setGalga(r.galga); setEspec(r.especificacao_fio); setSit(r.situacao); }).catch((e) => setErro((e as Error).message));
  }, [modelo]);

  const sujo = !!d && (galga !== d.galga || espec !== d.especificacao_fio || sit !== d.situacao);
  async function salvar() {
    setSalvando(true);
    try {
      await api.centralSalvar(modelo, { galga, especificacao_fio: espec, situacao: sit });
      setD((x) => (x ? { ...x, galga, especificacao_fio: espec, situacao: sit } : x));
      onSalvo();
    } catch (e) { dialog.erro("Não foi possível salvar", (e as Error).message); } finally { setSalvando(false); }
  }

  const abas: { id: AbaM; label: string; ok: boolean }[] = [
    { id: "dados", label: "Dados gerais", ok: true }, { id: "cores", label: "Cores e tamanhos", ok: true },
    { id: "materiais", label: "Ficha de materiais", ok: true }, { id: "programa", label: "Programação e produção", ok: true },
    { id: "custos", label: "Custos e preços", ok: admin }, { id: "catalogo", label: "Catálogo", ok: true },
  ];
  const sy = d?.syntech || [];
  const primeiro = sy.find((s) => !s.inativo) || sy[0];
  const tamanhosSy = [...new Set(sy.flatMap((s) => s.tamanhos))];
  const coresSy = [...new Set(sy.flatMap((s) => s.cores))];

  return (
    <div className="rj-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="rj" role="dialog" aria-label="Modelo" style={{ width: "min(1400px,96vw)" }}>
        <div className="rj-h">
          <b>Modelo {modelo}{d ? ` · ${d.nome}` : ""}</b>
          <button type="button" onClick={onFechar}><Ic d={IC_X} size={15} />Fechar</button>
        </div>
        <div className="gc-tabs">
          {abas.filter((a) => a.ok).map((a) => <button key={a.id} type="button" className={aba === a.id ? "on" : ""} onClick={() => setAba(a.id)}>{a.label}</button>)}
        </div>
        <div className="rj-b">
          {erro && <div className="rj-msg er">{erro}</div>}
          {!d && !erro && <div className="rj-nota">Carregando…</div>}
          {d && aba === "dados" && (
            <>
              <div className="rj-s">Do Syntech (somente leitura)</div>
              <div className="rj-g" style={{ gridTemplateColumns: "repeat(4,1fr)" }}>
                <Campo l="Referência" v={modelo} /><Campo l="Nome" v={d.nome} /><Campo l="Grupo" v={primeiro?.grupo || "—"} />
                <Campo l="Situação no Syntech" v={sy.length && sy.every((s) => s.inativo) ? "Inativo" : "Ativo"} />
                <Campo l="Composição do fio" v={[...new Set(sy.map((s) => s.composicao).filter((c) => c && c !== "A definir"))].join(" · ") || "A definir"} />
                <Campo l="Classe" v={[...new Set(sy.map((s) => s.classe).filter(Boolean))].join(" · ") || "—"} />
                <Campo l="Códigos no Syntech" v={sy.map((s) => s.ref).join(", ") || "—"} />
                <Campo l="Categoria / coleção" v={[d.categoria, d.colecao].filter(Boolean).join(" · ") || "— (definida na Gestão de Catálogos)"} />
              </div>
              <div className="rj-s">Da Big Tricot (editável)</div>
              <div className="rj-g" style={{ gridTemplateColumns: "repeat(4,1fr)" }}>
                <label className="rj-fl" style={FL}>Especificação do fio<input value={espec} onChange={(e) => setEspec(e.target.value)} placeholder="ex.: Fio 2/28 Soft" style={{ width: "100%" }} maxLength={300} /></label>
                <label className="rj-fl" style={FL}>Galga<input value={galga} onChange={(e) => setGalga(e.target.value)} placeholder="ex.: 12" style={{ width: "100%" }} maxLength={20} /></label>
                <label className="rj-fl" style={FL}>Situação interna<select className="rj-sel" style={{ width: "100%" }} value={sit} onChange={(e) => setSit(e.target.value)}><option value="ativo">Ativo</option><option value="inativo">Inativo</option></select></label>
              </div>
              <p className="rj-nota">Composição, grupo e códigos vêm do Syntech e não são digitados de novo. Categoria e coleção ficam na Gestão de Catálogos (sem duplicar cadastro).
                {d.atualizado_em ? ` Última alteração: ${d.atualizado_em.slice(0, 16).replace("T", " ")} por ${d.atualizado_por || "—"}.` : ""}</p>
            </>
          )}
          {d && aba === "cores" && (
            <>
              <p className="rj-nota">Variações cadastradas para este modelo. Os <b>códigos individuais</b> (estoque, produção, Syntech) são preservados — aqui só ficam agrupados. Peso e tempo vêm do cadastro de tamanhos atual (— = ainda não cadastrado).</p>
              {d.variacoes.length === 0 ? <div className="tnv-vaz2">Nenhuma variação cadastrada localmente para este modelo.</div> : (
                <table className="rj-tb">
                  <colgroup><col style={{ width: 150 }} /><col /><col style={{ width: 150 }} /><col style={{ width: 110 }} /><col style={{ width: 110 }} /><col style={{ width: 110 }} /><col style={{ width: 120 }} /></colgroup>
                  <thead><tr><th>Código</th><th>Cor</th><th>Tamanho</th><th className="r">Peso (kg)</th><th className="r">Tempo (min)</th><th className="r">Materiais na ficha</th><th>Situação</th></tr></thead>
                  <tbody>{d.variacoes.map((v) => (
                    <tr key={v.id}>
                      <td style={{ fontFamily: "ui-monospace,Consolas,monospace", fontWeight: 600 }}>{v.codigo}</td><td>{v.cor || "—"}</td><td>{v.tamanho || "—"}</td>
                      <td className="r">{num(v.peso)}</td><td className="r">{v.tempo == null ? "—" : v.tempo}</td><td className="r">{v.materiais}</td>
                      <td>{v.ativo ? <Sit cls="ok" txt="Ativo" /> : <Sit cls="no" txt="Inativo" />}</td>
                    </tr>))}
                  </tbody>
                </table>
              )}
              <div className="rj-s">No Syntech</div>
              <p className="rj-nota"><b>Tamanhos:</b> {tamanhosSy.join(", ") || "—"} · <b>Cores:</b> {coresSy.join(", ") || "—"}</p>
            </>
          )}
          {d && aba === "materiais" && <Atalho txt="A ficha de materiais por tamanho será trazida para cá na próxima etapa (mesma tabela, baixa automática preservada). Por enquanto, edite na tela atual." to="/produtos?aba=ficha" label="Abrir Ficha Técnica (Estoque)" />}
          {d && aba === "programa" && <Atalho txt="A programação e a ficha da máquina por tamanho serão trazidas para cá em etapa própria. Por enquanto, use a Ficha Técnica de Programa." to="/ficha-programa" label="Abrir Ficha Técnica de Programa" />}
          {d && aba === "custos" && <Atalho txt="Custos e formação de preço serão implementados depois de validarmos a metodologia de cálculo. Área restrita ao Master e gestores autorizados." />}
          {d && aba === "catalogo" && <Atalho txt="Fotos, descrição comercial, categorias, banners e visibilidade continuam na Gestão de Catálogos (sem duplicar cadastro)." to="/gestao-catalogos" label="Abrir Gestão de Catálogos" />}
        </div>
        <div className="rj-f">
          <span style={{ color: "var(--ds-muted,#6B7686)", fontSize: 12.5 }}>{d ? `${d.variacoes.length} variações · ${tamanhosSy.length} tamanhos no Syntech · ${coresSy.length} cores no Syntech` : ""}</span>
          <span className="sp" />
          <button type="button" className="rj-btn" onClick={onFechar}>Fechar</button>
          {aba === "dados" && <button type="button" className="rj-btn pri" disabled={!sujo || salvando} onClick={salvar}>{salvando ? "Salvando…" : "Salvar"}</button>}
        </div>
      </div>
    </div>
  );
}

function Campo({ l, v }: { l: string; v: string }) {
  return <label className="rj-fl" style={FL}>{l}<input value={v} readOnly style={{ background: "#F1F4F8", color: "#4b586b", width: "100%" }} title={v} /></label>;
}
function Atalho({ txt, to, label }: { txt: string; to?: string; label?: string }) {
  return (
    <div className="rj-pn"><div className="rj-pn-b">
      <p>{txt}</p>
      {to && <Link to={to} className="rj-btn pri" style={{ display: "inline-flex", textDecoration: "none" }}>{label}</Link>}
    </div></div>
  );
}
