// Roda a migração para o livro numa CÓPIA da cópia de homologação, compara antes/depois e gera o SQL com as linhas novas.
// Uso (dentro de bigtricot-dev):  node ../bigtricot-teste/mig-homolog.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, writeFileSync, copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const { buildSync } = createRequire(process.cwd() + "/package.json")("esbuild");
const T = "C:/Users/Usuario/Downloads/bigtricot-teste";
const out = join(mkdtempSync(join(tmpdir(), "mig-")), "mig.mjs");
buildSync({ entryPoints: ["src/saldo-migracao.ts"], bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", external: ["cloudflare:*", "node:*"] });
const { planejarMigracao, executarMigracao, reverterMigracao } = await import(pathToFileURL(out).href);

copyFileSync(T + "/homolog.db", T + "/homolog-mig.db");
const db = new DatabaseSync(T + "/homolog-mig.db");
for (const m of ["0291_saldo_producao", "0292_costura_lotes", "0293_entrega_parcial", "0294_retrabalho", "0295_livro_central", "0296_explosao", "0297_estoque_livro"]) db.exec(readFileSync(`migrations/${m}.sql`, "utf8"));
const stmt = (sql, args = []) => ({
  bind: (...a) => stmt(sql, a),
  first: async () => db.prepare(sql).get(...args) ?? null,
  all: async () => ({ results: db.prepare(sql).all(...args) }),
  run: async () => ({ meta: { changes: db.prepare(sql).run(...args).changes } }),
  _exec: () => db.prepare(sql).run(...args),
});
const env = { DB: { prepare: (s) => stmt(s), batch: async (l) => { db.exec("BEGIN"); try { for (const s of l) s._exec(); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; } } } };
const tabelas = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map((t) => t.name);
const foto = () => Object.fromEntries(tabelas.map((t) => [t, new Set(db.prepare(`SELECT * FROM "${t}"`).all().map((r) => JSON.stringify(r)))]));
const q = (s, ...a) => db.prepare(s).all(...a);

const antes = foto();
const plano = await planejarMigracao(env);
const r1 = await executarMigracao(env, plano, "migracao-homolog");
const r2 = await executarMigracao(env, plano, "migracao-homolog");
const depois = foto();

console.log(`\n== Resultado ==\nPartes aptas: ${plano.pedidosAptos.length} | pedidos: ${new Set(plano.pedidosAptos.map((p) => p.pedido_id)).size} | linhas: ${plano.linhas.length} | peças: ${plano.linhas.reduce((s, l) => s + l.qtd, 0)} | envios a costureira: ${plano.lotes.length}`);
console.log("1ª execução:", JSON.stringify(r1), "| 2ª (repetir não duplica):", JSON.stringify(r2));
console.log("\n== Tabelas alteradas ==");
const sql = [];
const lit = (v) => (v === null ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
let perdidas = 0;
for (const t of tabelas) {
  const novas = [...depois[t]].filter((x) => !antes[t].has(x)), saiu = [...antes[t]].filter((x) => !depois[t].has(x));
  if (!novas.length && !saiu.length) continue;
  perdidas += saiu.length;
  console.log(`${t}: +${novas.length} -${saiu.length}`);
  for (const x of novas) { const o = JSON.parse(x); sql.push(`INSERT INTO "${t}" (${Object.keys(o).map((k) => `"${k}"`).join(",")}) VALUES (${Object.values(o).map(lit).join(",")});`); }
}
console.log("registros antigos alterados ou apagados:", perdidas);

console.log("\n== Antes x depois, por setor (partes aptas) ==");
const porSetor = {};
for (const a of plano.pedidosAptos) {
  const ficha = q("SELECT setor, SUM(pecas) n FROM (SELECT setor,pecas FROM producao_pecas WHERE pedido_id=?1 AND parte=?2 AND pecas>0 UNION ALL SELECT setor,pecas FROM producao_espera WHERE pedido_id=?1 AND parte=?2 AND pecas>0) GROUP BY setor", a.pedido_id, a.parte);
  const temEnvio = q("SELECT 1 x FROM producao_envios WHERE pedido_id=? AND parte=? LIMIT 1", a.pedido_id, a.parte).length > 0;
  const velho = temEnvio ? ficha : q("SELECT COALESCE(setor,'tecelagem') setor, pecas n FROM producao WHERE pedido_id=? AND parte=?", a.pedido_id, a.parte);
  for (const v of velho) (porSetor[v.setor] ||= { antes: 0, livro: 0 }).antes += Number(v.n) || 0;
  for (const v of q("SELECT setor, SUM(qtd) n FROM saldo_producao WHERE pedido_id=? AND parte=? GROUP BY setor", a.pedido_id, a.parte)) (porSetor[v.setor] ||= { antes: 0, livro: 0 }).livro += v.n;
}
console.log(porSetor);

console.log("\n== Peças na costureira (romaneios existentes) ==");
for (const l of plano.lotes) {
  const rom = q("SELECT * FROM romaneios_costura WHERE pedido_id=?", l.romaneio_id)[0] || {};
  const num = q("SELECT COALESCE(NULLIF(codigo_pai,''),numero_erp) n FROM pedidos WHERE id=?", l.pedido_id)[0]?.n;
  console.log(`pedido ${num} (${l.parte}): ${l.total} peças no livro | romaneio nº ${rom.numero}: ${rom.total_pecas} peças, R$ ${rom.total_valor}, retornou=${rom.retornou ?? 0}`);
}
console.log("\n== Romaneios em aberto que NÃO entraram ==");
const ligados = new Set(plano.lotes.map((l) => l.romaneio_id));
for (const r of q("SELECT pedido_id, numero, total_pecas, total_valor, data_saida FROM romaneios_costura WHERE COALESCE(retornou,0)=0")) {
  if (ligados.has(r.pedido_id)) continue;
  const base = String(r.pedido_id).split("::")[0];
  const p = q("SELECT COALESCE(NULLIF(codigo_pai,''),numero_erp) n, status FROM pedidos WHERE id=?", base)[0];
  const cards = q("SELECT parte, setor, pecas FROM producao WHERE pedido_id=?", base).map((c) => `${c.parte}:${c.setor}(${c.pecas})`).join(" ");
  console.log(`romaneio nº ${r.numero}, pedido ${p?.n ?? "(não existe)"}, ${r.total_pecas} peças, R$ ${r.total_valor}, saída ${r.data_saida} → hoje: ${cards || "fora da produção"} ${p?.status ?? ""}`);
}
console.log("\n== Precisam de conferência manual (ficam na rotina antiga) ==");
for (const i of plano.inconsistencias) console.log(`pedido ${i.numero} (${i.parte}): ${i.motivo} — ${i.detalhe}`);
console.log("\n== Não entram ==");
const mot = {};
for (const i of plano.ignorados) mot[i.motivo] = (mot[i.motivo] || 0) + 1;
console.log(mot);
console.log("\n== Estoque, reservas, romaneios e histórico ==");
for (const t of ["erp_estoque", "erp_reserva", "romaneios_costura", "producao", "producao_pecas", "producao_envios", "pedido_historico", "pedidos", "pedido_itens"]) {
  if (antes[t]) console.log(`${t}: ${antes[t].size} antes, ${depois[t].size} depois, ${[...antes[t]].every((x) => depois[t].has(x)) ? "nada alterado" : "ALTERADO"}`);
}
const rev = await reverterMigracao(env);
console.log("\nReversão testada na cópia:", JSON.stringify(rev), "| livro depois:", q("SELECT COUNT(*) n FROM saldo_producao")[0].n);
writeFileSync(T + "/mig-homolog.sql", sql.join("\n"));
console.log("SQL gerado:", sql.length, "linhas");
