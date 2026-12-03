// Valor do tassel (mão de obra): sai do cadastro "Valores Tassel". Arquivo sem dependências: servidor e telas usam a mesma regra.
export type TabelaTassel = Record<string, number>; // `${COR}|${TAM}` -> valor unit; `*|${TAM}` -> valor do tamanho

// Monta a tabela a partir do cadastro "Valores Tassel". Cor sem cadastro vale o valor mais comum do tamanho (G/P).
export function tabelaDeTasseis(rows: { cor: string; tamanho: string; valor: number }[]): TabelaTassel {
  const m: TabelaTassel = {};
  const porTam = new Map<string, Map<number, number>>();
  for (const r of rows) {
    const tam = (r.tamanho || "").trim().toUpperCase(), v = Number(r.valor) || 0;
    m[`${(r.cor || "").trim().toUpperCase()}|${tam}`] = v;
    const c = porTam.get(tam) || new Map<number, number>(); c.set(v, (c.get(v) || 0) + 1); porTam.set(tam, c);
  }
  for (const [tam, c] of porTam) m[`*|${tam}`] = [...c.entries()].sort((a, z) => z[1] - a[1] || z[0] - a[0])[0][0];
  return m;
}
export const valorDoTassel = (t: TabelaTassel, cor: string, tam: string): number => t[`${cor.trim().toUpperCase()}|${tam}`] ?? t[`*|${tam}`] ?? 0;
