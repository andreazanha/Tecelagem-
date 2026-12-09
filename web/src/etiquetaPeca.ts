// ETIQUETA DEFINITIVA DA PEÇA — fonte ÚNICA do layout (Impressão de etiquetas e "Etiquetas das peças" da conferência).
// Pedido em destaque no topo; nome do modelo/kit; Ref. real do componente; tipo + tamanho; cor; cliente;
// código de barras PC000123 e o MESMO código em texto logo abaixo.
import { svgBarcode } from "./barcode";

export type EtqPecaDados = { pedido: string; nome: string; ref: string; tipoTam: string; cor: string; cliente: string; codigo: string };
const esc = (s: string) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));

/** CSS das classes `ep-*`. `fonte` em pt (corpo); o resto escala a partir dela. */
export const cssEtiquetaPeca = (fonte = 8) => `
  .ep{display:flex;flex-direction:column;gap:.2mm;width:100%;height:100%;font-family:Arial,Helvetica,sans-serif;color:#111;overflow:hidden}
  .ep .ep-ped{font-size:${(fonte * 1.5).toFixed(1)}pt;font-weight:900;line-height:1;letter-spacing:.2px;color:#000}
  .ep .ep-nome{font-size:${(fonte * 1.1).toFixed(1)}pt;font-weight:800;line-height:1.05;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .ep .ep-lin{font-size:${fonte}pt;line-height:1.1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .ep .ep-cli{font-size:${(fonte * 0.9).toFixed(1)}pt;font-weight:700;text-transform:uppercase;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .ep .ep-bc{margin-top:auto;width:100%;line-height:0} .ep .ep-bc svg{display:block;width:100%;height:9.5mm}`;

export function etiquetaPecaHtml(e: EtqPecaDados): string {
  return `<div class="ep">
    ${e.pedido ? `<div class="ep-ped">${esc(e.pedido)}</div>` : ""}
    <div class="ep-nome">${esc(e.nome)}</div>
    ${e.ref ? `<div class="ep-lin">Ref.: <b>${esc(e.ref)}</b></div>` : ""}
    <div class="ep-lin"><b>${esc(e.tipoTam)}</b> · Cor: <b>${esc(e.cor || "—")}</b></div>
    ${e.cliente ? `<div class="ep-cli">${esc(e.cliente)}</div>` : ""}
    <div class="ep-bc">${svgBarcode(e.codigo, { height: 40, fontSize: 12, width: 2.2 })}</div>
  </div>`;
}
