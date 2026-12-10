// TRAVA DE REGRESSÃO: tela única. Roda sozinho (sem servidor) e é executado antes de publicar.
// Quem tem acesso às mesmas funções tem que receber a MESMA estrutura de tela que o administrador.
import { build } from "esbuild";
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

let falhas = 0;
const ok = (c, n) => { console.log((c ? "OK   " : "FALHA") + " - " + n); if (!c) falhas++; };
const ler = (f) => readFileSync(f, "utf8");

// 1) Desenha a Reposição de verdade para cada perfil e compara.
const dir = resolve("web/.teste-tela");
mkdirSync(dir, { recursive: true });
writeFileSync(dir + "/entrada.tsx", `
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { ReposicaoUnificada } from "../src/pages/ReposicaoUnificada";
import { TODAS_FUNCOES, FUNCOES_REPOSICAO } from "../src/permissoes";
export { TODAS_FUNCOES, FUNCOES_REPOSICAO };
export const desenhar = (aba) => renderToStaticMarkup(<MemoryRouter initialEntries={["/reposicao?aba=" + aba]}><ReposicaoUnificada /></MemoryRouter>);
`);
await build({ entryPoints: [dir + "/entrada.tsx"], bundle: true, platform: "node", format: "cjs", outfile: dir + "/saida.cjs", jsx: "automatic",
  loader: { ".css": "empty", ".png": "text", ".webp": "text", ".svg": "text" }, define: { "import.meta.env": "{}" }, logLevel: "error" });
let guardado = {};
globalThis.localStorage = { getItem: (k) => guardado[k] ?? null, setItem: (k, v) => { guardado[k] = String(v); }, removeItem: (k) => { delete guardado[k]; } };
globalThis.window ||= { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), localStorage: globalThis.localStorage, location: new URL("http://localhost/") };
const t = (await import(pathToFileURL(dir + "/saida.cjs").href)).default;

const entrar = (u) => { guardado = { usuario: JSON.stringify(u) }; };
const admin = { id: "a", nome: "Administrador", usuario: "admin", admin: true, paginas: [] };
const pessoa = (funcoes) => ({ id: "p", nome: "Pessoa", usuario: "pessoa", admin: false, paginas: ["pedidos", "estoque"], perm_configurado: true, funcoes, setores: [] });
for (const aba of ["acompanhar", "necessidade", "criar", "produzir"]) {
  entrar(admin); const a = t.desenhar(aba);
  entrar(pessoa(t.FUNCOES_REPOSICAO)); const p = t.desenhar(aba);
  ok(a.length > 200 && a === p, `Reposição › ${aba}: administrador e pessoa com as mesmas funções recebem a mesma tela`);
}
entrar(pessoa(t.FUNCOES_REPOSICAO)); const cheia = t.desenhar("acompanhar");
for (const txt of ["Acompanhar", "Lançar estoque pronto", "Etiquetas de kit", "Nova reposição"]) ok(cheia.includes(txt), `a tela completa tem "${txt}"`);
entrar(pessoa(["reposicao.consultar"])); const pouca = t.desenhar("acompanhar");
ok(!pouca.includes("Lançar estoque pronto"), "sem a função, o botão de entrada não aparece");

// 1b) Cada permissão funciona SOZINHA.
for (const [f, txt] of [["reposicao.lancar_pronto", "Lançar estoque pronto"], ["reposicao.etiquetas", "Etiquetas de kit"], ["reposicao.historico", "Histórico"], ["reposicao.acompanhar", "Aguardando lançamento"], ["reposicao.consultar", "Necessidade e mínimos"], ["estoque.criar_reposicao", "Criar reposição"], ["reposicao.nova", "Nova reposição"]]) {
  entrar(pessoa([f])); const aba = f === "reposicao.consultar" ? "necessidade" : f === "estoque.criar_reposicao" ? "criar" : "acompanhar";
  if (f === "reposicao.acompanhar") ok(t.desenhar(aba).includes("Reposição de estoque"), `só "${f}": a tela abre`);
  else ok(t.desenhar(aba).includes(txt), `só "${f}": aparece "${txt}"`);
}
entrar(pessoa(["reposicao.lancar_pronto"])); const soEntrada = t.desenhar("acompanhar");
ok(!/Ligar integração|Desligar integração/.test(soEntrada), "dar entrada NÃO libera ligar/desligar o Syntech");
entrar(pessoa(["reposicao.syntech"])); ok(/Ligar integração/.test(t.desenhar("acompanhar")), "o Syntech tem a sua própria permissão");

// 2) Um só endereço e um só componente.
const main = ler("web/src/main.tsx");
for (const r of ["estoque-reposicao", "criar-reposicao", "precisa-produzir"]) ok(new RegExp(`path="/${r}" element=\\{<Navigate to="/reposicao`).test(main), `/${r} leva para a tela única`);
ok(!/pages\/(EstoqueReposicao|CriarReposicao|ProducaoNecessidade|Reposicao)"/.test(main), "main.tsx não monta as partes da Reposição fora da tela única");
// 3) A tela não pode ter regra por pessoa (só por função).
for (const f of ["ReposicaoUnificada", "Reposicao", "EstoqueReposicao", "CriarReposicao", "ProducaoNecessidade"])
  ok(!/(\beu|\bu|\buser|getUser\(\)\??)\??\.(admin|usuario|nome|id)\b/.test(ler(`web/src/pages/${f}.tsx`)), `${f}: sem condição por administrador ou por nome`);
// 4) As listas de funções da tela e do servidor são iguais (marca descartada pelo servidor = tela incompleta).
const bloco = ler("src/permissoes.ts").split("CHAVES_FUNCAO = new Set<string>([")[1].split("]);")[0].replace(/\/\/.*$/gm, "");
const servidor = new Set([...bloco.matchAll(/"([^"]+)"/g)].map((m) => m[1]));
const sobra = t.TODAS_FUNCOES.filter((k) => !servidor.has(k));
ok(sobra.length === 0, "toda função marcável na tela é aceita pelo servidor" + (sobra.length ? ": " + sobra.join(", ") : ""));
// 5) O acesso guardado no navegador é renovado sem precisar sair e entrar.
ok(ler("web/src/components/Layout.tsx").includes("useAcessoAtual()") && ler("src/routes/acesso.ts").includes('acesso.get("/eu"'), "o acesso é renovado automaticamente");

rmSync(dir, { recursive: true, force: true });
console.log(falhas ? `\n${falhas} FALHA(S)` : "\nTudo certo.");
process.exit(falhas ? 1 : 0);
