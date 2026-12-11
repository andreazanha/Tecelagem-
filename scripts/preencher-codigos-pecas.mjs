// Preenche o código individual (componente_ref/componente_nome) das peças de kit que JÁ existem.
// NÃO escreve na produção: lê os pedidos de agora (só SELECT) e gera, na pasta de saída,
// o backup, a lista para conferência, aplicar.sql e reverter.sql. Aplicar depende de autorização.
//
//   node scripts/preencher-codigos-pecas.mjs --saida <pasta>      gera tudo e faz o ensaio
//   node scripts/preencher-codigos-pecas.mjs --conferir <pasta>   depois de aplicar (ou reverter): compara com o backup
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const NOVAS = ["componente_ref", "componente_nome"];
const BANCO = "rolagem-de-fase";

function lerProducao(sql) {
  if (!/^\s*SELECT\b/i.test(sql) || sql.includes(";")) throw new Error("Esta rotina só lê a produção.");
  const s = execFileSync(process.execPath, [resolve("node_modules/wrangler/bin/wrangler.js"), "d1", "execute", BANCO, "--remote", "--json", "--command", sql], { encoding: "utf8", maxBuffer: 1 << 28 });
  return JSON.parse(s.slice(s.indexOf("[")))[0].results;
}

export function lerDados(ler) {
  return {
    pecas: ler("SELECT * FROM peca_codigo ORDER BY codigo"),
    pedidos: ler("SELECT id, numero_erp, status, excluido_em, cancelado_em, valor_total, erp_sync_status, erp_status, producao_numero FROM pedidos ORDER BY id"),
    expedicao: ler("SELECT pedido_id, fase, status FROM expedicao"),
    receita: ler("SELECT upper(trim(kit_ref)) AS kit, upper(trim(componente_ref)) AS comp, quantidade, tamanho, atualizado_em FROM erp_kit_receita ORDER BY 1, 2"),
    produtos: ler("SELECT upper(trim(ref)) AS ref, nome, cores, tamanhos, inativo, atualizado_em FROM erp_produtos"),
  };
}

const json = (s) => { try { return JSON.parse(s || "[]"); } catch { return []; } };
const txt = (s) => String(s ?? "").trim().toUpperCase().replace(/\s+/g, " ");
/** "90×2,00" e "90X200" são a mesma medida. */
export const medida = (s) => String(s ?? "").split(/[x×]/i).map((p) => { const n = parseFloat(p.replace(",", ".")); return n < 10 ? Math.round(n * 100) : Math.round(n); }).join("x");
const letra = (c) => (c.match(/\d-?([PMCA])$/) || [])[1] || "";
const papelDoCodigo = (c) => ("PM".includes(letra(c)) && letra(c) ? "principal" : letra(c) ? "almofada" : "");
const papelDaPeca = (t) => (/^(Peseira|Manta|Peça principal)/i.test(t || "") ? "principal" : /^(Almofada|Capa)/i.test(t || "") ? "almofada" : "");

/** Pedidos já faturados (o próprio, o pedido da loja que o gerou, ou no Transporte): não são alterados. */
export function faturados(d) {
  const faturado = (p) => p.erp_sync_status === "faturado" || Number(p.erp_status) === 30;
  const numeros = new Set(d.pedidos.filter(faturado).map((p) => p.producao_numero).filter(Boolean));
  const transporte = new Set(d.expedicao.filter((e) => e.fase === "transporte").map((e) => e.pedido_id));
  return new Set(d.pedidos.filter((p) => faturado(p) || transporte.has(p.id) || (p.numero_erp && numeros.has(p.numero_erp))).map((p) => p.id));
}

/** Monta a lista. O código vem SÓ da composição do Syntech; nunca do nome do produto. */
export function planejar(d) {
  const produto = new Map(d.produtos.map((p) => [p.ref, p]));
  const pedido = new Map(d.pedidos.map((p) => [p.id, p]));
  const etapa = new Map(d.expedicao.map((e) => [e.pedido_id, "Expedição: " + e.fase]));
  const receita = new Map();
  for (const r of d.receita) (receita.get(r.kit) || receita.set(r.kit, []).get(r.kit)).push(r);
  const fora = faturados(d);
  const grupos = new Map();
  for (const u of d.pecas) {
    const p = pedido.get(u.pedido_id);
    if (u.nivel !== "peca" || u.grupo == null || !p || p.excluido_em || p.cancelado_em || fora.has(p.id) || u.componente_ref) continue;
    const k = u.pedido_id + "|" + u.grupo;
    (grupos.get(k) || grupos.set(k, []).get(k)).push(u);
  }
  const linhas = [];
  for (const pecas of grupos.values()) {
    pecas.sort((a, b) => a.seq - b.seq);
    const kit = txt(pecas[0].ref);
    const comps = (receita.get(kit) || []).flatMap((r) => Array(Math.max(1, Math.round(r.quantidade))).fill(r));
    const fila = { principal: comps.filter((r) => papelDoCodigo(r.comp) === "principal"), almofada: comps.filter((r) => papelDoCodigo(r.comp) === "almofada") };
    const total = { principal: fila.principal.length, almofada: fila.almofada.length };
    const tem = { principal: 0, almofada: 0 };
    for (const u of pecas) if (papelDaPeca(u.tipo)) tem[papelDaPeca(u.tipo)]++;
    for (const u of pecas) {
      const papel = papelDaPeca(u.tipo);
      const obs = [];
      let r = null;
      if (!comps.length) obs.push("Kit sem composição no Syntech");
      else if (!papel) obs.push("Tipo da peça não reconhecido");
      else if (tem[papel] !== total[papel]) obs.push("Quantidade de peças diferente da composição");
      else r = fila[papel].shift();
      const p = r ? produto.get(r.comp) : null;
      let corSyntech = "", medidaSyntech = "";
      if (r && !p) obs.push("Código da composição não existe no cadastro");
      if (p) {
        if (Number(p.inativo)) obs.push("Código inativo no Syntech");
        corSyntech = json(p.cores).map((c) => c.nome).find((n) => txt(n) === txt(u.cor)) || "";
        if (!corSyntech) obs.push("Cor não cadastrada neste código");
        medidaSyntech = json(p.tamanhos).find((t) => txt(t.tamanho) === txt(r.tamanho))?.medida || "";
        if (!medidaSyntech) obs.push("Tamanho da composição sem medida no cadastro");
        else if (medida(medidaSyntech) !== medida(u.tamanho)) obs.push("Medida do pedido diferente da composição");
      }
      const ped = pedido.get(u.pedido_id);
      linhas.push({
        pedido: ped.numero_erp || ped.id.slice(0, 6), etapa: etapa.get(u.pedido_id) || "Produção", barras: u.codigo, kit: u.produto, cor: u.cor, medida: u.tamanho,
        tipo: u.tipo, codigoKit: kit, codigo: r && p ? r.comp : "", nome: r && p ? String(p.nome || "").trim() : "", corSyntech, medidaSyntech,
        situacao: obs.length ? "Conferir" : "Pode preencher", conferir: obs.join(" / "), bipada: u.bipado_em ? "Sim" : "Não", separada: u.separado_em ? "Sim" : "Não",
      });
    }
  }
  return linhas;
}

const sqlTexto = (s) => "'" + String(s).replace(/'/g, "''") + "'";
export function gerarSql(linhas) {
  const ok = linhas.filter((l) => l.situacao === "Pode preencher");
  return {
    // só mexe em linha ainda vazia; reverter só desfaz o que foi escrito aqui
    aplicar: ok.map((l) => `UPDATE peca_codigo SET componente_ref=${sqlTexto(l.codigo)}, componente_nome=${sqlTexto(l.nome)} WHERE codigo=${sqlTexto(l.barras)} AND componente_ref IS NULL;`).join("\n") + "\n",
    reverter: ok.map((l) => `UPDATE peca_codigo SET componente_ref=NULL, componente_nome=NULL WHERE codigo=${sqlTexto(l.barras)} AND componente_ref=${sqlTexto(l.codigo)};`).join("\n") + "\n",
    quantas: ok.length,
  };
}

/** Compara duas fotos de peca_codigo: tudo, menos as duas colunas novas, tem de ser idêntico. */
export function comparar(antes, depois) {
  const semNovas = (r) => JSON.stringify(Object.entries(r).filter(([k]) => !NOVAS.includes(k)).sort());
  const d = new Map(depois.map((r) => [r.codigo, r]));
  const sumiram = antes.filter((r) => !d.has(r.codigo)).length;
  const alteradas = antes.filter((r) => d.has(r.codigo) && semNovas(r) !== semNovas(d.get(r.codigo))).length;
  const preenchidas = depois.filter((r) => r.componente_ref).length;
  return { antes: antes.length, depois: depois.length, sumiram, alteradas, preenchidas };
}

/** Aplica e reverte numa cópia em memória feita com os dados de agora. */
export function ensaiar(pecas, sql) {
  const db = new DatabaseSync(":memory:");
  const cols = [...new Set([...Object.keys(pecas[0] || { codigo: "" }), ...NOVAS])];
  db.exec(`CREATE TABLE peca_codigo (${cols.map((c) => `"${c}"`).join(",")})`);
  const ins = db.prepare(`INSERT INTO peca_codigo VALUES (${cols.map(() => "?").join(",")})`);
  for (const r of pecas) ins.run(...cols.map((c) => r[c] ?? null));
  const foto = () => db.prepare("SELECT * FROM peca_codigo ORDER BY codigo").all().map((r) => ({ ...r }));
  const antes = foto();
  db.exec(sql.aplicar);
  const aplicado = comparar(antes, foto());
  db.exec(sql.reverter);
  const revertido = comparar(antes, foto());
  const voltouIgual = JSON.stringify(antes) === JSON.stringify(foto());
  return { aplicado, revertido, voltouIgual, ok: !aplicado.sumiram && !aplicado.alteradas && aplicado.antes === aplicado.depois && aplicado.preenchidas - revertido.preenchidas === sql.quantas && voltouIgual };
}

const csv = (cab, linhas) => "﻿" + [cab, ...linhas].map((r) => r.map((v) => '"' + String(v ?? "").replace(/"/g, '""') + '"').join(";")).join("\r\n") + "\r\n";

function principal() {
  const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
  const conferir = arg("--conferir"), saida = arg("--saida");
  if (conferir) {
    const backup = JSON.parse(readFileSync(join(conferir, "backup.json"), "utf8"));
    console.log(comparar(backup.pecas, lerProducao("SELECT * FROM peca_codigo ORDER BY codigo")));
    return;
  }
  if (!saida) { console.log("Use --saida <pasta> ou --conferir <pasta>"); process.exit(1); }
  mkdirSync(saida, { recursive: true });
  const d = lerDados(lerProducao);
  writeFileSync(join(saida, "backup.json"), JSON.stringify({ feito_em: new Date().toISOString(), ...d }));
  const linhas = planejar(d), sql = gerarSql(linhas);
  writeFileSync(join(saida, "aplicar.sql"), sql.aplicar);
  writeFileSync(join(saida, "reverter.sql"), sql.reverter);
  writeFileSync(join(saida, "conferencia.csv"), csv(
    ["Pedido", "Etapa", "Código de barras (não muda)", "Kit", "Cor", "Medida", "Tipo gravado", "Código do kit (interno)", "Código individual", "Nome no Syntech", "Cor no Syntech", "Medida no Syntech", "Situação", "O que conferir", "Já bipada", "Já separada"],
    linhas.map((l) => [l.pedido, l.etapa, l.barras, l.kit, l.cor, l.medida, l.tipo, l.codigoKit, l.codigo, l.nome, l.corSyntech, l.medidaSyntech, l.situacao, l.conferir, l.bipada, l.separada])));
  const conta = (f) => linhas.reduce((a, l) => (a[f(l) || "-"] = (a[f(l) || "-"] || 0) + 1, a), {});
  console.log("peças:", linhas.length, "pedidos:", new Set(linhas.map((l) => l.pedido)).size, "a preencher:", sql.quantas);
  console.log("situação:", conta((l) => l.situacao), "motivos:", conta((l) => l.conferir), "bipadas:", linhas.filter((l) => l.bipada === "Sim").length);
  console.log("espelho do Syntech atualizado em:", d.receita.map((r) => r.atualizado_em).sort().pop());
  console.log("ensaio:", ensaiar(d.pecas, sql));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) principal();
