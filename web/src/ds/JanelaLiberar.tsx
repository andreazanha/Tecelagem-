// LIBERAR PEDIDO (cadeado do PCP): escolhe QUEM está liberando e confirma com a senha dessa pessoa.
// A regra é do servidor (/api/pedidos/:id/liberar): só quem tem a função pcp.liberar aparece e assina.
import { useEffect, useState } from "react";
import ClienteNome from "../components/ClienteNome";
import { api, type CardProducao } from "../api";
import { getUser } from "../auth";
import { jaIdentificou } from "../acesso";

const IcCadeado = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 7.9-1" /></svg>
);
const IcX = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
);

const mensagem = (m: string) =>
  m === "senha_incorreta" ? "Senha incorreta."
  : m === "muitas_tentativas" ? "Muitas tentativas com senha errada. Espere 15 minutos."
  : m === "usuario_sem_senha" ? "Esse usuário ainda não criou a senha. Ele precisa entrar no sistema uma vez."
  : m === "usuario_sem_permissao" || m === "sem_permissao" ? "Esse usuário não tem permissão para liberar."
  : m === "pedido_nao_encontrado" ? "Pedido não encontrado (atualize a tela)."
  : m === "sessao_invalida" ? "Sua sessão expirou. Entre de novo."
  : m || "Não foi possível liberar.";

export function JanelaLiberar({ card, onFechar, onFeito }: { card: CardProducao; onFechar: () => void; onFeito: () => void }) {
  const eu = getUser();
  const [usuarios, setUsuarios] = useState<{ id: string; nome: string }[] | null>(null);
  const [quem, setQuem] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);
  const num = card.numero_erp || card.op || card.codigo_pai || card.pedido_id.slice(0, 6);
  const semSenha = !!eu?.admin && quem === eu?.id; // o dono liberando como ele mesmo

  useEffect(() => {
    let vivo = true;
    api.quemLibera().then((l) => {
      if (!vivo) return;
      const lista = Array.isArray(l) ? l : [];
      setUsuarios(lista); setQuem(lista.some((x) => x.id === eu?.id) ? String(eu?.id) : "");
    }).catch((e) => { if (vivo) { setUsuarios([]); setErro(mensagem((e as Error).message)); } });
    return () => { vivo = false; };
  }, []);
  useEffect(() => {
    const f = (e: KeyboardEvent) => { if (e.key === "Escape" && !salvando) onFechar(); };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [salvando, onFechar]);

  async function confirmar() {
    if (salvando) return;
    if (!quem) { setErro("Escolha o usuário."); return; }
    if (!semSenha && !senha) { setErro("Digite a senha."); return; }
    setSalvando(true); setErro("");
    try {
      jaIdentificou(quem, semSenha ? "" : senha);
      const r = await api.liberarPedido(card.pedido_id, semSenha ? "" : senha, card.parte, quem);
      if (!r.ok) throw new Error(r.error || "");
      onFeito();
    } catch (e) { setErro(mensagem((e as Error).message)); setSenha(""); setSalvando(false); }
  }

  return (
    <div className="ds-dlg-bg" onMouseDown={(e) => { if (e.target === e.currentTarget && !salvando) onFechar(); }}>
      <form className="ds-pw" role="dialog" aria-modal="true" onSubmit={(e) => { e.preventDefault(); confirmar(); }}>
        <div className="ds-pw-t">
          <span className="ds-pw-ic lib"><IcCadeado /></span>
          <span className="ds-pw-tt">Liberar pedido {num}</span>
          <button type="button" className="ds-pw-x" title="Fechar" disabled={salvando} onClick={onFechar}><IcX /></button>
        </div>
        <div className="ds-pw-sub"><b><ClienteNome c={card} /></b> · {card.pecas} peças</div>
        <div className="ds-pw-b">
          <div className="ds-field">
            <label htmlFor="libQuem">Usuário</label>
            <select id="libQuem" value={quem} disabled={!usuarios || salvando} onChange={(e) => { setQuem(e.target.value); setSenha(""); setErro(""); }}>
              <option value="">{usuarios ? "Escolha o usuário" : "Carregando…"}</option>
              {(usuarios || []).map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
            </select>
          </div>
          {!semSenha && (
            <div className="ds-field">
              <label htmlFor="libSenha">Senha</label>
              <input id="libSenha" type="password" autoComplete="new-password" value={senha} autoFocus disabled={salvando} onChange={(e) => setSenha(e.target.value)} />
            </div>
          )}
          {erro ? <div className="ds-pw-erro">{erro}</div> : <div className="ds-pw-hint">Ao liberar, o cadeado sai e a Tecelagem pode iniciar.</div>}
        </div>
        <div className="ds-df">
          <button type="button" className="ds-btn ds-sec" disabled={salvando} onClick={onFechar}>Cancelar</button>
          <button type="submit" className="ds-btn ds-pri" disabled={salvando || !quem}>{salvando ? "Liberando…" : "Liberar"}</button>
        </div>
      </form>
    </div>
  );
}
