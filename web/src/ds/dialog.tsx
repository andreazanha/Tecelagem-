// Janela de CONFIRMAÇÃO / AVISO / ERRO / SUCESSO padrão do ERP (Design System).
// Centralizada, fundo escurecido SEM desfoque, bloqueia o fundo. No lugar dos
// alert()/confirm()/prompt() nativos do navegador. Uso:
//   if (await dialog.confirmar({ titulo: "Recusar o pedido?", texto: "…", perigo: true })) { … }
//   await dialog.erro("Não consegui enviar.", "Tente de novo.");
// Monte <DialogHost/> UMA vez (main.tsx). Igual no navegador e no app desktop.
import { useEffect, useState } from "react";

type Kind = "confirmar" | "avisar" | "erro" | "sucesso" | "perguntar" | "escolher";
type Req = {
  id: number; kind: Kind; titulo: string; texto?: string;
  okLabel: string; cancelLabel: string; perigo: boolean;
  resolve: (v: boolean) => void;
  opcoes?: { valor: string; label: string }[];
  campo?: boolean; senha?: boolean; valor?: string; resolveTexto?: (v: string | null) => void;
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
function resolver(id: number, v: boolean, texto?: string) {
  const r = fila.find((x) => x.id === id);
  fila = fila.filter((x) => x.id !== id);
  emit();
  if (r) { r.resolve(v); if (r.resolveTexto) r.resolveTexto(v ? (texto ?? r.valor ?? "") : null); }
}
// Avisos vindos de alert(): não abre dois idênticos ao mesmo tempo.
const norm = (m: unknown) => String(m ?? "").trim();
function jaNaFila(texto: string) { return fila.some((x) => (x.texto || x.titulo) === texto); }

const ehErro = (m: string) => /^(erro|n[ãa]o (foi|consegui|[ée] poss|deu)|falha|falhou|sem permiss|permiss[ãa]o negada|inv[áa]lid|imposs[íi]vel|acesso negado|parte bloqueada|pedido bloqueado|bloquead)/i.test(m) || /(erro|falha|n[ãa]o foi poss[íi]vel|n[ãa]o consegui)/i.test(m.slice(0, 80));
export const dialog = {
  /** Substitui o alert() nativo: janela central do sistema. Erro × aviso pelo texto. */
  alerta: (msg: unknown): Promise<boolean> => {
    const t = norm(msg); if (!t || jaNaFila(t)) return Promise.resolve(true);
    return ehErro(t) ? push("erro", { titulo: "Não foi possível concluir", texto: t }) : push("avisar", { titulo: "Atenção", texto: t });
  },
  /** Substitui o confirm() nativo (assíncrono: use await). */
  confirmarTexto: (msg: unknown): Promise<boolean> => push("confirmar", { titulo: "Confirmar", texto: norm(msg) }),
  /** Janela central com uma lista de botões: devolve o valor da opção clicada (ou null se cancelar). */
  escolher: (titulo: string, texto: string, opcoes: { valor: string; label: string }[]): Promise<string | null> => new Promise<string | null>((resolveTexto) => {
    fila = [...fila, { id: seq++, kind: "escolher", titulo, texto, okLabel: "OK", cancelLabel: "Cancelar", perigo: false, resolve: () => {}, opcoes, resolveTexto }];
    emit();
  }),
  /** Substitui o prompt() nativo (assíncrono): devolve o texto ou null se cancelar. */
  perguntar: (msg: unknown, padrao?: unknown): Promise<string | null> => new Promise<string | null>((resolveTexto) => {
    fila = [...fila, { id: seq++, kind: "perguntar", titulo: norm(msg) || "Digite", okLabel: "OK", cancelLabel: "Cancelar", perigo: false, resolve: () => {}, campo: true, valor: padrao == null ? "" : String(padrao), resolveTexto }];
    emit();
  }),
  /** Como perguntar, mas escondendo o que é digitado (senha). */
  perguntarSenha: (msg: unknown): Promise<string | null> => new Promise<string | null>((resolveTexto) => {
    fila = [...fila, { id: seq++, kind: "perguntar", titulo: norm(msg) || "Senha", okLabel: "OK", cancelLabel: "Cancelar", perigo: false, resolve: () => {}, campo: true, senha: true, valor: "", resolveTexto }];
    emit();
  }),
  confirmar: (op: Op) => push("confirmar", op),
  avisar: (titulo: string, texto?: string) => push("avisar", { titulo, texto }),
  erro: (titulo: string, texto?: string) => push("erro", { titulo, texto }),
  sucesso: (titulo: string, texto?: string) => push("sucesso", { titulo, texto }),
};

function Icone({ kind, perigo }: { kind: Kind; perigo?: boolean }) {
  const alerta = { bg: "var(--ds-red-soft)", cor: "var(--ds-red)", path: <path d="M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" /> };
  const m: Record<Kind, { bg: string; cor: string; path: JSX.Element }> = {
    escolher: { bg: "var(--ds-teal-soft)", cor: "var(--ds-teal)", path: <path d="M9 12l2 2 4-4M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z" /> },
    perguntar: { bg: "var(--ds-teal-soft)", cor: "var(--ds-teal)", path: <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /> },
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
      if (e.key === "Escape") resolver(req.id, req.kind === "confirmar" || req.kind === "perguntar" || req.kind === "escolher" ? false : true);
      else if (e.key === "Enter" && req.kind !== "perguntar" && req.kind !== "escolher") resolver(req.id, true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [req]);
  if (!req) return null;
  const ehConfirm = req.kind === "confirmar" || req.kind === "perguntar" || req.kind === "escolher";
  const okPerigo = req.perigo || req.kind === "erro";
  return (
    <div className="ds-dlg-bg ds-dlg-top" onMouseDown={(e) => { if (e.target === e.currentTarget) resolver(req.id, ehConfirm ? false : true); }}>
      <div className="ds-dlg" role="dialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}>
        <div className="ds-dh"><Icone kind={req.kind} perigo={req.perigo} /><span className="ds-dt">{req.titulo}</span></div>
        {req.opcoes ? <div className="ds-db"><div style={{ marginBottom: 8, whiteSpace: "pre-wrap" }}>{req.texto}</div><div style={{ display: "flex", flexDirection: "column", gap: 6 }}>{req.opcoes.map((o) => <button key={o.valor} className="ds-btn ds-sm ds-sec" style={{ justifyContent: "flex-start", textAlign: "left" }} onClick={() => resolver(req.id, true, o.valor)}>{o.label}</button>)}</div></div> : req.campo ? <div className="ds-db"><input className="ds-in" type={req.senha ? "password" : "text"} autoComplete={req.senha ? "new-password" : "off"} autoFocus defaultValue={req.valor || ""} style={{ width: "100%" }} onChange={(e) => { req.valor = e.target.value; }} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); resolver(req.id, true, req.valor ?? ""); } }} /></div> : req.texto ? <div className="ds-db" style={{ whiteSpace: "pre-wrap" }}>{req.texto}</div> : <div style={{ height: 6 }} />}
        <div className="ds-df">
          {ehConfirm && <button className="ds-btn ds-sm ds-sec" onClick={() => resolver(req.id, false)}>{req.cancelLabel}</button>}
          {!req.opcoes && <button className={"ds-btn ds-sm " + (okPerigo ? "ds-danger" : "ds-pri")} autoFocus={!req.campo} onClick={() => resolver(req.id, true, req.valor ?? "")}>{req.okLabel}</button>}
        </div>
      </div>
    </div>
  );
}

// Rede de segurança: qualquer alert() nativo que sobrar (inclusive de bibliotecas) vira a janela central do sistema.
export function instalarSubstitutoDoAlert() {
  try { window.alert = (m?: unknown) => { void dialog.alerta(m); }; } catch { /* ignore */ }
}
