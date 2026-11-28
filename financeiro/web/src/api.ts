// Cliente da API + sessão (token no localStorage, enviado como Bearer).
const TOKEN_KEY = "btf_token";

export function getToken(): string { try { return localStorage.getItem(TOKEN_KEY) || ""; } catch { return ""; } }
export function setToken(t: string) { try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch {} }

export interface Usuario { id: string; nome: string; usuario: string; admin: boolean }

export class ApiErro extends Error {
  status: number; codigo: string;
  constructor(status: number, codigo: string, msg: string) { super(msg); this.status = status; this.codigo = codigo; }
}

async function req<T = any>(method: string, path: string, body?: any): Promise<T> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers["Authorization"] = "Bearer " + token;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const r = await fetch("/api" + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  let data: any = null;
  try { data = await r.json(); } catch {}
  if (!r.ok) {
    if (r.status === 401 && data?.relogar) { setToken(""); location.reload(); }
    throw new ApiErro(r.status, data?.error || "erro", data?.msg || data?.error || "Erro ao comunicar com o servidor.");
  }
  return data as T;
}

export const api = {
  get: <T = any>(p: string) => req<T>("GET", p),
  post: <T = any>(p: string, b?: any) => req<T>("POST", p, b ?? {}),
  put: <T = any>(p: string, b?: any) => req<T>("PUT", p, b ?? {}),
  del: <T = any>(p: string) => req<T>("DELETE", p),
};

// Upload de anexo (arquivo bruto; o wrapper api.* só serve JSON).
export async function uploadAnexo(contaId: string, file: File): Promise<any> {
  const headers: Record<string, string> = { "Content-Type": file.type || "application/octet-stream" };
  const t = getToken(); if (t) headers["Authorization"] = "Bearer " + t;
  const r = await fetch(`/api/contas-pagar/${contaId}/anexos?nome=${encodeURIComponent(file.name)}`, { method: "POST", headers, body: file });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new ApiErro(r.status, data?.error || "erro", data?.msg || "Erro ao enviar o arquivo.");
  return data;
}
// URL para abrir/baixar um anexo (token via ?auth= porque <a>/<img> não mandam header).
export function anexoUrl(anexoId: string): string {
  return `/api/contas-pagar/anexo/${anexoId}?auth=${encodeURIComponent(getToken())}`;
}

// ------- Formatação (pt-BR) -------
export function fmtMoeda(v: number | null | undefined): string {
  return (Number(v) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}
export function fmtData(iso: string | null | undefined): string {
  if (!iso) return "—";
  const s = String(iso).slice(0, 10);
  const [y, m, d] = s.split("-");
  if (!y || !m || !d) return s;
  return `${d}/${m}/${y}`;
}
export function hojeISO(): string { return new Date().toISOString().slice(0, 10); }

// Converte "1.234,56" ou "1234.56" em número.
export function parseMoeda(s: string): number {
  if (typeof s === "number") return s;
  let t = String(s || "").trim().replace(/[R$\s]/g, "");
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  const n = Number(t);
  return isFinite(n) ? n : 0;
}
