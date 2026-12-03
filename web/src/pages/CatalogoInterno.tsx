// CATÁLOGO INTERNO: a equipe monta pedido pelo mesmo portal do representante, com o catálogo COMPLETO (inclui
// exclusivos e private label — só para cliente autorizado — e produtos novos aguardando). O pedido segue o fluxo da
// loja (vai à Big, ponte envia ao Syntech, comissão no representante do cliente). Esta tela gera o link de uso único.
import { useEffect, useState } from "react";
import { abrirCatalogoInterno } from "../components/abrirCatalogoInterno";
import "../tecelagem-nova.css";

export default function CatalogoInterno() {
  const [msg, setMsg] = useState("Abrindo o Catálogo Interno…");
  const [erro, setErro] = useState(false);
  async function abrir() {
    setErro(false); setMsg("Abrindo o Catálogo Interno…");
    const r = await abrirCatalogoInterno();
    if (r) { setErro(true); setMsg(r); } else setMsg("Catálogo Interno aberto ao lado. Use o menu para ver o CRM ou outra tela ao mesmo tempo.");
  }
  useEffect(() => { abrir(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="quadro-page tec-nova">
      <div className="tnv tnv-app" style={{ minHeight: 200 }}>
        <div className="tnv-faixa"><h1>Catálogo Interno</h1></div>
        <div style={{ padding: 24, maxWidth: 640 }}>
          <div style={{ fontSize: 15, marginBottom: 12, color: erro ? "var(--ds-red)" : "inherit" }}>{msg}</div>
          <div style={{ fontSize: 13.5, color: "var(--ds-muted)", marginBottom: 14 }}>Escolha o cliente, monte o pedido e envie. O pedido segue o fluxo da loja (a Big aprova, a ponte envia ao Syntech). A comissão vai para o representante do cliente. Produtos exclusivos só saem para o cliente autorizado.</div>
          <button type="button" className="ds-btn ds-pri" onClick={abrir}>Abrir o Catálogo Interno</button>
        </div>
      </div>
    </div>
  );
}
