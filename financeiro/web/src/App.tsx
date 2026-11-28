import { useEffect, useState } from "react";
import { api, getToken, setToken, type Usuario } from "./api";
import { Icon } from "./ui";
import Login from "./pages/Login";
import ContasPagar from "./pages/ContasPagar";
import Previsao from "./pages/Previsao";
import Relatorios from "./pages/Relatorios";
import Cadastros from "./pages/Cadastros";

type Page = "contas" | "previsao" | "relatorios" | "cadastros";

export default function App() {
  const [carregando, setCarregando] = useState(true);
  const [usuario, setUsuario] = useState<Usuario | null>(null);
  const [precisaBootstrap, setPrecisaBootstrap] = useState(false);
  const [page, setPage] = useState<Page>("contas");
  const [aviso, setAviso] = useState<{ vencidas: number; hoje: number }>({ vencidas: 0, hoje: 0 });
  const [irVencidas, setIrVencidas] = useState(0);

  async function carregarAviso() {
    try { const r = await api.get<any>("/contas-pagar/resumo"); setAviso({ vencidas: r.vencido_qtd || 0, hoje: r.hoje_qtd || 0 }); } catch {}
  }
  // Ao entrar: gera as contas fixas do mês (idempotente) e carrega os avisos.
  useEffect(() => {
    if (!usuario) return;
    (async () => { try { await api.post("/recorrencias/gerar"); } catch {} carregarAviso(); })();
  }, [usuario]);

  useEffect(() => {
    (async () => {
      if (getToken()) {
        try { const r = await api.get<{ usuario: Usuario }>("/auth/eu"); setUsuario(r.usuario); setCarregando(false); return; }
        catch { setToken(""); }
      }
      try { const e = await api.get<{ precisa_bootstrap: boolean }>("/auth/estado"); setPrecisaBootstrap(e.precisa_bootstrap); }
      catch {}
      setCarregando(false);
    })();
  }, []);

  async function sair() {
    try { await api.post("/auth/logout"); } catch {}
    setToken(""); setUsuario(null);
  }

  if (carregando) {
    return <div style={{ minHeight: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--ds-muted)" }}>Carregando…</div>;
  }
  if (!usuario) {
    return <Login precisaBootstrap={precisaBootstrap} onEntrar={(u) => setUsuario(u)} />;
  }

  const navItens: { id: Page; nome: string; icone: Parameters<typeof Icon>[0]["n"] }[] = [
    { id: "contas", nome: "Contas a Pagar", icone: "wallet" },
    { id: "previsao", nome: "Previsão", icone: "chart" },
    { id: "relatorios", nome: "Relatórios", icone: "report" },
    { id: "cadastros", nome: "Cadastros", icone: "list" },
  ];

  return (
    <div className="btf-shell">
      <header className="btf-top">
        <div className="btf-top1">
          <div className="btf-brand">Big Tricot <span className="btf-badge">Financeiro</span></div>
          <div className="btf-sp" />
          {(aviso.vencidas + aviso.hoje) > 0 && (
            <button className="btf-bell" title={`${aviso.vencidas} vencida(s) · ${aviso.hoje} vence(m) hoje`}
              onClick={() => { setIrVencidas((v) => v + 1); setPage("contas"); }}>
              <Icon n="bell" size={17} />
              <span className="btf-bell-badge">{aviso.vencidas + aviso.hoje}</span>
            </button>
          )}
          <div className="btf-user">{usuario.nome}</div>
          <button className="btf-iconbtn" title="Sair" onClick={sair}><Icon n="logout" size={17} /></button>
        </div>
        <nav className="btf-nav">
          <div className="btf-nav-in">
            {navItens.map((it) => (
              <button key={it.id} className={"btf-navi" + (page === it.id ? " on" : "")} onClick={() => setPage(it.id)}>
                <Icon n={it.icone} size={15} />{it.nome}
              </button>
            ))}
          </div>
        </nav>
      </header>

      <main className="btf-main">
        {page === "contas" && <ContasPagar irVencidas={irVencidas} onMudou={carregarAviso} />}
        {page === "previsao" && <Previsao />}
        {page === "relatorios" && <Relatorios />}
        {page === "cadastros" && <Cadastros />}
      </main>

      <footer className="btf-foot">
        <span>Big Tricot Financeiro</span>
        <span>sistema independente · contas a pagar</span>
      </footer>
    </div>
  );
}
