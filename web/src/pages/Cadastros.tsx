import { escrita } from "../../../src/escrita";
import { Fragment, useEffect, useRef, useState } from "react";
import { useSearchParams, Link } from "react-router-dom";
import { api, type Modelo, type Cor, type TipoFio, type Tamanho, type Fornecedor, type FormaPagamento, type Material, type MaterialCategoriaDef, type CompraSugestao, type Colecao, type ColecaoProduto, type BulkResult } from "../api";
import { getUser, PAGINAS, type Usuario } from "../auth";
import { dialog } from "../ds/dialog";
import { CATEGORIAS_FUNCAO, TODAS_FUNCOES, TELAS_GERAIS, SETOR_PAGINAS } from "../permissoes";

type AbaCad = "produtos" | "tipos-fio" | "tamanhos" | "materiais" | "fornecedores" | "operadores" | "setores" | "usuarios";
const ABAS_CAD: AbaCad[] = ["produtos", "tipos-fio", "tamanhos", "materiais", "fornecedores", "operadores", "setores", "usuarios"];
const ABA_LABEL: Record<AbaCad, string> = {
  produtos: "Produtos",
  "tipos-fio": "Fios",
  tamanhos: "Tamanhos",
  materiais: "Materiais",
  fornecedores: "Fornecedores",
  operadores: "Operadores",
  setores: "Setores",
  usuarios: "Usuários",
};

// Campo de formulário (rótulo + conteúdo), no padrão do sistema.
function Campo({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="campo">
      <span className="campo-label">{label}</span>
      {children}
    </label>
  );
}

// Modal reutilizável: COLAR EM MASSA. Cada linha vira um registro; colunas por
// Tab/;/, (igual planilha). Mostra o formato esperado, um preview antes de salvar
// e, DEPOIS de salvar, um botão DESFAZER que apaga exatamente o que foi criado.
function ColarEmMassa({ titulo, colunas, exemplo, onColar, onUndo, onFechar, onSalvo }: {
  titulo: string;
  colunas: string;   // ex.: "nome · tamanho · unidade · preço · estoque mín."
  exemplo: string;   // ex.: "Zíper preto;40;un;1,50;10"
  onColar: (texto: string) => Promise<BulkResult>;
  onUndo: (ids: string[]) => Promise<void>; // apaga os registros criados
  onFechar: () => void;
  onSalvo: () => void;
}) {
  const [texto, setTexto] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [res, setRes] = useState<BulkResult | null>(null); // resultado após salvar
  const [desfazendo, setDesfazendo] = useState(false);
  const [desfeito, setDesfeito] = useState(false);
  const linhas = texto.split(/[\r\n]+/).map((s) => s.trim()).filter(Boolean).length;

  async function salvar() {
    if (!linhas) return dialog.alerta("Cole ao menos uma linha.");
    setSalvando(true);
    try {
      const r = await onColar(texto);
      setRes(r);        // fica no modal mostrando o resultado + Desfazer
      onSalvo();
    } catch (e) { dialog.alerta((e as Error).message); }
    finally { setSalvando(false); }
  }
  async function desfazer() {
    if (!res?.ids.length) return;
    if (!(await dialog.confirmarTexto(`Desfazer? Isso apaga os ${res.ids.length} registro(s) que esta colagem criou.`))) return;
    setDesfazendo(true);
    try {
      await onUndo(res.ids);
      setDesfeito(true);
      onSalvo();        // atualiza a lista atrás do modal
    } catch (e) { dialog.alerta((e as Error).message); }
    finally { setDesfazendo(false); }
  }

  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
        <h2 style={{ marginTop: 0 }}>📋 {titulo}</h2>

        {res ? (
          // ── Resultado + DESFAZER ──
          <>
            {desfeito ? (
              <div className="card pad" style={{ background: "var(--bg-soft, #f8fafc)", textAlign: "center" }}>
                <div style={{ fontSize: 15, fontWeight: 700 }}>↩️ Colagem desfeita</div>
                <div className="muted" style={{ marginTop: 4 }}>Os {res.ids.length} registro(s) criado(s) foram apagados.</div>
              </div>
            ) : (
              <>
                <div className="card pad" style={{ background: "var(--bg-soft, #f8fafc)", fontSize: 14 }}>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>✓ {res.criados} cadastrado(s)</div>
                  <div className="muted" style={{ marginTop: 4 }}>
                    {res.ignorados > 0 && <>{res.ignorados} ignorado(s) (repetido ou já existia). </>}
                    {res.sem_senha ? <>{res.sem_senha} sem senha. </> : null}
                  </div>
                </div>
                <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>
                  Ficou errado? <strong>Desfazer</strong> apaga só o que esta colagem criou — o que já existia não é tocado.
                </p>
              </>
            )}
            <div className="row-gap" style={{ justifyContent: "flex-end", marginTop: 16 }}>
              {!desfeito && res.criados > 0 && (
                <button className="btn" onClick={desfazer} disabled={desfazendo}
                  style={{ color: "#b91c1c", borderColor: "#fca5a5" }}>{desfazendo ? "Desfazendo…" : "↩️ Desfazer"}</button>
              )}
              <button className="btn btn-primary" onClick={onFechar}>Concluir</button>
            </div>
          </>
        ) : (
          // ── Entrada de texto ──
          <>
            <p className="muted" style={{ marginTop: -4 }}>
              Uma linha = um registro. Colunas separadas por <strong>Tab</strong>, <strong>;</strong> ou <strong>,</strong> — dá pra colar direto de uma planilha.
            </p>
            <div className="card pad" style={{ background: "var(--bg-soft, #f8fafc)", fontSize: 13, marginBottom: 10 }}>
              <div><strong>Ordem das colunas:</strong> {colunas}</div>
              <div className="muted" style={{ marginTop: 4, fontFamily: "ui-monospace, monospace" }}>ex.: {exemplo}</div>
            </div>
            <textarea value={texto} onChange={(e) => setTexto(e.target.value)} rows={10} placeholder={exemplo} autoFocus
              style={{ width: "100%", fontFamily: "ui-monospace, monospace", fontSize: 13, padding: 10, boxSizing: "border-box" }} />
            <div className="row-gap" style={{ justifyContent: "space-between", alignItems: "center", marginTop: 12 }}>
              <span className="muted" style={{ fontSize: 13 }}>{linhas} linha(s)</span>
              <div className="row-gap">
                <button className="btn btn-soft" onClick={onFechar}>Cancelar</button>
                <button className="btn btn-primary" onClick={salvar} disabled={salvando || !linhas}>{salvando ? "Salvando…" : "Cadastrar todos"}</button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function Cadastros() {
  const ehAdmin = !!getUser()?.admin;
  const [sp] = useSearchParams();
  const [aba, setAba] = useState<AbaCad>(() => {
    const q = sp.get("aba") as AbaCad | null;
    return q && ABAS_CAD.includes(q) ? q : "produtos";
  });
  useEffect(() => {
    const q = sp.get("aba") as AbaCad | null;
    if (q && ABAS_CAD.includes(q)) setAba(q);
  }, [sp]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Cadastros</h1>
          <div className="breadcrumb">Configuração › {ABA_LABEL[aba]}</div>
        </div>
      </div>

      {aba === "produtos" && <AbaProdutos />}
      {aba === "tipos-fio" && <AbaFiosCores />}
      {aba === "tamanhos" && <AbaTamanhos />}
      {aba === "materiais" && <AbaMateriais />}
      {aba === "fornecedores" && <AbaFornecedores />}
      {aba === "operadores" && <OperadoresCadastro />}
      {aba === "setores" && ehAdmin && <SetoresCadastro />}
      {aba === "usuarios" && ehAdmin && <UsuariosCadastro />}
    </>
  );
}

// ═══════════════════════════ Aba PRODUTOS (modelos) ═══════════════════════════
function AbaProdutos() {
  const [colecoes, setColecoes] = useState<Colecao[]>([]);
  const [produtos, setProdutos] = useState<Modelo[]>([]);
  const [tipos, setTipos] = useState<TipoFio[]>([]);
  const [aberta, setAberta] = useState<string | null>(null); // id da coleção aberta ("__todos__" = todos)
  const [prods, setProds] = useState<Record<string, ColecaoProduto[]>>({});
  const [modal, setModal] = useState<{ nome: string | null } | null>(null); // editar/novo produto
  const [gerenciar, setGerenciar] = useState<Colecao | null>(null); // modal "produtos da coleção"
  const [busca, setBusca] = useState("");
  const [ativos, setAtivos] = useState(0); // produtos distintos que estão em ≥1 coleção

  function recarregar() {
    api.listarColecoes().then((cs) => {
      setColecoes(cs);
      // pré-carrega os produtos de cada coleção: conta "ativos" (distintos) e deixa a abertura instantânea
      Promise.all(cs.map((c) => api.produtosDaColecao(c.id).then((ps): [string, ColecaoProduto[]] => [c.id, ps]).catch((): [string, ColecaoProduto[]] => [c.id, []])))
        .then((pares) => {
          const mapa: Record<string, ColecaoProduto[]> = {};
          const set = new Set<string>();
          pares.forEach(([id, ps]) => { mapa[id] = ps; ps.forEach((p) => set.add(p.modelo_nome)); });
          setProds(mapa);
          setAtivos(set.size);
        }).catch(() => {});
    }).catch(() => {});
    api.listarModelos().then(setProdutos).catch(() => {});
  }
  useEffect(() => { recarregar(); api.listarTiposFio().then(setTipos).catch(() => {}); }, []);

  function carregarProds(id: string) {
    api.produtosDaColecao(id).then((ps) => setProds((p) => ({ ...p, [id]: ps }))).catch(() => {});
  }
  function abrir(id: string) {
    if (aberta === id) { setAberta(null); return; }
    setAberta(id);
    if (id !== "__todos__" && !prods[id]) carregarProds(id);
  }
  async function novaColecao() {
    const nome = (await dialog.perguntar("Nome da nova coleção:"));
    if (!nome || !nome.trim()) return;
    try { await api.salvarColecao({ nome: nome.trim(), ordem: colecoes.length + 1 }); recarregar(); } catch (e) { dialog.alerta((e as Error).message); }
  }
  async function renomearColecao(col: Colecao) {
    const nome = (await dialog.perguntar("Novo nome da coleção:", col.nome));
    if (!nome || !nome.trim()) return;
    try { await api.salvarColecao({ id: col.id, nome: nome.trim(), ordem: col.ordem }); recarregar(); } catch (e) { dialog.alerta((e as Error).message); }
  }
  async function excluirColecao(col: Colecao) {
    if (!(await dialog.confirmarTexto(`Excluir a coleção "${col.nome}"? Os produtos NÃO são apagados, só saem da coleção.`))) return;
    try { await api.excluirColecao(col.id); recarregar(); } catch (e) { dialog.alerta((e as Error).message); }
  }
  async function excluirProduto(m: { nome: string }) {
    if (!(await dialog.confirmarTexto(`Excluir o produto "${m.nome}"? (sai de todas as coleções)`))) return;
    try { await api.excluirModelo(m.nome); recarregar(); if (aberta && aberta !== "__todos__") carregarProds(aberta); } catch (e) { dialog.alerta((e as Error).message); }
  }

  const filtro = busca.trim().toLowerCase();
  const prodFiltrados = produtos.filter((m) => `${m.nome} ${m.ref || ""}`.toLowerCase().includes(filtro));

  // Indicadores do topo
  const total = produtos.length;
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0);
  const pronta = colecoes.find((c) => c.nome.toLowerCase() === "pronta entrega")?.produtos ?? 0;
  const KPIS = [
    { ic: "📦", cor: "#7c3aed", bg: "#ede9fe", lbl: "Total de produtos", num: total, sub: "100% do catálogo" },
    { ic: "🟢", cor: "#16a34a", bg: "#dcfce7", lbl: "Pronta entrega", num: pronta, sub: `${pct(pronta)}% do total` },
    { ic: "🗂️", cor: "#2563eb", bg: "#dbeafe", lbl: "Coleções", num: colecoes.length, sub: "Ativas" },
    { ic: "✅", cor: "#ea580c", bg: "#ffedd5", lbl: "Produtos ativos", num: ativos, sub: `${pct(ativos)}% do total` },
  ];

  return (
    <>
      <div className="prod-kpis">
        {KPIS.map((k) => (
          <div className="kpi" key={k.lbl}>
            <span className="kpi-ic" style={{ background: k.bg, color: k.cor }}>{k.ic}</span>
            <div>
              <div className="kpi-lbl">{k.lbl}</div>
              <div className="kpi-num">{k.num}</div>
              <div className="kpi-sub">{k.sub}</div>
            </div>
          </div>
        ))}
      </div>

      {/* Nova coleção de um lado, buscar preenchendo */}
      <div className="row-gap" style={{ marginBottom: 10, alignItems: "center", gap: 8 }}>
        <button className="btn btn-soft" onClick={novaColecao}>＋ Nova coleção</button>
        <input className="busca-ped" placeholder="🔎 Buscar produto…" value={busca} onChange={(e) => setBusca(e.target.value)} style={{ flex: 1 }} />
      </div>
      {/* Coleções + Novo produto: botões do mesmo tamanho (flex igual) */}
      <div className="row-gap" style={{ marginBottom: 14, flexWrap: "wrap", gap: 8 }}>
        {colecoes.map((col) => (
          <button type="button" key={col.id} className={"btn " + (aberta === col.id ? "btn-primary" : "btn-soft")} style={{ flex: 1, minWidth: 120 }} onClick={() => abrir(col.id)}>
            {col.nome} ({col.produtos ?? 0})
          </button>
        ))}
        <button type="button" className={"btn " + (aberta === "__todos__" ? "btn-primary" : "btn-soft")} style={{ flex: 1, minWidth: 120 }} onClick={() => abrir("__todos__")}>
          Todos os produtos ({produtos.length})
        </button>
        <button className="btn btn-primary" style={{ flex: 1, minWidth: 120 }} onClick={() => setModal({ nome: null })}>＋ Novo produto</button>
      </div>

      {/* Produtos da coleção escolhida */}
      {aberta && aberta !== "__todos__" && (() => {
        const col = colecoes.find((c) => c.id === aberta);
        if (!col) return null;
        const lista = prods[col.id] || [];
        return (
          <div className="card">
            <div className="row-gap" style={{ alignItems: "center", gap: 10, padding: "10px 12px", flexWrap: "wrap" }}>
              <span className="chip" style={{ background: "#eef2ff", color: "#4338ca" }}>{col.nome}</span>
              <span className="muted" style={{ fontSize: 12 }}>{col.produtos ?? 0} produto(s)</span>
              <span style={{ marginLeft: "auto", display: "inline-flex", gap: 6 }}>
                <button className="btn btn-soft" style={{ padding: "4px 12px", fontSize: 12 }} onClick={() => { if (!prods[col.id]) carregarProds(col.id); setGerenciar(col); }}>Gerenciar produtos</button>
                <button className="icon-btn" title="Renomear coleção" onClick={() => renomearColecao(col)}>✎</button>
                <button className="icon-btn" title="Excluir coleção" onClick={() => excluirColecao(col)}>🗑</button>
              </span>
            </div>
            <table className="table">
              <thead><tr><th>Produto</th><th>Código</th><th>Composição</th><th></th></tr></thead>
              <tbody>
                {lista.length === 0 ? (
                  <tr><td colSpan={4} className="empty pad">Nenhum produto nesta coleção. Use "Gerenciar produtos".</td></tr>
                ) : lista.map((p) => (
                  <tr key={p.modelo_nome} style={{ cursor: "pointer" }} onClick={() => setModal({ nome: p.modelo_nome })}>
                    <td className="strong">{escrita(p.modelo_nome)}</td>
                    <td>{p.ref || "—"}</td>
                    <td>{p.composicao || "—"}</td>
                    <td><button className="icon-btn" title="Editar" onClick={(e) => { e.stopPropagation(); setModal({ nome: p.modelo_nome }); }}>✎</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })()}

      {/* Todos os produtos (editar qualquer um, mesmo fora de coleção) */}
      {aberta === "__todos__" && (
        <div className="card">
          <table className="table">
            <thead><tr><th>Produto</th><th>Código</th><th>Galga / Parte</th><th>Composição</th><th></th></tr></thead>
            <tbody>
              {prodFiltrados.length === 0 ? (
                <tr><td colSpan={5} className="empty pad">Nenhum produto{filtro ? " com esse filtro" : ""}.</td></tr>
              ) : prodFiltrados.map((m) => (
                <tr key={m.nome} style={{ cursor: "pointer" }} onClick={() => setModal({ nome: m.nome })}>
                  <td className="strong">{escrita(m.nome)}</td>
                  <td>{m.ref || "—"}</td>
                  <td><span className="chip">{m.parte === 1 ? "Galga 3 · Parte 1" : "Galga 7 · Parte 2"}</span></td>
                  <td>{m.composicao || "—"}</td>
                  <td><button className="icon-btn" title="Excluir" onClick={(e) => { e.stopPropagation(); excluirProduto(m); }}>✕</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {modal && (
        <ProdutoFormModal
          nomeEdit={modal.nome}
          onFechar={() => setModal(null)}
          onSalvo={() => { recarregar(); if (aberta && aberta !== "__todos__") carregarProds(aberta); }}
        />
      )}
      {gerenciar && (
        <GerenciarProdutosModal
          colecao={gerenciar}
          produtos={produtos}
          tipos={tipos}
          atuais={prods[gerenciar.id] || []}
          onFechar={() => setGerenciar(null)}
          onSalvo={() => { const id = gerenciar.id; setGerenciar(null); recarregar(); carregarProds(id); }}
        />
      )}
    </>
  );
}

// Modal "Produtos da coleção": marca quais produtos entram e, por produto, o tipo de fio.
function GerenciarProdutosModal({ colecao, produtos, tipos, atuais, onFechar, onSalvo }: { colecao: Colecao; produtos: Modelo[]; tipos: TipoFio[]; atuais: ColecaoProduto[]; onFechar: () => void; onSalvo: () => void }) {
  const [sel, setSel] = useState<Record<string, string>>(() => { const m: Record<string, string> = {}; atuais.forEach((p) => { m[p.modelo_nome] = p.fio_id || ""; }); return m; });
  const [busca, setBusca] = useState("");
  function toggle(nome: string) { setSel((s) => { const n = { ...s }; if (nome in n) delete n[nome]; else n[nome] = ""; return n; }); }
  async function salvar() {
    const arr = Object.entries(sel).map(([modelo_nome, fio_id]) => ({ modelo_nome, fio_id: fio_id || null }));
    try { await api.salvarProdutosColecao(colecao.id, arr); onSalvo(); } catch (e) { dialog.alerta((e as Error).message); }
  }
  const filtro = busca.trim().toLowerCase();
  const lista = produtos.filter((m) => `${m.nome} ${m.ref || ""}`.toLowerCase().includes(filtro));
  const n = Object.keys(sel).length;
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 560, width: "min(560px, 96vw)" }} onClick={(e) => e.stopPropagation()}>
        <h2 style={{ marginTop: 0 }}>Produtos da coleção · {colecao.nome}</h2>
        <p className="muted" style={{ marginTop: -6 }}>Marque os produtos e, se quiser, o tipo de fio de cada um nesta coleção.</p>
        <input className="busca-ped" style={{ width: "100%", marginBottom: 10 }} placeholder="🔎 Buscar produto…" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <div style={{ maxHeight: "48vh", overflowY: "auto", border: "1px solid var(--line)", borderRadius: 12 }}>
          {lista.map((m) => {
            const on = m.nome in sel;
            return (
              <div key={m.nome} className="row-gap" style={{ alignItems: "center", gap: 10, padding: "9px 12px", borderBottom: "1px solid #f3f4f8", cursor: "pointer", background: on ? "#eef2ff55" : undefined }} onClick={() => toggle(m.nome)}>
                <input type="checkbox" checked={on} readOnly />
                <span className="strong">{escrita(m.nome)}</span>
                <span className="muted" style={{ fontSize: 12 }}>{m.ref || ""}</span>
                {on && (
                  <select value={sel[m.nome]} onClick={(e) => e.stopPropagation()} onChange={(e) => setSel((s) => ({ ...s, [m.nome]: e.target.value }))} style={{ marginLeft: "auto", minWidth: 150 }}>
                    <option value="">— fio (opcional) —</option>
                    {tipos.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
                  </select>
                )}
              </div>
            );
          })}
          {lista.length === 0 && <p className="muted pad" style={{ margin: 0 }}>Nenhum produto.</p>}
        </div>
        <div className="row-gap" style={{ justifyContent: "flex-end", marginTop: 14, alignItems: "center" }}>
          <span className="muted" style={{ marginRight: "auto", fontSize: 13 }}>{n} produto(s) na coleção</span>
          <button className="btn btn-soft" onClick={onFechar}>Cancelar</button>
          <button className="btn btn-primary" onClick={salvar}>Salvar</button>
        </div>
      </div>
    </div>
  );
}

// Seletor "Aplicar em": botão compacto (resumo) que abre um menu suspenso com
// "Todos os tamanhos" + as caixinhas por tamanho. Posição fixa p/ não ser cortado.
function AplicarEm({ todos, aplicar, tamanhos, onTodos, onTam }: { todos: boolean; aplicar: Set<string>; tamanhos: string[]; onTodos: () => void; onTam: (t: string) => void }) {
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const abrir = (e: React.MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setPos({ top: r.bottom + 4, left: r.left }); };
  const sel = [...aplicar].filter((t) => tamanhos.includes(t));
  const resumo = todos ? "Todos" : sel.length === 0 ? "Escolher…" : sel.length <= 2 ? sel.join(", ") : `${sel.length} tamanhos`;
  return (
    <>
      <button type="button" className="btn btn-soft" onClick={abrir} title={todos ? "Todos os tamanhos" : sel.join(", ")}
        style={{ maxWidth: 150, fontSize: 12, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", padding: "6px 10px" }}>
        {resumo} ▾
      </button>
      {pos && (<>
        <div onClick={() => setPos(null)} style={{ position: "fixed", inset: 0, zIndex: 60 }} />
        <div className="card" style={{ position: "fixed", top: pos.top, left: pos.left, zIndex: 61, minWidth: 170, maxHeight: 260, overflowY: "auto", padding: 6, boxShadow: "0 8px 24px #0004" }}>
          <label className="row-gap" style={{ gap: 7, padding: "5px 7px", cursor: "pointer", fontWeight: 700 }}>
            <input type="checkbox" checked={todos} onChange={onTodos} /> <span>Todos os tamanhos</span>
          </label>
          <div style={{ borderTop: "1px solid #e5e7eb", margin: "4px 0" }} />
          {tamanhos.length === 0
            ? <div className="muted" style={{ padding: "5px 7px", fontSize: 12 }}>Selecione tamanhos do produto na aba Cores &amp; Tamanhos.</div>
            : tamanhos.map((t) => (
                <label key={t} className="row-gap" style={{ gap: 7, padding: "5px 7px", cursor: "pointer" }}>
                  <input type="checkbox" checked={!todos && aplicar.has(t)} onChange={() => onTam(t)} /> <span>{t}</span>
                </label>
              ))}
        </div>
      </>)}
    </>
  );
}

// Uma linha da ficha de consumo do produto (aba Materiais).
type FichaLinha = {
  id: string; tipo: string; fonte: "material" | "fio";
  nomeMat: string; material_id: string;
  quantidade: string; unidade: string;
  aplicarTodos: boolean; aplicar: Set<string>;
  obs: string; status: "ativo" | "inativo";
  corProduto?: string; // cor do tricô (produto) ligada — usado no zíper
};
// Valor de uma "coluna" (chave) de um material — campo direto ou extra:<k>.
function valorCol(m: Material, key: string): string {
  if (!key) return "";
  if (key.startsWith("extra:")) {
    try { const o = m.extra ? JSON.parse(m.extra) : {}; return String((o as Record<string, unknown>)[key.slice(6)] ?? ""); } catch { return ""; }
  }
  return String((m as unknown as Record<string, unknown>)[key] ?? "");
}
// A "variação" do material na ficha (comprimento/tamanho/medida… conforme o tipo).
function variacaoMat(m: Material): string {
  const key = CAMPOS_POR_TIPO[m.categoria]?.variacao || "tamanho";
  return valorCol(m, key) || m.tamanho || m.cor || "único";
}

function ProdutoFormModal({ nomeEdit, onFechar, onSalvo }: { nomeEdit: string | null; onFechar: () => void; onSalvo: () => void }) {
  const [nome, setNome] = useState("");
  const [ref, setRef] = useState("");
  const [parte, setParte] = useState(2);
  const [prontaEntrega, setProntaEntrega] = useState(false); // modelo é pronta entrega (ex.: Manta Lumi)
  const [composicao, setComposicao] = useState("");
  const [cores, setCores] = useState<Cor[]>([]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busca, setBusca] = useState("");
  const [fioSel, setFioSel] = useState<string | null>(null); // tipo de fio escolhido no seletor
  const [tamCat, setTamCat] = useState<Tamanho[]>([]);
  const [selTam, setSelTam] = useState<Record<string, boolean>>({});
  const [pesos, setPesos] = useState<Record<string, string>>({});
  const [tempos, setTempos] = useState<Record<string, string>>({});
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [salvo, setSalvo] = useState(false); // "✓ salvo" — continua na tela após salvar
  const [refNome, setRefNome] = useState(nomeEdit); // nome já gravado (título + renomear)
  const [matCat, setMatCat] = useState<Material[]>([]);       // catálogo de materiais
  const [matDefs, setMatDefs] = useState<MaterialCategoriaDef[]>([]); // categorias (rótulos)
  const [fios, setFios] = useState<TipoFio[]>([]);            // tipos de fio (fonte 'fio')
  const [linhas, setLinhas] = useState<FichaLinha[]>([]);     // ficha de consumo (uma linha por material)
  const [secao, setSecao] = useState<string>("tamanhos");     // sub-menu ativo (uma seção por item do produto)
  // Zíper: mesmo comprimento para todos os tamanhos; a cor (número do fabricante) é
  // ligada manualmente a cada cor do tricô do produto (corMap: cor do produto → zíper id).
  const [ziperSel, setZiperSel] = useState<{ nome: string; comprimento: string; qtd: string; corMap: Record<string, string> }>({ nome: "", comprimento: "", qtd: "1", corMap: {} });
  // Encarte: vem pronto pelo tamanho da peça (peseira/manta). tamMap = tamanho do produto → encarte id (ajuste manual).
  const [encarteSel, setEncarteSel] = useState<{ qtd: string; tamMap: Record<string, string> }>({ qtd: "1", tamMap: {} });
  // Tag: uma só para o produto (igual em todos os tamanhos e cores).
  const [tagSel, setTagSel] = useState<{ material_id: string; qtd: string }>({ material_id: "", qtd: "1" });
  // Tassel: por parte. Alguns modelos usam só na peseira (G); outros na peseira e
  // na almofada/capa (P). 4 por peça; R$1 por cor; feito por prestadora; entra no romaneio.
  const [tasselSel, setTasselSel] = useState<{ peseira: boolean; almofada: boolean }>({ peseira: false, almofada: false });
  // Combinações de cores: peça tricotada com várias cores. Nome = cor do pedido; guias GFx → cor.
  const [combinacoes, setCombinacoes] = useState<{ nome: string; guias: { guia: string; cor: string }[] }[]>([]);
  const fioSeeded = useRef(false); // ao editar, restaura o "Tipo de fio" a partir das cores salvas (só 1x)

  useEffect(() => {
    Promise.all([api.listarCores(), api.listarTamanhos(), api.listarMateriais(), api.listarCategoriasMaterial(), api.listarTiposFio()])
      .then(([cs, ts, ms, mc, fs]) => { setCores(cs); setTamCat(ts); setMatCat(ms); setMatDefs(mc); setFios(fs); })
      .catch(() => {});
    if (nomeEdit) {
      api.obterModelo(nomeEdit).then((m) => {
        setNome(m.nome);
        setRef(m.ref || "");
        setParte(m.parte);
        setProntaEntrega(Number(m.pronta_entrega) === 1);
        setComposicao(m.composicao || "");
        setSel(new Set(m.cores));
        const st: Record<string, boolean> = {}, sp: Record<string, string> = {}, stp: Record<string, string> = {};
        m.tamanhos.forEach((t) => {
          st[t.tamanho] = true;
          sp[t.tamanho] = t.peso != null ? String(t.peso) : "";
          stp[t.tamanho] = t.tempo != null ? String(t.tempo) : "";
        });
        setSelTam(st); setPesos(sp); setTempos(stp);
        // Ficha: agrupa as linhas por (material + qtd + un + obs + status + fonte);
        // cada grupo aplica-se a um conjunto de tamanhos.
        const grp = new Map<string, FichaLinha>();
        (m.materiais || []).forEach((mt) => {
          const key = [mt.material_id, mt.quantidade, mt.unidade, mt.obs, mt.status, mt.fonte].join("|");
          let ln = grp.get(key);
          if (!ln) {
            ln = { id: crypto.randomUUID(), tipo: mt.categoria || "", fonte: mt.fonte === "fio" ? "fio" : "material",
              nomeMat: mt.nome || "", material_id: mt.material_id,
              quantidade: mt.quantidade != null ? String(mt.quantidade) : "", unidade: mt.unidade || "",
              aplicarTodos: false, aplicar: new Set<string>(), obs: mt.obs || "", status: mt.status === "inativo" ? "inativo" : "ativo" };
            grp.set(key, ln);
          }
          ln.aplicar.add(mt.tamanho);
        });
        const tamsProd = m.tamanhos.map((t) => t.tamanho);
        const arr = [...grp.values()];
        arr.forEach((ln) => { if (ln.aplicar.size && tamsProd.length && tamsProd.every((t) => ln.aplicar.has(t))) ln.aplicarTodos = true; });
        setLinhas(arr);
        // Zíper: semeia a família (nome + comprimento) e o mapa cor do produto → zíper id.
        const zip = (m.materiais || []).filter((x) => x.categoria === "ziper");
        if (zip.length) {
          const corMap: Record<string, string> = {};
          for (const z of zip) { const cp = (z.cor_produto || z.cor || "").trim(); if (cp && z.material_id) corMap[cp] = z.material_id; }
          setZiperSel({ nome: zip[0].nome || "", comprimento: zip[0].variacao || "", qtd: zip[0].quantidade != null ? String(zip[0].quantidade) : "1", corMap });
        }
        // Encarte: mapa tamanho do produto → encarte salvo (para respeitar ajustes manuais).
        const enc = (m.materiais || []).filter((x) => x.categoria === "encarte");
        if (enc.length) {
          const tamMap: Record<string, string> = {};
          for (const e of enc) { if (e.tamanho && e.material_id) tamMap[e.tamanho] = e.material_id; }
          setEncarteSel({ qtd: enc[0].quantidade != null ? String(enc[0].quantidade) : "1", tamMap });
        }
        // Tag: uma só — pega o material e a quantidade salvos.
        const tg = (m.materiais || []).filter((x) => x.categoria === "tag");
        if (tg.length) setTagSel({ material_id: tg[0].material_id, qtd: tg[0].quantidade != null ? String(tg[0].quantidade) : "1" });
        // Tassel: por parte — peseira e/ou almofada, conforme a qtd salva em cada uma.
        setTasselSel({ peseira: (Number(m.tassel_peseira) || 0) > 0, almofada: (Number(m.tassel_almofada) || 0) > 0 });
        // Combinações de cores + guias.
        setCombinacoes((m.combinacoes || []).map((c) => ({ nome: c.nome, guias: (c.guias || []).map((g) => ({ guia: g.guia, cor: g.cor })) })));
      }).catch((e) => setErro((e as Error).message));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nomeEdit]);

  // Zíper: regera as linhas da ficha (uma por cor do produto) sempre que mudar a
  // família escolhida (nome + comprimento), a quantidade, as cores do produto ou o
  // catálogo de materiais. O comprimento é o mesmo em todos os tamanhos (aplicarTodos);
  // a cor de cada linha vem do zíper cujo "Cor do tricô" casa com a cor do produto.
  useEffect(() => {
    setLinhas((prev) => {
      const outros = prev.filter((l) => l.tipo !== "ziper");
      if (!ziperSel.nome || !ziperSel.comprimento) return outros.length === prev.length ? prev : outros;
      const variantes = matCat.filter((m) => m.categoria === "ziper" && m.nome === ziperSel.nome && (valorCol(m, "extra:comprimento") || "") === ziperSel.comprimento);
      const novas: FichaLinha[] = [];
      for (const cor of sel) {
        // 1º o vínculo manual (corMap); senão, tenta casar pelo nome da cor do tricô.
        const mapped = ziperSel.corMap[cor];
        const v = (mapped && variantes.find((x) => x.id === mapped)) || variantes.find((x) => (x.cor || "").trim().toLowerCase() === cor.trim().toLowerCase());
        if (!v) continue; // cor do produto ainda sem zíper ligado — avisado na tela
        novas.push({ id: "ziper:" + cor + ":" + v.id, tipo: "ziper", fonte: "material", nomeMat: ziperSel.nome, material_id: v.id, quantidade: ziperSel.qtd, unidade: v.unidade || "un", aplicarTodos: true, aplicar: new Set<string>(), obs: "", status: "ativo", corProduto: cor });
      }
      return [...outros, ...novas];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ziperSel, matCat, sel]);

  // Tag: uma só para o produto — aplica em todos os tamanhos (aplicarTodos).
  useEffect(() => {
    setLinhas((prev) => {
      const outros = prev.filter((l) => l.tipo !== "tag");
      const tag = matCat.find((m) => m.categoria === "tag" && m.id === tagSel.material_id);
      if (!tag) return outros.length === prev.length ? prev : outros;
      return [...outros, { id: "tag:" + tag.id, tipo: "tag", fonte: "material", nomeMat: tag.nome, material_id: tag.id, quantidade: tagSel.qtd, unidade: tag.unidade || "un", aplicarTodos: true, aplicar: new Set<string>(), obs: "", status: "ativo" }];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tagSel, matCat]);

  // Tipo de fio não é um campo salvo — ele vem das cores do produto. Ao editar,
  // assim que as cores e o catálogo estiverem prontos, restaura o fio escolhido
  // (fioSel) a partir das cores salvas, uma única vez, para a tela abrir no fio certo.
  useEffect(() => {
    if (fioSeeded.current || !nomeEdit) return;
    if (sel.size > 0 && cores.length > 0) {
      const f = cores.find((c) => sel.has(c.nome))?.fio_nome ?? "";
      setFioSel(f);
      fioSeeded.current = true;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cores, sel, nomeEdit]);

  const toggleCor = (n: string) => { setSalvo(false); setSel((prev) => { const s = new Set(prev); s.has(n) ? s.delete(n) : s.add(n); return s; }); };
  function toggleGrupo(gcores: Cor[]) {
    setSalvo(false);
    const todas = gcores.every((c) => sel.has(c.nome));
    setSel((prev) => {
      const s = new Set(prev);
      gcores.forEach((c) => (todas ? s.delete(c.nome) : s.add(c.nome)));
      return s;
    });
  }

  async function novoTamanho() {
    const nm = (await dialog.perguntar("Nome do novo tamanho (ex.: 50X50):"));
    if (!nm || !nm.trim()) return;
    const nomeTam = nm.trim().toUpperCase();
    const ordem = tamCat.reduce((mx, t) => Math.max(mx, t.ordem), 0) + 1;
    try {
      await api.salvarTamanho({ nome: nomeTam, ordem });
      const ts = await api.listarTamanhos();
      setTamCat(ts);
      setSelTam((s) => ({ ...s, [nomeTam]: true }));
    } catch (e) {
      dialog.alerta((e as Error).message);
    }
  }

  // filtro + agrupamento das cores por tipo de fio
  const filtro = busca.trim().toLowerCase();
  const coresFiltradas = cores.filter(
    (c) => !filtro || c.nome.toLowerCase().includes(filtro) || (c.codigo || "").toLowerCase().includes(filtro)
  );
  const grupos: { fio: string; fornecedor: string | null; cores: Cor[] }[] = [];
  const idx = new Map<string, number>();
  for (const c of coresFiltradas) {
    const key = c.fio_nome || "";
    if (!idx.has(key)) { idx.set(key, grupos.length); grupos.push({ fio: key, fornecedor: c.fornecedor_nome || null, cores: [] }); }
    grupos[idx.get(key)!].cores.push(c);
  }
  // Lista de tipos de fio (a partir de TODAS as cores, sem o filtro, pra os
  // botões não sumirem ao filtrar). O produto usa UM tipo de fio só.
  const fiosLista: { fio: string; fornecedor: string | null; total: number }[] = [];
  const idxF = new Map<string, number>();
  for (const c of cores) {
    const key = c.fio_nome || "";
    if (!idxF.has(key)) { idxF.set(key, fiosLista.length); fiosLista.push({ fio: key, fornecedor: c.fornecedor_nome || null, total: 0 }); }
    fiosLista[idxF.get(key)!].total++;
  }
  const selDoFio = (fio: string) => cores.filter((c) => (c.fio_nome || "") === fio && sel.has(c.nome)).length;
  const nForaFio = fioSel != null ? sel.size - selDoFio(fioSel) : 0; // cores marcadas em outros fios
  function manterSoDoFio() {
    setSel((prev) => new Set([...prev].filter((n) => (cores.find((c) => c.nome === n)?.fio_nome || "") === fioSel)));
  }

  // tamanhos a exibir: catálogo ∪ selecionados que não estão mais no catálogo
  const extras = Object.keys(selTam).filter((n) => selTam[n] && !tamCat.some((t) => t.nome === n));
  const linhasTam: Tamanho[] = [...tamCat, ...extras.map((n, i) => ({ id: "extra-" + i, nome: n, ordem: 9999 }))];

  const nCores = sel.size;
  const nTam = linhasTam.filter((t) => selTam[t.nome]).length;

  async function salvar() {
    if (!nome.trim()) return setErro("Informe o nome do modelo.");
    setSalvando(true); setErro("");
    const tamanhos = linhasTam
      .filter((t) => selTam[t.nome])
      .map((t) => ({
        tamanho: t.nome,
        peso: pesos[t.nome] && pesos[t.nome].trim() !== "" ? Number(pesos[t.nome].replace(",", ".")) : null,
        tempo: tempos[t.nome] && tempos[t.nome].trim() !== "" ? Number(tempos[t.nome].replace(",", ".")) : null,
      }));
    // Ficha de consumo: cada linha vira uma linha por tamanho onde se aplica.
    const tamsSel = linhasTam.filter((t) => selTam[t.nome]).map((t) => t.nome);
    const materiais: { tamanho: string; material_id: string; quantidade: number | null; unidade: string | null; obs: string | null; status: string; fonte: string; cor_produto: string | null }[] = [];
    for (const ln of linhas) {
      if (!ln.material_id) continue;
      const q = ln.quantidade.trim() ? Number(ln.quantidade.replace(",", ".")) : null;
      const alvos = ln.aplicarTodos ? tamsSel : tamsSel.filter((t) => ln.aplicar.has(t));
      for (const tam of alvos) materiais.push({ tamanho: tam, material_id: ln.material_id, quantidade: q, unidade: ln.unidade || null, obs: ln.obs || null, status: ln.status, fonte: ln.fonte, cor_produto: ln.corProduto || null });
    }
    try {
      await api.salvarModelo(
        { nome: nome.trim(), parte, ref: ref.trim(), composicao: composicao.trim(), cores: [...sel], tamanhos, materiais,
          combinacoes: combinacoes
            .map((c) => ({ nome: c.nome.trim(), guias: c.guias.map((g) => ({ guia: g.guia.trim(), cor: g.cor.trim() })).filter((g) => g.guia && g.cor) }))
            .filter((c) => c.nome && c.guias.length),
          tassel_peseira: tasselSel.peseira ? 4 : 0, tassel_almofada: tasselSel.almofada ? 4 : 0,
          pronta_entrega: prontaEntrega ? 1 : 0 },
        refNome || undefined
      );
      onSalvo();               // recarrega a lista no fundo (sem fechar)
      setRefNome(nome.trim()); // vira edição desse produto
      setSecao("");            // recolhe a seção aberta → é só clicar em outra
      setSalvo(true);          // "✓ Salvo" — continua na tela pra seguir preenchendo
      setSalvando(false);
    } catch (e) {
      setErro((e as Error).message);
      setSalvando(false);
    }
  }

  // ── Ficha de consumo (aba Materiais) ──
  const tamsProdSel = linhasTam.filter((t) => selTam[t.nome]).map((t) => t.nome);

  // Encarte: já vem pronto pelo tamanho da peça. Para cada tamanho do produto,
  // liga o encarte de mesmo tamanho (ex.: peseira 70x2.20 → Encarte 70x2.20).
  // Cada linha aplica-se só ao seu tamanho. Ajuste manual fica guardado em tamMap.
  const normTam = (s: string) => (s || "").trim().toLowerCase().replace(/\s+/g, ""); // "70X2.20" == "70x2.20"
  const tamsKeyEnc = tamsProdSel.join("|");
  useEffect(() => {
    setLinhas((prev) => {
      const outros = prev.filter((l) => l.tipo !== "encarte");
      const encartes = matCat.filter((m) => m.categoria === "encarte");
      if (encartes.length === 0) return outros.length === prev.length ? prev : outros;
      const novas: FichaLinha[] = [];
      for (const tam of tamsProdSel) {
        const override = encarteSel.tamMap[tam];
        const e = (override && encartes.find((x) => x.id === override)) || encartes.find((x) => normTam(x.tamanho || "") === normTam(tam));
        if (!e) continue; // tamanho sem encarte cadastrado — avisado na tela
        novas.push({ id: "encarte:" + tam + ":" + e.id, tipo: "encarte", fonte: "material", nomeMat: e.nome, material_id: e.id, quantidade: encarteSel.qtd, unidade: e.unidade || "un", aplicarTodos: false, aplicar: new Set<string>([tam]), obs: "", status: "ativo" });
      }
      return [...outros, ...novas];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [encarteSel, matCat, tamsKeyEnc]);

  const tiposFicha = [{ slug: "fio", nome: "Fio" }, ...matDefs.map((d) => ({ slug: d.slug, nome: d.nome }))];
  const nomesDoTipo = (tipo: string): string[] =>
    tipo === "fio" ? [...new Set(fios.map((f) => f.nome))] : [...new Set(matCat.filter((m) => m.categoria === tipo).map((m) => m.nome))];
  const variacoesDoTipo = (tipo: string, nomeMat: string): { id: string; label: string; preco: number | null; unidade: string }[] =>
    tipo === "fio"
      ? (fios.filter((f) => f.nome === nomeMat).map((f) => ({ id: f.id, label: "Cor do produto", preco: f.preco ?? null, unidade: "kg" })))
      : matCat.filter((m) => m.categoria === tipo && m.nome === nomeMat).map((m) => ({ id: m.id, label: variacaoMat(m), preco: m.preco ?? null, unidade: m.unidade || "" }));
  const precoLinha = (ln: FichaLinha): number | null =>
    ln.fonte === "fio" ? (fios.find((f) => f.id === ln.material_id)?.preco ?? null) : (matCat.find((m) => m.id === ln.material_id)?.preco ?? null);
  const custoLinha = (ln: FichaLinha): number => (precoLinha(ln) || 0) * (Number(ln.quantidade.replace(",", ".")) || 0);
  const setLn = (id: string, patch: Partial<FichaLinha>) => { setSalvo(false); setLinhas((ls) => ls.map((l) => (l.id === id ? { ...l, ...patch } : l))); };
  const addLinha = () => { setSalvo(false); setLinhas((ls) => [...ls, { id: crypto.randomUUID(), tipo: "", fonte: "material", nomeMat: "", material_id: "", quantidade: "", unidade: "", aplicarTodos: true, aplicar: new Set(), obs: "", status: "ativo" }]); };
  const addLinhaTipo = (cat: string) => { setSalvo(false); setLinhas((ls) => [...ls, { id: crypto.randomUUID(), tipo: cat, fonte: cat === "fio" ? "fio" : "material", nomeMat: "", material_id: "", quantidade: "", unidade: "", aplicarTodos: true, aplicar: new Set(), obs: "", status: "ativo" }]); };
  const delLinha = (id: string) => { setSalvo(false); setLinhas((ls) => ls.filter((l) => l.id !== id)); };
  const custoPorTam = tamsProdSel.map((tam) => ({
    tam, custo: linhas.filter((ln) => ln.status === "ativo" && (ln.aplicarTodos || ln.aplicar.has(tam))).reduce((s, ln) => s + custoLinha(ln), 0),
  }));

  // Sub-menu do produto: uma seção por item que o produto usa (cada uma com suas regras).
  // As seções com `cat` reaproveitam o editor de ficha filtrado por aquela categoria de material.
  const SECOES: { id: string; nome: string; cat?: string }[] = [
    { id: "tamanhos", nome: "Tamanhos" },
    { id: "fio", nome: "Tipo de fio" },
    { id: "cores", nome: "Cores" },
    { id: "combinacoes", nome: "Combinações" },
    { id: "tempo", nome: "Tempo" },
    { id: "peso", nome: "Peso" },
    { id: "ziper", nome: "Zíper", cat: "ziper" },
    { id: "encarte", nome: "Encarte", cat: "encarte" },
    { id: "tag", nome: "Tag", cat: "tag" },
    { id: "embalagem", nome: "Embalagens", cat: "embalagem" },
    { id: "forro", nome: "Forro", cat: "forro" },
    { id: "tassel", nome: "Tassel", cat: "tassel" },
  ];
  const contaSecao = (s: { cat?: string }) => (s.cat ? linhas.filter((l) => l.tipo === s.cat).length : 0);
  // Uma seção conta como "definida" (✓) quando já tem o que precisa preenchido.
  const secaoDefinida = (s: { id: string; cat?: string }): boolean => {
    switch (s.id) {
      case "tamanhos": return tamsProdSel.length > 0;
      // Fio vem das cores: definido quando alguma cor do produto tem tipo de fio,
      // ou quando um fio foi escolhido na tela (mesmo antes de marcar cores).
      case "fio": return [...sel].some((n) => !!(cores.find((c) => c.nome === n)?.fio_nome)) || (fioSel !== null && fioSel !== "");
      case "cores": return sel.size > 0;
      case "combinacoes": return combinacoes.some((c) => c.nome.trim() !== "" && c.guias.some((g) => g.guia.trim() !== "" && g.cor.trim() !== ""));
      case "tempo": return tamsProdSel.some((t) => (tempos[t] || "").trim() !== "");
      case "peso": return tamsProdSel.some((t) => (pesos[t] || "").trim() !== "");
      case "tassel": return tasselSel.peseira || tasselSel.almofada;
      default: return s.cat ? linhas.some((l) => l.tipo === s.cat && l.material_id) : false;
    }
  };

  // Zíper: famílias disponíveis = agrupa o catálogo por (nome + comprimento);
  // cada família tem uma variante por "Cor do tricô".
  const ziperNomes = [...new Set(matCat.filter((m) => m.categoria === "ziper").map((m) => m.nome))];
  const ziperComprimentos = [...new Set(matCat.filter((m) => m.categoria === "ziper" && m.nome === ziperSel.nome).map((m) => valorCol(m, "extra:comprimento") || ""))];
  function renderZiper() {
    const variantes = matCat.filter((m) => m.categoria === "ziper" && m.nome === ziperSel.nome && (valorCol(m, "extra:comprimento") || "") === ziperSel.comprimento);
    const coresProduto = [...sel];
    const setFam = (patch: Partial<{ nome: string; comprimento: string; qtd: string }>) => { setSalvo(false); setZiperSel((z) => ({ ...z, ...patch })); };
    const setCorLink = (cor: string, matId: string) => { setSalvo(false); setZiperSel((z) => ({ ...z, corMap: { ...z.corMap, [cor]: matId } })); };
    // O nº da cor do zíper é o "Código do fabricante" (m.codigo). Rótulo p/ o seletor.
    const numLabel = (v: Material) => [v.codigo ? "Nº " + v.codigo : "", v.cor || ""].filter(Boolean).join(" · ") || "sem número";
    // Vínculo efetivo de uma cor: 1º o manual (corMap); senão casa pelo nome do tricô.
    const idDaCor = (cor: string) => ziperSel.corMap[cor] || variantes.find((x) => (x.cor || "").trim().toLowerCase() === cor.trim().toLowerCase())?.id || "";
    const faltando = ziperSel.nome && ziperSel.comprimento ? coresProduto.filter((cor) => !idDaCor(cor)).length : 0;
    return (
      <>
        <p className="muted" style={{ fontSize: 13, marginBottom: 12 }}>
          O zíper usa o <strong>mesmo comprimento em todos os tamanhos</strong>. Ligue, para cada <strong>cor do tricô</strong> do produto, o <strong>nº da cor do zíper</strong> (código do fabricante) — os nomes não precisam ser iguais.
        </p>
        <div className="form-grid2">
          <Campo label="Zíper">
            <select value={ziperSel.nome} onChange={(e) => setFam({ nome: e.target.value, comprimento: "" })}>
              <option value="">{ziperNomes.length ? "— escolha o zíper —" : "nenhum zíper cadastrado"}</option>
              {ziperNomes.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </Campo>
          <Campo label="Comprimento (todos os tamanhos)">
            <select value={ziperSel.comprimento} disabled={!ziperSel.nome} onChange={(e) => setFam({ comprimento: e.target.value })}>
              <option value="">— escolha —</option>
              {ziperComprimentos.map((c) => <option key={c || "único"} value={c}>{escrita(c) || "único"}</option>)}
            </select>
          </Campo>
          <Campo label="Quantidade por peça">
            <input inputMode="decimal" value={ziperSel.qtd} onChange={(e) => setFam({ qtd: e.target.value })} style={{ width: 90 }} />
          </Campo>
        </div>
        {coresProduto.length === 0 ? (
          <p className="muted" style={{ fontSize: 13, marginTop: 6 }}>Escolha as cores do produto na seção <strong>Cores</strong> para ligar o zíper a cada cor.</p>
        ) : !(ziperSel.nome && ziperSel.comprimento) ? (
          <p className="muted" style={{ fontSize: 13, marginTop: 6 }}>Escolha o zíper e o comprimento acima.</p>
        ) : (
          <div className="card" style={{ overflowX: "auto", marginTop: 10 }}>
            {variantes.length === 0
              ? <div className="pad" style={{ color: "#991b1b", fontSize: 12.5, fontWeight: 600 }}>⚠️ Nenhum zíper cadastrado com esse nome/comprimento. Cadastre em <strong>Materiais › Zíper</strong>.</div>
              : faltando > 0 && <div className="pad" style={{ color: "#991b1b", fontSize: 12.5, fontWeight: 600 }}>⚠️ {faltando} cor(es) do tricô ainda sem nº de zíper ligado.</div>}
            <table className="table">
              <thead><tr><th>Cor do tricô (produto)</th><th>Nº da cor do zíper</th><th>Situação</th></tr></thead>
              <tbody>
                {coresProduto.map((cor) => {
                  const id = idDaCor(cor);
                  const v = variantes.find((x) => x.id === id);
                  return (
                    <tr key={cor}>
                      <td className="strong">{escrita(cor)}</td>
                      <td>
                        <select value={id} onChange={(e) => setCorLink(cor, e.target.value)} disabled={variantes.length === 0} style={{ minWidth: 190 }}>
                          <option value="">— ligar nº —</option>
                          {variantes.map((x) => <option key={x.id} value={x.id}>{numLabel(x)}</option>)}
                        </select>
                      </td>
                      <td>{v ? <span className="chip" style={{ background: "#dcfce7", color: "#166534" }}>✓ ligado</span> : <span className="chip" style={{ background: "#fee2e2", color: "#991b1b" }}>⚠ ligar nº</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </>
    );
  }

  // Encarte: já vem pronto pelo tamanho da peça; um encarte por tamanho do produto.
  function renderEncarte() {
    const encartes = matCat.filter((m) => m.categoria === "encarte");
    const setEnc = (patch: Partial<{ qtd: string }>) => { setSalvo(false); setEncarteSel((z) => ({ ...z, ...patch })); };
    const setTamLink = (tam: string, id: string) => { setSalvo(false); setEncarteSel((z) => ({ ...z, tamMap: { ...z.tamMap, [tam]: id } })); };
    const idDoTam = (tam: string) => encarteSel.tamMap[tam] || encartes.find((x) => normTam(x.tamanho || "") === normTam(tam))?.id || "";
    const encLabel = (e: Material) => e.tamanho ? (e.nome && !e.nome.includes(e.tamanho) ? `${e.tamanho} · ${e.nome}` : e.tamanho) : (e.nome || "—");
    const faltando = tamsProdSel.filter((t) => !idDoTam(t)).length;
    const warn = { color: "#991b1b", fontSize: 12.5, fontWeight: 600 } as const;
    return (
      <>
        <p className="muted" style={{ fontSize: 13, marginBottom: 12 }}>
          O encarte já vem pronto pelo <strong>tamanho da peça</strong> (peseira/manta) — ex.: peça 70x2.20 → Encarte 70x2.20. Ajuste só se precisar.
        </p>
        <div className="form-grid2">
          <Campo label="Quantidade por peça"><input inputMode="decimal" value={encarteSel.qtd} onChange={(e) => setEnc({ qtd: e.target.value })} style={{ width: 90 }} /></Campo>
        </div>
        {tamsProdSel.length === 0 ? (
          <p className="muted" style={{ fontSize: 13, marginTop: 6 }}>Escolha os tamanhos do produto na seção <strong>Tamanhos</strong>.</p>
        ) : (
          <div className="card" style={{ overflowX: "auto", marginTop: 10 }}>
            {encartes.length === 0
              ? <div className="pad" style={warn}>⚠️ Nenhum encarte cadastrado. Cadastre em <strong>Materiais › Encarte</strong>.</div>
              : faltando > 0 && <div className="pad" style={warn}>⚠️ {faltando} tamanho(s) sem encarte de mesmo tamanho — ligue manualmente ou cadastre.</div>}
            <table className="table">
              <thead><tr><th>Tamanho da peça</th><th>Encarte</th><th>Situação</th></tr></thead>
              <tbody>
                {tamsProdSel.map((tam) => {
                  const id = idDoTam(tam);
                  const e = encartes.find((x) => x.id === id);
                  return (
                    <tr key={tam}>
                      <td className="strong">{tam}</td>
                      <td>
                        <select value={id} onChange={(ev) => setTamLink(tam, ev.target.value)} disabled={encartes.length === 0} style={{ minWidth: 190 }}>
                          <option value="">— ligar encarte —</option>
                          {encartes.map((x) => <option key={x.id} value={x.id}>{encLabel(x)}</option>)}
                        </select>
                      </td>
                      <td>{e ? <span className="chip" style={{ background: "#dcfce7", color: "#166534" }}>✓ pronto</span> : <span className="chip" style={{ background: "#fee2e2", color: "#991b1b" }}>⚠ ligar</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </>
    );
  }

  // Tag: uma só para o produto (mesma em todos os tamanhos e cores).
  function renderTag() {
    const tags = matCat.filter((m) => m.categoria === "tag");
    const setT = (patch: Partial<{ material_id: string; qtd: string }>) => { setSalvo(false); setTagSel((z) => ({ ...z, ...patch })); };
    const tagLabel = (t: Material) => { const modelo = valorCol(t, "extra:modelo"); return t.nome + (modelo ? " · " + modelo : ""); };
    return (
      <>
        <p className="muted" style={{ fontSize: 13, marginBottom: 12 }}>
          A tag é <strong>uma só para o produto</strong> — a mesma em todos os tamanhos e cores.
        </p>
        <div className="form-grid2">
          <Campo label="Tag">
            <select value={tagSel.material_id} onChange={(e) => setT({ material_id: e.target.value })}>
              <option value="">{tags.length ? "— escolha a tag —" : "nenhuma tag cadastrada"}</option>
              {tags.map((t) => <option key={t.id} value={t.id}>{tagLabel(t)}</option>)}
            </select>
          </Campo>
          <Campo label="Quantidade por peça"><input inputMode="decimal" value={tagSel.qtd} onChange={(e) => setT({ qtd: e.target.value })} style={{ width: 90 }} /></Campo>
        </div>
        {tagSel.material_id
          ? <p className="muted" style={{ fontSize: 12.5, marginTop: 6, color: "#166534", fontWeight: 600 }}>✓ Aplica em todos os tamanhos e cores do produto.</p>
          : tags.length === 0 && <p className="muted" style={{ fontSize: 12.5, marginTop: 6, color: "#991b1b", fontWeight: 600 }}>⚠️ Nenhuma tag cadastrada. Cadastre em <strong>Materiais › Tag</strong>.</p>}
      </>
    );
  }

  // Tassel: fabricado por prestadora; 4 por peça (peseira=G, almofada/capa=P); R$1 por cor.
  // Aqui é só ligar/desligar — a cor sai das cores do produto e entra no romaneio de tassel.
  function renderTassel() {
    const setTs = (patch: Partial<{ peseira: boolean; almofada: boolean }>) => { setSalvo(false); setTasselSel((z) => ({ ...z, ...patch })); };
    return (
      <>
        <p className="muted" style={{ fontSize: 13, marginBottom: 10 }}>Marque onde o produto leva tassel. Tem modelo que usa só na peseira; outros na peseira e na almofada/capa.</p>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <label className="campo" style={{ flexDirection: "row", alignItems: "center", gap: 10, cursor: "pointer", margin: 0 }}>
            <input type="checkbox" checked={tasselSel.peseira} onChange={(e) => setTs({ peseira: e.target.checked })} style={{ width: 18, height: 18 }} />
            <span className="campo-label" style={{ margin: 0 }}>Peseira / Manta <span className="muted" style={{ fontWeight: 400 }}>— tamanho G</span></span>
          </label>
          <label className="campo" style={{ flexDirection: "row", alignItems: "center", gap: 10, cursor: "pointer", margin: 0 }}>
            <input type="checkbox" checked={tasselSel.almofada} onChange={(e) => setTs({ almofada: e.target.checked })} style={{ width: 18, height: 18 }} />
            <span className="campo-label" style={{ margin: 0 }}>Almofada / Capa <span className="muted" style={{ fontWeight: 400 }}>— tamanho P</span></span>
          </label>
        </div>
        <div className="card pad" style={{ marginTop: 12, fontSize: 13, lineHeight: 1.7 }}>
          <div>• <strong>4 tasseis por peça</strong> em cada parte marcada.</div>
          <div>• Cor do tassel = <strong>cor do produto</strong> (automático, sem fazer à mão).</div>
          <div>• Valor: <strong>R$ 1,00</strong> por tassel (todas as cores) — mão de obra da prestadora.</div>
          <div>• Entra no <strong>romaneio de tassel</strong> junto com o pedido.</div>
          {tasselSel.peseira || tasselSel.almofada
            ? <div style={{ marginTop: 8, color: "#166534", fontWeight: 700 }}>✓ Tassel na {[tasselSel.peseira && "peseira", tasselSel.almofada && "almofada/capa"].filter(Boolean).join(" e ")}.</div>
            : <div style={{ marginTop: 8, color: "#64748b" }}>Nenhuma parte marcada — o produto não leva tassel.</div>}
        </div>
      </>
    );
  }

  // Editor da ficha filtrado por uma categoria de material (Zíper, Forro, Tag, …).
  // Reaproveita as mesmas linhas/estado, escondendo a coluna "Tipo" (já é a própria seção).
  function renderMateriaisSecao(cat: string, nomeSecao: string) {
    const linhasCat = linhas.filter((ln) => ln.tipo === cat);
    const rotulo = nomeSecao.toLowerCase();
    return (
      <>
        <div className="row-gap" style={{ alignItems: "center", marginBottom: 10, flexWrap: "wrap" }}>
          <span className="muted" style={{ fontSize: 13 }}>{nomeSecao} usado(s) no produto, com quantidade e onde se aplica.</span>
          <button type="button" className="btn btn-primary" style={{ marginLeft: "auto" }} onClick={() => addLinhaTipo(cat)}>＋ Adicionar {rotulo}</button>
        </div>
        {tamsProdSel.length === 0 && <p className="muted" style={{ fontSize: 12 }}>Dica: selecione os tamanhos na seção <strong>Tamanhos</strong> para escolher onde cada item se aplica.</p>}
        {linhasCat.length === 0 ? (
          <div className="card pad empty">Nenhum item nesta seção. Clique em <strong>＋ Adicionar {rotulo}</strong>.</div>
        ) : (
          <div className="card" style={{ overflowX: "auto" }}>
            <table className="table" style={{ minWidth: 820 }}>
              <thead><tr>
                <th>Material</th><th>Variação</th><th className="num">Qtd</th><th>Unid.</th><th>Aplicar em</th><th>Obs</th><th>Status</th><th className="num">Custo</th><th></th>
              </tr></thead>
              <tbody>
                {linhasCat.map((ln) => {
                  const nomes = nomesDoTipo(ln.tipo);
                  const vars = variacoesDoTipo(ln.tipo, ln.nomeMat);
                  return (
                    <tr key={ln.id} style={ln.status === "inativo" ? { opacity: 0.55 } : undefined}>
                      <td><select value={ln.nomeMat} onChange={(e) => { const nm = e.target.value; const vs = variacoesDoTipo(ln.tipo, nm); const only = vs.length === 1 ? vs[0] : null; setLn(ln.id, { nomeMat: nm, material_id: only ? only.id : "", unidade: only ? only.unidade : "" }); }} style={{ minWidth: 130 }}>
                        <option value="">—</option>
                        {nomes.map((nm) => <option key={nm} value={nm}>{nm}</option>)}
                      </select></td>
                      <td>{ln.tipo === "fio" ? <span className="muted">Cor do produto</span> : (
                        <select value={ln.material_id} disabled={!ln.nomeMat} onChange={(e) => { const v = vars.find((x) => x.id === e.target.value); setLn(ln.id, { material_id: e.target.value, unidade: v?.unidade || ln.unidade }); }} style={{ minWidth: 110 }}>
                          <option value="">—</option>
                          {vars.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                        </select>
                      )}</td>
                      <td className="num"><input className="num" inputMode="decimal" value={ln.quantidade} onChange={(e) => setLn(ln.id, { quantidade: e.target.value })} style={{ width: 66 }} /></td>
                      <td><input value={ln.unidade} onChange={(e) => setLn(ln.id, { unidade: e.target.value })} style={{ width: 54 }} /></td>
                      <td><AplicarEm todos={ln.aplicarTodos} aplicar={ln.aplicar} tamanhos={tamsProdSel} onTodos={() => setLn(ln.id, { aplicarTodos: true })} onTam={(tam) => { const n = new Set(ln.aplicar); n.has(tam) ? n.delete(tam) : n.add(tam); setLn(ln.id, { aplicarTodos: false, aplicar: n }); }} /></td>
                      <td><input value={ln.obs} onChange={(e) => setLn(ln.id, { obs: e.target.value })} spellCheck lang="pt-BR" style={{ width: 110 }} /></td>
                      <td><select value={ln.status} onChange={(e) => setLn(ln.id, { status: e.target.value === "inativo" ? "inativo" : "ativo" })}>
                        <option value="ativo">Ativo</option><option value="inativo">Inativo</option>
                      </select></td>
                      <td className="num">{precoLinha(ln) != null ? rBR(custoLinha(ln)) : "—"}</td>
                      <td><button type="button" className="icon-btn" title="Remover" onClick={() => delLinha(ln.id)}>✕</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </>
    );
  }

  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 980, width: "min(980px, 96vw)" }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-hd unica">
          <div className="modal-hd-top">
            <span className="modal-pills"><span className="modal-pill">{refNome ? "Editar produto" : "Novo produto"}</span></span>
            <button className="modal-x" onClick={onFechar}>✕</button>
          </div>
        </div>
        <div className="pad">
          {erro && <p className="erro">{erro}</p>}

          {/* Dados do produto — sempre visíveis */}
          <div className="form-grid2">
            <Campo label="Nome do modelo *"><input value={nome} onChange={(e) => { setSalvo(false); setNome(e.target.value); }} spellCheck lang="pt-BR" placeholder="ex.: PESEIRA ALANA" /></Campo>
            <Campo label="Referência"><input value={ref} onChange={(e) => { setSalvo(false); setRef(e.target.value); }} placeholder="ex.: 1075" /></Campo>
            <Campo label="Galga / parte">
              <select value={parte} onChange={(e) => { setSalvo(false); setParte(Number(e.target.value)); }}>
                <option value={2}>Galga 7 (Parte 2)</option>
                <option value={1}>Galga 3 (Parte 1)</option>
              </select>
            </Campo>
            <Campo label="Composição"><input value={composicao} onChange={(e) => { setSalvo(false); setComposicao(e.target.value); }} spellCheck lang="pt-BR" placeholder="ex.: 100% POLIÉSTER" /></Campo>
            <Campo label="Pronta entrega">
              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", padding: "4px 0" }}>
                <input type="checkbox" checked={prontaEntrega} onChange={(e) => { setSalvo(false); setProntaEntrega(e.target.checked); }} style={{ width: 18, height: 18 }} />
                <span>📦 É pronta entrega (sai do estoque)</span>
              </label>
              <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                Marque só a exceção (ex.: Manta Lumi). Produtos com "KIT" no nome já são pronta entrega automaticamente.
              </div>
            </Campo>
          </div>

          {/* Sub-menu do produto: um botão para cada item que o produto usa.
              Fica com ✓ quando a seção já está definida — pra saber que o produto está pronto. */}
          <div className="prod-secoes">
            {SECOES.map((s) => {
              const n = contaSecao(s);
              const ok = secaoDefinida(s);
              return (
                <button key={s.id} type="button" className={"prod-secao-btn" + (secao === s.id ? " on" : "") + (ok ? " ok" : "")} onClick={() => setSecao(secao === s.id ? "" : s.id)}>
                  {ok && <span className="prod-secao-check">✓</span>}
                  {s.nome}{n > 0 ? <span className="prod-secao-badge">{n}</span> : null}
                </button>
              );
            })}
          </div>
          <p className="muted" style={{ fontSize: 12, margin: "0 0 4px" }}>
            {(() => { const n = SECOES.filter((s) => secaoDefinida(s)).length; return n === 0 ? "Nenhuma seção preenchida ainda" : `${n} seç${n === 1 ? "ão preenchida" : "ões preenchidas"} ✓`; })()}
          </p>

          {secao === "tamanhos" && (<>
          <div className="form-grid2">
            <Campo label="Tamanho">
              <select value="__pick__" onChange={(e) => {
                const v = e.target.value;
                setSalvo(false);
                if (v === "__novo__") { novoTamanho(); return; }
                if (v === "__todos__") { setSelTam((s) => { const n = { ...s }; linhasTam.forEach((t) => (n[t.nome] = true)); return n; }); return; }
                if (v && v !== "__pick__") setSelTam((s) => ({ ...s, [v]: true }));
              }}>
                <option value="__pick__">＋ adicionar tamanho…</option>
                <option value="__todos__">✓ todos os tamanhos</option>
                {linhasTam.filter((t) => !selTam[t.nome]).map((t) => <option key={t.id} value={t.nome}>{t.nome}</option>)}
                <option value="__novo__">＋ novo tamanho…</option>
              </select>
            </Campo>
          </div>
          <div className="card" style={{ marginTop: 10 }}>
            {tamsProdSel.length === 0 ? (
              <div className="pad empty">Nenhum tamanho selecionado. Use o seletor acima.</div>
            ) : (
              <div className="pad" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {linhasTam.filter((t) => selTam[t.nome]).map((t) => (
                  <span key={t.id} className="chip" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    {t.nome}
                    <button type="button" className="icon-btn" title="Remover tamanho" style={{ padding: 0, lineHeight: 1 }} onClick={() => { setSalvo(false); setSelTam((s) => ({ ...s, [t.nome]: false })); }}>✕</button>
                  </span>
                ))}
              </div>
            )}
          </div>
          </>)}

          {secao === "fio" && (<>
          {/* Tipo de fio do produto (as cores ficam na seção Cores) */}
          <div className="form-grid2">
            <Campo label="Tipo de fio">
              <select value={fioSel ?? "__pick__"} onChange={(e) => setFioSel(e.target.value === "__pick__" ? null : e.target.value)} disabled={fiosLista.length === 0}>
                <option value="__pick__">{fiosLista.length === 0 ? "nenhuma cor cadastrada" : "— escolha o tipo de fio —"}</option>
                {fiosLista.map((f) => {
                  const nsel = selDoFio(f.fio);
                  return <option key={f.fio || "—"} value={f.fio}>{(f.fio || "Sem tipo de fio")} ({f.total} cor{f.total === 1 ? "" : "es"}){nsel > 0 ? ` · ${nsel} marcada${nsel === 1 ? "" : "s"}` : ""}</option>;
                })}
              </select>
            </Campo>
          </div>
          {fiosLista.length > 0 && nForaFio > 0 && fioSel !== null && (
            <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>
              ⚠️ {nForaFio} cor(es) marcada(s) em outro tipo de fio.
              <button type="button" className="btn btn-soft" style={{ marginLeft: 8, padding: "2px 9px", fontSize: 11 }} onClick={manterSoDoFio}>manter só deste fio</button>
            </p>
          )}
          {fioSel !== null && <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>Fio escolhido: <strong>{fioSel || "Sem tipo de fio"}</strong> · {selDoFio(fioSel)} cor(es) marcada(s). Escolha as cores na seção <strong>Cores</strong>.</p>}
          </>)}

          {secao === "cores" && (<>
          {fiosLista.length === 0 ? (
            <p className="muted" style={{ fontSize: 13 }}>Nenhuma cor cadastrada. Cadastre cores em <strong>Tipos de fio &amp; Cores</strong>.</p>
          ) : fioSel === null ? (
            <p className="muted" style={{ fontSize: 13 }}>Escolha o <strong>Tipo de fio</strong> na seção anterior para listar as cores.</p>
          ) : (() => {
            const g = grupos.find((gg) => gg.fio === fioSel);
            const coresF = g ? g.cores : [];
            const todasMarc = coresF.length > 0 && coresF.every((c) => sel.has(c.nome));
            return (
              <div className="card">
                <div className="fio-item-h" style={{ cursor: "default" }}>
                  <span className="fio-item-nm">{fioSel || "Sem tipo de fio"}</span>
                  <span className="muted" style={{ fontSize: 12 }}>{coresF.length} cor(es)</span>
                  {selDoFio(fioSel) > 0 && <span className="chip" style={{ background: "#dcfce7", color: "#166534" }}>{selDoFio(fioSel)} ✓</span>}
                  <button type="button" className="btn btn-soft" style={{ marginLeft: "auto", padding: "3px 10px", fontSize: 11 }} onClick={() => toggleGrupo(coresF)}>
                    {todasMarc ? "desmarcar todas" : "selecionar todas"}
                  </button>
                </div>
                <table className="table">
                  <tbody>
                    {coresF.length === 0 ? (
                      <tr><td colSpan={3} className="empty pad">Nenhuma cor nesse tipo de fio{filtro ? " com esse filtro" : ""}.</td></tr>
                    ) : coresF.map((c) => {
                      const on = sel.has(c.nome);
                      return (
                        <tr key={c.nome} style={{ opacity: on ? 1 : 0.6, cursor: "pointer" }} onClick={() => toggleCor(c.nome)}>
                          <td style={{ width: 40 }}><input type="checkbox" checked={on} readOnly /></td>
                          <td className="strong">{escrita(c.nome)}</td>
                          <td><span className="chip" style={{ fontFamily: "ui-monospace, monospace" }}>{c.codigo || "—"}</span></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            );
          })()}
          </>)}

          {secao === "tempo" && (
            tamsProdSel.length === 0
              ? <p className="muted" style={{ fontSize: 13 }}>Selecione tamanhos na seção <strong>Tamanhos</strong>.</p>
              : <div className="card" style={{ overflowX: "auto" }}>
                  <table className="table">
                    <thead><tr><th>Tamanho</th><th className="num">Tempo (min)</th></tr></thead>
                    <tbody>
                      {linhasTam.filter((t) => selTam[t.nome]).map((t) => (
                        <tr key={t.id}>
                          <td className="strong">{t.nome}</td>
                          <td className="num"><span className="row-gap" style={{ gap: 4, alignItems: "center", justifyContent: "flex-end" }}><input className="w-xs num" type="number" min={0} step="any" value={tempos[t.nome] ?? ""} onChange={(e) => { setSalvo(false); setTempos((p) => ({ ...p, [t.nome]: e.target.value })); }} /><span className="muted" style={{ fontSize: 12 }}>min</span></span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
          )}

          {secao === "peso" && (
            tamsProdSel.length === 0
              ? <p className="muted" style={{ fontSize: 13 }}>Selecione tamanhos na seção <strong>Tamanhos</strong>.</p>
              : <div className="card" style={{ overflowX: "auto" }}>
                  <table className="table">
                    <thead><tr><th>Tamanho</th><th className="num">Fio (kg)</th></tr></thead>
                    <tbody>
                      {linhasTam.filter((t) => selTam[t.nome]).map((t) => (
                        <tr key={t.id}>
                          <td className="strong">{t.nome}</td>
                          <td className="num"><span className="row-gap" style={{ gap: 4, alignItems: "center", justifyContent: "flex-end" }}><input className="w-xs num" type="number" min={0} step="any" value={pesos[t.nome] ?? ""} onChange={(e) => { setSalvo(false); setPesos((p) => ({ ...p, [t.nome]: e.target.value })); }} /><span className="muted" style={{ fontSize: 12 }}>kg</span></span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
          )}

          {secao === "combinacoes" && (
            <>
              <p className="muted" style={{ fontSize: 13, marginBottom: 12 }}>
                Para peças tricotadas com <strong>várias cores juntas</strong>. O <strong>nome da combinação</strong> é a cor que aparece no pedido (ex.: <strong>Tropical</strong>). Em cada <strong>guia de fio (GF)</strong> escolha a cor — isso sai no <strong>PDF da tecelagem</strong> pra saber qual cor colocar em cada guia. Cadastre também esse nome na seção <strong>Cores</strong> pra poder ser pedido.
              </p>
              {combinacoes.map((combo, ci) => (
                <div key={ci} className="card" style={{ marginBottom: 12, padding: 12 }}>
                  <div className="row-gap" style={{ gap: 10, alignItems: "flex-end", marginBottom: 10 }}>
                    <Campo label="Nome da combinação (= cor do pedido)">
                      <input value={combo.nome} placeholder="ex.: Tropical" onChange={(e) => { setSalvo(false); setCombinacoes((cs) => cs.map((c, i) => i === ci ? { ...c, nome: e.target.value } : c)); }} />
                    </Campo>
                    <button type="button" className="btn btn-soft" style={{ color: "#b91c1c" }} onClick={() => { setSalvo(false); setCombinacoes((cs) => cs.filter((_, i) => i !== ci)); }}>🗑 Remover combinação</button>
                  </div>
                  <div style={{ overflowX: "auto" }}>
                    <table className="table">
                      <thead><tr><th style={{ width: 90 }}>Guia</th><th>Cor</th><th style={{ width: 40 }}></th></tr></thead>
                      <tbody>
                        {combo.guias.map((g, gi) => (
                          <tr key={gi}>
                            <td><input value={g.guia} placeholder="GF4" style={{ width: 76 }} onChange={(e) => { setSalvo(false); setCombinacoes((cs) => cs.map((c, i) => i === ci ? { ...c, guias: c.guias.map((x, j) => j === gi ? { ...x, guia: e.target.value } : x) } : c)); }} /></td>
                            <td>
                              <select value={g.cor} onChange={(e) => { setSalvo(false); setCombinacoes((cs) => cs.map((c, i) => i === ci ? { ...c, guias: c.guias.map((x, j) => j === gi ? { ...x, cor: e.target.value } : x) } : c)); }}>
                                <option value="">— escolha a cor —</option>
                                {cores.map((c) => <option key={c.nome} value={c.nome}>{escrita(c.nome)}</option>)}
                              </select>
                            </td>
                            <td><button type="button" className="icon-btn" title="Remover guia" onClick={() => { setSalvo(false); setCombinacoes((cs) => cs.map((c, i) => i === ci ? { ...c, guias: c.guias.filter((_, j) => j !== gi) } : c)); }}>✕</button></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <button type="button" className="btn btn-soft" style={{ marginTop: 8 }} onClick={() => { setSalvo(false); setCombinacoes((cs) => cs.map((c, i) => i === ci ? { ...c, guias: [...c.guias, { guia: "", cor: "" }] } : c)); }}>+ Adicionar guia</button>
                </div>
              ))}
              <button type="button" className="btn btn-primary" onClick={() => { setSalvo(false); setCombinacoes((cs) => [...cs, { nome: "", guias: [{ guia: "", cor: "" }] }]); }}>+ Nova combinação</button>
            </>
          )}

          {SECOES.filter((s) => s.cat).map((s) => secao === s.id && (
            <div key={s.id}>{s.id === "ziper" ? renderZiper() : s.id === "encarte" ? renderEncarte() : s.id === "tag" ? renderTag() : s.id === "tassel" ? renderTassel() : renderMateriaisSecao(s.cat!, s.nome)}</div>
          ))}

          {/* Footer */}
          <div className="row-gap" style={{ justifyContent: "flex-end", marginTop: 16, alignItems: "center" }}>
            <span className="muted" style={{ marginRight: "auto", fontSize: 13 }}>
              {salvo && <span style={{ color: "#16a34a", fontWeight: 800, marginRight: 12 }}>✓ Salvo</span>}
              <strong>{nCores}</strong> cores × <strong>{nTam}</strong> tamanhos = <strong>{nCores * nTam}</strong> variações
            </span>
            <button className="btn" onClick={onFechar}>Fechar</button>
            <button className="btn btn-primary" style={{ background: "#16a34a" }} disabled={salvando} onClick={salvar}>
              {salvando ? "Salvando…" : refNome ? "✔ Salvar alterações" : "✔ Salvar produto"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════ Aba TIPOS DE FIO + CORES ═══════════════════════════
// Uma tela só: lista de tipos de fio; ao entrar num tipo de fio aparecem todas
// as cores daquele fio (cadastro/edição das cores lá dentro).
function AbaFiosCores() {
  const [tipos, setTipos] = useState<TipoFio[]>([]);
  const [cores, setCores] = useState<Cor[]>([]);
  const [fornecedores, setFornecedores] = useState<Fornecedor[]>([]);
  const [aberto, setAberto] = useState<string | null>(null); // fio id aberto; "" = sem fio; null = lista
  const [modalCor, setModalCor] = useState<{ cor: Cor | null; fioInicial?: string } | null>(null);
  const [agrupar, setAgrupar] = useState(false);
  const [fioForm, setFioForm] = useState<{ id: string | null; nome: string; fornId: string; cor: string } | null>(null);
  const [colar, setColar] = useState("");
  const [colarFio, setColarFio] = useState(false);
  const [processando, setProcessando] = useState(false);

  function recarregar() {
    api.listarTiposFio().then(setTipos).catch(() => {});
    api.listarCores().then(setCores).catch(() => {});
  }
  async function processarColar(fioId: string) {
    if (!colar.trim()) return;
    setProcessando(true);
    try {
      const r = await api.bulkCores(colar, fioId || null);
      setColar("");
      recarregar();
      dialog.alerta(`${r.criados} cor(es) adicionada(s).${r.ignorados ? ` ${r.ignorados} já existia(m) e foram atualizadas.` : ""}`);
    } catch (e) {
      dialog.alerta((e as Error).message);
    } finally {
      setProcessando(false);
    }
  }
  useEffect(() => { recarregar(); api.listarFornecedores().then(setFornecedores).catch(() => {}); }, []);

  const coresDoFio = (fioId: string) => cores.filter((c) => (fioId === "" ? !c.fio_id : c.fio_id === fioId));

  async function removerCor(c: Cor) {
    if (!(await dialog.confirmarTexto(`Excluir a cor "${c.nome}"?`))) return;
    try { await api.excluirCor(c.nome); recarregar(); } catch (e) { dialog.alerta((e as Error).message); }
  }
  async function salvarFio() {
    if (!fioForm || !fioForm.nome.trim()) return dialog.alerta("Informe o nome do tipo de fio.");
    try {
      await api.salvarTipoFio({ id: fioForm.id || undefined, nome: capFirst(fioForm.nome), fornecedor_id: fioForm.fornId || null, cor: fioForm.cor });
      setFioForm(null); recarregar();
    } catch (e) { dialog.alerta((e as Error).message); }
  }
  async function removerFio(t: TipoFio) {
    if (!(await dialog.confirmarTexto(`Excluir o tipo de fio "${t.nome}"? As cores dele ficam sem tipo de fio.`))) return;
    try { await api.excluirTipoFio(t.id); recarregar(); } catch (e) { dialog.alerta((e as Error).message); }
  }

  // ── DETALHE: dentro de um tipo de fio → suas cores ──
  if (aberto !== null) {
    const fio = tipos.find((t) => t.id === aberto);
    const lista = coresDoFio(aberto);
    return (
      <>
        <button className="btn" style={{ marginBottom: 12 }} onClick={() => setAberto(null)}>← Tipos de fio</button>

        <div className="card pad" style={{ marginBottom: 14 }}>
          <h2 style={{ marginTop: 0 }}>Colar várias cores {fio ? `em ${fio.nome}` : ""}</h2>
          <p className="muted" style={{ marginTop: 4, marginBottom: 10 }}>
            Uma cor por linha. Se colar da planilha (nome numa coluna e código na outra), eu separo sozinho.
            Todas entram <strong>{fio ? `no fio ${fio.nome}` : "sem tipo de fio"}</strong>.
          </p>
          <textarea
            value={colar}
            onChange={(e) => setColar(e.target.value)}
            placeholder={"ROMENIA\nAZUL MARINHO 1075\nPRETO; PT-01\nVERDE, 2043"}
            rows={4}
            style={{ width: "100%", resize: "vertical" }}
          />
          <div className="row-gap" style={{ marginTop: 10, justifyContent: "flex-end" }}>
            <button className="btn btn-primary" disabled={processando || !colar.trim()} onClick={() => processarColar(aberto)}>{processando ? "Processando…" : "✓ Adicionar cores"}</button>
          </div>
        </div>

        <div className="card">
          <div className="row-gap" style={{ alignItems: "center", gap: 12, padding: "12px 14px", flexWrap: "wrap" }}>
            <span style={{ width: 26, height: 26, borderRadius: 8, background: fio?.cor || "#94a3b8", boxShadow: "0 0 0 1px #0002", flex: "0 0 auto" }} />
            <span style={{ fontWeight: 800, fontSize: 16 }}>{fio ? fio.nome : "Sem tipo de fio"}</span>
            {fio?.fornecedor_nome && <span className="muted" style={{ fontSize: 12 }}>fornecedor: {fio.fornecedor_nome}</span>}
            <span className="muted" style={{ fontSize: 12 }}>{lista.length} cor(es)</span>
            <button className="btn btn-primary" style={{ marginLeft: "auto" }} onClick={() => setModalCor({ cor: null, fioInicial: aberto || undefined })}>＋ Nova cor</button>
          </div>
          <table className="table">
            <thead><tr><th>Cor</th><th>Código</th><th></th></tr></thead>
            <tbody>
              {lista.length === 0 ? (
                <tr><td colSpan={3} className="empty pad">Nenhuma cor nesse tipo de fio ainda.</td></tr>
              ) : lista.map((c) => (
                <tr key={c.nome}>
                  <td><span className="strong">{escrita(c.nome)}</span></td>
                  <td><span className="chip" style={{ fontFamily: "ui-monospace, monospace" }}>{c.codigo || "—"}</span></td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <button className="icon-btn" title="Editar" onClick={() => setModalCor({ cor: c })}>✎</button>
                    <button className="icon-btn" title="Excluir" onClick={() => removerCor(c)}>✕</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {modalCor && <CorModal cor={modalCor.cor} fioInicial={modalCor.fioInicial} onFechar={() => setModalCor(null)} onSalvo={() => { setModalCor(null); recarregar(); }} />}
      </>
    );
  }

  // ── LISTA: cards de tipos de fio ──
  const semFio = coresDoFio("");
  return (
    <>
      <div className="row-gap" style={{ marginBottom: 14, flexWrap: "wrap", alignItems: "center" }}>
        <p className="muted" style={{ margin: 0 }}>Entre num tipo de fio para ver e cadastrar as cores dele.</p>
        <button className="btn btn-soft" style={{ marginLeft: "auto" }} onClick={() => setAgrupar(true)}>Agrupar cores</button>
        <button className="btn btn-soft" onClick={() => setColarFio(true)}>📋 Colar em massa</button>
        <button className="btn btn-primary" onClick={() => setFioForm({ id: null, nome: "", fornId: "", cor: CORES_FIO[0] })}>＋ Novo tipo de fio</button>
      </div>

      {fioForm && (
        <div className="card pad" style={{ marginBottom: 14 }}>
          <h2>{fioForm.id ? "Editar tipo de fio" : "Novo tipo de fio"}</h2>
          <div className="row-gap" style={{ marginTop: 12, flexWrap: "wrap", alignItems: "flex-end", gap: 12 }}>
            <label className="fld">Nome<input autoFocus spellCheck lang="pt-BR" value={fioForm.nome} onChange={(e) => setFioForm({ ...fioForm, nome: e.target.value })} onKeyDown={(e) => e.key === "Enter" && salvarFio()} style={{ minWidth: 200 }} /></label>
            <label className="fld">Fornecedor
              <select value={fioForm.fornId} onChange={(e) => setFioForm({ ...fioForm, fornId: e.target.value })} style={{ minWidth: 180 }}>
                <option value="">Sem fornecedor</option>
                {fornecedores.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
              </select>
            </label>
            <div className="fld">Ícone de cor
              <div className="row-gap" style={{ gap: 6 }}>
                {CORES_FIO.map((h) => <button type="button" key={h} onClick={() => setFioForm({ ...fioForm, cor: h })} style={{ width: 26, height: 26, borderRadius: 7, background: h, cursor: "pointer", border: "2px solid #fff", boxShadow: fioForm.cor === h ? "0 0 0 2px #0f172a" : "0 0 0 1px #cbd5e1" }} />)}
              </div>
            </div>
            <button className="btn btn-primary" onClick={salvarFio}>{fioForm.id ? "Salvar" : "Adicionar"}</button>
            <button className="btn" onClick={() => setFioForm(null)}>Cancelar</button>
          </div>
        </div>
      )}

      <div className="cad-fios">
        {tipos.map((t) => (
          <div className="cad-fio-card" key={t.id} onClick={() => setAberto(t.id)}>
            <span className="ic" style={{ background: t.cor || "#94a3b8" }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="nm">{t.nome}</div>
              <div className="sub">{t.fornecedor_nome || "sem fornecedor"} · {coresDoFio(t.id).length} cor(es)</div>
            </div>
            <button className="icon-btn" title="Duplicar" onClick={(e) => { e.stopPropagation(); setFioForm({ id: null, nome: t.nome, fornId: t.fornecedor_id || "", cor: t.cor || CORES_FIO[0] }); }}>⧉</button>
            <button className="icon-btn" title="Editar" onClick={(e) => { e.stopPropagation(); setFioForm({ id: t.id, nome: t.nome, fornId: t.fornecedor_id || "", cor: t.cor || CORES_FIO[0] }); }}>✎</button>
            <button className="icon-btn" title="Excluir" onClick={(e) => { e.stopPropagation(); removerFio(t); }}>✕</button>
          </div>
        ))}
        {semFio.length > 0 && (
          <div className="cad-fio-card" onClick={() => setAberto("")}>
            <span className="ic" style={{ background: "#94a3b8" }} />
            <div style={{ flex: 1 }}><div className="nm">Sem tipo de fio</div><div className="sub">{semFio.length} cor(es)</div></div>
          </div>
        )}
        {tipos.length === 0 && semFio.length === 0 && <div className="card" style={{ gridColumn: "1/-1" }}><p className="empty pad">Nenhum tipo de fio ainda. Crie um acima.</p></div>}
      </div>

      {agrupar && <AgruparFioModal cores={cores} onFechar={() => setAgrupar(false)} onSalvo={() => { setAgrupar(false); recarregar(); }} />}
      {colarFio && <ColarEmMassa
        titulo="Colar tipos de fio em massa"
        colunas="nome · cor (hex) · preço (por kg)"
        exemplo="Polisoft;#7c3aed;28,50"
        onColar={api.bulkTiposFio}
        onUndo={(ids) => Promise.all(ids.map((id) => api.excluirTipoFio(id))).then(() => {})}
        onFechar={() => setColarFio(false)}
        onSalvo={recarregar}
      />}
    </>
  );
}

// Selecionar várias cores e jogar dentro de um tipo de fio de uma vez.
function AgruparFioModal({ cores, onFechar, onSalvo }: { cores: Cor[]; onFechar: () => void; onSalvo: () => void }) {
  const [tipos, setTipos] = useState<TipoFio[]>([]);
  const [fioId, setFioId] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busca, setBusca] = useState("");
  const [salvando, setSalvando] = useState(false);
  useEffect(() => { api.listarTiposFio().then(setTipos).catch(() => {}); }, []);

  const q = busca.trim().toLowerCase();
  const lista = cores.filter((c) => !q || `${c.nome} ${c.codigo || ""} ${c.fio_nome || ""}`.toLowerCase().includes(q));
  const toggle = (nome: string) => setSel((s) => { const n = new Set(s); n.has(nome) ? n.delete(nome) : n.add(nome); return n; });

  async function salvar() {
    if (!fioId) return dialog.alerta("Escolha o tipo de fio.");
    if (!sel.size) return dialog.alerta("Selecione ao menos uma cor.");
    setSalvando(true);
    try {
      const r = await api.atribuirFioCores(fioId, [...sel]);
      onSalvo();
      dialog.alerta(`${r.atualizadas} cor(es) movida(s) para o tipo de fio.`);
    } catch (e) { dialog.alerta((e as Error).message); setSalvando(false); }
  }

  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-hd unica">
          <div className="modal-hd-top">
            <span className="modal-pills"><span className="modal-pill">Agrupar cores num tipo de fio</span></span>
            <button className="modal-x" onClick={onFechar}>✕</button>
          </div>
        </div>
        <div className="pad">
          <Campo label="Tipo de fio de destino *">
            <select value={fioId} onChange={(e) => setFioId(e.target.value)}>
              <option value="">— escolha o tipo de fio —</option>
              {tipos.map((t) => <option key={t.id} value={t.id}>{t.nome}{t.fornecedor_nome ? ` · ${t.fornecedor_nome}` : ""}</option>)}
            </select>
          </Campo>
          <input className="busca-ped" style={{ width: "100%", margin: "8px 0" }} placeholder="🔎 Buscar cor…" value={busca} onChange={(e) => setBusca(e.target.value)} />
          <div className="cad-tiles" style={{ maxHeight: "46vh", overflowY: "auto" }}>
            {lista.map((c) => (
              <div key={c.nome} className={"cad-tile" + (sel.has(c.nome) ? " on" : "")} onClick={() => toggle(c.nome)}>
                <span className="cad-tile-ck">✓</span>
                <span className="cad-tile-nm">{escrita(c.nome)}</span>
                <span className="cad-tile-cd">{c.codigo || ""}</span>
              </div>
            ))}
            {lista.length === 0 && <p className="muted pad">Nenhuma cor.</p>}
          </div>
          <div className="row-gap" style={{ justifyContent: "space-between", marginTop: 14, alignItems: "center" }}>
            <span className="muted" style={{ fontSize: 13 }}>{sel.size} cor(es) selecionada(s)</span>
            <span className="row-gap">
              <button className="btn" onClick={onFechar}>Cancelar</button>
              <button className="btn btn-primary" disabled={salvando} onClick={salvar}>{salvando ? "Salvando…" : "Mover para o fio"}</button>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

function CorModal({ cor, fioInicial, onFechar, onSalvo }: { cor: Cor | null; fioInicial?: string; onFechar: () => void; onSalvo: () => void }) {
  const [nome, setNome] = useState(cor?.nome || "");
  const [codigo, setCodigo] = useState(cor?.codigo || "");
  const [fioId, setFioId] = useState(cor?.fio_id || fioInicial || "");
  const [tipos, setTipos] = useState<TipoFio[]>([]);
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);

  function carregarTipos() {
    api.listarTiposFio().then(setTipos).catch(() => {});
  }
  useEffect(carregarTipos, []);

  async function addTipoFio() {
    const nm = (await dialog.perguntar("Nome do novo tipo de fio:"));
    if (!nm || !nm.trim()) return;
    try {
      const t = await api.salvarTipoFio({ nome: nm.trim(), fornecedor_id: null });
      const ts = await api.listarTiposFio();
      setTipos(ts);
      if (t?.id) setFioId(t.id);
    } catch (e) {
      dialog.alerta((e as Error).message);
    }
  }

  async function salvar() {
    if (!nome.trim()) return setErro("Informe o nome da cor.");
    setSalvando(true); setErro("");
    try {
      await api.salvarCor({
        nome: nome.trim(),
        de: cor && cor.nome !== nome.trim() ? cor.nome : undefined,
        codigo: codigo.trim() || null,
        fio_id: fioId || null,
      });
      onSalvo();
    } catch (e) {
      setErro((e as Error).message);
      setSalvando(false);
    }
  }

  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-hd unica">
          <div className="modal-hd-top">
            <span className="modal-pills"><span className="modal-pill">{cor ? "Editar cor" : "Nova cor"}</span></span>
            <button className="modal-x" onClick={onFechar}>✕</button>
          </div>
        </div>
        <div className="pad">
          {erro && <p className="erro">{erro}</p>}
          <div className="form-grid2">
            <Campo label="Nome da cor *"><input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="ex.: ROMENIA" /></Campo>
            <Campo label="Código"><input value={codigo} onChange={(e) => setCodigo(e.target.value)} placeholder="ex.: 1075" /></Campo>
          </div>
          <Campo label="Tipo de fio">
            <div className="row-gap" style={{ gap: 6 }}>
              <select value={fioId} onChange={(e) => setFioId(e.target.value)} style={{ flex: 1 }}>
                <option value="">— sem tipo de fio —</option>
                {tipos.map((t) => <option key={t.id} value={t.id}>{t.nome}{t.fornecedor_nome ? ` · ${t.fornecedor_nome}` : ""}</option>)}
              </select>
              <button className="btn btn-soft" type="button" title="Adicionar tipo de fio" onClick={addTipoFio}>＋</button>
            </div>
          </Campo>
          <div className="row-gap" style={{ justifyContent: "flex-end", marginTop: 14 }}>
            <button className="btn" onClick={onFechar}>Cancelar</button>
            <button className="btn btn-primary" disabled={salvando} onClick={salvar}>{salvando ? "Salvando…" : "Salvar cor"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════ Aba TIPOS DE FIO ═══════════════════════════
const CORES_FIO = ["#2563eb", "#16a34a", "#9333ea", "#ea580c", "#0891b2", "#dc2626", "#ca8a04", "#64748b"];

// ═══════════════════════════ Aba TAMANHOS ═══════════════════════════
function AbaTamanhos() {
  const [itens, setItens] = useState<Tamanho[]>([]);
  const [colar, setColar] = useState("");
  const [processando, setProcessando] = useState(false);

  function recarregar() {
    api.listarTamanhos().then((ts) => setItens([...ts].sort((a, b) => a.ordem - b.ordem))).catch(() => {});
  }
  useEffect(recarregar, []);

  async function processar() {
    if (!colar.trim()) return;
    setProcessando(true);
    try {
      const r = await api.bulkTamanhos(colar);
      setColar("");
      recarregar();
      dialog.alerta(`${r.criados} tamanho(s) adicionado(s) e ordenado(s).${r.ignorados ? ` ${r.ignorados} já existia(m).` : ""}`);
    } catch (e) {
      dialog.alerta((e as Error).message);
    } finally {
      setProcessando(false);
    }
  }
  async function remover(t: Tamanho) {
    if (!(await dialog.confirmarTexto(`Excluir o tamanho "${t.nome}"?`))) return;
    try { await api.excluirTamanho(t.id); recarregar(); } catch (e) { dialog.alerta((e as Error).message); }
  }

  return (
    <>
      <div className="card pad" style={{ marginBottom: 16 }}>
        <h2>Digite ou cole os tamanhos</h2>
        <p className="muted" style={{ marginTop: 4, marginBottom: 10 }}>Separe do jeito que quiser (vírgula, espaço, linha). Eu padronizo (50X50) e <strong>coloco em ordem</strong> automaticamente.</p>
        <textarea
          value={colar}
          onChange={(e) => setColar(e.target.value)}
          placeholder={"ex.: 50x50, 90x200, 1.20x1.80\n45x45  0.90x1.20  70x250"}
          rows={3}
          style={{ width: "100%", resize: "vertical" }}
        />
        <div className="row-gap" style={{ marginTop: 10, justifyContent: "flex-end" }}>
          <button className="btn btn-primary" disabled={processando || !colar.trim()} onClick={processar}>{processando ? "Processando…" : "✓ Adicionar e ordenar"}</button>
        </div>
      </div>

      <div className="card">
        <table className="table">
          <thead><tr><th className="num">Ordem</th><th>Tamanho</th><th></th></tr></thead>
          <tbody>
            {itens.length === 0 ? (
              <tr><td colSpan={3} className="empty pad">Nenhum tamanho cadastrado ainda.</td></tr>
            ) : itens.map((t) => (
              <tr key={t.id}>
                <td className="num">{t.ordem}</td>
                <td className="strong">{t.nome}</td>
                <td><button className="icon-btn" title="Remover" onClick={() => remover(t)}>✕</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ═══════════════════════════ Aba MATERIAIS ═══════════════════════════
const UNIDADES = ["un", "kg", "g", "m", "cm", "par", "rolo", "pacote", "caixa"];
const CORES_INSUMO = ["#0891b2", "#7c3aed", "#ca8a04", "#16a34a", "#ea580c", "#db2777", "#2563eb", "#dc2626", "#64748b"];

// Cada TIPO de material define suas COLUNAS — e as MESMAS colunas valem no
// formulário, na tabela e no colar em massa. Chaves possíveis: nome, codigo_interno,
// tamanho, cor, codigo, unidade, preco, minimo, fornecedor, status, obs e
// extra:<chave> (campo próprio do tipo, guardado no JSON `extra`).
// Tipos com `colunas` mostram SÓ essas colunas; os demais usam colunasPadrao().
type ColDef = { key: string; label: string; ph?: string; width?: number; default?: string };
// `variacao` = qual campo do material é a "variação" dele na ficha do produto
// (ex.: zíper → comprimento; forro/refil → tamanho; embalagem → medida interna).
const CAMPOS_POR_TIPO: Record<string, { cor?: boolean; campos?: ColDef[]; colunas?: ColDef[]; nomeTemplate?: string; variacao?: string }> = {
  ziper: { variacao: "extra:comprimento", colunas: [
    { key: "nome", label: "Nome", ph: "ex.: Zíper Invisível", width: 190 },
    { key: "cor", label: "Cor do tricô", ph: "ex.: Off White", width: 150 },
    { key: "codigo", label: "Código do fabricante", ph: "ex.: P-296", width: 180 },
    { key: "extra:comprimento", label: "Comprimento", ph: "ex.: 50 cm", width: 110 },
    { key: "unidade", label: "Un", width: 80 },
    { key: "preco", label: "Preço (R$)", ph: "0,64", width: 100 },
    { key: "minimo", label: "Estoque mín.", width: 90 },
    { key: "fornecedor", label: "Fornecedor", width: 160 },
    { key: "status", label: "Status", width: 100 },
  ] },
  etiqueta: { colunas: [
    { key: "nome", label: "Nome", ph: "ex.: Etiqueta 20x75 mm", width: 200 },
    { key: "cor", label: "Cor", ph: "ex.: Off White", width: 140 },
    { key: "tamanho", label: "Tamanho", ph: "ex.: 20X75 MM", width: 130 },
    { key: "unidade", label: "Un", width: 80 },
    { key: "preco", label: "Preço (R$)", ph: "0,14", width: 100 },
    { key: "minimo", label: "Estoque mín.", width: 90 },
    { key: "fornecedor", label: "Fornecedor", width: 160 },
    { key: "status", label: "Status", width: 100 },
  ] },
  forro: { colunas: [
    { key: "nome", label: "Nome", ph: "ex.: Forro TNT", width: 180 },
    { key: "tamanho", label: "Tamanho", ph: "ex.: 50x50", width: 110 },
    { key: "extra:largura", label: "Largura", ph: "ex.: 50 cm", width: 100 },
    { key: "extra:comprimento", label: "Comprimento", ph: "ex.: 50 cm", width: 110 },
    { key: "cor", label: "Cor do Tricô", ph: "ex.: Terracota", width: 140 },
    { key: "extra:cor_forro", label: "Cor do Forro", ph: "ex.: Terracota", width: 140 },
    { key: "preco", label: "Valor Unitário", ph: "R$ 2,35", width: 120 },
    { key: "unidade", label: "Unidade", width: 90 },
    { key: "fornecedor", label: "Fornecedor", width: 160 },
    { key: "minimo", label: "Estoque mín.", width: 90 },
    { key: "status", label: "Status", width: 100 },
  ] },
  refil: { nomeTemplate: "Refil {tamanho}", colunas: [
    { key: "extra:almofada", label: "Tamanho da almofada", ph: "ex.: 45x45", width: 160 },
    { key: "tamanho", label: "Tamanho do refil", ph: "ex.: 50x50 (ou 'Não usa refil')", width: 200 },
    { key: "extra:peso", label: "Peso", ph: "ex.: 300 g", width: 100 },
    { key: "unidade", label: "Un", width: 80 },
    { key: "preco", label: "Preço (R$)", width: 100 },
    { key: "minimo", label: "Estoque mín.", width: 90 },
    { key: "fornecedor", label: "Fornecedor", width: 160 },
    { key: "status", label: "Status", width: 100 },
  ] },
  encarte: { colunas: [
    { key: "nome", label: "Nome do encarte", ph: "ex.: Encarte padrão", width: 180 },
    { key: "tamanho", label: "Tamanho", ph: "ex.: 60x1.50", width: 120 },
    { key: "unidade", label: "Unidade", width: 90 },
    { key: "extra:pedido_minimo", label: "Pedido mínimo", ph: "ex.: 100", width: 110 },
    { key: "preco", label: "Valor", ph: "R$ 0,00", width: 100 },
    { key: "minimo", label: "Estoque mínimo", width: 120 },
    { key: "fornecedor", label: "Fornecedor", width: 160 },
  ] },
  embalagem: { variacao: "extra:medida_interna", colunas: [
    { key: "codigo_interno", label: "Código", ph: "ex.: EMB-001", width: 110 },
    { key: "nome", label: "Descrição", ph: "ex.: Embalagem 50x50", width: 190 },
    { key: "extra:tipo", label: "Tipo", default: "PVC", width: 90 },
    { key: "extra:bolso", label: "Bolso", ph: "ex.: Sim", width: 90 },
    { key: "extra:silk", label: "Silk", ph: "ex.: Sim", width: 90 },
    { key: "extra:medida_fabricante", label: "Medida fabricante", ph: "ex.: 52x52", width: 150 },
    { key: "extra:medida_interna", label: "Medida interna", ph: "ex.: 50x50", width: 150 },
    { key: "preco", label: "Valor", ph: "R$ 0,00", width: 100 },
    { key: "minimo", label: "Estoque mínimo", width: 120 },
    { key: "fornecedor", label: "Fabricante", width: 160 },
  ] },
  enchimento: { colunas: [
    { key: "nome", label: "Tipo de enchimento", ph: "ex.: Fibra siliconada", width: 220 },
    { key: "unidade", label: "Unidade", width: 90, default: "kg" },
    { key: "preco", label: "Preço (R$/kg)", ph: "R$ 0,00", width: 130 },
    { key: "minimo", label: "Estoque mín. (kg)", width: 140 },
    { key: "fornecedor", label: "Fornecedor", width: 160 },
    { key: "status", label: "Status", width: 100 },
  ] },
  tag:       { campos: [{ key: "extra:modelo", label: "Modelo", ph: "ex.: Kraft redonda", width: 160 }] },
  tabuleiro: { campos: [{ key: "extra:medida", label: "Medida", ph: "ex.: 45x45", width: 110 }] },
  linha:     { cor: true },
};
// Colunas padrão (tipos sem layout próprio): campos comuns + cor/extras do cfg.
function colunasPadrao(cfg: { cor?: boolean; campos?: ColDef[] }): ColDef[] {
  const cor = cfg.cor ? [{ key: "cor", label: "Cor", width: 110 }, { key: "codigo", label: "Código", width: 100 }] : [];
  return [
    { key: "nome", label: "Nome", width: 190 },
    { key: "codigo_interno", label: "Cód. interno", width: 100 },
    { key: "tamanho", label: "Tamanho", width: 120 },
    ...cor, ...(cfg.campos || []),
    { key: "unidade", label: "Unidade", width: 90 },
    { key: "preco", label: "Preço (R$)", width: 100 },
    { key: "minimo", label: "Estoque mín.", width: 90 },
    { key: "fornecedor", label: "Fornecedor", width: 170 },
    { key: "status", label: "Status", width: 100 },
    { key: "obs", label: "Observações", width: 200 },
  ];
}
// Valor de exemplo para cada coluna (usado no placeholder do colar em massa).
function exemploColuna(c: ColDef, tipoNome: string): string {
  if (c.default) return c.default;
  switch (c.key) {
    case "nome": return `${tipoNome} exemplo`;
    case "cor": return "Off White";
    case "codigo": return "P-296";
    case "codigo_interno": return "SKU-01";
    case "unidade": return "un";
    case "preco": return c.ph || "0,00";
    case "minimo": return "";
    case "fornecedor": return "Forros Brasil";
    case "status": return "ativo";
    default: return c.key.startsWith("extra:") ? (c.ph || "").replace(/^ex\.:\s*/, "") : "";
  }
}
// Primeira letra maiúscula (mantém o resto como está). Ex.: "off white" → "Off white".
const capFirst = (s: string) => { const t = (s || "").trim(); return t ? t.charAt(0).toUpperCase() + t.slice(1) : t; };
const nBR = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 3 });
const rBR = (v: number) => "R$ " + v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function AbaMateriais() {
  // Insumos CADASTRÁVEIS: cada categoria é uma sub-aba (dinâmica) com sua própria
  // tela e controle de estoque. O submenu do topo faz deep-link via ?mat=<slug>.
  // ?mat=__compras abre a lista de compras (saldo abaixo do mínimo).
  const [sp] = useSearchParams();
  const [cats, setCats] = useState<MaterialCategoriaDef[]>([]);
  const [cat, setCat] = useState<string>(sp.get("mat") || "");
  const [modal, setModal] = useState<MaterialCategoriaDef | "novo" | null>(null);
  const [todos, setTodos] = useState<Material[]>([]);

  function recarregarCats() { return api.listarCategoriasMaterial().then((cs) => { setCats(cs); return cs; }); }
  function recarregarKpis() { api.listarMateriais().then(setTodos).catch(() => {}); }
  useEffect(() => { recarregarCats().then((cs) => { if (!sp.get("mat") && cs[0]) setCat(cs[0].slug); }); recarregarKpis(); /* eslint-disable-next-line */ }, []);
  useEffect(() => { const q = sp.get("mat"); if (q) setCat(q); }, [sp]);

  const nAtivos = todos.filter((m) => m.status !== "inativo").length;
  const nBaixo = todos.filter((m) => (m.minimo || 0) > 0 && (m.saldo || 0) < (m.minimo || 0)).length;
  const valorEstoque = todos.reduce((s, m) => s + (m.saldo || 0) * (m.preco || 0), 0);

  const meta = cats.find((c) => c.slug === cat) || null;
  return (
    <>
      <div className="row-gap" style={{ gap: 10, flexWrap: "wrap", marginBottom: 14 }}>
        <div className="card" style={{ padding: "8px 14px", marginBottom: 0, display: "flex", alignItems: "baseline", gap: 7 }}>
          <span style={{ fontSize: 18, fontWeight: 800 }}>{nAtivos}</span><span className="muted" style={{ fontSize: 12 }}>materiais ativos</span>
        </div>
        <div className="card" style={{ padding: "8px 14px", marginBottom: 0, display: "flex", alignItems: "baseline", gap: 7 }}>
          <span style={{ fontSize: 18, fontWeight: 800, color: nBaixo ? "#dc2626" : undefined }}>{nBaixo}</span><span className="muted" style={{ fontSize: 12 }}>abaixo do mínimo</span>
        </div>
        <div className="card" style={{ padding: "8px 14px", marginBottom: 0, display: "flex", alignItems: "baseline", gap: 7 }}>
          <span style={{ fontSize: 18, fontWeight: 800 }}>{rBR(valorEstoque)}</span><span className="muted" style={{ fontSize: 12 }}>em estoque</span>
        </div>
        <button className="card" title="Ver compras sugeridas" onClick={() => setCat("__compras")}
          style={{ padding: "8px 14px", marginBottom: 0, display: "flex", alignItems: "center", gap: 7, cursor: "pointer", border: "1px solid var(--line)", background: cat === "__compras" ? "#eef2ff" : undefined, color: "inherit" }}>
          <span style={{ fontSize: 18 }}>🛒</span><span style={{ fontWeight: 700 }}>Compras</span>
          {nBaixo > 0 && <span className="chip" style={{ background: "#dc2626", color: "#fff", fontSize: 11, fontWeight: 800 }}>{nBaixo}</span>}
        </button>
      </div>
      <div className="segmented" style={{ marginBottom: 16, flexWrap: "wrap" }}>
        {cats.map((c) => (
          <button type="button" key={c.slug} className={"seg" + (cat === c.slug ? " seg-on" : "")} onClick={() => setCat(c.slug)}>
            <span style={{ display: "inline-block", width: 9, height: 9, borderRadius: "50%", background: c.cor || "#64748b", marginRight: 7 }} />{escrita(c.nome)}
          </button>
        ))}
        <button type="button" className={"seg" + (cat === "__etiquetas" ? " seg-on" : "")} onClick={() => setCat("__etiquetas")}>🏷️ Etiquetas de colar</button>
        <button type="button" className="seg" style={{ fontWeight: 700, color: "#4338ca" }} onClick={() => setModal("novo")}>＋ Novo tipo de material</button>
      </div>

      {cat === "__compras" ? (
        <ComprasMateriais embutido />
      ) : cat === "__etiquetas" ? (
        <EtiquetasColar />
      ) : meta ? (
        <CadastroMaterial
          key={meta.slug} cat={meta} onMudou={recarregarKpis}
          onEditarCat={() => setModal(meta)}
          onExcluirCat={async () => {
            if (!(await dialog.confirmarTexto(`Excluir o material "${meta.nome}"? (só se estiver vazio)`))) return;
            try { await api.excluirCategoriaMaterial(meta.id); const cs = await recarregarCats(); setCat(cs[0]?.slug || ""); }
            catch (e) { dialog.alerta((e as Error).message); }
          }}
        />
      ) : (
        <div className="card pad muted">Escolha um material acima ou crie um novo.</div>
      )}

      {modal && (
        <InsumoModal
          cat={modal === "novo" ? null : modal}
          onFechar={() => setModal(null)}
          onSalvo={(slug) => { setModal(null); recarregarCats(); setCat(slug); }}
        />
      )}
    </>
  );
}

// Modal de cadastro/edição de um INSUMO (categoria de material).
function InsumoModal({ cat, onFechar, onSalvo }: { cat: MaterialCategoriaDef | null; onFechar: () => void; onSalvo: (slug: string) => void }) {
  const [nome, setNome] = useState(cat?.nome || "");
  const [cor, setCor] = useState(cat?.cor || CORES_INSUMO[0]);
  const [icone, setIcone] = useState(cat?.icone || "");
  const [usaCor, setUsaCor] = useState<boolean>(!!cat?.usa_cor);
  async function salvar() {
    if (!nome.trim()) return dialog.alerta("Informe o nome do material.");
    try { const r = await api.salvarCategoriaMaterial({ id: cat?.id, nome: nome.trim(), cor, icone: icone.trim() || null, usa_cor: usaCor }); onSalvo(r.slug); }
    catch (e) { dialog.alerta((e as Error).message); }
  }
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
        <h2 style={{ marginTop: 0 }}>{cat ? "Editar material" : "Novo material"}</h2>
        <p className="muted" style={{ marginTop: -4 }}>Ele aparece sozinho no menu Materiais e como sub-aba.</p>
        <label className="campo"><span className="campo-label">Nome</span>
          <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="ex.: Botão, Linha, Viés" autoFocus spellCheck lang="pt-BR" /></label>
        <label className="campo"><span className="campo-label">Ícone (emoji, opcional)</span>
          <input value={icone} onChange={(e) => setIcone(e.target.value)} placeholder="ex.: 🔘" style={{ width: 90 }} /></label>
        <div className="campo"><span className="campo-label">Cor</span>
          <div className="row-gap" style={{ flexWrap: "wrap", gap: 6 }}>
            {CORES_INSUMO.map((c) => (
              <button key={c} type="button" onClick={() => setCor(c)} title={c}
                style={{ width: 26, height: 26, borderRadius: "50%", background: c, border: cor === c ? "3px solid #0f172a" : "2px solid #fff", boxShadow: "0 0 0 1px #d7dbe3", cursor: "pointer" }} />
            ))}
          </div>
        </div>
        <label className="campo" style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8, padding: "10px 12px", borderRadius: 8, border: "1px solid var(--line)" }}>
          <input type="checkbox" checked={usaCor} onChange={(e) => setUsaCor(e.target.checked)} style={{ width: 18, height: 18 }} />
          <span><b>🎨 Tem cor</b> — os itens deste material têm o campo <b>Cor</b> (ex.: etiqueta da gráfica, zíper).</span>
        </label>
        <div className="row-gap" style={{ justifyContent: "flex-end", marginTop: 18 }}>
          <button className="btn btn-soft" onClick={onFechar}>Cancelar</button>
          <button className="btn btn-primary" onClick={salvar}>{cat ? "Salvar" : "Criar material"}</button>
        </div>
      </div>
    </div>
  );
}

// Tela de cadastro + ESTOQUE de UM insumo. Controla saldo/mínimo/preço p/ compras.
function CadastroMaterial({ cat, onEditarCat, onExcluirCat, onMudou }: { cat: MaterialCategoriaDef; onEditarCat: () => void; onExcluirCat: () => void; onMudou?: () => void }) {
  const categoria = cat.slug, label = cat.nome, catCor = cat.cor || "#64748b";
  const cfg = CAMPOS_POR_TIPO[categoria] || {};
  const colunas: ColDef[] = (() => {
    let base = cfg.colunas || colunasPadrao(cfg);
    // Campo COR por categoria: quando a categoria tem "Tem cor" marcado e ainda não há coluna cor.
    if (cat.usa_cor && !base.some((c) => c.key === "cor")) {
      const corCol: ColDef = { key: "cor", label: "Cor", ph: "ex.: Off White", width: 140 };
      const iN = base.findIndex((c) => c.key === "nome");
      base = iN >= 0 ? [...base.slice(0, iN + 1), corCol, ...base.slice(iN + 1)] : [corCol, ...base];
    }
    // "Pedido mínimo" (quantidade mínima de compra do fornecedor) em TODO tipo de material.
    if (base.some((c) => c.key === "extra:pedido_minimo")) return base;
    const ped: ColDef = { key: "extra:pedido_minimo", label: "Pedido mínimo", ph: "ex.: 100", width: 120 };
    const i = base.findIndex((c) => c.key === "minimo"); // logo após o Estoque mínimo
    return i >= 0 ? [...base.slice(0, i + 1), ped, ...base.slice(i + 1)] : [...base, ped];
  })();
  const temCor = colunas.some((c) => c.key === "cor");
  const extraKeys = colunas.filter((c) => c.key.startsWith("extra:")).map((c) => c.key.slice(6));
  const semNome = !colunas.some((c) => c.key === "nome"); // tipos com nome automático (refil)
  // Valores padrão de coluna (ex.: embalagem tipo = "PVC").
  const colDefaults: Record<string, string> = {};
  for (const c of colunas) if (c.default) colDefaults[c.key] = c.default;
  const extraDefaults: Record<string, string> = {};
  for (const c of colunas) if (c.default && c.key.startsWith("extra:")) extraDefaults[c.key.slice(6)] = c.default;
  // Colar em massa: mesmas colunas do tipo (fornecedor entra por NOME — cria se não existir).
  const bulkCols = colunas.map((c) => c.key);
  const bulkLabels = colunas.map((c) => c.label);
  const bulkLabel = colunas.map((c) => c.label.toLowerCase()).join(" · ");
  const bulkEx = colunas.map((c) => exemploColuna(c, cat.nome)).join(";");
  const [itens, setItens] = useState<Material[]>([]);
  const [fornecedores, setFornecedores] = useState<Fornecedor[]>([]);
  const [editId, setEditId] = useState<string | null>(null);
  const [nome, setNome] = useState("");
  const [tamanho, setTamanho] = useState("");
  const [fornId, setFornId] = useState("");
  const [cor, setCor] = useState("");
  const [codigo, setCodigo] = useState("");
  const [unidade, setUnidade] = useState(colDefaults["unidade"] || "un");
  const [preco, setPreco] = useState("");
  const [minimo, setMinimo] = useState("");
  const [codInterno, setCodInterno] = useState("");
  const [status, setStatus] = useState("ativo");
  const [obs, setObs] = useState("");
  const [extra, setExtra] = useState<Record<string, string>>(extraDefaults);
  const [novoForn, setNovoForn] = useState(false);
  const [entrada, setEntrada] = useState<Material | null>(null);
  const [movTipo, setMovTipo] = useState<"entrada" | "baixa" | "ajuste">("entrada");
  const [extrato, setExtrato] = useState<Material | null>(null);
  const [formOpen, setFormOpen] = useState(false); // modal de cadastro (novo/editar)
  const [colar, setColar] = useState(false);
  const movAbrir = (m: Material, t: "entrada" | "baixa" | "ajuste") => { setMovTipo(t); setEntrada(m); };
  const [sel, setSel] = useState<Set<string>>(new Set()); // seleção p/ alterar em massa
  const [alterar, setAlterar] = useState(false);
  const toggleSel = (id: string) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  // Desfazer a última importação MESMO depois de fechar o modal: guardo os ids
  // criados no localStorage (por tipo). Some quando é desfeita ou substituída.
  const undoKey = `mat-undo-${categoria}`;
  const [undoIds, setUndoIds] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(undoKey) || "[]"); } catch { return []; } });
  function salvarUndo(ids: string[]) { setUndoIds(ids); localStorage.setItem(undoKey, JSON.stringify(ids)); }
  function limparUndo() { setUndoIds([]); localStorage.removeItem(undoKey); }
  async function desfazerImport() {
    if (!undoIds.length) return;
    if (!(await dialog.confirmarTexto(`Desfazer a última importação? Isso apaga os ${undoIds.length} ${label.toLowerCase()}(s) que ela criou.`))) return;
    try { await Promise.all(undoIds.map((id) => api.excluirMaterial(id))); limparUndo(); recarregar(); onMudou?.(); }
    catch (e) { dialog.alerta((e as Error).message); }
  }
  async function excluirTodos() {
    if (!itens.length) return;
    if (!(await dialog.confirmarTexto(`Excluir TODOS os ${itens.length} ${label.toLowerCase()}(s) deste tipo? Não dá pra desfazer.`))) return;
    try { await api.excluirTodosMateriais(categoria); limparUndo(); recarregar(); onMudou?.(); }
    catch (e) { dialog.alerta((e as Error).message); }
  }

  function parseExtra(m: Material): Record<string, string> {
    if (!m.extra) return {};
    try { const o = JSON.parse(m.extra); return o && typeof o === "object" ? o : {}; } catch { return {}; }
  }
  function recarregar() { api.listarMateriais(categoria).then(setItens).catch(() => {}); }
  function recarregarForn() { return api.listarFornecedores().then(setFornecedores).catch(() => {}); }
  useEffect(() => { recarregar(); recarregarForn(); /* eslint-disable-next-line */ }, [categoria]);

  function limpar() {
    setEditId(null); setNome(""); setTamanho(""); setFornId(""); setCor(""); setCodigo("");
    setUnidade(colDefaults["unidade"] || "un"); setPreco(""); setMinimo(""); setCodInterno(""); setStatus("ativo"); setObs(""); setExtra(extraDefaults);
  }
  function editar(m: Material) {
    setEditId(m.id); setNome(m.nome); setTamanho(m.tamanho || ""); setFornId(m.fornecedor_id || "");
    setCor(m.cor || ""); setCodigo(m.codigo || "");
    setUnidade(m.unidade || "un"); setPreco(m.preco != null ? String(m.preco) : ""); setMinimo(m.minimo != null ? String(m.minimo) : "");
    setCodInterno(m.codigo_interno || ""); setStatus(m.status === "inativo" ? "inativo" : "ativo"); setObs(m.obs || ""); setExtra({ ...extraDefaults, ...parseExtra(m) });
    setFormOpen(true);
  }
  function novo() { limpar(); setFormOpen(true); }

  // Lê/escreve o valor de uma coluna sobre os estados individuais.
  function getV(key: string): string {
    if (key.startsWith("extra:")) return extra[key.slice(6)] || "";
    return ({ nome, codigo_interno: codInterno, tamanho, cor, codigo, unidade, preco, minimo, status, obs } as Record<string, string>)[key] ?? "";
  }
  function setV(key: string, v: string) {
    if (key.startsWith("extra:")) { const k = key.slice(6); setExtra((x) => ({ ...x, [k]: v })); return; }
    ({ nome: setNome, codigo_interno: setCodInterno, tamanho: setTamanho, cor: setCor, codigo: setCodigo, unidade: setUnidade, preco: setPreco, minimo: setMinimo, status: setStatus, obs: setObs } as Record<string, (v: string) => void>)[key]?.(v);
  }

  // Nome final: manual (coluna "nome") ou automático via template (ex.: "Refil {tamanho}").
  function nomeFinal(): string {
    if (!semNome) return nome.trim();
    if (!cfg.nomeTemplate) return "";
    return cfg.nomeTemplate.replace(/\{(\w+)\}/g, (_s, k: string) => getV(k) || getV("extra:" + k)).trim();
  }
  async function salvar() {
    const nomeM = nomeFinal();
    if (!nomeM) return dialog.alerta(semNome ? `Preencha os campos do ${label.toLowerCase()}.` : "Informe o nome do material.");
    // extra: só as chaves de coluna deste tipo, sem valores vazios.
    const extraLimpo: Record<string, string> = {};
    for (const k of extraKeys) { const v = (extra[k] || "").trim(); if (v) extraLimpo[k] = v; }
    try {
      await api.salvarMaterial({
        id: editId || undefined, categoria, nome: capFirst(nomeM), tamanho: tamanho.trim() || null, fornecedor_id: fornId || null,
        cor: temCor ? (capFirst(cor) || null) : null, cor_hex: null, codigo: temCor ? (codigo.trim() || null) : null,
        unidade, preco: preco.trim() ? Number(preco.replace(",", ".")) : null, minimo: minimo.trim() ? Number(minimo.replace(",", ".")) : 0,
        codigo_interno: codInterno.trim() || null, status, obs: obs.trim() || null,
        extra: JSON.stringify(extraLimpo),
      });
      limpar(); setFormOpen(false); recarregar(); onMudou?.();
    } catch (e) { dialog.alerta((e as Error).message); }
  }
  async function remover(m: Material) {
    if (!(await dialog.confirmarTexto(`Excluir "${m.nome}${m.tamanho ? " " + m.tamanho : ""}"?`))) return;
    try { await api.excluirMaterial(m.id); if (editId === m.id) limpar(); recarregar(); onMudou?.(); } catch (e) { dialog.alerta((e as Error).message); }
  }
  // Duplicar: carrega os dados no modal como um NOVO cadastro (editId nulo).
  function duplicar(m: Material) {
    editar(m);       // preenche os campos e abre o modal
    setEditId(null); // mas salva como novo
  }

  return (
    <>
      <div className="card pad" style={{ marginBottom: 16 }}>
        <div className="row-gap" style={{ alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <span className="chip" style={{ background: catCor, color: "#fff" }}>{label}</span>
          <span className="muted" style={{ fontSize: 12 }}>{itens.length} item(ns)</span>
          <span style={{ marginLeft: "auto" }} />
          <button className="btn btn-primary" onClick={novo}>＋ Novo {label.toLowerCase()}</button>
          {undoIds.length > 0 && (
            <button className="btn btn-soft" title="Desfazer a última importação (apaga só o que ela criou)" onClick={desfazerImport}
              style={{ color: "#b91c1c", borderColor: "#fca5a5" }}>↩️ Desfazer importação ({undoIds.length})</button>
          )}
          <button className="btn btn-soft" title="Colar vários de uma vez" onClick={() => setColar(true)}>📋 Colar em massa</button>
          {sel.size > 0 && <button className="btn btn-soft" title="Alterar um campo dos selecionados" onClick={() => setAlterar(true)} style={{ color: "#4338ca", borderColor: "#c7d2fe" }}>✏️ Alterar em massa ({sel.size})</button>}
          {itens.length > 0 && <button className="btn btn-soft" title="Excluir todos deste tipo" onClick={excluirTodos} style={{ color: "#b91c1c" }}>🗑 Excluir todos</button>}
          <button className="btn btn-soft" title="Editar este tipo de material (nome, ícone, cor, 'tem cor')" onClick={onEditarCat}>✎ Editar tipo</button>
          <button className="btn" title="Excluir insumo" onClick={onExcluirCat}>🗑</button>
        </div>
      </div>

      <div className="card">
        <table className="table">
          <thead><tr>
            <th style={{ width: 30 }}><input type="checkbox" title="Selecionar todos" checked={itens.length > 0 && sel.size === itens.length}
              onChange={(e) => setSel(e.target.checked ? new Set(itens.map((m) => m.id)) : new Set())} /></th>
            {colunas.map((c) => <th key={c.key} className={c.key === "preco" || c.key === "minimo" ? "num" : undefined}>{c.label}</th>)}
            <th className="num">Estoque</th><th></th>
          </tr></thead>
          <tbody>
            {itens.length === 0 ? (
              <tr><td colSpan={colunas.length + 3} className="empty pad">Nenhum {label.toLowerCase()} cadastrado ainda.</td></tr>
            ) : itens.map((m) => {
              const saldo = m.saldo || 0, min = m.minimo || 0, baixo = min > 0 && saldo < min;
              const mx: Record<string, string> = (() => { try { return m.extra ? JSON.parse(m.extra) : {}; } catch { return {}; } })();
              const inativo = m.status === "inativo";
              const celula = (c: ColDef): React.ReactNode => {
                if (c.key === "nome") return <span className="strong">{escrita(m.nome)}</span>;
                if (c.key === "cor") return m.cor || "—";
                if (c.key === "codigo") return m.codigo ? <span className="chip" style={{ fontFamily: "ui-monospace, monospace" }}>{m.codigo}</span> : "—";
                if (c.key === "codigo_interno") return m.codigo_interno ? <span style={{ fontFamily: "ui-monospace, monospace" }}>{m.codigo_interno}</span> : "—";
                if (c.key === "tamanho") return m.tamanho || "—";
                if (c.key === "unidade") return m.unidade || "—";
                if (c.key === "preco") return m.preco != null ? rBR(m.preco) : "—";
                if (c.key === "minimo") return min > 0 ? nBR(min) : "—";
                if (c.key === "fornecedor") return m.fornecedor_nome || "—";
                if (c.key === "status") return inativo ? <span className="chip" style={{ background: "#e2e8f0", color: "#475569" }}>Inativo</span> : "Ativo";
                if (c.key === "obs") return m.obs || "—";
                if (c.key.startsWith("extra:")) return mx[c.key.slice(6)] || "—";
                return "—";
              };
              return (
                <tr key={m.id} style={inativo ? { opacity: 0.55 } : undefined}>
                  <td><input type="checkbox" checked={sel.has(m.id)} onChange={() => toggleSel(m.id)} /></td>
                  {colunas.map((c) => <td key={c.key} className={c.key === "preco" || c.key === "minimo" ? "num" : undefined}>{celula(c)}</td>)}
                  <td className="num">
                    <span className={baixo ? "mat-saldo-baixo" : ""}>{nBR(saldo)} {m.unidade || ""}</span>
                    {(m.caixas || 0) > 0 && <div className="muted" style={{ fontSize: 10.5 }}>{nBR(m.caixas || 0)} caixa(s)</div>}
                    {min > 0 && <div className="muted" style={{ fontSize: 10.5 }}>mín {nBR(min)}{baixo ? " · repor" : ""}</div>}
                  </td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <div style={{ display: "inline-flex", gap: 6, alignItems: "center", justifyContent: "flex-end" }}>
                      <button className="btn btn-primary" style={{ padding: "5px 12px", fontSize: 12 }} title="Dar entrada, saída ou ajustar o estoque" onClick={() => movAbrir(m, "entrada")}>📦 Estoque</button>
                      <button className="icon-btn" title="Extrato (histórico)" onClick={() => setExtrato(m)}>🕑</button>
                      <button className="icon-btn" title="Editar" onClick={() => editar(m)}>✎</button>
                      <button className="icon-btn" title="Duplicar" onClick={() => duplicar(m)}>⧉</button>
                      <button className="icon-btn" title="Excluir" onClick={() => remover(m)}>🗑</button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {novoForn && <FornecedorRapido onFechar={() => setNovoForn(false)} onSalvo={async (id) => { setNovoForn(false); await recarregarForn(); setFornId(id); }} />}
      {entrada && <MovEstoqueModal material={entrada} inicial={movTipo} onFechar={() => setEntrada(null)} onSalvo={() => { setEntrada(null); recarregar(); onMudou?.(); }} />}

      {formOpen && (
        <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) { limpar(); setFormOpen(false); } }}>
          <div className="modal-card" style={{ maxWidth: 680, width: "min(680px, 96vw)", maxHeight: "90vh", display: "flex", flexDirection: "column" }} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ marginTop: 0, marginBottom: 16 }}>{editId ? `Editar ${label.toLowerCase()}` : `Novo ${label.toLowerCase()}`}</h2>
            <div style={{ overflowY: "auto", display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: 14, paddingRight: 2 }}>
              {colunas.map((c) => {
                const full = c.key === "nome" || c.key === "obs";
                const cel = (inner: React.ReactNode) => (
                  <label className="campo" key={c.key} style={{ margin: 0, gridColumn: full ? "1 / -1" : undefined }}>
                    <span className="campo-label">{c.label}</span>{inner}
                  </label>
                );
                if (c.key === "fornecedor") return cel(
                  <div className="row-gap" style={{ gap: 6 }}>
                    <select value={fornId} onChange={(e) => setFornId(e.target.value)} style={{ flex: 1, minWidth: 0 }}>
                      <option value="">Sem fornecedor</option>
                      {fornecedores.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
                    </select>
                    <button type="button" className="btn btn-soft" title="Novo fornecedor" onClick={() => setNovoForn(true)} style={{ padding: "8px 12px" }}>＋</button>
                  </div>
                );
                if (c.key === "unidade") return cel(
                  <select value={unidade} onChange={(e) => setUnidade(e.target.value)} style={{ width: "100%" }}>
                    {UNIDADES.map((u) => <option key={u} value={u}>{u}</option>)}
                  </select>
                );
                if (c.key === "status") return cel(
                  <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: "100%" }}>
                    <option value="ativo">Ativo</option>
                    <option value="inativo">Inativo</option>
                  </select>
                );
                const decimal = c.key === "preco" || c.key === "minimo" || c.key === "extra:pedido_minimo";
                const corrige = c.key === "nome" || c.key === "cor" || c.key === "obs";
                return cel(
                  <input value={getV(c.key)} onChange={(e) => setV(c.key, e.target.value)} placeholder={c.ph || (c.key === "nome" ? `ex.: ${label}` : "")}
                    inputMode={decimal ? "decimal" : undefined} spellCheck={corrige} lang={corrige ? "pt-BR" : undefined} style={{ width: "100%" }} />
                );
              })}
            </div>
            <div className="row-gap" style={{ justifyContent: "flex-end", marginTop: 18, gap: 8 }}>
              <button className="btn btn-soft" onClick={() => { limpar(); setFormOpen(false); }}>Cancelar</button>
              <button className="btn btn-primary" onClick={salvar}>{editId ? "Salvar" : "＋ Adicionar"}</button>
            </div>
          </div>
        </div>
      )}
      {extrato && <MovimentosMaterialModal material={extrato} onFechar={() => setExtrato(null)} />}
      {alterar && <AlterarMassaModal
        colunas={colunas} ids={[...sel]} fornecedores={fornecedores}
        onFechar={() => setAlterar(false)}
        onSalvo={(n) => { setAlterar(false); setSel(new Set()); recarregar(); onMudou?.(); dialog.alerta(`${n} item(ns) alterado(s).`); }}
      />}
      {colar && <ColarEmMassa
        titulo={`Colar ${label.toLowerCase()} em massa`}
        colunas={bulkLabel}
        exemplo={bulkEx}
        onColar={async (texto) => { const r = await api.bulkMateriais(categoria, texto, { colunas: bulkCols, labels: bulkLabels, nomeTemplate: cfg.nomeTemplate, defaults: colDefaults }); if (r.ids?.length) salvarUndo(r.ids); return r; }}
        onUndo={(ids) => Promise.all(ids.map((id) => api.excluirMaterial(id))).then(() => { limparUndo(); })}
        onFechar={() => setColar(false)}
        onSalvo={() => { recarregar(); onMudou?.(); }}
      />}
    </>
  );
}

// Modal rápido: cadastra um fornecedor sem sair da tela de material.
function FornecedorRapido({ onFechar, onSalvo }: { onFechar: () => void; onSalvo: (id: string) => void }) {
  const [nome, setNome] = useState("");
  const [contato, setContato] = useState("");
  async function salvar() {
    if (!nome.trim()) return dialog.alerta("Informe o nome do fornecedor.");
    try { const r = await api.salvarFornecedor({ nome: nome.trim(), contato: contato.trim() || null, ativo: 1 }); onSalvo(r.id); }
    catch (e) { dialog.alerta((e as Error).message); }
  }
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 400 }} onClick={(e) => e.stopPropagation()}>
        <h2 style={{ marginTop: 0 }}>Novo fornecedor</h2>
        <label className="campo"><span className="campo-label">Nome</span>
          <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="ex.: Coats" autoFocus spellCheck lang="pt-BR" /></label>
        <label className="campo"><span className="campo-label">Contato (opcional)</span>
          <input value={contato} onChange={(e) => setContato(e.target.value)} placeholder="telefone / e-mail" /></label>
        <div className="row-gap" style={{ justifyContent: "flex-end", marginTop: 16 }}>
          <button className="btn btn-soft" onClick={onFechar}>Cancelar</button>
          <button className="btn btn-primary" onClick={salvar}>Salvar</button>
        </div>
      </div>
    </div>
  );
}

// Modal de movimentação de estoque (entrada de compra / baixa / ajuste).
function MovEstoqueModal({ material, inicial, onFechar, onSalvo }: { material: Material; inicial?: "entrada" | "baixa" | "ajuste"; onFechar: () => void; onSalvo: () => void }) {
  const [tipo, setTipo] = useState<"entrada" | "baixa" | "ajuste">(inicial || "entrada");
  const [alvo, setAlvo] = useState<"saldo" | "caixas">("saldo");
  const [qtd, setQtd] = useState("");
  const [motivo, setMotivo] = useState("");
  const un = material.unidade || "";
  const unAlvo = alvo === "caixas" ? "caixas" : (un || "un");
  async function salvar() {
    const q = Number(qtd.replace(",", "."));
    if ((!q || isNaN(q)) && tipo !== "ajuste") return dialog.alerta("Informe a quantidade.");
    if (tipo === "ajuste" && !motivo.trim()) return dialog.alerta("Escreva o motivo do ajuste.");
    try { await api.movMaterial(material.id, { tipo, quantidade: isNaN(q) ? 0 : q, motivo: motivo.trim() || undefined, alvo }); onSalvo(); }
    catch (e) { dialog.alerta((e as Error).message); }
  }
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 430 }} onClick={(e) => e.stopPropagation()}>
        <h2 style={{ marginTop: 0 }}>Estoque · {material.nome}</h2>
        <p className="muted" style={{ marginTop: -4 }}>Saldo: <strong>{nBR(material.saldo || 0)} {un}</strong> · Caixas: <strong>{nBR(material.caixas || 0)}</strong></p>
        <div className="segmented" style={{ marginBottom: 10 }}>
          {(["saldo", "caixas"] as const).map((a) => (
            <button key={a} type="button" className={"seg" + (alvo === a ? " seg-on" : "")} onClick={() => setAlvo(a)}>
              {a === "saldo" ? `Saldo (${un || "un"})` : "Caixas"}
            </button>
          ))}
        </div>
        <div className="segmented" style={{ marginBottom: 12 }}>
          {(["entrada", "baixa", "ajuste"] as const).map((t) => (
            <button key={t} type="button" className={"seg" + (tipo === t ? " seg-on" : "")} onClick={() => setTipo(t)}>
              {t === "entrada" ? "📥 Entrada" : t === "baixa" ? "📤 Baixa" : "⚖️ Ajuste"}
            </button>
          ))}
        </div>
        <label className="campo"><span className="campo-label">{tipo === "ajuste" ? `Novo valor (${unAlvo})` : `Quantidade (${unAlvo})`}</span>
          <input value={qtd} onChange={(e) => setQtd(e.target.value)} placeholder="0" inputMode="decimal" autoFocus /></label>
        <label className="campo"><span className="campo-label">{tipo === "ajuste" ? "Motivo (obrigatório)" : "Motivo (opcional)"}</span>
          <input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder={tipo === "entrada" ? "ex.: compra NF 123" : "ex.: perda / acerto"} /></label>
        <div className="row-gap" style={{ justifyContent: "flex-end", marginTop: 16 }}>
          <button className="btn btn-soft" onClick={onFechar}>Cancelar</button>
          <button className="btn btn-primary" onClick={salvar}>Confirmar</button>
        </div>
      </div>
    </div>
  );
}

// Extrato de movimentos de um material (livro-razão): entradas, baixas e as
// saídas/estornos causados por pedidos (com o nº do pedido).
// criado_em vem em UTC (datetime('now') do SQLite) → mostra no horário de Brasília.
function dataHoraBR(em: string | null | undefined): string {
  const s = (em || "").trim(); if (!s) return "";
  const iso = (s.includes("T") ? s : s.replace(" ", "T")) + (/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? "" : "Z");
  const d = new Date(iso);
  if (isNaN(d.getTime())) return s.replace("T", " ").slice(0, 16);
  return d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function MovimentosMaterialModal({ material, onFechar }: { material: Material; onFechar: () => void }) {
  const [movs, setMovs] = useState<{ tipo: string; quantidade: number; motivo: string | null; pedido_id: string | null; fonte: string | null; criado_em: string }[] | null>(null);
  useEffect(() => { api.movimentosMaterial(material.id).then(setMovs).catch(() => setMovs([])); }, [material.id]);
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
        <h2 style={{ marginTop: 0 }}>Movimentos · {material.nome}</h2>
        {movs == null ? <p className="muted">Carregando…</p> : movs.length === 0 ? <p className="muted">Nenhum movimento ainda.</p> : (
          <div style={{ maxHeight: "60vh", overflowY: "auto" }}>
            <table className="table">
              <thead><tr><th>Data</th><th>Tipo</th><th className="num">Qtd</th><th>Origem / Motivo</th></tr></thead>
              <tbody>
                {movs.map((mv, i) => {
                  const pos = Number(mv.quantidade) >= 0;
                  const origem = mv.pedido_id ? (mv.motivo === "estorno pedido" ? `↩ estorno pedido` : `pedido`) + (mv.fonte === "caixas" ? " · caixas" : "") : (mv.motivo || (mv.fonte === "caixas" ? "caixas" : "—"));
                  return (
                    <tr key={i}>
                      <td className="muted" style={{ fontSize: 12, whiteSpace: "nowrap" }}>{dataHoraBR(mv.criado_em)}</td>
                      <td>{mv.tipo === "entrada" ? "📥 Entrada" : mv.tipo === "baixa" ? "📤 Baixa" : "⚖️ Ajuste"}</td>
                      <td className="num" style={{ color: pos ? "#16a34a" : "#dc2626", fontWeight: 700 }}>{pos ? "+" : ""}{nBR(mv.quantidade)}</td>
                      <td className="muted" style={{ fontSize: 12.5 }}>{origem}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="row-gap" style={{ justifyContent: "flex-end", marginTop: 14 }}>
          <button className="btn btn-soft" onClick={onFechar}>Fechar</button>
        </div>
      </div>
    </div>
  );
}

// Alterar EM MASSA: escolhe UM campo e aplica o mesmo valor a todos os selecionados.
function AlterarMassaModal({ colunas, ids, fornecedores, onFechar, onSalvo }: {
  colunas: ColDef[]; ids: string[]; fornecedores: Fornecedor[]; onFechar: () => void; onSalvo: (n: number) => void;
}) {
  const editaveis = colunas.filter((c) => c.key !== "nome"); // nome não altera em massa
  const [campo, setCampo] = useState(editaveis[0]?.key || "preco");
  const [valor, setValor] = useState("");
  const [salvando, setSalvando] = useState(false);
  const cur = editaveis.find((c) => c.key === campo);
  async function aplicar() {
    setSalvando(true);
    try { const r = await api.alterarMassaMateriais(ids, campo, valor); onSalvo(r.alterados); }
    catch (e) { dialog.alerta((e as Error).message); setSalvando(false); }
  }
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
        <h2 style={{ marginTop: 0 }}>✏️ Alterar em massa</h2>
        <p className="muted" style={{ marginTop: -4 }}>Muda <strong>um campo</strong> nos <strong>{ids.length}</strong> itens selecionados.</p>
        <label className="campo"><span className="campo-label">Campo</span>
          <select value={campo} onChange={(e) => { setCampo(e.target.value); setValor(""); }}>
            {editaveis.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
        </label>
        <label className="campo"><span className="campo-label">Novo valor {cur ? `(${cur.label})` : ""}</span>
          {campo === "unidade" ? (
            <select value={valor} onChange={(e) => setValor(e.target.value)}>
              {UNIDADES.map((u) => <option key={u} value={u}>{u}</option>)}
            </select>
          ) : campo === "status" ? (
            <select value={valor} onChange={(e) => setValor(e.target.value)}>
              <option value="ativo">Ativo</option><option value="inativo">Inativo</option>
            </select>
          ) : campo === "fornecedor" ? (
            <>
              <input list="forn-massa" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="digite ou escolha (cria se for novo)" spellCheck lang="pt-BR" autoFocus />
              <datalist id="forn-massa">{fornecedores.map((f) => <option key={f.id} value={f.nome} />)}</datalist>
            </>
          ) : (
            <input value={valor} onChange={(e) => setValor(e.target.value)}
              inputMode={campo === "preco" || campo === "minimo" ? "decimal" : undefined}
              placeholder={campo === "preco" ? "0,00" : cur?.ph || ""} autoFocus />
          )}
        </label>
        <p className="muted" style={{ fontSize: 12 }}>Deixar em branco limpa o campo (exceto unidade/status).</p>
        <div className="row-gap" style={{ justifyContent: "flex-end", marginTop: 16 }}>
          <button className="btn btn-soft" onClick={onFechar}>Cancelar</button>
          <button className="btn btn-primary" onClick={aplicar} disabled={salvando}>{salvando ? "Aplicando…" : `Aplicar a ${ids.length}`}</button>
        </div>
      </div>
    </div>
  );
}

// ── Ordem de compra: nossos dados (persistidos), fornecedor e itens → impressão ──
type Empresa = { nome: string; cnpj: string; endereco: string; telefone: string; email: string; logo: string };
const EMPRESA_KEY = "empresa-compras";
const EMPRESA_PADRAO: Empresa = {
  nome: "Big Tricot LTDA",
  cnpj: "37.177.019/0001-18",
  endereco: "R. Iracy da Costa Pereira, 264 – Dei Fiori – Monte Sião/MG – CEP 37580-000",
  telefone: "(35) 3633-0984",
  email: "",
  logo: "",
};
function getEmpresa(): Empresa {
  try {
    const e = JSON.parse(localStorage.getItem(EMPRESA_KEY) || "null");
    if (e && typeof e === "object") {
      // só sobrescreve o padrão com campos NÃO vazios que o usuário salvou
      const merged = { ...EMPRESA_PADRAO };
      for (const k of Object.keys(EMPRESA_PADRAO) as (keyof Empresa)[]) if (e[k]) merged[k] = e[k];
      return merged;
    }
  } catch { /* ignore */ }
  return { ...EMPRESA_PADRAO };
}
const escHtml = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));

function imprimirOrdemCompra(emp: Empresa, forn: Fornecedor | null, fornNome: string, itens: CompraSugestao[], autoPrint = true) {
  const hoje = new Date();
  const p2 = (n: number) => String(n).padStart(2, "0");
  const data = `${p2(hoje.getDate())}/${p2(hoje.getMonth() + 1)}/${hoje.getFullYear()}`;
  const numero = `OC-${hoje.getFullYear()}${p2(hoje.getMonth() + 1)}${p2(hoje.getDate())}-${p2(hoje.getHours())}${p2(hoje.getMinutes())}`;
  const linhas = itens.map((m, i) => {
    const qtd = m.faltam || 0, unit = m.preco || 0, tot = qtd * unit;
    return `<tr><td class="c">${i + 1}</td><td>${escHtml(m.nome)}${m.tamanho ? " · " + escHtml(m.tamanho) : ""}${m.cor ? " · " + escHtml(m.cor) : ""}${(m.codigo || m.codigo_interno) ? ` <span class="cod">${escHtml(m.codigo || m.codigo_interno)}</span>` : ""}</td><td class="c">${escHtml(m.unidade || "")}</td><td class="r b">${nBR(qtd)}</td><td class="r">${unit ? rBR(unit) : "—"}</td><td class="r">${unit ? rBR(tot) : "—"}</td></tr>`;
  }).join("");
  const total = itens.reduce((s, m) => s + (m.preco || 0) * (m.faltam || 0), 0);
  const li = (label: string, val: unknown) => val ? `<div><span class="lbl">${label}:</span> ${escHtml(val)}</div>` : "";
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${numero}</title><style>
    *{box-sizing:border-box}body{font-family:Arial,Helvetica,sans-serif;color:#1f2937;margin:24px;font-size:13px}
    .top{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #4338ca;padding-bottom:12px}
    .logo{font-family:Georgia,'Times New Roman',serif;font-weight:700;font-size:26px;letter-spacing:1px;color:#4338ca;line-height:1}
    .logosub{font-size:10px;letter-spacing:4px;color:#6b7280;margin:2px 0 8px}
    .rz{font-weight:700;font-size:15px}.oc{text-align:right}.oc .t{font-size:18px;font-weight:800}
    .box{border:1px solid #d1d5db;border-radius:8px;padding:12px 14px;margin-top:16px}
    .box h2{margin:0 0 8px;font-size:12px;text-transform:uppercase;letter-spacing:.5px;color:#6b7280}
    .lbl{color:#6b7280}table{width:100%;border-collapse:collapse;margin-top:16px}
    th,td{border:1px solid #d1d5db;padding:7px 9px}th{background:#eef2ff;text-align:left;font-size:11px;text-transform:uppercase;color:#3730a3}
    td.c{text-align:center}td.r{text-align:right}td.b{font-weight:700}
    .cod{font-family:monospace;background:#f3f4f6;padding:1px 5px;border-radius:4px;font-size:11px}
    tfoot td{font-weight:800;background:#f9fafb}
    .ass{margin-top:48px;display:flex;justify-content:space-between;gap:40px}
    .ass div{flex:1;border-top:1px solid #9ca3af;text-align:center;padding-top:6px;color:#6b7280;font-size:12px}
    @media print{body{margin:0}.noprint{display:none}}
  </style></head><body>
    <div class="top">
      <div>
        ${emp.logo ? `<img src="${escHtml(emp.logo)}" alt="logo" style="max-height:74px;max-width:260px;margin-bottom:6px">` : `<div class="logo">BIG TRICOT</div><div class="logosub">HOME DECOR</div>`}
        <div class="rz">${escHtml(emp.nome || "Big Tricot LTDA")}</div>
        ${li("CNPJ", emp.cnpj)}${emp.endereco ? `<div>${escHtml(emp.endereco)}</div>` : ""}<div>${[emp.telefone, emp.email].filter(Boolean).map(escHtml).join(" · ")}</div>
      </div>
      <div class="oc"><div class="t">ORDEM DE COMPRA</div><div class="lbl">Nº ${numero}</div><div class="lbl">Data: ${data}</div></div>
    </div>
    <div class="box"><h2>Fornecedor</h2><div><strong>${escHtml(fornNome)}</strong></div>${li("Contato", forn?.contato)}${li("Telefone", forn?.telefone)}${li("E-mail", forn?.email)}${li("CNPJ", forn?.cnpj)}</div>
    <table><thead><tr><th style="width:36px">#</th><th>Material</th><th style="width:56px">Un</th><th style="width:90px">Qtde</th><th style="width:100px">Vlr unit.</th><th style="width:110px">Total</th></tr></thead>
      <tbody>${linhas}</tbody>
      <tfoot><tr><td colspan="5" class="r">Total estimado</td><td class="r">${rBR(total)}</td></tr></tfoot></table>
    <div class="ass"><div>Comprador</div><div>Fornecedor</div></div>
    <div class="noprint" style="margin-top:24px;text-align:center"><button onclick="window.print()" style="padding:10px 18px;font-size:14px;background:#4338ca;color:#fff;border:none;border-radius:8px;cursor:pointer">🖨️ Imprimir / Salvar PDF</button></div>
  </body></html>`;
  const w = window.open("", "_blank");
  if (!w) { dialog.alerta("Permita pop-ups para gerar a ordem de compra."); return; }
  w.document.write(html); w.document.close(); w.focus();
  if (autoPrint) setTimeout(() => { try { w.print(); } catch { /* ignore */ } }, 400);
}

// Modal: edita e persiste os NOSSOS dados usados no cabeçalho da ordem de compra.
function EmpresaModal({ onFechar }: { onFechar: () => void }) {
  const [e, setE] = useState<Empresa>(getEmpresa());
  const set = (p: Partial<Empresa>) => setE((o) => ({ ...o, ...p }));
  function salvar() { localStorage.setItem(EMPRESA_KEY, JSON.stringify({ ...e, nome: (e.nome || "Big Tricot").trim() })); onFechar(); }
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 460 }} onClick={(ev) => ev.stopPropagation()}>
        <h2 style={{ marginTop: 0 }}>Nossos dados (cabeçalho da ordem)</h2>
        <p className="muted" style={{ marginTop: -4 }}>Aparecem no topo de toda ordem de compra. Ficam salvos neste navegador.</p>
        <div className="campo"><span className="campo-label">Logotipo</span>
          <div className="row-gap" style={{ alignItems: "center", gap: 12 }}>
            {e.logo
              ? <img src={e.logo} alt="logo" style={{ maxHeight: 54, maxWidth: 180, border: "1px solid #e2e8f0", borderRadius: 6, padding: 4 }} />
              : <span className="muted" style={{ fontSize: 12 }}>Nenhum (usa o texto BIG TRICOT)</span>}
            <label className="btn btn-soft" style={{ cursor: "pointer" }}>
              {e.logo ? "Trocar" : "Enviar logo"}
              <input type="file" accept="image/*" style={{ display: "none" }} onChange={(ev) => {
                const file = ev.target.files?.[0]; if (!file) return;
                const rd = new FileReader(); rd.onload = () => set({ logo: String(rd.result || "") }); rd.readAsDataURL(file);
              }} />
            </label>
            {e.logo && <button type="button" className="btn btn-soft" onClick={() => set({ logo: "" })}>Remover</button>}
          </div>
        </div>
        <label className="campo"><span className="campo-label">Nome / Razão social</span><input value={e.nome} onChange={(ev) => set({ nome: ev.target.value })} spellCheck lang="pt-BR" /></label>
        <label className="campo"><span className="campo-label">CNPJ</span><input value={e.cnpj} onChange={(ev) => set({ cnpj: ev.target.value })} placeholder="00.000.000/0001-00" /></label>
        <label className="campo"><span className="campo-label">Endereço</span><input value={e.endereco} onChange={(ev) => set({ endereco: ev.target.value })} spellCheck lang="pt-BR" /></label>
        <label className="campo"><span className="campo-label">Telefone</span><input value={e.telefone} onChange={(ev) => set({ telefone: ev.target.value })} /></label>
        <label className="campo"><span className="campo-label">E-mail</span><input value={e.email} onChange={(ev) => set({ email: ev.target.value })} /></label>
        <div className="row-gap" style={{ justifyContent: "flex-end", marginTop: 16 }}>
          <button className="btn btn-soft" onClick={onFechar}>Cancelar</button>
          <button className="btn btn-primary" onClick={salvar}>Salvar</button>
        </div>
      </div>
    </div>
  );
}


// Etiquetas de colar (em Materiais): escolhe um produto e, por TAMANHO (recolhido,
// abre no clique), define a quantidade por COR. Controla ESTOQUE: mostra o saldo,
// dá entrada (recebido da gráfica) e gera o pedido pra gráfica. Dá pra add cor/tamanho.
function EtiquetasColar() {
  const [modelos, setModelos] = useState<Modelo[]>([]);
  const [nome, setNome] = useState("");
  const [tams, setTams] = useState<string[]>([]);
  const [coresP, setCoresP] = useState<string[]>([]);
  const [refP, setRefP] = useState("");
  const [saldos, setSaldos] = useState<Record<string, number>>({}); // "tam|cor" → saldo
  const [padrao, setPadrao] = useState("100");
  const [qtdMap, setQtdMap] = useState<Record<string, number>>({});
  const [aberto, setAberto] = useState<Set<string>>(new Set());
  const [carregando, setCarregando] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => { api.listarModelos().then(setModelos).catch(() => {}); }, []);
  function carregarSaldos(prod: string) {
    api.listarEstoqueEtiquetas(prod).then((rows) => {
      const s: Record<string, number> = {};
      const tSet = new Set<string>(), cSet = new Set<string>();
      for (const r of rows) { s[r.tamanho + "|" + r.cor] = r.saldo; tSet.add(r.tamanho); cSet.add(r.cor); }
      setSaldos(s);
      // inclui tamanhos/cores que só existem no estoque (não perde combinações já usadas)
      setTams((ts) => [...new Set([...ts, ...tSet])]);
      setCoresP((cs) => [...new Set([...cs, ...cSet])]);
    }).catch(() => {});
  }
  useEffect(() => {
    if (!nome) { setTams([]); setCoresP([]); setRefP(""); setSaldos({}); setQtdMap({}); setAberto(new Set()); return; }
    setCarregando(true);
    api.obterModelo(nome)
      .then((m) => { setTams(m.tamanhos.map((t) => t.tamanho)); setCoresP(m.cores); setRefP(m.ref || ""); setQtdMap({}); setAberto(new Set()); carregarSaldos(nome); })
      .catch(() => {}).finally(() => setCarregando(false));
  }, [nome]);

  const nPadrao = Math.max(0, Math.trunc(Number(padrao.replace(",", ".")) || 0));
  const chave = (t: string, c: string) => t + "|" + c;
  const qDe = (t: string, c: string) => { const v = qtdMap[chave(t, c)]; return v == null ? nPadrao : v; };
  const setQ = (t: string, c: string, v: string) => { const n = Math.max(0, Math.trunc(Number(v.replace(",", ".")) || 0)); setQtdMap((m) => ({ ...m, [chave(t, c)]: n })); };
  const saldoDe = (t: string, c: string) => saldos[chave(t, c)] || 0;
  const saldoTam = (t: string) => coresP.reduce((s, c) => s + saldoDe(t, c), 0);
  const pedidoTam = (t: string) => coresP.reduce((s, c) => s + qDe(t, c), 0);
  const toggleTam = (t: string) => setAberto((s) => { const n = new Set(s); n.has(t) ? n.delete(t) : n.add(t); return n; });
  const combos = tams.flatMap((t) => coresP.map((c) => ({ t, c, q: qDe(t, c) }))).filter((x) => x.q > 0);
  const total = combos.reduce((s, x) => s + x.q, 0);

  async function addCor() { const c = (await dialog.perguntar("Nova cor para as etiquetas:")); const nc = (c || "").trim(); if (nc && !coresP.includes(nc)) setCoresP((cs) => [...cs, nc]); }
  async function addTam() { const t = (await dialog.perguntar("Novo tamanho para as etiquetas:")); const nt = (t || "").trim().toUpperCase(); if (nt && !tams.includes(nt)) { setTams((ts) => [...ts, nt]); setAberto((s) => new Set(s).add(nt)); } }
  const preencherTudo = () => { const m: Record<string, number> = {}; for (const t of tams) for (const c of coresP) m[chave(t, c)] = nPadrao; setQtdMap(m); };

  async function darEntrada() {
    const itens = combos.map((x) => ({ tamanho: x.t, cor: x.c, quantidade: x.q }));
    if (!itens.length) { setMsg("Preencha as quantidades para dar entrada."); return; }
    if (!(await dialog.confirmarTexto(`Dar entrada de ${total} etiqueta(s) no estoque (recebido da gráfica)?`))) return;
    try { const r = await api.entradaEtiquetas(nome, itens); setMsg(`✓ Entrada de ${total} etiqueta(s) em ${r.itens} combinação(ões).`); carregarSaldos(nome); }
    catch (e) { setMsg("Erro: " + (e as Error).message); }
  }
  function gerarPedido() {
    const emp = getEmpresa();
    const linhas = combos.map((x) => `<tr><td>${nome}</td><td>${x.t}</td><td>${x.c}</td><td class="q">${x.q}</td></tr>`).join("");
    const logo = emp.logo ? `<img src="${emp.logo}" style="max-height:54px">` : `<div class="big">BIG TRICOT</div>`;
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Pedido de etiquetas — ${nome}</title><style>
      *{box-sizing:border-box} body{font-family:Arial,Helvetica,sans-serif;margin:0;padding:22px;color:#111}
      .hd{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #111;padding-bottom:12px;margin-bottom:14px}
      .big{font-weight:900;font-size:22px} .emp{font-size:11.5px;color:#333;line-height:1.5;margin-top:4px}
      .t{font-weight:900;font-size:17px} .sub{font-size:12px;color:#444;margin-top:2px}
      table{width:100%;border-collapse:collapse;margin-top:8px;font-size:12.5px}
      th,td{border:1px solid #bbb;padding:6px 9px;text-align:left} th{background:#f1f5f9} td.q{text-align:right;font-weight:700}
      tfoot td{font-weight:800;background:#f8fafc}
    </style></head><body>
      <div class="hd"><div>${logo}<div class="emp">${emp.nome}<br>CNPJ: ${emp.cnpj}<br>${emp.endereco}<br>Tel: ${emp.telefone}</div></div>
        <div style="text-align:right"><div class="t">PEDIDO DE ETIQUETAS</div><div class="sub">Etiqueta de colar · ${nome}${refP ? " · Ref " + refP : ""}</div></div></div>
      <table><thead><tr><th>Produto</th><th>Tamanho</th><th>Cor</th><th class="q">Qtd</th></tr></thead>
        <tbody>${linhas}</tbody>
        <tfoot><tr><td colspan="3">Total de etiquetas</td><td class="q">${total}</td></tr></tfoot></table>
      <script>window.onload=function(){window.print()}</script></body></html>`;
    const w = window.open("", "_blank");
    if (w) { w.document.write(html); w.document.close(); }
  }

  return (
    <div className="card pad">
      <div className="row-gap" style={{ alignItems: "center", marginBottom: 10, flexWrap: "wrap" }}>
        <strong>Etiquetas de colar</strong>
        <span className="muted" style={{ fontSize: 13 }}>Estoque por tamanho e cor. Clique num tamanho pra abrir. Entrada = recebido da gráfica.</span>
      </div>
      <div className="form-grid2">
        <Campo label="Produto">
          <select value={nome} onChange={(e) => { setMsg(""); setNome(e.target.value); }}>
            <option value="">— escolha o produto —</option>
            {modelos.map((m) => <option key={m.nome} value={m.nome}>{escrita(m.nome)}{m.ref ? ` · ${m.ref}` : ""}</option>)}
          </select>
        </Campo>
        <Campo label="Quantidade padrão">
          <span className="row-gap" style={{ gap: 8, alignItems: "center" }}>
            <input inputMode="numeric" value={padrao} onChange={(e) => setPadrao(e.target.value)} style={{ width: 90 }} />
            <button type="button" className="btn btn-soft" style={{ padding: "5px 10px", fontSize: 12 }} onClick={preencherTudo} disabled={!nome}>Preencher tudo</button>
          </span>
        </Campo>
      </div>

      {!nome ? (
        <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>Escolha um produto.</p>
      ) : carregando ? (
        <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>Carregando…</p>
      ) : (
        <>
          {msg && <p style={{ fontSize: 13, marginTop: 10, color: msg.startsWith("Erro") ? "#dc2626" : "#16a34a", fontWeight: 600 }}>{msg}</p>}
          <div className="row-gap" style={{ alignItems: "center", gap: 8, margin: "10px 0", flexWrap: "wrap" }}>
            <button type="button" className="btn btn-soft" onClick={addTam}>＋ Novo tamanho</button>
            <button type="button" className="btn btn-soft" onClick={addCor}>＋ Nova cor</button>
            <span className="muted" style={{ fontSize: 12.5, marginLeft: "auto" }}>0 = não pede. Em branco usa o padrão.</span>
          </div>
          {tams.length === 0 || coresP.length === 0 ? (
            <p className="muted" style={{ fontSize: 13 }}>Sem tamanhos/cores. Use <strong>＋ Novo tamanho</strong> e <strong>＋ Nova cor</strong>.</p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {tams.map((t) => {
                const on = aberto.has(t);
                return (
                  <div key={t} className="card" style={{ overflow: "hidden" }}>
                    <button type="button" onClick={() => toggleTam(t)} style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, padding: "11px 14px", background: on ? "#6366f122" : "transparent", border: "none", cursor: "pointer", font: "inherit", textAlign: "left" }}>
                      <span style={{ fontWeight: 800, fontSize: 13, color: "#4338ca" }}>{on ? "▾" : "▸"}</span>
                      <span style={{ fontWeight: 800 }}>{t}</span>
                      <span className="muted" style={{ fontSize: 12, marginLeft: "auto" }}>estoque: <strong>{saldoTam(t)}</strong> · pedido: <strong>{pedidoTam(t)}</strong></span>
                    </button>
                    {on && (
                      <div style={{ overflowX: "auto", borderTop: "1px solid var(--line)" }}>
                        <table className="table">
                          <thead><tr><th>Cor</th><th className="num">Estoque</th><th className="num">Pedir / Entrada</th></tr></thead>
                          <tbody>
                            {coresP.map((c) => {
                              const sal = saldoDe(t, c);
                              return (
                                <tr key={c}>
                                  <td className="strong">{escrita(c)}</td>
                                  <td className="num" style={{ color: sal <= 0 ? "#94a3b8" : undefined }}>{sal}</td>
                                  <td className="num"><input className="num" inputMode="numeric" value={String(qDe(t, c))} onChange={(e) => setQ(t, c, e.target.value)} style={{ width: 72 }} /></td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          <div className="row-gap" style={{ alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 14 }}>
            <span className="muted" style={{ fontSize: 13 }}><strong>{combos.length}</strong> combinação(ões) · <strong>{total}</strong> etiquetas</span>
            <button type="button" className="btn btn-soft" style={{ marginLeft: "auto" }} disabled={total === 0} onClick={darEntrada}>⬇️ Dar entrada (recebido)</button>
            <button type="button" className="btn btn-primary" disabled={total === 0} onClick={gerarPedido}>🛒 Gerar pedido p/ gráfica</button>
          </div>
        </>
      )}
    </div>
  );
}

// Lista de COMPRAS: materiais abaixo do mínimo, agrupados por fornecedor.
// Medida/especificação do material para a descrição da ordem: usa o Tamanho; se não
// tiver (ex.: embalagem, que guarda a medida nos campos extras), pega do extra.
function medidaMaterial(m: CompraSugestao): string | null {
  if (m.tamanho && m.tamanho.trim()) return m.tamanho.trim();
  try {
    const ex = m.extra ? (JSON.parse(m.extra) as Record<string, unknown>) : {};
    const v = ex.medida_interna || ex.medida || ex.medida_fabricante || ex.almofada || ex.comprimento || "";
    const s = String(v).trim();
    return s || null;
  } catch { return null; }
}

export function ComprasMateriais({ embutido = false }: { embutido?: boolean } = {}) {
  const [itens, setItens] = useState<CompraSugestao[]>([]);
  const [carregou, setCarregou] = useState(false);
  const [fornecedores, setFornecedores] = useState<Fornecedor[]>([]);
  const [busca, setBusca] = useState("");
  const [maxi, setMaxi] = useState(false);
  const [cfgAberta, setCfgAberta] = useState(false);          // janela de configurações (Testar WhatsApp · Nossos dados)
  const [empresaModal, setEmpresaModal] = useState(false);
  const [qtd, setQtd] = useState<Record<string, string>>({}); // "comprar" editável por item
  const [fora, setFora] = useState<Set<string>>(new Set());   // itens desmarcados (não comprar)
  const [fechados, setFechados] = useState<Set<string>>(new Set()); // fornecedores recolhidos
  const [enviar, setEnviar] = useState<{ forn: string; itens: CompraSugestao[] } | null>(null); // janela "criar ordem p/ aprovação"
  const [enviando, setEnviando] = useState(false);
  const [testarPop, setTestarPop] = useState(false); // janela "testar WhatsApp" (escolher o que enviar)
  const [testando, setTestando] = useState(false);
  function carregar() {
    api.comprasMateriais().then((r) => { setItens(r); setCarregou(true); }).catch(() => setCarregou(true));
  }
  useEffect(() => {
    carregar();
    api.listarFornecedores().then(setFornecedores).catch(() => {});
  }, []);

  const incluido = (m: CompraSugestao) => !fora.has(m.id);
  const toggle = (id: string) => setFora((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const qtdDe = (m: CompraSugestao) => {
    const raw = qtd[m.id];
    const n = raw != null ? Number(raw.replace(",", ".")) : (m.faltam || 0);
    return isNaN(n) ? 0 : n;
  };
  const custoItem = (m: CompraSugestao) => incluido(m) ? (m.preco || 0) * qtdDe(m) : 0;
  const nomeMat = (m: CompraSugestao) => `${m.nome}${m.tamanho ? ` · ${m.tamanho}` : ""}${m.cor ? ` · ${m.cor}` : ""}`;

  // agrupa por fornecedor (mantém ordem de chegada, que já vem ordenada); a busca filtra material OU fornecedor
  const q = busca.trim().toLowerCase();
  const visiveis = q ? itens.filter((m) => nomeMat(m).toLowerCase().includes(q) || (m.fornecedor_nome || "Sem fornecedor").toLowerCase().includes(q)) : itens;
  const grupos: { forn: string; itens: CompraSugestao[] }[] = [];
  for (const m of visiveis) {
    const forn = m.fornecedor_nome || "Sem fornecedor";
    let g = grupos.find((x) => x.forn === forn);
    if (!g) { g = { forn, itens: [] }; grupos.push(g); }
    g.itens.push(m);
  }
  // Rodapé: o que está marcado (com quantidade > 0) em TODA a lista
  const marcados = itens.filter((m) => incluido(m) && qtdDe(m) > 0);
  const totalGeral = marcados.reduce((s, m) => s + custoItem(m), 0);
  const fornSel = new Set(marcados.map((m) => m.fornecedor_nome || "Sem fornecedor")).size;

  // Monta a ordem do grupo com o que está marcado e a quantidade editada.
  function gerar(g: { forn: string; itens: CompraSugestao[] }, autoPrint: boolean) {
    const escolhidos = g.itens.filter(incluido).map((m) => ({ ...m, faltam: qtdDe(m) })).filter((m) => m.faltam > 0);
    if (!escolhidos.length) { dialog.avisar("Marque ao menos um item (com quantidade maior que zero)."); return; }
    const fid = g.itens[0]?.fornecedor_id;
    const f = fid ? fornecedores.find((x) => x.id === fid) || null : null;
    imprimirOrdemCompra(getEmpresa(), f, g.forn, escolhidos, autoPrint);
  }

  // Cria a ordem de compra no sistema (status "aguardando aprovação"). NÃO envia no
  // WhatsApp agora: quem envia é o gestor, na tela "Ordens de compra", depois de aprovar.
  async function criarOrdem(g: { forn: string; itens: CompraSugestao[] }) {
    const escolhidos = g.itens.filter(incluido).map((m) => ({ ...m, faltam: qtdDe(m) })).filter((m) => m.faltam > 0);
    if (!escolhidos.length) { dialog.avisar("Marque ao menos um item (com quantidade maior que zero)."); return; }
    setEnviando(true);
    try {
      const emp = getEmpresa();
      const fid = g.itens[0]?.fornecedor_id;
      const f = fid ? fornecedores.find((x) => x.id === fid) || null : null;
      const r = await api.criarOrdemCompra({
        fornecedor: g.forn, fornecedor_id: fid || null,
        empresa: { nome: emp.nome, cnpj: emp.cnpj, endereco: emp.endereco, telefone: emp.telefone, email: emp.email },
        fornecedorDados: { nome: g.forn, contato: f?.contato || "", telefone: f?.telefone || "", email: f?.email || "", cnpj: f?.cnpj || "" },
        forma_pagamento: f?.forma_pagamento || "",
        itens: escolhidos.map((m) => ({ nome: m.nome, tamanho: medidaMaterial(m), cor: m.cor, codigo: m.codigo || m.codigo_interno, unidade: m.unidade, saldo: m.saldo, minimo: m.minimo, material_id: m.id, qtd: m.faltam, preco: m.preco })),
      });
      setEnviar(null);
      if (r.ok) dialog.sucesso(`Ordem ${r.numero} criada para aprovação do gestor.`, `${r.aviso ? "O gestor foi avisado no WhatsApp." : "Não consegui avisar no WhatsApp — confira o número do gestor e a conexão."} Ela aparece em Ordens de Compra; ao aprovar, o PDF vai para o WhatsApp.`);
      else dialog.erro("Não consegui criar a ordem.");
    } catch (e) {
      dialog.erro("Não consegui criar a ordem.", (e as Error).message);
    } finally {
      setEnviando(false);
    }
  }

  const Ic = ({ d, s = 15 }: { d: string; s?: number }) => (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">{d.split("|").map((p, i) => <path key={i} d={p} />)}</svg>
  );
  const DI = {
    search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z|M20 20l-3.2-3.2", refresh: "M21 12a9 9 0 1 1-2.6-6.4|M21 3v6h-6",
    max: "M8 3H5a2 2 0 0 0-2 2v3|M16 3h3a2 2 0 0 1 2 2v3|M8 21H5a2 2 0 0 1-2-2v-3|M16 21h3a2 2 0 0 0 2-2v-3",
    gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z|M12 3v3|M12 18v3|M3 12h3|M18 12h3|M5.6 5.6l2.1 2.1|M16.3 16.3l2.1 2.1|M5.6 18.4l2.1-2.1|M16.3 7.7l2.1-2.1",
    x: "M18 6 6 18|M6 6l12 12", chev: "M9 6l6 6-6 6", eye: "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z|M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
    cart: "M6 6h15l-1.5 9h-12z|M6 6 5 3H2|M9 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2z|M18 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2z",
  };

  return (
    <div className={embutido ? "cmp-embed" : "cmp-pg"} style={embutido ? { height: "calc(100vh - 230px)", minHeight: 420, display: "flex", flexDirection: "column" } : { flex: "1 1 auto", minHeight: 0, display: "flex", flexDirection: "column" }}>
      <div className={"tnv" + (embutido ? " tnv-app" : "")} style={embutido ? undefined : { display: "contents" }}>
        <div className={"cmp-root" + (maxi ? " cmp-max" : "")} style={{ display: "flex", flexDirection: "column", flex: "1 1 auto", minHeight: 0 }}>
          <div className="tnv-tools">
            <label className="tnv-search"><Ic d={DI.search} s={16} /><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por material ou fornecedor…" /></label>
            <button className="tnv-tbtn ic" onClick={carregar} title="Atualizar"><Ic d={DI.refresh} />Atualizar</button>
            <button className={"tnv-tbtn ic" + (maxi ? " on" : "")} onClick={() => setMaxi((v) => !v)} title="Maximizar área de trabalho"><Ic d={DI.max} />Maximizar</button>
            <button className="tnv-tbtn ic" onClick={() => setCfgAberta(true)} title="Testar WhatsApp e dados da empresa"><Ic d={DI.gear} />Configurações</button>
            <span className="rm-hint">Edite as quantidades e marque o que comprar. Cada fornecedor recebe uma ordem individual.</span>
          </div>

          <div className="tnv-tblbox" style={{ borderTop: "1px solid var(--line)" }}>
            <div className="tnv-scroll">
              <table className="tnv-grid cmp-tbl" style={{ width: "100%" }}>
                <colgroup><col style={{ width: "44px" }} /><col /><col style={{ width: "130px" }} /><col style={{ width: "130px" }} /><col style={{ width: "140px" }} /><col style={{ width: "70px" }} /><col style={{ width: "140px" }} /><col style={{ width: "150px" }} /></colgroup>
                <thead>
                  <tr>
                    <th /><th><div className="thin">Material</div></th><th className="r"><div className="thin">Saldo atual</div></th><th className="r"><div className="thin">Estoque mínimo</div></th>
                    <th className="r"><div className="thin">Quantidade a comprar</div></th><th><div className="thin">Unid.</div></th><th className="r"><div className="thin">Custo unit. est.</div></th><th className="r"><div className="thin">Custo total est.</div></th>
                  </tr>
                </thead>
                <tbody>
                  {!carregou ? (
                    <tr><td colSpan={8}><div className="tnv-vaz2">Carregando…</div></td></tr>
                  ) : grupos.length === 0 ? (
                    <tr><td colSpan={8}><div className="tnv-vaz2">{itens.length === 0 ? "— nenhum material abaixo do estoque mínimo: tudo em dia" : "— nenhum resultado para a busca"}</div></td></tr>
                  ) : grupos.map((g) => {
                    const total = g.itens.reduce((s, m) => s + custoItem(m), 0);
                    const sel = g.itens.filter((m) => incluido(m) && qtdDe(m) > 0).length;
                    const todos = g.itens.every(incluido);
                    const aberto = !fechados.has(g.forn);
                    return (
                      <Fragment key={g.forn}>
                        <tr className="cmp-grp">
                          <td colSpan={8}>
                            <div className="cmp-grp-in">
                              <button className={"cmp-chev" + (aberto ? " open" : "")} title={aberto ? "Recolher" : "Expandir"} onClick={() => setFechados((s) => { const n = new Set(s); n.has(g.forn) ? n.delete(g.forn) : n.add(g.forn); return n; })}><Ic d={DI.chev} s={15} /></button>
                              <input type="checkbox" title="Marcar / desmarcar todos os materiais deste fornecedor" checked={todos}
                                onChange={(e) => setFora((s) => { const n = new Set(s); g.itens.forEach((m) => e.target.checked ? n.delete(m.id) : n.add(m.id)); return n; })} />
                              <span className="nm">{g.forn}</span>
                              <span className="rs">{sel} de {g.itens.length} item(ns) selecionado(s) · <b>{rBR(total)}</b></span>
                              <span className="sp" />
                              <button className="ds-btn ds-sm ds-sec" title="Abrir sem imprimir (pré-visualizar)" onClick={() => gerar(g, false)}><Ic d={DI.eye} s={14} />Visualizar</button>
                              <button className="ds-btn ds-sm ds-pri" title="Criar a ordem e enviar para o gestor aprovar" onClick={() => setEnviar(g)}>Criar ordem para aprovação</button>
                            </div>
                          </td>
                        </tr>
                        {aberto && g.itens.map((m, i) => {
                          const on = incluido(m);
                          const baixo = m.minimo != null && (m.saldo || 0) < (m.minimo || 0);
                          return (
                            <tr key={m.id} className={(i % 2 ? "alt" : "") + (on ? "" : " cmp-off")}>
                              <td className="ck"><input type="checkbox" checked={on} onChange={() => toggle(m.id)} /></td>
                              <td><span className="tnv-cli" title={nomeMat(m)}>{nomeMat(m)}</span></td>
                              <td className="r"><span className={"tnv-num" + (baixo ? " cmp-baixo" : "")}>{nBR(m.saldo || 0)}</span></td>
                              <td className="r"><span className="tnv-num">{nBR(m.minimo || 0)}</span></td>
                              <td className="r"><input className="cmp-in" value={qtd[m.id] ?? String(m.faltam ?? 0)} onChange={(e) => setQtd((qq) => ({ ...qq, [m.id]: e.target.value }))} inputMode="decimal" disabled={!on} /></td>
                              <td><span className="tnv-parte">{m.unidade || "—"}</span></td>
                              <td className="r"><span className="tnv-num">{m.preco != null ? rBR(m.preco) : "—"}</span></td>
                              <td className="r"><span className="tnv-num cmp-tot">{m.preco != null ? rBR(custoItem(m)) : "—"}</span></td>
                            </tr>
                          );
                        })}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="tnv-foot cmp-foot">
            <span>Fornecedores selecionados: <b>{fornSel}</b></span>
            <span>Materiais selecionados: <b>{marcados.length}</b></span>
            <span className="sp" />
            <span className="cmp-total">Valor total estimado: <b>{rBR(totalGeral)}</b></span>
          </div>
        </div>
      </div>

      {/* Janela: Configurações (Testar WhatsApp · Nossos dados) */}
      {cfgAberta && (
        <div className="ds-dlg-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) setCfgAberta(false); }}>
          <div className="ds-pw" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="ds-pw-t"><span className="ds-pw-tt">Configurações de compras</span><button className="ds-pw-x" title="fechar" onClick={() => setCfgAberta(false)}><Ic d={DI.x} s={14} /></button></div>
            <div className="ds-pw-sub">Opções auxiliares das compras sugeridas.</div>
            <div className="ds-pw-b cmp-cfg">
              <div className="cmp-cfg-i">
                <div><b>Testar WhatsApp</b><span>Envia um teste no WhatsApp só com os itens marcados na lista.</span></div>
                <button className="ds-btn ds-sm ds-out" onClick={() => { setCfgAberta(false); setTestarPop(true); }}>Testar WhatsApp</button>
              </div>
              <div className="cmp-cfg-i">
                <div><b>Nossos dados</b><span>Dados da empresa que aparecem no cabeçalho da ordem de compra.</span></div>
                <button className="ds-btn ds-sm ds-out" onClick={() => { setCfgAberta(false); setEmpresaModal(true); }}>Nossos dados</button>
              </div>
            </div>
            <div className="ds-df"><button className="ds-btn ds-sec" onClick={() => setCfgAberta(false)}>Fechar</button></div>
          </div>
        </div>
      )}
      {empresaModal && <EmpresaModal onFechar={() => setEmpresaModal(false)} />}
      {enviar && (
        <div className="ds-dlg-bg" onMouseDown={(e) => { if (e.target === e.currentTarget && !enviando) setEnviar(null); }}>
          <div className="ds-pw" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="ds-pw-t"><span className="ds-pw-tt">Criar ordem de compra</span><button className="ds-pw-x" title="fechar" disabled={enviando} onClick={() => setEnviar(null)}><Ic d={DI.x} s={14} /></button></div>
            <div className="ds-pw-sub">{enviar.forn} · {enviar.itens.filter(incluido).filter((m) => qtdDe(m) > 0).length} item(ns)</div>
            <div className="ds-pw-b">
              <p style={{ margin: 0, fontSize: 13.5, color: "var(--ds-ink-2)", lineHeight: 1.5 }}>
                A ordem entra como <b>“aguardando aprovação”</b> em <b>Ordens de Compra</b>. O gestor revisa, pode ajustar e, ao <b>aprovar</b>, o sistema envia o PDF no WhatsApp. Nada é enviado ao fornecedor agora.
              </p>
            </div>
            <div className="ds-df">
              <button className="ds-btn ds-sec" disabled={enviando} onClick={() => { const g = enviar; setEnviar(null); gerar(g, false); }}>Só visualizar</button>
              <button className="ds-btn ds-pri" disabled={enviando} onClick={() => criarOrdem(enviar)}>{enviando ? "Criando…" : "Criar para aprovação"}</button>
            </div>
          </div>
        </div>
      )}
      {testarPop && (() => {
        const idsT = itens.filter(incluido).map((m) => m.id);
        const porForn = grupos.map((g) => ({ forn: g.forn, n: g.itens.filter(incluido).length })).filter((x) => x.n > 0);
        async function enviarTeste() {
          setTestando(true);
          try {
            const r = await api.testarAvisoEstoque(idsT);
            setTestarPop(false);
            if (r.ok) dialog.sucesso(`Enviado para o WhatsApp ${r.numero}.`, `${r.materiais} item(ns).`);
            else dialog.avisar("Não enviou.", `${r.motivo || "falha"}. Confira o número e a conexão do WhatsApp.`);
          } catch (e) { dialog.erro("Não consegui enviar o teste.", (e as Error).message); }
          finally { setTestando(false); }
        }
        return (
          <div className="ds-dlg-bg" onMouseDown={(e) => { if (e.target === e.currentTarget && !testando) setTestarPop(false); }}>
            <div className="ds-pw" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
              <div className="ds-pw-t"><span className="ds-pw-tt">Testar WhatsApp</span><button className="ds-pw-x" title="fechar" disabled={testando} onClick={() => setTestarPop(false)}><Ic d={DI.x} s={14} /></button></div>
              <div className="ds-pw-sub">Envia só os itens <b>marcados</b> na lista. Desmarque o que não quer no teste.</div>
              <div className="ds-pw-b">
                {idsT.length === 0 ? (
                  <div className="ds-pw-erro" style={{ marginTop: 0 }}>Nenhum item marcado. Marque ao menos um na lista para testar.</div>
                ) : (
                  <table className="ds-rt"><thead><tr><th>Fornecedor</th><th className="n">Itens marcados</th></tr></thead><tbody>
                    {porForn.map((x) => <tr key={x.forn}><td className="b">{x.forn}</td><td className="n">{x.n}</td></tr>)}
                    <tr className="ds-tot"><td>Total</td><td className="n">{idsT.length}</td></tr>
                  </tbody></table>
                )}
              </div>
              <div className="ds-df">
                <button className="ds-btn ds-sec" disabled={testando} onClick={() => setTestarPop(false)}>Cancelar</button>
                <button className="ds-btn ds-pri" disabled={testando || idsT.length === 0} onClick={enviarTeste}>{testando ? "Enviando…" : "Enviar teste"}</button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

// ═══════════════════════════ Aba FORNECEDORES ═══════════════════════════
function AbaFornecedores() {
  const [itens, setItens] = useState<Fornecedor[]>([]);
  const [busca, setBusca] = useState("");
  const [modal, setModal] = useState<{ f: Partial<Fornecedor> } | null>(null);
  const [colar, setColar] = useState(false);
  const [formasModal, setFormasModal] = useState(false);

  function recarregar() {
    api.listarFornecedores().then(setItens).catch(() => {});
  }
  useEffect(recarregar, []);

  async function remover(f: Fornecedor) {
    if (!(await dialog.confirmarTexto(`Excluir o fornecedor "${f.nome}"?`))) return;
    try { await api.excluirFornecedor(f.id); recarregar(); } catch (e) { dialog.alerta((e as Error).message); }
  }

  const filtro = busca.trim().toLowerCase();
  const filtrados = itens.filter((f) => !filtro || `${f.nome} ${f.contato || ""} ${f.cnpj || ""}`.toLowerCase().includes(filtro));

  return (
    <>
      <div className="row-gap" style={{ marginBottom: 12, flexWrap: "wrap", alignItems: "center" }}>
        <input className="busca-ped" placeholder="🔎 Buscar fornecedor…" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <button className="btn btn-soft" style={{ marginLeft: "auto" }} onClick={() => setFormasModal(true)}>💳 Formas de pagamento</button>
        <button className="btn btn-soft" onClick={() => setColar(true)}>📋 Colar em massa</button>
        <button className="btn btn-primary" onClick={() => setModal({ f: { nome: "", ativo: 1 } })}>＋ Novo fornecedor</button>
      </div>

      <div className="card">
        <table className="table">
          <thead><tr><th>Nome</th><th>Contato</th><th>Telefone</th><th>CNPJ</th><th></th></tr></thead>
          <tbody>
            {filtrados.length === 0 ? (
              <tr><td colSpan={5} className="empty pad">Nenhum fornecedor cadastrado ainda.</td></tr>
            ) : filtrados.map((f) => (
              <tr key={f.id} style={{ cursor: "pointer" }} onClick={() => setModal({ f })}>
                <td className="strong">{f.nome}</td>
                <td>{f.contato || "—"}</td>
                <td>{f.telefone || "—"}</td>
                <td>{f.cnpj || "—"}</td>
                <td style={{ whiteSpace: "nowrap" }}>
                  <button className="icon-btn" title="Duplicar" onClick={(e) => { e.stopPropagation(); setModal({ f: { ...f, id: undefined, nome: (f.nome || "") + " (cópia)" } }); }}>⧉</button>
                  <button className="icon-btn" title="Excluir" onClick={(e) => { e.stopPropagation(); remover(f); }}>✕</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {modal && <FornecedorModal fornecedor={modal.f} onFechar={() => setModal(null)} onSalvo={() => { setModal(null); recarregar(); }} />}
      {formasModal && <FormasPagamentoModal onFechar={() => setFormasModal(false)} />}
      {colar && <ColarEmMassa
        titulo="Colar fornecedores em massa"
        colunas="nome · contato · telefone · e-mail"
        exemplo="Coats;João;(11) 99999-0000;joao@coats.com"
        onColar={api.bulkFornecedores}
        onUndo={(ids) => Promise.all(ids.map((id) => api.excluirFornecedor(id))).then(() => {})}
        onFechar={() => setColar(false)}
        onSalvo={recarregar}
      />}
    </>
  );
}

function FornecedorModal({ fornecedor, onFechar, onSalvo }: { fornecedor: Partial<Fornecedor>; onFechar: () => void; onSalvo: () => void }) {
  const [f, setF] = useState<Partial<Fornecedor>>(fornecedor);
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [formas, setFormas] = useState<FormaPagamento[]>([]);
  const set = (patch: Partial<Fornecedor>) => setF((o) => ({ ...o, ...patch }));

  useEffect(() => { api.listarFormasPagamento().then((l) => setFormas(l.filter((x) => x.ativo !== 0))).catch(() => {}); }, []);

  async function salvar() {
    if (!f.nome?.trim()) return setErro("Informe o nome do fornecedor.");
    setSalvando(true); setErro("");
    try {
      await api.salvarFornecedor({ ...f, nome: capFirst(f.nome || "") });
      onSalvo();
    } catch (e) {
      setErro((e as Error).message);
      setSalvando(false);
    }
  }

  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-hd unica">
          <div className="modal-hd-top">
            <span className="modal-pills"><span className="modal-pill">{f.id ? "Editar fornecedor" : "Novo fornecedor"}</span></span>
            <button className="modal-x" onClick={onFechar}>✕</button>
          </div>
        </div>
        <div className="pad">
          {erro && <p className="erro">{erro}</p>}
          <div className="form-grid2">
            <Campo label="Nome *"><input value={f.nome || ""} onChange={(e) => set({ nome: e.target.value })} placeholder="ex.: Fios do Sul" spellCheck lang="pt-BR" /></Campo>
            <Campo label="Contato"><input value={f.contato || ""} onChange={(e) => set({ contato: e.target.value })} placeholder="pessoa de contato" /></Campo>
            <Campo label="Telefone"><input value={f.telefone || ""} onChange={(e) => set({ telefone: e.target.value })} placeholder="(00) 00000-0000" /></Campo>
            <Campo label="E-mail"><input value={f.email || ""} onChange={(e) => set({ email: e.target.value })} placeholder="contato@fornecedor.com" /></Campo>
            <Campo label="CNPJ"><input value={f.cnpj || ""} onChange={(e) => set({ cnpj: e.target.value })} placeholder="00.000.000/0000-00" /></Campo>
            <Campo label="Forma de pagamento">
              <select value={f.forma_pagamento || ""} onChange={(e) => set({ forma_pagamento: e.target.value })}>
                <option value="">— nenhuma —</option>
                {formas.map((fp) => <option key={fp.id} value={fp.nome}>{fp.nome}</option>)}
                {f.forma_pagamento && !formas.some((fp) => fp.nome === f.forma_pagamento) && (
                  <option value={f.forma_pagamento}>{f.forma_pagamento}</option>
                )}
              </select>
            </Campo>
          </div>
          <Campo label="Observação"><textarea value={f.observacao || ""} onChange={(e) => set({ observacao: e.target.value })} rows={2} /></Campo>
          <div className="row-gap" style={{ justifyContent: "flex-end", marginTop: 14 }}>
            <button className="btn" onClick={onFechar}>Cancelar</button>
            <button className="btn btn-primary" disabled={salvando} onClick={salvar}>{salvando ? "Salvando…" : "Salvar fornecedor"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Gerenciar Formas de pagamento (lista usada no fornecedor e na ordem) ──────
function FormasPagamentoModal({ onFechar }: { onFechar: () => void }) {
  const [itens, setItens] = useState<FormaPagamento[]>([]);
  const [nova, setNova] = useState("");
  const [busy, setBusy] = useState(false);

  function recarregar() { api.listarFormasPagamento().then(setItens).catch(() => {}); }
  useEffect(recarregar, []);

  async function adicionar() {
    const nome = nova.trim();
    if (!nome) return;
    setBusy(true);
    try { await api.salvarFormaPagamento({ nome, ordem: (itens[itens.length - 1]?.ordem || itens.length) + 1 }); setNova(""); recarregar(); }
    catch (e) { dialog.alerta((e as Error).message); }
    finally { setBusy(false); }
  }
  async function renomear(f: FormaPagamento) {
    const nome = (await dialog.perguntar("Nome da forma de pagamento:", f.nome));
    if (nome === null) return;
    const n = nome.trim(); if (!n) return;
    try { await api.salvarFormaPagamento({ id: f.id, nome: n, ordem: f.ordem, ativo: f.ativo }); recarregar(); }
    catch (e) { dialog.alerta((e as Error).message); }
  }
  async function remover(f: FormaPagamento) {
    if (!(await dialog.confirmarTexto(`Excluir a forma de pagamento "${f.nome}"?`))) return;
    try { await api.excluirFormaPagamento(f.id); recarregar(); } catch (e) { dialog.alerta((e as Error).message); }
  }

  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-hd unica">
          <div className="modal-hd-top">
            <span className="modal-pills"><span className="modal-pill">💳 Formas de pagamento</span></span>
            <button className="modal-x" onClick={onFechar}>✕</button>
          </div>
        </div>
        <div className="pad">
          <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>Essas formas aparecem pra escolher no cadastro do fornecedor e na ordem de compra.</p>
          <div className="row-gap" style={{ gap: 8, marginBottom: 12 }}>
            <input value={nova} placeholder="ex.: 28/45, Boleto 30 dias…" style={{ flex: 1 }}
              onChange={(e) => setNova(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") adicionar(); }} />
            <button className="btn btn-primary" disabled={busy || !nova.trim()} onClick={adicionar}>＋ Adicionar</button>
          </div>
          <table className="table">
            <tbody>
              {itens.length === 0 ? (
                <tr><td className="empty pad">Nenhuma forma cadastrada ainda.</td></tr>
              ) : itens.map((f) => (
                <tr key={f.id}>
                  <td className="strong">{f.nome}</td>
                  <td style={{ whiteSpace: "nowrap", textAlign: "right" }}>
                    <button className="icon-btn" title="Renomear" onClick={() => renomear(f)}>✏️</button>
                    <button className="icon-btn" title="Excluir" onClick={() => remover(f)}>✕</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row-gap" style={{ justifyContent: "flex-end", marginTop: 14 }}>
            <button className="btn btn-primary" onClick={onFechar}>Pronto</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Operadores (lista pré-salva usada ao iniciar produção) ────────────────────
function OperadoresCadastro() {
  const [itens, setItens] = useState<{ id: string; nome: string; setor: string | null }[]>([]);
  const [nome, setNome] = useState("");
  const [senha, setSenha] = useState("");
  const [setor, setSetor] = useState("");
  const [colar, setColar] = useState(false);

  function recarregar() {
    api.listarOperadores().then(setItens).catch(() => {});
  }
  useEffect(recarregar, []);

  async function adicionar() {
    if (!nome.trim() || !senha.trim()) {
      dialog.alerta("Informe nome e senha.");
      return;
    }
    try {
      await api.salvarOperador({ nome: capFirst(nome), senha: senha.trim(), setor: setor || undefined });
      setNome("");
      setSenha("");
      setSetor("");
      recarregar();
    } catch (e) {
      dialog.alerta((e as Error).message);
    }
  }
  async function remover(id: string) {
    await api.removerOperador(id);
    recarregar();
  }

  const SETORES = ["tecelagem", "passadoria", "corte", "costura", "revisao", "estoque", "expedicao"];

  return (
    <>
      <div className="card pad" style={{ marginBottom: 16 }}>
        <div className="row-gap" style={{ alignItems: "center" }}>
          <h2 style={{ margin: 0 }}>Novo operador</h2>
          <button className="btn btn-soft" style={{ marginLeft: "auto" }} onClick={() => setColar(true)}>📋 Colar em massa</button>
        </div>
        <p className="muted" style={{ fontSize: 13, marginTop: 4 }}>
          Ao iniciar uma produção, a pessoa seleciona o nome e digita a senha. Deixe o setor em branco
          para liberar em todos os setores.
        </p>
        <div className="row-gap" style={{ marginTop: 12, flexWrap: "wrap" }}>
          <input placeholder="Nome do operador" value={nome} onChange={(e) => setNome(e.target.value)} spellCheck lang="pt-BR" style={{ minWidth: 200 }} />
          <input placeholder="Senha" type="text" value={senha} onChange={(e) => setSenha(e.target.value)} style={{ minWidth: 140 }} />
          <select value={setor} onChange={(e) => setSetor(e.target.value)} style={{ minWidth: 160 }}>
            <option value="">Todos os setores</option>
            {SETORES.map((s) => (
              <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>
            ))}
          </select>
          <button className="btn btn-primary" onClick={adicionar}>＋ Adicionar</button>
        </div>
      </div>

      <table className="table">
        <thead>
          <tr>
            <th>Operador</th>
            <th>Setor</th>
            <th>Senha</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {itens.length === 0 && (
            <tr>
              <td colSpan={4} className="muted">Nenhum operador cadastrado ainda.</td>
            </tr>
          )}
          {itens.map((o) => (
            <tr key={o.id}>
              <td data-label="Operador"><strong>{o.nome}</strong></td>
              <td data-label="Setor">{o.setor ? o.setor.charAt(0).toUpperCase() + o.setor.slice(1) : "Todos"}</td>
              <td data-label="Senha">••••</td>
              <td>
                <button className="icon-btn" title="Duplicar" onClick={() => { setNome(o.nome + " (cópia)"); setSetor(o.setor || ""); setSenha(""); if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" }); }}>⧉</button>
                <button className="icon-btn" title="Remover" onClick={() => remover(o.id)}>✕</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {colar && <ColarEmMassa
        titulo="Colar operadores em massa"
        colunas="nome · senha · setor"
        exemplo="Maria;1234;costura"
        onColar={api.bulkOperadores}
        onUndo={(ids) => Promise.all(ids.map((id) => api.removerOperador(id))).then(() => {})}
        onFechar={() => setColar(false)}
        onSalvo={recarregar}
      />}
    </>
  );
}

// ── Interruptor (toggle) no padrão do sistema ─────────────────────────────────
function Sw({ on, onClick, titulo }: { on: boolean; onClick: () => void; titulo?: string }) {
  return (
    <button type="button" className={"sw" + (on ? " on" : " off")} onClick={onClick} title={titulo} aria-pressed={on} />
  );
}

type SetorRow = { id: string; nome: string; ativo: boolean; ordem: number; temTela: boolean; usuarios: number; usuarios_nomes: string[] };

// ── SETORES ───────────────────────────────────────────────────────────────────
function SetoresCadastro() {
  const [itens, setItens] = useState<SetorRow[]>([]);
  const [nome, setNome] = useState("");
  const [editId, setEditId] = useState<string | null>(null);
  const [verUsuarios, setVerUsuarios] = useState<Record<string, boolean>>({});

  function recarregar() { api.listarSetores().then(setItens).catch(() => {}); }
  useEffect(recarregar, []);

  async function salvar() {
    const n = nome.trim();
    if (!n) return dialog.alerta("Informe o nome do setor.");
    try {
      await api.salvarSetor({ id: editId || undefined, nome: n });
      setNome(""); setEditId(null); recarregar();
    } catch (e) { dialog.alerta((e as Error).message); }
  }
  async function ativar(s: SetorRow) {
    try { await api.ativarSetor(s.id, !s.ativo); recarregar(); } catch (e) { dialog.alerta((e as Error).message); }
  }
  async function remover(s: SetorRow) {
    if (s.usuarios > 0) return dialog.alerta(`"${s.nome}" tem ${s.usuarios} usuário(s) vinculado(s). Setor com usuários/histórico não pode ser apagado — apenas desativado.`);
    if (!(await dialog.confirmarTexto(`Apagar o setor "${s.nome}"? (sem usuários vinculados)`))) return;
    try {
      const r = await api.excluirSetor(s.id);
      if (r.error) return dialog.alerta(r.desativar ? `Setor em uso por ${r.usuarios} usuário(s). Desative em vez de apagar.` : r.error);
      recarregar();
    } catch (e) { dialog.alerta((e as Error).message); }
  }

  return (
    <>
      <div className="card pad" style={{ marginBottom: 16 }}>
        <h2>{editId ? "Renomear setor" : "Novo setor"}</h2>
        <p className="muted" style={{ fontSize: 13, marginTop: 4 }}>
          Cadastre os setores da empresa. Setor com usuários ou histórico não pode ser apagado — apenas <strong>desativado</strong>.
        </p>
        <div className="row-gap" style={{ marginTop: 12, flexWrap: "wrap" }}>
          <input placeholder="Nome do setor" value={nome} onChange={(e) => setNome(e.target.value)} style={{ minWidth: 240 }} onKeyDown={(e) => e.key === "Enter" && salvar()} />
          <button className="btn btn-primary" onClick={salvar}>{editId ? "Salvar" : "＋ Adicionar"}</button>
          {editId && <button className="btn" onClick={() => { setEditId(null); setNome(""); }}>Cancelar</button>}
        </div>
      </div>

      <div className="card">
        <table className="table">
          <thead><tr><th>Setor</th><th>Status</th><th>Usuários</th><th></th></tr></thead>
          <tbody>
            {itens.length === 0 && <tr><td colSpan={4} className="muted">Nenhum setor ainda.</td></tr>}
            {itens.map((s) => (
              <tr key={s.id} style={{ opacity: s.ativo ? 1 : 0.6 }}>
                <td data-label="Setor"><strong>{s.nome}</strong>{!s.temTela && <span className="chip" style={{ marginLeft: 6, fontSize: 10 }}>sem tela</span>}</td>
                <td data-label="Status">
                  {s.ativo
                    ? <span className="chip" style={{ background: "#ecfdf5", color: "#047857" }}>● ativo</span>
                    : <span className="chip" style={{ background: "#fee2e2", color: "#b91c1c" }}>○ inativo</span>}
                </td>
                <td data-label="Usuários">
                  <span className="chip" style={{ background: "#eef2ff", color: "#4338ca", cursor: s.usuarios > 0 ? "pointer" : "default" }} onClick={() => s.usuarios > 0 && setVerUsuarios((v) => ({ ...v, [s.id]: !v[s.id] }))}>
                    {s.usuarios} usuário{s.usuarios === 1 ? "" : "s"}{s.usuarios > 0 ? (verUsuarios[s.id] ? " ▲" : " ▼") : ""}
                  </span>
                  {verUsuarios[s.id] && s.usuarios_nomes.length > 0 && (
                    <div className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>{s.usuarios_nomes.join(", ")}</div>
                  )}
                </td>
                <td>
                  <div className="acts">
                    <button className="act edit" title="Renomear setor" onClick={() => { setEditId(s.id); setNome(s.nome); }}><span className="act-ic">✎</span><span className="act-tx">Editar</span></button>
                    {s.ativo
                      ? <button className="act warn" title="Desativar setor" onClick={() => ativar(s)}><span className="act-ic">⏸</span><span className="act-tx">Desativar</span></button>
                      : <button className="act ok" title="Ativar setor" onClick={() => ativar(s)}><span className="act-ic">▶</span><span className="act-tx">Ativar</span></button>}
                    <button className="act danger" title="Apagar (só sem usuários)" onClick={() => remover(s)}><span className="act-ic">✕</span><span className="act-tx">Excluir</span></button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ── USUÁRIOS + PERMISSÕES (somente admin) ─────────────────────────────────────
type AcessoMap = Record<string, { ver: boolean; editar: boolean }>;
const labelGeral = (k: string) => TELAS_GERAIS.find((t) => t.key === k)?.label || PAGINAS.find((p) => p.key === k)?.label || k;

function UsuariosCadastro() {
  const [itens, setItens] = useState<Usuario[]>([]);
  const [setores, setSetores] = useState<SetorRow[]>([]);
  const [editId, setEditId] = useState<string | null>(null);
  const [aberto, setAberto] = useState(false);           // formulário aberto?

  // identidade
  const [nome, setNome] = useState("");
  const [usuario, setUsuario] = useState("");
  const [senha, setSenha] = useState("");
  const [admin, setAdmin] = useState(false);
  // acesso
  const [principal, setPrincipal] = useState("");
  const [acesso, setAcesso] = useState<AcessoMap>({});
  const [gerais, setGerais] = useState<Set<string>>(new Set());
  const [funcoes, setFuncoes] = useState<Set<string>>(new Set());
  const [catAberta, setCatAberta] = useState<Record<string, boolean>>({ pedidos: true });

  function recarregar() {
    api.listarUsuarios().then(setItens).catch(() => {});
    api.listarSetores().then(setSetores).catch(() => {});
  }
  useEffect(recarregar, []);

  const setoresAtivos = () => setores.filter((s) => s.ativo);
  const nomeSetor = (id: string | null | undefined) => setores.find((s) => s.id === id)?.nome || (id || "—");

  function limpar() {
    setEditId(null); setAberto(false);
    setNome(""); setUsuario(""); setSenha(""); setAdmin(false);
    setPrincipal(""); setAcesso({}); setGerais(new Set()); setFuncoes(new Set()); setCatAberta({ pedidos: true });
  }
  function novo() {
    limpar(); setAberto(true);
    // novo usuário começa sem nada marcado (o gestor escolhe).
  }

  async function editar(u: Usuario) {
    setEditId(u.id); setAberto(true);
    setNome(u.nome); setUsuario(u.usuario); setSenha(u.senha || ""); setAdmin(u.admin);
    // carrega o acesso salvo
    let a: { configurado: boolean; setor_principal: string | null; setores: { setor_id: string; ver: boolean; editar: boolean }[]; funcoes: string[] } | null = null;
    try { a = await api.obterAcessoUsuario(u.id); } catch { a = null; }
    const mapa: AcessoMap = {};
    const ger = new Set<string>();
    let fns = new Set<string>();
    if (a && a.configurado) {
      for (const s of a.setores) mapa[s.setor_id] = { ver: s.ver, editar: s.editar };
      fns = new Set(a.funcoes);
      for (const k of u.paginas || []) if (TELAS_GERAIS.some((t) => t.key === k)) ger.add(k);
      setPrincipal(a.setor_principal || "");
    } else {
      // LEGADO: pré-preenche pelo que ele já enxerga, para salvar NÃO tirar acesso.
      const pgs = new Set(u.paginas || []);
      for (const s of setores) {
        const telas = SETOR_PAGINAS[s.id] || [];
        const ver = telas.length > 0 && telas.every((t) => pgs.has(t));
        if (ver) mapa[s.id] = { ver: true, editar: true };
      }
      for (const k of pgs) if (TELAS_GERAIS.some((t) => t.key === k)) ger.add(k);
      fns = new Set(TODAS_FUNCOES);           // legado podia tudo
      setPrincipal(u.setor_principal || "");
    }
    setAcesso(mapa); setGerais(ger); setFuncoes(fns);
  }

  // toggles de setor
  function setSetor(id: string, campo: "ver" | "editar", val: boolean) {
    setAcesso((m) => {
      const cur = m[id] || { ver: false, editar: false };
      const next = { ...cur, [campo]: val };
      if (campo === "ver" && !val) next.editar = false;   // sem ver → sem editar
      if (campo === "editar" && val) next.ver = true;     // editar implica ver
      return { ...m, [id]: next };
    });
  }
  function toggleGeral(k: string) {
    setGerais((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  }
  // toggles de função
  function toggleFuncao(k: string) {
    setFuncoes((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  }
  function marcarCategoria(keys: string[], on: boolean) {
    setFuncoes((s) => { const n = new Set(s); keys.forEach((k) => (on ? n.add(k) : n.delete(k))); return n; });
  }
  function marcarTudo(on: boolean) { setFuncoes(on ? new Set(TODAS_FUNCOES) : new Set()); }

  async function salvar() {
    if (!nome.trim() || !usuario.trim()) return dialog.alerta("Informe nome e usuário.");
    if (!editId && !senha.trim()) return dialog.alerta("Informe uma senha.");
    try {
      const saved = await api.salvarUsuario({ id: editId || undefined, nome: nome.trim(), usuario: usuario.trim(), senha: senha.trim() || undefined, admin, paginas: [] });
      const uid = saved.id || editId;
      if (uid) {
        const setoresArr = Object.entries(acesso)
          .filter(([, v]) => v.ver || v.editar)
          .map(([setor_id, v]) => ({ setor_id, ver: v.ver, editar: v.editar }));
        await api.salvarAcessoUsuario(uid, {
          setor_principal: principal || null,
          setores: setoresArr,
          funcoes: [...funcoes],
          telas_gerais: [...gerais],
        });
      }
      limpar(); recarregar();
    } catch (e) { dialog.alerta((e as Error).message); }
  }
  async function remover(u: Usuario) {
    if (u.usuario === "admin") return dialog.alerta("O usuário admin não pode ser removido.");
    if (!(await dialog.confirmarTexto(`Remover ${u.nome}?`))) return;
    await api.removerUsuario(u.id); recarregar();
  }
  async function bloquear(u: Usuario) {
    if (u.usuario === "admin") return dialog.alerta("O usuário admin não pode ser bloqueado.");
    const vai = !u.bloqueado;
    if (vai && !(await dialog.confirmarTexto(`Bloquear o acesso de ${u.nome}?\n\nEle é deslogado na hora e não consegue mais entrar (o cadastro continua salvo).`))) return;
    try { await api.bloquearUsuario(u.id, vai); recarregar(); } catch (e) { dialog.alerta((e as Error).message); }
  }

  return (
    <>
      {!aberto && (
        <div className="row-gap" style={{ marginBottom: 14 }}>
          <button className="btn btn-primary" onClick={novo}>＋ Novo usuário</button>
        </div>
      )}

      {aberto && (
        <div className="card pad" style={{ marginBottom: 16 }}>
          <h2>{editId ? `Editar usuário — ${escrita(nome) || ""}` : "Novo usuário"}</h2>
          <p className="muted" style={{ fontSize: 13, marginTop: 4 }}>
            Defina o login, o setor principal, os setores que a pessoa acessa (ver/editar) e as funções liberadas.
            {editId && " A senha atual já aparece — edite só se quiser trocar."}
          </p>

          <div className="row-gap" style={{ marginTop: 12, flexWrap: "wrap" }}>
            <input placeholder="Nome" value={nome} onChange={(e) => setNome(e.target.value)} style={{ minWidth: 180 }} />
            <input placeholder="Usuário (login)" value={usuario} onChange={(e) => setUsuario(e.target.value)} style={{ minWidth: 160 }} />
            <input placeholder={editId ? "Senha (manter)" : "Senha"} type="text" value={senha} onChange={(e) => setSenha(e.target.value)} style={{ minWidth: 140 }} />
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700 }}>
              <input type="checkbox" checked={admin} onChange={(e) => setAdmin(e.target.checked)} /> 👑 Admin (tudo)
            </label>
          </div>

          {admin ? (
            <p className="muted" style={{ marginTop: 14, fontSize: 13 }}>👑 Admin enxerga e executa <strong>tudo</strong> — setores, telas e funções. As permissões abaixo não se aplicam.</p>
          ) : (
            <>
              {/* SETOR PRINCIPAL */}
              <div className="campo-l" style={{ marginTop: 18 }}>SETOR PRINCIPAL <span className="muted" style={{ fontWeight: 600, letterSpacing: 0 }}>— onde a pessoa trabalha normalmente</span></div>
              <select value={principal} onChange={(e) => setPrincipal(e.target.value)} style={{ minWidth: 220, marginTop: 6 }}>
                <option value="">—</option>
                {setoresAtivos().map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
              </select>

              {/* SETORES: VER / EDITAR */}
              <div className="campo-l" style={{ marginTop: 18 }}>SETORES QUE ESTE USUÁRIO PODE ACESSAR</div>
              <div className="perm-box">
                <div className="perm-srow perm-srow-head">
                  <span>Setor</span><span>Visualizar</span><span>Editar</span>
                </div>
                {setoresAtivos().map((s) => {
                  const a = acesso[s.id] || { ver: false, editar: false };
                  const ehPrinc = principal === s.id;
                  return (
                    <div key={s.id} className={"perm-srow" + (ehPrinc ? " princ" : "")}>
                      <span className="perm-sname">{s.nome}{ehPrinc && <span className="perm-badge">PRINCIPAL</span>}</span>
                      <span className="perm-tog"><Sw on={a.ver} onClick={() => setSetor(s.id, "ver", !a.ver)} titulo="Visualizar" /></span>
                      <span className="perm-tog"><Sw on={a.editar} onClick={() => setSetor(s.id, "editar", !a.editar)} titulo="Editar" /></span>
                    </div>
                  );
                })}
                <p className="muted" style={{ fontSize: 12, margin: "8px 2px 0" }}>💡 "Visualizar" deixa abrir a tela do setor. "Editar" libera alterar lá dentro. Sem visualizar, a tela nem aparece no menu.</p>
              </div>

              {/* TELAS GERAIS */}
              <div className="campo-l" style={{ marginTop: 18 }}>OUTRAS TELAS (não ligadas a um setor)</div>
              <div className="perm-chips">
                {TELAS_GERAIS.map((t) => (
                  <label key={t.key} className={"perm-chip" + (gerais.has(t.key) ? " on" : "")}>
                    <input type="checkbox" checked={gerais.has(t.key)} onChange={() => toggleGeral(t.key)} />
                    {t.tv ? "📺 " : ""}{t.label}
                  </label>
                ))}
              </div>

              {/* PERMISSÕES DE FUNÇÃO */}
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 20, flexWrap: "wrap" }}>
                <div className="campo-l" style={{ margin: 0 }}>PERMISSÕES DE FUNÇÕES (botões e ações)</div>
                <div style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
                  <button type="button" className="btn btn-soft" style={{ padding: "4px 11px", fontSize: 11 }} onClick={() => marcarTudo(true)}>Marcar TUDO</button>
                  <button type="button" className="btn btn-soft" style={{ padding: "4px 11px", fontSize: 11 }} onClick={() => marcarTudo(false)}>Desmarcar TUDO</button>
                </div>
              </div>
              <p className="muted" style={{ fontSize: 12, margin: "6px 2px 10px" }}>Onde a função estiver desligada, o botão <strong>nem aparece</strong> — e o servidor recusa a ação mesmo se tentarem por fora.</p>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {CATEGORIAS_FUNCAO.map((cat) => {
                  const keys = cat.funcoes.map((f) => f.key);
                  const marc = keys.filter((k) => funcoes.has(k)).length;
                  const todos = marc === keys.length;
                  const open = !!catAberta[cat.id];
                  return (
                    <div key={cat.id} className="perm-acc">
                      <button type="button" className="perm-acc-head" onClick={() => setCatAberta((c) => ({ ...c, [cat.id]: !c[cat.id] }))}>
                        <span className="perm-acc-ic">{cat.icon}</span>
                        <span className="perm-acc-tt">{cat.titulo}</span>
                        <span className={"perm-acc-count" + (marc ? " has" : "")}>{marc} / {keys.length}</span>
                        <span className="perm-acc-arrow">{open ? "▲" : "▼"}</span>
                      </button>
                      {open && (
                        <div className="perm-acc-body">
                          <label className="perm-marcar">
                            <input type="checkbox" checked={todos} onChange={() => marcarCategoria(keys, !todos)} />
                            <strong>Marcar todos de {cat.titulo}</strong>
                          </label>
                          <div className="perm-fgrid">
                            {cat.funcoes.map((f) => (
                              <div key={f.key} className="perm-fn">
                                <Sw on={funcoes.has(f.key)} onClick={() => toggleFuncao(f.key)} titulo={f.label} />
                                <span><span className="perm-fn-nome">{f.label}</span>{f.desc && <span className="perm-fn-desc"> — {escrita(f.desc)}</span>}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}

          <div className="row-gap" style={{ marginTop: 18 }}>
            <button className="btn btn-primary" onClick={salvar}>{editId ? "Salvar" : "＋ Adicionar"}</button>
            <button className="btn" onClick={limpar}>Cancelar</button>
          </div>
        </div>
      )}

      <div className="card">
        <table className="table">
          <thead><tr><th>Nome</th><th>Login</th><th>Setor principal</th><th>Acesso</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {itens.length === 0 && <tr><td colSpan={6} className="muted">Nenhum usuário ainda.</td></tr>}
            {itens.map((u) => (
              <tr key={u.id}>
                <td data-label="Nome"><strong>{u.nome}</strong></td>
                <td data-label="Login">{u.usuario}</td>
                <td data-label="Setor principal">{u.admin ? <span className="chip">—</span> : u.setor_principal ? <span className="perm-tag">{nomeSetor(u.setor_principal)}</span> : <span className="muted" style={{ fontSize: 12 }}>—</span>}</td>
                <td data-label="Acesso">
                  {u.admin ? "Admin (tudo)" : !u.perm_configurado ? <span className="chip" style={{ background: "#fef9c3", color: "#854d0e" }}>legado (tudo)</span> : (u.setores?.filter((s) => s.ver).length || 0) + " setor(es)"}
                </td>
                <td data-label="Status">
                  {u.bloqueado
                    ? <span className="chip" style={{ background: "#fee2e2", color: "#b91c1c" }}>🔒 bloqueado</span>
                    : <span className="chip" style={{ background: "#ecfdf5", color: "#047857" }}>● ativo</span>}
                </td>
                <td>
                  <div className="acts">
                    <button className="act edit" title="Editar / permissões" onClick={() => editar(u)}><span className="act-ic">✎</span><span className="act-tx">Editar</span></button>
                    {u.usuario !== "admin" && (u.bloqueado
                      ? <button className="act ok" title="Desbloquear acesso" onClick={() => bloquear(u)}><span className="act-ic">🔓</span><span className="act-tx">Desbloquear</span></button>
                      : <button className="act warn" title="Bloquear (desloga na hora)" onClick={() => bloquear(u)}><span className="act-ic">🔒</span><span className="act-tx">Bloquear</span></button>)}
                    {u.usuario !== "admin" && <button className="act danger" title="Remover usuário" onClick={() => remover(u)}><span className="act-ic">✕</span><span className="act-tx">Remover</span></button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
