// Simulação da migração para o livro de saldos numa CÓPIA do banco (SQLite local). NÃO toca no banco real.
// Uso:  node scripts/planejar-migracao-saldos.mjs <caminho-da-copia.db> [--executar-na-copia]
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const caminho = process.argv[2];
if (!caminho) { console.log("Informe o caminho da cópia do banco (.db)."); process.exit(1); }
const executar = process.argv.includes("--executar-na-copia");
const dir = mkdtempSync(join(tmpdir(), "mig-"));
const out = join(dir, "mig.mjs");
buildSync({ entryPoints: ["src/saldo-migracao.ts"], bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", external: ["cloudflare:*", "node:*"] });
const { planejarMigracao, executarMigracao, reverterMigracao } = await import(pathToFileURL(out).href);

const db = new DatabaseSync(caminho);
db.exec(readFileSync("migrations/0291_saldo_producao.sql", "utf8")); // só na CÓPIA
const stmt = (sql, args = []) => ({
  bind: (...a) => stmt(sql, a),
  first: async () => db.prepare(sql).get(...args) ?? null,
  all: async () => ({ results: db.prepare(sql).all(...args) }),
  run: async () => { db.prepare(sql).run(...args); return {}; },
  _exec: () => db.prepare(sql).run(...args),
});
const env = { DB: { prepare: (s) => stmt(s), batch: async (l) => { db.exec("BEGIN"); try { for (const s of l) s._exec(); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; } } } };

const plano = await planejarMigracao(env);
console.log(`Pedidos/partes aptos: ${plano.pedidosAptos.length} | linhas: ${plano.linhas.length} | peças: ${plano.linhas.reduce((s, l) => s + l.qtd, 0)}`);
console.log(`Inconsistências (conferência manual): ${plano.inconsistencias.length} | já migrados: ${plano.jaMigrados} | ignorados: ${plano.ignorados.length}`);
for (const i of plano.inconsistencias) console.log(`  ! ${i.numero} ${i.parte}: ${i.motivo} — ${i.detalhe}`);
const porSetor = {};
for (const l of plano.linhas) porSetor[l.setor] = (porSetor[l.setor] || 0) + l.qtd;
console.log("Peças por setor no plano:", JSON.stringify(porSetor));
if (executar) {
  const a = await executarMigracao(env, plano, "simulacao");
  const b = await executarMigracao(env, plano, "simulacao");
  console.log("Execução na cópia:", JSON.stringify(a), "| segunda vez (idempotência):", JSON.stringify(b));
  const n = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(qtd),0) q FROM saldo_producao").get();
  console.log("Livro na cópia:", JSON.stringify(n));
  const r = await reverterMigracao(env);
  console.log("Reversão:", JSON.stringify(r), "| livro depois:", JSON.stringify(db.prepare("SELECT COUNT(*) n FROM saldo_producao").get()));
}
