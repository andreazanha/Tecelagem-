// PRODUTOS EXCLUSIVOS / RESTRITOS (só Master). Marca quais modelos NÃO aparecem nos catálogos externos
// (cliente e representante), nem nos preços, no estoque e nos pedidos. Cadastro LOCAL: a sincronização com o
// Syntech traz os produtos, mas nunca mexe nesta marcação. Vale pelo código-pai (8019 = 8019A/8019C/8019P).
import { useEffect, useMemo, useState } from "react";
import { api, type VisItem } from "../api";
import { dialog } from "../ds/dialog";
import "../tecelagem-nova.css";

type Vis = VisItem["visibilidade"];
const ROTULO: Record<Vis, string> = { publico: "Público (aparece)", exclusivo: "Exclusivo de cliente", private_label: "Private label", interno: "Uso interno" };
const MAX = 500;

export default function ProdutosExclusivos() {
  const [itens, setItens] = useState<VisItem[] | null>(null);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<"todos" | "restritos" | "publicos">("restritos");
  const [busy, setBusy] = useState("");

  const carregar = () => { setErro(""); api.visibilidadeListar().then((r) => setItens(r.itens || [])).catch((e) => setErro((e as Error).message || "Não consegui carregar.")); };
  useEffect(carregar, []);

  const q = busca.trim().toLowerCase();
  const linhas = useMemo(() => (itens || []).filter((x) =>
    (filtro === "todos" || (filtro === "restritos" ? x.visibilidade !== "publico" : x.visibilidade === "publico")) &&
    (!q || x.nome.toLowerCase().includes(q) || x.base.includes(q) || x.refs.some((r) => r.toLowerCase().includes(q)))
  ), [itens, filtro, q]);
  const nRestritos = (itens || []).filter((x) => x.visibilidade !== "publico").length;

  async function mudar(x: VisItem, vis: Vis, obs: string) {
    if (vis !== "publico" && x.visibilidade === "publico" && !(await dialog.confirmar({
      titulo: `Esconder "${x.nome}" dos catálogos?`,
      texto: "O modelo some dos catálogos de clientes e representantes, dos preços e dos pedidos (inclusive por link direto). A equipe interna continua vendendo normalmente.",
      okLabel: "Esconder",
    }))) return;
    setBusy(x.base);
    try {
      const r = await api.visibilidadeSalvar(x.base, vis, obs);
      if (r.ok) setItens((l) => (l || []).map((i) => (i.base === x.base ? { ...i, visibilidade: vis, obs: vis === "publico" ? "" : obs } : i)));
      else dialog.erro("Não consegui salvar.", r.msg || r.error || "");
    } catch (e) { dialog.erro("Não consegui salvar.", (e as Error).message); }
    finally { setBusy(""); }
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
          <label className="tnv-search"><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nome ou código…" /></label>
          <button className="tnv-tbtn" onClick={carregar}>Atualizar</button>
        </div>
        <div className="tnv-kstrip">
          {([["restritos", "Restritos", nRestritos, "red"], ["publicos", "Públicos", (itens || []).length - nRestritos, "teal"], ["todos", "Todos os modelos", (itens || []).length, ""]] as const).map(([k, nm, n, cor]) => (
            <button key={k} className={"tnv-ki" + (filtro === k ? " on" : "")} onClick={() => setFiltro(k)}><span className={"kn " + cor}>{itens ? n : "…"}</span><span className="kl">{nm}</span></button>
          ))}
        </div>
        <div className="tnv-tblbox">
          <div className="tnv-scroll">
            <table className="tnv-grid tnv-simple tnv-wide rmt" style={{ width: "100%", minWidth: 980, cursor: "default" }}>
              <colgroup><col style={{ width: "110px" }} /><col /><col style={{ width: "170px" }} /><col style={{ width: "200px" }} /><col style={{ width: "230px" }} /><col style={{ width: "240px" }} /></colgroup>
              <thead><tr>
                <th><div className="thin">Código-pai</div></th><th><div className="thin">Modelo</div></th><th><div className="thin">Grupo</div></th>
                <th><div className="thin">Códigos</div></th><th><div className="thin">Visibilidade</div></th><th><div className="thin">Observação</div></th>
              </tr></thead>
              <tbody>
                {erro ? <tr><td colSpan={6}><div className="tnv-vaz2">{erro}</div></td></tr>
                  : !itens ? <tr><td colSpan={6}><div className="tnv-vaz2">Carregando…</div></td></tr>
                  : linhas.length === 0 ? <tr><td colSpan={6}><div className="tnv-vaz2">{filtro === "restritos" && !q ? "— nenhum modelo restrito: todos aparecem nos catálogos" : "— nada neste filtro"}</div></td></tr>
                  : linhas.slice(0, MAX).map((x, i) => (
                    <tr key={x.base} className={i % 2 ? "alt" : ""} style={{ cursor: "default" }}>
                      <td><span className="tnv-num">{x.base}</span></td>
                      <td><span className="tnv-cli" title={x.nome}>{x.nome}</span></td>
                      <td><span className="tnv-parte">{x.grupo || "—"}</span></td>
                      <td><span className="tnv-parte" title={x.refs.join(", ")}>{x.refs.slice(0, 4).join(", ")}{x.refs.length > 4 ? "…" : ""}</span></td>
                      <td>
                        <select value={x.visibilidade} disabled={busy === x.base} onChange={(e) => mudar(x, e.target.value as Vis, x.obs)}
                          style={{ height: 30, width: "100%", border: "1px solid var(--line)", borderRadius: 6, padding: "0 8px", font: "inherit", fontSize: 13, background: "#fff", color: x.visibilidade === "publico" ? "inherit" : "var(--red)", fontWeight: x.visibilidade === "publico" ? 400 : 700 }}>
                          {(Object.keys(ROTULO) as Vis[]).map((k) => <option key={k} value={k}>{ROTULO[k]}</option>)}
                        </select>
                      </td>
                      <td>
                        {x.visibilidade !== "publico"
                          ? <input defaultValue={x.obs} placeholder="ex.: exclusivo do cliente X" maxLength={200} disabled={busy === x.base}
                              onBlur={(e) => { if (e.target.value !== x.obs) mudar(x, x.visibilidade, e.target.value); }}
                              style={{ height: 30, width: "100%", boxSizing: "border-box", border: "1px solid var(--line)", borderRadius: 6, padding: "0 8px", font: "inherit", fontSize: 13 }} />
                          : <span className="tnv-parte">—</span>}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="tnv-foot">
          <span>Exibindo: <b>{Math.min(linhas.length, MAX)}</b> de <b>{linhas.length}</b>{linhas.length > MAX ? " (refine a busca)" : ""}</span>
          <span>Modelos restritos: <b>{nRestritos}</b></span>
          <span className="sp" />
          <span className="env">Restrito = some dos catálogos, preços, estoque e pedidos de clientes e representantes.</span>
        </div>
      </div>
    </div>
  );
}
