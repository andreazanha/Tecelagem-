import { api } from "../api";
import { dialog } from "./dialog";

// Conferência automática antes de mandar o pedido para a produção/separação.
// Se encontrar algo estranho nos itens (sem medida, sem tipo, peças diferentes somadas...), mostra a lista
// e pergunta se quer enviar mesmo assim. Devolve true quando pode continuar. Se a conferência falhar
// (rede etc.), NÃO bloqueia: devolve true.
export async function conferirAntesDeEnviar(ids: string[]): Promise<boolean> {
  let avisos: { pedido: string; item: string; texto: string }[] = [];
  try { avisos = (await api.erpConferirItens(ids)).avisos || []; } catch { return true; }
  if (!avisos.length) return true;
  const linhas = avisos.slice(0, 8).map((a) => `• ${ids.length > 1 ? a.pedido + " — " : ""}${a.item}: ${a.texto}`).join("\n");
  const mais = avisos.length > 8 ? `\n… e mais ${avisos.length - 8} aviso(s).` : "";
  return dialog.confirmar({
    titulo: "Confira antes de enviar",
    texto: `A ficha pode sair errada:\n${linhas}${mais}\n\nQuer enviar mesmo assim?`,
    okLabel: "Enviar mesmo assim",
    cancelLabel: "Voltar e conferir",
  });
}
