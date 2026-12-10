// VOLTAR ETAPA — desfaz um envio feito por engano (pedidos no livro de saldos). Só aparece quando há o que voltar.
import { useEffect, useState } from "react";
import { api, type EnvioDesfazivel } from "../api";
import { dialog } from "../ds/dialog";
import { Janela } from "./Retrabalho";

const quando = (s: string) => {
  const d = new Date(s.replace(" ", "T") + "Z");
  return d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
};
const COLS = { gridTemplateColumns: "130px minmax(0,1.2fr) minmax(0,1fr) 64px 150px 96px" };

export function BotaoVoltar({ setor, onMudou }: { setor: string; onMudou?: () => void }) {
  const [itens, setItens] = useState<EnvioDesfazivel[]>([]);
  const [aberto, setAberto] = useState(false);
  // sem permissão (ou pedido antigo) a lista vem vazia e o botão não aparece
  const carregar = () => api.enviosDesfaziveis(setor).then((r) => setItens(r.itens)).catch(() => setItens([]));
  useEffect(() => { carregar(); /* eslint-disable-next-line */ }, [setor]);
  async function voltar(x: EnvioDesfazivel) {
    const motivo = await dialog.perguntar(`Voltar ${x.qtd} peça(s) para o setor ${x.de}? Diga o motivo:`);
    if (!motivo?.trim()) return;
    try {
      await api.voltarEnvio(x.id, motivo.trim());
    } catch (e) {
      dialog.erro("Não foi possível voltar.", (e as Error).message);
    }
    await carregar();
    onMudou?.();
  }
  if (!itens.length && !aberto) return null;
  return (
    <>
      <button className="tnv-tbtn ic" onClick={() => { carregar(); setAberto(true); }}>Voltar etapa</button>
      {aberto && (
        <Janela titulo="Voltar etapa — envios recentes" onFechar={() => setAberto(false)}>
          {itens.length ? (
            <div className="ds-table">
              <div className="ds-colh ds-dt-row ds-h" style={COLS}><span>Quando</span><span>Pedido</span><span>O que foi feito</span><span className="ds-r">Peças</span><span>Quem</span><span /></div>
              {itens.map((x) => (
                <div key={x.id} className="ds-row ds-dt-row ds-b" style={COLS} title={x.linhas.join("\n")}>
                  <span>{quando(x.em)}</span>
                  <span className="ds-dt-cli"><span className="ds-cn">{x.numero}</span><span className="ds-cs">{x.cliente}</span></span>
                  <span>{x.oque}</span>
                  <span className="ds-r">{x.qtd}</span>
                  <span>{x.por}</span>
                  <span className="ds-c"><button className="ds-btn ds-sm ds-sec" onClick={() => voltar(x)}>Voltar</button></span>
                </div>
              ))}
            </div>
          ) : <div className="tnv-win-vaz">Nada para voltar neste setor.</div>}
        </Janela>
      )}
    </>
  );
}
