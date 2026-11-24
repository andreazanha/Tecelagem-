// ─────────────────────────────────────────────────────────────────────────────
// REPOSIÇÃO DE ESTOQUE (manual) — a Big monta um pedido pra REPOR o próprio estoque.
//
// Como funciona (confirmado com o Sérgio/Syntech):
//  • O pedido de reposição é criado AQUI no nosso sistema, com cliente = BIG TRICOT
//    (a própria fábrica), canal='reposicao', reposicao=1, erp_sync_status='pendente'.
//  • Quando a Big LIGAR o interruptor (config 'reposicao_syntech_ativo'='1'), a ponte
//    grava esse pedido no Syntech como PEDIDO DE VENDA (prazo 9 = "não gera título" +
//    forma 5 = transferência, cliente = Big Tricot). A partir daí uma pessoa gera a
//    O.P. no Syntech e a produção segue pelo fluxo normal (tecelagem).
//  • Enquanto o interruptor estiver DESLIGADO (padrão), o pedido fica só aqui, pra
//    a Big CONFERIR o conteúdo antes de mandar pro Syntech. NADA vai pro ERP.
//
// REGRA DO ANDRÉ (item a item):
//  • KIT  → escolhe o KIT inteiro + cor + quantos kits. O kit é explodido nas peças
//    na hora de enviar pro Syntech (desmembrarKits, preço REAL por peça). Na
//    reposição o kit VAI pra tecelagem (produz pra repor) — regra 3.2 do manual.
//  • AVULSO (almofada/manta) → escolhe produto + cor + tamanho + quantidade.
//
// Tudo em português simples: a tela é pra equipe, não pra programador.
// ─────────────────────────────────────────────────────────────────────────────
import { Hono } from "hono";
import type { Env } from "../index";
import { exigirFuncao } from "../permissoes";
import { flagLigado, FLAG_REPOSICAO_SYNTECH } from "../flags";

export const reposicao = new Hono<{ Bindings: Env }>();

const uid = () => crypto.randomUUID();
const norm = (s: unknown) => String(s ?? "").trim().toLowerCase();

type CorErp = { numero?: number; nome?: string };
type TamErp = { medida?: string; tamanho?: string; atacado?: number; varejo?: number };

// O que entra na reposição (igual ao catálogo da loja):
//   • ED…        = EDIÇÃO LIMITADA (almofada/capa/peseira por tamanho).
//   • ?C…        = KITS de PRONTA ENTREGA COM CAPAS. O que marca é a 2ª LETRA = C (capa). A 1ª letra
//                  é a variação/tamanho (Q=queen, K=king, M=…): QC1078-1, KC1078-1, MC1071-2…
//                  REPOSIÇÃO É SÓ COM CAPAS: os kits ?A (com almofada / "c/ enchimento") NÃO entram
//                  aqui — o enchimento é posto depois, na venda. (No catálogo comercial eles seguem.)
//   • KT…        = PEÇAS internas do kit → ESCONDIDAS (não é kit; 2ª letra T não casa).
function ehKitPE(ref: string): boolean { return /^[A-Z]C/i.test(String(ref || "").trim()); }
function ehEdicaoLimitada(ref: string): boolean { return /^ED/i.test(String(ref || "").trim()); }
// Número do modelo a partir do código (QC1082-1 → "1082"); agrupa Queen/King do mesmo modelo.
function modeloNum(ref: string): string { const m = String(ref || "").replace(/^[A-Za-z]+/, "").match(/\d+/); return m ? m[0] : String(ref || "").toUpperCase(); }
// Nome do modelo a partir do nome do kit ("KIT CELINE QUEEN …" → "CELINE").
function modeloNome(nome: string): string {
  const s = String(nome || "").trim().replace(/^KITS?\s+/i, "");
  return (s.split(/\s+/)[0] || s || nome || "").trim();
}

function parseJsonArr<T>(raw: string | null): T[] {
  try { const a = JSON.parse(raw || "[]"); return Array.isArray(a) ? a : []; } catch { return []; }
}

// Um ITEM da tela = ou um KIT inteiro (queen/king/manta — vai desmembrado pro Syntech), ou uma
// peça AVULSA (capa por tamanho). sku = ref do KIT (QC/KC/MC) ou da peça (KT…); sub = composição.
type Item = { sku: string; tipo: "kit" | "avulso"; label: string; sub: string; codigo: string; preco: number; saldo: number | null };
type Prod = {
  ref: string; nome: string; tipo: "kit" | "avulso"; categoria: string;
  cores: { nome: string; numero: number | null; itens: Item[] }[];
};

// ── CATÁLOGO pra montar a tela (categoria → produto/modelo → cores → variações) ─
reposicao.get("/catalogo", async (c) => {
  const g = await exigirFuncao(c, "estoque.criar_reposicao"); if ("erro" in g) return g.erro;
  const { results } = await c.env.DB.prepare(
    "SELECT ref, nome, COALESCE(inativo,0) AS inativo, cores, tamanhos FROM erp_produtos ORDER BY nome"
  ).all<{ ref: string; nome: string | null; inativo: number; cores: string | null; tamanhos: string | null }>()
    .catch(() => ({ results: [] as { ref: string; nome: string | null; inativo: number; cores: string | null; tamanhos: string | null }[] }));

  // SALDO do Syntech por SKU: por (ref|cor|tamanho) E o total por (ref|cor) — o kit (QC/QA) é
  // um SKU próprio no Syntech, então o saldo dele sai direto, somando os tamanhos dele na cor.
  const estRows = await c.env.DB.prepare("SELECT ref, cor, tamanho, saldo FROM erp_estoque")
    .all<{ ref: string | null; cor: string | null; tamanho: string | null; saldo: number | null }>()
    .catch(() => ({ results: [] as { ref: string | null; cor: string | null; tamanho: string | null; saldo: number | null }[] }));
  const up = (s: unknown) => String(s ?? "").trim().toUpperCase();
  const kEst = (ref: string, cor: string, tam: string) => `${up(ref)}|${up(cor)}|${up(tam)}`;
  const saldoDe = new Map<string, number>();            // ref|cor|tam → saldo
  const saldoRefCor = new Map<string, number | undefined>(); // ref|cor → soma dos tamanhos
  for (const e of estRows.results || []) {
    const sv = Number(e.saldo) || 0;
    saldoDe.set(kEst(String(e.ref || ""), String(e.cor || ""), String(e.tamanho || "")), sv);
    const rc = `${up(e.ref)}|${up(e.cor)}`;
    saldoRefCor.set(rc, (saldoRefCor.get(rc) || 0) + sv);
  }

  const produtos: Prod[] = [];

  // Mapa de TODOS os produtos por ref (pra achar medida/preço das PEÇAS do kit).
  const prodByRef = new Map<string, { nome: string; cores: CorErp[]; tamanhos: TamErp[] }>();
  for (const p of results || []) prodByRef.set(up(p.ref), { nome: String(p.nome || p.ref || ""), cores: parseJsonArr<CorErp>(p.cores), tamanhos: parseJsonArr<TamErp>(p.tamanhos) });

  // SALDO ROBUSTO: o DISP vinha SÓ TRAÇO porque o código do tamanho da RECEITA do kit às vezes não
  // bate com o código do tamanho no ESTOQUE (erp_estoque). Então casamos o saldo pela MEDIDA
  // (ex.: "55X35"), não pelo código — e ignoramos acento/caixa na cor. Soma os registros da mesma
  // medida. saldoPeca devolve: número (tem saldo, inclusive 0) ou null (sem registro = não sincronizado).
  const nk = (s: unknown) => String(s ?? "").trim().toUpperCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  const saldoPorMedida = new Map<string, number>();
  for (const e of estRows.results || []) {
    const r = String(e.ref || ""), cor = String(e.cor || ""), tam = String(e.tamanho || "");
    const pr = prodByRef.get(up(r));
    const trow = (pr?.tamanhos || []).find((t) => norm(t.tamanho) === norm(tam) || norm(t.medida) === norm(tam));
    const med = String(trow?.medida || tam).trim();
    const key = `${nk(r)}|${nk(cor)}|${nk(med)}`;
    saldoPorMedida.set(key, (saldoPorMedida.get(key) || 0) + (Number(e.saldo) || 0));
  }
  const saldoPeca = (comp: string, cor: string, tam: string, medida: string): number | null => {
    const porMed = saldoPorMedida.get(`${nk(comp)}|${nk(cor)}|${nk(medida)}`);
    if (porMed != null) return Math.round(porMed);
    const exato = saldoDe.get(kEst(comp, cor, tam));       // casamento exato por código (reforço)
    return exato == null ? null : Math.round(exato);
  };

  // Capas avulsas DESLIGADAS (config 'reposicao_capa_avulsa_off'): medida só-dígitos ("5535"=55×35).
  // Essas NÃO entram como opção de reposição avulsa (regra do André: 55×35 avulsa não repõe). O
  // tamanho segue existindo nos kits e na venda — é só config, dá pra ligar/desligar sem código.
  const soDig = (s: unknown) => String(s ?? "").replace(/\D/g, "");
  const offRaw = (await c.env.DB.prepare("SELECT valor FROM config WHERE chave='reposicao_capa_avulsa_off' LIMIT 1").first<{ valor: string | null }>().catch(() => null))?.valor;
  const capaAvulsaOff = new Set<string>();
  try { const a = JSON.parse(offRaw || "[]"); if (Array.isArray(a)) for (const x of a) capaAvulsaOff.add(soDig(x)); } catch { /* lista vazia → todas aparecem */ }

  // ── A) KITS de PRONTA ENTREGA — mostra as PEÇAS REAIS do kit (CAPAS + PESEIRAS), pela
  //    composição do Syntech (erp_kit_receita). O estoque é pela CAPA: a ALMOFADA (…A) fica de FORA
  //    (regra do André: repõe por capa e peseira, nunca pela almofada). Cada peça = uma linha, por cor;
  //    você diz quantas repor de cada. As peças (KT…) viram itens AVULSOS na hora de criar o pedido.
  const kitsQC = (results || []).filter((p) => Number(p.inativo) !== 1 && ehKitPE(String(p.ref || "").trim()));
  // Receita cobre QC/QA (Pronta Entrega) E ED (Edição Limitada): um ED pode ser KIT (tem peças) ou
  // peça AVULSA (sem peças). O que decide é ter ou não composição na erp_kit_receita.
  const edProds = (results || []).filter((p) => Number(p.inativo) !== 1 && ehEdicaoLimitada(String(p.ref || "").trim()));
  const kitRefsAll = [...new Set([...kitsQC, ...edProds].map((p) => String(p.ref || "").trim()).filter(Boolean))];
  const recPorKit = new Map<string, { comp: string; tam: string }[]>();
  for (let i = 0; i < kitRefsAll.length; i += 100) {
    const lote = kitRefsAll.slice(i, i + 100); const ph = lote.map(() => "?").join(",");
    const rr = await c.env.DB.prepare(`SELECT kit_ref, componente_ref, tamanho FROM erp_kit_receita WHERE kit_ref IN (${ph})`).bind(...lote)
      .all<{ kit_ref: string; componente_ref: string; tamanho: string | null }>()
      .catch(() => ({ results: [] as { kit_ref: string; componente_ref: string; tamanho: string | null }[] }));
    for (const r of rr.results || []) { const a = recPorKit.get(r.kit_ref) || []; a.push({ comp: String(r.componente_ref || "").trim(), tam: String(r.tamanho || "").trim() }); recPorKit.set(r.kit_ref, a); }
  }
  // Tipo da peça pela ÚLTIMA letra do código: C=Capa, P=Peseira, M=Manta. Almofada (A) fica de fora.
  const tipoPeca = (ref: string): string | null => { const m = up(ref).match(/([A-Z])$/); const l = m ? m[1] : ""; return l === "C" ? "Capa" : l === "P" ? "Peseira" : l === "M" ? "Manta" : null; };
  // Monta as PEÇAS (capa/peseira/manta, SEM almofada) a partir das receitas de um ou mais SKUs de kit.
  const montarPecas = (skus: string[]) => {
    const pecas = new Map<string, { comp: string; tam: string; tipo: string; medida: string; preco: number }>();
    for (const sku of skus) for (const comp of recPorKit.get(sku) || []) {
      const tp = tipoPeca(comp.comp); if (!tp) continue;                   // almofada (A)/desconhecido → fora
      const key = up(comp.comp) + "|" + up(comp.tam); if (pecas.has(key)) continue;
      const pr = prodByRef.get(up(comp.comp));
      const trow = (pr?.tamanhos || []).find((t) => norm(t.tamanho) === norm(comp.tam) || norm(t.medida) === norm(comp.tam));
      let medida = String(trow?.medida || comp.tam || "").trim(); if (!medida || medida.length > 14) medida = comp.tam;
      const preco = Math.round((Number(trow?.atacado) || Number(trow?.varejo) || 0) * 100) / 100;
      pecas.set(key, { comp: comp.comp, tam: comp.tam, tipo: tp, medida, preco });
    }
    return [...pecas.values()].sort((a, b) => (a.tipo + a.medida).localeCompare(b.tipo + b.medida, "pt-BR"));
  };
  // Nome da variação do kit = o que vem DEPOIS de "KIT <modelo>" no nome (Queen/King/Manta).
  const esc = (s: string) => String(s || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const nomeVariacao = (nomeKit: string, modelo: string) =>
    String(nomeKit || "").replace(/^KITS?\s+/i, "").replace(new RegExp("^" + esc(modelo) + "\\s*", "i"), "").trim();

  // OPÇÕES de um modelo de kit: cada SKU (QC/KC/MC) vira um KIT inteiro (queen/king/manta, com a
  // composição no "sub") + as CAPAS como peça AVULSA. Kit → guarda o ref do kit (vai DESMEMBRADO no
  // envio, igual ao catálogo). Capa avulsa → guarda a peça. Estoque pela CAPA; almofada fica de fora.
  const itensDoModelo = (skus: string[], nomeModelo: string, cc: { nome: string; numero: number | null }): Item[] => {
    const kits: Item[] = [];
    const capas = new Map<string, Item>();
    for (const sku of skus) {
      const pecas = montarPecas([sku]);
      if (!pecas.length) continue;
      const nomeK = prodByRef.get(up(sku))?.nome || sku;
      const label = nomeVariacao(nomeK, nomeModelo) || nomeK;
      const sub = pecas.map((p) => `${p.tipo} ${p.medida}`).join(" + ");
      const preco = Math.round(pecas.reduce((s, p) => s + p.preco, 0) * 100) / 100;
      const capa = pecas.find((p) => p.tipo === "Capa") || pecas[0];
      kits.push({ sku, tipo: "kit", label, sub, codigo: "", preco, saldo: saldoPeca(capa.comp, cc.nome, capa.tam, capa.medida) });
      for (const p of pecas) if (p.tipo === "Capa") {
        if (capaAvulsaOff.has(soDig(p.medida))) continue;   // capa avulsa desligada por config (ex.: 55×35)
        const k = up(p.comp) + "|" + up(p.tam);
        if (!capas.has(k)) capas.set(k, { sku: p.comp, tipo: "avulso", label: `Capa ${p.medida}`, sub: "capa avulsa", codigo: p.tam, preco: p.preco, saldo: saldoPeca(p.comp, cc.nome, p.tam, p.medida) });
      }
    }
    return [...kits, ...[...capas.values()].sort((a, b) => a.label.localeCompare(b.label, "pt-BR"))];
  };

  // Agrupa os SKUs de kit pelo NOME do modelo (BALLS, CELINE) — junta queen/king/manta, mesmo com
  // códigos diferentes (QC/KC/MC). Cai pro número só se o nome vier vazio.
  const kitsPorModelo = new Map<string, { nome: string; skus: string[]; cores: Map<string, { nome: string; numero: number | null }> }>();
  for (const p of kitsQC) {
    const ref = String(p.ref || "").trim();
    const mn = modeloNome(p.nome || ref);
    const mod = up(mn) || modeloNum(ref);
    const g2 = kitsPorModelo.get(mod) || { nome: "", skus: [], cores: new Map<string, { nome: string; numero: number | null }>() };
    if (!g2.nome || (mn && mn.length < g2.nome.length)) g2.nome = mn;
    g2.skus.push(ref);
    for (const cc of parseJsonArr<CorErp>(p.cores)) { const n = String(cc.nome || "").trim(); if (n && !g2.cores.has(up(n))) g2.cores.set(up(n), { nome: n, numero: cc.numero != null ? Number(cc.numero) : null }); }
    kitsPorModelo.set(mod, g2);
  }

  for (const [, grp] of kitsPorModelo) {
    const nomeModelo = grp.nome || "";
    if (!grp.cores.size) continue;
    const cores = [...grp.cores.values()].map((cc) => ({ ...cc, itens: itensDoModelo(grp.skus, nomeModelo, cc) })).filter((c) => c.itens.length);
    if (!cores.length) continue;
    produtos.push({ ref: "PE-" + (grp.skus[0] || nomeModelo), nome: nomeModelo, tipo: "kit", categoria: "Pronta Entrega", cores });
  }

  // ── B) EDIÇÃO LIMITADA (ED) — SOBRAS / aproveitamento de peças. NÃO tem grade padrão: cada modelo
  //    tem pouquíssimas combinações (às vezes 1 cor + 1 tamanho; às vezes 2 cores com tamanhos
  //    diferentes). Por isso aqui NUNCA se cruza cor × tamanho. Mostramos SÓ as combinações REAIS
  //    (cor+tamanho) que o Syntech devolve no ESTOQUE DETALHADO (erp_estoque = APP_ESTOQUE_DETALHADO,
  //    a procedure OFICIAL do Syntech). Modelo sem combinação real → não aparece. Os produtos são
  //    AGRUPADOS pelo NOME DO MODELO na lista (ALMOFADA BALLS + CAPA BALLS → "BALLS", uma vez só).
  //    É o OPOSTO da Pronta Entrega (que tem grade). Nunca completar/presumir cor ou tamanho.
  //
  //    Combinações REAIS por ref, lidas do estoque do Syntech (jamais do cruzamento de listas).
  const combosPorRef = new Map<string, { cor: string; corNum: number | null; medida: string; tamCod: string }[]>();
  for (const e of estRows.results || []) {
    const r = up(e.ref); const cor = String(e.cor || "").trim(); const tam = String(e.tamanho || "").trim();
    if (!r || (!cor && !tam)) continue;
    const pr = prodByRef.get(r);
    const trow = (pr?.tamanhos || []).find((t) => norm(t.tamanho) === norm(tam) || norm(t.medida) === norm(tam));
    const medida = String(trow?.medida || tam).trim();
    const corNum = (() => { const cc = (pr?.cores || []).find((x) => nk(x.nome) === nk(cor)); return cc?.numero != null ? Number(cc.numero) : null; })();
    const arr = combosPorRef.get(r) || [];
    if (!arr.some((x) => nk(x.cor) === nk(cor) && nk(x.medida) === nk(medida))) arr.push({ cor, corNum, medida: medida || tam, tamCod: tam || medida });
    combosPorRef.set(r, arr);
  }
  // Nome do MODELO de um produto ED (tira a palavra de tipo e os tokens de tamanho/variação).
  const modeloEd = (nome: string): string => {
    let s = String(nome || "").trim().replace(/^EDI[ÇC][AÃ]O\s+LIMITADA\s*/i, "");
    s = s.replace(/^(KITS?|ALMOFADAS?|CAPAS?|PESEIRAS?|MANTAS?|ENCHIMENTOS?)\s+/i, "");
    const out: string[] = [];
    for (const t of s.split(/\s+/)) {
      if (!t) continue;
      if (/\d/.test(t) || /[x×]/i.test(t) || /^(QUEEN|KING|C\/|COM|SEM|ENCHIMENTO|UN|UNICO|ÚNICO)$/i.test(t)) break;
      out.push(t);
    }
    return (out.join(" ") || s || nome).trim();
  };
  const tipoProdNome = (ref: string, nome: string): string => {
    const n = up(nome);
    if (n.includes("PESEIRA")) return "Peseira";
    if (n.includes("MANTA")) return "Manta";
    if (n.includes("CAPA")) return "Capa";
    if (n.includes("ALMOFADA")) return "Almofada";
    if (n.includes("KIT")) return "Kit";
    const l = up(ref).replace(/[^A-Z]/g, "").slice(-1);
    return l === "P" ? "Peseira" : l === "M" ? "Manta" : l === "C" ? "Capa" : l === "A" ? "Almofada" : "";
  };
  // Agrupa as refs de ED pelo NOME DO MODELO.
  const edPorModelo = new Map<string, { nome: string; refs: { ref: string; nome: string }[] }>();
  for (const p of edProds) {
    const ref = String(p.ref || "").trim(); if (!ref) continue;
    const nome = String(p.nome || ref);
    const mod = modeloEd(nome) || ref;
    const chave = up(mod);
    const g = edPorModelo.get(chave) || { nome: mod, refs: [] };
    g.refs.push({ ref, nome }); edPorModelo.set(chave, g);
  }
  for (const grp of edPorModelo.values()) {
    const porCor = new Map<string, { nome: string; numero: number | null; itens: Item[] }>();
    for (const { ref, nome } of grp.refs) {
      const tipo = tipoProdNome(ref, nome);
      const pecas = montarPecas([ref]); // ED pode (no futuro) ser KIT: só se tiver composição REAL
      if (pecas.length) {
        const capa = pecas.find((pc) => pc.tipo === "Capa") || pecas[0];
        const sub = pecas.map((pc) => `${pc.tipo} ${pc.medida}`).join(" + ");
        const preco = Math.round(pecas.reduce((s, pc) => s + pc.preco, 0) * 100) / 100;
        // cores reais do kit = as cores que a CAPA do kit realmente tem no estoque (nada presumido)
        const coresReais = [...new Map((combosPorRef.get(up(capa.comp)) || []).map((x) => [nk(x.cor), x])).values()];
        for (const cc of coresReais) {
          const gc = porCor.get(nk(cc.cor)) || { nome: cc.cor, numero: cc.corNum, itens: [] };
          gc.itens.push({ sku: ref, tipo: "kit", label: "Kit", sub, codigo: "", preco, saldo: saldoPeca(capa.comp, cc.cor, capa.tam, capa.medida) });
          porCor.set(nk(cc.cor), gc);
        }
      } else {
        // ED AVULSO: SÓ as combinações reais (cor+tamanho) do estoque. NUNCA cruza cor × tamanho.
        for (const cb of combosPorRef.get(up(ref)) || []) {
          const trow = (prodByRef.get(up(ref))?.tamanhos || []).find((t) => norm(t.medida) === norm(cb.medida) || norm(t.tamanho) === norm(cb.tamCod));
          const preco = Math.round((Number(trow?.atacado) || Number(trow?.varejo) || 0) * 100) / 100;
          const gc = porCor.get(nk(cb.cor)) || { nome: cb.cor, numero: cb.corNum, itens: [] };
          gc.itens.push({ sku: ref, tipo: "avulso", label: `${tipo} ${cb.medida}`.trim(), sub: "", codigo: cb.tamCod, preco, saldo: saldoPeca(ref, cb.cor, cb.tamCod, cb.medida) });
          porCor.set(nk(cb.cor), gc);
        }
      }
    }
    const cores = [...porCor.values()]
      .filter((cr) => cr.itens.length)
      .map((cr) => ({ ...cr, itens: cr.itens.sort((a, b) => a.label.localeCompare(b.label, "pt-BR")) }))
      .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
    if (cores.length) produtos.push({ ref: "ED-" + up(grp.nome), nome: grp.nome, tipo: "kit", categoria: "Edição Limitada", cores });
  }

  produtos.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  const ordem = ["Edição Limitada", "Pronta Entrega"];
  const categorias = ordem.filter((cat) => produtos.some((p) => p.categoria === cat));
  return c.json({ produtos, categorias, total: produtos.length });
});

// ── CRIAR uma reposição ──────────────────────────────────────────────────────
// body: { itens: [{ tipo:'kit'|'avulso', ref, cor, tamanho?, qtd }], observacao? }
reposicao.post("/criar", async (c) => {
  const g = await exigirFuncao(c, "estoque.criar_reposicao"); if ("erro" in g) return g.erro;
  let body: { itens?: { tipo?: string; ref?: string; cor?: string; tamanho?: string; qtd?: number | string }[]; observacao?: string } = {};
  try { body = await c.req.json(); } catch { return c.json({ erro: "json_invalido", msg: "Não consegui ler a reposição." }, 400); }
  const itensIn = Array.isArray(body.itens) ? body.itens : [];
  const observacao = String(body.observacao || "").trim().slice(0, 400) || null;
  if (!itensIn.length) return c.json({ erro: "sem_itens", msg: "Adicione pelo menos um item na reposição." }, 400);

  // Cliente = a PRÓPRIA Big Tricot. Prefere o cadastro que já tem código no ERP.
  const cli = await c.env.DB.prepare(
    "SELECT id, nome, COALESCE(cnpj,'') AS cnpj, COALESCE(codigo_erp,'') AS codigo_erp FROM clientes " +
    "WHERE UPPER(COALESCE(nome,'')) LIKE '%BIG%TRICOT%' ORDER BY (CASE WHEN COALESCE(codigo_erp,'')<>'' THEN 0 ELSE 1 END) LIMIT 1"
  ).first<{ id: string; nome: string | null; cnpj: string; codigo_erp: string }>();
  if (!cli) return c.json({ erro: "sem_cliente_big", msg: "Não achei o cadastro da Big Tricot no sistema. Avise o André." }, 422);

  // Resolve cada item (código do Syntech: cod_cor + tamanho + preço) lendo o espelho erp_produtos.
  const refs = [...new Set(itensIn.map((i) => String(i.ref || "").trim()).filter(Boolean))];
  const mapProd = new Map<string, { cores: CorErp[]; tamanhos: TamErp[] }>();
  for (const ref of refs) {
    const row = await c.env.DB.prepare("SELECT cores, tamanhos FROM erp_produtos WHERE ref=?").bind(ref)
      .first<{ cores: string | null; tamanhos: string | null }>();
    if (row) mapProd.set(ref, { cores: parseJsonArr<CorErp>(row.cores), tamanhos: parseJsonArr<TamErp>(row.tamanhos) });
  }

  type Linha = { ref: string; nome: string; corNome: string; cod_cor: number | null; tamanho: string; erp_tamanho: string; qtd: number; valor_unit: number; kit: boolean };
  const linhas: Linha[] = [];
  const erros: string[] = [];
  for (const it of itensIn) {
    const ref = String(it.ref || "").trim();
    const qtd = Math.max(0, Math.trunc(Number(it.qtd) || 0));
    const corNome = String(it.cor || "").trim();
    if (!ref || qtd <= 0) continue;
    // Só QC/QA (SKU de kit inteiro) desmembra. As PEÇAS do kit (capa/peseira KT…) e a Edição
    // Limitada entram como AVULSO: produz a peça direto (ref + tamanho + preço por tamanho).
    const isKit = ehKitPE(ref);
    const p = mapProd.get(ref);
    if (!p) { erros.push(`Produto ${ref} não está no catálogo do ERP.`); continue; }
    // Cor → cod_cor
    let cod_cor: number | null = null;
    const cor = p.cores.find((cc) => norm(cc.nome) === norm(corNome));
    if (cor && cor.numero != null) cod_cor = Number(cor.numero);
    if (cod_cor == null) { erros.push(`Cor "${corNome || "(vazia)"}" do produto ${ref} não encontrada.`); continue; }

    if (isKit) {
      // Kit: guarda o TAMANHO escolhido (pro registro mostrar "Kit · 50X50"). O preço/explosão
      // são recalculados por desmembrarKits (peça a peça) na hora de enviar ao Syntech.
      const medida = String(it.tamanho || "").trim();
      const tam = p.tamanhos.find((t) => norm(t.tamanho) === norm(medida) || norm(t.medida) === norm(medida)) || p.tamanhos[0];
      const erp_tamanho = String(tam?.tamanho || tam?.medida || medida || "UN").trim().slice(0, 10) || "UN";
      const nome = (await c.env.DB.prepare("SELECT nome FROM erp_produtos WHERE ref=?").bind(ref).first<{ nome: string | null }>())?.nome || ref;
      linhas.push({ ref, nome, corNome, cod_cor, tamanho: medida || erp_tamanho, erp_tamanho, qtd, valor_unit: 0, kit: true });
    } else {
      // Avulso: precisa do tamanho escolhido + preço (atacado por tamanho).
      const medida = String(it.tamanho || "").trim();
      const tam = p.tamanhos.find((t) => norm(t.tamanho) === norm(medida) || norm(t.medida) === norm(medida));
      if (!tam) { erros.push(`Tamanho "${medida || "(vazio)"}" do produto ${ref} não encontrado.`); continue; }
      const erp_tamanho = String(tam.tamanho || tam.medida || medida).trim().slice(0, 10);
      const preco = Math.round((Number(tam.atacado) || Number(tam.varejo) || 0) * 100) / 100;
      const nome = (await c.env.DB.prepare("SELECT nome FROM erp_produtos WHERE ref=?").bind(ref).first<{ nome: string | null }>())?.nome || ref;
      linhas.push({ ref, nome, corNome, cod_cor, tamanho: medida || erp_tamanho, erp_tamanho, qtd, valor_unit: preco, kit: false });
    }
  }
  if (erros.length) return c.json({ erro: "mapeamento_incompleto", msg: "Alguns itens não puderam ser identificados.", detalhe: [...new Set(erros)] }, 422);
  if (!linhas.length) return c.json({ erro: "sem_itens_validos", msg: "Nenhum item válido na reposição." }, 400);

  const total = Math.round(linhas.reduce((s, r) => s + r.qtd * r.valor_unit, 0) * 100) / 100;
  const pedidoId = uid();
  const stmts: D1PreparedStatement[] = [];
  stmts.push(c.env.DB.prepare(
    `INSERT INTO pedidos (id, cliente_nome, cliente_id, cliente_cnpj, tipo, reposicao, status, canal, valor_total,
        erp_sync_status, erp_liberado, observacao, data_pedido, created_at)
     VALUES (?, ?, ?, ?, 'pedido', 1, 'aguardando_aprovacao', 'reposicao', ?, 'pendente', 1, ?, datetime('now'), datetime('now'))`
  ).bind(pedidoId, cli.nome || "BIG TRICOT", cli.id, cli.cnpj || null, total, observacao));
  for (const r of linhas) {
    stmts.push(c.env.DB.prepare(
      `INSERT INTO pedido_itens (id, pedido_id, produto, ref, cor_grade, cod_cor, tamanho, erp_tamanho, qtd, valor_unit, parte)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unico')`
    ).bind(uid(), pedidoId, r.nome, r.ref, r.corNome, r.cod_cor, r.tamanho, r.erp_tamanho, r.qtd, r.valor_unit));
  }
  await c.env.DB.batch(stmts);

  const ligado = await flagLigado(c.env, FLAG_REPOSICAO_SYNTECH);
  return c.json({
    ok: true, pedido_id: pedidoId, total, pecas: linhas.reduce((s, r) => s + r.qtd, 0),
    syntech_ligado: ligado,
    cliente: { nome: cli.nome, codigo_erp: cli.codigo_erp || null },
    aviso: ligado
      ? "A reposição vai para o Syntech na próxima rodada da ponte."
      : "Reposição criada só no sistema (o envio ao Syntech está DESLIGADO). Confira e, quando quiser ligar, avise.",
  });
});

// ── LISTA das reposições (pra conferir) ──────────────────────────────────────
reposicao.get("/lista", async (c) => {
  const g = await exigirFuncao(c, "estoque.criar_reposicao"); if ("erro" in g) return g.erro;
  const { results: peds } = await c.env.DB.prepare(
    `SELECT id, COALESCE(erp_sync_status,'pendente') AS sync, erp_numero, valor_total, observacao,
            created_at, erp_sync_erro
       FROM pedidos WHERE canal='reposicao' ORDER BY created_at DESC LIMIT 50`
  ).all<{ id: string; sync: string; erp_numero: number | null; valor_total: number | null; observacao: string | null; created_at: string | null; erp_sync_erro: string | null }>()
    .catch(() => ({ results: [] as { id: string; sync: string; erp_numero: number | null; valor_total: number | null; observacao: string | null; created_at: string | null; erp_sync_erro: string | null }[] }));
  const lista = [];
  for (const p of peds || []) {
    const { results: itens } = await c.env.DB.prepare(
      "SELECT produto, ref, cor_grade, tamanho, qtd, valor_unit FROM pedido_itens WHERE pedido_id=? ORDER BY rowid"
    ).bind(p.id).all<{ produto: string | null; ref: string | null; cor_grade: string | null; tamanho: string | null; qtd: number | null; valor_unit: number | null }>()
      .catch(() => ({ results: [] as { produto: string | null; ref: string | null; cor_grade: string | null; tamanho: string | null; qtd: number | null; valor_unit: number | null }[] }));
    const label =
      p.sync === "enviado" ? (p.erp_numero ? `Enviado ao Syntech · nº ${p.erp_numero}` : "Enviado ao Syntech") :
      p.sync === "erro" ? "Com erro" :
      p.sync === "cancelado" ? "Cancelada" :
      "Criada (ainda não enviada)";
    lista.push({
      id: p.id, sync: p.sync, label, erp_numero: p.erp_numero, valor_total: Number(p.valor_total) || 0,
      observacao: p.observacao || "", data: p.created_at || "", erro: p.erp_sync_erro || "",
      pecas: (itens || []).reduce((s, i) => s + (Number(i.qtd) || 0), 0),
      itens: (itens || []).map((i) => ({
        produto: String(i.produto || ""), ref: String(i.ref || ""), cor: String(i.cor_grade || ""),
        tamanho: String(i.tamanho || ""), qtd: Number(i.qtd) || 0, valor_unit: Number(i.valor_unit) || 0,
      })),
    });
  }
  const ligado = await flagLigado(c.env, FLAG_REPOSICAO_SYNTECH);
  return c.json({ lista, syntech_ligado: ligado });
});

// ── CANCELAR uma reposição que ainda NÃO foi enviada ─────────────────────────
reposicao.post("/cancelar", async (c) => {
  const g = await exigirFuncao(c, "estoque.criar_reposicao"); if ("erro" in g) return g.erro;
  const b = await c.req.json<{ id?: string }>().catch(() => ({} as { id?: string }));
  const id = String(b.id || "").trim();
  if (!id) return c.json({ erro: "sem_id" }, 400);
  const p = await c.env.DB.prepare("SELECT COALESCE(erp_sync_status,'pendente') AS sync FROM pedidos WHERE id=? AND canal='reposicao' LIMIT 1")
    .bind(id).first<{ sync: string }>();
  if (!p) return c.json({ erro: "nao_encontrada", msg: "Reposição não encontrada." }, 404);
  if (p.sync === "enviado") return c.json({ erro: "ja_enviada", msg: "Essa reposição já foi enviada ao Syntech — não dá pra cancelar por aqui." }, 409);
  await c.env.DB.prepare("UPDATE pedidos SET erp_sync_status='cancelado' WHERE id=? AND canal='reposicao'").bind(id).run();
  return c.json({ ok: true });
});
