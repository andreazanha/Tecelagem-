#!/usr/bin/env node
// Cliente do USUÁRIO IA (Claude). Uso:
//   node scripts/ia.mjs GET /api/produtos
//   node scripts/ia.mjs POST /api/cores '{"nome":"AREIA"}' [--aprov 12] [--idem minha-chave]
// Variáveis de ambiente (guardadas no computador do André, NUNCA no repositório):
//   BIGTRICOT_IA_URL    a API fica em https://rolagem-de-fase.andre-sellmac.workers.dev (o sistema./pedidos. só embutem esse endereço)
//   BIGTRICOT_IA_TOKEN  gerado em Acessos > Usuário IA > Gerar token
// A trava é no servidor: bloqueado => 403; exige aprovação => 202 + aprovacao_id (o André aprova
// na tela Usuário IA; depois repita a MESMA chamada com --aprov <id>). Escrita sem --idem ganha
// uma chave automática estável (método+caminho+corpo) para não duplicar se repetir.
import { createHash } from "node:crypto";

const [metodo, caminho, corpo = "", ...resto] = process.argv.slice(2);
const flag = (n) => { const i = resto.indexOf(n); return i >= 0 ? resto[i + 1] : ""; };
const url = process.env.BIGTRICOT_IA_URL, token = process.env.BIGTRICOT_IA_TOKEN;
if (!url || !token) { console.error("Faltam BIGTRICOT_IA_URL / BIGTRICOT_IA_TOKEN no ambiente."); process.exit(2); }
if (!metodo || !caminho) { console.error("Uso: node scripts/ia.mjs METODO /api/caminho ['{json}'] [--aprov ID] [--idem CHAVE]"); process.exit(2); }

// Git Bash (Windows) transforma /api/x em C:/Program Files/Git/api/x: desfaz isso.
const cam = caminho.replace(/^[A-Za-z]:.*?Git(?=\/api)/, "");
const m = metodo.toUpperCase();
const h = { Authorization: `Bearer ${token}` };
if (m !== "GET") {
  h["Content-Type"] = "application/json";
  h["Idempotency-Key"] = flag("--idem") || createHash("sha256").update(m + cam + corpo).digest("hex").slice(0, 40);
}
const aprov = flag("--aprov");
if (aprov) h["X-Aprovacao-Id"] = aprov;

const r = await fetch(url.replace(/\/$/, "") + cam, { method: m, headers: h, body: m === "GET" || !corpo ? undefined : corpo });
const txt = await r.text();
console.log(`HTTP ${r.status}${r.headers.get("idempotent-replay") ? " (repetição: resultado guardado)" : ""}`);
console.log(txt.length > 20000 && !resto.includes("--tudo") ?txt.slice(0, 20000) + "\n…(cortado)" : txt);
process.exitCode = r.ok ? 0 : r.status === 202 ? 3 : 1; // (sem process.exit: evita erro de handle no Windows)
