// Etiqueta de código de barras dos itens da REPOSIÇÃO (kit inteiro e peça avulsa).
// Cada etiqueta impressa tem um número ÚNICO criado no servidor (BT000123): a mesma etiqueta não soma duas vezes.
import { escrita } from "../../src/escrita";
import { svgBarcode } from "./barcode";
import { tituloDoKit, composicaoDoKit, codigoCompletoDoKit, ehKitEdCapa } from "../../src/identificacao";

/** Código lido, sem espaços e em maiúsculas (leitor com Caps Lock ligado não atrapalha). */
export const normalizarLeitura = (s: unknown) => String(s ?? "").replace(/\s+/g, "").toUpperCase();
export const ehEtiquetaUnica = (c: string) => /^BT\d+$/.test(c);
/** Código da etiqueta do "Imprimir teste": serve para conferir impressora e leitor, não soma nada. */
export const CODIGO_TESTE = "TESTE";
/** Código inteiro já lido (para leitor que não manda Enter no fim). */
export const ehLeituraCompleta = (s: string) => /^(BT\d{6}|TESTE)$/.test(normalizarLeitura(s));

export type EtiquetaKit = { modelo: string; linha: string; cor: string; barra: string; ref?: string; lote?: string; kit?: boolean };

/** Código que a etiqueta leva. KIT (KT/ED): o código COMPLETO do kit, exatamente como está no Syntech (EDK1012-S2C1, KC1088-1…), com a composição na linha de baixo.
 *  Peça avulsa KT/ED: o código da CAPA (ED1065-A vira ED1065-C). Qualquer outra coisa: sem código. Regra ÚNICA: toda impressão/reimpressão passa por aqui. */
export function refDaEtiqueta(sku: unknown, tipo: unknown): { ref?: string; kit: boolean } {
  const r = codigoCompletoDoKit(sku);
  if (tipo === "kit" || ehKitEdCapa(r)) return { ref: r || undefined, kit: !!r };
  const u = r.toUpperCase();
  return { ref: /^(KT|ED)\d/.test(u) ? u.replace(/A$/, "C") : undefined, kit: false };
}
// Regra única (src/identificacao.ts): a etiqueta e o romaneio usam exatamente as mesmas funções.
export { tituloDoKit as nomeDoKit, composicaoDoKit, codigoCompletoDoKit };
export type Rolo = { w: number; h: number; cols: number };

// Tamanhos de etiqueta térmica (os mesmos da tela Impressão de etiquetas) que cabem o código de barras.
export const ROLOS = ["100x50", "80x40", "60x40", "50x30", "50x25", "40x25"];
export function rolosalvo(): Rolo {
  try {
    const proprio = localStorage.getItem("etq-kit-termica"), s = proprio || localStorage.getItem("etq-termica");
    // Da outra tela só aproveita o TAMANHO: as colunas começam em 1 para sair exatamente a quantidade digitada.
    if (s) { const r = { w: 60, h: 40, cols: 1, ...JSON.parse(s) }; if (!proprio) r.cols = 1; if (ROLOS.includes(`${r.w}x${r.h}`)) return r; }
  } catch { /* usa o padrão */ }
  return { w: 60, h: 40, cols: 1 };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Imprime no rolo térmico (mesma montagem da tela Impressão de etiquetas): cada "página" é uma fileira. */
export function imprimirEtiquetasKit(lista: EtiquetaKit[], rolo: Rolo) {
  if (!lista.length) return;
  const { w, h } = rolo;
  const cols = Math.max(1, Math.min(3, Math.trunc(rolo.cols) || 1));
  const pageW = cols * w + (cols - 1) * 2;
  const gap = 6;
  const w2 = cols > 1 ? (pageW - (cols - 1) * gap) / cols : w;
  const baixa = h < 30;
  let body = "";
  for (let i = 0; i < lista.length; i += cols) {
    let fileira = "";
    for (let c = 0; c < cols; c++) {
      const e = lista[i + c]; if (!e) continue;
      fileira += `<div class="et" style="left:${c * (w2 + gap)}mm;top:0;width:${w2}mm;height:${h}mm">
        ${e.kit && e.ref
          ? `<div class="topo"><span class="mod">KIT ${esc(escrita(String(e.modelo).replace(/^KITS?\s+/i, "")))}</span></div>
        <div class="kref" style="font-size:${(baixa ? 7.5 : 9.5) * (e.ref.length > 14 ? 0.85 : 1)}pt">${esc(e.ref)}</div>
        <div class="lin kl"><b>${esc(e.linha)}</b></div>
        <div class="lin cr"><span>Cor: ${esc(escrita(e.cor))}</span>${e.lote ? `<span>Lote: <b>${esc(e.lote)}</b></span>` : ""}</div>`
          : `<div class="topo"><span class="mod">${esc(escrita(e.modelo))}</span>${e.ref ? `<span class="ref">${esc(e.ref)}</span>` : ""}</div>
        <div class="lin"><b>${esc(e.linha)}</b></div>
        <div class="lin cr"><span>Cor: <b>${esc(escrita(e.cor))}</b></span>${e.lote ? `<span>Lote: <b>${esc(e.lote)}</b></span>` : ""}</div>`}
        <div class="bc">${svgBarcode(e.barra, { height: 50, fontSize: 13, width: 2 })}</div></div>`;
    }
    body += `<div class="pg" style="width:${pageW}mm;height:${h - 0.4}mm">${fileira}</div>`;
  }
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Etiquetas</title><style>
    @page { size: ${pageW}mm ${h}mm; margin: 0; } *{box-sizing:border-box} body{margin:0}
    .pg{position:relative;overflow:hidden;page-break-after:always;break-inside:avoid} .pg:last-child{page-break-after:auto}
    .et{position:absolute;overflow:hidden;padding:${baixa ? "0.8mm 1.6mm" : "1.4mm 2.2mm"};display:flex;flex-direction:column;gap:${baixa ? "0.2mm" : "0.5mm"};font-family:Arial,Helvetica,sans-serif}
    .mod{font-size:${baixa ? 8 : 10.5}pt;font-weight:800;line-height:1.05;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .lin{font-size:${baixa ? 6.5 : 8}pt;color:#222;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .cr{display:flex;justify-content:space-between;gap:2mm} .cr span:first-child{min-width:0;overflow:hidden;text-overflow:ellipsis}
    .topo{display:flex;justify-content:space-between;align-items:baseline;gap:2mm} .topo .mod{min-width:0} .ref{flex:none;font-size:${baixa ? 6.5 : 8}pt;font-weight:700}
    .kref{font-weight:800;line-height:1.1;white-space:nowrap;overflow:visible}
    .lin.kl{white-space:normal;line-height:1.1;max-height:2.25em;text-overflow:clip} /* composição do kit inteira, em até 2 linhas (nunca cortada com reticências) */
    .bc{width:100%;margin-top:auto} .bc svg{display:block;width:100%;height:${baixa ? 8.5 : 11.5}mm}
  </style></head><body>${body}</body></html>`;
  // Sem aba nova: iframe escondido que imprime e se remove.
  const iframe = document.createElement("iframe");
  Object.assign(iframe.style, { position: "fixed", right: "0", bottom: "0", width: "0", height: "0", border: "0", visibility: "hidden" } as CSSStyleDeclaration);
  document.body.appendChild(iframe);
  const win = iframe.contentWindow, doc = win?.document;
  const remover = () => { window.setTimeout(() => iframe.remove(), 800); };
  if (!win || !doc) { iframe.remove(); return; }
  win.onafterprint = remover;
  doc.open(); doc.write(html); doc.close();
  window.setTimeout(() => { try { win.focus(); win.print(); } catch { remover(); } }, 400);
}
