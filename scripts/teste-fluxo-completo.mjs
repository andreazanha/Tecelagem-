// FLUXO INTEIRO: cadastro enviado pela ponte do Syntech → catálogo → reposição → pedido da loja → fila para o Syntech →
// PDFs → produção → expedição → bipagem. Rotas reais, banco em memória, dados inventados. Roda antes de publicar.
// Rodar: node scripts/teste-fluxo-completo.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const dir = resolve("node_modules/.teste-fluxo");
mkdirSync(dir, { recursive: true });
const out = join(dir, "app.mjs");
const rotas = ["integracao", "loja", "pedidos", "producao", "expedicao", "reposicao"];
buildSync({
  stdin: { contents: `import { Hono } from "hono"; ${rotas.map((r) => `import { ${r} } from "./src/routes/${r}";`).join(" ")}
    export { gerarDocSite } from "./src/routes/integracao"; export const app = new Hono(); ${rotas.map((r) => `app.route("/${r}", ${r});`).join(" ")}`, resolveDir: process.cwd(), loader: "ts" },
  bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", external: ["cloudflare:*"],
});
const { app, gerarDocSite } = await import(pathToFileURL(out).href);

const db = new DatabaseSync(":memory:");
for (const f of readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(join("migrations", f), "utf8"));
const norm = (a) => a.map((x) => (x === undefined ? null : typeof x === "boolean" ? Number(x) : x));
const stmt = (sql, args = []) => {
  const exec = () => (/^\s*(select|with)/i.test(sql) || /\breturning\b/i.test(sql) ? { results: db.prepare(sql).all(...args), meta: { changes: 0 } } : { results: [], meta: { changes: Number(db.prepare(sql).run(...args).changes) } });
  return { bind: (...a) => stmt(sql, norm(a)), first: async () => db.prepare(sql).get(...args) ?? null, all: async () => ({ results: db.prepare(sql).all(...args) }), run: async () => exec(), _exec: exec };
};
const arquivos = new Map();
const env = {
  INTEGRACAO_TOKEN: "teste-local",
  DB: { prepare: (s) => stmt(s), batch: async (l) => { db.exec("BEGIN"); try { const r = l.map((s) => s._exec()); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } } },
  BUCKET: {
    put: async (k, v) => { arquivos.set(k, v); }, get: async (k) => (arquivos.has(k) ? { body: arquivos.get(k), arrayBuffer: async () => arquivos.get(k) } : null),
    list: async ({ prefix }) => ({ objects: [...arquivos.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }), delete: async (k) => { arquivos.delete(k); },
  },
};
db.prepare("INSERT INTO usuarios (id,nome,usuario,senha,admin) VALUES ('adm','Chefe','chefe_t','x',1)").run();
db.prepare("INSERT INTO sessoes (token,usuario_id,expira_em) VALUES ('ta','adm',datetime('now','+1 day'))").run();
globalThis.fetch = async () => new Response("{}", { status: 404 }); // nada sai para a internet

let falhas = 0;
const ok = (c, n, extra) => { console.log((c ? "OK   " : "FALHA") + " - " + n + (!c && extra !== undefined ? "  → " + JSON.stringify(extra).slice(0, 600) : "")); if (!c) falhas++; };
const chamar = async (metodo, url, corpo, cab) => {
  const r = await app.request(url, { method: metodo, headers: { "content-type": "application/json", ...(cab || { authorization: "Bearer ta" }) }, body: corpo ? JSON.stringify(corpo) : undefined }, env, { waitUntil() {}, passThroughOnException() {} });
  const t = await r.text();
  try { return { s: r.status, j: JSON.parse(t) }; } catch { return { s: r.status, j: { texto: t.slice(0, 300) } }; }
};
const ponte = (url, corpo) => chamar(corpo ? "POST" : "GET", "/integracao/" + url, corpo, { "x-integracao-token": "teste-local" });

// 1) CADASTRO do Syntech, como a ponte manda
const AZUL = { nome: "AZUL", numero: 1 }, VERDE = { nome: "VERDE ESCURO", numero: 14 }, CINZA = { nome: "CINZA", numero: 18 };
const prod = (ref, nome, grupo, cores, tamanhos) => ({ ref, nome, grupo, classe: "TESTE", cores, tamanhos: tamanhos.map(([tamanho, medida, v]) => ({ tamanho, medida, atacado: v, varejo: v * 2 })), preco_atacado: 0, preco_varejo: 0, estoque_geral: 0, inativo: 0 });
let r = await ponte("produtos", { itens: [
  // kit com enchimento: o código pai só tem AZUL; o verde existe nas peças
  prod("QA9000-1", "KIT TESTE QUEEN +50X50 C/ ENCHIMENTO", "PRONTA ENTREGA", [AZUL, CINZA], [["UN", "UNICO", 0]]),
  prod("QC9000-1", "KIT TESTE QUEEN +50X50", "PRONTA ENTREGA", [AZUL, CINZA], [["UN", "UNICO", 0]]),
  prod("KT9000-P", "PESEIRA TESTE", "INSUMOS KITS", [AZUL, VERDE], [["1K", "70X220", 100]]),
  prod("KT9000-C", "CAPA TESTE", "INSUMOS KITS", [AZUL, VERDE, CINZA], [["6K", "50X50", 40]]),
  prod("KT9000-A", "ALMOFADA TESTE", "INSUMOS KITS", [AZUL], [["8K", "50X50", 60]]),
  prod("9001P", "PESEIRA SOLTA", "SOFT", [AZUL], [["3K", "90X200", 120]]),
  prod("9001A", "ALMOFADA SOLTA", "SOFT", [AZUL], [["4K", "55X35", 50]]), // sem composição no Syntech: cor vem da capa
  prod("9001C", "CAPA SOLTA", "SOFT", [VERDE], [["4K", "55X35", 30]]),
] });
ok(r.s === 200, "1. ponte grava o cadastro", r.j);
r = await ponte("kits", { itens: [["QA9000-1", "KT9000-P", 1, "1K"], ["QA9000-1", "KT9000-A", 2, "8K"], ["QC9000-1", "KT9000-P", 1, "1K"], ["QC9000-1", "KT9000-C", 2, "6K"], ["KT9000-A", "KT9000-C", 1, "6K"]].map(([kit, componente, quantidade, tamanho]) => ({ kit, componente, quantidade, tamanho })) });
ok(r.s === 200 && r.j.n === 5, "1. ponte grava a composição dos kits", r.j);

// 2) CATÁLOGO (cliente e representante usam o mesmo documento)
const doc = await gerarDocSite(env);
const corId = (nome) => (doc.banco_cores || []).find((c) => c.nome.toUpperCase() === nome)?.id;
const linhaDe = (ref) => { for (const p of doc.produtos) for (const g of p.grupos || []) for (const l of g.linhas || []) if (l.cod === ref) return { p, l }; return null; };
const temCor = (ref, nome) => { const a = linhaDe(ref); return !!a && a.p.cores.some((c) => c.id_cor === corId(nome)) && !(a.l.sem_cores || []).includes(corId(nome)); };
ok(temCor("QA9000-1", "VERDE ESCURO"), "2. catálogo: kit oferece a cor que só as peças têm (almofada pela capa)", linhaDe("QA9000-1"));
ok(!temCor("QA9000-1", "CINZA"), "2. catálogo: cor só no código pai não é oferecida (peseira não tem)");
ok(temCor("9001A", "VERDE ESCURO") && !temCor("9001A", "AZUL"), "2. catálogo: almofada sem composição usa as cores da capa");
ok(temCor("9001P", "AZUL") && !temCor("9001P", "VERDE ESCURO"), "2. catálogo: peseira só nas cores dela, mesmo no anúncio com mais cores");

// 3) REPOSIÇÃO / entrada de estoque: toda cor válida aparece, com saldo zero
const rep = (await chamar("GET", "/reposicao/catalogo")).j;
const grade = rep.produtos.find((p) => p.categoria === "Pronta Entrega" && /TESTE/.test(p.nome));
const skus = (cor) => (grade?.cores.find((c) => c.nome === cor)?.itens || []).map((i) => i.sku).sort();
ok(skus("VERDE ESCURO").includes("QC9000-1") && skus("VERDE ESCURO").includes("KT9000-C"), "3. reposição: verde (só nas peças) aparece com saldo zero", skus("VERDE ESCURO"));
ok(!skus("CINZA").includes("QC9000-1") && skus("CINZA").includes("KT9000-C"), "3. reposição: kit não aparece na cor que a peseira não tem", skus("CINZA"));

// 4) PEDIDO pela loja
db.prepare("INSERT INTO clientes (id,nome,cnpj,codigo_erp,loja_status) VALUES ('c1','Loja Teste','11222333000144','901','aprovado')").run();
db.prepare("INSERT INTO loja_sessoes (token,tipo,ref,nome,expira_em) VALUES ('cli','cliente','11222333000144','Loja Teste',datetime('now','+1 day'))").run();
db.prepare("INSERT OR REPLACE INTO config (chave,valor) VALUES ('loja_erp_envio','on')").run();
const loja = { "x-loja-sessao": "cli" };
const item = (cod, corNome, qtd = 1) => { const a = linhaDe(cod); const m = (doc.banco_tamanhos || []).find((t) => t.id === a?.l.id_tamanho)?.medida; return { cod, medida: m, corNome, qtd, nome: a?.p.nome }; };
r = await chamar("POST", "/loja/pedido", { itens: [item("QA9000-1", "CINZA")], idem: "x1" }, loja);
ok(r.s === 422, "4. pedido na cor inválida é recusado", r.j);
r = await chamar("POST", "/loja/pedido", { itens: [item("QA9000-1", "VERDE ESCURO"), item("9001A", "VERDE ESCURO", 2), item("9001P", "AZUL")], idem: "x2" }, loja);
ok(r.j.ok === true, "4. pedido na cor das peças é aceito", r.j);
const pid = db.prepare("SELECT id FROM pedidos WHERE canal='loja_b2b'").get()?.id;
const gravados = db.prepare("SELECT ref, cor_grade, cod_cor FROM pedido_itens WHERE pedido_id=? ORDER BY ref").all(pid || "");
ok(gravados.length === 3 && gravados.every((i) => i.cod_cor === (i.cor_grade === "AZUL" ? 1 : 14)), "4. itens gravados com o código de cor do Syntech", gravados);

// 5) FILA para o Syntech: o kit segue peça por peça
db.prepare("UPDATE pedidos SET erp_liberado=1, erp_sync_status='pendente' WHERE id=?").run(pid);
r = await ponte("pedidos-para-erp");
const fila = r.j.pedidos?.find((p) => p.id === pid);
const enviados = (fila?.itens || []).map((i) => `${i.ref}|${i.cod_cor}|${i.qtd}`).sort();
ok(JSON.stringify(enviados) === JSON.stringify(["9001A|14|2", "9001P|1|1", "KT9000-A|14|2", "KT9000-P|14|1"]), "5. fila do Syntech: componentes, cor e quantidade", fila?.itens || r.j);

// 6) PDFs (volta aprovada do Syntech com o número)
db.prepare("UPDATE pedidos SET erp_numero=9001, numero_erp='9001', erp_sync_status='enviado', status='novo', bloqueado=0 WHERE id=?").run(pid);
r = await chamar("POST", `/pedidos/${pid}/gerar-pdfs`, {});
ok(r.s === 200 && [...arquivos.keys()].some((k) => k.endsWith(".pdf")), "6. PDFs de produção gerados", r.j);

// 7) PRODUÇÃO e liberação para a Expedição
const partes = db.prepare("SELECT parte, setor FROM producao WHERE pedido_id=?").all(pid);
ok(partes.length > 0, "7. cartões de produção criados", partes);
db.prepare("UPDATE producao SET bloqueado=0 WHERE pedido_id=?").run(pid);
for (const { parte } of partes) for (const setor of ["passadoria", "corte", "costura", "revisao"]) await chamar("POST", `/producao/${pid}/${encodeURIComponent(parte)}`, { setor });
for (const { parte } of partes) { r = await chamar("POST", `/producao/${pid}/${encodeURIComponent(parte)}`, { status: "pronto" }); ok(r.s === 200, `7. revisão finalizada (${parte})`, r.j); }
for (const { parte } of partes) await chamar("POST", `/producao/${pid}/${encodeURIComponent(parte)}`, { setor: "expedicao" });
await chamar("GET", "/expedicao"); // a tela da Expedição é quem cria o registro do pedido que chegou
let ex = db.prepare("SELECT fase FROM expedicao WHERE pedido_id=?").get(pid);
ok(ex?.fase === "expedicao", "7. pedido está na Expedição", { ex, prod: db.prepare("SELECT parte,setor,status FROM producao WHERE pedido_id=?").all(pid) });

// 8) ETIQUETAS e BIPAGEM
const conf = (await chamar("GET", `/pedidos/${pid}/conferencia?fase=expedicao`)).j;
const pecas = (conf.pecas || []).filter((p) => p.nivel === "peca");
const resumo = pecas.map((p) => `${p.tipo}|${p.cor}|${p.tamanho}`).sort();
ok(pecas.length === 6 && new Set(pecas.map((p) => p.codigo)).size === 6, "8. uma etiqueta por peça, códigos únicos", resumo);
ok(pecas.filter((p) => p.cor === "AZUL").length === 1 && pecas.filter((p) => p.cor === "VERDE ESCURO").length === 5, "8. cor certa em cada etiqueta", resumo);
const bipar = async (codigo) => (await chamar("POST", `/pedidos/${pid}/conferencia-bipar`, { codigo, fase: "expedicao" })).j;
const bipadas = () => db.prepare("SELECT COUNT(*) n FROM peca_codigo WHERE pedido_id=? AND tipo<>'Kit' AND bipado_em IS NOT NULL").get(pid).n;
if (pecas.length) {
  await bipar(pecas[0].codigo); await bipar(pecas[0].codigo);
  ok(bipadas() === 1, "8. o mesmo código não conta duas vezes", bipadas());
  for (const p of pecas.slice(1)) await bipar(p.codigo);
  ok(bipadas() === pecas.length, "8. todas as peças conferidas na Expedição", bipadas());
}
const antes = pecas.map((p) => p.codigo).join();
const depois = ((await chamar("GET", `/pedidos/${pid}/conferencia?fase=expedicao`)).j.pecas || []).filter((p) => p.nivel === "peca").map((p) => p.codigo).join();
ok(antes === depois, "8. reimprimir mantém os mesmos códigos");

console.log(falhas ? `\n${falhas} FALHA(S)` : "\nTudo certo.");
process.exit(falhas ? 1 : 0);
