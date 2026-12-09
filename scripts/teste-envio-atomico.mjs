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
const { producao, planejarMigracao, executarMigracao, reverterMigracao, Hono } = await import(pathToFileURL(out).href);
const app = new Hono();
app.route("/api/producao", producao);

function abrir(nome) {
  const arq = join(dir, nome + ".db");
  copyFileSync(origem, arq);
  const db = new DatabaseSync(arq);
  db.exec(readFileSync("migrations/0291_saldo_producao.sql", "utf8"));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: r.changes } }; },
    _exec: () => db.prepare(sql).run(...args),
  });
  const DB = { prepare: (s) => stmt(s), batch: async (l) => { db.exec("BEGIN"); try { for (const s of l) s._exec(); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; } } };
  const env = { DB };
  // usuário administrador + sessão só da cópia
  db.prepare("INSERT OR REPLACE INTO usuarios (id, nome, usuario, senha, admin, paginas) VALUES ('t-adm','Teste Adm','t-adm','x',1,'[]')").run();
  db.prepare("INSERT OR REPLACE INTO sessoes (token, usuario_id, expira_em) VALUES ('tok','t-adm', datetime('now','+1 day'))").run();
  return { db, env };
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
// Desligar a chave devolve o controle total à rotina antiga (cópia B)
B.db.prepare("UPDATE config SET valor='0' WHERE chave='parcial_v2'").run();
{
  const O2 = alvo.find((a) => pedidosMig.includes(a.pedido_id) && (porSetor(B.db, a.pedido_id).tecelagem || 0) > 0 && a.pedido_id !== P);
  if (O2) {
    const r = await chamar(B.env, "POST", `/api/producao/${O2.pedido_id}/${O2.parte}`, { setor: "passadoria" });
    ok(r.status === 200 && r.json.atomico !== true, "chave desligada: rotina antiga volta a funcionar sozinha (" + r.status + ")");
  }
}
console.log(falhas ? `\n${falhas} FALHA(S)` : "\nTODOS OS TESTES PASSARAM");
process.exit(falhas ? 1 : 0);
