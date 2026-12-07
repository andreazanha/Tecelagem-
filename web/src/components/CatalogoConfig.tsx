// CONFIGURAÇÃO INDIVIDUAL DE CADA CATÁLOGO (Interno · Representante · Cliente). Mostra como cada catálogo funciona hoje
// (endereço, acesso, modos, o que aparece) e leva às telas onde cada ajuste é feito. Nada aqui altera regra comercial.
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

type Cat = "Interno" | "Representante" | "Cliente";
type Sec = "geral" | "exib" | "acesso" | "aparencia";
const INFO: Record<Cat, { end: string; acesso: string; pedido: string }> = {
  Interno: { end: "Dentro do sistema (login interno)", acesso: "Usuário do sistema com permissão de criar pedido. Abre pelo link de uso único (Comercial › Catálogo Interno).", pedido: "A equipe monta o pedido pelo portal (Comercial › Catálogo Interno). Segue o fluxo da loja: a Big aprova, a ponte envia ao Syntech e a comissão vai para o representante do cliente. Exclusivos só para cliente autorizado." },
  Representante: { end: "vendas.bigtricot.com.br", acesso: "Login do representante.", pedido: "O representante monta e envia o pedido à Big." },
  Cliente: { end: "pedidos.bigtricot.com.br (ou link do representante)", acesso: "Somente consulta (sem login) ou com montagem de pedido (CNPJ + senha). O representante escolhe o modo ao compartilhar.", pedido: "O pedido do cliente vai ao representante para conferência e aprovação." },
};
const Linha = ({ t, d, tag }: { t: string; d: string; tag?: string }) => (
  <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 0", borderBottom: "1px solid #eef1f5" }}>
    <span style={{ flex: 1 }}><b style={{ fontSize: 14 }}>{t}</b><div style={{ color: "var(--ds-muted)", fontSize: 13 }}>{d}</div></span>{tag && <span className="gc-tag pub">{tag}</span>}
  </div>
);

export default function CatalogoConfig({ inicial, onFechar, irAba }: { inicial: Cat; onFechar: () => void; irAba: (a: "banners" | "visibilidade" | "config") => void }) {
  const [cat, setCat] = useState<Cat>(inicial);
  const [sec, setSec] = useState<Sec>("geral");
  const nav = useNavigate();
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") onFechar(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onFechar]);
  const i = INFO[cat];
  const externo = cat !== "Interno";
  return (
    <div className="ds-dlg-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="gc-win" role="dialog" aria-label="Configurar catálogo">
        <div className="gc-wh"><b>Configurar catálogo</b>
          <span style={{ display: "inline-flex", border: "1px solid #ffffff59", borderRadius: 4, overflow: "hidden", marginLeft: 10 }}>
            {(["Interno", "Representante", "Cliente"] as Cat[]).map((c) => <button key={c} type="button" onClick={() => setCat(c)} style={{ border: 0, height: 28, padding: "0 14px", font: "600 13px inherit", cursor: "pointer", background: cat === c ? "#fff" : "transparent", color: cat === c ? "var(--ds-navy)" : "#fff" }}>{c}</button>)}
          </span>
          <span style={{ flex: 1 }} /><button type="button" className="ds-btn ds-sm ds-sec" onClick={onFechar} style={{ background: "transparent", color: "#fff", borderColor: "#ffffff59" }}>Fechar</button></div>
        <div className="gc-wm">
          <div className="gc-nav">
            {([["geral", "Geral"], ["exib", "Exibição"], ["acesso", "Acesso e modos"], ["aparencia", "Aparência"]] as [Sec, string][]).map(([k, n]) => <button key={k} type="button" className={sec === k ? "on" : ""} onClick={() => setSec(k)}>{n}</button>)}
          </div>
          <div className="gc-wb" style={{ maxWidth: 820 }}>
            {sec === "geral" && (<><div className="ds-seclab">Geral · {cat}</div>
              <Linha t="Catálogo" d={"Catálogo " + (cat === "Interno" ? "Interno Big Tricot" : "do " + cat)} />
              <Linha t="Endereço" d={i.end} />
              <Linha t="Situação" d={externo ? "No ar. Alterações de visibilidade, fotos, descrições e banners valem na hora." : "Interno: visível só para a equipe."} tag={externo ? "Publicado" : undefined} />
            </>)}
            {sec === "exib" && (<><div className="ds-seclab">Exibição</div>
              <Linha t="Quais produtos aparecem" d={externo ? "Os liberados e não restritos. Produto novo fica aguardando até ser liberado; exclusivo e private label ficam só no Interno." : "Os liberados, inclusive exclusivos e private label. Produto aguardando não aparece em nenhum catálogo."} />
              <div style={{ marginTop: 10 }}><button type="button" className="ds-btn ds-sec" onClick={() => { onFechar(); irAba("visibilidade"); }}>Abrir Visibilidade</button></div>
              <Linha t="Preços e estoque" d="Seguem as regras comerciais atuais (preço regional, estoque só de kits e edição limitada)." />
              <div style={{ marginTop: 10 }}><button type="button" className="ds-btn ds-sec" onClick={() => { onFechar(); irAba("config"); }}>Abrir Loja B2B / Reserva</button></div></>)}
            {sec === "acesso" && (<><div className="ds-seclab">Acesso e modos</div>
              <Linha t="Login" d={i.acesso} />
              <Linha t="Pedido" d={i.pedido} />
              {cat === "Cliente" && <Linha t="Modos do catálogo do cliente" d="Somente consulta · Com montagem de pedido. Um só catálogo, dois modos, escolhidos pelo representante no assistente Compartilhar catálogo." tag="Regra atual" />}</>)}
            {sec === "aparencia" && (<><div className="ds-seclab">Aparência</div>
              <Linha t="Banners" d={externo ? "Os banners aparecem no topo da loja de Cliente e de Representante." : "O catálogo interno não usa banners."} />
              {externo && <div style={{ marginTop: 10 }}><button type="button" className="ds-btn ds-pri" onClick={() => { onFechar(); irAba("banners"); }}>Gerenciar banners</button></div>}</>)}
          </div>
        </div>
        <div className="gc-wf"><span>Esta janela mostra como o catálogo funciona hoje. Não altera regras comerciais.</span><span className="sp" /><button type="button" className="ds-btn ds-sec" onClick={onFechar}>Fechar</button></div>
      </div>
    </div>
  );
}
