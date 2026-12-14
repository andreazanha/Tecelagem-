// GALERIA DO PRODUTO (aba "Fotos e vídeos"): várias fotos e vídeos, gerais ou ligados a uma cor, com ordem,
// capa, ocultar, substituir e prévia. Nada muda no catálogo antes de "Publicar galeria". Não mexe em código,
// preço nem estoque. As bolinhas de cor (amostras) continuam no quadro "Amostras de cor".
import { escrita } from "../../../src/escrita";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type GaleriaProduto, type Midia, type LojaImagemProduto } from "../api";
import { dialog } from "../ds/dialog";
import { FotosModelo, nomeAnuncio } from "./ModeloCampos";
import { medidas } from "../imagem";
import EncaixeFoto, { sobeFoto, copiasInteiras } from "./EncaixeFoto";

type Item = Midia & { k: string };
let seq = 0;
const comChave = (m: Midia): Item => ({ ...m, k: "m" + ++seq });
const semChave = (l: Item[]) => l.map(({ k: _k, ...m }) => m);

// A foto ORIGINAL é guardada exatamente como veio (url). As outras duas são cópias para exibir:
// "media" (tela do produto, até 1800 px) e "mini" (vitrine e miniaturas, até 800 px). Foto já pequena usa a própria original.
const PEQUENA = 1600; // abaixo disso o zoom mostra pouco detalhe: avisa
async function versoes(arquivo: File): Promise<{ url: string; media: string; mini: string; aviso: string }> {
  if (!/^image\/(jpeg|png|webp|gif)$/.test(arquivo.type)) throw new Error(`"${arquivo.name}" não é uma foto JPG, PNG ou WebP.`);
  if (arquivo.size > 60 * 1024 * 1024) throw new Error(`"${arquivo.name}" passa de 60 MB.`);
  const url = await sobeFoto(arquivo);
  if (arquivo.type === "image/gif") return { url, media: "", mini: "", aviso: "" };
  const { w, h } = await medidas(arquivo), lado = Math.max(w, h);
  return { url, ...(await copiasInteiras(arquivo)), aviso: lado < PEQUENA ? `${arquivo.name}: ${w} × ${h}` : "" };
}

export default function GaleriaModelo({ prods, recarregar, onSujo, acoes }: { prods: LojaImagemProduto[]; recarregar: () => void; onSujo?: (sujo: boolean) => void; acoes?: { current: { publicar: () => Promise<boolean> } | null } }) {
  const [pid, setPid] = useState("");
  const atual = prods.find((p) => p.id === pid) || prods[0];
  const id = atual?.id || "";
  const [g, setG] = useState<GaleriaProduto | null>(null);
  const [itens, setItens] = useState<Item[]>([]);
  const [original, setOriginal] = useState("");
  const [cor, setCor] = useState("");
  const [erro, setErro] = useState("");
  const [busy, setBusy] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const [ver, setVer] = useState(0);
  const [sobre, setSobre] = useState(false);
  const [amostras, setAmostras] = useState(false);
  const [encaixe, setEncaixe] = useState("");
  const arrasta = useRef<string>("");
  const enviar = useRef<HTMLInputElement>(null);
  const video = useRef<HTMLInputElement>(null);
  const troca = useRef<HTMLInputElement>(null);
  const alvo = useRef<string>("");

  const carregar = useCallback(() => {
    if (!id) return;
    setG(null); setErro("");
    api.midiaLer(id).then((r) => {
      if (!r.itens) { setErro(r.msg || r.error || "Não consegui carregar a galeria."); return; }
      const l = r.itens.map(comChave); setG(r); setItens(l); setOriginal(JSON.stringify(semChave(l))); setCor(""); setVer(0); setLink(null);
    }).catch((e) => setErro((e as Error).message));
  }, [id]);
  useEffect(carregar, [carregar]);

  const sujo = !!g && JSON.stringify(semChave(itens)) !== original;
  useEffect(() => { onSujo?.(sujo); }, [sujo]);
  useEffect(() => () => onSujo?.(false), []);
  useEffect(() => { if (!sujo) return; const f = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; }; window.addEventListener("beforeunload", f); return () => window.removeEventListener("beforeunload", f); }, [sujo]);

  if (!atual) return <div className="gc-vazio">Este modelo ainda não está no catálogo; as fotos ficam disponíveis depois que ele aparece.</div>;

  const cores = g?.cores || [];
  const foraDoCadastro = [...new Set(itens.map((i) => i.cor).filter((c) => c && !cores.some((x) => x.id === c)))];
  const nomeCor = (c: string) => (!c ? "Fotos gerais" : escrita(cores.find((x) => x.id === c)?.nome) || c + " (fora do cadastro)");
  const doGrupo = itens.filter((i) => i.cor === cor);
  const visiveis = doGrupo.filter((i) => !i.oculta);
  const principal = visiveis.find((i) => i.tipo === "foto")?.k;
  const gerais = itens.filter((i) => !i.cor && !i.oculta);
  const previa = visiveis.length ? visiveis : gerais;
  const ilustrativa = !!cor && !visiveis.some((i) => i.tipo === "foto");
  const foco = previa[Math.min(ver, previa.length - 1)];
  const semCapa = !gerais.some((i) => i.tipo === "foto") && itens.length > 0;

  const muda = (k: string, m: Partial<Item>) => setItens((l) => l.map((i) => (i.k === k ? { ...i, ...m } : i)));
  // Move "k" para antes/depois de "destino" (a ordem salva é a ordem da lista).
  const mover = (k: string, destino: string) => setItens((l) => {
    const de = l.findIndex((i) => i.k === k), para = l.findIndex((i) => i.k === destino);
    if (de < 0 || para < 0 || de === para) return l;
    const n = l.slice(); const [x] = n.splice(de, 1); n.splice(para, 0, x); return n;
  });
  const primeiro = (k: string) => { const p = doGrupo[0]; if (p && p.k !== k) mover(k, p.k); setVer(0); };
  const conta = (t: "foto" | "video") => itens.filter((i) => i.tipo === t).length;

  async function enviarFotos(lista: File[]) {
    if (!lista.length || !g) return;
    const cabem = g.max.fotos - conta("foto");
    if (cabem <= 0) { dialog.erro("Limite de fotos", `São no máximo ${g.max.fotos} fotos por produto.`); return; }
    const falhas: string[] = [], pequenas: string[] = [];
    const usar = lista.slice(0, cabem), destino = cor;
    for (let n = 0; n < usar.length; n++) {
      setBusy(`Enviando foto ${n + 1} de ${usar.length}…`);
      try { const { aviso, ...v } = await versoes(usar[n]); if (aviso) pequenas.push(aviso); setItens((l) => [...l, comChave({ cor: destino, tipo: "foto", oculta: false, ...v })]); }
      catch (e) { falhas.push((e as Error).message); }
    }
    setBusy("");
    if (lista.length > cabem) falhas.push(`${lista.length - cabem} foto(s) ficaram de fora: o limite é ${g.max.fotos}.`);
    if (falhas.length) dialog.erro("Algumas fotos não foram enviadas", falhas.join("\n"));
    else if (pequenas.length) avisarPequenas(pequenas);
  }
  const avisarPequenas = (l: string[]) => dialog.avisar("Foto pequena para zoom", `A foto foi guardada como veio, mas tem pouca resolução, então o zoom mostra pouco detalhe do tricô. Se tiver o arquivo original da câmera, use "Substituir".\n${l.join("\n")}`);
  function podeVideo() {
    if (g && conta("video") >= g.max.videos) { dialog.erro("Limite de vídeos", `São no máximo ${g.max.videos} vídeos por produto.`); return false; }
    return true;
  }
  async function enviarVideo(f: File) {
    if (!podeVideo()) return;
    setBusy("Enviando o vídeo…"); const destino = cor;
    try { const r = await api.lojaVideoUpload(f); if (!r.ok || !r.url) throw new Error(r.error || "Não consegui enviar o vídeo."); setItens((l) => [...l, comChave({ cor: destino, tipo: "video", url: r.url, media: "", mini: "", oculta: false })]); }
    catch (e) { dialog.erro("Não consegui enviar o vídeo.", (e as Error).message); }
    finally { setBusy(""); }
  }
  function colarLink() {
    const u = (link || "").trim();
    if (!/^https:\/\/\S+$/i.test(u)) { dialog.erro("Link inválido", "Cole o endereço completo do vídeo, começando com https://"); return; }
    if (!podeVideo()) return;
    setItens((l) => [...l, comChave({ cor, tipo: "video", url: u, media: "", mini: "", oculta: false })]); setLink(null);
  }
  async function substituir(f: File) {
    const k = alvo.current, item = itens.find((i) => i.k === k);
    if (!item) return;
    setBusy("Enviando…");
    try {
      if (item.tipo === "video") { const r = await api.lojaVideoUpload(f); if (!r.ok || !r.url) throw new Error(r.error || ""); muda(k, { url: r.url }); }
      else { const { aviso, ...v } = await versoes(f); muda(k, { ...v, enq: "" }); if (aviso) avisarPequenas([aviso]); }
    } catch (e) { dialog.erro("Não consegui substituir.", (e as Error).message); }
    finally { setBusy(""); }
  }
  async function excluir(k: string) {
    if (!(await dialog.confirmar({ titulo: "Excluir da galeria?", texto: "Só vale depois de publicar a galeria.", okLabel: "Excluir", perigo: true }))) return;
    setItens((l) => l.filter((i) => i.k !== k)); setVer(0);
  }
  async function publicar(lista: Item[]): Promise<boolean> {
    setBusy("Publicando…");
    try { const r = await api.midiaPublicar(id, semChave(lista)); if (!r.ok) throw new Error(r.msg || r.error || ""); carregar(); recarregar(); dialog.sucesso(lista.length ? "Galeria publicada" : "Voltou ao automático", "Já vale no catálogo."); return true; }
    catch (e) { dialog.erro("Não consegui publicar.", (e as Error).message); return false; }
    finally { setBusy(""); }
  }
  if (acoes) acoes.current = { publicar: () => publicar(itens) }; // a ficha pede para publicar só quando o usuário escolhe "Publicar" ao trocar de modelo
  async function automatico() {
    if (await dialog.confirmar({ titulo: "Voltar ao automático?", texto: "A galeria publicada deste produto é apagada e ele volta a mostrar a foto e o vídeo de antes. As amostras de cor não mudam.", okLabel: "Voltar", perigo: true })) publicar([]);
  }
  async function trocarProduto(novo: string) {
    if (sujo && !(await dialog.confirmar({ titulo: "Descartar o que não foi publicado?", texto: "As mudanças desta galeria serão perdidas.", okLabel: "Descartar", perigo: true }))) return;
    setPid(novo);
  }

  const linhaCor = (c: string, amostra?: string, hex?: string) => {
    const l = itens.filter((i) => i.cor === c);
    const f = l.filter((i) => i.tipo === "foto").length, v = l.length - f;
    return (
      <button key={c || "geral"} type="button" className={"ds-gal-cor" + (cor === c ? " on" : "")} onClick={() => { setCor(c); setVer(0); setLink(null); }}>
        <i style={c ? { backgroundColor: hex || undefined, backgroundImage: amostra ? `url("${amostra}")` : undefined } : { visibility: "hidden" }} />
        <span><b>{nomeCor(c)}</b><small className={c && !f ? "falta" : ""}>{c && !l.length ? "Sem foto · usa as gerais" : `${f} foto${f === 1 ? "" : "s"}${v ? ` · ${v} vídeo${v === 1 ? "" : "s"}` : ""}`}</small></span>
      </button>
    );
  };

  return (
    <div>
      {prods.length > 1 && (
        <div className="ds-gal-prods"><span>Este modelo tem {prods.length} anúncios na loja, cada um com as próprias cores e fotos:</span>{prods.map((p) => <button key={p.id} type="button" className={"ds-btn ds-sm " + (p.id === id ? "ds-pri" : "ds-sec")} onClick={() => trocarProduto(p.id)}>{nomeAnuncio(p)}</button>)}</div>
      )}
      {erro ? <div className="gc-vazio">{erro}</div> : !g ? <div className="gc-vazio">Carregando…</div> : (
        <div className="ds-gal">
          <div className="ds-gal-cores">
            {linhaCor("")}
            {cores.map((c) => linhaCor(c.id, c.amostra, c.hex))}
            {foraDoCadastro.map((c) => linhaCor(c))}
          </div>
          <div className="ds-gal-meio">
            <div className="ds-gal-barra">
              <b>{cor ? "Cor " + nomeCor(cor) : "Fotos gerais"}</b>
              <span className="sp" />
              <button type="button" className="ds-btn ds-sm ds-sec" disabled={!!busy} onClick={() => setLink(link === null ? "" : null)}>Colar link de vídeo</button>
              <button type="button" className="ds-btn ds-sm ds-sec" disabled={!!busy} onClick={() => video.current?.click()}>Enviar vídeo</button>
              <button type="button" className="ds-btn ds-sm ds-pri" disabled={!!busy} onClick={() => enviar.current?.click()}>Enviar fotos</button>
            </div>
            {link !== null && (
              <div className="ds-gal-link"><input autoFocus value={link} onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") colarLink(); }} placeholder="https://… .mp4" /><button type="button" className="ds-btn ds-sm ds-pri" onClick={colarLink}>Adicionar</button></div>
            )}
            {!g.publicada && itens.length > 0 && <div className="gc-rule">Este produto ainda mostra a foto e o vídeo de antes. Eles já estão abaixo: organize, envie mais e publique.</div>}
            {semCapa && <div className="gc-rule">Deixe ao menos uma <b>foto geral</b> visível: ela é a capa do produto. Sem ela, a capa continua sendo a de antes.</div>}
            <div className="ds-gal-grade">
              {doGrupo.map((i, n) => (
                <div key={i.k} className={"ds-gal-item" + (i.k === principal ? " principal" : "") + (i.oculta ? " oculta" : "")} draggable
                  onDragStart={(e) => { arrasta.current = i.k; e.dataTransfer.effectAllowed = "move"; }} onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => { e.preventDefault(); e.stopPropagation(); if (arrasta.current) mover(arrasta.current, i.k); arrasta.current = ""; }}>
                  <div className="ds-gal-img">
                    {i.tipo === "video" ? <video src={i.url} preload="metadata" controls /> : <img src={i.mini || i.media || i.url} alt="" loading="lazy" draggable={false} />}
                    <span className="ds-gal-tag">{i.oculta ? "Oculta" : i.k === principal ? (cor ? "Principal" : "Capa") : i.tipo === "video" ? "Vídeo" : ""}</span>
                    <span className="ds-gal-ordem">
                      <button type="button" title="Mover para antes" disabled={n === 0} onClick={() => mover(i.k, doGrupo[n - 1].k)}>‹</button><b>{n + 1}</b><button type="button" title="Mover para depois" disabled={n === doGrupo.length - 1} onClick={() => mover(i.k, doGrupo[n + 1].k)}>›</button>
                    </span>
                  </div>
                  <select value={i.cor} onChange={(e) => muda(i.k, { cor: e.target.value })} title="Em qual cor aparece">
                    <option value="">Geral</option>{cores.map((c) => <option key={c.id} value={c.id}>Cor: {escrita(c.nome)}</option>)}{foraDoCadastro.map((c) => <option key={c} value={c}>{nomeCor(c)}</option>)}
                  </select>
                  {i.tipo === "foto" && <button type="button" className="ds-gal-enc" disabled={!!busy} onClick={() => setEncaixe(i.k)}>{i.enq ? "Ajustar encaixe" : "Encaixar no quadrado"}</button>}
                  <div className="ds-gal-acoes">
                    {i.tipo === "foto" ? <button type="button" disabled={i.k === principal || i.oculta} onClick={() => primeiro(i.k)}>{i.k === principal ? "É a principal" : "Tornar principal"}</button> : <button type="button" onClick={() => window.open(i.url, "_blank")}>Abrir</button>}
                    <button type="button" onClick={() => muda(i.k, { oculta: !i.oculta })}>{i.oculta ? "Mostrar" : "Ocultar"}</button>
                    <button type="button" disabled={!!busy} onClick={() => { alvo.current = i.k; if (troca.current) { troca.current.accept = i.tipo === "video" ? "video/mp4" : "image/jpeg,image/png,image/webp"; troca.current.click(); } }}>Substituir</button>
                    <button type="button" className="x" onClick={() => excluir(i.k)}>Excluir</button>
                  </div>
                </div>
              ))}
            </div>
            <div className={"ds-gal-solta" + (sobre ? " on" : "")} onClick={() => !busy && enviar.current?.click()}
              onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setSobre(true); } }} onDragLeave={() => setSobre(false)}
              onDrop={(e) => { setSobre(false); if (!e.dataTransfer.files.length) return; e.preventDefault(); if (!busy) enviarFotos([...e.dataTransfer.files]); }}>
              {busy || "Solte várias fotos aqui ou clique para escolher. Envie o arquivo original da câmera: ele é guardado inteiro, e o sistema cria sozinho as cópias leves."}
            </div>
            <input ref={enviar} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => { const l = [...(e.target.files || [])]; e.target.value = ""; enviarFotos(l); }} />
            <input ref={video} type="file" accept="video/mp4" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) enviarVideo(f); }} />
            <input ref={troca} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) substituir(f); }} />
          </div>
          <div className="ds-gal-previa">
            <h4>Como o cliente vê</h4>
            <div className="ds-gal-fone">
              <div className="ds-gal-grande">{!foco ? <span>Sem foto</span> : foco.tipo === "video" ? <video src={foco.url} controls preload="metadata" /> : <img src={foco.media || foco.url} alt="" />}</div>
              <p>{escrita(g.nome)}{cor ? " · " + nomeCor(cor) : ""}</p>
              {ilustrativa && <p className="ilus">Imagem ilustrativa</p>}
              <div className="ds-gal-minis">{previa.map((i, n) => <button key={i.k} type="button" className={foco?.k === i.k ? "on" : ""} onClick={() => setVer(n)}>{i.tipo === "video" ? <span>▶</span> : <img src={i.mini || i.url} alt="" />}</button>)}</div>
            </div>
          </div>
          <div className="ds-gal-pe">
            <span>{sujo && <b>Há mudanças não publicadas. </b>}{conta("foto")} de {g.max.fotos} fotos · {conta("video")} de {g.max.videos} vídeos</span>
            <span className="sp" />
            {g.publicada && <button type="button" className="ds-btn ds-sm ds-sec" disabled={!!busy} onClick={automatico}>Voltar ao automático</button>}
            <button type="button" className="ds-btn ds-sm ds-sec" disabled={!sujo || !!busy} onClick={carregar}>Descartar</button>
            <button type="button" className="ds-btn ds-sm ds-pri" disabled={!!busy || (!sujo && g.publicada) || !itens.length} onClick={() => publicar(itens)}>Publicar galeria</button>
          </div>
        </div>
      )}
      {itens.filter((i) => i.k === encaixe).map((i) => <EncaixeFoto key={i.k} url={i.url} enq={i.enq || ""} onFechar={() => setEncaixe("")} onAplicar={(v) => { muda(i.k, v); setEncaixe(""); }} />)}
      <div className="ds-gal-amostras">
        <button type="button" className="ds-btn ds-sm ds-sec" onClick={() => setAmostras(!amostras)}>{amostras ? "Esconder amostras de cor" : "Amostras de cor (bolinhas)"}</button>
        {amostras && <FotosModelo prods={prods} recarregar={recarregar} />}
      </div>
    </div>
  );
}
