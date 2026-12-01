import { Hono } from "hono";
import type { Env } from "../index";
import { usuarioLogado } from "../sessao";

// DIAGNÓSTICO DE ACESSOS DAS LOJAS (cliente e representante) — SÓ LEITURA, só Master.
// Passo 1 da padronização "CNPJ + senha": mostra quem tem CNPJ utilizável, quem está sem,
// repetido ou com tamanho estranho, e quem já tem senha. NÃO altera nenhum dado nem login.
export const acessosLoja = new Hono<{ Bindings: Env }>();

const dig = (s: unknown) => String(s ?? "").replace(/\D+/g, "");

// Situação do documento depois de normalizar (tirar pontuação; CNPJ de 13 dígitos perdeu o zero à esquerda).
//  ok = 11 (CPF) ou 14 (CNPJ) · ajustavel = 13 dígitos (completa com zero) · invalido = outro tamanho · sem = vazio
export function normalizarDoc(raw: unknown): { doc: string; situacao: "ok" | "ajustavel" | "invalido" | "sem"; tipo: "CNPJ" | "CPF" | "" } {
  const d = dig(raw);
  if (!d) return { doc: "", situacao: "sem", tipo: "" };
  if (d.length === 14) return { doc: d, situacao: "ok", tipo: "CNPJ" };
  if (d.length === 11) return { doc: d, situacao: "ok", tipo: "CPF" };
  if (d.length === 13) return { doc: d.padStart(14, "0"), situacao: "ajustavel", tipo: "CNPJ" };
  return { doc: d, situacao: "invalido", tipo: "" };
}

acessosLoja.get("/diagnostico", async (c) => {
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "sessao_invalida", relogar: true }, 401);
  if (!u.admin) return c.json({ error: "so_master", msg: "Só o Master vê o diagnóstico de acessos." }, 403);

  const cli = (await c.env.DB.prepare(
    "SELECT id, nome, cnpj, codigo_erp, COALESCE(bloqueado,0) AS bloqueado, COALESCE(loja_status,'') AS loja_status, " +
    "CASE WHEN COALESCE(senha_hash,'') <> '' THEN 1 ELSE 0 END AS tem_senha, representante, uf FROM clientes ORDER BY nome"
  ).all<{ id: string; nome: string | null; cnpj: string | null; codigo_erp: string | null; bloqueado: number; loja_status: string; tem_senha: number; representante: string | null; uf: string | null }>()).results;

  const reps = (await c.env.DB.prepare(
    "SELECT id, nome, email, documento, codigo_erp, COALESCE(ativo,1) AS ativo, " +
    "CASE WHEN COALESCE(senha_hash,'') <> '' THEN 1 ELSE 0 END AS tem_senha FROM representantes ORDER BY nome"
  ).all<{ id: string; nome: string; email: string | null; documento: string | null; codigo_erp: string | null; ativo: number; tem_senha: number }>()).results;

  // Último acesso = sessão mais recente (as sessões duram 30 dias → só enxerga o último mês).
  const sess = (await c.env.DB.prepare("SELECT tipo, ref, MAX(criado_em) AS ultimo FROM loja_sessoes GROUP BY tipo, ref").all<{ tipo: string; ref: string; ultimo: string | null }>().catch(() => ({ results: [] as { tipo: string; ref: string; ultimo: string | null }[] }))).results;
  const ultCli = new Map<string, string>(), ultRep = new Map<string, string>();
  for (const s of sess) { if (!s.ultimo) continue; (s.tipo === "rep" ? ultRep : ultCli).set(s.tipo === "rep" ? s.ref : dig(s.ref), s.ultimo); }

  // Repetições pelo documento já normalizado.
  const contCli = new Map<string, number>(), contRep = new Map<string, number>();
  const nCli = cli.map((x) => ({ x, n: normalizarDoc(x.cnpj) }));
  const nRep = reps.map((x) => ({ x, n: normalizarDoc(x.documento) }));
  for (const { n } of nCli) if (n.doc) contCli.set(n.doc, (contCli.get(n.doc) || 0) + 1);
  for (const { n } of nRep) if (n.doc) contRep.set(n.doc, (contRep.get(n.doc) || 0) + 1);
  const docsCli = new Set(contCli.keys());

  const clientes = nCli.map(({ x, n }) => ({
    id: x.id, codigo_erp: x.codigo_erp || "", nome: x.nome || "", cnpj_original: x.cnpj || "", cnpj: n.doc, tipo_doc: n.tipo,
    doc_situacao: n.situacao, repetido: !!n.doc && (contCli.get(n.doc) || 0) > 1,
    tem_senha: !!x.tem_senha, bloqueado: !!x.bloqueado, loja_status: x.loja_status, representante: x.representante || "", uf: x.uf || "",
    ultimo_acesso: ultCli.get(n.doc) || null,
  }));
  const representantes = nRep.map(({ x, n }) => ({
    id: x.id, codigo_erp: x.codigo_erp || "", nome: x.nome, email: x.email || "", cnpj_original: x.documento || "", cnpj: n.doc, tipo_doc: n.tipo,
    doc_situacao: n.situacao, repetido: !!n.doc && (contRep.get(n.doc) || 0) > 1, tambem_cliente: !!n.doc && docsCli.has(n.doc),
    tem_senha: !!x.tem_senha, ativo: !!x.ativo, ultimo_acesso: ultRep.get(x.id) || null,
  }));

  const conta = <T,>(l: T[], f: (t: T) => boolean) => l.filter(f).length;
  const cliErp = clientes.filter((x) => x.codigo_erp);
  return c.json({
    resumo: {
      clientes: { total: clientes.length, com_codigo_syntech: cliErp.length, sem_documento: conta(clientes, (x) => x.doc_situacao === "sem"), sem_documento_com_syntech: conta(cliErp, (x) => x.doc_situacao === "sem"),
        ajustaveis: conta(clientes, (x) => x.doc_situacao === "ajustavel"), invalidos: conta(clientes, (x) => x.doc_situacao === "invalido"), repetidos: conta(clientes, (x) => x.repetido), com_senha: conta(clientes, (x) => x.tem_senha) },
      representantes: { total: representantes.length, ativos: conta(representantes, (x) => x.ativo), ativos_sem_documento: conta(representantes, (x) => x.ativo && x.doc_situacao === "sem"),
        ajustaveis: conta(representantes, (x) => x.doc_situacao === "ajustavel"), invalidos: conta(representantes, (x) => x.doc_situacao === "invalido"), repetidos: conta(representantes, (x) => x.repetido), com_senha: conta(representantes, (x) => x.tem_senha) },
    },
    clientes, representantes,
  });
});
