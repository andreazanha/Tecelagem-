import { escrita } from "../../../src/escrita";
import { useEffect, useMemo, useRef, useState, type ReactNode, type KeyboardEvent } from "react";
import { api, type ReposicaoProduto, type ReposicaoPedido, type PreparaEntradaOp, type ReposicaoLote, type FioLote } from "../api";
import { dialog } from "../ds/dialog";
import { MaisAcoes } from "../ds/MaisAcoes";
import { getUser, podeFuncao, podeFuncaoRigida } from "../auth";
import { capaDaColuna, ordemDaColuna } from "../colunasKit";
import { normalizarLeitura, ehEtiquetaUnica, ehLeituraCompleta, imprimirEtiquetasKit, CODIGO_TESTE, ROLOS, rolosalvo, refDaEtiqueta, nomeDoKit, composicaoDoKit, type Rolo } from "../etiquetaKit";
import { SaidaEstoque } from "../components/SaidaEstoque";

// Modelos que NÃO aparecem nas telas de Etiquetas de kit e de Dar entrada (número do modelo no código). 1077 = Pipoca antigo (Popcorn).
const MODELOS_FORA_ETIQUETA = new Set(["1077"]);
const numModelo = (sku: string) => (String(sku || "").replace(/^[A-Za-z]+/, "").match(/\d+/) || [""])[0];

// ─────────────────────────────────────────────────────────────────────────────
// REPOSIÇÃO DE ESTOQUE — módulo no Design System.
// A PÁGINA é só de GESTÃO/acompanhamento (Aguardando lançamento · Histórico ·
// Reposição inteligente). O LANÇAMENTO acontece numa JANELA INTERNA ampla
// (padrão PCP): cabeçalho azul-marinho, maximizar/restaurar, fechar, rodapé
// SEMPRE visível, e as 3 etapas (Seleção → Conferência → Aprovação) na MESMA
// janela — o operador nunca rola a página pra achar o "Avançar".
// NÃO toca no Syntech e NÃO movimenta estoque (integração entra na R3).
// ─────────────────────────────────────────────────────────────────────────────

type Aba = "lancamento" | "historico" | "inteligente";
type Col = { sku: string; codigo: string; titulo: string; medidas: string; tipo: "kit" | "avulso" };
type ItemSel = { ref: string; nome: string; sku: string; cor: string; tam: string; label: string; tipo: "kit" | "avulso"; qtd: number };
const keyDe = (ref: string, sku: string, cor: string, tam: string) => `${ref}|${sku}|${cor}|${tam}`;
type Passo = "selecao" | "conferencia" | "aprovacao";

// o banco grava em UTC; mostra no horário do computador
const dataHora = (s: string) => { const d = new Date(String(s || "").replace(" ", "T") + "Z"); return Number.isNaN(d.getTime()) ? s : d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(",", ""); };
const brData = (s: string | null) => {
  if (!s) return "—";
  const m = s.slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : s;
};
// Nome do item na tela: o que o servidor monta pela regra única (src/nomes-produto).
const nomeDe = (i: { titulo: string; medidas: string }) => `${i.titulo} ${i.medidas}`.trim();
const soInt = (v: string) => Math.max(0, Math.trunc(Number(String(v).replace(/[^\d]/g, "")) || 0));

export function Reposicao() {
  const [produtos, setProdutos] = useState<ReposicaoProduto[]>([]);
  const [categorias, setCategorias] = useState<string[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [lista, setLista] = useState<ReposicaoPedido[]>([]);

  // Cada recurso depende da SUA função (Gestão › Usuários e acessos); a tela é a mesma para todos.
  const eu = getUser();
  const pNova = podeFuncao(eu, "reposicao.nova"), pPronto = podeFuncao(eu, "reposicao.lancar_pronto"), pEtiq = podeFuncao(eu, "reposicao.etiquetas");
  const pHist = podeFuncao(eu, "reposicao.historico"), pSynt = podeFuncao(eu, "reposicao.syntech"), pCons = podeFuncao(eu, "reposicao.consultar");
  const abasVis = ([["lancamento", "Aguardando lançamento", pPronto], ["historico", "Histórico", pHist], ["inteligente", "Reposição inteligente", pCons]] as [Aba, string, boolean][]).filter((x) => x[2]);
  const [aba, setAba] = useState<Aba>((abasVis[0]?.[0] || "lancamento") as Aba);
  const [categoria, setCategoria] = useState("");
  const [busca, setBusca] = useState("");
  const [modeloRef, setModeloRef] = useState<string | null>(null);
  const [itens, setItens] = useState<Record<string, ItemSel>>({});
  const [observacao, setObservacao] = useState("");

  const [win, setWin] = useState<null | { modoPronto: boolean; etiquetas?: boolean; passo: Passo; max: boolean }>(null);
  // Bipagem (estoque pronto) e etiquetas de código de barras dos kits.
  const [leitura, setLeitura] = useState("");
  // Na janela de estoque pronto: Entrada (o fluxo de sempre) ou Saída.
  const [saindo, setSaindo] = useState(false);
  const [bip, setBip] = useState<null | { ok: boolean; msg: string }>(null);
  const [bipadas, setBipadas] = useState<{ k: string; cod: string }[]>([]);
  const jaLidas = useRef(new Set<string>());                 // etiquetas já somadas nesta janela
  const fila = useRef<Promise<void>>(Promise.resolve());      // leituras seguidas entram uma de cada vez
  const [lendo, setLendo] = useState(0);
  const [imprimindo, setImprimindo] = useState(false);
  const [lotesFio, setLotesFio] = useState<FioLote[]>([]);
  const [loteFio, setLoteFio] = useState(""); // Edição Limitada: lote do fio impresso na etiqueta
  const [substituta, setSubstituta] = useState(false); // etiquetas no lugar de perdidas: não somam estoque
  const bipsDe = (k: string) => bipadas.filter((b) => b.k === k);
  const [rolo, setRolo] = useState<Rolo>(rolosalvo);
  const leitorRef = useRef<HTMLInputElement>(null);
  const mudarRolo = (r: Rolo) => { setRolo(r); try { localStorage.setItem("etq-kit-termica", JSON.stringify(r)); } catch { /* só preferência */ } };
  const [salvando, setSalvando] = useState(false);
  const gradeRef = useRef<HTMLDivElement>(null);
  const listaRef = useRef<HTMLDivElement>(null);
  const selRowRef = useRef<HTMLDivElement>(null);

  // Aguardando lançamento (R2): OPs de estoque prontas (reaproveita a lista do "Preparar entrada").
  const [lancOps, setLancOps] = useState<PreparaEntradaOp[]>([]);
  const [verOp, setVerOp] = useState<PreparaEntradaOp | null>(null);   // dois cliques na linha: o que foi bipado
  const [selLanc, setSelLanc] = useState<Set<string>>(new Set());
  const [carregLanc, setCarregLanc] = useState(false);
  const [lancando, setLancando] = useState(false);
  const carregarLanc = () => { setCarregLanc(true); api.prepararEntrada().then((r) => setLancOps(r.ops || [])).catch(() => setLancOps([])).finally(() => setCarregLanc(false)); };
  // Histórico: lotes de lançamento com os estados.
  const [lotes, setLotes] = useState<ReposicaoLote[]>([]);
  const [carregLotes, setCarregLotes] = useState(false);
  const carregarLotes = () => { setCarregLotes(true); api.reposicaoLancamentos().then((r) => setLotes(r.lancamentos || [])).catch(() => setLotes([])).finally(() => setCarregLotes(false)); };
  // Conferência: abre um lote pra ver o que tem no Pedido de Compra (itens explodidos nas peças).
  type DetLote = { id: string; criado_em: string; status: string; pc_numero: string | null; integrado_em: string | null; erro: string | null; total_pecas: number; fornecedor: string; total_valor: number };
  type DetItem = { cod_prod: string; modelo: string; cor: string; tamanho: string; qtd: number; preco: number };
  const [detId, setDetId] = useState<string | null>(null);
  const [det, setDet] = useState<null | { lote: DetLote; itens: DetItem[] }>(null);
  const [carregDet, setCarregDet] = useState(false);
  const abrirDetalhe = (id: string) => {
    setDetId(id); setDet(null); setCarregDet(true);
    api.reposicaoLancamentoDetalhe(id)
      .then((r) => { if (r.lote && r.itens) setDet({ lote: r.lote, itens: r.itens }); else { dialog.erro("Não consegui abrir o lote.", r.msg); setDetId(null); } })
      .catch(() => { dialog.erro("Não consegui abrir o lote."); setDetId(null); })
      .finally(() => setCarregDet(false));
  };
  const fecharDet = () => { setDetId(null); setDet(null); };

  // Interruptor R3 (criar Pedido de Compra no Syntech) — estado ao vivo; só admin liga/desliga.
  const podeLigar = podeFuncaoRigida(eu, "reposicao.syntech"); // mesma regra do servidor
  const [compraLigado, setCompraLigado] = useState(false);
  async function toggleCompra() {
    const ligar = !compraLigado;
    if (ligar && !(await dialog.confirmar({
      titulo: "Ligar a criação de Pedido de Compra?",
      texto: "A ponte vai criar, no Syntech, um Pedido de Compra pra CADA lote em “Aguardando integração” na próxima rodada (~2 min). Confira no Histórico quantos estão nesse estado antes de ligar.",
      okLabel: "Ligar",
    }))) return;
    try {
      const r = await api.reposicaoCompraFlag(ligar);
      if (r.erro) { dialog.erro("Não consegui mudar o interruptor.", r.msg); return; }
      setCompraLigado(!!r.ligado);
      if (r.ligado) { dialog.sucesso("Criação de Pedido de Compra LIGADA.", "A ponte processa os lotes na próxima rodada (~2 min). Acompanhe no Histórico."); setAba("historico"); carregarLotes(); }
      else dialog.sucesso("Criação de Pedido de Compra desligada.");
    } catch (e) { dialog.erro("Não consegui mudar o interruptor.", e instanceof Error ? e.message : undefined); }
  }

  const carregarLista = () => api.reposicaoLista().then((r) => setLista(r.lista || [])).catch(() => {});
  useEffect(() => {
    if (!(podeFuncao(getUser(), "estoque.criar_reposicao") || pNova || pPronto || pEtiq)) setCarregando(false);
    else api.reposicaoCatalogo().then((r) => {
      setProdutos(r.produtos || []); setCategorias(r.categorias || []);
      setCategoria((r.categorias || [])[0] || ""); setCarregando(false);
    }).catch(() => { setErro("Não consegui carregar o catálogo do ERP."); setCarregando(false); });
    carregarLista();
    api.reposicaoCompraFlagLer().then((r) => setCompraLigado(!!r.ligado)).catch(() => {});
  }, []);
  useEffect(() => { if (aba === "lancamento" && pPronto) carregarLanc(); if (aba === "historico" && pHist) carregarLotes(); }, [aba]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-atualiza o Histórico enquanto houver lote "Aguardando integração" (a ponte roda a cada ~2 min):
  // assim a situação/número do Pedido de Compra aparece sozinho, sem precisar clicar.
  const temIntegrando = useMemo(() => lotes.some((l) => l.status === "aguardando_integracao" || l.status === "integrando" || l.status === "aguardando_recebimento"), [lotes]);
  useEffect(() => {
    if (aba !== "historico" || !temIntegrando) return;
    const t = setInterval(() => { carregarLotes(); carregarLista(); }, 15000);
    return () => clearInterval(t);
  }, [aba, temIntegrando]); // eslint-disable-line react-hooks/exhaustive-deps

  // Enquanto a janela está aberta, trava a rolagem da PÁGINA de trás (só a janela rola).
  useEffect(() => {
    if (!win && !detId) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [!!win, !!detId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Modelos SEMPRE em ordem alfabética (independe das quantidades). Filtra por categoria + busca.
  const modelos = useMemo(() => {
    const q = busca.trim().toLowerCase();
    let base = categoria ? produtos.filter((p) => p.categoria === categoria) : produtos;
    // Telas de ETIQUETAS e de DAR ENTRADA/reposição: escondem modelos antigos (ex.: Popcorn, código 1077) pra não
    // misturar com o Pipoca novo (10771). Só tira as peças/kits desse código; a Saída de estoque não usa esta lista.
    base = base.map((p) => ({ ...p, cores: p.cores.map((c) => ({ ...c, itens: c.itens.filter((it) => !MODELOS_FORA_ETIQUETA.has(numModelo(it.sku))) })).filter((c) => c.itens.length) })).filter((p) => p.cores.length);
    if (q) base = base.filter((p) => p.nome.toLowerCase().includes(q) || p.ref.toLowerCase().includes(q));
    return [...base].sort((a, b) => a.nome.localeCompare(b.nome, "pt"));
  }, [produtos, categoria, busca]);
  const selModelo = useMemo(() => modelos.find((p) => p.ref === modeloRef) || modelos[0] || null, [modelos, modeloRef]);
  // Acompanha a rolagem pra manter o modelo selecionado visível (sem rolar a página inteira).
  useEffect(() => { selRowRef.current?.scrollIntoView({ block: "nearest" }); }, [selModelo?.ref]);

  // Colunas da grade = itens distintos (sku+código) do modelo selecionado, em ordem de cadastro.
  const colunas = useMemo<Col[]>(() => {
    if (!selModelo) return [];
    const map = new Map<string, Col>(); const ordem: string[] = [];
    for (const cc of selModelo.cores) for (const it of cc.itens) {
      const k = `${it.sku}|${it.codigo}`;
      if (!map.has(k)) { map.set(k, { sku: it.sku, codigo: it.codigo, titulo: it.titulo, medidas: it.medidas, tipo: it.tipo }); ordem.push(k); }
    }
    return ordem.map((k) => map.get(k)!).sort((a, b) => ordemDaColuna(a) - ordemDaColuna(b));
  }, [selModelo]);

  const linhas = Object.entries(itens);
  const setQtyKey = (k: string, meta: Omit<ItemSel, "qtd">, v: string) => {
    const q = soInt(v);
    setItens((m) => { const n = { ...m }; if (q > 0) n[k] = { ...meta, qtd: q }; else delete n[k]; return n; });
  };
  const qtdDe = (ref: string, sku: string, cor: string, codigo: string) => itens[keyDe(ref, sku, cor, codigo)]?.qtd || 0;
  const selDoModelo = (ref: string) => linhas.filter(([, it]) => it.ref === ref).reduce((s, [, it]) => s + it.qtd, 0);
  const limpar = () => { setItens({}); setObservacao(""); setLeitura(""); setBip(null); setBipadas([]); jaLidas.current = new Set(); };

  // Cada etiqueta é de UMA peça: soma 1 na primeira leitura e é recusada nas seguintes.
  function lerEtiqueta(texto: string = leitura) {
    const cod = normalizarLeitura(texto); setLeitura("");
    if (!cod) return;
    setLendo((n) => n + 1);
    fila.current = fila.current.then(() => somarEtiqueta(cod)).catch(() => setBip({ ok: false, msg: `Não consegui conferir ${cod}. Bipe de novo.` })).finally(() => setLendo((n) => n - 1));
  }
  // O leitor "digita" onde estiver o cursor. No tablet, tocar num modelo tira o cursor do campo de bipagem,
  // então a tela inteira de seleção escuta o leitor. Também vale para leitor que termina com Tab ou sem Enter.
  const bipando = !!win?.modoPronto && !win.etiquetas && win.passo === "selecao" && !saindo;
  const lerRef = useRef(lerEtiqueta); lerRef.current = lerEtiqueta;
  useEffect(() => {
    if (!bipando) return;
    const ouvir = (e: globalThis.KeyboardEvent) => {
      const leitor = leitorRef.current, alvo = e.target as HTMLInputElement;
      if (!leitor || alvo === leitor || e.ctrlKey || e.altKey || e.metaKey) return;
      const textoLivre = alvo.tagName === "TEXTAREA" || (alvo.tagName === "INPUT" && !alvo.readOnly && alvo.inputMode !== "numeric");
      if (textoLivre) { // busca/observação: aceita letras; se o que entrou é uma etiqueta, vira leitura
        if ((e.key === "Enter" || e.key === "Tab") && ehLeituraCompleta(alvo.value)) { e.preventDefault(); e.stopPropagation(); const v = alvo.value; setBusca(""); lerRef.current(v); }
        return;
      }
      if (/^[a-z]$/i.test(e.key)) leitor.focus(); // a própria letra já cai no campo de bipagem
    };
    document.addEventListener("keydown", ouvir, true);
    return () => document.removeEventListener("keydown", ouvir, true);
  }, [bipando]);
  useEffect(() => {
    if (!bipando || !ehLeituraCompleta(leitura)) return;
    const t = window.setTimeout(() => lerRef.current(leitura), 400);
    return () => window.clearTimeout(t);
  }, [leitura, bipando]);
  async function somarEtiqueta(cod: string) {
    const nao = (msg: string) => setBip({ ok: false, msg });
    if (cod === CODIGO_TESTE) return setBip({ ok: true, msg: "Leitor funcionando. A etiqueta de teste não soma." });
    if (!ehEtiquetaUnica(cod)) return nao(`${cod}: essa etiqueta não tem número único. Imprima de novo em Etiquetas de kit.`);
    if (jaLidas.current.has(cod)) return nao(`${cod} JÁ FOI BIPADA nesta lista. Não somou de novo.`);
    const r = await api.reposicaoEtiquetaLer(cod);
    if (!r.ok || !r.sku) return nao(`${cod}: ${r.msg || "etiqueta não encontrada."} Nada foi somado.`);
    if (r.usada_em) return nao(`${cod} JÁ DEU ENTRADA no estoque em ${brData(r.usada_em)}${r.usada_por ? " por " + r.usada_por : ""}. Não somou.`);
    let produto: ReposicaoProduto | undefined, cor: ReposicaoProduto["cores"][number] | undefined, item: ReposicaoProduto["cores"][number]["itens"][number] | undefined;
    for (const p of produtos) {
      for (const c of p.cores) {
        if (c.nome.toLowerCase() !== r.cor) continue;
        const i = c.itens.find((x) => x.sku === r.sku && x.codigo === r.tamanho);
        if (i) { produto = p; cor = c; item = i; break; }
      }
      if (item) break;
    }
    if (!produto || !cor || !item) return nao(`${cod}: o produto dessa etiqueta não está mais na lista. Nada foi somado.`);
    const p = produto, c = cor, i = item, k = keyDe(p.ref, i.sku, c.nome, i.codigo);
    jaLidas.current.add(cod);
    let total = 1;
    setItens((m) => { total = (m[k]?.qtd || 0) + 1; return { ...m, [k]: { ref: p.ref, nome: p.nome, sku: i.sku, cor: c.nome, tam: i.codigo, label: nomeDe(i), tipo: i.tipo, qtd: total } }; });
    setBipadas((l) => [...l, { k, cod }]);
    setCategoria(p.categoria); setBusca(""); setModeloRef(p.ref);
    setBip({ ok: true, msg: `${cod} somada: ${p.nome} · ${c.nome} · ${nomeDe(i)}` });
  }
  function desfazerLeitura() {
    const u = bipadas[bipadas.length - 1]; if (!u) return;
    setItens((m) => { const n = { ...m }; const it = n[u.k]; if (it) { if (it.qtd > 1) n[u.k] = { ...it, qtd: it.qtd - 1 }; else delete n[u.k]; } return n; });
    jaLidas.current.delete(u.cod);
    setBipadas((l) => l.slice(0, -1)); setBip({ ok: true, msg: `Leitura de ${u.cod} desfeita.` });
    leitorRef.current?.focus();
  }
  // KT e Edição Limitada guardam-se SEM enchimento: a etiqueta leva o código da CAPA (ED1065-A vira ED1065-C, KT1076-A vira KT1076-C). Depois da venda se vê se foi com ou sem enchimento.
  const refEdEstoque = (sku: string, tipo: string) => { const r = String(sku || "").trim().toUpperCase(); return tipo === "kit" || !/^(KT|ED)\d/.test(r) ? undefined : r.replace(/A$/, "C"); };
  // Etiquetas: uma por unidade digitada na grade, cada uma com número próprio. O teste não vale para entrada.
  async function imprimirEtiquetas(soTeste: boolean) {
    const escolhidos = linhas.flatMap(([, it]) => {
      const p = produtos.find((x) => x.ref === it.ref), cor = p?.cores.find((c) => c.nome === it.cor);
      const item = cor?.itens.find((i) => i.sku === it.sku && i.codigo === it.tam);
      if (!p || !cor || !item) return [];
      return [{ it, ordem: ordemDaColuna(item), tamanho: `${item.titulo} ${item.medidas}`.trim(), e: { ...(refDaEtiqueta(it.sku, item.tipo).kit ? { modelo: nomeDoKit(p.nome), linha: composicaoDoKit(item.label || item.codigo), kit: true } : { modelo: (item.tipo === "kit" ? "KIT " : "") + p.nome, linha: item.label || item.codigo }), cor: cor.nome, ref: refDaEtiqueta(it.sku, item.tipo).ref, lote: /^ED\d/i.test(it.sku) && refEdEstoque(it.sku, item.tipo) ? loteFio || undefined : undefined } }];
    });
    escolhidos.sort((a, b) => a.it.nome.localeCompare(b.it.nome, "pt") || a.ordem - b.ordem || a.tamanho.localeCompare(b.tamanho, "pt") || a.it.cor.localeCompare(b.it.cor, "pt"));
    if (!escolhidos.length) return;
    if (soTeste) return imprimirEtiquetasKit(Array.from({ length: rolo.cols }, () => ({ ...escolhidos[0].e, linha: "TESTE · não colar", barra: CODIGO_TESTE })), rolo);
    const porTamanho = new Map<string, number>();
    for (const x of escolhidos) { const k = `${x.it.nome} · ${x.tamanho}`; porTamanho.set(k, (porTamanho.get(k) || 0) + x.it.qtd); }
    const total = escolhidos.reduce((s, x) => s + x.it.qtd, 0);
    if (!(await dialog.confirmar({ titulo: `Imprimir ${total} etiqueta(s)?`, texto: [...porTamanho].map(([k, n]) => `${n} — ${k}`).join("\n"), okLabel: "Imprimir" }))) return;
    setImprimindo(true);
    try {
      const r = await api.reposicaoEtiquetasCriar(escolhidos.map(({ it }) => ({ sku: it.sku, cor: it.cor, tamanho: it.tam, tipo: it.tipo, modelo: it.nome, qtd: it.qtd })), substituta, loteFio);
      if (!r.ok || !r.codigos) { dialog.erro("Não consegui criar as etiquetas.", r.msg); return; }
      let n = 0;
      imprimirEtiquetasKit(escolhidos.flatMap(({ it, e }) => Array.from({ length: it.qtd }, () => ({ ...e, barra: r.codigos![n++] }))), rolo);
      limpar(); setSubstituta(false); // evita imprimir de novo sem querer: cada impressão cria etiquetas novas
    } catch (e) { dialog.erro("Não consegui criar as etiquetas.", e instanceof Error ? e.message : undefined); }
    finally { setImprimindo(false); }
  }
  const totalEtq = linhas.reduce((s, [, it]) => s + it.qtd, 0);

  // Abrir/fechar a janela de lançamento.
  // Edição Limitada só entra como "estoque pronto" (nunca produção), então some do "Nova reposição".
  const catsVisiveis = (pronto: boolean) => (pronto ? categorias : categorias.filter((c) => c !== "Edição Limitada"));
  const abrirWin = (modoPronto: boolean) => {
    setSaindo(false);
    limpar(); setBusca("");
    const cats = catsVisiveis(modoPronto);
    if (!cats.includes(categoria)) setCategoria(cats[0] || "");
    setWin({ modoPronto, passo: "selecao", max: false });
  };
  const abrirEtiquetas = () => {
    api.fioLotes().then((r) => setLotesFio((r.lotes || []).filter((l) => l.situacao === "ativo"))).catch(() => setLotesFio([]));
    limpar(); setBusca(""); setSubstituta(false);
    if (!categorias.includes(categoria)) setCategoria(categorias[0] || "");
    setWin({ modoPronto: true, etiquetas: true, passo: "selecao", max: false });
  };
  // Ao atualizar a página (F5), a janela "Etiquetas de kit" volta aberta, na mesma categoria e no mesmo modelo.
  const [etqRestaurada, setEtqRestaurada] = useState(false);
  useEffect(() => {
    if (etqRestaurada || !categorias.length) return; setEtqRestaurada(true);
    try { const sv = JSON.parse(sessionStorage.getItem("bt_etq_kit") || "null"); if (sv?.aberta && pEtiq) { abrirEtiquetas(); if (sv.categoria && categorias.includes(sv.categoria)) setCategoria(sv.categoria); if (sv.modeloRef) setModeloRef(sv.modeloRef); } } catch { /* sem estado salvo */ }
  }, [categorias, etqRestaurada]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!etqRestaurada) return;
    try { if (win?.etiquetas) sessionStorage.setItem("bt_etq_kit", JSON.stringify({ aberta: true, categoria, modeloRef })); else sessionStorage.removeItem("bt_etq_kit"); } catch { /* ok */ }
  }, [win?.etiquetas, categoria, modeloRef, etqRestaurada]);
  const fecharWin = async () => {
    if (linhas.length && !win?.etiquetas && !(await dialog.confirmar({
      titulo: "Descartar a reposição?",
      texto: "Há quantidades preenchidas que ainda não foram aprovadas. Se fechar agora, elas serão descartadas. Nada é criado e o estoque não é mexido.",
      okLabel: "Descartar",
    }))) return;
    setWin(null); limpar();
  };

  // Totais do rodapé — distingue KIT, CAPA avulsa e ALMOFADA avulsa pelo cadastro (tipo + nome).
  const tot = useMemo(() => {
    let kits = 0, capas = 0, almof = 0;
    for (const [, it] of linhas) {
      if (it.tipo === "kit") { kits += it.qtd; continue; }
      const nm = `${it.nome} ${it.label}`.toLowerCase();
      if (nm.includes("almofada")) almof += it.qtd; else capas += it.qtd;
    }
    return { kits, capas, almof, modelos: new Set(linhas.map(([, it]) => it.ref)).size };
  }, [itens]); // eslint-disable-line react-hooks/exhaustive-deps

  // Resumo (direita) agrupado por modelo.
  const resumo = useMemo(() => {
    const porRef = new Map<string, { ref: string; nome: string; itens: { k: string; cor: string; label: string; qtd: number; meta: Omit<ItemSel, "qtd"> }[] }>();
    for (const [k, it] of linhas) {
      const g = porRef.get(it.ref) || { ref: it.ref, nome: it.nome, itens: [] };
      const { qtd, ...meta } = it;
      g.itens.push({ k, cor: it.cor, label: it.label || it.tam, qtd, meta });
      porRef.set(it.ref, g);
    }
    return [...porRef.values()].sort((a, b) => a.nome.localeCompare(b.nome, "pt"));
  }, [itens]); // eslint-disable-line react-hooks/exhaustive-deps

  // Enter = pula pro próximo campo da grade (digitação rápida de chão de fábrica).
  const onEnter = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") { e.preventDefault(); listaRef.current?.focus(); return; } // Esc: volta pra lista
    // Setas: ← → trocam de coluna, ↑ ↓ trocam de cor (pulando os quadrados bloqueados)
    if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowDown") {
      const td = e.currentTarget.closest("td"), tr = td?.parentElement as HTMLTableRowElement | null;
      if (!td || !tr) return;
      e.preventDefault();
      const col = Array.from(tr.children).indexOf(td);
      const campoEm = (linha: Element | null, c: number) => linha?.children[c]?.querySelector<HTMLInputElement>("input[data-rpqi]") || null;
      let alvo: HTMLInputElement | null = null;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const d = e.key === "ArrowRight" ? 1 : -1;
        for (let c = col + d; c >= 0 && c < tr.children.length && !alvo; c += d) alvo = campoEm(tr, c);
      } else {
        const d = e.key === "ArrowDown" ? 1 : -1;
        for (let l: Element | null = d > 0 ? tr.nextElementSibling : tr.previousElementSibling; l && !alvo; l = d > 0 ? l.nextElementSibling : l.previousElementSibling) alvo = campoEm(l, col);
      }
      alvo?.focus();
      return;
    }
    if (e.key !== "Enter") return; e.preventDefault();
    const campos = Array.from(gradeRef.current?.querySelectorAll<HTMLInputElement>("input[data-rpqi]") || []);
    const i = campos.indexOf(e.currentTarget);
    if (i >= 0 && campos[i + 1]) campos[i + 1].focus();
  };
  // Teclado na LISTA de modelos: ↑/↓ trocam o modelo (atualiza o centro), Enter → 1ª quantidade.
  const navModelo = (dir: 1 | -1) => {
    const arr = modelos; if (!arr.length) return;
    const cur = Math.max(0, arr.findIndex((p) => p.ref === selModelo?.ref));
    const nx = Math.min(arr.length - 1, Math.max(0, cur + dir));
    if (arr[nx]) setModeloRef(arr[nx].ref);
  };
  const onListaKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); navModelo(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); navModelo(-1); }
    else if (e.key === "Enter") { e.preventDefault(); gradeRef.current?.querySelector<HTMLInputElement>("input[data-rpqi]")?.focus(); }
  };

  // Mesma aprovação reenviada usa a mesma chave (o servidor não cria duas vezes).
  const envio = useRef({ conteudo: "", chave: "" });
  async function aprovar() {
    if (!linhas.length || !win) return;
    setSalvando(true);
    try {
      const body = linhas.map(([k, it]) => ({ ref: it.sku, cor: it.cor, tamanho: it.tam, tipo: it.tipo, modelo: it.nome, qtd: it.qtd, etiquetas: bipsDe(k).map((b) => b.cod) }));
      const modo = win.modoPronto ? "pronto" : "produzir";
      const conteudo = modo + JSON.stringify(body);
      if (envio.current.conteudo !== conteudo) envio.current = { conteudo, chave: crypto.randomUUID() };
      let r = await api.reposicaoProduzir(body, modo, envio.current.chave);
      if (r.error === "possivel_duplicada") {
        if (!(await dialog.confirmar({ titulo: "Possível duplicidade", texto: r.msg || "", okLabel: "É uma nova, criar", perigo: true }))) { setSalvando(false); return; }
        r = await api.reposicaoProduzir(body, modo, envio.current.chave, true);
      }
      if (r.error) { dialog.erro("Não consegui criar a reposição.", r.msg); setSalvando(false); return; }
      dialog.sucesso(win.modoPronto ? "Estoque pronto enviado — foi pra Aguardando lançamento." : "Reposição criada — foi pra produção (tecelagem).", `${r.criadas ?? 0} item(ns).`);
      envio.current = { conteudo: "", chave: "" };
      setWin(null); limpar(); carregarLista();
      if (win.modoPronto) { setAba("lancamento"); carregarLanc(); }
    } catch (e) { dialog.erro("Não consegui criar a reposição.", e instanceof Error ? e.message : undefined); }
    finally { setSalvando(false); }
  }


  // Peças totais de uma OP (kit já explodido nas peças pelo backend).
  const opPecas = (o: PreparaEntradaOp) => o.itens.reduce((s, it) => s + (Number(it.qtd) || 0), 0);
  const prontasLanc = useMemo(() => lancOps.filter((o) => o.pronta), [lancOps]);
  const selPecasLanc = useMemo(() => lancOps.filter((o) => selLanc.has(o.id)).reduce((s, o) => s + opPecas(o), 0), [lancOps, selLanc]);
  // EXCLUIR os lotes marcados (permissão "Excluir pedido"; o servidor só aceita o master): usa a mesma exclusão de pedido do PCP, que guarda cópia e trava
  // o que já tem Pedido de Compra. Não manda nada para o Syntech e não mexe no estoque.
  const [excluindo, setExcluindo] = useState(false);
  const excluirLotes = async () => {
    const marcados = lancOps.filter((o) => selLanc.has(o.id));
    const pedidos = [...new Set(marcados.map((o) => o.pedido_id))];
    if (!pedidos.length) return;
    const juntos = lancOps.filter((o) => pedidos.includes(o.pedido_id)); // o pedido sai inteiro
    const pecas = juntos.reduce((s, o) => s + opPecas(o), 0);
    const extra = juntos.length > marcados.length ? ` Atenção: ${juntos.length - marcados.length} lote(s) do mesmo pedido, não marcados, saem junto.` : "";
    if (!(await dialog.confirmar({ titulo: "Excluir os lotes?", texto: `Vai excluir ${juntos.length} lote(s) · ${pecas} peças. Não manda nada para o Syntech e não mexe no estoque. Não dá para desfazer por aqui.${extra}`, okLabel: "Excluir", perigo: true }))) return;
    setExcluindo(true);
    const erros: string[] = [];
    for (const id of pedidos) {
      try { await api.excluirPedido(id); } catch (e) { erros.push((e as Error).message); }
    }
    setExcluindo(false); setSelLanc(new Set()); carregarLanc();
    if (erros.length) dialog.erro(`Não consegui excluir ${erros.length} de ${pedidos.length}.`, erros[0]);
  };
  const todosMarcados = prontasLanc.length > 0 && prontasLanc.every((o) => selLanc.has(o.id));
  const marcarTodos = () => setSelLanc(todosMarcados ? new Set() : new Set(prontasLanc.map((o) => o.id)));
  const toggleLanc = (id: string) => setSelLanc((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  async function lancar() {
    const ids = [...selLanc].filter((id) => prontasLanc.some((o) => o.id === id));
    if (!ids.length) return;
    if (!(await dialog.confirmar({ titulo: "Aprovar lançamento?", texto: `Vai lançar ${ids.length} lote(s) · ${selPecasLanc} peças. Tira da fila e registra o lote (depois ele vira Pedido de Compra no Syntech). Não mexe no estoque.`, okLabel: "Aprovar lançamento" }))) return;
    setLancando(true);
    try {
      const r = await api.reposicaoLancar(ids);
      if (r.error) { dialog.erro("Não consegui lançar.", r.msg); setLancando(false); return; }
      dialog.sucesso(`Lançamento aprovado — ${r.pecas} peças em ${r.ops} lote(s).`, compraLigado ? "Aguardando o Pedido de Compra no Syntech." : "Aguardando a integração com o Syntech ser ligada.");
      setSelLanc(new Set()); carregarLanc(); carregarLista();
    } catch (e) { dialog.erro("Não consegui lançar.", e instanceof Error ? e.message : undefined); }
    finally { setLancando(false); }
  }

  const emBreve = (texto: string) => <div className="ds-table"><div className="ds-muted" style={{ padding: "28px 16px", textAlign: "center" }}>{texto}</div></div>;

  // ---- 3 PAINÉIS (dentro da janela, preenchendo a altura) ----
  const conteudoSelecao = () => (
    <>
    {win?.modoPronto && !win.etiquetas && (
      <div className="rp-bip">
        <label htmlFor="rp-leitor">Bipar etiqueta</label>
        <input id="rp-leitor" ref={leitorRef} autoFocus autoComplete="off" value={leitura} placeholder="Passe o leitor aqui"
          onChange={(e) => setLeitura(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" || (e.key === "Tab" && leitura.trim())) { e.preventDefault(); lerEtiqueta(); } }} />
        <span className={"rp-bipmsg" + (bip && !lendo ? (bip.ok ? " ok" : " erro") : "")} role="status">{lendo ? "Conferindo…" : bip ? bip.msg : "Cada etiqueta soma 1 e só vale uma vez."}</span>
        <button className="ds-btn ds-sm ds-sec" disabled={!bipadas.length} onClick={desfazerLeitura}>Desfazer última</button>
      </div>
    )}
    <div className="rp-op rp-fill">
      {/* ESQUERDA — modelos (categoria ACIMA da busca) */}
      <div className="rp-col">
        <div className="rp-ch">Modelos</div>
        <div className="rp-lf">
          <select value={categoria} onChange={(e) => setCategoria(e.target.value)}>{catsVisiveis(!!win?.modoPronto).map((c) => <option key={c} value={c}>{escrita(c)}</option>)}</select>
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar modelo ou código" />
        </div>
        <div className="rp-body" tabIndex={0} ref={listaRef} onKeyDown={onListaKey} title="use ↑/↓ pra trocar de modelo · Enter vai pra quantidade">
          {carregando ? <div className="rp-empty">Carregando catálogo…</div>
            : erro ? <div className="rp-empty">{erro}</div>
            : modelos.length === 0 ? <div className="rp-empty">Nenhum modelo com esses filtros.</div>
            : modelos.map((p) => { const n = selDoModelo(p.ref); const on = selModelo?.ref === p.ref; return (
              <div key={p.ref} ref={on ? selRowRef : undefined} className={"rp-mrow" + (on ? " on" : "")} onClick={() => setModeloRef(p.ref)}>
                {escrita(p.nome)}<span className="sp" /><span className={"rp-mb" + (n ? " has" : "")}>{n}</span>
              </div>); })}
        </div>
      </div>

      {/* CENTRO — grade cor × tamanho */}
      <div className="rp-col mid">
        <div className="rp-ch">{win?.etiquetas ? "Quantas etiquetas" : "Reposição"} | {escrita(selModelo?.nome) || "—"}</div>
        <div className="rp-body" ref={gradeRef}>
          {!selModelo ? <div className="rp-empty">Selecione um modelo à esquerda.</div>
            : colunas.length === 0 ? <div className="rp-empty">Sem cores/tamanhos cadastrados pra este modelo.</div>
            : (
              <table className="rp-grid">
                <thead><tr><th className="corh">Cor</th>{colunas.map((c) => <th key={c.sku + c.codigo}>{c.titulo}<br /><span style={{ fontWeight: 400, textTransform: "none" }}>{c.medidas}</span>{capaDaColuna(c) && <span className={"rp-capa" + (capaDaColuna(c).startsWith("55") ? " c55" : "")}>Capa {capaDaColuna(c)}</span>}</th>)}</tr></thead>
                <tbody>{[...selModelo.cores].sort((x, y) => x.nome.localeCompare(y.nome, "pt", { sensitivity: "base" })).map((cc) => (
                  <tr key={cc.nome}><td className="cor">{escrita(cc.nome)}</td>
                    {colunas.map((c) => {
                      const it = cc.itens.find((x) => x.sku === c.sku && x.codigo === c.codigo);
                      if (!it) return <td key={c.sku + c.codigo} className="block" />;
                      const q = qtdDe(selModelo.ref, it.sku, cc.nome, it.codigo);
                      return (<td key={c.sku + c.codigo} className="cell">
                        <input data-rpqi inputMode="numeric" readOnly={bipsDe(keyDe(selModelo.ref, it.sku, cc.nome, it.codigo)).length > 0} title={bipsDe(keyDe(selModelo.ref, it.sku, cc.nome, it.codigo)).length ? "Quantidade da bipagem: use Desfazer última ou remova ao lado" : undefined} className={q > 0 ? "has" : ""} value={q ? String(q) : ""} placeholder="0"
                          onFocus={(e) => e.currentTarget.select()} onKeyDown={onEnter}
                          onChange={(e) => setQtyKey(keyDe(selModelo.ref, it.sku, cc.nome, it.codigo), { ref: selModelo.ref, nome: selModelo.nome, sku: it.sku, cor: cc.nome, tam: it.codigo, label: nomeDe(it), tipo: it.tipo }, e.target.value)} />
                      </td>);
                    })}
                  </tr>))}
                </tbody>
              </table>
            )}
        </div>
      </div>

      {/* DIREITA — resumo editável */}
      <div className="rp-col">
        <div className="rp-ch">{win?.etiquetas ? "Etiquetas a imprimir" : "Resumo da reposição"}</div>
        <div className="rp-body rp-sum">
          {resumo.length === 0 ? <div className="rp-empty">Nenhum item ainda.<br />Digite as quantidades na grade.</div>
            : resumo.map((g) => (
              <div key={g.ref} className="rp-sg">
                <div className="rp-sgh">{escrita(g.nome)}</div>
                {g.itens.map((i) => (
                  <div key={i.k} className="rp-si">
                    <span className="nm">{escrita(i.cor)} <span className="tm">· {i.label}</span></span>
                    <input inputMode="numeric" readOnly={bipsDe(i.k).length > 0} value={String(i.qtd)} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setQtyKey(i.k, i.meta, e.target.value)} />
                    <button className="rx" title="remover" onClick={() => { bipsDe(i.k).forEach((b) => jaLidas.current.delete(b.cod)); setBipadas((l) => l.filter((b) => b.k !== i.k)); setQtyKey(i.k, i.meta, "0"); }}>✕</button>
                  </div>
                ))}
              </div>
            ))}
        </div>
      </div>
    </div>
    </>
  );

  const conteudoConferencia = () => (
    <table className="ds-itab"><thead><tr><th>Modelo</th><th>Cor</th><th>Tamanho</th><th className="ds-r">Qtd</th></tr></thead>
      <tbody>{linhas.map(([k, it]) => (<tr key={k}><td>{escrita(it.nome)}</td><td>{escrita(it.cor)}</td><td className="ds-num">{it.label || it.tam}</td><td className="ds-r ds-num" style={{ fontWeight: 700 }}>{it.qtd}</td></tr>))}</tbody>
    </table>
  );

  const conteudoAprovacao = () => (
    <>
      <div className="ds-seclab">Aprovação</div>
      <div className="ds-fgrid ds-c3" style={{ marginBottom: 14 }}>
        <div className="ds-field ds-ro"><label>Kits</label><input readOnly value={String(tot.kits)} /></div>
        <div className="ds-field ds-ro"><label>Avulsos (capa / almofada)</label><input readOnly value={`${tot.capas} / ${tot.almof}`} /></div>
        <div className="ds-field ds-ro"><label>Destino</label><input readOnly value={win!.modoPronto ? "Aguardando lançamento" : "Produção interna (PCP)"} /></div>
      </div>
      <div className="ds-field"><label>Observação (opcional)</label><input value={observacao} onChange={(e) => setObservacao(e.target.value)} placeholder="Ex.: reposição coleção verão" /></div>
      <div className="ds-muted" style={{ fontSize: 12.5, marginTop: 10 }}>Só é criado quando você clica em <b>{win!.modoPronto ? "Aprovar lançamento" : "Aprovar reposição"}</b>. Fechar ou cancelar não cria nada e não mexe no estoque. {compraLigado ? "Integração Syntech ativa." : "Integração Syntech desligada."}</div>
    </>
  );

  return (
    <>
      <div className="ds-pagehd">
        <div><div className="ds-crumb">Estoque › Reposição</div><h1 className="ds-title">Reposição de estoque</h1></div>
        <span className="ds-sp" />
        {pNova && <button className="ds-btn ds-pri" onClick={() => abrirWin(false)}><IcoPlus />Nova reposição</button>}
        <MaisAcoes itens={[
          ...(pPronto ? [{ rotulo: "Lançar estoque pronto", icone: <IcoBox />, onClick: () => abrirWin(true) }] : []),
          ...(pEtiq ? [{ rotulo: "Etiquetas de kit", icone: <IcoBarras />, onClick: abrirEtiquetas }] : []),
        ]} />
      </div>

      <div className="ds-kpis" style={{ gridTemplateColumns: "repeat(4,1fr)" }}>
        <Kpi cor="red" ic="alert" label="Abaixo do mínimo" valor="—" dica="depende do saldo do Syntech" />
        <Kpi cor="teal" ic="yarn" label="Em produção" valor="—" dica="reposição em fabricação" />
        <Kpi cor="amber" ic="check" label="Aguardando lançamento" valor={String(prontasLanc.length)} />
        <Kpi cor="blue" ic="truck" label="Aguardando recebimento" valor="—" dica="depois da integração" />
      </div>

      <div className="ds-syncbar">
        <span className="ds-sdot" style={{ background: compraLigado ? "var(--ds-teal)" : "var(--ds-faint)" }} />
        <span><b>Integração Syntech</b> <span className="ds-sk">· {compraLigado ? "ativa — criando pedidos de compra" : "desativada"}</span></span>
        <span className="ds-sp" />
        {podeLigar && <button className={"ds-btn ds-sm " + (compraLigado ? "ds-out" : "ds-pri")} onClick={toggleCompra}>{compraLigado ? "Desligar integração" : "Ligar integração"}</button>}
        <button className="ds-btn ds-sm ds-sec" onClick={() => { carregarLista(); if (aba === "historico") carregarLotes(); else if (aba === "lancamento") carregarLanc(); }}><IcoRefresh />Atualizar</button>
      </div>

      <div className="ds-tabs2">
        {abasVis.map(([a, l]) => (
          <button key={a} className={"ds-tab2" + (aba === a ? " ds-on" : "")} onClick={() => setAba(a)}>{l}</button>
        ))}
      </div>

      {abasVis.length === 0 ? null : aba === "historico" ? (
        <div className="ds-table ds-m-lista">
          <div className="ds-colh ds-dt-row ds-h" style={{ gridTemplateColumns: HIST_COLS }}><span>Lote</span><span>Data</span><span className="ds-r">Peças</span><span>Compra Syntech</span><span>Situação</span></div>
          {carregLotes ? <div className="ds-muted" style={{ padding: 18 }}>Carregando…</div>
            : lotes.length === 0 ? <div className="ds-muted" style={{ padding: 18 }}>Nenhum lançamento ainda.</div>
            : lotes.map((l, i) => (
              <div key={l.id} className={"ds-row ds-dt-row ds-b" + (i % 2 ? " ds-alt" : "")} style={{ gridTemplateColumns: HIST_COLS, cursor: "pointer" }} title="Clique pra conferir o que tem neste pedido" onClick={() => abrirDetalhe(l.id)}>
                <span className="ds-ref" data-t="1">{l.id.slice(0, 8)}</span>
                <span className="ds-num" data-label="Data">{brData(l.criado_em)}</span>
                <span className="ds-r ds-num" data-label="Peças" style={{ fontWeight: 700 }}>{l.total_pecas}</span>
                <span className="ds-ref" data-label="Compra Syntech">{l.syntech_pc_numero ? `PC ${l.syntech_pc_numero}` : "—"}</span>
                <span data-b="1" data-quebra="1">{loteBadge(l.status, l.erro)}</span>
              </div>
            ))}
        </div>
      ) : aba === "inteligente" ? emBreve("A reposição inteligente (mínimo / ideal / saldo) lê o saldo do Syntech — ainda não está pronta.")
        : (
          <>
            <div className="ds-table ds-m-lista">
              <div className="ds-colh ds-dt-row ds-h" style={{ gridTemplateColumns: LANC_COLS }}><span className="ds-c">{prontasLanc.length > 0 && <button type="button" className={"ds-chk" + (todosMarcados ? " ds-on" : "")} aria-pressed={todosMarcados} onClick={marcarTodos} title={todosMarcados ? "Desmarcar todos" : "Selecionar todos"} aria-label="Selecionar todos" style={{ width: 20, height: 20 }} />}</span><span>Origem</span><span>Modelo</span><span className="ds-r">Peças</span><span>Situação</span></div>
              {carregLanc ? <div className="ds-muted" style={{ padding: 18 }}>Carregando…</div>
                : lancOps.length === 0 ? <div className="ds-muted" style={{ padding: 18 }}>Nada aguardando lançamento no momento.</div>
                : lancOps.map((o, i) => { const marc = selLanc.has(o.id); return (
                  <div key={o.id} className={"ds-row ds-dt-row ds-b" + (i % 2 ? " ds-alt" : "") + (marc ? " ds-sel" : "")} style={{ gridTemplateColumns: LANC_COLS, cursor: "pointer", userSelect: "none" }} title="Dois cliques: ver o que foi bipado" onDoubleClick={() => setVerOp(o)}>
                    <span className="ds-c" onDoubleClick={(e) => e.stopPropagation()}>{o.pronta ? <button type="button" className={"ds-chk" + (marc ? " ds-on" : "")} onClick={() => toggleLanc(o.id)} title="selecionar lote" style={{ width: 20, height: 20 }} /> : <span className="ds-muted" style={{ fontSize: 16 }}>·</span>}</span>
                    <span className="ds-ref" data-t="1">{o.numero || o.pedido_id.slice(0, 6)}</span>
                    <span data-label="Modelo">{escrita(o.modelo)}</span>
                    <span className="ds-r ds-num" data-label="Peças" style={{ fontWeight: 700 }}>{opPecas(o)}</span>
                    <span data-b="1">{o.pronta ? <span className="ds-badge ds-tec">Pronta</span> : <span className="ds-badge ds-lib">Em produção</span>}</span>
                  </div>); })}
            </div>
            {prontasLanc.length > 0 && (
              <div className="ds-actbar">
                <span className="ds-ai"><b>{[...selLanc].filter((id) => prontasLanc.some((o) => o.id === id)).length}</b> lote(s) · <b className="ds-num">{selPecasLanc}</b> peças</span>
                <button className="ds-btn ds-ghost" disabled={todosMarcados} onClick={marcarTodos}>Selecionar todos</button>
                <button className="ds-btn ds-ghost" onClick={() => setSelLanc(new Set())}>Limpar</button>
                {podeFuncaoRigida(eu, "pedido.excluir") && <button className="ds-btn ds-sec" disabled={excluindo || lancando || selLanc.size === 0} onClick={excluirLotes}>{excluindo ? "Excluindo…" : "Excluir"}</button>}
                <span className="ds-sp" />
                <button className="ds-btn ds-pri" disabled={lancando || [...selLanc].filter((id) => prontasLanc.some((o) => o.id === id)).length === 0} onClick={lancar}><IcoCheck />Aprovar lançamento</button>
              </div>
            )}
            <div className="ds-muted" style={{ fontSize: 12.5, marginTop: 10, marginBottom: 14 }}>Só lança lote <b>pronto</b> e <b>completo</b>. Aprovar registra o lote e tira da fila; depois ele vira o Pedido de Compra no Syntech. Não mexe no estoque. Dois cliques numa linha mostram o que foi bipado.</div>
          </>
        )}

      {/* JANELA INTERNA DE LANÇAMENTO — Seleção → Conferência → Aprovação (na MESMA janela) */}
      {win && (
        <Backdrop onFechar={fecharWin} z={90} pad={win.max ? 0 : "18px 14px"}>
          <div className="ds-win" onMouseDown={(e) => e.stopPropagation()}
            style={win.max
              ? { position: "relative", width: "100vw", height: "100vh", maxWidth: "none", borderRadius: 0 }
              : { position: "relative", width: "min(1320px,97vw)", height: "min(880px,94vh)" }}>
            <div className="ds-win-t"><IcoDoc /><span className="ds-tt">{win.etiquetas ? "Etiquetas de kit" : win.modoPronto ? (saindo ? "Saída de estoque" : "Lançar estoque pronto") : "Nova reposição"}</span>
              <span className="ds-mw">
                <button className="ds-wc" title={win.max ? "Restaurar" : "Maximizar"} onClick={() => setWin({ ...win, max: !win.max })}>{win.max ? <IcoRestore /> : <IcoMax />}</button>
                <button className="ds-wc ds-cl" title="Fechar" onClick={fecharWin}><IcoClose /></button>
              </span>
            </div>
            {win.modoPronto && !win.etiquetas && <div className="sd-modos" role="group" aria-label="Entrada ou saída">
              <button type="button" className={"ds-btn ds-sm " + (saindo ? "ds-sec" : "ds-pri")} aria-pressed={!saindo} onClick={() => setSaindo(false)}>Entrada</button>
              <button type="button" className={"ds-btn ds-sm " + (saindo ? "ds-pri" : "ds-sec")} aria-pressed={saindo} onClick={() => setSaindo(true)}>Saída</button>
            </div>}
            {saindo && win.modoPronto ? <SaidaEstoque onFechar={fecharWin} produtos={produtos} categorias={catsVisiveis(true)} /> : <>
            {!win.etiquetas && <div className="ds-steps">
              <div className={"ds-step" + (win.passo === "selecao" ? " ds-on" : " ds-done")}><span className="ds-stepn">1</span>Seleção</div>
              <div className={"ds-step" + (win.passo === "conferencia" ? " ds-on" : win.passo === "aprovacao" ? " ds-done" : "")}><span className="ds-stepn">2</span>Conferência</div>
              <div className={"ds-step" + (win.passo === "aprovacao" ? " ds-on" : "")}><span className="ds-stepn">3</span>Aprovação</div>
            </div>}

            {win.passo === "selecao"
              ? <div className="ds-win-body" style={{ padding: 0, overflow: "hidden", display: "flex", flexDirection: "column" }}>{conteudoSelecao()}</div>
              : <div className="ds-win-body">{win.passo === "conferencia" ? conteudoConferencia() : conteudoAprovacao()}</div>}

            {win.etiquetas ? (
            <div className="ds-win-foot">
              <span className="rp-tt">Etiquetas <b>{totalEtq}</b>{rolo.cols > 1 && totalEtq % rolo.cols ? <small> · sobra {rolo.cols - (totalEtq % rolo.cols)} em branco no rolo de {rolo.cols} colunas</small> : null}</span>
              <select className="rp-rolo" aria-label="Tamanho da etiqueta" value={`${rolo.w}x${rolo.h}`} onChange={(e) => { const [w, h] = e.target.value.split("x").map(Number); mudarRolo({ ...rolo, w, h }); }}>
                {ROLOS.map((r) => <option key={r} value={r}>{r.replace("x", " × ")} mm</option>)}
              </select>
              <select className="rp-rolo" aria-label="Colunas do rolo" value={String(rolo.cols)} onChange={(e) => mudarRolo({ ...rolo, cols: Number(e.target.value) || 1 })}>
                <option value="1">1 coluna</option><option value="2">2 colunas</option><option value="3">3 colunas</option>
              </select>
              {linhas.some(([, it]) => /^ED\d/i.test(it.sku) && refEdEstoque(it.sku, it.tipo)) && <select className="rp-rolo" aria-label="Lote do fio" title="Lote do fio impresso nas etiquetas da Edição Limitada" value={loteFio} onChange={(e) => setLoteFio(e.target.value)}>
                <option value="">Lote do fio: nenhum</option>
                {lotesFio.map((l) => <option key={l.id} value={l.codigo}>{l.codigo} · {l.cor}{l.fio_nome ? " · " + l.fio_nome : ""}</option>)}
              </select>}
              <label className="rp-tt rp-opt" title="Use quando uma etiqueta se perdeu: gera número novo e não soma estoque. Não bipe como entrada.">
                <input type="checkbox" checked={substituta} onChange={(e) => setSubstituta(e.target.checked)} /> Repor etiqueta perdida
              </label>
              <span className="ds-sp" />
              <button className="ds-btn ds-sm ds-sec" disabled={!linhas.length} onClick={limpar}>Limpar seleção</button>
              <button className="ds-btn ds-sm ds-out" onClick={fecharWin}>Fechar</button>
              <button className="ds-btn ds-sm ds-out" disabled={!linhas.length} onClick={() => imprimirEtiquetas(true)}>Imprimir teste</button>
              <button className="ds-btn ds-sm ds-pri" disabled={!linhas.length || imprimindo} onClick={() => imprimirEtiquetas(false)}>{imprimindo ? "Gerando…" : "Imprimir etiquetas"}</button>
            </div>
            ) : (
            <div className="ds-win-foot">
              <span className="rp-tt">Kits <b>{tot.kits}</b></span>
              <span className="rp-tt">Capas avulsas <b>{tot.capas}</b></span>
              <span className="rp-tt">Almofadas avulsas <b>{tot.almof}</b></span>
              <span className="rp-tt">Modelos <b>{tot.modelos}</b></span>
              <span className="ds-sp" />
              {win.passo === "selecao" && <button className="ds-btn ds-sm ds-sec" disabled={!linhas.length} onClick={limpar}>Limpar seleção</button>}
              <button className="ds-btn ds-sm ds-out" disabled={salvando} onClick={fecharWin}>Cancelar</button>
              {win.passo !== "selecao" && <button className="ds-btn ds-sm ds-out" disabled={salvando} onClick={() => setWin({ ...win, passo: win.passo === "aprovacao" ? "conferencia" : "selecao" })}>Voltar</button>}
              {win.passo === "aprovacao"
                ? <button className="ds-btn ds-sm ds-pri" disabled={salvando || !linhas.length} onClick={aprovar}><IcoCheck />{win.modoPronto ? "Aprovar lançamento" : "Aprovar reposição"}</button>
                : <button className="ds-btn ds-sm ds-pri" disabled={!linhas.length || lendo > 0} onClick={() => setWin({ ...win, passo: win.passo === "selecao" ? "conferencia" : "aprovacao" })}><IcoArrow />Avançar</button>}
            </div>
            )}
            </>}
          </div>
        </Backdrop>
      )}

      {/* O QUE FOI BIPADO neste lote que ainda aguarda lançamento (só leitura) */}
      {verOp && (
        <Backdrop onFechar={() => setVerOp(null)} z={90} pad="18px 14px">
          <div className="ds-win" onMouseDown={(e) => e.stopPropagation()} style={{ position: "relative", width: "min(760px,96vw)", maxHeight: "92vh" }}>
            <div className="ds-win-t"><IcoDoc /><span className="ds-tt">{verOp.numero || verOp.pedido_id.slice(0, 6)} — {escrita(verOp.modelo)}</span>
              <span className="ds-mw"><button className="ds-wc ds-cl" title="Fechar" onClick={() => setVerOp(null)}><IcoClose /></button></span></div>
            <div className="ds-win-body">
              <table className="ds-itab">
                <thead><tr><th>Produto</th><th>Cor</th><th>Tamanho</th><th className="ds-r">Qtd</th></tr></thead>
                <tbody>{verOp.itens.map((it, k) => (
                  <tr key={k}><td>{escrita(it.produto)} <span className="ds-muted">{it.ref}</span></td><td>{escrita(it.cor)}</td><td className="ds-num">{it.medida ? escrita(it.medida.replace(/\s*[xX×]\s*/, " × ")) : it.tamanho || "—"}</td><td className="ds-r ds-num" style={{ fontWeight: 700 }}>{it.qtd}</td></tr>))}
                </tbody>
              </table>
              <div style={{ fontWeight: 700, margin: "16px 0 6px" }}>Etiquetas bipadas: {verOp.bipadas?.length || 0}</div>
              {!verOp.bipadas?.length ? <div className="ds-muted" style={{ padding: "8px 0" }}>Nenhuma etiqueta bipada neste lote (veio da produção ou é anterior à bipagem).</div>
                : (
                  <table className="ds-itab">
                    <thead><tr><th>Etiqueta</th><th>Data e hora</th><th>Quem bipou</th></tr></thead>
                    <tbody>{verOp.bipadas.map((b) => (
                      <tr key={b.codigo}><td className="ds-ref">{b.codigo}</td><td className="ds-num">{dataHora(b.em)}</td><td>{escrita(b.por) || "—"}</td></tr>))}
                    </tbody>
                  </table>
                )}
            </div>
            <div className="ds-win-foot"><span className="ds-sp" /><button className="ds-btn ds-sm ds-pri" onClick={() => setVerOp(null)}>Fechar</button></div>
          </div>
        </Backdrop>
      )}

      {/* CONFERÊNCIA — o que tem no Pedido de Compra deste lote (itens explodidos) */}
      {detId && (
        <Backdrop onFechar={fecharDet} z={90} pad="18px 14px">
          <div className="ds-win" onMouseDown={(e) => e.stopPropagation()} style={{ position: "relative", width: "min(920px,96vw)", maxHeight: "92vh" }}>
            <div className="ds-win-t"><IcoDoc /><span className="ds-tt">Conferir pedido{det?.lote.pc_numero ? " — PC " + det.lote.pc_numero : ""}</span>
              <span className="ds-mw"><button className="ds-wc ds-cl" title="Fechar" onClick={fecharDet}><IcoClose /></button></span></div>
            <div className="ds-win-body">
              {carregDet && !det ? <div className="ds-muted" style={{ padding: 28, textAlign: "center" }}>Carregando…</div>
                : det ? (
                  <>
                    <div className="ds-fgrid ds-c3" style={{ marginBottom: 14 }}>
                      <div className="ds-field ds-ro"><label>Fornecedor</label><input readOnly value={det.lote.fornecedor} /></div>
                      <div className="ds-field ds-ro"><label>Compra Syntech</label><input readOnly value={det.lote.pc_numero ? "PC " + det.lote.pc_numero : "—"} /></div>
                      <div className="ds-field ds-ro"><label>Peças · Valor</label><input readOnly value={`${det.lote.total_pecas} · R$ ${det.lote.total_valor.toFixed(2)}`} /></div>
                    </div>
                    {det.itens.length === 0 ? <div className="ds-muted" style={{ padding: 18, textAlign: "center" }}>Sem itens pra mostrar.</div>
                      : (
                        <table className="ds-itab">
                          <thead><tr><th>Código</th><th>Modelo</th><th>Cor</th><th>Tamanho</th><th className="ds-r">Qtd</th><th className="ds-r">Preço</th><th className="ds-r">Total</th></tr></thead>
                          <tbody>{det.itens.map((it, k) => (
                            <tr key={k}>
                              <td className="ds-ref">{it.cod_prod}</td><td>{escrita(it.modelo)}</td><td>{escrita(it.cor)}</td>
                              <td className="ds-num">{it.tamanho}</td>
                              <td className="ds-r ds-num" style={{ fontWeight: 700 }}>{it.qtd}</td>
                              <td className="ds-r ds-num">{it.preco.toFixed(2)}</td>
                              <td className="ds-r ds-num" style={{ fontWeight: 700 }}>{(it.qtd * it.preco).toFixed(2)}</td>
                            </tr>))}
                          </tbody>
                        </table>
                      )}
                  </>
                ) : null}
            </div>
            <div className="ds-win-foot"><span className="ds-sp" /><button className="ds-btn ds-sm ds-pri" onClick={fecharDet}>Fechar</button></div>
          </div>
        </Backdrop>
      )}
    </>
  );
}

const HIST_COLS = "minmax(140px,1fr) 120px 90px 140px 180px";
const LANC_COLS = "44px 120px minmax(180px,1fr) 90px 160px";
function loteBadge(status: string, erro: string | null) {
  if (status === "erro") return <span className="ds-badge" style={{ color: "var(--ds-red)", background: "#fde8e8" }} title={erro || ""}>Erro de integração</span>;
  if (status === "cancelado") return <span className="ds-badge ds-paus" title={erro || ""}>Cancelado</span>;
  if (status === "entrada_confirmada") return <span className="ds-badge ds-prod">Entrada confirmada</span>;
  if (status === "aguardando_recebimento") return <span className="ds-badge ds-tec">Aguardando recebimento</span>;
  return <span className="ds-badge ds-paus">Aguardando integração</span>;
}

function Kpi({ cor, ic, label, valor, dica }: { cor: "red" | "teal" | "amber" | "blue"; ic: "alert" | "yarn" | "check" | "truck"; label: string; valor: string; dica?: string }) {
  const map = { red: ["#fde8e8", "#b91c1c"], teal: ["var(--ds-teal-soft)", "var(--ds-teal-ink)"], amber: ["var(--ds-amber-soft)", "var(--ds-amber)"], blue: ["#e7eefb", "var(--ds-blue)"] } as const;
  const [bg, fg] = map[cor];
  return (
    <div className="ds-kpi" title={dica || ""}>
      <span className="ds-ic" style={{ background: bg, color: fg, width: 42, height: 42, borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center" }}><Ico ic={ic} /></span>
      <span style={{ display: "flex", flexDirection: "column", gap: 4 }}><span className="ds-kl">{label}</span><span className="ds-kn" style={{ color: fg }}>{valor}</span></span>
    </div>
  );
}

function Backdrop({ children, onFechar, z = 80, pad = "24px 16px" }: { children: ReactNode; onFechar: () => void; z?: number; pad?: number | string }) {
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: z, display: "flex", alignItems: "center", justifyContent: "center", padding: pad, background: "rgba(23,37,63,.28)" }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>{children}</div>
  );
}

const Ico = ({ ic }: { ic: "alert" | "yarn" | "check" | "truck" }) => {
  const p = { width: 20, height: 20, fill: "none", stroke: "currentColor", strokeWidth: 1.7, viewBox: "0 0 24 24" } as const;
  if (ic === "alert") return <svg {...p}><path d="M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /></svg>;
  if (ic === "yarn") return <svg {...p}><path d="M3 8c3 1.5 6 1.5 9 0s6-1.5 9 0M3 14c3 1.5 6 1.5 9 0s6-1.5 9 0" /></svg>;
  if (ic === "truck") return <svg {...p}><path d="M1 3h15v13H1zM16 8h4l3 3v5h-7zM5.5 19a2 2 0 1 0 0-.1M18.5 19a2 2 0 1 0 0-.1" /></svg>;
  return <svg {...p}><path d="M9 11l3 3 8-8M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></svg>;
};
const IcoRefresh = () => <svg width={14} height={14} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-2.6-6.4M21 4v5h-5" /></svg>;
const IcoArrow = () => <svg width={14} height={14} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6" /></svg>;
const IcoCheck = () => <svg width={15} height={15} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5" /></svg>;
const IcoClose = () => <svg width={14} height={14} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18" /></svg>;
const IcoDoc = () => <svg width={16} height={16} fill="none" stroke="#9fb0cc" strokeWidth={1.7} viewBox="0 0 24 24"><path d="M7 3h7l5 5v13H7z" /><path d="M14 3v5h5" /></svg>;
const IcoMax = () => <svg width={13} height={13} fill="none" stroke="currentColor" strokeWidth={1.9} viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="1.5" /></svg>;
const IcoRestore = () => <svg width={13} height={13} fill="none" stroke="currentColor" strokeWidth={1.9} viewBox="0 0 24 24"><rect x="8" y="3" width="13" height="13" rx="1.5" /><path d="M3 8v12a1 1 0 0 0 1 1h12" /></svg>;
const IcoPlus = () => <svg width={15} height={15} fill="none" stroke="currentColor" strokeWidth={1.9} viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg>;
const IcoBarras = () => <svg width={15} height={15} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><path d="M3 5v14M7 5v14M10 5v14M14 5v14M17 5v14M21 5v14" /></svg>;
const IcoBox = () => <svg width={15} height={15} fill="none" stroke="currentColor" strokeWidth={1.7} viewBox="0 0 24 24"><path d="M21 8 12 3 3 8l9 5 9-5zM3 8v8l9 5 9-5V8M12 13v8" /></svg>;
