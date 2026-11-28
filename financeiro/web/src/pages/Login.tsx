import { useState } from "react";
import { api, setToken, ApiErro, type Usuario } from "../api";
import { Campo } from "../ui";

export default function Login({ precisaBootstrap, onEntrar }: { precisaBootstrap: boolean; onEntrar: (u: Usuario) => void }) {
  const [modo] = useState<"login" | "bootstrap">(precisaBootstrap ? "bootstrap" : "login");
  const [nome, setNome] = useState("");
  const [usuario, setUsuario] = useState("");
  const [senha, setSenha] = useState("");
  const [senha2, setSenha2] = useState("");
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);

  async function entrar(e: React.FormEvent) {
    e.preventDefault();
    setErro("");
    if (modo === "bootstrap") {
      if (senha !== senha2) { setErro("As senhas não são iguais."); return; }
      if (senha.length < 8) { setErro("A senha precisa ter pelo menos 8 caracteres."); return; }
    }
    setEnviando(true);
    try {
      const r = modo === "bootstrap"
        ? await api.post<{ token: string; usuario: Usuario }>("/auth/bootstrap", { nome, usuario, senha })
        : await api.post<{ token: string; usuario: Usuario }>("/auth/login", { usuario, senha });
      setToken(r.token);
      onEntrar(r.usuario);
    } catch (err) {
      setErro(err instanceof ApiErro ? err.message : "Não foi possível entrar.");
      setEnviando(false);
    }
  }

  return (
    <div className="btf-login-bg">
      <form className="btf-login" onSubmit={entrar}>
        <div className="btf-login-h">
          <div className="t">Big Tricot Financeiro</div>
          <div className="s">{modo === "bootstrap" ? "Primeiro acesso — crie o administrador do sistema." : "Entre com seu usuário e senha."}</div>
        </div>
        <div className="btf-login-b">
          {modo === "bootstrap" && (
            <Campo label="Seu nome" obrig>
              <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: André" autoFocus />
            </Campo>
          )}
          <Campo label="Usuário" obrig>
            <input value={usuario} onChange={(e) => setUsuario(e.target.value)} placeholder="usuário de acesso" autoFocus={modo === "login"} autoCapitalize="none" />
          </Campo>
          <Campo label="Senha" obrig>
            <input type="password" value={senha} onChange={(e) => setSenha(e.target.value)} placeholder={modo === "bootstrap" ? "mínimo 8 caracteres" : "sua senha"} />
          </Campo>
          {modo === "bootstrap" && (
            <Campo label="Repita a senha" obrig>
              <input type="password" value={senha2} onChange={(e) => setSenha2(e.target.value)} />
            </Campo>
          )}
          {erro && <div className="ds-vmsg">{erro}</div>}
          <button className="ds-btn ds-pri" type="submit" disabled={enviando} style={{ height: 40 }}>
            {enviando ? "Entrando…" : modo === "bootstrap" ? "Criar acesso e entrar" : "Entrar"}
          </button>
        </div>
      </form>
    </div>
  );
}
