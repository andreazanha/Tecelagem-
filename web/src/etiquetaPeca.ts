// ETIQUETA DA PEÇA (térmica) — layout ÚNICO, sem corte: cada linha tem ALTURA FIXA em mm (fração do miolo da etiqueta)
// e a fonte é AJUSTADA POR MEDIÇÃO (canvas) para o texto caber na largura e na altura da sua linha. Nada quebra, nada é cortado.
// Linha 1: nome do kit/modelo (destaque) à esquerda + "pedido/código" PEQUENO, cinza, no canto direito. Sem texto sob as barras.
import { svgBarcode } from "./barcode";

export type EtqPecaDados = { pedido?: string; nome: string; ref?: string; tipoTam: string; cor: string; cliente: string; codigo: string };
const esc = (s: string) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
const PT_MM = 25.4 / 72; // 1 pt em mm
let cv: CanvasRenderingContext2D | null = null;
/** Largura (mm) do texto em Arial, no tamanho `pt`. */
function larguraMm(txt: string, pt: number, bold: boolean): number {
  if (!cv) cv = document.createElement("canvas").getContext("2d");
  if (!cv) return txt.length * pt * 0.55 * PT_MM; // sem canvas: estimativa larga (segura)
  cv.font = `${bold ? "bold " : ""}100px Arial, Helvetica, sans-serif`;
  return (cv.measureText(txt).width / 100) * pt * PT_MM * 1.06; // margem de segurança (fonte da impressora pode variar)
}
/** Maior fonte (pt) ≤ maxPt e ≥ minPt em que o texto cabe em larguraDisp (mm); respeita a altura da linha (mm). */
export function ajustaPt(txt: string, larguraDisp: number, alturaLinha: number, maxPt: number, minPt: number, bold = true): number {
  let pt = Math.min(maxPt, (alturaLinha / PT_MM) * 0.82);
  while (pt > minPt && larguraMm(txt, pt, bold) > larguraDisp) pt -= 0.25;
  return Math.max(minPt, Math.round(pt * 100) / 100);
}
/** Corta com reticências SÓ se mesmo na fonte mínima não couber (último recurso; mostra o texto inteiro no resto dos casos). */
function cabe(txt: string, larguraDisp: number, pt: number, bold: boolean): string {
  if (larguraMm(txt, pt, bold) <= larguraDisp) return txt;
  let t = txt; while (t.length > 1 && larguraMm(t + "…", pt, bold) > larguraDisp) t = t.slice(0, -1);
  return t + "…";
}

/** PEÇA DE KIT (tem o código do produto): 1) nome (linha inteira), 2) código do produto (KT1076-P) + código da peça no pedido em destaque (moldura) à direita,
 *  3) medida, 4) cor, 5) cliente (razão social), e as barras. Mesma regra de altura fixa e fonte medida: nada é cortado. */
function etiquetaPecaKitHtml(e: EtqPecaDados, iw: number, ih: number): string {
  const h = { titulo: ih * 0.17, ref: ih * 0.16, med: ih * 0.125, cor: ih * 0.125, cli: ih * 0.11 };
  const codTxt = [e.pedido, e.codigo].filter(Boolean).join(" · ");
  const refTxt = e.ref || "", medTxt = e.tipoTam || "—", corTxt = "Cor: " + (e.cor || "—");
  // TODAS as linhas de cima (nome, código do produto + código do pedido, medida, cor) com o MESMO tamanho de letra:
  // o maior que serve para a linha mais apertada. Só a razão social (embaixo) tem tamanho próprio.
  let pt = 9;
  const cabeTudo = (p: number) => {
    const codW = larguraMm(codTxt, p, true) + 2.2; // + moldura
    return larguraMm(e.nome, p, true) <= iw && larguraMm(refTxt, p, true) + codW + 1.5 <= iw && larguraMm(medTxt, p, true) <= iw && larguraMm(corTxt, p, true) <= iw;
  };
  while (pt > 5 && !cabeTudo(pt)) pt -= 0.25;
  const nome = cabe(e.nome, iw, pt, true);
  const cliTxt = (e.cliente || "").toUpperCase(), cliPt = ajustaPt(cliTxt, iw, h.cli, 7, 5);
  const linha = (t: string, pt: number, alt: number, extra = "") => `<div style="height:${alt.toFixed(2)}mm;line-height:${alt.toFixed(2)}mm;font-size:${pt}pt;white-space:nowrap;overflow:hidden;${extra}">${t}</div>`;
  return `<div style="width:${iw.toFixed(2)}mm;height:${ih.toFixed(2)}mm;display:flex;flex-direction:column;font-family:Arial,Helvetica,sans-serif;color:#111;overflow:hidden">
    ${linha(esc(nome), pt, h.titulo, "font-weight:700")}
    <div style="height:${h.ref.toFixed(2)}mm;display:flex;align-items:center;justify-content:space-between;gap:1.5mm;overflow:hidden">
      <span style="font-size:${pt}pt;font-weight:700;line-height:1;white-space:nowrap;min-width:0;overflow:hidden">${esc(refTxt)}</span>
      <span style="font-size:${pt}pt;font-weight:800;white-space:nowrap;flex:none;border:.3mm solid #111;border-radius:.8mm;padding:.2mm .8mm;line-height:1.1">${esc(codTxt)}</span>
    </div>
    ${linha(`<b>${esc(medTxt)}</b>`, pt, h.med)}
    ${linha(`Cor: <b>${esc(e.cor || "—")}</b>`, pt, h.cor)}
    ${cliTxt ? linha(esc(cabe(cliTxt, iw, cliPt, true)), cliPt, h.cli, "font-weight:700") : `<div style="height:${h.cli.toFixed(2)}mm"></div>`}
    <div style="flex:1;min-height:0;line-height:0;padding-top:.6mm">${svgBarcode(e.codigo, { height: 40, width: 2, displayValue: false }).replace(/<svg /, '<svg style="display:block;width:100%;height:100%" preserveAspectRatio="none" ')}</div>
  </div>`;
}

/** HTML do miolo da etiqueta. wMm/hMm = tamanho TOTAL da etiqueta; padH/padV = margens internas já aplicadas pelo contêiner (mm). */
export function etiquetaPecaHtml(e: EtqPecaDados, wMm: number, hMm: number, padH = 2.2, padV = 1.4): string {
  const iw = wMm - 2 * padH, ih = hMm - 2 * padV;
  if (e.ref) return etiquetaPecaKitHtml(e, iw, ih);
  const h = { titulo: ih * 0.22, tipo: ih * 0.15, cor: ih * 0.15, cli: ih * 0.13 };
  const codTxt = [e.pedido, e.codigo].filter(Boolean).join(" · ");
  const codPt = 6.5, codW = larguraMm(codTxt, codPt, false) + 1;
  const tituloW = iw - codW - 1.5;
  const nomePt = ajustaPt(e.nome, tituloW, h.titulo, 11, 5);
  const nome = cabe(e.nome, tituloW, nomePt, true);
  const tipoTxt = e.tipoTam || "—";
  const tipoPt = ajustaPt(tipoTxt, iw, h.tipo, 8.5, 5.5);
  const corTxt = `Cor: ${e.cor || "—"}`;
  const corPt = ajustaPt(corTxt, iw, h.cor, 8.5, 5.5);
  const cliTxt = (e.cliente || "").toUpperCase();
  const cliPt = ajustaPt(cliTxt, iw, h.cli, 7, 5);
  const linha = (t: string, pt: number, alt: number, extra = "") => `<div style="height:${alt.toFixed(2)}mm;line-height:${alt.toFixed(2)}mm;font-size:${pt}pt;white-space:nowrap;overflow:hidden;${extra}">${t}</div>`;
  return `<div style="width:${iw.toFixed(2)}mm;height:${ih.toFixed(2)}mm;display:flex;flex-direction:column;font-family:Arial,Helvetica,sans-serif;color:#111;overflow:hidden">
    <div style="height:${h.titulo.toFixed(2)}mm;display:flex;align-items:center;justify-content:space-between;gap:1.5mm;overflow:hidden">
      <span style="font-size:${nomePt}pt;font-weight:800;line-height:1;white-space:nowrap;min-width:0;overflow:hidden">${esc(nome)}</span>
      <span style="font-size:${codPt}pt;color:#777;white-space:nowrap;flex:none">${esc(codTxt)}</span>
    </div>
    ${linha(`<b>${esc(tipoTxt)}</b>`, tipoPt, h.tipo)}
    ${linha(`${esc("Cor: ")}<b>${esc(e.cor || "—")}</b>`, corPt, h.cor)}
    ${cliTxt ? linha(esc(cabe(cliTxt, iw, cliPt, true)), cliPt, h.cli, "font-weight:700") : `<div style="height:${h.cli.toFixed(2)}mm"></div>`}
    <div style="flex:1;min-height:0;line-height:0">${svgBarcode(e.codigo, { height: 40, width: 2, displayValue: false }).replace(/<svg /, '<svg style="display:block;width:100%;height:100%" preserveAspectRatio="none" ')}</div>
  </div>`;
}
