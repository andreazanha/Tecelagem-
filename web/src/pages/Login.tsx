import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { setUser, primeiraPagina } from "../auth";
import { Logo } from "../components/Logo";
import { chamar, equipamentoAtivo, type Pessoa } from "../acesso";

// "Este computador é só meu": depois do primeiro acesso a tela lembra quem entrou e pede só a senha, sem listar os outros nomes.
const CHAVE_LEMBRADO = "bt_ultimo_usuario";
function lerLembrado(): { nome: string; usuario: string } | null {
  try { const j = JSON.parse(localStorage.getItem(CHAVE_LEMBRADO) || "null"); return j && j.usuario ? { nome: String(j.nome || j.usuario), usuario: String(j.usuario) } : null; } catch { return null; }
}

export function Login() {
  const [lembrado, setLembrado] = useState(lerLembrado);
  const [usuario, setUsuario] = useState(() => lerLembrado()?.usuario || "");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(false);
  // Primeiro acesso: a pessoa cria a própria senha.
  const [modo, setModo] = useState<"login" | "criar">("login");
  const [nome, setNome] = useState("");
  const [novaSenha, setNovaSenha] = useState("");
  const [confirma, setConfirma] = useState("");
  // LOGIN POR NOMES: mostra as pessoas do setor DESTE computador (definido no setup).
  const [pessoas, setPessoas] = useState<{ nome: string; usuario: string }[]>([]);
  const [escolhido, setEscolhido] = useState<{ nome: string; usuario: string } | null>(null);
  const [digitando, setDigitando] = useState(false); // "Outro" → volta ao login digitando usuário
  const nav = useNavigate();

  const eq = equipamentoAtivo();
  const [comPin, setComPin] = useState<string[]>([]);
  const numerica = comPin.includes(usuario.trim().toLowerCase());

  // Ao abrir, lê o setor do computador e busca os nomes daquele setor.
  useEffect(() => {
    // Equipamento cadastrado: os nomes vêm do servidor. A tela de entrada fica horas aberta, então
    // a lista é relida sozinha (a cada minuto e ao voltar para a janela) quando o cadastro muda.
    if (eq) {
      const ler = () => { chamar("/api/acesso/pessoas").then((r) => { if (Array.isArray(r.j)) { const l = r.j as unknown as Pessoa[]; setPessoas(l); setComPin(l.filter((p) => p.tem_pin).map((p) => p.usuario)); } }).catch(() => {}); };
      ler();
      const t = window.setInterval(ler, 60000);
      window.addEventListener("focus", ler);
      return () => { window.clearInterval(t); window.removeEventListener("focus", ler); };
    }
    let setor = "";
    try { setor = localStorage.getItem("bt_chat_setor") || ""; } catch { /* ok */ }
    if (!setor) return;
    api.usuariosPorSetor(setor).then((d) => { if (Array.isArray(d)) setPessoas(d); }).catch(() => {});
  }, []);

  function escolher(p: { nome: string; usuario: string }) {
    setEscolhido(p); setUsuario(p.usuario); setSenha(""); setErro("");
  }

  async function entrar(e: React.FormEvent) {
    e.preventDefault();
    setErro("");
    setCarregando(true);
    try {
      const r = await api.login(usuario.trim(), senha);
      if (r.ok && "user" in r && r.user) {
        setUser(r.user);
        try { localStorage.setItem(CHAVE_LEMBRADO, JSON.stringify({ nome: escolhido?.nome || lembrado?.nome || r.user.nome || usuario.trim(), usuario: usuario.trim() })); } catch { /* ok */ }
        nav(primeiraPagina(r.user), { replace: true });
        return;
      }
      // Primeiro acesso: manda a pessoa criar a senha dela.
      if ("primeiro_acesso" in r && r.primeiro_acesso) {
        setNome(r.nome || "");
        setModo("criar");
        setNovaSenha(""); setConfirma("");
        setCarregando(false);
        return;
      }
      setErro("bloqueado" in r && r.bloqueado ? (r.erro || "Acesso bloqueado.") : "Usuário ou senha incorretos.");
      setCarregando(false);
    } catch {
      setErro("Erro ao entrar. Tente de novo.");
      setCarregando(false);
    }
  }

  async function criar(e: React.FormEvent) {
    e.preventDefault();
    setErro("");
    if (eq && /^[0-9]+$/.test(novaSenha) ? novaSenha.length < 2 : novaSenha.length < 8) return setErro(eq ? "Use pelo menos 2 números (ou 8 caracteres)." : "A senha precisa ter pelo menos 8 caracteres.");
    if (novaSenha !== confirma) return setErro("As senhas não são iguais.");
    setCarregando(true);
    try {
      const r = await api.definirSenha(usuario.trim(), novaSenha);
      if (r.ok && r.user) {
        setUser(r.user);
        nav(primeiraPagina(r.user), { replace: true });
        return;
      }
      setErro(r.erro || "Não foi possível criar a senha.");
      setCarregando(false);
    } catch {
      setErro("Erro ao criar a senha. Tente de novo.");
      setCarregando(false);
    }
  }

  const primeiro = pessoas.filter((x) => escolhido && x.nome.split(" ")[0] === escolhido.nome.split(" ")[0]).length > 1;

  if (modo === "criar") {
    return (
      <Moldura titulo="Criar sua senha" texto={`Bem-vindo${nome ? `, ${nome}` : ""}! Este é o seu primeiro acesso: crie uma senha só sua.`} onEnviar={criar}>
        <div className="ds-pw-b ds-acesso-campos">
          <div className="ds-field"><label>Usuário</label><input value={usuario} disabled /></div>
          <div className="ds-field"><label>Nova senha</label><input type="password" autoFocus value={novaSenha} onChange={(e) => setNovaSenha(e.target.value)} placeholder={eq ? "2 números ou mais" : "mínimo 8 caracteres"} /></div>
          <div className="ds-field"><label>Confirmar senha</label><input type="password" value={confirma} onChange={(e) => setConfirma(e.target.value)} placeholder="repita a senha" /></div>
          {erro && <div className="ds-pw-erro">{erro}</div>}
        </div>
        <div className="ds-df">
          <button type="button" className="ds-btn ds-sec" onClick={() => { setModo("login"); setErro(""); }}>Voltar</button>
          <button className="ds-btn ds-pri" disabled={carregando}>{carregando ? "Criando…" : "Criar senha e entrar"}</button>
        </div>
      </Moldura>
    );
  }

  // Usuário lembrado neste computador: só pede a senha (a lista de nomes não aparece).
  if (lembrado && modo === "login" && !digitando) {
    return (
      <Moldura titulo="Entrar" texto={`Olá, ${lembrado.nome.split(" ")[0]}! Digite a sua senha.`} onEnviar={entrar}>
        <div className="ds-pw-b ds-acesso-campos">
          <div className="ds-field"><label>Senha</label><input type="password" inputMode={numerica ? "numeric" : "text"} autoFocus value={senha} onChange={(e) => setSenha(e.target.value)} placeholder="••••" autoCapitalize="none" autoCorrect="off" autoComplete="current-password" spellCheck={false} /></div>
          {erro && <div className="ds-pw-erro">{erro}</div>}
        </div>
        <div className="ds-df">
          <button type="button" className="ds-btn ds-sec" onClick={() => { try { localStorage.removeItem(CHAVE_LEMBRADO); } catch { /* ok */ } setLembrado(null); setDigitando(true); setUsuario(""); setSenha(""); setErro(""); }}>Entrar com outro usuário</button>
          <button className="ds-btn ds-pri" disabled={carregando}>{carregando ? "Entrando…" : "Entrar"}</button>
        </div>
      </Moldura>
    );
  }

  // Tem lista de nomes do setor e a pessoa ainda não escolheu "digitar"? Mostra os NOMES.
  const mostrarNomes = pessoas.length > 0 && !digitando;

  if (mostrarNomes && !escolhido) {
    return (
      <Moldura titulo="Quem é você?" texto="Toque no seu nome para entrar." onEnviar={(e) => e.preventDefault()}>
        <div className="ds-pw-b ds-acesso-campos">
          <div className="ds-acesso-nomes">
            {pessoas.map((p) => <button key={p.usuario} type="button" className="ds-pw-op" onClick={() => escolher(p)}>{p.nome}</button>)}
          </div>
          <button type="button" className="ds-acesso-link" onClick={() => { setDigitando(true); setUsuario(""); }}>Não está na lista? Entrar digitando o usuário</button>
          {!eq && <button type="button" className="ds-acesso-link" onClick={() => { try { localStorage.removeItem("bt_chat_setor"); } catch { /* ok */ } setPessoas([]); setUsuario(""); setErro(""); }}>Este computador não é deste setor? Tirar o setor</button>}
        </div>
      </Moldura>
    );
  }

  if (mostrarNomes && escolhido) {
    return (
      <Moldura titulo="Entrar" texto={`Olá, ${primeiro ? escolhido.nome : escolhido.nome.split(" ")[0]}! Digite a sua senha.`} onEnviar={entrar}>
        <div className="ds-pw-b ds-acesso-campos">
          <div className="ds-field"><label>Senha</label><input type="password" inputMode={numerica ? "numeric" : "text"} autoFocus value={senha} onChange={(e) => setSenha(e.target.value)} placeholder="••••" autoCapitalize="none" autoCorrect="off" autoComplete="current-password" spellCheck={false} /></div>
          {erro && <div className="ds-pw-erro">{erro}</div>}
        </div>
        <div className="ds-df">
          <button type="button" className="ds-btn ds-sec" onClick={() => { setEscolhido(null); setUsuario(""); setSenha(""); setErro(""); }}>Outro nome</button>
          <button className="ds-btn ds-pri" disabled={carregando}>{carregando ? "Entrando…" : "Entrar"}</button>
        </div>
      </Moldura>
    );
  }

  // Login padrão: digitar usuário + senha (PC sem setor definido, ou escolheu "Outro").
  return (
    <Moldura titulo="Entrar" texto="Acesse com seu usuário e senha." onEnviar={entrar}>
      <div className="ds-pw-b ds-acesso-campos">
        <div className="ds-field"><label>Usuário</label><input autoFocus value={usuario} onChange={(e) => setUsuario(e.target.value)} placeholder="ex.: maria" autoCapitalize="none" autoCorrect="off" autoComplete="username" spellCheck={false} /></div>
        <div className="ds-field"><label>Senha</label><input type="password" inputMode={numerica ? "numeric" : "text"} value={senha} onChange={(e) => setSenha(e.target.value)} placeholder="••••" autoCapitalize="none" autoCorrect="off" autoComplete="current-password" spellCheck={false} /></div>
        {erro && <div className="ds-pw-erro">{erro}</div>}
        {pessoas.length > 0 && <button type="button" className="ds-acesso-link" onClick={() => { setDigitando(false); setEscolhido(null); setErro(""); }}>Ver os nomes do setor</button>}
        <div className="ds-pw-hint">{eq ? "Primeiro acesso? Digite o usuário e clique em Entrar para criar a senha." : "Sem senha? Peça ao administrador."}</div>
      </div>
      <div className="ds-df"><button className="ds-btn ds-pri" disabled={carregando}>{carregando ? "Entrando…" : "Entrar"}</button></div>
    </Moldura>
  );
}

// Mesma janela padrão do sistema (barra azul-marinho), centralizada na tela de entrada.
function Moldura({ titulo, texto, onEnviar, children }: { titulo: string; texto: string; onEnviar: (e: React.FormEvent) => void; children: React.ReactNode }) {
  return (
    <div className="ds-acesso-entrada">
      <Logo h={34} color="var(--ds-navy)" />
      <form className="ds-pw ds-acesso" onSubmit={onEnviar}>
        <div className="ds-pw-t"><span className="ds-pw-tt">{titulo}</span></div>
        <div className="ds-pw-sub">{texto}</div>
        {children}
      </form>
    </div>
  );
}
