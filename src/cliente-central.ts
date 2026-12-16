// CENTRAL DO CLIENTE — rotas da ficha nova do cliente (Comercial > Clientes > ficha).
// Reaproveita: a fonte única do histórico de compras (historico-compras.ts), as conversas do Atendimento (atend_conversas),
// a gestão de acessos das lojas (acessos-loja.ts, que continua sendo quem grava senha/bloqueio) e as funções do sistema (permissoes.ts).
// Só leitura do Syntech. Observações e histórico de alterações são as ÚNICAS tabelas novas.
import type { Hono, Context } from "hono";
import type { Env } from "./index";
import { comprasDoCliente } from "./historico-compras";
import { capacidades } from "./central-perm";
import { permissoesDoUsuario, exigirFuncaoRigida } from "./permissoes";
import { usuarioLogado } from "./sessao";

const dig = (s: unknown) => String(s ?? "").replace(/\D/g, "");
const hoje = () => new Date().toISOString().slice(0, 10);

// Campos do cadastro que a ficha pode editar (nome do campo no banco → rótulo no histórico). Código do Syntech NUNCA entra aqui.
export const CAMPOS_EDITAVEIS: Record<string, string> = {
  nome: "Nome", razao_social: "Razão social", fantasia: "Nome fantasia", cnpj: "CNPJ", inscricao_estadual: "Inscrição estadual",
  contato: "Responsável", telefone: "Telefone", whatsapp: "WhatsApp", email: "E-mail", instagram: "Instagram", nascimento: "Nascimento",
  cep: "CEP", endereco: "Logradouro", numero: "Número", complemento: "Complemento", bairro: "Bairro", cidade: "Cidade", uf: "UF",
  representante: "Representante", loja_regiao: "Tabela de preços",
};

type Perfil = { admin: boolean; editar: boolean; observacoes: boolean; acessos: boolean; valores: boolean; financeiro: boolean };

// Quem pode o quê. As 3 funções novas nascem SÓ para o Master (mesma regra rígida das contas de usuário).
export async function perfilDoCliente(c: Context): Promise<{ u: { id: string; nome: string; admin: boolean }; p: Perfil } | null> {
  const env = c.env as Env;
  const u = await usuarioLogado(env, c);
  if (!u) return null;
  const perms = u.admin ? null : await permissoesDoUsuario(env, u.id);
  const rigida = (k: string) => u.admin || !!(perms && perms.configurado && perms.funcoes.has(k));
  const cap = (await capacidades(c))?.cap;
  return { u, p: { admin: !!u.admin, editar: rigida("clientes.editar"), observacoes: rigida("clientes.observacoes"), acessos: rigida("clientes.acessos"), valores: !!cap?.valores, financeiro: !!cap?.financeiro } };
}

export async function registrarAlteracoes(env: Env, clienteId: string, antes: Record<string, unknown>, depois: Record<string, unknown>, u: { id: string; nome: string }) {
  for (const [campo, rotulo] of Object.entries(CAMPOS_EDITAVEIS)) {
    if (!(campo in depois)) continue;
    const a = String(antes[campo] ?? "").trim(), b = String(depois[campo] ?? "").trim();
    if (a === b) continue;
    await env.DB.prepare("INSERT INTO cliente_historico (id, cliente_id, campo, de, para, usuario_id, usuario_nome) VALUES (?,?,?,?,?,?,?)")
      .bind(crypto.randomUUID(), clienteId, rotulo, a, b, u.id, u.nome).run().catch(() => {});
  }
}

export function registrarCentral(r: Hono<{ Bindings: Env }>) {
  // Ficha completa. Cada bloco só vem se a pessoa tem permissão (o servidor decide, não o navegador).
  r.get("/:id/central", async (c) => {
    const pf = await perfilDoCliente(c);
    if (!pf) return c.json({ error: "nao_autenticado", relogar: true }, 401);
    const { p } = pf;
    const cli = await c.env.DB.prepare(
      `SELECT id, nome, razao_social, fantasia, cnpj, inscricao_estadual, contato, telefone, whatsapp, email, instagram, nascimento, cep, endereco, numero, complemento, bairro,
              cidade, uf, representante, rep_codigo, vendedor_interno, loja_regiao, loja_cod_prazo, loja_prazos, COALESCE(loja_status,'') AS loja_status, COALESCE(bloqueado,0) AS bloqueado,
              COALESCE(codigo_erp,'') AS codigo_erp, origem, cnpj_situacao, cnpj_checado_em, created_at, ultima_compra, ultimo_faturamento, COALESCE(observacao,'') AS observacao,
              CASE WHEN COALESCE(senha_hash,'') <> '' THEN 1 ELSE 0 END AS tem_senha, COALESCE(senha_temporaria,0) AS senha_temporaria, senha_atualizada_em
         FROM clientes WHERE id=?`
    ).bind(c.req.param("id")).first<Record<string, unknown>>();
    if (!cli) return c.json({ error: "cliente_nao_encontrado" }, 404);
    const codErp = String(cli.codigo_erp || "");
    const doc = dig(cli.cnpj);

    // PEDIDOS + INDICADORES: mesma fonte única de sempre
    const todas = await comprasDoCliente(c.env, { codigo: codErp, cnpj: cli.cnpj });
    const emAndamento = (s: string) => s !== "Faturado" && s !== "Cancelado";
    const validas = todas.filter((x) => x.situacao !== "Cancelado");
    const total = validas.reduce((s, x) => s + x.valor, 0);
    const ultima = validas.find((x) => x.data_compra)?.data_compra || "";
    const dias = ultima ? Math.max(0, Math.floor((Date.parse(hoje()) - Date.parse(ultima)) / 864e5)) : null;
    // sem nenhum pedido E sem código do Syntech: o histórico pode só não ter sido sincronizado → "sem dados", nunca zero
    const semBase = !todas.length && !codErp && doc.length < 11;
    const indicadores = {
      disponivel: !semBase,
      total: p.valores ? total : null, pedidos: validas.length, ticket: p.valores && validas.length ? total / validas.length : null,
      ultima: ultima || null, em_andamento: todas.filter((x) => emAndamento(x.situacao)).length, dias_sem_comprar: dias,
      valores_ocultos: !p.valores,
    };
    const pedidos = todas.map(({ itens: _i, ...resto }) => (p.valores ? resto : { ...resto, valor: null }));

    // ATENDIMENTOS: conversas do CRM ligadas ao cliente (só leitura; quem abre/continua é o fluxo que já existe)
    const { results: conversas } = await c.env.DB.prepare(
      `SELECT id, nome, setor, estado, responsavel, telefone, ultima_in_em, ultima_out_em, atualizado_em FROM atend_conversas
        WHERE cliente_id=? OR (?<>'' AND REPLACE(REPLACE(REPLACE(COALESCE(cnpj,''),'.',''),'/',''),'-','')=?)
        ORDER BY atualizado_em DESC LIMIT 20`
    ).bind(cli.id, doc.length >= 11 ? doc : "", doc).all<Record<string, unknown>>().catch(() => ({ results: [] as Record<string, unknown>[] }));

    // ACESSOS: só leitura do que a Gestão de Acessos já guarda. Nunca devolve senha nem hash.
    let acessos: Record<string, unknown> | null = null;
    if (p.acessos) {
      const sess = await c.env.DB.prepare("SELECT MAX(criado_em) AS ultimo FROM loja_sessoes WHERE tipo='cliente' AND LTRIM(ref,'0')=LTRIM(?,'0')").bind(doc).first<{ ultimo: string | null }>().catch(() => null);
      acessos = {
        tem_senha: !!cli.tem_senha, senha_temporaria: !!cli.senha_temporaria, senha_atualizada_em: cli.senha_atualizada_em || null, bloqueado: !!cli.bloqueado,
        loja_status: cli.loja_status, ultimo_acesso: sess?.ultimo || null, tabela_precos: cli.loja_regiao || null, prazos: cli.loja_prazos || cli.loja_cod_prazo || "",
        documento_ok: doc.length === 11 || doc.length === 14 || doc.length === 13,
      };
    }
    // Condição de pagamento por extenso
    const codsPrazo = String(cli.loja_prazos || cli.loja_cod_prazo || "").split(",").map((x) => x.trim()).filter(Boolean);
    let condicao = "";
    if (codsPrazo.length) {
      const { results } = await c.env.DB.prepare(`SELECT descricao FROM erp_prazos WHERE codigo IN (${codsPrazo.map(() => "?").join(",")})`).bind(...codsPrazo).all<{ descricao: string }>().catch(() => ({ results: [] as { descricao: string }[] }));
      condicao = (results || []).map((x) => x.descricao).join(" · ");
    }
    const vend = cli.vendedor_interno ? await c.env.DB.prepare("SELECT nome FROM usuarios WHERE id=?").bind(cli.vendedor_interno).first<{ nome: string }>().catch(() => null) : null;

    // FINANCEIRO: só o que existe. Títulos/vencimentos do Syntech ainda NÃO são sincronizados.
    const financeiro = p.financeiro ? {
      titulos_sincronizados: false,
      aviso: "Títulos, vencimentos e baixas do Syntech ainda não são sincronizados para o sistema.",
      formas: [...new Set(todas.map((x) => x.forma).filter(Boolean))],
      faturado_total: p.valores ? validas.filter((x) => x.situacao === "Faturado").reduce((s, x) => s + x.valor, 0) : null,
      notas: todas.filter((x) => x.data_nf).slice(0, 30).map((x) => ({ numero: x.numero, data_nf: x.data_nf, valor: p.valores ? x.valor : null, forma: x.forma })),
    } : null;

    const { senha_hash: _s, tem_senha: _t, senha_temporaria: _st, senha_atualizada_em: _sa, loja_prazos: _lp, ...cadastro } = cli as Record<string, unknown>;
    return c.json({
      cap: { editar: p.editar, observacoes: p.observacoes, acessos: p.acessos, valores: p.valores, financeiro: p.financeiro },
      cadastro: { ...cadastro, observacao: p.observacoes ? cli.observacao : "", condicao_pagamento: condicao, carteira: vend?.nome || "" },
      indicadores, pedidos, conversas: conversas || [], acessos, financeiro,
    });
  });

  r.get("/:id/notas", async (c) => {
    const g = await exigirFuncaoRigida(c, "clientes.observacoes"); if ("erro" in g) return g.erro;
    const { results } = await c.env.DB.prepare("SELECT id, texto, usuario_nome, criado_em FROM cliente_notas WHERE cliente_id=? ORDER BY criado_em DESC, rowid DESC LIMIT 300").bind(c.req.param("id")).all();
    const { results: hist } = await c.env.DB.prepare("SELECT campo, de, para, usuario_nome, criado_em FROM cliente_historico WHERE cliente_id=? ORDER BY criado_em DESC, rowid DESC LIMIT 200").bind(c.req.param("id")).all();
    return c.json({ notas: results || [], historico: hist || [] });
  });

  r.post("/:id/notas", async (c) => {
    const g = await exigirFuncaoRigida(c, "clientes.observacoes"); if ("erro" in g) return g.erro;
    const b = await c.req.json<{ texto?: string }>().catch(() => ({} as { texto?: string }));
    const texto = String(b.texto || "").trim();
    if (!texto) return c.json({ error: "texto_vazio" }, 400);
    if (texto.length > 4000) return c.json({ error: "texto_longo" }, 400);
    const existe = await c.env.DB.prepare("SELECT 1 AS x FROM clientes WHERE id=?").bind(c.req.param("id")).first();
    if (!existe) return c.json({ error: "cliente_nao_encontrado" }, 404);
    await c.env.DB.prepare("INSERT INTO cliente_notas (id, cliente_id, texto, usuario_id, usuario_nome) VALUES (?,?,?,?,?)")
      .bind(crypto.randomUUID(), c.req.param("id"), texto, g.u.id, g.u.nome).run();
    return c.json({ ok: true });
  });
}
