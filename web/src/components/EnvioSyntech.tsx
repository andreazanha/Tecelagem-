// ENVIO DOS PEDIDOS DO CATÁLOGO AO SYNTECH (só administrador, em Gestão de Catálogos › Configurações). Antes ficava no topo
// da tela de pedidos; saiu de lá para ninguém mudar sem querer.
import { useEffect, useState } from "react";
import { api } from "../api";
import { dialog } from "../ds/dialog";

const MODOS: [string, string, string][] = [["off", "Desligado", "Não envia nada"], ["teste", "Teste", "Só os que forem liberados, um a um"], ["on", "Automático", "Cliente sem representante vai sozinho; os demais esperam a liberação"]];

export default function EnvioSyntech() {
  const [modo, setModo] = useState("");
  const [msg, setMsg] = useState("");
  const carregar = () => api.lojaPedidos().then((d) => setModo(d.modo || "teste")).catch((e) => setMsg((e as Error).message || "Não consegui carregar."));
  useEffect(() => { carregar(); }, []);

  async function trocar(m: string) {
    if (m === modo) return;
    if (m === "on" && !(await dialog.confirmar({ titulo: "Ligar o envio automático?", texto: "Pedido de cliente sem representante passa a ir sozinho para o Syntech, como orçamento.", okLabel: "Ligar" }))) return;
    try { await api.lojaConfig(m); setModo(m); setMsg("Salvo."); } catch { setMsg("Não consegui mudar o modo."); }
  }
  async function limpar() {
    if (!(await dialog.confirmar({ titulo: "Excluir TODOS os pedidos do catálogo?", texto: "Apaga todos do nosso sistema (para limpar testes). Não apaga no Syntech e não dá para desfazer.", okLabel: "Excluir todos", perigo: true }))) return;
    try { await api.lojaLimparTodos(); setMsg("Pedidos do catálogo excluídos."); } catch { setMsg("Não consegui excluir."); }
  }

  return (
    <div style={{ maxWidth: 820, marginBottom: 18 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        {MODOS.map(([k, n, d]) => <button key={k} type="button" className={"rj-btn sm" + (modo === k ? " pri" : "")} title={d} onClick={() => trocar(k)}>{n}</button>)}
        <span style={{ flex: 1 }} />
        <button type="button" className="rj-btn sm" style={{ color: "var(--ds-red)" }} onClick={limpar}>Excluir todos os pedidos do catálogo</button>
      </div>
      <p className="rj-nota">{MODOS.find((m) => m[0] === modo)?.[2] || "Carregando…"}. Os pedidos entram no Syntech como orçamento/pendente.</p>
      {msg && <p className="rj-nota">{msg}</p>}
    </div>
  );
}
