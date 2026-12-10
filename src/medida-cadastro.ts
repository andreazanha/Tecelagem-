// Medida de um código de tamanho lendo o espelho do Syntech (regra de src/nomes-produto). Só leitura.
import type { Env } from "./index";
import { ehMedida, medidaDe, medidasPorCodigo, type TamanhoErp } from "./nomes-produto";

const lista = (j: string | null | undefined): TamanhoErp[] => { try { const a = JSON.parse(j || "[]"); return Array.isArray(a) ? a : []; } catch { return []; } };

export async function medidaNoCadastro(env: Env, ref: string, codigo: string): Promise<string> {
  const p = await env.DB.prepare("SELECT tamanhos FROM erp_produtos WHERE upper(ref)=upper(?) LIMIT 1").bind(ref).first<{ tamanhos: string | null }>().catch(() => null);
  const proprios = lista(p?.tamanhos);
  const direta = medidaDe(proprios, codigo);
  if (!codigo || ehMedida(direta)) return direta;
  // o cadastro do produto só tem o código (ex.: 9EP): usa o que o resto do cadastro diz desse código
  const { results } = await env.DB.prepare("SELECT tamanhos FROM erp_produtos WHERE instr(upper(tamanhos), upper(?)) > 0").bind(`"${codigo}"`).all<{ tamanhos: string | null }>().catch(() => ({ results: [] as { tamanhos: string | null }[] }));
  return medidaDe(proprios, codigo, medidasPorCodigo((results || []).map((r) => lista(r.tamanhos))));
}
