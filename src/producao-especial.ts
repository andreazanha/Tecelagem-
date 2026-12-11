// Modelo FORA DE LINHA não é produzido nem reposto sem autorização. Quem tem "liberar" na Gestão de Catálogos
// pode autorizar a produção especial, confirmando na tela; fica anotado na observação quem autorizou.
import type { Env } from "./index";
import { refsForaDeLinha } from "./catalogo-regras";
import { temFuncaoPessoal } from "./permissoes";

export async function travaForaDeLinha(env: Env, usuario: { id: string; nome?: string | null }, refs: string[], autorizar: boolean):
  Promise<{ recusa: { error: "fora_de_linha"; erro: "fora_de_linha"; msg: string; pode_autorizar: boolean } } | { nota: string }> {
  const fora = new Set(await refsForaDeLinha(env));
  const quais = [...new Set(refs.map((r) => String(r || "").trim()).filter((r) => fora.has(r.toLowerCase())))];
  if (!quais.length) return { nota: "" };
  const pode = await temFuncaoPessoal(env, usuario.id, "catalogo.liberar");
  if (pode && autorizar) return { nota: `Produção especial de fora de linha (${quais.join(", ")}) autorizada por ${usuario.nome || usuario.id}.` };
  return { recusa: { error: "fora_de_linha", erro: "fora_de_linha", pode_autorizar: pode,
    msg: `${quais.join(", ")}: fora de linha. Não se produz nem se repõe sem autorização de produção especial.` } };
}
