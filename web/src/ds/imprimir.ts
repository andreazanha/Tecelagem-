// IMPRESSÃO de pedidos (cópia PRODUÇÃO / cópia CLIENTE).
// - Imprime DENTRO da própria tela, por um <iframe> escondido (NÃO usa window.open, que o
//   aplicativo de computador bloqueia — era por isso que o "Imprimir" não funcionava).
// - Uma FOLHA por pedido (page-break), então explosão de vários pedidos sai SEPARADA.
// - PRODUÇÃO: sem preço (vai pro chão da tecelagem). CLIENTE: com o preço REAL do pedido.
import type { ErpImpressao, ErpImpressaoPedido } from "../api";

export type VersaoImpressao = "producao" | "cliente";

function escH(s: unknown): string {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function dataBR(s: string | null): string {
  if (!s) return "—";
  const m = String(s).slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(s);
}
function moeda(n: number): string {
  return "R$ " + (Number(n) || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function folhaPedido(p: ErpImpressaoPedido, versao: VersaoImpressao): string {
  const comPreco = versao === "cliente";
  const totPec = p.itens.reduce((s, it) => s + (Number(it.qtd) || 0), 0);
  const totVal = p.itens.reduce((s, it) => s + (Number(it.qtd) || 0) * (Number(it.valor_unit) || 0), 0);
  const temPreco = p.itens.some((it) => (Number(it.valor_unit) || 0) > 0);
  const rows = p.itens.map((it) => {
    const q = Number(it.qtd) || 0, vu = Number(it.valor_unit) || 0;
    const colsPreco = comPreco ? `<td class="n">${temPreco ? moeda(vu) : "—"}</td><td class="n">${temPreco ? moeda(q * vu) : "—"}</td>` : "";
    return `<tr><td class="b">${escH(it.produto)}</td><td class="m">${escH(it.ref || "—")}</td><td>${escH(it.cor || "—")}</td><td>${escH(it.tamanho || "—")}</td><td class="n">${q}</td>${colsPreco}</tr>`;
  }).join("");
  const thPreco = comPreco ? `<th class="n">Preço un.</th><th class="n">Total</th>` : "";
  const tfoot = comPreco
    ? `<tfoot><tr><td colspan="4">Total</td><td class="n">${totPec}</td><td></td><td class="n">${temPreco ? moeda(totVal) : "—"}</td></tr></tfoot>`
    : `<tfoot><tr><td colspan="4">Total · peças</td><td class="n">${totPec}</td></tr></tfoot>`;
  const selo = comPreco ? "Cópia do Cliente" : "Produção · Tecelagem";
  return `<div class="folha">
    <div class="hd">
      <div class="logo">BIG TRICOT<small>${escH(selo)}</small></div>
      <div class="meta"><b>Pedido nº ${escH(p.numero || "—")}</b><br>${escH(p.cliente || "")}<br>Pedido: ${escH(dataBR(p.data_pedido))}${p.data_entrega ? `<br>Entrega: ${escH(dataBR(p.data_entrega))}` : ""}</div>
    </div>
    <table>
      <thead><tr><th>Produto</th><th>Código</th><th>Cor</th><th>Tamanho</th><th class="n">Qtd</th>${thPreco}</tr></thead>
      <tbody>${rows}</tbody>
      ${tfoot}
    </table>
  </div>`;
}

const CSS = `
  *{box-sizing:border-box}
  body{font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#2c2721;margin:0;padding:0;background:#fff}
  .folha{max-width:800px;margin:0 auto;padding:26px 30px;page-break-after:always}
  .folha:last-child{page-break-after:auto}
  .hd{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #ae5033;padding-bottom:14px;margin-bottom:16px;gap:16px}
  .logo{font-family:Georgia,serif;font-weight:700;font-size:24px;letter-spacing:.02em}
  .logo small{display:block;font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:#ae5033;font-weight:600;font-family:-apple-system,Arial,sans-serif;margin-top:3px}
  .meta{text-align:right;font-size:13px;color:#5f584e;line-height:1.5}
  .meta b{color:#2c2721;font-size:15px}
  table{width:100%;border-collapse:collapse;font-size:13.5px;margin-top:6px}
  th{text-align:left;font-size:11px;letter-spacing:.05em;text-transform:uppercase;color:#8a8278;border-bottom:1px solid #e6e1d8;padding:8px 10px}
  th.n{text-align:right}
  td{padding:9px 10px;border-bottom:1px solid #f0ece4}
  td.b{font-weight:600} td.m{color:#8a8278;font-size:12px} td.n{text-align:right;font-weight:700}
  tfoot td{border-top:2px solid #e6e1d8;font-weight:700;padding-top:10px}
  @media print{ @page{ margin:12mm } }
`;

function imprimirHTML(html: string) {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
  document.body.appendChild(frame);
  const limpar = () => { setTimeout(() => { try { document.body.removeChild(frame); } catch { /* ok */ } }, 1500); };
  const cw = frame.contentWindow;
  if (!cw) { try { document.body.removeChild(frame); } catch { /* ok */ } return; }
  const doc = cw.document;
  doc.open(); doc.write(html); doc.close();
  const disparar = () => { try { cw.focus(); cw.print(); } catch { /* ok */ } limpar(); };
  try { cw.addEventListener("afterprint", limpar, { once: true }); } catch { /* ok */ }
  if (doc.readyState === "complete") setTimeout(disparar, 150);
  else frame.onload = () => setTimeout(disparar, 150);
}

// Imprime os pedidos recebidos do backend (já separados por origem), numa versão.
export function imprimirImpressao(dados: ErpImpressao, versao: VersaoImpressao) {
  if (!dados || !dados.pedidos?.length) return;
  const folhas = dados.pedidos.map((p) => folhaPedido(p, versao)).join("");
  const titulo = versao === "cliente" ? "Pedido - Cliente" : "Produção - Tecelagem";
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${escH(titulo)}</title><style>${CSS}</style></head><body>${folhas}</body></html>`;
  imprimirHTML(html);
}
