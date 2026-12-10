// Gera o SQL que apaga SÓ os pedidos fictícios (homolog-*) do banco de TESTE, para semear de novo.
import { DatabaseSync } from "node:sqlite"; import { writeFileSync } from "node:fs";
const db = new DatabaseSync("homolog-mig.db", { readOnly: true });
const tabs = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map((x) => x.name).filter((t) => db.prepare(`PRAGMA table_info(${t})`).all().some((c) => c.name === "pedido_id"));
const L = ["INSERT OR IGNORE INTO livro_liberacao (pedido_id) SELECT id FROM pedidos WHERE id LIKE 'homolog-%';"];
L.push("DELETE FROM costura_lote_linha WHERE lote_id IN (SELECT id FROM costura_lote WHERE pedido_id LIKE 'homolog-%') OR lote_id NOT IN (SELECT id FROM costura_lote);", "DELETE FROM defeito_saldo WHERE defeito_id NOT IN (SELECT id FROM defeito) OR defeito_id IN (SELECT id FROM defeito WHERE pedido_id LIKE 'homolog-%');");
for (const t of tabs) if (t !== "livro_liberacao") L.push(`DELETE FROM ${t} WHERE pedido_id LIKE 'homolog-%';`);
L.push("DELETE FROM pedidos WHERE id LIKE 'homolog-%';", "DELETE FROM livro_liberacao WHERE pedido_id LIKE 'homolog-%';");
writeFileSync("limpa.sql", L.join("\n")); console.log(tabs.length, "tabelas");
