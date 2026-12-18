// Etiqueta de composição — documento estruturado (elementos em mm) e o RENDERIZADOR ÚNICO usado pela prévia, pelo editor e pela impressão.
// Escolha técnica: implementação própria em DOM/SVG (sem Konva/Fabric): nada de biblioteca nova no pacote, saída em HTML com medidas reais em mm
// (a impressão é o mesmo HTML da prévia, só que sem zoom) e sem nenhum redimensionamento automático.
import { cnpjBonito, GRUPOS_ORDEM, svgSimbolo, type ModeloComp } from "./etiquetaComposicao";
import { svgBarcode } from "./barcode";
import { codigoVisivel } from "../../src/identificacao";
import qrcode from "qrcode-generator";

export type Fonte = "condensada" | "normal" | "serifa";
export type Elem = {
  id: string; tipo: "texto" | "logo" | "simbolos" | "simbolo" | "linha" | "forma" | "barras" | "qr";
  x: number; y: number; w: number; h: number; rot: number; trava?: boolean; oculto?: boolean; flipH?: boolean; flipV?: boolean; grupo?: string;
  // texto (aceita campos automáticos entre chaves: {composicao} {tamanho} {produto} {ref} {cor} {razao} {cnpj} {marca})
  texto?: string; fonte?: Fonte; tam?: number; neg?: boolean; ital?: boolean; sub?: boolean; align?: "e" | "c" | "d"; vert?: "t" | "m" | "b"; esp?: number; alt?: number; caixa?: "alta" | "baixa" | "normal";
  // logo: "auto" = a marca escolhida em quem imprime (ou a do cliente do pedido)
  marca?: string;
  // símbolos de conservação (NM ISO 3758): grupo -> opção
  simb?: Record<string, string>;
  // símbolo avulso (biblioteca): grupo + opção
  sgrupo?: string; sopcao?: string;
  // forma geométrica
  forma?: "ret" | "elipse"; borda?: number; cheio?: boolean;
  // código de barras (Code 128) e QR Code: o dado aceita campos automáticos entre chaves
  dado?: string; mostra?: boolean;
};
export type EtqDoc = {
  v: 2; w: number; l: number; orientacao: 0 | 90; dobra: { on: boolean; pos: number }; costura: number; margem: number; colunas: number; dpi: number; guia: boolean;
  fornecedor: { razao: string; cnpj: string }; elementos: Elem[];
};
export type ModeloSalvo = { id: string; nome: string; padrao: boolean; cliente_doc: string | null; categoria?: string | null; atualizado_em: string; doc: EtqDoc };
export type DadosDoc = { composicao: string | null; modelo: string; tamanho: string | null; ref?: string | null; cor?: string | null; lote?: string | null };
export type CtxDoc = { marcaNome: string; logoDe: (marca: string) => { url: string; w: number; h: number } | null; fornecedor: { razao: string; cnpj: string }; marcador?: string };

export const CAMPOS: { id: string; nome: string; obrigatorio: boolean }[] = [
  { id: "composicao", nome: "Composição", obrigatorio: true }, { id: "tamanho", nome: "Tamanho", obrigatorio: true }, { id: "produto", nome: "Produto", obrigatorio: true },
  { id: "ref", nome: "Referência", obrigatorio: true }, { id: "cor", nome: "Cor", obrigatorio: true }, { id: "razao", nome: "Razão social", obrigatorio: true },
  { id: "cnpj", nome: "CNPJ", obrigatorio: true }, { id: "marca", nome: "Marca", obrigatorio: true }, { id: "lote", nome: "Lote do fio", obrigatorio: false },
];
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const dimsDoc = (d: EtqDoc) => (d.orientacao === 0 ? { pw: d.w, ph: d.l } : { pw: d.l, ph: d.w });
export const novoId = () => "e" + Math.random().toString(36).slice(2, 8);

export function valorCampo(c: string, e: DadosDoc, x: CtxDoc): string {
  switch (c) {
    case "composicao": return (e.composicao || "").trim();
    case "tamanho": return (e.tamanho || "").trim();
    case "produto": return (e.modelo || "").trim();
    case "ref": return codigoVisivel(e.ref || "");
    case "cor": return (e.cor || "").trim();
    case "razao": return (x.fornecedor.razao || "").trim();
    case "cnpj": return cnpjBonito(x.fornecedor.cnpj || "");
    case "marca": return (x.marcaNome || "").trim();
    case "lote": return (e.lote || "").trim();
    default: return "";
  }
}
const preencher = (t: string, e: DadosDoc, x: CtxDoc) => t.replace(/\{(\w+)\}/g, (_m, c: string) => (CAMPOS.some((k) => k.id === c) ? valorCampo(c, e, x) : "{" + c + "}"));
/** Campos automáticos usados em textos visíveis que NÃO têm dado — impedem a impressão (nunca se inventa dado). */
export function faltantes(doc: EtqDoc, e: DadosDoc, x: CtxDoc): string[] {
  const f = new Set<string>();
  for (const el of doc.elementos) { if (el.oculto) continue; const fonte = el.tipo === "texto" ? el.texto : el.tipo === "barras" || el.tipo === "qr" ? el.dado : null; if (fonte == null) continue; for (const m of fonte.matchAll(/\{(\w+)\}/g)) { const c = CAMPOS.find((k) => k.id === m[1]); if (c && !valorCampo(c.id, e, x)) f.add(c.nome); } if ((el.tipo === "barras" || el.tipo === "qr") && !preencher(el.dado || "", e, x).trim()) f.add(el.tipo === "qr" ? "Dado do QR Code" : "Dado do codigo de barras"); }
  return [...f];
}

const FONT: Record<Fonte, string> = {
  condensada: "'Arial Narrow','Roboto Condensed','Liberation Sans Narrow',Arial,Helvetica,sans-serif",
  normal: "Arial,Helvetica,sans-serif", serifa: "Georgia,'Times New Roman',Times,serif",
};
const ALIN = { e: "left", c: "center", d: "right" } as const;
const JUST = { e: "flex-start", c: "center", d: "flex-end" } as const;
const VERT = { t: "flex-start", m: "center", b: "flex-end" } as const;
const f2 = (n: number) => String(Math.round(n * 100) / 100);

function htmlElem(el: Elem, e: DadosDoc, x: CtxDoc): string {
  const base = `left:${f2(el.x)}mm;top:${f2(el.y)}mm;width:${f2(el.w)}mm;height:${f2(el.h)}mm;${el.rot || el.flipH || el.flipV ? `transform:${el.rot ? `rotate(${f2(el.rot)}deg)` : ""}${el.flipH || el.flipV ? ` scale(${el.flipH ? -1 : 1},${el.flipV ? -1 : 1})` : ""};` : ""}`;
  let dentro = "";
  if (el.tipo === "texto") {
    let t = preencher(el.texto || "", e, x); if (el.caixa === "alta") t = t.toUpperCase(); else if (el.caixa === "baixa") t = t.toLowerCase();
    const est = `font-family:${FONT[el.fonte || "condensada"]};font-size:${f2(el.tam || 7)}pt;font-weight:${el.neg ? 800 : 400};font-style:${el.ital ? "italic" : "normal"};text-decoration:${el.sub ? "underline" : "none"};letter-spacing:${f2(el.esp || 0)}mm;line-height:${el.alt || 1.1};text-align:${ALIN[el.align || "c"]};`;
    dentro = `<div class="tx" style="justify-content:${VERT[el.vert || "m"]}"><div style="${est}">${esc(t).replace(/\n/g, "<br>")}</div></div>`;
  } else if (el.tipo === "logo") {
    const lg = x.logoDe(el.marca || "auto");
    dentro = lg ? `<img class="lg" src="${lg.url}" alt="" style="object-position:${el.align === "e" ? "left" : el.align === "d" ? "right" : "center"} center"/>` : "";
  } else if (el.tipo === "simbolos") {
    const sy = GRUPOS_ORDEM.map((g) => ({ g, o: (el.simb || {})[g] || "" })).filter((s) => s.o);
    const n = Math.max(1, sy.length); const lado = Math.max(1, Math.min(el.h, (el.w - 0.3 * (n - 1)) / n));
    dentro = `<div class="sy" style="justify-content:${JUST[el.align || "c"]}">${sy.map((s) => svgSimbolo(s.g, s.o, f2(lado) + "mm")).join("")}</div>`;
  } else if (el.tipo === "simbolo") {
    const lado = Math.max(1, Math.min(el.w, el.h)); const sv = svgSimbolo(el.sgrupo || "lavagem", el.sopcao || "", f2(lado) + "mm");
    dentro = `<div class="sy" style="justify-content:center">${sv}</div>`;
  } else if (el.tipo === "forma") {
    dentro = `<div class="fm" style="border:${f2(el.borda || 0.25)}mm solid #000;border-radius:${el.forma === "elipse" ? "50%" : "0"};background:${el.cheio ? "#000" : "transparent"}"></div>`;
  } else if (el.tipo === "barras") {
    const d = preencher(el.dado || "", e, x).trim();
    dentro = d ? `<div class="bc">${svgBarcode(d, { height: 40, width: 2, fontSize: 14, displayValue: !!el.mostra }).replace('preserveAspectRatio="xMidYMid meet"', 'preserveAspectRatio="none"')}</div>` : "";
  } else if (el.tipo === "qr") {
    dentro = `<div class="qr">${svgQrNitido(preencher(el.dado || "", e, x).trim())}</div>`;
  } else dentro = `<div class="ln"></div>`;
  return `<div class="el" data-el="${el.id}" style="${base}">${dentro}</div>`;
}
/** QR Code em SVG de quadrados exatos (1 módulo = 1 unidade), sem suavização: sai nítido em 1 bit na térmica. */
export function svgQrNitido(t: string): string {
  if (!t) return "";
  try {
    const q = qrcode(0, "M"); q.addData(t); q.make(); const n = q.getModuleCount(); const m = 2; let d = "";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + m} ${r + m}h1v1h-1z`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 2 * m} ${n + 2 * m}" preserveAspectRatio="xMidYMid meet" shape-rendering="crispEdges"><path d="${d}" fill="#000"/></svg>`;
  } catch { return ""; }
}
/** HTML de UMA etiqueta (a página inteira, em mm). Mesma saída para prévia e impressão. */
export function renderDoc(doc: EtqDoc, e: DadosDoc, x: CtxDoc): string {
  const { pw, ph } = dimsDoc(doc);
  const els = doc.elementos.filter((el) => !el.oculto).map((el) => htmlElem(el, e, x)).join("");
  const linha = !doc.dobra.on ? "" : doc.orientacao === 0 ? `top:${f2(doc.dobra.pos)}mm;left:0;right:0;border-top:.25mm dashed #000` : `left:${f2(doc.dobra.pos)}mm;top:0;bottom:0;border-left:.25mm dashed #000`;
  return `<div class="pgd" style="width:${f2(pw)}mm;height:${f2(ph)}mm"><div class="cx" style="width:${f2(pw)}mm;height:${f2(ph)}mm">${els}${linha ? `<div class="dobra${doc.guia ? "" : " so-prev"}" style="${linha}"></div>` : ""}${x.marcador ? `<div class="marc so-prev">${esc(x.marcador)}</div>` : ""}</div></div>`;
}
export const CSS_DOC = `.pgd{position:relative;overflow:hidden;background:#fff}
.pgd .cx{position:relative;overflow:hidden;color:#000;background:#fff}
.pgd .el{position:absolute;box-sizing:border-box;transform-origin:50% 50%}
.pgd .tx{width:100%;height:100%;display:flex;flex-direction:column;box-sizing:border-box}
.pgd .tx>div{width:100%;white-space:pre-wrap;overflow-wrap:break-word}
.pgd .lg{width:100%;height:100%;object-fit:contain;image-rendering:pixelated;display:block}
.pgd .sy{display:flex;align-items:center;width:100%;height:100%;gap:.3mm}.pgd .sm{flex:0 0 auto;display:block}
.pgd .ln{width:100%;height:100%;background:#000}
.pgd .fm{width:100%;height:100%;box-sizing:border-box}
.pgd .bc,.pgd .qr{width:100%;height:100%}.pgd .bc svg,.pgd .qr svg{width:100%;height:100%;display:block;shape-rendering:crispEdges}
.pgd .dobra{position:absolute;width:0}
.pgd .marc{position:absolute;right:.6mm;top:.3mm;font-size:5pt;font-weight:800;border:.2mm solid #000;padding:0 .6mm;background:#fff}
@media print{.pgd .so-prev{display:none}}`;
/** Envolve a etiqueta numa caixa ampliada (zoom só na tela; a impressão usa o HTML puro em mm). */
export function ampliarDoc(html: string, d: { pw: number; ph: number }, z: number) { const k = 3.7795 * z; return `<div class="et-comp-un" style="width:${d.pw * k}px;height:${d.ph * k}px"><div style="transform:scale(${z});transform-origin:0 0;width:${d.pw}mm;height:${d.ph}mm">${html}</div></div>`; }

// ── Conversão do modelo ANTIGO (blocos + faces) para o documento novo — a aparência continua a mesma (o padrão 32×75 da foto) ──
/** Etiqueta pronta da Edição Limitada: nome do modelo, tamanho, cor e lote do fio (50 × 30 mm, sem composição). */
export const ID_ED_LOTE = "_ed_lote";
export function modeloEdLote(): ModeloSalvo {
  const t = (y: number, h: number, texto: string, tam: number, neg: boolean): Elem => ({ id: novoId(), tipo: "texto", x: 2, y, w: 46, h, rot: 0, texto, fonte: "normal", tam, neg, align: "e", vert: "m", esp: 0, alt: 1.1, caixa: "normal" });
  return {
    id: ID_ED_LOTE, nome: "Edição Limitada · lote do fio", padrao: false, cliente_doc: null, categoria: "edicao limitada lote do fio", atualizado_em: "",
    doc: { v: 2, w: 50, l: 30, orientacao: 0, dobra: { on: false, pos: 50 }, costura: 0, margem: 1, colunas: 1, dpi: 300, guia: false, fornecedor: { razao: "", cnpj: "" },
      elementos: [t(2.5, 6.5, "{produto}", 12, true), t(10, 5.5, "Tamanho: {tamanho}", 9, false), t(16, 5.5, "Cor: {cor}", 9, false), t(22, 5.5, "Lote: {lote}", 9, true)] },
  };
}

export function docDoLegado(m: ModeloComp): EtqDoc {
  const L = m.medida.modo === "face" ? m.medida.l * 2 : m.medida.l, W = m.medida.w, vert = m.orientacao === 0, f1 = (L * m.dobra) / 100;
  const els: Elem[] = [];
  const REL: Record<string, number> = { produzido: 0.9, razao: 0.9, cnpj: 0.9, composicao: 1.05, tamanho: 0.9, origem: 0.9, cuidados: 0.9 };
  const cs = Math.max(0, m.costura), gap = 0.8, lat = 1.0;
  const faces = [{ ini: 0, len: f1, lado: "externa", pi: cs, pf: gap }, { ini: f1, len: L - f1, lado: "interna", pi: gap, pf: cs }];
  for (const fc of faces) {
    const regW = vert ? W - 2 * lat : fc.len - fc.pi - fc.pf, regH = vert ? fc.len - fc.pi - fc.pf : W - 2 * lat;
    const rx = vert ? lat : fc.ini + fc.pi, ry = vert ? fc.ini + fc.pi : lat;
    const itens: Elem[] = [];
    for (const k of m.ordem) {
      const c = m.blocos[k]; if (!c || !c.on || (!m.espelhar && c.face !== fc.lado)) continue;
      const alinh = c.align; const antes = c.antes, depois = c.depois;
      const tam = c.fs > 0 ? c.fs : Math.round(7.5 * (REL[k] || 1) * 10) / 10;
      const linhaMm = tam * 0.3528 * 1.2;
      const txt = (texto: string, linhas = 1): Elem => ({ id: novoId(), tipo: "texto", x: rx, y: 0, w: regW, h: Math.round(linhaMm * linhas * 100) / 100, rot: 0, texto, fonte: m.fonte, tam, neg: c.neg, align: alinh, vert: "m", esp: 0, alt: 1.1, caixa: c.caixa });
      let e: Elem | null = null;
      if (k === "logo") { const lw = Math.round(((regW * c.larg) / 100) * 100) / 100; e = { id: novoId(), tipo: "logo", x: rx + (alinh === "e" ? 0 : alinh === "d" ? regW - lw : (regW - lw) / 2), y: 0, w: lw, h: Math.round((lw / 1.5) * 100) / 100, rot: 0, marca: "auto", align: alinh }; }
      else if (k === "produzido") e = txt(c.texto);
      else if (k === "razao") { if (m.fornecedor.razao.trim()) e = txt((c.texto ? c.texto + " " : "") + "{razao}"); }
      else if (k === "cnpj") { if (m.fornecedor.cnpj.trim()) e = txt(c.texto + "{cnpj}"); }
      else if (k === "composicao") e = txt((c.texto ? c.texto + " " : "") + "{composicao}", 1);
      else if (k === "tamanho") e = txt((c.texto ? c.texto + " " : "") + (c.fmt === "modelo_tamanho" ? "{produto} · {tamanho}" : "{tamanho}"));
      else if (k === "simbolos") { const n = GRUPOS_ORDEM.filter((g) => m.simbolos[g]).length || 1; const lado = Math.round(Math.min(4.6, (regW - 0.3 * (n - 1)) / n) * 100) / 100; e = { id: novoId(), tipo: "simbolos", x: rx, y: 0, w: regW, h: lado, rot: 0, align: alinh, simb: { ...m.simbolos } }; }
      else if ((k === "origem" || k === "cuidados") && c.texto.trim()) e = txt(c.texto);
      if (e) { (e as Elem & { _a?: number; _d?: number })._a = antes; (e as Elem & { _d?: number })._d = depois; itens.push(e); }
    }
    const tot = itens.reduce((t, e) => t + e.h + ((e as Elem & { _a?: number })._a || 0) + ((e as Elem & { _d?: number })._d || 0), 0) + Math.max(0, itens.length - 1) * 0.5;
    let y = ry + Math.max(0, (regH - tot) / 2);
    for (const e of itens) { y += (e as Elem & { _a?: number })._a || 0; e.y = Math.round(y * 100) / 100; y += e.h + ((e as Elem & { _d?: number })._d || 0) + 0.5; delete (e as Elem & { _a?: number })._a; delete (e as Elem & { _d?: number })._d; if (!vert) { /* faces lado a lado: x já está dentro da região */ } els.push(e); }
  }
  return { v: 2, w: W, l: L, orientacao: m.orientacao, dobra: { on: true, pos: Math.round(f1 * 100) / 100 }, costura: m.costura, margem: 1, colunas: m.colunas, dpi: 300, guia: m.guia, fornecedor: { ...m.fornecedor }, elementos: els };
}
