import { acesso, avisar, bloquearTela, ehTerminal, equipamentoAtivo } from "../acesso";
import { SenhaNumerica, Caixa } from "../ds/Acesso";
import { FUNCOES_REPOSICAO } from "../permissoes";
import { useAcessoAtual } from "../acesso-atual";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { CatalogoLado } from "./CatalogoLado";
import { NavLink, Outlet, Link, Navigate, useNavigate, useLocation } from "react-router-dom";
import { VERSION, VERSION_SHA, VERSION_DATA } from "../version";
// Só no computador de quem desenvolve (localhost): avisa que NÃO é o sistema de verdade.
const AMBIENTE_TESTE = typeof location !== "undefined" && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
import { historico } from "../historico";
import { getUser, setUser, pode, podeAlgum, podeFuncao, funcaoMarcada, podeConferirLoja, getToken } from "../auth";
import { api, type MaterialCategoriaDef } from "../api";
import { pushSuportado, pushAtivo, ativarPush, desativarPush } from "../push";
import { Icon } from "./Icon";
import { InstalarApp } from "./InstalarApp";
import { DemoMode } from "./DemoMode";
import { isDemo, setDemo } from "../demo";
import { PcpNovoPedidoPopup } from "./PcpNovoPedidoPopup";
import { CrmPedidoPopup } from "./CrmPedidoPopup";
import { ChatWidget } from "./ChatWidget";import { dialog } from "../ds/dialog";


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
  plus: '<path d="M5 12h14M12 5v14"/>',
  chevrons: '<path d="m7 7 5 5-5 5M13 7l5 5-5 5"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  grip: '<circle cx="9" cy="6" r="1.2"/><circle cx="15" cy="6" r="1.2"/><circle cx="9" cy="12" r="1.2"/><circle cx="15" cy="12" r="1.2"/><circle cx="9" cy="18" r="1.2"/><circle cx="15" cy="18" r="1.2"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  shield: '<path d="M12 3 5 6v5c0 4 3 7 7 9 4-2 7-5 7-9V6z"/>',
};
function HIc({ n, s = 18 }: { n: string; s?: number }) {
  return <svg className="hdr-ic" width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" dangerouslySetInnerHTML={{ __html: HICONS[n] || "" }} />;
}
// Cabeçalho de autenticação (token da sessão) — o fetch "cru" do Layout NÃO passa pelo wrapper do api.ts.
const authH = (): Record<string, string> => { const t = getToken(); return t ? { Authorization: "Bearer " + t } : {}; };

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
          // Janela ESCONDIDA (ninguém olhando, aba em segundo plano, app minimizado) também atualiza sozinha:
          // assim nenhum computador fica com tela antiga esperando alguém clicar no aviso.
          if (autoSeVoltouAba || document.hidden) forcarAtualizar(); else setNova(true);
        }
      } catch { /* offline / rede — ignora, tenta de novo depois */ }
    };
    const t = setInterval(() => checar(false), 60000);
    const onFoco = () => checar(true);
    // Voltar para a aba/janela por QUALQUER caminho (foco, aba visível, app restaurado, volta do repouso/rede).
    // Dentro do aplicativo de Windows o sistema roda num quadro interno e o evento "focus" nem sempre chega;
    // "visibilitychange" e "pageshow" cobrem esse caso.
    const onVisivel = () => { if (!document.hidden) checar(true); };
    window.addEventListener("focus", onFoco);
    window.addEventListener("pageshow", onFoco);
    window.addEventListener("online", onFoco);
    document.addEventListener("visibilitychange", onVisivel);
    checar(false);
    return () => {
      vivo = false; clearInterval(t);
      window.removeEventListener("focus", onFoco); window.removeEventListener("pageshow", onFoco); window.removeEventListener("online", onFoco);
      document.removeEventListener("visibilitychange", onVisivel);
    };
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
        else dialog.alerta(r.erro || "Não foi possível ativar os avisos.");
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
        historico.desfazer().catch((err) => dialog.alerta((err as Error).message));
      } else if ((key === "z" && e.shiftKey) || key === "y") {
        e.preventDefault();
        historico.refazer().catch((err) => dialog.alerta((err as Error).message));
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
        onClick={() => historico.desfazer().catch((e) => dialog.alerta((e as Error).message))}
      >
        ↶
      </button>
      <button
        className="ur-btn ur-ico"
        disabled={!historico.podeRefazer()}
        title={historico.podeRefazer() ? `Refazer ${historico.rotuloRefazer()} (Ctrl+Y)` : "Nada para refazer"}
        onClick={() => historico.refazer().catch((e) => dialog.alerta((e as Error).message))}
      >
        ↷
      </button>
    </div>
  );
}

// Item do menu. `page` = permissão da tela (se ausente e sem `soon`, é livre).
// `soon` = página ainda não existe → aparece só para admin, desabilitada (sem 404).
// `admin` = link REAL visível só para o dono (admin). Diferente de `soon` (que aparece desabilitado).
interface MenuItem { anyFunc?: string[]; to?: string; icon: string; label: string; page?: string; pages?: string[]; func?: string; orFunc?: string; orFuncMarcada?: string[]; orAdmin?: boolean; soon?: boolean; admin?: boolean; ext?: boolean; children?: MenuItem[]; dyn?: string; acc?: boolean; conferir?: boolean; orConferir?: boolean }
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
      { to: "/comercial", icon: "👤", label: "Representantes", pages: ["representantes", "comercial"] },
      { to: "/catalogo-interno", icon: "🛍", label: "Catálogo Interno (montar pedido)", page: "pedidos" },
      { to: "/gestao-catalogos", icon: "📚", label: "Gestão de Catálogos", admin: true },
      { to: "https://vendas.bigtricot.com.br", icon: "🪪", label: "Abrir área do representante", ext: true, pages: ["representantes", "comercial"] },
    ],
  },
  {
    id: "producao", icon: "🏭", label: "Produção", itens: [
      { to: "/estoque", icon: "⚡", label: "Separação Pronta Entrega", page: "estoque" },
      { to: "/producao", icon: "🧶", label: "Tecelagem", page: "producao" },
      { to: "/passadoria", icon: "🔥", label: "Passadoria", page: "passadoria" },
      { to: "/corte", icon: "✂️", label: "Corte", page: "corte" },
      { to: "/costura", icon: "🪡", label: "Costura", page: "costura" },
      { to: "/revisao", icon: "🔍", label: "Revisão", page: "revisao" },
      { to: "/expedicao", icon: "📮", label: "Expedição", page: "expedicao" },
      { to: "/fiscal", icon: "🧾", label: "Fiscal", page: "fiscal" },
      { to: "/transporte", icon: "🚚", label: "Transporte", page: "transporte" },
      { to: "/todos-pedidos", icon: "📋", label: "Todos os Pedidos", page: "todos-pedidos" },
    ],
  },
  {
    id: "estoque", icon: "📊", label: "Estoque", itens: [
      // Reorganização do menu (etapa 1): só muda o AGRUPAMENTO; rotas, ícones e permissões de cada item são os mesmos.
      { to: "/estoque-visao", icon: "📊", label: "Visão do Estoque", page: "pedidos" },
      { to: "/estoque-syntech", icon: "🔎", label: "Estoque do Syntech", page: "pedidos" },
      { to: "/estoque-inventario", icon: "🔢", label: "Inventário", page: "pedidos" },
      // "Preparar Entrada" virou a cola embutida DENTRO da Separação Pronta Entrega (Produção),
      // onde o estoquista dá a entrada. A rota /preparar-entrada ainda existe (acesso direto).
      // REPOSIÇÃO UNIFICADA: uma entrada só, com abas (Acompanhar · Necessidade e mínimos · Criar · Precisa produzir).
      // Cada aba respeita a permissão da tela antiga; as rotas antigas continuam existindo (só saíram do menu).
      { to: "/reposicao", icon: "📦", label: "Reposição", anyFunc: FUNCOES_REPOSICAO },
      // MATÉRIA-PRIMA (antes dentro do PCP): fios + materiais + entrada/saída.
      // MATÉRIA-PRIMA UNIFICADA: uma entrada só, com abas (Estoque de fios · Entrada/Saída · Materiais e compras).
      // Cada aba respeita a permissão da tela antiga; as rotas antigas continuam existindo (só saíram deste menu).
      { to: "/materia-prima", icon: "🧱", label: "Matéria-prima", pages: ["estoque", "cadastros"] },
      // RESERVAS DE ESTOQUE: consulta (só leitura) de quem segura cada peça — só Master.
      { to: "/reservas-estoque", icon: "🔒", label: "Reservas de estoque", admin: true },
    ],
  },
  {
    // PRODUTOS — Central de Produtos (uma linha por modelo) + os cadastros ATUAIS, que continuam no menu
    // até a Central estar completa e validada (só então cada um sai do menu).
    id: "produtos", icon: "📦", label: "Produtos", itens: [
      { to: "/central-produtos", icon: "📦", label: "Central de Produtos", pages: ["cadastros", "produtos"] },
      { to: "/ficha-tecnica", icon: "🧵", label: "Ficha Técnica", pages: ["cadastros", "produtos"] },
      { to: "/fio-lotes", icon: "🧶", label: "Lotes de fio", pages: ["cadastros", "produtos", "estoque"] },
      {
        icon: "🗂️", label: "Cadastros atuais", children: [
          { to: "/cadastros?aba=produtos", icon: "📦", label: "Cadastro de Produtos", page: "cadastros" },
          { to: "/cadastros?aba=tamanhos", icon: "📏", label: "Cadastro de Tamanhos", page: "cadastros" },
          { to: "/produtos?aba=ficha", icon: "🧵", label: "Ficha Técnica (antiga)", page: "produtos" },
          { to: "/ficha-programa", icon: "📐", label: "Ficha Técnica de Programa", page: "producao" },
          { to: "/produtos?aba=historico", icon: "🕑", label: "Histórico", page: "produtos" },
        ],
      },
    ],
  },
  {
    id: "pcp", icon: "📋", label: "PCP", itens: [
      // PEDIDOS direto na lista do PCP (pedido do André; sem a tela de abas), na ordem do fluxo. Mesmas telas e permissões.
      { to: "/pedidos-erp", icon: "📋", label: "Central de Pedidos e Produção", page: "pedidos", orConferir: true },
      // "Criar pedido" saiu do menu (André: não vamos mais usar). A rota continua existindo; nada foi apagado.
      { to: "/pcp", icon: "📦", label: "Aprovação Tecelagem", page: "pedidos" },
      { to: "/romaneios", icon: "📋", label: "Romaneios", page: "romaneios" },
      { to: "/impressao-etiquetas", icon: "🏷️", label: "Impressão de etiquetas", page: "expedicao", orFuncMarcada: ["pedido.etiquetas", "expedicao.etiquetas"] },
      { to: "/etiquetas-cliente", icon: "🏷️", label: "Etiquetas por cliente", page: "expedicao", orFuncMarcada: ["pedido.etiquetas", "expedicao.etiquetas"] },
      { to: "/ordens-compra", icon: "📝", label: "Ordens de compra", func: "compras.ordem" },
      // CADASTROS que continuam no PCP: materiais e fornecedores.
      {
        icon: "🗂️", label: "Cadastros", page: "cadastros", children: [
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
        { to: "/simulador-loja-tela", icon: "📱", label: "Simulador celular e tablet", admin: true },
        { to: "/dashboard", icon: "📺", label: "Painel Geral", admin: true },
        { to: "/relatorio-vendas", icon: "🏆", label: "Vendas (o que vende mais)", admin: true },
      ] },
      { icon: "🎛️", label: "Controle", acc: true, children: [
        { to: "/reservas-protegidas", icon: "🔒", label: "Reservas protegidas", admin: true },
        { to: "/controle-tecelagem", icon: "📈", label: "Controle da Tecelagem", admin: true },
        { to: "/avisos-corte", icon: "📱", label: "Aviso do Corte (WhatsApp)", admin: true },
      ] },
      { icon: "📈", label: "Relatórios", acc: true, children: [
        { to: "/relatorio-producao", icon: "🏭", label: "Relatório de Produção", admin: true },
        { to: "/relatorio-estoque", icon: "📦", label: "Relatório de Estoque", admin: true },
        { to: "/estoque-visao", icon: "💰", label: "Valor do Estoque", admin: true },
      ] },
      { icon: "🧵", label: "Técnico", acc: true, children: [
        { to: "/auditoria-catalogo", icon: "🔎", label: "Auditoria do catálogo (Syntech)", admin: true },
        { to: "/diag-syntech", icon: "🔧", label: "Diagnóstico do Syntech (estoque)", admin: true },
      ] },
      { icon: "🔐", label: "Acessos", acc: true, children: [
        { to: "/acessos", icon: "🔐", label: "Usuários e acessos", admin: true },
        { to: "/equipamentos", icon: "🖥️", label: "Equipamentos e sessões", admin: true },
        { to: "/ia-acessos", icon: "🤖", label: "Usuário IA", admin: true },
        { to: "/acessos-loja", icon: "🔑", label: "Acessos das lojas", admin: true },
      ] },
    ],
  },
  {
    id: "config", icon: "⚙️", label: "Configurações", itens: [
      { to: "/config-pausas", icon: "⏸️", label: "Motivos de pausa", admin: true },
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
  if (it.anyFunc) return it.anyFunc.some((k) => podeFuncao(u, k)); // vê se tiver QUALQUER função da lista
  if (it.admin) return !!u?.admin;          // só o dono vê (menu Gestão)
  if (it.conferir) return podeConferirLoja(u); // administrador ou função marcada no Acessos
  if (it.orConferir) return pode(u, it.page || "") || podeConferirLoja(u); // vê quem tem a tela OU confere pedidos do catálogo
  if (it.orAdmin && u?.admin) return true;
  if (it.page && it.orFuncMarcada) return pode(u, it.page) || it.orFuncMarcada.some((k) => funcaoMarcada(u, k)); // a tela OU a função marcada
  if (it.page && it.orFunc) return pode(u, it.page) || podeFuncao(u, it.orFunc); // vê se tem a tela OU a função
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
function TopNav({ u, onCtx }: { u: NonNullable<ReturnType<typeof getUser>>; onCtx?: (e: React.MouseEvent, a: { key: string; label: string; icon: string; to: string; ext?: boolean; modulo: string }) => void }) {
  const loc = useLocation();
  const ctxDe = (it: MenuItem): React.MouseEventHandler | undefined => (onCtx && it.to ? (e) => onCtx(e, { key: it.to!, label: it.label, icon: it.icon, to: it.to!, ext: it.ext, modulo: "" }) : undefined);
  const [aberto, setAberto] = useState<string | null>(null);
  const [subs, setSubs] = useState<Set<string>>(() => new Set()); // submenus abertos (por clique, não hover)
  const [mobileOpen, setMobileOpen] = useState(false);
  // Cadastros novos da loja esperando aprovação (contador vermelho no menu; só quem pode aprovar recebe número).
  const [nCadLoja, setNCadLoja] = useState(0);
  useEffect(() => {
    const ler = () => { api.cadastrosLojaContagem().then((r) => setNCadLoja(Number(r?.n) || 0)).catch(() => {}); };
    ler(); const t = setInterval(ler, 60000); return () => clearInterval(t);
  }, []);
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
      // Submenus (qualquer nível): cada FILHO só aparece para quem tem a permissão DELE; o submenu some se ficar vazio
      // e, se o próprio submenu tem regra (page/func/admin), ela também vale. Nunca amplia o acesso de ninguém.
      const visivelArvore = (it: MenuItem): MenuItem | null => {
        if (it.children && it.children.length) {
          const ch = it.children.map(visivelArvore).filter((x): x is MenuItem => !!x);
          if (!ch.length) return null;
          if ((it.page || it.pages || it.func || it.admin || it.conferir) && !itemVisivel(u, it)) return null;
          return { ...it, children: ch };
        }
        return itemVisivel(u, it) ? it : null;
      };
      itens = itens.map(visivelArvore).filter((x): x is MenuItem => !!x);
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
        {it.to === "/cadastros-loja" && nCadLoja > 0 && <span className="tn-badge" title="Cadastros esperando aprovação">{nCadLoja}</span>}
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
        onContextMenu={ctxDe(it)}
        onClick={(e) => { e.preventDefault(); window.open(it.to!, "_blank", "noopener,noreferrer"); setAberto(null); }}>{inner}</a>;
    }
    return desativado ? (
      <span className="topnav-dd-i disabled" key={ctx + it.label} title={it.label + (it.soon ? " — em breve" : "")}>{inner}</span>
    ) : (
      <NavLink to={it.to!} key={ctx + it.label} className={ddClasse(ativo)} title={it.label} onContextMenu={ctxDe(it)}>{inner}</NavLink>
    );
  };

  return (
    <nav className={"topnav" + (mobileOpen ? " open" : "")}>
      <button className="topnav-burger" onClick={() => setMobileOpen(true)} title="Menu" aria-label="Abrir menu"><span className="tn-burger-ic"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg></span><span className="tn-burger-lbl">Menu</span></button>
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
              {g.id === "comercial" && nCadLoja > 0 && <span className="tn-badge" title="Cadastros da loja esperando aprovação">{nCadLoja}</span>}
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
  const [edit, setEdit] = useState<"" | "ss" | "lock" | "inat">("");
  const ehAdmin = !!getUser()?.admin;
  const [manter, setManter] = useState<boolean>(() => { try { return localStorage.getItem("bt_manter_conectado") === "1"; } catch { return false; } });
  const [inatMin, setInatMin] = useState<number | null>(null); // sair por inatividade (todos os usuários; só o administrador muda)
  useEffect(() => { if (open && ehAdmin) api.sessaoInativaMin().then((r) => setInatMin(r.min)).catch(() => {}); }, [open, ehAdmin]);
  function mudarInat(v: number) { const n = Math.max(0, Math.min(240, Math.floor(v) || 0)); setInatMin(n); api.sessaoInativaSalvar(n).catch((e) => dialog.erro("Não consegui salvar", (e as Error).message)); }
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
          <button className="hdr-dd-i" disabled={!historico.podeDesfazer()} onClick={() => historico.desfazer().catch((e) => dialog.alerta((e as Error).message))}><HIc n="undo" />Desfazer<span className="hdr-dd-rt">Ctrl+Z</span></button>
          <button className="hdr-dd-i" disabled={!historico.podeRefazer()} onClick={() => historico.refazer().catch((e) => dialog.alerta((e as Error).message))}><HIc n="redo" />Refazer<span className="hdr-dd-rt">Ctrl+Y</span></button>
          <div className="hdr-dd-sep" />
          <div className="hdr-dd-grp">Ambiente</div>
          <button className="hdr-dd-i" onClick={() => setDemo(!demo)}><HIc n="play" />Ambiente de demonstração<span className={"hdr-tog" + (demo ? " on" : "")}>{demo ? "ligado" : "off"}</span></button>
          <button className="hdr-dd-i" onClick={() => setEdit(edit === "ss" ? "" : "ss")}><HIc n="moon" />Protetor de tela<span className={"hdr-tog" + (ssMin > 0 ? " on" : "")}>{ssMin > 0 ? `${ssMin} min` : "off"}</span></button>
          {edit === "ss" && <div className="hdr-edit"><input type="number" min={0} max={240} value={ssMin} onChange={(e) => mudarSs(Number(e.target.value))} autoFocus /><span>min sem uso · 0 = desligado. Abre o Painel TV.</span></div>}
          <button className="hdr-dd-i" onClick={() => setEdit(edit === "lock" ? "" : "lock")}><HIc n="lock" />Bloquear tela<span className={"hdr-tog" + (lockMin > 0 ? " on" : "")}>{lockMin > 0 ? `${lockMin} min` : "off"}</span></button>
          {edit === "lock" && <div className="hdr-edit"><input type="number" min={0} max={120} value={lockMin} onChange={(e) => mudarLock(Number(e.target.value))} autoFocus /><span>min sem uso · tranca e pede a senha. <button type="button" className="hdr-link" onClick={() => { setOpen(false); onTestarLock(); }}>Testar agora</button></span></div>}
          {ehAdmin && <button className="hdr-dd-i" onClick={() => setEdit(edit === "inat" ? "" : "inat")}><HIc n="lock" />Sair por inatividade<span className={"hdr-tog" + ((inatMin ?? 3) > 0 ? " on" : "")}>{inatMin === null ? "…" : inatMin > 0 ? `${inatMin} min` : "off"}</span></button>}
          {ehAdmin && edit === "inat" && inatMin !== null && <div className="hdr-edit"><input type="number" min={0} max={240} value={inatMin} onChange={(e) => mudarInat(Number(e.target.value))} autoFocus /><span>min sem uso · vale para TODOS os usuários · 0 = desligado.</span></div>}
          {ehAdmin && <button className="hdr-dd-i" onClick={() => { const v = !manter; setManter(v); try { if (v) localStorage.setItem("bt_manter_conectado", "1"); else localStorage.removeItem("bt_manter_conectado"); } catch { /* ok */ } }}><HIc n="lock" />Manter este computador conectado<span className={"hdr-tog" + (manter ? " on" : "")}>{manter ? "ligado" : "off"}</span></button>}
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
function PerfilMenu({ u, onSair, onAlterarSenha, onPersonalizar, onBloquear, onSenhaNumerica }: { u: NonNullable<ReturnType<typeof getUser>>; onSair: () => void; onAlterarSenha: () => void; onPersonalizar: () => void; onBloquear: () => void; onSenhaNumerica: () => void }) {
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
              <span className="hdr-pf">{u.admin ? "Master" : "Equipe"}</span>
            </div>
          </div>
          <div className="hdr-dd-sep" />
          <span className="hdr-dd-i disabled"><HIc n="user" />Meu perfil<span className="hdr-soon">em breve</span></span>
          <button className="hdr-dd-i" onClick={() => { setOpen(false); onAlterarSenha(); }}><HIc n="key" />Alterar senha</button>
          {!u.admin && <button className="hdr-dd-i" onClick={() => { setOpen(false); onSenhaNumerica(); }}><HIc n="key" />Senha numérica</button>}
          <span className="hdr-dd-i disabled"><HIc n="sliders" />Preferências<span className="hdr-soon">em breve</span></span>
          <button className="hdr-dd-i" onClick={() => { setOpen(false); onPersonalizar(); }}><HIc n="grid" />Personalizar meus atalhos</button>
          <div className="hdr-dd-sep" />
          <span className="hdr-dd-i disabled"><HIc n="info" />Sobre o sistema<span className="hdr-soon">em breve</span></span>
          <div className="hdr-dd-sep" />
          <button className="hdr-dd-i" onClick={() => { setOpen(false); acesso.trocar = true; avisar(); }}><HIc n="user" />Trocar usuário</button>
          <button className="hdr-dd-i" onClick={() => { setOpen(false); onBloquear(); }}><HIc n="lock" />Bloquear tela</button>
          <button className="hdr-dd-i danger" onClick={onSair}><HIc n="logout" />Sair do sistema</button>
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
      const r = await fetch("/api/usuarios/trocar-senha", { method: "POST", headers: { "Content-Type": "application/json", ...authH() }, body: JSON.stringify({ senha_atual: atual, nova }) });
      const j = await r.json().catch(() => ({} as { ok?: boolean; erro?: string }));
      if (r.ok && j.ok) setOk(true); else setErro(j.erro || "Não consegui trocar a senha. Tente de novo.");
    } catch { setErro("Sem conexão. Tente de novo."); } finally { setBusy(false); }
  }
  return (
    <Caixa titulo="Alterar senha" texto={ok ? "Senha alterada com sucesso." : "A nova senha precisa ter pelo menos 8 caracteres."} onEnviar={(e) => { if (ok) { e.preventDefault(); onClose(); } else salvar(e); }}>
      {!ok && (
        <div className="ds-pw-b ds-acesso-campos">
          <div className="ds-field"><label>Senha atual</label><input type="password" value={atual} onChange={(e) => { setAtual(e.target.value); setErro(""); }} autoFocus autoComplete="current-password" /></div>
          <div className="ds-field"><label>Nova senha</label><input type="password" value={nova} onChange={(e) => { setNova(e.target.value); setErro(""); }} autoComplete="new-password" /></div>
          <div className="ds-field"><label>Repita a nova senha</label><input type="password" value={conf} onChange={(e) => { setConf(e.target.value); setErro(""); }} autoComplete="new-password" /></div>
          {erro && <div className="ds-pw-erro">{erro}</div>}
        </div>
      )}
      <div className="ds-df">
        {!ok && <button type="button" className="ds-btn ds-sec" onClick={onClose}>Cancelar</button>}
        <button type="submit" className="ds-btn ds-pri" disabled={busy}>{ok ? "Fechar" : busy ? "Salvando…" : "Salvar"}</button>
      </div>
    </Caixa>
  );
}

// ═══ ATALHOS personalizados (Etapa 2) ════════════════════════════════════════
// Telas SUBSTITUÍDAS: o atalho antigo passa a abrir a função equivalente na nova estrutura (nada é apagado do banco; a lista
// é corrigida ao carregar e regravada na próxima vez que o usuário salvar os atalhos).
const ATALHO_SUBSTITUIDO: Record<string, string> = { "/config-loja": "/gestao-catalogos", "/imagens-loja": "/gestao-catalogos", "/estoque-reposicao": "/reposicao", "/central-pedidos": "/pedidos-erp", "/loja-pedidos": "/pedidos-erp", "/fio-por-cor": "/materia-prima", "/estoque-materiais": "/materia-prima", "/criar-reposicao": "/reposicao", "/precisa-produzir": "/reposicao" };
const aliasAtalhos = (l: string[]): string[] => { const out: string[] = []; for (const k of l) { const n = ATALHO_SUBSTITUIDO[k] || k; if (!out.includes(n)) out.push(n); } return out; };
interface AtalhoDef { key: string; label: string; icon: string; to: string; ext?: boolean; modulo: string }
// Catálogo do que pode virar atalho: achatado dos GRUPOS, SÓ o que o usuário pode acessar.
function catalogoAtalhos(u: NonNullable<ReturnType<typeof getUser>>): AtalhoDef[] {
  const out: AtalhoDef[] = []; const seen = new Set<string>();
  const push = (g: MenuGrupo, it: MenuItem) => {
    if (it.children && it.children.length) { for (const ch of it.children) push(g, ch); return; }
    if (it.soon || !it.to || it.dyn) return;
    if (!itemVisivel(u, it)) return;
    if (seen.has(it.to)) return; seen.add(it.to);
    out.push({ key: it.to, label: it.label, icon: it.icon, to: it.to, ext: it.ext, modulo: g.label });
  };
  for (const g of GRUPOS) for (const it of g.itens) push(g, it);
  return out;
}
// Rótulo CURTO do atalho (nome embaixo do ícone). Mapa curado p/ os nomes compridos; senão, 1ª palavra.
const ATALHO_CURTO: Record<string, string> = {
  "Criar pedido": "Criar", "Pedidos Syntech": "Syntech", "Separação Pronta Entrega": "Separação",
  "Ordens de compra": "Compras", "Reposição (novo)": "Reposição", "Criar reposição": "Criar rep.",
  "Visão do Estoque": "Estoque", "Impressão de etiquetas": "Etiquetas", "Cadastros da Loja": "Cadastros",
  "Estoque & Reposição": "Est.+Rep.", "Estoque do Syntech": "Est. ERP", "Precisa Produzir": "Produzir",
  "Ficha Técnica": "Ficha", "Separação Pronta Entrega ": "Separação",
  "CRM (Funil + WhatsApp)": "CRM", "Catálogo de produtos": "Catálogo", "Painel do Gestor": "Painel",
  "Abrir área do representante": "Rep.", "Lojas Parceiras": "Parceiras",
  "Treinar a Big (IA)": "Treinar", "Setores do Atendimento": "Setores", "Vendas (Dashboard)": "Vendas",
  "Da Loja B2B": "Pedidos", "Pedidos Catálogo": "Pedidos", "Conferência Syntech": "Syntech", "Central de Pedidos e Produção": "Central", "Todos os Pedidos": "Pedidos",
};
const rotuloCurto = (s: string) => { const t = (s || "").trim(); const m = ATALHO_CURTO[t]; if (m) return m; if (t.length <= 11) return t; const p = t.split(/\s+/); return (p[0].length >= 4 ? p[0] : p.slice(0, 2).join(" ")).slice(0, 12); };

// IR E VOLTAR do CRM: o sistema lembra a última tela de fora do CRM e a última tela do CRM. Clicar no atalho do CRM
// leva à última tela do CRM; clicar de novo (já dentro do CRM) volta EXATAMENTE para a tela em que a pessoa estava.
const ROTAS_CRM = ["/atendimento", "/navegador-crm", "/painel-atendimento", "/treinar-bia"];
const ehRotaCrm = (p: string) => ROTAS_CRM.some((r) => p === r || p.startsWith(r + "/"));
const guardaUlt = (k: string, v: string) => { try { sessionStorage.setItem(k, v); } catch { /* ok */ } };
const lerUlt = (k: string) => { try { return sessionStorage.getItem(k) || ""; } catch { return ""; } };
// Um atalho (na barra ou no menu de excedentes).
function AtalhoChip({ a, ativo, naLista, onCtx }: { a: AtalhoDef; ativo: boolean; naLista?: boolean; onCtx?: (e: React.MouseEvent, a: AtalhoDef) => void }) {
  const ctx = onCtx ? (e: React.MouseEvent) => { e.preventDefault(); onCtx(e, a); } : undefined;
  const locChip = useLocation();
  const navChip = useNavigate();
  const inner = <><span className="sc-ic"><Icon emoji={a.icon} /></span><span className="sc-lb">{naLista ? a.label : rotuloCurto(a.label)}</span></>;
  const cls = naLista ? "hdr-dd-i" : ("sc" + (ativo ? " on" : ""));
  if (a.ext) return <a className={cls} href={a.to} target="_blank" rel="noopener noreferrer" title={a.label} onContextMenu={ctx} onClick={(e) => { e.preventDefault(); window.open(a.to, "_blank", "noopener,noreferrer"); }}>{inner}</a>;
  if (ehRotaCrm(a.to)) {
    const dentro = ehRotaCrm(locChip.pathname);
    const alvo = dentro ? (lerUlt("bt_ult_fora") || "/") : (lerUlt("bt_ult_crm") || a.to);
    return <a className={cls} href={alvo} title={dentro ? a.label + " — clique de novo para voltar à tela em que você estava" : a.label + " — abre na última tela do CRM; clique de novo para voltar"} onContextMenu={ctx}
      onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); navChip(alvo); }}>{inner}</a>;
  }
  return <NavLink className={cls} to={a.to} title={a.label} onContextMenu={ctx}>{inner}</NavLink>;
}

// Barra de atalhos no centro: mostra o que cabe; o resto vai pro menu de excedentes (»).
function ShortcutBar({ u, atalhos, oculto, onAbrir, onCtx }: { u: NonNullable<ReturnType<typeof getUser>>; atalhos: string[]; oculto: boolean; onAbrir: () => void; onCtx: (e: React.MouseEvent, a: AtalhoDef) => void }) {
  const loc = useLocation();
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  const [moreOpen, setMoreOpen] = useState(false);
  const cat = useMemo(() => new Map(catalogoAtalhos(u).map((a) => [a.key, a])), [u]);
  const itens = useMemo(() => atalhos.map((k) => cat.get(k)).filter(Boolean) as AtalhoDef[], [atalhos, cat]);
  useEffect(() => { const el = ref.current; if (!el) return; const ro = new ResizeObserver((ents) => { for (const en of ents) setW(en.contentRect.width); }); ro.observe(el); return () => ro.disconnect(); }, []);
  useEffect(() => { function od(e: MouseEvent) { if (!(e.target as HTMLElement).closest?.(".sc-morew")) setMoreOpen(false); } document.addEventListener("mousedown", od); return () => document.removeEventListener("mousedown", od); }, []);
  useEffect(() => { setMoreOpen(false); }, [loc.pathname, loc.search]);
  if (oculto) return <div className="hdr-center" />;
  const SCW = 66, ADD = 40, MORE = 38;
  let maxVis = itens.length;
  if (w > 0 && itens.length) {
    const cabe = Math.floor((w - ADD) / SCW);
    maxVis = cabe >= itens.length ? itens.length : Math.max(0, Math.floor((w - ADD - MORE) / SCW));
  }
  const vis = itens.slice(0, maxVis); const over = itens.slice(maxVis);
  const ehAtivo = (a: AtalhoDef) => itemAtivo(a.to, loc) > 0;
  return (
    <div className="hdr-center" ref={ref}>
      <div className="shorts">
        {vis.map((a) => <AtalhoChip key={a.key} a={a} ativo={ehAtivo(a)} onCtx={onCtx} />)}
        {over.length > 0 && (
          <div className="sc-morew">
            <button className={"sc-more" + (moreOpen ? " on" : "")} title={`Mais ${over.length} atalho(s)`} onClick={() => setMoreOpen((o) => !o)}><HIc n="chevrons" s={18} /></button>
            {moreOpen && <div className="hdr-dd hdr-dd-r sc-more-dd"><div className="hdr-dd-grp">Mais atalhos</div>{over.map((a) => <AtalhoChip key={a.key} a={a} ativo={ehAtivo(a)} naLista onCtx={onCtx} />)}</div>}
          </div>
        )}
        <button className="sc-add" title="Adicionar / personalizar atalhos" onClick={onAbrir}><HIc n="plus" s={18} /></button>
      </div>
    </div>
  );
}

// Menu de contexto (botão direito) num item do menu ou num atalho: adicionar/remover dos meus atalhos.
function CtxAtalho({ ctx, tem, onToggle, onFechar }: { ctx: { x: number; y: number; a: AtalhoDef }; tem: boolean; onToggle: (a: AtalhoDef) => void; onFechar: () => void }) {
  useEffect(() => { const f = () => onFechar(); document.addEventListener("mousedown", f); document.addEventListener("scroll", f, true); const k = (e: KeyboardEvent) => { if (e.key === "Escape") onFechar(); }; document.addEventListener("keydown", k); return () => { document.removeEventListener("mousedown", f); document.removeEventListener("scroll", f, true); document.removeEventListener("keydown", k); }; }, [onFechar]);
  const x = Math.min(ctx.x, window.innerWidth - 240), y = Math.min(ctx.y, window.innerHeight - 70);
  return (
    <div className="hdr-dd ctx-atalho" style={{ position: "fixed", top: y, left: x, zIndex: 1200, minWidth: 220 }} onMouseDown={(e) => e.stopPropagation()}>
      <button className="hdr-dd-i" onClick={() => { onToggle(ctx.a); onFechar(); }}>
        <HIc n={tem ? "x" : "plus"} />{tem ? "Remover dos meus atalhos" : "Adicionar aos meus atalhos"}
      </button>
    </div>
  );
}

// Janela de personalização dos atalhos (buscar · por módulo · prévia · reordenar · salvar).
// Admin pode alternar para "Padrão do setor" (configura a barra inicial de um setor).
function JanelaAtalhos({ u, atalhosAtuais, setores, onSalvar, onRestaurar, onFechar }: { u: NonNullable<ReturnType<typeof getUser>>; atalhosAtuais: string[]; setores: { id: string; nome: string }[]; onSalvar: (lista: string[], oculto: boolean) => void; onRestaurar: () => void; onFechar: () => void }) {
  const cat = useMemo(() => catalogoAtalhos(u), [u]);
  const catMap = useMemo(() => new Map(cat.map((a) => [a.key, a])), [cat]);
  const porModulo = useMemo(() => { const m = new Map<string, AtalhoDef[]>(); for (const a of cat) { const l = m.get(a.modulo) || []; l.push(a); m.set(a.modulo, l); } return [...m.entries()]; }, [cat]);
  const [modo, setModo] = useState<"meus" | "setor">("meus");
  const [setorSel, setSetorSel] = useState<string>(setores[0]?.id || "");
  const [lista, setLista] = useState<string[]>(atalhosAtuais);
  const [oculto, setOculto] = useState(false);
  const [busca, setBusca] = useState("");
  const [dragIx, setDragIx] = useState<number | null>(null);
  // ao entrar no modo setor, carrega o padrão daquele setor
  useEffect(() => {
    if (modo !== "setor" || !setorSel) return;
    let vivo = true;
    fetch(`/api/usuarios/atalhos-setor/${encodeURIComponent(setorSel)}`, { headers: authH() }).then((r) => r.json()).then((j) => { if (vivo && j && Array.isArray(j.atalhos)) setLista(j.atalhos.filter((k: string) => catMap.has(k))); }).catch(() => {});
    return () => { vivo = false; };
  }, [modo, setorSel, catMap]);
  const nq = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const filtro = nq(busca.trim());
  const temKey = (k: string) => lista.includes(k);
  const toggleKey = (k: string) => setLista((l) => l.includes(k) ? l.filter((x) => x !== k) : [...l, k]);
  const removeIx = (i: number) => setLista((l) => l.filter((_, ix) => ix !== i));
  const mover = (i: number, d: number) => setLista((l) => { const j = i + d; if (j < 0 || j >= l.length) return l; const n = l.slice(); const t = n[i]; n[i] = n[j]; n[j] = t; return n; });
  const onDrop = (i: number) => setLista((l) => { if (dragIx === null || dragIx === i) return l; const n = l.slice(); const [x] = n.splice(dragIx, 1); n.splice(i, 0, x); return n; });
  function salvar() {
    if (modo === "setor") {
      fetch("/api/usuarios/atalhos-setor", { method: "POST", headers: { "Content-Type": "application/json", ...authH() }, body: JSON.stringify({ setor: setorSel, atalhos: lista }) }).then(() => onFechar()).catch(() => dialog.alerta("Não consegui salvar o padrão do setor."));
    } else { onSalvar(lista, oculto); onFechar(); }
  }
  const listaDefs = lista.map((k) => catMap.get(k)).filter(Boolean) as AtalhoDef[];
  return (
    <div className="hdr-modal-bg" onClick={onFechar}>
      <div className="atalho-win" onClick={(e) => e.stopPropagation()}>
        <div className="hdr-modal-h"><HIc n="grid" s={18} /><b>{modo === "setor" ? "Atalhos padrão por setor" : "Personalizar meus atalhos"}</b>
          {u.admin && <div className="atalho-modo"><button className={modo === "meus" ? "on" : ""} onClick={() => { setModo("meus"); setLista(atalhosAtuais); }}>Meus atalhos</button><button className={modo === "setor" ? "on" : ""} onClick={() => setModo("setor")}>Padrão do setor</button></div>}
          <button type="button" className="hdr-modal-x" onClick={onFechar} aria-label="Fechar"><HIc n="x" s={15} /></button>
        </div>
        {modo === "setor" && (
          <div className="atalho-setorbar">
            <span>Setor:</span>
            <select value={setorSel} onChange={(e) => setSetorSel(e.target.value)}>{setores.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}</select>
            <span className="atalho-hint">Não sobrescreve quem já personalizou a própria barra.</span>
          </div>
        )}
        <div className="atalho-body">
          <div className="atalho-col-l">
            <div className="atalho-srch"><HIc n="search" s={15} /><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar funcionalidade…" /></div>
            <div className="atalho-mods">
              {porModulo.map(([mod, arr]) => {
                const vis = arr.filter((a) => !filtro || nq(a.label).includes(filtro) || nq(mod).includes(filtro));
                if (!vis.length) return null;
                return <div key={mod}><div className="atalho-grp">{mod}</div>{vis.map((a) => (
                  <button key={a.key} className="atalho-chk" onClick={() => toggleKey(a.key)}>
                    <span className={"atalho-box" + (temKey(a.key) ? " ck" : "")}>{temKey(a.key) && <HIc n="check" s={11} />}</span>
                    <span className="sc-ic"><Icon emoji={a.icon} /></span><span className="atalho-chk-l">{a.label}</span>
                  </button>
                ))}</div>;
              })}
            </div>
          </div>
          <div className="atalho-col-r">
            <div className="atalho-lbl">Prévia da barra</div>
            <div className="atalho-prev">{listaDefs.length ? listaDefs.map((a) => <div className="sc" key={a.key}><span className="sc-ic"><Icon emoji={a.icon} /></span><span className="sc-lb">{rotuloCurto(a.label)}</span></div>) : <span className="atalho-vazio">Nenhum atalho ainda — marque ao lado.</span>}</div>
            <div className="atalho-lbl">Ordem {listaDefs.length > 1 && <span className="atalho-hint">(arraste ou use ↑↓)</span>}</div>
            <div className="atalho-reord">
              {listaDefs.map((a, i) => (
                <div key={a.key} className={"atalho-ritem" + (dragIx === i ? " drag" : "")} draggable onDragStart={() => setDragIx(i)} onDragOver={(e) => e.preventDefault()} onDrop={() => onDrop(i)} onDragEnd={() => setDragIx(null)}>
                  <span className="atalho-grip"><HIc n="grip" s={16} /></span>
                  <span className="sc-ic"><Icon emoji={a.icon} /></span><span className="atalho-ritem-l">{a.label}</span>
                  <button className="atalho-mv" title="Subir" onClick={() => mover(i, -1)} disabled={i === 0}><HIc n="up" s={14} /></button>
                  <button className="atalho-mv" title="Descer" onClick={() => mover(i, 1)} disabled={i === listaDefs.length - 1}><HIc n="down" s={14} /></button>
                  <button className="atalho-rm" title="Remover" onClick={() => removeIx(i)}><HIc n="x" s={14} /></button>
                </div>
              ))}
            </div>
          </div>
        </div>
        <div className="hdr-modal-f atalho-f">
          {modo === "meus" ? <button type="button" className="hdr-btn ghost" onClick={() => { onRestaurar(); onFechar(); }}><HIc n="refresh" s={15} />Restaurar padrão</button> : <span />}
          {modo === "meus" && <label className="atalho-oculto"><input type="checkbox" checked={oculto} onChange={(e) => setOculto(e.target.checked)} />Esconder a barra de atalhos</label>}
          <div className="atalho-f-sp" />
          <button type="button" className="hdr-btn sec" onClick={onFechar}>Cancelar</button>
          <button type="button" className="hdr-btn pri" onClick={salvar}><HIc n="check" s={15} />Salvar</button>
        </div>
      </div>
    </div>
  );
}

export function Layout() {
  const versaoAcesso = useAcessoAtual(); // redesenha quando o administrador muda o acesso desta pessoa
  const u = getUser();
  const nav = useNavigate();
  const locUlt = useLocation();
  // lembra a última tela DE FORA do CRM e a última tela DO CRM (para o atalho do CRM ir e voltar rápido)
  useEffect(() => {
    const atual = locUlt.pathname + locUlt.search;
    if (ehRotaCrm(locUlt.pathname)) guardaUlt("bt_ult_crm", atual);
    else if (locUlt.pathname !== "/login") guardaUlt("bt_ult_fora", atual);
  }, [locUlt.pathname, locUlt.search]);
  // Menu SEMPRE no topo em todas as telas (barra lateral do CRM desativada a pedido).
  const ehCRM = false;
  const [sideOpen, setSideOpen] = useState(false); // barra lateral: aberta como gaveta no celular
  const [moreOpen, setMoreOpen] = useState(false);  // no celular: ações secundárias num menu "⋯"
  const [senhaOpen, setSenhaOpen] = useState(false); // modal "Alterar senha"
  // Atalhos personalizados (Etapa 2) — guardados no banco (por usuário).
  const [atalhos, setAtalhos] = useState<string[]>([]);
  const [atalhosOcultos, setAtalhosOcultos] = useState(false);
  const [persOpen, setPersOpen] = useState(false);
  const [ctxAt, setCtxAt] = useState<{ x: number; y: number; a: AtalhoDef } | null>(null);
  const [setoresLista, setSetoresLista] = useState<{ id: string; nome: string }[]>([]);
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
  const [pinOpen, setPinOpen] = useState(false);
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
  // Carrega os atalhos do usuário (do banco) e, se admin, a lista de setores (pro padrão do Master).
  useEffect(() => {
    if (!u) return;
    fetch("/api/usuarios/atalhos", { headers: authH() }).then((r) => r.json()).then((j) => { if (j && Array.isArray(j.atalhos)) { setAtalhos(aliasAtalhos(j.atalhos)); setAtalhosOcultos(!!j.oculto); } }).catch(() => {});
    if (u.admin) fetch("/api/setores", { headers: authH() }).then((r) => r.json()).then((j) => { const arr = (Array.isArray(j) ? j : (j?.setores || j?.lista || [])) as { id: string; nome: string }[]; setSetoresLista(arr.filter((s) => s && s.id).map((s) => ({ id: s.id, nome: s.nome || s.id }))); }).catch(() => {});
  }, [u?.id]);
  function salvarAtalhos(lista: string[], oculto: boolean) {
    setAtalhos(lista); setAtalhosOcultos(oculto);
    fetch("/api/usuarios/atalhos", { method: "POST", headers: { "Content-Type": "application/json", ...authH() }, body: JSON.stringify({ atalhos: lista, oculto }) }).catch(() => {});
  }
  function restaurarAtalhos() {
    fetch("/api/usuarios/atalhos/restaurar", { method: "POST", headers: authH() }).then(() => fetch("/api/usuarios/atalhos", { headers: authH() })).then((r) => r.json()).then((j) => { if (j && Array.isArray(j.atalhos)) { setAtalhos(j.atalhos); setAtalhosOcultos(!!j.oculto); } }).catch(() => {});
  }
  function toggleAtalho(a: AtalhoDef) {
    const nova = atalhos.includes(a.key) ? atalhos.filter((k) => k !== a.key) : [...atalhos, a.key];
    salvarAtalhos(nova, atalhosOcultos);
  }
  const onCtxAtalho = (e: React.MouseEvent, a: AtalhoDef) => { e.preventDefault(); setCtxAt({ x: e.clientX, y: e.clientY, a }); };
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
    if (!lockMin || lockMin <= 0 || equipamentoAtivo()) return; // equipamento cadastrado: quem bloqueia é o AcessoJanelas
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
        <ShortcutBar u={u} atalhos={atalhos} oculto={atalhosOcultos} onAbrir={() => setPersOpen(true)} onCtx={onCtxAtalho} />
        <span className="hdr-div" />
        <div className="hdr-right">
          <SinoPush />
          <TvMenu tvs={tvsVisiveis} />
          <FerramentasMenu ssMin={ssMin} mudarSs={mudarSs} lockMin={lockMin} mudarLock={mudarLock} onTestarLock={() => setLocked(true)} />
          {ehTerminal()
            ? <span className="hdr-pf" title="Cada alteração pede usuário e senha">Terminal · {u.nome}</span>
            : <PerfilMenu u={u} onSair={sair} onAlterarSenha={() => setSenhaOpen(true)} onPersonalizar={() => setPersOpen(true)} onBloquear={() => (equipamentoAtivo() ? bloquearTela() : setLocked(true))} onSenhaNumerica={() => setPinOpen(true)} />}
        </div>
      </header>
      {/* LINHA 2 — menu principal (cinza) */}
      <div className="topmenu"><TopNav u={u} onCtx={onCtxAtalho} /></div>

      {ehCRM && <SideNav u={u} onNav={() => setSideOpen(false)} />}
      {ehCRM && <div className="side-backdrop" onClick={() => setSideOpen(false)} />}
      <main className="content">
        <Outlet key={versaoAcesso} />
      </main>
      {/* RODAPÉ — barra de status: conexão à esquerda, Big Tricot · versão à direita */}
      <footer className="statusbar">
        <div className="st-left"><PonteStatus footer />{AMBIENTE_TESTE && <span className="ds-ambiente-teste" style={{ marginLeft: 10 }}>Ambiente de teste · dados de exemplo</span>}</div>
        <div className="st-right">
          <span className="st-brand">Big Tricot</span>
          <span className="st-ver" title={`Versão do sistema · ${VERSION_SHA} · ${VERSION_DATA}`}>{VERSION}</span>
        </div>
      </footer>
      <AvisoNovaVersao />
      <CatalogoLado />
      <PcpNovoPedidoPopup />
      <CrmPedidoPopup />
      <ChatWidget />
      <DemoMode semBotao />
      {senhaOpen && <AlterarSenhaModal onClose={() => setSenhaOpen(false)} />}
      {pinOpen && <SenhaNumerica onClose={() => setPinOpen(false)} />}
      {persOpen && <JanelaAtalhos u={u} atalhosAtuais={atalhos} setores={setoresLista} onSalvar={salvarAtalhos} onRestaurar={restaurarAtalhos} onFechar={() => setPersOpen(false)} />}
      {ctxAt && <CtxAtalho ctx={ctxAt} tem={atalhos.includes(ctxAt.a.key)} onToggle={toggleAtalho} onFechar={() => setCtxAt(null)} />}
      {locked && (
        <div className="ds-acesso-fundo">
          <Caixa titulo="Tela bloqueada" texto={`${u.nome}, digite a sua senha para continuar.`} onEnviar={(e) => { e.preventDefault(); desbloquear(); }}>
            <div className="ds-pw-b ds-acesso-campos">
              <div className="ds-field"><label>Senha</label><input type="password" value={lockSenha} onChange={(e) => { setLockSenha(e.target.value); setLockErro(""); }} autoFocus autoComplete="current-password" /></div>
              {lockErro && <div className="ds-pw-erro">{lockErro}</div>}
            </div>
            <div className="ds-df">
              <button type="button" className="ds-btn ds-sec" onClick={() => { setLocked(false); setLockSenha(""); setLockErro(""); sair(); }}>Trocar usuário</button>
              <button type="submit" className="ds-btn ds-pri" disabled={lockBusy}>{lockBusy ? "Conferindo…" : "Desbloquear"}</button>
            </div>
          </Caixa>
        </div>
      )}
    </div>
  );
}
