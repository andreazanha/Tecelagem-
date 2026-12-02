// APLICATIVO DESKTOP: o portal do representante/catálogo interno abre numa camada (iframe) por cima do sistema. O botão Fechar do
// portal manda uma mensagem ao topo; aqui o sistema fecha a camada. Só obedece a endereços do Big Tricot e só se houver camada aberta
// (no navegador comum não existe camada, então não faz nada). Não encerra a sessão: só fecha a camada.
const HOSTS_OK = /(^|\.)bigtricot\.com\.br$|\.workers\.dev$|^localhost$|^127\.0\.0\.1$/;
window.addEventListener("message", (e: MessageEvent) => {
  try {
    const d = e.data as { bigtricot?: string } | null;
    if (!d || d.bigtricot !== "fechar-visualizacao") return;
    if (!HOSTS_OK.test(new URL(e.origin).hostname)) return;
    const camadas = document.querySelectorAll<HTMLElement & { _sair?: () => void }>("[data-bigtricot-ov]");
    const ultima = camadas[camadas.length - 1];
    if (!ultima) return;
    if (typeof ultima._sair === "function") ultima._sair(); else ultima.remove();
  } catch { /* ignora */ }
});
export {};
