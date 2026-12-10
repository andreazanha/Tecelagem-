// CADEADO DO PCP — a regra num lugar só.
// A única dispensa é a pronta entrega que está no ESTOQUE (separação de pedido de cliente: a peça já existe).
// Reposição de kit também usa a parte "pronta-entrega", mas vai ser TECIDA: fica retida até o PCP liberar.
export const dispensaTrava = (parte: string, setor: string) => /^pronta-entrega/.test(parte) && setor === "estoque";

/** O cartão está retido pelo PCP? (bloqueado = o que está gravado no cartão) */
export const retidoPeloPcp = (bloqueado: unknown, parte: string, setor: string) => !!Number(bloqueado) && !dispensaTrava(parte, setor);
