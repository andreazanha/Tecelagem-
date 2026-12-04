// ENCAIXAR A FOTO NO QUADRADO do catálogo: o Master amplia e arrasta até preencher, sem sobras.
// Só as cópias de exibição (media e mini) são recortadas, sempre a partir do ORIGINAL, que não muda.
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { dialog } from "../ds/dialog";
import { reduzirImagem, medidas, recortarQuadrado } from "../imagem";

export async function sobeFoto(f: File): Promise<string> {
  const r = await api.lojaImagemUpload(f);
  if (!r.ok || !r.url) throw new Error(r.error || "Não consegui enviar a foto.");
  return r.url;
}

// Cópias da foto INTEIRA (foto já pequena usa a própria original).
export async function copiasInteiras(arquivo: File): Promise<{ media: string; mini: string }> {
  const { w, h } = await medidas(arquivo), lado = Math.max(w, h);
  const media = lado > 1800 || arquivo.size > 900 * 1024 ? await sobeFoto(await reduzirImagem(arquivo, 1800, 0.92)) : "";
  const mini = lado > 800 || arquivo.size > 300 * 1024 ? await sobeFoto(await reduzirImagem(arquivo, 800, 0.9)) : "";
  return { media, mini };
}

const MAX = 4;
type Foto = { arquivo: File; img: ImageBitmap; ver: string };
type Ajuste = { z: number; x: number; y: number }; // ampliação (1 = preenche) e centro do quadrado (fração da foto)

function prende(a: Ajuste, w: number, h: number): Ajuste {
  const z = Math.min(MAX, Math.max(1, a.z)), s = Math.min(w, h) / z;
  const meio = (v: number, total: number) => Math.min(1 - s / total / 2, Math.max(s / total / 2, v));
  return { z, x: meio(a.x, w), y: meio(a.y, h) };
}

export default function EncaixeFoto({ url, enq, onAplicar, onFechar }: { url: string; enq: string; onAplicar: (v: { media: string; mini: string; enq: string }) => void; onFechar: () => void }) {
  const [foto, setFoto] = useState<Foto | null>(null);
  const [erro, setErro] = useState("");
  const [busy, setBusy] = useState(false);
  const [aj, setAj] = useState<Ajuste>(() => { const [z, x, y] = enq.split(",").map(Number); return z >= 1 ? { z, x, y } : { z: 1, x: 0.5, y: 0.5 }; });
  const lado = Math.max(220, Math.min(420, window.innerWidth - 64, window.innerHeight - 260));
  const pega = useRef<{ px: number; py: number } | null>(null);

  useEffect(() => {
    let vivo = true, ver = "";
    (async () => {
      const r = await fetch(url);
      if (!r.ok) throw new Error();
      const b = await r.blob();
      const arquivo = new File([b], "original", { type: b.type });
      const img = await createImageBitmap(arquivo);
      if (!vivo) return;
      ver = URL.createObjectURL(b);
      setFoto({ arquivo, img, ver }); setAj((a) => prende(a, img.width, img.height));
    })().catch(() => { if (vivo) setErro("Não consegui abrir o arquivo desta foto. Use \"Substituir\" para enviar o arquivo e depois encaixe."); });
    return () => { vivo = false; if (ver) URL.revokeObjectURL(ver); };
  }, [url]);

  const w = foto?.img.width || 1, h = foto?.img.height || 1;
  const escala = (lado / Math.min(w, h)) * aj.z;
  const corte = Math.min(w, h) / aj.z; // lado do quadrado em pixels da própria foto
  const muda = (m: Partial<Ajuste>) => setAj((a) => prende({ ...a, ...m }, w, h));

  async function aplicar() {
    if (!foto) return;
    setBusy(true);
    try {
      const sx = aj.x * w - corte / 2, sy = aj.y * h - corte / 2;
      const media = await sobeFoto(await recortarQuadrado(foto.img, sx, sy, corte, 1800, 0.92));
      const mini = await sobeFoto(await recortarQuadrado(foto.img, sx, sy, corte, 800, 0.9));
      const n = (v: number) => String(Math.round(v * 10000) / 10000);
      onAplicar({ media, mini, enq: [aj.z, aj.x, aj.y].map(n).join(",") });
    } catch (e) { dialog.erro("Não consegui encaixar a foto.", (e as Error).message); setBusy(false); }
  }
  async function inteira() {
    if (!foto) return;
    setBusy(true);
    try { onAplicar({ ...(await copiasInteiras(foto.arquivo)), enq: "" }); }
    catch (e) { dialog.erro("Não consegui voltar a foto inteira.", (e as Error).message); setBusy(false); }
  }

  return (
    <div className="ds-dlg-bg">
      <div className="ds-enc" role="dialog" aria-modal="true">
        <div className="ds-win-t"><span className="ds-tt">Encaixar no quadrado do catálogo</span><span className="ds-mw"><button type="button" className="ds-wc ds-cl" title="Fechar" disabled={busy} onClick={onFechar}>✕</button></span></div>
        <div className="ds-enc-corpo">
          <div className="ds-enc-q" style={{ width: lado, height: lado }}
            onPointerDown={(e) => { if (!foto || busy) return; e.currentTarget.setPointerCapture(e.pointerId); pega.current = { px: e.clientX, py: e.clientY }; }}
            onPointerMove={(e) => { const p = pega.current; if (!p) return; const dx = e.clientX - p.px, dy = e.clientY - p.py; pega.current = { px: e.clientX, py: e.clientY }; setAj((a) => prende({ z: a.z, x: a.x - dx / (w * escala), y: a.y - dy / (h * escala) }, w, h)); }}
            onPointerUp={() => { pega.current = null; }} onPointerCancel={() => { pega.current = null; }}
            onWheel={(e) => muda({ z: aj.z * (e.deltaY < 0 ? 1.06 : 1 / 1.06) })}>
            {foto ? <img src={foto.ver} alt="" draggable={false} style={{ width: w * escala, height: h * escala, left: lado / 2 - aj.x * w * escala, top: lado / 2 - aj.y * h * escala }} /> : <span>{erro || "Abrindo a foto…"}</span>}
          </div>
          <label className="ds-enc-zoom">Ampliar<input type="range" min={1} max={MAX} step={0.01} value={aj.z} disabled={!foto || busy} onChange={(e) => muda({ z: Number(e.target.value) })} /><b>{Math.round(aj.z * 100)}%</b></label>
          {foto && corte < 800
            ? <p className="ds-enc-nota alerta">Com essa ampliação a foto perde nitidez. Amplie menos ou envie o arquivo original da câmera.</p>
            : <p className="ds-enc-nota">Arraste a foto para posicionar. O arquivo original continua guardado inteiro e aparece no zoom.</p>}
        </div>
        <div className="ds-win-foot">
          {enq && <button type="button" className="ds-btn ds-sm ds-sec" disabled={!foto || busy} onClick={inteira}>Mostrar foto inteira</button>}
          <span className="ds-sp" />
          <button type="button" className="ds-btn ds-sm ds-sec" disabled={busy} onClick={onFechar}>Cancelar</button>
          <button type="button" className="ds-btn ds-sm ds-pri" disabled={!foto || busy} onClick={aplicar}>{busy ? "Preparando…" : "Aplicar"}</button>
        </div>
      </div>
    </div>
  );
}
