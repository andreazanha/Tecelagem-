// Teste do ENVIO ATÔMICO da Tecelagem (produção parcial v2, etapa 2) comparando com a rotina ANTIGA, em CÓPIAS do banco.
// NÃO toca no banco real. Uso:  node scripts/teste-envio-atomico.mjs <copia.db>
import { DatabaseSync } from "node:sqlite";
import { copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";

const origem = process.argv[2];
if (!origem) { console.log("Informe o caminho da cópia (.db)."); process.exit(1); }
const dir = mkdtempSync(join(tmpdir(), "atomico-"));
const out = join(dir, "app.mjs");
buildSync({ entryPoints: ["scripts/_entrada-teste.ts"], bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", external: ["cloudflare:*"] });
const { producao, romaneios, expedicao, pedidos, retrabalho, voltar, garantirCodigos, integracao, explosao, saldos, planejarMigracao, executarMigracao, reverterMigracao, Hono } = await import(pathToFileURL(out).href);
const app = new Hono();
app.route("/api/producao", producao);
app.route("/api/romaneios", romaneios);
app.route("/api/expedicao", expedicao);
app.route("/api/pedidos", pedidos);
app.route("/api/retrabalho", retrabalho);
app.route("/api/voltar", voltar);
app.route("/api/integracao", integracao);
app.route("/api/explosao", explosao);
app.route("/api/saldos", saldos);

function abrir(nome) {
  const arq = join(dir, nome + ".db");
  copyFileSync(origem, arq);
  const db = new DatabaseSync(arq);
  db.exec(readFileSync("migrations/0291_saldo_producao.sql", "utf8"));
  db.exec(readFileSync("migrations/0292_costura_lotes.sql", "utf8"));
  db.exec(readFileSync("migrations/0293_entrega_parcial.sql", "utf8"));
  db.exec(readFileSync("migrations/0294_retrabalho.sql", "utf8"));
  db.exec(readFileSync("migrations/0295_livro_central.sql", "utf8"));
  db.exec(readFileSync("migrations/0296_explosao.sql", "utf8"));
  db.exec(readFileSync("migrations/0300_romaneio_linhas.sql", "utf8"));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: r.changes } }; },
    _exec: () => (/^s*(select|with)/i.test(sql) ? { results: db.prepare(sql).all(...args), meta: { changes: 0 } } : { ...db.prepare(sql).run(...args), results: [] }),
  });
  const DB = { prepare: (s) => stmt(s), batch: async (l) => { db.exec("BEGIN"); try { const r = l.map((s) => s._exec()); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } } };
  const pdfs = new Map();
  const env = { DB, BUCKET: { put: async (k, v) => { pdfs.set(k, v.length ?? v.byteLength); }, get: async () => null } };
  // usuário administrador + sessão só da cópia
  db.prepare("INSERT OR REPLACE INTO usuarios (id, nome, usuario, senha, admin, paginas) VALUES ('t-adm','Teste Adm','t-adm','x',1,'[]')").run();
  db.prepare("INSERT OR REPLACE INTO sessoes (token, usuario_id, expira_em) VALUES ('tok','t-adm', datetime('now','+1 day'))").run();
  return { db, env, pdfs };
}
const chamar = (env, metodo, url, corpo, cab = {}) =>
  app.request(url, { method: metodo, headers: { authorization: "Bearer tok", "content-type": "application/json", ...cab }, body: corpo ? JSON.stringify(corpo) : undefined }, env)
    .then(async (r) => ({ status: r.status, json: await r.json().catch(() => ({})) }));

let falhas = 0;
const ok = (c, n) => { console.log((c ? "OK   " : "FALHA") + " - " + n); if (!c) falhas++; };
const q = (db, s, ...a) => db.prepare(s).all(...a);
const estado = (db, p) => ({
  ficha: q(db, "SELECT setor, pecas, status FROM producao_pecas WHERE pedido_id=? ORDER BY setor", p),
  mestre: q(db, "SELECT setor, status, pecas FROM producao WHERE pedido_id=?", p),
  envios: q(db, "SELECT de_setor, para_setor, pecas, parcial, rotulo FROM producao_envios WHERE pedido_id=? ORDER BY id", p),
});
const soma = (db, p) => q(db, "SELECT COALESCE(SUM(qtd),0) q FROM saldo_producao WHERE pedido_id=?", p)[0].q;
const porSetor = (db, p) => Object.fromEntries(q(db, "SELECT setor, SUM(qtd) q FROM saldo_producao WHERE pedido_id=? GROUP BY setor", p).map((r) => [r.setor, r.q]));

// Pedido de teste: um que esteja na tecelagem, fazendo, na cópia.
const A = abrir("antigo"), B = abrir("novo");
const alvo = A.db.prepare("SELECT pedido_id, parte, pecas FROM producao WHERE setor='tecelagem' AND status='fazendo' AND pecas>0 AND parte='parte-unica' AND pausado_em IS NULL AND COALESCE(bloqueado,0)=0 ORDER BY pecas DESC").all();
ok(alvo.length > 0, "há pedidos na tecelagem na cópia para testar (" + alvo.length + ")");

// Liga a chave e migra, SÓ na cópia B.
B.db.prepare("INSERT OR REPLACE INTO config (chave, valor) VALUES ('parcial_v2','1')").run();
const plano = await planejarMigracao(B.env);
ok(plano.inconsistencias.length === 0, "plano da migração sem inconsistências (" + plano.inconsistencias.length + ")");
const mig = await executarMigracao(B.env, plano, "teste");
ok(mig.gravadas > 0 && mig.falhas.length === 0, "migração gravou " + mig.gravadas + " linhas sem falhas");

const pedidosMig = [...new Set(plano.linhas.filter((l) => l.setor === "tecelagem").map((l) => l.pedido_id))];
const p1 = alvo.find((a) => pedidosMig.includes(a.pedido_id));
ok(!!p1, "existe pedido da tecelagem migrado para o teste");
if (!p1) process.exit(1);
const P = p1.pedido_id, parte = p1.parte;
const linhas = q(B.db, "SELECT chave, qtd FROM saldo_producao WHERE pedido_id=? AND setor='tecelagem' ORDER BY chave", P);
const cores = {};
for (const l of linhas) { const cor = l.chave.split("¦")[0]; cores[cor] = (cores[cor] || 0) + l.qtd; }
const nomesCor = Object.keys(cores);
console.log("Pedido de teste:", P.slice(0, 8), "| saldo tecelagem:", linhas.reduce((s, l) => s + l.qtd, 0), "| cores:", JSON.stringify(cores));
const totalAntes = soma(B.db, P);

// ── 1) Comparação ANTIGO × NOVO: enviar UMA COR (parcial) ───────────────────────────
const cor1 = nomesCor[0];
const rA = await chamar(A.env, "POST", `/api/producao/${P}/${parte}/enviar-parcial`, { pecas: cores[cor1], rotulo: cor1 });
const rB = await chamar(B.env, "POST", `/api/producao/${P}/${parte}/enviar-parcial`, { pecas: cores[cor1], rotulo: cor1 }, { "x-req-id": "clique-1" });
console.log("  antigo:", rA.status, JSON.stringify(rA.json).slice(0, 140));
console.log("  novo  :", rB.status, JSON.stringify(rB.json).slice(0, 140));
ok(rA.status === 200 && rB.status === 200, "os dois aceitam o envio parcial de uma cor");
ok(rA.json.enviadas === rB.json.enviadas && rA.json.restante === rB.json.restante && rA.json.destino === rB.json.destino, "mesma resposta (enviadas/restante/destino)");
const eA = estado(A.db, P), eB = estado(B.db, P);
ok(JSON.stringify(eA.ficha) === JSON.stringify(eB.ficha), "ficha por setor IGUAL à rotina antiga: " + JSON.stringify(eB.ficha));
ok(JSON.stringify(eA.mestre) === JSON.stringify(eB.mestre), "card mestre IGUAL à rotina antiga: " + JSON.stringify(eB.mestre));
ok(JSON.stringify(eA.envios) === JSON.stringify(eB.envios), "histórico de envios IGUAL: " + JSON.stringify(eB.envios));
const s1 = porSetor(B.db, P);
ok(soma(B.db, P) === totalAntes, "livro: total do pedido não mudou (" + totalAntes + ")");
ok(s1.passadoria >= cores[cor1] && (s1.tecelagem || 0) === linhas.reduce((s, l) => s + l.qtd, 0) - cores[cor1], "livro: cor saiu da tecelagem e entrou na passadoria " + JSON.stringify(s1));

// ── 2) Clique duplo / resposta perdida: mesmo x-req-id não duplica ───────────────────
const rB2 = await chamar(B.env, "POST", `/api/producao/${P}/${parte}/enviar-parcial`, { pecas: cores[cor1], rotulo: cor1 }, { "x-req-id": "clique-1" });
ok(JSON.stringify(porSetor(B.db, P)) === JSON.stringify(s1) && JSON.stringify(estado(B.db, P)) === JSON.stringify(eB), "repetir o mesmo clique não mexeu em nada (status " + rB2.status + ")");

// ── 3) Acessos simultâneos (dois cliques ao mesmo tempo, mesma cor 2 se houver) ─────
if (nomesCor.length > 1) {
  const cor2 = nomesCor[1];
  const antes = soma(B.db, P);
  const rs = await Promise.all([1, 2, 3].map(() => chamar(B.env, "POST", `/api/producao/${P}/${parte}/enviar-parcial`, { pecas: cores[cor2], rotulo: cor2 }, { "x-req-id": "simul-1" })));
  const passou = q(B.db, "SELECT COUNT(*) n FROM mov_producao WHERE origem='envio_parcial' AND id LIKE 'env:%'")[0].n;
  ok(soma(B.db, P) === antes, "3 cliques simultâneos: total do pedido igual (nenhuma peça criada/perdida)");
  const tec = porSetor(B.db, P).tecelagem || 0;
  ok(tec === linhas.reduce((s, l) => s + l.qtd, 0) - cores[cor1] - cores[cor2], "3 cliques simultâneos: cor saiu UMA vez só (tecelagem=" + tec + ", respostas " + rs.map((r) => r.status).join("/") + ")");
}

// ── 4) Falha no meio: nada fica gravado ──────────────────────────────────────────────
{
  const rest = porSetor(B.db, P).tecelagem || 0;
  if (rest > 0) {
    const ant = JSON.stringify([estado(B.db, P), porSetor(B.db, P), q(B.db, "SELECT COUNT(*) n FROM mov_producao")]);
    B.db.exec("CREATE TRIGGER IF NOT EXISTS falha_teste BEFORE INSERT ON producao_envios BEGIN SELECT RAISE(ABORT,'falha de teste'); END");
    const ultima = q(B.db, "SELECT chave, SUM(qtd) q FROM saldo_producao WHERE pedido_id=? AND setor='tecelagem' AND qtd>0 GROUP BY chave", P)[0];
    const corU = ultima.chave.split("¦")[0];
    const qCor = q(B.db, "SELECT SUM(qtd) q FROM saldo_producao WHERE pedido_id=? AND setor='tecelagem' AND chave LIKE ?", P, corU + "¦%")[0].q;
    const rF = await chamar(B.env, "POST", `/api/producao/${P}/${parte}/enviar-parcial`, { pecas: qCor, rotulo: corU }, { "x-req-id": "falha-1" });
    B.db.exec("DROP TRIGGER falha_teste");
    const dep = JSON.stringify([estado(B.db, P), porSetor(B.db, P), q(B.db, "SELECT COUNT(*) n FROM mov_producao")]);
    ok(rF.status >= 400 && ant === dep, "falha no meio do envio → NADA mudou (status " + rF.status + ")");
    // depois da falha, o mesmo clique pode ser refeito
    const rR = await chamar(B.env, "POST", `/api/producao/${P}/${parte}/enviar-parcial`, { pecas: qCor, rotulo: corU }, { "x-req-id": "falha-1" });
    ok(rR.status === 200, "refazer o clique depois da falha funciona (status " + rR.status + ")");
  }
}

// ── 5) Acima do saldo / cor que não está mais na tecelagem ────────────────────────────
{
  const antes = soma(B.db, P);
  const r = await chamar(B.env, "POST", `/api/producao/${P}/${parte}/enviar-parcial`, { pecas: 99999, rotulo: cor1 }, { "x-req-id": "excesso" });
  ok(r.status === 409 && soma(B.db, P) === antes, "enviar cor que já saiu / acima do saldo é recusado sem mexer (" + r.status + ")");
}

// ── 6) Modelo antigo NÃO move saldo de pedido do livro ───────────────────────────────
{
  const pOutro = alvo.find((a) => a.pedido_id !== P && pedidosMig.includes(a.pedido_id)) || p1;
  const antes = JSON.stringify([estado(B.db, pOutro.pedido_id), porSetor(B.db, pOutro.pedido_id)]);
  // tela antiga tentando mandar para o corte pulando passos / voltar / desmembrar
  const r1 = await chamar(B.env, "POST", `/api/producao/${pOutro.pedido_id}/${pOutro.parte}`, { setor: "corte" });
  const r2 = await chamar(B.env, "POST", `/api/producao/${pOutro.pedido_id}/${pOutro.parte}/desmembrar`, {});
  ok(r1.status === 409 && r1.json.error === "no_livro_de_saldos", "tela antiga mandando para o Corte é barrada (409 no_livro_de_saldos)");
  ok(r2.status === 409 || r2.status === 400, "desmembrar pedido do livro é barrado (" + r2.status + ")");
  ok(antes === JSON.stringify([estado(B.db, pOutro.pedido_id), porSetor(B.db, pOutro.pedido_id)]), "nenhuma mudança nos dados pelas tentativas antigas");
}

// ── 7) Pedido NÃO migrado continua pela rotina antiga mesmo com a chave ligada ───────
{
  const naoMig = alvo.find((a) => !pedidosMig.includes(a.pedido_id));
  if (naoMig) {
    const c = q(B.db, "SELECT 1 x FROM saldo_producao WHERE pedido_id=?", naoMig.pedido_id).length;
    const r = await chamar(B.env, "POST", `/api/producao/${naoMig.pedido_id}/${naoMig.parte}`, { setor: "passadoria" });
    ok(c === 0 && r.status === 200 && (r.json.atomico !== true), "pedido fora do livro segue na rotina antiga (status " + r.status + ")");
  } else console.log("INFO - sem pedido da tecelagem fora do livro na cópia para este caso");
}

// ── 8) Enviar TUDO (botão Enviar) pelo caminho atômico ────────────────────────────────
{
  const outro = alvo.find((a) => a.pedido_id !== P && pedidosMig.includes(a.pedido_id));
  if (outro) {
    const O = outro.pedido_id;
    const tot = soma(B.db, O), tec = porSetor(B.db, O).tecelagem;
    const r = await chamar(B.env, "POST", `/api/producao/${O}/${outro.parte}`, { setor: "passadoria", operador: "Teste" }, { "x-req-id": "tudo-1" });
    const m = q(B.db, "SELECT setor FROM producao WHERE pedido_id=?", O)[0];
    const sB = porSetor(B.db, O);
    ok(r.status === 200 && r.json.atomico === true, "Enviar tudo pelo caminho atômico (status " + r.status + ")");
    ok(soma(B.db, O) === tot && !(sB.tecelagem > 0) && sB.passadoria >= tec, "livro: tudo saiu da tecelagem e total igual " + JSON.stringify(sB));
    ok(m.setor === "passadoria", "card foi para a passadoria");
    const dup = await chamar(B.env, "POST", `/api/producao/${O}/${outro.parte}`, { setor: "passadoria", operador: "Teste" }, { "x-req-id": "tudo-1" });
    ok(soma(B.db, O) === tot && JSON.stringify(porSetor(B.db, O)) === JSON.stringify(sB), "repetir o Enviar tudo não duplica (status " + dup.status + ")");
  }
}

// ── 9) Reversão: com movimentos novos a reversão recusa; saldo do livro permanece íntegro ─
{
  const rv = await reverterMigracao(B.env);
  ok(rv.ok === false, "reversão da migração recusa quando já há movimentação nova (" + (rv.motivo || "").slice(0, 60) + ")");
}
// Desligar a chave CONGELA os pedidos do livro (a rotina antiga NÃO assume)
B.db.prepare("UPDATE config SET valor='0' WHERE chave='parcial_v2'").run();
{
  const O2 = alvo.find((a) => pedidosMig.includes(a.pedido_id) && (porSetor(B.db, a.pedido_id).tecelagem || 0) > 0 && a.pedido_id !== P);
  if (O2) {
    const ant = JSON.stringify([estado(B.db, O2.pedido_id), porSetor(B.db, O2.pedido_id)]);
    const r = await chamar(B.env, "POST", `/api/producao/${O2.pedido_id}/${O2.parte}`, { setor: "passadoria" });
    const r2 = await chamar(B.env, "POST", `/api/producao/${O2.pedido_id}/${O2.parte}/enviar-parcial`, { pecas: 1, rotulo: "x" });
    ok(r.status === 409 && r.json.error === "livro_congelado" && r2.status === 409 && ant === JSON.stringify([estado(B.db, O2.pedido_id), porSetor(B.db, O2.pedido_id)]), "chave desligada: pedido do livro fica BLOQUEADO e nada muda (" + r.status + " " + r.json.error + ")");
  } else console.log("INFO - sem pedido restante na tecelagem para o teste de congelamento");
}
// ── 10) ETAPA 3 — Passadoria → Corte: antigo × novo, lado a lado ──────────────────────
{
  B.db.prepare("UPDATE config SET valor='1' WHERE chave='parcial_v2'").run(); // religa a chave (cópia B)
  const cand = q(A.db, "SELECT pedido_id, parte FROM producao WHERE setor='passadoria' AND pausado_em IS NULL AND COALESCE(bloqueado,0)=0").filter((x) => plano.linhas.some((l) => l.pedido_id === x.pedido_id));
  const comCores = cand.map((x) => ({ ...x, cores: q(B.db, "SELECT chave, SUM(qtd) q FROM saldo_producao WHERE pedido_id=? AND parte=? AND setor='passadoria' GROUP BY chave", x.pedido_id, x.parte) })).filter((x) => x.cores.length >= 2);
  const T = comCores[0];
  console.log("INFO candidatos passadoria:", JSON.stringify(cand.map((x) => [x.pedido_id.slice(0, 8), q(B.db, "SELECT COUNT(*) n, SUM(qtd) q FROM saldo_producao WHERE pedido_id=? AND setor='passadoria'", x.pedido_id)[0]])));
  ok(!!T, "há pedido da passadoria migrado com 2+ linhas para testar");
  if (T) {
    const PP = T.pedido_id, pt = T.parte, tot = soma(B.db, PP);
    const porCor = {};
    for (const l of T.cores) { const cor = l.chave.split("¦")[0]; porCor[cor] = (porCor[cor] || 0) + l.q; }
    const cs = Object.keys(porCor);
    console.log("Passadoria teste:", PP.slice(0, 8), JSON.stringify(porCor));
    // começa a produzir (status) nos dois — mudança só de status continua livre
    for (const E of [A, B]) { const r = await chamar(E.env, "POST", `/api/producao/${PP}/${pt}`, { status: "fazendo", operador: "Teste" }); ok(r.status === 200, "iniciar passadoria (" + r.status + ")"); }
    const a1 = await chamar(A.env, "POST", `/api/producao/${PP}/${pt}/enviar-parcial`, { pecas: porCor[cs[0]], rotulo: cs[0] });
    const b1 = await chamar(B.env, "POST", `/api/producao/${PP}/${pt}/enviar-parcial`, { pecas: porCor[cs[0]], rotulo: cs[0] }, { "x-req-id": "p3-1" });
    ok(a1.status === 200 && b1.status === 200 && b1.json.atomico === true && a1.json.destino === "corte" && b1.json.destino === "corte", "enviar 1ª cor da passadoria ao corte: antigo " + a1.status + " / novo " + b1.status);
    const cmp = (rot) => {
      const ex = (db) => JSON.stringify({ ...estado(db, PP), esp: q(db, "SELECT setor, pecas, status FROM producao_espera WHERE pedido_id=?", PP) });
      ok(ex(A.db) === ex(B.db), rot + ": ficha, card, envios e espera IGUAIS à rotina antiga");
    };
    cmp("1ª cor");
    ok(soma(B.db, PP) === tot && (porSetor(B.db, PP).corte || 0) === porCor[cs[0]], "livro: total igual e 1ª cor está no corte " + JSON.stringify(porSetor(B.db, PP)));
    const dup = await chamar(B.env, "POST", `/api/producao/${PP}/${pt}/enviar-parcial`, { pecas: porCor[cs[0]], rotulo: cs[0] }, { "x-req-id": "p3-1" });
    ok(soma(B.db, PP) === tot && (porSetor(B.db, PP).corte || 0) === porCor[cs[0]], "clique repetido não duplica (" + dup.status + ")");
    // Corte já cortando → a próxima cor entra em ESPERA (igual à rotina antiga)
    for (const E of [A, B]) E.db.prepare("UPDATE producao_pecas SET status='fazendo' WHERE pedido_id=? AND parte=? AND setor='corte'").run(PP, pt);
    const a2 = await chamar(A.env, "POST", `/api/producao/${PP}/${pt}/enviar-parcial`, { pecas: porCor[cs[1]], rotulo: cs[1] });
    const b2 = await chamar(B.env, "POST", `/api/producao/${PP}/${pt}/enviar-parcial`, { pecas: porCor[cs[1]], rotulo: cs[1] }, { "x-req-id": "p3-2" });
    ok(a2.status === 200 && b2.status === 200, "2ª cor com o Corte já cortando: antigo " + a2.status + " / novo " + b2.status);
    cmp("2ª cor (lote em espera)");
    ok(q(B.db, "SELECT pecas FROM producao_espera WHERE pedido_id=?", PP).length === 1, "a parte nova ficou em espera no Corte");
    ok(soma(B.db, PP) === tot, "livro: total do pedido segue igual (" + tot + ")");
    // falha no meio no destino: nada muda
    const resto0 = q(B.db, "SELECT chave, qtd q FROM saldo_producao WHERE pedido_id=? AND parte=? AND setor='passadoria' AND situacao='normal' AND qtd>0", PP, pt)[0];
    const resto = resto0 && { chave: resto0.chave, q: q(B.db, "SELECT SUM(qtd) q FROM saldo_producao WHERE pedido_id=? AND parte=? AND setor='passadoria' AND qtd>0 AND chave LIKE ?", PP, pt, resto0.chave.split('¦')[0] + '¦%')[0].q };
    if (resto) {
      const ant = JSON.stringify([estado(B.db, PP), porSetor(B.db, PP), q(B.db, "SELECT COUNT(*) n FROM mov_producao")]);
      B.db.exec("CREATE TRIGGER falha3 BEFORE INSERT ON producao_envios BEGIN SELECT RAISE(ABORT,'falha de teste'); END");
      const rf = await chamar(B.env, "POST", `/api/producao/${PP}/${pt}/enviar-parcial`, { pecas: resto.q, rotulo: resto.chave.split("¦")[0] }, { "x-req-id": "p3-f" });
      B.db.exec("DROP TRIGGER falha3");
      console.log("  falha3:", JSON.stringify(rf.json).slice(0,160)); ok(rf.status >= 400 && ant === JSON.stringify([estado(B.db, PP), porSetor(B.db, PP), q(B.db, "SELECT COUNT(*) n FROM mov_producao")]), "falha no meio (passadoria→corte): NADA mudou (" + rf.status + ")");
    }
    // Enviar tudo o que sobrou (botão Enviar)
    const rt = await chamar(B.env, "POST", `/api/producao/${PP}/${pt}`, { setor: "corte", operador: "Teste" }, { "x-req-id": "p3-t" });
    const sf = porSetor(B.db, PP);
    ok(rt.status === 200 && soma(B.db, PP) === tot && !(sf.passadoria > 0), "Enviar tudo da passadoria ao corte: total igual, passadoria zerada " + JSON.stringify(sf) + " (" + rt.status + ")");
    // tela antiga: passadoria → costura (pulando) continua barrada; setor errado barrado
    const rb = await chamar(B.env, "POST", `/api/producao/${PP}/${pt}`, { setor: "costura" });
    ok(rb.status === 409, "pular etapa por tela antiga é barrado (" + rb.status + ")");
  }
}
// ── 11) ETAPA 4 — Corte → Costura por costureira ───────────────────────────────────────
{
  async function novaCopia(nome) {
    const E = abrir(nome);
    E.db.prepare("INSERT OR REPLACE INTO config (chave, valor) VALUES ('parcial_v2','1')").run();
    const pl = await planejarMigracao(E.env);
    await executarMigracao(E.env, pl, "teste");
    return { ...E, pl };
  }
  const O = abrir("e4-antigo"), N = await novaCopia("e4-novo");
  const alvoC = N.db.prepare("SELECT pr.pedido_id, pr.parte, pr.pecas FROM producao pr JOIN producao_pecas f ON f.pedido_id=pr.pedido_id AND f.parte=pr.parte AND f.setor='corte' WHERE pr.setor='corte' AND pr.status='pronto' AND COALESCE(pr.bloqueado,0)=0 AND pr.pausado_em IS NULL").all()
    .concat(N.db.prepare("SELECT pedido_id, parte, pecas FROM producao WHERE setor='corte' AND status='pronto' AND COALESCE(bloqueado,0)=0 AND pausado_em IS NULL").all())
    .filter((x) => N.pl.linhas.some((l) => l.pedido_id === x.pedido_id && l.parte === x.parte && l.setor === "corte"));
  ok(alvoC.length > 0, "há pedido cortado (pronto) no Corte, migrado, para testar (" + alvoC.length + ")");
  const T = alvoC[0];
  const P4 = T.pedido_id, pt = T.parte;
  const lin = q(N.db, "SELECT chave, qtd FROM saldo_producao WHERE pedido_id=? AND parte=? AND setor='corte' AND qtd>0 ORDER BY chave", P4, pt);
  const total = lin.reduce((s, l) => s + l.qtd, 0);
  console.log("Pedido Corte:", P4.slice(0, 8), pt, "| peças:", total, "| linhas:", lin.length);
  const romAntes = q(N.db, "SELECT * FROM romaneios_costura ORDER BY pedido_id");
  const base = soma(N.db, P4);

  // (a) antigo × novo: tudo para uma costureira
  const O2 = await novaCopia("e4-igual");
  const a1 = await chamar(O.env, "POST", `/api/romaneios/${P4}`, { prestador: "Costureira A", usuario: "Teste Adm" });
  const a2 = await chamar(O.env, "POST", `/api/producao/${P4}/${pt}`, { setor: "costura" });
  const n1 = await chamar(O2.env, "POST", `/api/producao/${P4}/${pt}/enviar-costura`, { costureira: "Costureira A", todas: true }, { "x-req-id": "e4-tudo" });
  ok(a1.status === 200 && a2.status === 200, "rotina antiga: romaneio + envio (" + a1.status + "/" + a2.status + ")");
  ok(n1.status === 200 && n1.json.atomico, "rotina nova: envio com romaneio (" + n1.status + " " + JSON.stringify(n1.json).slice(0, 120) + ")");
  const rA = q(O.db, "SELECT total_pecas, total_valor, servicos FROM romaneios_costura WHERE pedido_id=?", P4)[0];
  const rN = q(O2.db, "SELECT total_pecas, total_valor, servicos FROM romaneios_costura WHERE pedido_id=?", n1.json.romaneio_id)[0];
  const unit = (r) => JSON.stringify(JSON.parse(r.servicos).map((x) => [x.nome, x.valorUnit]));
  ok(rA && rN && unit(rA) === unit(rN), "mesmos serviços e mesmos valores unitários do romaneio antigo");
  ok(rN.total_pecas === total, "romaneio novo cobre TODAS as peças do Corte: " + rN.total_pecas + " (R$ " + rN.total_valor + ") | o antigo, neste pedido, cobria só " + rA.total_pecas + " (R$ " + rA.total_valor + ")");
  globalThis.valorTotal = rN.total_valor;
  const semStatus = (db) => JSON.stringify({ f: q(db, "SELECT setor, pecas FROM producao_pecas WHERE pedido_id=? AND parte=? ORDER BY setor", P4, pt), m: q(db, "SELECT setor, pecas, status FROM producao WHERE pedido_id=? AND parte=?", P4, pt) });
  ok(semStatus(O.db) === semStatus(O2.db), "ficha e card iguais à rotina antiga: " + semStatus(O2.db));
  ok(O2.pdfs.has(`pedidos/${n1.json.romaneio_id}/romaneio-costura.pdf`), "PDF do romaneio do envio gerado");

  // (b) várias costureiras, quantidade parcial por linha
  const l0 = lin[0];
  const q1 = Math.max(1, Math.floor(l0.qtd / 2));
  const r1 = await chamar(N.env, "POST", `/api/producao/${P4}/${pt}/enviar-costura`, { costureira: "Maria", linhas: [{ chave: l0.chave, qtd: q1 }] }, { "x-req-id": "m1" });
  ok(r1.status === 200, "1º envio parcial (" + q1 + " de " + l0.qtd + ") para Maria (" + r1.status + " " + (r1.json.msg || "") + ")");
  const mid = porSetor(N.db, P4);
  ok(mid.costura === q1 && mid.corte === total - q1 && soma(N.db, P4) === base, "livro: corte " + mid.corte + " / costura " + mid.costura + ", total igual");
  ok(q(N.db, "SELECT COUNT(*) n FROM producao_envios WHERE pedido_id=? AND de_setor='corte' AND rotulo=?", P4, l0.chave)[0].n === 0, "envio de PARTE de uma linha não marca a linha inteira como enviada");
  const dup = await chamar(N.env, "POST", `/api/producao/${P4}/${pt}/enviar-costura`, { costureira: "Maria", linhas: [{ chave: l0.chave, qtd: q1 }] }, { "x-req-id": "m1" });
  ok(dup.status === 200 && dup.json.duplicado && q(N.db, "SELECT COUNT(*) n FROM costura_lote WHERE pedido_id=?", P4)[0].n === 1 && (porSetor(N.db, P4).costura === q1), "clique repetido: mesmo romaneio, nada duplicado");
  const exc = await chamar(N.env, "POST", `/api/producao/${P4}/${pt}/enviar-costura`, { costureira: "Joana", linhas: [{ chave: l0.chave, qtd: l0.qtd } ] }, { "x-req-id": "exc" });
  ok(exc.status === 409 && porSetor(N.db, P4).costura === q1, "pedir mais que o saldo do Corte é recusado (" + exc.status + ")");

  // falha no meio (romaneio): nada muda
  const ant = JSON.stringify([porSetor(N.db, P4), estado(N.db, P4), q(N.db, "SELECT COUNT(*) n FROM costura_lote")[0], q(N.db, "SELECT COUNT(*) n FROM romaneios_costura")[0]]);
  N.db.exec("CREATE TRIGGER falha4 BEFORE INSERT ON romaneios_costura BEGIN SELECT RAISE(ABORT,'falha de teste'); END");
  const restantes = lin.map((l, i) => ({ chave: l.chave, qtd: i === 0 ? l.qtd - q1 : l.qtd })).filter((l) => l.qtd > 0);
  const f = await chamar(N.env, "POST", `/api/producao/${P4}/${pt}/enviar-costura`, { costureira: "Joana", linhas: restantes }, { "x-req-id": "f1" });
  N.db.exec("DROP TRIGGER falha4");
  ok(f.status === 409 && ant === JSON.stringify([porSetor(N.db, P4), estado(N.db, P4), q(N.db, "SELECT COUNT(*) n FROM costura_lote")[0], q(N.db, "SELECT COUNT(*) n FROM romaneios_costura")[0]]), "falha ao gravar o romaneio: NADA mudou (" + f.status + " " + f.json.error + ")");

  // simultâneos: 3 cliques do restante para outra costureira
  const rs = await Promise.all([1, 2, 3].map(() => chamar(N.env, "POST", `/api/producao/${P4}/${pt}/enviar-costura`, { costureira: "Joana", linhas: restantes }, { "x-req-id": "j1" })));
  const lotes = q(N.db, "SELECT costureira, romaneio_id, total_pecas FROM costura_lote WHERE pedido_id=? ORDER BY costureira", P4);
  ok(lotes.length === 2 && lotes.reduce((s, l) => s + l.total_pecas, 0) === total, "2 costureiras, 2 lotes, soma = " + total + " (respostas " + rs.map((r) => r.status).join("/") + ")");
  const roms = q(N.db, "SELECT costureira, total_pecas, total_valor FROM romaneios_costura WHERE pedido_id LIKE ? ORDER BY costureira", P4 + "~%");
  ok(roms.length === 2 && roms.every((x) => x.total_pecas > 0), "2 romaneios, um por envio: " + JSON.stringify(roms));
  ok(Math.abs(roms.reduce((s, x) => s + x.total_valor, 0) - globalThis.valorTotal) < 0.001, "soma dos valores dos 2 romaneios = valor do romaneio único (R$ " + globalThis.valorTotal + ")");
  const sf = porSetor(N.db, P4);
  ok(sf.costura === total && !(sf.corte > 0) && soma(N.db, P4) === base, "livro: tudo na costura, total do pedido igual");
  const porLinha = q(N.db, "SELECT l.chave, SUM(l.qtd) q FROM costura_lote_linha l JOIN costura_lote t ON t.id=l.lote_id WHERE t.pedido_id=? GROUP BY l.chave", P4);
  ok(porLinha.length === lin.length && porLinha.every((x) => x.q === lin.find((l) => l.chave === x.chave).qtd), "controle individual: quantidades por linha/costureira fecham com o Corte");
  const romDepois = q(N.db, "SELECT * FROM romaneios_costura WHERE pedido_id NOT LIKE ? ORDER BY pedido_id", P4 + "~%");
  ok(JSON.stringify(romAntes) === JSON.stringify(romDepois), "romaneios existentes não foram tocados (" + romAntes.length + ")");
  const pag = await chamar(N.env, "GET", "/api/romaneios/emitidos?tipo=costura");
  ok(pag.status === 200 && ["Maria", "Joana"].every((n) => pag.json.some((x) => x.pessoa === n)), "os 2 romaneios aparecem na lista de emitidos / pagamento");

  // ETAPA 5: retorno parcial da costureira → Revisão
  console.log("\n== 12. Retorno parcial da costureira");
  const romJ = lotes.find((l) => l.costureira === "Joana").romaneio_id;
  const urlR = "/api/producao/romaneio-lote/" + encodeURIComponent(romJ) + "/retorno";
  const lj = q(N.db, "SELECT l.chave, l.qtd FROM costura_lote_linha l JOIN costura_lote t ON t.id=l.lote_id WHERE t.romaneio_id=? ORDER BY l.chave", romJ);
  const rom = () => q(N.db, "SELECT retornou, total_pecas, total_valor FROM romaneios_costura WHERE pedido_id=?", romJ)[0];
  const foto = () => JSON.stringify([porSetor(N.db, P4), q(N.db, "SELECT qtd_devolvida FROM costura_lote_linha ORDER BY lote_id, chave"), rom(), q(N.db, "SELECT * FROM producao_pecas WHERE pedido_id=? ORDER BY setor", P4).map((x) => [x.setor, x.pecas]), q(N.db, "SELECT COUNT(*) n FROM producao_envios WHERE pedido_id=?", P4)[0]]);
  const antesRom = rom();
  const p1 = await chamar(N.env, "POST", urlR, { linhas: [{ chave: lj[0].chave, qtd: 1 }] }, { "x-req-id": "r1" });
  ok(p1.status === 200 && p1.json.completo === false && porSetor(N.db, P4).revisao === 1 && porSetor(N.db, P4).costura === total - 1 && soma(N.db, P4) === base, "voltou 1 peça: Revisão 1, Costura " + (total - 1) + ", total igual (" + p1.status + ")");
  ok(rom().retornou === 0, "retorno parcial NÃO libera o romaneio para pagamento");
  const f1 = foto();
  const p1b = await chamar(N.env, "POST", urlR, { linhas: [{ chave: lj[0].chave, qtd: 1 }] }, { "x-req-id": "r1" });
  ok(p1b.status === 200 && p1b.json.duplicado && foto() === f1, "clique repetido não devolve duas vezes");
  const p2 = await chamar(N.env, "POST", urlR, { linhas: [{ chave: lj[0].chave, qtd: lj[0].qtd }] }, { "x-req-id": "r2" });
  ok(p2.status === 409 && foto() === f1, "devolver mais do que falta é recusado (" + p2.json.error + ")");
  const o1 = await chamar(N.env, "POST", "/api/romaneios/emitido/costura/" + encodeURIComponent(romJ) + "/retorno", { retornou: true });
  const o2 = await chamar(N.env, "POST", "/api/romaneios/emitido/costura/" + encodeURIComponent(romJ) + "/excluir", { excluido: true });
  ok(o1.status === 409 && o2.status === 409 && foto() === f1, "baixa e exclusão pela tela antiga são recusadas");
  const v = await chamar(N.env, "POST", "/api/producao/" + P4 + "/" + pt, { setor: "revisao" });
  ok(v.status === 409 && foto() === f1, "mover para Revisão pela tela antiga é barrado (" + v.status + ")");
  N.db.exec("CREATE TRIGGER falha5 BEFORE INSERT ON producao_envios BEGIN SELECT RAISE(ABORT,'falha de teste'); END");
  const fx = await chamar(N.env, "POST", urlR, { todas: true }, { "x-req-id": "r3" });
  N.db.exec("DROP TRIGGER falha5");
  ok(fx.status === 409 && foto() === f1, "falha no meio: nada é movimentado (" + fx.status + ")");
  const rr = await Promise.all([4, 5, 6].map((i) => chamar(N.env, "POST", urlR, { todas: true }, { "x-req-id": "r" + i })));
  const totJ = lj.reduce((a, l) => a + l.qtd, 0);
  ok(rr.filter((r) => r.status === 200).length === 1 && porSetor(N.db, P4).revisao === totJ && soma(N.db, P4) === base, "3 registros simultâneos: só um vale (" + rr.map((r) => r.status).join("/") + "), Revisão " + totJ);
  ok(rom().retornou === 1 && rom().total_pecas === antesRom.total_pecas && rom().total_valor === antesRom.total_valor, "voltou tudo: romaneio retornado, quantidade e valor intactos");
  ok(q(N.db, "SELECT retornou FROM romaneios_costura WHERE pedido_id=?", lotes.find((l) => l.costureira === "Maria").romaneio_id)[0].retornou === 0, "o romaneio da outra costureira não foi tocado");
  const ficha = q(N.db, "SELECT setor, pecas FROM producao_pecas WHERE pedido_id=? AND parte=?", P4, pt);
  ok((ficha.find((x) => x.setor === "revisao")?.pecas || 0) === totJ && (ficha.find((x) => x.setor === "costura")?.pecas || 0) === total - totJ, "fichas por setor batem com o livro: " + JSON.stringify(ficha));
  N.db.prepare("UPDATE config SET valor='0' WHERE chave='parcial_v2'").run();
  const cr = await chamar(N.env, "POST", "/api/producao/romaneio-lote/" + encodeURIComponent(lotes.find((l) => l.costureira === "Maria").romaneio_id) + "/retorno", { todas: true }, { "x-req-id": "cg" });
  ok(cr.status === 409 && cr.json.error === "livro_congelado", "chave desligada bloqueia o retorno");
  N.db.prepare("UPDATE config SET valor='1' WHERE chave='parcial_v2'").run();

  // ETAPA 6: revisão parcial → Expedição
  console.log("\n== 13. Revisão parcial");
  {
    const U = "/api/producao/" + P4 + "/" + pt, RV = U + "/revisar";
    const iniciar = (sufixo) => chamar(N.env, "POST", U + sufixo, { status: "fazendo", operador: "Ray" });
    const sit = (setor, s) => q(N.db, "SELECT COALESCE(SUM(qtd),0) n FROM saldo_producao WHERE pedido_id=? AND parte=? AND setor=? AND situacao=?", P4, pt, setor, s)[0].n;
    const foto = () => JSON.stringify([q(N.db, "SELECT chave,setor,situacao,qtd FROM saldo_producao WHERE pedido_id=? AND qtd>0 ORDER BY chave,setor,situacao", P4), q(N.db, "SELECT setor,pecas,status FROM producao_pecas WHERE pedido_id=? ORDER BY setor", P4), q(N.db, "SELECT setor,status,pecas FROM producao WHERE pedido_id=? AND parte=?", P4, pt), q(N.db, "SELECT COUNT(*) n FROM producao_envios WHERE pedido_id=?", P4)[0]]);
    const l = q(N.db, "SELECT chave, qtd FROM saldo_producao WHERE pedido_id=? AND parte=? AND setor='revisao' AND qtd>=10 ORDER BY chave", P4, pt);
    const A = l[0].chave, B2 = l[1].chave;
    const f0 = foto();
    const semInicio = await chamar(N.env, "POST", RV, { linhas: [{ chave: A, qtd: 5 }], enviar: false }, { "x-req-id": "v0" });
    ok(semInicio.status === 409 && semInicio.json.error === "nao_iniciado" && foto() === f0, "sem começar a revisar, não finaliza (" + semInicio.json.error + ")");
    const i1 = await iniciar("@revisao");
    const p = await chamar(N.env, "POST", RV, { linhas: [{ chave: A, qtd: 5 }], enviar: false }, { "x-req-id": "v1" });
    const ficha = () => q(N.db, "SELECT status, iniciado_em, pecas FROM producao_pecas WHERE pedido_id=? AND parte=? AND setor='revisao'", P4, pt)[0];
    ok(i1.status === 200 && p.status === 200 && sit("revisao", "revisado") === 5 && sit("expedicao", "normal") === 0 && soma(N.db, P4) === base, "finalizar sem enviar: 5 revisadas, nada sai (" + p.status + " " + (p.json.msg || "") + ")");
    ok(ficha().status === "aguardando" && !ficha().iniciado_em, "a contagem de tempo parou");
    const f1 = foto();
    const rep = await chamar(N.env, "POST", RV, { linhas: [{ chave: A, qtd: 5 }], enviar: false }, { "x-req-id": "v1" });
    ok(rep.status === 200 && rep.json.duplicado && foto() === f1, "clique repetido não conta duas vezes");
    const nn = await chamar(N.env, "POST", RV, { linhas: [{ chave: B2, qtd: 1 }], enviar: true }, { "x-req-id": "v2" });
    ok(nn.status === 409 && foto() === f1, "peça ainda não revisada não segue sem começar a revisão");
    const s1 = await chamar(N.env, "POST", RV, { linhas: [{ chave: A, qtd: 5 }], enviar: true }, { "x-req-id": "v3" });
    ok(s1.status === 200 && sit("expedicao", "normal") === 5 && sit("revisao", "revisado") === 0 && soma(N.db, P4) === base, "enviar as já revisadas: Expedição 5, total igual (" + s1.status + " " + (s1.json.msg || "") + ")");
    await iniciar("@revisao");
    const f2 = foto();
    const ex = await chamar(N.env, "POST", RV, { linhas: [{ chave: B2, qtd: 9999 }], enviar: true }, { "x-req-id": "v4" });
    ok(ex.status === 409 && foto() === f2, "mais do que há na Revisão é recusado (" + ex.json.error + ")");
    N.db.exec("CREATE TRIGGER falha6 BEFORE INSERT ON producao_envios BEGIN SELECT RAISE(ABORT,'falha de teste'); END");
    const fx = await chamar(N.env, "POST", RV, { linhas: [{ chave: B2, qtd: 3 }], enviar: true }, { "x-req-id": "v5" });
    N.db.exec("DROP TRIGGER falha6");
    ok(fx.status === 409 && foto() === f2, "falha no meio: nada é movimentado (" + fx.status + ")");
    const df = await chamar(N.env, "POST", U + "@revisao", { status: "defeito", setor: "costura" });
    ok(df.status === 409 && foto() === f2, "defeito em pedido do livro é recusado com aviso (" + df.status + ")");
    const qB = sit("revisao", "normal") && l[1].qtd;
    const rs = await Promise.all([6, 7, 8].map((i) => chamar(N.env, "POST", RV, { linhas: [{ chave: B2, qtd: qB }], enviar: true }, { "x-req-id": "v" + i })));
    ok(rs.filter((r) => r.status === 200).length === 1 && sit("expedicao", "normal") === 5 + qB && soma(N.db, P4) === base, "3 envios simultâneos da mesma linha: só um vale (" + rs.map((r) => r.status).join("/") + ")");
    ok(q(N.db, "SELECT setor FROM producao WHERE pedido_id=? AND parte=?", P4, pt)[0].setor === "costura", "pedido continua na fase mais atrasada (não aparece como pronto para expedir)");
    // volta o restante da Maria e fecha o pedido
    const romM = lotes.find((x) => x.costureira === "Maria").romaneio_id;
    const rm = await chamar(N.env, "POST", "/api/producao/romaneio-lote/" + encodeURIComponent(romM) + "/retorno", { todas: true }, { "x-req-id": "vm" });
    const resto = () => q(N.db, "SELECT chave, SUM(qtd) qtd FROM saldo_producao WHERE pedido_id=? AND parte=? AND setor='revisao' AND qtd>0 GROUP BY chave", P4, pt);
    ok(rm.status === 200 && resto().length > 0, "restante da costureira voltou para a Revisão");
    await iniciar("");
    N.db.prepare("INSERT INTO producao (pedido_id, parte, setor, status) VALUES (?,?,?,?)").run(P4, "parte-2", "costura", "aguardando");
    const f3 = foto();
    const tr = await chamar(N.env, "POST", RV, { linhas: resto(), enviar: true }, { "x-req-id": "vf0" });
    ok(tr.status === 409 && tr.json.error === "parte_pendente" && foto() === f3, "com a outra parte pendente, as últimas peças não seguem (" + tr.json.error + ")");
    N.db.prepare("DELETE FROM producao WHERE pedido_id=? AND parte='parte-2'").run(P4);
    const fim = await chamar(N.env, "POST", RV, { linhas: resto(), enviar: true }, { "x-req-id": "vf" });
    ok(fim.status === 200 && sit("expedicao", "normal") === total && soma(N.db, P4) === base, "fechou: " + total + " peças na Expedição, igual ao pedido (" + fim.status + " " + (fim.json.msg || "") + ")");
    const m = q(N.db, "SELECT setor, pecas FROM producao WHERE pedido_id=? AND parte=?", P4, pt)[0];
    const fp = q(N.db, "SELECT setor, pecas FROM producao_pecas WHERE pedido_id=? AND parte=?", P4, pt);
    ok(m.setor === "expedicao" && fp.length === 1 && fp[0].pecas === total, "pedido inteiro passa para a Expedição: " + JSON.stringify([m, fp]));
  }

  // ETAPA 7: Expedição — consolidação, trava de incompleto, bipagem e entrega parcial
  console.log("\n== 14. Expedição");
  {
    const E = "/api/expedicao/" + P4, C = "/api/pedidos/" + P4;
    const lin = q(N.db, "SELECT parte, chave, qtd FROM saldo_producao WHERE pedido_id=? AND setor='expedicao' AND qtd>=20 ORDER BY chave", P4)[0];
    const mover = (de, para, n) => { N.db.prepare("UPDATE saldo_producao SET qtd=qtd-? WHERE pedido_id=? AND parte=? AND chave=? AND setor=?").run(n, P4, lin.parte, lin.chave, de); N.db.prepare("INSERT INTO saldo_producao (pedido_id,parte,chave,setor,situacao,qtd) VALUES (?,?,?,?,'normal',?) ON CONFLICT(pedido_id,parte,chave,setor,situacao) DO UPDATE SET qtd=qtd+excluded.qtd").run(P4, lin.parte, lin.chave, para, n); };
    mover("expedicao", "costura", 10); // simula 10 peças ainda na costureira
    const soExp = (sit) => q(N.db, "SELECT COALESCE(SUM(qtd),0) n FROM saldo_producao WHERE pedido_id=? AND setor='expedicao' AND situacao=?", P4, sit)[0].n;
    const lista = await chamar(N.env, "GET", "/api/expedicao?fase=expedicao");
    const card = (lista.json || []).find((x) => x.pedido_id === P4);
    ok(card && card.livro_total === total && card.livro_chegou === total - 10, "pedido incompleto aparece na Expedição como parcial (" + card?.livro_chegou + "/" + card?.livro_total + ")");
    const conf = await chamar(N.env, "GET", C + "/conferencia?fase=expedicao");
    const cods = conf.json.pecas || [];
    ok(cods.length === total, "um código por peça: " + cods.length);
    let recusadas = [];
    for (const p of cods) { const b = await chamar(N.env, "POST", C + "/conferencia-bipar", { codigo: p.codigo, fase: "expedicao" }); if (b.json.status !== "ok") recusadas.push([p.codigo, b.json.status, b.json.dica]); }
    ok(recusadas.length === 10 && recusadas.every((r) => /Ainda não chegou/.test(r[2] || "")), "bipagem só até o que chegou: 10 recusadas (" + recusadas.length + ") " + (recusadas[0]?.[2] || ""));
    const sai = await chamar(N.env, "POST", E, { fase: "fiscal", status: "aguardando" });
    ok(sai.status === 409 && sai.json.error === "pedido_incompleto", "pedido incompleto NÃO segue para o Fiscal (" + sai.json.error + ")");
    const prontas = total - 10;
    N.db.prepare("UPDATE usuarios SET admin=0 WHERE id='t-adm'").run();
    const na = await chamar(N.env, "POST", E + "/parcial", { motivo: "teste", pecas: prontas });
    N.db.prepare("UPDATE usuarios SET admin=1 WHERE id='t-adm'").run();
    ok(na.status === 403, "quem não é administrador não autoriza (" + na.status + ")");
    const sm = await chamar(N.env, "POST", E + "/parcial", { pecas: prontas });
    const qm = await chamar(N.env, "POST", E + "/parcial", { motivo: "teste", pecas: prontas - 1 });
    ok(sm.status === 400 && qm.status === 409 && soExp("expedido") === 0, "sem motivo ou com quantidade diferente: nada sai");
    N.db.exec("CREATE TRIGGER falha7 BEFORE INSERT ON entrega_parcial_peca BEGIN SELECT RAISE(ABORT,'falha de teste'); END");
    const fx = await chamar(N.env, "POST", E + "/parcial", { motivo: "teste", pecas: prontas });
    N.db.exec("DROP TRIGGER falha7");
    ok(fx.status === 409 && soExp("expedido") === 0 && q(N.db, "SELECT COUNT(*) n FROM entrega_parcial")[0].n === 0, "falha no meio: nada é gravado");
    const rs = await Promise.all([1, 2, 3].map(() => chamar(N.env, "POST", E + "/parcial", { motivo: "cliente pediu", volumes: "2", pecas: prontas })));
    ok(rs.filter((r) => r.status === 200).length === 1 && soExp("expedido") === prontas && q(N.db, "SELECT COUNT(*) n FROM entrega_parcial_peca WHERE pedido_id=?", P4)[0].n === prontas && soma(N.db, P4) === base, "3 autorizações juntas: uma só entrega com " + prontas + " peças (" + rs.map((r) => r.status).join("/") + ")");
    const des = await chamar(N.env, "POST", C + "/conferencia-desbipar", { codigo: cods.find((p) => !recusadas.some((r) => r[0] === p.codigo)).codigo, fase: "expedicao" });
    ok(des.json.ok === false, "peça que já saiu não pode ser desbipada");
    const st = await chamar(N.env, "GET", E + "/parcial");
    ok(st.json.saiu === prontas && st.json.entregas.length === 1 && st.json.bipadas_prontas === 0 && st.json.pendentes[0].setor === "costura", "tela vê: " + st.json.saiu + " enviadas, faltam na " + st.json.pendentes[0]?.setor);
    mover("costura", "expedicao", 10); // chegaram as últimas 10
    const antes = await chamar(N.env, "POST", E, { fase: "fiscal", status: "aguardando" });
    ok(antes.status === 409 && antes.json.error === "pecas_pendentes", "chegou tudo mas falta bipar: não segue (" + antes.json.error + ")");
    let ruins = 0;
    for (const r of recusadas) { const b = await chamar(N.env, "POST", C + "/conferencia-bipar", { codigo: r[0], fase: "expedicao" }); if (b.json.status !== "ok") ruins++; }
    ok(ruins === 0, "as 10 que faltavam bipam depois de chegar");
    const fim = await chamar(N.env, "POST", E, { fase: "fiscal", status: "aguardando" });
    ok(fim.status === 200 && soExp("expedido") === total && soExp("normal") === 0 && soma(N.db, P4) === base && q(N.db, "SELECT fase FROM expedicao WHERE pedido_id=?", P4)[0].fase === "fiscal", "fechou com as " + total + " e seguiu para o Fiscal (" + fim.status + " " + (fim.json.msg || "") + ")");
  }

  // ETAPA 8: Fiscal e Transporte — cada entrega parcial com sua própria nota
  console.log("\n== 15. Fiscal");
  {
    const lista = async (f) => ((await chamar(N.env, "GET", "/api/expedicao?fase=" + f)).json || []).filter((x) => String(x.pedido_id).startsWith(P4));
    const fis = await lista("fiscal");
    const e1 = fis.find((x) => x.pedido_id === P4 + "~E1"), fin = fis.find((x) => x.pedido_id === P4);
    ok(fis.length === 2 && e1 && fin, "no Fiscal: a entrega parcial e o restante, separados (" + fis.map((x) => x.numero_erp + "=" + x.pecas).join(" | ") + ")");
    ok(e1.pecas + fin.pecas === total && fin.pecas === 10, "peças das duas notas somam o pedido: " + e1.pecas + " + " + fin.pecas + " = " + total);
    const cheio = q(N.db, "SELECT SUM(qtd*COALESCE(valor_unit,0)) v, SUM(CASE WHEN COALESCE(valor_unit,0)>0 THEN 0 ELSE 1 END) sem FROM pedido_itens WHERE pedido_id=?", P4)[0];
    if (cheio.sem) ok(e1.valor_itens === null && fin.valor_itens === null, "pedido sem preço: nenhum valor é inventado");
    else ok(e1.valor_total === null && fin.valor_total === null && Math.abs(e1.valor_itens + fin.valor_itens - cheio.v) < 0.01, "valores das duas notas somam o pedido: " + e1.valor_itens + " + " + fin.valor_itens + " = " + cheio.v);
    ok(e1.cliente_razao === fin.cliente_razao && e1.cliente_cnpj_cad === fin.cliente_cnpj_cad, "mesmos dados do cliente nas duas");
    const U = "/api/expedicao/" + encodeURIComponent(P4 + "~E1");
    const antesFin = JSON.stringify(q(N.db, "SELECT * FROM expedicao WHERE pedido_id=?", P4));
    const v = await chamar(N.env, "POST", U, { volumes: [{ tipo: "Caixa", altura: "40", largura: "50", comprimento: "60", peso: "12" }] });
    const volta = await chamar(N.env, "POST", U, { fase: "expedicao" });
    ok(v.status === 200 && volta.status === 409, "medidas gravadas na entrega; ela não volta para a Expedição (" + volta.status + ")");
    const nf = await chamar(N.env, "POST", U, { nf_numero: "1111", fase: "transporte", status: "aguardando" });
    const tr = await lista("transporte"), f2 = await lista("fiscal");
    ok(nf.status === 200 && tr.length === 1 && tr[0].nf_numero === "1111" && f2.length === 1 && f2[0].pedido_id === P4, "NF da parcial segue sozinha para o Transporte");
    const env1 = await chamar(N.env, "POST", U, { status: "enviado", transportadora: "teste" });
    ok(env1.status === 200 && (await lista("transporte"))[0].transportadora === "teste" && antesFin === JSON.stringify(q(N.db, "SELECT * FROM expedicao WHERE pedido_id=?", P4)), "despacho da parcial não mexe na nota final");
    const x = await chamar(N.env, "POST", "/api/expedicao/" + encodeURIComponent(P4 + "~E9"), { nf_numero: "1" });
    ok(x.status === 404, "entrega inexistente é recusada");
  }

  // DEFEITO, RETRABALHO, PERDA/REPOSIÇÃO e CANCELAMENTO de entrega parcial
  console.log("\n== 16. Defeito e retrabalho");
  {
    const db = N.db;
    // recomeça o pedido com todas as peças na Revisão (os envios à costura anteriores ficam: são o romaneio original)
    const linhas = q(db, "SELECT parte, chave, SUM(qtd) q FROM saldo_producao WHERE pedido_id=? GROUP BY parte, chave ORDER BY chave", P4);
    db.prepare("DELETE FROM saldo_producao WHERE pedido_id=?").run(P4);
    for (const l of linhas) db.prepare("INSERT INTO saldo_producao (pedido_id,parte,chave,setor,situacao,qtd) VALUES (?,?,?,'revisao','normal',?)").run(P4, l.parte, l.chave, l.q);
    db.prepare("DELETE FROM producao_pecas WHERE pedido_id=?").run(P4);
    db.prepare("INSERT INTO producao_pecas (pedido_id,parte,setor,pecas,status) VALUES (?,?,'revisao',?,'aguardando')").run(P4, pt, total);
    db.prepare("UPDATE producao SET setor='revisao', status='aguardando', pecas=? WHERE pedido_id=? AND parte=?").run(total, P4, pt);
    for (const t of ["entrega_parcial", "entrega_parcial_peca", "expedicao", "mov_producao"]) db.prepare("DELETE FROM " + t + " WHERE pedido_id=?").run(P4);
    db.prepare("DELETE FROM peca_codigo WHERE pedido_id=?").run(P4);

    const R = "/api/retrabalho", C = "/api/pedidos/" + P4, E = "/api/expedicao/" + P4;
    const revisarJa = () => chamar(N.env, "POST", `/api/producao/${P4}/${pt}` + (q(db, "SELECT setor FROM producao WHERE pedido_id=? AND parte=?", P4, pt)[0].setor === "revisao" ? "" : "@revisao"), { status: "fazendo", operador: "Ray" });
    const sal = (setor, sit) => q(db, "SELECT COALESCE(SUM(qtd),0) n FROM saldo_producao WHERE pedido_id=? AND setor=? AND situacao=?", P4, setor, sit)[0].n;
    const admin = (v) => db.prepare("UPDATE usuarios SET admin=? WHERE id='t-adm'").run(v);
    const conf = (await chamar(N.env, "GET", C + "/conferencia?fase=expedicao")).json.pecas;
    const l0 = q(db, "SELECT chave, qtd FROM saldo_producao WHERE pedido_id=? ORDER BY qtd DESC, chave", P4)[0];
    const ch = l0.chave;
    const orig = q(db, "SELECT l.romaneio_id FROM costura_lote l JOIN costura_lote_linha x ON x.lote_id=l.id WHERE l.pedido_id=? AND x.chave=?", P4, ch);
    const originais = () => JSON.stringify(q(db, "SELECT * FROM romaneios_costura WHERE pedido_id LIKE ? ORDER BY pedido_id", P4 + "~R%"));
    const antesOrig = originais();
    const marcar = (extra, cab) => chamar(N.env, "POST", R, { pedido_id: P4, parte: pt, chave: ch, qtd: 5, motivo: "Ponto puxado", setor_responsavel: "costura", destino: "costura", costureira: "Maria", remuneracao: "remunerado", ...extra }, cab);
    const rows = () => q(db, "SELECT COUNT(*) n FROM defeito")[0].n;

    const semMotivo = await marcar({ motivo: "" }), muito = await marcar({ qtd: 9999 });
    admin(0);
    const nVal = await marcar({ valor_unit: 3 }), nPerda = await marcar({ destino: "perda" });
    admin(1);
    ok(semMotivo.status === 400 && muito.status === 409 && nVal.status === 403 && nPerda.status === 403 && rows() === 0, "recusas: sem motivo, qtd demais, valor específico e perda sem administrador (" + [semMotivo.status, muito.status, nVal.status, nPerda.status].join("/") + ")");

    db.exec("CREATE TRIGGER falha16 BEFORE INSERT ON defeito_evento BEGIN SELECT RAISE(ABORT,'falha de teste'); END");
    const f = await marcar({});
    db.exec("DROP TRIGGER falha16");
    ok(f.status === 409 && rows() === 0 && sal("costura", "retrabalho") === 0 && q(db, "SELECT COUNT(*) n FROM romaneios_costura WHERE pedido_id LIKE '%~T%'")[0].n === 0, "falha no meio: nada é gravado");

    const rs = await Promise.all([1, 2, 3].map(() => marcar({}, { "x-req-id": "d1" })));
    const d1 = rs[0].json.id;
    ok(rs.every((r) => r.status === 200) && rows() === 1 && sal("costura", "retrabalho") === 5 && sal("revisao", "normal") === total - 5 && soma(db, P4) === base, "clique triplo: um só defeito, 5 em retrabalho, " + (total - 5) + " na Revisão, total " + soma(db, P4));
    const rom1 = q(db, "SELECT * FROM retrabalho_romaneio WHERE defeito_id=?", d1)[0];
    const m1 = q(db, "SELECT * FROM romaneios_costura WHERE pedido_id=?", rom1.romaneio_id)[0];
    const unit = (rid) => JSON.parse(q(db, "SELECT servicos FROM romaneios_costura WHERE pedido_id=?", rid)[0].servicos || "[]")[0]?.valorUnit || 0;
    ok(m1.total_pecas === 5 && !m1.retornou && rom1.original_romaneio_id && orig.length > 0 && Math.abs(m1.total_valor - 5 * unit(rom1.original_romaneio_id)) < 0.01 && originais() === antesOrig, "romaneio de retrabalho ligado ao original, valor original R$ " + m1.total_valor + "; originais intactos");
    const card = () => q(db, "SELECT pecas FROM producao WHERE pedido_id=? AND parte=?", P4, pt)[0].pecas;
    ok(card() === total, "o card continua com o total do pedido (" + card() + ")");
    const comSufixo = await marcar({ parte: pt + "@revisao", qtd: 1, destino: "corte" }, { "x-req-id": "suf" });
    ok(comSufixo.status === 200 && card() === total, "defeito marcado a partir de um card parcial (@revisao); total " + card());
    await chamar(N.env, "POST", R + "/" + encodeURIComponent(comSufixo.json.id) + "/mover", { de: "corte", para: "revisao", qtd: 1 }, { "x-req-id": "suf2" });
    const rev = (await chamar(N.env, "GET", `/api/producao/${P4}/${pt}/revisao-livro`)).json.linhas.find((x) => x.chave === ch);
    ok(rev.retrabalho === 5 && rev.total === l0.qtd, "Revisão mostra 5 em retrabalho e o total da linha continua " + rev.total);

    const o1 = await chamar(N.env, "POST", "/api/romaneios/emitido/costura/" + encodeURIComponent(rom1.romaneio_id) + "/retorno", { retornou: true });
    const o2 = await chamar(N.env, "POST", "/api/romaneios/emitido/costura/" + encodeURIComponent(rom1.romaneio_id) + "/excluir", { excluido: true });
    ok(o1.status === 409 && o2.status === 409, "rotina antiga não baixa nem exclui romaneio de retrabalho");

    // aprova o resto e manda para a Expedição
    await revisarJa();
    const rest = q(db, "SELECT chave, qtd FROM saldo_producao WHERE pedido_id=? AND setor='revisao' AND qtd>0", P4);
    const en = await chamar(N.env, "POST", `/api/producao/${P4}/${pt}/revisar`, { linhas: rest, enviar: true }, { "x-req-id": "ap1" });
    await chamar(N.env, "GET", "/api/expedicao?fase=expedicao");
    const bloq = await chamar(N.env, "POST", E, { fase: "fiscal", status: "aguardando" });
    ok(en.status === 200 && sal("expedicao", "normal") === total - 5 && bloq.status === 409, "Expedição fica bloqueada com 5 em retrabalho (" + en.status + "/" + bloq.status + ")");

    let nreq = 0;
    const mv = (id, corpo, cab) => chamar(N.env, "POST", R + "/" + encodeURIComponent(id) + "/mover", corpo, cab || { "x-req-id": "mv" + ++nreq }); // a tela sempre manda um id por clique
    const v3 = await mv(d1, { de: "costura", romaneio_id: rom1.romaneio_id, para: "revisao", qtd: 3 }, { "x-req-id": "v3" });
    const v3b = await mv(d1, { de: "costura", romaneio_id: rom1.romaneio_id, para: "revisao", qtd: 3 }, { "x-req-id": "v3" });
    const demais = await mv(d1, { de: "costura", romaneio_id: rom1.romaneio_id, para: "revisao", qtd: 3 });
    ok(v3.status === 200 && v3b.json.duplicado && demais.status === 409 && sal("revisao", "normal") === 3 && !q(db, "SELECT retornou r FROM romaneios_costura WHERE pedido_id=?", rom1.romaneio_id)[0].r, "retorno parcial 3 de 5 (repetir não duplica; pedir demais recusa); romaneio ainda aberto");
    const rs2 = await Promise.all(["a", "b"].map((k) => mv(d1, { de: "costura", romaneio_id: rom1.romaneio_id, para: "revisao", qtd: 2 }, { "x-req-id": "v2" + k })));
    ok(rs2.filter((r) => r.status === 200).length === 1 && sal("revisao", "normal") === 5 && sal("costura", "retrabalho") === 0 && q(db, "SELECT retornou r FROM romaneios_costura WHERE pedido_id=?", rom1.romaneio_id)[0].r === 1 && soma(db, P4) === base, "duas telas devolvendo as 2 últimas: só uma vale; romaneio fecha");

    // retrabalho repetido, sem remuneração e pendente
    const d2 = (await marcar({ qtd: 2, setor_responsavel: "tecelagem", destino: "tecelagem" }, { "x-req-id": "d2" })).json.id;
    const volta = await mv(d2, { de: "tecelagem", para: "tecelagem", qtd: 2 });
    const sem = await mv(d2, { de: "tecelagem", para: "costura", qtd: 1, costureira: "Joana", remuneracao: "sem" }, { "x-req-id": "s1" });
    const pend = await mv(d2, { de: "tecelagem", para: "costura", qtd: 1, costureira: "Joana", remuneracao: "pendente" }, { "x-req-id": "s2" });
    const valorDe = (r) => q(db, "SELECT total_valor v FROM romaneios_costura WHERE pedido_id=?", r.json.romaneio_id)[0].v;
    ok(volta.status === 400 && sem.status === 200 && pend.status === 200 && valorDe(sem) === 0 && valorDe(pend) === 0 && sal("costura", "retrabalho") === 2 && soma(db, P4) === base, "mesma peça em novo retrabalho; sem remuneração e pendente saem a R$ 0,00 sem duplicar peça");
    const PG = (r) => R + "/romaneio/" + encodeURIComponent(r.json.romaneio_id) + "/pagamento";
    admin(0);
    const nd = await chamar(N.env, "POST", PG(pend), { remuneracao: "sem" });
    admin(1);
    const dec = await chamar(N.env, "POST", PG(pend), { remuneracao: "remunerado", valor_unit: "2,5" });
    const dec2 = await chamar(N.env, "POST", PG(pend), { remuneracao: "sem" });
    ok(nd.status === 403 && dec.status === 200 && valorDe(pend) === 2.5 && dec2.status === 409 && originais() === antesOrig, "só o administrador decide o pendente, uma vez (R$ " + valorDe(pend) + "); originais intactos");
    await mv(d2, { de: "costura", romaneio_id: sem.json.romaneio_id, para: "revisao", qtd: 1 });
    await mv(d2, { de: "costura", romaneio_id: pend.json.romaneio_id, para: "revisao", qtd: 1 });
    ok(sal("revisao", "normal") === 5 && sal("costura", "retrabalho") === 0, "as duas voltam para a Revisão");

    // perda com código de barras → reposição
    const linhaCods = [];
    {
      const meus = q(db, "SELECT chave FROM saldo_producao WHERE pedido_id=? AND chave=?", P4, ch).length;
      for (const p of conf) {
        if (linhaCods.length >= 2 || !meus) break;
        const t = await chamar(N.env, "POST", R, { pedido_id: P4, parte: pt, chave: ch, qtd: 1, motivo: "sonda", setor_responsavel: "corte", destino: "corte", codigos: [p.codigo] }, { "x-req-id": "s-" + p.codigo });
        if (t.status === 200) linhaCods.push({ cod: p.codigo, id: t.json.id });
      }
    }
    ok(linhaCods.length === 2, "defeito aceita o código da peça e recusa código de outra linha");
    const [A1, A2] = linhaCods;
    const dupCod = await chamar(N.env, "POST", R, { pedido_id: P4, parte: pt, chave: ch, qtd: 1, motivo: "x", setor_responsavel: "corte", destino: "corte", codigos: [A1.cod] });
    const bip = await chamar(N.env, "POST", C + "/conferencia-bipar", { codigo: A1.cod, fase: "expedicao" });
    ok(dupCod.status === 409 && bip.json.status !== "ok" && /retrabalho/.test(bip.json.dica || ""), "código em retrabalho não repete e não bipa na Expedição");
    const perda = (id, corpo, cab) => chamar(N.env, "POST", R + "/" + encodeURIComponent(id) + "/perda", corpo, cab);
    admin(0);
    const pn = await perda(A1.id, { de: "corte", qtd: 1, motivo: "rasgou" });
    admin(1);
    const p1 = await perda(A1.id, { de: "corte", qtd: 1, motivo: "rasgou" }, { "x-req-id": "pd1" });
    const p1b = await perda(A1.id, { de: "corte", qtd: 1, motivo: "rasgou" }, { "x-req-id": "pd1" });
    const novo = q(db, "SELECT substituto s FROM defeito_peca WHERE defeito_id=? AND codigo=?", A1.id, A1.cod)[0]?.s;
    const nCod = q(db, "SELECT COUNT(*) n, COUNT(DISTINCT codigo) u FROM peca_codigo WHERE pedido_id=?", P4)[0];
    ok(pn.status === 403 && p1.status === 200 && p1b.json.duplicado && novo && novo !== A1.cod && nCod.n === total && nCod.u === total && !q(db, "SELECT 1 FROM peca_codigo WHERE codigo=?", A1.cod).length && soma(db, P4) === base, "perda definitiva: código " + A1.cod + " deixa de valer, nasce " + novo + "; continuam " + total + " peças e códigos");
    await chamar(N.env, "GET", C + "/conferencia?fase=expedicao&regerar=1");
    ok(!q(db, "SELECT 1 FROM peca_codigo WHERE codigo=?", A1.cod).length && q(db, "SELECT 1 FROM peca_codigo WHERE codigo=?", novo).length === 1, "'Refazer códigos' não ressuscita o código perdido");
    const pula = await mv(A1.id, { de: "tecelagem", reposicao: 1, para: "revisao", qtd: 1 });
    const passos = [];
    passos.push(await mv(A1.id, { de: "tecelagem", reposicao: 1, para: "passadoria", qtd: 1 }));
    passos.push(await mv(A1.id, { de: "passadoria", reposicao: 1, para: "corte", qtd: 1 }));
    const rc = await mv(A1.id, { de: "corte", reposicao: 1, para: "costura", qtd: 1, costureira: "Maria", remuneracao: "remunerado" });
    passos.push(rc);
    ok(pula.status === 409 && passos.every((r) => r.status === 200), "reposição passa por todos os setores (não pula): " + passos.map((r) => r.status).join("/"));
    // perda dentro da costura: o romaneio fecha sem alterar valor sozinho
    const antesV = valorDe(rc);
    const p2 = await perda(A1.id, { de: "costura", romaneio_id: rc.json.romaneio_id, reposicao: 1, qtd: 1, motivo: "manchou" });
    const rr = q(db, "SELECT r.perdidas p, m.retornou r, m.total_valor v FROM retrabalho_romaneio r JOIN romaneios_costura m ON m.pedido_id=r.romaneio_id WHERE r.romaneio_id=?", rc.json.romaneio_id)[0];
    ok(p2.status === 200 && rr.p === 1 && rr.r === 0 && rr.v === antesV && q(db, "SELECT COUNT(*) n FROM analise_pagamento WHERE romaneio_id=? AND estado='pendente'", rc.json.romaneio_id)[0].n === 1 && soma(db, P4) === base, "perda na costureira (tudo do romaneio): nada é pago nem alterado sozinho, vai para análise; total " + soma(db, P4));
    await mv(A1.id, { de: "tecelagem", reposicao: 1, para: "passadoria", qtd: 1 });
    await mv(A1.id, { de: "passadoria", reposicao: 1, para: "corte", qtd: 1 });
    const rc2 = await mv(A1.id, { de: "corte", reposicao: 1, para: "costura", qtd: 1, costureira: "Joana", remuneracao: "sem" });
    const fimR = await mv(A1.id, { de: "costura", romaneio_id: rc2.json.romaneio_id, reposicao: 1, para: "revisao", qtd: 1 });
    await mv(A2.id, { de: "corte", para: "revisao", qtd: 1 });
    ok(fimR.status === 200 && q(db, "SELECT COALESCE(SUM(qtd),0) n FROM saldo_producao WHERE pedido_id=? AND situacao='retrabalho'", P4)[0].n === 0 && q(db, "SELECT COALESCE(SUM(qtd),0) n FROM defeito_saldo")[0].n === 0 && soma(db, P4) === base, "reposição chega à Revisão; nada fica em retrabalho");

    db.prepare("UPDATE config SET valor='0' WHERE chave='parcial_v2'").run();
    const off = await marcar({});
    db.prepare("UPDATE config SET valor='1' WHERE chave='parcial_v2'").run();
    ok(off.status === 409, "chave desligada bloqueia defeito e retrabalho");

    // CANCELAMENTO de entrega parcial
    console.log("\n== 17. Cancelar entrega parcial");
    const bipar = async (n) => { let k = 0; for (const p of q(db, "SELECT codigo FROM peca_codigo WHERE pedido_id=? AND bipado_em IS NULL ORDER BY seq", P4)) { if (k >= n) break; const b = await chamar(N.env, "POST", C + "/conferencia-bipar", { codigo: p.codigo, fase: "expedicao" }); if (b.json.status === "ok") k++; } return k; };
    const parc = async () => { const st = (await chamar(N.env, "GET", E + "/parcial")).json; return (await chamar(N.env, "POST", E + "/parcial", { motivo: "cliente pediu", pecas: st.bipadas_prontas })).json; };
    const cancelar = (seq, corpo) => chamar(N.env, "POST", E + "/parcial/" + seq + "/cancelar", corpo || { motivo: "cliente desistiu" });
    const fora = () => sal("expedicao", "expedido");
    await bipar(20);
    const e1 = await parc();
    ok(e1.pecas === 20 && fora() === 20, "entrega parcial de 20");
    admin(0);
    const cn = await cancelar(1);
    admin(1);
    const cm = await cancelar(1, { motivo: "" });
    db.exec("CREATE TRIGGER falha17 BEFORE INSERT ON producao_eventos BEGIN SELECT RAISE(ABORT,'falha de teste'); END");
    const cf = await cancelar(1);
    db.exec("DROP TRIGGER falha17");
    ok(cn.status === 403 && cm.status === 400 && cf.status === 409 && fora() === 20, "sem permissão, sem motivo ou com falha: nada muda");
    const cs = await Promise.all([1, 2, 3].map(() => cancelar(1)));
    ok(cs.every((r) => r.status === 200) && cs.filter((r) => !r.json.duplicado).length === 1 && fora() === 0 && sal("expedicao", "normal") === total - 5 && soma(db, P4) === base && q(db, "SELECT COUNT(*) n FROM entrega_cancelamento")[0].n === 1 && q(db, "SELECT COUNT(*) n FROM entrega_parcial_peca WHERE pedido_id=?", P4)[0].n === 0, "cancelar (3 cliques): as 20 voltam uma vez só; histórico guardado");
    const e2 = await parc();
    ok(e2.seq === 2 && e2.pecas === 20, "as mesmas peças podem sair de novo (entrega 2)");
    await chamar(N.env, "POST", "/api/expedicao/" + encodeURIComponent(e2.id), { nf_numero: "222" });
    const cnf = await cancelar(2);
    ok(cnf.status === 409 && cnf.json.error === "com_documento" && fora() === 20, "com nota fiscal não cancela");
    await bipar(10);
    const e3 = await parc();
    // aprova o que voltou do retrabalho, bipa tudo e fecha o pedido
    await revisarJa();
    const falta = q(db, "SELECT chave, SUM(qtd) qtd FROM saldo_producao WHERE pedido_id=? AND setor='revisao' AND qtd>0 GROUP BY chave", P4);
    const ap = await chamar(N.env, "POST", `/api/producao/${P4}/${pt}/revisar`, { linhas: falta, enviar: true }, { "x-req-id": "ap2" });
    await bipar(9999);
    const fim = await chamar(N.env, "POST", E, { fase: "fiscal", status: "aguardando" });
    ok(ap.status === 200 && fim.status === 200 && fora() === total, "depois dos retrabalhos o pedido fecha com as " + total + " (" + ap.status + "/" + fim.status + " " + (fim.json.msg || "") + ")");
    const c3 = await cancelar(3);
    const fase = () => q(db, "SELECT fase FROM expedicao WHERE pedido_id=?", P4)[0].fase;
    ok(c3.status === 200 && fase() === "expedicao" && fora() === 20 && sal("expedicao", "normal") === total - 20 && soma(db, P4) === base, "restante já no Fiscal sem nota: cancelar traz o pedido de volta à Expedição (fora só a entrega com nota: " + fora() + ")");
    const um = q(db, "SELECT codigo FROM peca_codigo WHERE pedido_id=? AND bipado_em IS NOT NULL AND codigo NOT IN (SELECT codigo FROM entrega_parcial_peca) ORDER BY seq DESC LIMIT 1", P4)[0].codigo;
    await chamar(N.env, "POST", C + "/conferencia-desbipar", { codigo: um, fase: "expedicao" });
    const e4 = await parc();
    await chamar(N.env, "POST", C + "/conferencia-bipar", { codigo: um, fase: "expedicao" });
    await chamar(N.env, "POST", E, { fase: "fiscal", status: "aguardando" });
    await chamar(N.env, "POST", E, { nf_numero: "999" });
    const c4 = await cancelar(e4.seq);
    ok(fase() === "fiscal" && c4.status === 409 && c4.json.error === "restante_com_documento", "restante com nota fiscal: não cancela");
  }

  {
  console.log("\n== 19. Arquitetura central: entrada automática, travas e telas pelo livro");
  {
    // tudo o que as seções anteriores movimentaram deixou as telas iguais ao livro?
    await chamar(N.env, "GET", "/api/producao?setor=corte");
    ok(q(N.db, "SELECT COUNT(*) n FROM livro_ajuste")[0].n === 0, "depois de todos os cenários, nenhuma tela precisou ser ajustada: " + JSON.stringify(q(N.db, "SELECT livro,telas FROM livro_ajuste LIMIT 3")));
  }
  const A = abrir("arq"), db = A.db;
  db.prepare("INSERT OR REPLACE INTO config (chave,valor) VALUES ('parcial_v2','1')").run();
  const doador = q(db, "SELECT * FROM pedidos WHERE numero_erp='C1001'")[0];
  const inserir = (t, o) => db.prepare(`INSERT INTO ${t} (${Object.keys(o).join(",")}) VALUES (${Object.keys(o).map(() => "?").join(",")})`).run(...Object.values(o));
  const itensDoador = q(db, "SELECT * FROM pedido_itens WHERE pedido_id=?", doador.id);
  const totalDoador = q(db, "SELECT pecas FROM producao WHERE pedido_id=? AND parte='parte-unica'", doador.id)[0].pecas;
  const novo = (id, over = {}) => {
    inserir("pedidos", { ...doador, id, numero_erp: id, codigo_pai: null, reposicao: 0, status: "novo", bloqueado: 1, ...over });
    for (const i of itensDoador) inserir("pedido_itens", { ...i, id: id + i.id, pedido_id: id });
    inserir("producao", { pedido_id: id, parte: "parte-unica", pecas: totalDoador, resumo: "teste", bloqueado: 1 });
    return id;
  };
  const noLivro = (id) => q(db, "SELECT COALESCE(SUM(qtd),0) n FROM saldo_producao WHERE pedido_id=?", id)[0].n;
  const movs = (id) => q(db, "SELECT COUNT(*) n FROM mov_producao WHERE pedido_id=?", id)[0].n;
  const liberar = (id) => chamar(A.env, "POST", `/api/pedidos/${id}/liberar`, {});
  const quadro = (s) => chamar(A.env, "GET", "/api/producao?setor=" + s);

  const N1 = novo("T-NOVO"), S1 = novo("T-SYNTECH", { erp_integracao: 1 }), RE = novo("T-REPOS", { reposicao: 1 }), EX = novo("T-EXPL", { numero_erp: "901, 902", codigo_pai: "999" }), PR = novo("T-PRESO");
  await quadro("tecelagem");
  ok(noLivro(N1) === 0, "pedido ainda retido no PCP não entra no livro");
  const l1 = await liberar(N1);
  const entrou = noLivro(N1), nm = movs(N1);
  await liberar(N1); await quadro("tecelagem"); await Promise.all([quadro("tecelagem"), liberar(N1)]);
  ok(l1.status === 200 && entrou === totalDoador && noLivro(N1) === totalDoador && movs(N1) === nm, `liberado pelo PCP entra uma única vez (${entrou} peças, repetir não duplica)`);
  await liberar(S1); await liberar(RE); await liberar(EX);
  ok(noLivro(S1) === totalDoador && noLivro(RE) === 0 && noLivro(EX) === totalDoador, "pedido do Syntech e explosão entram; reposição fica inteira na rotina antiga");
  db.prepare("UPDATE config SET valor='0' WHERE chave='parcial_v2'").run();
  await liberar(PR);
  ok(noLivro(PR) === 0, "com a chave desligada ninguém entra no livro");
  db.prepare("UPDATE config SET valor='1' WHERE chave='parcial_v2'").run();

  // travas
  const itensCorpo = (mais) => q(db, "SELECT * FROM pedido_itens WHERE pedido_id=?", N1).map((i, n) => ({ ...i, qtd: i.qtd + (n === 0 ? mais : 0) }));
  const antesItens = JSON.stringify(q(db, "SELECT * FROM pedido_itens WHERE pedido_id=? ORDER BY id", N1));
  const e1 = await chamar(A.env, "PUT", "/api/pedidos/" + N1, { cliente_nome: doador.cliente_nome, reposicao: true, itens: itensCorpo(0) });
  const e2 = await chamar(A.env, "PUT", "/api/pedidos/" + N1, { cliente_nome: doador.cliente_nome, observacao: "nova", itens: itensCorpo(0) });
  ok(e1.status === 409 && e2.status === 200 && JSON.stringify(q(db, "SELECT * FROM pedido_itens WHERE pedido_id=? ORDER BY id", N1)) === antesItens && q(db, "SELECT observacao o FROM pedidos WHERE id=?", N1)[0].o === "nova",
    "editar: não vira reposição, cabeçalho continua editável (" + e1.status + "/" + e2.status + ")");
  const barra = (sql) => { try { db.prepare(sql).run(N1); return false; } catch (e) { return String(e).includes("no_livro_de_saldos"); } };
  ok(barra("DELETE FROM producao WHERE pedido_id=?") && barra("DELETE FROM pedidos WHERE id=?") && barra("DELETE FROM pedido_itens WHERE pedido_id=?") && barra("UPDATE pedido_itens SET qtd=qtd+1 WHERE pedido_id=?") && barra("UPDATE producao SET setor='costura' WHERE pedido_id=?") && noLivro(N1) === totalDoador,
    "excluir, apagar card/itens e jogar o card para setor sem peça são barrados na própria base");

  db.prepare("INSERT INTO producao_pecas (pedido_id,parte,setor,pecas,status) VALUES (?,'parte-unica','costura',9,'aguardando')").run(N1);
  await quadro("tecelagem");
  ok(q(db, "SELECT COUNT(*) n FROM producao_pecas WHERE pedido_id=? AND setor='costura'", N1)[0].n === 0 && q(db, "SELECT pecas p FROM producao WHERE pedido_id=?", N1)[0].p === totalDoador && q(db, "SELECT COUNT(*) n FROM livro_ajuste WHERE pedido_id=?", N1)[0].n === 1,
    "tela adulterada é refeita pelo livro e o ajuste fica registrado");

  db.exec("DELETE FROM livro_ajuste"); // o ajuste acima foi provocado pelo próprio teste
  console.log("\n== 20. Desfazer perda, perda na Expedição e pagamento");
  const R = "/api/retrabalho", U = `/api/producao/${N1}/parte-unica`;
  const P = (url, corpo, k) => chamar(A.env, "POST", url, corpo || {}, k ? { "x-req-id": k } : {});
  const sal = (setor, ch) => q(db, "SELECT COALESCE(SUM(qtd),0) n FROM saldo_producao WHERE pedido_id=? AND setor=? AND situacao IN ('normal','revisado')" + (ch ? " AND chave=?" : ""), ...[N1, setor, ...(ch ? [ch] : [])])[0].n;
  const rt = () => q(db, "SELECT COALESCE(SUM(qtd),0) n FROM saldo_producao WHERE pedido_id=? AND situacao='retrabalho'", N1)[0].n;
  const foto = () => JSON.stringify([q(db, "SELECT chave,setor,situacao,qtd FROM saldo_producao WHERE pedido_id=? AND qtd>0 ORDER BY 1,2,3", N1), q(db, "SELECT setor,pecas FROM producao_pecas WHERE pedido_id=? ORDER BY 1", N1), q(db, "SELECT setor,pecas FROM producao WHERE pedido_id=?", N1)]);
  const ch = q(db, "SELECT chave FROM saldo_producao WHERE pedido_id=? ORDER BY qtd DESC, chave LIMIT 1", N1)[0].chave;
  const qch = sal("tecelagem", ch);
  await P(U, { status: "fazendo", operador: "Ana" }); await P(U, { setor: "passadoria" }, "a1");
  await P(U, { status: "fazendo", operador: "Ana" }); const mv = await P(U, { setor: "corte" }, "a2");
  await P(U, { status: "fazendo", operador: "Ana" }); await P(U, { status: "pronto" });
  ok(mv.status === 200 && sal("corte") === totalDoador, "pedido novo anda pelo livro até o Corte");
  const perda = (setor, qtd, extra, k) => P(R + "/perda-setor", { pedido_id: N1, parte: "parte-unica", chave: ch, setor, qtd, motivo: "sumiu", responsavel: "Fulano", ...extra }, k);
  const cancelar = (id) => P(`${R}/${encodeURIComponent(id)}/cancelar`, { motivo: "lançado errado" });

  const f0 = foto();
  const p1 = await perda("corte", 2, {}, "u1");
  const c1 = await cancelar(p1.json.id), c1b = await cancelar(p1.json.id);
  ok(p1.status === 200 && c1.status === 200 && c1b.json.duplicado && foto() === f0 && rt() === 0, "perda desfeita: peças voltam ao Corte e o histórico fica");
  ok(q(db, "SELECT COUNT(*) n FROM mov_producao WHERE pedido_id=? AND origem IN ('perda','perda_desfeita')", N1)[0].n === 2 && q(db, "SELECT cancelado_em c FROM defeito WHERE id=?", p1.json.id)[0].c, "os dois movimentos (perda e desfazer) ficam registrados");
  const p2 = await perda("corte", 2, {}, "u2");
  const andar = await P(`${R}/${encodeURIComponent(p2.json.id)}/mover`, { de: "tecelagem", reposicao: 1, qtd: 1, para: "passadoria" }, "u3");
  const f2 = foto();
  const c2 = await cancelar(p2.json.id);
  ok(andar.status === 200 && c2.status === 409 && c2.json.error === "reposicao_andou" && foto() === f2, "reposição já iniciada: não desfaz sozinho e nada muda (" + c2.json.msg + ")");

  // costureira
  const env1 = await P(U + "/enviar-costura", { costureira: "Maria", linhas: [{ chave: ch, qtd: 6 }] }, "u4");
  const rom = env1.json.romaneio_id;
  const romR = (id = rom) => q(db, "SELECT total_valor v, retornou r, excluido e FROM romaneios_costura WHERE pedido_id=?", id)[0];
  const f3 = foto();
  const p3 = await perda("costura", 2, { romaneio_id: rom }, "u5");
  const c3 = await cancelar(p3.json.id);
  ok(env1.status === 200 && p3.status === 200 && c3.status === 200 && foto() === f3 && q(db, "SELECT SUM(qtd_perdida) n FROM costura_lote_linha")[0].n === 0 && q(db, "SELECT estado e FROM analise_pagamento")[0].e === "cancelada" && !romR().r,
    "perda na costureira desfeita: a peça volta a ser esperada e a análise perde o efeito");
  const p4 = await perda("costura", 1, { romaneio_id: rom }, "u6");
  const an = q(db, "SELECT id, valor FROM analise_pagamento WHERE estado='pendente'")[0];
  const dc = await P(`${R}/analises/${encodeURIComponent(an.id)}/decidir`, { decisao: "desconto", valor: an.valor });
  const c4 = await cancelar(p4.json.id);
  ok(dc.status === 200 && c4.status === 409 && c4.json.error === "pagamento", "com desconto já lançado a perda não é desfeita sozinha");

  const pg = (ids) => P("/api/romaneios/pagamentos/marcar", { tipo: "costura", ids });
  const antes = await pg([rom]);
  const ret = await P(`/api/producao/romaneio-lote/${encodeURIComponent(rom)}/retorno`, { todas: true }, "u7");
  const m1 = await pg([rom]), m2 = await pg([rom]);
  const exc = await chamar(A.env, "POST", `/api/romaneios/emitido/costura/${encodeURIComponent(rom)}/excluir`, { excluido: true });
  ok(antes.json.marcados === 0 && ret.status === 200 && m1.json.marcados === 1 && m2.json.marcados === 0 && exc.status === 409, "só marca como pago o serviço que voltou, uma vez; pago não pode ser excluído");
  const mes = q(db, "SELECT substr(data_saida,1,7) m FROM romaneios_costura WHERE pedido_id=?", rom)[0].m;
  const res = async () => (await chamar(A.env, "GET", `/api/romaneios/pagamento?tipo=costura&mes=${mes}&costureira=Maria`)).json.grupos[0];
  const g1 = await res();
  ok(g1.romaneios.find((x) => x.pedido_id === rom).pagamento === "pago" && g1.pagoValor === romR().v, "relatório mostra pago e desconta do que falta (falta " + g1.faltaPagar + ")");
  const reg = q(db, "SELECT id FROM romaneio_pagamento")[0].id;
  const semM = await P("/api/romaneios/pagamentos/desfazer", { id: reg }), df = await P("/api/romaneios/pagamentos/desfazer", { id: reg, motivo: "marcado errado" });
  db.prepare("UPDATE config SET valor='2999-01-01' WHERE chave='pagamento_controle_desde'").run();
  const g2 = await res();
  ok(semM.status === 400 && df.json.ok && q(db, "SELECT COUNT(*) n FROM romaneio_pagamento")[0].n === 1 && g2.romaneios.find((x) => x.pedido_id === rom).pagamento === "sem_informacao", "desfazer guarda o registro; romaneio anterior ao controle aparece 'sem informação'");

  // Revisão → Expedição, perda e conserto lá
  await P(U + "@revisao", { status: "fazendo", operador: "Ray" });
  const naRev = q(db, "SELECT chave, SUM(qtd) q FROM saldo_producao WHERE pedido_id=? AND setor='revisao' AND situacao='normal' GROUP BY chave", N1);
  const rv = await P(U + "/revisar", { linhas: naRev.map((l) => ({ chave: l.chave, qtd: l.q })), enviar: true }, "u8");
  const exp0 = sal("expedicao", ch);
  ok(rv.status === 200 && exp0 === 5, "o que voltou da costureira foi revisado e está na Expedição (" + exp0 + ")");
  const f4 = foto();
  const x1 = await perda("expedicao", 1, {}, "u9");
  ok(x1.status === 200 && sal("expedicao", ch) === exp0 - 1 && rt() >= 1, "perda na Expedição: sai do que pode ser enviado e vira reposição");
  const x1c = await cancelar(x1.json.id);
  ok(x1c.status === 200 && foto() === f4, "perda na Expedição desfeita");
  const con = await P(R, { origem: "expedicao", pedido_id: N1, parte: "parte-unica", chave: ch, qtd: 1, motivo: "manchada", setor_responsavel: "expedicao", destino: "passadoria" }, "u10");
  ok(con.status === 200 && sal("expedicao", ch) === exp0 - 1, "dano na Expedição vai para conserto (" + con.status + " " + (con.json.msg || "") + ")");
  const conc = await cancelar(con.json.id);
  ok(conc.status === 200 && foto() === f4, "conserto marcado por engano volta para a Expedição");
  db.prepare("INSERT OR REPLACE INTO expedicao (pedido_id, fase, status, nf_numero) VALUES (?,'fiscal','aguardando','123')").run(N1);
  const x2 = await perda("expedicao", 1, {}, "u11");
  ok(x2.status === 409 && x2.json.error === "ja_com_documento", "com nota fiscal não aceita perda");
  db.prepare("DELETE FROM expedicao WHERE pedido_id=?").run(N1);
  await quadro("expedicao");
  ok(q(db, "SELECT COUNT(*) n FROM livro_ajuste WHERE pedido_id=?", N1)[0].n === 0, "no fluxo completo as telas ficaram iguais ao livro: " + JSON.stringify(q(db, "SELECT livro,telas FROM livro_ajuste WHERE pedido_id=?", N1)));

  console.log("\n== 21. Migração das peças que estão nas costureiras");
  {
    const M = abrir("mig-cost"), d = M.db;
    const cards = ["C1001", "C1004", "C1005"].map((n) => q(d, "SELECT pr.pedido_id id, pr.parte, pr.pecas FROM producao pr JOIN pedidos p ON p.id=pr.pedido_id WHERE p.numero_erp=?", n)[0]);
    for (const c of cards) { d.prepare("UPDATE producao SET setor='costura' WHERE pedido_id=?").run(c.id); d.prepare("DELETE FROM producao_pecas WHERE pedido_id=?").run(c.id); d.prepare("DELETE FROM romaneios_costura WHERE pedido_id LIKE ?").run(c.id + "%"); }
    const [ok1, semRom, difere] = cards;
    const rom = (c, n) => d.prepare("INSERT INTO romaneios_costura (pedido_id,numero,costureira,total_pecas,total_valor,data_saida) VALUES (?,?,'Maria',?,123.45,'2026-11-10')").run(c.id, "X", n);
    rom(ok1, ok1.pecas); rom(difere, difere.pecas + 3);
    const roms = () => JSON.stringify(q(d, "SELECT * FROM romaneios_costura ORDER BY pedido_id"));
    const antes = roms();
    const plano = await planejarMigracao(M.env);
    const inc = (c) => plano.inconsistencias.find((i) => i.pedido_id === c.id);
    ok(plano.lotes.some((l) => l.romaneio_id === ok1.id) && inc(semRom)?.motivo === "costura_conferir_manual" && inc(difere)?.motivo === "costura_conferir_manual" && !plano.linhas.some((l) => l.pedido_id === semRom.id || l.pedido_id === difere.id),
      "sem romaneio ou com quantidade diferente vai para conferência manual (não entra)");
    await executarMigracao(M.env, plano, "teste");
    await executarMigracao(M.env, await planejarMigracao(M.env), "teste");
    ok(roms() === antes && q(d, "SELECT COUNT(*) n FROM costura_lote WHERE romaneio_id=?", ok1.id)[0].n === 1 && q(d, "SELECT COALESCE(SUM(l.qtd),0) n FROM costura_lote_linha l JOIN costura_lote t ON t.id=l.lote_id WHERE t.romaneio_id=?", ok1.id)[0].n === ok1.pecas,
      "o romaneio existente é aproveitado: nenhum romaneio ou valor novo, e rodar duas vezes não duplica");
    d.prepare("INSERT OR REPLACE INTO config (chave,valor) VALUES ('parcial_v2','1')").run();
    const linha = q(d, "SELECT l.chave, l.qtd FROM costura_lote_linha l JOIN costura_lote t ON t.id=l.lote_id WHERE t.romaneio_id=? LIMIT 1", ok1.id)[0];
    const r1 = await chamar(M.env, "POST", `/api/producao/romaneio-lote/${encodeURIComponent(ok1.id)}/retorno`, { linhas: [{ chave: linha.chave, qtd: 1 }] }, { "x-req-id": "m1" });
    const r2 = await chamar(M.env, "POST", `/api/producao/romaneio-lote/${encodeURIComponent(ok1.id)}/retorno`, { todas: true }, { "x-req-id": "m2" });
    const fim = q(d, "SELECT retornou r, total_valor v, COUNT(*) n FROM romaneios_costura WHERE pedido_id=?", ok1.id)[0];
    ok(r1.status === 200 && r2.status === 200 && fim.r === 1 && fim.v === 123.45 && fim.n === 1, "retorno parcial e total funcionam no romaneio antigo, mesmo valor (" + r1.status + "/" + r2.status + ")");
  }
  }

  {
    console.log("\n== 22. Voltar etapa");
    const V = abrir("volta"), db = V.db;
    db.prepare("INSERT OR REPLACE INTO config (chave,valor) VALUES ('parcial_v2','1')").run();
    const doador = q(db, "SELECT * FROM pedidos WHERE numero_erp='C1001'")[0];
    const inserir = (t, o) => db.prepare(`INSERT INTO ${t} (${Object.keys(o).join(",")}) VALUES (${Object.keys(o).map(() => "?").join(",")})`).run(...Object.values(o));
    const itensDoador = q(db, "SELECT * FROM pedido_itens WHERE pedido_id=?", doador.id);
    const total = q(db, "SELECT pecas FROM producao WHERE pedido_id=? AND parte='parte-unica'", doador.id)[0].pecas;
    const novo = (id) => {
      inserir("pedidos", { ...doador, id, numero_erp: id, codigo_pai: null, reposicao: 0, status: "novo", bloqueado: 1 });
      for (const i of itensDoador) inserir("pedido_itens", { ...i, id: id + i.id, pedido_id: id });
      inserir("producao", { pedido_id: id, parte: "parte-unica", pecas: total, resumo: "teste", bloqueado: 1 });
      return id;
    };
    const P = (url, corpo, k) => chamar(V.env, "POST", url, corpo || {}, k ? { "x-req-id": k } : {});
    const N = novo("T-VOLTA"), U = `/api/producao/${N}/parte-unica`;
    const sal = (setor, id = N) => q(db, "SELECT COALESCE(SUM(qtd),0) n FROM saldo_producao WHERE pedido_id=? AND setor=? AND situacao IN ('normal','revisado')", id, setor)[0].n;
    const ativo = (id = N) => q(db, "SELECT COALESCE(SUM(qtd),0) n FROM saldo_producao WHERE pedido_id=? AND situacao<>'cancelado'", id)[0].n;
    const card = (id = N) => q(db, "SELECT setor,pecas,status FROM producao WHERE pedido_id=?", id)[0];
    const ajustes = () => q(db, "SELECT pedido_id,livro,telas FROM livro_ajuste");
    const lista = async (setor) => (await chamar(V.env, "GET", "/api/voltar?setor=" + setor)).json.itens;
    const voltar = (id, motivo = "enviado por engano") => P("/api/voltar", { id, motivo });
    const op = async (setor, re) => (await lista(setor)).find((x) => x.pedido_id === N && re.test(x.oque));
    await P(`/api/pedidos/${N}/liberar`);
    ok(sal("tecelagem") === total, "preparo: pedido no livro (" + total + ")");

    await P(U, { status: "fazendo", operador: "Ana" }); await P(U, { setor: "passadoria" }, "v1");
    const o1 = await op("passadoria", /Tecelagem → Passadoria/);
    const semM = await voltar(o1.id, ""), d1 = await voltar(o1.id), d1b = await voltar(o1.id);
    await chamar(V.env, "GET", "/api/producao?setor=tecelagem");
    ok(semM.status === 400 && d1.status === 200 && d1b.json.duplicado && sal("tecelagem") === total && card().setor === "tecelagem" && ajustes().length === 0, "volta da Passadoria à Tecelagem, uma única vez, com motivo (" + d1.status + " " + (d1.json.msg || "") + ")");

    await P(U, { status: "fazendo", operador: "Ana" }); await P(U, { setor: "passadoria" }, "v2");
    await P(U, { status: "fazendo", operador: "Ana" }); await P(U, { setor: "corte" }, "v3");
    const velho = (await lista("passadoria")).find((x) => x.pedido_id === N && /Tecelagem →/.test(x.oque));
    const d2 = await voltar(velho.id);
    ok(d2.status === 409 && d2.json.error === "ja_andou" && sal("corte") === total, "não volta envio cujas peças já seguiram adiante");

    await P(U, { status: "fazendo", operador: "Ana" }); await P(U, { status: "pronto" });
    const e1 = await P(U + "/enviar-costura", { costureira: "Maria", todas: true }, "v4");
    const rom = e1.json.romaneio_id;
    const o3 = await op("costura", /Envio à costureira/);
    const d3 = await voltar(o3.id);
    const rr = () => q(db, "SELECT excluido,retornou,total_valor FROM romaneios_costura WHERE pedido_id=?", rom)[0];
    const semRet = await P(`/api/producao/romaneio-lote/${encodeURIComponent(rom)}/retorno`, { todas: true }, "v5");
    ok(d3.status === 200 && sal("corte") === total && sal("costura") === 0 && rr().excluido === 1 && card().setor === "corte" && card().status === "pronto" && semRet.status >= 400, "envio à costureira cancelado: romaneio excluído (guardado) e não aceita retorno (" + d3.status + " " + (d3.json.msg || "") + "/" + semRet.status + ")");

    const e2 = await P(U + "/enviar-costura", { costureira: "Rita", todas: true }, "v6");
    const rom2 = e2.json.romaneio_id;
    await P(`/api/producao/romaneio-lote/${encodeURIComponent(rom2)}/retorno`, { todas: true }, "v7");
    const r2 = () => q(db, "SELECT excluido,retornou FROM romaneios_costura WHERE pedido_id=?", rom2)[0];
    const o4 = await op("revisao", /Retorno/);
    const antesEnvio = (await lista("costura")).find((x) => x.pedido_id === N && /Envio à costureira/.test(x.oque));
    const d4a = await voltar(antesEnvio.id);
    const d4 = await voltar(o4.id);
    ok(d4a.status === 409 && d4.status === 200 && sal("costura") === total && r2().retornou === 0 && card().setor === "costura" && ajustes().length === 0, "retorno lançado errado volta: peças com a costureira e romaneio reaberto (" + d4.status + " " + (d4.json.msg || "") + ")");

    await P(`/api/producao/romaneio-lote/${encodeURIComponent(rom2)}/retorno`, { todas: true }, "v8");
    await P("/api/romaneios/pagamentos/marcar", { tipo: "costura", ids: [rom2] });
    const o5 = await op("revisao", /Retorno/);
    const d5 = await voltar(o5.id);
    ok(d5.status === 409 && d5.json.error === "pagamento" && r2().retornou === 1, "retorno de romaneio pago não volta");

    await P(U, { status: "fazendo", operador: "Ray" });
    const naRev = q(db, "SELECT chave, SUM(qtd) q FROM saldo_producao WHERE pedido_id=? AND setor='revisao' AND situacao='normal' GROUP BY chave", N);
    await P(U + "/revisar", { linhas: naRev.map((l) => ({ chave: l.chave, qtd: l.q })), enviar: true }, "v9");
    const o6 = await op("expedicao", /Revisão → Expedição/);
    db.prepare("INSERT OR REPLACE INTO expedicao (pedido_id, fase, status, nf_numero) VALUES (?,'fiscal','aguardando','9')").run(N);
    const nf = await voltar(o6.id);
    db.prepare("DELETE FROM expedicao WHERE pedido_id=?").run(N);
    db.prepare("UPDATE config SET valor='0' WHERE chave='parcial_v2'").run();
    const cong = await voltar(o6.id);
    db.prepare("UPDATE config SET valor='1' WHERE chave='parcial_v2'").run();
    const d6 = await voltar(o6.id);
    await chamar(V.env, "GET", "/api/producao?setor=revisao");
    ok(nf.status === 409 && cong.status === 409 && d6.status === 200 && sal("revisao") === total && sal("expedicao") === 0 && card().setor === "revisao" && ajustes().length === 0, "Expedição → Revisão; com nota ou chave desligada é recusado (" + d6.status + " " + (d6.json.msg || "") + ") " + JSON.stringify(ajustes()));

    console.log("\n== 23. Alterar e cancelar pedido que está no livro");
    const M = novo("T-MUDA");
    await P(`/api/pedidos/${M}/liberar`);
    await P(`/api/pedidos/${M}/codigos`, {});
    await garantirCodigos(V.env, M, false);
    const itens = () => q(db, "SELECT * FROM pedido_itens WHERE pedido_id=? ORDER BY produto,cor_grade,tamanho", M);
    const pecas = () => itens().reduce((s, i) => s + i.qtd, 0);
    const cods = () => q(db, "SELECT COUNT(*) n FROM peca_codigo WHERE pedido_id=? AND nivel='peca'", M)[0].n;
    const salvar = (mudar) => { const l = itens(); mudar(l); return chamar(V.env, "PUT", "/api/pedidos/" + M, { cliente_nome: doador.cliente_nome, itens: l }); };
    const alvo = itens().findIndex((i) => !i.kit && i.qtd >= 3);
    const c0 = card(M).pecas, p0 = pecas(), k0 = cods();
    const mais = await salvar((l) => { l[alvo].qtd += 5; });
    ok(mais.status === 200 && ativo(M) === c0 + 5 && sal("tecelagem", M) === c0 + 5 && card(M).pecas === c0 + 5 && pecas() === p0 + 5 && cods() === k0 + 5, `aumentar 5: entram na Tecelagem, card e etiquetas acompanham (${mais.status} ${mais.json.msg || ""} ${k0}->${cods()})`);

    const U2 = `/api/producao/${M}/parte-unica`;
    await P(U2, { status: "fazendo", operador: "Ana" }); await P(U2, { setor: "passadoria" }, "m1");
    const menos = await salvar((l) => { l[alvo].qtd -= 2; });
    ok(menos.status === 200 && ativo(M) === c0 + 3 && card(M).pecas === c0 + 3 && card(M).setor === "passadoria" && cods() === k0 + 3 && q(db, "SELECT SUM(qtd) n FROM saldo_producao WHERE pedido_id=? AND situacao='cancelado'", M)[0].n === 2, "diminuir 2: saem como canceladas, nada apagado (" + menos.status + " " + (menos.json.msg || "") + ")");
    await chamar(V.env, "GET", "/api/producao?setor=passadoria");
    ok(ajustes().length === 0, "telas iguais ao livro depois de alterar: " + JSON.stringify(ajustes()));

    await P(U2, { status: "fazendo", operador: "Ana" }); await P(U2, { setor: "corte" }, "m2");
    await P(U2, { status: "fazendo", operador: "Ana" }); await P(U2, { status: "pronto" });
    await P(U2 + "/enviar-costura", { costureira: "Maria", todas: true }, "m3");
    const foto = () => JSON.stringify([itens(), q(db, "SELECT * FROM saldo_producao WHERE pedido_id=? ORDER BY chave,setor,situacao", M), cods()]);
    const f = foto();
    const preso = await salvar((l) => { l[alvo].qtd -= 1; });
    const delPreso = await chamar(V.env, "DELETE", "/api/pedidos/" + M);
    ok(preso.status === 409 && preso.json.error === "peca_presa" && delPreso.status === 409 && foto() === f, "peça com a costureira não é tirada nem o pedido excluído (" + preso.json.msg + ")");

    const X = novo("T-CANCELA");
    await P(`/api/pedidos/${X}/liberar`);
    const nIt = q(db, "SELECT COUNT(*) n FROM pedido_itens WHERE pedido_id=?", X)[0].n;
    const del = await chamar(V.env, "DELETE", "/api/pedidos/" + X);
    await chamar(V.env, "GET", "/api/producao?setor=tecelagem"); await chamar(V.env, "GET", "/api/expedicao");
    ok(del.status === 200 && q(db, "SELECT status s FROM pedidos WHERE id=?", X)[0].s === "excluido" && ativo(X) === 0 && !card(X) && q(db, "SELECT COUNT(*) n FROM expedicao WHERE pedido_id=?", X)[0].n === 0 && q(db, "SELECT COUNT(*) n FROM pedido_itens WHERE pedido_id=?", X)[0].n === nIt && q(db, "SELECT COUNT(*) n FROM mov_producao WHERE pedido_id=?", X)[0].n > 0 && q(db, "SELECT COUNT(*) n FROM livro_liberacao")[0].n === 0, "excluir vira cancelamento: some das telas e o histórico fica (" + del.status + " " + (del.json.msg || "") + ")");
  }

  // tela antiga e congelamento
  const vel = await chamar(N.env, "POST", `/api/producao/${P4}/${pt}`, { setor: "corte" });
  ok(vel.status === 409, "voltar/mover por tela antiga é barrado (" + vel.status + ")");
  N.db.prepare("UPDATE config SET valor='0' WHERE chave='parcial_v2'").run();
  const cg = await chamar(N.env, "POST", `/api/producao/${P4}/${pt}/enviar-costura`, { costureira: "Rita", todas: true });
  ok(cg.status === 409 && cg.json.error === "livro_congelado", "chave desligada bloqueia o envio à costura (" + cg.json.error + ")");
  N.db.prepare("UPDATE config SET valor='1' WHERE chave='parcial_v2'").run();

  console.log("\n== 18. Perda em qualquer setor, análise de pagamento e defeito por engano");
  {
    const db = N.db;
    const R = "/api/retrabalho", PR = `/api/producao/${P4}/${pt}`;
    const admin = (v) => db.prepare("UPDATE usuarios SET admin=? WHERE id='t-adm'").run(v);
    const sal = (setor, sit, ch) => q(db, "SELECT COALESCE(SUM(qtd),0) n FROM saldo_producao WHERE pedido_id=? AND setor=? AND situacao=?" + (ch ? " AND chave=?" : ""), ...[P4, setor, sit, ...(ch ? [ch] : [])])[0].n;
    const linhas = q(db, "SELECT parte, chave, SUM(qtd) q FROM saldo_producao WHERE pedido_id=? GROUP BY parte, chave ORDER BY q DESC, chave", P4);
    const ch = linhas[0].chave, qch = linhas[0].q;
    for (const t of ["entrega_parcial", "entrega_parcial_peca", "expedicao", "mov_producao", "peca_codigo", "analise_pagamento", "defeito_evento", "retrabalho_romaneio", "saldo_producao", "producao_pecas", "producao_espera", "producao_envios", "costura_lote"]) {
      if (t === "costura_lote") db.prepare("DELETE FROM costura_lote_linha WHERE lote_id IN (SELECT id FROM costura_lote WHERE pedido_id=?)").run(P4);
      db.prepare("DELETE FROM " + t + " WHERE pedido_id=?").run(P4);
    }
    db.exec("DELETE FROM defeito_saldo; DELETE FROM defeito_peca; DELETE FROM defeito; DELETE FROM descontos");
    db.prepare("DELETE FROM romaneios_costura WHERE pedido_id LIKE ?").run(P4 + "%");
    const poe = (chave, setor, n) => db.prepare("INSERT INTO saldo_producao (pedido_id,parte,chave,setor,situacao,qtd) VALUES (?,?,?,?,'normal',?)").run(P4, pt, chave, setor, n);
    const ficha = (setor, n, st) => db.prepare("INSERT INTO producao_pecas (pedido_id,parte,setor,pecas,status) VALUES (?,?,?,?,?)").run(P4, pt, setor, n, st || "aguardando");
    poe(ch, "tecelagem", 3); poe(ch, "passadoria", 3); poe(ch, "corte", qch - 6);
    for (const l of linhas.slice(1)) poe(l.chave, "revisao", l.q);
    ficha("tecelagem", 3); ficha("passadoria", 3); ficha("corte", qch - 6, "pronto"); ficha("revisao", total - qch);
    db.prepare("UPDATE producao SET setor='corte', status='pronto', pecas=?, bloqueado=0, pausado_em=NULL WHERE pedido_id=? AND parte=?").run(total, P4, pt);
    const e1 = await chamar(N.env, "POST", PR + "/enviar-costura", { costureira: "Maria", linhas: [{ chave: ch, qtd: 6 }] }, { "x-req-id": "s18a" });
    const rom = e1.json.romaneio_id;
    ok(e1.status === 200 && rom && qch - 12 >= 2, "preparo: 3 na tecelagem, 3 na passadoria, 6 com Maria, " + (qch - 12) + " no corte");

    const perda = (setor, qtd, extra, cab) => chamar(N.env, "POST", R + "/perda-setor", { pedido_id: P4, parte: pt, chave: ch, setor, qtd, motivo: "sumiu", responsavel: "Fulano", ...extra }, cab);
    const nDef = () => q(db, "SELECT COUNT(*) n FROM defeito")[0].n;
    const totalCard = () => q(db, "SELECT pecas FROM producao WHERE pedido_id=? AND parte=?", P4, pt)[0].pecas;
    const fichaTot = () => q(db, "SELECT (SELECT COALESCE(SUM(pecas),0) FROM producao_pecas WHERE pedido_id=?1) + (SELECT COALESCE(SUM(pecas),0) FROM producao_espera WHERE pedido_id=?1) + (SELECT COALESCE(SUM(qtd),0) FROM saldo_producao WHERE pedido_id=?1 AND situacao='retrabalho') n", P4)[0].n;

    admin(0); const semAdm = await perda("corte", 1); admin(1);
    const semM = await perda("corte", 1, { motivo: "" }), semR = await perda("corte", 1, { responsavel: "" }), demais = await perda("tecelagem", 4);
    ok(semAdm.status === 403 && semM.status === 400 && semR.status === 400 && demais.status === 409 && nDef() === 0, "recusas: sem administrador, sem motivo, sem responsável, acima do que há no setor");
    db.exec("CREATE TRIGGER falha18 BEFORE INSERT ON defeito_evento BEGIN SELECT RAISE(ABORT,'falha de teste'); END");
    const falha = await perda("corte", 1);
    db.exec("DROP TRIGGER falha18");
    ok(falha.status === 409 && nDef() === 0 && sal("tecelagem", "retrabalho") === 0 && soma(db, P4) === base, "falha no meio da perda: nada é gravado");

    const t = await perda("tecelagem", 1, {}, { "x-req-id": "pt" }), t2 = await perda("tecelagem", 1, {}, { "x-req-id": "pt" });
    const pa = await perda("passadoria", 1, {}, { "x-req-id": "pp" }), co = await perda("corte", 1, {}, { "x-req-id": "pc" });
    ok(t.status === 200 && t2.json.duplicado && pa.status === 200 && co.status === 200 && nDef() === 3, "perda na Tecelagem, Passadoria e Corte; clique repetido não duplica");
    ok(sal("tecelagem", "normal", ch) === 2 && sal("passadoria", "normal", ch) === 2 && sal("corte", "normal", ch) === qch - 13 && sal("tecelagem", "retrabalho") === 3 && soma(db, P4) === base && totalCard() === total && fichaTot() === total,
      "3 peças saem dos setores e entram como reposição; o pedido continua com " + totalCard() + " peças");
    const juntas = await Promise.all(["x1", "x2"].map((k) => perda("passadoria", 2, {}, { "x-req-id": k })));
    ok(juntas.filter((r) => r.status === 200).length === 1 && sal("passadoria", "normal", ch) === 0 && soma(db, P4) === base, "duas pessoas dando perda das mesmas peças: só uma grava");

    const semRom = await perda("costura", 2);
    const valorRom = () => q(db, "SELECT total_valor v, retornou r, excluido e FROM romaneios_costura WHERE pedido_id=?", rom)[0];
    const v0 = valorRom().v;
    const cs = await perda("costura", 2, { romaneio_id: rom }, { "x-req-id": "pcs" });
    const an = () => q(db, "SELECT * FROM analise_pagamento ORDER BY rowid");
    ok(semRom.status === 400 && cs.status === 200 && cs.json.em_analise && an().length === 1 && an()[0].estado === "pendente" && an()[0].valor > 0 && valorRom().v === v0 && !valorRom().r,
      "perda na costureira: exige o romaneio, vai para análise e não mexe no pagamento");
    const exc = await chamar(N.env, "POST", `/api/producao/romaneio-lote/${encodeURIComponent(rom)}/retorno`, { linhas: [{ chave: ch, qtd: 5 }] }, { "x-req-id": "r5" });
    const ret = await chamar(N.env, "POST", `/api/producao/romaneio-lote/${encodeURIComponent(rom)}/retorno`, { todas: true }, { "x-req-id": "r4" });
    ok(exc.status === 409 && ret.status === 200 && ret.json.devolvidas === 4 && ret.json.completo && valorRom().r === 1 && valorRom().v === v0, "a perdida não é esperada: voltam 4, o romaneio é liberado com o valor intacto");

    const dec = (id, corpo) => chamar(N.env, "POST", R + "/analises/" + encodeURIComponent(id) + "/decidir", corpo);
    admin(0); const d0 = await dec(an()[0].id, { decisao: "manter" }); admin(1);
    const dm = await dec(an()[0].id, { decisao: "desconto", valor: 999999 });
    const d1 = await dec(an()[0].id, { decisao: "desconto", valor: an()[0].valor });
    const d2 = await dec(an()[0].id, { decisao: "manter" });
    const desc = q(db, "SELECT * FROM descontos");
    ok(d0.status === 403 && dm.status === 400 && d1.status === 200 && d2.status === 409 && desc.length === 1 && desc[0].pessoa === "Maria" && valorRom().v === v0 && an()[0].estado === "desconto",
      "administrador autoriza o desconto (lançado uma vez); o romaneio original não muda");

    // envio inteiro perdido: nada é liberado sozinho
    db.prepare("UPDATE producao_pecas SET status='pronto' WHERE pedido_id=? AND setor='corte'").run(P4);
    db.prepare("UPDATE producao SET setor='corte', status='pronto' WHERE pedido_id=? AND parte=?").run(P4, pt);
    const e2 = await chamar(N.env, "POST", PR + "/enviar-costura", { costureira: "Joana", linhas: [{ chave: ch, qtd: 2 }] }, { "x-req-id": "s18b" });
    const rom2 = e2.json.romaneio_id;
    const tudo = await perda("costura", 2, { romaneio_id: rom2 }, { "x-req-id": "pj" });
    const r2 = () => q(db, "SELECT retornou r, total_valor v FROM romaneios_costura WHERE pedido_id=?", rom2)[0];
    const parado = !r2().r && q(db, "SELECT status s FROM costura_lote WHERE romaneio_id=?", rom2)[0].s === "perdido";
    const km = await dec(an()[1].id, { decisao: "manter" });
    ok(tudo.status === 200 && parado && km.status === 200 && r2().r === 1 && q(db, "SELECT COUNT(*) n FROM descontos")[0].n === 1, "envio inteiro perdido só entra no pagamento se o administrador mantiver");

    // ── defeito marcado por engano ──
    const revisarJa = () => chamar(N.env, "POST", PR + (q(db, "SELECT setor FROM producao WHERE pedido_id=? AND parte=?", P4, pt)[0].setor === "revisao" ? "" : "@revisao"), { status: "fazendo", operador: "Ray" });
    const l1 = linhas[1].chave, q1 = linhas[1].q;
    await revisarJa();
    const rv = await chamar(N.env, "POST", PR + "/revisar", { linhas: [{ chave: l1, qtd: 3 }], enviar: false }, { "x-req-id": "rv18" });
    const marcar = (qtd, extra, id) => chamar(N.env, "POST", R, { pedido_id: P4, parte: pt, chave: l1, qtd, motivo: "furo", setor_responsavel: "costura", destino: "costura", costureira: "Maria", remuneracao: "remunerado", ...extra }, { "x-req-id": id });
    const cancela = (id, corpo = { motivo: "marcado errado" }) => chamar(N.env, "POST", R + "/" + encodeURIComponent(id) + "/cancelar", corpo);
    const antes = [sal("revisao", "normal", l1), sal("revisao", "revisado", l1), fichaTot()];
    const m1 = await marcar(q1, {}, "c1");
    const semM2 = await cancela(m1.json.id, {});
    const c1 = await cancela(m1.json.id), c1b = await cancela(m1.json.id);
    const romT = q(db, "SELECT m.excluido e, m.total_valor v, r.estorno_valor ev, r.estornado_em em FROM retrabalho_romaneio r JOIN romaneios_costura m ON m.pedido_id=r.romaneio_id WHERE r.defeito_id=?", m1.json.id)[0];
    ok(rv.status === 200 && m1.status === 200 && semM2.status === 400 && c1.json.cancelado && c1b.json.duplicado && sal("revisao", "normal", l1) === antes[0] && sal("revisao", "revisado", l1) === antes[1] && sal("costura", "retrabalho") === 0 && fichaTot() === antes[2] && soma(db, P4) === base && totalCard() === total,
      "cancelar defeito intocado devolve as peças como estavam (" + antes[0] + " a revisar, " + antes[1] + " revisadas)");
    ok(romT.e === 1 && romT.em && romT.ev > 0 && romT.v === romT.ev && q(db, "SELECT COUNT(*) n FROM defeito_evento WHERE defeito_id=? AND tipo IN ('defeito','cancelado')", m1.json.id)[0].n === 2,
      "retrabalho não pago é estornado e continua guardado (valor " + romT.ev + " e histórico)");

    const m2 = await marcar(2, {}, "c2");
    await chamar(N.env, "POST", R + "/" + encodeURIComponent(m2.json.id) + "/mover", { de: "costura", romaneio_id: m2.json.romaneio_id, para: "revisao", qtd: 2 }, { "x-req-id": "c2v" });
    const antesAn = an().length;
    const foto = () => JSON.stringify([q(db, "SELECT excluido, total_valor, retornou FROM romaneios_costura WHERE pedido_id=?", m2.json.romaneio_id), q(db, "SELECT chave, setor, situacao, qtd FROM saldo_producao WHERE pedido_id=? ORDER BY 1,2,3", P4)]);
    const f0 = foto();
    const c2 = await cancela(m2.json.id), c2b = await cancela(m2.json.id);
    ok(c2.status === 200 && c2.json.em_analise && !c2.json.cancelado && c2b.json.em_analise && an().length === antesAn + 1 && foto() === f0, "serviço já feito: nada muda sozinho, uma só análise para o administrador");

    const m3 = await marcar(2, { destino: "tecelagem" }, "c3");
    await chamar(N.env, "POST", R + "/" + encodeURIComponent(m3.json.id) + "/mover", { de: "tecelagem", para: "passadoria", qtd: 2 }, { "x-req-id": "c3m" });
    const c3 = await cancela(m3.json.id);
    ok(c3.status === 409 && c3.json.error === "ja_movimentado", "peças que já seguiram não são desfeitas");

    const op = await chamar(N.env, "GET", R + "/perda-opcoes?setor=revisao");
    ok(op.status === 200 && op.json.itens.some((i) => i.pedido_id === P4), "lista de peças disponíveis para perda no setor");
    db.prepare("UPDATE config SET valor='0' WHERE chave='parcial_v2'").run();
    const o1 = await perda("corte", 1), o2 = await cancela(m3.json.id);
    db.prepare("UPDATE config SET valor='1' WHERE chave='parcial_v2'").run();
    ok(o1.status === 409 && o2.status === 409, "chave desligada bloqueia perda e cancelamento");
  }

}
// ── 24) EXPLOSÃO: vários pedidos num agrupamento, um saldo só, separado por pedido original ──
console.log("\n== 24. Explosão no livro de saldos");
{
  const V = abrir("explosao"), db = V.db;
  db.prepare("INSERT OR REPLACE INTO config (chave,valor) VALUES ('parcial_v2','1')").run();
  const doador = q(db, "SELECT * FROM pedidos WHERE numero_erp='C1014'")[0];
  const inserir = (t, o) => db.prepare(`INSERT INTO ${t} (${Object.keys(o).join(",")}) VALUES (${Object.keys(o).map(() => "?").join(",")})`).run(...Object.values(o));
  const itensDoador = q(db, "SELECT * FROM pedido_itens WHERE pedido_id=?", doador.id);
  const porPedido = itensDoador.reduce((s, i) => s + i.qtd, 0);
  const nums = ["9001", "9002", "9003"];
  for (const n of nums) {
    inserir("pedidos", { ...doador, id: "X" + n, numero_erp: n, cliente_nome: "Cliente " + n, codigo_pai: null, reposicao: 0, status: "aguardando_explosao", erp_integracao: 1, bloqueado: 1 });
    for (const i of itensDoador) inserir("pedido_itens", { ...i, id: n + i.id, pedido_id: "X" + n });
  }
  const P = (url, corpo, k) => chamar(V.env, "POST", url, corpo || {}, k ? { "x-req-id": k } : {});
  const G = (url) => chamar(V.env, "GET", url);
  const r0 = await P("/api/integracao/aprovar-lote", { ids: nums.map((n) => "X" + n) });
  const E = r0.json.pedido_id;
  const guardados = q(db, "SELECT origem, cliente, itens_json FROM explosao_origem WHERE explosao_id=? ORDER BY origem", E);
  ok(r0.status === 200 && guardados.length === 3 && guardados.every((g) => JSON.parse(g.itens_json).length === itensDoador.length), "explosão criada e cada pedido original guardado como era (" + r0.status + " " + (r0.json.error || "") + ")");
  const lib = await P(`/api/pedidos/${E}/liberar`);
  const origemDe = "CASE WHEN instr(chave,'¦@')>0 THEN substr(chave, instr(chave,'¦@')+2) ELSE '' END";
  const porOrigem = (extra = "") => Object.fromEntries(q(db, `SELECT ${origemDe} o, SUM(qtd) q FROM saldo_producao WHERE pedido_id=? ${extra} GROUP BY o ORDER BY o`, E).map((x) => [x.o, x.q]));
  await G("/api/producao?setor=tecelagem");
  const total = soma(db, E);
  const po = porOrigem();
  ok(lib.status === 200 && total > 0 && nums.every((n) => po[n] === total / 3), "entra no livro uma vez, separada por pedido (" + total + " peças: " + JSON.stringify(po) + ")");
  await G("/api/producao?setor=tecelagem"); await G("/api/producao?setor=tecelagem");
  ok(soma(db, E) === total, "repetir a abertura da tela não duplica saldo");
  const partes = q(db, "SELECT parte, pecas FROM producao WHERE pedido_id=? ORDER BY parte", E);
  ok(partes.length === 2 && partes.reduce((s, p) => s + p.pecas, 0) === total, "P1 e P2 como cards separados, soma igual ao livro (" + JSON.stringify(partes) + ")");
  const sal = (setor, parte, sit = "normal") => q(db, "SELECT COALESCE(SUM(qtd),0) n FROM saldo_producao WHERE pedido_id=? AND setor=? AND situacao=?" + (parte ? " AND parte=?" : ""), ...[E, setor, sit, ...(parte ? [parte] : [])])[0].n;
  const nP = Object.fromEntries(partes.map((p) => [p.parte, p.pecas]));
  const U = (pt) => `/api/producao/${E}/${pt}`;

  // P1 anda sozinha; envio parcial por cor na P2 leva a cor de TODOS os pedidos, mantendo o dono
  await P(U("parte-1"), { status: "fazendo", operador: "Ana" });
  const a1 = await P(U("parte-1"), { setor: "passadoria" }, "x1");
  ok(a1.status === 200 && sal("passadoria", "parte-1") === nP["parte-1"] && sal("tecelagem", "parte-2") === nP["parte-2"] && sal("tecelagem", "parte-1") === 0, "P1 vai para a Passadoria e P2 continua na Tecelagem");
  const corP2 = q(db, "SELECT chave FROM saldo_producao WHERE pedido_id=? AND parte='parte-2' AND qtd>0 ORDER BY chave", E)[0].chave.split("¦")[0];
  const nCor = q(db, "SELECT SUM(qtd) n FROM saldo_producao WHERE pedido_id=? AND parte='parte-2' AND chave LIKE ?", E, corP2 + "¦%")[0].n;
  await P(U("parte-2"), { status: "fazendo", operador: "Bia" });
  const ec = await P(U("parte-2") + "/enviar-parcial", { pecas: nCor, rotulo: corP2 }, "x2");
  const naPass = porOrigem("AND parte='parte-2' AND setor='passadoria'");
  ok(ec.status === 200 && sal("passadoria", "parte-2") === nCor && nums.every((n) => naPass[n] === nCor / 3), `envio parcial da cor ${corP2}: ${nCor} peças, ${nCor / 3} de cada pedido (${ec.status} ${ec.json.msg || ""})`);

  // todas as peças até o Corte
  for (const pt of ["parte-1", "parte-2"]) {
    if (sal("tecelagem", pt)) { await P(U(pt), { status: "fazendo", operador: "Bia" }); await P(U(pt), { setor: "passadoria" }, "x3" + pt); }
    await P(U(pt), { status: "fazendo", operador: "Ana" }); await P(U(pt), { setor: "corte" }, "x4" + pt);
    await P(U(pt), { status: "fazendo", operador: "Ana" }); await P(U(pt), { status: "pronto" });
  }
  ok(sal("corte") === total, "P1 e P2 inteiras no Corte (" + sal("corte") + ")");

  // duas costureiras: Maria leva as linhas do 9001 da P1; Rita leva o resto da P1
  const linhasDe = (pt, setor) => q(db, "SELECT chave, qtd FROM saldo_producao WHERE pedido_id=? AND parte=? AND setor=? AND situacao='normal' AND qtd>0 ORDER BY chave", E, pt, setor);
  const nomes = (await G(U("parte-1") + "/costura")).json;
  const do9001 = linhasDe("parte-1", "corte").filter((l) => l.chave.endsWith("¦@9001"));
  const m = await P(U("parte-1") + "/enviar-costura", { costureira: "Maria", linhas: do9001.map((l) => ({ chave: l.chave, qtd: l.qtd })) }, "x5");
  const rt = await P(U("parte-1") + "/enviar-costura", { costureira: "Rita", todas: true }, "x6");
  const rt2 = await P(U("parte-1") + "/enviar-costura", { costureira: "Rita", todas: true }, "x6");
  const rep = await P(U("parte-2") + "/enviar-costura", { costureira: "Maria", todas: true }, "x7");
  const roms = q(db, "SELECT pedido_id, total_valor FROM romaneios_costura WHERE pedido_id LIKE ?", E + "%");
  ok(m.status === 200 && rt.status === 200 && rep.status === 200 && roms.length === 3 && sal("costura") === total && JSON.stringify(nomes).includes("ped. 9001"), `três romaneios em duas costureiras, com o pedido de cada linha na tela; clique repetido não cria outro (${m.status}/${rt.status}/${rt2.status}/${rep.status} ${m.json.msg || ""})`);
  ok(roms.every((r) => Number(r.total_valor) > 0), "romaneios com valor calculado: " + roms.map((r) => r.total_valor).join(", "));

  // retorno parcial, depois o resto
  const l1 = do9001[0];
  const v1 = await P(`/api/producao/romaneio-lote/${encodeURIComponent(m.json.romaneio_id)}/retorno`, { linhas: [{ chave: l1.chave, qtd: 1 }] }, "x8");
  ok(v1.status === 200 && sal("revisao") === 1 && porOrigem("AND setor='revisao'")["9001"] === 1, "retorno parcial: 1 peça do 9001 na Revisão, o resto segue com Maria (" + v1.status + " " + (v1.json.msg || "") + ")");
  for (const [r, k] of [[m, "x9"], [rt, "x10"], [rep, "x11"]]) await P(`/api/producao/romaneio-lote/${encodeURIComponent(r.json.romaneio_id)}/retorno`, { todas: true }, k);
  ok(sal("revisao") === total && sal("costura") === 0, "tudo de volta na Revisão (" + sal("revisao") + ")");

  // defeito em uma linha do 9002: só o 9002 é afetado
  await P(`/api/pedidos/${E}/codigos`, {});
  await garantirCodigos(V.env, E, false);
  const rev = (await G(U("parte-1") + "/revisao-livro")).json;
  ok(JSON.stringify(rev).includes("ped. 9001") && JSON.stringify(rev).includes("ped. 9002") && JSON.stringify(rev).includes("ped. 9003"), "Revisão separa e identifica cada pedido");
  const ld = linhasDe("parte-1", "revisao").find((l) => l.chave.endsWith("¦@9002"));
  const antes = porOrigem();
  const df = await P("/api/retrabalho", { pedido_id: E, parte: "parte-1", chave: ld.chave, qtd: 1, motivo: "furo", setor_responsavel: "tecelagem", destino: "tecelagem" }, "x12");
  const retr = porOrigem("AND situacao='retrabalho'");
  const reposto = porOrigem();
  ok(df.status === 200 && retr["9002"] === 1 && !retr["9001"] && !retr["9003"] && JSON.stringify(antes) === JSON.stringify(reposto), `defeito: 1 peça do 9002 em reposição; 9001 e 9003 intactos (${df.status} ${df.json.msg || ""})`);

  // revisa o que está pronto: 9001 e 9003 inteiros, 9002 fica com a reposição
  for (const pt of ["parte-1", "parte-2"]) {
    await P(U(pt), { status: "fazendo", operador: "Ray" });
    const l = linhasDe(pt, "revisao");
    if (l.length) await P(U(pt) + "/revisar", { linhas: l.map((x) => ({ chave: x.chave, qtd: x.qtd })), enviar: true }, "x13" + pt);
  }
  const naExp = porOrigem("AND setor='expedicao' AND situacao='normal'");
  ok(naExp["9001"] === total / 3 && naExp["9003"] === total / 3 && naExp["9002"] === total / 3 - 1, "na Expedição: " + JSON.stringify(naExp));

  // etiquetas: cada código sabe de qual pedido é, sem repetir
  await G("/api/expedicao?fase=expedicao");
  const painel = await G(`/api/expedicao/${E}/parcial`);
  const cods = q(db, "SELECT origem, COUNT(*) n, COUNT(DISTINCT codigo) u FROM peca_codigo WHERE pedido_id=? AND nivel='peca' AND codigo NOT IN (SELECT codigo FROM defeito_peca WHERE aberto=1) GROUP BY origem ORDER BY origem", E);
  ok(cods.length >= 3 && cods.every((c) => c.origem && c.n === c.u) && cods.filter((c) => c.origem !== "9002").every((c) => c.n === total / 3), "códigos por pedido, sem duplicar: " + JSON.stringify(cods));
  const conferencia = (await G(`/api/pedidos/${E}/conferencia?fase=expedicao`)).json;
  ok((conferencia.pecas || []).length > 0 && conferencia.pecas.filter((p) => p.nivel === "peca").every((p) => p.origem), "a conferência da Expedição informa o pedido de cada etiqueta (" + (conferencia.pecas || []).length + ")");
  const x9001 = painel.json.explosao?.find((p) => p.origem === "9001"), x9002 = painel.json.explosao?.find((p) => p.origem === "9002");
  ok(x9001?.pronto === true && x9002?.pronto === false, "9001 completo e 9002 não (" + painel.status + ")");

  // libera só o 9001
  const semBip = await P(`/api/expedicao/${E}/parcial`, { origem: "9001", pecas: total / 3 });
  db.prepare("UPDATE peca_codigo SET bipado_em=datetime('now'), bipado_por='teste' WHERE pedido_id=? AND origem='9001' AND nivel='peca'").run(E);
  const nao = await P(`/api/expedicao/${E}/parcial`, { origem: "9002", pecas: 1 });
  const lb = await P(`/api/expedicao/${E}/parcial`, { origem: "9001", pecas: total / 3 });
  const lb2 = await P(`/api/expedicao/${E}/parcial`, { origem: "9001", pecas: total / 3 });
  const ent = q(db, "SELECT origem, pecas FROM entrega_parcial WHERE pedido_id=?", E);
  ok(semBip.status === 409 && nao.status === 409 && lb.status === 200 && lb2.status === 409 && ent.length === 1 && ent[0].origem === "9001" && porOrigem("AND situacao='expedido'")["9001"] === total / 3,
    `libera só o pedido completo e bipado, uma única vez (${semBip.status}/${nao.status}/${lb.status}/${lb2.status} ${lb.json.msg || ""})`);
  const fiscal = await G("/api/expedicao?fase=fiscal");
  const cardE = (fiscal.json || []).find((x) => x.pedido_id === E + "~E1");
  ok(!!cardE && cardE.pecas_fisicas === total / 3 && Number(cardE.valor_itens) > 0, "entrega do 9001 no Fiscal com as peças e o valor dele (" + cardE?.pecas_fisicas + " / " + cardE?.valor_itens + ")");

  // alteração de um item do 9003 e cancelamento do 9002 não mexem nos outros
  const itens = () => q(db, "SELECT * FROM pedido_itens WHERE pedido_id=?", E);
  const semDono = await chamar(V.env, "PUT", "/api/pedidos/" + E, { cliente_nome: "VÁRIOS CLIENTES", itens: itens().map((i) => ({ ...i, origem: undefined })) });
  ok(semDono.status === 409 && semDono.json.error === "sem_origem", "alterar item sem dizer de qual pedido é recusado");
  const f9001 = JSON.stringify(q(db, "SELECT chave,setor,situacao,qtd FROM saldo_producao WHERE pedido_id=? AND chave LIKE '%@9001' AND qtd>0 ORDER BY chave,setor,situacao", E));
  const f9003 = JSON.stringify(q(db, "SELECT chave,setor,situacao,qtd FROM saldo_producao WHERE pedido_id=? AND chave LIKE '%@9003' AND qtd>0 ORDER BY chave,setor,situacao", E));
  const emRetr = await P(`/api/explosao/${E}/cancelar`, { origem: "9002", motivo: "cliente desistiu" });
  const idDef = q(db, "SELECT id FROM defeito WHERE pedido_id=?", E)[0]?.id;
  const des = await P(`/api/retrabalho/${encodeURIComponent(idDef)}/cancelar`, { motivo: "lançado por engano" });
  ok(emRetr.status === 409 && des.status === 200 && !porOrigem("AND situacao='retrabalho'")["9002"], `não cancela com peça em retrabalho; desfeito o defeito, libera (${emRetr.status}/${des.status} ${des.json.msg || ""})`);
  const cc = await P(`/api/explosao/${E}/cancelar`, { origem: "9002", motivo: "cliente desistiu" });
  const cc2 = await P(`/api/explosao/${E}/cancelar`, { origem: "9002", motivo: "de novo" });
  const igual = (o, f) => JSON.stringify(q(db, "SELECT chave,setor,situacao,qtd FROM saldo_producao WHERE pedido_id=? AND chave LIKE ? AND qtd>0 ORDER BY chave,setor,situacao", E, "%@" + o)) === f;
  const vivos = porOrigem("AND situacao<>'cancelado'");
  ok(cc.status === 200 && cc2.json.duplicado && !vivos["9002"] && igual("9001", f9001) && igual("9003", f9003), `cancela só o 9002 (${cc.status} ${cc.json.msg || ""}); 9001 e 9003 idênticos: ${JSON.stringify(vivos)}`);
  ok(q(db, "SELECT cancelado_por, motivo FROM explosao_origem WHERE explosao_id=? AND origem='9002'", E)[0]?.motivo === "cliente desistiu" && itens().length === itensDoador.length * 2, "cancelamento fica no histórico e os itens dos outros continuam");
  const ult = await P(`/api/explosao/${E}/cancelar`, { origem: "9003", motivo: "x" });
  ok(ult.status === 409, "não cancela o último pedido que resta (" + ult.json.error + ")");

  // conferência individual
  const conf = (await G(`/api/saldos/${E}/conferencia`)).json;
  const lista = (await G("/api/explosao")).json.itens.find((x) => x.id === E).pedidos;
  const p1 = lista.find((p) => p.origem === "9001"), p3 = lista.find((p) => p.origem === "9003");
  ok(p1.total === total / 3 && p1.saiu === total / 3 && p3.total === total / 3 && p3.setores.expedicao === total / 3, "conferência por pedido: 9001 saiu inteiro, 9003 inteiro na Expedição");
  ok((conf.divergencias || []).length === 0, "conferência linha a linha sem divergência: " + JSON.stringify(conf.divergencias || conf).slice(0, 200));
  ok(q(db, "SELECT COUNT(*) n FROM saldo_producao WHERE pedido_id LIKE 'X9%'")[0].n === 0, "não existe segundo saldo nos pedidos originais");
}

// ── 25) explosão que JÁ estava em andamento: migração ──
console.log("\n== 25. Migrar explosão em andamento");
{
  const V = abrir("explmig"), db = V.db;
  const doador = q(db, "SELECT * FROM pedidos WHERE numero_erp='C1014'")[0];
  const inserir = (t, o) => db.prepare(`INSERT INTO ${t} (${Object.keys(o).join(",")}) VALUES (${Object.keys(o).map(() => "?").join(",")})`).run(...Object.values(o));
  const itens = q(db, "SELECT * FROM pedido_itens WHERE pedido_id=?", doador.id);
  inserir("pedidos", { ...doador, id: "OLD", numero_erp: "8001, 8002", codigo_pai: "777", reposicao: 0, status: "novo" });
  for (const n of ["8001", "8002"]) for (const i of itens) inserir("pedido_itens", { ...i, id: n + i.id, pedido_id: "OLD", origem: n });
  for (const c of q(db, "SELECT * FROM producao WHERE pedido_id=?", doador.id)) inserir("producao", { ...c, pedido_id: "OLD", pecas: c.pecas * 2, setor: "tecelagem", status: "fazendo", bloqueado: 0 });
  db.prepare("INSERT OR REPLACE INTO config (chave,valor) VALUES ('parcial_v2','1')").run();
  const antes = q(db, "SELECT parte, pecas FROM producao WHERE pedido_id='OLD' ORDER BY parte");
  const plano = await planejarMigracao(V.env);
  const linhas = plano.linhas.filter((l) => l.pedido_id === "OLD");
  const por = (n) => linhas.filter((l) => l.chave.endsWith("¦@" + n)).reduce((s, l) => s + l.qtd, 0);
  const meu = plano.inconsistencias.filter((i) => i.pedido_id === "OLD");
  const esperado = antes.reduce((s, c) => s + c.pecas, 0) / 2;
  ok(meu.length === 0 && por("8001") === esperado && por("8002") === esperado, `plano separa a explosão antiga por pedido (${por("8001")} + ${por("8002")}) ${JSON.stringify(meu).slice(0, 200)}`);
  const m1 = await executarMigracao(V.env, plano, "teste"), s1 = soma(db, "OLD");
  const plano2 = await planejarMigracao(V.env);
  await executarMigracao(V.env, plano2, "teste");
  ok(m1.falhas.length === 0 && s1 === esperado * 2 && soma(db, "OLD") === s1, "migração grava uma vez só; repetir não duplica (" + s1 + ")");
  ok(JSON.stringify(antes) === JSON.stringify(q(db, "SELECT parte, pecas FROM producao WHERE pedido_id='OLD' ORDER BY parte")), "cards da fábrica não mudam com a migração");
}

console.log(falhas ? `\n${falhas} FALHA(S)` : "\nTODOS OS TESTES PASSARAM");
process.exit(falhas ? 1 : 0);
