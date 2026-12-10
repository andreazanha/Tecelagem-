// DEFEITO e RETRABALHO de pedido que usa o livro de saldos (migração 0294).
// A peça com defeito sai da Revisão e fica em 'retrabalho' no setor para onde voltou: NUNCA se cria peça nova no pedido.
// Perda definitiva = a mesma unidade volta a ser produzida do zero (reposição), então a Expedição continua esperando.
// Cada ação é UMA operação atômica; o registro com id único é a trava contra clique repetido.
import { Hono, type Context } from "hono";
import type { Env } from "../index";
import { exigirFuncao, exigirAlgumaFuncao } from "../permissoes";
import { instrucoesMover, idCurto, parcialV2Ativo, divergenciaAberta, pedidoNoLivro } from "../saldo-producao";
import { nomeDoRotulo } from "../parcial-linha";
import { mapaDeChaves, type PecaCod } from "../expedicao-livro";
import { calcularRomaneioLote, gravarPdfRomaneioLote } from "./romaneios";

export const retrabalho = new Hono<{ Bindings: Env }>();

const CADEIA = ["tecelagem", "passadoria", "corte", "costura", "revisao"];
const NOME: Record<string, string> = { tecelagem: "Tecelagem", passadoria: "Passadoria", corte: "Corte", costura: "Costura", revisao: "Revisão" };
const PAG: Record<string, string> = { remunerado: "Remunerado", sem: "Sem remuneração", pendente: "Aguardando o administrador" };
const CONGELADO = "As movimentações dos pedidos que usam o livro de saldos estão BLOQUEADAS temporariamente. Nada foi movido.";

type C = Context<{ Bindings: Env }>;
interface Pag { costureira?: string; remuneracao?: string; valor_unit?: number | string | null }
interface Escolha { costureira: string; remuneracao: string; valor: number | null }
const erro = (c: C, status: 400 | 403 | 404 | 409, error: string, msg: string) => c.json({ error, msg }, status);
const reqDe = (c: C, texto: string) => (c.req.header("x-req-id") || "").trim() || `auto|${texto}|${Math.floor(Date.now() / 5000)}`;
const reais = (v: number) => "R$ " + v.toFixed(2).replace(".", ",");

// Serviços/valor de um romaneio de retrabalho. 'remunerado' sem valor informado = valor ORIGINAL (o gravado no romaneio de origem).
async function calcular(env: Env, pedido_id: string, chave: string, qtd: number, remuneracao: string, valorUnit: number | null, originalId: string | null) {
  const calc = await calcularRomaneioLote(env, pedido_id, [{ chave, qtd }]);
  if (!calc) return null;
  let servicos = calc.servicos;
  if (originalId) {
    const o = await env.DB.prepare("SELECT servicos FROM romaneios_costura WHERE pedido_id=?").bind(originalId).first<{ servicos: string | null }>();
    const val = new Map<string, number>((JSON.parse(o?.servicos || "[]") as { nome: string; valorUnit: number }[]).map((s) => [s.nome, Number(s.valorUnit) || 0]));
    servicos = servicos.map((s) => { const v = val.get(s.nome) ?? s.valorUnit; return { ...s, valorUnit: v, total: v * s.qtd }; });
  }
  if (remuneracao !== "remunerado") servicos = servicos.map((s) => ({ ...s, valorUnit: 0, total: 0 }));
  else if (valorUnit !== null) servicos = [{ nome: "Retrabalho (valor autorizado)", agrupamento: "todas", qtd, valorUnit, total: Math.round(valorUnit * qtd * 100) / 100 }] as typeof servicos;
  const total = Math.round(servicos.reduce((s, x) => s + (Number(x.total) || 0), 0) * 100) / 100;
  return { ...calc, servicos, totalValor: total };
}

// Valida a escolha de pagamento. Valor específico só o administrador.
function lerPagamento(b: Pag, admin: boolean): ({ ok: true } & Escolha) | { ok: false; status: 400 | 403; error: string; msg: string } {
  const costureira = String(b.costureira || "").trim();
  if (!costureira) return { ok: false, status: 400, error: "sem_costureira", msg: "Escolha a costureira que vai refazer." };
  const remuneracao = String(b.remuneracao || "");
  if (!PAG[remuneracao]) return { ok: false, status: 400, error: "sem_remuneracao", msg: "Escolha: remunerado, sem remuneração ou aguardando o administrador." };
  const informado = b.valor_unit !== undefined && b.valor_unit !== null && String(b.valor_unit).trim() !== "";
  const valor = remuneracao === "remunerado" && informado ? Number(String(b.valor_unit).replace(",", ".")) : null;
  if (valor !== null && (!Number.isFinite(valor) || valor < 0)) return { ok: false, status: 400, error: "valor_invalido", msg: "Valor inválido." };
  if (valor !== null && !admin) return { ok: false, status: 403, error: "so_admin", msg: "Só o administrador pode informar um valor específico." };
  return { ok: true, costureira, remuneracao, valor };
}

// O romaneio original: o envio mais recente dessa linha (preferindo a mesma costureira).
async function originalDe(env: Env, pedido_id: string, parte: string, chave: string, costureira: string) {
  return (await env.DB.prepare(
    `SELECT l.romaneio_id, l.costureira FROM costura_lote l JOIN costura_lote_linha x ON x.lote_id=l.id
      WHERE l.pedido_id=? AND l.parte=? AND x.chave=? ORDER BY (l.costureira = ?) DESC, l.criado_em DESC LIMIT 1`
  ).bind(pedido_id, parte, chave, costureira).first<{ romaneio_id: string; costureira: string }>()) || null;
}

// Comandos do romaneio de retrabalho (entram no mesmo lote atômico da movimentação).
async function romaneioNovo(env: Env, o: Escolha & { defeito_id: string; pedido_id: string; parte: string; chave: string; qtd: number; quem: string; req: string }) {
  const orig = await originalDe(env, o.pedido_id, o.parte, o.chave, o.costureira);
  const calc = await calcular(env, o.pedido_id, o.chave, o.qtd, o.remuneracao, o.valor, orig?.romaneio_id || null);
  if (!calc) return null;
  const romId = `${o.pedido_id}~T${(await idCurto("r", `${o.defeito_id}|${o.req}`)).slice(2, 12)}`;
  const hoje = new Date().toISOString().slice(0, 10);
  const numero = `${calc.numero} · RETRABALHO`;
  const stmts = [
    env.DB.prepare("INSERT INTO retrabalho_romaneio (romaneio_id,defeito_id,pedido_id,costureira,qtd,remuneracao,valor_unit,original_romaneio_id) VALUES (?,?,?,?,?,?,?,?)")
      .bind(romId, o.defeito_id, o.pedido_id, o.costureira, o.qtd, o.remuneracao, o.valor, orig?.romaneio_id || null),
    env.DB.prepare("INSERT INTO romaneios_costura (pedido_id,numero,costureira,volumes,total_pecas,total_valor,data_saida,servicos,cliente,gerado_por) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .bind(romId, numero, o.costureira, null, o.qtd, calc.totalValor, hoje, JSON.stringify(calc.servicos), calc.ped.cliente_nome || null, o.quem),
  ];
  const pdf = () => gravarPdfRomaneioLote(env, romId, { ped: calc.ped, numero, prestador: o.costureira, rom: calc.rom, servicos: calc.servicos, totalValor: calc.totalValor, dataSaidaISO: hoje, geradoPor: o.quem }).catch(() => {});
  return { romId, stmts, pdf, valor: calc.totalValor };
}
type Romaneio = Awaited<ReturnType<typeof romaneioNovo>>;

const evento = (env: Env, id: string, defeito_id: string, pedido_id: string, tipo: string, texto: string, qtd: number | null, quem: string) =>
  env.DB.prepare("INSERT INTO defeito_evento (id,defeito_id,pedido_id,tipo,texto,qtd,usuario) VALUES (?,?,?,?,?,?,?)").bind(id, defeito_id, pedido_id, tipo, texto, qtd, quem);
const somaSaldo = (env: Env, defeito_id: string, setor: string, romaneio: string, reposicao: number, qtd: number) =>
  env.DB.prepare("INSERT INTO defeito_saldo (defeito_id,setor,romaneio_id,reposicao,qtd) VALUES (?,?,?,?,?) ON CONFLICT(defeito_id,setor,romaneio_id,reposicao) DO UPDATE SET qtd = qtd + excluded.qtd").bind(defeito_id, setor, romaneio, reposicao, qtd);
// a base recusa ficar negativo (CHECK): duas telas mexendo na mesma peça → o lote inteiro desfaz
const tiraSaldo = (env: Env, defeito_id: string, setor: string, romaneio: string, reposicao: number, qtd: number) =>
  env.DB.prepare("UPDATE defeito_saldo SET qtd = qtd - ? WHERE defeito_id=? AND setor=? AND romaneio_id=? AND reposicao=?").bind(qtd, defeito_id, setor, romaneio, reposicao);
// quando nada mais está em retrabalho, os códigos ficam liberados
const liberarCodigos = (env: Env, id: string) =>
  env.DB.prepare("UPDATE defeito_peca SET aberto=0 WHERE defeito_id=? AND NOT EXISTS (SELECT 1 FROM defeito_saldo WHERE defeito_id=? AND qtd>0)").bind(id, id);
// fecha o romaneio de retrabalho quando tudo dele voltou (ou foi dado como perdido)
const fecharRomaneio = (env: Env, romId: string, quem: string) => env.DB.prepare(
  `UPDATE romaneios_costura SET retornou=1, data_retorno_real=date('now'), retorno_em=datetime('now'), retorno_por=?, updated_at=datetime('now')
    WHERE pedido_id=? AND EXISTS (SELECT 1 FROM retrabalho_romaneio WHERE romaneio_id=? AND voltou + perdidas >= qtd)`).bind(quem, romId, romId);

// Troca o código físico de uma peça PERDIDA por um novo (mesmo produto, número seguinte): o antigo deixa de valer.
async function trocarCodigos(env: Env, pedido_id: string, defeito_id: string, codigos: string[]) {
  const stmts: D1PreparedStatement[] = [];
  if (!codigos.length) return stmts;
  const m = await env.DB.prepare("SELECT MAX(seq) AS s, SUM(CASE WHEN nivel='peca' THEN 1 ELSE 0 END) AS n FROM peca_codigo WHERE pedido_id=?").bind(pedido_id).first<{ s: number; n: number }>();
  let seq = Number(m?.s || 0), n = Number(m?.n || 0);
  for (const velho of codigos) {
    const p = await env.DB.prepare("SELECT * FROM peca_codigo WHERE codigo=? AND pedido_id=?").bind(velho, pedido_id).first<Record<string, string | number | null>>();
    if (!p) continue;
    const pref = velho.replace(/-\d+$/, "");
    let novo = "";
    do { novo = `${pref}-${String(++n).padStart(3, "0")}`; }
    while (await env.DB.prepare("SELECT 1 AS x FROM peca_codigo WHERE codigo=?1 UNION SELECT 1 FROM defeito_peca WHERE codigo=?1").bind(novo).first());
    stmts.push(env.DB.prepare("INSERT INTO peca_codigo (codigo, pedido_id, seq, produto, ref, cor, tamanho, tipo, kit, nivel, grupo) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
      .bind(novo, pedido_id, ++seq, p.produto, p.ref, p.cor, p.tamanho, p.tipo, p.kit, p.nivel, p.grupo));
    stmts.push(env.DB.prepare("DELETE FROM peca_codigo WHERE codigo=? AND pedido_id=?").bind(velho, pedido_id));
    stmts.push(env.DB.prepare("UPDATE defeito_peca SET aberto=0, substituto=? WHERE defeito_id=? AND codigo=?").bind(novo, defeito_id, velho));
  }
  return stmts;
}

async function parteLiberada(env: Env, pedido_id: string, parte: string): Promise<string> {
  if (!(await pedidoNoLivro(env, pedido_id, parte))) return "Este pedido ainda não usa o livro de saldos.";
  if (!(await parcialV2Ativo(env))) return CONGELADO;
  const m = await env.DB.prepare("SELECT COALESCE(bloqueado,0) AS b FROM producao WHERE pedido_id=? AND parte=?").bind(pedido_id, parte).first<{ b: number }>();
  if (!m) return "Pedido não encontrado.";
  return m.b ? "Este pedido está retido no PCP (cadeado)." : "";
}

// Lista (?setor= filtra onde as peças estão; ?pedido_id= traz também as encerradas, com histórico).
retrabalho.get("/", async (c) => {
  const env = c.env;
  const g = await exigirAlgumaFuncao(c, ["producao.defeito", "producao.iniciar", "producao.finalizar", "producao.enviar"]); if ("erro" in g) return g.erro;
  const setor = c.req.query("setor") || "", pedido = c.req.query("pedido_id") || "";
  const onde = pedido ? "d.pedido_id = ?1" : "EXISTS (SELECT 1 FROM defeito_saldo s WHERE s.defeito_id=d.id AND s.qtd>0 AND (?1='' OR s.setor=?1))";
  const { results } = await env.DB.prepare(
    `SELECT d.*, COALESCE(NULLIF(p.codigo_pai,''), p.numero_erp) AS numero, p.cliente_nome FROM defeito d JOIN pedidos p ON p.id=d.pedido_id WHERE ${onde} ORDER BY d.criado_em DESC LIMIT 300`
  ).bind(pedido || setor).all<Record<string, unknown> & { id: string; chave: string }>().catch(() => ({ results: [] }));
  const itens = [];
  for (const d of results || []) {
    const [saldos, eventos, roms, codigos] = await Promise.all([
      env.DB.prepare("SELECT setor, romaneio_id, reposicao, qtd FROM defeito_saldo WHERE defeito_id=? AND qtd>0").bind(d.id).all(),
      env.DB.prepare("SELECT tipo, texto, qtd, usuario, criado_em FROM defeito_evento WHERE defeito_id=? ORDER BY criado_em, rowid").bind(d.id).all(),
      env.DB.prepare("SELECT r.romaneio_id, r.costureira, r.qtd, r.voltou, r.perdidas, r.remuneracao, m.total_valor FROM retrabalho_romaneio r JOIN romaneios_costura m ON m.pedido_id=r.romaneio_id WHERE r.defeito_id=?").bind(d.id).all(),
      env.DB.prepare("SELECT codigo, aberto, substituto FROM defeito_peca WHERE defeito_id=?").bind(d.id).all(),
    ]);
    itens.push({ ...d, nome: nomeDoRotulo(d.chave), saldos: saldos.results, eventos: eventos.results, romaneios: roms.results, codigos: codigos.results });
  }
  const costureiras = ((await env.DB.prepare("SELECT nome FROM prestadores WHERE servico='costura' AND COALESCE(ativo,1)<>0 ORDER BY nome").all<{ nome: string }>().catch(() => ({ results: [] as { nome: string }[] }))).results || []).map((x) => x.nome);
  return c.json({ admin: !!g.u.admin, ativo: await parcialV2Ativo(env), itens, costureiras });
});

// MARCA o defeito: sai da Revisão e vai para o retrabalho no setor escolhido (ou é perda definitiva).
retrabalho.post("/", async (c) => {
  const env = c.env;
  const g = await exigirFuncao(c, "producao.defeito"); if ("erro" in g) return g.erro;
  const u = g.u;
  const b = await c.req.json<Pag & { pedido_id?: string; parte?: string; chave?: string; qtd?: number; codigos?: string[]; motivo?: string; setor_responsavel?: string; observacao?: string; destino?: string }>().catch(() => ({}) as Record<string, never>);
  const pedido_id = String(b.pedido_id || ""), parte = String(b.parte || "").replace(/@[a-z~]+$/, ""), chave = String(b.chave || ""), qtd = Number(b.qtd);
  const motivo = String(b.motivo || "").trim(), responsavel = String(b.setor_responsavel || ""), destino = String(b.destino || "");
  const codigos = [...new Set((b.codigos || []).map((x) => String(x).trim().toUpperCase()).filter(Boolean))];
  if (!pedido_id || !parte || !chave || !Number.isInteger(qtd) || qtd <= 0) return erro(c, 400, "dados", "Informe a peça e a quantidade.");
  if (!motivo) return erro(c, 400, "sem_motivo", "Escreva o motivo do defeito.");
  if (!CADEIA.slice(0, 4).includes(responsavel)) return erro(c, 400, "sem_responsavel", "Escolha o setor responsável.");
  if (destino !== "perda" && !CADEIA.slice(0, 4).includes(destino)) return erro(c, 400, "sem_destino", "Escolha para onde a peça volta.");
  if (destino === "perda" && !u.admin) return erro(c, 403, "so_admin", "Só o administrador autoriza perda definitiva.");
  if (codigos.length > qtd) return erro(c, 400, "codigos_demais", "Há mais códigos do que peças.");
  const trava = await parteLiberada(env, pedido_id, parte);
  if (trava) return erro(c, 409, "bloqueado", trava);

  const req = reqDe(c, `${pedido_id}|${parte}|${chave}|${qtd}|${destino}|${motivo}`);
  const id = await idCurto("def", `${pedido_id}|${req}`);
  const feito = () => env.DB.prepare("SELECT 1 AS x FROM defeito WHERE id=?").bind(id).first();
  if (await feito()) return c.json({ ok: true, duplicado: true, id });
  if (await divergenciaAberta(env, pedido_id, parte, chave)) return erro(c, 409, "divergencia_aberta", "Esta peça está com divergência de saldo aberta.");

  if (codigos.length) {
    const chaveDe = await mapaDeChaves(env, pedido_id);
    for (const cod of codigos) {
      const p = await env.DB.prepare("SELECT codigo, produto, ref, cor, tamanho FROM peca_codigo WHERE codigo=? AND pedido_id=? AND nivel='peca'").bind(cod, pedido_id).first<PecaCod>();
      if (!p || (chaveDe(p) && chaveDe(p) !== chave)) return erro(c, 409, "codigo_errado", `O código ${cod} não é dessa peça neste pedido.`);
      if (await env.DB.prepare("SELECT 1 AS x FROM entrega_parcial_peca WHERE codigo=?").bind(cod).first()) return erro(c, 409, "codigo_enviado", `A peça ${cod} já saiu em entrega parcial.`);
      if (await env.DB.prepare("SELECT 1 AS x FROM defeito_peca WHERE codigo=? AND aberto=1").bind(cod).first()) return erro(c, 409, "codigo_em_retrabalho", `A peça ${cod} já está em retrabalho.`);
    }
  }
  const { results: rev } = await env.DB.prepare("SELECT situacao, qtd FROM saldo_producao WHERE pedido_id=? AND parte=? AND chave=? AND setor='revisao' AND situacao IN ('normal','revisado') AND qtd>0").bind(pedido_id, parte, chave).all<{ situacao: string; qtd: number }>();
  const tem = (s: string) => Number((rev || []).find((x) => x.situacao === s)?.qtd || 0);
  if (qtd > tem("normal") + tem("revisado")) return erro(c, 409, "qtd_excede", `Há ${tem("normal") + tem("revisado")} peça(s) dessa linha na Revisão.`);

  const perda = destino === "perda";
  const alvo = perda ? "tecelagem" : destino;
  let pag: Escolha | null = null;
  if (destino === "costura") {
    const p = lerPagamento(b, !!u.admin);
    if (!p.ok) return erro(c, p.status, p.error, p.msg);
    pag = p;
  }
  const responsavelNome = responsavel === "costura" ? (await originalDe(env, pedido_id, parte, chave, ""))?.costureira || null : null;
  let rom: Romaneio = null;
  if (pag) {
    rom = await romaneioNovo(env, { ...pag, defeito_id: id, pedido_id, parte, chave, qtd, quem: u.nome, req });
    if (!rom) return erro(c, 404, "nao_encontrado", "Pedido não encontrado.");
  }

  const stmts = [
    env.DB.prepare("INSERT INTO defeito (id,pedido_id,parte,chave,qtd,perdidas,motivo,setor_responsavel,costureira_responsavel,observacao,destino,criado_por,criado_por_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(id, pedido_id, parte, chave, qtd, perda ? qtd : 0, motivo, responsavel, responsavelNome, String(b.observacao || "").trim() || null, destino, u.nome, u.id),
  ];
  let resta = qtd;
  for (const s of ["normal", "revisado"]) {
    const n = Math.min(resta, tem(s));
    if (!n) continue;
    resta -= n;
    stmts.push(...instrucoesMover(env, { id: `${id}:${s}`, pedido_id, parte, chave, de: { setor: "revisao", situacao: s }, para: { setor: alvo, situacao: "retrabalho" }, qtd: n, usuario_id: u.id, usuario: u.nome, motivo, origem: perda ? "perda" : "defeito" }));
  }
  stmts.push(somaSaldo(env, id, alvo, rom?.romId || "", perda ? 1 : 0, qtd));
  const para = perda ? "Reposição a produzir desde a Tecelagem" : `Voltou para ${NOME[destino]}${pag && rom ? ` (${pag.costureira}, ${PAG[pag.remuneracao]}, ${reais(rom.valor)})` : ""}`;
  stmts.push(evento(env, `${id}:0`, id, pedido_id, "defeito", `${perda ? "Perda definitiva" : "Defeito"} na Revisão: ${motivo}. Responsável: ${NOME[responsavel]}${responsavelNome ? ` (${responsavelNome})` : ""}. ${para}.`, qtd, u.nome));
  for (const cod of codigos) stmts.push(env.DB.prepare("INSERT INTO defeito_peca (defeito_id,codigo) VALUES (?,?)").bind(id, cod));
  if (rom) stmts.push(...rom.stmts);
  if (perda) stmts.push(...(await trocarCodigos(env, pedido_id, id, codigos)));
  // ficha da Revisão (o que a tela do setor mostra)
  stmts.push(env.DB.prepare("UPDATE producao_pecas SET pecas = pecas - ?, atualizado_em = datetime('now') WHERE pedido_id=? AND parte=? AND setor='revisao'").bind(qtd, pedido_id, parte));
  stmts.push(env.DB.prepare("DELETE FROM producao_pecas WHERE pedido_id=? AND parte=? AND setor='revisao' AND pecas <= 0").bind(pedido_id, parte));
  try { await env.DB.batch(stmts); } catch {
    if (await feito()) return c.json({ ok: true, duplicado: true, id });
    return erro(c, 409, "saldo_mudou", "As peças mudaram de lugar enquanto você marcava o defeito. Nada foi gravado — atualize a tela.");
  }
  if (rom) await rom.pdf();
  return c.json({ ok: true, id, romaneio_id: rom?.romId || null });
});

interface Origem { de?: string; romaneio_id?: string; reposicao?: number; qtd?: number }
async function lerOrigem(c: C, id: string, b: Origem) {
  const env = c.env;
  const d = await env.DB.prepare("SELECT * FROM defeito WHERE id=?").bind(id).first<{ id: string; pedido_id: string; parte: string; chave: string; qtd: number }>();
  if (!d) return { falha: erro(c, 404, "nao_encontrado", "Defeito não encontrado.") };
  const de = String(b.de || ""), romaneio = String(b.romaneio_id || ""), reposicao = b.reposicao ? 1 : 0, qtd = Number(b.qtd);
  if (!Number.isInteger(qtd) || qtd <= 0) return { falha: erro(c, 400, "qtd", "Informe a quantidade.") };
  const trava = await parteLiberada(env, d.pedido_id, d.parte);
  if (trava) return { falha: erro(c, 409, "bloqueado", trava) };
  const s = await env.DB.prepare("SELECT qtd FROM defeito_saldo WHERE defeito_id=? AND setor=? AND romaneio_id=? AND reposicao=?").bind(id, de, romaneio, reposicao).first<{ qtd: number }>();
  const tem = Number(s?.qtd || 0);
  if (qtd > tem) return { falha: erro(c, 409, "qtd_excede", `Há ${tem} peça(s) desse retrabalho aqui.`) };
  return { d, de, romaneio, reposicao, qtd };
}

// SEGUIR o retrabalho: próximo setor, ou VOLTAR para a Revisão (precisa ser revisada de novo).
retrabalho.post("/:id/mover", async (c) => {
  const env = c.env;
  const g = await exigirAlgumaFuncao(c, ["producao.enviar", "producao.finalizar"]); if ("erro" in g) return g.erro;
  const u = g.u;
  const id = c.req.param("id");
  const b = await c.req.json<Origem & Pag & { para?: string }>().catch(() => ({}) as Origem & Pag & { para?: string });
  const para = String(b.para || "");
  const req = reqDe(c, `${id}|${b.de}|${b.romaneio_id || ""}|${para}|${b.qtd}`);
  const ev = await idCurto("mv", `${id}|${req}`);
  const feito = () => env.DB.prepare("SELECT 1 AS x FROM defeito_evento WHERE id=?").bind(ev).first();
  if (await feito()) return c.json({ ok: true, duplicado: true });
  const o = await lerOrigem(c, id, b);
  if ("falha" in o) return o.falha as Response;
  const { d, de, romaneio, reposicao, qtd } = o;
  const i = CADEIA.indexOf(de), j = CADEIA.indexOf(para);
  if (i < 0 || j <= i) return erro(c, 400, "destino", "Destino inválido.");
  if (reposicao && j !== i + 1) return erro(c, 409, "reposicao_pula_etapa", `Peça de reposição passa por todos os setores: o próximo é ${NOME[CADEIA[i + 1]]}.`);
  let pag: Escolha | null = null;
  let rom: Romaneio = null;
  if (para === "costura") {
    const p = lerPagamento(b, !!u.admin);
    if (!p.ok) return erro(c, p.status, p.error, p.msg);
    pag = p;
    rom = await romaneioNovo(env, { ...pag, defeito_id: id, pedido_id: d.pedido_id, parte: d.parte, chave: d.chave, qtd, quem: u.nome, req });
    if (!rom) return erro(c, 404, "nao_encontrado", "Pedido não encontrado.");
  }
  const volta = para === "revisao";
  const texto = volta ? `Voltou de ${NOME[de]} para a Revisão (aprovar de novo).` : `${NOME[de]} → ${NOME[para]}${pag && rom ? ` (${pag.costureira}, ${PAG[pag.remuneracao]}, ${reais(rom.valor)})` : ""}.`;
  const stmts = [
    evento(env, ev, id, d.pedido_id, volta ? "voltou" : "seguiu", texto, qtd, u.nome),
    tiraSaldo(env, id, de, romaneio, reposicao, qtd),
    ...instrucoesMover(env, { id: `${ev}:m`, pedido_id: d.pedido_id, parte: d.parte, chave: d.chave, de: { setor: de, situacao: "retrabalho" }, para: volta ? { setor: "revisao" } : { setor: para, situacao: "retrabalho" }, qtd, usuario_id: u.id, usuario: u.nome, origem: "retrabalho" }),
  ];
  if (!volta) stmts.push(somaSaldo(env, id, para, rom?.romId || "", reposicao, qtd));
  if (romaneio) {
    stmts.push(env.DB.prepare("UPDATE retrabalho_romaneio SET voltou = voltou + ? WHERE romaneio_id=?").bind(qtd, romaneio));
    stmts.push(fecharRomaneio(env, romaneio, u.nome));
  }
  if (rom) stmts.push(...rom.stmts);
  if (volta) {
    stmts.push(env.DB.prepare("UPDATE defeito SET voltou = voltou + ? WHERE id=?").bind(qtd, id));
    stmts.push(liberarCodigos(env, id));
    stmts.push(env.DB.prepare("INSERT INTO producao_pecas (pedido_id,parte,setor,pecas,status) VALUES (?,?,'revisao',?,'aguardando') ON CONFLICT(pedido_id,parte,setor) DO UPDATE SET pecas = pecas + excluded.pecas, status = CASE WHEN status='pronto' THEN 'aguardando' ELSE status END, atualizado_em = datetime('now')").bind(d.pedido_id, d.parte, qtd));
    stmts.push(env.DB.prepare("UPDATE producao SET status='aguardando', finalizado_em=NULL WHERE pedido_id=? AND parte=? AND setor='revisao' AND status='pronto'").bind(d.pedido_id, d.parte));
    // o card volta a morar no setor mais atrás que tem peças
    stmts.push(env.DB.prepare(`UPDATE producao SET
        setor = COALESCE((SELECT setor FROM producao_pecas WHERE pedido_id=?1 AND parte=?2 AND pecas>0 ORDER BY CASE setor WHEN 'tecelagem' THEN 0 WHEN 'passadoria' THEN 1 WHEN 'corte' THEN 2 WHEN 'costura' THEN 3 WHEN 'revisao' THEN 4 ELSE 5 END LIMIT 1), setor),
        pecas = (SELECT COALESCE(SUM(pecas),0) FROM producao_pecas WHERE pedido_id=?1 AND parte=?2) + (SELECT COALESCE(SUM(qtd),0) FROM saldo_producao WHERE pedido_id=?1 AND parte=?2 AND situacao='retrabalho')
      WHERE pedido_id=?1 AND parte=?2`).bind(d.pedido_id, d.parte));
  }
  try { await env.DB.batch(stmts); } catch {
    if (await feito()) return c.json({ ok: true, duplicado: true });
    return erro(c, 409, "saldo_mudou", "Alguém mexeu nessas peças ao mesmo tempo. Nada foi gravado — atualize a tela.");
  }
  if (rom) await rom.pdf();
  return c.json({ ok: true, romaneio_id: rom?.romId || null });
});

// PERDA DEFINITIVA de peça que está em retrabalho (só administrador): a reposição começa na Tecelagem.
retrabalho.post("/:id/perda", async (c) => {
  const env = c.env;
  const g = await exigirFuncao(c, "producao.defeito"); if ("erro" in g) return g.erro;
  const u = g.u;
  if (!u.admin) return erro(c, 403, "so_admin", "Só o administrador autoriza perda definitiva.");
  const id = c.req.param("id");
  const b = await c.req.json<Origem & { motivo?: string; codigos?: string[] }>().catch(() => ({}) as Origem & { motivo?: string; codigos?: string[] });
  const motivo = String(b.motivo || "").trim();
  if (!motivo) return erro(c, 400, "sem_motivo", "Escreva o motivo da perda.");
  const req = reqDe(c, `${id}|perda|${b.de}|${b.romaneio_id || ""}|${b.qtd}`);
  const ev = await idCurto("pd", `${id}|${req}`);
  const feito = () => env.DB.prepare("SELECT 1 AS x FROM defeito_evento WHERE id=?").bind(ev).first();
  if (await feito()) return c.json({ ok: true, duplicado: true });
  const o = await lerOrigem(c, id, b);
  if ("falha" in o) return o.falha as Response;
  const { d, de, romaneio, reposicao, qtd } = o;
  const { results: abertos } = await env.DB.prepare("SELECT codigo FROM defeito_peca WHERE defeito_id=? AND aberto=1 ORDER BY codigo").bind(id).all<{ codigo: string }>();
  const informados = (b.codigos || []).map((x) => String(x).trim().toUpperCase()).filter(Boolean);
  const codigos = (abertos || []).map((x) => x.codigo).filter((x) => !informados.length || informados.includes(x)).slice(0, qtd);
  const stmts = [
    evento(env, ev, id, d.pedido_id, "perda", `Perda definitiva em ${NOME[de]}: ${motivo}. Reposição a produzir desde a Tecelagem.`, qtd, u.nome),
    tiraSaldo(env, id, de, romaneio, reposicao, qtd),
    somaSaldo(env, id, "tecelagem", "", 1, qtd),
    ...instrucoesMover(env, { id: `${ev}:m`, pedido_id: d.pedido_id, parte: d.parte, chave: d.chave, de: { setor: de, situacao: "retrabalho" }, para: { setor: "tecelagem", situacao: "retrabalho" }, qtd, usuario_id: u.id, usuario: u.nome, motivo, origem: "perda" }),
    env.DB.prepare("UPDATE defeito SET perdidas = perdidas + ? WHERE id=?").bind(qtd, id),
  ];
  if (romaneio) {
    stmts.push(env.DB.prepare("UPDATE retrabalho_romaneio SET perdidas = perdidas + ? WHERE romaneio_id=?").bind(qtd, romaneio));
    stmts.push(fecharRomaneio(env, romaneio, u.nome));
  }
  stmts.push(...(await trocarCodigos(env, d.pedido_id, id, codigos)));
  try { await env.DB.batch(stmts); } catch {
    if (await feito()) return c.json({ ok: true, duplicado: true });
    return erro(c, 409, "saldo_mudou", "Alguém mexeu nessas peças ao mesmo tempo. Nada foi gravado — atualize a tela.");
  }
  return c.json({ ok: true });
});

// Administrador decide o pagamento que ficou pendente. Só mexe no romaneio de RETRABALHO.
retrabalho.post("/romaneio/:romId/pagamento", async (c) => {
  const env = c.env;
  const g = await exigirFuncao(c, "producao.defeito"); if ("erro" in g) return g.erro;
  const u = g.u;
  if (!u.admin) return erro(c, 403, "so_admin", "Só o administrador decide o pagamento.");
  if (!(await parcialV2Ativo(env))) return erro(c, 409, "bloqueado", CONGELADO);
  const romId = decodeURIComponent(c.req.param("romId"));
  const r = await env.DB.prepare("SELECT r.*, d.chave FROM retrabalho_romaneio r JOIN defeito d ON d.id=r.defeito_id WHERE r.romaneio_id=?").bind(romId)
    .first<{ defeito_id: string; pedido_id: string; costureira: string; qtd: number; remuneracao: string; original_romaneio_id: string | null; chave: string }>();
  if (!r) return erro(c, 404, "nao_encontrado", "Romaneio de retrabalho não encontrado.");
  if (r.remuneracao !== "pendente") return erro(c, 409, "ja_decidido", "O pagamento deste romaneio já foi decidido.");
  const b = await c.req.json<Pag>().catch(() => ({}) as Pag);
  const p = lerPagamento({ ...b, costureira: r.costureira }, true);
  if (!p.ok) return erro(c, p.status, p.error, p.msg);
  if (p.remuneracao === "pendente") return erro(c, 400, "decida", "Escolha remunerado ou sem remuneração.");
  const calc = await calcular(env, r.pedido_id, r.chave, r.qtd, p.remuneracao, p.valor, r.original_romaneio_id);
  if (!calc) return erro(c, 404, "nao_encontrado", "Pedido não encontrado.");
  try {
    await env.DB.batch([
      evento(env, `pg:${romId}`, r.defeito_id, r.pedido_id, "pagamento", `Pagamento do retrabalho (${r.costureira}): ${PAG[p.remuneracao]}, ${reais(calc.totalValor)}.`, r.qtd, u.nome),
      env.DB.prepare("UPDATE retrabalho_romaneio SET remuneracao=?, valor_unit=?, decidido_por=?, decidido_em=datetime('now') WHERE romaneio_id=?").bind(p.remuneracao, p.valor, u.nome, romId),
      env.DB.prepare("UPDATE romaneios_costura SET total_valor=?, servicos=?, updated_at=datetime('now') WHERE pedido_id=?").bind(calc.totalValor, JSON.stringify(calc.servicos), romId),
    ]);
  } catch { return erro(c, 409, "ja_decidido", "O pagamento deste romaneio já foi decidido."); }
  const m = await env.DB.prepare("SELECT numero FROM romaneios_costura WHERE pedido_id=?").bind(romId).first<{ numero: string }>();
  await gravarPdfRomaneioLote(env, romId, { ped: calc.ped, numero: m?.numero || calc.numero, prestador: r.costureira, rom: calc.rom, servicos: calc.servicos, totalValor: calc.totalValor, dataSaidaISO: new Date().toISOString().slice(0, 10), geradoPor: u.nome }).catch(() => {});
  return c.json({ ok: true, valor: calc.totalValor });
});
