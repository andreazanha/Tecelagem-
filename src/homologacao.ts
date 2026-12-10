// Ambiente de HOMOLOGAÇÃO (AMBIENTE="staging"). Na produção nada daqui roda.
//  • marca toda página como HOMOLOGAÇÃO (na tela e, pequeno, na impressão);
//  • troca os endereços da produção que aparecem nas páginas/respostas pelo endereço deste ambiente;
//  • proíbe o navegador de chamar qualquer outro servidor (connect-src 'self').
import type { MiddlewareHandler } from "hono";

export function ehHomologacao(env: { AMBIENTE?: string }): boolean {
  return String(env.AMBIENTE || "").toLowerCase() === "staging";
}

export function trocarEnderecos(texto: string, origem: string): string {
  return texto.replace(/https:\/\/(vendas|pedidos|sistema|cadastro|ondecomprar|catalogo)\.bigtricot\.com\.br(\/r\/\?c=|\/(?=api\/)|\/)?/g, (_m, sub: string, resto: string = "") => {
    if (resto === "/r/?c=") return `${origem}/api/integracao/loja?rep=1&c=`;
    if (resto === "/" && sub !== "sistema") {
      const destino: Record<string, string> = { vendas: "/api/integracao/loja?rep=1", pedidos: "/api/integracao/loja", cadastro: "/cadastrar-loja", ondecomprar: "/vitrine", catalogo: "/api/integracao/loja" };
      // "/api/..." logo depois: mantém o caminho
      return origem + destino[sub];
    }
    return origem + resto;
  });
}

const SELO = `<style>
#selo-homolog{position:fixed;left:50%;top:0;transform:translateX(-50%);z-index:2147483647;pointer-events:none;background:#b45309;color:#fff;font:700 11px/1 Inter,Arial,sans-serif;letter-spacing:.12em;padding:4px 14px;border-radius:0 0 6px 6px;white-space:nowrap}
@media print{#selo-homolog{left:auto;right:1mm;top:0;transform:none;background:none;color:#000;font-size:7px;padding:0}}
</style><div id="selo-homolog">HOMOLOGAÇÃO · AMBIENTE DE TESTES</div>`;

// Medidor (só homologação, só com o cabeçalho x-perfil): conta idas ao banco e o tempo de cada uma.
function medirBanco(db: D1Database, reg: { sql: string; ms: number; n: number }[]): D1Database {
  const medir = async <T>(sql: string, n: number, f: () => Promise<T>) => { const t = Date.now(); try { return await f(); } finally { reg.push({ sql: sql.replace(/s+/g, " ").slice(0, 90), ms: Date.now() - t, n }); } };
  const envolver = (st: any, sql: string): any => ({
    _st: st, _sql: sql,
    bind: (...a: unknown[]) => envolver(st.bind(...a), sql),
    first: (...a: unknown[]) => medir(sql, 1, () => st.first(...a)),
    all: () => medir(sql, 1, () => st.all()),
    run: () => medir(sql, 1, () => st.run()),
    raw: (...a: unknown[]) => medir(sql, 1, () => st.raw(...a)),
  });
  return {
    prepare: (sql: string) => envolver(db.prepare(sql), sql),
    batch: (l: any[]) => medir("LOTE " + (l[0]?._sql || ""), l.length, () => db.batch(l.map((x) => x._st))),
    exec: (q: string) => db.exec(q),
  } as unknown as D1Database;
}

export const homologacao: MiddlewareHandler<any> = async (c, next) => {
  if (!ehHomologacao(c.env)) return next();
  const reg: { sql: string; ms: number; n: number }[] = [];
  const medindo = !!c.req.header("x-perfil");
  const t0 = Date.now();
  if (medindo) c.env = { ...c.env, DB: medirBanco(c.env.DB, reg) };
  await next();
  if (medindo) {
    const g: Record<string, { v: number; ms: number }> = {};
    for (const r of reg) { const x = (g[r.sql] ||= { v: 0, ms: 0 }); x.v++; x.ms += r.ms; }
    const top = Object.entries(g).sort((a, b) => b[1].ms - a[1].ms).slice(0, 12).map(([sql, x]) => [x.v, x.ms, sql]);
    const resumo = { total: Date.now() - t0, idas: reg.length, comandos: reg.reduce((a, r) => a + r.n, 0), banco: reg.reduce((a, r) => a + r.ms, 0), top };
    c.res.headers.set("x-perfil-r", encodeURIComponent(JSON.stringify(resumo)));
  }
  const res = c.res;
  const tipo = res.headers.get("content-type") || "";
  if (!/text\/html|javascript|application\/json/.test(tipo) || !res.body) return;
  const origem = new URL(c.req.url).origin;
  let texto = trocarEnderecos(await res.text(), origem);
  const h = new Headers(res.headers);
  h.delete("content-length");
  h.delete("content-encoding");
  h.delete("etag");
  h.set("Cache-Control", "no-store");
  if (tipo.includes("text/html")) {
    const i = texto.lastIndexOf("</body>");
    texto = i >= 0 ? texto.slice(0, i) + SELO + texto.slice(i) : texto + SELO;
    h.append("Content-Security-Policy", "connect-src 'self' data: blob:; form-action 'self'");
  }
  c.res = undefined; // sem isto o Hono devolve os cabeçalhos antigos por cima dos novos
  c.res = new Response(texto, { status: res.status, statusText: res.statusText, headers: h });
};
