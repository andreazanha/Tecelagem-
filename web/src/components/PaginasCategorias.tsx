// PÁGINAS DAS CATEGORIAS (catálogo novo): ordem, visibilidade, banner de computador e de celular, textos, destino do
// banner e ordem dos produtos. As categorias do Syntech continuam automáticas; as criadas no painel também ganham página.
import { useRef, useState } from "react";
import type { PaginaCategoria } from "../api";
import { useVitrine, RodapeVitrine, Chave, ImagemSlot, ListaProdutos, EscolherDestino, mover } from "./Vitrine";

export default function PaginasCategorias({ onSujo }: { onSujo?: (s: boolean) => void }) {
  const x = useVitrine(onSujo);
  const [sel, setSel] = useState("");
  const arrasta = useRef(-1);
  if (!x.v || !x.dados) return <div className="gc-vazio" style={{ flex: 1 }}>{x.erro || "Carregando…"}</div>;
  const d = x.dados, cats = x.v.categorias;
  const info = (k: string) => d.categorias.find((c) => c.key === k) || { key: k, nome: k, extra: false };
  const membros = (c: PaginaCategoria) => d.produtos.filter((p) => p.categorias.includes(c.key) || c.incluir.includes(p.id)).map((p) => p.id);
  const atual = cats.find((c) => c.key === sel) || cats.find((c) => membros(c).length) || cats[0];
  const muda = (m: Partial<PaginaCategoria>) => x.setV((v) => v && ({ ...v, categorias: v.categorias.map((c) => (c.key === atual.key ? { ...c, ...m } : c)) }));
  const ordena = (de: number, para: number) => x.setV((v) => v && ({ ...v, categorias: mover(v.categorias, de, para) }));
  const todos = membros(atual);
  // ordem manual: o que foi ordenado, e os produtos novos entram no fim
  const ordenados = atual.manual ? [...atual.ordem.filter((i) => todos.includes(i)), ...todos.filter((i) => !atual.ordem.includes(i))] : todos;
  const extra = info(atual.key).extra;
  return (
    <div className="ds-vt">
      <div className="ds-vt-corpo">
        <div className="ds-vt-lado">
          <div className="ds-vt-cab">Categorias · na ordem do menu</div>
          {cats.map((c, i) => { const n = membros(c).length; return (
            <div key={c.key} className={"ds-vt-lin" + (atual.key === c.key ? " on" : "") + (c.visivel ? "" : " off")} onClick={() => setSel(c.key)} draggable onDragStart={() => { arrasta.current = i; }} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); ordena(arrasta.current, i); arrasta.current = -1; }}>
              <span className="st"><button type="button" title="Subir" disabled={i === 0} onClick={(e) => { e.stopPropagation(); ordena(i, i - 1); }}>▲</button><button type="button" title="Descer" disabled={i === cats.length - 1} onClick={(e) => { e.stopPropagation(); ordena(i, i + 1); }}>▼</button></span>
              <span className="nm"><b>{info(c.key).nome}</b><small>{!c.visivel ? "Escondida" : n ? `${n} produto${n === 1 ? "" : "s"}` : "Sem produtos: não aparece"}{info(c.key).extra ? " · criada no painel" : ""}</small></span>
              <Chave ligada={c.visivel} rotulo={"Mostrar " + info(c.key).nome} onMudar={(v) => x.setV((s) => s && ({ ...s, categorias: s.categorias.map((k) => (k.key === c.key ? { ...k, visivel: v } : k)) }))} />
            </div>); })}
        </div>
        <div className="ds-vt-painel" key={atual.key}>
          <h3>Página da categoria · {info(atual.key).nome}</h3>
          <div className="ds-vt-banners">
            <ImagemSlot classe="pc" rotulo="Banner para computador" dica="Clique ou solte a imagem (larga, ex.: 2000 × 600)" lado={2000} url={atual.banner} onMudar={(u) => muda({ banner: u })} />
            <ImagemSlot classe="cel" rotulo="Banner para celular" dica="Imagem em pé ou quadrada" lado={1200} url={atual.bannerMobile} onMudar={(u) => muda({ bannerMobile: u })} />
          </div>
          <div className="ds-vt-form">
            <div><label>Título sobre o banner (opcional)</label><input value={atual.titulo} maxLength={120} onChange={(e) => muda({ titulo: e.target.value })} placeholder="Em branco = só a fotografia" /></div>
            <div><label>Texto do botão (opcional)</label><input value={atual.botao} maxLength={40} onChange={(e) => muda({ botao: e.target.value })} placeholder="Sem botão" /></div>
            <div className="larga"><label>Descrição da página (opcional)</label><input value={atual.descricao} maxLength={600} onChange={(e) => muda({ descricao: e.target.value })} /></div>
            <div className="larga"><label>Ao tocar no banner</label><EscolherDestino destino={atual.destino} onMudar={(v) => muda({ destino: v })} produtos={d.produtos} categorias={d.categorias.filter((c) => c.key !== atual.key)} /></div>
            <div className="larga"><label>Ordem dos produtos</label>
              <select value={atual.manual ? "m" : "a"} onChange={(e) => muda({ manual: e.target.value === "m", ordem: e.target.value === "m" ? todos : [] })}><option value="a">Automática (por nome)</option><option value="m">Escolhida por mim</option></select>
            </div>
          </div>
          {extra && !atual.manual && (<>
            <h4>Produtos acrescentados aqui</h4>
            <p>Os modelos marcados com esta categoria entram sozinhos. Aqui você acrescenta outros, como os kits.</p>
            <ListaProdutos escolhidos={atual.incluir} produtos={d.produtos} onMudar={(l) => muda({ incluir: l })} adicionar={(id) => muda({ incluir: [...atual.incluir, id] })} vazio="Nenhum produto acrescentado." />
          </>)}
          {atual.manual && (<>
            <h4>Ordem na página</h4>
            <ListaProdutos escolhidos={ordenados} produtos={d.produtos}
              onMudar={(l) => muda({ ordem: l, incluir: atual.incluir.filter((i) => l.includes(i)) })}
              podeTirar={(id) => atual.incluir.includes(id)}
              adicionar={extra ? (id) => muda({ incluir: [...atual.incluir, id], ordem: [...ordenados, id] }) : undefined}
              vazio="Esta categoria ainda não tem produtos." />
          </>)}
        </div>
      </div>
      <RodapeVitrine x={x} />
    </div>
  );
}
