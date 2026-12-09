// Validação dos símbolos de conservação da etiqueta (NM ISO 3758 / orientação do Inmetro para etiquetagem têxtil).
// Só ORIENTA: mostra aviso claro; quem decide é o administrador. Nada aqui bloqueia a impressão.
import { GRUPOS, GRUPOS_ORDEM } from "./etiquetaComposicao";
import type { EtqDoc } from "./etiquetaDoc";

export type Aviso = { nivel: "erro" | "aviso"; msg: string };
export type SimbEl = { grupo: string; opcao: string; el: string; x: number; y: number; lado: number };

/** Todos os símbolos de conservação da etiqueta (blocos de símbolos e símbolos avulsos), com a posição. */
export function simbolosDoc(doc: EtqDoc): SimbEl[] {
  const r: SimbEl[] = [];
  for (const el of doc.elementos) {
    if (el.oculto) continue;
    if (el.tipo === "simbolos") {
      const usados = GRUPOS_ORDEM.filter((g) => (el.simb || {})[g]);
      const n = Math.max(1, usados.length); const lado = Math.max(0.5, Math.min(el.h, (el.w - 0.3 * (n - 1)) / n));
      usados.forEach((g, i) => r.push({ grupo: g, opcao: (el.simb || {})[g], el: el.id, x: el.x + i * (lado + 0.3), y: el.y, lado }));
    } else if (el.tipo === "simbolo" && el.sopcao) r.push({ grupo: el.sgrupo || "lavagem", opcao: el.sopcao, el: el.id, x: el.x, y: el.y, lado: Math.min(el.w, el.h) });
  }
  return r;
}

const nomeOpc = (g: string, o: string) => GRUPOS.find((x) => x.id === g)?.opcoes.find((x) => x.id === o)?.nome || o;
const norm = (t: string) => t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
export const ordemISO = (g: string) => { const i = GRUPOS_ORDEM.indexOf(g as never); return i < 0 ? 99 : i; };

/** Avisos sobre os símbolos da etiqueta (e, se houver, sobre a composição de exemplo). */
export function validarSimbolos(doc: EtqDoc, composicao?: string | null): Aviso[] {
  const todos = simbolosDoc(doc); if (!todos.length) return [];
  // Etiqueta dobrada: cada metade é conferida sozinha (a mesma informação repetida nas duas metades é normal)
  const metade = (x: SimbEl) => (doc.dobra.on ? ((doc.orientacao === 0 ? x.y : x.x) + x.lado / 2 < doc.dobra.pos ? 0 : 1) : 0);
  const out: Aviso[] = []; const vistos = new Set<string>();
  for (const m of [0, 1]) for (const a of validarGrupo(todos.filter((x) => metade(x) === m), composicao)) if (!vistos.has(a.msg)) { vistos.add(a.msg); out.push(a); }
  return out;
}
function validarGrupo(s: SimbEl[], composicao?: string | null): Aviso[] {
  const out: Aviso[] = [];
  if (!s.length) return out;
  const por = (g: string) => s.filter((x) => x.grupo === g);
  const lav = por("lavagem")[0]?.opcao || "", alv = por("alvejamento")[0]?.opcao || "", pas = por("passadoria")[0]?.opcao || "";
  const sec = [...por("secagem"), ...por("secagem2")].map((x) => x.opcao);
  // 1) Contradições
  if (por("lavagem").length > 1) out.push({ nivel: "erro", msg: "Há mais de um símbolo de lavagem na etiqueta. Deixe só um." });
  if (por("alvejamento").length > 1) out.push({ nivel: "erro", msg: "Há mais de um símbolo de alvejamento. Deixe só um." });
  if (por("passadoria").length > 1) out.push({ nivel: "erro", msg: "Há mais de um símbolo de passadoria. Deixe só um." });
  if (sec.includes("nao") && sec.some((o) => o.startsWith("tambor"))) out.push({ nivel: "erro", msg: "\"Não secar\" não combina com secagem em tambor." });
  else if (sec.includes("nao") && sec.length > 1) out.push({ nivel: "aviso", msg: "\"Não secar\" junto com \"" + sec.filter((o) => o !== "nao").map((o) => nomeOpc("secagem", o)).join(", ") + "\": confira se o primeiro não deveria ser \"Não usar secadora\"." });
  if (sec.some((o) => o.startsWith("tambor")) && sec.includes("nao_tambor")) out.push({ nivel: "erro", msg: "\"Tambor\" e \"Não secar em máquina\" se contradizem." });
  if (new Set(sec).size < sec.length) out.push({ nivel: "aviso", msg: "O mesmo símbolo de secagem aparece repetido." });
  if (lav === "nao" && alv === "sim") out.push({ nivel: "aviso", msg: "Peça marcada como \"Não lavar\" com alvejamento permitido: confira se é isso mesmo." });
  if (lav === "nao" && sec.some((o) => o && o !== "nao")) out.push({ nivel: "aviso", msg: "Peça marcada como \"Não lavar\" mas com símbolo de secagem: confira." });
  // 2) Ordem da norma (lavagem, alvejamento, secagem, passadoria, limpeza profissional), da esquerda para a direita
  const ord = [...s].sort((a, b) => a.x - b.x || a.y - b.y);
  const mesmaLinha = ord.every((x) => Math.abs(x.y - ord[0].y) < Math.max(1, ord[0].lado));
  if (mesmaLinha && ord.length > 1) for (let i = 1; i < ord.length; i++) if (ordemISO(ord[i].grupo) < ordemISO(ord[i - 1].grupo)) { out.push({ nivel: "aviso", msg: "A ordem dos símbolos foge da norma (lavagem, alvejamento, secagem, passadoria, limpeza profissional). Use \"Organizar em linha\"." }); break; }
  // 3) Obrigatoriedade e legibilidade
  if (!por("lavagem").length) out.push({ nivel: "aviso", msg: "Falta o símbolo de lavagem: ele é o primeiro símbolo de cuidado da norma." });
  const peq = s.filter((x) => x.lado < 4);
  if (peq.length) out.push({ nivel: "aviso", msg: peq.length + " símbolo(s) menor(es) que 4 mm: podem sair ilegíveis na impressora térmica." });
  // 4) Coerência com a composição (orientação geral, não é regra rígida)
  const c = norm(composicao || "");
  if (c) {
    if (/(la|wool|alpaca|cashmere|mohair)\b/.test(c) && ["m40", "m60"].includes(lav)) out.push({ nivel: "aviso", msg: "Composição com lã: lavar em máquina acima de 30 °C pode encolher a peça." });
    if (/(acrilic|poliester|poliamida|nylon|elastano|viscose)/.test(c) && pas === "alta") out.push({ nivel: "aviso", msg: "Composição com fibra sintética/artificial: passadoria em temperatura alta pode danificar a peça." });
  }
  return out;
}

/** Descrição curta de cada símbolo (biblioteca). */
export const DESCRICAO: Record<string, string> = {
  "lavagem:nao": "Não lavar", "lavagem:mao": "Lavar à mão, máx. 40 °C", "lavagem:m30": "Máquina, máx. 30 °C", "lavagem:m40": "Máquina, máx. 40 °C", "lavagem:m60": "Máquina, máx. 60 °C", "lavagem:d30": "Ciclo delicado, máx. 30 °C", "lavagem:dd30": "Ciclo muito delicado, máx. 30 °C",
  "alvejamento:nao": "Não alvejar", "alvejamento:sim": "Qualquer alvejante permitido", "alvejamento:nao_cloro": "Só alvejante sem cloro",
  "secagem:nao": "Não secar", "secagem:nao_tambor": "Não usar secadora", "secagem:tambor_baixa": "Secadora, temperatura baixa", "secagem:tambor": "Secadora, temperatura normal", "secagem:varal": "Secar no varal", "secagem:plano": "Secar na horizontal",
  "passadoria:nao": "Não passar", "passadoria:baixa": "Ferro até 110 °C", "passadoria:media": "Ferro até 150 °C", "passadoria:alta": "Ferro até 200 °C",
  "profissional:nao": "Não limpar a seco", "profissional:P": "Limpeza a seco, solvente P", "profissional:F": "Limpeza a seco, solvente F",
};
