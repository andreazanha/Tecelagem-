// Cache em MEMÓRIA da última resposta de cada tela (por usuário). Ao voltar para uma tela, ela já abre com
// o que tinha da última vez e atualiza em seguida — some o "branco" / "Carregando…" ao trocar de tela.
// Não grava nada em disco nem no servidor; some ao recarregar a página.
import { getUser } from "./auth";

const mem = new Map<string, unknown>();
const k = (chave: string) => (getUser()?.id || "anon") + "|" + chave;

export function lerCache<T>(chave: string): T | undefined {
  return mem.get(k(chave)) as T | undefined;
}
export function gravarCache<T>(chave: string, valor: T): void {
  mem.set(k(chave), valor);
}
/** Esquece tudo (usado ao sair por inatividade: o próximo usuário não herda dados do anterior). */
export function limparCache(): void {
  mem.clear();
}
