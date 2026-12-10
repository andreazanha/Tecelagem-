// Autenticação simples por usuário + senha (ferramenta interna).
// O usuário logado fica no localStorage; as permissões definem o que ele vê.
export interface AcessoSetor { setor_id: string; ver: boolean; editar: boolean }
export interface Usuario {
  id: string;
  nome: string;
  usuario: string;
  admin: boolean;
  bloqueado?: boolean;
  paginas: string[];
  senha?: string; // só vem na listagem do cadastro (admin), pra o gestor conferir
  // Controle fino (permissões). Vêm do login e da listagem de usuários.
  setor_principal?: string | null;
  perm_configurado?: boolean;
  funcoes?: string[];
  setores?: AcessoSetor[];
  email?: string | null;
  ultimo_acesso?: string | null; // MAX(sessoes.criado_em) — derivado, não é login novo
}

// Telas controláveis por usuário (chaves usadas nas permissões).
export const PAGINAS: { key: string; label: string; tv?: boolean }[] = [
  { key: "pedidos", label: "Pedidos" },
  { key: "producao", label: "Tecelagem" },
  { key: "passadoria", label: "Passadoria" },
  { key: "corte", label: "Corte" },
  { key: "costura", label: "Costura" },
  { key: "revisao", label: "Revisão" },
  { key: "estoque", label: "Estoque" },
  { key: "expedicao", label: "Expedição" },
  { key: "fiscal", label: "Fiscal" },
  { key: "transporte", label: "Transporte" },
  { key: "todos-pedidos", label: "Todos os Pedidos" },
  { key: "produtos", label: "Produtos" },
  { key: "atendimento", label: "Atendimento — Atendente (só conversas)" },
  { key: "atendimento-gestor", label: "Atendimento — Gestor (config + relatórios)" },
  { key: "comercial", label: "CRM (Clientes, Funil, Lojas Parceiras)" },
  { key: "representantes", label: "Representantes" },
  { key: "vendas-dashboard", label: "Vendas (Dashboard)" },
  { key: "treinar-ia", label: "Treinar a IA (Big)" },
  { key: "romaneios", label: "Romaneios" },
  { key: "cadastros", label: "Cadastros" },
  { key: "tv-dashboard", label: "Painel TV (Dashboard)", tv: true },
  { key: "tv-tecelagem", label: "TV Tecelagem", tv: true },
  { key: "tv-costura", label: "TV Costura", tv: true },
  { key: "tv-revisao", label: "TV Revisão", tv: true },
  { key: "tv-novo-pedido", label: "TV Novo Pedido", tv: true },
];

export function getUser(): Usuario | null {
  try {
    return JSON.parse(localStorage.getItem("usuario") || "null");
  } catch {
    return null;
  }
}
export function setUser(u: Usuario | null) {
  if (u) localStorage.setItem("usuario", JSON.stringify(u));
  else { localStorage.removeItem("usuario"); localStorage.removeItem("token"); }
}
// Token de sessão (crachá): o servidor confere em toda chamada sensível pra saber quem é a
// pessoa, sem confiar no navegador. Guardado no login; enviado no cabeçalho Authorization.
export function getToken(): string | null {
  try { return localStorage.getItem("token"); } catch { return null; }
}
export function setToken(t: string | null) {
  try { if (t) localStorage.setItem("token", t); else localStorage.removeItem("token"); } catch { /* ok */ }
}
export function pode(u: Usuario | null, key: string): boolean {
  if (!u) return false;
  if (u.admin) return true;
  return u.paginas.includes(key);
}
// Libera se o usuário tiver PELO MENOS UMA das permissões (rotas com mais de um dono).
export function podeAlgum(u: Usuario | null, keys: string[]): boolean {
  if (!u) return false;
  if (u.admin) return true;
  return keys.some((k) => u.paginas.includes(k));
}
// Pedidos do catálogo (conferir/devolver/liberar): administrador ou função MARCADA no Acessos (usuário antigo não ganha sozinho).
export function podeConferirLoja(u: Usuario | null): boolean {
  return !!u && (!!u.admin || (u.funcoes || []).includes("loja.conferir"));
}
// Trocar item de pedido já impresso (Separação): administrador ou função MARCADA no Acessos (usuário antigo não ganha sozinho).
export function podeTrocarItem(u: Usuario | null): boolean {
  return !!u && (!!u.admin || (u.funcoes || []).includes("pedido.trocar_item"));
}
// ── Controle fino de FUNÇÕES (esconde botões) ────────────────────────────────────────
// Regra: admin pode tudo; usuário LEGADO (perm_configurado=false) mantém tudo que já fazia (nada
// some no deploy); usuário configurado só vê o botão se a função estiver liberada.
export function podeFuncao(u: Usuario | null, chave: string): boolean {
  if (!u) return false;
  if (u.admin) return true;
  if (!u.perm_configurado) return true;      // legado: não esconde nada até o gestor configurar
  return (u.funcoes || []).includes(chave);
}
// Função MARCADA de verdade no Acessos (sem a regra do legado, que libera tudo): só amplia acesso a quem foi marcado.
export function funcaoMarcada(u: Usuario | null, chave: string): boolean {
  return !!u && !!u.perm_configurado && (u.funcoes || []).includes(chave);
}
// Mesma regra do exigirFuncaoRigida do servidor (ações sensíveis): admin, ou quem foi MARCADO.
export function podeFuncaoRigida(u: Usuario | null, chave: string): boolean {
  return !!u && (!!u.admin || funcaoMarcada(u, chave));
}
// Pode EDITAR dentro de um setor? (ver vs editar). Mesma regra de legado.
export function podeEditarSetor(u: Usuario | null, setorId: string): boolean {
  if (!u) return false;
  if (u.admin) return true;
  if (!u.perm_configurado) return true;
  return !!(u.setores || []).find((s) => s.setor_id === setorId)?.editar;
}
export function podeVerSetor(u: Usuario | null, setorId: string): boolean {
  if (!u) return false;
  if (u.admin) return true;
  if (!u.perm_configurado) return true;
  return !!(u.setores || []).find((s) => s.setor_id === setorId)?.ver;
}
// Primeira página do sistema (não-TV) que o usuário pode abrir.
export function primeiraPagina(u: Usuario | null): string {
  if (!u) return "/login";
  if (u.admin) return "/pedidos";
  const ordem: [string, string][] = [
    ["pedidos", "/pedidos"], ["producao", "/producao"], ["passadoria", "/passadoria"],
    ["corte", "/corte"], ["costura", "/costura"], ["revisao", "/revisao"], ["estoque", "/estoque"],
    ["expedicao", "/expedicao"], ["fiscal", "/fiscal"], ["transporte", "/transporte"],
    ["todos-pedidos", "/todos-pedidos"], ["produtos", "/produtos"], ["atendimento", "/atendimento"], ["comercial", "/clientes"], ["catalogo", "/catalogo"], ["romaneios", "/romaneios"], ["cadastros", "/cadastros"],
  ];
  for (const [k, rota] of ordem) if (u.paginas.includes(k)) return rota;
  return "/sem-acesso";
}
