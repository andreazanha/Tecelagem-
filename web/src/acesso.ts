// ACESSO POR EQUIPAMENTO (lado do navegador). Quem decide é sempre o servidor; aqui só mostramos
// as janelas quando ele pede: 428 = "diga quem é" e 423 = "tela bloqueada".
// ESTE ARQUIVO PRECISA SER IMPORTADO ANTES DE api.ts (envolve o fetch do navegador).
import { getToken, setToken, setUser, getUser, type Usuario } from "./auth";

export interface Equip { id: string; nome: string; setor: string; modo: "individual" | "compartilhado" | "terminal"; ativo: number; bloqueio_min: number }
export interface Pessoa { nome: string; usuario: string; master: boolean; tem_pin: boolean }
export interface Pedido { motivo: string; metodo: string; caminho: string; ok: (chave: string | null) => void }

export const acesso: { modos: boolean; equip: Equip | null; bloqueado: boolean; pedido: Pedido | null; trocar: boolean } = { modos: false, equip: null, bloqueado: false, pedido: null, trocar: false };
const ouvintes = new Set<() => void>();
export const ouvir = (f: () => void) => { ouvintes.add(f); return () => { ouvintes.delete(f); }; };
export const avisar = () => ouvintes.forEach((f) => f());

/** Equipamento cadastrado, ativo e com as regras ligadas. */
export const equipamentoAtivo = () => (acesso.modos && acesso.equip?.ativo ? acesso.equip : null);
export const ehTerminal = () => equipamentoAtivo()?.modo === "terminal";

const nativo = window.fetch.bind(window);
// Chave deste aparelho, guardada nele (reserva para quando o cookie de equipamento não chega).
const CH_CHAVE = "bt_equip_chave";
const chaveDoAparelho = () => { try { return localStorage.getItem(CH_CHAVE) || ""; } catch { return ""; } };
export const chamar = async (url: string, corpo?: unknown): Promise<{ status: number; j: Record<string, unknown> }> => {
  const t = getToken();
  const r = await nativo(url, { method: corpo === undefined ? "GET" : "POST", headers: { "Content-Type": "application/json", ...(t ? { Authorization: "Bearer " + t } : {}), ...(chaveDoAparelho() ? { "X-Equip-Chave": chaveDoAparelho() } : {}) }, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
  return { status: r.status, j: await r.json().catch(() => ({})) };
};

// A senha já digitada numa janela do próprio setor (operador, liberar) vale para aquela confirmação:
// fica só na memória, por poucos segundos, e o servidor confere de novo.
let dita: { usuario_id: string; senha: string; ate: number } | null = null;
export const jaIdentificou = (usuarioId: string, senha: string) => { dita = senha ? { usuario_id: usuarioId, senha, ate: Date.now() + 8000 } : null; };

// Uma janela de identificação por vez; as outras operações esperam na fila.
let fila: Promise<unknown> = Promise.resolve();
const pedirIdentificacao = (motivo: string, metodo: string, caminho: string) => {
  const p = fila.then(() => new Promise<string | null>((resolve) => {
    acesso.pedido = { motivo, metodo, caminho, ok: (chave) => { acesso.pedido = null; avisar(); resolve(chave); } };
    avisar();
  }));
  fila = p.catch(() => null);
  return p;
};
// Bipagem: a mesma confirmação serve para as próximas peças do MESMO pedido.
let doBip: { caminho: string; chave: string } | null = null;

window.fetch = async function (input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const bruto = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const url = new URL(bruto, location.href);
  if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) return nativo(input, init);
  const metodo = (init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
  const comChave = (chave: string) => { const h = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined)); h.set("X-Autoriza", chave); return nativo(input, { ...init, headers: h }); };
  const bip = url.pathname.endsWith("/conferencia-bipar");
  // Toda chamada ao servidor leva a chave do aparelho (se houver); o cadastro de um aparelho novo guarda a chave que o servidor devolve.
  const chaveAp = chaveDoAparelho();
  if (chaveAp) { const h = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined)); h.set("X-Equip-Chave", chaveAp); init = { ...init, headers: h }; }
  let r = bip && doBip?.caminho === url.pathname ? await comChave(doBip.chave) : await nativo(input, init);
  if (metodo === "POST" && url.pathname === "/api/acesso/equipamentos" && r.ok) { const j = (await r.clone().json().catch(() => ({}))) as { chave?: string }; if (j.chave) { try { localStorage.setItem(CH_CHAVE, j.chave); } catch { /* ok */ } } }
  if (r.status === 423) { if (!acesso.bloqueado) { acesso.bloqueado = true; avisar(); } return r; }
  if (r.status !== 428) return r;
  if (bip) doBip = null;
  const b = (await r.clone().json().catch(() => ({}))) as { msg?: string };
  let chave: string | null = null;
  if (dita && Date.now() < dita.ate && /^\/api\/(producao|pedidos)\//.test(url.pathname)) {
    const a = await chamar("/api/acesso/autorizar", { usuario_id: dita.usuario_id, senha: dita.senha, metodo, caminho: url.pathname });
    if (a.status === 200) chave = String(a.j.autoriza);
    else dita = null;
  }
  chave = chave || await pedirIdentificacao(b.msg || "Quem está fazendo esta operação?", metodo, url.pathname);
  if (!chave) return new Response(JSON.stringify({ error: "cancelado", msg: "Operação cancelada: ninguém se identificou." }), { status: 409, headers: { "Content-Type": "application/json" } });
  r = await comChave(chave);
  if (bip && r.status !== 428) doBip = { caminho: url.pathname, chave };
  return r;
};

/** Pergunta ao servidor como é este aparelho. Roda antes de desenhar o sistema. */
export async function iniciarAcesso(): Promise<void> {
  try {
    const { j } = await chamar("/api/acesso/equipamento");
    acesso.modos = !!j.modos_ativos;
    acesso.equip = (j.equipamento as Equip) || null;
    const term = j.usuario as Usuario | null | undefined;
    // Terminal: ninguém fica conectado; entra a identidade do próprio aparelho, só para consultar.
    if (term) { setToken(null); setUser(term); }
    else if (getUser()?.id?.startsWith("term:")) setUser(null);
  } catch { /* sem conexão: segue como sempre */ }
}

export async function bloquearTela(): Promise<void> {
  await chamar("/api/acesso/bloquear", {}).catch(() => {});
  acesso.bloqueado = true; avisar();
}
