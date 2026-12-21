// Visão Geral do Estoque — dashboard: quantas peças, valor do estoque (a preço de atacado),
// nº de produtos/SKUs, quebra por categoria e os produtos de maior valor. Só leitura.
import { escrita } from "../../../src/escrita";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";

type Visao = {
  totais: { pecas: number; valor: number; skus: number; produtos: number; zerados: number };
  categorias: { categoria: string; pecas: number; valor: number; produtos: number }[];
  top_produtos: { ref: string; nome: string; pecas: number; valor: number }[];
  negativos: { linhas: number; pecas: number; itens: { ref: string; produto: string; cor: string; tamanho: string; saldo: number; pedido: number }[] };
  sync_em: string | null; base_preco: string;
};
const brl = (n: number) => (Number(n) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const nf = (n: number) => (Number(n) || 0).toLocaleString("pt-BR");

export function EstoqueVisao() {
  const [v, setV] = useState<Visao | null>(null);
  const [erro, setErro] = useState("");

  function carregar() { setV(null); setErro(""); api.estoqueVisao().then((r) => setV(r as Visao)).catch((e) => setErro((e as Error).message)); }
  useEffect(() => { carregar(); }, []);

  return (
    <>
      <div className="row-gap" style={{ alignItems: "center", marginBottom: 10, flexWrap: "wrap" }}>
        <h2 style={{ margin: 0 }}>📊 Visão do Estoque</h2>
        <span className="muted" style={{ fontSize: 12 }}>Estoque do Syntech. Valor a <b>preço de atacado de cada tamanho</b>, só das peças com saldo positivo.</span>
        <button className="btn btn-soft" style={{ marginLeft: "auto" }} onClick={carregar}>↻ Atualizar</button>
      </div>

      {/* Atalhos pras ferramentas do estoque */}
      <div className="row-gap" style={{ gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
        <Link className="btn btn-soft" to="/precisa-produzir">🏭 Precisa Produzir</Link>
        <Link className="btn btn-soft" to="/preparar-entrada">📥 Preparar Entrada</Link>
        <Link className="btn btn-soft" to="/estoque-syntech">🔎 Estoque por cor/tamanho</Link>
        <Link className="btn btn-soft" to="/estoque-inventario">🔢 Inventário</Link>
      </div>

      {erro && <div className="card pad" style={{ color: "#b91c1c" }}>{erro}</div>}
      {v == null && !erro && <div className="card pad muted">Carregando…</div>}

      {v && (
        <>
          <div className="row-gap" style={{ gap: 10, marginBottom: 14, flexWrap: "wrap" }}>
            <div className="card pad" style={{ flex: "1 1 180px", minWidth: 160 }}>
              <div className="muted" style={{ fontSize: 12 }}>💰 Valor do estoque</div>
              <div style={{ fontSize: 26, fontWeight: 800, color: "#166534" }}>{brl(v.totais.valor)}</div>
              <div className="muted" style={{ fontSize: 11 }}>a preço de atacado</div>
            </div>
            <div className="card pad" style={{ flex: "1 1 160px", minWidth: 150 }}>
              <div className="muted" style={{ fontSize: 12 }}>📦 Peças em estoque</div>
              <div style={{ fontSize: 26, fontWeight: 800 }}>{nf(v.totais.pecas)}</div>
            </div>
            <div className="card pad" style={{ flex: "1 1 160px", minWidth: 150 }}>
              <div className="muted" style={{ fontSize: 12 }}>🏷️ Produtos · SKUs</div>
              <div style={{ fontSize: 26, fontWeight: 800 }}>{nf(v.totais.produtos)} <span className="muted" style={{ fontSize: 14, fontWeight: 500 }}>· {nf(v.totais.skus)}</span></div>
            </div>
            <div className="card pad" style={{ flex: "1 1 160px", minWidth: 150 }}>
              <div className="muted" style={{ fontSize: 12 }}>⚠️ Saldo negativo</div>
              <div style={{ fontSize: 26, fontWeight: 800, color: v.negativos.linhas > 0 ? "#b45309" : "#166534" }}>{nf(v.negativos.pecas)} <span className="muted" style={{ fontSize: 14, fontWeight: 500 }}>· {nf(v.negativos.linhas)} linhas</span></div>
              <div className="muted" style={{ fontSize: 11 }}>fora do valor</div>
            </div>
          </div>

          <div className="card" style={{ marginBottom: 14 }}>
            <div className="pad" style={{ borderBottom: "1px solid var(--line)", fontWeight: 700 }}>Por categoria</div>
            <table className="table" style={{ fontSize: 13 }}>
              <thead><tr><th>Categoria</th><th className="num">Produtos</th><th className="num">Peças</th><th className="num">Valor (atacado)</th></tr></thead>
              <tbody>
                {v.categorias.map((c) => (
                  <tr key={c.categoria}>
                    <td className="strong">{c.categoria === "Edição Limitada" ? "✨ " : "📦 "}{c.categoria}</td>
                    <td className="num">{nf(c.produtos)}</td>
                    <td className="num">{nf(c.pecas)}</td>
                    <td className="num" style={{ fontWeight: 700, color: "#166534" }}>{brl(c.valor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="card">
            <div className="pad" style={{ borderBottom: "1px solid var(--line)", fontWeight: 700 }}>🏆 Produtos de maior valor em estoque</div>
            {v.top_produtos.length === 0 ? <div className="pad muted">Sem dados.</div> : (
              <table className="table" style={{ fontSize: 13 }}>
                <thead><tr><th style={{ width: 30 }}>#</th><th>Produto</th><th className="num">Peças</th><th className="num">Valor (atacado)</th></tr></thead>
                <tbody>
                  {v.top_produtos.map((p, i) => (
                    <tr key={p.ref}>
                      <td className="muted" style={{ textAlign: "center" }}>{i + 1}</td>
                      <td className="strong">{escrita(p.nome)} <span className="muted" style={{ fontSize: 11 }}>{p.ref}</span></td>
                      <td className="num">{nf(p.pecas)}</td>
                      <td className="num" style={{ fontWeight: 700, color: "#166534" }}>{brl(p.valor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="card" style={{ marginTop: 14 }}>
            <div className="pad" style={{ borderBottom: "1px solid var(--line)", fontWeight: 700 }}>⚠️ Saldos negativos ({nf(v.negativos.linhas)} linhas, {nf(v.negativos.pecas)} peças)</div>
            {v.negativos.itens.length === 0 ? <div className="pad muted">Nenhum saldo negativo.</div> : (
              <table className="table" style={{ fontSize: 13 }}>
                <thead><tr><th>Produto</th><th>Cor</th><th>Tam.</th><th className="num">Saldo</th><th className="num">Pedido</th><th>Leitura</th></tr></thead>
                <tbody>
                  {v.negativos.itens.map((n, i) => (
                    <tr key={n.ref + n.cor + n.tamanho + i}>
                      <td className="strong">{escrita(n.produto)} <span className="muted" style={{ fontSize: 11 }}>{n.ref}</span></td>
                      <td>{escrita(n.cor)}</td>
                      <td>{n.tamanho}</td>
                      <td className="num" style={{ fontWeight: 700, color: "#b91c1c" }}>{nf(n.saldo)}</td>
                      <td className="num">{nf(n.pedido)}</td>
                      <td className="muted" style={{ fontSize: 12 }}>{n.pedido >= -n.saldo ? "Vendido, aguardando entrada" : "Saída sem entrada lançada"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>
            💡 O <b>valor</b> é a venda a <b>preço de atacado de cada tamanho</b> (saldo × preço), só do que tem saldo positivo; não é custo. Negativos ficam fora do valor.
            {v.sync_em ? <> · Estoque sincronizado em {v.sync_em}.</> : null}
          </p>
        </>
      )}
    </>
  );
}
