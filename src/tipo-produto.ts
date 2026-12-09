// FONTE ÚNICA do TIPO do produto (Peseira, Manta, Almofada, Capa, Kit).
// Regra do André (dez/2026): o tipo vem SEMPRE do cadastro (nome do produto no Syntech).
// NUNCA por medida/tamanho. Sem tipo no nome => "" (cadastro a regularizar: docs/AUDITORIA-TIPO-PRODUTO.md).
// Usado pelo servidor e pela tela (a tela importa este mesmo arquivo). Não crie outra função de tipo.

/** Tipo pela PALAVRA no nome (inclusive no meio: "TRICOT PESEIRA 70X2.60 CM ..."). Não reconhece KIT. */
export function tipoDoNome(produto: string): string {
  const m = (produto || "").toUpperCase().match(/(?:^|[^A-Z])(PESEIRA|MANTA|ALMOFADA|ALM|CAPA)(?![A-Z])/);
  if (!m) return "";
  return m[1] === "PESEIRA" ? "Peseira" : m[1] === "MANTA" ? "Manta" : m[1] === "CAPA" ? "Capa" : "Almofada";
}

/** Tipo do produto: prefixo do nome (PES/MAN/ALM/CAPA/KIT) e, se não houver, a palavra no nome. Nunca a medida. */
export function tipoDe(produto: string, tamanho?: string | null): string {
  const m = (produto || "").trim().match(/^(PESEIRA|PES|MANTA|MAN|ALMOFADA|ALM|CAPA|KIT)\b/i);
  if (m) {
    const t = m[1].toUpperCase();
    if (t === "PES" || t === "PESEIRA") return "Peseira";
    if (t === "MAN" || t === "MANTA") return "Manta";
    if (t === "ALM" || t === "ALMOFADA") return "Almofada";
    if (t === "CAPA") return "Capa";
    if (t === "KIT") return "Kit";
  }
  void tamanho; // mantido só por compatibilidade das chamadas: a medida NÃO define tipo
  return tipoDoNome(produto);
}
