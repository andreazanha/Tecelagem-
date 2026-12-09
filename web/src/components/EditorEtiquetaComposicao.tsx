import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { dialog } from "../ds/dialog";
import { ajustarFaces, ampliar, CSS_COMPOSICAO, BLOCO_ROTULO, dimsEtq, GRUPOS, ORIGENS, type BlocoCfg, type BlocoId, type DadosEtq, type MarcaEtq, type ModeloComp } from "../etiquetaComposicao";

// Editor da etiqueta de COMPOSIÇÃO (aba dentro de "Configurar etiquetas"): opções à esquerda, prévia ao vivo e grande à direita.
// Tudo que se muda aparece na hora na prévia; nada é gravado até clicar em "Salvar modelo". Só o administrador chega aqui.
type Props = {
  mc: ModeloComp; setMc: (m: ModeloComp) => void; sujo: boolean;
  marcas: MarcaEtq[]; marcaSel: string; setMarcaSel: (id: string) => void; limiarSel: number | null; setLimiarSel: (n: number | null) => void;
  exemplos: { rotulo: string; e: DadosEtq }[];
  htmlComp: (e: DadosEtq, guia: boolean, marcador?: string) => string;
  medidaUso: { w: number; l: number; modo: "face" | "fita" }; medidaOk: boolean;
  onSalvar: () => void; onPadrao: () => void; onTeste: (e: DadosEtq) => void; onFechar: () => void; carregarMarcas: () => void;
};
const Seta = ({ cima }: { cima: boolean }) => <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round"><path d={cima ? "M6 15l6-6 6 6" : "M6 9l6 6 6-6"} /></svg>;
const SIM_ROTULO = "Símbolos de cuidado";

export function EditorEtiquetaComposicao(p: Props) {
  const { mc, setMc } = p;
  const [sel, setSel] = useState<BlocoId>("composicao");
  const [ex, setEx] = useState(0);
  const [zoom, setZoom] = useState<number | null>(null); // null = ajustar ao painel
  const [box, setBox] = useState({ w: 520, h: 520 });
  const [marcasAbertas, setMarcasAbertas] = useState(false);
  const [nm, setNm] = useState<{ id?: string; nome: string; doc: string; cli: string; razao: string; cnpj: string; file: File | null }>({ nome: "", doc: "", cli: "", razao: "", cnpj: "", file: null });
  const painel = useRef<HTMLDivElement | null>(null);
  const grade = useRef<HTMLDivElement | null>(null);
  const campos = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = painel.current; if (!el) return;
    const med = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    med(); const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(med) : null; ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  const d = dimsEtq({ ...mc, medida: p.medidaUso }, p.medidaUso);
  const zFit = Math.max(0.6, Math.min((box.w - 28) / (d.pw * 3.7795), (box.h - 28) / (d.ph * 3.7795), 8));
  const z = zoom ?? zFit;
  const dados = p.exemplos[Math.min(ex, p.exemplos.length - 1)]?.e || { composicao: null, modelo: "", tamanho: null };
  const html = ampliar(p.htmlComp(dados, true, p.medidaOk ? undefined : "EXEMPLO"), d, z);
  // Depois de cada desenho: encolhe o que não cabe e destaca a linha escolhida.
  useEffect(() => {
    const g = grade.current; if (!g) return;
    ajustarFaces(g);
    g.querySelectorAll<HTMLElement>("[data-b]").forEach((n) => { n.style.outline = n.dataset.b === sel ? "1.5px dashed #0f766e" : "none"; n.style.outlineOffset = "1px"; n.style.cursor = "pointer"; });
  });
  const clicouPrev = (e: React.MouseEvent) => { const t = (e.target as HTMLElement).closest("[data-b]") as HTMLElement | null; if (t?.dataset.b) { setSel(t.dataset.b as BlocoId); window.setTimeout(() => { const e = campos.current, p = e?.parentElement?.parentElement; if (e && p) p.scrollTo({ top: Math.max(0, p.scrollTop + e.getBoundingClientRect().top - p.getBoundingClientRect().top - 12), behavior: "smooth" }); }, 30); } };
  const c = mc.blocos[sel];
  const setB = (id: BlocoId, patch: Partial<BlocoCfg>) => setMc({ ...mc, blocos: { ...mc.blocos, [id]: { ...mc.blocos[id], ...patch } } });
  const mover = (id: BlocoId, dir: -1 | 1) => { const o = [...mc.ordem]; const i = o.indexOf(id), j = i + dir; if (j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j], o[i]]; setMc({ ...mc, ordem: o }); };
  const med = (k: "w" | "l", v: string) => setMc({ ...mc, medida: { ...mc.medida, [k]: Math.max(0, Number(v) || 0) } });
  const num = (v: string, mn: number, mx: number, def: number) => { const n = Number(v); return Number.isFinite(n) && v !== "" ? Math.min(mx, Math.max(mn, n)) : def; };
  const marca = p.marcas.find((m) => m.id === p.marcaSel);
  const limiarAtual = p.limiarSel ?? (p.marcaSel === "bigtricot" ? mc.limiar : marca?.limiar ?? 140);
  async function gravarMarca() {
    if (!nm.nome.trim()) { dialog.avisar("Dê um nome à marca."); return; }
    const fd = new FormData(); fd.append("nome", nm.nome); fd.append("cliente_doc", nm.doc); fd.append("cliente_nome", nm.cli); fd.append("fornecedor_razao", nm.razao); fd.append("fornecedor_cnpj", nm.cnpj);
    if (nm.id) fd.append("id", nm.id); if (nm.file) fd.append("file", nm.file);
    try { await api.salvarMarcaEtiqueta(fd); setNm({ nome: "", doc: "", cli: "", razao: "", cnpj: "", file: null }); p.carregarMarcas(); } catch { dialog.erro("Não consegui salvar a marca (imagem PNG/JPG até 5 MB)."); }
  }
  const temTexto = sel !== "logo" && sel !== "simbolos";
  const rotTexto: Record<string, string> = { produzido: "Texto", razao: "Texto antes da razão social", cnpj: "Texto antes do CNPJ", composicao: "Texto antes da composição (vem do Syntech)", tamanho: "Texto antes do tamanho", origem: "Texto", cuidados: "Texto de cuidados" };

  return (
    <>
      <div className="ec-body">
        <div className="ec-esq">
          <div className="ec-sec"><div className="ec-t">Tamanho da etiqueta</div>
            <div className="ec-g3">
              <div className="ds-field"><label>Largura (mm)</label><input type="number" min={0} step={0.5} value={mc.medida.w || ""} onChange={(e) => med("w", e.target.value)} /></div>
              <div className="ds-field"><label>Comprimento (mm)</label><input type="number" min={0} step={0.5} value={mc.medida.l || ""} onChange={(e) => med("l", e.target.value)} /></div>
              <div className="ds-field"><label>Colunas no rolo</label><select value={mc.colunas} onChange={(e) => setMc({ ...mc, colunas: Number(e.target.value) })}><option value={1}>1 coluna</option><option value={2}>2 colunas</option><option value={3}>3 colunas</option></select></div>
              <div className="ds-field"><label>O comprimento é</label><select value={mc.medida.modo} onChange={(e) => setMc({ ...mc, medida: { ...mc.medida, modo: e.target.value as "face" | "fita" } })}><option value="fita">da fita inteira</option><option value="face">de cada face</option></select></div>
              <div className="ds-field"><label>Posição</label><select value={mc.orientacao} onChange={(e) => setMc({ ...mc, orientacao: Number(e.target.value) === 90 ? 90 : 0 })}><option value={0}>Em pé</option><option value={90}>Deitada</option></select></div>
              <div className="ds-field"><label>Dobra (%)</label><input type="number" min={20} max={80} value={mc.dobra} onChange={(e) => setMc({ ...mc, dobra: num(e.target.value, 20, 80, 50) })} /></div>
              <div className="ds-field"><label>Margem de costura (mm)</label><input type="number" min={0} max={20} step={0.5} value={mc.costura} onChange={(e) => setMc({ ...mc, costura: num(e.target.value, 0, 20, 0) })} /></div>
              <label className="et-chk ec-s2"><input type="checkbox" checked={mc.espelhar} onChange={(e) => setMc({ ...mc, espelhar: e.target.checked })} /> Repetir o mesmo conteúdo nas duas pontas</label>
              <label className="et-chk ec-s2"><input type="checkbox" checked={mc.guia} onChange={(e) => setMc({ ...mc, guia: e.target.checked })} /> Imprimir a linha de dobra</label>
            </div>
            {!p.medidaOk && <div className="et-info"><b>Falta a medida.</b> A prévia usa um tamanho de exemplo.</div>}
          </div>

          <div className="ec-sec"><div className="ec-t">Linhas da etiqueta <span className="ec-dica">clique numa linha aqui ou na prévia</span></div>
            <div className="ec-lista">
              {mc.ordem.map((id, i) => (
                <div key={id} className={"ec-lin" + (sel === id ? " on" : "") + (mc.blocos[id].on ? "" : " off")} onClick={() => setSel(id)}>
                  <input type="checkbox" title="Mostrar na etiqueta" checked={mc.blocos[id].on} onClick={(e) => e.stopPropagation()} onChange={(e) => setB(id, { on: e.target.checked })} />
                  <span className="ec-nome">{id === "simbolos" ? SIM_ROTULO : BLOCO_ROTULO[id]}</span>
                  <button className="ec-sb" title="Subir" disabled={i === 0} onClick={(e) => { e.stopPropagation(); mover(id, -1); }}><Seta cima /></button>
                  <button className="ec-sb" title="Descer" disabled={i === mc.ordem.length - 1} onClick={(e) => { e.stopPropagation(); mover(id, 1); }}><Seta cima={false} /></button>
                </div>
              ))}
            </div>
            <div ref={campos} className="ec-camp">
              <div className="ec-t2">{sel === "simbolos" ? SIM_ROTULO : BLOCO_ROTULO[sel]}</div>
              <div className="ec-g3">
                {temTexto && (sel === "origem" ? (
                  <div className="ds-field ec-s3"><label>{rotTexto[sel]}</label><input list="ec-origens" value={c.texto} onChange={(e) => setB(sel, { texto: e.target.value })} /><datalist id="ec-origens">{ORIGENS.map((o) => <option key={o} value={o} />)}</datalist></div>
                ) : sel === "cuidados" ? (
                  <div className="ds-field ec-s3"><label>{rotTexto[sel]}</label><textarea rows={2} value={c.texto} onChange={(e) => setB(sel, { texto: e.target.value })} /></div>
                ) : (
                  <div className="ds-field ec-s3"><label>{rotTexto[sel]}</label><input value={c.texto} onChange={(e) => setB(sel, { texto: e.target.value })} /></div>
                ))}
                {sel === "tamanho" && <div className="ds-field ec-s3"><label>O que mostrar</label><select value={c.fmt} onChange={(e) => setB(sel, { fmt: e.target.value as "tamanho" | "modelo_tamanho" })}><option value="tamanho">Só o tamanho</option><option value="modelo_tamanho">Modelo e tamanho</option></select></div>}
                <div className="ds-field"><label>Alinhamento</label>
                  <div className="et-seg" role="group" aria-label="Alinhamento">{(["e", "c", "d"] as const).map((a) => <button key={a} className={c.align === a ? "on" : ""} aria-pressed={c.align === a} onClick={() => setB(sel, { align: a })}>{a === "e" ? "Esquerda" : a === "c" ? "Centro" : "Direita"}</button>)}</div>
                </div>
                {sel === "logo" ? (
                  <div className="ds-field ec-s2"><label>Tamanho do logo: <b>{c.larg}%</b> da largura</label><input type="range" min={10} max={100} value={c.larg} onChange={(e) => setB(sel, { larg: Number(e.target.value) })} /></div>
                ) : sel === "simbolos" ? null : (
                  <>
                    <div className="ds-field"><label>Tamanho da letra</label>
                      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                        <label className="et-chk"><input type="checkbox" checked={c.fs === 0} onChange={(e) => setB(sel, { fs: e.target.checked ? 0 : 7 })} /> Automático</label>
                        {c.fs > 0 && <input type="number" min={3} max={30} step={0.5} value={c.fs} style={{ width: 70 }} onChange={(e) => setB(sel, { fs: num(e.target.value, 3, 30, 7) })} />}
                        {c.fs > 0 && <span className="ec-dica">pt</span>}
                      </div>
                    </div>
                    <div className="ds-field"><label>Letra</label>
                      <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                        <label className="et-chk"><input type="checkbox" checked={c.neg} onChange={(e) => setB(sel, { neg: e.target.checked })} /> Negrito</label>
                        <select value={c.caixa} onChange={(e) => setB(sel, { caixa: e.target.value as BlocoCfg["caixa"] })}><option value="normal">Como veio</option><option value="alta">CAIXA ALTA</option><option value="baixa">caixa baixa</option></select>
                      </div>
                    </div>
                  </>
                )}
                <div className="ds-field"><label>Espaço antes (mm)</label><input type="number" min={0} max={15} step={0.5} value={c.antes} onChange={(e) => setB(sel, { antes: num(e.target.value, 0, 15, 0) })} /></div>
                <div className="ds-field"><label>Espaço depois (mm)</label><input type="number" min={0} max={15} step={0.5} value={c.depois} onChange={(e) => setB(sel, { depois: num(e.target.value, 0, 15, 0) })} /></div>
                {!mc.espelhar && <div className="ds-field"><label>Em qual face</label><select value={c.face} onChange={(e) => setB(sel, { face: e.target.value as "externa" | "interna" })}><option value="externa">Face de fora</option><option value="interna">Face de dentro</option></select></div>}
                <label className="et-chk ec-s3"><input type="checkbox" checked={c.on} onChange={(e) => setB(sel, { on: e.target.checked })} /> Mostrar esta linha</label>
              </div>
            </div>
          </div>

          <div className="ec-sec"><div className="ec-t">Símbolos de cuidado</div>
            <div className="ec-g3">
              {GRUPOS.map((g) => (
                <div key={g.id} className="ds-field"><label>{g.nome}</label>
                  <select value={mc.simbolos[g.id]} onChange={(e) => setMc({ ...mc, simbolos: { ...mc.simbolos, [g.id]: e.target.value } })}>{g.opcoes.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}</select></div>
              ))}
            </div>
          </div>

          <div className="ec-sec"><div className="ec-t">Letra e fornecedor</div>
            <div className="ec-g3">
              <div className="ds-field"><label>Tipo de letra</label><select value={mc.fonte} onChange={(e) => setMc({ ...mc, fonte: e.target.value as ModeloComp["fonte"] })}><option value="condensada">Condensada (como a da foto)</option><option value="normal">Normal</option><option value="serifa">Com serifa</option></select></div>
              <div className="ds-field ec-s2"><label>Razão social (fornecedor)</label><input value={mc.fornecedor.razao} onChange={(e) => setMc({ ...mc, fornecedor: { ...mc.fornecedor, razao: e.target.value } })} /></div>
              <div className="ds-field"><label>CNPJ (só números)</label><input value={mc.fornecedor.cnpj} onChange={(e) => setMc({ ...mc, fornecedor: { ...mc.fornecedor, cnpj: e.target.value.replace(/\D/g, "").slice(0, 14) } })} /></div>
            </div>
          </div>

          <div className="ec-sec"><div className="ec-t">Marca e logo</div>
            <div className="ec-g3">
              <div className="ds-field"><label>Marca da prévia</label><select value={p.marcaSel} onChange={(e) => { p.setMarcaSel(e.target.value); p.setLimiarSel(null); }}>{p.marcas.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}</select></div>
              <div className="ds-field ec-s2"><label>Corte do preto e branco do logo: <b>{limiarAtual}</b></label><input type="range" min={30} max={250} value={limiarAtual} onChange={(e) => p.setLimiarSel(Number(e.target.value))} /></div>
            </div>
            <button className="ds-btn ds-sm ds-sec" onClick={() => setMarcasAbertas((v) => !v)}>{marcasAbertas ? "Esconder marcas de clientes" : "Cadastrar marcas de clientes"}</button>
            {marcasAbertas && (
              <div style={{ marginTop: 8 }}>
                <div className="et-marcas">{p.marcas.map((m) => (
                  <div key={m.id} className="et-preset"><span>{m.nome}{m.padrao ? " (fixa)" : m.cliente_nome ? " · " + m.cliente_nome : ""}</span>
                    {!m.padrao && <><button className="ds-btn ds-sm ds-sec" onClick={() => setNm({ id: m.id, nome: m.nome, doc: m.cliente_doc || "", cli: m.cliente_nome || "", razao: m.fornecedor_razao || "", cnpj: m.fornecedor_cnpj || "", file: null })}>Editar</button>
                      <button className="ds-btn ds-sm ds-sec" onClick={async () => { if (await dialog.confirmar({ titulo: "Excluir a marca " + m.nome + "?", texto: "O logo some desta lista.", okLabel: "Excluir" })) { await api.excluirMarcaEtiqueta(m.id); p.carregarMarcas(); } }}>Excluir</button></>}
                  </div>))}</div>
                <div className="ec-g3" style={{ marginTop: 8 }}>
                  <div className="ds-field"><label>Nome da marca</label><input value={nm.nome} onChange={(e) => setNm({ ...nm, nome: e.target.value })} /></div>
                  <div className="ds-field"><label>CNPJ do cliente</label><input value={nm.doc} onChange={(e) => setNm({ ...nm, doc: e.target.value })} /></div>
                  <div className="ds-field"><label>Nome do cliente</label><input value={nm.cli} onChange={(e) => setNm({ ...nm, cli: e.target.value })} /></div>
                  <div className="ds-field"><label>Razão social (se diferente)</label><input value={nm.razao} onChange={(e) => setNm({ ...nm, razao: e.target.value })} /></div>
                  <div className="ds-field"><label>CNPJ (se diferente)</label><input value={nm.cnpj} onChange={(e) => setNm({ ...nm, cnpj: e.target.value })} /></div>
                  <div className="ds-field"><label>Logo (PNG/JPG até 5 MB)</label><input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setNm({ ...nm, file: e.target.files?.[0] || null })} /></div>
                </div>
                <button className="ds-btn ds-sec" onClick={gravarMarca}>{nm.id ? "Salvar marca" : "Cadastrar marca"}</button>
              </div>
            )}
          </div>
        </div>

        <div className="ec-dir">
          <div className="ec-bar">
            <select value={Math.min(ex, p.exemplos.length - 1)} onChange={(e) => setEx(Number(e.target.value))} aria-label="Dados da prévia">{p.exemplos.map((x, i) => <option key={i} value={i}>{x.rotulo}</option>)}</select>
            <span className="ec-fsp" />
            <button className="tnv-ibtn" title="Diminuir" onClick={() => setZoom(Math.max(0.6, z / 1.2))}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><path d="M5 12h14" /></svg></button>
            <span className="ec-zm">{Math.round(z * 100)}%</span>
            <button className="tnv-ibtn" title="Aumentar" onClick={() => setZoom(Math.min(10, z * 1.2))}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg></button>
            <button className="ds-btn ds-sm ds-sec" onClick={() => setZoom(null)}>Ajustar</button>
          </div>
          <div className="ec-papel" ref={painel}><style>{CSS_COMPOSICAO}</style>
            <div className="ec-grade" ref={grade} onClick={clicouPrev} dangerouslySetInnerHTML={{ __html: html }} />
          </div>
          <div className="ec-rod">{d.pw.toString().replace(".", ",")} × {d.ph.toString().replace(".", ",")} mm · a linha tracejada é a dobra · clique numa linha para editar</div>
        </div>
      </div>
      <div className="ds-df ec-df">
        <span className="ec-g">{p.sujo ? <span className="ec-sujo">Alterações não salvas</span> : <span className="ec-dica">Tudo salvo</span>}</span>
        <button className="ds-btn ds-sec" onClick={p.onPadrao}>Voltar ao padrão da foto</button>
        <button className="ds-btn ds-sec" onClick={() => p.onTeste(dados)}>Imprimir teste</button>
        <button className="ds-btn ds-pri" disabled={!p.sujo} onClick={p.onSalvar}>Salvar modelo</button>
        <button className="ds-btn ds-sec" onClick={p.onFechar}>Fechar</button>
      </div>
    </>
  );
}
