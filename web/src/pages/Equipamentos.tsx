// ACESSOS E EQUIPAMENTOS (só o Master): modo de cada aparelho, quem está conectado, tentativas e histórico.
import { useEffect, useState, type FormEvent } from "react";
import { chamar, iniciarAcesso, type Equip } from "../acesso";
import { dialog } from "../ds/dialog";

type Linha = Record<string, string | number | null>;
interface Painel { modos_ativos: boolean; so_equipamento?: boolean; este: string | null; equipamentos: (Equip & { ultimo_acesso: string | null })[]; sessoes: Linha[]; tentativas: Linha[]; historico: Linha[]; usuarios: Linha[] }

const SETORES = [["", "Nenhum"], ["tecelagem", "Tecelagem"], ["passadoria", "Passadoria"], ["corte", "Corte"], ["costura", "Costura"], ["revisao", "Revisão"], ["estoque", "Estoque"], ["expedicao", "Expedição"], ["fiscal", "Fiscal"], ["transporte", "Transporte"]];
const MODOS = [["individual", "Individual"], ["compartilhado", "Compartilhado"], ["terminal", "Terminal"]];
const TEMPOS: [number, string][] = [[5, "5 minutos"], [15, "15 minutos"], [30, "30 minutos"], [60, "1 hora"], [120, "2 horas"], [0, "Não bloquear"]];
const nomeDe = (lista: string[][], k: string) => lista.find((x) => x[0] === k)?.[1] || k || "—";
// o banco grava em horário universal; mostra no horário do Brasil
const quando = (s: unknown) => (s ? new Date(String(s).replace(" ", "T") + "Z").toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");

async function pedir(url: string, corpo: unknown, metodo = "POST") {
  const r = await fetch(url, { method: metodo, headers: { "Content-Type": "application/json", Authorization: "Bearer " + (localStorage.getItem("token") || "") }, body: JSON.stringify(corpo) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) await dialog.alerta((j as { msg?: string }).msg || "Não foi possível. Tente de novo.");
  return r.ok;
}

function Tabela({ colunas, linhas, vazio }: { colunas: string[]; linhas: React.ReactNode[][]; vazio: string }) {
  return (
    <div className="ds-table ds-acesso-tab">
      <table>
        <thead><tr>{colunas.map((c) => <th key={c}>{c}</th>)}</tr></thead>
        <tbody>
          {linhas.map((l, i) => <tr key={i}>{l.map((v, k) => <td key={k} data-r={colunas[k]}>{v}</td>)}</tr>)}
          {!linhas.length && <tr><td colSpan={colunas.length} className="ds-muted">{vazio}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

export function Equipamentos() {
  const [p, setP] = useState<Painel | null>(null);
  const [aba, setAba] = useState("equipamentos");
  const [nome, setNome] = useState("");
  const [setor, setSetor] = useState("");
  const [modo, setModo] = useState("individual");
  const [tempo, setTempo] = useState(30);
  const carregar = () => chamar("/api/acesso/painel").then((r) => { if (r.status === 200) setP(r.j as unknown as Painel); });
  useEffect(() => { carregar(); }, []);
  const este = p?.equipamentos.find((e) => e.id === p.este);
  useEffect(() => { if (este) { setNome(este.nome); setSetor(este.setor); setModo(este.modo); setTempo(este.bloqueio_min); } }, [p?.este, este?.nome, este?.setor, este?.modo, este?.bloqueio_min]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!p) return <div className="ds-muted">Carregando…</div>;

  async function cadastrar(e: FormEvent) {
    e.preventDefault();
    if (modo === "terminal" && !(await dialog.confirmar({ titulo: "Deixar este aparelho como terminal?", texto: "Você será desconectado aqui. Depois, cada alteração neste aparelho pedirá usuário e senha." }))) return;
    if (!(await pedir("/api/acesso/equipamentos", { nome, setor, modo, bloqueio_min: tempo }))) return;
    await iniciarAcesso();
    if (modo === "terminal" && p!.modos_ativos) { location.replace("/"); return; }
    carregar();
  }
  const alterar = async (id: string, mudanca: Record<string, unknown>) => { await pedir("/api/acesso/equipamentos/" + id, mudanca, "PUT"); await iniciarAcesso(); carregar(); };
  async function ligar(ativo: boolean) {
    if (ativo && !(await dialog.confirmar({ titulo: "Ligar o acesso por equipamento?", texto: "Os aparelhos cadastrados passam a seguir o modo de cada um. Os não cadastrados continuam como hoje." }))) return;
    await pedir("/api/acesso/chave", { ativo }); await iniciarAcesso(); carregar();
  }
  async function ligarSo(ativo: boolean) {
    const n = p!.equipamentos.filter((e) => e.ativo).length;
    if (ativo && !(await dialog.confirmar({ titulo: "Travar o sistema só para a fábrica?", texto: `Quem não é administrador só vai conseguir entrar nos ${n} equipamento${n === 1 ? "" : "s"} cadastrado${n === 1 ? "" : "s"} abaixo. Em qualquer outro computador aparece "Computador não autorizado". Quem já está conectado fora da fábrica perde a sessão. O administrador continua entrando de qualquer lugar. Confira se todos os computadores da fábrica já estão cadastrados.` }))) return;
    await pedir("/api/acesso/so-equipamento", { ativo }); carregar();
  }
  const abas: [string, string][] = [["equipamentos", "Equipamentos"], ["conectados", `Conectados (${p.sessoes.length})`], ["usuarios", "Usuários"], ["tentativas", "Tentativas erradas"], ["historico", "Histórico"]];

  return (
    <div className="ds-acesso-pagina">
      <div className="ds-pagehd">
        <h1 className="ds-title">Acessos e equipamentos</h1>
        <label className="ds-acesso-marca"><input type="checkbox" checked={p.modos_ativos} onChange={(e) => ligar(e.target.checked)} /> Acesso por equipamento {p.modos_ativos ? "ligado" : "desligado"}</label>
        {p.modos_ativos && <label className="ds-acesso-marca" title="Ligado: quem não é administrador só entra em equipamento cadastrado. Desligado: como sempre foi."><input type="checkbox" checked={!!p.so_equipamento} onChange={(e) => ligarSo(e.target.checked)} /> Só na fábrica {p.so_equipamento ? "ligado" : "desligado"}</label>}
      </div>
      <div className="ds-tabs2">{abas.map(([k, t]) => <button key={k} type="button" className={"ds-tab2" + (aba === k ? " ds-on" : "")} onClick={() => setAba(k)}>{t}</button>)}</div>

      {aba === "equipamentos" && (
        <>
          <form className="ds-sec-box ds-acesso-form" onSubmit={cadastrar}>
            <div className="ds-sec-h"><span className="ds-name">{este ? "Este aparelho já está cadastrado" : "Cadastrar este aparelho"}</span></div>
            <div className="ds-acesso-linha">
              <div className="ds-field"><label>Nome do equipamento</label><input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Computador do Corte" required /></div>
              <div className="ds-field"><label>Setor</label><select value={setor} onChange={(e) => setSetor(e.target.value)}>{SETORES.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></div>
              <div className="ds-field"><label>Tipo de utilização</label><select value={modo} onChange={(e) => setModo(e.target.value)}>{MODOS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></div>
              <div className="ds-field"><label>Bloqueio por inatividade</label><select value={tempo} disabled={modo === "terminal"} onChange={(e) => setTempo(Number(e.target.value))}>{TEMPOS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></div>
              <button type="submit" className="ds-btn ds-pri">{este ? "Salvar neste aparelho" : "Cadastrar"}</button>
            </div>
          </form>
          <Tabela vazio="Nenhum equipamento cadastrado." colunas={["Equipamento", "Setor", "Tipo", "Bloqueio", "Último acesso", "Situação"]}
            linhas={p.equipamentos.map((e) => [
              <b>{e.nome}{e.id === p.este ? " (este)" : ""}</b>,
              <select value={e.setor} onChange={(x) => alterar(e.id, { setor: x.target.value })}>{SETORES.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>,
              <select value={e.modo} onChange={(x) => alterar(e.id, { modo: x.target.value })}>{MODOS.map(([k]) => <option key={k} value={k}>{nomeDe(MODOS, k)}</option>)}</select>,
              <select value={e.bloqueio_min} onChange={(x) => alterar(e.id, { bloqueio_min: Number(x.target.value) })}>{TEMPOS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>,
              quando(e.ultimo_acesso),
              <button type="button" className={"ds-btn ds-sm " + (e.ativo ? "ds-danger" : "ds-out")} onClick={() => alterar(e.id, { ativo: !e.ativo })}>{e.ativo ? "Desativar" : "Reativar"}</button>,
            ])} />
        </>
      )}

      {aba === "conectados" && (
        <Tabela vazio="Ninguém conectado." colunas={["Usuário", "Equipamento", "Entrou em", "Último acesso", "Situação", ""]}
          linhas={p.sessoes.map((s) => [
            <b>{s.nome}{p.sessoes.filter((x) => x.usuario_id === s.usuario_id).length > 1 ? " (em mais de um)" : ""}</b>,
            s.equipamento || "Fora da fábrica / não cadastrado", quando(s.criado_em), quando(s.ultimo_acesso), s.bloqueada_em ? "Bloqueada" : "Aberta",
            <button type="button" className="ds-btn ds-sm ds-danger" onClick={async () => { await pedir("/api/acesso/encerrar", { ref: s.ref }); carregar(); }}>Encerrar</button>,
          ])} />
      )}

      {aba === "usuarios" && (
        <Tabela vazio="Nenhum usuário." colunas={["Usuário", "Perfil", "Senha numérica", "Vários equipamentos", ""]}
          linhas={p.usuarios.map((u) => [
            <b>{u.nome}</b>, u.admin ? "Master" : "Usuário", u.admin ? "Usa senha forte" : u.tem_pin ? "Criada" : "Ainda não criou",
            u.admin ? "Sempre" : <label className="ds-acesso-marca"><input type="checkbox" checked={!!u.multi_sessao} onChange={async (e) => { await pedir("/api/acesso/multi", { usuario_id: u.id, permitir: e.target.checked }); carregar(); }} /> Permitir</label>,
            u.admin ? "" : <button type="button" className="ds-btn ds-sm ds-sec" onClick={async () => { if (await dialog.confirmar({ titulo: "Redefinir a senha numérica?", texto: `${u.nome} terá de criar uma nova. A trava por tentativas também é liberada.` })) { await pedir("/api/acesso/redefinir-pin", { usuario_id: u.id }); carregar(); } }}>Redefinir senha numérica</button>,
          ])} />
      )}

      {aba === "tentativas" && <Tabela vazio="Nenhuma tentativa errada." colunas={["Quando", "Usuário informado", "Onde", "Tipo"]} linhas={p.tentativas.map((t) => [quando(t.quando), t.usuario, t.origem, t.tipo])} />}
      {aba === "historico" && <Tabela vazio="Sem registros." colunas={["Quando", "Usuário", "Equipamento", "Setor", "O que fez", "Resultado"]} linhas={p.historico.map((h) => [quando(h.quando), h.usuario, h.equipamento || "—", nomeDe(SETORES, String(h.setor || "")), h.detalhe ? `${h.acao}: ${h.detalhe}` : h.acao, h.status ? (Number(h.status) < 400 ? "Feito" : "Recusado") : "—"])} />}
    </div>
  );
}
