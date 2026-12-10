// DEFEITO e RETRABALHO de pedido que usa o livro de saldos (migração 0294).
// A peça com defeito sai da Revisão e fica em 'retrabalho' no setor para onde voltou: NUNCA se cria peça nova no pedido.
// Perda definitiva = a mesma unidade volta a ser produzida do zero (reposição), então a Expedição continua esperando.
// Cada ação é UMA operação atômica; o registro com id único é a trava contra clique repetido.
import { ehParteEstoque } from "../estoque-livro";
import { Hono, type Context } from "hono";
import type { Env } from "../index";
import { exigirFuncao, exigirAlgumaFuncao } from "../permissoes";
import { instrucoesMover, idCurto, parcialV2Ativo, divergenciaAberta, pedidoNoLivro } from "../saldo-producao";
import { nomeDoRotulo } from "../parcial-linha";
import { mapaDeChaves, type PecaCod } from "../expedicao-livro";
import { calcularRomaneioLote, gravarPdfRomaneioLote } from "./romaneios";
import { garantirFichaPecas, espelharMestreNaFicha, instrucoesMestre } from "./producao";
import { instrucoesRefletir } from "../entrada-livro";

export const retrabalho = new Hono<{ Bindings: Env }>();

const CADEIA = ["tecelagem", "passadoria", "corte", "costura", "revisao"];
const NOME: Record<string, string> = { tecelagem: "Tecelagem", passadoria: "Passadoria", corte: "Corte", costura: "Costura", revisao: "Revisão", expedicao: "Expedição" };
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
    `SELECT l.romaneio_id, l.costureira FROM costura_lote l JOIN costura_lote_linha x ON x.lote_id=l.id AND l.status<>'cancelado'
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
    WHERE pedido_id=? AND EXISTS (SELECT 1 FROM retrabalho_romaneio WHERE romaneio_id=? AND voltou + perdidas >= qtd AND voltou > 0)`).bind(quem, romId, romId);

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
    stmts.push(env.DB.prepare("INSERT INTO peca_codigo (codigo, pedido_id, seq, produto, ref, cor, tamanho, tipo, kit, nivel, grupo, origem) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(novo, pedido_id, ++seq, p.produto, p.ref, p.cor, p.tamanho, p.tipo, p.kit, p.nivel, p.grupo, p.origem ?? null));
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
    `SELECT d.*, COALESCE(NULLIF(p.codigo_pai,''), p.numero_erp) AS numero, p.cliente_nome FROM defeito d JOIN pedidos p ON p.id=d.pedido_id WHERE ${onde} ORDER BY d.criado_em DESC LIMIT 150`
  ).bind(pedido || setor).all<Record<string, unknown> & { id: string; chave: string }>().catch(() => ({ results: [] }));
  const itens = [];
  for (const d of results || []) {
    const [saldos, eventos, roms, codigos] = await Promise.all([
      env.DB.prepare("SELECT setor, romaneio_id, reposicao, qtd FROM defeito_saldo WHERE defeito_id=? AND qtd>0").bind(d.id).all(),
      env.DB.prepare("SELECT id, tipo, texto, qtd, usuario, criado_em FROM defeito_evento WHERE defeito_id=? ORDER BY criado_em, rowid").bind(d.id).all(),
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
  const b = await c.req.json<Pag & { pedido_id?: string; parte?: string; chave?: string; qtd?: number; codigos?: string[]; motivo?: string; setor_responsavel?: string; observacao?: string; destino?: string; origem?: string }>().catch(() => ({}) as Record<string, never>);
  const origem = b.origem === "expedicao" ? "expedicao" : "revisao";
  const pedido_id = String(b.pedido_id || ""), parte = String(b.parte || "").replace(/@[a-z~]+$/, ""), chave = String(b.chave || ""), qtd = Number(b.qtd);
  const motivo = String(b.motivo || "").trim(), responsavel = String(b.setor_responsavel || ""), destino = String(b.destino || "");
  const codigos = [...new Set((b.codigos || []).map((x) => String(x).trim().toUpperCase()).filter(Boolean))];
  if (!pedido_id || !parte || !chave || !Number.isInteger(qtd) || qtd <= 0) return erro(c, 400, "dados", "Informe a peça e a quantidade.");
  if (!motivo) return erro(c, 400, "sem_motivo", "Escreva o motivo do defeito.");
  if (!CADEIA.slice(0, 4).includes(responsavel) && !(origem === "expedicao" && responsavel === "expedicao")) return erro(c, 400, "sem_responsavel", "Escolha o setor responsável.");
  if (destino !== "perda" && !CADEIA.slice(0, 4).includes(destino)) return erro(c, 400, "sem_destino", "Escolha para onde a peça volta.");
  if (destino === "perda" && !u.admin) return erro(c, 403, "so_admin", "Só o administrador autoriza perda definitiva.");
  if (codigos.length > qtd) return erro(c, 400, "codigos_demais", "Há mais códigos do que peças.");
  const trava = await parteLiberada(env, pedido_id, parte);
  if (trava) return erro(c, 409, "bloqueado", trava);

  if (ehParteEstoque(parte)) return erro(c, 409, "peca_de_estoque", "Peça de estoque não volta para a fabricação. Use \"Peça com defeito\" na separação para trocar por outra.");
  const req = reqDe(c, `${pedido_id}|${parte}|${chave}|${qtd}|${destino}|${motivo}`);
  const id = await idCurto("def", `${pedido_id}|${req}`);
  const feito = () => env.DB.prepare("SELECT 1 AS x FROM defeito WHERE id=?").bind(id).first();
  if (await feito()) return c.json({ ok: true, duplicado: true, id });
  if (await divergenciaAberta(env, pedido_id, parte, chave)) return erro(c, 409, "divergencia_aberta", "Esta peça está com divergência de saldo aberta.");

  if (codigos.length) {
    const chaveDe = await mapaDeChaves(env, pedido_id);
    for (const cod of codigos) {
      const p = await env.DB.prepare("SELECT codigo, produto, ref, cor, tamanho, origem FROM peca_codigo WHERE codigo=? AND pedido_id=? AND nivel='peca'").bind(cod, pedido_id).first<PecaCod>();
      if (!p || (chaveDe(p) && chaveDe(p) !== chave)) return erro(c, 409, "codigo_errado", `O código ${cod} não é dessa peça neste pedido.`);
      if (await env.DB.prepare("SELECT 1 AS x FROM entrega_parcial_peca WHERE codigo=?").bind(cod).first()) return erro(c, 409, "codigo_enviado", `A peça ${cod} já saiu em entrega parcial.`);
      if (await env.DB.prepare("SELECT 1 AS x FROM defeito_peca WHERE codigo=? AND aberto=1").bind(cod).first()) return erro(c, 409, "codigo_em_retrabalho", `A peça ${cod} já está em retrabalho.`);
    }
  }
  const { results: rev } = await env.DB.prepare("SELECT situacao, qtd FROM saldo_producao WHERE pedido_id=? AND parte=? AND chave=? AND setor=? AND situacao IN ('normal','revisado') AND qtd>0").bind(pedido_id, parte, chave, origem).all<{ situacao: string; qtd: number }>();
  const tem = (s: string) => Number((rev || []).find((x) => x.situacao === s)?.qtd || 0);
  if (qtd > tem("normal") + tem("revisado")) return erro(c, 409, "qtd_excede", `Há ${tem("normal") + tem("revisado")} peça(s) dessa linha na ${NOME[origem]}.`);
  let naExpedicao: D1PreparedStatement[] = [];
  if (origem === "expedicao") {
    const x = await saidaDaExpedicao(env, pedido_id, chave, qtd, codigos);
    if ("msg" in x) return erro(c, 409, x.error, x.msg);
    naExpedicao = x.stmts;
  }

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
    stmts.push(...instrucoesMover(env, { id: `${id}:${s}`, pedido_id, parte, chave, de: { setor: origem, situacao: s }, para: { setor: alvo, situacao: "retrabalho" }, qtd: n, usuario_id: u.id, usuario: u.nome, motivo, origem: perda ? "perda" : "defeito" }));
  }
  stmts.push(somaSaldo(env, id, alvo, rom?.romId || "", perda ? 1 : 0, qtd));
  const para = perda ? "Reposição a produzir desde a Tecelagem" : `Voltou para ${NOME[destino]}${pag && rom ? ` (${pag.costureira}, ${PAG[pag.remuneracao]}, ${reais(rom.valor)})` : ""}`;
  stmts.push(evento(env, `${id}:0`, id, pedido_id, "defeito", `${perda ? "Perda definitiva" : "Defeito"} na ${NOME[origem]}: ${motivo}. Responsável: ${NOME[responsavel]}${responsavelNome ? ` (${responsavelNome})` : ""}. ${para}.`, qtd, u.nome));
  for (const cod of codigos) stmts.push(env.DB.prepare("INSERT INTO defeito_peca (defeito_id,codigo) VALUES (?,?)").bind(id, cod));
  if (rom) stmts.push(...rom.stmts);
  if (perda) stmts.push(...(await trocarCodigos(env, pedido_id, id, codigos)));
  // ficha do setor de onde saiu (o que a tela mostra)
  stmts.push(env.DB.prepare("UPDATE producao_pecas SET pecas = pecas - ?, atualizado_em = datetime('now') WHERE pedido_id=? AND parte=? AND setor=?").bind(qtd, pedido_id, parte, origem));
  stmts.push(env.DB.prepare("DELETE FROM producao_pecas WHERE pedido_id=? AND parte=? AND setor=? AND pecas <= 0").bind(pedido_id, parte, origem));
  if (origem === "expedicao") {
    await garantirFichaPecas(env, pedido_id, parte);
    const m = await env.DB.prepare("SELECT COALESCE(setor,'tecelagem') AS setor FROM producao WHERE pedido_id=? AND parte=?").bind(pedido_id, parte).first<{ setor: string }>();
    stmts.push(...naExpedicao, ...instrucoesMestre(env, pedido_id, parte, m?.setor || "expedicao"));
  }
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
  if (romaneio) stmts.push(...(await analiseDoRetrabalho(env, `an:${ev}`, romaneio, qtd, `Peça perdida: ${motivo}`, u.nome)));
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
      liberarRomaneioSemPendencia(env, romId, u.nome),
    ]);
  } catch { return erro(c, 409, "ja_decidido", "O pagamento deste romaneio já foi decidido."); }
  const m = await env.DB.prepare("SELECT numero FROM romaneios_costura WHERE pedido_id=?").bind(romId).first<{ numero: string }>();
  await gravarPdfRomaneioLote(env, romId, { ped: calc.ped, numero: m?.numero || calc.numero, prestador: r.costureira, rom: calc.rom, servicos: calc.servicos, totalValor: calc.totalValor, dataSaidaISO: new Date().toISOString().slice(0, 10), geradoPor: u.nome }).catch(() => {});
  return c.json({ ok: true, valor: calc.totalValor });
});

// ── ANÁLISE FINANCEIRA ───────────────────────────────────────────────────────────────────────────────────────────
// Romaneio sem peça pendente e ainda não baixado: entra no pagamento (usado quando o ADMINISTRADOR decide).
function liberarRomaneioSemPendencia(env: Env, romId: string, quem: string) {
  return env.DB.prepare(`UPDATE romaneios_costura SET retornou=1, data_retorno_real=date('now'), retorno_em=datetime('now'), retorno_por=?, updated_at=datetime('now')
    WHERE pedido_id=? AND COALESCE(retornou,0)=0 AND (EXISTS (SELECT 1 FROM retrabalho_romaneio WHERE romaneio_id=? AND voltou + perdidas >= qtd)
      OR EXISTS (SELECT 1 FROM costura_lote WHERE romaneio_id=? AND status IN ('devolvido','perdido')))`).bind(quem, romId, romId, romId);
}
const novaAnalise = (env: Env, a: { id: string; defeito_id: string; pedido_id: string; romaneio_id: string; costureira: string; qtd: number; valor: number; motivo: string; quem: string }) =>
  env.DB.prepare("INSERT OR IGNORE INTO analise_pagamento (id,defeito_id,pedido_id,romaneio_id,costureira,qtd,valor,motivo,criado_por) VALUES (?,?,?,?,?,?,?,?,?)")
    .bind(a.id, a.defeito_id, a.pedido_id, a.romaneio_id, a.costureira, a.qtd, a.valor, a.motivo, a.quem);
async function analiseDoRetrabalho(env: Env, id: string, romId: string, qtd: number, motivo: string, quem: string): Promise<D1PreparedStatement[]> {
  const r = await env.DB.prepare("SELECT r.defeito_id, r.pedido_id, r.costureira, r.qtd, r.remuneracao, m.total_valor FROM retrabalho_romaneio r JOIN romaneios_costura m ON m.pedido_id=r.romaneio_id WHERE r.romaneio_id=? AND r.estornado_em IS NULL").bind(romId)
    .first<{ defeito_id: string; pedido_id: string; costureira: string; qtd: number; remuneracao: string; total_valor: number }>();
  if (!r || r.remuneracao !== "remunerado") return [];
  const valor = Math.round((Number(r.total_valor) / Number(r.qtd)) * qtd * 100) / 100;
  return [novaAnalise(env, { id, defeito_id: r.defeito_id, pedido_id: r.pedido_id, romaneio_id: romId, costureira: r.costureira, qtd, valor, motivo, quem })];
}

retrabalho.get("/analises", async (c) => {
  const g = await exigirFuncao(c, "producao.defeito"); if ("erro" in g) return g.erro;
  if (!g.u.admin) return erro(c, 403, "so_admin", "Só o administrador analisa pagamentos.");
  const { results } = await c.env.DB.prepare(
    `SELECT a.*, m.numero, COALESCE(m.retornou,0) AS retornou, COALESCE(m.total_valor,0) AS total_romaneio, d.chave FROM analise_pagamento a
       JOIN romaneios_costura m ON m.pedido_id=a.romaneio_id JOIN defeito d ON d.id=a.defeito_id WHERE a.estado='pendente' ORDER BY a.criado_em LIMIT 200`
  ).all<Record<string, unknown> & { chave: string }>().catch(() => ({ results: [] }));
  return c.json((results || []).map((r) => ({ ...r, nome: nomeDoRotulo(r.chave) })));
});

// O administrador decide: MANTER o pagamento, ou lançar um DESCONTO (a estrutura de descontos que já existe). O romaneio não é alterado.
retrabalho.post("/analises/:id/decidir", async (c) => {
  const env = c.env;
  const g = await exigirFuncao(c, "producao.defeito"); if ("erro" in g) return g.erro;
  const u = g.u;
  if (!u.admin) return erro(c, 403, "so_admin", "Só o administrador analisa pagamentos.");
  const id = decodeURIComponent(c.req.param("id"));
  const b = await c.req.json<{ decisao?: string; valor?: number | string }>().catch(() => ({}) as { decisao?: string; valor?: number | string });
  const a = await env.DB.prepare("SELECT * FROM analise_pagamento WHERE id=?").bind(id).first<{ defeito_id: string; pedido_id: string; romaneio_id: string; costureira: string; qtd: number; motivo: string; estado: string }>();
  if (!a) return erro(c, 404, "nao_encontrado", "Análise não encontrada.");
  if (a.estado !== "pendente") return erro(c, 409, "ja_decidido", "Esta análise já foi decidida.");
  const descontar = b.decisao === "desconto";
  if (!descontar && b.decisao !== "manter") return erro(c, 400, "decida", "Escolha manter o pagamento ou lançar desconto.");
  const valor = descontar ? Math.round(Number(String(b.valor ?? "").replace(",", ".")) * 100) / 100 : 0;
  const rom = await env.DB.prepare("SELECT numero, total_valor FROM romaneios_costura WHERE pedido_id=?").bind(a.romaneio_id).first<{ numero: string; total_valor: number }>();
  if (descontar && (!Number.isFinite(valor) || valor <= 0 || valor > Number(rom?.total_valor || 0))) return erro(c, 400, "valor_invalido", `Informe um valor entre R$ 0,01 e ${reais(Number(rom?.total_valor || 0))}.`);
  const descId = descontar ? `an-desc:${id}` : null;
  const stmts = [evento(env, `dec:${id}`, a.defeito_id, a.pedido_id, "pagamento", descontar ? `Análise: desconto de ${reais(valor)} lançado para ${a.costureira}.` : `Análise: pagamento de ${a.costureira} mantido.`, a.qtd, u.nome)];
  if (descontar) stmts.push(env.DB.prepare("INSERT INTO descontos (id, pessoa, tipo, descricao, valor, data) VALUES (?, ?, 'costura', ?, ?, date('now'))").bind(descId, a.costureira, `${rom?.numero || ""} — ${a.motivo}`, valor));
  stmts.push(env.DB.prepare("UPDATE analise_pagamento SET estado=?, desconto_id=?, valor_desconto=?, decidido_por=?, decidido_em=datetime('now') WHERE id=?").bind(descontar ? "desconto" : "mantido", descId, descontar ? valor : null, u.nome, id));
  stmts.push(liberarRomaneioSemPendencia(env, a.romaneio_id, u.nome));
  try { await env.DB.batch(stmts); } catch { return erro(c, 409, "ja_decidido", "Esta análise já foi decidida."); }
  return c.json({ ok: true });
});

// ── PERDA EM QUALQUER SETOR (só administrador) ───────────────────────────────────────────────────────────────────
const SETORES_PERDA = [...CADEIA, "expedicao"];
const SIT_PERDA = (setor: string) => (setor === "revisao" ? ["normal", "revisado"] : ["normal"]);
interface Lote { id: string; romaneio_id: string; costureira: string; falta: number }
const lotesDaLinha = async (env: Env, pedido_id: string, parte: string, chave: string) => ((await env.DB.prepare(
  `SELECT t.id, t.romaneio_id, t.costureira, l.qtd - l.qtd_devolvida - l.qtd_perdida AS falta FROM costura_lote t JOIN costura_lote_linha l ON l.lote_id=t.id AND t.status<>'cancelado'
    WHERE t.pedido_id=? AND t.parte=? AND l.chave=? AND l.qtd - l.qtd_devolvida - l.qtd_perdida > 0 ORDER BY t.criado_em`
).bind(pedido_id, parte, chave).all<Lote>()).results || []);

// O que há num setor para poder dar como perdido (pedidos no livro de saldos).
retrabalho.get("/perda-opcoes", async (c) => {
  const env = c.env;
  const g = await exigirFuncao(c, "producao.defeito"); if ("erro" in g) return g.erro;
  if (!g.u.admin) return c.json({ itens: [] });
  const setor = c.req.query("setor") || "";
  if (!SETORES_PERDA.includes(setor)) return c.json({ itens: [] });
  const { results } = await env.DB.prepare(
    `SELECT s.pedido_id, s.parte, s.chave, SUM(s.qtd) AS qtd, COALESCE(NULLIF(p.codigo_pai,''), p.numero_erp) AS numero, p.cliente_nome
       FROM saldo_producao s JOIN pedidos p ON p.id=s.pedido_id JOIN producao pr ON pr.pedido_id=s.pedido_id AND pr.parte=s.parte
      WHERE s.setor=? AND s.situacao IN (${SIT_PERDA(setor).map((x) => `'${x}'`).join(",")}) AND s.qtd>0 AND COALESCE(p.status,'')<>'excluido'
      GROUP BY s.pedido_id, s.parte, s.chave ORDER BY numero, s.chave LIMIT 600`
  ).bind(setor).all<{ pedido_id: string; parte: string; chave: string; qtd: number; numero: string; cliente_nome: string }>().catch(() => ({ results: [] }));
  const itens = [];
  for (const r of results || []) itens.push({ ...r, nome: nomeDoRotulo(r.chave), lotes: setor === "costura" ? await lotesDaLinha(env, r.pedido_id, r.parte, r.chave) : [] });
  return c.json({ itens });
});

retrabalho.post("/perda-setor", async (c) => {
  const env = c.env;
  const g = await exigirFuncao(c, "producao.defeito"); if ("erro" in g) return g.erro;
  const u = g.u;
  if (!u.admin) return erro(c, 403, "so_admin", "Só o administrador autoriza perda definitiva.");
  const b = await c.req.json<{ pedido_id?: string; parte?: string; setor?: string; chave?: string; qtd?: number; codigos?: string[]; motivo?: string; responsavel?: string; observacao?: string; romaneio_id?: string }>().catch(() => ({}) as Record<string, never>);
  const pedido_id = String(b.pedido_id || ""), parte = String(b.parte || "").replace(/@[a-z~]+$/, ""), chave = String(b.chave || ""), setor = String(b.setor || ""), qtd = Number(b.qtd);
  const motivo = String(b.motivo || "").trim(), responsavel = String(b.responsavel || "").trim(), romaneio = String(b.romaneio_id || "");
  const codigos = [...new Set((b.codigos || []).map((x) => String(x).trim().toUpperCase()).filter(Boolean))];
  if (!pedido_id || !parte || !chave || !SETORES_PERDA.includes(setor) || !Number.isInteger(qtd) || qtd <= 0) return erro(c, 400, "dados", "Informe o setor, a peça e a quantidade.");
  if (!motivo) return erro(c, 400, "sem_motivo", "Escreva o motivo da perda.");
  if (!responsavel) return erro(c, 400, "sem_responsavel", "Informe o responsável.");
  if (codigos.length > qtd) return erro(c, 400, "codigos_demais", "Há mais códigos do que peças.");
  const trava = await parteLiberada(env, pedido_id, parte);
  if (trava) return erro(c, 409, "bloqueado", trava);

  if (ehParteEstoque(parte)) return erro(c, 409, "peca_de_estoque", "Peça de estoque com defeito é tratada na separação (\"Peça com defeito\").");
  const req = reqDe(c, `${pedido_id}|${parte}|${chave}|${setor}|${qtd}|${motivo}`);
  const id = await idCurto("def", `${pedido_id}|perda|${req}`);
  const feito = () => env.DB.prepare("SELECT 1 AS x FROM defeito WHERE id=?").bind(id).first();
  if (await feito()) return c.json({ ok: true, duplicado: true, id });
  if (await divergenciaAberta(env, pedido_id, parte, chave)) return erro(c, 409, "divergencia_aberta", "Esta peça está com divergência de saldo aberta.");
  if (codigos.length) {
    const chaveDe = await mapaDeChaves(env, pedido_id);
    for (const cod of codigos) {
      const p = await env.DB.prepare("SELECT codigo, produto, ref, cor, tamanho, origem FROM peca_codigo WHERE codigo=? AND pedido_id=? AND nivel='peca'").bind(cod, pedido_id).first<PecaCod>();
      if (!p || (chaveDe(p) && chaveDe(p) !== chave)) return erro(c, 409, "codigo_errado", `O código ${cod} não é dessa peça neste pedido.`);
      if (await env.DB.prepare("SELECT 1 AS x FROM entrega_parcial_peca WHERE codigo=?").bind(cod).first()) return erro(c, 409, "codigo_enviado", `A peça ${cod} já saiu em entrega parcial.`);
      if (await env.DB.prepare("SELECT 1 AS x FROM defeito_peca WHERE codigo=? AND aberto=1").bind(cod).first()) return erro(c, 409, "codigo_em_retrabalho", `A peça ${cod} já está em retrabalho.`);
    }
  }
  const { results: saldos } = await env.DB.prepare("SELECT situacao, qtd FROM saldo_producao WHERE pedido_id=? AND parte=? AND chave=? AND setor=? AND situacao IN ('normal','revisado') AND qtd>0").bind(pedido_id, parte, chave, setor).all<{ situacao: string; qtd: number }>();
  const tem = (s: string) => (SIT_PERDA(setor).includes(s) ? Number((saldos || []).find((x) => x.situacao === s)?.qtd || 0) : 0);
  if (qtd > tem("normal") + tem("revisado")) return erro(c, 409, "qtd_excede", `Há ${tem("normal") + tem("revisado")} peça(s) dessa linha na ${NOME[setor]}.`);
  // Costura: se a linha saiu em envios (romaneios), a perda é de UM deles.
  let lote: Lote | null = null;
  if (setor === "costura") {
    const lotes = await lotesDaLinha(env, pedido_id, parte, chave);
    if (lotes.length) {
      lote = lotes.find((x) => x.romaneio_id === romaneio) || null;
      if (!lote) return erro(c, 400, "sem_romaneio", "Escolha com qual costureira (romaneio) a peça sumiu.");
      if (qtd > Number(lote.falta)) return erro(c, 409, "qtd_excede", `Com ${lote.costureira} faltam ${lote.falta} peça(s) dessa linha.`);
    }
  }

  let naExpedicao: D1PreparedStatement[] = [];
  if (setor === "expedicao") {
    const x = await saidaDaExpedicao(env, pedido_id, chave, qtd, codigos);
    if ("msg" in x) return erro(c, 409, x.error, x.msg);
    naExpedicao = x.stmts;
  }
  await garantirFichaPecas(env, pedido_id, parte);
  await espelharMestreNaFicha(env, pedido_id, parte);
  const m = await env.DB.prepare("SELECT COALESCE(setor,'tecelagem') AS setor FROM producao WHERE pedido_id=? AND parte=?").bind(pedido_id, parte).first<{ setor: string }>();
  const ficha = await env.DB.prepare("SELECT pecas FROM producao_pecas WHERE pedido_id=? AND parte=? AND setor=?").bind(pedido_id, parte, setor).first<{ pecas: number }>();
  const daFicha = Math.min(qtd, Math.max(0, Number(ficha?.pecas || 0)));
  const daEspera = qtd - daFicha;
  if (daEspera) {
    const e = await env.DB.prepare("SELECT pecas FROM producao_espera WHERE pedido_id=? AND parte=? AND setor=?").bind(pedido_id, parte, setor).first<{ pecas: number }>();
    if (daEspera > Number(e?.pecas || 0)) return erro(c, 409, "saldo_mudou", "A quantidade deste setor mudou. Atualize a tela.");
  }

  const stmts: D1PreparedStatement[] = [
    env.DB.prepare("INSERT INTO defeito (id,pedido_id,parte,chave,qtd,perdidas,motivo,setor_responsavel,costureira_responsavel,responsavel_nome,observacao,destino,criado_por,criado_por_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,'perda',?,?)")
      .bind(id, pedido_id, parte, chave, qtd, qtd, motivo, setor, lote?.costureira || null, responsavel, String(b.observacao || "").trim() || null, u.nome, u.id),
  ];
  let resta = qtd;
  for (const sit of SIT_PERDA(setor)) {
    const n = Math.min(resta, tem(sit));
    if (!n) continue;
    resta -= n;
    stmts.push(...instrucoesMover(env, { id: `${id}:${sit}`, pedido_id, parte, chave, de: { setor, situacao: sit }, para: { setor: "tecelagem", situacao: "retrabalho" }, qtd: n, usuario_id: u.id, usuario: u.nome, motivo, origem: "perda" }));
  }
  stmts.push(somaSaldo(env, id, "tecelagem", "", 1, qtd));
  stmts.push(evento(env, `${id}:0`, id, pedido_id, "perda", `Perda definitiva na ${NOME[setor]}: ${motivo}. Responsável: ${responsavel}${lote ? ` (com ${lote.costureira})` : ""}. Reposição a produzir desde a Tecelagem.`, qtd, u.nome));
  for (const cod of codigos) stmts.push(env.DB.prepare("INSERT INTO defeito_peca (defeito_id,codigo) VALUES (?,?)").bind(id, cod));
  stmts.push(...(await trocarCodigos(env, pedido_id, id, codigos)));
  if (daFicha) stmts.push(env.DB.prepare("UPDATE producao_pecas SET pecas = pecas - ?, atualizado_em = datetime('now') WHERE pedido_id=? AND parte=? AND setor=?").bind(daFicha, pedido_id, parte, setor));
  if (daEspera) stmts.push(env.DB.prepare("UPDATE producao_espera SET pecas = pecas - ?, atualizado_em = datetime('now') WHERE pedido_id=? AND parte=? AND setor=?").bind(daEspera, pedido_id, parte, setor));
  stmts.push(env.DB.prepare("DELETE FROM producao_pecas WHERE pedido_id=? AND parte=? AND setor=? AND pecas <= 0").bind(pedido_id, parte, setor));
  stmts.push(env.DB.prepare("DELETE FROM producao_espera WHERE pedido_id=? AND parte=? AND setor=? AND pecas <= 0").bind(pedido_id, parte, setor));
  if (lote) {
    stmts.push(env.DB.prepare("UPDATE costura_lote_linha SET qtd_perdida = qtd_perdida + ? WHERE lote_id=? AND chave=?").bind(qtd, lote.id, chave));
    // nada mais a esperar: com devolução → liberado como sempre; tudo perdido → fica parado até o administrador decidir
    stmts.push(env.DB.prepare("UPDATE costura_lote SET status = CASE WHEN (SELECT SUM(qtd_devolvida) FROM costura_lote_linha WHERE lote_id=?1) > 0 THEN 'devolvido' ELSE 'perdido' END WHERE id=?1 AND NOT EXISTS (SELECT 1 FROM costura_lote_linha WHERE lote_id=?1 AND qtd_devolvida + qtd_perdida < qtd)").bind(lote.id));
    stmts.push(env.DB.prepare(`UPDATE romaneios_costura SET retornou=1, data_retorno_real=date('now'), retorno_em=datetime('now'), retorno_por=?, updated_at=datetime('now')
      WHERE pedido_id=? AND COALESCE(retornou,0)=0 AND EXISTS (SELECT 1 FROM costura_lote WHERE romaneio_id=? AND status='devolvido')`).bind(u.nome, lote.romaneio_id, lote.romaneio_id));
    const calc = await calcular(env, pedido_id, chave, qtd, "remunerado", null, lote.romaneio_id);
    stmts.push(novaAnalise(env, { id: `an:${id}`, defeito_id: id, pedido_id, romaneio_id: lote.romaneio_id, costureira: lote.costureira, qtd, valor: calc?.totalValor || 0, motivo: `Peça perdida na Costura: ${motivo}`, quem: u.nome }));
  }
  stmts.push(...naExpedicao, ...instrucoesMestre(env, pedido_id, parte, m?.setor || "tecelagem"));
  try { await env.DB.batch(stmts); } catch {
    if (await feito()) return c.json({ ok: true, duplicado: true, id });
    return erro(c, 409, "saldo_mudou", "As peças mudaram de lugar enquanto você registrava a perda. Nada foi gravado — atualize a tela.");
  }
  return c.json({ ok: true, id, em_analise: !!lote });
});

// ── DEFEITO MARCADO POR ENGANO ───────────────────────────────────────────────────────────────────────────────────
// Nada mexido ainda: as peças voltam para a Revisão e o retrabalho não pago é ESTORNADO (o registro fica guardado).
// Já houve serviço/movimentação: nenhuma peça nem valor muda; o pagamento vai para a análise do administrador.
retrabalho.post("/:id/cancelar", async (c) => {
  const env = c.env;
  const g = await exigirFuncao(c, "producao.defeito"); if ("erro" in g) return g.erro;
  const u = g.u;
  const id = c.req.param("id");
  const motivo = String((await c.req.json<{ motivo?: string }>().catch(() => ({}) as { motivo?: string })).motivo || "").trim();
  if (!motivo) return erro(c, 400, "sem_motivo", "Escreva o motivo do cancelamento.");
  const d = await env.DB.prepare("SELECT * FROM defeito WHERE id=?").bind(id).first<{ pedido_id: string; parte: string; chave: string; qtd: number; voltou: number; perdidas: number; destino: string; cancelado_em: string | null }>();
  if (!d) return erro(c, 404, "nao_encontrado", "Defeito não encontrado.");
  if (d.cancelado_em) return c.json({ ok: true, duplicado: true, cancelado: true });
  if (d.destino === "perda") return desfazerPerdaDireta(c, id, d, motivo, u);
  const trava = await parteLiberada(env, d.pedido_id, d.parte);
  if (trava) return erro(c, 409, "bloqueado", trava);
  const { results: saldos } = await env.DB.prepare("SELECT setor, romaneio_id, reposicao, qtd FROM defeito_saldo WHERE defeito_id=? AND qtd>0").bind(id).all<{ setor: string; romaneio_id: string; reposicao: number; qtd: number }>();
  const { results: roms } = await env.DB.prepare("SELECT r.romaneio_id, r.costureira, r.qtd, r.voltou, r.perdidas, r.remuneracao, COALESCE(m.total_valor,0) AS total_valor, COALESCE(m.retornou,0) AS retornou FROM retrabalho_romaneio r JOIN romaneios_costura m ON m.pedido_id=r.romaneio_id WHERE r.defeito_id=? AND r.estornado_em IS NULL").bind(id)
    .all<{ romaneio_id: string; costureira: string; qtd: number; voltou: number; perdidas: number; remuneracao: string; total_valor: number; retornou: number }>();
  const unico = (saldos || []).length === 1 ? saldos![0] : null;
  const intacto = !Number(d.voltou) && !Number(d.perdidas) && !!unico && unico.setor === d.destino && !unico.reposicao && Number(unico.qtd) === Number(d.qtd) && (roms || []).every((r) => !r.retornou && !r.voltou) && !(await algumPago(env, (roms || []).map((r) => r.romaneio_id)));

  if (!intacto) {
    const pagos = (roms || []).filter((r) => r.remuneracao === "remunerado");
    if (!pagos.length) return erro(c, 409, "ja_movimentado", "Estas peças já seguiram no retrabalho. Elas continuam o caminho normal até a Revisão; não há pagamento a analisar.");
    const stmts = pagos.map((r) => novaAnalise(env, { id: `an:${r.romaneio_id}:engano`, defeito_id: id, pedido_id: d.pedido_id, romaneio_id: r.romaneio_id, costureira: r.costureira, qtd: r.qtd, valor: Number(r.total_valor), motivo: `Defeito marcado por engano: ${motivo}`, quem: u.nome }));
    stmts.push(env.DB.prepare("INSERT OR IGNORE INTO defeito_evento (id,defeito_id,pedido_id,tipo,texto,qtd,usuario) VALUES (?,?,?,'pagamento',?,?,?)").bind(`eng:${id}`, id, d.pedido_id, `Informado como engano (${motivo}). O serviço já foi feito ou as peças já seguiram: nada foi alterado, pagamento enviado para análise.`, d.qtd, u.nome));
    await env.DB.batch(stmts);
    return c.json({ ok: true, cancelado: false, em_analise: true });
  }

  const { results: movs } = await env.DB.prepare("SELECT de_setor, de_situacao, qtd FROM mov_producao WHERE id IN (?,?)").bind(`${id}:normal`, `${id}:revisado`).all<{ de_setor: string; de_situacao: string; qtd: number }>();
  const veioDe = movs?.[0]?.de_setor || "revisao";
  await garantirFichaPecas(env, d.pedido_id, d.parte);
  await espelharMestreNaFicha(env, d.pedido_id, d.parte);
  const m = await env.DB.prepare("SELECT COALESCE(setor,'tecelagem') AS setor FROM producao WHERE pedido_id=? AND parte=?").bind(d.pedido_id, d.parte).first<{ setor: string }>();
  const estornado = (roms || []).reduce((s, r) => s + Number(r.total_valor), 0);
  const stmts: D1PreparedStatement[] = [
    evento(env, `cx:${id}`, id, d.pedido_id, "cancelado", `Defeito cancelado (marcado por engano): ${motivo}. Peças de volta à ${NOME[veioDe]}.${(roms || []).length ? ` Retrabalho estornado: ${reais(estornado)}.` : ""}`, d.qtd, u.nome),
    tiraSaldo(env, id, unico!.setor, unico!.romaneio_id, 0, d.qtd),
  ];
  for (const mv of movs || []) stmts.push(...instrucoesMover(env, { id: `cx:${id}:${mv.de_situacao}`, pedido_id: d.pedido_id, parte: d.parte, chave: d.chave, de: { setor: unico!.setor, situacao: "retrabalho" }, para: { setor: veioDe, situacao: mv.de_situacao }, qtd: Number(mv.qtd), usuario_id: u.id, usuario: u.nome, motivo, origem: "cancelamento_defeito" }));
  for (const r of roms || []) {
    stmts.push(env.DB.prepare("UPDATE retrabalho_romaneio SET estornado_em=datetime('now'), estorno_valor=? WHERE romaneio_id=?").bind(r.total_valor, r.romaneio_id));
    stmts.push(env.DB.prepare("UPDATE romaneios_costura SET excluido=1, updated_at=datetime('now') WHERE pedido_id=?").bind(r.romaneio_id));
  }
  stmts.push(env.DB.prepare("UPDATE defeito SET cancelado_em=datetime('now'), cancelado_por=?, cancelado_motivo=? WHERE id=?").bind(u.nome, motivo, id));
  stmts.push(env.DB.prepare("UPDATE defeito_peca SET aberto=0 WHERE defeito_id=?").bind(id));
  stmts.push(...instrucoesRefletir(env, d.pedido_id, d.parte));
  stmts.push(env.DB.prepare("UPDATE producao_pecas SET status='aguardando', finalizado_em=NULL WHERE pedido_id=? AND parte=? AND setor='revisao' AND status='pronto'").bind(d.pedido_id, d.parte));
  stmts.push(env.DB.prepare("UPDATE producao SET status='aguardando', finalizado_em=NULL WHERE pedido_id=? AND parte=? AND setor='revisao' AND status='pronto'").bind(d.pedido_id, d.parte));
  stmts.push(...instrucoesMestre(env, d.pedido_id, d.parte, m?.setor || "revisao"));
  try { await env.DB.batch(stmts); } catch {
    return erro(c, 409, "saldo_mudou", "Alguém mexeu nessas peças ao mesmo tempo. Nada foi gravado — atualize a tela.");
  }
  return c.json({ ok: true, cancelado: true, estornado });
});

// ── AJUDAS: Expedição, pagamento e códigos ───────────────────────────────────────────────────────────────────────
async function algumPago(env: Env, roms: string[]): Promise<boolean> {
  for (const r of roms) if (await env.DB.prepare("SELECT 1 AS x FROM romaneio_pagamento WHERE romaneio_id=? AND tipo='costura' AND desfeito_em IS NULL").bind(r).first()) return true;
  return false;
}

// Tirar peça da Expedição: só o que ainda não foi despachado. A peça deixa de estar disponível para envio.
export async function saidaDaExpedicao(env: Env, pedido_id: string, chave: string, qtd: number, codigos: string[]): Promise<{ stmts: D1PreparedStatement[] } | { error: string; msg: string }> {
  const ped = await env.DB.prepare("SELECT fase, nf_numero, transportadora FROM expedicao WHERE pedido_id=?").bind(pedido_id).first<{ fase: string; nf_numero: string | null; transportadora: string | null }>();
  if (ped && ped.fase !== "expedicao" && (ped.fase !== "fiscal" || ped.nf_numero || ped.transportadora))
    return { error: "ja_com_documento", msg: "Este pedido já tem nota fiscal ou despacho: a perda não pode ser registrada por aqui. Fale com o Fiscal." };
  const naExp = Number((await env.DB.prepare("SELECT COALESCE(SUM(qtd),0) AS q FROM saldo_producao WHERE pedido_id=? AND chave=? AND setor='expedicao' AND situacao='normal'").bind(pedido_id, chave).first<{ q: number }>())?.q || 0);
  const chaveDe = await mapaDeChaves(env, pedido_id);
  const { results } = await env.DB.prepare("SELECT codigo, produto, ref, cor, tamanho, origem FROM peca_codigo p WHERE pedido_id=? AND nivel='peca' AND bipado_em IS NOT NULL AND NOT EXISTS (SELECT 1 FROM entrega_parcial_peca e WHERE e.codigo=p.codigo)").bind(pedido_id).all<PecaCod>();
  const bipadas = (results || []).filter((p) => chaveDe(p) === chave).map((p) => p.codigo);
  const sobram = bipadas.filter((x) => !codigos.includes(x)).length;
  if (sobram > naExp - qtd) return { error: "informe_os_codigos", msg: `Há peças dessa linha já bipadas: informe o código das ${sobram - (naExp - qtd)} peça(s) que não vão ser enviadas.` };
  const stmts: D1PreparedStatement[] = [];
  for (const cod of codigos) stmts.push(env.DB.prepare("UPDATE peca_codigo SET bipado_em=NULL WHERE codigo=? AND pedido_id=?").bind(cod, pedido_id));
  if (ped?.fase === "fiscal") stmts.push(env.DB.prepare("UPDATE expedicao SET fase='expedicao', status='aguardando' WHERE pedido_id=?").bind(pedido_id));
  return { stmts };
}

// ── DESFAZER UMA PERDA REGISTRADA POR ENGANO (só administrador) ──────────────────────────────────────────────────
// Só é automático enquanto a reposição NÃO andou. Se andou, nada muda e a resposta mostra onde ela está.
interface Def { pedido_id: string; parte: string; chave: string; qtd: number; perdidas: number; voltou: number }
async function ondeEsta(env: Env, id: string) {
  const { results } = await env.DB.prepare("SELECT setor, reposicao, SUM(qtd) AS q FROM defeito_saldo WHERE defeito_id=? AND qtd>0 GROUP BY setor, reposicao").bind(id).all<{ setor: string; reposicao: number; q: number }>();
  return (results || []).map((x) => `${x.q} na ${NOME[x.setor]}${x.reposicao ? " (reposição)" : ""}`).join(", ") || "já voltou para a Revisão";
}
const andou = async (c: C, id: string) => erro(c, 409, "reposicao_andou", `A reposição desta perda já andou (${await ondeEsta(c.env, id)}). O cancelamento não é automático, para não duplicar peça: o administrador precisa conferir as quantidades.`);

// Costura/pagamento ligados à perda. Se já houve desconto lançado ou pagamento, não desfaz sozinho.
async function pagamentoDaPerda(env: Env, analiseId: string) {
  const a = await env.DB.prepare("SELECT a.id, a.romaneio_id, a.estado, a.qtd, d.excluido AS desconto_excluido FROM analise_pagamento a LEFT JOIN descontos d ON d.id=a.desconto_id WHERE a.id=?").bind(analiseId)
    .first<{ id: string; romaneio_id: string; estado: string; qtd: number; desconto_excluido: number | null }>();
  if (!a) return { a: null, trava: "" };
  if (a.estado === "desconto" && !Number(a.desconto_excluido)) return { a, trava: "Já foi lançado um desconto para a costureira por esta perda. Exclua o desconto (em Pagamento) antes de desfazer a perda." };
  if (await algumPago(env, [a.romaneio_id])) return { a, trava: "O romaneio desta perda já foi marcado como PAGO. Desfaça o registro de pagamento antes, se ele estiver errado." };
  return { a, trava: "" };
}

// Devolve os códigos antigos (a peça não se perdeu). Recusa se o código novo já foi usado.
async function voltarCodigos(env: Env, pedido_id: string, defeito_id: string): Promise<{ stmts: D1PreparedStatement[] } | { msg: string }> {
  const { results } = await env.DB.prepare("SELECT codigo, substituto FROM defeito_peca WHERE defeito_id=? AND substituto IS NOT NULL").bind(defeito_id).all<{ codigo: string; substituto: string }>();
  const stmts: D1PreparedStatement[] = [];
  for (const x of results || []) {
    const novo = await env.DB.prepare("SELECT seq, produto, ref, cor, tamanho, tipo, kit, nivel, grupo, bipado_em, origem FROM peca_codigo WHERE codigo=? AND pedido_id=?").bind(x.substituto, pedido_id).first<Record<string, string | number | null>>();
    if (!novo || novo.bipado_em) return { msg: `A etiqueta substituta ${x.substituto} já foi usada. O administrador precisa conferir.` };
    stmts.push(env.DB.prepare("DELETE FROM peca_codigo WHERE codigo=? AND pedido_id=?").bind(x.substituto, pedido_id));
    stmts.push(env.DB.prepare("INSERT INTO peca_codigo (codigo, pedido_id, seq, produto, ref, cor, tamanho, tipo, kit, nivel, grupo, origem) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(x.codigo, pedido_id, novo.seq, novo.produto, novo.ref, novo.cor, novo.tamanho, novo.tipo, novo.kit, novo.nivel, novo.grupo, novo.origem));
  }
  return { stmts };
}

// O romaneio que só estava liberado por causa da perda volta a esperar as peças.
const reabrirRomaneio = (env: Env, romId: string) => env.DB.prepare(`UPDATE romaneios_costura SET retornou=0, data_retorno_real=NULL, retorno_em=NULL, retorno_por=NULL, updated_at=datetime('now')
  WHERE pedido_id=?1 AND (EXISTS (SELECT 1 FROM costura_lote t JOIN costura_lote_linha l ON l.lote_id=t.id WHERE t.romaneio_id=?1 AND l.qtd_devolvida + l.qtd_perdida < l.qtd)
    OR EXISTS (SELECT 1 FROM retrabalho_romaneio WHERE romaneio_id=?1 AND voltou + perdidas < qtd))`).bind(romId);

// Perda lançada direto no setor (ou marcada como perda na Revisão/Expedição).
async function desfazerPerdaDireta(c: C, id: string, d: Def, motivo: string, u: { id: string; nome: string; admin?: boolean | number }) {
  const env = c.env;
  if (!u.admin) return erro(c, 403, "so_admin", "Só o administrador desfaz uma perda.");
  const trava = await parteLiberada(env, d.pedido_id, d.parte);
  if (trava) return erro(c, 409, "bloqueado", trava);
  const { results: saldos } = await env.DB.prepare("SELECT setor, romaneio_id, reposicao, qtd FROM defeito_saldo WHERE defeito_id=? AND qtd>0").bind(id).all<{ setor: string; romaneio_id: string; reposicao: number; qtd: number }>();
  const s = (saldos || []).length === 1 ? saldos![0] : null;
  const seguiu = await env.DB.prepare("SELECT 1 AS x FROM defeito_evento WHERE defeito_id=? AND tipo IN ('seguiu','voltou')").bind(id).first();
  if (seguiu || !s || s.setor !== "tecelagem" || !s.reposicao || Number(s.qtd) !== Number(d.qtd)) return andou(c, id);
  const { a, trava: pg } = await pagamentoDaPerda(env, `an:${id}`);
  if (pg) return erro(c, 409, "pagamento", pg);
  const cod = await voltarCodigos(env, d.pedido_id, id);
  if ("msg" in cod) return erro(c, 409, "codigo_usado", cod.msg);
  const { results: movs } = await env.DB.prepare("SELECT de_setor, de_situacao, qtd FROM mov_producao WHERE id IN (?,?)").bind(`${id}:normal`, `${id}:revisado`).all<{ de_setor: string; de_situacao: string; qtd: number }>();
  if (!movs?.length) return erro(c, 409, "sem_origem", "Não encontrei de onde a peça saiu. O administrador precisa conferir.");
  await garantirFichaPecas(env, d.pedido_id, d.parte);
  await espelharMestreNaFicha(env, d.pedido_id, d.parte);
  const m = await env.DB.prepare("SELECT COALESCE(setor,'tecelagem') AS setor FROM producao WHERE pedido_id=? AND parte=?").bind(d.pedido_id, d.parte).first<{ setor: string }>();
  const stmts: D1PreparedStatement[] = [
    evento(env, `cx:${id}`, id, d.pedido_id, "cancelado", `Perda desfeita (registrada por engano): ${motivo}. Peça(s) de volta à ${NOME[movs[0].de_setor]}.`, d.qtd, u.nome),
    tiraSaldo(env, id, "tecelagem", "", 1, d.qtd),
  ];
  for (const mv of movs) stmts.push(...instrucoesMover(env, { id: `cx:${id}:${mv.de_situacao}`, pedido_id: d.pedido_id, parte: d.parte, chave: d.chave, de: { setor: "tecelagem", situacao: "retrabalho" }, para: { setor: mv.de_setor, situacao: mv.de_situacao }, qtd: Number(mv.qtd), usuario_id: u.id, usuario: u.nome, motivo, origem: "perda_desfeita" }));
  if (a) {
    // a peça volta a ser esperada daquela costureira e a análise perde o efeito
    stmts.push(env.DB.prepare("UPDATE costura_lote_linha SET qtd_perdida = qtd_perdida - ? WHERE chave=? AND lote_id=(SELECT id FROM costura_lote WHERE romaneio_id=?)").bind(d.qtd, d.chave, a.romaneio_id));
    stmts.push(env.DB.prepare("UPDATE costura_lote SET status='na_costura' WHERE romaneio_id=?1 AND EXISTS (SELECT 1 FROM costura_lote_linha l WHERE l.lote_id=costura_lote.id AND l.qtd_devolvida + l.qtd_perdida < l.qtd)").bind(a.romaneio_id));
    stmts.push(reabrirRomaneio(env, a.romaneio_id));
    stmts.push(env.DB.prepare("UPDATE analise_pagamento SET estado='cancelada', decidido_por=?, decidido_em=datetime('now') WHERE id=?").bind(u.nome, a.id));
  }
  stmts.push(...cod.stmts);
  stmts.push(env.DB.prepare("UPDATE defeito SET perdidas=0, cancelado_em=datetime('now'), cancelado_por=?, cancelado_motivo=? WHERE id=?").bind(u.nome, motivo, id));
  stmts.push(env.DB.prepare("UPDATE defeito_peca SET aberto=0 WHERE defeito_id=?").bind(id));
  stmts.push(...instrucoesRefletir(env, d.pedido_id, d.parte), ...instrucoesMestre(env, d.pedido_id, d.parte, m?.setor || "tecelagem"));
  try { await env.DB.batch(stmts); } catch { return erro(c, 409, "saldo_mudou", "Alguém mexeu nessas peças ao mesmo tempo. Nada foi gravado — atualize a tela."); }
  return c.json({ ok: true, cancelado: true, estornado: 0 });
}

// Perda dada DENTRO de um retrabalho (botão "Perda definitiva"): a peça volta a ficar onde estava.
retrabalho.post("/:id/desfazer-perda", async (c) => {
  const env = c.env;
  const g = await exigirFuncao(c, "producao.defeito"); if ("erro" in g) return g.erro;
  const u = g.u;
  if (!u.admin) return erro(c, 403, "so_admin", "Só o administrador desfaz uma perda.");
  const id = c.req.param("id");
  const b = await c.req.json<{ evento?: string; motivo?: string }>().catch(() => ({}) as { evento?: string; motivo?: string });
  const motivo = String(b.motivo || "").trim(), ev = String(b.evento || "");
  if (!motivo) return erro(c, 400, "sem_motivo", "Escreva o motivo do cancelamento.");
  const d = await env.DB.prepare("SELECT * FROM defeito WHERE id=?").bind(id).first<Def>();
  const e = await env.DB.prepare("SELECT qtd FROM defeito_evento WHERE id=? AND defeito_id=? AND tipo='perda'").bind(ev, id).first<{ qtd: number }>();
  const mv = await env.DB.prepare("SELECT de_setor, qtd FROM mov_producao WHERE id=?").bind(`${ev}:m`).first<{ de_setor: string; qtd: number }>();
  if (!d || !e || !mv) return erro(c, 404, "nao_encontrado", "Registro de perda não encontrado.");
  if (await env.DB.prepare("SELECT 1 AS x FROM defeito_evento WHERE id=?").bind(`un:${ev}`).first()) return c.json({ ok: true, duplicado: true, cancelado: true });
  const trava = await parteLiberada(env, d.pedido_id, d.parte);
  if (trava) return erro(c, 409, "bloqueado", trava);
  const qtd = Number(mv.qtd);
  const rep = Number((await env.DB.prepare("SELECT qtd FROM defeito_saldo WHERE defeito_id=? AND setor='tecelagem' AND romaneio_id='' AND reposicao=1").bind(id).first<{ qtd: number }>())?.qtd || 0);
  const seguiuRep = await env.DB.prepare("SELECT 1 AS x FROM mov_producao m JOIN defeito_evento v ON m.id = v.id || ':m' WHERE v.defeito_id=? AND v.tipo IN ('seguiu','voltou') AND m.de_setor='tecelagem'").bind(id).first();
  if (rep < qtd || seguiuRep) return andou(c, id);
  const perdas = Number((await env.DB.prepare("SELECT COUNT(*) AS n FROM defeito_evento WHERE defeito_id=? AND tipo='perda'").bind(id).first<{ n: number }>())?.n || 0);
  const trocados = await env.DB.prepare("SELECT 1 AS x FROM defeito_peca WHERE defeito_id=? AND substituto IS NOT NULL").bind(id).first();
  if (trocados && perdas > 1) return erro(c, 409, "conferir_codigos", "Há mais de uma perda com etiquetas trocadas neste retrabalho. O administrador precisa conferir.");
  const { a, trava: pg } = await pagamentoDaPerda(env, `an:${ev}`);
  if (pg) return erro(c, 409, "pagamento", pg);
  const cod = await voltarCodigos(env, d.pedido_id, id);
  if ("msg" in cod) return erro(c, 409, "codigo_usado", cod.msg);
  // de onde saiu: o romaneio do retrabalho (se havia) está na análise/nas perdas do romaneio
  const romAntes = await env.DB.prepare("SELECT s.romaneio_id, s.reposicao FROM defeito_saldo s WHERE s.defeito_id=? AND s.setor=? ORDER BY (s.romaneio_id='') LIMIT 1").bind(id, mv.de_setor).first<{ romaneio_id: string; reposicao: number }>();
  const rom = a?.romaneio_id || romAntes?.romaneio_id || "";
  await garantirFichaPecas(env, d.pedido_id, d.parte);
  await espelharMestreNaFicha(env, d.pedido_id, d.parte);
  const m = await env.DB.prepare("SELECT COALESCE(setor,'tecelagem') AS setor FROM producao WHERE pedido_id=? AND parte=?").bind(d.pedido_id, d.parte).first<{ setor: string }>();
  const stmts: D1PreparedStatement[] = [
    evento(env, `un:${ev}`, id, d.pedido_id, "cancelado", `Perda desfeita (registrada por engano): ${motivo}. ${qtd} peça(s) de volta à ${NOME[mv.de_setor]}.`, qtd, u.nome),
    tiraSaldo(env, id, "tecelagem", "", 1, qtd),
    somaSaldo(env, id, mv.de_setor, rom, romAntes?.reposicao || 0, qtd),
    ...instrucoesMover(env, { id: `un:${ev}:m`, pedido_id: d.pedido_id, parte: d.parte, chave: d.chave, de: { setor: "tecelagem", situacao: "retrabalho" }, para: { setor: mv.de_setor, situacao: "retrabalho" }, qtd, usuario_id: u.id, usuario: u.nome, motivo, origem: "perda_desfeita" }),
    env.DB.prepare("UPDATE defeito SET perdidas = perdidas - ? WHERE id=?").bind(qtd, id),
  ];
  if (rom) {
    stmts.push(env.DB.prepare("UPDATE retrabalho_romaneio SET perdidas = perdidas - ? WHERE romaneio_id=?").bind(qtd, rom));
    stmts.push(reabrirRomaneio(env, rom));
  }
  if (a) stmts.push(env.DB.prepare("UPDATE analise_pagamento SET estado='cancelada', decidido_por=?, decidido_em=datetime('now') WHERE id=?").bind(u.nome, a.id));
  stmts.push(...cod.stmts);
  stmts.push(...instrucoesRefletir(env, d.pedido_id, d.parte), ...instrucoesMestre(env, d.pedido_id, d.parte, m?.setor || "tecelagem"));
  try { await env.DB.batch(stmts); } catch { return erro(c, 409, "saldo_mudou", "Alguém mexeu nessas peças ao mesmo tempo. Nada foi gravado — atualize a tela."); }
  return c.json({ ok: true, cancelado: true });
});
