// ABA PÁGINA INICIAL da Gestão de Catálogos: quais seções a página inicial do catálogo novo mostra, em que ordem,
// e quais produtos entram em Lançamentos e Destaques. Os banners em si são da aba Banners.
import { useRef, useState } from "react";
import type { SecaoInicio } from "../api";
import { useVitrine, RodapeVitrine, Chave, ListaProdutos, mover } from "../components/Vitrine";

const SECOES: Record<string, { nome: string; sobre: string }> = {
  banner: { nome: "Banner principal", sobre: "As fotografias grandes do topo, em carrossel." },
  categorias: { nome: "Categorias", sobre: "Atalhos com foto para a página de cada categoria visível." },
  lancamentos: { nome: "Lançamentos", sobre: "Os produtos que você escolher aqui, na ordem escolhida." },
  pronta: { nome: "Pronta Entrega", sobre: "Automática: mostra os produtos de pronta entrega." },
  destaques: { nome: "Destaques", sobre: "Os produtos que você escolher aqui, na ordem escolhida." },
  colecoes: { nome: "Coleções", sobre: "Automática: usa as coleções criadas na página Coleções." },
  ultimas: { nome: "Últimas unidades", sobre: "Automática e opcional: reúne os produtos fora de linha que ainda têm saldo e que aquele catálogo pode mostrar. Não cria categoria." },
};
const escolhe = (k: string) => k === "lancamentos" || k === "destaques";

export default function PaginaInicialAba({ onSujo, irBanners }: { onSujo?: (s: boolean) => void; irBanners: () => void }) {
  const x = useVitrine(onSujo);
  const [sel, setSel] = useState("lancamentos");
  const arrasta = useRef(-1);
  if (!x.v || !x.dados) return <div className="gc-vazio" style={{ flex: 1 }}>{x.erro || "Carregando…"}</div>;
  const inicio = x.v.inicio, d = x.dados;
  const muda = (key: string, m: Partial<SecaoInicio>) => x.setV((v) => v && ({ ...v, inicio: v.inicio.map((s) => (s.key === key ? { ...s, ...m } : s)) }));
  const ordena = (de: number, para: number) => x.setV((v) => v && ({ ...v, inicio: mover(v.inicio, de, para) }));
  const visiveis = x.v.categorias.filter((c) => c.visivel && d.produtos.some((p) => p.categorias.includes(c.key) || c.incluir.includes(p.id))).length;
  const resumo = (s: SecaoInicio) => !s.ligada ? "Desligada" : escolhe(s.key) ? (s.produtos.length ? `${s.produtos.length} produto${s.produtos.length === 1 ? "" : "s"} escolhido${s.produtos.length === 1 ? "" : "s"}` : "Vazia: não aparece")
    : s.key === "categorias" ? `${visiveis} categorias visíveis` : s.key === "pronta" ? `${d.produtos.filter((p) => p.categorias.includes("pe")).length} produtos` : s.key === "colecoes" ? "Pelas coleções" : "Pela aba Banners";
  const atual = inicio.find((s) => s.key === sel) || inicio[0];
  return (
    <div className="ds-vt">
      <div className="ds-vt-corpo">
        <div className="ds-vt-lado">
          <div className="ds-vt-cab">Seções · na ordem em que aparecem</div>
          {inicio.map((s, i) => (
            <div key={s.key} className={"ds-vt-lin" + (sel === s.key ? " on" : "") + (s.ligada ? "" : " off")} onClick={() => setSel(s.key)} draggable onDragStart={() => { arrasta.current = i; }} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); ordena(arrasta.current, i); arrasta.current = -1; }}>
              <span className="st"><button type="button" title="Subir" disabled={i === 0} onClick={(e) => { e.stopPropagation(); ordena(i, i - 1); }}>▲</button><button type="button" title="Descer" disabled={i === inicio.length - 1} onClick={(e) => { e.stopPropagation(); ordena(i, i + 1); }}>▼</button></span>
              <span className="nm"><b>{SECOES[s.key].nome}</b><small>{resumo(s)}</small></span>
              <Chave ligada={s.ligada} rotulo={"Mostrar " + SECOES[s.key].nome} onMudar={(v) => muda(s.key, { ligada: v })} />
            </div>
          ))}
        </div>
        <div className="ds-vt-painel">
          <h3>{SECOES[atual.key].nome}</h3>
          <p>{SECOES[atual.key].sobre}</p>
          {escolhe(atual.key) && <ListaProdutos key={atual.key} escolhidos={atual.produtos} produtos={d.produtos} onMudar={(l) => muda(atual.key, { produtos: l })} adicionar={(id) => muda(atual.key, { produtos: [...atual.produtos, id] })} vazio="Nenhum produto escolhido. A seção só aparece quando houver produtos." />}
          {atual.key === "banner" && <button type="button" className="ds-btn ds-sm ds-sec" onClick={irBanners}>Abrir a aba Banners</button>}
        </div>
      </div>
      <RodapeVitrine x={x} />
    </div>
  );
}
