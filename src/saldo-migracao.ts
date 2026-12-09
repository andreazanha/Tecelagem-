// PRODUÇÃO PARCIAL — migração dos pedidos EM ANDAMENTO para o livro de saldos (etapa 2).
// `planejarMigracao` é SÓ LEITURA: calcula onde está cada linha (peça + cor + tamanho) hoje e confere com as
// fichas/cards existentes. Onde não dá para saber com segurança, NÃO inventa: registra a inconsistência para conferência manual.
// `executarMigracao` só roda com autorização do André; é IDEMPOTENTE (ids fixos + pedido já migrado é pulado) e REVERSÍVEL
// (`reverterMigracao`, enquanto ninguém usou o livro). Não altera nenhuma tabela de produção existente.
import type { Env } from "./index";
import { blocosDaParte } from "./routes/producao";
import { chaveLinha, localDaLinha } from "./parcial-linha";
import { moverSaldo } from "./saldo-producao";

const CADEIA = ["tecelagem", "passadoria", "corte", "costura", "revisao", "expedicao"];
export interface PlanoLinha { pedido_id: string; parte: string; chave: string; setor: string; qtd: number }
export interface Inconsistencia { pedido_id: string; parte: string; numero: string; motivo: string; detalhe: string }
export interface Plano {
  linhas: PlanoLinha[];
  inconsistencias: Inconsistencia[];
  pedidosAptos: { pedido_id: string; parte: string; numero: string; setor: string; pecas: number }[];
  ignorados: { pedido_id: string; parte: string; setor: string; motivo: string }[];
  jaMigrados: number;
}

export async function planejarMigracao(env: Env): Promise<Plano> {
  const plano: Plano = { linhas: [], inconsistencias: [], pedidosAptos: [], ignorados: [], jaMigrados: 0 };
  const { results: cards } = await env.DB.prepare(
    `SELECT pr.pedido_id, pr.parte, COALESCE(pr.setor,'tecelagem') AS setor, COALESCE(pr.pecas,0) AS pecas, p.numero_erp, p.codigo_pai,
            COALESCE(NULLIF(p.codigo_pai,''), p.numero_erp, substr(p.id,1,8)) AS numero
       FROM producao pr JOIN pedidos p ON p.id = pr.pedido_id ORDER BY p.created_at, pr.parte`
  ).all<{ pedido_id: string; parte: string; setor: string; pecas: number; numero_erp: string | null; codigo_pai: string | null; numero: string }>();

  for (const c of cards || []) {
    const base = c.parte.split("#")[0];
    if (!CADEIA.includes(c.setor)) { plano.ignorados.push({ pedido_id: c.pedido_id, parte: c.parte, setor: c.setor, motivo: "fora da cadeia de produção (estoque/entregue)" }); continue; }
    if (base === "unico" || base.startsWith("pronta-entrega")) { plano.ignorados.push({ pedido_id: c.pedido_id, parte: c.parte, setor: c.setor, motivo: "pronta-entrega/estoque (Etapa 10)" }); continue; }
    const ja = await env.DB.prepare("SELECT 1 AS x FROM saldo_producao WHERE pedido_id=? AND parte=? LIMIT 1").bind(c.pedido_id, c.parte).first();
    if (ja) { plano.jaMigrados++; continue; }
    const inc = (motivo: string, detalhe: string) => plano.inconsistencias.push({ pedido_id: c.pedido_id, parte: c.parte, numero: c.numero, motivo, detalhe });

    const linhas = (await blocosDaParte(env, c.pedido_id, c.parte, c))
      .flatMap((bl) => bl.sizes.map((s) => ({ chave: chaveLinha(bl.cor, bl.modelo, s.tipo, s.tamanho, s.tassel), cor: bl.cor, qtd: Number(s.qtd) || 0 })))
      .filter((l) => l.qtd > 0);
    if (!linhas.length) { inc("sem_linhas", "O pedido não tem linhas de produto para esta parte."); continue; }
    const totalLinhas = linhas.reduce((s, l) => s + l.qtd, 0);

    const temEnvios = !!(await env.DB.prepare("SELECT 1 AS x FROM producao_envios WHERE pedido_id=? AND parte=? LIMIT 1").bind(c.pedido_id, c.parte).first());
    const porSetor = new Map<string, number>();
    const localizadas: PlanoLinha[] = [];
    if (!temEnvios) {
      for (const l of linhas) localizadas.push({ pedido_id: c.pedido_id, parte: c.parte, chave: l.chave, setor: c.setor, qtd: l.qtd });
    } else {
      const { results: env_ } = await env.DB.prepare("SELECT rotulo, para_setor FROM producao_envios WHERE pedido_id=? AND parte=? AND rotulo IS NOT NULL ORDER BY em, id").bind(c.pedido_id, c.parte).all<{ rotulo: string; para_setor: string }>();
      const loc = new Map<string, string>();
      for (const e of env_ || []) loc.set(e.rotulo, e.para_setor);
      const iM = CADEIA.indexOf(c.setor);
      for (const [cor, s] of loc) if (CADEIA.indexOf(s) <= iM) loc.set(cor, c.setor);
      for (const l of linhas) localizadas.push({ pedido_id: c.pedido_id, parte: c.parte, chave: l.chave, setor: localDaLinha(loc, l.cor, l.chave, c.setor), qtd: l.qtd });
    }
    for (const l of localizadas) porSetor.set(l.setor, (porSetor.get(l.setor) || 0) + l.qtd);

    // Conferência com o que o sistema atual já registra (ficha por setor + lote em espera, ou o total do card).
    let esperado = new Map<string, number>();
    if (temEnvios) {
      const { results: ficha } = await env.DB.prepare("SELECT setor, pecas FROM producao_pecas WHERE pedido_id=? AND parte=? AND pecas>0").bind(c.pedido_id, c.parte).all<{ setor: string; pecas: number }>();
      for (const f of ficha || []) esperado.set(f.setor, (esperado.get(f.setor) || 0) + (Number(f.pecas) || 0));
      const { results: esp } = await env.DB.prepare("SELECT setor, pecas FROM producao_espera WHERE pedido_id=? AND parte=? AND pecas>0").bind(c.pedido_id, c.parte).all<{ setor: string; pecas: number }>();
      for (const e of esp || []) esperado.set(e.setor, (esperado.get(e.setor) || 0) + (Number(e.pecas) || 0));
    } else {
      esperado = new Map([[c.setor, Number(c.pecas) || 0]]);
    }
    const setores = new Set([...porSetor.keys(), ...esperado.keys()]);
    const difs = [...setores].filter((s) => (porSetor.get(s) || 0) !== (esperado.get(s) || 0))
      .map((s) => `${s}: linhas=${porSetor.get(s) || 0} × sistema=${esperado.get(s) || 0}`);
    if (difs.length) { inc("quantidade_nao_confere", `${difs.join("; ")} (total das linhas ${totalLinhas})`); continue; }

    plano.linhas.push(...localizadas);
    plano.pedidosAptos.push({ pedido_id: c.pedido_id, parte: c.parte, numero: c.numero, setor: c.setor, pecas: totalLinhas });
  }
  return plano;
}

// Grava as entradas no livro (id fixo por linha+setor → rodar de novo não duplica). Só com autorização.
async function idCurto(texto: string): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto));
  return "mig2:" + [...new Uint8Array(h)].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
}
export async function executarMigracao(env: Env, plano: Plano, usuario: string): Promise<{ gravadas: number; jaExistiam: number; falhas: string[] }> {
  let gravadas = 0, jaExistiam = 0; const falhas: string[] = [];
  for (const l of plano.linhas) {
    const r = await moverSaldo(env, { id: await idCurto(`${l.pedido_id}|${l.parte}|${l.chave}|${l.setor}`), pedido_id: l.pedido_id, parte: l.parte, chave: l.chave, de: null, para: { setor: l.setor }, qtd: l.qtd, usuario, motivo: "Migração para o livro de saldos", origem: "migracao_v2" });
    if (!r.ok) falhas.push(`${l.pedido_id}/${l.parte}/${l.chave}: ${r.msg}`);
    else if (r.duplicado) jaExistiam++; else gravadas++;
  }
  return { gravadas, jaExistiam, falhas };
}

// Desfaz a migração (só as linhas da migração) — recusa se alguém já movimentou o livro depois (aí seria perder operação real).
export async function reverterMigracao(env: Env): Promise<{ ok: boolean; removidas?: number; motivo?: string }> {
  const outras = await env.DB.prepare("SELECT COUNT(*) AS n FROM mov_producao WHERE COALESCE(origem,'') <> 'migracao_v2'").first<{ n: number }>();
  if (Number(outras?.n) > 0) return { ok: false, motivo: "Já existem movimentações feitas depois da migração. Reverter apagaria operações reais — desligue a chave em vez disso." };
  const antes = await env.DB.prepare("SELECT COUNT(*) AS n FROM mov_producao WHERE origem='migracao_v2'").first<{ n: number }>();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM saldo_producao WHERE (pedido_id, parte, chave) IN (SELECT pedido_id, parte, chave FROM mov_producao WHERE origem='migracao_v2')"),
    env.DB.prepare("DELETE FROM mov_producao WHERE origem='migracao_v2'"),
  ]);
  return { ok: true, removidas: Number(antes?.n) || 0 };
}
