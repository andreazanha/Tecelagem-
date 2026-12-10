import { useEffect, useMemo, useRef, useState, Fragment } from "react";
import { api, type ConferenciaExpedicao, type PecaExpedicao, type FaseConf } from "../api";
import { getUser, podeFuncao } from "../auth";
import { imprimirEtiquetasKit, rolosalvo, normalizarLeitura, ehEtiquetaUnica } from "../etiquetaKit";
import { svgBarcode } from "../barcode";
import { svgQR } from "../qrPrint";
import { LeitorCamera } from "./LeitorCamera";
import { dialog } from "../ds/dialog";
import { tocarSom } from "../ds/som";
import { EntregaParcialBox } from "./EntregaParcialBox";
import "../tecelagem-nova.css";

// Conferência por bipagem — serve às DUAS fases (a `fase` decide os textos):
//  • separacao = bipa o que sai do ESTOQUE (kit inteiro + avulsa) — só pronta entrega,
//    feito pelo CELULAR (o computador fica longe do estoque).
//  • expedicao = bipa cada PEÇA física que sai (kit explodido + avulsas) — tudo.
// Cada código conta UMA vez só; o botão de concluir só libera quando tudo foi
// bipado. Controle 100% interno — NADA é escrito no Syntech.

type Feedback = { tipo: "ok" | "aviso" | "erro"; msg: string; sub?: string; forte?: boolean } | null;

const CFG: Record<FaseConf, {
  pill: string; unidade: string; acao: string; etiqueta: string;
  sucesso: (n: number) => string; semItens: string; faltaLiberar: string;
}> = {
  expedicao: {
    pill: "Conferência de Expedição",
    unidade: "peças",
    acao: "Finalizar",
    etiqueta: "Etiquetas das peças",
    sucesso: (n) => `Todas as ${n} peças foram conferidas. Pode finalizar.`,
    semItens: "Este pedido não tem peças para conferir. Você pode finalizar normalmente.",
    faltaLiberar: "Bipe todas as peças para liberar",
  },
  separacao: {
    pill: "Separação (bipar estoque)",
    unidade: "itens",
    acao: "Separado — enviar à Revisão",
    etiqueta: "Etiquetas (kit / avulso)",
    sucesso: (n) => `Tudo separado (${n}). Pode mandar para a Revisão.`,
    semItens: "Este pedido não tem itens de estoque para separar.",
    faltaLiberar: "Bipe todos os itens para liberar",
  },
};

// Agrupa unidades iguais (mesmo produto/tipo/tamanho/cor) para mostrar "bipado/total".
function chaveGrupo(p: PecaExpedicao): string {
  return [p.ref || "", p.produto, p.tipo, p.tamanho, p.cor || ""].join("|");
}

export function ConferenciaBipagemModal({
  pedidoId,
  cliente,
  codigoPedido,
  fase,
  info,
  origemInicial,
  onFechar,
  onConcluir,
}: {
  pedidoId: string;
  cliente: string | null;
  codigoPedido: string;
  fase: FaseConf;
  origemInicial?: string; // explosão: pedido original que se está separando
  // Dados do pedido (iguais ao impresso) para mostrar no cabeçalho — opcional.
  info?: { cnpj?: string | null; representante?: string | null; cepCidade?: string | null; entrega?: string | null };
  onFechar: () => void;
  onConcluir: () => void;
}) {
  const t = CFG[fase];
  const [conf, setConf] = useState<ConferenciaExpedicao | null>(null);
  // PEDIDO JUNTADO (explosão): há peças iguais de pedidos diferentes — escolhe-se qual está sendo separado.
  const [origemSel, setOrigemSel] = useState(origemInicial || "");
  const origens = useMemo(() => [...new Set((conf?.pecas || []).map((p) => p.origem || "").filter(Boolean))].sort(), [conf]);
  const origem = origemSel || (origens.length === 1 ? origens[0] : "");
  const pecasTela = useMemo(() => (conf?.pecas || []).filter((p) => !origem || !p.origem || p.origem === origem), [conf, origem]);
  const faltaEscolher = origens.length > 1 && !origem;
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [valor, setValor] = useState("");
  const [feedback, setFeedbackRaw] = useState<Feedback>(null);
  // Todo aviso da bipagem toca o SOM do seu tipo (ok / aviso / erro — sons diferentes, em ds/som.ts).
  const setFeedback = (f: Feedback) => { if (f) tocarSom(f.tipo); setFeedbackRaw(f); };
  const [camera, setCamera] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const fila = useRef<Promise<void>>(Promise.resolve()); // leituras em sequência rápida: uma de cada vez, nenhuma se perde
  const admin = !!getUser()?.admin;
  const [incompleto, setIncompleto] = useState(false); // pedido no livro com peças que ainda não chegaram
  const podeSubstituir = podeFuncao(getUser(), "estoque.criar_reposicao");
  const [abertos, setAbertos] = useState<Set<string>>(new Set()); // grupos com as peças individuais abertas

  function carregar(regerar?: boolean) {
    setCarregando(true);
    api
      .conferencia(pedidoId, fase, regerar)
      .then((d) => { setConf(d); setErro(null); })
      .catch(() => setErro("Não consegui carregar os itens deste pedido."))
      .finally(() => { setCarregando(false); foco(); });
  }
  useEffect(() => { carregar(); /* eslint-disable-next-line */ }, [pedidoId, fase]);

  function foco() { setTimeout(() => inputRef.current?.focus(), 30); }

  function aplicar(codigo: string, bipado: boolean, total?: number, bipados?: number) {
    setConf((c) =>
      c
        ? {
            ...c,
            total: total ?? c.total,
            bipados: bipados ?? c.bipados,
            pecas: c.pecas.map((p) => (p.codigo === codigo ? { ...p, bipado } : p)),
          }
        : c
    );
  }

  function bipar(bruto: string) {
    setValor("");
    fila.current = fila.current.then(() => processar(bruto));
  }

  async function processar(bruto: string) {
    const lido = normalizarLeitura(bruto);
    const codigo = ehEtiquetaUnica(lido) ? lido : bruto.trim(); // leitor com Caps Lock ou espaço não atrapalha a etiqueta
    if (!codigo) { foco(); return; }
    try {
      const r = await api.biparConferencia(pedidoId, fase, codigo, origem || undefined);
      if (r.status === "ok") {
        // o código lido pode ser o do PRODUTO (ref): marca a peça que o backend confirmou.
        aplicar(r.peca?.codigo ?? codigo, true, r.total, r.bipados);
        const p = r.peca;
        // identificação completa do que foi lido: pedido, código da peça, referência, kit, tipo, modelo, cor, tamanho
        setFeedback({ tipo: "ok", msg: `Bipado: ${p ? `${(p.produto || "").toUpperCase()} · ${p.tipo} ${p.tamanho} · ${p.cor || ""}`.trim() : codigo}`, sub: p ? `Pedido ${codigoPedido} · Peça ${p.codigo}${p.ref ? ` · Ref. ${p.ref}` : ""}${p.grupo != null ? ` · Kit ${p.grupo}` : ""} · Conferida` : undefined });
        if (ehEtiquetaUnica(codigo)) api.conferencia(pedidoId, fase).then(setConf).catch(() => {});
      } else if (r.status === "ja_bipada") {
        { const quando = r.em ? new Date(r.em.replace(" ", "T") + "Z").toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : ""; setFeedback({ tipo: "erro", forte: true, msg: "PRODUTO JÁ BIPADO", sub: `${codigo}${r.por ? ` · bipado por ${r.por}` : ""}${quando ? ` em ${quando}` : ""}. Não conta de novo.` }); }
      } else if (r.status === "sem_codigo_unico") {
        // Código de produto (MA…, KT…, ED…): NUNCA marca. Popup central claro.
        const msg = r.dica || "Esta etiqueta não tem o código único da peça. Reimprima as etiquetas (Impressão de etiquetas › Expedição) ou digite o código único da peça (ex.: C1010-013).";
        setFeedback({ tipo: "erro", msg });
        dialog.erro("Etiqueta sem código único", msg);
      } else if (r.status === "etiqueta_errada") {
        setFeedback({ tipo: "erro", msg: r.dica || "Essa etiqueta não serve para este pedido." });
      } else if (r.status === "nivel_errado") {
        setFeedback({ tipo: "aviso", msg: `${r.dica || "Código do nível errado para esta tela."}` });
      } else if (r.status === "nao_liberado") {
        setFeedback({ tipo: "erro", forte: true, msg: r.dica || "Pedido não liberado para a Expedição." });
      } else if (r.status === "outro_pedido") {
        setFeedback({ tipo: "erro", msg: `O código ${codigo} NÃO é deste pedido.` });
      } else if (r.status === "desconhecido") {
        setFeedback({ tipo: "erro", msg: `Código ${codigo} não reconhecido. Confira a etiqueta.` });
      } else {
        setFeedback({ tipo: "erro", msg: "Código vazio." });
      }
    } catch {
      setFeedback({ tipo: "erro", msg: "Falha ao bipar. Tente de novo." });
    } finally {
      foco();
    }
  }

  async function desbipar(p: PecaExpedicao) {
    if (!p.bipado) return;
    try {
      const r = await api.desbiparConferencia(pedidoId, fase, p.codigo);
      if (!r.ok) { setFeedback({ tipo: "erro", msg: r.msg || "Não consegui desfazer." }); foco(); return; }
      setConf((c) => c ? { ...c, total: r.total, bipados: r.bipados, pecas: c.pecas.map((x) => (x.codigo === p.codigo ? { ...x, bipado: false, etiqueta: fase === "separacao" ? null : x.etiqueta } : x)) } : c);
      setFeedback({ tipo: "aviso", msg: `Desfeito: ${p.tipo} ${p.tamanho} voltou para "falta bipar".` });
    } catch { /* ok */ }
    foco();
  }

  const grupos = useMemo(() => {
    const m = new Map<string, { amostra: PecaExpedicao; pecas: PecaExpedicao[] }>();
    for (const p of pecasTela) {
      const k = chaveGrupo(p);
      if (!m.has(k)) m.set(k, { amostra: p, pecas: [] });
      m.get(k)!.pecas.push(p);
    }
    return [...m.values()];
  }, [pecasTela]);

  const exige = !!conf?.exige_etiqueta;
  // Quais etiquetas DESTE PEDIDO dá para imprimir: o que sai do estoque leva a etiqueta do estoque;
  // peça de kit ganha a etiqueta individual (com a exigência ligada, só depois de o kit ser separado).
  const imprimiveis = pecasTela.filter((p) => {
    if (!p.estoque) return true;
    if (p.nivel === "peca" && p.grupo != null) return !exige || p.kit_separado !== false;
    return !exige && !p.etiqueta;
  });

  async function substituir(p: PecaExpedicao) {
    try {
      const r = await api.substituirEtiqueta(pedidoId, p.codigo);
      if (!r.ok || !r.etiqueta) { setFeedback({ tipo: "erro", msg: r.msg || "Não consegui gerar a substituta." }); return; }
      const e = r.etiqueta;
      imprimirEtiquetasKit([{ modelo: e.modelo, linha: p.tamanho + (p.origem ? " · Ped. " + p.origem : ""), cor: e.cor, barra: e.codigo }], rolosalvo());
      setConf((c) => c ? { ...c, pecas: c.pecas.map((x) => (x.codigo === p.codigo ? { ...x, etiqueta: e.codigo } : x)) } : c);
      setFeedback({ tipo: "ok", msg: `Etiqueta nova ${e.codigo} gerada. Cole na peça e jogue a antiga fora.` });
    } catch { setFeedback({ tipo: "erro", msg: "Sem permissão ou falha ao gerar a substituta." }); }
    foco();
  }

  async function mudarBipagem(ligado: boolean) {
    if (!(await dialog.confirmar({
      titulo: ligado ? "Voltar a exigir a bipagem na Separação?" : "Desligar a bipagem na Separação?",
      texto: ligado ? "A Separação volta a exigir que cada peça seja bipada. Pedidos já liberados sem bipar continuam valendo." : "Período de implantação: o botão \"Separado — enviar à Revisão\" passa a valer sem bipar. As peças são marcadas como separadas e fica registrado quem liberou. Vale para todos os pedidos.",
      okLabel: ligado ? "Exigir bipagem" : "Desligar bipagem",
    }))) return;
    try { await api.exigirBipagem(ligado); setConf(await api.conferencia(pedidoId, fase)); }
    catch { setFeedback({ tipo: "erro", msg: "Não consegui mudar essa opção." }); }
  }
  async function concluirSemBipar() {
    if (!(await dialog.confirmar({ titulo: "Enviar à Revisão sem bipar?", texto: "Bipagem desligada na implantação — as " + (total - bipados) + " peça(s) serão marcadas como separadas, em seu nome, e o pedido segue.", okLabel: "Marcar como separadas e enviar" }))) return;
    try { const r = await api.liberarSemBipar(pedidoId, origem || undefined); if (!r.ok) { setFeedback({ tipo: "erro", msg: r.msg || "Não consegui liberar." }); return; } onConcluir(); }
    catch { setFeedback({ tipo: "erro", msg: "Sem permissão ou falha ao liberar sem bipar." }); }
  }

  async function mudarExigencia(ligado: boolean) {
    if (!(await dialog.confirmar({
      titulo: ligado ? "Exigir a etiqueta do estoque?" : "Parar de exigir a etiqueta?",
      texto: ligado
        ? "O que sai do estoque só poderá ser separado com a etiqueta do estoque (BT), e o pedido só vai ao Syntech depois da Expedição. Vale para todos os pedidos."
        : "A Separação volta a aceitar os outros códigos. Vale para todos os pedidos.",
      okLabel: ligado ? "Exigir etiqueta" : "Parar de exigir",
    }))) return;
    try { await api.exigirEtiqueta(ligado); setConf(await api.conferencia(pedidoId, fase)); }
    catch { setFeedback({ tipo: "erro", msg: "Não consegui mudar essa opção." }); }
  }

  const total = origem ? pecasTela.length : conf?.total ?? 0;
  const bipados = origem ? pecasTela.filter((p) => p.bipado).length : conf?.bipados ?? 0;
  const semItens = !carregando && !erro && total === 0;
  const completo = semItens || (total > 0 && bipados >= total);
  // implantação: bipagem da Separação desligada pelo administrador → o botão libera sem bipar (o servidor marca as peças e grava a auditoria)
  const semBipar = fase === "separacao" && conf?.exige_bipagem === false && !completo && total > 0;
  const pct = total ? Math.round((bipados / total) * 100) : 0;

  // Imprime as etiquetas (uma por unidade da fase) com código de barras (leitor
  // USB) + QR (câmera do celular) — rolo térmico 50×30mm.
  function imprimirEtiquetas() {
    const pecas = imprimiveis;
    if (!pecas.length) { setFeedback({ tipo: "aviso", msg: fase === "separacao" ? "O que sai do estoque usa a etiqueta que já está no produto." : "Separe o kit com a etiqueta do estoque para liberar as etiquetas das peças." }); return; }
    const W = 50, H = 30; // mm
    const et = (p: PecaExpedicao) => `
      <div class="et">
        <div class="mod">${p.produto}</div>
        <div class="lin"><b>${p.tipo} ${p.tamanho}${p.origem ? " · Ped. " + p.origem : ""}</b></div>
        <div class="lin">Cor: <b>${p.cor || "—"}</b>${p.ref ? ` · ${p.ref}` : ""}</div>
        <div class="cods">
          <div class="bc">${svgBarcode(p.codigo, { height: 26, width: 1.2, fontSize: 12 })}</div>
          <div class="qr">${svgQR(p.codigo)}</div>
        </div>
      </div>`;
    const body = pecas
      .map((p) => `<div class="pg" style="width:${W}mm;height:${H}mm">${et(p)}</div>`)
      .join("");
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Etiquetas</title><style>
      @page { size: ${W}mm ${H}mm; margin: 0; } *{box-sizing:border-box} body{margin:0;font-family:Arial,Helvetica,sans-serif}
      .pg{position:relative;overflow:hidden;page-break-after:always}
      .et{width:100%;height:100%;padding:1.5mm 2mm;display:flex;flex-direction:column}
      .et .mod{font-size:8pt;font-weight:700;line-height:1.05;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .et .lin{font-size:8pt;line-height:1.15}
      .et .cods{margin-top:auto;display:flex;align-items:flex-end;gap:1.5mm;width:100%;height:52%}
      .et .cods .bc{flex:1;min-width:0;height:100%;line-height:0}
      .et .cods .bc svg{display:block;width:100%;height:100%}
      .et .cods .qr{width:13mm;height:13mm;flex:none}
      .et .cods .qr svg{display:block;width:100%;height:100%}
    </style></head><body>${body}<script>window.onload=function(){window.print()}</script></body></html>`;
    const w = window.open("", "_blank");
    if (w) { w.document.write(html); w.document.close(); }
  }

  // peça de estoque com defeito: desfaz a separação dela, bloqueia a etiqueta e pede outra peça
  async function defeito(p: PecaExpedicao) {
    const motivo = await dialog.perguntar(`Qual é o defeito de ${p.tipo} ${p.tamanho} ${p.cor || ""}? A etiqueta fica bloqueada e outra peça precisa ser separada.`);
    if (!motivo?.trim()) return;
    try { await api.defeitoEstoque(pedidoId, p.codigo, motivo.trim()); setConf(await api.conferencia(pedidoId, fase)); setFeedback({ tipo: "aviso", msg: "Defeito registrado. Separe outra peça no lugar." }); }
    catch (e) { setFeedback({ tipo: "erro", msg: (e as Error).message }); }
    foco();
  }

  const alternar = (k: string) => setAbertos((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });

  return (
    <div className="tnv tnv-cx" role="dialog" aria-modal="true">
      {/* cabeçalho azul-marinho */}
      <div className="cx-hd">
        <div className="cx-hd-l">
          <span className="cx-num">{codigoPedido}</span>
          <span className="cx-cli">{cliente || "—"}</span>
          <span className="cx-fase">{t.pill}</span>
        </div>
        <div className="cx-prog">
          <span className={"cx-cont" + (completo ? " ok" : "")}>{bipados} / {total} {t.unidade} conferidas</span>
          <div className="cx-bar"><div className={"cx-fill" + (completo ? " ok" : "")} style={{ width: pct + "%" }} /></div>
        </div>
        <button className="cx-x" title="Fechar" onClick={onFechar}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
      </div>
      {info && (info.cnpj || info.representante || info.cepCidade || info.entrega) && (
        <div className="cx-info">
          {info.cnpj && <span><b>CNPJ</b> {info.cnpj}</span>}
          {info.representante && <span><b>Representante</b> {info.representante}</span>}
          {info.cepCidade && <span><b>CEP / Cidade</b> {info.cepCidade}</span>}
          {info.entrega && <span><b>Entrega</b> {info.entrega}</span>}
        </div>
      )}

      <div className="cx-body">
        {carregando ? (
          <div className="cx-msg">Carregando itens…</div>
        ) : erro ? (
          <div className="cx-fb erro">{erro}</div>
        ) : (
          <>
            {fase === "expedicao" && <EntregaParcialBox pedidoId={pedidoId} cliente={cliente || ""} codigo={codigoPedido} bipados={conf?.bipados || 0} onIncompleto={setIncompleto} />}
            {semItens ? (
              <div className="cx-fb aviso">{t.semItens}</div>
            ) : null}
            {origens.length > 1 && (
              <label className="cx-opt">Separando o pedido:{" "}
                <select value={origem} onChange={(e) => { setOrigemSel(e.target.value); setFeedbackRaw(null); foco(); }}>
                  <option value="">Escolha o pedido…</option>
                  {origens.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              </label>
            )}
            {semItens ? null : faltaEscolher ? (
              <div className="cx-fb aviso">Este é um pedido juntado: escolha de qual pedido você está separando antes de bipar.</div>
            ) : !completo ? (
              <div className="cx-scan">
                <input
                  ref={inputRef}
                  className="cx-input"
                  placeholder="Bipe o código (leitor USB) e aperte Enter…"
                  value={valor}
                  autoFocus
                  onChange={(e) => setValor(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); bipar(valor); } }}
                  onBlur={(e) => { if (e.relatedTarget instanceof HTMLInputElement) return; /* não rouba o cursor de outro campo */ if (!completo && !camera) foco(); }}
                />
                <button className={"cx-cam" + (camera ? " on" : "")} onClick={() => setCamera((v) => !v)} title="Ler o QR com a câmera do celular">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>
                  {camera ? "Fechar câmera" : "Câmera"}
                </button>
              </div>
            ) : (
              <div className="cx-fb ok">{t.sucesso(total)}</div>
            )}
            {camera && !completo && (
              <div className="cx-camera">
                <LeitorCamera onCodigo={(txt) => bipar(txt)} onErro={(m) => { setFeedback({ tipo: "erro", msg: m }); setCamera(false); }} />
              </div>
            )}
            {feedback && <div className={"cx-fb " + feedback.tipo} style={feedback.forte ? { fontSize: 18, fontWeight: 800 } : undefined}>{feedback.msg}{feedback.sub ? <div style={{ fontSize: 13, fontWeight: 600, marginTop: 2 }}>{feedback.sub}</div> : null}</div>}
            {exige && !semItens && !completo && <div className="cx-dica"><b>{fase === "separacao" ? "Saída do estoque só com a etiqueta (BT) do mesmo produto, cor e tamanho." : "Peça de kit: bipe a etiqueta individual. Peça avulsa: a mesma etiqueta (BT) separada."}</b></div>}
            {!semItens && !completo && <div className="cx-dica">Leia pelo celular (câmera, QR) ou pelo leitor USB (código de barras). Cada código vale uma vez — bipar o mesmo de novo avisa "já bipado".</div>}

            {!semItens && (
              <table className="cx-tbl">
                <thead>
                  <tr><th style={{ width: 34 }} /><th style={{ width: 110 }}>Ref.</th><th>Produto</th><th style={{ width: 160 }}>Cor</th><th style={{ width: 110 }}>Tamanho</th><th className="r" style={{ width: 90 }}>Qtd total</th><th className="r" style={{ width: 100 }}>Conferida</th><th style={{ width: 130 }}>Situação</th></tr>
                </thead>
                <tbody>
                  {grupos.map((g, gi) => {
                    const k = chaveGrupo(g.amostra);
                    const tot = g.pecas.length;
                    const bip = g.pecas.filter((p) => p.bipado).length;
                    const full = bip >= tot;
                    const open = abertos.has(k);
                    return (
                      <Fragment key={k}>
                        <tr className={(gi % 2 ? "alt " : "") + (full ? "full" : "pend")} onClick={() => alternar(k)} title="clique para ver as peças e os códigos">
                          <td className="ch"><span className={"cx-chev" + (open ? " open" : "")}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg></span></td>
                          <td className="mono">{g.amostra.ref || "—"}</td>
                          <td className="b">{g.amostra.tipo} · {g.amostra.produto}</td>
                          <td>{g.amostra.cor || "—"}</td>
                          <td>{g.amostra.tamanho}</td>
                          <td className="r">{tot}</td>
                          <td className="r b">{bip}</td>
                          <td><span className={"cx-sit " + (full ? "ok" : "pend")}>{full ? "Completo" : "Pendente"}</span></td>
                        </tr>
                        {open && (
                          <tr className="cx-det"><td colSpan={8}>
                            <div className="cx-pecas">
                              {g.pecas.map((p, pi) => (
                                <div key={p.codigo} className={"cx-peca " + (p.bipado ? "on" : "off")}>
                                  <span className="n">#{pi + 1}</span>
                                  <span className="cod">{p.etiqueta || p.codigo}</span>
                                  <span className="st">{p.bipado ? "Conferida" : "Falta bipar"}</span>
                                  {p.bipado && <button className="und" onClick={(e) => { e.stopPropagation(); desbipar(p); }} title="Desfazer a conferência desta peça">Desfazer</button>}
                                  {p.bipado && (fase === "separacao" || p.estoque) && <button className="und" onClick={(e) => { e.stopPropagation(); defeito(p); }} title="Peça de estoque com defeito: separar outra no lugar">Defeito</button>}
                                  {p.etiqueta && p.nivel === "peca" && p.grupo == null && podeSubstituir && <button className="und" onClick={(e) => { e.stopPropagation(); substituir(p); }} title="A etiqueta descolou ou se perdeu: gera e imprime outra para esta peça">Imprimir substituta</button>}
                                </div>
                              ))}
                            </div>
                          </td></tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            )}
          </>
        )}
      </div>

      {/* rodapé fixo */}
      <div className="cx-ft">
        <button className="tnv-b sec" onClick={imprimirEtiquetas}>{t.etiqueta}</button>
        {admin && !carregando && conf && fase === "separacao" && (
          <label className="cx-opt" title="Só administrador. Vale para todos os pedidos.">
            <input type="checkbox" checked={exige} onChange={(e) => mudarExigencia(e.target.checked)} /> Exigir etiqueta do estoque
          </label>
        )}
        {admin && !carregando && conf && fase === "separacao" && (
          <label className="cx-opt" title="Só administrador. Desligada = período de implantação (libera sem bipar). Vale para todos os pedidos.">
            <input type="checkbox" checked={conf.exige_bipagem !== false} onChange={(e) => mudarBipagem(e.target.checked)} /> Exigir bipagem na Separação
          </label>
        )}
        {admin && !carregando && bipados === 0 && (
          <button className="tnv-b sec" onClick={() => carregar(true)} title="Refaz os códigos deste pedido (só enquanto nada foi bipado)">Refazer códigos</button>
        )}
        <span className="sp" />
        <button className="tnv-b sec" onClick={onFechar}>Fechar</button>
        {semBipar && <span className="ds-muted" style={{ fontSize: 12 }}>Bipagem desligada na implantação — as peças serão marcadas como separadas</span>}
        <button className="tnv-b pri" disabled={incompleto || (!completo && !semBipar)} onClick={completo ? onConcluir : concluirSemBipar} title={incompleto ? "Pedido incompleto: ainda há peças na produção" : completo || semBipar ? "" : t.faltaLiberar}>{t.acao}</button>
      </div>
    </div>
  );
}
