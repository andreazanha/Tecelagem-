import { useEffect, useReducer, useState } from "react";
import { NavLink, Outlet, Link, Navigate, useNavigate, useLocation } from "react-router-dom";
import { VERSION, VERSION_SHA, VERSION_DATA } from "../version";
import { historico } from "../historico";
import { getUser, setUser, pode, podeAlgum, podeFuncao } from "../auth";
import { api, type MaterialCategoriaDef } from "../api";
import { pushSuportado, pushAtivo, ativarPush, desativarPush } from "../push";
import { Icon } from "./Icon";
import { InstalarApp } from "./InstalarApp";
import { DemoMode } from "./DemoMode";
import { isDemo, setDemo } from "../demo";
import { PcpNovoPedidoPopup } from "./PcpNovoPedidoPopup";
import { CrmPedidoPopup } from "./CrmPedidoPopup";
import { ChatWidget } from "./ChatWidget";

// Ícones de chrome do cabeçalho (monocromáticos, estilo Lucide, herdam a cor via currentColor).
const HICONS: Record<string, string> = {
  bell: '<path d="M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6"/><path d="M10 19a2 2 0 0 0 4 0"/>',
  tv: '<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8M12 17v4"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v2.5M12 19.5V22M5 5l1.8 1.8M17.2 17.2 19 19M2 12h2.5M19.5 12H22M5 19l1.8-1.8M17.2 6.8 19 5"/>',
  user: '<circle cx="12" cy="8" r="3.4"/><path d="M5 20a7 7 0 0 1 14 0"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  undo: '<path d="M9 7 4 12l5 5"/><path d="M4 12h11a5 5 0 0 1 0 10h-3"/>',
  redo: '<path d="m15 7 5 5-5 5"/><path d="M20 12H9a5 5 0 0 0 0 10h3"/>',
  play: '<path d="M7 5v14l11-7z"/>',
  moon: '<path d="M20 15a8 8 0 0 1-11-11 7 7 0 1 0 11 11"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M3 21v-5h5"/>',
  key: '<circle cx="8" cy="12" r="4"/><path d="M11 11h9M17 11v3M20 11v4"/>',
  logout: '<path d="M15 4h3a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-3"/><path d="M10 12H3m0 0 3.5-3.5M3 12l3.5 3.5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  sliders: '<path d="M4 8h10M18 8h2M4 16h2M10 16h10"/><circle cx="16" cy="8" r="2"/><circle cx="8" cy="16" r="2"/>',
  grid: '<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>',
  conn: '<path d="M5 12a10 10 0 0 1 14 0M8 15a6 6 0 0 1 8 0"/><circle cx="12" cy="18" r="1"/>',
};
function HIc({ n, s = 18 }: { n: string; s?: number }) {
  return <svg className="hdr-ic" width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" dangerouslySetInnerHTML={{ __html: HICONS[n] || "" }} />;
}

// Aviso de NOVA VERSÃO pra TODOS os usuários: compara o "hash" do build que este navegador carregou
// com o que o servidor está entregando agora. Assim que sai um deploy novo (o arquivo muda de hash),
// aparece um popup pedindo pra atualizar. Checa a cada 1 min e sempre que a aba volta ao foco.
function AvisoNovaVersao() {
  const [nova, setNova] = useState(false);
  useEffect(() => {
    const hashCarregado = (() => {
      const src = Array.from(document.scripts).map((s) => s.src).find((s) => /\/assets\/index-.*\.js/.test(s));
      return src ? (src.match(/index-([^.]+)\.js/)?.[1] || "") : "";
    })();
    if (!hashCarregado) return;      // dev/sem bundle hasheado → não faz nada
    let vivo = true;
    // Limpa SW/caches (PWA) e recarrega buscando o índice NOVO (sem cache), pra nunca ficar com
    // tela antiga.
    const forcarAtualizar = async () => {
      try { if ("serviceWorker" in navigator) { const rs = await navigator.serviceWorker.getRegistrations(); for (const r of rs) await r.update().catch(() => {}); } } catch { /* ok */ }
      try { if (window.caches) { const ks = await caches.keys(); await Promise.all(ks.map((k) => caches.delete(k))); } } catch { /* ok */ }
      location.reload();
    };
    const checar = async (autoSeVoltouAba = false) => {
      try {
        const r = await fetch(`/?_=${Date.now()}`, { cache: "no-store" });
        if (!r.ok) return;
        const html = await r.text();
        const novo = html.match(/\/assets\/index-([^."]+)\.js/)?.[1] || "";
        if (vivo && novo && novo !== hashCarregado) {
          // Ao VOLTAR pra aba (entre tarefas) atualiza sozinho — não interrompe quem está digitando.
          // Na checagem periódica, só mostra o aviso pra a pessoa decidir a hora.
          if (autoSeVoltouAba) forcarAtualizar(); else setNova(true);
        }
      } catch { /* offline / rede — ignora, tenta de novo depois */ }
    };
    const t = setInterval(() => checar(false), 60000);
    const onFoco = () => checar(true);
    window.addEventListener("focus", onFoco);
    checar(false);
    return () => { vivo = false; clearInterval(t); window.removeEventListener("focus", onFoco); };
  }, []);
  async function atualizar() {
    // Limpa service worker/caches (PWA) pra garantir que vem o arquivo NOVO, não o do cache.
    try { if ("serviceWorker" in navigator) { const rs = await navigator.serviceWorker.getRegistrations(); for (const r of rs) await r.update().catch(() => {}); } } catch { /* ok */ }
    try { if (window.caches) { const ks = await caches.keys(); await Promise.all(ks.map((k) => caches.delete(k))); } } catch { /* ok */ }
    location.reload();
  }
  if (!nova) return null;
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.55)", zIndex: 99999, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div style={{ background: "#fff", color: "#0f172a", borderRadius: 16, padding: 24, maxWidth: 360, width: "100%", textAlign: "center", boxShadow: "0 24px 60px rgba(0,0,0,.4)" }}>
        <div style={{ fontSize: 38, marginBottom: 6 }}>🎉</div>
        <div style={{ fontWeight: 800, fontSize: 17, marginBottom: 6 }}>Nova versão disponível!</div>
        <div style={{ fontSize: 13.5, color: "#475569", marginBottom: 18, lineHeight: 1.45 }}>Saiu uma atualização do sistema. Clique em atualizar pra usar a versão nova e não ficar com tela antiga.</div>
        <button onClick={atualizar} style={{ background: "#1f7a53", color: "#fff", border: 0, borderRadius: 11, padding: "12px 18px", fontSize: 14.5, fontWeight: 800, cursor: "pointer", width: "100%" }}>🔄 Atualizar agora</button>
      </div>
    </div>
  );
}

// Sino de avisos: liga/desliga o Web Push de "pedido novo" neste aparelho.
function SinoPush() {
  const [ativo, setAtivo] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => {
    pushAtivo().then(setAtivo).catch(() => {});
  }, []);
  if (!pushSuportado()) return null;
  async function alternar() {
    setOcupado(true);
    try {
      if (ativo) {
        await desativarPush();
        setAtivo(false);
      } else {
        const r = await ativarPush();
        if (r.ok) setAtivo(true);
        else alert(r.erro || "Não foi possível ativar os avisos.");
      }
    } finally {
      setOcupado(false);
    }
  }
  return (
    <button
      className={"hdr-ctrl" + (ocupado ? " busy" : "")}
      onClick={alternar}
      disabled={ocupado}
      title={ativo ? "Avisos de pedido novo LIGADOS neste aparelho. Clique para desligar." : "Receber aviso (notificação) quando entrar pedido novo, mesmo com o sistema fechado."}
    >
      <HIc n="bell" />
      {ativo && <span className="hdr-dot" aria-hidden="true" />}
    </button>
  );
}

function UndoRedo() {
  const [, forcar] = useReducer((x) => x + 1, 0);
  useEffect(() => historico.subscribe(forcar), []);
  useEffect(() => {
    function k(e: KeyboardEvent) {
      const alvo = e.target as HTMLElement;
      if (alvo && /^(INPUT|TEXTAREA|SELECT)$/.test(alvo.tagName)) return;
      const meta = e.ctrlKey || e.metaKey;
      if (!meta) return;
      const key = e.key.toLowerCase();
      if (key === "z" && !e.shiftKey) {
        e.preventDefault();
        historico.desfazer().catch((err) => alert((err as Error).message));
      } else if ((key === "z" && e.shiftKey) || key === "y") {
        e.preventDefault();
        historico.refazer().catch((err) => alert((err as Error).message));
      }
    }
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  return (
    <div className="undoredo">
      <button
        className="ur-btn ur-ico"
        disabled={!historico.podeDesfazer()}
        title={historico.podeDesfazer() ? `Desfazer ${historico.rotuloDesfazer()} (Ctrl+Z)` : "Nada para desfazer"}
        onClick={() => historico.desfazer().catch((e) => alert((e as Error).message))}
      >
        ↶
      </button>
      <button
        className="ur-btn ur-ico"
        disabled={!historico.podeRefazer()}
        title={historico.podeRefazer() ? `Refazer ${historico.rotuloRefazer()} (Ctrl+Y)` : "Nada para refazer"}
        onClick={() => historico.refazer().catch((e) => alert((e as Error).message))}
      >
        ↷
      </button>
    </div>
  );
}

// Item do menu. `page` = permissão da tela (se ausente e sem `soon`, é livre).
// `soon` = página ainda não existe → aparece só para admin, desabilitada (sem 404).
// `admin` = link REAL visível só para o dono (admin). Diferente de `soon` (que aparece desabilitado).
interface MenuItem { to?: string; icon: string; label: string; page?: string; pages?: string[]; func?: string; soon?: boolean; admin?: boolean; ext?: boolean; children?: MenuItem[]; dyn?: string; acc?: boolean }
interface MenuGrupo { id: string; icon: string; label: string; itens: MenuItem[] }

// Menu em grupos sanfonados. Itens existentes apontam para rotas reais (alguns
// para abas via ?aba=). Itens sem página ainda ficam como "em breve".
const GRUPOS: MenuGrupo[] = [
  {
    id: "crm", icon: "🤝", label: "CRM", itens: [
      { to: "/atendimento", icon: "🎯", label: "CRM (Funil + WhatsApp)", page: "atendimento" },
      { to: "/navegador-crm", icon: "🌐", label: "Navegador CRM", page: "atendimento" },
      { to: "/painel-atendimento", icon: "📊", label: "Painel do Gestor", page: "atendimento-gestor" },
      { to: "/clientes", icon: "👥", label: "Clientes", page: "comercial" },
      { to: "/catalogo", icon: "🛍️", label: "Catálogo de produtos", pages: ["catalogo", "atendimento"] },
      { to: "/lojas-parceiras", icon: "🏬", label: "Lojas Parceiras", page: "comercial" },
      { to: "/treinar-bia", icon: "🎓", label: "Treinar a Big (IA)", page: "treinar-ia" },
      { to: "/setores-atendimento", icon: "🏢", label: "Setores do Atendimento", page: "atendimento-gestor" },
      { to: "/comercial", icon: "💵", label: "Vendas (Dashboard)", page: "vendas-dashboard" },
    ],
  },
  {
    // COMERCIAL — para a EQUIPE usar (loja + representantes). Liberado por permissão
    // "comercial" OU "representantes" (marcar na tela Acessos). Não é só do dono.
    id: "comercial", icon: "💼", label: "Comercial", itens: [
      { to: "/cadastros-loja", icon: "🆕", label: "Cadastros da Loja", pages: ["comercial", "representantes"] },
      { to: "https://pedidos.bigtricot.com.br", icon: "🏪", label: "Abrir a loja (catálogo)", ext: true, pages: ["comercial", "representantes"] },
      { to: "/comercial", icon: "👤", label: "Representantes", pages: ["representantes", "comercial"] },
      { to: "https://vendas.bigtricot.com.br", icon: "🪪", label: "Abrir área do representante", ext: true, pages: ["representantes", "comercial"] },
    ],
  },
  {
    id: "producao", icon: "🏭", label: "Produção", itens: [
      { to: "/todos-pedidos", icon: "📋", label: "Pedidos", page: "todos-pedidos" },
      { to: "/estoque", icon: "⚡", label: "Separação Pronta Entrega", page: "estoque" },
      { to: "/producao", icon: "🧶", label: "Tecelagem", page: "producao" },
      { to: "/passadoria", icon: "🔥", label: "Passadoria", page: "passadoria" },
      { to: "/corte", icon: "✂️", label: "Corte", page: "corte" },
      { to: "/costura", icon: "🪡", label: "Costura", page: "costura" },
      { to: "/revisao", icon: "🔍", label: "Revisão", page: "revisao" },
      { to: "/expedicao", icon: "📮", label: "Expedição", page: "expedicao" },
      { to: "/fiscal", icon: "🧾", label: "Fiscal", page: "fiscal" },
      { to: "/transporte", icon: "🚚", label: "Transporte", page: "transporte" },
    ],
  },
  {
    id: "estoque", icon: "📊", label: "Estoque", itens: [
      // Fios + insumos (matéria prima) foram movidos para o PCP › Estoque de matéria prima.
      { to: "/estoque-visao", icon: "📊", label: "Visão do Estoque", page: "pedidos" },
      { to: "/estoque-inventario", icon: "🔢", label: "Inventário", page: "pedidos" },
      { to: "/estoque-reposicao", icon: "📦", label: "Estoque & Reposição", page: "pedidos" },
      { to: "/reposicao", icon: "🧶", label: "Reposição (novo)", func: "estoque.criar_reposicao" },
      { to: "/criar-reposicao", icon: "➕", label: "Criar reposição", func: "estoque.criar_reposicao" },
      { to: "/estoque-syntech", icon: "🔎", label: "Estoque do Syntech", page: "pedidos" },
      { to: "/precisa-produzir", icon: "🏭", label: "Precisa Produzir", page: "pedidos" },
      // "Preparar Entrada" virou a cola embutida DENTRO da Separação Pronta Entrega (Produção),
      // onde o estoquista dá a entrada. A rota /preparar-entrada ainda existe (acesso direto).
      { to: "/estoque-baixa", icon: "📉", label: "Baixa de Estoque", page: "pedidos" },
      { to: "/produtos?aba=ficha", icon: "🧵", label: "Ficha Técnica", page: "produtos" },
      { to: "/produtos?aba=historico", icon: "🕑", label: "Histórico", page: "produtos" },
    ],
  },
  {
    id: "pcp", icon: "📋", label: "PCP", itens: [
      { to: "/pedidos/novo", icon: "➕", label: "Criar pedido", page: "pedidos" },
      { to: "/pcp", icon: "📦", label: "Pedidos", page: "pedidos" },
      { to: "/pedidos-erp", icon: "🔗", label: "Pedidos Syntech", page: "pedidos" },
      { to: "/romaneios", icon: "📋", label: "Romaneios", page: "romaneios" },
      { to: "/impressao-etiquetas", icon: "🏷️", label: "Impressão de etiquetas", page: "expedicao" },
      { to: "/ordens-compra", icon: "📝", label: "Ordens de compra", func: "compras.ordem" },
      // ESTOQUE DE MATÉRIA PRIMA dentro do PCP: fios + insumos (materiais) + atalho de cadastro.
      {
        icon: "🧱", label: "Estoque de matéria prima", page: "estoque", children: [
          { to: "/fio-por-cor", icon: "🧵", label: "Estoque de fios", page: "estoque" },
          // Tela dedicada de movimentação: botões Entrada (verde) / Saída (vermelho) por item + QR.
          { to: "/estoque-materiais", icon: "📦", label: "Entrada / Saída de materiais", page: "estoque" },
          // Materiais = tela única (estoque + cadastro). Submenu dinâmico: Fios + insumos + Compras.
          { to: "/cadastros?aba=materiais", icon: "🧷", label: "Materiais (estoque + cadastro)", page: "cadastros", dyn: "materiais", children: [] },
        ],
      },
      // CADASTROS dentro do PCP — submenu com um "Cadastro de ..." por tipo.
      {
        icon: "🗂️", label: "Cadastros", page: "cadastros", children: [
          { to: "/cadastros?aba=produtos", icon: "📦", label: "Cadastro de Produtos", page: "cadastros" },
          { to: "/cadastros?aba=tamanhos", icon: "📏", label: "Cadastro de Tamanhos", page: "cadastros" },
          // Materiais: submenu dinâmico (Fios + insumos cadastrados + Compras).
          { icon: "🧷", label: "Cadastro de Materiais", page: "cadastros", dyn: "materiais", children: [] },
          { to: "/cadastros?aba=fornecedores", icon: "🚛", label: "Cadastro de Fornecedores", page: "cadastros" },
        ],
      },
    ],
  },
  {
    // GESTÃO — visível e acessível SÓ para o DONO (admin). O grupo INTEIRO é escondido
    // para quem não é admin (ver o filtro em `grupos` mais abaixo) e as rotas são `admin`.
    // A equipe NÃO vê nem acessa. Controle de quem é admin = tela "Acessos".
    id: "gestao", icon: "🗝️", label: "Gestão", itens: [
      { icon: "📊", label: "Painéis e vendas", acc: true, children: [
        { to: "/dashboard", icon: "📺", label: "Painel Geral", admin: true },
        { to: "/relatorio-vendas", icon: "🏆", label: "Vendas (o que vende mais)", admin: true },
      ] },
      { icon: "🛍️", label: "Loja e catálogo", acc: true, children: [
        { to: "/loja-pedidos", icon: "🛒", label: "Pedidos da Loja (B2B)", admin: true },
        { to: "/config-loja", icon: "🖼️", label: "Configurar catálogo (banner, vídeos)", admin: true },
        { to: "/imagens-loja", icon: "🎨", label: "Imagens (fotos de cor e produto)", admin: true },
      ] },
      { icon: "🎛️", label: "Controle", acc: true, children: [
        { to: "/reservas-protegidas", icon: "🔒", label: "Reservas protegidas", admin: true },
        { to: "/controle-tecelagem", icon: "📈", label: "Controle da Tecelagem", admin: true },
        { to: "/avisos-corte", icon: "📱", label: "Aviso do Corte (WhatsApp)", admin: true },
      ] },
      { icon: "📈", label: "Relatórios", acc: true, children: [
        { to: "/relatorio-producao", icon: "🏭", label: "Relatório de Produção", admin: true },
        { icon: "⏰", label: "Relatório de Atrasos", soon: true },
        { icon: "🔍", label: "Relatório de Revisão", soon: true },
        { icon: "🪡", label: "Relatório de Costureiras", soon: true },
        { to: "/relatorio-estoque", icon: "📦", label: "Relatório de Estoque", admin: true },
      ] },
      { icon: "🧵", label: "Técnico", acc: true, children: [
        { to: "/ficha-programa", icon: "📐", label: "Ficha Técnica de Programa", page: "producao" },
        { to: "/auditoria-catalogo", icon: "🔎", label: "Auditoria do catálogo (Syntech)", admin: true },
        { to: "/diag-syntech", icon: "🔧", label: "Diagnóstico do Syntech (estoque)", admin: true },
      ] },
      { icon: "🔐", label: "Acessos", acc: true, children: [
        { to: "/acessos", icon: "🔐", label: "Usuários e acessos", admin: true },
      ] },
    ],
  },
  {
    id: "config", icon: "⚙️", label: "Configurações", itens: [
      { icon: "🎛️", label: "Parâmetros", soon: true },
      { icon: "💤", label: "Proteção de Tela", soon: true },
      { icon: "🔌", label: "Integrações", soon: true },
      { icon: "🕑", label: "Histórico do Sistema", soon: true },
    ],
  },
];
const TVS = [
  { to: "/dashboard", icon: "📺", label: "Painel TV", page: "tv-dashboard", cls: "painel-link" },
  { to: "/tv/tecelagem", icon: "🧵", label: "TV Tecelagem", page: "tv-tecelagem", cls: "painel-link tcl-link" },
  { to: "/tv/costura", icon: "🪡", label: "TV Costura", page: "tv-costura", cls: "painel-link tcl-link" },
  { to: "/tv/revisao", icon: "🔍", label: "TV Revisão", page: "tv-revisao", cls: "painel-link tcl-link" },
  { to: "/tv/novo-pedido", icon: "🔔", label: "TV Novo Pedido", page: "tv-novo-pedido", cls: "painel-link tcl-link" },
];

// Um item aparece se: for livre, se o usuário tem a permissão, ou (se "em breve")
// apenas para admin — desabilitado, sem 404.
function itemVisivel(u: ReturnType<typeof getUser>, it: MenuItem): boolean {
  if (it.soon) return !!u?.admin;
  if (it.admin) return !!u?.admin;          // só o dono vê (menu Gestão)
  if (it.func) return podeFuncao(u, it.func); // tela liberada por FUNÇÃO (ex.: ordem de compra)
  if (it.pages) return podeAlgum(u, it.pages); // tela liberada por QUALQUER UMA de várias permissões
  if (it.page) return pode(u, it.page);
  return true;
}

// Item + todos os descendentes (submenus em qualquer profundidade) — usado para achar o link ativo
// mesmo com Cadastros aninhado dentro do PCP.
function comDescendentes(it: MenuItem): MenuItem[] {
  return [it, ...(it.children || []).flatMap(comDescendentes)];
}

// Escolhe UM item ativo (match exato de aba, senão prefixo mais longo do caminho).
function itemAtivo(to: string, loc: ReturnType<typeof useLocation>): number {
  const [p, q] = to.split("?");
  const abaAtual = new URLSearchParams(loc.search).get("aba") || "";
  if (loc.pathname === p) {
    if (q) return q.replace("aba=", "") === abaAtual ? 100 : -1;
    return abaAtual ? 40 : 90;
  }
  if (loc.pathname.startsWith(p + "/")) return p.length; // sub-rota (ex.: detalhe)
  return -1;
}

// className como FUNÇÃO (não string) no NavLink: impede o react-router de marcar
// sozinho todos os links do mesmo caminho (/produtos?aba=…) — só o nosso `ativo` vale.
const ddClasse = (ativo: boolean) => () => "topnav-dd-i" + (ativo ? " active" : "");

// Menu no TOPO: grupos como abas horizontais na barra azul; cada grupo abre um
// dropdown com seus itens. Sem barra lateral — o conteúdo usa a largura toda.
function TopNav({ u }: { u: NonNullable<ReturnType<typeof getUser>> }) {
  const loc = useLocation();
  const [aberto, setAberto] = useState<string | null>(null);
  const [subs, setSubs] = useState<Set<string>>(() => new Set()); // submenus abertos (por clique, não hover)
  const [mobileOpen, setMobileOpen] = useState(false);
  const fecharTudo = () => { setAberto(null); setSubs(new Set()); };
  // Insumos (categorias de material) cadastrados → viram sub-itens do menu Materiais.
  const [insumos, setInsumos] = useState<MaterialCategoriaDef[]>([]);
  useEffect(() => { api.listarCategoriasMaterial().then(setInsumos).catch(() => {}); }, []);
  // Monta os filhos do menu Materiais: Fios + cada insumo cadastrado + Compras.
  const matChildren = (): MenuItem[] => [
    { to: "/cadastros?aba=tipos-fio", icon: "🎨", label: "Fios", page: "cadastros" },
    ...insumos.map((c) => ({ to: `/cadastros?aba=materiais&mat=${c.slug}`, icon: c.icone || "🔹", label: c.nome, page: "cadastros" })),
    { to: "/cadastros?aba=materiais&mat=__compras", icon: "🛒", label: "Compras", page: "cadastros" },
  ];
  // Recursivo: injeta os filhos dinâmicos de Materiais mesmo aninhado (ex.: dentro do submenu
  // Cadastros, que fica dentro do PCP).
  const comDyn = (it: MenuItem): MenuItem =>
    it.dyn === "materiais" ? { ...it, children: matChildren() }
      : it.children && it.children.length ? { ...it, children: it.children.map(comDyn) }
        : it;

  // Fecha ao navegar (troca de rota/aba) — inclui os submenus.
  useEffect(() => { setAberto(null); setSubs(new Set()); setMobileOpen(false); }, [loc.pathname, loc.search]);
  // Fecha SÓ por clique fora de TODA a árvore do menu, ou ESC. Nunca por hover/mouseleave.
  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (!(e.target as HTMLElement).closest?.(".topnav")) { setAberto(null); setSubs(new Set()); }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") { setAberto(null); setSubs(new Set()); }
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDoc); document.removeEventListener("keydown", onKey); };
  }, []);

  const grupos = GRUPOS.map((g) => {
    let itens = g.itens.map(comDyn);
    if (g.id === "gestao") {
      // TRANCA: o menu Gestão é SÓ do gestor (admin). Para a equipe o grupo inteiro some.
      if (!u?.admin) return { ...g, itens: [] };
      // Categorias sanfonadas da Gestão: filtra os FILHOS por permissão e esconde a
      // categoria que ficar vazia (preserva exatamente as permissões de cada item).
      itens = itens
        .map((it) => (it.children ? { ...it, children: it.children.filter((ch) => itemVisivel(u, ch)) } : it))
        .filter((it) => (it.children ? it.children.length > 0 : itemVisivel(u, it)));
    } else {
      itens = itens.filter((it) => itemVisivel(u, it));
    }
    return { ...g, itens };
  }).filter((g) => g.itens.length);
  // inclui os filhos (submenus em qualquer nível) na detecção de item ativo
  const comLink = GRUPOS.flatMap((g) => g.itens.map(comDyn)).flatMap(comDescendentes).filter((it) => it.to);

  // qual item está ativo agora (um só) e a que grupo ele pertence
  let ativoTo = "";
  let melhor = 0;
  for (const it of comLink) {
    const s = itemAtivo(it.to!, loc);
    if (s > melhor) { melhor = s; ativoTo = it.to!; }
  }
  const grupoAtivo = grupos.find((g) => g.itens.flatMap(comDescendentes).some((it) => it.to === ativoTo))?.id;

  const DDItem = (it: MenuItem, ctx: string) => {
    const inner = (
      <>
        <span className="tn-dd-ic"><Icon emoji={it.icon} /></span>
        <span className="tn-dd-lbl">{it.label}</span>
        {it.soon && <span className="tn-soon">em breve</span>}
      </>
    );
    // Item com submenu: abre/fecha o 2º (ou 3º…) nível por CLIQUE (nunca por hover).
    if (it.children && it.children.length) {
      const key = ctx + it.label;
      const subAtivo = it.children.some((ch) => !!ch.to && ch.to === ativoTo);
      const aberta = subs.has(key);
      // CATEGORIA SANFONADA (menu Gestão): expande os itens INLINE (empurra pra baixo),
      // e abrir uma fecha a outra (acordeão — só uma categoria aberta por vez).
      if (it.acc) {
        const toggleAcc = () => setSubs((s) => {
          const n = new Set(s);
          const estava = n.has(key);
          for (const k of [...n]) if (k.startsWith("gestao")) n.delete(k); // fecha as outras categorias
          if (!estava) n.add(key);
          return n;
        });
        return (
          <div className={"topnav-cat" + (subAtivo ? " active" : "") + (aberta ? " open" : "")} key={key}>
            <button type="button" className="topnav-cat-h" onClick={(e) => { e.stopPropagation(); toggleAcc(); }} title={it.label}>
              <span className="tn-dd-ic"><Icon emoji={it.icon} /></span>
              <span className="tn-dd-lbl">{it.label}</span>
              <span className="tn-cat-car">▾</span>
            </button>
            {aberta && <div className="topnav-cat-items">{it.children.map((ch) => DDItem(ch, key))}</div>}
          </div>
        );
      }
      return (
        <div className={"topnav-dd-i has-sub" + (subAtivo ? " active" : "") + (aberta ? " open" : "")} key={key} title={it.label}
          onClick={(e) => { e.stopPropagation(); setSubs((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; }); }}>
          {inner}
          <span className="tn-sub-car">▸</span>
          <div className="topnav-sub" onClick={(e) => e.stopPropagation()}>{it.children.map((ch) => DDItem(ch, key))}</div>
        </div>
      );
    }
    const desativado = it.soon || !it.to;
    const ativo = !!it.to && it.to === ativoTo;
    if (!desativado && it.ext) {
      // Link externo (ex.: abrir a loja/catálogo) — abre numa ABA do navegador.
      // Usa window.open no clique pra garantir aba do navegador mesmo quando o sistema
      // está instalado como app (aí o target=_blank abriria como janela de app).
      return <a href={it.to} target="_blank" rel="noopener noreferrer" key={ctx + it.label} className="topnav-dd-i" title={it.label}
        onClick={(e) => { e.preventDefault(); window.open(it.to!, "_blank", "noopener,noreferrer"); setAberto(null); }}>{inner}</a>;
    }
    return desativado ? (
      <span className="topnav-dd-i disabled" key={ctx + it.label} title={it.label + (it.soon ? " — em breve" : "")}>{inner}</span>
    ) : (
      <NavLink to={it.to!} key={ctx + it.label} className={ddClasse(ativo)} title={it.label}>{inner}</NavLink>
    );
  };

  return (
    <nav className={"topnav" + (mobileOpen ? " open" : "")}>
      <button className="topnav-burger" onClick={() => setMobileOpen(true)} title="Menu" aria-label="Abrir menu">☰</button>
      {mobileOpen && <div className="topnav-backdrop" onClick={() => setMobileOpen(false)} />}
      <div className="topnav-groups" onClick={(e) => { const t = e.target as HTMLElement; if (t.closest(".topnav-dd-i") && !t.closest(".disabled")) setMobileOpen(false); }}>
        <div className="topnav-drawer-head">
          <span className="topnav-drawer-ttl">Menu</span>
          <button className="topnav-drawer-x" onClick={() => setMobileOpen(false)} aria-label="Fechar menu">✕</button>
        </div>
        {grupos.map((g) => (
          <div className={"topnav-grp" + (aberto === g.id ? " open" : "")} key={g.id}>
            <button
              className={"topnav-btn" + (grupoAtivo === g.id ? " on" : "")}
              onClick={() => {
                const abrindo = aberto !== g.id;
                // Ao abrir a Gestão, já deixa aberta a categoria do item da página atual.
                if (abrindo && g.id === "gestao") {
                  const cat = g.itens.find((c) => (c.children || []).some((ch) => ch.to === ativoTo));
                  setSubs(cat ? new Set([g.id + cat.label]) : new Set());
                } else {
                  setSubs(new Set());
                }
                setAberto(abrindo ? g.id : null);
              }}
              title={g.label}
            >
              <span className="tn-ic"><Icon emoji={g.icon} /></span>
              {g.label && <span className="tn-lbl">{g.label}</span>}
              <span className="tn-car">▾</span>
            </button>
            {aberto === g.id && (
              <div className={"topnav-dd" + (g.id === "gestao" ? " topnav-dd-gestao" : "")}>{g.itens.map((it) => DDItem(it, g.id))}</div>
            )}
          </div>
        ))}
      </div>
    </nav>
  );
}

// Chevron (ícone de linha) pro acordeão da barra lateral.
function Chev() {
  return <svg className="sn-chev" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>;
}

// Barra LATERAL (visual premium): mesma navegação real do app (GRUPOS/permissões/links),
// só que vertical, escura e com ícones de linha. Grupos em acordeão; o grupo ativo abre sozinho.
function SideNav({ u, onNav }: { u: NonNullable<ReturnType<typeof getUser>>; onNav?: () => void }) {
  const loc = useLocation();
  const [insumos, setInsumos] = useState<MaterialCategoriaDef[]>([]);
  useEffect(() => { api.listarCategoriasMaterial().then(setInsumos).catch(() => {}); }, []);
  const matChildren = (): MenuItem[] => [
    { to: "/cadastros?aba=tipos-fio", icon: "🎨", label: "Fios", page: "cadastros" },
    ...insumos.map((c) => ({ to: `/cadastros?aba=materiais&mat=${c.slug}`, icon: c.icone || "🔹", label: c.nome, page: "cadastros" })),
    { to: "/cadastros?aba=materiais&mat=__compras", icon: "🛒", label: "Compras", page: "cadastros" },
  ];
  const comDyn = (it: MenuItem): MenuItem =>
    it.dyn === "materiais" ? { ...it, children: matChildren() }
      : it.children && it.children.length ? { ...it, children: it.children.map(comDyn) }
        : it;
  // Na tela do Atendimento a barra lateral mostra SÓ o que é do CRM (não o sistema todo).
  const crmItens = (GRUPOS.find((g) => g.id === "crm")?.itens || []).map(comDyn).filter((it) => itemVisivel(u, it));
  let ativoTo = "", melhor = 0;
  for (const it of crmItens) { const s = itemAtivo(it.to!, loc); if (s > melhor) { melhor = s; ativoTo = it.to!; } }

  const Item = (it: MenuItem): JSX.Element => {
    if (it.soon || !it.to) return <span className="sn-item disabled" key={it.label} title={it.label + " — em breve"}><span className="sn-i-ic"><Icon emoji={it.icon} /></span><span className="sn-i-lbl">{it.label}</span><span className="sn-soon">em breve</span></span>;
    const ativo = it.to === ativoTo;
    return <NavLink to={it.to} key={it.label} onClick={onNav} className={() => "sn-item" + (ativo ? " active" : "")} title={it.label}><span className="sn-i-ic"><Icon emoji={it.icon} /></span><span className="sn-i-lbl">{it.label}</span></NavLink>;
  };

  return (
    <nav className="sidenav">
      <div className="sn-scroll">
        <div className="sn-sectionlabel">CRM · Atendimento</div>
        <div className="sn-items">{crmItens.map((it) => Item(it))}</div>
        <NavLink to="/" className="sn-item sn-voltar" onClick={onNav} title="Voltar ao sistema"><span className="sn-i-ic"><Icon emoji="🏭" /></span><span className="sn-i-lbl">Voltar ao sistema</span></NavLink>
      </div>
    </nav>
  );
}

// Indicador de status da PONTE do ERP no topo: mostra se a ponte (que roda no PC
// da fábrica e manda os pedidos do Syntech) está sincronizando. Consulta o
// "último contato" a cada 60s. Verde = em dia, amarelo = atrasada, vermelho = parada.
function PonteStatus({ footer }: { footer?: boolean } = {}) {
  const [st, setSt] = useState<{ status: string; ha_segundos: number | null; ultimo_contato: string | null; versao?: string | null } | null>(null);
  useEffect(() => {
    let vivo = true;
    const carregar = () => {
      fetch("/api/integracao/ponte-status", { credentials: "same-origin" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => { if (vivo && j) setSt(j); })
        .catch(() => { /* offline: mantém o último estado */ });
    };
    carregar();
    const t = setInterval(carregar, 60000);
    return () => { vivo = false; clearInterval(t); };
  }, []);
  if (!st) return null;
  const cor = st.status === "ativa" ? "#16a34a" : st.status === "atrasada" ? "#d97706" : st.status === "parada" ? "#dc2626" : "#9ca3af";
  const s = st.ha_segundos;
  const quando = s == null ? "sem contato" : s < 90 ? "agora" : s < 3600 ? `há ${Math.round(s / 60)} min` : s < 86400 ? `há ${Math.round(s / 3600)} h` : `há ${Math.round(s / 86400)} d`;
  const explica =
    st.status === "ativa" ? "sincronizando normalmente" :
    st.status === "atrasada" ? "atrasada (o PC da fábrica pode ter dormido ou caiu a internet)" :
    st.status === "parada" ? "PARADA — os pedidos do ERP não estão entrando" :
    "ainda sem contato registrado";
  const titulo = `Ponte do ERP (Syntech) — ${explica}` + (st.ultimo_contato ? `\nÚltima sincronização: ${new Date(st.ultimo_contato).toLocaleString("pt-BR")}` : "") + (st.versao ? `\nVersão da ponte: v${st.versao}` : "");
  if (footer) {
    return (
      <span className="st-conn" title={titulo}>
        <span className="st-dot" style={{ background: cor }} />
        Ponte do ERP <span className="st-conn-q">{quando}</span>
      </span>
    );
  }
  return (
    <span
      title={titulo}
      style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "3px 9px", borderRadius: 999, fontSize: 12, fontWeight: 700, whiteSpace: "nowrap", color: cor, background: cor + "1f", border: `1px solid ${cor}55`, cursor: "default" }}
    >
      <span style={{ width: 8, height: 8, borderRadius: "50%", background: cor, display: "inline-block", flex: "0 0 auto" }} />
      Ponte <span style={{ fontWeight: 500, opacity: 0.85 }}>{quando}</span>
    </span>
  );
}

// Menu "Painel TV" no topo: um botão que abre a lista de telas de TV.
function TvMenu({ tvs }: { tvs: typeof TVS }) {
  const [aberto, setAberto] = useState(false);
  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (!(e.target as HTMLElement).closest?.(".tvmenu")) setAberto(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);
  if (!tvs.length) return null;
  return (
    <div className="hdr-m tvmenu">
      <button className={"hdr-ctrl" + (aberto ? " on" : "")} onClick={() => setAberto((v) => !v)} title="Painéis de TV"><HIc n="tv" /></button>
      {aberto && (
        <div className="hdr-dd hdr-dd-r">
          <div className="hdr-dd-grp">Painéis de TV</div>
          {tvs.map((t) => (
            <a key={t.to} className="hdr-dd-i" href={t.to} target="_blank" rel="noopener noreferrer" onClick={() => setAberto(false)}>
              <span className="hdr-dd-ic"><Icon emoji={t.icon} /></span>
              <span>{t.label}</span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

// Menu FERRAMENTAS (engrenagem): Desfazer/Refazer, Ambiente de demonstração, Protetor de tela,
// Bloquear tela, Atualizar, Instalar app. Reúne o que antes ficava solto na barra do topo.
function FerramentasMenu({ ssMin, mudarSs, lockMin, mudarLock, onTestarLock }: { ssMin: number; mudarSs: (v: number) => void; lockMin: number; mudarLock: (v: number) => void; onTestarLock: () => void }) {
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<"" | "ss" | "lock">("");
  const [demo, setDemoOn] = useState(isDemo());
  const [, forcar] = useReducer((x) => x + 1, 0);
  useEffect(() => historico.subscribe(forcar), []);
  useEffect(() => { const f = () => setDemoOn(isDemo()); window.addEventListener("demo-change", f); return () => window.removeEventListener("demo-change", f); }, []);
  useEffect(() => {
    function od(e: MouseEvent) { if (!(e.target as HTMLElement).closest?.(".hdr-m-ferr")) { setOpen(false); setEdit(""); } }
    function ok(e: KeyboardEvent) { if (e.key === "Escape") { setOpen(false); setEdit(""); } }
    document.addEventListener("mousedown", od); document.addEventListener("keydown", ok);
    return () => { document.removeEventListener("mousedown", od); document.removeEventListener("keydown", ok); };
  }, []);
  return (
    <div className="hdr-m hdr-m-ferr">
      <button className={"hdr-ctrl" + (open ? " on" : "")} onClick={() => setOpen((o) => !o)} title="Ferramentas"><HIc n="gear" /></button>
      {open && (
        <div className="hdr-dd hdr-dd-r">
          <div className="hdr-dd-grp">Edição</div>
          <button className="hdr-dd-i" disabled={!historico.podeDesfazer()} onClick={() => historico.desfazer().catch((e) => alert((e as Error).message))}><HIc n="undo" />Desfazer<span className="hdr-dd-rt">Ctrl+Z</span></button>
          <button className="hdr-dd-i" disabled={!historico.podeRefazer()} onClick={() => historico.refazer().catch((e) => alert((e as Error).message))}><HIc n="redo" />Refazer<span className="hdr-dd-rt">Ctrl+Y</span></button>
          <div className="hdr-dd-sep" />
          <div className="hdr-dd-grp">Ambiente</div>
          <button className="hdr-dd-i" onClick={() => setDemo(!demo)}><HIc n="play" />Ambiente de demonstração<span className={"hdr-tog" + (demo ? " on" : "")}>{demo ? "ligado" : "off"}</span></button>
          <button className="hdr-dd-i" onClick={() => setEdit(edit === "ss" ? "" : "ss")}><HIc n="moon" />Protetor de tela<span className={"hdr-tog" + (ssMin > 0 ? " on" : "")}>{ssMin > 0 ? `${ssMin} min` : "off"}</span></button>
          {edit === "ss" && <div className="hdr-edit"><input type="number" min={0} max={240} value={ssMin} onChange={(e) => mudarSs(Number(e.target.value))} autoFocus /><span>min sem uso · 0 = desligado. Abre o Painel TV.</span></div>}
          <button className="hdr-dd-i" onClick={() => setEdit(edit === "lock" ? "" : "lock")}><HIc n="lock" />Bloquear tela<span className={"hdr-tog" + (lockMin > 0 ? " on" : "")}>{lockMin > 0 ? `${lockMin} min` : "off"}</span></button>
          {edit === "lock" && <div className="hdr-edit"><input type="number" min={0} max={120} value={lockMin} onChange={(e) => mudarLock(Number(e.target.value))} autoFocus /><span>min sem uso · tranca e pede a senha. <button type="button" className="hdr-link" onClick={() => { setOpen(false); onTestarLock(); }}>Testar agora</button></span></div>}
          <div className="hdr-dd-sep" />
          <div className="hdr-dd-grp">Sistema</div>
          <button className="hdr-dd-i" onClick={() => window.location.reload()}><HIc n="refresh" />Atualizar (recarregar)</button>
          <InstalarApp />
        </div>
      )}
    </div>
  );
}

// Menu do PERFIL (usuário): identificação + perfil de acesso + Alterar senha + Sair.
// Meu perfil / Preferências / Sobre o sistema / Personalizar atalhos aparecem como "em breve".
function PerfilMenu({ u, onSair, onAlterarSenha }: { u: NonNullable<ReturnType<typeof getUser>>; onSair: () => void; onAlterarSenha: () => void }) {
  const [open, setOpen] = useState(false);
  const iniciais = u.nome.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
  useEffect(() => {
    function od(e: MouseEvent) { if (!(e.target as HTMLElement).closest?.(".hdr-m-perf")) setOpen(false); }
    function ok(e: KeyboardEvent) { if (e.key === "Escape") setOpen(false); }
    document.addEventListener("mousedown", od); document.addEventListener("keydown", ok);
    return () => { document.removeEventListener("mousedown", od); document.removeEventListener("keydown", ok); };
  }, []);
  return (
    <div className="hdr-m hdr-m-perf">
      <button className={"hdr-user" + (open ? " on" : "")} onClick={() => setOpen((o) => !o)} title={`${u.nome} · ${u.usuario}`}>
        <span className="hdr-av">{iniciais || "?"}</span>
        <span className="hdr-un">{u.nome.split(/\s+/)[0]}</span>
        <HIc n="chevron" s={14} />
      </button>
      {open && (
        <div className="hdr-dd hdr-dd-r">
          <div className="hdr-uhead">
            <span className="hdr-av lg">{iniciais || "?"}</span>
            <div className="hdr-uinfo">
              <div className="hdr-unm">{u.nome}</div>
              <div className="hdr-usb">{u.usuario} · Big Tricot</div>
              <span className="hdr-pf">{u.admin ? "Administrador" : "Equipe"}</span>
            </div>
          </div>
          <div className="hdr-dd-sep" />
          <span className="hdr-dd-i disabled"><HIc n="user" />Meu perfil<span className="hdr-soon">em breve</span></span>
          <button className="hdr-dd-i" onClick={() => { setOpen(false); onAlterarSenha(); }}><HIc n="key" />Alterar senha</button>
          <span className="hdr-dd-i disabled"><HIc n="sliders" />Preferências<span className="hdr-soon">em breve</span></span>
          <span className="hdr-dd-i disabled"><HIc n="grid" />Personalizar meus atalhos<span className="hdr-soon">em breve</span></span>
          <div className="hdr-dd-sep" />
          <span className="hdr-dd-i disabled"><HIc n="info" />Sobre o sistema<span className="hdr-soon">em breve</span></span>
          <div className="hdr-dd-sep" />
          <button className="hdr-dd-i danger" onClick={onSair}><HIc n="logout" />Sair</button>
        </div>
      )}
    </div>
  );
}

// Modal "Alterar senha" (self-service): senha atual + nova (mín. 8) → POST /api/usuarios/trocar-senha.
function AlterarSenhaModal({ onClose }: { onClose: () => void }) {
  const [atual, setAtual] = useState("");
  const [nova, setNova] = useState("");
  const [conf, setConf] = useState("");
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setErro("");
    if (nova.length < 8) { setErro("A nova senha precisa ter pelo menos 8 caracteres."); return; }
    if (nova !== conf) { setErro("A confirmação não bate com a nova senha."); return; }
    setBusy(true);
    try {
      const r = await fetch("/api/usuarios/trocar-senha", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ senha_atual: atual, nova }) });
      const j = await r.json().catch(() => ({} as { ok?: boolean; erro?: string }));
      if (r.ok && j.ok) setOk(true); else setErro(j.erro || "Não consegui trocar a senha. Tente de novo.");
    } catch { setErro("Sem conexão. Tente de novo."); } finally { setBusy(false); }
  }
  return (
    <div className="hdr-modal-bg" onClick={onClose}>
      <form className="hdr-modal" onClick={(e) => e.stopPropagation()} onSubmit={salvar}>
        <div className="hdr-modal-h"><HIc n="key" s={18} /><b>Alterar senha</b><button type="button" className="hdr-modal-x" onClick={onClose} aria-label="Fechar">✕</button></div>
        {ok ? (
          <div className="hdr-modal-b">
            <div className="hdr-ok">Senha alterada com sucesso. ✅</div>
            <button type="button" className="hdr-btn pri" onClick={onClose}>Fechar</button>
          </div>
        ) : (
          <div className="hdr-modal-b">
            <label>Senha atual</label>
            <input type="password" value={atual} onChange={(e) => { setAtual(e.target.value); setErro(""); }} autoFocus autoComplete="current-password" />
            <label>Nova senha <span className="hdr-hint">(mín. 8 caracteres)</span></label>
            <input type="password" value={nova} onChange={(e) => { setNova(e.target.value); setErro(""); }} autoComplete="new-password" />
            <label>Repita a nova senha</label>
            <input type="password" value={conf} onChange={(e) => { setConf(e.target.value); setErro(""); }} autoComplete="new-password" />
            {erro && <div className="hdr-erro">{erro}</div>}
            <div className="hdr-modal-f">
              <button type="button" className="hdr-btn sec" onClick={onClose}>Cancelar</button>
              <button type="submit" className="hdr-btn pri" disabled={busy}>{busy ? "Salvando…" : "Salvar"}</button>
            </div>
          </div>
        )}
      </form>
    </div>
  );
}

export function Layout() {
  const u = getUser();
  const nav = useNavigate();
  // Menu SEMPRE no topo em todas as telas (barra lateral do CRM desativada a pedido).
  const ehCRM = false;
  const [sideOpen, setSideOpen] = useState(false); // barra lateral: aberta como gaveta no celular
  const [moreOpen, setMoreOpen] = useState(false);  // no celular: ações secundárias num menu "⋯"
  const [senhaOpen, setSenhaOpen] = useState(false); // modal "Alterar senha"
  const [ssMin, setSsMin] = useState(() => Number(localStorage.getItem("ssMin") || "0"));
  const [ssOpen, setSsOpen] = useState(false);
  function mudarSs(v: number) {
    const n = Math.max(0, Math.min(240, Math.floor(v) || 0));
    setSsMin(n);
    localStorage.setItem("ssMin", String(n));
  }
  // BLOQUEIO DE TELA (por computador): depois de X min SEM uso, tranca a tela e pede a
  // senha da MESMA pessoa pra continuar — NÃO desloga, a pessoa volta pro mesmo lugar.
  // Útil nos PCs de chão de fábrica. Padrão DESLIGADO (0); o gestor liga por PC no botão 🔒.
  // Vale só neste computador.
  const [lockMin, setLockMin] = useState(() => {
    const raw = localStorage.getItem("bt_lock_min");
    return raw == null ? 0 : Number(raw) || 0;
  });
  const [lockOpen, setLockOpen] = useState(false);
  const [locked, setLocked] = useState(false);
  const [lockSenha, setLockSenha] = useState("");
  const [lockErro, setLockErro] = useState("");
  const [lockBusy, setLockBusy] = useState(false);
  function mudarLock(v: number) {
    const n = Math.max(0, Math.min(120, Math.floor(v) || 0));
    setLockMin(n);
    try { localStorage.setItem("bt_lock_min", String(n)); } catch { /* ok */ }
  }
  // Modo escuro REMOVIDO: o sistema fica sempre claro. Se algum computador tinha
  // ficado escuro, isto já volta pro claro.
  useEffect(() => {
    document.body.classList.remove("dark");
    try { localStorage.setItem("tema", "claro"); } catch { /* ok */ }
  }, []);
  function sair() {
    // Encerra a sessão NO SERVIDOR (apaga o crachá do banco + o cookie) — essencial em PC
    // compartilhado. keepalive garante que a chamada completa mesmo saindo da página.
    try { fetch("/api/usuarios/logout", { method: "POST", headers: { Authorization: "Bearer " + (localStorage.getItem("token") || "") }, keepalive: true }); } catch { /* ok */ }
    setUser(null);
    nav("/login", { replace: true });
  }
  // Conta o tempo SEM uso: passou de lockMin (e não está trancada) → tranca a tela.
  // Mexer no mouse/teclado/toque/rolagem zera a contagem. Depois de destrancar, conta de novo.
  useEffect(() => {
    if (!lockMin || lockMin <= 0) return;
    let ultimo = Date.now();
    const marcar = () => { ultimo = Date.now(); };
    const eventos: (keyof WindowEventMap)[] = ["mousemove", "mousedown", "keydown", "touchstart", "scroll", "wheel"];
    eventos.forEach((e) => window.addEventListener(e, marcar, { passive: true }));
    const t = window.setInterval(() => {
      if (!locked && Date.now() - ultimo >= lockMin * 60000) setLocked(true);
    }, 5000);
    return () => { window.clearInterval(t); eventos.forEach((e) => window.removeEventListener(e, marcar)); };
  }, [lockMin, locked]);
  // Desbloquear: confere a senha da MESMA pessoa no servidor (igual o login). Certo →
  // destranca e segue de onde parou (não recarrega). Errada → avisa.
  async function desbloquear() {
    if (lockBusy) return;
    const atual = getUser();
    if (!atual) { setUser(null); nav("/login", { replace: true }); return; }
    setLockBusy(true); setLockErro("");
    try {
      const r = await api.login(atual.usuario, lockSenha);
      if (r.ok && "user" in r && r.user) {
        setUser(r.user);
        setLocked(false); setLockSenha(""); setLockErro(""); setLockBusy(false);
        return;
      }
      setLockErro("bloqueado" in r && r.bloqueado ? (r.erro || "Acesso bloqueado.") : "Senha incorreta.");
      setLockBusy(false);
    } catch {
      setLockErro("Erro ao conferir. Tente de novo.");
      setLockBusy(false);
    }
  }
  // Rodando como app instalado (PWA/standalone)? Aí não tem o F5 do navegador,
  // então mostramos um botão "Atualizar" que recarrega igual F5.
  const ehApp = typeof window !== "undefined" && (window.matchMedia?.("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true);
  if (!u) return <Navigate to="/login" replace />;
  const tvsVisiveis = TVS.filter((t) => pode(u, t.page));
  const iniciais = u.nome.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
  return (
    <div className={"app " + (ehCRM ? "sidenav-app" + (sideOpen ? " side-open" : "") : "topnav-app")}>
      {/* LINHA 1 — barra azul-marinho: marca · (atalhos: Etapa 2) · controles da direita */}
      <header className="topbar">
        <Link to="/" className="brand" title="Início">
          <img className="brand-logo" src="/logo-bigtricot.png" alt="Big Tricot Home Decor" />
        </Link>
        <span className="hdr-div" />
        <div className="hdr-center" />{/* atalhos personalizados — Etapa 2 */}
        <span className="hdr-div" />
        <div className="hdr-right">
          <SinoPush />
          <TvMenu tvs={tvsVisiveis} />
          <FerramentasMenu ssMin={ssMin} mudarSs={mudarSs} lockMin={lockMin} mudarLock={mudarLock} onTestarLock={() => setLocked(true)} />
          <PerfilMenu u={u} onSair={sair} onAlterarSenha={() => setSenhaOpen(true)} />
        </div>
      </header>
      {/* LINHA 2 — menu principal (cinza) */}
      <div className="topmenu"><TopNav u={u} /></div>

      {ehCRM && <SideNav u={u} onNav={() => setSideOpen(false)} />}
      {ehCRM && <div className="side-backdrop" onClick={() => setSideOpen(false)} />}
      <main className="content">
        <Outlet />
      </main>
      {/* RODAPÉ — barra de status: conexão à esquerda, Big Tricot · versão à direita */}
      <footer className="statusbar">
        <div className="st-left"><PonteStatus footer /></div>
        <div className="st-right">
          <span className="st-brand">Big Tricot</span>
          <span className="st-ver" title={`Versão do sistema · ${VERSION_SHA} · ${VERSION_DATA}`}>{VERSION}</span>
        </div>
      </footer>
      <AvisoNovaVersao />
      {pode(u, "pedidos") && <PcpNovoPedidoPopup />}
      <CrmPedidoPopup />
      <ChatWidget />
      <DemoMode semBotao />
      {senhaOpen && <AlterarSenhaModal onClose={() => setSenhaOpen(false)} />}
      {locked && (
        <div className="lock-screen" role="dialog" aria-modal="true">
          <form className="lock-card" onSubmit={(e) => { e.preventDefault(); desbloquear(); }}>
            <div className="lock-ico">🔒</div>
            <div className="lock-title">Tela bloqueada</div>
            <div className="lock-nome">Olá, {u.nome.split(/\s+/)[0]}!</div>
            <div className="lock-sub">Digite a sua senha para continuar.</div>
            <input
              className="lock-input"
              type="password"
              value={lockSenha}
              onChange={(e) => { setLockSenha(e.target.value); setLockErro(""); }}
              placeholder="Sua senha"
              autoFocus
              autoComplete="current-password"
            />
            {lockErro && <div className="lock-erro">{lockErro}</div>}
            <button className="lock-btn" type="submit" disabled={lockBusy}>{lockBusy ? "Conferindo…" : "Desbloquear"}</button>
            <button className="lock-sair" type="button" onClick={() => { setLocked(false); setLockSenha(""); setLockErro(""); sair(); }}>Não sou eu — trocar de pessoa</button>
          </form>
        </div>
      )}
    </div>
  );
}
