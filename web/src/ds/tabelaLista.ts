import { MQ_MOBILE } from "./useMobile";

// TABELA → LISTA NO CELULAR, automática, para QUALQUER tabela do DS (.ds-table com cabeçalho .ds-colh e linhas .ds-dt-row).
// Só no celular (≤ 760px): lê o texto do cabeçalho e o grava em cada célula como data-label (o CSS do ds-mobile.css mostra
// "Rótulo: valor" em cartões compactos e esconde o cabeçalho). Computador e tablet não são tocados (nem o HTML muda).
//  • 1ª coluna com texto = título do cartão (data-t) · coluna "Situação/Status" = selo à direita (data-b).
//  • Para manter uma tabela como TABELA no celular (rolando só por dentro dela): <div className="ds-table" data-m="tabela">.
//  • Linhas que não têm o mesmo número de células do cabeçalho (ex.: linha de detalhe) ficam como estão.
const SELO = /^(situa|status|etapa)/i;

const ACOES = /^a[çc][õo]es?$/i;

// Tabelas HTML dos setores (<table class="tnv-grid">): mesma ideia, lendo os <th>.
function adaptarHtml(raiz: ParentNode) {
  raiz.querySelectorAll<HTMLTableElement>("table.tnv-grid").forEach((t) => {
    if (t.dataset.m === "tabela") return;
    const ths = Array.from(t.querySelectorAll<HTMLElement>(":scope > thead > tr:last-child > th"));
    if (!ths.length) return;
    const rot = ths.map((h) => (h.textContent || "").trim());
    const titulo = rot.findIndex((x) => x.length > 0);
    if (titulo < 0) return;
    t.setAttribute("data-m-lista", "1");
    t.querySelectorAll<HTMLElement>(":scope > tbody > tr").forEach((l) => {
      const cel = Array.from(l.children) as HTMLElement[];
      if (cel.length !== rot.length || l.dataset.mOk === "1") return;
      cel.forEach((c, i) => {
        if (!rot[i] || c.hasAttribute("data-label") || c.hasAttribute("data-t") || c.hasAttribute("data-b") || c.hasAttribute("data-acoes")) return;
        if (ACOES.test(rot[i])) c.setAttribute("data-acoes", "1");
        else if (i === titulo) c.setAttribute("data-t", "1");
        else if (SELO.test(rot[i])) c.setAttribute("data-b", "1");
        else c.setAttribute("data-label", rot[i]);
      });
      l.dataset.mOk = "1";
    });
  });
}

function adaptar(raiz: ParentNode) {
  adaptarHtml(raiz);
  // Cada cabeçalho .ds-colh/.ds-h manda nas linhas .ds-dt-row irmãs dele (mesmo pai), esteja a tabela direto no .ds-table ou dentro de uma área rolável.
  raiz.querySelectorAll<HTMLElement>(".ds-table .ds-dt-row.ds-h, .ds-table .ds-colh.ds-dt-row").forEach((cab) => {
    const pai = cab.parentElement;
    const t = cab.closest<HTMLElement>(".ds-table");
    if (!pai || !t || t.dataset.m === "tabela" || t.classList.contains("ds-m-lista")) return;
    const rot = Array.from(cab.children).map((c) => (c.textContent || "").trim());
    const titulo = rot.findIndex((x) => x.length > 0);
    if (titulo < 0) return;
    t.setAttribute("data-m-lista", "1");
    Array.from(pai.children).forEach((l0) => {
      const l = l0 as HTMLElement;
      if (l === cab || !l.classList.contains("ds-dt-row") || l.classList.contains("ds-h") || l.classList.contains("ds-colh")) return;
      const cel = Array.from(l.children) as HTMLElement[];
      if (cel.length !== rot.length || l.dataset.mOk === "1") return;
      cel.forEach((c, i) => {
        if (!rot[i] || c.hasAttribute("data-label") || c.hasAttribute("data-t") || c.hasAttribute("data-b") || c.hasAttribute("data-acoes")) return;
        if (ACOES.test(rot[i])) c.setAttribute("data-acoes", "1");
        else if (i === titulo) c.setAttribute("data-t", "1");
        else if (SELO.test(rot[i])) c.setAttribute("data-b", "1");
        else c.setAttribute("data-label", rot[i]);
      });
      l.dataset.mOk = "1";
    });
  });
  // Barra de filtros (.ds-toolbar) com vários campos: no celular fica RECOLHIDA (só a pesquisa) e abre ao tocar em "Mais filtros".
  raiz.querySelectorAll<HTMLElement>(".ds-toolbar").forEach((f) => {
    if (f.dataset.m === "aberta" || f.hasAttribute("data-m-filtros") || f.children.length < 4) return;
    f.setAttribute("data-m-filtros", "1");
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
  // O botão "Mais filtros" é o próprio rodapé da barra (::after): tocar na barra (e não num campo) abre/fecha.
  document.addEventListener("click", (e) => {
    const f = e.target as HTMLElement;
    if (mq.matches && f.matches?.(".ds-toolbar[data-m-filtros]")) f.toggleAttribute("data-m-aberto");
  });
}
