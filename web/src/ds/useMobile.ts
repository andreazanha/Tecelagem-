import { useEffect, useState } from "react";

// Ponto de corte ÚNICO do "celular" do sistema (mesmo valor do ds-mobile.css). Acima disso é o visual de computador/tablet.
export const MQ_MOBILE = "(max-width: 760px)";

// Diz se a tela é de celular. A maior parte da adaptação é feita só com CSS (ds-mobile.css);
// use este gancho apenas quando a ESTRUTURA muda (ex.: abrir uma lista em vez de uma tabela).
export function useMobile(): boolean {
  const [m, setM] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.(MQ_MOBILE).matches);
  useEffect(() => {
    const mq = window.matchMedia(MQ_MOBILE);
    const on = () => setM(mq.matches);
    on();
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);
  return m;
}

// Mede a área REAL visível (com o teclado aberto o iPhone/Android encolhe só o "visual viewport").
// Grava --vvh (altura visível) e --vvt (deslocamento do topo) em <html>; as janelas em tela cheia usam isso
// para o título e o rodapé ficarem sempre à vista, mesmo com o teclado aberto. Chamar UMA vez (main.tsx).
let iniciado = false;
export function iniciarViewportVars() {
  if (iniciado || typeof window === "undefined") return;
  iniciado = true;
  const vv = window.visualViewport;
  const aplicar = () => {
    const s = document.documentElement.style;
    s.setProperty("--vvh", (vv ? vv.height : window.innerHeight) + "px");
    s.setProperty("--vvt", (vv ? vv.offsetTop : 0) + "px");
    // Teclado aberto = área visível bem menor que a janela (marca no <html> para o CSS recolher o que não cabe).
    document.documentElement.classList.toggle("ds-teclado", !!vv && window.innerHeight - vv.height > 120);
  };
  aplicar();
  vv?.addEventListener("resize", aplicar);
  vv?.addEventListener("scroll", aplicar);
  window.addEventListener("orientationchange", aplicar);
}
