// Etiqueta de código de barras dos itens da REPOSIÇÃO (kit inteiro e peça avulsa) e a leitura dela.
// O código identifica produto + cor (+ tamanho, na peça avulsa), para a bipagem somar sozinha no lugar certo.
// Os códigos vêm do Syntech (nada é cadastrado de novo): <código do produto>.<número da cor>[.<tamanho>]
import { svgBarcode } from "./barcode";
import type { ReposicaoProduto, ReposicaoCor, ReposicaoItem } from "./api";

const limpo = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9.\-]/g, "");

export function codigoBarra(cor: ReposicaoCor, item: ReposicaoItem): string {
  const c = cor.numero != null ? String(cor.numero) : limpo(cor.nome);
  return [limpo(item.sku), c, limpo(item.codigo)].filter(Boolean).join(".");
}

export type AlvoBip = { produto: ReposicaoProduto; cor: ReposicaoCor; item: ReposicaoItem };

/** Índice código lido → item da tela. */
export function indiceBarras(produtos: ReposicaoProduto[]): Map<string, AlvoBip> {
  const m = new Map<string, AlvoBip>();
  for (const produto of produtos) for (const cor of produto.cores) for (const item of cor.itens) {
    const k = codigoBarra(cor, item);
    if (!m.has(k)) m.set(k, { produto, cor, item });
  }
  return m;
}
export const normalizarLeitura = limpo;

export type EtiquetaKit = { modelo: string; linha: string; cor: string; barra: string };
export type Rolo = { w: number; h: number; cols: number };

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
        <div class="mod">${esc(e.modelo)}</div>
        <div class="lin"><b>${esc(e.linha)}</b></div>
        <div class="lin">Cor: <b>${esc(e.cor)}</b></div>
        <div class="bc">${svgBarcode(e.barra, { height: 50, fontSize: 13, width: 2 })}</div></div>`;
    }
    body += `<div class="pg" style="width:${pageW}mm;height:${h}mm">${fileira}</div>`;
  }
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Etiquetas</title><style>
    @page { size: ${pageW}mm ${h}mm; margin: 0; } *{box-sizing:border-box} body{margin:0}
    .pg{position:relative;overflow:hidden;page-break-after:always} .pg:last-child{page-break-after:auto}
    .et{position:absolute;overflow:hidden;padding:${baixa ? "0.8mm 1.6mm" : "1.4mm 2.2mm"};display:flex;flex-direction:column;gap:${baixa ? "0.2mm" : "0.5mm"};font-family:Arial,Helvetica,sans-serif}
    .mod{font-size:${baixa ? 8 : 10.5}pt;font-weight:800;line-height:1.05;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .lin{font-size:${baixa ? 6.5 : 8}pt;color:#222;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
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
