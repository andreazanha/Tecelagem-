import { escrita } from "../../../src/escrita";
import { Fragment, useEffect, useMemo, useState } from "react";;
import { api, type UnidadePE } from "../api";
import { podeFuncao, getUser } from "../auth";import { dialog } from "../ds/dialog";


// Data amigável da última sincronização + "há quanto tempo".
function syncInfo(em: string | null, minutos: number | null) {
  if (!em) return { txt: "nunca sincronizou", cor: "#b91c1c" };
  const quando = new Date(em.replace(" ", "T") + (em.includes("Z") ? "" : "Z"));
  const rel = minutos == null ? "" : minutos < 1 ? "agora mesmo" : minutos < 60 ? `há ${minutos} min` : minutos < 1440 ? `há ${Math.round(minutos / 60)} h` : `há ${Math.round(minutos / 1440)} dia(s)`;
  const cor = minutos == null ? "#64748b" : minutos <= 10 ? "#15803d" : minutos <= 30 ? "#b45309" : "#b91c1c";
  return { txt: `${rel} · ${quando.toLocaleString("pt-BR").slice(0, 17)}`, cor };
}

// Cor estável do avatar do modelo (a partir do nome).
function corModelo(nome: string) {
  const cores = ["#4338ca", "#be185d", "#0f766e", "#b45309", "#7c3aed", "#0369a1", "#15803d", "#9f1239"];
  let h = 0; for (let i = 0; i < nome.length; i++) h = (h * 31 + nome.charCodeAt(i)) >>> 0;
  return cores[h % cores.length];
}
const iniciais = (nome: string) => nome.replace(/^Kit\s+/i, "").trim().split(/\s+/).slice(0, 2).map((p) => p[0] || "").join("").toUpperCase() || "?";

// Recalcula necessidade/status local depois de editar mínimo/ideal (mesma regra do backend).
function recalc(u: UnidadePE, minimo: number, ideal: number): UnidadePE {
  const alvo = ideal > 0 ? ideal : minimo;
  const emFlight = (u.op_qtd || 0) + (u.em_producao || 0);
  const necessidade = (minimo > 0 && u.disponivel < minimo) ? Math.max(0, alvo - u.disponivel - emFlight) : 0;
  const falta = Math.max(0, minimo - u.disponivel);
  let status: UnidadePE["status"];
  if (u.disponivel <= 0) status = u.reservado > 0 ? "zerado_pedido" : "zerado";
  else if (minimo > 0 && u.disponivel < minimo) status = "abaixo";
  else status = "ok";
  return { ...u, minimo, ideal, necessidade, falta, status };
}

// Campinho numérico que salva ao sair/Enter (só se mudou).
function NumEdit({ valor, onSalvar, destaque }: { valor: number; onSalvar: (n: number) => void; destaque?: boolean }) {
  const [v, setV] = useState(String(valor || ""));
  useEffect(() => { setV(String(valor || "")); }, [valor]);
  const commit = () => { const n = Math.max(0, Math.round(Number(v) || 0)); if (n !== (valor || 0)) onSalvar(n); };
  return (
    <input value={v} inputMode="numeric" onChange={(e) => setV(e.target.value.replace(/[^\d]/g, ""))} onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
      style={{ width: 54, padding: "4px 6px", textAlign: "center", border: "1px solid " + (destaque ? "var(--ds-red)" : "var(--ds-line)"), borderRadius: 6, fontSize: 13, fontWeight: 600, background: "#fff", color: "inherit" }} />
  );
}

export function EstoqueReposicao() {
  const [unidades, setUnidades] = useState<UnidadePE[]>([]);
  const [sync, setSync] = useState<{ em: string | null; minutos: number | null; desatualizado: boolean } | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [busca, setBusca] = useState("");
  const [soAbaixo, setSoAbaixo] = useState(false);
  const [aberto, setAberto] = useState<Set<string>>(new Set());
  const [limite, setLimite] = useState(50);
  const [lote, setLote] = useState<{ u: UnidadePE; qtd: number }[] | null>(null); // sugestão em revisão
  const [futuroN, setFuturoN] = useState(0);
  const [aprovando, setAprovando] = useState(false);
  const [msgA, setMsgA] = useState("");
  const podeAprovar = podeFuncao(getUser(), "estoque.aprovar_reposicao");
  const podeMin = podeFuncao(getUser(), "reposicao.minimos");   // editar mínimo e ideal
  const podeSug = podeFuncao(getUser(), "reposicao.sugestao");  // gerar sugestão de reposição

  function carregar() {
    setCarregando(true);
    api.estoqueReposicao().then((r) => { setUnidades(r.unidades); setSync(r.sync); setLimite(r.limite || 50); }).catch(() => setUnidades([])).finally(() => setCarregando(false));
  }
  useEffect(carregar, []);

  async function salvar(u: UnidadePE, campo: "minimo" | "ideal", valor: number) {
    const novoMin = campo === "minimo" ? valor : u.minimo;
    const novoIdeal = campo === "ideal" ? valor : u.ideal;
    setUnidades((xs) => xs.map((x) => (x.ref === u.ref && x.cor === u.cor) ? recalc(x, novoMin, novoIdeal) : x)); // otimista
    try { await api.estoqueMinIdeal(u.ref, u.cor, { [campo]: valor }); }
    catch { dialog.alerta("Não consegui salvar o valor. Confira a conexão."); carregar(); }
  }

  // Gera a sugestão CONSOLIDADA: todos os SKUs que precisam repor, priorizando os mais críticos,
  // enchendo até o LIMITE de peças por ordem. O que passar do limite vira "necessidade futura".
  const rankS: Record<UnidadePE["status"], number> = { zerado_pedido: 0, zerado: 1, abaixo: 2, ok: 3 };
  function gerarSugestao() {
    const crit = unidades.filter((u) => u.necessidade > 0)
      .sort((a, b) => rankS[a.status] - rankS[b.status] || b.falta - a.falta || b.necessidade - a.necessidade);
    const novo: { u: UnidadePE; qtd: number }[] = []; let acc = 0, fut = 0;
    for (const u of crit) {
      let q = u.necessidade;
      if (limite > 0) { if (acc >= limite) { fut += u.necessidade; continue; } if (acc + q > limite) q = limite - acc; }
      if (q > 0) { novo.push({ u, qtd: q }); acc += q; }
      fut += (u.necessidade - q);
    }
    setFuturoN(fut); setLote(novo); setMsgA("");
  }
  async function salvarLimite(n: number) { setLimite(n); try { await api.reposicaoLimiteSalvar(n); } catch { /* ok */ } }
  async function aprovar() {
    if (!lote) return;
    const itens = lote.filter((x) => x.qtd > 0).map((x) => ({ ref: x.u.ref, cor: x.u.cor, tipo: x.u.tipo, modelo: x.u.modelo, qtd: x.qtd }));
    const total = itens.reduce((s, x) => s + x.qtd, 0);
    if (!itens.length) { setMsgA("Nenhum item com quantidade."); return; }
    if (!(await dialog.confirmarTexto(`Aprovar a reposição e gerar as ordens de produção?\n\n${itens.length} item(ns) · ${total} peça(s).\n\nAs ordens entram na esteira BLOQUEADAS — o PCP libera pra produzir.`))) return;
    setAprovando(true); setMsgA("");
    try {
      const r = await api.reposicaoAprovar(itens);
      if (r.error === "dados_desatualizados" || r.error === "sem_sincronizacao") { setMsgA("❌ Estoque desatualizado — espere a próxima sincronização do Syntech e tente de novo."); setAprovando(false); return; }
      if (!r.ok) { setMsgA("❌ Não consegui aprovar: " + (r.error || "erro")); setAprovando(false); return; }
      setMsgA(`✓ ${r.criadas} ordem(ns) criada(s) (${r.total_pecas} peças)${r.puladas ? ` · ${r.puladas} já tinham OP aberta` : ""}. Entraram na esteira (bloqueadas pro PCP liberar).`);
      setLote(null); carregar();
    } catch { setMsgA("❌ Erro ao aprovar. Confira a conexão."); } finally { setAprovando(false); }
  }

  const termo = busca.trim().toLowerCase();
  const abaixoDe = (u: UnidadePE) => u.necessidade > 0 || (u.minimo > 0 && u.disponivel < u.minimo);
  const filtradas = useMemo(() => unidades.filter((u) => {
    if (soAbaixo && !abaixoDe(u)) return false;
    if (!termo) return true;
    return [u.modelo, u.ref, u.cor].some((x) => String(x || "").toLowerCase().includes(termo));
  }), [unidades, termo, soAbaixo]);

  const modelos = useMemo(() => {
    const map = new Map<string, UnidadePE[]>();
    for (const u of filtradas) { const a = map.get(u.modelo) || []; a.push(u); map.set(u.modelo, a); }
    const arr = [...map.entries()].map(([modelo, cores]) => ({
      modelo, ref: cores[0]?.ref || "",
      cores: cores.slice().sort((a, b) => (b.necessidade - a.necessidade) || a.cor.localeCompare(b.cor, "pt-BR")),
      precisam: cores.filter((c) => c.necessidade > 0).length,
      totalNec: cores.reduce((s, c) => s + c.necessidade, 0),
      totalDisp: cores.reduce((s, c) => s + c.disponivel, 0),
    }));
    arr.sort((a, b) => (b.totalNec - a.totalNec) || a.modelo.localeCompare(b.modelo, "pt-BR"));
    return arr;
  }, [filtradas]);

  const modelosRepor = modelos.filter((m) => m.precisam > 0).length;
  const pecasRepor = modelos.reduce((s, m) => s + m.totalNec, 0);
  const s = sync ? syncInfo(sync.em, sync.minutos) : null;

  const COLS = "minmax(260px,2.4fr) 80px 80px 90px 90px 90px 90px 80px";
  const totSug = lote ? lote.reduce((t, x) => t + x.qtd, 0) : 0;
  const SUGCOLS = "minmax(200px,2fr) minmax(120px,1.2fr) 80px 80px 80px 110px";

  return (
    <>
      <div className="ds-pagehd">
        <div><div className="ds-crumb">Estoque › Reposição</div><h1 className="ds-title">Necessidade e mínimos</h1></div>
        <span className="ds-sp" />
        {podeSug && pecasRepor > 0 && !lote && <button className="ds-btn ds-pri" onClick={gerarSugestao}>Gerar sugestão de reposição</button>}
        <button className="ds-btn ds-sm ds-sec" onClick={carregar}>Atualizar</button>
      </div>

      {s && (
        <div className="ds-syncbar">
          <span className="ds-sdot" style={{ background: s.cor }} />
          <span><b>Saldo do Syntech</b> <span className="ds-sk">· última sincronização <b style={{ color: s.cor }}>{s.txt}</b></span></span>
          {sync?.desatualizado && <span className="ds-badge ds-paus">Dados podem estar desatualizados</span>}
        </div>
      )}

      <div className="ds-toolbar" style={{ alignItems: "center" }}>
        <div className="ds-search ds-grow"><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por modelo, referência, cor ou SKU…" style={{ paddingLeft: 14, width: "100%" }} /></div>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer", userSelect: "none" }}>
          <button type="button" className={"ds-chk" + (soAbaixo ? " ds-on" : "")} onClick={() => setSoAbaixo(!soAbaixo)} aria-label="Só abaixo do mínimo" />
          Só abaixo do mínimo
        </label>
        <span className="ds-muted" style={{ fontSize: 12.5 }}>{modelos.length} modelo(s) · <b style={{ color: modelosRepor ? "var(--ds-red)" : "var(--ds-green)" }}>{modelosRepor}</b> precisam repor · <b>{pecasRepor}</b> peça(s) a produzir</span>
      </div>

      {lote && (
        <div className="ds-sec-box">
          <div className="ds-sec-h">
            <span className="ds-name">Sugestão de reposição</span>
            <span className="ds-count">
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>Máx. por ordem:
                <input value={String(limite)} inputMode="numeric"
                  onChange={(e) => setLimite(Math.max(0, Math.round(Number(e.target.value.replace(/[^\d]/g, "")) || 0)))}
                  onBlur={(e) => salvarLimite(Math.max(0, Math.round(Number(e.target.value.replace(/[^\d]/g, "")) || 0)))}
                  style={{ width: 58, height: 26, textAlign: "center", border: "1px solid var(--ds-line)", borderRadius: 4, fontSize: 13 }} /> peças
              </label>
              <button className="ds-btn ds-sm ds-sec" onClick={gerarSugestao}>Recalcular</button>
              <button className="ds-btn ds-sm ds-sec" onClick={() => { setLote(null); setMsgA(""); }}>Fechar</button>
            </span>
          </div>
          {lote.length === 0 ? <div className="ds-muted" style={{ padding: 18 }}>Nada a repor dentro do limite.</div> : (
            <>
              <div className="ds-colh ds-dt-row ds-h" style={{ gridTemplateColumns: SUGCOLS }}><span>Modelo</span><span>Cor</span><span className="ds-r">Disp.</span><span className="ds-r">Mín.</span><span className="ds-r">Ideal</span><span className="ds-r">Produzir</span></div>
              {lote.map((x, i) => (
                <div key={x.u.ref + "|" + x.u.cor} className={"ds-row ds-dt-row ds-b" + (i % 2 ? " ds-alt" : "")} style={{ gridTemplateColumns: SUGCOLS, height: 44 }}>
                  <span><b>{escrita(x.u.modelo)}</b></span><span>{escrita(x.u.cor)}</span>
                  <span className="ds-r ds-num">{x.u.disponivel}</span><span className="ds-r ds-num">{x.u.minimo}</span><span className="ds-r ds-num">{x.u.ideal || "—"}</span>
                  <span className="ds-r"><NumEdit valor={x.qtd} destaque onSalvar={(n) => setLote((l) => l && l.map((y, j) => j === i ? { ...y, qtd: n } : y))} /></span>
                </div>
              ))}
              <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", padding: "10px 14px", borderTop: "1px solid var(--ds-line)" }}>
                <b>Este lote: {totSug} peça(s) · {lote.filter((x) => x.qtd > 0).length} item(ns)</b>
                {futuroN > 0 && <span className="ds-badge ds-paus">+{futuroN} ficam para a próxima ordem</span>}
                <span className="ds-sp" style={{ flex: 1 }} />
                {podeAprovar
                  ? <button className="ds-btn ds-pri" disabled={aprovando || !!sync?.desatualizado} onClick={aprovar}>{aprovando ? "Aprovando…" : `Aprovar e produzir (${totSug})`}</button>
                  : <span className="ds-muted" style={{ fontSize: 12.5 }}>Só quem tem permissão de aprovar reposição.</span>}
              </div>
              {!!sync?.desatualizado && podeAprovar && <div style={{ fontSize: 12, color: "var(--ds-red)", padding: "0 14px 10px" }}>Estoque desatualizado — a aprovação fica travada até a próxima sincronização do Syntech.</div>}
              {msgA && <div style={{ fontSize: 13, fontWeight: 600, padding: "0 14px 10px", color: msgA[0] === "✓" ? "var(--ds-green)" : "var(--ds-red)" }}>{msgA}</div>}
            </>
          )}
        </div>
      )}

      <div className="ds-table">
        <div className="ds-colh ds-dt-row ds-h" style={{ gridTemplateColumns: COLS }}>
          <span>Modelo / cor</span><span className="ds-r">Físico</span><span className="ds-r">Reserv.</span><span className="ds-r">Dispon.</span>
          <span className="ds-r">Em repos.</span><span className="ds-r">Mínimo</span><span className="ds-r">Ideal</span><span className="ds-r">Repor</span>
        </div>
        {carregando ? <div className="ds-muted" style={{ padding: 18 }}>Carregando estoque…</div>
          : modelos.length === 0 ? <div className="ds-muted" style={{ padding: 18 }}>{soAbaixo ? "Nenhum modelo abaixo do mínimo." : "Nada encontrado."}</div>
          : modelos.map((m, mi) => {
            const exp = aberto.has(m.modelo);
            return (
              <Fragment key={m.modelo}>
                <div className={"ds-row ds-dt-row ds-b" + (m.precisam > 0 ? " ds-late" : mi % 2 ? " ds-alt" : "")} style={{ gridTemplateColumns: COLS, cursor: "pointer" }}
                  onClick={() => setAberto((a) => { const n = new Set(a); n.has(m.modelo) ? n.delete(m.modelo) : n.add(m.modelo); return n; })}>
                  <span style={{ gap: 8 }}><span>{exp ? "▾" : "▸"}</span><b>{escrita(m.modelo)}</b><span className="ds-muted" style={{ border: 0, padding: 0, fontSize: 12 }}>{m.ref} · {m.cores.length} cor(es)</span></span>
                  <span /><span /><span className="ds-r ds-num"><b>{m.totalDisp}</b></span><span /><span /><span />
                  <span className="ds-r">{m.precisam > 0 ? <span className="ds-badge ds-paus">repor {m.totalNec}</span> : <span className="ds-badge ds-prod">ok</span>}</span>
                </div>
                {exp && m.cores.map((u) => {
                  const emRepos = (u.op_qtd || 0) + (u.em_producao || 0);
                  const critico = u.status === "zerado" || u.status === "zerado_pedido";
                  const abaixo = u.status === "abaixo";
                  return (
                    <div key={u.ref + "|" + u.cor} className="ds-row ds-dt-row ds-b" style={{ gridTemplateColumns: COLS, height: 44, background: "var(--ds-zebra)" }}>
                      <span style={{ paddingLeft: 32 }}>{escrita(u.cor) || "—"}{u.limitante ? <span className="ds-muted" style={{ fontSize: 11, marginLeft: 6 }}>trava: {u.limitante}</span> : null}</span>
                      <span className="ds-r ds-num">{u.saldo}</span>
                      <span className="ds-r ds-num">{u.reservado || "—"}</span>
                      <span className="ds-r ds-num" style={{ fontWeight: 700, color: critico ? "var(--ds-red)" : abaixo ? "var(--ds-orange)" : "var(--ds-green)" }}>{u.disponivel}</span>
                      <span className="ds-r ds-num">{emRepos ? emRepos : "—"}</span>
                      <span className="ds-r">{podeMin ? <NumEdit valor={u.minimo} destaque={abaixo || critico} onSalvar={(n) => salvar(u, "minimo", n)} /> : <span className="ds-num">{u.minimo || "—"}</span>}</span>
                      <span className="ds-r">{podeMin ? <NumEdit valor={u.ideal} onSalvar={(n) => salvar(u, "ideal", n)} /> : <span className="ds-num">{u.ideal || "—"}</span>}</span>
                      <span className="ds-r ds-num" style={{ fontWeight: 700, color: u.necessidade > 0 ? "var(--ds-red)" : "var(--ds-muted)" }}>{u.necessidade > 0 ? u.necessidade : "—"}</span>
                    </div>
                  );
                })}
              </Fragment>
            );
          })}
      </div>
      <div className="ds-muted" style={{ fontSize: 12.5, marginTop: 10 }}>Disponível = físico − reservado · Repor = ideal − disponível − já em reposição (dispara quando o disponível fica abaixo do mínimo).</div>
    </>
  );
}
