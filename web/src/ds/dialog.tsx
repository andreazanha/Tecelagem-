// ============================================================================
// Design System — JANELA DE MENSAGEM (confirmar / aviso / erro / sucesso).
// Substitui os alert()/confirm() NATIVOS e os avisos no topo da página.
// Centralizada, fundo escurecido SEM desfoque, bloqueia o fundo, com cabeçalho +
// ícone do tipo + conteúdo compacto + botões à direita no rodapé. Igual no
// navegador e no app (um só host na raiz cobre tudo, inclusive janelas internas).
//
// Uso:
//   import { dialog } from "./ds/dialog";
//   if (await dialog.confirmar("Enviar o pedido?")) { ... }
//   await dialog.erro("Não deu certo: " + msg);
//   await dialog.avisar("Pedido salvo.");
// E monte <DialogHost/> UMA vez na raiz do app.
// ============================================================================
import { useEffect, useState, type ReactNode } from "react";

type Tipo = "confirmar" | "aviso" | "erro" | "sucesso";
interface Req {
  id: number; tipo: Tipo; titulo: string; msg: string;
  okLabel: string; cancelLabel?: string; perigo?: boolean;
  resolve: (v: boolean) => void;
}

let seq = 0;
const fila: Req[] = [];
const ouvintes = new Set<() => void>();
const notificar = () => ouvintes.forEach((f) => f());

function abrir(p: Omit<Req, "id" | "resolve">): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    fila.push({ ...p, id: ++seq, resolve });
    notificar();
  });
}
function responder(id: number, v: boolean) {
  const i = fila.findIndex((r) => r.id === id);
  if (i < 0) return;
  const [r] = fila.splice(i, 1);
  r.resolve(v);
  notificar();
}

const TITULO: Record<Tipo, string> = { confirmar: "Confirmar", aviso: "Aviso", erro: "Erro", sucesso: "Tudo certo" };

export const dialog = {
  /** Pergunta sim/não. Resolve true se o usuário confirmar. */
  confirmar: (msg: string, o: { titulo?: string; okLabel?: string; cancelLabel?: string; perigo?: boolean } = {}) =>
    abrir({ tipo: "confirmar", titulo: o.titulo ?? TITULO.confirmar, msg, okLabel: o.okLabel ?? "Confirmar", cancelLabel: o.cancelLabel ?? "Cancelar", perigo: o.perigo }),
  /** Aviso simples (só "OK"). */
  avisar: (msg: string, o: { titulo?: string; okLabel?: string } = {}) =>
    abrir({ tipo: "aviso", titulo: o.titulo ?? TITULO.aviso, msg, okLabel: o.okLabel ?? "OK" }).then(() => {}),
  /** Erro (só "OK"). */
  erro: (msg: string, o: { titulo?: string; okLabel?: string } = {}) =>
    abrir({ tipo: "erro", titulo: o.titulo ?? TITULO.erro, msg, okLabel: o.okLabel ?? "OK" }).then(() => {}),
  /** Sucesso (só "OK"). */
  sucesso: (msg: string, o: { titulo?: string; okLabel?: string } = {}) =>
    abrir({ tipo: "sucesso", titulo: o.titulo ?? TITULO.sucesso, msg, okLabel: o.okLabel ?? "OK" }).then(() => {}),
};

const ICONE: Record<Tipo, { cls: string; node: ReactNode }> = {
  confirmar: { cls: "info", node: <svg width="20" height="20" fill="none" stroke="currentColor" strokeWidth={1.9} viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M9.5 9a2.5 2.5 0 0 1 4.5 1.5c0 1.5-2 2-2 3" /><path d="M12 17h.01" /></svg> },
  aviso: { cls: "warn", node: <svg width="20" height="20" fill="none" stroke="currentColor" strokeWidth={1.9} viewBox="0 0 24 24"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /><path d="M12 9v4M12 17h.01" /></svg> },
  erro: { cls: "err", node: <svg width="20" height="20" fill="none" stroke="currentColor" strokeWidth={1.9} viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M15 9l-6 6M9 9l6 6" /></svg> },
  sucesso: { cls: "ok", node: <svg width="20" height="20" fill="none" stroke="currentColor" strokeWidth={2.1} viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M8.5 12.5l2.5 2.5 4.5-5" /></svg> },
};

/** Monte UMA vez na raiz (ver main.tsx). Renderiza a mensagem da frente da fila. */
export function DialogHost() {
  const [, forca] = useState(0);
  useEffect(() => { const f = () => forca((n) => n + 1); ouvintes.add(f); return () => { ouvintes.delete(f); }; }, []);
  const r = fila[0];
  useEffect(() => {
    if (!r) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") responder(r.id, false);
      if (e.key === "Enter") responder(r.id, true);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [r]);
  if (!r) return null;
  const ic = ICONE[r.tipo];
  const ehConfirm = r.tipo === "confirmar";
  return (
    <div className="ds-modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget && ehConfirm) responder(r.id, false); }}>
      <div className="ds-modal" role="dialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}>
        <div className="ds-modal-h"><span className={"ds-mic " + ic.cls}>{ic.node}</span><span className="ds-mt">{r.titulo}</span></div>
        <div className="ds-modal-b">{r.msg}</div>
        <div className="ds-modal-f">
          {ehConfirm && <button className="ds-btn ds-sec" onClick={() => responder(r.id, false)}>{r.cancelLabel}</button>}
          <button className={"ds-btn " + (r.perigo ? "ds-danger" : "ds-pri")} autoFocus onClick={() => responder(r.id, true)}>{r.okLabel}</button>
        </div>
      </div>
    </div>
  );
}
