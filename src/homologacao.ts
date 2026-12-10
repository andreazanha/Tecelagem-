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

export const homologacao: MiddlewareHandler<any> = async (c, next) => {
  if (!ehHomologacao(c.env)) return next();
  await next();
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
