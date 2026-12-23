import { escrita } from "../../../src/escrita";
import { docBr } from "./ClienteNome";
import { useEffect, useMemo, useRef, useState, Fragment } from "react";
import { api, type ConferenciaExpedicao, type PecaExpedicao, type FaseConf } from "../api";
import { AVISO_SEM_COMPOSICAO, linhaDaPeca } from "../../../src/identificacao";
import { getUser, podeFuncao } from "../auth";
import { autorizarImpressao, abrirImpressao } from "../etiquetaImpressa";
import { imprimirEtiquetasKit, rolosalvo, normalizarLeitura, ehEtiquetaUnica, refDaEtiqueta, nomeDoKit, composicaoDoKit } from "../etiquetaKit";
import { svgBarcode } from "../barcode";
import { svgQR } from "../qrPrint";
import { LeitorCamera } from "./LeitorCamera";
import { dialog } from "../ds/dialog";
import { tocarSom } from "../ds/som";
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
  return [p.codigo_produto || "", p.nivel === "peca" ? p.nome_peca || p.produto : p.produto, p.ref || "", p.produto, p.tipo, p.tamanho, p.cor || ""].join("|").toUpperCase(); // "Manta" e "MANTA" são a mesma linha
}

export function ConferenciaBipagemModal({
  pedidoId,
  cliente,
  fantasia,
  codigoPedido,
  fase,
  info,
  onFechar,
  onConcluir,
}: {
  pedidoId: string;
  cliente: string | null; // razão social (destaque)
  fantasia?: string | null; // nome fantasia, menor, ao lado
  codigoPedido: string;
  fase: FaseConf;
  // Dados do pedido (iguais ao impresso) para mostrar no cabeçalho — opcional.
  info?: { cnpj?: string | null; representante?: string | null; cepCidade?: string | null; entrega?: string | null };
  onFechar: () => void;
  onConcluir: () => void;
}) {
  const t = CFG[fase];
  const [conf, setConf] = useState<ConferenciaExpedicao | null>(null);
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
      const r = await api.biparConferencia(pedidoId, fase, codigo);
      if (r.status === "ok") {
        // o código lido pode ser o do PRODUTO (ref): marca a peça que o backend confirmou.
        aplicar(r.peca?.codigo ?? codigo, true, r.total, r.bipados);
        const p = r.peca;
        // identificação completa do que foi lido: pedido, código da peça, referência, kit, tipo, modelo, cor, tamanho
        setFeedback({ tipo: "ok", msg: `Bipado: ${p ? `${escrita(linhaDaPeca({ codigo: p.codigo_produto, nome: p.nome_peca || p.produto, medida: p.nivel === "kit" ? "" : p.tamanho }))} | ${p.cor || ""}` : codigo}`, sub: p ? `Pedido ${codigoPedido} · Peça ${p.codigo}${p.grupo != null ? ` · Kit ${p.grupo}` : ""} · Conferida` : undefined });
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
    for (const p of conf?.pecas || []) {
      const k = chaveGrupo(p);
      if (!m.has(k)) m.set(k, { amostra: p, pecas: [] });
      m.get(k)!.pecas.push(p);
    }
    return [...m.values()];
  }, [conf]);

  const exige = !!conf?.exige_etiqueta;
  // Quais etiquetas DESTE PEDIDO dá para imprimir: o que sai do estoque leva a etiqueta do estoque;
  // peça de kit ganha a etiqueta individual (com a exigência ligada, só depois de o kit ser separado).
  // kit sem composição no Syntech: não há código real das peças, então não sai etiqueta de peça
  const semComposicao = (conf?.pecas || []).filter((p) => p.sem_composicao && p.nivel === "peca");
  const imprimiveis = (conf?.pecas || []).filter((p) => {
    if (p.sem_composicao && p.nivel === "peca") return false;
    if (!p.estoque) return true;
    if (p.nivel === "peca" && p.grupo != null) return !exige || p.kit_separado !== false;
    return !exige && !p.etiqueta;
  });

  async function substituir(p: PecaExpedicao) {
    try {
      const r = await api.substituirEtiqueta(pedidoId, p.codigo);
      if (!r.ok || !r.etiqueta) { setFeedback({ tipo: "erro", msg: r.msg || "Não consegui gerar a substituta." }); return; }
      const e = r.etiqueta;
      const rk = refDaEtiqueta(e.sku, e.tipo); // mesma regra da primeira impressão: kit leva o código completo
      imprimirEtiquetasKit([{ modelo: rk.kit ? nomeDoKit(e.modelo) : e.modelo, linha: rk.kit ? composicaoDoKit(p.tamanho) : p.tamanho, cor: e.cor, barra: e.codigo, ref: rk.ref, kit: rk.kit }], rolosalvo());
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
    try { const r = await api.liberarSemBipar(pedidoId); if (!r.ok) { setFeedback({ tipo: "erro", msg: r.msg || "Não consegui liberar." }); return; } onConcluir(); }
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

  const total = conf?.total ?? 0;
  const bipados = conf?.bipados ?? 0;
  const semItens = !carregando && !erro && total === 0;
  const completo = semItens || (total > 0 && bipados >= total);
  // implantação: bipagem da Separação desligada pelo administrador → o botão libera sem bipar (o servidor marca as peças e grava a auditoria)
  const semBipar = fase === "separacao" && conf?.exige_bipagem === false && !conf?.exige_etiqueta && !completo && total > 0;
  const pct = total ? Math.round((bipados / total) * 100) : 0;

  // Imprime as etiquetas (uma por unidade da fase) com código de barras (leitor
  // USB) + QR (câmera do celular) — rolo térmico 50×30mm.
  // cada etiqueta sai uma vez só: o botão geral leva só as que faltam; repetir pede a senha do master
  async function imprimirEtiquetas(escolhidas?: PecaExpedicao[]) {
    let pecas = escolhidas || imprimiveis;
    if (!escolhidas && pecas.length) {
      const ja = new Set((await api.etiquetasImpressas([pedidoId]).catch(() => [])).filter((x) => x.tipo === "barras").map((x) => x.uid));
      const faltam = pecas.filter((p) => !ja.has(p.codigo));
      if (faltam.length) pecas = faltam;
    }
    if (!pecas.length) { setFeedback({ tipo: "aviso", msg: fase === "separacao" ? "O que sai do estoque usa a etiqueta que já está no produto." : "Separe o kit com a etiqueta do estoque para liberar as etiquetas das peças." }); return; }
    const W = 50, H = 30; // mm
    const et = (p: PecaExpedicao) => `
      <div class="et">
        <div class="mod">${[p.codigo_produto, escrita(p.nivel === "peca" ? p.nome_peca || p.produto : p.produto)].filter(Boolean).join(" · ")}</div>
        <div class="lin"><b>${p.nivel === "kit" ? "Kit " : ""}${p.tamanho}</b></div>
        <div class="lin">Cor: <b>${escrita(p.cor) || "—"}</b></div>
        <div class="cods">
          <div class="bc">${svgBarcode(p.codigo, { height: 26, width: 1.2, fontSize: 12 })}</div>
          <div class="qr">${svgQR(p.codigo)}</div>
        </div>
      </div>`;
    const body = pecas
      .map((p) => `<div class="pg" style="width:${W}mm;height:${H}mm">${et(p)}</div>`)
      .join("");
    if (!(await autorizarImpressao("barras", pecas.map((p) => ({ pedido_id: pedidoId, uid: p.codigo }))))) return;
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
    </style></head><body>${body}</body></html>`;
    abrirImpressao(html);
  }

  const alternar = (k: string) => setAbertos((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });

  return (
    <div className="tnv tnv-cx" role="dialog" aria-modal="true">
      {/* cabeçalho azul-marinho */}
      <div className="cx-hd">
        <div className="cx-hd-l">
          <span className="cx-num">{codigoPedido}</span>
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
      {/* Mini cabeçalho do cliente: razão social em destaque; fantasia, CNPJ e dados da entrega em colunas com rótulo. */}
      <div className="cx-info cx-mini">
        <div className="cx-c cx-c-rz"><span className="cx-l">Razão social</span><span className="cx-v cx-v-rz" title={cliente || ""}>{cliente || "—"}</span></div>
        {fantasia && <div className="cx-c"><span className="cx-l">Fantasia</span><span className="cx-v">{fantasia}</span></div>}
        {info?.cnpj && <div className="cx-c"><span className="cx-l">CNPJ</span><span className="cx-v">{docBr(info.cnpj)}</span></div>}
        {info?.representante && <div className="cx-c"><span className="cx-l">Representante</span><span className="cx-v">{info.representante}</span></div>}
        {info?.cepCidade && <div className="cx-c"><span className="cx-l">CEP / Cidade</span><span className="cx-v">{info.cepCidade}</span></div>}
        {info?.entrega && <div className="cx-c"><span className="cx-l">Entrega</span><span className="cx-v">{info.entrega}</span></div>}
      </div>

      <div className="cx-body">
        {carregando ? (
          <div className="cx-msg">Carregando itens…</div>
        ) : erro ? (
          <div className="cx-fb erro">{erro}</div>
        ) : (
          <>
            {semItens ? (
              <div className="cx-fb aviso">{t.semItens}</div>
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
                  onBlur={() => { if (!completo && !camera) foco(); }}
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
            {semComposicao.length > 0 && <div className="cx-fb aviso">{AVISO_SEM_COMPOSICAO}: {semComposicao.length} kit(s) deste pedido sem composição no Syntech. Não há código das peças nem etiqueta: confira o conjunto pelo código que aparece ao abrir a linha.</div>}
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
                          <td className="mono">{g.amostra.codigo_produto || "—"}</td>
                          <td className="b">{g.amostra.nivel === "peca" ? escrita(g.amostra.nome_peca) || escrita(g.amostra.produto) : escrita(g.amostra.produto)}{g.amostra.sem_composicao ? <span className="ds-sit ds-sit-alerta" style={{ marginLeft: 8 }}>{AVISO_SEM_COMPOSICAO}</span> : null}{g.amostra.conferir ? <span className="cx-sit pend" style={{ display: "block", fontWeight: 400 }}>{g.amostra.conferir}</span> : null}</td>
                          <td>{escrita(g.amostra.cor) || "—"}</td>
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
                                  {imprimiveis.includes(p) && <button className="und" onClick={(e) => { e.stopPropagation(); imprimirEtiquetas([p]); }} title="Imprime só a etiqueta desta peça">Imprimir etiqueta</button>}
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
        <button className="tnv-b sec" onClick={() => imprimirEtiquetas()}>{t.etiqueta}</button>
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
        <button className="tnv-b pri" disabled={!completo && !semBipar} onClick={completo ? onConcluir : concluirSemBipar} title={completo || semBipar ? "" : t.faltaLiberar}>{t.acao}</button>
      </div>
    </div>
  );
}
