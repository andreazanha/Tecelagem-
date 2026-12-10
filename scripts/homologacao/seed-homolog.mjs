// Pedidos e usuários FICTÍCIOS para a homologação (só o banco de teste). Gera seed.sql e sessoes.json (tokens, fora do git).
import { DatabaseSync } from "node:sqlite";
import { writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
const T = "C:/Users/Usuario/Downloads/bigtricot-teste";
const db = new DatabaseSync(T + "/homolog.db", { readOnly: true });
const q = (s, ...a) => db.prepare(s).all(...a);
const lit = (v) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const ins = (t, o) => `INSERT OR REPLACE INTO ${t} (${Object.keys(o).join(",")}) VALUES (${Object.values(o).map(lit).join(",")});`;
const L = [];
const base = q("SELECT * FROM pedidos WHERE numero_erp='C1001'")[0];
const fab = q("SELECT * FROM pedido_itens WHERE pedido_id=? AND COALESCE(kit,0)=0", base.id);
// um pedido real com PARTE 1 e PARTE 2 empresta os itens (sem dados do cliente)
const doisPartes = q("SELECT pedido_id FROM producao WHERE parte='parte-1' LIMIT 1")[0]?.pedido_id;
const itens12 = doisPartes ? q("SELECT * FROM pedido_itens WHERE pedido_id=? AND COALESCE(kit,0)=0", doisPartes) : [];

for (const [comp, n, tam] of [["KT900P", 1, "70X250"], ["KT900C", 2, "50X50"]]) L.push(ins("erp_kit_receita", { kit_ref: "KT900", componente_ref: comp, quantidade: n, tamanho: tam }));
for (const [ref, tam, saldo] of [["KT900P", "70X250", 20], ["KT900C", "50X50", 40], ["ED77C", "5", 8]])
  L.push(ins("erp_estoque", { chave: ref + "|AREIA|" + tam, produto: "TESTE HOMOLOG", ref, cor: "AREIA", tamanho: tam, saldo }));

const KIT = (qtd) => ({ produto: "KIT TESTE HOMOLOG", ref: "KT900", cor_grade: "AREIA", tamanho: "Kit", erp_tamanho: "U", qtd, kit: 1, parte: "unico" });
const ED = (qtd) => ({ produto: "CAPA EDICAO 50X50", ref: "ED77C", cor_grade: "AREIA", tamanho: "50X50", erp_tamanho: "5", qtd, kit: 1, parte: "unico" });
function pedido(id, numero, nome, { itens = [], kit = 0, ed = 0, origens = null }) {
  L.push(ins("pedidos", { ...base, id, numero_erp: numero, codigo_pai: origens ? "9900" : null, cliente_nome: "TESTE HOMOLOGAÇÃO " + nome, cliente_cnpj: null, cliente_id: null, reposicao: 0, status: "novo", bloqueado: 0, erp_sync_status: "enviado", created_at: "2026-12-10 04:00:00" }));
  let n = 0;
  const por = origens || [null];
  const reserva = {};
  for (const o of por) {
    const extra = [];
    if (kit) { extra.push(KIT(kit)); for (const [r, t, m] of [["KT900P", "70X250", 1], ["KT900C", "50X50", 2]]) reserva[r + "|" + t] = (reserva[r + "|" + t] || 0) + kit * m; }
    if (ed) { extra.push(ED(ed)); reserva["ED77C|5"] = (reserva["ED77C|5"] || 0) + ed; }
    for (const it of [...itens, ...extra]) L.push(ins("pedido_itens", { ...it, id: `${id}-${n++}`, pedido_id: id, origem: o, origem_cliente: o ? "Cliente " + o : null }));
  }
  let r = 0;
  for (const [k, qtd] of Object.entries(reserva)) { const [ref, tam] = k.split("|"); L.push(ins("erp_reserva", { id: `${id}-r${r++}`, pedido_id: id, ref, cor: "AREIA", tamanho: tam, qtd, criado_em: "2026-12-10 04:00:00" })); }
}
pedido("homolog-fab", "H9001", "individual", { itens: fab });
pedido("homolog-est", "H9002", "só estoque", { kit: 2, ed: 1 });
pedido("homolog-misto", "H9003", "misto", { itens: fab.slice(0, 3), kit: 1, ed: 1 });
pedido("homolog-expl", "H9101, H9102", "juntado", { itens: fab.slice(0, 2), ed: 1, origens: ["H9101", "H9102"] });
if (itens12.length) pedido("homolog-p12", "H9004", "P1 e P2", { itens: itens12 });
pedido("homolog-falhas", "H9005", "falhas e concorrência", { itens: fab });
pedido("homolog-seu", "H9006", "para o André testar", { itens: fab, kit: 2, ed: 1 });

const sessoes = {};
for (const [id, nome, admin, paginas] of [["homolog-robo", "Robô de teste (admin)", 1, "[]"], ["homolog-limitado", "Robô sem permissão", 0, '["tecelagem"]']]) {
  L.push(ins("usuarios", { id, nome, usuario: id, senha: "x", admin, paginas }));
  const token = randomBytes(32).toString("hex");
  sessoes[id] = token;
  L.push(`INSERT INTO sessoes (token, usuario_id, expira_em) VALUES (${lit(token)}, ${lit(id)}, datetime('now','+2 days'));`);
}
// usuário "configurado" sem nenhuma função: serve para testar os bloqueios
L.push(ins("usuario_permissoes", { usuario_id: "homolog-limitado", permissao: "nenhuma.funcao" }));
L.push(ins("config", { chave: "parcial_v2", valor: "1" }));
L.push(ins("config", { chave: "separacao_exige_etiqueta", valor: "0" }));
writeFileSync(T + "/seed.sql", L.join("\n"));
writeFileSync(T + "/sessoes.json", JSON.stringify(sessoes));
console.log("comandos:", L.length, "| P1/P2:", itens12.length ? "sim" : "não");
