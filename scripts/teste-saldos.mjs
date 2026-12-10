// Teste do livro de saldos (produção parcial, etapa 1) em um banco SQLite ISOLADO e em memória — não toca em dado real.
// Rodar:  node scripts/teste-saldos.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const dir = mkdtempSync(join(tmpdir(), "saldos-"));
const out = join(dir, "saldo.mjs");
buildSync({ entryPoints: ["src/saldo-producao.ts"], bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error" });
const { moverSaldo, conferirSaldos, parcialV2Ativo } = await import(pathToFileURL(out).href);

// Mini-D1 sobre node:sqlite: prepare/bind/first/all/run e batch ATÔMICO (BEGIN … COMMIT, ROLLBACK se algo falhar).
function novoBanco() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("migrations/0291_saldo_producao.sql", "utf8"));
  db.exec("CREATE TABLE config (chave TEXT PRIMARY KEY, valor TEXT, atualizado_em TEXT)");
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => { db.prepare(sql).run(...args); return {}; },
    _exec: () => db.prepare(sql).run(...args),
  });
  const DB = {
    prepare: (sql) => stmt(sql),
    batch: async (lista) => {
      db.exec("BEGIN");
      try { for (const s of lista) s._exec(); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; }
    },
  };
  return { env: { DB }, db };
}

let falhas = 0;
const ok = (cond, nome) => { console.log((cond ? "OK   " : "FALHA") + " - " + nome); if (!cond) falhas++; };
const saldo = (db, setor, sit = "normal", chave = "L1") => db.prepare("SELECT COALESCE(SUM(qtd),0) q FROM saldo_producao WHERE pedido_id='P' AND parte='parte-unica' AND chave=? AND setor=? AND situacao=?").get(chave, setor, sit).q;
const base = { pedido_id: "P", parte: "parte-unica", chave: "L1", usuario: "teste" };
const mov = (env, id, de, para, qtd, extra = {}) => moverSaldo(env, { ...base, id, de, para, qtd, ...extra });

{ // 1. entrada + movimentação normal
  const { env, db } = novoBanco();
  ok((await mov(env, "m1", null, { setor: "tecelagem" }, 100)).ok, "entrada de 100 peças na tecelagem");
  ok((await mov(env, "m2", { setor: "tecelagem" }, { setor: "passadoria" }, 30)).ok, "mover 30 da tecelagem para a passadoria");
  ok(saldo(db, "tecelagem") === 70 && saldo(db, "passadoria") === 30, "saldos: 70 tecelagem / 30 passadoria");
  ok(db.prepare("SELECT COUNT(*) n FROM mov_producao").get().n === 2, "2 movimentações no histórico");
}
{ // 2. idempotência: clique duplo / nova tentativa / resposta perdida
  const { env, db } = novoBanco();
  await mov(env, "m1", null, { setor: "tecelagem" }, 50);
  const a = await mov(env, "m2", { setor: "tecelagem" }, { setor: "passadoria" }, 20);
  const b = await mov(env, "m2", { setor: "tecelagem" }, { setor: "passadoria" }, 20);
  ok(a.ok && !a.duplicado && b.ok && b.duplicado, "repetir o mesmo id devolve 'duplicado' sem mexer");
  ok(saldo(db, "tecelagem") === 30 && saldo(db, "passadoria") === 20, "saldo não duplicou após repetição");
  const c = await mov(env, "m2", { setor: "tecelagem" }, { setor: "passadoria" }, 5);
  ok(!c.ok && c.erro === "id_reutilizado", "mesmo id com dados diferentes é recusado");
}
{ // 3. acima do saldo / negativo / peça inexistente — nada fica gravado pela metade
  const { env, db } = novoBanco();
  await mov(env, "m1", null, { setor: "tecelagem" }, 10);
  const r = await mov(env, "m2", { setor: "tecelagem" }, { setor: "passadoria" }, 11);
  ok(!r.ok && r.erro === "saldo_insuficiente", "mover acima do saldo é recusado");
  ok(saldo(db, "tecelagem") === 10 && saldo(db, "passadoria") === 0 && db.prepare("SELECT COUNT(*) n FROM mov_producao").get().n === 1, "recusa não deixou nada gravado (tudo ou nada)");
  const r2 = await mov(env, "m3", { setor: "corte" }, { setor: "costura" }, 1);
  ok(!r2.ok && saldo(db, "costura") === 0 && db.prepare("SELECT COUNT(*) n FROM mov_producao").get().n === 1, "mover de setor sem peças é recusado e não cria saldo no destino");
  ok(!(await mov(env, "m4", { setor: "tecelagem" }, { setor: "passadoria" }, -3)).ok, "quantidade negativa recusada");
  ok(!(await mov(env, "m5", { setor: "tecelagem" }, { setor: "passadoria" }, 1.5)).ok, "quantidade quebrada recusada");
  ok(!(await mov(env, "m6", { setor: "tecelagem" }, { setor: "tecelagem" }, 1)).ok, "origem igual ao destino recusada");
}
{ // 4. duas pessoas movendo a mesma peça ao mesmo tempo: só cabe uma
  const { env, db } = novoBanco();
  await mov(env, "m1", null, { setor: "corte" }, 10);
  const [x, y] = await Promise.all([
    mov(env, "a", { setor: "corte" }, { setor: "costura" }, 8),
    mov(env, "b", { setor: "corte" }, { setor: "costura" }, 8),
  ]);
  ok([x.ok, y.ok].filter(Boolean).length === 1, "dois usuários tentando 8 de 10: só um passa");
  ok(saldo(db, "corte") === 2 && saldo(db, "costura") === 8, "saldo final consistente (2 / 8)");
}
{ // 5. conferência por linha + divergência bloqueia movimentação
  const { env, db } = novoBanco();
  ok((await conferirSaldos(env, "P", [{ parte: "parte-unica", chave: "L1", qtd: 100 }])).estado === "nao_migrado", "pedido sem livro = não migrado (não é erro)");
  await mov(env, "m1", null, { setor: "tecelagem" }, 100);
  await mov(env, "m2", { setor: "tecelagem" }, { setor: "passadoria" }, 40);
  await mov(env, "m3", { setor: "passadoria" }, { setor: "corte" }, 15);
  await mov(env, "m4", { setor: "corte" }, { setor: "costura" }, 5);
  const c1 = await conferirSaldos(env, "P", [{ parte: "parte-unica", chave: "L1", qtd: 100 }], true);
  ok(c1.estado === "ok" && c1.linhas[0].localizado === 100, "soma dos setores = 100 do pedido → ok");
  const c2 = await conferirSaldos(env, "P", [{ parte: "parte-unica", chave: "L1", qtd: 100 }, { parte: "parte-unica", chave: "L2", qtd: 7 }], true);
  ok(c2.estado === "divergente" && c2.divergencias.length === 1 && c2.divergencias[0].chave === "L2", "linha do pedido sem saldo no livro é acusada por produto");
  await conferirSaldos(env, "P", [{ parte: "parte-unica", chave: "L1", qtd: 100 }, { parte: "parte-unica", chave: "L2", qtd: 7 }], true);
  ok(db.prepare("SELECT COUNT(*) n FROM saldo_divergencia WHERE resolvido_em IS NULL").get().n === 1, "rodar a conferência de novo não duplica a divergência");
  const c3 = await conferirSaldos(env, "P", [{ parte: "parte-unica", chave: "L1", qtd: 90 }], true);
  ok(c3.divergencias[0].diferenca === 10 && db.prepare("SELECT COUNT(*) n FROM saldo_divergencia WHERE resolvido_em IS NULL").get().n === 2, "excesso no livro (+10) também é acusado");
  const bloq = await mov(env, "m5", { setor: "tecelagem" }, { setor: "passadoria" }, 1);
  ok(!bloq.ok && bloq.erro === "divergencia_aberta", "linha com divergência aberta não pode ser movimentada");
  ok(saldo(db, "tecelagem") === 60, "a conferência não alterou nenhum saldo");
}
{ // 6. situações (retrabalho/cancelado) entram na soma
  const { env, db } = novoBanco();
  await mov(env, "m1", null, { setor: "revisao" }, 10);
  await mov(env, "m2", { setor: "revisao" }, { setor: "costura", situacao: "retrabalho" }, 2);
  await mov(env, "m3", { setor: "revisao" }, { setor: "revisao", situacao: "cancelado" }, 1, { motivo: "cancelamento registrado" });
  const c = await conferirSaldos(env, "P", [{ parte: "parte-unica", chave: "L1", qtd: 10 }]);
  ok(c.estado === "ok" && saldo(db, "costura", "retrabalho") === 2 && saldo(db, "revisao", "cancelado") === 1, "retrabalho e cancelado registrado contam na soma");
}
{ // 7. chave de ativação
  const { env, db } = novoBanco();
  ok((await parcialV2Ativo(env)) === false, "chave 'parcial_v2' começa DESLIGADA");
  db.prepare("INSERT INTO config (chave, valor) VALUES ('parcial_v2','1')").run();
  ok((await parcialV2Ativo(env)) === true, "chave liga quando o administrador ligar");
}
console.log(falhas ? `\n${falhas} FALHA(S)` : "\nTODOS OS TESTES PASSARAM");
process.exit(falhas ? 1 : 0);
