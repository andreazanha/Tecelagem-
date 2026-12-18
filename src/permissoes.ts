// PERMISSÕES (controle de acesso fino) — núcleo do backend.
//
// Modelo:
//  • usuarios.admin=1  → pode tudo (protegido).
//  • usuarios.perm_configurado=0 → LEGADO: o gestor ainda não configurou; mantém tudo que já fazia
//    (nada quebra no deploy). O backend NÃO bloqueia esse usuário.
//  • usuarios.perm_configurado=1 → o controle fino vale: só passa quem tiver a função liberada
//    (usuario_permissoes) / o acesso ao setor (usuario_setores).
//
// As CHAVES de função abaixo são a fonte da verdade compartilhada com o front (web/src/permissoes.ts
// tem a mesma lista com rótulos). Ao criar função nova: adicione a chave aqui e lá.
import type { Context } from "hono";
import type { Env } from "./index";
import { usuarioLogado, type UsuarioAuth } from "./sessao";

// Setor → chaves de tela do sistema (para derivar usuarios.paginas e o menu continuar funcionando).
export const SETOR_PAGINAS: Record<string, string[]> = {
  tecelagem: ["producao"],
  passadoria: ["passadoria"],
  corte: ["corte"],
  costura: ["costura"],
  revisao: ["revisao"],
  estoque: ["estoque"],
  expedicao: ["expedicao"],
  transporte: ["transporte"],
  fiscal: ["fiscal"],
  crm: ["atendimento", "comercial"],
  pcp: [], // ainda não tem tela dedicada
};

// Todas as chaves de função válidas (espelhar em web/src/permissoes.ts).
export const CHAVES_FUNCAO = new Set<string>([
  // Pedidos
  "pedido.criar", "pedido.editar", "pedido.excluir", "pedido.importar", "pedido.etiquetas",
  // Produção
  "producao.iniciar", "producao.finalizar", "producao.enviar", "producao.voltar",
  "producao.defeito", "producao.devolver", "producao.prioridade", "producao.desmembrar",
  "producao.revisadora", "producao.historico",
  // Clientes da loja
  "clientes.aprovar", "clientes.editar", "clientes.observacoes", "clientes.acessos",
  // Estoque
  "estoque.entrada", "estoque.saida", "estoque.ajuste", "estoque.aprovar_reposicao", "estoque.criar_reposicao",
  // Reposição de estoque (uma função por recurso; a tela é a mesma para todos)
  "reposicao.acompanhar", "reposicao.consultar", "reposicao.minimos", "reposicao.sugestao", "reposicao.nova",
  "reposicao.lancar_pronto", "reposicao.etiquetas", "reposicao.historico", "reposicao.syntech",
  // Expedição
  "expedicao.fase", "expedicao.romaneio", "expedicao.etiquetas",
  // Fiscal
  "fiscal.frete", "fiscal.nf",
  // CRM
  "crm.assumir", "crm.transferir", "crm.encerrar", "crm.nota", "crm.mover",
  "crm.excluir_msg", "crm.nova", "crm.campanha",
  // Relatórios
  "relatorio.acessar", "relatorio.exportar",
  // Ficha técnica: aprovar ficha/composição (só quem o administrador marcar; o administrador sempre pode)
  "fichas.aprovar",
  // Cadastros
  "cadastro.produtos", "cadastro.fios", "cadastro.tamanhos", "cadastro.materiais",
  "cadastro.fornecedores", "cadastro.operadores",
  // PCP
  "pcp.liberar", "compras.ordem", "compras.aprovar",
  // Administração
  "admin.usuarios", "admin.setores", "admin.permissoes",
  // Comercial — vendedor interno (dono de carteira; recebe o pop-up "seu cliente fez pedido")
  "vendedor.interno",
  // Pedidos do catálogo: conferir, devolver ao representante e liberar o envio (PCP)
  "loja.conferir",
  // Trocar item de pedido do catálogo já impresso/em separação (Separação) — nunca por padrão: só quem o administrador marcar
  "pedido.trocar_item",
  // Central de Pedidos e Produção (janela do pedido)
  "central.valores", "central.financeiro", "central.historico", "central.lembretes", "central.imprimir",
  "central.cancelar", "central.reenviar", "central.alterar_rep", "central.previsao", "central.autorizar",
  // Gestão de Catálogos: PESSOAIS (nem administrador nem usuário nunca configurado ganham sem a marca)
  "catalogo.acesso_integral", "catalogo.alterar", "catalogo.publicar", "catalogo.liberar",
]);

// Só vale se estiver marcada para a própria pessoa.
export async function temFuncaoPessoal(env: Env, usuarioId: string, chave: string): Promise<boolean> {
  return !!(await env.DB.prepare("SELECT 1 AS x FROM usuario_permissoes WHERE usuario_id=? AND permissao=?").bind(usuarioId, chave).first().catch(() => null));
}

export interface PermsUsuario {
  configurado: boolean;
  funcoes: Set<string>;
  setores: Map<string, { ver: boolean; editar: boolean }>;
  setorPrincipal: string | null;
}

// Carrega, do banco, as permissões finas de um usuário.
export async function permissoesDoUsuario(env: Env, usuarioId: string): Promise<PermsUsuario> {
  // Terminal coletivo: não tem função nenhuma (só consulta). Quem opera confirma com o próprio usuário.
  if (usuarioId.startsWith("term:")) return { configurado: true, funcoes: new Set<string>(), setores: new Map(), setorPrincipal: null };
  const [meta, fns, sts] = await Promise.all([
    env.DB.prepare("SELECT COALESCE(perm_configurado,0) AS pc, setor_principal FROM usuarios WHERE id=?")
      .bind(usuarioId).first<{ pc: number; setor_principal: string | null }>().catch(() => null),
    env.DB.prepare("SELECT permissao FROM usuario_permissoes WHERE usuario_id=?")
      .bind(usuarioId).all<{ permissao: string }>().catch(() => ({ results: [] as { permissao: string }[] })),
    env.DB.prepare("SELECT setor_id, ver, editar FROM usuario_setores WHERE usuario_id=?")
      .bind(usuarioId).all<{ setor_id: string; ver: number; editar: number }>().catch(() => ({ results: [] as { setor_id: string; ver: number; editar: number }[] })),
  ]);
  const funcoes = new Set<string>((fns.results || []).map((r) => r.permissao));
  const setores = new Map<string, { ver: boolean; editar: boolean }>();
  for (const r of sts.results || []) setores.set(r.setor_id, { ver: !!r.ver, editar: !!r.editar });
  return { configurado: !!meta?.pc, funcoes, setores, setorPrincipal: meta?.setor_principal ?? null };
}

// Guard de rota por FUNÇÃO. Uso:
//   const g = await exigirFuncao(c, "pedido.excluir"); if ("erro" in g) return g.erro;
//   const u = g.u;  // usuário autenticado
export async function exigirFuncao(c: Context, chave: string): Promise<{ u: UsuarioAuth } | { erro: Response }> {
  const env = c.env as Env;
  const u = await usuarioLogado(env, c);
  if (!u) return { erro: c.json({ error: "sessao_invalida", relogar: true }, 401) };
  if (u.admin) return { u };
  const p = await permissoesDoUsuario(env, u.id);
  if (!p.configurado) return { u };                 // legado: mantém tudo até o gestor configurar
  if (p.funcoes.has(chave)) return { u };
  // Chave que NÃO é função (ex.: "pedidos") é a TELA liberada no acesso (usuarios.paginas) — antes só passava admin/legado.
  if (!CHAVES_FUNCAO.has(chave) && u.paginas.includes(chave)) return { u };
  return { erro: c.json({ error: "sem_permissao", chave }, 403) };
}

// Guard RÍGIDO para mexer em contas e acessos: admin passa; os demais só com a função marcada E já configurados
// (o usuário "legado" NÃO ganha poder de administrar usuários por ainda não ter sido configurado).
export async function exigirFuncaoRigida(c: Context, chave: string): Promise<{ u: UsuarioAuth } | { erro: Response }> {
  const env = c.env as Env;
  const u = await usuarioLogado(env, c);
  if (!u) return { erro: c.json({ error: "sessao_invalida", relogar: true }, 401) };
  if (u.admin) return { u };
  const p = await permissoesDoUsuario(env, u.id);
  if (p.configurado && p.funcoes.has(chave)) return { u };
  return { erro: c.json({ error: "sem_permissao", chave }, 403) };
}

// Guard que libera se o usuário tiver PELO MENOS UMA das funções (ações com mais de um botão que
// batem no mesmo endpoint — ex.: enviar/voltar/devolver na produção).
export async function exigirAlgumaFuncao(c: Context, chaves: string[]): Promise<{ u: UsuarioAuth } | { erro: Response }> {
  const env = c.env as Env;
  const u = await usuarioLogado(env, c);
  if (!u) return { erro: c.json({ error: "sessao_invalida", relogar: true }, 401) };
  if (u.admin) return { u };
  const p = await permissoesDoUsuario(env, u.id);
  if (!p.configurado) return { u };
  if (chaves.some((k) => p.funcoes.has(k) || (!CHAVES_FUNCAO.has(k) && u.paginas.includes(k)))) return { u };
  return { erro: c.json({ error: "sem_permissao", chaves }, 403) };
}

// Guard de rota por PÁGINA (tela liberada no acesso). Libera se o usuário puder ver
// PELO MENOS UMA das páginas. Usado em telas que abrem para vários acessos — ex.: o
// catálogo, liberado por "catalogo", "produtos", "comercial", "pedidos" ou "atendimento".
export async function exigirAlgumaPagina(c: Context, chaves: string[]): Promise<{ u: UsuarioAuth } | { erro: Response }> {
  const env = c.env as Env;
  const u = await usuarioLogado(env, c);
  if (!u) return { erro: c.json({ error: "sessao_invalida", relogar: true }, 401) };
  if (u.admin) return { u };
  const p = await permissoesDoUsuario(env, u.id);
  if (!p.configurado) return { u };                 // legado: mantém tudo até o gestor configurar
  if (chaves.some((k) => u.paginas.includes(k))) return { u };
  return { erro: c.json({ error: "sem_permissao", chaves }, 403) };
}

// Guard de rota por EDIÇÃO de um setor (ver vs. editar). Ex.: alterar algo dentro de Revisão exige
// editar do setor 'revisao'.
export async function exigirEditarSetor(c: Context, setorId: string): Promise<{ u: UsuarioAuth } | { erro: Response }> {
  const env = c.env as Env;
  const u = await usuarioLogado(env, c);
  if (!u) return { erro: c.json({ error: "sessao_invalida", relogar: true }, 401) };
  if (u.admin) return { u };
  const p = await permissoesDoUsuario(env, u.id);
  if (!p.configurado) return { u };
  if (p.setores.get(setorId)?.editar) return { u };
  return { erro: c.json({ error: "sem_permissao_setor", setor: setorId }, 403) };
}

// Deriva o array usuarios.paginas a partir dos setores que o usuário PODE VER + telas gerais avulsas
// (as que não pertencem a um setor: pedidos, produtos, romaneios, cadastros, TVs…). Assim o menu e os
// guardas de rota atuais continuam funcionando sem mudança, e o admin controla tudo por setor/tela.
export function derivarPaginas(setoresVer: string[], telasGerais: string[]): string[] {
  const set = new Set<string>();
  for (const s of setoresVer) for (const pg of (SETOR_PAGINAS[s] || [])) set.add(pg);
  for (const t of telasGerais) set.add(t);
  return [...set];
}
