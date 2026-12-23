// CENTRAL DE PEDIDOS E PRODUÇÃO — só LEITURA. Junta, para um pedido do catálogo, o que o sistema já guarda em vários lugares
// (cliente, condição comercial, itens, produção por setor, expedição). Não grava nada e não muda nenhuma regra.
//
// Como achar a produção de um pedido do catálogo (não existe coluna de ligação; é por valor, igual a liberarNaExpedicao):
//  - pedido de produção individual: pedidos.erp_integracao=1 e numero_erp = catálogo.producao_numero (ex.: C1009);
//  - pedido explodido: pedido_itens.origem = producao_numero → o pedido "pai" da explosão (codigo_pai).
import { enderecoEmLinha, type EnderecoErp } from "./cliente-cadastro";
import type { Env } from "./index";
import type { Capacidades } from "./central-perm";
import { linhaDoTempo } from "./pedido-historico";

const ORDEM_SETOR = ["tecelagem", "passadoria", "corte", "costura", "revisao", "separacao", "estoque", "expedicao", "fiscal", "transporte"];
const NOME_SETOR: Record<string, string> = { tecelagem: "Tecelagem", passadoria: "Passadoria", corte: "Corte", costura: "Costura", revisao: "Revisão", separacao: "Separação", estoque: "Estoque", expedicao: "Expedição", fiscal: "Fiscal", transporte: "Transporte" };
export const nomeSetor = (s: string) => NOME_SETOR[s] || s;

export type EstadoProducao = "" | "aguardando_inicio" | "iniciada" | "pausada";
export type ResumoProducao = { estado: EstadoProducao; setor: string; pedidos: string[] };

const chunk = <T,>(a: T[], n: number): T[][] => { const o: T[][] = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };
// VALOR FINAL do pedido do catálogo = o que o cliente vê no PDF: cada item com o acréscimo do prazo (arredondado em centavos por unidade),
// depois o desconto (0 a 5%) do representante. Sem acréscimo e sem desconto, segue o valor_total gravado. Só leitura.
export const sqlValorFinal = (a: string) => `CASE WHEN COALESCE((SELECT z.juros FROM erp_prazos z WHERE z.codigo=${a}.loja_cod_prazo),0)>0 OR COALESCE(${a}.loja_desc_pct,0)>0 THEN (SELECT ROUND(COALESCE(SUM(i.qtd*ROUND(COALESCE(i.valor_unit,0)*(1+COALESCE((SELECT z2.juros FROM erp_prazos z2 WHERE z2.codigo=${a}.loja_cod_prazo),0)/100.0),2)),0)*(1-COALESCE(${a}.loja_desc_pct,0)/100.0),2) FROM pedido_itens i WHERE i.pedido_id=${a}.id) ELSE ${a}.valor_total END`;
const marcas = (n: number) => Array(n).fill("?").join(",");

// ids dos pedidos de produção (linha-C individual ou pai de explosão) de cada número C…
export async function idsDeProducao(env: Env, numeros: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const nums = [...new Set(numeros.filter(Boolean))];
  const add = (n: string, id: string) => { const a = out.get(n) || []; if (!a.includes(id)) a.push(id); out.set(n, a); };
  for (const parte of chunk(nums, 80)) {
    const a = await env.DB.prepare(`SELECT id, numero_erp FROM pedidos WHERE COALESCE(erp_integracao,0)=1 AND numero_erp IN (${marcas(parte.length)}) AND COALESCE(status,'')!='excluido'`).bind(...parte).all<{ id: string; numero_erp: string }>();
    for (const r of a.results || []) add(r.numero_erp, r.id);
    const b = await env.DB.prepare(`SELECT DISTINCT origem, pedido_id FROM pedido_itens WHERE origem IN (${marcas(parte.length)})`).bind(...parte).all<{ origem: string; pedido_id: string }>();
    for (const r of b.results || []) add(r.origem, r.pedido_id);
  }
  return out;
}

type LinhaProd = { pedido_id: string; setor: string; status: string; iniciado_em: string | null; pausado_em: string | null };

// Estado da produção de VÁRIOS pedidos do catálogo de uma vez (usado na lista; poucas consultas, nada por linha).
export async function resumoProducaoLote(env: Env, linhas: { id: string; producao_numero: string | null }[]): Promise<Map<string, ResumoProducao>> {
  const res = new Map<string, ResumoProducao>();
  const comNum = linhas.filter((l) => l.producao_numero);
  if (!comNum.length) return res;
  const ids = await idsDeProducao(env, comNum.map((l) => String(l.producao_numero)));
  const todosIds = [...new Set([...ids.values()].flat())];
  const porPedido = new Map<string, LinhaProd[]>();
  for (const parte of chunk(todosIds, 80)) {
    const r = await env.DB.prepare(`SELECT pedido_id, setor, status, iniciado_em, pausado_em FROM producao WHERE pedido_id IN (${marcas(parte.length)})`).bind(...parte).all<LinhaProd>();
    for (const x of r.results || []) { const a = porPedido.get(x.pedido_id) || []; a.push(x); porPedido.set(x.pedido_id, a); }
  }
  for (const l of comNum) {
    const meus = ids.get(String(l.producao_numero)) || [];
    const rows = meus.flatMap((i) => porPedido.get(i) || []);
    if (!meus.length) continue;
    let estado: EstadoProducao = "aguardando_inicio";
    let melhor = -1; let setor = "";
    for (const r of rows) {
      const k = ORDEM_SETOR.indexOf(r.setor);
      if (k > melhor) { melhor = k; setor = r.setor; }
      if (r.pausado_em && r.status === "fazendo") estado = "pausada";
      else if (estado !== "pausada" && (r.status === "fazendo" || r.status === "pronto" || r.iniciado_em || k > 0)) estado = "iniciada";
    }
    res.set(l.id, { estado, setor, pedidos: meus });
  }
  return res;
}

// DETALHE COMPLETO (aba Resumo / Produtos / Produção / Documentos da janela do pedido).
export async function detalheCompleto(env: Env, id: string, cap: Capacidades) {
  const ped = await env.DB.prepare(
    `SELECT id, cliente_id, cliente_nome, cliente_cnpj, vendedor, ${sqlValorFinal("pedidos")} AS valor_total, COALESCE((SELECT z.juros FROM erp_prazos z WHERE z.codigo=pedidos.loja_cod_prazo),0) AS juros_pct, COALESCE(loja_desc_pct,0) AS desc_pct, data_pedido, data_entrega, created_at, observacao,
            loja_cod_prazo, loja_forma_desc, COALESCE(erp_sync_status,'pendente') AS erp_sync_status, COALESCE(erp_liberado,0) AS erp_liberado,
            erp_numero, erp_status, erp_canc, erp_status_em, erp_sync_erro, producao_numero, producao_aprovada_em, COALESCE(reposicao,0) AS reposicao,
            cancelado_em, cancelado_por, cancelado_motivo,
            CASE WHEN COALESCE(idem,'') LIKE 'sim:%' THEN 1 ELSE 0 END AS teste
       FROM pedidos WHERE id=? AND canal='loja_b2b'`
  ).bind(id).first<Record<string, unknown>>();
  if (!ped) return null;

  let cli: Record<string, unknown> | null = null;
  if (ped.cliente_id) cli = await env.DB.prepare("SELECT razao_social, nome, fantasia, cnpj, inscricao_estadual, endereco, numero, complemento, bairro, cep, cidade, uf, telefone, whatsapp, email, contato, representante, (SELECT dados FROM cliente_erp k WHERE k.cliente_id=clientes.id) AS erp_dados FROM clientes WHERE id=?").bind(ped.cliente_id).first<Record<string, unknown>>();
  if (!cli && ped.cliente_cnpj) cli = await env.DB.prepare("SELECT razao_social, nome, fantasia, cnpj, inscricao_estadual, endereco, numero, complemento, bairro, cep, cidade, uf, telefone, whatsapp, email, contato, representante, (SELECT dados FROM cliente_erp k WHERE k.cliente_id=clientes.id) AS erp_dados FROM clientes WHERE REPLACE(REPLACE(REPLACE(cnpj,'.',''),'/',''),'-','')=? LIMIT 1").bind(String(ped.cliente_cnpj).replace(/D/g, "")).first<Record<string, unknown>>();

  // Endereços de entrega e de cobrança do cadastro no Syntech (separados do endereço principal).
  if (cli) {
    let erp: { entrega?: EnderecoErp; cobranca?: EnderecoErp } = {};
    try { erp = JSON.parse(String(cli.erp_dados || "{}")); } catch { /* sem cadastro */ }
    cli.endereco_entrega = enderecoEmLinha(erp.entrega);
    cli.endereco_cobranca = enderecoEmLinha(erp.cobranca);
    delete cli.erp_dados;
  }

  const itens = (await env.DB.prepare("SELECT id, COALESCE((SELECT NULLIF(TRIM(e.nome),'') FROM erp_produtos e WHERE e.ref=pedido_itens.ref LIMIT 1), produto) AS produto, produto AS nome_loja, ref, cor_grade, tamanho, erp_tamanho, qtd, valor_unit, COALESCE(kit,0) AS kit FROM pedido_itens WHERE pedido_id=? ORDER BY rowid").bind(id).all()).results || [];

  // produção
  const num = String(ped.producao_numero || "");
  const ids = num ? (await idsDeProducao(env, [num])).get(num) || [] : [];
  const prod: Record<string, unknown>[] = [];
  const envios: Record<string, unknown>[] = [];
  const exped: Record<string, unknown>[] = [];
  const pedidosProducao: Record<string, unknown>[] = [];
  const setoresPecas: { setor: string; pecas: number }[] = [];
  for (const pid of ids) {
    const pp = await env.DB.prepare("SELECT id, numero_erp, codigo_pai, status FROM pedidos WHERE id=?").bind(pid).first<Record<string, unknown>>();
    if (pp) pedidosProducao.push(pp);
    const r = await env.DB.prepare("SELECT pedido_id, parte, setor, status, pecas, maquina, operador, prioridade, bloqueado, iniciado_em, finalizado_em, pausado_em, COALESCE(pausa_seg,0) AS pausa_seg FROM producao WHERE pedido_id=? ORDER BY parte").bind(pid).all();
    prod.push(...(r.results || []));
    const sp = await env.DB.prepare("SELECT setor, SUM(pecas) AS pecas FROM producao_pecas WHERE pedido_id=? AND pecas>0 GROUP BY setor").bind(pid).all<{ setor: string; pecas: number }>().catch(() => ({ results: [] as { setor: string; pecas: number }[] }));
    setoresPecas.push(...(sp.results || []));
    const e = await env.DB.prepare("SELECT parte, de_setor, para_setor, pecas, parcial, por, em FROM producao_envios WHERE pedido_id=? ORDER BY id").bind(pid).all();
    envios.push(...(e.results || []));
    const x = await env.DB.prepare("SELECT fase, status, nf_numero, frete, transportadora, entrou_em FROM expedicao WHERE pedido_id=?").bind(pid).first<Record<string, unknown>>();
    if (x) exped.push({ pedido_id: pid, ...x });
  }
  const pausas = ids.length ? (await env.DB.prepare(`SELECT pedido_id, parte, setor, motivo_nome, observacao, iniciada_em, retomada_em, duracao_seg FROM producao_pausas WHERE pedido_id IN (${marcas(ids.length)}) ORDER BY id`).bind(...ids).all().catch(() => ({ results: [] }))).results || [] : [];
  const bipadas = ids.length ? await env.DB.prepare(`SELECT COUNT(*) AS total, SUM(CASE WHEN bipado_em IS NOT NULL THEN 1 ELSE 0 END) AS bipadas FROM peca_codigo WHERE pedido_id IN (${marcas(ids.length)})`).bind(...ids).first<{ total: number; bipadas: number }>().catch(() => null) : null;

  const resumo = (await resumoProducaoLote(env, [{ id, producao_numero: num || null }])).get(id) || null;

  // lembretes do pedido (atrasado = pendente e já passou da hora)
  const lembretes = (await env.DB.prepare("SELECT id, titulo, descricao, vence_em, responsavel, prioridade, criado_por, criado_em, situacao, concluido_em, concluido_por, CASE WHEN situacao='pendente' AND vence_em < datetime('now') THEN 1 ELSE 0 END AS atrasado FROM pedido_lembretes WHERE pedido_id=? ORDER BY CASE situacao WHEN 'pendente' THEN 0 ELSE 1 END, vence_em").bind(id).all()).results || [];
  const historico = cap.historico ? await linhaDoTempo(env, ped) : null;

  // financeiro: SÓ o que o sistema já confirma (nada estimado). O que o Syntech ainda não entrega fica marcado como indisponível.
  let financeiro: Record<string, unknown> | null = null;
  if (cap.financeiro) {
    const dev = await env.DB.prepare("SELECT total_antes FROM loja_pedido_devolucao WHERE pedido_id=? ORDER BY id LIMIT 1").bind(id).first<{ total_antes: number | null }>().catch(() => null);
    const faturado = ped.erp_sync_status === "faturado" || Number(ped.erp_status) === 30;
    const nfs = exped.map((x) => String(x.nf_numero || "").trim()).filter(Boolean);
    financeiro = {
      valor_original: dev?.total_antes != null ? dev.total_antes : ped.valor_total, valor_atual: ped.valor_total,
      condicao: ped.loja_forma_desc || ped.loja_cod_prazo || null, erp_numero: ped.erp_numero ?? null, erp_status: ped.erp_status ?? null,
      faturado, faturado_em: faturado ? ped.erp_status_em || null : null, nf: nfs.join(", ") || null,
      frete: exped.map((x) => String(x.frete || "").trim()).filter(Boolean).join(", ") || null,
    };
  }

  // sem permissão de valores: nenhum valor sai do servidor
  if (!cap.valores) {
    ped.valor_total = null;
    for (const it of itens as Record<string, unknown>[]) it.valor_unit = null;
    if (financeiro) { financeiro.valor_original = null; financeiro.valor_atual = null; }
  }
  return { pedido: ped, cliente: cli, itens, producao: { numero: num || null, pedidos: pedidosProducao, partes: prod, setores_pecas: setoresPecas, envios, pausas, expedicao: exped, pecas: bipadas, resumo }, lembretes, historico, financeiro, cap };
}
