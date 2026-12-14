// Etiqueta da CAIXA FECHADA do kit: texto, código de barras (o mesmo de antes) e peças sem mudança.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const raiz = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const esb = createRequire(path.join(raiz, "package.json"))("esbuild");
const fonte = fs.readFileSync(path.join(raiz, "web/src/pages/ImpressaoEtiquetas.tsx"), "utf8").replace(/\r\n/g, "\n");
const funcao = (nome) => { const i = fonte.indexOf(`function ${nome}(`); return fonte.slice(i, fonte.indexOf("\n}\n", i) + 3); };
const js = esb.transformSync(["textoCaixaKit", "conteudoEt"].map(funcao).join("\n"), { loader: "ts" }).code;
const escrita = new Function(esb.transformSync(fs.readFileSync(path.join(raiz, "src/escrita.ts"), "utf8").replace("export function", "function"), { loader: "ts" }).code + "; return escrita;")();
const { textoCaixaKit, conteudoEt } = new Function("svgBarcode", "etqPecaHtml", "descLinhaTermica", "modeloLinha", "escrita",
  js + "; return { textoCaixaKit, conteudoEt };")((v) => `<svg data-valor="${v}"></svg>`, () => "PECA", (r, t) => ({ tipo: "", texto: t }), (m) => m, escrita);

let n = 0, falhas = 0;
const ok = (c, m) => { n++; if (!c) { falhas++; console.log("FALHA", m); } };
const p = (tipo, tamanho) => ({ tipo, tamanho });
const texto = textoCaixaKit([p("Peseira", "70×250"), p("Almofada", "55×35"), p("Almofada", "55×35")], "reserva");
ok(texto === "1- Peseira 70×250 + 2 Capas 55×35", "texto da caixa: " + texto);
ok(textoCaixaKit([p("Peça", "?")], "reserva") === "reserva", "peça desconhecida mantém o texto antigo");
const caixa = { cliente: "Cliente Teste", modelo: "Kit Kora", tamanho: texto, cor: "Areia", composicao: null, ref: "KC1088-1", kit: true, caixa: true };
const h = conteudoEt(caixa, true);
ok(h.includes('data-valor="KC1088-1"'), "barras da caixa continuam sendo o código do kit");
ok(h.includes("Ref: KC1088-1") && !h.includes("Cliente Teste"), "caixa mostra a Ref e não o cliente");
ok(conteudoEt({ ...caixa, caixa: false, codigo: "C1-001" }, true).includes('data-valor="C1-001"'), "peça com código único lê o próprio código");
const peca = conteudoEt({ ...caixa, caixa: false }, true);
ok(!peca.includes("lin tam") && peca.includes("Cliente Teste"), "peça de kit sem código único não muda");
console.log(`${n - falhas}/${n} verificações passaram`);
if (falhas) process.exit(1);
