// ─────────────────────────────────────────────────────────────────────────────
// PONTE Syntech (Firebird) → Tecelagem
// Lê os pedidos APROVADOS (STATUS = 10) no ERP e envia pro sistema (porta de
// entrada POST /api/integracao/pedido). Só puxa o que mudou desde a última vez
// (campo PEDIDO.DATA_ALT_REG), então não reprocessa tudo.
//
// Roda no PC da fábrica (que fica ligado). Veja o README.md pra instalar.
// As credenciais ficam SÓ neste PC, no arquivo config.json (nunca no repositório).
// ─────────────────────────────────────────────────────────────────────────────
const fs = require("fs");
const path = require("path");
const Firebird = require("node-firebird");

// ── Correção de acentos (ç, ã, é, ô…) ────────────────────────────────────────
// A lib node-firebird decodifica TODO texto como UTF-8 (valor fixo no código dela;
// a opção "encoding" é ignorada na leitura). Mas o banco da Big Tricot guarda em
// WIN1252/latin1 — lido como UTF-8 vira "AC�CIA", "BEG�NIA". Aqui trocamos a
// decodificação para latin1 (igual ao WIN1252 nos acentos do português), sem
// precisar instalar nada nem mexer no config.json.
function carregarSerialize() {
  // 1) caminhos conhecidos (funciona na maioria das instalações)
  for (const t of ["node-firebird/lib/serialize", "node-firebird/serialize"]) {
    try { const m = require(t); if (m && m.XdrReader) return m; } catch { /* tenta o próximo */ }
  }
  // 2) à prova de bala: varre a pasta do pacote node-firebird atrás do arquivo
  //    que exporta o XdrReader, não importa o nome/subpasta/versão.
  try {
    let raiz = path.dirname(require.resolve("node-firebird")); // .../node-firebird/lib
    for (let i = 0; i < 4 && !fs.existsSync(path.join(raiz, "package.json")); i++) raiz = path.dirname(raiz);
    const pilha = [raiz]; const vistos = new Set();
    while (pilha.length) {
      const d = pilha.pop(); if (vistos.has(d)) continue; vistos.add(d);
      let itens = []; try { itens = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
      for (const it of itens) {
        const full = path.join(d, it.name);
        if (it.isDirectory()) { if (it.name !== "node_modules") pilha.push(full); continue; }
        if (!it.isFile() || !it.name.endsWith(".js")) continue;
        let src = ""; try { src = fs.readFileSync(full, "utf8"); } catch { continue; }
        if (src.indexOf("XdrReader") === -1 || src.indexOf("readText") === -1) continue;
        try { const m = require(full); if (m && m.XdrReader && m.XdrReader.prototype && m.XdrReader.prototype.readText) return m; } catch { /* tenta o próximo */ }
      }
    }
  } catch { /* ignora */ }
  return null;
}
try {
  const serialize = carregarSerialize();
  const XR = serialize && serialize.XdrReader;
  if (XR && XR.prototype && typeof XR.prototype.readText === "function") {
    const _readText = XR.prototype.readText;
    XR.prototype.readText = function (len, _enc) { return _readText.call(this, len, "latin1"); };
    // ESCRITA: mesma correção ao GRAVAR (ex.: criar cliente com acento). Sem isto, "ÔMEGA"
    // ia como UTF-8 e o banco WIN1252 guardava "Â"MEGA". Força latin1 no addString/addText.
    const XW = serialize && serialize.XdrWriter;
    if (XW && XW.prototype && typeof XW.prototype.addText === "function") {
      const _addString = XW.prototype.addString, _addText = XW.prototype.addText;
      XW.prototype.addString = function (s, _enc) { return _addString.call(this, s, "latin1"); };
      XW.prototype.addText = function (s, _enc) { return _addText.call(this, s, "latin1"); };
      log0("correção de acentos aplicada (latin1) — leitura e escrita");
    } else {
      log0("correção de acentos aplicada (latin1) — só leitura (XdrWriter não encontrado)");
    }
  } else {
    let onde = "?"; try { onde = require.resolve("node-firebird"); } catch (e) { onde = "node-firebird não encontrado: " + e.message; }
    log0("! não achei XdrReader p/ corrigir acentos — nomes podem vir quebrados. node-firebird em:", onde);
  }
} catch (e) {
  log0("! não consegui aplicar correção de acentos:", e.message);
}
function log0(...a) { console.log(new Date().toISOString(), ...a); }

// Versão desta ponte. O servidor também guarda uma cópia; se a de lá for mais
// nova, a ponte baixa e se atualiza sozinha (veja autoAtualizar). Ao mudar o
// sync.js, suba este número — é isso que dispara a atualização nos PCs.
const PONTE_VERSAO = "2026-12-20.1";

const DIR = __dirname;
const CONFIG = JSON.parse(fs.readFileSync(path.join(DIR, "config.json"), "utf8"));
const STATE_FILE = path.join(DIR, "state.json");
const UMA_VEZ = process.argv.includes("--once"); // --once = roda uma vez e sai (p/ Agendador de Tarefas)

const STATUS_APROVADO = Number(CONFIG.statusAprovado || 10);
// Status que contam como pedido REAL pra puxar: 10 aprovado, 20 separado, 30 faturado.
// Antes só lia 10 — se o pedido pulava pra 20/30 entre uma leitura e outra, era perdido.
const STATUS_INGEST = (Array.isArray(CONFIG.statusIngest) && CONFIG.statusIngest.length ? CONFIG.statusIngest : [STATUS_APROVADO, 20, 30]).map(Number).filter((n) => Number.isFinite(n));
// Releitura de folga: relê os últimos N minutos a cada rodada, pra pegar pedido que
// escapou por segundos. A porta de entrada é idempotente (reenvio = no-op). 0 = desliga.
const RELER_MIN = Math.max(0, Number((CONFIG.relerMinutos != null) ? CONFIG.relerMinutos : 30));
function recuarMin(ts, min) {
  const s = String(ts); if (s.length < 19 || !(+s.slice(0, 4))) return ts;
  const d = new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), +s.slice(11, 13), +s.slice(14, 16), +s.slice(17, 19)));
  d.setUTCMinutes(d.getUTCMinutes() - min);
  const p = (n) => (n < 10 ? "0" + n : "" + n);
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}
const INTERVALO = Math.max(30, Number(CONFIG.intervaloSegundos || 120)) * 1000;
// TRAVA DE TEMPO: o Syntech pode deixar uma gravação sem resposta. No --once, a rodada presa impede
// o Windows de começar as próximas (a ponte fica muda até alguém derrubar). Passou do limite, encerra.
const LIMITE_RODADA = Number(CONFIG.limiteRodadaSegundos || 15 * 60) * 1000;
const LIMITE_CLIENTE = Number(CONFIG.limiteClienteSegundos || 90) * 1000;
function comLimite(promessa, ms) {
  let t;
  const estouro = new Promise((_, reject) => { t = setTimeout(() => reject(Object.assign(new Error(`o Syntech não respondeu em ${Math.round(ms / 1000)}s`), { travou: true })), ms); });
  return Promise.race([promessa, estouro]).finally(() => clearTimeout(t));
}

const fbOpts = {
  host: CONFIG.firebird.host || "127.0.0.1",
  port: Number(CONFIG.firebird.port || 3050),
  database: CONFIG.firebird.database,
  user: CONFIG.firebird.user || "SYSDBA",
  password: CONFIG.firebird.password,
  lowercase_keys: false,
  role: null,
  pageSize: 4096,
  // NÃO ligar "blobAsText" aqui: materializar BLOB em TODA leitura trava a amostragem
  // de tabelas do diagnóstico. A confirmação das procedures (Fase 4) não lê nenhum BLOB.
  // OBS: a opção "encoding" do node-firebird é IGNORADA na leitura (a lib sempre
  // decodifica como UTF-8). A correção de acentos é feita acima, no patch do
  // XdrReader (latin1). Não precisa colocar nada de encoding no config.json.
};

function log(...a) { console.log(new Date().toISOString(), ...a); }

// ── estado (última data processada) ──────────────────────────────────────────
function lerEstado() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, "utf8")); } catch { return {}; }
}
function salvarEstado(s) {
  try { fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2)); } catch (e) { log("! não salvou estado:", e.message); }
}

// ── Firebird (promessas em cima da API de callback) ──────────────────────────
function conectar() {
  return new Promise((resolve, reject) => {
    Firebird.attach(fbOpts, (err, db) => (err ? reject(err) : resolve(db)));
  });
}
function query(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
  });
}
// Transação explícita (pra gravar cabeçalho + itens + cores do pedido TUDO OU NADA).
function transacao(db) {
  return new Promise((resolve, reject) => {
    db.transaction(Firebird.ISOLATION_READ_COMMITTED, (err, tr) => (err ? reject(err) : resolve(tr)));
  });
}
function trQuery(tr, sql, params = []) {
  return new Promise((resolve, reject) => {
    tr.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
  });
}
function trCommit(tr) { return new Promise((resolve, reject) => tr.commit((err) => (err ? reject(err) : resolve()))); }
function trRollback(tr) { return new Promise((resolve) => { try { tr.rollback(() => resolve()); } catch { resolve(); } }); }
// Formata CNPJ/CPF (só dígitos) pontuado, como o APP_CLIENTES_SEARCH espera.
function formatarDoc(s) {
  const d = String(s || "").replace(/\D+/g, "");
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  if (d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  return d;
}
// Data no formato que as procedures do Syntech esperam: MM/DD/YYYY.
function dataUSA(d) { const p = (n) => String(n).padStart(2, "0"); return `${p(d.getMonth() + 1)}/${p(d.getDate())}/${d.getFullYear()}`; }

// ── chamada na nossa API ─────────────────────────────────────────────────────
async function enviarPedido(payload) {
  const url = CONFIG.api.base.replace(/\/+$/, "") + "/api/integracao/pedido";
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token },
    body: JSON.stringify(payload),
  });
  const txt = await r.text();
  let js = {};
  try { js = JSON.parse(txt); } catch { /* resposta não-JSON */ }
  return { ok: r.ok, status: r.status, js, txt };
}

// ── auto-atualização ──────────────────────────────────────────────────────────
// Pergunta ao servidor se existe uma versão mais nova da ponte. Se existir, baixa
// e sobrescreve este próprio arquivo — a versão nova passa a valer na PRÓXIMA
// rodada (o start.bat roda "node sync.js --once" de novo a cada 2 min). Assim o
// usuário nunca mais precisa copiar arquivo. Qualquer falha aqui é ignorada: a
// ponte continua funcionando com a versão atual.
async function autoAtualizar() {
  try {
    if (!CONFIG.api || !CONFIG.api.base) return;
    const url = CONFIG.api.base.replace(/\/+$/, "") + "/api/integracao/bridge-sync";
    const r = await fetch(url, { headers: { "X-Integracao-Token": CONFIG.api.token || "", "X-Ponte-Versao": PONTE_VERSAO } });
    if (!r.ok) { log("auto-atualização: bridge-sync respondeu " + r.status + " (segue na versão atual)"); return; }
    const novo = await r.text();
    // validações de segurança: conteúdo precisa parecer o sync.js de verdade
    if (!novo || novo.length < 1000 || novo.indexOf("PONTE Syntech") === -1 || novo.indexOf("PONTE_VERSAO") === -1) return;
    const m = novo.match(/PONTE_VERSAO\s*=\s*["']([^"']+)["']/);
    const versaoNova = m && m[1];
    log("auto-atualização: servidor tem v" + (versaoNova || "?") + ", eu estou na v" + PONTE_VERSAO + ".");
    if (!versaoNova || versaoNova === PONTE_VERSAO) return; // já estou na última
    fs.writeFileSync(__filename, novo);
    log(`ponte ATUALIZADA sozinha: ${PONTE_VERSAO} → ${versaoNova}.`);
    // IMPORTANTE: NÃO continuar rodando o código VELHO que já está na memória.
    // No modo --once (Agendador de Tarefas re-executa a cada 2 min), saímos agora
    // e o PRÓXIMO ciclo já carrega a versão nova do disco. Evita o "ciclo chato" de
    // rodar a versão velha (que pode travar) depois de atualizar.
    if (UMA_VEZ) {
      log(`saindo pra o próximo ciclo (~${INTERVALO / 1000}s) rodar a versão nova.`);
      // NÃO sair na marra com process.exit() agora: fazer isso enquanto o socket do
      // fetch ainda está fechando dá "Assertion failed UV_HANDLE_CLOSING" no Windows.
      // Em vez disso, sinaliza pro main NÃO rodar o código velho e deixa o processo
      // encerrar limpo; um timer curto garante a saída caso algo segure o event loop.
      setTimeout(() => process.exit(0), 1200);
      return true;
    }
    log(`vale na próxima rodada (~${INTERVALO / 1000}s).`);
  } catch (e) {
    log("! auto-atualização falhou (seguindo na versão atual):", e.message);
  }
  return false;
}

// ── monta e envia UM pedido (cabeçalho + itens) ──────────────────────────────
async function processarPedido(db, ped) {
  // Cliente (só o nome é garantido; cnpj/cidade/uf são opcionais — ajuste se o ERP tiver).
  let clienteNome = null, clienteExtra = {};
  try {
    // Se por algum motivo as colunas extras não puderem ser lidas, cai no jeito antigo (só o NOME) — o pedido NUNCA deixa de entrar por causa disso.
    let cl;
    try { cl = await query(db, "SELECT NOME, FANTASIA, CNPJ_CPF FROM CLIENTES WHERE CODIGO = ?", [ped.COD_CLI]); }
    catch { cl = await query(db, "SELECT NOME FROM CLIENTES WHERE CODIGO = ?", [ped.COD_CLI]); }
    clienteNome = cl[0] ? String(cl[0].NOME || "").trim() : null;
    // Código do Syntech + CNPJ + fantasia: é o elo seguro pra achar a razão social no cadastro (só leitura).
    if (cl[0]) clienteExtra = { codigo: String(ped.COD_CLI == null ? "" : ped.COD_CLI).trim(), cnpj: String(cl[0].CNPJ_CPF || "").replace(/\D/g, ""), fantasia: String(cl[0].FANTASIA || "").trim() };
  } catch { /* sem cliente */ }

  // Itens: quebra por COR e TAMANHO (CORES_PEDIDO.QUANT). Pula item BAIXADO ('B').
  // TAMANHO real = TAMANHO_PROD.DETALHE (ex.: 45X45). Se o join não casar, cai no código do tamanho.
  const SQL_ITENS =
    `SELECT IT.COD_PROD, PR.NOME AS PRODUTO, IT.TAMANHO,
            TP.DETALHE AS TAM_DETALHE,
            CR.NOME AS COR, IC.QUANT, IT.PRECO,
            IT.QUANT_PED, IT.QUANT_ENTR, IT.BAIXADO
       FROM ITENS_PEDIDO IT
       INNER JOIN PRODUTOS PR ON PR.CODIGO = IT.COD_PROD
       LEFT JOIN CORES_PEDIDO IC ON IC.NUMERO = IT.NUMERO AND IC.COD_PROD = IT.COD_PROD AND IC.TAMANHO = IT.TAMANHO
       LEFT JOIN CORES CR ON CR.NUMERO = IC.COD_COR
       LEFT JOIN TAMANHO_PROD TP ON TP.COD_PROD = IT.COD_PROD AND TP.AUTOINC = IT.AUTOINC_TAM
      WHERE IT.NUMERO = ? AND COALESCE(IT.BAIXADO, ' ') <> 'B'
      ORDER BY IT.COD_PROD, IT.AUTOINC_TAM`;

  let linhas = [];
  try {
    linhas = await query(db, SQL_ITENS, [ped.NUMERO]);
  } catch (e) {
    // Se o join do TAMANHO_PROD falhar (nome de coluna diferente nessa base), tenta sem ele.
    log(`  (itens: join TAMANHO_PROD falhou — ${e.message}; tentando sem o detalhe)`);
    const SQL_SIMPLES =
      `SELECT IT.COD_PROD, PR.NOME AS PRODUTO, IT.TAMANHO, NULL AS TAM_DETALHE,
              CR.NOME AS COR, IC.QUANT, IT.PRECO, IT.QUANT_PED, IT.QUANT_ENTR, IT.BAIXADO
         FROM ITENS_PEDIDO IT
         INNER JOIN PRODUTOS PR ON PR.CODIGO = IT.COD_PROD
         LEFT JOIN CORES_PEDIDO IC ON IC.NUMERO = IT.NUMERO AND IC.COD_PROD = IT.COD_PROD AND IC.TAMANHO = IT.TAMANHO
         LEFT JOIN CORES CR ON CR.NUMERO = IC.COD_COR
        WHERE IT.NUMERO = ? AND COALESCE(IT.BAIXADO, ' ') <> 'B'
        ORDER BY IT.COD_PROD, IT.AUTOINC_TAM`;
    linhas = await query(db, SQL_SIMPLES, [ped.NUMERO]);
  }

  const itens = linhas
    .map((r) => {
      const qtd = Number(r.QUANT != null ? r.QUANT : r.QUANT_PED) || 0;
      const tamanho = String((r.TAM_DETALHE != null && String(r.TAM_DETALHE).trim()) || r.TAMANHO || "").trim();
      return {
        produto: String(r.PRODUTO || "").trim(),
        ref: String(r.COD_PROD || "").trim(),
        cor: String(r.COR || "").trim(),
        tamanho,
        qtd,
        preco: Number(r.PRECO) || 0,
      };
    })
    .filter((it) => it.produto && it.qtd > 0);

  if (!itens.length) { log(`  pedido ${ped.NUMERO}: sem itens válidos — pulado`); return; }

  const toISO = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : (d ? String(d) : null));
  const payload = {
    numero: String(ped.NUMERO),
    data: toISO(ped.DATA),
    data_entrega: toISO(ped.DATA_ENTR), // data de entrega do Syntech (null se a base não tiver)
    cliente: { nome: clienteNome || "SEM CLIENTE", ...clienteExtra },
    itens,
  };

  const res = await enviarPedido(payload);
  if (res.ok && res.js && res.js.duplicado) log(`  pedido ${ped.NUMERO}: já existia (ok)`);
  else if (res.ok) log(`  pedido ${ped.NUMERO}: enviado ✓ (${itens.length} item(ns))`);
  else log(`  pedido ${ped.NUMERO}: FALHOU (${res.status}) ${res.txt.slice(0, 160)}`);
  return res.ok;
}

// ── ESTOQUE: lê o saldo do ERP e espelha no sistema (só leitura lá no site/CRM) ──
// A consulta fica no config.estoque.sql porque o nome da tabela/colunas de saldo
// varia por base — o pessoal do Syntech informa. Ela deve devolver as colunas:
//   PRODUTO, REF, COR, TAMANHO, SALDO, UNIDADE
async function enviarEstoque(itens, lote, fim) {
  const url = CONFIG.api.base.replace(/\/+$/, "") + "/api/integracao/estoque";
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token },
    body: JSON.stringify({ itens, full: true, lote, fim: !!fim }),
  });
  return r.ok;
}
async function rodadaEstoque(db) {
  // PREFERIDO: estoque EXATO por cor/tamanho via a procedure OFICIAL do Syntech
  // (documento de integração: APP_ESTOQUE_DETALHADO(COD_PROD) → COR, COD_COR, TAMANHO, SALDO…).
  // Se não funcionar (procedure ausente/erro), CAI no modo antigo (CONFIG.estoque.sql).
  let itens = null;
  try { itens = await estoquePorCor(db); } catch (e) { log("! estoque por cor: erro —", e.message); itens = null; }

  if (!itens) {
    const sql = CONFIG.estoque && CONFIG.estoque.sql;
    if (!sql) { log("estoque: sem APP_ESTOQUE_DETALHADO e sem CONFIG.estoque.sql — nada a espelhar"); return; }
    let linhas = [];
    try { linhas = await query(db, sql); }
    catch (e) { log("! estoque: consulta (fallback) falhou —", e.message); return; }
    itens = linhas.map((r) => ({
      produto: String(r.PRODUTO || "").trim(),
      ref: String(r.REF || "").trim(),
      cor: String(r.COR || "").trim(),
      tamanho: String(r.TAMANHO || "").trim(),
      saldo: Number(r.SALDO) || 0,
      unidade: String(r.UNIDADE || "").trim(),
    })).filter((x) => x.ref || x.produto);
  }
  // Usa um 'lote' único por rodada; no ÚLTIMO lote (e só se TODOS deram certo) manda
  // fim=true, e aí o servidor apaga o estoque que sumiu do Syntech (sem saldo fantasma).
  // Se algum lote falhar, não manda o fim — melhor deixar linha velha do que apagar por engano.
  const lote = "L" + Date.now();
  if (!itens.length) {
    // Syntech sem NENHUM saldo (leitura ok, mas nada retornou) → manda fim com itens vazio
    // pra o servidor ZERAR o espelho (senão ficaria estoque fantasma). Só acontece quando
    // a leitura foi bem-sucedida e genuinamente vazia (erro vira null e cai no fallback).
    const ok = await enviarEstoque([], lote, true);
    log(ok ? "estoque: Syntech vazio — espelho zerado" : "estoque: vazio, mas falhou ao zerar (tenta na próxima)");
    return;
  }
  // envia em lotes de 500 pra não estourar o tamanho da requisição.
  let enviados = 0, todasOk = true;
  for (let i = 0; i < itens.length; i += 500) {
    const ultimo = i + 500 >= itens.length;
    const ok = await enviarEstoque(itens.slice(i, i + 500), lote, ultimo && todasOk);
    if (ok) enviados += Math.min(500, itens.length - i); else todasOk = false;
  }
  log(`estoque: ${enviados}/${itens.length} saldo(s) por cor espelhado(s)` + (todasOk ? " [espelho = Syntech]" : " (incompleto — mantém linhas antigas)"));
}

// Estoque EXATO por cor/tamanho usando a procedure do documento de integração.
// Lista os produtos ativos e chama APP_ESTOQUE_DETALHADO(COD_PROD) pra cada um.
// Devolve null (pra cair no fallback) se a procedure não existir / falhar em TODOS.
async function estoquePorCor(db) {
  const cfg = CONFIG.estoque || {};
  if (cfg.porCor === false) return null; // dá pra desligar no config se precisar
  const proc = cfg.proc || "APP_ESTOQUE_DETALHADO";
  // TODOS os produtos (inclusive INATIVOS): as peças de kit costumam ficar inativas no
  // Syntech, mas o catálogo precisa do estoque por cor delas pra calcular o kit.
  const prodSql = cfg.produtosSql || "SELECT CODIGO FROM PRODUTOS";
  let prods = [];
  try { prods = await query(db, prodSql); }
  catch (e) { log("! estoque por cor: lista de produtos falhou —", e.message); return null; }
  if (!prods || !prods.length) return null;
  // A procedure devolve a cor como CÓDIGO (NUMERO da tabela CORES). O catálogo casa a cor
  // pelo NOME — então montamos aqui o mapa código→nome da tabela CORES (a mesma que o
  // catálogo usa pros produtos). Assim o estoque por cor casa certinho.
  const corNomePorCod = new Map();
  try {
    const cs = await query(db, "SELECT NUMERO, NOME FROM CORES");
    for (const c of (cs || [])) { const cod = String(c.NUMERO != null ? c.NUMERO : "").trim(); const nm = String(c.NOME || "").trim(); if (cod && nm) corNomePorCod.set(cod, nm); }
  } catch (e) { log("! estoque por cor: mapa de cores (CORES) falhou —", e.message); }
  const itens = [];
  let okP = 0, erroP = 0, primeiroErro = "";
  for (const p of prods) {
    const cod = String((p.CODIGO != null ? p.CODIGO : (p.COD_PROD != null ? p.COD_PROD : p.COD)) || "").trim();
    if (!cod) continue;
    try {
      const rows = await query(db, `SELECT * FROM ${proc}(?)`, [cod]);
      let temLinha = false;
      for (const r of (rows || [])) {
        const codCor = String(r.COD_COR != null ? r.COD_COR : (r.COR != null ? r.COR : "")).trim();
        // nome da cor: mapa CORES (por código) > NOME que a procedure devolver > o código cru.
        const cor = corNomePorCod.get(codCor) || String(r.NOME || r.COR || "").trim();
        const tam = String(r.TAMANHO || "").trim();
        if (!cor && !tam) continue;
        // Além do SALDO, o APP_ESTOQUE_DETALHADO devolve PRODUCAO (em produção / OP aberta no
        // Syntech), PEDIDO (reservado em pedido de venda) e PED_COMPRA (em compra). Passamos
        // adiante pra mostrar "em produção do Syntech" no Precisa Produzir (só leitura).
        itens.push({
          produto: cod, ref: cod, cor, tamanho: tam, saldo: Number(r.SALDO) || 0, unidade: "",
          producao: Number(r.PRODUCAO) || 0, pedido: Number(r.PEDIDO) || 0, ped_compra: Number(r.PED_COMPRA) || 0,
        });
        temLinha = true;
      }
      if (temLinha) okP++;
    } catch (e) { erroP++; if (!primeiroErro) primeiroErro = e.message; }
  }
  // Reporta o resultado pro servidor (aparece no indicador "Estoque do Syntech"),
  // pra dar pra diagnosticar sem precisar olhar o log da ponte.
  try {
    const base = CONFIG.api.base.replace(/\/+$/, "");
    await fetch(base + "/api/integracao/estoque-diag", {
      method: "POST", headers: { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token || "" },
      body: JSON.stringify({ proc, com_cor: okP, sem_detalhe: erroP, itens: itens.length, produtos: prods.length, erro: String(primeiroErro || "").slice(0, 300) }),
    });
  } catch { /* não bloqueia o estoque */ }
  // Nenhum produto respondeu → procedure errada/ausente → cai no fallback antigo.
  if (!okP && erroP) { log(`! estoque por cor: ${proc} falhou em todos (${erroP}) — ${primeiroErro}. Uso o modo antigo.`); return null; }
  // A procedure devolveu estoque pra POUQUÍSSIMOS produtos (ex.: rodando de fora da
  // empresa, as chamadas uma-a-uma caem/voltam vazias). Não é confiável — e, pior, o
  // servidor apagaria o estoque dos demais achando que zeraram. Então cai na consulta
  // DIRETA na tabela (CONFIG.estoque.sql = ESTOQUE_DETALHADO): UMA query só, traz tudo.
  const poucos = okP < Math.max(10, Math.floor((prods.length || 0) * 0.1));
  if (poucos && CONFIG.estoque && CONFIG.estoque.sql) {
    log(`estoque por cor: só ${okP} de ${prods.length} produto(s) via ${proc} — pouco demais; uso a consulta direta (ESTOQUE_DETALHADO).`);
    return null;
  }
  log(`estoque por cor: ${itens.length} saldo(s) por cor de ${okP} produto(s)` + (erroP ? ` (${erroP} sem detalhe)` : ""));
  return itens;
}

// ── RECEITA DO KIT: lê INSUMOS_PROD (kit → peças) e espelha no sistema ─────────
// O kit (ex.: QC1078-1 "KIT BALLS QUEEN + 55X35") é montado por insumos (KT1078-C x2,
// KT1078-P x1). A tabela é pequena; manda tudo e o servidor substitui. Assim o
// catálogo sabe quais produtos são kit e calcula o estoque ao vivo pelas peças.
async function rodadaKits(db) {
  let rows = [];
  try { rows = await query(db, "SELECT CODIGO, COD_PROD, QUANTIDADE, TAMANHO FROM INSUMOS_PROD"); }
  catch (e) { log("! kits: consulta falhou —", e.message); return; }
  const itens = rows.map((r) => ({
    kit: String(r.CODIGO || "").trim(),
    componente: String(r.COD_PROD || "").trim(),
    quantidade: Number(r.QUANTIDADE) || 1,
    tamanho: String(r.TAMANHO || "").trim(),
  })).filter((x) => x.kit && x.componente);
  if (!itens.length) { log("kits: nada a enviar"); return; }
  try {
    const url = CONFIG.api.base.replace(/\/+$/, "") + "/api/integracao/kits";
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token },
      body: JSON.stringify({ itens }),
    });
    log(`kits: ${r.ok ? itens.length + " linha(s) de receita espelhada(s)" : "falhou (" + r.status + ")"}`);
  } catch (e) { log("! kits: falhou ao enviar —", e.message); }
}

// ── CATÁLOGO: produtos (nome, preços, grupo, classe, cores, tamanhos) ─────────
// Incremental por PRODUTOS.DATA_ALT_REG (muda em qualquer alteração, incl. estoque).
// Tipos de fio do Syntech (tabela TIPO_FIO): código → nome. SÓ LEITURA; se a tabela tiver outro formato, devolve vazio
// (o servidor mostra o código do fio no lugar do nome).
async function lerTiposFio(db) {
  const mapa = {};
  try {
    const rows = await query(db, "SELECT * FROM TIPO_FIO");
    for (const r of rows) {
      const k = Object.keys(r);
      const cod = r.CODIGO != null ? r.CODIGO : (r.COD != null ? r.COD : (r.NUMERO != null ? r.NUMERO : (r.ID != null ? r.ID : null)));
      const nomeKey = ["NOME", "DESCRICAO", "TIPO_FIO", "TIPO", "DESCR"].find((x) => r[x] != null && String(r[x]).trim()) || k.find((x) => typeof r[x] === "string" && String(r[x]).trim() && !/^(COD|FLAG|ID)/.test(x));
      if (cod != null && nomeKey) mapa[String(Number(cod)) === String(cod).trim() ? String(Number(cod)) : String(cod).trim()] = String(r[nomeKey]).trim();
    }
  } catch (e) { log("  (tipos de fio indisponíveis —", e.message + ")"); }
  return mapa;
}
// FIOS do produto (até 8 linhas "bico"): [{cod, nome, perc, parte}] só das linhas preenchidas.
function fiosDoProduto(p, tipos) {
  const out = [];
  for (let n = 1; n <= 8; n++) {
    const cod = p["TIPO_FIO" + n], perc = p["PERC" + n];
    if ((cod == null || cod === "") && (perc == null || perc === "")) continue;
    const c = cod == null ? "" : String(Number(cod) === Number(cod) ? Number(cod) : cod).trim();
    out.push({ cod: c, nome: tipos[c] || "", perc: Number(perc) || 0, parte: String(p["PARTE" + n] == null ? "" : p["PARTE" + n]).trim() });
  }
  return out;
}
async function enviarProdutos(itens) {
  const url = CONFIG.api.base.replace(/\/+$/, "") + "/api/integracao/produtos";
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token },
    body: JSON.stringify({ itens }),
  });
  return r.ok;
}
function hexCor(v) {
  const s = String(v || "").trim();
  if (!s) return "";
  return /^#/.test(s) ? s : (/^[0-9a-fA-F]{6}$/.test(s) ? "#" + s : s);
}
// opts.codigos = lê SÓ esses produtos (conferência por código, não mexe na marca d'água) · senão: incremental por data,
// com releitura COMPLETA uma vez por dia (pega produto cuja data de alteração não é confiável).
async function rodadaProdutos(db, estado, opts = {}) {
  if (CONFIG.produtos && CONFIG.produtos.ativo === false) return;
  const soCodigos = Array.isArray(opts.codigos) && opts.codigos.length ? opts.codigos : null;
  const hojeUTC = new Date().toISOString().slice(0, 10);
  if (soCodigos && CONFIG.produtos && CONFIG.produtos.sql) { log("produtos: conferência por código ignorada (há uma consulta personalizada em config.produtos.sql)"); return; }
  // Correção de acentos (v2): força UMA re-leitura completa dos produtos pra
  // regravar com os acentos certos. Depois o incremental normal volta sozinho —
  // o usuário não precisa apagar o state.json.
  const inicio = (CONFIG.produtos && CONFIG.produtos.desde ? `${CONFIG.produtos.desde} 00:00:00` : "1900-01-01 00:00:00");
  // repuxaV4 (dez/2026): releitura COMPLETA, inclusive produtos sem data de alteração e ignorando CONFIG.produtos.desde
  // (produtos novos de um grupo/cliente exclusivo, ex.: Artelasse, não estavam chegando). Só LÊ do Syntech.
  const repuxarTudo = !soCodigos && (!estado.acentosV2 || !estado.precosV1 || !estado.repuxaV3 || !estado.repuxaV4 || !estado.composV1 || estado.relDia !== hojeUTC);
  // Releitura de folga de 24 h: a marca d'água pode ficar ADIANTADA (fuso/data não confiável — foi o que escondeu produtos novos);
  // reler o último dia é barato (reenvio por código é idempotente) e a conferência por código cobre o resto.
  const desde = repuxarTudo ? "1900-01-01 00:00:00" : (estado.ultimaAltProd ? recuarMin(estado.ultimaAltProd, 24 * 60) : inicio);
  if (repuxarTudo) log("produtos: releitura COMPLETA (uma vez por dia / após atualização da ponte)…");
  // COMPOSIÇÃO (texto) e FIO (tipo + %) do cadastro do produto no Syntech — só LEITURA.
  const COLS_COMPOS = ", A.COMPOSICAO, A.TIPO_COMPOSICAO, A.OBS" + [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `, A.TIPO_FIO${n}, A.PERC${n}, A.PARTE${n}`).join("");
  const montarSqlProd = (comCompos) =>
    `SELECT A.CODIGO, A.NOME, A.UNIDADE, A.PRECO_VENDA, A.PRECO_VENDA_LJ, A.INATIVO,
            A.PROMOCAO, A.DESCONTO_AUTO, B.DESCRICAO AS CLASSE, C.DESCRICAO AS GRUPO,
            A.DATA_ALT_REG, A.ESTOQUE_ATUAL${comCompos ? COLS_COMPOS : ""}
       FROM PRODUTOS A
       LEFT JOIN CLASS_PROD B ON B.CODIGO = A.CLASSIFICACAO
       LEFT JOIN GRUPO_PROD C ON C.CODIGO = A.GRUPO
      WHERE ${soCodigos ? "TRIM(A.CODIGO) IN (" + soCodigos.map(() => "?").join(",") + ")" : "(A.DATA_ALT_REG > ?" + (repuxarTudo ? " OR A.DATA_ALT_REG IS NULL" : "") + ")"}
      ORDER BY A.DATA_ALT_REG`;
  const SQL_PROD = (CONFIG.produtos && CONFIG.produtos.sql) || montarSqlProd(true);
  const SQL_PROD_BASE = (CONFIG.produtos && CONFIG.produtos.sql) || montarSqlProd(false);
  let prods = [];
  let temCompos = !(CONFIG.produtos && CONFIG.produtos.sql); // consulta personalizada não traz composição
  try { prods = await query(db, SQL_PROD, soCodigos ? soCodigos : [desde]); }
  catch (e) {
    log("! produtos: consulta com composição falhou (", e.message, ") — lendo sem composição");
    temCompos = false;
    try { prods = await query(db, SQL_PROD_BASE, soCodigos ? soCodigos : [desde]); }
    catch (e2) { log("! produtos: consulta falhou —", e2.message); return; }
  }
  const tiposFio = temCompos ? await lerTiposFio(db) : {};
  if (!prods.length) { if (!soCodigos) log(`produtos: sem novidades (desde ${desde})`); return; }

  log(`produtos: ${prods.length} novo(s)/alterado(s)`);
  const lote = [];
  let maiorAlt = estado.ultimaAltProd || null;
  // marca d'água nunca anda para o FUTURO (data absurda num produto travaria o incremental para sempre)
  const limiteAlt = formatarParaFirebird(new Date(Date.now() + 2 * 86400000));
  for (const p of prods) {
    const ref = String(p.CODIGO || "").trim();
    if (!ref) continue;
    // cores do produto (com nome e hex)
    let cores = [];
    try {
      const cr = await query(db, "SELECT C.NUMERO, C.NOME, C.COR_HTML FROM CORES_PROD CP INNER JOIN CORES C ON C.NUMERO = CP.COD_COR WHERE CP.COD_PROD = ?", [ref]);
      cores = cr.map((r) => ({ numero: r.NUMERO, nome: String(r.NOME || "").trim(), hex: hexCor(r.COR_HTML) }));
    } catch { /* sem cores */ }
    // tamanhos do produto — COM preço por tamanho (a Big Tricot usa "Preços
    // Diferenciados": cada tamanho tem seu preço). Em TAMANHO_PROD:
    //   PRECO_VENDA = atacado ; PRECO_VENDA_LJ = varejo (loja).
    // Prefere a MEDIDA real (DETALHE, ex.: 45X45); cai no código do tamanho se não houver.
    let tamanhos = [];
    try {
      let tm;
      try { tm = await query(db, "SELECT TAMANHO, DETALHE, PRECO_VENDA, PRECO_VENDA_LJ FROM TAMANHO_PROD WHERE COD_PROD = ? ORDER BY AUTOINC", [ref]); }
      catch {
        try { tm = await query(db, "SELECT TAMANHO, DETALHE FROM TAMANHO_PROD WHERE COD_PROD = ?", [ref]); }
        catch { tm = await query(db, "SELECT TAMANHO FROM TAMANHO_PROD WHERE COD_PROD = ?", [ref]); }
      }
      tamanhos = tm.map((r) => {
        const medida = String((r.DETALHE != null && String(r.DETALHE).trim()) || r.TAMANHO || "").trim();
        return {
          medida,
          tamanho: String(r.TAMANHO || "").trim(),
          atacado: Number(r.PRECO_VENDA) || 0,
          varejo: Number(r.PRECO_VENDA_LJ) || 0,
        };
      }).filter((x) => x.medida);
    } catch { /* sem tamanhos */ }
    const promo = String(p.PROMOCAO || "") === "S" && p.DESCONTO_AUTO != null;
    const desc = promo ? Number(p.DESCONTO_AUTO) || 0 : 0;
    const pa = Number(p.PRECO_VENDA) || 0, pv = Number(p.PRECO_VENDA_LJ) || 0;
    lote.push({
      ref,
      nome: String(p.NOME || "").trim(),
      unidade: String(p.UNIDADE || "").trim(),
      classe: String(p.CLASSE || "").trim(),
      grupo: String(p.GRUPO || "").trim(),
      preco_atacado: pa,
      preco_varejo: pv,
      preco_atacado_promo: promo ? Math.round(pa * (1 - desc / 100) * 100) / 100 : null,
      preco_varejo_promo: promo ? Math.round(pv * (1 - desc / 100) * 100) / 100 : null,
      estoque_geral: Number(p.ESTOQUE_ATUAL) || 0,
      inativo: String(p.INATIVO || "") === "S" ? 1 : 0,
      cores, tamanhos,
      ...(temCompos ? { composicao: String(p.COMPOSICAO == null ? "" : p.COMPOSICAO).trim(), tipo_composicao: String(p.TIPO_COMPOSICAO == null ? "" : p.TIPO_COMPOSICAO).trim(), fios: fiosDoProduto(p, tiposFio), tem_compos: 1 } : {}),
      data_alt_reg: p.DATA_ALT_REG instanceof Date ? p.DATA_ALT_REG.toISOString() : String(p.DATA_ALT_REG || ""),
    });
    if (p.DATA_ALT_REG && !soCodigos) {
      const alt = formatarParaFirebird(p.DATA_ALT_REG);
      if (alt <= limiteAlt && (!maiorAlt || alt > maiorAlt)) maiorAlt = alt;
    }
  }
  // envia em lotes de 200. Só avança a "marca d'água" se TUDO foi enviado —
  // assim, se um envio falhar, ele tenta de novo na próxima rodada (não pula).
  let enviados = 0, todasOk = true;
  for (let i = 0; i < lote.length; i += 200) {
    const ok = await enviarProdutos(lote.slice(i, i + 200));
    if (ok) enviados += Math.min(200, lote.length - i); else todasOk = false;
  }
  if (!soCodigos && todasOk && (maiorAlt || repuxarTudo)) salvarEstado({ ...lerEstado(), ultimaAltProd: maiorAlt || estado.ultimaAltProd || null, acentosV2: true, precosV1: true, repuxaV3: true, repuxaV4: true, composV1: true, ...(repuxarTudo ? { relDia: hojeUTC } : {}) });
  log(`produtos: ${enviados}/${lote.length} enviado(s).` + (todasOk ? (soCodigos ? " (conferência por código)" : ` última alteração: ${maiorAlt}`) : " (envio incompleto — tentarei de novo na próxima rodada)"));
}

// CONFERÊNCIA POR CÓDIGO (não depende de data): manda ao servidor TODOS os códigos do Syntech; o servidor responde
// quais ainda não existem aqui e a ponte lê só esses. Garante que produto NOVO chegue sempre, qualquer que seja a
// data de alteração dele. Só LÊ do Syntech.
async function conferirProdutos(db, estado) {
  if (CONFIG.produtos && CONFIG.produtos.ativo === false) return;
  let rows;
  try { rows = await query(db, "SELECT CODIGO FROM PRODUTOS"); }
  catch (e) { log("! conferência de produtos: consulta falhou —", e.message); return; }
  const codigos = [...new Set(rows.map((r) => String(r.CODIGO || "").trim()).filter(Boolean))];
  if (!codigos.length) return;
  let resp = null;
  try {
    const r = await fetch(CONFIG.api.base.replace(/\/+$/, "") + "/api/integracao/produtos-conferir", {
      method: "POST", headers: { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token },
      body: JSON.stringify({ codigos, versao: PONTE_VERSAO }),
    });
    resp = r.ok ? await r.json() : null;
  } catch (e) { log("! conferência de produtos: falhou ao falar com o servidor —", e.message); return; }
  const faltando = resp && Array.isArray(resp.faltando) ? resp.faltando : [];
  if (!faltando.length) { log(`produtos: conferência ok (${codigos.length} no Syntech, nada faltando)`); return; }
  log(`produtos: ${faltando.length} faltando aqui → importando (${faltando.slice(0, 5).join(", ")}${faltando.length > 5 ? "…" : ""})`);
  for (let i = 0; i < faltando.length; i += 40) await rodadaProdutos(db, estado, { codigos: faltando.slice(i, i + 40) });
}

// EDIÇÃO LIMITADA (ED): relê SEMPRE os tamanhos/cores de todos os produtos ED, a cada rodada. Motivo: quando só se
// ACRESCENTA um tamanho a um produto já existente, a data de alteração do produto pode não mudar e o tamanho novo
// não chegava. São poucos produtos (barato) e o reenvio por código é idempotente. Só LÊ do Syntech.
async function rodadaProdutosED(db, estado) {
  if (CONFIG.produtos && CONFIG.produtos.ativo === false) return;
  let rows;
  try { rows = await query(db, "SELECT CODIGO FROM PRODUTOS WHERE UPPER(TRIM(CODIGO)) LIKE 'ED%'"); }
  catch (e) { log("! produtos ED: consulta falhou —", e.message); return; }
  const codigos = [...new Set(rows.map((r) => String(r.CODIGO || "").trim()).filter(Boolean))];
  if (!codigos.length) return;
  log("produtos ED: relendo tamanhos de " + codigos.length + " produto(s)");
  for (let i = 0; i < codigos.length; i += 40) await rodadaProdutos(db, estado, { codigos: codigos.slice(i, i + 40) });
}

// Produtos NUNCA podem ser bloqueados por outra etapa da rodada: cada passo tem a sua proteção.
async function produtosSeguro(db, estado) {
  try { await rodadaProdutos(db, estado); } catch (e) { log("! produtos:", e.message); }
  try { await conferirProdutos(db, estado); } catch (e) { log("! conferência de produtos:", e.message); }
  try { await rodadaProdutosED(db, estado); } catch (e) { log("! produtos ED:", e.message); }
}

// ── DIAGNÓSTICO (uma vez): descobre a estrutura do banco do Syntech ───────────
// Lista as tabelas/colunas e tira uma amostra das tabelas de produto/tamanho/preço
// e manda pro servidor (POST /api/integracao/diag). Serve pra eu (dev) descobrir
// o nome EXATO das colunas de preço por tamanho sem o usuário fazer nada. Roda só
// UMA vez (controlado pela flag no state.json); pra pedir de novo, troca o nome
// da flag aqui embaixo (DIAG_FLAG) numa versão nova da ponte.
const DIAG_FLAG = "diagV3_pedidos";
function limparValor(v) {
  if (v == null) return v;
  if (v instanceof Date) return v.toISOString();
  if (Buffer.isBuffer(v)) return `[blob ${v.length}b]`;
  if (typeof v === "string") return v.length > 300 ? v.slice(0, 300) + "…" : v;
  if (typeof v === "object") { try { return JSON.parse(JSON.stringify(v)); } catch { return String(v); } }
  return v;
}
function limparLinha(r) {
  const o = {};
  for (const k of Object.keys(r || {})) o[k] = limparValor(r[k]);
  return o;
}
async function enviarDiag(diag) {
  try {
    const url = CONFIG.api.base.replace(/\/+$/, "") + "/api/integracao/diag";
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token },
      body: JSON.stringify(diag),
    });
    return r.ok;
  } catch (e) { log("! diagnóstico: falhou ao enviar —", e.message); return false; }
}
async function rodadaDiagnostico(db, estado) {
  if (estado[DIAG_FLAG]) return; // já mandei
  log("diagnóstico: explorando a estrutura do banco (uma vez só)…");
  const diag = { versao: PONTE_VERSAO, quando: new Date().toISOString(), tabelas: [], amostras: {}, erros: [] };
  try {
    const tbs = await query(db,
      "SELECT TRIM(RDB$RELATION_NAME) AS NOME FROM RDB$RELATIONS WHERE COALESCE(RDB$SYSTEM_FLAG,0)=0 AND RDB$VIEW_BLR IS NULL ORDER BY RDB$RELATION_NAME");
    const nomes = tbs.map((r) => String(r.NOME || "").trim()).filter(Boolean);
    // sempre amostra essas (centrais p/ preço por tamanho)
    const candidatas = new Set(["PRODUTOS", "TAMANHO_PROD"]);
    for (const nome of nomes) {
      let cols = [];
      try {
        const cs = await query(db,
          "SELECT TRIM(RF.RDB$FIELD_NAME) AS CAMPO FROM RDB$RELATION_FIELDS RF WHERE RF.RDB$RELATION_NAME = ? ORDER BY RF.RDB$FIELD_POSITION",
          [nome]);
        cols = cs.map((r) => String(r.CAMPO || "").trim()).filter(Boolean);
      } catch (e) { diag.erros.push(`cols ${nome}: ${e.message}`); }
      diag.tabelas.push({ nome, colunas: cols });
      const un = nome.toUpperCase();
      if (/PRECO|PRECOS|VALOR|TABPR|TAB_PR|PRCO/.test(un)) candidatas.add(nome);
      if (cols.some((cc) => { const u = cc.toUpperCase(); return /PRECO|VALOR|ATACAD|VAREJO|^C[0-9]$|CUSTO/.test(u); })) candidatas.add(nome);
    }
    for (const nome of candidatas) {
      try {
        const rows = await query(db, `SELECT FIRST 3 * FROM ${nome}`);
        diag.amostras[nome] = rows.map(limparLinha);
      } catch (e) { diag.erros.push(`amostra ${nome}: ${e.message}`); }
    }
  } catch (e) { diag.erros.push("geral: " + e.message); }

  // ── Estrutura de ESCRITA de PEDIDO (Fase 4: criar pedido no Syntech) ─────────
  // SÓ LEITURA. Mapeia colunas obrigatórias, o gerador do NUMERO (valor atual sem
  // incrementar) e um pedido real de exemplo, pra eu montar o INSERT certo depois.
  diag.pedido = { colunas: {}, geradores: [], amostra: {}, outras: {}, erros: [] };
  const colsComNull = async (tabela) => {
    try {
      const cs = await query(db,
        "SELECT TRIM(RF.RDB$FIELD_NAME) AS CAMPO, RF.RDB$NULL_FLAG AS NOTNULL, F.RDB$FIELD_TYPE AS TIPO, F.RDB$FIELD_LENGTH AS TAM, RF.RDB$DEFAULT_SOURCE AS DEFSRC " +
        "FROM RDB$RELATION_FIELDS RF JOIN RDB$FIELDS F ON F.RDB$FIELD_NAME = RF.RDB$FIELD_SOURCE WHERE RF.RDB$RELATION_NAME = ? ORDER BY RF.RDB$FIELD_POSITION",
        [tabela]);
      return cs.map((r) => ({ campo: String(r.CAMPO || "").trim(), obrigatorio: Number(r.NOTNULL) === 1, tipo: r.TIPO, tam: r.TAM, def: r.DEFSRC ? String(r.DEFSRC).trim() : null }));
    } catch (e) { diag.pedido.erros.push(`cols ${tabela}: ${e.message}`); return []; }
  };
  try {
    for (const t of ["PEDIDO", "ITENS_PEDIDO", "CORES_PEDIDO"]) diag.pedido.colunas[t] = await colsComNull(t);
    // geradores (sequências): valor atual SEM incrementar (GEN_ID passo 0).
    try {
      const gs = await query(db, "SELECT TRIM(RDB$GENERATOR_NAME) AS NOME FROM RDB$GENERATORS WHERE COALESCE(RDB$SYSTEM_FLAG,0)=0 ORDER BY RDB$GENERATOR_NAME");
      for (const g of gs) {
        const nome = String(g.NOME || "").trim(); if (!nome) continue;
        const rel = /PEDIDO|ORC|\bPED\b|NUMERO|SEQ/.test(nome.toUpperCase());
        let valor = null;
        if (rel && /^[A-Za-z0-9_$]+$/.test(nome)) { try { const v = await query(db, `SELECT GEN_ID(${nome}, 0) AS V FROM RDB$DATABASE`); valor = v[0] ? v[0].V : null; } catch { /* ignora */ } }
        diag.pedido.geradores.push({ nome, valor });
      }
    } catch (e) { diag.pedido.erros.push("geradores: " + e.message); }
    // amostra de um pedido real recente (cabeçalho + itens + cores) pra copiar o formato.
    try {
      const ped = await query(db, "SELECT FIRST 1 * FROM PEDIDO ORDER BY NUMERO DESC");
      if (ped[0]) {
        diag.pedido.amostra.pedido = limparLinha(ped[0]);
        const num = ped[0].NUMERO;
        try { diag.pedido.amostra.itens = (await query(db, "SELECT FIRST 5 * FROM ITENS_PEDIDO WHERE NUMERO = ?", [num])).map(limparLinha); } catch (e) { diag.pedido.erros.push("itens: " + e.message); }
        try { diag.pedido.amostra.cores = (await query(db, "SELECT FIRST 5 * FROM CORES_PEDIDO WHERE NUMERO = ?", [num])).map(limparLinha); } catch (e) { diag.pedido.erros.push("cores: " + e.message); }
      }
    } catch (e) { diag.pedido.erros.push("amostra pedido: " + e.message); }
    // caminhos de "pedido de fora" (Bling / Site-API) — se existirem.
    for (const t of ["BLING_PEDIDOS", "BLING_ITENS", "WEB_VARIACOES", "CATALOGO", "PEDIDO_VENDA_FIO"]) {
      try { diag.pedido.outras[t] = (await query(db, `SELECT FIRST 2 * FROM ${t}`)).map(limparLinha); } catch (e) { diag.pedido.erros.push(`${t}: ${e.message}`); }
    }
    // ── VIA OFICIAL: procedures APP_* do Syntech (site → ERP) ──────────────────
    // O manual documenta APP_PEDIDO_INSERT_V2 / APP_ITENS_PEDIDO_INSERT /
    // APP_CORES_PEDIDO_INSERT / APP_CLIENTES_SEARCH / APP_CLIENTES_INSERT_V2.
    // Confirmo aqui que EXISTEM neste install e com quais parâmetros (ordem/tipo).
    diag.pedido.procedures = {};
    try {
      const procs = await query(db,
        "SELECT TRIM(RDB$PROCEDURE_NAME) AS NOME FROM RDB$PROCEDURES " +
        "WHERE COALESCE(RDB$SYSTEM_FLAG,0)=0 AND RDB$PROCEDURE_NAME LIKE 'APP%' ORDER BY RDB$PROCEDURE_NAME");
      for (const pr of procs) {
        const nome = String(pr.NOME || "").trim(); if (!nome) continue;
        let params = [];
        try {
          const ps = await query(db,
            "SELECT TRIM(PP.RDB$PARAMETER_NAME) AS CAMPO, PP.RDB$PARAMETER_NUMBER AS ORDEM, " +
            "PP.RDB$PARAMETER_TYPE AS TIPO_PARAM, F.RDB$FIELD_TYPE AS TIPO, F.RDB$FIELD_LENGTH AS TAM " +
            "FROM RDB$PROCEDURE_PARAMETERS PP JOIN RDB$FIELDS F ON F.RDB$FIELD_NAME = PP.RDB$FIELD_SOURCE " +
            "WHERE PP.RDB$PROCEDURE_NAME = ? ORDER BY PP.RDB$PARAMETER_TYPE, PP.RDB$PARAMETER_NUMBER",
            [nome]);
          params = ps.map((r) => ({ campo: String(r.CAMPO || "").trim(), ordem: r.ORDEM, dir: Number(r.TIPO_PARAM) === 1 ? "out" : "in", tipo: r.TIPO, tam: r.TAM }));
        } catch (e) { diag.pedido.erros.push(`params ${nome}: ${e.message}`); }
        diag.pedido.procedures[nome] = params;
      }
    } catch (e) { diag.pedido.erros.push("procedures: " + e.message); }
    // ── Plano B: triggers BEFORE INSERT (tipo 1) das 3 tabelas de pedido ───────
    // Só os NOMES (o CÓDIGO/fonte é BLOB e não leio aqui pra não travar). Serve só
    // pra saber SE existem gatilhos que auto-preenchem algo — plano B caso falte SP.
    diag.pedido.triggers = {};
    try {
      for (const t of ["PEDIDO", "ITENS_PEDIDO", "CORES_PEDIDO"]) {
        const trs = await query(db,
          "SELECT TRIM(RDB$TRIGGER_NAME) AS NOME, RDB$TRIGGER_TYPE AS TIPO, RDB$TRIGGER_SEQUENCE AS SEQ, " +
          "COALESCE(RDB$TRIGGER_INACTIVE,0) AS INATIVO " +
          "FROM RDB$TRIGGERS WHERE RDB$RELATION_NAME = ? AND RDB$TRIGGER_TYPE = 1 " +
          "AND COALESCE(RDB$SYSTEM_FLAG,0)=0 ORDER BY RDB$TRIGGER_SEQUENCE",
          [t]);
        diag.pedido.triggers[t] = trs.map((r) => ({
          nome: String(r.NOME || "").trim(), tipo: r.TIPO, seq: r.SEQ,
          inativo: Number(r.INATIVO) === 1,
        }));
      }
    } catch (e) { diag.pedido.erros.push("triggers: " + e.message); }
  } catch (e) { diag.pedido.erros.push("geral: " + e.message); }

  const ok = await enviarDiag(diag);
  if (ok) {
    salvarEstado({ ...lerEstado(), [DIAG_FLAG]: true });
    log(`diagnóstico: enviado (${diag.tabelas.length} tabelas, ${Object.keys(diag.amostras).length} amostras). Não roda de novo.`);
  } else {
    log("diagnóstico: não enviou — tenta na próxima rodada.");
  }
}

// Diagnóstico MINÚSCULO e à prova de trava (Fase 4): só confirma se as procedures
// oficiais do Syntech (APP_PEDIDO_INSERT_V2 etc.) existem e com quais parâmetros.
// NÃO varre as 420 tabelas (isso é o que travava) — só lê metadados de RDB$PROCEDURES
// e os NOMES dos triggers. Roda uma vez (flag própria) e manda num POST pequeno.
const DIAG_PROCS_FLAG = "diagProcsV1";
async function rodadaDiagProcs(db, estado) {
  if (estado[DIAG_PROCS_FLAG]) return;
  log("diag-procs: confirmando as procedures APP_* (leve, uma vez só)…");
  const out = { versao: PONTE_VERSAO, quando: new Date().toISOString(), procedures: {}, triggers: {}, erros: [] };
  try {
    const procs = await query(db,
      "SELECT TRIM(RDB$PROCEDURE_NAME) AS NOME FROM RDB$PROCEDURES " +
      "WHERE COALESCE(RDB$SYSTEM_FLAG,0)=0 AND RDB$PROCEDURE_NAME LIKE 'APP%' ORDER BY RDB$PROCEDURE_NAME");
    for (const pr of procs) {
      const nome = String(pr.NOME || "").trim(); if (!nome) continue;
      let params = [];
      try {
        const ps = await query(db,
          "SELECT TRIM(PP.RDB$PARAMETER_NAME) AS CAMPO, PP.RDB$PARAMETER_NUMBER AS ORDEM, " +
          "PP.RDB$PARAMETER_TYPE AS TIPO_PARAM, F.RDB$FIELD_TYPE AS TIPO, F.RDB$FIELD_LENGTH AS TAM " +
          "FROM RDB$PROCEDURE_PARAMETERS PP JOIN RDB$FIELDS F ON F.RDB$FIELD_NAME = PP.RDB$FIELD_SOURCE " +
          "WHERE PP.RDB$PROCEDURE_NAME = ? ORDER BY PP.RDB$PARAMETER_TYPE, PP.RDB$PARAMETER_NUMBER",
          [nome]);
        params = ps.map((r) => ({ campo: String(r.CAMPO || "").trim(), ordem: r.ORDEM, dir: Number(r.TIPO_PARAM) === 1 ? "out" : "in", tipo: r.TIPO, tam: r.TAM }));
      } catch (e) { out.erros.push(`params ${nome}: ${e.message}`); }
      out.procedures[nome] = params;
    }
  } catch (e) { out.erros.push("procedures: " + e.message); }
  try {
    for (const t of ["PEDIDO", "ITENS_PEDIDO", "CORES_PEDIDO"]) {
      const trs = await query(db,
        "SELECT TRIM(RDB$TRIGGER_NAME) AS NOME, RDB$TRIGGER_TYPE AS TIPO, RDB$TRIGGER_SEQUENCE AS SEQ, " +
        "COALESCE(RDB$TRIGGER_INACTIVE,0) AS INATIVO " +
        "FROM RDB$TRIGGERS WHERE RDB$RELATION_NAME = ? AND RDB$TRIGGER_TYPE = 1 " +
        "AND COALESCE(RDB$SYSTEM_FLAG,0)=0 ORDER BY RDB$TRIGGER_SEQUENCE",
        [t]);
      out.triggers[t] = trs.map((r) => ({ nome: String(r.NOME || "").trim(), tipo: r.TIPO, seq: r.SEQ, inativo: Number(r.INATIVO) === 1 }));
    }
  } catch (e) { out.erros.push("triggers: " + e.message); }
  let ok = false;
  try {
    const url = CONFIG.api.base.replace(/\/+$/, "") + "/api/integracao/diag-procs";
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token },
      body: JSON.stringify(out),
    });
    ok = r.ok;
  } catch (e) { log("! diag-procs: falhou ao enviar —", e.message); }
  if (ok) {
    salvarEstado({ ...lerEstado(), [DIAG_PROCS_FLAG]: true });
    log(`diag-procs: enviado (${Object.keys(out.procedures).length} procedures APP_*). Não roda de novo.`);
  } else {
    log("diag-procs: não enviou — tenta na próxima rodada.");
  }
}

// ── DIAG ESTOQUE (entrada de estoque pela ponte — estudo de viabilidade) ─────────────
// SÓ LEITURA de METADADOS (sem dados/custo): lista as PROCEDURES e as TABELAS ligadas a
// estoque/movimento/entrada (nomes + colunas + parâmetros), pra descobrir se dá pra dar
// entrada pelo caminho OFICIAL do Syntech. Roda uma vez (flag própria). POST pequeno.
const DIAG_ESTOQUE_FLAG = "diagEstoqueV1";
async function rodadaDiagEstoque(db, estado) {
  if (estado[DIAG_ESTOQUE_FLAG]) return;
  log("diag-estoque: mapeando procedures/tabelas de estoque (leve, uma vez só)…");
  const out = { versao: PONTE_VERSAO, quando: new Date().toISOString(), procedures: {}, tabelas: {}, erros: [] };
  // Procedures ligadas a estoque/movimento/entrada + as oficiais APP_*.
  try {
    const procs = await query(db,
      "SELECT TRIM(RDB$PROCEDURE_NAME) AS NOME FROM RDB$PROCEDURES WHERE COALESCE(RDB$SYSTEM_FLAG,0)=0 AND (" +
      "RDB$PROCEDURE_NAME LIKE '%ESTOQUE%' OR RDB$PROCEDURE_NAME LIKE '%ENTRADA%' OR RDB$PROCEDURE_NAME LIKE '%SALDO%' OR " +
      "RDB$PROCEDURE_NAME LIKE '%MOVIMENT%' OR RDB$PROCEDURE_NAME LIKE '%KARDEX%' OR RDB$PROCEDURE_NAME LIKE '%INVENT%' OR " +
      "RDB$PROCEDURE_NAME LIKE '%AJUSTE%' OR RDB$PROCEDURE_NAME LIKE '%APP%') ORDER BY RDB$PROCEDURE_NAME");
    for (const pr of procs) {
      const nome = String(pr.NOME || "").trim(); if (!nome) continue;
      let params = [];
      try {
        const ps = await query(db,
          "SELECT TRIM(PP.RDB$PARAMETER_NAME) AS CAMPO, PP.RDB$PARAMETER_NUMBER AS ORDEM, PP.RDB$PARAMETER_TYPE AS TIPO_PARAM, " +
          "F.RDB$FIELD_TYPE AS TIPO, F.RDB$FIELD_LENGTH AS TAM FROM RDB$PROCEDURE_PARAMETERS PP " +
          "JOIN RDB$FIELDS F ON F.RDB$FIELD_NAME = PP.RDB$FIELD_SOURCE WHERE PP.RDB$PROCEDURE_NAME = ? " +
          "ORDER BY PP.RDB$PARAMETER_TYPE, PP.RDB$PARAMETER_NUMBER", [nome]);
        params = ps.map((r) => ({ campo: String(r.CAMPO || "").trim(), ordem: r.ORDEM, dir: Number(r.TIPO_PARAM) === 1 ? "out" : "in", tipo: r.TIPO, tam: r.TAM }));
      } catch (e) { out.erros.push(`params ${nome}: ${e.message}`); }
      out.procedures[nome] = params;
    }
  } catch (e) { out.erros.push("procedures: " + e.message); }
  // Tabelas de estoque/movimento/entrada: só NOMES + COLUNAS (sem dados).
  try {
    const tbs = await query(db,
      "SELECT TRIM(RDB$RELATION_NAME) AS NOME FROM RDB$RELATIONS WHERE COALESCE(RDB$SYSTEM_FLAG,0)=0 AND RDB$VIEW_BLR IS NULL AND (" +
      "RDB$RELATION_NAME LIKE '%ESTOQUE%' OR RDB$RELATION_NAME LIKE '%MOVIMENT%' OR RDB$RELATION_NAME LIKE '%SALDO%' OR " +
      "RDB$RELATION_NAME LIKE '%KARDEX%' OR RDB$RELATION_NAME LIKE '%ENTRADA%' OR RDB$RELATION_NAME LIKE '%INVENT%' OR " +
      "RDB$RELATION_NAME LIKE '%AJUSTE%') ORDER BY RDB$RELATION_NAME");
    for (const t of tbs) {
      const nome = String(t.NOME || "").trim(); if (!nome) continue;
      try {
        const cs = await query(db,
          "SELECT TRIM(RF.RDB$FIELD_NAME) AS CAMPO FROM RDB$RELATION_FIELDS RF WHERE RF.RDB$RELATION_NAME = ? ORDER BY RF.RDB$FIELD_POSITION", [nome]);
        out.tabelas[nome] = cs.map((r) => String(r.CAMPO || "").trim()).filter(Boolean);
      } catch (e) { out.erros.push(`cols ${nome}: ${e.message}`); }
    }
  } catch (e) { out.erros.push("tabelas: " + e.message); }
  let ok = false;
  try {
    const url = CONFIG.api.base.replace(/\/+$/, "") + "/api/integracao/diag-estoque";
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token }, body: JSON.stringify(out) });
    ok = r.ok;
  } catch (e) { log("! diag-estoque: falhou ao enviar —", e.message); }
  if (ok) {
    salvarEstado({ ...lerEstado(), [DIAG_ESTOQUE_FLAG]: true });
    log(`diag-estoque: enviado (${Object.keys(out.procedures).length} procs, ${Object.keys(out.tabelas).length} tabelas). Não roda de novo.`);
  } else {
    log("diag-estoque: não enviou — tenta na próxima rodada.");
  }
}

// Descobre a RECEITA DO KIT no Syntech. O kit (ex.: produto QC1078-1 "KIT BALLS
// QUEEN + 55X35") é montado em "Industrialização Simplificada → Cadastro de Insumos
// de Produtos": tem INSUMOS (ex.: KT1078-C qtd 2, KT1078-P qtd 1). Então procuramos
// tabelas cujo nome fala de INSUMO/ESTRUTURA/FICHA/RECEITA/COMPONENTE/KIT, listamos as
// colunas e uma amostra pequena (só colunas NÃO-blob, pra não travar). Uma vez só.
const DIAG_KIT_FLAG = "diagKitV2";
async function rodadaDiagKit(db, estado) {
  if (estado[DIAG_KIT_FLAG]) return;
  log("diag-kit: procurando a receita do kit (tabelas de INSUMOS/estrutura)…");
  const out = { versao: PONTE_VERSAO, quando: new Date().toISOString(), tabelas: {}, amostras: {}, erros: [] };
  try {
    const rels = await query(db,
      "SELECT TRIM(RDB$RELATION_NAME) AS NOME FROM RDB$RELATIONS " +
      "WHERE COALESCE(RDB$SYSTEM_FLAG,0)=0 AND RDB$VIEW_BLR IS NULL AND " +
      "(RDB$RELATION_NAME LIKE '%INSUMO%' OR RDB$RELATION_NAME LIKE '%ESTRUT%' OR " +
      "RDB$RELATION_NAME LIKE '%FICHA%' OR RDB$RELATION_NAME LIKE '%RECEITA%' OR " +
      "RDB$RELATION_NAME LIKE '%COMPONENT%' OR RDB$RELATION_NAME LIKE '%COMPOS%' OR " +
      "RDB$RELATION_NAME LIKE '%MATPRIMA%' OR RDB$RELATION_NAME LIKE '%MAT_PRIMA%' OR " +
      "RDB$RELATION_NAME LIKE '%INDUSTR%' OR RDB$RELATION_NAME LIKE '%KIT%' OR " +
      "RDB$RELATION_NAME LIKE '%GRADE%') " +
      "ORDER BY RDB$RELATION_NAME");
    for (const rr of rels) {
      const nome = String(rr.NOME || "").trim(); if (!nome) continue;
      let cols = [];
      try {
        const cs = await query(db,
          "SELECT TRIM(RF.RDB$FIELD_NAME) AS CAMPO, F.RDB$FIELD_TYPE AS TIPO, F.RDB$FIELD_LENGTH AS TAM " +
          "FROM RDB$RELATION_FIELDS RF JOIN RDB$FIELDS F ON F.RDB$FIELD_NAME = RF.RDB$FIELD_SOURCE " +
          "WHERE RF.RDB$RELATION_NAME = ? ORDER BY RF.RDB$FIELD_POSITION", [nome]);
        cols = cs.map((r) => ({ campo: String(r.CAMPO || "").trim(), tipo: r.TIPO, tam: r.TAM }));
      } catch (e) { out.erros.push(`cols ${nome}: ${e.message}`); }
      out.tabelas[nome] = cols;
      const naoBlob = cols.filter((c) => Number(c.tipo) !== 261 && c.campo).map((c) => c.campo);
      if (naoBlob.length) {
        const lista = naoBlob.map((c) => '"' + c + '"').join(", ");
        try {
          const sel = "SELECT FIRST 6 " + lista + ' FROM "' + nome + '"';
          const rows = await query(db, sel);
          out.amostras[nome] = (rows || []).slice(0, 6);
        } catch (e) { out.erros.push(`amostra ${nome}: ${e.message}`); }
        // Amostra DIRIGIDA: linhas que citam "1078" (o kit QC1078-1 e seus insumos
        // KT1078-C/KT1078-P) em qualquer coluna de texto (CHAR=14, VARCHAR=37).
        const texto = cols.filter((c) => (Number(c.tipo) === 14 || Number(c.tipo) === 37) && c.campo).map((c) => c.campo);
        if (texto.length) {
          try {
            const where = texto.map((c) => '"' + c + "\" LIKE '%1078%'").join(" OR ");
            const sel2 = "SELECT FIRST 20 " + lista + ' FROM "' + nome + '" WHERE ' + where;
            const rows2 = await query(db, sel2);
            if (rows2 && rows2.length) out.amostras[nome + " (1078)"] = rows2.slice(0, 20);
          } catch (e) { out.erros.push(`amostra1078 ${nome}: ${e.message}`); }
        }
      }
    }
  } catch (e) { out.erros.push("relations: " + e.message); }
  let ok = false;
  try {
    const url = CONFIG.api.base.replace(/\/+$/, "") + "/api/integracao/diag-kit";
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token }, body: JSON.stringify(out) });
    ok = r.ok;
  } catch (e) { log("! diag-kit: falhou ao enviar —", e.message); }
  if (ok) { salvarEstado({ ...lerEstado(), [DIAG_KIT_FLAG]: true }); log(`diag-kit: enviado (${Object.keys(out.tabelas).length} tabela(s)). Não roda de novo.`); }
  else log("diag-kit: não enviou — tenta na próxima.");
}

// ── DIAGNÓSTICO: ORDEM DE PRODUÇÃO (OP) do Syntech ───────────────────────────
// A dona cria a OP no Syntech e quer que a esteira acenda aqui sozinha. Pra isso eu
// preciso saber EM QUAL tabela a OP cai, as colunas, e ver UMA OP real (a mais recente)
// pra mapear produto/cor/tamanho/quantidade. SÓ LEITURA. Procura tabelas/procedures/
// geradores com nome de produção (ORDEM/PRODUC/FABRIC/PCP/CONFEC/OP) e tira uma amostra
// das linhas MAIS NOVAS de cada tabela (pra pegar a OP que ela acabou de gerar). Roda
// repetidamente até achar pelo menos uma tabela de produção COM linhas (aí fixa a flag),
// porque a OP pode ainda não existir quando a ponte roda a primeira vez.
const DIAG_PROD_FLAG = "diagProducaoV3";  // V3: itens por QUANT/QTD + TAM/GRADE + COR
async function rodadaDiagProducao(db, estado) {
  if (estado[DIAG_PROD_FLAG]) return;
  log("diag-producao: procurando a Ordem de Produção no Syntech…");
  const out = { versao: PONTE_VERSAO, quando: new Date().toISOString(), procedures: {}, geradores: [], tabelas: {}, colunas: {}, amostras: {}, contagem: {}, erros: [] };
  const FILTRO = "(RDB$%NAME% LIKE '%ORDEM%' OR RDB$%NAME% LIKE '%PRODUC%' OR RDB$%NAME% LIKE '%FABRIC%' OR RDB$%NAME% LIKE '%PCP%' OR RDB$%NAME% LIKE '%CONFEC%' OR RDB$%NAME% LIKE '%ROTEIRO%' OR TRIM(RDB$%NAME%) = 'OP')";
  // procedures de produção (nome + parâmetros in/out)
  try {
    const procs = await query(db, "SELECT TRIM(RDB$PROCEDURE_NAME) AS NOME FROM RDB$PROCEDURES WHERE COALESCE(RDB$SYSTEM_FLAG,0)=0 AND " + FILTRO.replace(/%NAME%/g, "PROCEDURE_NAME") + " ORDER BY RDB$PROCEDURE_NAME");
    for (const pr of procs) {
      const nome = String(pr.NOME || "").trim(); if (!nome) continue;
      let params = [];
      try {
        const ps = await query(db,
          "SELECT TRIM(PP.RDB$PARAMETER_NAME) AS CAMPO, PP.RDB$PARAMETER_NUMBER AS ORDEM, PP.RDB$PARAMETER_TYPE AS TIPO_PARAM, " +
          "F.RDB$FIELD_TYPE AS TIPO, F.RDB$FIELD_LENGTH AS TAM FROM RDB$PROCEDURE_PARAMETERS PP " +
          "JOIN RDB$FIELDS F ON F.RDB$FIELD_NAME = PP.RDB$FIELD_SOURCE WHERE PP.RDB$PROCEDURE_NAME = ? " +
          "ORDER BY PP.RDB$PARAMETER_TYPE, PP.RDB$PARAMETER_NUMBER", [nome]);
        params = ps.map((r) => ({ campo: String(r.CAMPO || "").trim(), ordem: r.ORDEM, dir: Number(r.TIPO_PARAM) === 1 ? "out" : "in", tipo: r.TIPO, tam: r.TAM }));
      } catch (e) { out.erros.push(`params ${nome}: ${e.message}`); }
      out.procedures[nome] = params;
    }
  } catch (e) { out.erros.push("procedures: " + e.message); }
  // geradores (numeração da OP): valor atual SEM incrementar
  try {
    const gs = await query(db, "SELECT TRIM(RDB$GENERATOR_NAME) AS NOME FROM RDB$GENERATORS WHERE COALESCE(RDB$SYSTEM_FLAG,0)=0 AND (RDB$GENERATOR_NAME LIKE '%ORDEM%' OR RDB$GENERATOR_NAME LIKE '%PRODUC%' OR RDB$GENERATOR_NAME LIKE '%FABRIC%' OR RDB$GENERATOR_NAME LIKE '%_OP_%' OR RDB$GENERATOR_NAME LIKE '%PCP%') ORDER BY RDB$GENERATOR_NAME");
    for (const g of gs) {
      const nome = String(g.NOME || "").trim(); if (!nome || !/^[A-Za-z0-9_$]+$/.test(nome)) continue;
      let valor = null;
      try { const v = await query(db, `SELECT GEN_ID(${nome}, 0) AS V FROM RDB$DATABASE`); valor = v[0] ? v[0].V : null; } catch { /* ignora */ }
      out.geradores.push({ nome, valor });
    }
  } catch (e) { out.erros.push("geradores: " + e.message); }
  // tabelas de produção: colunas + amostra das linhas MAIS NOVAS + contagem
  let achouComLinhas = false;
  try {
    // Acha as tabelas de produção por NOME (ORDEM/PRODUC/…/ITENS/GRADE) OU pela ASSINATURA
    // das colunas (tem QUANT + TAM + COR) — assim pega a tabela dos ITENS da OP (cor/quantidade)
    // mesmo que o nome seja diferente.
    const tbs = await query(db,
      "SELECT TRIM(R.RDB$RELATION_NAME) AS NOME FROM RDB$RELATIONS R " +
      "WHERE COALESCE(R.RDB$SYSTEM_FLAG,0)=0 AND R.RDB$VIEW_BLR IS NULL AND (" +
        "R.RDB$RELATION_NAME LIKE '%ORDEM%' OR R.RDB$RELATION_NAME LIKE '%PRODUC%' OR R.RDB$RELATION_NAME LIKE '%FABRIC%' OR " +
        "R.RDB$RELATION_NAME LIKE '%PCP%' OR R.RDB$RELATION_NAME LIKE '%CONFEC%' OR R.RDB$RELATION_NAME LIKE '%ROTEIRO%' OR " +
        "R.RDB$RELATION_NAME LIKE '%ITENS%' OR R.RDB$RELATION_NAME LIKE '%GRADE%' OR TRIM(R.RDB$RELATION_NAME)='OP' OR " +
        "(EXISTS (SELECT 1 FROM RDB$RELATION_FIELDS FQ WHERE FQ.RDB$RELATION_NAME=R.RDB$RELATION_NAME AND (FQ.RDB$FIELD_NAME CONTAINING 'QUANT' OR FQ.RDB$FIELD_NAME CONTAINING 'QTD')) " +
        " AND EXISTS (SELECT 1 FROM RDB$RELATION_FIELDS FT WHERE FT.RDB$RELATION_NAME=R.RDB$RELATION_NAME AND (FT.RDB$FIELD_NAME CONTAINING 'TAM' OR FT.RDB$FIELD_NAME CONTAINING 'GRADE')) " +
        " AND EXISTS (SELECT 1 FROM RDB$RELATION_FIELDS FC WHERE FC.RDB$RELATION_NAME=R.RDB$RELATION_NAME AND FC.RDB$FIELD_NAME CONTAINING 'COR'))" +
      ") ORDER BY R.RDB$RELATION_NAME");
    const PRIOR = ["EMISSAO", "DT_EMISSAO", "DATA_EMISSAO", "DATA", "DT", "NUMERO", "NUM_OP", "NUMOP", "NRO", "NR", "ID", "CODIGO", "COD", "SEQ", "SEQUENCIA", "AUTOINC"];
    for (const t of tbs) {
      const nome = String(t.NOME || "").trim(); if (!nome) continue;
      let cols = [];
      try {
        const cs = await query(db,
          "SELECT TRIM(RF.RDB$FIELD_NAME) AS CAMPO, F.RDB$FIELD_TYPE AS TIPO, F.RDB$FIELD_LENGTH AS TAM, RF.RDB$NULL_FLAG AS NOTNULL " +
          "FROM RDB$RELATION_FIELDS RF JOIN RDB$FIELDS F ON F.RDB$FIELD_NAME = RF.RDB$FIELD_SOURCE WHERE RF.RDB$RELATION_NAME = ? ORDER BY RF.RDB$FIELD_POSITION", [nome]);
        cols = cs.map((r) => ({ campo: String(r.CAMPO || "").trim(), tipo: Number(r.TIPO), tam: r.TAM, obrigatorio: Number(r.NOTNULL) === 1 }));
      } catch (e) { out.erros.push(`cols ${nome}: ${e.message}`); }
      out.colunas[nome] = cols;
      out.tabelas[nome] = cols.map((c) => c.campo);
      try { const cc = await query(db, `SELECT COUNT(*) AS N FROM "${nome}"`); out.contagem[nome] = cc[0] ? Number(cc[0].N) : null; } catch { /* ignora */ }
      // colunas não-blob (261=BLOB, 9=ARRAY/QUAD) pra amostrar com segurança
      const naoBlob = cols.filter((c) => c.tipo !== 261 && c.tipo !== 9 && c.campo).map((c) => c.campo);
      if (!naoBlob.length) continue;
      const lista = naoBlob.map((c) => '"' + c + '"').join(", ");
      // ordena pelas linhas mais novas (pra pegar a OP recém-criada), se houver coluna boa
      const nomesUp = naoBlob.map((c) => c.toUpperCase());
      let ordCol = null;
      for (const p of PRIOR) { const i = nomesUp.indexOf(p); if (i >= 0) { ordCol = naoBlob[i]; break; } }
      let rows = null;
      if (ordCol) { try { rows = await query(db, `SELECT FIRST 5 ${lista} FROM "${nome}" ORDER BY "${ordCol}" DESC`); } catch { /* tenta sem ordem */ } }
      if (!rows) { try { rows = await query(db, `SELECT FIRST 5 ${lista} FROM "${nome}"`); } catch (e) { out.erros.push(`amostra ${nome}: ${e.message}`); } }
      if (rows && rows.length) { out.amostras[nome] = rows.map(limparLinha); achouComLinhas = true; }
    }
  } catch (e) { out.erros.push("tabelas: " + e.message); }
  let ok = false;
  try {
    const url = CONFIG.api.base.replace(/\/+$/, "") + "/api/integracao/diag-producao";
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token }, body: JSON.stringify(out) });
    ok = r.ok;
  } catch (e) { log("! diag-producao: falhou ao enviar —", e.message); }
  if (ok && achouComLinhas) {
    salvarEstado({ ...lerEstado(), [DIAG_PROD_FLAG]: true });
    log(`diag-producao: enviado (${Object.keys(out.tabelas).length} tabela(s), ${Object.keys(out.amostras).length} com amostra). Não roda de novo.`);
  } else if (ok) {
    log(`diag-producao: enviado (${Object.keys(out.tabelas).length} tabela(s)), mas sem linhas ainda — roda de novo na próxima (crie/gere a OP no Syntech).`);
  } else {
    log("diag-producao: não enviou — tenta na próxima rodada.");
  }
}

// ── FASE 4: envia pros Syntech os pedidos da loja B2B (via procedures APP_*) ──
// Busca no worker os pedidos liberados (GET /pedidos-para-erp), e pra cada um grava
// no Firebird usando as procedures OFICIAIS (APP_PEDIDO_INSERT_V2 devolve o NUMERO;
// depois APP_ITENS_PEDIDO_INSERT e APP_CORES_PEDIDO_INSERT). Tudo numa transação:
// dá erro no meio → rollback e marca 'erro' no worker (tenta de novo depois). Entra
// como ORÇAMENTO/PENDENTE no Syntech (as SPs gravam APROV='N').
async function rodadaGravarPedidos(db) {
  const base = CONFIG.api.base.replace(/\/+$/, "");
  let lista = [];
  try {
    const r = await fetch(base + "/api/integracao/pedidos-para-erp", { headers: { "X-Integracao-Token": CONFIG.api.token } });
    if (!r.ok) return;
    const j = await r.json();
    lista = Array.isArray(j.pedidos) ? j.pedidos : [];
  } catch (e) { log("! loja→ERP: não busquei pendentes —", e.message); return; }
  if (!lista.length) return;
  log(`loja→ERP: ${lista.length} pedido(s) da loja pra gravar no Syntech`);
  for (const p of lista) {
    try {
      const numero = await gravarUmPedido(db, p);
      await fetch(base + "/api/integracao/pedido-erp-gravado", {
        method: "POST", headers: { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token },
        body: JSON.stringify({ id: p.id, numero_erp: numero.numero, cod_cli: numero.codCli }),
      });
      log(`  ✓ pedido ${p.id} → Syntech NÚMERO ${numero.numero} (orçamento/pendente)`);
    } catch (e) {
      log(`  ! pedido ${p.id}: ${e.message}`);
      if (e.semEnvio) continue; // nada foi gravado: o pedido segue pendente para a próxima rodada
      try {
        await fetch(base + "/api/integracao/pedido-erp-erro", {
          method: "POST", headers: { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token },
          body: JSON.stringify({ id: p.id, erro: e.message }),
        });
      } catch { /* ignora */ }
    }
  }
}
// ── R3: cria o PEDIDO DE COMPRA no Syntech pros lotes de reposição ────────────
// DESLIGADO por padrão no servidor (FLAG_REPOSICAO_COMPRA). O endpoint só devolve lotes quando a
// Big liga o interruptor. Pra cada lote (sem "faltas"), grava TUDO OU NADA numa transação:
// PED_COMPRA (devolve NUMERO) → ITENS_PED_COMPRA → CORES_PED_COMPRA; depois avisa o worker com o
// número do pedido (ou o erro). Idempotência fica no worker (ele só manda lote 'aguardando_integracao'
// e, ao receber o número, muda pra 'aguardando_recebimento' — não repete).
async function avisarLoteIntegrado(base, body) {
  try {
    await fetch(base + "/api/integracao/reposicao-lote-integrado", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token },
      body: JSON.stringify(body),
    });
  } catch { /* tenta de novo na próxima rodada */ }
}
// O número do lote vai na observação do Pedido de Compra: é por ele que se acha o que já foi criado.
async function pcDoLote(db, loteId) {
  const rs = await query(db, "SELECT FIRST 1 NUMERO FROM PED_COMPRA WHERE OBSERVACAO CONTAINING ? ORDER BY NUMERO", [String(loteId)]);
  return rs && rs[0] ? Number(rs[0].NUMERO) || 0 : 0;
}
async function rodadaReposicaoCompra(db) {
  const base = CONFIG.api.base.replace(/\/+$/, "");
  let lotes = [];
  try {
    const r = await fetch(base + "/api/integracao/reposicao-lotes-pendentes", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token },
      body: "{}",
    });
    if (!r.ok) return;
    const j = await r.json().catch(() => ({}));
    if (j && j.desligado) return;              // interruptor OFF no servidor → nada a fazer
    lotes = Array.isArray(j.lotes) ? j.lotes : [];
  } catch (e) { log("! reposição→compra: não busquei lotes —", e.message); return; }
  if (!lotes.length) return;
  log(`reposição→compra: ${lotes.length} lote(s) de reposição pra gravar Pedido de Compra`);
  for (const lote of lotes) {
    // Já existe pedido de compra deste lote (a confirmação anterior se perdeu)? Só avisa, não cria outro.
    // Se a consulta falhar, não grava nem avisa nada: o lote volta na próxima rodada.
    let existente = 0;
    try { existente = await pcDoLote(db, lote.lote_id); }
    catch (e) { log(`  ! lote ${lote.lote_id}: não consegui conferir se o pedido de compra já existe — ${e.message}`); continue; }
    if (existente) {
      log(`  = lote ${lote.lote_id}: Pedido de Compra ${existente} já existe no Syntech (não criei outro)`);
      await avisarLoteIntegrado(base, { lote_id: lote.lote_id, pc_numero: String(existente) });
      continue;
    }
    // Lote com faltas (preço ou cor não resolvidos): NÃO grava — avisa o erro e segue.
    if (Array.isArray(lote.faltas) && lote.faltas.length) {
      log(`  ! lote ${lote.lote_id}: faltam dados — ${lote.faltas.join("; ")}`);
      await avisarLoteIntegrado(base, { lote_id: lote.lote_id, erro: "Faltam dados: " + lote.faltas.join("; ") });
      continue;
    }
    let tr = null;
    try {
      const h = lote.header || {};
      const itens = Array.isArray(lote.itens) ? lote.itens : [];
      const cores = Array.isArray(lote.cores) ? lote.cores : [];
      if (!itens.length) throw new Error("lote sem itens");
      const dataD = new Date(String(h.data || "") + "T00:00:00");
      const prevD = new Date(String(h.data_prev || h.data || "") + "T00:00:00");
      const valorTotal = itens.reduce((s, it) => s + (Number(it.preco) || 0) * (Number(it.quant) || 0), 0);

      tr = await transacao(db);
      // 1) Cabeçalho do Pedido de Compra. A chave primária NUMERO volta no RETURNING.
      const ins = await trQuery(tr,
        `INSERT INTO PED_COMPRA (COD_FORN, COD_PRAZO, VALOR, DATA, VALOR_DIF, CANC, TIPO, VLR_FALTA, COD_DIG, DATA_PREV, OBSERVACAO)
         VALUES (?, ?, ?, ?, 0, 'N', 3, 0, ?, ?, ?)
         RETURNING NUMERO`,
        [h.cod_forn, h.cod_prazo, valorTotal, dataD, h.cod_dig, prevD, h.obs || ""]);
      // node-firebird devolve o RETURNING como OBJETO ({NUMERO: n}), não como array de linhas —
      // aceita os dois formatos (e qualquer caixa da coluna) pra ler a chave primária de volta.
      const rowN = Array.isArray(ins) ? ins[0] : ins;
      const numero = rowN ? Number(rowN.NUMERO ?? rowN.numero ?? rowN.Numero) : 0;
      if (!numero) throw new Error("PED_COMPRA não devolveu NUMERO (retorno: " + JSON.stringify(ins) + ")");

      // 2) Itens (ID = NUMERO do pedido). QUANT_PEDIDO/PRECO_PED espelham QUANT_PED/PRECO.
      //    UNIDADE_PED = a unidade DO PRÓPRIO PRODUTO (PRODUTOS.UNIDADE, ex.: 'PC'/'UN') — o gatilho
      //    BI_ITENS_PED_COMPRA valida a unidade pelo produto, então não dá pra fixar 'UN'.
      for (const it of itens) {
        const pu = await trQuery(tr, "SELECT FIRST 1 UNIDADE FROM PRODUTOS WHERE CODIGO = ?", [it.cod_prod]);
        const puRow = Array.isArray(pu) ? pu[0] : pu;
        const unid = (puRow && String(puRow.UNIDADE ?? puRow.unidade ?? "").trim()) || "UN";
        await trQuery(tr,
          `INSERT INTO ITENS_PED_COMPRA (ID, COD_PROD, TIPO, PRECO, QUANT_PED, QUANT_ENTR, TAMANHO, UNIDADE_PED, QUANT_PEDIDO, PRECO_PED, PERC_IMPOSTO, VALOR_IMPOSTO, PERC_IMPOSTO2, VALOR_IMPOSTO2, SOMA_IMPOSTO2)
           VALUES (?, ?, 3, ?, ?, 0, ?, ?, ?, ?, 0, 0, 0, 0, 'S')`,
          [numero, it.cod_prod, Number(it.preco) || 0, Number(it.quant) || 0, it.tamanho, unid, Number(it.quant) || 0, Number(it.preco) || 0]);
      }
      // 3) Cores (NUMERO = NUMERO do pedido). A soma das cores = QUANT_PED do item.
      for (const co of cores) {
        await trQuery(tr,
          `INSERT INTO CORES_PED_COMPRA (NUMERO, COD_PROD, COD_COR, QUANT, TAMANHO, QUANT_ENTR)
           VALUES (?, ?, ?, ?, ?, 0)`,
          [numero, co.cod_prod, co.cod_cor, Number(co.quant) || 0, co.tamanho]);
      }
      await trCommit(tr); tr = null;
      log(`  ✓ lote ${lote.lote_id} → Pedido de Compra NÚMERO ${numero}`);
      await avisarLoteIntegrado(base, { lote_id: lote.lote_id, pc_numero: String(numero) });
    } catch (e) {
      if (tr) { try { await trRollback(tr); } catch { /* ignora */ } }
      log(`  ! lote ${lote.lote_id}: ${e.message}`);
      // Falha no meio (inclusive ao confirmar a gravação): confere antes de dizer que deu erro.
      try {
        const gravado = await pcDoLote(db, lote.lote_id);
        await avisarLoteIntegrado(base, gravado ? { lote_id: lote.lote_id, pc_numero: String(gravado) } : { lote_id: lote.lote_id, erro: "[v" + PONTE_VERSAO + "] " + e.message });
      } catch { /* sem como conferir: fica reservado e é conferido na próxima rodada */ }
    }
  }
}
// R3 — Entrada confirmada: pergunta ao worker quais lotes estão "Aguardando recebimento" e, pra cada
// um, LÊ no Syntech (só SELECT) se o Pedido de Compra já foi recebido (quantidade entregue >= pedida).
// Quando sim, avisa o worker pra marcar o lote como "Entrada confirmada". NÃO escreve nada no Syntech.
async function rodadaReposicaoRecebimento(db) {
  const base = CONFIG.api.base.replace(/\/+$/, "");
  let lotes = [];
  try {
    const r = await fetch(base + "/api/integracao/reposicao-recebimento-pendentes", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token },
      body: "{}",
    });
    if (!r.ok) return;
    const j = await r.json().catch(() => ({}));
    lotes = Array.isArray(j.lotes) ? j.lotes : [];
  } catch (e) { log("! reposição→recebimento: não busquei pendentes —", e.message); return; }
  if (!lotes.length) return;
  for (const lote of lotes) {
    const num = Math.trunc(Number(lote.pc_numero) || 0);
    if (!num) continue;
    try {
      const rs = await query(db, "SELECT COALESCE(SUM(QUANT_PED),0) AS PED, COALESCE(SUM(QUANT_ENTR),0) AS ENT FROM ITENS_PED_COMPRA WHERE ID = ?", [num]);
      const ped = rs && rs[0] ? Number(rs[0].PED) || 0 : 0;
      const ent = rs && rs[0] ? Number(rs[0].ENT) || 0 : 0;
      if (ped > 0 && ent >= ped) {
        await fetch(base + "/api/integracao/reposicao-lote-recebido", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token },
          body: JSON.stringify({ lote_id: lote.lote_id }),
        });
        log(`  ✓ lote ${lote.lote_id}: Pedido de Compra ${num} RECEBIDO (${ent}/${ped}) → entrada confirmada`);
      }
    } catch (e) { /* pula; tenta de novo na próxima rodada */ }
  }
}
// Lê o STATUS/CANC atual (no Syntech) dos pedidos da loja que estão 'enviado' e devolve pro
// worker. Só LEITURA no Firebird (SELECT). O worker usa isso pra soltar a reserva quando o
// pedido é FATURADO (estoque já baixou) ou CANCELADO, e pra mostrar o número do status no painel.
async function rodadaStatusPedidos(db) {
  const base = CONFIG.api.base.replace(/\/+$/, "");
  let lista = [];
  try {
    const r = await fetch(base + "/api/integracao/loja-pedidos-abertos", { headers: { "X-Integracao-Token": CONFIG.api.token } });
    if (!r.ok) return;
    const j = await r.json();
    lista = Array.isArray(j.pedidos) ? j.pedidos : [];
  } catch (e) { log("! status-loja: não busquei abertos —", e.message); return; }
  if (!lista.length) return;
  const itens = [];
  for (const p of lista) {
    const num = Math.trunc(Number(p.numero_erp) || 0);
    if (!num) continue;
    try {
      const rs = await query(db, "SELECT STATUS, CANC FROM PEDIDO WHERE NUMERO = ?", [num]);
      if (rs && rs[0]) {
        itens.push({
          id: p.id,
          numero_erp: num,
          status: rs[0].STATUS != null ? Number(rs[0].STATUS) : null,
          canc: rs[0].CANC != null ? String(rs[0].CANC).trim() : null,
        });
      }
    } catch (e) { /* pula esse pedido; tenta de novo na próxima rodada */ }
  }
  if (!itens.length) return;
  try {
    const r = await fetch(base + "/api/integracao/loja-pedidos-status", {
      method: "POST", headers: { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token },
      body: JSON.stringify({ itens }),
    });
    const j = await r.json().catch(() => ({}));
    log(`status-loja: ${itens.length} pedido(s) lido(s)${j && j.reservas_soltas ? `, ${j.reservas_soltas} reserva(s) solta(s)` : ""}`);
  } catch (e) { log("! status-loja: não enviei —", e.message); }
}
// Marca única do pedido, no fim da observação: é por ela que se acha o que já foi gravado no Syntech.
function marcaDoPedido(p) { return "#" + String(p.id || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 12); }
// OBS_PED do Syntech (500 caracteres): identifica a origem e leva a observação do pedido. Só tira o que o banco não guarda (emoji).
function observacaoDoPedido(p) {
  const base = p.reposicao ? "Reposicao de estoque (Big Tricot)" : "Pedido Loja B2B (site)";
  const obs = String(p.observacao || "").replace(/[^\x20-\xFF\n]/g, "").trim();
  const marca = " " + marcaDoPedido(p);
  return (obs ? base + " - " + obs : base).slice(0, 500 - marca.length) + marca;
}

// ── CONFERÊNCIA: lê no Syntech (SÓ LEITURA) o pedido já gravado e compara com o do catálogo. Nunca reenvia. ──
// compara textos sem depender de acento/codificação do banco
const soLetras = (t) => String(t || "").normalize("NFD").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
function compararPedido(p, erp) {
  const d = [];
  const difere = (campo, catalogo, syntech) => d.push({ campo, catalogo: String(catalogo ?? ""), syntech: String(syntech ?? "") });
  const prazo = String(p.cod_prazo || "").trim();
  if (prazo && String(erp.cod_prazo || "") !== prazo) difere("Condição de pagamento", p.forma_desc || prazo, erp.prazo_desc || erp.cod_prazo || "(vazio)");
  if (p.data_entrega && erp.data_entrega !== String(p.data_entrega).slice(0, 10)) difere("Data de entrega", p.data_entrega, erp.data_entrega || "(vazio)");
  const obs = String(p.observacao || "").replace(/[^\x20-\xFF\n]/g, "").trim();
  if (obs && !soLetras(erp.obs).includes(soLetras(obs.slice(0, 450)))) difere("Observação", obs, erp.obs || "(vazio)");
  if (p.pecas != null && Number(erp.pecas) !== Number(p.pecas)) difere("Quantidade de peças", p.pecas, erp.pecas);
  if (p.valor != null && Math.abs(Number(erp.valor) - Number(p.valor)) > 0.05) difere("Valor total", Number(p.valor).toFixed(2), Number(erp.valor || 0).toFixed(2));
  if (p.cod_cli && String(erp.cod_cli || "") !== String(p.cod_cli)) difere("Código do cliente", p.cod_cli, erp.cod_cli);
  if (p.cod_guia && String(erp.guia || "") !== String(p.cod_guia)) difere("Representante (código)", p.cod_guia, erp.guia || "(vazio)");
  return d;
}
async function rodadaConferirPedidos(db) {
  const base = CONFIG.api.base.replace(/\/+$/, "");
  const cab = { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token };
  const r = await fetch(base + "/api/integracao/pedidos-conferir", { headers: cab });
  if (!r.ok) return;
  const lista = (await r.json()).pedidos || [];
  for (const p of lista) {
    const num = Math.trunc(Number(p.numero_erp) || 0);
    if (!num) continue;
    try {
      const ped = (await query(db, "SELECT VALOR, DATA_ENTR, COD_CLI, CAST(SUBSTRING(OBS_PED FROM 1 FOR 500) AS VARCHAR(500)) AS OBS_PED, COD_PRAZO, GUIA FROM PEDIDO WHERE NUMERO = ?", [num]))[0];
      if (!ped) continue;
      const it = (await query(db, "SELECT SUM(QUANT_PED) AS PECAS FROM ITENS_PEDIDO WHERE NUMERO = ?", [num]))[0] || {};
      const pz = ped.COD_PRAZO != null ? (await query(db, "SELECT DESCRICAO FROM PRAZO WHERE CODIGO = ?", [ped.COD_PRAZO]))[0] : null;
      const obs = ped.OBS_PED;
      const dt = ped.DATA_ENTR ? new Date(ped.DATA_ENTR) : null;
      const dois = (n) => String(n).padStart(2, "0");
      const erp = {
        valor: Number(ped.VALOR) || 0, cod_cli: ped.COD_CLI, guia: ped.GUIA, obs: String(obs || "").trim(),
        cod_prazo: ped.COD_PRAZO, prazo_desc: pz ? String(pz.DESCRICAO || "").trim() : "",
        data_entrega: dt && !isNaN(+dt) ? dt.getFullYear() + "-" + dois(dt.getMonth() + 1) + "-" + dois(dt.getDate()) : "",
        pecas: Number(it.PECAS) || 0,
      };
      const divergencias = compararPedido(p, erp);
      await fetch(base + "/api/integracao/pedido-erp-conferido", { method: "POST", headers: cab, body: JSON.stringify({ id: p.id, numero_erp: num, no_erp: erp, divergencias }) });
      log(`conferência: pedido ${num} ${divergencias.length ? "DIVERGENTE (" + divergencias.map((x) => x.campo).join(", ") + ")" : "confere"}`);
    } catch (e) { log(`! conferência do pedido ${num}: ${e.message}`); }
  }
}

async function gravarUmPedido(db, p) {
  // 1) COD_CLI + COD_PRAZO do cliente: usa o cache; senão procura pelo CNPJ (SP oficial).
  let codCli = p.cod_cli ? String(p.cod_cli).trim() : "";
  let codPrazo = "";
  try {
    const rs = await query(db, "SELECT CODIGO, COD_PRAZO FROM APP_CLIENTES_SEARCH(?)", [formatarDoc(p.cnpj)]);
    if (rs && rs[0]) {
      if (!codCli && rs[0].CODIGO != null) codCli = String(rs[0].CODIGO);
      if (rs[0].COD_PRAZO != null) codPrazo = String(rs[0].COD_PRAZO);
    }
  } catch (e) { /* se falhar e não tiver cache, cai no erro abaixo */ }
  if (!codCli) throw new Error("cliente não encontrado no Syntech (CNPJ " + p.cnpj + ")");
  // Já foi gravado antes e a confirmação se perdeu? Devolve o mesmo número, sem criar outro.
  let ja;
  try { ja = await query(db, "SELECT FIRST 1 NUMERO FROM PEDIDO WHERE COD_CLI = ? AND OBS_PED CONTAINING ? AND COALESCE(CANC, 'N') <> 'S' ORDER BY NUMERO", [codCli, marcaDoPedido(p)]); }
  catch (e) { throw Object.assign(new Error("não consegui conferir se o pedido já existe: " + e.message), { semEnvio: true }); }
  if (ja && ja[0] && ja[0].NUMERO) return { numero: ja[0].NUMERO, codCli };

  // CONDIÇÃO DE PAGAMENTO: vai a que foi ESCOLHIDA no catálogo. A do cadastro do cliente só vale quando
  // o pedido não traz escolha nenhuma. Escolha sem código válido no Syntech = o pedido NÃO é enviado.
  if (!p.reposicao) {
    const escolhido = String(p.cod_prazo || "").trim();
    const descricao = String(p.forma_desc || "").trim();
    if (escolhido) {
      const pz = await query(db, "SELECT CODIGO FROM PRAZO WHERE CODIGO = ?", [escolhido]);
      if (!pz || !pz.length) throw new Error("A condição de pagamento escolhida (" + (descricao || escolhido) + ") não existe no Syntech. O pedido não foi enviado.");
      codPrazo = escolhido;
    } else if (descricao) {
      throw new Error('A condição de pagamento "' + descricao + '" não tem código no Syntech. O pedido não foi enviado.');
    }
  }

  // 2) agrupa itens por (produto, tamanho): QUANT_PED = soma das cores; resolve
  //    o COD_PROD EXATO (como está em PRODUTOS, com o TAB se houver) e o AUTOINC_TAM.
  const itens = Array.isArray(p.itens) ? p.itens : [];
  if (!itens.length) throw new Error("pedido sem itens");
  const grupos = new Map();
  for (const it of itens) {
    const ref = String(it.ref || "").trim();
    const tam = String(it.erp_tamanho || "").trim();
    const qtd = Math.trunc(Number(it.qtd) || 0);
    const preco = Number(it.valor_unit) || 0;
    const codCor = it.cod_cor;
    if (!ref || qtd <= 0) continue;
    const key = ref + "|" + tam;
    let g = grupos.get(key);
    if (!g) {
      let codExato = ref;
      try { const pr = await query(db, "SELECT CODIGO FROM PRODUTOS WHERE TRIM(CODIGO)=?", [ref]); if (pr && pr[0] && pr[0].CODIGO != null) codExato = String(pr[0].CODIGO); } catch { /* usa ref */ }
      let autoincTam = 0;
      try { const ta = await query(db, "SELECT AUTOINC FROM TAMANHO_PROD WHERE TRIM(COD_PROD)=? AND TRIM(TAMANHO)=?", [ref, tam]); if (ta && ta[0] && ta[0].AUTOINC != null) autoincTam = Number(ta[0].AUTOINC); } catch { /* 0 */ }
      g = { codExato, tam, preco, autoincTam, quant: 0, cores: [] };
      grupos.set(key, g);
    }
    g.quant += qtd;
    if (codCor != null && String(codCor) !== "") g.cores.push({ codCor: String(codCor), qtd });
  }
  if (!grupos.size) throw new Error("nenhum item válido");
  const valorTotal = [...grupos.values()].reduce((s, g) => s + g.quant * g.preco, 0);
  const hoje = dataUSA(new Date());
  // Data de entrega escolhida no catálogo (AAAA-MM-DD); sem escolha, segue a data de hoje como sempre.
  const ent = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(p.data_entrega || ""));
  const dataEntrega = ent ? ent[2] + "/" + ent[3] + "/" + ent[1] : hoje;
  const obsPed = observacaoDoPedido(p);
  // FRETE é um CÓDIGO numérico (não aceita vazio): regra Big Tricot — pedido >= R$ 3.000
  // entra CIF (0 = Emitente/Big Tricot paga); abaixo disso FOB (1 = Destinatário/cliente paga).
  const frete = valorTotal >= 3000 ? "0" : "1";

  // 3) grava TUDO numa transação (cabeçalho → itens → cores).
  const tr = await transacao(db);
  let numero;
  try {
    // APP_PEDIDO_INSERT_V2 (19 params) é SELECTABLE e devolve o NUMERO. OPCAO_PRECO='A'
    // (atacado), IMEI nulo obrigatório, NOME_APP='Loja B2B'. DESCONTO/VALOR_FRETE = 0.
    // FRETE (9º) vai com código válido (0/1) — vazio dava "Conversion error from string ''".
    const cab = await trQuery(tr,
      "SELECT NUMERO FROM app_pedido_insert_v2(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      // Campos OPCIONAIS vão como NULL (e não ""): no Firebird, "" num campo que a
      // procedure converte em número/data dá "Conversion error from string ''"; NULL não.
      [
        hoje,                          // 1  DATA (MM/DD/YYYY)
        String(valorTotal.toFixed(2)), // 2  VALOR
        dataEntrega,                   // 3  DATA_ENTR
        String(codCli),                // 4  COD_CLI
        obsPed,                        // 5  OBS_PED (origem + observação digitada no catálogo)
        (p.reposicao ? "9" : (codPrazo || null)), // 6 COD_PRAZO (reposição: 9 = "não gera título", definido pelo Sergio)
        "A",                           // 7  OPCAO_PRECO (atacado)
        (p.cod_guia != null && String(p.cod_guia).trim() !== "") ? String(p.cod_guia).trim() : null, // 8 GUIA = representante (p/ comissão no Syntech)
        frete,                         // 9  FRETE (0 CIF / 1 FOB)
        null,                          // 10 COD_DIG
        null,                          // 11 COD_VEND
        null,                          // 12 COD_TRANSP
        (p.reposicao ? "5" : null),    // 13 FORMA_PAGTO (reposição: 5 = transferência, definido pelo Sergio)
        hoje,                          // 14 DATA_ALT_REG (data)
        null,                          // 15 IMEI (nulo obrigatório)
        null,                          // 16 CLASSIF_PED
        "0",                           // 17 DESCONTO
        "0",                           // 18 VALOR_FRETE
        (p.reposicao ? "Reposicao" : "Loja B2B"), // 19 NOME_APP
      ]);
    numero = cab && cab[0] ? (cab[0].NUMERO != null ? cab[0].NUMERO : cab[0].VNUMERO) : null;
    if (!numero) throw new Error("APP_PEDIDO_INSERT_V2 não devolveu o NÚMERO");
    for (const g of grupos.values()) {
      await trQuery(tr, "execute procedure app_itens_pedido_insert(?,?,?,?,?,?,?)",
        [String(numero), g.codExato, g.tam, String(g.autoincTam), String(g.quant), String(g.preco.toFixed(2)), ""]);
      for (const co of g.cores) {
        await trQuery(tr, "execute procedure app_cores_pedido_insert(?,?,?,?,?,?)",
          [String(numero), g.codExato, String(co.codCor), g.tam, String(g.autoincTam), String(co.qtd)]);
      }
    }
    await trCommit(tr);
  } catch (e) {
    await trRollback(tr);
    throw e;
  }
  return { numero, codCli };
}

// ── Fase S: espelha a tabela PRAZO (formas de pagamento) do Syntech ───────────
let prazoColunasLogadas = false;
async function rodadaPrazos(db) {
  const base = CONFIG.api.base.replace(/\/+$/, "");
  let prazos = [];
  try {
    // SOMENTE LEITURA. Lê a tabela inteira para achar a coluna do juros (o nome exato não
    // está na documentação do Syntech: procura a coluna cujo nome contém "JURO").
    const rs = await query(db, "SELECT * FROM PRAZO ORDER BY CODIGO");
    const colJuros = rs && rs[0] ? Object.keys(rs[0]).find((k) => /JURO/i.test(k)) : null;
    if (rs && rs[0] && !prazoColunasLogadas) {
      prazoColunasLogadas = true;
      log(`prazos: colunas da tabela PRAZO = ${Object.keys(rs[0]).join(", ")}${colJuros ? ` (juros em ${colJuros})` : " (NÃO achei coluna de juros)"}`);
    }
    const num = (v) => { if (v == null || String(v).trim() === "") return null; const n = Number(String(v).replace(",", ".")); return Number.isFinite(n) ? n : null; };
    prazos = (rs || []).map((r) => ({
      codigo: String(r.CODIGO ?? "").trim(),
      descricao: String(r.DESCRICAO ?? "").trim(),
      juros: colJuros ? num(r[colJuros]) : null,
    })).filter((p) => p.codigo);
  } catch (e) { log("! prazos: não li a tabela PRAZO —", e.message); return; }
  if (!prazos.length) return;
  try {
    await fetch(base + "/api/integracao/prazos", {
      method: "POST", headers: { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token },
      body: JSON.stringify({ prazos }),
    });
    log(`prazos: ${prazos.length} forma(s) de pagamento sincronizada(s)`);
  } catch (e) { log("! prazos: não enviei —", e.message); }
}

// ── Fase S: cria no Syntech os clientes APROVADOS e liberados pelo gestor ──────
async function rodadaGravarClientes(db) {
  const base = CONFIG.api.base.replace(/\/+$/, "");
  let lista = [];
  try {
    const r = await fetch(base + "/api/integracao/clientes-para-erp", { headers: { "X-Integracao-Token": CONFIG.api.token } });
    if (!r.ok) return;
    const j = await r.json();
    lista = Array.isArray(j.clientes) ? j.clientes : [];
  } catch (e) { log("! clientes→ERP: não busquei pendentes —", e.message); return; }
  if (!lista.length) return;
  log(`clientes→ERP: ${lista.length} cadastro(s) da loja pra criar no Syntech`);
  for (const cli of lista) {
    try {
      const codigo = await comLimite(criarUmCliente(db, cli), LIMITE_CLIENTE);
      await fetch(base + "/api/integracao/cliente-erp-gravado", {
        method: "POST", headers: { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token },
        body: JSON.stringify({ id: cli.id, codigo_erp: codigo }),
      });
      log(`  ✓ cliente ${cli.nome} → Syntech CÓDIGO ${codigo}`);
    } catch (e) {
      log(`  ! cliente ${cli.id} (${cli.nome}): ${e.message}`);
      try {
        await fetch(base + "/api/integracao/cliente-erp-erro", {
          method: "POST", headers: { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token },
          body: JSON.stringify({ id: cli.id, erro: e.message }),
        });
      } catch { /* ignora */ }
      // Sem resposta: a conexão com o Syntech ficou presa. Encerra; a próxima rodada começa limpa.
      if (e.travou) {
        log("! encerrando a rodada por causa do cadastro sem resposta.");
        if (UMA_VEZ) setTimeout(() => process.exit(1), 1200);
        return;
      }
    }
  }
}

async function criarUmCliente(db, cli) {
  const doc = formatarDoc(cli.cnpj);
  // 1) se já existe no Syntech (mesmo CNPJ), reaproveita o CÓDIGO (não duplica cliente).
  try {
    const rs = await query(db, "SELECT CODIGO FROM APP_CLIENTES_SEARCH(?)", [doc]);
    if (rs && rs[0] && rs[0].CODIGO != null && String(rs[0].CODIGO).trim() !== "") return String(rs[0].CODIGO).trim();
  } catch (e) { /* se falhar a busca, tenta inserir */ }
  // 2) monta os 21 parâmetros do APP_CLIENTES_INSERT_V2 (ordem EXATA do manual).
  // SEM ACENTO: a leitura do Syntech é corrigida pra latin1, mas a ESCRITA não. A FTL (ç õ í ó) travou o
  // app_clientes_insert_v2 (sem resposta); sem acento criou na hora. Por isso tira o acento dos textos.
  const sa = (v) => String(v == null ? "" : v).normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
  const nome = sa(cli.nome).slice(0, 60) || "CLIENTE";
  const fantasia = sa(cli.fantasia || cli.nome).slice(0, 60) || nome;
  const numeroInt = (() => { const n = parseInt(String(cli.numero || "").replace(/\D/g, ""), 10); return isNaN(n) ? "0" : String(n); })();
  const simples = (() => { const s = String(cli.simples_nacional || "").trim().toUpperCase(); return (s === "S" || s === "M") ? s : ""; })();
  const cep = (() => { const d = String(cli.cep || "").replace(/\D/g, ""); return d.length === 8 ? d.slice(0, 5) + "-" + d.slice(5) : ""; })();
  const celular = String(cli.whatsapp || "").trim();           // CELULAR = WhatsApp do cadastro
  const telefone = String(cli.telefone || "").trim();
  const funcCadastro = String(CONFIG.funcCadastro != null ? CONFIG.funcCadastro : 10); // funcionário "do site"
  const codPrazo = String(cli.loja_cod_prazo || "").trim() || "1"; // 1 = à vista (padrão)
  const params = [
    nome,                                                 // 1  NOME
    fantasia,                                             // 2  FANTASIA
    doc,                                                  // 3  CNPJ_CPF (pontuado)
    sa(cli.inscricao_estadual),                          // 4  INSC_RG
    sa(cli.endereco),                                    // 5  ENDERECO
    numeroInt,                                            // 6  NUMERO (inteiro; 0 se vazio)
    sa(cli.complemento),                                 // 7  COMPL
    sa(cli.bairro),                                      // 8  BAIRRO
    cep,                                                  // 9  CEP (xxxxx-xxx)
    sa(cli.cidade),                                      // 10 CIDADE
    String(cli.uf || "").trim().toUpperCase().slice(0, 2),// 11 UF
    sa(cli.email),                                       // 12 EMAIL
    null,                                                 // 13 DATA_NASC (null: loja não coleta; '' daria erro de conversão)
    telefone,                                             // 14 TELEFONE
    celular,                                              // 15 CELULAR
    simples,                                              // 16 SIMPLES_NACIONAL (S/M/'')
    funcCadastro,                                         // 17 FUNC_CADASTRO
    "S",                                                  // 18 MALA_DIRETA
    codPrazo,                                             // 19 COD_PRAZO
    "",                                                   // 20 GUIA
    null,                                                 // 21 IMEI (nulo obrigatório)
  ];
  const rs = await query(db, "SELECT CODIGO FROM app_clientes_insert_v2(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", params);
  const codigo = rs && rs[0] && rs[0].CODIGO != null ? String(rs[0].CODIGO).trim() : "";
  if (!codigo) throw new Error("APP_CLIENTES_INSERT_V2 não devolveu CODIGO");
  return codigo;
}

// ── uma rodada: busca aprovados que mudaram desde a última data e envia ───────
// ── Representantes (GUIAS) → sistema ─────────────────────────────────────────────
// Lê a tabela GUIAS do Syntech (o "Cadastro de Representantes") e manda a lista pro
// sistema, que liga tudo pelo CÓDIGO (nunca mais por nome). Tabela pequena: manda
// inteira toda rodada (o servidor é idempotente). Nunca apaga nada no ERP — só lê.
async function rodadaRepresentantes(db) {
  let linhas;
  try {
    linhas = await query(db,
      `SELECT CODIGO, NOME, FANTASIA, CPF, UF, CIDADE, TELEFONE, EMAIL, COMISSAO, BLOQUEADO
         FROM GUIAS ORDER BY CODIGO`);
  } catch (e) { log("! representantes: não li GUIAS —", e.message); return; }
  const representantes = linhas.map((g) => ({
    codigo: String(g.CODIGO == null ? "" : g.CODIGO).trim(),
    fantasia: String(g.FANTASIA || "").trim(),
    nome: String(g.NOME || "").trim(),
    cpf: String(g.CPF || "").trim(),
    uf: String(g.UF || "").trim(),
    cidade: String(g.CIDADE || "").trim(),
    telefone: String(g.TELEFONE || "").trim(),
    email: String(g.EMAIL || "").trim(),
    comissao: g.COMISSAO == null ? null : Number(g.COMISSAO),
    bloqueado: g.BLOQUEADO == null ? "" : String(g.BLOQUEADO).trim(),
  })).filter((g) => g.codigo && (g.fantasia || g.nome));
  if (!representantes.length) { log("representantes: GUIAS vazia — nada a enviar"); return; }
  const url = CONFIG.api.base.replace(/\/+$/, "") + "/api/integracao/representantes";
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token },
      body: JSON.stringify({ representantes }),
    });
    const txt = await r.text(); let js = {}; try { js = JSON.parse(txt); } catch { /* não-JSON */ }
    if (r.ok) log(`representantes: ${representantes.length} enviado(s) ✓ (com código no sistema: ${js.com_codigo != null ? js.com_codigo : "?"})`);
    else log(`representantes: FALHOU (${r.status}) ${txt.slice(0, 160)}`);
  } catch (e) { log("! representantes: erro ao enviar —", e.message); }
}

// ── Carteira por código (CLIENTES.GUIA) → sistema ───────────────────────────────
// Manda, pra cada cliente, o código do representante dele no Syntech (CLIENTES.GUIA).
// O sistema grava em clientes.rep_codigo e passa a contar a carteira por código —
// independente da grafia do nome. Só lê; nunca escreve no ERP.
async function rodadaCarteira(db) {
  let linhas;
  try {
    linhas = await query(db,
      "SELECT CODIGO, CNPJ_CPF, GUIA FROM CLIENTES WHERE GUIA IS NOT NULL AND TRIM(GUIA) <> '' AND TRIM(GUIA) <> '0'");
  } catch (e) { log("! carteira: não li CLIENTES.GUIA —", e.message); return; }
  const mapa = linhas
    .map((r) => ({
      cod: String(r.CODIGO == null ? "" : r.CODIGO).trim(),
      cnpj: String(r.CNPJ_CPF == null ? "" : r.CNPJ_CPF).replace(/\D/g, ""),
      guia: String(r.GUIA == null ? "" : r.GUIA).trim(),
    }))
    .filter((m) => m.guia && m.guia !== "0" && (m.cod || m.cnpj));
  if (!mapa.length) { log("carteira: nenhum cliente com representante no Syntech"); return; }
  const url = CONFIG.api.base.replace(/\/+$/, "") + "/api/integracao/carteira-codigos";
  let aplicados = 0, enviados = 0;
  for (let i = 0; i < mapa.length; i += 500) {
    const lote = mapa.slice(i, i + 500);
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token },
        body: JSON.stringify({ mapa: lote }),
      });
      const txt = await r.text(); let js = {}; try { js = JSON.parse(txt); } catch { /* não-JSON */ }
      if (r.ok) { enviados += lote.length; aplicados += Number(js.atualizados) || 0; }
      else { log(`carteira: lote FALHOU (${r.status}) ${txt.slice(0, 160)}`); return; }
    } catch (e) { log("! carteira: erro ao enviar lote —", e.message); return; }
  }
  log(`carteira: ${enviados} cliente(s) enviado(s) ✓ (${aplicados} atualizado(s) no sistema)`);
}

// ── Clientes do Syntech → sistema (cria/atualiza, no máx. 1x a cada 12h) ─────────
// Lê a tabela CLIENTES e manda nome + telefone/celular + cidade/UF + código + guia.
// O sistema cria os que faltam (origem=syntech) e preenche SÓ o telefone vazio dos
// existentes (nunca sobrescreve o que foi digitado à mão). Throttle de 12h via estado.
const textoErp = (v) => String(v == null ? "" : v).trim();
const enderecoErp = (r, suf) => ({
  endereco: textoErp(r["ENDERECO" + suf]), numero: textoErp(r["NUMERO" + suf]), complemento: textoErp(r["COMPLEMENTO" + suf]),
  bairro: textoErp(r["BAIRRO" + suf]), cep: textoErp(r["CEP" + suf]), cidade: textoErp(r["CIDADE" + suf]), uf: textoErp(r["UF" + suf]),
});
// Pedidos que já estão no sistema sem o código do cliente: lê o COD_CLI no Syntech (SÓ LEITURA) e devolve pra preencher o vínculo.
async function rodadaVinculoClientes(db) {
  try {
    const base = CONFIG.api.base.replace(/\/+$/, "") + "/api/integracao";
    const h = { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token };
    const r = await fetch(base + "/pedidos-sem-cliente-codigo", { headers: h });
    if (!r.ok) return;
    const { numeros } = await r.json();
    if (!Array.isArray(numeros) || !numeros.length) return;
    const itens = [];
    for (const n of numeros) {
      const num = Number(n); if (!Number.isFinite(num)) continue;
      const p = (await query(db, "SELECT P.COD_CLI, C.CNPJ_CPF FROM PEDIDO P LEFT JOIN CLIENTES C ON C.CODIGO = P.COD_CLI WHERE P.NUMERO = ?", [num]))[0];
      if (p && p.COD_CLI != null) itens.push({ numero: String(n), cod_cli: String(p.COD_CLI).trim(), cnpj: String(p.CNPJ_CPF || "").replace(/\D/g, "") });
    }
    if (!itens.length) return;
    const w = await fetch(base + "/pedidos-cliente-codigo", { method: "POST", headers: h, body: JSON.stringify({ itens }) });
    if (w.ok) { const js = await w.json().catch(() => ({})); log(`vínculo cliente: ${itens.length} pedido(s) lido(s) no Syntech, ${js.atualizados || 0} atualizado(s) ✓`); }
  } catch (e) { log("! vínculo-cliente:", e.message); }
}
async function rodadaClientesSync(db) {
  const est = lerEstado();
  const ultimo = est.syncCadastroCompleto ? Date.parse(est.syncCadastroCompleto) : 0; // chave nova: a 1ª rodada já traz o cadastro completo
  if (ultimo && (Date.now() - ultimo) < 12 * 3600 * 1000) return; // já sincronizou faz < 12h
  let linhas;
  try {
    linhas = await query(db, `SELECT CODIGO, CNPJ_CPF, NOME, FANTASIA, TELEFONE, CELULAR, CIDADE, UF, GUIA,
      INSC_RG, CONTATO, EMAIL, CEP, ENDERECO, NUMERO, COMPL, BAIRRO,
      ENDERECO_ENTR, NUMERO_ENTR, COMPLEMENTO_ENTR, BAIRRO_ENTR, CEP_ENTR, CIDADE_ENTR, UF_ENTR,
      ENDERECO_COB, NUMERO_COB, COMPLEMENTO_COB, BAIRRO_COB, CEP_COB, CIDADE_COB, UF_COB FROM CLIENTES`);
  } catch (e) {
    log("! clientes-sync: sem as colunas do cadastro completo —", e.message);
    try { linhas = await query(db, "SELECT CODIGO, CNPJ_CPF, NOME, FANTASIA, TELEFONE, CELULAR, CIDADE, UF, GUIA FROM CLIENTES"); }
    catch (e2) { log("! clientes-sync: não li CLIENTES —", e2.message); return; }
  }
  const clientes = linhas
    .map((r) => ({
      // sem as colunas do cadastro, manda só o resumo (o servidor não apaga nada)
      codigo: String(r.CODIGO == null ? "" : r.CODIGO).trim(),
      cnpj: String(r.CNPJ_CPF == null ? "" : r.CNPJ_CPF).replace(/\D/g, ""),
      nome: String(r.NOME == null ? "" : r.NOME).trim(),
      fantasia: String(r.FANTASIA == null ? "" : r.FANTASIA).trim(),
      fone: String(r.TELEFONE == null ? "" : r.TELEFONE).replace(/\D/g, ""),
      celular: String(r.CELULAR == null ? "" : r.CELULAR).replace(/\D/g, ""),
      cidade: String(r.CIDADE == null ? "" : r.CIDADE).trim(),
      uf: String(r.UF == null ? "" : r.UF).trim(),
      guia: String(r.GUIA == null ? "" : r.GUIA).trim(),
      inscricao_estadual: textoErp(r.INSC_RG), contato: textoErp(r.CONTATO), email: textoErp(r.EMAIL),
      ...("ENDERECO" in r ? { cep: textoErp(r.CEP), endereco: textoErp(r.ENDERECO), numero: textoErp(r.NUMERO), complemento: textoErp(r.COMPL), bairro: textoErp(r.BAIRRO),
        entrega: enderecoErp(r, "_ENTR"), cobranca: enderecoErp(r, "_COB") } : {}),
    }))
    .filter((m) => m.nome && (m.cnpj || m.codigo));
  if (!clientes.length) { log("clientes-sync: nenhum cliente lido"); return; }
  const url = CONFIG.api.base.replace(/\/+$/, "") + "/api/integracao/clientes-sync";
  let criados = 0, atualizados = 0, enviados = 0;
  for (let i = 0; i < clientes.length; i += 200) {
    const lote = clientes.slice(i, i + 200);
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token },
        body: JSON.stringify({ clientes: lote }),
      });
      const txt = await r.text(); let js = {}; try { js = JSON.parse(txt); } catch { /* não-JSON */ }
      if (r.ok) { enviados += lote.length; criados += Number(js.criados) || 0; atualizados += Number(js.atualizados) || 0; }
      else { log(`clientes-sync: lote FALHOU (${r.status}) ${txt.slice(0, 160)}`); return; }
    } catch (e) { log("! clientes-sync: erro ao enviar lote —", e.message); return; }
  }
  salvarEstado({ ...lerEstado(), syncCadastroCompleto: new Date().toISOString() });
  log(`clientes-sync: ${enviados} enviado(s) ✓ (${criados} criado(s), ${atualizados} atualizado(s))`);
}

// ── HISTÓRICO DE VENDAS FATURADAS (SÓ LEITURA) → carteira do representante ──────────
// Lê PEDIDO (status 30 = faturado, não cancelado) + ITENS_PEDIDO e espelha no sistema. NUNCA escreve no Syntech.
// 1ª carga em lotes pequenos (200 pedidos por rodada); depois, a cada 6h relê o que mudou nos últimos dias e,
// uma vez por semana, refaz a varredura completa (pega cancelamentos e faturamentos antigos).
const HIST_LOTE = 200;
const HIST_FATURADO = 30;
function histData(v) {
  const d = v instanceof Date ? v : (v ? new Date(v) : null);
  if (!d || isNaN(d.getTime())) return "";
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
async function histMontar(db, peds) {
  if (!peds.length) return [];
  const nums = peds.map((p) => Math.trunc(Number(p.NUMERO))).filter((n) => n > 0).join(",");
  if (!nums) return [];
  const itens = await query(db,
    `SELECT IT.NUMERO, IT.COD_PROD, PR.NOME AS PRODUTO, IT.TAMANHO, IT.PRECO, IT.QUANT_PED, IT.QUANT_ENTR, IT.BAIXADO
       FROM ITENS_PEDIDO IT LEFT JOIN PRODUTOS PR ON PR.CODIGO = IT.COD_PROD
      WHERE IT.NUMERO IN (${nums}) AND COALESCE(IT.BAIXADO, ' ') <> 'B'`);
  const porNum = new Map();
  for (const i of itens) { const k = Number(i.NUMERO); if (!porNum.has(k)) porNum.set(k, []); porNum.get(k).push(i); }
  // data do faturamento, quando a PEDIDO_RASTR responder; senão fica a data do pedido.
  const faturadoEm = new Map();
  try {
    const rs = await query(db, `SELECT * FROM PEDIDO_RASTR WHERE STATUS = ${HIST_FATURADO} AND NUMERO IN (${nums})`);
    for (const r of rs) { const d = Object.values(r).find((v) => v instanceof Date); if (d) faturadoEm.set(Number(r.NUMERO), histData(d)); }
  } catch (e) { log("  (histórico: PEDIDO_RASTR indisponível —", e.message + ")"); }
  return peds.map((p) => {
    const n = Number(p.NUMERO), l = porNum.get(n) || [];
    const entregou = l.some((i) => Number(i.QUANT_ENTR) > 0);
    return {
      numero: n,
      cod_cli: String(p.COD_CLI == null ? "" : p.COD_CLI).trim(),
      cnpj: String(p.CNPJ_CPF == null ? "" : p.CNPJ_CPF).replace(/\D/g, ""),
      data: histData(p.DATA),
      data_fat: faturadoEm.get(n) || "",
      cod_prazo: String(p.COD_PRAZO == null ? "" : p.COD_PRAZO).trim(),
      status: p.STATUS == null ? null : Number(p.STATUS),
      canc: String(p.CANC == null ? "" : p.CANC).trim(),
      itens: l.map((i) => ({
        ref: String(i.COD_PROD == null ? "" : i.COD_PROD).trim(),
        produto: String(i.PRODUTO == null ? "" : i.PRODUTO).trim(),
        tamanho: String(i.TAMANHO == null ? "" : i.TAMANHO).trim(),
        qtd: Number(entregou ? i.QUANT_ENTR : i.QUANT_PED) || 0,
        preco: Number(i.PRECO) || 0,
      })).filter((i) => i.qtd > 0),
    };
  });
}
async function histEnviar(pedidos, completo) {
  const r = await fetch(CONFIG.api.base.replace(/\/+$/, "") + "/api/integracao/historico-vendas", {
    method: "POST", headers: { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token },
    body: JSON.stringify({ pedidos, completo: !!completo }),
  });
  if (!r.ok) throw new Error("envio recusado (" + r.status + ")");
}
async function rodadaHistoricoVendas(db) {
  const h = { num: 0, fim: false, fimEm: "", revEm: "", ...(lerEstado().histVendas || {}) };
  const salvar = () => salvarEstado({ ...lerEstado(), histVendas: h });
  const passou = (iso, horas) => !iso || (Date.now() - Date.parse(iso)) > horas * 3600 * 1000;
  const SEL = (n) => `SELECT FIRST ${n} P.NUMERO, P.DATA, P.COD_CLI, P.COD_PRAZO, P.STATUS, P.CANC, C.CNPJ_CPF
       FROM PEDIDO P LEFT JOIN CLIENTES C ON C.CODIGO = P.COD_CLI`;
  if (!h.prazoV1) { h.prazoV1 = true; h.fim = false; h.num = 0; salvar(); } // 1x: relê tudo pra trazer a forma de pagamento (COD_PRAZO)
  if (h.fim && passou(h.fimEm, 24 * 7)) { h.fim = false; h.num = 0; }
  if (!h.fim) {
    const peds = await query(db, `${SEL(HIST_LOTE)} WHERE P.STATUS = ${HIST_FATURADO} AND COALESCE(P.CANC, 'N') <> 'S' AND P.NUMERO > ? ORDER BY P.NUMERO`, [h.num]);
    const acabou = peds.length < HIST_LOTE;
    await histEnviar(await histMontar(db, peds), acabou);
    if (peds.length) h.num = Number(peds[peds.length - 1].NUMERO);
    if (acabou) { h.fim = true; h.fimEm = new Date().toISOString(); }
    salvar();
    log(`histórico de vendas: ${peds.length} faturado(s) enviado(s)${acabou ? " — carga completa ✓" : ` (até o nº ${h.num})`}`);
  }
  if (passou(h.revEm, 6)) {
    const desde = formatarParaFirebird(new Date(Date.now() - 3 * 86400000)).slice(0, 10) + " 00:00:00";
    let apos = 0, total = 0;
    for (let volta = 0; volta < 5; volta++) {
      const peds = await query(db, `${SEL(HIST_LOTE)} WHERE P.DATA_ALT_REG >= ? AND P.NUMERO > ? ORDER BY P.NUMERO`, [desde, apos]);
      if (!peds.length) break;
      await histEnviar(await histMontar(db, peds), false);
      apos = Number(peds[peds.length - 1].NUMERO); total += peds.length;
      if (peds.length < HIST_LOTE) break;
    }
    h.revEm = new Date().toISOString(); salvar();
    if (total) log(`histórico de vendas: ${total} pedido(s) alterado(s) revisado(s) ✓`);
  }
}
async function historicoSeguro(db) {
  try { await rodadaHistoricoVendas(db); } catch (e) { log("! histórico de vendas:", e.message); }
}

// ── DIAG FINANCEIRO (uma vez) — SÓ LEITURA ────────────────────────────────────────────
// Mapeia o que o Syntech guarda de FINANCEIRO e FISCAL (nota fiscal de saída, contas a receber,
// contas a pagar) para planejar o módulo financeiro. Só faz SELECT (a função `qfin` RECUSA
// qualquer outro comando). Não grava nada no Syntech. Manda um resumo ao servidor
// (POST /api/integracao/diag-financeiro): colunas, chaves, contagens, algumas linhas de
// exemplo e o "caminho" real de pedidos faturados (pedido → nota → NF-e → títulos → baixas).
// Tabelas com dado de cartão/senha/cheque/conta bancária NÃO entram, e colunas sensíveis são
// descartadas. Roda UMA vez (flag no state.json) e nunca trava a rodada normal.
const DIAG_FIN_FLAG = "diagFinV1";
const FIN_TABELAS = [
  // nota fiscal de saída
  ["NOTA_PUBL", "NUMERO"], ["NOTA_SAIDA", "NUMERO"], ["NFE", "NUMERO"], ["NFE_ITENS", "NUMERO"],
  ["NFE_NUM_PED_DEMAIS", "NUMERO"], ["NFE_STATUS", "CODIGO"], ["ITENS_NF_SAIDA", "NUMERO"], ["ITENS_SAIDA_COR", "NUMERO"],
  ["DEVOLUCAO", "NUMERO"], ["CFOP", "CODIGO"],
  // contas a receber
  ["VENC_VENDAS", "ID"], ["RECEBIMENTOS", "ID_BAIXA"], ["TIT_RECEB", "ID_BAIXA"], ["RECEB_FORMAS", "ID_BAIXA"],
  ["RECEB_DESCONTOS", "ID_BAIXA"], ["CUSTODIA_BOLETO", "NUMERO"], ["CUSTODIA_BOLETO_ITENS", "ID_CUSTODIA"],
  ["BORDERO", "NUMERO"], ["BORDERO_TITULOS", "AUTOINC"], ["CONVERSAO_TITULO", "NUMERO"], ["CONVERSAO_TITULO_ITENS", "AUTOINC"],
  ["AJUSTE_CREDITO", "AUTOINC"],
  // contas a pagar
  ["VENC_FATURAS", "ID"], ["PAGAMENTOS_FORN", "ID_PAG"], ["TITULOS_PAGOS", "AUTOINC"], ["ENTRADA", "NUMERO"],
  ["NOTA_ENTR", "ID"], ["ITENS_NF_ENTR", null], ["FORNECEDORES", "CODIGO"], ["TIPO_CTA_PAGAR", "CODIGO"],
  ["CENTRO_CUSTO", null], ["CLASSIF_CUSTO", null], ["PED_COMPRA", "NUMERO"],
  // cadastros de apoio
  ["FORMA_PAGTO", "CODIGO"], ["PRAZO", "CODIGO"], ["DIAS_PRAZO", "NUMERO"], ["TIPO_TITULO", "CODIGO"], ["COMISSAO", null],
];
const FIN_COL_SECRETA = /SENHA|TOKEN|SECRET|SEGURANCA|NUMERO_CARTAO|CERTIFICADO|CHAVE_PRIV|MERCHANT|CMC7|NUM_CONTA|AGENCIA/i;
function soSelect(sql) {
  if (!/^\s*SELECT\b/i.test(sql) || /;\s*\S/.test(sql)) throw new Error("diag-financeiro: só SELECT é permitido");
  return sql;
}
async function rodadaDiagFinanceiro(db, estado) {
  if (estado[DIAG_FIN_FLAG]) return;
  log("diag-financeiro: mapeando financeiro/fiscal do Syntech (só leitura, uma vez só)…");
  const out = { versao: PONTE_VERSAO, quando: new Date().toISOString(), tabelas: {}, chaves: {}, estatisticas: {}, casos: [], erros: [] };
  const qfin = async (sql, params = [], rotulo = "") => {
    try { return await query(db, soSelect(sql), params); }
    catch (e) { out.erros.push(`${rotulo || sql.slice(0, 60)}: ${e.message}`); return []; }
  };
  const limpar = (r) => {
    const o = limparLinha(r);
    for (const k of Object.keys(o)) if (FIN_COL_SECRETA.test(k)) delete o[k];
    return o;
  };
  const existentes = new Set((await qfin("SELECT TRIM(RDB$RELATION_NAME) AS N FROM RDB$RELATIONS WHERE COALESCE(RDB$SYSTEM_FLAG,0)=0", [], "tabelas")).map((r) => String(r.N).trim()));

  // 1) Por tabela: colunas (com tipo), contagem, faixa de datas, chaves/índices e 3 linhas recentes.
  for (const [nome, ordem] of FIN_TABELAS) {
    if (!existentes.has(nome)) { out.tabelas[nome] = { existe: false }; continue; }
    const t = { existe: true, colunas: [], total: null, amostra: [] };
    const cols = await qfin(
      "SELECT TRIM(RF.RDB$FIELD_NAME) AS CAMPO, F.RDB$FIELD_TYPE AS TIPO, F.RDB$FIELD_LENGTH AS TAM FROM RDB$RELATION_FIELDS RF " +
      "JOIN RDB$FIELDS F ON F.RDB$FIELD_NAME = RF.RDB$FIELD_SOURCE WHERE RF.RDB$RELATION_NAME = ? ORDER BY RF.RDB$FIELD_POSITION", [nome], `colunas ${nome}`);
    t.colunas = cols.map((c) => `${String(c.CAMPO).trim()}:${c.TIPO}/${c.TAM}`);
    const nomesCol = cols.map((c) => String(c.CAMPO).trim());
    const c1 = await qfin(`SELECT COUNT(*) AS N FROM ${nome}`, [], `contagem ${nome}`);
    t.total = c1[0] ? Number(c1[0].N) : null;
    const colData = ["DATA", "DATA_EMISSAO", "DATA_VENC", "DATA_PG", "DATA_LANC"].find((x) => nomesCol.includes(x));
    if (colData && t.total) {
      const mm = await qfin(`SELECT MIN(${colData}) AS MIN_, MAX(${colData}) AS MAX_ FROM ${nome}`, [], `faixa ${nome}`);
      if (mm[0]) t.faixa = { coluna: colData, de: limparValor(mm[0].MIN_), ate: limparValor(mm[0].MAX_) };
    }
    const ord = ordem && nomesCol.includes(ordem) ? ` ORDER BY ${ordem} DESC` : "";
    const am = await qfin(`SELECT FIRST 3 * FROM ${nome}${ord}`, [], `amostra ${nome}`);
    t.amostra = am.map(limpar);
    // chaves e índices
    const idx = await qfin(
      "SELECT TRIM(I.RDB$INDEX_NAME) AS IDX, I.RDB$UNIQUE_FLAG AS UNICO, TRIM(S.RDB$FIELD_NAME) AS CAMPO, TRIM(RC.RDB$CONSTRAINT_TYPE) AS TIPO_REST " +
      "FROM RDB$INDICES I JOIN RDB$INDEX_SEGMENTS S ON S.RDB$INDEX_NAME = I.RDB$INDEX_NAME " +
      "LEFT JOIN RDB$RELATION_CONSTRAINTS RC ON RC.RDB$INDEX_NAME = I.RDB$INDEX_NAME WHERE I.RDB$RELATION_NAME = ? ORDER BY I.RDB$INDEX_NAME, S.RDB$FIELD_POSITION",
      [nome], `índices ${nome}`);
    const porIdx = {};
    for (const r of idx) { const k = String(r.IDX).trim(); if (!porIdx[k]) porIdx[k] = { unico: !!r.UNICO, tipo: r.TIPO_REST ? String(r.TIPO_REST).trim() : null, campos: [] }; porIdx[k].campos.push(String(r.CAMPO).trim()); }
    out.chaves[nome] = porIdx;
    out.tabelas[nome] = t;
  }

  // 2) Estatísticas de situação (sem dados pessoais).
  const grupo = async (rotulo, sql) => { out.estatisticas[rotulo] = (await qfin(sql, [], rotulo)).map(limparLinha); };
  await grupo("NFE_por_STATUS_CANC", "SELECT STATUS, CANC, COUNT(*) AS N FROM NFE GROUP BY STATUS, CANC");
  await grupo("NOTA_PUBL_por_TIPO_CANC", "SELECT TIPO, CANC, COUNT(*) AS N FROM NOTA_PUBL GROUP BY TIPO, CANC");
  await grupo("NOTA_PUBL_por_FORMA_PAGTO", "SELECT FORMA_PAGTO, COUNT(*) AS N FROM NOTA_PUBL GROUP BY FORMA_PAGTO");
  await grupo("VENC_VENDAS_por_PG_TIPO", "SELECT PG, TIPO, COUNT(*) AS N, SUM(VALOR) AS VALOR, SUM(VALOR_PG) AS VALOR_PG FROM VENC_VENDAS GROUP BY PG, TIPO");
  await grupo("VENC_FATURAS_por_PG", "SELECT PG, COUNT(*) AS N, SUM(VALOR) AS VALOR, SUM(VALOR_PG) AS VALOR_PG FROM VENC_FATURAS GROUP BY PG");
  await grupo("PEDIDO_por_STATUS", "SELECT STATUS, COUNT(*) AS N FROM PEDIDO GROUP BY STATUS");
  await grupo("pedidos_com_mais_de_uma_nota", "SELECT FIRST 10 PEDIDO, COUNT(*) AS NOTAS FROM NOTA_PUBL WHERE PEDIDO IS NOT NULL AND PEDIDO > 0 GROUP BY PEDIDO HAVING COUNT(*) > 1 ORDER BY PEDIDO DESC");
  await grupo("NFE_STATUS_codigos", "SELECT * FROM NFE_STATUS");
  await grupo("FORMA_PAGTO_codigos", "SELECT * FROM FORMA_PAGTO");
  await grupo("PRAZO_codigos", "SELECT FIRST 60 CODIGO, DESCRICAO, TIPO, JUROS FROM PRAZO ORDER BY CODIGO");

  // 3) Caminho real: pedidos faturados (status 30) → nota → NF-e → itens → títulos → baixas.
  const peds = await qfin("SELECT FIRST 4 NUMERO FROM PEDIDO WHERE STATUS = 30 ORDER BY NUMERO DESC", [], "pedidos faturados");
  const multi = out.estatisticas.pedidos_com_mais_de_uma_nota || [];
  const numeros = [...new Set([...peds.map((p) => p.NUMERO), ...multi.slice(0, 2).map((m) => m.PEDIDO)])];
  for (const num of numeros) {
    const caso = { pedido: num };
    caso.pedido_linha = (await qfin("SELECT NUMERO, DATA, VALOR, DESCONTO, FRETE, VALOR_FRETE, COD_PRAZO, FORMA_PAGTO, STATUS, CANC, CONTA_FAT, COD_CLI FROM PEDIDO WHERE NUMERO = ?", [num], "caso pedido")).map(limpar)[0] || null;
    caso.pedido_itens = (await qfin("SELECT FIRST 6 COD_PROD, TAMANHO, QUANT_PED, QUANT_ENTR, PRECO, BAIXADO FROM ITENS_PEDIDO WHERE NUMERO = ?", [num], "caso itens")).map(limpar);
    caso.rastro = (await qfin("SELECT FIRST 8 * FROM PEDIDO_RASTR WHERE NUMERO = ? ORDER BY 1", [num], "caso rastro")).map(limpar);
    const notas = (await qfin("SELECT FIRST 5 * FROM NOTA_PUBL WHERE PEDIDO = ?", [num], "caso notas")).map((r) => r);
    caso.notas = [];
    for (const n of notas) {
      const item = { nota: limpar(n) };
      item.itens = (await qfin("SELECT FIRST 6 * FROM ITENS_NF_SAIDA WHERE NUMERO = ?", [n.NUMERO], "caso itens nota")).map(limpar);
      item.nfe = (await qfin("SELECT FIRST 3 NUMERO, SERIE, DATA_EMISSAO, CHAVE, PROTOCOLO, STATUS, CANC, TOTAL_PRODUTOS, TOTAL_FRETE, TOTAL_DESCONTO, TOTAL_NOTA, TOTAL_ICMS, COD_PRAZO, MOTIVO_CANC, ORC FROM NFE WHERE NUMERO = ? OR ORC = ?", [n.NRO_DOC || n.NUMERO, n.NUMERO], "caso nfe")).map(limpar);
      item.titulos = (await qfin("SELECT FIRST 12 * FROM VENC_VENDAS WHERE NUMERO = ?", [n.NUMERO], "caso títulos")).map(limpar);
      const ids = item.titulos.map((t) => t.ID).filter((x) => x != null);
      item.baixas = [];
      for (const id of ids.slice(0, 6)) {
        const tr = await qfin("SELECT FIRST 5 * FROM TIT_RECEB WHERE ID_TITULO = ?", [id], "caso baixa");
        for (const b of tr) {
          const rec = await qfin("SELECT FIRST 1 ID_BAIXA, DATA, VALOR_TITULO, VALOR_PAGO, TAXA_JUROS, COBRAR_JUROS, DATA_CAD FROM RECEBIMENTOS WHERE ID_BAIXA = ?", [b.ID_BAIXA], "caso recebimento");
          item.baixas.push({ tit_receb: limpar(b), recebimento: rec.map(limpar)[0] || null });
        }
      }
      caso.notas.push(item);
    }
    out.casos.push(caso);
  }

  let ok = false;
  try {
    const r = await fetch(CONFIG.api.base.replace(/\/+$/, "") + "/api/integracao/diag-financeiro", {
      method: "POST", headers: { "Content-Type": "application/json", "X-Integracao-Token": CONFIG.api.token },
      body: JSON.stringify(out),
    });
    ok = r.ok;
  } catch (e) { log("! diag-financeiro: falhou ao enviar —", e.message); }
  if (ok) { salvarEstado({ ...lerEstado(), [DIAG_FIN_FLAG]: true }); log(`diag-financeiro: enviado (${Object.keys(out.tabelas).length} tabelas, ${out.casos.length} caso(s)). Não roda de novo.`); }
  else log("diag-financeiro: não enviou — tenta na próxima rodada.");
}

async function rodada() {
  const estado = lerEstado();
  const desde = estado.ultimaAlt || (CONFIG.desde ? `${CONFIG.desde} 00:00:00` : "1900-01-01 00:00:00");
  let db;
  try {
    db = await conectar();
  } catch (e) {
    log("! não conectou no Firebird:", e.message);
    return;
  }
  try {
    // Diagnóstico da estrutura do banco (roda só uma vez; não trava a rodada).
    try { await rodadaDiagnostico(db, estado); } catch (e) { log("! diagnóstico:", e.message); }
    // Confirmação leve das procedures APP_* (Fase 4; roda só uma vez).
    try { await rodadaDiagProcs(db, estado); } catch (e) { log("! diag-procs:", e.message); }
    try { await rodadaDiagEstoque(db, estado); } catch (e) { log("! diag-estoque:", e.message); }
    // Descobre a receita do kit (tabelas com KIT; roda só uma vez).
    try { await rodadaDiagKit(db, estado); } catch (e) { log("! diag-kit:", e.message); }
    // Descobre a Ordem de Produção (OP) — roda até achar a OP recém-criada no Syntech.
    try { await rodadaDiagProducao(db, estado); } catch (e) { log("! diag-producao:", e.message); }
    // Mapa do financeiro/fiscal do Syntech (SÓ LEITURA; roda só uma vez).
    try { await rodadaDiagFinanceiro(db, estado); } catch (e) { log("! diag-financeiro:", e.message); }
    // Envia pros Syntech os pedidos da loja B2B liberados (Fase 4).
    try { await rodadaGravarPedidos(db); } catch (e) { log("! loja→ERP:", e.message); }
    try { await rodadaConferirPedidos(db); } catch (e) { log("! conferência:", e.message); }
    // R3: cria o Pedido de Compra no Syntech pros lotes de reposição (DESLIGADO por padrão no servidor).
    try { await rodadaReposicaoCompra(db); } catch (e) { log("! reposição→compra:", e.message); }
    // R3: marca "Entrada confirmada" quando o Pedido de Compra for recebido no Syntech (só leitura).
    try { await rodadaReposicaoRecebimento(db); } catch (e) { log("! reposição→recebimento:", e.message); }
    // Espelha as formas de pagamento (PRAZO) e cria os clientes aprovados no Syntech (Fase S).
    try { await rodadaPrazos(db); } catch (e) { log("! prazos:", e.message); }
    // Pedidos reais (10 aprovado / 20 separado / 30 faturado), não cancelados, alterados depois da última vez.
    // DATA_ENTR = data de entrega (a mesma da página de aprovação do Syntech). Leitura só.
    // Com proteção: se a coluna não existir nessa base, cai no SELECT sem ela e segue sem a data
    // (nunca quebra a importação dos pedidos).
    const SQL_PEDIDOS = (comEntrega) =>
      `SELECT NUMERO, DATA, ${comEntrega ? "DATA_ENTR, " : ""}COD_CLI, STATUS, CANC, DATA_ALT_REG
         FROM PEDIDO
        WHERE STATUS IN (${STATUS_INGEST.join(",")}) AND COALESCE(CANC, 'N') <> 'S' AND DATA_ALT_REG > ?
        ORDER BY DATA_ALT_REG`;
    const desdeReler = RELER_MIN > 0 ? recuarMin(desde, RELER_MIN) : desde;
    let pedidos;
    try { pedidos = await query(db, SQL_PEDIDOS(true), [desdeReler]); }
    catch (e) { log(`  (DATA_ENTR indisponível — ${e.message}; importando sem data de entrega)`); pedidos = await query(db, SQL_PEDIDOS(false), [desdeReler]); }
    if (!pedidos.length) { log(`sem pedidos novos (desde ${desde})`); await produtosSeguro(db, estado); await rodadaRepresentantes(db); await rodadaCarteira(db); await rodadaClientesSync(db); await rodadaVinculoClientes(db); await rodadaEstoque(db); await rodadaKits(db); try { await rodadaStatusPedidos(db); } catch (e) { log("! status-loja:", e.message); } await historicoSeguro(db); return; }

    log(`${pedidos.length} pedido(s) aprovado(s) novo(s)/alterado(s)`);
    let maiorAlt = estado.ultimaAlt || null;
    for (const ped of pedidos) {
      try {
        await processarPedido(db, ped);
      } catch (e) {
        log(`  pedido ${ped.NUMERO}: erro ao processar — ${e.message}`);
        continue; // não avança a marca d'água se der erro (tenta de novo na próxima)
      }
      const alt = ped.DATA_ALT_REG instanceof Date ? ped.DATA_ALT_REG.toISOString() : String(ped.DATA_ALT_REG);
      if (!maiorAlt || alt > maiorAlt) maiorAlt = alt;
      // avança a marca d'água item a item (assim um erro no meio não reprocessa os já enviados)
      salvarEstado({ ...estado, ultimaAlt: formatarParaFirebird(ped.DATA_ALT_REG) });
    }
    log("rodada ok. última data:", formatarParaFirebird(maiorAlt));
    await produtosSeguro(db, estado);
    await rodadaRepresentantes(db);
    await rodadaCarteira(db);
    await rodadaClientesSync(db);
    await rodadaVinculoClientes(db);
    await rodadaEstoque(db);
    await rodadaKits(db);
    try { await rodadaStatusPedidos(db); } catch (e) { log("! status-loja:", e.message); }
    await historicoSeguro(db);
  } catch (e) {
    log("! erro na rodada:", e.message);
  } finally {
    // Clientes por ÚLTIMO: se um cadastro travar no Syntech, o resto da rodada já foi feito.
    try { await rodadaGravarClientes(db); } catch (e) { log("! clientes→ERP:", e.message); }
    try { db.detach(); } catch { /* ok */ }
  }
}

// Firebird compara TIMESTAMP como texto 'YYYY-MM-DD HH:MM:SS'.
// Usamos UTC pra bater com o valor que o node-firebird devolve (senão a marca
// d'água fica deslocada no fuso e o produto é reenviado toda rodada).
function formatarParaFirebird(v) {
  const d = v instanceof Date ? v : new Date(v);
  if (isNaN(d.getTime())) return "1900-01-01 00:00:00";
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}

async function main() {
  // unref: o relógio não segura o processo aberto; só dispara se algo ficou preso.
  if (UMA_VEZ) setTimeout(() => { log("! rodada passou do limite de tempo — encerrando para a próxima poder começar."); process.exit(1); }, LIMITE_RODADA).unref();
  log(`Ponte Tecelagem iniciada (v${PONTE_VERSAO}).`, UMA_VEZ ? "(modo --once)" : `(a cada ${INTERVALO / 1000}s)`);
  const atualizou = await autoAtualizar();
  if (atualizou && UMA_VEZ) return; // baixou versão nova: não roda o código velho; sai limpo (timer cuida)
  await rodada();
  if (UMA_VEZ) { log("fim (--once)"); return; }
  setInterval(rodada, INTERVALO);
}

main().catch((e) => { log("! fatal:", e.message); process.exit(1); });
