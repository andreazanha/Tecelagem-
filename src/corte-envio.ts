// CORTE → COSTURA (correção C1014, dez/2026): o que está de fato disponível no Corte, somando TODAS as partes do pedido,
// e os comandos que tiram essas peças do Corte. Quem chama grava o romaneio e estes comandos no MESMO batch (tudo ou nada).
import type { Env } from "./index";
import { blocosDaParte, localDasCores, temEnvios } from "./routes/producao";
import { chaveLinha, localDaLinha, nomeDoRotulo } from "./parcial-linha";

const CHAIN = ["tecelagem", "passadoria", "corte", "costura", "revisao", "expedicao"];

export interface LinhaCorte {
  parte: string; chave: string; cor: string; modelo: string; tipo: string; tamanho: string;
  qtd: number;        // quantidade da linha no pedido
  disponivel: number; // cortada, no Corte, ainda sem romaneio
  onde: string;       // setor onde a linha está (para a tela)
  nome: string;
  cod?: string;       // código real do produto (só exibição: a chave da linha não muda)
  rot?: string;       // tipo pela letra do código
  conferir?: string;
}
interface Ficha { setor: string; pecas: number; status: string; iniciado_em: string | null; finalizado_em: string | null; pausado_em: string | null; pausa_seg: number; operador: string | null }
interface ParteCorte {
  parte: string; mestre: Ficha & { bloqueado: number }; ficha: Ficha[]; temFicha: boolean; espera: number;
  cortadas: number; // peças já cortadas que ainda estão no Corte
  linhas: LinhaCorte[];
}
export interface SituacaoCorte {
  partes: ParteCorte[];
  linhas: LinhaCorte[];
  disponivel: number; // total que pode ir para a Costura agora
  total: number;      // peças de costura do pedido
  fora: number;       // peças que já passaram do Corte
}

export async function situacaoNoCorte(env: Env, pedido_id: string): Promise<SituacaoCorte> {
  const { results: mestres } = await env.DB.prepare(
    "SELECT parte, COALESCE(setor,'tecelagem') AS setor, COALESCE(status,'aguardando') AS status, COALESCE(pecas,0) AS pecas, iniciado_em, finalizado_em, pausado_em, COALESCE(pausa_seg,0) AS pausa_seg, operador, COALESCE(bloqueado,0) AS bloqueado FROM producao WHERE pedido_id=? AND parte NOT LIKE 'pronta-entrega%' ORDER BY parte"
  ).bind(pedido_id).all<Ficha & { parte: string; bloqueado: number }>();
  const info = await env.DB.prepare("SELECT numero_erp, codigo_pai FROM pedidos WHERE id=?").bind(pedido_id).first<{ numero_erp: string | null; codigo_pai: string | null }>();
  const { results: ja } = await env.DB.prepare("SELECT parte, chave, SUM(qtd) AS q FROM romaneio_linhas WHERE pedido_id=? GROUP BY parte, chave").bind(pedido_id).all<{ parte: string; chave: string; q: number }>();
  const enviado = new Map((ja || []).map((x) => [x.parte + "|" + x.chave, Number(x.q) || 0]));

  const partes: ParteCorte[] = [];
  let total = 0, fora = 0;
  for (const m of mestres || []) {
    const temFicha = await temEnvios(env, pedido_id, m.parte);
    const ficha = temFicha
      ? (await env.DB.prepare("SELECT setor, pecas, status, iniciado_em, finalizado_em, pausado_em, COALESCE(pausa_seg,0) AS pausa_seg, operador FROM producao_pecas WHERE pedido_id=? AND parte=? AND pecas>0").bind(pedido_id, m.parte).all<Ficha>()).results || []
      : [{ ...m }];
    const espera = Number((await env.DB.prepare("SELECT COALESCE(SUM(pecas),0) AS t FROM producao_espera WHERE pedido_id=? AND parte=? AND setor='corte'").bind(pedido_id, m.parte).first<{ t: number }>())?.t) || 0;
    const noCorte = ficha.find((f) => f.setor === "corte");
    const cortadas = noCorte && noCorte.status === "pronto" ? Number(noCorte.pecas) || 0 : 0;

    const loc = temFicha ? await localDasCores(env, pedido_id, m.parte, m.setor) : new Map<string, string>();
    // Lote que ainda espera ser cortado: fica de fora do que está disponível.
    const esperando = new Set<string>();
    let feitas = new Set<string>();
    if (espera > 0) {
      const { results: e } = await env.DB.prepare("SELECT rotulo, espera FROM producao_envios WHERE pedido_id=? AND parte=? AND para_setor='corte' AND rotulo IS NOT NULL").bind(pedido_id, m.parte).all<{ rotulo: string; espera: number }>();
      for (const x of e || []) if (Number(x.espera) === 1) esperando.add(x.rotulo);
      if (!esperando.size) feitas = new Set((e || []).filter((x) => Number(x.espera) !== 1).map((x) => x.rotulo));
    }
    const blocos = await blocosDaParte(env, pedido_id, m.parte, info || {});
    const daParte = blocos.flatMap((bl) => bl.sizes.map((s) => ({ bl, s, chave: chaveLinha(bl.cor, bl.modelo, s.tipo, s.tamanho, s.tassel) })));
    const qtdParte = daParte.reduce((t, x) => t + (Number(x.s.qtd) || 0), 0);
    total += qtdParte;
    fora += ficha.filter((f) => CHAIN.indexOf(f.setor) > CHAIN.indexOf("corte") || CHAIN.indexOf(f.setor) < 0).reduce((t, f) => t + (Number(f.pecas) || 0), 0);
    // Voltou tudo para o Corte (ou nunca saiu): o histórico de envios não desconta nada.
    const tudoAqui = !!noCorte && Number(noCorte.pecas) + espera >= qtdParte;

    const linhas: LinhaCorte[] = daParte.map(({ bl, s, chave }) => {
      const qtd = Number(s.qtd) || 0;
      // Tudo de volta no Corte (ex.: devolvido pela costura): o registro antigo de envio não vale mais.
      const onde = tudoAqui ? "corte" : temFicha ? localDaLinha(loc, bl.cor, chave, m.setor) : m.setor;
      const emEspera = espera > 0 && (esperando.has(chave) || esperando.has(bl.cor) || (feitas.size > 0 && !feitas.has(chave) && !feitas.has(bl.cor)));
      const saiu = tudoAqui ? 0 : Math.min(qtd, enviado.get(m.parte + "|" + chave) || 0);
      const disponivel = onde === "corte" && cortadas > 0 && !emEspera ? qtd - saiu : 0;
      return {
        parte: m.parte, chave, cor: bl.cor, modelo: bl.modelo, tipo: s.tipo, tamanho: s.tamanho, qtd, disponivel, cod: s.cod, rot: s.rot, conferir: s.conferir,
        onde: saiu >= qtd && qtd > 0 && onde === "corte" ? "costura" : onde, nome: nomeDoRotulo(chave),
      };
    });
    partes.push({ parte: m.parte, mestre: m, ficha, temFicha, espera, cortadas, linhas });
  }
  const linhas = partes.flatMap((p) => p.linhas);
  return { partes, linhas, disponivel: partes.reduce((t, p) => t + Math.min(p.cortadas, p.linhas.reduce((s, l) => s + l.disponivel, 0)), 0), total, fora };
}

export type Item = { parte: string; chave: string; qtd: number };

export class ErroEnvio extends Error {
  constructor(public codigo: string, mensagem: string, public status = 409) { super(mensagem); }
}

// Confere o que foi escolhido contra o que está no Corte. Sem escolha = tudo o que está disponível.
export function escolher(s: SituacaoCorte, itens?: Item[]): Item[] {
  const pedidos = itens
    ? itens.map((i) => ({ parte: String(i.parte), chave: String(i.chave), qtd: i.qtd === undefined ? undefined : Number(i.qtd) }))
    : s.linhas.filter((l) => l.disponivel > 0).map((l) => ({ parte: l.parte, chave: l.chave, qtd: l.disponivel }));
  const vistos = new Set<string>();
  const out: Item[] = [];
  // REGRA PERMANENTE (docs/24): o lote segue INTEIRO. A quantidade é a do servidor; a da tela só serve para conferir.
  for (const i of pedidos) {
    const k = i.parte + "|" + i.chave;
    if (vistos.has(k)) throw new ErroEnvio("lote_repetido", "O mesmo lote foi marcado duas vezes. Feche e abra de novo.");
    vistos.add(k);
    const l = s.linhas.find((x) => x.parte + "|" + x.chave === k);
    if (!l || l.disponivel <= 0) throw new ErroEnvio("qtd_indisponivel", "Essas peças não estão mais disponíveis no Corte. Feche e abra de novo.");
    if (i.qtd !== undefined && i.qtd !== l.disponivel) throw new ErroEnvio("lote_inteiro", `${l.nome}: o lote tem ${l.disponivel} peças e só pode ser enviado inteiro. Feche e abra de novo.`);
    out.push({ parte: l.parte, chave: l.chave, qtd: l.disponivel });
  }
  if (!out.length) throw new ErroEnvio("nada_no_corte", "Não há peças cortadas disponíveis no Corte para enviar.");
  for (const p of s.partes) {
    const n = out.filter((i) => i.parte === p.parte).reduce((t, i) => t + i.qtd, 0);
    if (!n) continue;
    if (p.mestre.bloqueado) throw new ErroEnvio("pedido_bloqueado", "Este pedido está retido no PCP (cadeado). O PCP precisa liberar antes.", 423);
    if (p.ficha.find((f) => f.setor === "corte")?.pausado_em) throw new ErroEnvio("pausado", "O pedido está pausado. Retome antes de enviar.");
    if (n > p.cortadas) throw new ErroEnvio("saldo_divergente", `As quantidades deste pedido não fecham no Corte (${p.cortadas} peças cortadas, ${n} escolhidas). Avise o PCP.`);
  }
  return out;
}

// Comandos que tiram as peças do Corte e as colocam na Costura. NÃO executa: o chamador roda no mesmo batch do romaneio.
export function comandosDeEnvio(env: Env, pedido_id: string, s: SituacaoCorte, itens: Item[], o: { romaneioId: string; lote: number; legado?: boolean; origens?: Map<string, string>; costureira: string; porId: string | null; porNome: string | null }): D1PreparedStatement[] {
  const q = (sql: string, ...a: unknown[]) => env.DB.prepare(sql).bind(...a);
  const origemDe = (i: Item) => o.origens?.get(i.parte + "|" + i.chave) || null; // explosão: quanto é de cada pedido
  const st: D1PreparedStatement[] = itens.map((i) =>
    q("INSERT INTO romaneio_linhas (pedido_id,lote,parte,chave,qtd,romaneio_id,por,legado,origens) VALUES (?,?,?,?,?,?,?,?,?)", pedido_id, o.lote, i.parte, i.chave, i.qtd, o.romaneioId, o.porNome, o.legado ? 1 : 0, origemDe(i)));
  for (const p of s.partes) {
    const meus = itens.filter((i) => i.parte === p.parte);
    const n = meus.reduce((t, i) => t + i.qtd, 0);
    if (!n) continue;
    const corte = p.ficha.find((f) => f.setor === "corte")!;
    if (!p.temFicha) {
      st.push(q("DELETE FROM producao_pecas WHERE pedido_id=? AND parte=?", pedido_id, p.parte));
      st.push(q("INSERT INTO producao_pecas (pedido_id,parte,setor,pecas,status,iniciado_em,finalizado_em,pausado_em,pausa_seg,operador) VALUES (?,?,'corte',?,?,?,?,?,?,?)",
        pedido_id, p.parte, corte.pecas, corte.status, corte.iniciado_em, corte.finalizado_em, corte.pausado_em, corte.pausa_seg, corte.operador));
    }
    const restante = Number(corte.pecas) - n;
    if (restante > 0) st.push(q("UPDATE producao_pecas SET pecas=?, atualizado_em=datetime('now') WHERE pedido_id=? AND parte=? AND setor='corte'", restante, pedido_id, p.parte));
    else st.push(q("DELETE FROM producao_pecas WHERE pedido_id=? AND parte=? AND setor='corte'", pedido_id, p.parte));

    const naCostura = p.ficha.find((f) => f.setor === "costura");
    const nomes = (naCostura?.operador || "").split(" + ").filter(Boolean);
    const operador = nomes.includes(o.costureira) ? nomes.join(" + ") : [...nomes, o.costureira].join(" + ");
    st.push(q(
      `INSERT INTO producao_pecas (pedido_id,parte,setor,pecas,status,iniciado_em,operador) VALUES (?,?,'costura',?,'fazendo',datetime('now'),?)
       ON CONFLICT(pedido_id,parte,setor) DO UPDATE SET pecas=pecas+excluded.pecas, status='fazendo', iniciado_em=COALESCE(iniciado_em, datetime('now')), finalizado_em=NULL, operador=excluded.operador, atualizado_em=datetime('now')`,
      pedido_id, p.parte, n, operador));

    // Histórico do envio: o lote sai inteiro e leva o rótulo (a tela passa a mostrá-lo na Costura).
    for (const i of meus)
      st.push(q("INSERT INTO producao_envios (pedido_id,parte,de_setor,para_setor,pecas,parcial,rotulo,por_id,por,origens) VALUES (?,?,'corte','costura',?,?,?,?,?,?)",
        pedido_id, p.parte, i.qtd, restante > 0 ? 1 : 0, i.chave, o.porId, o.porNome, origemDe(i)));

    // O card mestre mora no setor mais atrás que ainda tem peças (o lote em espera conta como Corte).
    const fim = new Map(p.ficha.map((f) => [f.setor, Number(f.pecas) || 0]));
    fim.set("corte", restante);
    fim.set("costura", (fim.get("costura") || 0) + n);
    const comEspera = (setor: string) => (fim.get(setor) || 0) + (setor === "corte" ? p.espera : 0);
    const destino = CHAIN.find((x) => comEspera(x) > 0) || "costura";
    const totalParte = [...fim.values()].reduce((a, b) => a + b, 0) + p.espera;
    if (destino === p.mestre.setor) st.push(q("UPDATE producao SET pecas=? WHERE pedido_id=? AND parte=?", totalParte, pedido_id, p.parte));
    else if (destino === "costura")
      st.push(q("UPDATE producao SET setor='costura', status='fazendo', pecas=?, operador=?, maquina=NULL, iniciado_em=datetime('now'), finalizado_em=NULL, pausado_em=NULL, pausa_seg=0 WHERE pedido_id=? AND parte=?",
        totalParte, operador, pedido_id, p.parte));
    else {
      const f = p.ficha.find((x) => x.setor === destino);
      st.push(q("UPDATE producao SET setor=?, status=?, pecas=?, operador=?, iniciado_em=?, finalizado_em=?, pausado_em=?, pausa_seg=? WHERE pedido_id=? AND parte=?",
        destino, f?.status || "aguardando", totalParte, f?.operador ?? null, f?.iniciado_em ?? null, f?.finalizado_em ?? null, f?.pausado_em ?? null, f?.pausa_seg || 0, pedido_id, p.parte));
    }
    st.push(q("INSERT INTO producao_eventos (pedido_id, parte, setor, status, operador, duracao_seg, suspeito, agente, agente_setor, fora_setor) VALUES (?, ?, 'costura', 'fazendo', ?, NULL, 0, ?, NULL, 0)",
      pedido_id, p.parte, o.costureira, o.porNome));
  }
  return st;
}
