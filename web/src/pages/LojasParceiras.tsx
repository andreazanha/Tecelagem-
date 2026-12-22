import { useEffect, useState } from "react";
import { api, type LojaParceira } from "../api";import { dialog } from "../ds/dialog";
import ClienteNome from "../components/ClienteNome";
import { useClientesIds } from "../components/useClientesIds";


const VAZIA: Partial<LojaParceira> = { nome: "", endereco: "", cidade: "", uf: "", whatsapp: "", instagram: "", site: "", ativo: 1 };

export function LojasParceiras() {
  const [lojas, setLojas] = useState<LojaParceira[]>([]);
  const idCli = useClientesIds();
  const [form, setForm] = useState<Partial<LojaParceira> | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [msg, setMsg] = useState("");
  const [fUf, setFUf] = useState("");       // filtro por estado
  const [fCidade, setFCidade] = useState(""); // filtro por cidade

  async function carregar() {
    setCarregando(true);
    try { setLojas(await api.parceiros()); } catch { setMsg("Não consegui carregar."); } finally { setCarregando(false); }
  }
  useEffect(() => { carregar(); }, []);

  const set = (k: keyof LojaParceira, v: string | number) => setForm((f) => (f ? { ...f, [k]: v } : f));

  async function salvar() {
    if (!form?.nome?.trim()) { setMsg("Informe o nome da loja."); return; }
    if (!String(form?.uf ?? "").trim()) { setMsg("Informe o estado (UF) — sem ele a loja não aparece na vitrine."); return; }
    try { await api.salvarParceiro(form); setForm(null); setMsg("✓ Salvo!"); carregar(); setTimeout(() => setMsg(""), 2500); }
    catch { setMsg("Erro ao salvar."); }
  }
  async function aprovar(l: LojaParceira) {
    try {
      await api.aprovarParceiro(l.id);
      setMsg(String(l.uf ?? "").trim() ? `✓ "${l.nome}" aprovada — já aparece na vitrine.` : `✓ "${l.nome}" aprovada. Falta o estado (UF) pra aparecer na vitrine — dá pra preencher depois em Editar.`);
      carregar(); setTimeout(() => setMsg(""), 3500);
    } catch { setMsg("Não consegui aprovar."); }
  }
  async function aprovarTodos() {
    const alvo = filtrando ? `as ${pendentes.length} lojas pendentes do filtro` : `todas as ${pendentes.length} lojas pendentes`;
    if (!(await dialog.confirmarTexto(`Aprovar ${alvo} de uma vez?`))) return;
    setMsg("Aprovando…");
    try { const r = await api.aprovarTodosParceiros(filtrando ? { uf: fUf, cidade: fCidade } : undefined); setMsg(`✓ ${r.aprovadas} loja(s) aprovadas. As que estão sem estado (UF) só aparecem na vitrine depois de preencher.`); carregar(); setTimeout(() => setMsg(""), 4000); }
    catch { setMsg("Não consegui aprovar em lote."); }
  }
  async function recusar(l: LojaParceira) { if ((await dialog.confirmarTexto(`Recusar "${l.nome}"? (some da fila e não vai pra vitrine)`))) { await api.recusarParceiro(l.id); carregar(); } }
  async function importar() {
    setMsg("Importando clientes da base…");
    try { const r = await api.importarClientesParceiros(); setMsg(`✓ ${r.criados} cliente(s) adicionados como pendentes de aprovação.`); carregar(); setTimeout(() => setMsg(""), 4000); }
    catch { setMsg("Erro ao importar os clientes."); }
  }
  async function alternar(l: LojaParceira) { await api.salvarParceiro({ ...l, ativo: l.ativo ? 0 : 1 }); carregar(); }
  async function excluir(l: LojaParceira) { if ((await dialog.confirmarTexto(`Excluir "${l.nome}"?`))) { await api.excluirParceiro(l.id); carregar(); } }
  // Esconde da vitrine as lojas sem compra desde 2024 (inclui sem data). Reversível.
  // Mostra uma prévia (quantas e quais) antes de aplicar.
  async function limparSemCompra() {
    try {
      const r = await api.esconderLojasSemCompra({ ano: 2024, semData: true });
      const n = r.a_esconder || 0;
      if (!n) { setMsg("Nenhuma loja sem compra desde 2024 na vitrine. 👍"); setTimeout(() => setMsg(""), 3500); return; }
      const amostra = (r.exemplos || []).slice(0, 12)
        .map((e) => `• ${e.nome}${e.cidade ? ` (${e.cidade}/${e.uf || ""})` : ""} — ${e.ultima ? "última: " + e.ultima : "sem data"}`).join("\n");
      const ok = (await dialog.confirmarTexto(`Esconder ${n} de ${r.total_vitrine} loja(s) da vitrine?\n` +
        `(clientes sem compra desde 2024, incluindo os sem data)\n\n` +
        `É REVERSÍVEL — elas ficam como "despublicadas" e dá pra reativar.\n\n` +
        `Exemplos:\n${amostra}${n > 12 ? `\n… e mais ${n - 12}` : ""}`));
      if (!ok) return;
      const ap = await api.esconderLojasSemCompra({ ano: 2024, semData: true, aplicar: true });
      setMsg(`✓ ${ap.escondidas} loja(s) escondidas da vitrine.`); carregar(); setTimeout(() => setMsg(""), 4000);
    } catch { setMsg("Não consegui fazer a limpeza."); setTimeout(() => setMsg(""), 3000); }
  }
  function copiar(t: string) { navigator.clipboard?.writeText(t).then(() => { setMsg("Link copiado!"); setTimeout(() => setMsg(""), 2000); }); }

  // Filtro por cidade/estado (vale pras duas listas).
  const ufs = [...new Set(lojas.map((l) => String(l.uf ?? "").trim().toUpperCase()).filter(Boolean))].sort();
  const casa = (l: LojaParceira) =>
    (!fUf || String(l.uf ?? "").trim().toUpperCase() === fUf) &&
    (!fCidade.trim() || String(l.cidade ?? "").toLowerCase().includes(fCidade.trim().toLowerCase()));
  const emOrdem = (arr: LojaParceira[]) => [...arr].sort((a, b) => String(a.nome ?? "").localeCompare(String(b.nome ?? ""), "pt-BR", { sensitivity: "base" }));
  const pendentes = emOrdem(lojas.filter((l) => !l.ativo && casa(l)));
  const ativas = emOrdem(lojas.filter((l) => l.ativo && casa(l)));
  const filtrando = !!fUf || !!fCidade.trim();
  // Links PÚBLICOS (domínios oficiais) — não o endereço interno do sistema (workers.dev).
  const linkCadastro = "https://cadastro.bigtricot.com.br";
  const linkVitrine = "https://ondecomprar.bigtricot.com.br";

  return (
    <div className="pagina" style={{ maxWidth: 900, margin: "0 auto", padding: "0 12px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10, margin: "10px 0 6px" }}>
        <div>
          <h1 style={{ margin: 0 }}>🏬 Lojas Parceiras</h1>
          <p className="muted" style={{ margin: "2px 0 0" }}>Lojas que revendem os produtos e aparecem na vitrine pública (WhatsApp e site).</p>
        </div>
        {!form && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="btn btn-soft" onClick={importar} title="Traz todos os clientes da base como lojas parceiras pendentes, pra você aprovar">👥 Importar clientes da base</button>
            <button className="btn btn-soft" onClick={limparSemCompra} title="Esconde da vitrine as lojas cujo cliente não compra desde 2024 (reversível). Mostra a lista antes.">🧹 Limpar sem compra 2024</button>
            <button className="btn btn-primary" onClick={() => setForm({ ...VAZIA })}>+ Nova loja</button>
          </div>
        )}
      </div>

      {msg && <div style={{ margin: "8px 0", padding: "8px 12px", borderRadius: 8, background: "#ecfdf5", color: "#065f46", fontSize: 13.5 }}>{msg}</div>}

      {/* Links úteis */}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", margin: "10px 0 18px" }}>
        <div style={{ flex: "1 1 260px", border: "1px solid var(--line,#e2e8f0)", borderRadius: 10, padding: "10px 12px" }}>
          <div style={{ fontWeight: 800, fontSize: 13 }}>🔗 Link de convite (loja se cadastra sozinha)</div>
          <div style={{ fontSize: 12, color: "#64748b", margin: "2px 0 6px" }}>Envie esse link pros lojistas preencherem os próprios dados. Entram como <b>pendentes</b> pra você aprovar.</div>
          <div style={{ display: "flex", gap: 6 }}>
            <input readOnly value={linkCadastro} style={{ flex: 1, fontSize: 12 }} />
            <button className="btn btn-soft" onClick={() => copiar(linkCadastro)}>Copiar</button>
          </div>
        </div>
        <div style={{ flex: "1 1 260px", border: "1px solid var(--line,#e2e8f0)", borderRadius: 10, padding: "10px 12px" }}>
          <div style={{ fontWeight: 800, fontSize: 13 }}>👀 Vitrine pública (o que o cliente vê)</div>
          <div style={{ fontSize: 12, color: "#64748b", margin: "2px 0 6px" }}>É esse link que a Big manda pro consumidor final e que dá pra usar no site.</div>
          <div style={{ display: "flex", gap: 6 }}>
            <input readOnly value={linkVitrine} style={{ flex: 1, fontSize: 12 }} />
            <button className="btn btn-soft" onClick={() => copiar(linkVitrine)}>Copiar</button>
            <a className="btn btn-soft" href={linkVitrine} target="_blank" rel="noreferrer">Abrir</a>
          </div>
        </div>
      </div>

      {/* Formulário */}
      {form && (
        <div style={{ border: "2px solid #8c6239", borderRadius: 12, padding: 16, marginBottom: 18, background: "#fffdfa", color: "#1e293b" }}>
          <h3 style={{ marginTop: 0 }}>{form.id ? "Editar loja" : "Nova loja"}</h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(200px,1fr))", gap: 10 }}>
            <label className="campo"><span className="campo-label">Nome da loja *</span><input value={form.nome ?? ""} onChange={(e) => set("nome", e.target.value)} /></label>
            <label className="campo"><span className="campo-label">Endereço</span><input value={form.endereco ?? ""} onChange={(e) => set("endereco", e.target.value)} placeholder="Rua, número, bairro" /></label>
            <label className="campo"><span className="campo-label">Cidade</span><input value={form.cidade ?? ""} onChange={(e) => set("cidade", e.target.value)} /></label>
            <label className="campo"><span className="campo-label">UF (estado) *</span><input value={form.uf ?? ""} maxLength={2} onChange={(e) => set("uf", e.target.value.toUpperCase())} placeholder="MG" style={{ border: String(form.uf ?? "").trim() ? undefined : "1.5px solid #f59e0b" }} /></label>
            <label className="campo"><span className="campo-label">WhatsApp</span><input value={form.whatsapp ?? ""} onChange={(e) => set("whatsapp", e.target.value)} placeholder="(35) 9 9999-9999" /></label>
            <label className="campo"><span className="campo-label">Instagram</span><input value={form.instagram ?? ""} onChange={(e) => set("instagram", e.target.value)} placeholder="@sualoja" /></label>
            <label className="campo"><span className="campo-label">Site</span><input value={form.site ?? ""} onChange={(e) => set("site", e.target.value)} placeholder="www.sualoja.com.br" /></label>
            <label className="campo" style={{ justifyContent: "flex-end" }}><span className="campo-label">Aparece na vitrine?</span>
              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", paddingTop: 6 }}>
                <input type="checkbox" checked={!!form.ativo} onChange={(e) => set("ativo", e.target.checked ? 1 : 0)} style={{ width: 18, height: 18 }} /> Sim, publicar
              </label>
            </label>
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
            <button className="btn btn-primary" onClick={salvar}>💾 Salvar</button>
            <button className="btn btn-soft" onClick={() => setForm(null)}>Cancelar</button>
          </div>
        </div>
      )}

      {/* Filtro por cidade / estado */}
      {!carregando && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", margin: "0 0 14px", padding: "10px 12px", border: "1px solid var(--line,#e2e8f0)", borderRadius: 10, background: "var(--bg-soft,#f8fafc)" }}>
          <span style={{ fontWeight: 700, fontSize: 13 }}>🔎 Filtrar:</span>
          <select value={fUf} onChange={(e) => setFUf(e.target.value)} style={{ fontSize: 13, padding: "6px 8px", borderRadius: 8 }}>
            <option value="">Todos os estados</option>
            {ufs.map((u) => <option key={u} value={u}>{u}</option>)}
          </select>
          <input value={fCidade} onChange={(e) => setFCidade(e.target.value)} placeholder="Cidade…" style={{ fontSize: 13, padding: "6px 8px", borderRadius: 8, minWidth: 160 }} />
          {filtrando && <button className="btn btn-soft" onClick={() => { setFUf(""); setFCidade(""); }}>✕ Limpar</button>}
          {filtrando && <span className="muted" style={{ fontSize: 12.5 }}>{pendentes.length + ativas.length} loja(s)</span>}
        </div>
      )}

      {carregando ? <p className="muted">Carregando…</p> : (
        <>
          {pendentes.length > 0 && (
            <div style={{ marginBottom: 20 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", margin: "0 0 8px" }}>
                <h3 style={{ margin: 0, color: "#b45309" }}>⏳ Aguardando aprovação ({pendentes.length})</h3>
                <button className="btn btn-primary" onClick={aprovarTodos}>✓ Aprovar todos ({pendentes.length})</button>
              </div>
              <p className="muted" style={{ margin: "0 0 8px", fontSize: 12.5 }}>Clientes da base e cadastros pelo link entram aqui. <b>Aprovar</b> publica na vitrine; <b>Recusar</b> descarta. Lojas sem estado (UF) ficam aprovadas mas só aparecem na vitrine depois de preencher o estado.</p>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {pendentes.map((l) => <Cartao key={l.id} l={l} idCli={idCli} pendente onEditar={() => setForm(l)} onAprovar={() => aprovar(l)} onRecusar={() => recusar(l)} onExcluir={() => excluir(l)} onAlternar={() => alternar(l)} />)}
              </div>
            </div>
          )}
          <h3 style={{ margin: "0 0 8px" }}>✅ Publicadas ({ativas.length})</h3>
          {ativas.length === 0 ? <p className="muted">Nenhuma loja publicada ainda. Cadastre uma ou envie o link de convite.</p> : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {ativas.map((l) => <Cartao key={l.id} l={l} idCli={idCli} onEditar={() => setForm(l)} onExcluir={() => excluir(l)} onAlternar={() => alternar(l)} />)}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Cartao({ l, idCli, pendente, onEditar, onAprovar, onRecusar, onExcluir, onAlternar }: {
  l: LojaParceira; idCli: ReturnType<typeof useClientesIds>; pendente?: boolean; onEditar: () => void; onAprovar?: () => void; onRecusar?: () => void; onExcluir: () => void; onAlternar: () => void;
}) {
  const semUf = !String(l.uf ?? "").trim();
  const cad = l.cliente_id ? idCli(l.cliente_id, l.nome) : null; // só quando a loja está ligada a um cliente pelo ID
  return (
    <div style={{ border: "1px solid " + (pendente ? "#fcd34d" : "var(--line,#e2e8f0)"), borderRadius: 10, padding: "10px 12px", background: pendente ? "#fffbeb" : "#fff", color: "#1e293b", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
      <div style={{ flex: "1 1 220px" }}>
        <div style={{ fontWeight: 800 }}>{l.nome}
          {l.loja_online ? <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 700, color: "#0369a1", background: "#e0f2fe", padding: "2px 8px", borderRadius: 999 }}>🌐 Online</span> : null}
        </div>
        {cad && (cad.cliente_razao || cad.cliente_fantasia) ? <div style={{ fontSize: 12.5 }}><ClienteNome c={cad} /></div> : null}
        <div style={{ fontSize: 12.5, color: "#64748b" }}>
          {[l.endereco, [l.cidade, l.uf].filter(Boolean).join("/")].filter(Boolean).join(" · ") || "sem endereço"}
        </div>
        <div style={{ fontSize: 12, color: "#94a3b8", marginTop: 2 }}>
          {[l.whatsapp && `📲 ${l.whatsapp}`, l.instagram && `📸 ${l.instagram}`, l.site && `🌐 ${l.site}`].filter(Boolean).join("  ·  ") || "—"}
        </div>
        {!String(l.uf ?? "").trim() && (
          <div style={{ fontSize: 12, color: "#b45309", background: "#fffbeb", border: "1px solid #fde68a", borderRadius: 6, padding: "4px 8px", marginTop: 5, fontWeight: 600 }}>
            ⚠️ Sem estado (UF) — não aparece na vitrine. Clique em <b>Editar</b> e informe o estado (ex.: MG).
          </div>
        )}
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {pendente && onAprovar && <button className="btn btn-primary" onClick={onAprovar} title={semUf ? "Aprova, mas só aparece na vitrine depois de preencher o estado (UF)" : "Publicar na vitrine"}>✓ Aprovar</button>}
        {pendente && onRecusar && <button className="btn btn-soft" onClick={onRecusar} title="Descartar (não vai pra vitrine)" style={{ color: "#b91c1c" }}>✕ Recusar</button>}
        {!pendente && <button className="btn btn-soft" onClick={onAlternar} title="Tirar da vitrine">Despublicar</button>}
        <button className="btn btn-soft" onClick={onEditar}>Editar</button>
        {!pendente && <button className="btn btn-soft" onClick={onExcluir} title="Excluir">🗑</button>}
      </div>
    </div>
  );
}
