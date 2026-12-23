// ACESSO PELO WHATSAPP (aba de "Acessos das lojas", só Master): liga/desliga, relatório dos números dos clientes
// para regularizar o cadastro e o registro de envios, falhas e tentativas. Os códigos nunca aparecem aqui.
import { useEffect, useMemo, useState } from "react";
import { api, type RelatorioWpp, type LinhaWpp } from "../api";
import { dialog } from "../ds/dialog";
import ClienteNome, { casaCliente, textoCliente } from "./ClienteNome";
import { useClientesIds } from "./useClientesIds";

const PROBLEMA: Record<string, [string, string]> = {
  ausente: ["Sem número", "fal"], invalido: ["Número inválido", "fal"], duplicado: ["Número em vários cadastros", "ag"],
  representante: ["Número de representante", "fal"], documento_repetido: ["CNPJ repetido", "fal"],
  desatualizado: ["Pode estar desatualizado", "ag"], fixo: ["Telefone fixo (conferir)", "rus"], conferido: ["Mesmo responsável (conferido)", "ef"],
};
const EVENTO: Record<string, string> = {
  codigo_enviado: "Código enviado", codigo_nao_enviado: "Código não enviado", falha_envio: "Falha no envio", sem_whatsapp: "Número sem WhatsApp",
  codigo_ok: "Entrou com o código", codigo_errado: "Código errado", senha_ok: "Entrou com a senha", senha_erro: "Senha errada", senha_trocada: "Criou senha nova",
  pediu_ajuda: "Avisou que não recebeu", limite_pedidos: "Limite de pedidos atingido", limite_tentativas: "Limite de tentativas atingido",
  canal_indisponivel: "WhatsApp indisponível", numero_corrigido: "Número corrigido", acesso_ligado: "Acesso ligado", acesso_desligado: "Acesso desligado",
  responsavel_conferido: "Responsável conferido", responsavel_retirado: "Conferência retirada", teste_ligado: "Teste ligado para um cadastro", teste_encerrado: "Teste encerrado",
};
const MOTIVO: Record<string, string> = {
  cnpj_sem_cadastro: "CNPJ não está no cadastro", documento_repetido: "CNPJ em mais de um cadastro", sem_autorizacao: "Sem acesso liberado ou bloqueado",
  sem_numero: "Cadastro sem número", numero_invalido: "Número inválido", numero_de_representante: "É número de representante", numero_compartilhado: "Número em vários cadastros", entrar: "para entrar", senha: "para trocar a senha",
};
const FILTROS: [string, string, string][] = [
  ["todos", "Para regularizar", ""], ["ausente", "Sem número", "red"], ["invalido", "Inválido", "red"], ["duplicado", "Duplicado", "orange"],
  ["desatualizado", "Desatualizado", "orange"], ["representante", "De representante", "red"], ["fixo", "Fixo", ""], ["conferido", "Conferidos", "teal"], ["registro", "Registro", ""],
];
const MAX = 500;
const quando = (iso: string) => { const d = new Date(iso.replace(" ", "T") + "Z"); return isNaN(+d) ? iso : d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }); };
const doc = (d: string) => (d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : d.length === 11 ? d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4") : d || "—");
const paraRegularizar = (l: LinhaWpp) => l.problemas.some((p) => p !== "conferido" && p !== "fixo");

export default function AcessoWhatsapp() {
  const [d, setD] = useState<RelatorioWpp | null>(null);
  const idCli = useClientesIds();
  const [erro, setErro] = useState("");
  const [filtro, setFiltro] = useState("todos");
  const [busca, setBusca] = useState("");
  const [busy, setBusy] = useState(false);
  const [jan, setJan] = useState<LinhaWpp | null>(null);
  const [num, setNum] = useState("");
  const [janErro, setJanErro] = useState("");
  const [cnpjTeste, setCnpjTeste] = useState("");
  const carregar = () => { setErro(""); api.acessoWppRelatorio().then((r) => { if (r.linhas) setD(r); else setErro(r.msg || r.error || "Não consegui carregar."); }).catch((e) => setErro((e as Error).message)); };
  useEffect(carregar, []);

  const q = busca.trim().toLowerCase(), qd = q.replace(/\D/g, "");
  const passa = (l: LinhaWpp, f: string) => (f === "todos" ? paraRegularizar(l) : l.problemas.includes(f));
  const linhas = useMemo(() => (d && filtro !== "registro" ? d.linhas.filter((l) => passa(l, filtro) && (!q || casaCliente(idCli(l.id, l.nome), q) || l.representante.toLowerCase().includes(q) || (!!qd && (l.cnpj.includes(qd) || l.whatsapp.replace(/\D/g, "").includes(qd))))) : []), [d, filtro, q, qd, idCli]);
  const registros = d && filtro === "registro" ? d.registros.filter((r) => !q || casaCliente(r, q) || (!!qd && (r.cnpj || "").includes(qd))) : [];

  async function ligar(v: boolean) {
    if (!(await dialog.confirmar(v
      ? { titulo: "Ligar o acesso pelo WhatsApp?", texto: "A loja passa a mostrar o botão Entrar pelo WhatsApp e a enviar códigos pelo número do sistema. A entrada por senha continua igual.", okLabel: "Ligar" }
      : { titulo: "Desligar o acesso pelo WhatsApp?", texto: "O botão some da loja. A entrada por senha continua funcionando.", okLabel: "Desligar", perigo: true }))) return;
    setBusy(true);
    try { const r = await api.acessoWppLigar(v); if (!r.ok) dialog.erro("Não consegui alterar.", r.msg || r.error || ""); carregar(); }
    catch (e) { dialog.erro("Não consegui alterar.", (e as Error).message); }
    finally { setBusy(false); }
  }
  async function teste(cnpj: string) {
    setBusy(true);
    try { const r = await api.acessoWppTeste(cnpj); if (!r.ok) dialog.erro("Não consegui salvar o teste.", r.msg || r.error || ""); else setCnpjTeste(""); carregar(); }
    catch (e) { dialog.erro("Não consegui salvar o teste.", (e as Error).message); }
    finally { setBusy(false); }
  }
  async function responsavel(l: LinhaWpp, liberar: boolean) {
    if (!(await dialog.confirmar(liberar
      ? { titulo: "É o mesmo responsável?", texto: `O número de ${textoCliente(idCli(l.id, l.nome))} também está em: ${l.compartilhado_com.join(", ")}. Confirme só se a mesma pessoa está autorizada a entrar em todos esses cadastros. O código passa a ser enviado para esse número.`, okLabel: "Confirmar responsável" }
      : { titulo: "Retirar a conferência?", texto: "O código deixa de ser enviado para esse número enquanto ele estiver em vários cadastros.", okLabel: "Retirar", perigo: true }))) return;
    setBusy(true);
    try { const r = await api.acessoWppResponsavel(l.nucleo, liberar); if (!r.ok) dialog.erro("Não consegui salvar.", r.msg || r.error || ""); carregar(); }
    catch (e) { dialog.erro("Não consegui salvar.", (e as Error).message); }
    finally { setBusy(false); }
  }
  async function salvarNumero() {
    if (!jan) return;
    setBusy(true); setJanErro("");
    try { const r = await api.acessoWppNumero(jan.id, num); if (r.ok) { setJan(null); carregar(); } else setJanErro(r.msg || r.error || "Não consegui salvar."); }
    catch (e) { setJanErro((e as Error).message); }
    finally { setBusy(false); }
  }
  function baixar() {
    const cel = (v: string) => '"' + v.replace(/"/g, '""').replace(/^([=+\-@])/, "'$1") + '"';
    const csv = [["Cliente", "CNPJ/CPF", "Representante", "WhatsApp no cadastro", "Problemas", "Sinais", "Outros cadastros com o número", "Recebe código"],
      ...linhas.map((l) => [l.nome, doc(l.cnpj), l.representante, l.whatsapp, l.problemas.map((p) => PROBLEMA[p]?.[0] || p).join(", "), l.suspeitas.join(", "), l.compartilhado_com.join(", "), l.recebe ? "Sim" : "Não"])]
      .map((r) => r.map(cel).join(";")).join("\r\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" })); a.download = "clientes-whatsapp.csv"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  const canal = d?.canal;
  const t = d?.teste;
  const bt = { width: "auto", padding: "0 10px" } as const;
  return (
    <>
      <div className="tnv-tools">
        <label className="tnv-search"><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por cliente, CNPJ, número ou representante…" /></label>
        {canal && <span className={"cp-sit " + (canal.ligado ? "rec" : t ? "ag" : "rus")}><i />{canal.ligado ? "Ligado para todos" : t ? "Em teste: só um cadastro" : "Desligado para os clientes"}</span>}
        {canal && <span className={"cp-sit " + (canal.conectado ? "rec" : "fal")}><i />{canal.conectado ? "Z-API conectada" : canal.motivo || "Z-API desconectada"}</span>}
        <span className="tnv-fsp" />
        <button className="tnv-tbtn" onClick={carregar}>Atualizar</button>
        <button className="tnv-tbtn" disabled={!linhas.length} onClick={baixar}>Baixar lista</button>
        {canal && <button className={"tnv-ab" + (canal.ligado ? " sec" : "")} style={{ width: "auto", padding: "0 14px", height: 34 }} disabled={busy} onClick={() => ligar(!canal.ligado)}>{canal.ligado ? "Desligar acesso" : "Ligar para todos"}</button>}
      </div>
      {canal && !canal.ligado && (
        <div className="tnv-tools">
          {!t ? (<>
            <b>Testar com um cadastro só</b>
            <label className="tnv-search" style={{ maxWidth: 280 }}><input value={cnpjTeste} inputMode="numeric" onChange={(e) => setCnpjTeste(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && cnpjTeste.replace(/\D/g, "").length >= 11) teste(cnpjTeste); }} placeholder="CNPJ ou CPF do cadastro" /></label>
            <button className="tnv-ab pri" style={{ width: "auto", padding: "0 14px", height: 34 }} disabled={busy || cnpjTeste.replace(/\D/g, "").length < 11} onClick={() => teste(cnpjTeste)}>Testar só com ele</button>
            <span style={{ fontSize: 12, color: "var(--faint)" }}>Os outros clientes não veem nada.</span>
          </>) : (<>
            <span><b>{t.nome || "Cadastro"}</b> · {doc(t.doc)} · WhatsApp no cadastro: <b className="tnv-num">{t.whatsapp || "—"}</b></span>
            <span className={"cp-sit " + (t.recebe && t.tem_whatsapp !== false ? "rec" : "fal")}><i />{!t.recebe ? "Não recebe: " + (MOTIVO[t.motivo] || t.motivo) : t.tem_whatsapp === false ? "O número não tem WhatsApp" : t.tem_whatsapp ? "Pode receber · número com WhatsApp" : "Pode receber"}</span>
            <span className="tnv-fsp" />
            <button className="tnv-ab sec" style={{ width: "auto", padding: "0 14px", height: 34 }} disabled={busy} onClick={() => teste("")}>Encerrar teste</button>
          </>)}
        </div>
      )}
      <div className="tnv-kstrip">
        {FILTROS.map(([k, nm, cor]) => (
          <button key={k} className={"tnv-ki" + (filtro === k ? " on" : "")} onClick={() => setFiltro(k)}>
            <span className={"kn " + cor}>{!d ? "…" : k === "registro" ? d.registros.length : d.linhas.filter((l) => passa(l, k)).length}</span><span className="kl">{nm}</span>
          </button>
        ))}
      </div>
      <div className="tnv-tblbox">
        <div className="tnv-scroll">
          {filtro !== "registro" ? (
            <table className="tnv-grid tnv-simple tnv-wide rmt" style={{ width: "100%", minWidth: 1100, cursor: "default" }}>
              <colgroup><col /><col style={{ width: 165 }} /><col style={{ width: 145 }} /><col style={{ width: 175 }} /><col style={{ width: 250 }} /><col style={{ width: 300 }} /></colgroup>
              <thead><tr>{["Cliente", "CNPJ / CPF", "Representante", "Número no cadastro", "Situação"].map((t) => <th key={t}><div className="thin">{t}</div></th>)}<th className="r"><div className="thin">Ações</div></th></tr></thead>
              <tbody>
                {erro ? <tr><td colSpan={6}><div className="tnv-vaz2">{erro}</div></td></tr>
                  : !d ? <tr><td colSpan={6}><div className="tnv-vaz2">Carregando…</div></td></tr>
                  : !linhas.length ? <tr><td colSpan={6}><div className="tnv-vaz2">— nada neste filtro</div></td></tr>
                  : linhas.slice(0, MAX).map((l, i) => (
                    <tr key={l.id} className={i % 2 ? "alt" : ""} style={{ cursor: "default" }}>
                      <td><ClienteNome c={idCli(l.id, l.nome)} /></td>
                      <td><span className="tnv-num">{doc(l.cnpj)}</span></td>
                      <td><span className="tnv-cli" title={l.representante}>{l.representante || "—"}</span></td>
                      <td><span className="tnv-num">{l.whatsapp || "—"}</span></td>
                      <td style={{ whiteSpace: "normal" }}>
                        {l.problemas.map((p) => <div key={p}><span className={"cp-sit " + (PROBLEMA[p]?.[1] || "rus")} title={p === "duplicado" || p === "conferido" ? "Também em: " + l.compartilhado_com.join(", ") : p === "desatualizado" ? l.suspeitas.join(" · ") : ""}><i />{PROBLEMA[p]?.[0] || p}</span></div>)}
                        {l.suspeitas.length > 0 && <div style={{ fontSize: 11.5, color: "var(--faint)" }}>{l.suspeitas.join(" · ")}</div>}
                      </td>
                      <td>
                        <div className="rm-acts">
                          <button className="tnv-ab sec" style={bt} disabled={busy} onClick={() => { setJan(l); setNum(l.whatsapp); setJanErro(""); }}>Corrigir número</button>
                          {l.problemas.includes("duplicado") && !l.problemas.includes("representante") && <button className="tnv-ab sec" style={bt} disabled={busy} onClick={() => responsavel(l, true)}>Mesmo responsável</button>}
                          {l.problemas.includes("conferido") && <button className="tnv-ab sec" style={bt} disabled={busy} onClick={() => responsavel(l, false)}>Retirar conferência</button>}
                        </div>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          ) : (
            <table className="tnv-grid tnv-simple tnv-wide rmt" style={{ width: "100%", minWidth: 900, cursor: "default" }}>
              <colgroup><col style={{ width: 150 }} /><col style={{ width: 230 }} /><col /><col style={{ width: 175 }} /><col style={{ width: 320 }} /></colgroup>
              <thead><tr>{["Quando", "O que aconteceu", "Cliente", "CNPJ / CPF", "Detalhe"].map((t) => <th key={t}><div className="thin">{t}</div></th>)}</tr></thead>
              <tbody>
                {!registros.length ? <tr><td colSpan={5}><div className="tnv-vaz2">— sem registros</div></td></tr> : registros.map((r, i) => (
                  <tr key={r.id} className={i % 2 ? "alt" : ""} style={{ cursor: "default" }}>
                    <td><span className="tnv-dt tnv-num">{quando(r.quando)}</span></td>
                    <td>{EVENTO[r.evento] || r.evento}</td>
                    <td><ClienteNome c={r} /></td>
                    <td><span className="tnv-num">{r.cnpj ? doc(r.cnpj) : "—"}</span></td>
                    <td><span className="tnv-cli" title={r.detalhe || ""}>{r.detalhe ? MOTIVO[r.detalhe] || r.detalhe : "—"}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
      <div className="tnv-foot">
        {d && <span>Podem receber o código: <b>{d.recebem}</b> de <b>{d.total}</b> clientes com CNPJ/CPF</span>}
        {d && <span>Últimas 24 h: <b>{Number(d.dia.enviados || 0)}</b> enviados · <b>{Number(d.dia.entradas || 0)}</b> entradas · <b>{Number(d.dia.falhas || 0)}</b> falhas · <b>{Number(d.dia.erros || 0)}</b> erros de digitação</span>}
        <span className="sp" />
        <span className="env">{linhas.length > MAX ? `Mostrando ${MAX} de ${linhas.length} (refine a busca)` : "Os códigos nunca são guardados nem mostrados."}</span>
      </div>
      {jan && (
        <div className="ds-dlg-bg" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) setJan(null); }}>
          <div className="ds-pw" role="dialog" aria-modal="true">
            <div className="ds-pw-t"><span className="ds-pw-tt">Corrigir número</span><button className="ds-pw-x" title="fechar" onClick={() => setJan(null)}>×</button></div>
            <div className="ds-pw-sub"><b><ClienteNome c={idCli(jan.id, jan.nome)} /></b> · {doc(jan.cnpj)}</div>
            <div className="ds-pw-b">
              <div className="ds-field"><label>WhatsApp do cliente (DDD + número)</label><input autoFocus inputMode="tel" value={num} onChange={(e) => { setNum(e.target.value); setJanErro(""); }} placeholder="35 99999-9999" /></div>
              <div className="ds-pw-hint" style={{ marginTop: 8 }}>Antes de trocar, confirme com o cliente por um contato que você já conhece. É para este número que o código de acesso será enviado.</div>
              {janErro && <div className="ds-pw-erro">{janErro}</div>}
            </div>
            <div className="ds-df">
              <button className="ds-btn ds-sec" disabled={busy} onClick={() => setJan(null)}>Cancelar</button>
              <button className="ds-btn ds-pri" disabled={busy || num.replace(/\D/g, "").length < 10} onClick={salvarNumero}>{busy ? "Salvando…" : "Salvar número"}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
