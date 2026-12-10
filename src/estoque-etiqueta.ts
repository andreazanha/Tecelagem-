// SAÍDA DO ESTOQUE PELA ETIQUETA (regra do André): quem separa só consegue dar saída com a etiqueta de estoque do
// MESMO produto, cor e tamanho (qualquer uma delas). Cada etiqueta sai uma vez só. Kit montado nunca é desmanchado:
// na Expedição bipam-se as peças dele; a peça avulsa leva a MESMA etiqueta da entrada até a expedição.
// Nada aqui escreve no Syntech.
import type { Env } from "./index";
import { consumoDosKits } from "./loja-estoque";
import { numeroEtiqueta, codigoEtiqueta } from "./reposicao-etiquetas";

export const CHAVE_EXIGIR = "separacao_exige_etiqueta";
export async function exigeEtiqueta(env: Env): Promise<boolean> {
  const r = await env.DB.prepare("SELECT valor FROM config WHERE chave=?").bind(CHAVE_EXIGIR).first<{ valor: string | null }>().catch(() => null);
  return String(r?.valor || "") === "1";
}
export async function gravarExigeEtiqueta(env: Env, ligado: boolean) {
  await env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES (?,?,datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')")
    .bind(CHAVE_EXIGIR, ligado ? "1" : "0").run();
}

const texto = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
const digitos = (s: unknown) => String(s ?? "").replace(/\(.*?\)/g, "").replace(/\D/g, "");
const sigla = (ref: unknown) => String(ref ?? "").trim().toUpperCase();
export const ehKtEd = (ref: unknown) => /^(KT|ED)/.test(sigla(ref));
// almofada de Edição Limitada sai pela CAPA (mesma peça física), como na reserva de estoque
const refFisica = (ref: unknown) => { const r = sigla(ref); return /^ED\d/.test(r) && r.endsWith("A") ? r.slice(0, -1) + "C" : r; };

type Kits = Awaited<ReturnType<typeof consumoDosKits>>;
const chaveKit = (kits: Kits, ref: unknown) => {
  const alvo = sigla(ref);
  for (const [k, comps] of kits) if (sigla(k) === alvo) return comps.map((c) => `${sigla(c.ref)}|${texto(c.tam)}|${c.qtd}`).sort().join(";");
  return "";
};
export const temReceita = (kits: Kits, ref: unknown) => !!chaveKit(kits, ref);

export type Unidade = { codigo: string; pedido_id: string; produto: string; ref: string | null; cor: string | null; tamanho: string; tipo: string; nivel: string; grupo: number | null; etiqueta: number | null; separado_em: string | null; bipado_em: string | null };
type Rotulo = { numero: number; sku: string; cor: string; tamanho: string; tipo: string; modelo: string; substituta: number; entrou: number };

/** Esta unidade sai do estoque (e por isso precisa da etiqueta quando a exigência está ligada)? */
export function saiDoEstoque(kits: Kits, u: { nivel: string; grupo: number | null; ref: string | null }, numeroPedido: string | null): boolean {
  if (u.nivel === "kit") return temReceita(kits, u.ref);
  // peça avulsa: pedidos do catálogo (C…). Pedido que nasce no Syntech traz o kit desmanchado em peças: segue como antes.
  return u.grupo == null && ehKtEd(u.ref) && /^C\d/.test(String(numeroPedido || ""));
}

const LER = `SELECT e.numero, e.sku, e.cor, e.tamanho, e.tipo, e.modelo, e.substituta,
   CASE WHEN EXISTS (SELECT 1 FROM reposicao_etiqueta_uso u JOIN pedidos p ON p.id=u.pedido_id AND COALESCE(p.status,'')<>'excluido' WHERE u.numero=e.numero) THEN 1 ELSE 0 END AS entrou
   FROM reposicao_etiquetas e`;
const lerRotulo = (env: Env, n: number) => env.DB.prepare(LER + " WHERE e.numero=?").bind(n).first<Rotulo>();

const SAIDAS = "SELECT pc.etiqueta AS numero, pc.pedido_id, p.numero_erp FROM peca_codigo pc JOIN pedidos p ON p.id=pc.pedido_id AND COALESCE(p.status,'')<>'excluido' WHERE pc.etiqueta IS NOT NULL";

// Mesmo "monte" no estoque: mesmo tipo, cor e produto (kit: mesmas peças; avulsa: mesmo código e tamanho).
const monte = (kits: Kits, r: { sku: string; cor: string; tamanho: string; tipo: string }) =>
  r.tipo === "kit" ? `kit|${chaveKit(kits, r.sku) || sigla(r.sku)}|${texto(r.cor)}` : `avulso|${refFisica(r.sku)}|${texto(r.tamanho)}|${texto(r.cor)}`;

/** Quantas deram entrada e quantas já saíram no monte desta etiqueta (substituta não conta como entrada). */
export async function saldoDoMonte(env: Env, kits: Kits, r: { sku: string; cor: string; tamanho: string; tipo: string }) {
  const alvo = monte(kits, r);
  const todos = ((await env.DB.prepare(LER + " WHERE e.tipo=? AND lower(e.cor)=lower(?)").bind(r.tipo, r.cor).all<Rotulo>()).results || []).filter((x) => monte(kits, x) === alvo);
  const nums = new Set(todos.map((x) => x.numero));
  const sairam = ((await env.DB.prepare(SAIDAS).all<{ numero: number }>()).results || []).filter((s) => nums.has(Number(s.numero))).length;
  return { entradas: todos.filter((x) => x.entrou && !x.substituta).length, saidas: sairam };
}

async function medidaDoCodigo(env: Env, ref: string, codigo: string): Promise<string> {
  const p = await env.DB.prepare("SELECT tamanhos FROM erp_produtos WHERE upper(ref)=upper(?) LIMIT 1").bind(ref).first<{ tamanhos: string | null }>();
  try { const t = (JSON.parse(p?.tamanhos || "[]") as { tamanho?: string; medida?: string }[]).find((x) => texto(x.tamanho) === texto(codigo)); return String(t?.medida || codigo); } catch { return codigo; }
}

/** A etiqueta serve para esta unidade? Mesmo produto (ou as mesmas peças), mesma cor e mesmo tamanho. */
async function serve(env: Env, kits: Kits, r: Rotulo, u: Unidade): Promise<boolean> {
  if (texto(r.cor) !== texto(u.cor)) return false;
  const eKit = u.nivel === "kit";
  if (eKit !== (r.tipo === "kit")) return false;
  if (eKit) { const a = chaveKit(kits, r.sku), b = chaveKit(kits, u.ref); return a ? a === b : sigla(r.sku) === sigla(u.ref); }
  if (refFisica(r.sku) !== refFisica(u.ref)) return false;
  const pedido = digitos(u.tamanho);
  if (!pedido || !r.tamanho) return true;
  return pedido === digitos(await medidaDoCodigo(env, r.sku, r.tamanho)) || pedido === digitos(r.tamanho);
}

const descreve = (r: { modelo: string; sku: string; cor: string; tamanho: string; tipo: string }) =>
  `${r.modelo || r.sku} · ${r.cor.toUpperCase()}${r.tipo === "avulso" && r.tamanho ? " · " + r.tamanho : ""}`;

export type Resultado = { status: "ok" | "ja_bipada" | "aviso" | "erro"; dica?: string; peca?: Unidade };
const erro = (dica: string): Resultado => ({ status: "erro", dica });

/** Bipagem de uma etiqueta de estoque (BT…) na Separação ou na Expedição de um pedido. */
export async function biparEtiqueta(env: Env, pedidoId: string, numero: number, fase: "separacao" | "expedicao", quem: string | null, origem?: string | null): Promise<Resultado> {
  const r = await lerRotulo(env, numero);
  const cod = codigoEtiqueta(numero);
  if (!r) return erro(`Etiqueta ${cod} não encontrada.`);
  const un = ((await env.DB.prepare("SELECT codigo, pedido_id, produto, ref, cor, tamanho, tipo, nivel, grupo, etiqueta, origem, separado_em, bipado_em FROM peca_codigo WHERE pedido_id=? ORDER BY seq").bind(pedidoId).all<Unidade>()).results || []);
  const ligada = un.find((u) => Number(u.etiqueta) === numero);
  // explosão: a etiqueta já pertence a OUTRO pedido original → não confirma
  const deOutro = (u: unknown) => (origem && (u as { origem?: string | null }).origem && String((u as { origem?: string | null }).origem) !== origem ? String((u as { origem?: string | null }).origem) : "");
  if (ligada && deOutro(ligada)) return erro(`ATENÇÃO: a etiqueta ${cod} é do pedido ${deOutro(ligada)}, não do ${origem}. Não foi confirmada.`);

  if (fase === "expedicao") {
    if (!ligada) {
      if (r.tipo === "kit") return erro("Essa é a etiqueta do KIT. Na expedição, bipe as etiquetas das peças.");
      return erro(`A etiqueta ${cod} não é a que foi separada para este pedido. Bipe exatamente a mesma da separação.`);
    }
    if (ligada.nivel === "kit") return erro("Essa é a etiqueta do KIT. Na expedição, bipe as etiquetas das peças.");
    if (ligada.bipado_em) return { status: "ja_bipada", peca: ligada };
    const m = await env.DB.prepare("UPDATE peca_codigo SET bipado_em=datetime('now'), bipado_por=? WHERE codigo=? AND bipado_em IS NULL").bind(quem, ligada.codigo).run();
    if (!Number(m.meta?.changes)) return { status: "ja_bipada", peca: ligada }; // outra bipagem chegou primeiro
    return { status: "ok", peca: ligada };
  }

  if (ligada) return { status: "ja_bipada", peca: ligada };
  const fora = await env.DB.prepare(SAIDAS + " AND pc.etiqueta=? LIMIT 1").bind(numero).first<{ numero_erp: string | null }>();
  if (fora) return erro(`A etiqueta ${cod} já saiu no pedido ${fora.numero_erp || "?"}.`);
  if (!r.entrou && !r.substituta) return erro(`A etiqueta ${cod} ainda não deu entrada no estoque.`);
  const bloqueada = await env.DB.prepare("SELECT tipo FROM estoque_pendencia WHERE etiqueta=? AND conferido_em IS NULL LIMIT 1").bind(numero).first<{ tipo: string }>().catch(() => null);
  if (bloqueada) return erro(bloqueada.tipo === "defeito" ? `A etiqueta ${cod} é de uma peça marcada com DEFEITO. Separe outra.` : `A etiqueta ${cod} está esperando a conferência de devolução ao estoque.`);
  const kits = await consumoDosKits(env);
  const livres = un.filter((u) => !u.separado_em && (u.nivel === "kit" || u.grupo == null) && !deOutro(u));
  let alvo: Unidade | undefined;
  for (const u of livres) if (await serve(env, kits, r, u)) { alvo = u; break; }
  if (!alvo) {
    for (const u of un) if (u.separado_em && (await serve(env, kits, r, u))) return erro(`Já foi separado tudo de ${descreve(r)} neste pedido.`);
    return erro(`Etiqueta errada: ${descreve(r)} não está neste pedido. Confira produto, cor e tamanho.`);
  }
  const s = await saldoDoMonte(env, kits, r);
  if (s.saidas >= s.entradas) return erro(`Não há entrada sobrando de ${descreve(r)}: entraram ${s.entradas} e saíram ${s.saidas}.`);
  try {
    const res = await env.DB.batch([
      // pedido excluído não segura etiqueta
      env.DB.prepare("UPDATE peca_codigo SET etiqueta=NULL WHERE etiqueta=? AND pedido_id IN (SELECT id FROM pedidos WHERE COALESCE(status,'')='excluido')").bind(numero),
      env.DB.prepare("UPDATE peca_codigo SET separado_em=datetime('now'), separado_por=?, etiqueta=? WHERE codigo=? AND separado_em IS NULL").bind(quem, numero, alvo.codigo),
    ]);
    if (!Number(res[1]?.meta?.changes)) return erro("Esse item acabou de ser separado por outra pessoa. Bipe de novo.");
  } catch { return erro(`A etiqueta ${cod} acabou de sair em outro pedido.`); }
  return { status: "ok", peca: { ...alvo, etiqueta: numero } };
}

/** ETIQUETA SUBSTITUTA de uma peça avulsa já separada (a etiqueta descolou): novo número na mesma unidade. */
export async function substituirNaUnidade(env: Env, pedidoId: string, codigo: string, usuarioId: string): Promise<{ ok: boolean; msg?: string; etiqueta?: { codigo: string; modelo: string; cor: string; tamanho: string } }> {
  const u = await env.DB.prepare("SELECT etiqueta, bipado_em FROM peca_codigo WHERE pedido_id=? AND codigo=?").bind(pedidoId, codigo).first<{ etiqueta: number | null; bipado_em: string | null }>();
  const antiga = u?.etiqueta ? await lerRotulo(env, Number(u.etiqueta)) : null;
  if (!antiga) return { ok: false, msg: "Esta peça não tem etiqueta de estoque para substituir." };
  const nova = await env.DB.prepare("INSERT INTO reposicao_etiquetas (sku, cor, tamanho, tipo, modelo, criada_por, substituta) VALUES (?,?,?,?,?,?,1) RETURNING numero")
    .bind(antiga.sku, antiga.cor, antiga.tamanho, antiga.tipo, antiga.modelo, usuarioId).first<{ numero: number }>();
  await env.DB.prepare("UPDATE peca_codigo SET etiqueta=? WHERE pedido_id=? AND codigo=?").bind(Number(nova!.numero), pedidoId, codigo).run();
  return { ok: true, etiqueta: { codigo: codigoEtiqueta(Number(nova!.numero)), modelo: antiga.modelo, cor: antiga.cor, tamanho: antiga.tamanho } };
}

export { numeroEtiqueta };
