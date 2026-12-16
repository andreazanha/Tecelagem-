// Testa a TRAVA DE TEMPO da ponte: roda o bridge/sync.js de verdade, com um Syntech de mentira que
// deixa a criação do cliente sem resposta (o que aconteceu em 16/12/2026).
//   node scripts/teste-ponte-limite.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";

const fonte = fs.readFileSync(new URL("../bridge/sync.js", import.meta.url), "utf8");
let falhas = 0;
const confere = (nome, ok, extra = "") => { if (!ok) falhas++; console.log((ok ? "ok   " : "ERRO ") + nome + (ok || !extra ? "" : " — " + extra)); };

// trava: qual gravação/consulta nunca responde
const firebirdFalso = (trava) => `
const db = {
  query(sql, p, cb) { if (${JSON.stringify(trava)} && sql.includes(${JSON.stringify(trava)})) { setInterval(() => {}, 1000); return; }
    setImmediate(() => cb(null, sql.includes("app_clientes_insert_v2") ? [{ CODIGO: 900 }] : [])); },
  transaction(_i, cb) { cb(null, { query: (s, p, c) => c(null, []), commit: (c) => c(), rollback: (c) => c() }); },
  detach() {},
};
module.exports = { attach: (_o, cb) => setImmediate(() => cb(null, db)), ISOLATION_READ_COMMITTED: [] };
`;

async function rodar(trava, extraConfig) {
  const chamadas = [];
  const srv = http.createServer((req, res) => {
    let corpo = ""; req.on("data", (d) => (corpo += d)); req.on("end", () => {
      const rota = req.url.split("?")[0].replace("/api/integracao/", "");
      chamadas.push({ rota, corpo });
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(rota === "clientes-para-erp" ? { clientes: [{ id: "c1", nome: "Cliente Teste", cnpj: "19726370000139" }] } : {}));
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ponte-"));
  fs.mkdirSync(path.join(dir, "node_modules", "node-firebird"), { recursive: true });
  // sem package.json a ponte sairia vasculhando as pastas de cima atrás da biblioteca
  fs.writeFileSync(path.join(dir, "node_modules", "node-firebird", "package.json"), "{\"name\":\"node-firebird\",\"main\":\"index.js\"}");
  fs.writeFileSync(path.join(dir, "node_modules", "node-firebird", "index.js"), firebirdFalso(trava));
  fs.writeFileSync(path.join(dir, "sync.js"), fonte);
  fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify({ firebird: { database: "x", password: "x" }, api: { base: `http://127.0.0.1:${srv.address().port}`, token: "t" }, ...extraConfig }));
  let saida = "";
  const inicio = Date.now();
  const p = spawn(process.execPath, ["sync.js", "--once"], { cwd: dir });
  p.stdout.on("data", (d) => (saida += d)); p.stderr.on("data", (d) => (saida += d));
  const codigo = await new Promise((r) => { const t = setTimeout(() => { p.kill(); r("PRESA"); }, 30000); p.on("exit", (c) => { clearTimeout(t); r(c); }); });
  srv.close(); try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* o Windows às vezes segura a pasta */ }
  return { codigo, saida, chamadas, seg: (Date.now() - inicio) / 1000 };
}
const onde = (r, rota) => r.chamadas.findIndex((c) => c.rota === rota);

let r = await rodar(null, { limiteClienteSegundos: 3, limiteRodadaSegundos: 25 });
confere("sem trava: a rodada termina normal", r.codigo === 0 && r.saida.includes("fim (--once)"), r.saida);
confere("sem trava: cliente criado e confirmado", onde(r, "cliente-erp-gravado") >= 0, r.saida);
confere("sem trava: não espera o limite para sair", r.seg < 15, r.seg + "s");

r = await rodar("app_clientes_insert_v2", { limiteClienteSegundos: 3, limiteRodadaSegundos: 25 });
confere("cadastro travado: a ponte se encerra sozinha", r.codigo === 1 && r.seg < 20, r.codigo + " " + r.seg + "s\n" + r.saida);
confere("cadastro travado: avisa o sistema do erro", r.chamadas.some((c) => c.rota === "cliente-erp-erro" && c.corpo.includes("não respondeu")), r.saida);
confere("cadastro travado: o resto da rodada já tinha sido feito", r.saida.indexOf("sem pedidos novos") >= 0 && r.saida.indexOf("sem pedidos novos") < r.saida.indexOf("clientes→ERP"), r.saida);

r = await rodar("FROM PRAZO", { limiteRodadaSegundos: 4 });
confere("travada em qualquer outro ponto: encerra pelo limite da rodada", r.codigo === 1 && r.saida.includes("limite de tempo"), r.codigo + "\n" + r.saida);

console.log(falhas ? falhas + " FALHA(S)" : "TUDO CERTO"); process.exit(falhas ? 1 : 0);
