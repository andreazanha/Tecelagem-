// Janelas do acesso por equipamento: identificar quem opera, trocar de usuário, tela bloqueada e senha numérica.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { api } from "../api";
import { getUser, setUser, getToken } from "../auth";
import { limparCache } from "../cacheTela";
import { acesso, avisar, bloquearTela, chamar, equipamentoAtivo, ouvir, type Pessoa } from "../acesso";

const Cadeado = () => <svg width="20" height="20" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>;

export function Caixa({ titulo, texto, onEnviar, children }: { titulo: string; texto?: string; onEnviar: (e: FormEvent) => void; children: ReactNode }) {
  return (
    <div className="ds-dlg-bg ds-dlg-top">
      <form className="ds-pw ds-acesso" role="dialog" aria-modal="true" onSubmit={onEnviar}>
        <div className="ds-pw-t"><span className="ds-pw-ic lib"><Cadeado /></span><span className="ds-pw-tt">{titulo}</span></div>
        {texto && <div className="ds-pw-sub">{texto}</div>}
        {children}
      </form>
    </div>
  );
}

function usePessoas() {
  const [pessoas, setPessoas] = useState<Pessoa[]>([]);
  useEffect(() => { chamar("/api/acesso/pessoas").then((r) => { if (Array.isArray(r.j)) setPessoas(r.j as unknown as Pessoa[]); }).catch(() => {}); }, []);
  return pessoas;
}

/** Campo de senha: teclado numérico no tablet para quem já criou a senha numérica. */
function Senha({ valor, onChange, numerica, rotulo = "Senha", foco }: { valor: string; onChange: (v: string) => void; numerica?: boolean; rotulo?: string; foco?: boolean }) {
  return (
    <div className="ds-field">
      <label>{rotulo}</label>
      <input type="password" inputMode={numerica ? "numeric" : "text"} autoComplete="off" autoCapitalize="none" spellCheck={false} autoFocus={foco} value={valor} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function EscolheUsuario({ pessoas, usuario, setUsuario }: { pessoas: Pessoa[]; usuario: string; setUsuario: (v: string) => void }) {
  // A lista traz só quem é do setor deste aparelho; quem é de fora (ex.: Master) digita o usuário.
  const [outro, setOutro] = useState(false);
  const digitar = outro || (!!usuario && pessoas.length > 0 && !pessoas.some((p) => p.usuario === usuario));
  return (
    <div className="ds-field">
      <label>Usuário</label>
      {digitar ? (
        <input autoFocus value={usuario} onChange={(e) => setUsuario(e.target.value)} placeholder="digite o usuário" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      ) : (
        <select autoFocus value={usuario} onChange={(e) => setUsuario(e.target.value)}>
          <option value="">Selecione o usuário</option>
          {pessoas.map((p) => <option key={p.usuario} value={p.usuario}>{p.nome}{p.master ? " (Master)" : ""}</option>)}
        </select>
      )}
      <button type="button" className="ds-acesso-link" onClick={() => { setOutro(!digitar); setUsuario(""); }}>{digitar ? "Ver os nomes do setor" : "Não está na lista? Digitar o usuário"}</button>
    </div>
  );
}

// Confirmação de UMA operação (terminal e compartilhado).
function Identificar() {
  const pedido = acesso.pedido!;
  const pessoas = usePessoas();
  const [usuario, setUsuario] = useState(() => (equipamentoAtivo()?.modo === "compartilhado" ? getUser()?.usuario || "" : ""));
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const p = pessoas.find((x) => x.usuario === usuario);
  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (ocupado) return;
    if (!usuario || !senha) { setErro("Selecione o usuário e digite a senha."); return; }
    setOcupado(true); setErro("");
    const r = await chamar("/api/acesso/autorizar", { usuario, senha, metodo: pedido.metodo, caminho: pedido.caminho }).catch(() => null);
    setOcupado(false);
    if (r && r.status === 200) pedido.ok(String(r.j.autoriza));
    else { setErro(String(r?.j.msg || "Sem conexão. Tente de novo.")); setSenha(""); }
  }
  return (
    <Caixa titulo="Confirmar operação" texto={pedido.motivo} onEnviar={enviar}>
      <div className="ds-pw-b ds-acesso-campos">
        <EscolheUsuario pessoas={pessoas} usuario={usuario} setUsuario={setUsuario} />
        <Senha valor={senha} onChange={setSenha} numerica={!!p?.tem_pin} />
        {erro && <div className="ds-pw-erro">{erro}</div>}
      </div>
      <div className="ds-df">
        <button type="button" className="ds-btn ds-sm ds-sec" onClick={() => pedido.ok(null)}>Cancelar</button>
        <button type="submit" className="ds-btn ds-sm ds-pri" disabled={ocupado}>{ocupado ? "Conferindo…" : "Confirmar"}</button>
      </div>
    </Caixa>
  );
}

// Entra outro usuário neste aparelho, sem recarregar o sistema.
export async function entrarComo(usuario: string, senha: string): Promise<string | null> {
  const antigo = getToken();
  const r = await api.login(usuario, senha);
  if (!(r.ok && "user" in r && r.user)) return "bloqueado" in r && r.bloqueado ? r.erro || "Acesso bloqueado." : "Usuário ou senha incorretos.";
  if (antigo && antigo !== getToken()) await fetch("/api/usuarios/logout", { method: "POST", headers: { Authorization: "Bearer " + antigo } }).catch(() => {});
  limparCache();
  setUser(r.user);
  acesso.bloqueado = false; acesso.trocar = false;
  avisar();
  window.dispatchEvent(new Event("bt:usuario"));
  return null;
}

function Trocar() {
  const pessoas = usePessoas();
  const [usuario, setUsuario] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const p = pessoas.find((x) => x.usuario === usuario);
  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (ocupado) return;
    if (!usuario || !senha) { setErro("Selecione o usuário e digite a senha."); return; }
    setOcupado(true); setErro("");
    const problema = await entrarComo(usuario, senha).catch(() => "Sem conexão. Tente de novo.");
    if (problema) { setErro(problema); setSenha(""); setOcupado(false); }
  }
  const fechar = () => { acesso.trocar = false; avisar(); };
  return (
    <Caixa titulo="Trocar usuário" onEnviar={enviar}>
      <div className="ds-pw-b ds-acesso-campos">
        <EscolheUsuario pessoas={pessoas} usuario={usuario} setUsuario={setUsuario} />
        <Senha valor={senha} onChange={setSenha} numerica={!!p?.tem_pin} />
        {erro && <div className="ds-pw-erro">{erro}</div>}
      </div>
      <div className="ds-df">
        <button type="button" className="ds-btn ds-sm ds-sec" onClick={fechar}>Cancelar</button>
        <button type="submit" className="ds-btn ds-sm ds-pri" disabled={ocupado}>{ocupado ? "Entrando…" : "Entrar"}</button>
      </div>
    </Caixa>
  );
}

// Tela bloqueada: a pessoa digita a própria senha e continua exatamente onde estava.
function Bloqueada() {
  const u = getUser();
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const pessoas = usePessoas();
  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (ocupado || !senha) return;
    setOcupado(true); setErro("");
    const r = await chamar("/api/acesso/desbloquear", { senha }).catch(() => null);
    setOcupado(false);
    if (r?.status === 200) { acesso.bloqueado = false; avisar(); }
    else if (r?.j.relogar) { setUser(null); location.replace("/login"); }
    else { setErro(String(r?.j.msg || "Sem conexão. Tente de novo.")); setSenha(""); }
  }
  return (
    <div className="ds-acesso-fundo">
      <Caixa titulo="Tela bloqueada" texto={`${u?.nome || ""}, digite a sua senha para continuar.`} onEnviar={enviar}>
        <div className="ds-pw-b ds-acesso-campos">
          <Senha valor={senha} onChange={setSenha} numerica={!!pessoas.find((x) => x.usuario === u?.usuario)?.tem_pin} foco />
          {erro && <div className="ds-pw-erro">{erro}</div>}
        </div>
        <div className="ds-df">
          <button type="button" className="ds-btn ds-sm ds-sec" onClick={() => { acesso.trocar = true; avisar(); }}>Trocar usuário</button>
          <button type="submit" className="ds-btn ds-sm ds-pri" disabled={ocupado}>{ocupado ? "Conferindo…" : "Desbloquear"}</button>
        </div>
      </Caixa>
    </div>
  );
}

/** Monta as janelas e conta o tempo parado para bloquear (equipamento cadastrado). */
export function AcessoJanelas() {
  const [, muda] = useState(0);
  useEffect(() => ouvir(() => muda((n) => n + 1)), []);
  const ultimo = useRef(Date.now());
  useEffect(() => {
    const marcar = () => { ultimo.current = Date.now(); };
    const eventos: (keyof WindowEventMap)[] = ["mousemove", "mousedown", "keydown", "touchstart", "wheel", "scroll"];
    eventos.forEach((ev) => window.addEventListener(ev, marcar, { passive: true, capture: true }));
    const t = window.setInterval(() => {
      const eq = equipamentoAtivo();
      if (!eq || eq.modo === "terminal" || !eq.bloqueio_min || acesso.bloqueado || !getToken() || /^\/(tv|dashboard|login)/.test(location.pathname)) return;
      if (Date.now() - ultimo.current >= eq.bloqueio_min * 60000) bloquearTela();
    }, 5000);
    // Enquanto o computador está ligado com o sistema aberto, avisa o servidor (mantém a sessão).
    const sinal = window.setInterval(() => { if (equipamentoAtivo() && getToken()) chamar("/api/acesso/equipamento").catch(() => {}); }, 5 * 60000);
    return () => { window.clearInterval(sinal); window.clearInterval(t); eventos.forEach((ev) => window.removeEventListener(ev, marcar, { capture: true } as EventListenerOptions)); };
  }, []);
  return (
    <>
      {acesso.bloqueado && !acesso.trocar && <Bloqueada />}
      {acesso.trocar && <div className={acesso.bloqueado ? "ds-acesso-fundo" : undefined}><Trocar /></div>}
      {acesso.pedido && <Identificar />}
    </>
  );
}

/** A própria pessoa cria ou troca a senha numérica. */
export function SenhaNumerica({ onClose }: { onClose: () => void }) {
  const [atual, setAtual] = useState("");
  const [pin, setPin] = useState("");
  const [conf, setConf] = useState("");
  const [erro, setErro] = useState("");
  const [pronto, setPronto] = useState(false);
  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (pronto) { onClose(); return; }
    if (pin !== conf) { setErro("A confirmação não bate com a nova senha."); return; }
    const r = await chamar("/api/acesso/pin", { senha_atual: atual, pin }).catch(() => null);
    if (r?.status === 200) { setPronto(true); setErro(""); }
    else setErro(String(r?.j.msg || "Não consegui salvar. Tente de novo."));
  }
  return (
    <Caixa titulo="Senha numérica" texto={pronto ? "Senha numérica salva. Ela vale nos computadores e tablets da fábrica." : "De 2 a 12 números. Não use números todos iguais. Vale só nos equipamentos cadastrados da fábrica."} onEnviar={enviar}>
      {!pronto && (
        <div className="ds-pw-b ds-acesso-campos">
          <Senha valor={atual} onChange={setAtual} rotulo="Senha atual" foco />
          <Senha valor={pin} onChange={setPin} rotulo="Nova senha numérica" numerica />
          <Senha valor={conf} onChange={setConf} rotulo="Repita a senha numérica" numerica />
          {erro && <div className="ds-pw-erro">{erro}</div>}
        </div>
      )}
      <div className="ds-df">
        {!pronto && <button type="button" className="ds-btn ds-sm ds-sec" onClick={onClose}>Cancelar</button>}
        <button type="submit" className="ds-btn ds-sm ds-pri">{pronto ? "Fechar" : "Salvar"}</button>
      </div>
    </Caixa>
  );
}
