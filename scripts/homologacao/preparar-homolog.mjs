// Prepara a cópia do banco para a HOMOLOGAÇÃO: carrega o backup, tira tudo que poderia falar com o mundo de fora
// (WhatsApp, avisos, sessões, telefones, e-mails) e gera o SQL para subir no banco de teste. Não toca na produção.
// Uso: node preparar-homolog.mjs <backup.sql> <saida.db> <saida.sql>
import { DatabaseSync } from "node:sqlite";
import { readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";

const [entrada, saidaDb, saidaSql] = process.argv.slice(2);
const db = new DatabaseSync(":memory:");
db.exec("PRAGMA foreign_keys=OFF");
db.exec(readFileSync(entrada, "utf8"));
const tabelas = () => db.prepare("SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").all();
const colunas = (t) => db.prepare(`PRAGMA table_info("${t}")`).all();

db.exec(`DELETE FROM config WHERE chave LIKE 'zapi%' OR chave LIKE 'webhook%' OR chave LIKE 'catalogo_log%' OR chave='catalogo_evento_token'
  OR chave LIKE 'erp_diag%' OR chave LIKE 'ponte_%' OR chave LIKE '%whatsapp%' OR chave LIKE '%_wpp' OR chave='wa_teste_numero'`);
db.exec("UPDATE config SET valor='0' WHERE chave LIKE '%_ativo'");
db.exec("INSERT OR REPLACE INTO config (chave, valor) VALUES ('zapi_ativo','0')");
db.exec("DELETE FROM config WHERE chave='parcial_v2'");

const apagadas = [];
for (const { name } of tabelas()) {
  if (/^(sessoes|loja_sessoes|push_subscriptions)$/.test(name) || /^atend_|campanha|grupo_post|loja_acesso_codigo|reset/i.test(name)) {
    const n = db.prepare(`SELECT COUNT(*) n FROM "${name}"`).get().n;
    if (n) { db.exec(`DELETE FROM "${name}"`); apagadas.push(`${name}:${n}`); }
  }
}
let mascarados = 0;
for (const { name } of tabelas()) {
  for (const c of colunas(name)) {
    if (!/whats|telefone|celular|fone|e_?mail/i.test(c.name) || /INT/i.test(c.type) || c.pk) continue;
    try { mascarados += Number(db.prepare(`UPDATE OR IGNORE "${name}" SET "${c.name}"=${c.notnull ? "''" : "NULL"} WHERE COALESCE("${c.name}",'')<>''`).run().changes); } catch (e) { console.log("não mascarou", name, c.name, e.message); }
  }
}
console.log("apagadas:", apagadas.join(" "));
console.log("telefones/e-mails apagados:", mascarados);
if (existsSync(saidaDb)) rmSync(saidaDb);
db.exec(`VACUUM INTO '${saidaDb}'`);

// SQL para o D1: tabelas na ordem das dependências, uma linha por comando, índices e gatilhos no fim.
const todas = tabelas();
const feitas = new Set(), ordem = [];
const visitar = (t) => {
  if (feitas.has(t.name)) return;
  feitas.add(t.name);
  for (const f of db.prepare(`PRAGMA foreign_key_list("${t.name}")`).all()) { const pai = todas.find((x) => x.name === f.table); if (pai) visitar(pai); }
  ordem.push(t);
};
todas.forEach(visitar);
const lit = (v) => (v === null ? "NULL" : typeof v === "number" || typeof v === "bigint" ? String(v) : v instanceof Uint8Array ? `X'${Buffer.from(v).toString("hex")}'` : `'${String(v).replace(/'/g, "''")}'`);
const linhas = ["PRAGMA defer_foreign_keys=TRUE;"];
let grandes = 0;
for (const t of ordem) {
  linhas.push(t.sql.replace(/\r?\n/g, "\n") + ";");
  for (const r of db.prepare(`SELECT * FROM "${t.name}"`).iterate()) {
    const s = `INSERT INTO "${t.name}" (${Object.keys(r).map((k) => `"${k}"`).join(",")}) VALUES (${Object.values(r).map(lit).join(",")});`;
    if (Buffer.byteLength(s) > 95000) { grandes++; console.log("linha grande demais, ficou fora:", t.name); continue; }
    linhas.push(s);
  }
}
for (const x of db.prepare("SELECT sql FROM sqlite_master WHERE type IN ('index','view','trigger') AND sql IS NOT NULL ORDER BY CASE type WHEN 'index' THEN 0 WHEN 'view' THEN 1 ELSE 2 END").all()) linhas.push(x.sql + ";");
writeFileSync(saidaSql, linhas.join("\n"));
console.log("tabelas:", ordem.length, "| comandos:", linhas.length, "| fora:", grandes);
const conta = (t) => { try { return db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n; } catch { return "-"; } };
console.log(["pedidos", "pedido_itens", "producao", "producao_pecas", "romaneios_costura", "erp_estoque", "usuarios"].map((t) => t + "=" + conta(t)).join(" "));
