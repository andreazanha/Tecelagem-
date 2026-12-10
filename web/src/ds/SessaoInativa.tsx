// SAIR POR INATIVIDADE (PC compartilhado da fábrica): depois de N minutos (padrão 3) sem mexer em nada,
// o sistema ENCERRA a sessão de verdade e mostra a tela de senha para a próxima pessoa.
//  - Atividade = mouse, teclado (o leitor de código de barras USB conta), toque, rolagem.
//  - Faltando 20 s abre um aviso (janela padrão do DS); qualquer atividade cancela.
//  - Várias abas/janelas do mesmo usuário dividem o "último momento de atividade" (localStorage).
//  - Painel do Catálogo ao lado / visualizações em iframe avisam por postMessage {bigtricot:"atividade"}.
//  - Não vale em tela de TV/painel (/dashboard, /tv/...) nem na tela de login.
//  - O tempo vem do servidor (config `sessao_inativa_min`, 0 = desligado). Para teste local, o valor
//    localStorage "bt_inativo_teste_seg" (segundos) substitui o do servidor.
// Usa Date.now() + checagem de 1 em 1 segundo (e ao voltar o foco): se a janela ficou oculta/dormindo, o relógio continua certo.
import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { api } from "../api";
import { getToken, getUser, setUser } from "../auth";
import { limparCache } from "../cacheTela";
import { equipamentoAtivo } from "../acesso";

const CH_ATIVIDADE = "bt_ultima_atividade";
const CH_TESTE = "bt_inativo_teste_seg";
const AVISO_MAX_SEG = 20;
const ehTv = (p: string) => p.startsWith("/dashboard") || p.startsWith("/tv");

/** Sai de verdade: invalida o crachá no servidor, apaga os dados do navegador e volta ao login (recarrega a página, o que fecha janelas/painéis e zera a memória). */
export function encerrarSessao(): void {
  const t = getToken();
  try { if (t) fetch("/api/usuarios/logout", { method: "POST", headers: { Authorization: "Bearer " + t }, keepalive: true }).catch(() => {}); } catch { /* ok */ }
  try { limparCache(); } catch { /* ok */ }
  try { setUser(null); } catch { /* ok */ }
  try { localStorage.removeItem("bt_rota"); localStorage.removeItem(CH_ATIVIDADE); } catch { /* ok */ }
  try { sessionStorage.clear(); } catch { /* ok */ }
  location.replace("/login");
}

export function SessaoInativa() {
  const loc = useLocation();
  const [falta, setFalta] = useState<number | null>(null); // segundos para sair (só quando o aviso está aberto)
  const minRef = useRef<number | null>(null);               // minutos do servidor (null = ainda não carregou)
  const tokenRef = useRef<string | null>(null);
  const ultimo = useRef(Date.now());
  const gravou = useRef(0);
  const path = useRef(loc.pathname);
  path.current = loc.pathname;

  useEffect(() => {
    const totalMs = (): number => {
      let teste = 0;
      try { teste = Number(localStorage.getItem(CH_TESTE)) || 0; } catch { /* ok */ }
      if (teste > 0) return teste * 1000;
      return (minRef.current || 0) * 60000;
    };
    const mantem = () => { try { return !!getUser()?.admin && localStorage.getItem("bt_manter_conectado") === "1"; } catch { return false; } };
    const ativa = () => !equipamentoAtivo() && !!getToken() && !!getUser() && !mantem() && !path.current.startsWith("/login") && !ehTv(path.current) && totalMs() > 0;
    const compartilhado = () => { try { return Number(localStorage.getItem(CH_ATIVIDADE)) || 0; } catch { return 0; } };
    const marcarAgora = () => {
      const agora = Date.now();
      ultimo.current = agora;
      if (agora - gravou.current > 2000) { gravou.current = agora; try { localStorage.setItem(CH_ATIVIDADE, String(agora)); } catch { /* ok */ } }
    };
    const atividade = () => {
      if (!ativa()) { ultimo.current = Date.now(); return; }
      // Se já tinha passado do limite (computador dormiu / janela parada), o primeiro toque NÃO salva a sessão.
      if (Date.now() - Math.max(ultimo.current, compartilhado()) >= totalMs()) { encerrarSessao(); return; }
      marcarAgora();
      setFalta((f) => (f === null ? f : null));
    };
    const aoMensagem = (e: MessageEvent) => {
      if ((e.data as { bigtricot?: string } | null)?.bigtricot !== "atividade") return;
      // Só vale vindo de dentro do próprio sistema: painel do catálogo ao lado ou camada de visualização do app.
      if (!document.querySelector("[data-bigtricot-ov]")) return;
      atividade();
    };
    const eventos: (keyof WindowEventMap)[] = ["mousemove", "mousedown", "keydown", "touchstart", "wheel", "scroll", "pointerdown"];
    eventos.forEach((ev) => window.addEventListener(ev, atividade, { passive: true, capture: true }));
    window.addEventListener("message", aoMensagem);

    const carregar = () => { api.sessaoInativaMin().then((r) => { if (typeof r?.min === "number") minRef.current = r.min; }).catch(() => {}); };

    const tique = () => {
      const tk = getToken();
      // Entrou outra pessoa (ou saiu): zera a contagem e busca o tempo configurado.
      if (tk !== tokenRef.current) {
        const tinha = tokenRef.current;
        tokenRef.current = tk;
        setFalta(null);
        if (tk) { minRef.current = null; marcarAgora(); carregar(); }
        else if (tinha && !path.current.startsWith("/login")) { location.replace("/login"); return; } // saiu em outra aba/janela
      }
      if (!ativa()) { ultimo.current = Date.now(); setFalta((f) => (f === null ? f : null)); return; }
      const idle = Date.now() - Math.max(ultimo.current, compartilhado());
      const total = totalMs();
      if (idle >= total) { encerrarSessao(); return; }
      const aviso = Math.min(AVISO_MAX_SEG * 1000, total / 3);
      if (idle >= total - aviso) setFalta(Math.max(1, Math.ceil((total - idle) / 1000)));
      else setFalta((f) => (f === null ? f : null));
    };
    const volta = () => { if (document.visibilityState === "visible") tique(); };
    tique();
    const id = window.setInterval(tique, 1000);
    document.addEventListener("visibilitychange", volta);
    window.addEventListener("focus", tique);
    return () => {
      window.clearInterval(id);
      eventos.forEach((ev) => window.removeEventListener(ev, atividade, { capture: true } as EventListenerOptions));
      window.removeEventListener("message", aoMensagem);
      document.removeEventListener("visibilitychange", volta);
      window.removeEventListener("focus", tique);
    };
  }, []);

  if (falta === null) return null;
  const continuar = () => { ultimo.current = Date.now(); try { localStorage.setItem(CH_ATIVIDADE, String(ultimo.current)); } catch { /* ok */ } setFalta(null); };
  return (
    <div className="ds-dlg-bg ds-dlg-top" data-sessao-inativa="1">
      <div className="ds-dlg" role="alertdialog" aria-modal="true">
        <div className="ds-dh">
          <span className="ds-dic" style={{ background: "var(--ds-amber-soft)", color: "var(--ds-amber)" }}>
            <svg width="20" height="20" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
          </span>
          <span className="ds-dt">Sua sessão vai encerrar</span>
        </div>
        <div className="ds-db">
          {`Por inatividade, sua sessão vai encerrar em ${falta} s.\nAlterações não salvas serão perdidas.`}
        </div>
        <div className="ds-df">
          <button className="ds-btn ds-sm ds-pri" autoFocus onClick={continuar}>Continuar conectado</button>
        </div>
      </div>
    </div>
  );
}
