import { useEffect, useMemo, useState, type Dispatch, type SetStateAction, type ReactNode } from "react";
import { api, type CardProducao, type ItemPedidoEstoque, type RomaneioPedido, type PreparaEntradaOp } from "../api";
import "../tecelagem-nova.css";
import { historico } from "../historico";
import { getUser, podeFuncao } from "../auth";
import { RomaneioModal } from "../pages/Romaneios";
import { ConferenciaBipagemModal } from "./ConferenciaExpedicaoModal";

const SETOR_LABEL: Record<string, string> = {
  tecelagem: "Tecelagem", passadoria: "Passadoria", corte: "Corte",
  costura: "Costura", revisao: "Revisão", estoque: "Estoque", expedicao: "Expedição",
};
// Ordem dos setores da produção (usada no atalho de master "pular etapa").
const SETORES = ["tecelagem", "passadoria", "corte", "costura", "revisao", "estoque", "expedicao"];

const TIPO: Record<string, { label: string; cls: string }> = {
  "parte-1": { label: "PARTE 1", cls: "p1" },
  "parte-2": { label: "PARTE 2", cls: "p2" },
  "parte-unica": { label: "ÚNICA", cls: "unica" },
  "pronta-entrega": { label: "KIT", cls: "kit" },
};
// Parte "real" ignorando o sufixo "#op" de cards desmembrados (parte-unica#3768).
const basePart = (p: string) => (p || "").split("#")[0];

// Card de produção → objeto que o RomaneioModal espera (ele completa o resto via api.obterRomaneio).
function cardParaRomaneio(c: CardProducao): RomaneioPedido {
  return {
    pedido_id: c.pedido_id,
    numero: c.numero_erp || c.op || c.codigo_pai || c.pedido_id.slice(0, 6),
    cliente_nome: c.cliente_nome || "",
    data_pedido: c.data_pedido ?? null,
    data_entrega: c.data_entrega ?? null,
    reposicao: !!c.reposicao,
    peseirasMantas: 0,
    almofadasCapas: 0,
    outros: 0,
    totalPecas: c.pecas || 0,
  };
}
// Verbo do setor para o selo de prioridade de estoque ("TECER 1º", "CORTAR 1º"…).
const verboSetor = (setor?: string) =>
  setor === "tecelagem" ? "TECER" : setor === "corte" ? "CORTAR" : setor === "costura" ? "COSTURAR"
  : setor === "passadoria" ? "PASSAR" : setor === "revisao" ? "REVISAR" : "FAZER";
const opCodigo = (c: CardProducao) => {
  const kit = basePart(c.parte) === "pronta-entrega";
  // Card desmembrado mostra a OP de origem (número do pedido original).
  if (c.op) return (kit ? "KIT " : "OP ") + c.op;
  // Consolidada (código pai) = "Explosão"; pedido sozinho mantém o número.
  if (c.codigo_pai) return (kit ? "KIT " : "Explosão ") + c.codigo_pai;
  return (kit ? "KIT " : "OP ") + (c.numero_erp || c.pedido_id.slice(0, 6));
};
// Card que ainda é uma OP consolidada inteira (pode ser desmembrado).
const ehConsolidada = (c: CardProducao) => !!c.codigo_pai && (c.numero_erp || "").includes(",") && !c.op;
const br = (d?: string | null) => {
  if (!d) return "—";
  const m = d.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}` : d;
};
const brLong = (d?: string | null) => {
  if (!d) return "—";
  const m = d.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : d;
};
const SETOR_INFO: Record<string, { nome: string; ic: string; cor: string }> = {
  tecelagem: { nome: "Tecelagem", ic: "🧶", cor: "#6366f1" },
  passadoria: { nome: "Passadoria", ic: "🔥", cor: "#f97316" },
  corte: { nome: "Corte", ic: "✂️", cor: "#06b6d4" },
  costura: { nome: "Costura", ic: "🪡", cor: "#ec4899" },
  revisao: { nome: "Revisão", ic: "🔍", cor: "#eab308" },
  expedicao: { nome: "Expedição", ic: "📦", cor: "#22c55e" },
};
const dur = (min: number) => {
  if (min < 1) return "agora";
  if (min < 60) return `${min}min`;
  const h = Math.floor(min / 60), m = min % 60;
  if (h < 24) return m ? `${h}h ${m}min` : `${h}h`;
  const d = Math.floor(h / 24), hh = h % 24;
  return hh ? `${d}d ${hh}h` : `${d}d`;
};
// Vendedor às vezes vem poluído do PDF ("PEDRO HENRIQUE 35992103017 EMITENTE Entrega:…").
// Mostra só o nome: corta no 1º número longo ou nas palavras de ruído.
const limparVendedor = (v?: string | null) => {
  if (!v) return "—";
  let s = v.split(/\s+\d{4,}/)[0];
  s = s.split(/\s*\b(EMITENTE|ENTREGA|TRANSPORTADOR|FONES?|OBS|ADICION|CNPJ|CPF|RG|INSCR)/i)[0];
  s = s.replace(/[-–·,;:]+\s*$/, "").trim();
  return s || "—";
};
const brDT = (s?: string | null) => {
  if (!s) return "—";
  const d = new Date(s.replace(" ", "T") + (s.includes("Z") ? "" : "Z"));
  return isNaN(+d) ? "—" : d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
};

export type Acao = "fazer" | "finalizar" | "enviar" | "defeito" | "voltar" | "devolverDefeito";
// Ação de produção → permissão de função. Usado para ESCONDER botões sem permissão (o backend
// também recusa a ação). Admin / usuário legado (não configurado) passam por tudo.
const ACAO_PERM: Record<Acao, string> = {
  fazer: "producao.iniciar",
  finalizar: "producao.finalizar",
  enviar: "producao.enviar",
  voltar: "producao.voltar",
  defeito: "producao.defeito",
  devolverDefeito: "producao.devolver",
};
export const podeAcao = (acao: Acao) => podeFuncao(getUser(), ACAO_PERM[acao]);
// PCP: pode tirar o cadeado do pedido? (o admin decide quem tem a função pcp.liberar)
export const podeLiberar = () => podeFuncao(getUser(), "pcp.liberar");
export interface ColCfg {
  cor: "aguardando" | "fazendo" | "pronto" | "prioridade" | "defeito";
  titulo: string;
  sub: string;
  status: "aguardando" | "fazendo" | "pronto" | "defeito";
  tipos?: string[];
  galgaUnica?: 3 | 7; // na coluna por máquina, só aceita a PARTE ÚNICA dessa galga (3 ou 7)
  acao: Acao;
  corCard?: "p1" | "p2" | "unica" | "kit"; // pinta o cabeçalho com a cor do card (tipo da peça)
  operador?: string; // filtra cards por costureira/operador (coluna por pessoa)
  botaoLabel?: string; // sobrescreve o texto do botão da coluna
  acaoExtra?: Acao; // botão secundário no card (ex.: "Defeito")
  somentePrioridade?: boolean; // coluna "passar na frente"
}
export interface QuadroCfg {
  setor: string;
  titulo: string;
  fazerLabel: string;
  fazendoLabel: string;
  proxSetor: string | null;
  pedeMaquina: boolean;
  recursoLabel: string;
  recursoTotal: number;
  statRecursoLabel: string;
  statFila: string;
  statFazendo: string;
  statPronto: string;
  mostrarMaquinas: boolean;
  nota: string;
  colunas: ColCfg[];
  acaoFazendo?: "finalizar" | "enviar"; // o que o card "fazendo" faz no modal (default finalizar)
  enviarLabel?: string; // texto do botão "enviar" (default "Enviar ▶")
  enviarLabelKit?: string; // texto do botão "enviar" quando o card é kit (pronta-entrega)
  defeito?: boolean; // mostra botão "Defeito" no modal
  semPrioridade?: boolean; // esconde o "passar na frente" (ex.: Costura)
  proxSetorKit?: string | null; // destino dos kits (pronta-entrega) ao enviar, se diferente
  proxSetorReposicao?: string; // destino da reposição ao enviar (ex.: Revisão → Estoque p/ dar entrada)
  setorDefeito?: string; // setor para onde "Voltou com defeito" devolve a peça (ex.: Revisão → Costura)
  enviarSemPessoa?: boolean; // enviar para a FILA do próximo setor (aguardando), sem escolher pessoa
  pessoas?: string[]; // lista de pessoas do setor (ex.: costureiras) — mostra 1 quadradinho por pessoa
  agruparPorPedido?: boolean; // junta as partes do mesmo pedido num card só (ex.: Revisão, pedido misto)
  entradaEstoque?: boolean; // mostra "📥 Dar entrada no estoque" em cards de reposição (setor Estoque)
  desmembrar?: boolean; // mostra "🔀 Desmembrar OP" em cards de OP consolidada (setor Corte)
  retirarExplosao?: boolean; // mostra "⏏ Retirar pedido" (tira 1 pedido inteiro da explosão) — Tecelagem
  painel?: boolean; // habilita o modo "Painel" (Tecelagem: filas por galga + em produção)
  painelUnico?: boolean; // Painel com 1 menu (galga 3+7 juntas) + lista única c/ Finalizar (Passadoria)
  painelCorte?: boolean; // Painel do Corte: a cortar (cliente/reposição) + cortados + lista
  painelPessoas?: boolean; // Painel por pessoa (Costura): 1 menu por costureira + OPs dela
  painelPE?: boolean; // mostra os menus de pronta-entrega (Revisão): "Pronta entrega" + "Vão unir"
  painelEstoque?: boolean; // Painel do Estoque: Entrada (separar) + Reposição (dar entrada) + Pronta entrega
  painelIcone?: string; // emoji do menu/colunas do painel (default 🧵)
  pcp?: boolean; // tela do PCP: mesma grade da Tecelagem, mas com "🔓 Liberar" (tira o cadeado)
}

// Galga (máquina) de um card: usa o valor calculado pelo backend (por produto);
// se faltar, cai no padrão parte-1 → 3, o resto → 7.
function galgaDe(c: CardProducao): 3 | 7 {
  if (c.galga === 3 || c.galga === 7) return c.galga;
  return basePart(c.parte) === "parte-1" ? 3 : 7;
}
// Card de reposição (produzir p/ estocar) — fila separada dos pedidos de cliente.
const ehRep = (c: CardProducao) => Number(c.reposicao) === 1;
// Ordena a fila: prioridade (★) primeiro, depois urgência de estoque (rank) e entrega.
function ordenarFila(a: CardProducao, b: CardProducao): number {
  if (!!b.prioridade !== !!a.prioridade) return b.prioridade ? 1 : -1;
  const ra = a.est_rank ?? 9999, rb = b.est_rank ?? 9999;
  if (ra !== rb) return ra - rb;
  const da = a.data_entrega || "9999", db = b.data_entrega || "9999";
  return da < db ? -1 : da > db ? 1 : 0;
}
// "há Xh" desde o início da tecelagem (para os cards em produção).
function desde(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso.replace(" ", "T") + (iso.includes("Z") ? "" : "Z"));
  if (isNaN(+d)) return "";
  const min = Math.max(0, Math.round((Date.now() - d.getTime()) / 60000));
  return "há " + dur(min);
}

// Setores cujas colunas são PESSOAS. Costura = costureiras terceirizadas
// (Romaneios › Prestadores, serviço costura). Revisão = revisadoras internas
// (Cadastros › Operadores, setor EXATO "revisao" — não as de "Todos os setores").
type FontePessoas = { tipo: "prestadores"; servico: string } | { tipo: "operadores"; setor: string };
interface DestinoPessoa { setor: string; fonte: FontePessoas; label: string }
const FONTE_PESSOAS: Record<string, FontePessoas> = {
  costura: { tipo: "prestadores", servico: "costura" },
  revisao: { tipo: "operadores", setor: "revisao" },
};
function pessoasDeSetor(s: string): FontePessoas | null {
  return FONTE_PESSOAS[s] ?? null;
}
// Junta as partes do mesmo pedido (pedido_id) num grupo só, mantendo a ordem.
function agruparPorPedido(cards: CardProducao[]): CardProducao[][] {
  const m = new Map<string, CardProducao[]>();
  for (const c of cards) {
    // Cards desmembrados: agrupa por pedido + OP (cada OP é um card à parte).
    const chave = c.pedido_id + "|" + (c.op || "");
    const g = m.get(chave);
    if (g) g.push(c);
    else m.set(chave, [c]);
  }
  return [...m.values()];
}
function tituloSetor(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function Quadro({ cfg }: { cfg: QuadroCfg }) {
  const [cards, setCards] = useState<CardProducao[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [aberto, setAberto] = useState<CardProducao | null>(null);
  const [acaoModal, setAcaoModal] = useState<{ cards: CardProducao[]; acao: Acao } | null>(null);
  // Popup de AVISO do PCP (aparece no meio da tela ao INICIAR um card com aviso neste setor).
  const [avisoModal, setAvisoModal] = useState<{ cards: CardProducao[]; acao: Acao; avisos: string[] } | null>(null);
  const [entradaPed, setEntradaPed] = useState<CardProducao | null>(null);
  const [liberarCard, setLiberarCard] = useState<CardProducao | null>(null); // PCP: pedido a liberar
  const [wppCfg, setWppCfg] = useState(false); // Separação: cadastrar número do WhatsApp de estoque
  const [romaneioCorte, setRomaneioCorte] = useState<CardProducao | null>(null); // Corte: gerar romaneio
  const [enviarCostura, setEnviarCostura] = useState<{ card: CardProducao; costureira: string } | null>(null);
  const [busca, setBusca] = useState("");
  // Visual NOVO da Tecelagem (experimental, só admin). Preferência por-usuário no navegador —
  // não grava nada no servidor, não mexe em dados/regras; desligar volta ao quadro atual.
  const ehAdmin = !!getUser()?.admin;
  const podeVisualNovo = ehAdmin && cfg.setor === "tecelagem" && !!cfg.painel && !cfg.pcp;
  const [visualNovo, setVisualNovo] = useState<boolean>(() => {
    try { return localStorage.getItem("tec_visual_novo") === "1"; } catch { return false; }
  });
  const alternarVisual = () => setVisualNovo((v) => {
    const nv = !v; try { localStorage.setItem("tec_visual_novo", nv ? "1" : "0"); } catch { /* ignore */ }
    return nv;
  });
  // Fila aberta pelo botão grande: por galga, todas, reposição, prioridade, envio, pessoa ou defeito.
  const [fila, setFila] = useState<{ galga?: 3 | 7; envio?: boolean; todas?: boolean; reposicao?: boolean; prioridade?: boolean; operador?: string; defeito?: boolean; entrada?: boolean; pe?: "separado" | "junto"; darEntrada?: boolean } | null>(null);

  function recarregar() {
    api
      .listarProducao(cfg.setor)
      // Só atualiza com uma lista válida — nunca esvazia a tela por erro/resposta ruim.
      .then((d) => { if (Array.isArray(d)) setCards(d); })
      .catch(() => {})
      .finally(() => setCarregando(false));
  }
  useEffect(() => {
    setCarregando(true);
    recarregar();
  }, [cfg.setor]);

  // Recarrega quando uma ação é desfeita/refeita em qualquer tela.
  useEffect(() => {
    const h = () => recarregar();
    window.addEventListener("historico:mudou", h);
    return () => window.removeEventListener("historico:mudou", h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg.setor]);

  // Aplica a MESMA mudança a 1+ cards (pedido misto agrupado = várias partes).
  async function mudarGrupo(cards: CardProducao[], body: { status: string; setor?: string; maquina?: string; operador?: string; agente?: string }) {
    const antes = cards.map((c) => ({ pedido_id: c.pedido_id, parte: c.parte, status: c.status, setor: c.setor, operador: c.operador ?? "" }));
    try {
      await Promise.all(cards.map((c) => api.atualizarProducao(c.pedido_id, c.parte, body)));
      historico.registrar({
        label: opCodigo(cards[0]) + (cards.length > 1 ? ` +${cards.length - 1}` : ""),
        desfazer: () => Promise.all(antes.map((a) => api.atualizarProducao(a.pedido_id, a.parte, { status: a.status, setor: a.setor, operador: a.operador }))).then(() => {}),
        refazer: () => Promise.all(cards.map((c) => api.atualizarProducao(c.pedido_id, c.parte, body))).then(() => {}),
      });
    } catch (e) {
      // Mostra a mensagem do backend (ex.: trava da revisão "falta revisar Parte 2").
      const m = (e as Error)?.message || "";
      alert(m && m.length < 240 ? m : "Não foi possível atualizar o card. Tente novamente.");
    } finally {
      setAberto(null);
      recarregar();
    }
  }
  const mudar = (c: CardProducao, body: { status: string; setor?: string; maquina?: string; operador?: string; agente?: string }) => mudarGrupo([c], body);

  // Desmembra uma OP consolidada em um card por pedido de origem.
  async function desmembrar(c: CardProducao) {
    if (!confirm(`Desmembrar os pedidos de explosão ${c.codigo_pai || ""} em um card separado por pedido (${c.numero_erp || ""})?`)) return;
    try {
      const r = await api.desmembrarProducao(c.pedido_id, c.parte);
      recarregar();
      if (r.criados) alert(`Explosão desmembrada em ${r.criados} cards.`);
    } catch (e) {
      alert((e as Error).message);
    }
  }

  // RETIRADA DE EMERGÊNCIA: tira UM pedido inteiro da explosão (nunca peças avulsas).
  // O usuário escolhe o número do pedido entre os da explosão; o resto fica agrupado.
  async function retirarPedido(c: CardProducao) {
    const nums = (c.numero_erp || "").split(",").map((s) => s.trim()).filter(Boolean);
    const lista = nums.join(", ");
    const origem = (prompt(`Retirar qual pedido da explosão ${c.codigo_pai || ""}?\nPedidos: ${lista}\n\nDigite o NÚMERO do pedido inteiro a retirar:`, nums[0] || "") || "").trim();
    if (!origem) return;
    if (nums.length && !nums.includes(origem)) { alert(`O pedido ${origem} não está nesta explosão (${lista}).`); return; }
    try {
      const r = await api.retirarPedidoExplosao(c.pedido_id, origem);
      recarregar();
      alert(`Pedido ${origem} retirado da explosão — segue individual até o Corte. (${r.criados || 0} parte(s))`);
    } catch (e) {
      alert((e as Error).message);
    }
  }

  // Toda ação passa pelo modal (senha do operador interno + destino quando aplicável).
  function acaoCard(cards: CardProducao[], acao: Acao) {
    // Rede de segurança: mesmo que algum botão apareça, sem permissão a ação não segue (o backend
    // também recusa). Admin / usuário não configurado (legado) passam normalmente.
    if (!podeAcao(acao)) { alert("Você não tem permissão para esta ação."); return; }
    // Ao INICIAR: se o PCP deixou aviso(s) pra este setor, mostra o popup no meio da tela ANTES.
    if (acao === "fazer") {
      const avisos = [...new Set(cards.flatMap((c) => String(c.aviso || "").split("\n")).map((s) => s.trim()).filter(Boolean))];
      if (avisos.length) { setAvisoModal({ cards, acao, avisos }); return; }
    }
    setAcaoModal({ cards, acao });
  }

  // Executa de fato, já com o operador validado e (se houver) a pessoa de destino.
  function executarAcao(cards: CardProducao[], acao: Acao, opInterno: string, pessoaDestino?: string) {
    const rep = cards[0];
    // "agente" = quem AUTENTICOU a ação (PIN do operador). Vai em TODA ação pro servidor registrar
    // quem mexeu — e marcar quando alguém age fora do próprio setor.
    const ag = opInterno || undefined;
    if (acao === "fazer") {
      // Em setor por pessoa (Costura/Revisão) o "dono" é a costureira/revisadora; senão, o operador.
      const op = pessoasDeSetor(cfg.setor) ? pessoaDestino || "" : opInterno;
      mudarGrupo(cards, { status: "fazendo", operador: op, agente: ag });
    } else if (acao === "finalizar") mudarGrupo(cards, { status: "pronto", agente: ag });
    else if (acao === "defeito") mudarGrupo(cards, { status: "defeito", agente: ag });
    else if (acao === "voltar")
      mudarGrupo(cards, { status: rep.operador ? "fazendo" : "aguardando", operador: rep.operador || "", agente: ag });
    else if (acao === "devolverDefeito") cards.forEach(devolverComDefeito);
    else {
      const destino = destinoDe(rep);
      if (!destino) return;
      if (pessoasDeSetor(destino) && !cfg.enviarSemPessoa) mudarGrupo(cards, { setor: destino, status: "fazendo", operador: pessoaDestino || "", agente: ag });
      else mudarGrupo(cards, { setor: destino, status: "aguardando", agente: ag }); // vai para a fila (sem dono)
    }
  }

  // Pessoa (costureira/revisadora) a escolher no modal, se a ação leva a um setor por pessoa.
  function destinoPessoa(card: CardProducao, acao: Acao): DestinoPessoa | null {
    if (acao === "enviar") {
      if (cfg.enviarSemPessoa) return null; // vai para a fila, sem escolher pessoa
      const d = destinoDe(card);
      const f = d ? pessoasDeSetor(d) : null;
      return d && f ? { setor: d, fonte: f, label: tituloSetor(d) } : null;
    }
    if (acao === "fazer") {
      const f = pessoasDeSetor(cfg.setor);
      return f ? { setor: cfg.setor, fonte: f, label: tituloSetor(cfg.setor) } : null;
    }
    return null;
  }

  // Próximo setor de um card (kits podem ter destino diferente, ex.: Costura → Estoque).
  function destinoDe(c: CardProducao) {
    // REPOSIÇÃO (produção pra estoque) segue SEMPRE o fluxo normal da produção — incluindo a
    // Revisão — e nunca pega o atalho do kit (proxSetorKit, ex.: Costura → Estoque), que é só pra
    // kit de PEDIDO DE CLIENTE (já pronto, sem produção). O destino próprio da reposição
    // (ex.: Revisão → Estoque p/ dar entrada) vem de proxSetorReposicao; senão, segue proxSetor.
    if (ehRep(c)) return cfg.proxSetorReposicao || cfg.proxSetor;
    return c.parte === "pronta-entrega" && cfg.proxSetorKit !== undefined ? cfg.proxSetorKit : cfg.proxSetor;
  }

  // "Voltou com defeito" (ex.: na Revisão): devolve a peça ao setor de defeito,
  // já endereçada à pessoa que a fez (último operador naquele setor).
  async function devolverComDefeito(c: CardProducao) {
    const destino = cfg.setorDefeito;
    if (!destino) return;
    let operador = "";
    try {
      const h = await api.historicoProducao(c.pedido_id, c.parte);
      const ult = [...h.passagens].reverse().find((p) => p.setor === destino && p.operador);
      operador = ult?.operador || "";
    } catch {
      /* sem histórico: cai na coluna de defeito sem dono */
    }
    mudar(c, { setor: destino, status: "defeito", operador });
  }

  // "Passar na frente": liga/desliga a prioridade da parte (com desfazer).
  async function alternarPrioridade(c: CardProducao) {
    const novo = c.prioridade ? 0 : 1;
    await api.definirPrioridade(c.pedido_id, c.parte, novo);
    historico.registrar({
      label: opCodigo(c) + (novo ? " ▶ passar na frente" : " · tirar prioridade"),
      desfazer: () => api.definirPrioridade(c.pedido_id, c.parte, novo ? 0 : 1),
      refazer: () => api.definirPrioridade(c.pedido_id, c.parte, novo),
    });
    setAberto((a) => (a && a.pedido_id === c.pedido_id && a.parte === c.parte ? { ...a, prioridade: novo } : a));
    recarregar();
  }

  const stLabel = (s: string) =>
    s === "fazendo" ? cfg.fazendoLabel : s === "pronto" ? "Pronto" : s === "defeito" ? "Com defeito" : "Aguardando";
  const ativos = useMemo(() => cards.filter((c) => c.status === "fazendo"), [cards]);
  const maquinas = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of ativos) if (c.maquina) m.set(c.maquina, opCodigo(c));
    return Array.from({ length: 8 }, (_, i) => ({ nome: `Máq ${i + 1}`, op: m.get(`Máq ${i + 1}`) || null }));
  }, [ativos]);
  const hoje = new Date().toISOString().slice(0, 10);
  const noPrazo = cards.filter((c) => !c.data_entrega || c.data_entrega >= hoje).length;
  const pct = cards.length ? Math.round((noPrazo / cards.length) * 100) : 100;
  const aguard = cards.filter((c) => c.status === "aguardando").length;
  const prontos = cards.filter((c) => c.status === "pronto").length;
  const recursoAtivo = cfg.mostrarMaquinas
    ? maquinas.filter((m) => m.op).length
    : new Set(ativos.map((c) => c.operador).filter(Boolean)).size;

  const temColPrioridade = cfg.colunas.some((c) => c.somentePrioridade);
  const q = busca.trim().toLowerCase();
  const filtrados = q
    ? cards.filter(
        (c) =>
          (c.numero_erp || "").toLowerCase().includes(q) ||
          (c.codigo_pai || "").toLowerCase().includes(q) ||
          (c.cliente_nome || "").toLowerCase().includes(q) ||
          (c.codigo_terceiro || "").toLowerCase().includes(q)
      )
    : cards;

  return (
    <div className={"quadro-page" + (cfg.painel && (cfg.setor === "tecelagem" || cfg.setor === "corte" || cfg.setor === "costura" || cfg.setor === "revisao") ? " tec-nova" : "")}>
      <div className="page-head">
        <div>
          <h1>{cfg.titulo}</h1>
          <div className="breadcrumb">Produção › {cfg.titulo}</div>
        </div>
        <div className="row-gap">
          <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
            <input
              className="busca-ped"
              type="search"
              name="busca-producao"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              data-lpignore="true"
              data-1p-ignore="true"
              placeholder="🔎 Pedido, código pai, terceiro ou cliente…"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
            />
            {busca && (
              <button
                type="button"
                title="Limpar busca"
                onClick={() => setBusca("")}
                style={{ position: "absolute", right: 8, border: "none", background: "transparent", cursor: "pointer", fontSize: 16, color: "#94a3b8" }}
              >
                ✕
              </button>
            )}
          </div>
          {cfg.setor === "estoque" && (
            <button className="btn" title="Número que recebe o aviso de entrada no estoque" onClick={() => setWppCfg(true)}>📱 WhatsApp de estoque</button>
          )}
          {podeVisualNovo && (
            <button className="btn" title="Visual novo da Tecelagem (experimental — só você vê; desliga a qualquer hora)" onClick={alternarVisual}>
              {visualNovo ? "↩ Voltar ao visual atual" : "🧪 Visual novo (beta)"}
            </button>
          )}
          <button className="btn" onClick={recarregar}>↻ Atualizar</button>
        </div>
      </div>

      {!(podeVisualNovo && visualNovo) && (
      <div className="stats">
        <Stat n={aguard} l={cfg.statFila} />
        <Stat n={ativos.length} l={cfg.statFazendo} />
        <Stat n={prontos} l={cfg.statPronto} />
        <Stat n={`${pct}%`} l="No prazo" />
        <Stat n={`${recursoAtivo} / ${cfg.recursoTotal}`} l={cfg.statRecursoLabel} />
      </div>
      )}

      {cfg.mostrarMaquinas && (
        <div className="maqstrip">
          {maquinas.map((m) => (
            <span key={m.nome} className={"maqchip" + (m.op ? "" : " livre")}>
              {m.nome} · {m.op || "livre"}
            </span>
          ))}
        </div>
      )}

      {carregando ? (
        <div className="card pad">Carregando…</div>
      ) : cfg.painel ? (
        cfg.pcp
          ? <PainelPCP cfg={cfg} cards={filtrados} onAbrir={setAberto} onLiberar={setLiberarCard} />
          : cfg.setor === "tecelagem"
          ? (podeVisualNovo && visualNovo
              ? <PainelTecelagemNova cfg={cfg} cards={filtrados} onAbrir={setAberto} onAcao={acaoCard} onPrioridade={alternarPrioridade} onLiberar={setLiberarCard} />
              : <PainelTecelagem cfg={cfg} cards={filtrados} onAbrir={setAberto} onAcao={acaoCard} onLiberar={setLiberarCard} />)
          : cfg.setor === "corte"
            ? <PainelCorte cfg={cfg} cards={filtrados} onAbrir={setAberto} onAcao={acaoCard} onRomaneio={setRomaneioCorte} />
            : cfg.setor === "costura"
              ? <PainelCostura cfg={cfg} cards={filtrados} onAbrir={setAberto} onAcao={acaoCard} />
              : cfg.setor === "revisao"
                ? <PainelRevisao cfg={cfg} cards={filtrados} onAbrir={setAberto} onAcao={acaoCard} />
                : cfg.setor === "estoque"
                ? <PainelSepPE cfg={cfg} cards={filtrados} onAbrir={setAberto} onAcao={acaoCard} onRecarregar={recarregar} />
                : <PainelTec cfg={cfg} cards={filtrados} onAbrir={setAberto} onAbrirFila={setFila} onAcao={acaoCard} />
      ) : (
        <>
          <div className="kanban">
            {cfg.colunas.map((col, i) => {
              const lista = filtrados.filter((c) => {
                if (c.status !== col.status) return false;
                if (col.operador !== undefined && (c.operador || "") !== col.operador) return false;
                if (col.tipos && !col.tipos.includes(c.parte)) return false;
                // Coluna por máquina: a PARTE ÚNICA só entra na coluna da sua galga (só-P1 → Máq 3, só-P2 → Máq 7).
                if (col.galgaUnica && basePart(c.parte) === "parte-unica" && galgaDe(c) !== col.galgaUnica) return false;
                if (col.somentePrioridade) return !!c.prioridade;
                // Numa coluna normal de "aguardando", os prioritários saem para a
                // coluna "passar na frente" (sem duplicar).
                if (temColPrioridade && col.status === "aguardando" && c.prioridade) return false;
                return true;
              });
              return (
                <Coluna
                  key={i}
                  col={col}
                  cards={lista}
                  cfg={cfg}
                  stLabel={stLabel}
                  onAbrir={setAberto}
                  onAcao={acaoCard}
                  onPrioridade={alternarPrioridade}
                  onEntradaEstoque={cfg.entradaEstoque ? setEntradaPed : undefined}
                  onDesmembrar={cfg.desmembrar ? desmembrar : undefined}
                />
              );
            })}
          </div>
        </>
      )}

      {aberto && (
        <CardModal card={aberto} cfg={cfg} stLabel={stLabel} onFechar={() => setAberto(null)} onAcao={acaoCard} onPrioridade={alternarPrioridade} onPular={(c, setor) => mudarGrupo([c], { status: "aguardando", setor })} onRecarregar={recarregar} onDesmembrar={cfg.desmembrar ? desmembrar : undefined} onRetirar={cfg.retirarExplosao ? retirarPedido : undefined} />
      )}

      {entradaPed && (
        <EntradaEstoqueModal card={entradaPed} onFechar={() => setEntradaPed(null)} onFeito={() => { setEntradaPed(null); recarregar(); }} />
      )}

      {liberarCard && (
        <LiberarModal card={liberarCard} onFechar={() => setLiberarCard(null)} onFeito={() => { setLiberarCard(null); recarregar(); }} />
      )}

      {wppCfg && <WppEstoqueModal onFechar={() => setWppCfg(false)} />}

      {romaneioCorte && (
        <RomaneioModal
          tipo="costura"
          pedido={cardParaRomaneio(romaneioCorte)}
          onFechar={() => setRomaneioCorte(null)}
          onGerado={(costureira) => { const c = romaneioCorte; setRomaneioCorte(null); if (c) setEnviarCostura({ card: c, costureira: costureira || "" }); }}
        />
      )}

      {enviarCostura && (
        <EnviarCosturaModal
          card={enviarCostura.card}
          costureira={enviarCostura.costureira}
          onFechar={() => setEnviarCostura(null)}
          onEnviar={(costureira) => {
            const destino = destinoDe(enviarCostura.card) || "costura";
            mudarGrupo([enviarCostura.card], { setor: destino, status: "fazendo", operador: costureira });
            setEnviarCostura(null);
          }}
        />
      )}

      {fila && (
        <FilaModal
          cfg={cfg}
          galga={fila.galga}
          envio={fila.envio}
          todas={fila.todas}
          reposicao={fila.reposicao}
          prioridade={fila.prioridade}
          operador={fila.operador}
          defeito={fila.defeito}
          entrada={fila.entrada}
          pe={fila.pe}
          darEntrada={fila.darEntrada}
          cards={cards}
          onFechar={() => setFila(null)}
          onAbrir={(c) => { setFila(null); setAberto(c); }}
          onAcao={(c, acao) => { setFila(null); acaoCard([c], acao); }}
          onPrioridade={alternarPrioridade}
          onEntrada={cfg.entradaEstoque ? (c) => { setFila(null); setEntradaPed(c); } : undefined}
        />
      )}

      {acaoModal && (
        <AcaoModal
          card={acaoModal.cards[0]}
          qtdGrupo={acaoModal.cards.length}
          acao={acaoModal.acao}
          cfg={cfg}
          destino={destinoPessoa(acaoModal.cards[0], acaoModal.acao)}
          onFechar={() => setAcaoModal(null)}
          onConfirmar={(opInterno, pessoaDestino) => {
            const { cards, acao } = acaoModal;
            setAcaoModal(null);
            setAberto(null);
            executarAcao(cards, acao, opInterno, pessoaDestino);
          }}
        />
      )}

      {/* AVISO DO PCP: popup grande no meio da tela ao iniciar (só neste setor). */}
      {avisoModal && (
        <div className="modal-bg" style={{ zIndex: 60 }} onClick={() => setAvisoModal(null)}>
          <div className="aviso-pop" onClick={(e) => e.stopPropagation()}>
            <div className="aviso-pop-ic">⚠️</div>
            <h2 className="aviso-pop-tit">Aviso do PCP</h2>
            <div className="aviso-pop-sub">{tituloSetor(cfg.setor)} · leia antes de iniciar</div>
            <div className="aviso-pop-body">
              {avisoModal.avisos.map((t, i) => <div key={i} className="aviso-pop-item">• {t}</div>)}
            </div>
            <div className="aviso-pop-acts">
              <button className="btn btn-soft" onClick={() => setAvisoModal(null)}>Cancelar</button>
              <button className="btn btn-primary" onClick={() => { const { cards, acao } = avisoModal; setAvisoModal(null); setAcaoModal({ cards, acao }); }}>✓ Entendi, continuar</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Etiqueta de origem do card (reposição / OP consolidada / kit) para o Painel.
function TagCard({ c }: { c: CardProducao }) {
  if (ehRep(c)) return <span className="tp-tag rep">reposição</span>;
  if (basePart(c.parte) === "pronta-entrega") return <span className="tp-tag kit">kit</span>;
  if (ehConsolidada(c)) return <span className="tp-tag cons">explosão</span>;
  return null;
}
// Etiqueta da galga (usada quando galga 3 e 7 aparecem juntas — Passadoria).
function GalgaChip({ c }: { c: CardProducao }) {
  const g = galgaDe(c);
  return <span className={"tp-gchip g" + g}>galga {g}</span>;
}

// ── PAINEL da produção ────────────────────────────────────────────────────────
// Tecelagem: 3 botões (fila galga 3, fila galga 7, enviar) + 2 colunas por galga.
// Número curto do card p/ as listas de produção:
//  • Card desmembrado (op) → número ORIGINAL do pedido.
//  • Explosão consolidada (numero_erp com vírgulas) → o CÓDIGO PAI ("OP 001"); se ainda
//    não tiver pai, cai no "primeiro +N" (compacto, não estoura a coluna).
//  • Pedido normal → o próprio número.
function numCompacto(c: CardProducao): string {
  if (c.op && String(c.op).trim()) return String(c.op).trim();
  const cp = (c.codigo_pai || "").trim();
  const ne = (c.numero_erp || "").trim();
  if (ne.includes(",")) {
    if (cp) return `Explosão ${cp}`;
    const parts = ne.split(",").map((x) => x.trim()).filter(Boolean);
    return parts.length > 1 ? `${parts[0]} +${parts.length - 1}` : (parts[0] || ne);
  }
  return ne || (cp ? `Explosão ${cp}` : "") || c.pedido_id.slice(0, 6);
}

// ── Painel NOVO da Tecelagem (aprovado): 4 colunas 2×2 (Parte 1 / Parte 2 / Únicos /
//    Reposição), tema/ cores do sistema. Cada coluna: "Produzindo" (fazendo) em cima e
//    "A produzir" (aguardando) embaixo, com scroll próprio. Urgentes (prioridade OU
//    atrasado) e Finalizados (pronto) saem das colunas e ficam nos ATALHOS que pulsam e
//    abrem a lista. Reaproveita as ações reais: onAcao "fazer"/"finalizar"/"enviar",
//    onAbrir (detalhe), onPrioridade (marcar urgente pelo card).
function PainelTecelagem({ cfg, cards, onAbrir, onAcao, onLiberar }: {
  cfg: QuadroCfg;
  cards: CardProducao[];
  onAbrir: (c: CardProducao) => void;
  onAcao: (cards: CardProducao[], acao: Acao) => void;
  onLiberar?: (c: CardProducao) => void;
}) {
  const [lista, setLista] = useState<null | "urgentes" | "finalizados">(null);
  const [bloqPop, setBloqPop] = useState<CardProducao | null>(null); // popup do cadeado (guarda o card p/ liberar direto)
  const hoje = new Date().toISOString().slice(0, 10);
  const ehBloq = (c: CardProducao) => !!c.bloqueado; // pedido preso no PCP (cadeado)
  const prazoDe = (c: CardProducao) => c.data_tecelagem || c.data_entrega || null; // prazo do tear
  const numDe = numCompacto;
  const pad2 = (n: unknown) => { const s = String(Number(n) || 0); return s.length < 2 ? "0" + s : s; };
  // PARTE ÚNICA (pedido de uma parte só) vai pra coluna da MÁQUINA pela galga:
  // galga 3 → Parte 1 / Máq 3; galga 7 → Parte 2 / Máq 7. (Não existe mais coluna "Únicos".)
  const colDe = (c: CardProducao): "p1" | "p2" | "rep" =>
    ehRep(c) ? "rep"
      : basePart(c.parte) === "parte-2" ? "p2"
      : basePart(c.parte) === "parte-1" ? "p1"
      : galgaDe(c) === 7 ? "p2" : "p1";
  const ehUnica = (c: CardProducao) => basePart(c.parte) === "parte-unica";
  // Urgente = na fila (aguardando) e marcado como prioridade OU com o prazo do tear estourado.
  const ehUrgente = (c: CardProducao) => c.status === "aguardando" && (!!c.prioridade || (!!prazoDe(c) && (prazoDe(c) as string) < hoje));
  function dias(d: string | null): { txt: string; cls: string } {
    if (!d) return { txt: "—", cls: "ok" };
    const h = new Date(); h.setHours(0, 0, 0, 0);
    const e = new Date(d.slice(0, 10) + "T00:00:00");
    const n = Math.round((e.getTime() - h.getTime()) / 86400000);
    if (isNaN(n)) return { txt: "—", cls: "ok" };
    if (n < 0) return { txt: `Atr. ${-n}d`, cls: "atr" };
    if (n === 0) return { txt: "Hoje", cls: "urg" };
    if (n <= 2) return { txt: `${n} dias`, cls: "urg" };
    if (n <= 5) return { txt: `${n} dias`, cls: "prox" };
    return { txt: `${n} dias`, cls: "ok" };
  }
  const porDataDesc = (a: CardProducao, b: CardProducao) => {
    const da = prazoDe(a) || "", db = prazoDe(b) || "";
    return da < db ? 1 : da > db ? -1 : 0;
  };

  const naTela = cards.filter((c) => (c.status === "aguardando" || c.status === "fazendo") && !ehUrgente(c));
  const urgentes = cards.filter(ehUrgente).sort(ordenarFila);
  const finalizados = cards.filter((c) => c.status === "pronto").sort(porDataDesc);
  const grupos = {
    p1: naTela.filter((c) => colDe(c) === "p1"),
    p2: naTela.filter((c) => colDe(c) === "p2"),
    rep: naTela.filter((c) => colDe(c) === "rep"),
  };
  const COLS: { key: "p1" | "p2" | "rep"; nome: string; ic: string; maq?: string }[] = [
    { key: "p1", nome: "PEDIDOS PARTE 1", ic: "🧶", maq: "Máquina 3" },
    { key: "p2", nome: "PEDIDOS PARTE 2", ic: "🧶", maq: "Máquina 7" },
    { key: "rep", nome: "REPOSIÇÃO DE ESTOQUE", ic: "📦" },
  ];

  const linha = (c: CardProducao, modo?: "final") => {
    const prod = c.status === "fazendo";
    const dd = dias(prazoDe(c));
    // Pedido bloqueado pelo PCP: o tecelão vê o cadeado, sem botões; clicar avisa p/ falar com o PCP.
    if (ehBloq(c)) {
      return (
        <div key={c.pedido_id + c.parte} className="tecn-row bloq" onClick={() => setBloqPop(c)} title="pedido bloqueado — falar com o PCP">
          <div className="tecn-idcli"><span className="tecn-lk">🔒</span><span className="tecn-num">{numDe(c)}</span><span className="tecn-dot">•</span><span className="tecn-cli">{c.cliente_nome || "—"}</span></div>
          <span className="tecn-pcs">{pad2(c.pecas)} pçs</span>
          <span className="tecn-dt">{br(prazoDe(c))}</span>
          <span className={"tecn-dias " + dd.cls}>{dd.txt}</span>
          <span className="tecn-st" />
          <span className="tecn-act"><span className="tecn-bloqtag">🔒 bloqueado</span></span>
        </div>
      );
    }
    return (
      <div key={c.pedido_id + c.parte} className={"tecn-row" + (prod ? " prod" : "")} onClick={() => onAbrir(c)} title="clique p/ ver o pedido">
        <div className="tecn-idcli"><span className="tecn-num">{numDe(c)}</span><span className="tecn-dot">•</span><span className="tecn-cli">{c.cliente_nome || "—"}</span>{ehUnica(c) && <span style={{ marginLeft: 6, fontSize: 9, fontWeight: 800, letterSpacing: 0.3, color: "#6d28d9", background: "#ede9fe", borderRadius: 4, padding: "1px 5px" }}>ÚNICA</span>}</div>
        <span className="tecn-pcs">{pad2(c.pecas)} pçs</span>
        <span className="tecn-dt">{br(prazoDe(c))}</span>
        <span className={"tecn-dias " + dd.cls}>{dd.txt}</span>
        <span className="tecn-st">{modo === "final" ? <span className="tecn-badge fin">Tecido</span> : prod ? <span className="tecn-badge">Produzindo</span> : null}</span>
        <span className="tecn-act">
          {modo === "final"
            ? (podeAcao("enviar") && <button className="tecn-btn env" onClick={(e) => { e.stopPropagation(); onAcao([c], "enviar"); }}>Enviar ▶</button>)
            : prod
              ? (podeAcao("finalizar") && <button className="tecn-btn fim" onClick={(e) => { e.stopPropagation(); onAcao([c], "finalizar"); }}>✓ Finalizar</button>)
              : (podeAcao("fazer") && <button className="tecn-btn ini" onClick={(e) => { e.stopPropagation(); onAcao([c], "fazer"); }}>▶ Iniciar</button>)}
        </span>
      </div>
    );
  };

  return (
    <div className="tecn">
      <div className="tecn-atalhos">
        <button className={"tecn-tile urg" + (urgentes.length ? " pulsa" : "")} disabled={!urgentes.length} onClick={() => setLista((v) => v === "urgentes" ? null : "urgentes")}>
          <span className="tecn-tt">★ Urgentes{urgentes.length ? " · abrir ›" : ""}</span><span className="tecn-tn">{urgentes.length}</span>
        </button>
        <div className="tecn-tile p1"><span className="tecn-tt">Pedidos Parte 1 <span className="tecn-tmaq">· Máq. 3</span></span><span className="tecn-tn">{grupos.p1.length}</span></div>
        <div className="tecn-tile p2"><span className="tecn-tt">Pedidos Parte 2 <span className="tecn-tmaq">· Máq. 7</span></span><span className="tecn-tn">{grupos.p2.length}</span></div>
        <div className="tecn-tile rep"><span className="tecn-tt">Reposição de estoque</span><span className="tecn-tn">{grupos.rep.length}</span></div>
        <button className={"tecn-tile fin" + (finalizados.length ? " pulsa" : "")} disabled={!finalizados.length} onClick={() => setLista((v) => v === "finalizados" ? null : "finalizados")}>
          <span className="tecn-tt">✓ Finalizados{finalizados.length ? " · abrir ›" : ""}</span><span className="tecn-tn">{finalizados.length}</span>
        </button>
      </div>

      {lista === "urgentes" ? (
        <div className="tecn-painel urg">
          <div className="tecn-ph"><b>★ Pedidos urgentes</b><span className="tecn-pc">{urgentes.length} pedidos</span><button className="tecn-voltar" onClick={() => setLista(null)}>← voltar</button></div>
          <div className="tecn-pbody">{urgentes.length ? urgentes.map((c) => linha(c)) : <div className="tecn-vaz">nenhum pedido urgente</div>}</div>
        </div>
      ) : lista === "finalizados" ? (
        <div className="tecn-painel fin">
          <div className="tecn-ph"><b>✓ Pedidos finalizados (tecidos)</b><span className="tecn-pc">{finalizados.length} pedidos</span><button className="tecn-voltar" onClick={() => setLista(null)}>← voltar</button></div>
          <div className="tecn-pbody">{finalizados.length ? finalizados.map((c) => linha(c, "final")) : <div className="tecn-vaz">nenhum pedido finalizado</div>}</div>
        </div>
      ) : (
        <div className="tecn-cols">
          {COLS.map((col) => {
            const l = grupos[col.key];
            const prod = l.filter((c) => c.status === "fazendo").sort(porDataDesc);
            const aprod = l.filter((c) => c.status === "aguardando").sort(ordenarFila);
            return (
              <section key={col.key} className={"tecn-col " + col.key}>
                <header className="tecn-colh"><span className="tecn-colic">{col.ic}</span><span className="tecn-colt">{col.nome}{col.maq && <span className="tecn-maq">{col.maq}</span>}</span><span className="tecn-colc">{l.length} pedidos</span></header>
                <div className="tecn-colbody">
                  <div className="tecn-grh"><span className="tecn-gd vd" />Produzindo <b>({prod.length})</b></div>
                  {prod.length ? prod.map((c) => linha(c)) : <div className="tecn-vaz">nenhum produzindo</div>}
                  <div className="tecn-grh"><span className="tecn-gd" />A produzir <b>({aprod.length})</b></div>
                  {aprod.length ? aprod.map((c) => linha(c)) : <div className="tecn-vaz">fila vazia</div>}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {bloqPop && (
        <div className="tecn-popbg" onClick={() => setBloqPop(null)}>
          <div className="tecn-pop" onClick={(e) => e.stopPropagation()}>
            <div className="tecn-popic">🔒</div>
            <h3>Pedido bloqueado</h3>
            <p>Esta parte ainda não foi liberada.<br /><b>Entre em contato com o PCP</b> para liberar a produção.</p>
            {podeLiberar() && onLiberar ? (
              <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
                <button onClick={() => setBloqPop(null)}>Fechar</button>
                <button className="lib" onClick={() => { const c = bloqPop; setBloqPop(null); onLiberar(c); }}>🔓 Liberar agora</button>
              </div>
            ) : (
              <button onClick={() => setBloqPop(null)}>Entendi</button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Painel NOVO da Tecelagem (EXPERIMENTAL, só admin) ─────────────────────────
// Visual "ERP industrial" (3 seções em tabela: Parte 1 · Parte 2 · Reposição; grupos
// Produzindo / Liberados / Tecidos). Reaproveita 100% dos dados e das AÇÕES reais
// (onAcao fazer/finalizar/enviar, onAbrir, onPrioridade, onLiberar) — não cria regra,
// não toca no back. Ligado por um botão só do admin; desligando, volta ao quadro atual.
// Pausar/Retomar e as abas de produtos da janela NÃO existem no sistema ainda (função
// nova) — por isso não aparecem aqui (não inventa dado/função).
function PainelTecelagemNova({ cards, onAbrir, onAcao, onPrioridade }: {
  cfg: QuadroCfg;
  cards: CardProducao[];
  onAbrir: (c: CardProducao) => void;
  onAcao: (cards: CardProducao[], acao: Acao) => void;
  onPrioridade: (c: CardProducao) => void;
  onLiberar?: (c: CardProducao) => void;
}) {
  const [filtro, setFiltro] = useState<null | "lib" | "prod" | "urg" | "tec">(null);
  const [fechados, setFechados] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem("tnv_fechados") || "[]")); } catch { return new Set(); }
  });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30000); return () => clearInterval(t); }, []);

  const hoje = new Date().toISOString().slice(0, 10);
  const key = (c: CardProducao) => c.pedido_id + c.parte;
  const pad2 = (n: unknown) => { const s = String(Number(n) || 0); return s.length < 2 ? "0" + s : s; };
  const prazoDe = (c: CardProducao) => c.data_tecelagem || c.data_entrega || null;
  const parse = (s?: string | null) => { if (!s) return null; const d = new Date(s.replace(" ", "T") + (s.includes("Z") ? "" : "Z")); return isNaN(+d) ? null : d; };
  const hhmm = (ms: number) => { const m = Math.max(0, Math.floor(ms / 60000)); return pad2(Math.floor(m / 60)) + ":" + pad2(m % 60); };
  const ehUnica = (c: CardProducao) => basePart(c.parte) === "parte-unica";
  const colDe = (c: CardProducao): "p1" | "p2" | "rep" =>
    ehRep(c) ? "rep" : basePart(c.parte) === "parte-2" ? "p2" : basePart(c.parte) === "parte-1" ? "p1" : galgaDe(c) === 7 ? "p2" : "p1";
  const ehAtrasado = (c: CardProducao) => c.status === "aguardando" && !!prazoDe(c) && (prazoDe(c) as string) < hoje;
  const ehUrgente = (c: CardProducao) => c.status === "aguardando" && (!!c.prioridade || ehAtrasado(c));
  function dias(d: string | null): { txt: string; cls: string } {
    if (!d) return { txt: "—", cls: "ok" };
    const h = new Date(); h.setHours(0, 0, 0, 0);
    const e = new Date(d.slice(0, 10) + "T00:00:00");
    const n = Math.round((e.getTime() - h.getTime()) / 86400000);
    if (isNaN(n)) return { txt: "—", cls: "ok" };
    if (n < 0) return { txt: `−${-n}d`, cls: "atr" };
    if (n === 0) return { txt: "hoje", cls: "urg" };
    if (n <= 2) return { txt: `${n}d`, cls: "urg" };
    if (n <= 5) return { txt: `${n}d`, cls: "prox" };
    return { txt: `${n}d`, cls: "ok" };
  }
  const porDataDesc = (a: CardProducao, b: CardProducao) => { const da = prazoDe(a) || "", db = prazoDe(b) || ""; return da < db ? 1 : da > db ? -1 : 0; };

  // Blindagem: pedidos presos no PCP (cadeado) saem da fila operacional (como hoje).
  const operacional = cards.filter((c) => !c.bloqueado);
  const bloqN = cards.filter((c) => !!c.bloqueado).length;
  const kpi = {
    lib: operacional.filter((c) => c.status === "aguardando").length,
    prod: operacional.filter((c) => c.status === "fazendo").length,
    urg: operacional.filter(ehUrgente).length,
    tec: operacional.filter((c) => c.status === "pronto").length,
  };

  const toggle = (set: Dispatch<SetStateAction<Set<string>>>, id: string) =>
    set((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const toggleFechado = (id: string) => setFechados((s) => {
    const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id);
    try { localStorage.setItem("tnv_fechados", JSON.stringify([...n])); } catch { /* ignore */ }
    return n;
  });

  const SECOES: { key: "p1" | "p2" | "rep"; nome: string; fin: string; dot: string; maq?: string }[] = [
    { key: "p1", nome: "Parte 1", fin: "Finura 3", dot: "#5b8fd6", maq: "Máquina 3" },
    { key: "p2", nome: "Parte 2", fin: "Finura 7", dot: "#8d6ba3", maq: "Máquina 7" },
    { key: "rep", nome: "Reposição de estoque", fin: "kits para repor o estoque", dot: "#2f9c8f" },
  ];
  const GRUPOS: { key: "prod" | "lib" | "tec"; nome: string; st: string }[] = [
    { key: "prod", nome: "Produzindo", st: "fazendo" },
    { key: "lib", nome: "Liberados para produção", st: "aguardando" },
    { key: "tec", nome: "Tecidos, aguardando envio", st: "pronto" },
  ];

  // pedidos selecionados (p/ envio em lote) com objeto completo
  const selCards = operacional.filter((c) => sel.has(key(c)) && c.status === "pronto");
  const selPecas = selCards.reduce((s, c) => s + (Number(c.pecas) || 0), 0);

  function linha(c: CardProducao, grupo: "prod" | "lib" | "tec", i: number) {
    const k = key(c);
    const dd = dias(prazoDe(c));
    const sideCls = ehAtrasado(c) ? " s-late" : ehUrgente(c) ? " s-urg" : c.status === "fazendo" ? " s-run" : "";
    const expl = ehConsolidada(c);
    const open = abertos.has(k);
    // tempo
    let tempo: ReactNode = <span className="tnv-tempo off">—</span>;
    if (grupo === "prod") {
      const ini = parse(c.iniciado_em);
      tempo = <span className="tnv-tempo run"><svg width="14" height="14" fill="currentColor" viewBox="0 0 24 24"><path d="M8 5v14l11-7z" /></svg><span className="tnv-num">{ini ? hhmm(Date.now() - ini.getTime()) : "—"}</span></span>;
    } else if (grupo === "tec") {
      const ini = parse(c.iniciado_em), fim = parse(c.finalizado_em);
      const tec = ini && fim ? hhmm(fim.getTime() - ini.getTime()) : null;
      const ag = fim ? desde(c.finalizado_em).replace("há ", "") : "";
      tempo = <span className="tnv-tempo done">{tec ? tec + " de tecimento" : "tecido"}{ag && <span className="s">aguardando {ag}</span>}</span>;
    }
    return (
      <div key={k}>
        <div className={"tnv-row" + sideCls + (c.status === "fazendo" ? " run" : "") + (i % 2 ? " alt" : "") + (open ? " open" : "")} onClick={() => onAbrir(c)} title="clique p/ ver o pedido">
          <div className="tnv-c0" onClick={(e) => e.stopPropagation()}>
            {grupo === "tec"
              ? <span className={"tnv-ck" + (sel.has(k) ? " on" : "")} onClick={() => toggle(setSel, k)} title="selecionar p/ envio em lote" />
              : <svg className="xp" width="15" height="15" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" style={{ cursor: "pointer" }} onClick={() => toggle(setAbertos, k)}><path d="m9 6 6 6-6 6" /></svg>}
          </div>
          <div className="tnv-cnum tnv-num">{expl ? <span className="tnv-expl">✦ {("Explosão " + (c.codigo_pai || "")).trim()}</span> : numCompacto(c)}</div>
          <div className="tnv-cli">{c.cliente_nome || "—"}{ehUnica(c) && <span className="tnv-uni">ÚNICA</span>}</div>
          <div className="tnv-pcs tnv-num">{pad2(c.pecas)} <span className="u">pç</span></div>
          <div className="tnv-dt tnv-num">{br(prazoDe(c))}</div>
          <div className={"tnv-dias " + dd.cls} title="dias até a entrega">{dd.txt}</div>
          {tempo}
          <div>{grupo === "prod" ? <span className="tnv-badge prod">Produzindo</span> : grupo === "tec" ? <span className="tnv-badge tec">Tecido</span> : <span className="tnv-badge lib">Liberado</span>}</div>
          <div className="tnv-cpri" onClick={(e) => e.stopPropagation()}>
            {grupo !== "tec" && <button className={"tnv-star" + (c.prioridade ? " on" : "")} title="prioridade (passar na frente)" onClick={() => onPrioridade(c)}>{c.prioridade
              ? <svg width="17" height="17" fill="currentColor" viewBox="0 0 24 24"><path d="M12 3.3l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8L4.4 9.4l5.8-.8z" /></svg>
              : <svg width="17" height="17" fill="none" stroke="currentColor" strokeWidth={1.6} viewBox="0 0 24 24"><path d="M12 3.3l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8L4.4 9.4l5.8-.8z" /></svg>}</button>}
          </div>
          <div className="tnv-cact" onClick={(e) => e.stopPropagation()}>
            {grupo === "lib" && podeAcao("fazer") && <button className="tnv-b pri" onClick={() => onAcao([c], "fazer")}><svg width="13" height="13" fill="currentColor" viewBox="0 0 24 24"><path d="M8 5v14l11-7z" /></svg>Iniciar</button>}
            {grupo === "prod" && podeAcao("finalizar") && <button className="tnv-b pri" onClick={() => onAcao([c], "finalizar")}><svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth={2.4} viewBox="0 0 24 24"><path d="M5 12l5 5 9-11" /></svg>Finalizar</button>}
            {grupo === "tec" && podeAcao("enviar") && <button className="tnv-b out" onClick={() => onAcao([c], "enviar")}>Enviar</button>}
          </div>
        </div>
        {open && (
          <div className="tnv-det">
            {expl ? (<>
              <h5>Pedidos reunidos nesta explosão</h5>
              <div className="pds">{(c.numero_erp || "").split(",").map((s) => s.trim()).filter(Boolean).map((n) => <span key={n} className="pd">{n}</span>)}</div>
            </>) : (<>
              <h5>Resumo do pedido</h5>
              <div className="rz">{c.resumo || "Clique na linha para abrir os detalhes completos do pedido."}</div>
            </>)}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="tnv">
      <div className="tnv-kpis">
        <button className="tnv-kpi" title="pedidos presos no PCP (fora da fila)"><span className="ic blue">🔒</span><span><span className="kl">Aguardando PCP</span><span className="kn">{bloqN}</span></span></button>
        <button className={"tnv-kpi" + (filtro === "lib" ? " on" : "")} onClick={() => setFiltro((f) => f === "lib" ? null : "lib")}><span className="ic blue">📄</span><span><span className="kl">Liberados</span><span className="kn">{kpi.lib}</span></span></button>
        <button className={"tnv-kpi" + (filtro === "prod" ? " on" : "")} onClick={() => setFiltro((f) => f === "prod" ? null : "prod")}><span className="ic green">▶</span><span><span className="kl">Produzindo</span><span className="kn green">{kpi.prod}</span></span></button>
        <button className={"tnv-kpi" + (filtro === "urg" ? " on" : "")} onClick={() => setFiltro((f) => f === "urg" ? null : "urg")}><span className="ic red">⚑</span><span><span className="kl">Urgentes</span><span className="kn red">{kpi.urg}</span></span></button>
        <button className={"tnv-kpi" + (filtro === "tec" ? " on" : "")} onClick={() => setFiltro((f) => f === "tec" ? null : "tec")}><span className="ic teal">▦</span><span><span className="kl">Tecidos, aguard. envio</span><span className="kn teal">{kpi.tec}</span></span></button>
      </div>

      {filtro && (
        <div className="tnv-filtro">
          <span>Filtro ativo:</span>
          <span className="ft">{filtro === "lib" ? "Liberados" : filtro === "prod" ? "Produzindo" : filtro === "urg" ? "Urgentes" : "Tecidos"}<span className="x" onClick={() => setFiltro(null)}>✕</span></span>
          <button className="clr" onClick={() => setFiltro(null)}>Limpar filtros</button>
        </div>
      )}

      {SECOES.map((sec) => {
        const base = operacional.filter((c) => colDe(c) === sec.key);
        const porGrupo = {
          prod: base.filter((c) => c.status === "fazendo").sort(porDataDesc),
          lib: base.filter((c) => c.status === "aguardando").sort(ordenarFila),
          tec: base.filter((c) => c.status === "pronto").sort(porDataDesc),
        };
        const secFechada = fechados.has("sec:" + sec.key);
        return (
          <div key={sec.key} className={"tnv-sec" + (secFechada ? " closed" : "")}>
            <div className="tnv-sech" onClick={() => toggleFechado("sec:" + sec.key)}>
              <span className="sdot" style={{ background: sec.dot }} />
              <span className="sname">{sec.nome}</span><span className="sbar" /><span className="sfin">{sec.fin}</span>
              <span className="scount">
                <span><b>{porGrupo.prod.length}</b> produzindo</span><span><b>{porGrupo.lib.length}</b> liberados</span><span><b>{porGrupo.tec.length}</b> aguard. envio</span>
                <svg className="schev" width="18" height="18" fill="none" stroke="currentColor" strokeWidth={1.9} viewBox="0 0 24 24"><path d="m6 9 6 6 6-6" /></svg>
              </span>
            </div>
            <div className="tnv-secbody">
              <div className="tnv-colh"><span /><span>Nº / Explosão</span><span>Cliente</span><span className="r">Peças</span><span>Entrega</span><span className="r">Dias</span><span>Tempo</span><span>Situação</span><span className="c">Prior.</span><span className="r">Ações</span></div>
              {GRUPOS.map((g) => {
                if (filtro === "lib" && g.key !== "lib") return null;
                if (filtro === "prod" && g.key !== "prod") return null;
                if (filtro === "tec" && g.key !== "tec") return null;
                let l = porGrupo[g.key];
                if (filtro === "urg") { if (g.key !== "lib") return null; l = l.filter(ehUrgente); }
                const gid = "grp:" + sec.key + ":" + g.key;
                const gFechado = fechados.has(gid);
                return (
                  <div key={g.key} className={"tnv-grp" + (gFechado ? " closed" : "")}>
                    <div className="tnv-grph" onClick={() => toggleFechado(gid)}>
                      <svg className="gchev" width="15" height="15" fill="none" stroke="currentColor" strokeWidth={1.9} viewBox="0 0 24 24"><path d="m6 9 6 6 6-6" /></svg>
                      <span className="gt">{g.nome}</span><span className="gc">({l.length})</span>
                    </div>
                    <div className="tnv-rows">
                      {g.key === "tec" && selCards.length > 0 && (
                        <div className="tnv-selbar" onClick={(e) => e.stopPropagation()}>
                          <span className="sn">{selCards.length} pedido{selCards.length > 1 ? "s" : ""} selecionado{selCards.length > 1 ? "s" : ""}</span>
                          <span className="sm">· {selPecas} peças</span><span className="sp" />
                          <button className="tnv-b sec" style={{ height: 30 }} onClick={() => setSel(new Set())}>Limpar</button>
                          <button className="tnv-b pri" style={{ height: 30 }} onClick={() => { onAcao(selCards, "enviar"); setSel(new Set()); }}>▸ Enviar à Passadoria</button>
                        </div>
                      )}
                      {l.length ? l.map((c, i) => linha(c, g.key, i)) : <div className="tnv-vaz">{g.key === "prod" ? "nenhum produzindo" : g.key === "lib" ? "fila vazia" : "nada aguardando envio"}</div>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── Painel do PCP (aprovado): mesma cara da Tecelagem (4 colunas). Cada pedido nasce BLOQUEADO 🔒;
//    o PCP clica em "🔓 Liberar" (pede senha + função pcp.liberar) e o pedido some do cadeado e
//    libera a Tecelagem. Pedidos já liberados aparecem com o selo "liberado ✓".
function PainelPCP({ cfg, cards, onAbrir, onLiberar }: {
  cfg: QuadroCfg;
  cards: CardProducao[];
  onAbrir: (c: CardProducao) => void;
  onLiberar: (c: CardProducao) => void;
}) {
  const numDe = numCompacto;
  const pad2 = (n: unknown) => { const s = String(Number(n) || 0); return s.length < 2 ? "0" + s : s; };
  // PARTE ÚNICA vai pra coluna da máquina pela galga (3 → Parte 1 / Máq 3; 7 → Parte 2 / Máq 7).
  const colDe = (c: CardProducao): "p1" | "p2" | "rep" =>
    ehRep(c) ? "rep"
      : basePart(c.parte) === "parte-2" ? "p2"
      : basePart(c.parte) === "parte-1" ? "p1"
      : galgaDe(c) === 7 ? "p2" : "p1";
  const ehUnica = (c: CardProducao) => basePart(c.parte) === "parte-unica";
  const prazoDe = (c: CardProducao) => c.data_tecelagem || c.data_entrega || null;
  // No PCP interessa o que ainda está na tecelagem (fila/produzindo); os já finalizados saem da lista.
  const naTela = cards.filter((c) => c.status === "aguardando" || c.status === "fazendo");
  const bloqN = naTela.filter((c) => c.bloqueado).length;
  const grupos = {
    p1: naTela.filter((c) => colDe(c) === "p1"),
    p2: naTela.filter((c) => colDe(c) === "p2"),
    rep: naTela.filter((c) => colDe(c) === "rep"),
  };
  const COLS: { key: "p1" | "p2" | "rep"; nome: string; ic: string; maq?: string }[] = [
    { key: "p1", nome: "PEDIDOS PARTE 1", ic: "🧶", maq: "Máquina 3" },
    { key: "p2", nome: "PEDIDOS PARTE 2", ic: "🧶", maq: "Máquina 7" },
    { key: "rep", nome: "REPOSIÇÃO DE ESTOQUE", ic: "📦" },
  ];
  // Bloqueados primeiro (é o que o PCP precisa liberar).
  const ordena = (a: CardProducao, b: CardProducao) => (b.bloqueado ? 1 : 0) - (a.bloqueado ? 1 : 0);
  const linha = (c: CardProducao) => {
    const bloq = !!c.bloqueado;
    return (
      <div key={c.pedido_id + c.parte} className={"tecn-row tecn-prow" + (bloq ? " lock" : "")} onClick={() => onAbrir(c)} title="clique p/ ver o pedido">
        <span className={"tecn-lk" + (bloq ? "" : " ok")}>{bloq ? "🔒" : "✓"}</span>
        <div className="tecn-idcli"><span className="tecn-num">{numDe(c)}</span><span className="tecn-dot">•</span><span className="tecn-cli">{c.cliente_nome || "—"}</span>{ehUnica(c) && <span style={{ marginLeft: 6, fontSize: 9, fontWeight: 800, letterSpacing: 0.3, color: "#6d28d9", background: "#ede9fe", borderRadius: 4, padding: "1px 5px" }}>ÚNICA</span>}</div>
        <span className="tecn-pcs">{pad2(c.pecas)} pçs</span>
        <span className="tecn-dt">{br(prazoDe(c))}</span>
        <span className="tecn-act">
          {bloq
            ? (podeLiberar() && <button className="tecn-btn lib" onClick={(e) => { e.stopPropagation(); onLiberar(c); }}>🔓 Liberar</button>)
            : <span className="tecn-libok">liberado ✓</span>}
        </span>
      </div>
    );
  };
  return (
    <div className="tecn">
      <div className="tecn-atalhos">
        <div className={"tecn-tile urg" + (bloqN ? " pulsa" : "")}><span className="tecn-tt">🔒 Bloqueados</span><span className="tecn-tn">{bloqN}</span></div>
        <div className="tecn-tile p1"><span className="tecn-tt">Pedidos Parte 1 <span className="tecn-tmaq">· Máq. 3</span></span><span className="tecn-tn">{grupos.p1.length}</span></div>
        <div className="tecn-tile p2"><span className="tecn-tt">Pedidos Parte 2 <span className="tecn-tmaq">· Máq. 7</span></span><span className="tecn-tn">{grupos.p2.length}</span></div>
        <div className="tecn-tile rep"><span className="tecn-tt">Reposição de estoque</span><span className="tecn-tn">{grupos.rep.length}</span></div>
      </div>
      <div className="tecn-cols">
        {COLS.map((col) => {
          const l = [...grupos[col.key]].sort(ordena);
          const nb = l.filter((c) => c.bloqueado).length;
          return (
            <section key={col.key} className={"tecn-col " + col.key}>
              <header className="tecn-colh"><span className="tecn-colic">{col.ic}</span><span className="tecn-colt">{col.nome}{col.maq && <span className="tecn-maq">{col.maq}</span>}</span><span className="tecn-colc">{nb ? nb + " 🔒" : l.length + " pedidos"}</span></header>
              <div className="tecn-colbody">
                {l.length ? l.map((c) => linha(c)) : <div className="tecn-vaz">fila vazia</div>}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

// ── Painel da SEPARAÇÃO PRONTA ENTREGA (setor "estoque") — 3 colunas:
//    1) Dar entrada no estoque (reposição que voltou da Revisão)
//    2) Pedidos pronta entrega (separado) → "Separado ▶ Revisão"
//    3) Pronta entrega + produção (misto/junto) → "Separado ▶ Revisão"
function PainelSepPE({ cfg, cards, onAbrir, onAcao, onRecarregar }: {
  cfg: QuadroCfg;
  cards: CardProducao[];
  onAbrir: (c: CardProducao) => void;
  onAcao: (cards: CardProducao[], acao: Acao) => void;
  onRecarregar: () => void;
}) {
  // Separação por bipagem (celular): abre a conferência; só manda p/ Revisão no fim.
  const [sep, setSep] = useState<CardProducao | null>(null);
  // ENTRADA NO SYNTECH (coluna "Dar entrada no estoque"): a cola do que digitar (produto + cor +
  // código do tamanho + qtd, kit já aberto) vem da mesma lista da "Preparar Entrada", ligada ao
  // card pelo pedido. Ao marcar "entrada feita", dá baixa pela ordem e some do quadro.
  const [entradas, setEntradas] = useState<Map<string, PreparaEntradaOp>>(new Map());
  const [ocupEnt, setOcupEnt] = useState("");
  const [ocupWpp, setOcupWpp] = useState("");
  const carregarEntradas = () => api.prepararEntrada().then((r) => {
    const m = new Map<string, PreparaEntradaOp>();
    for (const o of r.ops || []) if (o.pedido_id) m.set(o.pedido_id, o);
    setEntradas(m);
  }).catch(() => {});
  useEffect(() => { carregarEntradas(); }, [cards.length]);
  async function entradaFeita(op: PreparaEntradaOp) {
    if (!window.confirm(`Confirmar que você JÁ DEU ENTRADA desta ordem no Syntech?\n\n${op.modelo} — ${op.qtd} un.\n\nIsso tira o card da lista. O saldo volta do Syntech automaticamente.`)) return;
    setOcupEnt(op.id);
    try { const r = await api.prepararEntradaFeita(op.id); if (r.error) throw new Error(r.error); carregarEntradas(); onRecarregar(); }
    catch (e) { alert((e as Error).message); }
    finally { setOcupEnt(""); }
  }
  // Manda no WhatsApp (números de estoque) o aviso pra concluir a entrada no Syntech dessa ordem.
  async function avisarWpp(op: PreparaEntradaOp) {
    setOcupWpp(op.id);
    try {
      const r = await api.avisarEntradaWpp(op.id);
      if (r.error) { alert(r.msg || r.error); return; }
      alert(r.enviados ? `✅ Aviso enviado no WhatsApp (${r.enviados} número).` : "Não consegui enviar. Confira o número em “📱 WhatsApp de estoque” e se o WhatsApp (Z-API) está ligado.");
    } catch (e) { alert((e as Error).message); }
    finally { setOcupWpp(""); }
  }
  // Número do card:
  //  • desmembrado (tem op) → mostra o NÚMERO ORIGINAL do pedido (op), não o código pai.
  //  • explosão ainda inteira (vários números) → código pai ou "1º +N" (não a lista toda).
  const numDe = (c: CardProducao) => {
    if (c.op && String(c.op).trim()) return String(c.op).trim();
    const ne = (c.numero_erp || "").trim();
    if (ne.includes(",")) {
      const parts = ne.split(",").map((x) => x.trim()).filter(Boolean);
      return c.codigo_pai || `${parts[0]} +${parts.length - 1}`;
    }
    return ne || c.codigo_pai || c.pedido_id.slice(0, 6);
  };
  const pad2 = (n: unknown) => { const s = String(Number(n) || 0); return s.length < 2 ? "0" + s : s; };
  const prazoDe = (c: CardProducao) => c.data_entrega || null;
  const naTela = cards.filter((c) => c.status !== "enviado");
  const grupos = {
    ent: naTela.filter((c) => ehRep(c)),                                 // reposição → dar entrada
    pe: naTela.filter((c) => !ehRep(c) && c.status !== "pronto"),        // pronta entrega separado
    mix: naTela.filter((c) => !ehRep(c) && c.status === "pronto"),       // pronta entrega + produção
  };
  const COLS: { key: "ent" | "pe" | "mix"; nome: string; sub: string; ic: string; cls: string }[] = [
    { key: "ent", nome: "DAR ENTRADA NO ESTOQUE", sub: "reposição que voltou da Revisão", ic: "📥", cls: "sp-ent" },
    { key: "pe", nome: "PEDIDOS PRONTA ENTREGA", sub: "pronta entrega / produção que vai na frente", ic: "📦", cls: "sp-pe" },
    { key: "mix", nome: "PRONTA ENTREGA + PRODUÇÃO", sub: "vão se juntar à produção na Revisão", ic: "🔗", cls: "sp-mix" },
  ];
  const linha = (c: CardProducao, col: "pe" | "mix") => (
    <div key={c.pedido_id + c.parte} className="tecn-crow" onClick={() => onAbrir(c)} title="clique p/ ver o pedido">
      <span className={"tecn-ptag " + (col === "mix" ? "p2" : "kit")}>{col === "mix" ? "MISTO" : "PE"}</span>
      <div className="tecn-idcli"><span className="tecn-num">{numDe(c)}</span><span className="tecn-dot">•</span><span className="tecn-cli">{c.cliente_nome || "—"}</span></div>
      <span className="tecn-pcs">{pad2(c.pecas)} pçs</span>
      <span className="tecn-act">
        {podeAcao("enviar") && <button className="tecn-btn env" onClick={(e) => { e.stopPropagation(); setSep(c); }} title="Bipar os itens de estoque (celular) antes de mandar p/ Revisão">📷 Separado ▶ Revisão</button>}
      </span>
    </div>
  );
  // Card da coluna "DAR ENTRADA NO ESTOQUE": mostra a COLA do Syntech (o que digitar) direto no
  // card + o botão "Marcar entrada feita". A entrada em si é no Syntech; aqui só confirma e dá baixa.
  const entCard = (c: CardProducao) => {
    const op = entradas.get(c.pedido_id);
    return (
      <div key={c.pedido_id + c.parte} style={{ background: "#fff", border: "1px solid var(--line,#e5e7eb)", borderRadius: 10, padding: 8, marginBottom: 8 }}>
        <div className="tecn-crow" onClick={() => onAbrir(c)} title="clique p/ ver o pedido" style={{ cursor: "pointer" }}>
          <span className="tecn-ptag rep">REP</span>
          <div className="tecn-idcli"><span className="tecn-num">{numDe(c)}</span><span className="tecn-dot">•</span><span className="tecn-cli">{c.cliente_nome || "—"}</span></div>
          <span className="tecn-pcs">{pad2(c.pecas)} pçs</span>
        </div>
        {op ? (
          <div style={{ marginTop: 6 }}>
            <div style={{ fontSize: 11, color: "#1e3a8a", fontWeight: 600, marginBottom: 4 }}>📥 Digite no Syntech:</div>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <tbody>
                {op.itens.map((it, i) => (
                  <tr key={i} style={{ borderTop: "1px solid #f1f1f1" }}>
                    <td style={{ padding: "2px 4px" }}>{it.produto}</td>
                    <td style={{ padding: "2px 4px" }}>{it.cor || "—"}</td>
                    <td style={{ padding: "2px 4px", fontFamily: "monospace", fontWeight: 700 }}>{it.tamanho || "—"}</td>
                    <td style={{ padding: "2px 4px", textAlign: "right", fontWeight: 700 }}>{it.qtd}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
              <button className="tecn-btn" style={{ flex: 1, justifyContent: "center" }} disabled={!op.pronta || ocupWpp === op.id} title="Avisar no WhatsApp pra dar entrada no Syntech" onClick={(e) => { e.stopPropagation(); avisarWpp(op); }}>
                {ocupWpp === op.id ? "…" : "📱 Avisar WhatsApp"}
              </button>
              <button className="tecn-btn ent" style={{ flex: 1, justifyContent: "center" }} disabled={!op.pronta || ocupEnt === op.id} onClick={(e) => { e.stopPropagation(); entradaFeita(op); }}>
                {ocupEnt === op.id ? "…" : "✓ Entrada feita"}
              </button>
            </div>
          </div>
        ) : <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>carregando o que digitar…</div>}
      </div>
    );
  };
  return (
    <div className="tecn">
      <div className="tecn-cols sp-cols">
        {COLS.map((col) => {
          const l = grupos[col.key];
          return (
            <section key={col.key} className={"tecn-col " + col.cls}>
              <header className="tecn-colh"><span className="tecn-colic">{col.ic}</span><span className="tecn-colt">{col.nome}<span className="tecn-maq">{col.sub}</span></span><span className="tecn-colc">{l.length}</span></header>
              <div className="tecn-colbody">
                {l.length ? l.map((c) => col.key === "ent" ? entCard(c) : linha(c, col.key as "pe" | "mix")) : <div className="tecn-vaz">fila vazia</div>}
              </div>
            </section>
          );
        })}
      </div>
      {sep && (
        <ConferenciaBipagemModal
          pedidoId={sep.pedido_id}
          cliente={sep.cliente_nome}
          codigoPedido={numDe(sep)}
          fase="separacao"
          onFechar={() => setSep(null)}
          onConcluir={() => { const c = sep; setSep(null); onAcao([c], "enviar"); }}
        />
      )}
    </div>
  );
}

// ── Painel NOVO do Corte (aprovado): faixa de URGENTES no topo (destaque + lista) e grade 2×2:
//    esquerda = A cortar, direita = Cortados; cima = Parte 1 e 2 (juntas, mesmo pedido lado a lado),
//    baixo = Reposição (inclui kits). Etiqueta P1/P2/UN/REP/KIT por linha. Ações reais: fazer
//    (Cortar), finalizar, enviar (p/ costura), onAbrir (detalhe).
function PainelCorte({ cfg, cards, onAbrir, onAcao, onRomaneio }: {
  cfg: QuadroCfg;
  cards: CardProducao[];
  onAbrir: (c: CardProducao) => void;
  onAcao: (cards: CardProducao[], acao: Acao) => void;
  onRomaneio: (c: CardProducao) => void;
}) {
  const hoje = new Date().toISOString().slice(0, 10);
  const prazoDe = (c: CardProducao) => c.data_entrega || null;
  const numDe = numCompacto;
  const pad2 = (n: unknown) => { const s = String(Number(n) || 0); return s.length < 2 ? "0" + s : s; };
  const ehRepOuKit = (c: CardProducao) => ehRep(c) || c.parte === "pronta-entrega";
  const ehUrgente = (c: CardProducao) => c.status === "aguardando" && (!!c.prioridade || (!!prazoDe(c) && (prazoDe(c) as string) < hoje));
  const tagDe = (c: CardProducao): { txt: string; cls: string } => {
    if (ehRep(c)) return { txt: "REP", cls: "rep" };
    if (c.parte === "pronta-entrega") return { txt: "KIT", cls: "kit" };
    const bp = basePart(c.parte);
    if (bp === "parte-1") return { txt: "P1", cls: "p1" };
    if (bp === "parte-2") return { txt: "P2", cls: "p2" };
    return { txt: "UN", cls: "un" };
  };
  const ordParte = (c: CardProducao) => { const bp = basePart(c.parte); return bp === "parte-1" ? 0 : bp === "parte-2" ? 1 : 2; };
  // Mantém Parte 1 e 2 do MESMO pedido lado a lado (ordena por pedido, depois por parte).
  const porPedidoParte = (a: CardProducao, b: CardProducao) => {
    const na = numDe(a), nb = numDe(b);
    if (na !== nb) return na < nb ? -1 : 1;
    return ordParte(a) - ordParte(b);
  };
  function dias(d: string | null): { txt: string; cls: string } {
    if (!d) return { txt: "—", cls: "ok" };
    const h = new Date(); h.setHours(0, 0, 0, 0);
    const e = new Date(d.slice(0, 10) + "T00:00:00");
    const n = Math.round((e.getTime() - h.getTime()) / 86400000);
    if (isNaN(n)) return { txt: "—", cls: "ok" };
    if (n < 0) return { txt: `Atr. ${-n}d`, cls: "atr" };
    if (n === 0) return { txt: "Hoje", cls: "urg" };
    if (n <= 2) return { txt: `${n}d`, cls: "urg" };
    if (n <= 5) return { txt: `${n}d`, cls: "prox" };
    return { txt: `${n}d`, cls: "ok" };
  }

  const urgentes = cards.filter(ehUrgente).sort(ordenarFila);
  const naTela = cards.filter((c) => (c.status === "aguardando" || c.status === "fazendo") && !ehUrgente(c));
  const prontos = cards.filter((c) => c.status === "pronto");
  const grupos = {
    pa: naTela.filter((c) => !ehRepOuKit(c)),   // Parte 1 e 2 (+ únicos) — a cortar
    pc: prontos.filter((c) => !ehRepOuKit(c)),  // Parte 1 e 2 (+ únicos) — cortados
    ra: naTela.filter(ehRepOuKit),              // Reposição (+ kits) — a cortar
    rc: prontos.filter(ehRepOuKit),             // Reposição (+ kits) — cortados
  };
  const COLS: { key: "pa" | "pc" | "ra" | "rc"; nome: string; ic: string; cls: string; cortados?: boolean }[] = [
    { key: "pa", nome: "PARTE 1 e 2 · A cortar", ic: "✂️", cls: "c-pa" },
    { key: "pc", nome: "PARTE 1 e 2 · Cortados", ic: "✓", cls: "c-pc", cortados: true },
    { key: "ra", nome: "REPOSIÇÃO DE ESTOQUE · A cortar", ic: "📦", cls: "c-ra" },
    { key: "rc", nome: "REPOSIÇÃO DE ESTOQUE · Cortados", ic: "✓", cls: "c-rc", cortados: true },
  ];

  const linha = (c: CardProducao, modo?: "cortados") => {
    const prod = c.status === "fazendo";
    const dd = dias(prazoDe(c));
    const tg = tagDe(c);
    return (
      <div key={c.pedido_id + c.parte} className={"tecn-crow" + (prod ? " prod" : "")} onClick={() => onAbrir(c)} title="clique p/ ver o pedido">
        <span className={"tecn-ptag " + tg.cls}>{tg.txt}</span>
        <div className="tecn-idcli"><span className="tecn-num">{numDe(c)}</span><span className="tecn-dot">•</span><span className="tecn-cli">{c.cliente_nome || "—"}</span>{prod && <span className="tecn-badge" style={{ marginLeft: 8 }}>✂️ Cortando</span>}</div>
        <span className="tecn-pcs">{pad2(c.pecas)} pçs</span>
        <span className={"tecn-dias " + dd.cls}>{dd.txt}</span>
        <span className="tecn-act">
          {modo === "cortados"
            ? (podeAcao("enviar") && <button className="tecn-btn rom" title="Gerar o romaneio de costura e enviar p/ a costureira" onClick={(e) => { e.stopPropagation(); onRomaneio(c); }}>🧾 Gerar romaneio</button>)
            : prod
              ? (podeAcao("finalizar") && <button className="tecn-btn fim" onClick={(e) => { e.stopPropagation(); onAcao([c], "finalizar"); }}>✓ Finalizar</button>)
              : (podeAcao("fazer") && <button className="tecn-btn ini" onClick={(e) => { e.stopPropagation(); onAcao([c], "fazer"); }}>▶ Cortar</button>)}
        </span>
      </div>
    );
  };

  return (
    <div className="tecn">
      <div className={"tecn-urgfaixa" + (urgentes.length ? " pulsa" : "")}>
        <span style={{ fontSize: 18 }}>★</span>
        <span className="t">URGENTES — prioridade / atrasados</span>
        <span className="n">{urgentes.length}</span>
      </div>
      {urgentes.length > 0 && (
        <div className="tecn-urglista">{urgentes.map((c) => linha(c))}</div>
      )}
      <div className="tecn-cols">
        {COLS.map((col) => {
          const l = grupos[col.key];
          if (col.cortados) {
            const lista = l.sort(porPedidoParte);
            return (
              <section key={col.key} className={"tecn-col " + col.cls}>
                <header className="tecn-colh"><span className="tecn-colic">{col.ic}</span><span className="tecn-colt">{col.nome}</span><span className="tecn-colc">{lista.length}</span></header>
                <div className="tecn-colbody">
                  <div className="tecn-grh"><span className="tecn-gd vd" />Prontos p/ costura <b>({lista.length})</b></div>
                  {lista.length ? lista.map((c) => linha(c, "cortados")) : <div className="tecn-vaz">nenhum cortado</div>}
                </div>
              </section>
            );
          }
          const prod = l.filter((c) => c.status === "fazendo").sort(porPedidoParte);
          const aprod = l.filter((c) => c.status === "aguardando").sort(porPedidoParte);
          return (
            <section key={col.key} className={"tecn-col " + col.cls}>
              <header className="tecn-colh"><span className="tecn-colic">{col.ic}</span><span className="tecn-colt">{col.nome}</span><span className="tecn-colc">{l.length}</span></header>
              <div className="tecn-colbody">
                <div className="tecn-grh"><span className="tecn-gd vd" />Cortando <b>({prod.length})</b></div>
                {prod.length ? prod.map((c) => linha(c)) : <div className="tecn-vaz">nenhum cortando</div>}
                <div className="tecn-grh"><span className="tecn-gd" />A cortar <b>({aprod.length})</b></div>
                {aprod.length ? aprod.map((c) => linha(c)) : <div className="tecn-vaz">fila vazia</div>}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

// ── Painel NOVO da Costura (aprovado): 2 colunas — PEDIDOS e REPOSIÇÃO DE ESTOQUE — com a lista
//    e o botão ✓ Finalizar. Cada card mostra a COSTUREIRA (operador) que está costurando. Finalizar
//    envia adiante (normal → Revisão; kit → Estoque, comportamento atual). Defeito devolvido pela
//    Revisão aparece com ↩ Refazer.
function PainelCostura({ cfg, cards, onAbrir, onAcao }: {
  cfg: QuadroCfg;
  cards: CardProducao[];
  onAbrir: (c: CardProducao) => void;
  onAcao: (cards: CardProducao[], acao: Acao) => void;
}) {
  const [sel, setSel] = useState<string | null>(null); // costureira filtrada (quadradinho clicado)
  const prazoDe = (c: CardProducao) => c.data_entrega || null;
  const numDe = numCompacto;
  const pad2 = (n: unknown) => { const s = String(Number(n) || 0); return s.length < 2 ? "0" + s : s; };
  const ehRepOuKit = (c: CardProducao) => ehRep(c) || c.parte === "pronta-entrega";
  const tagDe = (c: CardProducao): { txt: string; cls: string } => {
    if (ehRep(c)) return { txt: "REP", cls: "rep" };
    if (c.parte === "pronta-entrega") return { txt: "KIT", cls: "kit" };
    const bp = basePart(c.parte);
    if (bp === "parte-1") return { txt: "P1", cls: "p1" };
    if (bp === "parte-2") return { txt: "P2", cls: "p2" };
    return { txt: "UN", cls: "un" };
  };
  function dias(d: string | null): { txt: string; cls: string } {
    if (!d) return { txt: "—", cls: "ok" };
    const h = new Date(); h.setHours(0, 0, 0, 0);
    const e = new Date(d.slice(0, 10) + "T00:00:00");
    const n = Math.round((e.getTime() - h.getTime()) / 86400000);
    if (isNaN(n)) return { txt: "—", cls: "ok" };
    if (n < 0) return { txt: `Atr. ${-n}d`, cls: "atr" };
    if (n === 0) return { txt: "Hoje", cls: "urg" };
    if (n <= 2) return { txt: `${n}d`, cls: "urg" };
    if (n <= 5) return { txt: `${n}d`, cls: "prox" };
    return { txt: `${n}d`, cls: "ok" };
  }

  // Só o que está EM COSTURA (aguardando/fazendo). Defeito NÃO aparece aqui — fica na Revisão.
  const naTela = cards.filter((c) => c.status === "aguardando" || c.status === "fazendo");
  // Contagem de pedidos por costureira.
  const contagem = new Map<string, number>();
  for (const c of naTela) { const k = (c.operador || "").trim() || "—"; contagem.set(k, (contagem.get(k) || 0) + 1); }
  // Quadradinhos: SEMPRE todas as costureiras cadastradas (cfg.pessoas), mesmo com 0 pedidos, +
  // qualquer nome que apareça nos cards, + "Sem costureira" se houver card sem dono.
  const nomesSet = new Set<string>((cfg.pessoas || []).map((p) => p.trim()).filter(Boolean));
  for (const k of contagem.keys()) if (k !== "—") nomesSet.add(k);
  const costureiras: [string, number][] = [...nomesSet].sort((a, b) => a.localeCompare(b)).map((n) => [n, contagem.get(n) || 0]);
  if (contagem.has("—")) costureiras.push(["—", contagem.get("—") || 0]);

  const filtrados = sel ? naTela.filter((c) => ((c.operador || "").trim() || "—") === sel) : naTela;
  // Ordena por COSTUREIRA (alfabética) para os pedidos de cada uma ficarem juntos, um abaixo do
  // outro; dentro da mesma costureira, mantém a ordem da fila (prioridade/prazo).
  const porCostureira = (a: CardProducao, b: CardProducao) => {
    const na = (a.operador || "").trim().toLowerCase(), nb = (b.operador || "").trim().toLowerCase();
    if (na !== nb) return na < nb ? -1 : 1;
    return ordenarFila(a, b);
  };
  const grupos = {
    ped: filtrados.filter((c) => !ehRepOuKit(c)).sort(porCostureira),
    rep: filtrados.filter(ehRepOuKit).sort(porCostureira),
  };
  const COLS: { key: "ped" | "rep"; nome: string; ic: string; cls: string }[] = [
    { key: "ped", nome: "PEDIDOS", ic: "🪡", cls: "k-ped" },
    { key: "rep", nome: "REPOSIÇÃO DE ESTOQUE", ic: "📦", cls: "k-rep" },
  ];

  const linha = (c: CardProducao) => {
    const dd = dias(prazoDe(c));
    const tg = tagDe(c);
    const kit = c.parte === "pronta-entrega";
    return (
      <div key={c.pedido_id + c.parte} className={"tecn-crow" + (c.status === "fazendo" ? " prod" : "")} onClick={() => onAbrir(c)} title="clique p/ ver o pedido">
        <span className={"tecn-ptag " + tg.cls}>{tg.txt}</span>
        <div className="tecn-idcli"><span className="tecn-num">{numDe(c)}</span><span className="tecn-dot">•</span><span className="tecn-cli">{c.cliente_nome || "—"}</span>{c.status === "fazendo" && <span className="tecn-badge" style={{ marginLeft: 8 }}>🪡 {cfg.fazendoLabel}</span>}</div>
        <span className="tecn-costchip">👩 {c.operador || "sem costureira"}{kit ? " · estoque" : ""}</span>
        <span className="tecn-pcs">{pad2(c.pecas)} pçs</span>
        <span className={"tecn-dias " + dd.cls}>{dd.txt}</span>
        <span className="tecn-act">
          {podeAcao("enviar") && <button className="tecn-btn fim" onClick={(e) => { e.stopPropagation(); onAcao([c], "enviar"); }}>✓ Finalizar</button>}
        </span>
      </div>
    );
  };

  return (
    <div className="tecn">
      {/* Quadradinhos das costureiras: mostram quantos pedidos cada uma tem; clicar filtra a lista. */}
      <div className="tecn-costtiles">
        <button className={"tecn-ctile todas" + (sel === null ? " on" : "")} onClick={() => setSel(null)}>
          <span className="nm">Todas</span><span className="qt">{naTela.length}</span>
        </button>
        {costureiras.map(([nome, qt]) => (
          <button key={nome} className={"tecn-ctile" + (sel === nome ? " on" : "")} onClick={() => setSel((s) => s === nome ? null : nome)}>
            <span className="nm">👩 {nome === "—" ? "Sem costureira" : nome}</span><span className="qt">{qt}</span>
          </button>
        ))}
      </div>
      <div className="tecn-cols tecn-cols-2">
        {COLS.map((col) => {
          const l = grupos[col.key];
          return (
            <section key={col.key} className={"tecn-col " + col.cls}>
              <header className="tecn-colh"><span className="tecn-colic">{col.ic}</span><span className="tecn-colt">{col.nome}</span><span className="tecn-colc">{l.length}</span></header>
              <div className="tecn-colbody">
                {l.length ? l.map((c) => linha(c)) : <div className="tecn-vaz">fila vazia</div>}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

// ── Painel NOVO da Revisão (aprovado): faixa Urgentes + faixa "Voltou com defeito" + quadradinhos
//    das revisadoras. 2 colunas: PEDIDOS A REVISAR e REPOSIÇÃO DE ESTOQUE (pronta entrega). Faixa
//    embaixo: ESTOQUE AGUARDANDO PEDIDOS DE PRODUÇÃO (une_pe) — quando as partes chegam, unem.
//    Nome da revisadora à direita, ao lado das peças. Ações: fazer (Revisar, escolhe revisadeira),
//    enviar (Expedição), defeito (fica em "Voltou com defeito").
function PainelRevisao({ cfg, cards, onAbrir, onAcao }: {
  cfg: QuadroCfg;
  cards: CardProducao[];
  onAbrir: (c: CardProducao) => void;
  onAcao: (cards: CardProducao[], acao: Acao) => void;
}) {
  const [sel, setSel] = useState<string | null>(null);
  const hoje = new Date().toISOString().slice(0, 10);
  const prazoDe = (c: CardProducao) => c.data_entrega || null;
  const numDe = numCompacto;
  const pad2 = (n: unknown) => { const s = String(Number(n) || 0); return s.length < 2 ? "0" + s : s; };
  const ehPE = (c: CardProducao) => ehRep(c) || c.pe_tipo === "separado" || c.parte === "pronta-entrega";
  const ehUniao = (c: CardProducao) => !!c.une_pe;
  const ehUrgente = (c: CardProducao) => c.status === "aguardando" && (!!c.prioridade || (!!prazoDe(c) && (prazoDe(c) as string) < hoje));
  const tagDe = (c: CardProducao): { txt: string; cls: string } => {
    if (ehRep(c) || c.pe_tipo === "separado" || c.parte === "pronta-entrega") return { txt: "KIT", cls: "kit" };
    const bp = basePart(c.parte);
    if (bp === "parte-1") return { txt: "P1", cls: "p1" };
    if (bp === "parte-2") return { txt: "P2", cls: "p2" };
    return { txt: "UN", cls: "un" };
  };
  function dias(d: string | null): { txt: string; cls: string } {
    if (!d) return { txt: "—", cls: "ok" };
    const h = new Date(); h.setHours(0, 0, 0, 0);
    const e = new Date(d.slice(0, 10) + "T00:00:00");
    const n = Math.round((e.getTime() - h.getTime()) / 86400000);
    if (isNaN(n)) return { txt: "—", cls: "ok" };
    if (n < 0) return { txt: `Atr. ${-n}d`, cls: "atr" };
    if (n === 0) return { txt: "Hoje", cls: "urg" };
    if (n <= 2) return { txt: `${n}d`, cls: "urg" };
    if (n <= 5) return { txt: `${n}d`, cls: "prox" };
    return { txt: `${n}d`, cls: "ok" };
  }

  const urgentes = cards.filter((c) => ehUrgente(c) && !ehUniao(c)).sort(ordenarFila);
  const defeitos = cards.filter((c) => c.status === "defeito");
  const aguardandoUniao = cards.filter((c) => ehUniao(c) && c.status !== "defeito");
  const naTela = cards.filter((c) => (c.status === "aguardando" || c.status === "fazendo") && !ehUrgente(c) && !ehUniao(c));

  // Quadradinhos das revisadoras: sempre todas as cadastradas (cfg.pessoas) + contagem (fazendo).
  const contagem = new Map<string, number>();
  for (const c of naTela) if (c.status === "fazendo") { const k = (c.operador || "").trim(); if (k) contagem.set(k, (contagem.get(k) || 0) + 1); }
  const nomesSet = new Set<string>((cfg.pessoas || []).map((p) => p.trim()).filter(Boolean));
  for (const k of contagem.keys()) nomesSet.add(k);
  const revisadoras: [string, number][] = [...nomesSet].sort((a, b) => a.localeCompare(b)).map((n) => [n, contagem.get(n) || 0]);

  const filtro = (arr: CardProducao[]) => sel ? arr.filter((c) => (c.operador || "").trim() === sel) : arr;
  const colDe = (c: CardProducao): "ped" | "pe" | "rep" =>
    (c.pe_tipo === "separado" || c.parte === "pronta-entrega") ? "pe" : ehRep(c) ? "rep" : "ped";
  const grupos = {
    ped: filtro(naTela.filter((c) => colDe(c) === "ped")).sort(ordenarFila),
    pe: filtro(naTela.filter((c) => colDe(c) === "pe")).sort(ordenarFila),
    rep: filtro(naTela.filter((c) => colDe(c) === "rep")).sort(ordenarFila),
  };
  // Grade 2×2: cima Pedidos a revisar | Pronta entrega ; baixo Aguardando produção | Reposição.
  const COLS: { key: "ped" | "pe" | "agu" | "rep"; nome: string; ic: string; cls: string; uniao?: boolean }[] = [
    { key: "ped", nome: "PEDIDOS A REVISAR", ic: "🔍", cls: "r-ped" },
    { key: "pe", nome: "PEDIDOS DE PRONTA ENTREGA", ic: "⚡", cls: "r-pe" },
    { key: "agu", nome: "PEDIDOS PRONTA ENTREGA AGUARDANDO PEDIDO DE PRODUÇÃO", ic: "⏳", cls: "r-agu", uniao: true },
    { key: "rep", nome: "REPOSIÇÃO DE ESTOQUE", ic: "📦", cls: "r-rep" },
  ];

  const linha = (c: CardProducao, modo?: "urg" | "def" | "uniao") => {
    const dd = dias(prazoDe(c));
    const tg = tagDe(c);
    const rev = (c.operador || "").trim();
    return (
      <div key={c.pedido_id + c.parte} className={"tecn-crow" + (c.status === "fazendo" ? " prod" : modo === "def" ? " def" : "")} onClick={() => onAbrir(c)} title="clique p/ ver o pedido">
        <span className={"tecn-ptag " + tg.cls}>{tg.txt}</span>
        <div className="tecn-idcli"><span className="tecn-num">{numDe(c)}</span><span className="tecn-dot">•</span><span className="tecn-cli">{c.cliente_nome || "—"}</span>{c.status === "fazendo" && <span className="tecn-badge" style={{ marginLeft: 8 }}>🔍 {cfg.fazendoLabel}</span>}</div>
        {modo === "uniao"
          ? <span className="tecn-revwait">aguardando P1+P2</span>
          : rev
            ? <span className="tecn-revchip">🔍 {rev}</span>
            : <span className="tecn-revwait">a distribuir</span>}
        <span className="tecn-pcs">{pad2(c.pecas)} pçs</span>
        <span className={"tecn-dias " + dd.cls}>{dd.txt}</span>
        <span className="tecn-act">
          {modo === "uniao"
            ? (podeAcao("fazer") && <button className="tecn-btn rev" title="Revisar mesmo sem as partes da produção" onClick={(e) => { e.stopPropagation(); onAcao([c], "fazer"); }}>👁 Revisar ▶</button>)
            : c.status === "fazendo"
              ? (<>
                  {podeAcao("enviar") && <button className="tecn-btn env" onClick={(e) => { e.stopPropagation(); onAcao([c], "enviar"); }}>Enviar ▶</button>}
                  {podeAcao("defeito") && <button className="tecn-btn def" title="Marcar defeito (fica em Voltou com defeito)" onClick={(e) => { e.stopPropagation(); onAcao([c], "defeito"); }}>⚠</button>}
                </>)
              : (podeAcao("fazer") && <button className="tecn-btn rev" onClick={(e) => { e.stopPropagation(); onAcao([c], "fazer"); }}>👁 Revisar ▶</button>)}
        </span>
      </div>
    );
  };

  return (
    <div className="tecn">
      <div className={"tecn-urgfaixa" + (urgentes.length ? " pulsa" : "")}>
        <span style={{ fontSize: 18 }}>★</span><span className="t">URGENTES — prioridade / atrasados</span><span className="n">{urgentes.length}</span>
      </div>
      {urgentes.length > 0 && <div className="tecn-urglista">{urgentes.map((c) => linha(c, "urg"))}</div>}

      {defeitos.length > 0 && (
        <>
          <div className="tecn-deffaixa"><span style={{ fontSize: 16 }}>⚠</span><span className="t">VOLTOU COM DEFEITO</span><span className="n">{defeitos.length}</span></div>
          <div className="tecn-deflista">{defeitos.map((c) => linha(c, "def"))}</div>
        </>
      )}

      {/* Quadradinhos das revisadoras */}
      <div className="tecn-costtiles">
        <button className={"tecn-ctile todas" + (sel === null ? " on" : "")} onClick={() => setSel(null)}><span className="nm">Todas</span><span className="qt">{naTela.length}</span></button>
        {revisadoras.map(([nome, qt]) => (
          <button key={nome} className={"tecn-ctile rev" + (sel === nome ? " on" : "")} onClick={() => setSel((s) => s === nome ? null : nome)}>
            <span className="nm">🔍 {nome}</span><span className="qt">{qt}</span>
          </button>
        ))}
      </div>

      <div className="tecn-cols tecn-cols-2">
        {COLS.map((col) => {
          if (col.uniao) {
            const l = [...aguardandoUniao].sort(ordenarFila);
            return (
              <section key={col.key} className={"tecn-col " + col.cls}>
                <header className="tecn-colh"><span className="tecn-colic">{col.ic}</span><span className="tecn-colt">{col.nome}</span><span className="tecn-colc">{l.length}</span></header>
                <div className="tecn-colbody">
                  {l.length ? l.map((c) => linha(c, "uniao")) : <div className="tecn-vaz">nada aguardando</div>}
                  {l.length > 0 && <div className="tecn-agunota">⏳ Quando a Parte 1 e a Parte 2 chegarem da produção, elas se unem e o pedido sobe para “Pedidos a revisar”.</div>}
                </div>
              </section>
            );
          }
          const l = grupos[col.key as "ped" | "pe" | "rep"];
          const rev = l.filter((c) => c.status === "fazendo");
          const aguard = l.filter((c) => c.status === "aguardando");
          return (
            <section key={col.key} className={"tecn-col " + col.cls}>
              <header className="tecn-colh"><span className="tecn-colic">{col.ic}</span><span className="tecn-colt">{col.nome}</span><span className="tecn-colc">{l.length}</span></header>
              <div className="tecn-colbody">
                <div className="tecn-grh"><span className="tecn-gd vd" />Revisando <b>({rev.length})</b></div>
                {rev.length ? rev.map((c) => linha(c)) : <div className="tecn-vaz">nenhum revisando</div>}
                <div className="tecn-grh"><span className="tecn-gd" />A revisar <b>({aguard.length})</b></div>
                {aguard.length ? aguard.map((c) => linha(c)) : <div className="tecn-vaz">fila vazia</div>}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

// Passadoria (painelUnico): 1 botão "A passar" (galga 3+7) + lista única com
//   "Finalizar", que envia direto para o próximo setor (Corte).
function PainelTec({
  cfg,
  cards,
  onAbrir,
  onAbrirFila,
  onAcao,
}: {
  cfg: QuadroCfg;
  cards: CardProducao[];
  onAbrir: (c: CardProducao) => void;
  onAbrirFila: (f: { galga?: 3 | 7; envio?: boolean; todas?: boolean; reposicao?: boolean; prioridade?: boolean; operador?: string; defeito?: boolean; entrada?: boolean; pe?: "separado" | "junto"; darEntrada?: boolean }) => void;
  onAcao: (cards: CardProducao[], acao: Acao) => void;
}) {
  const ic = cfg.painelIcone || "🧵";
  const verbo = cfg.fazerLabel.toLowerCase(); // "tecer" | "passar"
  const gerundio = cfg.fazendoLabel; // "Tecendo" | "Passando"
  const aguardando = cards.filter((c) => c.status === "aguardando");
  const fazendo = cards.filter((c) => c.status === "fazendo").sort(ordenarFila);
  const prontos = cards.filter((c) => c.status === "pronto");
  // Só a Tecelagem (painel por galga) tem o menu "Urgentes"; ali os prioritários
  // saem das demais filas. Na Passadoria (menu único) a prioridade fica embutida.
  const temUrgentes = !cfg.painelUnico && !cfg.semPrioridade;
  // Reposição (produzir p/ estocar) tem menu próprio; as filas de cliente a excluem.
  const filaRep = aguardando.filter((c) => ehRep(c) && (!temUrgentes || !c.prioridade));
  const critRep = filaRep.filter((c) => c.est_urgencia === "critico").length;
  const subRep = (critRep ? `${critRep} crítico${critRep > 1 ? "s" : ""} · ` : "") + "produzir p/ estocar";
  const repTile = (
    <button className="tp-tile rep" onClick={() => onAbrirFila({ reposicao: true })}>
      <span className="tp-ic">🔄</span>
      <span className="tp-body">
        <span className="tp-n">{filaRep.length}</span>
        <span className="tp-l">Reposição de estoque</span>
        <span className="tp-sub">{subRep}</span>
      </span>
      <span className="tp-go">ver fila ›</span>
    </button>
  );

  // Por pessoa (Costura / Revisão): 1 menu por pessoa; clicar abre as OPs dela.
  // Revisão tem, além disso, "Aguardando p/ revisar" (fila de entrada) e Urgentes.
  if (cfg.painelPessoas) {
    const pessoas = cfg.colunas.filter((col) => col.status === "fazendo" && col.operador).map((col) => col.operador as string);
    const temDefeito = cfg.colunas.some((col) => col.status === "defeito");
    const temEntrada = cfg.colunas.some((col) => col.status === "aguardando" && col.operador === "");
    const emDefeito = cards.filter((c) => c.status === "defeito");
    const filaPrioP = aguardando.filter((c) => !!c.prioridade);
    const filaEntrada = aguardando.filter((c) => !temUrgentes || !c.prioridade);
    const filaPE = cards.filter((c) => c.pe_tipo === "separado"); // kits do estoque (separado)
    const filaUne = cards.filter((c) => !!c.une_pe); // pedidos misto que se unem ao kit (junto)
    const plural = cfg.recursoLabel ? cfg.recursoLabel + "s" : "Pessoas";
    const iniciais = (nome: string) =>
      nome.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
    return (
      <div className="painel">
        {(temUrgentes || temEntrada) && (
          <div className="tp-tiles dois" style={{ marginBottom: 18 }}>
            {temUrgentes && (
              <button className="tp-tile prio" onClick={() => onAbrirFila({ prioridade: true })}>
                <span className="tp-ic">★</span>
                <span className="tp-body">
                  <span className="tp-n">{filaPrioP.length}</span>
                  <span className="tp-l">Urgentes</span>
                  <span className="tp-sub">passar na frente · clientes atrasados</span>
                </span>
                <span className="tp-go">ver fila ›</span>
              </button>
            )}
            {temEntrada && (
              <button className="tp-tile entrada" onClick={() => onAbrirFila({ entrada: true })}>
                <span className="tp-ic">{ic}</span>
                <span className="tp-body">
                  <span className="tp-n">{filaEntrada.length}</span>
                  <span className="tp-l">Aguardando p/ {verbo}</span>
                  <span className="tp-sub">chegou da costura · escolher {cfg.recursoLabel?.toLowerCase() || "pessoa"}</span>
                </span>
                <span className="tp-go">ver fila ›</span>
              </button>
            )}
          </div>
        )}
        {cfg.painelPE && (
          <div className="tp-tiles dois" style={{ marginBottom: 18 }}>
            <button className="tp-tile pe" onClick={() => onAbrirFila({ pe: "separado" })}>
              <span className="tp-ic">📦</span>
              <span className="tp-body">
                <span className="tp-n">{filaPE.length}</span>
                <span className="tp-l">Pronta entrega</span>
                <span className="tp-sub">produtos saem do estoque · enviar à parte</span>
              </span>
              <span className="tp-go">ver fila ›</span>
            </button>
            <button className="tp-tile mix" onClick={() => onAbrirFila({ pe: "junto" })}>
              <span className="tp-ic">🔗</span>
              <span className="tp-body">
                <span className="tp-n">{filaUne.length}</span>
                <span className="tp-l">Vão unir com pronta entrega</span>
                <span className="tp-sub">produção + kit do estoque (junto)</span>
              </span>
              <span className="tp-go">ver fila ›</span>
            </button>
          </div>
        )}
        <div className="tp-sec">{plural} · clique p/ ver as OPs</div>
        <div className="tp-people">
          {pessoas.map((nome) => {
            const ops = fazendo.filter((c) => (c.operador || "") === nome);
            const pc = ops.reduce((s, c) => s + (Number(c.pecas) || 0), 0);
            return (
              <button key={nome} className="tp-ptile" onClick={() => onAbrirFila({ operador: nome })}>
                <span className="tp-pav">{iniciais(nome)}</span>
                <span className="tp-pbody">
                  <span className="tp-pn">{ops.length}</span>
                  <span className="tp-pl">{nome}</span>
                  <span className="tp-psub">{ops.length === 1 ? "1 OP" : `${ops.length} OPs`}{pc ? ` · ${pc} pç` : ""}</span>
                </span>
                <span className="tp-pgo">ver OPs ›</span>
              </button>
            );
          })}
          {temDefeito && (
            <button className="tp-ptile def" onClick={() => onAbrirFila({ defeito: true })}>
              <span className="tp-pav">⚠</span>
              <span className="tp-pbody">
                <span className="tp-pn">{emDefeito.length}</span>
                <span className="tp-pl">Voltou com defeito</span>
                <span className="tp-psub">refazer ou reenviar</span>
              </span>
              <span className="tp-pgo">ver ›</span>
            </button>
          )}
        </div>
        {!pessoas.length && (
          <div className="tp-vaz" style={{ marginTop: 16 }}>Nenhuma costureira cadastrada — cadastre em Romaneios › Prestadores (serviço Costura).</div>
        )}
      </div>
    );
  }

  // Estoque: Entrada (kits a separar) + Reposição (dar entrada 📥) + Pronta entrega
  // com produção (mistos → revisão). Embaixo, "Separando agora".
  if (cfg.painelEstoque) {
    const entradaSep = aguardando.filter((c) => !ehRep(c)); // kits de cliente a separar
    const entradaRep = aguardando.filter((c) => ehRep(c)); // reposição a dar entrada
    return (
      <div className="painel">
        <div className="tp-tiles quatro">
          <button className="tp-tile g3" onClick={() => onAbrirFila({ todas: true })}>
            <span className="tp-ic">📥</span>
            <span className="tp-body">
              <span className="tp-n">{entradaSep.length}</span>
              <span className="tp-l">Entrada</span>
              <span className="tp-sub">kits da costura · separar</span>
            </span>
            <span className="tp-go">ver fila ›</span>
          </button>
          {cfg.entradaEstoque && (
            <button className="tp-tile rep" onClick={() => onAbrirFila({ darEntrada: true })}>
              <span className="tp-ic">🔄</span>
              <span className="tp-body">
                <span className="tp-n">{entradaRep.length}</span>
                <span className="tp-l">Reposição</span>
                <span className="tp-sub">produzidos · dar entrada no estoque</span>
              </span>
              <span className="tp-go">ver fila ›</span>
            </button>
          )}
          <button className="tp-tile go" onClick={() => onAbrirFila({ envio: true })}>
            <span className="tp-ic">📦</span>
            <span className="tp-body">
              <span className="tp-n">{prontos.length}</span>
              <span className="tp-l">Pronta entrega c/ produção</span>
              <span className="tp-sub">mistos · enviar p/ {SETOR_LABEL[cfg.proxSetor || ""] || "revisão"}</span>
            </span>
            <span className="tp-go">enviar ›</span>
          </button>
        </div>
        <div className="tp-sec">{gerundio} agora · marcar como separado</div>
        <div className="tp-lista">
          {!fazendo.length ? (
            <div className="tp-vaz">nada em separação agora</div>
          ) : (
            fazendo.map((c) => (
              <div key={c.pedido_id + c.parte} className="tp-lrow">
                <div className="tp-lmain" onClick={() => onAbrir(c)} title="clique p/ ver o pedido">
                  <div className="tp-ltop">
                    <b>{opCodigo(c)}</b>
                    <TagCard c={c} />
                    <span className="tp-live">● {gerundio.toLowerCase()}</span>
                  </div>
                  <div className="tp-lcli">{c.cliente_nome}</div>
                  <div className="tp-lmeta">
                    {c.pecas} pç · 👤 {c.operador || "—"}{desde(c.iniciado_em) ? " · " + desde(c.iniciado_em) : ""}
                  </div>
                </div>
                <button className="tp-fin" onClick={() => onAcao([c], "finalizar")}>Separado ✓</button>
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  // Passadoria: 1 menu + lista única com Finalizar (vai direto p/ o próximo setor).
  if (cfg.painelUnico) {
    const acaoFin: Acao = cfg.acaoFazendo || "finalizar";
    const filaPassar = aguardando.filter((c) => !ehRep(c));
    return (
      <div className="painel">
        <div className="tp-tiles dois">
          <button className="tp-tile uni" onClick={() => onAbrirFila({ todas: true })}>
            <span className="tp-ic">{ic}</span>
            <span className="tp-body">
              <span className="tp-n">{filaPassar.length}</span>
              <span className="tp-l">A {verbo}</span>
              <span className="tp-sub">galga 3 e 7 · na fila p/ {verbo}</span>
            </span>
            <span className="tp-go">ver fila ›</span>
          </button>
          {repTile}
        </div>
        <div className="tp-sec">{gerundio} agora · finalizar envia direto p/ o {cfg.proxSetor || "próximo setor"}</div>
        <div className="tp-lista">
          {!fazendo.length ? (
            <div className="tp-vaz">ninguém {gerundio.toLowerCase()} agora</div>
          ) : (
            fazendo.map((c) => (
              <div key={c.pedido_id + c.parte} className="tp-lrow">
                <div className="tp-lmain" onClick={() => onAbrir(c)} title="clique p/ ver o pedido">
                  <div className="tp-ltop">
                    <b>{opCodigo(c)}</b>
                    <GalgaChip c={c} />
                    <TagCard c={c} />
                    {!!c.prioridade && <span className="tp-live prio">★ na frente</span>}
                    <span className="tp-live">● {gerundio.toLowerCase()}</span>
                  </div>
                  <div className="tp-lcli">{c.cliente_nome}</div>
                  <div className="tp-lmeta">
                    {c.pecas} pç · 👤 {c.operador || "—"}{desde(c.iniciado_em) ? " · " + desde(c.iniciado_em) : ""}
                  </div>
                </div>
                <button className="tp-fin" onClick={() => onAcao([c], acaoFin)}>Finalizar ✓</button>
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  // Corte: as partes 1 e 2 já se uniram; separa cliente × reposição no "a cortar"
  // e nos "cortados". Finalizar marca como cortado; enviar escolhe a costureira.
  if (cfg.painelCorte) {
    const acaoFin: Acao = cfg.acaoFazendo || "finalizar";
    const filaPrioC = aguardando.filter((c) => !!c.prioridade);
    const aCortar = aguardando.filter((c) => !ehRep(c) && !c.prioridade);
    const cortadosCli = prontos.filter((c) => !ehRep(c));
    const cortadosRep = prontos.filter((c) => ehRep(c));
    return (
      <div className="painel">
        <div className="tp-tiles quatro">
          {temUrgentes && (
            <button className="tp-tile prio span" onClick={() => onAbrirFila({ prioridade: true })}>
              <span className="tp-ic">★</span>
              <span className="tp-body">
                <span className="tp-n">{filaPrioC.length}</span>
                <span className="tp-l">Urgentes</span>
                <span className="tp-sub">passar na frente · clientes atrasados</span>
              </span>
              <span className="tp-go">ver fila ›</span>
            </button>
          )}
          <button className="tp-tile cut" onClick={() => onAbrirFila({ todas: true })}>
            <span className="tp-ic">✂️</span>
            <span className="tp-body">
              <span className="tp-n">{aCortar.length}</span>
              <span className="tp-l">Aguardando corte</span>
              <span className="tp-sub">pedidos de cliente</span>
            </span>
            <span className="tp-go">ver fila ›</span>
          </button>
          {repTile}
          <button className="tp-tile done" onClick={() => onAbrirFila({ envio: true, reposicao: false })}>
            <span className="tp-ic">➡️</span>
            <span className="tp-body">
              <span className="tp-n">{cortadosCli.length}</span>
              <span className="tp-l">Pedidos cortados</span>
              <span className="tp-sub">enviar p/ costureira</span>
            </span>
            <span className="tp-go">enviar ›</span>
          </button>
          <button className="tp-tile donerep" onClick={() => onAbrirFila({ envio: true, reposicao: true })}>
            <span className="tp-ic">➡️</span>
            <span className="tp-body">
              <span className="tp-n">{cortadosRep.length}</span>
              <span className="tp-l">Reposição cortada</span>
              <span className="tp-sub">enviar p/ costureira</span>
            </span>
            <span className="tp-go">enviar ›</span>
          </button>
        </div>
        <div className="tp-sec">{gerundio} agora · finalizar marca como cortado</div>
        <div className="tp-lista">
          {!fazendo.length ? (
            <div className="tp-vaz">ninguém {gerundio.toLowerCase()} agora</div>
          ) : (
            fazendo.map((c) => (
              <div key={c.pedido_id + c.parte} className="tp-lrow">
                <div className="tp-lmain" onClick={() => onAbrir(c)} title="clique p/ ver o pedido">
                  <div className="tp-ltop">
                    <b>{opCodigo(c)}</b>
                    <TagCard c={c} />
                    {!!c.prioridade && <span className="tp-live prio">★ na frente</span>}
                    <span className="tp-live">● {gerundio.toLowerCase()}</span>
                  </div>
                  <div className="tp-lcli">{c.cliente_nome}</div>
                  <div className="tp-lmeta">
                    {c.pecas} pç · 👤 {c.operador || "—"}{desde(c.iniciado_em) ? " · " + desde(c.iniciado_em) : ""}
                  </div>
                </div>
                <button className="tp-fin" onClick={() => onAcao([c], acaoFin)}>Finalizar ✓</button>
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  // Tecelagem: urgentes + filas por galga (só cliente, sem prioritários) + reposição + enviar.
  const filaPrio = aguardando.filter((c) => !!c.prioridade);
  const filaG3 = aguardando.filter((c) => !ehRep(c) && !c.prioridade && galgaDe(c) === 3);
  const filaG7 = aguardando.filter((c) => !ehRep(c) && !c.prioridade && galgaDe(c) === 7);
  const crit = (arr: CardProducao[]) => arr.filter((c) => c.est_urgencia === "critico").length;
  const colG3 = fazendo.filter((c) => galgaDe(c) === 3);
  const colG7 = fazendo.filter((c) => galgaDe(c) === 7);
  const subFila = (arr: CardProducao[]) => {
    const n = crit(arr);
    return (n ? `${n} crítico${n > 1 ? "s" : ""} · ` : "") + `na fila p/ ${verbo}`;
  };
  return (
    <div className="painel">
      <div className="tp-tiles quatro">
        {temUrgentes && (
          <button className="tp-tile prio span" onClick={() => onAbrirFila({ prioridade: true })}>
            <span className="tp-ic">★</span>
            <span className="tp-body">
              <span className="tp-n">{filaPrio.length}</span>
              <span className="tp-l">Urgentes</span>
              <span className="tp-sub">passar na frente · clientes atrasados</span>
            </span>
            <span className="tp-go">ver fila ›</span>
          </button>
        )}
        <button className="tp-tile g3" onClick={() => onAbrirFila({ galga: 3 })}>
          <span className="tp-ic">🧵</span>
          <span className="tp-body">
            <span className="tp-n">{filaG3.length}</span>
            <span className="tp-l">Pedidos galga 3</span>
            <span className="tp-sub">{subFila(filaG3)}</span>
          </span>
          <span className="tp-go">ver fila ›</span>
        </button>
        <button className="tp-tile g7" onClick={() => onAbrirFila({ galga: 7 })}>
          <span className="tp-ic">🧶</span>
          <span className="tp-body">
            <span className="tp-n">{filaG7.length}</span>
            <span className="tp-l">Pedidos galga 7</span>
            <span className="tp-sub">{subFila(filaG7)}</span>
          </span>
          <span className="tp-go">ver fila ›</span>
        </button>
        {repTile}
        <button className="tp-tile go" onClick={() => onAbrirFila({ envio: true })}>
          <span className="tp-ic">➡️</span>
          <span className="tp-body">
            <span className="tp-n">{prontos.length}</span>
            <span className="tp-l">Enviar p/ {cfg.proxSetor || "próximo"}</span>
            <span className="tp-sub">prontos p/ seguir</span>
          </span>
          <span className="tp-go">enviar ›</span>
        </button>
      </div>
      <div className="tp-sec">{gerundio} agora</div>
      <div className="tp-cols">
        <PainelCol titulo="Galga 3" cls="g3" gerundio={gerundio} cards={colG3} onAbrir={onAbrir} />
        <PainelCol titulo="Galga 7" cls="g7" gerundio={gerundio} cards={colG7} onAbrir={onAbrir} />
      </div>
    </div>
  );
}

function PainelCol({
  titulo,
  cls,
  gerundio,
  cards,
  onAbrir,
}: {
  titulo: string;
  cls: string;
  gerundio: string;
  cards: CardProducao[];
  onAbrir: (c: CardProducao) => void;
}) {
  return (
    <div className="tp-col">
      <div className={"tp-colh " + cls}>
        <span className="tp-colic">🧵</span>
        <span className="tp-colt">{titulo}</span>
        <span className="tp-colc">{cards.length} {gerundio.toLowerCase()}</span>
      </div>
      <div className="tp-colbody">
        {!cards.length ? (
          <div className="tp-vaz">nenhum pedido em produção nesta máquina</div>
        ) : (
          cards.map((c) => (
            <div key={c.pedido_id + c.parte} className="tp-card" onClick={() => onAbrir(c)} title="clique p/ ver o pedido">
              <div className="tp-ctop">
                <b>{opCodigo(c)}</b>
                <TagCard c={c} />
                {!!c.prioridade && <span className="tp-live prio">★ na frente</span>}
                <span className="tp-live">● {gerundio.toLowerCase()}</span>
              </div>
              <div className="tp-ccli">{c.cliente_nome}</div>
              <div className="tp-cmeta">
                {c.pecas} pç · 👤 {c.operador || "—"}{desde(c.iniciado_em) ? " · " + desde(c.iniciado_em) : ""}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

// Fila aberta pelos botões grandes: por galga (Tecer), todas as galgas (Passar) ou envio.
function FilaModal({
  cfg,
  galga,
  envio,
  todas,
  reposicao,
  prioridade,
  operador,
  defeito,
  entrada,
  pe,
  darEntrada,
  cards,
  onFechar,
  onAbrir,
  onAcao,
  onPrioridade,
  onEntrada,
}: {
  cfg: QuadroCfg;
  galga?: 3 | 7;
  envio?: boolean;
  todas?: boolean;
  reposicao?: boolean;
  prioridade?: boolean;
  operador?: string;
  defeito?: boolean;
  entrada?: boolean;
  pe?: "separado" | "junto";
  darEntrada?: boolean;
  cards: CardProducao[];
  onFechar: () => void;
  onAbrir: (c: CardProducao) => void;
  onAcao: (c: CardProducao, acao: Acao) => void;
  onPrioridade: (c: CardProducao) => void;
  onEntrada?: (c: CardProducao) => void;
}) {
  const verbo = cfg.fazerLabel; // "Tecer" | "Passar" | "Cortar"
  const proxNome = SETOR_LABEL[cfg.proxSetor || ""] || tituloSetor(cfg.proxSetor || "");
  // Onde há menu "Urgentes" (Tecelagem/Corte), os prioritários saem das demais filas.
  const temUrgentes = !cfg.painelUnico && !cfg.semPrioridade;
  const semPrio = (c: CardProducao) => !temUrgentes || !c.prioridade;
  // Galga só na Tecelagem/Passadoria (Corte une partes; Costura/Revisão são por pessoa).
  const usaGalga = !!cfg.painel && !cfg.painelCorte && !cfg.painelPessoas;
  // Filas de cliente (galga/todas) sempre EXCLUEM reposição; a reposição tem fila própria.
  // No "enviar" o Corte separa cortados de cliente (reposicao=false) × reposição (true).
  const pessoa = operador !== undefined; // modo Costura/Revisão: OPs de uma pessoa
  const lista = (
    darEntrada
      ? cards.filter((c) => c.status === "aguardando" && ehRep(c))
      : pe === "separado"
      ? cards.filter((c) => c.pe_tipo === "separado")
      : pe === "junto"
        ? cards.filter((c) => !!c.une_pe)
        : pessoa
          ? cards.filter((c) => c.status === "fazendo" && (c.operador || "") === operador)
          : defeito
            ? cards.filter((c) => c.status === "defeito")
            : entrada
              ? cards.filter((c) => c.status === "aguardando" && semPrio(c))
              : envio
            ? cards.filter((c) => c.status === "pronto" && (reposicao === undefined || ehRep(c) === reposicao))
            : prioridade
              ? cards.filter((c) => c.status === "aguardando" && !!c.prioridade)
              : reposicao
                ? cards.filter((c) => c.status === "aguardando" && ehRep(c) && semPrio(c))
                : cards.filter((c) => c.status === "aguardando" && !ehRep(c) && semPrio(c) && (todas || galgaDe(c) === galga))
  ).sort(ordenarFila);
  const titulo = darEntrada
    ? "Reposição — dar entrada no estoque"
    : pe === "separado"
    ? "Pronta entrega — do estoque"
    : pe === "junto"
      ? "Vão unir com pronta entrega"
      : pessoa
    ? operador || cfg.recursoLabel || "Pessoa"
    : defeito
      ? "Voltou com defeito"
      : entrada
        ? `Aguardando p/ ${verbo.toLowerCase()}`
        : envio
        ? reposicao === true
          ? `Reposição cortada — enviar p/ ${proxNome}`
          : reposicao === false
            ? `Pedidos cortados — enviar p/ ${proxNome}`
            : `Enviar para ${proxNome}`
        : prioridade
          ? "Urgentes · passar na frente"
          : reposicao
            ? "Reposição de estoque"
            : todas
              ? `Fila — A ${verbo.toLowerCase()}`
              : `Fila da Galga ${galga}`;
  const sub = darEntrada
    ? `${lista.length} produzido(s) · dar entrada no estoque`
    : pe === "separado"
    ? `${lista.length} kit(s) · enviar p/ ${proxNome}`
    : pe === "junto"
      ? `${lista.length} pedido(s) · unem c/ o kit e vão p/ ${proxNome}`
      : pessoa
    ? `${lista.length} OP(s) · finalizar e enviar p/ ${proxNome}`
    : defeito
      ? `${lista.length} OP(s) · refazer ou reenviar`
      : entrada
        ? `${lista.length} pedido(s) · escolher ${cfg.recursoLabel?.toLowerCase() || "pessoa"} p/ ${verbo.toLowerCase()}`
        : envio
          ? `${lista.length} pedido(s) · prontos p/ seguir`
          : prioridade
            ? `${lista.length} pedido(s) marcado(s) p/ furar a fila`
            : reposicao
              ? `${lista.length} pedido(s) · produzir p/ estocar (mais em falta primeiro)`
              : `${lista.length} pedido(s) esperando · ordenados por prioridade`;
  const cls = darEntrada ? "rep" : pe === "separado" ? "pe" : pe === "junto" ? "mix" : pessoa ? "pessoa" : defeito ? "def" : entrada ? "entrada" : envio ? (reposicao === true ? "donerep" : "go") : prioridade ? "prio" : reposicao ? "rep" : todas ? "uni" : galga === 3 ? "g3" : "g7";
  const btnLabel = envio ? "Enviar ▸" : verbo + " ▸";
  const acao: Acao = envio ? "enviar" : "fazer";
  const temUrg = !envio && !prioridade && !pessoa && !defeito && !entrada && !pe && !darEntrada && lista.some((c) => c.est_urgencia === "critico" || c.est_urgencia === "baixo");
  const chipGalga = usaGalga && (todas || envio || reposicao || prioridade); // filas mistas mostram a galga por pedido
  // Rótulo do "enviar" por card (kits podem ir p/ estoque em vez do próximo setor).
  const envLabel = (c: CardProducao) =>
    basePart(c.parte) === "pronta-entrega" ? cfg.enviarLabelKit || cfg.enviarLabel || "Enviar ▸" : cfg.enviarLabel || "Enviar ▸";
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card fila-modal" onClick={(e) => e.stopPropagation()}>
        <div className={"fila-hd " + cls}>
          <div className="fila-hd-l">
            <span className="fila-ic">{darEntrada ? "📥" : pe === "separado" ? "📦" : pe === "junto" ? "🔗" : defeito ? "⚠" : pessoa ? cfg.painelIcone || "🪡" : entrada ? cfg.painelIcone || "🔍" : envio ? "➡️" : prioridade ? "★" : reposicao ? "🔄" : cfg.painelIcone || "🧵"}</span>
            <div>
              <div className="fila-t">{titulo}</div>
              <div className="fila-s">{sub}</div>
            </div>
          </div>
          <button className="modal-x" onClick={onFechar}>✕</button>
        </div>
        <div className="fila-bd">
          {temUrg && (
            <div className="fila-hint">💡 Ordem sugerida: primeiro os de estoque abaixo do mínimo e entregas mais próximas.</div>
          )}
          {!lista.length ? (
            <div className="fila-vaz">Nada na fila.</div>
          ) : (
            lista.map((c, i) => {
              const urg = c.est_urgencia === "critico" ? "crit" : c.est_urgencia === "baixo" ? "baixo" : "";
              return (
                <div key={c.pedido_id + c.parte} className={"fila-row" + (urg ? " " + urg : "")}>
                  <div className="fila-k">{i + 1}</div>
                  <div className="fila-main" onClick={() => onAbrir(c)}>
                    <div className="fila-top">
                      <b>{opCodigo(c)}</b>
                      {chipGalga && <GalgaChip c={c} />}
                      <TagCard c={c} />
                      {urg === "crit" && <span className="fila-selo crit">CRÍTICO</span>}
                      {urg === "baixo" && <span className="fila-selo baixo">BAIXO</span>}
                    </div>
                    <div className="fila-cli">{c.cliente_nome}</div>
                    <div className="fila-meta">
                      {c.pecas} pç
                      {pe === "separado" ? " · sai do estoque" : ""}
                      {pessoa || defeito || pe
                        ? desde(c.iniciado_em) ? ` · ${desde(c.iniciado_em)}` : ""
                        : ` · entrega ${br(c.data_entrega)}${c.est_min ? ` · estoque ${c.est_estoque ?? 0}/${c.est_min}` : ""}`}
                    </div>
                  </div>
                  {darEntrada ? (
                    <div className="fila-acts">
                      <button className="fila-btn rep" onClick={() => onEntrada?.(c)}>📥 Dar entrada</button>
                    </div>
                  ) : pe ? (
                    <div className="fila-acts">
                      {pe === "junto" && c.status !== "fazendo" ? (
                        <span className="fila-espera">em revisão</span>
                      ) : (
                        <button className="fila-btn go" onClick={() => onAcao(c, "enviar")}>Enviar p/ {proxNome} ▸</button>
                      )}
                    </div>
                  ) : pessoa || defeito ? (
                    <div className="fila-acts">
                      {pessoa && cfg.defeito && (
                        <button className="fila-def" onClick={() => onAcao(c, "defeito")}>⚠ Defeito</button>
                      )}
                      {pessoa && !cfg.defeito && cfg.setorDefeito && (
                        <button className="fila-def" onClick={() => onAcao(c, "devolverDefeito")}>⚠ Voltou c/ defeito</button>
                      )}
                      {defeito && (
                        <button className="fila-def" onClick={() => onAcao(c, "voltar")}>↩ Refazer</button>
                      )}
                      <button className="fila-btn go" onClick={() => onAcao(c, "enviar")}>{envLabel(c)}</button>
                    </div>
                  ) : (
                    <>
                      {!envio && !cfg.semPrioridade && (
                        <button
                          className={"fila-star" + (c.prioridade ? " on" : "")}
                          title={c.prioridade ? "Tirar da frente" : "Passar na frente"}
                          onClick={() => onPrioridade(c)}
                        >
                          {c.prioridade ? "★" : "☆"}
                        </button>
                      )}
                      <button className={"fila-btn " + cls} onClick={() => onAcao(c, acao)}>{btnLabel}</button>
                    </>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

// Modal único de ação. Sempre pede o OPERADOR INTERNO + senha (de quem está
// manipulando o card). Quando a ação leva a um setor por pessoa (Costura →
// costureira, Revisão → revisadora), também escolhe essa pessoa.
function AcaoModal({
  card,
  qtdGrupo,
  acao,
  cfg,
  destino,
  onFechar,
  onConfirmar,
}: {
  card: CardProducao;
  qtdGrupo: number;
  acao: Acao;
  cfg: QuadroCfg;
  destino: DestinoPessoa | null;
  onFechar: () => void;
  onConfirmar: (opInterno: string, pessoaDestino?: string) => void;
}) {
  const [ops, setOps] = useState<{ id: string; nome: string }[]>([]);
  const [opId, setOpId] = useState("");
  const [senha, setSenha] = useState("");
  const [pessoas, setPessoas] = useState<string[]>([]);
  const [pessoa, setPessoa] = useState("");
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    const tarefas: Promise<unknown>[] = [
      api.listarOperadores(cfg.setor).then((o) => {
        setOps(o);
        if (o[0]) setOpId(o[0].id);
      }),
    ];
    if (destino) {
      const f = destino.fonte;
      const p =
        f.tipo === "prestadores"
          ? api.listarPrestadores().then((l) => l.filter((x) => (x.servico || "") === f.servico).map((x) => x.nome))
          // operadores do setor EXATO (exclui "Todos os setores")
          : api.listarOperadores(f.setor).then((l) => l.filter((x) => (x.setor || "") === f.setor).map((x) => x.nome));
      tarefas.push(
        p.then((list) => {
          setPessoas(list);
          if (list[0]) setPessoa(list[0]);
        })
      );
    }
    Promise.all(tarefas).catch(() => {}).finally(() => setCarregando(false));
  }, [cfg.setor, destino?.setor]);

  async function confirmar() {
    setErro("");
    if (destino && !pessoa) return setErro(`Escolha quem recebe em ${destino.label}.`);
    if (!opId) return setErro("Selecione o operador.");
    if (!senha) return setErro("Digite a senha.");
    setEnviando(true);
    try {
      const r = await api.validarOperador(opId, senha);
      if (!r.ok || !r.nome) {
        setErro("Senha incorreta.");
        setEnviando(false);
        return;
      }
      onConfirmar(r.nome, destino ? pessoa : undefined);
    } catch {
      setErro("Erro ao validar. Tente de novo.");
      setEnviando(false);
    }
  }

  const semOperadores = !carregando && ops.length === 0;
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-hd">
          <div className="modal-hd-top">
            <span className="modal-pills"><span className="modal-pill">{opCodigo(card)}</span></span>
            <button className="modal-x" onClick={onFechar}>✕</button>
          </div>
          <div className="modal-hd-row">
            <span className="modal-cli">{rotulo(acao, card, cfg)}{qtdGrupo > 1 ? ` · ${qtdGrupo} partes` : ""}</span>
          </div>
        </div>

        <div className="modal-bd">
          {carregando ? (
            <div className="muted">Carregando…</div>
          ) : semOperadores ? (
            <div className="muted" style={{ fontSize: 14 }}>
              Nenhum operador no setor <strong>{tituloSetor(cfg.setor)}</strong>. Cadastre em <strong>Cadastros › Operadores</strong>.
            </div>
          ) : (
            <>
              {destino && (
                <>
                  <label className="campo-l" htmlFor="ac-pessoa">QUEM VAI RECEBER · {destino.label}</label>
                  {pessoas.length === 0 ? (
                    <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>
                      {destino.fonte.tipo === "prestadores"
                        ? <>Ninguém em Romaneios › Prestadores (serviço <strong>{destino.label}</strong>).</>
                        : <>Ninguém em Cadastros › Operadores no setor <strong>{destino.label}</strong>.</>}
                    </div>
                  ) : (
                    <select
                      id="ac-pessoa"
                      value={pessoa}
                      onChange={(e) => setPessoa(e.target.value)}
                      style={{ width: "100%", padding: "12px 14px", fontSize: 16, borderRadius: 10, border: "1px solid #e2e8f0", marginTop: 4, marginBottom: 14 }}
                    >
                      {pessoas.map((n) => (
                        <option key={n} value={n}>{n}</option>
                      ))}
                    </select>
                  )}
                </>
              )}

              <label className="campo-l" htmlFor="ac-op">OPERADOR (você)</label>
              <select
                id="ac-op"
                value={opId}
                onChange={(e) => setOpId(e.target.value)}
                style={{ width: "100%", padding: "12px 14px", fontSize: 16, borderRadius: 10, border: "1px solid #e2e8f0", marginTop: 4 }}
              >
                {ops.map((o) => (
                  <option key={o.id} value={o.id}>{o.nome}</option>
                ))}
              </select>

              <label className="campo-l" htmlFor="ac-senha" style={{ marginTop: 14, display: "block" }}>SENHA</label>
              <input
                id="ac-senha"
                name="ac-senha-operador"
                type="password"
                autoComplete="new-password"
                data-lpignore="true"
                data-1p-ignore="true"
                value={senha}
                autoFocus
                onChange={(e) => setSenha(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && confirmar()}
                placeholder="••••"
                style={{ width: "100%", padding: "12px 14px", fontSize: 16, borderRadius: 10, border: "1px solid #e2e8f0", marginTop: 4 }}
              />
              {erro && <div style={{ color: "#b91c1c", fontWeight: 700, fontSize: 13, marginTop: 10 }}>{erro}</div>}
            </>
          )}
        </div>

        <div className="modal-ft">
          <button className="btn" onClick={onFechar}>Cancelar</button>
          <button className="kbtn tecer" disabled={enviando || carregando || semOperadores} onClick={confirmar}>
            {enviando ? "Validando…" : "Confirmar"}
          </button>
        </div>
      </div>
    </div>
  );
}

function Stat({ n, l }: { n: number | string; l: string }) {
  return (
    <div className="stat">
      <div className="n">{n}</div>
      <div className="l">{l}</div>
    </div>
  );
}

function btnDe(acao: Acao, cfg: QuadroCfg) {
  if (acao === "fazer") return { cls: "tecer", label: cfg.fazerLabel };
  if (acao === "finalizar") return { cls: "final", label: "Finalizar" };
  if (acao === "defeito") return { cls: "defeito", label: "⚠ Defeito" };
  if (acao === "devolverDefeito") return { cls: "defeito", label: "⚠ Voltou com defeito" };
  if (acao === "voltar") return { cls: "tecer", label: "↩ Refazer" };
  return { cls: "enviar", label: cfg.enviarLabel || "Enviar ▶" };
}
// Texto de um botão para um card — "enviar" muda conforme kit/normal.
function rotulo(acao: Acao, c: CardProducao, cfg: QuadroCfg): string {
  if (acao === "enviar" && c.parte === "pronta-entrega" && cfg.enviarLabelKit) return cfg.enviarLabelKit;
  return btnDe(acao, cfg).label;
}

function Coluna({
  col,
  cards,
  cfg,
  stLabel,
  onAbrir,
  onAcao,
  onPrioridade,
  onEntradaEstoque,
  onDesmembrar,
}: {
  col: ColCfg;
  cards: CardProducao[];
  cfg: QuadroCfg;
  stLabel: (s: string) => string;
  onAbrir: (c: CardProducao) => void;
  onAcao: (cards: CardProducao[], acao: ColCfg["acao"]) => void;
  onPrioridade: (c: CardProducao) => void;
  onEntradaEstoque?: (c: CardProducao) => void;
  onDesmembrar?: (c: CardProducao) => void;
}) {
  const btn = btnDe(col.acao, cfg);
  // Pedido misto: agrupa as partes do mesmo pedido num card só (ex.: na Revisão).
  const grupos = cfg.agruparPorPedido ? agruparPorPedido(cards) : cards.map((c) => [c]);
  return (
    <div className={"kcol" + (col.somentePrioridade ? " prio" : "") + (col.cor === "defeito" ? " defeito" : "")}>
      <div className={"kcol-head " + (col.corCard ? "card-" + col.corCard : col.cor)}>
        <div>
          <div className="kcol-title">
            <span className={"kdot " + col.cor} /> {col.somentePrioridade ? "🔥 " : ""}{col.titulo}
          </div>
          <div className="kcol-sub">{col.sub}</div>
        </div>
        <span className={"kcol-count " + col.cor}>{grupos.length}</span>
      </div>
      <div className="kcol-body">
        {grupos.map((g) => {
          const c = g[0];
          const combinado = g.length > 1;
          const t = TIPO[basePart(c.parte)] || { label: basePart(c.parte), cls: "" };
          const hdCls = combinado ? "misto" : t.cls;
          const pecas = g.reduce((s, x) => s + (x.pecas || 0), 0);
          return (
            <div key={c.pedido_id + (combinado ? "-misto" : c.parte)} className={"kcard" + (c.prioridade ? " prio" : "")} onClick={() => onAbrir(c)} style={{ cursor: "pointer" }}>
              <div className={"kcard-hd " + hdCls}>
                <span className="kcard-op">{opCodigo(c)}</span>
                {!cfg.semPrioridade && podeFuncao(getUser(), "producao.prioridade") && (
                  <button
                    className={"kcard-prio" + (c.prioridade ? " on" : "")}
                    title={c.prioridade ? "Tirar da frente" : "Passar na frente"}
                    onClick={(e) => { e.stopPropagation(); onPrioridade(c); }}
                  >
                    {c.prioridade ? "★" : "☆"}
                  </button>
                )}
                <span className="kcard-badge">{combinado ? "MISTO" : t.label}</span>
              </div>
              <div className="kcard-bd">
                <div className="kcard-row1">
                  <span className="kcard-cli">{c.cliente_nome}</span>
                  <span className={"kstatus " + c.status}>{stLabel(c.status)}</span>
                </div>
                {c.op && (
                  <div className="kcard-consol" title={`Card gerado do desmembramento dos pedidos de explosão ${c.codigo_pai || ""}`}>
                    ⚠ Separada de pedidos de explosão{c.codigo_pai ? ` ${c.codigo_pai}` : ""}
                  </div>
                )}
                {combinado && (
                  <div className="kcard-partes">
                    {g.map((x) => {
                      const tt = TIPO[basePart(x.parte)] || { label: basePart(x.parte), cls: "" };
                      return <span key={x.parte} className={"kparte " + tt.cls}>{tt.label}</span>;
                    })}
                  </div>
                )}
                <div className="kcard-prod">
                  {pecas} pç{combinado ? ` · ${g.length} partes` : c.resumo ? ` · ${c.resumo}` : ""}
                </div>
                {!!c.reposicao && c.est_rank ? (
                  <div className={"kcard-estoque urg-" + (c.est_urgencia || "ok")}>
                    <span className="ke-rank">{c.est_rank === 1 ? `${verboSetor(cfg.setor)} 1º` : `${c.est_rank}º`}</span>
                    <span className="ke-info">
                      Estoque {c.est_estoque}/{c.est_min}
                      {c.est_min ? ` · ${Math.round(((c.est_estoque || 0) / c.est_min) * 100)}%` : ""}
                    </span>
                  </div>
                ) : null}
                {c.observacao && <div className="kcard-obs">📝 {c.observacao}</div>}
                <div className="kcard-boxes">
                  <div className="kbox ped">
                    <div className="kbox-l">PEDIDO</div>
                    <div className="kbox-v">{br(c.data_pedido)}</div>
                  </div>
                  <div className="kbox ent">
                    <div className="kbox-l">{cfg.setor === "tecelagem" ? "PRAZO TEAR" : "ENTREGA"}</div>
                    <div className="kbox-v">{br(cfg.setor === "tecelagem" ? c.data_tecelagem || c.data_entrega : c.data_entrega)}</div>
                  </div>
                </div>
                <div className="kcard-foot">
                  <span className="kcard-hint">
                    {c.status === "fazendo"
                      ? `${c.maquina ? c.maquina + " · " : ""}${c.operador || "—"}`
                      : "toque p/ detalhes"}
                  </span>
                  <div className="kcard-acoes">
                    {onDesmembrar && ehConsolidada(c) && podeFuncao(getUser(), "producao.desmembrar") && (
                      <button
                        className="kbtn tecer"
                        title="Separar estes pedidos de explosão em um card por pedido (segue a produção independente)"
                        onClick={(e) => { e.stopPropagation(); onDesmembrar(c); }}
                      >
                        🔀 Desmembrar OP
                      </button>
                    )}
                    {onEntradaEstoque && c.reposicao && (
                      <button
                        className="kbtn final"
                        title="Dar entrada destas peças no estoque de produtos (quantidade editável)"
                        onClick={(e) => { e.stopPropagation(); onEntradaEstoque(c); }}
                      >
                        📥 Entrada no estoque
                      </button>
                    )}
                    {col.acaoExtra && podeAcao(col.acaoExtra) && (
                      <button
                        className={"kbtn " + btnDe(col.acaoExtra, cfg).cls}
                        onClick={(e) => { e.stopPropagation(); onAcao(g, col.acaoExtra!); }}
                      >
                        {rotulo(col.acaoExtra, c, cfg)}
                      </button>
                    )}
                    {podeAcao(col.acao) && (
                      <button
                        className={"kbtn " + btn.cls}
                        onClick={(e) => {
                          e.stopPropagation();
                          onAcao(g, col.acao);
                        }}
                      >
                        {col.botaoLabel || rotulo(col.acao, c, cfg)}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
        {grupos.length === 0 && (
          <div style={{ flex: 1, minHeight: 80, display: "flex", alignItems: "center", justifyContent: "center" }}>
            <span
              style={{
                border: "1.5px dashed #e2e8f0",
                borderRadius: 999,
                padding: "6px 16px",
                color: "#cbd5e1",
                fontSize: 11.5,
                fontWeight: 700,
                letterSpacing: ".5px",
              }}
            >
              vazio
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

function Campo({ l, v }: { l: string; v: string }) {
  return (
    <div>
      <div className="campo-l">{l}</div>
      <div className="campo-v">{v}</div>
    </div>
  );
}

function CardModal({
  card,
  cfg,
  stLabel,
  onFechar,
  onAcao,
  onPrioridade,
  onPular,
  onRecarregar,
  onDesmembrar,
  onRetirar,
}: {
  card: CardProducao;
  cfg: QuadroCfg;
  stLabel: (s: string) => string;
  onFechar: () => void;
  onAcao: (cards: CardProducao[], acao: ColCfg["acao"]) => void;
  onPrioridade: (c: CardProducao) => void;
  onPular?: (c: CardProducao, setor: string) => void;
  onRecarregar?: () => void;
  onDesmembrar?: (c: CardProducao) => void;
  onRetirar?: (c: CardProducao) => void;
}) {
  const ehMaster = !!getUser()?.admin;
  const [pularSetor, setPularSetor] = useState(cfg.proxSetor || "revisao");
  const [det, setDet] = useState<Awaited<ReturnType<typeof api.detalheProducao>> | null>(null);
  const [hist, setHist] = useState<Awaited<ReturnType<typeof api.historicoProducao>> | null>(null);
  const [verHist, setVerHist] = useState(false);
  const [verPedido, setVerPedido] = useState(false); // prévia (igual ao PDF) — só da parte do card
  // Edição do cliente do card (cards desmembrados de OP consolidada — 1 cliente por OP).
  const [editCli, setEditCli] = useState<string | null>(null);
  const [salvandoCli, setSalvandoCli] = useState(false);
  async function salvarCliente() {
    if (editCli === null) return;
    setSalvandoCli(true);
    try {
      await api.definirClienteCard(card.pedido_id, card.parte, editCli.trim());
      card.cliente_nome = editCli.trim() || card.cliente_nome;
      setEditCli(null);
      onRecarregar?.();
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setSalvandoCli(false);
    }
  }
  useEffect(() => {
    api.detalheProducao(card.pedido_id, card.parte).then(setDet).catch(() => {});
    api.historicoProducao(card.pedido_id, card.parte).then(setHist).catch(() => {});
  }, [card.pedido_id, card.parte]);

  // Normaliza variações de pronta-entrega (pronta-entrega-sep, #op) para o tipo "kit".
  const baseTipo = /^pronta-entrega/.test(basePart(card.parte)) ? "pronta-entrega" : basePart(card.parte);
  const t = TIPO[baseTipo] || { label: card.parte, cls: "kit" };
  // Na Tecelagem o "tipo" vira a galga (máquina) definida pelo produto.
  const tipoLabel = cfg.setor === "tecelagem" ? "GALGA " + galgaDe(card) : t.label;
  const origem =
    card.status === "fazendo" ? `${cfg.titulo} · ${card.maquina || card.operador || "—"}` : cfg.titulo;

  let faltam = "";
  if (card.data_entrega) {
    const h = new Date();
    h.setHours(0, 0, 0, 0);
    const e = new Date(card.data_entrega + "T00:00:00");
    const d = Math.round((e.getTime() - h.getTime()) / 86400000);
    faltam = d < 0 ? `${-d} dia(s) atrasado` : d === 0 ? "entrega hoje" : `faltam ${d} dia(s)`;
  }
  const acaoAtual: Acao =
    card.status === "aguardando"
      ? "fazer"
      : card.status === "fazendo"
        ? cfg.acaoFazendo || "finalizar"
        : card.status === "defeito"
          ? "voltar"
          : "enviar";
  const btn = btnDe(acaoAtual, cfg);
  const btnLabel = rotulo(acaoAtual, card, cfg);
  const emTrabalho = card.status === "fazendo" || card.status === "pronto";
  // "Defeito" no próprio setor (Costura) ou "Voltou com defeito" devolvendo a
  // peça ao setor de origem (Revisão → Costura).
  const mostrarDefeito = cfg.defeito && emTrabalho;
  const mostrarDevolver = !!cfg.setorDefeito && emTrabalho;

  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card cardmodal" onClick={(e) => e.stopPropagation()}>
        <div className={"modal-hd " + t.cls}>
          <div className="modal-hd-top">
            <span className="modal-pills">
              <span className="modal-pill">{opCodigo(card)}</span>
              <span className="modal-pill">{tipoLabel}</span>
            </span>
            <button className="modal-x" onClick={onFechar}>
              ✕
            </button>
          </div>
          <div className="modal-hd-row">
            {editCli !== null ? (
              <span style={{ display: "flex", gap: 6, alignItems: "center", flex: 1 }}>
                <input
                  className="busca-ped"
                  style={{ minWidth: 0, flex: 1, padding: "6px 10px", color: "#0f172a" }}
                  value={editCli}
                  autoFocus
                  placeholder="Nome do cliente desta OP"
                  onChange={(e) => setEditCli(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") salvarCliente(); if (e.key === "Escape") setEditCli(null); }}
                />
                <button className="btn btn-soft" style={{ padding: "6px 10px", fontSize: 12 }} disabled={salvandoCli} onClick={salvarCliente}>{salvandoCli ? "…" : "Salvar"}</button>
                <button className="btn btn-soft" style={{ padding: "6px 10px", fontSize: 12 }} onClick={() => setEditCli(null)}>✕</button>
              </span>
            ) : (
              <span className="modal-cli">
                {card.cliente_nome}
                {card.op && (
                  <button
                    className="modal-cli-edit"
                    title="Corrigir o cliente desta OP (cards desmembrados são de clientes diferentes)"
                    onClick={() => setEditCli(/CONSOLIDADA|EXPLOS/i.test(card.cliente_nome) ? "" : card.cliente_nome)}
                    style={{ marginLeft: 8, background: "transparent", border: "none", cursor: "pointer", fontSize: 14, opacity: 0.85 }}
                  >
                    ✏️
                  </button>
                )}
              </span>
            )}
            <span className={"kstatus " + card.status}>
              {cfg.titulo} · {stLabel(card.status)}
            </span>
          </div>
        </div>

        <div className="modal-bd">
          <div className="modal-boxes">
            <div className="kbox ped" style={{ padding: "12px 14px" }}>
              <div className="kbox-l">DATA DO PEDIDO</div>
              <div className="kbox-v" style={{ fontSize: 20 }}>{brLong(card.data_pedido)}</div>
            </div>
            <div className="kbox ent" style={{ padding: "12px 14px" }}>
              <div className="kbox-l">DATA DE ENTREGA</div>
              <div className="kbox-v" style={{ fontSize: 20 }}>{brLong(card.data_entrega)}</div>
              {faltam && (
                <div style={{ fontSize: 11, color: "#b91c1c", fontWeight: 700, marginTop: 2 }}>⚠ {faltam}</div>
              )}
            </div>
          </div>

          <button className="btn btn-primary" style={{ width: "100%", margin: "2px 0 12px" }} onClick={() => setVerPedido(true)}>📄 Visualizar pedido</button>

          <div className="modal-grid">
            <Campo l="TIPO" v={tipoLabel} />
            <Campo l="QUANTIDADE" v={`${card.pecas} peças`} />
            <Campo l="RESPONSÁVEL" v={card.operador || "—"} />
            <Campo l="VENDEDOR" v={limparVendedor(det?.vendedor)} />
            {ehConsolidada(card) && <Campo l="Nº DA EXPLOSÃO" v={`Explosão ${card.codigo_pai}`} />}
            {card.codigo_pai && !card.op && <Campo l="PEDIDOS" v={card.numero_erp || "—"} />}
            <Campo l="CÓDIGO DE TERCEIRO" v={det?.codigo_terceiro || "—"} />
            <Campo l="ORIGEM" v={origem} />
          </div>

          {det?.observacao && (
            <div style={{ marginTop: 14 }}>
              <div className="campo-l">OBSERVAÇÃO</div>
              <div
                style={{
                  marginTop: 4, padding: "10px 12px", background: "#fef2f2",
                  border: "1px solid #fecaca", borderRadius: 10, color: "#b91c1c",
                  fontWeight: 600, fontSize: 14, whiteSpace: "pre-wrap",
                }}
              >
                {det.observacao}
              </div>
            </div>
          )}

          <div style={{ marginTop: 16, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div className="campo-l">LINHA DO TEMPO</div>
            <button className="btn btn-soft" style={{ padding: "6px 12px", fontSize: 12 }} onClick={() => setVerHist(true)}>
              🕓 Histórico completo
            </button>
          </div>
          <div className="tl">
            {!hist ? (
              <div className="muted" style={{ fontSize: 13 }}>Carregando…</div>
            ) : (
              hist.passagens.map((p, i) => {
                const s = SETOR_INFO[p.setor] || { nome: p.setor, ic: "•", cor: "#94a3b8" };
                return (
                  <div className="tl-row" key={i}>
                    <span className="tl-dot" style={{ background: s.cor }}>{s.ic}</span>
                    {i < hist.passagens.length - 1 && <span className="tl-line" />}
                    <div className="tl-body">
                      <div className="tl-top">
                        <strong>{s.nome}</strong>
                        {p.atual ? <span className="tl-badge agora">aqui agora</span> : <span className="tl-dur">{dur(p.duracaoMin)}</span>}
                      </div>
                      <div className="tl-meta">
                        👤 {p.operador || "—"} · entrou {brDT(p.entrouEm)}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="modal-ft">
          {ehMaster && onPular && (
            <div className="master-pular" title="Atalho de teste (só master): move o card direto para o setor escolhido, sem passar por cada etapa">
              <span className="master-tag">🧪 Master · pular p/</span>
              <select value={pularSetor} onChange={(e) => setPularSetor(e.target.value)}>
                {SETORES.map((s) => <option key={s} value={s}>{SETOR_LABEL[s]}</option>)}
              </select>
              <button className="btn btn-soft" onClick={() => { onPular(card, pularSetor); onFechar(); }}>Ir ▶</button>
            </div>
          )}
          <button className="btn" onClick={onFechar}>
            Fechar
          </button>
          {podeFuncao(getUser(), "pedido.excluir") && (
            <button
              className="btn btn-danger"
              title="Excluir o pedido inteiro e seus cards da produção (só master e quem ele autorizar)"
              onClick={async () => {
                const cod = card.codigo_pai ? `OP ${card.codigo_pai}` : card.numero_erp || card.pedido_id.slice(0, 6);
                const av = ehConsolidada(card) || card.op
                  ? "\n\n⚠️ É uma explosão: isso apaga o PEDIDO INTEIRO (todas as partes e todos os pedidos juntados)."
                  : "\n\nIsso remove o pedido e seus cards da produção.";
                if (!confirm(`Excluir ${cod} — ${card.cliente_nome || ""}?${av}\n\nNão dá para desfazer.`)) return;
                try {
                  await api.excluirPedido(card.pedido_id);
                  onFechar();
                  onRecarregar?.();
                } catch (e) {
                  alert("Não foi possível excluir: " + (e as Error).message);
                }
              }}
            >
              🗑 Excluir
            </button>
          )}
          {onDesmembrar && ehConsolidada(card) && (
            <button className="btn btn-soft" onClick={() => { onDesmembrar(card); onFechar(); }} title="Separa os pedidos de explosão em um card por pedido de origem">
              🔀 Desmembrar OP
            </button>
          )}
          {onRetirar && ehConsolidada(card) && (
            <button className="btn btn-soft" onClick={() => { onRetirar(card); onFechar(); }} title="Tira UM pedido inteiro da explosão pra seguir individual até o Corte (mantém os outros agrupados)">
              ⏏ Retirar pedido
            </button>
          )}
          {!cfg.semPrioridade && (
            <button
              className={"btn btn-prio" + (card.prioridade ? " on" : "")}
              onClick={() => onPrioridade(card)}
              title="Faz o pedido passar na frente nos próximos setores"
            >
              {card.prioridade ? "★ Na frente" : "☆ Passar na frente"}
            </button>
          )}
          {mostrarDefeito && (
            <button className="kbtn defeito" onClick={() => onAcao([card], "defeito")}>
              ⚠ Defeito
            </button>
          )}
          {mostrarDevolver && (
            <button className="kbtn defeito" onClick={() => onAcao([card], "devolverDefeito")}>
              ⚠ Voltou com defeito
            </button>
          )}
          <button className={"kbtn " + btn.cls} onClick={() => onAcao([card], acaoAtual)}>
            {btnLabel}
          </button>
        </div>
      </div>

      {verHist && hist && (
        <HistoricoModal hist={hist} titulo={opCodigo(card)} cliente={card.cliente_nome} onFechar={() => setVerHist(false)} />
      )}
      {verPedido && (
        <VisualizarPedidoModal card={card} cfg={cfg} det={det} onFechar={() => setVerPedido(false)} />
      )}
    </div>
  );
}

// Prévia do pedido igual ao PDF (Ordem de Produção), montada na tela a partir dos dados já
// carregados (det). NÃO gera nem salva PDF. Mostra só os itens da PARTE do card (P1, P2, única ou
// reposição — o det já vem filtrado pela parte).
function VisualizarPedidoModal({ card, cfg, det, onFechar }: {
  card: CardProducao;
  cfg: QuadroCfg;
  det: Awaited<ReturnType<typeof api.detalheProducao>> | null;
  onFechar: () => void;
}) {
  const parteLabel =
    basePart(card.parte) === "parte-1" ? "PARTE 1"
      : basePart(card.parte) === "parte-2" ? "PARTE 2"
        : card.parte === "pronta-entrega" ? "PRONTA ENTREGA"
          : "PARTE ÚNICA";
  const banda = card.parte === "pronta-entrega" ? "green" : ehRep(card) ? "rep" : "gold";
  const num = card.numero_erp || card.op || card.codigo_pai || card.pedido_id.slice(0, 6);
  const blocos = det?.blocos || [];
  const total = blocos.reduce((a, b) => a + (b.total || 0), 0);
  const titulo = card.parte === "pronta-entrega" ? "ITENS — PRONTA ENTREGA" : ehRep(card) ? "ITENS — REPOSIÇÃO DE ESTOQUE" : "ITENS A PRODUZIR";
  const sub = cfg.titulo + " · " + parteLabel + (ehRep(card) ? " · Reposição" : "");

  // Peças já TECIDAS: marca item a item (quadradinho) e soma. Fica salvo no pedido.
  type BlocoDet = { modelo: string; ref: string; comp: string; cor: string; total: number; sizes: { tipo: string; tamanho: string; qtd: number }[] };
  const chaveDe = (b: BlocoDet, s: { tipo: string; tamanho: string }) =>
    [b.modelo, b.ref, b.cor, b.comp, s.tipo, s.tamanho].map((x) => String(x ?? "")).join("|");
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set());
  const [salvando, setSalvando] = useState(false);
  useEffect(() => {
    api.tecidasProducao(card.pedido_id, card.parte)
      .then((r) => setMarcadas(new Set(r.itens.map((i) => i.chave))))
      .catch(() => {});
  }, [card.pedido_id, card.parte]);
  const tecidasBloco = (b: BlocoDet) => b.sizes.reduce((acc, s) => acc + (marcadas.has(chaveDe(b, s)) ? s.qtd : 0), 0);
  const tecidasTotal = blocos.reduce((acc, b) => acc + tecidasBloco(b as BlocoDet), 0);
  async function toggleTecida(b: BlocoDet, s: { tipo: string; tamanho: string; qtd: number }) {
    const chave = chaveDe(b, s);
    const marcado = !marcadas.has(chave);
    setMarcadas((prev) => { const n = new Set(prev); if (marcado) n.add(chave); else n.delete(chave); return n; });
    setSalvando(true);
    try {
      await api.marcarTecida(card.pedido_id, card.parte, { chave, qtd: s.qtd, marcado });
    } catch (e) {
      setMarcadas((prev) => { const n = new Set(prev); if (marcado) n.delete(chave); else n.add(chave); return n; });
      alert("Não foi possível salvar a marcação. " + (e as Error).message);
    } finally {
      setSalvando(false);
    }
  }
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }} style={{ zIndex: 80 }}>
      <div className="op-doc" onClick={(e) => e.stopPropagation()}>
        <button className="op-x" onClick={onFechar}>✕</button>
        <div className="op-hd">
          <div className="op-big">BIG TRICOT</div>
          <div className="op-home">HOME DECOR</div>
          <div className="op-op">Ordem de Produção</div>
          <div className="op-sub">{sub}</div>
          <div className={"op-parte " + banda}>{parteLabel}{ehRep(card) ? " · REP" : ""}</div>
        </div>
        <div className="op-body">
          <div className="op-info">
            <span className="k">CLIENTE</span><span className="v">{det?.cliente_nome || card.cliente_nome || "—"}</span>
            <span className="k">REPRESENTANTE</span><span className="v">{det?.vendedor || "—"}</span>
            <span className="k">{num.includes(",") ? "PEDIDOS" : "PEDIDO"}</span><span className="v">{num}</span>
          </div>
          <div className="op-datas"><span className="k">DATAS</span><span><b>Emissão:</b> {br(card.data_pedido)} &nbsp;&nbsp; <b>Entrega:</b> {br(card.data_entrega)}</span></div>
          {(det?.observacao || card.observacao) && (
            <div className="op-obs"><span className="k">OBSERVAÇÃO</span><span className="v">{(det?.observacao || card.observacao || "").toUpperCase()}</span></div>
          )}
          <div className="op-titulo">{titulo}</div>
          <div className="op-titulo-l" />
          {total > 0 && (
            <div className="op-tecidas">
              <span className="op-tecidas-ic">🧶</span>
              <span>Marque o quadradinho conforme vai tecendo</span>
              <span className="op-tecidas-badge">{tecidasTotal} de {total} peças tecidas</span>
            </div>
          )}
          {blocos.length === 0 && <div className="muted" style={{ padding: "14px 2px" }}>Carregando itens…</div>}
          {blocos.map((b, i) => (
            <div className="op-bloco" key={i}>
              <div className="op-barra">
                <span className="lbl">Modelo:</span><span className="val">{b.modelo}</span>
                <span className="lbl">Ref:</span><span className="val">{b.ref || "—"}</span>{b.comp && <span className="comp">· {b.comp}</span>}
                <span className="op-cor"><span className="op-dot" /><b>{b.cor || "—"}</b></span>
                <span className="op-total">Total: {b.total} {b.total === 1 ? "peça" : "peças"}{tecidasBloco(b as BlocoDet) > 0 && <span className="op-total-tec"> · {tecidasBloco(b as BlocoDet)} tecidas</span>}</span>
              </div>
              <div className="op-thead"><span>PRODUTO / TAMANHO</span><span className="q">QUANTIDADE PEDIDA</span></div>
              {b.sizes.map((s, j) => {
                const marcada = marcadas.has(chaveDe(b as BlocoDet, s));
                return (
                  <div className={"op-trow" + (marcada ? " tecida" : "")} key={j}>
                    <span className="tam">{s.tipo ? s.tipo + " " : ""}{s.tamanho}</span>
                    <span className="q">
                      <button type="button" className={"op-chk" + (marcada ? " on" : "")} disabled={salvando}
                        title={marcada ? "Tecida — clique pra desmarcar" : "Marcar como tecida"}
                        onClick={() => toggleTecida(b as BlocoDet, s)}>{marcada ? "✓" : ""}</button>
                      <span className="qb">{s.qtd} {s.qtd === 1 ? "peça" : "peças"}</span>
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
          <div className={"op-tband " + banda}>QTD {parteLabel}: {total}{total > 0 ? ` · ${tecidasTotal} tecidas` : ""}</div>
        </div>
      </div>
    </div>
  );
}

function HistoricoModal({
  hist,
  titulo,
  cliente,
  onFechar,
}: {
  hist: NonNullable<Awaited<ReturnType<typeof api.historicoProducao>>>;
  titulo: string;
  cliente: string;
  onFechar: () => void;
}) {
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-hd">
          <div className="modal-hd-top">
            <span className="modal-pills">
              <span className="modal-pill">{titulo}</span>
            </span>
            <button className="modal-x" onClick={onFechar}>✕</button>
          </div>
          <div className="modal-hd-row">
            <span className="modal-cli">Histórico do pedido</span>
            <span className="kstatus fazendo">{dur(hist.totalMin)} no total</span>
          </div>
        </div>

        <div className="modal-bd">
          <div className="muted" style={{ fontSize: 13, marginBottom: 12 }}>
            {cliente} · criado em {brDT(hist.criadoEm)}
          </div>
          <div className="tl">
            {hist.passagens.map((p, i) => {
              const s = SETOR_INFO[p.setor] || { nome: p.setor, ic: "•", cor: "#94a3b8" };
              return (
                <div className="tl-row big" key={i}>
                  <span className="tl-dot" style={{ background: s.cor }}>{s.ic}</span>
                  {i < hist.passagens.length - 1 && <span className="tl-line" />}
                  <div className="tl-body">
                    <div className="tl-top">
                      <strong>{s.nome}</strong>
                      {p.atual ? <span className="tl-badge agora">aqui agora</span> : <span className="tl-badge">{dur(p.duracaoMin)}</span>}
                    </div>
                    <div className="tl-meta">👤 Operador: <strong>{p.operador || "—"}</strong></div>
                    <div className="tl-meta">
                      Entrou {brDT(p.entrouEm)}{p.saiuEm ? ` · saiu ${brDT(p.saiuEm)}` : " · ainda neste setor"}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="modal-ft">
          <button className="btn" onClick={onFechar}>Fechar</button>
        </div>
      </div>
    </div>
  );
}

// Modal "Dar entrada no estoque" (pedido de reposição, no setor Estoque).
// Casa os itens do pedido aos produtos e permite EDITAR a quantidade (defeitos etc.).
// Itens sem produto vinculado são listados com a localização na produção.
// PCP → Liberar pedido bloqueado: confirma com a SENHA do usuário logado (o backend exige, além
// disso, a função pcp.liberar). Tira o cadeado e o pedido cai na fila da Tecelagem.
function LiberarModal({ card, onFechar, onFeito }: { card: CardProducao; onFechar: () => void; onFeito: () => void }) {
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);
  const ehAdmin = !!getUser()?.admin; // dono libera direto; usuário delegado confirma com a senha
  const num = card.numero_erp || card.op || card.codigo_pai || card.pedido_id.slice(0, 6);
  const traduzErro = (m: string) =>
    m === "senha_incorreta" ? "Senha incorreta."
    : m === "sem_permissao" ? "Você não tem permissão para liberar (fale com o administrador)."
    : m === "pedido_nao_encontrado" ? "Pedido não encontrado (atualize a tela)."
    : m === "sessao_invalida" ? "Sua sessão expirou. Entre de novo."
    : m || "Não foi possível liberar.";
  async function confirmar() {
    if (!ehAdmin && !senha) return setErro("Digite sua senha para liberar.");
    setSalvando(true);
    setErro("");
    try {
      // api.liberarPedido usa j(): em erro (401/403/404) ele LANÇA com a mensagem do backend,
      // então o tratamento fica todo no catch (o if !r.ok não era alcançado antes).
      const r = await api.liberarPedido(card.pedido_id, senha, card.parte);
      if (!r.ok) throw new Error(traduzErro(r.error || ""));
      onFeito();
    } catch (e) {
      setErro(traduzErro((e as Error).message));
      setSalvando(false);
    }
  }
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 400 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-hd unica">
          <div className="modal-hd-top">
            <span className="modal-pills"><span className="modal-pill">🔓 Liberar pedido — {num}</span></span>
            <button className="modal-x" onClick={onFechar}>✕</button>
          </div>
        </div>
        <div className="pad">
          {erro && <p className="erro">{erro}</p>}
          <p className="muted" style={{ marginTop: 0 }}>
            <strong>{card.cliente_nome || "—"}</strong> · {card.pecas} peças.<br />
            Liberar tira o cadeado 🔒 e a Tecelagem poderá iniciar.{ehAdmin ? " Confirme para liberar." : <> Confirme com a <strong>sua senha</strong>.</>}
          </p>
          {!ehAdmin && (
            <input
              type="password"
              className="input"
              placeholder="Sua senha"
              value={senha}
              autoFocus
              onChange={(e) => setSenha(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") confirmar(); }}
              style={{ width: "100%", marginBottom: 12 }}
            />
          )}
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button className="btn" onClick={onFechar} disabled={salvando}>Cancelar</button>
            <button className="btn btn-primary" onClick={confirmar} disabled={salvando}>{salvando ? "Liberando…" : "🔓 Liberar"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// Depois de gerar o romaneio no Corte: pergunta se envia p/ a Costura e para QUAL costureira
// (já vem pré-selecionada a que recebeu o romaneio). "Agora não" mantém no Corte (o romaneio já foi
// gerado e linkado ao pedido de qualquer jeito).
function EnviarCosturaModal({ card, costureira, onFechar, onEnviar }: {
  card: CardProducao; costureira: string; onFechar: () => void; onEnviar: (costureira: string) => void;
}) {
  const [pessoas, setPessoas] = useState<string[]>([]);
  const [sel, setSel] = useState(costureira || "");
  const num = card.numero_erp || card.op || card.codigo_pai || card.pedido_id.slice(0, 6);
  useEffect(() => {
    api.listarPrestadores()
      .then((l) => setPessoas(l.filter((x) => (x.servico || "") === "costura").map((x) => x.nome)))
      .catch(() => {});
  }, []);
  // Garante que a costureira do romaneio apareça na lista mesmo se o cadastro não retornar.
  const lista = sel && !pessoas.includes(sel) ? [sel, ...pessoas] : pessoas;
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 400 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-hd kit">
          <div className="modal-hd-top">
            <span className="modal-pills"><span className="modal-pill">🪡 Enviar p/ Costura — {num}</span></span>
            <button className="modal-x" onClick={onFechar}>✕</button>
          </div>
        </div>
        <div className="pad">
          <p className="muted" style={{ marginTop: 0 }}>
            ✓ Romaneio gerado. Enviar <strong>{num} · {card.cliente_nome || "—"}</strong> para a Costura?
            Escolha a costureira:
          </p>
          <select className="input" value={sel} onChange={(e) => setSel(e.target.value)} style={{ width: "100%", marginBottom: 12 }}>
            <option value="">— escolher costureira —</option>
            {lista.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button className="btn" onClick={onFechar}>Agora não</button>
            <button className="btn btn-primary" disabled={!sel} onClick={() => onEnviar(sel)}>🪡 Enviar p/ Costura</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// Cadastro do número de WhatsApp que recebe o aviso automático de entrada no estoque.
function WppEstoqueModal({ onFechar }: { onFechar: () => void }) {
  const [numeros, setNumeros] = useState<string[]>([""]);
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);
  useEffect(() => {
    api.obterEstoqueWpp()
      .then((r) => setNumeros(r.numeros && r.numeros.length ? r.numeros : [""]))
      .catch(() => {})
      .finally(() => setCarregando(false));
  }, []);
  function alterar(i: number, v: string) { setNumeros((ns) => ns.map((n, k) => (k === i ? v : n))); }
  function remover(i: number) { setNumeros((ns) => { const r = ns.filter((_, k) => k !== i); return r.length ? r : [""]; }); }
  function adicionar() { setNumeros((ns) => [...ns, ""]); }
  async function salvar() {
    setSalvando(true);
    try { await api.salvarEstoqueWpp(numeros.map((n) => n.trim()).filter(Boolean)); onFechar(); }
    catch (e) { alert((e as Error).message); setSalvando(false); }
  }
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-hd kit">
          <div className="modal-hd-top">
            <span className="modal-pills"><span className="modal-pill">📱 WhatsApp de estoque</span></span>
            <button className="modal-x" onClick={onFechar}>✕</button>
          </div>
        </div>
        <div className="pad">
          <p className="muted" style={{ marginTop: 0 }}>
            Toda vez que alguém <strong>dar entrada no estoque</strong> aqui, o sistema manda uma mensagem
            automática no WhatsApp de <strong>cada número</strong> abaixo com <strong>modelo · cor · tamanho · quantidade</strong>.
          </p>
          {carregando ? (
            <p className="muted">Carregando…</p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 10 }}>
              {numeros.map((n, i) => (
                <div key={i} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <input className="input" placeholder="Ex.: 41999998888 (com DDD)" value={n} onChange={(e) => alterar(i, e.target.value)} style={{ flex: 1 }} />
                  <button className="btn" title="Remover" onClick={() => remover(i)} style={{ padding: "6px 10px" }}>✕</button>
                </div>
              ))}
              <button className="btn" onClick={adicionar} style={{ alignSelf: "flex-start" }}>+ Adicionar número</button>
            </div>
          )}
          <p className="muted" style={{ fontSize: 12 }}>Deixe tudo em branco pra desativar o aviso. Usa o WhatsApp já conectado (Z-API) do sistema.</p>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button className="btn" onClick={onFechar} disabled={salvando}>Cancelar</button>
            <button className="btn btn-primary" onClick={salvar} disabled={salvando || carregando}>{salvando ? "Salvando…" : "Salvar"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

function EntradaEstoqueModal({ card, onFechar, onFeito }: { card: CardProducao; onFechar: () => void; onFeito: () => void }) {
  const [itens, setItens] = useState<(ItemPedidoEstoque & { usar: boolean; qtdEdit: number })[]>([]);
  const [numero, setNumero] = useState("");
  const [producao, setProducao] = useState<{ parte: string; setor: string; status: string }[]>([]);
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);

  const [cadastrando, setCadastrando] = useState(false);
  function carregar() {
    api
      .itensPedidoParaEstoque(card.pedido_id)
      .then((r) => {
        setNumero(r.pedido.numero);
        setItens(r.itens.map((it) => ({ ...it, usar: !!it.produto_id, qtdEdit: it.qtd })));
        setProducao(r.producao || []);
      })
      .catch((e) => setErro((e as Error).message));
  }
  useEffect(carregar, [card.pedido_id]); // eslint-disable-line react-hooks/exhaustive-deps

  const setIt = (i: number, patch: Partial<{ usar: boolean; qtdEdit: number }>) =>
    setItens((a) => a.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const semVinculo = itens.filter((it) => !it.produto_id);
  async function cadastrarFaltantes() {
    setCadastrando(true);
    try {
      await api.cadastrarProdutosDoPedido(card.pedido_id);
      carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCadastrando(false);
    }
  }

  async function confirmar() {
    const escolhidos = itens
      .filter((it) => it.usar && it.produto_id && it.qtdEdit > 0)
      .map((it) => ({ produto_id: it.produto_id!, qtd: it.qtdEdit }));
    if (!escolhidos.length) return setErro("Selecione ao menos um item com produto vinculado e quantidade.");
    setSalvando(true);
    setErro("");
    try {
      await api.entradaPorPedido({ pedido_id: card.pedido_id, pedido_numero: numero, itens: escolhidos });
      // Peças entraram no estoque → o card já cumpriu seu papel: remove do quadro.
      await api.concluirProducao(card.pedido_id, card.parte).catch(() => {});
      onFeito();
    } catch (e) {
      setErro((e as Error).message);
      setSalvando(false);
    }
  }

  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 680 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-hd unica">
          <div className="modal-hd-top">
            <span className="modal-pills"><span className="modal-pill">📥 Entrada no estoque — {numero}</span></span>
            <button className="modal-x" onClick={onFechar}>✕</button>
          </div>
        </div>
        <div className="pad">
          {erro && <p className="erro">{erro}</p>}
          <p className="muted" style={{ marginTop: 0 }}>
            Confira e <strong>ajuste a quantidade</strong> (ex.: peça com defeito) antes de dar entrada no estoque de produtos.
          </p>
          <table className="table">
            <thead><tr><th></th><th>Item do pedido</th><th>Produto no estoque</th><th className="num">Qtd</th></tr></thead>
            <tbody>
              {itens.map((it, i) => (
                <tr key={i} style={{ opacity: it.produto_id ? 1 : 0.55 }}>
                  <td><input type="checkbox" disabled={!it.produto_id} checked={it.usar} onChange={(e) => setIt(i, { usar: e.target.checked })} /></td>
                  <td>{it.produto}{it.ref ? ` · ${it.ref}` : ""}{it.cor ? ` · ${it.cor}` : ""}{it.tamanho ? ` · ${it.tamanho}` : ""}</td>
                  <td>{it.produto_nome ? <span className="strong">{it.produto_nome}</span> : <span className="muted">sem vínculo</span>}</td>
                  <td className="num"><input type="number" min={0} step="any" value={it.qtdEdit} disabled={!it.produto_id} onChange={(e) => setIt(i, { qtdEdit: Number(e.target.value) })} className="w-xs num" /></td>
                </tr>
              ))}
              {itens.length === 0 && <tr><td colSpan={4} className="empty pad">Sem itens.</td></tr>}
            </tbody>
          </table>
          {semVinculo.length > 0 && (
            <div style={{ marginTop: 10, padding: 10, background: "#fff7ed", border: "1px solid #fed7aa", borderRadius: 10, color: "#7c2d12" }}>
              <strong style={{ fontSize: 13 }}>⚠ {semVinculo.length} item(ns) sem produto cadastrado</strong>
              <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>
                {producao.length > 0 && (
                  <>Onde está na produção: {producao.map((p) => `${p.parte} → ${SETOR_LABEL[p.setor] || p.setor} (${p.status})`).join(" · ")}. </>
                )}
              </div>
              <button className="btn btn-soft" style={{ marginTop: 8 }} disabled={cadastrando} onClick={cadastrarFaltantes}>
                {cadastrando ? "Cadastrando…" : `＋ Cadastrar ${semVinculo.length} produto(s) automaticamente`}
              </button>
            </div>
          )}
          <div className="row-gap" style={{ justifyContent: "flex-end", marginTop: 14 }}>
            <button className="btn" onClick={onFechar}>Cancelar</button>
            <button className="btn btn-primary" disabled={salvando} onClick={confirmar}>{salvando ? "…" : "Dar entrada no estoque"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
