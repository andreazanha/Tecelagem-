// Cria uma CÓPIA menor da foto no próprio computador (sem cortar nem esticar). O arquivo recebido não é alterado.
// GIF segue como veio.
export async function reduzirImagem(arquivo: File, lado: number, q = 0.9): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(arquivo.type)) return arquivo;
  let img = await createImageBitmap(arquivo);
  try {
    const f = Math.min(1, lado / Math.max(img.width, img.height));
    const w = Math.round(img.width * f), h = Math.round(img.height * f);
    // redução com o filtro de melhor qualidade do navegador: preserva pontos e tranças do tricô
    if (f < 1) { const menor = await createImageBitmap(arquivo, { resizeWidth: w, resizeHeight: h, resizeQuality: "high" }); img.close(); img = menor; }
    const tela = document.createElement("canvas");
    tela.width = w; tela.height = h;
    const x = tela.getContext("2d")!; x.imageSmoothingQuality = "high"; x.drawImage(img, 0, 0, w, h);
    const gera = (tipo: string) => new Promise<Blob | null>((ok) => tela.toBlob(ok, tipo, q));
    let b = await gera("image/webp");
    if (!b || b.type !== "image/webp") b = await gera("image/jpeg"); // aparelho que não grava WebP
    if (!b) throw new Error("Não consegui preparar a foto.");
    return new File([b], "foto." + (b.type === "image/webp" ? "webp" : "jpg"), { type: b.type });
  } finally { img.close(); }
}

// Largura e altura de uma foto.
export async function medidas(arquivo: File): Promise<{ w: number; h: number }> {
  const img = await createImageBitmap(arquivo);
  try { return { w: img.width, h: img.height }; } finally { img.close(); }
}

// Recorta um QUADRADO da foto (sx, sy, lado em pixels da própria foto) e grava uma cópia de até "max" px.
// Nunca aumenta pixels e não mexe no arquivo original.
export async function recortarQuadrado(img: ImageBitmap, sx: number, sy: number, lado: number, max: number, q = 0.9): Promise<File> {
  const s = Math.max(1, Math.round(lado)), w = Math.min(max, s);
  const x0 = Math.max(0, Math.min(img.width - s, Math.round(sx))), y0 = Math.max(0, Math.min(img.height - s, Math.round(sy)));
  const pedaco = await createImageBitmap(img, x0, y0, s, s, { resizeWidth: w, resizeHeight: w, resizeQuality: "high" });
  try {
    const tela = document.createElement("canvas");
    tela.width = w; tela.height = w;
    tela.getContext("2d")!.drawImage(pedaco, 0, 0);
    const gera = (tipo: string) => new Promise<Blob | null>((ok) => tela.toBlob(ok, tipo, q));
    let b = await gera("image/webp");
    if (!b || b.type !== "image/webp") b = await gera("image/jpeg");
    if (!b) throw new Error("Não consegui preparar a foto.");
    return new File([b], "foto." + (b.type === "image/webp" ? "webp" : "jpg"), { type: b.type });
  } finally { pedaco.close(); }
}
