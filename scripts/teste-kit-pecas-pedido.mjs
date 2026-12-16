// Peças dos kits de um pedido, mesmo quando o kit saiu do catálogo.
import { build } from "esbuild";
import { DatabaseSync } from "node:sqlite";
const r = await build({ entryPoints: ["src/kit-pecas-pedido.ts"], bundle: true, format: "esm", write: false });
const m = await import("data:text/javascript," + encodeURIComponent(r.outputFiles[0].text));
const db = new DatabaseSync(":memory:");
db.exec("CREATE TABLE erp_kit_receita (kit_ref TEXT, componente_ref TEXT, quantidade REAL)");
db.exec("INSERT INTO erp_kit_receita VALUES ('MC1080-2','KT1080-C',2),('MC1080-2','KT1080-M',1),('KT1080-A','KT1080-C',1)");
const env = { DB: { prepare: (q) => ({ bind: (...a) => ({ all: async () => ({ results: db.prepare(q).all(...a) }) }) }) } };
let falhas = 0;
const ok = (c, t) => { console.log((c ? "OK    - " : "FALHA - ") + t); if (!c) falhas++; };
const out = await m.kitPecasDosItens(env, ["mc1080-2", "KT1080-A", "", null]);
ok(JSON.stringify(out["MC1080-2"]) === JSON.stringify([{ c: "KT1080-C", q: 2 }, { c: "KT1080-M", q: 1 }]), "kit do pedido vem com as peças da receita");
ok(!out["KT1080-A"], "código de peça continua aparecendo como é");
ok(Object.keys(await m.kitPecasDosItens(env, [])).length === 0, "pedido sem itens não consulta nada");
process.exit(falhas ? 1 : 0);
