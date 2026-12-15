// Ordem dos grupos do kit na loja (regra do André): 55×35 (Queen, King) → Manta → 50×50 (Queen, King) → avulsas; capa antes da almofada.
import { readFileSync } from "node:fs";
const html = readFileSync("site/loja.html", "utf8");
const gruposKit = new Function(html.split("/*gruposkit:inicio*/")[1].split("/*gruposkit:fim*/")[0] + "; return gruposKit;")();
const l = (base, capa, ench) => ({ rotulo: `1- Peseira ${base} + 2- ${ench ? "Almofadas" : "Capas"} ${capa} ( ${ench ? "com" : "sem"} enchimento )` });
const sec = (id, titulo, base, capas) => ({ id, titulo, linhas: capas.flatMap((c) => [l(base, c, true), l(base, c, false)]) });
const grupos = [
  sec("k-King", "Kit 3 Peças King", "70X250", ["50X50", "55X35"]),
  { id: "k-Manta", titulo: "Kit 3 Peças Manta", linhas: [l("90X200", "50X50", true), l("90X200", "50X50", false)] },
  sec("k-Queen", "Kit 3 Peças Queen", "70X220", ["50X50", "55X35"]),
  { id: "k-av", titulo: "Almofada avulsa 50×50", linhas: [{ rotulo: "50×50 ( sem enchimento )" }, { rotulo: "50×50 ( com enchimento )" }] },
];
const r = gruposKit(grupos, (x) => x.rotulo);
const esperado = ["Queen · Peseira 70 × 220 com 55 × 35", "King · Peseira 70 × 250 com 55 × 35", "Manta 90 × 200 com 50 × 50", "Queen · Peseira 70 × 220 com 50 × 50", "King · Peseira 70 × 250 com 50 × 50", "Avulsas 50 × 50"];
let ok = true;
const confere = (nome, v) => { console.log((v ? "OK  " : "FALHA ") + nome); if (!v) ok = false; };
confere("ordem dos grupos: " + r.map((g) => g.titulo).join(" | "), JSON.stringify(r.map((g) => g.titulo)) === JSON.stringify(esperado));
confere("capa antes da almofada em todos", r.every((g) => /sem enchimento/.test(g.linhas[0].rotulo) && /com enchimento/.test(g.linhas[1].rotulo)));
confere("nenhuma opção perdida", r.reduce((n, g) => n + g.linhas.length, 0) === grupos.reduce((n, g) => n + g.linhas.length, 0));
process.exit(ok ? 0 : 1);
