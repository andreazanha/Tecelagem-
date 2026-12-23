// PEDIDOS DO CATÁLOGO — aba "Catálogo" da Central de Pedidos e Produção. Mesmas ações de antes (liberar, devolver, mudar
// representante, confirmar, reenviar, cancelar), no padrão do Design System. O controle do envio automático e o "excluir
// todos" ficam em Gestão de Catálogos › Configurações (só administrador).
import { useEffect, useMemo, useState } from "react";
import ClienteNome from "../components/ClienteNome";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api, type LojaPedido, type ErpPendente, type CapCentral } from "../api";
import PedirValor from "../components/PedirValor";
import TrocarPagamento from "../components/TrocarPagamento";
import AjustarPecas from "../components/AjustarPecas";
import { JanelaPedido, JanelaProduzirExplodir, JanelaEstoqueSyntech } from "./PedidosErp";
import MudarRepresentante from "../components/MudarRepresentante";
import DevolverPedido from "../components/DevolverPedido";
import { getUser, pode } from "../auth";
import { dialog } from "../ds/dialog";
import { verPdf, nomePdf } from "../ds/pdfView";
import { JanelaPedidoCentral, type AcaoJanela } from "../components/JanelaPedidoCentral";

const brl = (v: number | null | undefined) => v == null ? "—" : "R$ " + (Number(v) || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// O banco guarda os horários em UTC ("YYYY-MM-DD HH:MM:SS"). Aqui vira horário de Brasília.
const dataHora = (em: string | null | undefined) => {
  const s = String(em || "").trim();
  if (!s) return "—";
  const iso = s.includes("T") ? s : s.replace(" ", "T");
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : iso + "Z");
  if (isNaN(d.getTime())) return s.replace("T", " ").slice(0, 16);
  return d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(",", "");
};

type Grupo = "aguardando" | "devolvido" | "producao" | "enviando" | "syntech" | "faturado" | "erro" | "cancelado";
const ROTULO: Record<Grupo, string> = { aguardando: "Aguardando aprovação", devolvido: "Com o representante", producao: "Em produção", enviando: "Enviando ao Syntech", syntech: "No Syntech", faturado: "Faturado", erro: "Erro ao enviar", cancelado: "Cancelado" };
const BADGE: Record<Grupo, string> = { aguardando: "ds-lib", devolvido: "ds-paus", producao: "ds-tec", enviando: "ds-tec", syntech: "ds-prod", faturado: "ds-prod", erro: "ds-paus", cancelado: "ds-lock" };
function grupoDe(p: LojaPedido): Grupo {
  if (p.devolvido_motivo) return "devolvido";
  if (p.erp_sync_status === "cancelado" || String(p.erp_canc || "").toUpperCase() === "S" || Number(p.erp_status) === 5) return "cancelado";
  if (p.erp_sync_status === "faturado" || Number(p.erp_status) === 30) return "faturado";
  if (p.erp_sync_status === "enviado") return "syntech";
  if (p.erp_sync_status === "erro") return "erro";
  if (p.erp_sync_status === "producao") return "producao";
  return Number(p.erp_liberado) === 1 ? "enviando" : "aguardando";
}
// Faixa lateral da linha (cores do padrão): amarela aguardando aprovação · azul aguardando início · verde produção iniciada (fundo bem suave)
// · laranja pausada · vermelha erro · cinza no Syntech/cancelado. Vem dos registros reais da produção (prod_estado), nada é adivinhado.
type Faixa = "erro" | "aguard" | "inicio" | "pausada" | "iniciada" | "cinza";
function faixaDe(p: LojaPedido): Faixa {
  const g = grupoDe(p);
  if (g === "erro") return "erro";
  if (g === "syntech" || g === "faturado" || g === "cancelado") return "cinza";
  if (g === "producao" && !p.producao_id) return p.prod_estado === "pausada" ? "pausada" : p.prod_estado === "iniciada" ? "iniciada" : "inicio";
  return "aguard";
}
const FAIXA_CLASSE: Record<Faixa, string> = { erro: " ds-late", aguard: " ds-urg", inicio: " ds-st-azul", pausada: " ds-paus", iniciada: " ds-st-verde", cinza: " ds-st-cinza" };
// Ordem da lista (o que pede ação do PCP fica no topo): erro · aguardando aprovação · aprovado, falta enviar · aguardando início · produção (pausada/iniciada) · no Syntech · faturado · cancelado.
function ordemDe(p: LojaPedido): number {
  const g = grupoDe(p);
  if (g === "erro") return 0;
  if (g === "cancelado") return 7;
  if (g === "faturado") return 6;
  if (g === "syntech") return 5;
  if (p.producao_id) return 2;
  const f = faixaDe(p);
  if (f === "inicio") return 3;
  if (f === "pausada" || f === "iniciada") return 4;
  return 1;
}
// Texto e cor do selo da situação (sem repetir o código do pedido)
function situacaoDe(p: LojaPedido): { txt: string; cls: string } {
  if (p.producao_id) return { txt: "Aprovado · falta enviar", cls: "ds-paus" };
  const f = faixaDe(p), g = grupoDe(p);
  if (g === "producao") {
    const setor = p.prod_setor ? " · " + p.prod_setor : "";
    if (f === "pausada") return { txt: "Produção pausada" + setor, cls: "ds-paus" };
    if (f === "iniciada") return { txt: "Produção iniciada" + setor, cls: "ds-tec" };
    return { txt: "Aguardando início", cls: "ds-lib" };
  }
  return { txt: ROTULO[g], cls: BADGE[g] };
}
// STATUS lido no Syntech (códigos oficiais): 1=Registrado · 5=Cancelado · 10=Aprovado · 20=Separado · 30=Faturado.
const NOMES: Record<number, string> = { 1: "Registrado", 5: "Cancelado", 10: "Aprovado", 20: "Separado", 30: "Faturado" };
function noSyntech(p: LojaPedido): string {
  if (!p.erp_numero) return p.producao_numero ? "vai na Expedição" : "—";
  const n = String(p.erp_canc || "").toUpperCase() === "S" ? 5 : Number(p.erp_status);
  return "nº " + p.erp_numero + (p.erp_status == null && n !== 5 ? "" : " · " + (NOMES[n] || "status " + n));
}
const COLS = "36px 100px 112px minmax(140px,1.5fr) minmax(96px,1fr) 48px 96px 88px minmax(150px,1.4fr) 116px 52px";
const codigoDe = (p: LojaPedido) => p.producao_numero || "ref. " + String(p.id).slice(0, 8).toUpperCase(); // sem código definitivo: mostra o identificador original, nunca inventa
// Data de entrega pedida (AAAA-MM-DD) → DD/MM/AAAA; sem data fica "—".
const dataBr = (d?: string | null) => { const m = String(d || "").match(/^([0-9]{4})-([0-9]{2})-([0-9]{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : "—"; };

export function LojaPedidos() {
  const [pedidos, setPedidos] = useState<LojaPedido[] | null>(null);
  const [marcados, setMarcados] = useState<string[]>([]); // pode marcar vários (explodir); com 1 marcado valem as ações de um pedido
  const sel = marcados.length === 1 ? marcados[0] : "";
  const setSel = (id: string) => setMarcados(id ? [id] : []);
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<"" | Grupo>("");
  const [rep, setRep] = useState("");
  const [recDe, setRecDe] = useState(""); const [recAte, setRecAte] = useState(""); const [entDe, setEntDe] = useState(""); const [entAte, setEntAte] = useState("");
  const [agindo, setAgindo] = useState(false);
  const [ver, setVer] = useState<LojaPedido | null>(null);
  const [tick, setTick] = useState(0);
  const [cap, setCap] = useState<CapCentral | null>(null);
  const [abaIni, setAbaIni] = useState<"resumo" | "lembretes">("resumo");
  const [trocaPg, setTrocaPg] = useState(false);
  const [ajustePc, setAjustePc] = useState(false);
  const [pedir, setPedir] = useState<{ titulo: string; rotulo: string; tipo: "date" | "text"; obrigatorio?: boolean; textoOk: string; perigo?: boolean; inicial?: string; ok: (v: string) => Promise<void> } | null>(null);
  const navigate = useNavigate();
  const [trocando, setTrocando] = useState<LojaPedido | null>(null);
  const [devolvendo, setDevolvendo] = useState<LojaPedido | null>(null);
  const [ponte, setPonte] = useState<{ status: string; ha_segundos: number | null } | null>(null);
  const admin = !!getUser()?.admin; // quem só confere (PCP) vê: itens, devolver, trazer de volta e aprovar
  const produz = pode(getUser(), "pedidos"); // enviar para a produção usa a mesma permissão da conferência
  const [produzir, setProduzir] = useState<ErpPendente | null>(null);
  const [explodir, setExplodir] = useState<ErpPendente[] | null>(null);
  const [estoqueWin, setEstoqueWin] = useState(false);
  const [diretos, setDiretos] = useState<ErpPendente[]>([]); // digitados direto no Syntech, esperando conferência
  const [verDiretos, setVerDiretos] = useState(false); // fechado: uma linha só, para não espremer a lista
  async function abrirProducao(idProducao: string) {
    setAgindo(true);
    try { const x = (await api.erpPendentes()).find((y) => y.id === idProducao); if (x) setProduzir(x); else { dialog.erro("Pedidos do catálogo", "Esse pedido já saiu da fila de conferência."); carregar(); } }
    catch (e) { dialog.erro("Pedidos do catálogo", (e as Error).message || "Não consegui abrir."); }
    finally { setAgindo(false); }
  }

  async function abrirExplosao() {
    setAgindo(true);
    try {
      const fila = await api.erpPendentes();
      const alvo = marcadosPed.map((x) => fila.find((y) => y.id === x.producao_id));
      if (alvo.some((y) => !y)) { dialog.erro("Pedidos do catálogo", "Algum desses pedidos já saiu da fila de conferência. A lista foi atualizada."); carregar(); return; }
      setExplodir(alvo as ErpPendente[]);
    } catch (e) { dialog.erro("Pedidos do catálogo", (e as Error).message || "Não consegui abrir."); }
    finally { setAgindo(false); }
  }

  const carregar = () => {
    if (produz) api.erpPendentes().then((x) => setDiretos(Array.isArray(x) ? x.filter((y) => y.sem_catalogo) : [])).catch(() => { /* mantém */ });
    api.lojaPedidos().then((d) => { setPedidos(d.pedidos || []); setCap(d.cap || null); setTick((x) => x + 1); }).catch(() => setPedidos((x) => x || []));
    fetch("/api/integracao/ponte-status", { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : null)).then((j) => { if (j) setPonte(j); }).catch(() => { /* mantém */ });
  };
  useEffect(() => { carregar(); const t = setInterval(carregar, 15000); return () => clearInterval(t); /* eslint-disable-next-line */ }, []);

  const todos = pedidos || [];
  const reps = useMemo(() => [...new Set(todos.map((p) => String(p.vendedor || "").trim()).filter(Boolean))].sort(), [todos]);
  const q = busca.trim().toLowerCase();
  const dia = (v: string | null | undefined) => String(v || "").slice(0, 10);
  const temFiltro = !!(busca || filtro || rep || recDe || recAte || entDe || entAte);
  const limpar = () => { setBusca(""); setFiltro(""); setRep(""); setRecDe(""); setRecAte(""); setEntDe(""); setEntAte(""); setMarcados([]); };
  const linhas = todos.filter((p) => (!filtro || grupoDe(p) === filtro) && (!rep || p.vendedor === rep)
    && (!recDe || dia(p.created_at || p.data_pedido) >= recDe) && (!recAte || dia(p.created_at || p.data_pedido) <= recAte)
    && (!entDe || dia(p.data_entrega) >= entDe) && (!entAte || (!!dia(p.data_entrega) && dia(p.data_entrega) <= entAte))
    && (!q || [p.cliente_nome, p.cliente_fantasia, p.cliente_razao, p.cliente_cod, p.cliente_cnpj, p.erp_numero, p.producao_numero, String(p.id).slice(0, 8), p.vendedor].some((v) => String(v || "").toLowerCase().includes(q))))
    // Pendentes no topo; quando a produção começa o pedido desce sozinho. Dentro de cada grupo, mais novo primeiro.
    .sort((a, b) => ordemDe(a) - ordemDe(b) || String(b.created_at || "").localeCompare(String(a.created_at || "")));
  const p = ver ? (todos.find((x) => x.id === ver.id) || ver) : null; // o pedido aberto na janela (sempre a versão mais nova da lista)
  // Link de outras telas (ex.: Central do Cliente): /pedidos-erp?abrir=ID abre a janela deste pedido, uma vez só.
  const [spAbrir] = useSearchParams();
  const abrirId = spAbrir.get("abrir") || "";
  const [abriuLink, setAbriuLink] = useState("");
  useEffect(() => {
    if (!abrirId || abriuLink === abrirId) return;
    setAbriuLink(abrirId);
    api.lojaPedidoDetalhe(abrirId).then((r) => { if (r?.pedido) setVer(r.pedido); }).catch(() => {});
  }, [abrirId, abriuLink]);
  const marcadosPed = linhas.filter((x) => marcados.includes(x.id));
  const podeExplodir = produz && marcadosPed.length >= 2 && marcadosPed.every((x) => x.producao_id);
  // Por que o Explodir está desligado (aparece ao passar o mouse e no rodapé).
  const motivoExplodir = podeExplodir ? "" : !produz ? "Você não tem permissão para explodir pedidos."
    : marcadosPed.length === 0 ? "Selecione pelo menos dois pedidos aptos para explodir."
    : marcadosPed.length === 1 ? (marcadosPed[0].producao_id ? "Com um só pedido não há o que juntar: abra o pedido e use “Enviar para produção”. Para explodir, marque mais um pedido apto." : `Esse pedido não está apto (${situacaoDe(marcadosPed[0]).txt}). Só entram pedidos “Aprovado · falta enviar”.`)
    : `Fora da explosão: ${marcadosPed.filter((x) => !x.producao_id).map((x) => `${codigoDe(x)} (${situacaoDe(x).txt})`).join(", ")}. Só entram pedidos “Aprovado · falta enviar”.`;
  const conta = (g: Grupo) => todos.filter((x) => grupoDe(x) === g).length;

  const abrirItens = (x: LojaPedido, aba: "resumo" | "lembretes" = "resumo") => { setAbaIni(aba); setVer(x); }; // abre a janela do pedido (só consulta) em qualquer situação
  async function agir(fn: () => Promise<unknown>) {
    setAgindo(true);
    try { await fn(); carregar(); } catch (e) { dialog.erro("Pedidos do catálogo", (e as Error).message || "Não consegui concluir."); }
    finally { setAgindo(false); }
  }
  // Reabre o PDF do pedido (a qualquer momento) para imprimir ou salvar: ficha de produção ou cópia do cliente.
  const abrirPdf = async (x: LojaPedido, tipo: "producao" | "cliente" | "pronta") => {
    try { verPdf(tipo === "producao" ? await api.pdfProducao(x.id) : tipo === "pronta" ? await api.pdfProntaEntrega(x.id) : await api.pdfCliente(x.id), nomePdf(tipo, x.producao_numero || x.erp_numero || x.id.slice(0, 8), x.cliente_nome)); }
    catch (e) { dialog.erro(tipo === "producao" ? "Ficha de produção" : tipo === "pronta" ? "Romaneio de separação" : "Cópia do cliente", (e as Error).message || "Não consegui gerar o PDF."); }
  };
  const confirmar = async (titulo: string, texto: string, okLabel: string, fn: () => Promise<unknown>, perigo = false) => { if (await dialog.confirmar({ titulo, texto, okLabel, perigo })) await agir(fn); };

  const g = p ? grupoDe(p) : null;
  // aprovar manda para a produção: pedido esperando, ou já registrado no Syntech mas ainda sem produção
  const podeAprovar = !!p && !p.teste && !Number(p.reposicao) && !p.producao_numero && !p.devolvido_motivo && (g === "aguardando" || g === "erro" || (g === "syntech" && p.erp_sync_status === "enviado" && !(Number(p.erp_status) >= 10)));
  const podeDevolver = !!p && !p.devolvido_motivo && !!String(p.vendedor || "").trim() && !p.erp_numero && (p.erp_sync_status === "erro" || (p.erp_sync_status === "pendente" && Number(p.erp_liberado) !== 1));
  const stSyn = p && p.erp_status != null ? Number(p.erp_status) : null;
  const vivoNoSyntech = !!p && ((stSyn != null && stSyn >= 10) || p.erp_sync_status === "faturado");

  const sync = p?.erp_sync_status || "";
  const semPerm = "Você não tem permissão para esta ação.";
  // Ação principal quando não há o que aprovar/enviar: só ABRE a aba certa da janela (não muda nada no pedido).
  const acompanhar: AcaoJanela = { id: "apr", grupo: "main", ativo: true, onClick: () => {}, ...(
    g === "cancelado" ? { label: "Consultar histórico", aba: "historico" as const }
    : g === "faturado" ? { label: "Consultar nota fiscal", aba: "documentos" as const }
    : g === "syntech" ? { label: "Consultar integração", aba: (cap?.financeiro ? "financeiro" : "historico") as "financeiro" | "historico" }
    : g === "producao" && /xpedi/i.test(String(p?.prod_setor || "")) ? { label: "Acompanhar expedição", aba: "producao" as const }
    : g === "producao" ? { label: "Acompanhar produção", aba: "producao" as const }
    : { label: "Consultar histórico", aba: "historico" as const }) };
  const acoes: AcaoJanela[] = !p ? [] : [
    { id: "pdfp", label: "PDF produção", grupo: "doc", ativo: !cap || cap.imprimir, motivo: semPerm, onClick: () => abrirPdf(p, "producao") },
    { id: "pdfpe", label: "Romaneio de separação", grupo: "doc", ativo: !cap || cap.imprimir, motivo: semPerm, onClick: () => abrirPdf(p, "pronta") },
    { id: "pdfc", label: "PDF cliente", grupo: "doc", ativo: !cap || cap.imprimir, motivo: semPerm, onClick: () => abrirPdf(p, "cliente") },
    { id: "etq", label: "Imprimir etiquetas", grupo: "doc", ativo: !!p.producao_numero && !!(produz || admin), motivo: p.producao_numero ? semPerm : "As etiquetas aparecem depois que o pedido vai para a produção.", onClick: () => navigate("/impressao-etiquetas?pedido=" + encodeURIComponent(String(p.producao_numero || ""))) },
    p.devolvido_motivo
      ? { id: "dev", label: "Trazer de volta", grupo: "op", ativo: !!cap?.aprovar && !agindo, motivo: semPerm, onClick: () => confirmar("Trazer o pedido de volta?", `Ele volta como estava e ${p.vendedor || "o representante"} não ajusta mais.`, "Trazer de volta", () => api.lojaDesfazerDevolucao(p.id)) }
      : { id: "dev", label: "Devolver ao representante", grupo: "op", ativo: !!cap?.aprovar && podeDevolver && !agindo, motivo: cap?.aprovar ? "Só dá para devolver pedido com representante que ainda não foi ao Syntech." : semPerm, onClick: () => setDevolvendo(p) },
    { id: "rep", label: "Mudar representante", grupo: "op", ativo: !!cap?.alterar_rep && ["pendente", "erro", "producao", "enviado", "faturado"].includes(sync), motivo: cap?.alterar_rep ? "Nessa situação não dá para mudar o representante." : semPerm, onClick: () => setTrocando(p) },
    { id: "prev", label: "Alterar previsão de entrega", grupo: "op", ativo: !!cap?.previsao && sync !== "cancelado" && sync !== "faturado", motivo: cap?.previsao ? "Nessa situação a previsão não pode ser alterada." : semPerm,
      onClick: () => setPedir({ titulo: "Alterar previsão de entrega", rotulo: "Nova data de entrega", tipo: "date", obrigatorio: true, textoOk: "Salvar data", inicial: String(p.data_entrega || "").slice(0, 10), ok: async (v) => { await api.lojaPrevisao(p.id, v); carregar(); } }) },
    { id: "cond", label: "Informar condição de pagamento", grupo: "op", ativo: !!cap?.aprovar && !String(p.loja_forma_desc || "").trim() && sync !== "cancelado" && sync !== "faturado", motivo: cap?.aprovar ? "O pedido já tem a condição de pagamento." : semPerm,
      onClick: () => setPedir({ titulo: "Condição de pagamento", rotulo: "Ex.: 30-60-90, à vista, boleto 28 dias", tipo: "text", obrigatorio: true, textoOk: "Salvar", inicial: "", ok: async (v) => { await api.lojaCondicao(p.id, v); carregar(); } }) },
    // Troca da forma de pagamento: só ANTES de ir ao Syntech, e só com a senha de uso único que o gestor gera.
    { id: "senhapg", label: "Gerar senha para trocar pagamento", grupo: "op", ativo: !!cap?.autorizar && !p.erp_numero && !["enviado", "faturado", "cancelado"].includes(sync), motivo: cap?.autorizar ? "Depois que o pedido vai ao Syntech, a troca é feita lá pela Big." : semPerm,
      onClick: async () => { try { const r = await api.lojaSenhaTroca(p.id); dialog.avisar("Senha de uso único: " + r.codigo, "Passe esta senha para quem vai trocar a forma de pagamento. Ela vale para UMA troca neste pedido e deixa de valer assim que for usada. Anote agora: ela não aparece de novo."); } catch (e) { dialog.erro("Senha de autorização", (e as Error).message || "Não consegui gerar a senha."); } } },
    { id: "senhapc", label: "Gerar senha para incluir/tirar peças", grupo: "op", ativo: !!cap?.autorizar && !p.erp_numero && !["enviado", "faturado", "cancelado"].includes(sync), motivo: cap?.autorizar ? "Depois que o pedido vai ao Syntech, o ajuste é feito lá pela Big." : semPerm,
      onClick: async () => { try { const r = await api.lojaSenhaTroca(p.id, "ajustar_pecas"); dialog.avisar("Senha de uso único: " + r.codigo, "Passe esta senha para quem vai incluir ou tirar peças. Ela vale para UM ajuste neste pedido e deixa de valer assim que for usada. Anote agora: ela não aparece de novo."); } catch (e) { dialog.erro("Senha de autorização", (e as Error).message || "Não consegui gerar a senha."); } } },
    { id: "ajpc", label: "Incluir ou tirar peças (com senha)", grupo: "op", ativo: (!!cap?.aprovar || !!cap?.autorizar) && !p.erp_numero && !["enviado", "faturado", "cancelado"].includes(sync), motivo: "Depois que o pedido vai ao Syntech, o ajuste é feito lá pela Big.",
      onClick: () => setAjustePc(true) },
    { id: "pgto", label: "Trocar forma de pagamento (com senha)", grupo: "op", ativo: (!!cap?.aprovar || !!cap?.autorizar) && !p.erp_numero && !["enviado", "faturado", "cancelado"].includes(sync), motivo: "Depois que o pedido vai ao Syntech, a troca é feita lá pela Big.",
      onClick: () => setTrocaPg(true) },
    { id: "reenv", label: "Reenviar ao Syntech", grupo: "op", ativo: !!cap?.reenviar && ((sync === "erro" && !p.producao_numero) || sync === "enviado") && !agindo, motivo: cap?.reenviar ? "Só aparece para pedido com erro de envio ou já enviado." : semPerm,
      onClick: () => sync === "erro" ? agir(() => api.lojaReenviar(p.id)) : confirmar("Reenviar ao Syntech?", "Use só se você conferiu que o pedido NÃO está no Syntech. Ele entra de novo com outro número; se já estiver lá, vai duplicar.", "Reenviar", () => api.lojaReenviar(p.id, true), true) },
    ...(admin && p.producao_numero && sync === "erro" ? [{ id: "agora", label: "Tentar enviar de novo", grupo: "op" as const, ativo: !agindo, onClick: () => agir(() => api.lojaLiberar(p.id)) }] : []),
    { id: "canc", label: "Cancelar pedido", grupo: "op", perigo: true, ativo: !!cap?.cancelar && !vivoNoSyntech && sync !== "cancelado" && !agindo, motivo: !cap?.cancelar ? semPerm : sync === "cancelado" ? "O pedido já está cancelado." : "Pedido já no Syntech/produção: cancele por lá ou fale com o administrador.",
      onClick: () => setPedir({ titulo: "Cancelar este pedido?", rotulo: "Motivo do cancelamento (o pedido continua visível como cancelado e a reserva de estoque é solta; o Syntech não é alterado)", tipo: "text", obrigatorio: true, textoOk: "Cancelar pedido", perigo: true, ok: async (v) => { await api.lojaExcluir(p.id, v); carregar(); } }) },
    Number(p.reposicao) === 1
      ? { id: "apr", label: "Liberar envio", grupo: "main", ativo: g === "aguardando" && !agindo && !!cap?.aprovar, motivo: semPerm, onClick: () => confirmar("Liberar a baixa de estoque?", "Vai ao Syntech sem título.", "Liberar envio", () => api.lojaLiberar(p.id)) }
      : p.producao_id && produz
      ? { id: "apr", label: "Enviar para produção", grupo: "main", ativo: !agindo, onClick: () => abrirProducao(p.producao_id!) }
      : !podeAprovar ? acompanhar : { id: "apr", label: "Aprovar para produção", grupo: "main", ativo: podeAprovar && !agindo && !!cap?.aprovar, motivo: cap?.aprovar ? "Esse pedido não está numa situação que possa ser aprovada." : semPerm, onClick: () => confirmar("Aprovar e mandar para a produção?", `${p.cliente_nome} · ${p.pecas} peças · ${brl(p.valor_total)}. Fica aqui como “Aprovado · falta enviar” até você enviar para a produção (1 pedido) ou explodir (vários). ${p.erp_numero ? "Já está no Syntech (nº " + p.erp_numero + ") e não será enviado de novo." : "Vai ao Syntech só quando todas as peças forem bipadas na Expedição."}`, "Aprovar", async () => { const r = await api.lojaAprovarProducao(p.id); dialog.sucesso("Pedido aprovado", `Número ${r.numero}. ${produz ? "Agora clique em “Enviar para produção” (ou marque vários e use Explodir)." : "Falta enviar para a produção (precisa da permissão de pedidos)."}`); }) },
  ];

  return (
    <div className="ds-fx">
      <div className="ds-kpis" style={{ gridTemplateColumns: "repeat(7,1fr)" }}>
        {(["aguardando", "devolvido", "producao", "syntech", "faturado", "cancelado", "erro"] as Grupo[]).map((k) => (
          <button key={k} type="button" className={"ds-kpi" + (filtro === k ? " ds-on" : "")} onClick={() => { setFiltro(filtro === k ? "" : k); setMarcados([]); }}>
            <span style={{ display: "flex", flexDirection: "column", gap: 5 }}><span className="ds-kl">{ROTULO[k]}</span><span className="ds-kn" style={{ color: k === "erro" && conta(k) ? "var(--ds-red)" : "var(--ds-ink)" }}>{pedidos ? conta(k) : "…"}</span></span>
          </button>
        ))}
      </div>

      {ponte && ponte.status !== "ativa" && (
        <div className="ds-syncbar"><span className="ds-sdot" style={{ background: ponte.status === "atrasada" ? "var(--ds-orange)" : "var(--ds-red)" }} />
          <span><b>{ponte.status === "atrasada" ? "A ponte está atrasada" : "A ponte está parada: nenhum pedido está indo para o Syntech"}</b>
            <span className="ds-sk">{ponte.ha_segundos != null ? ` · último contato há ${Math.round(ponte.ha_segundos / 60)} min` : ""}</span></span></div>
      )}

      <div className="ds-toolbar">
        <div className="ds-field ds-grow" style={{ minWidth: 150 }}><label>Pesquisar</label>
          <div className="ds-search"><svg width={16} height={16} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Código, nº Syntech, cliente, CNPJ ou representante" /></div>
        </div>
        <div className="ds-field" style={{ width: 130 }}><label>Situação</label>
          <select value={filtro} onChange={(e) => setFiltro(e.target.value as "" | Grupo)}><option value="">Todas</option>{(Object.keys(ROTULO) as Grupo[]).map((k) => <option key={k} value={k}>{ROTULO[k]}</option>)}</select>
        </div>
        <div className="ds-field" style={{ width: 120 }}><label>Representante</label>
          <select value={rep} onChange={(e) => setRep(e.target.value)}><option value="">Todos</option>{reps.map((r) => <option key={r} value={r}>{r}</option>)}</select>
        </div>
        <div className="ds-field" style={{ width: 104 }}><label>Recebido de</label><input type="date" value={recDe} onChange={(e) => setRecDe(e.target.value)} /></div>
        <div className="ds-field" style={{ width: 104 }}><label>até</label><input type="date" value={recAte} onChange={(e) => setRecAte(e.target.value)} /></div>
        <div className="ds-field" style={{ width: 104 }}><label>Entrega de</label><input type="date" value={entDe} onChange={(e) => setEntDe(e.target.value)} /></div>
        <div className="ds-field" style={{ width: 104 }}><label>até</label><input type="date" value={entAte} onChange={(e) => setEntAte(e.target.value)} /></div>
        {temFiltro && <button className="ds-btn ds-sec" onClick={limpar}>Limpar filtros</button>}
        <span className="ds-sp" />
        {(produz || admin) && <button className="ds-btn ds-sec" onClick={() => setEstoqueWin(true)}>Estoque Syntech</button>}
        <button className="ds-btn ds-sec" onClick={carregar}>Atualizar</button>
      </div>

      {diretos.length > 0 && (
        <div className="ds-table" style={{ flex: "0 0 auto", marginBottom: 8, maxHeight: 200, overflow: "auto" }}>
          <div className="ds-colh ds-dt-row ds-h" style={{ gridTemplateColumns: "120px minmax(200px,1fr) 90px 110px 130px" }}>
            <span>Syntech nº</span><span>Digitado direto no Syntech · aguardando conferência ({diretos.length})</span><span className="ds-r">{verDiretos ? "Peças" : ""}</span><span>{verDiretos ? "Entrega" : ""}</span>
            <span><button type="button" className="ds-btn ds-sm ds-sec" onClick={() => setVerDiretos((v) => !v)}>{verDiretos ? "Recolher" : "Mostrar"}</button></span>
          </div>
          {verDiretos && diretos.map((x, i) => (
            <div key={x.id} className={"ds-row ds-dt-row ds-b ds-urg" + (i % 2 ? " ds-alt" : "")} style={{ gridTemplateColumns: "120px minmax(200px,1fr) 90px 110px 130px" }}>
              <span className="ds-num">{x.numero_erp}</span>
              <span className="ds-dt-cli"><span className="ds-cn"><ClienteNome c={x} /></span><span className="ds-cs">{x.representante || "sem representante"}</span></span>
              <span className="ds-r ds-num">{x.pecas}</span>
              <span className="ds-num">{x.data_entrega ? x.data_entrega.slice(0, 10).split("-").reverse().join("/") : "—"}</span>
              <span><button type="button" className="ds-btn ds-sm ds-pri" onClick={() => setProduzir(x)}>Conferir</button></span>
            </div>
          ))}
        </div>
      )}

      <div className="ds-table ds-fx-tab">
        <div className="ds-fx-scroll">
          <div style={{ minWidth: 1060 }}>
            <div className="ds-colh ds-dt-row ds-h" style={{ gridTemplateColumns: COLS }}>
              <span /><span>Código</span><span>Recebido</span><span>Cliente</span><span>Representante</span><span className="ds-r">Peças</span><span className="ds-r">Total</span><span>Entrega</span><span>Situação</span><span>Syntech</span><span className="ds-c">Lemb.</span>
            </div>
            {!pedidos ? <div className="ds-muted" style={{ padding: 18 }}>Carregando…</div> : !linhas.length ? <div className="ds-muted" style={{ padding: "22px 16px" }}>{todos.length ? "Nenhum pedido com esses filtros." : "Nenhum pedido do catálogo."}</div> : linhas.map((x, i) => {
              const gx = grupoDe(x), on = marcados.includes(x.id);
              const nota = x.devolvido_motivo ? "Ajustar: " + x.devolvido_motivo : x.erp_sync_status === "erro" ? x.erp_sync_erro || "" : x.ajuste_motivo ? `Ajustado pelo representante (antes: ${x.ajuste_pecas_antes ?? 0} peças, ${brl(x.ajuste_total_antes)})` : "";
              return (
                <div key={x.id} data-id={x.id} className={"ds-row ds-dt-row ds-b" + (i % 2 ? " ds-alt" : "") + (on ? " ds-sel" : "") + FAIXA_CLASSE[faixaDe(x)]}
                  style={{ gridTemplateColumns: COLS, cursor: "pointer" }} onClick={() => setMarcados((m) => (m.includes(x.id) ? m.filter((y) => y !== x.id) : [...m, x.id]))} onDoubleClick={() => abrirItens(x)}>
                  <span className="ds-c"><button type="button" className={"ds-chk" + (on ? " ds-on" : "")} title="Selecionar" style={{ width: 20, height: 20 }} /></span>
                  <span><button type="button" className={"ds-cod" + (x.producao_numero ? "" : " ds-semcod")} title="Abrir o pedido" onClick={(e) => { e.stopPropagation(); abrirItens(x); }}>{codigoDe(x)}</button></span>
                  <span className="ds-num">{dataHora(x.created_at || x.data_pedido)}</span>
                  <span className="ds-dt-cli"><span className="ds-cn">{x.teste ? "[TESTE] " : ""}<ClienteNome c={x} /></span><span className="ds-cs">{x.cliente_cnpj || "sem CNPJ"}</span></span>
                  <span>{x.vendedor || "Cliente direto"}</span>
                  <span className="ds-r ds-num" style={{ fontWeight: 700 }}>{x.pecas ?? "—"}</span>
                  <span className="ds-r ds-num">{brl(x.valor_total)}</span>
                  <span className="ds-num">{dataBr(x.data_entrega)}</span>
                  <span className="ds-dt-cli"><span className={"ds-badge " + situacaoDe(x).cls}>{situacaoDe(x).txt}</span>{nota ? <span className="ds-cs" title={nota} style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "100%" }}>{nota}</span> : null}</span>
                  <span className="ds-num">{noSyntech(x)}</span>
                  <span className="ds-c">{Number(x.lemb_pend) > 0 ? <button type="button" className="ds-lemb" style={{ color: Number(x.lemb_atras) > 0 ? "var(--ds-red)" : undefined }} title={Number(x.lemb_atras) > 0 ? "Lembretes atrasados" : "Lembretes pendentes"} onClick={(e) => { e.stopPropagation(); abrirItens(x, "lembretes"); }}><svg width={15} height={15} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>{x.lemb_pend}</button> : null}</span>
                </div>
              );
            })}
          </div>
        </div>
        <div className="ds-actbar">
          <span className="ds-ai">{marcadosPed.length ? <><b>{marcadosPed.length} {marcadosPed.length === 1 ? "pedido selecionado" : "pedidos selecionados"}</b> · <span className="ds-num">{marcadosPed.reduce((t, x) => t + (Number(x.pecas) || 0), 0)} peças</span> · <span className="ds-num">{cap && !cap.valores ? "—" : brl(marcadosPed.reduce((t, x) => t + (Number(x.valor_total) || 0), 0))}</span></> : "Nenhum pedido selecionado"}</span>
          <span className="ds-sp" />
          {motivoExplodir && marcadosPed.length ? <span className="ds-muted" style={{ fontSize: 12, marginRight: 6 }}>{motivoExplodir}</span> : null}
          <button className="ds-btn ds-sec" disabled={!marcadosPed.length} onClick={() => setMarcados([])}>Limpar seleção</button>
          <button className="ds-btn ds-azul" disabled={marcadosPed.length !== 1} title={marcadosPed.length === 1 ? "" : "Selecione exatamente um pedido para abrir"} onClick={() => marcadosPed[0] && abrirItens(marcadosPed[0])}><svg width={15} height={15} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" /></svg>Abrir pedido</button>
          <button className="ds-btn ds-pri" disabled={!podeExplodir || agindo} title={motivoExplodir || (podeExplodir ? "" : "Selecione pelo menos dois pedidos aptos para explodir")} onClick={abrirExplosao}>Explodir pedidos</button>
        </div>
      </div>

      {p ? <JanelaPedidoCentral key={p.id} pedido={p} codigo={codigoDe(p)} rotulo={situacaoDe(p).txt} syntech={noSyntech(p)} tick={tick} acoes={acoes} abaInicial={abaIni} onPdf={(t) => abrirPdf(p, t)} onFechar={() => setVer(null)} /> : null}
      {ajustePc && p ? <AjustarPecas pedidoId={p.id} onOk={(msg) => { setAjustePc(false); carregar(); dialog.sucesso("Peças do pedido", msg); }} onFechar={() => setAjustePc(false)} /> : null}
      {trocaPg && p ? <TrocarPagamento pedidoId={p.id} atual={String(p.loja_forma_desc || "")} onOk={() => { setTrocaPg(false); carregar(); dialog.sucesso("Forma de pagamento", "Forma de pagamento trocada. A senha foi usada e não vale mais."); }} onFechar={() => setTrocaPg(false)} /> : null}
      {pedir ? <PedirValor {...pedir} onOk={async (v) => { try { await pedir.ok(v); setPedir(null); } catch (e) { dialog.erro(pedir.titulo, (e as Error).message || "Não consegui concluir."); } }} onFechar={() => setPedir(null)} /> : null}
      {produzir ? <JanelaPedido p={produzir} onFechar={() => { setProduzir(null); carregar(); }} onConcluido={(msg) => { setProduzir(null); carregar(); if (msg) dialog.sucesso("Produção", msg); }} toast={(m) => dialog.avisar("Produção", m)} /> : null}
      {explodir ? <JanelaProduzirExplodir pedidos={explodir} onFechar={() => { setExplodir(null); setMarcados([]); carregar(); }} onMudou={(_ids, msg) => { carregar(); if (msg) dialog.sucesso("Explosão", msg); }} /> : null}
      {estoqueWin ? <JanelaEstoqueSyntech onFechar={() => setEstoqueWin(false)} /> : null}
      {devolvendo ? <DevolverPedido pedido={devolvendo} onFechar={() => setDevolvendo(null)} onFeito={() => { setDevolvendo(null); carregar(); }} /> : null}
      {trocando ? <MudarRepresentante pedido={trocando} onFechar={() => setTrocando(null)} onFeito={() => { setTrocando(null); carregar(); }} /> : null}
    </div>
  );
}
