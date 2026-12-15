import { escrita } from "../../../src/escrita";
import { ehMedida, medidaItem, medidaComponente, type CadastroMedidas } from "../etiquetaMedida";
import { lazy, Suspense, Fragment, useEffect, useMemo, useRef, useState } from "react";
import { api, type Pedido } from "../api";
import { etiquetaPecaHtml } from "../etiquetaPeca";
import { casadorDeCodigos, type UnidadeCodigo } from "../etiquetaCodigos";
import { classe, codigoVisivel, nomeDaPeca, tipoDaPeca } from "../../../src/identificacao";
import { svgBarcode } from "../barcode";
import { getUser } from "../auth";
import { dialog } from "../ds/dialog";
import "../tecelagem-nova.css";
import { logoPretoBranco, type MarcaEtq } from "../etiquetaComposicao";
import { ampliarDoc, CSS_DOC, dimsDoc, docDoLegado, faltantes, renderDoc, type DadosDoc, type EtqDoc, type ModeloSalvo } from "../etiquetaDoc";
const EditorEtiquetas = lazy(() => import("../components/EditorEtiquetas"));

// Tamanhos de etiqueta TÉRMICA (rolo) prontos, em mm. O operador escolhe na hora.
const TERMICA_TAMANHOS: { w: number; h: number }[] = [
  { w: 100, h: 150 }, { w: 100, h: 50 }, { w: 80, h: 40 }, { w: 60, h: 40 },
  { w: 50, h: 30 }, { w: 50, h: 25 }, { w: 40, h: 60 }, { w: 40, h: 25 }, { w: 33, h: 22 },
];

type Etq = { cliente: string; modelo: string; tamanho: string | null; cor: string | null; composicao: string | null; ref: string | null; kit?: boolean; caixa?: boolean; pid?: string; doc?: string | null; codigo?: string };

// Configuração da folha de etiquetas (tudo em milímetros). Casa com as folhas
// de etiqueta adesiva comuns (tipo Pimaco): tamanho da folha + margem + tamanho
// da etiqueta + espaçamento + nº de colunas/linhas por página.
type Pagina = "A4" | "carta";
// Dimensões da folha (mm) e o valor CSS de @page size.
const PAG: Record<Pagina, { w: number; h: number; css: string; nome: string }> = {
  A4: { w: 210, h: 297, css: "A4", nome: "A4 (210 × 297 mm)" },
  carta: { w: 216, h: 279, css: "letter", nome: "Carta / Letter (216 × 279 mm)" },
};
type EtqCfg = { pagina: Pagina; margemTopo: number; margemEsq: number; larguraEt: number; alturaEt: number; gapH: number; gapV: number; colunas: number; linhas: number; fonte: number };
// Padrão = Pimaco 6180 (folha Carta, 66,7 × 25,4 mm, 3 × 10 = 30 etiquetas).
const CFG_PADRAO: EtqCfg = { pagina: "carta", margemTopo: 12.7, margemEsq: 4.8, larguraEt: 66.7, alturaEt: 25.4, gapH: 3.2, gapV: 0, colunas: 3, linhas: 10, fonte: 8 };
const CFG_KEY = "etq-cfg";
const PRESETS_KEY = "etq-presets"; // modelos salvos pelo usuário
// Modelos prontos (medidas oficiais aproximadas — ajuste fino no print de teste).
const PRESETS_FIXOS: { nome: string; cfg: EtqCfg }[] = [
  { nome: "Pimaco 6180 · 66,7 × 25,4 mm (Carta · 3 × 10 = 30)", cfg: { ...CFG_PADRAO } },
  { nome: "Pimaco A4251 · 38,2 × 21,2 mm (A4 · 5 × 13 = 65)", cfg: { pagina: "A4", margemTopo: 10.8, margemEsq: 9.8, larguraEt: 38.2, alturaEt: 21.2, gapH: 0, gapV: 0, colunas: 5, linhas: 13, fonte: 6 } },
];
function carregarCfg(): EtqCfg {
  try { const s = localStorage.getItem(CFG_KEY); if (s) return { ...CFG_PADRAO, ...JSON.parse(s) }; } catch { /* ignore */ }
  return { ...CFG_PADRAO };
}

const CAMPOS: { k: keyof EtqCfg; label: string; step?: number }[] = [
  { k: "colunas", label: "Colunas", step: 1 }, { k: "linhas", label: "Linhas por página", step: 1 },
  { k: "larguraEt", label: "Largura da etiqueta (mm)" }, { k: "alturaEt", label: "Altura da etiqueta (mm)" },
  { k: "margemEsq", label: "Margem esquerda (mm)" }, { k: "margemTopo", label: "Margem superior (mm)" },
  { k: "gapH", label: "Espaço horizontal (mm)" }, { k: "gapV", label: "Espaço vertical (mm)" },
  { k: "fonte", label: "Tamanho da fonte (pt)" },
];

// Conteúdo de uma etiqueta (HTML), reaproveitado na prévia e na impressão.
// Layout horizontal (a etiqueta 6180 é larga e baixa): modelo + tamanho na
// primeira linha; cor e composição juntas na segunda; cliente embaixo.
// Normaliza nome de modelo para casar composição: minúsculo, sem acento,
// espaços colapsados. Assim "ALMOFADA ACÁCIA" casa com "Almofada Acacia".
function normalizar(s: string): string {
  return (s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
}
// Produto "OT" = c\u00f3digo (ref) come\u00e7a com "OT" (ex.: OT1012, OT8019). S\u00e3o os
// kits que precisam ser desmembrados nas etiquetas (peseira/manta + almofadas),
// e por isso entram SEMPRE, sem depender do bot\u00e3o "Incluir kits". (C\u00f3digos "OC"
// s\u00e3o pe\u00e7as individuais \u2014 almofada/capa avulsa \u2014 e seguem o fluxo normal.)
function ehOT(ref: string | null | undefined): boolean {
  return /^\s*ot/i.test(ref || "");
}
// Nome do modelo em 1 linha, com o tipo abreviado.
// Ex.: "Almofada Bubbles" → "Alm: Bubbles"; "Manta Acácia" → "Man: Acácia".
function modeloLinha(modelo: string): string {
  const nome = (modelo || "").trim();
  const sp = nome.indexOf(" ");
  if (sp <= 0) return nome;
  const tipo = nome.slice(0, sp), resto = nome.slice(sp + 1);
  const low = tipo.toLowerCase();
  const abrev = low === "almofada" ? "Alm:" : low === "manta" ? "Man:" : tipo;
  return `${abrev} ${resto}`;
}
// Tipo da peça pelo FINAL do código (regra do André): termina em C = Capa, A = Almofada.
// Usado na etiqueta térmica pra escrever "Capa 50X50" / "Almofada 45X45" (sem repetir "Tamanho").
function tipoPorRef(ref: string | null | undefined): string {
  const r = String(ref || "").trim().toUpperCase();
  if (/C$/.test(r)) return "Capa";
  if (/A$/.test(r)) return "Almofada";
  return "";
}
// Descrição da linha da etiqueta térmica: "Capa 50X50"/"Almofada 45X45" quando dá pra saber o
// tipo pela ref; senão cai no "Tam: <medida>" de antes.
function descLinhaTermica(ref: string | null | undefined, tamanho: string | null): { tipo: string; texto: string } {
  const tipo = tipoPorRef(ref);
  const tam = (tamanho || "").trim();
  return tipo ? { tipo, texto: `${tipo} ${tam}`.trim() } : { tipo: "", texto: tam };
}
// Kit: extrai o nome ("Kora") e a composição do pacote ("70×2,20 + 2× 55×35 · c/ ench.").
function kitInfo(produto: string, tamanho: string | null): { nome: string; comp: string } {
  const p = (produto || "").replace(/^\s*KIT\s+/i, "").trim();
  const m = p.match(/^([^\s+]+)/);
  const nome = m ? m[1] : p;
  let resto = p.slice(nome.length).trim();
  const ench = /ench/i.test(resto);
  resto = resto.replace(/c\/?\s*enchimento/i, "").trim();
  let comp = `${tamanho || ""} ${resto}`.trim()
    .replace(/\+\s*(\d+)\s*-\s*/g, " + $1× ")
    .replace(/[xX]/g, "×").replace(/\./g, ",").replace(/\s+/g, " ").trim();
  if (ench) comp += " · c/ ench.";
  return { nome, comp };
}
// Título-caso simples: "KORA" → "Kora", "BELLA VIDA" → "Bella Vida".
function cap(s: string): string {
  return (s || "").toLowerCase().replace(/(^|[^\p{L}\p{N}])(\p{L})/gu, (_m, a, ch) => a + ch.toUpperCase());
}
// Formata medida do kit: "70X2.20" → "70×2,20".
function fmtMedida(s: string): string {
  return (s || "").replace(/[xX]/g, "×").replace(/\./g, ",").trim();
}
// Peças de um kit = 1 principal (peseira/manta, tamanho no campo tamanho) +
// N almofadas descritas no nome como "+2-55X35". Kit VAZIO (só a capa) vem
// marcado com "CAPA" ou "S/ ENCHIMENTO" (sem enchimento) → "Capa"; kit CHEIO
// (c/ enchimento) → "Almofada". Mesma leitura da produção (classificar.ts).
function kitPecas(produto: string, tamanho: string | null, ref?: string | null): { tipo: string; tamanho: string }[] {
  const nome = (produto || "").toUpperCase();
  const pecas: { tipo: string; tamanho: string }[] = [];
  // Kit do catálogo novo: o campo tamanho traz a composição escrita ("1- Peseira 90×2,00 + 2- Almofadas 50×50 (com enchimento)").
  // Cada parte vira uma etiqueta avulsa, igual ao Romaneio de separação.
  const comp = (tamanho || "").trim();
  if (/[A-Za-z]/.test(comp) && /\d+\s*-\s*[A-Za-zÀ-ú]/.test(comp)) {
    const cm = (x: string) => { const n = parseFloat(x.replace(",", ".")); return String(n < 10 ? Math.round(n * 100) : Math.round(n)); };
    const re = /(\d+)\s*-\s*(Peseiras?|Mantas?|Capas?|Almofadas?)\s+(\d[\d.,]*)\s*[xX×]\s*(\d[\d.,]*)/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(comp))) {
      const tipo = /^pes/i.test(m[2]) ? "Peseira" : /^man/i.test(m[2]) ? "Manta" : /^cap/i.test(m[2]) ? "Capa" : "Almofada";
      for (let i = 0; i < (parseInt(m[1], 10) || 1); i++) pecas.push({ tipo, tamanho: cm(m[3]) + "×" + cm(m[4]) });
    }
    if (pecas.length) return pecas;
  }
  const mainSize = (tamanho || "").trim();
  if (mainSize) pecas.push({ tipo: "Peça principal", tamanho: fmtMedida(mainSize) }); // sem código, o tipo não é adivinhado pela medida
  // "+2- 55X35" = 2 peças. "+ 55X35" / "+ 50X50" (sem hífen) é só a MEDIDA: o kit da Big leva sempre 2.
  const almSize = (nome.match(/\+\s*\d+(?:\s*-\s*|\s+)(\d[\d.,]*\s*X\s*\d[\d.,]*)/i)?.[1] || nome.match(/(\d[\d.,]*\s*X\s*\d[\d.,]*)/i)?.[1] || "").replace(/\s+/g, "");
  const count = parseInt(nome.match(/\+\s*(\d+)(?!\s*[Xx\d.,])/)?.[1] || (almSize ? "2" : "0"), 10);
  // Vazio = "CAPA" no nome, ref de kit de capas (KC/QC/MC…) ou "S/ ENCHIMENTO"/"SEM ENCHIMENTO". Senão, cheio (Almofada).
  const vazio = /\bCAPA\b/.test(nome) || /^[A-Z]C\d/i.test((ref || "").trim()) || /S\/\s*ENCH/.test(nome) || /\bSEM\s+ENCH/.test(nome);
  const almTipo = vazio ? "Capa" : "Almofada";
  if (almSize && count) for (let i = 0; i < count; i++) pecas.push({ tipo: almTipo, tamanho: fmtMedida(almSize) });
  return pecas.length ? pecas : [{ tipo: "Peça", tamanho: fmtMedida(mainSize) }];
}
// Etiqueta de EXPEDIÇÃO com código único: layout sem corte (linhas com altura fixa em mm + fonte ajustada por medição).
// A etiqueta da caixa é a ÚNICA que escreve o código pai do kit (decisão do André, 11/12/2026); peça avulsa usa o código dela.
// CAIXA FECHADA DO KIT: o estoque guarda só as CAPAS (nunca almofada cheia). Ex.: "1- Peseira 70×250 + 2 Capas 55×35".
function textoCaixaKit(pecas: { tipo: string; tamanho: string }[], reserva: string): string {
  if (!pecas.length || pecas.some((p) => !/^(Peseira|Manta|Capa|Almofada)$/.test(p.tipo))) return reserva;
  const g = new Map<string, { n: number; tipo: string; tamanho: string }>();
  for (const p of pecas) {
    const tipo = p.tipo === "Almofada" ? "Capa" : p.tipo, k = tipo + p.tamanho;
    const x = g.get(k) || { n: 0, tipo, tamanho: p.tamanho };
    x.n++; g.set(k, x);
  }
  return [...g.values()].map((x, i) => `${x.n}${i ? "" : "-"} ${x.tipo}${x.n > 1 ? "s" : ""} ${x.tamanho}`).join(" + ");
}
function etqPecaHtml(e: Etq, w: number, h: number): string {
  const tipoTam = e.kit ? (e.tamanho || "—") : (descLinhaTermica(e.ref, e.tamanho).texto || "—");
  return etiquetaPecaHtml({ nome: e.kit ? e.modelo : modeloLinha(e.modelo), tipoTam, cor: e.cor || "—", cliente: e.cliente || "", codigo: e.codigo || "" }, w, h);
}
function conteudoEt(e: Etq, comBarcode: boolean, comComp = false, mostrarBarra = true): string {
  const comp = e.composicao ? ` · ${e.composicao}` : "";
  // Composição na MESMA linha do tamanho (só quando pedido — etiqueta de costura).
  const compTerm = comComp && e.composicao ? `<span class="comp"> · ${e.composicao}</span>` : "";
  // TÉRMICA (rolo): mesmo layout, com ou sem CÓDIGO DE BARRAS (costura hoje sai sem barra).
  if (comBarcode) {
    // CÓDIGO ÚNICO da peça (ex.: C1010-013): é o que o código de barras lê e aparece GRANDE no topo para bipar ou digitar.
    const valorBarra = e.codigo || e.ref;
    const bc = (mostrarBarra && valorBarra) ? `<div class="bc">${svgBarcode(valorBarra, { height: 50, fontSize: 13, width: 3 })}</div>` : "";
    const cu = (mostrarBarra && e.codigo) ? `<div class="cu">${e.codigo}</div>` : "";
    if (e.caixa) {
      return `<div class="topo"><span class="mod">${escrita(e.modelo)}</span>${e.ref ? `<span class="ref">Ref: ${e.ref}</span>` : ""}</div>
        <div class="lin tam"><b>${e.tamanho || "—"}</b></div>
        <div class="lin">Cor: <b>${escrita(e.cor) || "—"}</b></div>
        ${bc}`;
    }
    if (e.kit) {
      return `${cu}<div class="mod">${escrita(e.modelo)}</div>
        <div class="lin"><b>${e.tamanho || "—"}</b>${compTerm}</div>
        <div class="lin">Cor: <b>${escrita(e.cor) || "—"}</b></div>
        ${e.cliente ? `<div class="cli">${e.cliente}</div>` : ""}
        ${bc}`;
    }
    // Capa/Almofada + medida (ex.: "Almofada 45X45") quando dá pra saber pela ref; senão "Tam: <medida>".
    const d = descLinhaTermica(e.ref, e.tamanho);
    const linha = d.tipo ? `<b>${d.texto || "—"}</b>` : `Tam: <b>${d.texto || "—"}</b>`;
    return `${cu}<div class="mod">${escrita(modeloLinha(e.modelo))}</div>
      <div class="lin">${linha}${compTerm}</div>
      <div class="lin">Cor: <b>${escrita(e.cor) || "—"}</b></div>
      ${e.cliente ? `<div class="cli">${e.cliente}</div>` : ""}
      ${bc}`;
  }
  // FOLHA (Pimaco): como era antes — modelo, tam/cor + composição, e o CLIENTE embaixo. Sem código de barras.
  if (e.kit) {
    return `<div class="mod">${escrita(e.modelo)}</div>
      <div class="lin"><b>${e.tamanho || "—"}</b></div>
      <div class="lin">Cor: <b>${escrita(e.cor) || "—"}</b><span class="comp">${comp}</span></div>
      <div class="cli">${e.cliente || ""}</div>`;
  }
  return `<div class="mod">${escrita(modeloLinha(e.modelo))}</div>
    <div class="lin">Tam: <b>${e.tamanho || "—"}</b><span class="comp">${comp}</span></div>
    <div class="lin">Cor: <b>${escrita(e.cor) || "—"}</b></div>
    <div class="cli">${e.cliente || ""}</div>`;
}

// Etiqueta de composição: a FILEIRA do rolo = N etiquetas lado a lado (N = colunas do modelo), com vão fixo. Mesma conta na prévia e na impressão.
const GAP_COMP = 1;   // rolo da Big: 33 mm de uma etiqueta à outra (papel COMPOSICAO 33X76 = 3 × 33 mm)
// Impressora puxa para a esquerda: desloca a fileira para a direita SÓ na impressão. Ajustável por computador.
const AJUSTE_COMP = "bt_comp_ajuste_mm", AJUSTE_PADRAO = 3;
type ItComp = { e: Etq; doc: EtqDoc; mid: string };
const colunasDe = (d: EtqDoc) => Math.max(1, Math.min(3, d.colunas || 1));
function fileirasDe(lista: ItComp[]) {
  const out: { mid: string; doc: EtqDoc; es: ItComp[] }[] = []; let i = 0;
  while (i < lista.length) {
    const mid = lista[i].mid; let j = i; while (j < lista.length && lista[j].mid === mid) j++;
    const doc = lista[i].doc; const nc = colunasDe(doc);
    for (let k = i; k < j; k += nc) out.push({ mid, doc, es: lista.slice(k, Math.min(j, k + nc)) });
    i = j;
  }
  return out;
}
type Row = { pedido: string | null; pedido_id: string; cliente: string; modelo: string; tamanho: string | null; cor: string | null; qtd: number; composicao: string | null; ref: string | null; kit: boolean; doc?: string | null };
// Linhas de etiqueta de vários pedidos, em lotes (o banco limita quantos números cabem numa consulta).
async function buscarEtiquetas(ids: string[]): Promise<Row[]> {
  const lotes: string[][] = [];
  for (let i = 0; i < ids.length; i += 80) lotes.push(ids.slice(i, i + 80));
  const partes = await Promise.all(lotes.map((l) => api.etiquetasPedidos(l)));
  return partes.flat().map((r) => ({ ...r, kit: !!r.kit }));
}

export function ImpressaoEtiquetas() {
  const [pedidos, setPedidos] = useState<Pedido[]>([]);
  const [sel, setSel] = useState<string[]>([]);
  const [buscaPed, setBuscaPed] = useState("");
  const [abaMeio, setAbaMeio] = useState<"pedidos" | "itens">("pedidos");
  const [listaAberta, setListaAberta] = useState(false); // a lista de pedidos começa oculta
  const [rowsTodos, setRowsTodos] = useState<Row[] | null>(null); // só para a coluna "Etiq." da lista
  const [ajuste, setAjuste] = useState<"pagina" | "largura">("pagina");
  const [rowsDb, setRowsDb] = useState<Row[]>([]);   // vindos de pedidos salvos
  const [rowsPdf, setRowsPdf] = useState<Row[]>([]); // vindos de PDF aberto (teste)
  const [pdfsAbertos, setPdfsAbertos] = useState<{ id: string; nome: string }[]>([]);
  const [importando, setImportando] = useState(false);
  const [compMap, setCompMap] = useState<Record<string, string>>({}); // composição por modelo (minúsculo)
  // Composição digitada à mão, só para item sem composição no Syntech nem no cadastro. Começa VAZIA (nunca supor um fio).
  const [composicaoPadrao, setComposicaoPadrao] = useState<string>(() => { try { return localStorage.getItem("etq-comp-manual") ?? ""; } catch { return ""; } });
  const rows = useMemo<Row[]>(() => [...rowsDb, ...rowsPdf], [rowsDb, rowsPdf]);
  // Edição por linha: quantidade a imprimir e se entra na impressão (reimpressão).
  const [linhas, setLinhas] = useState<{ qtd: number; incluir: boolean }[]>([]);
  const [cfg, setCfg] = useState<EtqCfg>(carregarCfg);
  const [presets, setPresets] = useState<{ nome: string; cfg: EtqCfg }[]>([]);
  const [carregando, setCarregando] = useState(false);
  // Para reaproveitar folha meio usada: pular as primeiras (inicio-1) etiquetas.
  const [inicio, setInicio] = useState(1);
  const [modalSalvar, setModalSalvar] = useState(false); // diálogo "salvar modelo"
  const [novoNome, setNovoNome] = useState("");
  const [incluirKits, setIncluirKits] = useState(true); // pronta entrega (kits) TAMBÉM tem etiqueta: cada peça vai em embalagem própria
  // MODO de impressão: "folha" (A4/Carta, Pimaco) ou "termica" (rolo). A folha continua igual.
  const [modoImp, setModoImp] = useState<"folha" | "termica">(() => { try { return localStorage.getItem("etq-modo") === "termica" ? "termica" : "folha"; } catch { return "folha"; } });
  // Tipo da etiqueta térmica: "expedicao" (com código de barras, só pedido real do Syntech) ou
  // "costura" (com composição, SEM barra por enquanto).
  const [tipoEtq, setTipoEtq] = useState<"expedicao" | "costura" | "composicao">(() => { try { const t = localStorage.getItem("etq-tipo"); return t === "costura" || t === "composicao" ? t : "expedicao"; } catch { return "expedicao"; } });
  const [termica, setTermica] = useState<{ w: number; h: number; cols: number }>(() => { try { const s = localStorage.getItem("etq-termica"); if (s) return { w: 60, h: 40, cols: 1, ...JSON.parse(s) }; } catch { /* ignore */ } return { w: 60, h: 40, cols: 1 }; });
  // ── Etiqueta de COMPOSIÇÃO (costurar na peça) ──
  const [modelos, setModelos] = useState<ModeloSalvo[]>([]);       // modelos da etiqueta de composição (banco)
  const [modeloId, setModeloId] = useState("");
  const [editorAberto, setEditorAberto] = useState(false);
  const [marcas, setMarcas] = useState<MarcaEtq[]>([]);
  const [marcaSel, setMarcaSel] = useState("bigtricot");
  const [marcaPorCliente, setMarcaPorCliente] = useState(true);
  const [limiarSel, setLimiarSel] = useState<number | null>(null);
  const [modeloAuto, setModeloAuto] = useState(true); // escolha AUTOMÁTICA do modelo pelo cliente e produto
  const [dpiImp, setDpiImp] = useState<number | null>(null); // resolução da impressora (vazio = a do modelo)
  const [ajusteComp, setAjusteComp] = useState(() => { const v = localStorage.getItem(AJUSTE_COMP); return v === null || Number.isNaN(Number(v)) ? AJUSTE_PADRAO : Number(v); });
  const mudarAjuste = (v: number) => { const n = Math.max(-10, Math.min(10, v || 0)); setAjusteComp(n); localStorage.setItem(AJUSTE_COMP, String(n)); };
  const [copias, setCopias] = useState(1); const [lote, setLote] = useState(0);
  const [receitas, setReceitas] = useState<Record<string, { ref: string; nome: string | null; quantidade: number; tamanho: string | null; medida: string | null; composicao: string | null }[]>>({});
  const [cadMed, setCadMed] = useState<CadastroMedidas>({}); // medidas do cadastro do Syntech (só entra quando o pedido não traz a medida)
  const [logos, setLogos] = useState<Record<string, { url: string; w: number; h: number } | null>>({});


  const prevComp = useRef<HTMLDivElement | null>(null);
  const [kitInteiro, setKitInteiro] = useState(false); // etiqueta do KIT inteiro (1 por kit) em vez das peças
  const admin = !!getUser()?.admin;                    // só admin mexe na configuração
  // Prévia: página atual, zoom (1 = ajustado à área), maximizar e janela de configuração.
  const [pgPrev, setPgPrev] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [prevMax, setPrevMax] = useState(false);
  const [cfgAberta, setCfgAberta] = useState(false);
  const prevRef = useRef<HTMLDivElement | null>(null);
  const [prevBox, setPrevBox] = useState({ w: 640, h: 520 });
  useEffect(() => {
    const el = prevRef.current; if (!el) return;
    const med = () => setPrevBox({ w: el.clientWidth, h: el.clientHeight });
    med();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(med) : null;
    ro?.observe(el);
    window.addEventListener("resize", med);
    return () => { ro?.disconnect(); window.removeEventListener("resize", med); };
  }, [prevMax]);

  const dpiLogo = dpiImp ?? (modelos.find((x) => x.id === modeloId) || modelos[0])?.doc.dpi ?? 300; // só afeta a nitidez do logo, nunca o tamanho em mm
  const carregarMarcas = async () => { try { setMarcas(await api.marcasEtiqueta()); } catch { /* ok */ } };
  const carregarModelos = async () => {
    let l: ModeloSalvo[] = await api.modelosEtiqueta().catch(() => []);
    if (!l.length) { try { const doc = docDoLegado(await api.composicaoModelo()); if (admin) { await api.salvarModeloEtiqueta({ nome: "Padrão Big Tricot", doc }); l = await api.modelosEtiqueta(); } else l = [{ id: "_leg", nome: "Padrão", padrao: true, cliente_doc: null, atualizado_em: "", doc }]; } catch { /* sem modelo */ } }
    setModelos(l); setModeloId((v) => (v && l.some((m) => m.id === v) ? v : (l.find((m) => m.padrao) || l[0])?.id || ""));
  };
  useEffect(() => { if (tipoEtq !== "composicao" && !cfgAberta && !editorAberto) return; carregarModelos(); carregarMarcas(); }, [tipoEtq, cfgAberta, editorAberto]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!modelos.length) return; let vivo = true; // eslint-disable-line
    (async () => { const nv: Record<string, { url: string; w: number; h: number } | null> = {};
      for (const m of marcas) { if (!m.logo) { nv[m.id] = null; continue; } try { const b = await (await fetch(m.logo)).blob(); nv[m.id] = await logoPretoBranco(b, m.id === marcaSel && limiarSel != null ? limiarSel : m.limiar, 50, { corte: m.corte, contraste: m.contraste, dpi: dpiLogo }); } catch { nv[m.id] = null; } }
      if (vivo) setLogos(nv); })();
    return () => { vivo = false; };
  }, [marcas, modelos.length, marcaSel, limiarSel, dpiLogo]);


  const todosPresets = [...PRESETS_FIXOS, ...presets];
  function aplicarPreset(nome: string) { const p = todosPresets.find((x) => x.nome === nome); if (p) setCfg({ ...p.cfg }); }
  async function recarregarPresets() {
    try { const srv = await api.listarPresetsEtiqueta(); setPresets(srv.map((p) => ({ nome: p.nome, cfg: p.cfg as unknown as EtqCfg }))); return srv; } catch { return null; }
  }
  async function gravarPreset(n: string) {
    const nome = n.trim(); if (!nome) return;
    try { await api.salvarPresetEtiqueta(nome, cfg); await recarregarPresets(); setModalSalvar(false); setNovoNome(""); dialog.sucesso(`Modelo "${nome}" salvo.`); }
    catch { dialog.erro("Não consegui salvar o modelo no servidor."); }
  }
  async function salvarPorCima(nome: string) {
    if (!(await dialog.confirmar({ titulo: `Salvar por cima de "${nome}"?`, texto: "A configuração atual substitui a do modelo.", okLabel: "Salvar por cima" }))) return;
    gravarPreset(nome);
  }
  async function excluirPreset(nome: string) {
    if (!(await dialog.confirmar({ titulo: `Excluir o modelo "${nome}"?`, okLabel: "Excluir", perigo: true }))) return;
    try { await api.excluirPresetEtiqueta(nome); await recarregarPresets(); } catch { dialog.erro("Não consegui excluir."); }
  }

  useEffect(() => {
    api.listarPedidos().then((lista) => {
      const ps = [...lista].sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || ""))); // mais novos primeiro
      setPedidos(ps);
      // Veio da janela do pedido ("Imprimir etiquetas"): já deixa esse pedido marcado, sem procurar na lista.
      try {
        const num = (new URLSearchParams(window.location.search).get("pedido") || "").trim().toLowerCase();
        const achou = num ? ps.find((p) => String(p.numero_erp || "").toLowerCase() === num || String(p.codigo_pai || "").toLowerCase() === num || p.id === num) : null;
        if (achou) setSel([achou.id]);
      } catch { /* sem parâmetro */ }
      buscarEtiquetas(ps.map((p) => p.id)).then(setRowsTodos).catch(() => setRowsTodos([]));
    }).catch(() => {});
  }, []);
  // Carrega modelos salvos do servidor; migra os que estavam só no navegador (uma vez).
  useEffect(() => {
    (async () => {
      let locais: { nome: string; cfg: EtqCfg }[] = [];
      try { const s = localStorage.getItem(PRESETS_KEY); if (s) locais = JSON.parse(s); } catch { /* ignore */ }
      if (locais.length) {
        for (const p of locais) { try { await api.salvarPresetEtiqueta(p.nome, p.cfg); } catch { /* ignore */ } }
        const srv = await recarregarPresets();
        if (srv && locais.every((p) => srv.some((s) => s.nome === p.nome))) { try { localStorage.removeItem(PRESETS_KEY); } catch { /* ignore */ } }
        return;
      }
      recarregarPresets();
    })();
  }, []);
  // Mapa de composição por modelo (para preencher etiquetas de PDF aberto).
  useEffect(() => {
    api.listarModelos().then((ms) => {
      const m: Record<string, string> = {};
      for (const x of ms) if (x.nome && x.composicao) m[normalizar(x.nome)] = x.composicao;
      setCompMap(m);
    }).catch(() => {});
  }, []);
  useEffect(() => {
    if (!sel.length) { setRowsDb([]); return; }
    setCarregando(true);
    buscarEtiquetas(sel).then(setRowsDb).catch(() => setRowsDb([])).finally(() => setCarregando(false));
  }, [sel]);

  // Códigos ÚNICOS das peças (C1010-013…) de cada pedido: a etiqueta de Expedição passa a levar o código da PEÇA, não o do produto.
  const [codigosPeca, setCodigosPeca] = useState<Record<string, UnidadeCodigo[]>>({});
  // Enquanto os códigos das peças não chegam, a etiqueta sairia com o código do PRODUTO (a Expedição não consegue bipar): não mostra nem imprime.
  const [falhaCodigos, setFalhaCodigos] = useState(false);
  const esperandoCodigos = tipoEtq === "expedicao" && rows.some((r) => r.pedido_id && !String(r.pedido_id).startsWith("pdf:") && !(r.pedido_id in codigosPeca));
  // Com "Exigir etiqueta do estoque" ligado, peça de kit que ainda não saiu do estoque não é impressa.
  const [retemKit, setRetemKit] = useState<Record<string, boolean>>({});
  useEffect(() => {
    if (tipoEtq !== "expedicao") { setCodigosPeca({}); return; }
    const ids = [...new Set(rows.map((r) => r.pedido_id).filter((x) => x && !String(x).startsWith("pdf:")))];
    if (!ids.length) { setCodigosPeca({}); return; }
    let vivo = true;
    setFalhaCodigos(false);
    Promise.all(ids.map((id) => api.conferencia(id, "expedicao").then((c) => { setRetemKit((m) => ({ ...m, [id]: !!c.exige_etiqueta })); return [id, (c.pecas || []).filter((p) => p.nivel === "peca" && !(c.exige_etiqueta && p.grupo != null && p.kit_separado === false)).map((p) => ({ codigo: p.codigo, ref: p.ref ?? null, cor: p.cor ?? null, tamanho: p.tamanho, tipo: p.tipo, grupo: p.grupo ?? null, codigo_produto: p.codigo_produto, nome_peca: p.nome_peca, sem_composicao: p.sem_composicao }))] as const; }).catch(() => { if (vivo) setFalhaCodigos(true); return null; })))
      .then((l) => { if (vivo) setCodigosPeca(Object.fromEntries(l.filter((x): x is NonNullable<typeof x> => !!x))); });
    return () => { vivo = false; };
  }, [rows, tipoEtq]);
  useEffect(() => {
    const refs = [...new Set(rows.filter((r) => r.kit && r.ref).map((r) => String(r.ref).trim().toUpperCase()))];
    if (!refs.length) { setReceitas({}); return; }
    let vivo = true; api.kitReceitaEtiqueta(refs).then((r) => { if (vivo) setReceitas(r); }).catch(() => { if (vivo) setReceitas({}); });
    return () => { vivo = false; };
  }, [rows]);

  useEffect(() => {
    if (tipoEtq !== "composicao") return;
    const refs = [...new Set(rows.filter((r) => !r.kit && r.ref && !ehMedida(r.tamanho)).map((r) => String(r.ref).trim().toUpperCase()))];
    if (!refs.length) { setCadMed({}); return; }
    let vivo = true; api.medidasEtiqueta(refs).then((r) => { if (vivo) setCadMed(r); }).catch(() => { if (vivo) setCadMed({}); });
    return () => { vivo = false; };
  }, [rows, tipoEtq]);

  // Abre um PDF de pedido (sem salvar) e adiciona as etiquetas para teste.
  async function abrirPdf(file: File) {
    setImportando(true);
    try {
      const sug = await api.importarPedidoPdf(file);
      const pid = "pdf:" + file.name + ":" + (sug.numero_erp || "") + ":" + pdfsAbertos.length;
      const cliente = sug.cliente_nome || file.name.replace(/\.pdf$/i, "");
      // Importa tudo (kits inclusos com a marca kit); a exibição decide o que entra.
      const novas: Row[] = (sug.itens || [])
        .filter((it) => Math.trunc(it.qtd) > 0)
        .map((it) => ({ pedido: sug.numero_erp || file.name, pedido_id: pid, cliente, modelo: it.produto, tamanho: it.tamanho || null, cor: it.cor_grade || null, qtd: Math.trunc(it.qtd), composicao: null, ref: it.ref || null, kit: it.parte === "kit" }));
      if (!novas.length) { dialog.avisar("Não achei itens de produção nesse PDF.", "Ou o pedido só tem pronta entrega."); return; }
      setRowsPdf((r) => [...r, ...novas]);
      setPdfsAbertos((p) => [...p, { id: pid, nome: sug.numero_erp ? `${sug.numero_erp} · ${cliente}` : file.name }]);
    } catch {
      dialog.erro("Não consegui ler esse PDF.", "Confira se é um PDF de pedido do sistema.");
    } finally {
      setImportando(false);
    }
  }
  function tirarPdf(id: string) {
    setRowsPdf((r) => r.filter((x) => x.pedido_id !== id));
    setPdfsAbertos((p) => p.filter((x) => x.id !== id));
  }
  useEffect(() => { try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch { /* ignore */ } }, [cfg]);
  useEffect(() => { try { localStorage.setItem("etq-modo", modoImp); localStorage.setItem("etq-termica", JSON.stringify(termica)); localStorage.setItem("etq-tipo", tipoEtq); } catch { /* ignore */ } }, [modoImp, termica, tipoEtq]);
  useEffect(() => { try { localStorage.setItem("etq-comp-manual", composicaoPadrao); } catch { /* ignore */ } }, [composicaoPadrao]);
  // Ao trocar de pedidos, reinicia a edição (tudo marcado, quantidade do pedido).
  // Veio de "Imprimir etiqueta do item novo" (troca de item): deixa marcado SÓ esse item (ref + cor), com a quantidade do pedido.
  const soItem = useMemo(() => { try { const q = new URLSearchParams(window.location.search); const r = (q.get("ref") || "").trim().toLowerCase(); return r ? { ref: r, cor: (q.get("cor") || "").trim().toLowerCase() } : null; } catch { return null; } }, []);
  useEffect(() => {
    setLinhas(rows.map((r) => ({ qtd: Math.max(0, Math.trunc(r.qtd)), incluir: !soItem || (String(r.ref || "").trim().toLowerCase() === soItem.ref && (!soItem.cor || String(r.cor || "").trim().toLowerCase() === soItem.cor)) })));
    if (soItem && rows.length) setAbaMeio("itens");
  }, [rows, soItem]);

  const setC = (k: keyof EtqCfg, v: string) => setCfg((c) => ({ ...c, [k]: Math.max(0, Number(v.replace(",", ".")) || 0) }));
  const pag = PAG[cfg.pagina] || PAG.A4;
  const porPagina = Math.max(1, cfg.colunas * cfg.linhas);
  // Pula espaços já usados na 1ª folha (reaproveitar folha meio usada).
  const offset = Math.min(porPagina - 1, Math.max(0, Math.trunc(inicio) - 1));

  useEffect(() => { setPgPrev(1); }, [modoImp, sel, pdfsAbertos.length, cfg.colunas, cfg.linhas, termica.cols]);

  // Ordem dos pedidos = ordem em que foram adicionados.
  const ordemPedidos = useMemo(() => {
    const o = sel.slice();
    for (const r of rows) if (!o.includes(r.pedido_id)) o.push(r.pedido_id);
    return o.filter((pid) => rows.some((r) => r.pedido_id === pid));
  }, [sel, rows]);

  // Células da folha: mesmo modelo junto (já vem ordenado do backend). Os
  // pedidos entram um após o outro, sem carreira em branco entre eles.
  const cells = useMemo<(Etq | null)[]>(() => {
    const compFallback = composicaoPadrao.trim() || null;
    // Composição pelo cadastro. Tolerante a acento/caixa/tamanho e ao TIPO no
    // começo: o pedido vem "ALMOFADA BALI" mas o cadastro é só "Bali".
    const entradas = Object.entries(compMap);
    const compDoCadastro = (modelo: string): string | null => {
      const b = normalizar(modelo);
      if (!b) return null;
      const semTipo = b.includes(" ") ? b.slice(b.indexOf(" ") + 1) : b; // tira "Almofada/Manta/Pes"
      if (compMap[b]) return compMap[b];
      if (compMap[semTipo]) return compMap[semTipo];
      for (const [k, v] of entradas) {
        if (k === b || k === semTipo) return v;
        if (b.startsWith(k + " ") || k.startsWith(b + " ")) return v;              // tamanho no fim
        if (semTipo.startsWith(k + " ") || k.startsWith(semTipo + " ")) return v;  // nome + tamanho
      }
      return null;
    };
    const out: (Etq | null)[] = [];
    for (const pid of ordemPedidos) {
      // CÓDIGO ÚNICO por peça (só etiqueta de Expedição): vem do registro de cada peça no banco, nunca da ordem da lista.
      const casador = tipoEtq === "expedicao" && !kitInteiro && codigosPeca[pid] ? casadorDeCodigos(codigosPeca[pid]) : null;
      rows.forEach((r, i) => {
        if (r.pedido_id !== pid) return;
        if (r.kit && !incluirKits && !ehOT(r.ref)) return; // kits só quando marcado — exceto OT, que desmembra sempre
        const ln = linhas[i] ?? { qtd: Math.trunc(r.qtd), incluir: true };
        if (!ln.incluir) return;
        const composicao = r.composicao || compDoCadastro(r.kit ? kitInfo(r.modelo, r.tamanho).nome : r.modelo) || compFallback;
        let qtd = Math.max(0, Math.trunc(ln.qtd));
        const kitsComCodigo = casador ? casador.kits({ ref: r.ref, cor: r.cor, tamanho: r.tamanho, qtd }) : [];
        if (kitsComCodigo.length) {
          const nome = r.kit ? "Kit " + cap(kitInfo(r.modelo, r.tamanho).nome) : r.modelo;
          for (const pecas of kitsComCodigo)
            for (const pc of pecas) {
              if (pc.sem_composicao) continue; // sem composição não há código real: não sai etiqueta de peça
              // etiqueta identifica a PEÇA: código e nome do cadastro dela (regra única), nunca o do kit
              const titulo = [pc.codigo_produto, pc.nome_peca].filter(Boolean).join(" · ") || nome;
              out.push({ cliente: r.cliente, modelo: titulo, tamanho: pc.codigo_produto ? pc.tamanho : `${pc.tipo} ${pc.tamanho}`.trim(), cor: r.cor, composicao, ref: pc.codigo_produto || "", kit: true, pid, doc: r.doc, codigo: pc.codigo });
            }
          qtd -= kitsComCodigo.length;
        }
        if (casador && r.kit && retemKit[pid]) qtd = 0; // o restante ainda está no estoque
        // kit (código pai) sem composição no Syntech: nunca se deduzem as peças pelo nome
        if (r.kit && !kitInteiro && classe(r.ref) === "kit_pai" && !receitas[String(r.ref || "").trim().toUpperCase()]?.length) qtd = 0;
        if (r.kit) {
          const ki = kitInfo(r.modelo, r.tamanho);
          const nome = "Kit " + cap(ki.nome);
          if (kitInteiro) {
            // ETIQUETA DO KIT INTEIRO: 1 por kit, com a composição e o código de barras do kit
            // (para bipar e guardar/achar o kit no estoque).
            for (let n = 0; n < qtd; n++)
              out.push({ cliente: r.cliente, modelo: nome, tamanho: textoCaixaKit(kitPecas(r.modelo, r.tamanho, r.ref), ki.comp), cor: r.cor, composicao, ref: r.ref, kit: true, caixa: true, pid, doc: r.doc });
          } else if (tipoEtq === "composicao") {
            // Etiqueta de composição: UMA por componente físico do kit, com referência/tamanho/composição do cadastro real (receita do Syntech).
            const rec = receitas[String(r.ref || "").trim().toUpperCase()];
            if (rec?.length) for (let n = 0; n < qtd; n++) for (const c of rec) for (let q = 0; q < Math.max(1, Math.round(c.quantidade)); q++)
              out.push({ cliente: r.cliente, modelo: c.nome || c.ref, tamanho: medidaComponente(r.tamanho, c), cor: r.cor, composicao: c.composicao || composicao, ref: c.ref, kit: true, pid, doc: r.doc });
          } else if (receitas[String(r.ref || "").trim().toUpperCase()]?.length) {
            // Kit com composição no Syntech: cada peça leva o código e o nome DELA (regra única).
            for (let n = 0; n < qtd; n++) for (const c of receitas[String(r.ref).trim().toUpperCase()]) for (let q = 0; q < Math.max(1, Math.round(c.quantidade)); q++) {
              const id = tipoDaPeca(c.ref, c.nome);
              out.push({ cliente: r.cliente, modelo: [c.ref, nomeDaPeca(c.nome, id.tipo, c.ref)].filter(Boolean).join(" · "), tamanho: medidaComponente(r.tamanho, c), cor: r.cor, composicao, ref: c.ref, kit: true, pid, doc: r.doc });
            }
          } else {
            // Cada kit vira as peças: 1 peseira/manta + as almofadas.
            const pecas = kitPecas(r.modelo, r.tamanho, r.ref);
            for (let n = 0; n < qtd; n++)
              for (const pc of pecas)
                out.push({ cliente: r.cliente, modelo: nome, tamanho: `${pc.tipo} ${pc.tamanho}`.trim(), cor: r.cor, composicao, ref: codigoVisivel(r.ref), kit: true, pid, doc: r.doc });
          }
        } else {
          // ED/KT AVULSO (sem receita de kit): título = nome do MODELO (sem "Peseira" do cadastro); o TIPO sai da MEDIDA (120×180 = Manta).
          const avulsoEdKt = /^(KT|ED|PE\d)/i.test(String(r.ref || "").trim()) && tipoEtq !== "composicao" && ehMedida(r.tamanho);
          const tituloEtq = avulsoEdKt ? cap((String(r.modelo || "").replace(/^\s*(PESEIRA|PES|MANTA|MAN|ALMOFADA|ALM|CAPA|KIT)\.?\s+/i, "").trim().split(/\s+/)[0]) || r.modelo) : r.modelo;
          const subEtq = avulsoEdKt ? `${tipoDaPeca(r.ref, r.modelo).tipo} ${fmtMedida(r.tamanho || "")}`.trim() : (tipoEtq === "composicao" ? medidaItem(r, cadMed) : r.tamanho);
          for (let n = 0; n < qtd; n++)
            out.push({ cliente: r.cliente, modelo: tituloEtq, tamanho: subEtq, cor: r.cor, composicao, ref: r.ref, kit: false, pid, doc: r.doc, codigo: casador?.avulsa({ ref: r.ref, cor: r.cor, tamanho: r.tamanho, qtd: 1 }) });
        }
      });
    }
    return out;
  }, [rows, linhas, ordemPedidos, composicaoPadrao, compMap, incluirKits, kitInteiro, tipoEtq, receitas, cadMed, codigosPeca, retemKit]);
  // Kits sem receita no cadastro: não geram etiqueta de composição (nunca se adivinha pelo nome).
  const kitsSemReceita = useMemo(() => kitInteiro ? [] : [...new Set(rows.filter((r) => r.kit && r.ref && (tipoEtq === "composicao" || classe(r.ref) === "kit_pai") && (linhas[rows.indexOf(r)]?.incluir ?? true) && !receitas[String(r.ref).trim().toUpperCase()]?.length).map((r) => "Kit " + kitInfo(r.modelo, r.tamanho).nome + (r.cor ? " " + r.cor : "")))], [rows, linhas, receitas, tipoEtq, kitInteiro]);

  const etqs = useMemo(() => cells.filter(Boolean) as Etq[], [cells]);
  // Kits deste pedido que ficaram de fora porque ainda não saíram do estoque (para avisar quem imprime).
  const kitsNoEstoque = useMemo(() => tipoEtq !== "expedicao" || kitInteiro || !incluirKits ? 0 : rows.reduce((n, r, i) => {
    if (!r.kit || !retemKit[r.pedido_id] || !codigosPeca[r.pedido_id] || !(linhas[i]?.incluir ?? true)) return n;
    const saidos = casadorDeCodigos(codigosPeca[r.pedido_id]).kits({ ref: r.ref, cor: r.cor, tamanho: r.tamanho, qtd: linhas[i]?.qtd ?? Math.trunc(r.qtd) }).length;
    return n + Math.max(0, (linhas[i]?.qtd ?? Math.trunc(r.qtd)) - saidos);
  }, 0), [rows, linhas, retemKit, codigosPeca, tipoEtq, kitInteiro, incluirKits]);
  // Etiqueta que leva composição (folha ou costura) mas não tem nenhuma: avisar antes de imprimir.
  const semComp = modoImp === "folha" || tipoEtq === "costura" || tipoEtq === "composicao" ? etqs.filter((e) => !e.composicao).length : 0;
  // Células finais = espaços pulados (folha usada) + células (etiquetas + separadores).
  const finalCells = useMemo<(Etq | null)[]>(() => [...Array(offset).fill(null), ...cells], [offset, cells]);
  const totalCel = finalCells.length;
  const paginas = Math.max(1, Math.ceil(totalCel / porPagina));
  const usadasUltima = totalCel === 0 ? 0 : (totalCel % porPagina === 0 ? porPagina : totalCel % porPagina);
  const sobra = totalCel === 0 ? porPagina : porPagina - usadasUltima; // espaços vazios na última folha
  const label = (p: Pedido) => `${p.numero_erp || p.codigo_pai || p.id.slice(0, 6)} · ${p.cliente_nome}`;
  // Pesquisa por número do pedido ou nome do cliente (sem ligar para acento ou maiúscula).
  const termos = normalizar(buscaPed).split(" ").filter(Boolean);
  // ENTRADA DE ESTOQUE PRONTO não tem etiqueta a imprimir (a peça já existe): fica fora da lista. Ainda aparece se digitar o número exato.
  const soEstoquePronto = (p: Pedido) => Number((p as { reposicao?: number }).reposicao) === 1 && /^estoque pronto/i.test(String((p as { observacao?: string | null }).observacao || ""));
  const achados = pedidos.filter((p) => { if (soEstoquePronto(p) && !(termos.length === 1 && normalizar(p.numero_erp || "") === termos[0])) return false; const txt = normalizar(`${p.numero_erp || ""} ${p.codigo_pai || ""} ${p.cliente_nome || ""}`); return termos.every((x) => txt.includes(x)); });
  const alternar = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const procurando = termos.length > 0;
  // Com a lista oculta e sem pesquisa, ficam à vista só os pedidos já marcados.
  const visiveis = listaAberta || procurando ? achados : achados.filter((p) => sel.includes(p.id));
  const todosMarcados = achados.length > 0 && achados.every((p) => sel.includes(p.id));
  const marcarAchados = () => setSel((s) => todosMarcados ? s.filter((id) => !achados.some((p) => p.id === id)) : [...s, ...achados.map((p) => p.id).filter((id) => !s.includes(id))]);
  const limparSelecao = () => { setSel([]); setRowsPdf([]); setPdfsAbertos([]); setAbaMeio("pedidos"); };
  const setLinha = (i: number, patch: Partial<{ qtd: number; incluir: boolean }>) => setLinhas((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const marcarTodas = (v: boolean) => setLinhas((ls) => ls.map((l) => ({ ...l, incluir: v })));
  // O botão "Incluir kits" controla só os kits comuns; os OC entram sempre.
  const temKits = rows.some((r) => r.kit && !ehOT(r.ref));
  const qtdKits = rows.filter((r) => r.kit && !ehOT(r.ref)).reduce((s, r) => s + Math.max(0, Math.trunc(r.qtd)), 0);
  const qtdKitsOT = rows.filter((r) => r.kit && ehOT(r.ref)).reduce((s, r) => s + Math.max(0, Math.trunc(r.qtd)), 0);

  // CSS comum da etiqueta (prévia e impressão), com a fonte configurável.
  // Disposição horizontal: linha de topo com modelo (esq.) e tamanho (dir.).
  const cssEt = `.et{position:absolute;overflow:hidden;box-sizing:border-box;padding:1.4mm 2.2mm;display:flex;flex-direction:column;justify-content:flex-start;gap:0.5mm;font-family:Arial,Helvetica,sans-serif}
    .mod{font-size:${(cfg.fonte * 1.3).toFixed(1)}pt;font-weight:800;line-height:1.05;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .lin{font-size:${cfg.fonte}pt;color:#222;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .lin.tam{white-space:normal;line-height:1.15;flex:none}
    .lin.tam~.bc{flex:1 1 0;min-height:6mm;display:flex;align-items:flex-end} .lin.tam~.bc svg{height:100%;max-height:10.5mm}
    .topo{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;column-gap:2mm;white-space:nowrap} .topo .mod{min-width:0;white-space:normal} .ref{flex:none;margin-left:auto;font-size:${cfg.fonte}pt;font-weight:700}
    .lin b{color:#111}
    .lin .comp{color:#555;font-weight:400}
    .cli{margin-top:1mm;font-size:${(cfg.fonte * 0.95).toFixed(1)}pt;font-weight:700;color:#111;text-transform:uppercase;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .cu{font-size:${(cfg.fonte * 1.55).toFixed(1)}pt;font-weight:900;line-height:1;letter-spacing:.3px;color:#000}
    .bc{width:100%;margin-top:auto} .bc svg{display:block;width:100%;height:10.5mm}`;

  // Imprime SEM abrir aba nova: usa um iframe escondido, dispara a impressão e se remove sozinho.
  function abrirImpressao(html: string) {
    const iframe = document.createElement("iframe");
    Object.assign(iframe.style, { position: "fixed", right: "0", bottom: "0", width: "0", height: "0", border: "0", visibility: "hidden" } as CSSStyleDeclaration);
    document.body.appendChild(iframe);
    const win = iframe.contentWindow;
    const doc = win?.document;
    if (!win || !doc) { try { document.body.removeChild(iframe); } catch { /* ok */ } return; }
    const remover = () => { window.setTimeout(() => { try { document.body.removeChild(iframe); } catch { /* ok */ } }, 800); };
    win.onafterprint = remover;
    doc.open(); doc.write(html); doc.close();
    // espera o conteúdo (códigos de barras SVG) renderizar e então imprime
    window.setTimeout(() => { try { win.focus(); win.print(); } catch { remover(); } }, 400);
  }
  // Imprime em FOLHA (A4/Carta) a partir de uma lista de células (etiqueta ou null = espaço vazio).
  function imprimirFolha(cels: (Etq | null)[]) {
    const pgs = Math.max(1, Math.ceil(cels.length / porPagina));
    let body = "";
    for (let pg = 0; pg < pgs; pg++) {
      let labels = "";
      for (let k = 0; k < porPagina; k++) {
        const cel = cels[pg * porPagina + k];
        if (!cel) continue;
        const col = k % cfg.colunas, row = Math.floor(k / cfg.colunas);
        const x = cfg.margemEsq + col * (cfg.larguraEt + cfg.gapH);
        const y = cfg.margemTopo + row * (cfg.alturaEt + cfg.gapV);
        labels += `<div class="et" style="left:${x}mm;top:${y}mm;width:${cfg.larguraEt}mm;height:${cfg.alturaEt}mm">${conteudoEt(cel, false)}</div>`;
      }
      body += `<div class="pg">${labels}</div>`;
    }
    const p = PAG[cfg.pagina] || PAG.A4;
    abrirImpressao(`<!doctype html><html><head><meta charset="utf-8"><title>Etiquetas</title><style>
      @page { size: ${p.css}; margin: 0; } *{box-sizing:border-box} body{margin:0}
      .pg{position:relative;width:${p.w}mm;height:${p.h}mm;overflow:hidden;page-break-after:always} .pg:last-child{page-break-after:auto}
      ${cssEt}
    </style></head><body>${body}</body></html>`);
  }
  // Imprime em TÉRMICA (rolo): cada "página" é uma fileira de `cols` etiquetas no tamanho escolhido.
  function imprimirTermica(lista: Etq[]) {
    if (!lista.length) return;
    const { w, h } = termica;
    const cols = Math.max(1, Math.min(3, Math.trunc(termica.cols) || 1));
    // Papel = casa com o tamanho configurado na impressora (NÃO muda). O "vão visual" empurra a
    // 2ª coluna pra direita; a etiqueta fica um tico mais estreita pra não precisar mexer na impressora.
    const pageW = cols * w + (cols - 1) * 2;
    const gap = 6; // vão visual entre colunas (maior = empurra a 2ª coluna mais pra direita)
    const w2 = cols > 1 ? (pageW - (cols - 1) * gap) / cols : w;
    let body = "";
    for (let i = 0; i < lista.length; i += cols) {
      let rowHtml = "";
      for (let c = 0; c < cols; c++) {
        const e = lista[i + c]; if (!e) continue;
        rowHtml += `<div class="et" style="left:${c * (w2 + gap)}mm;top:0;width:${w2}mm;height:${h}mm">${tipoEtq === "expedicao" && e.codigo && !String(e.pid || "").startsWith("pdf:") ? etqPecaHtml(e, w2, h) : conteudoEt(e, true, tipoEtq === "costura", tipoEtq === "expedicao" && !String(e.pid || "").startsWith("pdf:"))}</div>`;
      }
      body += `<div class="pg" style="width:${pageW}mm;height:${h}mm">${rowHtml}</div>`;
    }
    abrirImpressao(`<!doctype html><html><head><meta charset="utf-8"><title>Etiquetas</title><style>
      @page { size: ${pageW}mm ${h}mm; margin: 0; } *{box-sizing:border-box} body{margin:0}
      .pg{position:relative;overflow:hidden;page-break-after:always} .pg:last-child{page-break-after:auto}
      ${cssEt}
    </style></head><body>${body}</body></html>`);
  }
  // ── Composição: marca de cada etiqueta, medida, HTML e impressão ──
  const soDig = (x: string | null | undefined) => String(x || "").replace(/\D/g, "");
  const marcaDe = (e: { doc?: string | null }): MarcaEtq | undefined => { const sel = marcas.find((m) => m.id === marcaSel); if (marcaPorCliente && e.doc) { const d = soDig(e.doc); const mm = marcas.find((m) => !m.padrao && soDig(m.cliente_doc) === d && d); if (mm) return mm; } return sel; };
  const modeloAtivo = modelos.find((m) => m.id === modeloId) || null;
  const docAtivo: EtqDoc | null = modeloAtivo?.doc || null;
  const normT = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  type Esc = { m: ModeloSalvo | null; erro?: string; amb?: string[] };
  // Nunca usa o modelo de um cliente no pedido de outro. Sem vínculo, usa o padrão. Mais de um candidato empatado = ambiguidade (avisa).
  const modeloPara = (e: { doc?: string | null; modelo: string; tamanho?: string | null }): Esc => {
    const d = soDig(e.doc);
    if (!modeloAuto) { const m = modeloAtivo; if (!m) return { m: null, erro: "Nenhum modelo de etiqueta." }; if (m.cliente_doc && soDig(m.cliente_doc) !== d) return { m: null, erro: "O modelo " + m.nome + " é de outro cliente." }; return { m }; }
    const prod = normT(e.modelo + " " + (e.tamanho || ""));
    const pontos = modelos.filter((m) => !m.cliente_doc || soDig(m.cliente_doc) === d).map((m) => {
      const toks = normT(m.categoria || "").split(/\s+/).map((t) => t.replace(/s$/, "")).filter((t) => t.length > 3);
      const casa = toks.length > 0 && toks.every((t) => prod.includes(t));
      if (m.categoria && toks.length && !casa) return { m, n: -1 };
      return { m, n: (m.cliente_doc ? 4 : 0) + (casa ? 2 + toks.length : 0) + (m.padrao ? 1 : 0) };
    }).filter((x) => x.n >= 0).sort((a, b) => b.n - a.n);
    if (!pontos.length) return { m: null, erro: "Nenhum modelo serve para este produto/cliente." };
    const topo = pontos.filter((x) => x.n === pontos[0].n);
    return { m: pontos[0].m, amb: topo.length > 1 ? topo.map((x) => x.m.nome) : undefined };
  };
  const logoDe = (marca: string, e?: { doc?: string | null }) => { const m = marca && marca !== "auto" ? marcas.find((x) => x.id === marca) : e ? marcaDe(e) : marcas.find((x) => x.id === marcaSel); return (m && logos[m.id]) || null; };
  const ctxDe = (doc: EtqDoc, e: { doc?: string | null }) => { const m = marcaDe(e); const fm = (m && !m.padrao && (m.fornecedor_razao || m.fornecedor_cnpj)) ? { razao: m.fornecedor_razao || "", cnpj: m.fornecedor_cnpj || "" } : doc.fornecedor; return { marcaNome: m?.nome || "Big Tricot", logoDe: (marca: string) => logoDe(marca, e), fornecedor: fm }; };
  const dadosDe = (e: Etq): DadosDoc & { doc?: string | null } => ({ composicao: e.composicao, modelo: e.modelo, tamanho: e.tamanho, ref: e.ref, cor: e.cor, doc: e.doc });
  const htmlDoc = (doc: EtqDoc, e: DadosDoc & { doc?: string | null }) => renderDoc(doc, e, ctxDe(doc, e));
  async function imprimirComposicao(lista: Etq[], docUsar?: EtqDoc) {
    if (!lista.length) return;
    type It = ItComp;
    const itens: It[] = []; const erros: string[] = [];
    for (const e of lista) {
      if (docUsar) { itens.push({ e, doc: docUsar, mid: "t" }); continue; }
      const esc = modeloPara({ doc: e.doc, modelo: e.modelo, tamanho: e.tamanho });
      if (!esc.m) { erros.push(e.modelo + " " + (e.tamanho || "") + ": " + esc.erro); continue; }
      itens.push({ e, doc: esc.m.doc, mid: esc.m.id });
    }
    // A marca/logo de um cliente NUNCA sai no pedido de outro cliente
    if (!docUsar) for (const it of itens) {
      const d = soDig(it.e.doc); if (!d) continue; const mm = marcaDe(it.e);
      if (mm && !mm.padrao && mm.cliente_doc && soDig(mm.cliente_doc) !== d) erros.push("A marca " + mm.nome + " é de outro cliente e não pode sair no pedido de " + (it.e.cliente || "este cliente") + ".");
      for (const el of it.doc.elementos) if (el.tipo === "logo" && !el.oculto && el.marca && el.marca !== "auto") { const x = marcas.find((q) => q.id === el.marca); if (x && !x.padrao && x.cliente_doc && soDig(x.cliente_doc) !== d) erros.push("O modelo tem o logo " + x.nome + ", que é de outro cliente (pedido de " + (it.e.cliente || "este cliente") + ")."); }
    }
    // Campo obrigatório sem dado = não imprime (nunca se inventa informação)
    itens.forEach((it) => { const f = faltantes(it.doc, dadosDe(it.e), ctxDe(it.doc, it.e)); if (f.length) erros.push(it.e.modelo + " " + (it.e.tamanho || "") + ": faltam " + f.join(", ")); });
    if (erros.length) { dialog.avisar("Não dá para imprimir assim.", [...new Set(erros)].slice(0, 8).join("\n") + "\nCorrija o cadastro, o vínculo do modelo ou a marca e tente de novo."); return; }
    const n = docUsar ? 1 : Math.max(1, Math.min(99, Math.trunc(copias) || 1));
    const todos: It[] = n > 1 ? itens.flatMap((it) => Array.from({ length: n }, () => it)) : itens;
    const tam = !docUsar && lote > 0 ? Math.max(1, Math.trunc(lote)) : todos.length;
    const montar = (chunk: It[]) => {
      // Sem "size" no @page: a fileira é mais larga que alta, e informar o tamanho faz o navegador pedir "paisagem" à
      // impressora de etiquetas, que sai atravessada. Vale o papel já configurado na impressora (ex.: COMPOSICAO 33X76).
      const css = "@page { margin: 0; } "; let body = "";
      for (const f of fileirasDe(chunk)) {
        const { pw, ph } = dimsDoc(f.doc); const nc = colunasDe(f.doc), pageW = nc * pw + (nc - 1) * GAP_COMP;
        let linha = "";
        f.es.forEach((x, cI) => { linha += '<div style="position:absolute;top:0;left:' + (ajusteComp + cI * (pw + GAP_COMP)) + 'mm;width:' + pw + 'mm;height:' + ph + 'mm">' + htmlDoc(f.doc, dadosDe(x.e)) + "</div>"; });
        // a folha tem a largura do rolo (colunas × passo), mesmo com o ajuste
        body += '<div class="pg" style="width:' + nc * (pw + GAP_COMP) + "mm;height:" + ph + 'mm">' + linha + "</div>";
      }
      return '<!doctype html><html><head><meta charset="utf-8"><title>Etiquetas de composição</title><style>' + css + "*{box-sizing:border-box} body{margin:0} .pg{position:relative;overflow:hidden;page-break-after:always} .pg:last-child{page-break-after:auto}" + CSS_DOC + "</style></head><body>" + body + "</body></html>";
    };
    for (let ini = 0; ini < todos.length; ini += tam) {
      if (ini > 0 && !(await dialog.confirmar({ titulo: "Imprimir o próximo lote?", texto: "Já saíram " + ini + " de " + todos.length + " etiquetas. Faltam " + (todos.length - ini) + ".", okLabel: "Imprimir o próximo lote" }))) return;
      abrirImpressao(montar(todos.slice(ini, ini + tam)));
    }
  }
  // Imprime TUDO, respeitando o modo. Na folha usa finalCells (com o "começar na etiqueta nº").
  const avisaEspera = () => { if (!esperandoCodigos) return false; dialog.avisar(falhaCodigos ? "Não consegui buscar os códigos das peças." : "Os códigos das peças ainda estão carregando.", falhaCodigos ? "Atualize a tela e tente de novo. Sem eles a etiqueta não bipa na Expedição." : "Espere a prévia aparecer e imprima."); return true; };
  function imprimir() {
    if (avisaEspera()) return;
    if (modoImp === "termica") { if (tipoEtq === "composicao") imprimirComposicao(etqs); else imprimirTermica(etqs); return; }
    if (finalCells.some(Boolean)) imprimirFolha(finalCells);
  }
  // TESTE: sai só a primeira linha de etiquetas (na folha, na posição em que a impressão começa). Só imprime: nada é gravado.
  function imprimirTeste() {
    if (!etqs.length || avisaEspera()) return;
    if (modoImp === "termica" && tipoEtq === "composicao") { imprimirComposicao(etqs.slice(0, colunasDe(docInfo || docAtivo || ({ colunas: 1 } as EtqDoc)))); return; }
    if (modoImp === "termica") { imprimirTermica(etqs.slice(0, Math.max(1, Math.min(3, Math.trunc(termica.cols) || 1)))); return; }
    const i = finalCells.findIndex(Boolean);
    if (i >= 0) imprimirFolha(finalCells.slice(0, (Math.floor(i / cfg.colunas) + 1) * cfg.colunas));
  }
  // Imprime só as etiquetas de UM pedido (nem a mais, nem a menos).
  function imprimirPedido(pid: string) {
    if (avisaEspera()) return;
    const lista = etqs.filter((e) => e.pid === pid);
    if (!lista.length) { dialog.avisar("Esse pedido não tem etiquetas para imprimir.", "Confira os kits e as quantidades."); return; }
    if (modoImp === "termica") { if (tipoEtq === "composicao") imprimirComposicao(lista); else imprimirTermica(lista); }
    else imprimirFolha(lista);
  }

  // Prévia da 1ª página em A4 proporcional (posições em % da folha).
  const pct = (mm: number, total: number) => (mm / total) * 100;
  // Fonte da prévia proporcional à impressão real: cfg.fonte(pt) → mm → % da
  // largura da folha (cqw), então a prévia mostra exatamente o que cabe.
  const fpt = (mult: number) => `${(cfg.fonte * mult * 0.3528 / pag.w * 100).toFixed(3)}cqw`;

  // ── Prévia (sempre visível): página atual, zoom, ajustar, maximizar ─────────────────────────────
  // Etiqueta de composição: as fileiras reais (cada etiqueta com o seu modelo) e o modelo da 1ª, que descreve a medida na tela
  const itensComp = useMemo<ItComp[]>(() => (tipoEtq !== "composicao" || !docAtivo ? [] : etqs.map((e) => { const m = modeloPara({ doc: e.doc, modelo: e.modelo, tamanho: e.tamanho }).m; return { e, doc: m?.doc || docAtivo, mid: m?.id || "x" }; })), [etqs, tipoEtq, modelos, modeloId, modeloAuto]); // eslint-disable-line react-hooks/exhaustive-deps
  const fileirasComp = useMemo(() => fileirasDe(itensComp), [itensComp]);
  const docInfo: EtqDoc | null = fileirasComp[0]?.doc || docAtivo;
  const dpiEf = dpiLogo; // o mesmo valor que gera o bitmap do logo
  const cols = tipoEtq === "composicao" && docInfo ? colunasDe(docInfo) : Math.max(1, Math.min(3, Math.trunc(termica.cols) || 1));
  const termPageW = cols * termica.w + (cols - 1) * 2; // papel (casa com a impressora, não muda)
  const termGap = 6;                                    // vão visual (igual ao imprimirTermica)
  const termW2 = cols > 1 ? (termPageW - (cols - 1) * termGap) / cols : termica.w;
  const LINHAS_ROLO = tipoEtq === "composicao" && modoImp === "termica" ? 1 : 5;                                // fileiras do rolo mostradas por "página" da prévia
  const termFileiras = tipoEtq === "composicao" && modoImp === "termica" ? Math.max(1, fileirasComp.length) : Math.max(1, Math.ceil(etqs.length / cols));
  const totalPgPrev = modoImp === "termica" ? Math.max(1, Math.ceil(termFileiras / LINHAS_ROLO)) : paginas;
  const pgAtual = Math.min(Math.max(1, pgPrev), totalPgPrev);
  const compW = docInfo ? colunasDe(docInfo) * dimsDoc(docInfo).pw + (colunasDe(docInfo) - 1) * GAP_COMP : 1, compH = docInfo ? dimsDoc(docInfo).ph : 1;
  const aspecto = modoImp === "termica" && tipoEtq === "composicao" ? compW / (compH * Math.min(LINHAS_ROLO, termFileiras) + 1.5 * Math.min(LINHAS_ROLO, termFileiras)) : modoImp === "termica" ? termPageW / ((termica.h * Math.min(LINHAS_ROLO, termFileiras)) + 0) : pag.w / pag.h;
  // Largura base (= "ajustar"): cabe na área visível, pela largura e pela altura.
  const baseW = Math.max(120, ajuste === "largura" ? prevBox.w - 28 : Math.min(prevBox.w - 28, (prevBox.h - (tipoEtq === "composicao" && modoImp === "termica" ? 120 : 28)) * aspecto, modoImp === "termica" ? 240 + cols * 150 : 900));
  const larg = Math.round(baseW * zoom);
  const ajustar = (a: "pagina" | "largura") => { setAjuste(a); setZoom(1); prevRef.current?.scrollTo(0, 0); };
  const mudaZoom = (d: number) => setZoom((z) => Math.min(3, Math.max(0.3, Math.round((z + d) * 100) / 100)));

  const folhaPrev = (
    <div className="a4-folha et-folha" style={{ width: larg, padding: 0, position: "relative", aspectRatio: `${pag.w} / ${pag.h}` }}>
      {Array.from({ length: porPagina }, (_, k) => {
        const col = k % cfg.colunas, row = Math.floor(k / cfg.colunas);
        const x = cfg.margemEsq + col * (cfg.larguraEt + cfg.gapH);
        const y = cfg.margemTopo + row * (cfg.alturaEt + cfg.gapV);
        const style = { position: "absolute" as const, left: pct(x, pag.w) + "%", top: pct(y, pag.h) + "%", width: pct(cfg.larguraEt, pag.w) + "%", height: pct(cfg.alturaEt, pag.h) + "%", overflow: "hidden" };
        const idx = (pgAtual - 1) * porPagina + k;
        if (etqs.length && pgAtual === 1 && k < offset) return <div key={k} className="a4-et a4-et-skip" style={style}>usada</div>;
        const e = finalCells[idx];
        if (!e) return <div key={k} className="a4-et a4-et-empty" style={style}></div>;
        if (e.kit) {
          return (
            <div key={k} className="a4-et" style={{ ...style, gap: 0, justifyContent: "flex-start" }}>
              <div className="a4-mod" style={{ fontSize: fpt(1.3), lineHeight: 1.05 }}>{escrita(e.modelo)}</div>
              <div className="a4-lin" style={{ fontSize: fpt(1), lineHeight: 1.15 }}><b>{e.tamanho || "—"}</b></div>
              <div className="a4-lin" style={{ fontSize: fpt(1), lineHeight: 1.15 }}>Cor: <b>{escrita(e.cor) || "—"}</b>{e.composicao ? <span style={{ color: "#55555e" }}> · {e.composicao}</span> : ""}</div>
              <div className="a4-cli" style={{ fontSize: fpt(0.82), lineHeight: 1.15 }}>{e.cliente}</div>
            </div>
          );
        }
        return (
          <div key={k} className="a4-et" style={{ ...style, gap: 0, justifyContent: "flex-start" }}>
            <div className="a4-mod" style={{ fontSize: fpt(1.3), lineHeight: 1.05 }}>{escrita(modeloLinha(e.modelo))}</div>
            <div className="a4-lin" style={{ fontSize: fpt(1), lineHeight: 1.15 }}>Tam: <b>{e.tamanho || "—"}</b>{e.composicao ? <span style={{ color: "#55555e" }}> · {e.composicao}</span> : ""}</div>
            <div className="a4-lin" style={{ fontSize: fpt(1), lineHeight: 1.15 }}>Cor: <b>{escrita(e.cor) || "—"}</b></div>
            <div className="a4-cli" style={{ fontSize: fpt(0.82), lineHeight: 1.15 }}>{e.cliente}</div>
          </div>
        );
      })}
    </div>
  );

  // Térmica: fileiras do rolo (cada fileira = `cols` etiquetas no tamanho escolhido), como sai na impressora.
  const tfpt = (mult: number) => `${(cfg.fonte * mult * 0.3528 / termPageW * 100).toFixed(3)}cqw`;
  const fileirasVisiveis = Math.min(LINHAS_ROLO, termFileiras - (pgAtual - 1) * LINHAS_ROLO);
  const termicaPrev = (
    <div className="et-rolo" style={{ width: larg }}>
      {Array.from({ length: Math.max(1, fileirasVisiveis) }, (_, f) => (
        <div key={f} className="a4-folha et-fileira" style={{ width: "100%", padding: 0, position: "relative", aspectRatio: `${termPageW} / ${termica.h}` }}>
          {Array.from({ length: cols }, (_, c) => {
            const x = c * (termW2 + termGap);
            const style = { position: "absolute" as const, left: pct(x, termPageW) + "%", top: 0, width: pct(termW2, termPageW) + "%", height: "100%", overflow: "hidden" };
            const e = etqs[((pgAtual - 1) * LINHAS_ROLO + f) * cols + c];
            if (!e) return <div key={c} className="a4-et a4-et-empty" style={style}></div>;
            const comC = tipoEtq === "costura"; const compTxt = comC && e.composicao ? <span style={{ fontWeight: 400 }}> · {e.composicao}</span> : null; const verBarra = tipoEtq === "expedicao" && !String(e.pid || "").startsWith("pdf:");
            return (
              <div key={c} className="a4-et" style={{ ...style, gap: 0, justifyContent: "flex-start" }}>
                {verBarra && e.codigo ? <svg viewBox={`0 0 ${(termW2 * 3.7795).toFixed(1)} ${(termica.h * 3.7795).toFixed(1)}`} style={{ width: "100%", height: "100%", display: "block" }}><foreignObject x="0" y="0" width="100%" height="100%"><div dangerouslySetInnerHTML={{ __html: `<div style="padding:1.4mm 2.2mm;width:${termW2}mm;height:${termica.h}mm;box-sizing:border-box">${etqPecaHtml(e, termW2, termica.h)}</div>` }} /></foreignObject></svg> : null}
                {!(verBarra && e.codigo) && <>
                <div className="a4-mod" style={{ fontSize: tfpt(1.3), lineHeight: 1.05 }}>{e.kit ? escrita(e.modelo) : modeloLinha(e.modelo)}{e.caixa && e.ref ? <span style={{ float: "right", fontSize: tfpt(1), fontWeight: 700 }}>Ref: {e.ref}</span> : null}</div>
                {e.kit
                  ? <div className="a4-lin" style={{ fontSize: tfpt(1), lineHeight: 1.15, ...(e.caixa ? { whiteSpace: "normal" as const } : {}) }}><b>{e.tamanho || "—"}</b>{compTxt}</div>
                  : (() => { const d = descLinhaTermica(e.ref, e.tamanho); return <div className="a4-lin" style={{ fontSize: tfpt(1), lineHeight: 1.15 }}>{d.tipo ? <b>{d.texto || "—"}</b> : <>Tam: <b>{d.texto || "—"}</b></>}{compTxt}</div>; })()}
                <div className="a4-lin" style={{ fontSize: tfpt(1), lineHeight: 1.15 }}>Cor: <b>{escrita(e.cor) || "—"}</b></div>
                {e.cliente && !e.caixa ? <div className="a4-cli" style={{ marginTop: tfpt(1), fontSize: tfpt(0.95), fontWeight: 700, color: "#111", lineHeight: 1.15 }}>{e.cliente}</div> : null}
                {verBarra && (e.codigo || e.ref) ? <div className="prev-bc" dangerouslySetInnerHTML={{ __html: svgBarcode(e.codigo || e.ref || "", { height: 44, fontSize: 12, width: 2.6 }) }} /> : null}
                </>}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );

  // Prévia da composição: etiquetas na medida real, ampliadas, com a linha de dobra à vista.
  const exemplosComp = useMemo(() => { const base: { rotulo: string; e: DadosDoc }[] = []; const vistos = new Set<string>(); for (const e of etqs) { const k = `${e.modelo}|${e.tamanho}|${e.composicao}|${e.ref}`; if (vistos.has(k)) continue; vistos.add(k); base.push({ rotulo: `Selecionado: ${e.modelo} ${e.tamanho || ""}`.trim(), e: { composicao: e.composicao, modelo: e.modelo, tamanho: e.tamanho, ref: e.ref, cor: e.cor } }); if (base.length >= 8) break; } return [...base, { rotulo: "Exemplo: Alana 50x50", e: { composicao: "100% Poliéster", modelo: "Alana", tamanho: "50x50", ref: "1012", cor: "Cru" } }, { rotulo: "Exemplo: composição longa", e: { composicao: "60% Algodão 30% Poliéster 10% Acrílico", modelo: "Bali", tamanho: "50x50", ref: "2040", cor: "Areia" } }, { rotulo: "Exemplo: sem composição (bloqueia)", e: { composicao: null, modelo: "Teste", tamanho: "40x40", ref: "9999", cor: "Cru" } }]; }, [etqs]);
  const avisosModelo = useMemo(() => {
    if (tipoEtq !== "composicao") return [] as string[];
    const out = new Set<string>(); const visto = new Set<string>();
    for (const e of etqs) { const k = soDig(e.doc) + "|" + e.modelo + "|" + e.tamanho; if (visto.has(k)) continue; visto.add(k); const r = modeloPara({ doc: e.doc, modelo: e.modelo, tamanho: e.tamanho }); if (r.erro) out.add((e.cliente || e.modelo) + ": " + r.erro); else if (r.amb) out.add("Mais de um modelo serve para " + (e.cliente || "este pedido") + " (" + r.amb.join(", ") + "). Usando " + r.m?.nome + ". Vincule um só ao cliente para evitar dúvida."); }
    const semMed = [...new Set(etqs.filter((e) => !(e.tamanho || "").trim()).map((e) => (e.modelo || "") + (e.ref ? " (" + e.ref + ")" : "")))];
    if (semMed.length) out.add("Sem medida do produto no pedido nem no cadastro do Syntech (não imprime): " + semMed.join(", ") + ".");
    if (kitsSemReceita.length) out.add("Composição não cadastrada no Syntech, sem etiqueta de peça: " + kitsSemReceita.join(", ") + ".");
    return [...out].slice(0, 6);
  }, [etqs, modelos, modeloId, modeloAuto, tipoEtq, kitsSemReceita]); // eslint-disable-line react-hooks/exhaustive-deps
  const compPrev = docAtivo ? (
    <div className="et-comp-prev"><style>{CSS_DOC}</style>
      <div className="et-comp-aviso">Modelo: <b>{modeloAuto ? "automático (pelo cliente e produto)" : escrita(modeloAtivo?.nome)}</b>{avisosModelo.map((t, i) => <div key={i} className="et-comp-alerta">{t}</div>)}</div>
      <div className="et-comp-grade" dangerouslySetInnerHTML={{ __html: fileirasComp.slice((pgAtual - 1) * LINHAS_ROLO, pgAtual * LINHAS_ROLO).map((f) => {
        const { pw, ph } = dimsDoc(f.doc); const nc = colunasDe(f.doc), pageW = nc * pw + (nc - 1) * GAP_COMP; const z = Math.max(0.2, (larg - 30) / (pageW * 3.7795));
        const linha = f.es.map((x, cI) => '<div style="position:absolute;top:0;left:' + cI * (pw + GAP_COMP) + 'mm;width:' + pw + 'mm;height:' + ph + 'mm">' + htmlDoc(f.doc, dadosDe(x.e)) + "</div>").join("");
        return ampliarDoc('<div style="position:relative;width:' + pageW + "mm;height:" + ph + 'mm;background:#dfe3e8">' + linha + "</div>", { pw: pageW, ph }, z);
      }).join("") }} />
      <div className="et-comp-mais">{etqs.length} etiqueta{etqs.length > 1 ? "s" : ""} em {fileirasComp.length} fileira{fileirasComp.length > 1 ? "s" : ""} de {cols} (cada página da prévia = uma fileira = uma página impressa; fileira {pgAtual}). Tamanho real: {compW} × {compH} mm por fileira.</div>
    </div>
  ) : null;

  const Ic = ({ d, s = 15 }: { d: string; s?: number }) => (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">{d.split("|").map((p, i) => <path key={i} d={p} />)}</svg>
  );
  const ICON = {
    printer: "M6 9V3h12v6|M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2|M6 14h12v7H6z",
    lupa: "M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14z|M20 20l-4-4",
    x: "M18 6 6 18|M6 6l12 12", plus: "M12 5v14|M5 12h14", minus: "M5 12h14",
    left: "M15 6l-6 6 6 6", right: "M9 6l6 6-6 6",
    fit: "M4 9V4h5|M20 9V4h-5|M4 15v5h5|M20 15v5h-5",
    max: "M8 3H5a2 2 0 0 0-2 2v3|M16 3h3a2 2 0 0 1 2 2v3|M8 21H5a2 2 0 0 1-2-2v-3|M16 21h3a2 2 0 0 0 2-2v-3",
    file: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z|M14 2v6h6",
    gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z|M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  };
  const nPedidos = ordemPedidos.length;
  // Quantas etiquetas saem de cada pedido: o marcado conta o que vai imprimir; os outros, a conta padrão com as opções de kit atuais.
  const etqsMarcado: Record<string, number> = {};
  for (const e of etqs) etqsMarcado[e.pid || ""] = (etqsMarcado[e.pid || ""] || 0) + 1;
  const etqsPadrao: Record<string, number> = {};
  for (const r of rowsTodos || []) {
    if (r.kit && !incluirKits && !ehOT(r.ref)) continue;
    const q = Math.max(0, Math.trunc(r.qtd));
    etqsPadrao[r.pedido_id] = (etqsPadrao[r.pedido_id] || 0) + (r.kit && !kitInteiro ? q * kitPecas(r.modelo, r.tamanho, r.ref).length : q);
  }
  const etqsDe = (id: string): number | string => (sel.includes(id) && rowsDb.some((r) => r.pedido_id === id)) ? (etqsMarcado[id] || 0) : rowsTodos ? (etqsPadrao[id] || 0) : "…";
  const pecasPdf = (id: string) => rowsPdf.filter((r) => r.pedido_id === id).reduce((s, r) => s + Math.max(0, Math.trunc(r.qtd)), 0);
  const pecasDe = (p: Pedido) => Number((p as Pedido & { pecas?: number }).pecas || 0);
  const nSel = sel.length + pdfsAbertos.length;
  const totalPecas = pedidos.filter((p) => sel.includes(p.id)).reduce((s, p) => s + pecasDe(p), 0) + pdfsAbertos.reduce((s, p) => s + pecasPdf(p.id), 0);
  const docsSel = Array.from(new Set(rows.filter((r) => sel.includes(r.pedido_id) || r.pedido_id.startsWith("pdf:")).map((r) => soDig(r.doc)).filter(Boolean)));
  const sugestaoMarca = docsSel.length === 1 ? marcas.find((m) => !m.padrao && soDig(m.cliente_doc) === docsSel[0]) : undefined;
  const temEtq = etqs.length > 0;
  const qtdFolhas = !temEtq ? 0 : modoImp === "termica" ? termFileiras : paginas;

  return (
    <div className="quadro-page tec-nova">
      <div className="tnv tnv-app et-app">
        <div className="tnv-faixa">
          <span className="tnv-fic"><Ic d={ICON.printer} s={20} /></span>
          <h1>Impressão de etiquetas</h1>
          <span className="tnv-fsp" />
        </div>

        <div className="et-main">
          {/* ───────── Configurações ───────── */}
          <section className="et-pan">
            <h2 className="et-pan-h">Configurações</h2>
            <div className="et-pan-b">
              <div className="et-sec">
                <div className="et-lbl">Tipo de impressão</div>
                <div className="et-seg" role="group" aria-label="Tipo de impressão">
                  <button className={modoImp === "folha" ? "on" : ""} aria-pressed={modoImp === "folha"} onClick={() => setModoImp("folha")}>Folha</button>
                  <button className={modoImp === "termica" ? "on" : ""} aria-pressed={modoImp === "termica"} onClick={() => setModoImp("termica")}>Térmica (rolo)</button>
                </div>
              </div>

              {modoImp === "termica" ? (
                <>
                  <div className="et-sec">
                    <div className="et-lbl">Tipo de etiqueta</div>
                    <div className="et-seg" role="group" aria-label="Tipo de etiqueta">
                      <button className={tipoEtq === "expedicao" ? "on" : ""} aria-pressed={tipoEtq === "expedicao"} onClick={() => setTipoEtq("expedicao")} title="Com código de barras (só pedido do Syntech)">Expedição</button>
                      <button className={tipoEtq === "costura" ? "on" : ""} aria-pressed={tipoEtq === "costura"} onClick={() => setTipoEtq("costura")} title="Com composição, sem código de barras">Costura</button>
                      <button className={tipoEtq === "composicao" ? "on" : ""} aria-pressed={tipoEtq === "composicao"} onClick={() => setTipoEtq("composicao")} title="Etiqueta dobrada para costurar na peça: marca, composição e símbolos de cuidado">Composição</button>
                    </div>
                  </div>
                  {tipoEtq === "composicao" && docAtivo ? (
                    <div className="et-sec et-campos">
                      <div className="ds-field"><label>Modelo de etiqueta</label>
                        <select value={modeloAuto ? "_auto" : modeloId} onChange={(e) => { if (e.target.value === "_auto") setModeloAuto(true); else { setModeloAuto(false); setModeloId(e.target.value); } }}><option value="_auto">Automático (pelo cliente e produto)</option>{modelos.map((m) => <option key={m.id} value={m.id}>{m.nome}{m.padrao ? " (padrão)" : ""}{m.cliente_doc ? " · de cliente" : ""}</option>)}</select>
                      </div>
                      <div className="et-g2">
                        <div className="ds-field"><label>Resolução</label><select value={dpiImp ?? 0} onChange={(e) => setDpiImp(Number(e.target.value) || null)}><option value={0}>Do modelo ({(modelos.find((x) => x.id === modeloId) || docAtivo && { doc: docAtivo })?.doc?.dpi ?? 300} dpi)</option><option value={203}>203 dpi</option><option value={300}>300 dpi</option><option value={600}>600 dpi</option></select></div>
                        <div className="ds-field"><label>Cópias de cada</label><input type="number" min={1} max={99} value={copias} onChange={(e) => setCopias(Math.max(1, Math.min(99, Math.trunc(Number(e.target.value)) || 1)))} /></div>
                      </div>
                      <div className="ds-field"><label>Imprimir em lotes de (0 = tudo de uma vez)</label><input type="number" min={0} value={lote} onChange={(e) => setLote(Math.max(0, Math.trunc(Number(e.target.value)) || 0))} /></div>
                      <div className="ds-field" title="Se a impressão sair fora do centro: aumente para ir à direita, diminua para ir à esquerda. Fica salvo neste computador."><label>Ajuste para a direita (mm)</label><input type="number" min={-10} max={10} step={0.5} value={ajusteComp} onChange={(e) => mudarAjuste(Number(e.target.value))} /></div>
                      <div className="et-info">{(docInfo || docAtivo).w} × {(docInfo || docAtivo).l} mm{(docInfo || docAtivo).dobra.on ? ", dobrada" : ""}, {colunasDe(docInfo || docAtivo)} coluna{colunasDe(docInfo || docAtivo) > 1 ? "s" : ""}, {dpiEf} dpi</div>
                      <div className="ds-field"><label>Marca</label>
                        <select value={marcaSel} onChange={(e) => { setMarcaSel(e.target.value); setLimiarSel(null); }}>{marcas.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}</select>
                      </div>
                      <label className="et-chk"><input type="checkbox" checked={marcaPorCliente} onChange={(e) => setMarcaPorCliente(e.target.checked)} /> Usar a marca de cada cliente quando houver</label>
                      {sugestaoMarca && <div className="et-info">Marca do cliente: <b>{sugestaoMarca.nome}</b>{sugestaoMarca.id !== marcaSel ? <> — <button className="ds-btn ds-sm ds-sec" onClick={() => setMarcaSel(sugestaoMarca.id)}>Usar</button></> : " (já escolhida)"}. Confira na prévia.</div>}
                      <div className="ds-field"><label>Corte do preto e branco do logo: <b>{limiarSel ?? (marcas.find((m) => m.id === marcaSel)?.limiar ?? 140)}</b></label>
                        <input type="range" min={30} max={250} value={limiarSel ?? (marcas.find((m) => m.id === marcaSel)?.limiar ?? 140)} onChange={(e) => setLimiarSel(Number(e.target.value))} />
                      </div>
                      {admin && <button className="ds-btn ds-sec et-cfgbtn" onClick={() => setEditorAberto(true)}>Editor de etiquetas de composição</button>}
                    </div>
                  ) : null}
                  {tipoEtq !== "composicao" && <div className="et-sec et-campos">
                    <div className="ds-field"><label>Tamanho da etiqueta</label>
                      <select value={`${termica.w}x${termica.h}`} onChange={(e) => { const [w, h] = e.target.value.split("x").map(Number); setTermica((t) => ({ ...t, w, h })); }}>
                        {TERMICA_TAMANHOS.map((t) => <option key={`${t.w}x${t.h}`} value={`${t.w}x${t.h}`}>{t.w} × {t.h} mm</option>)}
                      </select>
                    </div>
                    <div className="ds-field"><label>Quantidade de colunas</label>
                      <select value={String(termica.cols)} onChange={(e) => setTermica((t) => ({ ...t, cols: Math.max(1, Math.min(3, Number(e.target.value) || 1)) }))}>
                        <option value="1">1 coluna</option><option value="2">2 colunas</option><option value="3">3 colunas</option>
                      </select>
                    </div>
                  </div>}
                </>
              ) : (
                <div className="et-sec et-campos">
                  <div className="ds-field"><label>Modelo de etiqueta</label>
                    <select value="" onChange={(e) => { if (e.target.value) aplicarPreset(e.target.value); e.currentTarget.value = ""; }}>
                      <option value="">— escolher um modelo salvo —</option>
                      {todosPresets.map((p) => <option key={p.nome} value={p.nome}>{escrita(p.nome)}</option>)}
                    </select>
                  </div>
                  <div className="et-info">Em uso: <b>{cfg.colunas} colunas × {cfg.linhas} linhas</b> ({porPagina} por folha), {cfg.pagina === "carta" ? "Carta" : "A4"}, etiqueta de {String(cfg.larguraEt).replace(".", ",")} × {String(cfg.alturaEt).replace(".", ",")} mm.</div>
                  <div className="ds-field" title="Para reaproveitar uma folha que já tem etiquetas coladas: conte os espaços já usados (esquerda→direita, cima→baixo) e comece na próxima.">
                    <label>Começar na etiqueta nº</label>
                    <input type="number" min={1} max={porPagina} step={1} value={String(inicio)} onChange={(e) => setInicio(Math.max(1, Math.min(porPagina, Math.trunc(Number(e.target.value) || 1))))} />
                  </div>
                </div>
              )}

              {(temKits || qtdKitsOT > 0) && (
                <div className="et-sec">
                  <div className="et-lbl">Kits</div>
                  {temKits && (
                    <label className="et-ck" title="Por padrão os kits ficam de fora. Marque para gerar as etiquetas do kit: 1 da peseira/manta + 2 das almofadas.">
                      <input type="checkbox" checked={incluirKits} onChange={(e) => setIncluirKits(e.target.checked)} /> Incluir kits ({qtdKits} → {qtdKits * 3} etiquetas)
                    </label>
                  )}
                  <label className="et-ck" title="Gera 1 etiqueta do KIT inteiro (com o código de barras do kit, pra guardar/achar no estoque), em vez das etiquetas das peças.">
                    <input type="checkbox" checked={kitInteiro} onChange={(e) => setKitInteiro(e.target.checked)} /> 1 etiqueta por kit (kit inteiro)
                  </label>
                  {tipoEtq !== "composicao" && kitsSemReceita.length > 0 && <div className="et-info" role="alert">Composição não cadastrada no Syntech, sem etiqueta de peça: <b>{kitsSemReceita.join(", ")}</b>.</div>}
                  {qtdKitsOT > 0 && <div className="et-info" title="Kits com código OT são desmembrados automaticamente (peseira/manta + almofadas).">OT: {qtdKitsOT} kit(s) → {qtdKitsOT * 3} etiquetas (automático)</div>}
                </div>
              )}

              {temEtq && (
                <div className="et-sec">
                  <div className="et-info">
                    {modoImp === "folha" ? (<>{offset > 0 && <>Pulando {offset} espaço(s) na 1ª folha. </>}{sobra > 0 ? <>Sobram <b>{sobra}</b> espaço(s) na última folha.</> : <>Folha(s) cheia(s), sem sobra.</>}</>)
                      : <>Rolo: <b>{termFileiras}</b> fileira(s) de {cols} etiqueta(s).</>}
                  </div>
                </div>
              )}
            </div>
            {admin && (
              <div className="et-pan-a">
                <button className="ds-btn ds-out et-cfgbtn" onClick={() => setCfgAberta(true)} title="Só administrador"><Ic d={ICON.gear} s={15} />Configurar etiquetas</button>
              </div>
            )}
          </section>

          {/* ───────── Pedidos ───────── */}
          <section className="et-pan">
            <div className="et-pan-h">
              <div className="et-abas" role="tablist">
                <button role="tab" aria-selected={abaMeio === "pedidos" || !rows.length} className={abaMeio === "pedidos" || !rows.length ? "on" : ""} onClick={() => setAbaMeio("pedidos")}>Selecionar pedidos</button>
                <button role="tab" aria-selected={abaMeio === "itens" && rows.length > 0} className={abaMeio === "itens" && rows.length > 0 ? "on" : ""} disabled={!rows.length} onClick={() => setAbaMeio("itens")} title="Desmarcar itens ou mudar quantidades (reimpressão)">Conferir itens</button>
              </div>
            </div>
            {abaMeio === "pedidos" || !rows.length ? (
              <>
                <div className="et-pan-f">
                  <div className="ds-search">
                    <Ic d={ICON.lupa} s={16} />
                    <input value={buscaPed} placeholder="Nº do pedido ou nome do cliente" aria-label="Pesquisar pedido por número ou cliente"
                      onChange={(e) => setBuscaPed(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Escape") setBuscaPed(""); if (e.key === "Enter" && buscaPed.trim() && achados.length === 1) alternar(achados[0].id); }} />
                  </div>
                  <div className="et-pan-l">
                    <button className="ds-btn ds-sm ds-sec" aria-expanded={listaAberta} onClick={() => { if (listaAberta) setBuscaPed(""); setListaAberta((v) => !v); }}>{listaAberta ? "Ocultar lista" : "Mostrar lista"}</button>
                    {(listaAberta || procurando) && <label className="et-ck"><input type="checkbox" checked={todosMarcados} disabled={!achados.length} onChange={marcarAchados} /> Selecionar todos{procurando ? " da busca" : ""}</label>}
                    <span className="sp" />
                    <label className="ds-btn ds-sm ds-out et-pdfbtn" title="Para testar sem pedido salvo: abra um PDF de pedido do sistema.">
                      <Ic d={ICON.file} s={14} />{importando ? "Lendo…" : "Abrir PDF de pedido"}
                      <input type="file" accept="application/pdf,.pdf" style={{ display: "none" }} disabled={importando}
                        onChange={(e) => { const f = e.target.files?.[0]; if (f) abrirPdf(f); e.currentTarget.value = ""; }} />
                    </label>
                  </div>
                </div>
                <div className="et-pan-b et-tab">
                  {(visiveis.length > 0 || pdfsAbertos.length > 0) && <table className="ds-rt et-peds">
                    <thead><tr><th className="c" aria-label="Marcar" /><th>Pedido</th><th>Cliente</th><th className="n">Peças</th><th className="n" title="Quantidade de etiquetas">Etiq.</th></tr></thead>
                    <tbody>
                      {pdfsAbertos.map((pf) => (
                        <tr key={pf.id} className="on" onClick={() => tirarPdf(pf.id)} title="Desmarcar tira o PDF da lista">
                          <td className="c"><input type="checkbox" checked readOnly aria-label={"Tirar " + pf.nome} /></td>
                          <td className="b">PDF</td><td>{pf.nome}</td><td className="n">{pecasPdf(pf.id)}</td><td className="n">{etqsMarcado[pf.id] || 0}</td>
                        </tr>
                      ))}
                      {visiveis.map((p) => { const on = sel.includes(p.id); return (
                        <tr key={p.id} className={on ? "on" : ""} onClick={() => alternar(p.id)}>
                          <td className="c"><input type="checkbox" checked={on} onClick={(e) => e.stopPropagation()} onChange={() => alternar(p.id)} aria-label={"Marcar pedido " + label(p)} /></td>
                          <td className="b">{p.numero_erp || p.codigo_pai || p.id.slice(0, 6)}</td>
                          <td>{p.cliente_nome}</td>
                          <td className="n">{pecasDe(p)}</td>
                          <td className="n">{etqsDe(p.id)}</td>
                        </tr>
                      ); })}
                    </tbody>
                  </table>}
                  {(listaAberta || procurando) && !achados.length && <p className="et-vazio-l">{procurando ? "Nenhum pedido encontrado. " : "Nenhum pedido para listar. "}O pedido só aparece aqui depois de ir para produção.</p>}
                  {!listaAberta && !procurando && !visiveis.length && !pdfsAbertos.length && <p className="et-vazio-l">Pesquise pelo número ou cliente, ou clique em <b>Mostrar lista</b>.</p>}
                </div>
                <div className="et-pan-n">Pronta entrega também sai: cada peça do kit ganha a sua etiqueta.</div>
              </>
            ) : (
              <>
                <div className="et-pan-f">
                  <div className="et-pan-l">
                    <button className="ds-btn ds-sm ds-sec" onClick={() => marcarTodas(true)}>Marcar todas</button>
                    <button className="ds-btn ds-sm ds-sec" onClick={() => marcarTodas(false)}>Desmarcar</button>
                  </div>
                  <div className="et-hint">Desmarque o que não quer e ajuste a quantidade para reimprimir só algumas.</div>
                </div>
                <div className="et-pan-b et-tab">
                  <table className="ds-rt et-itens">
                    <thead><tr><th className="c" aria-label="Imprimir" /><th>Modelo</th><th>Tamanho</th><th>Cor</th><th className="n">Qtd</th></tr></thead>
                    <tbody>
                      {ordemPedidos.map((pid) => {
                        const idxs = rows.map((r, i) => ({ r, i })).filter((x) => x.r.pedido_id === pid);
                        if (!idxs.length) return null;
                        const ped = pedidos.find((p) => p.id === pid);
                        return (
                          <Fragment key={pid}>
                            <tr className="et-ped"><td colSpan={5}>
                              <div className="et-ped-h">
                                <span>Pedido {ped ? label(ped) : idxs[0].r.pedido || pid.slice(0, 6)}</span>
                                <button className="ds-btn ds-sm ds-sec" onClick={() => imprimirPedido(pid)}>Imprimir deste pedido</button>
                              </div>
                            </td></tr>
                            {idxs.map(({ r, i }) => {
                              const ln = linhas[i] ?? { qtd: Math.trunc(r.qtd), incluir: true };
                              const foraKit = r.kit && !incluirKits && !ehOT(r.ref); // kit que não vai imprimir (OT sempre entra)
                              return (
                                <tr key={i} style={{ opacity: (ln.incluir && !foraKit) ? 1 : 0.45 }} title={foraKit ? "Kit não incluído — marque “Incluir kits”" : undefined}>
                                  <td className="c"><input type="checkbox" checked={ln.incluir} onChange={(e) => setLinha(i, { incluir: e.target.checked })} /></td>
                                  <td>{r.kit ? <>{escrita(kitInfo(r.modelo, r.tamanho).nome)} <span className="et-kit">KIT</span></> : escrita(r.modelo)}</td>
                                  <td>{r.kit ? kitInfo(r.modelo, r.tamanho).comp : (r.tamanho || "—")}</td>
                                  <td>{escrita(r.cor) || "—"}</td>
                                  <td className="n"><input type="number" min={0} className="n" value={String(ln.qtd)} onChange={(e) => setLinha(i, { qtd: Math.max(0, Math.trunc(Number(e.target.value) || 0)) })} /></td>
                                </tr>
                              );
                            })}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>

          {/* ───────── Prévia ───────── */}
          <section className={"et-pan et-prev" + (prevMax ? " max" : "")}>
            <div className="et-pan-h">
              <h2>Prévia de impressão</h2>
              <span className="et-prev-t">{modoImp === "termica" ? (tipoEtq === "composicao" && docAtivo ? `Composição ${(docInfo || docAtivo).w} × ${(docInfo || docAtivo).l} mm, ${cols} coluna${cols > 1 ? "s" : ""}` : `Térmica ${termica.w} × ${termica.h} mm, ${cols} coluna${cols > 1 ? "s" : ""}`) : `Folha ${cfg.pagina === "carta" ? "Carta" : "A4"}`}</span>
            </div>
            <div className="et-prev-bar">
              <div className="et-ctl">
                <button className="tnv-ibtn" title="Página anterior" disabled={!temEtq || pgAtual <= 1} onClick={() => setPgPrev(pgAtual - 1)}><Ic d={ICON.left} /></button>
                <span className="et-pg">Página <input type="number" min={1} max={totalPgPrev} disabled={!temEtq} value={temEtq ? pgAtual : 0} onChange={(e) => setPgPrev(Math.max(1, Math.min(totalPgPrev, Math.trunc(Number(e.target.value) || 1))))} /> de <b>{temEtq ? totalPgPrev : 0}</b></span>
                <button className="tnv-ibtn" title="Próxima página" disabled={!temEtq || pgAtual >= totalPgPrev} onClick={() => setPgPrev(pgAtual + 1)}><Ic d={ICON.right} /></button>
              </div>
              <div className="et-ctl">
                <button className="tnv-ibtn" title="Diminuir zoom" disabled={!temEtq} onClick={() => mudaZoom(-0.1)}><Ic d={ICON.minus} /></button>
                <span className="et-zoom">{Math.round(zoom * 100)}%</span>
                <button className="tnv-ibtn" title="Aumentar zoom" disabled={!temEtq} onClick={() => mudaZoom(0.1)}><Ic d={ICON.plus} /></button>
              </div>
              <div className="et-ctl">
                <button className={"ds-btn ds-sm ds-sec" + (ajuste === "largura" && zoom === 1 ? " on" : "")} disabled={!temEtq} onClick={() => ajustar("largura")}>Ajustar à largura</button>
                <button className={"ds-btn ds-sm ds-sec" + (ajuste === "pagina" && zoom === 1 ? " on" : "")} disabled={!temEtq} onClick={() => ajustar("pagina")}>Ajustar à página</button>
                <button className={"ds-btn ds-sm ds-sec" + (prevMax ? " on" : "")} disabled={!temEtq && !prevMax} onClick={() => setPrevMax((v) => !v)}><Ic d={ICON.max} s={13} />{prevMax ? "Sair da tela cheia" : "Tela cheia"}</button>
              </div>
            </div>
            <div className="et-prev-area" ref={prevRef}>
              {temEtq && !esperandoCodigos ? (modoImp === "termica" ? (tipoEtq === "composicao" ? compPrev : termicaPrev) : folhaPrev) : (
                <div className="et-vazio">
                  <Ic d={ICON.printer} s={34} />
                  <b>{esperandoCodigos ? (falhaCodigos ? "Não consegui buscar os códigos das peças. Atualize a tela." : "Carregando os códigos das peças…") : carregando || importando ? "Carregando…" : nPedidos === 0 ? "Selecione os pedidos" : "Nenhuma etiqueta para imprimir"}</b>
                  {!(carregando || importando || esperandoCodigos) && <span>{nPedidos === 0 ? "Pesquise e marque um ou mais pedidos para ver as etiquetas aqui." : "Confira os itens marcados, as quantidades e a opção de incluir kits."}</span>}
                </div>
              )}
            </div>
            <div className="et-pan-n">O zoom muda só a visualização. A impressão sai nas medidas reais, em milímetros.</div>
          </section>
        </div>

        {/* ───────── rodapé fixo ───────── */}
        <div className="tnv-foot et-foot">
          <span><b>{nSel}</b> {nSel === 1 ? "pedido selecionado" : "pedidos selecionados"}</span>
          <span>Peças: <b className="tnv-num">{totalPecas}</b></span>
          <span>Etiquetas: <b className="tnv-num">{etqs.length}</b></span>
          <span>{modoImp === "termica" ? "Fileiras" : "Páginas"}: <b className="tnv-num">{qtdFolhas}</b></span>
          {kitsNoEstoque > 0 && <span className="et-semcomp" title="A etiqueta das peças só imprime depois de o kit ser separado (saída do estoque).">Kits ainda no estoque, sem etiqueta: <b className="tnv-num">{kitsNoEstoque}</b></span>}
          {semComp > 0 && <span className="et-semcomp" title="Sem composição no Syntech nem no cadastro: sai sem o fio.">Sem composição: <b className="tnv-num">{semComp}</b></span>}
          <span className="sp" />
          <button className="ds-btn ds-sec" disabled={!nSel} onClick={limparSelecao}>Limpar seleção</button>
          <button className="ds-btn ds-out" disabled={!temEtq || carregando || esperandoCodigos} onClick={imprimirTeste} title={modoImp === "termica" ? "Imprime só a primeira fileira" : "Imprime só a primeira linha de etiquetas"}>Imprimir teste</button>
          <button className="ds-btn ds-pri" disabled={!temEtq || carregando || esperandoCodigos} onClick={imprimir}><Ic d={ICON.printer} s={15} />Imprimir etiquetas</button>
        </div>
      </div>

      {/* Janela: Configurar etiquetas (só administrador). Salva automático; medidas em mm. */}
      {admin && cfgAberta && (
        <div className="ds-dlg-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) setCfgAberta(false); }}>
          <div className="ds-pw et-cfgwin" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="ds-pw-t"><span className="ds-pw-tt">Configurar etiquetas</span><button className="ds-pw-x" title="fechar" onClick={() => setCfgAberta(false)}><Ic d={ICON.x} s={14} /></button></div>
            <div className="ds-pw-sub">Só administrador · medidas em milímetros · as alterações são salvas automaticamente.</div>
            <div className="ds-pw-b et-cfgb">
              <div className="et-grp"><div className="et-grp-t">Modelo e folha</div>
                <div className="et-grid3">
                  <div className="ds-field" style={{ gridColumn: "span 3" }}><label>Modelo de etiqueta</label>
                    <select value="" onChange={(e) => { if (e.target.value) aplicarPreset(e.target.value); e.currentTarget.value = ""; }}>
                      <option value="">— escolher um modelo salvo —</option>
                      {todosPresets.map((p) => <option key={p.nome} value={p.nome}>{escrita(p.nome)}</option>)}
                    </select>
                  </div>
                  <div className="ds-field" style={{ gridColumn: "span 2" }}><label>Tamanho da folha</label>
                    <select value={cfg.pagina} onChange={(e) => setCfg((c) => ({ ...c, pagina: e.target.value as Pagina }))}>
                      {(Object.keys(PAG) as Pagina[]).map((k) => <option key={k} value={k}>{PAG[k].nome}</option>)}
                    </select>
                  </div>
                  <div className="ds-field"><label>Composição padrão</label>
                    <input type="text" value={composicaoPadrao} placeholder="Em branco" title="Só vale para item sem composição no Syntech nem no cadastro." onChange={(e) => setComposicaoPadrao(e.target.value)} />
                  </div>
                </div>
                <div className="et-btns">
                  <button className="ds-btn ds-sm ds-out" onClick={() => { setNovoNome(""); setModalSalvar(true); }}>Salvar modelo</button>
                  {presets.length > 0 && (
                    <select className="et-delsel" value="" onChange={(e) => { if (e.target.value) excluirPreset(e.target.value); e.currentTarget.value = ""; }}>
                      <option value="">Excluir modelo…</option>
                      {presets.map((p) => <option key={p.nome} value={p.nome}>{escrita(p.nome)}</option>)}
                    </select>
                  )}
                </div>
              </div>
              <div className="et-grp"><div className="et-grp-t">Grade e etiqueta</div>
                <div className="et-grid3">
                  {CAMPOS.filter((c) => ["colunas", "linhas", "larguraEt", "alturaEt"].includes(c.k as string)).map((c) => (
                    <div key={c.k} className="ds-field"><label>{c.label}</label><input type="number" min={0} step={c.step ?? "any"} value={String(cfg[c.k])} onChange={(e) => setC(c.k, e.target.value)} /></div>
                  ))}
                </div>
              </div>
              <div className="et-grp"><div className="et-grp-t">Margens e espaçamento</div>
                <div className="et-grid3">
                  {CAMPOS.filter((c) => ["margemEsq", "margemTopo", "gapH", "gapV"].includes(c.k as string)).map((c) => (
                    <div key={c.k} className="ds-field"><label>{c.label}</label><input type="number" min={0} step={c.step ?? "any"} value={String(cfg[c.k])} onChange={(e) => setC(c.k, e.target.value)} /></div>
                  ))}
                </div>
              </div>
              <div className="et-grp"><div className="et-grp-t">Texto</div>
                <div className="et-grid3">
                  {CAMPOS.filter((c) => c.k === "fonte").map((c) => (
                    <div key={c.k} className="ds-field"><label>{c.label}</label><input type="number" min={0} step={c.step ?? "any"} value={String(cfg[c.k])} onChange={(e) => setC(c.k, e.target.value)} /></div>
                  ))}
                </div>
              </div>
              <div className="et-grp"><div className="et-grp-t">Impressora térmica (rolo)</div>
                <div className="et-grid3">
                  <div className="ds-field"><label>Tamanho da etiqueta</label>
                    <select value={`${termica.w}x${termica.h}`} onChange={(e) => { const [w, h] = e.target.value.split("x").map(Number); setTermica((t) => ({ ...t, w, h })); }}>
                      {TERMICA_TAMANHOS.map((t) => <option key={`${t.w}x${t.h}`} value={`${t.w}x${t.h}`}>{t.w} × {t.h} mm</option>)}
                    </select>
                  </div>
                  <div className="ds-field"><label>Colunas no rolo</label>
                    <select value={String(termica.cols)} onChange={(e) => setTermica((t) => ({ ...t, cols: Math.max(1, Math.min(3, Number(e.target.value) || 1)) }))}>
                      <option value="1">1 coluna</option><option value="2">2 colunas</option><option value="3">3 colunas</option>
                    </select>
                  </div>
                  <div className="ds-field"><label>Tipo de etiqueta</label>
                    <select value={tipoEtq} onChange={(e) => setTipoEtq(e.target.value as "expedicao" | "costura" | "composicao")}>
                      <option value="expedicao">Expedição (com código de barras)</option>
                      <option value="costura">Costura (com composição)</option>
                      <option value="composicao">Composição (costurar na peça)</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>
            <div className="ds-df"><button className="ds-btn ds-pri" onClick={() => setCfgAberta(false)}>Concluir</button></div>
          </div>
        </div>
      )}

      {/* Editor visual da etiqueta de composição (carregado só quando abre) */}
      {admin && editorAberto && modelos.length > 0 && (
        <div className="ds-dlg-bg">
          <div className="ds-pw ev-win" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="ds-pw-t"><span className="ds-pw-tt">Editor de etiquetas de composição</span></div>
            <Suspense fallback={<div className="ds-pw-b">Carregando o editor…</div>}>
              <EditorEtiquetas modelos={modelos} modeloId={modeloId} setModeloId={setModeloId} recarregar={carregarModelos} recarregarMarcas={carregarMarcas} marcas={marcas} logoDe={(m) => logoDe(m)} marcaNome={marcas.find((m) => m.id === marcaSel)?.nome || "Big Tricot"} exemplos={exemplosComp} admin={admin}
                onTeste={(doc, e) => imprimirComposicao([{ cliente: "", modelo: e.modelo, tamanho: e.tamanho, cor: e.cor || null, composicao: e.composicao, ref: e.ref || null }], doc)} onFechar={() => setEditorAberto(false)} />
            </Suspense>
          </div>
        </div>
      )}

      {/* Janela: salvar modelo (novo ou por cima de um existente) */}
      {modalSalvar && (
        <div className="ds-dlg-bg" style={{ zIndex: 140 }} onMouseDown={(e) => { if (e.target === e.currentTarget) setModalSalvar(false); }}>
          <div className="ds-pw" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="ds-pw-t"><span className="ds-pw-tt">Salvar modelo de etiqueta</span><button className="ds-pw-x" title="fechar" onClick={() => setModalSalvar(false)}><Ic d={ICON.x} s={14} /></button></div>
            <div className="ds-pw-b">
              <div className="ds-field">
                <label>Novo modelo (dê um nome)</label>
                <div style={{ display: "flex", gap: 8 }}>
                  <input value={novoNome} onChange={(e) => setNovoNome(e.target.value)} placeholder="ex.: minha etiqueta A4251" style={{ flex: 1 }} autoFocus onKeyDown={(e) => { if (e.key === "Enter") gravarPreset(novoNome); }} />
                  <button className="ds-btn ds-pri" disabled={!novoNome.trim()} onClick={() => gravarPreset(novoNome)}>Salvar novo</button>
                </div>
              </div>
              {presets.length > 0 && (
                <>
                  <p style={{ fontSize: 13, color: "var(--ds-muted)", margin: "14px 0 6px" }}>Ou clique em um modelo salvo para <b>salvar por cima</b>:</p>
                  <div className="et-presets">
                    {presets.map((p) => (
                      <div key={p.nome} className="et-preset" onClick={() => salvarPorCima(p.nome)}>
                        <span>{escrita(p.nome)}</span>
                        <button className="ds-btn ds-sm ds-sec" onClick={(e) => { e.stopPropagation(); salvarPorCima(p.nome); }}>Salvar aqui</button>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
            <div className="ds-df"><button className="ds-btn ds-sec" onClick={() => setModalSalvar(false)}>Cancelar</button></div>
          </div>
        </div>
      )}
    </div>
  );
}
