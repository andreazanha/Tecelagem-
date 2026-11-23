// HASH DE SENHA (PBKDF2 via Web Crypto; sem dependência externa).
// Usado pela loja (cliente/representante) E pela equipe (usuarios). Mora num módulo próprio
// pra qualquer rota importar sem criar import circular.
//
// Formato guardado: "pbkdf2$<iterações>$<salt b64>$<hash b64>". Senha em TEXTO PURO (legado)
// não tem esse formato → ehHash() devolve false e a rota faz a migração no login.

const b64 = (a: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(a as ArrayBuffer)));

export async function hashSenha(senha: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(senha), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" }, key, 256);
  return "pbkdf2$100000$" + b64(salt) + "$" + b64(bits);
}

export async function conferirSenha(senha: string, guardado: string | null): Promise<boolean> {
  try {
    const parts = String(guardado || "").split("$");
    if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
    const iter = Number(parts[1]) || 100000;
    const salt = Uint8Array.from(atob(parts[2]), (ch) => ch.charCodeAt(0));
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(senha), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: iter, hash: "SHA-256" }, key, 256);
    return b64(bits) === parts[3];
  } catch { return false; }
}

// "Isto é um hash?" (começa com o nosso prefixo). Senha em texto puro (legado) → false.
export function ehHash(guardado: string | null | undefined): boolean {
  return String(guardado || "").startsWith("pbkdf2$");
}
