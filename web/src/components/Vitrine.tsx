// Peças compartilhadas da vitrine do catálogo novo (página inicial, páginas de categoria e banners).
import { escrita } from "../../../src/escrita";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type VitrineDados, type Vitrine, type Destino } from "../api";
import { dialog } from "../ds/dialog";
import { reduzirImagem } from "../imagem";

export type Produto = VitrineDados["produtos"][number];

// Carrega a vitrine, guarda o que foi mexido e salva tudo de uma vez.
export function useVitrine(onSujo?: (s: boolean) => void) {
  const [dados, setDados] = useState<VitrineDados | null>(null);
  const [v, setV] = useState<Vitrine | null>(null);
  const [original, setOriginal] = useState("");
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);
  const carregar = useCallback(() => {
    api.vitrineLer().then((r) => { if (!r.vitrine) { setErro(r.msg || r.error || "Não consegui carregar."); return; } setDados(r); setV(r.vitrine); setOriginal(JSON.stringify(r.vitrine)); setErro(""); }).catch((e) => setErro((e as Error).message));
  }, []);
  useEffect(carregar, [carregar]);
  const sujo = !!v && JSON.stringify(v) !== original;
  useEffect(() => { onSujo?.(sujo); }, [sujo]);
  useEffect(() => () => onSujo?.(false), []);
  useEffect(() => { if (!sujo) return; const f = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; }; window.addEventListener("beforeunload", f); return () => window.removeEventListener("beforeunload", f); }, [sujo]);
  async function salvar() {
    if (!v) return;
    setSalvando(true);
    try { const r = await api.vitrineSalvar(v); if (!r.ok || !r.vitrine) throw new Error(r.msg || r.error || ""); setV(r.vitrine); setOriginal(JSON.stringify(r.vitrine)); dialog.sucesso("Salvo", "Vale para o catálogo novo; a loja atual não muda."); }
    catch (e) { dialog.erro("Não consegui salvar.", (e as Error).message); }
    finally { setSalvando(false); }
  }
  const descartar = () => { if (original) setV(JSON.parse(original)); };
  return { dados, v, setV, erro, sujo, salvando, salvar, descartar };
}

export function RodapeVitrine({ x }: { x: ReturnType<typeof useVitrine> }) {
  return (
    <div className="gc-wf">
      <span>{x.sujo ? <b style={{ color: "var(--ds-orange-ink)" }}>Há mudanças não salvas. </b> : null}Vale para o catálogo novo; a loja atual não muda.</span><span className="sp" />
      <button type="button" className="ds-btn ds-sm ds-sec" disabled={!x.sujo || x.salvando} onClick={x.descartar}>Descartar</button>
      <button type="button" className="ds-btn ds-sm ds-pri" disabled={!x.sujo || x.salvando} onClick={x.salvar}>{x.salvando ? "Salvando…" : "Salvar"}</button>
    </div>
  );
}

export function Chave({ ligada, onMudar, rotulo }: { ligada: boolean; onMudar: (v: boolean) => void; rotulo: string }) {
  return <button type="button" role="switch" aria-checked={ligada} aria-label={rotulo} title={ligada ? "Ligada" : "Desligada"} className={"ds-vt-sw" + (ligada ? " on" : "")} onClick={(e) => { e.stopPropagation(); onMudar(!ligada); }} />;
}

export function mover<T>(l: T[], de: number, para: number): T[] {
  if (de === para || de < 0 || para < 0 || de >= l.length || para >= l.length) return l;
  const n = l.slice(); const [x] = n.splice(de, 1); n.splice(para, 0, x); return n;
}

// Espaço de uma imagem (banner): envia, mostra inteira e remove.
export function ImagemSlot({ url, rotulo, dica, lado, onMudar, classe }: { url: string; rotulo: string; dica: string; lado: number; onMudar: (u: string) => void; classe?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  async function enviar(f: File) {
    setBusy(true);
    try { const r = await api.bannerUpload(await reduzirImagem(f, lado)); if (!r.ok || !r.url) throw new Error(r.error || ""); onMudar(r.url); }
    catch (e) { dialog.erro("Não consegui enviar a imagem.", (e as Error).message); }
    finally { setBusy(false); }
  }
  return (
    <div className={"ds-vt-img " + (classe || "")}>
      <label>{rotulo}</label>
      <div className="q" onClick={() => !busy && ref.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f && !busy) enviar(f); }}>
        {busy ? "Enviando…" : url ? <img src={url} alt="" /> : dica}
      </div>
      {url && <div className="ac"><button type="button" className="ds-btn ds-sm ds-sec" onClick={() => ref.current?.click()}>Trocar</button><button type="button" className="ds-btn ds-sm ds-ghost" onClick={() => onMudar("")}>Remover</button></div>}
      <input ref={ref} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) enviar(f); }} />
    </div>
  );
}

// Lista ordenável de produtos (arrastar ou setas), com opção de acrescentar e tirar.
export function ListaProdutos({ escolhidos, produtos, onMudar, podeTirar, adicionar, vazio }: { escolhidos: string[]; produtos: Produto[]; onMudar: (l: string[]) => void; podeTirar?: (id: string) => boolean; adicionar?: (id: string) => void; vazio: string }) {
  const [q, setQ] = useState("");
  const arrasta = useRef(-1);
  const por = new Map(produtos.map((p) => [p.id, p]));
  const busca = q.trim().toLowerCase();
  const achados = adicionar && busca ? produtos.filter((p) => !escolhidos.includes(p.id) && (p.nome.toLowerCase().includes(busca) || p.id.toLowerCase().includes(busca))).slice(0, 8) : [];
  return (
    <div className="ds-vt-prods">
      {adicionar && (
        <div className="bus">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Acrescentar produto: digite o nome ou o código" />
          {busca && <div className="res">{achados.length === 0 ? <span>Nenhum produto público encontrado.</span> : achados.map((p) => <button key={p.id} type="button" onClick={() => { adicionar(p.id); setQ(""); }}>{p.foto ? <img src={p.foto} alt="" loading="lazy" /> : <i />}<b>{escrita(p.nome)}</b><small>{p.id}</small></button>)}</div>}
        </div>
      )}
      {escolhidos.length === 0 && <div className="nada">{vazio}</div>}
      {escolhidos.map((id, i) => { const p = por.get(id); return (
        <div key={id} className="lin" draggable onDragStart={() => { arrasta.current = i; }} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); onMudar(mover(escolhidos, arrasta.current, i)); arrasta.current = -1; }}>
          <span className="n">{i + 1}</span>{p?.foto ? <img src={p.foto} alt="" loading="lazy" draggable={false} /> : <i />}
          <span className="nm"><b>{escrita(p?.nome) || id}</b><small>{p ? id : "não aparece no catálogo agora"}</small></span>
          <button type="button" title="Subir" disabled={i === 0} onClick={() => onMudar(mover(escolhidos, i, i - 1))}>▲</button>
          <button type="button" title="Descer" disabled={i === escolhidos.length - 1} onClick={() => onMudar(mover(escolhidos, i, i + 1))}>▼</button>
          {(!podeTirar || podeTirar(id)) ? <button type="button" title="Tirar da lista" onClick={() => onMudar(escolhidos.filter((x) => x !== id))}>✕</button> : <span className="fx" />}
        </div>); })}
    </div>
  );
}

// "Ao tocar no banner": nada, produto, categoria ou endereço.
export function EscolherDestino({ destino, onMudar, produtos, categorias }: { destino: Destino; onMudar: (d: Destino) => void; produtos: Produto[]; categorias: { key: string; nome: string }[] }) {
  return (
    <div className="ds-vt-dest">
      <select value={destino.tipo} onChange={(e) => onMudar({ tipo: e.target.value as Destino["tipo"], valor: "" })}>
        <option value="nenhum">Não faz nada</option><option value="produto">Abre um produto</option><option value="categoria">Abre uma categoria</option><option value="link">Abre um endereço</option>
      </select>
      {destino.tipo === "produto" && <select value={destino.valor} onChange={(e) => onMudar({ ...destino, valor: e.target.value })}><option value="">Escolha o produto</option>{produtos.map((p) => <option key={p.id} value={p.id}>{escrita(p.nome)} · {p.id}</option>)}</select>}
      {destino.tipo === "categoria" && <select value={destino.valor} onChange={(e) => onMudar({ ...destino, valor: e.target.value })}><option value="">Escolha a categoria</option>{categorias.map((c) => <option key={c.key} value={c.key}>{c.nome}</option>)}</select>}
      {destino.tipo === "link" && <input value={destino.valor} onChange={(e) => onMudar({ ...destino, valor: e.target.value })} placeholder="https://…" />}
    </div>
  );
}
