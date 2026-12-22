// ACESSOS DAS LOJAS (cliente e representante) — só Master.
// Mostra a situação do CNPJ/senha de cada cadastro e permite: gerar/redefinir senha (aleatória, mostrada UMA vez),
// copiar os dados de acesso pro WhatsApp, bloquear/liberar o acesso e informar o CNPJ de quem está sem.
// O login continua o mesmo (CNPJ + senha); a senha padrão compartilhada segue valendo até a migração terminar.
import { useEffect, useMemo, useState } from "react";
import { api, type DiagAcessos, type DiagDoc } from "../api";
import { dialog } from "../ds/dialog";
import "../tecelagem-nova.css";
import AcessoWhatsapp from "../components/AcessoWhatsapp";
import ClienteNome, { casaCliente, textoCliente } from "../components/ClienteNome";
import { useClientesIds } from "../components/useClientesIds";

type Aba = "clientes" | "representantes";
type Linha = DiagAcessos["clientes"][number] | DiagAcessos["representantes"][number];
const MAX_LINHAS = 600;

function fmtDoc(d: string, tipo: string) {
  if (!d) return "—";
  if (tipo === "CPF" && d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
  if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
  return d;
}
function dataHora(iso: string | null) {
  if (!iso) return "—";
  const d = new Date(iso.replace(" ", "T") + "Z");
  return isNaN(+d) ? iso : d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });
}
function SitDoc({ r }: { r: DiagDoc }) {
  const t = r.doc_situacao === "ok" ? ["ok", r.tipo_doc || "OK"] : r.doc_situacao === "ajustavel" ? ["aj", "Falta zero (ajustável)"] : r.doc_situacao === "invalido" ? ["fal", "Tamanho inválido"] : ["rus", "Sem documento"];
  return <span className={"cp-sit " + t[0]}><i />{t[1]}{r.repetido ? " · repetido" : ""}</span>;
}
const Ic = ({ d, s = 14 }: { d: string; s?: number }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">{d.split("|").map((p, i) => <path key={i} d={p} />)}</svg>
);
const X = "M18 6 6 18|M6 6l12 12";

async function copiar(txt: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(txt); return true; } catch { /* cai no plano B */ }
  try {
    const ta = document.createElement("textarea"); ta.value = txt; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select(); const ok = document.execCommand("copy"); document.body.removeChild(ta); return ok;
  } catch { return false; }
}

export default function AcessosLoja() {
  const [d, setD] = useState<DiagAcessos | null>(null);
  const idCli = useClientesIds();
  const [erro, setErro] = useState("");
  const [aba, setAba] = useState<Aba>("representantes");
  const [wpp, setWpp] = useState(false); // aba "Pelo WhatsApp"
  const [filtro, setFiltro] = useState("todos");
  const [busca, setBusca] = useState("");
  const [busy, setBusy] = useState("");
  // janela com a senha gerada (mostrada uma única vez)
  const [senhaGer, setSenhaGer] = useState<{ id: string; nome: string; cnpj: string; tipoDoc: string; senha: string; aba: Aba; whats: string } | null>(null);
  const [whatsTel, setWhatsTel] = useState("");
  const [whatsEnv, setWhatsEnv] = useState<"" | "enviando" | "ok">("");
  const [whatsErro, setWhatsErro] = useState("");
  const [copiado, setCopiado] = useState(false);
  // janela de ESCOLHER a senha (digitada pelo Master)
  const [passJan, setPassJan] = useState<Linha | null>(null);
  const [passVal, setPassVal] = useState("");
  const [passErro, setPassErro] = useState("");
  // janela de informar CNPJ
  const [docJan, setDocJan] = useState<{ l: Linha } | null>(null);
  const [docVal, setDocVal] = useState("");
  const [docErro, setDocErro] = useState("");

  // formas de pagamento que o representante libera pros clientes dele (marcadas aqui, na hora de enviar o acesso)
  const [prazos, setPrazos] = useState<{ codigo: string; descricao: string }[]>([]);
  const [formasJan, setFormasJan] = useState<{ id: string; nome: string; interno: boolean; cliente?: boolean } | null>(null);
  const [formasSel, setFormasSel] = useState<string[]>([]);
  const [formasErro, setFormasErro] = useState("");
  useEffect(() => { api.cadastroPrazos().then(setPrazos).catch(() => {}); }, []);
  async function salvarFormas() {
    if (!formasJan) return;
    setBusy(formasJan.id); setFormasErro("");
    try {
      const r = formasJan.cliente ? await api.clienteSalvarPrazos(formasJan.id, formasSel) : await api.representanteSalvarPrazos(formasJan.id, formasSel);
      if (r.ok) { setD((o) => (o ? (formasJan.cliente ? { ...o, clientes: o.clientes.map((x) => (x.id === formasJan.id ? { ...x, loja_prazos: r.prazos.join(",") } : x)) } : { ...o, representantes: o.representantes.map((x) => (x.id === formasJan.id ? { ...x, loja_prazos: r.prazos.join(",") } : x)) }) : o)); setFormasJan(null); }
      else setFormasErro(r.error || "Não consegui salvar.");
    } catch { setFormasErro("Não consegui salvar."); }
    setBusy("");
  }
  const carregar = () => { setErro(""); api.acessosLojaDiagnostico().then(setD).catch((e) => setErro((e as Error).message || "Não consegui carregar.")); };
  useEffect(carregar, []);

  const q = busca.trim().toLowerCase();
  const qd = q.replace(/\D/g, "");
  const filtrosCli: [string, string, (x: DiagAcessos["clientes"][number]) => boolean][] = [
    ["todos", "Todos", () => true], ["erp", "Com código Syntech", (x) => !!x.codigo_erp], ["sem", "Sem CNPJ", (x) => x.doc_situacao === "sem"],
    ["aj", "Falta zero", (x) => x.doc_situacao === "ajustavel"], ["inv", "Tamanho inválido", (x) => x.doc_situacao === "invalido"],
    ["rep", "Repetidos", (x) => x.repetido], ["senha", "Já têm senha", (x) => x.tem_senha], ["bloq", "Bloqueados", (x) => x.bloqueado],
  ];
  const filtrosRep: [string, string, (x: DiagAcessos["representantes"][number]) => boolean][] = [
    ["todos", "Todos", () => true], ["ativos", "Ativos", (x) => x.ativo], ["sem", "Ativos sem CNPJ", (x) => x.ativo && x.doc_situacao === "sem"],
    ["aj", "Falta zero", (x) => x.doc_situacao === "ajustavel"], ["inv", "Tamanho inválido", (x) => x.doc_situacao === "invalido"],
    ["rep", "Repetidos", (x) => x.repetido], ["senha", "Já têm senha", (x) => x.tem_senha], ["bloq", "Bloqueados", (x) => x.bloqueado],
  ];

  const linhas = useMemo(() => {
    if (!d) return [] as Linha[];
    const busc = (nome: string, doc: string, cod: string) => !q || nome.toLowerCase().includes(q) || cod.toLowerCase().includes(q) || (!!qd && doc.includes(qd));
    if (aba === "clientes") { const f = filtrosCli.find((x) => x[0] === filtro) || filtrosCli[0]; return d.clientes.filter((x) => f[2](x) && (busc(x.nome, x.cnpj, x.codigo_erp) || casaCliente(idCli(x.id, x.nome), q))); }
    const f = filtrosRep.find((x) => x[0] === filtro) || filtrosRep[0]; return d.representantes.filter((x) => f[2](x) && busc(x.nome, x.cnpj, x.codigo_erp));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d, aba, filtro, q, qd, idCli]);

  const lista = aba === "clientes" ? filtrosCli : filtrosRep;
  const contar = (f: (x: never) => boolean) => (d ? ((aba === "clientes" ? d.clientes : d.representantes) as never[]).filter(f).length : 0);
  const r = d?.resumo[aba];
  const tipoApi = aba === "clientes" ? "cliente" : "rep";

  const rotulo = (l: { id: string; nome: string }) => (aba === "clientes" ? textoCliente(idCli(l.id, l.nome)) : l.nome);
  // Por que NÃO dá pra gerar senha (null = pode).
  function motivoSemSenha(l: Linha): string | null {
    if (l.doc_situacao === "sem") return "Sem CNPJ/CPF — informe o documento primeiro.";
    if (l.doc_situacao === "invalido") return "CNPJ/CPF com tamanho inválido — corrija o documento primeiro.";
    if (l.repetido) return "Documento repetido em outro cadastro — resolva a duplicidade primeiro.";
    if (aba === "clientes" && !l.codigo_erp) return "Cliente sem código do Syntech (cadastro antigo/duplicado) — não entra na migração.";
    return null;
  }

  async function gerarSenha(l: Linha, escolhida?: string) {
    const novo = !l.tem_senha;
    if (!escolhida && !novo && !(await dialog.confirmar({
      titulo: `Redefinir a senha de ${rotulo(l)}?`,
      texto: "A senha atual deixa de funcionar e quem estiver logado sai da loja. Uma nova senha será mostrada UMA única vez.",
      okLabel: "Redefinir senha", perigo: true,
    }))) return;
    setBusy(l.id);
    try {
      const res = await api.acessosLojaGerarSenha(tipoApi, l.id, escolhida);
      if (res.ok && res.senha) { setPassJan(null); setCopiado(false); setWhatsTel(l.whatsapp || ""); setWhatsEnv(""); setWhatsErro(""); setSenhaGer({ id: l.id, whats: l.whatsapp || "", nome: res.nome || l.nome, cnpj: res.cnpj || l.cnpj, tipoDoc: res.tipo_doc || l.tipo_doc, senha: res.senha, aba }); carregar(); }
      else if (escolhida) setPassErro(res.msg || res.error || "Não consegui salvar a senha.");
      else dialog.erro("Não consegui gerar a senha.", res.msg || res.error || "");
    } catch (e) { if (escolhida) setPassErro((e as Error).message); else dialog.erro("Não consegui gerar a senha.", (e as Error).message); }
    finally { setBusy(""); }
  }

  // "Enviar acesso": gera uma NOVA senha provisória e já envia login + senha por WhatsApp (número do cadastro).
  async function enviarAcesso(l: Linha) {
    const tel = String(l.whatsapp || "");
    const temTel = tel.replace(/\D/g, "").length >= 10;
    if (!(await dialog.confirmar({
      titulo: `Enviar acesso a ${rotulo(l)}?`,
      texto: temTel
        ? `Gera uma NOVA senha provisória (a atual deixa de valer) e envia o endereço, o login e a senha por WhatsApp para ${tel}. No primeiro acesso a pessoa cria a própria senha.`
        : "Gera uma NOVA senha provisória. Este cadastro não tem WhatsApp: na próxima janela você digita o número para enviar.",
      okLabel: temTel ? "Gerar e enviar" : "Gerar senha",
    }))) return;
    setBusy(l.id);
    try {
      const res = await api.acessosLojaGerarSenha(tipoApi, l.id);
      if (!(res.ok && res.senha)) { dialog.erro("Não consegui gerar a senha.", res.msg || res.error || ""); return; }
      const senha = res.senha;
      setCopiado(false); setWhatsTel(tel); setWhatsErro(""); setWhatsEnv(temTel ? "enviando" : "");
      setSenhaGer({ id: l.id, whats: tel, nome: res.nome || l.nome, cnpj: res.cnpj || l.cnpj, tipoDoc: res.tipo_doc || l.tipo_doc, senha, aba });
      carregar();
      if (temTel) {
        try {
          const w = await api.acessosLojaEnviarWhats(tipoApi, l.id, tel, senha);
          if (w.ok) setWhatsEnv("ok"); else { setWhatsEnv(""); setWhatsErro(w.msg || (w.error ? "Não enviou: " + w.error : "Não consegui enviar (" + (w.motivo || "falha") + "). Confira o número e a conexão do WhatsApp.")); }
        } catch (e) { setWhatsEnv(""); setWhatsErro((e as Error).message); }
      }
    } catch (e) { dialog.erro("Não consegui gerar a senha.", (e as Error).message); }
    finally { setBusy(""); }
  }

  async function bloquear(l: Linha) {
    const bloq = !l.bloqueado;
    if (bloq && !(await dialog.confirmar({ titulo: `Bloquear o acesso de ${rotulo(l)}?`, texto: "Quem estiver logado sai da loja e não consegue entrar até você liberar.", okLabel: "Bloquear", perigo: true }))) return;
    setBusy(l.id);
    try {
      const res = await api.acessosLojaBloquear(tipoApi, l.id, bloq);
      if (res.ok) carregar(); else dialog.erro("Não consegui alterar o acesso.", res.msg || res.error || "");
    } catch (e) { dialog.erro("Não consegui alterar o acesso.", (e as Error).message); }
    finally { setBusy(""); }
  }

  async function salvarDoc() {
    if (!docJan) return;
    setDocErro(""); setBusy(docJan.l.id);
    try {
      const res = await api.acessosLojaCorrigirDoc(tipoApi, docJan.l.id, docVal);
      if (res.ok) { setDocJan(null); setDocVal(""); carregar(); } else setDocErro(res.msg || res.error || "Não consegui salvar.");
    } catch (e) { setDocErro((e as Error).message); }
    finally { setBusy(""); }
  }

  function textoWhats(s: NonNullable<typeof senhaGer>) {
    const loja = s.aba === "clientes" ? "https://pedidos.bigtricot.com.br" : "https://vendas.bigtricot.com.br";
    return `Big Tricot — acesso à loja\n${s.aba === "clientes" ? "Loja" : "Portal do representante"}: ${loja}\n${s.tipoDoc === "CPF" ? "CPF" : "CNPJ"}: ${fmtDoc(s.cnpj, s.tipoDoc)}\nSenha provisória: ${s.senha}\nNo primeiro acesso você cria a sua própria senha.`;
  }

  return (
    <div className="quadro-page tec-nova">
      <div className="tnv tnv-app" style={{ height: "calc(100vh - 150px)" }}>
        <div className="tnv-faixa">
          <h1>Acessos das lojas</h1>
          <span className="tnv-fsp" />
          <span style={{ fontSize: 12, color: "#9fb0cc" }}>Login: CNPJ + senha</span>
        </div>
        <div className="tnv-dtabs-wrap">
          <div className="tnv-dtabs">
            {(["representantes", "clientes"] as Aba[]).map((k) => (
              <button key={k} className={"tnv-dtab cp-tab" + (!wpp && aba === k ? " on" : "")} onClick={() => { setWpp(false); setAba(k); setFiltro(k === "clientes" ? "erp" : "todos"); }}>
                <span className="main"><span className="nm">{k === "clientes" ? "Clientes (loja pedidos.)" : "Representantes (loja vendas.)"}</span></span>
                <span className="ct">{d ? d.resumo[k].total : "…"}</span>
              </button>
            ))}
            <button className={"tnv-dtab cp-tab" + (wpp ? " on" : "")} onClick={() => setWpp(true)}><span className="main"><span className="nm">Clientes pelo WhatsApp</span></span></button>
          </div>
        </div>
        {wpp ? <AcessoWhatsapp /> : <>
        <div className="tnv-tools">
          <label className="tnv-search"><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nome, CNPJ ou código Syntech…" /></label>
          <button className="tnv-tbtn" onClick={carregar}>Atualizar</button>
        </div>
        <div className="tnv-kstrip">
          {lista.map(([k, nm, f]) => (
            <button key={k} className={"tnv-ki" + (filtro === k ? " on" : "")} onClick={() => setFiltro(k)}>
              <span className={"kn " + (k === "sem" || k === "inv" || k === "bloq" ? "red" : k === "aj" || k === "rep" ? "orange" : k === "senha" ? "teal" : "")}>{d ? contar(f as (x: never) => boolean) : "…"}</span><span className="kl">{nm}</span>
            </button>
          ))}
        </div>
        <div className="tnv-tblbox">
          <div className="tnv-scroll">
            <table className="tnv-grid tnv-simple tnv-wide rmt" style={{ width: "100%", minWidth: aba === "representantes" ? 1700 : 1740, cursor: "default" }}>
              <colgroup><col style={{ width: "100px" }} /><col style={{ minWidth: "240px" }} />{aba !== "representantes" && <col style={{ width: "160px" }} />}<col style={{ width: "180px" }} /><col style={{ width: "100px" }} /><col style={{ width: "100px" }} /><col style={{ width: "130px" }} /><col style={{ width: "190px" }} /><col style={{ width: "560px" }} /></colgroup>
              <thead><tr>
                <th><div className="thin">Cód. Syntech</div></th><th><div className="thin">{aba === "clientes" ? "Razão social" : "Representante"}</div></th>{aba !== "representantes" && <th><div className="thin">CNPJ / CPF</div></th>}
                <th><div className="thin">Situação do documento</div></th><th><div className="thin">Senha</div></th><th><div className="thin">Acesso</div></th><th><div className="thin">Último acesso</div></th><th><div className="thin">Formas de pagamento</div></th><th className="r"><div className="thin">Ações</div></th>
              </tr></thead>
              <tbody>
                {erro ? <tr><td colSpan={aba === "representantes" ? 9 : 8}><div className="tnv-vaz2">{erro}</div></td></tr>
                  : !d ? <tr><td colSpan={aba === "representantes" ? 9 : 8}><div className="tnv-vaz2">Carregando…</div></td></tr>
                  : linhas.length === 0 ? <tr><td colSpan={aba === "representantes" ? 9 : 8}><div className="tnv-vaz2">— nada neste filtro</div></td></tr>
                  : linhas.slice(0, MAX_LINHAS).map((x, i) => {
                    const motivo = motivoSemSenha(x);
                    const semDoc = x.doc_situacao === "sem" || x.doc_situacao === "invalido";
                    const ocupado = busy === x.id;
                    return (
                      <tr key={x.id} className={i % 2 ? "alt" : ""} style={{ cursor: "default" }}>
                        <td><span className="tnv-num">{x.codigo_erp || "—"}</span></td>
                        <td>{aba === "representantes" ? <span className="tnv-cli" title={x.nome}>{x.nome}{(x as DiagAcessos["representantes"][number]).tambem_cliente ? " · também é cliente" : ""}</span> : <ClienteNome c={idCli(x.id, x.nome)} />}</td>
                        {aba !== "representantes" && <td><span className="tnv-num" title={x.cnpj_original ? "Cadastro: " + x.cnpj_original : ""}>{fmtDoc(x.cnpj, x.tipo_doc)}</span></td>}
                        <td><SitDoc r={x} /></td>
                        <td><span className={"cp-sit " + (x.tem_senha ? "rec" : "rus")}><i />{x.tem_senha ? "Tem senha" : "Sem senha"}</span></td>
                        <td><span className={"cp-sit " + (x.bloqueado ? "fal" : "ef")}><i />{x.bloqueado ? "Bloqueado" : aba === "representantes" && !(x as DiagAcessos["representantes"][number]).ativo ? "Inativo" : "Liberado"}</span></td>
                        <td><span className="tnv-dt tnv-num">{dataHora(x.ultimo_acesso)}</span></td>
                        {aba === "representantes" && (() => {
                          const rp = x as DiagAcessos["representantes"][number];
                          const n = rp.loja_prazos ? rp.loja_prazos.split(",").filter(Boolean).length : 0;
                          return (
                            <td>
                              <button className="tnv-ab sec" style={{ width: "auto", padding: "0 10px", color: n || rp.interno ? undefined : "#b45309" }} title={rp.interno ? "Equipe (admin): as formas são marcadas cliente a cliente, na ficha do cliente" : "Marcar as formas de pagamento que os clientes deste representante veem"} disabled={rp.interno} onClick={() => { setFormasJan({ id: rp.id, nome: rp.nome, interno: rp.interno }); setFormasSel(rp.loja_prazos ? rp.loja_prazos.split(",").map((s) => s.trim()).filter(Boolean) : []); setFormasErro(""); }}>{rp.interno ? "Por cliente" : n ? `${n} forma${n > 1 ? "s" : ""} · editar` : "Nenhuma · marcar"}</button>
                            </td>
                          );
                        })()}
                        {aba !== "representantes" && (() => {
                          const cl = x as DiagAcessos["clientes"][number];
                          const n = cl.loja_prazos ? cl.loja_prazos.split(",").filter(Boolean).length : 0;
                          return (
                            <td>
                              <button className="tnv-ab sec" style={{ width: "auto", padding: "0 10px", color: n ? undefined : "#b45309" }} title="Marcar as formas de pagamento que este cliente vê" onClick={() => { setFormasJan({ id: cl.id, nome: cl.nome, interno: false, cliente: true }); setFormasSel(cl.loja_prazos ? cl.loja_prazos.split(",").map((s) => s.trim()).filter(Boolean) : []); setFormasErro(""); }}>{n ? `${n} forma${n > 1 ? "s" : ""} · editar` : "Nenhuma · marcar"}</button>
                            </td>
                          );
                        })()}
                        <td>
                          <div className="rm-acts">
                            {aba !== "representantes" && <button className="tnv-ab sec" style={{ width: "auto", padding: "0 10px" }} title="Abre o cadastro completo do cliente em outra aba" onClick={() => window.open("/clientes/" + encodeURIComponent(x.id), "_blank", "noopener")}>Abrir cadastro</button>}
                            {semDoc && <button className="tnv-ab sec" style={{ width: "auto", padding: "0 10px" }} disabled={ocupado} onClick={() => { setDocJan({ l: x }); setDocVal(x.cnpj_original || ""); setDocErro(""); }}>Informar CNPJ</button>}
                            <button className="tnv-ab" style={{ width: "auto", padding: "0 10px" }} disabled={ocupado || !!motivo} title={motivo || "Gera uma senha provisória nova e envia login + senha por WhatsApp"} onClick={() => enviarAcesso(x)}>Enviar acesso</button>
                            <button className="tnv-ab sec" style={{ width: "auto", padding: "0 10px" }} disabled={ocupado || !!motivo} title={motivo || ""} onClick={() => gerarSenha(x)}>{x.tem_senha ? "Redefinir senha" : "Gerar senha"}</button>
                            <button className="tnv-ab sec" style={{ width: "auto", padding: "0 10px" }} disabled={ocupado || !!motivo} title={motivo || "Digite a senha que você quer dar"} onClick={() => { setPassJan(x); setPassVal(""); setPassErro(""); }}>Escolher senha</button>
                            <button className="tnv-ab sec" style={{ width: "auto", padding: "0 10px" }} disabled={ocupado} onClick={() => bloquear(x)}>{x.bloqueado ? "Liberar" : "Bloquear"}</button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
        <div className="tnv-foot">
          <span>Exibindo: <b>{Math.min(linhas.length, MAX_LINHAS)}</b> de <b>{linhas.length}</b>{linhas.length > MAX_LINHAS ? " (refine a busca para ver o resto)" : ""}</span>
          {r && aba === "representantes" && <span>Ativos sem CNPJ: <b>{r.ativos_sem_documento}</b></span>}
          {r && aba === "clientes" && <span>Com código Syntech e sem CNPJ: <b>{r.sem_documento_com_syntech}</b></span>}
          <span className="sp" />
          <span className="env">A senha gerada aparece uma única vez. A senha padrão antiga segue valendo até a migração terminar.</span>
        </div>
        </>}
      </div>

      {/* Janela da senha gerada (fora do .tnv: usa os tokens --ds-*) */}
      {senhaGer && (
        <div className="ds-dlg-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) setSenhaGer(null); }}>
          <div className="ds-pw" role="dialog" aria-modal="true">
            <div className="ds-pw-t"><span className="ds-pw-tt">Senha gerada</span><button className="ds-pw-x" title="fechar" onClick={() => setSenhaGer(null)}><Ic d={X} /></button></div>
            <div className="ds-pw-sub"><b>{senhaGer.aba === "clientes" ? <ClienteNome c={idCli(senhaGer.id, senhaGer.nome)} /> : senhaGer.nome}</b></div>
            <div className="ds-pw-b">
              <div className="ds-field"><label>{senhaGer.tipoDoc === "CPF" ? "CPF" : "CNPJ"} (login)</label><input readOnly value={fmtDoc(senhaGer.cnpj, senhaGer.tipoDoc)} /></div>
              <div className="ds-field" style={{ marginTop: 10 }}><label>Senha</label><input readOnly value={senhaGer.senha} style={{ fontFamily: "ui-monospace, Consolas, monospace", fontSize: 16, letterSpacing: ".04em" }} onFocus={(e) => e.currentTarget.select()} /></div>
              <div className="ds-field" style={{ marginTop: 10 }}><label>WhatsApp para enviar (DDD + número)</label><input inputMode="tel" value={whatsTel} onChange={(e) => { setWhatsTel(e.target.value); setWhatsErro(""); setWhatsEnv(""); }} placeholder="35 99999-9999" /></div>
              {whatsErro && <div className="ds-pw-erro">{whatsErro}</div>}
              {whatsEnv === "ok" && <div className="ds-pw-hint" style={{ color: "var(--ds-green)", fontWeight: 700 }}>Enviado no WhatsApp.</div>}
              <div className="ds-pw-hint" style={{ marginTop: 10 }}>Essa senha aparece <b>só agora</b>. Depois de fechar esta janela ela não pode ser vista de novo — se perder, é só redefinir. Copie e envie pelo WhatsApp.</div>
            </div>
            <div className="ds-df">
              <button className="ds-btn ds-sec" onClick={() => setSenhaGer(null)}>Fechar</button>
              <button className="ds-btn ds-sec" onClick={async () => { setCopiado(await copiar(senhaGer.senha)); }}>Copiar só a senha</button>
              <button className="ds-btn ds-pri" disabled={whatsEnv === "enviando" || whatsEnv === "ok"} onClick={async () => {
                setWhatsErro(""); setWhatsEnv("enviando");
                try {
                  const res = await api.acessosLojaEnviarWhats(senhaGer.aba === "clientes" ? "cliente" : "rep", senhaGer.id, whatsTel, senhaGer.senha);
                  if (res.ok) setWhatsEnv("ok"); else { setWhatsEnv(""); setWhatsErro(res.msg || (res.error ? "Não enviou: " + res.error : "Não consegui enviar (" + (res.motivo || "falha") + "). Confira o número e a conexão do WhatsApp.")); }
                } catch (e) { setWhatsEnv(""); setWhatsErro((e as Error).message); }
              }}>{whatsEnv === "enviando" ? "Enviando…" : whatsEnv === "ok" ? "Enviado ✓" : "Enviar no WhatsApp"}</button>
              <button className="ds-btn ds-sec" onClick={async () => { setCopiado(await copiar(textoWhats(senhaGer))); }}>{copiado ? "Copiado ✓" : "Copiar dados de acesso"}</button>
            </div>
          </div>
        </div>
      )}

      {/* Janela das FORMAS DE PAGAMENTO do representante */}
      {formasJan && (
        <div className="ds-dlg-bg" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) setFormasJan(null); }}>
          <div className="ds-pw" role="dialog" aria-modal="true">
            <div className="ds-pw-t"><span className="ds-pw-tt">Formas de pagamento</span><button className="ds-pw-x" title="fechar" onClick={() => setFormasJan(null)}><Ic d={X} /></button></div>
            <div className="ds-pw-sub"><b>{formasJan.cliente ? <ClienteNome c={idCli(formasJan.id, formasJan.nome)} /> : formasJan.nome}</b></div>
            <div className="ds-pw-b">
              <div className="ds-pw-hint" style={{ marginBottom: 8 }}>{formasJan.cliente ? "Este cliente passa a ver só as formas marcadas. Elas valem mais do que as do representante dele." : "Todo cliente que este representante atende passa a ver só as formas marcadas. Se um cliente tiver formas próprias, as dele valem mais."}</div>
              <div style={{ display: "grid", gap: 6 }}>
                {prazos.map((p) => (
                  <label key={p.codigo} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 14 }}>
                    <input type="checkbox" checked={formasSel.includes(p.codigo)} onChange={(e) => setFormasSel((m) => (e.target.checked ? [...m, p.codigo] : m.filter((c) => c !== p.codigo)))} />
                    {p.descricao}
                  </label>
                ))}
              </div>
              {formasErro && <div className="ds-pw-erro">{formasErro}</div>}
            </div>
            <div className="ds-df">
              <button className="ds-btn ds-sec" disabled={!!busy} onClick={() => setFormasJan(null)}>Cancelar</button>
              <button className="ds-btn ds-pri" disabled={!!busy} onClick={salvarFormas}>{busy ? "Salvando…" : "Salvar formas"}</button>
            </div>
          </div>
        </div>
      )}

      {/* Janela de ESCOLHER a senha */}
      {passJan && (
        <div className="ds-dlg-bg" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) setPassJan(null); }}>
          <div className="ds-pw" role="dialog" aria-modal="true">
            <div className="ds-pw-t"><span className="ds-pw-tt">Escolher a senha</span><button className="ds-pw-x" title="fechar" onClick={() => setPassJan(null)}><Ic d={X} /></button></div>
            <div className="ds-pw-sub"><b>{aba === "clientes" ? <ClienteNome c={idCli(passJan.id, passJan.nome)} /> : passJan.nome}</b> · {fmtDoc(passJan.cnpj, passJan.tipo_doc)}</div>
            <div className="ds-pw-b">
              <div className="ds-field"><label>Senha (mínimo 8 caracteres)</label><input autoFocus value={passVal} onChange={(e) => { setPassVal(e.target.value); setPassErro(""); }} placeholder="Digite a senha que você quer" style={{ fontFamily: "ui-monospace, Consolas, monospace" }} /></div>
              <div className="ds-pw-hint" style={{ marginTop: 8 }}>{passJan.tem_senha ? "Isso substitui a senha atual e derruba quem estiver logado. " : ""}Depois de salvar, uma janela mostra os dados para copiar e enviar. Evite senhas fáceis de adivinhar.</div>
              {passErro && <div className="ds-pw-erro">{passErro}</div>}
            </div>
            <div className="ds-df">
              <button className="ds-btn ds-sec" disabled={!!busy} onClick={() => setPassJan(null)}>Cancelar</button>
              <button className="ds-btn ds-pri" disabled={!!busy || passVal.length < 8} onClick={() => gerarSenha(passJan, passVal)}>{busy ? "Salvando…" : "Salvar senha"}</button>
            </div>
          </div>
        </div>
      )}

      {/* Janela de informar CNPJ/CPF */}
      {docJan && (
        <div className="ds-dlg-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) setDocJan(null); }}>
          <div className="ds-pw" role="dialog" aria-modal="true">
            <div className="ds-pw-t"><span className="ds-pw-tt">Informar CNPJ / CPF</span><button className="ds-pw-x" title="fechar" onClick={() => setDocJan(null)}><Ic d={X} /></button></div>
            <div className="ds-pw-sub"><b>{aba === "clientes" ? <ClienteNome c={idCli(docJan.l.id, docJan.l.nome)} /> : docJan.l.nome}</b></div>
            <div className="ds-pw-b">
              <div className="ds-field"><label>CNPJ (14 dígitos) ou CPF (11 dígitos)</label><input autoFocus inputMode="numeric" value={docVal} onChange={(e) => { setDocVal(e.target.value); setDocErro(""); }} placeholder="00.000.000/0000-00" /></div>
              <div className="ds-pw-hint" style={{ marginTop: 8 }}>Com ou sem pontuação. É o login da pessoa na loja.</div>
              {docErro && <div className="ds-pw-erro">{docErro}</div>}
            </div>
            <div className="ds-df">
              <button className="ds-btn ds-sec" onClick={() => setDocJan(null)}>Cancelar</button>
              <button className="ds-btn ds-pri" disabled={!!busy} onClick={salvarDoc}>{busy ? "Salvando…" : "Salvar"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
