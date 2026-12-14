// ============================================================================
// VISÃO COMPLETA DO PEDIDO COM MOVIMENTAÇÃO PARCIAL (docs/15) — componentes
// COMPARTILHADOS entre os setores (Tecelagem, Passadoria, …). Só aparência:
// mostram o pedido INTEIRO em qualquer setor e ONDE cada parte está agora.
// Usam as classes `.tnv-*` da folha tecelagem-nova.css (padrão visual único).
//
// Fonte dos dados (não duplica nada):
//  • total e peças por setor  → `localizacoes` (do endpoint de detalhe) / card.pecas_total
//  • peças NESTE setor        → card.pecas
//  • localização de cada cor  → bloco.localizacao (do endpoint de detalhe)
// Os totais/contadores de cada setor continuam contando só as peças presentes nele.
// ============================================================================
import type { CardProducao } from "../api";

// Mesma cadeia de setores do backend (src/routes/producao.ts CHAIN_PROD).
export const CHAIN_SETORES = ["tecelagem", "passadoria", "corte", "costura", "revisao", "expedicao"];
export const NOME_SETOR: Record<string, string> = {
  tecelagem: "Tecelagem", passadoria: "Passadoria", corte: "Corte",
  costura: "Costura", revisao: "Revisão", expedicao: "Expedição",
};
const pad2 = (n: number) => String(Math.max(0, Math.trunc(Number(n) || 0))).padStart(2, "0");

export type Loc = { setor: string; pecas: number };

// Nome do que foi enviado no parcial: "AREIA · Almofada 50X50" (envio antigo = só a cor).
// Mesmo formato da chave de src/parcial-linha.ts.
export function nomeEnvio(rotulo: string): string {
  if (!rotulo.includes("¦")) return rotulo;
  const [cor, , tipo, tamanho, tassel] = rotulo.split("¦");
  return [cor, [tipo, tamanho].filter(Boolean).join(" ")].filter(Boolean).join(" · ") + (tassel === "1" ? " com tassel" : "");
}

// Relação de um setor com a visão atual (`aqui`), pra colorir:
//  atras  = peça ainda nos setores anteriores  (laranja)
//  aqui   = peça disponível no setor atual      (verde petróleo)
//  frente = peça que já avançou                 (azul)
export function relLoc(setor: string | undefined | null, aqui: string): "atras" | "aqui" | "frente" {
  const s = (setor || aqui) as string;
  if (s === aqui) return "aqui";
  const i = CHAIN_SETORES.indexOf(s), a = CHAIN_SETORES.indexOf(aqui);
  if (i < 0 || a < 0) return "aqui";
  return i < a ? "atras" : "frente";
}

// Um pedido usa movimentação parcial quando tem peças espalhadas por >1 setor.
export function temLocalizacoes(locs?: Loc[] | null): locs is Loc[] {
  return !!locs && locs.filter((l) => Number(l.pecas) > 0).length > 1;
}

// CÉLULA DA COLUNA "PEÇAS" na lista principal.
// Parcial → "6/12" + PARCIAL (laranja) + barra fina da proporção no setor.
// Completo (tudo aqui) → só a quantidade, como antes.
export function CelulaPecas({ card }: { card: CardProducao }) {
  const total = Number(card.pecas_total) || Number(card.pecas) || 0;
  const aqui = Number(card.pecas) || 0;
  const parcial = !!card.parcial && total > 0 && aqui !== total;
  if (!parcial) return <span className="tnv-pcs tnv-num">{pad2(aqui)} <span className="u">pç</span></span>;
  const pct = Math.max(4, Math.min(100, Math.round((100 * aqui) / (total || 1))));
  return (
    <span className="tnv-pcs tnv-pcs-p tnv-num" title={`${aqui} de ${total} peças neste setor`}>
      <span className="tnv-pcs-frac">{aqui}/{total}</span>
      <span className="tnv-pcs-tag">PARCIAL</span>
      <span className="tnv-pcs-bar"><i style={{ width: pct + "%" }} /></span>
    </span>
  );
}

// RESUMO POR LOCALIZAÇÃO (topo da janela de detalhe): Total + peças em cada setor.
export function ResumoLoc({ total, localizacoes, aqui }: { total: number; localizacoes?: Loc[]; aqui: string }) {
  if (!temLocalizacoes(localizacoes)) return null;
  return (
    <div className="tnv-locresumo">
      <span className="tot">Total do pedido: <b className="tnv-num">{total}</b> pç</span>
      {localizacoes.filter((l) => Number(l.pecas) > 0).map((l) => (
        <span key={l.setor} className={"loc " + relLoc(l.setor, aqui)}>
          {NOME_SETOR[l.setor] || l.setor}: <b className="tnv-num">{l.pecas}</b>
        </span>
      ))}
    </div>
  );
}

// ETIQUETA de localização de uma linha de produto (coluna "Localização").
export function LocBadge({ setor, aqui }: { setor?: string | null; aqui: string }) {
  const r = relLoc(setor, aqui);
  const nome = NOME_SETOR[(setor || aqui) as string] || setor || aqui;
  return <span className={"tnv-loc " + r} title={r === "aqui" ? "Disponível neste setor" : r === "atras" ? "Ainda em setor anterior" : "Já avançou para a frente"}>{nome}</span>;
}

// SELO AO LADO DO NÚMERO DO PEDIDO (regra do André, dez/2026): pedido que foi para frente em parte aparece como
// "C1003 PARCIAL"; e, quando o pedido é dividido em Parte 1 / Parte 2, cada uma leva essa identificação junto do número.
export function SeloNumero({ card }: { card: CardProducao }) {
  const total = Number(card.pecas_total) || Number(card.pecas) || 0;
  const aqui = Number(card.pecas) || 0;
  const parcial = (!!card.parcial && total > 0 && aqui !== total) || !!(card as { espera_pecas?: number }).espera_pecas || !!card.fatia;
  const base = String(card.parte || "").split("@")[0];
  const juntas = (card as { juntas?: unknown[] }).juntas;
  const parteSel = temDuasPartes(juntas as CardProducao[] | undefined) ? "PARTE 1 + 2" : base === "parte-1" ? "PARTE 1" : base === "parte-2" ? "PARTE 2" : "";
  if (!parcial && !parteSel) return null;
  return (
    <>
      {parcial && <span className="tnv-parcial" title="Pedido enviado em partes: este setor tem só uma parte das peças">PARCIAL</span>}
      {parteSel && <span className="tnv-parcial" title="Identificação da parte do pedido">{parteSel}</span>}
    </>
  );
}

// ── PEDIDO DIVIDIDO EM PARTE 1 / PARTE 2: UMA LINHA SÓ por pedido no setor (regra do André, dez/2026) ──
// As partes são linhas separadas no banco (uma produção por parte). Na lista do setor elas aparecem juntas:
// soma das peças, identificação "PARTE 1 + 2" e as linhas originais em `juntas` (as ações valem para quem está pronto/pendente).
export type CardJunto = CardProducao & { juntas?: CardProducao[] };
const basePartDe = (c: CardProducao) => String(c.parte || "").split("@")[0];
export const temDuasPartes = (js?: CardProducao[] | null) => !!js && new Set(js.map(basePartDe).filter((b) => b === "parte-1" || b === "parte-2")).size > 1;
export function juntarPartes(cards: CardProducao[]): CardJunto[] {
  const grupos = new Map<string, CardProducao[]>();
  // linha de ROMANEIO nunca se junta a outra: cada romaneio é controlado sozinho
  const elegivel = (c: CardProducao) => !c.rom_id && (basePartDe(c) === "parte-1" || basePartDe(c) === "parte-2");
  for (const c of cards) if (elegivel(c)) { const l = grupos.get(c.pedido_id) || []; l.push(c); grupos.set(c.pedido_id, l); }
  const feitos = new Set<string>();
  const out: CardJunto[] = [];
  for (const c of cards) {
    const g = grupos.get(c.pedido_id);
    if (!elegivel(c) || !g || g.length < 2) { out.push(c); continue; }
    if (feitos.has(c.pedido_id)) continue;
    feitos.add(c.pedido_id);
    const ord = [...g].sort((a, b) => basePartDe(a).localeCompare(basePartDe(b)));
    const pecas = ord.reduce((s, x) => s + (Number(x.pecas) || 0), 0);
    // o total de cada parte conta uma vez só (a mesma parte pode ter mais de uma linha no setor)
    const total = [...new Map(ord.map((x) => [basePartDe(x), Number(x.pecas_total) || Number(x.pecas) || 0])).values()].reduce((s, n) => s + n, 0);
    out.push({ ...ord[0], pecas, pecas_total: total, juntas: ord });
  }
  return out;
}
// Situação da linha junta: quem ainda não foi cortado/feito manda (andamento > aguardando > pronto).
export function efetivoJunto(c: CardJunto): { card: CardJunto; ativas: CardProducao[]; prontas: CardProducao[] } | null {
  const js = c.juntas;
  if (!js || js.length < 2) return null;
  const ativas = js.filter((x) => x.status !== "pronto");
  const prontas = js.filter((x) => x.status === "pronto");
  const st = ativas.some((x) => x.status === "fazendo") ? "fazendo" : ativas.length ? "aguardando" : "pronto";
  return { card: { ...c, status: st, iniciado_em: (ativas.find((x) => x.status === "fazendo") || ativas[0] || js[0]).iniciado_em ?? null }, ativas, prontas };
}
