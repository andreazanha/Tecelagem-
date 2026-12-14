// Precisa Produzir (Pronta Entrega) — fila automática do que falta (o que e quanto produzir).
// A ORDEM DE PRODUÇÃO é criada no Syntech; quando criada lá, aparece em "Em produção no Syntech"
// (coluna PRODUCAO lida pela ponte). Aqui a gente só mostra a necessidade. Edição Limitada fica fora.
import { escrita } from "../../../src/escrita";
import { useEffect, useMemo, useState } from "react";
import { api, type UnidadePE, type NecessidadeResumo, type OpAberta } from "../api";
import { abrirPdf } from "../romaneiosUtil";
import { getUser, podeFuncao } from "../auth";import { dialog } from "../ds/dialog";


const STATUS: Record<UnidadePE["status"], { txt: string; cor: string; bg: string }> = {
  zerado_pedido: { txt: "⛔ Zerado — tem pedido", cor: "#991b1b", bg: "#fef2f2" },
  zerado: { txt: "⚠️ Zerado", cor: "#b45309", bg: "#fffbeb" },
  abaixo: { txt: "🔸 Abaixo do mínimo", cor: "#92400e", bg: "#fffbeb" },
  ok: { txt: "✓ OK", cor: "#166534", bg: "transparent" },
};
const ERRO_OP: Record<string, string> = {
  op_ja_aberta: "Já existe uma OP aberta pra esse produto+cor+tamanho.",
  op_ja_em_producao: "A produção já começou — cancele pela esteira (Tecelagem/Corte/Revisão).",
  qtd_invalida: "Quantidade inválida.",
  ref_cor_obrigatorios: "Escolha o produto e a cor.",
};
const tipoBadge = (tipo: string) => (
  <span style={{ fontSize: 10, marginLeft: 6, background: tipo === "kit" ? "#eef2ff" : "#ecfeff", color: tipo === "kit" ? "#3730a3" : "#0e7490", borderRadius: 5, padding: "1px 5px", fontWeight: 600 }}>{tipo === "kit" ? "🧩 kit" : "avulso"}</span>
);

export function ProducaoNecessidade() {
  const [unidades, setUnidades] = useState<UnidadePE[] | null>(null);
  const [ops, setOps] = useState<OpAberta[]>([]);
  const [prodErp, setProdErp] = useState<UnidadePE[]>([]);
  const [resumo, setResumo] = useState<NecessidadeResumo | null>(null);
  const [erro, setErro] = useState("");
  const [todos, setTodos] = useState(false);
  const [busca, setBusca] = useState("");
  const [minEdit, setMinEdit] = useState<Record<string, string>>({});
  const [ocupado, setOcupado] = useState("");

  function carregar() {
    setUnidades(null); setErro("");
    api.producaoNecessidade(todos).then((r) => { setUnidades(r.unidades); setOps(r.ops || []); setProdErp(r.producao_erp || []); setResumo(r.resumo); }).catch((e) => setErro((e as Error).message));
  }
  useEffect(() => { carregar(); /* eslint-disable-next-line */ }, [todos]);

  const fila = useMemo(() => {
    const b = busca.trim().toLowerCase();
    return (unidades || []).filter((u) => u.status !== "ok").filter((u) => !b || u.modelo.toLowerCase().includes(b) || u.cor.toLowerCase().includes(b) || u.ref.toLowerCase().includes(b));
  }, [unidades, busca]);
  const okList = useMemo(() => (unidades || []).filter((u) => u.status === "ok"), [unidades]);
  const emProducao = useMemo(() => {
    const b = busca.trim().toLowerCase();
    return ops.filter((o) => !b || o.modelo.toLowerCase().includes(b) || o.cor.toLowerCase().includes(b) || o.ref.toLowerCase().includes(b));
  }, [ops, busca]);
  const emProducaoErp = useMemo(() => {
    const b = busca.trim().toLowerCase();
    return prodErp.filter((u) => !b || u.modelo.toLowerCase().includes(b) || u.cor.toLowerCase().includes(b) || u.ref.toLowerCase().includes(b));
  }, [prodErp, busca]);

  async function salvarMin(u: UnidadePE, valor: string) {
    const k = u.ref + "|" + u.cor.toLowerCase();
    const n = Math.max(0, Math.round(Number(valor) || 0));
    if (n === u.minimo) { setMinEdit((m) => { const c = { ...m }; delete c[k]; return c; }); return; }
    setOcupado(k);
    try { await api.estoqueMinSalvar(u.ref, u.cor, n); setMinEdit((m) => { const c = { ...m }; delete c[k]; return c; }); carregar(); }
    catch (e) { setErro((e as Error).message); } finally { setOcupado(""); }
  }

  async function imprimirOp(o: OpAberta) {
    setOcupado("op:" + o.id); setErro("");
    try {
      const r = await api.gerarPdfs(o.pedido_id);
      const arq = (r.arquivos || []).find((a) => a.tipo === "pronta-entrega") || (r.arquivos || [])[0];
      if (arq) await abrirPdf(arq.url, `${arq.tipo}-${o.numero || o.pedido_id}.pdf`); else setErro("PDF não gerado.");
    } catch (e) { setErro((e as Error).message); }
    finally { setOcupado(""); }
  }

  async function cancelarOp(o: OpAberta) {
    if (!(await dialog.confirmarTexto(`Cancelar a OP ${o.numero || ""} de "${o.modelo}" (${o.cor}${o.tamanho ? " " + o.tamanho : ""})?\nSó dá pra cancelar se a produção ainda não começou.`))) return;
    setOcupado("op:" + o.id); setErro("");
    try { await api.producaoOpCancelar(o.id); carregar(); }
    catch (e) { setErro(ERRO_OP[(e as Error).message] || (e as Error).message); }
    finally { setOcupado(""); }
  }

  async function excluirOp(o: OpAberta) {
    if (!(await dialog.confirmarTexto(`EXCLUIR de vez a OP ${o.numero || ""} de "${o.modelo}" (${o.cor}${o.tamanho ? " " + o.tamanho : ""})?\n\nIsso APAGA o pedido, os itens e os cards — mesmo que a produção já tenha começado. Use pra limpar OPs de teste. Não dá pra desfazer.`))) return;
    setOcupado("op:" + o.id); setErro("");
    try { await api.producaoOpExcluir(o.id); carregar(); }
    catch (e) { setErro((e as Error).message); }
    finally { setOcupado(""); }
  }

  const FILA = "50px 190px minmax(220px,2fr) minmax(110px,1fr) 90px 90px 80px minmax(140px,1.2fr)";
  const OPC = "100px minmax(220px,2fr) minmax(110px,1fr) 80px 100px 150px 290px";
  const ERPC = "minmax(220px,2fr) minmax(110px,1fr) 100px 90px 110px";
  const OKC = "minmax(220px,2fr) minmax(110px,1fr) 100px 100px";
  const podeMin = podeFuncao(getUser(), "reposicao.minimos"), podeOp = podeFuncao(getUser(), "reposicao.nova");
  const inpMin = (u: UnidadePE, k: string) => !podeMin ? <span className="ds-num">{u.minimo || "—"}</span> : (
    <input value={minEdit[k] ?? String(u.minimo || "")} onChange={(e) => setMinEdit((m) => ({ ...m, [k]: e.target.value.replace(/[^\d]/g, "") }))}
      onBlur={(e) => salvarMin(u, e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
      disabled={ocupado === k} inputMode="numeric" placeholder="—"
      style={{ width: 56, height: 28, padding: "0 6px", textAlign: "right", fontSize: 13, border: "1px solid var(--ds-line)", borderRadius: 4, background: "#fff" }} />
  );
  const tipo = (t: string) => <span className={"ds-badge " + (t === "kit" ? "ds-tec" : "ds-lib")} style={{ marginLeft: 8, padding: "1px 8px", fontSize: 11 }}>{t === "kit" ? "kit" : "avulso"}</span>;
  const Kpi = ({ nome, valor, cor }: { nome: string; valor: number; cor?: string }) => (
    <div className="ds-kpi"><div><div className="ds-kl">{escrita(nome)}</div><div className="ds-kn" style={cor ? { color: cor } : undefined}>{valor}</div></div></div>
  );

  return (
    <>
      <div className="ds-pagehd">
        <div><div className="ds-crumb">Estoque › Reposição</div><h1 className="ds-title">Precisa produzir</h1></div>
        <span className="ds-sp" />
        <button className="ds-btn ds-sm ds-sec" onClick={carregar}>Atualizar</button>
      </div>
      <div className="ds-muted" style={{ fontSize: 12.5, margin: "-6px 0 12px" }}>Pronta entrega · kit montado + avulsos, por cor. Disponível = saldo real − reservado. A OP é criada no Syntech.</div>

      {resumo && (
        <div className="ds-kpis" style={{ gridTemplateColumns: "repeat(5,1fr)" }}>
          <Kpi nome="Zerado com pedido" valor={resumo.zerado_pedido} cor={resumo.zerado_pedido > 0 ? "var(--ds-red)" : undefined} />
          <Kpi nome="Zerado" valor={resumo.zerado} />
          <Kpi nome="Abaixo do mínimo" valor={resumo.abaixo} />
          <Kpi nome="Em produção (nossa OP)" valor={resumo.em_producao} />
          <Kpi nome="Em produção (Syntech)" valor={resumo.em_producao_erp} />
        </div>
      )}

      <div className="ds-toolbar" style={{ alignItems: "center" }}>
        <div className="ds-search ds-grow"><input value={busca} placeholder="Filtrar por modelo ou cor…" style={{ paddingLeft: 14, width: "100%" }} onChange={(e) => setBusca(e.target.value)} /></div>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer", userSelect: "none" }}>
          <button type="button" className={"ds-chk" + (todos ? " ds-on" : "")} onClick={() => setTodos(!todos)} aria-label="Ver tudo" /> Ver tudo (inclui OK)
        </label>
      </div>

      {erro && <div className="ds-muted" style={{ color: "var(--ds-red)", marginBottom: 12 }}>{erro}</div>}
      {unidades == null && !erro && <div className="ds-muted" style={{ padding: 12 }}>Carregando…</div>}

      {unidades != null && (<>
        <div className="ds-seclab">Fila de produção · {fila.length} na fila (mais crítico primeiro)</div>
        <div className="ds-table" style={{ marginBottom: 16 }}>
          <div className="ds-colh ds-dt-row ds-h" style={{ gridTemplateColumns: FILA }}><span>#</span><span>Situação</span><span>Modelo</span><span>Cor</span><span className="ds-r">Disp.</span><span className="ds-r">Mín.</span><span className="ds-r">Falta</span><span>O que falta</span></div>
          {fila.length === 0 ? <div className="ds-muted" style={{ padding: 18 }}>Nada na fila — tudo acima do mínimo (ou já em produção).</div> : fila.map((u, i) => {
            const k = u.ref + "|" + u.cor.toLowerCase();
            const st = STATUS[u.status];
            return (
              <div key={k} className={"ds-row ds-dt-row ds-b" + (u.status === "zerado_pedido" ? " ds-late" : u.status === "ok" ? "" : " ds-urg") + (i % 2 ? " ds-alt" : "")} style={{ gridTemplateColumns: FILA }}>
                <span className="ds-num" style={{ fontWeight: 700 }}>{i + 1}º</span>
                <span style={{ fontWeight: 600, whiteSpace: "nowrap" }}>{st.txt.replace(/^[^A-Za-zÀ-ú]+/, "")}</span>
                <span><b>{escrita(u.modelo)}</b>{tipo(u.tipo)}</span>
                <span>{escrita(u.cor) || "—"}</span>
                <span className="ds-r ds-num" style={{ fontWeight: 700, color: u.disponivel > 0 ? "var(--ds-green)" : "var(--ds-red)" }}>{u.disponivel.toLocaleString("pt-BR")}{u.reservado > 0 ? <span className="ds-muted" style={{ fontSize: 11, marginLeft: 6, fontWeight: 400 }}>{u.reservado} res.</span> : null}</span>
                <span className="ds-r">{inpMin(u, k)}</span>
                <span className="ds-r ds-num" style={{ fontWeight: 700, color: u.falta > 0 ? "var(--ds-red)" : "var(--ds-muted)" }}>{u.falta > 0 ? u.falta.toLocaleString("pt-BR") : "—"}</span>
                <span className="ds-muted">{u.limitante || (u.tipo === "avulso" ? "produzir avulso" : "")}</span>
              </div>
            );
          })}
        </div>

        {emProducao.length > 0 && (<>
          <div className="ds-seclab">Em produção · {emProducao.length} OP(s) na esteira</div>
          <div className="ds-table" style={{ marginBottom: 16 }}>
            <div className="ds-colh ds-dt-row ds-h" style={{ gridTemplateColumns: OPC }}><span>OP</span><span>Modelo</span><span>Cor</span><span>Tam.</span><span className="ds-r">Produzindo</span><span>Situação</span><span>Ações</span></div>
            {emProducao.map((o, i) => (
              <div key={o.id} className={"ds-row ds-dt-row ds-b ds-run" + (i % 2 ? " ds-alt" : "")} style={{ gridTemplateColumns: OPC }}>
                <span className="ds-ref">{o.numero || "—"}</span>
                <span><b>{escrita(o.modelo)}</b>{tipo(o.tipo)}</span>
                <span>{escrita(o.cor) || "—"}</span>
                <span>{o.tamanho || "—"}</span>
                <span className="ds-r ds-num" style={{ fontWeight: 700 }}>{o.qtd.toLocaleString("pt-BR")}</span>
                <span>{o.bloqueado ? <span className="ds-badge ds-paus">Aguardando PCP</span> : <span className="ds-badge ds-prod">Liberada</span>}</span>
                <span style={{ gap: 6 }}>
                  <button className="ds-btn ds-sm ds-sec" disabled={ocupado === "op:" + o.id} onClick={() => imprimirOp(o)}>PDF</button>
                  {podeOp && <button className="ds-btn ds-sm ds-out" disabled={ocupado === "op:" + o.id} onClick={() => cancelarOp(o)}>Cancelar</button>}
                  {podeOp && <button className="ds-btn ds-sm ds-out" style={{ color: "var(--ds-red)" }} disabled={ocupado === "op:" + o.id} onClick={() => excluirOp(o)}>Excluir</button>}
                </span>
              </div>
            ))}
          </div>
        </>)}

        {emProducaoErp.length > 0 && (<>
          <div className="ds-seclab">Em produção no Syntech · {emProducaoErp.length} · OP criada lá — já saiu da fila daqui</div>
          <div className="ds-table" style={{ marginBottom: 6 }}>
            <div className="ds-colh ds-dt-row ds-h" style={{ gridTemplateColumns: ERPC }}><span>Modelo</span><span>Cor</span><span className="ds-r">Disp.</span><span className="ds-r">Mín.</span><span className="ds-r">Em produção</span></div>
            {emProducaoErp.map((u, i) => (
              <div key={u.ref + "|" + u.cor.toLowerCase()} className={"ds-row ds-dt-row ds-b" + (i % 2 ? " ds-alt" : "")} style={{ gridTemplateColumns: ERPC }}>
                <span><b>{escrita(u.modelo)}</b>{tipo(u.tipo)}</span><span>{escrita(u.cor) || "—"}</span>
                <span className="ds-r ds-num" style={{ fontWeight: 700, color: u.disponivel > 0 ? "var(--ds-green)" : "var(--ds-red)" }}>{u.disponivel.toLocaleString("pt-BR")}</span>
                <span className="ds-r ds-num">{u.minimo || "—"}</span>
                <span className="ds-r ds-num" style={{ fontWeight: 700 }}>{u.em_producao.toLocaleString("pt-BR")}</span>
              </div>
            ))}
          </div>
          <div className="ds-muted" style={{ fontSize: 12, marginBottom: 16 }}>Esses estão com OP aberta no Syntech (a ponte lê a coluna PRODUCAO). Por isso saíram da fila de “Precisa produzir” — para não mandar produzir de novo.</div>
        </>)}

        {todos && okList.length > 0 && (<>
          <div className="ds-seclab">Acima do mínimo · {okList.length}</div>
          <div className="ds-table">
            <div className="ds-colh ds-dt-row ds-h" style={{ gridTemplateColumns: OKC }}><span>Modelo</span><span>Cor</span><span className="ds-r">Disp.</span><span className="ds-r">Mín.</span></div>
            {okList.map((u, i) => {
              const k = u.ref + "|" + u.cor.toLowerCase();
              return (
                <div key={k} className={"ds-row ds-dt-row ds-b" + (i % 2 ? " ds-alt" : "")} style={{ gridTemplateColumns: OKC }}>
                  <span><b>{escrita(u.modelo)}</b>{tipo(u.tipo)}</span><span>{escrita(u.cor) || "—"}</span>
                  <span className="ds-r ds-num" style={{ fontWeight: 700, color: "var(--ds-green)" }}>{u.disponivel.toLocaleString("pt-BR")}</span>
                  <span className="ds-r">{inpMin(u, k)}</span>
                </div>
              );
            })}
          </div>
        </>)}
      </>)}

      <div className="ds-muted" style={{ fontSize: 12.5, marginTop: 12 }}>
        A <b>fila</b> é automática (mais crítico primeiro) e diz <b>o que</b> e <b>quanto</b> produzir. A <b>OP é criada no Syntech</b>; quando você cria lá, ela aparece em “Em produção no Syntech”. Defina o <b>mínimo por modelo e cor</b> na coluna Mín. (Enter salva).
      </div>
    </>
  );
}
