// QUAIS SERVIÇOS DE COSTURA cada peça leva. Regra única, usada pelo envio do Corte, pela tela de Romaneios e pela
// reposição por defeito. O cliente vem do cadastro (id) e o produto da referência — nunca de palavras no nome.
//   1) Produto com serviços definidos (aba "Serviços de produção"): valem exatamente aqueles.
//   2) Sem definição: serviços automáticos que não são "só de produtos específicos"; o principal exclusivo do
//      cliente substitui o principal padrão; complementares somam.
//   Serviço exclusivo de um cliente nunca entra em outro. Dois principais para a mesma peça = nenhum, e avisa.
import type { Env } from "./index";
import { romaneioCostura, type Catalogo, type ItemBase } from "./classificar";
import type { ServicoLinha } from "./pdf";

export interface Servico {
  nome: string; valor: number; agrupamento: string; cliente_id: string | null; somente_produtos: number;
  natureza: string; aplicacao: string; ativo: number;
}
export type ItemServico = ItemBase & { origem?: string | null; origem_cliente?: string | null };
export type PedidoServico = { id: string; numero_erp?: string | null; codigo_pai?: string | null; cliente_id?: string | null; cliente_cnpj?: string | null; cliente_nome?: string | null };
export type Calculo = { linhas: ServicoLinha[]; totalValor: number; avisos: string[]; clientes: string[] };

export const normRef = (r: unknown) => String(r || "").trim().toUpperCase();

export async function cadastroServicos(env: Env): Promise<Servico[]> {
  const { results } = await env.DB.prepare("SELECT nome, valor, agrupamento, cliente_id, somente_produtos, natureza, aplicacao, ativo FROM costura ORDER BY nome").all<Servico>();
  return results || [];
}

async function vinculosDe(env: Env, refs: string[]) {
  const mapa = new Map<string, { servico: string; valor: number | null }[]>();
  if (!refs.length) return mapa;
  const { results } = await env.DB.prepare("SELECT ref, servico, valor FROM costura_produto WHERE ref IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(refs)).all<{ ref: string; servico: string; valor: number | null }>();
  for (const v of results || []) mapa.set(v.ref, [...(mapa.get(v.ref) || []), v]);
  return mapa;
}

/** Cliente (id do cadastro) de cada origem do pedido. Em pedido explodido cada produto tem o seu. */
async function clientesPorOrigem(env: Env, ped: PedidoServico, itens: ItemServico[]) {
  const mapa = new Map<string, string | null>();
  const proprio = String(ped.numero_erp || "").split(",")[0].trim();
  const origens = new Map<string, string>(); // origem → nome do cliente daquela origem
  for (const it of itens) origens.set(String(it.origem || "").trim(), String(it.origem_cliente || "").trim());
  for (const [origem, nomeOrigem] of origens) {
    const numero = origem || proprio;
    let id: string | null = null;
    // o pedido da loja que virou este pedido de produção guarda o cliente do cadastro
    if (numero) id = (await env.DB.prepare("SELECT cliente_id AS id FROM pedidos WHERE producao_numero=? AND cliente_id IS NOT NULL LIMIT 1").bind(numero).first<{ id: string }>())?.id || null;
    if (!id && (!origem || origem === proprio)) {
      id = ped.cliente_id || null;
      if (!id && ped.cliente_cnpj) id = (await env.DB.prepare("SELECT id FROM clientes WHERE cnpj=? LIMIT 1").bind(ped.cliente_cnpj).first<{ id: string }>())?.id || null;
    }
    // pedido digitado/Syntech sem vínculo: nome IGUAL ao do cadastro, e só se for um único
    const nome = nomeOrigem || (!origem || origem === proprio ? String(ped.cliente_nome || "").trim() : "");
    if (!id && nome) {
      const { results } = await env.DB.prepare("SELECT id FROM clientes WHERE UPPER(TRIM(nome))=UPPER(?) LIMIT 2").bind(nome).all<{ id: string }>();
      if (results?.length === 1) id = results[0].id;
    }
    mapa.set(origem, id);
  }
  return mapa;
}

export async function calcularServicos(env: Env, ped: PedidoServico, itens: ItemServico[], reposicao: boolean, cat: Catalogo): Promise<Calculo> {
  const cadastro = (await cadastroServicos(env)).filter((s) => Number(s.ativo) !== 0);
  const vinculos = await vinculosDe(env, [...new Set(itens.map((i) => normRef(i.ref)).filter(Boolean))]);
  const clientes = await clientesPorOrigem(env, ped, itens);
  const linhas = new Map<string, ServicoLinha>();
  const avisos = new Set<string>();

  for (const it of itens) {
    const r = romaneioCostura([it], reposicao, cat);
    const cliente = clientes.get(String(it.origem || "").trim()) || null;
    const nomeItem = [it.ref, it.produto].filter(Boolean).join(" · ");
    for (const [familia, qtd] of [["peseira_manta", r.peseirasMantas], ["almofada_capa", r.almofadasCapas], ["outros", r.outros]] as const) {
      if (qtd <= 0) continue;
      const serve = (s: Servico) => (s.agrupamento === familia || s.agrupamento === "todas") && (!s.cliente_id || s.cliente_id === cliente);
      const definidos = (vinculos.get(normRef(it.ref)) || []);
      let escolhidos: { s: Servico; valor: number }[] = [];
      for (const v of definidos) {
        const s = cadastro.find((x) => x.nome === v.servico);
        if (s && serve(s)) escolhidos.push({ s, valor: v.valor ?? s.valor });
      }
      if (!escolhidos.length) escolhidos = cadastro.filter((s) => serve(s) && s.aplicacao !== "manual" && !s.somente_produtos).map((s) => ({ s, valor: s.valor }));

      let principais = escolhidos.filter((e) => e.s.natureza !== "complementar");
      const doCliente = principais.filter((e) => e.s.cliente_id);
      if (doCliente.length) principais = doCliente;
      if (principais.length > 1) {
        avisos.add(`${nomeItem}: há mais de um serviço principal (${principais.map((e) => e.s.nome).join(" e ")}). Nenhum deles foi cobrado — defina o correto nos serviços do produto.`);
        principais = [];
      }
      const finais = [...principais, ...escolhidos.filter((e) => e.s.natureza === "complementar")];
      if (!finais.length) avisos.add(`${nomeItem}: não encontrei serviço de costura para ${qtd} peça(s).`);
      for (const e of finais) {
        const valorUnit = Math.max(0, Number(e.valor) || 0);
        const chave = e.s.nome + "|" + valorUnit;
        const l = linhas.get(chave) || { nome: e.s.nome, agrupamento: e.s.agrupamento, qtd: 0, valorUnit, total: 0 };
        l.qtd += qtd;
        l.total = Math.round(l.qtd * l.valorUnit * 100) / 100;
        linhas.set(chave, l);
      }
    }
  }
  const lista = [...linhas.values()].sort((a, b) => a.nome.localeCompare(b.nome, "pt"));
  return {
    linhas: lista, totalValor: Math.round(lista.reduce((t, l) => t + l.total, 0) * 100) / 100, avisos: [...avisos],
    clientes: [...new Set([...clientes.values()].filter((x): x is string => !!x))],
  };
}
