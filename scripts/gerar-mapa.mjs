// Gera docs/MAPA-TECNICO.md a partir do código (rotas, telas, componentes, tabelas). Rode: node scripts/gerar-mapa.mjs
import fs from "node:fs";
import path from "node:path";
const lin = (f) => fs.readFileSync(f, "utf8").split("\n").length;
const ls = (d, ext) => fs.existsSync(d) ? fs.readdirSync(d).filter((x) => x.endsWith(ext)).sort() : [];
const idx = fs.readFileSync("src/index.ts", "utf8");
const montagens = [...idx.matchAll(/app\.route\("([^"]+)",\s*(\w+)\)/g)];
const imports = {};
for (const m of idx.matchAll(/import\s+(?:(\w+)|\{([^}]*)\})\s+from\s+"([^"]+)"/g)) {
  const nomes = m[1] ? [m[1]] : m[2].split(",").map((x) => x.trim().split(/\s+as\s+/).pop()).filter(Boolean);
  for (const n of nomes) imports[n] = m[3];
}
let o = "# Mapa técnico (GERADO — não editar à mão)\n\nGerado por `node scripts/gerar-mapa.mjs`. Serve para achar onde está cada coisa SEM varrer o projeto.\n\n";
o += "## API (prefixo → arquivo, linhas)\n\n| Prefixo | Arquivo | Linhas |\n|---|---|---|\n";
for (const [, p, v] of montagens) { const f = (imports[v] || "").replace("./", "src/") + ".ts"; o += `| ${p} | ${f} | ${fs.existsSync(f) ? lin(f) : "?"} |\n`; }
o += "\n## Regras de negócio (src/*.ts na raiz)\n\n";
for (const f of ls("src", ".ts")) o += `- src/${f} (${lin("src/" + f)} linhas)\n`;
o += "\n## Telas (web/src/pages)\n\n";
for (const f of ls("web/src/pages", ".tsx")) o += `- ${f} (${lin("web/src/pages/" + f)})\n`;
o += "\n## Componentes compartilhados (web/src/components e web/src/ds)\n\n";
for (const d of ["web/src/components", "web/src/ds"]) for (const f of ls(d, ".tsx")) o += `- ${d.replace("web/src/", "")}/${f} (${lin(d + "/" + f)})\n`;
const mig = ls("migrations", ".sql");
o += `\n## Banco\n\n${mig.length} migrações em migrations/ (última: ${mig[mig.length - 1]}). Tabela → migração: use \`grep -l "CREATE TABLE.*nome" migrations/*\`.\n`;
o += "\n## Arquivos GERADOS (nunca editar)\n\n- src/siteLoja.ts, src/siteTemplate*.ts ← site/loja.html e site/loja-nova.*\n- src/bridgeScript.ts ← bridge/sync.js\n";
fs.writeFileSync("docs/MAPA-TECNICO.md", o);
console.log("ok", o.length, "bytes");
