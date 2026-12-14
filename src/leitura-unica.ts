import type { Env } from "./index";

// Montar o catálogo faz dezenas de leituras IGUAIS no banco, e cada ida custa o tempo da viagem.
// Aqui a mesma leitura (mesmo SQL e mesmos valores) vai ao banco UMA vez e as repetições recebem uma cópia do resultado.
// Vale só enquanto durar o objeto devolvido (uma requisição). Qualquer gravação limpa o que foi guardado.
export function comLeituraUnica(env: Env): Env {
  const banco = env.DB;
  const guardado = new Map<string, Promise<unknown>>();
  type Comando = D1PreparedStatement;
  const reais = new WeakMap<object, Comando>();

  const embrulhar = (sql: string, real: Comando, valores: unknown[]): Comando => {
    const ler = async (chave: string, executar: () => Promise<unknown>) => {
      let p = guardado.get(chave);
      if (!p) { p = executar(); guardado.set(chave, p); }
      return structuredClone(await p); // quem recebe pode alterar o resultado sem afetar os próximos
    };
    const chave = (tipo: string, extra?: unknown) => JSON.stringify([tipo, sql, valores, extra ?? null]);
    const comando = {
      bind: (...v: unknown[]) => embrulhar(sql, real.bind(...v), v),
      first: (coluna?: string) => ler(chave("first", coluna), () => (coluna === undefined ? real.first() : real.first(coluna))),
      all: () => ler(chave("all"), () => real.all()),
      raw: (opcoes?: unknown) => ler(chave("raw", opcoes), () => (real.raw as (o?: unknown) => Promise<unknown>)(opcoes)),
      run: async () => { guardado.clear(); try { return await real.run(); } finally { guardado.clear(); } },
    } as unknown as Comando;
    reais.set(comando, real);
    return comando;
  };

  const DB = {
    prepare: (sql: string) => embrulhar(sql, banco.prepare(sql), []),
    batch: async (lista: Comando[]) => {
      guardado.clear();
      try { return await banco.batch(lista.map((c) => reais.get(c) || c)); } finally { guardado.clear(); }
    },
    exec: async (sql: string) => { guardado.clear(); return banco.exec(sql); },
  } as unknown as D1Database;

  return { ...env, DB };
}
