// ACESSO: equipamentos, confirmação por operação, bloqueio de tela, senha numérica e painel do Master.
import { Hono, type Context } from "hono";
import type { Env } from "../index";
import { usuarioLogado, tokenDe, type UsuarioAuth } from "../sessao";
import { apagarCookieSessao } from "../sessao-cookie";
import { hashSenha } from "../senha-hash";
import { podeReutilizar } from "../acesso-guard";
import { permissoesDoUsuario } from "../permissoes";
import { soEquipamentoAtivo, MODOS, TELA_DO_SETOR, SQL_DO_SETOR, MSG_TRAVADO, SESSAO_SEM_SINAL_HORAS, anotarTentativa, confereCredencial, cookieEquip, equipamentoDe, lerConta, modosAtivos, origemDe, problemaDoPin, registrar, resumo, segredo, travado } from "../acesso";

export const acesso = new Hono<{ Bindings: Env }>();
type C = Context<{ Bindings: Env }>;
const corpo = <T>(c: C) => c.req.json<T>().catch(() => ({}) as T);

async function master(c: C): Promise<UsuarioAuth | Response> {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "nao_autenticado", relogar: true }, 401);
  return u.admin ? u : c.json({ error: "so_master", msg: "Só o Master faz isto." }, 403);
}

// Este aparelho: cadastro, modo e se as regras estão ligadas. Público (a tela de entrada precisa).
acesso.get("/equipamento", async (c) => {
  const ativos = await modosAtivos(c.env);
  const eq = await equipamentoDe(c.env, c);
  if (!eq) return c.json({ modos_ativos: ativos, equipamento: null });
  await c.env.DB.prepare("UPDATE equipamentos SET ultimo_acesso=datetime('now') WHERE id=? AND (ultimo_acesso IS NULL OR ultimo_acesso < datetime('now','-1 minutes'))").bind(eq.id).run().catch(() => {});
  // Sinal de vida do aparelho ligado: renova a sessão dele (a vencida não volta).
  if (ativos && eq.ativo && tokenDe(c)) {
    await c.env.DB.prepare("UPDATE sessoes SET expira_em=datetime('now', ?1) WHERE token=?2 AND equipamento_id=?3 AND expira_em > datetime('now') AND expira_em < datetime('now', ?1, '-4 minutes')")
      .bind(`+${SESSAO_SEM_SINAL_HORAS} hours`, tokenDe(c), eq.id).run().catch(() => {});
  }
  const terminal = ativos && eq.ativo && eq.modo === "terminal";
  const tela = TELA_DO_SETOR[eq.setor];
  const usuario = terminal ? { id: "term:" + eq.id, nome: eq.nome, usuario: "terminal", admin: false, paginas: [...(tela ? [tela] : []), "todos-pedidos"], perm_configurado: false, funcoes: [], setores: [] } : null;
  return c.json({ modos_ativos: ativos, equipamento: eq, usuario });
});

// O que a pessoa conectada pode HOJE (o navegador guarda isso no login; sem esta consulta ficava velho).
acesso.get("/eu", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "nao_autenticado", relogar: true }, 401);
  if (u.id.startsWith("term:")) return c.json({ user: null });
  const p = await permissoesDoUsuario(c.env, u.id);
  return c.json({ user: {
    id: u.id, nome: u.nome, usuario: u.usuario, admin: u.admin, paginas: u.paginas,
    setor_principal: p.setorPrincipal, perm_configurado: p.configurado, funcoes: [...p.funcoes],
    setores: [...p.setores.entries()].map(([setor_id, v]) => ({ setor_id, ver: v.ver, editar: v.editar })),
  } });
});

// Nomes para a janela de identificação: só em equipamento cadastrado ou com sessão.
// Compartilhado ou terminal COM setor mostra SÓ quem é daquele setor. Individual (ou sem setor)
// segue como sempre: todos, com os do setor principal primeiro.
acesso.get("/pessoas", async (c) => {
  const eq = await equipamentoDe(c.env, c);
  if (!(eq && eq.ativo) && !(await usuarioLogado(c.env, c))) return c.json({ error: "nao_autenticado" }, 401);
  const { results } = await c.env.DB.prepare(
    `SELECT nome, usuario, admin, (pin_hash IS NOT NULL) AS tem_pin FROM usuarios
      WHERE COALESCE(bloqueado,0)=0 AND COALESCE(ia,0)=0 AND usuario <> 'setup'
        AND (?2 = 0 OR ${SQL_DO_SETOR})
      ORDER BY (LOWER(COALESCE(setor_principal,'')) = ?1) DESC, nome`
  ).bind(eq?.setor || "", eq && eq.ativo && eq.modo !== "individual" && eq.setor ? 1 : 0).all<{ nome: string; usuario: string; admin: number; tem_pin: number }>();
  return c.json(results.map((u) => ({ nome: u.nome, usuario: u.usuario, master: !!u.admin, tem_pin: !!u.tem_pin })));
});

// CONFIRMAÇÃO de uma operação: usuário + senha → chave de uso único para aquele método e endereço.
acesso.post("/autorizar", async (c) => {
  const eq = await equipamentoDe(c.env, c);
  if (!eq || !eq.ativo) return c.json({ error: "equipamento", msg: "Este equipamento não está cadastrado." }, 403);
  const b = await corpo<{ usuario?: string; usuario_id?: string; senha?: string; metodo?: string; caminho?: string }>(c);
  const metodo = String(b.metodo || "").toUpperCase(), caminho = String(b.caminho || "").split("?")[0];
  if (!["POST", "PUT", "DELETE", "PATCH"].includes(metodo) || !caminho.startsWith("/api/")) return c.json({ error: "operacao_invalida" }, 400);
  const porId = b.usuario_id ? await c.env.DB.prepare("SELECT usuario FROM usuarios WHERE id=?").bind(String(b.usuario_id)).first<{ usuario: string }>() : null;
  const usuario = String(porId?.usuario || b.usuario || "").trim().toLowerCase(), origem = origemDe(c, eq);
  if (await travado(c.env, usuario, origem)) return c.json({ error: "travado", msg: MSG_TRAVADO }, 429);
  const conta = await lerConta(c.env, usuario);
  const ok = !!conta && !conta.bloqueado && (await confereCredencial(conta, String(b.senha || "").trim(), eq));
  await anotarTentativa(c.env, usuario, origem, ok, "operacao");
  if (!ok) return c.json({ error: "senha", msg: "Usuário ou senha incorretos." }, 401);
  const chave = segredo(), vezes = podeReutilizar(caminho) ? 1 : 0;
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM autorizacoes WHERE expira_em < datetime('now')"),
    c.env.DB.prepare("INSERT INTO autorizacoes (chave_hash, usuario_id, equipamento_id, metodo, caminho, reutilizavel, expira_em) VALUES (?,?,?,?,?,?, datetime('now', ?))")
      .bind(await resumo(chave), conta!.id, eq.id, metodo, caminho, vezes, vezes ? "+2 minutes" : "+1 minutes"),
    c.env.DB.prepare("UPDATE sessoes SET identificado_em=datetime('now') WHERE token=? AND usuario_id=?").bind(tokenDe(c), conta!.id),
  ]);
  return c.json({ ok: true, autoriza: chave, reutilizavel: !!vezes, nome: conta!.nome });
});

acesso.post("/bloquear", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "nao_autenticado", relogar: true }, 401);
  await c.env.DB.prepare("UPDATE sessoes SET bloqueada_em=datetime('now'), identificado_em=NULL WHERE token=?").bind(tokenDe(c)).run();
  return c.json({ ok: true });
});

// Desbloqueia a MESMA pessoa. Não passa por usuarioLogado de outra rota: confere a sessão e a senha dela.
acesso.post("/desbloquear", async (c) => {
  const token = tokenDe(c), eq = await equipamentoDe(c.env, c);
  const s = await c.env.DB.prepare("SELECT u.usuario FROM sessoes s JOIN usuarios u ON u.id=s.usuario_id WHERE s.token=? AND s.expira_em > datetime('now') AND COALESCE(u.bloqueado,0)=0").bind(token).first<{ usuario: string }>();
  if (!s) return c.json({ error: "nao_autenticado", relogar: true }, 401);
  const origem = origemDe(c, eq);
  if (await travado(c.env, s.usuario, origem)) return c.json({ error: "travado", msg: MSG_TRAVADO }, 429);
  const conta = await lerConta(c.env, s.usuario);
  const ok = !!conta && (await confereCredencial(conta, String((await corpo<{ senha?: string }>(c)).senha || "").trim(), eq));
  await anotarTentativa(c.env, s.usuario, origem, ok, "desbloqueio");
  if (!ok) return c.json({ error: "senha", msg: "Senha incorreta." }, 401);
  await c.env.DB.prepare("UPDATE sessoes SET bloqueada_em=NULL, identificado_em=datetime('now') WHERE token=?").bind(token).run();
  return c.json({ ok: true });
});

// A própria pessoa cria ou troca a senha numérica, confirmando a senha atual.
acesso.post("/pin", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "nao_autenticado", relogar: true }, 401);
  if (u.admin) return c.json({ error: "master", msg: "O Master usa sempre a senha forte." }, 400);
  const b = await corpo<{ senha_atual?: string; pin?: string }>(c);
  const eq = await equipamentoDe(c.env, c), origem = origemDe(c, eq), conta = await lerConta(c.env, u.usuario);
  if (await travado(c.env, u.usuario, origem)) return c.json({ error: "travado", msg: MSG_TRAVADO }, 429);
  const atual = String(b.senha_atual || "").trim();
  const ok = !!conta && (await confereCredencial(conta, atual, eq));
  await anotarTentativa(c.env, u.usuario, origem, ok, "senha_numerica");
  if (!ok) return c.json({ error: "senha", msg: "Senha atual incorreta." }, 401);
  const pin = String(b.pin || "").trim();
  const problema = problemaDoPin(pin);
  if (problema) return c.json({ error: "pin_fraco", msg: problema }, 400);
  await c.env.DB.prepare("UPDATE usuarios SET pin_hash=? WHERE id=?").bind(await hashSenha(pin), u.id).run();
  await registrar(c.env, { usuario_id: u.id, usuario: u.nome, eq, acao: "senha_numerica" });
  return c.json({ ok: true });
});

// ── Master ────────────────────────────────────────────────────────────────
// Cadastra ESTE aparelho (o cookie é gravado nele).
acesso.post("/equipamentos", async (c) => {
  const u = await master(c); if (u instanceof Response) return u;
  const b = await corpo<{ nome?: string; setor?: string; modo?: string; bloqueio_min?: number }>(c);
  const nome = String(b.nome || "").trim().slice(0, 60);
  if (!nome) return c.json({ error: "nome", msg: "Dê um nome ao equipamento." }, 400);
  const modo = (MODOS as readonly string[]).includes(String(b.modo)) ? String(b.modo) : "individual";
  const min = Math.max(0, Math.min(720, Math.floor(Number(b.bloqueio_min ?? 30)) || 0));
  const antigo = await equipamentoDe(c.env, c);
  const chave = segredo(), id = antigo?.id || crypto.randomUUID();
  await c.env.DB.prepare(
    `INSERT INTO equipamentos (id, nome, setor, modo, bloqueio_min, chave_hash, criado_por) VALUES (?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET nome=excluded.nome, setor=excluded.setor, modo=excluded.modo, bloqueio_min=excluded.bloqueio_min, chave_hash=excluded.chave_hash, ativo=1`
  ).bind(id, nome, String(b.setor || ""), modo, min, await resumo(chave), u.nome).run();
  c.header("Set-Cookie", cookieEquip(chave), { append: true });
  await registrar(c.env, { usuario_id: u.id, usuario: u.nome, acao: "equipamento_cadastrado", detalhe: `${nome} (${modo})` });
  // Num terminal ninguém fica conectado: a sessão do Master que fez o cadastro é encerrada aqui.
  if (modo === "terminal") {
    await c.env.DB.prepare("DELETE FROM sessoes WHERE token=?").bind(tokenDe(c)).run();
    c.header("Set-Cookie", apagarCookieSessao(), { append: true });
  }
  return c.json({ ok: true, id, modo, chave });
});

acesso.put("/equipamentos/:id", async (c) => {
  const u = await master(c); if (u instanceof Response) return u;
  const id = c.req.param("id");
  const atual = await c.env.DB.prepare("SELECT nome, setor, modo, ativo, bloqueio_min FROM equipamentos WHERE id=?").bind(id).first<{ nome: string; setor: string; modo: string; ativo: number; bloqueio_min: number }>();
  if (!atual) return c.json({ error: "nao_encontrado" }, 404);
  const b = await corpo<{ nome?: string; setor?: string; modo?: string; ativo?: boolean; bloqueio_min?: number }>(c);
  const novo = {
    nome: String(b.nome ?? atual.nome).trim().slice(0, 60) || atual.nome,
    setor: String(b.setor ?? atual.setor),
    modo: (MODOS as readonly string[]).includes(String(b.modo)) ? String(b.modo) : atual.modo,
    ativo: b.ativo === undefined ? atual.ativo : b.ativo ? 1 : 0,
    min: b.bloqueio_min === undefined ? atual.bloqueio_min : Math.max(0, Math.min(720, Math.floor(Number(b.bloqueio_min)) || 0)),
  };
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE equipamentos SET nome=?, setor=?, modo=?, ativo=?, bloqueio_min=? WHERE id=?").bind(novo.nome, novo.setor, novo.modo, novo.ativo, novo.min, id),
    // desativado ou virou terminal: ninguém continua conectado nele
    ...(!novo.ativo || novo.modo === "terminal" ? [c.env.DB.prepare("DELETE FROM sessoes WHERE equipamento_id=?").bind(id), c.env.DB.prepare("DELETE FROM autorizacoes WHERE equipamento_id=?").bind(id)] : []),
  ]);
  await registrar(c.env, { usuario_id: u.id, usuario: u.nome, acao: "equipamento_alterado", detalhe: `${novo.nome} (${novo.modo}, ${novo.ativo ? "ativo" : "inativo"})` });
  return c.json({ ok: true });
});

acesso.get("/painel", async (c) => {
  const u = await master(c); if (u instanceof Response) return u;
  const [eqs, sess, tent, hist, users] = await Promise.all([
    c.env.DB.prepare("SELECT id, nome, setor, modo, ativo, bloqueio_min, ultimo_acesso FROM equipamentos ORDER BY nome").all(),
    c.env.DB.prepare(
      `SELECT s.rowid AS ref, s.usuario_id, u.nome, s.criado_em, s.bloqueada_em, e.nome AS equipamento, e.setor,
              COALESCE((SELECT MAX(h.quando) FROM acesso_historico h WHERE h.usuario_id=s.usuario_id), s.criado_em) AS ultimo_acesso
         FROM sessoes s JOIN usuarios u ON u.id=s.usuario_id LEFT JOIN equipamentos e ON e.id=s.equipamento_id
        WHERE s.expira_em > datetime('now') ORDER BY u.nome, s.criado_em DESC LIMIT 300`
    ).all(),
    c.env.DB.prepare("SELECT t.quando, t.usuario, t.tipo, COALESCE(e.nome, t.origem) AS origem FROM acesso_tentativas t LEFT JOIN equipamentos e ON t.origem = 'eq:' || e.id WHERE t.ok=0 ORDER BY t.id DESC LIMIT 100").all(),
    c.env.DB.prepare("SELECT quando, usuario, equipamento, setor, acao, detalhe, status FROM acesso_historico ORDER BY id DESC LIMIT 300").all(),
    c.env.DB.prepare("SELECT id, nome, usuario, admin, (pin_hash IS NOT NULL) AS tem_pin, COALESCE(multi_sessao,0) AS multi_sessao FROM usuarios WHERE COALESCE(bloqueado,0)=0 AND COALESCE(ia,0)=0 ORDER BY nome").all(),
  ]);
  return c.json({ modos_ativos: await modosAtivos(c.env), so_equipamento: await soEquipamentoAtivo(c.env), este: (await equipamentoDe(c.env, c))?.id || null, equipamentos: eqs.results, sessoes: sess.results, tentativas: tent.results, historico: hist.results, usuarios: users.results });
});

acesso.post("/chave", async (c) => {
  const u = await master(c); if (u instanceof Response) return u;
  const ativo = !!(await corpo<{ ativo?: boolean }>(c)).ativo;
  await c.env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES ('login_modos', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=excluded.atualizado_em").bind(ativo ? "1" : "0").run();
  await registrar(c.env, { usuario_id: u.id, usuario: u.nome, acao: ativo ? "modos_ligados" : "modos_desligados" });
  return c.json({ ok: true, ativo });
});

// Trava "só na fábrica": só o Master liga. Só liga com o acesso por equipamento ligado e com ao menos um equipamento ativo.
acesso.post("/so-equipamento", async (c) => {
  const u = await master(c); if (u instanceof Response) return u;
  const ativo = !!(await corpo<{ ativo?: boolean }>(c)).ativo;
  if (ativo) {
    if (!(await modosAtivos(c.env))) return c.json({ error: "modos_desligados", msg: "Ligue primeiro o acesso por equipamento." }, 400);
    const n = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM equipamentos WHERE ativo=1").first<{ n: number }>();
    if (!Number(n?.n)) return c.json({ error: "sem_equipamento", msg: "Cadastre ao menos um equipamento antes de ligar." }, 400);
  }
  await c.env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES ('login_so_equipamento', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=excluded.atualizado_em").bind(ativo ? "1" : "0").run();
  await registrar(c.env, { usuario_id: u.id, usuario: u.nome, acao: ativo ? "so_equipamento_ligado" : "so_equipamento_desligado" });
  return c.json({ ok: true, ativo });
});

// Encerra uma sessão (ref) ou todas de um usuário.
acesso.post("/encerrar", async (c) => {
  const u = await master(c); if (u instanceof Response) return u;
  const b = await corpo<{ ref?: number; usuario_id?: string }>(c);
  if (b.ref) await c.env.DB.prepare("DELETE FROM sessoes WHERE rowid=?").bind(Number(b.ref)).run();
  else if (b.usuario_id) await c.env.DB.prepare("DELETE FROM sessoes WHERE usuario_id=? AND token<>?").bind(b.usuario_id, tokenDe(c)).run();
  else return c.json({ error: "nada" }, 400);
  await registrar(c.env, { usuario_id: u.id, usuario: u.nome, acao: "sessao_encerrada", detalhe: b.usuario_id || "sessão " + b.ref });
  return c.json({ ok: true });
});

// Redefinir: apaga a senha numérica e libera a trava. A pessoa cria outra; o Master nunca vê nenhuma.
acesso.post("/redefinir-pin", async (c) => {
  const u = await master(c); if (u instanceof Response) return u;
  const id = String((await corpo<{ usuario_id?: string }>(c)).usuario_id || "");
  const alvo = await c.env.DB.prepare("SELECT usuario, nome FROM usuarios WHERE id=?").bind(id).first<{ usuario: string; nome: string }>();
  if (!alvo) return c.json({ error: "nao_encontrado" }, 404);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE usuarios SET pin_hash=NULL WHERE id=?").bind(id),
    c.env.DB.prepare("DELETE FROM acesso_tentativas WHERE usuario=?").bind(alvo.usuario),
  ]);
  await registrar(c.env, { usuario_id: u.id, usuario: u.nome, acao: "senha_numerica_redefinida", detalhe: alvo.nome });
  return c.json({ ok: true });
});

acesso.post("/multi", async (c) => {
  const u = await master(c); if (u instanceof Response) return u;
  const b = await corpo<{ usuario_id?: string; permitir?: boolean }>(c);
  await c.env.DB.prepare("UPDATE usuarios SET multi_sessao=? WHERE id=?").bind(b.permitir ? 1 : 0, String(b.usuario_id || "")).run();
  await registrar(c.env, { usuario_id: u.id, usuario: u.nome, acao: "varios_equipamentos", detalhe: `${b.usuario_id}: ${b.permitir ? "sim" : "não"}` });
  return c.json({ ok: true });
});
