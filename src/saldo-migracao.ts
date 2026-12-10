// PRODUÇÃO PARCIAL — migração dos pedidos EM ANDAMENTO para o livro de saldos (etapa 2).
// `planejarMigracao` é SÓ LEITURA: calcula onde está cada linha (peça + cor + tamanho) hoje e confere com as
// fichas/cards existentes. Onde não dá para saber com segurança, NÃO inventa: registra a inconsistência para conferência manual.
// `executarMigracao` só roda com autorização do André; é IDEMPOTENTE (ids fixos + pedido já migrado é pulado) e REVERSÍVEL
// (`reverterMigracao`, enquanto ninguém usou o livro). Não altera nenhuma tabela de produção existente.
import type { Env } from "./index";
import { blocosDaParte } from "./routes/producao";
import { chaveLinha, localDaLinha } from "./parcial-linha";
import { moverSaldo, idCurto } from "./saldo-producao";

const CADEIA = ["tecelagem", "passadoria", "corte", "costura", "revisao", "expedicao"];
export interface PlanoLinha { pedido_id: string; parte: string; chave: string; setor: string; qtd: number }
export interface Inconsistencia { pedido_id: string; parte: string; numero: string; motivo: string; detalhe: string }
export interface Plano {
  linhas: PlanoLinha[];
  inconsistencias: Inconsistencia[];
  pedidosAptos: { pedido_id: string; parte: string; numero: string; setor: string; pecas: number }[];
  ignorados: { pedido_id: string; parte: string; setor: string; motivo: string }[];
  lotes: LotePlano[];
  jaMigrados: number;
}
// Peças que já estão na costureira: o envio é ligado ao romaneio que JÁ EXISTE (nada de romaneio ou pagamento novo).
export interface LotePlano { pedido_id: string; parte: string; romaneio_id: string; costureira: string; total: number; linhas: { chave: string; qtd: number }[] }

export async function planejarMigracao(env: Env): Promise<Plano> {
  const plano: Plano = { linhas: [], inconsistencias: [], pedidosAptos: [], ignorados: [], lotes: [], jaMigrados: 0 };
  const { results: cards } = await env.DB.prepare(
    `SELECT pr.pedido_id, pr.parte, COALESCE(pr.setor,'tecelagem') AS setor, COALESCE(pr.pecas,0) AS pecas, p.numero_erp, p.codigo_pai, COALESCE(p.reposicao,0) AS reposicao,
            COALESCE(NULLIF(p.codigo_pai,''), p.numero_erp, substr(p.id,1,8)) AS numero
       FROM producao pr JOIN pedidos p ON p.id = pr.pedido_id ORDER BY p.created_at, pr.parte`
  ).all<{ pedido_id: string; parte: string; setor: string; pecas: number; numero_erp: string | null; codigo_pai: string | null; numero: string; reposicao: number }>();

  for (const c of cards || []) {
    const base = c.parte.split("#")[0];
    if (!CADEIA.includes(c.setor)) { plano.ignorados.push({ pedido_id: c.pedido_id, parte: c.parte, setor: c.setor, motivo: "fora da cadeia de produção (estoque/entregue)" }); continue; }
    if (base === "unico" || base.startsWith("pronta-entrega")) { plano.ignorados.push({ pedido_id: c.pedido_id, parte: c.parte, setor: c.setor, motivo: "pronta-entrega/estoque (Etapa 10)" }); continue; }
    if (Number(c.reposicao)) { plano.ignorados.push({ pedido_id: c.pedido_id, parte: c.parte, setor: c.setor, motivo: "reposição de estoque (Etapa 10)" }); continue; }
    if (String(c.codigo_pai || "").trim() || String(c.numero_erp || "").includes(",") || c.parte.includes("#")) { plano.ignorados.push({ pedido_id: c.pedido_id, parte: c.parte, setor: c.setor, motivo: "explosão / pedido consolidado (Etapa 9)" }); continue; }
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

    const naCostura = localizadas.filter((l) => l.setor === "costura");
    if (naCostura.length) {
      const total = naCostura.reduce((a, l) => a + l.qtd, 0);
      const { results: roms } = await env.DB.prepare("SELECT pedido_id AS id, costureira, total_pecas, COALESCE(retornou,0) AS retornou FROM romaneios_costura WHERE (pedido_id=?1 OR substr(pedido_id,1,length(?1)+1)=?1||'~') AND COALESCE(excluido,0)=0").bind(c.pedido_id).all<{ id: string; costureira: string | null; total_pecas: number; retornou: number }>();
      const r = (roms || []).length === 1 ? roms![0] : null;
      const motivo = !(roms || []).length ? "não há romaneio emitido" : !r ? "há mais de um romaneio"
        : r.retornou ? "o romaneio já está marcado como retornado, mas as peças ainda constam na Costura"
        : Number(r.total_pecas) !== total ? `o romaneio tem ${r.total_pecas} peça(s) e o sistema tem ${total} na Costura`
        : !String(r.costureira || "").trim() ? "o romaneio não diz qual é a costureira"
        : plano.lotes.some((x) => x.romaneio_id === r.id) ? "o mesmo romaneio serve a duas partes do pedido" : "";
      if (motivo || !r) { inc("costura_conferir_manual", `${total} peça(s) na Costura: ${motivo}.`); continue; }
      plano.lotes.push({ pedido_id: c.pedido_id, parte: c.parte, romaneio_id: r.id, costureira: String(r.costureira), total, linhas: naCostura.map((l) => ({ chave: l.chave, qtd: l.qtd })) });
    }
    plano.linhas.push(...localizadas);
    plano.pedidosAptos.push({ pedido_id: c.pedido_id, parte: c.parte, numero: c.numero, setor: c.setor, pecas: totalLinhas });
  }
  const ruins = new Set(plano.inconsistencias.map((i) => i.pedido_id));
  for (const a of plano.pedidosAptos.filter((x) => ruins.has(x.pedido_id))) plano.ignorados.push({ pedido_id: a.pedido_id, parte: a.parte, setor: a.setor, motivo: "outra parte do mesmo pedido precisa de conferência: o pedido não entra pela metade" });
  plano.pedidosAptos = plano.pedidosAptos.filter((x) => !ruins.has(x.pedido_id));
  plano.linhas = plano.linhas.filter((x) => !ruins.has(x.pedido_id));
  plano.lotes = plano.lotes.filter((x) => !ruins.has(x.pedido_id));
  return plano;
}

// Grava as entradas no livro (id fixo por linha+setor → rodar de novo não duplica). Só com autorização.
export async function executarMigracao(env: Env, plano: Plano, usuario: string): Promise<{ gravadas: number; jaExistiam: number; falhas: string[] }> {
  let gravadas = 0, jaExistiam = 0; const falhas: string[] = [];
  for (const l of plano.linhas) {
    const r = await moverSaldo(env, { id: await idCurto("mig2", `${l.pedido_id}|${l.parte}|${l.chave}|${l.setor}`), pedido_id: l.pedido_id, parte: l.parte, chave: l.chave, de: null, para: { setor: l.setor }, qtd: l.qtd, usuario, motivo: "Migração para o livro de saldos", origem: "migracao_v2" });
    if (!r.ok) falhas.push(`${l.pedido_id}/${l.parte}/${l.chave}: ${r.msg}`);
    else if (r.duplicado) jaExistiam++; else gravadas++;
  }
  for (const t of plano.lotes) {
    const id = await idCurto("mig2lote", `${t.pedido_id}|${t.parte}|${t.romaneio_id}`);
    await env.DB.batch([
      env.DB.prepare("INSERT OR IGNORE INTO costura_lote (id,pedido_id,parte,costureira,romaneio_id,total_pecas,criado_por) VALUES (?,?,?,?,?,?,'migracao_v2')").bind(id, t.pedido_id, t.parte, t.costureira, t.romaneio_id, t.total),
      ...t.linhas.map((l) => env.DB.prepare("INSERT OR IGNORE INTO costura_lote_linha (lote_id,chave,qtd) VALUES (?,?,?)").bind(id, l.chave, l.qtd)),
    ]);
  }
  return { gravadas, jaExistiam, falhas };
}

// Desfaz a migração (só as linhas da migração) — recusa se alguém já movimentou o livro depois (aí seria perder operação real).
export async function reverterMigracao(env: Env): Promise<{ ok: boolean; removidas?: number; motivo?: string }> {
  const outras = await env.DB.prepare("SELECT COUNT(*) AS n FROM mov_producao WHERE COALESCE(origem,'') <> 'migracao_v2'").first<{ n: number }>();
  if (Number(outras?.n) > 0) return { ok: false, motivo: "Já existem movimentações feitas depois da migração. Reverter apagaria operações reais — desligue a chave em vez disso." };
  const antes = await env.DB.prepare("SELECT COUNT(*) AS n FROM mov_producao WHERE origem='migracao_v2'").first<{ n: number }>();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM costura_lote_linha WHERE lote_id IN (SELECT id FROM costura_lote WHERE criado_por='migracao_v2')"),
    env.DB.prepare("DELETE FROM costura_lote WHERE criado_por='migracao_v2'"),
    env.DB.prepare("DELETE FROM saldo_producao WHERE (pedido_id, parte, chave) IN (SELECT pedido_id, parte, chave FROM mov_producao WHERE origem='migracao_v2')"),
    env.DB.prepare("DELETE FROM mov_producao WHERE origem='migracao_v2'"),
  ]);
  return { ok: true, removidas: Number(antes?.n) || 0 };
}
