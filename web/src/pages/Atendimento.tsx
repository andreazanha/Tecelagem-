import { Fragment, useDeferredValue, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { casaBuscaTexto } from "../../../src/busca-texto";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { api, type AtendMensagem, type AtendBoard, type AtendConversa, type AtendConversaDetalhe, type ZapiConfig, type Representante, type FunilCardDetalhe, type AtendColuna, type RespostaPronta } from "../api";
import { getUser, pode, podeFuncao, type Usuario } from "../auth";
import { abrirCatalogoInterno } from "../components/abrirCatalogoInterno";
import { dialog } from "../ds/dialog";
import ClienteNome, { casaCliente, textoCliente } from "../components/ClienteNome";

// Etapas do funil (venda) mostradas dentro da conversa.
const ETAPAS_FUNIL: { id: string; label: string }[] = [
  { id: "novo-lead", label: "Novo lead" }, { id: "primeiro-contato", label: "Primeiro contato" },
  { id: "negociacao", label: "Negociação" }, { id: "aguardando-retorno", label: "Aguardando retorno" },
  { id: "pos-venda", label: "Pós-venda" }, { id: "ativo", label: "Cliente ativo" },
  { id: "inativo", label: "Inativo" }, { id: "perdido", label: "Perdido" },
];
const etapaLabel = (e?: string | null) => ETAPAS_FUNIL.find((x) => x.id === e)?.label || e || "";

// Gestor do atendimento: admin ou quem tem a permissão de gestor. Só ele vê config/relatórios.
function ehGestorAtend() { const u = getUser(); return !!u && (u.admin || pode(u, "atendimento-gestor")); }

// Renderiza o texto da mensagem como no WhatsApp: URLs viram links clicáveis e
// *texto* vira negrito. As quebras de linha já são preservadas pelo CSS (pre-wrap).
function formatarMsg(texto: string | null | undefined) {
  return String(texto ?? "").split(/(https?:\/\/[^\s]+)/g).map((p, i) => {
    if (/^https?:\/\//.test(p)) {
      return <a key={i} href={p} target="_blank" rel="noreferrer" style={{ color: "#2563eb", wordBreak: "break-all" }}>{p}</a>;
    }
    return p.split(/(\*[^*\n]+\*)/g).map((s, j) =>
      /^\*[^*\n]+\*$/.test(s) ? <b key={i + "-" + j}>{s.slice(1, -1)}</b> : <span key={i + "-" + j}>{s}</span>
    );
  });
}

// Separa a fala do cliente da NOTA INTERNA da visão ("[O cliente enviou uma foto...]").
const MSG_PLACEHOLDER = /^(📷 \(foto\)|🎤 \(áudio\))$/;
function extrairIaNota(texto: string | null | undefined): { visivel: string; iaNota: string } {
  const t = String(texto ?? "");
  const m = t.match(/\[O cliente enviou uma foto[^\]]*?O que aparece nela:\s*([\s\S]*?)\]\s*$/i);
  if (!m) return { visivel: t, iaNota: "" };
  return { visivel: t.slice(0, m.index).trim(), iaNota: (m[1] || "").trim() };
}
// Corpo da mensagem já com a legenda visível + a nota da IA como notinha discreta.
function corpoMsg(texto: string | null | undefined) {
  const { visivel, iaNota } = extrairIaNota(texto);
  const vis = MSG_PLACEHOLDER.test(visivel.trim()) ? "" : visivel;
  return <>{vis && <span>{formatarMsg(vis)}</span>}{iaNota && <div className="at-ianota">🔎 IA viu: {iaNota}</div>}</>;
}

function iniciais(s?: string | null) {
  return (s || "?").replace(/\D/g, "").slice(-2) || (s || "?").split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
}
function telBonito(t: string) {
  const d = (t || "").replace(/\D/g, "");
  const n = d.startsWith("55") && d.length >= 12 ? d.slice(2) : d;
  if (n.length === 11) return `(${n.slice(0, 2)}) ${n.slice(2, 7)}-${n.slice(7)}`;   // celular (9 dígitos)
  if (n.length === 10) return `(${n.slice(0, 2)}) ${n.slice(2, 6)}-${n.slice(6)}`;    // fixo/antigo (8 dígitos)
  return t;
}
// Núcleo do telefone (DDD + últimos 8 dígitos) — mesma pessoa mesmo com/sem o 9º dígito ou o 55.
// Usado pra NÃO repetir o contato na lista da campanha.
function nucleoTel(t: string): string {
  let d = (t || "").replace(/\D/g, "");
  if (d.startsWith("55") && d.length >= 12) d = d.slice(2);
  return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : d;
}
function hora(iso?: string | null) {
  if (!iso) return "";
  // criado_em vem em UTC ("YYYY-MM-DD HH:MM:SS"); mostra no horário de Brasília.
  const m = iso.match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (m) {
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
    return d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
  }
  const mm = iso.match(/(\d{2}):(\d{2})/);
  return mm ? `${mm[1]}:${mm[2]}` : "";
}
// Emojis mais usados no atendimento (estilo WhatsApp) — pro seletor do campo de mensagem.
const EMOJIS = "😀 😁 😂 🤣 😊 😇 🙂 😉 😍 🥰 😘 😗 😋 😎 🤩 🥳 🤗 🤔 🤝 👍 👎 👌 ✌️ 🙏 👏 🙌 💪 👋 🫶 ❤️ 🧡 💛 💚 💙 💜 🖤 💔 💯 🔥 ✨ ⭐ 🎉 🎊 🎁 💐 🌹 😅 😌 😏 😴 😅 😢 😭 😔 😟 😕 🙃 😬 😳 🥺 😱 😤 😡 🤦 🤷 💰 🛒 📦 🚚 ✅ ❌ ⚠️ 📌 📎 📷 🎤 ⏰ 📢 🤑 🥂".split(" ");
// Data + hora pro card (fechado): "hoje 09:08", "ontem 17:26" ou "10/08 14:22". Horário de Brasília.
function horaData(iso?: string | null) {
  if (!iso) return "";
  const m = iso.match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return hora(iso);
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
  const hhmm = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
  // Dia (em Brasília) do card e de hoje, pra decidir "hoje/ontem/data".
  const diaBr = (x: Date) => x.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }); // YYYY-MM-DD
  const hojeStr = diaBr(new Date()), cardStr = diaBr(d);
  const ontem = new Date(Date.now() - 864e5);
  if (cardStr === hojeStr) return `hoje ${hhmm}`;
  if (cardStr === diaBr(ontem)) return `ontem ${hhmm}`;
  const dm = d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "America/Sao_Paulo" });
  return `${dm} ${hhmm}`;
}
// Dia (Brasília) de um timestamp UTC — "DD/MM/AAAA". Usado pra separar mensagens por dia na conversa.
function diaBrasilia(iso?: string | null): string {
  if (!iso) return "";
  const m = iso.match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return "";
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
  return d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}
// Rótulo do separador de dia: "Hoje", "Ontem" ou a data.
function rotuloDia(iso?: string | null): string {
  const dia = diaBrasilia(iso);
  if (!dia) return "";
  const hojeD = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  const ontemD = new Date(Date.now() - 864e5).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  if (dia === hojeD) return "Hoje";
  if (dia === ontemD) return "Ontem";
  return dia;
}
const SETOR_EMOJI: Record<string, string> = { vendas: "🛒", financeiro: "💰", "pos-venda": "📦", outros: "💬" };
// Cor fixa por nome (pra o avatar do vendedor ficar sempre com a mesma cor).
function corDoNome(nome: string): string {
  const cores = ["#6366f1", "#0ea5e9", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899", "#14b8a6", "#f97316"];
  let h = 0; for (let i = 0; i < nome.length; i++) h = (h * 31 + nome.charCodeAt(i)) >>> 0;
  return cores[h % cores.length];
}
// Fonte/origem do contato (mostra no card só quando NÃO é WhatsApp direto — pra destacar de onde veio).
const FONTE_LABEL: Record<string, string> = { campanha: "📣 Campanha", catalogo: "📖 Catálogo", reativacao: "🔁 Reativação", manual: "✍️ Manual", instagram: "📸 Instagram", formulario: "📝 Formulário" };
// RELAÇÃO DE COMPRA (jornada) — marcada à mão. É SEPARADA do perfil (lojista/consumidor): um lojista
// pode ainda não ter comprado (Lead). Vira selo no card + seletor no painel da conversa.
const STATUS_CLIENTE: Record<string, { label: string; bg: string; cor: string }> = {
  "lead": { label: "👀 Lead (não comprou)", bg: "#f5f3ff", cor: "#6d28d9" },
  "primeira-compra": { label: "🆕 1ª compra", bg: "#dbeafe", cor: "#1e40af" },
  "recorrente": { label: "🔁 Recorrente", bg: "#dcfce7", cor: "#15803d" },
  "fiel": { label: "⭐ Fiel", bg: "#fef9c3", cor: "#854d0e" },
  "inativo": { label: "💤 Inativo (sumiu)", bg: "#f1f5f9", cor: "#475569" },
};
const STATUS_CLIENTE_ORDEM = ["lead", "primeira-compra", "recorrente", "fiel", "inativo"];

// Ícones estilo Lucide (traço fino, tamanho padronizado) pros botões do topo do Atendimento,
// pra não depender de emoji. Padrão: 18px, traço 2, cantos arredondados.
function IcoAt({ n, size = 18 }: { n: string; size?: number }) {
  const P: Record<string, JSX.Element> = {
    som: (<><path d="M11 5 6 9H2v6h4l5 4V5z" /><path d="M15.54 8.46a5 5 0 0 1 0 7.07" /><path d="M19.07 4.93a10 10 0 0 1 0 14.14" /></>),
    mudo: (<><path d="M11 5 6 9H2v6h4l5 4V5z" /><path d="m22 9-6 6" /><path d="m16 9 6 6" /></>),
    nova: (<><path d="M12 5v14" /><path d="M5 12h14" /></>),
    grupos: (<><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>),
    equipe: (<><rect x="2" y="7" width="20" height="14" rx="2" /><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" /></>),
    campanha: (<><path d="m3 11 18-5v12L3 14v-3z" /><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6" /></>),
    mais: (<><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" /><circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none" /><circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none" /></>),
    seta_e: (<path d="m15 18-6-6 6-6" />),
    seta_d: (<path d="m9 18 6-6-6-6" />),
    tel: (<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.9.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" />),
    lixeira: (<><path d="M3 6h18" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /><path d="M10 11v6" /><path d="M14 11v6" /></>),
    lampada: (<><path d="M9 18h6" /><path d="M10 22h4" /><path d="M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5.76.76 1.23 1.52 1.41 2.5" /></>),
    robo: (<><rect x="3" y="11" width="18" height="10" rx="2" /><circle cx="12" cy="5" r="2" /><path d="M12 7v4" /><path d="M8 16h.01" /><path d="M16 16h.01" /></>),
    relogio: (<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>),
    sino: (<><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></>),
    engrenagem: (<><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" /><circle cx="12" cy="12" r="3" /></>),
    busca: (<><circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" /></>),
    baixo: (<path d="m6 9 6 6 6-6" />),
    fechar: (<><path d="M18 6 6 18" /><path d="m6 6 12 12" /></>),
    ok: (<path d="M20 6 9 17l-5-5" />),
    loja: (<><path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7" /><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" /><path d="M2 7h20" /><path d="M10 22v-5h4v5" /></>),
    mover: (<><path d="M8 3 4 7l4 4" /><path d="M4 7h16" /><path d="m16 21 4-4-4-4" /><path d="M20 17H4" /></>),
    olho: (<><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" /><circle cx="12" cy="12" r="3" /></>),
    olho_off: (<><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" /><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" /><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" /><path d="m2 2 20 20" /></>),
    mic: (<><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z" /><path d="M19 10v2a7 7 0 0 1-14 0v-2" /><path d="M12 19v3" /></>),
    imagem: (<><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="m21 15-5-5L5 21" /></>),
    arquivo: (<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /></>),
    prancheta: (<><rect x="8" y="2" width="8" height="4" rx="1" /><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /><path d="M12 11h4" /><path d="M12 16h4" /><path d="M8 11h.01" /><path d="M8 16h.01" /></>),
    msg: (<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />),
    juntar: (<><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></>),
    elo: (<><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></>),
    etapa: (<><path d="M12 2 2 7l10 5 10-5-10-5z" /><path d="m2 17 10 5 10-5" /><path d="m2 12 10 5 10-5" /></>),
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" style={{ flex: "0 0 auto", display: "block" }} aria-hidden="true">
      {P[n]}
    </svg>
  );
}

// Nome da etapa sem o emoji decorativo que vem no cadastro das colunas ("🤖 IA atende" → "IA atende").
const semEmoji = (t: string) => String(t || "").replace(/^[\p{Extended_Pictographic}\uFE0F\u200D\s]+/u, "").trim() || String(t || "");

// ── Página do robô de atendimento ────────────────────────────────────────────────
// CELULAR: a conversa acompanha a área realmente visível (barras do navegador e teclado), para o cabeçalho e o campo
// de mensagem ficarem sempre na tela. No computador não faz nada.
const CELULAR = "(max-width: 759.98px)";
function useTelaDoCelular() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    let cheia = vv.height;
    const ajustar = () => {
      const el = ref.current; if (!el) return;
      if (!window.matchMedia(CELULAR).matches) { el.style.removeProperty("--at-vvh"); el.style.removeProperty("--at-vvt"); el.classList.remove("teclado"); return; }
      const msgs = el.querySelector<HTMLElement>(".at-msgs");
      const noFim = !!msgs && msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 80;
      cheia = Math.max(cheia, vv.height);
      el.style.setProperty("--at-vvh", Math.round(vv.height) + "px");
      el.style.setProperty("--at-vvt", Math.round(vv.offsetTop) + "px");
      el.classList.toggle("teclado", cheia - vv.height > 150);
      if (msgs && noFim) requestAnimationFrame(() => { msgs.scrollTop = msgs.scrollHeight; });
    };
    ajustar();
    vv.addEventListener("resize", ajustar); vv.addEventListener("scroll", ajustar); window.addEventListener("resize", ajustar);
    return () => { vv.removeEventListener("resize", ajustar); vv.removeEventListener("scroll", ajustar); window.removeEventListener("resize", ajustar); };
  }, []);
  return ref;
}

export function Atendimento({ crmTab, onCrmTab }: { crmTab?: "inbox" | "funil"; onCrmTab?: (t: "inbox" | "funil") => void } = {}) {
  const [board, setBoard] = useState<AtendBoard | null>(null);
  const [abrir, setAbrir] = useState<string | null>(null);
  const [sim, setSim] = useState(false);
  const [cfgOpen, setCfgOpen] = useState(false);
  const [novaConv, setNovaConv] = useState(false);
  const [equipeOpen, setEquipeOpen] = useState(false);
  const [campanhaOpen, setCampanhaOpen] = useState(false);
  const [gruposOpen, setGruposOpen] = useState(false);
  const [gruposColOpen, setGruposColOpen] = useState(false);  // menu "Grupos" (conversas de grupo)
  const [reservasOpen, setReservasOpen] = useState(false);
  const [conectado, setConectado] = useState<boolean | null>(null);
  const [filtroAtend, setFiltroAtend] = useState<string>("todos"); // gestor: filtra por vendedor
  const [operadores, setOperadores] = useState<string[]>([]); // usuários reais do setor (alimentam o seletor de atendentes)
  useEffect(() => { if (!ehGestorAtend()) return; api.listarOperadores("atendimento", true).then((l) => setOperadores(l.map((x) => x.nome).filter(Boolean))).catch(() => { /* sem lista: usa quem tem conversa */ }); }, []);
  const [busca, setBusca] = useState<string>(""); // busca de conversa no quadro (nome/loja/telefone/cidade)
  const [buscaServ, setBuscaServ] = useState<{ id: string; telefone: string; nome: string | null; contato_nome: string | null; cidade: string | null; uf: string | null; coluna: string; ultima_msg: string | null }[] | null>(null);
  const [buscandoServ, setBuscandoServ] = useState(false);
  // O campo responde na hora; o filtro do quadro (pesado) roda com o valor "adiado" e nunca trava a digitação.
  const buscaD = useDeferredValue(busca);
  const buscaServQ = useRef("");
  async function buscarNoServidor(qq?: string) {
    const q = (qq ?? busca).trim();
    if (q.length < 2) return;
    buscaServQ.current = q;
    setBuscandoServ(true);
    try { const r = await api.atendBuscarTudo(q); if (buscaServQ.current === q) setBuscaServ(r.resultados); } catch { if (buscaServQ.current === q) setBuscaServ([]); } finally { if (buscaServQ.current === q) setBuscandoServ(false); }
  }
  // Busca INTELIGENTE: depois de uma pausa de 0,4s digitando (3+ letras/números) procura sozinha em TODAS as conversas
  // (inclusive as que não estão no quadro), sem precisar clicar em "buscar em todas as conversas".
  useEffect(() => {
    const q = busca.trim();
    if (q.length < 3) { buscaServQ.current = ""; setBuscaServ(null); return; }
    const t = setTimeout(() => { buscarNoServidor(q); }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busca]);
  // (Chat interno da equipe REMOVIDO — a "Comunicação interna" não existe mais.)

  // ── Arrastar card entre colunas (pointer + listeners no window = confiável) ──
  const [arrastando, setArrastando] = useState<string | null>(null);
  const [sobre, setSobre] = useState<string | null>(null);
  const dragRef = useRef<{ id: string; startX: number; startY: number; active: boolean; moved: boolean; movedAny: boolean; touch: boolean; timer: number | null; move?: (e: PointerEvent) => void; up?: (e: PointerEvent) => void; cancel?: (e: PointerEvent) => void } | null>(null);
  const arrastou = useRef(false);
  const [gerColunas, setGerColunas] = useState(false);
  // Kanban paginado: 4 colunas por página no notebook/desktop; no celular mantém a rolagem lateral.
  const [pag, setPag] = useState(0);
  const [wide, setWide] = useState(() => (typeof window !== "undefined" ? window.matchMedia("(min-width: 760px)").matches : true));
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 760px)");
    const on = () => setWide(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  // No celular (uma coluna por tela), destaca a aba (chip) da coluna que está em tela.
  const [colVisivel, setColVisivel] = useState("");
  const aoRolarBoard = () => {
    const b = boardRef.current; if (!b) return;
    let best = "", bestD = Infinity;
    for (const id in colRefs.current) {
      const el = colRefs.current[id]; if (!el) continue;
      const dist = Math.abs(el.offsetLeft - b.scrollLeft);
      if (dist < bestD) { bestD = dist; best = id; }
    }
    if (best) setColVisivel((v) => (v === best ? v : best));
  };
  // Menu "Mais ações" (ações secundárias): abre ao clicar, fecha ao clicar fora ou escolher uma ação.
  const [maisOpen, setMaisOpen] = useState(false);
  const [maisRect, setMaisRect] = useState<{ top: number; right: number } | null>(null);
  const maisRef = useRef<HTMLDivElement | null>(null);
  const maisBtnRef = useRef<HTMLButtonElement | null>(null);
  const maisPopRef = useRef<HTMLDivElement | null>(null);
  // Mede o botão e abre o menu num portal (a barra de ações tem overflow, que cortava o menu).
  function abrirMais() {
    const el = maisBtnRef.current;
    if (el) { const r = el.getBoundingClientRect(); setMaisRect({ top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) }); }
    setMaisOpen((v) => !v);
  }
  useEffect(() => {
    if (!maisOpen) return;
    const fora = (e: MouseEvent) => { const t = e.target as Node; if (maisRef.current?.contains(t) || maisPopRef.current?.contains(t)) return; setMaisOpen(false); };
    const fechar = () => setMaisOpen(false);
    document.addEventListener("mousedown", fora);
    window.addEventListener("scroll", fechar, true);
    window.addEventListener("resize", fechar);
    return () => { document.removeEventListener("mousedown", fora); window.removeEventListener("scroll", fechar, true); window.removeEventListener("resize", fechar); };
  }, [maisOpen]);
  function colunaEmPonto(x: number, y: number): string | null {
    for (const el of document.elementsFromPoint(x, y)) { const d = (el as HTMLElement).dataset?.coluna; if (d) return d; }
    return null;
  }
  function finalizarDrag() {
    const d = dragRef.current;
    if (d) {
      if (d.timer) clearTimeout(d.timer);
      if (d.move) window.removeEventListener("pointermove", d.move);
      if (d.up) window.removeEventListener("pointerup", d.up);
      if (d.cancel) window.removeEventListener("pointercancel", d.cancel);
    }
    dragRef.current = null;
    setArrastando(null); setSobre(null);
  }
  function dragDownC(e: RPointerEvent, id: string) {
    if (e.button && e.button !== 0) return;
    const move = (ev: PointerEvent) => {
      const d = dragRef.current; if (!d) return;
      const dx = Math.abs(ev.clientX - d.startX), dy = Math.abs(ev.clientY - d.startY);
      if (dx > 8 || dy > 8) d.movedAny = true;   // deslizou o dedo — NÃO é um toque parado (é rolagem/arraste)
      if (!d.active) {
        if (d.touch) { if (dx > 10 || dy > 10) finalizarDrag(); }              // moveu antes de segurar = rolagem
        else if (dx > 4 || dy > 4) { d.active = true; setArrastando(d.id); }    // mouse: arrasta assim que sai do lugar
        return;
      }
      if (dx > 8 || dy > 8) d.moved = true;   // só conta como ARRASTE se o card saiu do lugar
      ev.preventDefault();
      setSobre(colunaEmPonto(ev.clientX, ev.clientY));
    };
    const up = (ev: PointerEvent) => {
      const d = dragRef.current; if (!d) return;
      const arrastouDeVerdade = d.active && d.moved;
      // Toque abre a conversa SÓ se o dedo ficou PARADO (não deslizou). Assim, rolar o quadro
      // pro lado não abre conversa. E não depende do onClick sintético (que falha no toque).
      const foiToqueParado = d.touch && !arrastouDeVerdade && !d.movedAny;
      const alvo = arrastouDeVerdade ? colunaEmPonto(ev.clientX, ev.clientY) : null;
      finalizarDrag();
      if (arrastouDeVerdade) { arrastou.current = true; if (alvo) soltarConversa(alvo, id); }
      else if (foiToqueParado) { arrastou.current = false; setAbrir(id); }
    };
    // ROLAGEM: quando o navegador assume a rolagem, dispara pointercancel — aqui só encerra,
    // NUNCA abre a conversa (era isso que abria conversa ao tentar rolar o quadro no tablet).
    const cancel = () => { finalizarDrag(); };
    const d = { id, startX: e.clientX, startY: e.clientY, active: false, moved: false, movedAny: false, touch: e.pointerType === "touch", timer: null as number | null, move, up, cancel };
    dragRef.current = d;
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    // Long-press p/ iniciar arraste no toque: 450ms (um toque normal é mais curto, então abre).
    if (d.touch) d.timer = window.setTimeout(() => { if (dragRef.current === d) { d.active = true; setArrastando(d.id); } }, 450);
  }
  async function soltarConversa(coluna: string, id: string) {
    const c = board?.conversas.find((x) => x.id === id);
    if (!c || c.coluna === coluna) return;
    movePend.current.set(id, coluna); movePendSince.current.set(id, Date.now()); // segura o card no lugar até confirmar
    setBoard((b) => (b ? { ...b, conversas: b.conversas.map((x) => (x.id === id ? { ...x, coluna, coluna_manual: coluna } : x)) } : b));
    try { await api.atendMoverColuna(id, coluna); }
    catch { movePend.current.delete(id); movePendSince.current.delete(id); dialog.alerta("Não consegui mover o card agora. Verifique a conexão e tente de novo."); }
    recarregar();
  }
  // Card "aguardando": cliente escreveu depois da nossa última resposta (ou nunca respondemos)
  // E o atendimento não foi encerrado depois disso. Encerrar para de piscar sem mandar nada.
  // Pisca verde SÓ enquanto o cliente está esperando: a última mensagem é DELE (entrada mais
  // recente que a nossa saída) e a conversa não foi encerrada depois. Se a última mensagem for
  // NOSSA (já respondemos), para de piscar.
  const aguardando = (c: AtendConversa) => !!c.ultima_in_em && (c.ultima_in_em || "") > (c.ultima_out_em || "") && (c.ultima_in_em || "") > (c.encerrado_em || "");
  // Card em "IA atende" com cliente ativo (a IA está atendendo o lead novo): TAMBÉM pisca — pra o
  // time VER toda conversa que a IA atende e poder entrar (o lead não fica "preso" com a IA sem
  // vocês saberem). Não pisca autorresposta de campanha (é robô de loja). Silenciar tira o piscar.
  const emIaAtiva = (c: AtendConversa) => c.coluna === "ia-atende" && c.origem !== "campanha" && !!c.ultima_in_em && (c.ultima_in_em || "") > (c.encerrado_em || "");
  // GRUPO nunca pisca (mensagem o tempo todo): detecta pelo estado/origem — não só pela coluna, porque
  // um grupo com msg nova o sistema joga pra "Aguardando humano" e aí voltava a piscar. Assim o grupo
  // importante continua RECEBENDO (não é silenciar), só não fica piscando.
  const ehGrupoCard = (c: AtendConversa) => c.estado === "grupo" || c.origem === "grupo" || c.coluna === "grupos";
  // A coluna "Campanhas" também nunca pisca: é autorresposta de loja (robô), não gente esperando.
  // (Quando um card de campanha vira atendimento de verdade, sai pra "Aguardando humano" e aí sim pisca.)
  // AGUARDANDO HUMANO: pisca SEMPRE enquanto está nessa fila — mesmo que a ÚLTIMA mensagem tenha sido
  // da IA (a saudação/transferência da triagem). Antes, essa saída da IA fazia o card parar de piscar
  // sem ninguém ter atendido. Só para quando um humano RESPONDE (o card sai pra "Em atendimento"),
  // quando você silencia (🔕) ou encerra. Assim nenhum lead transferido fica esquecido sem piscar.
  const emEsperaHumano = (c: AtendConversa) => c.coluna === "aguardando-humano";
  const pulsaVerde = (c: AtendConversa) => !c.silenciado && !ehGrupoCard(c) && c.coluna !== "campanha" && (aguardando(c) || emIaAtiva(c) || emEsperaHumano(c));

  // Busca do quadro: um card "bate" com a busca por nome/loja/cidade/UF/representante ou pelo telefone
  // (a partir de 3 dígitos). Vazio = mostra todos.
  const casaBusca = (c: AtendConversa) => casaBuscaTexto(buscaD,
    [c.contato_nome, c.nome, c.cidade, c.uf, c.representante, c.setor],
    [c.telefone]);

  // Agrupa as conversas por coluna UMA vez por render (já filtrado por busca/vendedor e ordenado),
  // em vez de refazer 3 filtros × cada coluna × 2 laços a cada atualização (4s) — pesava no tablet.
  const gruposPorColuna = useMemo(() => {
    const m = new Map<string, AtendConversa[]>();
    if (!board) return m;
    const passaFiltro = (c: AtendConversa) => casaBusca(c) && (filtroAtend === "todos" ? true : filtroAtend === "__robo" ? !c.responsavel : c.responsavel === filtroAtend);
    for (const c of board.conversas) {
      if (!passaFiltro(c)) continue;
      const arr = m.get(c.coluna); if (arr) arr.push(c); else m.set(c.coluna, [c]);
    }
    // Ordena como o WhatsApp: a conversa com a MENSAGEM mais recente (recebida OU enviada) fica no
    // TOPO. Chegou mensagem nova do cliente → sobe; você respondeu → continua no topo (não "some");
    // outra conversa mais nova entra por cima e as demais descem; se o cliente escreve de novo, sobe
    // de novo. Simples e previsível — antes a ordem misturava "aguardando" e confundia.
    const ultimaAtividade = (c: AtendConversa) => {
      const inn = c.ultima_in_em || "", out = c.ultima_out_em || "";
      return (inn > out ? inn : out) || c.atualizado_em || "";
    };
    for (const arr of m.values()) arr.sort((a, b) => ultimaAtividade(b).localeCompare(ultimaAtividade(a)));
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board, buscaD, filtroAtend]);
  // Quantas conversas do quadro batem com a busca (calculado UMA vez por busca/atualização, não a cada letra digitada).
  const totalBusca = useMemo(() => (board && buscaD.trim() ? board.conversas.filter((c) => casaBusca(c)).length : 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [board, buscaD]);

  // A coluna "Grupos" sai do quadro e vira um MENU (botão "Grupos" ao lado de "Nova conversa").
  const ehColGrupos = (col: { id: string; label: string }) => col.id === "grupos" || /grupo/i.test(col.label || "");
  const colGrupos = (board?.colunas || []).find(ehColGrupos);
  const cardsGrupos = colGrupos ? (gruposPorColuna.get(colGrupos.id) || []) : [];

  // Fotos de perfil dos cards (busca só os primeiros e guarda em cache pra não pesar).
  const fotoCache = useRef<Record<string, string | null>>({});
  const colRefs = useRef<Record<string, HTMLDivElement | null>>({}); // p/ pular pra coluna no mobile
  const boardRef = useRef<HTMLDivElement | null>(null); // quadro: ajusta a altura p/ caber na tela (barra de rolagem sempre visível)
  useEffect(() => {
    const ajustar = () => {
      const el = boardRef.current; if (!el) return;
      const top = el.getBoundingClientRect().top;
      el.style.height = Math.max(280, window.innerHeight - top - 14) + "px";
    };
    ajustar();
    const t = setTimeout(ajustar, 120); // reajusta após render/imagens
    window.addEventListener("resize", ajustar);
    return () => { clearTimeout(t); window.removeEventListener("resize", ajustar); };
  }, [board]);
  const [, setFotosV] = useState(0);
  // Busca as fotos de perfil de TODOS os contatos — numa fila persistente (uma por vez, com uma
  // folga pra não sobrecarregar a Z-API). Cada foto é buscada só UMA vez e fica em cache; a fila
  // NÃO é cancelada a cada refresh do quadro, então as fotos não "somem" mais no meio do caminho.
  const filaFoto = useRef<string[]>([]);
  const buscandoFotos = useRef(false);
  useEffect(() => {
    if (!board) return;
    const naFila = new Set(filaFoto.current);
    for (const c of board.conversas) {
      // Foto já veio em cache do servidor → mostra NA HORA (não some no reload).
      if (c.foto_url && !(c.id in fotoCache.current)) fotoCache.current[c.id] = c.foto_url;
      if (!(c.id in fotoCache.current) && !naFila.has(c.id)) { filaFoto.current.push(c.id); naFila.add(c.id); }
    }
    if (buscandoFotos.current || !filaFoto.current.length) return;
    buscandoFotos.current = true;
    (async () => {
      while (filaFoto.current.length) {
        const cid = filaFoto.current.shift()!;
        if (cid in fotoCache.current) continue;
        try { const r = await api.atendFotoPerfil(cid); fotoCache.current[cid] = r.link || null; if (r.link) setFotosV((v) => v + 1); }
        catch { fotoCache.current[cid] = null; }
        await new Promise((res) => setTimeout(res, 120));
      }
      buscandoFotos.current = false;
    })();
  }, [board]);

  const [alerta, setAlerta] = useState<AtendConversa | null>(null); // banner de backup na tela
  const [toastMsg, setToastMsg] = useState<AtendConversa | null>(null); // aviso de mensagem nova
  const toastTimer = useRef<number | null>(null);
  const alertadosRef = useRef<Set<string>>(new Set());
  const primeiraRef = useRef(true);
  const audioRef = useRef<AudioContext | null>(null);
  // Som ao chegar mensagem nova do cliente (não só quando pede humano).
  const ultimoInRef = useRef<string>("");
  const primeiraInRef = useRef(true);
  const [mudo, setMudo] = useState(() => localStorage.getItem("atend-mudo") === "1");
  const mudoRef = useRef(mudo);
  useEffect(() => { mudoRef.current = mudo; }, [mudo]);

  // Agendamentos "Chamar IA" recém-feitos: guarda o valor esperado (id → ms | null) até o
  // servidor refletir. Assim um refresh que chegou ANTES do POST persistir não desfaz o
  // movimento do card pra coluna de follow-up (a corrida que fazia o card "voltar").
  const agendaPend = useRef<Map<string, number | null>>(new Map());
  const agendaPendSince = useRef<Map<string, number>>(new Map()); // p/ o TTL: nunca prender o card pra sempre
  const movePend = useRef<Map<string, string>>(new Map());        // id → coluna alvo (arrasto otimista)
  const movePendSince = useRef<Map<string, number>>(new Map());
  const PEND_TTL_MS = 15000; // se o servidor não confirmar em 15s, desiste do otimista (evita card preso)
  const recarregandoRef = useRef(false); // evita EMPILHAR polls quando a rede está lenta (tablet travava)
  function recarregar() {
    // Se o poll anterior ainda não voltou (rede lenta do tablet), NÃO dispara outro por cima —
    // era isso que empilhava requisições e travava o aparelho. Espera o atual terminar.
    if (recarregandoRef.current) return;
    recarregandoRef.current = true;
    const u = getUser();
    api.atendBoard(u?.nome, ehGestorAtend()).then((bd) => {
      const agora = Date.now();
      const pend = agendaPend.current, pendSince = agendaPendSince.current;
      const mv = movePend.current, mvSince = movePendSince.current;
      if (pend.size || mv.size) {
        bd = { ...bd, conversas: bd.conversas.map((c) => {
          let cc = c;
          // "Chamar IA" agendado (otimista): mantém o card em follow-up até o servidor confirmar.
          if (pend.has(cc.id)) {
            const want = pend.get(cc.id) ?? null;
            const has = cc.agendado_ia ?? null;
            const igual = want ? (!!has && Math.abs(Number(has) - want) < 1000) : !has;
            const expirou = agora - (pendSince.get(cc.id) ?? agora) > PEND_TTL_MS; // TTL: nunca prende pra sempre
            if (igual || expirou) { pend.delete(cc.id); pendSince.delete(cc.id); }
            else cc = { ...cc, agendado_ia: want, coluna: want ? "contato-followup" : cc.coluna };
          }
          // Arrasto de coluna (otimista): mantém o card na coluna alvo até o servidor refletir —
          // era o poll chegando ANTES do POST persistir que fazia o card "voltar e pular".
          if (mv.has(cc.id)) {
            const alvo = mv.get(cc.id)!;
            const expirou = agora - (mvSince.get(cc.id) ?? agora) > PEND_TTL_MS;
            if (cc.coluna === alvo || expirou) { mv.delete(cc.id); mvSince.delete(cc.id); }
            else cc = { ...cc, coluna: alvo, coluna_manual: alvo };
          }
          return cc;
        }) };
      }
      setBoard(bd);
    }).catch(() => {}).finally(() => { recarregandoRef.current = false; });
  }
  // Marca/desmarca o lembrete de um card (deixa pulsando pra não esquecer de falar com o lead).
  async function toggleLembrete(id: string) {
    setBoard((b) => (b ? { ...b, conversas: b.conversas.map((c) => (c.id === id ? { ...c, lembrete: c.lembrete ? 0 : 1 } : c)) } : b));
    try { await api.atendLembrete(id); } catch { recarregar(); }
  }
  // "Chamar IA": agenda (ou cancela) a saudação automática pro dia/horário escolhido.
  // Ao agendar, já MOVE o card pra coluna "⏰ Contato follow-up" na hora (sem esperar o refresh).
  async function agendarIa(id: string, quando: number | null, mensagem?: string) {
    agendaPend.current.set(id, quando); agendaPendSince.current.set(id, Date.now());
    setBoard((b) => (b ? { ...b, conversas: b.conversas.map((c) => (c.id === id ? { ...c, agendado_ia: quando, agendado_msg: mensagem ?? null, coluna: quando ? "contato-followup" : c.coluna } : c)) } : b));
    try { await api.atendAgendarIa(id, quando, mensagem); } catch { agendaPend.current.delete(id); agendaPendSince.current.delete(id); }
    recarregar();
  }
  async function reativarIaCard(id: string, nome: string) {
    if (!(await dialog.confirmarTexto(`Ligar a Big (IA) na conversa com ${nome || "este contato"}?\n\nA Big vai mandar uma saudação e voltar a responder essa pessoa automaticamente (triagem + catálogo de varejo).`))) return;
    try { await api.atendReativarIa([id]); recarregar(); } catch { dialog.alerta("Não consegui ligar a IA agora. Tente de novo."); }
  }
  // Botão "Fim" do card: ENCERRA o atendimento (move pra "Atendimento finalizado") em
  // QUALQUER coluna, inclusive "IA atende". Atualiza NA HORA e confirma por trás.
  // (Pra só parar de piscar sem encerrar, use a lâmpada 💡.)
  async function fimCard(c: AtendConversa) {
    setBoard((b) => (b ? { ...b, conversas: b.conversas.map((x) => (x.id === c.id ? { ...x, coluna: "finalizado", encerrado_em: new Date().toISOString().slice(0, 19).replace("T", " ") } : x)) } : b));
    api.atendEncerrar(c.id).catch(() => recarregar());
  }
  // Lâmpada 💡: liga/desliga o piscar do card (silenciar) — atualiza NA HORA, chamada por trás.
  async function silenciarCard(id: string) {
    setBoard((b) => (b ? { ...b, conversas: b.conversas.map((x) => (x.id === id ? { ...x, silenciado: x.silenciado ? 0 : 1 } : x)) } : b));
    api.atendSilenciar(id).catch(() => recarregar());
  }
  // 🗑 Remover um grupo do sistema — pra quando a Big SAIU do grupo no celular.
  // Tira o card e apaga as mensagens guardadas aqui (não mexe no WhatsApp).
  async function removerGrupo(c: AtendConversa) {
    const nome = c.nome || c.contato_nome || telBonito(c.telefone);
    if (!(await dialog.confirmarTexto(`Remover o grupo "${nome}" do sistema?\n\nUse quando você saiu do grupo no WhatsApp. O card some daqui e as mensagens guardadas são apagadas — isso NÃO sai nem mexe no grupo no seu celular.`))) return;
    setBoard((b) => (b ? { ...b, conversas: b.conversas.filter((x) => x.id !== c.id) } : b));
    try { await api.atendExcluirConversa(c.id); recarregar(); }
    catch { dialog.alerta("Não consegui remover o grupo agora. Tente de novo."); recarregar(); }
  }
  async function reativarIaColuna(label: string, ids: string[]) {
    if (!ids.length) return;
    if (!(await dialog.confirmarTexto(`Reativar a IA em ${ids.length} lead(s) da coluna "${label}"?\n\nA Big vai mandar uma saudação pra cada um e recomeçar o atendimento (triagem + catálogo de varejo). Use com leads PARADOS — não com quem já está sendo atendido por uma pessoa.`))) return;
    try { const r = await api.atendReativarIa(ids); dialog.alerta(`✅ IA reativada em ${r.reativados} lead(s). A Big já mandou a saudação e vai cuidar das respostas.`); recarregar(); }
    catch { dialog.alerta("Não consegui reativar a IA agora. Tente de novo."); }
  }
  async function juntarDuplicados() {
    if (!(await dialog.confirmarTexto("Juntar os cards duplicados do mesmo contato (número com/sem o 9º dígito)?\n\nO histórico é preservado no card mais antigo e os repetidos são removidos."))) return;
    try { const r = await api.atendJuntarDuplicados(); dialog.alerta(r.mesclados ? `✓ ${r.mesclados} contato(s) juntados, ${r.removidos} card(s) duplicado(s) removido(s).` : "Nenhum duplicado encontrado. 👍"); recarregar(); }
    catch { dialog.alerta("Não consegui juntar os duplicados agora. Tente de novo."); }
  }
  const [cruzando, setCruzando] = useState(false);
  async function cruzarBase() {
    setCruzando(true);
    try {
      const r = await api.atendCruzarBase();
      const p: string[] = [];
      if (r.ligados) p.push(`${r.ligados} ligado(s) à base de clientes (nome/CNPJ/cidade)`);
      if (r.nomes) p.push(`${r.nomes} nome(s) puxado(s) da agenda do WhatsApp`);
      dialog.alerta(p.length ? "✓ " + p.join("\n✓ ") : "Nada novo pra preencher — já está tudo cruzado. 👍");
      recarregar();
    }
    catch { dialog.alerta("Não consegui cruzar com a base agora. Tente de novo."); }
    finally { setCruzando(false); }
  }
  function checarConexao() { api.atendConfig().then((c) => setConectado(c.zapi_ativo && !!c.zapi_instance_configurado && !!c.zapi_token_configurado)).catch(() => setConectado(false)); }
  useEffect(() => {
    recarregar(); checarConexao();
    const t = setInterval(recarregar, 4000);
    // O navegador CONGELA o timer quando a aba fica em segundo plano — por isso "às vezes" a
    // mensagem só aparecia depois. Ao voltar pra aba (ou focar a janela), atualiza NA HORA.
    const aoVoltar = () => { if (!document.hidden) { recarregar(); checarConexao(); try { audioRef.current?.resume?.(); } catch { /* ok */ } } };
    document.addEventListener("visibilitychange", aoVoltar);
    window.addEventListener("focus", aoVoltar);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", aoVoltar); window.removeEventListener("focus", aoVoltar); };
  }, []);

  // Libera o áudio no primeiro clique (política de autoplay) e pede permissão de notificação.
  useEffect(() => {
    const liberar = () => {
      if (!audioRef.current) { try { audioRef.current = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)(); } catch { /* sem áudio */ } }
      audioRef.current?.resume?.();
      if ("Notification" in window && Notification.permission === "default") Notification.requestPermission().catch(() => {});
      window.removeEventListener("pointerdown", liberar);
      window.removeEventListener("keydown", liberar);
      window.removeEventListener("touchstart", liberar);
    };
    window.addEventListener("pointerdown", liberar);
    window.addEventListener("keydown", liberar);
    window.addEventListener("touchstart", liberar);
    if ("Notification" in window && Notification.permission === "default") Notification.requestPermission().catch(() => {});
    return () => { window.removeEventListener("pointerdown", liberar); window.removeEventListener("keydown", liberar); window.removeEventListener("touchstart", liberar); };
  }, []);

  // Som IRRITANTE (bipes agudos alternados) gerado na hora, sem depender de arquivo.
  function tocarAlerta() {
    const ctx = audioRef.current;
    if (!ctx) return;
    try { ctx.resume?.(); } catch { /* ignore */ }
    const t0 = ctx.currentTime;
    for (let i = 0; i < 8; i++) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "square";
      o.frequency.value = i % 2 ? 1320 : 880;
      const ini = t0 + i * 0.17;
      g.gain.setValueAtTime(0.0001, ini);
      g.gain.exponentialRampToValueAtTime(0.3, ini + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, ini + 0.15);
      o.connect(g).connect(ctx.destination);
      o.start(ini); o.stop(ini + 0.16);
    }
  }

  // "Pop" de notificação parecido com o do WhatsApp Web: duas notas curtas
  // (aguda → um tom abaixo), senoidais, com ataque rápido e decaimento suave.
  // (O som exato do WhatsApp é proprietário; este é uma imitação sintetizada.)
  function tocarDing() {
    const ctx = audioRef.current;
    if (!ctx) return;
    try { ctx.resume?.(); } catch { /* ignore */ }
    const t0 = ctx.currentTime;
    const notas = [{ f: 1318, t: 0 }, { f: 988, t: 0.085 }]; // Mi6 → Si5
    for (const n of notas) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine"; o.frequency.value = n.f;
      const ini = t0 + n.t;
      g.gain.setValueAtTime(0.0001, ini);
      g.gain.exponentialRampToValueAtTime(0.34, ini + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, ini + 0.19);
      o.connect(g).connect(ctx.destination);
      o.start(ini); o.stop(ini + 0.2);
    }
  }

  // Toca o ding + mostra um AVISO GRANDE quando chega mensagem nova de QUALQUER cliente.
  useEffect(() => {
    if (!board) return;
    let maxIn = "";
    // Toca o som/aviso mesmo em card "não pisca": parar de piscar é só VISUAL, a notificação continua
    // (foi o pedido do Pedro). Só GRUPO fica sem som (é barulhento demais e já não pisca).
    for (const c of board.conversas) { if (ehGrupoCard(c)) continue; const t = c.ultima_in_em || ""; if (t > maxIn) maxIn = t; }
    if (primeiraInRef.current) { ultimoInRef.current = maxIn; primeiraInRef.current = false; return; }
    if (maxIn && maxIn > ultimoInRef.current) {
      ultimoInRef.current = maxIn;
      if (!mudoRef.current) tocarDing();
      const nova = board.conversas.find((c) => (c.ultima_in_em || "") === maxIn);
      if (nova && nova.id !== abrir) { setToastMsg(nova); if (toastTimer.current) clearTimeout(toastTimer.current); toastTimer.current = window.setTimeout(() => setToastMsg(null), 9000); }
    }
  }, [board]);

  // Contador de conversas ESPERANDO resposta → no título da aba do navegador (bem visível).
  useEffect(() => {
    const n = board ? board.conversas.filter((c) => pulsaVerde(c)).length : 0;
    document.title = n > 0 ? `(${n}) 💬 Atendimento` : "Atendimento";
    return () => { document.title = "Atendimento"; };
  }, [board]);

  function dispararAlerta(c: AtendConversa) {
    const quem = c.nome || c.contato_nome || telBonito(c.telefone);
    if ("Notification" in window && Notification.permission === "granted") {
      try {
        // SEM requireInteraction: com ele, o Windows deixava o popup preso na tela
        // até clicar — por isso ficavam vários empilhados sem fechar. Agora somem
        // sozinhos e ainda forçamos o fechamento em 8s.
        const n = new Notification("🔔 Atendimento humano!", { body: `${quem} precisa de um atendente.`, tag: "atend-" + c.id });
        n.onclick = () => { window.focus(); setAbrir(c.id); setAlerta(null); n.close(); };
        setTimeout(() => { try { n.close(); } catch { /* já fechado */ } }, 8000);
      } catch { /* alguns navegadores exigem service worker; o som + banner cobrem */ }
    }
    setAlerta(c);
    tocarAlerta();
  }

  // A cada atualização do quadro, detecta conversas que precisam de humano AGORA: sem
  // responsável, com o CLIENTE aguardando resposta (aguardando) E que escreveu RECENTEMENTE
  // (últimas ~3h). Sem isso, a fila ANTIGA inteira dispara aviso atrás de aviso.
  useEffect(() => {
    if (!board) return;
    const recenteIn = (t?: string | null) => { if (!t) return false; const ms = Date.parse(String(t).replace(" ", "T") + "Z"); return Number.isFinite(ms) && (Date.now() - ms) < 3 * 3600 * 1000; };
    const pend = board.conversas.filter((c) => c.estado === "atendimento-humano" && !c.responsavel && aguardando(c) && recenteIn(c.ultima_in_em));
    if (primeiraRef.current) { pend.forEach((c) => alertadosRef.current.add(c.id)); primeiraRef.current = false; return; }
    for (const c of pend) {
      if (!alertadosRef.current.has(c.id)) { alertadosRef.current.add(c.id); dispararAlerta(c); }
    }
    const ids = new Set(pend.map((c) => c.id));
    for (const id of Array.from(alertadosRef.current)) if (!ids.has(id)) alertadosRef.current.delete(id);
  }, [board]);

  // Celular: aviso pequeno, dentro do fluxo da tela (nunca por cima da conversa, dos botões ou do campo).
  const doAlerta = alerta && alerta.id !== abrir ? alerta : null;
  const avisar = doAlerta || (toastMsg && toastMsg.id !== abrir ? toastMsg : null);
  const avisoCel = avisar ? (
    <div className="ds-aviso-msg" role="status">
      <button type="button" className="ds-aviso-abrir" onClick={() => { setAbrir(avisar.id); setAlerta(null); setToastMsg(null); }}>
        <b>{avisar.nome || avisar.contato_nome || telBonito(avisar.telefone)}</b>
        <span>{doAlerta ? "Precisa de um atendente" : extrairIaNota(avisar.ultima_msg || "").visivel || "Mensagem nova"}</span>
      </button>
      <button type="button" className="ds-aviso-x" aria-label="Dispensar aviso" onClick={() => { if (doAlerta) setAlerta(null); else setToastMsg(null); }}>×</button>
    </div>
  ) : null;

  return (
    <div className="quadro-page at-central-wa ds-at" style={{ maxWidth: "none" }}>
      {!wide && !abrir && avisoCel}
      {wide && alerta && alerta.id !== abrir && (
        <div onClick={() => { setAbrir(alerta.id); setAlerta(null); }} style={{ position: "fixed", top: 16, right: 16, zIndex: 200, background: "#dc2626", color: "#fff", borderRadius: 12, padding: "12px 16px", boxShadow: "0 10px 30px #0006", cursor: "pointer", maxWidth: 320, animation: "atpulse 1s ease-in-out infinite" }}>
          <div style={{ fontWeight: 800, fontSize: 14 }}>🔔 Atendimento humano!</div>
          <div style={{ fontSize: 13, marginTop: 2 }}>{alerta.nome || alerta.contato_nome || telBonito(alerta.telefone)} precisa de um atendente.</div>
          <div style={{ fontSize: 11.5, marginTop: 4, opacity: .9 }}>Clique para abrir · <span onClick={(e) => { e.stopPropagation(); setAlerta(null); }} style={{ textDecoration: "underline" }}>dispensar</span></div>
        </div>
      )}
      {/* AVISO GRANDE de mensagem nova (bem mais evidente que o pontinho) — some sozinho. */}
      {wide && toastMsg && toastMsg.id !== abrir && (
        <div onClick={() => { setAbrir(toastMsg.id); setToastMsg(null); }}
          style={{ position: "fixed", top: 18, left: "50%", transform: "translateX(-50%)", zIndex: 210, background: "#16a34a", color: "#fff", borderRadius: 14, padding: "13px 20px", boxShadow: "0 12px 34px #0007", cursor: "pointer", maxWidth: "92vw", display: "flex", alignItems: "center", gap: 12, animation: "atToastIn .25s ease-out" }}>
          {(() => {
            const f = fotoCache.current[toastMsg.id]; const nm = toastMsg.nome || toastMsg.contato_nome || telBonito(toastMsg.telefone);
            return (
              <div style={{ position: "relative", flex: "0 0 auto" }}>
                <div style={{ width: 44, height: 44, borderRadius: "50%", background: f ? `center/cover no-repeat url(${f})` : "rgba(255,255,255,.22)", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 800, fontSize: 16, color: "#fff", border: "2px solid #ffffff55" }}>{f ? "" : iniciais(nm)}</div>
                <span style={{ position: "absolute", right: -3, bottom: -3, background: "#fff", borderRadius: "50%", fontSize: 13, lineHeight: 1, padding: "2px 3px", boxShadow: "0 1px 3px #0005" }}>💬</span>
              </div>
            );
          })()}
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 800, fontSize: 15 }}>Mensagem nova — {toastMsg.nome || toastMsg.contato_nome || telBonito(toastMsg.telefone)}</div>
            <div style={{ fontSize: 12.5, marginTop: 1, opacity: .95, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 360 }}>{(() => { const p = extrairIaNota(toastMsg.ultima_msg || ""); return p.visivel || "toque para abrir"; })()}</div>
          </div>
          <span onClick={(e) => { e.stopPropagation(); setToastMsg(null); }} style={{ marginLeft: 6, fontSize: 18, opacity: .85, padding: "0 4px" }}>✕</span>
        </div>
      )}
      {/* CABEÇALHO em 3 linhas compactas (padrão DS): título + conexão · abas + nova conversa · busca + atendentes + ações. */}
      <div className="ds-at-hd">
        <div className="ds-at-l1">
          <div className="ds-at-tt"><h1>Atendimento</h1><span className="ds-crumb">Comercial › Atendimento</span></div>
          <div className="ds-at-r">
            <span className={"ds-at-st" + (conectado ? " ok" : conectado === false ? " off" : "")} title={conectado == null ? "" : conectado ? "WhatsApp conectado (Z-API)" : "Z-API desligada (simulação)"}>
              <i />{conectado == null ? "Verificando…" : conectado ? (wide ? "WhatsApp conectado" : "Conectado") : (wide ? "Z-API desligada (simulação)" : "Simulação")}
            </span>
            <button className="ds-btn ds-sec ds-sm ds-at-ic" title={mudo ? "Som desligado — clique para ligar (toca um teste)" : "Som ligado: toca quando chega mensagem nova. Clique para desligar."} aria-label="Som"
              onClick={() => setMudo((m) => { const n = !m; localStorage.setItem("atend-mudo", n ? "1" : "0"); if (!n) { try { if (!audioRef.current) audioRef.current = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)(); } catch { /* ok */ } audioRef.current?.resume?.(); setTimeout(() => tocarDing(), 60); } return n; })}>
              <IcoAt n={mudo ? "mudo" : "som"} />
            </button>
            {wide && ehGestorAtend() && <button className="ds-btn ds-sec ds-sm ds-at-ic" title="Configurações da conexão (Z-API)" aria-label="Configurações" onClick={() => setCfgOpen(true)}><IcoAt n="engrenagem" /></button>}
          </div>
        </div>
        <div className="ds-at-l2">
          {onCrmTab ? (
            <div className="ds-at-tabs" role="tablist">
              <button role="tab" aria-selected={crmTab !== "funil"} className={"ds-at-tab" + (crmTab !== "funil" ? " on" : "")} onClick={() => onCrmTab("inbox")}>Conversas</button>
              <button role="tab" aria-selected={crmTab === "funil"} className={"ds-at-tab" + (crmTab === "funil" ? " on" : "")} onClick={() => onCrmTab("funil")}>Funil de vendas</button>
            </div>
          ) : <span />}
          {podeFuncao(getUser(), "crm.nova") && <button className="ds-btn ds-pri" onClick={() => setNovaConv(true)}><IcoAt n="nova" />Nova conversa</button>}
        </div>
        <div className="ds-at-l3">
          {/* Busca de conversa no quadro: filtra os cards por nome, loja, telefone ou cidade. */}
          {board && (() => {
            const q = busca.trim().toLowerCase();
            const total = q ? totalBusca : 0;
            return (
              <div className="ds-at-busca">
                <IcoAt n="busca" size={16} />
                <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar conversa por nome, loja, telefone ou cidade" aria-label="Buscar conversa" />
                {busca && <button className="ds-at-x" onClick={() => setBusca("")} title="Limpar a busca" aria-label="Limpar"><IcoAt n="fechar" size={15} /></button>}
                {q && (
                  <div className="ds-at-busca-n">{total} no quadro ·{" "}
                    <button onClick={() => buscarNoServidor()} disabled={buscandoServ || busca.trim().length < 2}>{buscandoServ ? "buscando…" : "buscar em todas as conversas"}</button>
                  </div>
                )}
                {buscaServ && (
                  <div className="ds-at-res">
                    <div className="ds-at-res-hd"><b>{buscaServ.length} resultado(s) no servidor</b>
                      <button onClick={() => setBuscaServ(null)} title="Fechar" aria-label="Fechar"><IcoAt n="fechar" size={15} /></button>
                    </div>
                    {buscaServ.length === 0 && <div className="ds-at-res-vz">Nada encontrado. Confere o nome ou o número.</div>}
                    {buscaServ.map((r) => {
                      const lbl = semEmoji(board.colunas.find((x) => x.id === r.coluna)?.label || r.coluna);
                      return (
                        <button key={r.id} className="ds-at-res-it" onClick={() => { setAbrir(r.id); setBuscaServ(null); }}>
                          <div className="nm">{r.contato_nome || r.nome || telBonito(r.telefone)} <span>· {telBonito(r.telefone)}</span></div>
                          <div className="sb">{lbl}{r.ultima_msg ? " · " + r.ultima_msg : ""}</div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}
          {/* Acompanhar por atendente: UM seletor (lista dinâmica: quem tem conversa + usuários reais do setor). */}
          {wide && board && ehGestorAtend() && (() => {
            const nomes = [...new Set([...board.conversas.map((c) => c.responsavel).filter(Boolean) as string[], ...operadores])].sort((x, y) => x.localeCompare(y, "pt"));
            return (
              <label className="ds-at-sel" title="Mostrar só as conversas de um atendente">
                <select value={filtroAtend} onChange={(e) => setFiltroAtend(e.target.value)} aria-label="Atendentes">
                  <option value="todos">Todos os atendentes</option>
                  {nomes.map((a) => <option key={a} value={a}>{a}</option>)}
                  <option value="__robo">Somente robô</option>
                </select>
                <IcoAt n="baixo" size={16} />
              </label>
            );
          })()}
          {/* Ações: todas as funções secundárias num só botão (sem duplicar). */}
          {wide && (colGrupos || ehGestorAtend()) && (
            <div ref={maisRef} className="ds-at-acoes">
              <button ref={maisBtnRef} className={"ds-btn ds-sec" + (maisOpen ? " ds-at-on" : "")} onClick={abrirMais} title="Ações da central de atendimento" aria-haspopup="menu" aria-expanded={maisOpen}>Ações<IcoAt n="baixo" size={16} /></button>
              {maisOpen && maisRect && createPortal(
                <div ref={maisPopRef} className="ds-at-menu" role="menu" style={{ position: "fixed", top: maisRect.top, right: maisRect.right, left: "auto", zIndex: 1000 }}>
                  {colGrupos && <button role="menuitem" className="ds-at-mi" onClick={() => { setMaisOpen(false); setGruposColOpen(true); }} title="Conversas de grupo"><IcoAt n="grupos" size={16} />Grupos{cardsGrupos.length ? <em>{cardsGrupos.length}</em> : null}</button>}
                  {ehGestorAtend() && <button role="menuitem" className="ds-at-mi" onClick={() => { setMaisOpen(false); setEquipeOpen(true); }}><IcoAt n="equipe" size={16} />Equipe</button>}
                  {ehGestorAtend() && podeFuncao(getUser(), "crm.campanha") && <button role="menuitem" className="ds-at-mi" onClick={() => { setMaisOpen(false); setCampanhaOpen(true); }}><IcoAt n="campanha" size={16} />Campanhas</button>}
                  {ehGestorAtend() && <div className="ds-at-sep" />}
                  {ehGestorAtend() && <button role="menuitem" className="ds-at-mi" onClick={() => { setMaisOpen(false); setReservasOpen(true); }}><IcoAt n="prancheta" size={16} />Reservas</button>}
                  {ehGestorAtend() && <button role="menuitem" className="ds-at-mi" onClick={() => { setMaisOpen(false); setSim(true); }}><IcoAt n="msg" size={16} />Simular cliente</button>}
                  {ehGestorAtend() && <button role="menuitem" className="ds-at-mi" onClick={() => { setMaisOpen(false); juntarDuplicados(); }} title="Junta cards repetidos do mesmo contato (número com/sem o 9º dígito) num só, preservando o histórico"><IcoAt n="juntar" size={16} />Juntar duplicados</button>}
                  {ehGestorAtend() && <button role="menuitem" className="ds-at-mi" disabled={cruzando} onClick={() => { setMaisOpen(false); cruzarBase(); }} title="Liga os contatos à base de clientes E puxa os nomes salvos na sua agenda do WhatsApp (preenche nome/CNPJ/cidade/UF sozinho). O sistema também faz isso automático 3x/dia."><IcoAt n="elo" size={16} />{cruzando ? "Cruzando…" : "Cruzar com a base"}</button>}
                </div>, document.body)}
            </div>
          )}
        </div>
      </div>

      {!board ? (
        <div className="card pad muted">Carregando…</div>
      ) : (() => {
        // 4 colunas por página no notebook/desktop; no celular segue rolando de lado (todas).
        const colsTodas = board.colunas.filter((col) => !ehColGrupos(col));
        const porPag = 4;
        const totalPags = Math.max(1, Math.ceil(colsTodas.length / porPag));
        const pagAtual = Math.min(pag, totalPags - 1);
        const colsMostra = wide ? colsTodas.slice(pagAtual * porPag, pagAtual * porPag + porPag) : colsTodas;
        const mostrarPag = wide && totalPags > 1;
        return (
        <>
        {wide && (
          <div className="ds-at-etapas">
            <span className="ds-at-et-t">Etapas de atendimento <em>{colsTodas.length} etapas</em></span>
            <div className="ds-at-pag">
              <button className="ds-btn ds-sec ds-sm ds-at-ic" disabled={pagAtual <= 0} onClick={() => setPag(Math.max(0, pagAtual - 1))} title="Etapas anteriores" aria-label="Etapas anteriores"><IcoAt n="seta_e" /></button>
              <span className="ds-at-pg">Página {pagAtual + 1} de {totalPags}</span>
              <button className="ds-btn ds-sec ds-sm ds-at-ic" disabled={pagAtual >= totalPags - 1} onClick={() => setPag(Math.min(totalPags - 1, pagAtual + 1))} title="Próximas etapas" aria-label="Próximas etapas"><IcoAt n="seta_d" /></button>
            </div>
          </div>
        )}
        {/* Atalho de colunas (só no celular): toque num chip pra pular direto pra coluna. */}
        <div className="fx-colnav">
          {colsTodas.map((col) => {
            const n = (gruposPorColuna.get(col.id) || []).length;
            const ativa = colVisivel ? col.id === colVisivel : col.id === colsTodas[0]?.id;
            return (
              <button key={col.id} className={"fx-colnav-chip" + (ativa ? " on" : "")} onClick={() => { setColVisivel(col.id); colRefs.current[col.id]?.scrollIntoView({ behavior: "smooth", inline: "start", block: "nearest" }); }}>
                <span className="fx-dot" style={{ background: col.cor }} />{semEmoji(col.label)}{n > 0 && <b>{n}</b>}
              </button>
            );
          })}
        </div>
        <div className={"fx-board at-board" + (wide ? " at-pag4" : "")} ref={boardRef} onScroll={aoRolarBoard}>
          {colsMostra.map((col) => {
            const cs = gruposPorColuna.get(col.id) || [];
            return (
              <div className={"fx-col" + (sobre === col.id ? " drag-over" : "")} key={col.id} data-coluna={col.id} ref={(el) => { colRefs.current[col.id] = el; }}>
                <div className="fx-hd fx-hd-cor ds-at-colhd">
                  <span className="fx-hd-nm" title={semEmoji(col.label)}>{semEmoji(col.label)}</span>
                  <span className="ct">{cs.length}</span>
                  <span className="fx-hd-act">
                    {ehGestorAtend() && cs.length > 0 && (
                      <button title="Automação da etapa: reativar a IA nesses leads (manda uma saudação e a Big recomeça o atendimento: triagem + catálogo de varejo). Use com leads parados." aria-label="Automação da etapa"
                        onClick={(e) => { e.stopPropagation(); reativarIaColuna(col.label, cs.map((x) => x.id)); }}
                        className="fx-hd-robo"><IcoAt n="robo" size={17} /></button>
                    )}
                  </span>
                </div>
                <div className="fx-col-body">
                  {cs.map((c) => (
                    <ConvMini key={c.id} c={c} foto={fotoCache.current[c.id] || undefined} colunas={board.colunas} onMover={(colId) => soltarConversa(colId, c.id)} pulsando={pulsaVerde(c)} arrastando={arrastando === c.id} selecionado={abrir === c.id}
                      onAbrir={() => { if (arrastou.current) { arrastou.current = false; return; } setAbrir(c.id); }}
                      onLembrete={() => toggleLembrete(c.id)}
                      onAgendar={(quando, mensagem) => agendarIa(c.id, quando, mensagem)}
                      onReativarIa={ehGestorAtend() ? () => reativarIaCard(c.id, c.contato_nome || c.nome || telBonito(c.telefone)) : undefined}
                      onSilenciar={() => silenciarCard(c.id)}
                      onFim={() => fimCard(c)}
                      onPointerDown={(e) => dragDownC(e, c.id)} />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        </>
        );
      })()}
      {ehGestorAtend() && board && <div style={{ marginTop: 10 }}><button className="ds-btn ds-sec ds-sm" onClick={() => setGerColunas(true)}><IcoAt n="nova" size={15} />Criar / organizar colunas</button></div>}
      {gerColunas && <ColunasModal onFechar={() => setGerColunas(false)} onSalvo={() => { setGerColunas(false); recarregar(); }} />}

      {sim && <Simulador onFechar={() => setSim(false)} onMudou={recarregar} />}
      {novaConv && <NovaConversa onFechar={() => setNovaConv(false)} onAbrir={(cid) => { setNovaConv(false); setAbrir(cid); }} onMudou={recarregar} />}
      {equipeOpen && <EquipeModal onFechar={() => setEquipeOpen(false)} />}
      {campanhaOpen && <CampanhaModal onFechar={() => setCampanhaOpen(false)} onMudou={recarregar} />}
      {gruposOpen && <GruposModal onFechar={() => setGruposOpen(false)} />}
      {gruposColOpen && (
        <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) setGruposColOpen(false); }}>
          <div className="modal-card grupos-modal" style={{ maxWidth: 1100, width: "min(1100px,96vw)", maxHeight: "90vh", display: "flex", flexDirection: "column" }}>
            <div className="grupos-hd">
              <h2><IcoAt n="grupos" size={22} /> Grupos <span className="muted" style={{ fontWeight: 400, fontSize: 14 }}>({cardsGrupos.length})</span></h2>
              <div className="grupos-hd-acoes">
                {ehGestorAtend() && <button className="btn btn-primary" onClick={() => { setGruposColOpen(false); setGruposOpen(true); }}><IcoAt n="campanha" size={18} />Postar em grupo</button>}
                <button className="btn" onClick={() => setGruposColOpen(false)}>Fechar</button>
              </div>
            </div>
            {cardsGrupos.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>Nenhuma conversa de grupo por aqui.</p>
            ) : (
              <div className="grupos-maxi" style={{ overflowY: "auto", paddingRight: 2 }}>
                {cardsGrupos.map((c) => (
                  <div key={c.id} className="grupo-wrap">
                    <ConvMini c={c} foto={fotoCache.current[c.id] || undefined} colunas={board?.colunas}
                      onMover={(colId) => soltarConversa(colId, c.id)} pulsando={pulsaVerde(c)}
                      onAbrir={() => setAbrir(c.id)}
                      onSilenciar={() => silenciarCard(c.id)} />
                    <button className="grupo-del" onClick={(e) => { e.stopPropagation(); removerGrupo(c); }} title="Remover do sistema (ex.: a Big saiu do grupo)"><IcoAt n="lixeira" size={18} /></button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
      {reservasOpen && <ReservasModal onFechar={() => setReservasOpen(false)} />}
      {abrir && <ConversaModal key={abrir} id={abrir} onFechar={() => setAbrir(null)} onMudou={recarregar} aviso={!wide ? avisoCel : null} />}
      {cfgOpen && <ConfigZapi onFechar={() => setCfgOpen(false)} onMudou={checarConexao} />}
    </div>
  );
}

// ── Configuração da conexão Z-API (WhatsApp não-oficial) ─────────────────────────
function ConfigZapi({ onFechar, onMudou }: { onFechar: () => void; onMudou: () => void }) {
  const [cfg, setCfg] = useState<ZapiConfig | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [msg, setMsg] = useState("");
  const [telTeste, setTelTeste] = useState("");
  const [iaTeste, setIaTeste] = useState<string>("");
  const [iaTestando, setIaTestando] = useState(false);

  useEffect(() => { api.atendConfig().then(setCfg).catch(() => setMsg("Não consegui carregar a configuração.")); }, []);
  const set = (k: keyof ZapiConfig, v: string | boolean) => setCfg((c) => (c ? { ...c, [k]: v } : c));

  async function salvar() {
    if (!cfg) return;
    setSalvando(true); setMsg("");
    try {
      await api.atendSalvarConfig({ zapi_base: cfg.zapi_base, zapi_instance: cfg.zapi_instance, zapi_token: cfg.zapi_token, zapi_client_token: cfg.zapi_client_token, zapi_ativo: cfg.zapi_ativo, numero_whatsapp: cfg.numero_whatsapp, atendimento_ativo: cfg.atendimento_ativo, atendimento_ia: cfg.atendimento_ia, avisos_pedido_ativo: cfg.avisos_pedido_ativo, ia_prompt: cfg.ia_prompt, catalogo_url: cfg.catalogo_url, catalogo_senha: cfg.catalogo_senha, catalogo_msg: cfg.catalogo_msg, catalogo_varejo_url: cfg.catalogo_varejo_url, catalogo_varejo_senha: cfg.catalogo_varejo_senha, catalogo_varejo_msg: cfg.catalogo_varejo_msg, followup_ativo: cfg.followup_ativo, followup_hora_ini: cfg.followup_hora_ini, followup_hora_fim: cfg.followup_hora_fim, followup_domingo: cfg.followup_domingo, followup_ia: cfg.followup_ia, pos_venda_ativo: cfg.pos_venda_ativo, pos_venda_dias: cfg.pos_venda_dias, recompra_ativo: cfg.recompra_ativo, recompra_dias: cfg.recompra_dias, reativacao_ativo: cfg.reativacao_ativo, reativacao_dias: cfg.reativacao_dias, reativacao_limite: cfg.reativacao_limite, reativacao_intervalo_seg: cfg.reativacao_intervalo_seg, reativacao_msg: cfg.reativacao_msg, aniversario_ativo: cfg.aniversario_ativo, aniversario_msg: cfg.aniversario_msg, encerramento_msg: cfg.encerramento_msg, encerramento_ativo: cfg.encerramento_ativo, fechar_inativos_ativo: cfg.fechar_inativos_ativo, catalogo_evento_token: cfg.catalogo_evento_token, catalogo_log_url: cfg.catalogo_log_url });
      setMsg("✓ Salvo!"); onMudou(); setTimeout(() => setMsg(""), 2500);
    } catch { setMsg("Erro ao salvar."); } finally { setSalvando(false); }
  }
  async function testar() {
    const tel = telTeste.replace(/\D/g, "");
    if (!tel) { setMsg("Digite um número (com DDD) pra testar."); return; }
    setMsg("Enviando teste…");
    try {
      const r = await api.atendTestarZapi(tel);
      setMsg(r.enviado ? "✓ Enviado! Veja o WhatsApp do número de teste." : `Falhou: ${r.motivo || "erro"}. Salvou as credenciais e ligou a conexão?`);
    } catch { setMsg("Erro ao testar."); }
  }

  async function testarIa() {
    setIaTestando(true); setIaTeste("");
    try {
      const r = await api.atendTestarIa();
      const ok = r.tentativas.find((t) => t.ok);
      if (r.erro) setIaTeste(`❌ ${r.erro}`);
      else if (ok) setIaTeste(`✅ IA funcionando! Modelo: ${ok.modelo}\nResposta de teste: "${ok.resposta}"` + (r.ia_ligada ? "" : "\n\n⚠️ Mas a IA está DESLIGADA — ligue e Salve acima."));
      else { const err = r.tentativas.map((t) => `• ${t.modelo}: ${t.erro || "sem resposta"}`).join("\n"); setIaTeste(`❌ Nenhum modelo respondeu:\n${err}`); }
    } catch { setIaTeste("❌ Erro ao chamar o teste (deploy subiu? versão nova?)."); }
    finally { setIaTestando(false); }
  }

  const [sincroCat, setSincroCat] = useState(false);
  async function sincronizarCatalogo() {
    setSincroCat(true); setMsg("");
    try { const r = await api.atendSincronizarCatalogo(); setMsg(r.logErro ? `⚠️ Não li a atividade: ${r.logErro}. URL: ${r.logUrl || "(vazia)"}` : `✓ ${r.novos} novo(s) · ${r.backfill || 0} card(s) no funil · log tem ${r.logTotal} evento(s) · ${r.catalogoConversas ?? "?"} conversa(s) de catálogo (últ. ts ${r.ultimoTs || "0"}).`); }
    catch { setMsg("Não consegui ler a atividade — confira a URL de leitura."); }
    finally { setSincroCat(false); }
  }
  const copiar = (t: string) => navigator.clipboard?.writeText(t).then(() => { setMsg("Copiado!"); setTimeout(() => setMsg(""), 2000); });

  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 560, width: "min(560px,96vw)" }} onClick={(e) => e.stopPropagation()}>
        <h2 style={{ marginTop: 0 }}>⚙️ Conexão do WhatsApp (Z-API)</h2>
        {!cfg ? <p className="muted">Carregando…</p> : (
          <>
            {/* Interruptor mestre — liga/desliga o robô com clientes reais */}
            <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", marginBottom: 14, borderRadius: 10, border: "2px solid " + (cfg.atendimento_ativo ? "#22c55e" : "#f59e0b"), background: cfg.atendimento_ativo ? "#f0fdf4" : "#fffbeb", color: "#1e293b" }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 800 }}>{cfg.atendimento_ativo ? "🟢 Atendimento automático LIGADO" : "🟡 Atendimento automático DESLIGADO"}</div>
                <div style={{ fontSize: 12, color: "#475569" }}>{cfg.atendimento_ativo ? "O robô responde clientes reais no WhatsApp." : "Modo teste: o robô NÃO responde clientes reais. Use o Simulador."}</div>
              </div>
              <button type="button" className={"btn " + (cfg.atendimento_ativo ? "btn-soft" : "btn-primary")} onClick={() => set("atendimento_ativo", !cfg.atendimento_ativo)}>
                {cfg.atendimento_ativo ? "Desligar" : "Ligar"}
              </button>
            </div>
            {/* Avisos automáticos de STATUS do pedido (recebido/faturado/enviado) ao cliente */}
            <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", marginBottom: 14, borderRadius: 10, border: "2px solid " + (cfg.avisos_pedido_ativo ? "#22c55e" : "#f59e0b"), background: cfg.avisos_pedido_ativo ? "#f0fdf4" : "#fffbeb", color: "#1e293b" }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 800 }}>{cfg.avisos_pedido_ativo ? "🟢 Avisos de pedido ao cliente LIGADOS" : "🟡 Avisos de pedido ao cliente DESLIGADOS"}</div>
                <div style={{ fontSize: 12, color: "#475569" }}>{cfg.avisos_pedido_ativo ? "Quando entra/avança um pedido, o cliente recebe no WhatsApp: “pedido recebido”, “faturado”, “saiu para entrega”." : "O cliente NÃO recebe avisos automáticos de status do pedido."}</div>
              </div>
              <button type="button" className={"btn " + (cfg.avisos_pedido_ativo ? "btn-soft" : "btn-primary")} onClick={() => set("avisos_pedido_ativo", !cfg.avisos_pedido_ativo)}>
                {cfg.avisos_pedido_ativo ? "Desligar" : "Ligar"}
              </button>
            </div>
            {/* IA de triagem — atende conversando antes de pedir o CNPJ */}
            <div style={{ padding: "12px 14px", marginBottom: 14, borderRadius: 10, border: "2px solid " + (cfg.atendimento_ia ? "#8b5cf6" : "#e2e8f0"), background: cfg.atendimento_ia ? "#faf5ff" : "#f8fafc", color: "#1e293b" }}>
             <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 800 }}>{cfg.atendimento_ia ? "🧠 Atendente com IA LIGADA" : "🧠 Atendente com IA desligada"}</div>
                <div style={{ fontSize: 12, color: "#475569" }}>{cfg.atendimento_ia ? "A IA conversa com o lead, entende o que ele quer e só depois pede loja/CNPJ. Consumidor final é direcionado a lojas parceiras." : "Sem IA: o robô usa o menu fixo (1 Vendas, 2 Financeiro…)."}</div>
              </div>
              <button type="button" className={"btn " + (cfg.atendimento_ia ? "btn-soft" : "btn-primary")} onClick={() => set("atendimento_ia", !cfg.atendimento_ia)}>
                {cfg.atendimento_ia ? "Desligar" : "Ligar"}
              </button>
             </div>
             <div style={{ marginTop: 10, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
               <button type="button" className="btn btn-soft" disabled={iaTestando} onClick={testarIa}>{iaTestando ? "Testando…" : "🧪 Testar IA agora"}</button>
               <span style={{ fontSize: 12, color: "#64748b" }}>Vê na hora se a IA responde (não precisa do simulador).</span>
             </div>
             {iaTeste && <pre style={{ marginTop: 10, marginBottom: 0, whiteSpace: "pre-wrap", fontSize: 12.5, background: "#0f172a", color: "#e2e8f0", padding: "10px 12px", borderRadius: 8, fontFamily: "inherit", lineHeight: 1.5 }}>{iaTeste}</pre>}
             {cfg.atendimento_ia && (
               <div style={{ marginTop: 12 }}>
                 <div style={{ fontWeight: 700, fontSize: 12.5, marginBottom: 3 }}>📝 Ajustes na conversa da Big (opcional)</div>
                 <textarea value={cfg.ia_prompt} onChange={(e) => set("ia_prompt", e.target.value)} rows={5}
                   placeholder={"Escreva do seu jeito o que a Big deve (ou não deve) fazer. Ex.:\n• Não fale de modelos/cores com consumidor final, só indique a loja parceira.\n• Seja mais objetiva, no máximo 2 linhas.\n• Sempre pergunte a quantidade que o lojista precisa."}
                   style={{ width: "100%", resize: "vertical", fontFamily: "inherit", fontSize: 12.5, lineHeight: 1.45 }} />
                 <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 3 }}>
                   Em branco = a Big usa as regras padrão da Big Tricot. O que você escrever aqui é <b>somado</b> às regras (não substitui) — então ela nunca "quebra".
                 </div>
                 <details style={{ marginTop: 6 }}>
                   <summary style={{ cursor: "pointer", fontSize: 11.5, color: "#8b5cf6" }}>ver as regras padrão da Big (referência)</summary>
                   <pre style={{ whiteSpace: "pre-wrap", fontSize: 11, color: "#475569", background: "#f1f5f9", padding: "8px 10px", borderRadius: 6, marginTop: 4, maxHeight: 180, overflow: "auto", fontFamily: "inherit" }}>{cfg.ia_prompt_padrao}</pre>
                 </details>
               </div>
             )}
            </div>
            <div style={{ background: "#fffbeb", border: "1px solid #fde68a", borderRadius: 8, padding: "10px 12px", fontSize: 12.5, marginBottom: 14, color: "#92400e" }}>
              API não-oficial: use um <b>chip dedicado</b> (não seu número pessoal). Há risco de bloqueio pelo WhatsApp se disparar em massa.
            </div>

            <label className="campo"><span className="campo-label">Instância (Instance ID)</span>
              <input value={cfg.zapi_instance || ""} onChange={(e) => set("zapi_instance", e.target.value)} placeholder={cfg.zapi_instance_configurado ? "✓ já configurado — deixe em branco pra manter" : "cole aqui o ID da instância Z-API"} /></label>
            <label className="campo"><span className="campo-label">Token da instância</span>
              <input value={cfg.zapi_token || ""} onChange={(e) => set("zapi_token", e.target.value)} placeholder={cfg.zapi_token_configurado ? "✓ já configurado — deixe em branco pra manter" : "cole o token da instância"} /></label>
            <label className="campo"><span className="campo-label">Client-Token (segurança da conta)</span>
              <input value={cfg.zapi_client_token || ""} onChange={(e) => set("zapi_client_token", e.target.value)} placeholder={cfg.zapi_client_token_configurado ? "✓ já configurado — deixe em branco pra manter" : "Account Security Token (menu Segurança do painel)"} /></label>
            <label className="campo"><span className="campo-label">URL base (deixe o padrão)</span>
              <input value={cfg.zapi_base} onChange={(e) => set("zapi_base", e.target.value)} placeholder="https://api.z-api.io" /></label>
            <label className="campo"><span className="campo-label">📱 Número da Big (link "chamar no privado" nos grupos)</span>
              <input value={cfg.numero_whatsapp} onChange={(e) => set("numero_whatsapp", e.target.value)} placeholder="ex.: 5531999998888 (preenche sozinho quando chega mensagem)" /></label>
            <label className="campo"><span className="campo-label">📒 Link do catálogo (enviado ao lojista)</span>
              <input value={cfg.catalogo_url} onChange={(e) => set("catalogo_url", e.target.value)} placeholder="cole o link público do catálogo" /></label>
            <label className="campo"><span className="campo-label">🔑 Senha do catálogo (única p/ lojistas)</span>
              <input value={cfg.catalogo_senha || ""} onChange={(e) => set("catalogo_senha", e.target.value)} placeholder={cfg.catalogo_senha_configurada ? "✓ já configurada — deixe em branco pra manter" : "deixe em branco se o catálogo não tem senha"} /></label>
            <label className="campo"><span className="campo-label">💬 Mensagem do catálogo (cola a sua — opcional)</span>
              <textarea value={cfg.catalogo_msg} onChange={(e) => set("catalogo_msg", e.target.value)} rows={7} placeholder="Cole aqui a mensagem completa que você já manda (com o link e a senha). Se preencher, o robô envia ela igualzinha. Se deixar em branco, ele monta com o link + senha acima." style={{ resize: "vertical", fontFamily: "inherit" }} /></label>

            <div style={{ border: "1px solid #fbcfe8", background: "#fdf2f8", color: "#1e293b", borderRadius: 10, padding: "12px 14px", margin: "6px 0 14px" }}>
              <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 6 }}>🛍️ Catálogo de VAREJO (consumidor final)</div>
              <div className="muted" style={{ fontSize: 11.5, marginBottom: 8 }}>Quando um cliente de <b>varejo</b> (uso pessoal) chega — ex.: da campanha do Instagram — a <b>Big (IA)</b> conversa de forma humana e manda <b>este</b> catálogo (não o de atacado). Ela não fala preço; quando o cliente quer fechar, passa pra um vendedor.</div>
              <label className="campo" style={{ margin: 0 }}><span className="campo-label">🛍️ Link do catálogo de varejo</span>
                <input value={cfg.catalogo_varejo_url} onChange={(e) => set("catalogo_varejo_url", e.target.value)} placeholder="cole aqui o link do catálogo de varejo" /></label>
              <label className="campo"><span className="campo-label">🔑 Senha do catálogo de varejo (se tiver)</span>
                <input value={cfg.catalogo_varejo_senha || ""} onChange={(e) => set("catalogo_varejo_senha", e.target.value)} placeholder={cfg.catalogo_varejo_senha_configurada ? "✓ já configurada — deixe em branco pra manter" : "deixe em branco se não tem senha"} /></label>
              <label className="campo" style={{ marginBottom: 0 }}><span className="campo-label">💬 Mensagem convidativa (a IA manda com o link)</span>
                <textarea value={cfg.catalogo_varejo_msg} onChange={(e) => set("catalogo_varejo_msg", e.target.value)} rows={6} placeholder={cfg.catalogo_varejo_msg_padrao} style={{ resize: "vertical", fontFamily: "inherit" }} /></label>
              <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>Use <b>{"{link}"}</b> onde entra o link e <b>{"{senha}"}</b> a senha. Se deixar em branco, usa o texto de exemplo acima. Sem o link preenchido, a IA passa direto pro vendedor.</div>
            </div>

            <label className="row-gap" style={{ display: "flex", alignItems: "center", gap: 10, margin: "6px 0 14px", cursor: "pointer" }}>
              <input type="checkbox" checked={cfg.zapi_ativo} onChange={(e) => set("zapi_ativo", e.target.checked)} style={{ width: 18, height: 18 }} />
              <span><b>Ligar envio real</b> pelo WhatsApp (desligado = só simulador)</span>
            </label>

            <div style={{ border: "1px solid var(--line,#e2e8f0)", borderRadius: 10, padding: "12px 14px", marginBottom: 14 }}>
              <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 8 }}>🕐 Horário de atendimento</div>
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", fontSize: 13 }}>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>das
                  <input type="number" min={0} max={23} value={cfg.atend_hora_ini} onChange={(e) => set("atend_hora_ini", e.target.value)} style={{ width: 54 }} />h</label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>às
                  <input type="number" min={1} max={24} value={cfg.atend_hora_fim} onChange={(e) => set("atend_hora_fim", e.target.value)} style={{ width: 54 }} />h</label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                  <input type="checkbox" checked={cfg.atend_domingo} onChange={(e) => set("atend_domingo", e.target.checked)} /> atender aos domingos</label>
              </div>
              <div className="muted" style={{ fontSize: 11.5, marginTop: 7 }}>Fora desse horário, quando a conversa for pra um humano, a Big avisa o cliente sobre o horário de funcionamento.</div>
            </div>

            <div style={{ border: "1px solid var(--line,#e2e8f0)", borderRadius: 10, padding: "12px 14px", marginBottom: 14 }}>
              <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 8 }}>⏰ Mensagens automáticas (follow-up)</div>
              <label className="row-gap" style={{ display: "flex", alignItems: "center", gap: 9, marginBottom: 10, cursor: "pointer" }}>
                <input type="checkbox" checked={cfg.followup_ativo} onChange={(e) => set("followup_ativo", e.target.checked)} style={{ width: 17, height: 17 }} />
                <span>Ligar a cadência <b>24h → 3 dias → 7 dias → parar</b> (retomada de quem não respondeu)</span>
              </label>
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", fontSize: 13 }}>
                <span>Horário comercial:</span>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>das
                  <input type="number" min={0} max={23} value={cfg.followup_hora_ini} onChange={(e) => set("followup_hora_ini", e.target.value)} style={{ width: 54 }} />h</label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>às
                  <input type="number" min={1} max={24} value={cfg.followup_hora_fim} onChange={(e) => set("followup_hora_fim", e.target.value)} style={{ width: 54 }} />h</label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                  <input type="checkbox" checked={cfg.followup_domingo} onChange={(e) => set("followup_domingo", e.target.checked)} /> enviar aos domingos</label>
              </div>
              <label className="row-gap" style={{ display: "flex", alignItems: "center", gap: 9, marginTop: 10, cursor: "pointer" }}>
                <input type="checkbox" checked={cfg.followup_ia} onChange={(e) => set("followup_ia", e.target.checked)} style={{ width: 17, height: 17 }} />
                <span>🤖 Gerar os textos por <b>IA</b> (mais naturais, variados) — desligado usa modelos prontos</span>
              </label>
              <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center", fontSize: 13, marginTop: 10, paddingTop: 10, borderTop: "1px dashed var(--line,#e2e8f0)" }}>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                  <input type="checkbox" checked={cfg.pos_venda_ativo} onChange={(e) => set("pos_venda_ativo", e.target.checked)} /> 💛 Pós-venda após
                  <input type="number" min={1} max={90} value={cfg.pos_venda_dias} onChange={(e) => set("pos_venda_dias", e.target.value)} style={{ width: 52 }} /> dias do envio</label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                  <input type="checkbox" checked={cfg.recompra_ativo} onChange={(e) => set("recompra_ativo", e.target.checked)} /> 🔁 Recompra após
                  <input type="number" min={7} max={365} value={cfg.recompra_dias} onChange={(e) => set("recompra_dias", e.target.value)} style={{ width: 56 }} /> dias</label>
              </div>
              <div className="muted" style={{ fontSize: 11.5, marginTop: 7 }}>Nunca envia 2× no mesmo dia, fora do horário, na madrugada, ou para quem já respondeu.</div>
            </div>

            <div style={{ border: "1px solid #fde68a", background: "#fffbeb", color: "#1e293b", borderRadius: 10, padding: "12px 14px", marginBottom: 14 }}>
              <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 6 }}>🔔 Prospecção automática por catálogo (reativação)</div>
              <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center", fontSize: 13 }}>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                  <input type="checkbox" checked={cfg.reativacao_ativo} onChange={(e) => set("reativacao_ativo", e.target.checked)} /> Ativar — enviar após
                  <input type="number" min={1} max={365} value={cfg.reativacao_dias} onChange={(e) => set("reativacao_dias", e.target.value)} style={{ width: 52 }} /> dias do faturamento</label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>máx.
                  <input type="number" min={1} max={500} value={cfg.reativacao_limite} onChange={(e) => set("reativacao_limite", e.target.value)} style={{ width: 56 }} /> por disparo</label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>intervalo entre envios
                  <input type="number" min={5} max={300} value={cfg.reativacao_intervalo_seg} onChange={(e) => set("reativacao_intervalo_seg", e.target.value)} style={{ width: 56 }} /> seg</label>
              </div>
              <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>🛡️ Anti-banimento: NÃO manda em rajada — espaça cada envio pelo intervalo (aleatório, +0–30s) e para após ~8 min; o resto sai no próximo horário.</div>
              <label className="campo" style={{ margin: "8px 0 0" }}><span className="campo-label">Mensagem (use {"{nome}"} e {"{dias}"})</span>
                <textarea rows={3} value={cfg.reativacao_msg} onChange={(e) => set("reativacao_msg", e.target.value)} placeholder={cfg.reativacao_msg_padrao} /></label>
              <div className="muted" style={{ fontSize: 11.5, marginTop: 6 }}>Manda o catálogo como “desculpa” pra reabrir conversa — só pra cliente com WhatsApp que ainda não falou com a gente. O link do catálogo é anexado sozinho e envia 1× por cliente. Vale pra cliente de representante ou não.</div>
            </div>

            <div style={{ border: "1px solid #fbcfe8", background: "#fdf2f8", color: "#1e293b", borderRadius: 10, padding: "12px 14px", marginBottom: 14 }}>
              <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 6 }}>🎂 Parabéns de aniversário</div>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", fontSize: 13 }}>
                <input type="checkbox" checked={cfg.aniversario_ativo} onChange={(e) => set("aniversario_ativo", e.target.checked)} /> Ativar — manda parabéns no aniversário do cliente
              </label>
              <label className="campo" style={{ margin: "8px 0 0" }}><span className="campo-label">Mensagem (use {"{nome}"})</span>
                <textarea rows={2} value={cfg.aniversario_msg} onChange={(e) => set("aniversario_msg", e.target.value)} placeholder={cfg.aniversario_msg_padrao} /></label>
              <div className="muted" style={{ fontSize: 11.5, marginTop: 6 }}>Todo dia de manhã, manda a mensagem pros clientes que fazem aniversário no dia (precisa da <b>data de nascimento</b> preenchida no cadastro do cliente). Envia 1× por cliente, espaçado.</div>
            </div>

            <div style={{ border: "1px solid #bbf7d0", background: "#f0fdf4", color: "#1e293b", borderRadius: 10, padding: "12px 14px", marginBottom: 14 }}>
              <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 6 }}>✅ Mensagem de encerramento</div>
              <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer", fontSize: 13, fontWeight: 700, marginBottom: 8 }}>
                <input type="checkbox" checked={cfg.encerramento_ativo} onChange={(e) => set("encerramento_ativo", e.target.checked)} /> Enviar mensagem de encerramento ao cliente
              </label>
              {cfg.encerramento_ativo ? <>
                <label className="campo" style={{ margin: 0 }}><span className="campo-label">Enviada ao cliente quando o atendimento é encerrado (use {"{nome}"})</span>
                  <textarea rows={2} value={cfg.encerramento_msg} onChange={(e) => set("encerramento_msg", e.target.value)} placeholder={cfg.encerramento_msg_padrao} /></label>
                <div className="muted" style={{ fontSize: 11.5, marginTop: 6 }}>Ao clicar em <b>Encerrar atendimento</b>, o cliente recebe essa mensagem (aparece na conversa com ✓). Não é enviada em grupos. Deixe em branco pra usar o texto padrão mostrado acima.</div>
              </> : <div className="muted" style={{ fontSize: 11.5 }}>Desligado: ao encerrar um atendimento, <b>nada</b> é enviado ao cliente — o card só é marcado como resolvido no quadro.</div>}
              <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer", fontSize: 13, marginTop: 10 }}>
                <input type="checkbox" checked={cfg.fechar_inativos_ativo} onChange={(e) => set("fechar_inativos_ativo", e.target.checked)} /> Encerrar automaticamente quem ficar <b>24h sem conversa</b> (e mandar essa despedida)
              </label>
              <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>Só fecha cards em <b>atendimento humano</b> parados há 24h. <b>Não</b> mexe em grupos, reclamações, clientes finais, nem em <b>Montando pedido / Orçando</b> (venda em andamento). Roda algumas vezes ao dia, em horário comercial.</div>
            </div>

            <div style={{ border: "1px solid #ddd6fe", background: "#f5f3ff", color: "#1e293b", borderRadius: 10, padding: "12px 14px", marginBottom: 14 }}>
              <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 6 }}>🔗 Catálogo — ler atividade</div>
              <div style={{ fontSize: 12.5, marginBottom: 6 }}>O CRM lê os acessos do catálogo daqui e cria os leads. Cole a <b>URL de leitura</b> (o GET <code>/log</code> com o código):</div>
              <label className="campo" style={{ margin: "0 0 8px" }}><span className="campo-label">URL de leitura da atividade (bt-atividade /log)</span>
                <input value={cfg.catalogo_log_url} onChange={(e) => set("catalogo_log_url", e.target.value)} placeholder="https://…/log?code=bigtricot2026" /></label>
              <button className="btn btn-soft" style={{ fontSize: 12.5 }} disabled={sincroCat} onClick={sincronizarCatalogo}>{sincroCat ? "Sincronizando…" : "🔄 Sincronizar agora"}</button>
              <details style={{ marginTop: 10 }}>
                <summary style={{ fontSize: 12, cursor: "pointer", color: "#6d28d9" }}>Alternativa: o catálogo empurrar (POST)</summary>
                <div style={{ fontSize: 12, marginTop: 6 }}>URL do webhook de eventos:</div>
                <div style={{ display: "flex", gap: 8, margin: "4px 0", alignItems: "center" }}>
                  <code style={{ flex: 1, background: "#fff", color: "#334155", padding: "6px 8px", borderRadius: 6, fontSize: 10.5, wordBreak: "break-all" }}>{cfg.catalogo_evento_url}</code>
                  <button className="btn btn-soft" style={{ padding: "5px 9px" }} onClick={() => copiar(cfg.catalogo_evento_url)}>Copiar</button>
                </div>
                <label className="campo" style={{ margin: 0 }}><span className="campo-label">Token (opcional)</span>
                  <input value={cfg.catalogo_evento_token || ""} onChange={(e) => set("catalogo_evento_token", e.target.value)} placeholder={cfg.catalogo_evento_token_configurado ? "✓ já configurado — deixe em branco pra manter" : "vazio = sem checagem"} /></label>
              </details>
            </div>

            <div style={{ background: "#f0f9ff", border: "1px solid #bae6fd", color: "#1e293b", borderRadius: 8, padding: "10px 12px", fontSize: 12.5, marginBottom: 14 }}>
              <b>📥 Para receber mensagens:</b> no painel Z-API, em <b>Ao receber (webhook)</b>, cole esta URL:
              <div style={{ display: "flex", gap: 8, marginTop: 6, alignItems: "center" }}>
                <code style={{ flex: 1, background: "#fff", color: "#334155", padding: "6px 8px", borderRadius: 6, fontSize: 11.5, wordBreak: "break-all" }}>{cfg.webhook_url}</code>
                <button className="btn btn-soft" style={{ padding: "6px 10px" }} onClick={() => copiar(cfg.webhook_url)}>Copiar</button>
              </div>
              <div style={{ marginTop: 8, fontSize: 12 }}><b>✓✓ Para os vistos (entregue/lido):</b> cole a <b>mesma URL acima</b> também no webhook <b>“Ao atualizar status da mensagem”</b> (ou “Status”) da Z-API. Sem isso os risquinhos não ficam azuis.</div>
            </div>

            <div className="row-gap" style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 12 }}>
              <input value={telTeste} onChange={(e) => setTelTeste(e.target.value)} placeholder="55DDDnúmero pra teste" style={{ flex: 1 }} />
              <button className="btn btn-soft" onClick={testar}>📨 Enviar teste</button>
            </div>

            <div className="row-gap" style={{ display: "flex", alignItems: "center", gap: 12, justifyContent: "flex-end" }}>
              {msg && <span style={{ fontWeight: 700, fontSize: 13, color: msg.startsWith("✓") ? "#15803d" : msg.startsWith("Falhou") || msg.startsWith("Erro") ? "#b91c1c" : "#334155" }}>{msg}</span>}
              <button className="btn btn-soft" onClick={onFechar}>Fechar</button>
              <button className="btn btn-primary" disabled={salvando} onClick={salvar}>{salvando ? "Salvando…" : "💾 Salvar"}</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// Converte um AudioBuffer (já decodificado) num WAV 16-bit LIMPO, em MONO e 16 kHz (voz). Regravar
// assim: (1) conserta arquivos que o <audio> nativo recusava; (2) deixa o arquivo LEVE (16 kHz mono
// ≈ 32 KB/s) — em 48 kHz estéreo um áudio de poucos minutos passava dos 40 MB e dava "muito grande".
function audioBufferParaWav(buf: AudioBuffer): ArrayBuffer {
  const outRate = 16000;
  const inRate = buf.sampleRate;
  const numCh = buf.numberOfChannels || 1;
  const inLen = buf.length;
  // 1) Downmix pra MONO.
  const mono = new Float32Array(inLen);
  for (let c = 0; c < numCh; c++) {
    const ch = buf.getChannelData(c);
    for (let i = 0; i < inLen; i++) mono[i] += ch[i] / numCh;
  }
  // 2) Reamostra pra 16 kHz (interpolação linear) — só se a taxa de entrada for maior.
  let data: Float32Array, rate: number;
  if (inRate > outRate) {
    const ratio = inRate / outRate;
    const outLen = Math.floor(inLen / ratio);
    data = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio, i0 = Math.floor(pos), frac = pos - i0;
      const a = mono[i0] || 0, b = mono[i0 + 1] ?? a;
      data[i] = a + (b - a) * frac;
    }
    rate = outRate;
  } else { data = mono; rate = inRate; }
  // 3) Escreve WAV 16-bit mono.
  const dataSize = data.length * 2;
  const ab = new ArrayBuffer(44 + dataSize);
  const view = new DataView(ab);
  const wstr = (o: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i)); };
  wstr(0, "RIFF"); view.setUint32(4, 36 + dataSize, true); wstr(8, "WAVE");
  wstr(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  wstr(36, "data"); view.setUint32(40, dataSize, true);
  let o = 44;
  for (let i = 0; i < data.length; i++) {
    const s = Math.max(-1, Math.min(1, data[i]));
    view.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true); o += 2;
  }
  return ab;
}
// Áudio (nota de voz). DECODIFICA com Web Audio (abre arquivos que o <audio> engasga), REGRAVA num
// WAV limpo e entrega pro PLAYER NATIVO do navegador — que cuida de tocar, da barra e do tempo SOZINHO
// (mais confiável que qualquer player que eu desenhe). Damos largura suficiente pra não virar "bola".
// Cache do WAV já decodificado por URL de origem: a conversa recarrega a cada 5s e você rola a
// lista o tempo todo — sem cache, cada áudio era RE-BAIXADO e RE-DECODIFICADO toda vez (pesado no
// tablet) e ainda vazava blobs. Com o cache, decodifica UMA vez e reaproveita.
const wavCache = new Map<string, string>();
function AudioMsg({ url }: { url: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visivel, setVisivel] = useState(false);
  const [src, setSrc] = useState<string | null>(() => wavCache.get(url) ?? null);
  const [erro, setErro] = useState<string>("");

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") { setVisivel(true); return; }
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setVisivel(true); io.disconnect(); } }, { rootMargin: "300px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visivel) return;
    const cached = wavCache.get(url);
    if (cached) { setSrc(cached); return; } // já decodificado antes → reaproveita na hora
    let vivo = true;
    (async () => {
      let ctx: AudioContext | null = null;
      try {
        const r = await fetch(url, { cache: "no-store" });
        if (!r.ok) throw new Error("http " + r.status);
        const ab = await r.arrayBuffer();
        if (!ab.byteLength) throw new Error("vazio");
        const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        ctx = new AC();
        const audioBuf = await ctx.decodeAudioData(ab.slice(0));
        const wav = audioBufferParaWav(audioBuf);
        const bu = wavCache.get(url) ?? URL.createObjectURL(new Blob([wav], { type: "audio/wav" }));
        wavCache.set(url, bu); // guarda no cache (fica pela vida da página; não revoga pra poder reusar)
        if (vivo) setSrc(bu);
      } catch { if (vivo) setErro("não abriu"); }
      finally { if (ctx) ctx.close().catch(() => {}); }
    })();
    return () => { vivo = false; };
  }, [visivel, url]);

  // Player CUSTOM estilo WhatsApp (bolinha verde + ondinha + tempo). A reprodução usa um <audio>
  // ESCONDIDO (confiável); a barrinha só reflete o estado dele. Assim fica com a cara do WhatsApp
  // sem perder a robustez de tocar que a gente sofreu pra acertar.
  const aud = useRef<HTMLAudioElement | null>(null);
  const [tocando, setTocando] = useState(false);
  const [cur, setCur] = useState(0);
  const [dur, setDur] = useState(0);
  // Ondinha: alturas fixas (determinísticas) — só pra visual, como o WhatsApp faz.
  const barras = [38, 62, 45, 80, 55, 90, 48, 70, 40, 85, 52, 66, 44, 78, 58, 92, 46, 72, 50, 84, 42, 68, 56, 60];
  const pct = dur > 0 ? cur / dur : 0;
  function fmt(s: number) { const t = Math.max(0, Math.floor(s || 0)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`; }
  function toggle() { const a = aud.current; if (!a) return; if (a.paused) a.play().catch(() => {}); else a.pause(); }
  function buscar(i: number) { const a = aud.current; if (!a || !dur) return; a.currentTime = Math.min(dur, (i / barras.length) * dur); }
  return (
    <div ref={ref} style={{ maxWidth: 260 }}>
      {src
        ? <div className="at-audio">
            <button className="at-audio-play" onClick={toggle} aria-label={tocando ? "Pausar" : "Tocar"}>
              {tocando
                ? <svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zm6 0h4v14h-4z"/></svg>
                : <svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>}
            </button>
            <div className="at-audio-wave">
              {barras.map((h, i) => <i key={i} className={(i + 0.5) / barras.length <= pct ? "on" : ""} style={{ height: h + "%" }} onClick={() => buscar(i)} />)}
            </div>
            <span className="at-audio-time">{tocando || cur > 0 ? fmt(cur) : fmt(dur)}</span>
            <audio ref={aud} src={src} preload="metadata" style={{ display: "none" }}
              onLoadedMetadata={(e) => { const d = e.currentTarget.duration; if (isFinite(d)) setDur(d); }}
              onTimeUpdate={(e) => setCur(e.currentTarget.currentTime || 0)}
              onPlay={() => setTocando(true)} onPause={() => setTocando(false)}
              onEnded={() => { setTocando(false); setCur(0); }} />
          </div>
        : <div style={{ display: "flex", alignItems: "center", gap: 8, background: "rgba(148,163,184,.16)", borderRadius: 12, padding: "9px 12px", fontSize: 12.5, color: "var(--muted,#64748b)" }}>
            <span style={{ fontSize: 15 }}>🎤</span> {erro ? "não consegui abrir o áudio aqui" : "carregando áudio…"}
          </div>}
    </div>
  );
}

// Card de documento (PDF/doc) na conversa. A prévia do PDF só CARREGA quando o card entra na
// tela (conforme você rola) — assim uma conversa com muitos PDFs não carrega todos de uma vez.
function DocCard({ url, nome, pdf }: { url: string; nome: string; pdf: boolean }) {
  const [visivel, setVisivel] = useState(false);
  const ref = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (!pdf) return;
    const el = ref.current; if (!el || typeof IntersectionObserver === "undefined") { setVisivel(true); return; }
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setVisivel(true); io.disconnect(); } }, { rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, [pdf]);
  return (
    <a ref={ref} href={url} target="_blank" rel="noreferrer" className="at-doc">
      {pdf && (visivel
        ? <embed src={url + "#toolbar=0&navpanes=0&view=FitH"} type="application/pdf" className="at-doc-prev" />
        : <div className="at-doc-prev at-doc-load">📄 prévia…</div>)}
      <div className="at-doc-hd"><span className="at-doc-ic">📄</span><div style={{ minWidth: 0 }}><div className="at-doc-nm">{nome}</div><div className="at-doc-sub">{pdf ? "PDF" : "Arquivo"} · toque para abrir</div></div></div>
    </a>
  );
}

// Data local "YYYY-MM-DD" e hora local "HH:MM" — pros seletores fáceis do "Chamar IA".
function dataLocalStr(ms: number): string {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 10);
}
function horaLocalStr(ms: number): string {
  const d = new Date(ms); const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}
// Rótulo curto "05/08 às 09:00" pro agendamento.
function agendadoLabel(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)} às ${p(d.getHours())}:${p(d.getMinutes())}`;
}
// Baixa uma foto/documento da conversa. Os arquivos são do mesmo domínio
// (/api/atendimento/arquivo/…), então o atributo download força o salvamento; se for de outra
// origem (campanha etc.), abre em nova aba pra salvar. Nome do arquivo = final da URL (já com extensão).
// Anexa o token de sessão na URL (?auth=) pras mídias em <img>/<audio>/<video>/<a>, que NÃO
// conseguem mandar o cabeçalho Authorization. Sem isso, a barreira de segurança devolve 401 e a
// imagem aparece quebrada. Só mexe em URLs do nosso /api.
function comAuth(url: string | null | undefined): string {
  const u = String(url || "");
  // A URL da mídia pode vir RELATIVA ("/api/...") OU ABSOLUTA ("https://...host/api/..."). Só as
  // nossas rotas /api (mesma origem) precisam do token.
  const ehApi = u.startsWith("/api/") || (typeof location !== "undefined" && u.startsWith(location.origin + "/api/"));
  if (!ehApi) return u;
  const t = (() => { try { return localStorage.getItem("token") || ""; } catch { return ""; } })();
  if (!t) return u;
  return u + (u.includes("?") ? "&" : "?") + "auth=" + encodeURIComponent(t);
}
function baixarArquivo(url: string) {
  try {
    const a = document.createElement("a");
    a.href = comAuth(url);
    a.download = (url.split("/").pop() || "arquivo").split("?")[0];
    a.target = "_blank";
    a.rel = "noreferrer";
    document.body.appendChild(a);
    a.click();
    a.remove();
  } catch { window.open(url, "_blank"); }
}
// Horários "de bater o olho e clicar" (horário comercial).
const HORAS_AG = ["07:00", "08:00", "09:00", "10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00", "17:00", "18:00"];
function ConvMini({ c, foto, colunas, onMover, onAbrir, onLembrete, onAgendar, onReativarIa, onFim, onSilenciar, pulsando, arrastando, selecionado, onPointerDown, onPointerMove, onPointerUp, onPointerCancel }: { c: AtendConversa; foto?: string; colunas?: AtendColuna[]; onMover?: (colId: string) => void; onAbrir: () => void; onLembrete?: () => void; onAgendar?: (quando: number | null, mensagem?: string) => void; onReativarIa?: () => void; onFim?: () => void; onSilenciar?: () => void; pulsando?: boolean; arrastando?: boolean; selecionado?: boolean; onPointerDown?: (e: RPointerEvent) => void; onPointerMove?: (e: RPointerEvent) => void; onPointerUp?: (e: RPointerEvent) => void; onPointerCancel?: (e: RPointerEvent) => void }) {
  const humano = c.estado === "atendimento-humano";
  const [agOpen, setAgOpen] = useState(false);
  const [agDia, setAgDia] = useState("");   // "YYYY-MM-DD"
  const [agHora, setAgHora] = useState(""); // "HH:MM"
  const [agMsg, setAgMsg] = useState("");   // mensagem própria (opcional)
  const [agRespostas, setAgRespostas] = useState<RespostaPronta[]>([]); // respostas prontas p/ escolher no agendamento
  useEffect(() => {
    if (!agOpen || agRespostas.length) return; // carrega só quando abre a telinha (e uma vez)
    Promise.allSettled([api.atendRespostasEmpresa(), api.atendRespostas()]).then(([e, m]) => {
      const emp = e.status === "fulfilled" ? e.value : [];
      const min = m.status === "fulfilled" ? m.value : [];
      setAgRespostas([...emp, ...min].filter((r) => r.texto.trim())); // só as que têm TEXTO (agendamento manda texto)
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agOpen]);
  // No card: nome da PESSOA em cima (quem está no WhatsApp) e, embaixo, o nome da LOJA.
  // Se só um dos dois existe, ele vira a linha de cima sozinho (sem duplicar embaixo).
  const pessoa = c.contato_nome || c.nome || telBonito(c.telefone);
  const loja = c.contato_nome && c.nome && c.nome !== c.contato_nome ? c.nome : "";
  const lembrete = !!c.lembrete;
  // Faixa colorida na lateral esquerda = cor da coluna onde o card está (só quando não está
  // piscando/lembrete, que já têm cor própria de destaque).
  const corColuna = colunas?.find((col) => col.id === c.coluna)?.cor;
  const cidadeUf = [c.cidade, c.uf].filter(Boolean).join("/");
  const linhaLoja = [loja, cidadeUf].filter(Boolean).join(" · ");
  // Prévia da última mensagem: reconhece áudio, imagem e documento pelo marcador que o sistema grava no texto.
  const pv = extrairIaNota(c.ultima_msg || "");
  const brutoPv = (pv.visivel || "").trim();
  const tipoPv: "audio" | "imagem" | "arquivo" | "" = /^🎤/.test(brutoPv) ? "audio" : /^📷/.test(brutoPv) || (!brutoPv && pv.iaNota) ? "imagem" : /^(📄|📎|📒)/.test(brutoPv) ? "arquivo" : "";
  const textoPv = tipoPv === "audio" ? (brutoPv.replace(/^🎤\s*/, "").replace(/^\(áudio\)$/i, "") || "Áudio")
    : tipoPv === "imagem" ? (brutoPv.replace(/^📷\s*/, "").replace(/^\(foto\)$/i, "") || "Foto")
    : tipoPv === "arquivo" ? (brutoPv.replace(/^(📄|📎|📒)\s*/, "") || "Documento") : brutoPv;
  const naIa = c.coluna === "ia-atende";
  const ultimoEm = [c.ultima_in_em, c.ultima_out_em].filter(Boolean).map(String).sort().pop() || c.atualizado_em;
  return (
    <div className={"fx-card ds-at-card" + (pulsando || lembrete ? " pulsando" : "") + (lembrete ? " lembrete" : "") + (selecionado ? " sel" : "")}
      style={arrastando ? { opacity: 0.5 } : undefined}
      onClick={onAbrir} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel}>
      <div className="ds-at-c1">
        <div className="conv-av" style={foto ? { backgroundImage: `url(${foto})`, backgroundSize: "cover", backgroundPosition: "center", color: "transparent" } : undefined}>{foto ? "" : iniciais(pessoa)}</div>
        <div className="ds-at-id">
          <div className="fx-nm" title={telBonito(c.telefone)}>{pessoa}</div>
          {linhaLoja && <div className="fx-sub" title={linhaLoja}>{loja ? <IcoAt n="loja" size={12} /> : null}{linhaLoja}</div>}
          {c.razao_social && c.razao_social.trim().toLowerCase() !== (c.nome || "").trim().toLowerCase() && <div className="fx-sub ds-cli-rz" title={c.razao_social}>Razão social: {c.razao_social}</div>}
        </div>
      </div>
      {onAgendar && agOpen && (() => {
        const hoje = dataLocalStr(Date.now()), amanha = dataLocalStr(Date.now() + 864e5);
        const ms = agDia && agHora ? new Date(`${agDia}T${agHora}`).getTime() : 0;
        const valido = !!ms && !isNaN(ms) && ms > Date.now();
        // Modal centralizado via PORTAL (renderiza no <body>): assim não é "cortado" por nenhum
        // ancestral com transform/overflow (o card/coluna), que antes prendia o position:fixed.
        return createPortal((
          <div onClick={(e) => { e.stopPropagation(); setAgOpen(false); }} onPointerDown={(e) => e.stopPropagation()}
            style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.45)", zIndex: 60, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
            <div onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}
              style={{ width: "100%", maxWidth: 340, padding: 14, border: "1px solid var(--line)", borderRadius: 12, background: "var(--card, #fff)", color: "var(--ink)", display: "grid", gap: 10, boxShadow: "0 12px 32px rgba(0,0,0,.3)" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div style={{ fontSize: 13.5, fontWeight: 700 }}>Quando a IA deve chamar {pessoa}?</div>
                <button onClick={() => setAgOpen(false)} title="Fechar"
                  style={{ background: "transparent", border: "none", color: "var(--muted)", cursor: "pointer", fontSize: 18, lineHeight: 1, padding: 2 }}>✕</button>
              </div>
              {/* Dia: atalhos Hoje/Amanhã + calendário simples pra outro dia */}
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                <button className={"at-chip" + (agDia === hoje ? " on" : "")} onClick={() => setAgDia(hoje)}>Hoje</button>
                <button className={"at-chip" + (agDia === amanha ? " on" : "")} onClick={() => setAgDia(amanha)}>Amanhã</button>
                <input className="at-dt" type="date" value={agDia} min={hoje} onChange={(e) => setAgDia(e.target.value)}
                  style={{ fontSize: 13, padding: "5px 7px", borderRadius: 8, border: "1px solid var(--line)", flex: 1, minWidth: 130 }} />
              </div>
              {/* Hora: é só clicar no horário */}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 5 }}>
                {HORAS_AG.map((h) => (
                  <button key={h} className={"at-chip" + (agHora === h ? " on" : "")} onClick={() => setAgHora(h)}>{h}</button>
                ))}
              </div>
              {/* Escolher uma RESPOSTA PRONTA: joga o texto dela no campo abaixo (dá pra editar depois). */}
              {agRespostas.length > 0 && (
                <select defaultValue="" onChange={(e) => { const r = agRespostas[Number(e.target.value)]; if (r) setAgMsg(r.texto); e.currentTarget.selectedIndex = 0; }}
                  style={{ width: "100%", fontSize: 13, padding: "7px 9px", borderRadius: 8, border: "1px solid var(--line)", background: "var(--bg-soft,#fff)", color: "var(--ink)", fontFamily: "inherit", boxSizing: "border-box" }}>
                  <option value="">Usar uma resposta pronta…</option>
                  {agRespostas.map((r, i) => <option key={i} value={i}>{r.titulo || r.texto.slice(0, 40)}</option>)}
                </select>
              )}
              {/* Mensagem própria (opcional): se vazio, a IA manda a saudação padrão */}
              <textarea lang="pt-BR" spellCheck value={agMsg} onChange={(e) => setAgMsg(e.target.value)} rows={3}
                placeholder="Mensagem (opcional). Use {nome} pra puxar o nome do cliente. Se deixar vazio, mando um bom dia/boa tarde automático."
                style={{ width: "100%", fontSize: 13, padding: "7px 9px", borderRadius: 8, border: "1px solid var(--line)", resize: "vertical", fontFamily: "inherit", background: "var(--bg-soft,#fff)", color: "var(--ink)", boxSizing: "border-box" }} />
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button disabled={!valido} onClick={() => { if (!valido) return; onAgendar(ms, agMsg.trim() || undefined); setAgOpen(false); }}
                  style={{ flex: 1, background: valido ? "#2563eb" : "#93c5fd", color: "#fff", border: "none", borderRadius: 8, padding: "9px", cursor: valido ? "pointer" : "default", fontSize: 13, fontWeight: 700 }}>
                  {valido ? `Chamar IA — ${agendadoLabel(ms)}` : "Escolha dia e horário"}</button>
                {c.agendado_ia && (
                  <button onClick={() => { onAgendar(null); setAgOpen(false); }}
                    style={{ background: "transparent", color: "#b91c1c", border: "1px solid #fca5a5", borderRadius: 8, padding: "9px 12px", cursor: "pointer", fontSize: 13 }}>Cancelar</button>
                )}
              </div>
            </div>
          </div>
        ), document.body);
      })()}
      {(textoPv || tipoPv) && (
        <div className="ds-at-c2" title={textoPv}>
          {tipoPv && <IcoAt n={tipoPv === "audio" ? "mic" : tipoPv === "imagem" ? "imagem" : "arquivo"} size={14} />}
          <span>{textoPv}</span>
        </div>
      )}
      <div className="ds-at-c3">
        <span className="ds-at-hr" title="Data e hora da última mensagem">{horaData(ultimoEm)}</span>
        {naIa && <span className="ds-at-tag" title="A IA (Big) está atendendo esta conversa">IA</span>}
        {c.agendado_ia ? <span className="ds-at-tag az" title={c.agendado_enviado ? "IA já chamou — aguardando o cliente responder" : `IA vai chamar em ${agendadoLabel(c.agendado_ia)}`}>Agendada</span> : null}
        {c.silenciado ? <span className="ds-at-tag mudo" title="Este card não pisca (silenciado)">Sem piscar</span> : null}
        <span className="sp" />
        <div className="ds-at-acs" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
          {onAgendar && (
            <button className={"ds-at-ab" + (c.agendado_ia ? " on" : "")} aria-label="Chamar IA"
              title={c.agendado_ia ? (c.agendado_enviado ? "IA já chamou — aguardando o cliente responder" : `IA vai chamar em ${agendadoLabel(c.agendado_ia)}`) : "Chamar IA: agendar uma saudação (bom dia/boa tarde) para um dia e horário"}
              onClick={(e) => { e.stopPropagation(); const base = c.agendado_ia || (Date.now() + 3600e3); setAgDia(dataLocalStr(base)); setAgHora(c.agendado_ia ? horaLocalStr(base) : "09:00"); setAgMsg(c.agendado_msg || ""); setAgOpen((v) => !v); }}><IcoAt n="relogio" size={16} /></button>
          )}
          {onLembrete && (
            <button className={"ds-at-ab" + (lembrete ? " alerta" : "")} aria-label="Lembrete"
              title={lembrete ? "Lembrete ativo — clique para tirar (o card para de pulsar)" : "Lembrar de falar com esse lead (deixa o card pulsando)"}
              onClick={(e) => { e.stopPropagation(); onLembrete(); }}><IcoAt n="sino" size={16} /></button>
          )}
          {onReativarIa && (
            <button className="ds-at-ab" aria-label="Ligar a IA" title="Ligar a Big (IA) nesta conversa: manda uma saudação e recomeça o atendimento automático."
              onClick={(e) => { e.stopPropagation(); onReativarIa(); }}><IcoAt n="robo" size={16} /></button>
          )}
          {onSilenciar && (
            <button className={"ds-at-ab" + (c.silenciado ? " mudo" : "")} aria-label="Piscar" title={c.silenciado ? "Voltar a piscar este card" : "Parar de piscar este card (silenciar)"}
              onClick={(e) => { e.stopPropagation(); onSilenciar(); }}><IcoAt n={c.silenciado ? "olho_off" : "olho"} size={16} /></button>
          )}
          {onFim && (
            <button className="ds-at-ab" aria-label="Finalizar atendimento" title="Finalizar: manda a conversa para 'Atendimento finalizado'."
              onClick={(e) => { e.stopPropagation(); onFim(); }}><IcoAt n="ok" size={16} /></button>
          )}
          {colunas && onMover && (
            <label className="ds-at-ab ds-at-mv" title="Mover para outra etapa">
              <IcoAt n="mover" size={16} />
              <select className="fx-mover-sel" aria-label="Mover para outra etapa" value="" onChange={(e) => { if (e.target.value) onMover(e.target.value); e.currentTarget.value = ""; }}>
                <option value="">Mover para…</option>
                {colunas.filter((col) => col.id !== c.coluna).map((col) => <option key={col.id} value={col.id}>{semEmoji(col.label)}</option>)}
              </select>
            </label>
          )}
        </div>
      </div>
    </div>
  );
}


// ── Conversa (thread estilo WhatsApp + contexto + ações do atendente) ──────────────
export function ConversaModal({ id, onFechar, onMudou, aviso }: { id: string; onFechar: () => void; onMudou: () => void; aviso?: ReactNode }) {
  const [menuCel, setMenuCel] = useState(false); // menu de três pontos do cabeçalho no celular
  const janela = useTelaDoCelular();
  const [d, setD] = useState<AtendConversaDetalhe | null>(null);
  const [texto, setTexto] = useState("");
  const [busy, setBusy] = useState(false);
  const [reps, setReps] = useState<Representante[]>([]);
  const [repSel, setRepSel] = useState("");
  const [usuarios, setUsuarios] = useState<Usuario[]>([]);
  const [setores, setSetores] = useState<{ id: string; nome: string; ativo?: number | boolean }[]>([]);
  const [setorOpen, setSetorOpen] = useState(false); // picker do botão "Enviar para um setor"
  const [respostas, setRespostas] = useState<RespostaPronta[]>([]);
  const [respEmpresa, setRespEmpresa] = useState<RespostaPronta[]>([]);
  const [mostrarResp, setMostrarResp] = useState(false);
  const [buscaResp, setBuscaResp] = useState("");            // busca no painel de respostas prontas
  const [filtroResp, setFiltroResp] = useState<"todas" | "empresa" | "minhas">("todas");   // filtro por origem
  const [gerenciarResp, setGerenciarResp] = useState(false);
  const [reservarOpen, setReservarOpen] = useState(false);   // picker de peça pra reservar pro cliente
  const [pecasRes, setPecasRes] = useState<ReservaPeca[]>([]);
  function abrirReservar() { setAnexoMenu(false); setReservarOpen(true); api.atendReservaPecas().then((r) => setPecasRes(r.pecas)).catch(() => {}); }
  async function reservarPeca(pecaId: string) {
    try {
      const r = await api.atendReservar({ peca_id: pecaId, conversa_id: id, telefone: d?.telefone, cliente_nome: d?.contato_nome || d?.nome || undefined });
      if (r.error) { dialog.alerta(r.error); return; }
      setReservarOpen(false);
      dialog.alerta("✅ Peça reservada pra este cliente! Entrou na fila (na ordem de chegada). Veja em 📋 Reservas.");
    } catch { dialog.alerta("Não consegui reservar agora."); }
  }
  const [arqRapidoOpen, setArqRapidoOpen] = useState(false);
  const [transfOpen, setTransfOpen] = useState(false); // picker do botão "Transferir para outro vendedor"
  // Histórico de compras do cliente (pedido, datas, valor, forma de pagamento): janela aberta pelo botão ao lado do Catálogo.
  const [histAberto, setHistAberto] = useState(false);
  const [hist, setHist] = useState<Awaited<ReturnType<typeof api.atendHistoricoCompras>> | null>(null);
  const [histErro, setHistErro] = useState("");
  function abrirHistorico() {
    setHistAberto(true); setHist(null); setHistErro("");
    api.atendHistoricoCompras(id).then(setHist).catch((e) => setHistErro((e as Error).message || "Não consegui carregar."));
  }
  // Cabeçalho da conversa: abre o cadastro do cliente e envia o acesso da loja (login + senha provisória) por WhatsApp.
  // Coloca no campo de mensagem o texto com o link de cadastro de cliente novo (você edita e envia).
  function colocarLinkCadastro() {
    const msg = "Para se cadastrar na Big Tricot, é só preencher seus dados neste link:\nhttps://pedidos.bigtricot.com.br/?cadastro=1";
    setTexto((t) => t.trim() ? (t.replace(/\s+$/, "") + "\n\n" + msg) : msg);
    setTimeout(() => { const t = inputRef.current; if (t) { t.focus(); ajustarAltura(); } }, 0);
  }
  async function abrirCadastroCliente() {
    try {
      const r = await api.atendClienteLigado(id);
      if (!r.ligado || !r.id) {
        if (await dialog.confirmar({ titulo: "Este contato ainda não tem cadastro", texto: "Quer colocar na mensagem o link para ele se cadastrar? Você confere o texto e envia.", okLabel: "Colocar o link" })) colocarLinkCadastro();
        return;
      }
      window.open("/clientes/" + encodeURIComponent(r.id), "_blank", "noopener");
    } catch (e) { dialog.erro("Cadastro", (e as Error).message || "Não consegui abrir."); }
  }
  async function enviarAcessoCatalogo() {
    try {
      const r = await api.atendClienteLigado(id);
      if (!r.ligado || !r.id) {
        if (await dialog.confirmar({ titulo: "Este contato ainda não tem cadastro", texto: "Quer colocar na mensagem o link para ele se cadastrar? Você confere o texto e envia.", okLabel: "Colocar o link" })) colocarLinkCadastro();
        return;
      }
      const tel = String(d?.telefone || "");
      if (!(await dialog.confirmar({ titulo: "Enviar acesso a " + (textoCliente({ ...(await api.clientesIdentidades().then((l) => l.find((x) => x.id === r.id)).catch(() => undefined)), cliente_nome: r.nome }) || "este cliente") + "?", texto: "Gera uma NOVA senha provisória (a atual deixa de valer) e envia o endereço da loja, o login e a senha por WhatsApp para " + telBonito(tel) + ". No primeiro acesso o cliente cria a própria senha.", okLabel: "Gerar e enviar" }))) return;
      const g = await api.acessosLojaGerarSenha("cliente", r.id);
      if (!(g.ok && g.senha)) { dialog.erro("Não consegui gerar a senha.", g.msg || g.error || ""); return; }
      const w = await api.acessosLojaEnviarWhats("cliente", r.id, tel, g.senha);
      if (w.ok) dialog.alerta("Acesso enviado por WhatsApp para " + telBonito(tel) + ".");
      else dialog.erro("A senha foi gerada, mas o WhatsApp não saiu.", (w.msg || "Confira a conexão do WhatsApp") + " Gere o acesso de novo em Acessos das lojas.");
    } catch (e) { dialog.erro("Enviar acesso", (e as Error).message || "Não consegui enviar."); }
  }
  const dataBr = (v: string) => { const m = String(v || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[3] + "/" + m[2] + "/" + m[1] : "—"; };
  const [ctxOpen, setCtxOpen] = useState(false); // no celular, os "Dados coletados" abrem numa aba que desliza (tipo "ver contato")
  const [anexoMenu, setAnexoMenu] = useState(false); // menu do clipe (📎): opções de anexo, como no WhatsApp
  const [movMenu, setMovMenu] = useState(false); // "Mover para coluna": submenu recolhível (deixa a tela limpa)
  const [emojiOpen, setEmojiOpen] = useState(false); // seletor de emojis (😊) do campo de mensagem
  // Agendar mensagem (mandar mais tarde) — reaproveita o agendamento do "Chamar IA": no horário, o
  // sistema envia a mensagem escolhida (se vazia, manda uma saudação da IA). Útil pra não mandar de madrugada.
  const [agOpen, setAgOpen] = useState(false);
  const [agDia, setAgDia] = useState("");
  const [agHora, setAgHora] = useState("09:00");
  const [agMsg, setAgMsg] = useState("");
  const [repEnvOpen, setRepEnvOpen] = useState(false); // picker "enviar contato pro representante"
  const [editDados, setEditDados] = useState(false);
  const [formD, setFormD] = useState({ contato_nome: "", nome: "", razao_social: "", setor: "", cnpj: "", cidade: "", uf: "", lojista: "" });
  const [respondendo, setRespondendo] = useState<{ id: string; texto: string } | null>(null);
  const [modo, setModo] = useState<"cliente" | "interno">("cliente");
  // Pular pra mensagem citada (igual ao WhatsApp): refs por id + destaque temporário.
  const msgRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [destacado, setDestacado] = useState<string | null>(null);
  function irParaMsg(mid?: string | null) {
    if (!mid) return;
    const el = msgRefs.current[mid];
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    setDestacado(mid);
    setTimeout(() => setDestacado((d) => (d === mid ? null : d)), 1800);
  }
  const fim = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const arqRef = useRef<HTMLInputElement>(null);
  const enviandoRef = useRef(false); // trava anti-duplicado (evita mandar o arquivo 2×)
  const carregandoRef = useRef(false); // evita empilhar o poll da conversa (rede lenta do tablet)
  // Mensagens que EU acabei de enviar e o servidor ainda não devolveu. O poll (5s) que chega no meio do envio
  // trazia a conversa SEM elas e a mensagem sumia ("piscava, apagava e voltava"); agora elas ficam até chegar a de verdade.
  const pendentesRef = useRef<AtendMensagem[]>([]);
  // Anexo: primeiro mostra uma PRÉVIA (com legenda) e só envia ao confirmar.
  const [anexo, setAnexo] = useState<{ file: File; url: string; ehImg: boolean; ehAudio: boolean } | null>(null);
  const [legendaAnexo, setLegendaAnexo] = useState("");
  const [recortando, setRecortando] = useState(false); // abre o recorte da imagem (igual ao WhatsApp)
  // Troca a imagem anexada pela versão recortada (revoga a prévia antiga pra não vazar memória).
  function aplicarRecorte(novo: File) {
    setAnexo((a) => { if (a?.url) URL.revokeObjectURL(a.url); return { file: novo, url: URL.createObjectURL(novo), ehImg: true, ehAudio: false }; });
    setRecortando(false);
  }
  function escolherAnexo(file: File) {
    if (!file) return;
    // Confere o TAMANHO já na escolha (antes de tentar subir). Arquivo grande demais era
    // recusado pela Cloudflare com "Erro 413" — confuso. Aqui o aviso é claro, com o tamanho.
    const MAX_MB = 40;
    if (file.size > MAX_MB * 1024 * 1024) {
      const mb = (file.size / 1024 / 1024).toFixed(1);
      dialog.alerta(`Esse arquivo tem ${mb} MB — acima do limite de ${MAX_MB} MB.\n\nPra CATÁLOGO, o melhor é enviar o LINK do catálogo (botão 📖), que abre na hora e não tem limite de tamanho.\n\nSe for outro arquivo, comprima o PDF (ex.: ilovepdf.com/pt/comprimir_pdf) e reenvie.`);
      if (arqRef.current) arqRef.current.value = "";
      return;
    }
    const ehImg = (file.type || "").startsWith("image/");
    const ehAudio = (file.type || "").startsWith("audio/");
    setAnexo((a) => { if (a?.url) URL.revokeObjectURL(a.url); return { file, url: (ehImg || ehAudio) ? URL.createObjectURL(file) : "", ehImg, ehAudio }; });
    // Se você já tinha digitado um texto no campo de mensagem, ele VIRA a legenda da foto/arquivo
    // (antes esse texto ficava esquecido no campo e não ia junto). Áudio não leva legenda.
    if (ehAudio) setLegendaAnexo("");
    else { setLegendaAnexo(texto.trim()); if (texto.trim()) setTexto(""); }
  }
  // Gravar áudio (nota de voz) pelo microfone. Grava com o MediaRecorder (confiável, NÃO derruba
  // pedaços do áudio — o método antigo, ScriptProcessor, picotava e o cliente reclamava que "cortava").
  // Depois converte pra WAV limpo (o WhatsApp não toca webm) via decodeAudioData → audioBufferParaWav.
  const [gravando, setGravando] = useState(false);
  const [gravSeg, setGravSeg] = useState(0); // cronômetro da gravação (segundos)
  const [processandoAudio, setProcessandoAudio] = useState(false); // convertendo o áudio (mostra "preparando…")
  const gravRef = useRef<{ rec: MediaRecorder; stream: MediaStream; chunks: BlobPart[]; mime: string } | null>(null);
  // Conta o tempo enquanto grava (mostra 0:07 do lado do botão). Zera ao parar.
  useEffect(() => {
    if (!gravando) { setGravSeg(0); return; }
    setGravSeg(0);
    const t = setInterval(() => setGravSeg((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [gravando]);
  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  async function iniciarGravacao() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      // Preferimos formatos que o WhatsApp TOCA direto (mp4/m4a, ogg/opus) ANTES do webm: assim, se a
      // conversão pra WAV falhar e cair no fallback (manda como gravou), o áudio ainda toca pro cliente.
      // No Chrome só o webm/opus é suportado — mas aí a conversão pra WAV (caminho normal) resolve.
      const tipos = ["audio/mp4", "audio/ogg;codecs=opus", "audio/webm;codecs=opus", "audio/webm"];
      const mime = tipos.find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) || "";
      const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
      rec.start(); // sem timeslice: entrega tudo de uma vez ao parar (menos chance de picotar)
      gravRef.current = { rec, stream, chunks, mime: rec.mimeType || mime || "audio/webm" };
      setGravando(true);
    } catch { dialog.alerta("Não consegui acessar o microfone. Autorize o microfone no navegador e tente de novo."); }
  }
  function pararGravacao() {
    const g = gravRef.current; gravRef.current = null; setGravando(false);
    if (!g) return;
    setProcessandoAudio(true);
    g.rec.onstop = async () => {
      let ctx: AudioContext | null = null;
      try {
        const blob = new Blob(g.chunks, { type: g.mime });
        if (blob.size < 200) throw new Error("vazio");
        const ab = await blob.arrayBuffer();
        const AC: typeof AudioContext = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        ctx = new AC();
        // Converter (decode + regravar WAV) é PESADO em tablet/celular fraco e o Safari às vezes
        // TRAVA no decode. Timeout de 15s: se demorar, cai no fallback (manda o áudio como gravou).
        const audioBuf = await Promise.race([
          ctx.decodeAudioData(ab.slice(0)),
          new Promise<AudioBuffer>((_, rej) => setTimeout(() => rej(new Error("timeout")), 15000)),
        ]);
        const wav = audioBufferParaWav(audioBuf);
        if (wav.byteLength <= 44) throw new Error("vazio");
        if (wav.byteLength > 40 * 1024 * 1024) {
          // Gravação longa: o WAV passou de 40MB (limite do envio). Em vez de PERDER o áudio, manda o
          // gravado (opus/mp4, bem mais leve). Melhor mandar comprimido do que jogar fora a gravação.
          const mm = (g.mime || "").toLowerCase();
          const ext = mm.includes("mp4") ? "m4a" : mm.includes("ogg") ? "ogg" : mm.includes("mpeg") ? "mp3" : "webm";
          escolherAnexo(new File([blob], `audio-${Date.now()}.${ext}`, { type: blob.type || "audio/webm" }));
          if (ext === "webm") dialog.alerta("⚠️ Áudio longo: enviei no formato leve, mas neste aparelho ele pode não tocar no WhatsApp do cliente. Se puder, grave pelo computador.");
        } else {
          escolherAnexo(new File([wav], `audio-${Date.now()}.wav`, { type: "audio/wav" }));
        }
      } catch {
        // FALLBACK (tablet/Safari): se a conversão travar/falhar, manda o áudio GRAVADO como veio
        // (comprimido, leve) — sem re-encodar. Melhor mandar assim do que travar/perder o áudio.
        try {
          const blob = new Blob(g.chunks, { type: g.mime });
          if (blob.size > 200) {
            const mm = (g.mime || "").toLowerCase();
            const ext = mm.includes("mp4") ? "m4a" : mm.includes("ogg") ? "ogg" : mm.includes("mpeg") ? "mp3" : "webm";
            escolherAnexo(new File([blob], `audio-${Date.now()}.${ext}`, { type: blob.type || "audio/webm" }));
            // webm é o único formato que o WhatsApp NÃO toca como nota de voz. Avisa (mesmo tocando aqui
            // na prévia, pode não tocar no celular do cliente) pra o atendente regravar pelo computador.
            if (ext === "webm") dialog.alerta("⚠️ Consegui gravar, mas neste aparelho o áudio pode NÃO tocar no WhatsApp do cliente.\n\nSe puder, grave pelo computador — lá ele sai no formato certo.");
          } else { dialog.alerta("Não consegui gravar o áudio. Tente de novo."); }
        } catch { dialog.alerta("Não consegui gravar o áudio. Tente de novo."); }
      } finally {
        try { ctx?.close(); } catch { /* ok */ }
        g.stream.getTracks().forEach((t) => t.stop());
        setProcessandoAudio(false);
      }
    };
    try { g.rec.stop(); } catch { g.stream.getTracks().forEach((t) => t.stop()); setProcessandoAudio(false); }
  }
  const uploadAbort = useRef<AbortController | null>(null); // pra o "Cancelar" ABORTAR o envio em andamento
  function cancelarAnexo() {
    if (uploadAbort.current) { try { uploadAbort.current.abort(); } catch { /* ok */ } uploadAbort.current = null; }
    if (anexo?.url) URL.revokeObjectURL(anexo.url);
    setAnexo(null); setLegendaAnexo(""); if (arqRef.current) arqRef.current.value = "";
    enviandoRef.current = false; setBusy(false); // destrava na hora, mesmo se estava enviando
  }
  async function confirmarAnexo() {
    if (!anexo || enviandoRef.current) return; // trava: não deixa mandar 2× (clique duplo / Enter)
    enviandoRef.current = true; setBusy(true);
    const ctrl = new AbortController(); uploadAbort.current = ctrl;
    try {
      const r = await api.atendEnviarArquivo(id, anexo.file, d?.responsavel || "Big Tricot", legendaAnexo.trim() || undefined, ctrl.signal);
      if (!r.enviado && r.motivo && r.motivo !== "desligado") dialog.alerta("Arquivo salvo na conversa, mas não foi enviado ao cliente: " + r.motivo);
      cancelarAnexo(); carregar(); onMudou();
    } catch (e) {
      if (!ctrl.signal.aborted) dialog.alerta("Não consegui enviar o arquivo: " + ((e as Error)?.message || "erro") + "\n\nSe o arquivo for muito grande (acima de 40MB), tente um menor.");
      // se foi cancelado pelo usuário (aborted), não mostra erro — o cancelarAnexo já limpou tudo.
    }
    finally {
      // Só destrava se ESTE envio ainda é o atual. Se o usuário cancelou este e já começou outro,
      // não podemos zerar a trava anti-duplicado do NOVO envio (senão dava pra reenviar 2×).
      if (uploadAbort.current === ctrl) { uploadAbort.current = null; setBusy(false); enviandoRef.current = false; }
    }
  }
  // Vários arquivos de uma vez: manda um por um (pula os que passam de 40MB).
  async function enviarVarios(files: File[]) {
    if (enviandoRef.current) return;
    const validos = files.filter((f) => f.size <= 40 * 1024 * 1024);
    const grandes = files.length - validos.length;
    if (!validos.length) { dialog.alerta("Todos os arquivos passam de 40 MB. Comprima e tente de novo."); return; }
    if (!(await dialog.confirmarTexto(`Enviar ${validos.length} arquivo(s) para o cliente?` + (grandes ? `\n\n(${grandes} ignorado(s) por passar de 40 MB)` : "")))) return;
    enviandoRef.current = true; setBusy(true);
    try {
      for (const f of validos) { try { await api.atendEnviarArquivo(id, f, d?.responsavel || "Big Tricot"); } catch { /* segue os próximos */ } }
      carregar(); onMudou();
    } finally { setBusy(false); enviandoRef.current = false; }
  }
  // Faz o campo de mensagem crescer na vertical conforme digita (até um limite).
  function ajustarAltura() { const t = inputRef.current; if (!t) return; t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight, 130) + "px"; }
  useEffect(() => { ajustarAltura(); }, [texto]);

  function abrirEdicaoDados() {
    setFormD({ contato_nome: d?.contato_nome || "", nome: d?.nome || "", razao_social: d?.razao_social || "", setor: d?.setor || "", cnpj: d?.cnpj || "", cidade: d?.cidade || "", uf: d?.uf || "", lojista: d?.lojista == null ? "" : String(d.lojista) });
    setEditDados(true);
  }
  async function salvarDados() {
    setBusy(true);
    try { await api.atendSalvarDados(id, formD); setEditDados(false); carregar(); onMudou(); }
    catch { dialog.alerta("Não consegui salvar os dados."); } finally { setBusy(false); }
  }
  // Varredura pelo CNPJ: busca nome/cidade/UF na BASE própria e razão social/situação na RECEITA.
  // Preenche só os campos vazios do formulário — depois é só Salvar.
  const [buscandoCnpj, setBuscandoCnpj] = useState(false);
  async function buscarPorCnpj() {
    const cnpj = formD.cnpj.replace(/\D/g, "");
    if (cnpj.length !== 14) { dialog.alerta("Digite o CNPJ completo (14 dígitos) antes de buscar."); return; }
    setBuscandoCnpj(true);
    try {
      const r = await api.atendConsultarCnpj(cnpj);
      if (!r.achou) { dialog.alerta(r.erro_rede ? "Não consegui consultar a Receita agora. Tente de novo em instantes." : "CNPJ não encontrado — nem na sua base, nem na Receita."); return; }
      setFormD((f) => ({ ...f, nome: f.nome || r.nome || "", razao_social: f.razao_social || r.razao_social || "", cidade: f.cidade || r.cidade || "", uf: f.uf || r.uf || "", lojista: f.lojista || "1" }));
      const onde = r.na_base ? "sua base de clientes" : "Receita Federal";
      const razao = r.razao_social ? "\nRazão social: " + r.razao_social : "";
      const rep = r.representante ? "\nRepresentante: " + r.representante : "";
      const sit = r.ativa === false ? "\n\n⚠️ Atenção: na Receita a empresa consta como " + (r.situacao || "INATIVA/BAIXADA") + "."
        : r.receita === "erro" ? "\n\nNão consegui consultar a Receita agora: a situação da empresa não foi conferida."
          : r.receita === "nao_achou" ? "\n\n⚠️ Este CNPJ não foi encontrado na Receita."
            : r.ativa ? "\nSituação na Receita: " + (r.situacao || "ATIVA") : "";
      dialog.alerta(`✓ Achei na ${onde}: ${r.nome || "(sem nome)"}${r.cidade ? " · " + r.cidade + "/" + (r.uf || "") : ""}${razao}${rep}${sit}\n\nConfira e clique em Salvar.`);
    } catch { dialog.alerta("Não consegui buscar agora. Tente de novo."); }
    finally { setBuscandoCnpj(false); }
  }
  // Botão de 1 clique: marca/desmarca o PERFIL lojista (revende/atacado). Com isso a Big trata
  // como lojista (informa preço, não manda pro "onde comprar") e foto/áudio dele vai direto pro
  // humano. Se já é cliente/comprou é outra coisa — isso vai no campo "Relação de compra".
  async function marcarLojista() {
    const novo = d?.lojista === 1 ? "0" : "1";
    setBusy(true);
    try { await api.atendSalvarDados(id, { lojista: novo }); carregar(); onMudou(); }
    catch { dialog.alerta("Não consegui marcar."); } finally { setBusy(false); }
  }

  function carregarRespostas() {
    api.atendRespostas().then(setRespostas).catch(() => {});
    api.atendRespostasEmpresa().then(setRespEmpresa).catch(() => {});
  }
  useEffect(() => { carregarRespostas(); }, []);
  // Escolher uma resposta pronta na conversa: se ela TEM anexo, ENVIA na hora (arquivo + texto como
  // legenda); se for só texto, joga no campo pra você revisar e mandar.
  // Agendar uma resposta pronta pra outra data/horário: fecha o painel e abre o "⏰ Agendar mensagem"
  // já com o texto preenchido (usa o MESMO fluxo de agendamento — data/hora + agendarMensagem).
  function agendarResposta(r: RespostaPronta) {
    setMostrarResp(false);
    const base = d?.agendado_ia || (Date.now() + 3600e3);
    setAgDia(dataLocalStr(base)); setAgHora(d?.agendado_ia ? horaLocalStr(base) : "09:00");
    setAgMsg(r.texto || "");
    setAgOpen(true);
  }
  async function escolherResposta(r: RespostaPronta) {
    setMostrarResp(false);
    if (r.arquivo_key) {
      if (!(await dialog.confirmarTexto(`Enviar "${r.titulo || r.arquivo_nome || "anexo"}" para o cliente agora?`))) return;
      setBusy(true);
      try { await api.atendEnviarResposta(id, { arquivo_key: r.arquivo_key, arquivo_nome: r.arquivo_nome, texto: r.texto, autor: d?.responsavel || "Big Tricot" }); carregar(); onMudou(); }
      catch { dialog.alerta("Não consegui enviar a resposta com anexo. Confira a conexão do WhatsApp."); }
      finally { setBusy(false); }
    } else {
      setTexto(r.texto);
    }
  }
  const [fotoPerfil, setFotoPerfil] = useState<string | null>(null);
  useEffect(() => { api.atendFotoPerfil(id).then((r) => setFotoPerfil(r.link)).catch(() => {}); }, [id]);
  const [colsAtend, setColsAtend] = useState<AtendColuna[]>([]);
  useEffect(() => { api.atendColunas().then((r) => setColsAtend(r.colunas)).catch(() => {}); }, []);
  async function moverColuna(colId: string) {
    setBusy(true);
    try { await api.atendMoverColuna(id, colId); carregar(); onMudou(); } finally { setBusy(false); }
  }
  // Status do cliente (Primeira compra / Compra recorrente / etc.) — marca à mão; vira selo no card.
  async function mudarStatusCliente(status: string) {
    setD((x) => (x ? { ...x, status_cliente: status || null } : x));   // otimista
    try { await api.atendStatusCliente(id, status); onMudou(); } catch { carregar(); }
  }
  function carregar() {
    if (carregandoRef.current) return; // não empilha requisição por cima da anterior (tablet lento)
    carregandoRef.current = true;
    api.atendConversa(id).then((c) => {
      // Junta as mensagens ainda "enviando" que o servidor não devolveu (casa por texto + horário recente).
      const usadas = new Set<string>();
      const faltam = pendentesRef.current.filter((pm) => {
        if (Date.now() - Number(String(pm.id).replace("tmp-", "")) > 120000) return false;
        const ja = c.mensagens.find((m) => m.direcao === "out" && m.texto === pm.texto && !usadas.has(String(m.id)) && Date.now() - new Date(String(m.criado_em).replace(" ", "T") + "Z").getTime() < 120000);
        if (ja) { usadas.add(String(ja.id)); return false; }
        return true;
      });
      pendentesRef.current = faltam;
      setD(faltam.length ? { ...c, mensagens: [...c.mensagens, ...faltam] } : c);
      setRepSel((s) => s || c.representante || "");
    }).catch(() => {}).finally(() => { carregandoRef.current = false; });
  }
  useEffect(() => { carregar(); const t = setInterval(carregar, 5000); return () => clearInterval(t); /* eslint-disable-next-line */ }, [id]);
  useEffect(() => { api.listarRepresentantes().then((r) => setReps(r.filter((x) => x.ativo))).catch(() => {}); }, []);
  useEffect(() => {
    const carregar = () => api.listarUsuarios().then((u) => setUsuarios(Array.isArray(u) ? u : [])).catch(() => {});
    carregar();
    // Revalida a lista a cada 3 min: pega quem foi inativado/liberado sem precisar recarregar a página.
    const t = setInterval(carregar, 180000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => { api.atendSetores().then((s) => setSetores(Array.isArray(s) ? s : [])).catch(() => {}); }, []);
  async function enviarSetor(setorId: string, nome: string) {
    if (busy) return;
    setBusy(true);
    try { await api.atendEnviarSetor(id, setorId); setSetorOpen(false); carregar(); onMudou(); dialog.alerta(`✓ Conversa enviada para o setor ${nome}. Ela cai em "Aguardando atendimento humano" e o pessoal do setor é avisado.`); }
    finally { setBusy(false); }
  }
  useEffect(() => { fim.current?.scrollIntoView(); }, [d?.mensagens.length]);

  // Funil (venda) trazido pra dentro da conversa.
  const [funil, setFunil] = useState<FunilCardDetalhe | null>(null);
  useEffect(() => { if (d?.card_id) api.funilCard(d.card_id).then(setFunil).catch(() => setFunil(null)); else setFunil(null); }, [d?.card_id]);
  async function moverEtapa(etapa: string) {
    if (!d?.card_id || !etapa) return;
    setBusy(true);
    try { await api.atualizarCard(d.card_id, { etapa }); setFunil(await api.funilCard(d.card_id)); onMudou(); } finally { setBusy(false); }
  }

  async function assumir() {
    const u = getUser();
    setBusy(true);
    try { await api.atendAssumir(id, u?.nome || "Atendente", false); carregar(); onMudou(); } finally { setBusy(false); }
  }
  async function transferir(nome: string) {
    if (!nome) return;
    // Transferir pra OUTRA pessoa = pendente (aparece pra ela em "Aguardando atendimento humano").
    // Escolher a si mesmo = assumir (vai direto pra "Em atendimento").
    const pendente = nome !== (getUser()?.nome || "");
    setBusy(true);
    try { await api.atendAssumir(id, nome, pendente); carregar(); onMudou(); } finally { setBusy(false); }
  }
  // Deixar SEM vendedor: a conversa fica sem dono e as mensagens saem como "Big Tricot".
  async function liberarResp() {
    setBusy(true);
    try { await api.atendLiberarResponsavel(id); carregar(); onMudou(); } finally { setBusy(false); }
  }
  // Puxar uma conversa que está com OUTRO vendedor para você (assume no seu nome e
  // vai direto pra "Em atendimento"). Escolher a si mesmo já não é "pendente".
  async function puxarParaMim() {
    const meu = getUser()?.nome; if (!meu || busy) return;
    await transferir(meu);
  }
  // Devolve a conversa pra Big (IA) — inverso do "assumir". A Big assume e, se houver uma
  // pergunta do cliente esperando, já responde agora; senão responde na próxima mensagem.
  async function devolverIa() {
    setBusy(true);
    try {
      const r = await api.atendIaAssumir(id);
      if (r && r.ia_ligada === false) dialog.alerta("A conversa voltou pra Big, mas a IA de atendimento está DESLIGADA em Configurações → Conexão. Ligue-a pra ela responder.");
      carregar(); onMudou();
    } catch { dialog.alerta("Não consegui devolver pra IA."); } finally { setBusy(false); }
  }
  // Menu de excluir mensagem (para mim / para todos).
  const [menuMsg, setMenuMsg] = useState<string | null>(null);
  const [imgZoom, setImgZoom] = useState<string | null>(null); // imagem aberta em tela cheia (lightbox)
  const [encMsgs, setEncMsgs] = useState<string[] | null>(null); // mensagem(ns) sendo encaminhada(s)
  const [selMode, setSelMode] = useState(false);                 // modo "selecionar várias pra encaminhar"
  const [selMsgs, setSelMsgs] = useState<Set<string>>(new Set());
  const toggleSelMsg = (mid: string) => setSelMsgs((s) => { const n = new Set(s); n.has(mid) ? n.delete(mid) : n.add(mid); return n; });
  const sairSelecao = () => { setSelMode(false); setSelMsgs(new Set()); };
  async function excluirMsg(msgId: string, paraTodos: boolean) {
    if (paraTodos && !(await dialog.confirmarTexto("Apagar esta mensagem PARA TODOS? Ela some também no WhatsApp do cliente."))) return;
    setMenuMsg(null); setBusy(true);
    try {
      const r = await api.atendExcluirMsg(id, msgId, paraTodos);
      if (paraTodos && r && r.revogada === false) dialog.alerta("Apaguei aqui no CRM, mas não consegui apagar no WhatsApp do cliente" + (r.motivo ? ` (${r.motivo})` : "") + ". Pode ser que já tenha passado o tempo que o WhatsApp permite apagar.");
      carregar(); onMudou();
    } catch { dialog.alerta("Não consegui excluir a mensagem."); } finally { setBusy(false); }
  }
  async function editarMsg(msgId: string, textoAtual: string) {
    const novo = (await dialog.perguntar("Corrigir a mensagem (o WhatsApp permite editar por ~15 min depois de enviada):", textoAtual));
    if (novo == null) return;
    const t = novo.trim();
    if (!t || t === textoAtual.trim()) { setMenuMsg(null); return; }
    setMenuMsg(null); setBusy(true);
    try {
      const r = await api.atendEditarMsg(id, msgId, t);
      if (r && r.editadoZap === false) dialog.alerta("Corrigi aqui no CRM, mas não consegui editar no WhatsApp do cliente" + (r.motivo ? ` (${r.motivo})` : "") + ". O WhatsApp só deixa editar por cerca de 15 minutos.");
      carregar(); onMudou();
    } catch { dialog.alerta("Não consegui editar a mensagem."); } finally { setBusy(false); }
  }
  async function reenviarMsg(msgId: string) {
    setMenuMsg(null); setBusy(true);
    try {
      const r = await api.atendReenviarMsg(id, msgId);
      if (!r.enviado) dialog.alerta("Ainda não consegui enviar" + (r.motivo ? ` (${r.motivo})` : "") + ".\n\nConfira se o WhatsApp está conectado (selo 🟢 verde lá em cima) e tente de novo.");
      carregar(); onMudou();
    } catch { dialog.alerta("Não consegui reenviar a mensagem."); } finally { setBusy(false); }
  }
  const [sugerindo, setSugerindo] = useState(false);
  async function sugerir() {
    setSugerindo(true);
    try { const r = await api.atendSugerir(id); setTexto(r.sugestao); }
    catch { dialog.alerta("Não consegui sugerir uma resposta agora."); }
    finally { setSugerindo(false); }
  }
  async function toggleNaoPerturbe() {
    if (!d) return;
    setBusy(true);
    try { await api.atendNaoPerturbe(id, !d.nao_perturbe); carregar(); onMudou(); } finally { setBusy(false); }
  }
  // Lembrete: deixa o card pulsando (amarelo) no quadro pra não esquecer de falar com o lead.
  async function toggleLembreteConv() {
    setBusy(true);
    try { await api.atendLembrete(id); carregar(); onMudou(); } finally { setBusy(false); }
  }
  // Silenciar: card não pisca e não toca som/aviso (bom pra grupo barulhento).
  async function toggleSilenciar() {
    setBusy(true);
    try { await api.atendSilenciar(id); carregar(); onMudou(); } finally { setBusy(false); }
  }
  const encerrado = !!d?.encerrado_em && (d.encerrado_em || "") >= (d.ultima_in_em || "");
  async function encerrar() {
    const estavaEncerrado = encerrado;
    setBusy(true);
    try {
      await api.atendEncerrar(id, getUser()?.nome, encerrado); onMudou();
      if (!estavaEncerrado) { onFechar(); return; }   // acabou de encerrar → fecha o card sozinho
      carregar();
    } finally { setBusy(false); }
  }
  // Catálogo: NÃO envia automático. Joga o texto (link + senha) no campo de mensagem pra você
  // EDITAR antes e mandar pelo botão de enviar normal. Se já tiver algo digitado, acrescenta embaixo.
  async function enviarCatalogo() {
    setBusy(true);
    try {
      const r = await api.atendCatalogoTexto(id);
      const cat = (r.texto || "").trim();
      if (!cat) { dialog.alerta("O catálogo ainda não está configurado (link/mensagem). Preencha em Configurações → Catálogo."); return; }
      setTexto((t) => t.trim() ? (t.replace(/\s+$/, "") + "\n\n" + cat) : cat);
      setTimeout(() => { const t = inputRef.current; if (t) { t.focus(); ajustarAltura(); } }, 0);
    } catch { dialog.alerta("Não consegui montar o texto do catálogo agora."); }
    finally { setBusy(false); }
  }
  async function autorizar() {
    const rep = repSel.trim();
    if (!rep) { dialog.alerta("Escolha o representante."); return; }
    if (!(await dialog.confirmarTexto(`Autorizar o encaminhamento para ${rep}? O cliente será avisado.`))) return;
    setBusy(true);
    try { await api.atendAutorizar(id, rep); carregar(); onMudou(); } finally { setBusy(false); }
  }
  async function enviar() {
    if (!texto.trim() || enviandoRef.current) return; // trava anti-duplicado: Enter 2-3× rápido mandava a MESMA msg várias vezes
    const msg = texto.trim();
    const respA = respondendo;
    // Manda em NOME do vendedor responsável (o cliente conhece ele). Só usa quem está logado
    // quando ainda NÃO tem responsável (aí quem responde primeiro assume).
    // Sem vendedor responsável, o cliente vê "Big Tricot" (não o nome do usuário logado).
    const autor = d?.responsavel || "Big Tricot";
    // OTIMISTA: LIMPA o campo e mostra a mensagem NA HORA; o envio vai por trás. Assim some o
    // "delay ao apertar Enter" E não corta a mensagem seguinte (antes o campo só limpava depois do
    // servidor responder — o texto novo que você já tinha digitado era apagado junto).
    enviandoRef.current = true;
    setTexto(""); setRespondendo(null);
    const tmpId = "tmp-" + Date.now();
    const agora = new Date().toISOString().slice(0, 19).replace("T", " ");
    const tmpMsg = { id: tmpId, direcao: "out", autor, tipo: "texto", texto: msg, responder_texto: respA?.texto || null, responder_id: respA?.id || null, status: "sending", criado_em: agora } as AtendMensagem;
    pendentesRef.current = [...pendentesRef.current, tmpMsg];
    setD((cur) => cur ? { ...cur, mensagens: [...cur.mensagens, tmpMsg] } : cur);
    setTimeout(() => fim.current?.scrollIntoView({ behavior: "smooth" }), 30);
    api.atendEnviar(id, { texto: msg, autor, responder_a: respA?.id })
      .then(() => { carregar(); onMudou(); })
      .catch(() => {
        pendentesRef.current = pendentesRef.current.filter((m) => m.id !== tmpId);
        // Falhou: tira a mensagem otimista e devolve o texto (só se o campo ainda estiver vazio, pra
        // não atropelar algo que a pessoa já começou a digitar).
        setD((cur) => cur ? { ...cur, mensagens: cur.mensagens.filter((m) => m.id !== tmpId) } : cur);
        setTexto((t) => t || msg); setRespondendo((r) => r || respA);
        dialog.alerta("Não consegui enviar a mensagem agora. Verifique a conexão e tente de novo (seu texto voltou pro campo).");
      })
      .finally(() => { enviandoRef.current = false; });
  }
  // Agendar mensagem: em vez de mandar agora, guarda pra enviar no dia/horário escolhido (mesmo
  // motor do "Chamar IA"). Se "mensagem" vazia, o sistema manda uma saudação da IA no horário.
  async function agendarMensagem(quando: number | null, mensagem?: string) {
    setBusy(true);
    try { await api.atendAgendarIa(id, quando, mensagem); setTexto(""); setAgOpen(false); carregar(); onMudou(); }
    catch { dialog.alerta("Não consegui agendar a mensagem agora. Verifique a conexão e tente de novo."); }
    finally { setBusy(false); }
  }
  // Envia o contato do cliente pro WhatsApp de um representante (ele atende pelo número dele).
  async function enviarRepresentante(repId: string) {
    setBusy(true);
    try {
      const r = await api.atendEnviarRepresentante(id, repId);
      if (r.error) { dialog.alerta(r.error); return; }
      setRepEnvOpen(false); carregar(); onMudou();
      dialog.alerta(`✓ Contato enviado pro representante ${r.representante}. Ele vai falar com o cliente pelo número dele.`);
    } catch { dialog.alerta("Não consegui enviar agora. Verifique a conexão e tente de novo."); }
    finally { setBusy(false); }
  }
  // Nota interna: recado da equipe DENTRO da conversa — o cliente NÃO recebe.
  async function enviarNota() {
    if (!texto.trim() || enviandoRef.current) return; // mesma trava anti-duplicado da mensagem
    enviandoRef.current = true; setBusy(true);
    try { await api.atendNota(id, { texto: texto.trim(), autor: getUser()?.nome || "Equipe" }); setTexto(""); carregar(); onMudou(); }
    catch { dialog.alerta("Não consegui salvar a nota agora. Tente de novo (seu texto continua no campo)."); }
    finally { setBusy(false); enviandoRef.current = false; }
  }
  // Insere o emoji no ponto do cursor (ou no fim) e mantém o foco no campo.
  function inserirEmoji(emo: string) {
    const el = inputRef.current;
    if (el) {
      const s = el.selectionStart ?? texto.length, e = el.selectionEnd ?? texto.length;
      const novo = texto.slice(0, s) + emo + texto.slice(e);
      setTexto(novo);
      requestAnimationFrame(() => { try { el.focus(); const p = s + emo.length; el.setSelectionRange(p, p); } catch { /* ok */ } });
    } else setTexto(texto + emo);
  }

  const humano = d?.estado === "atendimento-humano";
  const bloqueado = !!d?.bloqueado;
  // Colar um print (Ctrl+V): pega a imagem da área de transferência e abre a prévia.
  useEffect(() => {
    if (!humano || bloqueado) return;
    function onPaste(e: ClipboardEvent) {
      const items = e.clipboardData?.items; if (!items) return;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.type.startsWith("image/")) { const f = it.getAsFile(); if (f) { e.preventDefault(); escolherAnexo(f); return; } }
      }
    }
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [humano, bloqueado]);
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div ref={janela} className="modal-card at-modal" onClick={(e) => e.stopPropagation()}>
        <div className="at-thd">
          <button type="button" className="at-m at-m-voltar" onClick={onFechar} aria-label="Voltar para as conversas"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 6l-6 6 6 6" /></svg></button>
          <div className="at-av" style={fotoPerfil ? { backgroundImage: `url(${fotoPerfil})`, backgroundSize: "cover", backgroundPosition: "center", color: "transparent" } : undefined}>{fotoPerfil ? "" : iniciais(d?.nome || d?.contato_nome || d?.telefone)}</div>
          <div className="info" onClick={() => { if (window.matchMedia(CELULAR).matches) setCtxOpen(true); }}>
            <div className="nm">{d?.nome || d?.contato_nome || (d ? telBonito(d.telefone) : "…")}</div>
            <div className="sub">{d ? telBonito(d.telefone) : ""}{d?.cidade ? ` · ${d.cidade}/${d.uf || ""}` : ""}</div>
          </div>
          {d && <span className="at-chip" style={{ background: "#eef2ff", color: "#4338ca" }}>{d.coluna.replace(/-/g, " ")}</span>}
          {bloqueado && <span className="at-chip" style={{ background: "#fee2e2", color: "#b91c1c" }} title="Mensagens bloqueadas para este cliente">🚫 bloqueado</span>}
          {/* Catálogo ao lado: ler o que o cliente pediu e montar o pedido na mesma tela. */}
          {podeFuncao(getUser(), "pedido.criar") && (
            <button type="button" className="ds-btn ds-sm ds-sec" title="Abrir o Catálogo Interno ao lado da conversa" onClick={() => abrirCatalogoInterno().then((erro) => { if (erro) dialog.erro("Catálogo Interno", erro); })}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M14 4v16" /></svg>Catálogo ao lado
            </button>
          )}
          <button type="button" className="ds-btn ds-sm ds-sec" title="Ver todas as compras deste cliente" onClick={abrirHistorico}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v5h5" /><path d="M12 8v4l3 2" /></svg>Histórico de compras
          </button>
          <button type="button" className="ds-btn ds-sm ds-sec" title="Abrir o cadastro completo deste cliente em outra aba" onClick={abrirCadastroCliente}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="11" r="2" /><path d="M15 9h3M15 13h3M6 17c.6-1.5 1.8-2 3-2s2.4.5 3 2" /></svg>Cadastro
          </button>
          {podeFuncao(getUser(), "clientes.acessos") && (
            <button type="button" className="ds-btn ds-sm ds-sec" title="Gerar a senha provisória e enviar o acesso da loja por WhatsApp para este cliente" onClick={enviarAcessoCatalogo}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M21 2l-9.6 9.6" /><circle cx="7.5" cy="15.5" r="4.5" /><path d="M15 8l3 3 3-3-3-3" /></svg>Enviar acesso
            </button>
          )}
          {/* Celular: abre os "Dados coletados" (vendedor, funil, ações) numa aba que desliza. */}
          <button className="at-thd-info" onClick={() => setCtxOpen(true)} title="Dados do cliente" aria-label="Dados do cliente">ℹ️</button>
          <button className="modal-x" onClick={onFechar}>✕</button>
          {/* Celular: as ações secundárias ficam no menu de três pontos. */}
          <div className="at-m at-m-mais">
            <button type="button" onClick={() => setMenuCel((v) => !v)} aria-label="Mais opções" aria-expanded={menuCel}><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden><circle cx="12" cy="5" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="12" cy="19" r="2" /></svg></button>
            {menuCel && (<>
              <div className="at-m-fundo" onClick={() => setMenuCel(false)} />
              <div className="at-m-menu" role="menu">
                <button type="button" role="menuitem" onClick={() => { setMenuCel(false); setCtxOpen(true); }}>Dados do cliente e ações</button>
                {podeFuncao(getUser(), "pedido.criar") && <button type="button" role="menuitem" onClick={() => { setMenuCel(false); abrirCatalogoInterno().then((erro) => { if (erro) dialog.erro("Catálogo Interno", erro); }); }}>Abrir o catálogo</button>}
                {humano && d && d.coluna !== "efetuou-pedido" && <button type="button" role="menuitem" disabled={busy} onClick={() => { setMenuCel(false); moverColuna("efetuou-pedido"); }}>Cliente comprou (Efetuou pedido)</button>}
                {d && <p>Etapa: {d.coluna.replace(/-/g, " ")}{bloqueado ? " · mensagens bloqueadas" : ""}</p>}
              </div>
            </>)}
          </div>
        </div>
        {aviso}

        <div className="at-body">
          <div className="at-msgs">
            {d?.mensagens.map((m, i, arr) => {
              // Separador de DIA (estilo WhatsApp): mostra "Hoje / Ontem / data" quando muda o dia.
              const sep = (i === 0 || diaBrasilia(arr[i - 1].criado_em) !== diaBrasilia(m.criado_em))
                ? <div className="at-diasep"><span>{rotuloDia(m.criado_em)}</span></div> : null;
              const corpo = (
              m.tipo === "sistema"
                ? <div className="at-sys" key={m.id}>⚙️ {m.texto}</div>
                : m.tipo === "nota"
                ? <div className="at-nota" key={m.id}><span className="at-nota-hd">📝 {m.autor || "Equipe"} · nota interna (o cliente não vê)</span>{formatarMsg(m.texto)}<span className="at-tm">{hora(m.criado_em)}</span></div>
                : <div key={m.id} ref={(el) => { msgRefs.current[m.id] = el; }} className={"at-b " + (m.direcao === "in" ? "in" : "out") + (destacado === m.id ? " at-destaque" : "")} style={{ position: "relative", ...(selMode && selMsgs.has(m.id) ? { boxShadow: "0 0 0 2px #16a34a", borderRadius: 10 } : {}) }}>
                    {selMode && (
                      <button onClick={(e) => { e.stopPropagation(); toggleSelMsg(m.id); }} title="Selecionar para encaminhar" style={{ position: "absolute", top: -9, left: -9, width: 24, height: 24, borderRadius: "50%", border: "2px solid " + (selMsgs.has(m.id) ? "#16a34a" : "#94a3b8"), background: selMsgs.has(m.id) ? "#16a34a" : "#fff", color: "#fff", fontSize: 14, fontWeight: 800, lineHeight: 1, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 4, padding: 0 }}>{selMsgs.has(m.id) ? "✓" : ""}</button>
                    )}
                    {m.autor && m.direcao === "out" && (m.autor === "bot"
                      ? <div className="at-aut">🤖 Big (automático) · só você vê</div>
                      : <div className="at-aut" style={{ display: "flex", alignItems: "center", gap: 5 }}>
                          <span style={{ display: "inline-flex", width: 17, height: 17, borderRadius: "50%", background: corDoNome(m.autor), color: "#fff", fontSize: 8.5, fontWeight: 800, alignItems: "center", justifyContent: "center", flex: "0 0 auto" }}>{iniciais(m.autor)}</span>
                          {m.autor}
                        </div>)}
                    {m.responder_texto && (m.responder_id
                      ? <div className="at-quote at-quote-link" title="Ir para a mensagem" onClick={() => irParaMsg(m.responder_id)}>↪ {m.responder_texto}</div>
                      : <div className="at-quote">↪ {m.responder_texto}</div>)}
                    {m.arquivo_url
                      ? <>
                          {/\.(jpg|jpeg|png|gif|webp)$/i.test(m.arquivo_url)
                            ? <img src={comAuth(m.arquivo_url)} alt={m.texto || "imagem"} onClick={() => setImgZoom(comAuth(m.arquivo_url))} style={{ maxWidth: 220, maxHeight: 260, borderRadius: 8, display: "block", cursor: "zoom-in" }} />
                            : /\.(mp4|mov|3gp|m4v)$/i.test(m.arquivo_url)
                              ? <video controls preload="metadata" src={comAuth(m.arquivo_url)} style={{ maxWidth: 240, maxHeight: 300, borderRadius: 8, display: "block" }} />
                            : /\.(ogg|opus|mp3|m4a|wav|webm|aac|amr)$/i.test(m.arquivo_url)
                              ? <AudioMsg url={comAuth(m.arquivo_url)} />
                              : (() => {
                                  const raw = (m.texto || "").trim(); const i = raw.lastIndexOf("📎");
                                  const nome = ((i >= 0 ? raw.slice(i + 1) : raw).trim() || "arquivo");
                                  const pdf = /\.pdf($|[?#])/i.test(m.arquivo_url!) || /\.pdf$/i.test(nome);
                                  return <DocCard url={comAuth(m.arquivo_url)} nome={nome} pdf={pdf} />;
                                })()}
                          {/\.(jpg|jpeg|png|gif|webp|mp4|mov|3gp|m4v|ogg|opus|mp3|m4a|wav|webm|aac|amr)$/i.test(m.arquivo_url) && (m.texto || "").trim() && !/\.(jpg|jpeg|png|gif|webp|mp4|mov|3gp|m4v|ogg|opus|mp3|m4a|wav|webm|aac|amr|pdf|docx?|xlsx?|bin)$/i.test((m.texto || "").trim()) && !/^🎬 \(vídeo/.test((m.texto || "").trim()) && <div style={{ marginTop: 4 }}>{corpoMsg(m.texto)}</div>}
                        </>
                      : m.tipo === "arquivo" ? <span className="at-file">📒 {m.texto}</span> : corpoMsg(m.texto)}
                    <span className="at-tm">{hora(m.criado_em)}{m.direcao === "out" && m.autor !== "sistema" && m.status && (
                      m.status === "falha"
                        ? <span title="NÃO foi entregue ao cliente (WhatsApp recusou). Tente reenviar." style={{ marginLeft: 4, color: "#dc2626", fontWeight: 700 }}>⚠️ não entregue</span>
                        : <span title={m.status === "read" ? "Visto (lido)" : m.status === "delivered" ? "Entregue" : "Enviado"} style={{ marginLeft: 4, color: m.status === "read" ? "#34b7f1" : "#8696a0", fontWeight: 800, fontSize: 15, letterSpacing: "-1.5px" }}>{m.status === "sent" ? "✓" : "✓✓"}</span>
                    )}</span>
                    {m.direcao === "out" && m.status === "falha" && m.autor !== "sistema" && !m.arquivo_url && (m.texto || "").trim() && (
                      <button className="at-reply" title="Reenviar esta mensagem pro cliente" onClick={() => reenviarMsg(m.id)} style={{ color: "#dc2626", fontWeight: 700 }}>🔄 Reenviar</button>
                    )}
                    {humano && m.direcao === "in" && m.tipo !== "arquivo" && (m.texto || "").trim() && (
                      <button className="at-reply" title="Responder esta mensagem" onClick={() => setRespondendo({ id: m.id, texto: (extrairIaNota(m.texto).visivel || "foto").slice(0, 180) })}>↩︎</button>
                    )}
                    <button title="Excluir mensagem" onClick={() => setMenuMsg(menuMsg === m.id ? null : m.id)} style={{ position: "absolute", top: 3, right: 4, background: "rgba(148,163,184,.22)", border: 0, borderRadius: 6, cursor: "pointer", fontSize: 14, opacity: 0.9, lineHeight: 1, padding: "2px 5px", fontWeight: 800 }}>⋮</button>
                    {menuMsg === m.id && (
                      <div className="at-msgmenu">
                        <button onClick={() => { setRespondendo({ id: m.id, texto: (extrairIaNota(m.texto).visivel || (m.arquivo_url ? "arquivo" : "mensagem")).slice(0, 180) }); setMenuMsg(null); }}>↩️ Responder</button>
                        {m.arquivo_url && (
                          <button onClick={() => { baixarArquivo(m.arquivo_url!); setMenuMsg(null); }}>⤓ Baixar arquivo</button>
                        )}
                        {m.direcao === "out" && m.autor !== "sistema" && !m.arquivo_url && (m.texto || "").trim() && (
                          <button onClick={() => editarMsg(m.id, m.texto || "")}>✏️ Editar (corrigir erro)</button>
                        )}
                        <button onClick={() => { setEncMsgs([m.id]); setMenuMsg(null); }}>↪️ Encaminhar</button>
                        <button onClick={() => { setSelMode(true); setSelMsgs(new Set([m.id])); setMenuMsg(null); }}>☑️ Selecionar várias pra encaminhar</button>
                        {podeFuncao(getUser(), "crm.excluir_msg") && <button onClick={() => excluirMsg(m.id, false)}>🙈 Excluir para mim</button>}
                        {podeFuncao(getUser(), "crm.excluir_msg") && m.direcao === "out" && m.autor !== "sistema" && (
                          <button className="danger" onClick={() => excluirMsg(m.id, true)}>🗑 Excluir para todos</button>
                        )}
                        <button className="cancel" onClick={() => setMenuMsg(null)}>Cancelar</button>
                      </div>
                    )}
                  </div>
              );
              return <Fragment key={m.id}>{sep}{corpo}</Fragment>;
            })}
            <div ref={fim} />
          </div>

          <div className={"at-ctx" + (ctxOpen ? " aberto" : "")}>
            {/* Celular: barra de voltar pro chat (só aparece quando a aba está deslizada por cima). */}
            <button className="at-ctx-voltar" onClick={() => setCtxOpen(false)}>← Voltar pra conversa</button>
            <div className="at-block-h" style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span>Dados coletados</span>
              {d && !editDados && <button className="btn btn-soft" style={{ fontSize: 11, padding: "2px 8px" }} onClick={abrirEdicaoDados} title="Preencher/corrigir à mão">✏️ Editar</button>}
            </div>
            {editDados ? (
              <div style={{ display: "grid", gap: 7, marginBottom: 6 }}>
                <label className="fld" style={{ fontSize: 11.5 }}>Nome (pessoa)
                  <input value={formD.contato_nome} onChange={(e) => setFormD((f) => ({ ...f, contato_nome: e.target.value }))} placeholder="Nome de quem está no WhatsApp" />
                </label>
                <label className="fld" style={{ fontSize: 11.5 }}>Loja
                  <input value={formD.nome} onChange={(e) => setFormD((f) => ({ ...f, nome: e.target.value }))} placeholder="Nome da loja" />
                </label>
                <label className="fld" style={{ fontSize: 11.5 }}>Razão social
                  <input value={formD.razao_social} onChange={(e) => setFormD((f) => ({ ...f, razao_social: e.target.value }))} placeholder="Nome registrado no CNPJ" />
                </label>
                <label className="fld" style={{ fontSize: 11.5 }}>Setor
                  <select value={formD.setor} onChange={(e) => setFormD((f) => ({ ...f, setor: e.target.value }))}>
                    <option value="">—</option>
                    <option value="vendas">🛒 Vendas</option>
                    <option value="fiscal">💰 Fiscal / Financeiro</option>
                    <option value="estoque">📦 Estoque</option>
                    <option value="pcp">🏭 Produção (PCP)</option>
                  </select>
                </label>
                <label className="fld" style={{ fontSize: 11.5 }}>CNPJ
                  <input value={formD.cnpj} onChange={(e) => setFormD((f) => ({ ...f, cnpj: e.target.value }))} placeholder="00.000.000/0000-00" />
                </label>
                <button type="button" className="btn btn-soft" style={{ fontSize: 11.5, borderColor: "#bfdbfe", background: "#eff6ff", color: "#1d4ed8", fontWeight: 700 }} disabled={busy || buscandoCnpj} onClick={buscarPorCnpj}
                  title="Busca nome, cidade e UF pelo CNPJ — primeiro na sua base de clientes, senão na Receita Federal. Preenche os campos vazios; depois é só Salvar.">
                  {buscandoCnpj ? "🔎 Buscando…" : "🔎 Buscar dados pelo CNPJ"}
                </button>
                <label className="fld" style={{ fontSize: 11.5 }}>Lojista?
                  <select value={formD.lojista} onChange={(e) => setFormD((f) => ({ ...f, lojista: e.target.value }))}>
                    <option value="">— não sei —</option>
                    <option value="1">✅ Sim, é lojista</option>
                    <option value="0">🙅 Não (consumidor)</option>
                  </select>
                </label>
                <div style={{ display: "flex", gap: 6 }}>
                  <label className="fld" style={{ fontSize: 11.5, flex: 1 }}>Cidade
                    <input value={formD.cidade} onChange={(e) => setFormD((f) => ({ ...f, cidade: e.target.value }))} />
                  </label>
                  <label className="fld" style={{ fontSize: 11.5, width: 64 }}>UF
                    <input value={formD.uf} maxLength={2} onChange={(e) => setFormD((f) => ({ ...f, uf: e.target.value.toUpperCase() }))} style={{ textTransform: "uppercase" }} />
                  </label>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button className="btn btn-soft" style={{ flex: 1 }} disabled={busy} onClick={() => setEditDados(false)}>Cancelar</button>
                  <button className="kbtn go" style={{ flex: 1 }} disabled={busy} onClick={salvarDados}>Salvar</button>
                </div>
              </div>
            ) : (<>
              <div className="at-row"><span>Nome</span><b>{d?.contato_nome || "—"}</b></div>
              <div className="at-row"><span>Setor</span><b>{d?.setor ? (SETOR_EMOJI[d.setor] || "") + " " + d.setor : "—"}</b></div>
              <div className="at-row"><span>Loja</span><b>{d?.nome || "—"}</b></div>
              <div className="at-row"><span>Razão social</span><b>{d?.razao_social || "—"}</b></div>
              <div className="at-row"><span>CNPJ</span><b>{d?.cnpj || "—"}</b></div>
              <div className="at-row"><span>Lojista</span><b>{d?.lojista == null ? "—" : d.lojista ? "✅ sim" : "🙅 não"}</b></div>
              <div className="at-row"><span>Cidade</span><b>{[d?.cidade, d?.uf].filter(Boolean).join("/") || "—"}</b></div>
            </>)}
            {/* (Removidos a pedido: botão "Marcar como lojista" e o seletor de "Representante".) */}

            {/* (Desativado a pedido) O bloco "Aguardando autorização / Autorizar e conectar" do
                representante foi removido — as conversas não ficam mais aguardando autorização. */}

            {d?.pedidos_resumo && d.pedidos_resumo.qtd > 0 && (
              <div style={{ marginTop: 10, padding: "9px 11px", borderRadius: 8, background: "#f0fdf4", border: "1px solid #bbf7d0", fontSize: 12.5, color: "#166534" }}>
                <div style={{ fontWeight: 800, color: "#15803d", marginBottom: 3 }}>🛍️ Cliente da base</div>
                <div><b>{d.pedidos_resumo.qtd}</b> pedido(s) · <b>{d.pedidos_resumo.total.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}</b></div>
                {d.pedidos_resumo.ultima && <div className="muted">última compra: {new Date(d.pedidos_resumo.ultima + "T00:00:00").toLocaleDateString("pt-BR")}</div>}
              </div>
            )}
            {d?.card_id && (
              <div style={{ marginTop: 10, padding: "10px 12px", borderRadius: 10, border: "1px solid #a7f3d0", background: "#ecfdf5", color: "#065f46" }}>
                <div style={{ fontWeight: 800, fontSize: 12.5, marginBottom: 6 }}>🎯 Venda (Funil)</div>
                <select value={funil?.etapa || ""} onChange={(e) => moverEtapa(e.target.value)} disabled={busy} style={{ width: "100%", padding: "7px 9px", borderRadius: 8, border: "1px solid #6ee7b7", background: "#fff", color: "#065f46", fontWeight: 700 }}>
                  {ETAPAS_FUNIL.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                </select>
                {funil?.valor_estimado ? <div style={{ fontSize: 12.5, marginTop: 6 }}>💰 Valor estimado: <b>R$ {Number(funil.valor_estimado).toLocaleString("pt-BR")}</b></div> : null}
                {(() => { const t = funil?.tarefas?.find((x) => !x.feita); return t ? <div style={{ fontSize: 12, marginTop: 4 }}>📌 {t.titulo}{t.vence_em ? ` · vence ${t.vence_em.slice(8, 10)}/${t.vence_em.slice(5, 7)}` : ""}</div> : null; })()}
                <Link to="/funil" className="btn btn-soft" style={{ marginTop: 8, display: "block", textAlign: "center", fontSize: 12 }}>Abrir no funil completo →</Link>
              </div>
            )}
            {/* (Removido a pedido: seletor "Relação de compra".) */}
            {/* Vendedor responsável: mostra o nome de quem atende e deixa escolher/trocar direto aqui. */}
            <div style={{ marginTop: 10 }}>
              <div style={{ fontSize: 11, color: "var(--muted)", fontWeight: 800, marginBottom: 3 }}>🧑‍💼 Vendedor responsável</div>
              <select className={"at-sel" + (d?.responsavel ? " on" : "")} value={d?.responsavel || ""} onChange={(e) => { if (e.target.value === "__big") liberarResp(); else if (e.target.value) transferir(e.target.value); }} disabled={busy}>
                <option value="">— escolher vendedor —</option>
                <option value="__big">🏷️ Big Tricot (sem vendedor)</option>
                {/* Só quem usa o atendimento (tem o acesso "Atendimento"). Admin sempre entra.
                    Mantém o responsável atual visível mesmo que ele não esteja nessa lista. */}
                {d?.responsavel && !usuarios.some((u) => u.nome === d?.responsavel && !u.bloqueado && pode(u, "atendimento")) && <option value={d?.responsavel || ""}>{d?.responsavel}</option>}
                {usuarios.filter((u) => !u.bloqueado && pode(u, "atendimento")).map((u) => <option key={u.usuario} value={u.nome}>{u.nome}</option>)}
              </select>
            </div>
            {/* Botão dedicado de TRANSFERIR: manda a conversa pra outro vendedor (cai na fila
                "Aguardando atendimento humano" dele, piscando, pra ele pegar). */}
            {podeFuncao(getUser(), "crm.transferir") && <button className="btn btn-soft" style={{ marginTop: 8, width: "100%", fontSize: 12.5, borderColor: "#bfdbfe", background: "#eff6ff", color: "#1d4ed8", fontWeight: 700 }} disabled={busy} onClick={() => setTransfOpen((v) => !v)} title="Transferir esta conversa para outro vendedor — cai na fila 'Aguardando atendimento humano' dele.">
              🔄 Transferir para outro vendedor
            </button>}
            {transfOpen && (
              <div style={{ marginTop: 6, border: "1px solid var(--line)", borderRadius: 10, padding: 6, display: "flex", flexDirection: "column", gap: 4, maxHeight: 240, overflowY: "auto" }}>
                {usuarios.filter((u) => u.nome !== d?.responsavel && !u.bloqueado && pode(u, "atendimento")).map((u) => (
                  <button key={u.usuario} className="btn btn-soft" style={{ fontSize: 12.5, textAlign: "left", padding: "7px 10px" }} disabled={busy}
                    onClick={async () => { await transferir(u.nome); setTransfOpen(false); dialog.alerta(`✓ Conversa transferida para ${u.nome}. Ela aparece pra ${u.nome} em "Aguardando atendimento humano".`); }}>
                    👤 {u.nome}
                  </button>
                ))}
                {usuarios.filter((u) => u.nome !== d?.responsavel && !u.bloqueado && pode(u, "atendimento")).length === 0 && <div className="muted" style={{ fontSize: 12, padding: "4px 6px" }}>Nenhum outro atendente disponível. (Libere o acesso "Atendimento" ao usuário em Configurar.)</div>}
              </div>
            )}
            {/* PUXAR PARA MIM: aparece quando a conversa está com OUTRO vendedor. Assume no
                seu nome e vai direto pra "Em atendimento". */}
            {d?.responsavel && d.responsavel !== (getUser()?.nome || "") && podeFuncao(getUser(), "crm.assumir") && (
              <button className="btn btn-soft" style={{ marginTop: 8, width: "100%", fontSize: 12.5, borderColor: "#bbf7d0", background: "#f0fdf4", color: "#15803d", fontWeight: 700 }} disabled={busy} onClick={puxarParaMim}
                title={`Puxar esta conversa de ${d.responsavel} para você (assume no seu nome e vai direto para "Em atendimento").`}>
                ⤵️ Puxar a conversa para mim
              </button>
            )}
            {/* ENVIAR PARA UM SETOR (Fiscal, Financeiro, PCP…): cai na fila e avisa o setor. */}
            <button className="btn btn-soft" style={{ marginTop: 8, width: "100%", fontSize: 12.5, borderColor: "#fde68a", background: "#fffbeb", color: "#b45309", fontWeight: 700 }} disabled={busy} onClick={() => setSetorOpen((v) => !v)}
              title="Enviar esta conversa para um setor inteiro (ex.: Fiscal). Cai na fila 'Aguardando atendimento humano' e avisa o pessoal do setor.">
              🏢 Enviar para um setor
            </button>
            {setorOpen && (
              <div style={{ marginTop: 6, border: "1px solid var(--line)", borderRadius: 10, padding: 6, display: "flex", flexDirection: "column", gap: 4, maxHeight: 240, overflowY: "auto" }}>
                {setores.filter((s) => s.ativo !== 0 && s.ativo !== false).map((s) => (
                  <button key={s.id} className="btn btn-soft" style={{ fontSize: 12.5, textAlign: "left", padding: "7px 10px" }} disabled={busy}
                    onClick={() => enviarSetor(s.id, s.nome)}>
                    🏢 {s.nome}
                  </button>
                ))}
                {setores.filter((s) => s.ativo !== 0 && s.ativo !== false).length === 0 && <div className="muted" style={{ fontSize: 12, padding: "4px 6px" }}>Nenhum setor cadastrado. Crie em "Setores do Atendimento".</div>}
              </div>
            )}
            {/* Mover pra outra coluna do quadro (lendo a conversa, você decide pra onde vai).
               Lista de botões (um embaixo do outro) — vê todas as colunas de uma vez e clica direto. */}
            <div style={{ marginTop: 10 }}>
              {/* Cabeçalho clicável: mostra a coluna atual e ABRE/FECHA a lista. Recolhido por padrão
                 pra não poluir a tela (são muitas colunas). */}
              {(() => { const colAtual = colsAtend.find((x) => x.id === d?.coluna); return (
              <button type="button" onClick={() => setMovMenu((v) => !v)}
                style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", textAlign: "left", padding: "7px 10px", borderRadius: 8, border: "1px solid var(--border, #e5e7eb)", background: "var(--card, #fff)", color: "inherit", fontSize: 12.5, fontWeight: 700, cursor: "pointer" }}>
                <span style={{ fontSize: 11, fontWeight: 800 }}>↔️</span>
                <span style={{ flex: 1, display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                  {colAtual
                    ? <><span className="fx-dot" style={{ background: colAtual.cor || "#94a3b8", flex: "0 0 auto" }} /><span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{colAtual.label}</span></>
                    : <span style={{ color: "var(--muted)" }}>Mover para coluna</span>}
                </span>
                <span style={{ fontSize: 10, color: "var(--muted)", display: "inline-block", transform: movMenu ? "rotate(180deg)" : "none", transition: "transform .15s" }}>▼</span>
              </button>
              ); })()}
              {movMenu && (
                <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 4 }}>
                  <button type="button" className="at-colbtn" disabled={busy} onClick={() => { moverColuna(""); setMovMenu(false); }}
                    style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", textAlign: "left", padding: "7px 10px", borderRadius: 8, border: "1px solid var(--border, #e5e7eb)", background: "var(--card, #fff)", color: "inherit", fontSize: 12.5, fontWeight: 600, cursor: busy ? "default" : "pointer" }}>
                    <span style={{ fontSize: 13 }}>🔄</span>
                    <span style={{ flex: 1 }}>Automático (segue o estado da conversa)</span>
                  </button>
                  {colsAtend.map((x) => {
                    const atual = x.id === d?.coluna;
                    return (
                      <button type="button" key={x.id} className="at-colbtn" disabled={busy || atual} onClick={() => { moverColuna(x.id); setMovMenu(false); }}
                        style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", textAlign: "left", padding: "7px 10px", borderRadius: 8, border: atual ? "1px solid #1f7a53" : "1px solid var(--border, #e5e7eb)", background: atual ? "#ecfdf5" : "var(--card, #fff)", color: atual ? "#065f46" : "inherit", fontSize: 12.5, fontWeight: atual ? 800 : 600, cursor: (busy || atual) ? "default" : "pointer" }}>
                        <span className="fx-dot" style={{ background: x.cor || "#94a3b8", flex: "0 0 auto" }} />
                        <span style={{ flex: 1 }}>{x.label}</span>
                        {atual && <span style={{ fontSize: 11, fontWeight: 800 }}>✓ aqui</span>}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            {podeFuncao(getUser(), "crm.encerrar") && <button className="btn btn-soft" style={{ marginTop: 8, width: "100%", fontSize: 12.5, fontWeight: 700, borderColor: encerrado ? "#a7f3d0" : "#1f7a53", background: encerrado ? "#ecfdf5" : "#1f7a53", color: encerrado ? "#065f46" : "#fff" }} disabled={busy} onClick={encerrar} title="Marca o atendimento como resolvido (para de piscar). NÃO envia nada ao cliente.">
              {encerrado ? "✅ Encerrado — reabrir" : "✅ Encerrar atendimento"}
            </button>}
            {(humano || d?.responsavel) && (
              <button className="btn btn-soft" style={{ marginTop: 8, width: "100%", fontSize: 12.5, borderColor: "#ddd6fe", background: "#f5f3ff", color: "#6d28d9", fontWeight: 700 }} disabled={busy} onClick={devolverIa} title="A Big (IA) assume a conversa: se houver uma pergunta do cliente esperando, ela já responde agora; senão, responde a próxima mensagem.">
                🤖 Big (IA) assume e responde
              </button>
            )}
            <button className="btn btn-soft" style={{ marginTop: 8, width: "100%", fontSize: 12.5, ...(d?.lembrete ? { borderColor: "#eab308", background: "#fffbeb", color: "#854d0e", fontWeight: 700 } : {}) }} disabled={busy} onClick={toggleLembreteConv} title="Deixa o card pulsando (amarelo) no quadro pra você lembrar de falar com esse lead.">
              {d?.lembrete ? "🔔 Lembrete ativo — tirar (para de pulsar)" : "🔔 Lembrar de falar (deixa o card pulsando)"}
            </button>
            <button className="btn btn-soft" style={{ marginTop: 8, width: "100%", fontSize: 12.5, ...(d?.silenciado ? { borderColor: "#94a3b8", background: "#f1f5f9", color: "#475569", fontWeight: 700 } : {}) }} disabled={busy} onClick={toggleSilenciar} title="O card para de PISCAR (mas você continua sendo avisado com som quando o cliente escreve). Em grupo, também tira o som.">
              {d?.silenciado
                ? ((d?.origem === "grupo" || d?.estado === "grupo") ? "🔕 Grupo silenciado — reativar" : "🔕 Não pisca — voltar a piscar")
                : ((d?.origem === "grupo" || d?.estado === "grupo") ? "🔕 Silenciar este grupo" : "🔕 Parar de piscar este card")}
            </button>
            <button className="btn btn-soft" style={{ marginTop: 8, width: "100%", fontSize: 12.5 }} disabled={busy} onClick={toggleNaoPerturbe} title="Para/retoma as mensagens automáticas para este cliente">
              {d?.nao_perturbe ? "🔕 Automáticas pausadas — retomar" : "🔔 Pausar mensagens automáticas"}
            </button>
          </div>
        </div>

        <div className="at-compose" style={{ position: "relative" }}>
          {/* Prévia do anexo (foto colada ou escolhida) com legenda antes de enviar */}
          {anexo && (
            <div className="at-anexo-previa" style={{ position: "absolute", left: 8, right: 8, bottom: "100%", marginBottom: 8, background: "var(--card,#fff)", border: "1px solid var(--line,#e2e8f0)", borderRadius: 12, boxShadow: "0 12px 32px #0002", padding: 12, zIndex: 26 }}>
              <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
                {anexo.ehImg
                  ? <img src={anexo.url} alt="prévia" style={{ maxWidth: 130, maxHeight: 130, borderRadius: 8, objectFit: "cover" }} />
                  : anexo.ehAudio
                    ? <audio controls src={anexo.url} style={{ width: 210 }} />
                    : <div className="at-file" style={{ padding: "10px 12px", background: "var(--bg-soft,#f1f5f9)", borderRadius: 8 }}>📎 {anexo.file.name}</div>}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 12.5, marginBottom: 4 }}>Enviar {anexo.ehImg ? "imagem" : anexo.ehAudio ? "áudio" : "arquivo"} para o cliente</div>
                  {!anexo.ehAudio && <textarea lang="pt-BR" spellCheck placeholder="Escreva uma legenda (opcional)…" value={legendaAnexo} onChange={(e) => setLegendaAnexo(e.target.value)} rows={2} autoFocus
                    onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); confirmarAnexo(); } }}
                    style={{ width: "100%", resize: "vertical", fontFamily: "inherit", fontSize: 13 }} />}
                </div>
              </div>
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 8 }}>
                {anexo.ehImg && <button className="btn btn-soft" disabled={busy} onClick={() => setRecortando(true)} title="Recortar a imagem antes de enviar">✂️ Recortar</button>}
                <button className="btn btn-soft" onClick={cancelarAnexo}>Cancelar</button>
                <button className="kbtn go" disabled={busy} onClick={confirmarAnexo}>{busy ? "Enviando…" : "📤 Enviar"}</button>
              </div>
            </div>
          )}
          {recortando && anexo?.ehImg && (
            <RecortarImagemModal file={anexo.file} url={anexo.url} onCancelar={() => setRecortando(false)} onAplicar={aplicarRecorte} />
          )}
          {/* Painel de respostas prontas: flutuante À DIREITA, acima do campo — a conversa continua
              visível à esquerda. Busca + filtros + cards com prévia. Clicar coloca no campo (escolherResposta). */}
          {mostrarResp && humano && (
            <div style={{ position: "absolute", right: 8, bottom: "calc(100% + 8px)", width: "min(420px, calc(100% - 16px))", maxHeight: "70vh", display: "flex", flexDirection: "column", background: "var(--card,#fff)", border: "1px solid var(--line,#e2e8f0)", borderRadius: 14, boxShadow: "0 16px 40px #0004", zIndex: 20, overflow: "hidden" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "10px 12px 8px" }}>
                <b style={{ fontSize: 13.5, color: "var(--ink)" }}>Respostas prontas</b>
                <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <button title="Gerenciar respostas" onClick={() => { setMostrarResp(false); setGerenciarResp(true); }} style={{ background: "transparent", border: 0, cursor: "pointer", fontSize: 12, color: "var(--muted)", padding: "2px 6px", borderRadius: 6 }}>⚙️ Gerenciar</button>
                  <button title="Fechar" onClick={() => setMostrarResp(false)} style={{ background: "transparent", border: 0, cursor: "pointer", fontSize: 17, lineHeight: 1, color: "var(--muted)", padding: "0 2px" }}>✕</button>
                </div>
              </div>
              <div style={{ padding: "0 12px 8px" }}>
                <input autoFocus value={buscaResp} onChange={(e) => setBuscaResp(e.target.value)} placeholder="🔎 Buscar resposta…" style={{ width: "100%", fontSize: 13 }} />
                <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
                  {([["todas", "Todas"], ["empresa", "📌 Da empresa"], ["minhas", "🙋 Minhas"]] as const).map(([f, lb]) => (
                    <button key={f} onClick={() => setFiltroResp(f)} style={{ cursor: "pointer", fontSize: 11.5, fontWeight: 700, padding: "4px 10px", borderRadius: 999, border: "1px solid " + (filtroResp === f ? "#4f46e5" : "var(--line)"), background: filtroResp === f ? "#4f46e5" : "transparent", color: filtroResp === f ? "#fff" : "var(--muted)" }}>{lb}</button>
                  ))}
                </div>
              </div>
              <div style={{ flex: 1, overflowY: "auto", padding: "4px 12px 12px" }}>
                {(() => {
                  const q = buscaResp.trim().toLowerCase();
                  const bate = (r: RespostaPronta) => !q || (r.titulo || "").toLowerCase().includes(q) || (r.texto || "").toLowerCase().includes(q);
                  const emp = filtroResp === "minhas" ? [] : respEmpresa.filter(bate);
                  const min = filtroResp === "empresa" ? [] : respostas.filter(bate);
                  const card = (r: RespostaPronta, key: string) => (
                    <div key={key} style={{ marginBottom: 8, borderRadius: 10, border: "1px solid var(--line)", background: "var(--bg-soft,#f8fafc)", overflow: "hidden" }}>
                      <button onClick={() => escolherResposta(r)} title={r.arquivo_key ? "Envia o anexo + texto pro cliente" : "Coloca no campo — você edita e envia"}
                        style={{ display: "block", width: "100%", textAlign: "left", padding: "10px 12px 6px", border: 0, background: "transparent", cursor: "pointer" }}>
                        <div style={{ fontWeight: 700, fontSize: 12.5, color: "var(--ink)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.arquivo_key ? "📎 " : ""}{r.titulo || "(sem título)"}</div>
                        <div className="muted2" style={{ fontSize: 11.5, marginTop: 3, lineHeight: 1.35, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{r.texto || (r.arquivo_key ? (r.arquivo_nome || "anexo") : "")}</div>
                      </button>
                      <div style={{ display: "flex", gap: 6, padding: "0 10px 8px" }}>
                        <button onClick={() => escolherResposta(r)} style={{ cursor: "pointer", fontSize: 11, fontWeight: 700, padding: "4px 10px", borderRadius: 8, border: "1px solid #c7d2fe", background: "#eef2ff", color: "#4338ca" }}>Usar agora</button>
                        {!r.arquivo_key && <button onClick={() => agendarResposta(r)} title="Programar esta resposta pra outra data/horário" style={{ cursor: "pointer", fontSize: 11, fontWeight: 700, padding: "4px 10px", borderRadius: 8, border: "1px solid var(--line)", background: "transparent", color: "var(--muted)" }}>⏰ Agendar</button>}
                      </div>
                    </div>
                  );
                  if (respEmpresa.length === 0 && respostas.length === 0)
                    return <div className="muted2" style={{ padding: "12px 2px", fontSize: 12.5 }}>Nenhuma resposta salva. Clique em <b>⚙️ Gerenciar</b> para criar.</div>;
                  if (emp.length === 0 && min.length === 0)
                    return <div className="muted2" style={{ padding: "12px 2px", fontSize: 12.5 }}>Nada encontrado pra “{buscaResp}”.</div>;
                  return (<>
                    {emp.length > 0 && filtroResp === "todas" && <div className="muted2" style={{ fontSize: 10.5, fontWeight: 800, textTransform: "uppercase", letterSpacing: .3, margin: "2px 0 6px" }}>📌 Da empresa</div>}
                    {emp.map((r, i) => card(r, "e" + i))}
                    {min.length > 0 && filtroResp === "todas" && <div className="muted2" style={{ fontSize: 10.5, fontWeight: 800, textTransform: "uppercase", letterSpacing: .3, margin: "8px 0 6px" }}>🙋 Minhas</div>}
                    {min.map((r, i) => card(r, "m" + i))}
                  </>);
                })()}
              </div>
            </div>
          )}
          {respondendo && humano && (
            <div style={{ position: "absolute", left: 8, right: 8, bottom: "100%", marginBottom: 6, display: "flex", alignItems: "center", gap: 8, background: "var(--bg-soft,#f1f5f9)", borderLeft: "3px solid #16a34a", borderRadius: 8, padding: "6px 10px", zIndex: 15 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: "#16a34a" }}>↪ Respondendo</div>
                <div className="muted2" style={{ fontSize: 12, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{respondendo.texto}</div>
              </div>
              <button onClick={() => setRespondendo(null)} title="Cancelar resposta" style={{ flexShrink: 0, display: "inline-flex", alignItems: "center", gap: 5, border: "1px solid #d1d5db", background: "#fff", color: "#475569", borderRadius: 8, padding: "5px 10px", fontSize: 12, fontWeight: 700, cursor: "pointer", lineHeight: 1 }}>✕ Cancelar</button>
            </div>
          )}
          {/* Input de arquivo ÚNICO — fica sempre no DOM pra os dois modos (robô e humano) acionarem. */}
          <input ref={arqRef} type="file" multiple accept="image/*,audio/*,application/pdf,.pdf,.doc,.docx,.xls,.xlsx,.xml,.csv,.txt,.zip,text/xml,application/xml" style={{ display: "none" }} onChange={(e) => { const fs = Array.from(e.target.files || []); if (fs.length === 1) escolherAnexo(fs[0]); else if (fs.length > 1) enviarVarios(fs); e.currentTarget.value = ""; }} />
          {/* Alternar: falar com o CLIENTE (WhatsApp) ou deixar NOTA INTERNA (só a equipe vê) */}
          <div className="at-modos" style={{ flexBasis: "100%", display: "flex", gap: 6, marginBottom: 4 }}>
            <button className="at-modo-pill" style={modo === "cliente" ? { background: "#25d366", color: "#fff", borderColor: "#25d366" } : {}} onClick={() => setModo("cliente")}>💬 Cliente</button>
            {podeFuncao(getUser(), "crm.nota") && <button className="at-modo-pill" style={modo === "interno" ? { background: "#f59e0b", color: "#fff", borderColor: "#f59e0b" } : {}} onClick={() => setModo("interno")}>📝 Nota interna</button>}
          </div>
          {modo === "cliente" && bloqueado
            ? <div style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", flexWrap: "wrap", background: "#fef2f2", border: "1px solid #fecaca", color: "#b91c1c", borderRadius: 8, padding: "8px 12px", fontSize: 12.5 }}>
                🚫 <b>Cliente bloqueado</b> — nenhuma mensagem é enviada pra ele. Use <b>📝 Nota interna</b> ou desbloqueie em <b>Clientes</b>.
              </div>
            : modo === "interno"
            ? <>
                <textarea ref={inputRef} rows={1} lang="pt-BR" spellCheck placeholder="Recado pra equipe (o cliente NÃO vê)… ex.: cobra o boleto dele" value={texto} onChange={(e) => setTexto(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); enviarNota(); } }} style={{ background: "#fffbeb", borderColor: "#fde68a" }} />
                <button className="at-send" style={{ background: "#f59e0b" }} disabled={busy} onClick={enviarNota} title="Salvar nota interna">📝</button>
              </>
            : humano
            ? <>
                {/* Clipe (📎): abre o menu de anexos/ações, como no WhatsApp. */}
                <div style={{ position: "relative", flex: "0 0 auto" }}>
                  <button className="at-send" style={{ background: anexoMenu ? "rgba(0,128,105,.12)" : "transparent" }} disabled={busy} onClick={() => setAnexoMenu((v) => !v)} title="Anexar / mais opções">
                    <svg viewBox="0 0 24 24" width="23" height="23" fill="#54656f"><path d="M16.5 6v11a4.5 4.5 0 01-9 0V5a3 3 0 016 0v10a1.5 1.5 0 01-3 0V6H9v9a3 3 0 006 0V5a4.5 4.5 0 00-9 0v12a6 6 0 0012 0V6z"/></svg>
                  </button>
                  {anexoMenu && (<>
                    <div onClick={() => setAnexoMenu(false)} style={{ position: "fixed", inset: 0, zIndex: 19 }} />
                    <div style={{ position: "absolute", bottom: "100%", left: 0, marginBottom: 8, background: "#fff", border: "1px solid #e2e8f0", borderRadius: 12, boxShadow: "0 12px 32px #0003", zIndex: 20, minWidth: 218, overflow: "hidden", paddingBlock: 4 }}>
                      <button className="at-anexo-opt" disabled={busy} onClick={() => { setAnexoMenu(false); arqRef.current?.click(); }}>🖼️ Foto ou documento</button>
                      <button className="at-anexo-opt" disabled={busy} onClick={() => { setAnexoMenu(false); enviarCatalogo(); }} title="Coloca o texto do catálogo (link + senha) no campo de mensagem pra você editar e enviar">📖 Catálogo (editar e enviar)</button>
                      <button className="at-anexo-opt" disabled={busy} onClick={() => { setAnexoMenu(false); colocarLinkCadastro(); }} title="Coloca o link de cadastro de cliente novo no campo de mensagem pra você editar e enviar">📝 Link de cadastro (editar e enviar)</button>
                      <button className="at-anexo-opt" disabled={busy} onClick={() => { setAnexoMenu(false); setArqRapidoOpen(true); }}>📚 Arquivos rápidos</button>
                      <button className="at-anexo-opt" onClick={() => { setAnexoMenu(false); setMostrarResp(true); }}>📋 Respostas prontas</button>
                      <button className="at-anexo-opt" onClick={abrirReservar}>🛒 Reservar peça (pro cliente)</button>
                      <button className="at-anexo-opt" disabled={busy || sugerindo} onClick={() => { setAnexoMenu(false); sugerir(); }}>✨ Sugerir resposta (IA)</button>
                      <button className="at-anexo-opt" disabled={busy} onClick={() => { setAnexoMenu(false); const base = d?.agendado_ia || (Date.now() + 3600e3); setAgDia(dataLocalStr(base)); setAgHora(d?.agendado_ia ? horaLocalStr(base) : "09:00"); setAgMsg(texto.trim()); setAgOpen(true); }}>⏰ Agendar mensagem (mandar mais tarde)</button>
                      <button className="at-anexo-opt" disabled={busy} onClick={() => { setAnexoMenu(false); setRepEnvOpen(true); }}>📤 Enviar contato pro representante</button>
                    </div>
                  </>)}
                </div>
                {/* Emojis (😊): abre um painel pra clicar, como no WhatsApp do computador. */}
                <div className="at-emoji" style={{ position: "relative", flex: "0 0 auto" }}>
                  <button className="at-send" style={{ background: emojiOpen ? "rgba(0,128,105,.12)" : "transparent" }} disabled={busy} onClick={() => setEmojiOpen((v) => !v)} title="Emojis">
                    <svg viewBox="0 0 24 24" width="23" height="23" fill="#54656f"><path d="M12 2a10 10 0 100 20 10 10 0 000-20zm0 18a8 8 0 110-16 8 8 0 010 16zm-3.5-9a1.5 1.5 0 100-3 1.5 1.5 0 000 3zm7 0a1.5 1.5 0 100-3 1.5 1.5 0 000 3zM12 17.5c2.03 0 3.8-1.11 4.74-2.75a.75.75 0 00-1.3-.75A3.98 3.98 0 0112 16a3.98 3.98 0 01-3.44-1.99.75.75 0 10-1.3.74A5.48 5.48 0 0012 17.5z"/></svg>
                  </button>
                  {emojiOpen && (<>
                    <div onClick={() => setEmojiOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 19 }} />
                    <div style={{ position: "absolute", bottom: "100%", left: 0, marginBottom: 8, background: "#fff", border: "1px solid #e2e8f0", borderRadius: 12, boxShadow: "0 12px 32px #0003", zIndex: 20, width: 268, maxHeight: 210, overflowY: "auto", padding: 8, display: "grid", gridTemplateColumns: "repeat(8, 1fr)", gap: 2 }}>
                      {EMOJIS.map((emo, i) => (
                        <button key={i} onClick={() => inserirEmoji(emo)} title={emo} style={{ background: "transparent", border: 0, cursor: "pointer", fontSize: 21, lineHeight: 1, padding: "4px 0", borderRadius: 6 }}>{emo}</button>
                      ))}
                    </div>
                  </>)}
                </div>
                <textarea ref={inputRef} rows={1} lang="pt-BR" spellCheck placeholder="Escreva uma mensagem…" value={texto} onChange={(e) => setTexto(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); enviar(); } }} />
                {gravando && <span style={{ display: "inline-flex", alignItems: "center", gap: 5, color: "#ef4444", fontWeight: 800, fontSize: 13, fontVariantNumeric: "tabular-nums", flex: "0 0 auto" }}><span style={{ width: 8, height: 8, borderRadius: "50%", background: "#ef4444", animation: "atpulse 1s ease-in-out infinite" }} />{mmss(gravSeg)}</span>}
                {/* Cliente COMPROU → move a conversa pra "Efetuou pedido" (botão ao lado do microfone). */}
                {d && d.coluna !== "efetuou-pedido" && !gravando && (
                  <button className="at-send at-comprou" style={{ background: "#059669", flex: "0 0 auto" }} disabled={busy} onClick={() => moverColuna("efetuou-pedido")} title="Cliente comprou — mover pra 'Efetuou pedido'">
                    <span style={{ fontSize: 18 }}>🛒</span>
                  </button>
                )}
                {/* Direita: digitando → enviar (➤); vazio → gravar áudio (🎤), como no WhatsApp. */}
                {texto.trim() && !gravando
                  ? <button className="at-send" disabled={busy} onClick={enviar} title="Enviar"><svg viewBox="0 0 24 24" width="21" height="21" fill="#fff"><path d="M3 20.5l18.5-8.5L3 3.5v6.6l12 1.9-12 1.9z"/></svg></button>
                  : <button className="at-send" style={{ background: gravando ? "#ef4444" : "transparent" }} disabled={busy || processandoAudio} onClick={() => (gravando ? pararGravacao() : iniciarGravacao())} title={processandoAudio ? "Preparando o áudio…" : gravando ? "Parar e ouvir antes de enviar" : "Gravar áudio (nota de voz)"}>
                      {processandoAudio
                        ? <span style={{ fontSize: 17 }}>⏳</span>
                        : gravando
                          ? <svg viewBox="0 0 24 24" width="17" height="17" fill="#fff"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg>
                          : <svg viewBox="0 0 24 24" width="22" height="22" fill="#54656f"><path d="M12 15a3.5 3.5 0 003.5-3.5V6a3.5 3.5 0 00-7 0v5.5A3.5 3.5 0 0012 15zm6-3.5a6 6 0 01-12 0H4a8 8 0 007 7.94V23h2v-3.56a8 8 0 007-7.94h-2z"/></svg>}
                    </button>}
              </>
            : <div style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", flexWrap: "wrap" }}>
                <span className="muted2" style={{ flex: 1, minWidth: 120 }}>🤖 O robô está conduzindo.</span>
                <button className="btn btn-soft" disabled={busy} onClick={() => arqRef.current?.click()} title="Enviar foto ou arquivo pro cliente agora (sem precisar assumir)">📎 Anexar</button>
                {podeFuncao(getUser(), "crm.assumir") && <button className="kbtn go" disabled={busy} onClick={assumir}>🙋 Assumir e responder</button>}
              </div>}
        </div>
      </div>
      {gerenciarResp && <RespostasModal onFechar={() => setGerenciarResp(false)} onSalvo={() => { setGerenciarResp(false); carregarRespostas(); }} />}
      {histAberto && (
        <div className="ds-dlg-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) setHistAberto(false); }}>
          <div className="ds-pw" role="dialog" aria-modal="true" style={{ width: 820 }}>
            <div className="ds-pw-t"><span className="ds-pw-tt">Histórico de compras{hist?.nome ? " · " + hist.nome : ""}</span><button className="ds-pw-x" title="fechar" onClick={() => setHistAberto(false)}>✕</button></div>
            <div style={{ maxHeight: "60vh", overflow: "auto" }}>
              {histErro && <div style={{ padding: 16, color: "#b91c1c" }}>{histErro}</div>}
              {!hist && !histErro && <div style={{ padding: 16 }}>Carregando…</div>}
              {hist && !hist.identificado && <div style={{ padding: 16 }}>Não achei o cadastro deste cliente. Confira o CNPJ da conversa ou vincule o cliente para ver as compras.</div>}
              {hist && hist.identificado && !hist.compras.length && <div style={{ padding: 16 }}>Nenhuma compra encontrada para este cliente.</div>}
              {hist && hist.compras.length > 0 && (
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                  <thead><tr className="ds-colh">{["Pedido", "Data da compra", "Emissão da nota", "Valor", "Forma de pagamento", "Situação", "Setor / fase"].map((t, i) => <th key={t} style={{ textAlign: i === 3 ? "right" : "left", padding: "8px 12px", position: "sticky", top: 0, background: "var(--ds-colh)" }}>{t}</th>)}</tr></thead>
                  <tbody>
                    {hist.compras.map((p, i) => (
                      <tr key={p.numero} style={{ background: i % 2 ? "var(--ds-zebra)" : "#fff", borderBottom: "1px solid var(--ds-rowline)" }}>
                        <td style={{ padding: "7px 12px", fontWeight: 600 }}>{p.numero}</td>
                        <td style={{ padding: "7px 12px" }}>{dataBr(p.data_compra)}</td>
                        <td style={{ padding: "7px 12px" }}>{dataBr(p.data_nf)}</td>
                        <td style={{ padding: "7px 12px", textAlign: "right" }}>{p.valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}</td>
                        <td style={{ padding: "7px 12px" }}>{p.forma || "—"}</td>
                        <td style={{ padding: "7px 12px" }}>{p.situacao}</td>
                        <td style={{ padding: "7px 12px" }}>{p.etapa || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <div className="ds-df"><button className="ds-btn ds-sec" onClick={() => setHistAberto(false)}>Fechar</button></div>
          </div>
        </div>
      )}
      {arqRapidoOpen && <ArquivosRapidosModal convId={id} autor={d?.responsavel || "Big Tricot"} onFechar={() => setArqRapidoOpen(false)} onEnviado={() => { setArqRapidoOpen(false); carregar(); onMudou(); }} />}
      {encMsgs && <EncaminharModal convId={id} msgIds={encMsgs} onFechar={(ok?: boolean) => { setEncMsgs(null); if (ok) sairSelecao(); }} />}
      {selMode && (
        <div style={{ position: "fixed", left: 0, right: 0, bottom: 0, zIndex: 45, background: "var(--card,#fff)", borderTop: "2px solid #16a34a", padding: "10px 16px", display: "flex", alignItems: "center", gap: 12, justifyContent: "center", boxShadow: "0 -2px 14px rgba(0,0,0,.14)", flexWrap: "wrap" }}>
          <b style={{ fontSize: 14 }}>{selMsgs.size} selecionada{selMsgs.size === 1 ? "" : "s"}</b>
          <button className="btn btn-soft" onClick={sairSelecao}>Cancelar</button>
          <button className="btn btn-primary" disabled={selMsgs.size === 0} onClick={() => setEncMsgs((d?.mensagens || []).filter((mm) => selMsgs.has(mm.id)).map((mm) => mm.id))}>↪️ Encaminhar{selMsgs.size ? ` (${selMsgs.size})` : ""}</button>
        </div>
      )}
      {imgZoom && createPortal((
        <div onClick={() => setImgZoom(null)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.88)", zIndex: 100000, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <button onClick={() => setImgZoom(null)} title="Fechar" style={{ position: "fixed", top: 16, right: 20, width: 44, height: 44, borderRadius: "50%", background: "rgba(255,255,255,.15)", color: "#fff", border: "1px solid rgba(255,255,255,.3)", fontSize: 24, fontWeight: 800, cursor: "pointer", lineHeight: 1 }}>×</button>
          <a href={imgZoom} target="_blank" rel="noreferrer" download onClick={(e) => e.stopPropagation()} title="Baixar imagem" style={{ position: "fixed", top: 16, right: 74, height: 44, padding: "0 14px", display: "inline-flex", alignItems: "center", gap: 6, borderRadius: 22, background: "rgba(255,255,255,.15)", color: "#fff", border: "1px solid rgba(255,255,255,.3)", fontSize: 15, fontWeight: 700, textDecoration: "none" }}>⤓ Baixar</a>
          <img src={imgZoom} alt="imagem" onClick={(e) => e.stopPropagation()} style={{ maxWidth: "94vw", maxHeight: "90vh", borderRadius: 10, boxShadow: "0 10px 40px rgba(0,0,0,.6)" }} />
        </div>
      ), document.body)}
      {agOpen && createPortal((() => {
        const hoje = dataLocalStr(Date.now()), amanha = dataLocalStr(Date.now() + 864e5);
        const ms = agDia && agHora ? new Date(`${agDia}T${agHora}`).getTime() : 0;
        const valido = !!ms && !isNaN(ms) && ms > Date.now();
        const agResps = [...respEmpresa, ...respostas].filter((r) => r.texto?.trim());
        return (
          <div onClick={() => setAgOpen(false)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.5)", zIndex: 100000, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
            <div onClick={(e) => e.stopPropagation()} style={{ width: "100%", maxWidth: 360, padding: 16, border: "1px solid var(--line)", borderRadius: 14, background: "var(--card,#fff)", color: "var(--ink)", display: "grid", gap: 11, boxShadow: "0 16px 40px rgba(0,0,0,.35)" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div style={{ fontSize: 14.5, fontWeight: 800 }}>⏰ Agendar mensagem</div>
                <button onClick={() => setAgOpen(false)} title="Fechar" style={{ background: "transparent", border: "none", color: "var(--muted)", cursor: "pointer", fontSize: 20, lineHeight: 1, padding: 2 }}>✕</button>
              </div>
              {/* Dia: atalhos Hoje/Amanhã + calendário */}
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                <button className={"at-chip" + (agDia === hoje ? " on" : "")} onClick={() => setAgDia(hoje)}>Hoje</button>
                <button className={"at-chip" + (agDia === amanha ? " on" : "")} onClick={() => setAgDia(amanha)}>Amanhã</button>
                <input type="date" value={agDia} min={hoje} onChange={(e) => setAgDia(e.target.value)} style={{ fontSize: 13, padding: "5px 7px", borderRadius: 8, border: "1px solid var(--line)", flex: 1, minWidth: 130 }} />
              </div>
              {/* Hora: clique no horário */}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 5 }}>
                {HORAS_AG.map((h) => (<button key={h} className={"at-chip" + (agHora === h ? " on" : "")} onClick={() => setAgHora(h)}>{h}</button>))}
              </div>
              {/* Escolher uma resposta pronta → joga o texto no campo (dá pra editar) */}
              {agResps.length > 0 && (
                <select defaultValue="" onChange={(e) => { const r = agResps[Number(e.target.value)]; if (r) setAgMsg(r.texto); e.currentTarget.selectedIndex = 0; }} style={{ width: "100%", fontSize: 13, padding: "7px 9px", borderRadius: 8, border: "1px solid var(--line)", background: "var(--bg-soft,#fff)", color: "var(--ink)", fontFamily: "inherit", boxSizing: "border-box" }}>
                  <option value="">📋 Usar uma resposta pronta…</option>
                  {agResps.map((r, i) => <option key={i} value={i}>{r.titulo || r.texto.slice(0, 40)}</option>)}
                </select>
              )}
              <textarea lang="pt-BR" spellCheck value={agMsg} onChange={(e) => setAgMsg(e.target.value)} rows={3} placeholder="Mensagem que vai ser enviada no horário. Use {nome} pro nome do cliente. Se deixar vazio, mando um bom dia/boa tarde automático." style={{ width: "100%", fontSize: 13, padding: "8px 9px", borderRadius: 8, border: "1px solid var(--line)", resize: "vertical", fontFamily: "inherit", background: "var(--bg-soft,#fff)", color: "var(--ink)", boxSizing: "border-box" }} />
              <div style={{ display: "flex", gap: 6 }}>
                <button disabled={!valido || busy} onClick={() => { if (valido) agendarMensagem(ms, agMsg.trim() || undefined); }} style={{ flex: 1, background: valido && !busy ? "#2563eb" : "#93c5fd", color: "#fff", border: "none", borderRadius: 8, padding: "10px", cursor: valido && !busy ? "pointer" : "default", fontSize: 13.5, fontWeight: 700 }}>{valido ? `📅 Agendar — ${agendadoLabel(ms)}` : "Escolha dia e horário"}</button>
                {d?.agendado_ia ? (<button disabled={busy} onClick={() => agendarMensagem(null)} style={{ background: "transparent", color: "#b91c1c", border: "1px solid #fca5a5", borderRadius: 8, padding: "10px 12px", cursor: "pointer", fontSize: 13 }}>Cancelar</button>) : null}
              </div>
              {d?.agendado_ia ? <div style={{ fontSize: 11.5, color: "var(--muted)" }}>Já há um agendamento pra {agendadoLabel(d.agendado_ia)} — agendar de novo substitui.</div> : null}
            </div>
          </div>
        );
      })(), document.body)}
      {reservarOpen && createPortal((
        <div onClick={() => setReservarOpen(false)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.5)", zIndex: 100000, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ width: "100%", maxWidth: 420, maxHeight: "80vh", display: "flex", flexDirection: "column", padding: 16, border: "1px solid var(--line)", borderRadius: 14, background: "var(--card,#fff)", color: "var(--ink)", boxShadow: "0 16px 40px rgba(0,0,0,.35)" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
              <div style={{ fontSize: 14.5, fontWeight: 800 }}>🛒 Reservar peça</div>
              <button onClick={() => setReservarOpen(false)} title="Fechar" style={{ background: "transparent", border: "none", color: "var(--muted)", cursor: "pointer", fontSize: 20, lineHeight: 1, padding: 2 }}>✕</button>
            </div>
            <div className="muted2" style={{ fontSize: 12, marginBottom: 10 }}>Escolha a peça que <b>{d?.contato_nome || d?.nome || "este cliente"}</b> pediu. Ele entra na fila na ordem de chegada. 🥇</div>
            <div style={{ flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: 8 }}>
              {pecasRes.length === 0
                ? <div className="muted2" style={{ fontSize: 12.5, padding: "8px 2px" }}>Nenhuma peça cadastrada. Cadastre no botão <b>📋 Reservas</b> (lá em cima).</div>
                : pecasRes.map((p) => { const disp = Math.max(0, p.quantidade - p.reservadas); return (
                  <button key={p.id} onClick={() => reservarPeca(p.id)} style={{ display: "flex", alignItems: "center", gap: 10, textAlign: "left", padding: 8, borderRadius: 10, border: "1px solid var(--line)", background: "var(--bg-soft,#f8fafc)", cursor: "pointer" }}>
                    {p.foto_url ? <img src={p.foto_url} alt="" style={{ width: 44, height: 44, objectFit: "cover", borderRadius: 8, flexShrink: 0 }} /> : <div style={{ width: 44, height: 44, borderRadius: 8, background: "#0001", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>🧶</div>}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 12.5, color: "var(--ink)" }}>{p.nome}</div>
                      <div className="muted2" style={{ fontSize: 11 }}>{[p.cor, p.tamanho].filter(Boolean).join(" · ")}{(p.cor || p.tamanho) ? " · " : ""}<b style={{ color: disp > 0 ? "#0d9488" : "#b91c1c" }}>{disp > 0 ? `${disp} disponível(is)` : "esgotada — entra em espera"}</b></div>
                    </div>
                    <span style={{ fontSize: 11, fontWeight: 800, color: "#0d9488", flexShrink: 0 }}>Reservar →</span>
                  </button>
                ); })}
            </div>
          </div>
        </div>
      ), document.body)}
      {repEnvOpen && createPortal((
        <div onClick={() => setRepEnvOpen(false)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.5)", zIndex: 100000, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ width: "100%", maxWidth: 380, maxHeight: "80vh", display: "flex", flexDirection: "column", padding: 16, border: "1px solid var(--line)", borderRadius: 14, background: "var(--card,#fff)", color: "var(--ink)", boxShadow: "0 16px 40px rgba(0,0,0,.35)" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
              <div style={{ fontSize: 14.5, fontWeight: 800 }}>📤 Enviar contato pro representante</div>
              <button onClick={() => setRepEnvOpen(false)} title="Fechar" style={{ background: "transparent", border: "none", color: "var(--muted)", cursor: "pointer", fontSize: 20, lineHeight: 1 }}>✕</button>
            </div>
            <div className="muted2" style={{ fontSize: 12, marginBottom: 8 }}>O representante recebe os dados de <b>{d?.nome || d?.contato_nome || "cliente"}</b> no WhatsApp dele e fala com o cliente pelo próprio número.</div>
            <div style={{ overflowY: "auto", display: "grid", gap: 4 }}>
              {reps.filter((r) => (r.whatsapp || "").replace(/\D/g, "").length >= 10).map((r) => (
                <button key={r.id} disabled={busy} onClick={() => enviarRepresentante(r.id)} style={{ display: "block", width: "100%", textAlign: "left", padding: "9px 11px", borderRadius: 8, border: "1px solid var(--line)", background: "var(--bg-soft,#fff)", color: "var(--ink)", cursor: "pointer", fontSize: 13 }}>
                  🧑‍💼 <b>{r.nome}</b>{r.ufs ? <span className="muted2"> · {r.ufs}</span> : null}
                </button>
              ))}
              {reps.filter((r) => (r.whatsapp || "").replace(/\D/g, "").length >= 10).length === 0 && <div className="muted2" style={{ fontSize: 12.5, padding: "6px 2px" }}>Nenhum representante com WhatsApp cadastrado. Preencha o WhatsApp em <b>Representantes</b>.</div>}
            </div>
          </div>
        </div>
      ), document.body)}
    </div>
  );
}

// ── Recortar imagem antes de enviar (igual ao WhatsApp) ───────────────────────────
// Mostra o print em tela cheia com uma moldura que dá pra arrastar/redimensionar pelas
// quatro pontas. Ao aplicar, corta de verdade num <canvas> e devolve um arquivo novo.
function RecortarImagemModal({ file, url, onCancelar, onAplicar }: { file: File; url: string; onCancelar: () => void; onAplicar: (novo: File) => void }) {
  const imgRef = useRef<HTMLImageElement>(null);
  const [disp, setDisp] = useState<{ w: number; h: number } | null>(null); // tamanho da imagem exibida (px na tela)
  const [crop, setCrop] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [busy, setBusy] = useState(false);
  function aoCarregar() {
    const img = imgRef.current; if (!img) return;
    const w = img.clientWidth, h = img.clientHeight;
    setDisp({ w, h });
    const cw = w * 0.8, ch = h * 0.8; // moldura inicial: 80% central
    setCrop({ x: (w - cw) / 2, y: (h - ch) / 2, w: cw, h: ch });
  }
  // Arrastar a moldura (mover) ou uma ponta (redimensionar). Usa listeners na janela pra
  // seguir o dedo/mouse mesmo saindo de cima da moldura.
  function arrastar(modo: string, e: RPointerEvent) {
    e.preventDefault(); e.stopPropagation();
    const orig = crop, tela = disp; if (!orig || !tela) return;
    const x0 = e.clientX, y0 = e.clientY;
    const mover = (ev: globalThis.PointerEvent) => {
      const dx = ev.clientX - x0, dy = ev.clientY - y0;
      let { x, y, w, h } = orig;
      if (modo === "move") { x += dx; y += dy; }
      else {
        if (modo.includes("e")) w += dx;
        if (modo.includes("s")) h += dy;
        if (modo.includes("w")) { x += dx; w -= dx; }
        if (modo.includes("n")) { y += dy; h -= dy; }
      }
      const MIN = 30;
      if (w < MIN) { if (modo.includes("w")) x = orig.x + orig.w - MIN; w = MIN; }
      if (h < MIN) { if (modo.includes("n")) y = orig.y + orig.h - MIN; h = MIN; }
      if (x < 0) { if (modo === "move") x = 0; else { w += x; x = 0; } }
      if (y < 0) { if (modo === "move") y = 0; else { h += y; y = 0; } }
      if (x + w > tela.w) { if (modo === "move") x = tela.w - w; else w = tela.w - x; }
      if (y + h > tela.h) { if (modo === "move") y = tela.h - h; else h = tela.h - y; }
      setCrop({ x, y, w, h });
    };
    const soltar = () => { window.removeEventListener("pointermove", mover); window.removeEventListener("pointerup", soltar); };
    window.addEventListener("pointermove", mover); window.addEventListener("pointerup", soltar);
  }
  async function aplicar() {
    const img = imgRef.current; if (!img || !crop || !disp) return;
    setBusy(true);
    try {
      const ex = img.naturalWidth / disp.w, ey = img.naturalHeight / disp.h; // tela → pixels reais
      const sx = Math.max(0, Math.round(crop.x * ex)), sy = Math.max(0, Math.round(crop.y * ey));
      const sw = Math.max(1, Math.round(crop.w * ex)), sh = Math.max(1, Math.round(crop.h * ey));
      const canvas = document.createElement("canvas"); canvas.width = sw; canvas.height = sh;
      const ctx = canvas.getContext("2d"); if (!ctx) { onCancelar(); return; }
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      // PNG guarda a qualidade do print; JPEG/WebP mantêm o tipo original se já for foto.
      const tipo = (file.type === "image/jpeg" || file.type === "image/webp") ? file.type : "image/png";
      const blob: Blob | null = await new Promise((res) => canvas.toBlob((b) => res(b), tipo, 0.92));
      if (!blob) { onCancelar(); return; }
      const base = (file.name || "print").replace(/\.[^.]+$/, "");
      const ext = tipo === "image/jpeg" ? "jpg" : tipo === "image/webp" ? "webp" : "png";
      onAplicar(new File([blob], `${base}-recorte.${ext}`, { type: tipo }));
    } catch { onCancelar(); } finally { setBusy(false); }
  }
  const alca = { position: "absolute" as const, width: 16, height: 16, background: "#fff", border: "2px solid #0a8", borderRadius: 3, touchAction: "none" as const };
  return createPortal((
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.92)", zIndex: 100001, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 16, gap: 12 }}>
      <div style={{ color: "#fff", fontSize: 13, opacity: .85 }}>Arraste as pontas para recortar</div>
      <div style={{ position: "relative", overflow: "hidden", lineHeight: 0, maxWidth: "94vw", maxHeight: "76vh" }}>
        <img ref={imgRef} src={url} alt="recorte" onLoad={aoCarregar} draggable={false}
          style={{ display: "block", maxWidth: "94vw", maxHeight: "76vh", userSelect: "none", touchAction: "none" }} />
        {crop && (
          <div onPointerDown={(e) => arrastar("move", e)}
            style={{ position: "absolute", left: crop.x, top: crop.y, width: crop.w, height: crop.h, boxShadow: "0 0 0 9999px rgba(0,0,0,.55)", border: "1.5px solid #fff", cursor: "move", touchAction: "none" }}>
            <div onPointerDown={(e) => arrastar("nw", e)} style={{ ...alca, left: -8, top: -8, cursor: "nwse-resize" }} />
            <div onPointerDown={(e) => arrastar("ne", e)} style={{ ...alca, right: -8, top: -8, cursor: "nesw-resize" }} />
            <div onPointerDown={(e) => arrastar("sw", e)} style={{ ...alca, left: -8, bottom: -8, cursor: "nesw-resize" }} />
            <div onPointerDown={(e) => arrastar("se", e)} style={{ ...alca, right: -8, bottom: -8, cursor: "nwse-resize" }} />
          </div>
        )}
      </div>
      <div style={{ display: "flex", gap: 10 }}>
        <button className="btn btn-soft" disabled={busy} onClick={onCancelar}>Cancelar</button>
        <button className="kbtn go" disabled={busy} onClick={aplicar}>{busy ? "Recortando…" : "✂️ Recortar"}</button>
      </div>
    </div>
  ), document.body);
}

// ── Encaminhar mensagem: escolhe um contato (busca) ou digita um número e reenvia ──
function EncaminharModal({ convId, msgIds, onFechar }: { convId: string; msgIds: string[]; onFechar: (ok?: boolean) => void }) {
  const [contatos, setContatos] = useState<AtendConversa[]>([]);
  const [busca, setBusca] = useState("");
  const [numero, setNumero] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  // Confirmação obrigatória antes de encaminhar — evita envio acidental pra pessoa errada.
  const [confirmar, setConfirmar] = useState<{ nome: string; dest: { telefone?: string; conversaId?: string } } | null>(null);
  useEffect(() => {
    const u = getUser();
    // Traz TODOS os contatos e também os grupos (estado 'grupo') — assim dá pra encaminhar pra um grupo.
    api.atendBoard(u?.nome, ehGestorAtend()).then((b) => setContatos(b.conversas.filter((c) => c.id !== convId))).catch(() => {});
  }, [convId]);
  async function enviar(dest: { telefone?: string; conversaId?: string }) {
    setBusy(true); setMsg("");
    try {
      for (const mid of msgIds) await api.atendEncaminharMsg(convId, mid, dest);
      setMsg(`✓ ${msgIds.length > 1 ? msgIds.length + " encaminhadas!" : "Encaminhada!"}`);
      setTimeout(() => onFechar(true), 900);
    } catch { setMsg("Não consegui encaminhar tudo. Confira o número/conexão."); setBusy(false); }
  }
  const termo = busca.trim().toLowerCase();
  const casa = (c: AtendConversa) => !termo || casaBuscaTexto(termo, [c.contato_nome, c.nome], [c.telefone]);
  // Ordena pela conversa mais recente (como o WhatsApp), pra as conversas ativas ficarem no topo.
  const ultAt = (c: AtendConversa) => { const inn = c.ultima_in_em || "", out = c.ultima_out_em || ""; return (inn > out ? inn : out) || c.atualizado_em || ""; };
  const porRecente = (a: AtendConversa, b: AtendConversa) => ultAt(b).localeCompare(ultAt(a));
  const filtrados = contatos.filter((c) => c.estado !== "grupo" && casa(c)).sort(porRecente).slice(0, 60);
  const grupos = contatos.filter((c) => c.estado === "grupo" && casa(c)).sort(porRecente).slice(0, 30);
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.45)", zIndex: 60, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "var(--card,#fff)", color: "var(--ink,#0f172a)", borderRadius: 14, width: "100%", maxWidth: 420, maxHeight: "82vh", display: "flex", flexDirection: "column", overflow: "hidden", border: "1px solid var(--line)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 14px", borderBottom: "1px solid var(--line)" }}>
          <b>↪️ Encaminhar {msgIds.length > 1 ? `${msgIds.length} mensagens` : "mensagem"}</b>
          <button onClick={() => onFechar()} style={{ background: "transparent", border: 0, fontSize: 18, cursor: "pointer", color: "var(--muted)" }}>✕</button>
        </div>
        {msg && <div style={{ padding: "8px 14px", fontSize: 13, color: msg[0] === "✓" ? "#15803d" : "#b91c1c" }}>{msg}</div>}
        {confirmar ? (
          <div style={{ padding: "28px 20px", textAlign: "center" }}>
            <div style={{ fontSize: 14, color: "var(--muted)" }}>Encaminhar {msgIds.length > 1 ? `estas ${msgIds.length} mensagens` : "esta mensagem"} para:</div>
            <div style={{ fontSize: 19, fontWeight: 800, margin: "8px 0 22px", wordBreak: "break-word" }}>{confirmar.nome || "este contato"}</div>
            <div style={{ display: "flex", gap: 10, justifyContent: "center" }}>
              <button onClick={() => setConfirmar(null)} disabled={busy} style={{ border: "1px solid var(--line)", background: "var(--card,#fff)", color: "inherit", borderRadius: 10, padding: "10px 18px", fontWeight: 700, fontSize: 13.5, cursor: "pointer" }}>Cancelar</button>
              <button onClick={() => enviar(confirmar.dest)} disabled={busy} style={{ border: 0, background: "#16a34a", color: "#fff", borderRadius: 10, padding: "10px 20px", fontWeight: 700, fontSize: 13.5, cursor: "pointer" }}>{busy ? "Enviando…" : "✓ Confirmar envio"}</button>
            </div>
          </div>
        ) : (<>
        <div style={{ padding: "10px 14px", display: "grid", gap: 8, borderBottom: "1px solid var(--line)" }}>
          <div style={{ fontSize: 12, color: "var(--muted)" }}>Enviar para um número novo:</div>
          <div style={{ display: "flex", gap: 6 }}>
            <input value={numero} onChange={(e) => setNumero(e.target.value)} placeholder="(35) 9 9999-9999" style={{ flex: 1, fontSize: 13, padding: "7px 8px", borderRadius: 8, border: "1px solid var(--line)" }} />
            <button disabled={busy || numero.replace(/\D/g, "").length < 10} onClick={() => setConfirmar({ nome: telBonito(numero) || numero, dest: { telefone: numero } })}
              style={{ background: "#2563eb", color: "#fff", border: 0, borderRadius: 8, padding: "7px 12px", cursor: "pointer", fontWeight: 700, fontSize: 12.5 }}>Enviar</button>
          </div>
        </div>
        <div style={{ padding: "10px 14px 6px" }}>
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="🔎 Buscar grupo ou contato pelo nome/número…" style={{ width: "100%", fontSize: 13, padding: "7px 8px", borderRadius: 8, border: "1px solid var(--line)" }} />
        </div>
        <div style={{ overflowY: "auto", padding: "0 8px 10px" }}>
          {/* CONVERSAS primeiro (as ativas, mais recentes no topo) — é o que você mais usa pra encaminhar. */}
          {filtrados.length > 0 && <div style={{ padding: "6px 10px 2px", fontSize: 11, fontWeight: 700, color: "var(--muted)", textTransform: "uppercase", letterSpacing: ".04em" }}>💬 Conversas</div>}
          {filtrados.map((c) => {
            const nm = c.contato_nome || c.nome || telBonito(c.telefone);
            return (
              <button key={c.id} disabled={busy} onClick={() => setConfirmar({ nome: nm, dest: { conversaId: c.id } })}
                style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", textAlign: "left", padding: "8px 10px", background: "transparent", border: 0, borderRadius: 8, cursor: "pointer", color: "inherit" }}>
                <span className="conv-av" style={{ width: 30, height: 30, fontSize: 12 }}>{iniciais(nm)}</span>
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: "block", fontWeight: 600, fontSize: 13, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{nm}</span>
                  <span style={{ display: "block", fontSize: 11.5, color: "var(--muted)" }}>{telBonito(c.telefone)}</span>
                </span>
              </button>
            );
          })}
          {grupos.length > 0 && <div style={{ padding: "8px 10px 2px", fontSize: 11, fontWeight: 700, color: "var(--muted)", textTransform: "uppercase", letterSpacing: ".04em" }}>👥 Grupos</div>}
          {grupos.map((c) => {
            const nm = c.nome || c.contato_nome || "Grupo";
            return (
              <button key={c.id} disabled={busy} onClick={() => setConfirmar({ nome: nm, dest: { conversaId: c.id } })}
                style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", textAlign: "left", padding: "8px 10px", background: "transparent", border: 0, borderRadius: 8, cursor: "pointer", color: "inherit" }}>
                <span className="conv-av" style={{ width: 30, height: 30, fontSize: 14, background: "#dcfce7", color: "#166534" }}>👥</span>
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: "block", fontWeight: 600, fontSize: 13, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{nm}</span>
                  <span style={{ display: "block", fontSize: 11.5, color: "var(--muted)" }}>Grupo do WhatsApp</span>
                </span>
              </button>
            );
          })}
          {filtrados.length === 0 && grupos.length === 0 && <div style={{ padding: 12, fontSize: 12.5, color: "var(--muted)" }}>Nenhum grupo ou contato encontrado.</div>}
        </div>
        </>)}
      </div>
    </div>
  );
}

// ── Gerenciar respostas prontas (atalhos de texto do atendente) ───────────────────
// Arquivos rápidos: catálogos/PDFs salvos pra mandar com 1 clique (como "respostas prontas", de arquivo).
function ArquivosRapidosModal({ convId, autor, onFechar, onEnviado }: { convId: string; autor: string; onFechar: () => void; onEnviado: () => void }) {
  const [lista, setLista] = useState<import("../api").ArqRapido[]>([]);
  const [busy, setBusy] = useState(false);
  const [carregando, setCarregando] = useState(true);
  const upRef = useRef<HTMLInputElement>(null);
  useEffect(() => { api.atendArquivosRapidos().then((r) => setLista(r.arquivos || [])).catch(() => {}).finally(() => setCarregando(false)); }, []);
  async function subir(f: File) {
    if (f.size > 40 * 1024 * 1024) { dialog.alerta(`Esse arquivo tem ${(f.size / 1024 / 1024).toFixed(1)} MB — acima de 40 MB.`); return; }
    setBusy(true);
    try { const r = await api.atendSalvarArquivoRapido(f); if (r.error) dialog.alerta(r.error); else setLista(r.arquivos || []); }
    catch { dialog.alerta("Não consegui salvar o arquivo."); } finally { setBusy(false); if (upRef.current) upRef.current.value = ""; }
  }
  async function excluir(aid: string, nome: string) {
    if (!(await dialog.confirmarTexto(`Remover "${nome}" dos arquivos rápidos?`))) return;
    setBusy(true);
    try { const r = await api.atendExcluirArquivoRapido(aid); setLista(r.arquivos || []); } catch { /* ignora */ } finally { setBusy(false); }
  }
  async function enviar(aid: string) {
    if (busy) return; setBusy(true);
    try { const r = await api.atendEnviarRapido(convId, aid, autor); if (r.error) { dialog.alerta(r.error); return; } onEnviado(); }
    catch { dialog.alerta("Não consegui enviar."); } finally { setBusy(false); }
  }
  const icone = (ct: string) => ct.startsWith("image/") ? "🖼️" : ct.startsWith("audio/") ? "🎵" : "📄";
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 520, width: "min(520px,96vw)" }} onClick={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>📚 Arquivos rápidos</h3>
        <p className="muted" style={{ fontSize: 13 }}>Salve aqui os catálogos/PDFs que você mais manda. Depois é só clicar em <b>Enviar</b> pra mandar pro cliente desta conversa — sem procurar na pasta toda vez.</p>
        <input ref={upRef} type="file" accept="image/*,application/pdf,.pdf,.doc,.docx,.xls,.xlsx,.xml,.csv,.txt,.zip,text/xml,application/xml" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) subir(f); }} />
        <button className="btn btn-primary" disabled={busy} onClick={() => upRef.current?.click()} style={{ marginBottom: 12 }}>➕ Adicionar arquivo</button>
        {carregando ? <div className="muted">Carregando…</div>
          : lista.length === 0 ? <div className="muted" style={{ padding: "10px 0" }}>Nenhum arquivo salvo ainda. Adicione seus catálogos acima. 📎</div>
          : <div style={{ display: "grid", gap: 8, maxHeight: "50vh", overflowY: "auto" }}>
              {lista.map((a) => (
                <div key={a.id} style={{ display: "flex", alignItems: "center", gap: 10, border: "1px solid var(--line)", borderRadius: 10, padding: "8px 10px" }}>
                  <span style={{ fontSize: 20 }}>{icone(a.ct)}</span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 700, fontSize: 12.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.nome}</div>
                    <div className="muted2" style={{ fontSize: 11 }}>{(a.tamanho / 1024 / 1024).toFixed(1)} MB</div>
                  </div>
                  <button className="kbtn go" disabled={busy} onClick={() => enviar(a.id)} style={{ fontSize: 12, padding: "5px 10px" }}>📤 Enviar</button>
                  <button className="btn btn-soft" disabled={busy} onClick={() => excluir(a.id, a.nome)} style={{ fontSize: 12, padding: "5px 8px" }} title="Remover">🗑</button>
                </div>
              ))}
            </div>}
        <div style={{ textAlign: "right", marginTop: 14 }}><button className="btn" onClick={onFechar}>Fechar</button></div>
      </div>
    </div>
  );
}

function RespostasModal({ onFechar, onSalvo }: { onFechar: () => void; onSalvo: () => void }) {
  const gestor = ehGestorAtend();
  // Padrão: "Da empresa" pro gestor (assim toda resposta nova já nasce compartilhada com a equipe).
  // Quem não é gestor só tem as pessoais mesmo.
  const [aba, setAba] = useState<"minhas" | "empresa">(gestor ? "empresa" : "minhas");
  const [minhas, setMinhas] = useState<RespostaPronta[]>([]);
  const [empresa, setEmpresa] = useState<RespostaPronta[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [busy, setBusy] = useState(false);
  const [subindoIdx, setSubindoIdx] = useState<number | null>(null);
  useEffect(() => {
    Promise.allSettled([api.atendRespostas(), api.atendRespostasEmpresa()]).then(([m, e]) => {
      if (m.status === "fulfilled") setMinhas(m.value);
      if (e.status === "fulfilled") setEmpresa(e.value);
    }).finally(() => setCarregando(false));
  }, []);
  const empresaMode = aba === "empresa" && gestor;
  const lista = empresaMode ? empresa : minhas;
  const setLista = empresaMode ? setEmpresa : setMinhas;
  const set = (i: number, k: "titulo" | "texto", v: string) => setLista((l) => l.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const setArq = (i: number, campos: Partial<RespostaPronta>) => setLista((l) => l.map((x, j) => (j === i ? { ...x, ...campos } : x)));
  const add = () => setLista((l) => [...l, { titulo: "", texto: "" }]);
  const remover = (i: number) => setLista((l) => l.filter((_, j) => j !== i));
  async function anexar(i: number, file: File) {
    if (file.size > 40 * 1024 * 1024) { dialog.alerta("Esse arquivo passa de 40 MB. Comprima e tente de novo."); return; }
    setSubindoIdx(i);
    try {
      const r = await api.atendRespostaUpload(file);
      if (r.error || !r.key) { dialog.alerta("Não consegui subir o anexo: " + (r.error || "erro")); return; }
      setArq(i, { arquivo_key: r.key, arquivo_nome: r.nome, arquivo_ct: r.ct });
    } catch { dialog.alerta("Não consegui subir o anexo."); } finally { setSubindoIdx(null); }
  }
  async function salvar() {
    setBusy(true);
    try {
      // Guarda respostas que têm texto OU anexo (uma foto sem legenda vale).
      const limpar = (l: RespostaPronta[]) => l.filter((x) => x.texto.trim() || x.arquivo_key);
      if (empresaMode) await api.atendSalvarRespostasEmpresa(limpar(empresa));
      else await api.atendSalvarRespostas(limpar(minhas));
      onSalvo();
    } catch { dialog.alerta("Não consegui salvar as respostas."); } finally { setBusy(false); }
  }
  const tabBtn = (id: "minhas" | "empresa", label: string) => (
    <button className={"crm-tab" + (aba === id ? " on" : "")} style={{ fontSize: 12.5 }} onClick={() => setAba(id)}>{label}</button>
  );
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 560, width: "min(560px,96vw)" }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-hd" style={{ background: "linear-gradient(130deg,#7c3aed,#4f46e5)" }}>
          <div className="modal-hd-top"><span className="modal-pills"><span className="modal-pill">📋 Respostas prontas</span></span><button className="modal-x" onClick={onFechar}>✕</button></div>
        </div>
        <div className="modal-bd">
          {gestor && <div className="crm-tabs" style={{ marginBottom: 10 }}>{tabBtn("minhas", "🙋 Minhas")}{tabBtn("empresa", "📌 Da empresa")}</div>}
          <div className="muted2" style={{ marginBottom: 10, fontSize: 12.5 }}>
            {empresaMode
              ? <>Respostas <b>da empresa</b> — aparecem pra <b>todos os atendentes</b>. Use pros textos padrão (convite pro cadastro, horário…).</>
              : <>Estas respostas são <b>suas</b> ({getUser()?.nome || "você"}) — só você vê. As <b>da empresa</b> aparecem pra todos automaticamente. Na conversa, clique em 📋 e escolha.</>}
          </div>
          {carregando ? <p className="muted">Carregando…</p> : lista.map((r, i) => (
            <div key={i} style={{ border: "1px solid var(--line,#e2e8f0)", borderRadius: 10, padding: 10, marginBottom: 10 }}>
              <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 6 }}>
                <input placeholder="Título (ex.: Cadastro no site)" value={r.titulo} onChange={(e) => set(i, "titulo", e.target.value)} style={{ flex: 1 }} />
                <button className="btn btn-soft" style={{ color: "#dc2626" }} onClick={() => remover(i)} title="Remover">🗑️</button>
              </div>
              <textarea lang="pt-BR" spellCheck placeholder="Texto da mensagem… (pode deixar vazio se for só o anexo)" rows={3} value={r.texto} onChange={(e) => set(i, "texto", e.target.value)} style={{ width: "100%", resize: "vertical", fontFamily: "inherit", fontSize: 13 }} />
              {/* Anexo opcional: foto/arquivo que vai junto quando você escolher esta resposta na conversa. */}
              <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6, flexWrap: "wrap" }}>
                {r.arquivo_key
                  ? <span style={{ display: "inline-flex", alignItems: "center", gap: 6, background: "var(--bg-soft,#f1f5f9)", borderRadius: 8, padding: "5px 10px", fontSize: 12.5, maxWidth: "100%" }}>
                      {r.arquivo_ct?.startsWith("image/") ? "🖼️" : r.arquivo_ct?.startsWith("audio/") ? "🎤" : "📎"}
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 220 }}>{r.arquivo_nome || "anexo"}</span>
                      <button onClick={() => setArq(i, { arquivo_key: undefined, arquivo_nome: undefined, arquivo_ct: undefined })} title="Remover anexo" style={{ background: "transparent", border: 0, cursor: "pointer", color: "#dc2626", fontSize: 14, lineHeight: 1 }}>✕</button>
                    </span>
                  : <label className="btn btn-soft" style={{ fontSize: 12, cursor: subindoIdx === i ? "default" : "pointer" }}>
                      {subindoIdx === i ? "Subindo…" : "📎 Anexar foto/arquivo"}
                      <input type="file" accept="image/*,application/pdf,.pdf,.doc,.docx,.xls,.xlsx,audio/*,.xml,.csv,.txt,.zip,text/xml,application/xml" style={{ display: "none" }} disabled={subindoIdx != null} onChange={(e) => { const f = e.target.files?.[0]; if (f) anexar(i, f); e.currentTarget.value = ""; }} />
                    </label>}
              </div>
            </div>
          ))}
          <button className="btn btn-soft" onClick={add} style={{ width: "100%" }}>＋ Nova resposta</button>
        </div>
        <div className="modal-ft">
          <button className="btn" onClick={onFechar}>Cancelar</button>
          <button className="kbtn go" disabled={busy} onClick={salvar}>{busy ? "Salvando…" : (empresaMode ? "Salvar (empresa)" : "Salvar respostas")}</button>
        </div>
      </div>
    </div>
  );
}

// ── Equipe: números do time que a Big NÃO atende automaticamente ──────────────────
function EquipeModal({ onFechar }: { onFechar: () => void }) {
  const [numeros, setNumeros] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [busy, setBusy] = useState(false);
  const [salvou, setSalvou] = useState(false);
  useEffect(() => { api.atendConfig().then((c) => setNumeros(c.equipe_numeros || "")).catch(() => {}).finally(() => setCarregando(false)); }, []);
  async function salvar() {
    setBusy(true);
    try { await api.atendSalvarEquipe(numeros); setSalvou(true); setTimeout(() => setSalvou(false), 2200); }
    catch { dialog.alerta("Não consegui salvar."); } finally { setBusy(false); }
  }
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 480, width: "96vw" }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>👥 Equipe</h2>
          <button className="modal-x" onClick={onFechar}>✕</button>
        </div>
        <p className="muted" style={{ fontSize: 13, marginTop: 0, lineHeight: 1.5 }}>
          Números da <b>equipe</b> que a Big <b>NÃO</b> deve atender. Assim vocês falam com esse WhatsApp (testar, avisar algo) <b>sem o robô responder</b>. Um número por linha, com DDD.
        </p>
        {carregando ? <div className="muted">Carregando…</div> : (
          <textarea value={numeros} onChange={(e) => setNumeros(e.target.value)} rows={6} placeholder={"35 9 9999-9999\n11 98888-7777"} style={{ width: "100%", resize: "vertical", fontFamily: "inherit" }} />
        )}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 10, alignItems: "center" }}>
          {salvou && <span style={{ color: "#16a34a", fontSize: 13, fontWeight: 700 }}>✓ Salvo</span>}
          <button className="btn btn-soft" onClick={onFechar}>Fechar</button>
          <button className="btn btn-primary" disabled={busy || carregando} onClick={salvar}>{busy ? "Salvando…" : "Salvar"}</button>
        </div>
      </div>
    </div>
  );
}

// ── Criar / organizar colunas do quadro (gestor) ──────────────────────────────────
function ColunasModal({ onFechar, onSalvo }: { onFechar: () => void; onSalvo: () => void }) {
  const [colunas, setColunas] = useState<import("../api").AtendColuna[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.atendColunas().then((r) => setColunas(r.colunas)).catch(() => {}).finally(() => setCarregando(false)); }, []);
  const mover = (i: number, dir: number) => setColunas((cs) => { const n = [...cs]; const j = i + dir; if (j < 0 || j >= n.length) return n; [n[i], n[j]] = [n[j], n[i]]; return n; });
  const setCampo = (i: number, k: "label" | "cor", v: string) => setColunas((cs) => cs.map((c, idx) => (idx === i ? { ...c, [k]: v } : c)));
  const add = () => setColunas((cs) => [...cs, { id: "col-" + Math.random().toString(36).slice(2, 9), label: "Nova coluna", cor: "#64748b", custom: true }]);
  const remover = (i: number) => setColunas((cs) => cs.filter((_, idx) => idx !== i));
  async function salvar() {
    setBusy(true);
    try {
      const extra = colunas.filter((c) => c.custom).map((c) => ({ id: c.id, label: c.label, cor: c.cor }));
      const ordem = colunas.map((c) => c.id);
      await api.atendSalvarColunas(extra, ordem);
      onSalvo();
    } catch { dialog.alerta("Não consegui salvar as colunas."); } finally { setBusy(false); }
  }
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 520, width: "min(520px,96vw)" }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-hd" style={{ background: "linear-gradient(130deg,#0ea5e9,#4f46e5)" }}>
          <div className="modal-hd-top"><span className="modal-pills"><span className="modal-pill">🗂️ Colunas do quadro</span></span><button className="modal-x" onClick={onFechar}>✕</button></div>
        </div>
        <div className="modal-bd">
          <div className="muted2" style={{ marginBottom: 10, fontSize: 12.5 }}>Use as setas pra reordenar. Você pode <b>criar novas colunas</b> e arrastar os cards pra elas. As colunas padrão do sistema não podem ser apagadas (só reordenadas).</div>
          {carregando ? <p className="muted">Carregando…</p> : colunas.map((c, i) => (
            <div key={c.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 6px", borderBottom: "1px solid var(--line,#f1f5f9)" }}>
              <div style={{ display: "flex", flexDirection: "column" }}>
                <button className="btn btn-soft" style={{ padding: "0 6px", lineHeight: 1.1 }} disabled={i === 0} onClick={() => mover(i, -1)}>▲</button>
                <button className="btn btn-soft" style={{ padding: "0 6px", lineHeight: 1.1 }} disabled={i === colunas.length - 1} onClick={() => mover(i, 1)}>▼</button>
              </div>
              <input type="color" value={/^#/.test(c.cor) ? c.cor : "#64748b"} onChange={(e) => setCampo(i, "cor", e.target.value)} disabled={!c.custom} style={{ width: 34, height: 34, padding: 0, border: "none", background: "none" }} title={c.custom ? "Cor" : "Cor da coluna padrão"} />
              <input value={c.label} onChange={(e) => setCampo(i, "label", e.target.value)} disabled={!c.custom} style={{ flex: 1 }} />
              {c.custom ? <button className="btn btn-soft" style={{ color: "#dc2626" }} onClick={() => remover(i)} title="Remover">🗑️</button> : <span className="muted2" style={{ fontSize: 10.5, width: 46, textAlign: "center" }}>padrão</span>}
            </div>
          ))}
          <button className="btn btn-soft" onClick={add} style={{ width: "100%", marginTop: 10 }}>＋ Nova coluna</button>
        </div>
        <div className="modal-ft">
          <button className="btn" onClick={onFechar}>Cancelar</button>
          <button className="kbtn go" disabled={busy} onClick={salvar}>{busy ? "Salvando…" : "Salvar"}</button>
        </div>
      </div>
    </div>
  );
}

// ── Nova conversa: escolhe um contato do WhatsApp (ou digita o número) e manda a 1ª msg ──
type Contato = { nome: string; telefone: string; origem: "cliente" | "whats" | "colado" | "crm" | "catalogo"; cidade?: string | null; uf?: string | null; falou?: boolean; palavras?: string; emCamp?: boolean; campNome?: string; campData?: string | null; foto?: string | null; rep?: string | null; ultimaSaida?: string | null; coluna?: string | null; lojista?: boolean; tipoPessoa?: "lojista" | "consumidor"; cliente_fantasia?: string | null; cliente_razao?: string | null; cliente_cod?: string | null; cliente_doc?: string | null };
const identDoCadastro = (c: import("../api").ClienteCrm) => ({ cliente_fantasia: c.fantasia, cliente_razao: c.razao_social, cliente_cod: c.codigo_erp, cliente_doc: c.cnpj });
function NovaConversa({ onFechar, onAbrir, onMudou }: { onFechar: () => void; onAbrir: (id: string) => void; onMudou: () => void }) {
  const [contatos, setContatos] = useState<Contato[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [busca, setBusca] = useState("");
  const [sel, setSel] = useState<Contato | null>(null);
  const [telManual, setTelManual] = useState("");
  const [texto, setTexto] = useState("");
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState("");
  const [respostas, setRespostas] = useState<RespostaPronta[]>([]);   // respostas prontas p/ escolher
  const [anexo, setAnexo] = useState<File | null>(null);              // anexo opcional (arquivo local)
  const [respAnexo, setRespAnexo] = useState<{ arquivo_key: string; arquivo_nome?: string; arquivo_ct?: string } | null>(null); // anexo da resposta pronta escolhida
  useEffect(() => {
    Promise.allSettled([api.atendRespostasEmpresa(), api.atendRespostas()]).then(([e, m]) => {
      const emp = e.status === "fulfilled" ? e.value : [];
      const min = m.status === "fulfilled" ? m.value : [];
      // Inclui respostas que têm TEXTO ou ANEXO (uma resposta pode ser só um vídeo/foto).
      setRespostas([...emp, ...min].filter((r) => r.texto.trim() || r.arquivo_key));
    });
  }, []);

  useEffect(() => {
    // Junta a BASE DE CLIENTES (nome comercial, cidade) com os contatos do WhatsApp,
    // sem repetir número. Assim dá pra achar o cliente pelo nome da loja mesmo que
    // ele não esteja salvo na agenda do celular.
    Promise.allSettled([api.listarClientesCrm(), api.atendContatosWhatsapp()]).then(([cl, w]) => {
      const lista: Contato[] = [];
      const vistos = new Set<string>();
      const add = (nome: string, tel: string, origem: "cliente" | "whats", cidade?: string | null, uf?: string | null, foto?: string | null, ident?: ReturnType<typeof identDoCadastro>) => {
        const d = (tel || "").replace(/\D/g, "");
        if (d.length < 10) return;
        const key = d.slice(-11);
        if (vistos.has(key)) return;
        vistos.add(key);
        lista.push({ nome: nome || telBonito(d), telefone: d, origem, cidade, uf, foto: foto || null, ...ident });
      };
      if (cl.status === "fulfilled") for (const c of cl.value) add(c.nome, c.whatsapp || "", "cliente", c.cidade, c.uf, null, identDoCadastro(c));
      if (w.status === "fulfilled") for (const c of (w.value.contatos || [])) add(c.nome, c.telefone, "whats", null, null, c.foto);
      lista.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
      setContatos(lista);
      if (cl.status !== "fulfilled" && w.status !== "fulfilled") setErro("Não consegui carregar os contatos agora. Digite o número abaixo.");
      else if (w.status === "fulfilled" && w.value.erro && lista.length === 0) setErro("Conecte o WhatsApp (Z-API) pra puxar sua agenda. Você ainda pode digitar o número abaixo.");
    }).finally(() => setCarregando(false));
  }, []);

  const filtrados = (() => {
    const q = busca.trim().toLowerCase();
    if (!q) return contatos.slice(0, 300);
    const dig = q.replace(/\D/g, "");
    return contatos.filter((c) =>
      casaCliente({ ...c, cliente_nome: c.nome }, q) || (dig.length >= 3 && c.telefone.includes(dig))
    ).slice(0, 300);
  })();

  async function enviar() {
    const tel = (sel?.telefone || telManual).replace(/\D/g, "");
    if (tel.length < 10) { dialog.alerta("Escolha um contato ou digite um número válido (com DDD)."); return; }
    if (!texto.trim() && !anexo && !respAnexo) { dialog.alerta("Escreva a primeira mensagem ou anexe um arquivo."); return; }
    setBusy(true);
    try {
      const u = getUser();
      const autor = u?.nome || "Atendente";
      // Se a resposta pronta escolhida tem ANEXO (vídeo/foto), a conversa abre SEM texto e o
      // anexo + texto vão juntos via enviar-resposta (mídia + texto como mensagem separada).
      const r = await api.atendNovaConversa({ telefone: tel, texto: respAnexo ? undefined : (texto.trim() || undefined), nome: sel?.nome, responsavel: autor });
      if (respAnexo) {
        try { await api.atendEnviarResposta(r.conversa_id, { arquivo_key: respAnexo.arquivo_key, arquivo_nome: respAnexo.arquivo_nome, texto: texto.trim(), autor }); }
        catch (e) { dialog.alerta("Conversa criada, mas não consegui enviar o anexo da resposta: " + ((e as Error)?.message || "erro")); }
      }
      if (anexo) {
        try { await api.atendEnviarArquivo(r.conversa_id, anexo, autor); }
        catch (e) { dialog.alerta("Conversa criada, mas não consegui enviar o anexo: " + ((e as Error)?.message || "erro")); }
      }
      onMudou();
      onAbrir(r.conversa_id);
    } catch (e) { dialog.alerta((e as Error).message || "Não consegui enviar."); }
    finally { setBusy(false); }
  }

  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 520, width: "96vw" }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
          <h2 style={{ margin: 0 }}>➕ Nova conversa</h2>
          <button className="modal-x" onClick={onFechar}>✕</button>
        </div>
        {erro && <div style={{ fontSize: 12.5, marginBottom: 8, color: "#b45309", background: "#fffbeb", border: "1px solid #fde68a", borderRadius: 8, padding: "7px 10px" }}>{erro}</div>}
        <input placeholder="🔎 Buscar pelo nome da loja, pessoa ou número…" value={busca} onChange={(e) => setBusca(e.target.value)} autoFocus style={{ width: "100%", marginBottom: 6 }} />
        {!carregando && <div className="muted" style={{ fontSize: 11.5, marginBottom: 6 }}>{busca.trim() ? `${filtrados.length} resultado(s)` : `${contatos.length} contato(s) — base de clientes + WhatsApp`}</div>}
        <div style={{ maxHeight: 240, overflowY: "auto", border: "1px solid var(--line)", borderRadius: 10, marginBottom: 10 }}>
          {carregando ? <div className="muted" style={{ padding: 12 }}>Carregando contatos…</div>
            : filtrados.length === 0 ? <div className="muted" style={{ padding: 12 }}>Nenhum contato encontrado. Digite o número abaixo. 👇</div>
            : filtrados.map((c) => (
              <button key={c.origem + c.telefone} type="button" onClick={() => { setSel(c); setTelManual(""); }} style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", textAlign: "left", padding: "8px 12px", border: "none", borderBottom: "1px solid var(--line)", background: sel?.telefone === c.telefone ? "#eef2ff" : "transparent", cursor: "pointer", color: "var(--ink)" }}>
                <span style={{ flex: "0 0 auto", width: 34, height: 34, borderRadius: "50%", display: "grid", placeItems: "center", overflow: "hidden", background: c.foto ? "#e5e7eb" : corDoNome(c.nome), color: "#fff", fontSize: 12.5, fontWeight: 800 }}>
                  {c.foto ? <img src={c.foto} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : iniciais(c.nome)}
                </span>
                <span style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}><b><ClienteNome c={{ ...c, cliente_nome: c.nome }} /></b> <span className="muted" style={{ fontSize: 12 }}>{telBonito(c.telefone)}</span></div>
                  <div className="muted" style={{ fontSize: 11.5 }}>
                    {c.origem === "cliente" ? "📇 Cliente da base" : "📱 WhatsApp"}{c.cidade ? ` · ${c.cidade}${c.uf ? "/" + c.uf : ""}` : ""}
                  </div>
                </span>
              </button>
            ))}
        </div>
        <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>ou digite o número (com DDD):</div>
        <input placeholder="Ex.: 35 9 9999-9999" value={telManual} onChange={(e) => { setTelManual(e.target.value); setSel(null); }} style={{ width: "100%", marginBottom: 10 }} />
        {/* Escolher uma RESPOSTA PRONTA: joga o texto no campo (dá pra editar). */}
        {respostas.length > 0 && (
          <select defaultValue="" onChange={(e) => { const r = respostas[Number(e.target.value)]; if (r) { setTexto(r.texto); setRespAnexo(r.arquivo_key ? { arquivo_key: r.arquivo_key, arquivo_nome: r.arquivo_nome, arquivo_ct: r.arquivo_ct } : null); } e.currentTarget.selectedIndex = 0; }}
            style={{ width: "100%", marginBottom: 6, fontSize: 13, padding: "8px 9px", borderRadius: 8, border: "1px solid var(--line)", background: "var(--bg-soft,#fff)", color: "var(--ink)", fontFamily: "inherit" }}>
            <option value="">📋 Usar uma resposta pronta…</option>
            {respostas.map((r, i) => <option key={i} value={i}>{(r.arquivo_key ? "📎 " : "") + (r.titulo || r.texto.slice(0, 40) || "anexo")}</option>)}
          </select>
        )}
        {respAnexo && (
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6, background: "#ecfeff", border: "1px solid #a5f3fc", borderRadius: 8, padding: "5px 10px", fontSize: 12.5, color: "#155e75" }}>
            {respAnexo.arquivo_ct?.startsWith("image/") ? "🖼️" : respAnexo.arquivo_ct?.startsWith("video/") ? "🎬" : "📎"}
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>Anexo da resposta: {respAnexo.arquivo_nome || "arquivo"} — vai junto</span>
            <button onClick={() => setRespAnexo(null)} title="Não enviar o anexo" style={{ background: "transparent", border: 0, cursor: "pointer", color: "#0e7490", fontSize: 14, lineHeight: 1 }}>✕</button>
          </div>
        )}
        <textarea lang="pt-BR" spellCheck placeholder="Escreva a primeira mensagem… (opcional se anexar arquivo)" value={texto} onChange={(e) => setTexto(e.target.value)} rows={3} style={{ width: "100%", resize: "vertical", fontFamily: "inherit", marginBottom: 8 }} />
        {/* Anexo opcional (foto/arquivo) — enviado logo depois da mensagem. */}
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 10, flexWrap: "wrap" }}>
          {anexo
            ? <span style={{ display: "inline-flex", alignItems: "center", gap: 6, background: "var(--bg-soft,#f1f5f9)", borderRadius: 8, padding: "5px 10px", fontSize: 12.5, maxWidth: "100%" }}>
                {anexo.type.startsWith("image/") ? "🖼️" : anexo.type.startsWith("video/") ? "🎬" : "📎"}
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 240 }}>{anexo.name}</span>
                <button onClick={() => setAnexo(null)} title="Remover anexo" style={{ background: "transparent", border: 0, cursor: "pointer", color: "#dc2626", fontSize: 14, lineHeight: 1 }}>✕</button>
              </span>
            : <label className="btn btn-soft" style={{ fontSize: 12.5, cursor: "pointer" }}>📎 Anexar foto/arquivo
                <input type="file" accept="image/*,video/*,application/pdf,.pdf,.doc,.docx,.xls,.xlsx,audio/*,.xml,.csv,.txt,.zip,text/xml,application/xml" style={{ display: "none" }}
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) { if (f.size > 40 * 1024 * 1024) { dialog.alerta("Arquivo acima de 40 MB. Comprima e tente de novo."); } else setAnexo(f); } e.currentTarget.value = ""; }} />
              </label>}
        </div>
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <button className="btn btn-soft" onClick={onFechar}>Cancelar</button>
          <button className="btn btn-primary" disabled={busy} onClick={enviar}>{busy ? "Enviando…" : "📤 Enviar e abrir"}</button>
        </div>
      </div>
    </div>
  );
}

// ── Postar em grupo: a Big posta no grupo (agora/agendado/recorrente) com link "chamar no privado" ──
// ── Reservas: cadastra a "peça" (arte + dados + quantidade) e vê a FILA de quem pediu primeiro ──
type ReservaPeca = { id: string; nome: string; cor: string | null; tamanho: string | null; quantidade: number; foto_url: string | null; ativo: number; criado_em: string; reservadas: number };
type ReservaFila = { id: string; conversa_id: string | null; telefone: string | null; cliente_nome: string | null; cliente_fantasia?: string | null; cliente_razao?: string | null; cliente_cod?: string | null; cliente_doc?: string | null; quando: string; status: string; obs: string | null };
function ReservasModal({ onFechar }: { onFechar: () => void }) {
  const [pecas, setPecas] = useState<ReservaPeca[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [form, setForm] = useState(false);            // form de nova/editar peça aberto
  const [editId, setEditId] = useState<string | null>(null);
  const [nome, setNome] = useState(""); const [cor, setCor] = useState(""); const [tam, setTam] = useState(""); const [qtd, setQtd] = useState("1");
  const [foto, setFoto] = useState<string | null>(null); const [subindo, setSubindo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [aberta, setAberta] = useState<string | null>(null);       // peça com a fila aberta
  const [fila, setFila] = useState<Record<string, ReservaFila[]>>({});
  const arqRef = useRef<HTMLInputElement>(null);
  function carregar() { api.atendReservaPecas().then((r) => setPecas(r.pecas)).catch(() => {}).finally(() => setCarregando(false)); }
  useEffect(() => { carregar(); }, []);
  async function subir(file: File) {
    if (file.size > 40 * 1024 * 1024) { dialog.alerta("Imagem muito grande (máx. 40MB)."); return; }
    setSubindo(true);
    try { const r = await api.atendCampanhaUpload(file); if (r.error) { dialog.alerta(r.error); return; } setFoto(r.url); }
    catch { dialog.alerta("Não consegui subir a arte."); } finally { setSubindo(false); }
  }
  function limparForm() { setForm(false); setEditId(null); setNome(""); setCor(""); setTam(""); setQtd("1"); setFoto(null); }
  async function salvar() {
    if (!nome.trim()) { dialog.alerta("Dê um nome pra peça."); return; }
    setBusy(true);
    try {
      const r = await api.atendReservaSalvarPeca({ id: editId || undefined, nome: nome.trim(), cor: cor.trim() || undefined, tamanho: tam.trim() || undefined, quantidade: Math.max(1, Number(qtd) || 1), foto_url: foto || undefined });
      if (r.error) { dialog.alerta(r.error); return; }
      limparForm(); carregar();
    } catch { dialog.alerta("Não consegui salvar a peça."); } finally { setBusy(false); }
  }
  function editar(p: ReservaPeca) { setEditId(p.id); setNome(p.nome); setCor(p.cor || ""); setTam(p.tamanho || ""); setQtd(String(p.quantidade)); setFoto(p.foto_url); setForm(true); }
  async function apagar(p: ReservaPeca) { if (!(await dialog.confirmarTexto(`Apagar a peça "${p.nome}" e todas as reservas dela?`))) return; await api.atendReservaDelPeca(p.id).catch(() => {}); carregar(); }
  async function abrirFila(id: string) {
    if (aberta === id) { setAberta(null); return; }
    setAberta(id);
    try { const r = await api.atendReservaFila(id); setFila((f) => ({ ...f, [id]: r.fila })); } catch { /* ok */ }
  }
  async function recFila(pecaId: string) { try { const r = await api.atendReservaFila(pecaId); setFila((f) => ({ ...f, [pecaId]: r.fila })); } catch { /* ok */ } carregar(); }
  async function mudarStatus(pecaId: string, rid: string, st: string) { await api.atendReservaStatus(rid, st).catch(() => {}); recFila(pecaId); }
  async function delReserva(pecaId: string, rid: string) { if (!(await dialog.confirmarTexto("Remover esta reserva da fila?"))) return; await api.atendReservaDel(rid).catch(() => {}); recFila(pecaId); }
  const dtBr = (s: string) => { try { return new Date(s.replace(" ", "T") + "Z").toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); } catch { return s; } };
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 720, width: "min(720px,95vw)" }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-hd" style={{ background: "linear-gradient(130deg,#0d9488,#4f46e5)" }}>
          <div className="modal-hd-top"><span className="modal-pills"><span className="modal-pill">📋 Reservas</span></span><button className="modal-x" onClick={onFechar}>✕</button></div>
        </div>
        <div className="modal-bd">
          <div className="muted2" style={{ fontSize: 12.5, marginBottom: 12 }}>Cadastre a <b>peça</b> (a arte com foto + nome + cor + tamanho + quantidade). Quando o cliente pedir no privado, você reserva pra ele <b>dentro da conversa</b> — aqui você vê a <b>fila de quem pediu primeiro</b>. 🥇</div>
          {!form
            ? <button className="btn btn-primary" onClick={() => { limparForm(); setForm(true); }} style={{ marginBottom: 14 }}>➕ Nova peça</button>
            : (
              <div style={{ border: "1px solid var(--line)", borderRadius: 12, padding: 14, marginBottom: 14, background: "var(--bg-soft,#f8fafc)" }}>
                <div style={{ fontWeight: 800, fontSize: 14, marginBottom: 10 }}>{editId ? "Editar peça" : "Nova peça"}</div>
                <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
                  <div style={{ flexShrink: 0 }}>
                    <input ref={arqRef} type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; if (f) subir(f); e.currentTarget.value = ""; }} />
                    {foto
                      ? <div style={{ position: "relative" }}><img src={foto} alt="arte" style={{ width: 120, height: 120, objectFit: "cover", borderRadius: 10, border: "1px solid var(--line)" }} /><button onClick={() => setFoto(null)} title="Trocar" style={{ position: "absolute", top: 4, right: 4, background: "#0009", color: "#fff", border: 0, borderRadius: 6, cursor: "pointer", fontSize: 11, padding: "2px 6px" }}>✕</button></div>
                      : <button className="btn btn-soft" disabled={subindo} onClick={() => arqRef.current?.click()} style={{ width: 120, height: 120, borderRadius: 10, fontSize: 12 }}>{subindo ? "Subindo…" : "🖼️ Subir arte"}</button>}
                  </div>
                  <div style={{ flex: 1, minWidth: 220, display: "grid", gap: 8 }}>
                    <label className="fld full">Nome da peça<input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Manta Lumi" /></label>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <label className="fld" style={{ flex: 1, minWidth: 90 }}>Cor<input value={cor} onChange={(e) => setCor(e.target.value)} placeholder="Bege" /></label>
                      <label className="fld" style={{ flex: 1, minWidth: 90 }}>Tamanho<input value={tam} onChange={(e) => setTam(e.target.value)} placeholder="Único / G" /></label>
                      <label className="fld" style={{ width: 110 }}>Quantidade<input type="number" min={1} max={9999} value={qtd} onChange={(e) => setQtd(e.target.value)} /></label>
                    </div>
                  </div>
                </div>
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
                  <button className="btn btn-soft" onClick={limparForm}>Cancelar</button>
                  <button className="btn btn-primary" disabled={busy} onClick={salvar}>{busy ? "Salvando…" : "💾 Salvar peça"}</button>
                </div>
              </div>
            )}
          {carregando ? <div className="muted" style={{ padding: 16 }}>Carregando…</div>
            : pecas.length === 0 ? <div className="muted" style={{ padding: 20, textAlign: "center", border: "1px dashed var(--line)", borderRadius: 12 }}>Nenhuma peça cadastrada. Clique em <b>➕ Nova peça</b>.</div>
            : pecas.map((p) => {
              const disp = Math.max(0, p.quantidade - p.reservadas);
              return (
                <div key={p.id} style={{ border: "1px solid var(--line)", borderRadius: 12, marginBottom: 10, overflow: "hidden", opacity: p.ativo ? 1 : 0.6 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 12, padding: 12 }}>
                    {p.foto_url ? <img src={p.foto_url} alt="" style={{ width: 56, height: 56, objectFit: "cover", borderRadius: 8, border: "1px solid var(--line)", flexShrink: 0 }} /> : <div style={{ width: 56, height: 56, borderRadius: 8, background: "var(--bg-soft,#eef2f7)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>🧶</div>}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 800, fontSize: 13.5, color: "var(--ink)" }}>{p.nome}</div>
                      <div className="muted2" style={{ fontSize: 12 }}>{[p.cor, p.tamanho].filter(Boolean).join(" · ") || "—"}</div>
                      <div style={{ fontSize: 12, marginTop: 2 }}><b style={{ color: disp > 0 ? "#0d9488" : "#b91c1c" }}>{disp} disponível(is)</b> <span className="muted2">· {p.reservadas} reservada(s) de {p.quantidade}</span></div>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 5, flexShrink: 0 }}>
                      <button className="btn btn-soft" style={{ fontSize: 11.5, padding: "4px 10px", fontWeight: 700 }} onClick={() => abrirFila(p.id)}>🥇 {aberta === p.id ? "Ocultar fila" : "Ver fila"}</button>
                      <div style={{ display: "flex", gap: 5 }}>
                        <button className="btn btn-soft" style={{ fontSize: 11, padding: "3px 8px" }} onClick={() => editar(p)}>✏️</button>
                        <button className="btn btn-soft" style={{ fontSize: 11, padding: "3px 8px", color: "#dc2626" }} onClick={() => apagar(p)}>🗑️</button>
                      </div>
                    </div>
                  </div>
                  {aberta === p.id && (
                    <div style={{ borderTop: "1px solid var(--line)", padding: 10, background: "var(--bg-soft,#f8fafc)" }}>
                      {!fila[p.id] ? <div className="muted2" style={{ fontSize: 12 }}>Carregando fila…</div>
                        : (() => { const ativos = fila[p.id].filter((r) => r.status !== "cancelado"); if (fila[p.id].length === 0) return <div className="muted2" style={{ fontSize: 12 }}>Ninguém reservou ainda. Reserve pelo botão 🛒 dentro da conversa do cliente.</div>;
                          let pos = 0;
                          return fila[p.id].map((r) => {
                            const cancel = r.status === "cancelado";
                            if (!cancel) pos++;
                            const leva = !cancel && pos <= p.quantidade;
                            return (
                              <div key={r.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 4px", borderBottom: "1px solid var(--line)", opacity: cancel ? 0.5 : 1 }}>
                                <span style={{ width: 26, textAlign: "center", fontSize: 13, fontWeight: 800 }}>{cancel ? "—" : pos + "º"}</span>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                  <div style={{ fontSize: 12.5, fontWeight: 600, color: "var(--ink)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.cliente_nome ? <ClienteNome c={r} /> : telBonito(r.telefone || "") || "Cliente"}</div>
                                  <div className="muted2" style={{ fontSize: 11 }}>{dtBr(r.quando)}{r.telefone ? ` · ${telBonito(r.telefone)}` : ""}</div>
                                </div>
                                {!cancel && <span className="at-chip" style={{ fontSize: 10, background: r.status === "confirmado" ? "#dcfce7" : leva ? "#ccfbf1" : "#fef9c3", color: r.status === "confirmado" ? "#166534" : leva ? "#0f766e" : "#854d0e" }}>{r.status === "confirmado" ? "✅ Confirmado" : leva ? "🥇 Vai levar" : "⏳ Espera"}</span>}
                                {cancel && <span className="at-chip" style={{ fontSize: 10, background: "#fee2e2", color: "#991b1b" }}>Cancelado</span>}
                                <div style={{ display: "flex", gap: 4, flexShrink: 0 }}>
                                  {r.status !== "confirmado" && !cancel && <button className="btn btn-soft" style={{ fontSize: 10.5, padding: "2px 7px", color: "#166534", fontWeight: 700 }} title="Confirmar" onClick={() => mudarStatus(p.id, r.id, "confirmado")}>✓</button>}
                                  {!cancel ? <button className="btn btn-soft" style={{ fontSize: 10.5, padding: "2px 7px", color: "#b45309" }} title="Cancelar (sai da fila, os de baixo sobem)" onClick={() => mudarStatus(p.id, r.id, "cancelado")}>Cancelar</button>
                                    : <button className="btn btn-soft" style={{ fontSize: 10.5, padding: "2px 7px" }} title="Voltar pra fila" onClick={() => mudarStatus(p.id, r.id, "reservado")}>↩</button>}
                                  <button className="btn btn-soft" style={{ fontSize: 10.5, padding: "2px 6px", color: "#dc2626" }} title="Apagar" onClick={() => delReserva(p.id, r.id)}>🗑️</button>
                                </div>
                              </div>
                            );
                          });
                        })()}
                    </div>
                  )}
                </div>
              );
            })}
        </div>
      </div>
    </div>
  );
}

function GruposModal({ onFechar }: { onFechar: () => void }) {
  const [grupos, setGrupos] = useState<{ id: string; nome: string }[]>([]);
  const [numeroBig, setNumeroBig] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [mensagem, setMensagem] = useState("");
  const [comLink, setComLink] = useState(true);
  const [linkTexto, setLinkTexto] = useState("Oi! Vi no grupo e quero atendimento 💛");
  const [anexo, setAnexo] = useState<{ url: string; tipo: string; nome: string; ext: string } | null>(null);
  const [subindo, setSubindo] = useState(false);
  const [quando, setQuando] = useState<"agora" | "agendar" | "diaria" | "semanal">("agora");
  const [dataHora, setDataHora] = useState("");     // datetime-local (agendar)
  const [hora, setHora] = useState("09:00");        // recorrente
  const [diaSemana, setDiaSemana] = useState("1");  // 0=dom..6=sáb
  const [busy, setBusy] = useState(false);
  const [buscando, setBuscando] = useState(false);
  const [agendados, setAgendados] = useState<{ id: string; grupo_nome: string | null; mensagem: string; recorrencia: string; dia_semana: number | null; hora: string | null; quando: string | null; ativo: number }[]>([]);
  const arqRef = useRef<HTMLInputElement>(null);
  const DIAS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
  function carregarAgendados() { api.atendGruposAgendados().then((r) => setAgendados(r.posts)).catch(() => {}); }
  async function buscarGrupos() {
    setBuscando(true);
    try {
      const r = await api.atendGruposBuscar();
      if (r.error) { dialog.alerta(r.error); return; }
      setGrupos(r.grupos);
      dialog.alerta(r.achados > 0 ? `✓ Encontrei ${r.achados} grupo(s) novo(s)!` : (r.grupos.length ? "Nenhum grupo novo — os que apareceram já estavam na lista." : "Não encontrei grupos. Confirme que o número da Big está nos grupos e tente de novo."));
    } catch { dialog.alerta("Não consegui buscar os grupos agora."); } finally { setBuscando(false); }
  }
  async function verDiagnostico() {
    try {
      const r = await api.atendGruposDiagnostico();
      if (r.error) { dialog.alerta(r.error); return; }
      if (!r.ultimo) { dialog.alerta("Ainda não há registro de envio. Faça um post primeiro, depois clique aqui."); return; }
      let txt = r.ultimo; try { txt = JSON.stringify(JSON.parse(r.ultimo), null, 2); } catch { /* mostra cru */ }
      dialog.alerta("🔧 Resposta do WhatsApp no último envio:\n\n" + txt);
    } catch { dialog.alerta("Não consegui ler o diagnóstico agora."); }
  }
  useEffect(() => {
    api.atendGruposLista().then((r) => { setGrupos(r.grupos); setNumeroBig(r.numero_big || ""); }).catch(() => {});
    carregarAgendados();
  }, []);
  async function subirAnexo(file: File) {
    if (file.size > 40 * 1024 * 1024) { dialog.alerta("Arquivo muito grande (máx. 40MB)."); return; }
    setSubindo(true);
    try { const r = await api.atendCampanhaUpload(file); if (r.error) { dialog.alerta(r.error); return; } setAnexo({ url: r.url, tipo: r.tipo, nome: r.nome, ext: r.ext }); }
    catch { dialog.alerta("Não consegui subir o arquivo."); } finally { setSubindo(false); }
  }
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  function payloadBase() {
    return { grupos: grupos.filter((g) => sel.has(g.id)).map((g) => ({ id: g.id, nome: g.nome })), mensagem: mensagem.trim(), comLink, linkTexto: linkTexto.trim(), arquivo_url: anexo?.url, arquivo_tipo: anexo?.tipo, arquivo_nome: anexo?.nome, arquivo_ext: anexo?.ext };
  }
  async function validar(): Promise<boolean> {
    if (sel.size === 0) { dialog.alerta("Escolha pelo menos um grupo."); return false; }
    // Precisa ter ALGO pra postar: uma mensagem, um anexo, OU o link "chamar no privado" (que já tem texto).
    const temLink = comLink && !!numeroBig;
    if (!mensagem.trim() && !anexo && !temLink) { dialog.alerta("✍️ Escreva a mensagem no campo MENSAGEM (é o que vai ser postado no grupo). Ou anexe uma foto/arquivo."); return false; }
    if (comLink && !numeroBig) { if (!(await dialog.confirmarTexto("⚠️ Ainda não sei o número da Big pra montar o link 'chamar no privado' (ele aparece depois que chegar uma mensagem no WhatsApp, ou você preenche na Config). Postar mesmo assim, SEM o link?"))) return false; }
    return true;
  }
  async function postarAgora() {
    if (!(await validar())) return;
    if (!(await dialog.confirmarTexto(`Postar agora em ${sel.size} grupo(s)?`))) return;
    setBusy(true);
    try {
      const r = await api.atendGrupoPostar(payloadBase());
      if (r.error) { dialog.alerta(r.error); return; }
      dialog.alerta(`✓ Postado em ${r.enviados} grupo(s).` + (r.falhas?.length ? `\n\nNão foi em: ${r.falhas.join(", ")}` : ""));
      if (r.enviados > 0) { setMensagem(""); setAnexo(null); setSel(new Set()); }
    } catch { dialog.alerta("Não consegui postar agora."); } finally { setBusy(false); }
  }
  async function agendar() {
    if (!(await validar())) return;
    const b: Parameters<typeof api.atendGrupoAgendar>[0] = payloadBase();
    if (quando === "agendar") {
      if (!dataHora) { dialog.alerta("Escolha a data e a hora."); return; }
      const ts = new Date(dataHora).getTime();
      if (!ts || ts <= Date.now()) { dialog.alerta("Escolha uma data/hora futura."); return; }
      b.quando = ts;
    } else {
      b.recorrencia = quando; b.hora = hora;
      if (quando === "semanal") b.dia_semana = Number(diaSemana);
    }
    const quandoTxt = quando === "agendar" ? `em ${new Date(dataHora).toLocaleString("pt-BR")}` : quando === "diaria" ? `todo dia às ${hora}` : `toda ${DIAS[Number(diaSemana)]} às ${hora}`;
    if (!(await dialog.confirmarTexto(`Agendar post em ${sel.size} grupo(s) — ${quandoTxt}?`))) return;
    setBusy(true);
    try {
      const r = await api.atendGrupoAgendar(b);
      if (r.error) { dialog.alerta(r.error); return; }
      dialog.alerta(`✓ Agendado! (${r.criados} grupo[s])`);
      setMensagem(""); setAnexo(null); setSel(new Set()); carregarAgendados();
    } catch { dialog.alerta("Não consegui agendar."); } finally { setBusy(false); }
  }
  async function toggleAtivo(id: string, on: boolean) { await api.atendGrupoAgendadoAtivo(id, on).catch(() => {}); carregarAgendados(); }
  async function apagar(id: string) { if (!(await dialog.confirmarTexto("Apagar este agendamento?"))) return; await api.atendGrupoAgendadoDel(id).catch(() => {}); carregarAgendados(); }
  const descAgendado = (p: typeof agendados[number]) =>
    p.recorrencia === "semanal" ? `🔁 toda ${DIAS[Number(p.dia_semana ?? 1)]} às ${p.hora}`
    : p.recorrencia === "diaria" ? `🔁 todo dia às ${p.hora}`
    : p.quando ? `📅 ${new Date(p.quando.replace(" ", "T") + "Z").toLocaleString("pt-BR")}` : "—";
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 620, width: "min(620px,96vw)" }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-hd" style={{ background: "linear-gradient(130deg,#0891b2,#4f46e5)" }}>
          <div className="modal-hd-top"><span className="modal-pills"><span className="modal-pill">👥 Postar em grupo</span></span><button className="modal-x" onClick={onFechar}>✕</button></div>
        </div>
        <div className="modal-bd">
          <div className="muted2" style={{ fontSize: 12.5, marginBottom: 8 }}>A Big posta no grupo com um <b>link "chamar no privado"</b>: quem quiser comprar clica e cai no seu WhatsApp (no CRM). 💡 Dica: no WhatsApp, deixe o grupo como <b>"só admins enviam mensagem"</b> pra ninguém conversar lá dentro.</div>
          {!numeroBig && <div style={{ fontSize: 12, background: "#fef3c7", color: "#92400e", border: "1px solid #fde68a", borderRadius: 8, padding: "6px 10px", marginBottom: 8 }}>⚠️ Ainda não sei o número da Big pro link do privado. Ele é preenchido sozinho quando chegar uma mensagem no WhatsApp — ou coloque em <b>Config</b>.</div>}
          {/* Grupos */}
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <b style={{ fontSize: 13 }}>Grupos</b>
            <button className="btn btn-soft" style={{ fontSize: 11.5, padding: "3px 8px" }} disabled={buscando} onClick={buscarGrupos}>{buscando ? "Buscando…" : "🔄 Buscar meus grupos do WhatsApp"}</button>
            <button className="btn btn-soft" style={{ fontSize: 11.5, padding: "3px 8px" }} onClick={verDiagnostico} title="Mostra a resposta do WhatsApp no último envio (pra descobrir por que um post não chegou).">🔧 Diagnóstico</button>
          </div>
          <div style={{ maxHeight: 130, overflowY: "auto", border: "1px solid var(--line)", borderRadius: 10, margin: "6px 0 10px" }}>
            {grupos.length === 0 ? <div className="muted" style={{ padding: 12, fontSize: 12.5 }}>Nenhum grupo na lista ainda. Clique em <b>"🔄 Buscar meus grupos do WhatsApp"</b> acima (ou mande uma mensagem no grupo) pra ele aparecer.</div>
              : grupos.map((g) => (
                <label key={g.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "7px 12px", borderBottom: "1px solid var(--line)", cursor: "pointer" }}>
                  <input type="checkbox" checked={sel.has(g.id)} onChange={() => toggle(g.id)} />
                  <span style={{ fontSize: 13 }}>👥 {g.nome}</span>
                </label>
              ))}
          </div>
          <label className="fld full">Mensagem<textarea lang="pt-BR" spellCheck value={mensagem} onChange={(e) => setMensagem(e.target.value)} rows={4} placeholder="Escreva o que vai postar no grupo…" style={{ width: "100%", resize: "vertical", fontFamily: "inherit", fontSize: 13 }} /></label>
          <input ref={arqRef} type="file" accept="image/*,application/pdf,.pdf,.doc,.docx,.xls,.xlsx,.xml,.csv,.txt,.zip,text/xml,application/xml" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; if (f) subirAnexo(f); e.currentTarget.value = ""; }} />
          <div style={{ marginTop: 8, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            {!anexo
              ? <button className="btn btn-soft" disabled={subindo} onClick={() => arqRef.current?.click()}>{subindo ? "Subindo…" : "📎 Anexar foto/arquivo"}</button>
              : <span style={{ display: "inline-flex", alignItems: "center", gap: 8, border: "1px solid var(--line)", borderRadius: 8, padding: "5px 10px", fontSize: 12.5 }}>{anexo.tipo === "imagem" ? "🖼️" : "📎"} {anexo.nome}<button onClick={() => setAnexo(null)} style={{ background: "transparent", border: 0, cursor: "pointer", color: "#b91c1c", fontSize: 14 }}>✕</button></span>}
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10, fontSize: 13 }}>
            <input type="checkbox" checked={comLink} onChange={(e) => setComLink(e.target.checked)} />
            <b>Incluir botão "chamar no privado"</b>
          </label>
          {comLink && <label className="fld full" style={{ marginTop: 6 }}>Texto que já vai preenchido no privado<input value={linkTexto} onChange={(e) => setLinkTexto(e.target.value)} placeholder="Oi! Vi no grupo e quero atendimento 💛" /></label>}
          {/* Quando postar */}
          <div style={{ marginTop: 12, marginBottom: 6, display: "flex", gap: 6, flexWrap: "wrap" }}>
            {([["agora", "Postar agora"], ["agendar", "📅 Agendar"], ["diaria", "🔁 Todo dia"], ["semanal", "🔁 Toda semana"]] as const).map(([v, lb]) => (
              <button key={v} className={"at-chip" + (quando === v ? " on" : "")} onClick={() => setQuando(v)}>{lb}</button>
            ))}
          </div>
          {quando === "agendar" && <label className="fld full">Data e hora<input type="datetime-local" value={dataHora} onChange={(e) => setDataHora(e.target.value)} /></label>}
          {quando === "diaria" && <label className="fld">Hora<input type="time" value={hora} onChange={(e) => setHora(e.target.value)} /></label>}
          {quando === "semanal" && (
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <label className="fld">Dia<select value={diaSemana} onChange={(e) => setDiaSemana(e.target.value)}>{DIAS.map((d, i) => <option key={i} value={i}>{d}</option>)}</select></label>
              <label className="fld">Hora<input type="time" value={hora} onChange={(e) => setHora(e.target.value)} /></label>
            </div>
          )}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
            {quando === "agora"
              ? <button className="btn btn-primary" disabled={busy} onClick={postarAgora}>{busy ? "Postando…" : "👥 Postar agora"}</button>
              : <button className="btn btn-primary" disabled={busy} onClick={agendar}>{busy ? "Agendando…" : "📅 Agendar post"}</button>}
          </div>
          {/* Agendados */}
          {agendados.length > 0 && (
            <div style={{ marginTop: 16 }}>
              <b style={{ fontSize: 13 }}>Agendados / recorrentes</b>
              <div style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 6 }}>
                {agendados.map((p) => (
                  <div key={p.id} style={{ border: "1px solid var(--line)", borderRadius: 10, padding: "8px 10px", display: "flex", alignItems: "center", gap: 8, opacity: p.ativo ? 1 : 0.5 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 12.5, fontWeight: 700 }}>👥 {p.grupo_nome || "Grupo"} <span className="muted2" style={{ fontWeight: 400 }}>· {descAgendado(p)}</span></div>
                      <div className="muted" style={{ fontSize: 11.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.mensagem || "(sem texto — só arquivo)"}</div>
                    </div>
                    {p.recorrencia !== "nenhuma" && <button className="btn btn-soft" style={{ fontSize: 11, padding: "3px 8px" }} onClick={() => toggleAtivo(p.id, !p.ativo)}>{p.ativo ? "⏸️ Pausar" : "▶️ Ativar"}</button>}
                    <button className="btn btn-soft" style={{ fontSize: 11, padding: "3px 8px", color: "#b91c1c" }} onClick={() => apagar(p.id)}>🗑️</button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Campanha: escolhe contatos e a IA envia a mensagem aos poucos (anti-ban) ───────
function CampanhaModal({ onFechar, onMudou }: { onFechar: () => void; onMudou?: () => void }) {
  const [contatos, setContatos] = useState<Contato[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [busca, setBusca] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [mensagem, setMensagem] = useState("");
  const [intervalo, setIntervalo] = useState("120");   // padrão: 1 envio a cada 2 min (anti-ban)
  const [avisarDias, setAvisarDias] = useState("3");   // avisa se JÁ enviei mensagem nos últimos N dias
  const [nome, setNome] = useState("");
  const [busy, setBusy] = useState(false);
  // Agendar o INÍCIO da campanha (ex.: criar à noite e só disparar de manhã).
  const [agendarCamp, setAgendarCamp] = useState(false);
  const [campData, setCampData] = useState("");
  const [campHora, setCampHora] = useState("09:00");
  // Respostas prontas (empresa + minhas) pra usar como texto da campanha — só as que têm texto.
  const [respsProntas, setRespsProntas] = useState<RespostaPronta[]>([]);
  useEffect(() => {
    Promise.allSettled([api.atendRespostasEmpresa(), api.atendRespostas()]).then(([e, m]) => {
      const lst: RespostaPronta[] = [];
      if (e.status === "fulfilled") lst.push(...e.value);
      if (m.status === "fulfilled") lst.push(...m.value);
      setRespsProntas(lst.filter((r) => (r.texto || "").trim()));
    }).catch(() => {});
  }, []);
  const [colar, setColar] = useState("");           // prospecção: colar lista de números
  const [diasCat, setDiasCat] = useState("60");
  const [puxando, setPuxando] = useState(false);
  const [anexo, setAnexo] = useState<{ url: string; tipo: string; nome: string; ext: string } | null>(null);
  const [subindo, setSubindo] = useState(false);
  const [editandoId, setEditandoId] = useState<string | null>(null);   // editando uma campanha existente
  // Colunas do quadro (pra "puxar todo mundo da coluna X", ex.: Cliente final) e a coluna escolhida.
  const [colsQuadro, setColsQuadro] = useState<import("../api").AtendColuna[]>([]);
  // Assistente (UI): etapa 1..4 e aba (criar campanha x histórico). Só apresentação — a lógica é a mesma.
  const [etapa, setEtapa] = useState<1 | 2 | 3 | 4>(1);
  const [aba, setAba] = useState<"criar" | "historico">("criar");
  const arqRef = useRef<HTMLInputElement>(null);
  async function subirAnexo(file: File) {
    if (file.size > 40 * 1024 * 1024) { dialog.alerta("Arquivo muito grande (máx. 40MB)."); return; }
    setSubindo(true);
    try { const r = await api.atendCampanhaUpload(file); if (r.error) { dialog.alerta(r.error); return; } setAnexo({ url: r.url, tipo: r.tipo, nome: r.nome, ext: r.ext }); }
    catch { dialog.alerta("Não consegui subir o arquivo."); } finally { setSubindo(false); }
  }
  const [campanhas, setCampanhas] = useState<{ id: string; nome: string | null; mensagem: string; status: string; total: number; enviados: number; pendentes: number; falhas: number; iniciar_em: string | null; no_quadro: number | null; arquivo_url: string | null; arquivo_tipo: string | null; arquivo_nome: string | null; arquivo_ext: string | null }[]>([]);
  function carregarCampanhas() { api.atendCampanhas().then(setCampanhas).catch(() => {}); }
  // Lista de contatos de UMA campanha (quem recebeu / respondeu). Abre embaixo do card.
  const [listaAberta, setListaAberta] = useState<string | null>(null);
  const [listaContatos, setListaContatos] = useState<{ nome: string | null; telefone: string; status: string; respondeu: boolean; motivo: string | null }[] | "carregando" | null>(null);
  function verLista(cid: string) {
    if (listaAberta === cid) { setListaAberta(null); setListaContatos(null); return; }
    setListaAberta(cid); setListaContatos("carregando");
    api.atendCampanhaLista(cid).then((r) => setListaContatos(r.contatos)).catch(() => setListaContatos([]));
  }
  // Liga/desliga "trazer os contatos da campanha pro quadro" (coluna Campanhas do Atendimento).
  async function toggleQuadro(cid: string, mostrar: boolean) {
    await api.atendCampanhaQuadro(cid, mostrar).catch(() => {});
    carregarCampanhas(); onMudou?.();
  }
  useEffect(() => {
    const u = getUser();
    Promise.allSettled([api.listarClientesCrm(), api.atendContatosWhatsapp(), api.atendRespostasEmpresa(), api.atendBoard(u?.nome, ehGestorAtend()), api.atendInteressesContatos(), api.atendContatosEmCampanha()]).then(([cl, w, emp, bd, ie, ec]) => {
      const lista: Contato[] = []; const idx = new Map<string, Contato>();
      const add = (n: string, tel: string, origem: Contato["origem"], cidade?: string | null, uf?: string | null, falou = false, ultimaSaida?: string | null, coluna?: string | null, lojista?: boolean, tipoPessoa?: "lojista" | "consumidor") => {
        const d = (tel || "").replace(/\D/g, ""); if (d.length < 10 || d.length > 13) return;  // fora do tamanho BR: ignora
        const key = nucleoTel(d); const ex = idx.get(key);
        if (ex) { if (falou) ex.falou = true; if (ultimaSaida && (!ex.ultimaSaida || ultimaSaida > ex.ultimaSaida)) ex.ultimaSaida = ultimaSaida; if (coluna) ex.coluna = coluna; if (lojista) ex.lojista = true; if (tipoPessoa) ex.tipoPessoa = tipoPessoa; if ((!ex.nome || ex.nome === telBonito(ex.telefone)) && n) ex.nome = n; return; }
        const c: Contato = { nome: n || telBonito(d), telefone: d, origem, cidade, uf, falou, ultimaSaida: ultimaSaida || null, coluna: coluna || null, lojista: !!lojista, tipoPessoa };
        idx.set(key, c); lista.push(c);
      };
      // Base de clientes cadastrados = lojistas (a Big só cadastra lojista) → marca lojista=true.
      if (cl.status === "fulfilled") for (const c of cl.value) { add(c.nome, c.whatsapp || "", "cliente", c.cidade, c.uf, false, null, null, true, "lojista"); const ex = idx.get(nucleoTel((c.whatsapp || "").replace(/\D/g, ""))); if (ex && ex.cliente_razao === undefined && ex.origem === "cliente") Object.assign(ex, identDoCadastro(c)); }
      // "Já falaram com a gente": conversas do CRM com mensagem RECEBIDA do cliente. Guarda também a
      // ÚLTIMA SAÍDA (ultima_out_em) pra avisar se você já mandou mensagem recente pra esse contato,
      // a COLUNA do quadro e se é LOJISTA (pra filtrar "lojistas que já falaram aqui").
      if (bd.status === "fulfilled") for (const cv of bd.value.conversas) if (cv.telefone && cv.ultima_in_em && cv.estado !== "grupo") {
        const ehLoj = (cv.tipo === "lojista" || cv.lojista === 1 || !!cv.cliente_id || (cv.cnpj || "").replace(/\D/g, "").length >= 14) && cv.tipo !== "consumidor" && cv.lojista !== 0;
        const ehCons = cv.tipo === "consumidor" || cv.lojista === 0 || cv.coluna === "cliente-final";
        add(cv.contato_nome || cv.nome || "", cv.telefone, "crm", cv.cidade, cv.uf, true, cv.ultima_out_em, cv.coluna, ehLoj, ehCons ? "consumidor" : ehLoj ? "lojista" : undefined);
      }
      if (w.status === "fulfilled") for (const c of (w.value.contatos || [])) add(c.nome, c.telefone, "whats");
      // Palavras-chave (interesses + última mensagem) pra busca por assunto.
      if (ie.status === "fulfilled") for (const p of (ie.value.contatos || [])) { const ex = idx.get(nucleoTel(p.telefone || "")); if (ex) ex.palavras = (p.palavras || "").toLowerCase(); }
      // Quem já está em alguma campanha → marca pra você não mandar de novo sem querer.
      if (ec.status === "fulfilled") {
        if (ec.value.detalhes && ec.value.detalhes.length) {
          for (const d of ec.value.detalhes) { const ex = idx.get(nucleoTel(d.telefone || "")); if (ex) { ex.emCamp = true; ex.campNome = d.campanha; ex.campData = d.data; } }
        } else for (const tel of (ec.value.telefones || [])) { const ex = idx.get(nucleoTel(tel || "")); if (ex) ex.emCamp = true; }
      }
      lista.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
      setContatos(lista);
      if (emp.status === "fulfilled") { const conv = emp.value.find((r) => /cadast/i.test(r.titulo)); if (conv) setMensagem(conv.texto); }
    }).finally(() => setCarregando(false));
    carregarCampanhas();
    api.atendColunas().then((r) => setColsQuadro(r.colunas || [])).catch(() => {});
  }, []);
  // Seleciona TODO MUNDO que está numa coluna do quadro (ex.: 🏠 Cliente final). Usa a coluna
  // que veio do board em cada contato. Só conta quem realmente já falou aqui (tem card no quadro).
  // Filtro por COLUNA do quadro: quando escolhida, a lista mostra SÓ quem está nessa coluna
  // (e todos já ficam selecionados) — assim você vê exatamente quem vai receber.
  // colFiltro guarda VÁRIAS colunas escolhidas (elas se somam na lista/seleção — pode combinar
  // "Efetuou pedido" + "Cliente final" etc. sem refazer nada).
  const [colFiltro, setColFiltro] = useState<Set<string>>(new Set());
  // Modo de escolher quem recebe (categorias): só o escolhido aparece, pra não empilhar tudo.
  const [modo, setModo] = useState<"coluna" | "tipo" | "buscar" | "colar" | "catalogo">("coluna");
  function selecionarColuna(colId: string) {
    if (!colId) return;
    const alvos = contatos.filter((c) => c.coluna === colId);
    if (!alvos.length) { dialog.alerta("Ninguém nessa coluna no momento (ou os cards ainda não carregaram)."); return; }
    setSel((s) => { const n = new Set(s); alvos.forEach((c) => n.add(c.telefone)); return n; });
    setColFiltro((s) => { const n = new Set(s); n.add(colId); return n; });   // ADICIONA (não substitui)
  }
  // Tira uma coluna: some da lista e desmarca os contatos daquela coluna.
  function removerColuna(colId: string) {
    const alvos = new Set(contatos.filter((c) => c.coluna === colId).map((c) => c.telefone));
    setSel((s) => { const n = new Set(s); alvos.forEach((t) => n.delete(t)); return n; });
    setColFiltro((s) => { const n = new Set(s); n.delete(colId); return n; });
  }
  const [fonte, setFonteRaw] = useState<"todos" | "cliente" | "falou" | "lojista" | "colado" | "catalogo">("todos");
  const setFonte = (f: typeof fonte) => { setColFiltro(new Set()); setFonteRaw(f); };   // trocar de filtro por tipo limpa as colunas
  const CAP_CONTATOS = 1000; // limite de exibição (perf). O resto acha-se pela busca.
  const casaFonte = (c: Contato, f: typeof fonte) => f === "todos" || (f === "cliente" ? c.origem === "cliente" : f === "falou" ? !!c.falou : f === "lojista" ? (!!c.lojista && !!c.falou) : f === "catalogo" ? c.origem === "catalogo" : c.origem === "colado");
  const porFonte = (c: Contato) => (colFiltro.size ? colFiltro.has(c.coluna || "") : casaFonte(c, fonte));
  const filtrados = (() => {
    const q = busca.trim().toLowerCase();
    const base = contatos.filter(porFonte);
    if (!q) return base.slice(0, CAP_CONTATOS);
    // Busca por NOME, CIDADE/UF ou NÚMERO — sobre a fonte escolhida (não só os que estão à mostra).
    return base.filter((c) =>
      casaBuscaTexto(q, [c.nome, c.cidade, c.cliente_razao, c.cliente_fantasia], [c.telefone])
      || casaCliente({ ...c, cliente_nome: c.nome }, q)
      || (c.uf || "").toLowerCase() === q
      || (c.palavras || "").includes(q)          // palavra-chave: assunto/interesse/última mensagem
    ).slice(0, CAP_CONTATOS);
  })();
  const contarFonte = (f: typeof fonte) => contatos.filter((c) => casaFonte(c, f)).length;
  // "Enviei recente?": true se a ÚLTIMA saída pra esse contato foi dentro dos últimos N dias (0 = desliga o aviso).
  const diasRecente = Math.max(0, Number(avisarDias) || 0);
  const ehRecente = (c: Contato) => !!c.ultimaSaida && diasRecente > 0 && (Date.now() - new Date(String(c.ultimaSaida).replace(" ", "T") + "Z").getTime()) < diasRecente * 864e5;
  // PROSPECÇÃO: cola uma lista de números (1 por linha, ou separados por vírgula) — inclusive de
  // quem NÃO está na base. Vira contato selecionado na campanha. Aceita "Nome, número" ou só número.
  function adicionarColados() {
    const linhas = colar.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const existentes = new Map(contatos.map((c) => [nucleoTel(c.telefone), c] as const));
    const novos: Contato[] = [];
    const selNovos = new Set<string>();
    const vistos = new Set<string>();
    let add = 0, jaTinha = 0;
    for (const raw of linhas) {
      // Tira numeração de lista no começo ("95." / "95)" / "95 -") pra não colar no telefone.
      const ln = raw.replace(/^\s*\d{1,3}\s*[.):\-]\s+/, "");
      // "Nome | número" ou "Nome, número": separa a parte do número (a última) do nome.
      const partes = ln.split(/[|;]/);
      const telParte = partes.length > 1 ? partes[partes.length - 1] : ln;
      const nomeParte = partes.length > 1 ? partes.slice(0, -1).join(" ") : "";
      let dig = telParte.replace(/\D/g, "");
      // 12-13 dígitos que NÃO começam com 55 = provavelmente tem lixo colado na frente
      // (ex.: o número da lista "95"): fica com os últimos 11.
      if (dig.length >= 12 && !dig.startsWith("55")) dig = dig.slice(-11);
      if (dig.length < 10 || dig.length > 13) continue;      // fora do tamanho de telefone BR: ignora
      const tel = dig.length <= 11 ? "55" + dig : dig;       // sem DDI → assume Brasil
      let nm = (nomeParte || ln).replace(/[+\d()\-.,;|]/g, " ").replace(/\s+/g, " ").trim();
      if (/^sem nome$/i.test(nm)) nm = "";
      const key = nucleoTel(tel);
      const ex = existentes.get(key);
      if (ex) { selNovos.add(ex.telefone); jaTinha++; continue; }   // já está na lista → só seleciona
      if (vistos.has(key)) continue; vistos.add(key);
      novos.push({ nome: nm || telBonito(tel), telefone: tel, origem: "colado" });
      selNovos.add(tel); add++;
    }
    if (!add && !jaTinha) { dialog.alerta("Não encontrei números válidos (precisa de DDD + número, ex.: (11) 99999-8888)."); return; }
    if (novos.length) setContatos((cs) => [...novos, ...cs]);
    setSel((s) => { const n = new Set(s); selNovos.forEach((t) => n.add(t)); return n; });
    setColar(""); setModo("tipo"); setFonte("colado");   // mostra os colados na lista
    dialog.alerta(`✓ ${add} número(s) novo(s) adicionado(s)` + (jaTinha ? ` e ${jaTinha} que já estava(m) na base foram selecionados.` : "."));
  }
  // CATÁLOGO: puxa quem VISUALIZOU o catálogo (últimos N dias) e adiciona à lista, já selecionados.
  // O backend já tira bloqueados e descadastrados. Nome do vendedor/região vão pra busca (palavras).
  async function puxarCatalogo() {
    setPuxando(true);
    try {
      const r = await api.atendFonteCatalogo(Math.max(1, Number(diasCat) || 60));
      if (r.error) { dialog.alerta(r.error); return; }
      if (!r.viewers?.length) { dialog.alerta(`Ninguém visualizou o catálogo nos últimos ${r.dias} dias (ou o log está vazio).`); return; }
      const idx = new Map(contatos.map((c) => [nucleoTel(c.telefone), c] as const));
      const novos: Contato[] = []; const selNovos = new Set<string>();
      for (const v of r.viewers) {
        const d = (v.telefone || "").replace(/\D/g, ""); if (d.length < 10 || d.length > 13) continue;
        const palavras = [v.rep, v.regiao].filter(Boolean).join(" ").toLowerCase();  // busca por vendedor/região
        const ex = idx.get(nucleoTel(d));
        if (ex) { selNovos.add(ex.telefone); if (palavras) ex.palavras = ((ex.palavras || "") + " " + palavras).trim(); continue; }
        if (novos.some((n) => nucleoTel(n.telefone) === nucleoTel(d))) continue;
        novos.push({ nome: v.nome || telBonito(d), telefone: d, origem: "catalogo", uf: v.regiao || null, rep: v.rep || null, palavras });
        selNovos.add(d);
      }
      if (novos.length) setContatos((cs) => [...novos, ...cs]);
      setSel((s) => { const n = new Set(s); selNovos.forEach((t) => n.add(t)); return n; });
      setModo("tipo"); setFonte("catalogo");
      const extra = (r.bloqueados || r.optout) ? ` (pulei ${r.bloqueados} bloqueado[s] e ${r.optout} descadastrado[s])` : "";
      dialog.alerta(`✓ ${selNovos.size} contato(s) que viram o catálogo nos últimos ${r.dias} dias, já selecionados${extra}. Escreva a mensagem e crie a campanha.`);
    } catch (e) { dialog.alerta((e as Error).message || "Não consegui puxar a lista do catálogo."); } finally { setPuxando(false); }
  }
  const toggle = (tel: string) => setSel((s) => { const n = new Set(s); if (n.has(tel)) n.delete(tel); else n.add(tel); return n; });
  const marcarFiltrados = () => setSel((s) => { const n = new Set(s); filtrados.forEach((c) => n.add(c.telefone)); return n; });
  const limpar = () => setSel(new Set());
  async function criar(rascunho = false) {
    if (!mensagem.trim() && !anexo) { dialog.alerta("Escreva a mensagem ou anexe uma foto/arquivo."); return; }
    if (sel.size === 0) { dialog.alerta("Selecione pelo menos um contato."); return; }
    const jaEmCamp = contatos.filter((c) => sel.has(c.telefone) && c.emCamp).length;
    if (jaEmCamp && !(await dialog.confirmarTexto(`⚠️ ${jaEmCamp} contato(s) selecionado(s) JÁ estão em outra campanha. Quer incluir mesmo assim?`))) return;
    // Aviso: contatos que JÁ receberam mensagem sua nos últimos N dias (pra não parecer spam).
    const recentes = contatos.filter((c) => sel.has(c.telefone) && ehRecente(c)).length;
    if (recentes && !(await dialog.confirmarTexto(`⚠️ ${recentes} contato(s) selecionado(s) JÁ receberam uma mensagem sua nos últimos ${diasRecente} dia(s). Mandar a campanha pra eles também?`))) return;
    // Agendamento do início (opcional). Se ligado, calcula o horário e valida que é no futuro.
    let iniciarEm: number | undefined;
    if (!rascunho && agendarCamp) {
      if (!campData) { dialog.alerta("Escolha a data do agendamento."); return; }
      const ts = new Date(`${campData}T${campHora || "09:00"}`).getTime();
      if (!ts || isNaN(ts) || ts <= Date.now()) { dialog.alerta("Escolha uma data e hora FUTURAS pro agendamento."); return; }
      iniciarEm = ts;
    }
    if (!rascunho && !iniciarEm && !(await dialog.confirmarTexto(`Criar e ENVIAR AGORA a campanha para ${sel.size} contato(s)? A Big vai enviando 1 a cada ${intervalo}s pra não bloquear o número.`))) return;
    if (!rascunho && iniciarEm && !(await dialog.confirmarTexto(`Agendar a campanha para ${new Date(iniciarEm).toLocaleString("pt-BR")} — ${sel.size} contato(s)?`))) return;
    setBusy(true);
    try {
      const alvos = contatos.filter((c) => sel.has(c.telefone)).map((c) => ({ telefone: c.telefone, nome: c.nome }));
      const r = await api.atendCriarCampanha({ nome: nome.trim() || undefined, mensagem: mensagem.trim(), intervalo_seg: Number(intervalo) || 120, alvos, rascunho, iniciar_em: iniciarEm, arquivo_url: anexo?.url, arquivo_tipo: anexo?.tipo, arquivo_nome: anexo?.nome, arquivo_ext: anexo?.ext });
      if (r.error) { dialog.alerta(r.error); return; }
      dialog.alerta(rascunho
        ? `Campanha salva como rascunho (${r.total} contato[s]). Ela NÃO envia até você clicar em "▶️ Ativar" na lista abaixo.`
        : iniciarEm
        ? `Campanha agendada para ${new Date(iniciarEm).toLocaleString("pt-BR")}! (${r.total} contato[s]) A Big começa a enviar nesse horário.`
        : `Campanha criada! ${r.total} contato(s). A Big começa a enviar aos poucos.`);
      setSel(new Set()); setNome(""); setAnexo(null); setAgendarCamp(false); carregarCampanhas();
    } catch (e) { dialog.alerta((e as Error).message || "Não consegui criar a campanha."); } finally { setBusy(false); }
  }
  async function mudarStatus(id: string, status: string) { await api.atendStatusCampanha(id, status).catch(() => {}); carregarCampanhas(); }
  function editar(cmp: typeof campanhas[number]) {
    setEditandoId(cmp.id);
    setNome(cmp.nome || "");
    setMensagem(cmp.mensagem || "");
    setAnexo(cmp.arquivo_url ? { url: cmp.arquivo_url, tipo: cmp.arquivo_tipo || "arquivo", nome: cmp.arquivo_nome || "anexo", ext: cmp.arquivo_ext || "bin" } : null);
    setSel(new Set());
    setAba("criar"); setEtapa(1);
    const el = document.querySelector(".modal-card"); if (el) el.scrollTop = 0;
  }
  function cancelarEdicao() { setEditandoId(null); setNome(""); setMensagem(""); setAnexo(null); }
  async function salvarEdicao() {
    if (!editandoId) return;
    if (!mensagem.trim() && !anexo) { dialog.alerta("Escreva a mensagem ou anexe uma foto/arquivo."); return; }
    setBusy(true);
    try {
      const r = await api.atendEditarCampanha(editandoId, { nome: nome.trim() || undefined, mensagem: mensagem.trim(), intervalo_seg: Number(intervalo) || 120, arquivo_url: anexo?.url, arquivo_tipo: anexo?.tipo, arquivo_nome: anexo?.nome, arquivo_ext: anexo?.ext });
      if (r.error) { dialog.alerta(r.error); return; }
      dialog.alerta("✓ Campanha atualizada! (o texto/foto novos valem pros contatos que ainda não receberam)");
      cancelarEdicao(); carregarCampanhas();
    } catch { dialog.alerta("Não consegui salvar as alterações."); } finally { setBusy(false); }
  }
  async function dispararAgora(id: string) {
    try {
      const r = await api.atendDispararCampanha(id);
      if (r.enviado) dialog.alerta("✓ Enviei já a próxima mensagem! O resto segue sozinho, 1 a cada X segundos.");
      else dialog.alerta("Não enviou agora — motivo: " + (r.motivo || "desconhecido") + ".");
      carregarCampanhas();
    } catch { dialog.alerta("Não consegui disparar agora."); }
  }
  // Reusar uma campanha: carrega a MESMA lista de contatos e pré-preenche texto/foto pra você
  // só alterar e disparar de novo (sem re-selecionar tudo).
  async function reusar(cmp: typeof campanhas[number]) {
    setBusy(true);
    try {
      const r = await api.atendCampanhaAlvos(cmp.id);
      const novos: Contato[] = []; const selNovos = new Set<string>();
      const idx = new Map(contatos.map((c) => [nucleoTel(c.telefone), c] as const));
      for (const a of (r.alvos || [])) {
        const d = (a.telefone || "").replace(/\D/g, ""); if (d.length < 10 || d.length > 13) continue;
        const ex = idx.get(nucleoTel(d));
        if (ex) { selNovos.add(ex.telefone); continue; }
        if (novos.some((n) => nucleoTel(n.telefone) === nucleoTel(d))) continue;
        novos.push({ nome: a.nome || telBonito(d), telefone: d, origem: "colado" }); selNovos.add(d);
      }
      if (novos.length) setContatos((cs) => [...novos, ...cs]);
      setSel(selNovos);
      setNome(cmp.nome ? `${cmp.nome} (cópia)` : "");
      setMensagem(cmp.mensagem || "");
      setAnexo(cmp.arquivo_url ? { url: cmp.arquivo_url, tipo: cmp.arquivo_tipo || "arquivo", nome: cmp.arquivo_nome || "anexo", ext: cmp.arquivo_ext || "bin" } : null);
      setAba("criar"); setEtapa(1);
      dialog.alerta(`Lista da campanha carregada (${selNovos.size} contato[s]). Altere o texto/foto e clique em "📣 Criar e enviar".`);
    } catch { dialog.alerta("Não consegui carregar a lista dessa campanha."); } finally { setBusy(false); }
  }
  // Estimativa e resumo (só apresentação).
  const nSel = sel.size;
  const segInt = Math.max(15, Number(intervalo) || 120);
  const totSeg = nSel * segInt;
  const tempoEstimado = nSel === 0 ? "—" : totSeg < 60 ? `${totSeg}s` : totSeg < 3600 ? `${Math.round(totSeg / 60)} min` : `${(totSeg / 3600).toFixed(1)} h`;
  const FONTE_NOMES: Record<string, string> = { todos: "Todos os contatos", lojista: "Lojistas (já falaram)", cliente: "Base de clientes", falou: "Já falaram aqui", catalogo: "Viram o catálogo", colado: "Colados" };
  const publicoResumo = colFiltro.size ? (colFiltro.size === 1 ? (colsQuadro.find((k) => k.id === [...colFiltro][0])?.label || "Coluna do quadro") : `${colFiltro.size} colunas do quadro`) : modo === "tipo" ? FONTE_NOMES[fonte] : modo === "buscar" ? "Busca manual" : modo === "colar" ? "Números colados" : modo === "catalogo" ? "Viram o catálogo" : "Por coluna do quadro";
  const cardBox = { border: "1px solid var(--line)", borderRadius: 14, background: "rgba(148,163,184,0.08)", padding: 18 } as const;
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card" style={{ maxWidth: 1080, width: "min(1080px,93vw)" }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-hd" style={{ background: "linear-gradient(130deg,#4f46e5,#7c3aed)" }}>
          <div className="modal-hd-top"><span className="modal-pills"><span className="modal-pill">📣 Campanhas</span></span><button className="modal-x" onClick={onFechar}>✕</button></div>
        </div>
        <div className="modal-bd">
          {/* Abas: Nova campanha x Histórico */}
          <div style={{ display: "flex", gap: 8, marginBottom: 18 }}>
            <button onClick={() => setAba("criar")} style={{ cursor: "pointer", fontWeight: 700, fontSize: 13, padding: "8px 16px", borderRadius: 10, border: "1px solid " + (aba === "criar" ? "#6366f1" : "var(--line)"), background: aba === "criar" ? "#6366f1" : "transparent", color: aba === "criar" ? "#fff" : "inherit" }}>✨ Nova campanha</button>
            <button onClick={() => { setAba("historico"); carregarCampanhas(); }} style={{ cursor: "pointer", fontWeight: 700, fontSize: 13, padding: "8px 16px", borderRadius: 10, border: "1px solid " + (aba === "historico" ? "#6366f1" : "var(--line)"), background: aba === "historico" ? "#6366f1" : "transparent", color: aba === "historico" ? "#fff" : "inherit" }}>🗂️ Histórico{campanhas.length ? ` (${campanhas.length})` : ""}</button>
          </div>

          {aba === "criar" ? (<>
          {/* Indicador de etapas */}
          <div style={{ display: "flex", alignItems: "center", gap: 4, marginBottom: 24, flexWrap: "wrap" }}>
            {([[1, "Mensagem"], [2, "Público"], [3, "Envio"], [4, "Revisar"]] as const).map(([n, lb], i) => (
              <Fragment key={n}>
                <button onClick={() => setEtapa(n)} style={{ display: "inline-flex", alignItems: "center", gap: 8, background: "transparent", border: 0, cursor: "pointer", padding: "2px 4px" }}>
                  <span style={{ minWidth: 26, height: 26, borderRadius: "50%", display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 13, fontWeight: 800, background: etapa === n ? "#6366f1" : etapa > n ? "#4f46e5" : "rgba(148,163,184,0.28)", color: etapa >= n ? "#fff" : "var(--muted)" }}>{etapa > n ? "✓" : n}</span>
                  <span style={{ fontSize: 13.5, fontWeight: etapa === n ? 800 : 600, color: etapa === n ? "var(--ink)" : "var(--muted)" }}>{lb}</span>
                </button>
                {i < 3 && <span style={{ width: 26, height: 2, background: "var(--line)", borderRadius: 2 }} />}
              </Fragment>
            ))}
          </div>

          {etapa === 1 && (
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) 300px", gap: 24, alignItems: "start" }}>
            <div>
              <div style={{ fontSize: 17, fontWeight: 800, marginBottom: 4 }}>Escreva a mensagem</div>
              <div className="muted2" style={{ fontSize: 12.5, marginBottom: 16 }}>É isso que cada pessoa vai receber no WhatsApp.</div>
          <label className="fld full">Nome da campanha (só pra você, opcional)<input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Convite grupo lojistas — setembro" /></label>
          <label className="fld full" style={{ marginTop: 8 }}>Mensagem (pode colar o link do grupo aqui)<textarea lang="pt-BR" spellCheck value={mensagem} onChange={(e) => setMensagem(e.target.value)} rows={5} placeholder="Escreva aqui a mensagem que vai pra cada pessoa…" style={{ width: "100%", resize: "vertical", fontFamily: "inherit", fontSize: 13 }} /></label>
          {respsProntas.length > 0 && (
            <select value="" onChange={(e) => { const r = respsProntas[Number(e.target.value)]; if (r) setMensagem(r.texto); e.currentTarget.value = ""; }} style={{ width: "100%", marginTop: 6, fontSize: 13, padding: "7px 9px" }}>
              <option value="">📋 Usar uma resposta pronta…</option>
              {respsProntas.map((r, i) => <option key={i} value={i}>{r.titulo || (r.texto || "").slice(0, 40)}</option>)}
            </select>
          )}
          <input ref={arqRef} type="file" accept="image/*,application/pdf,.pdf,.doc,.docx,.xls,.xlsx,.xml,.csv,.txt,.zip,text/xml,application/xml" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; if (f) subirAnexo(f); e.currentTarget.value = ""; }} />
          <div style={{ marginTop: 8, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            {!anexo
              ? <button className="btn btn-soft" disabled={subindo} onClick={() => arqRef.current?.click()}>{subindo ? "Subindo…" : "📎 Anexar foto/arquivo"}</button>
              : <span style={{ display: "inline-flex", alignItems: "center", gap: 8, border: "1px solid var(--line)", borderRadius: 8, padding: "5px 10px", fontSize: 12.5, background: "var(--bg-soft,#f8fafc)" }}>
                  {anexo.tipo === "imagem" ? "🖼️" : anexo.tipo === "audio" ? "🎤" : "📎"} {anexo.nome}
                  <button onClick={() => setAnexo(null)} title="Remover anexo" style={{ background: "transparent", border: 0, cursor: "pointer", color: "#b91c1c", fontSize: 14 }}>✕</button>
                </span>}
            {anexo && <span className="muted2" style={{ fontSize: 11.5 }}>{anexo.tipo === "imagem" ? "A mensagem vai como legenda da foto." : "A foto/arquivo vai primeiro; a mensagem em seguida."}</span>}
          </div>
          {anexo && anexo.tipo === "imagem" && <img src={anexo.url} alt="anexo" style={{ maxWidth: 160, maxHeight: 120, borderRadius: 8, marginTop: 6, border: "1px solid var(--line)" }} />}
            </div>
            {/* Prévia no WhatsApp */}
            <div style={{ background: "#0b141a", borderRadius: 14, padding: 14, border: "1px solid var(--line)" }}>
              <div style={{ fontSize: 11, color: "#8aa0ac", marginBottom: 8, textAlign: "center" }}>Prévia no WhatsApp</div>
              <div style={{ background: "#005c4b", color: "#e9edef", borderRadius: "10px 10px 2px 10px", padding: "8px 10px", fontSize: 12.5, whiteSpace: "pre-wrap", wordBreak: "break-word", maxWidth: 252, marginLeft: "auto", boxShadow: "0 1px 1px rgba(0,0,0,0.25)" }}>
                {anexo && anexo.tipo === "imagem" && <img src={anexo.url} alt="" style={{ width: "100%", borderRadius: 6, marginBottom: 6, display: "block" }} />}
                {anexo && anexo.tipo !== "imagem" && <div style={{ background: "rgba(255,255,255,0.12)", borderRadius: 6, padding: "6px 8px", marginBottom: 6, fontSize: 11.5 }}>📎 {anexo.nome}</div>}
                {mensagem.trim() ? mensagem : <span style={{ opacity: 0.5 }}>Sua mensagem aparece aqui…</span>}
                <div style={{ textAlign: "right", fontSize: 10, color: "#8aa0ac", marginTop: 4 }}>agora ✓✓</div>
              </div>
            </div>
          </div>
          )}

          {etapa === 2 && (<>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4 }}>
            <div style={{ fontSize: 17, fontWeight: 800 }}>Quem vai receber</div>
            <span className="at-chip" style={{ background: "#4f46e5", color: "#fff", marginLeft: "auto", fontWeight: 700, fontSize: 12.5, padding: "5px 12px" }}>{sel.size} contato(s) selecionado(s)</span>
          </div>
          <div className="muted2" style={{ fontSize: 12.5, marginBottom: 14 }}>Escolha como quer selecionar as pessoas:</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(148px,1fr))", gap: 10, marginBottom: 16 }}>
            {([["coluna", "📋", "Por coluna do quadro"], ["tipo", "🏷️", "Por tipo"], ["buscar", "🔎", "Buscar pessoa"], ["colar", "📥", "Colar números"], ["catalogo", "📖", "Viu o catálogo"]] as const).map(([m, ic, lb]) => (
              <button key={m} className="cmp-modo" onClick={() => { setModo(m); if (m !== "coluna") setColFiltro(new Set()); if (m === "buscar") setFonte("todos"); }} style={{ cursor: "pointer", textAlign: "left", padding: "12px 14px", borderRadius: 12, border: "1.5px solid " + (modo === m ? "#6366f1" : "var(--line)"), background: modo === m ? "rgba(99,102,241,0.14)" : "rgba(148,163,184,0.08)", color: "var(--ink)" }}>
                <div style={{ fontSize: 20 }}>{ic}</div>
                <div style={{ fontSize: 12.5, fontWeight: modo === m ? 800 : 700, marginTop: 4, color: "var(--ink)" }}>{lb}</div>
              </button>
            ))}
          </div>
          {modo === "coluna" && (
            <div style={{ margin: "0 0 10px", padding: 12, border: "1px solid var(--line)", borderRadius: 10, background: "var(--bg-soft,#f8fafc)" }}>
              <div className="muted2" style={{ fontSize: 12, marginBottom: 6 }}>Escolha uma coluna — <b>todo mundo dela</b> entra na lista. Pode <b>adicionar mais de uma</b> (elas se somam):</div>
              <select value="" onChange={(e) => { const v = e.target.value; if (v) selecionarColuna(v); e.currentTarget.value = ""; }} style={{ fontSize: 13, padding: "6px 8px", width: "100%" }}>
                <option value="">➕ Adicionar coluna…</option>
                {colsQuadro.filter((k) => k.id !== "grupos" && !colFiltro.has(k.id)).map((k) => { const q = contatos.filter((c) => c.coluna === k.id).length; return <option key={k.id} value={k.id}>{k.label} ({q})</option>; })}
              </select>
              {colFiltro.size > 0 && (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                  {[...colFiltro].map((cid) => (
                    <span key={cid} className="at-chip" style={{ background: "#4f46e5", color: "#fff", fontWeight: 700 }}>{colsQuadro.find((k) => k.id === cid)?.label || cid} <span onClick={() => removerColuna(cid)} style={{ cursor: "pointer", marginLeft: 4, fontWeight: 800 }}>✕</span></span>
                  ))}
                </div>
              )}
            </div>
          )}
          {modo === "tipo" && (
            <div style={{ margin: "0 0 10px", padding: 12, border: "1px solid var(--line)", borderRadius: 10, background: "var(--bg-soft,#f8fafc)" }}>
              <div className="muted2" style={{ fontSize: 12, marginBottom: 6 }}>Escolha um grupo de pessoas:</div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {([["todos", "Todos"], ["lojista", "🏪 Lojistas (já falaram)"], ["cliente", "📇 Base de clientes"], ["falou", "💬 Já falaram aqui"], ["catalogo", "📖 Viram o catálogo"], ["colado", "📥 Colados"]] as const).map(([f, lb]) => (
                  <button key={f} className={"at-chip" + (fonte === f ? " on" : "")} onClick={() => setFonte(f)}>{lb} ({contarFonte(f)})</button>
                ))}
              </div>
            </div>
          )}
          {modo === "buscar" && (
            <input placeholder="🔎 Digite nome, cidade, número ou palavra (ex.: manta, almofada)…" value={busca} onChange={(e) => setBusca(e.target.value)} style={{ width: "100%", marginBottom: 10 }} />
          )}
          {modo === "colar" && (
            <div style={{ margin: "0 0 10px", padding: 12, border: "1px solid var(--line)", borderRadius: 10, background: "var(--bg-soft,#f8fafc)" }}>
              <div className="muted2" style={{ fontSize: 12, marginBottom: 6 }}>Cole os números (1 por linha, ou separados por vírgula). Pode ser <b>"Nome, número"</b> — serve inclusive pra quem ainda não está na base.</div>
              <textarea value={colar} onChange={(e) => setColar(e.target.value)} rows={4} placeholder={"Ex.:\nMaria, (11) 99999-8888\n(31) 98888-7777\n5541977776666"} style={{ width: "100%", resize: "vertical", fontFamily: "inherit", fontSize: 13 }} />
              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 6 }}>
                <button className="btn btn-primary" style={{ fontSize: 12.5 }} onClick={adicionarColados}>➕ Adicionar à lista</button>
              </div>
            </div>
          )}
          {modo === "catalogo" && (
            <div style={{ margin: "0 0 10px", padding: 12, border: "1px solid var(--line)", borderRadius: 10, background: "var(--bg-soft,#f8fafc)" }}>
              <div className="muted2" style={{ fontSize: 12, marginBottom: 6 }}>Puxa <b>quem visualizou o catálogo</b> (já tira bloqueados e descadastrados).</div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <label className="muted2" style={{ fontSize: 12.5 }}>Últimos <input type="number" min={1} max={365} value={diasCat} onChange={(e) => setDiasCat(e.target.value)} style={{ width: 64, margin: "0 4px" }} /> dias</label>
                <button className="btn btn-primary" style={{ fontSize: 12.5 }} disabled={puxando} onClick={puxarCatalogo}>{puxando ? "Puxando…" : "📖 Puxar e selecionar"}</button>
              </div>
            </div>
          )}
          {/* Barra de ação + LISTA de pessoas (mostra quem vai receber) */}
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 6 }}>
            <button className="btn btn-soft" style={{ fontSize: 11.5, padding: "3px 8px" }} disabled={!filtrados.length} onClick={marcarFiltrados}>✅ Selecionar todos ({filtrados.length})</button>
            {sel.size > 0 && <button className="btn btn-soft" style={{ fontSize: 11.5, padding: "3px 8px" }} onClick={limpar}>Limpar seleção</button>}
          </div>
          {modo === "coluna" && colFiltro.size === 0
            ? <div className="muted" style={{ padding: 14, border: "1px dashed var(--line)", borderRadius: 10, fontSize: 12.5, textAlign: "center" }}>👆 Escolha uma ou mais colunas acima pra ver quem vai receber.</div>
            : <div style={{ maxHeight: 240, overflowY: "auto", border: "1px solid var(--line)", borderRadius: 10 }}>
                {carregando ? <div className="muted" style={{ padding: 12 }}>Carregando…</div>
                  : filtrados.length === 0 ? <div className="muted" style={{ padding: 12 }}>Ninguém encontrado aqui.</div>
                  : filtrados.map((c) => (
                    <label key={c.origem + c.telefone} style={{ display: "flex", alignItems: "center", gap: 10, padding: "7px 12px", borderBottom: "1px solid var(--line)", cursor: "pointer" }}>
                      <input type="checkbox" checked={sel.has(c.telefone)} onChange={() => toggle(c.telefone)} />
                      <div><div><b><ClienteNome c={{ ...c, cliente_nome: c.nome }} /></b> <span className="muted" style={{ fontSize: 12 }}>{telBonito(c.telefone)}</span>
                        {c.tipoPessoa === "lojista" && <span className="at-chip" style={{ background: "#dbeafe", color: "#1e40af", fontSize: 10, marginLeft: 6 }} title="Lojista (atacado)">🏪 Lojista</span>}
                        {c.tipoPessoa === "consumidor" && <span className="at-chip" style={{ background: "#ccfbf1", color: "#0f766e", fontSize: 10, marginLeft: 6 }} title="Consumidor final (varejo)">🏠 Consumidor</span>}
                        {c.emCamp && (() => { const dt = c.campData ? new Date(c.campData.replace(" ", "T") + "Z").toLocaleDateString("pt-BR") : ""; return <span className="at-chip" style={{ background: "#fef3c7", color: "#92400e", fontSize: 10, marginLeft: 6, maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", display: "inline-block", verticalAlign: "middle" }} title={`Já entrou na campanha "${c.campNome || "campanha"}"${dt ? " em " + dt : ""}`}>📣 {c.campNome || "já em campanha"}{dt ? ` · ${dt}` : ""}</span>; })()}
                        {ehRecente(c) && <span className="at-chip" style={{ background: "#fee2e2", color: "#b91c1c", fontSize: 10, marginLeft: 6 }} title={`Você já enviou mensagem pra este contato nos últimos ${diasRecente} dia(s)`}>⚠️ enviado recente</span>}</div>
                        <div className="muted2" style={{ fontSize: 11 }}>{c.origem === "cliente" ? "📇 base" : c.origem === "colado" ? "📥 colado" : c.origem === "crm" ? "💬 já falou" : c.origem === "catalogo" ? "📖 viu o catálogo" : "📱 zap"}{c.rep ? ` · 👤 ${c.rep}` : ""}{c.falou && c.origem !== "crm" ? " · 💬 já falou" : ""}{c.cidade ? ` · ${c.cidade}${c.uf ? "/" + c.uf : ""}` : (c.uf ? ` · ${c.uf}` : "")}</div></div>
                    </label>
                  ))}
              </div>}
          {modo === "buscar" && !carregando && contatos.length > filtrados.length && (
            <div className="muted2" style={{ fontSize: 11, marginTop: 5 }}>Mostrando {filtrados.length} de <b>{contatos.length}</b>. Digite mais pra refinar. 🔎</div>
          )}
          </>)}

          {etapa === 3 && (<>
          <div style={{ fontSize: 17, fontWeight: 800, marginBottom: 4 }}>Configurações de envio</div>
          <div className="muted2" style={{ fontSize: 12.5, marginBottom: 16 }}>A Big envia devagar pra proteger o número contra bloqueio.</div>
          <div style={{ ...cardBox, marginBottom: 12, display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
            <span style={{ fontSize: 22 }}>⏱️</span>
            <div style={{ flex: 1, minWidth: 200 }}>
              <div style={{ fontWeight: 700, fontSize: 13.5 }}>Intervalo entre mensagens</div>
              <div className="muted2" style={{ fontSize: 12 }}>Tempo de espera entre um envio e o próximo.</div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span className="muted2" style={{ fontSize: 12.5 }}>a cada</span>
              <input type="number" min={15} max={600} value={intervalo} onChange={(e) => setIntervalo(e.target.value)} style={{ width: 72, textAlign: "center" }} />
              <span className="muted2" style={{ fontSize: 12.5 }}>segundos</span>
            </div>
          </div>
          <div style={{ ...cardBox, marginBottom: 16, display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
            <span style={{ fontSize: 22 }}>🛡️</span>
            <div style={{ flex: 1, minWidth: 200 }}>
              <div style={{ fontWeight: 700, fontSize: 13.5 }}>Proteção contra reenvio</div>
              <div className="muted2" style={{ fontSize: 12 }}>Avisa se alguém já recebeu campanha nos últimos dias (0 = não avisar).</div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span className="muted2" style={{ fontSize: 12.5 }}>últimos</span>
              <input type="number" min={0} max={90} value={avisarDias} onChange={(e) => setAvisarDias(e.target.value)} style={{ width: 62, textAlign: "center" }} />
              <span className="muted2" style={{ fontSize: 12.5 }}>dias</span>
            </div>
          </div>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            <div style={{ ...cardBox, flex: 1, minWidth: 160, textAlign: "center" }}>
              <div style={{ fontSize: 24, fontWeight: 800, color: "#6366f1" }}>{nSel}</div>
              <div className="muted2" style={{ fontSize: 12 }}>contatos selecionados</div>
            </div>
            <div style={{ ...cardBox, flex: 1, minWidth: 160, textAlign: "center" }}>
              <div style={{ fontSize: 24, fontWeight: 800, color: "#6366f1" }}>{tempoEstimado}</div>
              <div className="muted2" style={{ fontSize: 12 }}>tempo estimado de envio</div>
            </div>
          </div>
          {/* Quando começar: agora ou agendar (ex.: criou à noite, dispara de manhã). */}
          <div style={{ ...cardBox, marginTop: 12 }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: agendarCamp ? 12 : 0 }}>
              <button onClick={() => setAgendarCamp(false)} style={{ cursor: "pointer", fontSize: 12.5, fontWeight: 700, padding: "8px 14px", borderRadius: 10, border: "1.5px solid " + (!agendarCamp ? "#6366f1" : "var(--line)"), background: !agendarCamp ? "rgba(99,102,241,0.14)" : "transparent", color: "var(--ink)" }}>▶️ Enviar assim que criar</button>
              <button onClick={() => { setAgendarCamp(true); if (!campData) setCampData(new Date(Date.now() + 864e5).toISOString().slice(0, 10)); }} style={{ cursor: "pointer", fontSize: 12.5, fontWeight: 700, padding: "8px 14px", borderRadius: 10, border: "1.5px solid " + (agendarCamp ? "#6366f1" : "var(--line)"), background: agendarCamp ? "rgba(99,102,241,0.14)" : "transparent", color: "var(--ink)" }}>📅 Agendar início</button>
            </div>
            {agendarCamp && (
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
                <label className="fld" style={{ display: "inline-flex", flexDirection: "column" }}>Data<input type="date" value={campData} min={new Date().toISOString().slice(0, 10)} onChange={(e) => setCampData(e.target.value)} /></label>
                <label className="fld" style={{ display: "inline-flex", flexDirection: "column" }}>Hora<input type="time" value={campHora} onChange={(e) => setCampHora(e.target.value)} /></label>
                <div className="muted2" style={{ fontSize: 12 }}>A Big só começa a enviar nesse horário. Você pode fechar a tela — ela dispara sozinha. 💛</div>
              </div>
            )}
          </div>
          </>)}

          {etapa === 4 && (<>
          <div style={{ fontSize: 17, fontWeight: 800, marginBottom: 4 }}>Revise antes de enviar</div>
          <div className="muted2" style={{ fontSize: 12.5, marginBottom: 16 }}>Confira tudo — depois é só criar e enviar.</div>
          <div style={{ ...cardBox, display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", gap: 12 }}><div className="muted2" style={{ fontSize: 12.5, width: 130, flexShrink: 0 }}>Nome</div><div style={{ fontSize: 13, fontWeight: 600 }}>{nome.trim() || "—"}</div></div>
            <div style={{ display: "flex", gap: 12 }}><div className="muted2" style={{ fontSize: 12.5, width: 130, flexShrink: 0 }}>Mensagem</div><div style={{ fontSize: 13, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{mensagem.trim() || <span className="muted2">(sem texto)</span>}</div></div>
            <div style={{ display: "flex", gap: 12 }}><div className="muted2" style={{ fontSize: 12.5, width: 130, flexShrink: 0 }}>Anexo</div><div style={{ fontSize: 13 }}>{anexo ? `${anexo.tipo === "imagem" ? "🖼️" : "📎"} ${anexo.nome}` : "—"}</div></div>
            <div style={{ display: "flex", gap: 12 }}><div className="muted2" style={{ fontSize: 12.5, width: 130, flexShrink: 0 }}>Público</div><div style={{ fontSize: 13, fontWeight: 600 }}>{publicoResumo} · <b style={{ color: "#6366f1" }}>{nSel} contato(s)</b></div></div>
            <div style={{ display: "flex", gap: 12 }}><div className="muted2" style={{ fontSize: 12.5, width: 130, flexShrink: 0 }}>Envio</div><div style={{ fontSize: 13 }}>1 a cada {segInt}s · ⏱️ ~{tempoEstimado}</div></div>
            <div style={{ display: "flex", gap: 12 }}><div className="muted2" style={{ fontSize: 12.5, width: 130, flexShrink: 0 }}>Quando</div><div style={{ fontSize: 13, fontWeight: 600 }}>{agendarCamp && campData ? `📅 ${new Date(`${campData}T${campHora || "09:00"}`).toLocaleString("pt-BR")}` : "▶️ assim que criar"}</div></div>
            <div style={{ display: "flex", gap: 12 }}><div className="muted2" style={{ fontSize: 12.5, width: 130, flexShrink: 0 }}>Reenvio</div><div style={{ fontSize: 13 }}>{Number(avisarDias) > 0 ? `avisar se já enviei nos últimos ${avisarDias} dia(s)` : "sem aviso"}</div></div>
          </div>
          </>)}

          {/* Navegação do assistente */}
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 24, paddingTop: 16, borderTop: "1px solid var(--line)" }}>
            {etapa > 1 && <button className="btn btn-soft" onClick={() => setEtapa((e) => (e > 1 ? ((e - 1) as 1 | 2 | 3 | 4) : e))}>← Voltar</button>}
            {editandoId && <span className="muted2" style={{ fontSize: 12 }}>✏️ Editando (a lista não muda)</span>}
            <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
              {etapa < 4 && <button onClick={() => setEtapa((e) => (e < 4 ? ((e + 1) as 1 | 2 | 3 | 4) : e))} style={{ cursor: "pointer", fontWeight: 700, fontSize: 13, padding: "9px 22px", borderRadius: 10, border: 0, background: "#6366f1", color: "#fff" }}>Próximo →</button>}
              {etapa === 4 && editandoId && (<>
                <button className="btn btn-soft" disabled={busy} onClick={cancelarEdicao}>Cancelar</button>
                <button disabled={busy} onClick={salvarEdicao} style={{ cursor: "pointer", fontWeight: 800, fontSize: 13, padding: "9px 22px", borderRadius: 10, border: 0, background: "#16a34a", color: "#fff" }}>{busy ? "Salvando…" : "💾 Salvar alterações"}</button>
              </>)}
              {etapa === 4 && !editandoId && (<>
                <button className="btn btn-soft" disabled={busy} onClick={() => criar(true)} title="Salva sem enviar. Você ativa depois no Histórico.">💾 Salvar rascunho</button>
                <button disabled={busy || !sel.size} onClick={() => criar(false)} style={{ cursor: busy || !sel.size ? "not-allowed" : "pointer", opacity: busy || !sel.size ? 0.5 : 1, fontWeight: 800, fontSize: 13, padding: "9px 22px", borderRadius: 10, border: 0, background: "#16a34a", color: "#fff" }}>{busy ? "Criando…" : agendarCamp ? `📅 Agendar (${sel.size})` : `📣 Criar e enviar (${sel.size})`}</button>
              </>)}
            </div>
          </div>
          </>) : (<>
          <div style={{ fontSize: 17, fontWeight: 800, marginBottom: 4 }}>Histórico de campanhas</div>
          <div className="muted2" style={{ fontSize: 12.5, marginBottom: 16 }}>Acompanhe o que já foi enviado, veja quem recebeu e reuse campanhas.</div>
          {campanhas.length === 0 && <div className="muted" style={{ padding: 24, textAlign: "center", border: "1px dashed var(--line)", borderRadius: 12, fontSize: 13 }}>Nenhuma campanha ainda. Crie a primeira na aba "Nova campanha". 💛</div>}

          {campanhas.length > 0 && (
            <div style={{ marginTop: 16 }}>
              <div style={{ fontWeight: 800, fontSize: 13, marginBottom: 6 }}>Campanhas</div>
              {campanhas.map((c) => (
                <div key={c.id} style={{ border: "1px solid var(--line)", borderRadius: 10, padding: "8px 10px", marginBottom: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <b style={{ fontSize: 12.5 }}>{c.nome || "Campanha"}</b>
                    <span className="at-chip" style={{ background: c.status === "concluida" ? "#dcfce7" : c.status === "pausada" ? "#fef3c7" : "#e0f2fe", color: "#1e293b", fontSize: 11 }}>{c.status}</span>
                    {(() => { const ini = c.iniciar_em ? Date.parse(c.iniciar_em.replace(" ", "T") + "Z") : 0; return ini && ini > Date.now() && c.enviados === 0 ? <span className="at-chip" style={{ background: "#dbeafe", color: "#1d4ed8", fontSize: 11 }}>⏰ agendada: {new Date(ini).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span> : null; })()}
                    <span className="muted2" style={{ fontSize: 11.5, marginLeft: "auto" }}>{c.enviados}/{c.total} enviados{c.falhas ? ` · ${c.falhas} falha(s)` : ""}</span>
                  </div>
                  <div style={{ height: 6, background: "var(--bg-soft,#eef2f7)", borderRadius: 4, marginTop: 6, overflow: "hidden" }}>
                    <div style={{ height: "100%", width: `${c.total ? Math.round((c.enviados / c.total) * 100) : 0}%`, background: "#22c55e" }} />
                  </div>
                  <div style={{ marginTop: 6, display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {c.status !== "concluida" && (c.status === "ativa"
                      ? <button className="btn btn-soft" style={{ fontSize: 11.5, padding: "3px 8px" }} onClick={() => mudarStatus(c.id, "pausada")}>⏸ Pausar</button>
                      : <button className="btn btn-soft" style={{ fontSize: 11.5, padding: "3px 8px" }} onClick={() => mudarStatus(c.id, "ativa")}>▶️ Retomar</button>)}
                    {c.status !== "concluida" && c.pendentes > 0 && <button className="btn btn-soft" style={{ fontSize: 11.5, padding: "3px 8px", color: "#15803d", fontWeight: 700 }} onClick={() => dispararAgora(c.id)} title="Manda já a próxima mensagem (sem esperar o cron de 5 min)">🚀 Disparar agora</button>}
                    {c.status !== "concluida" && <button className="btn btn-soft" style={{ fontSize: 11.5, padding: "3px 8px" }} onClick={() => editar(c)} title="Editar o texto/foto/nome desta campanha (a lista de contatos não muda)">✏️ Editar</button>}
                    {c.status !== "concluida" && <button className="btn btn-soft" style={{ fontSize: 11.5, padding: "3px 8px", color: "#dc2626" }} onClick={() => mudarStatus(c.id, "concluida")}>⏹ Encerrar</button>}
                    <button className="btn btn-soft" style={{ fontSize: 11.5, padding: "3px 8px", fontWeight: 700 }} onClick={() => verLista(c.id)} title="Ver quem recebeu esta campanha e quem já respondeu">👥 {listaAberta === c.id ? "Ocultar lista" : "Ver lista"}</button>
                    <button className="btn btn-soft" style={{ fontSize: 11.5, padding: "3px 8px", fontWeight: 700, color: c.no_quadro ? "#b45309" : "#15803d" }} onClick={() => toggleQuadro(c.id, !c.no_quadro)} title={c.no_quadro ? "Tirar os contatos desta campanha da coluna Campanhas do quadro" : "Fazer os contatos desta campanha aparecerem na coluna Campanhas do quadro, pra acompanhar quem recebeu/respondeu"}>{c.no_quadro ? "📤 Tirar do quadro" : "📥 Trazer pro quadro"}</button>
                    <button className="btn btn-soft" style={{ fontSize: 11.5, padding: "3px 8px", color: "#2563eb" }} disabled={busy} onClick={() => reusar(c)} title="Usa a MESMA lista de contatos numa campanha nova — você só altera o texto/foto">♻️ Reusar (mesma lista)</button>
                  </div>
                  {listaAberta === c.id && (
                    <div style={{ marginTop: 8, borderTop: "1px solid var(--line)", paddingTop: 8 }}>
                      {listaContatos === "carregando"
                        ? <div className="muted2" style={{ fontSize: 12 }}>Carregando…</div>
                        : !listaContatos || listaContatos.length === 0
                          ? <div className="muted2" style={{ fontSize: 12 }}>Sem contatos.</div>
                          : (<>
                            <div style={{ fontSize: 11.5, fontWeight: 700, marginBottom: 6 }}>💬 {listaContatos.filter((x) => x.respondeu).length} responderam · {listaContatos.length} contato(s)</div>
                            <div style={{ maxHeight: 260, overflowY: "auto", display: "flex", flexDirection: "column", gap: 3 }}>
                              {listaContatos.map((x, i) => {
                                const b = x.respondeu ? { t: "💬 Respondeu", bg: "#dcfce7", fg: "#166534" }
                                  : x.status === "enviado" ? { t: "✓ Enviado", bg: "#e5e7eb", fg: "#374151" }
                                  : x.status === "pendente" ? { t: "⏳ Pendente", bg: "#fef9c3", fg: "#854d0e" }
                                  : x.status === "optout" ? { t: "🚫 Descadastrado", bg: "#f3f4f6", fg: "#6b7280" }
                                  : x.status === "bloqueado" ? { t: "🚫 Bloqueado", bg: "#fee2e2", fg: "#991b1b" }
                                  : { t: "✕ Falhou", bg: "#fee2e2", fg: "#991b1b" };
                                return (
                                  <div key={i} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, padding: "2px 0" }}>
                                    <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{x.nome || x.telefone}</span>
                                    <span className="at-chip" style={{ background: b.bg, color: b.fg, fontSize: 10.5, flexShrink: 0 }}>{b.t}</span>
                                  </div>
                                );
                              })}
                            </div>
                          </>)}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          </>)}
        </div>
      </div>
    </div>
  );
}

// ── Simulador: você digita como se fosse o cliente no WhatsApp ─────────────────────
function Simulador({ onFechar, onMudou }: { onFechar: () => void; onMudou: () => void }) {
  const [tel, setTel] = useState("5531988887777");
  const [texto, setTexto] = useState("");
  const [msgs, setMsgs] = useState<{ de: "cliente" | "bot"; texto: string; arquivo?: boolean }[]>([]);
  const [busy, setBusy] = useState(false);
  const [estado, setEstado] = useState("novo");
  const fim = useRef<HTMLDivElement>(null);
  useEffect(() => { fim.current?.scrollIntoView(); }, [msgs.length, busy]);

  async function mandar(t?: string) {
    const msg = (t ?? texto).trim();
    if (!msg) return;
    setMsgs((m) => [...m, { de: "cliente", texto: msg }]);
    setTexto(""); setBusy(true);
    try {
      const r = await api.atendEntrada({ telefone: tel, texto: msg });
      if (r.respostas.length === 0) {
        // O robô ficou calado de propósito: um humano assumiu ou a conversa já
        // passou da triagem. Explica e oferece o reinício em vez de tela vazia.
        setMsgs((m) => [...m, { de: "bot", texto: "🤖 (o robô não respondeu — essa conversa já está em atendimento humano ou numa etapa final. Clique em 🔄 Reiniciar pra testar do zero.)" }]);
      } else {
        setMsgs((m) => [...m, ...r.respostas.map((s) => ({ de: "bot" as const, texto: s.texto, arquivo: s.tipo === "arquivo" }))]);
      }
      setEstado(r.estado);
      onMudou();
    } catch (e) { setMsgs((m) => [...m, { de: "bot", texto: "⚠️ " + (e as Error).message }]); }
    finally { setBusy(false); }
  }
  async function reiniciar() {
    setBusy(true);
    try { await api.atendReset(tel); setMsgs([]); setEstado("novo"); onMudou(); }
    catch (e) { setMsgs((m) => [...m, { de: "bot", texto: "⚠️ " + (e as Error).message }]); }
    finally { setBusy(false); }
  }
  // Botões que acompanham a pergunta do robô — o usuário clica em vez de digitar.
  const atalhos: { label: string; val: string }[] = (() => {
    switch (estado) {
      case "novo": return [{ label: "👋 oi", val: "oi" }];
      case "ia-triagem": return [
        { label: "🏪 sou lojista", val: "sou lojista, quero revender" },
        { label: "🧶 quero ver mantas", val: "quero comprar mantas pra minha loja" },
        { label: "🙋 é pra uso pessoal", val: "é pra mim mesmo, uso pessoal" }];
      case "aguardando-setor": return [
        { label: "1️⃣ Vendas", val: "1" }, { label: "2️⃣ Financeiro", val: "2" },
        { label: "3️⃣ Pós-venda", val: "3" }, { label: "4️⃣ Outros", val: "4" }];
      case "triagem-nome": return [{ label: "🏬 Loja Encanto Decor", val: "Loja Encanto Decor" }];
      case "aguardando-cnpj": return [
        { label: "✅ CNPJ válido", val: "11.222.333/0001-81" },
        { label: "🙅 não tenho CNPJ", val: "não tenho, uso pessoal" },
        { label: "🙋 falar com atendente", val: "atendente" }];
      case "aguardando-cidade-parceiro": return [{ label: "📍 Contagem, MG", val: "Contagem, MG" }];
      default: return [];
    }
  })();

  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="modal-card at-sim" onClick={(e) => e.stopPropagation()}>
        <div className="modal-hd" style={{ background: "linear-gradient(130deg,#25d366,#075e54)" }}>
          <div className="modal-hd-top"><span className="modal-pills"><span className="modal-pill">💬 Simulador — cliente</span></span><span style={{ display: "flex", gap: 8 }}><button className="modal-x" title="Apaga esta conversa de teste e começa do zero" disabled={busy} onClick={reiniciar} style={{ width: "auto", padding: "0 10px", fontSize: 13 }}>🔄 Reiniciar</button><button className="modal-x" onClick={onFechar}>✕</button></span></div>
          <div className="modal-hd-sub">Digite como se fosse o cliente no WhatsApp. Nº: <input className="at-siminput" value={tel} onChange={(e) => setTel(e.target.value)} /></div>
        </div>
        <div className="at-simscr">
          {msgs.length === 0 && <div className="muted2" style={{ textAlign: "center", padding: 20 }}>Mande "oi" pra começar o atendimento 👇</div>}
          {msgs.map((m, i) => (
            <div key={i} className={"at-b " + (m.de === "cliente" ? "out" : "in")}>
              {m.de === "bot" && <div className="at-aut">🤖 robô</div>}
              {m.arquivo ? <span className="at-file">📒 {m.texto}</span> : formatarMsg(m.texto)}
            </div>
          ))}
          {busy && (
            <div className="at-b in at-typing">
              <div className="at-aut">🤖 robô</div>
              <span className="at-dot" /><span className="at-dot" /><span className="at-dot" />
            </div>
          )}
          <div ref={fim} />
        </div>
        {atalhos.length > 0 && (
          <div className="at-simatalhos">
            <span className="muted2" style={{ fontSize: 11, alignSelf: "center", marginRight: 2 }}>clique 👉</span>
            {atalhos.map((a) => <span key={a.val} className="fx-pill" onClick={() => !busy && mandar(a.val)}>{a.label}</span>)}
          </div>
        )}
        <div className="at-compose">
          <input placeholder="Mensagem do cliente…" value={texto} onChange={(e) => setTexto(e.target.value)} onKeyDown={(e) => e.key === "Enter" && mandar()} autoFocus />
          <button className="at-send" disabled={busy} onClick={() => mandar()}>➤</button>
        </div>
      </div>
    </div>
  );
}
