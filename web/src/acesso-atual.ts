// O acesso de cada pessoa (telas e funções) é guardado no navegador na hora do login. Aqui ele é buscado de novo ao
// abrir, ao voltar para a janela e a cada minuto, para uma liberação valer sem precisar sair e entrar.
import { useEffect, useState } from "react";
import { getToken, getUser, setUser, type Usuario } from "./auth";

const assinatura = (u: Usuario) => JSON.stringify([u.admin, [...(u.paginas || [])].sort(), u.perm_configurado ?? false, [...(u.funcoes || [])].sort(),
  (u.setores || []).map((s) => s.setor_id + ":" + Number(s.ver) + Number(s.editar)).sort()]);

async function buscar(): Promise<boolean> {
  const token = getToken(), atual = getUser();
  if (!token || !atual) return false;
  const r = await fetch("/api/acesso/eu", { headers: { Authorization: "Bearer " + token } });
  if (!r.ok) return false;
  const { user } = (await r.json()) as { user: Usuario | null };
  // Se trocou de pessoa enquanto buscava, não grava por cima.
  if (!user || getUser()?.id !== user.id || getToken() !== token) return false;
  const mudou = assinatura(atual) !== assinatura(user);
  setUser({ ...atual, ...user });
  return mudou;
}

/** Número que muda quando o acesso muda; usado para redesenhar a tela aberta. */
export function useAcessoAtual(): number {
  const [versao, setVersao] = useState(0);
  useEffect(() => {
    const ver = () => { if (!document.hidden) buscar().then((m) => { if (m) setVersao((v) => v + 1); }).catch(() => {}); };
    ver();
    const t = window.setInterval(ver, 60000);
    window.addEventListener("focus", ver);
    document.addEventListener("visibilitychange", ver);
    return () => { window.clearInterval(t); window.removeEventListener("focus", ver); document.removeEventListener("visibilitychange", ver); };
  }, []);
  return versao;
}
