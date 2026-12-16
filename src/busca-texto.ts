// BUSCA ÚNICA de clientes e conversas (sistema, Atendimento e servidor usam esta mesma regra).
// Ignora acento, ponto, traço e espaço ("E A Banha" acha "E. A. BANHARA"); no telefone ignora o 55 e o 9º dígito.

export function limpar(s: unknown): string {
  return String(s ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

// telefone só com DDD + 8 dígitos finais (sem 55 e sem o 9º dígito)
function nucleo(d: string): string {
  if (d.length >= 12 && d.startsWith("55")) d = d.slice(2);
  if (d.length === 11 && d[2] === "9") d = d.slice(0, 2) + d.slice(3);
  return d;
}

export function casaBuscaTexto(busca: string, textos: unknown[], telefones: unknown[] = [], documentos: unknown[] = []): boolean {
  const q = limpar(busca);
  if (!q) return !busca.trim();
  const campos = textos.map(limpar).filter(Boolean);
  const junto = q.replace(/ /g, "");
  if (campos.some((c) => c.replace(/ /g, "").includes(junto))) return true;
  // todas as palavras, em qualquer ordem (letra solta não conta sozinha)
  const palavras = q.split(" ");
  if (palavras.length > 1 && palavras.some((p) => p.length > 1)) {
    const tudo = " " + campos.join(" ");
    if (palavras.every((p) => tudo.includes(p.length > 1 ? p : " " + p + " "))) return true;
  }
  // número digitado (telefone, CNPJ ou CPF), com ou sem pontuação
  if (/\p{L}/u.test(q)) return false;
  const dig = junto.replace(/\D/g, "");
  if (dig.length < 3) return false;
  const tel = nucleo(dig);
  if (telefones.some((t) => { const d = String(t ?? "").replace(/\D/g, ""); return !!d && (d.includes(dig) || nucleo(d).includes(tel)); })) return true;
  const semZero = dig.replace(/^0+/, "") || dig;
  return documentos.some((v) => String(v ?? "").replace(/\D/g, "").includes(semZero));
}
