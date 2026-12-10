// Servidor de TESTE isolado desta pasta: porta própria e banco próprio, para uma sessão não mexer no teste da outra.
//   node scripts/dev-teste.mjs            sobe o servidor (Ctrl+C para parar)
//   node scripts/dev-teste.mjs --limpo    apaga o banco de teste desta pasta antes de subir
// Os testes que falam com o servidor (teste-acesso, teste-syntech-servidor) leem o endereço em .wrangler/teste/base.txt.
import { createHash } from "node:crypto";
import { createServer } from "node:net";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";

const ESTADO = ".wrangler/teste";
if (process.argv.includes("--limpo")) rmSync(ESTADO, { recursive: true, force: true });
mkdirSync(ESTADO, { recursive: true });

// Configuração local: sem os serviços de fora (IA, atividade, agendamentos), que exigem a conta publicada.
const cfg = readFileSync("wrangler.jsonc", "utf8").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
const json = JSON.parse(cfg);
for (const k of ["ai", "services", "triggers", "observability"]) delete json[k];
json.vars = { ...json.vars, INTEGRACAO_TOKEN: "teste-local" };
writeFileSync("wrangler.teste.jsonc", JSON.stringify(json, null, 2));

// A porta sai do caminho da pasta (sempre a mesma para ela); se estiver ocupada, usa a próxima livre.
const livre = (p) => new Promise((ok) => { const s = createServer(); s.once("error", () => ok(false)); s.listen(p, "127.0.0.1", () => s.close(() => ok(true))); });
let porta = 8800 + (createHash("md5").update(process.cwd().toLowerCase()).digest().readUInt16BE(0) % 900);
while (!(await livre(porta))) porta++;
writeFileSync(ESTADO + "/base.txt", `http://localhost:${porta}`);

const W = ["node_modules/wrangler/bin/wrangler.js"];
const comum = ["-c", "wrangler.teste.jsonc", "--persist-to", ESTADO];
const m = spawnSync(process.execPath, [...W, "d1", "migrations", "apply", "DB", "--local", ...comum], { stdio: "inherit", env: { ...process.env, CI: "1" } });
if (m.status) process.exit(m.status);
// Usuário só deste banco de teste (admin / admin).
const seed = spawnSync(process.execPath, [...W, "d1", "execute", "DB", "--local", ...comum, "--command", "INSERT OR IGNORE INTO usuarios (id,nome,usuario,senha,admin,paginas,perm_configurado) VALUES ('usr_admin_teste','Admin de teste','admin','admin',1,'[]',1)"], { stdio: "ignore" });
if (seed.status) process.exit(seed.status);
console.log(`\nTeste isolado desta pasta: http://localhost:${porta}\n`);
spawn(process.execPath, [...W, "dev", "--port", String(porta), ...comum], { stdio: "inherit" }).on("exit", (c) => process.exit(c ?? 0));
