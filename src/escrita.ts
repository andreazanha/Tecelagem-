// ESCRITA DOS NOMES que vêm do Syntech em MAIÚSCULAS (regra do André, 14/12/2026).
// SÓ PARA MOSTRAR NA TELA. Nunca use o resultado para buscar, comparar, agrupar ou gravar: fotos, categorias,
// coleções e estoque continuam ligados pelo nome ORIGINAL do Syntech.
const MIUDAS = new Set(["a", "as", "o", "os", "e", "de", "da", "do", "das", "dos", "em", "na", "no", "nas", "nos", "com", "sem", "para", "por", "c"]);
const SIGLAS = new Set(["KT", "ED", "CL", "PE", "SKU", "OP", "II", "III", "IV"]);

// vazio continua vazio (null/undefined voltam como vieram, para não quebrar o "?? —" de quem chama)
export function escrita<T extends string | null | undefined>(texto: T): T {
  return (texto == null ? texto : aplicar(texto)) as T;
}

function aplicar(texto: string): string {
  const s = String(texto);
  if (s !== s.toLocaleUpperCase("pt-BR")) return s; // já tem minúscula: alguém escreveu assim de propósito
  let primeira = true;
  // código com traço (CL1076-ST, KT1088-P) fica inteiro como está
  const codigos = new Set((s.match(/(?<![\p{L}\p{N}])[A-Z]{1,3}\d{3,}(-[A-Z0-9]{1,3})+/gu) || []).flatMap((c) => c.split("-")));
  return s.replace(/[\p{L}\p{N}]+/gu, (w) => {
    const inicio = primeira;
    primeira = false;
    if (/\d/.test(w)) return /^[A-Z]{1,3}\d/.test(w) && !/^X\d/.test(w) ? w : w.toLocaleLowerCase("pt-BR"); // KT1088 fica; 50X50 e 70M descem
    if (SIGLAS.has(w) || codigos.has(w)) return w;
    const m = w.toLocaleLowerCase("pt-BR");
    if (m === "x" || m === "cm") return m;
    if (!inicio && MIUDAS.has(m)) return m;
    return m.charAt(0).toLocaleUpperCase("pt-BR") + m.slice(1);
  });
}
