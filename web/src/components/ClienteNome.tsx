// Padrão ÚNICO de identificação do cliente em todo o sistema (regra do André, 17/12/2026): RAZÃO SOCIAL em destaque e,
// logo abaixo, "Fantasia: ..." em fonte menor (redes têm razões sociais diferentes com a mesma fantasia). Sem razão social
// diferente da fantasia, só o nome. Não troca uma pela outra. Estilo em ds/ds.css (.ds-cli*).
// A API acrescenta cliente_fantasia / cliente_razao em todo objeto que tem cliente_nome (src/cliente-razao.ts).
import type { CSSProperties } from "react";

export type ClienteIds = {
  cliente?: string | null; // algumas telas chamam o campo só de "cliente"
  cliente_nome?: string | null; cliente_fantasia?: string | null; cliente_razao?: string | null;
  cliente_cod?: string | null; cliente_doc?: string | null; cliente_cnpj?: string | null;
};

const igual = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Decide o que vai em cada linha. Sem fantasia cadastrada, o nome atual do pedido continua sendo o destaque. */
export function partesCliente(c: ClienteIds): { fantasia: string; razao: string } {
  const nome = (c.cliente_nome || c.cliente || "").trim();
  const fant = /[^\s\-\u2013\u2014_.*\/\\0]/.test(c.cliente_fantasia || "") && (c.cliente_fantasia || "").trim().length > 1 ? (c.cliente_fantasia || "").trim() : "";
  const razao = (c.cliente_razao || "").trim();
  const destaque = fant || nome;
  // a razão só aparece se existir e for diferente do destaque (senão repetiria o mesmo texto)
  return { fantasia: destaque, razao: razao && !igual(razao, destaque) ? razao : "" };
}

/** Texto único (título de janela, dica, confirmações): "Razão social — Fantasia: X". */
export function textoCliente(c: ClienteIds): string {
  const p = partesCliente(c);
  return p.razao ? `${p.razao} — Fantasia: ${p.fantasia}` : p.fantasia;
}

/** CNPJ/CPF com máscara (só dígitos viram 00.000.000/0000-00 ou 000.000.000-00). */
export function docBr(v?: string | null): string {
  const raw = String(v || "").trim(); const d = raw.replace(/\D/g, "");
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  return raw;
}

/** Busca por nome fantasia, razão social, CNPJ ou código do cliente (vale para qualquer tela com filtro). */
export function casaCliente(c: ClienteIds, termo: string): boolean {
  const t = termo.trim().toLowerCase();
  if (!t) return true;
  const dig = t.replace(/\D/g, "");
  const campos = [c.cliente_nome, c.cliente, c.cliente_fantasia, c.cliente_razao, c.cliente_cod].map((x) => (x || "").toLowerCase());
  if (campos.some((x) => x.includes(t))) return true;
  const docs = [c.cliente_doc, c.cliente_cnpj].map((x) => (x || "").replace(/\D/g, ""));
  return dig.length >= 3 && docs.some((d) => d.includes(dig));
}

export default function ClienteNome({ c, linha, quebra, estilo, className, semRotulo, sinalizar }: {
  c: ClienteIds; linha?: boolean; quebra?: boolean; estilo?: CSSProperties; className?: string; semRotulo?: boolean;
  /** nas janelas de detalhe: avisa quando a razão social não foi encontrada (não inventa) */ sinalizar?: boolean;
}) {
  const p = partesCliente(c);
  if (!p.fantasia) return <span className="muted">—</span>;
  return (
    <span className={"ds-cli" + (linha ? " ds-cli-lin" : "") + (quebra ? " ds-cli-quebra" : "") + (className ? " " + className : "")} style={estilo} title={textoCliente(c)}>
      <span className="ds-cli-f">{p.razao || p.fantasia}</span>
      {p.razao
        ? <span className="ds-cli-rz">{semRotulo ? p.fantasia : `Fantasia: ${p.fantasia}`}</span>
        : sinalizar && !(c.cliente_razao || "").trim() ? <span className="ds-cli-rz ds-cli-sem">Razão social: não informada</span> : null}
    </span>
  );
}
