import { useEffect, useRef, useState, type ReactNode } from "react";

// Ações SECUNDÁRIAS de uma tela. No computador aparecem como botões lado a lado (igual sempre foi);
// no celular ficam agrupadas num único botão "Mais" que abre uma lista (área de toque grande).
// Mesmos itens, mesma função: só muda a apresentação (regras no ds-mobile.css).
export type AcaoMais = { rotulo: string; icone?: ReactNode; onClick: () => void; classe?: string; desativada?: boolean };

export function MaisAcoes({ itens, classe = "ds-btn ds-out" }: { itens: AcaoMais[]; classe?: string }) {
  const [aberto, setAberto] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: Event) => { if (ref.current && !ref.current.contains(e.target as Node)) setAberto(false); };
    document.addEventListener("pointerdown", fora);
    return () => document.removeEventListener("pointerdown", fora);
  }, [aberto]);
  if (itens.length === 0) return null;
  return (
    <>
      {itens.map((a) => (
        <button key={a.rotulo} type="button" className={(a.classe || classe) + " ds-m-desk"} disabled={a.desativada} onClick={a.onClick}>{a.icone}{a.rotulo}</button>
      ))}
      <div className="ds-m-mais" ref={ref}>
        <button type="button" className="ds-btn ds-sec ds-m-mais-b" aria-haspopup="menu" aria-expanded={aberto} onClick={() => setAberto((v) => !v)}>
          <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true"><circle cx="5" cy="12" r="1.2" /><circle cx="12" cy="12" r="1.2" /><circle cx="19" cy="12" r="1.2" /></svg>
          Mais
        </button>
        {aberto && (
          <div className="ds-m-mais-l" role="menu">
            {itens.map((a) => (
              <button key={a.rotulo} type="button" role="menuitem" disabled={a.desativada} onClick={() => { setAberto(false); a.onClick(); }}>{a.icone}{a.rotulo}</button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
