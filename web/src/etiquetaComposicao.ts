// ETIQUETA DE COMPOSIÇÃO (costurar na peça, dobrada em duas faces). Tudo aqui é só DESENHO da etiqueta: o texto vem do
// Syntech (composição) e do modelo salvo pelo administrador; nada é inventado. Símbolos de conservação NM ISO 3758
// desenhados em SVG próprio (traço preto, sem biblioteca externa) para sair nítido em impressora térmica de 1 bit.

export type BlocoId = "logo" | "produzido" | "razao" | "cnpj" | "composicao" | "tamanho" | "simbolos" | "origem" | "cuidados";
export type BlocoCfg = { on: boolean; face: "externa" | "interna"; align: "e" | "c" | "d"; fs: number; neg: boolean; caixa: "alta" | "baixa" | "normal"; antes: number; depois: number; texto: string; fmt: "tamanho" | "modelo_tamanho"; larg: number };
export type GrupoSimbolo = "lavagem" | "alvejamento" | "secagem" | "secagem2" | "passadoria" | "profissional";
export type ModeloComp = {
  blocos: Record<BlocoId, BlocoCfg>; ordem: BlocoId[]; fonte: "condensada" | "normal" | "serifa";
  simbolos: Record<GrupoSimbolo, string>; espelhar: boolean; fornecedor: { razao: string; cnpj: string };
  medida: { w: number; l: number; modo: "face" | "fita" }; colunas: number; orientacao: 0 | 90; dobra: number; costura: number; guia: boolean; limiar: number;
};
export type MarcaEtq = { id: string; nome: string; padrao: boolean; cliente_doc: string | null; cliente_nome: string | null; logo: string | null; limiar: number; fornecedor_razao: string | null; fornecedor_cnpj: string | null; corte?: { t: number; r: number; b: number; l: number } | null; contraste?: number; logo_nome?: string | null };

export const BLOCOS: BlocoId[] = ["logo", "produzido", "razao", "cnpj", "composicao", "tamanho", "simbolos", "cuidados", "origem"];
export const BLOCO_ROTULO: Record<BlocoId, string> = {
  logo: "Logo da marca", produzido: "Texto \"Produzido por\"", razao: "Razão social", cnpj: "CNPJ", composicao: "Composição do fio",
  tamanho: "Tamanho", simbolos: "Símbolos de cuidado", cuidados: "Texto de cuidados", origem: "Origem (Feito no Brasil)",
};
const B0 = { on: true, face: "externa", align: "c", fs: 0, neg: false, caixa: "normal", antes: 0, depois: 0, texto: "", fmt: "tamanho", larg: 55 } as BlocoCfg;
/** Padrão = etiqueta atual da Big Tricot (foto). O botão "Voltar ao padrão da foto" restaura isto (mantém a medida e o fornecedor). */
export const PADRAO_FOTO: ModeloComp = {
  blocos: {
    logo: { ...B0 }, produzido: { ...B0, neg: true, caixa: "alta", texto: "PRODUZIDO POR:" }, razao: { ...B0 }, cnpj: { ...B0, texto: "CNPJ:" },
    composicao: { ...B0, neg: true, caixa: "alta" }, tamanho: { ...B0, face: "interna", neg: true, caixa: "alta" }, simbolos: { ...B0, face: "interna" },
    origem: { ...B0, face: "interna", caixa: "alta", texto: "Feito no Brasil" }, cuidados: { ...B0, face: "interna", on: false },
  },
  ordem: [...BLOCOS], fonte: "condensada", espelhar: true,
  simbolos: { lavagem: "mao", alvejamento: "sim", secagem: "nao", secagem2: "varal", passadoria: "nao", profissional: "nao" },
  fornecedor: { razao: "", cnpj: "37177019000118" }, medida: { w: 32, l: 75, modo: "fita" }, colunas: 1, orientacao: 0, dobra: 50, costura: 2, guia: false, limiar: 140,
};
export const ORIGENS = ["Indústria Brasileira", "Fabricado no Brasil", "Feito no Brasil"];
export const GRUPOS: { id: GrupoSimbolo; nome: string; opcoes: { id: string; nome: string }[] }[] = [
  { id: "lavagem", nome: "Lavagem", opcoes: [{ id: "", nome: "Nenhum" }, { id: "nao", nome: "Não lavar" }, { id: "mao", nome: "Lavar à mão" }, { id: "m30", nome: "Máquina até 30 °C" }, { id: "m40", nome: "Máquina até 40 °C" }, { id: "m60", nome: "Máquina até 60 °C" }, { id: "d30", nome: "Delicado até 30 °C" }, { id: "dd30", nome: "Muito delicado até 30 °C" }] },
  { id: "alvejamento", nome: "Alvejamento", opcoes: [{ id: "", nome: "Nenhum" }, { id: "nao", nome: "Não alvejar" }, { id: "sim", nome: "Alvejar permitido" }, { id: "nao_cloro", nome: "Só sem cloro" }] },
  { id: "secagem", nome: "Secagem", opcoes: [{ id: "", nome: "Nenhum" }, { id: "nao", nome: "Não secar" }, { id: "nao_tambor", nome: "Não secar em máquina" }, { id: "tambor_baixa", nome: "Tambor, temperatura baixa" }, { id: "tambor", nome: "Tambor, temperatura normal" }, { id: "varal", nome: "Secar no varal" }, { id: "plano", nome: "Secar na horizontal" }] },
  { id: "secagem2", nome: "Secagem (2º símbolo)", opcoes: [{ id: "", nome: "Nenhum" }, { id: "nao", nome: "Não secar" }, { id: "nao_tambor", nome: "Não secar em máquina" }, { id: "tambor_baixa", nome: "Tambor, temperatura baixa" }, { id: "tambor", nome: "Tambor, temperatura normal" }, { id: "varal", nome: "Secar no varal" }, { id: "plano", nome: "Secar na horizontal" }] },
  { id: "passadoria", nome: "Passadoria", opcoes: [{ id: "", nome: "Nenhum" }, { id: "nao", nome: "Não passar" }, { id: "baixa", nome: "Baixa (110 °C)" }, { id: "media", nome: "Média (150 °C)" }, { id: "alta", nome: "Alta (200 °C)" }] },
  { id: "profissional", nome: "Limpeza profissional", opcoes: [{ id: "", nome: "Nenhum" }, { id: "nao", nome: "Não limpar a seco" }, { id: "P", nome: "Limpeza a seco (P)" }, { id: "F", nome: "Limpeza a seco (F)" }] },
];

// ── Símbolos (viewBox 24×24, traço preto) ───────────────────────────────────────────────────────────────
const X = '<path d="M3 3L21 21M21 3L3 21"/>';
const TUB = '<path d="M3 8h18l-2.4 11.5a1 1 0 0 1-1 .8H6.4a1 1 0 0 1-1-.8z"/><path d="M5.5 11.6q1.6-1.4 3.2 0t3.2 0t3.2 0t3.2 0"/>';
const num = (n: string) => `<text x="12" y="17.3" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-size="6.2" font-weight="700" fill="#000" stroke="none">${n}</text>`;
const barras = (n: number) => Array.from({ length: n }, (_, i) => `<path d="M5 ${22.2 + i * 1.7}h14"/>`).join("");
const IRON = '<path d="M3 16.5h17.5c.4-5-3-9-8-9H7.6L3 16.5z"/>';
const pontos = (n: number, cx = 12, cy = 12) => Array.from({ length: n }, (_, i) => `<circle cx="${cx + (i - (n - 1) / 2) * 3}" cy="${cy}" r="0.95" fill="#000" stroke="none"/>`).join("");
const SIMB: Record<string, string> = {
  "lavagem:nao": TUB + X,
  "lavagem:mao": TUB + '<path d="M9.2 17.2v-3.6M11 17.2v-4.6M12.8 17.2v-4.6M14.6 17.2v-3.6"/>',
  "lavagem:m30": TUB + num("30"), "lavagem:m40": TUB + num("40"), "lavagem:m60": TUB + num("60"),
  "lavagem:d30": TUB + num("30") + barras(1), "lavagem:dd30": TUB + num("30") + barras(2),
  "alvejamento:sim": '<path d="M12 3.5L21.5 20.5h-19z"/>',
  "alvejamento:nao": '<path d="M12 3.5L21.5 20.5h-19z"/>' + X,
  "alvejamento:nao_cloro": '<path d="M12 3.5L21.5 20.5h-19z"/><path d="M8 18l8-8M12 18l4-5"/>',
  "secagem:nao": '<rect x="3" y="3" width="18" height="18"/>' + X,
  "secagem:nao_tambor": '<rect x="3" y="3" width="18" height="18"/><circle cx="12" cy="12" r="6.6"/>' + X,
  "secagem:tambor_baixa": '<rect x="3" y="3" width="18" height="18"/><circle cx="12" cy="12" r="6.6"/>' + pontos(1),
  "secagem:tambor": '<rect x="3" y="3" width="18" height="18"/><circle cx="12" cy="12" r="6.6"/>' + pontos(2),
  "secagem:varal": '<rect x="3" y="3" width="18" height="18"/><path d="M12 3v18"/>',
  "secagem:plano": '<rect x="3" y="3" width="18" height="18"/><path d="M5 12h14"/>',
  "passadoria:nao": IRON + X, "passadoria:baixa": IRON + pontos(1, 12, 12.6), "passadoria:media": IRON + pontos(2, 12, 12.6), "passadoria:alta": IRON + pontos(3, 12, 12.6),
  "profissional:nao": '<circle cx="12" cy="12" r="8.6"/>' + X,
  "profissional:P": '<circle cx="12" cy="12" r="8.6"/><text x="12" y="16" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-size="11" font-weight="700" fill="#000" stroke="none">P</text>',
  "profissional:F": '<circle cx="12" cy="12" r="8.6"/><text x="12" y="16" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-size="11" font-weight="700" fill="#000" stroke="none">F</text>',
};
/** SVG de um símbolo (grupo + opção). Vazio se não há símbolo escolhido. `px` = lado em pixels (ou "Xmm"). */
export function svgSimbolo(grupo: string, opcao: string, lado: string | number = 24): string {
  const d = SIMB[`${grupo === "secagem2" ? "secagem" : grupo}:${opcao}`];
  if (!d) return "";
  const l = typeof lado === "number" ? `${lado}px` : lado;
  return `<svg class="sm" width="${l}" height="${l}" viewBox="0 0 24 25.5" fill="none" stroke="#000" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" xmlns="http://www.w3.org/2000/svg">${d}</svg>`;
}
export const GRUPOS_ORDEM: GrupoSimbolo[] = ["lavagem", "alvejamento", "secagem", "secagem2", "passadoria", "profissional"];

// ── Logo em PRETO E BRANCO (1 bit) para a térmica ────────────────────────────────────────────────────────
/** Carrega a imagem do logo e devolve um PNG de 1 bit (preto/branco) pelo limiar (0–255), sem distorcer a proporção.
 *  Transparente vira branco. `larguraMm` define a resolução (≈ 12 pontos por mm = 300 dpi). */
export type OpcLogo = { corte?: { t: number; r: number; b: number; l: number } | null; contraste?: number; dpi?: number };
// SVG sem largura/altura: o navegador usa 300x150 e distorce. Aqui se acrescenta o tamanho a partir do viewBox.
async function svgDimensionado(blob: Blob): Promise<Blob> {
  const t = await blob.text(); const m = t.match(/viewBox\s*=\s*"([\d.\s,-]+)"/i); if (!m) return blob;
  const v = m[1].split(/[\s,]+/).map(Number); if (v.length < 4 || !(v[2] > 0) || !(v[3] > 0)) return blob;
  const W = 1200, H = Math.round((1200 * v[3]) / v[2]);
  const novo = t.replace(/<svg\b([^>]*)>/i, (_x, at: string) => "<svg" + at.replace(/\s(width|height)\s*=\s*"[^"]*"/gi, "") + ` width="${W}" height="${H}">`);
  return new Blob([novo], { type: "image/svg+xml" });
}
export async function logoPretoBranco(src: string | Blob, limiar: number, larguraMm = 30, opc: OpcLogo = {}): Promise<{ url: string; w: number; h: number } | null> {
  try {
    let fonte: string | Blob = src; if (typeof src !== "string" && /svg/i.test(src.type)) fonte = await svgDimensionado(src);
    const url = typeof fonte === "string" ? fonte : URL.createObjectURL(fonte);
    const img = await new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
    const c = opc.corte || { t: 0, r: 0, b: 0, l: 0 };
    const sx = Math.round((img.naturalWidth * c.l) / 100), sy = Math.round((img.naturalHeight * c.t) / 100);
    const sw = Math.max(1, Math.round(img.naturalWidth * (1 - (c.l + c.r) / 100))), sh = Math.max(1, Math.round(img.naturalHeight * (1 - (c.t + c.b) / 100)));
    const ppmm = (opc.dpi || 300) / 25.4;
    const w = Math.max(40, Math.round(larguraMm * ppmm)); const h = Math.max(1, Math.round(sh * (w / sw)));
    const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    const cx = cv.getContext("2d"); if (!cx) return null;
    cx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
    const px = cx.getImageData(0, 0, w, h); const d = px.data;
    const ct = Math.max(-100, Math.min(100, opc.contraste || 0)); const fc = (259 * (ct + 255)) / (255 * (259 - ct));
    const lumDe = (i: number) => { const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; return ct ? Math.max(0, Math.min(255, (l - 128) * fc + 128)) : l; };
    // Descobre o que é TINTA e o que é FUNDO (o logo pode vir escuro sobre branco, claro sobre transparente ou claro sobre escuro):
    // - com fundo transparente: a tinta é tudo o que é opaco (logo claro/branco vira preto; logo escuro respeita o limiar);
    // - sem transparência: o fundo é a cor das bordas; fundo escuro inverte (tinta = o que é mais claro).
    let transp = 0, op = 0, somaOp = 0;
    for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 40) transp++; else if (d[i + 3] > 200) { op++; somaOp += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; } }
    const comTransp = transp / (d.length / 4) > 0.05;
    const logoClaro = op > 0 && somaOp / op > 170;
    let fundoEscuro = false;
    if (!comTransp) { let sb = 0, nb = 0; const bd = (x: number, y: number) => { const i = (y * w + x) * 4; sb += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; nb++; }; for (let x = 0; x < w; x++) { bd(x, 0); bd(x, h - 1); } for (let y = 0; y < h; y++) { bd(0, y); bd(w - 1, y); } fundoEscuro = sb / nb < 110; }
    for (let i = 0; i < d.length; i += 4) {
      let tinta: boolean;
      if (comTransp) tinta = d[i + 3] >= 128 && (logoClaro || lumDe(i) < limiar);
      else tinta = fundoEscuro ? lumDe(i) > 255 - limiar : lumDe(i) < limiar;
      const v = tinta ? 0 : 255; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
    }
    cx.putImageData(px, 0, 0);
    if (typeof fonte !== "string") URL.revokeObjectURL(url);
    return { url: cv.toDataURL("image/png"), w, h };
  } catch { return null; }
}

// ── A etiqueta ────────────────────────────────────────────────────────────────────────────────────────
export type DadosEtq = { composicao: string | null; modelo: string; tamanho: string | null };
export type OpcoesRender = {
  modelo: ModeloComp; marcaNome: string; logo: { url: string; w: number; h: number } | null;
  fornecedor: { razao: string; cnpj: string }; medida: { w: number; l: number }; mostrarGuia: boolean; marcador?: string;
};
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const cnpjBonito = (d: string) => { const x = d.replace(/\D/g, ""); return x.length === 14 ? x.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : x; };
/** Tamanho da PÁGINA impressa (mm) para a medida e a orientação escolhidas. */
export function paginaEtq(medida: { w: number; l: number }, orientacao: 0 | 90) { return orientacao === 90 ? { pw: medida.w, ph: medida.l } : { pw: medida.l, ph: medida.w }; }

const REL: Record<BlocoId, number> = { logo: 1, produzido: 0.9, razao: 0.9, cnpj: 0.9, composicao: 1.05, tamanho: 0.9, simbolos: 1, origem: 0.9, cuidados: 0.9 };
const ALINHA = { e: "left", c: "center", d: "right" } as const;
const CJ = { e: "flex-start", c: "center", d: "flex-end" } as const;
function bloco(k: BlocoId, e: DadosEtq, o: OpcoesRender): string {
  const m = o.modelo, c = m.blocos[k];
  if (!c || !c.on) return "";
  const mg = `margin-top:${c.antes}mm;margin-bottom:${c.depois}mm;`;
  const cx = (t: string) => (c.caixa === "alta" ? t.toUpperCase() : c.caixa === "baixa" ? t.toLowerCase() : t);
  const txt = (t: string, nw: boolean) => { const v = cx(t).trim(); if (!v) return ""; return `<div class="t b${nw ? " nw" : ""}" data-b="${k}"${c.fs > 0 ? " data-fix=\"1\"" : ""} style="${mg}text-align:${ALINHA[c.align]};font-size:${c.fs > 0 ? c.fs + "pt" : REL[k] + "em"};font-weight:${c.neg ? 800 : 400}">${esc(v).replace(/\n/g, "<br>")}</div>`; };
  if (k === "logo") return o.logo ? `<img class="logo" data-b="logo" src="${o.logo.url}" alt="${esc(o.marcaNome)}" data-r="${o.logo.w / o.logo.h}" data-l="${c.larg}" style="${mg}align-self:${CJ[c.align]};width:${c.larg}%;aspect-ratio:${o.logo.w}/${o.logo.h}"/>` : txt(o.marcaNome, true);
  if (k === "produzido") return txt(c.texto, true);
  if (k === "razao") { const r = o.fornecedor.razao.trim(); return r ? txt((c.texto ? c.texto + " " : "") + r, true) : ""; }
  if (k === "cnpj") { const n = cnpjBonito(o.fornecedor.cnpj); return n ? txt(c.texto + n, true) : ""; }
  if (k === "composicao") return e.composicao ? txt((c.texto ? c.texto + " " : "") + e.composicao, false) : "";
  if (k === "tamanho") { const t = (c.fmt === "modelo_tamanho" ? [e.modelo, e.tamanho] : [e.tamanho || e.modelo]).filter(Boolean).join(" · "); return t ? txt((c.texto ? c.texto + " " : "") + t, true) : ""; }
  if (k === "cuidados") return txt(c.texto, false);
  if (k === "origem") return txt(c.texto, true);
  const sy = GRUPOS_ORDEM.map((g) => svgSimbolo(g, m.simbolos[g], "var(--sm)")).filter(Boolean).join("");
  return sy ? `<div class="sy" data-b="simbolos" style="${mg}justify-content:${CJ[c.align]}">${sy}</div>` : "";
}

/** Tamanho (mm) da página de UMA etiqueta para o modelo e a medida. */
export function dimsEtq(m: ModeloComp, medida: { w: number; l: number }) { const L = m.medida.modo === "face" ? medida.l * 2 : medida.l; return m.orientacao === 0 ? { pw: medida.w, ph: L } : { pw: L, ph: medida.w }; }
/** Envolve o HTML de uma etiqueta ampliada (sem CSS zoom, que atrapalha a medição). */
export function ampliar(html: string, d: { pw: number; ph: number }, z: number) { const k = 3.7795 * z; return `<div class="et-comp-un" style="width:${d.pw * k}px;height:${d.ph * k}px"><div style="transform:scale(${z});transform-origin:0 0;width:${d.pw}mm;height:${d.ph}mm">${html}</div></div>`; }
/** HTML de UMA etiqueta. Orientação 0 = em pé (faces EMPILHADAS no comprimento, texto reto na largura — como a etiqueta real);
 *  90 = deitada (faces lado a lado). Duas faces separadas pela linha de dobra; o texto de uma face nunca passa para a outra;
 *  margem de costura nas pontas. "Espelhar" repete o mesmo conteúdo nas duas pontas da fita (como a etiqueta que a Big já usa). */
export function htmlEtiquetaComposicao(e: DadosEtq, o: OpcoesRender): string {
  const m = o.modelo; const w = o.medida.w;
  const L = m.medida.modo === "face" ? o.medida.l * 2 : o.medida.l; // comprimento total da fita aberta
  const vert = m.orientacao === 0;
  const pw = vert ? w : L, ph = vert ? L : w;
  const f1 = L * (m.dobra / 100), f2 = L - f1;
  const cs = Math.max(0, m.costura), gap = 0.8, lat = 1.0;
  const face = (qual: "externa" | "interna", ini: number, tam: number, padIni: number, padFim: number) => {
    const itens = m.ordem.filter((k) => m.espelhar || m.blocos[k].face === qual).map((k) => bloco(k, e, o)).filter(Boolean).join("");
    const pos = vert ? `top:${ini}mm;left:0;height:${tam}mm;width:100%;padding:${padIni}mm ${lat}mm ${padFim}mm ${lat}mm` : `left:${ini}mm;top:0;width:${tam}mm;height:100%;padding:${lat}mm ${padFim}mm ${lat}mm ${padIni}mm`;
    return `<div class="face" style="${pos}"><div class="fit">${itens}</div></div>`;
  };
  const linha = vert ? `top:${f1}mm;left:0;right:0;border-top:.25mm dashed #000` : `left:${f1}mm;top:0;bottom:0;border-left:.25mm dashed #000`;
  return `<div class="pgc" style="width:${pw}mm;height:${ph}mm"><div class="cx f-${m.fonte}" style="width:${pw}mm;height:${ph}mm">${face("externa", 0, f1, cs, gap)}${face("interna", f1, f2, gap, cs)}<div class="dobra${o.mostrarGuia ? "" : " so-prev"}" style="${linha}"></div>${o.marcador ? `<div class="marc">${esc(o.marcador)}</div>` : ""}</div></div>`;
}
export const CSS_COMPOSICAO = `.pgc{position:relative;overflow:hidden;background:#fff}
.pgc .cx{position:relative;overflow:hidden;color:#000;background:#fff;--sm:4.6mm;font-family:"Arial Narrow","Roboto Condensed","Liberation Sans Narrow",Arial,Helvetica,sans-serif;font-stretch:condensed}
.pgc .cx.f-normal{font-family:Arial,Helvetica,sans-serif;font-stretch:normal}
.pgc .cx.f-serifa{font-family:Georgia,"Times New Roman",Times,serif;font-stretch:normal}
.pgc .face{position:absolute;box-sizing:border-box;overflow:hidden;display:flex;align-items:center;justify-content:center}
.pgc .fit{display:flex;flex-direction:column;align-items:stretch;justify-content:center;gap:.5mm;width:100%;font-size:7.5pt;line-height:1.1}
.pgc .logo{display:block;max-width:100%;object-fit:contain;image-rendering:pixelated}
.pgc .t{width:100%;word-break:break-word}.pgc .nw{white-space:nowrap}
.pgc .sy{display:flex;flex-wrap:nowrap;gap:.3mm;align-items:center}.pgc .sm{width:var(--sm);height:var(--sm);display:block;flex:0 0 auto}
.pgc .dobra{position:absolute;width:0}
.pgc .marc{position:absolute;right:.6mm;top:.3mm;font-size:5pt;font-weight:800;color:#000;background:#fff;border:.2mm solid #000;padding:0 .6mm;z-index:3}
@media print{.pgc .so-prev{display:none}.pgc .marc{display:none}}`;

/** Reduz a fonte e os símbolos de cada face até caber, sem cortar (roda na prévia e dentro da impressão). */
export function ajustarFaces(raiz: ParentNode) {
  raiz.querySelectorAll<HTMLElement>(".cx").forEach((cx) => {
    const faces = Array.from(cx.querySelectorAll<HTMLElement>(".face"));
    const fis = faces.map((f) => f.firstElementChild as HTMLElement);
    const syOk = () => fis.every((fi) => Array.from(fi.querySelectorAll<HTMLElement>(".sy")).every((h) => !h.firstElementChild || parseFloat(getComputedStyle(h.firstElementChild as Element).width) * h.children.length + (h.children.length - 1) * 1.2 <= (h.parentElement as HTMLElement).clientWidth + 1));
    const altOk = () => faces.every((f, i) => { const c = getComputedStyle(f); const ks = Array.from(fis[i].children) as HTMLElement[]; const alt = ks.reduce((t, k) => t + k.offsetHeight, 0) + Math.max(0, ks.length - 1) * 2; return alt <= f.clientHeight - parseFloat(c.paddingTop) - parseFloat(c.paddingBottom) + 1; });
    const larOk = () => fis.every((fi) => Array.from(fi.querySelectorAll<HTMLElement>(".t")).every((t) => t.scrollWidth <= t.clientWidth + 1));
    let sm = 4.6, fsz = 7.5, lg = 1, g = 0, g2 = 0, g3 = 0;
    const apply = () => { cx.style.setProperty("--sm", sm + "mm"); fis.forEach((fi) => (fi.style.fontSize = fsz + "pt")); cx.querySelectorAll<HTMLElement>(".logo").forEach((i) => { const w = ((i.parentElement as HTMLElement).clientWidth * Number(i.dataset.l || 55)) / 100 * lg; i.style.width = w.toFixed(1) + "px"; i.style.height = (w / Number(i.dataset.r || 1)).toFixed(1) + "px"; }); };
    apply();
    while (!syOk() && sm > 2.2 && g++ < 80) { sm -= 0.1; apply(); }       // 1º os símbolos (largura da face)
    while ((!larOk() || !altOk()) && fsz > 3.2 && g2++ < 160) { fsz -= 0.2; if (!altOk() && sm > 2.4) sm -= 0.1; apply(); } // 2º o texto
    while (!altOk() && lg > 0.2 && g3++ < 240) { lg -= 0.04; apply(); }      // último recurso: o logo encolhe (nunca corta nem distorce)
  });
}
