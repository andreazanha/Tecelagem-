// HISTÓRICO DE COMPRAS do cliente — UMA fonte só, usada em todo lugar:
//   · ficha/cadastro do cliente no sistema, · conversa do Atendimento, · ficha do cliente nas vendas dos representantes,
//   · e (futuro) área financeira e mensagem automática depois da nota fiscal.
// Só leitura. Junta: as vendas faturadas que a ponte espelha do Syntech (erp_venda / erp_venda_item) + os pedidos da loja
// (que ainda podem não ter nota). Cada linha traz: nº do pedido, data da compra, data de emissão da nota, valor e forma de pagamento.
import type { Env } from "./index";
import { historicoDosClientes } from "./carteira-historico";
import { resumoProducaoLote, nomeSetor } from "./loja-pedido-central";

export type CompraItem = { produto: string; ref: string; descricao: string; qtd: number; valor_unit: number };
export type Compra = {
  numero: string;
  data_compra: string;   // AAAA-MM-DD
  data_nf: string;       // AAAA-MM-DD ("" = nota ainda não emitida)
  pecas: number;
  valor: number;
  forma: string;
  situacao: string;
  etapa: string;         // pedido em aberto: setor e fase na produção (ex.: "Costura · em andamento"); vazio se já faturado/cancelado ou sem produção
  syntech: boolean;
  itens: CompraItem[];
  // Campos extras (Central do Cliente). Opcionais: quem já usa a fonte não precisa mudar.
  pedido_id?: string;      // id do pedido NO NOSSO sistema (abre a Central de Pedidos); vazio = venda que só existe no Syntech
  origem?: string;         // "Loja do cliente" | "Representante" | "Syntech"
  representante?: string;
  previsao?: string;       // AAAA-MM-DD (previsão de entrega da Central de Pedidos)
};

const soDig = (v: unknown) => String(v ?? "").replace(/\D/g, "");

// filtroTeste: pedaço de SQL (" AND ...") pra esconder pedidos de teste; vazio = não filtra.
export async function comprasDoCliente(env: Env, q: { codigo?: unknown; cnpj?: unknown; filtroTeste?: string }): Promise<Compra[]> {
  const codigo = String(q.codigo ?? "").trim();
  const doc = soDig(q.cnpj);
  const filtro = q.filtroTeste ?? " AND COALESCE(idem,'') NOT LIKE 'sim:%'";
  const h = await historicoDosClientes(env);
  const faturados = h.vendasDe(codigo, doc).vendas.sort((a, b) => b.numero - a.numero).slice(0, 200);

  const linhas: Compra[] = [];
  const porNumero = new Map<number, Compra>();
  const prodLinhas: { id: string; producao_numero: string | null }[] = [];
  const idDaLinha = new Map<Compra, string>();

  // 1) pedidos da loja (nosso sistema)
  if (doc.length >= 11) {
    const { results } = await env.DB.prepare(
      `SELECT id, erp_numero, producao_numero, valor_total, created_at, data_pedido, COALESCE(erp_sync_status,'') AS sync, COALESCE(aprovado_erp_em,'') AS aprovado,
              COALESCE(NULLIF(TRIM(loja_forma_desc),''), (SELECT descricao FROM erp_prazos WHERE codigo=pedidos.loja_cod_prazo LIMIT 1), '') AS forma
         FROM pedidos WHERE canal='loja_b2b'${filtro} AND COALESCE(reposicao,0)=0 AND COALESCE(status,'')<>'excluido' AND COALESCE(erp_sync_status,'')<>'rascunho'
          AND REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(cliente_cnpj,''),'.',''),'/',''),'-',''),' ','')=?
        ORDER BY created_at DESC LIMIT 100`
    ).bind(doc).all<{ id: string; erp_numero: number | null; producao_numero: string | null; valor_total: number | null; created_at: string | null; data_pedido: string | null; sync: string; aprovado: string; forma: string }>().catch(() => ({ results: [] as { id: string; erp_numero: number | null; producao_numero: string | null; valor_total: number | null; created_at: string | null; data_pedido: string | null; sync: string; aprovado: string; forma: string }[] }));
    for (const p of results || []) {
      const { results: its } = await env.DB.prepare("SELECT produto, ref, cor_grade, tamanho, qtd, valor_unit FROM pedido_itens WHERE pedido_id=? ORDER BY rowid")
        .bind(p.id).all<{ produto: string | null; ref: string | null; cor_grade: string | null; tamanho: string | null; qtd: number | null; valor_unit: number | null }>();
      const itens: CompraItem[] = (its || []).map((i) => ({ produto: String(i.produto || ""), ref: String(i.ref || ""), descricao: [i.cor_grade, i.tamanho].map((x) => String(x || "").trim()).filter(Boolean).join(" · "), qtd: Number(i.qtd) || 0, valor_unit: Number(i.valor_unit) || 0 }));
      const situacao = p.sync === "cancelado" ? "Cancelado" : p.sync === "faturado" ? "Faturado" : p.aprovado.trim() ? "Aprovado" : p.sync === "erro" ? "Com erro" : p.sync === "conferencia" ? "Em conferência" : "Enviado para a Big Tricot";
      const linha: Compra = {
        numero: p.erp_numero ? String(p.erp_numero) : p.id.slice(0, 8).toUpperCase(),
        data_compra: String(p.created_at || p.data_pedido || "").slice(0, 10), data_nf: "",
        pecas: itens.reduce((s, i) => s + i.qtd, 0), valor: Number(p.valor_total) || itens.reduce((s, i) => s + i.qtd * i.valor_unit, 0),
        forma: String(p.forma || ""), situacao, etapa: "", syntech: !!p.erp_numero, itens,
      };
      linhas.push(linha); idDaLinha.set(linha, p.id); if (p.producao_numero && situacao !== "Cancelado") prodLinhas.push({ id: p.id, producao_numero: p.producao_numero });
      if (p.erp_numero) porNumero.set(Number(p.erp_numero), linha);
    }
  }

  // 2) vendas do Syntech (faturadas): trazem a data da compra e a data de emissão da nota
  const datas = new Map<number, { data: string; data_fat: string; forma: string }>();
  for (let i = 0; i < faturados.length; i += 80) {
    const bloco = faturados.slice(i, i + 80).map((v) => v.numero);
    const { results } = await env.DB.prepare(`SELECT numero, COALESCE(data,'') AS data, COALESCE(data_fat,'') AS data_fat, COALESCE((SELECT descricao FROM erp_prazos WHERE codigo=erp_venda.cod_prazo LIMIT 1),'') AS forma FROM erp_venda WHERE numero IN (${bloco.map(() => "?").join(",")})`)
      .bind(...bloco).all<{ numero: number; data: string; data_fat: string; forma: string }>().catch(() => ({ results: [] as { numero: number; data: string; data_fat: string; forma: string }[] }));
    for (const r of results || []) datas.set(Number(r.numero), { data: r.data.slice(0, 10), data_fat: r.data_fat.slice(0, 10), forma: String(r.forma || "").trim() });
  }
  for (const v of faturados) {
    const { results: its } = await env.DB.prepare("SELECT ref, produto, tamanho, qtd, preco FROM erp_venda_item WHERE numero=? ORDER BY seq")
      .bind(v.numero).all<{ ref: string | null; produto: string | null; tamanho: string | null; qtd: number | null; preco: number | null }>().catch(() => ({ results: [] as { ref: string | null; produto: string | null; tamanho: string | null; qtd: number | null; preco: number | null }[] }));
    const itens: CompraItem[] = (its || []).map((i) => ({ produto: String(i.produto || ""), ref: String(i.ref || ""), descricao: String(i.tamanho || ""), qtd: Number(i.qtd) || 0, valor_unit: Number(i.preco) || 0 }));
    const d = datas.get(v.numero);
    const nf = d?.data_fat || "";
    const dados = { data_compra: d?.data || String(v.data || "").slice(0, 10), data_nf: nf, pecas: v.pecas, valor: v.valor, situacao: nf ? "Faturado" : "Sem nota ainda", syntech: true, itens };
    const ja = porNumero.get(v.numero);
    if (ja) Object.assign(ja, dados, { data_compra: ja.data_compra || dados.data_compra, forma: ja.forma || d?.forma || "" }); // mantém a data do pedido da loja; forma: a da loja, senão a do Syntech
    else linhas.push({ numero: String(v.numero), forma: d?.forma || "", etapa: "", ...dados });
  }

  // pedido em aberto: em qual setor e fase da produção ele está (mesma leitura da Central de Pedidos)
  if (prodLinhas.length) {
    const prod = await resumoProducaoLote(env, prodLinhas).catch(() => new Map());
    const TXT: Record<string, string> = { aguardando_inicio: "aguardando início", iniciada: "em andamento", pausada: "pausada" };
    for (const l of linhas) {
      const r = prod.get(idDaLinha.get(l) || "");
      if (r && !l.data_nf && l.situacao !== "Cancelado" && l.situacao !== "Faturado") l.etapa = (r.setor ? nomeSetor(r.setor) + " · " : "") + (TXT[r.estado] || "");
    }
  }

  // dados extras dos pedidos da loja: representante, previsão de entrega, origem
  const ids = [...idDaLinha.values()];
  if (ids.length) {
    const extra = new Map<string, { vendedor: string; data_entrega: string }>();
    for (let i = 0; i < ids.length; i += 80) {
      const bloco = ids.slice(i, i + 80);
      const { results } = await env.DB.prepare(`SELECT id, COALESCE(vendedor,'') AS vendedor, COALESCE(data_entrega,'') AS data_entrega FROM pedidos WHERE id IN (${bloco.map(() => "?").join(",")})`)
        .bind(...bloco).all<{ id: string; vendedor: string; data_entrega: string }>().catch(() => ({ results: [] as { id: string; vendedor: string; data_entrega: string }[] }));
      for (const r of results || []) extra.set(r.id, r);
    }
    for (const l of linhas) {
      const id = idDaLinha.get(l); if (!id) continue;
      const e = extra.get(id);
      l.pedido_id = id; l.representante = String(e?.vendedor || "").trim(); l.previsao = String(e?.data_entrega || "").slice(0, 10);
      l.origem = l.representante ? "Representante" : "Loja do cliente";
    }
  }
  for (const l of linhas) if (!l.pedido_id) l.origem = "Syntech";

  linhas.sort((a, b) => b.data_compra.localeCompare(a.data_compra) || Number(b.numero) - Number(a.numero));
  return linhas;
}
