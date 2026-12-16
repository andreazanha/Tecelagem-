// Impressão de etiqueta de código de barras / costura: uma vez só; repetir pede a senha do master.
import { api } from "./api";
import { dialog } from "./ds/dialog";

/** Registra a impressão no servidor. Só devolve true quando pode mandar para a impressora. */
export async function autorizarImpressao(tipo: "barras" | "costura", itens: { pedido_id: string; uid: string }[]): Promise<boolean> {
  if (!itens.length) return false;
  if (!(await dialog.confirmar({ titulo: `Imprimir ${itens.length} etiqueta${itens.length === 1 ? "" : "s"}?`, texto: "Cada etiqueta só pode ser impressa uma vez. Para repetir, só com a senha do master.\nConfira se a impressora está pronta.", okLabel: "Imprimir" }))) return false;
  try {
    let r = await api.etiquetasImprimir(tipo, itens);
    if (r.error === "ja_impressa") {
      const senha = await dialog.perguntarSenha(`${r.ja} etiqueta(s) já impressa(s). Senha do master para repetir:`);
      if (!senha) return false;
      r = await api.etiquetasImprimir(tipo, itens, senha);
    }
    if (!r.ok) { dialog.erro("Não imprimiu", r.msg || "Não consegui registrar a impressão."); return false; }
    return true;
  } catch { dialog.erro("Não imprimiu", "Não consegui falar com o sistema. Confira a conexão e tente de novo."); return false; }
}

/** Imprime sem abrir aba nova (iframe escondido). */
export function abrirImpressao(html: string) {
  const iframe = document.createElement("iframe");
  Object.assign(iframe.style, { position: "fixed", right: "0", bottom: "0", width: "0", height: "0", border: "0", visibility: "hidden" } as CSSStyleDeclaration);
  document.body.appendChild(iframe);
  const win = iframe.contentWindow;
  const doc = win?.document;
  if (!win || !doc) { try { document.body.removeChild(iframe); } catch { /* ok */ } return; }
  const remover = () => { window.setTimeout(() => { try { document.body.removeChild(iframe); } catch { /* ok */ } }, 800); };
  win.onafterprint = remover;
  doc.open(); doc.write(html); doc.close();
  // espera o conteúdo (códigos de barras SVG) renderizar e então imprime
  window.setTimeout(() => { try { win.focus(); win.print(); } catch { remover(); } }, 400);
}
