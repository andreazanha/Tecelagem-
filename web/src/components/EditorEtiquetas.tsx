import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { dialog } from "../ds/dialog";
import { GRUPOS, GRUPOS_ORDEM, svgSimbolo, type MarcaEtq } from "../etiquetaComposicao";
import { DESCRICAO, ordemISO, validarSimbolos } from "../etiquetaNorma";
import BibliotecaLogos from "./BibliotecaLogos";
import GerenciadorModelos from "./GerenciadorModelos";
import { ampliarDoc, CAMPOS, CSS_DOC, dimsDoc, faltantes, novoId, renderDoc, type DadosDoc, type EtqDoc, type Elem, type ModeloSalvo } from "../etiquetaDoc";

// Editor visual da etiqueta de composição: elementos independentes em mm sobre a etiqueta (arrastar, redimensionar, girar, duplicar...).
// O que se vê aqui é gerado por renderDoc — o MESMO renderizador da impressão.
type Props = {
  modelos: ModeloSalvo[]; modeloId: string; setModeloId: (id: string) => void; recarregar: () => Promise<void>;
  recarregarMarcas: () => Promise<void>; marcas: MarcaEtq[]; logoDe: (marca: string) => { url: string; w: number; h: number } | null; marcaNome: string;
  exemplos: { rotulo: string; e: DadosDoc }[]; admin: boolean;
  onTeste: (doc: EtqDoc, e: DadosDoc) => void; onFechar: () => void;
};
const Ic = ({ d, s = 15 }: { d: string; s?: number }) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;
const I = {
  undo: "M9 14L4 9l5-5M4 9h11a5 5 0 010 10h-3", redo: "M15 14l5-5-5-5M20 9H9a5 5 0 000 10h3", copy: "M9 9h11v11H9zM5 15V5h10", paste: "M9 4h6v3H9zM7 6H5v14h14V6h-2", dup: "M8 8h12v12H8zM4 16V4h12", del: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  al: "M4 4v16M8 8h12M8 16h8", ac: "M12 3v18M6 8h12M8 16h8", ar: "M20 4v16M4 8h12M8 16h8", at: "M4 4h16M8 8v12M16 8v8", am: "M3 12h18M8 6v12M16 8v8", ab: "M4 20h16M8 4v12M16 8v8",
  rot: "M20 11a8 8 0 10-2.3 5.7M20 4v7h-7", lock: "M6 11h12v9H6zM9 11V8a3 3 0 016 0v3", unlock: "M6 11h12v9H6zM9 11V8a3 3 0 015.7-1.3", eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 100 6 3 3 0 000-6z", eyeoff: "M3 3l18 18M10 6a9 9 0 0112 6 9 9 0 01-3 3.5M6.5 6.5A9 9 0 002 12s4 7 10 7a9 9 0 004-1",
  mais: "M12 5v14M5 12h14", menos: "M5 12h14", up: "M6 15l6-6 6 6", down: "M6 9l6 6 6-6", fit: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5", meia: "M12 4v16M7 8l-3 4 3 4M17 8l3 4-3 4", fh: "M12 3v18M8 7L3 12l5 5zM16 7l5 5-5 5z", fv: "M3 12h18M7 8l5-5 5 5zM7 16l5 5 5-5z", ch: "M12 3v18M5 9h14M7 15h10", cv: "M3 12h18M9 5v14M15 7v10", dh: "M4 4v16M20 4v16M10 8h4v8h-4z", dv: "M4 4h16M4 20h16M8 10h8v4H8z", grp: "M4 4h7v7H4zM13 13h7v7h-7z", ungrp: "M4 4h7v7H4zM13 13h7v7h-7zM11 11l2 2", linhaSim: "M3 12h18M6 8v8M12 8v8M18 8v8",
};
type Guia = { x?: number; y?: number };
const R = 22; // largura da régua (px)
const arred = (n: number) => Math.round(n * 100) / 100;
const centro = (e: Elem) => ({ cx: e.x + e.w / 2, cy: e.y + e.h / 2 });
const rad = (g: number) => (g * Math.PI) / 180;

export default function EditorEtiquetas(p: Props) {
  const modelo = p.modelos.find((m) => m.id === p.modeloId) || p.modelos[0];
  const [doc, setDocSt] = useState<EtqDoc>(modelo.doc);
  const [nome, setNome] = useState(modelo.nome);
  const [sels, setSels] = useState<string[]>([]);
  const sel = sels.length === 1 ? sels[0] : null; // elemento único selecionado (propriedades completas)
  const setSel = (id: string | null) => setSels(id ? [id] : []);
  const [logosAberto, setLogosAberto] = useState(false); const [modelosAberto, setModelosAberto] = useState(false); const [marq, setMarq] = useState<null | { x0: number; y0: number; x1: number; y1: number }>(null);
  const [biblio, setBiblio] = useState(false); const [avAberto, setAvAberto] = useState(false);
  const [ex, setEx] = useState(0);
  const [zoom, setZoom] = useState<number | null>(null);
  const [box, setBox] = useState({ w: 600, h: 500 });
  const [guias, setGuias] = useState<Guia>({});
  const [editando, setEditando] = useState<string | null>(null);
  const [sujo, setSujo] = useState(false);
  const docRef = useRef(doc); docRef.current = doc;
  const passado = useRef<EtqDoc[]>([]); const futuro = useRef<EtqDoc[]>([]); const [, forca] = useState(0);
  const ultimaChave = useRef<{ k: string; t: number }>({ k: "", t: 0 });
  const area = useRef<HTMLDivElement | null>(null);
  const raiz = useRef<HTMLDivElement | null>(null);
  const clip = useRef<Elem[]>([]);
  const salvo = useRef(JSON.stringify(modelo.doc) + modelo.nome);

  // Trocou de modelo (ou carregou): zera o histórico
  useEffect(() => { setDocSt(modelo.doc); setNome(modelo.nome); passado.current = []; futuro.current = []; setSel(null); setSujo(false); salvo.current = JSON.stringify(modelo.doc) + modelo.nome; }, [modelo.id, modelo.atualizado_em]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const el = area.current; if (!el) return; const med = () => setBox({ w: el.clientWidth, h: el.clientHeight }); med(); const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(med) : null; ro?.observe(el); return () => ro?.disconnect(); }, []);

  const { pw, ph } = dimsDoc(doc);
  const zFit = Math.max(0.5, Math.min((box.w - R - 40) / (pw * 3.7795), (box.h - R - 40) / (ph * 3.7795), 12));
  const z = zoom ?? zFit; const k = 3.7795 * z;
  const dados = p.exemplos[Math.min(ex, p.exemplos.length - 1)]?.e || { composicao: null, modelo: "", tamanho: null };
  const ctx = useMemo(() => ({ marcaNome: p.marcaNome, logoDe: p.logoDe, fornecedor: doc.fornecedor }), [p.marcaNome, p.logoDe, doc.fornecedor]);
  const html = useMemo(() => ampliarDoc(renderDoc(doc, dados, ctx), { pw, ph }, z), [doc, dados, ctx, pw, ph, z]);
  const falta = useMemo(() => faltantes(doc, dados, ctx), [doc, dados, ctx]);
  const el = doc.elementos.find((e) => e.id === sel) || null;
  const selEls = doc.elementos.filter((e) => sels.includes(e.id)); const multi = selEls.length > 1;
  const avisos = useMemo(() => validarSimbolos(doc, dados.composicao), [doc, dados.composicao]);

  // ── histórico ──
  const mutar = useCallback((fn: (d: EtqDoc) => EtqDoc, chave?: string) => {
    const atual = docRef.current; const novo = fn(atual); if (novo === atual) return;
    const agora = Date.now();
    if (!(chave && ultimaChave.current.k === chave && agora - ultimaChave.current.t < 900)) { passado.current.push(atual); if (passado.current.length > 100) passado.current.shift(); futuro.current = []; }
    ultimaChave.current = { k: chave || "", t: agora };
    docRef.current = novo; setDocSt(novo); setSujo(true); forca((n) => n + 1);
  }, []);
  const desfazer = () => { const a = passado.current.pop(); if (!a) return; futuro.current.push(docRef.current); docRef.current = a; setDocSt(a); setSujo(true); forca((n) => n + 1); };
  const refazer = () => { const a = futuro.current.pop(); if (!a) return; passado.current.push(docRef.current); docRef.current = a; setDocSt(a); setSujo(true); forca((n) => n + 1); };
  const mudaEl = (id: string, patch: Partial<Elem>, chave?: string) => mutar((d) => ({ ...d, elementos: d.elementos.map((e) => (e.id === id ? { ...e, ...patch } : e)) }), chave);
  const novoEl = (e: Omit<Elem, "id" | "x" | "y"> & Partial<Pick<Elem, "x" | "y">>) => { const n: Elem = { id: novoId(), x: (docRef.current ? dimsDoc(docRef.current).pw : 30) / 2 - e.w / 2, y: (dimsDoc(docRef.current).ph) / 2 - e.h / 2, ...e } as Elem; mutar((d) => ({ ...d, elementos: [...d.elementos, n] })); setSel(n.id); };
  const larg = Math.max(8, pw - 2);
  const addTexto = (texto: string, extra: Partial<Elem> = {}) => novoEl({ tipo: "texto", w: Math.min(larg, 28), h: 3.6, rot: 0, texto, fonte: "condensada", tam: 7, neg: false, align: "c", vert: "m", esp: 0, alt: 1.1, caixa: "normal", ...extra });
  const addSimbolos = () => novoEl({ tipo: "simbolos", w: Math.min(larg, 28), h: 4.2, rot: 0, align: "c", simb: { lavagem: "mao", alvejamento: "sim", secagem: "nao", secagem2: "varal", passadoria: "nao", profissional: "nao" } });
  const idsGrupo = (ids: string[]) => { const gs = new Set(doc.elementos.filter((e) => ids.includes(e.id) && e.grupo).map((e) => e.grupo)); return doc.elementos.filter((e) => ids.includes(e.id) || (e.grupo && gs.has(e.grupo))).map((e) => e.id); };
  const livres = () => selEls.filter((e) => !e.trava);
  const excluir = () => { const ids = livres().map((e) => e.id); if (!ids.length) return; mutar((d) => ({ ...d, elementos: d.elementos.filter((e) => !ids.includes(e.id)) })); setSels([]); };
  const duplicar = () => { if (!selEls.length) return; const mapa: Record<string, string> = {}; const cs = selEls.map((e) => { const g = e.grupo ? (mapa[e.grupo] ||= "g" + Math.random().toString(36).slice(2, 6)) : undefined; return { ...e, id: novoId(), x: arred(e.x + 2), y: arred(e.y + 2), trava: false, grupo: g }; }); mutar((d) => ({ ...d, elementos: [...d.elementos, ...cs] })); setSels(cs.map((c) => c.id)); };
  const copiar = () => { if (selEls.length) clip.current = selEls.map((e) => ({ ...e })); };
  const colar = () => { if (!clip.current.length) return; const mapa: Record<string, string> = {}; const cs = clip.current.map((e) => { const g = e.grupo ? (mapa[e.grupo] ||= "g" + Math.random().toString(36).slice(2, 6)) : undefined; return { ...e, id: novoId(), x: arred(e.x + 2), y: arred(e.y + 2), grupo: g }; }); clip.current = cs.map((c) => ({ ...c })); mutar((d) => ({ ...d, elementos: [...d.elementos, ...cs] })); setSels(cs.map((c) => c.id)); };
  const ordem = (dir: -1 | 1) => { if (!selEls.length) return; mutar((d) => { const a = [...d.elementos]; const ids = d.elementos.filter((e) => sels.includes(e.id)).map((e) => e.id); (dir > 0 ? [...ids].reverse() : ids).forEach((id) => { const i = a.findIndex((e) => e.id === id), j = i + dir; if (i < 0 || j < 0 || j >= a.length || sels.includes(a[j].id)) return; [a[i], a[j]] = [a[j], a[i]]; }); return { ...d, elementos: a }; }); };
  const caixaDe = (e: Elem) => { const { cx, cy } = centro(e); const r = rad(e.rot); const bw = Math.abs(e.w * Math.cos(r)) + Math.abs(e.h * Math.sin(r)), bh = Math.abs(e.w * Math.sin(r)) + Math.abs(e.h * Math.cos(r)); return { l: cx - bw / 2, t: cy - bh / 2, r: cx + bw / 2, b: cy + bh / 2, bw, bh, cx, cy }; };
  const caixaSelecao = (es: Elem[]) => { const cs = es.map(caixaDe); const l = Math.min(...cs.map((c) => c.l)), t = Math.min(...cs.map((c) => c.t)), r = Math.max(...cs.map((c) => c.r)), b = Math.max(...cs.map((c) => c.b)); return { l, t, r, b, w: r - l, h: b - t }; };
  const mover = (es: Elem[], dx: number, dy: number, chave?: string) => { const ids = es.map((e) => e.id); mutar((d) => ({ ...d, elementos: d.elementos.map((e) => (ids.includes(e.id) ? { ...e, x: arred(e.x + dx), y: arred(e.y + dy) } : e)) }), chave); };
  // Alinhar: um elemento alinha à etiqueta; vários alinham entre si (pela caixa da seleção)
  const alinhar = (modo: "e" | "c" | "d" | "t" | "m" | "b") => {
    const es = livres(); if (!es.length) return;
    if (es.length === 1) { const e = es[0]; const c = caixaDe(e); let ncx = c.cx, ncy = c.cy; if (modo === "e") ncx = c.bw / 2; if (modo === "d") ncx = pw - c.bw / 2; if (modo === "c") ncx = pw / 2; if (modo === "t") ncy = c.bh / 2; if (modo === "b") ncy = ph - c.bh / 2; if (modo === "m") ncy = ph / 2; mudaEl(e.id, { x: arred(ncx - e.w / 2), y: arred(ncy - e.h / 2) }); return; }
    const sc = caixaSelecao(es); mutar((d) => ({ ...d, elementos: d.elementos.map((e) => { if (!es.some((x) => x.id === e.id)) return e; const c = caixaDe(e); let dx = 0, dy = 0; if (modo === "e") dx = sc.l - c.l; if (modo === "d") dx = sc.r - c.r; if (modo === "c") dx = (sc.l + sc.r) / 2 - c.cx; if (modo === "t") dy = sc.t - c.t; if (modo === "b") dy = sc.b - c.b; if (modo === "m") dy = (sc.t + sc.b) / 2 - c.cy; return { ...e, x: arred(e.x + dx), y: arred(e.y + dy) }; }) }));
  };
  // Centraliza o conjunto (ou o elemento) na etiqueta, na horizontal ou na vertical
  const centralizar = (eixo: "h" | "v") => { const es = livres(); if (!es.length) return; const sc = caixaSelecao(es); if (eixo === "h") mover(es, pw / 2 - (sc.l + sc.r) / 2, 0); else mover(es, 0, ph / 2 - (sc.t + sc.b) / 2); };
  // Distribuir com espaços iguais (3 ou mais elementos)
  const distribuir = (eixo: "h" | "v") => {
    const es = livres(); if (es.length < 3) return; const cs = es.map((e) => ({ e, c: caixaDe(e) })).sort((a, b) => (eixo === "h" ? a.c.l - b.c.l : a.c.t - b.c.t));
    const ini = eixo === "h" ? cs[0].c.l : cs[0].c.t, fim = eixo === "h" ? cs[cs.length - 1].c.r : cs[cs.length - 1].c.b; const soma = cs.reduce((a, x) => a + (eixo === "h" ? x.c.bw : x.c.bh), 0); const gap = (fim - ini - soma) / (cs.length - 1);
    let pos = ini; const alvo: Record<string, number> = {}; cs.forEach((x) => { const tam = eixo === "h" ? x.c.bw : x.c.bh; alvo[x.e.id] = pos - (eixo === "h" ? x.c.l : x.c.t); pos += tam + gap; });
    mutar((d) => ({ ...d, elementos: d.elementos.map((e) => (alvo[e.id] === undefined ? e : { ...e, x: arred(e.x + (eixo === "h" ? alvo[e.id] : 0)), y: arred(e.y + (eixo === "v" ? alvo[e.id] : 0)) })) }));
  };
  // Espelhar (horizontal/vertical): um elemento vira em si; vários espelham o conjunto
  const espelhar = (eixo: "h" | "v") => {
    const es = livres(); if (!es.length) return; const sc = caixaSelecao(es);
    mutar((d) => ({ ...d, elementos: d.elementos.map((e) => { if (!es.some((x) => x.id === e.id)) return e; const c = caixaDe(e); const n: Elem = { ...e }; if (eixo === "h") { n.flipH = !e.flipH; if (es.length > 1) n.x = arred(sc.l + sc.r - c.cx - e.w / 2); } else { n.flipV = !e.flipV; if (es.length > 1) n.y = arred(sc.t + sc.b - c.cy - e.h / 2); } if (e.rot) n.rot = -e.rot; return n; }) }));
  };
  const agrupar = () => { if (selEls.length < 2) return; const g = "g" + Math.random().toString(36).slice(2, 6); const ids = selEls.map((e) => e.id); mutar((d) => ({ ...d, elementos: d.elementos.map((e) => (ids.includes(e.id) ? { ...e, grupo: g } : e)) })); };
  const desagrupar = () => { const ids = selEls.map((e) => e.id); mutar((d) => ({ ...d, elementos: d.elementos.map((e) => (ids.includes(e.id) ? { ...e, grupo: undefined } : e)) })); };
  // Símbolos avulsos selecionados: ficam em uma linha, na ordem da norma, com o mesmo tamanho
  const organizarEmLinha = () => {
    const ss = selEls.filter((e) => e.tipo === "simbolo" && !e.trava); if (ss.length < 2) return;
    const ord = [...ss].sort((a, b) => ordemISO(a.sgrupo || "") - ordemISO(b.sgrupo || "") || a.x - b.x); const lado = Math.max(...ord.map((e) => Math.min(e.w, e.h))); const gap = 0.8; const total = ord.length * lado + (ord.length - 1) * gap; const x0 = arred(Math.max(0, Math.min(pw - total, ss.reduce((a, e) => a + e.x + e.w / 2, 0) / ss.length - total / 2))); const y0 = arred(Math.min(...ss.map((e) => e.y)));
    mutar((d) => ({ ...d, elementos: d.elementos.map((e) => { const i = ord.findIndex((o) => o.id === e.id); return i < 0 ? e : { ...e, x: arred(x0 + i * (lado + gap)), y: y0, w: lado, h: lado, rot: 0 }; }) }));
  };
  // Copia para a outra metade da etiqueta dobrada (opcionalmente girada 180°, como se faz na fita)
  const paraOutraMetade = (girar: boolean) => {
    if (!el) return; const pos = doc.dobra.pos; const vert = doc.orientacao === 0; const { cx, cy } = centro(el); const m = vert ? cy : cx;
    const novoM = girar ? 2 * pos - m : m < pos ? m + pos : m - pos; // girar: reflexo pelo ponto da dobra; senão: translada para a outra metade
    const ncx = vert ? (girar ? pw - cx : cx) : novoM, ncy = vert ? novoM : (girar ? ph - cy : cy);
    const c: Elem = { ...el, id: novoId(), x: arred(ncx - el.w / 2), y: arred(ncy - el.h / 2), rot: girar ? ((el.rot + 180 + 360) % 360 > 180 ? (el.rot + 180) % 360 - 360 : (el.rot + 180) % 360) : el.rot, trava: false, grupo: undefined };
    mutar((d) => ({ ...d, elementos: [...d.elementos, c] })); setSel(c.id);
  };
  const addForma = (forma: "ret" | "elipse") => novoEl({ tipo: "forma", w: Math.min(larg, 12), h: forma === "elipse" ? 8 : 6, rot: 0, forma, borda: 0.25, cheio: false });
  const addBarras = () => novoEl({ tipo: "barras", w: Math.min(larg, 24), h: 7, rot: 0, dado: "{ref}", mostra: true });
  const addQR = () => novoEl({ tipo: "qr", w: 10, h: 10, rot: 0, dado: "{ref}" });
  const addSimbolo = (g: string, o: string) => novoEl({ tipo: "simbolo", w: 5, h: 5, rot: 0, sgrupo: g, sopcao: o });

  // ── mouse: selecionar, mover, redimensionar, girar ──
  const doPonto = (ev: { clientX: number; clientY: number }) => { const r = (ev as unknown as { currentTarget: HTMLElement }).currentTarget?.getBoundingClientRect?.(); return r ? { x: (ev.clientX - r.left - R) / k, y: (ev.clientY - r.top - R) / k } : { x: 0, y: 0 }; };
  const acerta = (x: number, y: number): Elem | null => {
    for (let i = doc.elementos.length - 1; i >= 0; i--) { const e = doc.elementos[i]; if (e.oculto) continue; const { cx, cy } = centro(e); const r = rad(-e.rot); const dx = x - cx, dy = y - cy; const lx = dx * Math.cos(r) - dy * Math.sin(r), ly = dx * Math.sin(r) + dy * Math.cos(r); const mx = Math.max(0, 1.2 - e.w) / 2, my = Math.max(0, 1.2 - e.h) / 2; if (Math.abs(lx) <= e.w / 2 + mx && Math.abs(ly) <= e.h / 2 + my) return e; }
    return null;
  };
  const arrasto = useRef<null | { modo: "mover" | "redim" | "girar" | "marq"; id: string; x0: number; y0: number; orig: Elem; origs?: Record<string, { x: number; y: number }>; caixa?: { l: number; t: number; w: number; h: number }; h?: [number, number]; passou: boolean; add?: boolean }>(null);
  const aoApertar = (ev: React.PointerEvent<HTMLDivElement>) => {
    if (editando) return; raiz.current?.focus();
    const pt = doPonto(ev); const alvo = (ev.target as HTMLElement).dataset; const cap = () => (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
    if (alvo.alca && el) { const [hx, hy] = alvo.alca.split(",").map(Number); arrasto.current = { modo: "redim", id: el.id, x0: pt.x, y0: pt.y, orig: { ...el }, h: [hx, hy], passou: false }; cap(); return; }
    if (alvo.girar && el) { arrasto.current = { modo: "girar", id: el.id, x0: pt.x, y0: pt.y, orig: { ...el }, passou: false }; cap(); return; }
    const e = acerta(pt.x, pt.y);
    if (!e) { if (!ev.shiftKey) setSels([]); arrasto.current = { modo: "marq", id: "", x0: pt.x, y0: pt.y, orig: {} as Elem, passou: false, add: ev.shiftKey }; cap(); return; }
    const gr = idsGrupo([e.id]);
    if (ev.shiftKey) { setSels((s) => (s.includes(e.id) ? s.filter((x) => !gr.includes(x)) : [...new Set([...s, ...gr])])); return; }
    const ids = sels.includes(e.id) ? sels : gr; if (!sels.includes(e.id)) setSels(gr);
    const mov = doc.elementos.filter((x) => ids.includes(x.id) && !x.trava);
    if (mov.length) { const origs: Record<string, { x: number; y: number }> = {}; mov.forEach((x) => { origs[x.id] = { x: x.x, y: x.y }; }); const cx = caixaSelecao(mov); arrasto.current = { modo: "mover", id: e.id, x0: pt.x, y0: pt.y, orig: { ...e }, origs, caixa: { l: cx.l, t: cx.t, w: cx.w, h: cx.h }, passou: false }; cap(); }
  };
  const alvos = () => { const xs = [0, pw / 2, pw, doc.margem, pw - doc.margem], ys = [0, ph / 2, ph, doc.margem, ph - doc.margem]; if (doc.dobra.on) { if (doc.orientacao === 0) ys.push(doc.dobra.pos); else xs.push(doc.dobra.pos); } doc.elementos.forEach((o) => { if (!sels.includes(o.id) && !o.oculto && !o.rot) { xs.push(o.x, o.x + o.w / 2, o.x + o.w); ys.push(o.y, o.y + o.h / 2, o.y + o.h); } }); return { xs, ys }; };
  const aoMover = (ev: React.PointerEvent<HTMLDivElement>) => {
    const a = arrasto.current; if (!a) return; const pt = doPonto(ev); const dx = pt.x - a.x0, dy = pt.y - a.y0;
    if (a.modo === "marq") { if (!a.passou && Math.hypot(dx, dy) * k < 4) return; a.passou = true; setMarq({ x0: a.x0, y0: a.y0, x1: pt.x, y1: pt.y }); return; }
    if (!a.passou && Math.hypot(dx, dy) * k < 3) return;
    if (!a.passou) { a.passou = true; passado.current.push(docRef.current); if (passado.current.length > 100) passado.current.shift(); futuro.current = []; }
    const livre = (patch: Partial<Elem>) => { const d = docRef.current; const novo = { ...d, elementos: d.elementos.map((e) => (e.id === a.id ? { ...e, ...patch } : e)) }; docRef.current = novo; setDocSt(novo); setSujo(true); };
    if (a.modo === "mover" && a.origs && a.caixa) {
      let ddx = dx, ddy = dy; const lim = 3 / k; const g: Guia = {}; const { xs, ys } = alvos(); const c = a.caixa;
      const bordas = (v: number, w: number) => [v, v + w / 2, v + w];
      for (const b of bordas(c.l + dx, c.w)) { const t = xs.find((q) => Math.abs(q - b) < lim); if (t !== undefined) { ddx += t - b; g.x = t; break; } }
      for (const b of bordas(c.t + dy, c.h)) { const t = ys.find((q) => Math.abs(q - b) < lim); if (t !== undefined) { ddy += t - b; g.y = t; break; } }
      setGuias(g); const o = a.origs; const d = docRef.current; const novo = { ...d, elementos: d.elementos.map((e) => (o[e.id] ? { ...e, x: arred(o[e.id].x + ddx), y: arred(o[e.id].y + ddy) } : e)) }; docRef.current = novo; setDocSt(novo); setSujo(true);
    } else if (a.modo === "girar") {
      const { cx, cy } = centro(a.orig); let ang = (Math.atan2(pt.y - cy, pt.x - cx) * 180) / Math.PI + 90; ang = Math.round(ang / 5) * 5; ang = ((ang + 540) % 360) - 180; livre({ rot: ang });
    } else if (a.modo === "redim" && a.h) {
      const o = a.orig; const r = rad(-o.rot); const ldx = dx * Math.cos(r) - dy * Math.sin(r), ldy = dx * Math.sin(r) + dy * Math.cos(r); const [hx, hy] = a.h;
      let nw = o.w + hx * ldx, nh = o.h + hy * ldy; if (o.tipo === "linha") nh = o.h;
      if ((o.tipo === "logo" || o.tipo === "qr" || o.tipo === "simbolo") && hx !== 0 && hy !== 0) nh = (nw * o.h) / o.w;
      if (o.tipo === "qr" || o.tipo === "simbolo") { if (hx !== 0 && hy === 0) nh = nw; else if (hy !== 0 && hx === 0) nw = nh; }
      nw = Math.max(0.5, nw); nh = Math.max(o.tipo === "linha" ? o.h : 0.5, nh);
      const sx = hx !== 0 ? (nw - o.w) / 2 * hx : 0, sy = hy !== 0 ? (nh - o.h) / 2 * hy : 0; const rr = rad(o.rot);
      const gcx = centro(o).cx + sx * Math.cos(rr) - sy * Math.sin(rr), gcy = centro(o).cy + sx * Math.sin(rr) + sy * Math.cos(rr);
      livre({ w: arred(nw), h: arred(nh), x: arred(gcx - nw / 2), y: arred(gcy - nh / 2) });
    }
  };
  const aoSoltar = () => {
    const a = arrasto.current;
    if (a?.modo === "marq" && marq) { const l = Math.min(marq.x0, marq.x1), r = Math.max(marq.x0, marq.x1), t = Math.min(marq.y0, marq.y1), b = Math.max(marq.y0, marq.y1); const dentro = doc.elementos.filter((e) => { if (e.oculto) return false; const c = caixaDe(e); return c.r >= l && c.l <= r && c.b >= t && c.t <= b; }).map((e) => e.id); const ids = idsGrupo(dentro); setSels((s) => (a.add ? [...new Set([...s, ...ids])] : ids)); }
    arrasto.current = null; setMarq(null); setGuias({});
  };

  // ── teclado (só dentro do editor) ──
  const aoTecla = (ev: React.KeyboardEvent<HTMLDivElement>) => {
    const alvo = ev.target as HTMLElement; const campo = /^(INPUT|TEXTAREA|SELECT)$/.test(alvo.tagName); const ctrl = ev.ctrlKey || ev.metaKey; const t = ev.key.toLowerCase();
    if (ctrl && t === "s") { ev.preventDefault(); ev.stopPropagation(); void salvar(false); return; }
    if (campo) return;
    if (ctrl && t === "z") { ev.preventDefault(); ev.shiftKey ? refazer() : desfazer(); return; }
    if (ctrl && t === "y") { ev.preventDefault(); refazer(); return; }
    if (ctrl && t === "c") { ev.preventDefault(); copiar(); return; }
    if (ctrl && t === "v") { ev.preventDefault(); colar(); return; }
    if (ctrl && t === "d") { ev.preventDefault(); duplicar(); return; }
    if (ctrl && t === "a") { ev.preventDefault(); setSels(doc.elementos.filter((e) => !e.oculto).map((e) => e.id)); return; }
    if (ctrl && t === "g") { ev.preventDefault(); ev.shiftKey ? desagrupar() : agrupar(); return; }
    if ((t === "delete" || t === "backspace") && sels.length) { ev.preventDefault(); excluir(); return; }
    if (t === "escape") { setSels([]); return; }
    if (sels.length && t.startsWith("arrow")) { ev.preventDefault(); const d = ev.shiftKey ? 2 : 0.5; const es = livres(); if (es.length) mover(es, t === "arrowright" ? d : t === "arrowleft" ? -d : 0, t === "arrowdown" ? d : t === "arrowup" ? -d : 0, "seta"); }
  };

  // ── salvar ──
  async function salvar(novo: boolean) {
    if (!p.admin) { dialog.avisar("Só o administrador salva modelos."); return; }
    let n = nome.trim();
    if (novo && n === modelo.nome) n = (n + " (novo)").slice(0, 80);
    if (!n) { dialog.avisar("Dê um nome ao modelo."); return; }
    try {
      const r = await api.salvarModeloEtiqueta({ id: novo ? undefined : modelo.id, nome: n, doc: docRef.current, cliente_doc: novo ? null : modelo.cliente_doc, categoria: novo ? null : modelo.categoria || null });
      await p.recarregar(); if (novo) p.setModeloId(r.id); salvo.current = JSON.stringify(docRef.current) + n; setSujo(false); setNome(n);
      dialog.sucesso(novo ? "Novo modelo salvo." : "Modelo salvo.");
    } catch { dialog.erro("Não consegui salvar o modelo."); }
  }
  const fechar = async () => { if (sujo && !(await dialog.confirmar({ titulo: "Fechar sem salvar?", texto: "Há alterações que ainda não foram salvas neste modelo.", okLabel: "Fechar mesmo assim" }))) return; p.onFechar(); };
  const trocarModelo = async (id: string) => { if (sujo && !(await dialog.confirmar({ titulo: "Trocar de modelo?", texto: "As alterações não salvas deste modelo serão perdidas.", okLabel: "Trocar" }))) return; p.setModeloId(id); };
  const duplicarModelo = async () => { try { const r = await api.duplicarModeloEtiqueta(modelo.id); await p.recarregar(); p.setModeloId(r.id); } catch { dialog.erro("Não consegui duplicar."); } };
  const excluirModelo = async () => { if (!(await dialog.confirmar({ titulo: "Excluir o modelo " + modelo.nome + "?", texto: "Não dá para desfazer.", okLabel: "Excluir" }))) return; try { await api.excluirModeloEtiqueta(modelo.id); await p.recarregar(); const o = p.modelos.find((m) => m.id !== modelo.id); if (o) p.setModeloId(o.id); } catch { dialog.erro("Não consegui excluir (o modelo padrão não pode ser excluído)."); } };
  const tornarPadrao = async () => { try { await api.padraoModeloEtiqueta(modelo.id); await p.recarregar(); } catch { dialog.erro("Não consegui definir o padrão."); } };

  // ── seleção na tela (px) ──
  const caixaSel = el && !el.oculto ? { left: R + el.x * k, top: R + el.y * k, width: el.w * k, height: el.h * k, transform: `rotate(${el.rot}deg)` } : null;
  const alcas: [number, number][] = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];
  const num = (v: string, d = 0) => { const n = Number(String(v).replace(",", ".")); return Number.isFinite(n) ? n : d; };
  const marcasOpc = [{ id: "auto", nome: "Automática (a escolhida na impressão)" }, ...p.marcas.map((m) => ({ id: m.id, nome: m.nome }))];
  const reguaH = []; const reguaV = [];
  for (let m = 0; m <= Math.floor(pw); m++) reguaH.push(<g key={m}><line x1={R + m * k} x2={R + m * k} y1={m % 5 === 0 ? 8 : 15} y2={R} stroke="#8a94a6" strokeWidth={1} />{m % 5 === 0 && k > 6 && <text x={R + m * k + 2} y={9} fontSize={9} fill="#5b6575">{m}</text>}</g>);
  for (let m = 0; m <= Math.floor(ph); m++) reguaV.push(<g key={m}><line y1={R + m * k} y2={R + m * k} x1={m % 5 === 0 ? 8 : 15} x2={R} stroke="#8a94a6" strokeWidth={1} />{m % 5 === 0 && k > 6 && <text x={1} y={R + m * k - 2} fontSize={9} fill="#5b6575">{m}</text>}</g>);
  const Btn = ({ i, t, f, on, dis }: { i: string; t: string; f: () => void; on?: boolean; dis?: boolean }) => <button className={"ev-ib" + (on ? " on" : "")} title={t} aria-label={t} disabled={dis} onClick={f}><Ic d={i} /></button>;

  return (
    <div className="ev-raiz" ref={raiz} tabIndex={-1} onKeyDown={aoTecla}>
      <style>{CSS_DOC}</style>
      <div className="ev-top">
        <select value={modelo.id} onChange={(e) => trocarModelo(e.target.value)} aria-label="Modelo">{p.modelos.map((m) => <option key={m.id} value={m.id}>{m.nome}{m.padrao ? " (padrão)" : ""}</option>)}</select>
        <input className="ev-nome" value={nome} onChange={(e) => { setNome(e.target.value); setSujo(true); }} aria-label="Nome do modelo" disabled={!p.admin} />
        {p.admin && <><button className="ds-btn ds-sm ds-sec" onClick={duplicarModelo}>Duplicar modelo</button>
          {!modelo.padrao && <button className="ds-btn ds-sm ds-sec" onClick={tornarPadrao}>Definir como padrão</button>}
          {!modelo.padrao && <button className="ds-btn ds-sm ds-sec" onClick={excluirModelo}>Excluir modelo</button>}</>}
      </div>
      <div className="ev-bar">
        <Btn i={I.undo} t="Desfazer (Ctrl+Z)" f={desfazer} dis={!passado.current.length} /><Btn i={I.redo} t="Refazer (Ctrl+Y)" f={refazer} dis={!futuro.current.length} /><span className="ev-sep" />
        <Btn i={I.copy} t="Copiar (Ctrl+C)" f={copiar} dis={!sels.length} /><Btn i={I.paste} t="Colar (Ctrl+V)" f={colar} dis={!clip.current.length} /><Btn i={I.dup} t="Duplicar (Ctrl+D)" f={duplicar} dis={!sels.length} /><Btn i={I.del} t="Excluir (Delete)" f={excluir} dis={!livres().length} /><span className="ev-sep" />
        <Btn i={I.al} t="Alinhar à esquerda da etiqueta" f={() => alinhar("e")} dis={!sels.length} /><Btn i={I.ac} t="Centralizar na largura" f={() => alinhar("c")} dis={!sels.length} /><Btn i={I.ar} t="Alinhar à direita da etiqueta" f={() => alinhar("d")} dis={!sels.length} />
        <Btn i={I.at} t="Alinhar ao topo" f={() => alinhar("t")} dis={!sels.length} /><Btn i={I.am} t="Centralizar na altura" f={() => alinhar("m")} dis={!sels.length} /><Btn i={I.ab} t="Alinhar à base" f={() => alinhar("b")} dis={!sels.length} /><span className="ev-sep" />
        <Btn i={I.ch} t="Centralizar na etiqueta na horizontal" f={() => centralizar("h")} dis={!sels.length} /><Btn i={I.cv} t="Centralizar na etiqueta na vertical" f={() => centralizar("v")} dis={!sels.length} /><Btn i={I.dh} t="Distribuir com espaços iguais na horizontal (3 ou mais)" f={() => distribuir("h")} dis={livres().length < 3} /><Btn i={I.dv} t="Distribuir com espaços iguais na vertical (3 ou mais)" f={() => distribuir("v")} dis={livres().length < 3} /><span className="ev-sep" />
        <Btn i={I.fh} t="Espelhar na horizontal" f={() => espelhar("h")} dis={!livres().length} /><Btn i={I.fv} t="Espelhar na vertical" f={() => espelhar("v")} dis={!livres().length} /><Btn i={I.grp} t="Agrupar (Ctrl+G)" f={agrupar} dis={!multi} /><Btn i={I.ungrp} t="Desagrupar (Ctrl+Shift+G)" f={desagrupar} dis={!selEls.some((e) => e.grupo)} /><span className="ev-sep" />
        <Btn i={I.rot} t="Girar 90 graus" f={() => { const es = livres(); if (es.length) { const ids = es.map((e) => e.id); mutar((d) => ({ ...d, elementos: d.elementos.map((e) => (ids.includes(e.id) ? { ...e, rot: ((e.rot + 90 + 180) % 360) - 180 } : e)) })); } }} dis={!sels.length} /><Btn i={selEls.length && selEls.every((e) => e.trava) ? I.lock : I.unlock} t={selEls.length && selEls.every((e) => e.trava) ? "Desbloquear" : "Bloquear"} f={() => { const v = !selEls.every((e) => e.trava); const ids = selEls.map((e) => e.id); mutar((d) => ({ ...d, elementos: d.elementos.map((e) => (ids.includes(e.id) ? { ...e, trava: v } : e)) })); }} on={!!selEls.length && selEls.every((e) => e.trava)} dis={!sels.length} />
        <Btn i={I.up} t="Trazer para a frente" f={() => ordem(1)} dis={!sels.length} /><Btn i={I.down} t="Enviar para trás" f={() => ordem(-1)} dis={!sels.length} />
        {selEls.filter((e) => e.tipo === "simbolo").length > 1 && <button className="ds-btn ds-sm ds-sec" onClick={organizarEmLinha} title="Alinha os símbolos selecionados em uma linha, na ordem da norma">Organizar símbolos em linha</button>}
        {doc.dobra.on && <><span className="ev-sep" /><button className="ds-btn ds-sm ds-sec" disabled={!el} onClick={() => paraOutraMetade(false)} title="Copia o elemento para a outra metade da etiqueta">Copiar p/ outra metade</button><button className="ds-btn ds-sm ds-sec" disabled={!el} onClick={() => paraOutraMetade(true)} title="Copia para a outra metade girando 180 graus">Copiar girando 180°</button></>}
        <span className="ev-fsp" />
        <Btn i={I.menos} t="Diminuir o zoom" f={() => setZoom(Math.max(0.5, z / 1.2))} /><span className="ev-zm">{Math.round(z * 100)}%</span><Btn i={I.mais} t="Aumentar o zoom" f={() => setZoom(Math.min(14, z * 1.2))} /><Btn i={I.fit} t="Ajustar à tela" f={() => setZoom(null)} />
      </div>
      <div className="ev-corpo">
        <div className="ev-esq">
          <div className="ev-t">Elementos</div>
          <div className="ev-lista">
            <button onClick={() => addTexto("Texto")}>Texto livre</button>
            <button onClick={() => novoEl({ tipo: "logo", w: Math.min(larg, 16), h: 7, rot: 0, marca: "auto", align: "c" })}>Logo</button>
            <button onClick={() => addTexto("{razao}", { neg: true })}>Fabricante</button>
            <button onClick={() => addTexto("CNPJ: {cnpj}")}>CNPJ</button>
            <button onClick={() => addTexto("{composicao}", { neg: true, caixa: "alta", h: 7 })}>Composição</button>
            <button onClick={() => addTexto("{tamanho}", { neg: true, caixa: "alta" })}>Tamanho</button>
            <button onClick={() => addTexto("{produto}")}>Produto</button>
            <button onClick={() => addTexto("REF {ref}")}>Referência</button>
            <button onClick={() => addTexto("{cor}")}>Cor</button>
            <button onClick={addSimbolos}>Símbolos de conservação</button>
            <button onClick={() => novoEl({ tipo: "linha", w: Math.min(larg, 20), h: 0.3, rot: 0 })}>Linha</button>
            <button onClick={() => addForma("ret")}>Retângulo</button>
            <button onClick={() => addForma("elipse")}>Elipse</button>
            <button onClick={addBarras}>Código de barras</button>
            <button onClick={addQR}>QR Code</button>
            <button onClick={() => setBiblio((v) => !v)}>{biblio ? "Fechar biblioteca de símbolos" : "Biblioteca de símbolos"}</button>
            {biblio && <div className="ev-bib">{GRUPOS.filter((g) => g.id !== "secagem2").map((g) => <div key={g.id}><div className="ev-bt">{g.nome}</div><div className="ev-bg">{g.opcoes.filter((o) => o.id).map((o) => <button key={o.id} title={(DESCRICAO[g.id + ":" + o.id] || o.nome) + " — clique para inserir"} aria-label={o.nome} onClick={() => addSimbolo(g.id, o.id)} dangerouslySetInnerHTML={{ __html: svgSimbolo(g.id, o.id, "26px") }} />)}</div></div>)}<div className="ev-dica">Passe o mouse para ver a descrição. Selecione vários símbolos e use "Organizar símbolos em linha".</div></div>}
            {p.admin && <button onClick={() => setLogosAberto(true)}>Biblioteca de logotipos</button>}
            {p.admin && <button onClick={() => setModelosAberto(true)}>Gerenciar modelos</button>}
          </div>
          <div className="ev-t">Camadas</div>
          <div className="ev-cam">
            {[...doc.elementos].reverse().map((e) => (
              <div key={e.id} className={"ev-cm" + (sels.includes(e.id) ? " on" : "") + (e.oculto ? " off" : "")} onClick={(ev) => { if (ev.shiftKey || ev.ctrlKey || ev.metaKey) setSels((q) => (q.includes(e.id) ? q.filter((x) => x !== e.id) : [...q, e.id])); else setSels(idsGrupo([e.id])); }}>
                <span className="ev-cn">{e.tipo === "texto" ? (e.texto || "").replace(/\s+/g, " ").slice(0, 22) || "(texto vazio)" : e.tipo === "logo" ? "Logo" : e.tipo === "simbolos" ? "Símbolos" : e.tipo === "simbolo" ? "Símbolo: " + (DESCRICAO[(e.sgrupo || "") + ":" + (e.sopcao || "")] || "") : e.tipo === "forma" ? (e.forma === "elipse" ? "Elipse" : "Retângulo") : e.tipo === "barras" ? "Código de barras" : e.tipo === "qr" ? "QR Code" : "Linha"}{e.grupo ? " ·g" : ""}</span>
                <button title={e.oculto ? "Mostrar" : "Ocultar"} onClick={(ev) => { ev.stopPropagation(); mudaEl(e.id, { oculto: !e.oculto }); }}><Ic d={e.oculto ? I.eyeoff : I.eye} s={13} /></button>
                <button title={e.trava ? "Desbloquear" : "Bloquear"} onClick={(ev) => { ev.stopPropagation(); mudaEl(e.id, { trava: !e.trava }); }}><Ic d={e.trava ? I.lock : I.unlock} s={13} /></button>
              </div>
            ))}
            {!doc.elementos.length && <div className="ev-vazio">Nenhum elemento. Use a lista acima.</div>}
          </div>
        </div>
        <div className="ev-meio">
          <div className="ev-prevbar">
            <select value={Math.min(ex, p.exemplos.length - 1)} onChange={(e) => setEx(Number(e.target.value))} aria-label="Dados da prévia">{p.exemplos.map((x, i) => <option key={i} value={i}>{x.rotulo}</option>)}</select>
            <span className="ev-dim">{pw} × {ph} mm{doc.dobra.on ? ` · dobra em ${doc.dobra.pos} mm` : ""}</span>
            {falta.length > 0 && <span className="ev-falta">Faltam dados para: {falta.join(", ")}. Não imprime assim.</span>}
            {avisos.length > 0 && <button className={"ev-aviso" + (avisos.some((a) => a.nivel === "erro") ? " erro" : "")} onClick={() => setAvAberto((v) => !v)}>Símbolos: {avisos.length} aviso(s) da norma {avAberto ? "(ocultar)" : "(ver)"}</button>}
          </div>
          {avAberto && avisos.length > 0 && <div className="ev-avlista" role="status">{avisos.map((a, i) => <div key={i} className={"av-" + a.nivel}><b>{a.nivel === "erro" ? "Erro" : "Aviso"}:</b> {a.msg}</div>)}<div className="ev-dica">Orientação baseada na NM ISO 3758. Não bloqueia o salvamento nem a impressão: quem decide é você.</div></div>}
          <div className="ev-area" ref={area}>
            <div className="ev-stage" style={{ width: R + pw * k + 24, height: R + ph * k + 24 }} onPointerDown={aoApertar} onPointerMove={aoMover} onPointerUp={aoSoltar} onPointerCancel={aoSoltar}
              onDoubleClick={(ev) => { const pt = doPonto(ev); const e = acerta(pt.x, pt.y); if (e && e.tipo === "texto" && !e.trava) { setSel(e.id); setEditando(e.id); } }}>
              <svg className="ev-regua" width={R + pw * k + 24} height={R} style={{ left: 0, top: 0 }}><rect width="100%" height={R} fill="#eef1f5" />{reguaH}</svg>
              <svg className="ev-regua" width={R} height={R + ph * k + 24} style={{ left: 0, top: 0 }}><rect width={R} height="100%" fill="#eef1f5" />{reguaV}</svg>
              <div className="ev-etq" style={{ left: R, top: R }} dangerouslySetInnerHTML={{ __html: html }} />
              <div className="ev-guias" style={{ left: R, top: R, width: pw * k, height: ph * k }}>
                {doc.costura > 0 && (doc.orientacao === 0 ? <><i className="g h" style={{ top: doc.costura * k }} /><i className="g h" style={{ top: (ph - doc.costura) * k }} /></> : <><i className="g v" style={{ left: doc.costura * k }} /><i className="g v" style={{ left: (pw - doc.costura) * k }} /></>)}
                {doc.margem > 0 && <i className="g box" style={{ left: doc.margem * k, top: doc.margem * k, right: doc.margem * k, bottom: doc.margem * k }} />}
                {guias.x !== undefined && <i className="g v on" style={{ left: guias.x * k }} />}{guias.y !== undefined && <i className="g h on" style={{ top: guias.y * k }} />}
              </div>
              {multi && !editando && selEls.filter((e) => !e.oculto).map((e) => <div key={e.id} className={"ev-sel multi" + (e.trava ? " trava" : "")} style={{ left: R + e.x * k, top: R + e.y * k, width: e.w * k, height: e.h * k, transform: "rotate(" + e.rot + "deg)" }} />)}
              {multi && !editando && (() => { const c = caixaSelecao(selEls.filter((e) => !e.oculto)); return <div className="ev-sel ev-selgrupo" style={{ left: R + c.l * k, top: R + c.t * k, width: c.w * k, height: c.h * k }} />; })()}
              {marq && <div className="ev-marq" style={{ left: R + Math.min(marq.x0, marq.x1) * k, top: R + Math.min(marq.y0, marq.y1) * k, width: Math.abs(marq.x1 - marq.x0) * k, height: Math.abs(marq.y1 - marq.y0) * k }} />}
              {caixaSel && !editando && el && (
                <div className={"ev-sel" + (el.trava ? " trava" : "")} style={caixaSel}>
                  {!el.trava && alcas.map(([hx, hy]) => <b key={hx + "," + hy} data-alca={hx + "," + hy} style={{ left: `${(hx + 1) * 50}%`, top: `${(hy + 1) * 50}%`, cursor: hx === 0 ? "ns-resize" : hy === 0 ? "ew-resize" : hx === hy ? "nwse-resize" : "nesw-resize" }} />)}
                  {!el.trava && <><u className="ev-hasta" /><em data-girar="1" title="Girar" /></>}
                </div>
              )}
              {editando && el && el.tipo === "texto" && (
                <textarea className="ev-edit" autoFocus value={el.texto || ""} style={{ left: R + el.x * k, top: R + el.y * k, width: el.w * k, minHeight: el.h * k, transform: `rotate(${el.rot}deg)`, fontSize: (el.tam || 7) * 1.333 * z, textAlign: el.align === "e" ? "left" : el.align === "d" ? "right" : "center", fontWeight: el.neg ? 800 : 400 }}
                  onChange={(e) => mudaEl(el.id, { texto: e.target.value }, "texto" + el.id)} onBlur={() => setEditando(null)} onKeyDown={(e) => { if (e.key === "Escape") setEditando(null); e.stopPropagation(); }} />
              )}
            </div>
          </div>
        </div>
        <div className="ev-dir">
          <div className="ev-t">{multi ? "Propriedades: " + selEls.length + " elementos" : el ? ({ texto: "Propriedades: texto", logo: "Propriedades: logo", simbolos: "Propriedades: símbolos", simbolo: "Propriedades: símbolo", linha: "Propriedades: linha", forma: "Propriedades: forma", barras: "Propriedades: código de barras", qr: "Propriedades: QR Code" } as Record<string, string>)[el.tipo] : "Propriedades: etiqueta"}</div>
          <div className="ev-prop">
            {multi ? (
              <>
                <div className="ev-dica">{selEls.length} elementos selecionados{selEls.some((e) => e.grupo) ? " (há grupo)" : ""}. Arraste para mover todos juntos. Shift+clique soma ou tira da seleção.</div>
                <div className="ev-acoes"><button className="ds-btn ds-sm ds-sec" onClick={agrupar}>Agrupar</button><button className="ds-btn ds-sm ds-sec" onClick={desagrupar} disabled={!selEls.some((e) => e.grupo)}>Desagrupar</button><button className="ds-btn ds-sm ds-sec" onClick={duplicar}>Duplicar</button><button className="ds-btn ds-sm ds-sec" onClick={excluir}>Excluir</button></div>
                <div className="ev-t2">Organizar</div>
                <div className="ev-acoes"><button className="ds-btn ds-sm ds-sec" onClick={() => distribuir("h")} disabled={livres().length < 3}>Distribuir na horizontal</button><button className="ds-btn ds-sm ds-sec" onClick={() => distribuir("v")} disabled={livres().length < 3}>Distribuir na vertical</button><button className="ds-btn ds-sm ds-sec" onClick={() => espelhar("h")}>Espelhar na horizontal</button><button className="ds-btn ds-sm ds-sec" onClick={() => espelhar("v")}>Espelhar na vertical</button><button className="ds-btn ds-sm ds-sec" onClick={() => centralizar("h")}>Centralizar na horizontal</button><button className="ds-btn ds-sm ds-sec" onClick={() => centralizar("v")}>Centralizar na vertical</button></div>
              </>
            ) : !el ? (
              <>
                <div className="ev-g2">
                  <label>Largura (mm)<input type="number" min={5} step={0.5} value={doc.w} onChange={(e) => mutar((d) => ({ ...d, w: Math.max(5, num(e.target.value, d.w)) }), "w")} /></label>
                  <label>Comprimento total (mm)<input type="number" min={5} step={0.5} value={doc.l} onChange={(e) => mutar((d) => { const l = Math.max(5, num(e.target.value, d.l)); return { ...d, l, dobra: { ...d.dobra, pos: Math.min(d.dobra.pos, l - 1) } }; }, "l")} /></label>
                  <label>Posição<select value={doc.orientacao} onChange={(e) => mutar((d) => ({ ...d, orientacao: Number(e.target.value) === 90 ? 90 : 0 }))}><option value={0}>Em pé (dobra na horizontal)</option><option value={90}>Deitada (dobra na vertical)</option></select></label>
                  <label>Colunas no rolo<select value={doc.colunas} onChange={(e) => mutar((d) => ({ ...d, colunas: Number(e.target.value) }))}><option value={1}>1 coluna</option><option value={2}>2 colunas</option><option value={3}>3 colunas</option></select></label>
                  <label>Margem de costura (mm)<input type="number" min={0} step={0.5} value={doc.costura} onChange={(e) => mutar((d) => ({ ...d, costura: Math.max(0, num(e.target.value)) }), "cs")} /></label>
                  <label>Margem de segurança (mm)<input type="number" min={0} step={0.5} value={doc.margem} onChange={(e) => mutar((d) => ({ ...d, margem: Math.max(0, num(e.target.value)) }), "mg")} /></label>
                  <label>Resolução (dpi)<select value={doc.dpi} onChange={(e) => mutar((d) => ({ ...d, dpi: Number(e.target.value) }))}><option value={203}>203 dpi</option><option value={300}>300 dpi</option><option value={600}>600 dpi</option></select></label>
                </div>
                <label className="et-chk"><input type="checkbox" checked={doc.dobra.on} onChange={(e) => mutar((d) => ({ ...d, dobra: { ...d.dobra, on: e.target.checked } }))} /> Etiqueta dobrada ao meio</label>
                {doc.dobra.on && <label>Posição da dobra (mm)<input type="number" step={0.5} value={doc.dobra.pos} onChange={(e) => mutar((d) => ({ ...d, dobra: { ...d.dobra, pos: Math.min(d.l - 1, Math.max(1, num(e.target.value, d.dobra.pos))) } }), "dp")} /></label>}
                {doc.dobra.on && <label className="et-chk"><input type="checkbox" checked={doc.guia} onChange={(e) => mutar((d) => ({ ...d, guia: e.target.checked }))} /> Imprimir a linha de dobra</label>}
                <div className="ev-t2">Fabricante (para os campos automáticos)</div>
                <label>Razão social<input value={doc.fornecedor.razao} onChange={(e) => mutar((d) => ({ ...d, fornecedor: { ...d.fornecedor, razao: e.target.value } }), "razao")} /></label>
                <label>CNPJ (só números)<input value={doc.fornecedor.cnpj} onChange={(e) => mutar((d) => ({ ...d, fornecedor: { ...d.fornecedor, cnpj: e.target.value.replace(/\D/g, "").slice(0, 14) } }), "cnpj")} /></label>
                <div className="ev-dica">Clique num elemento da etiqueta para editar as propriedades dele. Duplo clique num texto edita direto na etiqueta.</div>
              </>
            ) : (
              <>
                {el.tipo === "texto" && (
                  <>
                    <label>Texto<textarea rows={3} value={el.texto || ""} onChange={(e) => mudaEl(el.id, { texto: e.target.value }, "t" + el.id)} /></label>
                    <label>Inserir campo automático<select value="" onChange={(e) => { if (e.target.value) mudaEl(el.id, { texto: (el.texto || "") + "{" + e.target.value + "}" }); }}><option value="">escolher...</option>{CAMPOS.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>
                    <div className="ev-g2">
                      <label>Fonte<select value={el.fonte} onChange={(e) => mudaEl(el.id, { fonte: e.target.value as Elem["fonte"] })}><option value="condensada">Condensada</option><option value="normal">Normal</option><option value="serifa">Com serifa</option></select></label>
                      <label>Tamanho (pt)<input type="number" min={2} max={60} step={0.5} value={el.tam} onChange={(e) => mudaEl(el.id, { tam: Math.min(60, Math.max(2, num(e.target.value, 7))) }, "tam" + el.id)} /></label>
                    </div>
                    <div className="ev-fmt">
                      <button className={el.neg ? "on" : ""} title="Negrito" onClick={() => mudaEl(el.id, { neg: !el.neg })}><b>N</b></button>
                      <button className={el.ital ? "on" : ""} title="Itálico" onClick={() => mudaEl(el.id, { ital: !el.ital })}><i>I</i></button>
                      <button className={el.sub ? "on" : ""} title="Sublinhado" onClick={() => mudaEl(el.id, { sub: !el.sub })}><u>S</u></button>
                      <span className="ev-sep" />
                      {(["e", "c", "d"] as const).map((a) => <button key={a} className={el.align === a ? "on" : ""} title={a === "e" ? "Esquerda" : a === "c" ? "Centro" : "Direita"} onClick={() => mudaEl(el.id, { align: a })}>{a === "e" ? "Esq" : a === "c" ? "Cen" : "Dir"}</button>)}
                    </div>
                    <div className="ev-g2">
                      <label>Alinhar na altura<select value={el.vert} onChange={(e) => mudaEl(el.id, { vert: e.target.value as Elem["vert"] })}><option value="t">Topo</option><option value="m">Meio</option><option value="b">Base</option></select></label>
                      <label>Caixa<select value={el.caixa} onChange={(e) => mudaEl(el.id, { caixa: e.target.value as Elem["caixa"] })}><option value="normal">Como veio</option><option value="alta">CAIXA ALTA</option><option value="baixa">caixa baixa</option></select></label>
                      <label>Espaço entre letras (mm)<input type="number" step={0.05} value={el.esp} onChange={(e) => mudaEl(el.id, { esp: num(e.target.value) }, "esp" + el.id)} /></label>
                      <label>Espaço entre linhas<input type="number" step={0.05} min={0.6} value={el.alt} onChange={(e) => mudaEl(el.id, { alt: Math.max(0.6, num(e.target.value, 1.1)) }, "alt" + el.id)} /></label>
                    </div>
                  </>
                )}
                {el.tipo === "logo" && (
                  <>
                    <label>Logo<select value={el.marca || "auto"} onChange={(e) => mudaEl(el.id, { marca: e.target.value })}>{marcasOpc.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}</select></label>
                    <div className="ev-fmt">{(["e", "c", "d"] as const).map((a) => <button key={a} className={el.align === a ? "on" : ""} onClick={() => mudaEl(el.id, { align: a })}>{a === "e" ? "Esq" : a === "c" ? "Cen" : "Dir"}</button>)}</div>
                    <div className="ev-dica">O logo sai em preto e branco, sem distorcer. Você pode colocar mais de um logo na mesma etiqueta. {p.admin ? <button className="ev-link" onClick={() => setLogosAberto(true)}>Abrir a biblioteca de logotipos</button> : null}</div>
                  </>
                )}
                {el.tipo === "simbolos" && (
                  <>
                    <div className="ev-g2">{GRUPOS.map((g) => <label key={g.id}>{g.nome}<select value={(el.simb || {})[g.id] || ""} onChange={(e) => mudaEl(el.id, { simb: { ...(el.simb || {}), [g.id]: e.target.value } })}>{g.opcoes.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}</select></label>)}</div>
                    <div className="ev-fmt">{(["e", "c", "d"] as const).map((a) => <button key={a} className={el.align === a ? "on" : ""} onClick={() => mudaEl(el.id, { align: a })}>{a === "e" ? "Esq" : a === "c" ? "Cen" : "Dir"}</button>)}</div>
                  </>
                )}
                {el.tipo === "simbolo" && (
                  <>
                    <label>Grupo<select value={el.sgrupo} onChange={(e) => { const g = GRUPOS.find((x) => x.id === e.target.value); mudaEl(el.id, { sgrupo: e.target.value, sopcao: g?.opcoes.find((o) => o.id)?.id || "" }); }}>{GRUPOS.filter((g) => g.id !== "secagem2").map((g) => <option key={g.id} value={g.id}>{g.nome}</option>)}</select></label>
                    <label>Símbolo<select value={el.sopcao} onChange={(e) => mudaEl(el.id, { sopcao: e.target.value })}>{(GRUPOS.find((g) => g.id === el.sgrupo)?.opcoes || []).filter((o) => o.id).map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}</select></label>
                    <div className="ev-dica">{DESCRICAO[(el.sgrupo || "") + ":" + (el.sopcao || "")] || ""}</div>
                  </>
                )}
                {el.tipo === "forma" && (
                  <>
                    <div className="ev-g2">
                      <label>Forma<select value={el.forma} onChange={(e) => mudaEl(el.id, { forma: e.target.value as Elem["forma"] })}><option value="ret">Retângulo</option><option value="elipse">Elipse</option></select></label>
                      <label>Espessura da borda (mm)<input type="number" step={0.05} min={0.05} value={el.borda} onChange={(e) => mudaEl(el.id, { borda: Math.max(0.05, num(e.target.value, 0.25)) }, "bd" + el.id)} /></label>
                    </div>
                    <label className="et-chk"><input type="checkbox" checked={!!el.cheio} onChange={(e) => mudaEl(el.id, { cheio: e.target.checked })} /> Preencher de preto</label>
                  </>
                )}
                {(el.tipo === "barras" || el.tipo === "qr") && (
                  <>
                    <label>{el.tipo === "qr" ? "Conteúdo do QR Code" : "Conteúdo do código de barras (Code 128)"}<input value={el.dado || ""} onChange={(e) => mudaEl(el.id, { dado: e.target.value }, "dd" + el.id)} /></label>
                    <label>Inserir campo automático<select value="" onChange={(e) => { if (e.target.value) mudaEl(el.id, { dado: (el.dado || "") + "{" + e.target.value + "}" }); }}><option value="">escolher...</option>{CAMPOS.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>
                    {el.tipo === "barras" && <label className="et-chk"><input type="checkbox" checked={!!el.mostra} onChange={(e) => mudaEl(el.id, { mostra: e.target.checked })} /> Mostrar o número embaixo</label>}
                    <div className="ev-dica">Sai nítido em preto e branco, com o mesmo desenho na prévia e na impressão. Sem dado (campo vazio), a etiqueta não imprime.</div>
                  </>
                )}
                {el.tipo === "linha" && <label>Espessura (mm)<input type="number" step={0.05} min={0.05} value={el.h} onChange={(e) => mudaEl(el.id, { h: Math.max(0.05, num(e.target.value, 0.25)) }, "esp" + el.id)} /></label>}
                <div className="ev-t2">Posição e tamanho</div>
                <div className="ev-g2">
                  <label>X (mm)<input type="number" step={0.1} value={el.x} onChange={(e) => mudaEl(el.id, { x: num(e.target.value) }, "x" + el.id)} /></label>
                  <label>Y (mm)<input type="number" step={0.1} value={el.y} onChange={(e) => mudaEl(el.id, { y: num(e.target.value) }, "y" + el.id)} /></label>
                  <label>Largura (mm)<input type="number" step={0.1} min={0.2} value={el.w} onChange={(e) => mudaEl(el.id, { w: Math.max(0.2, num(e.target.value, 1)) }, "w" + el.id)} /></label>
                  {el.tipo !== "linha" && <label>Altura (mm)<input type="number" step={0.1} min={0.2} value={el.h} onChange={(e) => mudaEl(el.id, { h: Math.max(0.2, num(e.target.value, 1)) }, "h" + el.id)} /></label>}
                  <label>Rotação (graus)<input type="number" step={1} value={el.rot} onChange={(e) => mudaEl(el.id, { rot: num(e.target.value) }, "r" + el.id)} /></label>
                </div>
                <div className="ev-acoes"><button className="ds-btn ds-sm ds-sec" onClick={() => espelhar("h")}>Espelhar H</button><button className="ds-btn ds-sm ds-sec" onClick={() => espelhar("v")}>Espelhar V</button><button className="ds-btn ds-sm ds-sec" onClick={duplicar}>Duplicar</button><button className="ds-btn ds-sm ds-sec" onClick={() => mudaEl(el.id, { trava: !el.trava })}>{el.trava ? "Desbloquear" : "Bloquear"}</button><button className="ds-btn ds-sm ds-sec" onClick={excluir} disabled={!!el.trava}>Excluir</button></div>
              </>
            )}
          </div>
        </div>
      </div>
      {logosAberto && <BibliotecaLogos marcas={p.marcas} recarregar={p.recarregarMarcas} onFechar={() => setLogosAberto(false)} dpi={doc.dpi} />}
      {modelosAberto && <GerenciadorModelos modelos={p.modelos} modeloAtual={modelo.id} marcas={p.marcas} logoDe={p.logoDe} marcaNome={p.marcaNome} exemplo={dados} recarregar={p.recarregar} abrir={(id) => { setModelosAberto(false); void trocarModelo(id); }} onFechar={() => setModelosAberto(false)} />}
      <div className="ds-df ev-df">
        <span className="ev-st">{sujo ? <b className="ev-sujo">Alterações não salvas</b> : "Tudo salvo"}</span>
        <button className="ds-btn ds-sec" onClick={fechar}>Fechar</button>
        <button className="ds-btn ds-sec" onClick={() => p.onTeste(docRef.current, dados)}>Imprimir teste</button>
        {p.admin && <button className="ds-btn ds-sec" onClick={() => salvar(true)}>Salvar como novo modelo</button>}
        {p.admin && <button className="ds-btn ds-pri" disabled={!sujo} onClick={() => salvar(false)}>Salvar alterações</button>}
      </div>
    </div>
  );
}
