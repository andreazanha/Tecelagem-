// CATÁLOGO AO LADO: painel à direita com o Catálogo Interno; o sistema encolhe para a esquerda e continua funcionando.
// Dá para arrastar a divisória, minimizar (o catálogo fica guardado na lateral), usar a tela inteira ou fechar.
// Funciona igual no navegador e no programa de Windows (não precisa de versão nova do programa).
// No topo dá para trocar entre EQUIPE (catálogo interno) e REPRESENTANTE (login próprio; o Sair volta ao login, para entrar
// com outro). Os dois logins são separados e as duas telas ficam carregadas: trocar não perde o que estava montando.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import { dialog } from "../ds/dialog";
import { EV_CATALOGO_LADO, abrirCatalogoInterno, catalogoLado } from "./abrirCatalogoInterno";

type Modo = "lado" | "min" | "cheio";
const CHAVE = "bt_catalogo_lado_larg";
const URL_REP = "/api/integracao/loja?rep=1"; // área do representante, pede o e-mail e a senha dele
const estreita = () => window.innerWidth < 1000; // tela pequena não comporta os dois lado a lado
const limitar = (w: number) => Math.round(Math.max(360, Math.min(w, window.innerWidth - 520)));
const larguraInicial = () => {
  let w = 0;
  try { w = Number(localStorage.getItem(CHAVE)) || 0; } catch { /* ok */ }
  return limitar(w || Math.min(780, window.innerWidth * 0.43));
};

export function CatalogoLado() {
  const [url, setUrl] = useState("");
  const [modo, setModo] = useState<Modo>("lado");
  const [larg, setLarg] = useState(larguraInicial);
  const [arrastando, setArrastando] = useState(false);
  const [aba, setAba] = useState<"equipe" | "rep">("equipe");
  const [repCarregado, setRepCarregado] = useState(false);
  const painel = useRef<HTMLDivElement>(null);
  const noApp = !!(window as unknown as { __BIG_TRICOT_DESKTOP__?: boolean }).__BIG_TRICOT_DESKTOP__;
  const fechar = () => { setUrl(""); setAba("equipe"); setRepCarregado(false); };

  useEffect(() => {
    const abrir = (e: Event) => {
      const u = (e as CustomEvent<{ url: string }>).detail?.url;
      if (u) setUrl(u);
      setAba("equipe"); // quem pede o Catálogo Interno vê o da equipe
      setModo(estreita() ? "cheio" : "lado");
      setLarg((w) => limitar(w));
    };
    // Os itens de menu e atalhos do Catálogo Interno abrem o painel SEM sair da tela em que a pessoa está.
    const clique = (e: MouseEvent) => {
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (!(e.target as Element | null)?.closest?.('a[href="/catalogo-interno"]')) return;
      e.preventDefault();
      document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); // fecha o menu aberto (como um clique fora)
      abrirCatalogoInterno().then((erro) => { if (erro) dialog.erro("Catálogo Interno", erro); });
    };
    const tamanho = () => { setLarg((w) => limitar(w)); if (estreita()) setModo((m) => (m === "lado" ? "cheio" : m)); };
    window.addEventListener(EV_CATALOGO_LADO, abrir);
    window.addEventListener("click", clique, true);
    window.addEventListener("resize", tamanho);
    return () => { window.removeEventListener(EV_CATALOGO_LADO, abrir); window.removeEventListener("click", clique, true); window.removeEventListener("resize", tamanho); catalogoLado.aberto = false; };
  }, []);

  useEffect(() => {
    catalogoLado.aberto = !!url;
    const b = document.body;
    b.classList.toggle("ds-com-lado", !!url && modo !== "cheio");
    if (url && modo !== "cheio") b.style.setProperty("--ds-lado-w", (modo === "min" ? 34 : larg) + "px");
    return () => { b.classList.remove("ds-com-lado"); };
  }, [url, modo, larg]);

  // O botão "Fechar" de dentro do catálogo avisa o sistema (fechar-visualizacao.ts), que chama _sair.
  useEffect(() => { if (painel.current) (painel.current as HTMLDivElement & { _sair?: () => void })._sair = fechar; });

  // O "Trocar usuário" de dentro do catálogo da equipe leva ao login do representante (mesma origem, só do próprio painel).
  useEffect(() => {
    const trocar = (e: MessageEvent) => {
      if (e.origin !== location.origin || (e.data as { bigtricot?: string } | null)?.bigtricot !== "trocar-usuario") return;
      if (![...(painel.current?.querySelectorAll("iframe") || [])].some((f) => f.contentWindow === e.source)) return;
      setRepCarregado(true); setAba("rep");
    };
    window.addEventListener("message", trocar);
    return () => window.removeEventListener("message", trocar);
  }, []);

  // Link de fora (WhatsApp etc.) pedido pelo catálogo do painel: abre fora do quadro (no app de Windows, no navegador do computador).
  useEffect(() => {
    const fora = (e: MessageEvent) => {
      const d = e.data as { bigtricot?: string; url?: string } | null;
      if (e.origin !== location.origin || d?.bigtricot !== "abrir-fora" || typeof d.url !== "string") return;
      if (![...(painel.current?.querySelectorAll("iframe") || [])].some((f) => f.contentWindow === e.source)) return;
      if (!/^https?:\/\//i.test(d.url)) return;
      window.open(d.url, "_blank", "noopener");
    };
    window.addEventListener("message", fora);
    return () => window.removeEventListener("message", fora);
  }, []);

  useEffect(() => {
    if (!arrastando) return;
    const mover = (e: PointerEvent) => setLarg(limitar(window.innerWidth - e.clientX));
    const soltar = () => setArrastando(false);
    window.addEventListener("pointermove", mover);
    window.addEventListener("pointerup", soltar);
    return () => { window.removeEventListener("pointermove", mover); window.removeEventListener("pointerup", soltar); };
  }, [arrastando]);
  useEffect(() => { try { localStorage.setItem(CHAVE, String(larg)); } catch { /* ok */ } }, [larg]);

  async function novaAba() {
    if (aba === "rep") { window.open("https://vendas.bigtricot.com.br/", "_blank", "noopener"); return; }
    const w = window.open("", "_blank");
    try {
      const r = await api.catalogoInternoLancar();
      if (!r.ok || !r.url || !w) { w?.close(); dialog.erro("Catálogo Interno", "Não consegui abrir em outra aba."); return; }
      w.location.href = r.url;
      fechar();
    } catch (e) { w?.close(); dialog.erro("Catálogo Interno", (e as Error).message); }
  }

  if (!url) return null;
  return createPortal(
    <div ref={painel} data-bigtricot-ov="lado" className={"ds-lado ds-lado-" + modo + (arrastando ? " arrastando" : "")}>
      {modo === "lado" && <div className="ds-lado-div" title="Arraste para mudar a largura" onPointerDown={(e) => { e.preventDefault(); setArrastando(true); }} />}
      {modo === "min" && <button type="button" className="ds-lado-aba" onClick={() => setModo(estreita() ? "cheio" : "lado")} title="Mostrar o catálogo">Catálogo</button>}
      <div className="ds-lado-corpo">
        <div className="ds-lado-t">
          <div className="ds-lado-seg" role="tablist" aria-label="Quem está usando o catálogo">
            <button type="button" role="tab" aria-selected={aba === "equipe"} onClick={() => setAba("equipe")} title="Catálogo Interno (pedido pela equipe)">Equipe</button>
            <button type="button" role="tab" aria-selected={aba === "rep"} onClick={() => { setRepCarregado(true); setAba("rep"); }} title="Entrar com o login de um representante">Representante</button>
          </div>
          <span />
          {!estreita() && <button type="button" onClick={() => setModo(modo === "cheio" ? "lado" : "cheio")}>{modo === "cheio" ? "Lado a lado" : "Tela inteira"}</button>}
          {!noApp && <button type="button" onClick={novaAba}>Outra aba</button>}
          <button type="button" onClick={() => setModo("min")}>Minimizar</button>
          <button type="button" onClick={fechar}>Fechar</button>
        </div>
        <iframe name="bigtricot-visualizacao-sembarra" title="Catálogo Interno" src={url} hidden={aba !== "equipe"} />
        {repCarregado && <iframe name="bigtricot-visualizacao-sembarra" title="Área do representante" src={URL_REP} hidden={aba !== "rep"} />}
      </div>
    </div>,
    document.body
  );
}
