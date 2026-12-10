import { existsSync, readFileSync } from "node:fs";
// Testa o servidor num banco LOCAL (wrangler dev) — nunca em produção.
//   BASE=http://localhost:8787 node scripts/teste-syntech-servidor.mjs   (banco local; INTEGRACAO_TOKEN=teste-local)
import { execFileSync } from "node:child_process";
import fs from "node:fs";
const BASE = process.env.BASE || (existsSync(".wrangler/teste/base.txt") ? readFileSync(".wrangler/teste/base.txt", "utf8").trim() : "http://localhost:8787");
if (!/localhost|127\.0\.0\.1/.test(BASE)) throw new Error("este teste só roda em ambiente local");
// Mesmo banco do servidor de teste desta pasta (scripts/dev-teste.mjs).
const BANCO = existsSync(".wrangler/teste/base.txt") ? ["-c", "wrangler.teste.jsonc", "--persist-to", ".wrangler/teste"] : [];
const sql = (comando) => {
  fs.writeFileSync(".teste.sql", comando);
  const s = execFileSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "d1", "execute", "DB", "--local", ...BANCO, "--json", "--file", ".teste.sql"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  return JSON.parse(s.slice(s.indexOf("["))).flatMap((x) => x.results || []);
};
const um = (q) => { const s = execFileSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "d1", "execute", "DB", "--local", ...BANCO, "--json", "--command", q], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); return JSON.parse(s.slice(s.indexOf("[")))[0].results; };
const api = async (rota, corpo) => {
  const r = await fetch(BASE + "/api/integracao/" + rota, { method: corpo ? "POST" : "GET", headers: { "Content-Type": "application/json", "X-Integracao-Token": "teste-local" }, body: corpo && JSON.stringify(corpo) });
  return r.json();
};
let falhas = 0;
const confere = (nome, ok, extra = "") => { if (!ok) falhas++; console.log((ok ? "ok   " : "ERRO ") + nome + (extra ? " — " + extra : "")); };

sql(`DELETE FROM cliente_erp; DELETE FROM pedido_erp_conferencia; DELETE FROM pedido_itens WHERE pedido_id LIKE 'ts-%'; DELETE FROM pedidos WHERE id LIKE 'ts-%'; DELETE FROM clientes WHERE codigo_erp IN ('901','902');
INSERT INTO erp_prazos (codigo, descricao) VALUES ('1','À VISTA'),('8','30-60-90') ON CONFLICT(codigo) DO NOTHING;
INSERT INTO clientes (id, nome, cnpj, codigo_erp, endereco, bairro) VALUES ('ts-c1','LOJA TESTE SYNTECH','11222333000144','901','','Bairro digitado aqui');
INSERT INTO pedidos (id, tipo, canal, cliente_id, cliente_nome, cliente_cnpj, valor_total, erp_sync_status, erp_liberado, loja_cod_prazo, loja_forma_desc, observacao, data_entrega) VALUES ('ts-p1','pedido','loja_b2b','ts-c1','LOJA TESTE SYNTECH','11222333000144',100,'pendente',1,'8','30-60-90','Entregar cedo','2027-01-15');
INSERT INTO pedidos (id, tipo, canal, cliente_id, cliente_nome, cliente_cnpj, valor_total, erp_sync_status, erp_liberado, loja_forma_desc) VALUES ('ts-p2','pedido','loja_b2b','ts-c1','LOJA TESTE SYNTECH','11222333000144',100,'pendente',1,'à vista');
INSERT INTO pedido_itens (id, pedido_id, produto, ref, qtd, valor_unit, erp_tamanho, parte) VALUES ('ts-i1','ts-p1','Manta','1012',2,50,'U','unico'),('ts-i2','ts-p2','Manta','1012',2,50,'U','unico');`);

const syn = { codigo: "901", cnpj: "11222333000144", nome: "LOJA TESTE SYNTECH", fantasia: "Loja Teste", fone: "4733330000", celular: "47999990000", cidade: "Blumenau", uf: "SC", guia: "0",
  inscricao_estadual: "255000111", contato: "Maria", email: "compras@teste.com", cep: "89000-000", endereco: "Rua das Flores", numero: "10", complemento: "Sala 2", bairro: "Centro",
  entrega: { endereco: "Rua do Depósito", numero: "99", cidade: "Itajaí", uf: "SC" }, cobranca: {} };
const ler = () => um("SELECT endereco, numero, complemento, bairro, cep, cidade, email, inscricao_estadual, razao_social, contato FROM clientes WHERE id='ts-c1'")[0];

await api("clientes-sync", { clientes: [syn] });
let c = ler();
confere("endereço completo importado", c.endereco === "Rua das Flores" && c.numero === "10" && c.cep === "89000-000" && c.cidade === "Blumenau" && c.email === "compras@teste.com" && c.inscricao_estadual === "255000111" && c.contato === "Maria");
confere("o que foi digitado aqui não é sobrescrito na 1ª vez", c.bairro === "Bairro digitado aqui", c.bairro);
await api("clientes-sync", { clientes: [{ ...syn, endereco: "Rua Nova", email: "" }] });
c = ler();
confere("mudança no Syntech atualiza aqui", c.endereco === "Rua Nova", c.endereco);
confere("campo vazio do Syntech não apaga", c.email === "compras@teste.com");
um("UPDATE clientes SET complemento='Fundos' WHERE id='ts-c1'");
await api("clientes-sync", { clientes: [{ ...syn, complemento: "Sala 3" }] });
confere("edição feita à mão aqui é preservada", ler().complemento === "Fundos", ler().complemento);
const guard = JSON.parse(um("SELECT dados FROM cliente_erp WHERE cliente_id='ts-c1'")[0].dados);
confere("endereço de entrega guardado separado", guard.entrega.endereco === "Rua do Depósito" && c.endereco !== guard.entrega.endereco);
await api("clientes-sync", { clientes: [{ codigo: "902", cnpj: "99888777000166", nome: "CLIENTE NOVO TESTE", endereco: "Av. Um", numero: "1", cep: "88000-000", cidade: "Floripa", uf: "SC" }] });
confere("cliente novo já entra com endereço", um("SELECT endereco FROM clientes WHERE codigo_erp='902'")[0]?.endereco === "Av. Um");
await api("clientes-sync", { clientes: [{ codigo: "901", cnpj: "11222333000144", nome: "LOJA TESTE SYNTECH" }] });
confere("ponte antiga (só resumo) não quebra nem apaga", ler().endereco === "Rua das Flores" && ler().complemento === "Fundos");

um("UPDATE config SET valor='teste' WHERE chave='loja_erp_envio'");
const fila = await api("pedidos-para-erp");
const p1 = fila.pedidos.find((p) => p.id === "ts-p1"), p2 = fila.pedidos.find((p) => p.id === "ts-p2");
confere("pedido leva condição, entrega e observação", p1?.cod_prazo === "8" && p1.forma_desc === "30-60-90" && p1.data_entrega === "2027-01-15" && p1.observacao === "Entregar cedo", JSON.stringify([p1?.cod_prazo, p1?.data_entrega]));
confere("condição escrita igual à do Syntech acha o código", p2?.cod_prazo === "1", String(p2?.cod_prazo));

um("UPDATE pedidos SET erp_sync_status='enviado', erp_numero=9001, erp_sync_em=datetime('now') WHERE id='ts-p1'");
let conf = await api("pedidos-conferir");
const k = conf.pedidos.find((p) => p.id === "ts-p1");
confere("pedido enviado entra na conferência com peças e valor", k?.numero_erp === 9001 && k.pecas === 2 && k.valor === 100);
await api("pedido-erp-conferido", { id: "ts-p1", numero_erp: 9001, no_erp: { cod_prazo: 3 }, divergencias: [{ campo: "Condição de pagamento", catalogo: "30-60-90", syntech: "30" }] });
conf = await api("pedidos-conferir");
confere("conferido não volta para a fila", !conf.pedidos.some((p) => p.id === "ts-p1"));
confere("divergência fica no histórico do pedido", um("SELECT descricao FROM pedido_historico WHERE pedido_id='ts-p1' AND tipo='conferencia_erp'")[0]?.descricao?.includes("Condição de pagamento"));
confere("conferência NÃO muda o status nem reenvia", um("SELECT erp_sync_status AS s FROM pedidos WHERE id='ts-p1'")[0].s === "enviado");
fs.rmSync(".teste.sql", { force: true });
console.log(falhas ? falhas + " FALHA(S)" : "TUDO CERTO"); process.exit(falhas ? 1 : 0);
