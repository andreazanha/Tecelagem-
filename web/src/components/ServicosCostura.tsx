// Serviços de costura: vínculo com produtos (um ou vários) e correção de romaneio emitido. Só usa o Design System.
import { useEffect, useState } from "react";
import { api, type Costura, type ProdutoServicos, type CorrecaoDados } from "../api";
import { dialog } from "../ds/dialog";
import { brl, dthora } from "../romaneiosUtil";

const falhou = (e: unknown) => dialog.erro("Não foi possível concluir", (e as Error).message);

/** `refs` = produtos fixos (aba do produto). Sem `refs`, procura e escolhe vários (configuração em massa). */
export function ServicosDeProdutos({ refs }: { refs?: string[] }) {
  const [servicos, setServicos] = useState<Costura[]>([]);
  const [produtos, setProdutos] = useState<ProdutoServicos[]>([]);
  const [busca, setBusca] = useState("");
  const [marcados, setMarcados] = useState<string[]>([]);
  const [escolha, setEscolha] = useState<Record<string, string>>({}); // serviço → valor digitado ("" = o do cadastro)
  const [salvando, setSalvando] = useState(false);
  const chave = (refs || []).join("|");

  const carregar = () => api.produtosServicos(refs ? "" : busca).then(async (l) => {
    if (!refs) return setProdutos(l);
    const alvo = refs.map((r) => r.trim().toUpperCase());
    const achados = await Promise.all(alvo.map((r) => api.produtosServicos(r).then((x) => x.find((p) => p.ref === r) || { ref: r, nome: null, servicos: [] })));
    setProdutos(achados);
    setMarcados(alvo);
    if (achados.length === 1) setEscolha(Object.fromEntries(achados[0].servicos.map((s) => [s.nome, s.valor == null ? "" : String(s.valor)])));
  }).catch(falhou);
  useEffect(() => { api.listarCostura().then(setServicos).catch(falhou); }, []);
  useEffect(() => { const t = setTimeout(carregar, 250); return () => clearTimeout(t); }, [busca, chave]); // eslint-disable-line react-hooks/exhaustive-deps

  const marcar = (r: string) => setMarcados((m) => (m.includes(r) ? m.filter((x) => x !== r) : [...m, r]));
  async function salvar(limpar: boolean) {
    if (!marcados.length) return void dialog.alerta("Marque pelo menos um produto.");
    const lista = limpar ? [] : Object.entries(escolha).map(([nome, valor]) => ({ nome, valor: valor === "" ? null : Number(valor) }));
    if (!limpar && !lista.length) return void dialog.alerta("Marque pelo menos um serviço.");
    const sim = await dialog.confirmar({ titulo: limpar ? "Remover serviços" : "Vincular serviços", okLabel: "Confirmar", texto: limpar ? `${marcados.length} produto(s) ficam sem nenhum serviço de costura.` : `${marcados.length} produto(s) passam a usar somente: ${lista.map((x) => x.nome).join(", ")}.` });
    if (!sim) return;
    setSalvando(true);
    try { await api.salvarProdutosServicos(marcados, lista); await carregar(); dialog.sucesso("Salvo", "Vale para os próximos romaneios. Os já emitidos não mudam."); } catch (e) { await falhou(e); } finally { setSalvando(false); }
  }

  return (
    <div className="srv-vinc">
      <p className="ds-muted">O romaneio cobra somente o que estiver vinculado ao produto, pelo valor do cadastro.</p>
      {!refs && <div className="ds-field"><label>Procurar produto (referência ou nome)</label><input value={busca} onChange={(e) => setBusca(e.target.value)} /></div>}
      <div className="srv-cols">
        <div>
          <div className="ds-pw-lbl">Produtos {marcados.length ? `· ${marcados.length} marcado(s)` : ""}</div>
          {!refs && produtos.length > 0 && <button type="button" className="defr-link" onClick={() => setMarcados(marcados.length === produtos.length ? [] : produtos.map((p) => p.ref))}>{marcados.length === produtos.length ? "desmarcar todos" : "marcar todos da lista"}</button>}
          <div className="srv-lista">
            {produtos.map((p) => (
              <label key={p.ref}>
                <input type="checkbox" checked={marcados.includes(p.ref)} onChange={() => marcar(p.ref)} />
                <span><b className="ds-cod">{p.ref}</b> {p.nome}<small>{p.servicos.length ? p.servicos.map((s) => `${s.nome}${s.valor != null ? " " + brl(s.valor) : ""}`).join(" + ") : "nenhum serviço"}</small></span>
              </label>
            ))}
            {!produtos.length && <div className="tnv-vaz2">Nenhum produto.</div>}
          </div>
        </div>
        <div>
          <div className="ds-pw-lbl">Serviços (valor em branco = o do cadastro)</div>
          <div className="srv-lista">
            {servicos.filter((s) => s.ativo !== 0).map((s) => {
              const on = s.nome in escolha;
              return (
                <label key={s.nome}>
                  <input type="checkbox" checked={on} onChange={() => setEscolha((x) => { const n = { ...x }; if (on) delete n[s.nome]; else n[s.nome] = ""; return n; })} />
                  <span><b>{s.nome}</b><small>{brl(s.valor)} · {s.natureza === "complementar" ? "complementar" : "principal"}{s.cliente_nome ? " · só " + s.cliente_nome : ""}</small></span>
                  {on && <input className="srv-valor" type="number" min={0} step="0.01" placeholder={String(s.valor)} value={escolha[s.nome]} onChange={(e) => setEscolha((x) => ({ ...x, [s.nome]: e.target.value }))} />}
                </label>
              );
            })}
          </div>
        </div>
      </div>
      <div className="srv-botoes">
        <button type="button" className="ds-btn ds-sec" disabled={salvando} onClick={() => salvar(true)}>Remover serviços</button>
        <button type="button" className="ds-btn ds-pri" disabled={salvando} onClick={() => salvar(false)}>{salvando ? "Salvando…" : "Aplicar aos marcados"}</button>
      </div>
    </div>
  );
}

type Linha = { nome: string; qtd: number; valorUnit: number };

/** "Editar serviços e valores" de um romaneio de costura já emitido. */
export function CorrigirRomaneio({ id, onFechar, onSalvo }: { id: string; onFechar: () => void; onSalvo: () => void }) {
  const [d, setD] = useState<CorrecaoDados | null>(null);
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [servicos, setServicos] = useState<Costura[]>([]);
  const [motivo, setMotivo] = useState("");
  const [salvando, setSalvando] = useState(false);
  useEffect(() => {
    api.correcaoRomaneio(id).then((x) => { setD(x); setLinhas(x.servicos.map((s) => ({ nome: s.nome, qtd: s.qtd, valorUnit: s.valorUnit }))); }).catch(async (e) => { await falhou(e); onFechar(); });
    api.listarCostura().then(setServicos).catch(() => {});
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const total = Math.round(linhas.reduce((t, l) => t + l.qtd * l.valorUnit, 0) * 100) / 100;
  const dif = d ? Math.round((total - d.total_valor) * 100) / 100 : 0;
  const mudar = (i: number, p: Partial<Linha>) => setLinhas((l) => l.map((x, j) => (j === i ? { ...x, ...p } : x)));

  async function salvar() {
    if (!d) return;
    if (motivo.trim().length < 3) return void dialog.alerta("Escreva o motivo da correção.");
    if (d.pago) {
      const sim = await dialog.confirmar({ titulo: "Romaneio já pago", okLabel: "Lançar diferença", texto: dif < 0 ? `Entra um desconto de ${brl(-dif)} no próximo pagamento de ${d.costureira}.` : `Entra um complemento de ${brl(dif)} em "A pagar" de ${d.costureira}.` });
      if (!sim) return;
    }
    setSalvando(true);
    try {
      await api.corrigirRomaneio(id, { linhas, motivo, total_anterior: d.total_valor });
      dialog.sucesso("Romaneio corrigido", d.pago ? "A diferença foi lançada. O pagamento já feito não mudou." : "Valor e PDF atualizados. Pode reimprimir.");
      onSalvo();
    } catch (e) { await falhou(e); } finally { setSalvando(false); }
  }

  return (
    <div className="ds-dlg-bg" onMouseDown={(e) => { if (e.target === e.currentTarget && !salvando) onFechar(); }}>
      <div className="ds-pw defr-janela srv-janela" role="dialog" aria-modal="true" aria-label="Editar serviços e valores">
        <div className="ds-pw-t"><span className="ds-pw-tt">Editar serviços e valores{d ? " · Romaneio " + d.numero : ""}</span><button type="button" className="ds-pw-x" title="fechar" onClick={onFechar}>✕</button></div>
        {d && <div className="ds-pw-sub"><b>{d.cliente || "—"}</b> · {d.costureira || "—"} · <b>{d.total_pecas}</b> peças enviadas (não mudam){d.pago ? <> · <b>já pago</b></> : null}</div>}
        <div className="ds-pw-b">
          {!d ? <div className="tnv-vaz2">Carregando…</div> : (
            <>
              {d.pago && !d.podeFinanceiro && <div className="ds-rmsg er">Este romaneio já foi pago. Só o administrador lança a correção financeira.</div>}
              <table className="ds-rt">
                <thead><tr><th>Serviço</th><th className="n">Qtd</th><th className="n">Vl Unit.</th><th className="n">Vl Total</th><th></th></tr></thead>
                <tbody>
                  {linhas.map((l, i) => (
                    <tr key={i}>
                      <td>
                        <select value={l.nome} onChange={(e) => mudar(i, { nome: e.target.value, valorUnit: servicos.find((s) => s.nome === e.target.value)?.valor ?? l.valorUnit })}>
                          {!servicos.some((s) => s.nome === l.nome) && <option value={l.nome}>{l.nome || "— escolher —"}</option>}
                          {servicos.map((s) => <option key={s.nome} value={s.nome}>{s.nome}</option>)}
                        </select>
                      </td>
                      <td className="n"><input className="n" type="number" min={1} max={d.total_pecas || undefined} value={l.qtd || ""} onChange={(e) => mudar(i, { qtd: Number(e.target.value) })} /></td>
                      <td className="n"><input className="n" type="number" min={0} step="0.01" value={l.valorUnit} onChange={(e) => mudar(i, { valorUnit: Number(e.target.value) })} /></td>
                      <td className="n b">{brl(l.qtd * l.valorUnit)}</td>
                      <td><button type="button" className="ds-rx" title="Remover" onClick={() => setLinhas((x) => x.filter((_, j) => j !== i))}>✕</button></td>
                    </tr>
                  ))}
                  <tr className="ds-tot"><td colSpan={3}>TOTAL</td><td className="n">{brl(total)}</td><td></td></tr>
                </tbody>
              </table>
              <button type="button" className="ds-btn ds-sm ds-sec" onClick={() => setLinhas((x) => [...x, { nome: "", qtd: 1, valorUnit: 0 }])}>Adicionar serviço</button>
              <p className="srv-resumo">Antes <b>{brl(d.total_valor)}</b> → depois <b>{brl(total)}</b>{dif ? <> · diferença <b>{brl(dif)}</b></> : null}</p>
              <div className="ds-field"><label>Motivo da correção</label><input value={motivo} onChange={(e) => setMotivo(e.target.value)} /></div>
              {d.historico.length > 0 && (
                <div className="defr-hist">{d.historico.map((h, n) => <div key={n}>{dthora(h.criado_em)} · {h.usuario || "—"} · {brl(h.antes_valor)} → {brl(h.depois_valor)} · {h.motivo}{h.financeiro ? " · " + h.financeiro : ""}</div>)}</div>
              )}
            </>
          )}
        </div>
        <div className="ds-df">
          <button className="ds-btn ds-sec" disabled={salvando} onClick={onFechar}>Cancelar</button>
          <button className="ds-btn ds-pri" disabled={salvando || !d || !linhas.length || (d.pago && (!d.podeFinanceiro || !dif))} onClick={salvar}>{salvando ? "Salvando…" : "Salvar correção"}</button>
        </div>
      </div>
    </div>
  );
}
