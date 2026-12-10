// ENVIO PARCIAL POR COR E TAMANHO (docs/14): cada LINHA do pedido (cor + modelo + peça + tamanho)
// pode seguir sozinha — ex.: só a almofada de uma cor, ou só a peseira.
// O rótulo gravado em producao_envios.rotulo é a chave da linha. Rótulo SEM o separador é um envio
// antigo, de COR INTEIRA, e continua valendo.
import { agrupar, juntarCapaAlmofadaBlocos, type Catalogo, type ItemBase } from "./classificar";

const SEP = "¦";
const limpa = (s: unknown) => String(s ?? "").split(SEP).join(" ").trim();

export function chaveLinha(cor: string, modelo: string, tipo: string, tamanho: string, tassel?: boolean): string {
  // Capa e almofada do mesmo tamanho são a mesma peça na máquina: a chave não distingue.
  return [cor, modelo, tipo === "Capa" ? "Almofada" : tipo, tamanho, tassel ? "1" : "0"].map(limpa).join(SEP);
}

export const ehRotuloDeLinha = (rotulo: string) => rotulo.includes(SEP);
export const corDoRotulo = (rotulo: string) => rotulo.split(SEP)[0];

// Explosão: a chave leva o pedido original no fim ("…¦@1001").
const MARCA = SEP + "@";
export const comOrigem = (chave: string, origem: string) => (origem ? chave + MARCA + limpa(origem) : chave);
export const baseDaChave = (chave: string) => chave.split(MARCA)[0];
export const origemDaChave = (chave: string) => chave.split(MARCA)[1] || "";

// "AREIA · Almofada 50X50" (para telas e mensagens).
export function nomeDoRotulo(rotulo: string): string {
  if (!ehRotuloDeLinha(rotulo)) return rotulo;
  const [cor, , tipo, tamanho, tassel] = rotulo.split(SEP);
  const origem = origemDaChave(rotulo);
  const peca = [tipo, tamanho].filter(Boolean).join(" ");
  return [cor, peca].filter(Boolean).join(" · ") + (tassel === "1" ? " com tassel" : "") + (origem ? " · ped. " + origem : "");
}

// Chave da linha a que um item cru do pedido pertence (mesma classificação da tela).
export function chaveDoItem(it: ItemBase, cat: Catalogo): string {
  const b = juntarCapaAlmofadaBlocos(agrupar([it], cat))[0];
  const s = b?.sizes[0];
  return b && s ? chaveLinha(b.cor, b.modelo, s.tipo, s.tamanho, s.tassel) : "";
}

// Onde está uma linha: pelo envio dela; senão pelo envio antigo da cor inteira; senão com o mestre.
export const localDaLinha = (loc: Map<string, string>, cor: string, chave: string, mestre: string) =>
  loc.get(chave) || loc.get(cor) || mestre;
