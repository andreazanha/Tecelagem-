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
const { producao, romaneios, expedicao, pedidos, planejarMigracao, executarMigracao, reverterMigracao, Hono } = await import(pathToFileURL(out).href);
const app = new Hono();
app.route("/api/producao", producao);
app.route("/api/romaneios", romaneios);
app.route("/api/expedicao", expedicao);
app.route("/api/pedidos", pedidos);

function abrir(nome) {
  const arq = join(dir, nome + ".db");
  copyFileSync(origem, arq);
  const db = new DatabaseSync(arq);
  db.exec(readFileSync("migrations/0291_saldo_producao.sql", "utf8"));
  db.exec(readFileSync("migrations/0292_costura_lotes.sql", "utf8"));
  db.exec(readFileSync("migrations/0293_entrega_parcial.sql", "utf8"));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: r.changes } }; },
    _exec: () => db.prepare(sql).run(...args),
  });
  const DB = { prepare: (s) => stmt(s), batch: async (l) => { db.exec("BEGIN"); try { for (const s of l) s._exec(); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; } } };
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

  // tela antiga e congelamento
  const vel = await chamar(N.env, "POST", `/api/producao/${P4}/${pt}`, { setor: "corte" });
  ok(vel.status === 409, "voltar/mover por tela antiga é barrado (" + vel.status + ")");
  N.db.prepare("UPDATE config SET valor='0' WHERE chave='parcial_v2'").run();
  const cg = await chamar(N.env, "POST", `/api/producao/${P4}/${pt}/enviar-costura`, { costureira: "Rita", todas: true });
  ok(cg.status === 409 && cg.json.error === "livro_congelado", "chave desligada bloqueia o envio à costura (" + cg.json.error + ")");
}
console.log(falhas ? `\n${falhas} FALHA(S)` : "\nTODOS OS TESTES PASSARAM");
process.exit(falhas ? 1 : 0);
