// Campos da ficha comercial do modelo que usam o que JÁ existe no sistema: fotos (loja_imagem: foto do produto e foto
// de cada cor, no nosso R2) e descrição (loja_produto_extra.texto). Reutilizados na ficha do modelo e na aba Fotos.
import { escrita } from "../../../src/escrita";
import { useEffect, useRef, useState } from "react";
import { api, type LojaImagemProduto, type CatalogoProdutoExtra } from "../api";
import { dialog } from "../ds/dialog";
import { modeloDe } from "./useVisibilidade";
import { Syn } from "../ds/Syn";

// Modelo de um produto do catálogo: se o id é de um modelo AGRUPADO à mão (ex.: "cl1090-"), ele é o próprio modelo.
export const modeloDoId = (id: string, agrupados?: Set<string>): string => (agrupados && agrupados.has(String(id).toLowerCase()) ? String(id).toLowerCase() : modeloDe(id));

// Lê a lista de produtos do catálogo com fotos/cores (uma vez) e entrega os de um modelo.
export function useFotosLoja() {
  const [prods, setProds] = useState<LojaImagemProduto[] | null>(null);
  const [erro, setErro] = useState("");
  const carregar = () => { api.lojaImagens().then((r) => setProds(r.produtos || [])).catch((e) => setErro((e as Error).message || "Não consegui carregar as fotos.")); };
  useEffect(carregar, []);
  return { prods, erro, recarregar: carregar };
}
// Um kit entra no modelo das suas peças (o servidor informa qual). Os kits vêm depois do produto avulso.
export const modeloDoProd = (p: LojaImagemProduto, agrupados?: Set<string>): string => p.modelo || modeloDoId(p.id, agrupados);
export const prodsDoModelo = (prods: LojaImagemProduto[] | null, modelo: string, agrupados?: Set<string>) => (prods || []).filter((p) => modeloDoProd(p, agrupados) === modelo).sort((a, b) => Number(!!a.kit) - Number(!!b.kit));
// Nome do anúncio quando o modelo tem mais de um na loja.
export const nomeAnuncio = (p: LojaImagemProduto) => p.kit ? `${p.nome} · kit ${p.categoria === "Edição Limitada" ? "edição limitada" : "pronta entrega"}` : `${p.nome} · ${p.id} (${p.categoria})`;

function Foto({ url, onTrocar, onRemover, rotulo, hex }: { url: string; onTrocar: (f: File) => void; onRemover?: () => void; rotulo: string; hex?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div style={{ width: 150 }}>
      <div style={{ position: "relative", width: 150, height: 150, background: "#d9d4c8", border: "1px solid var(--ds-line)", borderRadius: 4, overflow: "hidden" }}>
        {url ? <img src={url} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <div style={{ display: "flex", height: "100%", alignItems: "center", justifyContent: "center", color: "var(--ds-muted)", fontSize: 13 }}>sem foto</div>}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 5, fontSize: 13, fontWeight: 600 }}>
        {hex && <i style={{ width: 14, height: 14, borderRadius: "50%", background: hex, border: "1px solid #0003", flex: "none" }} />}<span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{rotulo}</span>
      </div>
      <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
        <button type="button" className="ds-btn ds-sm ds-sec" onClick={() => ref.current?.click()}>{url ? "Trocar" : "Enviar"}</button>
        {url && onRemover && <button type="button" className="ds-btn ds-sm ds-danger" onClick={onRemover}>Tirar</button>}
        <input ref={ref} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) onTrocar(f); e.target.value = ""; }} />
      </div>
    </div>
  );
}

export function FotosModelo({ prods, recarregar }: { prods: LojaImagemProduto[]; recarregar: () => void }) {
  const [busy, setBusy] = useState(false);
  async function subir(file: File, tipo: "produto" | "cor", id: string, cor: string) {
    setBusy(true);
    try {
      const up = await api.lojaImagemUpload(file);
      if (!up.ok || !up.url) { dialog.erro("Não consegui enviar a foto.", up.error || ""); return; }
      await api.lojaImagemSalvar(tipo, id, cor, up.url);
      recarregar();
    } catch (e) { dialog.erro("Não consegui enviar a foto.", (e as Error).message); }
    finally { setBusy(false); }
  }
  async function tirar(tipo: "produto" | "cor", id: string, cor: string) {
    if (!(await dialog.confirmar({ titulo: "Tirar a foto?", texto: "Volta a valer a foto padrão do Syntech, se houver.", okLabel: "Tirar", perigo: true }))) return;
    setBusy(true);
    try { await api.lojaImagemSalvar(tipo, id, cor, ""); recarregar(); } catch (e) { dialog.erro("Não consegui tirar a foto.", (e as Error).message); } finally { setBusy(false); }
  }
  if (!prods.length) return <div className="gc-vazio">Este modelo ainda não está no catálogo (produto novo aguardando). As fotos ficam disponíveis depois que ele aparece na lista de imagens.</div>;
  return (
    <div style={{ opacity: busy ? 0.6 : 1 }}>
      {prods.map((p) => (
        <div key={p.id} style={{ marginBottom: 18 }}>
          <div className="ds-seclab">{nomeAnuncio(p)}</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 14 }}>
            {p.cores.map((c) => <Foto key={c.id_cor} url={c.foto} rotulo={c.nome || c.id_cor} hex={c.hex} onTrocar={(f) => subir(f, "cor", p.id, c.id_cor)} onRemover={() => tirar("cor", p.id, c.id_cor)} />)}
          </div>
        </div>
      ))}
    </div>
  );
}

// DESCRIÇÃO do modelo: para cada anúncio na loja (o avulso e o kit, quando há), mostra o que o catálogo JÁ exibe
// (categoria e quadros de texto) e o texto a mais da Big (loja_produto_extra.texto, aparece como "Detalhes").
// O vídeo é cuidado em "Fotos e vídeos"; o link antigo salvo aqui é preservado.
export function DescricaoModelo({ modelo, agrupados, modelos, soDoGrupo }: { modelo: string; agrupados?: Set<string>; modelos?: string[]; soDoGrupo?: (p: CatalogoProdutoExtra) => boolean }) {
  const [lista, setLista] = useState<CatalogoProdutoExtra[] | null>(null);
  const [erro, setErro] = useState("");
  const [msg, setMsg] = useState("");
  useEffect(() => {
    api.catalogoProdutosExtra()
        .then((r) => setLista(r.filter((p) => (modelos || [modelo]).includes(p.modelo || modeloDoId(p.id, agrupados)) && (!soDoGrupo || soDoGrupo(p))).sort((a, b) => Number(a.kit) - Number(b.kit))))
      .catch((e) => setErro((e as Error).message || "Não consegui carregar a descrição."));
  }, [modelo]);
  async function salvar(p: CatalogoProdutoExtra, texto: string) {
    if (texto.trim() === (p.extra_texto || "").trim()) return;
    try { await api.produtoExtraSalvar(p.id, p.extra_video || "", texto); setLista((l) => (l || []).map((x) => (x.id === p.id ? { ...x, extra_texto: texto } : x))); setMsg("✓ Salvo"); setTimeout(() => setMsg(""), 2500); }
    catch (e) { dialog.erro("Não consegui salvar a descrição.", (e as Error).message); }
  }
  if (erro) return <div className="gc-vazio">{erro}</div>;
  if (!lista) return <div className="gc-vazio">Carregando…</div>;
  if (!lista.length) return <div className="gc-vazio">Este modelo ainda não está no catálogo; a descrição fica disponível depois que ele aparece.</div>;
  return (
    <div style={{ maxWidth: 860 }}>
      {lista.map((p) => <LinhaExtra key={p.id} p={p} salvar={salvar} />)}
      <div style={{ fontSize: 13, color: "var(--ds-muted)" }}>{msg || "O texto salva ao sair do campo e já vale no catálogo. Vídeos ficam em Fotos e vídeos."}</div>
    </div>
  );
}

function LinhaExtra({ p, salvar }: { p: CatalogoProdutoExtra; salvar: (p: CatalogoProdutoExtra, texto: string) => void }) {
  const [texto, setTexto] = useState(p.extra_texto || "");
  const textos = p.textos || [];
  return (
    <div className="ds-anuncio">
      <div className="ds-anuncio-top"><b>{escrita(p.nome)}{p.kit ? " · kit" : ""}</b><span>No catálogo em: <b>{p.categoria || "—"}</b> <Syn /></span></div>
      <div className="ds-anuncio-rot">Texto que o catálogo já mostra</div>
      {textos.length ? <div className="ds-anuncio-textos">{textos.map(([t, v]) => <div key={t}><h5>{t}</h5>{v.split("\n").filter((x) => x.trim()).map((x, i) => <p key={i}>{x}</p>)}</div>)}</div>
        : <div className="ds-anuncio-vazio">Este anúncio ainda não mostra nenhum texto.</div>}
      <label className="ds-anuncio-rot">Texto a mais (aparece no catálogo como “Detalhes”)
        <textarea value={texto} onChange={(e) => setTexto(e.target.value)} onBlur={() => salvar(p, texto)} placeholder="Composição, cuidados, observações… uma informação por linha" />
      </label>
    </div>
  );
}
