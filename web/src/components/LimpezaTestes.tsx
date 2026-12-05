// LIMPEZA DE TESTES (só administrador, em Gestão de Catálogos › Configurações): lista os pedidos do nosso sistema por
// grupo, a pessoa marca o que era teste, digita APAGAR e eles saem. Nada é alterado no Syntech.
import { useEffect, useState } from "react";
import { api, type LimpezaPedido } from "../api";
import { dialog } from "../ds/dialog";

const GRUPOS: [LimpezaPedido["grupo"], string, string][] = [
  ["reposicao", "Entradas e ordens de reposição", "Ao apagar, as etiquetas bipadas voltam a poder dar entrada. As etiquetas não são apagadas."],
  ["catalogo", "Pedidos do catálogo", "Ao apagar, as peças reservadas são soltas."],
  ["syntech", "Pedidos vindos do Syntech e produção do catálogo", "Se o pedido continuar no Syntech, ele pode voltar sozinho."],
  ["outros", "Outros pedidos", "Criados direto no sistema."],
];
const data = (s: string | null) => (s ? s.slice(0, 16).replace(/^(\d{4})-(\d\d)-(\d\d)/, "$3/$2/$1") : "");
const COLS = "40px 110px minmax(0,1fr) 130px 70px 90px 130px";

export default function LimpezaTestes() {
  const [aberta, setAberta] = useState(false);
  const [lista, setLista] = useState<LimpezaPedido[] | null>(null);
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [palavra, setPalavra] = useState("");
  const [andando, setAndando] = useState("");

  const carregar = () => api.limpezaLista().then((r) => setLista(r.pedidos || [])).catch((e) => { setLista([]); dialog.erro("Não consegui carregar a lista.", (e as Error).message); });
  useEffect(() => { if (aberta) { setLista(null); setMarcados(new Set()); setPalavra(""); carregar(); } }, [aberta]);

  const marcar = (ids: string[], sim: boolean) => setMarcados((m) => { const n = new Set(m); ids.forEach((i) => (sim ? n.add(i) : n.delete(i))); return n; });
  const pronto = marcados.size > 0 && palavra.trim().toUpperCase() === "APAGAR" && !andando;

  async function apagar() {
    if (!pronto) return;
    if (!(await dialog.confirmar({ titulo: `Apagar ${marcados.size} pedido(s)?`, texto: "Saem do nosso sistema. Nada é alterado no Syntech.", okLabel: "Apagar", perigo: true }))) return;
    const ids = [...marcados];
    let feitos = 0;
    try {
      for (let i = 0; i < ids.length; i += 25) {
        setAndando(`Apagando ${i + 1} de ${ids.length}…`);
        const r = await api.limpezaApagar(ids.slice(i, i + 25), palavra);
        if (!r.ok) throw new Error(r.msg || "Não consegui apagar.");
        feitos += r.apagados || 0;
      }
      dialog.sucesso(`${feitos} pedido(s) apagado(s).`);
    } catch (e) { dialog.erro("A limpeza parou no meio.", `${feitos} apagado(s). ${(e as Error).message}`); }
    setAndando(""); setMarcados(new Set()); setPalavra(""); carregar();
  }

  return (
    <div style={{ marginBottom: 18 }}>
      <button type="button" className="rj-btn sm" onClick={() => setAberta(true)}>Abrir limpeza de testes</button>
      <p className="rj-nota">Para começar a usar pra valer: você escolhe os pedidos de teste e apaga de uma vez.</p>
      {aberta && (
        <div style={{ position: "fixed", inset: 0, zIndex: 90, display: "flex", alignItems: "center", justifyContent: "center", padding: "18px 14px", background: "rgba(23,37,63,.28)" }}>
          <div className="ds-win ds-enc" style={{ position: "relative", width: "min(1060px,97vw)", height: "min(820px,94vh)" }}>
            <div className="ds-win-t"><span className="ds-tt">Limpeza de testes</span>
              <span className="ds-mw"><button className="ds-wc ds-cl" title="Fechar" disabled={!!andando} onClick={() => setAberta(false)}>✕</button></span>
            </div>
            <div className="ds-win-body">
              <p className="rj-nota" style={{ marginTop: 0 }}><b>Apague primeiro no Syntech.</b> Marque só o que for teste. Depois de apagado, o pedido não aparece mais.</p>
              {!lista && <p className="rj-nota">Carregando…</p>}
              {lista && !lista.length && <p className="rj-nota">Não há pedidos no sistema.</p>}
              {lista && GRUPOS.map(([g, nome, dica]) => {
                const itens = lista.filter((p) => p.grupo === g);
                if (!itens.length) return null;
                const ids = itens.map((p) => p.id), todos = ids.every((i) => marcados.has(i));
                return (
                  <section key={g} style={{ marginBottom: 18 }}>
                    <div className="rj-s">{nome} ({itens.length})</div>
                    <p className="rj-nota" style={{ marginTop: 0 }}>{dica}</p>
                    <div className="ds-table" style={{ overflowX: "auto" }}>
                      <div style={{ minWidth: 760 }}>
                        <div className="ds-colh ds-dt-row ds-h" style={{ gridTemplateColumns: COLS }}>
                          <span><input type="checkbox" aria-label={"Marcar todos: " + nome} checked={todos} onChange={(e) => marcar(ids, e.target.checked)} /></span>
                          <span>Número</span><span>Cliente / descrição</span><span>Criado em</span><span>Peças</span><span>Reservado</span><span>Situação</span>
                        </div>
                        {itens.map((p, i) => (
                          <label key={p.id} className={"ds-row ds-dt-row ds-b" + (i % 2 ? " ds-alt" : "")} style={{ gridTemplateColumns: COLS, cursor: "pointer" }}>
                            <span><input type="checkbox" checked={marcados.has(p.id)} onChange={(e) => marcar([p.id], e.target.checked)} /></span>
                            <span>{p.numero || "—"}</span>
                            <span title={p.obs}>{g === "reposicao" && p.obs ? p.obs : p.cliente || "—"}</span>
                            <span>{data(p.criado)}</span><span>{p.pecas}</span>
                            <span>{p.reservado ? <b>{p.reservado}</b> : "—"}</span>
                            <span>{p.situacao.replace(/_/g, " ")}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  </section>
                );
              })}
            </div>
            <div className="ds-win-foot">
              <span><b>{marcados.size}</b> marcado(s){andando ? " · " + andando : ""}</span>
              <span className="ds-sp" />
              <span className="ds-field" style={{ width: 210 }}><input value={palavra} onChange={(e) => setPalavra(e.target.value)} placeholder="Digite APAGAR" aria-label="Digite APAGAR para confirmar" /></span>
              <button className="ds-btn ds-sm ds-out" disabled={!!andando} onClick={() => setAberta(false)}>Fechar</button>
              <button className="ds-btn ds-sm ds-danger-solid" disabled={!pronto} onClick={apagar}>Apagar marcados</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
