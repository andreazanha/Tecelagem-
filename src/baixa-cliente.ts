// CLIENTE DE BAIXA DE ESTOQUE (regra do André): o pedido feito no catálogo para esse cliente interno existe só para tirar peça do
// estoque. Ele vai ao Syntech SEM gerar título (mesma condição já usada na reposição), NÃO volta para a conferência/produção/
// separação, não conta como venda nem comissão, e a peça fica segurada até ser faturada (ou cancelada) no Syntech.
// O cliente é reconhecido pelo documento guardado em config.baixa_cliente_doc. Sem documento configurado, nada muda.
import type { Env } from "./index";

const soDigitos = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const normal = (v: unknown) => String(v ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toUpperCase();
const SQL_DIGITOS = "REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cliente_cnpj,''),'.',''),'/',''),'-',''),' ','')";

async function ler(env: Env, chave: string): Promise<string> {
  const r = await env.DB.prepare("SELECT valor FROM config WHERE chave=?").bind(chave).first<{ valor: string | null }>().catch(() => null);
  return String(r?.valor ?? "").trim();
}
async function documento(env: Env): Promise<string> {
  const d = soDigitos(await ler(env, "baixa_cliente_doc"));
  return d.length >= 11 ? d : "";
}

export async function ehDocDeBaixa(env: Env, cnpj: unknown): Promise<boolean> {
  const d = await documento(env);
  return !!d && soDigitos(cnpj) === d;
}

// Pedido que chega do Syntech sem documento (a ponte manda só o nome): compara o nome do cliente interno.
export async function ehNomeDeBaixa(env: Env, nome: unknown): Promise<boolean> {
  if (!(await documento(env))) return false;
  return normal(nome) === normal((await ler(env, "baixa_cliente_nome")) || "AJUSTE DE ESTOQUE");
}

// Marca os pedidos de catálogo desse cliente como "não é venda" (reposicao=1): os relatórios já ignoram, e a ponte envia sem título.
export async function marcarPedidosDeBaixa(env: Env): Promise<void> {
  const d = await documento(env);
  if (!d) return;
  await env.DB.prepare(`UPDATE pedidos SET reposicao=1 WHERE canal='loja_b2b' AND COALESCE(reposicao,0)=0 AND ${SQL_DIGITOS}=?`)
    .bind(d).run().catch(() => {});
}
