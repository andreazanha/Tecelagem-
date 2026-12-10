// Cadastro COMPLETO do cliente que vem do Syntech (a ponte só LÊ lá).
// Regra de atualização de cada campo:
//   - valor vazio vindo do Syntech nunca apaga o que já existe;
//   - preenche quando o campo está vazio aqui;
//   - atualiza quando o valor daqui ainda é o que veio do Syntech da outra vez (ninguém editou à mão).
import type { Env } from "./index";

export type EnderecoErp = { endereco?: string; numero?: string; complemento?: string; bairro?: string; cep?: string; cidade?: string; uf?: string };
type Dados = Record<string, string> & { entrega?: never };
type Linha = Record<string, unknown> & { entrega?: EnderecoErp; cobranca?: EnderecoErp };

const CAMPOS = ["razao_social", "fantasia", "inscricao_estadual", "contato", "email", "telefone", "whatsapp", "cep", "endereco", "numero", "complemento", "bairro", "cidade", "uf"] as const;
const txt = (v: unknown) => String(v ?? "").trim();
const limpo = (campo: string, v: unknown) => {
  const s = txt(v);
  if (campo === "numero" && s === "0") return "";
  if (campo === "uf") return s.toUpperCase().slice(0, 2);
  return s;
};
const igual = (campo: string, a: string, b: string) =>
  campo === "telefone" || campo === "whatsapp" || campo === "cep" ? a.replace(/\D/g, "") === b.replace(/\D/g, "") : a === b;

function soPreenchidos(o: unknown): Record<string, string> {
  const r: Record<string, string> = {};
  for (const [k, v] of Object.entries((o || {}) as Record<string, unknown>)) if (txt(v) && txt(v) !== "0") r[k] = txt(v);
  return r;
}

/** Lê o que existe uma vez só e devolve a função que gera as gravações de cada cliente. */
export async function prepararCadastroErp(env: Env) {
  const atuais = new Map<string, Record<string, unknown>>();
  const anteriores = new Map<string, Record<string, unknown>>();
  const { results: cl } = await env.DB.prepare(`SELECT id, ${CAMPOS.join(", ")} FROM clientes`).all<Record<string, unknown>>();
  for (const r of cl) atuais.set(String(r.id), r);
  const { results: es } = await env.DB.prepare("SELECT cliente_id, dados FROM cliente_erp").all<{ cliente_id: string; dados: string }>();
  for (const r of es) { try { anteriores.set(r.cliente_id, JSON.parse(r.dados)); } catch { /* ignora */ } }

  return (clienteId: string, codigo: string, linha: unknown, fones: { whatsapp: string; telefone: string }): D1PreparedStatement[] => {
    const r = linha as Linha;
    const completo = "endereco" in r; // ponte antiga manda só o resumo: não há cadastro para guardar
    const vindo: Dados = {} as Dados;
    for (const campo of CAMPOS) {
      const v = limpo(campo, campo === "razao_social" ? (completo ? r.nome : "") : campo === "telefone" ? fones.telefone : campo === "whatsapp" ? fones.whatsapp : campo === "inscricao_estadual" ? r.inscricao_estadual || r.ie : r[campo]);
      if (v) vindo[campo] = v;
    }
    const antes = (anteriores.get(clienteId) || {}) as Record<string, unknown>;
    const aqui = atuais.get(clienteId) || {};
    const sets: string[] = [], binds: unknown[] = [];
    for (const campo of CAMPOS) {
      const novo = vindo[campo];
      if (!novo) continue;
      const atual = txt(aqui[campo]), anterior = txt(antes[campo]);
      if (!atual || (anterior && igual(campo, atual, anterior) && !igual(campo, atual, novo))) { sets.push(`${campo}=?`); binds.push(novo); }
    }
    const out: D1PreparedStatement[] = [];
    if (sets.length) out.push(env.DB.prepare(`UPDATE clientes SET ${sets.join(", ")} WHERE id=?`).bind(...binds, clienteId));
    if (completo) {
      const dados = JSON.stringify({
        ...antes, ...vindo,
        entrega: { ...((antes.entrega as object) || {}), ...soPreenchidos(r.entrega) },
        cobranca: { ...((antes.cobranca as object) || {}), ...soPreenchidos(r.cobranca) },
      });
      if (dados !== JSON.stringify(antes)) out.push(env.DB.prepare(
        "INSERT INTO cliente_erp (cliente_id, codigo, dados, atualizado_em) VALUES (?,?,?,datetime('now')) ON CONFLICT(cliente_id) DO UPDATE SET codigo=excluded.codigo, dados=excluded.dados, atualizado_em=datetime('now')"
      ).bind(clienteId, codigo || null, dados));
    }
    return out;
  };
}

export function enderecoEmLinha(e: EnderecoErp | undefined | null): string {
  if (!e || !txt(e.endereco)) return "";
  return [[e.endereco, e.numero].map(txt).filter((x) => x && x !== "0").join(", "), txt(e.complemento), txt(e.bairro), [e.cidade, e.uf].map(txt).filter(Boolean).join("/"), txt(e.cep) && "CEP " + txt(e.cep)].filter(Boolean).join(" · ");
}
