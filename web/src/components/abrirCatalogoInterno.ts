// Gera o link de uso único do Catálogo Interno e abre (no app desktop vira a janela de visualização interna).
// Devolve "" se abriu, ou a mensagem de erro.
import { api } from "../api";

export async function abrirCatalogoInterno(): Promise<string> {
  try {
    const r = await api.catalogoInternoLancar();
    if (!r.ok || !r.url) return r.error === "sem_permissao" ? "Você não tem permissão para criar pedidos." : "Não consegui abrir o Catálogo Interno.";
    const w = window.open(r.url, "_blank");
    if (!w && !(window as unknown as { __BIG_TRICOT_DESKTOP__?: boolean }).__BIG_TRICOT_DESKTOP__) window.location.assign(r.url);
    return "";
  } catch (e) { return (e as Error).message || "Não consegui abrir o Catálogo Interno."; }
}
