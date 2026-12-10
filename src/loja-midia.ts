// GALERIA DO CATÁLOGO (tabela loja_midia): várias fotos e vídeos por produto, ligados ou não a uma cor.
// Fotos: url = arquivo ORIGINAL como foi enviado (usado no zoom); media = cópia da tela do produto; mini = vitrine.
// Regra: produto sem galeria publicada fica como antes. Com galeria, ela vale: a primeira foto geral visível é a capa,
// o primeiro vídeo geral visível é o vídeo (sem vídeo na galeria = sem vídeo). Foto de uma cor nunca vira de outra.
// As amostras de cor (bolinhas) continuam em loja_imagem. Nada aqui toca em código, preço ou estoque.
import type { Env } from "./index";

export const MAX_FOTOS = 30, MAX_VIDEOS = 3;
export type Midia = { cor: string; tipo: "foto" | "video"; url: string; media: string; mini: string; oculta: boolean; enq?: string };
type Linha = { modelo: string; cor: string; tipo: string; url: string; media: string | null; mini: string | null; oculta: number; enq: string | null };

const deLinha = (l: Linha): Midia => ({ cor: l.cor || "", tipo: l.tipo === "video" ? "video" : "foto", url: l.url, media: l.media || "", mini: l.mini || "", oculta: !!l.oculta, enq: l.enq || "" });

export async function midiasDoProduto(env: Env, modelo: string): Promise<Midia[]> {
  const { results } = await env.DB.prepare("SELECT modelo, cor, tipo, url, media, mini, oculta, enq FROM loja_midia WHERE modelo=? ORDER BY ordem").bind(modelo).all<Linha>();
  return (results || []).map(deLinha);
}

// O que vai para a loja: p.midias (só as visíveis), p.foto (capa) e p.video.
export async function aplicarMidias(env: Env, prods: Record<string, unknown>[]): Promise<void> {
  const { results } = await env.DB.prepare("SELECT modelo, cor, tipo, url, media, mini, oculta, enq FROM loja_midia ORDER BY modelo, ordem").all<Linha>();
  if (!results?.length) return;
  const por = new Map<string, Midia[]>();
  for (const l of results) (por.get(l.modelo) || por.set(l.modelo, []).get(l.modelo)!).push(deLinha(l));
  for (const p of prods) {
    const lista = por.get(String(p.id || ""));
    if (!lista) continue;
    const vis = lista.filter((m) => !m.oculta);
    p.midias = vis.map((m) => ({ c: m.cor, t: m.tipo === "video" ? "v" : "f", u: m.url, ...(m.media ? { m: m.media } : {}), ...(m.mini ? { s: m.mini } : {}), ...(m.enq ? { q: 1 } : {}) }));
    const capa = vis.find((m) => m.tipo === "foto" && !m.cor);
    if (capa) { p.foto = capa.media || capa.url; if (capa.mini) p.fotoMini = capa.mini; if (capa.enq) p.fotoEnc = true; } // vitrine usa a cópia leve
    p.video = vis.find((m) => m.tipo === "video" && !m.cor)?.url || "";
  }
}

const urlOk = (u: string) => u.length <= 600 && /^https?:\/\/[^\s"'<>\\]+$/i.test(u);

// Confere e normaliza o que veio do painel. Devolve a lista pronta ou a mensagem de erro.
export function validarMidias(bruto: unknown): { itens: Midia[] } | { erro: string } {
  if (!Array.isArray(bruto)) return { erro: "Lista de fotos inválida." };
  const itens: Midia[] = [];
  for (const x of bruto as Record<string, unknown>[]) {
    const tipo = x?.tipo === "video" ? "video" : "foto";
    const url = String(x?.url || "").trim(), media = String(x?.media || "").trim(), mini = String(x?.mini || "").trim();
    const cor = String(x?.cor || "").trim();
    if (!urlOk(url) || (media && !urlOk(media)) || (mini && !urlOk(mini))) return { erro: "Há um endereço de foto ou vídeo inválido (precisa começar com https://)." };
    if (cor.length > 80 || /["'<>\\]/.test(cor)) return { erro: "Cor inválida." };
    const enq = String(x?.enq || "").trim();
    if (enq && !/^\d(\.\d{1,4})?(,[01](\.\d{1,4})?){2}$/.test(enq)) return { erro: "Ajuste de foto inválido." };
    itens.push({ cor, tipo, url, media: tipo === "foto" ? media : "", mini, oculta: !!x?.oculta, enq: tipo === "foto" && media ? enq : "" });
  }
  if (itens.filter((i) => i.tipo === "foto").length > MAX_FOTOS) return { erro: `São no máximo ${MAX_FOTOS} fotos por produto.` };
  if (itens.filter((i) => i.tipo === "video").length > MAX_VIDEOS) return { erro: `São no máximo ${MAX_VIDEOS} vídeos por produto.` };
  return { itens };
}

// Publica a galeria inteira do produto (troca tudo de uma vez). Lista vazia = volta ao automático.
export async function publicarMidias(env: Env, modelo: string, itens: Midia[], por: string): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM loja_midia WHERE modelo=?").bind(modelo),
    ...itens.map((m, i) => env.DB.prepare("INSERT INTO loja_midia (id, modelo, cor, tipo, url, media, mini, ordem, oculta, por, enq) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
      .bind(crypto.randomUUID(), modelo, m.cor, m.tipo, m.url, m.media || null, m.mini || null, i, m.oculta ? 1 : 0, por, m.enq || null)),
  ]);
}
