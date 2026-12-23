import { escrita } from "./escrita";
import { codigoVisivel } from "./identificacao";
// Gera o PDF de produção/pronta-entrega no padrão Big Tricot (pdf-lib, roda no Worker).
import {
  PDFDocument,
  StandardFonts,
  rgb,
  pushGraphicsState,
  popGraphicsState,
  moveTo,
  lineTo,
  closePath,
  appendBezierCurve,
  clip,
  endPath,
  type PDFFont,
  type PDFPage,
  type PDFImage,
} from "pdf-lib";
import qrcode from "qrcode-generator";
import type { Bloco, TasselRomaneio, RomaneioCostura } from "./classificar";
import { LOGO_BT_PNG, LOGO_BT_ASPECT } from "./brand";

const A4W = 595.28;
const A4H = 841.89;

function hx(h: string) {
  const n = parseInt(h.replace("#", ""), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}
const NAVY = hx("#22416b"),
  GOLD = hx("#c2a05a"),
  GREEN = hx("#1f7a4d"),
  GREY = hx("#eef0f3"),
  REDC = hx("#c0392b"),
  QBLUE = hx("#1d4ed8"),
  INK = hx("#111827"),
  MUTE = hx("#94a3b8"),
  WHITE = hx("#ffffff"),
  LINEC = hx("#e5e7eb");
const SW: Record<string, string> = {
  ROMENIA: "#7a5230", TERRACOTA: "#c2693f", AREIA: "#d9c7a0", GEADA: "#e6ecee",
  TORNADO: "#6b7280", "BEGE NOVO": "#d8c1a0", AVELA: "#b0894f", "VERDE MATA": "#3c5a3c",
  MARE: "#3f6f8f", "MARÉ": "#3f6f8f", MARINHO: "#1e2a52", MOSTARDA: "#c8a22a", CACAU: "#5b3a29",
  COLMEIA: "#d8a23f", COBRE: "#b5651d", "OFF-WHITE": "#f4efe3", "OFF WHITE": "#f4efe3",
};

/** Nome fantasia em destaque + razão social logo abaixo (padrão único do sistema). Sem fantasia, o nome do pedido segue como destaque. */
export function identCliente(p: { cliente: string; razaoSocial?: string; fantasia?: string }): { fantasia: string; razao: string } {
  const f = (p.fantasia && /[^\s\-\u2013\u2014_.*\/\\0]/.test(p.fantasia) && p.fantasia.trim().length > 1 ? p.fantasia : p.cliente || "").trim();
  const r = (p.razaoSocial || "").trim();
  return { fantasia: f, razao: r && r.toLowerCase() !== f.toLowerCase() ? r : "" };
}

/** CNPJ/CPF com máscara (só dígitos viram 00.000.000/0000-00 ou 000.000.000-00). */
// O aviso de acréscimo ("· juros 5%") NUNCA aparece para o cliente: sai da forma de pagamento nos PDFs,
// inclusive nos pedidos antigos que já foram gravados com esse texto.
export function semAvisoJuros(v?: string | null): string {
  return String(v ?? "").replace(/\s*[·\-–|,;(]*\s*juros\s*(?:de\s*)?[\d.,]*\s*%\)?/gi, "").replace(/\s{2,}/g, " ").replace(/[\s·\-–|,;]+$/, "").trim();
}
export function docFmt(v?: string | null): string {
  const raw = String(v || "").trim(); const d = raw.replace(/\D/g, "");
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  return raw;
}
/** Cabeçalho compacto: razão social primeiro (é o que mais se usa); embaixo, fantasia e CNPJ (redes têm razões diferentes com a mesma fantasia). */
export function identCompacto(p: { cliente: string; razaoSocial?: string; fantasia?: string; cnpj?: string }): { principal: string; sub: string } {
  const ic = identCliente(p); const doc = docFmt(p.cnpj);
  if (!ic.razao) return { principal: ic.fantasia, sub: doc ? "CNPJ: " + doc : "" };
  return { principal: ic.razao, sub: ["Fantasia: " + ic.fantasia, doc ? "CNPJ: " + doc : ""].filter(Boolean).join("  ·  ") };
}

export interface PedidoInfo {
  cliente: string;
  fantasia?: string; // nome fantasia do cadastro (destaque); a razão social vem em razaoSocial
  representante: string;
  numero: string; // código principal — código pai (OP-xxxx) ou número do pedido único
  pedidos?: string; // números originais quando é OP consolidada (ex.: "3756, 3768")
  emissao: string;
  entrega: string;
  observacao?: string; // exibida em VERMELHO no cabeçalho
  // Dados do cliente para o cabeçalho da Ordem de Produção (opcionais).
  razaoSocial?: string; // razão social: sai numa linha própria logo abaixo do nome fantasia
  cnpj?: string;
  telefone?: string;
  endereco?: string; // logradouro, número - complemento - bairro (uma linha)
  cep?: string;
  cidadeUf?: string; // "Cidade - UF"
  // Extras do PDF do CATÁLOGO/loja (opcionais — não aparecem na produção/interno).
  formaPagamento?: string; // forma de pagamento escolhida na loja
  descontoPct?: number;    // desconto (0 a 5%) escolhido pelo representante: o fechamento mostra valor cheio, % e valor com desconto
  statusLabel?: string; // situação do pedido (ex.: "Enviado para a Big Tricot")
  whatsapp?: string; // contato da Big no rodapé (só dígitos)
}

// Quebra um texto em linhas que cabem em `maxW` (pdf-lib não tem wrap automático).
// Também quebra PALAVRAS muito longas (sem espaços) caractere a caractere.
function wrap(s: string, font: PDFFont, size: number, maxW: number): string[] {
  const linhas: string[] = [];
  let atual = "";
  const fechar = () => {
    if (atual) {
      linhas.push(atual);
      atual = "";
    }
  };
  for (let p of s.split(/\s+/).filter(Boolean)) {
    // palavra maior que a largura → corta em pedaços que cabem
    while (font.widthOfTextAtSize(p, size) > maxW) {
      fechar();
      let i = 1;
      while (i < p.length && font.widthOfTextAtSize(p.slice(0, i + 1), size) <= maxW) i++;
      linhas.push(p.slice(0, i));
      p = p.slice(i);
    }
    if (!p) continue;
    const tent = atual ? `${atual} ${p}` : p;
    if (font.widthOfTextAtSize(tent, size) > maxW && atual) {
      linhas.push(atual);
      atual = p;
    } else {
      atual = tent;
    }
  }
  fechar();
  return linhas;
}

// Trunca com reticências para caber em `maxW` (evita estourar o cabeçalho).
function fit(s: string, font: PDFFont, size: number, maxW: number): string {
  if (font.widthOfTextAtSize(s, size) <= maxW) return s;
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (font.widthOfTextAtSize(s.slice(0, mid) + "…", size) <= maxW) lo = mid;
    else hi = mid - 1;
  }
  return s.slice(0, lo).trimEnd() + "…";
}

function geradoEm(): string {
  const d = new Date(Date.now() - 3 * 3600 * 1000); // ~horário de Brasília (UTC-3)
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}, ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

// Desenha uma imagem recortada em CÍRCULO — a "bolinha" da cor com a FOTO real do tecido
// (center-crop/cover pra não distorcer). cx/cy já em coordenadas do PDF (y pra cima).
function drawCircleImage(page: PDFPage, img: PDFImage, cx: number, cy: number, r: number): void {
  const k = 0.5522847498 * r; // constante mágica do círculo com bézier
  page.pushOperators(
    pushGraphicsState(),
    moveTo(cx + r, cy),
    appendBezierCurve(cx + r, cy + k, cx + k, cy + r, cx, cy + r),
    appendBezierCurve(cx - k, cy + r, cx - r, cy + k, cx - r, cy),
    appendBezierCurve(cx - r, cy - k, cx - k, cy - r, cx, cy - r),
    appendBezierCurve(cx + k, cy - r, cx + r, cy - k, cx + r, cy),
    clip(),
    endPath()
  );
  const s = Math.max((2 * r) / img.width, (2 * r) / img.height); // cobre o círculo
  const w = img.width * s;
  const h = img.height * s;
  page.drawImage(img, { x: cx - w / 2, y: cy - h / 2, width: w, height: h });
  page.pushOperators(popGraphicsState());
  page.drawCircle({ x: cx, y: cy, size: r, borderColor: hx("#94a3b8"), borderWidth: 0.7 });
}

// Desenha uma imagem recortada num RETÂNGULO (cover/center-crop) — a miniatura do PRODUTO.
// x/y em coordenadas do PDF (y pra cima, canto inferior-esquerdo do retângulo).
function drawRectImage(page: PDFPage, img: PDFImage, x: number, y: number, w: number, h: number): void {
  page.pushOperators(
    pushGraphicsState(),
    moveTo(x, y),
    lineTo(x + w, y),
    lineTo(x + w, y + h),
    lineTo(x, y + h),
    closePath(),
    clip(),
    endPath()
  );
  const s = Math.max(w / img.width, h / img.height);
  const dw = img.width * s;
  const dh = img.height * s;
  page.drawImage(img, { x: x + (w - dw) / 2, y: y + (h - dh) / 2, width: dw, height: dh });
  page.pushOperators(popGraphicsState());
}

// Rodapé de todas as páginas do arquivo já montado: pedido e "Página X de Y".
export async function numerarPaginas(bytes: Uint8Array, rotulo: string): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes);
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    const txt = `${rotulo ? rotulo + " · " : ""}Página ${i + 1} de ${pages.length}`;
    p.drawText(txt, { x: p.getWidth() - 34 - reg.widthOfTextAtSize(txt, 8.5), y: 18, size: 8.5, font: reg, color: rgb(0.42, 0.45, 0.5) });
  });
  return doc.save();
}

// Junta vários PDFs (um por parte) num único arquivo de várias páginas — usado na PRÉVIA.
export async function mergePdfs(lista: Uint8Array[]): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  for (const bytes of lista) {
    const src = await PDFDocument.load(bytes);
    const pages = await out.copyPages(src, src.getPageIndices());
    for (const p of pages) out.addPage(p);
  }
  return out.save();
}

export async function gerarPdfParte(
  parteLabel: string,
  subtitulo: string,
  banda: "gold" | "green",
  ped: PedidoInfo,
  blocos: Bloco[],
  cores: Record<string, { hex?: string; foto?: Uint8Array }> = {}, // nome(maiúsculo) -> cor visual
  modo: "producao" | "revisao" = "producao", // "revisao" troca ENVIADO/PASSADORIA por SEPARADO/REVISADO
  semCabecalho = false // 2ª parte em diante no MESMO arquivo: sem repetir o cabeçalho, só o título da parte
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bld = await doc.embedFont(StandardFonts.HelveticaBold);
  let logoImg: PDFImage | null = null;
  try {
    logoImg = await doc.embedPng(LOGO_BT_PNG);
  } catch {
    logoImg = null; // sem logo: cai no texto "BIG TRICOT"
  }

  // pré-embute as fotos das cores (quando houver)
  const fotos = new Map<string, PDFImage>();
  for (const [k, v] of Object.entries(cores)) {
    if (!v.foto || v.foto.length < 4) continue;
    try {
      const img = v.foto[0] === 0x89 && v.foto[1] === 0x50 ? await doc.embedPng(v.foto) : await doc.embedJpg(v.foto);
      fotos.set(k, img);
    } catch {
      /* imagem inválida: ignora, cai no hex */
    }
  }
  const bandaColor = banda === "green" ? GREEN : GOLD;
  const bandaTxt = banda === "green" ? WHITE : hx("#3a2f12");

  const M = 34;
  const ix = M;
  const iw = A4W - 2 * M;
  const qx = ix + iw * 0.52;

  let page = doc.addPage([A4W, A4H]);
  const T = (s: string, x: number, yTop: number, size: number, f: PDFFont, c = INK) =>
    page.drawText(s, { x, y: A4H - yTop, size, font: f, color: c });
  const TR = (s: string, xr: number, yTop: number, size: number, f: PDFFont, c = INK) =>
    page.drawText(s, { x: xr - f.widthOfTextAtSize(s, size), y: A4H - yTop, size, font: f, color: c });
  const R = (x: number, yTop: number, w: number, h: number, c = INK) =>
    page.drawRectangle({ x, y: A4H - yTop - h, width: w, height: h, color: c });
  const RB = (x: number, yTop: number, w: number, h: number, c: ReturnType<typeof rgb>, bw = 1) =>
    page.drawRectangle({ x, y: A4H - yTop - h, width: w, height: h, borderColor: c, borderWidth: bw });
  const L = (x1: number, y1: number, x2: number, c: ReturnType<typeof rgb>, th = 1) =>
    page.drawLine({ start: { x: x1, y: A4H - y1 }, end: { x: x2, y: A4H - y1 }, thickness: th, color: c });
  const Circle = (cx: number, cyTop: number, r: number, c: ReturnType<typeof rgb>) =>
    page.drawCircle({ x: cx, y: A4H - cyTop, size: r, color: c, borderColor: hx("#94a3b8"), borderWidth: 0.7 });

  function header(): number {
    const bh = 88;
    R(0, 0, A4W, bh, NAVY);
    // Logotipo da marca (branco) no lugar do nome "BIG TRICOT".
    if (logoImg) {
      const lh = 40;
      const lw = lh * LOGO_BT_ASPECT;
      page.drawImage(logoImg, { x: ix, y: A4H - (bh - lh) / 2 - lh, width: lw, height: lh });
    } else {
      T("BIG TRICOT", ix, 44, 24, bld, WHITE);
      T("HOME DECOR", ix + 2, 60, 8, reg, hx("#c7d2e0"));
    }
    const pw = 16 + bld.widthOfTextAtSize(parteLabel, 9);
    // Título: na PRONTA ENTREGA (banda verde) é "Romaneio de Separação", não "Ordem de Produção".
    const tituloTopo = modo === "revisao" ? "Relação de Revisão" : (banda === "green" ? "Romaneio de Separação" : "Ordem de Produção");
    // Ajusta o tamanho do título pra caber ENTRE ix+230 e o selo à direita (sem sobrepor nada).
    const tMaxW = iw - pw - 230 - 14;
    let tSize = 16; while (tSize > 11 && bld.widthOfTextAtSize(tituloTopo, tSize) > tMaxW) tSize -= 0.5;
    T(tituloTopo, ix + 230, 40, tSize, bld, WHITE);
    // Subtítulo CLIPADO pra nunca encostar/sobrepor o selo (parteLabel) à direita.
    T(fit(subtitulo, reg, 10, iw - pw - 230 - 12), ix + 230, 58, 10, reg, hx("#c7d2e0"));
    R(ix + iw - pw, 42, pw, 20, bandaColor);
    T(parteLabel, ix + iw - pw + 8, 56, 9, bld, bandaTxt);
    // "Gerado em" no rodapé da faixa (direita), longe do título — não sobrepõe mais.
    TR(`Gerado em ${geradoEm()}`, ix + iw, 80, 8, reg, hx("#8fa0b8"));
    // dados — CABEÇALHO CURTO na produção: só NOME do cliente + NÚMERO do pedido
    // (+ datas e observação, que a produção precisa). Sem CNPJ/endereço/telefone etc.
    let y = bh + 26;
    const info = (k: string, v: string, vc = INK) => {
      T(k, ix, y, 8.5, bld, MUTE);
      T(fit(v, bld, 10, iw - 140 - 4), ix + 140, y, 10, bld, vc);
      y += 20;
    };
    { const ic = identCliente(ped); if (ic.razao) { T("RAZÃO SOCIAL", ix, y, 8.5, bld, MUTE); const ls = wrap(ic.razao, bld, 9.5, iw - 144).slice(0, 2); ls.forEach((l, k) => T(l, ix + 140, y + k * 11.5, 9.5, bld, INK)); y += 9 + ls.length * 11.5; } info(ic.razao ? "FANTASIA" : "CLIENTE", ic.fantasia); if (docFmt(ped.cnpj)) info("CNPJ", docFmt(ped.cnpj)); }
    // Cidade + representante: a produção/tecelagem pede esses dois no cabeçalho.
    if (ped.representante && ped.representante.trim() && ped.representante.trim() !== "—") info("REPRESENTANTE", ped.representante);
    if (ped.cidadeUf && ped.cidadeUf.trim()) info("CIDADE", ped.cidadeUf);
    if (ped.pedidos && ped.pedidos.trim()) {
      info("CÓDIGO PAI", ped.numero);
      info("PEDIDOS", ped.pedidos);
    } else {
      info(ped.numero.includes(",") ? "PEDIDOS" : "PEDIDO", ped.numero);
    }
    T("DATAS", ix, y, 8.5, bld, MUTE);
    T(`Emissão: ${ped.emissao}`, ix + 140, y, 10, bld);
    T(`Entrega: ${ped.entrega}`, ix + 320, y, 10, bld);
    y += 20;
    // OBSERVAÇÃO em VERMELHO, logo abaixo do bloco de dados (antes dos itens).
    if (ped.observacao && ped.observacao.trim()) {
      y += 6;
      T("OBSERVAÇÃO", ix, y, 8.5, bld, MUTE);
      const linhas = wrap(ped.observacao.trim().toUpperCase(), bld, 10.5, iw - 140);
      for (const ln of linhas) {
        T(ln, ix + 140, y, 10.5, bld, REDC);
        y += 15;
      }
      y += 5;
    } else {
      y += 8;
    }
    const titulo = modo === "revisao"
      ? (banda === "green" ? "PRONTA ENTREGA — SEPARAÇÃO E REVISÃO" : "ITENS PARA REVISÃO")
      : (banda === "green" ? "ITENS — PRONTA ENTREGA" : "ITENS A PRODUZIR");
    T(titulo, ix, y, 13, bld, NAVY);
    R(ix, y + 6, iw, 2.5, NAVY);
    return y + 22;
  }

  // Páginas 2+ não repetem cabeçalho (pedido do André): o número da página e do pedido vão no rodapé.
  function headerCont(): number {
    return 40;
  }
  // 2ª parte em diante no mesmo arquivo: só o título da parte.
  function tituloParte(): number {
    T(`${parteLabel} · Pedido ${ped.numero}`, ix, 48, 13, bld, NAVY);
    R(ix, 54, iw, 2.5, NAVY);
    return 70;
  }
  // produtos em ordem alfabética (modelo, depois cor)
  blocos = [...blocos].sort((a, b) => String(a.modelo || "").localeCompare(String(b.modelo || ""), "pt", { sensitivity: "base" }) || String(a.cor || "").localeCompare(String(b.cor || ""), "pt", { sensitivity: "base" }));

  let y = semCabecalho ? tituloParte() : header();
  const total = blocos.reduce((a, b) => a + b.total, 0);

  for (const b of blocos) {
    // Linha das guias de fio (combinação de cores): "Guias: GF4 Verde · GF5 Marrom · GF6 Amarelo".
    const guiaTxt = (b.guias && b.guias.length)
      ? b.guias.map((g) => `${g.guia} ${g.cor}`).join("  ·  ")
      : "";
    const guiaH = guiaTxt ? 18 : 0;
    const blocoH = 26 + guiaH + 16 + b.sizes.length * 18 + b.sizes.filter((s) => (s.cod || "").includes("KT") && (s.cod || "").includes(" ")).length * 11 + 10;
    if (y + blocoH > A4H - 70) {
      page = doc.addPage([A4W, A4H]);
      y = headerCont();
    }
    // barra cinza
    R(ix, y, iw, 26, GREY);
    let tx = ix + 10;
    T("Modelo:", tx, y + 17, 9.5, reg, hx("#6b7280")); tx += reg.widthOfTextAtSize("Modelo:", 9.5) + 6;
    T(escrita(b.modelo), tx, y + 17, 11, bld); tx += bld.widthOfTextAtSize(escrita(b.modelo), 11) + 14;
    T("Ref:", tx, y + 17, 9.5, reg, hx("#6b7280")); tx += reg.widthOfTextAtSize("Ref:", 9.5) + 5;
    // Código COM o prefixo KT/ED quando houver (o pessoal da produção distingue PE × produção
    // pelo prefixo). codigoBase já mantém KT/ED e tira só a letra final (A/C); aqui tiramos o
    // traço solto que sobra. Produção (sem KT/ED) continua mostrando só o número.
    const refProd = (codigoBase(b.rotRef || b.ref) || "—").replace(/[\s·.\-_]+$/, "") || "—";
    T(refProd, tx, y + 17, 10, bld); tx += bld.widthOfTextAtSize(refProd, 10) + 10;
    if (b.comp) T(b.comp, tx, y + 17, 8.5, bld, REDC);
    const corKey = (b.cor || "").toUpperCase();
    const foto = fotos.get(corKey);
    if (foto) {
      // foto da cor como um quadradinho onde ficaria a bolinha
      page.drawImage(foto, { x: qx, y: A4H - (y + 7) - 13, width: 13, height: 13 });
    } else {
      Circle(qx + 6, y + 13, 6, hx(cores[corKey]?.hex || SW[corKey] || "#c9cdd3"));
    }
    T(escrita(b.cor), qx + 18, y + 17, 10.5, bld);
    TR(`Total: ${b.total} ${b.total === 1 ? "peça" : "peças"}`, ix + iw - 10, y + 17, 10, bld);
    let ry = y + 26;
    // Faixa das guias de fio (qual cor em cada guia) — só a tecelagem usa.
    if (guiaTxt) {
      R(ix, ry, iw, 18, hx("#eaf6ef"));
      const lbl = "Guias:";
      T(lbl, ix + 10, ry + 13, 8.5, bld, hx("#0a7a53"));
      const lx = ix + 10 + bld.widthOfTextAtSize(lbl, 8.5) + 8;
      const avail = ix + iw - 10 - lx;
      let gt = guiaTxt;
      while (gt.length > 1 && bld.widthOfTextAtSize(gt, 9) > avail) gt = gt.slice(0, -2);
      T(gt === guiaTxt ? gt : gt + "…", lx, ry + 13, 9, bld, hx("#14532d"));
      ry += 18;
    }
    // cabeçalho tabela — 3 colunas, cada uma com seu quadradinho:
    // QUANTIDADE PEDIDA (☐ + qtd, bem à esquerda, perto do tamanho) · ENVIADO (☐) · PASSADORIA (☐).
    const qpx = ix + iw * 0.42;    // quadradinho + quantidade (jogado p/ o lado — sobra espaço p/ produto com texto maior)
    const cEnv = ix + iw * 0.67;   // centro do 1º quadradinho (Enviado/Separado)
    const cPass = ix + iw * 0.83;  // centro do 2º quadradinho (Passadoria/Revisado)
    const GOLDLBL = hx("#8a6d2f");
    // Pronta entrega (banda verde) e revisão usam SEPARADO/REVISADO; produção usa ENVIADO/PASSADORIA.
    const peOuRev = modo === "revisao" || banda === "green";
    const lbl2 = peOuRev ? "SEPARADO" : "ENVIADO";
    const lbl3 = peOuRev ? "REVISADO" : "PASSADORIA";
    T("PRODUTO / TAMANHO", ix + 10, ry + 13, 8, bld, MUTE);
    T("QUANTIDADE PEDIDA", qpx, ry + 13, 8, bld, MUTE);
    T(lbl2, cEnv - bld.widthOfTextAtSize(lbl2, 7.5) / 2, ry + 13, 7.5, bld, GOLDLBL);
    T(lbl3, cPass - bld.widthOfTextAtSize(lbl3, 7.5) / 2, ry + 13, 7.5, bld, GOLDLBL);
    L(ix, ry + 18, ix + iw, LINEC, 1);
    ry += 18;
    for (const s of b.sizes) {
      // Sem "(com enchimento)"/"(sem enchimento)": a equipe já sabe que capa é sem enchimento.
      const prodTxt = `${(s.rot || s.tipo) ? (s.rot || s.tipo) + " " : ""}${s.tamanho}${s.tassel ? " COM TASSEL" : ""}`
        .replace(/\s*\(\s*(com|sem)\s+enchimento\s*\)\s*/gi, " ")
        .replace(/\s+/g, " ")
        .trim();
      // A composição fica logo depois do NOME do produto (Peseira 100% Acrílico 70X250), não depois do tamanho.
      // Composições diferentes no mesmo modelo/cor: mostra a de CADA linha (sem valores financeiros).
      // divergência entre código e cadastro: aviso no vão entre a quantidade e o 1º quadradinho
      if (s.conferir) T("CONFERIR TIPO", qpx + 66, ry + 14, 7, bld, REDC);
      const emBaixo = (s.cod || "").includes("KT") && (s.cod || "").includes(" "); // peças de um kit: segunda linha
      if (emBaixo) T("Peças: " + s.cod, ix + 10, ry + 25, 8.5, reg, hx("#4b5563"));
      const codTxt = s.cod && !emBaixo ? s.cod + " |" : "";
      let x0 = ix + 10;
      if (codTxt) { T(codTxt, x0, ry + 14, 8.5, bld); x0 += bld.widthOfTextAtSize(codTxt, 8.5) + 5; }
      const tipoTxt = (s.rot || s.tipo || "").replace(/\s*\(\s*(com|sem)\s+enchimento\s*\)\s*/gi, " ").replace(/\s+/g, " ").trim();
      if (s.comp && tipoTxt && prodTxt.startsWith(tipoTxt)) {
        const resto = prodTxt.slice(tipoTxt.length).trim();
        let x = x0;
        T(tipoTxt, x, ry + 14, 10, bld);
        x += bld.widthOfTextAtSize(tipoTxt, 10) + 6;
        T(s.comp, x, ry + 14, 8, bld, REDC);
        x += bld.widthOfTextAtSize(s.comp, 8) + 6;
        if (resto) T(resto, x, ry + 14, 10, bld);
      } else {
        T(prodTxt, x0, ry + 14, 10, bld);
        if (s.comp) T(s.comp, ix + 10 + bld.widthOfTextAtSize(prodTxt, 10) + 8, ry + 14, 8, bld, REDC);
      }
      RB(qpx, ry + 5, 11, 11, hx("#9aa3b2"), 1.2); // ☐ Quantidade pedida
      T(`${s.qtd} ${s.qtd === 1 ? "peça" : "peças"}`, qpx + 18, ry + 14, 10, bld, QBLUE);
      RB(cEnv - 5.5, ry + 5, 11, 11, hx("#9aa3b2"), 1.2);  // ☐ Enviado
      RB(cPass - 5.5, ry + 5, 11, 11, hx("#9aa3b2"), 1.2); // ☐ Passadoria
      L(ix, ry + 19 + (emBaixo ? 11 : 0), ix + iw, hx("#eef0f4"), 0.8);
      ry += emBaixo ? 29 : 18;
    }
    y = ry + 10;
  }

  // faixa total
  if (y + 50 > A4H - 30) {
    page = doc.addPage([A4W, A4H]);
    y = headerCont();
  }
  R(ix, y + 6, iw, 34, bandaColor);
  const rot = parteLabel === "PARTE ÚNICA" ? "QTD TOTAL" : `QTD ${parteLabel}`;
  const txt = `${rot}: ${total}`;
  page.drawText(txt, {
    x: ix + iw / 2 - bld.widthOfTextAtSize(txt, 14) / 2,
    y: A4H - (y + 6) - 23,
    size: 14,
    font: bld,
    color: bandaTxt,
  });

  return await doc.save();
}

// ── Romaneio de TASSEL — 3 vias na mesma página, só a quantidade total ───────
const money = (v: number) => {
  // "R$ 1.465,60" — com separador de milhar, pra ficar profissional no PDF do cliente.
  const [ip, dp] = Math.abs(Math.round(v * 100) / 100).toFixed(2).split(".");
  let out = "";
  for (let i = 0; i < ip.length; i++) {
    if (i > 0 && (ip.length - i) % 3 === 0) out += ".";
    out += ip[i];
  }
  return (v < 0 ? "-" : "") + "R$ " + out + "," + dp;
};

// Desenha um QR Code com o canto SUPERIOR-DIREITO em (xRight, yTop) — usado no
// romaneio para "dar baixa" pelo leitor embutido (lê o token e marca o retorno).
function drawQRTopRight(page: PDFPage, payload: string, xRight: number, yTop: number, size: number, color = INK) {
  if (!payload) return;
  // Correção "L" (baixa) → menos módulos para o mesmo dado = QR mais "solto",
  // que lê melhor mesmo pequeno (impressão digital é limpa, não precisa de redundância).
  const qr = qrcode(0, "L");
  qr.addData(payload);
  qr.make();
  const n = qr.getModuleCount();
  const cell = size / n;
  const x0 = xRight - size;
  for (let r = 0; r < n; r++) {
    for (let col = 0; col < n; col++) {
      if (qr.isDark(r, col)) {
        page.drawRectangle({ x: x0 + col * cell, y: A4H - (yTop + r * cell) - cell, width: cell + 0.3, height: cell + 0.3, color });
      }
    }
  }
}

// Código BASE: tira a LETRA do fim (A = almofada, C = capa) — ela existe só por
// limitação do cadastro no Syntech e não é relevante pro cliente/produção.
// Ex.: "1091A"/"1091C" -> "1091"; "1012" -> "1012". Código sem número fica como está.
const codigoBase = (ref: string): string => {
  const r = (ref || "").trim();
  const base = r.replace(/[A-Za-z]+$/, "");
  return base || r;
};

// Agrupa os blocos por MODELO + COR num card só (ex.: Daytona Areia Almofada 45X45
// + Daytona Areia Capa 50X50 viram UM card com 2 linhas). Compacta pedidos grandes.
// Só pro Espelho do Pedido (cliente) — a produção continua separada.
function agruparPorModeloCor(blocos: Bloco[]): Bloco[] {
  const ordem: string[] = [];
  const mapa = new Map<string, Bloco & { _refs: string[] }>();
  for (const b of blocos) {
    const k = (b.modelo || "").trim().toUpperCase() + "||" + (b.cor || "").trim().toUpperCase();
    let g = mapa.get(k);
    if (!g) {
      g = { modelo: b.modelo, ref: b.ref, comp: b.comp, cor: b.cor, sizes: [], total: 0, valorTotal: 0, guias: b.guias, _refs: [] };
      mapa.set(k, g);
      ordem.push(k);
    }
    g.sizes.push(...b.sizes);
    g.total += b.total;
    g.valorTotal = (g.valorTotal || 0) + (b.valorTotal || 0);
    if (!g.comp && b.comp) g.comp = b.comp;
    const rb = b.rotRef || codigoBase(b.ref); // só o número, sem a letra A/C (kit: nunca o código pai)
    if (rb && !g._refs.includes(rb)) g._refs.push(rb);
  }
  return ordem.map((k) => {
    const { _refs, ...g } = mapa.get(k)!;
    return { ...g, ref: _refs.join(" · ") || codigoBase(g.ref) }; // ex.: "1091" (1091A+1091C juntos)
  });
}

// ── Espelho do Pedido (CLIENTE) — documento ÚNICO, sem Parte 1/2, com valores ──
// Mesmo visual da Ordem de Produção, mas lista TODOS os itens num só PDF e mostra
// Vl Unit. / Vl Total por linha e o TOTAL do pedido em R$ (para enviar ao cliente).
export async function gerarPdfCliente(
  ped: PedidoInfo,
  blocos: Bloco[],
  cores: Record<string, { hex?: string; foto?: Uint8Array }> = {},
  fotosProduto: Record<string, Uint8Array> = {} // chave = nome do modelo em MAIÚSCULA → foto do produto
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bld = await doc.embedFont(StandardFonts.HelveticaBold);
  let logoImg: PDFImage | null = null;
  try {
    logoImg = await doc.embedPng(LOGO_BT_PNG);
  } catch {
    logoImg = null; // sem logo: cai no texto "BIG TRICOT"
  }

  // Fotos dos PRODUTOS (miniatura no card de cada modelo). Embute uma vez cada.
  const prodImgs = new Map<string, PDFImage>();
  for (const [k, bytes] of Object.entries(fotosProduto)) {
    if (!bytes || bytes.length < 4) continue;
    try {
      const img = bytes[0] === 0x89 && bytes[1] === 0x50 ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
      prodImgs.set(k, img);
    } catch {
      /* imagem inválida: ignora (card fica sem miniatura) */
    }
  }

  const fotos = new Map<string, PDFImage>();
  for (const [k, v] of Object.entries(cores)) {
    if (!v.foto || v.foto.length < 4) continue;
    try {
      const img = v.foto[0] === 0x89 && v.foto[1] === 0x50 ? await doc.embedPng(v.foto) : await doc.embedJpg(v.foto);
      fotos.set(k, img);
    } catch {
      /* imagem inválida: ignora, cai no hex */
    }
  }

  const M = 34;
  const ix = M;
  const iw = A4W - 2 * M;
  const qx = ix + iw * 0.52; // início da área da direita (cor / quantidades)
  // colunas de quantidade/valores (na metade direita)
  const cQtd = qx + 14;
  const cUnit = ix + iw * 0.78;
  const cTot = ix + iw;

  let page = doc.addPage([A4W, A4H]);
  const T = (s: string, x: number, yTop: number, size: number, f: PDFFont, c = INK) =>
    page.drawText(s, { x, y: A4H - yTop, size, font: f, color: c });
  const TR = (s: string, xr: number, yTop: number, size: number, f: PDFFont, c = INK) =>
    page.drawText(s, { x: xr - f.widthOfTextAtSize(s, size), y: A4H - yTop, size, font: f, color: c });
  const R = (x: number, yTop: number, w: number, h: number, c = INK) =>
    page.drawRectangle({ x, y: A4H - yTop - h, width: w, height: h, color: c });
  const RB = (x: number, yTop: number, w: number, h: number, c: ReturnType<typeof rgb>, bw = 1) =>
    page.drawRectangle({ x, y: A4H - yTop - h, width: w, height: h, borderColor: c, borderWidth: bw });
  const L = (x1: number, y1: number, x2: number, c: ReturnType<typeof rgb>, th = 1) =>
    page.drawLine({ start: { x: x1, y: A4H - y1 }, end: { x: x2, y: A4H - y1 }, thickness: th, color: c });
  const Circle = (cx: number, cyTop: number, r: number, c: ReturnType<typeof rgb>) =>
    page.drawCircle({ x: cx, y: A4H - cyTop, size: r, color: c, borderColor: hx("#94a3b8"), borderWidth: 0.7 });

  function header(): number {
    const bh = 94;
    R(0, 0, A4W, bh, NAVY);
    // Logotipo da marca (branco) no lugar do nome "BIG TRICOT".
    if (logoImg) {
      const lh = 42;
      const lw = lh * LOGO_BT_ASPECT;
      page.drawImage(logoImg, { x: ix, y: A4H - (bh - lh) / 2 - lh, width: lw, height: lh });
    } else {
      T("BIG TRICOT", ix, 44, 24, bld, WHITE);
      T("HOME DECOR", ix + 2, 60, 8, reg, hx("#c7d2e0"));
    }
    T("Pedido", ix + 230, 44, 17, bld, WHITE);
    T("Confirmação de pedido", ix + 230, 62, 10, reg, hx("#c7d2e0"));
    TR(`Gerado em ${geradoEm()}`, ix + iw, 36, 8.5, reg, hx("#aab8cc"));
    // Situação do pedido (só no PDF do catálogo) — pílula colorida no canto direito.
    if (ped.statusLabel && ped.statusLabel.trim()) {
      const st = ped.statusLabel.trim();
      const sw = bld.widthOfTextAtSize(st, 9) + 18;
      const ap = st.toLowerCase();
      const bg = ap.includes("aprovad") || ap.includes("fatur") ? GREEN : ap.includes("cancel") ? hx("#b4232a") : GOLD;
      const fg = bg === GOLD ? hx("#3a2f12") : WHITE;
      R(ix + iw - sw, 50, sw, 17, bg);
      T(st, ix + iw - sw + 9, 62, 9, bld, fg);
    }

    // Cabeçalho COMPACTO (2 colunas) — junta campos na mesma linha pra não ficar comprido.
    let y = bh + 24;
    const colR = ix + iw * 0.52; // início da coluna da direita
    const vL = ix + 96; // x do valor na coluna esquerda
    const vR = colR + 96; // x do valor na coluna direita
    const lab = (k: string, x: number) => T(k, x, y, 8, bld, MUTE);
    const rowFull = (k: string, v: string, c = INK) => {
      lab(k, ix);
      T(fit(v, bld, 10, ix + iw - vL), vL, y, 10, bld, c);
      y += 18;
    };
    const rowPair = (k1: string, v1: string, k2: string, v2: string) => {
      lab(k1, ix);
      T(fit(v1, bld, 10, colR - vL - 12), vL, y, 10, bld);
      if (k2) {
        lab(k2, colR);
        T(fit(v2, bld, 10, ix + iw - vR), vR, y, 10, bld);
      }
      y += 18;
    };
    // Cliente (razão social quando houver) — linha inteira (costuma ser longo).
    { const ic = identCliente(ped); if (ic.razao) { lab("RAZÃO SOCIAL", ix); const ls = wrap(ic.razao, bld, 9.5, ix + iw - vL).slice(0, 2); ls.forEach((l, k) => T(l, vL, y + k * 11.5, 9.5, bld, INK)); y += 7 + ls.length * 11.5; } rowFull(ic.razao ? "FANTASIA" : "CLIENTE", ic.fantasia); }
    const temCnpj = !!(ped.cnpj && ped.cnpj.trim());
    const temTel = !!(ped.telefone && ped.telefone.trim());
    if (temCnpj || temTel) rowPair("CNPJ", docFmt(ped.cnpj) || "—", temTel ? "TELEFONE" : "", ped.telefone || "");
    if (ped.endereco && ped.endereco.trim()) rowFull("ENDEREÇO", ped.endereco);
    const temCid = !!(ped.cidadeUf && ped.cidadeUf.trim());
    const temCep = !!(ped.cep && ped.cep.trim());
    if (temCid || temCep) rowPair("CIDADE", ped.cidadeUf || "—", temCep ? "CEP" : "", ped.cep || "");
    if (ped.pedidos && ped.pedidos.trim()) {
      rowPair("REPRESENTANTE", ped.representante, "CÓDIGO PAI", ped.numero);
      rowFull("PEDIDOS", ped.pedidos);
    } else {
      rowPair("REPRESENTANTE", ped.representante, ped.numero.includes(",") ? "PEDIDOS" : "PEDIDO", ped.numero);
    }
    rowPair("EMISSÃO", ped.emissao, "ENTREGA", ped.entrega);
    if (semAvisoJuros(ped.formaPagamento)) rowFull("FORMA DE PAGTO", semAvisoJuros(ped.formaPagamento));
    if (ped.observacao && ped.observacao.trim()) {
      y += 4;
      lab("OBSERVAÇÃO", ix);
      const linhas = wrap(ped.observacao.trim().toUpperCase(), bld, 10, ix + iw - vL);
      for (const ln of linhas) {
        T(ln, vL, y, 10, bld, REDC);
        y += 14;
      }
      y += 4;
    } else {
      y += 6;
    }
    T("ITENS DO PEDIDO", ix, y, 13, bld, NAVY);
    R(ix, y + 6, iw, 2.5, NAVY);
    return y + 22;
  }

  function headerCont(): number {
    const bh = 34;
    R(0, 0, A4W, bh, NAVY);
    T("BIG TRICOT", ix, 22, 13, bld, WHITE);
    T("Pedido · Confirmação (continuação)", ix + 130, 22, 10, reg, hx("#c7d2e0"));
    return bh + 24;
  }

  let y = header();
  // Agrupa mesmo modelo + mesma cor num card só (mesmo com tamanhos/códigos diferentes).
  const grupos = agruparPorModeloCor(blocos);
  const totalPecas = grupos.reduce((a, b) => a + b.total, 0);
  const totalValor = grupos.reduce((a, b) => a + (b.valorTotal || 0), 0);

  for (const b of grupos) {
    const prodImg = prodImgs.get((b.modelo || "").toUpperCase().trim());
    const hh = prodImg ? 58 : 26; // card mais alto quando tem foto do produto
    const blocoH = hh + 16 + b.sizes.length * 18 + b.sizes.filter((s) => (s.cod || "").includes(" ")).length * 11 + 24;
    if (y + blocoH > A4H - 70) {
      page = doc.addPage([A4W, A4H]);
      y = headerCont();
    }
    R(ix, y, iw, hh, GREY);
    // Miniatura do PRODUTO (foto do catálogo), recortada num quadrado com borda fina.
    const t1 = prodImg ? ix + 60 : ix + 10; // onde começa o texto (abre espaço pra foto)
    if (prodImg) {
      const ps = 48;
      drawRectImage(page, prodImg, ix + 6, A4H - (y + 6) - ps, ps, ps);
      RB(ix + 6, y + 6, ps, ps, hx("#cfd4da"), 0.8);
    }
    const linhaModelo = prodImg ? y + 24 : y + 17;
    let tx = t1;
    T("Modelo:", tx, linhaModelo, 9.5, reg, hx("#6b7280")); tx += reg.widthOfTextAtSize("Modelo:", 9.5) + 6;
    T(escrita(b.modelo), tx, linhaModelo, 11, bld); tx += bld.widthOfTextAtSize(escrita(b.modelo), 11) + 14;
    T("Ref:", tx, linhaModelo, 9.5, reg, hx("#6b7280")); tx += reg.widthOfTextAtSize("Ref:", 9.5) + 5;
    const refCli = b.rotRef || b.ref || "—";
    T(refCli, tx, linhaModelo, 10, bld); tx += bld.widthOfTextAtSize(refCli, 10) + 10;
    // Composição do fio NÃO aparece na via do cliente (pedido do André).
    // if (b.comp) T("· " + b.comp, tx, linhaModelo, 8.5, bld, REDC);
    // Cor: bolinha com a FOTO + nome. Quando tem foto do produto, vai na 2ª linha do card.
    const corKey = (b.cor || "").toUpperCase();
    const foto = fotos.get(corKey);
    const corCy = prodImg ? y + 42 : y + 13;
    const corX = prodImg ? t1 : qx;
    if (foto) {
      drawCircleImage(page, foto, corX + 7, A4H - corCy, 7);
    } else {
      Circle(corX + 7, corCy, 7, hx(cores[corKey]?.hex || SW[corKey] || "#c9cdd3"));
    }
    T(escrita(b.cor), corX + 20, corCy + 4, 10.5, bld);
    // cabeçalho da tabela
    let ry = y + hh;
    T("PRODUTO / TAMANHO", ix + 10, ry + 13, 8, bld, MUTE);
    TR("QTD", cQtd + 26, ry + 13, 8, bld, MUTE);
    TR("VL UNIT.", cUnit, ry + 13, 8, bld, MUTE);
    TR("VL TOTAL", cTot, ry + 13, 8, bld, MUTE);
    L(ix, ry + 18, ix + iw, LINEC, 1);
    ry += 18;
    for (const s of b.sizes) {
      const vu = s.valorUnit || 0;
      // Sem "(com enchimento)"/"(sem enchimento)": a equipe já sabe que capa é sem enchimento.
      const prodTxt = `${(s.rot || s.tipo) ? (s.rot || s.tipo) + " " : ""}${s.tamanho}${s.tassel ? " COM TASSEL" : ""}`
        .replace(/\s*\(\s*(com|sem)\s+enchimento\s*\)\s*/gi, " ")
        .replace(/\s+/g, " ")
        .trim();
      // vários códigos (peças do kit): vão numa segunda linha, para não encostar na quantidade
      const emBaixo = (s.cod || "").includes(" ");
      T((s.cod && !emBaixo ? s.cod + " | " : "") + prodTxt, ix + 10, ry + 14, 10, bld);
      if (emBaixo) T("Peças: " + s.cod, ix + 10, ry + 25, 8.5, reg, hx("#4b5563"));
      TR(String(s.qtd), cQtd + 26, ry + 14, 10, bld, QBLUE);
      TR(vu ? money(vu) : "—", cUnit, ry + 14, 9.5, reg);
      TR(vu ? money(s.qtd * vu) : "—", cTot, ry + 14, 9.5, bld);
      const alt = emBaixo ? 11 : 0;
      L(ix, ry + 19 + alt, ix + iw, hx("#eef0f4"), 0.8);
      ry += 18 + alt;
    }
    // subtotal do bloco
    TR(`Subtotal: ${money(b.valorTotal || 0)}`, cTot, ry + 14, 9.5, bld, NAVY);
    y = ry + 24;
  }

  // faixa total (peças + R$)
  if (y + 50 + ((Number(ped.descontoPct) || 0) > 0 ? 76 : 0) > A4H - 30) {
    page = doc.addPage([A4W, A4H]);
    y = headerCont();
  }
  R(ix, y + 6, iw, 34, NAVY);
  T(`TOTAL: ${totalPecas} ${totalPecas === 1 ? "peça" : "peças"}`, ix + 14, y + 28, 13, bld, WHITE);
  const descPct = Math.max(0, Number(ped.descontoPct) || 0);
  if (descPct > 0) {
    // Fechamento com desconto: a faixa mostra o valor cheio; abaixo vêm o desconto em % e o valor final.
    TR(`VALOR CHEIO: ${money(totalValor)}`, ix + iw - 14, y + 28, 13, bld, WHITE);
    const comDesc = Math.round(totalValor * (1 - descPct / 100) * 100) / 100;
    const pctTxt = String(descPct).replace(".", ",");
    R(ix, y + 44, iw, 34, GREY);
    T(`DESCONTO DE ${pctTxt}%`, ix + 14, y + 66, 11, bld, NAVY);
    TR(`- ${money(Math.round((totalValor - comDesc) * 100) / 100)}`, ix + iw - 14, y + 66, 12, bld, NAVY);
    R(ix, y + 82, iw, 34, NAVY);
    T("TOTAL COM DESCONTO", ix + 14, y + 104, 13, bld, WHITE);
    TR(money(comDesc), ix + iw - 14, y + 104, 15, bld, WHITE);
    y += 76;
  } else {
    TR(`TOTAL: ${money(totalValor)}`, ix + iw - 14, y + 28, 15, bld, WHITE);
  }
  // Rodapé com o contato da Big (só no PDF do catálogo, quando houver WhatsApp).
  if (ped.whatsapp && ped.whatsapp.trim()) {
    T(`Dúvidas? Fale com a Big Tricot no WhatsApp: ${telBr(ped.whatsapp)}`, ix, y + 58, 9, reg, MUTE);
  }

  return await doc.save();
}

export async function gerarRomaneioTassel(
  ped: PedidoInfo,
  prestador: string,
  rom: TasselRomaneio,
  opts: { volumes?: string; dataSaida?: string; dataRetorno?: string; geradoPor?: string; qrToken?: string } = {}
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bld = await doc.embedFont(StandardFonts.HelveticaBold);
  const M = 34;
  const ix = M;
  const iw = A4W - 2 * M;
  let page = doc.addPage([A4W, A4H]);

  const T = (s: string, x: number, yTop: number, size: number, f: PDFFont, c = INK) =>
    page.drawText(s, { x, y: A4H - yTop, size, font: f, color: c });
  const TR = (s: string, xr: number, yTop: number, size: number, f: PDFFont, c = INK) =>
    page.drawText(s, { x: xr - f.widthOfTextAtSize(s, size), y: A4H - yTop, size, font: f, color: c });
  const TC = (s: string, xc: number, yTop: number, size: number, f: PDFFont, c = INK) =>
    page.drawText(s, { x: xc - f.widthOfTextAtSize(s, size) / 2, y: A4H - yTop, size, font: f, color: c });
  const R = (x: number, yTop: number, w: number, h: number, c = INK) =>
    page.drawRectangle({ x, y: A4H - yTop - h, width: w, height: h, color: c });
  const RB = (x: number, yTop: number, w: number, h: number, c: ReturnType<typeof rgb>, bw = 0.8) =>
    page.drawRectangle({ x, y: A4H - yTop - h, width: w, height: h, borderColor: c, borderWidth: bw });
  const seg = (x1: number, y1: number, x2: number, y2: number, c: ReturnType<typeof rgb>, th = 0.8, dash?: number[]) =>
    page.drawLine({ start: { x: x1, y: A4H - y1 }, end: { x: x2, y: A4H - y2 }, thickness: th, color: c, ...(dash ? { dashArray: dash } : {}) });

  const LINEC2 = hx("#cbd5e1");
  const GREY2 = hx("#eef1f5");
  const SLATE = hx("#334155");
  // 5 colunas: Cor | Tam | Tasseis | Vl Unit | Vl Total
  const colX = [ix, ix + iw * 0.40, ix + iw * 0.53, ix + iw * 0.69, ix + iw * 0.85, ix + iw];
  const TOPO = 26; // margem superior (a impressora costuma cortar o topo)
  const nRows = rom.linhas.length || 1;
  // Vias por folha (regra do André): até 10 linhas, as 3 na mesma folha; até 21, duas numa folha e a 3ª na outra;
  // acima disso, uma por folha (nada se sobrepõe nem fica ilegível).
  const porFolha = nRows <= 10 ? 3 : nRows <= 21 ? 2 : 1;
  const viaH = (A4H - 16 - (TOPO - 8)) / porFolha;

  function drawVia(top: number, n: number) {
    // Cabeçalho branco compacto: logo à esquerda, ROMANEIO Nº à direita.
    T("BIG TRICOT", ix, top + 15, 13, bld, INK);
    T("HOME DECOR", ix + 2, top + 24, 6, reg, MUTE);
    const via = ["Empresa", "Prestador", "Caixa"][n - 1] || "";
    const qrR = opts.qrToken ? 44 : 0; // espaço reservado p/ o QR à direita
    drawQRTopRight(page, opts.qrToken || "", ix + iw, top + 2, 40);
    TR(`ROMANEIO TASSEL Nº ${ped.numero}`, ix + iw - qrR, top + 13, 11, bld, INK);
    TR(`${n}ª via (${via}) · Emitido em ${opts.dataSaida || ped.emissao}${opts.geradoPor ? ` · por ${opts.geradoPor}` : ""}`, ix + iw - qrR, top + 24, 7.5, reg, MUTE);
    seg(ix, top + 31, ix + iw - qrR - 2, top + 31, LINEC2, 0.8);

    // Bloco de dados (2 colunas, compacto).
    const rx = ix + iw * 0.55;
    let iy = top + 44;
    const lab = (x: number, yy: number, t: string) => T(t, x, yy, 8, bld, SLATE);
    const val = (x: number, yy: number, t: string, max: number) => T(fit(t, reg, 9, max), x, yy, 9, reg, INK);
    lab(ix, iy, "Cliente:");
    { const ic = identCompacto(ped); val(ix + 48, iy, ic.principal, iw * 0.42); if (ic.sub) wrap(ic.sub, reg, 7, iw * 0.52 - 48).slice(0, 2).forEach((ln, k) => T(ln, ix + 48, iy + 8.5 + k * 7.5, 7, reg, MUTE)); }
    lab(rx, iy, "Pedido:");
    val(rx + 48, iy, `#${ped.numero}`, iw * 0.40);
    iy += identCompacto(ped).sub ? (wrap(identCompacto(ped).sub, reg, 7, iw * 0.52 - 48).length > 1 ? 28 : 21) : 13;
    lab(ix, iy, "Prestador:");
    T(prestador || "______________________", ix + 56, iy, 9, bld, INK);
    lab(rx, iy, "Volumes:");
    val(rx + 48, iy, opts.volumes || "—", iw * 0.40);
    iy += 13;
    lab(ix, iy, "Data Saída:");
    val(ix + 58, iy, opts.dataSaida || ped.emissao, 120);
    lab(rx, iy, "Data Retorno:");
    val(rx + 66, iy, opts.dataRetorno || "—", 120);

    // Tabela com grade — altura da linha adaptada para caber as 3 vias.
    const ty = iy + 14;
    const headH = 15, totH = 18, footH = 40; // espaço das assinaturas sem invadir a linha de corte
    const avail = viaH - (ty - top) - headH - totH - footH - 6;
    const rowH = Math.max(11, Math.min(16, avail / nRows));
    const tableH = headH + nRows * rowH + totH;
    R(ix, ty, iw, headH, GREY2);
    R(ix, ty + headH + nRows * rowH, iw, totH, GREY2);
    T("Cor", colX[0] + 7, ty + 11, 8, bld, SLATE);
    T("Tam", colX[1] + 5, ty + 11, 8, bld, SLATE);
    TR("Tasseis", colX[3] - 7, ty + 11, 8, bld, SLATE);
    TR("Vl Unit.", colX[4] - 7, ty + 11, 8, bld, SLATE);
    TR("Vl Total", colX[5] - 7, ty + 11, 8, bld, SLATE);
    let ry = ty + headH;
    for (const l of rom.linhas) {
      const yb = ry + rowH / 2 + 3.2; // texto no meio da linha, mesmo com linha baixa
      T(fit(escrita(l.cor) || "—", reg, 9, colX[1] - colX[0] - 12), colX[0] + 7, yb, 9, reg);
      T(l.tamanho, colX[1] + 5, yb, 9, bld);
      TR(String(l.tasseis), colX[3] - 7, yb, 9.5, bld, QBLUE);
      TR(l.valorUnit ? money(l.valorUnit) : "—", colX[4] - 7, yb, 9, reg);
      TR(l.total ? money(l.total) : "—", colX[5] - 7, yb, 9, bld);
      ry += rowH;
    }
    T("TOTAL", colX[0] + 7, ry + 13, 9.5, bld, INK);
    TR(`${rom.totalTasseis} tasseis`, colX[3] - 7, ry + 13, 9, bld, INK);
    TR(money(rom.totalValor), colX[5] - 7, ry + 13, 10, bld, INK);
    RB(ix, ty, iw, tableH, LINEC2, 0.8);
    seg(ix, ty + headH, ix + iw, ty + headH, LINEC2, 0.8);
    seg(ix, ty + headH + nRows * rowH, ix + iw, ty + headH + nRows * rowH, LINEC2, 0.8);
    for (let i = 1; i < nRows; i++) seg(ix, ty + headH + i * rowH, ix + iw, ty + headH + i * rowH, hx("#e6eaf0"), 0.5);
    for (let i = 1; i < 5; i++) seg(colX[i], ty, colX[i], ty + tableH, LINEC2, 0.8);

    // Só a 1ª via (Empresa) tem assinatura — dois campos (IDA / RETORNO), igual à costura.
    // 2ª (Prestador) e 3ª (Caixa) são controle, sem assinatura.
    const fy = ty + tableH + 10;
    if (n === 1) {
      seg(ix, fy, ix + iw * 0.45, fy, LINEC2, 0.8);
      seg(ix + iw * 0.53, fy, ix + iw, fy, LINEC2, 0.8);
      T("Conferido na IDA", ix, fy + 10, 8, bld, SLATE);
      T("Assinatura / Data", ix, fy + 18, 7, reg, MUTE);
      T("Conferido no RETORNO", ix + iw * 0.53, fy + 10, 8, bld, SLATE);
      T("Assinatura / Data", ix + iw * 0.53, fy + 18, 7, reg, MUTE);
    }
  }

  for (let i = 0; i < 3; i++) {
    const naFolha = i % porFolha;
    if (i > 0 && naFolha === 0) page = doc.addPage([A4W, A4H]);
    drawVia(TOPO + naFolha * viaH, i + 1);
    if (naFolha > 0) { // linha de corte entre vias da mesma folha
      const cutY = TOPO + naFolha * viaH - 4;
      seg(ix, cutY, ix + iw, cutY, hx("#9aa3b2"), 0.7, [4, 3]);
      const ct = "CORTAR AQUI";
      const ctw = bld.widthOfTextAtSize(ct, 7.5) + 22;
      R(A4W / 2 - ctw / 2, cutY - 5, ctw, 10, WHITE);
      TC(ct, A4W / 2, cutY + 2.5, 7.5, bld, hx("#64748b"));
    }
  }
  return await doc.save();
}

// Uma linha de serviço do romaneio de costura (nome + qtd + valor unit + total).
export interface ServicoLinha {
  nome: string;
  agrupamento: string;
  qtd: number;
  valorUnit: number;
  total: number;
}

// ── Romaneio de COSTURA — 2 vias (1ª Empresa / 2ª Costureira) ─────────────────
// Tabela Serviço · Qtd · Vl Unit · Vl Total (valores pré-fixados do cadastro) e
// TOTAL GERAL (peças + R$). Se não houver serviços cadastrados, cai nas duas
// famílias (Peseiras/Mantas, Almofadas/Capas) sem valor.
export async function gerarRomaneioCostura(
  ped: PedidoInfo,
  prestador: string,
  rom: RomaneioCostura,
  servicos: ServicoLinha[] = [],
  totalValor = 0,
  opts: { volumes?: string; dataSaida?: string; dataRetorno?: string; geradoPor?: string; qrToken?: string; revisao?: string } = {}
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bld = await doc.embedFont(StandardFonts.HelveticaBold);
  const M = 34;
  const ix = M;
  const iw = A4W - 2 * M;
  const page = doc.addPage([A4W, A4H]);

  const T = (s: string, x: number, yTop: number, size: number, f: PDFFont, c = INK) =>
    page.drawText(s, { x, y: A4H - yTop, size, font: f, color: c });
  const TR = (s: string, xr: number, yTop: number, size: number, f: PDFFont, c = INK) =>
    page.drawText(s, { x: xr - f.widthOfTextAtSize(s, size), y: A4H - yTop, size, font: f, color: c });
  const TC = (s: string, xc: number, yTop: number, size: number, f: PDFFont, c = INK) =>
    page.drawText(s, { x: xc - f.widthOfTextAtSize(s, size) / 2, y: A4H - yTop, size, font: f, color: c });
  const R = (x: number, yTop: number, w: number, h: number, c = INK) =>
    page.drawRectangle({ x, y: A4H - yTop - h, width: w, height: h, color: c });
  const RB = (x: number, yTop: number, w: number, h: number, c: ReturnType<typeof rgb>, bw = 0.8) =>
    page.drawRectangle({ x, y: A4H - yTop - h, width: w, height: h, borderColor: c, borderWidth: bw });
  const seg = (x1: number, y1: number, x2: number, y2: number, c: ReturnType<typeof rgb>, th = 0.8, dash?: number[]) =>
    page.drawLine({ start: { x: x1, y: A4H - y1 }, end: { x: x2, y: A4H - y2 }, thickness: th, color: c, ...(dash ? { dashArray: dash } : {}) });

  const temValor = servicos.length > 0;
  // Linhas: serviços (com valor) OU as 2 famílias (fallback sem valor).
  const linhas: { nome: string; qtd: number; valorUnit: number; total: number }[] = temValor
    ? servicos.map((s) => ({ nome: s.nome, qtd: s.qtd, valorUnit: s.valorUnit, total: s.total }))
    : [
        { nome: "Peseiras / Mantas", qtd: rom.peseirasMantas, valorUnit: 0, total: 0 },
        { nome: "Almofadas / Capas", qtd: rom.almofadasCapas, valorUnit: 0, total: 0 },
        ...(rom.outros > 0 ? [{ nome: "Outros", qtd: rom.outros, valorUnit: 0, total: 0 }] : []),
      ];

  // Geometria da tabela (4 colunas).
  const colX = [ix, ix + iw * 0.595, ix + iw * 0.735, ix + iw * 0.865, ix + iw];
  const LINEC2 = hx("#cbd5e1");
  const GREY2 = hx("#eef1f5");
  const SLATE = hx("#334155");

  function drawVia(top: number) {
    // Cabeçalho branco: logo (texto) à esquerda, ROMANEIO Nº à direita.
    T("BIG TRICOT", ix, top + 20, 17, bld, INK);
    T("HOME DECOR", ix + 2, top + 31, 7, reg, MUTE);
    const qrR = opts.qrToken ? 54 : 0; // espaço reservado p/ o QR à direita
    drawQRTopRight(page, opts.qrToken || "", ix + iw, top + 2, 46);
    if (opts.qrToken) TR("escaneie p/ baixa", ix + iw, top + 53, 6, reg, MUTE);
    TR(`ROMANEIO Nº ${ped.numero}`, ix + iw - qrR, top + 18, 13, bld, INK);
    TR(`Emitido em ${opts.dataSaida || ped.emissao}${opts.geradoPor ? ` · por ${opts.geradoPor}` : ""}`, ix + iw - qrR, top + 31, 8, reg, MUTE);
    if (opts.revisao) TR(opts.revisao, ix + iw - qrR, top + 40, 7, bld, SLATE);
    seg(ix, top + 42, ix + iw - qrR - 2, top + 42, LINEC2, 0.8);

    // Bloco de dados (2 colunas).
    const rx = ix + iw * 0.55;
    let iy = top + 60;
    const lab = (x: number, yy: number, t: string) => T(t, x, yy, 8.5, bld, SLATE);
    const val = (x: number, yy: number, t: string, max: number) => T(fit(t, reg, 9.5, max), x, yy, 9.5, reg, INK);
    // Cliente (pode quebrar em 2 linhas)
    lab(ix, iy, "Cliente:");
    const ic2 = identCompacto(ped);
    // razão social em destaque; fantasia e CNPJ logo abaixo, menores, em até 2 linhas (nomes empresariais longos não são cortados)
    T(fit(ic2.principal || "—", reg, 9.5, iw * 0.40), ix + 50, iy, 9.5, reg, INK);
    const rzLines = ic2.sub ? wrap(ic2.sub, reg, 7.5, iw * 0.40).slice(0, 2) : [];
    rzLines.forEach((ln, k) => T(ln, ix + 50, iy + 10 + k * 8.5, 7.5, reg, MUTE));
    lab(rx, iy, "Pedido:");
    val(rx + 52, iy, `#${ped.numero}`, iw * 0.40);
    iy += 22 + (rzLines.length > 1 ? 8 : 0);
    lab(ix, iy, "Costureira:");
    T(prestador || "______________________", ix + 62, iy, 9.5, bld, INK);
    lab(rx, iy, "Volumes:");
    val(rx + 52, iy, opts.volumes || "—", iw * 0.40);
    iy += 16;
    lab(ix, iy, "Data Saída:");
    val(ix + 62, iy, opts.dataSaida || ped.emissao, 120);
    lab(rx, iy, "Data Retorno:");
    val(rx + 70, iy, opts.dataRetorno || "—", 120);

    // Tabela com grade.
    let ty = iy + 20;
    const headH = 20, rowH = 22, totH = 26;
    const tableH = headH + linhas.length * rowH + totH;
    R(ix, ty, iw, headH, GREY2); // header fill
    R(ix, ty + headH + linhas.length * rowH, iw, totH, GREY2); // total fill
    // header labels
    T("Serviço", colX[0] + 8, ty + 13, 8.5, bld, SLATE);
    TR("Qtd", colX[2] - 8, ty + 13, 8.5, bld, SLATE);
    TR("Vl Unit.", colX[3] - 8, ty + 13, 8.5, bld, SLATE);
    TR("Vl Total", colX[4] - 8, ty + 13, 8.5, bld, SLATE);
    // rows
    let ry = ty + headH;
    for (const l of linhas) {
      T(fit(l.nome, bld, 9.5, colX[1] - colX[0] - 16), colX[0] + 8, ry + 15, 9.5, bld);
      TR(String(l.qtd), colX[2] - 8, ry + 15, 10, bld, QBLUE);
      TR(temValor ? money(l.valorUnit) : "—", colX[3] - 8, ry + 15, 9.5, reg);
      TR(temValor ? money(l.total) : "—", colX[4] - 8, ry + 15, 9.5, bld);
      ry += rowH;
    }
    // total row
    T("TOTAL GERAL", colX[0] + 8, ry + 17, 10, bld, INK);
    TR(`${rom.totalPecas} pç`, colX[2] - 8, ry + 17, 9.5, bld, INK);
    if (temValor) TR(money(totalValor), colX[4] - 8, ry + 17, 11, bld, INK);
    // grade: borda externa + linhas
    RB(ix, ty, iw, tableH, LINEC2, 0.8);
    seg(ix, ty + headH, ix + iw, ty + headH, LINEC2, 0.8); // sob o cabeçalho
    seg(ix, ty + headH + linhas.length * rowH, ix + iw, ty + headH + linhas.length * rowH, LINEC2, 0.8); // sobre o total
    for (let i = 1; i < linhas.length; i++)
      seg(ix, ty + headH + i * rowH, ix + iw, ty + headH + i * rowH, hx("#e6eaf0"), 0.6);
    for (let i = 1; i < 4; i++) seg(colX[i], ty, colX[i], ty + tableH, LINEC2, 0.8);

    // Rodapé: assinaturas (IDA / RETORNO).
    const fy = ty + tableH + 34;
    seg(ix, fy, ix + iw * 0.45, fy, LINEC2, 0.8);
    seg(ix + iw * 0.53, fy, ix + iw, fy, LINEC2, 0.8);
    T("Conferido na IDA", ix, fy + 12, 8.5, bld, SLATE);
    T("Assinatura / Data", ix, fy + 22, 7.5, reg, MUTE);
    T("Conferido no RETORNO", ix + iw * 0.53, fy + 12, 8.5, bld, SLATE);
    T("Assinatura / Data", ix + iw * 0.53, fy + 22, 7.5, reg, MUTE);
  }

  const TOPO = 34; // margem superior (a impressora costuma cortar o topo)
  const viaH = (A4H - 16 - (TOPO - 20)) / 2;
  drawVia(TOPO);
  drawVia(TOPO + viaH);
  // linha de corte entre as vias
  const cutY = TOPO + viaH - 8;
  seg(ix, cutY, ix + iw, cutY, hx("#9aa3b2"), 0.7, [4, 3]);
  const ct = "CORTAR AQUI";
  const ctw = bld.widthOfTextAtSize(ct, 8) + 26;
  R(A4W / 2 - ctw / 2, cutY - 6, ctw, 12, WHITE);
  TC(ct, A4W / 2, cutY + 3, 8, bld, hx("#64748b"));
  return await doc.save();
}

// ── Relatório de Pagamento (Costureiras / Tassel) ─────────────────────────────
export interface ResumoPagamentoLinha {
  numero: string;
  data_saida: string | null;
  data_retorno: string | null;
  retornou: number;
  total_pecas: number;
  total_valor: number;
}
export interface ResumoPagamentoGrupo {
  costureira: string;
  romaneios: ResumoPagamentoLinha[];
  totalPecas: number;
  totalValor: number;
  pendentes: number;
  pendentePecas: number;
  pendenteValor: number;
  descontosValor: number;
  liquido: number;
  descontos: { descricao: string | null; valor: number }[];
}
export interface ResumoPagamento {
  mes: string;
  tipo: string; // costura | tassel
  grupos: ResumoPagamentoGrupo[];
  totalGeral: number;
}

export async function gerarRelatorioPagamento(resumo: ResumoPagamento, tipo: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bld = await doc.embedFont(StandardFonts.HelveticaBold);
  const M = 34;
  const ix = M;
  const iw = A4W - 2 * M;
  let page = doc.addPage([A4W, A4H]);
  let y = 0;
  const SLATE = hx("#334155"),
    LINEC2 = hx("#cbd5e1"),
    GREY2 = hx("#eef1f5"),
    FADE = hx("#aab2c0"),
    AMBER = hx("#b45309");
  const unidade = tipo === "tassel" ? "tasseis" : "pç";

  const T = (s: string, x: number, yTop: number, size: number, f: PDFFont, c = INK) =>
    page.drawText(s, { x, y: A4H - yTop, size, font: f, color: c });
  const TR = (s: string, xr: number, yTop: number, size: number, f: PDFFont, c = INK) =>
    page.drawText(s, { x: xr - f.widthOfTextAtSize(s, size), y: A4H - yTop, size, font: f, color: c });
  const R = (x: number, yTop: number, w: number, h: number, c = INK) =>
    page.drawRectangle({ x, y: A4H - yTop - h, width: w, height: h, color: c });
  const seg = (x1: number, y1: number, x2: number, c: ReturnType<typeof rgb>, th = 0.7) =>
    page.drawLine({ start: { x: x1, y: A4H - y1 }, end: { x: x2, y: A4H - y1 }, thickness: th, color: c });
  const quebra = (need: number) => {
    if (y + need > A4H - 40) {
      page = doc.addPage([A4W, A4H]);
      y = 40;
    }
  };

  // Cabeçalho
  R(0, 0, A4W, 60, NAVY);
  T("BIG TRICOT", ix, 28, 17, bld, WHITE);
  T("HOME DECOR", ix + 2, 40, 7, reg, hx("#c7d2e0"));
  TR("RELATÓRIO DE PAGAMENTO", ix + iw, 26, 13, bld, WHITE);
  TR(`${tipo === "tassel" ? "Tassel" : "Costureiras"} · ${resumo.mes || "todos os meses"} · gerado ${geradoEm()}`, ix + iw, 40, 8.5, reg, hx("#c7d2e0"));
  y = 84;

  // Colunas: Romaneio | Saída | Retorno prev. | Status | Qtd | Valor
  const cX = [ix, ix + iw * 0.20, ix + iw * 0.37, ix + iw * 0.55, ix + iw * 0.74, ix + iw];

  for (const g of resumo.grupos) {
    quebra(60);
    // título da pessoa
    R(ix, y, iw, 22, GREY2);
    T(g.costureira, ix + 8, y + 15, 11, bld, INK);
    TR(`a pagar: ${g.totalPecas} ${unidade} · ${money(g.totalValor)}`, ix + iw - 8, y + 15, 10, bld, INK);
    y += 22;
    // cabeçalho da tabela
    T("Romaneio", cX[0] + 6, y + 12, 8, bld, SLATE);
    T("Saída", cX[1] + 6, y + 12, 8, bld, SLATE);
    T("Retorno prev.", cX[2] + 6, y + 12, 8, bld, SLATE);
    T("Status", cX[3] + 6, y + 12, 8, bld, SLATE);
    TR("Qtd", cX[4] - 6, y + 12, 8, bld, SLATE);
    TR("Valor", cX[5] - 6, y + 12, 8, bld, SLATE);
    y += 16;
    seg(ix, y, ix + iw, LINEC2);
    for (const r of g.romaneios) {
      quebra(18);
      const dt = (s: string | null) => (s ? s.split("-").reverse().join("/") : "—");
      // Pendente = não liberado: linha esmaecida (não entra no total a pagar).
      const cor = r.retornou ? INK : FADE;
      T(`Nº ${r.numero}`, cX[0] + 6, y + 13, 9, bld, cor);
      T(dt(r.data_saida), cX[1] + 6, y + 13, 8.5, reg, cor);
      T(dt(r.data_retorno), cX[2] + 6, y + 13, 8.5, reg, cor);
      if (r.retornou) T("Liberado", cX[3] + 6, y + 13, 8.5, bld, hx("#047857"));
      else T("PENDENTE", cX[3] + 6, y + 13, 8.5, bld, FADE);
      TR(`${r.total_pecas}`, cX[4] - 6, y + 13, 9, reg, cor);
      TR(money(r.total_valor), cX[5] - 6, y + 13, 9, bld, cor);
      y += 17;
      seg(ix, y, ix + iw, hx("#eef0f4"), 0.5);
    }
    // subtotal liberados (bruto)
    R(ix, y, iw, 20, hx("#f8fafc"));
    T(g.descontosValor > 0 ? "Subtotal (liberados)" : "TOTAL A PAGAR", cX[0] + 6, y + 14, 9.5, bld, INK);
    TR(`${g.totalPecas} ${unidade}`, cX[4] - 6, y + 14, 9, bld, INK);
    TR(money(g.totalValor), cX[5] - 6, y + 14, 10, bld, INK);
    y += 20;
    // descontos da costureira → líquido a pagar
    if (g.descontosValor > 0) {
      for (const ds of g.descontos) {
        quebra(15);
        T(`Desconto: ${ds.descricao || "—"}`, cX[0] + 6, y + 12, 8.5, reg, AMBER);
        TR(`- ${money(ds.valor)}`, cX[5] - 6, y + 12, 8.5, bld, AMBER);
        y += 14;
      }
      R(ix, y, iw, 22, hx("#eef6ff"));
      T("LÍQUIDO A PAGAR", cX[0] + 6, y + 15, 10, bld, NAVY);
      TR(money(g.liquido), cX[5] - 6, y + 15, 11, bld, NAVY);
      y += 22;
    }
    if (g.pendentes > 0) {
      T(`Pendentes (não entram no pagamento): ${g.pendentes} romaneio(s) · ${money(g.pendenteValor)}`, cX[0] + 6, y + 12, 8.5, reg, AMBER);
      y += 16;
    }
    y += 10;
  }

  quebra(30);
  R(ix, y, iw, 26, GOLD);
  T("TOTAL GERAL A PAGAR (líquido)", ix + 10, y + 17, 11, bld, hx("#3a2f12"));
  TR(money(resumo.totalGeral), ix + iw - 10, y + 17, 13, bld, hx("#3a2f12"));
  T("Pendentes (esmaecidos) ainda não voltaram da costura/prestador — não entram no pagamento até retornarem.", ix, A4H - 24, 8.5, reg, MUTE);
  return await doc.save();
}

// ── Recibo de Pagamento (com QR Code Pix e valor preenchido) ──────────────────
export interface ReciboDados {
  costureira: string;
  mesLabel: string;
  valor: number; // líquido (o que paga via Pix)
  bruto: number; // antes dos descontos
  descontoValor: number;
  descontos: { descricao: string; valor: number }[];
  romaneios: number; // qtd de romaneios liberados
  pecas: number;
  unidade: string; // "pç" | "tasseis"
  servico: string; // "costura" | "tassel"
  pixPayload: string; // "copia e cola"
  chave: string;
  temPix: boolean;
}

export async function gerarReciboPagamento(d: ReciboDados): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bld = await doc.embedFont(StandardFonts.HelveticaBold);
  const M = 40;
  const ix = M;
  const iw = A4W - 2 * M;
  const page = doc.addPage([A4W, A4H]);
  const SLATE = hx("#334155"),
    LINEC2 = hx("#cbd5e1");

  const T = (s: string, x: number, yTop: number, size: number, f: PDFFont, c = INK) =>
    page.drawText(s, { x, y: A4H - yTop, size, font: f, color: c });
  const TR = (s: string, xr: number, yTop: number, size: number, f: PDFFont, c = INK) =>
    page.drawText(s, { x: xr - f.widthOfTextAtSize(s, size), y: A4H - yTop, size, font: f, color: c });
  const R = (x: number, yTop: number, w: number, h: number, c = INK) =>
    page.drawRectangle({ x, y: A4H - yTop - h, width: w, height: h, color: c });
  const RB = (x: number, yTop: number, w: number, h: number, c: ReturnType<typeof rgb>, bw = 0.8) =>
    page.drawRectangle({ x, y: A4H - yTop - h, width: w, height: h, borderColor: c, borderWidth: bw });
  const seg = (x1: number, y1: number, x2: number, c: ReturnType<typeof rgb>, th = 0.8) =>
    page.drawLine({ start: { x: x1, y: A4H - y1 }, end: { x: x2, y: A4H - y1 }, thickness: th, color: c });

  // Cabeçalho
  R(0, 0, A4W, 70, NAVY);
  T("BIG TRICOT", ix, 34, 19, bld, WHITE);
  T("HOME DECOR", ix + 2, 47, 7.5, reg, hx("#c7d2e0"));
  TR("RECIBO DE PAGAMENTO", ix + iw, 32, 15, bld, WHITE);
  TR(`Emitido em ${geradoEm()}`, ix + iw, 47, 8.5, reg, hx("#c7d2e0"));

  let y = 110;
  // Corpo: declaração
  const texto =
    `Recebi de BIG TRICOT HOME DECOR a importância de ${money(d.valor)}, referente à mão de obra de ` +
    `${d.servico === "tassel" ? "tassel" : "costura"} do período de ${d.mesLabel}, conforme os romaneios ` +
    `liberados (retornados) relacionados abaixo.`;
  for (const ln of wrap(texto, reg, 11.5, iw)) {
    T(ln, ix, y, 11.5, reg, SLATE);
    y += 17;
  }
  y += 6;

  // Valor em destaque (com descontos, se houver)
  const temDesc = d.descontoValor > 0;
  const bh = temDesc ? 70 : 46;
  R(ix, y, iw, bh, hx("#f1f5f9"));
  RB(ix, y, iw, bh, LINEC2, 0.8);
  T(temDesc ? "VALOR A RECEBER (líquido)" : "VALOR A RECEBER", ix + 16, y + 19, 9, bld, MUTE);
  T(money(d.valor), ix + 16, y + 40, 22, bld, NAVY);
  if (temDesc) {
    TR(`Bruto: ${money(d.bruto)}`, ix + iw - 16, y + 22, 10.5, reg, SLATE);
    TR(`Descontos: - ${money(d.descontoValor)}`, ix + iw - 16, y + 38, 10.5, bld, hx("#b45309"));
    TR(`${d.romaneios} romaneio(s) · ${d.pecas} ${d.unidade}`, ix + iw - 16, y + 56, 9, reg, MUTE);
  } else {
    TR(`${d.romaneios} romaneio(s) · ${d.pecas} ${d.unidade}`, ix + iw - 16, y + 28, 11, bld, SLATE);
  }
  y += bh + 16;

  // Lista de descontos aplicados
  if (temDesc && d.descontos.length) {
    T("DESCONTOS APLICADOS", ix, y, 8.5, bld, MUTE);
    y += 14;
    for (const ds of d.descontos.slice(0, 6)) {
      T(`• ${fit(ds.descricao, reg, 10, iw - 90)}`, ix, y, 10, reg, SLATE);
      TR(`- ${money(ds.valor)}`, ix + iw, y, 10, bld, hx("#b45309"));
      y += 15;
    }
    y += 8;
  }

  // Beneficiário
  T("BENEFICIÁRIO", ix, y, 9, bld, MUTE);
  T(d.costureira, ix + 110, y, 13, bld, INK);
  y += 26;
  seg(ix, y, ix + iw, LINEC2);
  y += 22;

  // Bloco Pix (QR + dados)
  if (d.temPix) {
    T("PAGAMENTO VIA PIX", ix, y, 11, bld, NAVY);
    y += 8;
    const qrSize = 150;
    const qrTop = y;
    // desenha o QR Code
    const qr = qrcode(0, "M");
    qr.addData(d.pixPayload);
    qr.make();
    const n = qr.getModuleCount();
    const cell = qrSize / n;
    RB(ix, qrTop, qrSize, qrSize, LINEC2, 0.8);
    for (let r = 0; r < n; r++) {
      for (let col = 0; col < n; col++) {
        if (qr.isDark(r, col)) R(ix + col * cell, qrTop + r * cell, cell + 0.3, cell + 0.3, INK);
      }
    }
    // dados ao lado do QR
    const dx = ix + qrSize + 24;
    let dy = qrTop + 16;
    T("Chave Pix:", dx, dy, 9, bld, MUTE);
    T(fit(d.chave, reg, 11, iw - qrSize - 24), dx, dy + 15, 11, reg, INK);
    dy += 40;
    T("Valor:", dx, dy, 9, bld, MUTE);
    T(money(d.valor), dx, dy + 16, 14, bld, NAVY);
    dy += 42;
    T("Escaneie o QR Code ou use o", dx, dy, 9, reg, SLATE);
    T("Pix Copia e Cola abaixo. O valor", dx, dy + 12, 9, reg, SLATE);
    T("já vem preenchido.", dx, dy + 24, 9, reg, SLATE);
    y = qrTop + qrSize + 20;

    // Pix copia e cola (texto completo)
    T("PIX COPIA E COLA", ix, y, 8.5, bld, MUTE);
    y += 12;
    R(ix, y, iw, 4 + 11 * 3, hx("#f8fafc"));
    RB(ix, y, iw, 4 + 11 * 3, LINEC2, 0.6);
    let cy = y + 12;
    for (const ln of wrap(d.pixPayload, reg, 7.5, iw - 16).slice(0, 3)) {
      T(ln, ix + 8, cy, 7.5, reg, SLATE);
      cy += 11;
    }
    y += 4 + 11 * 3 + 24;
  } else {
    R(ix, y, iw, 30, hx("#fff7ed"));
    RB(ix, y, iw, 30, hx("#fed7aa"), 0.8);
    T("Atenção: cadastre a chave Pix do prestador em Romaneios › Prestadores para o QR Code aparecer.", ix + 12, y + 19, 9.5, bld, hx("#b45309"));
    y += 50;
  }

  // Assinatura
  y = Math.max(y, A4H - 130);
  T("Para os devidos fins, firmo o presente recibo.", ix, y, 10, reg, SLATE);
  y += 50;
  seg(ix, y, ix + iw * 0.6, LINEC2);
  T(d.costureira, ix, y + 14, 10.5, bld, INK);
  T("Assinatura do beneficiário", ix, y + 26, 8.5, reg, MUTE);
  TR("Data: ____ / ____ / ______", ix + iw, y + 14, 10, reg, SLATE);
  return await doc.save();
}

// ── Relatório de ESTOQUE (produtos) — faltas e sobras, organizado por categoria ──
export interface LinhaEstoque {
  nome: string;
  ref: string | null;
  categoria: string | null;
  cor: string | null;
  tamanho: string | null;
  tipo: string;
  unidade: string;
  estoque: number;
  estoque_min: number;
}
const qt = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(2).replace(".", ","));

export async function gerarRelatorioEstoque(linhas: LinhaEstoque[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bld = await doc.embedFont(StandardFonts.HelveticaBold);
  const M = 34;
  const ix = M;
  const iw = A4W - 2 * M;
  let page = doc.addPage([A4W, A4H]);
  let y = 0;
  const SLATE = hx("#334155"), LINEC2 = hx("#cbd5e1"), GREY2 = hx("#eef1f5"),
    REDBG = hx("#fef2f2"), RED = hx("#b91c1c"), GREEN2 = hx("#047857"), BLUE = hx("#1d4ed8");

  const T = (s: string, x: number, yTop: number, size: number, f: PDFFont, c = INK) =>
    page.drawText(s, { x, y: A4H - yTop, size, font: f, color: c });
  const TR = (s: string, xr: number, yTop: number, size: number, f: PDFFont, c = INK) =>
    page.drawText(s, { x: xr - f.widthOfTextAtSize(s, size), y: A4H - yTop, size, font: f, color: c });
  const R = (x: number, yTop: number, w: number, h: number, c = INK) =>
    page.drawRectangle({ x, y: A4H - yTop - h, width: w, height: h, color: c });
  const seg = (x1: number, y1: number, x2: number, c: ReturnType<typeof rgb>, th = 0.7) =>
    page.drawLine({ start: { x: x1, y: A4H - y1 }, end: { x: x2, y: A4H - y1 }, thickness: th, color: c });
  const quebra = (need: number) => {
    if (y + need > A4H - 40) { page = doc.addPage([A4W, A4H]); y = 40; }
  };

  // Cabeçalho
  R(0, 0, A4W, 60, NAVY);
  T("BIG TRICOT", ix, 28, 17, bld, WHITE);
  T("HOME DECOR", ix + 2, 40, 7, reg, hx("#c7d2e0"));
  TR("RELATÓRIO DE ESTOQUE", ix + iw, 26, 13, bld, WHITE);
  TR(`Peças em estoque · gerado ${geradoEm()}`, ix + iw, 40, 8.5, reg, hx("#c7d2e0"));
  y = 80;

  // Resumo
  const totalPecas = linhas.reduce((s, l) => s + (Number(l.estoque) || 0), 0);
  const faltas = linhas.filter((l) => (Number(l.estoque) || 0) < (Number(l.estoque_min) || 0));
  const sobras = linhas.filter((l) => (Number(l.estoque_min) || 0) > 0 && (Number(l.estoque) || 0) > (Number(l.estoque_min) || 0));
  const resumo = (x: number, n: string, l: string, cor: ReturnType<typeof rgb>) => {
    T(n, x, y + 16, 18, bld, cor);
    T(l, x, y + 30, 8.5, reg, MUTE);
  };
  R(ix, y, iw, 40, hx("#f8fafc"));
  resumo(ix + 14, String(linhas.length), "PRODUTOS", INK);
  resumo(ix + 150, String(faltas.length), "EM FALTA", faltas.length ? RED : INK);
  resumo(ix + 280, String(sobras.length), "COM SOBRA", BLUE);
  resumo(ix + 410, qt(totalPecas), "PEÇAS TOTAIS", INK);
  y += 54;

  // Colunas: Produto | Ref | Cor · Tam | Estoque | Mín | Saldo | Situação
  const cRef = ix + iw * 0.34, cCT = ix + iw * 0.45, cEst = ix + iw * 0.70, cMin = ix + iw * 0.80, cSal = ix + iw * 0.90, cSit = ix + iw;

  // Agrupa por categoria (organizado)
  const grupos = new Map<string, LinhaEstoque[]>();
  for (const l of linhas) {
    const k = (l.categoria || "").trim() || "Sem categoria";
    (grupos.get(k) || grupos.set(k, []).get(k)!).push(l);
  }
  const nomesCat = [...grupos.keys()].sort((a, b) => a.localeCompare(b, "pt"));

  for (const cat of nomesCat) {
    const itens = grupos.get(cat)!.sort((a, b) => a.nome.localeCompare(b.nome, "pt"));
    quebra(40);
    // título da categoria
    R(ix, y, iw, 20, GREY2);
    T(cat, ix + 8, y + 14, 11, bld, NAVY);
    TR(`${itens.length} produto(s)`, ix + iw - 8, y + 14, 9, bld, SLATE);
    y += 20;
    // cabeçalho da tabela
    T("PRODUTO", ix + 6, y + 12, 8, bld, SLATE);
    T("REF", cRef, y + 12, 8, bld, SLATE);
    T("COR · TAM", cCT, y + 12, 8, bld, SLATE);
    TR("ESTOQUE", cEst, y + 12, 8, bld, SLATE);
    TR("MÍN.", cMin, y + 12, 8, bld, SLATE);
    TR("SALDO", cSal, y + 12, 8, bld, SLATE);
    TR("SITUAÇÃO", cSit, y + 12, 8, bld, SLATE);
    y += 16;
    seg(ix, y, ix + iw, LINEC2);
    for (const l of itens) {
      quebra(18);
      const est = Number(l.estoque) || 0, mn = Number(l.estoque_min) || 0, saldo = est - mn;
      const falta = saldo < 0;
      const sobra = mn > 0 && saldo > 0;
      if (falta) R(ix, y, iw, 17, REDBG); // destaca linha em falta
      T(fit(l.nome, bld, 9.5, cRef - ix - 12), ix + 6, y + 13, 9.5, bld, falta ? RED : INK);
      T(l.tipo === "kit" ? ("KIT " + codigoVisivel(l.ref || "")).trim() : (l.ref || "—"), cRef, y + 13, 8.5, reg, SLATE);
      T(fit(`${escrita(l.cor) || "—"}${l.tamanho ? " · " + l.tamanho : ""}`, reg, 8.5, cEst - cCT - 40), cCT, y + 13, 8.5, reg, SLATE);
      TR(`${qt(est)} ${l.unidade || ""}`, cEst, y + 13, 9, bld, INK);
      TR(mn ? qt(mn) : "—", cMin, y + 13, 9, reg, SLATE);
      TR((saldo > 0 ? "+" : "") + qt(saldo), cSal, y + 13, 9, bld, falta ? RED : sobra ? BLUE : SLATE);
      TR(falta ? "FALTA" : sobra ? "SOBRA" : "OK", cSit, y + 13, 9, bld, falta ? RED : sobra ? BLUE : GREEN2);
      y += 17;
      seg(ix, y, ix + iw, hx("#eef0f4"), 0.5);
    }
    y += 12;
  }

  if (linhas.length === 0) {
    T("Nenhum produto ativo no estoque.", ix, y + 20, 12, reg, MUTE);
  }
  return await doc.save();
}

// ── Ordem de Compra (materiais) — PDF p/ enviar ao gestor/fornecedor ──────────
// Cabeçalho navy com os dados da empresa, bloco do fornecedor e tabela de itens
// (#, Material, Un, Qtde, Vl Unit., Vl Total) com total estimado e assinaturas.
export interface OrdemCompraItem {
  nome: string;
  tamanho?: string | null;
  cor?: string | null;
  codigo?: string | null;
  unidade?: string | null;
  saldo?: number | null;   // estoque atual
  minimo?: number | null;  // estoque mínimo
  qtd: number;
  preco?: number | null;
}
export interface OrdemCompraDados {
  empresa: { nome?: string | null; cnpj?: string | null; endereco?: string | null; telefone?: string | null; email?: string | null };
  fornecedor: { nome?: string | null; contato?: string | null; telefone?: string | null; email?: string | null; cnpj?: string | null };
  numero: string;
  data: string;
  data_entrega?: string | null;
  forma_pagamento?: string | null;
  obs?: string | null;
  itens: OrdemCompraItem[];
}

export async function gerarOrdemCompra(d: OrdemCompraDados): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bld = await doc.embedFont(StandardFonts.HelveticaBold);
  // PDF em PAISAGEM (horizontal): mais largura pra caber todas as colunas (ex.: embalagem).
  const PW = A4H, PH = A4W;
  const M = 34, ix = M, iw = PW - 2 * M;
  let page = doc.addPage([PW, PH]);
  let y = 0;
  const SLATE = hx("#334155"), LINEC2 = hx("#cbd5e1"), GREY2 = hx("#eef1f5");

  const T = (s: string, x: number, yTop: number, size: number, f: PDFFont, c = INK) =>
    page.drawText(s, { x, y: PH - yTop, size, font: f, color: c });
  const TR = (s: string, xr: number, yTop: number, size: number, f: PDFFont, c = INK) =>
    page.drawText(s, { x: xr - f.widthOfTextAtSize(s, size), y: PH - yTop, size, font: f, color: c });
  const R = (x: number, yTop: number, w: number, h: number, c = INK) =>
    page.drawRectangle({ x, y: PH - yTop - h, width: w, height: h, color: c });
  const RB = (x: number, yTop: number, w: number, h: number, c: ReturnType<typeof rgb>, bw = 0.8) =>
    page.drawRectangle({ x, y: PH - yTop - h, width: w, height: h, borderColor: c, borderWidth: bw });
  const seg = (x1: number, y1: number, x2: number, c: ReturnType<typeof rgb>, th = 0.7) =>
    page.drawLine({ start: { x: x1, y: PH - y1 }, end: { x: x2, y: PH - y1 }, thickness: th, color: c });

  const e = d.empresa || {}, f = d.fornecedor || {};
  // Cabeçalho (faixa navy)
  R(0, 0, PW, 72, NAVY);
  T(fit(e.nome || "BIG TRICOT", bld, 20, iw * 0.58), ix, 34, 20, bld, WHITE);
  const subEmp = [e.cnpj ? "CNPJ: " + e.cnpj : "", e.telefone || "", e.email || ""].filter(Boolean).join("   ·   ");
  if (subEmp) T(fit(subEmp, reg, 8.5, iw * 0.58), ix + 2, 50, 8.5, reg, hx("#c7d2e0"));
  if (e.endereco) T(fit(e.endereco, reg, 8, iw * 0.58), ix + 2, 62, 8, reg, hx("#aab8cc"));
  TR("ORDEM DE COMPRA", ix + iw, 30, 15, bld, WHITE);
  TR("Nº " + d.numero, ix + iw, 48, 9.5, reg, hx("#c7d2e0"));
  TR("Data: " + d.data, ix + iw, 62, 9.5, reg, hx("#c7d2e0"));

  // Bloco do fornecedor
  y = 92;
  const fh = 54;
  R(ix, y, iw, fh, hx("#f8fafc"));
  RB(ix, y, iw, fh, LINEC2, 0.8);
  T("FORNECEDOR", ix + 12, y + 16, 8.5, bld, MUTE);
  T(fit(f.nome || "—", bld, 13, iw - 24), ix + 12, y + 34, 13, bld, INK);
  const fl: string[] = [];
  if (f.contato) fl.push("Contato: " + f.contato);
  if (f.telefone) fl.push("Tel: " + f.telefone);
  if (f.cnpj) fl.push("CNPJ: " + f.cnpj);
  if (f.email) fl.push(f.email);
  if (fl.length) T(fit(fl.join("   ·   "), reg, 9, iw - 24), ix + 12, y + 48, 9, reg, SLATE);
  y += fh + 20;

  // Colunas da tabela (todas em frações da largura útil → alinhamento padronizado)
  const RED = hx("#b91c1c"), ZEBRA = hx("#f8fafc");
  const cNum = ix;                              // # (esquerda)
  const cCod = ix + 16;                         // CÓD. (esquerda)
  const cMat = ix + 16 + Math.round(iw * 0.115); // MATERIAL (esquerda)
  const cUn = ix + Math.round(iw * 0.46);        // UN (esquerda)
  const cEst = ix + Math.round(iw * 0.58);       // ESTOQUE (borda direita)
  const cMin = ix + Math.round(iw * 0.66);       // MÍNIMO (borda direita)
  const cComp = ix + Math.round(iw * 0.76);      // COMPRAR (borda direita)
  const cVlr = ix + Math.round(iw * 0.88);       // V. UNIT (borda direita)
  const cTot = ix + iw;                          // TOTAL (borda direita)
  const RH = 19; // altura fixa de cada linha (padroniza)

  const cabTabela = () => {
    R(ix, y, iw, 20, GREY2);
    T("#", cNum + 3, y + 13, 7.5, bld, SLATE);
    T("CÓD.", cCod, y + 13, 7.5, bld, SLATE);
    T("MATERIAL", cMat, y + 13, 7.5, bld, SLATE);
    T("UN", cUn, y + 13, 7.5, bld, SLATE);
    TR("ESTOQUE", cEst, y + 13, 7.5, bld, SLATE);
    TR("MÍNIMO", cMin, y + 13, 7.5, bld, SLATE);
    TR("COMPRAR", cComp, y + 13, 7.5, bld, SLATE);
    TR("V. UNIT.", cVlr, y + 13, 7.5, bld, SLATE);
    TR("TOTAL", cTot, y + 13, 7.5, bld, SLATE);
    y += 20;
    seg(ix, y, ix + iw, LINEC2);
  };
  cabTabela();

  let total = 0;
  d.itens.forEach((it, i) => {
    if (y + RH > PH - 80) { page = doc.addPage([PW, PH]); y = 40; cabTabela(); }
    const qtd = Number(it.qtd) || 0, unit = Number(it.preco) || 0, tot = qtd * unit;
    const temSaldo = it.saldo != null, temMin = it.minimo != null;
    const saldo = Number(it.saldo) || 0, minimo = Number(it.minimo) || 0;
    const baixo = temSaldo && temMin && saldo < minimo;
    total += tot;
    if (i % 2 === 1) R(ix, y, iw, RH, ZEBRA); // zebra discreta
    const desc = (it.nome || "") +
      (it.tamanho ? " · " + it.tamanho : "") +
      (escrita(it.cor) ? " · " + escrita(it.cor) : "");
    const cod = String(it.codigo || "");
    const baseY = y + 13;
    T(String(i + 1), cNum + 2, baseY, 8.5, reg, SLATE);
    T(fit(cod, bld, 8.5, cMat - cCod - 6), cCod, baseY, 8.5, bld, INK);
    T(fit(desc, reg, 9, cUn - cMat - 6), cMat, baseY, 9, reg, INK);
    T(fit(it.unidade || "", reg, 8.5, cEst - cUn - 6), cUn, baseY, 8.5, reg, SLATE);
    TR(temSaldo ? qt(saldo) : "—", cEst, baseY, 8.5, baixo ? bld : reg, baixo ? RED : SLATE);
    TR(temMin ? qt(minimo) : "—", cMin, baseY, 8.5, reg, SLATE);
    TR(qt(qtd), cComp, baseY, 9, bld, QBLUE);
    TR(unit ? money(unit) : "—", cVlr, baseY, 8.5, reg);
    TR(unit ? money(tot) : "—", cTot, baseY, 8.5, bld);
    y += RH;
    seg(ix, y, ix + iw, hx("#eef0f4"), 0.5);
  });

  // Total geral
  y += 8;
  if (y + 28 > PH - 60) { page = doc.addPage([PW, PH]); y = 40; }
  R(ix, y, iw, 28, NAVY);
  T(`${d.itens.length} ${d.itens.length === 1 ? "item" : "itens"}`, ix + 12, y + 18, 10, bld, WHITE);
  TR("TOTAL ESTIMADO: " + money(total), ix + iw - 12, y + 18, 13, bld, WHITE);
  y += 28 + 18;

  // Data de entrega + Forma de pagamento + Observação (quando preenchidos)
  const dent = (d.data_entrega || "").trim(), fpag = (d.forma_pagamento || "").trim(), obsv = (d.obs || "").trim();
  if (dent || fpag || obsv) {
    if (y + 63 > PH - 70) { page = doc.addPage([PW, PH]); y = 40; }
    if (dent) { T("Data de entrega:", ix, y + 10, 9, bld, SLATE); T(fit(dent, reg, 9.5, iw - 110), ix + 100, y + 10, 9.5, reg, INK); y += 17; }
    if (fpag) { T("Forma de pagamento:", ix, y + 10, 9, bld, SLATE); T(fit(fpag, reg, 9.5, iw - 128), ix + 120, y + 10, 9.5, reg, INK); y += 17; }
    if (obsv) { T("Observação:", ix, y + 10, 9, bld, SLATE); T(fit(obsv, reg, 9.5, iw - 82), ix + 74, y + 10, 9.5, reg, INK); y += 17; }
    y += 14;
  } else {
    y += 10;
  }

  // Assinaturas
  if (y + 40 > PH - 24) { page = doc.addPage([PW, PH]); y = PH - 90; }
  const half = (iw - 40) / 2;
  seg(ix, y, ix + half, LINEC2, 0.8);
  seg(ix + iw - half, y, ix + iw, LINEC2, 0.8);
  T("Comprador", ix, y + 13, 9, reg, MUTE);
  T("Fornecedor", ix + iw - half, y + 13, 9, reg, MUTE);

  return await doc.save();
}

// ── Pedido da LOJA/REPRESENTANTE (B2B) — PDF bonito pro rep enviar ao cliente ─────────
export interface PedidoLojaItem { produto: string; cor: string; tamanho: string; qtd: number; valor: number }
export interface PedidoLojaPdf {
  numero: string;
  cliente: string;
  razaoSocial?: string; // sai numa linha própria logo abaixo do nome fantasia
  cnpj?: string;
  representante?: string;
  formaPagamento?: string;
  emissao: string;        // dd/mm/aaaa
  observacao?: string;
  itens: PedidoLojaItem[];
  total: number;
  whatsapp?: string;      // contato da Big no rodapé (só dígitos)
  statusLabel?: string;   // situação do pedido (ex.: "Aguardando confirmação")
}
function brlPdf(n: number): string {
  const neg = n < 0; const v = Math.abs(Math.round(n * 100) / 100).toFixed(2);
  const [ip, dp] = v.split("."); let out = ""; for (let i = 0; i < ip.length; i++) { if (i > 0 && (ip.length - i) % 3 === 0) out += "."; out += ip[i]; }
  return (neg ? "-" : "") + "R$ " + out + "," + dp;
}
function telBr(d?: string): string {
  const s = String(d || "").replace(/\D/g, ""); if (s.length < 10) return s;
  const ddd = s.slice(0, 2), resto = s.slice(2);
  return resto.length === 9 ? `(${ddd}) ${resto.slice(0, 5)}-${resto.slice(5)}` : `(${ddd}) ${resto.slice(0, 4)}-${resto.slice(4)}`;
}
export async function gerarPdfPedidoLoja(
  d: PedidoLojaPdf,
  cores: Record<string, { hex?: string; foto?: Uint8Array }> = {},
  logo?: Uint8Array
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bld = await doc.embedFont(StandardFonts.HelveticaBold);
  const M = 36, iw = A4W - 2 * M, ix = M;

  // Fotos das cores (textura real que o cliente pediu) → PDFImage, por nome em CAIXA ALTA.
  const fotos = new Map<string, PDFImage>();
  for (const [k, v] of Object.entries(cores)) {
    if (!v.foto || v.foto.length < 4) continue;
    try { fotos.set(k.trim().toUpperCase(), v.foto[0] === 0x89 && v.foto[1] === 0x50 ? await doc.embedPng(v.foto) : await doc.embedJpg(v.foto)); } catch { /* ignora foto inválida */ }
  }
  const corInfo = (nome: string) => cores[(nome || "").trim().toUpperCase()] || {};

  let page = doc.addPage([A4W, A4H]);
  const T = (s: string, x: number, yTop: number, size: number, f: PDFFont, c = INK) => page.drawText(s, { x, y: A4H - yTop, size, font: f, color: c });
  const TR = (s: string, xr: number, yTop: number, size: number, f: PDFFont, c = INK) => page.drawText(s, { x: xr - f.widthOfTextAtSize(s, size), y: A4H - yTop, size, font: f, color: c });
  const TC = (s: string, xc: number, yTop: number, size: number, f: PDFFont, c = INK) => page.drawText(s, { x: xc - f.widthOfTextAtSize(s, size) / 2, y: A4H - yTop, size, font: f, color: c });
  const R = (x: number, yTop: number, w: number, h: number, c = INK) => page.drawRectangle({ x, y: A4H - yTop - h, width: w, height: h, color: c });
  const L = (x1: number, yTop: number, x2: number, c = LINEC, th = 1) => page.drawLine({ start: { x: x1, y: A4H - yTop }, end: { x: x2, y: A4H - yTop }, thickness: th, color: c });
  const Circ = (cx: number, cyTop: number, rr: number, c: ReturnType<typeof rgb>) => page.drawCircle({ x: cx, y: A4H - cyTop, size: rr, color: c, borderColor: hx("#cbbfa8"), borderWidth: 0.6 });

  // Colunas (metade direita = qtd / unit / subtotal)
  const cSub = ix + iw;                 // subtotal (direita)
  const cUnit = ix + iw - 92;           // unit (direita)
  const cQtd = ix + iw - 170;           // qtd (centro)
  const thumbX = ix, thumbS = 46;       // miniatura
  const txtX = ix + thumbS + 12;        // texto do produto
  const txtMax = cQtd - 22 - txtX;      // largura do nome

  // CABEÇALHO navy — usa o logotipo (versão branca) quando disponível; senão, texto.
  const bh = 88;
  R(0, 0, A4W, bh, NAVY);
  let logoImg: PDFImage | null = null;
  if (logo && logo.length > 4) {
    try { logoImg = logo[0] === 0x89 && logo[1] === 0x50 ? await doc.embedPng(logo) : await doc.embedJpg(logo); } catch { logoImg = null; }
  }
  if (logoImg) {
    const lh = 52, lw = lh * (logoImg.width / logoImg.height);
    page.drawImage(logoImg, { x: ix, y: A4H - 18 - lh, width: lw, height: lh });
  } else {
    T("BIG TRICOT", ix, 42, 24, bld, WHITE);
    T("HOME DECOR · ATACADO", ix + 2, 58, 7.5, reg, hx("#c7d2e0"));
  }
  TR("PEDIDO", cSub, 40, 15, bld, WHITE);
  TR("Nº " + d.numero, cSub, 57, 10, reg, hx("#c7d2e0"));
  TR(d.emissao, cSub, 70, 9, reg, hx("#9fb0c7"));

  // DADOS do cliente
  let y = bh + 28;
  const info = (k: string, v: string) => {
    T(k, ix, y, 8, bld, MUTE);
    T(fit(v, bld, 10.5, iw - 132), ix + 132, y, 10.5, bld, INK);
    L(ix, y + 7, ix + iw, hx("#f1ede5"), 0.8);
    y += 22;
  };
  if (d.razaoSocial && d.razaoSocial.trim() && d.razaoSocial.trim().toLowerCase() !== (d.cliente || "").trim().toLowerCase()) { info("RAZÃO SOCIAL", d.razaoSocial.trim()); info("FANTASIA", d.cliente || "—"); }
  else info("CLIENTE", d.cliente || "—");
  if (d.cnpj) info("CNPJ", docFmt(d.cnpj));
  if (d.representante) info("REPRESENTANTE", d.representante);
  if (semAvisoJuros(d.formaPagamento)) info("FORMA DE PAGAMENTO", semAvisoJuros(d.formaPagamento));
  y += 10;

  // Cabeçalho da tabela
  const cabTabela = () => {
    T("PRODUTO", txtX, y, 8.5, bld, MUTE);
    TC("QTD", cQtd, y, 8.5, bld, MUTE);
    TR("UNIT.", cUnit, y, 8.5, bld, MUTE);
    TR("SUBTOTAL", cSub, y, 8.5, bld, MUTE);
    y += 9; L(ix, y, ix + iw, LINEC, 1.3); y += 16;
  };
  cabTabela();

  for (const it of d.itens) {
    const rowH = 54;
    if (y + rowH > A4H - 96) { page = doc.addPage([A4W, A4H]); y = 46; cabTabela(); }
    const topo = y - 4;
    // Miniatura: foto da cor; senão preenche com o hex; senão cinza claro.
    const ci = corInfo(it.cor);
    const img = fotos.get((it.cor || "").trim().toUpperCase());
    if (img) {
      page.drawImage(img, { x: thumbX, y: A4H - topo - thumbS, width: thumbS, height: thumbS });
    } else {
      R(thumbX, topo, thumbS, thumbS, ci.hex ? hx(ci.hex) : hx("#ece7df"));
    }
    page.drawRectangle({ x: thumbX, y: A4H - topo - thumbS, width: thumbS, height: thumbS, borderColor: hx("#e3ddd1"), borderWidth: 0.8 });
    // Nome + cor (swatch) + tamanho
    const nome = fit(escrita(it.produto) || "—", bld, 12.5, txtMax);
    T(nome, txtX, topo + 14, 12.5, bld, hx("#2c2721"));
    let mx = txtX;
    if (ci.hex) { Circ(txtX + 5, topo + 30, 5, hx(ci.hex)); mx = txtX + 16; }
    const meta = [escrita(it.cor), it.tamanho].filter(Boolean).join("  ·  ");
    if (meta) T(fit(meta, reg, 9.5, cQtd - 30 - mx), mx, topo + 33, 9.5, reg, hx("#6b7280"));
    // Quantidade / unit / subtotal (alinhados ao centro vertical da linha)
    TC(String(it.qtd), cQtd, topo + 24, 12.5, bld, INK);
    TR(brlPdf(it.valor), cUnit, topo + 24, 10, reg, hx("#555"));
    TR(brlPdf(it.qtd * it.valor), cSub, topo + 24, 12, bld, hx("#2c2721"));
    y = topo + thumbS + 10;
    L(ix, y - 5, ix + iw, hx("#f3efe8"), 0.8);
  }

  // TOTAL
  if (y + 44 > A4H - 80) { page = doc.addPage([A4W, A4H]); y = 46; }
  y += 6;
  R(cQtd - 6, y - 6, cSub - (cQtd - 6), 34, GREY);
  T("TOTAL DO PEDIDO", cQtd + 4, y + 16, 9.5, bld, MUTE);
  TR(brlPdf(d.total), cSub - 10, y + 17, 15, bld, NAVY);
  y += 48;

  // Observação
  if (d.observacao) {
    const obsLines = wrap(d.observacao, reg, 9.5, iw - 24);
    const boxH = 16 + obsLines.length * 13 + 6;
    if (y + boxH > A4H - 70) { page = doc.addPage([A4W, A4H]); y = 46; }
    page.drawRectangle({ x: ix, y: A4H - y - boxH, width: iw, height: boxH, color: hx("#faf7f1"), borderColor: hx("#efe9de"), borderWidth: 0.8 });
    T("OBSERVAÇÃO", ix + 12, y + 14, 8, bld, hx("#9a8f7d"));
    let oy = y + 28; for (const ln of obsLines) { T(ln, ix + 12, oy, 9.5, reg, hx("#5f584e")); oy += 13; }
    y += boxH + 10;
  }

  // RODAPÉ (faixa clara): situação do pedido + contato da Big
  const fy = A4H - 40;
  page.drawRectangle({ x: 0, y: 0, width: A4W, height: 46, color: hx("#f7f4ee") });
  L(0, A4H - 46, A4W, hx("#efe9de"), 1);
  if (d.statusLabel) {
    const w = reg.widthOfTextAtSize(d.statusLabel, 9) + 18;
    page.drawRectangle({ x: ix, y: A4H - fy - 13, width: w, height: 18, color: hx("#eef2ff") });
    T(d.statusLabel, ix + 9, fy, 9, bld, hx("#4338ca"));
  }
  const contatos: string[] = [];
  if (d.whatsapp) contatos.push("WhatsApp " + telBr(d.whatsapp));
  contatos.push("Pedido gerado pelo catalogo Big Tricot");
  TR(contatos.join("   ·   "), cSub, fy, 8.5, reg, MUTE);

  return await doc.save();
}


// ── ROMANEIO DE SEPARAÇÃO (pronta entrega): cada KIT aparece com as peças que saem do estoque, uma linha por peça
// (cada peça vai em embalagem própria, com sua etiqueta de código de barras). Colunas Sep./Rev. para ticar.
export interface SepLinha { produto: string; ref: string; tamanho: string; cor: string; qtd: number }
export interface SepGrupo { titulo: string; ref: string; cor: string; qtdRotulo: string; comp: string; nota: string; linhas: SepLinha[] }

export async function gerarPdfSeparacao(ped: PedidoInfo, grupos: SepGrupo[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bld = await doc.embedFont(StandardFonts.HelveticaBold);
  let logoImg: PDFImage | null = null;
  try { logoImg = await doc.embedPng(LOGO_BT_PNG); } catch { logoImg = null; }
  const M = 34, ix = M, iw = A4W - 2 * M;
  let page = doc.addPage([A4W, A4H]);
  const T = (s: string, x: number, yTop: number, size: number, f: PDFFont, c = INK) => page.drawText(s, { x, y: A4H - yTop, size, font: f, color: c });
  const TR = (s: string, xr: number, yTop: number, size: number, f: PDFFont, c = INK) => page.drawText(s, { x: xr - f.widthOfTextAtSize(s, size), y: A4H - yTop, size, font: f, color: c });
  const R = (x: number, yTop: number, w: number, h: number, c = INK) => page.drawRectangle({ x, y: A4H - yTop - h, width: w, height: h, color: c });
  const L = (x1: number, y1: number, x2: number, c: ReturnType<typeof rgb>, th = 1) => page.drawLine({ start: { x: x1, y: A4H - y1 }, end: { x: x2, y: A4H - y1 }, thickness: th, color: c });
  const box = (cx: number, yTop: number) => page.drawRectangle({ x: cx - 7, y: A4H - yTop - 7, width: 14, height: 14, borderColor: hx("#94a3b8"), borderWidth: 1 });

  // Cabeçalho
  const bh = 88;
  R(0, 0, A4W, bh, NAVY);
  if (logoImg) { const lh = 40; page.drawImage(logoImg, { x: ix, y: A4H - (bh - lh) / 2 - lh, width: lh * LOGO_BT_ASPECT, height: lh }); }
  else { T("BIG TRICOT", ix, 44, 24, bld, WHITE); }
  T("Romaneio de Separação", ix + 230, 40, 16, bld, WHITE);
  T("Pronta entrega · estoque", ix + 230, 58, 10, reg, hx("#c7d2e0"));
  const sw = 16 + bld.widthOfTextAtSize("PRONTA ENTREGA", 9);
  R(ix + iw - sw, 42, sw, 20, GREEN);
  T("PRONTA ENTREGA", ix + iw - sw + 8, 56, 9, bld, WHITE);
  TR(`Gerado em ${geradoEm()}`, ix + iw, 80, 8, reg, hx("#8fa0b8"));
  let y = bh + 26;
  const info = (k: string, v: string, vc = INK) => { T(k, ix, y, 8.5, bld, MUTE); T(fit(v, bld, 10, iw - 144), ix + 140, y, 10, bld, vc); y += 20; };
  { const ic = identCliente(ped); if (ic.razao) { T("RAZÃO SOCIAL", ix, y, 8.5, bld, MUTE); const ls = wrap(ic.razao, bld, 9.5, iw - 144).slice(0, 2); ls.forEach((l, k) => T(l, ix + 140, y + k * 11.5, 9.5, bld, INK)); y += 9 + ls.length * 11.5; } info(ic.razao ? "FANTASIA" : "CLIENTE", ic.fantasia); if (docFmt(ped.cnpj)) info("CNPJ", docFmt(ped.cnpj)); }
  if (ped.representante && ped.representante.trim() && ped.representante.trim() !== "—") info("REPRESENTANTE", ped.representante);
  info("PEDIDO", ped.numero);
  T("DATAS", ix, y, 8.5, bld, MUTE);
  T("Emissão: " + (ped.emissao || "—"), ix + 140, y, 10, bld); T("Entrega: " + (ped.entrega || "—"), ix + 140 + iw * 0.36, y, 10, bld); y += 22;
  if (ped.observacao && ped.observacao.trim()) {
    T("OBSERVAÇÃO", ix, y, 8.5, bld, MUTE);
    for (const ln of wrap(ped.observacao.trim().toUpperCase(), bld, 10, iw - 144)) { T(ln, ix + 140, y, 10, bld, REDC); y += 14; }
    y += 4;
  }
  y += 6;
  const barra = () => { R(ix, y, iw, 26, NAVY); T("ITENS • PRONTA ENTREGA", ix + 10, y + 17, 12, bld, WHITE); y += 26 + 10; };
  barra();

  const cProd = ix + 10, cRef = ix + iw * 0.2, cTam = ix + iw * 0.4, cCor = ix + iw * 0.56, cQtd = ix + iw * 0.76, cSep = ix + iw * 0.85, cRev = ix + iw * 0.95;
  const swatch = (cor: string) => {
    const k = (cor || "").trim().toUpperCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
    const h = SW[k] || SW[(cor || "").trim().toUpperCase()] || "#cbd5e1";
    return hx(h);
  };
  let total = 0;
  for (const g of grupos) {
    const nL = g.linhas.length;
    const alt = 32 + 22 + 20 + nL * 26 + 30 + 14;
    if (y + alt > A4H - 50) { page = doc.addPage([A4W, A4H]); y = 40; }
    // título do kit
    R(ix, y, iw, 32, GREY);
    let tx = ix + 10;
    const titSep = fit(g.titulo, bld, 12.5, iw * 0.34);
    T(titSep, tx, y + 21, 12.5, bld); tx += bld.widthOfTextAtSize(titSep, 12.5) + 10;
    // CÓDIGO COMPLETO do kit/produto (o mesmo da etiqueta física), em destaque: é o que localiza a mercadoria no estoque
    if (g.ref) { const rt = "REF: " + g.ref, rw = bld.widthOfTextAtSize(rt, 11); page.drawRectangle({ x: tx, y: A4H - y - 25, width: rw + 12, height: 19, color: rgb(1, 1, 1), borderColor: INK, borderWidth: 1 }); T(rt, tx + 6, y + 20, 11, bld); tx += rw + 12 + 12; }
    page.drawRectangle({ x: tx, y: A4H - y - 24, width: 11, height: 11, color: swatch(g.cor) });
    T(fit(escrita(g.cor) || "—", bld, 12, iw * 0.25), tx + 17, y + 21, 12, bld);
    TR(g.qtdRotulo, ix + iw - 10, y + 21, 12.5, bld);
    y += 32;
    const sub = [g.comp, g.nota].filter(Boolean).join(" • ");
    if (sub) T(fit(sub, reg, 9.5, iw - 20), ix + 10, y + 16, 9.5, reg, hx("#4b5563"));
    y += 22;
    T("Produto", cProd, y + 8, 8, bld, INK); T("Referência", cRef, y + 8, 8, bld, INK); T("Tamanho", cTam, y + 8, 8, bld, INK); T("Cor", cCor, y + 8, 8, bld, INK);
    TR("Qtd.", cQtd + 14, y + 8, 8, bld, INK); T("Sep.", cSep - 8, y + 8, 8, bld, INK); T("Rev.", cRev - 8, y + 8, 8, bld, INK);
    y += 12; L(ix, y, ix + iw, LINEC, 1); y += 4;
    for (const ln of g.linhas) {
      T(fit(escrita(ln.produto), reg, 10, cRef - cProd - 6), cProd, y + 17, 10, reg);
      T(fit(ln.ref || "—", bld, 10, cTam - cRef - 6), cRef, y + 17, 10, bld);
      T(ln.tamanho || "—", cTam, y + 17, 10, reg);
      T(fit(escrita(ln.cor) || "—", reg, 8, cQtd - cCor - 20), cCor, y + 15, 8, reg);
      TR(String(ln.qtd), cQtd + 14, y + 17, 12, bld);
      box(cSep, y + 7); box(cRev, y + 7);
      total += ln.qtd;
      y += 26; L(ix, y - 3, ix + iw, LINEC, 0.8);
    }
    const tg = g.linhas.reduce((s, l) => s + l.qtd, 0);
    R(ix, y, iw, 28, GREY);
    T("Total do kit", ix + 10, y + 18, 11, bld, hx("#374151"));
    TR(tg + (tg === 1 ? " peça" : " peças"), ix + iw - 10, y + 18, 11, bld);
    y += 28 + 14;
  }
  T(`TOTAL A SEPARAR: ${total} ${total === 1 ? "peça" : "peças"}`, ix, y + 8, 10, bld, hx("#374151"));
  return doc.save();
}

// ── Comprovante de pagamento das costureiras (romaneios incluídos, descontos e líquido) ──
export interface ComprovanteDados {
  costureira: string; data: string; bruto: number; descontos: number; liquido: number; usuario: string | null;
  estornado_em: string | null; estornado_por: string | null; estorno_motivo: string | null;
  itens: {
    romaneios: { numero: string; cliente: string | null; total_pecas: number; total_valor: number; data_saida: string | null; data_retorno: string | null; servicos: { nome: string; qtd: number; valorUnit: number; total: number }[] }[];
    descontos: { descricao: string | null; valor: number; data: string | null }[];
  };
}
export async function gerarComprovantePagamento(d: ComprovanteDados): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bld = await doc.embedFont(StandardFonts.HelveticaBold);
  const M = 40, iw = A4W - 2 * M;
  const dia = (s: string | null) => (s ? s.slice(0, 10).split("-").reverse().join("/") : "-");
  // a fonte do PDF só aceita o alfabeto latino
  const limpo = (s: unknown) => String(s ?? "").replace(/[^\x20-\xFF]/g, " ");
  let page = doc.addPage([A4W, A4H]);
  let y = 40;
  const T = (s: string, x: number, size: number, f: PDFFont, c = INK) => page.drawText(limpo(s), { x, y: A4H - y, size, font: f, color: c });
  const TR = (s: string, size: number, f: PDFFont, c = INK, xr = M + iw) => T(s, xr - f.widthOfTextAtSize(limpo(s), size), size, f, c);
  const linha = () => page.drawLine({ start: { x: M, y: A4H - y }, end: { x: M + iw, y: A4H - y }, thickness: 0.6, color: LINEC });
  const cabe = (h: number) => { if (y + h > A4H - 50) { page = doc.addPage([A4W, A4H]); y = 50; } };

  T("BIG TRICOT", M, 18, bld, NAVY); TR("COMPROVANTE DE PAGAMENTO - COSTURA", 12, bld, NAVY); y += 16;
  T(`Emitido em ${geradoEm()}`, M, 8.5, reg, MUTE); y += 20;
  if (d.estornado_em) {
    T(`PAGAMENTO ESTORNADO em ${dia(d.estornado_em)} por ${d.estornado_por || "-"}`, M, 11, bld, REDC); y += 14;
    for (const l of wrap(limpo("Motivo: " + (d.estorno_motivo || "-")), reg, 10, iw)) { cabe(14); T(l, M, 10, reg, REDC); y += 13; }
    y += 6;
  }
  T("Costureira:", M, 10, reg, MUTE); T(d.costureira, M + 70, 12, bld); TR(`Pago em ${dia(d.data)}`, 11, bld); y += 16;
  T("Registrado por:", M, 10, reg, MUTE); T(d.usuario || "-", M + 80, 10, reg); y += 14; linha(); y += 18;

  for (const r of d.itens.romaneios) {
    cabe(48 + 13 * r.servicos.length);
    T(`Romaneio ${r.numero}`, M, 10.5, bld); T(fit(limpo(r.cliente || "-"), reg, 9.5, 220), M + 130, 9.5, reg);
    TR(money(r.total_valor), 10.5, bld); y += 13;
    T(`Saída ${dia(r.data_saida)}  ·  Retorno ${dia(r.data_retorno)}  ·  ${r.total_pecas} peças`, M, 8.5, reg, MUTE); y += 13;
    for (const s of r.servicos) {
      cabe(13);
      T(fit(limpo(s.nome), reg, 9, 260), M + 12, 9, reg); T(`${s.qtd} x ${money(s.valorUnit)}`, M + 300, 9, reg); TR(money(s.total), 9, reg); y += 12;
    }
    y += 4; linha(); y += 16;
  }
  if (d.itens.descontos.length) {
    cabe(30); T("Descontos", M, 10.5, bld); y += 14;
    for (const x of d.itens.descontos) {
      cabe(13); T(fit(limpo(`${dia(x.data)}  ${x.descricao || "Desconto"}`), reg, 9, 380), M + 12, 9, reg); TR("- " + money(x.valor), 9, reg); y += 12;
    }
    y += 6; linha(); y += 16;
  }
  cabe(110);
  T(`Valor bruto (${d.itens.romaneios.length} romaneio(s))`, M, 10, reg); TR(money(d.bruto), 10, reg); y += 14;
  T("Descontos", M, 10, reg); TR("- " + money(d.descontos), 10, reg); y += 18;
  T("Valor líquido pago", M, 13, bld, NAVY); TR(money(d.liquido), 13, bld, NAVY); y += 50;
  page.drawLine({ start: { x: M, y: A4H - y }, end: { x: M + iw * 0.6, y: A4H - y }, thickness: 0.6, color: MUTE }); y += 13;
  T(`${d.costureira} - assinatura`, M, 9, reg, MUTE);
  return await doc.save();
}
