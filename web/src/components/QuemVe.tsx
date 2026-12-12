// "QUEM VÊ": indicadores compactos I · R · C (Interno, Representante, Cliente). Só LEEM a regra atual do catálogo
// (v.efetiva: código → "IRC", 1 = aparece). Verde = todos os códigos aparecem · laranja = só alguns · cinza riscado = nenhum.
import type { VisItem } from "../api";

export type Nivel = 0 | 1 | 2;
export const NOME_NIVEL = ["bloqueado", "liberado em parte", "liberado"] as const;
export const NOME_CAT = ["Interno", "Representante", "Cliente"] as const;

export const semEstoque = (refs: string[], ef: Record<string, string>) => { const l = refs.map((r) => ef[r.toLowerCase()]).filter(Boolean); return l.length > 0 && l.every((s) => s[3] === "0"); };
export const nivelDeRefs = (refs: string[], ef: Record<string, string>, pos: 0 | 1 | 2): Nivel => {
  const l = refs.map((r) => ef[r.toLowerCase()]).filter(Boolean);
  if (!l.length) return 0;
  const on = l.filter((s) => s[pos] === "1").length;
  return on === 0 ? 0 : on === l.length ? 2 : 1;
};
export const refsDosItens = (itens: VisItem[]) => itens.flatMap((x) => (x.refs.length ? x.refs : [x.base]));

export function QuemVe({ refs, ef }: { refs: string[]; ef: Record<string, string> }) {
  const n = ([0, 1, 2] as const).map((i) => nivelDeRefs(refs, ef, i));
  const sem = semEstoque(refs, ef);
  const txt = sem ? ["Sem estoque: não aparece em nenhum catálogo até entrar saldo (a liberação cadastrada continua)."] : NOME_CAT.map((nm, i) => nm + ": " + NOME_NIVEL[n[i]]);
  return (
    <span className="gc-vis" role="img" aria-label={txt.join(" · ")} title={txt.join("\n")}>
      {(["I", "R", "C"] as const).map((l, i) => <i key={l} className={"n" + n[i]}>{l}</i>)}{sem && <em className="gc-sem">sem estoque</em>}
    </span>
  );
}

// Liga/desliga a visibilidade de UM código para UM público. Verde = aparece · cinza = não aparece. Só dá para esconder o que hoje
// aparece, ou voltar a mostrar o que foi escondido aqui; o que outra regra (exclusivo, aguardando…) bloqueia fica travado.
export type AlvoNome = "interno" | "representante" | "cliente";
export const ALVOS: AlvoNome[] = ["interno", "representante", "cliente"];
export function AlvoBotoes({ refKey, base, ef, esconde, onMudar, ocupado }: { refKey: string; base: string; ef: Record<string, string>; esconde: Set<string>; onMudar: (a: AlvoNome, esconder: boolean) => void; ocupado?: boolean }) {
  const s = ef[refKey.toLowerCase()] || "";
  return (
    <span className="gc-vis" role="group" aria-label={"Quem vê " + refKey}>
      {ALVOS.map((a, i) => {
        const meu = esconde.has(a + ":" + refKey.toLowerCase());
        const doGrupo = esconde.has(a + ":" + base.toLowerCase());
        const aparece = s[i] === "1";
        const trava = !meu && !aparece;
        const tit = meu ? NOME_CAT[i] + ": escondido só daqui. Clique para voltar a mostrar." : doGrupo ? NOME_CAT[i] + ": escondido para o grupo todo (volte a mostrar na linha Todos os códigos)." : aparece ? NOME_CAT[i] + ": aparece. Clique para esconder só deste código." : NOME_CAT[i] + ": bloqueado por outra regra (exclusivo, aguardando liberação…).";
        return <button key={a} type="button" disabled={ocupado || trava || (doGrupo && !meu)} title={tit} aria-label={tit} className={"gc-ab " + (aparece ? "on" : "off")} onClick={() => onMudar(a, aparece)}>{["I", "R", "C"][i]}</button>;
      })}
    </span>
  );
}
