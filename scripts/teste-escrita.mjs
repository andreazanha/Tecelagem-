// Rodar:  node scripts/teste-escrita.mjs
import { buildSync } from "esbuild";
const code = buildSync({ entryPoints: ["src/escrita.ts"], bundle: true, format: "esm", write: false }).outputFiles[0].text;
const { escrita } = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
const casos = [
  ["MANTA STAR HOUSE PÉROLA SEM TASSEL", "Manta Star House Pérola sem Tassel"],
  ["KIT KORA MANTA + 50X50 C/ ENCHIMENTO", "Kit Kora Manta + 50x50 c/ Enchimento"],
  ["CAPA DÁLIA", "Capa Dália"], ["KT1088-P", "KT1088-P"], ["CL1076-ST", "CL1076-ST"],
  ["TRICOT PES 70X2,60 CM DAYTONA COR LT BROW (MITELO)", "Tricot Pes 70x2,60 cm Daytona Cor Lt Brow (Mitelo)"],
  ["VERDE OLIVA", "Verde Oliva"], ["Já escrito Certo", "Já escrito Certo"], [null, null],
];
let f = 0;
for (const [a, b] of casos) { const r = escrita(a); if (r !== b) f++; console.log((r === b ? "OK    - " : "FALHA - ") + a + " -> " + r); }
// a cópia que vai dentro do catálogo tem que dar o mesmo resultado
const { readFileSync } = await import("node:fs");
const copia = readFileSync("site/loja.html", "utf8").split("/*escrita:inicio*/")[1].split("/*escrita:fim*/")[0];
const naLoja = new Function(copia + "; return escrita;")();
for (const [a, b] of casos) if (naLoja(a) !== b) { f++; console.log("FALHA no catálogo - " + a + " -> " + naLoja(a)); }
console.log(f ? f + " falha(s)" : "TUDO CERTO");
process.exit(f ? 1 : 0);
