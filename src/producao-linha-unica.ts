// LINHA ÚNICA no Corte (regra do André, dez/2026): o lote que chegou depois da remessa já cortada NÃO vira
// linha separada. Ele é anexado (espera_*) à linha principal do MESMO pedido/parte; a tela mostra "75 de 245".
// Devolve as esperas que NÃO acharam linha principal (caso raro) para continuarem aparecendo sozinhas.
type Linha = Record<string, unknown>;

export function anexarEsperas<T extends Linha>(alvos: Linha[], esperas: T[]): T[] {
  const soltas: T[] = [];
  for (const e of esperas) {
    const alvo = alvos.find((c) => c.pedido_id === e.pedido_id && c.parte === e.parte && !String(c.fatia || "").endsWith("~e"));
    if (!alvo) { soltas.push(e); continue; }
    alvo.espera_pecas = Number(e.pecas) || 0;
    alvo.espera_status = String(e.status || "aguardando");
    alvo.espera_iniciado_em = (e.iniciado_em as string | null) ?? null;
    alvo.espera_operador = (e.operador as string | null) ?? null;
  }
  return soltas;
}
