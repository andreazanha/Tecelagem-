// PRODUÇÃO PARCIAL — ETAPA 1: livro de saldos (ver migração 0291). Tudo aqui é ATÔMICO (um único `batch` do D1) e
// IDEMPOTENTE (cada movimentação tem um id único). Não mexe em nenhuma tabela existente. Nada chama este módulo
// enquanto a chave "parcial_v2" estiver desligada (as etapas seguintes é que vão usar).
import type { Env } from "./index";

export interface Local { setor: string; situacao?: string }
export interface MovInput {
  id: string;                 // identificador único da movimentação (gerado na tela; repetir o mesmo id NÃO duplica)
  pedido_id: string;
  parte: string;
  chave: string;
  de: Local | null;           // null = entrada no livro
  para: Local;
  qtd: number;
  usuario_id?: string | null;
  usuario?: string | null;
  motivo?: string | null;
  origem?: string | null;
}
export type MovResultado =
  | { ok: true; duplicado: boolean }
  | { ok: false; erro: "qtd_invalida" | "id_invalido" | "mesmo_local" | "saldo_insuficiente" | "divergencia_aberta" | "id_reutilizado" | "falha"; msg: string };

const SIT_OK = ["normal", "retrabalho", "transito", "expedido", "cancelado", "revisado"];
const sit = (l: Local | null) => (l?.situacao || "normal");

export async function parcialV2Ativo(env: Env): Promise<boolean> {
  const r = await env.DB.prepare("SELECT valor FROM config WHERE chave='parcial_v2'").first<{ valor: string | null }>().catch(() => null);
  return r?.valor === "1";
}

export async function divergenciaAberta(env: Env, pedido_id: string, parte: string, chave: string): Promise<boolean> {
  return !!(await env.DB.prepare("SELECT 1 AS x FROM saldo_divergencia WHERE pedido_id=? AND parte=? AND chave=? AND resolvido_em IS NULL").bind(pedido_id, parte, chave).first());
}

// Move `qtd` peças de uma linha entre setores/situações (ou dá entrada, se `de` = null). Tudo ou nada.
export async function moverSaldo(env: Env, m: MovInput): Promise<MovResultado> {
  const id = String(m.id || "").trim();
  if (!id || id.length > 100) return { ok: false, erro: "id_invalido", msg: "Movimentação sem identificador válido." };
  const qtd = Number(m.qtd);
  if (!Number.isInteger(qtd) || qtd <= 0) return { ok: false, erro: "qtd_invalida", msg: "A quantidade precisa ser um número inteiro maior que zero." };
  if (m.de && m.de.setor === m.para.setor && sit(m.de) === sit(m.para)) return { ok: false, erro: "mesmo_local", msg: "Origem e destino são iguais." };
  if (![sit(m.de), sit(m.para)].every((s) => s === "normal" || SIT_OK.includes(s))) return { ok: false, erro: "falha", msg: "Situação desconhecida." };

  // Repetição do MESMO pedido de movimentação (clique duplo, nova tentativa, resposta perdida): devolve o resultado, não duplica.
  const ja = await env.DB.prepare("SELECT pedido_id, parte, chave, de_setor, de_situacao, para_setor, para_situacao, qtd FROM mov_producao WHERE id=?").bind(id)
    .first<{ pedido_id: string; parte: string; chave: string; de_setor: string | null; de_situacao: string | null; para_setor: string; para_situacao: string; qtd: number }>();
  if (ja) {
    const igual = ja.pedido_id === m.pedido_id && ja.parte === m.parte && ja.chave === m.chave && (ja.de_setor || null) === (m.de?.setor || null)
      && (ja.de_situacao || null) === (m.de ? sit(m.de) : null) && ja.para_setor === m.para.setor && ja.para_situacao === sit(m.para) && Number(ja.qtd) === qtd;
    return igual ? { ok: true, duplicado: true } : { ok: false, erro: "id_reutilizado", msg: "Este identificador já foi usado por outra movimentação." };
  }
  // Linha com divergência aberta: bloqueia (não agravar o que ninguém entendeu ainda).
  if (await divergenciaAberta(env, m.pedido_id, m.parte, m.chave)) return { ok: false, erro: "divergencia_aberta", msg: "Esta peça está com divergência de saldo aberta. Resolva a conferência antes de movimentar." };

  const stmts = instrucoesMover(env, { ...m, id, qtd });
  try {
    await env.DB.batch(stmts);
  } catch {
    // Saldo negativo (CHECK) ou id repetido ao mesmo tempo (outra tentativa venceu): o lote foi desfeito inteiro.
    const venceu = await env.DB.prepare("SELECT 1 AS x FROM mov_producao WHERE id=?").bind(id).first();
    if (venceu) return { ok: true, duplicado: true };
    return { ok: false, erro: "saldo_insuficiente", msg: "Não há saldo suficiente nesse setor para essa movimentação." };
  }
  const gravou = await env.DB.prepare("SELECT 1 AS x FROM mov_producao WHERE id=?").bind(id).first();
  if (!gravou) return { ok: false, erro: "saldo_insuficiente", msg: "Não há peças dessa linha nesse setor para movimentar." };
  return { ok: true, duplicado: false };
}

// Identificador curto e estável (64 bits+ de SHA-256) para movimentações cujo "id natural" seria longo demais.
export async function idCurto(prefixo: string, texto: string): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto));
  return prefixo + ":" + [...new Uint8Array(h)].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// O pedido/parte JÁ ESTÁ no livro? Então a rotina antiga NUNCA mais o movimenta — nem com a chave desligada.
// Chave desligada = CONGELAMENTO de emergência: as movimentações desses pedidos ficam bloqueadas (nada é movido pela rotina antiga,
// que geraria divergência). Voltar ao normal = religar a chave. As movimentações já gravadas são sempre preservadas.
export async function pedidoNoLivro(env: Env, pedido_id: string, parte: string): Promise<boolean> {
  return !!(await env.DB.prepare("SELECT 1 AS x FROM saldo_producao WHERE pedido_id=? AND parte=? LIMIT 1").bind(pedido_id, parte).first());
}

// Monta os COMANDOS (sem executar) de uma movimentação, para poderem entrar junto de outros numa MESMA operação atômica (batch).
// Origem: a base recusa saldo negativo (CHECK) e o lote inteiro desfaz. Cada passo seguinte só vale se o anterior gravou (changes() > 0).
export function instrucoesMover(env: Env, m: MovInput & { id: string; qtd: number }) {
  const { id, qtd } = m;
  const agora = "datetime('now')";
  const stmts = [];
  if (m.de) {
    // 1) tira da origem (a base recusa saldo negativo → o lote todo desfaz)
    stmts.push(env.DB.prepare(`UPDATE saldo_producao SET qtd = qtd - ?, atualizado_em = ${agora} WHERE pedido_id=? AND parte=? AND chave=? AND setor=? AND situacao=?`)
      .bind(qtd, m.pedido_id, m.parte, m.chave, m.de.setor, sit(m.de)));
    // 2) põe no destino — só se a origem existia (changes() > 0)
    stmts.push(env.DB.prepare(`INSERT INTO saldo_producao (pedido_id,parte,chave,setor,situacao,qtd) SELECT ?,?,?,?,?,? WHERE changes() > 0 ON CONFLICT(pedido_id,parte,chave,setor,situacao) DO UPDATE SET qtd = qtd + excluded.qtd, atualizado_em = ${agora}`)
      .bind(m.pedido_id, m.parte, m.chave, m.para.setor, sit(m.para), qtd));
    // 3) registra a movimentação — só se o destino foi gravado
    stmts.push(env.DB.prepare("INSERT INTO mov_producao (id,pedido_id,parte,chave,de_setor,de_situacao,para_setor,para_situacao,qtd,usuario_id,usuario,motivo,origem) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,? WHERE changes() > 0")
      .bind(id, m.pedido_id, m.parte, m.chave, m.de.setor, sit(m.de), m.para.setor, sit(m.para), qtd, m.usuario_id ?? null, m.usuario ?? null, m.motivo ?? null, m.origem ?? null));
  } else {
    stmts.push(env.DB.prepare(`INSERT INTO saldo_producao (pedido_id,parte,chave,setor,situacao,qtd) VALUES (?,?,?,?,?,?) ON CONFLICT(pedido_id,parte,chave,setor,situacao) DO UPDATE SET qtd = qtd + excluded.qtd, atualizado_em = ${agora}`)
      .bind(m.pedido_id, m.parte, m.chave, m.para.setor, sit(m.para), qtd));
    stmts.push(env.DB.prepare("INSERT INTO mov_producao (id,pedido_id,parte,chave,de_setor,de_situacao,para_setor,para_situacao,qtd,usuario_id,usuario,motivo,origem) VALUES (?,?,?,?,NULL,NULL,?,?,?,?,?,?,?)")
      .bind(id, m.pedido_id, m.parte, m.chave, m.para.setor, sit(m.para), qtd, m.usuario_id ?? null, m.usuario ?? null, m.motivo ?? null, m.origem ?? null));
  }
  return stmts;
}

export interface LinhaOriginal { parte: string; chave: string; qtd: number }
export interface ConferenciaLinha { parte: string; chave: string; esperado: number; localizado: number; diferenca: number }
export interface Conferencia { estado: "nao_migrado" | "ok" | "divergente"; linhas: ConferenciaLinha[]; divergencias: ConferenciaLinha[] }

// Compara, LINHA A LINHA, o que o pedido tem com a soma dos saldos (todos os setores e situações: normal, retrabalho,
// trânsito, expedido e cancelado formalmente registrado). Pedido sem nenhum saldo ainda não entrou no livro → "nao_migrado" (não é erro).
// Com `registrar`, grava as divergências (uma aberta por linha). NUNCA corrige nada.
export async function conferirSaldos(env: Env, pedido_id: string, originais: LinhaOriginal[], registrar = false): Promise<Conferencia> {
  const { results } = await env.DB.prepare("SELECT parte, chave, SUM(qtd) - COALESCE((SELECT SUM(m.qtd) FROM mov_producao m WHERE m.pedido_id=saldo_producao.pedido_id AND m.parte=saldo_producao.parte AND m.chave=saldo_producao.chave AND m.origem='pedido_alterado' AND m.para_situacao='cancelado'),0) AS q FROM saldo_producao WHERE pedido_id=? GROUP BY parte, chave").bind(pedido_id).all<{ parte: string; chave: string; q: number }>();
  const loc = new Map<string, number>();
  for (const r of results || []) loc.set(r.parte + "\u0001" + r.chave, Number(r.q) || 0);
  if (!loc.size) return { estado: "nao_migrado", linhas: [], divergencias: [] };
  const esp = new Map<string, LinhaOriginal>();
  for (const o of originais) {
    const k = o.parte + "\u0001" + o.chave;
    const a = esp.get(k);
    esp.set(k, a ? { ...a, qtd: a.qtd + (Number(o.qtd) || 0) } : { ...o, qtd: Number(o.qtd) || 0 });
  }
  const chaves = new Set([...esp.keys(), ...loc.keys()]);
  const linhas: ConferenciaLinha[] = [];
  for (const k of chaves) {
    const [parte, chave] = k.split("\u0001");
    const esperado = esp.get(k)?.qtd ?? 0;
    const localizado = loc.get(k) ?? 0;
    linhas.push({ parte, chave, esperado, localizado, diferenca: localizado - esperado });
  }
  const divergencias = linhas.filter((l) => l.diferenca !== 0);
  if (registrar) {
    for (const d of divergencias) {
      await env.DB.prepare("INSERT OR IGNORE INTO saldo_divergencia (pedido_id,parte,chave,esperado,localizado) VALUES (?,?,?,?,?)").bind(pedido_id, d.parte, d.chave, d.esperado, d.localizado).run();
    }
  }
  return { estado: divergencias.length ? "divergente" : "ok", linhas, divergencias };
}
