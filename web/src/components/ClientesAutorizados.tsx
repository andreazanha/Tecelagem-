// CLIENTES AUTORIZADOS a comprar um modelo exclusivo / private label pelo Catálogo Interno. Sem cliente autorizado,
// o produto exclusivo não pode ser vendido pela equipe. Só o Master mexe aqui.
import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { dialog } from "../ds/dialog";
import ClienteNome from "./ClienteNome";

type Cli = { id: string; nome: string; cnpj: string; cidade?: string; uf?: string };

// "modelos": o grupo CL junta variantes da mesma família e do mesmo dono; autorizar/remover vale para todas elas.
export default function ClientesAutorizados({ modelo, modelos }: { modelo: string; modelos?: string[] }) {
  const [lista, setLista] = useState<Cli[] | null>(null);
  const [q, setQ] = useState("");
  const [achados, setAchados] = useState<Cli[]>([]);
  const carregar = useCallback(() => { api.visRestricaoListar(modelo).then((r) => setLista(r.clientes || [])).catch(() => setLista([])); }, [modelo]);
  useEffect(carregar, [carregar]);
  useEffect(() => {
    if (q.trim().length < 2) { setAchados([]); return; }
    const t = setTimeout(() => { api.visClientesBuscar(q.trim()).then((r) => setAchados(r.clientes || [])).catch(() => setAchados([])); }, 250);
    return () => clearTimeout(t);
  }, [q]);
  async function salvar(c: Cli, remover = false) {
    try { for (const m of modelos?.length ? modelos : [modelo]) { const r = await api.visRestricaoSalvar(m, c.id, remover); if (!r.ok) { dialog.erro("Não consegui salvar.", r.error || ""); break; } } }
    catch (e) { dialog.erro("Não consegui salvar.", (e as Error).message); }
    setQ(""); setAchados([]); carregar();
  }
  const jaTem = new Set((lista || []).map((c) => c.id));
  return (
    <div style={{ border: "1px solid var(--ds-line)", borderRadius: 4, background: "#fff", maxWidth: 760 }}>
      <div style={{ background: "var(--ds-th,#E9EDF2)", height: 34, display: "flex", alignItems: "center", padding: "0 12px", fontSize: 12.5, fontWeight: 800, textTransform: "uppercase", letterSpacing: ".03em" }}>Clientes autorizados (Catálogo Interno)</div>
      <div style={{ padding: 12 }}>
        <div style={{ fontSize: 13, color: "var(--ds-muted)", marginBottom: 8 }}>Só estes clientes podem receber este modelo exclusivo em pedidos montados pela equipe. Vazio = ninguém (bloqueado).</div>
        {!lista ? "Carregando…" : lista.length === 0 ? <div style={{ color: "#c2410c", fontWeight: 700, fontSize: 13.5, marginBottom: 8 }}>Nenhum cliente autorizado.</div> : (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
            {lista.map((c) => (
              <span key={c.id} style={{ display: "inline-flex", alignItems: "center", gap: 6, border: "1px solid var(--ds-teal-line)", background: "var(--ds-teal-soft)", borderRadius: 4, padding: "3px 8px", fontSize: 13.5, fontWeight: 600 }}>
                <ClienteNome c={{ ...c, cliente_nome: c.nome }} /><button type="button" title="Remover" onClick={() => salvar(c, true)} style={{ border: 0, background: "none", cursor: "pointer", color: "var(--ds-red)", fontWeight: 800 }}>✕</button>
              </span>
            ))}
          </div>
        )}
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar cliente por nome ou CNPJ para autorizar…" style={{ height: 32, width: "100%", border: "1px solid #cfd7e3", borderRadius: 4, padding: "0 10px", font: "inherit", fontSize: 14, boxSizing: "border-box" }} />
        {achados.length > 0 && (
          <div style={{ border: "1px solid var(--ds-line)", borderRadius: 4, marginTop: 4, maxHeight: 220, overflow: "auto" }}>
            {achados.map((c) => (
              <div key={c.id} onClick={() => !jaTem.has(c.id) && salvar(c)} style={{ display: "flex", gap: 10, padding: "7px 10px", borderBottom: "1px solid #eef1f5", cursor: jaTem.has(c.id) ? "default" : "pointer", opacity: jaTem.has(c.id) ? 0.5 : 1, fontSize: 13.5 }}>
                <b style={{ flex: 1 }}><ClienteNome c={{ ...c, cliente_nome: c.nome }} /></b><span style={{ color: "var(--ds-muted)" }}>{c.cnpj} · {c.cidade}{c.uf ? "/" + c.uf : ""}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
