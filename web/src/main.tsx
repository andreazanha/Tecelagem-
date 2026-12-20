import { iniciarAcesso } from "./acesso";
import { AcessoJanelas } from "./ds/Acesso";
import { Equipamentos } from "./pages/Equipamentos";
import React, { useEffect, useRef, useState } from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { instalarDemoFetch } from "./demo";
import { Layout } from "./components/Layout";
import { Pedidos } from "./pages/Pedidos";
import { NovoPedido } from "./pages/NovoPedido";
import { PedidoDetalhe } from "./pages/PedidoDetalhe";
import { Cadastros } from "./pages/Cadastros";
import { CentralProdutos } from "./pages/CentralProdutos";
import FichaTecnicaLista from "./pages/FichaTecnicaLista";
import FichaTecnicaEditar from "./pages/FichaTecnicaEditar";
import FioLotes from "./pages/FioLotes";
import { ImpressaoEtiquetas } from "./pages/ImpressaoEtiquetas";
import { EtiquetasCliente } from "./pages/EtiquetasCliente";
import { Produtos } from "./pages/Produtos";
import { Comercial } from "./pages/Comercial";
import { Clientes } from "./pages/Clientes";
import { ClienteFicha } from "./pages/CentralCliente";
import { Funil } from "./pages/Funil";
import { Atendimento } from "./pages/Atendimento";
import { CrmAtendimento } from "./pages/CrmAtendimento";
import { NavegadorCrm } from "./pages/NavegadorCrm";
import { LojasParceiras } from "./pages/LojasParceiras";
import { TreinarBia } from "./pages/TreinarBia";
import { SetoresAtendimento } from "./pages/SetoresAtendimento";
import { PainelGestor } from "./pages/PainelGestor";
import { Romaneios } from "./pages/Romaneios";
import { Producao } from "./pages/Producao";
import { Pcp } from "./pages/Pcp";
import { Acessos } from "./pages/Acessos";
import IaAcessos from "./pages/IaAcessos";
import { ControleTecelagem } from "./pages/ControleTecelagem";
import { Passadoria } from "./pages/Passadoria";
import { Corte } from "./pages/Corte";
import { Costura } from "./pages/Costura";
import { Revisao } from "./pages/Revisao";
import { Estoque } from "./pages/Estoque";
import { MateriaPrima } from "./pages/MateriaPrima";
import { EstoqueMateriais } from "./pages/EstoqueMateriais";
import { EstoqueScan } from "./pages/EstoqueScan";
import { RelatorioVendas } from "./pages/RelatorioVendas";
import { RelatorioProducao } from "./pages/RelatorioProducao";
import { RelatorioEstoqueMov } from "./pages/RelatorioEstoqueMov";
import { CadastrosLoja } from "./pages/CadastrosLoja";
import { CentralPedidos } from "./pages/CentralPedidos";
import SimuladorLoja from "./pages/SimuladorLoja";
import { ReservasProtegidas } from "./pages/ReservasProtegidas";
import { ReservasEstoque } from "./pages/ReservasEstoque";
import { EstoqueSyntech } from "./pages/EstoqueSyntech";
import { ReposicaoUnificada } from "./pages/ReposicaoUnificada";
import { DiagSyntech } from "./pages/DiagSyntech";
import { EstoqueVisao } from "./pages/EstoqueVisao";
import { AvisosCorte } from "./pages/AvisosCorte";
import { Inventario } from "./pages/Inventario";
import { PreparaEntrada } from "./pages/PreparaEntrada";
import { Expedicao } from "./pages/Expedicao";
import { Fiscal } from "./pages/Fiscal";
import { Transporte } from "./pages/Transporte";
import { TodosPedidos } from "./pages/TodosPedidos";
import { Dashboard } from "./pages/Dashboard";
import { TvTecelagem } from "./pages/TvTecelagem";
import { TvCostura } from "./pages/TvCostura";
import { TvRevisao } from "./pages/TvRevisao";
import { NovoPedidoTV } from "./pages/NovoPedidoTV";
import { Login } from "./pages/Login";
import { TVFrame } from "./components/TVFrame";
import { getUser, pode, podeAlgum, podeFuncao, funcaoMarcada, podeConferirLoja, primeiraPagina } from "./auth";
import { GestaoCompras } from "./pages/GestaoCompras";
import { FichaPrograma } from "./pages/FichaPrograma";
import ConfigLoja from "./pages/ConfigLoja";
import MotivosPausa from "./pages/MotivosPausa";
import AcessosLoja from "./pages/AcessosLoja";
import GestaoCatalogos from "./pages/GestaoCatalogos";
import CatalogoInterno from "./pages/CatalogoInterno";
import ImagensLoja from "./pages/ImagensLoja";
import AuditoriaCatalogo from "./pages/AuditoriaCatalogo";
import "./ds/ds.css"; // Design System (folha central) — base do visual; ver DESIGN_SYSTEM.md
import { DialogHost, instalarSubstitutoDoAlert } from "./ds/dialog"; // janela de confirmação/aviso/erro padrão (no lugar de alert/confirm)
import { SessaoInativa } from "./ds/SessaoInativa"; // sai sozinho depois de 3 min sem uso (PC compartilhado)
import "./styles.css";
import "./ds/ds-mobile.css"; // Design System — celular (depois do styles.css, de propósito)
import { iniciarViewportVars } from "./ds/useMobile";
import { iniciarTabelasEmLista } from "./ds/tabelaLista";
import "./so-representante";
import "./abrir-fora"; // no app de Windows, link de fora abre no navegador do computador
import "./fechar-visualizacao"; // fecha a camada de visualização do app quando o portal pede (botão Fechar)

// Protege uma página: exige login e a permissão da tela. Sem permissão, manda
// para a primeira página liberada do usuário.
function Protegido({ page, admin, func, ouConferir, ouFuncaoMarcada, children }: { page?: string | string[]; admin?: boolean; func?: string; ouConferir?: boolean; ouFuncaoMarcada?: string[]; children: React.ReactNode }) {
  const u = getUser();
  if (!u) return <Navigate to="/login" replace />;
  if (admin && !u.admin) return <Navigate to={primeiraPagina(u)} replace />;   // área só do dono (Gestão)
  if (func && !podeFuncao(u, func)) return <Navigate to={primeiraPagina(u)} replace />; // tela liberada por FUNÇÃO
  const ok = !page || (Array.isArray(page) ? podeAlgum(u, page) : pode(u, page));
  if (!ok && !(ouFuncaoMarcada && ouFuncaoMarcada.some((k) => funcaoMarcada(u, k))) && !(ouConferir && podeConferirLoja(u))) return <Navigate to={primeiraPagina(u)} replace />;
  return <>{children}</>;
}

function SemAcesso() {
  return (
    <div style={{ padding: 40, textAlign: "center" }}>
      <h2>Sem telas liberadas</h2>
      <p className="muted">Seu usuário ainda não tem nenhuma tela liberada. Fale com o administrador.</p>
    </div>
  );
}

// Protetor de tela: após N min sem uso (config por dispositivo em localStorage
// "ssMin", 0 = desligado), entra no Dashboard em modo TV; qualquer atividade volta.
function Screensaver() {
  const [ativo, setAtivo] = useState(false);
  const loc = useLocation();
  const timer = useRef<number | undefined>(undefined);
  const jaTv = loc.pathname.startsWith("/dashboard") || loc.pathname.startsWith("/tv");
  useEffect(() => {
    function reset() {
      setAtivo(false);
      window.clearTimeout(timer.current);
      const min = Number(localStorage.getItem("ssMin") || "0");
      if (min > 0 && !jaTv) timer.current = window.setTimeout(() => setAtivo(true), min * 60000);
    }
    const evs = ["mousemove", "mousedown", "keydown", "touchstart", "wheel"];
    evs.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    reset();
    return () => {
      evs.forEach((e) => window.removeEventListener(e, reset));
      window.clearTimeout(timer.current);
    };
  }, [jaTv]);
  if (!ativo) return null;
  return <div className="ss-overlay"><TVFrame><Dashboard /></TVFrame></div>;
}

instalarDemoFetch(); // filtro do modo demonstração (não grava nada quando ligado)

// ── Travar o ZOOM de PINÇA (cara de app) ───────────────────────────────────────
// O iPhone/Safari ignora o user-scalable=no do meta por acessibilidade. Bloquear os
// gestos de pinça (gesturestart/change) trava o zoom no iOS sem atrapalhar scroll,
// toques normais nem gestos de 1 dedo. (O duplo-toque é tratado no CSS: touch-action.)
(function travarZoomPinca() {
  try {
    const parar = (e: Event) => e.preventDefault();
    document.addEventListener("gesturestart", parar, { passive: false });
    document.addEventListener("gesturechange", parar, { passive: false });
    document.addEventListener("gestureend", parar, { passive: false });
  } catch { /* ok */ }
})();

// Lembra a última tela visitada e volta nela no F5 (a casca recarrega o app na raiz "/").
function rotaInicial(): string {
  try {
    const r = localStorage.getItem("bt_rota");
    if (r && r.startsWith("/") && r !== "/" && !r.startsWith("/login") && r !== "/sem-acesso" && !/^\/(catalogo|estoque-baixa)(\?|$)/.test(r)) return r; // telas retiradas voltam para "/": sem isso ficaria em volta sem fim
  } catch { /* ok */ }
  return primeiraPagina(getUser());
}
function SalvarRota() {
  const loc = useLocation();
  useEffect(() => {
    const p = loc.pathname;
    if (p && p !== "/" && !p.startsWith("/login") && p !== "/sem-acesso") {
      try { localStorage.setItem("bt_rota", p); } catch { /* ok */ }
    }
  }, [loc.pathname]);
  return null;
}
// Título do navegador = página atual. Dentro do iframe (domínio com "casca"), avisa o pai por
// postMessage pra ele poder refletir no título da aba (precisa de um listener na página da casca).
const NOMES_ROTA: Record<string, string> = {
  pedidos: "Pedidos", cadastros: "Cadastros", compras: "Compras", "ordens-compra": "Ordens de Compra",
  produtos: "Produtos", comercial: "Comercial", clientes: "Clientes", funil: "Funil",
  atendimento: "Atendimento", "navegador-crm": "Navegador CRM", "lojas-parceiras": "Lojas Parceiras",
  "treinar-bia": "Treinar Bia", "setores-atendimento": "Setores", "painel-atendimento": "Painel",
  romaneios: "Romaneios", pcp: "PCP", "pedidos-erp": "Central de Pedidos e Produção", "reservas-protegidas": "Reservas", "reservas-estoque": "Reservas de estoque",
  "estoque-syntech": "Estoque Syntech", catalogo: "Catálogo", "config-loja": "Configurar Catálogo",
  "config-pausas": "Motivos de pausa",
  "acessos-loja": "Acessos das lojas",
  "imagens-loja": "Imagens da Loja", "auditoria-catalogo": "Auditoria", acessos: "Acessos",
  producao: "Produção", "controle-tecelagem": "Controle Tecelagem", passadoria: "Passadoria",
  corte: "Corte", costura: "Costura", revisao: "Revisão", estoque: "Estoque", "fio-por-cor": "Fio por Cor",
  "estoque-materiais": "Estoque Materiais", "estoque-scan": "Scan Estoque", "relatorio-vendas": "Relatório de Vendas",
  "relatorio-producao": "Relatório de Produção", "relatorio-estoque": "Relatório de Estoque",
  "loja-pedidos": "Pedidos Catálogo", "cadastros-loja": "Cadastros da Loja", expedicao: "Expedição",
  "impressao-etiquetas": "Etiquetas", fiscal: "Fiscal", transporte: "Transporte", "todos-pedidos": "Todos os Pedidos",
  "ficha-programa": "Ficha Programa", "ficha-tecnica": "Ficha Técnica", "fio-lotes": "Lotes de fio", dashboard: "Dashboard", "sem-acesso": "Sem acesso",
};
function nomeDaRota(path: string): string {
  const seg = (path.split("/")[1] || "").toLowerCase();
  if (!seg) return "Big Tricot";
  return NOMES_ROTA[seg] || (seg.charAt(0).toUpperCase() + seg.slice(1).replace(/-/g, " "));
}
function TituloRota() {
  const loc = useLocation();
  useEffect(() => {
    const t = "Big Tricot — " + nomeDaRota(loc.pathname);
    try { document.title = t; } catch { /* ok */ }
    try { if (window.parent && window.parent !== window) window.parent.postMessage({ type: "bt-titulo", titulo: t }, "*"); } catch { /* ok */ }
  }, [loc.pathname]);
  return null;
}

instalarSubstitutoDoAlert();
iniciarTabelasEmLista(); // no celular, tabelas do DS viram lista de cartões (automático)
iniciarViewportVars(); // mede a área visível (teclado aberto) para as janelas em tela cheia no celular
// Trocou o usuário: redesenha as telas com as permissões novas, sem recarregar o sistema.
function TrocaDeUsuario({ children }: { children: React.ReactNode }) {
  const [vez, setVez] = React.useState(0);
  React.useEffect(() => { const f = () => setVez((v) => v + 1); window.addEventListener("bt:usuario", f); return () => window.removeEventListener("bt:usuario", f); }, []);
  return <React.Fragment key={vez}>{children}</React.Fragment>;
}

// Antes de desenhar, o sistema pergunta ao servidor que aparelho é este (no máximo 4 s de espera).
const raiz = ReactDOM.createRoot(document.getElementById("root")!);
Promise.race([iniciarAcesso(), new Promise((r) => setTimeout(r, 4000))]).finally(() => raiz.render(
  <React.StrictMode>
    <BrowserRouter>
      <DialogHost />
      <SessaoInativa />
      <AcessoJanelas />
      <Screensaver />
      <SalvarRota />
      <TituloRota />
      <TrocaDeUsuario><Routes>
        <Route path="/dashboard" element={<Protegido page="tv-dashboard"><TVFrame><Dashboard /></TVFrame></Protegido>} />
        <Route path="/tv/tecelagem" element={<Protegido page="tv-tecelagem"><TVFrame><TvTecelagem /></TVFrame></Protegido>} />
        <Route path="/tv/costura" element={<Protegido page="tv-costura"><TVFrame><TvCostura /></TVFrame></Protegido>} />
        <Route path="/tv/revisao" element={<Protegido page="tv-revisao"><TVFrame><TvRevisao /></TVFrame></Protegido>} />
        <Route path="/tv/novo-pedido" element={<Protegido page="tv-novo-pedido"><TVFrame><NovoPedidoTV /></TVFrame></Protegido>} />
        <Route path="/login" element={<Login />} />
        <Route element={<Layout />}>
          <Route path="/" element={<Navigate to={rotaInicial()} replace />} />
          <Route path="/sem-acesso" element={<SemAcesso />} />
          <Route path="/pedidos" element={<Protegido page="pedidos"><Pedidos /></Protegido>} />
          <Route path="/pedidos/novo" element={<Protegido page="pedidos"><NovoPedido /></Protegido>} />
          <Route path="/pedidos/:id/editar" element={<Protegido page="pedidos"><NovoPedido /></Protegido>} />
          <Route path="/pedidos/:id" element={<Protegido page="pedidos"><PedidoDetalhe /></Protegido>} />
          <Route path="/ficha-tecnica" element={<Protegido page={["cadastros", "produtos"]}><FichaTecnicaLista /></Protegido>} />
          <Route path="/fio-lotes" element={<Protegido page={["cadastros", "produtos", "estoque"]}><FioLotes /></Protegido>} />
          <Route path="/ficha-tecnica/editar" element={<Protegido page={["cadastros", "produtos"]}><FichaTecnicaEditar /></Protegido>} />
          <Route path="/central-produtos" element={<Protegido page={["cadastros", "produtos"]}><CentralProdutos /></Protegido>} />
          <Route path="/cadastros" element={<Protegido page="cadastros"><Cadastros /></Protegido>} />
          <Route path="/compras" element={<Protegido func="compras.ordem"><GestaoCompras aba="sugeridas" /></Protegido>} />
          <Route path="/ordens-compra" element={<Protegido func="compras.ordem"><GestaoCompras aba="ordens" /></Protegido>} />
          <Route path="/produtos" element={<Protegido page="produtos"><Produtos /></Protegido>} />
          <Route path="/comercial" element={<Protegido page={["representantes", "vendas-dashboard", "comercial"]}><Comercial /></Protegido>} />
          <Route path="/clientes" element={<Protegido page="comercial"><Clientes /></Protegido>} />
          <Route path="/clientes/:id" element={<Protegido page="comercial"><ClienteFicha /></Protegido>} />
          <Route path="/funil" element={<Protegido page="comercial"><Funil /></Protegido>} />
          <Route path="/atendimento" element={<Protegido page="atendimento"><CrmAtendimento /></Protegido>} />
          <Route path="/navegador-crm" element={<Protegido page="atendimento"><NavegadorCrm /></Protegido>} />
          <Route path="/lojas-parceiras" element={<Protegido page="comercial"><LojasParceiras /></Protegido>} />
          <Route path="/treinar-bia" element={<Protegido page="treinar-ia"><TreinarBia /></Protegido>} />
          <Route path="/setores-atendimento" element={<Protegido page="atendimento-gestor"><SetoresAtendimento /></Protegido>} />
          <Route path="/painel-atendimento" element={<Protegido page="atendimento-gestor"><PainelGestor /></Protegido>} />

          <Route path="/romaneios" element={<Protegido page="romaneios"><Romaneios /></Protegido>} />
          <Route path="/pcp" element={<Protegido page="pedidos"><Pcp /></Protegido>} />
          <Route path="/central-pedidos" element={<Navigate to="/pedidos-erp" replace />} />
          <Route path="/pedidos-erp" element={<Protegido page="pedidos" ouConferir><CentralPedidos /></Protegido>} />
          <Route path="/reservas-estoque" element={<Protegido admin><ReservasEstoque /></Protegido>} />
          <Route path="/reservas-protegidas" element={<Protegido admin><ReservasProtegidas /></Protegido>} />
          <Route path="/estoque-visao" element={<Protegido page="pedidos"><EstoqueVisao /></Protegido>} />
          <Route path="/estoque-inventario" element={<Protegido page="pedidos"><Inventario /></Protegido>} />
          <Route path="/preparar-entrada" element={<Protegido page="pedidos"><PreparaEntrada /></Protegido>} />
          <Route path="/estoque-baixa" element={<Navigate to="/" replace />} />{/* tela retirada: a baixa será feita de outra maneira */}
          <Route path="/estoque-syntech" element={<Protegido page="pedidos"><EstoqueSyntech /></Protegido>} />
          <Route path="/estoque-reposicao" element={<Navigate to="/reposicao?aba=necessidade" replace />} />
          <Route path="/criar-reposicao" element={<Navigate to="/reposicao?aba=criar" replace />} />
          <Route path="/reposicao" element={<Protegido><ReposicaoUnificada /></Protegido>} />
          <Route path="/precisa-produzir" element={<Navigate to="/reposicao?aba=produzir" replace />} />
          <Route path="/diag-syntech" element={<Protegido admin><DiagSyntech /></Protegido>} />
          <Route path="/catalogo" element={<Navigate to="/" replace />} />
          <Route path="/config-loja" element={<Protegido admin><ConfigLoja /></Protegido>} />
          <Route path="/config-pausas" element={<Protegido admin><MotivosPausa /></Protegido>} />
          <Route path="/imagens-loja" element={<Protegido admin><ImagensLoja /></Protegido>} />
          <Route path="/auditoria-catalogo" element={<Protegido admin><AuditoriaCatalogo /></Protegido>} />
          <Route path="/produtos-exclusivos" element={<Navigate to="/gestao-catalogos" replace />} />
          <Route path="/gestao-catalogos" element={<Protegido admin><GestaoCatalogos /></Protegido>} />
          <Route path="/catalogo-interno" element={<Protegido page="pedidos"><CatalogoInterno /></Protegido>} />
          <Route path="/acessos-loja" element={<Protegido admin><AcessosLoja /></Protegido>} />
          <Route path="/simulador-loja-tela" element={<Protegido admin><SimuladorLoja /></Protegido>} />
          <Route path="/acessos" element={<Protegido admin><Acessos /></Protegido>} />
          <Route path="/equipamentos" element={<Protegido admin><Equipamentos /></Protegido>} />
          <Route path="/ia-acessos" element={<Protegido admin><IaAcessos /></Protegido>} />
          <Route path="/producao" element={<Protegido page="producao"><Producao /></Protegido>} />
          <Route path="/controle-tecelagem" element={<Protegido admin><ControleTecelagem /></Protegido>} />
          <Route path="/passadoria" element={<Protegido page="passadoria"><Passadoria /></Protegido>} />
          <Route path="/corte" element={<Protegido page="corte"><Corte /></Protegido>} />
          <Route path="/avisos-corte" element={<Protegido admin><AvisosCorte /></Protegido>} />
          <Route path="/costura" element={<Protegido page="costura"><Costura /></Protegido>} />
          <Route path="/revisao" element={<Protegido page="revisao"><Revisao /></Protegido>} />
          <Route path="/estoque" element={<Protegido page="estoque"><Estoque /></Protegido>} />
          <Route path="/materia-prima" element={<Protegido><MateriaPrima /></Protegido>} />
          <Route path="/fio-por-cor" element={<Navigate to="/materia-prima?t=fios" replace />} />
          <Route path="/estoque-materiais" element={<Protegido page="estoque"><EstoqueMateriais /></Protegido>} />
          <Route path="/estoque-scan" element={<Protegido page="estoque"><EstoqueScan /></Protegido>} />
          <Route path="/relatorio-vendas" element={<Protegido page="todos-pedidos"><RelatorioVendas /></Protegido>} />
          <Route path="/relatorio-producao" element={<Protegido admin><RelatorioProducao /></Protegido>} />
          <Route path="/relatorio-estoque" element={<Protegido admin><RelatorioEstoqueMov /></Protegido>} />
          <Route path="/loja-pedidos" element={<Navigate to="/pedidos-erp?t=catalogo" replace />} />
          <Route path="/cadastros-loja" element={<Protegido page={["comercial", "representantes"]}><CadastrosLoja /></Protegido>} />
          <Route path="/expedicao" element={<Protegido page="expedicao"><Expedicao /></Protegido>} />
          <Route path="/etiquetas-cliente" element={<Protegido page="expedicao" ouFuncaoMarcada={["pedido.etiquetas", "expedicao.etiquetas"]}><EtiquetasCliente /></Protegido>} />
          <Route path="/impressao-etiquetas" element={<Protegido page="expedicao" ouFuncaoMarcada={["pedido.etiquetas", "expedicao.etiquetas"]}><ImpressaoEtiquetas /></Protegido>} />
          <Route path="/fiscal" element={<Protegido page="fiscal"><Fiscal /></Protegido>} />
          <Route path="/transporte" element={<Protegido page="transporte"><Transporte /></Protegido>} />
          <Route path="/todos-pedidos" element={<Protegido page="todos-pedidos"><TodosPedidos /></Protegido>} />
          <Route path="/ficha-programa" element={<Protegido page="producao"><FichaPrograma /></Protegido>} />
        </Route>
      </Routes></TrocaDeUsuario>
    </BrowserRouter>
  </React.StrictMode>
));
