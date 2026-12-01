// PRODUTOS EXCLUSIVOS / RESTRITOS (só Master). Marca quais modelos NÃO aparecem nos catálogos externos
// (cliente e representante), nem nos preços, no estoque e nos pedidos. Cadastro LOCAL: a sincronização com o
// Syntech traz os produtos, mas nunca mexe nesta marcação. A lista é AGRUPADA POR MODELO (visual): cada modelo
// reúne os códigos-pai ligados a ele pelo número no código do Syntech (componente ModelosAgrupados).
import { useEffect, useMemo, useState } from "react";
import { api, type VisItem } from "../api";
import { dialog } from "../ds/dialog";
import ModelosAgrupados, { agruparModelos, situacaoGrupo, ROTULO_VIS, type GrupoModelo, type Vis } from "../components/ModelosAgrupados";
import "../tecelagem-nova.css";

const nVar = (gs: GrupoModelo[]) => gs.reduce((a, g) => a + g.itens.length, 0);

export default function ProdutosExclusivos() {
  const [itens, setItens] = useState<VisItem[] | null>(null);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<"todos" | "restritos" | "publicos">("restritos");
  const [busy, setBusy] = useState("");
  const [abertos, setAbertos] = useState<Set<string>>(new Set());

  const carregar = () => { setErro(""); api.visibilidadeListar().then((r) => setItens(r.itens || [])).catch((e) => setErro((e as Error).message || "Não consegui carregar.")); };
  useEffect(carregar, []);

  const q = busca.trim().toLowerCase();
  const grupos = useMemo(() => agruparModelos(itens || []), [itens]);
  const casaVar = (x: VisItem) => x.base.includes(q) || x.refs.some((r) => r.toLowerCase().includes(q)) || x.nome.toLowerCase().includes(q) || x.grupo.toLowerCase().includes(q);
  const casaGrupo = (g: GrupoModelo) => g.modelo.includes(q) || g.nome.toLowerCase().includes(q) || g.itens.some(casaVar);
  const porFiltro = (g: GrupoModelo) => { const s = situacaoGrupo(g); return filtro === "todos" || (filtro === "restritos" ? s !== "publico" : s === "publico"); };
  const linhas = useMemo(() => grupos.filter((g) => porFiltro(g) && (!q || casaGrupo(g))), [grupos, filtro, q]); // eslint-disable-line react-hooks/exhaustive-deps
  // Busca que acerta uma VARIAÇÃO (código/nome dela) abre o modelo sozinha.
  const abertosEf = useMemo(() => {
    const s = new Set(abertos);
    if (q) for (const g of linhas) if (g.itens.some(casaVar) && !g.modelo.includes(q) && !g.nome.toLowerCase().includes(q)) s.add(g.modelo);
    return s;
  }, [abertos, linhas, q]); // eslint-disable-line react-hooks/exhaustive-deps

  const gRestritos = grupos.filter((g) => situacaoGrupo(g) !== "publico");
  const gPublicos = grupos.filter((g) => situacaoGrupo(g) === "publico");
  const alternar = (m: string) => setAbertos((s) => { const n = new Set(s); if (n.has(m)) n.delete(m); else n.add(m); return n; });

  async function mudar(x: VisItem, vis: Vis, obs: string) {
    if (vis !== "publico" && x.visibilidade === "publico" && !(await dialog.confirmar({
      titulo: `Esconder "${x.nome}" dos catálogos?`,
      texto: "O produto some dos catálogos de clientes e representantes, dos preços e dos pedidos (inclusive por link direto). A equipe interna continua vendendo normalmente.",
      okLabel: "Esconder",
    }))) return;
    setBusy(x.base);
    try {
      const r = await api.visibilidadeSalvar(x.base, vis, obs);
      if (r.ok) carregar(); else dialog.erro("Não consegui salvar.", r.msg || r.error || "");
    } catch (e) { dialog.erro("Não consegui salvar.", (e as Error).message); }
    finally { setBusy(""); }
  }

  // Altera TODAS as variações do modelo de uma vez — só depois de confirmar (e avisando quantas têm ajuste próprio).
  async function mudarLote(g: GrupoModelo, vis: Vis) {
    const diferentes = g.itens.filter((i) => i.visibilidade !== vis);
    if (!diferentes.length) { dialog.avisar("Nada a alterar", `Todas as ${g.itens.length} variações de "${g.nome}" já estão como "${ROTULO_VIS[vis]}".`); return; }
    const proprias = diferentes.filter((i) => i.visibilidade !== "publico" || g.itens.some((o) => o.visibilidade === "publico")).length;
    if (!(await dialog.confirmar({
      titulo: `Alterar o modelo "${g.nome}" inteiro?`,
      texto: `${diferentes.length} de ${g.itens.length} variações vão ficar como "${ROTULO_VIS[vis]}". Isso substitui a configuração individual de ${proprias} delas. ${vis === "publico" ? "Produtos exclusivos automáticos do Syntech continuam escondidos (a regra vem do cadastro lá)." : "Elas somem dos catálogos de clientes e representantes."}`,
      okLabel: "Alterar todas",
    }))) return;
    setBusy("lote:" + g.modelo);
    try {
      for (const x of diferentes) {
        const obs = vis === "publico" || x.obs.startsWith("Automático") ? "" : x.obs;
        const r = await api.visibilidadeSalvar(x.base, vis, obs);
        if (!r.ok) { dialog.erro("Não consegui salvar tudo.", `Parou em ${x.base}: ${r.msg || r.error || ""}`); break; }
      }
    } catch (e) { dialog.erro("Não consegui salvar.", (e as Error).message); }
    finally { setBusy(""); carregar(); }
  }

  return (
    <div className="quadro-page tec-nova">
      <div className="tnv tnv-app" style={{ height: "calc(100vh - 150px)" }}>
        <div className="tnv-faixa">
          <h1>Produtos exclusivos e restritos</h1>
          <span className="tnv-fsp" />
          <span style={{ fontSize: 12, color: "#9fb0cc" }}>Só o Master · não é alterado pelo Syntech</span>
        </div>
        <div className="tnv-tools">
          <label className="tnv-search"><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por modelo, nome ou código (inclui as variações)…" /></label>
          <button className="tnv-tbtn" onClick={() => setAbertos(new Set(linhas.map((g) => g.modelo)))}>Expandir todos</button>
          <button className="tnv-tbtn" onClick={() => setAbertos(new Set())}>Recolher todos</button>
          <button className="tnv-tbtn" onClick={carregar}>Atualizar</button>
        </div>
        <div className="tnv-kstrip">
          {([["restritos", "Restritos", gRestritos, "red"], ["publicos", "Públicos", gPublicos, "teal"], ["todos", "Todos", grupos, ""]] as const).map(([k, nm, gs, cor]) => (
            <button key={k} className={"tnv-ki" + (filtro === k ? " on" : "")} onClick={() => setFiltro(k)}>
              <span className={"kn " + cor}>{itens ? gs.length : "…"}</span>
              <span className="kl">{nm} · modelos{itens ? ` (${nVar(gs)} variações)` : ""}</span>
            </button>
          ))}
        </div>
        <div className="tnv-tblbox">
          <div className="tnv-scroll">
            {erro ? <div className="tnv-vaz2">{erro}</div>
              : !itens ? <div className="tnv-vaz2">Carregando…</div>
              : <ModelosAgrupados grupos={linhas} abertos={abertosEf} alternar={alternar} busy={busy} onMudar={mudar} onMudarLote={mudarLote}
                  vazio={filtro === "restritos" && !q ? "— nenhum modelo restrito: todos aparecem nos catálogos" : "— nada neste filtro"} />}
          </div>
        </div>
        <div className="tnv-foot">
          <span>Exibindo: <b>{linhas.length}</b> modelos · <b>{nVar(linhas)}</b> variações</span>
          <span>Restritos: <b>{gRestritos.length}</b> modelos · <b>{nVar(gRestritos)}</b> variações</span>
          <span className="sp" />
          <span className="env">Restrito = some dos catálogos, preços, estoque e pedidos de clientes e representantes.</span>
        </div>
      </div>
    </div>
  );
}
