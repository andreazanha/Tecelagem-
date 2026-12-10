// APLICATIVO DE WINDOWS: o sistema roda dentro de um quadro (iframe) da página-casca. O programa só manda um link para o navegador
// do computador quando é a janela PRINCIPAL que tenta sair; dentro do quadro, o site de fora tentava abrir dentro do próprio
// sistema. Aqui, no app, todo link de fora é pedido pela janela principal: o programa cancela a saída e abre no navegador.
// No navegador comum nada muda. Endereços do próprio Big Tricot continuam abrindo como antes.
const INTERNO = /(^|\.)bigtricot\.com\.br$|\.workers\.dev$|^localhost$|^127\.0\.0\.1$/;

function deFora(u: string): string | null {
  try {
    const x = new URL(u, location.href);
    if (x.protocol !== "http:" && x.protocol !== "https:") return null;
    return x.host === location.host || INTERNO.test(x.hostname) ? null : x.href;
  } catch { return null; }
}

function abrirNoNavegador(url: string) {
  window.top!.location.href = url; // o app intercepta: a tela não muda e o link abre fora
}

const app = (window as unknown as { __BIG_TRICOT_DESKTOP__?: boolean }).__BIG_TRICOT_DESKTOP__;
if (app && window.top && window.top !== window) {
  // Escuta na "window" para chegar antes do tratamento de links do próprio programa (que escuta no "document").
  window.addEventListener("click", (e) => {
    const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
    const url = a && deFora(a.href);
    if (!url) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    abrirNoNavegador(url);
  }, true);
  const abrirAntes = window.open;
  window.open = function (u?: string | URL, nome?: string, opcoes?: string) {
    const url = u ? deFora(String(u)) : null;
    if (url) { abrirNoNavegador(url); return null; }
    return abrirAntes.call(window, u, nome, opcoes);
  } as typeof window.open;
}
export {};
