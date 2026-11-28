// =====================================================================
// Big Tricot Financeiro — Worker (Hono). Sistema INDEPENDENTE.
// Atende /api/* e serve a SPA (React/Vite) pro resto.
// Barreira de sessão: tudo em /api/* exige login, menos as rotas públicas
// (login e o bootstrap do primeiro acesso).
// =====================================================================
import { Hono } from "hono";
import { usuarioLogado, type UsuarioAuth } from "./sessao";
import auth from "./routes/auth";
import contasPagar from "./routes/contas-pagar";
import cadastros from "./routes/cadastros";
import dashboard from "./routes/dashboard";
import recorrencias, { gerarRecorrencias } from "./routes/recorrencias";

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  BUCKET: R2Bucket;
}

// Variáveis que colocamos no contexto (o usuário logado).
type Vars = { usuario: UsuarioAuth };

const app = new Hono<{ Bindings: Env; Variables: Vars }>();

// ---- Cabeçalhos de segurança em toda resposta ----
app.use("*", async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
  c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
});

// ---- Rotas públicas (não exigem sessão) ----
function rotaPublica(path: string): boolean {
  return (
    path === "/api/health" ||
    path === "/api/auth/login" ||
    path === "/api/auth/bootstrap" ||
    path === "/api/auth/estado"
  );
}

// ---- Barreira: todo /api/* exige login (menos as públicas) ----
app.use("/api/*", async (c, next) => {
  const path = new URL(c.req.url).pathname;
  if (rotaPublica(path)) return next();
  const u = await usuarioLogado(c.env, c);
  if (!u) return c.json({ error: "nao_autenticado", relogar: true }, 401);
  c.set("usuario", u);
  return next();
});

app.get("/api/health", (c) => c.json({ ok: true, sistema: "bigtricot-financeiro" }));

// ---- Módulos ----
app.route("/api/auth", auth);
app.route("/api/contas-pagar", contasPagar);
app.route("/api/cadastros", cadastros);
app.route("/api/dashboard", dashboard);
app.route("/api/recorrencias", recorrencias);

// ---- Qualquer outra coisa: a SPA (assets) ----
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

// fetch (HTTP) + scheduled (cron diário: gera as contas fixas do mês).
export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(gerarRecorrencias(env));
  },
};
