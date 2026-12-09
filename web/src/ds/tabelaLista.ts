import { MQ_MOBILE } from "./useMobile";

// TABELA → LISTA NO CELULAR, automática, para QUALQUER tabela do DS (.ds-table com cabeçalho .ds-colh e linhas .ds-dt-row).
// Só no celular (≤ 760px): lê o texto do cabeçalho e o grava em cada célula como data-label (o CSS do ds-mobile.css mostra
// "Rótulo: valor" em cartões compactos e esconde o cabeçalho). Computador e tablet não são tocados (nem o HTML muda).
//  • 1ª coluna com texto = título do cartão (data-t) · coluna "Situação/Status" = selo à direita (data-b).
//  • Para manter uma tabela como TABELA no celular (rolando só por dentro dela): <div className="ds-table" data-m="tabela">.
//  • Linhas que não têm o mesmo número de células do cabeçalho (ex.: linha de detalhe) ficam como estão.
const SELO = /^(situa|status|etapa)/i;

function adaptar(raiz: ParentNode) {
  raiz.querySelectorAll<HTMLElement>(".ds-table").forEach((t) => {
    if (t.dataset.m === "tabela" || t.classList.contains("ds-m-lista")) return;
    const cab = t.querySelector<HTMLElement>(":scope > .ds-colh.ds-dt-row, :scope > .ds-dt-row.ds-h");
    if (!cab) return;
    const rot = Array.from(cab.children).map((c) => (c.textContent || "").trim());
    let titulo = rot.findIndex((x) => x.length > 0);
    if (titulo < 0) return;
    t.setAttribute("data-m-lista", "1");
    t.querySelectorAll<HTMLElement>(":scope > .ds-dt-row").forEach((l) => {
      if (l === cab || l.classList.contains("ds-h")) return;
      const cel = Array.from(l.children) as HTMLElement[];
      if (cel.length !== rot.length || l.dataset.mOk === "1") return;
      cel.forEach((c, i) => {
        if (!rot[i] || c.hasAttribute("data-label") || c.hasAttribute("data-t") || c.hasAttribute("data-b")) return;
        if (i === titulo) c.setAttribute("data-t", "1");
        else if (SELO.test(rot[i])) c.setAttribute("data-b", "1");
        else c.setAttribute("data-label", rot[i]);
      });
      l.dataset.mOk = "1";
    });
  });
}

let ligado = false;
export function iniciarTabelasEmLista() {
  if (ligado || typeof window === "undefined" || !window.matchMedia) return;
  ligado = true;
  const mq = window.matchMedia(MQ_MOBILE);
  let obs: MutationObserver | null = null, quadro = 0;
  const rodar = () => { quadro = 0; adaptar(document); };
  const agendar = () => { if (!quadro) quadro = requestAnimationFrame(rodar); };
  const ligar = () => {
    if (mq.matches && !obs) { obs = new MutationObserver(agendar); obs.observe(document.body, { childList: true, subtree: true }); agendar(); }
    if (!mq.matches && obs) { obs.disconnect(); obs = null; } // voltou ao computador: para de mexer
  };
  mq.addEventListener?.("change", ligar);
  ligar();
}
