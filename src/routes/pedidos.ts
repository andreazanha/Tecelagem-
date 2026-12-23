import { itensDoEnvio } from "../entrega-parcial";
import * as etiquetaImpressa from "../etiqueta-impressa";
import { equipamentoDe, origemDe as origemAcesso, travado, anotarTentativa, MSG_TRAVADO } from "../acesso";
import { medidaNoCadastro } from "../medida-cadastro";
import { travaForaDeLinha } from "../producao-especial";
import { temRomaneioPago } from "../pagamento-costura";
import { motivoDaRecusa } from "../reposicao-defeito";
import { confereNumerica } from "../acesso";
import { liberarReposicao, type Confirmacao } from "../reposicao-seguranca";
import { liberarNaExpedicao } from "../loja-producao";
import { consumoDosKits, tipoPeca } from "../loja-estoque";
import { classe, codigoDaPeca, nomeDaPeca, tipoDaPeca } from "../identificacao";
import { biparEtiqueta, substituirNaUnidade, exigeEtiqueta, gravarExigeEtiqueta, saiDoEstoque, temReceita, ehKtEd, numeroEtiqueta } from "../estoque-etiqueta";
import { registrar, registrarAbertura } from "../pedido-historico";

// Histórico do pedido: quem abriu o PDF. Na PRÉVIA (pedidos ainda juntos, ids separados por vírgula) vale para cada pedido da lista.
async function abriuPdf(c: import("hono").Context, id: string, rotulo: string): Promise<void> {
  try {
    const nome = (await usuarioLogado(c.env as Env, c))?.nome || null;
    const ids = id === "previa" ? (c.req.query("ids") || "").split(",").map((x) => x.trim()).filter(Boolean) : [id];
    for (const pid of ids) await registrarAbertura(c.env as Env, pid, "pdf", "PDF aberto: " + rotulo, nome);
  } catch { /* o histórico nunca bloqueia a impressão */ }
}
import { Hono } from "hono";
import { extractText, getDocumentProxy } from "unpdf";
import type { Env } from "../index";
import { parsePedido } from "../parser";
import { exigirFuncao, exigirAlgumaFuncao, permissoesDoUsuario } from "../permissoes";
import { conferirSenha, ehHash } from "../senha-hash";
import { loginBloqueado, loginRegistrarFalha, loginLimpar } from "./loja";
import { usuarioLogado } from "../sessao";

// Funções que podem conferir/bipar a expedição: o operador da Expedição, quem
// imprime etiquetas e o gestor de pedidos (admin passa por cima de tudo).
const FUNCOES_CONFERENCIA = ["expedicao.fase", "expedicao.etiquetas", "pedidos"];
import {
  classificar,
  criarCatalogo,
  ehKit,
  agrupar,
  juntarCapaAlmofadaBlocos,
  conferirItens,
  romaneioTassel, tabelaDeTasseis,
  norm,
  resolverModelo,
  type ItemBase,
  type Catalogo,
} from "../classificar";
import { carregarComposicoes, formatarComposicao } from "../composicao";
import { gerarPdfParte, gerarPdfCliente, gerarPdfSeparacao, mergePdfs, numerarPaginas, gerarRomaneioTassel, type PedidoInfo, type SepGrupo, type SepLinha } from "../pdf";
import { marcarPecasDosKits } from "../pecas-kit";
import { fotosProdutoDoPedido, completarFotosPeloCatalogo } from "../catalogo-fotos";
import { gerarDocSite } from "./integracao";
import { capacidades } from "../central-perm";
import { enviarPushNovoPedido, enviarPush } from "../push-send";
import { baixaProntaEntrega, estornarProntaEntrega, localizacaoProducao, cadastrarProdutosDoPedido } from "./produtos";
import { consumoDoPedido, baixarPorPedido, estornarPedido } from "../estoque-baixa";
import { ehClienteInterno } from "./funil";
import { limparVendedor } from "./comercial";
import { comIdentCliente } from "../cliente-razao";

export const pedidos = new Hono<{ Bindings: Env }>();

function br(iso?: string | null): string {
  if (!iso) return "—";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}
// Monta o endereço do cliente numa linha só pro cabeçalho da Ordem de Produção:
// "logradouro, número - complemento - bairro" (pula o que estiver vazio).
// Pedido que volta do Syntech (ou a cópia da loja para a produção) não traz o vínculo com o cadastro:
// acha o cliente pelo pedido do catálogo de mesmo número e, por fim, pelo nome exato (que é único no cadastro).
async function clienteDoPedido(env: Env, ped: Record<string, string>): Promise<string | null> {
  if (ped.cliente_id) return ped.cliente_id;
  // Identificador confiável primeiro: código do cliente no Syntech, depois CNPJ (nunca por semelhança de nome).
  if (ped.cliente_codigo) { const r = await env.DB.prepare("SELECT id FROM clientes WHERE codigo_erp = ? LIMIT 2").bind(String(ped.cliente_codigo)).all<{ id: string }>(); if (r.results.length === 1) return r.results[0].id; }
  const doc = String(ped.cliente_cnpj || "").replace(/\D/g, "");
  if (doc.length >= 11) { const r = await env.DB.prepare("SELECT id FROM clientes WHERE REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'-',''),'/','') = ? LIMIT 2").bind(doc).all<{ id: string }>(); if (r.results.length === 1) return r.results[0].id; }
  const nome = String(ped.cliente_nome || "").trim();
  if (!nome) return null;
  const loja = ped.numero_erp ? await env.DB.prepare(
    "SELECT cliente_id FROM pedidos WHERE canal='loja_b2b' AND CAST(erp_numero AS TEXT)=? AND cliente_id IS NOT NULL AND UPPER(TRIM(cliente_nome))=UPPER(?) ORDER BY created_at DESC LIMIT 1"
  ).bind(String(ped.numero_erp), nome).first<{ cliente_id: string }>() : null;
  if (loja) return loja.cliente_id;
  return (await env.DB.prepare("SELECT id FROM clientes WHERE nome = ?").bind(nome).first<{ id: string }>())?.id ?? null;
}

function enderecoLinha(
  cli?: { endereco?: string | null; numero?: string | null; complemento?: string | null; bairro?: string | null } | null
): string {
  if (!cli) return "";
  const rua = [cli.endereco, cli.numero].map((s) => (s || "").trim()).filter(Boolean).join(", ");
  return [rua, (cli.complemento || "").trim(), (cli.bairro || "").trim()].filter(Boolean).join(" - ");
}
export async function catalogos(env: Env): Promise<Catalogo> {
  // Os 12 modelos base da Parte 1 entram sempre; o catálogo do banco (tela de Cadastros)
  // sobrescreve parte/composição/código. O código (ref) permite casar o modelo pela grade.
  const m = await env.DB.prepare(
    "SELECT nome, parte, composicao, ref, tassel_peseira, tassel_almofada, pronta_entrega FROM modelos"
  ).all<{
    nome: string;
    parte: number;
    composicao: string | null;
    ref: string | null;
    tassel_peseira: number | null;
    tassel_almofada: number | null;
  }>();
  return criarCatalogo(m.results, await carregarComposicoes(env));
}

// Tabela de valores de tassel → `${COR}|${TAM}` -> valor (mão de obra por tassel).
async function tabelaTassel(env: Env): Promise<Record<string, number>> {
  const { results } = await env.DB.prepare("SELECT cor, tamanho, valor FROM tasseis").all<{
    cor: string;
    tamanho: string;
    valor: number;
  }>();
  return tabelaDeTasseis(results);
}

// Cores cadastradas → mapa NOME(maiúsculo) -> { hex, foto } para a bolinha de cor do PDF.
// Só busca a foto (R2) das cores realmente usadas no pedido.
async function coresParaPdf(
  env: Env,
  usadas: Set<string>
): Promise<Record<string, { hex?: string; foto?: Uint8Array }>> {
  const { results } = await env.DB.prepare(
    "SELECT nome, hex, foto_key FROM cores"
  ).all<{ nome: string; hex: string | null; foto_key: string | null }>();
  const m: Record<string, { hex?: string; foto?: Uint8Array }> = {};
  for (const r of results) {
    const key = (r.nome || "").trim().toUpperCase();
    if (!usadas.has(key)) continue;
    const entry: { hex?: string; foto?: Uint8Array } = {};
    if (r.hex) entry.hex = r.hex;
    if (r.foto_key) {
      const obj = await env.BUCKET.get(r.foto_key);
      if (obj) entry.foto = new Uint8Array(await obj.arrayBuffer());
    }
    if (entry.hex || entry.foto) m[key] = entry;
  }
  return m;
}
function coresUsadas(itens: { cor_grade?: string | null }[]): Set<string> {
  return new Set(itens.map((i) => (i.cor_grade || "").trim().toUpperCase()).filter(Boolean));
}
// Anexa aos blocos (SÓ do PDF da tecelagem) as guias de fio da combinação de cores casada:
// combinação cujo NOME bate com a cor do pedido (bloco.cor). Ex.: pedido cor "Tropical" →
// mostra GF4 Verde · GF5 Marrom · GF6 Amarelo. Casa por nome normalizado (acento/caixa).
async function anexarCombinacoes(env: Env, blocos: { modelo: string; cor: string; guias?: { guia: string; cor: string }[] }[]): Promise<void> {
  if (!blocos.length) return;
  const { results } = await env.DB.prepare(
    `SELECT mc.modelo_nome, mc.nome AS combo, g.guia, g.cor_nome
       FROM modelo_combinacoes mc
       JOIN modelo_combinacao_guias g ON g.combinacao_id = mc.id
      ORDER BY mc.modelo_nome, mc.nome, g.ordem`
  ).all<{ modelo_nome: string; combo: string; guia: string; cor_nome: string }>();
  if (!results.length) return;
  const map = new Map<string, { guia: string; cor: string }[]>();
  for (const r of results) {
    const k = norm(r.modelo_nome) + "::" + norm(r.combo);
    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push({ guia: r.guia, cor: r.cor_nome });
  }
  for (const b of blocos) {
    const g = map.get(norm(b.modelo) + "::" + norm(b.cor));
    if (g && g.length) b.guias = g;
  }
}

type Job = { tipo: string; label: string; banda: "gold" | "green"; sub: string; blocos: ReturnType<typeof classificar>["kits"]; noMerge?: boolean; modo?: "producao" | "revisao" };
// Jobs das PARTES (1/2/Única). A Pronta Entrega (kit) é montada à parte (buildPEJobs),
// pois pode ser dividida em JUNTO/SEPARADO por pedido.
function montarJobs(cl: ReturnType<typeof classificar>): Job[] {
  const jobs: Job[] = [];
  const subProd = "Produção / Tecelagem";
  if (cl.modo === "unica") {
    jobs.push({ tipo: "parte-unica", label: "PARTE ÚNICA", banda: "gold", sub: subProd, blocos: cl.parteUnica! });
  } else {
    jobs.push({ tipo: "parte-1", label: "PARTE 1", banda: "gold", sub: subProd, blocos: cl.parte1! });
    jobs.push({ tipo: "parte-2", label: "PARTE 2", banda: "gold", sub: subProd, blocos: cl.parte2! });
  }
  // não gera PDF de uma parte vazia (ex.: só Parte 1 → não cria Parte 2 em branco)
  return jobs.filter((j) => j.blocos.length > 0);
}

// Documentos de REVISÃO (separação/conferência). Diferente da Tecelagem: a revisão
// enxerga o que foi VENDIDO, então capa e almofada ficam SEPARADAS (noMerge=true) e as
// colunas viram "Separado [ ]" / "Revisado [ ]" (modo="revisao"). Nunca vão pra Tecelagem.
function montarJobsRevisao(cl: ReturnType<typeof classificar>): Job[] {
  const jobs: Job[] = [];
  // Revisão Produção: Parte 1 + Parte 2 reunidas num ÚNICO documento do pedido.
  const prod = cl.modo === "unica" ? cl.parteUnica || [] : [...(cl.parte1 || []), ...(cl.parte2 || [])];
  if (prod.length)
    jobs.push({ tipo: "revisao-producao", label: "REVISÃO", banda: "gold", sub: "Revisão · Produção (Parte 1 + Parte 2)", blocos: prod, noMerge: true, modo: "revisao" });
  // A Revisão de Pronta Entrega é montada à parte (buildRevisaoPEJobs), 1 doc por pedido.
  return jobs;
}

const origemDe = (it: ItemBase, baseNum: string) => (it.origem || "").trim() || baseNum;

// Agrupa itens por PEDIDO DE ORIGEM. A pronta entrega NUNCA mistura clientes/pedidos:
// cada pedido de origem gera seu próprio documento. Pedido único mantém o tipo fixo.
function porOrigemPE(kitItens: ItemBase[], baseNum: string): { origem: string; itens: ItemBase[] }[] {
  const map = new Map<string, ItemBase[]>();
  const ordem: string[] = [];
  for (const it of kitItens) {
    const o = origemDe(it, baseNum);
    if (!map.has(o)) { map.set(o, []); ordem.push(o); }
    map.get(o)!.push(it);
  }
  return ordem.map((o) => ({ origem: o, itens: map.get(o)! }));
}
const sufOrigemPE = (origem: string, umaSo: boolean) => (umaSo ? "" : `-${origem.replace(/[^a-zA-Z0-9]/g, "")}`);

// Pronta Entrega (ENVIO) por pedido: JUNTO ou SEPARADO conforme a escolha de cada pedido
// (entregas[numero]). Numa explosão, 1 documento POR PEDIDO (nunca mistura clientes).
function buildPEJobs(
  kitItens: ItemBase[],
  entregas: Record<string, string>,
  defOpt: "junto" | "separado",
  cat: Catalogo,
  baseNum: string,
  temProd = true // misto: mostra "Entregar JUNTO/SEPARADO"; só pronta entrega: não há com o que ir junto
): Job[] {
  if (kitItens.length === 0) return [];
  const grupos = porOrigemPE(kitItens, baseNum);
  const umaSo = grupos.length <= 1;
  const jobs: Job[] = [];
  for (const { origem, itens } of grupos) {
    const separado = (entregas[origem] ?? defOpt) === "separado";
    const tipo = (separado ? "pronta-entrega-sep" : "pronta-entrega") + sufOrigemPE(origem, umaSo);
    jobs.push({
      tipo,
      label: "PRONTA ENTREGA",
      banda: "green",
      // Pedido SÓ de pronta entrega: não tem produção pra "ir junto/separado" — tira esse texto.
      sub: temProd
        ? `Pronta Entrega · ${separado ? "Entregar SEPARADO (antecipado)" : "Entregar JUNTO com o pedido"} — Pedido ${origem}`
        : `Pronta Entrega — Pedido ${origem}`,
      blocos: agrupar(itens, cat),
    });
  }
  return jobs.filter((j) => j.blocos.length > 0);
}

// Revisão de PRONTA ENTREGA (separação/conferência), SEMPRE separada por pedido/cliente.
// Numa explosão, 1 documento por pedido de origem. Colunas Separado/Revisado (modo revisão).
function buildRevisaoPEJobs(kitItens: ItemBase[], cat: Catalogo, baseNum: string): Job[] {
  if (kitItens.length === 0) return [];
  const grupos = porOrigemPE(kitItens, baseNum);
  const umaSo = grupos.length <= 1;
  return grupos
    .map(({ origem, itens }) => ({
      tipo: "revisao-pe" + sufOrigemPE(origem, umaSo),
      label: "REVISÃO P.E.",
      banda: "green" as const,
      sub: `Revisão · Pronta Entrega (KT / ED) — Pedido ${origem}`,
      blocos: agrupar(itens, cat),
      noMerge: true,
      modo: "revisao" as const,
    }))
    .filter((j) => j.blocos.length > 0);
}

// IMPORTAR PDF → extrai texto (PDF digital) ou OCR (Workers AI) → devolve sugestão
// NÃO cria o pedido: o usuário confere/corrige no formulário e salva.
pedidos.post("/importar", async (c) => {
  const g = await exigirFuncao(c, "pedido.importar"); if ("erro" in g) return g.erro;
  const body = await c.req.parseBody();
  const file = body["file"];
  if (!(file instanceof File)) return c.json({ error: "arquivo ausente" }, 400);

  const buf = new Uint8Array(await file.arrayBuffer());
  let texto = "";
  let metodo: "texto" | "ocr" | "nenhum" = "nenhum";

  // 1) PDF digital: extração de texto
  try {
    const pdf = await getDocumentProxy(buf);
    const r = await extractText(pdf, { mergePages: true });
    texto = (Array.isArray(r.text) ? r.text.join("\n") : r.text || "").trim();
    if (texto.length >= 20) metodo = "texto";
  } catch {
    /* segue para OCR */
  }

  // 2) PDF escaneado: OCR via Workers AI (toMarkdown)
  if (texto.length < 20 && (c.env.AI as unknown as { toMarkdown?: unknown })?.toMarkdown) {
    try {
      const res: any = await (c.env.AI as any).toMarkdown([
        {
          name: file.name || "pedido.pdf",
          blob: new Blob([buf], { type: file.type || "application/pdf" }),
        },
      ]);
      const md = Array.isArray(res) ? res[0]?.data : res?.data;
      if (md) {
        texto = String(md).trim();
        metodo = "ocr";
      }
    } catch {
      /* mantém vazio */
    }
  }

  const sugestao = parsePedido(texto);
  return c.json({ ...sugestao, metodo });
});

// PRÉVIA do PDF de produção SEM criar o pedido: gera todas as partes e junta num único
// arquivo (várias páginas) para visualizar antes de salvar.
pedidos.post("/previa", async (c) => {
  type PreviaIn = PedidoIn & { kit?: string; entregas?: Record<string, string> };
  const b = await c.req.json<PreviaIn>().catch(() => ({}) as PreviaIn);
  const itens: ItemBase[] = (b.itens || [])
    .filter((it) => (it.produto || "").trim())
    .map((it) => ({
      produto: (it.produto || "").trim(),
      ref: it.ref || null,
      cor_grade: it.cor_grade || null,
      tamanho: it.tamanho || null,
      qtd: Math.max(0, Math.trunc(Number(it.qtd) || 0)),
      parte: it.parte || "unico",
      kit: it.kit ? 1 : 0,
      origem: it.origem || null,
    }));
  if (itens.length === 0) return c.json({ error: "adicione ao menos um item para visualizar" }, 400);

  const modelos = await catalogos(c.env);
  const cl = classificar(itens, modelos);
  const kitOpt = b.kit === "separado" ? "separado" : "junto";
  const baseNum = (b.numero_erp || "").trim() || "PRÉVIA";
  const info: PedidoInfo = {
    cliente: (b.cliente_nome || "—").trim() || "—",
    representante: (b.vendedor || "—").trim() || "—",
    numero: baseNum,
    emissao: br(b.data_pedido || null),
    entrega: br(b.data_entrega || null),
    observacao: b.observacao || "",
    cidadeUf: [b.cliente_cidade, b.cliente_uf].map((s) => (s || "").trim()).filter(Boolean).join(" - "),
  };

  const cores = await coresParaPdf(c.env, coresUsadas(itens));
  const kitItens = itens.filter((it) => ehKit(it, modelos));
  const temProd = itens.some((it) => !ehKit(it, modelos));
  const jobs = [
    ...montarJobs(cl),
    ...buildPEJobs(kitItens, b.entregas || {}, kitOpt, modelos, baseNum, temProd),
    ...montarJobsRevisao(cl),
    ...buildRevisaoPEJobs(kitItens, modelos, baseNum),
  ];
  for (const job of jobs) await anexarCombinacoes(c.env, job.blocos);
  const partes: Uint8Array[] = [];
  let modoAnterior = "";
  for (const job of jobs) {
    const codigo = codigoParte(baseNum, TIPOS_PDF[job.tipo]?.suf ?? "");
    const blocosFinais = job.noMerge ? job.blocos : juntarCapaAlmofadaBlocos(job.blocos);
    // TECELAGEM junta capa+almofada; REVISÃO mantém separado.
    await marcarPecasDosKits(c.env, blocosFinais);
    const modoDoc = (job.modo ?? "producao") + job.banda; // cabeçalho de novo só quando muda o tipo de documento
    partes.push(await gerarPdfParte(job.label, job.sub, job.banda, { ...info, numero: codigo }, blocosFinais, cores, job.modo ?? "producao", modoDoc === modoAnterior));
    modoAnterior = modoDoc;
  }
  const pdf = await numerarPaginas(await mergePdfs(partes), "Pedido " + baseNum);
  return new Response(pdf, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="previa-${baseNum}.pdf"`,
    },
  });
});

const TIPOS = ["unico", "unico_pe", "p1p2", "p1p2_pe", "estoque", "pronta_entrega"];
const PARTES = ["unico", "p1", "p2", "kit", "pe", "estoque"];

interface ItemIn {
  produto?: string;
  ref?: string;
  cor_grade?: string;
  tamanho?: string;
  qtd?: number | string;
  parte?: string;
  kit?: boolean;
  origem?: string;
  origem_cliente?: string;
  valor_unit?: number | string;
}
interface PedidoIn {
  numero_erp?: string;
  cliente_nome?: string;
  cliente_cnpj?: string;
  cliente_cidade?: string;
  cliente_uf?: string;
  cliente_fone?: string;
  vendedor?: string;
  codigo_terceiro?: string;
  tipo?: string;
  entrega_pe?: string | null;
  reposicao?: boolean;
  data_pedido?: string;
  data_entrega?: string;
  data_tecelagem?: string;
  observacao?: string;
  itens?: ItemIn[];
}

// Cria/atualiza o cliente a partir do pedido. Cliente novo entra com os dados
// lidos do PDF; cliente existente só ganha campos que ainda estavam vazios
// (COALESCE do valor atual primeiro — nunca sobrescreve o que já foi cadastrado).
function upsertClienteDoPedido(env: Env, nome: string, b: PedidoIn): D1PreparedStatement {
  const cnpj = (b.cliente_cnpj || "").trim() || null;
  const cidade = (b.cliente_cidade || "").trim() || null;
  const uf = (b.cliente_uf || "").trim().toUpperCase().slice(0, 2) || null;
  const whatsapp = (b.cliente_fone || "").replace(/\D/g, "") || null;
  const representante = limparVendedor(b.vendedor) || null;
  return env.DB.prepare(
    `INSERT INTO clientes (id, nome, cnpj, cidade, uf, whatsapp, representante)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(nome) DO UPDATE SET
       cnpj = COALESCE(clientes.cnpj, NULLIF(excluded.cnpj, '')),
       cidade = COALESCE(clientes.cidade, NULLIF(excluded.cidade, '')),
       uf = COALESCE(clientes.uf, NULLIF(excluded.uf, '')),
       whatsapp = COALESCE(clientes.whatsapp, NULLIF(excluded.whatsapp, '')),
       representante = COALESCE(clientes.representante, NULLIF(excluded.representante, ''))`
  ).bind(crypto.randomUUID(), nome, cnpj, cidade, uf, whatsapp, representante);
}

// Próximo código pai da EXPLOSÃO: o MENOR número livre entre as explosões que existem.
// Regra do cliente: excluir uma explosão antes de iniciar a produção "devolve" o número
// (a próxima explosão reaproveita o menor livre — 001, 002, ...). Explosões que continuam
// existindo (inclusive as que já iniciaram) mantêm o número reservado, então nunca colidem.
export async function proximoCodigoPai(env: Env): Promise<string> {
  const { results } = await env.DB.prepare(
    "SELECT codigo_pai FROM pedidos WHERE codigo_pai IS NOT NULL AND TRIM(codigo_pai) <> ''"
  ).all<{ codigo_pai: string }>();
  const usados = new Set<number>();
  for (const r of results) {
    const n = parseInt(String(r.codigo_pai).replace(/\D/g, ""), 10); // aceita "OP-1018" (legado) e "001"
    if (Number.isFinite(n) && n > 0) usados.add(n);
  }
  let n = 1;
  while (usados.has(n)) n++;
  return String(n).padStart(3, "0");
}

// Backfill: pedidos consolidados (vários números) sem código pai ganham um agora.
async function garantirCodigoPai(env: Env) {
  const { results } = await env.DB.prepare(
    "SELECT id FROM pedidos WHERE codigo_pai IS NULL AND numero_erp LIKE '%,%' ORDER BY created_at, rowid"
  ).all<{ id: string }>();
  for (const r of results) {
    const cod = await proximoCodigoPai(env); // recalcula a cada um (o anterior já entra na conta)
    await env.DB.prepare("UPDATE pedidos SET codigo_pai = ? WHERE id = ?").bind(cod, r.id).run();
  }
}

// LISTA
pedidos.get("/", async (c) => {
  await garantirCodigoPai(c.env);
  const { results } = await c.env.DB.prepare(
    `SELECT p.*,
            (SELECT COUNT(*)             FROM pedido_itens i WHERE i.pedido_id = p.id) AS itens,
            (SELECT COALESCE(SUM(qtd),0) FROM pedido_itens i WHERE i.pedido_id = p.id) AS pecas
       FROM pedidos p
      WHERE COALESCE(p.status, '') NOT IN ('aguardando_aprovacao', 'aguardando_explosao', 'excluido')
   ORDER BY p.created_at DESC`
  ).all();
  return c.json(results);
});

// ── AVISOS do PCP por setor (popup ao INICIAR um card do pedido naquele setor) ────
pedidos.get("/:id/avisos", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, setor, texto, criado_em FROM pedido_avisos WHERE pedido_id = ? ORDER BY setor, criado_em"
  ).bind(c.req.param("id")).all();
  return c.json(results);
});
pedidos.post("/:id/avisos", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const b = await c.req.json<{ setor?: string; texto?: string }>().catch(() => ({}) as { setor?: string; texto?: string });
  const setor = (b.setor || "").trim().toLowerCase();
  const texto = (b.texto || "").trim();
  if (!setor || !texto) return c.json({ error: "setor_e_texto_obrigatorios" }, 400);
  const aid = crypto.randomUUID();
  await c.env.DB.prepare("INSERT INTO pedido_avisos (id, pedido_id, setor, texto, criado_por) VALUES (?, ?, ?, ?, ?)")
    .bind(aid, id, setor, texto, g.u?.nome || null).run();
  return c.json({ id: aid, setor, texto }, 201);
});
pedidos.delete("/:id/avisos/:avisoId", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  await c.env.DB.prepare("DELETE FROM pedido_avisos WHERE id = ? AND pedido_id = ?")
    .bind(c.req.param("avisoId"), c.req.param("id")).run();
  return c.json({ ok: true });
});

// DETALHE
// Atualiza o código de terceiro (código interno do cliente) do pedido.
pedidos.post("/:id/codigo-terceiro", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["pedidos", "pedido.editar"]); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const b = await c.req.json<{ codigo?: string }>().catch(() => ({}) as { codigo?: string });
  const codigo = (b.codigo || "").trim() || null;
  await c.env.DB.prepare("UPDATE pedidos SET codigo_terceiro = ? WHERE id = ?").bind(codigo, id).run();
  return c.json({ ok: true, codigo_terceiro: codigo });
});

// Etiquetas de um ou mais pedidos (para impressão em A4): uma linha por item de
// PRODUÇÃO (pronta-entrega/estoque fica de fora — kit=1). Cada item vale `qtd`
// etiquetas (o front expande por peça). Composição: a do Syntech pelo CÓDIGO (mesma regra da ficha de
// produção); só sem código no Syntech vale a do cadastro do modelo. Nunca se supõe um fio.
// Etiquetas de código de barras e de costura: o que já saiu e o registro de cada impressão.
pedidos.get("/etiquetas/impressas", async (c) => {
  const ids = (c.req.query("ids") || "").split(",").map((s) => s.trim()).filter(Boolean);
  return c.json(await etiquetaImpressa.impressas(c.env, ids));
});
pedidos.post("/etiquetas/imprimir", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sem_login", msg: "Entre no sistema." }, 401);
  const b = await c.req.json<{ tipo?: string; itens?: etiquetaImpressa.ItemImpressao[]; senha?: string }>().catch(() => ({} as { tipo?: string; itens?: etiquetaImpressa.ItemImpressao[]; senha?: string }));
  const itens = (Array.isArray(b.itens) ? b.itens : []).filter((i) => i && i.uid && i.pedido_id);
  if ((b.tipo !== "barras" && b.tipo !== "costura") || !itens.length) return c.json({ error: "invalido", msg: "Nada para imprimir." }, 400);
  let master: string | null = null;
  if (b.senha) {
    const origem = origemAcesso(c, await equipamentoDe(c.env, c)), chave = "reimpressao:etiqueta";
    if (await travado(c.env, chave, origem)) return c.json({ error: "travado", msg: MSG_TRAVADO }, 429);
    master = await etiquetaImpressa.masterDaSenha(c.env, b.senha);
    await anotarTentativa(c.env, chave, origem, !!master, "senha_master");
    if (!master) return c.json({ error: "senha_invalida", msg: "Senha do master incorreta. Nada foi impresso." }, 403);
  }
  const r = await etiquetaImpressa.registrarImpressao(c.env, b.tipo, itens, u.nome || null, master);
  return r.ok ? c.json({ ok: true }) : c.json({ error: "ja_impressa", ja: r.jaImpressas, msg: "Etiqueta já impressa. Só com a senha do master." }, 409);
});

pedidos.get("/etiquetas", async (c) => {
  const ids = (c.req.query("ids") || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!ids.length) return c.json([]);
  const ph = ids.map(() => "?").join(",");
  const { results } = await c.env.DB.prepare(
    `SELECT i.pedido_id AS pedido_id, p.numero_erp AS pedido, p.cliente_nome AS cliente, p.cliente_cnpj AS doc,
            i.produto AS modelo, i.tamanho, i.cor_grade AS cor, i.qtd, m.composicao AS composicao,
            i.ref AS ref, COALESCE(i.kit, 0) AS kit
       FROM pedido_itens i
       JOIN pedidos p ON p.id = i.pedido_id
       LEFT JOIN modelos m ON m.nome = i.produto
      WHERE i.pedido_id IN (${ph}) AND i.qtd > 0
      ORDER BY COALESCE(i.kit,0), p.numero_erp, i.produto, i.tamanho, i.cor_grade`
  ).bind(...ids).all<{ ref: string | null; composicao: string | null }>();
  const doSyntech = new Map<string, string>();
  for (const r of await carregarComposicoes(c.env)) if (r.composicao) doSyntech.set(String(r.ref || "").trim().toUpperCase(), r.composicao);
  const kitsRec = await consumoDosKits(c.env);
  // HISTÓRICO do pedido: quem gerou as etiquetas para impressão e quando (uma linha por pedido; repetição do mesmo usuário em 3 min não duplica)
  try {
    const u = await usuarioLogado(c.env, c);
    const porPed = new Map<string, { n: number; det: string[] }>();
    for (const r of results as unknown as { pedido_id: string; qtd: number; kit: number; modelo: string; tamanho: string | null; cor: string | null; ref: string | null }[]) if (!Number(r.kit)) {
      const x = porPed.get(r.pedido_id) || { n: 0, det: [] };
      x.n += Number(r.qtd) || 0; x.det.push((Number(r.qtd) || 0) + " × " + [r.ref, r.modelo, r.tamanho, r.cor].filter(Boolean).join(" "));
      porPed.set(r.pedido_id, x);
    }
    for (const [pid, { n, det }] of porPed) {
      const rec = await c.env.DB.prepare("SELECT 1 AS x FROM pedido_historico WHERE pedido_id=? AND tipo='etiquetas' AND COALESCE(usuario,'')=? AND em > datetime('now','-3 minutes') LIMIT 1").bind(pid, u?.nome || "").first();
      if (!rec) await registrar(c.env, pid, "etiquetas", "Etiquetas geradas para impressão (" + n + " peça" + (n === 1 ? "" : "s") + "): " + det.join("; "), u?.nome || null);
    }
  } catch { /* o histórico nunca bloqueia a impressão */ }
  return c.json(results.map((r) => {
    const syn = doSyntech.get(String(r.ref || "").trim().toUpperCase());
    // KT/ED SEM receita de kit é peça AVULSA do estoque (ex.: ED1058-P): etiqueta com o nome do produto, nunca "Kit …"
    const kit = (r as unknown as { kit?: number }).kit && ehKtEd(r.ref) && !temReceita(kitsRec, r.ref) ? 0 : (r as unknown as { kit?: number }).kit;
    return { ...r, kit, composicao: formatarComposicao(syn ?? r.composicao) || null };
  }));
});

// ─────────────────────────────────────────────────────────────────────────────
// CONFERÊNCIA DE EXPEDIÇÃO (bipagem peça a peça) — controle 100% INTERNO.
// Cada peça física do pedido ganha um CÓDIGO ÚNICO (ex.: "000022-003"). Na
// Expedição o operador bipa peça por peça; cada código conta UMA vez só — não
// adianta pegar uma peça e bipar várias — e o pedido só fecha quando TODAS as
// peças distintas forem bipadas. NADA disto é escrito no Syntech.
// ─────────────────────────────────────────────────────────────────────────────

function pcFmt(s: string): string { return (s || "").replace(/[xX]/g, "×").replace(/\./g, ",").trim(); }
function pcKitNome(produto: string): string {
  const p = (produto || "").replace(/^\s*KIT\s+/i, "").trim();
  const nome = (p.match(/^([^\s+]+)/)?.[1] || p);
  return "Kit " + nome.toLowerCase().replace(/(^|[^\p{L}\p{N}])(\p{L})/gu, (_m, a, ch) => a + ch.toUpperCase());
}
// Peças de um kit = 1 principal (peseira/manta) + N almofadas/capas ("+2-55X35").
function pcKitPecas(produto: string, tamanho: string | null): { tipo: string; tamanho: string }[] {
  const nome = (produto || "").toUpperCase();
  const pecas: { tipo: string; tamanho: string }[] = [];
  const mainSize = (tamanho || "").trim();
  // sem receita no Syntech não há código da peça principal: o tipo não é adivinhado pela medida
  if (mainSize) pecas.push({ tipo: "Peça principal", tamanho: pcFmt(mainSize) });
  const count = parseInt(nome.match(/\+\s*(\d+)/)?.[1] || "0", 10);
  const almSize = (nome.match(/\+\s*\d+\s*-?\s*(\d[\d.,]*\s*X\s*\d[\d.,]*)/i)?.[1] || "").replace(/\s+/g, "");
  const vazio = /\bCAPA\b/.test(nome) || /S\/\s*ENCH/.test(nome) || /\bSEM\s+ENCH/.test(nome);
  const almTipo = vazio ? "Capa" : "Almofada";
  if (almSize && count) for (let i = 0; i < count; i++) pecas.push({ tipo: almTipo, tamanho: pcFmt(almSize) });
  return pecas.length ? pecas : [{ tipo: "Peça", tamanho: pcFmt(mainSize) }];
}

// Peças de um kit pela receita do Syntech (capa, peseira, almofada…), com a medida de cada uma.
async function pecasDaReceita(env: Env, kitRef: string): Promise<{ tipo: string; tamanho: string; ref?: string; nome?: string }[]> {
  const { results } = await env.DB.prepare(
    "SELECT r.componente_ref AS comp, r.quantidade AS q, r.tamanho AS tam, p.nome AS nome, p.tamanhos AS tamanhos FROM erp_kit_receita r LEFT JOIN erp_produtos p ON p.ref=r.componente_ref WHERE upper(r.kit_ref)=upper(?) ORDER BY r.componente_ref"
  ).bind(kitRef).all<{ comp: string; q: number; tam: string | null; nome: string | null; tamanhos: string | null }>();
  const out: { tipo: string; tamanho: string; ref: string; nome: string }[] = [];
  for (const r of results || []) {
    let medida = String(r.tam || "").trim();
    try { const m = (JSON.parse(r.tamanhos || "[]") as { tamanho?: string; medida?: string }[]).find((x) => String(x.tamanho || "").trim().toLowerCase() === medida.toLowerCase()); if (m?.medida && m.medida.length <= 14) medida = m.medida; } catch { /* fica o código */ }
    // regra única: o código da peça (P, M, C, A) e, sem letra, o nome do cadastro
    const tipo = tipoDaPeca(r.comp, r.nome).tipo || "Peça";
    for (let i = 0; i < Math.max(1, Math.trunc(Number(r.q) || 1)); i++) out.push({ tipo, tamanho: pcFmt(medida), ref: String(r.comp || "").trim().toUpperCase(), nome: String(r.nome || "").trim() });
  }
  // Ordem fixa dos códigos do kit: a peça PRINCIPAL (peseira/manta) vem primeiro, depois almofadas/capas — a mesma ordem das
  // etiquetas já impressas e coladas. NÃO mudar sem refazer as etiquetas (o código de cada peça depende desta ordem).
  const principal = (t: string) => (t === "Capa" || t === "Almofada" ? 1 : 0);
  out.sort((x, y) => principal(x.tipo) - principal(y.tipo));
  return out;
}

type Unidade = { nivel: "kit" | "peca"; grupo: number | null; produto: string; ref: string | null; cor: string | null; tamanho: string; tipo: string; componente_ref?: string | null; componente_nome?: string | null };

// Na fase Separação, quem trabalha nela (envia o pedido adiante) ou tem a tela de Estoque também confere e bipa; a Expedição segue como era.
const funcoesDaFase = (fase: unknown) => (fase === "separacao" ? [...FUNCOES_CONFERENCIA, "producao.enviar", "estoque"] : FUNCOES_CONFERENCIA);

// Monta as unidades do pedido para a bipagem (gera uma vez, serve às duas fases):
//  • SEPARAÇÃO bipa o que SAI DO ESTOQUE: o KIT inteiro (1 unidade) + cada AVULSA.
//  • EXPEDIÇÃO bipa cada PEÇA física (kit explodido em peseira/almofadas + avulsas).
// Kit → 1 'kit' (separação) + N 'peca' (expedição). Avulsa → 1 'peca' (as duas fases).
export async function unidadesEsperadas(env: Env, pedidoId: string, itensOverride?: { produto: string; ref: string | null; cor: string | null; tamanho: string | null; qtd: number; kit: number }[]) {
  const ped = await env.DB.prepare(
    "SELECT id, numero_erp, cliente_nome FROM pedidos WHERE id = ?"
  ).bind(pedidoId).first<{ id: string; numero_erp: string | null; cliente_nome: string | null }>();
  if (!ped) return null;
  const results = itensOverride || (await env.DB.prepare(
    `SELECT produto, ref, cor_grade AS cor, tamanho, qtd, COALESCE(kit,0) AS kit
       FROM pedido_itens WHERE pedido_id = ? AND qtd > 0
      ORDER BY COALESCE(kit,0), produto, tamanho, cor_grade`
  ).bind(pedidoId).all<{ produto: string; ref: string | null; cor: string | null; tamanho: string | null; qtd: number; kit: number }>()).results;
  const unidades: Unidade[] = [];
  let kitN = 0;
  const kits = await consumoDosKits(env);
  for (const it of results) {
    const q = Math.max(0, Math.trunc(Number(it.qtd) || 0));
    const daReceita = temReceita(kits, it.ref) ? await pecasDaReceita(env, String(it.ref)) : [];
    // kit = tem receita no Syntech; sem receita, KT/ED é peça avulsa do estoque (uma etiqueta do começo ao fim)
    if (daReceita.length || (it.kit && !ehKtEd(it.ref))) {
      const nome = pcKitNome(it.produto);
      const pecas: { tipo: string; tamanho: string; ref?: string; nome?: string }[] = daReceita.length ? daReceita
        // kit (código pai) sem composição no Syntech: nunca se deduzem as peças pelo nome. Fica UM item por kit, sinalizado, para a conferência.
        : classe(it.ref) === "kit_pai" ? [{ tipo: "Kit sem composição", tamanho: pcFmt((it.tamanho || "").trim()) }]
        : pcKitPecas(it.produto, it.tamanho);
      const medida = daReceita.length ? daReceita.map((x) => x.tamanho).filter((v, i, a) => a.indexOf(v) === i).join(" + ") : pcFmt((it.tamanho || "").trim());
      for (let k = 0; k < q; k++) {
        kitN++;
        unidades.push({ nivel: "kit", grupo: kitN, produto: nome, ref: it.ref, cor: it.cor, tamanho: medida, tipo: "Kit" });
        for (const pc of pecas)
          unidades.push({ nivel: "peca", grupo: kitN, produto: nome, ref: it.ref, cor: it.cor, tamanho: pc.tamanho, tipo: pc.tipo, componente_ref: pc.ref || null, componente_nome: pc.nome || null });
      }
    } else {
      const tipo = tipoDaPeca(it.ref, it.produto).tipo || (it.produto || "").trim().split(/\s+/)[0] || "Peça";
      // avulsa guardada com o código do tamanho (9EP): a etiqueta mostra a medida (120×180)
      const medida = await medidaNoCadastro(env, String(it.ref || ""), (it.tamanho || "").trim());
      for (let u = 0; u < q; u++)
        unidades.push({ nivel: "peca", grupo: null, produto: it.produto, ref: it.ref, cor: it.cor, tamanho: pcFmt(medida), tipo });
    }
  }
  return { ped, unidades };
}

// Fase válida (expedição por padrão). Filtro SQL das unidades e coluna de estado.
function faseConf(q: string | undefined): "separacao" | "expedicao" { return q === "separacao" ? "separacao" : "expedicao"; }
// separação = o que sai do estoque: o KIT + peças avulsas (grupo NULL).
// expedição = cada peça física (todas as 'peca').
function filtroFase(fase: string): string {
  return fase === "separacao" ? "(nivel = 'kit' OR (nivel = 'peca' AND grupo IS NULL))" : "nivel = 'peca'";
}
function colEstado(fase: string): { em: "separado_em" | "bipado_em"; por: "separado_por" | "bipado_por" } {
  return fase === "separacao" ? { em: "separado_em", por: "separado_por" } : { em: "bipado_em", por: "bipado_por" };
}
function pertenceAFase(nivel: string, grupo: number | null, fase: string): boolean {
  return fase === "separacao" ? (nivel === "kit" || (nivel === "peca" && grupo == null)) : nivel === "peca";
}
async function progresso(env: Env, pedidoId: string, fase: string) {
  const e = colEstado(fase);
  const r = await env.DB.prepare(
    `SELECT COUNT(*) AS total, SUM(CASE WHEN ${e.em} IS NOT NULL THEN 1 ELSE 0 END) AS bip FROM peca_codigo WHERE pedido_id = ? AND ${filtroFase(fase)}`
  ).bind(pedidoId).first<{ total: number; bip: number }>();
  const total = Number(r?.total || 0), bipados = Number(r?.bip || 0);
  return { total, bipados, completo: total > 0 && bipados >= total };
}
// Garante que os códigos do pedido já existem (gera na 1ª vez). Idempotente.
export async function garantirCodigos(env: Env, id: string, regerar: boolean): Promise<boolean> {
  const atual = await env.DB.prepare(
    "SELECT COUNT(*) AS n, SUM(CASE WHEN bipado_em IS NOT NULL OR separado_em IS NOT NULL THEN 1 ELSE 0 END) AS usados FROM peca_codigo WHERE pedido_id = ?"
  ).bind(id).first<{ n: number; usados: number }>();
  let n = Number(atual?.n || 0);
  const usados = Number(atual?.usados || 0);
  if (regerar && usados === 0 && n > 0 && !(await env.DB.prepare("SELECT 1 AS x FROM reposicao_defeito_peca WHERE pedido_id=? LIMIT 1").bind(id).first())) {
    await env.DB.prepare("DELETE FROM peca_codigo WHERE pedido_id = ?").bind(id).run();
    n = 0;
  }
  if (n > 0) return true;
  const exp = await unidadesEsperadas(env, id);
  if (!exp) return false;
  let pref = String(exp.ped.numero_erp || exp.ped.id.slice(0, 6));
  // número repetido (o Syntech pode reusar): se esse prefixo já é de outro pedido, usa um prefixo próprio
  if (await env.DB.prepare("SELECT 1 AS x FROM peca_codigo WHERE pedido_id<>? AND codigo IN (?, ?) LIMIT 1").bind(id, pref + "-001", pref + "-K1").first()) pref = pref + "." + id.slice(0, 4).toUpperCase();
  let pecaSeq = 0;
  const stmts = exp.unidades.map((unit, i) => {
    const seq = i + 1;
    const codigo = unit.nivel === "kit" ? `${pref}-K${unit.grupo}` : `${pref}-${String(++pecaSeq).padStart(3, "0")}`;
    const kitFlag = unit.nivel === "kit" || unit.grupo != null ? 1 : 0;
    return env.DB.prepare(
      "INSERT OR IGNORE INTO peca_codigo (codigo, pedido_id, seq, produto, ref, cor, tamanho, tipo, kit, nivel, grupo, componente_ref, componente_nome) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)"
    ).bind(codigo, id, seq, unit.produto, unit.ref, unit.cor, unit.tamanho, unit.tipo, kitFlag, unit.nivel, unit.grupo, unit.componente_ref || null, unit.componente_nome || null);
  });
  if (stmts.length) await env.DB.batch(stmts);
  return true;
}

// Lê (gerando na 1ª vez) as unidades da conferência do pedido para a FASE pedida
// (?fase=expedicao|separacao), com o estado de bipagem daquela fase.
// ?regerar=1 refaz os códigos — só se NADA (nem separado, nem bipado) foi marcado.
pedidos.get("/:id/conferencia", async (c) => {
  const g = await exigirAlgumaFuncao(c, funcoesDaFase(faseConf(c.req.query("fase")))); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const fase = faseConf(c.req.query("fase"));
  const ok = await garantirCodigos(c.env, id, c.req.query("regerar") === "1");
  if (!ok) return c.json({ error: "pedido não encontrado" }, 404);
  const e = colEstado(fase);
  // nome do kit no cadastro (o da peça é encurtado): usado só para sinalizar divergência
  const nomesKit = new Map(((await c.env.DB.prepare("SELECT upper(ref) AS ref, nome FROM erp_produtos WHERE upper(ref) IN (SELECT upper(ref) FROM peca_codigo WHERE pedido_id=? AND grupo IS NOT NULL)").bind(id).all<{ ref: string; nome: string }>()).results || []).map((x) => [x.ref, x.nome]));
  const { results: cods } = await c.env.DB.prepare(
    `SELECT codigo, seq, produto, ref, cor, tamanho, tipo, kit, nivel, grupo, etiqueta, componente_ref, componente_nome, ${e.em} AS marcado_em, ${e.por} AS marcado_por
       FROM peca_codigo WHERE pedido_id = ? AND ${filtroFase(fase)} ORDER BY seq`
  ).bind(id).all<Record<string, unknown>>();
  const ped = await c.env.DB.prepare("SELECT numero_erp, cliente_nome FROM pedidos WHERE id = ?").bind(id).first<{ numero_erp: string | null; cliente_nome: string | null }>();
  const kits = await consumoDosKits(c.env);
  const separados = new Set(((await c.env.DB.prepare("SELECT grupo FROM peca_codigo WHERE pedido_id=? AND nivel='kit' AND separado_em IS NOT NULL").bind(id).all<{ grupo: number }>()).results || []).map((x) => x.grupo));
  const pecas = cods.map((r) => {
    const grupo = r.grupo as number | null;
    const doKit = r.nivel === "peca" && grupo != null;
    const estoque = doKit ? temReceita(kits, r.ref as string) : saiDoEstoque(kits, r as unknown as { nivel: string; grupo: number | null; ref: string | null }, ped?.numero_erp || null);
    // identificação (regra única): código e nome REAIS da peça; o código pai do kit não sai para a tela
    const u2 = r as unknown as { ref: string | null; componente_ref: string | null; componente_nome: string | null; tipo: string };
    const codigo_produto = codigoDaPeca({ ref: u2.ref, grupo, componente_ref: u2.componente_ref });
    const nome_peca = doKit ? nomeDaPeca(u2.componente_nome, u2.tipo, u2.componente_ref) : String((r as { produto?: unknown }).produto || "");
    const sem_composicao = classe(u2.ref) === "kit_pai" && !temReceita(kits, u2.ref);
    const conferir = sem_composicao ? null : tipoDaPeca(u2.componente_ref || (grupo == null ? u2.ref : ""), u2.componente_ref ? u2.componente_nome : nome_peca, doKit ? nomesKit.get(String(u2.ref || "").toUpperCase()) : "").aviso;
    return { ...r, codigo_produto, nome_peca, sem_composicao, conferir, etiqueta: r.etiqueta ? "BT" + String(r.etiqueta).padStart(6, "0") : null, estoque, kit_separado: doKit ? separados.has(grupo as number) : true, bipado: !!r.marcado_em, bipado_em: r.marcado_em, bipado_por: r.marcado_por };
  });
  return c.json({
    exige_etiqueta: await exigeEtiqueta(c.env),
    exige_bipagem: await exigeBipagemSeparacao(c.env),
    pedido_id: id, fase, numero_erp: ped?.numero_erp || null, cliente: ped?.cliente_nome || null,
    total: pecas.length, bipados: pecas.filter((p) => p.bipado).length, pecas,
  });
});

// Bipa um código numa FASE: valida pedido, nível (kit×peça) e repetição.
// Conferência avançou: se TODAS as peças foram bipadas, o pedido do catálogo é liberado para a ponte enviar ao Syntech.
const aoBipar = async (env: Env, id: string) => { try { await liberarNaExpedicao(env, id); } catch (e) { console.log("liberar na expedição:", (e as Error)?.message); } };
pedidos.post("/:id/conferencia-bipar", async (c) => {
  const b = (await c.req.json<{ codigo?: string; fase?: string }>().catch(() => ({}))) as { codigo?: string; fase?: string };
  const g = await exigirAlgumaFuncao(c, funcoesDaFase(faseConf(b.fase))); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const codigo = (b.codigo || "").trim();
  const fase = faseConf(b.fase);
  if (!codigo) return c.json({ status: "vazio", ...(await progresso(c.env, id, fase)) }, 400);
  const u = await usuarioLogado(c.env, c);
  const e = colEstado(fase);
  // Só se confere na Expedição o pedido que ESTÁ na Expedição (não liberado ou já despachado = nada conta).
  if (fase === "expedicao") {
    const ex = await c.env.DB.prepare("SELECT fase FROM expedicao WHERE pedido_id=?").bind(id).first<{ fase: string }>();
    if (ex?.fase !== "expedicao") return c.json({ status: "nao_liberado", codigo, dica: "Este pedido não está liberado para a conferência da Expedição. Nada foi marcado.", ...(await progresso(c.env, id, fase)) });
  }
  const etiqueta = numeroEtiqueta(codigo);
  if (etiqueta != null) {
    await garantirCodigos(c.env, id, false);
    const r = await biparEtiqueta(c.env, id, etiqueta, fase, u?.nome || null);
    if (r.status === "ok") await aoBipar(c.env, id);
    return c.json({ status: r.status === "erro" ? "etiqueta_errada" : r.status, dica: r.dica, peca: r.peca, ...(await progresso(c.env, id, fase)) });
  }
  const exige = await exigeEtiqueta(c.env);
  const kits = await consumoDosKits(c.env);
  const numeroPed = (await c.env.DB.prepare("SELECT numero_erp FROM pedidos WHERE id=?").bind(id).first<{ numero_erp: string | null }>())?.numero_erp || null;
  // Com a exigência ligada: o que sai do estoque só entra pela etiqueta; peça de kit só depois de o kit ser separado.
  const barrado = async (x: { nivel: string; grupo: number | null; ref: string | null }, peloRef: boolean): Promise<string | null> => {
    if (!exige) return null;
    if (saiDoEstoque(kits, x, numeroPed)) return fase === "separacao" ? "Bipe a etiqueta do estoque (começa com BT) deste produto." : "Bipe a mesma etiqueta (BT) que foi separada.";
    if (fase === "expedicao" && x.nivel === "peca" && x.grupo != null && temReceita(kits, x.ref)) {
      if (peloRef) return "Para peça de kit, bipe a etiqueta individual da peça.";
      const k = await c.env.DB.prepare("SELECT separado_em FROM peca_codigo WHERE pedido_id=? AND nivel='kit' AND grupo=?").bind(id, x.grupo).first<{ separado_em: string | null }>();
      if (!k?.separado_em) return "Este kit ainda não foi separado. Separe com a etiqueta do estoque antes.";
    }
    return null;
  };
  // peça descartada ou ainda em reposição por defeito não completa a conferência
  const recusa = fase === "expedicao" ? await motivoDaRecusa(c.env, id, codigo) : null;
  if (recusa) {
    await registrar(c.env, id, "bipagem_recusada", `Recusado ${codigo} (${fase}): ${recusa} — por ${u?.nome || "—"}`, u?.nome || null);
    return c.json({ status: "etiqueta_errada", dica: recusa, codigo, ...(await progresso(c.env, id, fase)) });
  }
  const row = await c.env.DB.prepare(
    `SELECT codigo, pedido_id, produto, ref, cor, tamanho, tipo, nivel, grupo, componente_ref, componente_nome, ${e.em} AS marcado_em FROM peca_codigo WHERE codigo = ?`
  ).bind(codigo).first<{ codigo: string; pedido_id: string; produto: string; ref: string | null; cor: string | null; tamanho: string; tipo: string; nivel: string; grupo: number | null; componente_ref: string | null; marcado_em: string | null }>();
  if (!row) {
    // NÃO é um código ÚNICO de peça (C…-013) nem etiqueta BT: código de PRODUTO (MA1076-2, KT…, ED…) NUNCA marca nada —
    // a mesma etiqueta serve para várias peças e poderia ser bipada várias vezes. Regra do André.
    const temRef = await c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM peca_codigo WHERE pedido_id = ?1 AND (upper(trim(ref)) = upper(trim(?2)) OR upper(trim(componente_ref)) = upper(trim(?2)))`
    ).bind(id, codigo).first<{ n: number }>();
    if (Number(temRef?.n || 0) > 0) {
      const dica = `Esta etiqueta (${codigo}) não tem o código único da peça. Nada foi marcado. Reimprima as etiquetas (Impressão de etiquetas › Expedição) ou digite o código único da peça (ex.: ${id ? ((await c.env.DB.prepare("SELECT codigo FROM peca_codigo WHERE pedido_id=? ORDER BY seq LIMIT 1").bind(id).first<{ codigo: string }>())?.codigo || "C1010-013") : "C1010-013"}).`;
      await registrar(c.env, id, "bipagem_recusada", `Recusado ${codigo} (${fase}): código de produto, sem código único — por ${u?.nome || "—"}`, u?.nome || null);
      return c.json({ status: "sem_codigo_unico", dica, codigo, ...(await progresso(c.env, id, fase)) });
    }
    // Esse ref existe, mas em OUTRO pedido?
    const outro = await c.env.DB.prepare(
      `SELECT 1 AS x FROM peca_codigo WHERE pedido_id <> ? AND upper(trim(ref)) = upper(trim(?)) LIMIT 1`
    ).bind(id, codigo).first<{ x: number }>();
    if (outro) return c.json({ status: "outro_pedido", codigo, ...(await progresso(c.env, id, fase)) });
    return c.json({ status: "desconhecido", codigo, ...(await progresso(c.env, id, fase)) });
  }
  if (row.pedido_id !== id) return c.json({ status: "outro_pedido", codigo, ...(await progresso(c.env, id, fase)) });
  if (!pertenceAFase(row.nivel, row.grupo, fase)) {
    const dica = fase === "separacao"
      ? "Esse é o código de uma PEÇA de dentro do kit. Na separação, bipe o KIT."
      : "Esse é o código do KIT. Na expedição, bipe as PEÇAS de dentro.";
    return c.json({ status: "nivel_errado", peca: row, dica, ...(await progresso(c.env, id, fase)) });
  }
  if (row.marcado_em) {
    const q = await c.env.DB.prepare(`SELECT ${e.por} AS por, ${e.em} AS em FROM peca_codigo WHERE codigo = ?`).bind(codigo).first<{ por: string | null; em: string | null }>();
    await registrar(c.env, id, "bipagem_repetida", `Tentativa repetida de ${codigo} (${fase}) por ${u?.nome || "—"}; já bipado por ${q?.por || "—"} em ${q?.em || "—"}`, u?.nome || null);
    return c.json({ status: "ja_bipada", peca: row, por: q?.por || null, em: q?.em || null, ...(await progresso(c.env, id, fase)) });
  }
  const porque = await barrado(row, false);
  if (porque) return c.json({ status: "etiqueta_errada", dica: porque, peca: row, ...(await progresso(c.env, id, fase)) });
  // ATÔMICO: só marca se ainda NÃO estava marcada; duas bipagens simultâneas do mesmo código nunca marcam duas vezes.
  const marca = await c.env.DB.prepare(
    `UPDATE peca_codigo SET ${e.em} = datetime('now'), ${e.por} = ? WHERE codigo = ? AND ${e.em} IS NULL`
  ).bind(u?.nome || null, codigo).run();
  if (!Number(marca.meta?.changes)) {
    const q = await c.env.DB.prepare(`SELECT ${e.por} AS por, ${e.em} AS em FROM peca_codigo WHERE codigo = ?`).bind(codigo).first<{ por: string | null; em: string | null }>();
    await registrar(c.env, id, "bipagem_repetida", `Bipagem simultânea de ${codigo} (${fase}) por ${u?.nome || "—"}; já bipado por ${q?.por || "—"} em ${q?.em || "—"}`, u?.nome || null);
    return c.json({ status: "ja_bipada", peca: row, por: q?.por || null, em: q?.em || null, ...(await progresso(c.env, id, fase)) });
  }
  await aoBipar(c.env, id);
  const identificada = { codigo_produto: codigoDaPeca(row), nome_peca: row.grupo != null && row.nivel === "peca" ? nomeDaPeca((row as { componente_nome?: string | null }).componente_nome, row.tipo, (row as { componente_ref?: string | null }).componente_ref) : row.produto };
  return c.json({ status: "ok", peca: { ...row, ...identificada, bipado_em: new Date().toISOString() }, ...(await progresso(c.env, id, fase)) });
});

// Desfaz a bipagem de um código numa fase (correção de engano).
pedidos.post("/:id/conferencia-desbipar", async (c) => {
  const b = (await c.req.json<{ codigo?: string; fase?: string }>().catch(() => ({}))) as { codigo?: string; fase?: string };
  const g = await exigirAlgumaFuncao(c, funcoesDaFase(faseConf(b.fase))); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const codigo = (b.codigo || "").trim();
  const fase = faseConf(b.fase);
  const e = colEstado(fase);
  if (fase === "expedicao" && await c.env.DB.prepare("SELECT 1 AS x FROM entrega_parcial_peca WHERE codigo=? AND pedido_id=?").bind(codigo, id).first())
    return c.json({ ok: false, msg: "Esta peça já saiu numa entrega parcial. Cancele a entrega no Fiscal para desfazer.", ...(await progresso(c.env, id, fase)) });
  if (fase === "separacao") {
    const x = await c.env.DB.prepare("SELECT nivel, grupo, etiqueta, bipado_em FROM peca_codigo WHERE codigo=? AND pedido_id=?").bind(codigo, id).first<{ nivel: string; grupo: number | null; etiqueta: number | null; bipado_em: string | null }>();
    const saiu = x && x.etiqueta && (x.nivel === "kit"
      ? await c.env.DB.prepare("SELECT 1 AS x FROM peca_codigo WHERE pedido_id=? AND nivel='peca' AND grupo=? AND bipado_em IS NOT NULL LIMIT 1").bind(id, x.grupo).first()
      : x.bipado_em);
    if (saiu) return c.json({ ok: false, msg: "Já conferido na Expedição. Desfaça lá primeiro.", ...(await progresso(c.env, id, fase)) });
  }
  await c.env.DB.prepare(
    `UPDATE peca_codigo SET ${e.em} = NULL, ${e.por} = NULL${fase === "separacao" ? ", etiqueta = NULL" : ""} WHERE codigo = ? AND pedido_id = ?`
  ).bind(codigo, id).run();
  return c.json({ ok: true, ...(await progresso(c.env, id, fase)) });
});

// PERÍODO DE IMPLANTAÇÃO: bipagem da Separação pode ser desligada (só administrador, vale para todos). Padrão: LIGADA.
const CHAVE_BIP_SEP = "separacao_exige_bipagem";
async function exigeBipagemSeparacao(env: Env): Promise<boolean> {
  const r = await env.DB.prepare("SELECT valor FROM config WHERE chave=?").bind(CHAVE_BIP_SEP).first<{ valor: string | null }>().catch(() => null);
  return String(r?.valor ?? "1") !== "0";
}
pedidos.post("/exige-bipagem", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u?.admin) return c.json({ error: "so_admin", msg: "Só o administrador pode mudar isso." }, 403);
  const b = await c.req.json<{ ligado?: boolean }>().catch(() => ({} as { ligado?: boolean }));
  await c.env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em) VALUES (?,?,datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')").bind(CHAVE_BIP_SEP, b.ligado ? "1" : "0").run();
  return c.json({ ok: true, exige_bipagem: !!b.ligado });
});
// Com a bipagem desligada: marca TODAS as peças da Separação como separadas pelo mesmo caminho da bipagem (separado_em/separado_por),
// sem etiqueta BT (igual à bipagem com "exigir etiqueta" desligado) e guarda a auditoria "liberado sem bipar".
pedidos.post("/:id/conferencia-liberar-sem-bipar", async (c) => {
  const g = await exigirAlgumaFuncao(c, FUNCOES_CONFERENCIA); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  if (await exigeBipagemSeparacao(c.env)) return c.json({ ok: false, error: "bipagem_obrigatoria", msg: "A bipagem da Separação está ligada. Bipe as peças." }, 409);
  await garantirCodigos(c.env, id, false);
  const u = await usuarioLogado(c.env, c);
  const quem = u?.nome || null;
  // Com a etiqueta do estoque exigida, nada que sai do estoque é separado sem ler a BT (a bipagem desligada não é atalho).
  if (await exigeEtiqueta(c.env)) {
    const kits = await consumoDosKits(c.env);
    const numero = (await c.env.DB.prepare("SELECT numero_erp FROM pedidos WHERE id=?").bind(id).first<{ numero_erp: string | null }>())?.numero_erp || null;
    const faltam = ((await c.env.DB.prepare(`SELECT nivel, grupo, ref FROM peca_codigo WHERE pedido_id=? AND ${filtroFase("separacao")} AND separado_em IS NULL`).bind(id).all<{ nivel: string; grupo: number | null; ref: string | null }>()).results) || [];
    if (faltam.some((x) => saiDoEstoque(kits, x, numero))) return c.json({ ok: false, error: "etiqueta_obrigatoria", msg: "A etiqueta do estoque é exigida: bipe a etiqueta (BT) de cada item antes de seguir." }, 409);
  }
  const pend = ((await c.env.DB.prepare(`SELECT codigo FROM peca_codigo WHERE pedido_id=? AND ${filtroFase("separacao")} AND separado_em IS NULL ORDER BY seq`).bind(id).all<{ codigo: string }>()).results) || [];
  if (pend.length) {
    await c.env.DB.batch([
      c.env.DB.prepare(`UPDATE peca_codigo SET separado_em=datetime('now'), separado_por=? WHERE pedido_id=? AND ${filtroFase("separacao")} AND separado_em IS NULL`).bind((quem || "—") + " (liberado sem bipar)", id),
      c.env.DB.prepare("INSERT INTO separacao_sem_bipar (pedido_id, numero, usuario, pecas, codigos) VALUES (?,?,?,?,?)").bind(id, (await c.env.DB.prepare("SELECT numero_erp FROM pedidos WHERE id=?").bind(id).first<{ numero_erp: string | null }>())?.numero_erp || null, quem, pend.length, JSON.stringify(pend.map((x) => x.codigo))),
    ]);
    await registrar(c.env, id, "separacao_sem_bipar", `Separação liberada sem bipagem por ${quem || "—"} (${pend.length} peça(s))`, quem);
  }
  await aoBipar(c.env, id);
  return c.json({ ok: true, liberadas: pend.length, ...(await progresso(c.env, id, "separacao")) });
});

// Ligar/desligar "só sai do estoque com a etiqueta" (só administrador).
pedidos.post("/exige-etiqueta", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u?.admin) return c.json({ error: "so_admin", msg: "Só o administrador pode mudar isso." }, 403);
  const b = await c.req.json<{ ligado?: boolean }>().catch(() => ({} as { ligado?: boolean }));
  await gravarExigeEtiqueta(c.env, !!b.ligado);
  return c.json({ ok: true, exige_etiqueta: !!b.ligado });
});

// A etiqueta de uma peça avulsa já separada descolou: gera outra (novo número) para a mesma peça.
pedidos.post("/:id/conferencia-substituir", async (c) => {
  const g = await exigirFuncao(c, "estoque.criar_reposicao"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ codigo?: string }>().catch(() => ({} as { codigo?: string }));
  const r = await substituirNaUnidade(c.env, c.req.param("id"), String(b.codigo || ""), g.u.id);
  return c.json(r);
});

// Prévia do número da OP (explosão): o menor número livre que a próxima explosão receberá.
// Só uma prévia — o número é reservado de fato quando o pedido é salvo.
pedidos.get("/proximo-codigo-pai", async (c) => {
  const codigo_pai = await proximoCodigoPai(c.env);
  return c.json({ codigo_pai });
});

pedidos.get("/:id", async (c) => {
  const id = c.req.param("id");
  const pedido = await c.env.DB.prepare("SELECT * FROM pedidos WHERE id = ?")
    .bind(id)
    .first();
  if (!pedido) return c.json({ error: "pedido não encontrado" }, 404);
  const { results: itens } = await c.env.DB.prepare(
    "SELECT * FROM pedido_itens WHERE pedido_id = ? ORDER BY rowid"
  )
    .bind(id)
    .all();
  return c.json({ ...pedido, itens });
});

// CRIA
pedidos.post("/", async (c) => {
  const g = await exigirFuncao(c, "pedido.criar"); if ("erro" in g) return g.erro;
  const b = await c.req.json<PedidoIn>();
  const cliente_nome = (b.cliente_nome || "").trim();
  // A classificação (Parte 1/2/Única + Pronta Entrega) é automática na geração dos PDFs,
  // pelo catálogo de modelos/cores — não há mais "tipo" manual no formulário.
  const tipoIn = (b.tipo || "auto").trim();
  const tipo = TIPOS.includes(tipoIn) ? tipoIn : "auto";

  if (!cliente_nome) return c.json({ error: "cliente é obrigatório" }, 400);

  // a entrega da Pronta Entrega (junto/separado) é decidida na geração dos PDFs (se houver kit)
  // Reposição = produz os kits; cliente = pronta-entrega já no estoque (junto/separado).
  const reposicao = b.reposicao ? 1 : 0;
  const entrega_pe = b.entrega_pe === "separado" ? "separado" : b.entrega_pe === "junto" ? "junto" : null;

  const especial = await travaForaDeLinha(c.env, g.u, (b.itens || []).filter((i) => !i.kit || !!b.reposicao).map((i) => String(i.ref || "")), (b as { autorizar_producao_especial?: boolean }).autorizar_producao_especial === true);
  if ("recusa" in especial) return c.json(especial.recusa, 409);
  if (especial.nota) b.observacao = [b.observacao, especial.nota].filter(Boolean).join(" ");

  const id = crypto.randomUUID();
  const stmts: D1PreparedStatement[] = [];

  // Vários pedidos juntos (numero_erp tipo "3772, 3768, 3756") ganham um CÓDIGO PAI
  // para facilitar a busca; pedido único mantém o código original.
  const nums = (b.numero_erp || "").split(",").map((x) => x.trim()).filter(Boolean);
  let codigo_pai: string | null = null;
  if (nums.length >= 2) {
    codigo_pai = await proximoCodigoPai(c.env); // menor número livre (recicla ao excluir antes de iniciar)
  }

  stmts.push(
    c.env.DB.prepare(
      `INSERT INTO pedidos
        (id, numero_erp, cliente_nome, vendedor, codigo_terceiro, codigo_pai, tipo, entrega_pe, reposicao, data_pedido, data_entrega, data_tecelagem, observacao, status, bloqueado)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'novo', 1)`
    ).bind(
      id,
      b.numero_erp || null,
      cliente_nome,
      b.vendedor || null,
      (b.codigo_terceiro || "").trim() || null,
      codigo_pai,
      tipo,
      entrega_pe,
      reposicao,
      b.data_pedido || null,
      b.data_entrega || null,
      b.data_tecelagem || null,
      b.observacao || null
    )
  );

  // garante o cliente no catálogo — pedidos internos (estoque, OP consolidada,
  // reposição, Big Tricot) NÃO viram cliente na base. Cliente novo já entra com os
  // dados lidos do PDF (CNPJ, cidade/UF, telefone, representante); o que já existe
  // só ganha o que ainda estava em branco (não sobrescreve).
  if (!ehClienteInterno(cliente_nome)) stmts.push(upsertClienteDoPedido(c.env, cliente_nome, b));

  for (const it of b.itens || []) {
    const produto = (it.produto || "").trim();
    if (!produto) continue;
    const parte = PARTES.includes(it.parte || "") ? (it.parte as string) : "unico";
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO pedido_itens (id, pedido_id, produto, ref, cor_grade, tamanho, qtd, parte, kit, origem, origem_cliente, valor_unit)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        crypto.randomUUID(),
        id,
        produto,
        it.ref || null,
        it.cor_grade || null,
        it.tamanho || null,
        Math.max(0, Math.trunc(Number(it.qtd) || 0)),
        parte,
        it.kit ? 1 : 0,
        it.origem || null,
        (it.origem_cliente || "").trim() || null,
        Math.max(0, Number(it.valor_unit) || 0)
      )
    );
  }

  await c.env.DB.batch(stmts);
  // Cadastro automático dos produtos do pedido que ainda não existem no estoque
  // (reconhece pelo item; casado por ref/cor/tamanho). Não trava a criação se falhar.
  await cadastrarProdutosDoPedido(c.env, id).catch(() => {});
  // Baixa automática de estoque dos insumos consumidos (idempotente). Não trava o
  // pedido se algo falhar — o estoque pode ser conferido/ajustado depois.
  await baixarPorPedido(c.env, id, await consumoDoPedido(c.env, id), { id: g.u.id, nome: g.u.nome }).catch(() => {});
  // Avisa os aparelhos inscritos que entrou pedido novo (push, sem travar a resposta).
  c.executionCtx.waitUntil(enviarPushNovoPedido(c.env));
  return c.json({ id, codigo_pai }, 201);
});

// EDITA um pedido (datas, cliente, observação, itens) e atualiza os cards.
// Atualiza as PEÇAS/resumo dos cards de produção já existentes (sem mover de setor) a partir dos itens atuais do pedido.
export async function atualizarPecasDosCards(env: Env, id: string): Promise<void> {
  const { results: itensNovos } = await env.DB.prepare(
    "SELECT produto, ref, cor_grade, tamanho, qtd, parte, kit, origem FROM pedido_itens WHERE pedido_id = ?"
  )
    .bind(id)
    .all<ItemBase>();
  const cl = classificar(itensNovos, await catalogos(env));
  const upd = (parte: string, blocos: ReturnType<typeof classificar>["kits"]) =>
    env.DB.prepare("UPDATE producao SET pecas = ?, resumo = ? WHERE pedido_id = ? AND parte = ?")
      .bind(blocos.reduce((s, x) => s + x.total, 0), `${blocos.length} modelo(s)`, id, parte)
      .run();
  if (cl.modo === "unica") await upd("parte-unica", cl.parteUnica!);
  else {
    await upd("parte-1", cl.parte1!);
    await upd("parte-2", cl.parte2!);
  }
  if (cl.temKit) {
    const sep = await env.DB.prepare("SELECT 1 FROM producao WHERE pedido_id = ? AND parte = 'pronta-entrega-sep'").bind(id).first();
    if (!sep) await upd("pronta-entrega", cl.kits);
  }
}

pedidos.put("/:id", async (c) => {
  const g = await exigirFuncao(c, "pedido.editar"); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const exists = await c.env.DB.prepare("SELECT id FROM pedidos WHERE id = ?").bind(id).first();
  if (!exists) return c.json({ error: "pedido não encontrado" }, 404);
  const b = await c.req.json<PedidoIn>();
  const cliente_nome = (b.cliente_nome || "").trim();
  if (!cliente_nome) return c.json({ error: "cliente é obrigatório" }, 400);
  const reposicao = b.reposicao ? 1 : 0;
  const entrega_pe = b.entrega_pe === "separado" ? "separado" : b.entrega_pe === "junto" ? "junto" : null;

  const stmts: D1PreparedStatement[] = [];
  stmts.push(
    c.env.DB.prepare(
      `UPDATE pedidos SET cliente_nome = ?, vendedor = ?, codigo_terceiro = ?, entrega_pe = ?, reposicao = ?,
         data_pedido = ?, data_entrega = ?, data_tecelagem = ?, observacao = ? WHERE id = ?`
    ).bind(
      cliente_nome,
      b.vendedor || null,
      (b.codigo_terceiro || "").trim() || null,
      entrega_pe,
      reposicao,
      b.data_pedido || null,
      b.data_entrega || null,
      b.data_tecelagem || null,
      b.observacao || null,
      id
    )
  );
  if (!ehClienteInterno(cliente_nome)) stmts.push(upsertClienteDoPedido(c.env, cliente_nome, b));
  // Os códigos do Syntech (cor e tamanho) não vêm do formulário: guarda os do item igual antes de regravar.
  const chaveItem = (i: { produto?: string | null; ref?: string | null; cor_grade?: string | null; tamanho?: string | null }) =>
    [i.produto, i.ref, i.cor_grade, i.tamanho].map((v) => String(v ?? "").trim().toUpperCase()).join("|");
  const antes = await c.env.DB.prepare("SELECT produto, ref, cor_grade, tamanho, cod_cor, erp_tamanho FROM pedido_itens WHERE pedido_id = ?")
    .bind(id).all<{ produto: string | null; ref: string | null; cor_grade: string | null; tamanho: string | null; cod_cor: number | null; erp_tamanho: string | null }>();
  const codigos = new Map((antes.results || []).map((i) => [chaveItem(i), i]));
  stmts.push(c.env.DB.prepare("DELETE FROM pedido_itens WHERE pedido_id = ?").bind(id));
  for (const it of b.itens || []) {
    const produto = (it.produto || "").trim();
    if (!produto) continue;
    const parte = PARTES.includes(it.parte || "") ? (it.parte as string) : "unico";
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO pedido_itens (id, pedido_id, produto, ref, cor_grade, tamanho, qtd, parte, kit, origem, origem_cliente, valor_unit, cod_cor, erp_tamanho)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(crypto.randomUUID(), id, produto, it.ref || null, it.cor_grade || null, it.tamanho || null, Math.max(0, Math.trunc(Number(it.qtd) || 0)), parte, it.kit ? 1 : 0, it.origem || null, (it.origem_cliente || "").trim() || null, Math.max(0, Number(it.valor_unit) || 0), codigos.get(chaveItem({ ...it, produto }))?.cod_cor ?? null, codigos.get(chaveItem({ ...it, produto }))?.erp_tamanho ?? null)
    );
  }
  await c.env.DB.batch(stmts);

  // Estoque: os itens foram substituídos → estorna a baixa anterior e refaz a baixa
  // com o consumo novo (ambos idempotentes/atômicos). Não trava a edição se falhar.
  try { await estornarPedido(c.env, id, { id: g.u.id, nome: g.u.nome }); await baixarPorPedido(c.env, id, await consumoDoPedido(c.env, id), { id: g.u.id, nome: g.u.nome }); } catch { /* ajusta depois */ }

  await atualizarPecasDosCards(c.env, id);
  return c.json({ ok: true });
});

// EXCLUI um pedido lançado errado (e tudo que depende dele).
pedidos.delete("/:id", async (c) => {
  const g = await exigirFuncao(c, "pedido.excluir"); if ("erro" in g) return g.erro;
  // Excluir pedido é só do MASTER (admin) — mesmo que alguém tenha a função liberada em Acessos.
  if (!g.u.admin) return c.json({ error: "so_master", msg: "Só o master pode excluir pedidos." }, 403);
  const id = c.req.param("id");
  const exists = await c.env.DB.prepare("SELECT id FROM pedidos WHERE id = ?").bind(id).first();
  if (!exists) return c.json({ error: "pedido não encontrado" }, 404);
  if (await temRomaneioPago(c.env, id)) return c.json({ error: "romaneio_pago", msg: "Este pedido tem romaneio já pago à costureira. Estorne o pagamento antes de excluir." }, 409);
  const aPagar = await c.env.DB.prepare("SELECT 1 AS x FROM romaneios_costura WHERE (pedido_id=?1 OR pedido_id LIKE ?1||'~%') AND retornou=1 AND COALESCE(excluido,0)=0 LIMIT 1").bind(id).first();
  if (aPagar) return c.json({ error: "romaneio_retornado", msg: "Este pedido tem romaneio que a costureira já devolveu. Desfaça o retorno antes de excluir." }, 409);
  // Reposição: confere lote, Pedido de Compra e estoque antes de apagar qualquer coisa.
  const trava = await liberarReposicao(c.env, id, g.u, await c.req.json<Confirmacao>().catch(() => ({})));
  if (!trava.ok) return c.json(trava.body, trava.status);
  await estornarProntaEntrega(c.env, id);
  // Estoque: devolve exatamente o que o pedido consumiu, antes de apagar (idempotente).
  await estornarPedido(c.env, id, { id: g.u.id, nome: g.u.nome }).catch(() => {});
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM producao_eventos WHERE pedido_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM producao WHERE pedido_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM pedido_itens WHERE pedido_id = ?").bind(id),
    // Excluir o pedido também remove os romaneios emitidos dele (base de pagamento).
    c.env.DB.prepare("DELETE FROM reposicao_defeito_evento WHERE pedido_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM reposicao_defeito_peca WHERE pedido_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM reposicao_defeito WHERE pedido_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM romaneios_costura WHERE pedido_id = ? OR pedido_id LIKE ?").bind(id, id + "~%"),
    c.env.DB.prepare("DELETE FROM romaneio_linhas WHERE pedido_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM romaneios_tassel WHERE pedido_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM pedidos WHERE id = ?").bind(id),
  ]);
  return c.json({ ok: true });
});

// LIBERAR (PCP) — tira o cadeado do pedido para a Tecelagem poder começar. Exige a função
// pcp.liberar (o admin decide quem pode) E confirmação com a senha de QUEM está liberando: o próprio
// usuário logado ou outro, escolhido na janela, que também tenha a função (PC dividido pela equipe).
type QuemLibera = { id: string; nome: string; admin: number; senha: string };
async function usuariosQueLiberam(env: Env): Promise<QuemLibera[]> {
  const { results } = await env.DB.prepare("SELECT id, nome, COALESCE(admin,0) AS admin, COALESCE(senha,'') AS senha FROM usuarios WHERE COALESCE(bloqueado,0)=0 AND COALESCE(ia,0)=0 ORDER BY nome COLLATE NOCASE").all<QuemLibera>();
  const pode: QuemLibera[] = [];
  for (const x of results || []) {
    if (x.admin) { pode.push(x); continue; }
    const perm = await permissoesDoUsuario(env, x.id);
    if (!perm.configurado || perm.funcoes.has("pcp.liberar")) pode.push(x);
  }
  return pode;
}
pedidos.get("/liberar/usuarios", async (c) => {
  const g = await exigirFuncao(c, "pcp.liberar"); if ("erro" in g) return g.erro;
  return c.json((await usuariosQueLiberam(c.env)).map((x) => ({ id: x.id, nome: x.nome })));
});

pedidos.post("/:id/liberar", async (c) => {
  const g = await exigirFuncao(c, "pcp.liberar"); if ("erro" in g) return g.erro;
  const u = g.u; // usuário já autenticado pelo guard (não precisa reconsultar a sessão)
  const id = c.req.param("id");
  const b = await c.req.json<{ senha?: string; parte?: string; usuario_id?: string }>().catch(() => ({}) as { senha?: string; parte?: string; usuario_id?: string });
  const parte = (b.parte || "").trim(); // vazio = libera o pedido inteiro (todas as partes)
  const ex = await c.env.DB.prepare("SELECT id FROM pedidos WHERE id = ?").bind(id).first();
  if (!ex) return c.json({ error: "pedido_nao_encontrado" }, 404);
  // Admin liberando como ele mesmo passa direto. Nos outros casos confere a senha de quem foi escolhido
  // (a senha é guardada embaralhada: tem que conferir pelo hash, como no login).
  const outro = !!b.usuario_id && b.usuario_id !== u.id;
  if (outro || !u.admin) {
    const quem = outro ? (await usuariosQueLiberam(c.env)).find((x) => x.id === b.usuario_id)
      : await c.env.DB.prepare("SELECT id, COALESCE(senha,'') AS senha FROM usuarios WHERE id = ?").bind(u.id).first<{ id: string; senha: string }>();
    if (!quem) return c.json({ ok: false, error: "usuario_sem_permissao" }, 403);
    const guardada = String(quem.senha || "");
    const senha = (b.senha || "").trim();
    // senha em branco = 1º acesso: só vale para o próprio usuário logado, nunca para assinar por outro
    if (outro && !guardada.trim()) return c.json({ ok: false, error: "usuario_sem_senha" }, 400);
    if (guardada.trim()) {
      const chave = "liberar:" + quem.id;
      if (await loginBloqueado(c.env, chave)) return c.json({ ok: false, error: "muitas_tentativas" }, 429);
      const certa = !!senha && ((ehHash(guardada) ? await conferirSenha(senha, guardada) : guardada.trim() === senha) || (await confereNumerica(c.env, c, quem.id, senha)));
      if (!certa) { await loginRegistrarFalha(c.env, chave); return c.json({ ok: false, error: "senha_incorreta" }, 401); }
      await loginLimpar(c.env, chave);
    }
  }
  // Cadeado é POR PARTE: libera só a parte pedida. Sem parte → libera todas (compatibilidade).
  if (parte) {
    await c.env.DB.prepare("UPDATE producao SET bloqueado = 0 WHERE pedido_id = ? AND parte = ?").bind(id, parte).run();
  } else {
    await c.env.DB.prepare("UPDATE producao SET bloqueado = 0 WHERE pedido_id = ?").bind(id).run();
  }
  // Mantém o flag do pedido coerente: só fica bloqueado enquanto SOBRAR alguma parte trancada.
  const rest = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM producao WHERE pedido_id = ? AND bloqueado = 1")
    .bind(id).first<{ n: number }>();
  await c.env.DB.prepare("UPDATE pedidos SET bloqueado = ? WHERE id = ?").bind((rest?.n || 0) > 0 ? 1 : 0, id).run();
  return c.json({ ok: true, parte: parte || null, restam: rest?.n || 0 });
});

// UPLOAD dos PDFs originais (um ou vários — preserva todos no R2 sob orig/)
// Conferência automática dos itens ANTES de mandar para a produção (só avisa; não grava nada).
pedidos.post("/conferir-itens", async (c) => {
  const g = await exigirFuncao(c, "pedidos"); if ("erro" in g) return g.erro;
  const body = await c.req.json<{ ids?: string[] }>().catch(() => ({} as { ids?: string[] }));
  const ids = (Array.isArray(body.ids) ? body.ids : []).map(String).slice(0, 60);
  if (!ids.length) return c.json({ avisos: [] });
  const modelos = await catalogos(c.env);
  const avisos: { pedido: string; item: string; texto: string }[] = [];
  for (const id of ids) {
    const ped = await c.env.DB.prepare("SELECT numero_erp, producao_numero FROM pedidos WHERE id = ?").bind(id).first<{ numero_erp: string | null; producao_numero: string | null }>();
    const itens = (await c.env.DB.prepare(
      "SELECT produto, ref, cor_grade, tamanho, qtd, parte, COALESCE(kit,0) AS kit FROM pedido_itens WHERE pedido_id = ?"
    ).bind(id).all<ItemBase>()).results;
    const rotulo = String(ped?.producao_numero || ped?.numero_erp || id.slice(0, 8));
    for (const a of conferirItens(itens, modelos)) avisos.push({ pedido: rotulo, ...a });
  }
  return c.json({ avisos });
});

pedidos.post("/:id/pdf", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["pedidos", "pedido.criar", "pedido.editar", "pedido.importar"]); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const exists = await c.env.DB.prepare("SELECT id FROM pedidos WHERE id = ?")
    .bind(id)
    .first();
  if (!exists) return c.json({ error: "pedido não encontrado" }, 404);

  const body = await c.req.parseBody({ all: true });
  const raw = body["file"];
  const files = (Array.isArray(raw) ? raw : [raw]).filter((f): f is File => f instanceof File);
  if (files.length === 0) return c.json({ error: "arquivo ausente" }, 400);

  const keys: string[] = [];
  for (const file of files) {
    const key = `pedidos/${id}/orig/${file.name}`;
    await c.env.BUCKET.put(key, await file.arrayBuffer(), {
      httpMetadata: { contentType: file.type || "application/pdf" },
    });
    keys.push(key);
  }
  // pdf_key guarda o primeiro (compatibilidade); a lista completa vem de GET /originais
  await c.env.DB.prepare("UPDATE pedidos SET pdf_key = ? WHERE id = ?").bind(keys[0], id).run();
  return c.json({ ok: true, total: files.length });
});

// LISTA os PDFs originais anexados (vários, na OP consolidada de vários pedidos)
pedidos.get("/:id/originais", async (c) => {
  const id = c.req.param("id");
  const list = await c.env.BUCKET.list({ prefix: `pedidos/${id}/orig/` });
  const arquivos = list.objects.map((o) => {
    const nome = o.key.split("/").pop() || "arquivo.pdf";
    return { nome, url: `/api/pedidos/${id}/original/${encodeURIComponent(nome)}` };
  });
  return c.json({ arquivos });
});

// DOWNLOAD de um PDF original específico
pedidos.get("/:id/original/:nome", async (c) => {
  const id = c.req.param("id");
  const nome = decodeURIComponent(c.req.param("nome"));
  const obj = await c.env.BUCKET.get(`pedidos/${id}/orig/${nome}`);
  if (!obj) return c.json({ error: "arquivo não encontrado" }, 404);
  return new Response(obj.body, {
    headers: {
      "Content-Type": obj.httpMetadata?.contentType || "application/pdf",
      "Content-Disposition": `inline; filename="${nome}"`,
    },
  });
});

// CLASSIFICAR — diz como o pedido será dividido (e se tem kit → perguntar junto/separado)
pedidos.get("/:id/classificar", async (c) => {
  const id = c.req.param("id");
  const ped = await c.env.DB.prepare("SELECT id FROM pedidos WHERE id = ?").bind(id).first();
  if (!ped) return c.json({ error: "pedido não encontrado" }, 404);
  const { results } = await c.env.DB.prepare(
    "SELECT produto, ref, cor_grade, tamanho, qtd, parte FROM pedido_itens WHERE pedido_id = ?"
  )
    .bind(id)
    .all<ItemBase>();
  const modelos = await catalogos(c.env);
  const cl = classificar(results, modelos);
  const soma = (b?: { total: number }[]) => (b || []).reduce((a, x) => a + x.total, 0);
  return c.json({
    modo: cl.modo,
    temKit: cl.temKit,
    contagem: {
      parteUnica: soma(cl.parteUnica),
      parte1: soma(cl.parte1),
      parte2: soma(cl.parte2),
      kits: soma(cl.kits),
    },
  });
});

// PEDIDOS QUE TÊM KIT — para perguntar junto/separado por pedido (OP que junta vários).
pedidos.get("/:id/kits-pedidos", async (c) => {
  const id = c.req.param("id");
  const ped = await c.env.DB.prepare("SELECT numero_erp, codigo_pai, producao_numero FROM pedidos WHERE id = ?")
    .bind(id)
    .first<{ numero_erp: string | null; codigo_pai: string | null; producao_numero: string | null }>();
  if (!ped) return c.json({ error: "pedido não encontrado" }, 404);
  const baseNum = ped.codigo_pai || ped.producao_numero || ped.numero_erp || id.slice(0, 8);
  const modelos = await catalogos(c.env); // catálogo p/ reconhecer pronta entrega por modelo (ex.: Lumi)
  const { results } = await c.env.DB.prepare(
    "SELECT produto, ref, origem, qtd FROM pedido_itens WHERE pedido_id = ?"
  )
    .bind(id)
    .all<{ produto: string; ref: string | null; origem: string | null; qtd: number }>();
  const map = new Map<string, number>();
  for (const it of results) {
    if (!ehKit({ produto: it.produto, ref: it.ref, qtd: it.qtd }, modelos)) continue;
    const o = (it.origem || "").trim() || baseNum;
    map.set(o, (map.get(o) || 0) + Number(it.qtd || 0));
  }
  return c.json({ pedidos: [...map.entries()].map(([numero, pecas]) => ({ numero, pecas })) });
});

// ROMANEIO DE TASSEL — pré-pronto; a pessoa só escolhe o prestador. Soma tudo automaticamente.
pedidos.post("/:id/romaneio-tassel", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["pedidos", "pedido.criar", "pedido.editar", "pedido.importar"]); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const ped = await c.env.DB.prepare("SELECT * FROM pedidos WHERE id = ?")
    .bind(id)
    .first<Record<string, string>>();
  if (!ped) return c.json({ error: "pedido não encontrado" }, 404);
  const body = await c.req.json<{ prestador?: string }>().catch(() => ({}) as { prestador?: string });
  const prestador = (body.prestador || "").trim();

  const { results: itens } = await c.env.DB.prepare(
    "SELECT produto, ref, cor_grade, tamanho, qtd, parte, origem FROM pedido_itens WHERE pedido_id = ?"
  )
    .bind(id)
    .all<ItemBase>();
  const modelos = await catalogos(c.env);
  const valores = await tabelaTassel(c.env);
  const rom = romaneioTassel(itens, modelos, valores);
  if (rom.linhas.length === 0)
    return c.json(
      { error: "Nenhum tassel a confeccionar. Configure o Tassel/peça nos Modelos e tenha itens de peseira/almofada." },
      400
    );

  const baseNum = ped.codigo_pai || ped.producao_numero || ped.numero_erp || id.slice(0, 8);
  const info: PedidoInfo = {
    cliente: ped.cliente_nome,
    representante: ped.vendedor || "—",
    numero: baseNum,
    emissao: br(ped.data_pedido),
    entrega: br(ped.data_entrega),
  };
  await comIdentCliente(c.env, info, ped as never);
  const bytes = await gerarRomaneioTassel(info, prestador, rom);
  await c.env.BUCKET.put(`pedidos/${id}/romaneio-tassel.pdf`, bytes, {
    httpMetadata: { contentType: "application/pdf" },
  });
  return c.json({
    ok: true,
    url: `/api/pedidos/${id}/pdf/romaneio-tassel`,
    totalTasseis: rom.totalTasseis,
    totalValor: rom.totalValor,
  });
});

// GERAR PDFs — classifica e gera os PDFs (Parte Única OU Parte 1/2) + Pronta Entrega (kits)
pedidos.post("/:id/gerar-pdfs", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["pedidos", "pedido.criar", "pedido.editar", "pedido.importar", "estoque.criar_reposicao", "reposicao.nova"]); if ("erro" in g) return g.erro;
  const id = c.req.param("id");
  const ped = await c.env.DB.prepare("SELECT * FROM pedidos WHERE id = ?")
    .bind(id)
    .first<Record<string, string>>();
  if (!ped) return c.json({ error: "pedido não encontrado" }, 404);
  const body = await c.req
    .json<{ kit?: string; entregas?: Record<string, string> }>()
    .catch(() => ({}) as { kit?: string; entregas?: Record<string, string> });
  // Sem escolha explícita na geração, respeita o entrega_pe definido na criação do pedido
  // (não força "junto", que jogava os kits "separado" na coluna errada).
  const kitOpt =
    body.kit === "separado" ? "separado" : body.kit === "junto" ? "junto" : ped.entrega_pe === "separado" ? "separado" : "junto";
  // Escolha de envio POR PEDIDO guardada na aprovação/explosão (entregas_pe JSON por origem),
  // sobreposta pelo que vier explícito no corpo da geração.
  let entregasSalvas: Record<string, string> = {};
  try { entregasSalvas = ped.entregas_pe ? JSON.parse(ped.entregas_pe) : {}; } catch { entregasSalvas = {}; }
  const entregas = { ...entregasSalvas, ...(body.entregas || {}) };

  const { results: itens } = await c.env.DB.prepare(
    "SELECT produto, ref, cor_grade, tamanho, qtd, parte, origem FROM pedido_itens WHERE pedido_id = ?"
  )
    .bind(id)
    .all<ItemBase>();
  const modelos = await catalogos(c.env);
  const cl = classificar(itens, modelos);

  const baseNum = ped.codigo_pai || ped.producao_numero || ped.numero_erp || id.slice(0, 8);
  // Dados do cliente (razão social, CNPJ, CEP, cidade/UF) para o cabeçalho da OP.
  const clienteId = await clienteDoPedido(c.env, ped);
  const cli = clienteId
    ? await c.env.DB.prepare(
        "SELECT razao_social, fantasia, cnpj, cep, cidade, uf, endereco, numero, complemento, bairro, telefone FROM clientes WHERE id = ?"
      )
        .bind(clienteId)
        .first<{
          razao_social: string | null; fantasia: string | null;
          cnpj: string | null;
          cep: string | null;
          cidade: string | null;
          uf: string | null;
          endereco: string | null;
          numero: string | null;
          complemento: string | null;
          bairro: string | null;
          telefone: string | null;
        }>()
    : null;
  const cidadeUf = [cli?.cidade, cli?.uf].map((s) => (s || "").trim()).filter(Boolean).join(" - ");
  const info: PedidoInfo = {
    cliente: ped.cliente_nome,
    representante: ped.vendedor || "—",
    numero: baseNum,
    pedidos: ped.codigo_pai ? ped.numero_erp || "" : "",
    emissao: br(ped.data_pedido),
    entrega: br(ped.data_entrega),
    observacao: ped.observacao || "",
    razaoSocial: cli?.razao_social || "",
    fantasia: cli?.fantasia || "",
    cnpj: cli?.cnpj || ped.cliente_cnpj || "",
    telefone: cli?.telefone || ped.cliente_fone || "",
    endereco: enderecoLinha(cli),
    cep: cli?.cep || "",
    cidadeUf,
  };

  const cores = await coresParaPdf(c.env, coresUsadas(itens));
  const kitItens = itens.filter((it) => ehKit(it, modelos));
  const peJobs = buildPEJobs(kitItens, entregas, kitOpt, modelos, baseNum);
  const jobs = [...montarJobs(cl), ...peJobs, ...montarJobsRevisao(cl), ...buildRevisaoPEJobs(kitItens, modelos, baseNum)];

  // limpa PDFs de PE/Revisão antigos (a divisão por pedido/junto/separado pode ter mudado;
  // tipos são dinâmicos por origem numa explosão, então varre o R2 pelo prefixo).
  const antigos = await c.env.BUCKET.list({ prefix: `pedidos/${id}/` });
  for (const o of antigos.objects) {
    const f = o.key.split("/").pop() || "";
    if (/^(pronta-entrega|revisao-pe|revisao-producao)/.test(f) && f.endsWith(".pdf")) await c.env.BUCKET.delete(o.key);
  }

  for (const job of jobs) await anexarCombinacoes(c.env, job.blocos);
  const arquivos: { tipo: string; label: string; url: string }[] = [];
  for (const job of jobs) {
    const codigo = codigoParte(baseNum, TIPOS_PDF[job.tipo]?.suf ?? "");
    // TECELAGEM junta capa + almofada (mesma peça na máquina); REVISÃO (noMerge) mantém separado.
    const blocosFinais = job.noMerge ? job.blocos : juntarCapaAlmofadaBlocos(job.blocos);
    await marcarPecasDosKits(c.env, blocosFinais);
    const bytes = await gerarPdfParte(job.label, job.sub, job.banda, { ...info, numero: codigo }, blocosFinais, cores, job.modo ?? "producao");
    const key = `pedidos/${id}/${job.tipo}.pdf`;
    await c.env.BUCKET.put(key, bytes, { httpMetadata: { contentType: "application/pdf" } });
    arquivos.push({ tipo: job.tipo, label: `${codigo} · ${job.label}`, url: `/api/pedidos/${id}/pdf/${job.tipo}` });
  }
  const temSep = peJobs.some((j) => j.tipo.startsWith("pronta-entrega-sep"));
  const temJun = peJobs.some((j) => j.tipo.startsWith("pronta-entrega") && !j.tipo.startsWith("pronta-entrega-sep"));
  const entregaResumo = !peJobs.length ? null : temSep && temJun ? "misto" : temSep ? "separado" : "junto";
  await c.env.DB.prepare("UPDATE pedidos SET status = 'conferido', entrega_pe = ? WHERE id = ?")
    .bind(entregaResumo, id)
    .run();

  // cria/atualiza os cards de produção. Partes 1/2/Única ficam na Tecelagem.
  const reposicao = !!Number(ped.reposicao);
  const inserirTecelagem = async (parte: string, blocos: ReturnType<typeof classificar>["kits"]) => {
    if (!blocos.length) return;
    const pecas = blocos.reduce((s, b) => s + b.total, 0);
    await c.env.DB.prepare(
      // Nasce bloqueado (cadeado do PCP) — POR PARTE. O ON CONFLICT NÃO mexe em bloqueado,
      // então re-salvar o pedido não re-tranca uma parte que o PCP já liberou.
      `INSERT INTO producao (pedido_id, parte, pecas, resumo, bloqueado) VALUES (?, ?, ?, ?, 1)
       ON CONFLICT(pedido_id, parte) DO UPDATE SET pecas = excluded.pecas, resumo = excluded.resumo`
    )
      .bind(id, parte, pecas, `${blocos.length} modelo(s)`)
      .run();
  };
  if (cl.modo === "unica") await inserirTecelagem("parte-unica", cl.parteUnica!);
  else {
    await inserirTecelagem("parte-1", cl.parte1!);
    await inserirTecelagem("parte-2", cl.parte2!);
  }

  // Pronta-entrega (kit):
  //  • Reposição (produzir p/ estocar): um card na Tecelagem.
  //  • Pedido de cliente: NASCE no Estoque e separa JUNTO × SEPARADO por sub-pedido
  //    (numa OP consolidada, cada pedido pode ser junto ou separado) → 2 cards:
  //      pronta-entrega (junto)  → "Pronta entrega com produção" (pronto)
  //      pronta-entrega-sep (sep) → "Separação" (fazendo)
  if (cl.temKit && reposicao) {
    await inserirTecelagem("pronta-entrega", cl.kits);
  } else if (cl.temKit) {
    const kitItens = itens.filter((it) => ehKit(it, modelos));
    const ehSep = (it: ItemBase) => (entregas[origemDe(it, baseNum)] ?? kitOpt) === "separado";
    // Pedido SÓ de pronta entrega (nada a produzir) vai sempre pra Separação, pra ser bipado.
    const soPronta = !(cl.modo === "unica" ? cl.parteUnica?.length : (cl.parte1?.length || cl.parte2?.length));
    const grupos: { parte: string; blocos: ReturnType<typeof classificar>["kits"]; status: string }[] = [
      { parte: "pronta-entrega", blocos: agrupar(kitItens.filter((it) => !ehSep(it)), modelos), status: soPronta ? "fazendo" : "pronto" },
      { parte: "pronta-entrega-sep", blocos: agrupar(kitItens.filter(ehSep), modelos), status: "fazendo" },
    ];
    for (const g of grupos) {
      if (!g.blocos.length) {
        // sem itens nessa modalidade: remove o card (se existir e ainda não começou)
        await c.env.DB.prepare(
          `DELETE FROM producao WHERE pedido_id = ? AND parte = ?
             AND operador IS NULL AND iniciado_em IS NULL AND finalizado_em IS NULL`
        )
          .bind(id, g.parte)
          .run();
        continue;
      }
      const pecas = g.blocos.reduce((s, b) => s + b.total, 0);
      await c.env.DB.prepare(
        `INSERT INTO producao (pedido_id, parte, setor, status, pecas, resumo, bloqueado) VALUES (?, ?, 'estoque', ?, ?, ?, 1)
         ON CONFLICT(pedido_id, parte) DO UPDATE SET pecas = excluded.pecas, resumo = excluded.resumo,
           setor = excluded.setor, status = excluded.status
         WHERE producao.operador IS NULL AND producao.iniciado_em IS NULL AND producao.finalizado_em IS NULL`
      )
        .bind(id, g.parte, g.status, pecas, `${g.blocos.length} modelo(s)`)
        .run();
    }
  }

  // BAIXA AUTOMÁTICA no estoque de produtos: pedido de CLIENTE (não-reposição) com
  // pronta-entrega dá baixa das peças ao gerar os PDFs (idempotente). Itens sem produto
  // vinculado são listados com a localização na produção (setor/status).
  let baixaEstoque: Awaited<ReturnType<typeof baixaProntaEntrega>> & { producao?: unknown } | null = null;
  if (!reposicao) {
    const kitItens = itens.filter((it) => ehKit(it, modelos));
    if (kitItens.length) {
      baixaEstoque = await baixaProntaEntrega(c.env, { id, numero: baseNum }, kitItens);
      if (baixaEstoque.semVinculo.length) baixaEstoque.producao = await localizacaoProducao(c.env, id);
      // Se a baixa fez algum produto atingir o mínimo, avisa por push (estoque baixo).
      const n = baixaEstoque.alertas.length;
      if (n) c.executionCtx.waitUntil(enviarPush(c.env, {
        titulo: "⚠️ Estoque baixo",
        corpo: n === 1 ? `${baixaEstoque.alertas[0].nome} precisa de reposição.` : `${n} produtos precisam de reposição.`,
        url: "/produtos?aba=reposicao",
        tag: "reposicao",
      }));
    }
  }

  try { await registrarAbertura(c.env, id, "pdf", "PDFs de produção gerados: " + (arquivos as { tipo?: string; label?: string }[]).map((a) => a.label || a.tipo).filter(Boolean).join(", "), g.u.nome || null); } catch { /* ok */ }
  return c.json({ modo: cl.modo, temKit: cl.temKit, arquivos, baixaEstoque });
});

// PDF do CLIENTE (espelho do pedido): documento ÚNICO, sem Parte 1/2, com os
// valores de venda por item e o total — para enviar ao cliente. Gerado na hora.
// PRÉVIA DA EXPLOSÃO (nada é gravado): monta, só na memória, o pedido consolidado que a explosão vai criar,
// a partir dos pedidos ainda em "A conferir/Aceito". Serve para imprimir as folhas ANTES de finalizar.
// Chamada com /api/pedidos/previa/pdf-...?ids=a,b&pai=007.
async function previaExplosao(env: Env, idsTxt: string, pai: string) {
  const ids = idsTxt.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 60);
  if (ids.length < 2) return null;
  const ph = ids.map(() => "?").join(",");
  const { results: peds } = await env.DB.prepare(
    `SELECT id, numero_erp, cliente_nome, data_pedido, data_entrega FROM pedidos WHERE id IN (${ph}) AND COALESCE(erp_integracao,0)=1 AND status IN ('aguardando_aprovacao','aguardando_explosao')`
  ).bind(...ids).all<{ id: string; numero_erp: string; cliente_nome: string; data_pedido: string | null; data_entrega: string | null }>();
  if (peds.length < 2) return null;
  const { results: raw } = await env.DB.prepare(
    `SELECT pedido_id, produto, ref, cor_grade, tamanho, qtd, COALESCE(kit,0) AS kit, COALESCE(valor_unit,0) AS valor_unit FROM pedido_itens WHERE pedido_id IN (${ph}) ORDER BY produto, tamanho`
  ).bind(...ids).all<Record<string, unknown>>();
  const porId = new Map(peds.map((p) => [p.id, p]));
  const clientes = [...new Set(peds.map((p) => p.cliente_nome))];
  const ped: Record<string, string> = {
    id: "previa",
    numero_erp: peds.map((p) => p.numero_erp).join(", "),
    cliente_nome: clientes.length === 1 ? clientes[0] : "VÁRIOS CLIENTES",
    codigo_pai: pai || "",
    data_pedido: peds.map((p) => p.data_pedido).filter(Boolean).sort()[0] || "",
    data_entrega: peds.map((p) => p.data_entrega).filter(Boolean).sort()[0] || "",
  };
  const itens = raw.map((r) => {
    const o = porId.get(String(r.pedido_id));
    return { ...r, parte: "unico", origem: o?.numero_erp || null, origem_cliente: o?.cliente_nome || null };
  });
  return { ped, itens };
}

// Pedido do CATÁLOGO guarda o nome do cartão da loja ("Casale"); o PDF precisa do nome do código no Syntech (tem PESEIRA/ALM e a
// medida), igual ao que a produção (C…) recebe. Sem isto peseira e almofada saem numa linha só, com tamanho UN.
const nomeItem = (ped: Record<string, string> | null | undefined) => ped?.canal === "loja_b2b"
  ? "COALESCE((SELECT NULLIF(TRIM(e.nome),'') FROM erp_produtos e WHERE e.ref=pedido_itens.ref LIMIT 1), produto) AS produto"
  : "produto";
pedidos.get("/:id/pdf-cliente", async (c) => {
  { const k = await capacidades(c); if (k && !k.cap.imprimir) return c.json({ error: "sem_permissao", msg: "Você não tem permissão para imprimir documentos." }, 403); }
  const id = c.req.param("id");
  await abriuPdf(c, id, "Espelho do pedido (cliente)");
  const separar = c.req.query("separar") === "1"; // explosão: 1 cópia por pedido de origem (com o cliente certo)
  const previa = id === "previa" ? await previaExplosao(c.env, c.req.query("ids") || "", c.req.query("pai") || "") : null;
  if (id === "previa" && !previa) return c.json({ error: "pedido não encontrado" }, 404);
  const ped = previa ? previa.ped : await c.env.DB.prepare("SELECT * FROM pedidos WHERE id = ?")
    .bind(id)
    .first<Record<string, string>>();
  if (!ped) return c.json({ error: "pedido não encontrado" }, 404);
  let itens = (previa ? previa.itens : (await c.env.DB.prepare(
    `SELECT ${nomeItem(ped)}, ref, cor_grade, tamanho, qtd, parte, origem, origem_cliente, valor_unit FROM pedido_itens WHERE pedido_id = ?`
  )
    .bind(id)
    .all<ItemBase & { origem_cliente?: string | null }>()).results) as (ItemBase & { origem_cliente?: string | null })[];
  // PREÇO COM O ACRÉSCIMO DA FORMA DE PAGAMENTO: o Syntech soma os juros do prazo (tabela PRAZO) em cada produto.
  // No PDF do cliente o valor de cada item já sai aumentado (mesma conta da loja: arredonda em centavos por unidade),
  // sem escrever a palavra "juros". Só afeta a via do cliente; nada é gravado.
  {
    const jurosPrazo = Number((await c.env.DB.prepare("SELECT juros FROM erp_prazos WHERE codigo = ?").bind(String(ped.loja_cod_prazo || "")).first<{ juros: number | null }>().catch(() => null))?.juros) || 0;
    if (jurosPrazo > 0) itens = itens.map((it) => ({ ...it, valor_unit: Math.round((Number(it.valor_unit) || 0) * (1 + jurosPrazo / 100) * 100) / 100 }));
  }
  // ?envio=<cartão do Fiscal>: o mesmo PDF, só com o que vai naquele envio (entrega parcial ou o restante)
  const envio = c.req.query("envio") || "";
  let avisoEnvio = "", sufixoEnvio = "";
  if (envio && envio.replace(/~E\d+$/, "") === id) {
    const r = await itensDoEnvio(c.env, envio, itens);
    if (!r) return c.json({ error: "Não consegui separar os itens deste envio com segurança. Imprima o pedido inteiro e avise o suporte." }, 409);
    if (r.indo < r.total) {
      itens = r.itens;
      sufixoEnvio = /~E\d+$/.test(envio) ? " · " + envio.split("~")[1] : "";
      avisoEnvio = `ENVIO PARCIAL: ${r.indo} de ${r.total} peças do pedido.`;
    }
  }
  const modelos = await catalogos(c.env);
  const blocos = agrupar(itens, modelos);
  const baseNum = ped.codigo_pai || ped.producao_numero || ped.numero_erp || id.slice(0, 8);
  // Dados completos do cliente (cadastro) pro cabeçalho do Espelho do Pedido.
  const clienteId = await clienteDoPedido(c.env, ped);
  const cli = clienteId
    ? await c.env.DB.prepare(
        "SELECT razao_social, fantasia, cnpj, cep, cidade, uf, endereco, numero, complemento, bairro, telefone FROM clientes WHERE id = ?"
      )
        .bind(clienteId)
        .first<{
          razao_social: string | null; fantasia: string | null; cnpj: string | null; cep: string | null; cidade: string | null; uf: string | null;
          endereco: string | null; numero: string | null; complemento: string | null; bairro: string | null; telefone: string | null;
        }>()
    : null;
  const info: PedidoInfo = {
    cliente: ped.cliente_nome,
    representante: ped.vendedor || "—",
    numero: baseNum + sufixoEnvio,
    pedidos: ped.codigo_pai ? ped.numero_erp || "" : "",
    emissao: br(ped.data_pedido),
    entrega: br(ped.data_entrega),
    observacao: [avisoEnvio, ped.observacao || ""].filter(Boolean).join(" "),
    razaoSocial: cli?.razao_social || "",
    fantasia: cli?.fantasia || "",
    cnpj: cli?.cnpj || ped.cliente_cnpj || "",
    telefone: cli?.telefone || ped.cliente_fone || "",
    endereco: enderecoLinha(cli),
    cep: cli?.cep || "",
    cidadeUf: [cli?.cidade, cli?.uf].map((s) => (s || "").trim()).filter(Boolean).join(" - "),
    formaPagamento: String(ped.loja_forma_desc || ped.loja_cod_prazo || "").trim(), // só na via do cliente (a via da produção não leva)
    descontoPct: Number((ped as Record<string, unknown>).loja_desc_pct) || 0,
  };
  // EXPLOSÃO + separar=1: uma cópia do cliente POR PEDIDO de origem (cada um com o cliente certo
  // e o preço real). Serve pra entregar a cópia certa pra cada cliente da explosão.
  if (separar && itens.some((it) => (it.origem || "").trim())) {
    const origens = [...new Set(itens.map((it) => String(it.origem || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt"));
    const partes: Uint8Array[] = [];
    for (const org of origens) {
      const sub = itens.filter((it) => String(it.origem || "").trim() === org);
      const blocosOrg = agrupar(sub, modelos);
      const cliOrg = sub.find((it) => it.origem_cliente)?.origem_cliente || ped.cliente_nome;
      const infoOrg: PedidoInfo = { ...info, numero: org, pedidos: "", cliente: cliOrg };
      const coresOrg = await coresParaPdf(c.env, coresUsadas(sub));
      const fotosOrg = await fotosProdutoDoPedido(c.env, blocosOrg.map((b) => b.modelo));
      if (blocosOrg.some((b) => !fotosOrg[(b.modelo || "").toUpperCase().trim()])) await completarFotosPeloCatalogo(c.env, await gerarDocSite(c.env, true).catch(() => null), blocosOrg, fotosOrg);
      await marcarPecasDosKits(c.env, blocosOrg);
      partes.push(await gerarPdfCliente(infoOrg, blocosOrg, coresOrg, fotosOrg));
    }
    const pdf = await mergePdfs(partes);
    return new Response(pdf, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="cliente-${baseNum}.pdf"` } });
  }
  const cores = await coresParaPdf(c.env, coresUsadas(itens));
  const fotosProduto = await fotosProdutoDoPedido(c.env, blocos.map((b) => b.modelo));
  // Foto que o cadastro antigo não tem: busca no catálogo atual da loja (fotos do painel, galeria e Syntech), igual ao PDF do portal.
  if (blocos.some((b) => !fotosProduto[(b.modelo || "").toUpperCase().trim()])) {
    await completarFotosPeloCatalogo(c.env, await gerarDocSite(c.env, true).catch(() => null), blocos, fotosProduto);
  }
  await marcarPecasDosKits(c.env, blocos);
  const bytes = await gerarPdfCliente(info, blocos, cores, fotosProduto);
  return new Response(bytes, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="pedido-${baseNum}.pdf"`,
    },
  });
});

// PDF de PRODUÇÃO (padrão Big Tricot, com os campos de ticar). Vale pra qualquer pedido
// (conferência ou explosão). ?separar=1 -> explosão sai UMA folha por pedido de origem
// (pra saber de quem são as peças); padrão = tudo JUNTO (modelos em ordem alfabética, que o
// agrupar já garante). Reaproveita a MESMA geração da prévia (gerarPdfParte), só lendo do banco.
// Pedido de VENDA: item de ESTOQUE (código KT/ED ou kit com receita, ex.: MA1103-2) é pronta entrega e NUNCA vai para a tecelagem,
// mesmo se o pedido foi gravado sem a marca de kit. Reposição não entra (nela a peça KT é produzida).
async function marcarEstoqueVenda<T extends ItemBase>(env: Env, ped: Record<string, unknown>, itens: T[]): Promise<T[]> {
  if (Number(ped?.reposicao) === 1 || String(ped?.reposicao) === "1") return itens;
  const kits = await consumoDosKits(env);
  return itens.map((it) => (it.kit || !(ehKtEd(it.ref) || temReceita(kits, it.ref))) ? it : { ...it, kit: 1 });
}
pedidos.get("/:id/pdf-producao", async (c) => {
  { const k = await capacidades(c); if (k && !k.cap.imprimir) return c.json({ error: "sem_permissao", msg: "Você não tem permissão para imprimir documentos." }, 403); }
  const id = c.req.param("id");
  await abriuPdf(c, id, "Ficha de produção");
  const separar = c.req.query("separar") === "1";
  const previa = id === "previa" ? await previaExplosao(c.env, c.req.query("ids") || "", c.req.query("pai") || "") : null;
  const ped = previa ? previa.ped : await c.env.DB.prepare("SELECT * FROM pedidos WHERE id = ?").bind(id).first<Record<string, string>>();
  if (!ped) return c.json({ error: "pedido não encontrado" }, 404);
  let itens = (previa ? previa.itens : (await c.env.DB.prepare(
    `SELECT ${nomeItem(ped)}, ref, cor_grade, tamanho, qtd, parte, COALESCE(kit,0) AS kit, origem, origem_cliente FROM pedido_itens WHERE pedido_id = ?`
  ).bind(id).all<ItemBase & { origem_cliente?: string | null }>()).results) as (ItemBase & { origem_cliente?: string | null })[];
  if (!itens.length) return c.json({ error: "pedido sem itens" }, 400);
  itens = await marcarEstoqueVenda(c.env, ped, itens);
  const modelos = await catalogos(c.env);
  const baseNum = ped.codigo_pai || ped.producao_numero || ped.numero_erp || id.slice(0, 8);
  const partesDe = async (sub: (ItemBase & { origem_cliente?: string | null })[], numero: string, cliente: string): Promise<Uint8Array[]> => {
    const cl = classificar(sub, modelos);
    // SÓ a produção da tecelagem (o que vai ser tecido). A PRONTA ENTREGA NÃO passa pela tecelagem
    // — ela sai só na folha de "Pronta entrega (separação)". Por isso buildPEJobs não entra aqui.
    const jobs = montarJobs(cl);
    for (const job of jobs) await anexarCombinacoes(c.env, job.blocos);
    const cores = await coresParaPdf(c.env, coresUsadas(sub));
    const info: PedidoInfo = { cliente, representante: ped.vendedor || "—", numero, emissao: br(ped.data_pedido), entrega: br(ped.data_entrega), observacao: ped.observacao || "" };
    await comIdentCliente(c.env, info, { cliente_nome: cliente, ...(cliente === ped.cliente_nome ? { cliente_id: ped.cliente_id, cliente_codigo: ped.cliente_codigo, cliente_cnpj: ped.cliente_cnpj } : {}) });
    const out: Uint8Array[] = [];
    for (const job of jobs) {
      const codigo = codigoParte(numero, TIPOS_PDF[job.tipo]?.suf ?? "");
      const blocosFinais = job.noMerge ? job.blocos : juntarCapaAlmofadaBlocos(job.blocos);
      await marcarPecasDosKits(c.env, blocosFinais);
      out.push(await gerarPdfParte(job.label, job.sub, job.banda, { ...info, numero: codigo }, blocosFinais, cores, job.modo ?? "producao", out.length > 0));
    }
    return out;
  };
  let partes: Uint8Array[] = [];
  if (separar && itens.some((it) => (it.origem || "").trim())) {
    const origens = [...new Set(itens.map((it) => String(it.origem || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt"));
    for (const org of origens) {
      const sub = itens.filter((it) => String(it.origem || "").trim() === org);
      const cli = sub.find((it) => it.origem_cliente)?.origem_cliente || ped.cliente_nome;
      partes = partes.concat(await partesDe(sub, org, cli));
    }
  } else {
    partes = await partesDe(itens, baseNum, ped.cliente_nome);
  }
  if (!partes.length) return c.json({ error: "Este pedido não tem produção na tecelagem — é pronta entrega. Use o “Romaneio de separação”." }, 400);
  const pdf = await numerarPaginas(await mergePdfs(partes), "Pedido " + baseNum);
  return new Response(pdf, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="producao-${baseNum}.pdf"` } });
});

// PDF da PRONTA ENTREGA (separação): SÓ os itens de pronta entrega (kits), pro pessoal do estoque
// separar. No pedido misto, sai só a parte que vai antes. Avisa se o pedido não tiver pronta entrega.
pedidos.get("/:id/pdf-pronta-entrega", async (c) => {
  { const k = await capacidades(c); if (k && !k.cap.imprimir) return c.json({ error: "sem_permissao", msg: "Você não tem permissão para imprimir documentos." }, 403); }
  const id = c.req.param("id");
  await abriuPdf(c, id, "Ficha de pronta entrega");
  const previa = id === "previa" ? await previaExplosao(c.env, c.req.query("ids") || "", c.req.query("pai") || "") : null;
  const ped = previa ? previa.ped : await c.env.DB.prepare("SELECT * FROM pedidos WHERE id = ?").bind(id).first<Record<string, string>>();
  if (!ped) return c.json({ error: "pedido não encontrado" }, 404);
  let itens = (previa ? previa.itens : (await c.env.DB.prepare(
    `SELECT ${nomeItem(ped)}, ref, cor_grade, tamanho, qtd, parte, COALESCE(kit,0) AS kit, origem FROM pedido_itens WHERE pedido_id = ?`
  ).bind(id).all<ItemBase>()).results) as ItemBase[];
  itens = await marcarEstoqueVenda(c.env, ped, itens);
  const modelos = await catalogos(c.env);
  const kitItens = itens.filter((it) => ehKit(it, modelos));
  if (!kitItens.length) return c.json({ error: "Este pedido não tem itens para separar no estoque." }, 400);
  const baseNum = ped.codigo_pai || ped.producao_numero || ped.numero_erp || id.slice(0, 8);
  const info: PedidoInfo = { cliente: ped.cliente_nome, representante: ped.vendedor || "—", numero: baseNum, emissao: br(ped.data_pedido), entrega: br(ped.data_entrega), observacao: ped.observacao || "" };
  await comIdentCliente(c.env, info, ped as never);
  // ROMANEIO DE SEPARAÇÃO: cada kit com as peças que saem do estoque (receita do Syntech), uma linha por peça.
  const grupos: SepGrupo[] = [];
  for (const it of kitItens) {
    const q = Math.max(1, Math.trunc(Number(it.qtd) || 1));
    const ref = String(it.ref || "").trim();
    const cor = String(it.cor_grade || "").trim();
    const { results: rec } = await c.env.DB.prepare(
      "SELECT r.componente_ref AS cref, r.quantidade AS q, r.tamanho AS tam, p.nome AS nome, p.tamanhos AS tamanhos FROM erp_kit_receita r LEFT JOIN erp_produtos p ON p.ref=r.componente_ref WHERE upper(r.kit_ref)=upper(?)"
    ).bind(ref).all<{ cref: string; q: number; tam: string | null; nome: string | null; tamanhos: string | null }>();
    const mi = resolverModelo(it, modelos);
    if (rec && rec.length) {
      const linhas: (SepLinha & { aviso?: string | null })[] = rec.map((r) => {
        const id = tipoDaPeca(r.cref, r.nome, it.produto); // regra única: código da peça, depois o cadastro
        const produto = id.tipo || "Peça";
        let medida = String(r.tam || "").trim();
        try { const m = (JSON.parse(r.tamanhos || "[]") as { tamanho?: string; medida?: string }[]).find((x) => String(x.tamanho || "").trim().toLowerCase() === medida.toLowerCase()); if (m?.medida && m.medida.length <= 14) medida = m.medida; } catch { /* mantém o código */ }
        return { aviso: id.aviso, produto, ref: r.cref, tamanho: pcFmt(medida), cor, qtd: Math.max(1, Math.trunc(Number(r.q) || 1)) * q };
      }).sort((x, y) => (/^(Capa|Almofada)$/.test(x.produto) ? 1 : 0) - (/^(Capa|Almofada)$/.test(y.produto) ? 1 : 0) || x.ref.localeCompare(y.ref));
      const conferir = linhas.filter((l) => l.aviso).map((l) => l.ref);
      const porKit = linhas.reduce((n, l) => n + l.qtd, 0) / q;
      const ench = /^[A-Z]A\d/i.test(ref) || (/ENCH/i.test(it.produto || "") && !/S\/\s*ENCH|SEM\s+ENCH/i.test(it.produto || ""));
      grupos.push({ titulo: pcKitNome(it.produto), ref: (ref.match(/\d{3,5}/) || [""])[0], cor, qtdRotulo: q + (q === 1 ? " kit" : " kits"), comp: mi?.composicao || "", nota: `Kit de ${porKit} peças${ench ? " com enchimento" : ""}${conferir.length ? " · CONFERIR TIPO: " + conferir.join(", ") : ""}`, linhas });
    } else {
      // peça avulsa do estoque (KT/ED) ou kit sem receita: uma linha só
      const produto = tipoDaPeca(ref, it.produto).tipo || String(it.produto || "").trim().split(/\s+/)[0] || "Peça";
      grupos.push({ titulo: String(it.produto || ref), ref: (ref.match(/\d{3,5}/) || [""])[0], cor, qtdRotulo: q + (q === 1 ? " peça" : " peças"), comp: mi?.composicao || "", nota: "Peça avulsa do estoque", linhas: [{ produto, ref, tamanho: pcFmt(String(it.tamanho || "").trim()), cor, qtd: q }] });
    }
  }
  if (!grupos.length) return c.json({ error: "Este pedido não tem itens para separar no estoque." }, 400);
  const pdf = await gerarPdfSeparacao(info, grupos);
  return new Response(pdf, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="separacao-${baseNum}.pdf"` } });
});

// LISTA os PDFs de produção já gerados (persistente: lê do R2). Assim a tela do pedido
// mostra os botões "Visualizar PDF" mesmo depois de recarregar.
const TIPOS_PDF: Record<string, { nome: string; suf: string }> = {
  "parte-unica": { nome: "PARTE ÚNICA", suf: "" },
  "parte-1": { nome: "PARTE 1", suf: "-P1" },
  "parte-2": { nome: "PARTE 2", suf: "-P2" },
  "pronta-entrega": { nome: "PRONTA ENTREGA (JUNTO)", suf: "-PE" },
  "pronta-entrega-sep": { nome: "PRONTA ENTREGA (SEPARADO)", suf: "-PE-SEP" },
  "revisao-producao": { nome: "REVISÃO · PRODUÇÃO", suf: "-REV" },
  "revisao-pe": { nome: "REVISÃO · PRONTA ENTREGA", suf: "-REV-PE" },
};
const ORDEM_PDF = ["parte-unica", "parte-1", "parte-2", "pronta-entrega", "pronta-entrega-sep", "revisao-producao", "revisao-pe"];
// Código da parte: número único → "2030-P1"; vários números → "2030, 2031 (P1)".
function codigoParte(baseNum: string, suf: string): string {
  if (!suf) return baseNum;
  return baseNum.includes(",") ? `${baseNum} (${suf.replace("-", "")})` : `${baseNum}${suf}`;
}
// Metadados de um tipo de PDF, inclusive os DINÂMICOS por pedido de origem (explosão):
// pronta-entrega-<o>, pronta-entrega-sep-<o>, revisao-pe-<o>. null = tipo desconhecido.
function tipoInfo(tipo: string): { nome: string; suf: string } | null {
  if (tipo in TIPOS_PDF) return TIPOS_PDF[tipo];
  let m = tipo.match(/^pronta-entrega-sep-(.+)$/);
  if (m) return { nome: `PRONTA ENTREGA (SEPARADO) · Pedido ${m[1]}`, suf: `-PE-SEP-${m[1]}` };
  m = tipo.match(/^pronta-entrega-(.+)$/);
  if (m) return { nome: `PRONTA ENTREGA (JUNTO) · Pedido ${m[1]}`, suf: `-PE-${m[1]}` };
  m = tipo.match(/^revisao-pe-(.+)$/);
  if (m) return { nome: `REVISÃO · PRONTA ENTREGA · Pedido ${m[1]}`, suf: `-REV-PE-${m[1]}` };
  return null;
}
pedidos.get("/:id/pdfs", async (c) => {
  const id = c.req.param("id");
  const ped = await c.env.DB.prepare("SELECT numero_erp, codigo_pai, producao_numero FROM pedidos WHERE id = ?")
    .bind(id)
    .first<{ numero_erp: string | null; codigo_pai: string | null; producao_numero: string | null }>();
  const baseNum = ped?.codigo_pai || ped?.producao_numero || ped?.numero_erp || id.slice(0, 8);
  const list = await c.env.BUCKET.list({ prefix: `pedidos/${id}/` });
  const tipos = new Set(
    list.objects
      .map((o) => o.key.split("/").pop() || "")
      .filter((f) => f.endsWith(".pdf"))
      .map((f) => f.slice(0, -4))
      .filter((t) => tipoInfo(t) !== null)
  );
  // Ordem: os tipos fixos (ORDEM_PDF) primeiro; depois os dinâmicos por pedido (PE/revisão PE).
  const fixos = ORDEM_PDF.filter((t) => tipos.has(t));
  const dinamicos = [...tipos].filter((t) => !(t in TIPOS_PDF)).sort();
  const arquivos = [...fixos, ...dinamicos].map((tipo) => {
    const ti = tipoInfo(tipo)!;
    const codigo = codigoParte(baseNum, ti.suf);
    return {
      tipo,
      codigo,
      label: `${codigo} · ${ti.nome}`,
      url: `/api/pedidos/${id}/pdf/${tipo}`,
    };
  });
  return c.json({ arquivos });
});

// DOWNLOAD de um PDF gerado (parte-unica | parte-1 | parte-2 | pronta-entrega)
pedidos.get("/:id/pdf/:tipo", async (c) => {
  const id = c.req.param("id");
  const tipo = c.req.param("tipo");
  const obj = await c.env.BUCKET.get(`pedidos/${id}/${tipo}.pdf`);
  if (!obj) return c.json({ error: "PDF não gerado" }, 404);
  const rotuloPdf = tipo === "romaneio-costura" ? "Romaneio de costura" : tipo === "romaneio-tassel" ? "Romaneio de tassel" : "Ficha de produção — " + (tipoInfo(tipo)?.nome || tipo);
  registrarAbertura(c.env, id, "pdf", "PDF aberto: " + rotuloPdf, (await usuarioLogado(c.env, c))?.nome || null).catch(() => {});
  const ped = await c.env.DB.prepare("SELECT numero_erp, codigo_pai, producao_numero FROM pedidos WHERE id = ?")
    .bind(id)
    .first<{ numero_erp: string | null; codigo_pai: string | null; producao_numero: string | null }>();
  const baseNum = ped?.codigo_pai || ped?.producao_numero || ped?.numero_erp || id.slice(0, 8);
  const nome = codigoParte(baseNum, tipoInfo(tipo)?.suf ?? "");
  return new Response(obj.body, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${nome}.pdf"`,
    },
  });
});

// ESPELHO DO PEDIDO (cliente): PDF ÚNICO com valores, gerado na hora (não salva no R2).
pedidos.get("/:id/pdf-cliente", async (c) => {
  const id = c.req.param("id");
  const ped = await c.env.DB.prepare("SELECT * FROM pedidos WHERE id = ?")
    .bind(id)
    .first<Record<string, string>>();
  if (!ped) return c.json({ error: "pedido não encontrado" }, 404);

  const { results: itens } = await c.env.DB.prepare(
    "SELECT produto, ref, cor_grade, tamanho, qtd, parte, origem, valor_unit FROM pedido_itens WHERE pedido_id = ?"
  )
    .bind(id)
    .all<ItemBase>();
  if (!itens.length) return c.json({ error: "pedido sem itens" }, 400);

  const modelos = await catalogos(c.env);
  const baseNum = ped.codigo_pai || ped.producao_numero || ped.numero_erp || id.slice(0, 8);
  const info: PedidoInfo = {
    cliente: ped.cliente_nome,
    representante: ped.vendedor || "—",
    numero: baseNum,
    pedidos: ped.codigo_pai ? ped.numero_erp || "" : "",
    emissao: br(ped.data_pedido),
    entrega: br(ped.data_entrega),
    observacao: ped.observacao || "",
  };
  await comIdentCliente(c.env, info, ped as never);
  // documento ÚNICO: agrupa TODOS os itens juntos (sem Parte 1/2).
  const blocos = agrupar(itens, modelos);
  const cores = await coresParaPdf(c.env, coresUsadas(itens));
  await marcarPecasDosKits(c.env, blocos);
  const pdf = await gerarPdfCliente(info, blocos, cores);
  return new Response(pdf, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="pedido-${baseNum}.pdf"`,
    },
  });
});

// DOWNLOAD do PDF original
pedidos.get("/:id/pdf", async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT pdf_key FROM pedidos WHERE id = ?")
    .bind(id)
    .first<{ pdf_key: string | null }>();
  if (!row?.pdf_key) return c.json({ error: "sem PDF" }, 404);
  const obj = await c.env.BUCKET.get(row.pdf_key);
  if (!obj) return c.json({ error: "arquivo não encontrado" }, 404);
  return new Response(obj.body, {
    headers: { "Content-Type": obj.httpMetadata?.contentType || "application/pdf" },
  });
});
