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
import { jaExecutada, movimentarUmaVez } from "../mov-seguro";
import { travaForaDeLinha } from "../producao-especial";
import { Hono } from "hono";
import type { Env } from "../index";
import { exigirFuncao, exigirAlgumaFuncao, exigirFuncaoRigida } from "../permissoes";
import { codigoEtiqueta, numeroEtiqueta, lerEtiquetas } from "../reposicao-etiquetas";
import { saldoDoMonte } from "../estoque-etiqueta";
import { consumoDosKits } from "../loja-estoque";
import { flagLigado, FLAG_REPOSICAO_SYNTECH, FLAG_REPOSICAO_COMPRA } from "../flags";
import { carregarCores } from "../cores-kit";
import { medidasPorCodigo, medidaDe, tituloKit, tituloKitSemReceita, tituloAvulso, tipoPeloCodigo } from "../nomes-produto";

export const reposicao = new Hono<{ Bindings: Env }>();

const uid = () => crypto.randomUUID();
const norm = (s: unknown) => String(s ?? "").trim().toLowerCase();

type CorErp = { numero?: number; nome?: string };
type TamErp = { medida?: string; tamanho?: string; atacado?: number; varejo?: number };

// O que entra na reposição (SÓ Pronta Entrega — a Edição Limitada é reposta direto no Syntech):
//   • ?C…        = KITS de PRONTA ENTREGA COM CAPAS. O que marca é a 2ª LETRA = C (capa). A 1ª letra
//                  é a variação/tamanho (Q=queen, K=king, M=…): QC1078-1, KC1078-1, MC1071-2…
//                  REPOSIÇÃO É SÓ COM CAPAS: os kits ?A (com almofada / "c/ enchimento") NÃO entram
//                  aqui — o enchimento é posto depois, na venda. (No catálogo comercial eles seguem.)
//   • KT…        = PEÇAS internas do kit → ESCONDIDAS (não é kit; 2ª letra T não casa).
function ehKitPE(ref: string): boolean { return /^[A-Z]C/i.test(String(ref || "").trim()); }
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
type Item = { sku: string; tipo: "kit" | "avulso"; label: string; sub: string; codigo: string; preco: number; saldo: number | null; titulo: string; medidas: string };
type Prod = {
  ref: string; nome: string; tipo: "kit" | "avulso"; categoria: string;
  cores: { nome: string; numero: number | null; itens: Item[] }[];
};

// ── CATÁLOGO pra montar a tela (categoria → produto/modelo → cores → variações) ─
reposicao.get("/catalogo", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["estoque.criar_reposicao", "reposicao.nova", "reposicao.lancar_pronto", "reposicao.etiquetas"]); if ("erro" in g) return g.erro;
  const { results } = await c.env.DB.prepare(
    "SELECT ref, nome, grupo, COALESCE(inativo,0) AS inativo, cores, tamanhos FROM erp_produtos ORDER BY nome"
  ).all<{ ref: string; nome: string | null; grupo: string | null; inativo: number; cores: string | null; tamanhos: string | null }>()
    .catch(() => ({ results: [] as { ref: string; nome: string | null; grupo: string | null; inativo: number; cores: string | null; tamanhos: string | null }[] }));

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
  const cad = await carregarCores(c.env); // regra única de cor: kit = o que todas as peças têm (src/cores-kit)
  const temCor = (ref: string, nome: string) => cad.de(ref).some((x) => up(x.nome) === up(nome));
  const pecaNaCor = (ref: string, nome: string) => !cad.de(ref).length || temCor(ref, nome);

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

  // Regra única de medida (src/nomes-produto): cadastro do produto e, se lá só tem o código (9EP), o código no cadastro inteiro.
  const porCodigo = medidasPorCodigo([...prodByRef.values()].map((p) => p.tamanhos));
  const medidaDaPeca = (ref: string, codigo: string) => medidaDe(prodByRef.get(up(ref))?.tamanhos || [], codigo, porCodigo);

  // Capas avulsas DESLIGADAS (config 'reposicao_capa_avulsa_off'): medida só-dígitos ("5535"=55×35).
  // Essas NÃO entram como opção de reposição avulsa (regra do André: 55×35 avulsa não repõe). O
  // tamanho segue existindo nos kits e na venda — é só config, dá pra ligar/desligar sem código.
  const soDig = (s: unknown) => String(s ?? "").replace(/\D/g, "");
  const offRaw = (await c.env.DB.prepare("SELECT valor FROM config WHERE chave='reposicao_capa_avulsa_off' LIMIT 1").first<{ valor: string | null }>().catch(() => null))?.valor;
  const capaAvulsaOff = new Set<string>();
  try { const a = JSON.parse(offRaw || "[]"); if (Array.isArray(a)) for (const x of a) capaAvulsaOff.add(soDig(x)); } catch { /* lista vazia → todas aparecem */ }

  // ── KITS de PRONTA ENTREGA — mostra as PEÇAS REAIS do kit (CAPAS + PESEIRAS), pela
  //    composição do Syntech (erp_kit_receita). O estoque é pela CAPA: a ALMOFADA (…A) fica de FORA
  //    (regra do André: repõe por capa e peseira, nunca pela almofada). Cada peça = uma linha, por cor;
  //    você diz quantas repor de cada. As peças (KT…) viram itens AVULSOS na hora de criar o pedido.
  const kitsQC = (results || []).filter((p) => Number(p.inativo) !== 1 && ehKitPE(String(p.ref || "").trim()));
  const kitRefsAll = [...new Set(kitsQC.map((p) => String(p.ref || "").trim()).filter(Boolean))];
  const recPorKit = new Map<string, { comp: string; tam: string; qtd: number }[]>();
  for (let i = 0; i < kitRefsAll.length; i += 100) {
    const lote = kitRefsAll.slice(i, i + 100); const ph = lote.map(() => "?").join(",");
    const rr = await c.env.DB.prepare(`SELECT kit_ref, componente_ref, tamanho, quantidade FROM erp_kit_receita WHERE kit_ref IN (${ph})`).bind(...lote)
      .all<{ kit_ref: string; componente_ref: string; tamanho: string | null; quantidade: number | null }>()
      .catch(() => ({ results: [] as { kit_ref: string; componente_ref: string; tamanho: string | null; quantidade: number | null }[] }));
    for (const r of rr.results || []) { const a = recPorKit.get(r.kit_ref) || []; a.push({ comp: String(r.componente_ref || "").trim(), tam: String(r.tamanho || "").trim(), qtd: Number(r.quantidade) || 1 }); recPorKit.set(r.kit_ref, a); }
  }
  // Tipo da peça do kit pela letra final do código (regra única). Almofada fica de fora.
  const tipoPeca = (ref: string): string | null => tipoPeloCodigo(ref) || null;
  // Monta as PEÇAS (capa/peseira/manta, SEM almofada) a partir das receitas de um ou mais SKUs de kit.
  const montarPecas = (skus: string[]) => {
    const pecas = new Map<string, { comp: string; tam: string; tipo: string; medida: string; preco: number; qtd: number }>();
    for (const sku of skus) for (const comp of recPorKit.get(sku) || []) {
      const tp = tipoPeca(comp.comp); if (!tp) continue;                   // almofada (A)/desconhecido → fora
      const key = up(comp.comp) + "|" + up(comp.tam); if (pecas.has(key)) continue;
      const pr = prodByRef.get(up(comp.comp));
      const trow = (pr?.tamanhos || []).find((t) => norm(t.tamanho) === norm(comp.tam) || norm(t.medida) === norm(comp.tam));
      const medida = medidaDaPeca(comp.comp, comp.tam);
      const preco = Math.round((Number(trow?.atacado) || Number(trow?.varejo) || 0) * 100) / 100;
      pecas.set(key, { comp: comp.comp, tam: comp.tam, tipo: tp, medida, preco, qtd: comp.qtd });
    }
    return [...pecas.values()].sort((a, b) => (a.tipo + a.medida).localeCompare(b.tipo + b.medida, "pt-BR"));
  };
  // Variação do kit mostrada em NÚMEROS (regra do André: nada de "KING + 55X35"): medida da
  // peseira/manta primeiro e depois a(s) da(s) capa(s). Vale para a grade e para a etiqueta.
  const medidasKit = (pecas: { tipo: string; medida: string }[]) =>
    [...pecas].sort((a, b) => Number(a.tipo === "Capa") - Number(b.tipo === "Capa")).map((p) => p.medida).join(" + ");

  // OPÇÕES de um modelo de kit: cada SKU (QC/KC/MC) vira um KIT inteiro (queen/king/manta, com a
  // composição no "sub") + as CAPAS como peça AVULSA. Kit → guarda o ref do kit (vai DESMEMBRADO no
  // envio, igual ao catálogo). Capa avulsa → guarda a peça. Estoque pela CAPA; almofada fica de fora.
  const itensDoModelo = (skus: string[], cc: { nome: string; numero: number | null }): Item[] => {
    const kits: Item[] = [];
    const capas = new Map<string, Item>();
    for (const sku of skus) {
      const pecas = montarPecas([sku]);
      if (!pecas.length) continue;
      const label = medidasKit(pecas);
      const sub = pecas.map((p) => `${p.tipo} ${p.medida}`).join(" + ");
      const preco = Math.round(pecas.reduce((s, p) => s + p.preco, 0) * 100) / 100;
      const capa = pecas.find((p) => p.tipo === "Capa") || pecas[0];
      // com tassel × sem tassel: o kit sem tassel leva a peseira/manta -PST/-MST; o com tassel, a peseira cujo nome diz COM TASSEL
      const comps = (recPorKit.get(sku) || []).map((x) => x.comp);
      const marca = comps.some((r) => /\d-?[PM]ST$/i.test(r)) ? " SEM TASSEL" : comps.some((r) => /COM\s+TASSEL/i.test(prodByRef.get(up(r))?.nome || "")) ? " COM TASSEL" : "";
      const tk = tituloKit(prodByRef.get(up(sku))?.nome || "", pecas);
      if (temCor(sku, cc.nome)) kits.push({ sku, tipo: "kit", label: label + marca.toLowerCase().replace(/^ /, " · "), sub, ...tk, titulo: tk.titulo + marca, codigo: "", preco, saldo: saldoPeca(capa.comp, cc.nome, capa.tam, capa.medida) });
      for (const p of pecas) if (p.tipo === "Capa" && pecaNaCor(p.comp, cc.nome)) {
        if (capaAvulsaOff.has(soDig(p.medida))) continue;   // capa avulsa desligada por config (ex.: 55×35)
        const k = up(p.comp) + "|" + up(p.tam);
        if (!capas.has(k)) capas.set(k, { sku: p.comp, tipo: "avulso", label: `Capa ${p.medida}`, sub: "capa avulsa", ...tituloAvulso("Capa", p.medida), codigo: p.tam, preco: p.preco, saldo: saldoPeca(p.comp, cc.nome, p.tam, p.medida) });
      }
    }
    // GRADE CHEIA (igual à Edição Limitada): além do que as receitas dos kits citam, oferece TODOS os tamanhos cadastrados
    // no Syntech das PEÇAS do modelo (capa, peseira, manta), com ou sem estoque. Kit sem receita no Syntech não consegue ser
    // explodido, então ele segue fora — mas dá pra repor as peças dele (capa 50X50, peseira King…) direto. Almofada NUNCA.
    const refsPeca = new Set<string>();
    for (const sku of skus) for (const comp of recPorKit.get(sku) || []) if (tipoPeca(comp.comp)) refsPeca.add(up(comp.comp));
    for (const sku of skus) { const num = modeloNum(sku); for (const l of ["C", "P", "M", "PST", "MST"]) { const r = "KT" + num + "-" + l; if (prodByRef.has(r)) refsPeca.add(r); } }
    for (const compRef of refsPeca) {
      const tp = tipoPeca(compRef); const pr = prodByRef.get(compRef); if (!tp || !pr) continue;
      if (/^PESEIRA/i.test(pr.nome)) continue; // peseira KT não é estocada (só kit com peseira)
      if (!pecaNaCor(compRef, cc.nome)) continue; // a peça não existe nessa cor
      for (const t of pr.tamanhos) {
        const cod = String(t.tamanho || "").trim(); if (!cod) continue;
        const medida = medidaDaPeca(compRef, cod);
        if (tp === "Capa" && capaAvulsaOff.has(soDig(medida))) continue;
        const k = compRef + "|" + up(cod); if (capas.has(k)) continue;
        const preco = Math.round((Number(t.atacado) || Number(t.varejo) || 0) * 100) / 100;
        const ta = tituloAvulso(tp, medida), semT = /\d-?[PM]ST$/i.test(compRef) ? " SEM TASSEL" : "";
        capas.set(k, { sku: compRef, tipo: "avulso", label: `${tp} ${medida}${semT ? " · sem tassel" : ""}`, sub: tp.toLowerCase() + " avulsa", ...ta, titulo: ta.titulo + semT, codigo: cod, preco, saldo: saldoPeca(compRef, cc.nome, cod, medida) });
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
    // o código pai só agrupa; as cores da linha vêm do kit e das peças (código pai primeiro só para manter a ordem)
    for (const cc of [...parseJsonArr<CorErp>(p.cores), ...cad.de(ref), ...(recPorKit.get(ref) || []).flatMap((x) => cad.de(x.comp))]) { const n = String(cc.nome || "").trim(); if (n && !g2.cores.has(up(n))) g2.cores.set(up(n), { nome: n, numero: cc.numero != null ? Number(cc.numero) : null }); }
    kitsPorModelo.set(mod, g2);
  }

  for (const [, grp] of kitsPorModelo) {
    const nomeModelo = grp.nome || "";
    const cores = [...grp.cores.values()].map((cc) => ({ ...cc, itens: itensDoModelo(grp.skus, cc) }));
    const comItens = cores.filter((c) => c.itens.length);
    if (!comItens.length) continue;
    produtos.push({ ref: "PE-" + (grp.skus[0] || nomeModelo), nome: nomeModelo, tipo: "kit", categoria: "Pronta Entrega", cores: comItens });
  }

  // ── EDIÇÃO LIMITADA (ED): entra na reposição SÓ como ENTRADA DE SOBRAS — NUNCA é tecida. Cada
  //    produto ED (ref começa com ED+dígito, ex.: ED1058-C) vira um modelo; as colunas são os
  //    tamanhos; os itens são AVULSOS (peça por peça, sem kit/explosão). O Pedido de Compra vai pro
  //    fornecedor 411 (a ponte decide isso pelo código). A trava de "só estoque pronto" é na tela
  //    (a categoria não aparece no "Produzir") e no servidor (/reposicao-produzir recusa ED em produção).
  const ehKitEdCapa = (r: unknown) => /^EDK?\d+-[A-Z0-9]{1,3}C\d+$/i.test(String(r || "").trim()); // KIT de CAPAS (aceita também o código EDK1012-S2C1) da Edição Limitada: 2ª letra C = capas (ED9901-KC01, ED1065-MC01, ED1078-KPC1 (peseira 90×250), QC…); a letra de antes é só o tamanho (ex.: ED9901-KC01): dá entrada com a medida do kit; o kit com enchimento (-KA) nunca
  const edProds = (results || []).filter((p) => /^EDK?\d/i.test(String(p.ref || "").trim()) && Number(p.inativo) !== 1 && (ehKitEdCapa(p.ref) || (!/^KIT/i.test(String(p.nome || "").trim()) && !/-K[A-Z]?[0-9]+$/i.test(String(p.ref || "").trim())))); // só peças ED (capa/almofada/peseira); "KIT …" do grupo Edição Limitada não entra
  // Igual à Pronta Entrega: UMA linha por MODELO (ex.: BEGONIA) e, dentro, a grade cor × tamanho com as peças
  // (CAPA 45X45, ALMOFADA 50X50…) que existem no Syntech. Junta os códigos ED pelo nome sem a palavra do tipo.
  const edModelos = new Map<string, Prod>();
  for (const p of edProds) {
    const ref = String(p.ref || "").trim();
    const nome = String(p.nome || ref).trim();
    const kitEd = ehKitEdCapa(ref);
    const mk = kitEd ? nome.match(/^KITS?\s+(\S+)\s*(.*)$/i) : null; // kit: 1ª palavra = modelo, o resto = medida do kit
    const mt = kitEd ? null : nome.match(/^(CAPA|ALMOFADA|PESEIRA|MANTA)\s+(.+)$/i);
    const tipoPeca = kitEd ? "KIT" : (mt ? mt[1].toUpperCase() : "");
    if (tipoPeca === "ALMOFADA" || /-A$/i.test(ref)) continue; // almofada NUNCA dá entrada (igual à Pronta Entrega): repõe só capa e peseira
    const modeloNome = (mk ? mk[1] : (mt ? mt[2] : nome)).trim().toUpperCase();
    const tams = parseJsonArr<TamErp>(p.tamanhos);
    const cores = cad.de(ref);
    if (!tams.length || !cores.length) continue;
    const coresItens = cores.map((cc) => {
      const corNome = String(cc.nome || "").trim();
      const itens: Item[] = tams.map((t) => {
        const codigo = String(t.tamanho || t.medida || "").trim();
        const medida = medidaDaPeca(ref, codigo);
        const preco = Math.round((Number(t.atacado) || Number(t.varejo) || 0) * 100) / 100;
        return { sku: ref, tipo: "avulso" as const, label: kitEd ? ("KIT " + ((mk && mk[2]) || medida)).trim() : (tipoPeca ? tipoPeca + " " + medida : medida), sub: "", ...(kitEd ? tituloKitSemReceita((mk && mk[2]) || "") : tituloAvulso(tipoPeca || tipoPeloCodigo(ref), medida)), codigo, preco, saldo: saldoPeca(ref, corNome, codigo, medida) };
      }).filter((it) => it.codigo); // tudo o que o cadastro do Syntech tem (cor × tamanho), com ou sem estoque — igual à Pronta Entrega
      return { nome: corNome, numero: cc.numero != null ? Number(cc.numero) : null, itens };
    }).filter((c) => c.nome && c.itens.length);
    if (!coresItens.length) continue;
    const chaveModelo = nk(modeloNome);
    const ja = edModelos.get(chaveModelo);
    if (!ja) { edModelos.set(chaveModelo, { ref: "ED-" + chaveModelo.replace(/\s+/g, "-"), nome: modeloNome, tipo: "avulso", categoria: "Edição Limitada", cores: coresItens }); continue; }
    for (const cn of coresItens) {
      const igual = ja.cores.find((x) => nk(x.nome) === nk(cn.nome));
      if (igual) igual.itens.push(...cn.itens); else ja.cores.push(cn);
    }
  }
  for (const m of edModelos.values()) produtos.push(m);

  // ── PRONTA ENTREGA AVULSA: peça KT cadastrada no Syntech no grupo PRONTA ENTREGA que NÃO é peça de nenhum kit
  //    listado acima (ex.: MANTA LUMI = KT1107-P, sem kit). Entra como modelo avulso, grade cor × tamanho do cadastro
  //    (igual à Edição Limitada). Almofada nunca; capa/peseira de kit já aparecem dentro do kit (não duplica).
  const pecasDeKit = new Set<string>();
  for (const arr of recPorKit.values()) for (const x of arr) pecasDeKit.add(up(x.comp));
  const peAvulsos = new Map<string, Prod>();
  for (const p of results || []) {
    const ref = String(p.ref || "").trim();
    if (!(/^KT\d/i.test(ref) && /PRONTA/i.test(String(p.grupo || ""))) && !/^PE\d/i.test(ref)) continue;
    if (Number(p.inativo) === 1) continue;
    if (pecasDeKit.has(up(ref)) || /-A$/i.test(ref) || ehKitPE(ref)) continue;   // peça de kit já listada; almofada nunca
    const nome = String(p.nome || ref).trim();
    const mt = nome.match(/^(CAPA|ALMOFADA|PESEIRA|MANTA)\s+(.+)$/i);
    const tipoP = mt ? mt[1].toUpperCase() : "";
    if (tipoP === "ALMOFADA") continue;
    const modeloNome = (mt ? mt[2] : nome).trim().toUpperCase();
    const tams = parseJsonArr<TamErp>(p.tamanhos), cores = cad.de(ref);
    if (!tams.length || !cores.length) continue;
    const coresItens = cores.map((cc) => {
      const corNome = String(cc.nome || "").trim();
      const itens: Item[] = tams.map((t) => {
        const codigo = String(t.tamanho || t.medida || "").trim();
        const medida = medidaDaPeca(ref, codigo);   // 9EP = 120X180
        const preco = Math.round((Number(t.atacado) || Number(t.varejo) || 0) * 100) / 100;
        return { sku: ref, tipo: "avulso" as const, label: tipoP ? tipoP.charAt(0) + tipoP.slice(1).toLowerCase() + " " + medida : medida, sub: "", ...tituloAvulso(tipoP || tipoPeloCodigo(ref), medida), codigo, preco, saldo: saldoPeca(ref, corNome, codigo, medida) };
      }).filter((it) => it.codigo);
      return { nome: corNome, numero: cc.numero != null ? Number(cc.numero) : null, itens };
    }).filter((c) => c.nome && c.itens.length);
    if (!coresItens.length) continue;
    const chave = nk(modeloNome);
    const ja = peAvulsos.get(chave);
    if (!ja) { peAvulsos.set(chave, { ref: "PEA-" + chave.replace(/\s+/g, "-"), nome: modeloNome, tipo: "avulso", categoria: "Pronta Entrega", cores: coresItens }); continue; }
    for (const cn of coresItens) { const igual = ja.cores.find((x) => nk(x.nome) === nk(cn.nome)); if (igual) igual.itens.push(...cn.itens); else ja.cores.push(cn); }
  }
  for (const m of peAvulsos.values()) produtos.push(m);

  produtos.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  const ordem = ["Pronta Entrega", "Edição Limitada"];
  const categorias = ordem.filter((cat) => produtos.some((p) => p.categoria === cat));
  return c.json({ produtos, categorias, total: produtos.length });
});

// ── ETIQUETAS ÚNICAS: cria um número para cada etiqueta que vai ser impressa (na ordem pedida).
reposicao.post("/etiquetas", async (c) => {
  const g = await exigirFuncao(c, "reposicao.etiquetas"); if ("erro" in g) return g.erro;
  type It = { sku?: string; cor?: string; tamanho?: string; tipo?: string; modelo?: string; qtd?: number };
  const b = await c.req.json<{ itens?: It[]; substituta?: boolean; lote_fio?: string }>().catch(() => ({} as { itens?: It[]; substituta?: boolean; lote_fio?: string }));
  // Lote do fio (so Edicao Limitada avulsa): tem que ser um lote ativo cadastrado
  const loteFio = String(b.lote_fio ?? "").trim().toUpperCase();
  if (loteFio && !(await c.env.DB.prepare("SELECT 1 AS x FROM fio_lote WHERE codigo=? AND situacao='ativo'").bind(loteFio).first())) return c.json({ error: "lote_invalido", msg: "Esse lote de fio não existe ou está inativo." }, 400);
  const substituta = b.substituta ? 1 : 0; // etiqueta no lugar de uma perdida: não soma estoque
  const itens = (Array.isArray(b.itens) ? b.itens : []).map((i) => ({
    sku: String(i.sku ?? "").trim(), cor: String(i.cor ?? "").trim().toLowerCase(), tamanho: String(i.tamanho ?? "").trim(),
    tipo: i.tipo === "avulso" ? "avulso" : "kit", modelo: String(i.modelo ?? "").trim(), qtd: Math.max(0, Math.trunc(Number(i.qtd) || 0)),
  })).filter((i) => i.sku && i.cor && i.qtd > 0);
  const total = itens.reduce((s, i) => s + i.qtd, 0);
  if (!total) return c.json({ error: "sem_itens", msg: "Escolha ao menos uma etiqueta." }, 400);
  if (total > 500) return c.json({ error: "muitas", msg: "Imprima no máximo 500 etiquetas por vez." }, 400);
  if (substituta) {
    const kits = await consumoDosKits(c.env);
    for (const i of itens) {
      const s = await saldoDoMonte(c.env, kits, i);
      if (i.qtd > s.entradas - s.saidas) return c.json({ error: "sem_estoque_para_substituir", msg: `${i.modelo || i.sku} · ${i.cor.toUpperCase()}: só há ${Math.max(0, s.entradas - s.saidas)} no estoque com entrada por etiqueta.` }, 400);
    }
  }
  const stmts = itens.flatMap((i) => Array.from({ length: i.qtd }, () => c.env.DB.prepare(
    "INSERT INTO reposicao_etiquetas (sku, cor, tamanho, tipo, modelo, criada_por, substituta, fio_lote) VALUES (?,?,?,?,?,?,?,?) RETURNING numero"
  ).bind(i.sku, i.cor, i.tamanho, i.tipo, i.modelo, g.u.id, substituta, loteFio && i.tipo === "avulso" && /^ED\d/i.test(i.sku) ? loteFio : null)));
  const res = await c.env.DB.batch<{ numero: number }>(stmts);
  return c.json({ ok: true, codigos: res.map((r) => codigoEtiqueta(Number(r.results[0].numero))) });
});

// Leitura de uma etiqueta: de que produto é e se já deu entrada.
reposicao.get("/etiquetas/:codigo", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["reposicao.etiquetas", "reposicao.lancar_pronto"]); if ("erro" in g) return g.erro;
  const n = numeroEtiqueta(c.req.param("codigo"));
  const e = n == null ? null : (await lerEtiquetas(c.env, [n])).get(n);
  if (!e) return c.json({ ok: false, error: "nao_encontrada", msg: "Etiqueta não encontrada." }); // 200: a tela mostra o aviso
  return c.json({ ok: true, codigo: codigoEtiqueta(e.numero), sku: e.sku, cor: e.cor, tamanho: e.tamanho, usada_em: e.usada_em, usada_por: e.usada_por });
});

// ── DETALHE de um lote de lançamento — pra CONFERIR o que tem no Pedido de Compra ────────────
// Explode os kits nas peças (igual a ponte manda pro Syntech) e resolve o preço por tamanho.
// Só leitura.
reposicao.get("/lancamento/:id", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["reposicao.historico", "reposicao.acompanhar"]); if ("erro" in g) return g.erro;
  const loteId = String(c.req.param("id") || "").trim();
  if (!loteId) return c.json({ erro: "id_invalido" }, 400);
  const lote = await c.env.DB.prepare(
    "SELECT id, criado_em, total_pecas, status, syntech_pc_numero, integrado_em, erro FROM reposicao_lancamentos WHERE id=? LIMIT 1"
  ).bind(loteId).first<{ id: string; criado_em: string; total_pecas: number; status: string; syntech_pc_numero: string | null; integrado_em: string | null; erro: string | null }>();
  if (!lote) return c.json({ erro: "nao_encontrado", msg: "Lote não encontrado." }, 404);

  type Op = { ref: string; cor: string; tamanho: string | null; tipo: string; modelo: string; qtd: number };
  const ops = ((await c.env.DB.prepare(
    "SELECT ref, COALESCE(cor,'') AS cor, tamanho, COALESCE(tipo,'kit') AS tipo, COALESCE(modelo,ref) AS modelo, COALESCE(qtd,0) AS qtd FROM producao_op_estoque WHERE lancamento_id=?"
  ).bind(loteId).all<Op>().catch(() => ({ results: [] as Op[] }))).results) || [];

  const kitRefs = [...new Set(ops.filter((o) => o.tipo === "kit").map((o) => o.ref))];
  const recPorKit = new Map<string, { ref: string; tam: string; qtd: number }[]>();
  if (kitRefs.length) {
    const ph = kitRefs.map(() => "?").join(",");
    for (const r of (((await c.env.DB.prepare(`SELECT kit_ref, componente_ref, tamanho, quantidade FROM erp_kit_receita WHERE kit_ref IN (${ph})`).bind(...kitRefs).all<{ kit_ref: string; componente_ref: string; tamanho: string | null; quantidade: number }>().catch(() => ({ results: [] as { kit_ref: string; componente_ref: string; tamanho: string | null; quantidade: number }[] }))).results) || [])) {
      const a = recPorKit.get(r.kit_ref) || []; a.push({ ref: String(r.componente_ref || "").trim(), tam: String(r.tamanho || "").trim(), qtd: Number(r.quantidade) || 1 }); recPorKit.set(r.kit_ref, a);
    }
  }
  const pecaRefs = new Set<string>();
  for (const o of ops) { if (o.tipo === "kit") for (const comp of recPorKit.get(o.ref) || []) pecaRefs.add(comp.ref); else pecaRefs.add(o.ref); }
  const prodByRef = new Map<string, TamErp[]>();
  const refsArr = [...pecaRefs];
  for (let i = 0; i < refsArr.length; i += 100) {
    const bloco = refsArr.slice(i, i + 100); const ph = bloco.map(() => "?").join(",");
    for (const p of (((await c.env.DB.prepare(`SELECT ref, tamanhos FROM erp_produtos WHERE ref IN (${ph})`).bind(...bloco).all<{ ref: string; tamanhos: string | null }>().catch(() => ({ results: [] as { ref: string; tamanhos: string | null }[] }))).results) || [])) {
      prodByRef.set(String(p.ref).toUpperCase(), parseJsonArr<TamErp>(p.tamanhos));
    }
  }
  const normT = (s: string) => String(s || "").toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/X/g, "");
  const tamInfo = (ref: string, tam: string) => {
    const ts = prodByRef.get(ref.toUpperCase()) || [];
    const m = ts.find((x) => normT(String(x.tamanho || "")) === normT(tam) || normT(String(x.medida || "")) === normT(tam)) || ts[0];
    return { medida: String(m?.medida || m?.tamanho || tam || ""), preco: Math.round((Number(m?.atacado) || Number(m?.varejo) || 0) * 100) / 100 };
  };

  type Linha = { cod_prod: string; modelo: string; cor: string; tamanho: string; qtd: number; preco: number };
  const linhas: Linha[] = [];
  for (const o of ops) {
    if (o.tipo === "kit") {
      for (const comp of recPorKit.get(o.ref) || []) {
        const ti = tamInfo(comp.ref, comp.tam);
        linhas.push({ cod_prod: comp.ref, modelo: o.modelo, cor: o.cor, tamanho: ti.medida, qtd: comp.qtd * o.qtd, preco: ti.preco });
      }
    } else {
      const ti = tamInfo(o.ref, o.tamanho || "");
      linhas.push({ cod_prod: o.ref, modelo: o.modelo, cor: o.cor, tamanho: ti.medida, qtd: o.qtd, preco: ti.preco });
    }
  }
  const ed = linhas.length > 0 && linhas.every((l) => /^EDK?\d/i.test(l.cod_prod));
  const total = linhas.reduce((s, l) => s + l.qtd * l.preco, 0);
  return c.json({
    lote: {
      id: lote.id, criado_em: lote.criado_em, status: lote.status, pc_numero: lote.syntech_pc_numero,
      integrado_em: lote.integrado_em, erro: lote.erro, total_pecas: lote.total_pecas,
      fornecedor: ed ? "Edição Limitada (411)" : "BIG TRICOT (1)", total_valor: Math.round(total * 100) / 100,
    },
    itens: linhas.sort((a, b) => (a.modelo + a.cor + a.tamanho).localeCompare(b.modelo + b.cor + b.tamanho, "pt-BR")),
  });
});

// ── CRIAR uma reposição ──────────────────────────────────────────────────────
// body: { itens: [{ tipo:'kit'|'avulso', ref, cor, tamanho?, qtd }], observacao? }
reposicao.post("/criar", async (c) => {
  const g = await exigirFuncao(c, "estoque.criar_reposicao"); if ("erro" in g) return g.erro;
  let body: { itens?: { tipo?: string; ref?: string; cor?: string; tamanho?: string; qtd?: number | string }[]; observacao?: string; autorizar_producao_especial?: boolean } = {};
  try { body = await c.req.json(); } catch { return c.json({ erro: "json_invalido", msg: "Não consegui ler a reposição." }, 400); }
  const itensIn = Array.isArray(body.itens) ? body.itens : [];
  const observacao = String(body.observacao || "").trim().slice(0, 400) || null;
  if (!itensIn.length) return c.json({ erro: "sem_itens", msg: "Adicione pelo menos um item na reposição." }, 400);
  const feita = await jaExecutada(c); if (feita) return feita;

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
  const cad = await carregarCores(c.env);
  for (const it of itensIn) {
    const ref = String(it.ref || "").trim();
    const qtd = Math.max(0, Math.trunc(Number(it.qtd) || 0));
    const corNome = String(it.cor || "").trim();
    if (!ref || qtd <= 0) continue;
    // Só QC/QA (SKU de kit inteiro) desmembra. As PEÇAS do kit (capa/peseira KT…) entram como
    // AVULSO: produz a peça direto (ref + tamanho + preço por tamanho).
    const isKit = ehKitPE(ref);
    const p = mapProd.get(ref);
    if (!p) { erros.push(`Produto ${ref} não está no catálogo do ERP.`); continue; }
    // Cor → cod_cor (regra única: kit só nas cores que todas as peças têm)
    const cod_cor = cad.codigo(ref, corNome);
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

  const especial = await travaForaDeLinha(c.env, g.u, linhas.map((l) => l.ref), body.autorizar_producao_especial === true);
  if ("recusa" in especial) return c.json(especial.recusa, 409);
  const obsFinal = [observacao, especial.nota].filter(Boolean).join(" ") || null;

  const total = Math.round(linhas.reduce((s, r) => s + r.qtd * r.valor_unit, 0) * 100) / 100;
  const pedidoId = uid();
  const stmts: D1PreparedStatement[] = [];
  stmts.push(c.env.DB.prepare(
    `INSERT INTO pedidos (id, cliente_nome, cliente_id, cliente_cnpj, tipo, reposicao, status, canal, valor_total,
        erp_sync_status, erp_liberado, observacao, data_pedido, created_at)
     VALUES (?, ?, ?, ?, 'pedido', 1, 'aguardando_aprovacao', 'reposicao', ?, 'pendente', 1, ?, datetime('now'), datetime('now'))`
  ).bind(pedidoId, cli.nome || "BIG TRICOT", cli.id, cli.cnpj || null, total, obsFinal));
  for (const r of linhas) {
    stmts.push(c.env.DB.prepare(
      `INSERT INTO pedido_itens (id, pedido_id, produto, ref, cor_grade, cod_cor, tamanho, erp_tamanho, qtd, valor_unit, parte)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unico')`
    ).bind(uid(), pedidoId, r.nome, r.ref, r.corNome, r.cod_cor, r.tamanho, r.erp_tamanho, r.qtd, r.valor_unit));
  }
  const ligado = await flagLigado(c.env, FLAG_REPOSICAO_SYNTECH);
  // a chave entra no mesmo lote do pedido: clique duplo, reenvio ou duas pessoas não criam dois
  return movimentarUmaVez(c, [itensIn, observacao], stmts, {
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
  const g = await exigirFuncao(c, "reposicao.acompanhar"); if ("erro" in g) return g.erro;
  const { results: peds } = await c.env.DB.prepare(
    `SELECT id, COALESCE(erp_sync_status,'pendente') AS sync, erp_numero, valor_total, observacao,
            created_at, erp_sync_erro
       FROM pedidos WHERE canal='reposicao' ORDER BY created_at DESC LIMIT 50`
  ).all<{ id: string; sync: string; erp_numero: number | null; valor_total: number | null; observacao: string | null; created_at: string | null; erp_sync_erro: string | null }>()
    .catch(() => ({ results: [] as { id: string; sync: string; erp_numero: number | null; valor_total: number | null; observacao: string | null; created_at: string | null; erp_sync_erro: string | null }[] }));
  // Mostra a MEDIDA (ex.: "50X50") no lugar do CÓDIGO do tamanho (ex.: "6K") — o código é por peça
  // e confunde. Mapeia pelo cadastro do produto (erp_produtos.tamanhos). Cache por ref.
  const tamCache = new Map<string, TamErp[]>();
  const porCodigo = medidasPorCodigo((((await c.env.DB.prepare("SELECT tamanhos FROM erp_produtos").all<{ tamanhos: string | null }>().catch(() => ({ results: [] as { tamanhos: string | null }[] }))).results) || []).map((r) => parseJsonArr<TamErp>(r.tamanhos)));
  const medidaDoItem = async (ref: string, tam: string): Promise<string> => {
    const t = String(tam || "").trim(); if (!t) return t;
    const r = String(ref || "").trim(); if (!r) return t;
    if (!tamCache.has(r)) {
      const row = await c.env.DB.prepare("SELECT tamanhos FROM erp_produtos WHERE ref=?").bind(r).first<{ tamanhos: string | null }>().catch(() => null);
      tamCache.set(r, parseJsonArr<TamErp>(row?.tamanhos || "[]"));
    }
    return medidaDe(tamCache.get(r) || [], t, porCodigo);
  };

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
    const itensOut: { produto: string; ref: string; cor: string; tamanho: string; qtd: number; valor_unit: number }[] = [];
    for (const i of itens || []) {
      itensOut.push({
        produto: String(i.produto || ""), ref: String(i.ref || ""), cor: String(i.cor_grade || ""),
        tamanho: await medidaDoItem(String(i.ref || ""), String(i.tamanho || "")),
        qtd: Number(i.qtd) || 0, valor_unit: Number(i.valor_unit) || 0,
      });
    }
    lista.push({
      id: p.id, sync: p.sync, label, erp_numero: p.erp_numero, valor_total: Number(p.valor_total) || 0,
      observacao: p.observacao || "", data: p.created_at || "", erro: p.erp_sync_erro || "",
      pecas: (itens || []).reduce((s, i) => s + (Number(i.qtd) || 0), 0),
      itens: itensOut,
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

// ── LIGAR/DESLIGAR o envio da reposição ao Syntech (SÓ ADMIN) ─────────────────
// É o interruptor reposicao_syntech_ativo. DESLIGADO por padrão. Quando LIGADO, a ponte grava as
// reposições PENDENTES no Syntech (prazo 9 / forma 5, cliente Big Tricot) na próxima rodada (~2 min).
// Controla: o admin ou quem tiver a permissão marcada. Guardado na tabela config (liga só quando valor == "1").
reposicao.post("/syntech-flag", async (c) => {
  const g = await exigirFuncaoRigida(c, "reposicao.syntech"); if ("erro" in g) return g.erro; // admin, ou quem foi marcado para isso
  const b = await c.req.json<{ ligar?: boolean }>().catch(() => ({} as { ligar?: boolean }));
  const valor = b.ligar ? "1" : "0";
  await c.env.DB.prepare(
    "INSERT INTO config (chave, valor, atualizado_em) VALUES (?, ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')"
  ).bind(FLAG_REPOSICAO_SYNTECH, valor).run();
  return c.json({ ok: true, ligado: valor === "1" });
});

// ── R3: LIGAR/DESLIGAR a criação do PEDIDO DE COMPRA no Syntech (SÓ ADMIN) ─────
// Interruptor reposicao_compra_ativo. DESLIGADO por padrão. Quando LIGADO, a ponte, na próxima
// rodada (~2 min), pega os lotes em "Aguardando integração" e cria um Pedido de Compra pra cada
// no Syntech. Liga/desliga: o admin ou quem tiver a permissão marcada. GET devolve o estado atual (pro botão da tela).
reposicao.get("/compra-flag", async (c) => {
  const g = await exigirAlgumaFuncao(c, ["reposicao.acompanhar", "reposicao.lancar_pronto", "reposicao.etiquetas", "reposicao.historico", "reposicao.syntech"]); if ("erro" in g) return g.erro; // só LER a situação
  return c.json({ ligado: await flagLigado(c.env, FLAG_REPOSICAO_COMPRA) });
});
reposicao.post("/compra-flag", async (c) => {
  const g = await exigirFuncaoRigida(c, "reposicao.syntech"); if ("erro" in g) return g.erro; // admin, ou quem foi marcado para isso
  const b = await c.req.json<{ ligar?: boolean }>().catch(() => ({} as { ligar?: boolean }));
  const valor = b.ligar ? "1" : "0";
  await c.env.DB.prepare(
    "INSERT INTO config (chave, valor, atualizado_em) VALUES (?, ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=datetime('now')"
  ).bind(FLAG_REPOSICAO_COMPRA, valor).run();
  return c.json({ ok: true, ligado: valor === "1" });
});
