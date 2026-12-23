// Classifica os itens de um pedido em Parte 1 / Parte 2 (ou Parte Única) + Kits (Pronta Entrega),
// agrupando por Modelo + Ref + Cor com quebra por Tamanho.
//
// Regras (Big Tricot):
//  • Parte 1 = modelos da Máquina 3; restante = Parte 2; se não houver nenhum modelo
//    da Parte 1 no pedido → Parte Única.
//  • Kit (Pronta Entrega) SÓ quando o nome do produto traz a palavra "KIT" (ex.: "KIT ASPEN 90x200").
//  • O modelo de cada item é resolvido por CÓDIGO (grade) primeiro — bem mais confiável que o
//    nome — e só então pelo nome (prefixo PES/MAN/ALMOFADA + modelo, ou nome contido no texto).

import { formatarComposicao } from "./composicao";
import { valorDoTassel, type TabelaTassel } from "./tassel";
import { classe, codigoVisivel, codigoCompletoDoKit, tipoDaPeca } from "./identificacao";

export interface ItemBase {
  produto: string;
  ref?: string | null;
  cor_grade?: string | null;
  tamanho?: string | null;
  qtd: number;
  parte?: string | null;
  kit?: boolean | number | null; // marcado como kit (pronta-entrega/estoque) na criação
  origem?: string | null; // número do pedido de origem (OP que junta vários)
  valor_unit?: number | null; // preço de venda unitário (para o espelho do cliente)
}

export interface Bloco {
  modelo: string;
  ref: string;
  comp: string;
  cor: string;
  // cada linha traz o TIPO junto do tamanho (ex.: "Almofada 55X35", "Peseira 70X250")
  // tipo/tamanho identificam a LINHA (marcações, envios e romaneios usam): não mudar.
  // O que se MOSTRA pela regra única vai à parte: rot (tipo pelo código), cod (códigos reais da linha) e conferir.
  sizes: { tipo: string; tamanho: string; qtd: number; valorUnit?: number; comp?: string; tassel?: boolean; rot?: string; cod?: string; conferir?: string }[];
  rotRef?: string; // referência mostrada quando a do bloco é um código pai de kit
  total: number;
  valorTotal?: number; // soma de qtd × valor_unit das linhas (espelho do cliente)
  // Combinação de cores casada (nome do pedido = nome da combinação): as guias de fio GFx → cor.
  // Preenchida só no PDF da tecelagem, quando o produto tem uma combinação com o nome desta cor.
  guias?: { guia: string; cor: string }[];
}

export interface Classificacao {
  modo: "unica" | "split";
  parteUnica?: Bloco[];
  parte1?: Bloco[];
  parte2?: Bloco[];
  kits: Bloco[];
  temKit: boolean;
}

export function norm(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/-/g, " ")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
}

// Lista base dos modelos da Parte 1 (Máquina 3). Sempre entram como Parte 1 (o catálogo
// do banco pode sobrescrever), para a divisão em 2 partes nunca depender do seed remoto.
export const DEFAULT_PARTE1 = [
  "Aspen", "Elo", "Perola", "Balls", "Kora", "Celine",
  "Linea", "Rice", "Montana", "Daytona", "Otto", "Pipoca",
];

function titleCase(s: string): string {
  return s.toLowerCase().replace(/(^|\s)\S/g, (m) => m.toUpperCase());
}

// Modelo "cru" a partir do nome do produto do ERP: tira o prefixo (PESEIRA/PES./MANTA/MAN/
// ALMOFADA/ALM/KIT, com ou sem ponto) e pega a primeira palavra.
export function modeloDe(produto: string): string {
  const semPref = produto
    .trim()
    .replace(/^(PESEIRA|PES|MANTA|MAN|ALMOFADA|ALM|CAPA|KIT)\.?\s+/i, "")
    .trim();
  const primeira = semPref.split(/\s+/)[0] || semPref;
  return titleCase(primeira);
}

// Tipo do produto a partir do prefixo do nome (PES→Peseira, MAN→Manta, ALM→Almofada, CAPA, KIT).
// Importante: peseira e almofada do MESMO modelo são produtos diferentes e NÃO podem se misturar.
// Se não houver prefixo, infere pelo TAMANHO padrão (peseira 70x2.50, almofada 50x50, capa 45x45,
// manta 90x2.00 / 1.20x1.80).
const TAMANHO_PADRAO: Record<string, string> = {
  "70X250": "Peseira",
  "50X50": "Almofada",
  "45X45": "Capa",
  "90X200": "Manta",
  "120X180": "Manta",
};
// Ficha de produção: produto no formato "TRICOT PESEIRA 70X2.60 CM ..." (o Syntech manda o tamanho só como "UN").
// Sem isso, peseira e almofada da mesma cor caíam numa linha só ("UN — 45 peças"). Só vale para a ficha.
function tipoDoNome(produto: string): string {
  const m = (produto || "").toUpperCase().match(/(?:^|[^A-Z])(PESEIRA|MANTA|ALMOFADA|ALM|CAPA)(?![A-Z])/);
  if (!m) return "";
  return m[1] === "PESEIRA" ? "Peseira" : m[1] === "MANTA" ? "Manta" : m[1] === "CAPA" ? "Capa" : "Almofada";
}
function medidaDaFicha(tamanho: string | null | undefined, produto: string): string {
  const t = (tamanho || "").trim();
  if (/[0-9] *[xX] *[0-9]/.test(t)) return t;
  const m = (produto || "").match(/([0-9]+(?:[.,][0-9]+)?) *[xX] *([0-9]+(?:[.,][0-9]+)?)/);
  return m ? `${m[1]}X${m[2]}`.toUpperCase() : (t || "—");
}
export function tipoDe(produto: string, tamanho?: string | null): string {
  const m = produto.trim().match(/^(PESEIRA|PES|MANTA|MAN|ALMOFADA|ALM|CAPA|KIT)\b/i);
  if (m) {
    const t = m[1].toUpperCase();
    if (t === "PES" || t === "PESEIRA") return "Peseira";
    if (t === "MAN" || t === "MANTA") return "Manta";
    if (t === "ALM" || t === "ALMOFADA") return "Almofada";
    if (t === "CAPA") return "Capa";
    if (t === "KIT") return "Kit";
  }
  if (tamanho) {
    const t = tamanho.toUpperCase().replace(/[^0-9X]/g, "");
    if (TAMANHO_PADRAO[t]) return TAMANHO_PADRAO[t];
  }
  return "";
}

// Siglas de PRONTA ENTREGA que aparecem no CÓDIGO (ref) do produto (ex.: "OP1093", "OM-200").
// Lista confirmada pelo gestor: OP, OM, OC, OT.
// Atenção: "KT..." (componente de kit) continua NÃO valendo — só estas siglas específicas.
const PE_SIGLAS_REF = /^(?:OP|OM|OC|OT)(?![A-Za-z])/i;

// Kit / Pronta Entrega. Regras (nesta ordem):
//  1) it.kit marcado (pedido de estoque) OU o NOME contém a palavra "KIT" (ex.: "KIT ASPEN 90x200").
//  2) o CÓDIGO (ref) começa com uma sigla de pronta entrega: OP / OM / OC (ex.: "OP1093").
//  3) o MODELO está marcado como "pronta entrega" no cadastro (ex.: Manta Lumi) — precisa do catálogo.
// Obs.: um código "KT1092" (peseira/almofada componente de kit) NÃO vira kit sozinho.
export function ehKit(it: ItemBase, cat?: Catalogo): boolean {
  if (!!it.kit || /\bkit\b/i.test(it.produto || "")) return true;
  if (PE_SIGLAS_REF.test((it.ref || "").trim())) return true;
  if (cat) {
    const m = resolverModelo(it, cat);
    if (m?.prontaEntrega) return true;
  }
  return false;
}

// Tipo da PEÇA PRINCIPAL do kit pelo tamanho (largura) — regra da FICHA DE PRODUÇÃO (corte 75). A etiqueta usa o corte de 100 (pedidos.ts).
function tipoPorMedida(tamanho: string): string {
  const m = (tamanho || "").toUpperCase().replace(/\s/g, "").match(/^([\d.,]+)X([\d.,]+)/);
  if (!m) return "";
  const cm = (x: string) => {
    const n = parseFloat(x.replace(",", "."));
    return n < 10 ? Math.round(n * 100) : Math.round(n);
  };
  const W = cm(m[1]);
  const H = cm(m[2]);
  if (W <= 60 && H <= 60) return "Almofada";
  if (W <= 75) return "Peseira";
  return "Manta";
}

// Composição do kit lida do NOME do ERP: "KIT ASPEN +2- 55X35 C/ ENCHIMENTO" + tamanho da peça
// principal (ex.: 70X2.50) → "Peseira 70X2.50 + 2 Almofada 55X35 c/ ench.".
function composicaoKit(produto: string, tamanho: string, ref = ""): string {
  const nome = (produto || "").toUpperCase();
  const main = tipoPorMedida(tamanho) || "Peça";
  let label = `${main} ${tamanho}`.trim();
  // "+2- 55X35" → 2 peças; "+ 55X35" (sem hífen) NÃO é quantidade, é a medida.
  const count = nome.match(/\+\s*(\d+)(?!\s*[Xx\d.,])/)?.[1];
  const almSize = (
    nome.match(/\+\s*\d+(?:\s*-\s*|\s+)(\d[\d.,]*\s*X\s*\d[\d.,]*)/i)?.[1] ||
    nome.match(/(\d[\d.,]*\s*X\s*\d[\d.,]*)/i)?.[1]
  )?.replace(/\s+/g, "");
  const almTipo = /\bCAPA\b/.test(nome) || /^[A-Z]C\d/i.test((ref || "").trim()) ? "Capa" : "Almofada"; // KC/QC/MC… = kit de CAPAS (receita)
  // Se o tamanho do item já traz a composição ("Peça 1- Peseira 90×200 + 2- Almofadas 50×50"), não repete a medida.
  if (almSize && !/\+/.test(tamanho || "")) label +=` + ${count ? count + " " : ""}${almTipo} ${almSize}`;
  if (/ENCH/.test(nome)) label += " c/ ench.";
  return label;
}

export interface ModeloInfo {
  nome: string; // nome canônico (exibição)
  parte: number; // 1 | 2
  composicao: string;
  codigo?: string; // código do modelo (como cadastrado, para exibir)
  tasselPeseira: number; // tasseis por peseira (tamanho G)
  tasselAlmofada: number; // tasseis por almofada (tamanho P)
  prontaEntrega: boolean; // modelo marcado como PRONTA ENTREGA no cadastro (ex.: Manta Lumi)
}

export interface Catalogo {
  porNome: Map<string, ModeloInfo>; // norm(nome) -> info
  porCodigo: Map<string, ModeloInfo>; // norm(codigo) -> info
  lista: ModeloInfo[];
  composPorRef?: Map<string, string>; // REF (Syntech, exato) -> composição bruta do Syntech
  nomeTasselPorRef?: Map<string, string>; // REF -> nome no Syntech, só para produtos que citam TASSEL
}

export interface CatalogoRow {
  nome: string;
  parte: number;
  composicao?: string | null;
  ref?: string | null; // código/grade
  tassel_peseira?: number | null;
  tassel_almofada?: number | null;
  pronta_entrega?: number | null; // 1 = modelo é pronta entrega mesmo sem "KIT" no nome
}

// Monta o catálogo: começa com os 12 modelos base da Parte 1 e deixa as linhas do banco
// (tela de Cadastros) sobrescreverem nome/parte/composição/código.
export function criarCatalogo(rows: CatalogoRow[], compos?: { ref: string; composicao: string | null; nome?: string | null }[]): Catalogo {
  const porNome = new Map<string, ModeloInfo>();
  const set = (info: ModeloInfo) => porNome.set(norm(info.nome), info);

  for (const n of DEFAULT_PARTE1)
    set({ nome: n, parte: 1, composicao: "", tasselPeseira: 0, tasselAlmofada: 0, prontaEntrega: false });
  for (const r of rows) {
    const nome = (r.nome || "").trim();
    if (!nome) continue;
    set({
      nome,
      parte: Number(r.parte) === 1 ? 1 : 2,
      composicao: r.composicao || "",
      codigo: (r.ref || "").trim() || undefined,
      tasselPeseira: Math.max(0, Math.trunc(Number(r.tassel_peseira) || 0)),
      tasselAlmofada: Math.max(0, Math.trunc(Number(r.tassel_almofada) || 0)),
      prontaEntrega: Number(r.pronta_entrega) === 1,
    });
  }

  const porCodigo = new Map<string, ModeloInfo>();
  for (const info of porNome.values()) {
    if (info.codigo) porCodigo.set(norm(info.codigo), info);
  }
  const composPorRef = new Map<string, string>();
  for (const r of compos || []) { const k = String(r.ref || "").trim().toUpperCase(); if (k && r.composicao) composPorRef.set(k, r.composicao); }
  const nomeTasselPorRef = new Map<string, string>();
  for (const r of compos || []) { const k = String(r.ref || "").trim().toUpperCase(); if (k && /TASSEL/i.test(String(r.nome || ""))) nomeTasselPorRef.set(k, String(r.nome)); }
  return { porNome, porCodigo, lista: [...porNome.values()], composPorRef, nomeTasselPorRef };
}

// Resolve qual modelo do catálogo corresponde ao item: código (grade) → nome (prefixo) →
// nome contido no texto do produto.
export function resolverModelo(it: ItemBase, cat: Catalogo): ModeloInfo | undefined {
  const cod = norm((it.ref || "").trim());
  if (cod && cat.porCodigo.has(cod)) return cat.porCodigo.get(cod);

  const porNome = cat.porNome.get(norm(modeloDe(it.produto)));
  if (porNome) return porNome;

  const alvo = ` ${norm(it.produto)} `;
  let best: ModeloInfo | undefined;
  for (const info of cat.lista) {
    const n = norm(info.nome);
    if (n.length >= 3 && alvo.includes(` ${n} `)) {
      if (!best || n.length > norm(best.nome).length) best = info;
    }
  }
  if (best) return best;
  // Nome do modelo digitado com 1 letra a menos no Syntech (ex.: "DAYTON" em vez de "DAYTONA"): sem isto a peça cai
  // num modelo "Tricot" avulso, vai pra Parte 2 e some da folha do modelo. Só vale p/ palavras com 5+ letras.
  const palavras = alvo.trim().split(/\s+/).filter((w) => w.length >= 5);
  for (const info of cat.lista) {
    const n = norm(info.nome);
    if (n.length >= 6 && palavras.some((w) => w.length === n.length - 1 && n.startsWith(w))) {
      if (!best || n.length > norm(best.nome).length) best = info;
    }
  }
  return best;
}

export function agrupar(itens: ItemBase[], cat: Catalogo): Bloco[] {
  const map = new Map<string, Bloco>();
  const sizeIdx = new Map<string, Map<string, number>>(); // key -> (tamanho -> índice em sizes)
  const ordem: string[] = [];
  for (const it of itens) {
    const info = resolverModelo(it, cat);
    const modelo = info?.nome || modeloDe(it.produto);
    // Para KIT a linha mostra a COMPOSIÇÃO (peseira/manta + almofada/capa); para os demais, o tipo.
    const kit = ehKit(it, cat);
    const tipo = kit ? "" : (tipoDe(it.produto, it.tamanho) || tipoDoNome(it.produto));
    const tassel = !kit && tasseisPorPeca(it, cat) > 0; // peça com e sem tassel ficam em linhas separadas
    // código do MODELO (cadastro) — ignora a grade do ERP quando o modelo é conhecido;
    // assim os produtos do mesmo modelo/cor ficam num bloco só (ex.: Aspen Almofada + Manta).
    // KIT (pronta entrega): mantém o prefixo KT/ED no código (o código do modelo é só "1082";
    // o pessoal da produção distingue pronta entrega × produção pelo KT/ED).
    // Modelo NÃO cadastrado: o Syntech manda o código com a letra do tipo (1106P manta/peseira, 1106A almofada).
    // Mostra só o número do modelo (1106), igual aos modelos cadastrados e ao PDF (codigoBase).
    const refBruto = (it.ref || "").trim();
    const refBase = info?.codigo || refBruto.replace(/^(\d+)[A-Za-z]$/, "$1");
    const mKtEd = String(it.ref || "").toUpperCase().match(/^(KT|ED|PE(?=\d))/);
    // KIT: mostra o CÓDIGO REAL vendido (KT1078, MA1078-2, ED1058-P…), como no Syntech — não só o número do modelo.
    const codigoReal = kit && /^[A-Za-z]{2}d/.test(refBruto) ? refBruto.toUpperCase() : "";
    const ref = codigoReal || (kit && mKtEd && !/^(KT|ED|PE\d)/i.test(refBase) ? mKtEd[1] + refBase : refBase);
    const cor = (it.cor_grade || "").trim();
    // COMPOSIÇÃO do fio: do cadastro do produto no Syntech (por código). 'DIVERSOS'/vazio → "A definir" (nunca suposição).
    const rawSyn = cat.composPorRef?.get(String(it.ref || "").trim().toUpperCase());
    const cItem = rawSyn != null ? (formatarComposicao(rawSyn) || "A definir") : (info?.composicao || "");
    // Bloco = modelo + cor; o TIPO vai na linha do tamanho (Almofada 55X35, Peseira 70X250).
    const key = `${modelo}|${cor}`;
    let b = map.get(key);
    if (!b) {
      b = { modelo, ref, cor, comp: cItem, sizes: [], total: 0 };
      map.set(key, b);
      sizeIdx.set(key, new Map());
      ordem.push(key);
    }
    // identificação exibida (regra única): não entra na identificação da linha
    // KIT: o código COMPLETO do kit (o mesmo da etiqueta); peça: a regra de sempre (o código pai nunca sai)
    const cod = kit ? codigoCompletoDoKit(it.ref) : codigoVisivel(it.ref);
    const id = kit ? null : tipoDaPeca(it.ref, it.produto);
    const tamanho = kit
      ? composicaoKit(it.produto, (it.tamanho || "").trim(), String(it.ref || ""))
      : medidaDaFicha(it.tamanho, it.produto);
    const sk = kit ? `${tipo}|${tamanho}|${tassel}|${codigoCompletoDoKit(it.ref).toUpperCase()}` : `${tipo}|${tamanho}|${tassel}`; // kits de códigos diferentes nunca se juntam
    const idxMap = sizeIdx.get(key)!;
    const valor = Number(it.valor_unit) || 0;
    const exibe = (z: Bloco["sizes"][number]) => {
      if (cod && !(z.cod || "").split(" · ").includes(cod)) z.cod = z.cod ? z.cod + " · " + cod : cod;
      if (id?.tipo && id.tipo !== z.tipo) z.rot = id.tipo;
      if (id?.aviso && (id.tipo || cod)) z.conferir = id.aviso;
    };
    // Consolida: mesmo tipo+medida soma a quantidade (junta pedidos repetidos numa OP).
    if (idxMap.has(sk)) {
      const sz = b.sizes[idxMap.get(sk)!];
      sz.qtd += it.qtd;
      exibe(sz);
      if (!sz.valorUnit && valor) sz.valorUnit = valor;
    } else {
      idxMap.set(sk, b.sizes.length);
      const nova: Bloco["sizes"][number] = { tipo, tamanho, qtd: it.qtd, valorUnit: valor, comp: cItem, ...(tassel ? { tassel } : {}) };
      exibe(nova);
      b.sizes.push(nova);
    }
    b.total += it.qtd;
    b.valorTotal = (b.valorTotal || 0) + it.qtd * valor;
  }
  // composições diferentes no mesmo modelo/cor: cada linha mostra a sua e o cabeçalho não escolhe uma só
  for (const b of map.values()) {
    const cs = new Set(b.sizes.map((s) => s.comp || ""));
    if (cs.size > 1) b.comp = ""; else for (const s of b.sizes) delete s.comp;
  }
  // código pai de kit nunca é mostrado: o bloco exibe só o número do modelo
  for (const b of map.values()) if (classe(b.ref) === "kit_pai") b.rotRef = b.ref.match(/\d{3,5}/)?.[0] || "—";
  // dentro do bloco: ordena as linhas por tipo e depois por tamanho
  for (const b of map.values()) {
    b.sizes.sort((a, c) => a.tipo.localeCompare(c.tipo, "pt") || a.tamanho.localeCompare(c.tamanho, "pt"));
  }
  // blocos: ordem alfabética por FAMÍLIA (modelo) e, dentro, por COR (cor diferente = linha de baixo)
  return ordem
    .map((k) => map.get(k)!)
    .sort((a, b) => a.modelo.localeCompare(b.modelo, "pt") || a.cor.localeCompare(b.cor, "pt"));
}

// TECELAGEM: capa e almofada do mesmo modelo/cor/tamanho são a MESMA peça tricotada
// (a almofada é a capa com enchimento). Quando há as duas, junta numa linha "Almofada",
// somando a quantidade; só capa continua "Capa". Com e sem tassel nunca se juntam (valor = média ponderada). Só pra produção — NÃO altera o
// documento do cliente (lá capa e almofada ficam separadas).
export function juntarCapaAlmofadaBlocos(blocos: Bloco[]): Bloco[] {
  return blocos.map((b) => {
    const idx = new Map<string, number>();
    const sizes: Bloco["sizes"] = [];
    for (const s of b.sizes) {
      const sk = `${s.tipo === "Capa" ? "Almofada" : s.tipo}|${s.tamanho}|${!!s.tassel}`;
      if (idx.has(sk)) {
        const z = sizes[idx.get(sk)!];
        if (z.tipo !== s.tipo) { z.tipo = "Almofada"; z.rot = undefined; }
        // linha com códigos diferentes (capa + almofada): cada código leva a sua quantidade
        if (z.cod && s.cod && z.cod !== s.cod) {
          const marca = (c: string, n: number) => (c.includes("×") ? c : `${c} ×${n}`);
          z.cod = `${marca(z.cod, z.qtd)} · ${marca(s.cod, s.qtd)}`;
        } else z.cod = z.cod || s.cod;
        z.conferir = z.conferir || s.conferir;
        const tot = (z.valorUnit || 0) * z.qtd + (s.valorUnit || 0) * s.qtd;
        z.qtd += s.qtd;
        if (tot > 0) z.valorUnit = Math.round((tot / z.qtd) * 100) / 100;
      } else {
        idx.set(sk, sizes.length);
        sizes.push({ ...s });
      }
    }
    sizes.sort((a, c) => a.tipo.localeCompare(c.tipo, "pt") || a.tamanho.localeCompare(c.tamanho, "pt"));
    return { ...b, sizes };
  });
}

export function classificar(itens: ItemBase[], cat: Catalogo): Classificacao {
  const kits = agrupar(itens.filter((i) => ehKit(i, cat)), cat);
  const prod = itens.filter((i) => !ehKit(i, cat));
  const temKit = kits.length > 0;

  const ehP1 = (i: ItemBase) => resolverModelo(i, cat)?.parte === 1;
  const p1 = prod.filter(ehP1);
  const p2 = prod.filter((i) => !ehP1(i));

  // Só separa em PARTE 1 / PARTE 2 quando o pedido TEM as duas. Se tem só uma parte
  // (só P1 ou só P2), é tratado como PARTE ÚNICA — a galga (máquina 3 ou 7) é resolvida
  // depois pelos itens, então a única de P1 vai pra Máq 3 e a de P2 pra Máq 7.
  if (p1.length > 0 && p2.length > 0) {
    return { modo: "split", parte1: agrupar(p1, cat), parte2: agrupar(p2, cat), kits, temKit };
  }
  return { modo: "unica", parteUnica: agrupar(prod, cat), kits, temKit };
}

// Blocos de UM pedido original dentro de uma explosão, para a parte do card. A divisão em partes é a do pedido INTEIRO:
// classificar só os itens dele chamaria de "parte única" quem tem apenas Parte 1 (ou 2), e as peças sumiam.
export function blocosDoPedidoNaParte(itens: ItemBase[], parteBase: string, cat: Catalogo): Bloco[] {
  const kit = (i: ItemBase) => ehKit(i, cat);
  const p1 = (i: ItemBase) => resolverModelo(i, cat)?.parte === 1;
  const meus = parteBase === "parte-1" ? itens.filter((i) => !kit(i) && p1(i))
    : parteBase === "parte-2" ? itens.filter((i) => !kit(i) && !p1(i))
    : parteBase === "parte-unica" ? itens.filter((i) => !kit(i))
    : itens.filter(kit);
  return agrupar(meus, cat);
}

// ── Romaneio de COSTURA (simplificado) ───────────────────────────────────────
// Agrupa as peças do pedido em DUAS famílias, sem cor nem tamanho:
//   • Peseiras + Mantas  (somam juntas)
//   • Almofadas + Capas  (somam juntas)
// Itens de produção (não-kit) entram pelo tipo. KITS de REPOSIÇÃO são desmembrados:
//   peça principal (manta/peseira/almofada) + as almofadas/capas que o acompanham
//   (ex.: "KIT PEROLA 90x2.00 + 2 50x50" = 1 Manta + 2 Almofadas por kit).
// Kits de pedido de CLIENTE (venda, não produzidos) são ignorados.
export interface RomaneioCostura {
  peseirasMantas: number;
  almofadasCapas: number;
  outros: number;
  totalPecas: number;
}

// Quantas peças de cada família UM kit (de reposição) gera (sem multiplicar pela qtd).
function pecasDoKit(produto: string, tamanho: string): { pm: number; ac: number } {
  const nome = (produto || "").toUpperCase();
  let mainTam = (tamanho || "").trim();
  if (!mainTam) mainTam = nome.match(/(\d[\d.,]*\s*X\s*\d[\d.,]*)/i)?.[1] || "";
  const main = tipoPorMedida(mainTam.replace(/\s+/g, ""));
  let pm = 0,
    ac = 0;
  if (main === "Manta" || main === "Peseira") pm += 1;
  else if (main === "Almofada") ac += 1;
  // peças que acompanham: "+ 2 50x50" → 2 almofadas/capas
  const count = parseInt(nome.match(/\+\s*(\d+)/)?.[1] || "0", 10);
  if (count > 0) ac += count;
  return { pm, ac };
}

export function romaneioCostura(itens: ItemBase[], reposicao: boolean, cat: Catalogo): RomaneioCostura {
  let pm = 0,
    ac = 0,
    outros = 0;
  for (const it of itens) {
    const qtd = Number(it.qtd) || 0;
    if (ehKit(it, cat)) {
      if (!reposicao) continue; // kit de cliente = venda (já no estoque), não produz
      const d = pecasDoKit(it.produto, (it.tamanho || "").trim());
      pm += d.pm * qtd;
      ac += d.ac * qtd;
      if (d.pm === 0 && d.ac === 0) outros += qtd;
      continue;
    }
    const tipo = tipoDe(it.produto, it.tamanho);
    if (tipo === "Peseira" || tipo === "Manta") pm += qtd;
    else if (tipo === "Almofada" || tipo === "Capa") ac += qtd;
    else outros += qtd;
  }
  void cat; // catálogo reservado para evoluções (ex.: serviços por modelo)
  return { peseirasMantas: pm, almofadasCapas: ac, outros, totalPecas: pm + ac + outros };
}

// ── Romaneio de TASSEL ───────────────────────────────────────────────────────
// Regra: peseira → tassel tamanho G; almofada → tassel tamanho P. A quantidade por peça
// vem do MODELO (tasselPeseira/tasselAlmofada). O valor (mão de obra) vem da tabela de
// Tasseis por (cor, tamanho). Tudo somado automaticamente.
export const TASSEIS_POR_PECA = 4;

// Nome que vale para tipo/tassel: o do CÓDIGO no Syntech quando ele cita tassel (pedido do catálogo traz o nome do cartão).
const nomeParaTassel = (it: ItemBase, cat: Catalogo) => cat.nomeTasselPorRef?.get(String(it.ref || "").trim().toUpperCase()) || it.produto;

// Quantos tasseis UMA peça leva: vale o cadastro do modelo (Peseira/Manta ou Almofada/Capa);
// sem ele, o próprio nome dizendo "COM TASSEL" já conta (4 por peça). "SEM TASSEL" nunca conta.
export function tasseisPorPeca(it: ItemBase, cat: Catalogo): number {
  const nome = nomeParaTassel(it, cat);
  const tipo = tipoDe(nome, it.tamanho);
  const grande = tipo === "Peseira" || tipo === "Manta";
  if (!grande && tipo !== "Almofada" && tipo !== "Capa") return 0;
  if (/\bSEM\s+TASS?EL/i.test(nome)) return 0;
  const info = resolverModelo(it, cat);
  return (grande ? info?.tasselPeseira : info?.tasselAlmofada) || (/(\bCOM\s+|\bC\/\s*)TASS?EL/i.test(nome) ? TASSEIS_POR_PECA : 0);
}
export { tabelaDeTasseis, valorDoTassel, type TabelaTassel } from "./tassel";

export interface TasselLinha {
  cor: string;
  tamanho: "G" | "P";
  tasseis: number; // quantidade total de tasseis (todas as peças somadas)
  valorUnit: number;
  total: number;
}
export interface TasselRomaneio {
  linhas: TasselLinha[];
  totalTasseis: number;
  totalValor: number;
}

// Agrupa por (cor, tamanho) e mostra só a QUANTIDADE TOTAL de tasseis (peseira=G, almofada=P).
export function romaneioTassel(itens: ItemBase[], cat: Catalogo, valores: TabelaTassel): TasselRomaneio {
  const map = new Map<string, TasselLinha>();
  const ordem: string[] = [];
  for (const it of itens) {
    if (ehKit(it, cat)) continue;
    const porPeca = tasseisPorPeca(it, cat);
    if (porPeca <= 0) continue;
    const tipo = tipoDe(nomeParaTassel(it, cat), it.tamanho);
    const grande = tipo === "Peseira" || tipo === "Manta"; // tassel G; almofada/capa: P
    const cor = (it.cor_grade || "").trim();
    const tam: "G" | "P" = grande ? "G" : "P";
    const valorUnit = valorDoTassel(valores, cor, tam);
    const key = `${cor}|${tam}`;
    let l = map.get(key);
    if (!l) {
      l = { cor, tamanho: tam, tasseis: 0, valorUnit, total: 0 };
      map.set(key, l);
      ordem.push(key);
    }
    l.tasseis += it.qtd * porPeca;
    l.valorUnit = valorUnit;
    l.total = l.tasseis * valorUnit;
  }
  const linhas = ordem
    .map((k) => map.get(k)!)
    .sort((a, b) => a.cor.localeCompare(b.cor, "pt") || a.tamanho.localeCompare(b.tamanho, "pt"));
  const totalTasseis = linhas.reduce((s, l) => s + l.tasseis, 0);
  const totalValor = linhas.reduce((s, l) => s + l.total, 0);
  return { linhas, totalTasseis, totalValor };
}

// ── CONFERÊNCIA AUTOMÁTICA antes de mandar para a produção ───────────────────────────────
// Aponta itens que podem sair errados na ficha (sem tipo, sem medida, sem cor, quantidade estranha
// ou peças diferentes que seriam SOMADAS na mesma linha). Só avisa — quem decide é o PCP.
export interface AvisoConferencia { item: string; texto: string }
export function conferirItens(itens: ItemBase[], cat: Catalogo): AvisoConferencia[] {
  const out: AvisoConferencia[] = [];
  const vistos = new Set<string>();
  const add = (item: string, texto: string) => { const k = item + "|" + texto; if (!vistos.has(k)) { vistos.add(k); out.push({ item, texto }); } };
  const grupos = new Map<string, { refs: Set<string>; nomes: Set<string> }>();
  for (const it of itens) {
    const nome = (it.produto || "").trim() || "(sem nome)";
    const cor = (it.cor_grade || "").trim();
    const rot = cor ? `${nome} · ${cor}` : nome;
    const q = Number(it.qtd);
    if (!(q > 0)) add(rot, "quantidade zerada ou inválida");
    else if (Math.floor(q) !== q) add(rot, "quantidade com vírgula (peça não pode ser fracionada)");
    if (ehKit(it, cat)) continue; // kit sai na separação, não na ficha da tecelagem
    const tipo = tipoDe(it.produto, it.tamanho) || tipoDoNome(it.produto);
    const medida = medidaDaFicha(it.tamanho, it.produto);
    if (!cor) add(rot, "sem cor");
    if (!tipo) add(rot, "o sistema não reconheceu se é manta, peseira, almofada ou capa");
    if (!/[0-9]/.test(medida)) add(rot, "sem medida/tamanho na ficha");
    const info = resolverModelo(it, cat);
    const chave = `${info?.nome || modeloDe(it.produto)}|${cor}|${tipo}|${medida}`;
    const g = grupos.get(chave) || { refs: new Set<string>(), nomes: new Set<string>() };
    g.refs.add(String(it.ref || "").trim().toUpperCase()); g.nomes.add(nome);
    grupos.set(chave, g);
  }
  for (const g of grupos.values()) {
    if (g.refs.size > 1) add([...g.nomes].join(" + "), "peças de códigos diferentes (" + [...g.refs].join(", ") + ") ficariam SOMADAS na mesma linha da ficha");
  }
  return out;
}
