// Abre o Catálogo Interno AO LADO do sistema (dá para ler o CRM/WhatsApp e montar o pedido na mesma tela).
// Gera o link de uso único; quem desenha o painel é o componente CatalogoLado. Devolve "" se abriu, ou a mensagem de erro.
import { api } from "../api";

export const EV_CATALOGO_LADO = "bigtricot:catalogo-lado";
export const catalogoLado = { aberto: false };
const avisar = (url: string) => window.dispatchEvent(new CustomEvent(EV_CATALOGO_LADO, { detail: { url } }));

let pedindo: Promise<string> | null = null;
export function abrirCatalogoInterno(): Promise<string> {
  if (catalogoLado.aberto) { avisar(""); return Promise.resolve(""); } // já aberto: só mostra de novo, sem perder o que estava na tela
  pedindo ??= (async () => {
    try {
      const r = await api.catalogoInternoLancar();
      if (!r.ok || !r.url) return r.error === "sem_permissao" ? "Você não tem permissão para criar pedidos." : "Não consegui abrir o Catálogo Interno.";
      avisar(r.url);
      return "";
    } catch (e) { return (e as Error).message || "Não consegui abrir o Catálogo Interno."; }
  })().finally(() => { pedindo = null; });
  return pedindo;
}
