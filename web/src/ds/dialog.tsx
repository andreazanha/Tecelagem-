// Janela de CONFIRMAÇÃO / AVISO / ERRO / SUCESSO padrão do ERP (Design System).
// Centralizada, fundo escurecido SEM desfoque, bloqueia o fundo. No lugar dos
// alert()/confirm()/prompt() nativos do navegador. Uso:
//   if (await dialog.confirmar({ titulo: "Recusar o pedido?", texto: "…", perigo: true })) { … }
//   await dialog.erro("Não consegui enviar.", "Tente de novo.");
// Monte <DialogHost/> UMA vez (main.tsx). Igual no navegador e no app desktop.
import { useEffect, useState } from "react";

type Kind = "confirmar" | "avisar" | "erro" | "sucesso";
type Req = {
  id: number; kind: Kind; titulo: string; texto?: string;
  okLabel: string; cancelLabel: string; perigo: boolean;
  resolve: (v: boolean) => void;
};

let fila: Req[] = [];
const listeners = new Set<() => void>();
let seq = 1;
const emit = () => listeners.forEach((l) => l());

type Op = { titulo: string; texto?: string; okLabel?: string; cancelLabel?: string; perigo?: boolean };
function push(kind: Kind, op: Op): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    fila = [...fila, {
      id: seq++, kind, titulo: op.titulo, texto: op.texto,
      okLabel: op.okLabel || (kind === "confirmar" ? "Confirmar" : "OK"),
      cancelLabel: op.cancelLabel || "Cancelar",
      perigo: !!op.perigo, resolve,
    }];
    emit();
  });
}
function resolver(id: number, v: boolean) {
  const r = fila.find((x) => x.id === id);
  fila = fila.filter((x) => x.id !== id);
  emit();
  if (r) r.resolve(v);
}

export const dialog = {
  confirmar: (op: Op) => push("confirmar", op),
  avisar: (titulo: string, texto?: string) => push("avisar", { titulo, texto }),
  erro: (titulo: string, texto?: string) => push("erro", { titulo, texto }),
  sucesso: (titulo: string, texto?: string) => push("sucesso", { titulo, texto }),
};

function Icone({ kind, perigo }: { kind: Kind; perigo?: boolean }) {
  const alerta = { bg: "var(--ds-red-soft)", cor: "var(--ds-red)", path: <path d="M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" /> };
  const m: Record<Kind, { bg: string; cor: string; path: JSX.Element }> = {
    confirmar: { bg: "var(--ds-teal-soft)", cor: "var(--ds-teal)", path: <path d="M9 12l2 2 4-4M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z" /> },
    avisar: { bg: "var(--ds-amber-soft)", cor: "var(--ds-amber)", path: <path d="M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" /> },
    erro: { bg: "var(--ds-red-soft)", cor: "var(--ds-red)", path: <path d="M12 8v5m0 3h.01M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z" /> },
    sucesso: { bg: "var(--ds-green-soft)", cor: "var(--ds-green)", path: <path d="M20 6 9 17l-5-5" /> },
  };
  const it = (kind === "confirmar" && perigo) ? alerta : m[kind];
  return (
    <span className="ds-dic" style={{ background: it.bg, color: it.cor }}>
      <svg width="20" height="20" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24">{it.path}</svg>
    </span>
  );
}

export function DialogHost() {
  const [, forca] = useState(0);
  useEffect(() => {
    const l = () => forca((n) => n + 1);
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);
  const req = fila[0];
  useEffect(() => {
    if (!req) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") resolver(req.id, req.kind === "confirmar" ? false : true);
      else if (e.key === "Enter") resolver(req.id, true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [req]);
  if (!req) return null;
  const ehConfirm = req.kind === "confirmar";
  const okPerigo = req.perigo || req.kind === "erro";
  return (
    <div className="ds-dlg-bg ds-dlg-top" onMouseDown={(e) => { if (e.target === e.currentTarget) resolver(req.id, ehConfirm ? false : true); }}>
      <div className="ds-dlg" role="dialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}>
        <div className="ds-dh"><Icone kind={req.kind} perigo={req.perigo} /><span className="ds-dt">{req.titulo}</span></div>
        {req.texto ? <div className="ds-db">{req.texto}</div> : <div style={{ height: 6 }} />}
        <div className="ds-df">
          {ehConfirm && <button className="ds-btn ds-sm ds-sec" onClick={() => resolver(req.id, false)}>{req.cancelLabel}</button>}
          <button className={"ds-btn ds-sm " + (okPerigo ? "ds-danger" : "ds-pri")} autoFocus onClick={() => resolver(req.id, true)}>{req.okLabel}</button>
        </div>
      </div>
    </div>
  );
}
