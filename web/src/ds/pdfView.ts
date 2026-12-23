// Visualizador de PDF DENTRO do app (sem pop-up — o window.open é bloqueado no aplicativo).
// Mostra o PDF (blob) numa janela por cima, com Imprimir / Baixar / Fechar. O PDF é o padrão
// Big Tricot gerado no Worker (gerarPdfParte / gerarPdfCliente), com os campos de ticar.

// Nome do arquivo salvo: sempre NÚMERO DO PEDIDO + CLIENTE (ex.: "Pedido 10829C20 - SANTOS E SANTOS LTDA.pdf").
export function nomePdf(tipo: string, numero: string | number | null | undefined, cliente?: string | null): string {
  const rot = tipo === "producao" ? "Producao" : tipo === "pronta" ? "Pronta entrega" : tipo === "tassel" ? "Tassel" : "Pedido";
  return (rot + " " + String(numero ?? "").trim() + (cliente ? " - " + cliente : "")).replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim() + ".pdf";
}

export function verPdf(blob: Blob, nome = "documento.pdf", opts?: { onImprimir?: () => void }) {
  const url = URL.createObjectURL(blob);
  const bg = document.createElement("div");
  bg.style.cssText = "position:fixed;inset:0;z-index:10000;background:rgba(15,20,30,.55);display:flex;flex-direction:column;";

  const bar = document.createElement("div");
  bar.style.cssText = "display:flex;gap:8px;align-items:center;padding:8px 14px;background:#22416b;color:#fff;font:600 13px Inter,system-ui,sans-serif;flex:0 0 auto;";
  const titulo = document.createElement("span");
  titulo.textContent = nome;
  titulo.style.cssText = "margin-right:auto;font-weight:600;letter-spacing:.01em;";
  const mkBtn = (txt: string, forte = false) => {
    const b = document.createElement("button");
    b.textContent = txt;
    b.style.cssText = "border:0;border-radius:6px;padding:7px 15px;font:600 13px Inter,system-ui,sans-serif;cursor:pointer;transition:transform .05s ease, filter .1s ease;" +
      (forte ? "background:#1f7a4d;color:#fff;" : "background:rgba(255,255,255,.16);color:#fff;");
    const press = () => { b.style.transform = "translateY(1px)"; b.style.filter = "brightness(.88)"; };
    const release = () => { b.style.transform = ""; b.style.filter = ""; };
    b.addEventListener("mousedown", press);
    b.addEventListener("mouseup", release);
    b.addEventListener("mouseleave", release);
    return b;
  };
  const bImp = mkBtn("Imprimir", true);
  const bSalvar = mkBtn("Salvar PDF");
  const bFechar = mkBtn("Fechar");
  bar.append(titulo, bImp, bSalvar, bFechar);

  const frame = document.createElement("iframe");
  // sem a barra do leitor do navegador: o "salvar" dela grava com um nome de código. Quem salva é o botão de cima.
  frame.src = url + "#toolbar=0";
  frame.title = nome;
  frame.style.cssText = "flex:1 1 auto;border:0;width:100%;background:#fff;";

  bg.append(bar, frame);
  document.body.appendChild(bg);

  const baixarLink = () => { const a = document.createElement("a"); a.href = url; a.download = nome; document.body.appendChild(a); a.click(); a.remove(); };
  // Salvar: no aplicativo do computador o download por link pode não fazer nada. Primeiro tenta a janela "Salvar como"
  // do próprio sistema (com o nome certo do arquivo); se não existir ou der erro, usa o link de antes.
  const baixar = async () => {
    try {
      const pick = (window as unknown as { showSaveFilePicker?: (o: unknown) => Promise<{ createWritable: () => Promise<{ write: (b: Blob) => Promise<void>; close: () => Promise<void> }> }> }).showSaveFilePicker;
      if (pick) {
        const h = await pick.call(window, { suggestedName: nome, types: [{ description: "PDF", accept: { "application/pdf": [".pdf"] } }] });
        const w = await h.createWritable(); await w.write(blob); await w.close();
        return;
      }
    } catch (e) { if ((e as { name?: string })?.name === "AbortError") return; }
    baixarLink();
  };
  const fechar = () => { try { document.body.removeChild(bg); } catch { /* ok */ } setTimeout(() => { try { URL.revokeObjectURL(url); } catch { /* ok */ } }, 2000); };
  bSalvar.onclick = baixar;
  bFechar.onclick = fechar;
  bImp.onclick = () => { try { opts?.onImprimir?.(); } catch { /* ok */ } try { frame.contentWindow?.focus(); frame.contentWindow?.print(); } catch { baixarLink(); } };
  bg.addEventListener("mousedown", (e) => { if (e.target === bg) fechar(); });
  const onEsc = (e: KeyboardEvent) => { if (e.key === "Escape") { fechar(); window.removeEventListener("keydown", onEsc); } };
  window.addEventListener("keydown", onEsc);
}
