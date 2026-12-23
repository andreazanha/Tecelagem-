// Gestão de Catálogos V3: coleção, fora de linha, liberações especiais, rascunho e a chave da regra nova.
// Quatro assuntos separados: coleção (onde aparece), linha (se ainda é vendido), visibilidade (quem vê) e autorização (quem compra).
import { escrita } from "../../../src/escrita";
import { useCallback, useEffect, useState } from "react";
import { api, type ModeloED } from "../api";
import { dialog } from "../ds/dialog";
import type { GrupoModelo } from "./ModelosAgrupados";
import ClienteNome, { textoCliente } from "./ClienteNome";

export type Categoria = "atual" | "classico" | "outlet";
export type Situacao = { chave: string; categoria: Categoria; linha: string | null };
export type Liberacao = { id: string; alvo: string; chave: string; para: "representante" | "rep_cliente" | "cliente"; modo: "ver" | "comprar"; validade: string | null; motivo: string | null; criado_em: string; criado_por: string | null; revogado_em: string | null; revogado_por: string | null; rep_nome: string | null; cliente_nome: string | null; situacao: "valendo" | "vencida" | "revogada" };
export type DadosV3 = { ligada: boolean; nomes: Record<Categoria, string>; situacao: Situacao[]; rascunho: Situacao[]; publicacoes: { id: number; em: string; por: string; n: number; desfeita_em: string | null }[]; liberacoes: Liberacao[]; representantes: { id: string; nome: string }[] };
export type V3 = { d: DadosV3 | null; erro: string; enviar: (url: string, corpo: unknown) => Promise<boolean> };

export function useGestaoV3(): V3 {
  const [d, setD] = useState<DadosV3 | null>(null);
  const [erro, setErro] = useState("");
  const carregar = useCallback(async () => {
    try { const r = await api.catalogoV3("/v3"); const j = await r.json(); if (!r.ok) throw new Error(j.msg || "Não foi possível carregar."); setD(j); setErro(""); }
    catch (e) { setErro((e as Error).message); }
  }, []);
  useEffect(() => { carregar(); }, [carregar]);
  const enviar = useCallback(async (url: string, corpo: unknown) => {
    const r = await api.catalogoV3(url, corpo ?? {});
    const j = (await r.json().catch(() => ({}))) as { msg?: string };
    if (!r.ok) { await dialog.erro("Não foi possível gravar", j.msg || "Tente de novo."); return false; }
    await carregar();
    return true;
  }, [carregar]);
  return { d, erro, enviar };
}

const chave = (m: string) => m.trim().toLowerCase();
export const sitDe = (d: DadosV3 | null, k: string) => d?.situacao.find((s) => s.chave === chave(k));
export const liberacoesDoItem = (d: DadosV3 | null, ks: string[]) => (d?.liberacoes || []).filter((l) => ks.map(chave).includes(l.chave));
// Disponibilidade NÃO se configura: vem do código (KT, PE, ED e kits = estoque; o resto = sob encomenda).
export function disponibilidade(refs: string[]): string {
  const est = refs.filter((r) => /^(KT|PE|ED|KC|KA|QC|QA|MC|MA)\d/i.test(r.trim())).length;
  return est === 0 ? "Sob encomenda" : est === refs.length ? "Pronta entrega" : "Os dois";
}
const refsDe = (g: GrupoModelo) => g.itens.flatMap((x) => x.refs);
// Código pai de kit é só controle interno: não aparece escrito em tela nenhuma.
const codigoPai = (r: string) => /^(KC|KA|QC|QA|MC|MA)\d|^ED\d+-(KC|KA|QC|QA|MC|MA)\d*$/i.test(r.trim());
const comCodigo = (x: { cod: string; nome: string }) => (codigoPai(x.cod) ? x.nome : x.cod + " " + x.nome);

const sel = { height: 30, border: "1px solid var(--ds-line)", borderRadius: 4, padding: "0 8px", font: "inherit", fontSize: 13.5, background: "#fff" } as const;
const rot = { display: "flex", flexDirection: "column", gap: 3, fontSize: 12.5, fontWeight: 700, color: "var(--ds-muted)" } as const;
const dataBR = (s: string | null) => (s ? s.slice(0, 10).split("-").reverse().join("/") : "");
const dataISO = (s: string) => { const m = s.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/); return m ? `${m[3]}-${m[2]}-${m[1]}` : s.trim(); };
const PARA = { representante: "Representante", rep_cliente: "Representante, para um cliente", cliente: "Cliente" } as const;

// ───────── barra da configuração EM MASSA ─────────
export function BarraMassa({ v3, grupos, marcados, limpar, mudarVis }: { v3: V3; grupos: GrupoModelo[]; marcados: Set<string>; limpar: () => void; mudarVis: (gs: GrupoModelo[], vis: string) => Promise<void> }) {
  const [rascunho, setRascunho] = useState(false);
  const [liberar, setLiberar] = useState(false);
  const gs = grupos.filter((g) => marcados.has(g.modelo));
  const nomes = v3.d?.nomes;
  if (!gs.length || !nomes) return null;
  const chaves = gs.map((g) => g.modelo);
  const lista = gs.slice(0, 12).map((g) => g.nome).join(", ") + (gs.length > 12 ? "…" : "");
  const mudar = async (o: { categoria?: string; linha?: string }, texto: string) => {
    if (!(await dialog.confirmar({ titulo: `${texto} em ${gs.length} modelo(s)?`, texto: lista + (rascunho ? " — fica guardado no rascunho; o catálogo só muda quando você publicar." : " — o catálogo muda na hora."), okLabel: "Aplicar" }))) return;
    if (await v3.enviar("/v3/situacao", { chaves, rascunho, ...o })) limpar();
  };
  return (
    <div className="tnv-tools" style={{ background: "#eef6f5", flexWrap: "wrap" }}>
      <b style={{ fontSize: 13.5 }}>{gs.length} selecionado(s)</b>
      <select style={sel} value="" aria-label="Coleção dos selecionados" onChange={(e) => e.target.value && mudar({ categoria: e.target.value }, "Mover para " + nomes[e.target.value as Categoria])}>
        <option value="">Coleção…</option>{(Object.keys(nomes) as Categoria[]).map((k) => <option key={k} value={k}>{nomes[k]}</option>)}
      </select>
      <select style={sel} value="" aria-label="Quem vê os selecionados" onChange={async (e) => { const vis = e.target.value; if (!vis) return; if (await dialog.confirmar({ titulo: `Mudar quem vê ${gs.length} modelo(s)?`, texto: lista, okLabel: "Aplicar" })) { await mudarVis(gs, vis); limpar(); } }}>
        <option value="">Quem vê…</option><option value="publico">Público</option><option value="exclusivo">Exclusivo de cliente</option><option value="private_label">Private label</option><option value="interno">Uso interno</option>
      </select>
      <button type="button" className="tnv-tbtn" onClick={() => setLiberar(true)}>Liberar para…</button>
      <label style={{ display: "inline-flex", gap: 6, alignItems: "center", textTransform: "none", letterSpacing: 0, fontSize: 13 }}><input type="checkbox" checked={rascunho} onChange={(e) => setRascunho(e.target.checked)} /> Preparar no rascunho da próxima coleção</label>
      <span style={{ flex: 1 }} />
      <button type="button" className="tnv-tbtn" onClick={limpar}>Limpar seleção</button>
      {liberar && <JanelaLiberar v3={v3} alvo="modelo" itens={gs.map((g) => ({ chave: g.modelo, nome: g.nome }))} onFechar={() => setLiberar(false)} onFeito={() => { setLiberar(false); limpar(); }} />}
    </div>
  );
}

// ───────── janela de LIBERAÇÃO ESPECIAL ─────────
export function JanelaLiberar({ v3, alvo, itens, onFechar, onFeito }: { v3: V3; alvo: "modelo" | "codigo"; itens: { chave: string; nome: string }[]; onFechar: () => void; onFeito: () => void }) {
  const [para, setPara] = useState<Liberacao["para"]>("representante");
  const [rep, setRep] = useState("");
  const [cli, setCli] = useState<{ id: string; nome: string } | null>(null);
  const [q, setQ] = useState("");
  const [achados, setAchados] = useState<{ id: string; nome: string; cnpj: string; cidade: string; uf: string }[]>([]);
  const [modo, setModo] = useState<"ver" | "comprar">("comprar");
  const [validade, setValidade] = useState("");
  const [motivo, setMotivo] = useState("");
  useEffect(() => { if (q.trim().length < 2) { setAchados([]); return; } const t = setTimeout(() => api.visClientesBuscar(q.trim()).then((r) => setAchados(r.clientes)).catch(() => setAchados([])), 250); return () => clearTimeout(t); }, [q]);
  const salvar = async () => {
    if (await v3.enviar("/v3/liberacao", { alvo, chaves: itens.map((i) => i.chave), para, rep_id: rep, cliente_id: cli?.id || "", modo, validade: validade ? dataISO(validade) : "", motivo: motivo.trim() })) onFeito();
  };
  return (
    <div className="ds-dlg-bg" style={{ zIndex: 60 }} onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="gc-win" role="dialog" aria-label="Nova liberação" style={{ width: 620, maxWidth: "96vw", height: "auto", maxHeight: "90vh" }}>
        <div className="gc-wh"><b>Nova liberação especial</b><span style={{ flex: 1 }} /></div>
        <div style={{ padding: "14px 18px", overflow: "auto", display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ fontSize: 13.5 }}><b>{itens.length === 1 ? escrita(itens[0].nome) : itens.length + " produtos"}</b>{itens.length > 1 ? ": " + itens.slice(0, 8).map((i) => i.nome).join(", ") : " · " + itens[0].chave.toUpperCase()}</div>
          <label style={rot}>Para quem
            <select style={sel} value={para} onChange={(e) => setPara(e.target.value as Liberacao["para"])}>{(Object.keys(PARA) as Liberacao["para"][]).map((k) => <option key={k} value={k}>{PARA[k]}</option>)}</select></label>
          {para !== "cliente" && <label style={rot}>Representante
            <select style={sel} value={rep} onChange={(e) => setRep(e.target.value)}><option value="">Escolha…</option>{v3.d?.representantes.map((r) => <option key={r.id} value={r.id}>{r.nome}</option>)}</select></label>}
          {para !== "representante" && <div style={rot}>Cliente
            {cli ? <span style={{ display: "flex", gap: 8, alignItems: "center", color: "#1f2937", fontSize: 13.5 }}><ClienteNome c={{ ...cli, cliente_nome: cli.nome }} /><button type="button" className="ds-btn ds-sm ds-sec" onClick={() => setCli(null)}>Trocar</button></span> : <>
              <input style={sel} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome ou CNPJ" />
              {achados.map((c) => <button key={c.id} type="button" className="ds-btn ds-sm ds-sec" style={{ justifyContent: "flex-start" }} onClick={() => { setCli(c); setQ(""); }}>{textoCliente({ ...c, cliente_nome: c.nome })} · {c.cidade}/{c.uf}</button>)}
            </>}
          </div>}
          <label style={rot}>Pode
            <select style={sel} value={modo} onChange={(e) => setModo(e.target.value as "ver" | "comprar")}><option value="comprar">Ver e comprar</option><option value="ver">Só ver</option></select></label>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            <label style={rot}>Vale até (opcional)<input style={{ ...sel, width: 150 }} value={validade} onChange={(e) => setValidade(e.target.value)} placeholder="DD/MM/AAAA" /></label>
            <label style={{ ...rot, flex: 1, minWidth: 220 }}>Motivo (opcional)<input style={sel} value={motivo} onChange={(e) => setMotivo(e.target.value ? e.target.value.charAt(0).toUpperCase() + e.target.value.slice(1) : "")} /></label>
          </div>
        </div>
        <div className="gc-wf"><span>Exclusivo de um cliente nunca é liberado para outro. Em modelo fora de linha, "Ver e comprar" autoriza produção especial.</span><span className="sp" /><button type="button" className="ds-btn ds-sec" onClick={onFechar}>Cancelar</button><button type="button" className="ds-btn ds-pri" onClick={salvar}>Liberar</button></div>
      </div>
    </div>
  );
}

function TabelaLiberacoes({ v3, lista, nomeDe }: { v3: V3; lista: Liberacao[]; nomeDe?: (chave: string) => string }) {
  return (
    <table className="ds-table" style={{ width: "100%", background: "#fff" }}>
      <thead><tr><th>Produto</th><th>Para</th><th>Pode</th><th>Vale até</th><th>Motivo</th><th>Quem liberou</th><th>Situação</th><th /></tr></thead>
      <tbody>{!lista.length ? <tr><td colSpan={8}>Nenhuma liberação.</td></tr> : lista.map((l) => (
        <tr key={l.id}>
          <td><b>{l.chave.toUpperCase()}</b>{nomeDe ? " " + nomeDe(l.chave) : ""}</td>
          <td>{l.para === "cliente" ? <ClienteNome c={l} /> : l.para === "representante" ? l.rep_nome : <>{l.rep_nome} → <ClienteNome c={l} /></>}</td>
          <td>{l.modo === "comprar" ? "Ver e comprar" : "Só ver"}</td>
          <td>{dataBR(l.validade) || "Sem prazo"}</td>
          <td>{l.motivo || "—"}</td>
          <td>{l.criado_por} · {dataBR(l.criado_em)}</td>
          <td>{l.situacao === "valendo" ? "Valendo" : l.situacao === "vencida" ? "Vencida" : `Revogada por ${l.revogado_por} em ${dataBR(l.revogado_em)}`}</td>
          <td>{l.situacao === "valendo" && <button type="button" className="ds-btn ds-sm ds-sec" onClick={async () => { if (await dialog.confirmar({ titulo: "Revogar esta liberação?", texto: "Não entram pedidos novos; os já feitos continuam como estão.", okLabel: "Revogar", perigo: true })) v3.enviar("/v3/liberacao/revogar", { id: l.id }); }}>Revogar</button>}</td>
        </tr>
      ))}</tbody>
    </table>
  );
}

// ───────── tela LIBERAÇÕES: lista, histórico e "ver como" ─────────
type VerComo = { total: number; publico: number; aMais: { cod: string; nome: string; compra: boolean }[]; aMenos: { cod: string; nome: string }[] };
export function TelaLiberacoes({ v3, grupos }: { v3: V3; grupos: GrupoModelo[] }) {
  const [todas, setTodas] = useState(false);
  const [tipo, setTipo] = useState<"rep" | "cliente">("rep");
  const [id, setId] = useState("");
  const [q, setQ] = useState("");
  const [achados, setAchados] = useState<{ id: string; nome: string }[]>([]);
  const [r, setR] = useState<VerComo | null>(null);
  const [vendo, setVendo] = useState(false);
  useEffect(() => { if (q.trim().length < 2) { setAchados([]); return; } const t = setTimeout(() => api.visClientesBuscar(q.trim()).then((x) => setAchados(x.clientes)).catch(() => setAchados([])), 250); return () => clearTimeout(t); }, [q]);
  const ver = async (alvo: string) => {
    setId(alvo); setR(null); if (!alvo) return; setVendo(true);
    try { const y = await api.catalogoV3(`/v3/ver-como?tipo=${tipo}&id=${encodeURIComponent(alvo)}`); if (y.ok) setR(await y.json()); else dialog.erro("Ver como", "Não foi possível montar o catálogo."); } finally { setVendo(false); }
  };
  const lista = (v3.d?.liberacoes || []).filter((l) => todas || l.situacao === "valendo");
  const nomeDe = (k: string) => grupos.find((g) => g.modelo === k)?.nome || "";
  return (
    <div style={{ flex: 1, minHeight: 0, overflow: "auto", padding: "14px 18px" }}>
      <p className="rj-nota" style={{ marginTop: 0 }}>Para liberar: na lista de um grupo (Normal, ED, KT, CL, PE), marque os modelos e clique em <b>Liberar para…</b> (ou abra o modelo e use as liberações especiais da ficha).</p>
      <label style={{ display: "inline-flex", gap: 6, alignItems: "center", textTransform: "none", letterSpacing: 0, fontSize: 13, marginBottom: 8 }}><input type="checkbox" checked={todas} onChange={(e) => setTodas(e.target.checked)} /> Mostrar também vencidas e revogadas (histórico)</label>
      <TabelaLiberacoes v3={v3} lista={lista} nomeDe={nomeDe} />
      <div className="ds-seclab" style={{ marginTop: 24 }}>Ver como outra pessoa</div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <select style={sel} value={tipo} aria-label="Tipo de pessoa" onChange={(e) => { setTipo(e.target.value as "rep" | "cliente"); setR(null); setId(""); }}><option value="rep">Representante</option><option value="cliente">Cliente</option></select>
        {tipo === "rep" ? <select style={sel} value={id} aria-label="Representante" onChange={(e) => ver(e.target.value)}><option value="">Escolha…</option>{v3.d?.representantes.map((x) => <option key={x.id} value={x.id}>{escrita(x.nome)}</option>)}</select>
          : <input style={{ ...sel, width: 260 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome ou CNPJ do cliente" />}
        {tipo === "cliente" && achados.map((c) => <button key={c.id} type="button" className="ds-btn ds-sm ds-sec" onClick={() => { setQ(""); ver(c.id); }}>{textoCliente({ ...c, cliente_nome: c.nome })}</button>)}
      </div>
      {vendo && <p className="rj-nota">Montando o catálogo dessa pessoa…</p>}
      {r && <div style={{ marginTop: 10, fontSize: 13.5 }}>
        <p>Vê <b>{r.total}</b> itens (o catálogo comum tem {r.publico}).</p>
        <p><b>A mais que o comum:</b> {r.aMais.length ? [...new Set(r.aMais.map((x) => comCodigo(x) + (x.compra ? "" : " (só ver)")))].join(" · ") : "nada"}</p>
        {r.aMenos.length > 0 && <p><b>A menos:</b> {[...new Set(r.aMenos.map(comCodigo))].join(" · ")}</p>}
      </div>}
    </div>
  );
}

// ───────── tela COLEÇÕES: nomes, o que há em cada uma, rascunho e publicação ─────────
export function TelaColecoes({ v3, grupos }: { v3: V3; grupos: GrupoModelo[] }) {
  const d = v3.d;
  const [nomes, setNomes] = useState<Record<string, string>>({});
  const [ed, setEd] = useState<ModeloED[]>([]);
  useEffect(() => { api.catalogoED().then((r) => setEd(r.itens)).catch(() => setEd([])); }, []);
  if (!d) return <div style={{ padding: 18 }}>{v3.erro || "Carregando…"}</div>;
  const cats = Object.keys(d.nomes) as Categoria[];
  const de = (m: string) => sitDe(d, m)?.categoria || "atual";
  const nomeDe = (k: string) => grupos.find((g) => g.modelo === k)?.nome || ed.find((x) => "ed" + x.modelo === k)?.nome || "";
  return (
    <div style={{ flex: 1, minHeight: 0, overflow: "auto", padding: "14px 18px" }}>
      <table className="ds-table" style={{ width: "100%", maxWidth: 860, background: "#fff" }}>
        <thead><tr><th>Coleção</th><th>Nome mostrado no catálogo</th><th>Modelos</th><th>Pronta entrega</th><th>Sob encomenda</th><th>Fora de linha</th></tr></thead>
        <tbody>{cats.map((k) => { const l = grupos.filter((g) => de(g.modelo) === k); const disp = l.map((g) => disponibilidade(refsDe(g))); return (
          <tr key={k}>
            <td><b>{k === "atual" ? "Atual" : k === "classico" ? "Clássicos" : "Edição Limitada"}</b></td>
            <td><input style={{ ...sel, width: "100%" }} aria-label={"Nome da coleção " + k} value={nomes[k] ?? d.nomes[k]} onChange={(e) => setNomes((n) => ({ ...n, [k]: e.target.value }))} /></td>
            <td>{l.length + (k === "atual" ? 0 : ed.filter((x) => de("ed" + x.modelo) === k).length)}</td>
            <td>{disp.filter((x) => x !== "Sob encomenda").length}</td>
            <td>{disp.filter((x) => x !== "Pronta entrega").length}</td>
            <td>{l.filter((g) => sitDe(d, g.modelo)?.linha === "fora_de_linha").length}</td>
          </tr>); })}</tbody>
      </table>
      <button type="button" className="ds-btn ds-pri" style={{ marginTop: 8 }} disabled={!Object.keys(nomes).length} onClick={async () => { if (await v3.enviar("/v3/nomes", nomes)) setNomes({}); }}>Salvar nomes</button>

      <div className="ds-seclab" style={{ marginTop: 24 }}>Próxima coleção (rascunho)</div>
      {!d.rascunho.length ? <p className="rj-nota">Nada preparado. Na lista de um grupo, marque os modelos, ligue <b>Preparar no rascunho</b> e escolha a coleção de destino.</p> : <>
        <table className="ds-table" style={{ width: "100%", maxWidth: 860, background: "#fff" }}>
          <thead><tr><th>Produto</th><th>Hoje</th><th>Depois de publicar</th></tr></thead>
          <tbody>{d.rascunho.map((x) => { const a = sitDe(d, x.chave); return (
            <tr key={x.chave}><td><b>{x.chave.toUpperCase()}</b> {nomeDe(x.chave)}</td>
              <td>{d.nomes[a?.categoria || "atual"]}{a?.linha === "fora_de_linha" ? " · fora de linha" : ""}</td>
              <td>{d.nomes[x.categoria]}{x.linha === "fora_de_linha" ? " · fora de linha" : ""}</td></tr>); })}</tbody>
        </table>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <button type="button" className="ds-btn ds-pri" onClick={async () => { if (await dialog.confirmar({ titulo: `Publicar ${d.rascunho.length} mudança(s)?`, texto: "O catálogo muda de uma vez. Dá para desfazer.", okLabel: "Publicar" })) v3.enviar("/v3/publicar", {}); }}>Publicar coleção</button>
          <button type="button" className="ds-btn ds-sec" onClick={async () => { if (await dialog.confirmar({ titulo: "Descartar o rascunho?", texto: "O catálogo não muda.", okLabel: "Descartar", perigo: true })) v3.enviar("/v3/rascunho/descartar", {}); }}>Descartar rascunho</button>
        </div>
      </>}
      {d.publicacoes.length > 0 && <>
        <div className="ds-seclab" style={{ marginTop: 24 }}>Publicações</div>
        {d.publicacoes.map((p) => <div key={p.id} style={{ fontSize: 13.5, padding: "3px 0" }}>{dataBR(p.em)} · {p.por} · {p.n} mudança(s){p.desfeita_em ? " · desfeita" : ""}</div>)}
        {d.publicacoes.some((p) => !p.desfeita_em) && <button type="button" className="ds-btn ds-sec" style={{ marginTop: 6 }} onClick={async () => { if (await dialog.confirmar({ titulo: "Desfazer a última publicação?", texto: "A coleção e a linha voltam como estavam antes dela. Mudanças feitas depois também voltam.", okLabel: "Desfazer", perigo: true })) v3.enviar("/v3/desfazer", {}); }}>Desfazer a última</button>}
      </>}

      <div className="ds-seclab" style={{ marginTop: 24 }}>Edição Limitada: em que coleção aparece</div>
      <table className="ds-table" style={{ width: "100%", maxWidth: 860, background: "#fff" }}>
        <thead><tr><th>Modelo</th><th>Nome</th><th>Códigos</th><th>Aparece em</th></tr></thead>
        <tbody>{!ed.length ? <tr><td colSpan={4}>Nenhum produto de Edição Limitada.</td></tr> : ed.map((x) => (
          <tr key={x.modelo}><td><b>ED {escrita(x.modelo)}</b></td><td>{escrita(x.nome)}</td><td>{x.refs.filter((r) => !codigoPai(r)).join(", ") || "Kit"}</td>
            <td><select style={sel} aria-label={"Coleção do ED " + x.modelo} value={de("ed" + x.modelo)} onChange={(e) => v3.enviar("/v3/situacao", { chaves: ["ed" + x.modelo], categoria: e.target.value })}>
              {cats.map((k) => <option key={k} value={k}>{k === "atual" ? "Edição Limitada (como hoje)" : d.nomes[k]}</option>)}</select></td></tr>
        ))}</tbody>
      </table>
    </div>
  );
}

// ───────── "Coleção e venda" na ficha do modelo ─────────
// refsGrupo: quando a ficha é de UM grupo (Normal, KT, CL...), as liberações especiais valem só para os códigos dele.
export function FichaColecao({ v3, g, refsGrupo, situacaoGrupo }: { v3: V3; g: GrupoModelo; refsGrupo?: string[]; situacaoGrupo?: { atual: string; salvar: (l: "em_linha" | "fora_de_linha" | "futuro") => void } }) {
  const d = v3.d;
  const [lib, setLib] = useState<{ alvo: "modelo" | "codigo"; chave: string; nome: string } | null>(null);
  if (!d) return <div>{v3.erro || "Carregando…"}</div>;
  const m = sitDe(d, g.modelo);
  const refs = refsGrupo || refsDe(g);
  const doGrupo = !!refsGrupo;
  return (<>
    <div className="ds-seclab">{doGrupo ? "Vitrine, linha e disponibilidade" : "Coleção e venda"}</div>
    <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginBottom: 14 }}>
      <label style={rot}>{doGrupo ? "Seção da vitrine (modelo inteiro)" : "Coleção"}
        <select style={{ ...sel, minWidth: 180 }} value={m?.categoria || "atual"} onChange={(e) => v3.enviar("/v3/situacao", { chaves: [g.modelo], categoria: e.target.value })}>
          {(Object.keys(d.nomes) as Categoria[]).map((k) => <option key={k} value={k}>{d.nomes[k]}</option>)}</select></label>
      {situacaoGrupo
        ? <label style={rot} title="Em linha: segue vendendo e pode repor. Fora de linha: vende só o estoque (selo Últimas unidades), sem reposição. Futuro lançamento: não aparece em nenhum catálogo até virar Em linha.">Situação comercial (só neste grupo)
            <select style={{ ...sel, minWidth: 200 }} value={situacaoGrupo.atual} onChange={(e) => situacaoGrupo.salvar(e.target.value as "em_linha")}>
              <option value="em_linha">Em linha</option><option value="fora_de_linha">Fora de linha</option><option value="futuro">Futuro lançamento</option></select></label>
        : <label style={rot} title="Fora de linha: vende só o estoque e some do catálogo quando zerar. Não produz nem repõe sem autorização.">Linha (modelo inteiro)
        <select style={{ ...sel, minWidth: 180 }} value={m?.linha || "em_linha"} onChange={(e) => v3.enviar("/v3/situacao", { chaves: [g.modelo], linha: e.target.value })}>
          <option value="em_linha">Em linha</option><option value="fora_de_linha">Fora de linha</option></select></label>}
      <div style={rot}>Disponibilidade (vem do código)<span style={{ fontSize: 14, color: "#1f2937", height: 30, display: "flex", alignItems: "center" }}>{disponibilidade(refs)}</span></div>
    </div>
    {(situacaoGrupo ? situacaoGrupo.atual : m?.linha) === "fora_de_linha" && <p style={{ margin: "0 0 12px", fontSize: 13, color: "#475569" }}>Fora de linha: vende só o que está em estoque e sai do catálogo quando zerar. Não produz nem repõe. Produção especial só com autorização (liberação "Ver e comprar").</p>}
    <table className="gc-sub" style={{ background: "#fff", maxWidth: 640 }}>
      <thead><tr><th>Código</th><th>Disponibilidade</th><th>Linha deste código</th><th /></tr></thead>
      <tbody>{refs.filter((r) => !codigoPai(r)).map((r) => (
        <tr key={r}><td><b>{r}</b></td><td>{disponibilidade([r])}</td>
          <td><select style={{ ...sel, height: 28 }} aria-label={"Linha do código " + r} value={sitDe(d, r)?.linha || "segue"} onChange={(e) => v3.enviar("/v3/situacao", { chaves: [r], linha: e.target.value })}>
            <option value="segue">Igual ao modelo</option><option value="em_linha">Em linha</option><option value="fora_de_linha">Fora de linha</option><option value="futuro">Futuro lançamento</option></select></td>
          <td><button type="button" className="ds-btn ds-sm ds-sec" onClick={() => setLib({ alvo: "codigo", chave: r, nome: r })}>Liberar só este</button></td></tr>
      ))}</tbody>
    </table>
    <div className="ds-seclab" style={{ marginTop: 18 }}>{doGrupo ? "Liberações especiais só deste grupo" : "Liberações especiais deste modelo"}</div>
    <button type="button" className="ds-btn ds-pri" style={{ marginBottom: 8 }} onClick={() => setLib(doGrupo ? { alvo: "codigo", chave: "", nome: "" } : { alvo: "modelo", chave: g.modelo, nome: g.nome })}>Nova liberação</button>
    <TabelaLiberacoes v3={v3} lista={liberacoesDoItem(d, doGrupo ? refs : [g.modelo, ...refs]).filter((l) => l.situacao === "valendo")} />
    {lib && <JanelaLiberar v3={v3} alvo={lib.alvo} itens={doGrupo && !lib.chave ? refs.filter((r) => !codigoPai(r)).map((r) => ({ chave: r, nome: r })) : [{ chave: lib.chave, nome: lib.nome }]} onFechar={() => setLib(null)} onFeito={() => setLib(null)} />}
  </>);
}

// ───────── Configurações: chave da regra nova e comparativo "quem vê o quê" ─────────
type Comp = { ligada: boolean; foraDeLinha: string[]; linhas: { quem: string; pessoas: string[]; muda: string; itens: string[] }[] };
export function ConfigRegra({ v3 }: { v3: V3 }) {
  const [c, setC] = useState<Comp | null>(null);
  useEffect(() => { api.catalogoV3("/v3/comparativo").then((r) => (r.ok ? r.json() : null)).then(setC).catch(() => setC(null)); }, [v3.d]);
  const d = v3.d;
  if (!d) return null;
  return (<>
    <p className="rj-nota" style={{ marginTop: 0 }}>Regra de quem vê: <b>{d.ligada ? "NOVA (ligada)" : "a de sempre (a nova está desligada)"}</b>. Antes de ligar, marque em Acessos quem pode ver tudo, alterar, publicar e liberar.</p>
    <table className="ds-table" style={{ width: "100%", maxWidth: 960, background: "#fff" }}>
      <thead><tr><th>Quem</th><th>O que muda ao ligar</th><th>Pessoas</th><th>Produtos</th></tr></thead>
      <tbody>{c?.linhas?.map((l) => <tr key={l.quem}><td><b>{l.quem}</b></td><td>{l.muda}</td><td>{l.pessoas.join(", ") || "—"}</td><td>{l.itens.length ? l.itens.slice(0, 20).join(", ").toUpperCase() + (l.itens.length > 20 ? ` e mais ${l.itens.length - 20}` : "") : "—"}</td></tr>)}</tbody>
    </table>
    <button type="button" className={"ds-btn " + (d.ligada ? "ds-sec" : "ds-pri")} style={{ marginTop: 8 }} onClick={async () => { if (await dialog.confirmar({ titulo: d.ligada ? "Voltar à regra antiga?" : "Ligar a regra nova?", texto: d.ligada ? "Tudo volta a funcionar como antes." : "Confira a tabela: é o que muda. Dá para desligar quando quiser.", okLabel: d.ligada ? "Voltar" : "Ligar" })) v3.enviar("/regra-nova", { ligada: !d.ligada }); }}>{d.ligada ? "Voltar à regra antiga" : "Ligar a regra nova"}</button>
  </>);
}
