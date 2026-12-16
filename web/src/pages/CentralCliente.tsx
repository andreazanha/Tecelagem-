// CENTRAL DO CLIENTE — a ficha do cliente (Comercial > Clientes > cliente). Uma tela só: cabeçalho fixo, indicadores, ações rápidas e 6 abas.
// Tudo vem de GET /api/clientes/:id/central (o servidor decide o que cada pessoa pode ver). Reaproveita: histórico de compras (fonte única),
// conversas do Atendimento, Gestão de Acessos das lojas e a janela do pedido da Central de Pedidos. Visual: ds.css (.ds-cc-*).
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, type CentralCliente } from "../api";
import { dialog } from "../ds/dialog";
import { getUser, pode, podeConferirLoja } from "../auth";
import { ConversaModal } from "./Atendimento";
import { ClienteModal } from "./Clientes";
import { abrirCatalogoInterno } from "../components/abrirCatalogoInterno";

type Aba = "cadastro" | "pedidos" | "financeiro" | "atendimentos" | "observacoes" | "acessos";
const ABAS: [Aba, string][] = [["cadastro", "Cadastro"], ["pedidos", "Pedidos"], ["financeiro", "Financeiro"], ["atendimentos", "Atendimentos"], ["observacoes", "Observações"], ["acessos", "Acessos"]];

const brl = (n: number | null | undefined) => n == null ? "—" : "R$ " + Number(n).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dataBr = (d?: string | null) => { const m = String(d || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : "—"; };
const dataHoraBr = (d?: string | null) => { const m = String(d || "").match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}` : dataBr(d); };
const soDig = (v: unknown) => String(v ?? "").replace(/\D/g, "");
function cnpjBr(v: unknown) {
  const d = soDig(v); if (!d) return "";
  if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
  if (d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
  return String(v);
}
function foneBr(v: unknown) {
  const d = soDig(v).replace(/^55(?=\d{10,11}$)/, ""); if (!d) return "";
  if (d.length === 11) return d.replace(/^(\d{2})(\d{5})(\d{4})$/, "($1) $2-$3");
  if (d.length === 10) return d.replace(/^(\d{2})(\d{4})(\d{4})$/, "($1) $2-$3");
  return String(v);
}
const cepBr = (v: unknown) => { const d = soDig(v); return d.length === 8 ? d.replace(/^(\d{5})(\d{3})$/, "$1-$2") : String(v ?? ""); };
const s = (v: unknown) => String(v ?? "").trim();

function Campo({ k, v }: { k: string; v?: string | null }) {
  const t = s(v);
  return <div className="ds-cc-campo"><div className="k">{k}</div><div className={"v" + (t ? "" : " ds-sem")}>{t || "—"}</div></div>;
}
function Bloco({ titulo, children, largo }: { titulo: string; children: React.ReactNode; largo?: boolean }) {
  return <section className="ds-cc-bloco" style={largo ? { gridColumn: "1 / -1" } : undefined}><h3>{titulo}</h3>{children}</section>;
}

export function ClienteFicha() {
  const { id } = useParams();
  const nav = useNavigate();
  const u = getUser();
  const [d, setD] = useState<CentralCliente | null>(null);
  const [erro, setErro] = useState("");
  const [aba, setAba] = useState<Aba>("cadastro");
  const [editar, setEditar] = useState(false);
  const [conversa, setConversa] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState("");

  const carregar = useCallback(() => {
    if (!id) return;
    api.clienteCentral(id).then(setD).catch((e) => setErro((e as Error).message || "Não consegui abrir o cliente."));
  }, [id]);
  useEffect(() => { setD(null); setErro(""); setAba("cadastro"); carregar(); }, [carregar]);

  if (erro) return <div className="ds-fx"><div className="ds-cc-bloco"><div className="ds-cc-vazio">{erro} <Link to="/clientes">Voltar à lista</Link></div></div></div>;
  if (!d) return <div className="ds-fx"><div className="ds-cc-vazio">Carregando…</div></div>;

  const c = d.cadastro, ind = d.indicadores, cap = d.cap;
  const fantasia = s(c.fantasia) === "0" ? "" : s(c.fantasia), razao = s(c.razao_social);
  const nomePrincipal = fantasia || razao || s(c.nome);
  const nomeSecundario = fantasia && razao && fantasia.toLowerCase() !== razao.toLowerCase() ? razao : "";
  const whats = soDig(c.whatsapp);
  const situacaoCad = s(c.cnpj_situacao);

  async function abrirConversa() {
    if (!whats) { dialog.alerta("Este cliente não tem WhatsApp no cadastro. Edite o cadastro e informe o número."); return; }
    const destino = await dialog.escolher("Falar com " + nomePrincipal, "Em qual coluna do funil o atendimento entra?", [{ valor: "atendimento", label: "Só conversar (Atendimento)" }, { valor: "prospeccao", label: "Iniciar prospecção (Novo lead)" }]);
    if (!destino) return;
    setOcupado("wa");
    try {
      const r = await api.abrirConversaDoCard({ telefone: s(c.whatsapp), nome: nomePrincipal, cliente_id: c.id, destino: destino as "atendimento" | "prospeccao" });
      if (r.id) setConversa(r.id); else dialog.alerta(r.error || "Não consegui abrir a conversa.");
    } catch { dialog.alerta("Não consegui abrir a conversa agora. Tente de novo."); }
    setOcupado("");
  }
  async function novoPedido() {
    // Abre o Catálogo Interno (fluxo que já existe). O catálogo ainda não recebe o cliente pronto: o CNPJ vai para a área de transferência.
    try { await navigator.clipboard.writeText(cnpjBr(c.cnpj)); } catch { /* sem permissão: segue */ }
    const erroCat = await abrirCatalogoInterno();
    if (erroCat) dialog.erro("Novo pedido", erroCat);
    else dialog.avisar("Novo pedido", "Catálogo aberto ao lado. O CNPJ do cliente (" + cnpjBr(c.cnpj) + ") foi copiado: cole na busca de cliente do catálogo.");
  }
  async function enviarCatalogo() {
    setOcupado("cat");
    try {
      const r = await api.clienteLinkCatalogo(c.id);
      if (!r.ok) { dialog.alerta("Não consegui montar o link do catálogo."); return; }
      if (whats) window.open("https://wa.me/" + (whats.length <= 11 ? "55" + whats : whats) + "?text=" + encodeURIComponent("Olá! Segue o catálogo da Big Tricot para você consultar e fazer seus pedidos: " + r.link), "_blank", "noopener");
      else { try { await navigator.clipboard.writeText(r.link); } catch { /* ok */ } dialog.avisar("Link do catálogo", "Cliente sem WhatsApp. O link foi copiado:\n" + r.link); }
    } catch { dialog.alerta("Não consegui montar o link do catálogo."); }
    setOcupado("");
  }
  async function copiarDados() {
    const linhas = [nomePrincipal, nomeSecundario && "Razão social: " + nomeSecundario, c.cnpj && "CNPJ: " + cnpjBr(c.cnpj), c.inscricao_estadual && "IE: " + c.inscricao_estadual,
      [c.endereco, c.numero, c.complemento, c.bairro].map(s).filter(Boolean).join(", "), [c.cidade, c.uf].map(s).filter(Boolean).join("/") + (c.cep ? " · CEP " + cepBr(c.cep) : ""),
      c.contato && "Responsável: " + c.contato, c.whatsapp && "WhatsApp: " + foneBr(c.whatsapp), c.email && "E-mail: " + c.email].filter(Boolean);
    try { await navigator.clipboard.writeText(linhas.join("\n")); dialog.sucesso("Dados copiados"); } catch { dialog.avisar("Copie manualmente", linhas.join("\n")); }
  }

  const sem = (t: string | number | null | undefined) => t == null || t === "";
  const Ind = ({ l, v, sub }: { l: string; v: string | number | null | undefined; sub?: string }) => (
    <div><div className="l">{l}</div><div className={"n" + (sem(v) || v === "—" ? " ds-sem" : "")}>{sem(v) ? "—" : v}</div>{sub ? <div className="s">{sub}</div> : null}</div>
  );
  const indSemDado = !ind.disponivel;

  return (
    <div className="ds-fx ds-cc">
      <div className="ds-cc-fixo">
        <div className="ds-cc-hd">
          <div className="ds-cc-nome">
            <h1 title={nomePrincipal}>{nomePrincipal}</h1>
            {nomeSecundario ? <div className="ds-cc-rz" title={nomeSecundario}>{nomeSecundario}</div> : null}
          </div>
          <div className="ds-cc-meta">
            <span>Syntech: <b>{s(c.codigo_erp) || "aguardando"}</b></span>
            <span>CNPJ: <b>{cnpjBr(c.cnpj) || "—"}</b></span>
            <span><b>{[c.cidade, c.uf].map(s).filter(Boolean).join(" / ") || "—"}</b></span>
            <span>Situação: <b>{situacaoCad || "não checada"}</b></span>
            <span>Cliente desde <b>{dataBr(s(c.created_at))}</b></span>
            <span>Representante: <b>{s(c.representante) || "—"}</b></span>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="ds-btn ds-sec ds-sm" onClick={() => { if (window.history.length > 1) nav(-1); else nav("/clientes"); }}>Voltar</button>
            {cap.editar ? <button className="ds-btn ds-pri ds-sm" onClick={() => setEditar(true)}>Editar cadastro</button> : null}
          </div>
        </div>
        <div className="ds-cc-ind">
          <Ind l="Total comprado" v={ind.valores_ocultos ? "restrito" : indSemDado || !ind.pedidos ? null : brl(ind.total)} sub={indSemDado ? "sem dados" : undefined} />
          <Ind l="Pedidos" v={indSemDado || !ind.pedidos ? null : ind.pedidos} sub={indSemDado ? "sem dados" : !ind.pedidos ? "sem compras registradas" : undefined} />
          <Ind l="Ticket médio" v={ind.valores_ocultos ? "restrito" : ind.ticket == null ? null : brl(ind.ticket)} />
          <Ind l="Última compra" v={ind.ultima ? dataBr(ind.ultima) : null} sub={ind.ultima ? undefined : "nenhuma registrada"} />
          <Ind l="Em andamento" v={indSemDado || !ind.pedidos ? null : ind.em_andamento} />
          <Ind l="Dias sem comprar" v={ind.dias_sem_comprar} />
        </div>
        <nav className="ds-cc-abas">
          <div className="ds-cc-abas-l">
          {ABAS.map(([k, t]) => <button key={k} className={"ds-cc-aba" + (aba === k ? " ds-on" : "")} onClick={() => setAba(k)}>{t}</button>)}
          </div>
          <div className="ds-cc-acoes">
            <button className="ds-btn ds-pri ds-sm" disabled={ocupado === "wa"} onClick={abrirConversa}>{ocupado === "wa" ? "Abrindo…" : "WhatsApp"}</button>
            {(pode(u, "pedidos") || u?.admin) && <button className="ds-btn ds-out ds-sm" onClick={novoPedido}>Novo pedido</button>}
            <button className="ds-btn ds-sec ds-sm" disabled={ocupado === "cat"} onClick={enviarCatalogo}>Enviar catálogo</button>
            <button className="ds-btn ds-sec ds-sm" onClick={copiarDados}>Copiar dados cadastrais</button>
          </div>
        </nav>
      </div>

      <div className="ds-cc-corpo">
        {aba === "cadastro" && <AbaCadastro c={c} d={d} />}
        {aba === "pedidos" && <AbaPedidos d={d} podeAbrir={!!(u && (u.admin || pode(u, "pedidos") || podeConferirLoja(u)))} onAbrir={(pid) => nav("/pedidos-erp?abrir=" + encodeURIComponent(pid))} />}
        {aba === "financeiro" && <AbaFinanceiro d={d} />}
        {aba === "atendimentos" && <AbaAtendimentos d={d} onAbrir={setConversa} />}
        {aba === "observacoes" && <AbaObservacoes id={c.id} cap={cap.observacoes} />}
        {aba === "acessos" && <AbaAcessos id={c.id} nome={nomePrincipal} whats={s(c.whatsapp)} a={d.acessos} cap={cap.acessos} onMudou={carregar} />}
      </div>

      {editar ? <ClienteModal cliente={{ ...c, id: c.id, nome: c.nome } as never} onFechar={() => setEditar(false)} onSalvo={() => { setEditar(false); carregar(); }} /> : null}
      {conversa ? <ConversaModal id={conversa} onFechar={() => setConversa(null)} onMudou={carregar} /> : null}
    </div>
  );
}

function AbaCadastro({ c, d }: { c: CentralCliente["cadastro"]; d: CentralCliente }) {
  const sitCom = c.bloqueado ? "Bloqueado" : s(c.loja_status) === "pendente" ? "Aguardando aprovação" : "Ativo";
  return (
    <div className="ds-cc-blocos">
      <Bloco titulo="Empresa"><div className="ds-cc-campos">
        <Campo k="Código no Syntech" v={s(c.codigo_erp) || "aguardando Syntech"} /><Campo k="Razão social" v={s(c.razao_social) || s(c.nome)} /><Campo k="Nome fantasia" v={s(c.fantasia) === "0" ? "" : s(c.fantasia)} />
        <Campo k="CNPJ" v={cnpjBr(c.cnpj)} /><Campo k="Inscrição estadual" v={s(c.inscricao_estadual)} /><Campo k="Situação cadastral (Receita)" v={s(c.cnpj_situacao)} /><Campo k="Data de cadastro" v={dataBr(s(c.created_at))} />
      </div></Bloco>
      <Bloco titulo="Contato"><div className="ds-cc-campos">
        <Campo k="Responsável" v={s(c.contato)} /><Campo k="Telefone" v={foneBr(c.telefone)} /><Campo k="WhatsApp" v={foneBr(c.whatsapp)} /><Campo k="E-mail" v={s(c.email)} /><Campo k="Instagram" v={s(c.instagram)} />
      </div></Bloco>
      <Bloco titulo="Endereço"><div className="ds-cc-campos">
        <Campo k="CEP" v={cepBr(c.cep)} /><Campo k="Logradouro" v={s(c.endereco)} /><Campo k="Número" v={s(c.numero)} /><Campo k="Complemento" v={s(c.complemento)} />
        <Campo k="Bairro" v={s(c.bairro)} /><Campo k="Cidade" v={s(c.cidade)} /><Campo k="UF" v={s(c.uf)} />
      </div></Bloco>
      <Bloco titulo="Dados comerciais"><div className="ds-cc-campos">
        <Campo k="Representante" v={s(c.representante)} /><Campo k="Tabela de preços" v={s(c.loja_regiao) ? "Região " + s(c.loja_regiao) : ""} /><Campo k="Condição de pagamento" v={s(c.condicao_pagamento)} />
        <Campo k="Carteira comercial" v={s(c.carteira)} /><Campo k="Situação comercial" v={sitCom} />
      </div></Bloco>
      {d.cap.observacoes && s(c.observacao) ? <Bloco titulo="Observação do cadastro (antiga)" largo><div className="ds-cc-nota"><div className="t">{s(c.observacao)}</div></div></Bloco> : null}
    </div>
  );
}

const GRUPOS: { k: string; t: string; ok: (sit: string) => boolean }[] = [
  { k: "and", t: "Em andamento", ok: (x) => x !== "Faturado" && x !== "Cancelado" },
  { k: "con", t: "Concluídos", ok: (x) => x === "Faturado" },
  { k: "can", t: "Cancelados", ok: (x) => x === "Cancelado" },
];
function AbaPedidos({ d, podeAbrir, onAbrir }: { d: CentralCliente; podeAbrir: boolean; onAbrir: (id: string) => void }) {
  const [busca, setBusca] = useState(""), [de, setDe] = useState(""), [ate, setAte] = useState(""), [sit, setSit] = useState("");
  const situacoes = useMemo(() => [...new Set(d.pedidos.map((p) => p.situacao))], [d.pedidos]);
  const q = busca.trim().toLowerCase();
  const lista = d.pedidos.filter((p) => (!sit || p.situacao === sit) && (!de || p.data_compra >= de) && (!ate || p.data_compra <= ate)
    && (!q || [p.numero, p.origem, p.representante, p.situacao, p.etapa, p.forma].join(" ").toLowerCase().includes(q)));
  if (!d.pedidos.length) return <div className="ds-cc-bloco"><div className="ds-cc-vazio">Nenhum pedido encontrado para este cliente. Pedidos do Syntech aparecem aqui depois de faturados e sincronizados pela ponte.</div></div>;
  return (
    <div className="ds-cc-bloco">
      <div className="ds-cc-filtros">
        <div className="ds-field" style={{ flex: "1 1 200px" }}><label>Pesquisar</label><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Número, representante, etapa…" /></div>
        <div className="ds-field"><label>De</label><input type="date" value={de} onChange={(e) => setDe(e.target.value)} /></div>
        <div className="ds-field"><label>Até</label><input type="date" value={ate} onChange={(e) => setAte(e.target.value)} /></div>
        <div className="ds-field"><label>Situação</label><select value={sit} onChange={(e) => setSit(e.target.value)}><option value="">Todas</option>{situacoes.map((x) => <option key={x}>{x}</option>)}</select></div>
        {(busca || de || ate || sit) && <button className="ds-btn ds-ghost ds-sm" onClick={() => { setBusca(""); setDe(""); setAte(""); setSit(""); }}>Limpar</button>}
      </div>
      <div style={{ overflowX: "auto" }}>
        <table className="ds-cc-tab" style={{ tableLayout: "auto" }}>
          <thead><tr><th>Pedido</th><th>Data</th><th>Origem</th><th>Representante</th><th className="r">Peças</th><th className="r">Valor</th><th>Situação</th><th>Etapa na produção</th><th>Previsão</th><th /></tr></thead>
          {GRUPOS.map((g) => {
            const itens = lista.filter((p) => g.ok(p.situacao));
            if (!itens.length) return null;
            return (
              <tbody key={g.k}>
                <tr className="ds-cc-grp-tr"><td colSpan={10}><span className="ds-cc-grp">{g.t} · {itens.length}</span></td></tr>
                {itens.map((p) => (
                  <tr key={p.numero + (p.pedido_id || "")}>
                    <td><b>#{p.numero}</b></td><td>{dataBr(p.data_compra)}</td><td>{p.origem || "—"}</td><td>{p.representante || "—"}</td>
                    <td className="r">{p.pecas}</td><td className="r">{p.valor == null ? "—" : brl(p.valor)}</td><td>{p.situacao}</td><td>{p.etapa || "—"}</td><td>{p.previsao ? dataBr(p.previsao) : "—"}</td>
                    <td style={{ textAlign: "right" }}>
                      <button className="ds-btn ds-out ds-sm" disabled={!p.pedido_id || !podeAbrir} title={!p.pedido_id ? "Venda registrada só no Syntech: não tem ficha na Central de Pedidos" : !podeAbrir ? "Sem permissão para abrir pedidos" : ""} onClick={() => p.pedido_id && onAbrir(p.pedido_id)}>Abrir</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            );
          })}
        </table>
      </div>
      {!lista.length ? <div className="ds-cc-vazio">Nenhum pedido com esses filtros.</div> : null}
    </div>
  );
}

function AbaFinanceiro({ d }: { d: CentralCliente }) {
  const f = d.financeiro;
  if (!f) return <div className="ds-cc-bloco"><div className="ds-cc-vazio">Você não tem permissão para ver o financeiro do cliente.</div></div>;
  return (
    <div className="ds-cc-blocos">
      <Bloco titulo="O que já temos do financeiro" largo>
        <div className="ds-cc-aviso"><span>⚠</span><span>{f.aviso} Por isso não mostramos total em aberto, vencido, a vencer nem parcelas: só o que o sistema realmente recebe.</span></div>
        <div className="ds-cc-campos">
          <Campo k="Total faturado (notas emitidas)" v={f.faturado_total == null ? "restrito" : brl(f.faturado_total)} />
          <Campo k="Formas de pagamento usadas" v={f.formas.join(" · ")} />
          <Campo k="Notas emitidas" v={String(f.notas.length)} />
        </div>
      </Bloco>
      <Bloco titulo="Notas emitidas (Syntech)" largo>
        {f.notas.length ? (
          <table className="ds-cc-tab"><thead><tr><th>Pedido</th><th>Emissão da nota</th><th className="r">Valor</th><th>Forma de pagamento</th></tr></thead>
            <tbody>{f.notas.map((n) => <tr key={n.numero}><td>#{n.numero}</td><td>{dataBr(n.data_nf)}</td><td className="r">{n.valor == null ? "—" : brl(n.valor)}</td><td>{n.forma || "—"}</td></tr>)}</tbody></table>
        ) : <div className="ds-cc-vazio">Nenhuma nota emitida registrada.</div>}
      </Bloco>
    </div>
  );
}

function AbaAtendimentos({ d, onAbrir }: { d: CentralCliente; onAbrir: (id: string) => void }) {
  const cv = d.conversas;
  const ult = cv.map((x) => x.ultima_in_em || x.ultima_out_em || x.atualizado_em || "").sort().pop();
  return (
    <div className="ds-cc-bloco">
      <div className="ds-cc-campos" style={{ borderBottom: "1px solid var(--ds-line)" }}>
        <Campo k="Conversas vinculadas" v={String(cv.length)} /><Campo k="Último contato" v={ult ? dataHoraBr(ult) : ""} /><Campo k="Responsável atual" v={cv.find((x) => x.responsavel)?.responsavel || ""} />
      </div>
      {cv.length ? (
        <table className="ds-cc-tab"><thead><tr><th>Conversa</th><th>Setor</th><th>Situação</th><th>Responsável</th><th>Último contato</th><th /></tr></thead>
          <tbody>{cv.map((x) => (
            <tr key={x.id}><td>{x.nome || x.telefone || "—"}</td><td>{x.setor || "—"}</td><td>{x.estado || "—"}</td><td>{x.responsavel || "—"}</td><td>{dataHoraBr(x.ultima_in_em || x.ultima_out_em || x.atualizado_em)}</td>
              <td style={{ textAlign: "right" }}><button className="ds-btn ds-out ds-sm" onClick={() => onAbrir(x.id)}>Continuar conversa</button></td></tr>
          ))}</tbody></table>
      ) : <div className="ds-cc-vazio">Nenhuma conversa de WhatsApp ligada a este cliente. Use o botão WhatsApp acima para iniciar.</div>}
    </div>
  );
}

function AbaObservacoes({ id, cap }: { id: string; cap: boolean }) {
  const [dados, setDados] = useState<Awaited<ReturnType<typeof api.clienteNotas>> | null>(null);
  const [texto, setTexto] = useState(""); const [salvando, setSalvando] = useState(false);
  const recarregar = useCallback(() => { api.clienteNotas(id).then(setDados).catch(() => setDados({ notas: [], historico: [] })); }, [id]);
  useEffect(() => { if (cap) recarregar(); }, [cap, recarregar]);
  if (!cap) return <div className="ds-cc-bloco"><div className="ds-cc-vazio">Você não tem permissão para ver as observações internas deste cliente.</div></div>;
  async function salvar() {
    if (!texto.trim()) return;
    setSalvando(true);
    const r = await api.clienteNotaNova(id, texto).catch(() => ({ error: "erro" } as { error: string }));
    setSalvando(false);
    if ((r as { ok?: boolean }).ok) { setTexto(""); recarregar(); } else dialog.alerta("Não consegui salvar a observação.");
  }
  return (
    <div className="ds-cc-blocos">
      <Bloco titulo="Observações internas (só a equipe vê)">
        <div style={{ padding: 12 }} className="ds-field">
          <textarea rows={3} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Escreva uma anotação sobre este cliente…" maxLength={4000} />
          <div style={{ marginTop: 8, textAlign: "right" }}><button className="ds-btn ds-pri ds-sm" disabled={salvando || !texto.trim()} onClick={salvar}>{salvando ? "Salvando…" : "Salvar observação"}</button></div>
        </div>
        {dados?.notas.length ? dados.notas.map((n) => <div className="ds-cc-nota" key={n.id}><div className="q">{dataHoraBr(n.criado_em)} · {n.usuario_nome || "—"}</div><div className="t">{n.texto}</div></div>)
          : <div className="ds-cc-vazio">{dados ? "Nenhuma observação ainda." : "Carregando…"}</div>}
      </Bloco>
      <Bloco titulo="Histórico de alterações do cadastro">
        {dados?.historico.length ? (
          <table className="ds-cc-tab"><thead><tr><th>Quando</th><th>Quem</th><th>Campo</th><th>De</th><th>Para</th></tr></thead>
            <tbody>{dados.historico.map((h, i) => <tr key={i}><td>{dataHoraBr(h.criado_em)}</td><td>{h.usuario_nome || "—"}</td><td>{h.campo}</td><td>{h.de || "—"}</td><td>{h.para || "—"}</td></tr>)}</tbody></table>
        ) : <div className="ds-cc-vazio">{dados ? "Nenhuma alteração registrada desde que a Central do Cliente entrou no ar." : "Carregando…"}</div>}
      </Bloco>
    </div>
  );
}

function AbaAcessos({ id, nome, whats, a, cap, onMudou }: { id: string; nome: string; whats: string; a: CentralCliente["acessos"]; cap: boolean; onMudou: () => void }) {
  const [ocupado, setOcupado] = useState(false);
  if (!cap || !a) return <div className="ds-cc-bloco"><div className="ds-cc-vazio">Você não tem permissão para gerir os acessos às lojas deste cliente.</div></div>;
  async function enviarSenha() {
    if (!whats) { dialog.alerta("Este cliente não tem WhatsApp no cadastro."); return; }
    if (!(await dialog.confirmar({ titulo: "Enviar nova senha?", texto: `Gera uma senha nova para ${nome} e envia por WhatsApp. A senha anterior deixa de valer e a senha não aparece na tela.` }))) return;
    setOcupado(true);
    try {
      const g = await api.acessosLojaGerarSenha("cliente", id);
      if (!g.ok || !g.senha) { dialog.alerta(g.msg || g.error || "Não consegui gerar a senha."); return; }
      const e = await api.acessosLojaEnviarWhats("cliente", id, whats, g.senha);
      if (e.ok) dialog.sucesso("Instruções enviadas", "O cliente recebeu o link da loja e a senha provisória por WhatsApp."); else dialog.erro("A senha foi trocada, mas o WhatsApp não saiu", e.msg || e.motivo || "Tente de novo.");
      onMudou();
    } catch { dialog.alerta("Não consegui concluir."); } finally { setOcupado(false); }
  }
  async function bloquear(b: boolean) {
    if (!(await dialog.confirmar({ titulo: b ? "Bloquear acesso?" : "Liberar acesso?", texto: b ? `${nome} deixa de entrar nas lojas e as sessões abertas são encerradas.` : `${nome} volta a poder entrar nas lojas.`, perigo: b }))) return;
    setOcupado(true);
    const r = await api.acessosLojaBloquear("cliente", id, b).catch(() => ({ error: "erro" } as { error: string; ok?: boolean }));
    setOcupado(false);
    if (r.ok) onMudou(); else dialog.alerta((r as { msg?: string }).msg || "Não consegui alterar o acesso.");
  }
  return (
    <div className="ds-cc-blocos">
      <Bloco titulo="Situação do acesso" largo><div className="ds-cc-campos">
        <Campo k="Acesso" v={a.bloqueado ? "Bloqueado" : a.tem_senha ? "Liberado" : "Sem senha criada"} />
        <Campo k="Senha" v={a.tem_senha ? (a.senha_temporaria ? "Provisória (cliente ainda não trocou)" : "Definida pelo cliente") : "—"} />
        <Campo k="Senha atualizada em" v={a.senha_atualizada_em ? dataHoraBr(a.senha_atualizada_em) : ""} />
        <Campo k="Último acesso (30 dias)" v={a.ultimo_acesso ? dataHoraBr(a.ultimo_acesso) : "nenhum registrado"} />
        <Campo k="Catálogo" v="Catálogo do cliente (pedidos.bigtricot.com.br): ver e pedir" /><Campo k="Tabela de preços" v={a.tabela_precos ? "Região " + a.tabela_precos : ""} /><Campo k="Formas de pagamento liberadas" v={a.prazos} />
      </div>
        <div className="ds-cc-acoes" style={{ borderTop: "1px solid var(--ds-line)", marginLeft: 0, padding: "8px 14px" }}>
          <button className="ds-btn ds-pri ds-sm" disabled={ocupado || !a.documento_ok} title={a.documento_ok ? "" : "Cadastro sem CNPJ/CPF válido"} onClick={enviarSenha}>Enviar nova senha por WhatsApp</button>
          {a.bloqueado ? <button className="ds-btn ds-out ds-sm" disabled={ocupado} onClick={() => bloquear(false)}>Liberar acesso</button> : <button className="ds-btn ds-danger ds-sm" disabled={ocupado} onClick={() => bloquear(true)}>Bloquear acesso</button>}
          <span style={{ fontSize: 12, color: "var(--ds-muted)" }}>Usa a mesma Gestão de Acessos das lojas. A senha nunca aparece na tela.</span>
        </div>
      </Bloco>
    </div>
  );
}
