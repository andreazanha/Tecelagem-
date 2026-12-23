// Serviços de costura: vínculo com produtos (um ou vários) e correção de romaneio emitido. Só usa o Design System.
import { escrita } from "../../../src/escrita";
import { useEffect, useState } from "react";
import { api, type Costura, type ProdutoServicos, type CorrecaoDados } from "../api";
import { dialog } from "../ds/dialog";
import { brl, dthora } from "../romaneiosUtil";
import ClienteNome from "./ClienteNome";

const falhou = (e: unknown) => dialog.erro("Não foi possível concluir", (e as Error).message);

/** `refs` = produtos fixos (aba do produto / aviso do envio). Sem `refs` = tela de configuração, com filtros. */
export function ServicosDeProdutos({ refs }: { refs?: string[] }) {
  const [servicos, setServicos] = useState<Costura[]>([]);
  const [produtos, setProdutos] = useState<ProdutoServicos[] | null>(null);
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<"todos" | "com" | "sem" | "isento">("todos");
  const [producao, setProducao] = useState(false);
  const [marcados, setMarcados] = useState<string[]>([]);
  const [escolha, setEscolha] = useState<Record<string, string>>({}); // serviço → valor digitado ("" = o do cadastro)
  const [salvando, setSalvando] = useState(false);
  const [tamanho, setTamanho] = useState(""); // "" = todos os tamanhos da referência
  const chave = (refs || []).join("|");

  const carregar = async () => {
    try {
      if (!refs) return setProdutos(await api.produtosServicos({ busca, filtro, producao }));
      const alvo = refs.map((r) => r.trim().toUpperCase());
      const achados = await Promise.all(alvo.map((r) => api.produtosServicos({ ref: r }).then((x) => x[0] || { ref: r, nome: null, servicos: [] })));
      setProdutos(achados);
      setMarcados(achados.length === 1 ? alvo : []); // com vários, a pessoa marca um por vez (cada um tem o seu serviço)
      if (achados.length === 1) setEscolha(Object.fromEntries(achados[0].servicos.map((s) => [s.nome, s.valor == null ? "" : String(s.valor)])));
    } catch (e) { await falhou(e); }
  };
  useEffect(() => { api.listarCostura().then(setServicos).catch(falhou); }, []);
  useEffect(() => { const t = setTimeout(carregar, 250); return () => clearTimeout(t); }, [busca, filtro, producao, chave]); // eslint-disable-line react-hooks/exhaustive-deps
  // ao mudar o filtro, nada fica marcado "escondido"
  useEffect(() => { if (!refs) setMarcados([]); }, [busca, filtro, producao]); // eslint-disable-line react-hooks/exhaustive-deps

  const lista = produtos || [];
  const unico = marcados.length === 1 ? lista.find((p) => p.ref === marcados[0]) : undefined;
  const tamanhosDoUnico = unico?.tamanhos || [];
  useEffect(() => { setTamanho(""); }, [marcados.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  // ao escolher um tamanho, mostra o que já está configurado só para ele
  useEffect(() => {
    if (!unico) return;
    const lista2 = tamanho ? (unico.porTamanho || []).filter((x) => x.tamanho === tamanho) : unico.servicos.map((s) => ({ nome: s.nome, valor: s.valor }));
    setEscolha(Object.fromEntries(lista2.map((s) => [s.nome, s.valor == null ? "" : String(s.valor)])));
  }, [tamanho]); // eslint-disable-line react-hooks/exhaustive-deps
  const marcar = (r: string) => setMarcados((m) => (m.includes(r) ? m.filter((x) => x !== r) : [...m, r]));
  const valorDe = (v: { nome: string; valor?: number | null }) => v.valor ?? servicos.find((s) => s.nome === v.nome)?.valor ?? 0;
  const porTam = (p: ProdutoServicos) => (p.porTamanho || []).map((s) => <span key={s.tamanho + s.nome} className="srv-tag">{s.tamanho}: {s.nome} <b>{brl(valorDe(s))}</b></span>);
  const vinculados = (p: ProdutoServicos) => p.servicos.length || p.porTamanho?.length
    ? <>{p.servicos.map((s) => <span key={s.nome} className="srv-tag">{s.nome} <b>{brl(valorDe(s))}</b>{s.valor != null ? " (próprio)" : ""}</span>)}{porTam(p)}</>
    : p.isento ? <span className="srv-tag">Sem serviço remunerado</span> : <span className="srv-falta">Não configurado</span>;

  async function salvar(modo: "substituir" | "acrescentar" | "remover") {
    if (!marcados.length) return void dialog.alerta("Marque pelo menos um produto.");
    const sel = Object.entries(escolha).map(([nome, valor]) => ({ nome, valor: valor === "" ? null : Number(valor) }));
    if (modo !== "remover" && !sel.length) return void dialog.alerta("Marque pelo menos um serviço.");
    const nomes = sel.map((x) => x.nome).join(", ");
    const alvoTxt = tamanho ? ` (somente o tamanho ${tamanho})` : "";
    const texto = alvoTxt + " " + (modo === "remover" ? (sel.length ? `Tirar ${nomes} de ${marcados.length} produto(s).` : `${marcados.length} produto(s) ficam sem nenhum serviço de costura.`)
      : modo === "acrescentar" ? `${marcados.length} produto(s) recebem ${nomes}. Os outros vínculos continuam.`
      : `${marcados.length} produto(s) passam a usar somente: ${nomes}.`);
    if (!(await dialog.confirmar({ titulo: modo === "remover" ? "Remover vínculos" : "Vincular serviços", okLabel: "Confirmar", texto }))) return;
    setSalvando(true);
    try { await api.salvarProdutosServicos(marcados, sel, modo, tamanho); if (!tamanho) setEscolha({}); await carregar(); dialog.sucesso("Salvo", "Vale para os próximos romaneios. Os já emitidos não mudam."); } catch (e) { await falhou(e); } finally { setSalvando(false); }
  }

  async function isentar() {
    if (!marcados.length) return void dialog.alerta("Marque pelo menos um produto.");
    if (!(await dialog.confirmar({ titulo: "Sem serviço remunerado", okLabel: "Confirmar", texto: `${marcados.length} produto(s) passam a NÃO ter serviço pago à costureira. Os vínculos atuais são retirados.` }))) return;
    setSalvando(true);
    try { await api.salvarProdutosServicos(marcados, [], "isentar"); setEscolha({}); await carregar(); dialog.sucesso("Salvo", "Vale para os próximos romaneios. Os já emitidos não mudam."); } catch (e) { await falhou(e); } finally { setSalvando(false); }
  }

  const painelServicos = (
    <div>
      {tamanhosDoUnico.length > 0 && (
        <label className="srv-tam">Vale para
          <select value={tamanho} onChange={(e) => setTamanho(e.target.value)}>
            <option value="">Todos os tamanhos</option>
            {tamanhosDoUnico.map((t) => <option key={t} value={t}>Só o tamanho {t}</option>)}
          </select>
        </label>
      )}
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
      <div className="srv-botoes">
        <button type="button" className="ds-btn ds-sec" disabled={salvando} onClick={() => salvar("remover")}>{Object.keys(escolha).length ? "Remover estes" : "Remover todos"}</button>
        <button type="button" className="ds-btn ds-sec" disabled={salvando || !!tamanho} title={tamanho ? "Vale para a referência toda" : undefined} onClick={isentar}>Sem serviço remunerado</button>
        <button type="button" className="ds-btn ds-sec" disabled={salvando} onClick={() => salvar("acrescentar")}>Acrescentar</button>
        <button type="button" className="ds-btn ds-pri" disabled={salvando} onClick={() => salvar("substituir")}>{salvando ? "Salvando…" : "Substituir"}</button>
      </div>
    </div>
  );

  const todosMarcados = lista.length > 0 && marcados.length === lista.length;
  return (
    <div className="srv-vinc">
      <p className="ds-muted">O romaneio cobra somente o que estiver vinculado ao produto. Romaneios e pagamentos já emitidos não mudam.</p>
      {!refs && (
        <div className="srv-filtros">
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Procurar por nome ou referência…" />
          <select value={filtro} onChange={(e) => setFiltro(e.target.value as "todos" | "com" | "sem" | "isento")}>
            <option value="todos">Todos os produtos</option>
            <option value="sem">Não configurados</option>
            <option value="com">Com serviços</option>
            <option value="isento">Sem serviço remunerado</option>
          </select>
          <label className="srv-check"><input type="checkbox" checked={producao} onChange={(e) => setProducao(e.target.checked)} /> Só em produção</label>
          <span className="ds-muted">{produtos ? `${lista.length}${lista.length >= 300 ? "+" : ""} produto(s) · ${marcados.length} marcado(s)` : "Carregando…"}</span>
        </div>
      )}
      <div className={refs ? "srv-cols" : "srv-tela"}>
        {refs ? (
          <div>
            <div className="ds-pw-lbl">Produtos · {marcados.length} marcado(s)</div>
            <div className="srv-lista">
              {lista.map((p) => (
                <label key={p.ref}>
                  <input type="checkbox" checked={marcados.includes(p.ref)} onChange={() => marcar(p.ref)} />
                  <span><b className="ds-cod">{p.ref}</b> {p.nome}<small>{vinculados(p)}</small></span>
                </label>
              ))}
            </div>
          </div>
        ) : (
          <div className="srv-tab">
            <table className="ds-rt">
              <thead><tr><th><input type="checkbox" checked={todosMarcados} title="marcar todos da lista" onChange={() => setMarcados(todosMarcados ? [] : lista.map((p) => p.ref))} /></th><th>Referência</th><th>Produto</th><th>Tipo</th><th>Serviços e valores</th></tr></thead>
              <tbody>
                {lista.map((p) => (
                  <tr key={p.ref} onClick={() => marcar(p.ref)}>
                    <td><input type="checkbox" checked={marcados.includes(p.ref)} onChange={() => marcar(p.ref)} onClick={(e) => e.stopPropagation()} /></td>
                    <td className="ds-cod">{p.ref}</td>
                    <td>{p.nome}{p.pedidos && <small className="srv-info">Em produção: {p.pedidos} · {p.clientes}</small>}</td>
                    <td>{p.tipo || "—"}</td>
                    <td>{vinculados(p)}</td>
                  </tr>
                ))}
                {produtos && !lista.length && <tr><td colSpan={5} className="ds-muted">Nenhum produto com esse filtro.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
        {painelServicos}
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
  const [previa, setPrevia] = useState<Awaited<ReturnType<typeof api.recalcularRomaneio>> | null>(null);
  async function recalcular() {
    try { setPrevia(await api.recalcularRomaneio(id)); } catch (e) { await falhou(e); }
  }
  function usarPrevia() {
    if (!previa) return;
    setLinhas(previa.servicos.map((s) => ({ nome: s.nome, qtd: s.qtd, valorUnit: s.valorUnit })));
    setPrevia(null);
  }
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
      <div className="ds-pw defr-janela srv-janela" role="dialog" aria-modal="true" aria-label="Corrigir serviços e valores">
        <div className="ds-pw-t"><span className="ds-pw-tt">Corrigir serviços e valores{d ? " · Romaneio " + d.numero : ""}</span><button type="button" className="ds-pw-x" title="fechar" onClick={onFechar}>✕</button></div>
        {d && <div className="ds-pw-sub"><b><ClienteNome c={d} linha /></b> · {d.costureira || "—"} · <b>{d.total_pecas}</b> peças enviadas (não mudam){d.pago ? <> · <b>já pago</b></> : null}</div>}
        <div className="ds-pw-b">
          {!d ? <div className="tnv-vaz2">Carregando…</div> : (
            <>
              {d.pago && !d.podeFinanceiro && <div className="ds-rmsg er">Este romaneio já foi pago. Só o administrador lança a correção financeira.</div>}
              {!!d.produtos?.length && (
                <table className="ds-rt">
                  <thead><tr><th>Referência</th><th>Produto</th><th>Tamanho</th><th className="n">Enviadas</th></tr></thead>
                  <tbody>{d.produtos.map((p, i) => <tr key={i}><td className="ds-cod">{p.ref || "—"}</td><td>{escrita(p.produto)}</td><td>{p.tamanho || "—"}</td><td className="n">{p.qtd}</td></tr>)}</tbody>
                </table>
              )}
              <div className="ds-pw-lbl">Serviços cobrados (original {brl(d.total_valor)})</div>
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
              <div className="srv-botoes">
                <button type="button" className="ds-btn ds-sm ds-sec" onClick={() => setLinhas((x) => [...x, { nome: "", qtd: 1, valorUnit: 0 }])}>Adicionar serviço</button>
                <button type="button" className="ds-btn ds-sm ds-sec" onClick={recalcular}>Recalcular pelos serviços cadastrados nos produtos</button>
              </div>
              {previa && (
                <div className="srv-pend">
                  <div className="srv-pend-t">Prévia pelo cadastro dos produtos (nada foi salvo)</div>
                  {previa.pendencias.length > 0 ? (
                    <p>Não dá para recalcular: {previa.pendencias.map((p) => [p.ref, p.tamanhos.join(", ")].filter(Boolean).join(" ")).join("; ")} ainda sem serviço configurado.</p>
                  ) : (
                    <>
                      <table className="ds-rt"><thead><tr><th>Serviço</th><th className="n">Qtd</th><th className="n">Vl Unit.</th><th className="n">Vl Total</th></tr></thead>
                        <tbody>{previa.servicos.map((s, i) => <tr key={i}><td>{s.nome}</td><td className="n">{s.qtd}</td><td className="n">{brl(s.valorUnit)}</td><td className="n">{brl(s.total)}</td></tr>)}</tbody></table>
                      <p>Original <b>{brl(previa.original)}</b> → pelo cadastro <b>{brl(previa.totalValor)}</b> · diferença <b>{brl(previa.diferenca)}</b></p>
                      <button type="button" className="ds-btn ds-sm ds-pri" onClick={usarPrevia}>Usar estes serviços</button>
                    </>
                  )}
                </div>
              )}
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
