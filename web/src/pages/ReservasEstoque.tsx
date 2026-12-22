import { escrita } from "../../../src/escrita";
import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import "../tecelagem-nova.css";
import ClienteNome, { casaCliente } from "../components/ClienteNome";

// RESERVAS DE ESTOQUE (Estoque › só Master) — CONSULTA, só leitura. Mostra quem segura cada peça:
// carrinho, pedido em espera, pedido enviado… e se a reserva está ativa (tira da venda) ou não.
// Nada aqui altera reserva: liberar continua só em Gestão › Reservas protegidas (com motivo e histórico).
type Reserva = {
  id: string; pedido_id: string; ref: string; cor: string; tamanho: string; qtd: number;
  situacao: string; rotulo: string; ativa: boolean; duplicado: boolean; devolvido: boolean;
  cliente: string; cliente_fantasia?: string | null; cliente_razao?: string | null; cliente_cod?: string | null; cliente_doc?: string | null; cnpj: string; representante: string; canal: string; fase: string; erp_numero: number | null;
  reservado_em: string; expira_em: string; saldo: number | null; reservado_ativo: number; livre: number | null;
};
type Resp = { agora: string; resumo: { total: number; ativas: number; expiradas: number; inconsistentes: number; duplicados: number }; reservas: Reserva[] };

const FILTROS: [string, string][] = [["todas", "Todas"], ["ativas", "Ativas"], ["carrinho", "Carrinhos / em espera"], ["pedidos", "Pedidos"], ["expirada", "Expiradas"], ["duplicados", "Carrinhos duplicados"], ["problema", "Inconsistentes"]];

function dh(iso: string): string {
  if (!iso) return "—";
  try { return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(iso.replace(" ", "T") + "Z")); } catch { return iso; }
}
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function ReservasEstoque() {
  const [dados, setDados] = useState<Resp | null>(null);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState("todas");

  function carregar() {
    setErro("");
    api.reservasEstoque().then(async (r) => {
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((j as { msg?: string }).msg || "Não consegui carregar as reservas (só o Master consulta).");
      setDados(j as Resp);
    }).catch((e: Error) => setErro(e.message));
  }
  useEffect(carregar, []);

  const linhas = useMemo(() => {
    const q = norm(busca.trim());
    return (dados?.reservas || []).filter((r) => {
      if (filtro === "ativas" && !r.ativa) return false;
      if (filtro === "carrinho" && r.situacao !== "carrinho") return false;
      if (filtro === "pedidos" && !["enviado", "pendente"].includes(r.situacao)) return false;
      if (filtro === "expirada" && r.situacao !== "expirada") return false;
      if (filtro === "duplicados" && !r.duplicado) return false;
      if (filtro === "problema" && !["inconsistente", "orfa"].includes(r.situacao)) return false;
      if (!q) return true;
      return norm([r.ref, r.cor, r.tamanho, r.cliente, r.cliente_fantasia, r.cliente_razao, r.representante, r.cnpj, String(r.erp_numero || "")].join(" ")).includes(q) || casaCliente({ ...r, cliente_cnpj: r.cnpj }, busca);
    });
  }, [dados, busca, filtro]);

  const total = (f: string) => {
    const l = dados?.reservas || [];
    if (f === "todas") return l.length;
    if (f === "ativas") return l.filter((r) => r.ativa).length;
    if (f === "carrinho") return l.filter((r) => r.situacao === "carrinho").length;
    if (f === "pedidos") return l.filter((r) => ["enviado", "pendente"].includes(r.situacao)).length;
    if (f === "expirada") return l.filter((r) => r.situacao === "expirada").length;
    if (f === "duplicados") return l.filter((r) => r.duplicado).length;
    return l.filter((r) => ["inconsistente", "orfa"].includes(r.situacao)).length;
  };

  return (
    <div className="tnv tnv-app">
      <div className="tnv-faixa">
        <h1>Reservas de estoque</h1>
        <span className="tnv-fsp" />
      </div>
      <div className="tnv-tools" style={{ flexWrap: "wrap" }}>
        <label className="tnv-search"><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar referência, cor, cliente ou representante…" /></label>
        <button className="tnv-tbtn ic" onClick={carregar}>Atualizar</button>
      </div>
      <div className="tnv-dtabs-wrap">
        <div className="tnv-dtabs cmp">
          {FILTROS.map(([k, nm]) => (
            <button key={k} className={"tnv-dtab" + (filtro === k ? " on" : "")} onClick={() => setFiltro(k)}>
              <span className="main"><span className="nm">{nm}</span></span><span className="ct">{total(k)}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="tnv-tblbox">
        <div className="tnv-scroll">
          {!dados && !erro ? <div className="tnv-vaz2">Carregando…</div> : erro ? <div className="tnv-vaz2">{erro}</div> : (
            <table className="tnv-grid" style={{ width: "100%", minWidth: 1300 }}>
              <thead><tr>
                <th>Peça</th><th>Cor</th><th>Tam.</th><th className="r">Reservado</th><th className="r">Estoque oficial</th><th className="r">Livre p/ venda</th>
                <th>Situação</th><th>Cliente</th><th>Representante</th><th>Pedido</th><th>Reservado em</th><th>Vence em</th>
              </tr></thead>
              <tbody>
                {linhas.length === 0 && <tr><td colSpan={12}><div className="tnv-vaz2">— nenhuma reserva neste filtro</div></td></tr>}
                {linhas.map((r) => (
                  <tr key={r.id} style={{ opacity: r.ativa ? 1 : 0.6 }}>
                    <td><b>{r.ref}</b></td>
                    <td>{escrita(r.cor) || "—"}</td>
                    <td>{r.tamanho || "—"}</td>
                    <td className="r">{r.qtd}</td>
                    <td className="r">{r.saldo ?? "—"}</td>
                    <td className="r"><b>{r.livre ?? "—"}</b></td>
                    <td>{r.rotulo}{r.duplicado ? " · DUPLICADO" : ""}{r.devolvido ? " · devolvido" : ""}</td>
                    <td><ClienteNome c={r} /></td>
                    <td>{r.representante || "—"}</td>
                    <td title={r.pedido_id}>{r.erp_numero ? "nº " + r.erp_numero : r.pedido_id.slice(0, 8)}</td>
                    <td>{dh(r.reservado_em)}</td>
                    <td>{r.situacao === "carrinho" || r.situacao === "expirada" ? dh(r.expira_em) : "não vence"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
      <div className="tnv-foot" style={{ padding: "8px 14px", fontSize: 12.5, color: "var(--muted)" }}>
        {dados ? `${linhas.length} reserva(s) listada(s) · ${dados.resumo.ativas} ativas · ${dados.resumo.expiradas} expiradas · ${dados.resumo.duplicados} em carrinhos duplicados · ${dados.resumo.inconsistentes} inconsistentes` : ""} · Consulta somente leitura.
      </div>
    </div>
  );
}
