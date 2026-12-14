import { escrita } from "../../../src/escrita";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type Prestador, type SetorRow } from "../api";
import type { Usuario } from "../auth";
import { dialog } from "../ds/dialog";
import { CATEGORIAS_FUNCAO, TODAS_FUNCOES, TELAS_GERAIS, TELAS_POR_MENU, FUNCOES_SENSIVEIS, SETOR_PAGINAS } from "../permissoes";

// ── Tela USUÁRIOS E ACESSOS (Gestão) — visual do Design System ────────────────────────────────
// Abas horizontais (Usuários / Prestadores / Setores) + janela interna de configuração com abas.
// Só aparência e organização: reaproveita os MESMOS endpoints (/api/usuarios, /api/setores + /acesso,
// /api/prestadores) e o catálogo real de permissões. Nenhuma regra de acesso foi alterada.

type Sec = "usuarios" | "prestadores" | "setores";

const Ico = {
  search: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>,
  x: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>,
  more: <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="12" cy="19" r="1.8" /></svg>,
  plus: <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>,
  chev: (open: boolean) => <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" style={{ transform: open ? "rotate(90deg)" : "none", transition: "transform .1s" }}><path d="m9 6 6 6-6 6" /></svg>,
};

// UTC do banco → "dd/mm/aaaa HH:MM" (Brasília, UTC-3).
function fmtAcesso(s?: string | null): string {
  if (!s) return "—";
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return "—";
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - 3 * 3600 * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  const hoje = new Date();
  const mesmoDia = d.getDate() === hoje.getDate() && d.getMonth() === hoje.getMonth() && d.getFullYear() === hoje.getFullYear();
  return `${mesmoDia ? "Hoje" : `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function Chk({ on, onClick, disabled, titulo }: { on: boolean; onClick?: () => void; disabled?: boolean; titulo?: string }) {
  return <button type="button" className={"ds-chk" + (on ? " ds-on" : "")} onClick={onClick} disabled={disabled} title={titulo} aria-pressed={on} />;
}

// Janela interna ampla (~90%), cabeçalho e rodapé fixos, rolagem só no conteúdo.
function Janela({ children, onFechar }: { children: React.ReactNode; onFechar: () => void }) {
  return (
    <div className="ds-dlg-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="ds-win acx-win" role="dialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}>{children}</div>
    </div>
  );
}

export function Acessos() {
  const [sec, setSec] = useState<Sec>(() => (localStorage.getItem("acessos-sec") as Sec) || "usuarios");
  const [usuarios, setUsuarios] = useState<Usuario[]>([]);
  const [prestadores, setPrestadores] = useState<Prestador[]>([]);
  const [setores, setSetores] = useState<SetorRow[]>([]);

  const carregarUsuarios = () => api.listarUsuarios().then(setUsuarios).catch(() => {});
  const carregarPrestadores = () => api.listarPrestadores().then(setPrestadores).catch(() => {});
  const carregarSetores = () => api.listarSetores().then(setSetores).catch(() => {});
  useEffect(() => { carregarUsuarios(); carregarPrestadores(); carregarSetores(); }, []);
  useEffect(() => { localStorage.setItem("acessos-sec", sec); }, [sec]);

  const ABAS: { id: Sec; label: string; n: number }[] = [
    { id: "usuarios", label: "Usuários", n: usuarios.length },
    { id: "prestadores", label: "Prestadores", n: prestadores.length },
    { id: "setores", label: "Setores", n: setores.filter((s) => s.ativo).length },
  ];

  return (
    <div className="acx">
      <div className="ds-pagehd">
        <div>
          <h1 className="ds-title">Usuários e acessos</h1>
          <div className="ds-crumb">Gestão › Usuários e acessos</div>
        </div>
      </div>
      <div className="acx-abas">
        {ABAS.map((a) => (
          <button key={a.id} className={"acx-aba" + (sec === a.id ? " ds-on" : "")} onClick={() => setSec(a.id)}>{a.label}<span className="acx-n">{a.n}</span></button>
        ))}
      </div>
      {sec === "usuarios" && <SecUsuarios usuarios={usuarios} setores={setores} onReload={carregarUsuarios} />}
      {sec === "prestadores" && <SecPrestadores prestadores={prestadores} setores={setores} onReload={carregarPrestadores} />}
      {sec === "setores" && <SecSetores setores={setores} onReload={() => { carregarSetores(); carregarPrestadores(); }} />}
    </div>
  );
}

// ── USUÁRIOS ───────────────────────────────────────────────────────────────────
type AcessoMap = Record<string, { ver: boolean; editar: boolean }>;
type Aba = "dados" | "setores" | "telas" | "funcoes" | "seguranca" | "historico";

function tipoAcesso(u: Usuario): string {
  if (u.admin) return "Master";
  if (!u.perm_configurado) return "Não configurado (acesso antigo)";
  return "Por setor, telas e funções";
}

function SecUsuarios({ usuarios, setores, onReload }: { usuarios: Usuario[]; setores: SetorRow[]; onReload: () => void }) {
  const [busca, setBusca] = useState("");
  const [fSetor, setFSetor] = useState("");
  const [fSit, setFSit] = useState<"" | "ativos" | "inativos" | "admin">("");
  const [aberto, setAberto] = useState<{ u: Usuario; novo: boolean; aba: Aba; copiar?: boolean } | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);

  const setoresAtivos = useMemo(() => setores.filter((s) => s.ativo), [setores]);
  const nomeSetor = (id?: string | null) => setores.find((s) => s.id === id)?.nome || (id || "—");

  useEffect(() => {
    if (!menu) return;
    const f = () => setMenu(null);
    window.addEventListener("mousedown", f); window.addEventListener("scroll", f, true);
    return () => { window.removeEventListener("mousedown", f); window.removeEventListener("scroll", f, true); };
  }, [menu]);

  const total = usuarios.length;
  const ativos = usuarios.filter((u) => !u.bloqueado).length;
  const admins = usuarios.filter((u) => u.admin).length;

  const lista = usuarios
    .filter((u) => (fSit === "" ? true : fSit === "ativos" ? !u.bloqueado : fSit === "inativos" ? !!u.bloqueado : !!u.admin))
    .filter((u) => !fSetor || u.setor_principal === fSetor)
    .filter((u) => {
      const q = busca.trim().toLowerCase();
      return !q || u.nome.toLowerCase().includes(q) || u.usuario.toLowerCase().includes(q) || (u.email || "").toLowerCase().includes(q);
    });

  const abrir = (u: Usuario, aba: Aba = "dados", copiar = false) => setAberto({ u, novo: false, aba, copiar });
  const abrirNovo = () => setAberto({ u: { id: "", nome: "", usuario: "", admin: false, paginas: [] } as Usuario, novo: true, aba: "dados" });

  async function inativar(u: Usuario) {
    const vai = !u.bloqueado;
    if (vai && !(await dialog.confirmar({ titulo: `Inativar ${u.nome}?`, texto: "A pessoa é deslogada na hora e não entra mais. O cadastro e o histórico ficam salvos.", okLabel: "Inativar", perigo: true }))) return;
    try { await api.bloquearUsuario(u.id, vai); onReload(); } catch (e) { dialog.erro("Não consegui alterar o acesso.", (e as Error).message); }
  }
  async function remover(u: Usuario) {
    if (!(await dialog.confirmar({ titulo: `Remover ${u.nome}?`, texto: "A conta é apagada de vez (o histórico de ações permanece). Se só quer impedir o acesso, use Inativar.", okLabel: "Remover", perigo: true }))) return;
    try { await api.removerUsuario(u.id); onReload(); } catch (e) { dialog.erro("Não consegui remover.", (e as Error).message); }
  }
  async function resetar(u: Usuario) {
    const senha = await pedirSenha(u.nome); if (!senha) return;
    try { await api.resetarSenhaUsuario(u.id, senha); dialog.sucesso("Senha criada.", `Passe a senha nova para ${u.nome}.`); onReload(); } catch (e) { dialog.erro("Não consegui redefinir.", (e as Error).message); }
  }

  const menuU = menu ? usuarios.find((u) => u.id === menu.id) : null;

  return (
    <>
      <div className="ds-kpis acx-kpis">
        {([
          ["", "Total de usuários", total],
          ["ativos", "Ativos", ativos],
          ["inativos", "Inativos", total - ativos],
          ["admin", "Masters", admins],
        ] as const).map(([k, rot, n]) => (
          <button key={rot} className={"ds-kpi" + (fSit === k ? " ds-on" : "")} onClick={() => setFSit(k)}>
            <div><div className="ds-kn">{n}</div><div className="ds-kl">{rot}</div></div>
          </button>
        ))}
      </div>

      <div className="ds-toolbar">
        <div className="ds-grow ds-search" style={{ alignSelf: "flex-end" }}>{Ico.search}<input style={{ width: "100%" }} placeholder="Buscar por nome, login ou e-mail" value={busca} onChange={(e) => setBusca(e.target.value)} /></div>
        <div className="ds-field"><label>Setor</label>
          <select value={fSetor} onChange={(e) => setFSetor(e.target.value)}><option value="">Todos os setores</option>{setoresAtivos.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}</select></div>
        <div className="ds-field"><label>Situação</label>
          <select value={fSit} onChange={(e) => setFSit(e.target.value as typeof fSit)}><option value="">Todas</option><option value="ativos">Ativos</option><option value="inativos">Inativos</option><option value="admin">Administradores</option></select></div>
        <span className="ds-sp" />
        <button className="ds-btn ds-pri" onClick={abrirNovo}>{Ico.plus} Novo usuário</button>
      </div>

      <div className="acx-tab">
        <table>
          <thead><tr><th>Nome</th><th>Login</th><th>Setor principal</th><th>Tipo de acesso</th><th>Status</th><th>Último acesso</th><th style={{ width: 150 }}>Ações</th></tr></thead>
          <tbody>
            {lista.length === 0 && <tr><td colSpan={7} className="ds-muted" style={{ padding: 18 }}>Nenhum usuário.</td></tr>}
            {lista.map((u) => (
              <tr key={u.id} className={u.bloqueado ? "acx-off" : ""} onDoubleClick={() => abrir(u)}>
                <td><b>{u.nome}</b>{u.email && <div className="ds-muted acx-sm">{u.email}</div>}</td>
                <td>{u.usuario}</td>
                <td>{u.admin ? "—" : u.setor_principal ? nomeSetor(u.setor_principal) : "—"}</td>
                <td>{u.admin ? <span className="acx-pill acx-am">Master</span> : tipoAcesso(u)}</td>
                <td>{u.bloqueado ? <span className="acx-pill acx-rd">Inativo</span> : <span className="acx-pill acx-gr">Ativo</span>}{(u as { senha_definida?: boolean }).senha_definida === false && <span className="ds-tag">Sem senha</span>}</td>
                <td>{fmtAcesso(u.ultimo_acesso)}</td>
                <td>
                  <div className="acx-acts">
                    <button className="ds-btn ds-sm ds-sec" onClick={() => abrir(u)}>Configurar</button>
                    <button className="ds-btn ds-sm ds-sec acx-ico" title="Mais ações" onMouseDown={(e) => e.stopPropagation()} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ id: u.id, x: Math.max(8, r.right - 250), y: Math.min(r.bottom + 4, window.innerHeight - 250) }); }}>{Ico.more}</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {menu && menuU && (
        <div className="acx-menu" style={{ left: menu.x, top: menu.y }} onMouseDown={(e) => e.stopPropagation()}>
          <button onClick={() => { setMenu(null); abrir(menuU); }}>Configurar usuário</button>
          {!menuU.admin && <button onClick={() => { setMenu(null); abrir(menuU, "dados", true); }}>Copiar permissões de outro usuário…</button>}
          {menuU.usuario !== "admin" && <button onClick={() => { setMenu(null); resetar(menuU); }}>Redefinir senha</button>}
          {menuU.usuario !== "admin" && <button onClick={() => { setMenu(null); inativar(menuU); }}>{menuU.bloqueado ? "Reativar acesso" : "Inativar acesso"}</button>}
          {menuU.usuario !== "admin" && <button className="acx-perigo" onClick={() => { setMenu(null); remover(menuU); }}>Remover usuário</button>}
        </div>
      )}

      {aberto && (
        <JanelaUsuario
          key={aberto.u.id || "novo"}
          usuario={aberto.u}
          novo={aberto.novo}
          abaInicial={aberto.aba}
          abrirCopia={!!aberto.copiar}
          usuarios={usuarios}
          setores={setores}
          setoresAtivos={setoresAtivos}
          onFechar={() => setAberto(null)}
          onSalvo={() => { setAberto(null); onReload(); }}
        />
      )}
    </>
  );
}

// ── JANELA DE CONFIGURAÇÃO DO USUÁRIO ────────────────────────────────────────────────────────
function JanelaUsuario({ usuario, novo, abaInicial, abrirCopia, usuarios, setores, setoresAtivos, onFechar, onSalvo }: {
  usuario: Usuario; novo: boolean; abaInicial: Aba; abrirCopia: boolean; usuarios: Usuario[]; setores: SetorRow[]; setoresAtivos: SetorRow[]; onFechar: () => void; onSalvo: () => void;
}) {
  const [aba, setAba] = useState<Aba>(abaInicial);
  const [nome, setNome] = useState(usuario.nome || "");
  const [login, setLogin] = useState(usuario.usuario || "");
  const [email, setEmail] = useState(usuario.email || "");
  const [senhaNova, setSenhaNova] = useState(""); // só no usuário novo
  const [admin, setAdmin] = useState(!!usuario.admin);
  const [principal, setPrincipal] = useState(usuario.setor_principal || "");
  const [acesso, setAcesso] = useState<AcessoMap>({});
  const [gerais, setGerais] = useState<Set<string>>(new Set());
  const [funcoes, setFuncoes] = useState<Set<string>>(new Set());
  const [salvando, setSalvando] = useState(false);
  const [carregado, setCarregado] = useState(false);
  const snap = useRef<string>("");
  const ehAdminFixo = usuario.usuario === "admin";
  const nomeSetor = (id?: string | null) => setores.find((s) => s.id === id)?.nome || (id || "—");

  const estadoAtual = () => JSON.stringify({ nome, login, email, admin, principal, acesso, g: [...gerais].sort(), f: [...funcoes].sort() });
  const sujo = carregado && snap.current !== "" && snap.current !== estadoAtual();

  // Carrega o acesso salvo (ou pré-preenche usuário antigo, sem tirar acesso de ninguém) — mesma regra de antes.
  useEffect(() => {
    if (novo || !usuario.id) {
      snap.current = JSON.stringify({ nome: "", login: "", email: "", admin: false, principal: "", acesso: {}, g: [], f: [] });
      setCarregado(true);
      return;
    }
    let vivo = true;
    (async () => {
      let a: { configurado: boolean; setor_principal: string | null; setores: { setor_id: string; ver: boolean; editar: boolean }[]; funcoes: string[] } | null = null;
      try { a = await api.obterAcessoUsuario(usuario.id); } catch { a = null; }
      if (!vivo) return;
      const mapa: AcessoMap = {};
      const ger = new Set<string>();
      let fns = new Set<string>();
      let princ = usuario.setor_principal || "";
      if (a && a.configurado) {
        for (const s of a.setores) mapa[s.setor_id] = { ver: s.ver, editar: s.editar };
        fns = new Set(a.funcoes);
        for (const k of usuario.paginas || []) if (TELAS_GERAIS.some((t) => t.key === k)) ger.add(k);
        princ = a.setor_principal || "";
      } else {
        const pgs = new Set(usuario.paginas || []);
        for (const s of setoresAtivos) {
          const telas = SETOR_PAGINAS[s.id] || [];
          if (telas.length > 0 && telas.every((t) => pgs.has(t))) mapa[s.id] = { ver: true, editar: true };
        }
        for (const k of pgs) if (TELAS_GERAIS.some((t) => t.key === k)) ger.add(k);
        fns = new Set(TODAS_FUNCOES);
      }
      setAcesso(mapa); setGerais(ger); setFuncoes(fns); setPrincipal(princ);
      snap.current = JSON.stringify({ nome: usuario.nome || "", login: usuario.usuario || "", email: usuario.email || "", admin: !!usuario.admin, principal: princ, acesso: mapa, g: [...ger].sort(), f: [...fns].sort() });
      setCarregado(true);
    })();
    return () => { vivo = false; };
  }, [usuario.id, novo]); // eslint-disable-line react-hooks/exhaustive-deps

  async function fechar() {
    if (sujo && !(await dialog.confirmar({ titulo: "Sair sem salvar?", texto: "Há alterações que ainda não foram salvas.", okLabel: "Sair sem salvar", perigo: true }))) return;
    onFechar();
  }

  async function marcarAdmin(v: boolean) {
    if (v && !(await dialog.confirmar({ titulo: "Conceder acesso total de Master?", texto: `${nome || "Esta pessoa"} poderá ver e fazer tudo no sistema, inclusive gerenciar usuários e acessos.`, okLabel: "Conceder", perigo: true }))) return;
    setAdmin(v);
  }

  async function salvar() {
    if (!nome.trim() || !login.trim()) { setAba("dados"); return dialog.avisar("Informe nome e login."); }
    setSalvando(true);
    try {
      if (novo && senhaNova.trim().length < 8) { setAba("dados"); return dialog.avisar("Crie uma senha com pelo menos 8 caracteres."); }
      const saved = await api.salvarUsuario({ id: usuario.id || undefined, nome: nome.trim(), usuario: login.trim(), admin, paginas: [], email: email.trim() || null, senha: novo ? senhaNova.trim() : undefined });
      const uid = saved.id || usuario.id;
      if (uid) {
        const setoresArr = Object.entries(acesso).filter(([, v]) => v.ver || v.editar).map(([setor_id, v]) => ({ setor_id, ver: v.ver, editar: v.editar }));
        await api.salvarAcessoUsuario(uid, { setor_principal: principal || null, setores: setoresArr, funcoes: [...funcoes], telas_gerais: [...gerais] });
      }
      onSalvo();
    } catch (e) { dialog.erro("Não consegui salvar.", (e as Error).message); } finally { setSalvando(false); }
  }

  async function acaoSeguranca(qual: "inativar" | "resetar" | "remover") {
    if (!usuario.id) return;
    try {
      if (qual === "inativar") {
        const vai = !usuario.bloqueado;
        if (vai && !(await dialog.confirmar({ titulo: `Inativar ${usuario.nome}?`, texto: "A pessoa é deslogada na hora e não entra mais. O cadastro e o histórico ficam salvos.", okLabel: "Inativar", perigo: true }))) return;
        await api.bloquearUsuario(usuario.id, vai); onSalvo();
      } else if (qual === "resetar") {
        const senha = await pedirSenha(usuario.nome); if (!senha) return;
        await api.resetarSenhaUsuario(usuario.id, senha);
        await dialog.sucesso("Senha criada.", `Passe a senha nova para ${usuario.nome}. Quem estava conectado precisa entrar de novo.`);
      } else {
        if (!(await dialog.confirmar({ titulo: `Remover ${usuario.nome}?`, texto: "A conta é apagada de vez (o histórico de ações permanece). Se só quer impedir o acesso, use Inativar.", okLabel: "Remover", perigo: true }))) return;
        await api.removerUsuario(usuario.id); onSalvo();
      }
    } catch (e) { dialog.erro("Não consegui concluir.", (e as Error).message); }
  }

  const ABAS: [Aba, string][] = [["dados", "Dados do usuário"], ["setores", "Acesso aos setores"], ["telas", "Acesso às telas"], ["funcoes", "Permissões por função"], ["seguranca", "Segurança"], ["historico", "Histórico"]];
  const nSetores = Object.values(acesso).filter((v) => v.ver || v.editar).length;

  return (
    <Janela onFechar={fechar}>
      <div className="ds-win-t acx-t">
        <div className="acx-tt">
          <span className="ds-tt">{novo ? "Novo usuário" : nome || "—"}</span>
          <span className="acx-sub">{novo ? "preencha os dados e as permissões" : `${login} · ${admin ? "Master" : principal ? nomeSetor(principal) : "sem setor principal"} · ${usuario.bloqueado ? "Inativo" : "Ativo"} · Último acesso ${fmtAcesso(usuario.ultimo_acesso)}`}</span>
        </div>
        <span className="ds-mw"><button className="ds-wc ds-cl" onClick={fechar} title="Fechar">{Ico.x}</button></span>
      </div>
      <div className="ds-win-tabs">
        {ABAS.map(([k, l]) => <button key={k} className={"ds-tab" + (aba === k ? " ds-on" : "")} onClick={() => setAba(k)}>{l}{k === "setores" && !admin ? ` (${nSetores})` : ""}</button>)}
      </div>
      <div className="ds-win-body acx-body">
        {!carregado ? <div className="ds-muted">Carregando…</div> : (
          <>
            {aba === "dados" && <AbaDados {...{ senhaNova, setSenhaNova, nome, setNome, login, setLogin, email, setEmail, admin, marcarAdmin, principal, setPrincipal, setoresAtivos, usuario, novo, ehAdminFixo }}
              usuarios={usuarios} abrirCopia={abrirCopia}
              onCopiar={(c) => { setAcesso(c.acesso); setGerais(c.gerais); setFuncoes(c.funcoes); setPrincipal(c.principal || principal); }} />}
            {aba === "setores" && <AbaSetores admin={admin} setoresAtivos={setoresAtivos} acesso={acesso} setAcesso={setAcesso} principal={principal} />}
            {aba === "telas" && <AbaTelas admin={admin} setoresAtivos={setoresAtivos} acesso={acesso} gerais={gerais} setGerais={setGerais} />}
            {aba === "funcoes" && <AbaFuncoes admin={admin} funcoes={funcoes} setFuncoes={setFuncoes} />}
            {aba === "seguranca" && <AbaSeguranca usuario={usuario} novo={novo} ehAdminFixo={ehAdminFixo} onAcao={acaoSeguranca} />}
            {aba === "historico" && <div className="acx-vazio"><b>Histórico de alterações de acesso</b><p className="ds-muted">Chega na próxima etapa: vai registrar quem mudou o quê, e quando, sem nunca guardar senha. Enquanto isso, nada deixa de funcionar.</p></div>}
          </>
        )}
      </div>
      <div className="ds-win-foot acx-foot">
        <span className="ds-muted acx-sm">{sujo ? "Há alterações não salvas (ficam guardadas ao trocar de aba)." : "Sem alterações pendentes."}</span>
        <span className="ds-sp" />
        <button className="ds-btn ds-sec" onClick={fechar} disabled={salvando}>Cancelar</button>
        <button className="ds-btn ds-pri" onClick={salvar} disabled={salvando}>{salvando ? "Salvando…" : "Salvar alterações"}</button>
      </div>
    </Janela>
  );
}

/** O administrador digita a senha nova (devolve null se cancelar ou se for curta). */
async function pedirSenha(nome: string): Promise<string | null> {
  const s = (await dialog.perguntar(`Nova senha de ${nome} (mínimo 8 caracteres)`))?.trim();
  if (!s) return null;
  if (s.length < 8) { await dialog.avisar("A senha precisa ter pelo menos 8 caracteres."); return null; }
  return s;
}

function AbaDados(p: {
  senhaNova: string; setSenhaNova: (v: string) => void; nome: string; setNome: (v: string) => void; login: string; setLogin: (v: string) => void; email: string; setEmail: (v: string) => void;
  admin: boolean; marcarAdmin: (v: boolean) => void; principal: string; setPrincipal: (v: string) => void; setoresAtivos: SetorRow[];
  usuario: Usuario; novo: boolean; ehAdminFixo: boolean; usuarios: Usuario[]; abrirCopia: boolean;
  onCopiar: (c: { acesso: AcessoMap; gerais: Set<string>; funcoes: Set<string>; principal: string }) => void;
}) {
  const [origem, setOrigem] = useState("");
  const [previa, setPrevia] = useState<{ nome: string; acesso: AcessoMap; gerais: Set<string>; funcoes: Set<string>; principal: string; configurado: boolean } | null>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(false);
  const candidatos = p.usuarios.filter((u) => u.id !== p.usuario.id && !u.admin && u.usuario !== "admin");

  async function verPrevia() {
    const u = p.usuarios.find((x) => x.id === origem);
    if (!u) return;
    setErro(""); setCarregando(true);
    try {
      const a = await api.obterAcessoUsuario(u.id);
      const acesso: AcessoMap = {}; for (const s of a.setores) acesso[s.setor_id] = { ver: s.ver, editar: s.editar };
      const gerais = new Set<string>((u.paginas || []).filter((k) => TELAS_GERAIS.some((t) => t.key === k)));
      setPrevia({ nome: u.nome, acesso, gerais, funcoes: new Set(a.funcoes), principal: a.setor_principal || "", configurado: a.configurado });
    } catch (e) { setErro((e as Error).message); } finally { setCarregando(false); }
  }
  const nSet = previa ? Object.values(previa.acesso).filter((v) => v.ver || v.editar).length : 0;

  return (
    <div className="acx-form">
      <div className="acx-secl">Cadastro</div>
      <div className="ds-fgrid ds-c3">
        <div className="ds-field"><label>Nome completo</label><input value={p.nome} onChange={(e) => p.setNome(e.target.value)} /></div>
        <div className="ds-field"><label>Login</label><input value={p.login} onChange={(e) => p.setLogin(e.target.value)} disabled={p.ehAdminFixo} /></div>
        <div className="ds-field"><label>E-mail (opcional)</label><input value={p.email} onChange={(e) => p.setEmail(e.target.value)} /></div>
        {p.novo && <div className="ds-field"><label>Senha (mínimo 8)</label><input value={p.senhaNova} onChange={(e) => p.setSenhaNova(e.target.value)} autoComplete="off" /></div>}
        <div className="ds-field"><label>Setor principal</label>
          <select value={p.principal} onChange={(e) => p.setPrincipal(e.target.value)} disabled={p.admin}><option value="">—</option>{p.setoresAtivos.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}</select></div>
        <div className="ds-field"><label>Situação</label><input value={p.novo ? "Ativo (ao salvar)" : p.usuario.bloqueado ? "Inativo" : "Ativo"} disabled /></div>
        <div className="ds-field"><label>Tipo de acesso</label><input value={p.admin ? "Master" : tipoAcesso(p.usuario)} disabled /></div>
      </div>
      <p className="ds-muted acx-sm">{p.novo ? "Crie a senha e passe para a pessoa." : "A situação e a senha são alteradas na aba Segurança."}</p>

      <div className="acx-secl">Master</div>
      <label className="acx-lin"><Chk on={p.admin} onClick={() => !p.ehAdminFixo && p.marcarAdmin(!p.admin)} disabled={p.ehAdminFixo} /> <span><b>Master (acesso total)</b><span className="ds-muted"> — vê e faz tudo; as abas de setores, telas e funções não se aplicam. Pede confirmação ao conceder.</span></span></label>

      {!p.admin && (
        <>
          <div className="acx-secl">Copiar permissões de outro usuário</div>
          <div className="acx-lin" style={{ gap: 10, flexWrap: "wrap" }}>
            <div className="ds-field" style={{ minWidth: 280 }}><select value={origem} onChange={(e) => { setOrigem(e.target.value); setPrevia(null); }} autoFocus={p.abrirCopia}><option value="">Escolher o usuário de origem…</option>{candidatos.map((u) => <option key={u.id} value={u.id}>{u.nome} ({u.usuario})</option>)}</select></div>
            <button className="ds-btn ds-sec" disabled={!origem || carregando} onClick={verPrevia}>{carregando ? "Carregando…" : "Ver prévia"}</button>
          </div>
          {erro && <p className="acx-erro">{erro}</p>}
          {previa && (
            <div className="acx-previa">
              {!previa.configurado ? <p>{previa.nome} ainda não tem permissões configuradas; não há o que copiar.</p> : (
                <>
                  <p><b>Prévia — o que será copiado de {previa.nome}:</b></p>
                  <ul>
                    <li>Setor principal: {previa.principal ? (p.setoresAtivos.find((s) => s.id === previa.principal)?.nome || previa.principal) : "nenhum"}</li>
                    <li>Setores: {nSet} {nSet ? "— " + Object.entries(previa.acesso).filter(([, v]) => v.ver || v.editar).map(([id, v]) => `${p.setoresAtivos.find((s) => s.id === id)?.nome || id} (${v.editar ? "editar" : "ver"})`).join(", ") : ""}</li>
                    <li>Telas avulsas: {previa.gerais.size}</li>
                    <li>Funções: {previa.funcoes.size} de {TODAS_FUNCOES.length}</li>
                  </ul>
                  <p className="ds-muted acx-sm">Só permissões. Senha, login, e-mail e privilégio de Master nunca são copiados. Isto só preenche o formulário; nada é gravado até você clicar em Salvar alterações.</p>
                  <button className="ds-btn ds-pri ds-sm" onClick={() => { p.onCopiar({ acesso: previa.acesso, gerais: previa.gerais, funcoes: previa.funcoes, principal: previa.principal }); setPrevia(null); setOrigem(""); dialog.sucesso("Permissões aplicadas ao formulário.", "Revise as abas e clique em Salvar alterações."); }}>Aplicar ao formulário</button>
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function AbaSetores({ admin, setoresAtivos, acesso, setAcesso, principal }: { admin: boolean; setoresAtivos: SetorRow[]; acesso: AcessoMap; setAcesso: (f: (m: AcessoMap) => AcessoMap) => void; principal: string }) {
  const [busca, setBusca] = useState("");
  if (admin) return <div className="acx-vazio">O administrador tem acesso a todos os setores. Esta aba não se aplica.</div>;
  const set = (id: string, campo: "ver" | "editar", val: boolean) => setAcesso((m) => {
    const cur = m[id] || { ver: false, editar: false };
    const next = { ...cur, [campo]: val };
    if (campo === "ver" && !val) next.editar = false;     // sem ver não edita
    if (campo === "editar" && val) next.ver = true;       // editar exige ver (mostrado na nota abaixo)
    return { ...m, [id]: next };
  });
  const todos = (campo: "ver" | "editar", val: boolean) => setAcesso((m) => {
    const n = { ...m };
    for (const s of setoresAtivos) { const cur = n[s.id] || { ver: false, editar: false }; const nx = { ...cur, [campo]: val }; if (campo === "ver" && !val) nx.editar = false; if (campo === "editar" && val) nx.ver = true; n[s.id] = nx; }
    return n;
  });
  const lista = setoresAtivos.filter((s) => !busca.trim() || s.nome.toLowerCase().includes(busca.trim().toLowerCase()));
  const aut = Object.values(acesso).filter((v) => v.ver || v.editar).length;
  return (
    <div>
      <div className="acx-barra">
        <div className="ds-search">{Ico.search}<input placeholder="Buscar setor" value={busca} onChange={(e) => setBusca(e.target.value)} /></div>
        <button className="ds-btn ds-sm ds-sec" onClick={() => todos("ver", true)}>Visualizar: todos</button>
        <button className="ds-btn ds-sm ds-sec" onClick={() => todos("editar", true)}>Editar: todos</button>
        <button className="ds-btn ds-sm ds-sec" onClick={() => setAcesso(() => ({}))}>Limpar seleção</button>
        <span className="ds-sp" /><b>{aut} de {setoresAtivos.length} setores autorizados</b>
      </div>
      <div className="acx-tab" style={{ maxWidth: 760 }}>
        <table>
          <thead><tr><th>Setor</th><th style={{ width: 120, textAlign: "center" }}>Visualizar</th><th style={{ width: 120, textAlign: "center" }}>Editar</th></tr></thead>
          <tbody>{lista.map((s) => { const a = acesso[s.id] || { ver: false, editar: false }; return (
            <tr key={s.id}><td>{s.nome}{principal === s.id && <span className="ds-tag">Principal</span>}</td>
              <td style={{ textAlign: "center" }}><Chk on={a.ver} onClick={() => set(s.id, "ver", !a.ver)} titulo="Visualizar" /></td>
              <td style={{ textAlign: "center" }}><Chk on={a.editar} onClick={() => set(s.id, "editar", !a.editar)} titulo="Editar" /></td></tr>); })}</tbody>
        </table>
      </div>
      <p className="ds-muted acx-sm">Marcar Editar marca Visualizar junto (editar exige poder ver). Desmarcar Visualizar desmarca Editar. Nada além disso é concedido.</p>
    </div>
  );
}

function AbaTelas({ admin, setoresAtivos, acesso, gerais, setGerais }: { admin: boolean; setoresAtivos: SetorRow[]; acesso: AcessoMap; gerais: Set<string>; setGerais: (f: (s: Set<string>) => Set<string>) => void }) {
  const [busca, setBusca] = useState("");
  const [so, setSo] = useState(false);
  const [aberto, setAberto] = useState<Record<string, boolean>>({ producao: true });
  if (admin) return <div className="acx-vazio">O administrador enxerga todas as telas. Esta aba não se aplica.</div>;
  const setorNome = (id: string) => setoresAtivos.find((s) => s.id === id)?.nome || id;
  // Tela que vem do setor: marcada quando o acesso ao setor tem "Visualizar".
  const marcada = (t: { key: string; setor?: string }) => t.setor ? !!acesso[t.setor]?.ver : gerais.has(t.key);
  const alterna = (k: string) => setGerais((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const q = busca.trim().toLowerCase();
  const grupos = TELAS_POR_MENU.map((g) => ({
    ...g,
    vis: g.telas.filter((t) => (!q || (t.label + " " + (t.abre || "") + " " + g.titulo).toLowerCase().includes(q)) && (!so || marcada(t))),
  })).filter((g) => g.vis.length > 0);
  const totalMarc = TELAS_POR_MENU.flatMap((g) => g.telas).filter(marcada).length;
  const totalTelas = TELAS_POR_MENU.reduce((n, g) => n + g.telas.length, 0);
  const marcarGrupo = (g: typeof TELAS_POR_MENU[number], on: boolean) => setGerais((s) => { const n = new Set(s); g.telas.filter((t) => !t.setor).forEach((t) => (on ? n.add(t.key) : n.delete(t.key))); return n; });
  return (
    <div>
      <div className="acx-barra">
        <div className="ds-search">{Ico.search}<input placeholder="Buscar tela" value={busca} onChange={(e) => setBusca(e.target.value)} /></div>
        <button className="ds-btn ds-sm ds-sec" onClick={() => setAberto(Object.fromEntries(TELAS_POR_MENU.map((g) => [g.id, true])))}>Expandir todos</button>
        <button className="ds-btn ds-sm ds-sec" onClick={() => setAberto({})}>Recolher todos</button>
        <label className="acx-lin"><Chk on={so} onClick={() => setSo(!so)} /> Só autorizadas</label>
        <span className="ds-sp" /><b>{totalMarc} de {totalTelas} telas autorizadas</b>
      </div>
      <div className="acx-grid2">
        {grupos.map((g) => {
          const marc = g.telas.filter(marcada).length;
          const open = !!aberto[g.id] || !!q;
          return (
            <div key={g.id} className="acx-grp">
              <div className="acx-gh" onClick={() => setAberto((a) => ({ ...a, [g.id]: !a[g.id] }))}>
                <span>{Ico.chev(open)} <b>{g.titulo}</b> <span className="acx-cnt">{marc} de {g.telas.length}</span></span>
                <span className="acx-gac" onClick={(e) => e.stopPropagation()}>
                  <button className="acx-link" onClick={() => marcarGrupo(g, true)}>Marcar todas</button>
                  <button className="acx-link" onClick={() => marcarGrupo(g, false)}>Desmarcar</button>
                </span>
              </div>
              {open && <div className="acx-gb">{g.vis.map((t) => (
                <label key={t.key} className="acx-tl">
                  <Chk on={marcada(t)} onClick={t.setor ? undefined : () => alterna(t.key)} disabled={!!t.setor} />
                  <span><b>{t.label}</b>{t.setor && <span className="ds-tag">via setor {setorNome(t.setor)}</span>}{t.abre && <div className="ds-muted acx-sm">{t.abre}</div>}</span>
                </label>))}</div>}
            </div>
          );
        })}
      </div>
      <p className="ds-muted acx-sm">Mesma ordem do menu do sistema. Telas marcadas "via setor" seguem o Visualizar da aba Acesso aos setores. Gestão e Configurações são exclusivas do administrador.</p>
    </div>
  );
}

function AbaFuncoes({ admin, funcoes, setFuncoes }: { admin: boolean; funcoes: Set<string>; setFuncoes: (f: (s: Set<string>) => Set<string>) => void }) {
  const lista = admin ? CATEGORIAS_FUNCAO.filter((g) => g.pessoal) : CATEGORIAS_FUNCAO; // administrador só marca as pessoais
  const [cat, setCat] = useState(lista[0].id);
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<"todas" | "sim" | "nao">("todas");
  const q = busca.trim().toLowerCase();
  const c = lista.find((x) => x.id === cat) || lista[0];
  const passa = (f: { key: string; label: string; desc?: string }) => (!q || (f.label + " " + (f.desc || "")).toLowerCase().includes(q)) && (filtro === "todas" || (filtro === "sim") === funcoes.has(f.key));
  // Com busca, procura em todos os grupos.
  const blocos = q ? lista.map((g) => ({ g, fs: g.funcoes.filter(passa) })).filter((b) => b.fs.length) : [{ g: c, fs: c.funcoes.filter(passa) }];
  const alterna = (k: string) => setFuncoes((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  async function marcarGrupo(keys: string[], on: boolean) {
    if (on && keys.some((k) => FUNCOES_SENSIVEIS.has(k) && !funcoes.has(k))) {
      const sens = keys.filter((k) => FUNCOES_SENSIVEIS.has(k));
      if (!(await dialog.confirmar({ titulo: "Conceder funções sensíveis?", texto: `Marcar todas inclui ${sens.length} função(ões) sensível(is) (ex.: excluir pedido, ajustar estoque, administrar usuários). Confirme para continuar.`, okLabel: "Conceder todas", perigo: true }))) return;
    }
    setFuncoes((s) => { const n = new Set(s); keys.forEach((k) => (on ? n.add(k) : n.delete(k))); return n; });
  }
  const keysC = c.funcoes.map((f) => f.key);
  return (
    <div className="acx-split">
      <div>
        <div className="ds-search" style={{ marginBottom: 8 }}>{Ico.search}<input style={{ width: "100%" }} placeholder="Buscar função" value={busca} onChange={(e) => setBusca(e.target.value)} /></div>
        <div className="acx-lst">{lista.map((g) => { const m = g.funcoes.filter((f) => funcoes.has(f.key)).length; return (
          <button key={g.id} className={cat === g.id && !q ? "ds-on" : ""} onClick={() => { setCat(g.id); setBusca(""); }}><span>{g.titulo}</span><span className="acx-cnt">{m}/{g.funcoes.length}</span></button>); })}</div>
      </div>
      <div>
        <div className="acx-barra">
          {!q && <><b style={{ fontSize: 14 }}>{c.titulo}</b><span className="acx-cnt">{keysC.filter((k) => funcoes.has(k)).length} de {keysC.length} concedidas</span></>}
          {q && <b>Resultado da busca</b>}
          <span className="ds-sp" />
          {!q && <><button className="ds-btn ds-sm ds-sec" onClick={() => marcarGrupo(keysC, true)}>Marcar todas</button><button className="ds-btn ds-sm ds-sec" onClick={() => marcarGrupo(keysC, false)}>Desmarcar todas</button></>}
          <select value={filtro} onChange={(e) => setFiltro(e.target.value as typeof filtro)} style={{ height: 30 }}><option value="todas">Todas</option><option value="sim">Só concedidas</option><option value="nao">Só não concedidas</option></select>
        </div>
        {blocos.length === 0 && <p className="ds-muted">Nenhuma função encontrada.</p>}
        {blocos.map(({ g, fs }) => (
          <div key={g.id} className="acx-tab" style={{ marginBottom: 10 }}>
            <table>
              <thead><tr><th style={{ width: 44 }}></th><th>{q ? g.titulo + " — função" : "Função"}</th><th>O que permite</th></tr></thead>
              <tbody>{fs.length === 0 && <tr><td colSpan={3} className="ds-muted">Nenhuma função neste filtro.</td></tr>}
                {fs.map((f) => (
                  <tr key={f.key}><td><Chk on={funcoes.has(f.key)} onClick={() => alterna(f.key)} /></td>
                    <td>{f.label}{FUNCOES_SENSIVEIS.has(f.key) && <span className="acx-sens">sensível</span>}</td>
                    <td className="ds-muted">{escrita(f.desc) || ""}</td></tr>))}</tbody>
            </table>
          </div>
        ))}
        <p className="ds-muted acx-sm">Acesso à tela e permissão para agir dentro dela são coisas separadas. {admin ? "O administrador já faz o resto; só estas precisam ser marcadas para a própria pessoa, e valem quando a regra nova do catálogo estiver ligada." : "As permissões “pessoa a pessoa” valem quando a regra nova do catálogo estiver ligada."}</p>
      </div>
    </div>
  );
}

function AbaSeguranca({ usuario, novo, ehAdminFixo, onAcao }: { usuario: Usuario; novo: boolean; ehAdminFixo: boolean; onAcao: (q: "inativar" | "resetar" | "remover") => void }) {
  if (novo) return <div className="acx-vazio">Salve o usuário primeiro. Depois ele terá as opções de segurança aqui.</div>;
  if (ehAdminFixo) return <div className="acx-vazio">O usuário "admin" é a conta raiz: não pode ser inativado, removido nem ter a senha redefinida por aqui.</div>;
  return (
    <div className="ds-fgrid ds-c2" style={{ maxWidth: 940 }}>
      <div className="acx-card"><div className="acx-secl" style={{ marginTop: 0 }}>Senha</div><p>A senha nunca é exibida. Se a pessoa esqueceu, o administrador <b>cria uma nova</b> e passa para ela.</p><button className="ds-btn ds-sec" onClick={() => onAcao("resetar")}>Redefinir senha</button></div>
      <div className="acx-card"><div className="acx-secl" style={{ marginTop: 0 }}>Situação do acesso</div><p>{usuario.bloqueado ? "Acesso inativo: a pessoa não entra." : "Inativar impede novos acessos e derruba as sessões abertas. O cadastro e o histórico de produção ficam preservados."}</p><button className="ds-btn ds-sec" onClick={() => onAcao("inativar")}>{usuario.bloqueado ? "Reativar acesso" : "Inativar acesso"}</button></div>
      <div className="acx-card"><div className="acx-secl" style={{ marginTop: 0 }}>Sessões ativas</div><p className="ds-muted">Encerrar sessões à parte chega na próxima etapa. Hoje, inativar ou redefinir a senha já derruba as sessões.</p></div>
      <div className="acx-card"><div className="acx-secl" style={{ marginTop: 0 }}>Remoção</div><p>Apaga a conta de vez. Para quem já trabalhou no sistema, prefira Inativar.</p><button className="ds-btn ds-danger" onClick={() => onAcao("remover")}>Remover usuário</button></div>
    </div>
  );
}

// ── PRESTADORES DE SERVIÇO (costureiras entram aqui) ───────────────────────────
const TIPOS_PRESTADOR = ["Costureira", "Tassel", "Terceirizado", "Prestador", "Outro"];

function SecPrestadores({ prestadores, setores, onReload }: { prestadores: Prestador[]; setores: SetorRow[]; onReload: () => void }) {
  const [busca, setBusca] = useState("");
  const [fSit, setFSit] = useState<"" | "ativos" | "inativos">("");
  const [fTipo, setFTipo] = useState("");
  const [sel, setSel] = useState<{ p: Prestador; novo: boolean } | null>(null);
  const nomeSetor = (id?: string | null) => setores.find((s) => s.id === id)?.nome || (id || "—");
  const ativos = prestadores.filter((p) => p.ativo !== false).length;

  const lista = prestadores
    .filter((p) => (fSit === "" ? true : fSit === "ativos" ? p.ativo !== false : p.ativo === false))
    .filter((p) => !fTipo || p.tipo === fTipo)
    .filter((p) => { const q = busca.trim().toLowerCase(); return !q || p.nome.toLowerCase().includes(q) || (p.tipo || "").toLowerCase().includes(q) || (p.telefone || "").includes(q); });

  return (
    <>
      <div className="ds-kpis acx-kpis">
        {([["", "Total de prestadores", prestadores.length], ["ativos", "Ativos", ativos], ["inativos", "Inativos", prestadores.length - ativos]] as const).map(([k, rot, n]) => (
          <button key={rot} className={"ds-kpi" + (fSit === k ? " ds-on" : "")} onClick={() => setFSit(k)}><div><div className="ds-kn">{n}</div><div className="ds-kl">{rot}</div></div></button>
        ))}
      </div>
      <div className="ds-toolbar">
        <div className="ds-grow ds-search" style={{ alignSelf: "flex-end" }}>{Ico.search}<input style={{ width: "100%" }} placeholder="Buscar por nome, tipo ou telefone" value={busca} onChange={(e) => setBusca(e.target.value)} /></div>
        <div className="ds-field"><label>Tipo</label><select value={fTipo} onChange={(e) => setFTipo(e.target.value)}><option value="">Todos</option>{TIPOS_PRESTADOR.map((t) => <option key={t}>{t}</option>)}</select></div>
        <span className="ds-sp" />
        <button className="ds-btn ds-pri" onClick={() => setSel({ p: { nome: "", tipo: "Costureira", ativo: true }, novo: true })}>{Ico.plus} Novo prestador</button>
      </div>
      <div className="acx-tab">
        <table>
          <thead><tr><th>Nome</th><th>Tipo</th><th>Setor</th><th>Telefone</th><th>Status</th><th style={{ width: 110 }}>Ações</th></tr></thead>
          <tbody>
            {lista.length === 0 && <tr><td colSpan={6} className="ds-muted" style={{ padding: 18 }}>Nenhum prestador.</td></tr>}
            {lista.map((p) => (
              <tr key={p.id || p.nome} className={p.ativo === false ? "acx-off" : ""} onDoubleClick={() => setSel({ p, novo: false })}>
                <td><b>{p.nome}</b>{p.email && <div className="ds-muted acx-sm">{p.email}</div>}</td>
                <td>{p.tipo || "—"}</td><td>{p.setor ? nomeSetor(p.setor) : "—"}</td><td>{p.telefone || "—"}</td>
                <td>{p.ativo === false ? <span className="acx-pill acx-rd">Inativo</span> : <span className="acx-pill acx-gr">Ativo</span>}</td>
                <td><button className="ds-btn ds-sm ds-sec" onClick={() => setSel({ p, novo: false })}>Editar</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sel && <JanelaPrestador key={(sel.p.id || "novo") + (sel.novo ? "n" : "")} prestador={sel.p} novo={sel.novo} setoresAtivos={setores.filter((s) => s.ativo)} onFechar={() => setSel(null)} onSalvo={() => { setSel(null); onReload(); }} />}
    </>
  );
}

function JanelaPrestador({ prestador, novo, setoresAtivos, onFechar, onSalvo }: { prestador: Prestador; novo: boolean; setoresAtivos: SetorRow[]; onFechar: () => void; onSalvo: () => void }) {
  const [nome, setNome] = useState(prestador.nome || "");
  const [tipo, setTipo] = useState(prestador.tipo || "Costureira");
  const [telefone, setTelefone] = useState(prestador.telefone || "");
  const [email, setEmail] = useState(prestador.email || "");
  const [setor, setSetor] = useState(prestador.setor || "");
  const [obs, setObs] = useState(prestador.obs || "");
  const [ativo, setAtivo] = useState(prestador.ativo !== false);
  const [salvando, setSalvando] = useState(false);
  const ini = useRef(JSON.stringify([nome, tipo, telefone, email, setor, obs, ativo]));
  const sujo = ini.current !== JSON.stringify([nome, tipo, telefone, email, setor, obs, ativo]);

  async function fechar() {
    if (sujo && !(await dialog.confirmar({ titulo: "Sair sem salvar?", texto: "Há alterações que ainda não foram salvas.", okLabel: "Sair sem salvar", perigo: true }))) return;
    onFechar();
  }
  async function salvar() {
    if (!nome.trim()) return dialog.avisar("Informe o nome.");
    setSalvando(true);
    try {
      await api.salvarPrestador({ id: prestador.id, nome: nome.trim(), tipo, telefone: telefone.trim() || null, email: email.trim() || null, setor: setor || null, obs: obs.trim() || null, ativo, pix: prestador.pix ?? null, cidade: prestador.cidade ?? null });
      onSalvo();
    } catch (e) { dialog.erro("Não consegui salvar.", (e as Error).message); } finally { setSalvando(false); }
  }
  return (
    <Janela onFechar={fechar}>
      <div className="ds-win-t acx-t"><div className="acx-tt"><span className="ds-tt">{novo ? "Novo prestador" : nome || "—"}</span><span className="acx-sub">{tipo}{!novo && (prestador.ativo === false ? " · Inativo" : " · Ativo")}</span></div><span className="ds-mw"><button className="ds-wc ds-cl" onClick={fechar}>{Ico.x}</button></span></div>
      <div className="ds-win-body acx-body">
        <div className="ds-fgrid ds-c3" style={{ maxWidth: 1000 }}>
          <div className="ds-field"><label>Nome</label><input value={nome} onChange={(e) => setNome(e.target.value)} /></div>
          <div className="ds-field"><label>Tipo</label><select value={tipo} onChange={(e) => setTipo(e.target.value)}>{TIPOS_PRESTADOR.map((t) => <option key={t}>{t}</option>)}</select></div>
          <div className="ds-field"><label>Setor relacionado</label><select value={setor} onChange={(e) => setSetor(e.target.value)}><option value="">—</option>{setoresAtivos.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}</select></div>
          <div className="ds-field"><label>Telefone</label><input value={telefone} onChange={(e) => setTelefone(e.target.value)} /></div>
          <div className="ds-field"><label>E-mail (opcional)</label><input value={email} onChange={(e) => setEmail(e.target.value)} /></div>
          <div className="ds-field"><label>Situação</label><select value={ativo ? "1" : "0"} onChange={(e) => setAtivo(e.target.value === "1")}><option value="1">Ativo (aparece nas operações)</option><option value="0">Inativo</option></select></div>
        </div>
        <div className="ds-field" style={{ maxWidth: 1000, marginTop: 13 }}><label>Observações</label><textarea rows={3} value={obs} onChange={(e) => setObs(e.target.value)} /></div>
        <p className="ds-muted acx-sm">"Costureira" e "Tassel" entram automaticamente nos romaneios e pagamentos correspondentes. Prestador inativo não some: só deixa de aparecer nas novas operações; o histórico fica.</p>
      </div>
      <div className="ds-win-foot acx-foot"><span className="ds-muted acx-sm">{sujo ? "Há alterações não salvas." : "Sem alterações pendentes."}</span><span className="ds-sp" /><button className="ds-btn ds-sec" onClick={fechar} disabled={salvando}>Cancelar</button><button className="ds-btn ds-pri" onClick={salvar} disabled={salvando}>{salvando ? "Salvando…" : "Salvar alterações"}</button></div>
    </Janela>
  );
}

// ── SETORES ────────────────────────────────────────────────────────────────────
function SecSetores({ setores, onReload }: { setores: SetorRow[]; onReload: () => void }) {
  const [sel, setSel] = useState<string | null>(null);
  const [novoNome, setNovoNome] = useState("");
  const [busca, setBusca] = useState("");
  const [fSit, setFSit] = useState<"" | "ativos" | "inativos">("");
  const selAtual = sel ? setores.find((s) => s.id === sel) || null : null;
  const ativos = setores.filter((s) => s.ativo).length;

  async function criar() {
    const nome = novoNome.trim();
    if (!nome) return;
    try { await api.salvarSetor({ nome }); setNovoNome(""); onReload(); } catch (e) { dialog.erro("Não consegui criar o setor.", (e as Error).message); }
  }
  async function ativar(s: SetorRow) {
    try { await api.ativarSetor(s.id, !s.ativo); onReload(); } catch (e) { dialog.erro("Não consegui alterar o setor.", (e as Error).message); }
  }
  async function excluir(s: SetorRow) {
    if (s.usuarios > 0) return dialog.avisar(`"${s.nome}" tem usuários vinculados.`, "Setor com histórico não pode ser apagado — apenas desativado.");
    if (!(await dialog.confirmar({ titulo: `Excluir o setor "${s.nome}"?`, okLabel: "Excluir", perigo: true }))) return;
    try {
      const r = await api.excluirSetor(s.id);
      if (r.error) return dialog.erro(r.desativar ? `Setor em uso por ${r.usuarios} usuário(s).` : r.error, r.desativar ? "Desative em vez de apagar." : undefined);
      setSel(null); onReload();
    } catch (e) { dialog.erro("Não consegui excluir.", (e as Error).message); }
  }

  const lista = setores
    .filter((s) => (fSit === "" ? true : fSit === "ativos" ? s.ativo : !s.ativo))
    .filter((s) => !busca.trim() || s.nome.toLowerCase().includes(busca.trim().toLowerCase()));

  return (
    <>
      <div className="ds-kpis acx-kpis">
        {([["", "Total de setores", setores.length], ["ativos", "Ativos", ativos], ["inativos", "Inativos", setores.length - ativos]] as const).map(([k, rot, n]) => (
          <button key={rot} className={"ds-kpi" + (fSit === k ? " ds-on" : "")} onClick={() => setFSit(k)}><div><div className="ds-kn">{n}</div><div className="ds-kl">{rot}</div></div></button>
        ))}
      </div>
      <div className="ds-toolbar">
        <div className="ds-grow ds-search" style={{ alignSelf: "flex-end" }}>{Ico.search}<input style={{ width: "100%" }} placeholder="Buscar setor" value={busca} onChange={(e) => setBusca(e.target.value)} /></div>
        <div className="ds-field"><label>Novo setor</label><input placeholder="Nome do novo setor" value={novoNome} onChange={(e) => setNovoNome(e.target.value)} onKeyDown={(e) => e.key === "Enter" && criar()} /></div>
        <button className="ds-btn ds-pri" onClick={criar}>{Ico.plus} Criar setor</button>
      </div>
      <div className="acx-tab">
        <table>
          <thead><tr><th>Setor</th><th>Situação</th><th>Tela própria</th><th>Usuários</th><th>Prestadores</th><th style={{ width: 110 }}>Ações</th></tr></thead>
          <tbody>
            {lista.length === 0 && <tr><td colSpan={6} className="ds-muted" style={{ padding: 18 }}>Nenhum setor.</td></tr>}
            {lista.map((s) => (
              <tr key={s.id} className={s.ativo ? "" : "acx-off"} onDoubleClick={() => setSel(s.id)}>
                <td><b>{s.nome}</b></td>
                <td>{s.ativo ? <span className="acx-pill acx-gr">Ativo</span> : <span className="acx-pill acx-rd">Inativo</span>}</td>
                <td>{s.temTela ? "Sim" : "Não"}</td><td>{s.usuarios}</td><td>{s.prestadores ?? 0}</td>
                <td><button className="ds-btn ds-sm ds-sec" onClick={() => setSel(s.id)}>Configurar</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {selAtual && (
        <Janela onFechar={() => setSel(null)}>
          <div className="ds-win-t acx-t"><div className="acx-tt"><span className="ds-tt">{selAtual.nome}</span><span className="acx-sub">{selAtual.ativo ? "Ativo" : "Inativo"}{selAtual.temTela ? " · com tela própria" : " · sem tela própria"}</span></div><span className="ds-mw"><button className="ds-wc ds-cl" onClick={() => setSel(null)}>{Ico.x}</button></span></div>
          <div className="ds-win-body acx-body">
            <div className="ds-fgrid ds-c3">
              <PessoasBox titulo="Usuários do setor (principal)" nomes={selAtual.usuarios_principal_nomes || selAtual.usuarios_nomes || []} vazio="Ninguém tem este setor como principal." />
              <PessoasBox titulo="Usuários com acesso (não é o principal)" nomes={selAtual.usuarios_acesso_nomes || []} vazio="Ninguém de fora com acesso." />
              <PessoasBox titulo="Prestadores vinculados" nomes={selAtual.prestadores_nomes || []} vazio="Nenhum prestador vinculado." />
            </div>
          </div>
          <div className="ds-win-foot acx-foot"><button className="ds-btn ds-danger" onClick={() => excluir(selAtual)}>Excluir</button><span className="ds-sp" /><button className="ds-btn ds-sec" onClick={() => setSel(null)}>Fechar</button><button className="ds-btn ds-pri" onClick={() => ativar(selAtual)}>{selAtual.ativo ? "Desativar setor" : "Ativar setor"}</button></div>
        </Janela>
      )}
    </>
  );
}

function PessoasBox({ titulo, nomes, vazio }: { titulo: string; nomes: string[]; vazio: string }) {
  return (
    <div className="acx-card"><div className="acx-secl" style={{ marginTop: 0 }}>{titulo}</div>
      {nomes.length ? <div className="acx-chips">{nomes.map((n) => <span key={n} className="acx-chip">{n}</span>)}</div> : <p className="ds-muted acx-sm">{vazio}</p>}
    </div>
  );
}
