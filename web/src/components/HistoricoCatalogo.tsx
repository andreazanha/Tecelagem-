// HISTÓRICO DE ALTERAÇÕES da Gestão de Catálogos (só leitura): data, hora, usuário, o que mudou, valor anterior e valor novo.
import { useEffect, useState } from "react";
import { api, type HistoricoItem } from "../api";

const AREAS: [string, string][] = [["", "Tudo"], ["categoria", "Categorias"], ["colecao", "Coleções"], ["visibilidade", "Visibilidade"], ["fotos", "Fotos e vídeos"], ["comercial", "Condições comerciais"], ["config", "Configurações"]];
const NOME_AREA = Object.fromEntries(AREAS);
const dh = (s: string) => { const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}:\d{2})/.exec(s || ""); return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}` : s; };

export default function HistoricoCatalogo() {
  const [area, setArea] = useState("");
  const [q, setQ] = useState("");
  const [lista, setLista] = useState<HistoricoItem[] | null>(null);
  useEffect(() => {
    setLista(null);
    const t = setTimeout(() => { api.catalogoHistorico(area, q.trim(), 200).then((r) => setLista(r.itens || [])).catch(() => setLista([])); }, q ? 300 : 0);
    return () => clearTimeout(t);
  }, [area, q]);
  return (
    <div>
      <div className="gc-fall" style={{ marginBottom: 8 }}>
        <select value={area} onChange={(e) => setArea(e.target.value)} aria-label="Filtrar por área" style={{ height: 28, border: "1px solid #cfd7e3", borderRadius: 4, padding: "0 8px", font: "inherit", fontSize: 13.5 }}>{AREAS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por código, modelo, usuário ou texto…" aria-label="Buscar no histórico" style={{ height: 28, border: "1px solid #cfd7e3", borderRadius: 4, padding: "0 8px", font: "inherit", fontSize: 13.5, width: 320 }} />
        <span className="gc-mut">Mostra as últimas 200 alterações.</span>
      </div>
      <table className="gc-sub gc-tab" style={{ maxWidth: 1300 }}>
        <colgroup><col style={{ width: 130 }} /><col style={{ width: 110 }} /><col style={{ width: 120 }} /><col style={{ width: 200 }} /><col style={{ width: 230 }} /><col /><col /></colgroup>
        <thead><tr><th>Data e hora</th><th>Usuário</th><th>Área</th><th>Item</th><th>O que mudou</th><th>Antes</th><th>Depois</th></tr></thead>
        <tbody>
          {!lista && <tr><td colSpan={7} className="gc-mut">Carregando…</td></tr>}
          {lista && !lista.length && <tr><td colSpan={7} className="gc-mut">Nenhuma alteração registrada ainda. As mudanças feitas daqui para a frente aparecem aqui.</td></tr>}
          {(lista || []).map((x) => <tr key={x.id}><td>{dh(x.em)}</td><td>{x.usuario || "—"}</td><td>{NOME_AREA[x.area] || x.area}</td><td>{x.alvo}</td><td>{x.acao}</td><td>{x.antes}</td><td>{x.depois}</td></tr>)}
        </tbody>
      </table>
    </div>
  );
}
