// Botão "Excluir pedido" para a janela interna dos setores (padrão novo). SÓ o master (admin) vê.
// A regra também é conferida no servidor (DELETE /api/pedidos/:id exige admin). Apaga o pedido inteiro,
// devolve o estoque que ele consumiu e remove os cards da produção e os romaneios — não dá para desfazer.
import { api, type CardProducao } from "../api";
import { getUser } from "../auth";
import { dialog } from "../ds/dialog";
import { ehConsolidada } from "./Quadro";

export function BotaoExcluirPedido({ card, onFeito }: { card: CardProducao; onFeito: () => void }) {
  if (!getUser()?.admin) return null;
  async function excluir() {
    const cod = card.codigo_pai ? `Explosão ${card.codigo_pai}` : card.numero_erp || card.pedido_id.slice(0, 6);
    const expl = ehConsolidada(card) || !!card.op;
    const ok = await dialog.confirmar({
      titulo: `Excluir o pedido ${cod}?`,
      texto: `${card.cliente_nome || ""}. ${expl ? "É uma explosão: isso apaga o PEDIDO INTEIRO (todas as partes e todos os pedidos juntados). " : "Isso remove o pedido e seus cards da produção. "}O estoque que ele consumiu volta e os romaneios dele são removidos. Não dá para desfazer.`,
      okLabel: "Excluir pedido",
      perigo: true,
    });
    if (!ok) return;
    try {
      await api.excluirPedido(card.pedido_id);
      onFeito();
    } catch (e) {
      dialog.erro("Não foi possível excluir.", (e as Error).message);
    }
  }
  return <button className="tnv-b danger" title="Excluir o pedido inteiro (só o master)" onClick={excluir}>Excluir pedido</button>;
}
