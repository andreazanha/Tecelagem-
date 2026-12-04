// Diminui a foto no próprio computador antes de enviar (sem cortar nem esticar). GIF segue como veio.
export async function reduzirImagem(arquivo: File, lado: number, q = 0.86): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(arquivo.type)) return arquivo;
  const img = await createImageBitmap(arquivo);
  try {
    const f = Math.min(1, lado / Math.max(img.width, img.height));
    const tela = document.createElement("canvas");
    tela.width = Math.round(img.width * f); tela.height = Math.round(img.height * f);
    const x = tela.getContext("2d")!; x.imageSmoothingQuality = "high"; x.drawImage(img, 0, 0, tela.width, tela.height);
    const gera = (tipo: string) => new Promise<Blob | null>((ok) => tela.toBlob(ok, tipo, q));
    let b = await gera("image/webp");
    if (!b || b.type !== "image/webp") b = await gera("image/jpeg"); // aparelho que não grava WebP
    if (!b) throw new Error("Não consegui preparar a foto.");
    return new File([b], "foto." + (b.type === "image/webp" ? "webp" : "jpg"), { type: b.type });
  } finally { img.close(); }
}
