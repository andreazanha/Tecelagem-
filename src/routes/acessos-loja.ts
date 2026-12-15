import { Hono } from "hono";
import type { Env } from "../index";
import { usuarioLogado } from "../sessao";
import { exigirFuncaoRigida } from "../permissoes";

// DIAGNÓSTICO DE ACESSOS DAS LOJAS (cliente e representante) — SÓ LEITURA, só Master.
// Passo 1 da padronização "CNPJ + senha": mostra quem tem CNPJ utilizável, quem está sem,
// repetido ou com tamanho estranho, e quem já tem senha. NÃO altera nenhum dado nem login.
export const acessosLoja = new Hono<{ Bindings: Env }>();

const dig = (s: unknown) => String(s ?? "").replace(/\D+/g, "");

// Situação do documento depois de normalizar (tirar pontuação; CNPJ de 13 dígitos perdeu o zero à esquerda).
//  ok = 11 (CPF) ou 14 (CNPJ) · ajustavel = 13 dígitos (completa com zero) · invalido = outro tamanho · sem = vazio
export function normalizarDoc(raw: unknown): { doc: string; situacao: "ok" | "ajustavel" | "invalido" | "sem"; tipo: "CNPJ" | "CPF" | "" } {
  const d = dig(raw);
  if (!d) return { doc: "", situacao: "sem", tipo: "" };
  if (d.length === 14) return { doc: d, situacao: "ok", tipo: "CNPJ" };
  if (d.length === 11) return { doc: d, situacao: "ok", tipo: "CPF" };
  if (d.length === 13) return { doc: d.padStart(14, "0"), situacao: "ajustavel", tipo: "CNPJ" };
  return { doc: d, situacao: "invalido", tipo: "" };
}

acessosLoja.get("/diagnostico", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!u.admin) return c.json({ error: "so_master", msg: "Só o Master vê o diagnóstico de acessos." }, 403);

  const cli = (await c.env.DB.prepare(
    "SELECT id, nome, cnpj, whatsapp, codigo_erp, COALESCE(bloqueado,0) AS bloqueado, COALESCE(loja_status,'') AS loja_status, COALESCE(loja_prazos,'') AS loja_prazos, " +
    "CASE WHEN COALESCE(senha_hash,'') <> '' THEN 1 ELSE 0 END AS tem_senha, representante, uf FROM clientes ORDER BY nome"
  ).all<{ id: string; nome: string | null; cnpj: string | null; whatsapp: string | null; codigo_erp: string | null; bloqueado: number; loja_status: string; loja_prazos: string; tem_senha: number; representante: string | null; uf: string | null }>()).results;

  const reps = (await c.env.DB.prepare(
    "SELECT id, nome, email, whatsapp, documento, codigo_erp, COALESCE(ativo,1) AS ativo, COALESCE(acesso_bloqueado,0) AS acesso_bloqueado, COALESCE(loja_prazos,'') AS loja_prazos, (COALESCE(interno,0)=1 OR COALESCE(ve_exclusivos,0)=1) AS interno, " +
    "CASE WHEN COALESCE(senha_hash,'') <> '' THEN 1 ELSE 0 END AS tem_senha FROM representantes ORDER BY nome"
  ).all<{ id: string; nome: string; email: string | null; whatsapp: string | null; documento: string | null; codigo_erp: string | null; ativo: number; acesso_bloqueado: number; loja_prazos: string; interno: number; tem_senha: number }>()).results;

  // Último acesso = sessão mais recente (as sessões duram 30 dias → só enxerga o último mês).
  const sess = (await c.env.DB.prepare("SELECT tipo, ref, MAX(criado_em) AS ultimo FROM loja_sessoes GROUP BY tipo, ref").all<{ tipo: string; ref: string; ultimo: string | null }>().catch(() => ({ results: [] as { tipo: string; ref: string; ultimo: string | null }[] }))).results;
  const ultCli = new Map<string, string>(), ultRep = new Map<string, string>();
  for (const s of sess) { if (!s.ultimo) continue; (s.tipo === "rep" ? ultRep : ultCli).set(s.tipo === "rep" ? s.ref : dig(s.ref), s.ultimo); }

  // Repetições pelo documento já normalizado.
  const contCli = new Map<string, number>(), contRep = new Map<string, number>();
  const nCli = cli.map((x) => ({ x, n: normalizarDoc(x.cnpj) }));
  const nRep = reps.map((x) => ({ x, n: normalizarDoc(x.documento) }));
  for (const { n } of nCli) if (n.doc) contCli.set(n.doc, (contCli.get(n.doc) || 0) + 1);
  for (const { n } of nRep) if (n.doc) contRep.set(n.doc, (contRep.get(n.doc) || 0) + 1);
  const docsCli = new Set(contCli.keys());

  const clientes = nCli.map(({ x, n }) => ({
    id: x.id, whatsapp: x.whatsapp || "", codigo_erp: x.codigo_erp || "", nome: x.nome || "", cnpj_original: x.cnpj || "", cnpj: n.doc, tipo_doc: n.tipo,
    doc_situacao: n.situacao, repetido: !!n.doc && (contCli.get(n.doc) || 0) > 1,
    tem_senha: !!x.tem_senha, bloqueado: !!x.bloqueado, loja_status: x.loja_status, loja_prazos: x.loja_prazos || "", representante: x.representante || "", uf: x.uf || "",
    ultimo_acesso: ultCli.get(n.doc) || null,
  }));
  const representantes = nRep.map(({ x, n }) => ({
    id: x.id, whatsapp: x.whatsapp || "", codigo_erp: x.codigo_erp || "", nome: x.nome, email: x.email || "", cnpj_original: x.documento || "", cnpj: n.doc, tipo_doc: n.tipo,
    doc_situacao: n.situacao, repetido: !!n.doc && (contRep.get(n.doc) || 0) > 1, tambem_cliente: !!n.doc && docsCli.has(n.doc),
    tem_senha: !!x.tem_senha, ativo: !!x.ativo, bloqueado: !!x.acesso_bloqueado, ultimo_acesso: ultRep.get(x.id) || null, loja_prazos: x.loja_prazos || "", interno: !!x.interno,
  }));

  const conta = <T,>(l: T[], f: (t: T) => boolean) => l.filter(f).length;
  const cliErp = clientes.filter((x) => x.codigo_erp);
  return c.json({
    resumo: {
      clientes: { total: clientes.length, com_codigo_syntech: cliErp.length, sem_documento: conta(clientes, (x) => x.doc_situacao === "sem"), sem_documento_com_syntech: conta(cliErp, (x) => x.doc_situacao === "sem"),
        ajustaveis: conta(clientes, (x) => x.doc_situacao === "ajustavel"), invalidos: conta(clientes, (x) => x.doc_situacao === "invalido"), repetidos: conta(clientes, (x) => x.repetido), com_senha: conta(clientes, (x) => x.tem_senha) },
      representantes: { total: representantes.length, ativos: conta(representantes, (x) => x.ativo), ativos_sem_documento: conta(representantes, (x) => x.ativo && x.doc_situacao === "sem"),
        ajustaveis: conta(representantes, (x) => x.doc_situacao === "ajustavel"), invalidos: conta(representantes, (x) => x.doc_situacao === "invalido"), repetidos: conta(representantes, (x) => x.repetido), com_senha: conta(representantes, (x) => x.tem_senha) },
    },
    clientes, representantes,
  });
});

// ───────────────────────── AÇÕES (só Master) ─────────────────────────
import { hashSenha, conferirSenha } from "../senha-hash";
import { enviarWhatsapp } from "./atendimento";
import { relatorioNumeros, situacaoCanal, esquecerCanal, conferirResponsavel, registrar, lerNumero, chaveDoc, clientesDoDoc, cadastroEmTeste, CHAVE_LIGADO, CHAVE_TESTE } from "../loja-acesso-codigo";

async function masterOuErro(c: import("hono").Context<{ Bindings: Env }>) {
  const u = await usuarioLogado(c.env, c);
  if (!u) return { erro: c.json({ error: "sessao_invalida", relogar: true }, 401) };
  if (!u.admin) return { erro: c.json({ error: "so_master", msg: "Só o Master mexe nos acessos das lojas." }, 403) };
  return { u };
}
// Senha, bloqueio e envio de acesso de CLIENTE também liberam para quem tem a função "clientes.acessos" (Central do Cliente). Representante e o resto: só Master.
async function masterOuAcessosCliente(c: import("hono").Context<{ Bindings: Env }>, tipo: unknown) {
  if (tipo === "cliente") { const g = await exigirFuncaoRigida(c, "clientes.acessos"); return "erro" in g ? { erro: g.erro } : { u: g.u }; }
  return masterOuErro(c);
}
type Tipo = "cliente" | "rep";
const tipoOk = (t: unknown): t is Tipo => t === "cliente" || t === "rep";

// Senha temporária: 14 caracteres aleatórios (sem 0/O, 1/l/I), com letras e números garantidos.
export function gerarSenhaTemporaria(n = 14): string {
  const letras = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz", nums = "23456789", todos = letras + nums;
  const sorteia = (max: number) => { const a = new Uint32Array(1); const lim = Math.floor(0x100000000 / max) * max; let x: number; do { crypto.getRandomValues(a); x = a[0]; } while (x >= lim); return x % max; };
  const s: string[] = [letras[sorteia(letras.length)], nums[sorteia(nums.length)]];
  while (s.length < n) s.push(todos[sorteia(todos.length)]);
  for (let i = s.length - 1; i > 0; i--) { const j = sorteia(i + 1); [s[i], s[j]] = [s[j], s[i]]; }
  return s.join("");
}

// Carrega o cadastro (cliente ou rep) com o documento normalizado.
async function carregar(env: Env, tipo: Tipo, id: string) {
  if (tipo === "cliente") {
    const r = await env.DB.prepare("SELECT id, nome, cnpj AS doc FROM clientes WHERE id=?").bind(id).first<{ id: string; nome: string | null; doc: string | null }>();
    return r ? { id: r.id, nome: r.nome || "", n: normalizarDoc(r.doc) } : null;
  }
  const r = await env.DB.prepare("SELECT id, nome, documento AS doc FROM representantes WHERE id=?").bind(id).first<{ id: string; nome: string; doc: string | null }>();
  return r ? { id: r.id, nome: r.nome, n: normalizarDoc(r.doc) } : null;
}
// O documento aparece em mais de um cadastro do mesmo tipo? (login ficaria ambíguo)
async function documentoRepetido(env: Env, tipo: Tipo, id: string, doc: string): Promise<boolean> {
  const sem = doc.replace(/^0+/, "");
  const tab = tipo === "cliente" ? "clientes" : "representantes", col = tipo === "cliente" ? "cnpj" : "documento";
  const r = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM ${tab} WHERE id <> ? AND LTRIM(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(${col},''),'.',''),'/',''),'-',''),' ',''),'0') = ?`
  ).bind(id, sem).first<{ n: number }>();
  return Number(r?.n || 0) > 0;
}
// Derruba as sessões abertas (a pessoa precisa entrar de novo com a senha nova / fica fora se bloqueada).
async function derrubarSessoes(env: Env, tipo: Tipo, ref: string) {
  await env.DB.prepare("DELETE FROM loja_sessoes WHERE tipo=? AND ref=?").bind(tipo, ref).run().catch(() => {});
}

// GERAR / REDEFINIR SENHA: cria uma senha aleatória, grava só o hash e devolve a senha UMA vez.
acessosLoja.post("/gerar-senha", async (c) => {
  const b0 = await c.req.raw.clone().json<{ tipo?: string }>().catch(() => ({} as { tipo?: string })); const g = await masterOuAcessosCliente(c, b0.tipo); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ tipo?: string; id?: string; senha?: string }>().catch(() => ({} as { tipo?: string; id?: string; senha?: string }));
  if (!tipoOk(b.tipo) || !b.id) return c.json({ error: "dados_invalidos" }, 400);
  // Senha ESCOLHIDA pelo Master (opcional). Sem ela, gera uma aleatória.
  const escolhida = typeof b.senha === "string" && b.senha.length > 0 ? b.senha : "";
  if (escolhida && (escolhida.length < 8 || escolhida.length > 100 || /[\u0000-\u001f]/.test(escolhida))) return c.json({ error: "senha_curta", msg: "A senha precisa ter de 8 a 100 caracteres." }, 400);
  const cad = await carregar(c.env, b.tipo, b.id);
  if (!cad) return c.json({ error: "nao_encontrado", msg: "Cadastro não encontrado." }, 404);
  if (cad.n.situacao !== "ok" && cad.n.situacao !== "ajustavel") return c.json({ error: "sem_documento", msg: "Esse cadastro não tem CNPJ/CPF válido. Informe o documento primeiro." }, 400);
  if (await documentoRepetido(c.env, b.tipo, cad.id, cad.n.doc)) return c.json({ error: "documento_repetido", msg: "Esse CNPJ/CPF está em mais de um cadastro. Resolva a duplicidade antes de gerar a senha." }, 400);
  const senha = escolhida || gerarSenhaTemporaria();
  const hash = await hashSenha(senha);
  if (b.tipo === "cliente") {
    await c.env.DB.prepare("UPDATE clientes SET senha_hash=?, senha_atualizada_em=datetime('now'), acesso_token=NULL, senha_temporaria=1 WHERE id=?").bind(hash, cad.id).run();
    await derrubarSessoes(c.env, "cliente", cad.n.doc);
    await derrubarSessoes(c.env, "cliente", cad.n.doc.replace(/^0+/, ""));
  } else {
    await c.env.DB.prepare("UPDATE representantes SET senha_hash=?, senha_atualizada_em=datetime('now'), acesso_token=NULL, senha_temporaria=1 WHERE id=?").bind(hash, cad.id).run();
    await derrubarSessoes(c.env, "rep", cad.id);
  }
  // a senha NÃO é registrada em lugar nenhum; só volta nesta resposta
  return c.json({ ok: true, nome: cad.nome, cnpj: cad.n.doc, tipo_doc: cad.n.tipo, senha });
});

// BLOQUEAR / LIBERAR o acesso à loja (não mexe em ativo/inativo nem em nenhum outro dado).
acessosLoja.post("/bloquear", async (c) => {
  const b0 = await c.req.raw.clone().json<{ tipo?: string }>().catch(() => ({} as { tipo?: string })); const g = await masterOuAcessosCliente(c, b0.tipo); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ tipo?: string; id?: string; bloquear?: boolean }>().catch(() => ({} as { tipo?: string; id?: string; bloquear?: boolean }));
  if (!tipoOk(b.tipo) || !b.id) return c.json({ error: "dados_invalidos" }, 400);
  const v = b.bloquear ? 1 : 0;
  const cad = await carregar(c.env, b.tipo, b.id);
  if (!cad) return c.json({ error: "nao_encontrado", msg: "Cadastro não encontrado." }, 404);
  if (b.tipo === "cliente") {
    await c.env.DB.prepare("UPDATE clientes SET bloqueado=? WHERE id=?").bind(v, cad.id).run();
    if (v) { await derrubarSessoes(c.env, "cliente", cad.n.doc); await derrubarSessoes(c.env, "cliente", cad.n.doc.replace(/^0+/, "")); }
  } else {
    await c.env.DB.prepare("UPDATE representantes SET acesso_bloqueado=? WHERE id=?").bind(v, cad.id).run();
    if (v) await derrubarSessoes(c.env, "rep", cad.id);
  }
  return c.json({ ok: true, bloqueado: !!v });
});

// CORRIGIR O CNPJ/CPF de um cadastro sem documento (ou com documento errado).
acessosLoja.post("/corrigir-documento", async (c) => {
  const g = await masterOuErro(c); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ tipo?: string; id?: string; documento?: string }>().catch(() => ({} as { tipo?: string; id?: string; documento?: string }));
  if (!tipoOk(b.tipo) || !b.id) return c.json({ error: "dados_invalidos" }, 400);
  const d = dig(b.documento);
  if (d.length !== 11 && d.length !== 14) return c.json({ error: "documento_invalido", msg: "Informe um CPF (11 dígitos) ou CNPJ (14 dígitos)." }, 400);
  const cad = await carregar(c.env, b.tipo, b.id);
  if (!cad) return c.json({ error: "nao_encontrado", msg: "Cadastro não encontrado." }, 404);
  if (await documentoRepetido(c.env, b.tipo, cad.id, d)) return c.json({ error: "documento_repetido", msg: "Esse documento já está em outro cadastro." }, 400);
  if (b.tipo === "cliente") await c.env.DB.prepare("UPDATE clientes SET cnpj=? WHERE id=?").bind(d, cad.id).run();
  else await c.env.DB.prepare("UPDATE representantes SET documento=? WHERE id=?").bind(d, cad.id).run();
  return c.json({ ok: true, documento: d });
});

// ───────── ACESSO PELO WHATSAPP: ligar/desligar, relatório dos números e registro ─────────
acessosLoja.get("/whatsapp", async (c) => {
  const g = await masterOuErro(c); if ("erro" in g) return g.erro;
  const [canal, rel, teste] = await Promise.all([situacaoCanal(c.env), relatorioNumeros(c.env), cadastroEmTeste(c.env)]);
  const { results } = await c.env.DB.prepare(
    "SELECT l.id, l.quando, l.evento, l.cnpj, l.detalhe, (SELECT nome FROM clientes WHERE id=l.cliente_id) AS cliente FROM loja_acesso_registro l ORDER BY l.id DESC LIMIT 200").all();
  const hoje = await c.env.DB.prepare("SELECT SUM(evento='codigo_enviado') AS enviados, SUM(evento='codigo_ok') AS entradas, SUM(evento IN ('falha_envio','sem_whatsapp')) AS falhas, SUM(evento IN ('codigo_errado','senha_erro')) AS erros FROM loja_acesso_registro WHERE quando > datetime('now','-1 day')").first();
  return c.json({ canal, teste, ...rel, registros: results || [], dia: hoje || {} });
});
acessosLoja.post("/whatsapp/ligar", async (c) => {
  const g = await masterOuErro(c); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ ligar?: boolean }>().catch(() => ({} as { ligar?: boolean }));
  const v = b.ligar ? "1" : "0";
  await c.env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES (?, ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')").bind(CHAVE_LIGADO, v).run();
  await c.env.DB.prepare("DELETE FROM config WHERE chave=?").bind(CHAVE_TESTE).run(); // ligar para todos ou desligar encerra o teste
  esquecerCanal();
  await registrar(c.env, b.ligar ? "acesso_ligado" : "acesso_desligado", { detalhe: String((g.u as { usuario?: string }).usuario || "") });
  return c.json({ ok: true, canal: await situacaoCanal(c.env) });
});
// TESTE com um cadastro só: com o acesso desligado para os outros. CNPJ vazio encerra o teste.
acessosLoja.post("/whatsapp/teste", async (c) => {
  const g = await masterOuErro(c); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ cnpj?: string }>().catch(() => ({} as { cnpj?: string }));
  const quem = String((g.u as { usuario?: string }).usuario || "");
  if (!dig(b.cnpj)) {
    await c.env.DB.prepare("DELETE FROM config WHERE chave=?").bind(CHAVE_TESTE).run();
    esquecerCanal(); await registrar(c.env, "teste_encerrado", { detalhe: quem });
    return c.json({ ok: true });
  }
  const doc = chaveDoc(b.cnpj), lista = await clientesDoDoc(c.env, doc);
  if (!lista.length) return c.json({ error: "nao_encontrado", msg: "Não achei cliente com esse CNPJ/CPF." }, 404);
  await c.env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES (?, ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')").bind(CHAVE_TESTE, doc).run();
  esquecerCanal(); await registrar(c.env, "teste_ligado", { cnpj: doc, clienteId: lista[0].id, detalhe: quem });
  return c.json({ ok: true });
});
// Correção do número pelo Master (único caminho desta tela). O cliente não troca o próprio número pela loja.
acessosLoja.post("/whatsapp/numero", async (c) => {
  const g = await masterOuErro(c); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ id?: string; whatsapp?: string }>().catch(() => ({} as { id?: string; whatsapp?: string }));
  const n = lerNumero(b.whatsapp);
  if (!n.nucleo) return c.json({ error: "numero_invalido", msg: "Número inválido. Use DDD + número." }, 400);
  const cli = await c.env.DB.prepare("SELECT id, cnpj, whatsapp FROM clientes WHERE id=?").bind(String(b.id || "")).first<{ id: string; cnpj: string | null; whatsapp: string | null }>();
  if (!cli) return c.json({ error: "nao_encontrado", msg: "Cadastro não encontrado." }, 404);
  const doc = chaveDoc(cli.cnpj), antes = lerNumero(cli.whatsapp);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE clientes SET whatsapp=? WHERE id=?").bind(n.numero.slice(2), cli.id),
    c.env.DB.prepare("UPDATE loja_codigos SET cancelado_em=datetime('now'), ticket_hash=NULL WHERE cnpj=? AND cancelado_em IS NULL").bind(doc),
  ]);
  await registrar(c.env, "numero_corrigido", { cnpj: doc, clienteId: cli.id, detalhe: `de final ${antes.nucleo.slice(-4) || "vazio"} para final ${n.nucleo.slice(-4)} · ${String((g.u as { usuario?: string }).usuario || "")}` });
  return c.json({ ok: true });
});
// Número em mais de um cadastro: o Master confirma que é o MESMO responsável autorizado (ou retira a confirmação).
acessosLoja.post("/whatsapp/responsavel", async (c) => {
  const g = await masterOuErro(c); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ nucleo?: string; liberar?: boolean }>().catch(() => ({} as { nucleo?: string; liberar?: boolean }));
  const n = await conferirResponsavel(c.env, String(b.nucleo || ""), !!b.liberar, String((g.u as { usuario?: string }).usuario || ""));
  if (b.liberar && !n) return c.json({ error: "nada_a_liberar", msg: "Esse número não está em mais de um cadastro." }, 400);
  return c.json({ ok: true, cadastros: n });
});

// ENVIAR LOGIN + SENHA pelo WhatsApp da loja (Z-API). Só o Master, a cada clique. A senha vem do front (acabou de ser
// gerada/escolhida) e é CONFERIDA contra o hash gravado — assim só sai a senha que de fato vale. Nada é guardado.
acessosLoja.post("/enviar-whatsapp", async (c) => {
  const b0 = await c.req.raw.clone().json<{ tipo?: string }>().catch(() => ({} as { tipo?: string })); const g = await masterOuAcessosCliente(c, b0.tipo); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ tipo?: string; id?: string; telefone?: string; senha?: string }>().catch(() => ({} as { tipo?: string; id?: string; telefone?: string; senha?: string }));
  if (!tipoOk(b.tipo) || !b.id || !b.senha) return c.json({ error: "dados_invalidos" }, 400);
  let num = dig(b.telefone);
  if (num.length === 10 || num.length === 11) num = "55" + num;
  if (num.length < 12 || num.length > 13) return c.json({ error: "numero_invalido", msg: "Número de WhatsApp inválido. Use DDD + número." }, 400);
  const cad = await carregar(c.env, b.tipo, b.id);
  if (!cad) return c.json({ error: "nao_encontrado", msg: "Cadastro não encontrado." }, 404);
  const hash = b.tipo === "cliente"
    ? (await c.env.DB.prepare("SELECT senha_hash FROM clientes WHERE id=?").bind(cad.id).first<{ senha_hash: string | null }>())?.senha_hash
    : (await c.env.DB.prepare("SELECT senha_hash FROM representantes WHERE id=?").bind(cad.id).first<{ senha_hash: string | null }>())?.senha_hash;
  if (!(await conferirSenha(b.senha, hash || null))) return c.json({ error: "senha_nao_confere", msg: "Essa senha não é mais a atual. Gere ou escolha a senha de novo." }, 409);
  const loja = b.tipo === "cliente" ? "https://pedidos.bigtricot.com.br" : "https://vendas.bigtricot.com.br";
  const rotulo = cad.n.tipo === "CPF" ? "CPF" : "CNPJ";
  const texto = ["*Big Tricot — acesso à loja*", (b.tipo === "rep" ? "Portal do representante: " : "Loja: ") + loja, rotulo + " (login): " + cad.n.doc, "Senha provisória: " + b.senha, "No primeiro acesso você cria a sua própria senha."].join(String.fromCharCode(10));
  const r = await enviarWhatsapp(c.env, num, { tipo: "texto", texto }).catch(() => ({ enviado: false, motivo: "erro" }));
  if (r.enviado) return c.json({ ok: true });
  return c.json({ ok: false, motivo: (r as { motivo?: string }).motivo || "falha" });
});
