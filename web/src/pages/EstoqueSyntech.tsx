// Estoque do Syntech (espelho) na mesma grade da Reposição: modelos à esquerda, cor × peça/tamanho no meio e o
// resumo do modelo à direita. Dois jeitos de ver: SALDO (o número que o Syntech entrega à ponte, para CONFERIR) e
// DISPONÍVEL (saldo menos o reservado pelos pedidos em aberto). Só leitura — a ponte alimenta a cada ~2 min.
import { escrita } from "../../../src/escrita";
import { useEffect, useMemo, useState } from "react";
import { api, type EstoqueResumoLinha } from "../api";
import { Syn } from "../ds/Syn";

type Linha = { produto: string | null; nome?: string | null; ref: string | null; cor: string | null; tamanho: string | null; medida?: string | null; codigo_tamanho?: string | null; saldo: number; reservado?: number; disponivel?: number; producao?: number; pedido?: number; ped_compra?: number };
type Resumo = { totais: { skus: number; refs: number; pecas: number; sem_disponivel: number; ruptura_com_demanda: number; baixos: number }; limiar_baixo: number; rupturas: EstoqueResumoLinha[]; baixos: EstoqueResumoLinha[] };
type Alerta = { kit: string; cor: string; montaveis: number; faltando: string; sobrando: { peca: string; qtd: number }[] };
type Soma = { saldo: number; disp: number; res: number; prod: number; neg: number; ped: number; comp: number };
type Coluna = { k: string; peca: string; medida: string; codigos: Set<string> };
type Ver = "saldo" | "disp";
type Modelo = { chave: string; nome: string; codigos: string[]; colunas: Coluna[]; cores: { nome: string; cel: Map<string, Soma> }[]; total: Soma };

const CATEGORIAS = ["Pronta Entrega", "Edição Limitada", "Outros códigos"] as const;
type Categoria = (typeof CATEGORIAS)[number];
// Mesma regra do sistema: só KT (kit de pronta entrega) e ED (edição limitada) têm estoque limitado.
const categoriaDe = (ref: string): Categoria => (/^ED\d/i.test(ref) ? "Edição Limitada" : /^(KT|PE\d)/i.test(ref) ? "Pronta Entrega" : "Outros códigos");
// Modelo = prefixo + número do código (KT1082-C e KT1082-P → KT1082; 1058A e 1058P → 1058).
const modeloDe = (ref: string) => (ref.toUpperCase().match(/^[A-Z]*\d+/)?.[0] || ref.toUpperCase());
const PECAS = ["Peseira", "Manta", "Capa", "Almofada"];
function pecaDe(nome: string, ref: string): string {
  const u = nome.toUpperCase();
  const achada = ["MANTA", "PESEIRA", "ALMOFADA", "CAPA"].find((p) => u.includes(p));
  if (achada) return achada.charAt(0) + achada.slice(1).toLowerCase();
  const l = ref.toUpperCase().match(/\d-?([ACPM])$/)?.[1];
  return l === "A" ? "Almofada" : l === "C" ? "Capa" : l === "P" ? "Peseira" : l === "M" ? "Manta" : "Peça";
}
// "CAPA CELINE" → "CELINE". Nome que sobra vazio, igual ao código ou só medida não serve como nome do modelo.
function familiaDe(nome: string, ref: string): string {
  const f = nome.replace(/^\s*(KITS?\s+)?(CAPAS?|PESEIRAS?|ALMOFADAS?|MANTAS?|PESEIRA E MANTA)\s+/i, "").trim();
  return !f || f.toUpperCase() === ref.toUpperCase() || /^\d+\s*[x×]\s*\d+/i.test(f) ? "" : f;
}
const numeros = (m: string): number[] => (m.match(/\d+(?:[.,]\d+)?/g) || []).map((n) => Number(n.replace(",", ".")));
function cmpColuna(a: Coluna, b: Coluna): number {
  const p = (x: string) => { const i = PECAS.indexOf(x); return i < 0 ? 9 : i; };
  if (a.peca !== b.peca) return p(a.peca) - p(b.peca);
  const x = numeros(a.medida), y = numeros(b.medida);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] ?? 1e9) - (y[i] ?? 1e9); if (d) return d; }
  return a.medida.localeCompare(b.medida);
}
const vazia = (): Soma => ({ saldo: 0, disp: 0, res: 0, prod: 0, neg: 0, ped: 0, comp: 0 });
function somar(s: Soma, l: Linha) {
  const saldo = Number(l.saldo) || 0;
  s.saldo += saldo; s.disp += Number(l.disponivel ?? Math.max(0, saldo)) || 0; s.res += Number(l.reservado) || 0; s.prod += Number(l.producao) || 0; s.ped += Number(l.pedido) || 0; s.comp += Number(l.ped_compra) || 0;
  if (saldo < 0) s.neg += saldo;
}
function juntar(s: Soma, o: Soma) { s.saldo += o.saldo; s.disp += o.disp; s.res += o.res; s.prod += o.prod; s.neg += o.neg; s.ped += o.ped; s.comp += o.comp; }
const num = (n: number) => n.toLocaleString("pt-BR");

function montar(linhas: Linha[]): Record<Categoria, Modelo[]> {
  type Tmp = { nomes: string[]; codigos: Set<string>; colunas: Map<string, Coluna>; cores: Map<string, { nome: string; cel: Map<string, Soma> }>; total: Soma };
  const cats = new Map<Categoria, Map<string, Tmp>>(CATEGORIAS.map((c) => [c, new Map()]));
  for (const l of linhas) {
    const ref = String(l.ref || "").trim(); if (!ref) continue;
    const mapa = cats.get(categoriaDe(ref))!;
    const chave = modeloDe(ref);
    let m = mapa.get(chave);
    if (!m) { m = { nomes: [], codigos: new Set(), colunas: new Map(), cores: new Map(), total: vazia() }; mapa.set(chave, m); }
    const nome = String(l.nome || l.produto || ref).trim();
    const fam = familiaDe(nome, ref); if (fam) m.nomes.push(fam);
    m.codigos.add(ref);
    somar(m.total, l);
    const cor = String(l.cor || "").trim(); if (!cor) continue;
    const peca = pecaDe(nome, ref), medida = String(l.medida || l.codigo_tamanho || l.tamanho || "—").replace(/\s+/g, "");
    const k = peca + "|" + medida.toUpperCase();
    let col = m.colunas.get(k); if (!col) { col = { k, peca, medida, codigos: new Set() }; m.colunas.set(k, col); }
    const tamCod = String(l.codigo_tamanho || l.tamanho || "").trim();
    col.codigos.add(tamCod ? `${ref} · ${tamCod}` : ref); // como procurar no Syntech: código do produto · tamanho
    let c = m.cores.get(cor.toUpperCase());
    if (!c) { c = { nome: cor, cel: new Map() }; m.cores.set(cor.toUpperCase(), c); }
    let s = c.cel.get(k); if (!s) { s = vazia(); c.cel.set(k, s); }
    somar(s, l);
  }
  const out = {} as Record<Categoria, Modelo[]>;
  for (const cat of CATEGORIAS) {
    out[cat] = [...cats.get(cat)!].map(([chave, m]) => ({
      chave, nome: m.nomes.sort((a, b) => a.length - b.length)[0] || chave, codigos: [...m.codigos].sort(),
      colunas: [...m.colunas.values()].sort(cmpColuna), cores: [...m.cores.values()].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")), total: m.total,
    })).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR") || a.chave.localeCompare(b.chave));
  }
  return out;
}

function haQuanto(iso: string | null, agora: string): { txt: string; cor: string } {
  if (!iso) return { txt: "sem dados", cor: "var(--ds-red)" };
  const ms = new Date(agora).getTime() - new Date(iso.replace(" ", "T") + (iso.includes("Z") ? "" : "Z")).getTime();
  const min = Math.max(0, Math.round(ms / 60000));
  if (min <= 5) return { txt: `sincronizado há ${min} min`, cor: "var(--ds-teal)" };
  if (min <= 30) return { txt: `sincronizado há ${min} min`, cor: "var(--ds-orange)" };
  return { txt: `sincronizado há ${Math.round(min / 60)} h — a ponte pode estar parada`, cor: "var(--ds-red)" };
}

export function EstoqueSyntech() {
  const [linhas, setLinhas] = useState<Linha[] | null>(null);
  const [erro, setErro] = useState("");
  const [sync, setSync] = useState<{ atualizado_em: string | null; agora: string; itens: number; ponteVersao?: string | null } | null>(null);
  const [alertas, setAlertas] = useState<Alerta[]>([]);
  const [resumo, setResumo] = useState<Resumo | null>(null);
  const [janela, setJanela] = useState<"" | "kits" | "ruptura" | "baixo">("");
  const [categoria, setCategoria] = useState<Categoria>("Pronta Entrega");
  const [busca, setBusca] = useState("");
  const [escolhido, setEscolhido] = useState("");
  const [ver, setVer] = useState<Ver>(() => (localStorage.getItem("estoque_ver") === "disp" ? "disp" : "saldo"));
  const trocarVer = (v: Ver) => { setVer(v); localStorage.setItem("estoque_ver", v); };
  const val = (s: Soma) => (ver === "saldo" ? s.saldo : s.disp);
  const classe = (n: number) => "q" + (n > 0 ? "" : n < 0 ? " neg" : " zero");

  function carregar() {
    setLinhas(null); setErro("");
    api.erpEstoque({ completo: true }).then((r) => setLinhas(r as Linha[])).catch((e) => { setLinhas([]); setErro((e as Error).message); });
    api.erpSyncStatus().then((s) => setSync({ atualizado_em: s.estoque.atualizado_em, agora: s.agora, itens: s.estoque.itens, ponteVersao: s.ponte_versao || null })).catch(() => {});
    api.erpKitAlertas().then((r) => setAlertas(r.alertas || [])).catch(() => {});
    api.erpEstoqueResumo().then((r) => setResumo(r as Resumo)).catch(() => {});
  }
  useEffect(() => { carregar(); }, []);

  const cats = useMemo(() => montar(linhas || []), [linhas]);
  const b = busca.trim().toLowerCase();
  const casa = (m: Modelo) => !b || m.nome.toLowerCase().includes(b) || m.codigos.some((c) => c.toLowerCase().includes(b)) || m.cores.some((c) => c.nome.toLowerCase().includes(b));
  const modelos = cats[categoria].filter(casa);
  const modelo = modelos.find((m) => m.chave === escolhido) || modelos[0] || null;
  // Busca por COR: a grade mostra só as cores que casam; busca por nome/código mostra o modelo inteiro.
  const porNome = !!modelo && (!b || modelo.nome.toLowerCase().includes(b) || modelo.codigos.some((c) => c.toLowerCase().includes(b)));
  const cores = modelo ? (porNome ? modelo.cores : modelo.cores.filter((c) => c.nome.toLowerCase().includes(b))) : [];
  const totalColuna = (k: string) => { const s = vazia(); for (const c of cores) { const x = c.cel.get(k); if (x) juntar(s, x); } return s; };
  const totalCor = (cel: Map<string, Soma>) => { const s = vazia(); for (const x of cel.values()) juntar(s, x); return s; };
  const hq = sync ? haQuanto(sync.atualizado_em, sync.agora) : null;
  const lista = janela === "ruptura" ? resumo?.rupturas || [] : resumo?.baixos || [];

  return (
    <>
      <div className="ds-pagehd">
        <div><div className="ds-crumb">Estoque</div><h1 className="ds-title">Estoque do Syntech <Syn /></h1></div>
        <span className="ds-sp" />
        <button className="ds-btn ds-out" onClick={carregar}>Atualizar</button>
      </div>

      <div className="ds-syncbar">
        <span className="ds-sdot" style={{ background: hq?.cor || "var(--ds-faint)" }} />
        <span><b>{hq?.txt || "consultando…"}</b>{sync ? <span className="ds-sk"> · {num(sync.itens)} saldos{sync.ponteVersao ? ` · ponte v${sync.ponteVersao}` : ""}</span> : null}</span>
        <span className="ds-sp" />
        <span className="rp-ver" role="group" aria-label="O que mostrar na grade">
          <button className={"ds-btn ds-sm " + (ver === "saldo" ? "ds-pri" : "ds-sec")} aria-pressed={ver === "saldo"} onClick={() => trocarVer("saldo")}>Saldo do Syntech</button>
          <button className={"ds-btn ds-sm " + (ver === "disp" ? "ds-pri" : "ds-sec")} aria-pressed={ver === "disp"} onClick={() => trocarVer("disp")}>Disponível para vender</button>
        </span>
        {resumo && <button className="ds-btn ds-sm ds-sec" onClick={() => setJanela("ruptura")}>Ruptura com pedido: <b>{num(resumo.totais.ruptura_com_demanda)}</b></button>}
        {resumo && <button className="ds-btn ds-sm ds-sec" onClick={() => setJanela("baixo")}>Estoque baixo: <b>{num(resumo.totais.baixos)}</b></button>}
        {alertas.length > 0 && <button className="ds-btn ds-sm ds-sec" style={{ color: "var(--ds-red)" }} onClick={() => setJanela("kits")}>Kits com peça faltando: <b>{alertas.length}</b></button>}
      </div>

      {erro && <div className="ds-syncbar" style={{ color: "var(--ds-red)" }}>{erro}</div>}

      <div className="rp-op rp-est">
        <div className="rp-col">
          <div className="rp-ch">Modelos</div>
          <div className="rp-lf">
            <select aria-label="Categoria" value={categoria} onChange={(e) => setCategoria(e.target.value as Categoria)}>
              {CATEGORIAS.map((c) => <option key={c} value={c}>{escrita(c)} ({cats[c].filter(casa).length})</option>)}
            </select>
            <input aria-label="Buscar" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar modelo, código ou cor" />
          </div>
          <div className="rp-body">
            {linhas == null ? <div className="rp-empty">Carregando estoque…</div>
              : modelos.length === 0 ? <div className="rp-empty">Nada encontrado nesta categoria.</div>
              : modelos.map((m) => (
                <button type="button" key={m.chave} className={"rp-mrow" + (modelo?.chave === m.chave ? " on" : "")} onClick={() => setEscolhido(m.chave)} title={m.codigos.join(" · ")}>
                  {escrita(m.nome)}{m.nome !== m.chave && <span className="cd">{m.chave}</span>}<span className="sp" /><span className={"rp-mb" + (val(m.total) > 0 ? " has" : "")}>{num(val(m.total))}</span>
                </button>
              ))}
          </div>
        </div>

        <div className="rp-col mid">
          <div className="rp-ch">{ver === "saldo" ? "Saldo do Syntech" : "Disponível"} | {escrita(modelo?.nome) || "—"}</div>
          <div className="rp-body">
            {!modelo ? <div className="rp-empty">Escolha um modelo à esquerda.</div>
              : cores.length === 0 ? <div className="rp-empty">Sem saldo registrado no Syntech para este modelo.</div>
              : (
                <table className="rp-grid">
                  <thead><tr><th className="corh">Cor</th>{modelo.colunas.map((c) => <th key={c.k}>{escrita(c.peca)}<br />{c.medida}{[...c.codigos].sort().map((x) => <span className="cod" key={x}>{x}</span>)}</th>)}<th>Total</th></tr></thead>
                  <tbody>{cores.map((cc) => { const t = totalCor(cc.cel); return (
                    <tr key={cc.nome}><td className="cor">{escrita(cc.nome)}</td>
                      {modelo.colunas.map((c) => {
                        const s = cc.cel.get(c.k);
                        if (!s) return <td key={c.k} className="block" />;
                        return (
                          <td key={c.k} className="cell" title={`Saldo ${s.saldo} · em pedido no Syntech ${s.ped} · em compra no Syntech ${s.comp} · reservado aqui ${s.res} · disponível ${s.disp}`}>
                            <span className={classe(val(s))}>{num(val(s))}</span>
                            {ver === "disp" && s.neg < 0 && <small className="neg">saldo {num(s.saldo)}</small>}
                            {ver === "disp" && s.res > 0 && <small>reservado {num(s.res)}</small>}
                            {s.ped !== 0 && <small className="ped">em pedido {num(s.ped)}</small>}
                            {s.comp !== 0 && <small className="ped">em compra {num(s.comp)}</small>}
                            {s.prod > 0 && <small>produzindo {num(s.prod)}</small>}
                          </td>
                        );
                      })}
                      <td className="cell"><span className={classe(val(t))}>{num(val(t))}</span></td>
                    </tr>); })}
                  </tbody>
                  <tfoot><tr><td className="cor">Total</td>{modelo.colunas.map((c) => <td key={c.k}>{num(val(totalColuna(c.k)))}</td>)}<td>{num(cores.reduce((s, c) => s + val(totalCor(c.cel)), 0))}</td></tr></tfoot>
                </table>
              )}
          </div>
        </div>

        <div className="rp-col">
          <div className="rp-ch">Resumo do modelo</div>
          <div className="rp-body rp-sum">
            {!modelo ? <div className="rp-empty">Nenhum modelo escolhido.</div> : (
              <>
                <div className="rp-sg">
                  <div className="rp-sgh">{escrita(modelo.nome)}</div>
                  <div className="rp-si"><span className="nm">Disponível</span><b>{num(modelo.total.disp)}</b></div>
                  <div className="rp-si"><span className="nm">Saldo no Syntech</span><b className={modelo.total.saldo < 0 ? "neg" : ""}>{num(modelo.total.saldo)}</b></div>
                  {modelo.total.neg < 0 && <div className="rp-si"><span className="nm">Saldos negativos</span><b className="neg">{num(modelo.total.neg)}</b></div>}
                  <div className="rp-si"><span className="nm">Em pedido no Syntech</span><b>{num(modelo.total.ped)}</b></div>
                  <div className="rp-si"><span className="nm">Em compra no Syntech</span><b>{num(modelo.total.comp)}</b></div>
                  <div className="rp-si"><span className="nm">Reservado no nosso sistema</span><b>{num(modelo.total.res)}</b></div>
                  <div className="rp-si"><span className="nm">Em produção</span><b>{num(modelo.total.prod)}</b></div>
                </div>
                <div className="rp-sg">
                  <div className="rp-sgh">Códigos</div>
                  <div className="ds-muted" style={{ fontSize: 12.5 }}>{modelo.codigos.join(" · ")}</div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {janela && (
        <div style={{ position: "fixed", inset: 0, zIndex: 90, display: "flex", alignItems: "center", justifyContent: "center", padding: "24px 16px", background: "rgba(23,37,63,.28)" }}
          onMouseDown={(e) => { if (e.target === e.currentTarget) setJanela(""); }}>
          <div className="ds-win" style={{ position: "relative", width: "min(860px,96vw)", maxHeight: "90vh" }}>
            <div className="ds-win-t"><span className="ds-tt">{janela === "kits" ? "Faltam peças para montar kits" : janela === "ruptura" ? "Ruptura com pedido esperando" : `Estoque baixo (até ${resumo?.limiar_baixo} disponíveis)`}</span>
              <span className="ds-mw"><button className="ds-wc ds-cl" title="Fechar" onClick={() => setJanela("")}>✕</button></span></div>
            <div className="ds-win-body">
              {janela === "kits" ? (
                <table className="ds-itab">
                  <thead><tr><th>Kit</th><th>Cor</th><th className="ds-r">Dá pra montar</th><th>Falta</th><th>Sobrando</th></tr></thead>
                  <tbody>{alertas.map((a, i) => <tr key={i}><td className="ds-ref">{a.kit}</td><td>{escrita(a.cor)}</td><td className="ds-r">{a.montaveis}</td><td style={{ color: "var(--ds-red)" }}>{a.faltando}</td><td>{a.sobrando.map((s) => `${s.qtd} ${s.peca}`).join(" · ")}</td></tr>)}</tbody>
                </table>
              ) : lista.length === 0 ? <div className="ds-muted" style={{ padding: 24, textAlign: "center" }}>Nenhum item aqui.</div> : (
                <table className="ds-itab">
                  <thead><tr><th>Produto</th><th>Tamanho</th><th>Cor</th><th className="ds-r">Saldo</th><th className="ds-r">Reservado</th><th className="ds-r">Disponível</th></tr></thead>
                  <tbody>{lista.map((l, i) => <tr key={i}><td className="ds-ref">{escrita(l.produto) || l.ref || "—"}{l.ref && l.ref !== l.produto ? <span className="ds-muted"> {l.ref}</span> : null}</td><td>{l.medida || l.codigo_tamanho || l.tamanho || "—"}</td><td>{escrita(l.cor) || "—"}</td><td className="ds-r">{num(Number(l.saldo) || 0)}</td><td className="ds-r">{num(Number(l.reservado) || 0)}</td><td className="ds-r">{num(Number(l.disponivel) || 0)}</td></tr>)}</tbody>
                </table>
              )}
            </div>
            <div className="ds-win-foot"><span className="ds-sp" /><button className="ds-btn ds-sm ds-pri" onClick={() => setJanela("")}>Fechar</button></div>
          </div>
        </div>
      )}
    </>
  );
}
