// ACESSOS › USUÁRIO IA (só administrador). O administrador define o que a IA pode fazer:
// LIVRE (executa), APROVAÇÃO (fica na fila até você aprovar) ou BLOQUEADO. Tudo que a IA faz
// fica no histórico. A trava é NO SERVIDOR (src/ia.ts) — não depende da IA obedecer.
import { useEffect, useState } from "react";
import { api } from "../api";
import { dialog } from "../ds/dialog";

type Pol = { id: number; metodo: string; padrao: string; modo: string; nota: string | null };
type Aprov = { id: number; metodo: string; caminho: string; corpo: string | null; status: string; criado_em: string };
type Aud = { id: number; em: string; metodo: string; caminho: string; modo: string | null; status: number | null; aprovacao_id: number | null; idem: string | null };

const MODOS = [{ k: "livre", n: "Livre" }, { k: "aprovacao", n: "Exige aprovação" }, { k: "bloqueado", n: "Bloqueado" }];
const sit = (a: Aud) => (a.modo === "bloqueado" ? "Bloqueada" : a.modo === "aprovacao" ? (a.status === 202 ? "Pediu aprovação" : "Executou (aprovada)") : a.modo === "duplicada" ? "Duplicada (ignorada)" : "Executou");

export default function IaAcessos() {
  const [pol, setPol] = useState<Pol[]>([]);
  const [apr, setApr] = useState<Aprov[]>([]);
  const [aud, setAud] = useState<Aud[]>([]);
  const [user, setUser] = useState<{ nome: string; usuario: string; bloqueado: number } | null | undefined>(undefined);
  const [novo, setNovo] = useState({ metodo: "POST", padrao: "/api/", modo: "aprovacao", nota: "" });

  function carregar() {
    api.iaPoliticas().then((l) => setPol(Array.isArray(l) ? l : [])).catch(() => {});
    api.iaAprovacoes().then((l) => setApr(Array.isArray(l) ? l : [])).catch(() => {});
    api.iaAuditoria().then((l) => setAud(Array.isArray(l) ? l : [])).catch(() => {});
    api.iaUsuario().then((u) => setUser(u)).catch(() => setUser(null));
  }
  useEffect(carregar, []);

  async function mudarModo(p: Pol, modo: string) {
    const r = await api.iaSalvarPolitica({ metodo: p.metodo, padrao: p.padrao, modo, nota: p.nota || "" });
    if (r.error) dialog.erro(r.msg || "Não consegui salvar."); else carregar();
  }
  async function adicionar() {
    const r = await api.iaSalvarPolitica(novo);
    if (r.error) { dialog.erro(r.msg || "Verifique o caminho (começa com /api/)."); return; }
    setNovo({ ...novo, padrao: "/api/", nota: "" }); carregar();
  }
  async function decidir(a: Aprov, aprovar: boolean) {
    const r = await api.iaDecidir(a.id, aprovar);
    if (r.error) dialog.erro(r.msg || "Não consegui decidir."); else carregar();
  }
  async function criar() { await api.iaCriarUsuario(); carregar(); }
  async function gerarToken() {
    const ok = await dialog.confirmar({ titulo: "Gerar token novo?", texto: "O token anterior da IA deixa de valer.", perigo: true });
    if (!ok) return;
    const r = await api.iaToken();
    if (!r.token) { dialog.erro(r.msg || "Não consegui gerar."); return; }
    try { await navigator.clipboard.writeText(r.token); } catch { /* ignore */ }
    dialog.sucesso("Token copiado para a área de transferência. Guarde-o no seu computador na variável BIGTRICOT_IA_TOKEN — ele não aparece de novo.");
  }
  async function ligarDesligar() {
    if (user?.bloqueado) await api.iaReligar(); else await api.iaDesligar();
    carregar();
  }

  return (
    <div style={{ padding: "18px 20px", maxWidth: 1180, margin: "0 auto" }}>
      <h1 className="ds-title" style={{ marginBottom: 14 }}>Usuário IA</h1>

      <div className="ds-rsec"><span className="ds-pw-lbl" style={{ margin: 0 }}>Conta</span></div>
      <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 18, flexWrap: "wrap" }}>
        {user === undefined ? <span>Carregando…</span> : !user ? (
          <button className="ds-btn ds-pri" onClick={criar}>Criar usuário Claude IA</button>
        ) : (
          <>
            <span><b>{user.nome}</b> ({user.usuario}) — {user.bloqueado ? "DESLIGADA" : "ativa"}</span>
            <button className="ds-btn ds-sec" onClick={gerarToken}>Gerar token</button>
            <button className={"ds-btn " + (user.bloqueado ? "ds-pri" : "ds-danger")} onClick={ligarDesligar}>{user.bloqueado ? "Religar" : "Desligar agora"}</button>
          </>
        )}
      </div>

      <div className="ds-rsec"><span className="ds-pw-lbl" style={{ margin: 0 }}>Aprovações pendentes ({apr.length})</span></div>
      <table className="ds-rt" style={{ marginBottom: 18 }}>
        <thead><tr><th>Quando</th><th>Operação</th><th>Dados enviados</th><th></th></tr></thead>
        <tbody>
          {apr.length === 0 && <tr><td colSpan={4}>Nada aguardando.</td></tr>}
          {apr.map((a) => (
            <tr key={a.id}>
              <td>{a.criado_em}</td>
              <td className="b">{a.metodo} {a.caminho}</td>
              <td style={{ maxWidth: 420, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={a.corpo || ""}>{a.corpo || "—"}</td>
              <td style={{ whiteSpace: "nowrap" }}>
                <button className="ds-btn ds-sm ds-pri" onClick={() => decidir(a, true)}>Aprovar</button>{" "}
                <button className="ds-btn ds-sm ds-danger" onClick={() => decidir(a, false)}>Recusar</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="ds-rsec"><span className="ds-pw-lbl" style={{ margin: 0 }}>O que a IA pode fazer</span></div>
      <table className="ds-rt" style={{ marginBottom: 10 }}>
        <thead><tr><th>Método</th><th>Caminho (começa com)</th><th>Observação</th><th>Regra</th><th></th></tr></thead>
        <tbody>
          {pol.map((p) => (
            <tr key={p.id}>
              <td>{p.metodo === "*" ? "todos" : p.metodo}</td>
              <td className="b">{p.padrao}</td>
              <td>{p.nota || ""}</td>
              <td>
                <select value={p.modo} onChange={(e) => mudarModo(p, e.target.value)}>
                  {MODOS.map((m) => <option key={m.k} value={m.k}>{m.n}</option>)}
                </select>
              </td>
              <td><button className="ds-rx" title="Remover regra" onClick={async () => { await api.iaExcluirPolitica(p.id); carregar(); }}>✕</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 6 }}>
        <select value={novo.metodo} onChange={(e) => setNovo({ ...novo, metodo: e.target.value })}>
          {["*", "GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => <option key={m} value={m}>{m === "*" ? "todos" : m}</option>)}
        </select>
        <input style={{ width: 260 }} value={novo.padrao} onChange={(e) => setNovo({ ...novo, padrao: e.target.value })} placeholder="/api/..." />
        <select value={novo.modo} onChange={(e) => setNovo({ ...novo, modo: e.target.value })}>
          {MODOS.map((m) => <option key={m.k} value={m.k}>{m.n}</option>)}
        </select>
        <input style={{ width: 220 }} value={novo.nota} onChange={(e) => setNovo({ ...novo, nota: e.target.value })} placeholder="observação" />
        <button className="ds-btn ds-out" onClick={adicionar}>Adicionar regra</button>
      </div>
      <p className="ds-pw-hint" style={{ marginBottom: 18 }}>Vale a regra mais específica (caminho mais longo). Sem regra: consulta livre, todo o resto bloqueado. Exclusão nunca é livre. As permissões finas da conta (estoque, cadastros etc.) continuam na tela Usuários e acessos.</p>

      <div className="ds-rsec"><span className="ds-pw-lbl" style={{ margin: 0 }}>Histórico (últimas 100)</span><button className="ds-btn ds-sm ds-sec" onClick={carregar}>Atualizar</button></div>
      <table className="ds-rt">
        <thead><tr><th>Quando</th><th>Operação</th><th>Situação</th><th className="n">Código</th></tr></thead>
        <tbody>
          {aud.length === 0 && <tr><td colSpan={4}>Nada registrado.</td></tr>}
          {aud.map((a) => (
            <tr key={a.id}><td>{a.em}</td><td className="b">{a.metodo} {a.caminho}</td><td>{sit(a)}</td><td className="n">{a.status ?? "—"}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
