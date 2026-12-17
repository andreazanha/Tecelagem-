// QUAIS SERVIÇOS DE COSTURA cada peça leva. Regra única, usada pelo envio do Corte, pela tela de Romaneios e pela
// reposição por defeito. O cliente vem do cadastro (id) e o produto da referência — nunca de palavras no nome.
//   REGRA PADRÃO (12/12, decisão do André): sem vínculo, vale o serviço automático da família da peça (tipo identificado pelo
//   nome/tamanho). O vínculo do produto (por referência ou por tamanho) é EXCEÇÃO e substitui o padrão. Tipo não identificado = pendência.
//   O agrupamento (tipo da peça) NÃO barra o que foi vinculado; só serve para repartir um kit, que tem peças diferentes.
//   Serviço exclusivo de um cliente nunca entra em outro. Entre dois principais vale o do cliente; empate = avisa.
//   `substitui`: serviço que não é cobrado junto na mesma peça (peseira Artelassê R$ 0,80 no lugar da Etiqueta R$ 0,50).
import type { Env } from "./index";
import { romaneioCostura, tipoDe, type Catalogo, type ItemBase } from "./classificar";
import type { ServicoLinha } from "./pdf";

export interface Servico {
  nome: string; valor: number; agrupamento: string; cliente_id: string | null;
  natureza: string; aplicacao: string; ativo: number; substitui?: string | null;
}
export type ItemServico = ItemBase & { origem?: string | null; origem_cliente?: string | null };
export type PedidoServico = { id: string; numero_erp?: string | null; codigo_pai?: string | null; cliente_id?: string | null; cliente_cnpj?: string | null; cliente_nome?: string | null };
export type Pendencia = { ref: string; nome: string; tamanhos: string[]; qtd: number; motivo: string };
export type Calculo = { linhas: ServicoLinha[]; totalValor: number; avisos: string[]; semServico: string[]; pendencias: Pendencia[]; clientes: string[] };

export const normRef = (r: unknown) => String(r || "").trim().toUpperCase();
export const normTam = (t: unknown) => String(t || "").toUpperCase().replace(/\s+/g, "");

/** Romaneio só é finalizado sem pendência. */
export const msgPendencias = (p: Pendencia[]) => "Há produto sem serviço de costura definido: "
  + p.map((x) => [x.ref || "(sem referência)", x.nome, x.tamanhos.join(", ")].filter(Boolean).join(" · ") + " — " + x.motivo).join("; ")
  + ". Configure em Romaneios › Serviços por Produto.";

export async function cadastroServicos(env: Env): Promise<Servico[]> {
  const { results } = await env.DB.prepare("SELECT nome, valor, agrupamento, cliente_id, natureza, aplicacao, ativo, substitui FROM costura ORDER BY nome").all<Servico>();
  return results || [];
}

/** Serviços específicos de um tamanho: chave "REF|TAMANHO". Valem no lugar dos gerais da referência. */
async function vinculosPorTamanho(env: Env, refs: string[]) {
  const mapa = new Map<string, { servico: string; valor: number | null }[]>();
  if (!refs.length) return mapa;
  const { results } = await env.DB.prepare("SELECT ref, tamanho, servico, valor FROM costura_produto_tamanho WHERE ref IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(refs)).all<{ ref: string; tamanho: string; servico: string; valor: number | null }>();
  for (const v of results || []) { const k = v.ref + "|" + v.tamanho; mapa.set(k, [...(mapa.get(k) || []), v]); }
  return mapa;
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
  const porTamanho = await vinculosPorTamanho(env, [...new Set(itens.map((i) => normRef(i.ref)).filter(Boolean))]);
  const clientes = await clientesPorOrigem(env, ped, itens);
  const linhas = new Map<string, ServicoLinha>();
  const avisos = new Set<string>();
  const semServico = new Set<string>();
  const { results: isentos } = await env.DB.prepare("SELECT ref FROM costura_isento WHERE ref IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify([...new Set(itens.map((i) => normRef(i.ref)).filter(Boolean))])).all<{ ref: string }>();
  const isento = new Set((isentos || []).map((x) => x.ref));
  const pend = new Map<string, Pendencia>();
  const pendente = (it: ItemServico, qtd: number, motivo: string) => {
    const ref = normRef(it.ref);
    const chave = (ref || it.produto) + "|" + motivo;
    const p = pend.get(chave) || { ref, nome: String(it.produto || ""), tamanhos: [], qtd: 0, motivo };
    const tam = String(it.tamanho || "").trim();
    if (tam && !p.tamanhos.includes(tam)) p.tamanhos.push(tam);
    p.qtd += qtd;
    pend.set(chave, p);
    if (ref) semServico.add(ref);
  };

  // TIPO DA PEÇA quando o nome e a medida não dizem (peseira Polisoft chama só "SIENA", 70X220): vale a CLASSIFICAÇÃO do Syntech.
  const semTipo = [...new Set(itens.filter((i) => !tipoDe(i.produto || "", i.tamanho) && normRef(i.ref)).map((i) => normRef(i.ref)))];
  const classePorRef = new Map<string, string>();
  if (semTipo.length) {
    const { results: cls } = await env.DB.prepare("SELECT UPPER(TRIM(ref)) AS ref, UPPER(COALESCE(classe,\x27\x27)) AS classe FROM erp_produtos WHERE UPPER(TRIM(ref)) IN (SELECT value FROM json_each(?))")
      .bind(JSON.stringify(semTipo)).all<{ ref: string; classe: string }>();
    for (const c of cls || []) classePorRef.set(c.ref, /PESEIRA|MANTA/.test(c.classe) ? "PESEIRA" : /ALMOFADA/.test(c.classe) ? "ALMOFADA" : /CAPA/.test(c.classe) ? "CAPA" : "");
  }
  for (const it of itens) {
    const rotulo = !tipoDe(it.produto || "", it.tamanho) ? classePorRef.get(normRef(it.ref)) : "";
    const r = romaneioCostura([rotulo ? { ...it, produto: rotulo + " " + (it.produto || "") } : it], reposicao, cat);
    const cliente = clientes.get(String(it.origem || "").trim()) || null;
    const nomeItem = [it.ref, it.produto].filter(Boolean).join(" · ");
    const familias = ([["peseira_manta", r.peseirasMantas], ["almofada_capa", r.almofadasCapas], ["outros", r.outros]] as const).filter(([, q]) => q > 0);
    const kit = familias.length > 1;
    if (isento.has(normRef(it.ref))) continue; // marcado: não tem serviço remunerado
    for (const [familia, qtd] of familias) {
      const serve = (s: Servico) => (!kit || s.agrupamento === familia || s.agrupamento === "todas") && (!s.cliente_id || s.cliente_id === cliente) && s.aplicacao !== "manual";
      const escolhidos: { s: Servico; valor: number }[] = [];
      const doTamanho = porTamanho.get(normRef(it.ref) + "|" + normTam(it.tamanho));
      for (const v of doTamanho || vinculos.get(normRef(it.ref)) || []) {
        const s = cadastro.find((x) => x.nome === v.servico);
        if (s && serve(s)) escolhidos.push({ s, valor: v.valor ?? s.valor });
      }
      // SEM vínculo = vale a REGRA PADRÃO pelo tipo da peça (o vínculo é só a exceção): serviços automáticos da família
      // (capa/almofada → Costura; peseira/manta → Etiqueta) e, se o cliente tiver serviço exclusivo (Artelassê), o dele no lugar.
      const temVinculoProd = (doTamanho || vinculos.get(normRef(it.ref)) || []).length > 0;
      if (!temVinculoProd && familia !== "outros") {
        for (const s of cadastro) if (s.agrupamento === familia && serve(s)) escolhidos.push({ s, valor: s.valor });
      }

      let principais = escolhidos.filter((e) => e.s.natureza !== "complementar");
      const doCliente = principais.filter((e) => e.s.cliente_id);
      if (doCliente.length) principais = doCliente;
      // produto com dois serviços principais vinculados de famílias diferentes (ex.: Capas e Peseira da Artelassê no mesmo produto):
      // cada peça usa o que o próprio cadastro do serviço destina à sua família; se ainda sobrar mais de um, é conflito de verdade.
      if (principais.length > 1) {
        const daFamilia = principais.filter((e) => e.s.agrupamento === familia);
        if (daFamilia.length === 1) principais = daFamilia;
      }
      const conflito = principais.length > 1;
      if (conflito) {
        avisos.add(`${nomeItem}: há mais de um serviço principal (${principais.map((e) => e.s.nome).join(" e ")}). Nenhum deles foi cobrado — defina o correto nos serviços do produto.`);
        pendente(it, qtd, "há dois serviços principais no mesmo produto");
        principais = [];
      }
      const juntos = [...principais, ...escolhidos.filter((e) => e.s.natureza === "complementar")];
      const fora = new Set(juntos.map((e) => e.s.substitui).filter(Boolean));
      const finais = juntos.filter((e) => !fora.has(e.s.nome));
      if (!finais.length && !conflito) {
        const temVinculo = (doTamanho || vinculos.get(normRef(it.ref)) || []).length > 0;
        const motivo = !normRef(it.ref) ? "item sem referência no pedido" : (familia === "outros" && !temVinculo) ? "tipo da peça não definido (não é capa, almofada, peseira nem manta)" : temVinculo ? "o serviço vinculado não vale para este cliente ou está inativo" : "sem serviço configurado";
        avisos.add(`${nomeItem}: ${motivo} (${qtd} peça(s)).`);
        pendente(it, qtd, motivo);
      }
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
    linhas: lista, totalValor: Math.round(lista.reduce((t, l) => t + l.total, 0) * 100) / 100, avisos: [...avisos], semServico: [...semServico], pendencias: [...pend.values()],
    clientes: [...new Set([...clientes.values()].filter((x): x is string => !!x))],
  };
}
